"use strict";

// Worker advances (GH-20261129-02 … -14; management view GH-20261129-15).
// The page only shows what the data bundle says. Balances, deductions and "settled" come from the payroll deduction
// register (advanceProfiles[uid].ledger, written by deduction_ledger.py); nothing is recalculated here. A person
// without a register summary shows 待核实, never the registered advance as a balance. Payees not linked to a worker
// are listed apart: who received the money, who owes it and who repays it are not established, so they are not
// counted as an employee debt.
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
    const recent = rows.filter(row=>row.confirmed).map(row=>row.date).filter(Boolean).sort().at(-1) ||
      rows.map(row=>row.date).filter(Boolean).sort().at(-1);
    const account = workerSummary(rows,complete);
    // GH-20261129-14: settled comes only from the payroll deduction register (balance 0, nothing pending).
    if (profile.ledger) account.state = profile.ledger.settled ? "closed" : profile.ledger.balance > 0 ? "open" : "review";
    const ledger = !profile.unmatched && profile.ledger ? profile.ledger : null;
    const balance = ledger && Number.isSafeInteger(ledger.balance) ? ledger.balance : null;
    const pending = ledger ? ledger.held.length + ledger.cashPending.length : 0;
    return {key, rows, profile, recent, account, ledger, balance, pending};
  }

  const money = value => "S$" + new Intl.NumberFormat("en-SG",{minimumFractionDigits:2,maximumFractionDigits:2}).format(value / 100);
  const known = value => Number.isSafeInteger(value);
  const shortDate = value => value ? value.slice(5,7).replace(/^0/,"")+"月"+value.slice(8,10).replace(/^0/,"")+"日" : "日期待核";
  const chipDate = value => value ? value.slice(5,7)+"/"+value.slice(8,10) : "日期待核";

  function portrait(profile) {
    const initial = profile.display.match(/[\p{L}]/u)?.[0].toUpperCase() || "—";
    const photo = typeof profile.photo === "string" &&
      /^(?:\.\/)?(?:avatars\/sample-[1-4]\.webp|\/api\/workers\/[A-Za-z0-9_-]+\/portrait)$/.test(profile.photo);
    return '<span class="advance-portrait" aria-hidden="true">' + esc(initial) +
      (photo ? '<img src="'+esc(profile.photo)+'" alt="">' : "") + '</span>';
  }

  // One time-ordered flow per person: advances, verified wage deductions and cash returns still under review.
  function flow(group, exceptions) {
    const items = [];
    for (const row of group.rows) {
      const type = !row.confirmed ? "其他往来" : row.id.startsWith("ADV-") ? "预支调整" : "预支";
      const issues = exceptions.filter(item => item.ref === row.id).map(item => item.issue.replace(/^[^：]*：/,""));
      if (!row.confirmed) issues.push(row.note || "用途待核，不计入预支");
      items.push({record:row.id, row, date:row.date, type, amount:row.amount, sign:"",
        status: row.confirmed ? row.deductionStatus || (row.month ? "计划 "+row.month+" 工资扣回" : "扣回安排未定") : row.classification || "用途待核",
        issues});
      for (const move of (row.verifiedMovements || []).filter(move => move.verified === true))
        items.push({record:move.id, row, move, date:move.date, type: /现金/.test(move.title) ? "现金归还" : "工资扣回",
          amount:move.amount, sign:"−", status:"已核实 · " + (move.title || "").replace(/\s*工资扣回$/," 工资"), issues:[], recovery:true});
    }
    for (const cash of group.ledger?.cashPending || [])
      items.push({record:cash.id, date:cash.date, type:"现金归还", amount:cash.amount, sign:"−", status:"待核，未计入余额",
        detail:cash.status, issues: cash.note ? [cash.note] : [], pendingCash:true});
    return items.sort((a,b)=>(a.date||"9").localeCompare(b.date||"9"));
  }

  function flowRow(item) {
    const amount = known(item.amount) ? item.sign + money(item.amount) : "—";
    const tone = item.pendingCash ? " is-pending" : item.recovery ? " is-recovery" : item.issues.length ? " is-flag" : "";
    return '<li class="advance-flow-row'+tone+'" id="'+esc(item.record || "")+'">'+
      '<span class="flow-date">'+esc(shortDate(item.date))+'</span>'+
      '<span class="flow-type">'+esc(item.type)+'</span>'+
      '<span class="flow-status">'+esc(item.status)+'</span>'+
      '<strong class="flow-amount">'+esc(amount)+'</strong>'+
      (item.issues.length ? '<small class="flow-issue">'+esc(item.issues.join("；"))+'</small>' : "")+'</li>';
  }

  // Per-record checks, only on request: bank, payment date, payee as shown on the voucher, deduction source.
  function checks(items) {
    const lines = items.map(item => {
      const row = item.row;
      const facts = item.move ? [item.move.check, item.move.ref] :
        item.pendingCash ? [item.status, item.detail] :
        [row.payment, row.paidAt ? "付款日 " + row.paidAt : "付款日待核", "收款人 " + (row.payerName || "未显示"),
          typeof evidenceViewer === "object" && evidenceViewer.count(row.id) ? "原件已上线" : row.evidenceFile ? "原件在内部索引" : "无原件"];
      return '<li><b>'+esc(chipDate(item.date)+" "+item.type)+'</b><span>'+esc(facts.filter(Boolean).join(" · "))+'</span>'+
        '<small>'+esc(item.record || "")+'</small></li>';
    });
    return '<details class="advance-checks"><summary>核验详情</summary><ul>'+lines.join("")+'</ul></details>';
  }

  function figures(list) {
    return '<dl class="advance-figures">'+list.map(([label,value,note,main])=>
      '<div'+(main?' class="is-main"':'')+'><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd>'+(note?'<small>'+esc(note)+'</small>':'')+'</div>').join("")+'</dl>';
  }

  function statement(group, exceptions) {
    const {ledger, profile, rows, account} = group;
    const items = flow(group, exceptions);
    let head;
    if (profile.unmatched) {
      const paid = finance.sumKnown(rows,row=>row.amount,false).value;
      head = figures([["已付金额", known(paid)?money(paid):"—", rows.length+" 笔"],
        ["预支归属人","未明确","收款人未关联员工身份"],["扣回责任人","未明确","扣回安排待核"]])+
        '<p class="advance-attribution">实际收款人：'+esc([...new Set(rows.map(row=>row.payerName).filter(Boolean))].join("、") || "未显示")+
        '。归属与扣回责任未明确，不计入员工未扣回余额。</p>';
    } else if (ledger) {
      const recovered = ledger.wage + ledger.cash;
      const plans = [...ledger.planned.map(([month,value])=>"计划 "+month+" 工资扣回 "+money(value)),
        ...(ledger.unscheduled ? ["扣回安排未定 "+money(ledger.unscheduled)] : [])];
      head = figures([["登记预支",money(ledger.advanced)],
        ["已核实扣回",money(recovered),ledger.cash?"含现金归还 "+money(ledger.cash):""],
        ["未扣回余额",money(ledger.balance),group.pending?"扣回待核":"",true]])+
        (plans.length ? '<p class="advance-plan">'+esc(plans.join(" · "))+'</p>' : "");
    } else {
      const registered = account.confirmed.value;
      head = figures([["登记预支",known(registered)?money(registered):"—"],["已核实扣回","待核实"],["未扣回余额","待核实","扣回台账未汇总此人",true]]);
    }
    // An issue tied to one record shows on that record's line; only person-level issues stay on top.
    const onRows = new Set(items.flatMap(item=>item.issues));
    const alerts = ledger ? [...new Set(ledger.held.map(text=>text.replace(/^[^：]*：/,"")))].filter(text=>!onRows.has(text)) : [];
    const evidenceItems = items.filter(item=>item.record && !item.pendingCash).map(item=>({record:item.record,
      caption:shortDate(item.date)+" · "+item.type+" · "+(known(item.amount)?item.sign+money(item.amount):"金额待核"),
      chip:chipDate(item.date)+" "+item.type}));
    const viewer = typeof evidenceViewer === "object" ? evidenceViewer.collection(group.key, evidenceItems) : "";
    return '<section class="advance-inline" aria-label="个人预支账本">'+head+
      (alerts.length ? '<ul class="payroll-alerts">'+alerts.map(text=>'<li class="payroll-alert payroll-alert-amber">'+esc(text)+'</li>').join("")+'</ul>' : "")+
      '<ol class="advance-flow">'+items.map(flowRow).join("")+'</ol>'+checks(items)+
      (viewer || '<p class="hint">暂无可在线查看的原始凭证。</p>')+'</section>';
  }

  function rowHtml(group, exceptions) {
    const {profile,recent,key,balance,pending,rows} = group;
    let value, note = "", tone = "";
    if (profile.unmatched) {
      const paid = finance.sumKnown(rows,row=>row.amount,false).value;
      value = known(paid) ? money(paid) : "—"; note = "已付 · 未计入余额"; tone = " is-muted";
    } else if (balance == null) {
      value = "待核实"; tone = " is-muted";
    } else {
      value = money(balance); tone = balance > 0 ? " is-owed" : " is-clear";
      if (pending) note = "扣回待核";
    }
    return '<details class="advance-entry" id="'+esc(key)+'"><summary class="advance-row"><span class="advance-person">'+
      portrait(profile)+'<span class="advance-ident"><strong class="advance-worker-name">'+esc(profile.display)+'</strong>'+
      (profile.legal && profile.display.toLocaleLowerCase()!==profile.legal.toLocaleLowerCase()?
        '<small class="advance-legal">'+esc(profile.legal)+'</small>':'')+
      '</span></span><span class="advance-site">'+(profile.site?esc(profile.site):'')+
      '</span><span class="advance-recent">'+(recent?esc(shortDate(recent)):'')+
      '</span><span class="advance-row-balance'+tone+'"><strong>'+esc(value)+'</strong>'+(note?'<small>'+esc(note)+'</small>':'')+
      '</span><span class="advance-chevron" aria-hidden="true">›</span></summary>'+statement(group, exceptions)+'</details>';
  }

  function table(groups, exceptions, head) {
    return '<div class="advance-table" aria-label="'+esc(head[0])+'"><div class="advance-table-head">'+
      head.map(label=>'<span>'+esc(label)+'</span>').join("")+'<span></span></div>'+
      groups.map(group=>rowHtml(group, exceptions)).join("")+'</div>';
  }

  function render(data, filters) {
    const {groups,registered,total} = queryLedger(data);
    const exceptions = data.advanceExceptions || [];
    const history = filters.book === "history";
    const shown = groups.filter(group => history ? group.account.state === "closed" : group.account.state !== "closed");
    const byBalance = (a,b) => (b.balance ?? -1) - (a.balance ?? -1) || a.profile.display.localeCompare(b.profile.display,"zh-Hans");
    const workers = shown.filter(group=>!group.profile.unmatched).sort(byBalance);
    const payees = shown.filter(group=>group.profile.unmatched).sort((a,b)=>a.profile.display.localeCompare(b.profile.display));
    const counted = workers.filter(group=>group.balance != null);
    const owed = counted.reduce((sum,group)=>sum+group.balance,0);
    const owing = counted.filter(group=>group.balance>0).length;
    const unknown = workers.length - counted.length + payees.length;
    const payeeTotal = finance.sumKnown(payees.flatMap(group=>group.rows),row=>row.amount,false).value;
    const dates = registered.map(row=>row.date).filter(Boolean).sort();
    const foot = [
      "登记预支合计 "+(total.value==null?"—":money(total.value))+"（"+registered.length+" 笔"+(dates.length?"，"+dates[0]+" 至 "+dates.at(-1):"")+"）",
      payees.length && known(payeeTotal) ? "另有归属待核付款 "+money(payeeTotal)+" 未计入余额" : ""
    ].filter(Boolean).join(" · ");
    content.innerHTML = '<section class="advance-page">'+
      (history ? "" : '<section class="advance-overview" aria-label="未扣回余额汇总">'+
        '<div class="advance-primary"><span>未扣回余额合计</span><strong>'+esc(money(owed))+'</strong></div>'+
        '<div><span>欠款人数</span><strong>'+owing+' <small>人</small></strong></div>'+
        '<div><span>余额或归属待核</span><strong>'+unknown+' <small>项</small></strong></div>'+
        '<p>'+esc(foot)+'</p></section>')+
      (exceptions.length && !history ? '<details class="advance-exceptions"><summary>扣回待核 '+exceptions.length+
        ' 项</summary><ul>'+exceptions.map(item=>'<li><b>'+esc(item.who || "未识别")+'</b> '+esc(item.issue)+'</li>').join("")+'</ul></details>' : "")+
      '<nav class="advance-tabs" aria-label="预支视图">'+tabs.map(([key,label])=>
        '<a href="'+esc(url("advances",{book:key==="history"?key:""}))+'"'+
        ((key==="history")===history?' aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
      (workers.length ? table(workers, exceptions, ["员工","当前工地","最近预支",history?"余额":"未扣回余额"]) :
        '<div class="empty">'+(history?"暂无已核实结清的员工。":"暂无当前往来。")+'</div>')+
      (payees.length ? '<h2 class="advance-subhead">归属待核的付款<small>收款人未关联员工身份，不计入员工未扣回余额</small></h2>'+
        table(payees, exceptions, ["实际收款人","","最近付款","已付金额"]) : "")+'</section>';
    const oldEntry = filters.entry ? data.advances[Number(filters.entry)-1] : data.advances.find(row=>row.id===filters.detail);
    const worker = filters.worker || oldEntry?.worker;
    const row = document.getElementById(worker ? "worker-"+worker :
      oldEntry ? "contact-"+(oldEntry.payeeGroup || oldEntry.id) : "");
    if (row) {row.open = true;row.scrollIntoView({block:"nearest"});}
    else window.scrollTo(0,0);
  }

  return {render,queryLedger,workerSummary,reviewKeys};
})();
