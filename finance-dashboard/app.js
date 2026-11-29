"use strict";

const modules = {
  home: ["财务总览", "▦"], advances: ["工人预支", "▱"], payroll: ["工资发放", "▤"],
  rates: ["工资架构", "≡"], claims: ["项目结算", "▥"], invoices: ["发票与回款", "↗"]
};
const moduleSetting = document.documentElement.dataset.visibleModules;
const visibleModules = moduleSetting ? moduleSetting.split(",").filter(key=>Object.hasOwn(modules,key)) : Object.keys(modules);
const defaultModule = visibleModules[0] || "advances";
const statusNames = { pending: "待确认", open: "尚未扣回", deducted: "已扣回", exempt: "无需扣回" };
const sourceLabels = {
  advances: "预支登记", payroll: "工资发放", rates: "工资架构",
  claims: "工地 Claim", invoices: "发票与回款", activity: "财务动态"
};
const freshness = {
  ok: ["已更新", "green"], partial: ["部分覆盖", "amber"], stale: ["数据过期", "amber"], failed: ["同步失败", "red"], missing: ["尚未接入", "gray"]
};
const moneyFormat = new Intl.NumberFormat("en-SG", { style: "currency", currency: "SGD", currencyDisplay: "code" });
const content = document.querySelector("#content");
const pageState = { page: "home", filters: {} };

