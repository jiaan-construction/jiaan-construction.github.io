"use strict";

const payrollRegister = (() => {
  const moneyText = value => Number.isSafeInteger(value) ? (value < 0 ? "−" : "") + money(Math.abs(value)).replace(/^SGD\s*/,"S$") : "—";

  function amountList(rows, field) {
    const result = finance.sumKnown(rows,row=>row[field]);
    if (result.partial && !result.value) return {amount:null,partial:true};
    return {amount:result.value,partial:result.partial};
  }

  function groupRows(rows, people) {
    return [...grouped(rows,"employee")].map(([key, slips]) => {
      const [display,legal] = people[slips[0].worker] ?? [slips[0].workerName,slips[0].workerName];
      const totals = Object.fromEntries(["gross","paid","due"].map(field=>[field,amountList(slips,field)]));
      const status = slips.every(slip=>slip.status==="已付") ? "已付" :
        slips.every(slip=>slip.status.startsWith("已付")) ? "已付（用户确认）" :
        slips.every(slip=>slip.status==="未付") ? "未付" :
        slips.some(slip=>slip.paid>0) ? "部分支付" : "待核验";
      return {key,slips,display,legal,totals,status};
    }).sort((a,b)=>a.display.localeCompare(b.display,"zh-Hans"));
  }

  // GH-20261129-13: the page summarises, the payslip proves. Expanded view = salary lines + net + original;
  // identity, payee details and formulas stay in the payslip. Anything a manager must act on is always shown.
  const shortLabel = label => String(label).replace(/^[A-Za-z][A-Za-z .()/&'-]*\s+(?=\S)/, "") || label;
  const monthTitle = month => typeof jiaanUI === "object" ? jiaanUI.monthTitle(month) : month;

  function alerts(row) {
    const list = [];
    if (row.due > 0) list.push(["red", "未发余额 " + moneyText(row.due)]);
    if (row.paid !== null && row.net !== row.paid) list.push(["amber", "已核银行工资与扣后应付相差 " + moneyText(Math.abs(row.net - row.paid)) + "，付款覆盖待核"]);
    if (row.parts.some(part => part.bank != null && part.wage == null)) list.push(["amber", "银行出账与原单工资不一致，暂不计入已发工资"]);
    const pending = row.parts.filter(part => !part.verified).length;
    if (pending) list.push(["amber", pending + " 笔付款银行出账未核"]);
    if (!row.parts.length && row.net > 0) list.push(["amber", "原单无可确认付款记录"]);
    if (row.confirmedDraft) list.push(["gray", "原单标草算，金额及付款由用户确认"]);
    return list.length ? '<ul class="payroll-alerts">' + list.map(([tone, text]) =>
      '<li class="payroll-alert payroll-alert-' + tone + '">' + esc(text) + '</li>').join("") + '</ul>' : "";
  }

  function paymentList(parts) {
    return parts.map(part => {
      const check = part.verified ? "银行出账已核" + (part.check?.date ? "（" + part.check.date + " 按银行流水核证）" : "") : "银行出账未核";
      const behind = part.verified && /待核/.test(part.docNote || "") ? '<small class="payroll-note">发薪单出单时写「' +
        esc(part.docNote) + '」，之后已按银行流水核实，以核证为准。</small>' : (part.docNote ? '<small>发薪单：' + esc(part.docNote) + '</small>' : "");
      const extra = [part.passThrough != null ? "代转款 " + moneyText(part.passThrough) + "（不计工资）" : "",
        part.advance != null ? "预支 " + moneyText(part.advance) + "（不计工资）" : ""].filter(Boolean).join(" · ");
      return '<li class="payroll-payment"><span><b>' + esc(part.date || "日期待核") + '</b><small>' + esc(check) + '</small>' +
        (extra ? '<small>' + esc(extra) + '</small>' : "") + behind + '<small class="payroll-ref">' + esc(part.ref) + '</small></span>' +
        '<strong>' + esc(moneyText(part.wage ?? part.bank)) + '</strong></li>';
    }).join("");
  }

  // GH-20261129-15: originals open from one entry per person (all of that month's payslips in one scroll) and one
  // entry per month; each payslip keeps its own evidence link.
  const hasOriginal = row => typeof evidenceViewer === "object" && evidenceViewer.count(row.id) > 0;
  const slipItem = row => ({record: row.id, caption: monthTitle(row.month) + " · 发薪单" +
    (row.period && row.period !== "1–31" ? "（" + row.period + "）" : "") + " · 扣后应付 " + moneyText(row.net),
    chip: row.workerName || row.id});

  function statement(row) {
    const original = hasOriginal(row);
    const lines = row.items.map(item => '<li><span>' + esc(shortLabel(item.label)) +
      (!original && item.basis ? '<small>' + esc(item.basis) + '</small>' : "") + '</span><strong>' +
      esc(moneyText(item.amount)) + '</strong></li>').join("");
    return '<div class="payroll-statement"><h3>' + esc(monthTitle(row.month)) +
      (row.period && row.period !== "1–31" ? '<small>' + esc(row.period) + '</small>' : "") + '</h3>' + alerts(row) +
      '<ul class="payroll-lines">' + lines + '<li class="payroll-net"><span>扣后应付</span><strong>' + esc(moneyText(row.net)) + '</strong></li></ul>' +
      (!original ? '<p class="hint">没有原始发薪单，上方保留计算依据。</p>' : "") +
      '<details class="payroll-source"><summary>付款记录与核验详情</summary>' +
      (row.parts.length ? '<ul class="payroll-lines payroll-payments">' + paymentList(row.parts) + '</ul>' : '<p class="hint">原单无可确认付款记录。</p>') +
      '<dl class="payroll-meta"><div><dt>已核实发</dt><dd>' + esc(moneyText(row.paid)) + '</dd></div>' +
      '<div><dt>发薪单</dt><dd>' + esc(row.ref) + '</dd></div><div><dt>SHA-256</dt><dd>' + esc(row.sourceHash) + '</dd></div></dl></details></div>';
  }

  function personRow(person) {
    const initial=person.display.match(/[\p{L}]/u)?.[0].toUpperCase() || "—";
    const tone = {"已付":"green","已付（用户确认）":"gray",部分支付:"amber",未付:"red",待核验:"gray"}[person.status];
    return '<details class="advance-entry payroll-entry" id="'+esc(person.key)+'">'+
      '<summary class="payroll-row"><span class="advance-person"><span class="advance-portrait" aria-hidden="true">'+esc(initial)+'</span>'+
      '<span class="advance-ident"><strong class="advance-worker-name">'+esc(person.display)+'</strong>'+
      (person.display.toLowerCase()!==person.legal.toLowerCase()?'<small class="advance-legal">'+esc(person.legal)+'</small>':'')+
      '</span></span><span class="payroll-figures">'+
      ["gross","paid","due"].map((field,index)=>'<span><small>'+["应发","已发","余额"][index]+'</small><strong>'+
        esc(moneyText(person.totals[field].amount))+'</strong>'+(person.totals[field].partial&&person.totals[field].amount!=null?'<small>已核小计</small>':'')+'</span>').join("")+
      '</span><span class="payroll-row-status">'+badge(person.status,tone)+'<span class="advance-chevron" aria-hidden="true">›</span></span></summary>'+
      '<div class="advance-inline">'+person.slips.map(statement).join("")+
      (typeof evidenceViewer === "object" ? evidenceViewer.collection("pay-"+person.key, person.slips.map(row=>({...slipItem(row),
        chip: monthTitle(row.month) + (row.period && row.period !== "1–31" ? " " + row.period : "")})), "查看原始发薪单") : "")+'</div></details>';
  }

  function render(data, filters) {
    const validRows=data.payroll.filter(row=>Array.isArray(row.items));
    const months=[...new Set([...Object.keys(data.payrollCoverage || {}),...validRows.map(row=>row.month)])].sort().reverse();
    const month=months.includes(filters.month) ? filters.month : months[0];
    const selected=validRows.filter(row=>row.month===month);
    const people=groupRows(selected.map(row=>({...row,employee:row.worker || row.workerName})),data.people);
    const paidCount=people.filter(person=>person.status.startsWith("已付") || person.totals.paid.amount>0).length;
    const coverage=data.payrollCoverage?.[month];
    const metrics=[["发薪人数",selected.length ? paidCount+" 人":"—",false], ...[
      ["应发工资总额","gross"],["已发工资总额","paid"],["未发工资余额","due"]
    ].map(([label,key])=>{const total=amountList(selected,key);return [label,selected.length?moneyText(total.amount):"—",total.partial];})];
    content.innerHTML='<section class="advance-page payroll-register"><div class="payroll-month">'+
      '<label>工资所属月份 <select aria-label="工资所属月份" '+(!months.length?"disabled":"")+'>'+
      months.map(value=>'<option value="'+esc(value)+'"'+(value===month?" selected":"")+'>'+esc(value)+'</option>').join("")+
      '</select></label></div><section class="advance-overview payroll-overview" aria-label="月度工资汇总">'+
      metrics.map(([label,value,partial])=>'<div><span>'+label+'</span><strong>'+esc(value)+'</strong>'+
        (partial && value!=="—"?'<small>已核小计</small>':'')+'</div>').join("")+
      '<p>'+(coverage ? esc("覆盖 "+selected.length+" 份发薪单、"+people.length+" 位人员。"+
        (coverage.accepted ? coverage.accepted+" 份原标草算，由用户确认；已发金额只计有金额依据的付款。" : "")+
        (coverage.excluded ? coverage.excluded+" 份草算未计入。" : "")) : "暂无工资来源。")+'</p></section>'+
      (people.length?'<div class="advance-table payroll-table">'+people.map(personRow).join("")+'</div>'+
        (typeof evidenceViewer === "object" ? evidenceViewer.collection("pay-month-"+month, people.flatMap(person=>person.slips.map(row=>({
          ...slipItem(row), caption: person.display + " · " + slipItem(row).caption, chip: person.display}))), "查看本月全部原始发薪单") : ""):
        '<div class="empty">该月暂无正式发薪单。</div>')+'</section>';
    content.querySelector("select").addEventListener("change",event=>{
      location.hash=url("payroll",{month:event.target.value});
    });
  }
  return {render};
})();
