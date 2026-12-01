"use strict";

const billingAnalysis = (() => {
  const steps = [["work","完工"],["claim","Claim"],["certificate","证书"],["invoice","开票"],["payment","到账"]];
  const labels = Object.fromEntries(steps);
  const text = value => String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[ch]);
  const missing = '<span class="ba-muted" aria-label="暂无可核数据">—</span>';
  const money = cents => cents == null ? '<span class="ba-muted">金额未确认</span>' : text(new Intl.NumberFormat("en-SG", {
    style:"currency",currency:"SGD",currencyDisplay:"code"
  }).format(cents / 100));
  const duration = days => days == null ? missing : text(Number(days.toFixed(1)) + " 天");
  const fullDate = value => value ? '<time datetime="' + text(value) + '">' + text(value) + '</time>' : missing;
  function shortDate(value, period) {
    if (!value) return missing;
    const [year, month, day] = value.split("-");
    return '<time datetime="' + text(value) + '" title="' + text(value) + '">' + (period && !period.startsWith(year) ? year + "/" : "") + Number(month) + "/" + Number(day) + '</time>';
  }
  const average = values => values.length ? values.reduce((sum,value) => sum + value,0) / values.length : null;
  function median(values) {
    const sorted = [...values].sort((a,b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null;
  }
  const field = (name,value) => "<div><dt>" + text(name) + "</dt><dd>" + value + "</dd></div>";
  function links(items) {
    return (items || []).filter(item => /^(file:|https:\/\/mail\.google\.com\/)/.test(item.href)).map(item =>
      '<li><a href="' + text(item.href) + '" target="_blank" rel="noopener">' + text(item.label) + '</a></li>').join("");
  }
  function nodeValue(node, compact, period) {
    if (node.skip) return '<span class="ba-muted">免</span>';
    if (!node.date && node.state === "pending") return '<span class="ba-muted">未到</span>';
    if (!node.date && node.state === "review") return '<span class="ba-muted">待核</span>';
    return compact ? shortDate(node.date,period) : fullDate(node.date);
  }

  function timeline(cycle) {
    const interval = Object.fromEntries(cycle.intervals.map(item => [item.to,item.days]));
    const heading = '<div class="ba-detail-title"><h3>结算时间轴</h3>' + (cycle.total != null ?
      '<strong>完整周期 ' + duration(cycle.total) + '</strong>' : '<strong>' + text(cycle.phase) + '</strong>') + '</div>';
    const rows = steps.map(([key,label]) => {
      const node = cycle.nodes[key];
      const mail = (node.source || "").match(/[0-9a-f]{14,18}/g);
      const source = text(node.source) + (mail ? '<ul class="ba-links">' + links(mail.map(id => ({
        label:"原邮件 " + id,href:"https://mail.google.com/mail/u/?authuser=jiaanjason1360%40gmail.com#all/" + id
      }))) + '</ul>' : "");
      const display = key === "work" && node.kind === "service_cutoff" ? "服务期截止" :
        key === "work" && node.kind === "assumption" ? "分析起点" : label;
      return '<tr><th scope="row">' + text(display) + '</th><td>' + nodeValue(node,false) +
        '</td><td>' + duration(interval[key]) + '</td><td class="ba-basis">' + (source || missing) + '</td></tr>';
    }).join("");
    const allocation = cycle.intervals.every(item => item.days != null && item.owner);
    const totals = allocation ? '<p class="ba-secondary">我方处理 ' +
      duration(cycle.intervals.filter(item => item.owner === "company").reduce((total,item) => total + item.days,0)) +
      ' · 证书及回款段 ' +
      duration(cycle.intervals.filter(item => item.owner === "customer").reduce((total,item) => total + item.days,0)) +
      '</p>' : '';
    const period = cycle.period ? '<p class="ba-secondary">Claim 服务期 ' +
      text(cycle.period.start + " 至 " + cycle.period.end) + " · " + text(cycle.period.scope) + '</p>' : "";
    return heading + period + '<table class="ba-timeline"><thead><tr><th>节点</th><th>日期</th><th>间隔</th><th>依据</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' + totals +
      (cycle.waiting == null ? '' : '<p class="ba-secondary">距最后已记录节点 ' + duration(cycle.waiting) + '</p>') +
      (cycle.notes.length ? '<ul class="ba-notes">' + cycle.notes.map(note => '<li>' + text(note) + '</li>').join("") + '</ul>' : "");
  }

  function history(cycles, month) {
    const finished = cycles.filter(cycle => cycle.total != null).map(cycle => cycle.total);
    const byPhase = new Map();
    for (const cycle of cycles) {
      for (const item of cycle.intervals.filter(item => item.days != null)) {
        const name = labels[item.from] + " → " + labels[item.to];
        if (!byPhase.has(name)) byPhase.set(name,[]);
        byPhase.get(name).push(item.days);
      }
    }
    return '<div class="ba-history"><h3>历史月份</h3><dl>' +
      field("完成样本", text(finished.length + " 期")) + field("平均周期", duration(average(finished))) +
      field("中位周期", duration(median(finished))) + '</dl><table><thead><tr><th>施工月</th><th>全额到账</th><th>周期</th></tr></thead><tbody>' +
      cycles.map(row => '<tr><th scope="row">' + (row.month === month ? text(row.month) :
        '<button type="button" data-ba-month="' + text(row.month) + '" data-ba-project="' + text(row.key) + '">' + text(row.month) + '</button>') +
        '</th><td>' + fullDate(row.nodes.payment.date) + '</td><td>' +
        (row.total == null ? "进行中" : duration(row.total)) + '</td></tr>').join("") + '</tbody></table>' +
      '<details class="ba-check"><summary>各阶段平均耗时</summary><dl>' +
      ([...byPhase].map(([phase,values]) => field(phase,duration(average(values)) + text(" · " + values.length + " 期"))).join("") || missing) +
      '</dl></details></div>';
  }

  function evidence(cycle, existing) {
    const viewer = !existing && typeof evidenceViewer === "object" ? evidenceViewer.button(cycle.record,"查看本期原始凭证") : "";
    const sources = existing ? "" : links(cycle.evidence);
    const mail = (id, label) => /^[0-9a-f]{14,18}$/.test(id || "") ?
      '<li><a href="https://mail.google.com/mail/u/?authuser=jiaanjason1360%40gmail.com#all/' + id +
      '" target="_blank" rel="noopener noreferrer">' + label + '</a></li>' : "";
    const invoices = cycle.invoices.map(row => '<article class="ba-invoice"><strong>' + text(row.number) + '</strong><dl>' +
      field("发票日",fullDate(row.issued)) + field("实际发送",fullDate(row.sent)) +
      field("票面到期",fullDate(row.due)) + field("金额",money(row.amount)) +
      field("QB 余额",money(row.balance)) + field("QB 快照",fullDate(row.snapshot)) +
      field("客户收票",fullDate(row.customerReceived)) + field("QB 记账日",fullDate(row.qbPosted)) +
      field("全额到账",fullDate(row.received)) + '</dl>' +
      (row.receipts.length ? '<ul>' + row.receipts.map(r => '<li>核对记录 ' + fullDate(r.date) + ' · ' + money(r.amount) + '</li>').join("") + '</ul>' : '') +
      ((row.sentMessage || row.receiptMessage) ? '<ul class="ba-links">' + mail(row.sentMessage,"发票发送原邮件") +
        mail(row.receiptMessage,"Maybank 到账原邮件") + '</ul>' : "") +
      (row.evidence?.length ? '<ul class="ba-links">' + links(row.evidence) + '</ul>' : "") + '</article>').join("");
    return '<details class="ba-check ba-month-proof"><summary>' +
      (existing ? "原始凭证" : "发票、收款明细与凭证") + ' ›</summary><dl>' +
      field("Claim 制作日",fullDate(cycle.auditDates?.claimDraft)) +
      field("证书签发日",fullDate(cycle.auditDates?.certificateIssue)) + '</dl>' + (invoices || '<p>本期暂无已匹配发票。</p>') +
      (sources ? '<ul class="ba-links">' + sources + '</ul>' : '') + viewer + '</details>';
  }

  function cycleCard(cycle, all) {
    return '<details class="ba-project" data-cycle="' + text(cycle.key) + '"><summary class="ba-row">' +
      '<span class="ba-name"><strong>' + text(cycle.name) + '</strong>' +
      (cycle.overdue ? '<small class="ba-risk">QB 标逾期</small>' : '') +
      (cycle.periodMismatch ? '<small class="ba-risk">期间差异</small>' : '') + '</span>' +
      steps.map(([key,label]) => '<span><span class="ba-sr">' + text(label) + ' </span>' + nodeValue(cycle.nodes[key],true,cycle.month) + '</span>').join("") +
      '<span>' + (cycle.total == null ? '<small>进行中</small>' : duration(cycle.total)) + '</span></summary>' +
      '<div class="ba-details">' + timeline(cycle) + history(all,cycle.month) + evidence(cycle) + '</div></details>';
  }

  function coverage(data) {
    const rows = Object.entries(data.coverage).map(([month,c]) => '<tr><th scope="row">' + text(month) + '</th><td>' + c.cycles +
      '</td><td>' + c.actualEnd + '</td><td>' + (c.serviceEnds || 0) + '</td><td>' + c.dates.claim + '</td><td>' + c.dates.certificate +
      '</td><td>' + c.dates.invoice + '</td><td>' + c.dates.payment + '</td><td>' + c.complete + '</td></tr>').join("");
    return '<details class="ba-check ba-guide"><summary>数据说明与近期覆盖</summary><p>核验日 ' + text(data.asOf) +
      ' · QB 快照 ' + text(data.snapshot) + '。范围为能从现有资料定位的工地月。完工默认采用施工月末作分析基准。C4A、C6A 按当期已发 Claim 的服务期，资料缺失则不套日期。</p>' +
      '<p>免表示流程不适用，未到表示尚在等待，待核表示已有记录但日期或结论未核，— 表示无可用记录。等待天数从最后已记录节点算起，可能存在尚未记录的后续进展。' +
      '无法确认本期应收范围或全额实收时，不计算完整周期。开票与发送、收证书与签发、实收与记账分别核对。开票到到账的间隔可能含发票发送时间。</p>' +
      '<table class="ba-coverage"><thead><tr><th>施工月</th><th>工地</th><th>实际截止</th><th>服务期截止</th><th>Claim</th><th>证书</th><th>开票</th><th>到账</th><th>完成</th></tr></thead><tbody>' +
      rows + '</tbody></table></details>';
  }

  function render(data, nav = "") {
    return '<section class="ba-page"><header class="ba-head"><h1>项目结算周期分析</h1></header>' + nav +
      '<div class="ba-tools"><label>施工月 <select data-ba-filter>' +
      data.months.map(month => '<option value="' + text(month) + '">' + text(month) + '</option>').join("") +
      '</select></label><label><span class="ba-sr">工地搜索</span><input type="search" data-ba-search placeholder="搜索工地"></label>' +
      '<label><span class="ba-sr">排序</span><select data-ba-sort><option value="name">按工地</option>' +
      '<option value="fast">周期从短到长</option><option value="slow">周期从长到短</option></select></label></div>' +
      coverage(data) + '<div class="ba-row ba-columns" aria-hidden="true"><span>工地</span><span>起点</span><span>Claim</span>' +
      '<span>证书</span><span>开票</span><span>到账</span><span>总周期</span></div><div class="ba-list"></div></section>';
  }

  function bind(target,data) {
    const list = target.querySelector(".ba-list");
    const month = target.querySelector("[data-ba-filter]");
    const search = target.querySelector("[data-ba-search]");
    const sort = target.querySelector("[data-ba-sort]");
    const byProject = new Map();
    for (const cycle of data.cycles) {
      if (!byProject.has(cycle.key)) byProject.set(cycle.key,[]);
      byProject.get(cycle.key).unshift(cycle);
    }
    function redraw(openKey) {
      const results = data.cycles.filter(row => row.month === month.value && row.name.toLowerCase().includes(search.value.trim().toLowerCase()));
      const current = new Intl.Collator("zh-Hans",{numeric:true});
      const order = row => row.total == null ? Infinity : row.total * (sort.value === "slow" ? -1 : 1);
      results.sort((a,b) => (sort.value === "name" ? 0 : order(a) - order(b) || 0) || current.compare(a.name,b.name));
      list.innerHTML = results.map(row => cycleCard(row,byProject.get(row.key))).join("") || "<p>没有匹配的工地。</p>";
      if (openKey) {
        const selected = [...list.children].find(item => item.dataset.cycle === openKey);
        if (selected) {
          selected.open = true;
          selected.querySelector("summary").focus();
        }
      }
    }
    month.addEventListener("change",() => redraw());
    search.addEventListener("input",() => redraw());
    sort.addEventListener("change",() => redraw());
    list.addEventListener("click",event => {
      const button = event.target.closest("[data-ba-month]");
      if (!button) return;
      month.value = button.dataset.baMonth;
      redraw(button.dataset.baProject);
    });
    redraw();
  }

  function viewModel(settlement) {
    return {...settlement.cycleAnalysis, cycles: settlement.projects.flatMap(project =>
      project.months.filter(row => row.cycle).map(row => ({...row.cycle,name:project.name})))};
  }

  function decorate(target, settlement, {compact = false} = {}) {
    const records = new Map(settlement.projects.flatMap(project => project.months.map(row => [row.id,row])));
    for (const block of target.querySelectorAll(".st-month[id]")) {
      const row = records.get(block.id);
      if (!row?.cycle) continue;
      const grid = block.querySelector(":scope > summary");
      const detail = block.querySelector(".st-detail");
      if (!grid || !detail) continue;
      const icons = Array.from(grid.children).slice(2);
      steps.slice(1).forEach(([key], index) => {
        const milestone = row.cycle.nodes[key];
        const icon = icons[index];
        if (!icon || !milestone) return;
        let stamp = milestone.date ? shortDate(milestone.date, row.month) : "";
        if (key === "payment" && row.stages.payment.actualDate) {
          stamp = shortDate(row.stages.payment.actualDate, row.month);
        } else if (key === "payment" && !milestone.date && row.stages.payment.state === "done") {
          stamp = '<span class="ba-muted">账面结清</span>';
        }
        if (!stamp) return;
        const group = document.createElement("span");
        group.className = "ba-stage-mark";
        icon.before(group);
        group.append(icon);
        group.insertAdjacentHTML("beforeend",'<small class="ba-stage-date">' + stamp + '</small>');
      });
      if (row.cycle.periodMismatch) {
        grid.firstElementChild.insertAdjacentHTML("beforeend", '<small class="ba-period-flag">期间差异</small>');
      }
      // The earlier release called a QB balance of zero “已全额回款”. Clarify the evidence
      // while keeping the renderer's status, colors and icon elements intact.
      const closedNote = detail.querySelector(".st-closed-note");
      if (closedNote && row.stages.payment.actualDate) {
        closedNote.textContent = "所列发票已到账。QuickBooks 最新快照余额 " + money(row.stages.payment.qbOpen) + "，核销待确认。";
      } else if (closedNote && !row.cycle.nodes.payment.date && row.stages.payment.state === "done") {
        closedNote.textContent = "实际全额到账或本期结算范围待核。";
      }
      const legacyDetails = detail.querySelectorAll(".st-stages > li");
      for (const [index, prefix] of [[1,"发送 "],[3,"开具 "]]) {
        const oldFacts = legacyDetails[index]?.querySelector(".st-value b + small");
        if (oldFacts) {
          const facts = oldFacts.textContent.split(" · ").filter(fact => !fact.startsWith(prefix));
          if (facts.length) oldFacts.textContent = facts.join(" · ");
          else oldFacts.remove();
        }
      }
      const originalProof = compact ? detail.querySelector(":scope > .ba-local-proof, :scope > [data-evidence-record]") : null;
      const dates = '<details class="ba-progress-audit"><summary>日期及证据</summary>' + timeline(row.cycle);
      detail.insertAdjacentHTML("beforeend",compact ? dates + "</details>" + evidence(row.cycle,originalProof) :
        dates + evidence(row.cycle) + "</details>");
      if (originalProof) detail.querySelector(":scope > .ba-month-proof").append(originalProof);
    }
  }

  const metricNames = ["未回款项目","待开票","待请款","工卡未齐"];
  const metricKeys = ["payment","invoice","claim","cards"];
  const open = stage => ["pending","partial"].includes(stage.state);
  // These are project membership selectors for the existing metrics, not new balance calculations.
  function matchingMonths(project, metric) {
    if (metric === "payment") {
      const current = project.months.some(row => Object.entries(row.stages).some(([stage,value]) =>
        open(value) && (stage !== "cards" || value.state !== "partial")));
      return current ? project.months.filter(row => open(row.stages.payment) && row.stages.payment.open > 0) : [];
    }
    return project.months.filter(row => metric === "cards" ? row.stages.cards.state === "pending" : open(row.stages[metric]));
  }

  function navigation(counts, selected) {
    const tabs = [["current","当前项目 " + counts.current],["history","历史项目 " + counts.history],["billing","周期分析"]];
    return '<nav class="st-tabs ba-navigation" aria-label="项目结算视图">' +
      tabs.map(([key,label]) => '<a href="' + text(url("claims",key === "current" ? {} : {view:key})) +
        '"' + (key === selected ? ' aria-current="page"' : "") + '>' + text(label) + '</a>').join("") + '</nav>';
  }

  function disclosure(title, content, className = "") {
    const block = document.createElement("details");
    block.className = className;
    const label = document.createElement("summary");
    label.textContent = title;
    block.append(label);
    if (content) block.append(content);
    return block;
  }

  function closeProjectLayers(project, asOf) {
    project.open = false;
    const body = project.querySelector(".st-body");
    if (!body) return;
    const firstMonth = jiaanUI.addMonths(asOf.slice(0,7),-3);
    const months = [...body.querySelectorAll(":scope > .st-month")];
    const old = months.filter(row => row.id.slice(-7) < firstMonth);
    for (const row of months) {
      row.open = false;
      const hidden = old.includes(row);
      row.hidden = hidden;
      row.toggleAttribute("data-st-older",hidden);
    }
    let more = body.querySelector(":scope > [data-st-more]");
    if (old.length) {
      if (!more) {
        more = document.createElement("button");
        more.type = "button";
        more.className = "st-more";
        more.setAttribute("data-st-more","");
        months.at(-1).after(more);
      }
      more.setAttribute("aria-expanded","false");
      more.dataset.count = old.length;
      more.textContent = "历史月份（" + old.length + "）";
    } else if (more) more.remove();
    body.querySelector(":scope > .st-scope")?.remove();
    const proofs = body.querySelector(":scope > .ba-local-proof, :scope > [data-evidence-set]");
    if (proofs?.matches("details")) {
      proofs.open = false;
      proofs.querySelector(":scope > summary").textContent = "原始凭证 ›";
    } else if (proofs) {
      const fold = disclosure("原始凭证 ›",null,"ba-progress-audit");
      proofs.before(fold);
      fold.append(proofs);
    }
    const title = project.querySelector(".st-title");
    const waiting = title?.querySelector(":scope > small");
    if (waiting?.textContent.startsWith("未完成：")) {
      const next = waiting.textContent.split("下一步 ")[1];
      if (next) waiting.textContent = "下一步 " + next;
    }
    if (title && !title.querySelector(".st-due")) {
      title.insertAdjacentHTML("beforeend",'<span class="st-due ba-muted">未收 — · 逾期 —</span>');
    }
  }

  function enhanceProgress(target, shared, filters, counts) {
    const shell = target.querySelector(".settlement-page");
    shell.classList.add("ba-managed");
    decorate(target,shared,{compact:true});
    const metrics = shell.querySelector(".st-overview");
    const audit = shell.querySelector(".st-audit");
    const source = metrics.querySelector(":scope > p");
    const originalAudit = {
      "有工卡、未请款":"待请款","记已发，邮箱未见":"Claim 发送待核",
      "邮箱有疑似件":"Claim 待确认","已开票，邮箱未见 Claim":"已开票，Claim 凭证待核"
    };
    if (audit) {
      audit.querySelectorAll("p > b").forEach(node => {
        for (const [old,label] of Object.entries(originalAudit)) {
          if (node.textContent.startsWith(old)) node.textContent = label + node.textContent.slice(old.length);
        }
      });
    }
    const asOf = shared.cycleAnalysis.asOf;
    const update = document.createElement("div");
    update.className = "ba-utility";
    const stamp = document.createElement("span");
    stamp.textContent = "数据更新：" + (shared.time?.slice(0,10) || shared.qbSnapshots?.at(-1) || asOf);
    update.append(stamp);
    const stats = disclosure("统计说明 ›",source,"ba-stats");
    const scope = document.createElement("p");
    scope.textContent = "待开票、待请款和工卡未齐按工地月计。矩阵默认显示最近三个应结算月，更早月份可展开。";
    stats.append(scope);
    update.append(stats);
    if (audit) update.append(disclosure("数据核查 ›",audit,"ba-audit-fold"));
    metrics.after(update);

    const selected = metricKeys.includes(filters.metric) ? filters.metric : "";
    const histogram = selected ? shared.projects.map(project => [project.key,matchingMonths(project,selected)]) : [];
    const matches = new Map(histogram);
    [...metrics.querySelectorAll(":scope > div")].forEach((cell,index) => {
      const key = metricKeys[index];
      const label = cell.querySelector(":scope > span"), value = cell.querySelector("strong");
      label.textContent = metricNames[index];
      if (index) value.textContent = value.textContent.replace(/\s*个月$/, " 个工地月");
      const note = cell.querySelector("small");
      if (index === 3 && note) note.textContent = note.textContent.replace(/\s*个月/, " 个工地月");
      if (index === 0 && note) note.classList.add("ba-risk");
      const link = document.createElement("a");
      link.href = url("claims",selected === key ? {} : {metric:key});
      link.dataset.metric = key;
      if (selected === key) link.setAttribute("aria-current","true");
      link.append(...cell.childNodes);
      cell.append(link);
    });
    const tabs = shell.querySelector(".st-tabs");
    tabs.outerHTML = navigation(counts,filters.view === "history" ? "history" : "current");
    const cards = [...shell.querySelectorAll(".st-project")];
    cards.forEach(card => {
      closeProjectLayers(card,asOf);
      if (selected) card.hidden = !matches.get(card.id.slice(2))?.length;
    });
    const heading = document.createElement("h2");
    heading.className = "ba-progress-title";
    heading.textContent = "结算进度";
    shell.prepend(heading);
    const actions = document.createElement("div");
    actions.className = "ba-project-tools";
    const shown = cards.filter(card => !card.hidden);
    if (selected) {
      const label = document.createElement("span");
      label.textContent = metricNames[metricKeys.indexOf(selected)] + " · " + shown.length + " 个项目";
      actions.append(label);
      const clear = document.createElement("a");
      clear.href = url("claims");
      clear.textContent = "清除筛选";
      actions.append(clear);
    }
    if (shown.length) {
      for (const [label, opening] of [["展开全部项目",true],["折叠全部项目",false]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.onclick = () => shown.forEach(card => {card.open = opening;});
        actions.append(button);
      }
    } else if (selected) {
      const empty = document.createElement("p");
      empty.textContent = "没有符合该指标的项目。";
      shell.querySelector(".st-list")?.append(empty);
    }
    shell.querySelector(".ba-navigation").after(actions);
  }

  function countsFrom(target) {
    const numbers = [...target.querySelectorAll(".st-tabs a")].slice(0,2).map(tab => Number(tab.textContent.match(/\d+$/)?.[0] || 0));
    return {current:numbers[0],history:numbers[1]};
  }

  function attach(settlement) {
    const previous = settlement.render;
    settlement.render = (data, filters) => {
      const shared = data.settlement;
      previous(data,filters.metric ? {...filters,view:"current"} : filters);
      if (!shared?.cycleAnalysis || !content.querySelector(".st-tabs")) return;
      const counts = countsFrom(content);
      if (filters.view === "billing") {
        const snapshot = viewModel(shared);
        content.innerHTML = render(snapshot,navigation(counts,"billing"));
        bind(content,snapshot);
        return;
      }
      enhanceProgress(content,shared,filters,counts);
    };
  }

  return {render,bind,attach,decorate,viewModel};
})();
if (typeof settlementView !== "undefined") billingAnalysis.attach(settlementView);