function esc(text) {
  return String(text ?? "待核").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function money(cents) {
  return cents == null ? "待核" : moneyFormat.format(cents / 100);
}

function metricMoney(cents) {
  if (cents == null) return "待核";
  const [currency, amount] = money(cents).split(/\s+/);
  return '<span class="metric-money"><span class="currency">' + esc(currency) +
    '</span><span>' + esc(amount) + '</span></span>';
}

function badge(label, tone = "gray") {
  return '<span class="badge ' + tone + '"><i></i>' + esc(label) + "</span>";
}

function toneFor(label) {
  if (["逾期", "工资资料不完整"].includes(label)) return "red";
  if (["已核对", "已发放", "已扣回", "已收清", "回款已核"].includes(label)) return "green";
  if (["待确认", "尚未扣回", "部分发放", "付款证据待核", "到期待核", "两端待核", "待发送", "已认证待开票"].includes(label)) return "amber";
  return "gray";
}

function url(page, parameters = {}) {
  const values = new URLSearchParams(Object.entries(parameters).filter(([, value]) => value));
  const route = page + (values.toString() ? "?" + values.toString() : "");
  return "#" + (typeof dashboardFragment === "function" ? dashboardFragment(route) : route);
}

function where() {
  const fragment = location.hash.slice(1);
  const [key, query] = (typeof dashboardRoute === "function" ? dashboardRoute(fragment) : fragment).split("?");
  return visibleModules.includes(key) ? {page:key,filters:Object.fromEntries(new URLSearchParams(query))} :
    {page:defaultModule,filters:{}};
}

function info(entries) {
  return '<dl class="info-grid">' + entries.map(([label, value]) =>
    "<div><dt>" + esc(label) + "</dt><dd>" + esc(value) + "</dd></div>").join("") + "</dl>";
}

function proof(id, reference) {
  if (!id) return "";
  return '<p class="proof">记录编号 <b>' + esc(id) + '</b> <button type="button" class="evidence-link" data-record="' + esc(id) +
    '" data-reference="' + esc(reference ?? id) + '">查看证据</button></p>';
}

function projectLinks(project, destinations) {
  if (!project) return "";
  return '<p class="proof">' + destinations.map(destination =>
    '<a class="record-ref" href="' + esc(url(destination, {project})) + '">' +
    esc(modules[destination][0]) + '</a>').join(" · ") + "</p>";
}

function nameOf(id, fallback) {
  const [name, legal] = demo.people[id] ?? [fallback || "人员待核", "身份未匹配"];
  return "<strong>" + esc(name) + "</strong><small>" + esc(legal) + "</small>";
}

function card({ id, title, side, body, open = false }) {
  return '<details class="record" id="' + esc(id) + '"' + (open ? " open" : "") + '><summary><span class="record-title">' + title +
    '</span><span class="record-side">' + side + '</span><span class="chevron" aria-hidden="true">›</span></summary><div class="record-body">' + body + "</div></details>";
}

function dateText(value) {
  return value ? finance.dateKey(value).replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1年$2月$3日") : "待核";
}

function timeText(value) {
  return value ? dateText(value) + " " + value.slice(11,16) + " SGT" : "暂无成功记录";
}

function sourceLine(key) {
  const {time, range, state} = demo.sources[key] ?? {state:"missing"};
  const [label, tone] = freshness[state];
  return '<div class="source-line">' + badge(label, tone) +
    '<span>最近成功更新 <b>' + esc(timeText(time)) + '</b></span><span class="dot-divider">·</span><span>' + esc(range ?? "未提供覆盖范围") + "</span></div>";
}

function heading(page, description) {
  return '<header class="view-heading"><h1>' + esc(modules[page][0]) + "</h1><p>" + esc(description) + "</p>" + sourceLine(page) + "</header>";
}

function entryLink(page, parameters, title, detail, tail, tone = "gray") {
  return '<a class="feed-row" href="' + esc(url(page, parameters)) + '"><span class="feed-marker ' + tone +
    '"></span><span class="feed-copy"><strong>' + esc(title) + "</strong><small>" + esc(detail) +
    '</small></span><span class="feed-tail">' + tail + '</span><span class="row-arrow" aria-hidden="true">›</span></a>';
}

function metricValue(metric) {
  if (!metric.connected) return "尚未接入";
  if (metric.value == null) return "待核";
  if (metric.money) return metricMoney(metric.value);
  return '<span class="metric-number">' + metric.value + '</span><span class="metric-unit">笔</span>';
}

function dashboard() {
  const month = effective("month");
  const metrics = finance.financialMetrics(demo,month);
  const tile = m => {
    const period = m.query.month ?? m.query.cashMonth ?? finance.dateKey(demo.asOf);
    const qualifier = m.partial && m.value != null ? (m.money ? " · 已核小计" : " · 部分覆盖") : "";
    return '<a class="metric" data-metric="' + m.id + '" href="' + esc(url(m.module,m.query)) +
      '"><div class="metric-head"><i class="metric-mark ' + m.tone + '"></i><span>' + esc(m.label) +
      '</span><span class="metric-arrow" aria-hidden="true">↗</span></div><div class="metric-value">' + metricValue(m) +
      '</div><div class="metric-note">' + esc(m.period + " " + period + qualifier) + "</div></a>";
  };
  const sections = [["资金概况",metrics.slice(0,6)], ["业务进度",metrics.slice(6)]];
  const list = finance.issues(demo,month,pageState.filters);
  const notices = Object.entries(demo.sources).filter(([,source])=>source.state==="failed").map(([key,source])=>
    '<div class="notice"><span class="notice-symbol" aria-hidden="true">!</span><div><strong>' + esc(sourceLabels[key]) +
    '同步失败</strong><small>' + esc(source.time ? "显示最后成功数据 · " + timeText(source.time) : "暂无可用快照") +
    '</small></div><a href="' + url(key) + '">查看 <span aria-hidden="true">›</span></a></div>').join("");
  const times = Object.values(demo.sources).map(s=>s.time).filter(Boolean).sort();
  return '<header class="view-heading overview"><div><h1>财务总览</h1><p>查看资金、结算进度和下一步处理事项。</p>' +
    '<div class="source-line"><span>最新模块更新 <b>' + esc(timeText(times.at(-1))) +
    '</b></span><span class="dot-divider">·</span><span>数据截至 ' + esc(dateText(demo.asOf)) + '</span></div></div>' +
    '<form id="overview-period" class="overview-period">' + selectField("查看月份","month",monthChoices()) + '</form></header>' +
    notices + sections.map(([name,cards]) => '<section class="metric-section" aria-label="' + name + '"><h2>' +
      name + '</h2><div class="metric-grid">' + cards.map(tile).join("") + "</div></section>").join("") +
    '<div class="overview-grid"><section class="panel" id="attention"><div class="panel-head"><h2>财务待处理中心</h2><span>' + list.length + ' 项</span></div>' +
    '<form class="issues-filter">' +
    selectField("重要程度","priority",[["紧急","紧急"],["较高","较高"],["常规","常规"]],"全部") +
    selectField("业务领域","domain",["应收与回款","工资","Claim","预支"].map(s=>[s,s]),"全部") + '</form>' +
    (list.map(item => entryLink(item.module,item.query,item.title,
      item.domain + " · " + item.owner + " · " + item.next,
      badge(item.priority,item.priority==="紧急" ? "red" : item.priority==="较高" ? "amber" : "gray") +
      '<strong class="issue-amount">' + esc(money(item.amount)) + '</strong>', item.priority==="紧急" ? "red" : "amber")).join("") || emptyState()) +
    '</section><section class="panel" id="activity"><div class="panel-head"><h2>最近财务动态</h2><span>按时间排序</span></div>' +
    ([...demo.activity].sort((a,b)=>b.date.localeCompare(a.date)).map(item=>entryLink(item.route,{detail:item.detail},item.title,
      timeText(item.date),badge(item.status,item.tone),item.tone)).join("") || '<p class="activity-empty">暂无动态。</p>') +
    '</section></div><details class="coverage"><summary>各模块数据覆盖</summary><div>' +
    Object.keys(sourceLabels).filter(key=>key!=="activity").map(key=>'<div><strong>'+ sourceLabels[key]+"</strong>"+sourceLine(key)+"</div>").join("") +
    "</div></details>";
}

function selectField(label, name, values, empty) {
  const options = (empty ? [["", empty], ...values] : values);
  return "<label><span>" + esc(label) + '</span><select name="' + name + '" aria-label="' + esc(label) + '">' +
    options.map(([value, title]) => '<option value="' + esc(value) + '"' +
      (String(effective(name)) === value ? " selected" : "") + ">" + esc(title) + "</option>").join("") + "</select></label>";
}

function distinct(rows, key) {
  return [...new Set(rows.map(row => row[key]))].sort().map(value => [value, value]);
}

function effective(key) {
  const { page, filters } = pageState;
  if (key === "month" && page === "home") return demo.months.includes(filters.month) ? filters.month : demo.months[0];
  if (key === "month" && page === "payroll" && !filters.cashMonth) return filters.month || demo.months[0];
  return filters[key] || "";
}

function toolbar(placeholder, fields) {
  return '<form class="filter-bar" role="search"><label class="search-field"><span>搜索</span><input type="search" name="q" placeholder="' +
    esc(placeholder) + '" value="' + esc(effective("q")) +
    '" autocomplete="off"></label>' + fields.join("") + '<button type="button" id="clear-filters">重置</button></form>';
}

function selected(module) {
  const filters = {...pageState.filters};
  if (module === "payroll") filters.month = effective("month");
  return finance.filterRows(demo,module,filters);
}

function subtotal(result) {
  return money(result.value) + (result.partial && result.value != null ? " · 已核小计" : "");
}

function complete(module) {
  return demo.sources[module]?.complete === true;
}

function summaryLine(count, suffix) {
  return '<p class="results-count">' + count + " " + suffix + "</p>";
}

function emptyState() {
  return '<div class="empty"><strong>没有符合条件的记录</strong><p>试试其他筛选条件。</p></div>';
}

function monthChoices() {
  return demo.months.map(month => [month, month]);
}

function grouped(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const value = row[key];
    if (!groups.has(value)) groups.set(value, []);
    groups.get(value).push(row);
  }
  return groups;
}

