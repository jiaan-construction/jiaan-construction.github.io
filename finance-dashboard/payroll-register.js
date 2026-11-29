"use strict";

const payrollRegister = (() => {
  const moneyText = value => Number.isSafeInteger(value) ? money(value).replace(/^SGD\s*/,"S$") : "—";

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

  function cells(items) {
    return items.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join("");
  }

  function paymentList(parts) {
    return parts.map(part=>'<li class="payroll-payment">'+info([
      ["付款日期",part.date || "—"],["银行出账",moneyText(part.bank)],["工资金额",moneyText(part.wage)],
      ...(part.passThrough != null ? [["代转款（不计工资）",moneyText(part.passThrough)]] : []),
      ...(part.advance != null ? [["预支（不计工资）",moneyText(part.advance)]] : []),
      ["核验",part.verified ? "出账已核" : "原单列示"],
      ["来源",part.ref]
    ])+'</li>').join("");
  }

  function statement(row) {
    const fields=[["正式姓名",row.workerName],...(row.worker?[["员工编号",row.worker]]:[]),...row.identity];
    const payments=paymentList(row.parts);
    const variance = row.paid !== null && row.net !== row.paid;
    const unallocated = row.parts.some(part=>part.bank!=null && part.wage==null);
    const original = typeof evidenceViewer === "object" ? evidenceViewer.button(row.id,"查看原始发薪单") : "";
    return '<div class="payroll-statement"><h3>'+esc(row.month+" · "+row.period)+'</h3>'+original+
      (row.confirmedDraft ? '<p class="hint">原单标草算，金额及付款由用户确认。</p>' : "")+
      '<h4>收款资料</h4><dl class="info-grid">'+cells(fields)+'</dl>'+
      '<h4>工资金额拆分</h4><ul class="payroll-lines">'+
      row.items.map(item=>'<li><span>'+esc(item.label)+(item.basis?'<small>'+esc(item.basis)+'</small>':'')+
        '</span><strong>'+esc(moneyText(item.amount))+'</strong></li>').join("")+
      '</ul>'+info([["应发工资",moneyText(row.gross)],["扣后应付",moneyText(row.net)],["已核实发",moneyText(row.paid)],["未发余额",moneyText(row.due)]])+
      (variance ? '<p class="hint">已核银行工资与原单净额相差 '+esc(moneyText(Math.abs(row.net-row.paid)))+'，付款覆盖仍需核对。</p>' : "")+
      (unallocated ? '<p class="hint">银行出账与原单工资不一致，金额暂不计入已发工资汇总。</p>' : "")+
      '<h4>付款记录</h4>'+(payments?'<ul class="payroll-lines">'+payments+'</ul>':'<p class="hint">原单无可确认付款记录。</p>')+
      '<details class="payroll-source"><summary>原始发薪单引用</summary>'+
      info([["原件",row.ref],["页码",1],["SHA-256",row.sourceHash]])+'</details></div>';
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
      '<div class="advance-inline">'+person.slips.map(statement).join("")+'</div></details>';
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
      (people.length?'<div class="advance-table payroll-table">'+people.map(personRow).join("")+'</div>':
        '<div class="empty">该月暂无正式发薪单。</div>')+'</section>';
    content.querySelector("select").addEventListener("change",event=>{
      location.hash=url("payroll",{month:event.target.value});
    });
  }
  return {render};
})();
