"use strict";

// Shared original-evidence viewer (GH-20261129-08).
// Any module adds a button with evidenceViewer.button(recordId); records without linked files get nothing.
// Data comes from the already decrypted bundle: demo.evidence = {files: {id: meta}, links: {recordId: [{file, label}]}}.
// Each file is fetched from evidence/<id>.bin, decrypted with its own AES-GCM key, checked against the original
// SHA-256 and shown in place (image with zoom, PDF.js pages). Nothing is offered for download.
const evidenceViewer = (() => {
  const escText = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[ch]);
  const PDFJS = "./vendor/pdfjs/pdf.min.mjs";
  let dialog, state = null, pdfjs = null;

  function entries(recordId) {
    const store = typeof demo === "object" && demo?.evidence;
    if (!store || !store.links || !store.files) return [];
    return (store.links[recordId] || []).filter(entry => store.files[entry.file]);
  }

  function button(recordId, text = "查看原始凭证") {
    const count = entries(recordId).length;
    if (!count) return "";
    return '<button type="button" class="evidence-open" data-evidence-record="' + escText(recordId) + '">' +
      '<span class="evidence-open-icon" aria-hidden="true"></span>' + escText(text) +
      (count > 1 ? '<span class="evidence-open-count">' + count + '</span>' : "") + '</button>';
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "evidence-viewer";
    dialog.setAttribute("aria-labelledby", "evidence-viewer-title");
    dialog.innerHTML =
      '<header class="ev-head"><div class="ev-title"><h2 id="evidence-viewer-title">原始凭证</h2>' +
      '<p class="ev-sub" id="ev-sub"></p></div>' +
      '<button type="button" class="ev-close" data-ev="close" aria-label="关闭预览">×</button></header>' +
      '<nav class="ev-files" id="ev-files" aria-label="凭证文件"></nav>' +
      '<div class="ev-stage" id="ev-stage" tabindex="0"></div>' +
      '<div class="ev-bar">' +
      '<div class="ev-group" id="ev-pages" hidden><button type="button" data-ev="prev" aria-label="上一页">‹</button>' +
      '<span id="ev-page" aria-live="polite"></span><button type="button" data-ev="next" aria-label="下一页">›</button></div>' +
      '<div class="ev-group"><button type="button" data-ev="out" aria-label="缩小">−</button>' +
      '<button type="button" data-ev="fit" id="ev-zoom" aria-label="适应宽度">100%</button>' +
      '<button type="button" data-ev="in" aria-label="放大">+</button></div></div>' +
      '<details class="ev-meta"><summary>来源与校验</summary><dl id="ev-meta"></dl></details>';
    document.body.append(dialog);
    dialog.addEventListener("click", event => {
      const action = event.target.closest("[data-ev]")?.dataset.ev;
      if (event.target === dialog) return dialog.close();
      if (!action) return;
      if (action === "close") dialog.close();
      else if (action === "prev") page(-1);
      else if (action === "next") page(1);
      else if (action === "in") zoom(state.scale * 1.25);
      else if (action === "out") zoom(state.scale / 1.25);
      else if (action === "fit") zoom(1);
      else if (action === "file") show(Number(event.target.closest("[data-index]").dataset.index));
    });
    dialog.addEventListener("keydown", event => {
      if (!state || event.target.closest("button, summary")) return;
      if (event.key === "ArrowRight" || event.key === "PageDown") page(1);
      else if (event.key === "ArrowLeft" || event.key === "PageUp") page(-1);
      else if (event.key === "+" || event.key === "=") zoom(state.scale * 1.25);
      else if (event.key === "-") zoom(state.scale / 1.25);
      else return;
      event.preventDefault();
    });
    dialog.querySelector("#ev-stage").addEventListener("dblclick", () => zoom(state.scale > 1 ? 1 : 2));
    dialog.addEventListener("close", reset);
  }

  function reset() {
    if (!state) return;
    state.token++;
    state.pdf?.destroy();
    if (state.url) URL.revokeObjectURL(state.url);
    state = null;
    dialog.querySelector("#ev-stage").textContent = "";
    dialog.querySelector("#ev-meta").textContent = "";
  }

  function open(recordId) {
    const list = entries(recordId);
    if (!list.length) return;
    if (!dialog) build();
    reset();
    state = {recordId, list, index: 0, token: 0, scale: 1, page: 1, pages: 0, pdf: null, url: null};
    dialog.querySelector("#evidence-viewer-title").textContent = "原始凭证";
    dialog.querySelector("#ev-sub").textContent = "记录 " + recordId;
    const files = dialog.querySelector("#ev-files");
    files.hidden = list.length < 2;
    files.innerHTML = list.map((entry, index) =>
      '<button type="button" data-ev="file" data-index="' + index + '">' + (index + 1) + ". " +
      escText(entry.label) + '</button>').join("");
    if (!dialog.open) dialog.showModal();
    show(0);
  }

  const bytes = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));
  const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");

  async function decrypt(id, meta) {
    const response = await fetch("evidence/" + id + ".bin", {credentials: "omit", redirect: "error"});
    if (!response.ok) throw Error("fetch");
    const sealed = await response.arrayBuffer();
    if (sealed.byteLength !== meta.size + 16) throw Error("size");
    const key = await crypto.subtle.importKey("raw", bytes(meta.key), "AES-GCM", false, ["decrypt"]);
    const plain = await crypto.subtle.decrypt({name: "AES-GCM", iv: bytes(meta.iv)}, key, sealed);
    if (hex(await crypto.subtle.digest("SHA-256", plain)) !== meta.sha256) throw Error("hash");
    return plain;
  }

  function metaRows(meta, entry, verified) {
    const rows = [["凭证类型", entry.label], ["原件名称", meta.name], ["来源路径", meta.source],
      ["业务记录", state.recordId], ["文件大小", (meta.size / 1048576).toFixed(2) + " MB"],
      ["SHA-256", meta.sha256], ["校验", verified ? "已解密，与本地原件 SHA-256 一致" : "未通过"]];
    dialog.querySelector("#ev-meta").innerHTML = rows.map(([label, value]) =>
      '<div><dt>' + escText(label) + '</dt><dd>' + escText(value) + '</dd></div>').join("");
  }

  async function show(index) {
    const entry = state.list[index];
    const meta = demo.evidence.files[entry.file];
    const token = ++state.token;
    state.pdf?.destroy();
    if (state.url) URL.revokeObjectURL(state.url);
    Object.assign(state, {index, scale: 1, page: 1, pages: 0, pdf: null, url: null, kind: null});
    dialog.querySelectorAll("#ev-files button").forEach((item, i) => item.setAttribute("aria-current", String(i === index)));
    dialog.querySelector("#evidence-viewer-title").textContent = entry.label;
    dialog.querySelector("#ev-sub").textContent = meta.name;
    dialog.querySelector("#ev-pages").hidden = true;
    const stage = dialog.querySelector("#ev-stage");
    stage.innerHTML = '<p class="ev-status">正在解密原件…</p>';
    metaRows(meta, entry, false);
    try {
      const plain = await decrypt(entry.file, meta);
      if (token !== state?.token) return;
      metaRows(meta, entry, true);
      if (meta.mime === "application/pdf") {
        pdfjs ??= await import(PDFJS);
        pdfjs.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.mjs";
        const pdf = await pdfjs.getDocument({data: new Uint8Array(plain), isEvalSupported: false,
          standardFontDataUrl: "vendor/pdfjs/standard_fonts/", enableXfa: false}).promise;
        if (token !== state?.token) return pdf.destroy();
        Object.assign(state, {kind: "pdf", pdf, pages: pdf.numPages});
        dialog.querySelector("#ev-pages").hidden = pdf.numPages < 2;
        stage.innerHTML = '<canvas class="ev-canvas" aria-label="' + escText(meta.name) + '"></canvas>';
        await renderPage();
      } else {
        state.kind = "image";
        state.url = URL.createObjectURL(new Blob([plain], {type: meta.mime}));
        stage.innerHTML = '<img class="ev-image" alt="' + escText(meta.name) + '">';
        const image = stage.querySelector("img");
        image.src = state.url;
        image.draggable = false;
        zoom(1);
      }
    } catch (error) {
      if (token !== state?.token) return;
      stage.innerHTML = '<p class="ev-status ev-error">' + (String(error?.message) === "hash"
        ? "解密结果与原件校验值不一致，已停止显示。" : "无法打开该凭证，请检查网络或重新解锁后再试。") + '</p>';
    }
  }

  async function renderPage() {
    const {pdf, token} = state;
    const pageObject = await pdf.getPage(state.page);
    if (token !== state?.token) return;
    const stage = dialog.querySelector("#ev-stage");
    const canvas = stage.querySelector("canvas");
    const base = pageObject.getViewport({scale: 1});
    const width = Math.max(240, stage.clientWidth - 24) * state.scale;
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const viewport = pageObject.getViewport({scale: width / base.width * ratio});
    if (viewport.width * viewport.height > 36e6) return;   // keep canvas within mobile memory limits
    state.render?.cancel();
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = Math.floor(viewport.width / ratio) + "px";
    state.render = pageObject.render({canvas, canvasContext: canvas.getContext("2d"), viewport});
    try { await state.render.promise; } catch { return; }
    dialog.querySelector("#ev-page").textContent = state.page + " / " + state.pages;
  }

  function page(step) {
    if (!state || state.kind !== "pdf") return;
    const next = Math.min(state.pages, Math.max(1, state.page + step));
    if (next === state.page) return;
    state.page = next;
    dialog.querySelector("#ev-stage").scrollTo(0, 0);
    renderPage();
  }

  function zoom(scale) {
    if (!state || !state.kind) return;
    state.scale = Math.min(5, Math.max(1, Math.round(scale * 100) / 100));
    dialog.querySelector("#ev-zoom").textContent = Math.round(state.scale * 100) + "%";
    if (state.kind === "pdf") return renderPage();
    const image = dialog.querySelector(".ev-image");
    image.style.width = state.scale === 1 ? "" : state.scale * 100 + "%";
    image.classList.toggle("ev-zoomed", state.scale > 1);
  }

  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-evidence-record]");
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    open(trigger.dataset.evidenceRecord);
  });

  return {button, open, count: recordId => entries(recordId).length};
})();