function advances() {
  const toolbarHTML = toolbar("姓名、工地或编号", [
    selectField("登记月份", "month", monthChoices(), "全部月份"),
    selectField("扣回工资月", "deduction", [...monthChoices(), ["unknown","待核"]], "全部月份"),
    selectField("工地", "site", distinct(demo.advances, "site"), "全部工地"),
    selectField("状态", "status", Object.entries(statusNames), "全部状态")
  ]);
  const rows = selected("advances");
  const groups = grouped(rows,"worker");
  const workers = [...groups].filter(([worker])=>worker);
  const unassigned = [...groups].filter(([worker])=>!worker).flatMap(([,items])=>items);
  const renderGroup = (worker,items) => {
    const totals = finance.advanceSummary(items,complete("advances"));
    const summary = info([["已确认预支",subtotal(totals.confirmed)],["已扣回",subtotal(totals.deducted)],
      ["尚未扣回",subtotal(totals.open)],["待确认笔数",totals.pending + " 笔"]]);
    const counts = Object.entries(statusNames).map(([key, value]) => {
      const n = items.filter(r => r.kind === key).length;
      return n ? badge(value + " " + n + " 笔", toneFor(value)) : "";
    }).join("");
    const body = items.map(r =>
      '<article class="entry" id="' + esc(r.id) + '"><div class="entry-head"><strong>' + esc(r.site) + "</strong>" + badge(r.classification ?? (r.kind === "pending" && r.confirmed === false ? "疑似预支" : statusNames[r.kind]), toneFor(statusNames[r.kind])) + "</div>" +
      info([["登记日期", r.date], ["实际付款日", dateText(r.paidAt)], ["员工编号", r.worker], ["款项分类", r.classification ?? (r.confirmed === true ? "已确认预支" : "疑似预支")], ["登记金额", money(r.amount)], ["付款核证", r.payment], ["工资扣回月份", r.month ?? (r.kind === "exempt" ? "不适用" : "待核")], ["扣回核验", r.deductionStatus],
        ["已扣回金额", r.kind === "exempt" ? "不适用" : money(r.deducted)], ["尚未扣回金额", r.kind === "exempt" ? "不适用" : money(r.open)], ["待核事项", r.note]]) +
      proof(r.id, r.ref) + projectLinks(r.project, ["claims","invoices"]) + "</article>").join("");
    return card({ id:worker ? "worker-" + worker : "unassigned-" + items[0].id, title:nameOf(worker,items[0].payerName), side:counts, body:(worker ? summary : "") + body, open:items.some(r => r.id === effective("detail")) });
  };
  const results = workers.map(([worker,items])=>renderGroup(worker,items))
    .concat(unassigned.map(row=>renderGroup(null,[row])));
  return { heading:heading("advances", "按人员查看摘要，展开核对逐笔金额和扣回状态。"), toolbarHTML,
    results:summaryLine(finance.personCount(rows), "人 · " + rows.length + " 笔" + (unassigned.length ? " · " + unassigned.length + " 笔身份待核" : "")) +
      (results.join("") || emptyState()) };
}


