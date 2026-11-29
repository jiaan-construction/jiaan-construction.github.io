"use strict";
// 嘉安 GitHub 页面共享展示层（GitHub 共享协议 §11）：金额、月份、日期与状态语义只在这里定义，各页引用。
// 状态只负责「怎么显示」；页面不得用它推断业务状态，状态值由各页的数据生成器给出。
const jiaanUI = (() => {
  const STATUS = {
    done: {icon: "✓", label: "已完成"},
    partial: {icon: "◐", label: "部分 / 待确认"},
    pending: {icon: "○", label: "待处理"},
    unknown: {icon: "?", label: "记录不全"},
    na: {icon: "·", label: "不适用"},
    none: {icon: "–", label: "未到该环节"},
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
  return {STATUS, sgd, monthLabel, monthTitle, sgToday, addMonths};
})();
