"use strict";

// Project settlement (GH-20261129-11, GH-20261129-12): where each site's money is, month by month.
// Data: demo.settlement = {projects:[{key,name,status,months:[{id,month,stages:{cards,claim,certificate,invoice,payment}}]}]}
// States: done / partial / pending / unknown / na / none. Icons, money and month formats come from the shared display
// layer (jiaanUI). Nothing here changes a recorded state; the only presentation rule is the settled month below.
const settlementView = (() => {
  const STAGES = [["cards", "工卡"], ["claim", "Claim"], ["certificate", "证书"], ["invoice", "发票"], ["payment", "回款"]];
  const STATUS = jiaanUI.STATUS;
  const OPEN = new Set(["pending", "partial"]);
  const {sgd, monthLabel, monthTitle} = jiaanUI;
  // The three most recent months that are due for settlement: the month before this one (SGT) and the two before it.
  const latestDue = jiaanUI.addMonths(jiaanUI.sgToday().slice(0, 7), -1);
  const windowStart = jiaanUI.addMonths(latestDue, -2);

  // Cards that arrived but whose completeness is unconfirmed are shown, not treated as a blocker.
  const blocking = (key, stage) => OPEN.has(stage.state) && !(key === "cards" && stage.state === "partial");

  function openStage(row) {
    for (const [key, name] of STAGES) if (blocking(key, row.stages[key])) return [key, name, row.stages[key]];
    return null;
  }

  // Management view: a month whose invoice is fully paid and has no explicit open stage counts as settled and shows
  // five green ticks. The recorded stages stay untouched and are listed in the month detail.
  const settled = row => row.stages.payment.state === "done" && !row.stages.payment.overdue &&
    !STAGES.some(([key]) => row.stages[key].state === "pending");
  const unresolved = row => Boolean(openStage(row)) || OPEN.has(row.stages.payment.state);
  const shownByDefault = row => row.month >= windowStart || unresolved(row);

  function summarise(project) {
    const open = project.months.filter(openStage);
    const overdue = project.months.some(row => row.stages.payment.overdue);
    const unpaid = project.months.reduce((sum, row) => sum + (OPEN.has(row.stages.payment.state) ? row.stages.payment.open || 0 : 0), 0);
    // 未收≠逾期：逾期金额只加总数据已标 overdue 的月份。
    const overdueAmount = project.months.reduce((sum, row) => sum + (row.stages.payment.overdue ? row.stages.payment.open || 0 : 0), 0);
    const first = open[0] ? [open[0], ...openStage(open[0])] : null;
    let tone = "green", label = "无待办";
    if (overdue) [tone, label] = ["red", "逾期未回款"];
    else if (first) {
      const [, key, , stage] = first;
      tone = key === "payment" && stage.state === "partial" ? "amber" : "gray";
      label = {cards: "工卡未齐", claim: "待发 Claim", certificate: "待付款证书", invoice: stage.state === "partial" ? "发票未发送" : "待开票", payment: stage.label}[key];
    }
    return {open, overdue, unpaid, overdueAmount, first, tone, label};
  }

  // 各环节同一套图标（共享层）。state 与 overdue 原样来自数据生成器，这里不改判定。
  function cell(stage, name, closed, extra) {
    const state = closed ? "done" : stage.state;
    const title = closed ? name + "：本月已结清（原记录：" + stage.label + "）" : name + "：" + stage.label;
    const classes = "st-cell st-" + state + (closed ? " st-closed" : "") + (stage.inferred ? " st-inferred" : "") +
      (extra ? " " + extra : "");
    // 直接开票的工地没有要交的 Claim：写明「直开」，免得看成漏交（用户 2026-11-30）。
    if (!closed && state === "na" && /直接开票/.test(stage.label))
      return '<span class="jn-status st-direct ' + classes + '" title="' + esc(title) + '" aria-label="' + esc(title) + '">直开</span>';
    return jiaanUI.statusMark(state, {risk: !closed && Boolean(stage.overdue), title, extra: classes});
  }

  function stageDetail(key, name, stage) {
    const facts = [];
    if (stage.inferred && stage.note) facts.push(stage.note);
    if (key === "claim") {
      if (stage.date) facts.push("发送 " + stage.date);
      if (stage.amount) facts.push("S$" + stage.amount + "（未税）");
      if (stage.proof) facts.push(stage.proof);
    }
    if (key === "invoice" && stage.numbers) {
      facts.push(stage.numbers.join("、"));
      if (sgd(stage.amount)) facts.push(sgd(stage.amount) + "（含税）");
      if (stage.date) facts.push("开具 " + stage.date);
    }
    if (key === "payment") {
      if (sgd(stage.open)) facts.push("未收 " + sgd(stage.open));
      if (stage.overdueDays) facts.push("已逾期 " + stage.overdueDays + " 天");
      if (stage.snapshot) facts.push("QuickBooks " + stage.snapshot.slice(5) + " 快照");
    }
    let body = facts.length ? '<small>' + esc(facts.join(" · ")) + '</small>' : "";
    if (stage.cranes) {
      body += '<ul class="st-cranes">' + stage.cranes.map(crane =>
        '<li><span class="st-dot st-' + ({complete: "done", arrived: "partial", partial: "pending"}[crane.state] || "unknown") + '"></span>' +
        '<span><b>' + esc(crane.tc) + '</b>' + (crane.period ? '<small>' + esc(crane.period) + '</small>' : "") +
        '<small>' + esc(crane.status) + '</small></span></li>').join("") + '</ul>';
    } else if (stage.note && (stage.state === "unknown" || stage.state === "pending")) {
      body += '<small class="st-note">' + esc(stage.note) + '</small>';
    }
    return '<li><span class="st-name">' + esc(name) + '</span><span class="st-value">' + cell(stage, name, false) +
      '<span><b>' + esc(stage.label) + '</b>' + body + '</span></span></li>';
  }

  function monthRow(row) {
    const closed = settled(row);
    const older = row.month < windowStart;
    const files = typeof evidenceViewer === "object" ? evidenceViewer.button(row.id, "查看 Claim 包与票据") : "";
    const flag = older && !closed && unresolved(row) ? '<small class="st-flag">历史未结</small>' : "";
    return '<details class="st-month' + (closed ? " st-settled" : "") + '" id="' + esc(row.id) + '"' +
      (shownByDefault(row) ? "" : " data-st-older hidden") + '><summary class="st-grid">' +
      '<span class="st-mlabel">' + esc(monthLabel(row.month)) + flag + '</span>' +
      STAGES.map(([key, name]) => cell(row.stages[key], name, closed)).join("") + '</summary>' +
      '<div class="st-detail"><p class="st-dtitle">' + esc(monthTitle(row.month)) +
      (row.workflow ? '<span>' + esc(row.workflow) + '</span>' : "") + '</p>' +
      (closed ? '<p class="st-closed-note">本月已结清，总览显示全绿。全绿只表示这一期结算闭环正常，下列为各环节的原始记录，未逐份核验的仍按原样显示。</p>' : "") +
      '<ul class="st-stages">' + STAGES.map(([key, name]) => stageDetail(key, name, row.stages[key])).join("") + '</ul>' +
      (files || '<p class="hint">该月本地没有 Claim、发票或证书文件。</p>') + '</div></details>';
  }

  // GH-20261129-15: one entry reads every month's Claim pack, certificates and invoices in month order;
  // the per-month entry stays in each month's detail.
  function allFiles(project) {
    if (typeof evidenceViewer !== "object") return "";
    const items = [...project.months].sort((a, b) => a.month.localeCompare(b.month)).map(row => ({record: row.id,
      caption: monthTitle(row.month) + (row.stages.claim.amount ? " · Claim S$" + row.stages.claim.amount : ""), chip: monthLabel(row.month)}));
    return items.filter(item => evidenceViewer.count(item.record)).length > 1 ?
      evidenceViewer.collection("st-" + project.key, items, "查看本项目全部原始凭证") : "";
  }

  function projectCard(project, summary, open) {
    const pending = summary.open.map(row => monthLabel(row.month));
    const next = summary.first ? monthLabel(summary.first[0].month) + " · " + summary.first[3].label : null;
    const hidden = project.months.filter(row => !shownByDefault(row)).length;
    const shown = project.months.length - hidden;
    return '<details class="st-project" id="' + esc("P-" + project.key) + '"' + (open ? " open" : "") + '><summary class="st-head">' +
      '<span class="st-title"><strong>' + esc(project.name) + '</strong><small>' +
      esc(pending.length ? "未完成：" + pending.join("、") + (next ? " ｜ 下一步 " + next : "") : "各月无待办") +
      '</small>' + (summary.unpaid ? '<span class="st-due">未收 <b>' + esc(sgd(summary.unpaid)) + '</b>' +
      (summary.overdueAmount ? '<em>其中逾期 ' + esc(sgd(summary.overdueAmount)) + '</em>' : '<em class="st-nodue">无逾期</em>') + '</span>' : "") + '</span>' +
      '<span class="st-badge">' + badge(summary.label, summary.tone) + '<span class="advance-chevron" aria-hidden="true">›</span></span></summary>' +
      '<div class="st-body"><p class="st-scope">' + esc("近三个应结算月（" + monthLabel(windowStart) + "–" + monthLabel(latestDue) + "）＋更早未解决的月份") + '</p>' +
      '<div class="st-grid st-colhead" aria-hidden="true"><span>月份</span>' +
      STAGES.map(([, name]) => '<span>' + name + '</span>').join("") + '</div>' +
      project.months.map(monthRow).join("") +
      (shown ? "" : '<p class="hint st-empty">近三个月没有结算记录，更早月份已结清。</p>') +
      (hidden ? '<button type="button" class="st-more" data-st-more aria-expanded="false" data-count="' + hidden + '">' +
        '查看全部历史月份（另 ' + hidden + ' 个月）</button>' : "") + allFiles(project) + '</div></details>';
  }

  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    content.addEventListener("click", event => {
      const jump = event.target.closest("[data-st-jump]");
      if (jump) {
        // 名单点进去：展开所在项目和那个月。项目在另一个选项卡时保持原页。
        event.preventDefault();
        const row = document.getElementById(jump.dataset.stJump);
        if (row) {
          row.hidden = false;
          row.open = true;
          row.closest(".st-project").open = true;
          row.scrollIntoView({block: "center"});
        }
        return;
      }
      const button = event.target.closest("[data-st-more]");
      if (!button) return;
      const body = button.closest(".st-body");
      const expand = button.getAttribute("aria-expanded") !== "true";
      body.querySelectorAll("[data-st-older]").forEach(row => { row.hidden = !expand; });
      button.setAttribute("aria-expanded", String(expand));
      button.textContent = expand ? "收起历史月份" : "查看全部历史月份（另 " + button.dataset.count + " 个月）";
    });
  }

  // Claim × 公司邮箱核对结果：先说有卡没请款的，再说说不清的。名单来自数据生成器，页面不另判。
  function claimAudit(audit) {
    if (!audit || !audit.checked) return '<p class="st-audit st-audit-stale">Claim 邮箱核对：本次没有数据。</p>';
    const age = (Date.parse(jiaanUI.sgToday()) - Date.parse(String(audit.time).slice(0, 10))) / 86400000;
    const list = (title, items, strong) => items.length ? '<p><b' + (strong ? ' class="st-audit-key"' : "") + '>' + esc(title) +
      " " + items.length + '</b>' + items.map(item => '<a href="#" data-st-jump="' + esc(item.id) + '">' +
        esc(item.name + " " + monthLabel(item.month)) + '</a>').join("") + '</p>' : "";
    return '<section class="st-audit" aria-label="Claim 邮箱核对">' +
      '<p class="st-audit-head">Claim 对公司邮箱：' + audit.checked + " 个工地月，邮件已核 " + audit.sent +
      '<small>' + esc("核对于 " + String(audit.time).slice(0, 16).replace("T", " ") + (age > 3 ? " · 已超过 3 天，需重核" : "")) + '</small></p>' +
      (audit.unbilled.length ? list("有工卡、未请款", audit.unbilled, true) : '<p>没有「有工卡、未请款」的月份。</p>') +
      list("记已发，邮箱未见", audit.unseen) + list("邮箱有疑似件", audit.suspect) +
      list("已开票，邮箱未见 Claim", audit.invoicedNoMail) + '</section>';
  }

  function render(data, filters) {
    listen();
    const projects = data.settlement?.projects || [];
    const rows = projects.map(project => ({project, summary: summarise(project)}));
    const current = rows.filter(row => row.summary.open.length).sort((a, b) =>
      (b.summary.overdue - a.summary.overdue) || a.summary.open[0].month.localeCompare(b.summary.open[0].month) ||
      a.project.name.localeCompare(b.project.name));
    const history = rows.filter(row => !row.summary.open.length).sort((a, b) => a.project.name.localeCompare(b.project.name));
    const months = projects.flatMap(project => project.months);
    const count = predicate => months.filter(predicate).length;
    const unpaidProjects = current.filter(row => row.summary.unpaid).length;
    const overdue = current.filter(row => row.summary.overdue).length;
    const tab = filters.view === "history" ? "history" : "current";
    const metrics = [
      ["未回款项目", unpaidProjects + " 个", overdue ? "其中逾期 " + overdue + " 个" : ""],
      ["待开票", count(row => OPEN.has(row.stages.invoice.state)) + " 个月", "含已开未发送"],
      ["有卡未请款", count(row => OPEN.has(row.stages.claim.state)) + " 个月", ""],
      ["工卡未齐", count(row => row.stages.cards.state === "pending") + " 个月",
        "另 " + count(row => row.stages.cards.state === "partial") + " 个月已到、收齐待确认"]
    ];
    const shown = tab === "history" ? history : current;
    content.innerHTML = '<section class="advance-page settlement-page">' +
      '<section class="advance-overview st-overview" aria-label="项目结算汇总">' + metrics.map(([label, value, note]) =>
        '<div><span>' + label + '</span><strong>' + esc(value) + '</strong>' + (note ? '<small>' + esc(note) + '</small>' : "") + '</div>').join("") +
      '<p>' + esc("回款与发票按 QuickBooks " + (data.settlement?.qbSnapshots?.slice(-1)[0] || "") + " 快照；Claim 按公司邮箱已发送核对；工卡按收卡一览。") + '</p></section>' +
      claimAudit(data.settlement?.claimAudit) +
      '<nav class="st-tabs" aria-label="项目范围"><a href="' + esc(url("claims")) + '"' + (tab === "current" ? ' aria-current="page"' : "") +
      '>当前项目 ' + current.length + '</a><a href="' + esc(url("claims", {view: "history"})) + '"' + (tab === "history" ? ' aria-current="page"' : "") +
      '>无待办 / 历史 ' + history.length + '</a></nav>' +
      (shown.length ? '<div class="st-list">' + shown.map(row => projectCard(row.project, row.summary, tab === "current")).join("") + '</div>' :
        '<div class="empty">暂无项目。</div>') +
      '<p class="st-legend">' + [["done"], ["pending"], ["partial"], ["pending", true], ["unknown"], ["none"], ["na"]]
        .map(([state, risk]) => '<span>' + jiaanUI.statusMark(state, {risk, extra: "jn-status-sm"}) +
          jiaanUI.statusLook(state, risk).label + '</span>').join("") +
      '<span>' + jiaanUI.statusMark("done", {extra: "jn-status-sm st-closed"}) + '已结清（管理视图）</span>' +
      '<span><span class="jn-status jn-status-sm st-direct">直开</span>直接开票，不用交 Claim</span>' +
      '<span>' + jiaanUI.statusMark("done", {extra: "jn-status-sm st-inferred"}) + '按开票推定，原件未归档</span></p></section>';
  }
  return {render};
})();