function bankAmount(row, cashMonth) {
  const parts = finance.payrollParts(row,cashMonth).filter(part=>part.state==="verified");
  if (!parts.length) return !cashMonth && row.paidConfirmedZero === true ? 0 : null;
  return finance.sumKnown(parts,part=>part.amount).value;
}

function payroll() {
  const statuses = ["已发放", "部分发放", "已确认待发", "待核算", "付款证据待核", "工资资料不完整"];
  const cashMonth = effective("cashMonth");
  const filters = [
    selectField("工资所属月","month",monthChoices(),cashMonth ? "全部工资月" : null),
    selectField("银行出账月","cashMonth",monthChoices(),"按工资口径"),
    selectField("工地","site",distinct(demo.payroll,"site"),"全部工地"),
    selectField("状态","status",[["issues","发放异常"],["due","待付或余额待核"],...statuses.map(s=>[s,s])],"全部状态")
  ];
  const sums = (rows, read) => subtotal(finance.sumKnown(rows,read,complete("payroll")));
  const rows = selected("payroll");
  const verified = finance.distinctRows(rows.flatMap(row=>finance.payrollParts(row,cashMonth))).filter(part=>part.state==="verified");
  const stats = cashMonth
    ? [["银行出账月",cashMonth],["已核实付款",sums(verified,part=>part.amount)],["付款分笔",verified.length + " 笔"]]
    : [["工资所属月",effective("month")],["应发合计",sums(rows,row=>row.gross)],["实际应付",sums(rows,row=>row.net)],
      ["已核实付款",sums(rows,row=>bankAmount(row))],["剩余待付",sums(rows,row=>row.due)]];
  const results = [...grouped(rows,"worker")].flatMap(([worker,items])=> {
    const shown = worker ? [items] : items.map(row=>[row]);
    return shown.map(records=> {
      const payments = records.map(r=>{
        const parts = finance.payrollParts(r,cashMonth);
        const rule = demo.rates.find(item=>item.id===r.rule && item.worker===r.worker);
        const reference = rule ? '<a class="record-ref" href="' + esc(url("rates",{detail:rule.id})) +
          '">' + esc(rule.id) + '</a>' : '<span>待核</span>';
        const body = cashMonth
          ? info([["银行出账月",cashMonth],["已核实付款",money(bankAmount(r,cashMonth))]])
          : info([["应发工资",money(r.gross)],["员工 CPF",money(r.cpf)],["预支扣款",money(r.advance)],["其他扣款",money(r.other)],
            ["实际应付",money(r.net)],["已核实付款",money(bankAmount(r))],["剩余待付",money(r.due)]]);
        return '<article class="entry" id="'+esc(r.id)+'"><div class="entry-head"><strong>'+esc(r.month+" 工资 · "+(r.site ?? "工地待核"))+'</strong>'+
          badge(r.status,toneFor(r.status))+"</div>"+body+
          '<p class="proof">当期工资规则 '+reference+'</p>'+proof(r.id,r.ref)+
          '<h3 class="subheading">分笔付款</h3>'+
          (parts.map(part=>'<div class="receipt"><span>'+esc(dateText(part.date))+'</span><strong>'+
            esc(money(part.amount))+'</strong>'+badge(part.state==="verified"?"银行已核":"证据待核",part.state==="verified"?"green":"amber")+proof(part.id)+"</div>").join("") ||
            '<p class="hint">当前范围未找到分笔凭证。</p>')+"</article>";
      }).join("");
      const title = nameOf(worker,records[0].workerName) + "<small>"+esc([...new Set(records.map(r=>r.site).filter(Boolean))].join("、") || "工地待核")+"</small>";
      const side = records.length===1 ? badge(records[0].status,toneFor(records[0].status)) : badge(records.length+" 段工资");
      return card({id:"payroll-"+(worker ?? records[0].id),title,side,body:payments,open:records.some(r=>r.id===effective("detail"))});
    });
  });
  return { heading:heading("payroll",cashMonth ? "按银行出账月查看已核分笔，保留各笔工资所属月。" : "按工资所属月查看人员发放进度、分笔和费率依据。"),
    toolbarHTML:toolbar("姓名、工地或编号",filters),
    results:'<div class="module-summary" aria-label="工资汇总">'+info(stats)+'</div>'+
      summaryLine(finance.personCount(rows),"人 · "+rows.length+" 段工资")+(results.join("")||emptyState()) };
}

