"use strict";

const advanceLedger = (() => {
  const tabs = [["current","当前往来"],["review","待核验"],["history","已结清历史"]];
  const kinds = {identity:"员工身份待核",purpose:"款项用途待核",bank:"银行出账待核",
    plan:"工资扣回安排待核",deduction:"实际扣回金额待核",balance:"余额待核"};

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
    const [display, legal] = data.people[uid] ?? [uid, uid];
    return {display, legal, ...data.advanceProfiles?.[uid]};
  }

  function queryLedger(data, filters) {
    const all = finance.distinctRows(data.advances);
    const allGroups = grouped(all.filter(row => row.worker), "worker");
    const text = (filters.q ?? "").trim().toLocaleLowerCase();
    const clean = value => String(value ?? "").toLocaleLowerCase();
    const selected = all.filter(row => {
      const employee = row.worker && person(data, row.worker);
      return (!filters.month || finance.monthKey(row.date) === filters.month) &&
        (!filters.status || filters.status === row.kind) &&
        (!filters.check || reviewKeys(row).includes(filters.check)) &&
        (!filters.project || row.project === filters.project) &&
        (!filters.site || row.site === filters.site) &&
        (!filters.assignment || employee?.site === filters.assignment) &&
        (!filters.deduction || (row.month || "unknown") === filters.deduction) &&
        (!text || [employee?.display, employee?.legal, employee?.site, row.payerName, row.site, row.id]
          .some(value => clean(value).includes(text)));
    });
    const groups = [...grouped(selected.filter(row => row.worker), "worker")].map(([uid, rows]) => {
      const profile = person(data, uid);
      const allRows = allGroups.get(uid);
      const complete = profile.advanceCoverageComplete === true || data.sources.advances?.complete === true;
      const account = workerSummary(allRows, complete);
      const scope = workerSummary(rows, complete);
      const latest = [...rows].sort((a,b) => (b.date ?? "").localeCompare(a.date ?? ""))[0]?.date;
      return {uid, rows, allRows, profile, account, scope, latest};
    });
    const priority = {open:0,review:1,exempt:2,closed:3};
    groups.sort((a,b) => priority[a.account.state]-priority[b.account.state] ||
      (b.account.open.value ?? -1)-(a.account.open.value ?? -1) ||
      (b.latest || "").localeCompare(a.latest || "") || a.uid.localeCompare(b.uid));
    return {
      selected, groups, orphan: selected.filter(row => !row.worker),
      review: selected.filter(row => reviewKeys(row).length).length,
      totals: finance.advanceSummary(selected, data.sources.advances?.complete === true)
    };
  }

  function moneyShort(value) {
    return "S$" + new Intl.NumberFormat("en-SG",{minimumFractionDigits:2,maximumFractionDigits:2}).format(value / 100);
  }

  function amount(result, {balance = false} = {}) {
    if (result.value == null || (balance && result.partial && result.value === 0)) return "待核";
    return moneyShort(result.value);
  }

  function amountNote(result) {
    return result.partial && result.value != null ? '<small class="advance-amount-note">已核小计 · 其余待核</small>' : "";
  }

  function shortDate(value) {
    return value ? value.slice(5,7).replace(/^0/,"")+"月"+value.slice(8,10).replace(/^0/,"")+"日" : "待核";
  }

  function portrait(profile) {
    const initial = Array.from(profile.display.trim())[0] || "?";
    const photo = typeof profile.photo === "string" &&
      /^(?:\.\/)?(?:avatars\/sample-[1-4]\.webp|\/api\/workers\/[A-Za-z0-9_-]+\/portrait)$/.test(profile.photo);
    return '<span class="advance-portrait" aria-hidden="true">' + esc(initial) +
      (photo ? '<img src="'+esc(profile.photo)+'" alt="">' : "") + '</span>';
  }

  function personHeading(profile) {
    return portrait(profile) + '<div><strong class="advance-worker-name">' + esc(profile.display) + '</strong>' +
      (profile.display !== profile.legal ? '<small class="advance-legal">' + esc(profile.legal) + '</small>' : '') +
      '<span class="advance-site">' + esc(profile.site || "当前工地待核") + '</span></div>';
  }

  function employeeCard(group, filters) {
    const {account,scope,profile,latest,uid} = group;
    const balance = account.state === "exempt" ? "不适用" : amount(account.open,{balance:true});
    const needsReview = account.review || account.state === "review";
    const badgeLabel = account.state === "closed" ? "已核实结清" :
      account.state === "exempt" ? "无需扣回" : needsReview ? "有记录待核验" : "余额已核";
    const statusTone = account.state === "closed" ? "green" : needsReview ? "amber" : "gray";
    return '<article class="advance-worker '+account.state+'"><header class="advance-person">' +
      personHeading(profile) + '</header><div class="advance-balance"><span>未扣回余额</span><strong>' +
      esc(balance) + '</strong>' + (account.open.value > 0 ? amountNote(account.open) : '') + '</div>' +
      '<div class="advance-worker-totals"><div><span>累计确认预支</span><strong>'+esc(amount(scope.confirmed))+
      '</strong>'+amountNote(scope.confirmed)+'</div><div><span>已核实扣回</span><strong>'+esc(amount(scope.deducted))+
      '</strong>'+amountNote(scope.deducted)+'</div></div>' +
      '<p class="advance-worker-meta"><span>最近登记 ' + esc(shortDate(latest)) + '</span><span>'+scopeReview(group)+'</span></p>' +
      '<footer>'+badge(badgeLabel,statusTone)+'<a href="'+esc(url("advances",{...filters,worker:uid,detail:""}))+
      '" class="advance-open">查看个人账本 <span aria-hidden="true">›</span></a></footer></article>';
  }

  function scopeReview(group) {
    return group.rows.length + " 笔往来";
  }

  function evidenceDetails(row, entry) {
    const details = [
      ["员工编号", row.worker], ["付款记录编号", row.id], ["身份核验", row.worker ? (row.identityEvidence || "已关联员工档案") : "员工身份待核"],
      ["银行出账核验", row.payment], ["实际付款日", row.paidAt],
      ["实际付款金额", row.paidAmount == null ? "待核" : moneyShort(row.paidAmount)],
      ["计划扣回金额", row.plannedDeduction == null ? "待核" : moneyShort(row.plannedDeduction)],
      ["实际扣回金额", row.deducted == null ? "待核" : moneyShort(row.deducted)],
      ["来源", entry.ref || row.ref]
    ];
    return '<details class="advance-proof"><summary>财务核验详情</summary>' + info(details) +
      proof(row.id,entry.ref || row.ref) + '</details>';
  }

  function timelineEntry(entry) {
    const {row} = entry;
    const tags = entry.isOriginal ? reviewKeys(row).map(code => kinds[code]).filter(Boolean) : [];
    return '<li class="advance-transaction" id="'+esc(entry.isOriginal ? row.id : entry.id)+'"><div class="advance-transaction-main">' +
      '<div><b>'+esc(entry.title)+'</b><small>'+esc(entry.date || "日期待核")+' · '+esc(row.month ? row.month+" 工资" : "扣回月份待核")+'</small></div>' +
      '<strong>'+esc(entry.amount == null ? "待核" : moneyShort(entry.amount))+'</strong></div>' +
      (tags.length ? '<p class="advance-exception">'+esc(tags.join(" · "))+'</p>' : '') + evidenceDetails(row,entry) + '</li>';
  }

  function original(row) {
    return {row,id:row.id,date:row.date,amount:row.amount,
      title:row.confirmed ? "预支登记" : (row.classification || "用途待核"),isOriginal:true};
  }

  function detail(group, filters) {
    const {account, profile, allRows} = group;
    const back = {...filters};
    delete back.worker;
    delete back.detail;
    const entries = allRows.flatMap(row => [
      original(row),
      ...(row.verifiedMovements || []).filter(item => item.verified === true).map(item => ({...item,row}))
    ]).sort((a,b) => (b.date ?? "").localeCompare(a.date ?? ""));
    return '<section class="advance-page advance-detail"><a href="'+esc(url("advances",back))+
      '" class="advance-back">‹ 返回员工往来</a><header class="advance-detail-head"><div class="advance-person">'+
      personHeading(profile)+'</div><div class="advance-detail-balance '+account.state+'"><span>未扣回余额</span><strong>'+
      esc(account.state==="exempt" ? "不适用" : amount(account.open,{balance:true}))+'</strong>'+
      (account.open.value > 0 ? amountNote(account.open) : '')+'</div></header><div class="advance-detail-totals">'+
      info([["累计确认预支",amount(account.confirmed)],["已核实扣回",amount(account.deducted)]])+
      '</div><section class="advance-statement"><header><h2>个人预支账本</h2><span>全部往来 · 最近在前</span></header>'+
      '<ol class="advance-timeline">'+entries.map(timelineEntry).join("")+'</ol></section></section>';
  }

  function render(data, filters) {
    const query = queryLedger(data, filters);
    const deepRecord = filters.detail && query.selected.find(row => row.id===filters.detail);
    const view = tabs.some(([name])=>name===filters.book) ? filters.book :
      (filters.status === "pending" || (deepRecord && !deepRecord.worker)) ? "review" : "current";
    const searchBase = {...filters,book:view};
    const worker = filters.worker || deepRecord?.worker;
    const account = query.groups.find(group=>group.uid===worker);
    if (account) {
      const focusRecord = filters.detail && document.activeElement?.dataset?.record !== filters.detail;
      content.innerHTML = detail(account,searchBase);
      if (focusRecord) document.getElementById(filters.detail)?.scrollIntoView({block:"nearest"});
      else window.scrollTo(0,0);
      return;
    }
    const months = [...new Set(data.advances.map(row => finance.monthKey(row.date)).filter(Boolean))]
      .sort().reverse().map(month => [month, month.replace("-","年")+"月"]);
    const assignments = [...new Set(Object.values(data.advanceProfiles || {}).map(row=>row.site).filter(Boolean))].sort();
    const source = data.sources.advances;
    const infoRange = (filters.month ? filters.month+" 登记" : "全部已载入登记期间")+" · "+(source?.range || "覆盖待核");
    const sourceState = {failed:"同步失败",stale:"数据过期",missing:"尚未接入"}[source?.state];
    const update = [sourceState, source?.time ? "更新于 " + source.time.slice(11,16) + " SGT" : "更新待核"].filter(Boolean).join(" · ");
    const badgeOrphan = '<a href="'+esc(url("advances",{...filters,book:"review",check:"identity",status:"",detail:""}))+
      '" class="advance-alert"><span aria-hidden="true">!</span><strong>'+query.orphan.length+
      ' 笔记录待匹配员工</strong><span>前往核验 ›</span></a>';
    content.innerHTML = '<section class="advance-page"><header class="advance-header"><div><h1>工人预支</h1>'+
      '<p>按员工核对未扣回余额、工资扣回及往来记录。</p></div><span>'+esc(update)+'</span></header>'+
      '<section class="advance-kpis" aria-label="预支财务摘要"><div><span>累计确认预支</span><strong>'+esc(amount(query.totals.confirmed))+
      '</strong>'+amountNote(query.totals.confirmed)+'</div><div><span>已核实扣回</span><strong>'+esc(amount(query.totals.deducted))+
      '</strong>'+amountNote(query.totals.deducted)+'</div><div class="advance-kpi-balance"><span>未扣回余额</span><strong'+
      (query.totals.open.value > 0 ? '' : ' class="advance-unknown"')+'>'+
      esc(amount(query.totals.open,{balance:true}))+'</strong>'+(query.totals.open.value>0 ? amountNote(query.totals.open) : '')+
      '</div><div><span>待核验</span><strong id="advance-review-count">'+query.review+' <small>笔</small></strong></div></section>'+
      '<p class="advance-range">'+esc(infoRange)+'</p><nav class="advance-tabs" aria-label="预支视图">'+
      tabs.map(([key,label])=>'<a href="'+esc(url("advances",{...filters,book:key,check:"",status:"",detail:""}))+
        '"'+(key===view?' aria-current="page"':'')+'>'+label+'</a>').join("")+'</nav>'+
      '<form class="advance-filters" role="search"><div class="advance-filters-main">'+
      '<label class="advance-search"><span class="sr-only">搜索工人</span><i aria-hidden="true"></i><input type="search" name="q" aria-label="搜索工人" placeholder="搜索姓名、花名或工地" value="'+
      esc(filters.q || "")+'"></label>'+selectField("登记月份","month",months,"全部月份")+
      '<button type="button" class="advance-show-filters" aria-expanded="'+Boolean(filters.deduction || filters.assignment || filters.site || filters.check)+
      '" aria-controls="advance-more">筛选</button></div>'+
      '<div id="advance-more" class="advance-more" '+(filters.deduction || filters.assignment || filters.site || filters.check ? "" : "hidden")+'>'+
      selectField("当前工地","assignment",assignments.map(site => [site,site]),"全部工地")+
      selectField("扣回工资月","deduction",[...months,["unknown","月份待核"]],"全部月份")+
      selectField("核验事项","check",Object.entries(kinds),"全部事项")+
      '<button type="button" class="advance-reset">清除筛选</button></div></form>'+
      '<div id="advance-results" aria-live="polite"></div></section>';
    function draw() {
      const {groups,orphan} = queryLedger(data, pageState.filters);
      const filtered = groups.filter(group => view === "history" ? group.account.state === "closed" :
        view === "review" ? group.scope.review > 0 : group.account.state !== "closed");
      const unlinked = view === "review" && orphan.length
        ? '<section class="advance-unlinked"><h2>身份待核 <small>'+orphan.length+' 笔</small></h2><ol class="advance-timeline">'+
          orphan.map(row => timelineEntry({...original(row),title:row.payerName || "收款人待核"})).join("")+'</ol></section>'
        : "";
      document.querySelector("#advance-results").innerHTML =
        (filtered.length ? '<div class="advance-section-title"><h2>'+tabs.find(([key])=>key===view)[1]+
          '</h2><span>'+filtered.length+' 位员工</span></div><div class="advance-grid">'+
          filtered.map(group=>employeeCard(group,pageState.filters)).join("")+'</div>' : unlinked ? "" : emptyState())+
        unlinked+(view==="current" && orphan.length ? badgeOrphan : "");
    }
    draw();
    const form = content.querySelector(".advance-filters");
    form.addEventListener("submit", event=>event.preventDefault());
    function applyFilter(event) {
      if (event.isComposing || !event.target.name) return;
      const next = {...pageState.filters,[event.target.name]:event.target.value,book:view};
      delete next.detail;
      const advancedOpen = !form.querySelector("#advance-more").hidden;
      const field = event.target.name;
      const caret = field === "q" ? event.target.selectionStart : null;
      history.replaceState(null,"",url("advances",next));
      Object.assign(pageState,where());
      render(data,pageState.filters);
      const nextForm = content.querySelector(".advance-filters");
      const target = nextForm.elements.namedItem(field);
      if (advancedOpen) toggleFilters(nextForm,true);
      target?.focus({preventScroll:true});
      if (caret !== null) target.setSelectionRange(caret,caret);
    }
    form.addEventListener("input", applyFilter);
    form.addEventListener("compositionend", applyFilter);
    form.querySelector(".advance-show-filters").addEventListener("click",()=>toggleFilters(form,form.querySelector("#advance-more").hidden));
    form.querySelector(".advance-reset").addEventListener("click",()=>{
      history.replaceState(null,"",url("advances",{book:view}));
      Object.assign(pageState,where());
      render(data,pageState.filters);
    });
    if (filters.detail) document.getElementById(filters.detail)?.scrollIntoView({block:"nearest"});
  }

  function toggleFilters(form, open) {
    form.querySelector("#advance-more").hidden = !open;
    form.querySelector(".advance-show-filters").setAttribute("aria-expanded", open);
  }

  return {render,queryLedger,workerSummary,reviewKeys};
})();
