"use strict";

function keyFromFragment() {
  const key = new URLSearchParams(location.hash.slice(1)).get("k");
  return /^[A-Za-z0-9_-]{43}$/.test(key ?? "") ? key : null;
}
const accessKey = keyFromFragment();
window.addEventListener("hashchange", () => {
  if (keyFromFragment() !== accessKey) {
    document.querySelector(".shell").hidden = true;
    location.reload();
  }
});
const dataModules = ["advances", "payroll", "rates", "claims", "invoices", "receipts", "activity"];
const blankData = () => ({
  real: true, asOf: null, people: {}, sources: {}, months: [],
  ...Object.fromEntries(dataModules.map(module => [module, []]))
});
let demo = blankData();

function dashboardFragment(route) {
  return accessKey ? new URLSearchParams({k: accessKey, view: route}).toString() : route;
}

function dashboardRoute(fragment) {
  return fragment.startsWith("k=") ? new URLSearchParams(fragment).get("view") ?? "advances" : fragment;
}

async function lookupEvidence(id) {
  const advance = demo.advances.find(row => row.id === id);
  if (advance) return [
    ["银行原件", advance.evidenceFile ? "已归档，凭付款编号在内部索引定位" : "待补银行凭证"],
    ["凭证 SHA-256", advance.evidenceHash ?? "待补"]
  ];
  const claim = demo.claims.find(row => row.id === id);
  const sent = claim?.stages?.sent;
  if (sent?.state === "verified") return [["公司邮件 SENT", sent.ref]];
  const invoice = demo.invoices.find(row => row.id === id);
  return invoice ? [["QuickBooks 发票号", invoice.id], ["快照来源日期", invoice.snapshotDay]] : null;
}

async function readData() {
  const version = document.documentElement.dataset.financeVersion;
  const path = "finance-data.enc.json" + (version ? "?v="+encodeURIComponent(version) : "");
  const response = await fetch(path, {cache: "no-store", credentials: "omit", redirect: "error"});
  if (!response.ok) throw Error("fetch");
  const pack = await response.json();
  if (pack.v !== 1 || pack.iter !== 600000 || typeof pack.data !== "string" || pack.data.length > 4_000_000) {
    throw Error("format");
  }
  const decode = value => Uint8Array.from(atob(value), character => character.charCodeAt(0));
  const salt = decode(pack.salt), iv = decode(pack.iv);
  if (salt.length !== 16 || iv.length !== 12) throw Error("format");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(accessKey), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({name: "PBKDF2", salt, iterations: pack.iter, hash: "SHA-256"},
    material, {name: "AES-GCM", length: 256}, false, ["decrypt"]);
  const bytes = await crypto.subtle.decrypt({name: "AES-GCM", iv}, key, decode(pack.data));
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (data.schema !== "jia-an-finance-local-v1" || data.real !== true || !data.sources ||
      !data.refreshedAt || !Array.isArray(data.months) || !data.people ||
      !dataModules.every(module => Array.isArray(data[module]))) throw Error("schema");
  return data;
}

window.addEventListener("DOMContentLoaded", () => {
  const root = document.querySelector(".shell");
  const gate = document.querySelector("#dashboard-lock");
  const form = document.querySelector("#dashboard-password-form");
  const password = document.querySelector("#dashboard-password");
  const button = document.querySelector("#dashboard-unlock");
  const status = document.querySelector("#dashboard-data-status");
  const feedback = document.querySelector("#dashboard-login-status");
  let revision = 0;
  let timer;

  function lock() {
    revision++;
    clearTimeout(timer);
    demo = blankData();
    root.hidden = true;
    gate.hidden = false;
    password.value = "";
    feedback.textContent = "";
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    document.querySelector("#evidence-body").textContent = "";
    render();
  }

  async function update(current) {
    try {
      const next = await readData();
      if (current !== revision) return;
      if (demo.refreshedAt !== next.refreshedAt) {
        const expanded = new Set([...root.querySelectorAll("details[open]")].map(record => record.id));
        const previousScroll = scrollY;
        demo = next;
        render();
        for (const id of expanded) document.getElementById(id)?.setAttribute("open", "");
        scrollTo(0, previousScroll);
      }
      const latest = next.sources[where().page]?.time || next.refreshedAt;
      status.textContent = "更新 " + latest.slice(5,16).replace("T"," ") + " SGT";
      status.title = "最近成功更新 " + timeText(latest);
      root.hidden = false;
      gate.hidden = true;
    } catch {
      if (current !== revision) return;
      if (root.hidden) feedback.textContent = "无法读取数据，请检查是否使用最新的财务专用链接。";
      else status.textContent = "同步失败 · 上次成功更新 " + timeText(demo.refreshedAt);
    }
    if (current === revision && !root.hidden) timer = setTimeout(() => update(current), 300000);
  }

  if (!accessKey) {
    feedback.textContent = "请从财务专用链接打开。";
    password.disabled = true;
    button.disabled = true;
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!accessKey || button.disabled) return;
    const value = password.value;
    password.value = "";
    button.disabled = true;
    try {
      const encoded = new TextEncoder().encode("jia-an-finance-v1:" + value);
      const buffer = await crypto.subtle.digest("SHA-256", encoded);
      const actual = [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      if (actual !== "61c7ab56f6fa76acd50b252fd8f8858012e707b489110912bfdd18540ae5b5d6") {
        feedback.textContent = "密码不正确，请重试。";
      } else {
        feedback.textContent = "正在读取财务数据。";
        await update(++revision);
      }
    } catch {
      feedback.textContent = "请通过正式 HTTPS 链接重试。";
    } finally {
      button.disabled = false;
    }
  });

  document.querySelector("#dashboard-relock").addEventListener("click", () => {lock(); password.focus();});
  window.addEventListener("pageshow", event => {
    if (event.persisted && accessKey) lock();
  });
});