function rates() {
  const rows = selected("rates");
  const toolbarHTML = toolbar("常用或正式姓名",[
    selectField("适用状态","ruleScope",["当前适用","历史规则","未来规则","待核"].map(x=>[x,x]),"全部状态"),
    selectField("核验状态","status",distinct(demo.rates,"status"),"全部状态")
  ]);
  const results = [...grouped(rows,"worker")].map(([worker,items])=>{
    const order = ["当前适用","历史规则","未来规则","待核"];
    const sorted = [...items].sort((a,b)=>order.indexOf(finance.ruleScope(a,demo.asOf))-order.indexOf(finance.ruleScope(b,demo.asOf)) ||
      (b.start ?? "").localeCompare(a.start ?? ""));
    const detail = sorted.map(r=>{
      const scope = finance.ruleScope(r,demo.asOf);
      const isHourly = r.method === "夜班按小时";
      return '<article class="entry" id="'+esc(r.id)+'"><div class="entry-head"><strong>'+esc(scope)+'</strong>'+
        badge(r.status,toneFor(r.status))+'</div>'+
        info([["生效日",dateText(r.start)],["到期日",r.end ? dateText(r.end) : r.start ? "未设截止" : "待核"],
          ["底薪",isHourly?"不适用":money(r.base)],["白班 OT",isHourly?"不适用":r.ot==null?"待核":money(r.ot)+" / 小时"],
          ["夜班费率",r.night==null?"待核":money(r.night)+" / 小时"],["计薪方式",r.method]])+proof(r.id)+"</article>";
    }).join("");
    return card({id:"rates-"+worker,title:nameOf(worker),side:badge(finance.ruleScope(sorted[0],demo.asOf),"gray"),
      body:detail,open:items.some(r=>r.id===effective("detail"))});
  });
  return { heading:heading("rates","按核验状态和有效期查看现行与历史工资规则。"), toolbarHTML,
    results:summaryLine(finance.personCount(rows),"人 · "+rows.length+" 条规则")+(results.join("")||emptyState()) };
}

const claimFilters = [["cards","工卡待核"],["ready","待发送"],["certify","待认证"],["certified","已认证待开票"],["invoiced","已开票"],["paid","回款已核"]];
const stageStates = {verified:["已核","green"],pending:["待处理","amber"],missing:["缺证","red"],unknown:["待核","gray"]};

function stageBadge(step) {
  const [label, tone] = stageStates[step?.state] ?? stageStates.unknown;
  return badge(label,tone);
}

function claimTags(row) {
  if (row.candidate) return badge("12 月初待核", "amber");
  return claimFilters.filter(([key])=>finance.claimMatches(row,key)).map(([,label])=>badge(label,toneFor(label))).join("") || badge("阶段待核");
}

