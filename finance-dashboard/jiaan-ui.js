"use strict";
// 嘉安 GitHub 页面共享展示层（GitHub 共享协议 §11）：金额、月份、日期与状态语义只在这里定义，各页引用。
// 状态只负责「怎么显示」；页面不得用它推断业务状态，状态值由各页的数据生成器给出。
const jiaanUI = (() => {
  // 业务状态视觉语义系统（JIAAN-DESIGN.md）。只决定颜色和图标；状态与是否逾期由各页数据生成器判定。
  const STATUS = {
    done: {icon: "✓", label: "已完成 / 已结清"},
    partial: {icon: "◐", label: "部分完成"},
    pending: {icon: "○", label: "等待 / 未完成"},
    unknown: {icon: "?", label: "无法确认"},
    na: {icon: "·", label: "不适用"},
    none: {icon: "–", label: "未进入该环节"},
  };
  const RISK = {icon: "!", label: "逾期 / 异常"};
  // risk＝数据里明确的逾期或异常标记；优先于完成进度。没有标记的等待一律不当风险。
  const statusLook = (state, risk) => risk ? {tone: "risk", ...RISK} : {tone: state, ...(STATUS[state] || STATUS.unknown)};
  const statusMark = (state, {risk = false, title = "", extra = ""} = {}) => {
    const look = statusLook(state, risk);
    const attr = String(title || look.label).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
    return '<span class="jn-status jn-status-' + look.tone + (extra ? " " + extra : "") + '" title="' + attr +
      '" aria-label="' + attr + '">' + look.icon + '</span>';
  };
  const sgd = cents => Number.isSafeInteger(cents)
    ? "S$" + (cents / 100).toLocaleString("en-SG", {minimumFractionDigits: 2, maximumFractionDigits: 2}) : null;
  const monthLabel = month => Number(String(month).slice(5, 7)) + "月";
  const monthTitle = month => String(month).slice(0, 4) + " 年 " + Number(String(month).slice(5, 7)) + " 月";
  // 新加坡当天日期 YYYY-MM-DD；页面里所有「今天、本月」都从这里取。
  const sgToday = () => new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Singapore"}).format(new Date());
  const addMonths = (month, n) => {
    const [year, mon] = String(month).split("-").map(Number);
    return new Date(Date.UTC(year, mon - 1 + n, 1)).toISOString().slice(0, 7);
  };
  return {STATUS, RISK, statusLook, statusMark, sgd, monthLabel, monthTitle, sgToday, addMonths};
})();
