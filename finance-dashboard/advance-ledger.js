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
    const confirmedDebt = employees.filter(group=>group.account.open.value > 0).length;
    const needsReview = employees.filter(group=>balancePending(group.account)).length;
    const balance = finance.sumKnown(records.filter(row=>row.confirmed && row.kind!=="exempt"),row=>row.open,
      sourceComplete && groups.every(group=>!balancePending(group.account)));
    return {groups, confirmedDebt, needsReview, balance};
  }

  function ledgerGroup(key, rows, profile, complete) {
    const recent = rows.filter(row=>row.confirmed).map(row=>row.date).filter(Boolean).sort().at(-1);
    return {key, rows, profile, recent, account:workerSummary(rows,complete)};
  }

  const balancePending = account => account.state !== "exempt" && (account.open.value == null || account.open.partial);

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

  function balanceText(account) {
    if (account.state === "exempt") return "不适用";
    if (account.open.value > 0) return moneyShort(account.open.value);
    return balancePending(account) ? "待核实" : moneyShort(account.open.value);
  }

  function summaryMoney(result) {
    return result.value == null || (result.partial && result.value === 0) ? "待核实" : moneyShort(result.value);
  }

  function evidence(row, entry) {
    const facts = [
      ["付款登记编号",row.id],
      ["来源",entry.ref || row.ref],
      ["银行出账",row.payment],
      ["实际付款日",row.paidAt],
      ["实际扣回",Number.isSafeInteger(row.deducted) ? moneyShort(row.deducted) : "待核实"],
      ["原件存档",row.evidenceFile ? "按登记编号从付款索引查看" : "银行凭证待补"]
    ];
    return '<details class="advance-evidence"><summary>凭证与核验</summary>'+info(facts)+
      proof(row.id,entry.ref || row.ref)+'</details>';
  }

  function entryHtml(entry) {
    const {row} = entry;
    return '<li class="advance-transaction" id="'+esc(entry.id)+'"><div class="advance-transaction-main"><div><b>'+
      esc(entry.title)+'</b><small>'+esc([entry.date,row.month && row.month+" 工资"].filter(Boolean).join(" · "))+
      '</small></div><strong>'+esc(Number.isSafeInteger(entry.amount)?moneyShort(entry.amount):"待核实")+'</strong></div>'+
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
    const checks = new Set(rows.flatMap(reviewKeys));
    const missing = [!Number.isSafeInteger(profile.openingBalance) && "期初余额",
      checks.has("bank") && "实际出账", checks.has("deduction") && "工资实扣及对应预支明细",
      balancePending(account) && "还款及调整核对"].filter(Boolean);
    return '<section class="advance-inline" aria-label="个人预支账本"><div class="advance-statement-title"><h2>个人预支账本</h2>'+
      (dates.length ? '<span>登记期间 '+esc(dates[0] === dates.at(-1) ? dates[0] : dates[0]+" 至 "+dates.at(-1))+'</span>' : '')+
      '</div>'+info([["当前未扣回余额",balanceText(account)+(account.open.partial && account.open.value > 0 ? "（已核小计）":"")],
        ["期初未结清余额",Number.isSafeInteger(profile.openingBalance)?moneyShort(profile.openingBalance):"待核实"],
        ["累计确认预支",summaryMoney(account.confirmed)+(account.confirmed.partial && account.confirmed.value>0?"（已确认小计）":"")],
        ["累计确认扣回",summaryMoney(account.deducted)+(account.deducted.partial && account.deducted.value>0?"（已核小计）":"")]])+
      (balancePending(account) && missing.length ? '<p class="advance-gap">余额缺少依据：'+esc(missing.join("、"))+'。</p>' : '')+
      '<ol class="advance-timeline">'+entries.map(entryHtml).join("")+'</ol></section>';
  }

  function rowHtml(group) {
    const {profile,account,recent,key} = group;
    const style = account.open.value > 0 ? " positive" : account.state === "closed" ? " settled" : "";
    return '<details class="advance-entry" id="'+esc(key)+'"><summary class="advance-row"><span class="advance-person">'+
      portrait(profile)+'<span class="advance-ident"><strong class="advance-worker-name">'+esc(profile.display)+
      (profile.unmatched?'<small class="advance-pending">收款人</small>':'')+'</strong>'+
      (profile.legal && profile.display.toLocaleLowerCase()!==profile.legal.toLocaleLowerCase()?
        '<small class="advance-legal">'+esc(profile.legal)+'</small>':'')+
      '</span></span><span class="advance-site">'+(profile.site?esc(profile.site):'')+
      '</span><span class="advance-recent">'+(recent?esc(shortDate(recent)):'')+
      '</span><span class="advance-row-balance'+style+'"><strong>'+esc(balanceText(account))+'</strong>'+
      (account.open.partial && account.open.value>0?'<small>已核小计</small>':'')+
      '</span><span class="advance-chevron" aria-hidden="true">›</span></summary>'+statement(group)+'</details>';
  }

  function render(data, filters) {
    const {groups,confirmedDebt,needsReview,balance} = queryLedger(data);
    const history = filters.book === "history";
    const visible = groups.filter(group => history ? group.account.state === "closed" :
      !["closed","exempt"].includes(group.account.state));
    const known = visible.filter(group=>group.account.open.value > 0 || !balancePending(group.account))
      .sort((a,b)=>(b.account.open.value ?? 0)-(a.account.open.value ?? 0));
    const unknown = visible.filter(group=>group.account.open.value <= 0 && balancePending(group.account));
    const status = data.sources.advances;
    const dateLabel = status?.balanceAsOf ? "余额截至 "+status.balanceAsOf : "余额核验截止日尚未确认";
    const scopeLabel = balance.partial ? (balance.value>0 ? "部分覆盖 · 显示已核小计" : "余额覆盖不完整") : "已核实";
    const subgroup = (title, list) => list.length ? '<section class="advance-section"><h2>'+title+'</h2>'+
      list.map(rowHtml).join("")+'</section>' : "";
    content.innerHTML = '<section class="advance-page"><section class="advance-overview" aria-label="当前预支余额">'+
      '<div class="advance-primary"><span>当前未扣回总额</span><strong>'+esc(summaryMoney(balance))+'</strong></div>'+
      '<div><span>当前欠款人数</span><strong>'+confirmedDebt+' <small>人</small></strong><small>已核实</small></div>'+
      '<div><span>余额待核验人数</span><strong>'+needsReview+' <small>人</small></strong></div>'+
      '<p>'+esc(dateLabel)+' · '+esc(scopeLabel)+'</p></section>'+
      '<nav class="advance-tabs" aria-label="预支视图">'+tabs.map(([key,label])=>
        '<a href="'+esc(url("advances",{book:key==="history"?key:""}))+'"'+
        ((key==="history")===history?' aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
      (visible.length ? '<div class="advance-table" aria-label="员工预支列表"><div class="advance-table-head">'+
        '<span>员工</span><span>当前工地</span><span>最近预支</span><span>未扣回余额</span><span></span></div>'+
        subgroup(history?"已结清":"已核实余额",known)+subgroup("余额待核实",unknown)+'</div>' :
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