function claims() {
  const rows = selected("claims");
  const toolbarHTML = toolbar("工地、客户或编号",[
    selectField("施工月份","month",monthChoices(),"全部月份"),
    selectField("业务事项","status",claimFilters,"全部阶段")
  ]);
  const results = [...grouped(rows,"site")].map(([site,items])=>{
    const ordered = [...items].sort((a,b)=>b.month.localeCompare(a.month));
    const body = ordered.map(r=>
      '<article class="entry" id="'+esc(r.id)+'"><div class="entry-head"><strong>'+esc(r.month+" 施工")+'</strong>'+claimTags(r)+'</div>'+
      '<ol class="steps" aria-label="各阶段核验状态">'+finance.stages.map(([key,label])=>{
        const step = r.stages?.[key];
        return '<li><span>'+esc(label)+'</span>'+stageBadge(step)+(step?.date ? '<small>'+esc(step.date)+'</small>' : "")+
          (step?.ref ? proof(r.id,step.ref) : "")+'</li>';
      }).join("")+'</ol>'+info([["Claim 编号",r.number],["项目编号",r.project],["来源所列金额",money(r.amount)],["待处理事项",r.note]])+proof(r.id,r.ref)+projectLinks(r.project,["advances","invoices"])+"</article>").join("");
    return card({id:"claim-site-"+site,title:"<strong>"+esc(site)+"</strong><small>"+esc(ordered[0].client)+"</small>",
      side:'<b class="card-amount">'+new Set(items.map(r=>r.month)).size+" 个施工月 · "+items.length+" 笔</b>",
      body,open:items.some(r=>r.id===effective("detail"))});
  });
  const showMatrix = rows.length && results.length;
  const candidates = rows.filter(row=>row.candidate).length;
  const report = summaryLine(results.length,"个工地 · "+(rows.length-candidates)+" 条本期记录"+(candidates ? " · "+candidates+" 个待核项目" : ""));
  return { heading:heading("claims","按工地和施工月份查看结算，七个阶段各自显示核验依据。"), toolbarHTML,
    results:report+(showMatrix ? claimMatrix(rows) : "")+(results.join("")||emptyState()) };
}

function claimMatrix(rows) {
  const months = [...new Set(rows.map(r=>r.month))].sort().reverse();
  const groups = grouped(rows,"site");
  const columns = months.map(month=>'<th scope="col">'+esc(month)+"</th>").join("");
  const body = [...groups].map(([site,items]) => '<tr><th scope="row">'+esc(site)+"</th>"+
    months.map(month=>{
      const inMonth = items.filter(row=>row.month===month);
      return "<td>"+(inMonth.map(row=>'<a class="matrix-link" href="'+esc(url("claims",{...pageState.filters,detail:row.id}))+
        '"><strong>'+esc(row.id)+'</strong><small>'+esc(money(row.amount))+'</small><span>'+claimTags(row)+'</span></a>').join("") ||
        '<span class="hint">暂无记录</span>')+"</td>";
    }).join("")+"</tr>").join("");
  return '<section class="claim-matrix"><h2>月度结算矩阵</h2><table><thead><tr><th scope="col">工地</th>'+columns+
    "</tr></thead><tbody>"+body+"</tbody></table></section>";
}

