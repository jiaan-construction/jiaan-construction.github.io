"use strict";

// Shared original-evidence reader (GH-20261129-08; continuous reading GH-20261129-13;
// one entry for many records GH-20261129-15: evidenceViewer.collection(key, items) opens every file of several
// business records in one scroll, in the order given — each file captioned with date · type · amount only).
// Any module adds a button with evidenceViewer.button(recordId); records without linked files get nothing.
// Data comes from the already decrypted bundle: demo.evidence = {files: {id: meta}, links: {recordId: [{file, label}]}}.
// All files of a record are read as one continuous scroll, in business order. Each file is fetched from
// evidence/<id>.bin when it comes near the screen, decrypted with its own AES-GCM key and checked against the
// original SHA-256; PDF pages render only when they come near the screen. Nothing is offered for download.
// GH-20261130-15 (speed): downloads queue — what is on screen first, one alone until the first file shows, then two
// at a time. The still-encrypted file is kept in the browser cache (its name is a content id, so it never goes stale);
// keys and decrypted content are never stored.
const evidenceViewer = (() => {
  const escText = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[ch]);
  const PDFJS = "./vendor/pdfjs/pdf.min.mjs";
  // Business order: timecards → Claim → payment certificate → invoice → payment evidence. Unknown labels keep their order.
  const ORDER = [/工卡/, /Claim/i, /付款证书|Payment.?Cert/i, /发票|Invoice/i, /回款|付款凭证|银行/];
  const rank = label => { const i = ORDER.findIndex(re => re.test(label)); return i < 0 ? 9 : i; };
  let dialog, state = null, pdfjs = null;
  const CACHE = "jiaan-evidence-v1", PARALLEL = 2;
  const mb = n => (n / 1048576).toFixed(n < 104857 ? 2 : 1) + " MB";
  const reader = () => pdfjs ??= import(PDFJS).catch(error => { pdfjs = null; throw error; });
  const sets = new Map();

  // Fetch the PDF reader (the biggest first-open cost) once the page is idle, as soon as it offers any original.
  let warmed = false;
  function warm() {
    if (warmed) return;
    warmed = true;
    setTimeout(() => {
      reader().catch(() => {});
      fetch("vendor/pdfjs/pdf.worker.min.mjs").catch(() => {});
    }, 1200);
  }

  function entries(recordId) {
    const store = typeof demo === "object" && demo?.evidence;
    if (!store || !store.links || !store.files) return [];
    return (store.links[recordId] || []).filter(entry => store.files[entry.file])
      .map((entry, i) => ({...entry, i})).sort((a, b) => rank(a.label) - rank(b.label) || a.i - b.i);
  }

  function button(recordId, text = "查看原始凭证") {
    const list = entries(recordId);
    if (!list.length) return "";
    warm();
    const pages = list.length === 1 ? demo.evidence.files[list[0].file].pages : null;
    return '<button type="button" class="evidence-open" data-evidence-record="' + escText(recordId) + '">' +
      '<span class="evidence-open-icon" aria-hidden="true"></span>' + escText(text) +
      (list.length > 1 ? '<span class="evidence-open-count">' + list.length + ' 份</span>' :
        pages > 1 ? '<span class="evidence-open-count">' + pages + ' 页</span>' : "") + '</button>';
  }

  // items: [{record, caption, chip}] in reading order (callers pass time order). A file linked to several records
  // is read once, at its first place. Records keep their own links; only the entry point is merged.
  function setDocs(items) {
    const seen = new Set(), docs = [];
    for (const item of items) for (const entry of entries(item.record)) {
      if (seen.has(entry.file)) continue;
      seen.add(entry.file);
      docs.push({entry, record: item.record, caption: item.caption, chip: item.chip, meta: demo.evidence.files[entry.file]});
    }
    return docs;
  }

  function collection(key, items, text = "查看原始凭证") {
    const docs = setDocs(items);
    sets.set(key, items);
    if (!docs.length) return "";
    warm();
    return '<button type="button" class="evidence-open evidence-open-all" data-evidence-set="' + escText(key) + '">' +
      '<span class="evidence-open-icon" aria-hidden="true"></span>' + escText(text + "（" + (docs.length === 1 && docs[0].meta.pages > 1 ? docs[0].meta.pages + " 页" : docs.length + " 份") + "）") + '</button>';
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.className = "evidence-viewer";
    dialog.setAttribute("aria-labelledby", "evidence-viewer-title");
    dialog.innerHTML =
      '<header class="ev-head"><h2 id="evidence-viewer-title">原始凭证</h2>' +
      '<div class="ev-zoom" aria-label="缩放"><button type="button" data-ev="out" aria-label="缩小">−</button>' +
      '<button type="button" data-ev="in" aria-label="放大">+</button></div>' +
      '<button type="button" class="ev-close" data-ev="close" aria-label="关闭">×</button></header>' +
      '<nav class="ev-files" id="ev-files" aria-label="文件目录"></nav>' +
      '<div class="ev-stage" id="ev-stage" tabindex="0"></div>' +
      '<p class="ev-hint" id="ev-hint" aria-live="polite"></p>';
    document.body.append(dialog);
    dialog.addEventListener("click", event => {
      const action = event.target.closest("[data-ev]")?.dataset.ev;
      if (event.target === dialog) return dialog.close();
      if (action === "close") dialog.close();
      else if (action === "in") zoom(state.zoom * 1.25);
      else if (action === "out") zoom(state.zoom / 1.25);
      else if (action === "file") locate(Number(event.target.closest("[data-index]").dataset.index));
    });
    dialog.addEventListener("keydown", event => {
      if (!state || event.target.closest("button, summary")) return;
      if (event.key === "+" || event.key === "=") zoom(state.zoom * 1.25);
      else if (event.key === "-") zoom(state.zoom / 1.25);
      else return;
      event.preventDefault();
    });
    dialog.querySelector("#ev-stage").addEventListener("scroll", () => requestAnimationFrame(hint), {passive: true});
    // The close event arrives asynchronously; if another record was opened meanwhile, keep it.
    dialog.addEventListener("close", () => { if (!dialog.open) reset(); });
  }

  function reset() {
    if (!state) return;
    const {scrollY, trigger} = state;
    state.observer?.disconnect();
    state.abort.abort();   // stop downloads nobody is waiting for
    state.docs.forEach(doc => { doc.pdf?.destroy(); if (doc.url) URL.revokeObjectURL(doc.url); });
    state = null;
    dialog.querySelector("#ev-stage").textContent = "";
    window.scrollTo(0, scrollY);
    if (trigger?.isConnected) trigger.focus({preventScroll: true});
  }

  function open(recordId, trigger) {
    const list = entries(recordId);
    if (!list.length) return;
    show(list.map(entry => ({entry, record: recordId, meta: demo.evidence.files[entry.file]})), trigger);
  }

  function openSet(key, trigger) {
    const docs = setDocs(sets.get(key) || []);
    if (docs.length) show(docs, trigger);
  }

  function show(docs, trigger) {
    if (!dialog) build();
    reset();
    state = {docs, zoom: 1, scrollY: window.scrollY, trigger, want: new Set(), active: 0, shown: false, abort: new AbortController()};
    // Opened before the idle warm-up ran: fetch the reader alongside the first file, not after it.
    if (docs.some(doc => doc.meta.mime === "application/pdf")) reader().catch(() => {});
    const many = docs.length > 1;
    const head = doc => doc.caption ? doc.caption + " · " + doc.entry.label : doc.entry.label;
    dialog.querySelector("#evidence-viewer-title").textContent = many ? "原始凭证 · " + docs.length + " 份" : head(docs[0]);
    const nav = dialog.querySelector("#ev-files");
    nav.hidden = !many;
    nav.innerHTML = docs.map((doc, index) => '<button type="button" data-ev="file" data-index="' + index + '">' +
      String(index + 1).padStart(2, "0") + " · " + escText(doc.chip || doc.entry.label) + '</button>').join("");
    const stage = dialog.querySelector("#ev-stage");
    stage.style.setProperty("--ev-zoom", 1);
    stage.innerHTML = state.docs.map((doc, index) =>
      '<section class="ev-doc" id="ev-doc-' + index + '" data-index="' + index + '" data-file="' + escText(doc.entry.file) + '" data-state="waiting">' +
      (many ? '<header class="ev-doc-head"><span>' + String(index + 1).padStart(2, "0") + '</span><b>' +
        escText(doc.caption || doc.entry.label) + '</b>' + (doc.caption ? '<small>' + escText(doc.entry.label) + '</small>' : "") +
        '</header>' : "") +
      '<div class="ev-doc-body"><p class="ev-status">等待下载 · ' + mb(doc.meta.size) + '</p></div>' +
      '<details class="ev-doc-meta"><summary>来源与校验</summary><dl></dl></details></section>').join("");
    if (!dialog.open) dialog.showModal();
    stage.scrollTop = 0;
    state.observer = new IntersectionObserver(seen, {root: stage, rootMargin: "900px 0px"});
    stage.querySelectorAll(".ev-doc").forEach(section => state.observer.observe(section));
    hint();
  }

  function seen(items) {
    for (const item of items) {
      if (!state) continue;
      const el = item.target;
      if (el.classList.contains("ev-doc")) {
        const index = Number(el.dataset.index);
        if (item.isIntersecting && el.dataset.state === "waiting") state.want.add(index);
        else state.want.delete(index);
      } else if (item.isIntersecting && !el.dataset.done) renderPage(el);
    }
    pump();
  }

  // Next file: on screen first, then below, then already scrolled past.
  function pump() {
    const current = state;
    if (!current) return;
    const view = dialog.querySelector("#ev-stage").getBoundingClientRect();
    const score = index => {
      const r = dialog.querySelector("#ev-doc-" + index).getBoundingClientRect();
      return index + (r.bottom <= view.top ? 2000 : r.top >= view.bottom ? 1000 : 0);
    };
    while (current.active < (current.shown ? PARALLEL : 1) && current.want.size) {
      const index = [...current.want].sort((a, b) => score(a) - score(b))[0];
      current.want.delete(index);
      current.active++;
      load(index).finally(() => { current.active--; current.shown = true; if (current === state) pump(); });
    }
  }

  const bytes = text => Uint8Array.from(atob(text), ch => ch.charCodeAt(0));
  const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, "0")).join("");

  // Encrypted bytes: browser cache first, otherwise download with progress.
  async function sealedBytes(id, size, signal, progress) {
    const url = "evidence/" + id + ".bin", total = size + 16;
    let cache = null;
    try {
      cache = await caches.open(CACHE);
      const hit = await cache.match(url);
      if (hit) {
        const kept = await hit.arrayBuffer();
        if (kept.byteLength === total) return {sealed: kept, cache, url};
      }
    } catch { /* no cache in this browser (private mode, some in-app browsers): download every time */ }
    const response = await fetch(url, {credentials: "omit", redirect: "error", signal});
    if (!response.ok) throw Error("fetch");
    let sealed;
    if (response.body?.getReader) {
      const stream = response.body.getReader(), buffer = new Uint8Array(total);
      let got = 0;
      for (;;) {
        const {done, value} = await stream.read();
        if (done) break;
        if (got + value.length > total) throw Error("size");
        buffer.set(value, got);
        got += value.length;
        progress(got, total);
      }
      if (got !== total) throw Error("size");
      sealed = buffer.buffer;
    } else sealed = await response.arrayBuffer();
    if (sealed.byteLength !== total) throw Error("size");
    cache?.put(url, new Response(sealed.slice(0))).catch(() => {});   // storage full is not an error
    return {sealed, cache, url};
  }

  async function decrypt(id, meta, signal, progress) {
    const {sealed, cache, url} = await sealedBytes(id, meta.size, signal, progress);
    try {
      const key = await crypto.subtle.importKey("raw", bytes(meta.key), "AES-GCM", false, ["decrypt"]);
      const plain = await crypto.subtle.decrypt({name: "AES-GCM", iv: bytes(meta.iv)}, key, sealed);
      if (hex(await crypto.subtle.digest("SHA-256", plain)) !== meta.sha256) throw Error("hash");
      return plain;
    } catch (error) {
      await cache?.delete(url).catch(() => {});   // never keep a copy that failed verification
      throw error;
    }
  }

  function metaRows(section, doc, verified) {
    const {meta, entry} = doc;
    const rows = [["凭证类型", entry.label], ["原件名称", meta.name], ["来源路径", meta.source],
      ["业务记录", doc.record], ["文件大小", (meta.size / 1048576).toFixed(2) + " MB" + (meta.pages ? " · " + meta.pages + " 页" : "")],
      ["SHA-256", meta.sha256], ["校验", verified ? "已解密，与本地原件 SHA-256 一致" : "未通过"]];
    section.querySelector("dl").innerHTML = rows.map(([label, value]) =>
      '<div><dt>' + escText(label) + '</dt><dd>' + escText(value) + '</dd></div>').join("");
  }

  async function load(index) {
    const current = state;
    const doc = current.docs[index];
    const section = dialog.querySelector("#ev-doc-" + index);
    const body = section.querySelector(".ev-doc-body");
    section.dataset.state = "loading";
    const status = body.querySelector(".ev-status");
    status.textContent = "正在下载 · " + mb(doc.meta.size);
    try {
      const plain = await decrypt(doc.entry.file, doc.meta, current.abort.signal, (got, total) => {
        status.textContent = "正在下载 " + Math.floor(got * 100 / total) + "% · " + mb(doc.meta.size);
      });
      if (current !== state) return;
      metaRows(section, doc, true);
      if (doc.meta.mime === "application/pdf") {
        const lib = await reader();
        lib.GlobalWorkerOptions.workerSrc = "vendor/pdfjs/pdf.worker.min.mjs";
        const pdf = await lib.getDocument({data: new Uint8Array(plain), isEvalSupported: false,
          standardFontDataUrl: "vendor/pdfjs/standard_fonts/", enableXfa: false}).promise;
        if (current !== state) return pdf.destroy();
        doc.pdf = pdf;
        const first = (await pdf.getPage(1)).getViewport({scale: 1});
        body.innerHTML = Array.from({length: pdf.numPages}, (_, i) =>
          '<div class="ev-page" data-doc="' + index + '" data-page="' + (i + 1) + '"><canvas aria-label="' +
          escText(doc.meta.name + " 第 " + (i + 1) + " 页") + '"></canvas></div>').join("");
        // Size placeholders through the CSSOM (inline style attributes are blocked by the page's CSP).
        body.querySelectorAll(".ev-page").forEach(page => {
          page.style.aspectRatio = first.width + " / " + first.height;
          current.observer.observe(page);
        });
      } else {
        doc.url = URL.createObjectURL(new Blob([plain], {type: doc.meta.mime}));
        body.innerHTML = '<div class="ev-page ev-image-page" data-doc="' + index + '" data-page="1" data-done="1">' +
          '<img class="ev-image" alt="' + escText(doc.meta.name) + '"></div>';
        const image = body.querySelector("img");
        image.src = doc.url;
        image.draggable = false;
      }
      section.dataset.state = "ok";
      hint();
    } catch (error) {
      if (current !== state) return;
      metaRows(section, doc, false);
      section.dataset.state = "error";
      body.innerHTML = '<p class="ev-status ev-error">' + (String(error?.message) === "hash"
        ? "解密结果与原件校验值不一致，已停止显示。" : "无法打开该凭证，请检查网络或重新解锁后再试。") + '</p>';
    }
  }

  async function renderPage(holder) {
    const current = state;
    const doc = current.docs[Number(holder.dataset.doc)];
    if (!doc?.pdf) return;
    holder.dataset.done = "1";
    let pageObject;
    try { pageObject = await doc.pdf.getPage(Number(holder.dataset.page)); } catch { return; }   // reader closed meanwhile
    if (current !== state) return;
    const base = pageObject.getViewport({scale: 1});
    holder.style.aspectRatio = base.width + " / " + base.height;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, holder.clientWidth) * ratio;
    const viewport = pageObject.getViewport({scale: width / base.width});
    if (viewport.width * viewport.height > 24e6) return;   // keep canvases within mobile memory limits
    const canvas = holder.querySelector("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    try { await pageObject.render({canvas, canvasContext: canvas.getContext("2d"), viewport}).promise; } catch { return; }
    holder.dataset.rendered = "1";
  }

  function locate(index) {
    const section = dialog.querySelector("#ev-doc-" + index);
    const stage = dialog.querySelector("#ev-stage");
    stage.scrollTo({top: section.offsetTop - stage.offsetTop, behavior: "smooth"});
  }

  // Light position hint: which file and which page sits in the middle of the reader.
  function hint() {
    if (!state) return;
    const stage = dialog.querySelector("#ev-stage");
    const middle = stage.getBoundingClientRect().top + stage.clientHeight / 2;
    const pages = [...stage.querySelectorAll(".ev-page")];
    const page = pages.find(el => { const r = el.getBoundingClientRect(); return r.top <= middle && r.bottom >= middle; }) || pages[0];
    const docIndex = page ? Number(page.dataset.doc) : 0;
    const doc = state.docs[docIndex];
    const total = doc?.pdf?.numPages || 1;
    const many = state.docs.length > 1;
    dialog.querySelector("#ev-hint").textContent = (many ? "文件 " + (docIndex + 1) + "/" + state.docs.length + " · " : "") +
      (total > 1 && page ? "第 " + page.dataset.page + "/" + total + " 页" : many ? doc.chip || doc.entry.label : "");
    dialog.querySelectorAll("#ev-files button").forEach((item, i) => item.setAttribute("aria-current", String(i === docIndex)));
  }

  let zoomTimer;
  function zoom(value) {
    if (!state) return;
    state.zoom = Math.min(4, Math.max(1, Math.round(value * 100) / 100));
    dialog.querySelector("#ev-stage").style.setProperty("--ev-zoom", state.zoom);
    // Sharpen the pages now on screen once the zoom settles.
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => dialog.querySelectorAll(".ev-page[data-rendered]").forEach(page => {
      const r = page.getBoundingClientRect();
      if (r.bottom > 0 && r.top < innerHeight) renderPage(page);
    }), 250);
  }

  document.addEventListener("click", event => {
    const trigger = event.target.closest("[data-evidence-record], [data-evidence-set]");
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    if (trigger.dataset.evidenceSet) openSet(trigger.dataset.evidenceSet, trigger);
    else open(trigger.dataset.evidenceRecord, trigger);
  });

  return {button, collection, open, openSet, count: recordId => entries(recordId).length,
    countSet: items => setDocs(items).length};
})();
