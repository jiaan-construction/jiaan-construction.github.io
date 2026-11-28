"use strict";

const financeFormat = "jia-an-finance-local-v1";
const modulesData = ["advances","payroll","rates","claims","invoices","receipts","activity"];
const blankData = () => ({
  real: true, asOf: null, people: {}, sources: {}, months: [],
  ...Object.fromEntries(modulesData.map(name=>[name,[]]))
});
let demo = blankData();

function validateDashboard(data) {
  const month = value => typeof value==="string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const isoDate = value => typeof value==="string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
  const id = value => typeof value==="string" && /^[\p{L}\p{N}_-]{1,100}$/u.test(value);
  const sourceStates = ["ok","partial","stale","failed","missing"];
  const moneyKeys = ["amount","gross","deducted","open","net","due","cpf","advance","other","bookPaid","base","ot","night","unallocated"];
  if (data?.schema!==financeFormat || data.real!==true || !isoDate(data.asOf) ||
      !Array.isArray(data.months) || !data.months.length || !data.months.every(month) ||
      !data.people || !data.sources || Array.isArray(data.people) || Array.isArray(data.sources)) throw Error("invalid");
  for (const [key, names] of Object.entries(data.people)) {
    if (!id(key) || !Array.isArray(names) || names.length!==2 || !names.every(n=>typeof n==="string")) throw Error("invalid");
  }
  for (const value of Object.values(data.sources)) {
    if (!value || !sourceStates.includes(value.state) || typeof value.complete!=="boolean") throw Error("invalid");
  }
  for (const name of modulesData) {
    const rows = data[name];
    if (!Array.isArray(rows) || rows.length>5000) throw Error("invalid");
    if (name==="activity" && rows.length) throw Error("invalid");
    const seen = new Set();
    for (const row of rows) {
      if (!id(row?.id) || seen.has(row.id) || (row.month!=null && !month(row.month)) ||
          (row.date!=null && !isoDate(row.date)) || moneyKeys.some(key =>
            row[key]!=null && !(key==="due" && name==="invoices" && isoDate(row[key])) && !Number.isSafeInteger(row[key])))
        throw Error("invalid");
      if (name==="payroll" && (!Array.isArray(row.parts) ||
          !row.parts.every(part=>id(part?.id) && (part.amount==null || Number.isSafeInteger(part.amount))))) throw Error("invalid");
      if (name==="receipts" && !Array.isArray(row.allocations)) throw Error("invalid");
      seen.add(row.id);
    }
  }
  return data;
}

window.addEventListener("DOMContentLoaded",()=>{
  const root = document.querySelector(".shell");
  const gate = document.querySelector("#dashboard-lock");
  const pass = document.querySelector("#dashboard-password");
  const unlock = document.querySelector("#dashboard-unlock");
  const feedback = document.querySelector("#dashboard-login-status");
  const load = document.querySelector("#dashboard-file");
  const dataStatus = document.querySelector("#dashboard-file-status");
  const dataBadge = document.querySelector("#dashboard-mode");
  let unlocked = false;
  let selection = 0;
  function reset() {
    unlocked = false;
    selection++;
    demo = blankData();
    load.value = "";
    pass.value = "";
    feedback.textContent = "";
    dataStatus.textContent = "选择财务中心的内部快照文件即可看真实记录。";
    dataBadge.textContent = "待加载数据";
    root.hidden = true;
    gate.hidden = false;
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    document.querySelector("#evidence-body").textContent = "";
    render();
  }

  document.querySelector("#dashboard-password-form").addEventListener("submit",async event=>{
    event.preventDefault();
    const value = pass.value;
    pass.value = "";
    unlock.disabled = true;
    try {
      const encoded = new TextEncoder().encode("jia-an-finance-v1:"+value);
      const hash = await crypto.subtle.digest("SHA-256",encoded);
      const actual = [...new Uint8Array(hash)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
      if (actual!=="61c7ab56f6fa76acd50b252fd8f8858012e707b489110912bfdd18540ae5b5d6") {
        feedback.textContent = "密码不正确，请重试。";
        pass.focus();
        return;
      }
      unlocked = true;
      gate.hidden = true;
      root.hidden = false;
      load.focus();
    } catch {
      feedback.textContent = "请通过正式 HTTPS 链接重试。";
    } finally {
      unlock.disabled = false;
    }
  });
  load.addEventListener("change",async()=>{
    if (!unlocked) return;
    const request=++selection;
    const file=load.files[0];
    try {
      if (!file || file.size>4_000_000) throw Error("invalid");
      const next = validateDashboard(JSON.parse(await file.text()));
      if (request!==selection || !unlocked) return;
      demo = next;
      dataBadge.textContent = "内部真实快照";
      dataStatus.textContent = "快照已读取 · 各模块覆盖以页面标注为准。";
      render();
      document.querySelector("#content").focus();
    } catch {
      if (request===selection && unlocked) dataStatus.textContent = "文件无法读取。请选择财务中心内部快照。";
    }
  });
  document.querySelector("#dashboard-relock").addEventListener("click",()=>{reset();pass.focus();});
  window.addEventListener("pageshow",event=>{if(event.persisted) reset();});
});