function invoices() {
  const receiptView = effective("view") === "receipts";
  const dataset = receiptView ? demo.receipts : demo.invoices;
  const statusOptions = receiptView ? [["verified","银行已核"],["unallocated","到账待分配"]] :
    [["outstanding","有未收或待核"],["overdue","逾期"],...distinct(demo.invoices,"status")];
  const filterFields = [
    selectField(demo.real && !receiptView ? "开票月份" : "施工月份","month",monthChoices(),"全部月份"),
    selectField("客户","client",distinct(dataset,"client"),"全部客户"),
    selectField("工地","site",distinct(dataset.filter(r=>r.site),"site"),"全部工地"),
    selectField("状态","status",statusOptions,"全部状态"),
    receiptView ? selectField("银行到账月","cashMonth",monthChoices(),"全部月份") :
      selectField("账龄","age",["未逾期","1–30 天","31–60 天","61–90 天","90 天以上","待核"].map(s=>[s,s]),"全部账龄")
  ];
  const rows = selected("invoices");
  const switcher = '<nav class="view-switch" aria-label="发票与银行到账视图"><a href="#invoices"' +
    (!receiptView?' aria-current="page"':"") + '>发票与账龄</a><a href="#invoices?view=receipts"' +
    (receiptView?' aria-current="page"':"") + '>银行到账</a></nav>';
  const sum = read=>subtotal(finance.sumKnown(rows,read,complete("invoices")));
  const stats = receiptView ? [["已核银行到账",sum(r=>r.state==="verified"?r.amount:null)],["未分配到账",sum(r=>r.state==="verified"?r.unallocated:null)]] :
    [["票面金额",sum(r=>r.amount)],[demo.real ? "窗口内余额" : "账面未收",sum(r=>r.open)],
      [demo.real ? "逾期" : "逾期余额", demo.real ? "缺全量账龄" : subtotal(finance.sumKnown(rows.filter(r=>finance.age(r,demo.asOf).days>0),r=>r.open,complete("invoices")))],
      ["账龄截至",demo.real ? "待核" : dateText(demo.asOf)]];
  const results = receiptView ? rows.map(r=>card({id:r.id,title:"<strong>"+esc(r.id)+"</strong><small>"+esc(r.client ?? "客户待核")+"</small>",
    side:badge(r.unallocated>0 ? "到账待分配" : r.state==="verified" ? "银行已核" : "待核",r.unallocated>0?"amber":"gray"),
    body:info([["银行到账日",dateText(r.date)],["银行核证金额",money(r.amount)],["未分配金额",money(r.unallocated)],["施工月",r.month]])+
      (r.allocations.map(a=>'<div class="receipt"><a class="record-ref" href="'+esc(url("invoices",{detail:a.invoiceId}))+'">'+
        esc(a.invoiceId)+'</a><strong>'+esc(money(a.amount))+"</strong></div>").join("")||'<p class="hint">尚未关联发票。</p>')+proof(r.id),
    open:r.id===effective("detail")})) : rows.map(r=>{
      const aging = finance.age(r,demo.asOf);
      const related = finance.distinctRows(demo.receipts).flatMap(receipt=>receipt.state==="verified" ? receipt.allocations
        .filter(a=>a.invoiceId===r.id).map(a=>({id:receipt.id,date:receipt.date,amount:a.amount})) : []);
      return card({id:r.id,title:"<strong>"+esc(r.id)+"</strong><small>"+esc(r.client+" · "+(r.site ?? "工地待核"))+"</small>",
        side:badge(aging.days>0?"逾期":r.status,toneFor(aging.days>0?"逾期":r.status))+'<b class="card-amount">'+esc(money(r.open))+" 未收</b>",
        body:info([["施工月",r.month],["项目编号",r.project],["QB 来源日期",dateText(r.snapshotDay)],["开票日",dateText(r.date)],["票面金额",money(r.amount)],["到期日",dateText(r.due)],
          ["账面已收",money(r.bookPaid)],["账面未收",money(r.open)],["账龄",aging.band],
          ["逾期天数",aging.days==null?"待核或不适用":aging.days+" 天"]])+proof(r.id,r.ref)+projectLinks(r.project,["advances","claims"])+
          '<h3 class="subheading">银行回款分配</h3>'+
          (related.map(a=>'<div class="receipt"><span>'+esc(dateText(a.date))+"</span><strong>"+esc(money(a.amount))+
            '</strong><a class="record-ref" href="'+esc(url("invoices",{view:"receipts",detail:a.id}))+'">'+esc(a.id)+"</a></div>").join("") ||
           '<p class="hint">当前覆盖范围未找到已核回款。</p>'),open:r.id===effective("detail")});
    });
  return { heading:heading("invoices","按账龄查看 QuickBooks 未收余额，按银行核证查看到账和发票分配。"),
    toolbarHTML:switcher+toolbar(receiptView?"到账编号、客户或工地":"发票号、客户或工地",filterFields),
    results:'<div class="module-summary" aria-label="应收汇总">'+info(stats)+'</div>'+
      summaryLine(rows.length,receiptView?"笔到账":"张发票")+(results.join("")||emptyState()) };
}

const views = { advances, payroll, rates, claims, invoices };

