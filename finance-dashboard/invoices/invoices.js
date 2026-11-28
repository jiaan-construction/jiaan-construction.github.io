"use strict";

const $ = id => document.getElementById(id);
const sgd = new Intl.NumberFormat("en-SG", {style:"currency",currency:"SGD",currencyDisplay:"code"});
const money = cents => sgd.format(cents / 100);
const isDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const statuses = new Map([["Deposited","QB 已结清"],["Viewed","已查看"],["Sent","已发送"],["Partially paid","部分付款"],["Unsent","待发送"]]);
let snapshot = null;
let selection = 0;
let unlocked = false;
const accessDigest = "a0f0196399ad8241f27cf2544de224840dfb4d0047d4cf5563d69794f5c1d8bf";

function validate(value) {
  const { company, received, range, invoices, sha256 } = value ?? {};
  if (company !== "JIA AN CONSTRUCTION PTE. LTD." || range !== "Last 3 months" ||
      !isDate(received) || typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) ||
      !Array.isArray(invoices) || !invoices.length || invoices.length > 5000) throw Error("invalid");
  const seen = new Set();
  for (const row of invoices) {
    if (typeof row?.id !== "string" || !/^\d{4}-\d{2}-\d{3}$/.test(row.id) || seen.has(row.id) ||
        !isDate(row.date) || row.date > received || typeof row.customer !== "string" || !row.customer.trim() ||
        !statuses.has(row.status) || !Number.isSafeInteger(row.gross) || !Number.isSafeInteger(row.balance) ||
        row.gross < 0 || row.balance < 0 || row.balance > row.gross ||
        !Number.isSafeInteger(row.line) || row.line < 1) throw Error("invalid");
    seen.add(row.id);
  }
  for (const key of ["gross","balance"]) {
    if (!Number.isSafeInteger(invoices.reduce((sum,row)=>sum+row[key],0))) throw Error("invalid");
  }
  return {company,received,range,invoices};
}

function element(tag, text) {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
}

function render() {
  const query = $("search").value.trim().toLocaleLowerCase();
  const month = $("month").value;
  const rows = snapshot.invoices.filter(r => (!month || r.date.startsWith(month)) &&
    (!query || (r.id + " " + r.customer).toLocaleLowerCase().includes(query)));
  $("count").textContent = rows.length + " 张";
  $("gross").textContent = money(rows.reduce((sum,r)=>sum+r.gross,0));
  $("balance").textContent = money(rows.reduce((sum,r)=>sum+r.balance,0));
  $("rows").replaceChildren(...rows.map(r=>{
    const card = element("details","");
    const top = element("summary","");
    const name = element("span",r.id);
    name.append(element("small",r.customer+" · "+r.date));
    top.append(name,element("strong",money(r.gross)));
    const detail = element("p",statuses.get(r.status)+" · 可见余额 "+money(r.balance));
    card.append(top,detail,element("p","QuickBooks 快照 "+snapshot.received+" · 原文第 "+r.line+" 行"));
    return card;
  }));
  if (!rows.length) $("rows").append(element("p","没有符合筛选条件的发票。"));
}

function clear(message) {
  snapshot = null;
  $("view").hidden = true;
  $("forget").hidden = true;
  $("rows").replaceChildren();
  for (const id of ["coverage","count","gross","balance"]) $(id).textContent = "";
  $("search").value = "";
  $("state").textContent = message;
}

$("file").addEventListener("change",async()=>{
  if (!unlocked) return;
  const file = $("file").files[0];
  const request = ++selection;
  clear("正在读取快照…");
  try {
    if (!file || file.size > 2_000_000) throw Error("invalid");
    const data = validate(JSON.parse(await file.text()));
    if (request !== selection) return;
    snapshot = data;
    const dates = data.invoices.map(r=>r.date).sort();
    const months = [...new Set(dates.map(date=>date.slice(0,7)))].reverse();
    $("month").replaceChildren(new Option("全部月份",""),...months.map(month=>new Option(month,month)));
    $("coverage").textContent = "QuickBooks 最近三个月 · 快照接收 "+data.received+" · 可见开票 "+dates[0]+" 至 "+dates.at(-1);
    $("view").hidden = false;
    $("forget").hidden = false;
    $("state").textContent = "快照已读取";
    render();
  } catch {
    if (request === selection) clear("无法读取。请选择财务生成的近三个月发票快照。");
  }
});

$("forget").addEventListener("click",()=>{
  selection++;
  $("file").value = "";
  clear("已清除，待选择快照");
});
$("month").addEventListener("change",render);
$("search").addEventListener("input",render);


function lockPage() {
  unlocked = false;
  selection++;
  $("file").value = "";
  $("password").value = "";
  $("lock-status").textContent = "";
  $("password").removeAttribute("aria-invalid");
  $("invoice-tools").hidden = true;
  $("lock").hidden = false;
  clear("待选择快照");
}

$("unlock").addEventListener("submit",async event=>{
  event.preventDefault();
  const input = $("password");
  const button = $("unlock-button");
  const attempt = input.value;
  input.value = "";
  button.disabled = true;
  try {
    const bytes = new TextEncoder().encode("jia-an-invoices-v1:" + attempt);
    const buffer = await crypto.subtle.digest("SHA-256",bytes);
    const hash = [...new Uint8Array(buffer)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
    if (hash !== accessDigest) {
      input.setAttribute("aria-invalid","true");
      $("lock-status").textContent = "密码不正确，请重试。";
      input.focus();
      return;
    }
    unlocked = true;
    $("lock").hidden = true;
    $("invoice-tools").hidden = false;
    $("file").focus();
  } catch {
    $("lock-status").textContent = "此浏览器无法验证密码，请通过正式 HTTPS 链接重试。";
  } finally {
    button.disabled = false;
  }
});
$("relock").addEventListener("click",()=>{
  lockPage();
  $("password").focus();
});
window.addEventListener("pageshow",event=>{ if (event.persisted) lockPage(); });
