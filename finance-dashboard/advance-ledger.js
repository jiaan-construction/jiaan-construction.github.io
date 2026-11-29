"use strict";

const advanceLedger = (() => {
  const tabs = [["current","当前往来"],["history","已结清历史"]];

  function reviewKeys(row) {
    const keys = [...(row.reviewChecks || [])];
    if (!row.worker) keys.push("identity");
    if (!row.confirmed) keys.push("purpose");
    if (row.payment !== "银行出账已核" && row.bankVerified !== true) keys.push("bank");
    if (row.confirmed && row.kind !== "exempt") {
      if (!row.month) keys.push("plan");
      if (row.deducted == null) keys.push("deduction");
      if (row.open == null) keys.push("balance");
    }
    return [...new Set(keys)];
  }

  function workerSummary(rows, coverageComplete) {
    const confirmed = rows.filter(row => row.confirmed === true);
    const collectible = confirmed.filter(row => row.kind !== "exempt");
    const totals = finance.advanceSummary(rows, coverageComplete);
    const review = rows.filter(row => reviewKeys(row).length).length;
    const open = totals.open;
    const explicitlyClosed = coverageComplete && collectible.length > 0 && review === 0 &&
      collectible.every(row => row.open === 0 && Number.isSafeInteger(row.deducted));
    let state = "review";
    if (explicitlyClosed) state = "closed";
    else if (open.value > 0) state = "open";
    else if (coverageComplete && confirmed.length && !collectible.length && !review) state = "exempt";
    return {...totals, state, review};
  }

  function person(data, uid) {
    const [display, legal] = data.advanceNames?.[uid] ?? data.people[uid] ?? ["", ""];
    return {...data.advanceProfiles?.[uid], display:display || legal, legal};
  }

  function queryLedger(data) {
    const records = finance.distinctRows(data.advances);
    const sourceComplete = data.sources.advances?.complete === true;
    const employees = [...grouped(records.filter(row=>row.worker),"worker")].map(([uid, rows]) => {
      const profile = person(data,uid);
      return ledgerGroup("worker-"+uid, rows, profile, sourceComplete || profile.advanceCoverageComplete === true);
    });
    const contacts = new Map();
    for (const row of records.filter(row=>!row.worker)) {
      const key = row.payeeGroup || row.id;
      if (!contacts.has(key)) contacts.set(key,[]);
      contacts.get(key).push(row);
    }
    const other = [...contacts].map(([key, rows]) => ledgerGroup("contact-"+key, rows,
      {display:rows[0].payerName || "未登记姓名", unmatched:true}, false));
    const groups = [...employees,...other];
    const registered = records.filter(row=>row.confirmed);
    return {groups, registered, total:finance.sumKnown(registered,row=>row.amount,sourceComplete)};
  }

  function ledgerGroup(key, rows, profile, complete) {
    const recent = rows.filter(row=>row.confirmed).map(row=>row.date).filter(Boolean).sort().at(-1);
    const account = workerSummary(rows,complete);
    // GH-20261129-14: settled comes only from the payroll deduction register (balance 0, nothing pending).
    if (profile.ledger) account.state = profile.ledger.settled ? "closed" : profile.ledger.balance > 0 ? "open" : "review";
    return {key, rows, profile, recent, account};
  }

  function moneyShort(value) {
    return "S$" + new Intl.NumberFormat("en-SG",{minimumFractionDigits:2,maximumFractionDigits:2}).format(value / 100);
  }

  function shortDate(value) {
    return value ? value.slice(5,7).replace(/^0/,"")+"月"+value.slice(8,10).replace(/^0/,"")+"日" : "";
  }

  function portrait(profile) {
    const initial = profile.display.match(/[\p{L}]/u)?.[0].toUpperCase() || "—";
    const photo = typeof profile.photo === "string" &&
      /^(?:\.\/)?(?:avatars\/sample-[1-4]\.webp|\/api\/workers\/[A-Za-z0-9_-]+\/portrait)$/.test(profile.photo);
    return '<span class="advance-portrait" aria-hidden="true">' + esc(initial) +
      (photo ? '<img src="'+esc(profile.photo)+'" alt="">' : "") + '</span>';
  }

  function evidence(row, entry) {
    const facts = [
      ["付款登记编号",row.id],
      ["来源",entry.ref || row.ref],
      ["银行出账",row.payment],
      ["实际付款日",row.paidAt],
      ...(Number.isSafeInteger(row.deducted) ? [["实际扣回",moneyShort(row.deducted)]] : []),
      ["原件存档",viewable(row.id) ? "已加密上线，可点「查看原始凭证」" :
        row.evidenceFile ? "按登记编号从付款索引查看" : "银行凭证待补"]
    ];
    return '<details class="advance-evidence"><summary>凭证与核验</summary>'+info(facts)+
      proof(row.id,entry.ref || row.ref)+'</details>';
  }

  const viewable = id => typeof evidenceViewer === "object" && evidenceViewer.count(id) > 0;

  function entryHtml(entry) {
    const {row} = entry;
    if (entry.pendingCash) return '<li class="advance-transaction advance-pending-cash"><div class="advance-transaction-main"><div><b>现金归还 · 待核</b><small>'+
      esc([entry.date, entry.status].filter(Boolean).join(" · "))+'</small></div><strong>'+esc(moneyShort(entry.amount))+'</strong></div>'+
      (entry.note ? '<p class="advance-note">'+esc(entry.note)+'</p>' : "")+'</li>';
    if (entry.id !== row.id) return '<li class="advance-transaction advance-recovery" id="'+esc(entry.id)+'"><div class="advance-transaction-main"><div><b>'+
      esc(entry.title)+'</b><small>'+esc([entry.date, entry.check].filter(Boolean).join(" · "))+'</small></div><strong>−'+
      esc(moneyShort(entry.amount))+'</strong></div>'+(viewable(entry.id) ? evidenceViewer.button(entry.id,"查看扣回发薪单") : "")+'</li>';
    return '<li class="advance-transaction" id="'+esc(entry.id)+'"><div class="advance-transaction-main"><div><b>'+
      esc(entry.title)+'</b><small>'+esc([entry.date,row.deductionStatus || (row.month && row.month+" 工资")].filter(Boolean).join(" · "))+
      '</small></div><strong>'+esc(Number.isSafeInteger(entry.amount)?moneyShort(entry.amount):"—")+'</strong></div>'+
      (entry.id===row.id && viewable(row.id) ? evidenceViewer.button(row.id) : "")+
      evidence(row,entry)+'</li>';
  }

  function statement(group) {
    const {account,profile,rows} = group;
    const dates = rows.map(row=>row.date).filter(Boolean).sort();
    const entries = rows.flatMap(row => [
      {row,id:row.id,date:row.date,amount:row.amount,title:row.confirmed ?
        (row.id.startsWith("ADV-") ? "预支调整登记" : "预支登记") : "其他往来"},
      ...(row.verifiedMovements || []).filter(entry=>entry.verified===true).map(entry=>({...entry,row}))
    ]).sort((a,b)=>(b.date||"").localeCompare(a.date||""));
    const ledger = profile.ledger;
    const known = ledger ? [
      ["预支合计",ledger.advanced],["已从工资扣回",ledger.wage],...(ledger.cash ? [["已现金归还",ledger.cash]] : []),
      ["余额",ledger.balance],
      ...ledger.planned.map(([month,value])=>["计划 "+month+" 工资扣回",value]),
      ...(ledger.unscheduled ? [["扣回安排未定",ledger.unscheduled]] : [])
    ].map(([label,value])=>[label,moneyShort(value)]) : [
      ["登记预支金额",account.confirmed.value],
      ["期初未结清余额",profile.openingBalance],
      ["已核实扣回",account.deducted.value],
      ["已核实未扣回余额",account.open.partial ? null : account.open.value]
    ].filter(([,value])=>Number.isSafeInteger(value)).map(([label,value])=>[label,moneyShort(value)]);
    const alerts = ledger ? [...ledger.held.map(text=>text.replace(/^[^：]*：/,"")),
      ...ledger.cashPending.map(c=>"现金归还 "+moneyShort(c.amount)+" 待核，未计入余额")] : [];
    entries.push(...(ledger?.cashPending || []).map(c=>({...c,pendingCash:true,row:rows[0]})));
    entries.sort((a,b)=>(b.date||"").localeCompare(a.date||""));
    return '<section class="advance-inline" aria-label="个人预支账本"><div class="advance-statement-title"><h2>个人预支账本</h2>'+
      (dates.length ? '<span>登记期间 '+esc(dates[0] === dates.at(-1) ? dates[0] : dates[0]+" 至 "+dates.at(-1))+'</span>' : '')+
      '</div>'+(alerts.length ? '<ul class="payroll-alerts">'+alerts.map(text=>'<li class="payroll-alert payroll-alert-amber">'+esc(text)+'</li>').join("")+'</ul>' : "")+
      (known.length ? info(known) : "")+
      '<ol class="advance-timeline">'+entries.map(entryHtml).join("")+'</ol></section>';
  }

  function rowHtml(group) {
    const {profile,account,recent,key,rows} = group;
    const advance = account.confirmed.value;
    const other = advance == null ? finance.sumKnown(rows,row=>row.amount,false).value : null;
    const style = account.state === "closed" ? " settled" : "";
    return '<details class="advance-entry" id="'+esc(key)+'"><summary class="advance-row"><span class="advance-person">'+
      portrait(profile)+'<span class="advance-ident"><strong class="advance-worker-name">'+esc(profile.display)+
      (profile.unmatched?'<small class="advance-pending">收款人</small>':'')+'</strong>'+
      (profile.legal && profile.display.toLocaleLowerCase()!==profile.legal.toLocaleLowerCase()?
        '<small class="advance-legal">'+esc(profile.legal)+'</small>':'')+
      '</span></span><span class="advance-site">'+(profile.site?esc(profile.site):'')+
      '</span><span class="advance-recent">'+(recent?esc(shortDate(recent)):'')+
      '</span><span class="advance-row-balance'+style+'"><strong>'+esc(Number.isSafeInteger(advance ?? other)?moneyShort(advance ?? other):"—")+'</strong>'+
      (other != null ? '<small>其他往来</small>' : profile.ledger ? '<small>'+esc((profile.ledger.held.length ? "扣回待核 · " : "")+"余额 "+moneyShort(profile.ledger.balance))+'</small>' : "")+
      '</span><span class="advance-chevron" aria-hidden="true">›</span></summary>'+statement(group)+'</details>';
  }

  function render(data, filters) {
    const {groups,registered,total} = queryLedger(data);
    const history = filters.book === "history";
    const visible = groups.filter(group => history ? group.account.state === "closed" : group.account.state !== "closed")
      .sort((a,b)=>(b.account.confirmed.value ?? -1)-(a.account.confirmed.value ?? -1));
    const dates = registered.map(row=>row.date).filter(Boolean).sort();
    content.innerHTML = '<section class="advance-page"><section class="advance-overview" aria-label="预支登记汇总">'+
      '<div class="advance-primary"><span>预支登记金额合计</span><strong>'+esc(total.value==null?"—":moneyShort(total.value))+'</strong></div>'+
      '<div><span>登记笔数</span><strong>'+registered.length+' <small>笔</small></strong></div>'+
      (dates.length ? '<p>登记期间 '+esc(dates[0]+' 至 '+dates.at(-1))+'</p>' : "")+'</section>'+
      ((data.advanceExceptions || []).length && !history ? '<details class="advance-exceptions"><summary>扣回待核 '+data.advanceExceptions.length+
        ' 项</summary><ul>'+data.advanceExceptions.map(item=>'<li><b>'+esc(item.who || "未识别")+'</b> '+esc(item.issue)+
          (item.ref ? '<small>'+esc(item.ref)+'</small>' : "")+'</li>').join("")+'</ul></details>' : "")+
      '<nav class="advance-tabs" aria-label="预支视图">'+tabs.map(([key,label])=>
        '<a href="'+esc(url("advances",{book:key==="history"?key:""}))+'"'+
        ((key==="history")===history?' aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
      (visible.length ? '<div class="advance-table" aria-label="员工预支列表"><div class="advance-table-head">'+
        '<span>员工</span><span>当前工地</span><span>最近登记</span><span>登记预支</span><span></span></div>'+
        visible.map(rowHtml).join("")+'</div>' :
        '<div class="empty">'+(history?"暂无已核实结清的员工。":"暂无当前往来。")+'</div>')+'</section>';
    const oldEntry = filters.entry ? data.advances[Number(filters.entry)-1] : data.advances.find(row=>row.id===filters.detail);
    const worker = filters.worker || oldEntry?.worker;
    const row = document.getElementById(worker ? "worker-"+worker :
      oldEntry ? "contact-"+(oldEntry.payeeGroup || oldEntry.id) : "");
    if (row) {row.open = true;row.scrollIntoView({block:"nearest"});}
    else window.scrollTo(0,0);
  }

  return {render,queryLedger,workerSummary,reviewKeys};
})();
