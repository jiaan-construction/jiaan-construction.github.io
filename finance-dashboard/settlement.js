"use strict";

// Project settlement (GH-20261129-11): where each site's money is, month by month.
// Data: demo.settlement = {projects:[{key,name,status,months:[{id,month,stages:{cards,claim,certificate,invoice,payment}}]}]}
// States: done / partial / pending / unknown / na / none. Nothing here infers a state; it only displays the builder's.
const settlementView = (() => {
  const STAGES = [["cards", "工卡"], ["claim", "Claim"], ["certificate", "证书"], ["invoice", "发票"], ["payment", "回款"]];
  const ICON = {done: "✓", partial: "◐", pending: "○", unknown: "?", na: "·", none: "–"};
  const OPEN = new Set(["pending", "partial"]);
  const sgd = cents => Number.isSafeInteger(cents) ? "S$" + (cents / 100).toLocaleString("en-SG", {minimumFractionDigits: 2, maximumFractionDigits: 2}) : null;
  const monthLabel = month => Number(month.slice(5)) + "月";

  // Cards that arrived but whose completeness is unconfirmed are shown, not treated as a blocker.
  const blocking = (key, stage) => OPEN.has(stage.state) && !(key === "cards" && stage.state === "partial");

  function openStage(row) {
    for (const [key, name] of STAGES) if (blocking(key, row.stages[key])) return [key, name, row.stages[key]];
    return null;
  }

  function summarise(project) {
    const open = project.months.filter(openStage);
    const overdue = project.months.some(row => row.stages.payment.overdue);
    const unpaid = project.months.reduce((sum, row) => sum + (OPEN.has(row.stages.payment.state) ? row.stages.payment.open || 0 : 0), 0);
    const first = open[0] ? [open[0], ...openStage(open[0])] : null;
    let tone = "green", label = "无待办";
    if (overdue) [tone, label] = ["red", "逾期未回款"];
    else if (first) {
      const [, key, , stage] = first;
      tone = key === "payment" ? "amber" : "gray";
      label = {cards: "工卡未齐", claim: "待发 Claim", certificate: "待付款证书", invoice: stage.state === "partial" ? "发票未发送" : "待开票", payment: stage.label}[key];
    }
    return {open, overdue, unpaid, first, tone, label};
  }

  function cell(stage, name) {
    return '<span class="st-cell st-' + stage.state + (stage.overdue ? " st-overdue" : "") + '" title="' + esc(name + "：" + stage.label) +
      '" aria-label="' + esc(name + "：" + stage.label) + '">' + ICON[stage.state] + '</span>';
  }

  function stageDetail(key, name, stage) {
    const facts = [];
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
    return '<li><span class="st-name">' + esc(name) + '</span><span class="st-value">' + cell(stage, name) +
      '<span><b>' + esc(stage.label) + '</b>' + body + '</span></span></li>';
  }

  function monthRow(row) {
    const files = typeof evidenceViewer === "object" ? evidenceViewer.button(row.id, "查看 Claim 包与票据") : "";
    return '<details class="st-month" id="' + esc(row.id) + '"><summary class="st-grid">' +
      '<span class="st-mlabel">' + esc(monthLabel(row.month)) + '</span>' +
      STAGES.map(([key, name]) => cell(row.stages[key], name)).join("") + '</summary>' +
      '<div class="st-detail"><p class="st-dtitle">' + esc(row.month.replace("-", " 年 ") + " 月") +
      (row.workflow ? '<span>' + esc(row.workflow) + '</span>' : "") + '</p>' +
      '<ul class="st-stages">' + STAGES.map(([key, name]) => stageDetail(key, name, row.stages[key])).join("") + '</ul>' +
      (files || '<p class="hint">该月本地没有 Claim、发票或证书文件。</p>') + '</div></details>';
  }

  function projectCard(project, summary) {
    const pending = summary.open.map(row => monthLabel(row.month));
    const next = summary.first ? monthLabel(summary.first[0].month) + " · " + summary.first[3].label : null;
    return '<details class="st-project" id="' + esc("P-" + project.key) + '"><summary class="st-head">' +
      '<span class="st-title"><strong>' + esc(project.name) + '</strong><small>' +
      esc(pending.length ? "未完成：" + pending.join("、") + (next ? " ｜ 下一步 " + next : "") : "各月无待办") +
      (summary.unpaid ? " ｜ 未收 " + sgd(summary.unpaid) : "") + '</small></span>' +
      '<span class="st-badge">' + badge(summary.label, summary.tone) + '<span class="advance-chevron" aria-hidden="true">›</span></span></summary>' +
      '<div class="st-body"><div class="st-grid st-colhead" aria-hidden="true"><span>月份</span>' +
      STAGES.map(([, name]) => '<span>' + name + '</span>').join("") + '</div>' +
      project.months.map(monthRow).join("") + '</div></details>';
  }

  function render(data, filters) {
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
      ["待发 Claim", count(row => OPEN.has(row.stages.claim.state)) + " 个月", ""],
      ["工卡未齐", count(row => row.stages.cards.state === "pending") + " 个月",
        "另 " + count(row => row.stages.cards.state === "partial") + " 个月已到、收齐待确认"]
    ];
    const shown = tab === "history" ? history : current;
    content.innerHTML = '<section class="advance-page settlement-page">' +
      '<section class="advance-overview st-overview" aria-label="项目结算汇总">' + metrics.map(([label, value, note]) =>
        '<div><span>' + label + '</span><strong>' + esc(value) + '</strong>' + (note ? '<small>' + esc(note) + '</small>' : "") + '</div>').join("") +
      '<p>' + esc("回款与发票按 QuickBooks " + (data.settlement?.qbSnapshots?.slice(-1)[0] || "") + " 快照；Claim 按月度结算状态卡；工卡按收卡一览。") + '</p></section>' +
      '<nav class="st-tabs" aria-label="项目范围"><a href="' + esc(url("claims")) + '"' + (tab === "current" ? ' aria-current="page"' : "") +
      '>当前项目 ' + current.length + '</a><a href="' + esc(url("claims", {view: "history"})) + '"' + (tab === "history" ? ' aria-current="page"' : "") +
      '>无待办 / 历史 ' + history.length + '</a></nav>' +
      (shown.length ? '<div class="st-list">' + shown.map(row => projectCard(row.project, row.summary)).join("") + '</div>' :
        '<div class="empty">暂无项目。</div>') +
      '<p class="st-legend">' + [["done", "已完成"], ["partial", "部分 / 待确认"], ["pending", "待处理"], ["unknown", "记录不全"], ["na", "不适用"], ["none", "未到该环节"]]
        .map(([state, text]) => '<span><span class="st-cell st-' + state + '">' + ICON[state] + '</span>' + text + '</span>').join("") + '</p></section>';
  }
  return {render};
})();
