"use strict";

// Worker advances (GH-20261129-02 … -14; management view GH-20261129-15).
// The page only shows what the data bundle says. Balances, deductions and "settled" come from the payroll deduction
// register (advanceProfiles[uid].ledger, written by deduction_ledger.py); nothing is recalculated here. A person
// without a register summary shows 待核实, never the registered advance as a balance. Payees not linked to a worker
// are listed apart: who received the money, who owes it and who repays it are not established, so they are not
// counted as an employee debt.
// GH-20261130-02 trusted baseline: the list shows who, resident site (常驻工地) and what is owed now. A balance is shown
// as 余额待确认 only when the register says the amount itself is unconfirmed (ledger.balanceStatus); history (missed
// plan months, missing bank evidence, pre-baseline differences) stays in the register, not on this page.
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
    // people the register lists without an advance row (e.g. a payslip deduction with no principal) still get a line
    const seen = new Set(employees.map(group=>group.key));
    for (const [uid, profile] of Object.entries(data.advanceProfiles || {}))
      if (profile.ledger && !seen.has("worker-"+uid)) employees.push(ledgerGroup("worker-"+uid, [], person(data,uid), false));
    const groups = [...employees,...other];
    const registered = records.filter(row=>row.confirmed);
    return {groups, registered, total:finance.sumKnown(registered,row=>row.amount,sourceComplete)};
  }

  function ledgerGroup(key, rows, profile, complete) {
    const recent = rows.filter(row=>row.confirmed).map(row=>row.date).filter(Boolean).sort().at(-1) ||
      rows.map(row=>row.date).filter(Boolean).sort().at(-1);
    const account = workerSummary(rows,complete);
    // GH-20261129-14: settled comes only from the payroll deduction register (balance 0, nothing pending).
    // 2026-12-06 unified view: balance = advances + loans/other register debts (ledger.totalBalance, counted once)
    const owedNow = l => Number.isSafeInteger(l.totalBalance) ? l.totalBalance : l.balance;
    if (profile.ledger) account.state = profile.ledger.settled && !(profile.ledger.loanBalance > 0) ? "closed" : owedNow(profile.ledger) > 0 ? "open" : "review";
    const ledger = !profile.unmatched && profile.ledger ? profile.ledger : null;
    const balance = ledger && Number.isSafeInteger(owedNow(ledger)) ? owedNow(ledger) : null;
    const confirmed = Boolean(ledger) && balance != null && ledger.balanceStatus !== "unconfirmed";
    return {key, rows, profile, recent, account, ledger, balance, confirmed};
  }

  const money = value => "S$" + new Intl.NumberFormat("en-SG",{minimumFractionDigits:2,maximumFractionDigits:2}).format(value / 100);
  const known = value => Number.isSafeInteger(value);
  const shortDate = value => value ? value.slice(5,7).replace(/^0/,"")+"月"+value.slice(8,10).replace(/^0/,"")+"日" : "日期待核";
  const chipDate = value => value ? value.slice(5,7)+"/"+value.slice(8,10) : "日期待核";

  // Avatars come from the shared employee photos (shared/person_photos.py, same source as the dispatch page). The page
  // CSP allows blob: images only, so the data URI is turned into a blob URL once; no photo → shared initials.
  const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
  const photoUrls = new Map();
  function photoUrl(data) {
    if (typeof data !== "string" || !PHOTO.test(data)) return "";
    if (!photoUrls.has(data)) {
      const bytes = Uint8Array.from(atob(data.split(",")[1]), ch => ch.charCodeAt(0));
      photoUrls.set(data, URL.createObjectURL(new Blob([bytes], {type:"image/jpeg"})));
    }
    return photoUrls.get(data);
  }
  const initials = name => typeof JiaanPerson === "object" ? JiaanPerson.initials(name) : (name.match(/[\p{L}]/u)?.[0].toUpperCase() || "·");

  function portrait(profile) {
    const url = photoUrl(profile.photo);
    return '<span class="advance-portrait'+(url?' has-photo':'')+'" aria-hidden="true">' + (url ? '<img src="'+esc(url)+'" alt="">' : esc(initials(profile.display))) + '</span>';
  }

  const siteText = profile => profile.site || profile.siteNote || (profile.unmatched ? "" : "待确认");

  // One time-ordered flow per person: advances, verified wage deductions and cash returns still under review.
  function flow(group, exceptions) {
    const items = [];
    for (const row of group.rows) {
      const type = !row.confirmed ? "其他往来" : row.id.startsWith("ADV-") ? "预支调整" : "预支";
      const issues = row.confirmed ? [] : [row.note || "用途待核，不计入预支"];
      items.push({record:row.id, row, date:row.date, type, amount:row.amount, sign:"",
        status: row.confirmed ? row.deductionStatus || (row.month ? "计划 "+row.month+" 工资扣回" : "扣回安排未定") : row.classification || "用途待核",
        issues});
      for (const move of (row.verifiedMovements || []).filter(move => move.verified === true))
        items.push({record:move.id, row, move, date:move.date, type: /现金/.test(move.title) ? "现金归还" : "工资扣回",
          amount:move.amount, sign:"−", status:"已核实 · " + (move.title || "").replace(/\s*工资扣回$/," 工资"), issues:[], recovery:true});
    }
    for (const loan of group.ledger?.loans || []) {
      items.push({record:loan.id, loan, date:loan.date, type:loan.nature, amount:loan.original, sign:"",
        status:(loan.plan || "") + (loan.consent === "已同意-口述" ? " · 同意仅口述" : ""),
        issues: loan.preDeducted > 0 ? ["基准前已扣 "+money(loan.preDeducted)+"，剩余 "+money(loan.original-loan.preDeducted)] : []});
      for (const move of loan.movements || [])
        items.push({record:move.id, loan, move:{...move, title:move.month+" 工资扣回"}, date:move.date, type:"工资扣回", amount:move.amount, sign:"−",
          status:"已核实 · "+move.month+" 工资", issues:[], recovery:true});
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
        item.loan ? [item.loan.note, typeof evidenceViewer === "object" && evidenceViewer.count(item.record) ? "原件已上线" : "无在线原件"] :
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
      const base = ledger.baseline;
      const loanDeducted = (ledger.loans || []).reduce((sum,l)=>sum+l.deducted,0);
      const loanOriginal = (ledger.loans || []).reduce((sum,l)=>sum+l.original,0);
      const shownBalance = Number.isSafeInteger(ledger.totalBalance) ? ledger.totalBalance : ledger.balance;
      const note = !group.confirmed ? "按现有记录 " + money(shownBalance) :
        base ? shortDate(base.date) + " " + base.by + "确认" : "";
      const period = ledger.period;
      head = figures([["登记预支",money(ledger.advanced)],
        ...(ledger.loans?.length ? [["借款／其他应扣",money(loanOriginal),ledger.loans.map(l=>l.nature).join("、")]] : []),
        ["已核实扣回",money(recovered+loanDeducted),ledger.cash?"含现金归还 "+money(ledger.cash):""],
        ...(period && (period.planned || period.actual) ? [[period.month+" 计划／实扣",money(period.planned)+"／"+money(period.actual),"实扣以发薪单确认为准"]] : []),
        ["未扣回余额",group.confirmed?money(shownBalance):"余额待确认",note,true]])+
        (!group.confirmed && ledger.balanceIssue ? '<p class="advance-plan">待确认原因：'+esc(ledger.balanceIssue)+'</p>' : "");
    } else {
      const registered = account.confirmed.value;
      head = figures([["登记预支",known(registered)?money(registered):"—"],["已核实扣回","—"],["未扣回余额","余额待确认","",true]]);
    }
    const evidenceItems = items.filter(item=>item.record && !item.pendingCash).map(item=>({record:item.record,
      caption:shortDate(item.date)+" · "+item.type+" · "+(known(item.amount)?item.sign+money(item.amount):"金额待核"),
      chip:chipDate(item.date)+" "+item.type}));
    const viewer = typeof evidenceViewer === "object" ? evidenceViewer.collection(group.key, evidenceItems) : "";
    return '<section class="advance-inline" aria-label="个人预支账本">'+head+
      '<ol class="advance-flow">'+items.map(flowRow).join("")+'</ol>'+checks(items)+
      (viewer || '<p class="hint">暂无可在线查看的原始凭证。</p>')+'</section>';
  }

  function rowHtml(group, exceptions) {
    const {profile,recent,key,balance,confirmed,rows} = group;
    let value, note = "", tone = "";
    if (profile.unmatched) {
      const paid = finance.sumKnown(rows,row=>row.amount,false).value;
      value = known(paid) ? money(paid) : "—"; note = "已付 · 未计入余额"; tone = " is-muted";
    } else if (!confirmed) {
      value = "余额待确认"; tone = " is-unknown";
    } else {
      value = money(balance); tone = balance > 0 ? " is-owed" : " is-clear";
    }
    return '<details class="advance-entry" id="'+esc(key)+'"><summary class="advance-row"><span class="advance-person">'+
      portrait(profile)+'<span class="advance-ident"><strong class="advance-worker-name">'+esc(profile.display)+'</strong>'+
      (profile.legal && profile.display.toLocaleLowerCase()!==profile.legal.toLocaleLowerCase()?
        '<small class="advance-legal">'+esc(profile.legal)+'</small>':'')+
      '</span></span><span class="advance-site'+(profile.site?'':' is-note')+'">'+esc(siteText(profile))+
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
    const byBalance = (a,b) => (b.confirmed - a.confirmed) || (b.balance ?? -1) - (a.balance ?? -1) ||
      a.profile.display.localeCompare(b.profile.display,"zh-Hans");
    const workers = shown.filter(group=>!group.profile.unmatched).sort(byBalance);
    const payees = shown.filter(group=>group.profile.unmatched).sort((a,b)=>a.profile.display.localeCompare(b.profile.display));
    const counted = workers.filter(group=>group.confirmed);
    const owed = counted.reduce((sum,group)=>sum+group.balance,0);
    const owing = counted.filter(group=>group.balance>0).length;
    const unknown = workers.length - counted.length;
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
        '<div><span>余额待确认</span><strong>'+unknown+' <small>人</small></strong></div>'+
        '<p>'+esc(foot)+'</p></section>')+

      '<nav class="advance-tabs" aria-label="预支视图">'+tabs.map(([key,label])=>
        '<a href="'+esc(url("advances",{book:key==="history"?key:""}))+'"'+
        ((key==="history")===history?' aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
      (workers.length ? table(workers, exceptions, ["员工","常驻工地","最近预支",history?"余额":"未扣回余额"]) :
        '<div class="empty">'+(history?"暂无已核实结清的员工。":"暂无当前往来。")+'</div>')+
      (payees.length ? '<h2 class="advance-subhead">归属待核的付款<small>收款人未关联员工身份，不计入员工未扣回余额</small></h2>'+
        table(payees, exceptions, ["实际收款人","","最近付款","已付金额"]) : "")+
      (workers.length ? '<button type="button" class="advance-export" data-advance-export>导出台账截图</button>' : "")+'</section>';
    lastView = {workers, payees, owed, owing, unknown, history, asOf: data.sources.advances?.time || data.refreshedAt};
    const oldEntry = filters.entry ? data.advances[Number(filters.entry)-1] : data.advances.find(row=>row.id===filters.detail);
    const worker = filters.worker || oldEntry?.worker;
    const row = document.getElementById(worker ? "worker-"+worker :
      oldEntry ? "contact-"+(oldEntry.payeeGroup || oldEntry.id) : "");
    if (row) {row.open = true;row.scrollIntoView({block:"nearest"});}
    else window.scrollTo(0,0);
  }

  // —— 导出当前台账截图（GH-20261130-02）：把列表上看到的「谁、常驻工地、现在欠多少」画成一张手机宽度的 PNG ——
  let lastView = null;
  function loadImage(url) {
    return new Promise(resolve => { if (!url) return resolve(null); const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = url; });
  }
  async function exportImage() {
    const view = lastView;
    if (!view) return;
    const W = 1080, pad = 48, rowH = 112, font = '-apple-system, "PingFang SC", "Noto Sans SC", "Helvetica Neue", Arial, sans-serif';
    const rows = view.workers, extra = view.payees;
    const H = 330 + rows.length * rowH + (extra.length ? 90 + extra.length * 64 : 0) + 90;
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext("2d");
    const text = (value, x, y, size, weight, color, align = "left") => {
      g.font = weight + " " + size + "px " + font; g.fillStyle = color; g.textAlign = align; g.fillText(value, x, y); };
    const fit = (value, size, weight, max) => { g.font = weight + " " + size + "px " + font; let t = value;
      while (t.length > 1 && g.measureText(t).width > max) t = t.slice(0, -1); return t === value ? t : t.slice(0, -1) + "…"; };
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
    g.fillStyle = "#8c2837"; g.fillRect(0, 0, W, 10);
    text("嘉安 · 工人预支台账", pad, 86, 44, "700", "#211c1b");
    const stamp = new Intl.DateTimeFormat("zh-CN", {timeZone:"Asia/Singapore", year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hour12:false}).format(new Date());
    text("导出 " + stamp + "（新加坡时间）", pad, 130, 26, "400", "#655d57");
    text("未扣回余额合计", pad, 196, 26, "400", "#655d57");
    text(money(view.owed), pad, 256, 56, "700", "#8c2837");
    text("欠款 " + view.owing + " 人" + (view.unknown ? " · 余额待确认 " + view.unknown + " 人" : ""), W - pad, 256, 28, "600", "#211c1b", "right");
    let y = 300;
    g.fillStyle = "#e6e0da"; g.fillRect(pad, y, W - pad * 2, 2);
    const photos = await Promise.all(rows.map(group => loadImage(photoUrl(group.profile.photo))));
    rows.forEach((group, i) => {
      const top = y + i * rowH, mid = top + rowH / 2;
      const img = photos[i];
      g.save(); g.beginPath(); if (g.roundRect) g.roundRect(pad, mid - 32, 64, 64, 12); else g.rect(pad, mid - 32, 64, 64); g.clip();
      g.fillStyle = "#eee9f0"; g.fillRect(pad, mid - 32, 64, 64);
      if (img) g.drawImage(img, pad, mid - 32, 64, 64); else text(initials(group.profile.display), pad + 32, mid + 11, 28, "700", "#55445e", "center");
      g.restore();
      const nameMax = W - pad * 2 - 64 - 24 - 300;
      text(fit(group.profile.display, 32, "600", nameMax), pad + 88, mid - 6, 32, "600", "#211c1b");
      text(fit(siteText(group.profile), 24, "400", nameMax), pad + 88, mid + 32, 24, "400", group.profile.site ? "#655d57" : "#9a918a");
      const owe = group.confirmed ? money(group.balance) : "余额待确认";
      text(owe, W - pad, mid + 12, group.confirmed ? 34 : 28, group.confirmed ? "700" : "600",
        group.confirmed ? (group.balance > 0 ? "#8c2837" : "#336a50") : "#8a5a12", "right");
      g.fillStyle = "#efeae5"; g.fillRect(pad, top + rowH - 1, W - pad * 2, 1);
    });
    y += rows.length * rowH + 20;
    if (extra.length) {
      text("归属待核的付款（不计入员工余额）", pad, y + 50, 26, "600", "#655d57");
      extra.forEach((group, i) => {
        const line = y + 100 + i * 64, paid = finance.sumKnown(group.rows, row => row.amount, false).value;
        text(group.profile.display, pad, line, 28, "500", "#211c1b");
        text(known(paid) ? money(paid) : "—", W - pad, line, 28, "500", "#655d57", "right");
      });
      y += 90 + extra.length * 64;
    }
    text("余额以扣回台账为准；余额待确认的以人工确认后的基准为准。", pad, H - 40, 22, "400", "#9a918a");
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const name = "嘉安工人预支台账_" + stamp.slice(0, 10).replace(/\//g, "-") + ".png";
    const file = typeof File === "function" ? new File([blob], name, {type:"image/png"}) : null;
    if (file && navigator.canShare?.({files:[file]}) && matchMedia("(pointer: coarse)").matches) {
      try { await navigator.share({files:[file], title:"工人预支台账"}); return; } catch (error) { if (error?.name === "AbortError") return; }
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob); link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }
  document.addEventListener("click", event => {
    if (!event.target.closest("[data-advance-export]")) return;
    event.preventDefault();
    exportImage();
  });

  return {render,queryLedger,workerSummary,reviewKeys,exportImage};
})();
