"use strict";

// Shared by the local preview and its regression tests. Values use integer SGD cents.
const finance = (() => {
  const payrollIssues = new Set(["部分发放", "待核算", "付款证据待核", "工资资料不完整"]);
  const priorities = ["紧急", "较高", "常规"];
  const stages = [
    ["cards", "工卡收集"], ["hours", "工时核验"], ["made", "Claim 制作"],
    ["sent", "Claim 发送"], ["certificate", "付款证书"], ["invoice", "开票"], ["receipt", "回款"]
  ];

  function distinctRows(rows) {
    const byId = new Map();
    for (const row of rows) {
      const existing = byId.get(row.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(row)) {
        throw new Error("记录编号重复且内容不一致");
      }
      if (!existing) byId.set(row.id, row);
    }
    return [...byId.values()];
  }

  function personCount(rows) {
    return new Set(rows.map(row => row.worker).filter(Boolean)).size;
  }

  function sumKnown(rows, read, complete = true) {
    let total = 0;
    let known = 0;
    for (const row of rows) {
      const value = read(row);
      if (!Number.isSafeInteger(value)) continue;
      total += value;
      if (!Number.isSafeInteger(total)) throw new Error("汇总金额超出安全范围");
      known++;
    }
    return {
      value: known || (complete && !rows.length) ? total : null,
      partial: !complete || known < rows.length,
      known,
      unknown: rows.length - known
    };
  }

  function dateKey(date) {
    return date ? date.slice(0, 10) : "";
  }

  function monthKey(date) {
    return dateKey(date).slice(0, 7);
  }

  function age(invoice, asOf) {
    if (invoice.open == null || !invoice.due || !asOf) return { days:null, band:"待核" };
    if (invoice.open <= 0) return { days:null, band:"无未收" };
    const days = (Date.parse(dateKey(asOf)) - Date.parse(dateKey(invoice.due))) / 86400000;
    if (!Number.isInteger(days)) return { days:null, band:"待核" };
    if (days <= 0) return { days:0, band:"未逾期" };
    const band = days <= 30 ? "1–30 天" : days <= 60 ? "31–60 天" : days <= 90 ? "61–90 天" : "90 天以上";
    return { days, band };
  }

  function claimMatches(row, status) {
    const step = name => row.stages?.[name]?.state;
    switch (status) {
      case "cards": return ["pending","missing"].includes(step("cards")) || step("hours") === "pending";
      case "ready": return step("made") === "verified" && step("sent") === "pending";
      case "certify": return step("sent") === "verified" && step("certificate") === "pending";
      case "certified": return step("certificate") === "verified" && step("invoice") === "pending";
      case "invoiced": return step("invoice") === "verified";
      case "paid": return step("receipt") === "verified";
      default: return !status;
    }
  }

  function payrollParts(row, cashMonth) {
    return distinctRows(row.parts ?? []).filter(part =>
      (!cashMonth || monthKey(part.date) === cashMonth) && (!cashMonth || part.state === "verified"));
  }

  function payrollRows(rows) {
    const allocated = new Map();
    return [...rows].sort((a,b)=>a.id.localeCompare(b.id)).map(row=>({
      ...row,
      parts:payrollParts(row).filter(part=>{
        const previous = allocated.get(part.id);
        if (!previous) {
          allocated.set(part.id,{part,worker:row.worker,month:row.month});
          return true;
        }
        if (previous.worker!==row.worker || previous.month!==row.month ||
            JSON.stringify(previous.part)!==JSON.stringify(part)) throw new Error("工资付款分配编号冲突");
        return false;
      })
    }));
  }

  function filterRows(data, module, query = {}) {
    const dataKey = module === "invoices" && query.view === "receipts" ? "receipts" : module;
    const records = distinctRows(data[dataKey] ?? []);
    const rows = dataKey === "payroll" ? payrollRows(records) : records;
    const matches = (key,value) => !query[key] || query[key] === value;
    const text = (query.q ?? "").trim().toLocaleLowerCase();
    return rows.filter(row => {
      const person = data.people[row.worker] ?? [];
      if (text && ![...person,row.worker,row.payerName,row.project,row.site,row.client,row.id,row.invoiceId,row.number].filter(Boolean)
        .join(" ").toLocaleLowerCase().includes(text)) return false;
      if (!matches("site",row.site) || !matches("client",row.client) || !matches("project",row.project)) return false;
      switch (dataKey) {
        case "advances":
          return matches("status",row.kind) && (query.status !== "open" || row.confirmed === true) && matches("month",monthKey(row.date)) &&
            matches("deduction",row.month ?? (row.kind === "exempt" ? "exempt" : "unknown"));
        case "payroll":
          return matches("month",row.month) &&
            (!query.cashMonth || payrollParts(row,query.cashMonth).length > 0) &&
            (!query.status || (query.status === "issues" ? payrollIssues.has(row.status) :
              query.status === "due" ? row.due == null || row.due > 0 : row.status === query.status));
        case "rates":
          return matches("status",row.status) &&
            (!query.ruleScope || ruleScope(row,data.asOf) === query.ruleScope);
        case "claims": return matches("month",row.month) && claimMatches(row,query.status);
        case "invoices":
          return matches("month",data.real ? row.invoiceMonth : row.month) && matches("age",age(row,data.asOf).band) &&
            (query.status === "overdue" ? age(row,data.asOf).days > 0 :
              query.status === "outstanding" ? row.open == null || row.open > 0 : matches("status",row.status));
        case "receipts":
          return matches("month",row.month) && matches("cashMonth",monthKey(row.date)) &&
            (!query.status || (query.status === "unallocated" ? row.unallocated > 0 || row.unallocated == null : row.state === query.status));
        default: return false;
      }
    });
  }

  function ruleScope(row, asOf) {
    if (row.status !== "已核对" || !row.start || !asOf) return "待核";
    if (row.end && row.end < asOf) return "历史规则";
    if (row.start > asOf) return "未来规则";
    return "当前适用";
  }

  function financialMetrics(data, month) {
    const specs = [
      ["ar", "应收总额", "invoices", {status:"outstanding"}, "余额截至", row=>row.open, "gray"],
      ["overdue", "逾期应收", "invoices", {status:"overdue"}, "账龄截至", row=>row.open, "red"],
      ["received", "本月已回款", "invoices", {view:"receipts",cashMonth:month,status:"verified"}, "银行到账月", row=>row.amount, "green"],
      ["due", "待付工资", "payroll", {month,status:"due"}, "工资所属月", row=>row.due, "amber"],
      ["paid", "本月已发工资", "payroll", {cashMonth:month}, "银行出账月", row=>row.amount, "green"],
      ["advance", "尚未扣回预支", "advances", {status:"open"}, "余额截至", row=>row.open, "amber"],
      ["cards", "工卡待核", "claims", {month,status:"cards"}, "施工月", null, "amber"],
      ["ready", "Claim 待发送", "claims", {month,status:"ready"}, "施工月", null, "amber"],
      ["certify", "待认证", "claims", {month,status:"certify"}, "施工月", null, "amber"],
      ["certified", "已认证待开票", "claims", {month,status:"certified"}, "施工月", null, "amber"]
    ];
    return specs.map(([id,label,module,query,period,read,tone]) => {
      const rows = filterRows(data,module,query);
      const items = id === "paid" ? distinctRows(rows.flatMap(row => payrollParts(row,month))) : rows;
      const connected = data.sources[module]?.state !== "missing" && !!data.sources[module];
      const complete = connected && data.sources[module].complete === true &&
        (id !== "overdue" || !filterRows(data,"invoices",{status:"outstanding"}).some(row=>age(row,data.asOf).band==="待核"));
      const amount = read ? sumKnown(items,read,complete) : null;
      const count = connected && (complete || rows.length) ? rows.length : null;
      return { id,label,module,query,period, value:read ? amount.value : count, money:!!read, tone,
        connected, partial: read ? amount.partial : !complete, count, people:module==="payroll" ? personCount(rows) : null };
    });
  }

  function issues(data, month, {priority,domain} = {}) {
    const definitions = [
      ["invoices",{status:"overdue"},"紧急","应收与回款","财务总控",r=>r.open,"核对账龄及争议，再跟进回款。",r=>r.site+" · 应收逾期"],
      ["payroll",{status:"issues",month},"较高","工资", "发薪总控",r=>r.due,"核工资确认件、工卡和分笔付款凭证。",r=>(data.people[r.worker]?.[0] ?? "人员待核")+" · "+r.status],
      ["claims",{status:"certified",month},"较高","Claim","财务总控",r=>r.amount,"核认证金额与开票状态。",r=>r.site+" · 已认证待开票"],
      ["claims",{status:"ready",month},"常规","Claim","ClaimPacket",r=>r.amount,"核附件和 Gmail 已发送记录。",r=>r.site+" · Claim 待发送"],
      ["advances",{status:"pending"},"常规","预支","发薪总控",r=>r.amount,"核用途、付款证据及扣回安排。",r=>(data.people[r.worker]?.[0] ?? "人员待核")+" · 预支待确认"],
      ["invoices",{view:"receipts",status:"unallocated"},"较高","应收与回款","财务总控",r=>r.unallocated,"核对到账与发票分配。",r=>r.id+" · 到账待分配"]
    ];
    return definitions.flatMap(([module,query,level,field,owner,amount,next,title]) =>
      (!priority || priority===level) && (!domain || domain===field)
        ? filterRows(data,module,query).map(row=>({module,query:{...query,detail:row.id},id:row.id,priority:level,domain:field,owner,amount:amount(row),next,title:title(row)}))
        : [])
      .sort((a,b)=>priorities.indexOf(a.priority)-priorities.indexOf(b.priority) || (b.amount ?? -1)-(a.amount ?? -1));
  }

  function advanceSummary(rows, complete) {
    const confirmed = rows.filter(r=>r.confirmed === true);
    const deductible = confirmed.filter(r=>r.kind==="open" || r.kind==="deducted" || r.kind==="pending");
    return {
      confirmed:sumKnown(confirmed,r=>r.amount,complete),
      deducted:sumKnown(deductible,r=>r.deducted,complete),
      open:sumKnown(deductible,r=>r.open,complete),
      pending:rows.filter(r=>r.kind==="pending").length
    };
  }

  return { distinctRows, personCount, sumKnown, dateKey, monthKey, age, stages, claimMatches,
    payrollParts, filterRows, ruleScope, financialMetrics, issues, advanceSummary };
})();

if (typeof module !== "undefined") module.exports = finance;