function render() {
  Object.assign(pageState, where());
  const { page } = pageState;
  document.querySelector("[data-module-nav], #navigation").innerHTML = visibleModules.map(key => {
    const [label,icon] = modules[key];
    return '<a href="' + url(key) + '"' + (page === key ? ' aria-current="page"' : "") +
      '><span class="nav-icon" aria-hidden="true">' + icon + "</span><span>" + esc(label) + "</span></a>";
  }).join("");
  document.querySelector("#crumb").textContent = modules[page][0];
  document.title = modules[page][0] + " · 嘉安财务管理中心";
  document.querySelectorAll(".brand, .mobile-brand").forEach(link => {link.href = url(defaultModule);});
  if (page === "advances" && typeof advanceLedger !== "undefined") {
    advanceLedger.render(demo, pageState.filters);
    return;
  }
  if (page === "claims" && typeof settlementView !== "undefined") {
    settlementView.render(demo, pageState.filters);
    return;
  }
  if (page === "payroll" && typeof payrollRegister !== "undefined") {
    payrollRegister.render(demo, pageState.filters);
    return;
  }
  if (page === "home") {
    content.innerHTML = dashboard();
    content.querySelectorAll("form").forEach(form => form.addEventListener("change", event => {
      if (!event.target.name) return;
      const filters = {...pageState.filters,[event.target.name]:event.target.value};
      history.replaceState(null,"",url(page,filters));
      const previousY = window.scrollY;
      render();
      window.scrollTo(0,event.target.name === "month" ? 0 : previousY);
      content.querySelector('select[name="'+event.target.name+'"]')?.focus({preventScroll:true});
    }));
  } else {
    const view = views[page]();
    content.innerHTML = view.heading + view.toolbarHTML + '<section id="results" aria-label="筛选结果" aria-live="polite">' + view.results + "</section>";
    const form = content.querySelector("form");
    form.addEventListener("submit", event => event.preventDefault());
    form.addEventListener("input", event => {
      if (!event.target.name) return;
      const next = { ...pageState.filters, [event.target.name]:event.target.value };
      if (page==="payroll" && event.target.name==="cashMonth" && !event.target.value && !next.month) next.month = demo.months[0];
      delete next.detail;
      pageState.filters = next;
      history.replaceState(null, "", url(page,next));
      if (page==="payroll" && event.target.name==="cashMonth") {
        render();
        content.querySelector('select[name="cashMonth"]')?.focus({preventScroll:true});
      } else {
        content.querySelector("#results").innerHTML = views[page]().results;
      }
    });
    content.querySelector("#clear-filters").addEventListener("click", () => {
      history.replaceState(null,"",url(page,page === "invoices" && effective("view") === "receipts" ? {view:"receipts"} : {}));
      render();
      content.querySelector("input").focus();
    });
  }
  if (effective("section") === "activity") document.querySelector("#activity")?.scrollIntoView();
  else if (effective("detail")) document.getElementById(effective("detail"))?.scrollIntoView({ block:"nearest" });
  else window.scrollTo(0,0);
}

content.addEventListener("click", async event => {
  const button = event.target.closest("[data-record]");
  if (!button) return;
  const {record,reference} = button.dataset;
  document.querySelector("#evidence-body").innerHTML =
    '<p class="release-version">' + (demo.real ? "本地来源记录" : "模拟证据 · 待接入正式授权") + '</p>' +
    info([["记录编号",record],["证据引用",reference]]) +
    '<p class="hint">' + (demo.real ? "原件由财务在内部系统核对。" : "正式版每次打开均检查当前账户的记录范围和凭证权限。") + '</p>';
  document.querySelector("#evidence").showModal();
  if (typeof lookupEvidence === "function") {
    const details = await lookupEvidence(record);
    if (details && button.isConnected && document.querySelector("#evidence").open) {
      document.querySelector("#evidence-body").innerHTML =
        info([["记录编号",record],["证据引用",reference],...details]);
    }
  }
});

// Phone top navigation (GH-20261129-10): one menu button opens the module list under the top bar.
(() => {
  const toggle = document.querySelector(".nav-toggle");
  const shell = document.querySelector(".shell");
  if (!toggle || !shell) return;
  toggle.hidden = visibleModules.length < 2;
  const setOpen = open => {
    if (open) {
      const bar = document.querySelector(".topbar").getBoundingClientRect();
      shell.style.setProperty("--topbar-height", Math.max(0, Math.round(bar.bottom)) + "px");
    }
    shell.classList.toggle("nav-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "关闭财务模块菜单" : "打开财务模块菜单");
  };
  toggle.addEventListener("click", () => setOpen(!shell.classList.contains("nav-open")));
  document.addEventListener("click", event => {
    if (shell.classList.contains("nav-open") && !event.target.closest("#navigation, .nav-toggle")) setOpen(false);
  });
  document.querySelector("[data-module-nav], #navigation").addEventListener("click", event => {
    if (event.target.closest("a")) setOpen(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && shell.classList.contains("nav-open")) { setOpen(false); toggle.focus(); }
  });
  window.addEventListener("hashchange", () => setOpen(false));
})();

window.addEventListener("hashchange", render);
document.querySelectorAll("[data-release]").forEach(button =>
  button.addEventListener("click", () => document.querySelector("#release").showModal()));
render();
