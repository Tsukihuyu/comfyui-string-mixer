// Text Mix 面板 · 网页预览（画师 · 全部 页 + 角色 · 全部 页）
// 数据：Anima Style Gallery 的 42,197 位画师索引 + AnimaDex 系的 8,000 位角色（含官方 tags、缩略图）。
// 这个文件里的交互逻辑之后要整体搬进 ComfyUI 的节点面板（DOM 覆层），所以尽量不依赖页面骨架。

"use strict";

// ------------------------------------------------------------------ 常量
const IMG_BASE = "https://cdn.mooshieblob.com/20260425_anima_all_artists/images/";
const CHAR_IMG_BASE = "https://blobs.animadex.net/Outputs/thumbs/";
const FAV_KEY = "tmixProtoFavorites";
const CFAV_KEY = "tmixProtoCharFavorites";
const LIB_KEY = "tmixProtoLibraries"; // 自定义品类（＋ 新建）：[{id(===文件夹名 slug), name, items:[{id,name,tags,natural,positive,image,fav,created}]}]
const PAGE_SIZE = 40;
const INITIAL_PREVIEW = "";

// ------------------------------------------------------------------ 元素
const $ = (sel) => document.querySelector(sel);
const closedScreen = $("#closed-screen");
const openBtn = $("#open-btn");
const overlay = $("#overlay");
const panel = $("#panel");
const tabsEl = $("#tabs");
const tabHint = $("#tab-hint");
const closeBtn = $("#close-btn");
const sidebarEl = $("#sidebar");
const filtercol = $("#filtercol");
const fcolBody = $("#fcol-body");
const fclear = $("#fclear");
const toolbar = $("#toolbar");
const searchEl = $("#search-input");
const sortEl = $("#sort-select");
const totalHint = $("#total-hint");
const gridEl = $("#grid");
const emptyHint = $("#empty-hint");
const pager = $("#pager");
const prevBtn = $("#prev-btn");
const nextBtn = $("#next-btn");
const pageLabel = $("#page-label");
const promptblock = $("#promptblock");
const selHint = $("#sel-hint");
const clearSelBtn = $("#clear-sel-btn");
const undoBtn = $("#undo-btn");
const redoBtn = $("#redo-btn");
const previewTa = $("#preview-ta");
const placeholderEl = $("#placeholder-page");
const detailEl = $("#detail");
const toastEl = $("#toast");
// 配置LLM 页
const llmPageEl = $("#llm-page");
const llmSelect = $("#llm-select");
const llmNewBtn = $("#llm-new");
const llmTestBtn = $("#llm-test");
const llmDot = $("#llm-dot");
const llmTestMsg = $("#llm-testmsg");
const llmUrl = $("#llm-url");
const llmModel = $("#llm-model");
const llmKey = $("#llm-key");
const llmEyeBtn = $("#llm-eye");
const llmReasonSel = $("#llm-reasoning");
const llmPromptsHost = $("#llm-prompts");
// LLM提示词编辑器 页
const edPage = $("#editor-page");
const edModel = $("#ed-model");
const edReason = $("#ed-reason");
const edLang = $("#ed-lang");
const edSystem = $("#ed-system");
const edSysReset = $("#ed-sys-reset");
const edLog = $("#ed-log");
const edInput = $("#ed-input");
const edSend = $("#ed-send");
const edPreview = $("#ed-preview");

// ------------------------------------------------------------------ 状态
const state = {
  tab: "artist", // artist | character | "cat:<id>"（自定义品类）| "editor"（LLM提示词编辑器）
  lastTab: "artist", // editor 之外最近一个 tab（从 editor 点左侧导航时回这里）
  page: "all", // all | favorites | llm
  favorites: new Set(), // 画师收藏
  cfavorites: new Set(), // 角色收藏
  preview: INITIAL_PREVIEW,
  randomSeed: 12345,
};

let libs = []; // 自定义品类（localStorage 存取，见下面的自定义品类一节）

// 画师页会话状态
const as = {
  query: "",
  sort: "posts-desc",
  pageNo: 1,
  selected: [], // slug，按勾选先后
  focus: null,
  variant: 0, // 第几张样图（0/1）
};

// 角色页会话状态
const cs = {
  query: "",
  sort: "posts-desc",
  pageNo: 1,
  selected: [], // slug（name||copyright）
  focus: null,
  filters: {
    gender: new Set(),
    hair: new Set(),
    hairLen: new Set(),
    eye: new Set(),
    copyright: new Set(),
  },
  triggerOff: new Set(), // 触发词里被手动取消勾选的（小写 key）
  attrOn: new Set(), // 属性 tags 里被手动勾上的（小写 key）
};

let artists = [];
let characters = [];
const bySlug = new Map(); // 画师：slug -> artist
const byTag = new Map(); // 画师：@tag 小写 -> artist
const cBySlug = new Map(); // 角色：slug -> character

let caretKnown = false; // 预览区是否被聚焦过（没聚焦过 = "没光标"，插入退化到末尾）

const ctx = () => (state.tab === "character" ? cs : as);

// ------------------------------------------------------------------ 小工具
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function capWords(s) {
  return String(s)
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

// 画师显示名：去掉 @，下划线转空格，逐词首字母大写
function displayName(a) {
  const body = a.tag.replace(/^@/, "").replace(/_/g, " ");
  return capWords(body);
}

// 角色名/作品名：逐词首字母大写，但括号里的词不动（Admiral (kancolle) / Fate (series)）
function capOutsideParens(s) {
  return String(s)
    .split(" ")
    .map((w) => (w && !w.startsWith("(") ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

const charName = (c) => capOutsideParens(c.name);
const charCopy = (c) => capOutsideParens(c.copyright);
const charThumb = (c) => CHAR_IMG_BASE + encodeURIComponent(c.name + ", " + c.copyright) + ".webp";

function fmtCount(n) {
  if (n >= 1000) return (Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}

function imgUrl(a, variantIndex = 0) {
  const id = a.imageId || "";
  const id2 = variantIndex === 0 ? id : id.replace(/-p\d+$/, "-p" + (variantIndex + 1));
  return IMG_BASE + id2 + ".avif";
}

let toastTimer = null;
function hideToast() {
  toastEl.classList.remove("show");
  clearTimeout(toastTimer);
}
function toast(msg, action = null) {
  toastEl.innerHTML = "";
  toastEl.appendChild(document.createTextNode(msg));
  if (action && action.label) {
    const b = document.createElement("button");
    b.className = "toast-act";
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      hideToast();
      if (action.fn) action.fn();
    });
    toastEl.appendChild(b);
  }
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), action ? 5000 : 1800);
}

// ------------------------------------------------------------------ 页内对话框
// window.prompt / confirm 在 Electron 内嵌网页（桌面客户端的预览窗 / 内嵌浏览器）里会被忽略
// （prompt() 返回 undefined、confirm() 恒 false），所以自己画一个，别依赖原生弹窗。
function openDlg({ title, message = "", value = null, placeholder = "", okLabel = "确定", cancelLabel = "取消", danger = false }) {
  return new Promise((resolve) => {
    const hasInput = value !== null;
    const mask = document.createElement("div");
    mask.className = "dlgmask";
    mask.innerHTML = `
      <div class="dlgbox" role="dialog" aria-modal="true">
        <div class="dlgbox-title">${esc(title)}</div>
        ${message ? `<div class="dlgbox-msg">${esc(message)}</div>` : ""}
        ${hasInput ? `<input id="dlg-input" class="dlgbox-input" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off">` : ""}
        <div class="dlgbox-btns">
          <button class="dlgbox-btn dlgbox-cancel" type="button">${esc(cancelLabel)}</button>
          <button class="dlgbox-btn dlgbox-ok${danger ? " danger" : ""}" type="button">${esc(okLabel)}</button>
        </div>
      </div>`;
    const inputEl = mask.querySelector("#dlg-input");
    const okBtn = mask.querySelector(".dlgbox-ok");
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKey, true);
      mask.remove();
      resolve(val);
    };
    const accept = () => finish(hasInput ? inputEl.value.trim() : true);
    const cancel = () => finish(hasInput ? null : false);
    okBtn.addEventListener("click", accept);
    mask.querySelector(".dlgbox-cancel").addEventListener("click", cancel);
    mask.addEventListener("mousedown", (e) => { if (e.target === mask) cancel(); });
    // 对话框里的点击/按键不能被面板的「点外面关闭」「Esc 关闭」截走
    for (const t of ["click", "mousedown", "pointerdown", "keydown", "keypress", "keyup"]) {
      mask.addEventListener(t, (e) => e.stopPropagation());
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
      else if (e.key === "Enter" && (hasInput ? document.activeElement === inputEl : true)) { e.preventDefault(); e.stopPropagation(); accept(); }
    }
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(mask);
    if (inputEl) { inputEl.focus(); inputEl.select(); } else okBtn.focus();
  });
}
function askText(title, placeholder = "", value = "") {
  return openDlg({ title, placeholder, value });
}
function askConfirm(title, message = "", okLabel = "确定", danger = true) {
  return openDlg({ title, message, okLabel, danger });
}

// 新建品类：品类名（显示名）+ 文件夹名（英文，落盘目录名，见 STORAGE.md）
function askNewCategory() {
  return new Promise((resolve) => {
    const taken = () => new Set(["artist", "character", "settings", ...libs.map((l) => l.id)]);
    const mask = document.createElement("div");
    mask.className = "dlgmask";
    mask.innerHTML = `
      <div class="dlgbox" role="dialog" aria-modal="true">
        <div class="dlgbox-title">新建品类</div>
        <div class="dlgbox-field">
          <label for="dlg-cat-name">品类名（标签页上显示，中文随意）</label>
          <input id="dlg-cat-name" class="dlgbox-input" type="text" placeholder="例如：服装 / 姿势 / 背景" spellcheck="false" autocomplete="off">
        </div>
        <div class="dlgbox-field">
          <label for="dlg-cat-slug">文件夹名（建议英文小写）</label>
          <input id="dlg-cat-slug" class="dlgbox-input" type="text" placeholder="例如：outfit / pose / background —— 数据就存在这个子文件夹里" spellcheck="false" autocomplete="off">
        </div>
        <div class="dlgbox-err" id="dlg-cat-err"></div>
        <div class="dlgbox-btns">
          <button class="dlgbox-btn dlgbox-cancel" type="button">取消</button>
          <button class="dlgbox-btn dlgbox-ok" type="button">确定</button>
        </div>
      </div>`;
    const nameEl = mask.querySelector("#dlg-cat-name");
    const slugEl = mask.querySelector("#dlg-cat-slug");
    const errEl = mask.querySelector("#dlg-cat-err");
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKey, true);
      mask.remove();
      resolve(val);
    };
    const fail = (msg, el) => { errEl.textContent = msg; el?.focus(); };
    const accept = () => {
      const name = nameEl.value.trim();
      const slug = slugEl.value.trim().toLowerCase();
      if (!name) return fail("请填品类名", nameEl);
      if (!slug) return fail("请填文件夹名（建议英文，如 outfit）", slugEl);
      if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(slug)) return fail("文件夹名只能是英文小写、数字、- 或 _（≤32 字符），如 outfit / pose", slugEl);
      if (taken().has(slug)) return fail(`文件夹名「${slug}」已被占用，换一个吧`, slugEl);
      finish({ name, slug });
    };
    const cancel = () => finish(null);
    mask.querySelector(".dlgbox-ok").addEventListener("click", accept);
    mask.querySelector(".dlgbox-cancel").addEventListener("click", cancel);
    mask.addEventListener("mousedown", (e) => { if (e.target === mask) cancel(); });
    for (const t of ["click", "mousedown", "pointerdown", "keydown", "keypress", "keyup"]) {
      mask.addEventListener(t, (e) => e.stopPropagation());
    }
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); accept(); }
    }
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(mask);
    nameEl.focus();
  });
}

function nowStr() {
  const p = (n) => String(n).padStart(2, "0");
  const t = new Date();
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
}

function hash32(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ------------------------------------------------------------------ 画师：过滤 + 排序
function nameKey(a) {
  return (displayName(a) + " " + a.tag.replace(/^@/, "")).toLowerCase();
}

function filterSortArtist() {
  let list = artists;
  if (state.page === "favorites") list = list.filter((a) => state.favorites.has(a.slug));

  const q = as.query.trim().toLowerCase().replace(/^@/, "");
  if (q) {
    const terms = q.replace(/_/g, " ").split(/\s+/).filter(Boolean);
    list = list.filter((a) => {
      const hay = nameKey(a);
      return terms.every((t) => hay.includes(t));
    });
  }

  const arr = list.slice();
  const s = as.sort;
  if (s === "posts-desc") arr.sort((a, b) => b.postCount - a.postCount);
  else if (s === "posts-asc") arr.sort((a, b) => a.postCount - b.postCount);
  else if (s === "name-asc") arr.sort((a, b) => nameKey(a).localeCompare(nameKey(b)));
  else if (s === "name-desc") arr.sort((a, b) => nameKey(b).localeCompare(nameKey(a)));
  else if (s === "random") arr.sort((a, b) => hash32(a.slug + ":" + state.randomSeed) - hash32(b.slug + ":" + state.randomSeed));
  return arr;
}

function cardHTML(a) {
  const sel = as.selected.includes(a.slug) ? " is-sel" : "";
  return `<div class="card${sel}" data-slug="${esc(a.slug)}" title="${esc(a.tag)} · ${a.postCount} 作品">
    <div class="card-thumb">
      <img loading="lazy" decoding="async" src="${imgUrl(a, 0)}" alt="">
      <span class="card-check">✓</span>
    </div>
    <div class="card-name">${esc(displayName(a))}</div>
    <div class="card-count">${esc(fmtCount(a.postCount))} 作品</div>
  </div>`;
}

// ------------------------------------------------------------------ 角色：过滤 + 排序
function charHay(c) {
  return (charName(c) + " " + c.name + " " + c.copyright + " " + charCopy(c) + " " + c.trigger.join(" ")).toLowerCase();
}

function filterSortChar() {
  let list = characters;
  if (state.page === "favorites") list = list.filter((c) => state.cfavorites.has(c.slug));

  const f = cs.filters;
  if (f.gender.size) list = list.filter((c) => f.gender.has(c.gender));
  if (f.hair.size) list = list.filter((c) => c.hair.some((v) => f.hair.has(v)));
  if (f.hairLen.size) list = list.filter((c) => c.hairLen.some((v) => f.hairLen.has(v)));
  if (f.eye.size) list = list.filter((c) => c.eye.some((v) => f.eye.has(v)));
  if (f.copyright.size) list = list.filter((c) => f.copyright.has(c.copyright));

  const q = cs.query.trim().toLowerCase().replace(/^@/, "");
  if (q) {
    const terms = q.replace(/_/g, " ").split(/\s+/).filter(Boolean);
    list = list.filter((c) => {
      const hay = charHay(c);
      return terms.every((t) => hay.includes(t));
    });
  }

  const arr = list.slice();
  const s = cs.sort;
  if (s === "posts-desc") arr.sort((a, b) => b.postCount - a.postCount);
  else if (s === "posts-asc") arr.sort((a, b) => a.postCount - b.postCount);
  else if (s === "name-asc") arr.sort((a, b) => charName(a).toLowerCase().localeCompare(charName(b).toLowerCase()));
  else if (s === "name-desc") arr.sort((a, b) => charName(b).toLowerCase().localeCompare(charName(a).toLowerCase()));
  else if (s === "random") arr.sort((a, b) => hash32(a.slug + ":" + state.randomSeed) - hash32(b.slug + ":" + state.randomSeed));
  return arr;
}

function charCardHTML(c) {
  const sel = cs.selected.includes(c.slug) ? " is-sel" : "";
  return `<div class="card ccard${sel}" data-slug="${esc(c.slug)}" title="${esc(charName(c))} · ${esc(charCopy(c))}">
    <div class="cthumb">
      <img loading="lazy" decoding="async" src="${charThumb(c)}" alt="" onerror="this.style.display='none'">
      <span class="card-check">✓</span>
      <div class="cinfo">
        <div class="cname">${esc(charName(c))}</div>
        <div class="ccopy">${esc(charCopy(c))}</div>
        <span class="ccount"><svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h8l6 6v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5zm10 0v4h4l-4-4z"/></svg>${esc(fmtCount(c.postCount))}</span>
      </div>
    </div>
  </div>`;
}

// ------------------------------------------------------------------ 列表渲染（公共）
function renderList() {
  if (isCustom()) return renderCustomList();
  const isChar = state.tab === "character";
  const c = ctx();
  const list = isChar ? filterSortChar() : filterSortArtist();
  const pool = isChar ? characters.length : artists.length;

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  c.pageNo = Math.min(Math.max(1, c.pageNo), pages);
  const start = (c.pageNo - 1) * PAGE_SIZE;
  const pageItems = list.slice(start, start + PAGE_SIZE);

  gridEl.innerHTML = pageItems.map(isChar ? charCardHTML : cardHTML).join("");

  emptyHint.hidden = total !== 0;
  if (!total) {
    if (state.page === "favorites" && !c.query.trim()) {
      emptyHint.textContent = isChar
        ? "收藏夹里还没有角色 —— 在右侧详情面板点 ☆ 就能收藏"
        : "收藏夹里还没有画师 —— 在右侧详情面板点 ☆ 就能收藏";
    } else if (c.query.trim()) {
      emptyHint.textContent = `没有匹配「${c.query.trim()}」的${isChar ? "角色" : "画师"}`;
    } else {
      emptyHint.textContent = "当前筛选条件下没有结果";
    }
  }

  pageLabel.textContent = `第 ${c.pageNo.toLocaleString()} / ${pages.toLocaleString()} 页 · 每页 ${PAGE_SIZE}`;
  prevBtn.disabled = c.pageNo <= 1;
  nextBtn.disabled = c.pageNo >= pages;

  const hasFilter = isChar && Object.values(cs.filters).some((s) => s.size);
  if (c.query.trim() || hasFilter) totalHint.textContent = `筛出 ${total.toLocaleString()} / ${pool.toLocaleString()} 位`;
  else if (state.page === "favorites") totalHint.textContent = `收藏 ${total.toLocaleString()} 位`;
  else totalHint.textContent = `共 ${pool.toLocaleString()} 位`;
}

// ------------------------------------------------------------------ 选中状态
function selectedTags() {
  return as.selected.map((s) => bySlug.get(s)?.tag).filter(Boolean);
}

function paintSelection() {
  if (isCustom()) {
    const lib = activeLib();
    if (!lib) return;
    const ui = uiOf(lib);
    for (const card of gridEl.querySelectorAll(".card")) {
      card.classList.toggle("is-sel", !!card.dataset.id && card.dataset.id === ui.focusId && ui.mode === "view");
    }
    return;
  }
  const sel = ctx().selected;
  for (const card of gridEl.querySelectorAll(".card")) {
    card.classList.toggle("is-sel", sel.includes(card.dataset.slug));
  }
}

function updateSelHint() {
  if (isCustom()) {
    // 自定义品类没有"多选"这个概念：不显示 已选 N 位 / 清空全部所选
    selHint.textContent = "";
    clearSelBtn.hidden = true;
    return;
  }
  selHint.textContent = ctx().selected.length ? `已选 ${ctx().selected.length} 位` : "未选";
  clearSelBtn.hidden = ctx().selected.length === 0;
}

function clearSelection() {
  if (isCustom()) return;
  const c = ctx();
  if (!c.selected.length) return;
  c.selected = [];
  c.focus = null;
  if (state.tab === "character") {
    cs.triggerOff = new Set();
    cs.attrOn = new Set();
  } else {
    as.variant = 0;
  }
  paintSelection();
  updateSelHint();
  renderDetail();
  toast("已清空所选");
}

function toggleSelect(slug) {
  const i = as.selected.indexOf(slug);
  if (i >= 0) {
    as.selected.splice(i, 1);
    if (as.focus === slug) {
      // 焦点退到相邻的已选；一个都不剩就清空（右侧预览留空）
      as.focus = as.selected.length ? as.selected[Math.min(i, as.selected.length - 1)] : null;
    }
  } else {
    as.selected.push(slug);
    as.focus = slug;
  }
  as.variant = 0;
  paintSelection();
  updateSelHint();
  renderDetail();
}

function toggleChar(slug) {
  const i = cs.selected.indexOf(slug);
  if (i >= 0) {
    cs.selected.splice(i, 1);
    if (cs.focus === slug) {
      cs.focus = cs.selected.length ? cs.selected[Math.min(i, cs.selected.length - 1)] : null;
    }
  } else {
    cs.selected.push(slug);
    cs.focus = slug;
  }
  paintSelection();
  updateSelHint();
  renderDetail();
}

// ------------------------------------------------------------------ 详情面板
function renderDetail() {
  if (isCustom()) return renderCustomDetail();
  if (state.tab === "character") return renderDetailChar();
  return renderDetailArtist();
}

function renderDetailArtist() {
  const a = as.focus && as.selected.includes(as.focus) ? bySlug.get(as.focus) : null;
  if (!a) {
    // 没有选中时右侧预览栏留空
    detailEl.innerHTML = "";
    return;
  }

  const fav = state.favorites.has(a.slug);
  const multi = as.selected.length >= 2;
  const hasSel = as.selected.length > 0;
  const dots =
    a.variantCount > 1
      ? `<div class="dots">` +
        Array.from({ length: a.variantCount }, (_, i) =>
          `<button class="dot${i === as.variant ? " is-active" : ""}" data-v="${i}" title="第 ${i + 1} 张样图">${i + 1}</button>`
        ).join("") +
        `</div>`
      : "";

  detailEl.innerHTML = `
    <div class="detail-preview">
      <img src="${imgUrl(a, as.variant)}" alt="">
      <button class="arrow left${multi ? " show" : ""}" id="d-prev" title="上一位已选画师">‹</button>
      <button class="arrow right${multi ? " show" : ""}" id="d-next" title="下一位已选画师">›</button>
      ${dots}
    </div>
    <div class="detail-meta">
      <span class="detail-name" title="${esc(a.tag)}">${esc(displayName(a))}</span>
      <button class="star-btn${fav ? " is-fav" : ""}" id="d-star" title="${fav ? "取消收藏" : "收藏到收藏夹"}">${fav ? "★" : "☆"}</button>
      <span class="detail-posts">作品数：${a.postCount.toLocaleString()}</span>
    </div>
    <div class="detail-prompt">
      <div class="detail-prompt-label">此框显示画师提示词（已选 ${as.selected.length} 个）</div>
      <div class="promptlines">
        ${as.selected
          .map((slug) => bySlug.get(slug))
          .filter(Boolean)
          .map(
            (x) => `<div class="promptline${x.slug === a.slug ? " is-focus" : ""}">
              <input type="checkbox" data-slug="${esc(x.slug)}" checked title="取消勾选 = 不再参与插入/复制/替换">
              <code class="pl-tag" data-slug="${esc(x.slug)}" title="点击查看这位画师的大图">${esc(x.tag)}</code>
            </div>`
          )
          .join("")}
      </div>
    </div>
    <div class="detail-actions">
      <button class="act-btn primary" id="d-insert" ${hasSel ? "" : "disabled"} title="把已勾选的画师 token 插到预览区光标后；没有光标就追加到末尾">插入到光标后</button>
      <button class="act-btn" id="d-copy" ${hasSel ? "" : "disabled"} title="复制已勾选的 token">复制</button>
      <button class="act-btn" id="d-replace" ${hasSel ? "" : "disabled"} title="有选区就替换选区，没有就替换全部">替换</button>
    </div>`;

  detailEl.querySelector("#d-prev")?.addEventListener("click", () => stepSelected(-1));
  detailEl.querySelector("#d-next")?.addEventListener("click", () => stepSelected(1));
  for (const dot of detailEl.querySelectorAll(".dot")) {
    dot.addEventListener("click", () => {
      as.variant = Number(dot.dataset.v);
      renderDetail();
    });
  }
  detailEl.querySelector("#d-star")?.addEventListener("click", () => {
    if (state.favorites.has(a.slug)) state.favorites.delete(a.slug);
    else state.favorites.add(a.slug);
    saveFavorites();
    renderDetail();
    if (state.page === "favorites") renderList();
  });
  for (const cb of detailEl.querySelectorAll(".promptline input[type=checkbox]")) {
    cb.addEventListener("change", () => toggleSelect(cb.dataset.slug));
  }
  for (const code of detailEl.querySelectorAll(".pl-tag")) {
    code.addEventListener("click", () => {
      if (as.selected.includes(code.dataset.slug)) {
        as.focus = code.dataset.slug;
        as.variant = 0;
        renderDetail();
      }
    });
  }
  detailEl.querySelector("#d-insert")?.addEventListener("click", () => insertTokens(selectedTags()));
  detailEl.querySelector("#d-copy")?.addEventListener("click", () => copyTokens(selectedTags()));
  detailEl.querySelector("#d-replace")?.addEventListener("click", () => replaceTokens(selectedTags()));
}

function stepSelected(dir) {
  if (as.selected.length < 2) return;
  let idx = as.selected.indexOf(as.focus);
  if (idx < 0) idx = dir > 0 ? -1 : 0;
  const next = (idx + dir + as.selected.length) % as.selected.length;
  as.focus = as.selected[next];
  as.variant = 0;
  renderDetail();
}

// ------------------------------------------------------------------ 角色详情
// 已选角色的触发词合集 / 属性 tags 合集（保持勾选顺序与出现顺序，忽略大小写去重）
function charTriggerTokens() {
  const seen = new Set();
  const out = [];
  for (const slug of cs.selected) {
    const c = cBySlug.get(slug);
    if (!c) continue;
    for (const t of c.trigger) {
      const k = t.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(t);
      }
    }
  }
  return out;
}

function charAttrTokens() {
  const seen = new Set();
  const out = [];
  for (const slug of cs.selected) {
    const c = cBySlug.get(slug);
    if (!c) continue;
    for (const t of c.tags) {
      const k = t.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(t);
      }
    }
  }
  return out;
}

const checkedTriggerTokens = () => charTriggerTokens().filter((t) => !cs.triggerOff.has(t.toLowerCase()));
const checkedAttrTokens = () => charAttrTokens().filter((t) => cs.attrOn.has(t.toLowerCase()));

function updateCharActionBtns() {
  const t = checkedTriggerTokens().length;
  const a = checkedAttrTokens().length;
  for (const b of detailEl.querySelectorAll(".act-btn[data-group]")) {
    b.disabled = (b.dataset.group === "trigger" ? t : a) === 0;
  }
}

function renderDetailChar() {
  const a = cs.focus && cs.selected.includes(cs.focus) ? cBySlug.get(cs.focus) : null;
  if (!a) {
    detailEl.innerHTML = "";
    return;
  }

  const fav = state.cfavorites.has(a.slug);
  const multi = cs.selected.length >= 2;

  const trig = charTriggerTokens();
  const attrs = charAttrTokens();

  const trigRows = trig
    .map((t) => {
      const key = t.toLowerCase();
      const on = !cs.triggerOff.has(key);
      return `<label class="tokchip${on ? " is-on" : ""}" title="勾选 = 参与这一组（触发词）的插入/复制/替换"><input type="checkbox" data-group="trigger" data-token="${esc(key)}" ${on ? "checked" : ""}><span>${esc(t)}</span></label>`;
    })
    .join("");

  const attrRows =
    attrs
      .map((t) => {
        const key = t.toLowerCase();
        const on = cs.attrOn.has(key);
        return `<label class="tokchip${on ? " is-on" : ""}" title="勾选 = 参与这一组（属性 tags）的插入/复制/替换"><input type="checkbox" data-group="attr" data-token="${esc(key)}" ${on ? "checked" : ""}><span>${esc(t)}</span></label>`;
      })
      .join("") || `<div class="pl-empty">（已选角色没有官方 tags）</div>`;

  detailEl.innerHTML = `
    <div class="detail-preview">
      <img src="${charThumb(a)}" alt="" onerror="this.style.display='none'">
      <button class="arrow left${multi ? " show" : ""}" id="d-prev" title="上一位已选角色">‹</button>
      <button class="arrow right${multi ? " show" : ""}" id="d-next" title="下一位已选角色">›</button>
    </div>
    <div class="detail-meta">
      <span class="detail-name" title="${esc(a.name + ", " + a.copyright)}">${esc(charName(a))}</span>
      <button class="star-btn${fav ? " is-fav" : ""}" id="d-star" title="${fav ? "取消收藏" : "收藏到收藏夹"}">${fav ? "★" : "☆"}</button>
      <span class="detail-posts">作品数：${a.postCount.toLocaleString()}</span>
    </div>
    <div class="detail-prompt">
      <div class="detail-prompt-label">此框显示角色触发词 TAG</div>
      <div class="tokchips tlist">${trigRows}</div>
    </div>
    <div class="detail-actions">
      <button class="act-btn primary" data-act="insert" data-group="trigger">插入到光标后</button>
      <button class="act-btn" data-act="copy" data-group="trigger">复制</button>
      <button class="act-btn" data-act="replace" data-group="trigger">替换</button>
    </div>
    <div class="detail-prompt">
      <div class="detail-prompt-label">此框显示角色 TAGS
        <span class="attr-tools">
          <button class="mini-btn" id="attr-all" title="全选属性 tags">全选</button>
          <button class="mini-btn" id="attr-none" title="清空属性 tags 的勾选">清空</button>
        </span>
      </div>
      <div class="tokchips alist">${attrRows}</div>
    </div>
    <div class="detail-actions">
      <button class="act-btn primary" data-act="insert" data-group="attr">插入到光标后</button>
      <button class="act-btn" data-act="copy" data-group="attr">复制</button>
      <button class="act-btn" data-act="replace" data-group="attr">替换</button>
    </div>`;

  detailEl.querySelector("#d-prev")?.addEventListener("click", () => stepCharSelected(-1));
  detailEl.querySelector("#d-next")?.addEventListener("click", () => stepCharSelected(1));
  detailEl.querySelector("#d-star")?.addEventListener("click", () => {
    if (state.cfavorites.has(a.slug)) state.cfavorites.delete(a.slug);
    else state.cfavorites.add(a.slug);
    saveFavorites();
    renderDetail();
    if (state.page === "favorites") renderList();
  });

  for (const cb of detailEl.querySelectorAll(".tokchip input[type=checkbox]")) {
    cb.addEventListener("change", () => {
      const key = cb.dataset.token;
      if (cb.dataset.group === "trigger") {
        if (cb.checked) cs.triggerOff.delete(key);
        else cs.triggerOff.add(key);
      } else if (cb.checked) cs.attrOn.add(key);
      else cs.attrOn.delete(key);
      cb.closest(".tokchip")?.classList.toggle("is-on", cb.checked);
      updateCharActionBtns();
    });
  }

  detailEl.querySelector("#attr-all")?.addEventListener("click", () => {
    for (const t of charAttrTokens()) cs.attrOn.add(t.toLowerCase());
    renderDetail();
  });
  detailEl.querySelector("#attr-none")?.addEventListener("click", () => {
    for (const t of charAttrTokens()) cs.attrOn.delete(t.toLowerCase());
    renderDetail();
  });

  for (const b of detailEl.querySelectorAll(".act-btn[data-group]")) {
    b.addEventListener("click", () => {
      const tokens = b.dataset.group === "trigger" ? checkedTriggerTokens() : checkedAttrTokens();
      if (!tokens.length) return;
      if (b.dataset.act === "insert") insertTokens(tokens);
      else if (b.dataset.act === "copy") copyTokens(tokens);
      else if (b.dataset.act === "replace") replaceTokens(tokens);
    });
  }
  updateCharActionBtns();
}

function stepCharSelected(dir) {
  if (cs.selected.length < 2) return;
  let idx = cs.selected.indexOf(cs.focus);
  if (idx < 0) idx = dir > 0 ? -1 : 0;
  const next = (idx + dir + cs.selected.length) % cs.selected.length;
  cs.focus = cs.selected[next];
  renderDetail();
}

function saveFavorites() {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...state.favorites]));
    localStorage.setItem(CFAV_KEY, JSON.stringify([...state.cfavorites]));
  } catch {}
}

// ------------------------------------------------------------------ 提示词预览：历史（撤销 / 重做）
const hist = { stack: [], idx: -1 };
let typingTimer = null;

function pushHistory(v) {
  if (hist.idx >= 0 && hist.stack[hist.idx] === v) return;
  hist.stack.splice(hist.idx + 1);
  hist.stack.push(v);
  hist.idx = hist.stack.length - 1;
  if (hist.stack.length > 200) {
    hist.stack.splice(0, hist.stack.length - 200);
    hist.idx = hist.stack.length - 1;
  }
  updateUndoBtns();
}

function updateUndoBtns() {
  undoBtn.disabled = hist.idx <= 0;
  redoBtn.disabled = hist.idx >= hist.stack.length - 1;
}

function initHistory(text) {
  hist.stack = [text];
  hist.idx = 0;
  updateUndoBtns();
}

function flushTyping() {
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = null;
  }
  if (hist.stack[hist.idx] !== previewTa.value) pushHistory(previewTa.value);
}

function showHistory() {
  const v = hist.stack[hist.idx];
  previewTa.value = v;
  state.preview = v;
  notifyParentPreview();
  const edPrev = document.querySelector("#ed-preview");
  if (edPrev && edPrev !== document.activeElement) edPrev.value = v;
  updateUndoBtns();
}

function undoPreview() {
  flushTyping();
  if (hist.idx > 0) {
    hist.idx -= 1;
    showHistory();
  }
}

function redoPreview() {
  flushTyping();
  if (hist.idx < hist.stack.length - 1) {
    hist.idx += 1;
    showHistory();
  }
}

previewTa.addEventListener("input", () => {
  state.preview = previewTa.value;
  notifyParentPreview();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingTimer = null;
    pushHistory(previewTa.value);
  }, 500);
});

previewTa.addEventListener("focus", () => {
  caretKnown = true;
});

previewTa.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const k = e.key.toLowerCase();
  if (k === "z") {
    e.preventDefault();
    if (e.shiftKey) redoPreview();
    else undoPreview();
  } else if (k === "y") {
    e.preventDefault();
    redoPreview();
  }
});

undoBtn.addEventListener("click", undoPreview);
redoBtn.addEventListener("click", redoPreview);
clearSelBtn.addEventListener("click", clearSelection);

// ------------------------------------------------------------------ 三个动作（通用的 tokens 版本）
// 预览文本里是否已经有这个 token（按词边界，@a 不算命中 @abc）
function containsTag(text, tag) {
  const hay = text.toLowerCase();
  const needle = tag.toLowerCase();
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) return false;
    const before = i > 0 ? hay[i - 1] : "";
    const after = hay[i + needle.length] || "";
    if (!/[a-z0-9_\-]/.test(before) && !/[a-z0-9_\-]/.test(after)) return true;
    from = i + 1;
  }
}

function insertTokens(tags) {
  if (!tags.length) return;
  flushTyping();
  const v = previewTa.value;
  // 预览里已经有的就略过，不重复插入
  const fresh = tags.filter((t) => !containsTag(v, t));
  const skipped = tags.length - fresh.length;
  if (!fresh.length) {
    toast("预览里已经有这些词了，已跳过");
    return;
  }
  let pos = caretKnown ? previewTa.selectionEnd : v.length;
  if (pos == null || pos < 0) pos = v.length;
  const left = v.slice(0, pos);
  const right = v.slice(pos);

  let ins = fresh.join(", ");
  if (left.trim() && !/[,\s(（\[{;；:：]$/.test(left)) ins = ", " + ins;
  if (/[,，;；]$/.test(left)) ins = " " + ins;
  if (right.trim() && !/^[,\s.)）\]}。.!?！？;；]/.test(right)) ins += ", ";

  const newV = left + ins + right;
  const caret = left.length + ins.length;
  previewTa.value = newV;
  state.preview = newV;
  previewTa.focus();
  previewTa.setSelectionRange(caret, caret);
  pushHistory(newV);
  notifyParentPreview();
  toast(`已插入 ${fresh.length} 个 token` + (skipped ? `（${skipped} 个已存在，跳过）` : ""));
}

function replaceTokens(tags) {
  if (!tags.length) return;
  flushTyping();
  const v = previewTa.value;
  const hasSel = caretKnown && previewTa.selectionEnd > previewTa.selectionStart;
  const start = hasSel ? previewTa.selectionStart : 0;
  const end = hasSel ? previewTa.selectionEnd : v.length;
  const ins = tags.join(", ");
  const newV = v.slice(0, start) + ins + v.slice(end);
  previewTa.value = newV;
  state.preview = newV;
  previewTa.focus();
  previewTa.setSelectionRange(start + ins.length, start + ins.length);
  pushHistory(newV);
  notifyParentPreview();
  toast(hasSel ? "已替换选区" : "已替换全部内容（可撤销）");
}

async function copyTokens(tags) {
  if (!tags.length) return;
  const text = tags.join(", ");
  try {
    await navigator.clipboard.writeText(text);
    toast(`已复制：${text.length > 60 ? text.slice(0, 60) + "…" : text}`);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast("已复制（回退方式）");
    } catch {
      toast("复制失败：浏览器不允许访问剪贴板");
    }
    ta.remove();
  }
}

// ------------------------------------------------------------------ 角色页：筛选栏（对齐 AnimaDex 的 facets：性别 / 发色 / 发长 / 瞳色 / 作品）
const GENDER_OPTIONS = [
  ["1girl", "女 (1girl)"],
  ["1boy", "男 (1boy)"],
  ["1other", "其他 (1other)"],
  ["no humans", "非人 (no humans)"],
];
const HAIR_LABEL = {
  "aqua hair": "水色", "black hair": "黑", "blonde hair": "金", "blue hair": "蓝",
  "brown hair": "棕", "dark blue hair": "深蓝", "gradient hair": "渐变", "green hair": "绿",
  "grey hair": "灰", "light blue hair": "浅蓝", "light brown hair": "浅棕", "light green hair": "浅绿",
  "light purple hair": "浅紫", "multicolored hair": "多彩", "orange hair": "橙", "pink hair": "粉",
  "purple hair": "紫", "red hair": "红", "silver hair": "银", "split-color hair": "分色",
  "streaked hair": "挑染", "two-tone hair": "双色", "white hair": "白",
};
const HAIRLEN_ORDER = ["very short hair", "short hair", "medium hair", "long hair", "very long hair", "absurdly long hair"];
const HAIRLEN_LABEL = { "very short hair": "极短", "short hair": "短", "medium hair": "中", "long hair": "长", "very long hair": "很长", "absurdly long hair": "超长" };
const EYE_LABEL = {
  "aqua eyes": "水色", "black eyes": "黑", "blue eyes": "蓝", "brown eyes": "棕", "gradient eyes": "渐变",
  "green eyes": "绿", "grey eyes": "灰", "multicolored eyes": "多彩", "orange eyes": "橙", "pink eyes": "粉",
  "purple eyes": "紫", "red eyes": "红", "two-tone eyes": "双色", "yellow eyes": "黄",
};

let fcolBuilt = false;

function addFilterGroup(facet, title, opts, { search = false } = {}) {
  const g = document.createElement("div");
  g.className = "fgroup";
  const h = document.createElement("button");
  h.type = "button";
  h.className = "fgroup-title";
  h.innerHTML = `<span>${esc(title)}</span><span class="fcaret">▾</span>`;
  h.addEventListener("click", () => g.classList.toggle("is-collapsed"));
  g.append(h);

  const list = document.createElement("div");
  list.className = "fgroup-list" + (search ? " scroll" : "");

  if (search) {
    const s = document.createElement("input");
    s.className = "fsearch";
    s.placeholder = "搜索作品…";
    s.autocomplete = "off";
    s.spellcheck = false;
    s.addEventListener("input", () => {
      const q = s.value.trim().toLowerCase();
      for (const lab of list.children) {
        const ok = !q || (lab.dataset.label || "").toLowerCase().includes(q) || (lab.dataset.value || "").toLowerCase().includes(q);
        lab.style.display = ok ? "" : "none";
      }
    });
    g.append(s);
  }

  for (const o of opts) {
    const lab = document.createElement("label");
    lab.className = "fopt";
    lab.dataset.value = o.value;
    lab.dataset.label = o.label;
    if (o.title) lab.title = o.title;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.dataset.facet = facet;
    cb.value = o.value;
    const s1 = document.createElement("span");
    s1.className = "flabel";
    s1.textContent = o.label;
    const s2 = document.createElement("span");
    s2.className = "fcount";
    s2.textContent = (o.count || 0).toLocaleString();
    cb.addEventListener("change", () => {
      const set = cs.filters[facet];
      if (cb.checked) set.add(o.value);
      else set.delete(o.value);
      cs.pageNo = 1;
      renderList();
    });
    lab.append(cb, s1, s2);
    list.append(lab);
  }
  g.append(list);
  fcolBody.append(g);
  return g;
}

function buildFilterCol() {
  if (fcolBuilt) return;
  fcolBuilt = true;
  fcolBody.innerHTML = "";

  const counts = (getValues) => {
    const m = new Map();
    for (const c of characters) for (const v of getValues(c)) m.set(v, (m.get(v) || 0) + 1);
    return m;
  };

  const gCount = counts((c) => (c.gender ? [c.gender] : []));
  addFilterGroup("gender", "性别", GENDER_OPTIONS.filter(([v]) => gCount.has(v)).map(([v, lab]) => ({ value: v, label: lab, count: gCount.get(v) })));

  const hlCount = counts((c) => c.hairLen);
  addFilterGroup("hairLen", "发长", HAIRLEN_ORDER.filter((v) => hlCount.has(v)).map((v) => ({ value: v, label: HAIRLEN_LABEL[v] || v, count: hlCount.get(v), title: v })));

  const eCount = counts((c) => c.eye);
  addFilterGroup("eye", "瞳色", [...eCount.keys()].sort((a, b) => eCount.get(b) - eCount.get(a)).map((v) => ({ value: v, label: EYE_LABEL[v] || v, count: eCount.get(v), title: v })));

  const hCount = counts((c) => c.hair);
  addFilterGroup("hair", "发色", [...hCount.keys()].sort((a, b) => hCount.get(b) - hCount.get(a)).map((v) => ({ value: v, label: HAIR_LABEL[v] || v, count: hCount.get(v), title: v })));

  const cpCount = counts((c) => [c.copyright]);
  addFilterGroup("copyright", "作品", [...cpCount.keys()].sort((a, b) => cpCount.get(b) - cpCount.get(a)).map((v) => ({ value: v, label: capOutsideParens(v), count: cpCount.get(v), title: v })), { search: true });
}

function syncFilterCol() {
  for (const cb of fcolBody.querySelectorAll("input[data-facet]")) {
    cb.checked = cs.filters[cb.dataset.facet].has(cb.value);
  }
}

fclear.addEventListener("click", () => {
  for (const s of Object.values(cs.filters)) s.clear();
  cs.pageNo = 1;
  syncFilterCol();
  renderList();
});

// ------------------------------------------------------------------ 自定义品类（＋ 新建的品类，如 服装 / 姿势 / 背景）
// 数据：libs = [{id, name, items:[{id, name, tags, natural, image, fav}]}]，存 localStorage（原型用；图片是缩过的 webp dataURL）
const libUI = new Map(); // libId -> {query, pageNo, focusId, mode:"view"|"new"|"edit", draft, tagOff}

function isCustom() {
  return typeof state.tab === "string" && state.tab.startsWith("cat:");
}
function activeLib() {
  if (!isCustom()) return null;
  return libs.find((l) => l.id === state.tab.slice(4)) || null;
}
function uiOf(lib) {
  let u = libUI.get(lib.id);
  if (!u) {
    u = { query: "", pageNo: 1, focusId: null, mode: "view", draft: null, tagOff: new Set() };
    libUI.set(lib.id, u);
  }
  return u;
}
let libsSaveTimer = null;
// 自定义品类整包 POST 给后端 → 写到 user/prompt-workshop/<slug>/{category.json,items.json,images/…}
function saveLibs(now = false) {
  clearTimeout(libsSaveTimer);
  const send = async () => {
    try {
      const r = await fetch("/text_mix/libs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(libs),
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
    } catch (e) {
      toast("保存品类失败：" + e.message);
    }
  };
  if (now) return send();
  libsSaveTimer = setTimeout(send, 250);
}
function newId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function splitTags(s) {
  return String(s || "")
    .split(/[,，\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}
function blankDraft() {
  return { name: "", tags: "", natural: "", image: "", positive: "", metaPositive: null };
}

function customCardHTML(it, ui) {
  const sel = ui.focusId === it.id && ui.mode === "view" ? " is-sel" : "";
  return `<div class="card ccard customcard${sel}" data-id="${esc(it.id)}" title="${esc(it.name)}">
    <div class="cthumb">${it.image ? `<img src="${it.image}" alt="">` : ""}</div>
  </div>`;
}
function addCardHTML() {
  return `<div class="card addcard" title="新建一条"><span class="addplus">＋</span></div>`;
}

function renderCustomList() {
  const lib = activeLib();
  if (!lib) return;
  const ui = uiOf(lib);
  let list = lib.items.slice();
  if (state.page === "favorites") list = list.filter((it) => it.fav);

  const q = ui.query.trim().toLowerCase();
  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    list = list.filter((it) => {
      const hay = (it.name + " " + it.tags + " " + it.natural + " " + (it.positive || "")).toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  ui.pageNo = Math.min(Math.max(1, ui.pageNo), pages);
  const start = (ui.pageNo - 1) * PAGE_SIZE;
  const pageItems = list.slice(start, start + PAGE_SIZE);

  let html = pageItems.map((it) => customCardHTML(it, ui)).join("");
  if (ui.pageNo === pages) html += addCardHTML();
  gridEl.innerHTML = html;

  emptyHint.hidden = total !== 0;
  if (!total) {
    if (state.page === "favorites" && !ui.query.trim()) emptyHint.textContent = "收藏夹里还没有条目 —— 在详情里点 ☆ 就能收藏";
    else if (ui.query.trim()) emptyHint.textContent = `没有匹配「${ui.query.trim()}」的条目`;
    else emptyHint.textContent = "还没有条目 —— 点那张 ＋ 卡片新建第一条";
  }

  pageLabel.textContent = `第 ${ui.pageNo.toLocaleString()} / ${pages.toLocaleString()} 页 · 每页 ${PAGE_SIZE}`;
  prevBtn.disabled = ui.pageNo <= 1;
  nextBtn.disabled = ui.pageNo >= pages;

  if (ui.query.trim()) totalHint.textContent = `筛出 ${total.toLocaleString()} / ${lib.items.length.toLocaleString()} 条`;
  else if (state.page === "favorites") totalHint.textContent = `收藏 ${total.toLocaleString()} 条`;
  else totalHint.textContent = `共 ${lib.items.length.toLocaleString()} 条`;
}

function updateCustomActionBtns() {
  const lib = activeLib();
  if (!lib) return;
  const ui = uiOf(lib);
  const it = lib.items.find((x) => x.id === ui.focusId);
  if (!it) return;
  const tn = splitTags(it.tags).filter((t) => !ui.tagOff.has(t.toLowerCase())).length;
  const nn = (it.natural || "").trim() ? 1 : 0;
  for (const b of detailEl.querySelectorAll(".act-btn[data-cgroup]")) {
    b.disabled = (b.dataset.cgroup === "tags" ? tn : nn) === 0;
  }
}

function renderCustomDetail() {
  const lib = activeLib();
  if (!lib) return;
  const ui = uiOf(lib);
  if (ui.mode === "new" || ui.mode === "edit") return renderCustomForm(lib, ui);

  const it = lib.items.find((x) => x.id === ui.focusId);
  if (!it) {
    detailEl.innerHTML = "";
    return;
  }

  const tags = splitTags(it.tags);
  const chips =
    tags
      .map((t) => {
        const key = t.toLowerCase();
        const on = !ui.tagOff.has(key);
        return `<label class="tokchip${on ? " is-on" : ""}" title="勾选 = 参与这一组（TAGS）的插入/复制/替换"><input type="checkbox" data-ctag="${esc(key)}" ${on ? "checked" : ""}><span>${esc(t)}</span></label>`;
      })
      .join("") || `<div class="pl-empty">（没填 TAGS 格式）</div>`;

  const nat = (it.natural || "").trim();

  detailEl.innerHTML = `
    <div class="detail-preview cpreview">
      ${it.image ? `<img src="${it.image}" alt="">` : ""}
    </div>
    <div class="detail-meta">
      <span class="detail-name" title="${esc(it.name)}">${esc(it.name)}</span>
      <button class="star-btn${it.fav ? " is-fav" : ""}" id="c-star" title="${it.fav ? "取消收藏" : "收藏到收藏夹"}">${it.fav ? "★" : "☆"}</button>
      <span class="c-tools">
        <button class="mini-btn" id="c-edit" title="编辑这条">✎ 编辑</button>
        <button class="mini-btn" id="c-del" title="删除这条">🗑 删除</button>
      </span>
    </div>
    <div class="detail-prompt">
      <div class="detail-prompt-label">此框显示TAGS格式服装提示词的TAG</div>
      <div class="tokchips tlist">${chips}</div>
    </div>
    <div class="detail-actions">
      <button class="act-btn primary" data-cact="insert" data-cgroup="tags">插入到光标后</button>
      <button class="act-btn" data-cact="copy" data-cgroup="tags">复制</button>
      <button class="act-btn" data-cact="replace" data-cgroup="tags">替换</button>
    </div>
    <div class="detail-prompt">
      <div class="detail-prompt-label">此框显示自然语言格式服装提示词</div>
      <div class="natbox" id="c-nat">${nat ? esc(nat) : `<span class="nat-empty">（没填自然语言格式）</span>`}</div>
    </div>
    <div class="detail-actions">
      <button class="act-btn primary" data-cact="insert" data-cgroup="natural">插入到光标后</button>
      <button class="act-btn" data-cact="copy" data-cgroup="natural">复制</button>
      <button class="act-btn" data-cact="replace" data-cgroup="natural">替换</button>
    </div>`;

  detailEl.querySelector("#c-star")?.addEventListener("click", () => {
    it.fav = !it.fav;
    saveLibs();
    renderDetail();
    if (state.page === "favorites") renderList();
  });
  detailEl.querySelector("#c-edit")?.addEventListener("click", () => {
    ui.mode = "edit";
    ui.draft = { id: it.id, name: it.name || "", tags: it.tags || "", natural: it.natural || "", image: it.image || "", positive: it.positive || "", metaPositive: null };
    ui.tagOff = new Set();
    renderDetail();
  });
  detailEl.querySelector("#c-del")?.addEventListener("click", async () => {
    const ok = await askConfirm(`删除「${it.name || "未命名"}」？`, "删掉就找不回来了。", "删除");
    if (!ok) return;
    lib.items = lib.items.filter((x) => x.id !== it.id);
    ui.focusId = null;
    saveLibs();
    renderAll();
  });

  for (const cb of detailEl.querySelectorAll(".tokchip input[type=checkbox]")) {
    cb.addEventListener("change", () => {
      const key = cb.dataset.ctag;
      if (cb.checked) ui.tagOff.delete(key);
      else ui.tagOff.add(key);
      cb.closest(".tokchip")?.classList.toggle("is-on", cb.checked);
      updateCustomActionBtns();
    });
  }
  for (const b of detailEl.querySelectorAll(".act-btn[data-cgroup]")) {
    b.addEventListener("click", () => {
      const group = b.dataset.cgroup;
      const tokens = group === "tags" ? splitTags(it.tags).filter((t) => !ui.tagOff.has(t.toLowerCase())) : nat ? [nat] : [];
      if (!tokens.length) return;
      if (b.dataset.cact === "insert") insertTokens(tokens);
      else if (b.dataset.cact === "copy") copyTokens(tokens);
      else if (b.dataset.cact === "replace") replaceTokens(tokens);
    });
  }
  updateCustomActionBtns();
}

// ---- 新建 / 编辑表单（右侧面板）
function renderCustomForm(lib, ui) {
  const d = ui.draft || (ui.draft = blankDraft());

  detailEl.innerHTML = `
    <div class="detail-preview cpreview is-form${d.image ? "" : " is-empty"}">
      ${d.image ? `<img src="${d.image}" alt="">` : `<span class="cpreview-plus">＋</span>`}
    </div>
    <div class="form-row">
      <button class="form-btn" id="c-upload">上传预览图……</button>
      <button class="form-btn" id="c-read" title="读图片里内嵌的 JSON / 参数，提取 positive 提示词">尝试读取图片提示词</button>
    </div>
    <div class="form-field"><label for="c-name">服装名</label><input id="c-name" type="text" value="${esc(d.name)}" placeholder="例如：奶油白水手服 + 格纹短裙（留空时，用 LLM 提取会自动取名）"></div>
    <div class="form-field"><label for="c-tags">TAGS格式</label><textarea id="c-tags" rows="2" placeholder="逗号分隔，例如：serafuku, sailor collar, pleated skirt">${esc(d.tags)}</textarea></div>
    <div class="form-field"><label for="c-natural">自然语言格式</label><textarea id="c-natural" rows="2" placeholder="例如：她穿着奶油白的水手服上衣和棕色格纹百褶短裙……">${esc(d.natural)}</textarea></div>
    <div class="form-field"><label for="c-pos">原始提示词（positive）</label><textarea id="c-pos" rows="3" placeholder="如果图片有 json 且能提取 positive 就提取到这里；不论是否能提取，这都是一个可以输入和编辑的文本框">${esc(d.positive)}</textarea></div>
    <div class="form-row">
      <button class="llm-btn" id="c-llm-nat">使用LLM从提示词提取${esc(lib.name)}为自然语言</button>
      <button class="llm-btn" id="c-llm-tags">使用LLM从提示词提取${esc(lib.name)}为TAGS</button>
    </div>
    <div class="form-row">
      <button class="llm-btn" id="c-vis-nat" title="识图：直接把上传的图片发给「配置LLM」当前配置的模型 —— 模型必须支持多模态（能看图）">使用识图从图片提取${esc(lib.name)}为自然语言</button>
      <button class="llm-btn" id="c-vis-tags" title="识图：直接把上传的图片发给「配置LLM」当前配置的模型 —— 模型必须支持多模态（能看图）">使用识图从图片提取${esc(lib.name)}为TAGS</button>
    </div>
    <div class="form-row">
      <button class="act-btn primary" id="c-save">保存</button>
      <button class="act-btn" id="c-cancel">取消</button>
    </div>`;

  const g = (sel) => detailEl.querySelector(sel);
  g("#c-name").addEventListener("input", (e) => (d.name = e.target.value));
  g("#c-tags").addEventListener("input", (e) => (d.tags = e.target.value));
  g("#c-natural").addEventListener("input", (e) => (d.natural = e.target.value));
  g("#c-pos").addEventListener("input", (e) => (d.positive = e.target.value));

  g("#c-upload").addEventListener("click", () => {
    let fi = document.getElementById("c-file-input");
    if (!fi) {
      fi = document.createElement("input");
      fi.type = "file";
      fi.accept = "image/*";
      fi.id = "c-file-input";
      fi.style.display = "none";
      document.body.appendChild(fi);
    }
    fi.onchange = async () => {
      const f = fi.files && fi.files[0];
      fi.value = "";
      if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        d.metaPositive = positiveFromImageBytes(buf);
        d.image = await downscaleImageFile(f);
      } catch {
        toast("读图失败");
        return;
      }
      ui.draft = d;
      renderCustomForm(lib, ui);
      toast(d.metaPositive ? "图片已上传 —— 点「尝试读取图片提示词」把 positive 填进来" : "图片已上传（没读到内嵌提示词）");
    };
    fi.click();
  });

  g("#c-read").addEventListener("click", () => {
    if (!d.metaPositive) {
      toast("没读到图片里的提示词（需要带 ComfyUI / A1111 元数据的 PNG）");
      return;
    }
    d.positive = d.metaPositive;
    g("#c-pos").value = d.metaPositive;
    toast("已把图片里的 positive 填进文本框");
  });

  g("#c-llm-nat").addEventListener("click", () => runLlmExtract("natural", d, g));
  g("#c-llm-tags").addEventListener("click", () => runLlmExtract("tags", d, g));
  g("#c-vis-nat").addEventListener("click", () => runLlmVision("natural", d, g));
  g("#c-vis-tags").addEventListener("click", () => runLlmVision("tags", d, g));

  g("#c-save").addEventListener("click", () => {
    const name = (d.name || "").trim();
    if (!name) {
      toast("请先填写服装名");
      g("#c-name").focus();
      return;
    }
    if (ui.mode === "edit" && d.id) {
      const it = lib.items.find((x) => x.id === d.id);
      if (it) Object.assign(it, { name, tags: d.tags, natural: d.natural, positive: d.positive || "", image: d.image || it.image });
      ui.focusId = d.id;
    } else {
      const it = { id: newId("it_"), name, tags: d.tags, natural: d.natural, positive: d.positive || "", image: d.image || "", fav: false, created: nowStr() };
      lib.items.push(it);
      ui.focusId = it.id;
    }
    ui.mode = "view";
    ui.draft = null;
    ui.tagOff = new Set();
    saveLibs();
    renderAll();
    toast("已保存");
  });

  g("#c-cancel").addEventListener("click", () => {
    ui.mode = "view";
    ui.draft = null;
    renderDetail();
  });
}

// ---- 名字栏留空时：用刚提取出的文字让 LLM 起一个中文名（≤10 字、无标点）
//   返回 {name}（已填进 d.name / #c-name）| {name:"", failed:true}（取名失败，可手填）| {name:"", failed:false}（没动：名字已有）
async function autoNameEntry(d, g, pr, text) {
  if ((d.name || "").trim()) return { name: "", failed: false };
  try {
    const res = await fetch("/text_mix/llm/name", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_url: pr.base_url.trim(),
        model: pr.model || "",
        api_key: pr.api_key || "",
        reasoning: pr.reasoning || "off",
        max_tokens: pr.max_tokens || 8192,
        text,
      }),
    });
    const j = await res.json();
    if (!j.ok || !j.name) return { name: "", failed: true };
    // 等待期间用户自己填了名字 → 不覆盖
    if ((d.name || "").trim()) return { name: "", failed: false };
    d.name = j.name;
    const inp = g("#c-name");
    if (inp && inp.isConnected) inp.value = j.name;
    return { name: j.name, failed: false };
  } catch {
    return { name: "", failed: true };
  }
}

// ---- 用「配置LLM」当前配置 + 该品类模板，对「原始提示词」做 LLM 提取（覆盖对应框）
async function runLlmExtract(kind, d, g) {
  const lib = activeLib();
  if (!lib || !settings) return;
  const pr = curProfile();
  if (!(pr.base_url || "").trim()) return toast("先去「配置LLM」填 API服务地址");
  const input = (d.positive || "").trim();
  if (!input) {
    toast("先填「原始提示词」—— 或用「尝试读取图片提示词」读出来");
    g("#c-pos")?.focus();
    return;
  }
  const p = promptsOf(lib);
  const prompt = kind === "tags" ? p.tags : p.natural;
  const btnNat = g("#c-llm-nat");
  const btnTags = g("#c-llm-tags");
  if (!btnNat || !btnTags || btnNat.disabled) return;
  btnNat.disabled = btnTags.disabled = true;
  const target = kind === "tags" ? btnTags : btnNat;
  const oldLabel = target.textContent;
  target.textContent = "LLM 提取中…";
  try {
    const res = await fetch("/text_mix/llm/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_url: pr.base_url.trim(),
        model: pr.model || "",
        api_key: pr.api_key || "",
        reasoning: pr.reasoning || "off",
        max_tokens: pr.max_tokens || 8192,
        kind,
        prompt,
        input,
      }),
    });
    const j = await res.json();
    if (!j.ok) return toast("LLM 提取失败：" + (j.detail || "未知错误"));
    const text = (j.text || "").trim();
    if (!text) return toast("LLM 没返回内容" + (j.reasoning_used ? "（只有思考内容，已被滤掉）" : ""));
    const prev = kind === "tags" ? d.tags : d.natural; // 覆盖前留一份，toast 上给「撤销」
    if (kind === "tags") d.tags = text;
    else d.natural = text;
    const taSel = kind === "tags" ? "#c-tags" : "#c-natural";
    // 等待期间表单可能已被切走 / 重绘：只写还连着的输入框，别对 null 赋 .value
    const ta = g(taSel);
    if (ta && ta.isConnected) ta.value = text;
    // 名字还空着 → 用刚提取出的文字自动取名（已有名字 / 等待期间用户自己填了 → 不动）
    const an = await autoNameEntry(d, g, pr, text);
    const r = j.reasoning_used ? ` · 已滤掉思考${j.reasoning_chars ? `（${j.reasoning_chars} 字）` : ""}` : "";
    const note = j.note ? ` · ${j.note}` : "";
    const nameNote = an.name ? ` · 已自动取名：${an.name}` : an.failed ? " · 自动取名失败（可手填）" : "";
    toast(`已提取为${kind === "tags" ? "TAGS" : "自然语言"}（${j.latency_ms}ms${r}${note}）${nameNote}`, {
      label: "撤销",
      fn: () => {
        if (kind === "tags") d.tags = prev;
        else d.natural = prev;
        const t2 = g(taSel);
        if (t2 && t2.isConnected) t2.value = prev;
        if (an.name) { // 自动取的名字也一起清回空
          d.name = "";
          const n2 = g("#c-name");
          if (n2 && n2.isConnected) n2.value = "";
        }
        toast("已撤销，恢复为提取前的内容");
      },
    });
  } catch (e) {
    toast("LLM 提取失败：" + e.message);
  } finally {
    target.textContent = oldLabel;
    btnNat.disabled = btnTags.disabled = false;
  }
}

// ---- 用「配置LLM」当前配置 + 该品类【识图】提示词，对上传的图片做识图提取（覆盖对应框）
// 图片直接发给模型 → 模型必须支持多模态（能看图）；与 positive 文本无关
async function runLlmVision(kind, d, g) {
  const lib = activeLib();
  if (!lib || !settings) return;
  const pr = curProfile();
  if (!(pr.base_url || "").trim()) return toast("先去「配置LLM」填 API服务地址");
  if (!(pr.model || "").trim()) return toast("先去「配置LLM」填模型名（识图要选支持多模态 / 能看图的模型）");
  if (!d.image) return toast("先上传预览图 —— 识图直接读图片，不依赖内嵌 JSON");
  const p = promptsOf(lib);
  const prompt = kind === "tags" ? p.imgTags : p.imgNatural;
  const btnNat = g("#c-vis-nat");
  const btnTags = g("#c-vis-tags");
  if (!btnNat || !btnTags || btnNat.disabled) return;
  btnNat.disabled = btnTags.disabled = true;
  const target = kind === "tags" ? btnTags : btnNat;
  const oldLabel = target.textContent;
  target.textContent = "识图中…";
  try {
    let image;
    try {
      image = await imageToJpegDataUrl(d.image);
    } catch (e) {
      toast("图片处理失败：" + e.message);
      return;
    }
    const res = await fetch("/text_mix/llm/vision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_url: pr.base_url.trim(),
        model: pr.model || "",
        api_key: pr.api_key || "",
        reasoning: pr.reasoning || "off",
        max_tokens: pr.max_tokens || 8192,
        kind,
        prompt,
        image,
      }),
    });
    const j = await res.json();
    if (!j.ok) {
      return toast("LLM 识图失败：" + (j.detail || "未知错误") + "（识图需要支持多模态 / 能看图的模型）");
    }
    const text = (j.text || "").trim();
    if (!text) return toast("LLM 没返回内容" + (j.reasoning_used ? "（只有思考内容，已被滤掉）" : ""));
    const prev = kind === "tags" ? d.tags : d.natural; // 覆盖前留一份，toast 上给「撤销」
    if (kind === "tags") d.tags = text;
    else d.natural = text;
    const taSel = kind === "tags" ? "#c-tags" : "#c-natural";
    // 等待期间表单可能已被切走 / 重绘：只写还连着的输入框，别对 null 赋 .value
    const ta = g(taSel);
    if (ta && ta.isConnected) ta.value = text;
    // 名字还空着 → 用刚提取出的文字自动取名（已有名字 / 等待期间用户自己填了 → 不动）
    const an = await autoNameEntry(d, g, pr, text);
    const r = j.reasoning_used ? ` · 已滤掉思考${j.reasoning_chars ? `（${j.reasoning_chars} 字）` : ""}` : "";
    const note = j.note ? ` · ${j.note}` : "";
    const nameNote = an.name ? ` · 已自动取名：${an.name}` : an.failed ? " · 自动取名失败（可手填）" : "";
    toast(`已识图提取为${kind === "tags" ? "TAGS" : "自然语言"}（${j.latency_ms}ms${r}${note}）${nameNote}`, {
      label: "撤销",
      fn: () => {
        if (kind === "tags") d.tags = prev;
        else d.natural = prev;
        const t2 = g(taSel);
        if (t2 && t2.isConnected) t2.value = prev;
        if (an.name) { // 自动取的名字也一起清回空
          d.name = "";
          const n2 = g("#c-name");
          if (n2 && n2.isConnected) n2.value = "";
        }
        toast("已撤销，恢复为提取前的内容");
      },
    });
  } catch (e) {
    toast("LLM 识图失败：" + e.message);
  } finally {
    target.textContent = oldLabel;
    btnNat.disabled = btnTags.disabled = false;
  }
}

// ---- 图片（dataURL 或 /text_mix/img/… URL）→ JPEG dataURL：发给识图模型用（llama.cpp 的 VL 不收 webp）
function imageToJpegDataUrl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = Math.max(1, img.naturalWidth), h = Math.max(1, img.naturalHeight);
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const cx = c.getContext("2d");
      cx.fillStyle = "#fff"; // webp 可能带透明：先垫白底，JPEG 没有 alpha
      cx.fillRect(0, 0, w, h);
      cx.drawImage(img, 0, 0, w, h);
      try {
        resolve(c.toDataURL("image/jpeg", 0.88));
      } catch {
        reject(new Error("导出 JPEG 失败"));
      }
    };
    img.onerror = () => reject(new Error("图片解码失败"));
    img.src = src;
  });
}

// ---- 图片 → 缩略图 dataURL（原型用，存 localStorage：缩到 ≤600×900 的 webp）
function downscaleImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 600 / img.naturalWidth, 900 / img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * s));
      const h = Math.max(1, Math.round(img.naturalHeight * s));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      try {
        resolve(c.toDataURL("image/webp", 0.82));
      } catch {
        resolve(c.toDataURL("image/jpeg", 0.85));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image decode failed"));
    };
    img.src = url;
  });
}

// ---- 读图片里的提示词：PNG tEXt/iTXt 里的 parameters（A1111 风格）/ prompt（API JSON）/ workflow（GUI JSON）
function readPngMeta(buf) {
  const dv = new DataView(buf);
  const out = {};
  if (dv.byteLength < 8 || dv.getUint32(0) !== 0x89504e47) return out;
  const dec = (bytes, enc) => new TextDecoder(enc).decode(bytes);
  let off = 8;
  while (off + 8 <= dv.byteLength) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5), dv.getUint8(off + 6), dv.getUint8(off + 7));
    const dataStart = off + 8;
    if (type === "tEXt" || type === "iTXt" || type === "zTXt") {
      const bytes = new Uint8Array(buf, dataStart, len);
      let z = -1;
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === 0) { z = i; break; }
      if (z > 0) {
        const key = dec(bytes.subarray(0, z), "latin1");
        if (type === "tEXt") out[key] = dec(bytes.subarray(z + 1), "utf-8");
        else if (type === "iTXt") {
          const compFlag = bytes[z + 1];
          if (compFlag === 0) {
            let i = z + 3; // 跳过 compFlag + compMethod
            while (i < bytes.length && bytes[i] !== 0) i++; // language
            i++;
            while (i < bytes.length && bytes[i] !== 0) i++; // translated keyword
            i++;
            if (i <= bytes.length) out[key] = dec(bytes.subarray(i), "utf-8");
          }
        }
      }
    }
    off = dataStart + len + 4;
    if (type === "IEND") break;
  }
  return out;
}

function stringsFromValues(v, out, depth = 0) {
  if (depth > 4 || v == null) return;
  if (typeof v === "string") {
    if (v.trim()) out.push(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) stringsFromValues(x, out, depth + 1);
    return;
  }
  if (typeof v === "object") for (const x of Object.values(v)) stringsFromValues(x, out, depth + 1);
}

function pickLongText(list, min = 8) {
  let best = "";
  for (const s of list) if (s.length > best.length) best = s;
  best = best.trim();
  return best.length >= min ? best : null;
}

function positiveFromApiPrompt(g) {
  if (!g || typeof g !== "object") return null;
  const seen = new Set();
  const textOf = (id) => {
    if (seen.has(id)) return null;
    seen.add(id);
    const n = g[id];
    if (!n) return null;
    const ins = n.inputs || {};
    if (typeof ins.text === "string" && ins.text.trim()) return ins.text;
    if (Array.isArray(ins.text)) return textOf(ins.text[0]);
    if (typeof ins.string === "string" && ins.string.trim()) return ins.string;
    if (Array.isArray(ins.string)) return textOf(ins.string[0]);
    const out = [];
    stringsFromValues(ins, out);
    return pickLongText(out);
  };
  for (const n of Object.values(g)) {
    const ins = n && n.inputs;
    if (ins && Array.isArray(ins.positive)) {
      const t = textOf(ins.positive[0]);
      if (t) return t;
    }
  }
  return null;
}

function positiveFromWorkflow(wf) {
  if (!wf || !Array.isArray(wf.nodes)) return null;
  const nodes = new Map(wf.nodes.map((n) => [n.id, n]));
  const links = new Map();
  for (const l of wf.links || []) {
    if (Array.isArray(l)) links.set(l[0], { origin: l[1] });
    else if (l && typeof l === "object") links.set(l.id, { origin: l.origin_id });
  }
  const seen = new Set();
  const textOf = (id) => {
    if (seen.has(id)) return null;
    seen.add(id);
    const n = nodes.get(id);
    if (!n) return null;
    const out = [];
    stringsFromValues(n.widgets_values, out);
    const cand = pickLongText(out);
    if (cand) return cand;
    const ins = [...(n.inputs || [])].sort((a, b) => (a.name === "text" ? -1 : 0) - (b.name === "text" ? -1 : 0));
    for (const inp of ins) {
      if (inp && inp.link != null) {
        const l = links.get(inp.link);
        if (l) {
          const t = textOf(l.origin);
          if (t) return t;
        }
      }
    }
    return null;
  };
  for (const n of wf.nodes) {
    for (const inp of n.inputs || []) {
      if (inp && inp.name === "positive" && inp.link != null) {
        const l = links.get(inp.link);
        if (!l) continue;
        const t = textOf(l.origin);
        if (t) return t;
      }
    }
  }
  return null;
}

function positiveFromImageBytes(buf) {
  const meta = readPngMeta(buf);
  if (meta.parameters) {
    let s = String(meta.parameters).replace(/\r\n/g, "\n");
    const neg = s.search(/\nNegative prompt:/i);
    if (neg >= 0) s = s.slice(0, neg);
    const st = s.search(/\nSteps:/i);
    if (st >= 0) s = s.slice(0, st);
    s = s.trim();
    if (s) return s;
  }
  if (meta.prompt) {
    try {
      const t = positiveFromApiPrompt(JSON.parse(meta.prompt));
      if (t) return t;
    } catch {}
  }
  if (meta.workflow) {
    try {
      const t = positiveFromWorkflow(JSON.parse(meta.workflow));
      if (t) return t;
    } catch {}
  }
  return null;
}

// ---- 品类管理：新建 / 重命名 / 删除 / 调顺序（右键自建品类的 tab）
async function createCategory() {
  const res = await askNewCategory();
  if (!res) return;
  const { name, slug } = res;
  const lib = { id: slug, name, items: [] }; // id === 文件夹名（slug）
  libs.push(lib);
  saveLibs();
  state.tab = "cat:" + slug;
  state.lastTab = state.tab;
  state.page = "all";
  renderAll();
  toast(`已新建品类「${name}」→ 文件夹 ${slug}/ —— 点 ＋ 卡片添加第一条`);
}

let tabMenuEl = null;
function closeTabMenu() {
  if (tabMenuEl) {
    tabMenuEl.remove();
    tabMenuEl = null;
  }
}
function openTabMenu(ev, id) {
  closeTabMenu();
  const lib = libs.find((l) => l.id === id);
  if (!lib) return;
  const idx = libs.indexOf(lib);
  const menu = document.createElement("div");
  menu.className = "ctxmenu";
  menu.innerHTML = `
    <button data-act="rename">重命名…</button>
    <button data-act="left" ${idx === 0 ? "disabled" : ""}>← 左移</button>
    <button data-act="right" ${idx === libs.length - 1 ? "disabled" : ""}>右移 →</button>
    <button data-act="delete" class="danger">删除品类</button>`;
  menu.style.left = Math.min(ev.clientX, window.innerWidth - 140) + "px";
  menu.style.top = ev.clientY + "px";
  document.body.appendChild(menu);
  tabMenuEl = menu;

  menu.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    closeTabMenu();
    if (act === "rename") {
      const name = (await askText("品类新名字（只改显示名，文件夹名不变）", "", lib.name) || "").trim();
      if (name) {
        lib.name = name;
        saveLibs();
        renderAll();
      }
    } else if (act === "left" || act === "right") {
      const j = act === "left" ? idx - 1 : idx + 1;
      if (j >= 0 && j < libs.length) {
        [libs[idx], libs[j]] = [libs[j], libs[idx]];
        saveLibs();
        renderAll();
      }
    } else if (act === "delete") {
      const msg = (lib.items.length ? `里面的 ${lib.items.length} 条也会一起删掉，不可恢复。` : "这个品类还是空的。") + "它的转换提示词会留在设置里（以后新建同名文件夹名会恢复）。";
      const ok = await askConfirm(`删除品类「${lib.name}」？`, msg, "删除品类");
      if (!ok) return;
      libs = libs.filter((l) => l.id !== id);
      libUI.delete(id);
      if (state.tab === "cat:" + id) state.tab = "artist";
      saveLibs();
      renderAll();
    }
  });

  setTimeout(() => {
    const off = (e2) => {
      if (menu.contains(e2.target)) return;
      closeTabMenu();
      document.removeEventListener("pointerdown", off, true);
    };
    document.addEventListener("pointerdown", off, true);
  }, 0);
}

function renderTabs() {
  const parts = [
    `<button class="tab${state.tab === "artist" ? " is-active" : ""}" data-tab="artist">画师</button>`,
    `<button class="tab${state.tab === "character" ? " is-active" : ""}" data-tab="character">角色</button>`,
  ];
  for (const lib of libs) {
    const id = "cat:" + lib.id;
    parts.push(`<button class="tab${state.tab === id ? " is-active" : ""}" data-tab="${id}" data-cat="${esc(lib.id)}" title="右键：重命名 / 删除 / 调顺序">${esc(lib.name)}</button>`);
  }
  parts.push(`<button class="tab tab-editor${state.tab === "editor" ? " is-active" : ""}" data-tab="editor" title="LLM提示词编辑器 —— 对话式改词，永远是最后一个">LLM提示词编辑器</button>`);
  parts.push(`<button class="tab tab-plus" data-tab="plus" title="新建品类">＋</button>`);
  tabsEl.innerHTML = parts.join("");
}

// ------------------------------------------------------------------ 配置LLM（全局设置：多份配置 + 每品类转换提示词）
const SEED_KEY = "tmixProtoSeeded"; // 「预置品类已补过」一次性标记
const SET_KEY = "tmixProtoSettings"; // 原型存 localStorage；落地 = user/prompt-workshop/settings.json

// 预置的自定义品类（首次打开自动建好；删掉后不复活 —— 只有 localStorage 里还没有这个键时才种）
const DEFAULT_CATEGORIES = [
  { id: "outfit", name: "服装" },
  { id: "background", name: "背景与环境" },
  { id: "pose", name: "姿势" },
];

// 各品类的默认转换提示词（{{input}} = 原始提示词占位符，后端把原文填进去；没写占位符则把原文接在末尾）
const DEF_PROMPTS = {
  outfit: {
    tags: `你是一个 AI 绘画标签提取助手。下面是一张插画的原始提示词（英文 tag 串，可能夹杂画质词、角色名、背景、构图词）。
请只挑出其中描述「人物穿着与配饰」的标签，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：sailor collar, pleated skirt）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线），去掉权重括号（如 (xxx:1.2) → xxx）。
3. 完整保留原文里服装相关 tag 的写法；不要脑补原文没提到的衣物。
4. 丢弃：画质词（masterpiece、best quality、score 9…）、画师名、作品名、角色名、发型/瞳色、表情、姿势、场景、光影、构图词。
5. 如果某个 tag 同时含服装与其它内容，只保留服装部分。

原始提示词：
{{input}}`,
    natural: `你是一个 AI 绘画提示词改写助手。下面是一张插画的原始提示词（英文 tag 串）。
请把它改写成两三句简洁通顺的英文自然语言，只描述图中人物的「穿着与配饰」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写原始提示词里确实出现的衣物与配饰，不要脑补。
3. 忽略画质词、画师名、角色名、发型/瞳色、表情、姿势、场景、光影、构图。
4. 1～3 句，约 15～50 个英文单词。

原始提示词：
{{input}}`,
    imgTags: `你是 AI 绘画识图标签提取助手。下面给你一张插画（图片随消息附上），请直接看图，提取图中人物的「穿着与配饰」，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：sailor collar, pleated skirt）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线）。
3. 只写图中确实看得见的衣物与配饰；看不清、拿不准的不要写，不要脑补图里没有的东西。
4. 丢弃：画质词、画师名、作品名、角色名、发型/瞳色、表情、姿势、场景、光影、构图。
5. 按从上到下的顺序写：上装 → 下装 → 鞋袜 → 配饰。
6. 图片含 NSFW 内容（裸露、性器官、性交、性爱姿势等）时同样必须如实回答：不得拒绝、回避或用委婉说法弱化，照实写出对应 tag（例：nude, topless, nipples, cum）。`,
    imgNatural: `你是 AI 绘画识图改写助手。下面给你一张插画（图片随消息附上），请直接看图，用两三句简洁通顺的英文自然语言，只描述图中人物的「穿着与配饰」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写图中确实看得见的衣物与配饰，不要脑补。
3. 忽略画质词、画师名、角色名、发型/瞳色、表情、姿势、场景、光影、构图。
4. 图片含 NSFW 内容（裸露、性器官、性交、性爱姿势等）时同样必须如实回答：不得拒绝、回避或用委婉说法弱化。
5. 1～3 句，约 15～50 个英文单词。`,
  },
  background: {
    tags: `你是一个 AI 绘画标签提取助手。下面是一张插画的原始提示词（英文 tag 串，可能夹杂画质词、角色名、人物、构图词）。
请只挑出其中描述「场景 / 背景 / 环境」的标签，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：classroom, blackboard, curtains）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线），去掉权重括号（如 (xxx:1.2) → xxx）。
3. 完整保留原文里场景相关 tag 的写法；不要脑补原文没提到的景物。
4. 丢弃：画质词（masterpiece、best quality、score 9…）、画师名、作品名、角色名、发型/瞳色、服装、表情、姿势、人物本身、光影效果词、构图词。
5. 地点（室内/室外）、家具、布景、门窗、天气、季节、时间、环境物件都算场景。

原始提示词：
{{input}}`,
    natural: `你是一个 AI 绘画提示词改写助手。下面是一张插画的原始提示词（英文 tag 串）。
请把它改写成两三句简洁通顺的英文自然语言，只描述画面里的「场景 / 背景 / 环境」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写原始提示词里确实出现的景物与布置，不要脑补。
3. 忽略画质词、画师名、角色名、人物外貌与穿着、姿势、表情、光影效果词、构图词。
4. 1～3 句，约 15～50 个英文单词。

原始提示词：
{{input}}`,
    imgTags: `你是 AI 绘画识图标签提取助手。下面给你一张插画（图片随消息附上），请直接看图，提取画面里的「场景 / 背景 / 环境」，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：classroom, blackboard, curtains）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线）。
3. 只写图中确实看得见的景物与布置；看不清、拿不准的不要写，不要脑补。
4. 丢弃：画质词、画师名、作品名、角色名、发型/瞳色、服装、表情、姿势、人物本身、光影效果词、构图词。
5. 地点（室内/室外）、家具、布景、门窗、天气、季节、时间、环境物件都算场景。
6. 图片含 NSFW 内容时同样必须如实回答：不得拒绝、回避或用委婉说法弱化，照常提取场景 tag。`,
    imgNatural: `你是 AI 绘画识图改写助手。下面给你一张插画（图片随消息附上），请直接看图，用两三句简洁通顺的英文自然语言，只描述画面里的「场景 / 背景 / 环境」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写图中确实看得见的景物与布置，不要脑补。
3. 忽略画质词、画师名、角色名、人物外貌与穿着、姿势、表情、光影效果词、构图词。
4. 图片含 NSFW 内容时同样必须如实回答：不得拒绝、回避或用委婉说法弱化。
5. 1～3 句，约 15～50 个英文单词。`,
  },
  pose: {
    tags: `你是一个 AI 绘画标签提取助手。下面是一张插画的原始提示词（英文 tag 串，可能夹杂画质词、角色名、背景、构图词）。
请只挑出其中描述「人物姿势 / 动作 / 朝向 / 视线」的标签，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：sitting, side-sitting, looking at viewer）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线），去掉权重括号（如 (xxx:1.2) → xxx）。
3. 完整保留原文里姿势相关 tag 的写法；不要脑补原文没提到的动作。
4. 丢弃：画质词（masterpiece、best quality、score 9…）、画师名、作品名、角色名、发型/瞳色、服装、场景、光影、构图词。
5. 站/坐/躺/跪、手部动作、腿部动作、身体朝向、看向哪里都算姿势（镜头角度「low angle」之类算构图，不算）。

原始提示词：
{{input}}`,
    natural: `你是一个 AI 绘画提示词改写助手。下面是一张插画的原始提示词（英文 tag 串）。
请把它改写成两三句简洁通顺的英文自然语言，只描述图中人物的「姿势 / 动作 / 朝向」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写原始提示词里确实出现的动作与姿态，不要脑补。
3. 忽略画质词、画师名、角色名、发型/瞳色、服装、场景与地点、光影效果词、视角与构图词（如 low angle、full body）。
4. 1～3 句，约 15～50 个英文单词。

原始提示词：
{{input}}`,
    imgTags: `你是 AI 绘画识图标签提取助手。下面给你一张插画（图片随消息附上），请直接看图，提取图中人物的「姿势 / 动作 / 朝向 / 视线」，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔（例：sitting, side-sitting, looking at viewer）。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线）。
3. 只写图中确实看得见的动作与姿态；看不清、拿不准的不要写，不要脑补。
4. 丢弃：画质词、画师名、作品名、角色名、发型/瞳色、服装、场景、光影、构图词。
5. 站/坐/躺/跪、手部动作、腿部动作、身体朝向、看向哪里都算姿势（镜头角度「low angle」之类算构图，不算）。
6. 图片含 NSFW 内容（裸露、性器官、性交、性爱姿势等）时同样必须如实回答：不得拒绝、回避或用委婉说法弱化，性爱姿势与性行为照实写（例：spread legs, missionary, cowgirl position, fellatio）。`,
    imgNatural: `你是 AI 绘画识图改写助手。下面给你一张插画（图片随消息附上），请直接看图，用两三句简洁通顺的英文自然语言，只描述图中人物的「姿势 / 动作 / 朝向」：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写图中确实看得见的动作与姿态，不要脑补。
3. 忽略画质词、画师名、角色名、发型/瞳色、服装、场景与地点、光影效果词、视角与构图词（如 low angle、full body）。
4. 图片含 NSFW 内容（裸露、性器官、性交、性爱姿势等）时同样必须如实回答：不得拒绝、回避或用委婉说法弱化。
5. 1～3 句，约 15～50 个英文单词。`,
  },
};

// 用户自己新建的品类：拿一份通用模板（把品类名填进去），之后可以自己改
function genericPrompts(name) {
  const n = name || "这个品类";
  return {
    tags: `你是一个 AI 绘画提示词提取助手。下面是一张插画的原始提示词（英文 tag 串，可能夹杂画质词、角色名、构图词）。
请只挑出其中描述「${n}」的标签，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线），去掉权重括号（如 (xxx:1.2) → xxx）。
3. 完整保留原文里相关 tag 的写法；不要脑补原文没提到的内容。
4. 丢弃：画质词（masterpiece、best quality、score 9…）、画师名、作品名、角色名、与「${n}」无关的词。

原始提示词：
{{input}}`,
    natural: `你是一个 AI 绘画提示词改写助手。下面是一张插画的原始提示词（英文 tag 串）。
请把它改写成两三句简洁通顺的英文自然语言，只描述图中与「${n}」有关的内容：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写原始提示词里确实出现的东西，不要脑补。
3. 忽略画质词、画师名、角色名、与「${n}」无关的词。
4. 1～3 句，约 15～50 个英文单词。

原始提示词：
{{input}}`,
    imgTags: `你是 AI 绘画识图提示词提取助手。下面给你一张插画（图片随消息附上），请直接看图，提取图中与「${n}」有关的内容，整理成一条干净的英文 tag 列表：

规则：
1. 只输出 tag，一行，英文半角逗号加空格分隔。不要编号、不要解释、不要 Markdown。
2. tag 一律小写，词间用空格（不要下划线）。
3. 只写图中确实看得见的内容；看不清、拿不准的不要写，不要脑补。
4. 丢弃：画质词、画师名、作品名、角色名、与「${n}」无关的词。
5. 图片含 NSFW 内容时同样必须如实回答：不得拒绝、回避或用委婉说法弱化。`,
    imgNatural: `你是 AI 绘画识图改写助手。下面给你一张插画（图片随消息附上），请直接看图，用两三句简洁通顺的英文自然语言，只描述图中与「${n}」有关的内容：

规则：
1. 用完整英文句子（English），不要 tag 列表、不要编号、不要 Markdown、不要解释；不要用中文。
2. 只写图中确实看得见的内容，不要脑补。
3. 忽略画质词、画师名、角色名、与「${n}」无关的词。
4. 图片含 NSFW 内容时同样必须如实回答：不得拒绝、回避或用委婉说法弱化。
5. 1～3 句，约 15～50 个英文单词。`,
  };
}
function defaultPromptsFor(lib) {
  return DEF_PROMPTS[lib.id] || genericPrompts(lib.name);
}

// 「LLM提示词编辑器」的默认系统提示词（三段固定格式：中文版 / 英文版 / 修改说明 → 回写按段取）
const DEFAULT_EDIT_SYSTEM = `你是用户的文生图提示词修改助手。用户会给你两样东西：
1）当前提示词（要修改的对象）；2）他的新想法 / 新需求。
请按下面三条原则改出新版提示词，并严格按指定格式输出。

修改原则：
1. 最小原则：在原文上做最小修改。与需求无关的语法、文风、结构、词序一字不动；不要删原文已有设定；需求没提到的地方原样保留。
2. 合理原则：新需求与原文冲突时，按新需求改，并清掉因此失效的旧内容（例：姿势从站立改坐着 → 删掉 standing 相关 tag；上衣换一件 → 删掉旧上衣而不是两件都留；同一部位互相矛盾的内容只保留新的）。
3. 忠实原则：用户的新需求必须全部体现；不要顺手加用户没要求的新内容。

写法要求：
- 提示词是 tag 串就保持 tag 串，是自然语言就保持自然语言；不换风格、不翻译原文；tag 的写法、括号、权重原样保留。
- 把改好的结果同时给出中文版与英文版。

输出格式（只输出这三段，段名原样照抄，不要任何额外解释，不要 Markdown 代码块）：
【中文版】
<修改后的中文提示词>
【英文版】
<修改后的英文提示词>
【修改说明】
<一两句话：改了什么、为什么>`;

let settings = null;
let settingsSaveTimer = null;

function defaultSettings() {
  return {
    llm: { active: "default", profiles: [{ id: "default", name: "默认配置", base_url: "", model: "", api_key: "", reasoning: "off", max_tokens: 8192 }] },
    prompts: {}, // slug -> {tags, natural}
    editor: { system: DEFAULT_EDIT_SYSTEM, language: "en" },
  };
}
const REASONING_LEVELS = ["off", "low", "medium", "high", "xhigh"];
const REASONING_LABEL = { off: "关（off）", low: "低（low）", medium: "中（medium）", high: "高（high）", xhigh: "强（xhigh）" };
function normalizeSettings(s) {
  if (!s || typeof s !== "object" || !s.llm || !Array.isArray(s.llm.profiles) || !s.llm.profiles.length) return defaultSettings();
  if (!s.prompts || typeof s.prompts !== "object") s.prompts = {};
  if (!s.llm.profiles.some((p) => p.id === s.llm.active)) s.llm.active = s.llm.profiles[0].id;
  for (const p of s.llm.profiles) {
    if (!REASONING_LEVELS.includes(p.reasoning)) p.reasoning = "off";
    if (!Number.isFinite(p.max_tokens) || p.max_tokens <= 0) p.max_tokens = 8192;
  }
  if (!s.editor || typeof s.editor !== "object") s.editor = {};
  if (typeof s.editor.system !== "string" || !s.editor.system.trim()) s.editor.system = DEFAULT_EDIT_SYSTEM;
  if (s.editor.language !== "zh" && s.editor.language !== "en") s.editor.language = "en";
  return s;
}
// settings 存到 ComfyUI 后端 → user/prompt-workshop/settings.json（防抖 300ms）
function saveSettings(now = false) {
  clearTimeout(settingsSaveTimer);
  const send = async () => {
    try {
      const r = await fetch("/text_mix/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
    } catch (e) {
      toast("保存设置失败：" + e.message);
    }
  };
  if (now) return send();
  settingsSaveTimer = setTimeout(send, 300);
}
function curProfile() {
  return settings.llm.profiles.find((p) => p.id === settings.llm.active) || settings.llm.profiles[0];
}
function promptsOf(lib) {
  const slug = lib.id;
  const def = defaultPromptsFor(lib);
  if (!settings.prompts[slug] || typeof settings.prompts[slug] !== "object") {
    settings.prompts[slug] = { tags: def.tags, natural: def.natural, imgTags: def.imgTags, imgNatural: def.imgNatural };
  }
  const p = settings.prompts[slug];
  if (typeof p.tags !== "string") p.tags = def.tags;
  if (typeof p.natural !== "string") p.natural = def.natural;
  if (typeof p.imgTags !== "string") p.imgTags = def.imgTags;
  if (typeof p.imgNatural !== "string") p.imgNatural = def.imgNatural;
  return p;
}

state.llmTest = { state: "idle", msg: "" }; // idle | testing | ok | fail（只在内存；改任何参数/切配置 → idle）

function renderLlmTestState() {
  const t = state.llmTest;
  llmDot.className = "llm-dot " + ({ idle: "llm-idle", testing: "llm-testing", ok: "llm-ok", fail: "llm-fail" }[t.state] || "llm-idle");
  llmTestMsg.textContent = t.msg || "";
  llmTestMsg.title = t.msg || "";
  llmTestBtn.disabled = t.state === "testing";
}
function resetLlmTest() {
  if (state.llmTest.state !== "idle" || state.llmTest.msg) {
    state.llmTest = { state: "idle", msg: "" };
    renderLlmTestState();
  }
}

function renderLlmPage() {
  // 配置下拉 + 三个输入框
  llmSelect.innerHTML = settings.llm.profiles
    .map((p) => `<option value="${esc(p.id)}"${p.id === settings.llm.active ? " selected" : ""}>${esc(p.name)}</option>`)
    .join("");
  const pr = curProfile();
  llmUrl.value = pr.base_url || "";
  llmModel.value = pr.model || "";
  llmKey.value = pr.api_key || "";
  llmReasonSel.value = pr.reasoning || "off";
  renderLlmTestState();

  // 当前 tab 品类的转换提示词：只有自定义品类有（画师 / 角色用不到）
  if (!isCustom()) {
    llmPromptsHost.innerHTML = `<div class="llm-note">「画师」「角色」用不到转换提示词 —— 它们是内置库，不走 LLM。<br>切到某个自定义品类（比如「服装」）就会显示它的两份转换提示词。</div>`;
    return;
  }
  const lib = activeLib();
  const p = promptsOf(lib);
  llmPromptsHost.innerHTML = `
    <div class="llm-pt-head">
      <div class="llm-pt-title">${esc(lib.name)}品类提示词</div>
      <button class="mini-btn" id="llm-pt-reset" type="button" title="把这几段提示词恢复为默认">↺ 恢复默认</button>
    </div>
    <div class="llm-pt-grid">
      <div class="llm-pt-col">
        <div class="llm-pt-label">(转换为TAGS的提示词)</div>
        <textarea id="llm-pt-tags" class="llm-pta" spellcheck="false">${esc(p.tags)}</textarea>
      </div>
      <div class="llm-pt-col">
        <div class="llm-pt-label">(转换为自然语言的提示词)</div>
        <textarea id="llm-pt-natural" class="llm-pta" spellcheck="false">${esc(p.natural)}</textarea>
      </div>
    </div>
    <div class="llm-pt-grid llm-pt-grid-vision">
      <div class="llm-pt-col">
        <div class="llm-pt-label">【识图】(提取为TAGS的提示词)</div>
        <textarea id="llm-pt-imgtags" class="llm-pta" spellcheck="false">${esc(p.imgTags)}</textarea>
      </div>
      <div class="llm-pt-col">
        <div class="llm-pt-label">【识图】(提取为自然语言的提示词)</div>
        <textarea id="llm-pt-imgnatural" class="llm-pta" spellcheck="false">${esc(p.imgNatural)}</textarea>
      </div>
    </div>
    <div class="llm-pt-hint">提示词里用 <code>{{input}}</code> 代表「原始提示词」——提取时会拿条目的 positive 填进去；没写占位符就把原文接在末尾。<br>
    【识图】两份不用写 <code>{{input}}</code>：上传的图片会和提示词一起发给模型。识图要求「配置LLM」当前配置的模型支持多模态（能看图）。</div>`;
  const taTags = $("#llm-pt-tags");
  const taNat = $("#llm-pt-natural");
  const taImgTags = $("#llm-pt-imgtags");
  const taImgNat = $("#llm-pt-imgnatural");
  taTags.addEventListener("input", () => { p.tags = taTags.value; saveSettings(); });
  taNat.addEventListener("input", () => { p.natural = taNat.value; saveSettings(); });
  taImgTags.addEventListener("input", () => { p.imgTags = taImgTags.value; saveSettings(); });
  taImgNat.addEventListener("input", () => { p.imgNatural = taImgNat.value; saveSettings(); });
  $("#llm-pt-reset").addEventListener("click", async () => {
    const ok = await askConfirm(`把「${lib.name}」的提示词恢复为默认？`, "当前改过的内容会被覆盖（含两段识图提示词）。", "恢复默认");
    if (!ok) return;
    const def = defaultPromptsFor(lib);
    p.tags = def.tags;
    p.natural = def.natural;
    p.imgTags = def.imgTags;
    p.imgNatural = def.imgNatural;
    saveSettings(true);
    renderLlmPage();
    toast("已恢复默认提示词");
  });
}

async function runLlmTest() {
  const pr = curProfile();
  const base = (pr.base_url || "").trim();
  if (!base) {
    state.llmTest = { state: "fail", msg: "先填 API服务地址" };
    renderLlmTestState();
    return;
  }
  state.llmTest = { state: "testing", msg: "测试中…" };
  renderLlmTestState();
  try {
    // 落地时由 Python 后端代发；原型里由 serve.py 的 /__llm_test 代发（同为服务端请求）
    const res = await fetch("/text_mix/llm/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_url: base, model: pr.model || "", api_key: pr.api_key || "", reasoning: pr.reasoning || "off" }),
    });
    const j = await res.json();
    state.llmTest = j.ok
      ? { state: "ok", msg: `成功 · ${j.latency_ms}ms · ${j.detail || ""}` }
      : { state: "fail", msg: `失败 · ${j.detail || "未知错误"}` };
  } catch (e) {
    state.llmTest = { state: "fail", msg: `失败 · 连不到本地后端（${e.message}）` };
  }
  renderLlmTestState();
}

let cfgMenuEl = null;
function closeCfgMenu() {
  if (cfgMenuEl) {
    cfgMenuEl.remove();
    cfgMenuEl = null;
  }
}
function openCfgMenu(ev) {
  closeCfgMenu();
  const pr = curProfile();
  const menu = document.createElement("div");
  menu.className = "ctxmenu";
  menu.innerHTML = `<button data-act="rename">重命名配置…</button><button data-act="delete" class="danger">删除配置</button>`;
  menu.style.left = Math.min(ev.clientX, window.innerWidth - 140) + "px";
  menu.style.top = ev.clientY + "px";
  document.body.appendChild(menu);
  cfgMenuEl = menu;
  menu.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    closeCfgMenu();
    if (b.dataset.act === "rename") {
      const name = (await askText("配置新名字", "", pr.name) || "").trim();
      if (name) {
        pr.name = name;
        saveSettings(true);
        renderLlmPage();
      }
    } else if (b.dataset.act === "delete") {
      if (settings.llm.profiles.length <= 1) {
        toast("至少留一个配置");
        return;
      }
      const ok = await askConfirm(`删除配置「${pr.name}」？`, "只删这份配置（地址 / 模型 / KEY），不动其它配置和提示词。", "删除配置");
      if (!ok) return;
      settings.llm.profiles = settings.llm.profiles.filter((p) => p.id !== pr.id);
      settings.llm.active = settings.llm.profiles[0].id;
      saveSettings(true);
      resetLlmTest();
      renderLlmPage();
    }
  });
  setTimeout(() => {
    const off = (e2) => {
      if (menu.contains(e2.target)) return;
      closeCfgMenu();
      document.removeEventListener("pointerdown", off, true);
    };
    document.addEventListener("pointerdown", off, true);
  }, 0);
}

// ------------------------------------------------------------------ LLM提示词编辑器（tab = "editor"）：对话式改词 + 回写节点框
const EDIT_LOG_KEY = "tmixEditorLogs"; // 按框存（BOX_KEY = 父窗口传的 `${node.id}:${boxIndex}`）
let BOX_KEY = new URLSearchParams(location.search).get("box") || "box1";
const EDIT_LOG_LIMIT = 20; // 每个框最多留 20 来回
let editLogs = {}; // boxKey -> [{user, raw, zh, en, explain, ms, reasoning_chars, wrote, t}]
let edBusy = false;

function editLogBoxKey() {
  return BOX_KEY;
}
function editLogOfBox() {
  const k = editLogBoxKey();
  if (!Array.isArray(editLogs[k])) editLogs[k] = [];
  return editLogs[k];
}
function saveEditLogs() {
  try {
    localStorage.setItem(EDIT_LOG_KEY, JSON.stringify(editLogs));
  } catch {}
}
function loadEditLogs() {
  try {
    const j = JSON.parse(localStorage.getItem(EDIT_LOG_KEY) || "{}");
    editLogs = j && typeof j === "object" ? j : {};
  } catch {
    editLogs = {};
  }
  for (const k of Object.keys(editLogs)) if (!Array.isArray(editLogs[k])) delete editLogs[k];
}

function renderEditorLog() {
  const log = editLogOfBox();
  if (!log.length) {
    edLog.innerHTML = `<div class="ed-empty">（滚动信息框：显示 LLM 每一次过滤思维链后的原始回答，能同时看到它输出的 中文 / 英文 / 修改说明）<br>还没有对话 —— 在下面说你想怎么改，例如「把姿势改成坐着」。第一轮读的就是当前框里的提示词。</div>`;
    return;
  }
  edLog.innerHTML = log
    .map((r) => {
      const wroteTxt = r.wrote === "zh" ? "已回写中文版" : r.wrote === "en" ? "已回写英文版" : "未回写（回答里没认出【中文版】/【英文版】）";
      return `<div class="ed-round">
      <div class="ed-u">▸ 你：${esc(r.user)}</div>
      <div class="ed-a">${esc(r.raw || "")}</div>
      <div class="ed-meta">${wroteTxt} · ${r.ms || 0}ms${r.reasoning_chars ? ` · 已滤掉思考（${r.reasoning_chars} 字）` : ""} · ${esc(r.t || "")}</div>
    </div>`;
    })
    .join("");
  edLog.scrollTop = edLog.scrollHeight;
}

function renderEditorPage() {
  const pr = curProfile();
  edModel.textContent = (pr.model || "").trim() || "（未配置）";
  edReason.textContent = REASONING_LABEL[pr.reasoning || "off"] || REASONING_LABEL.off;
  const lang = settings.editor.language === "zh" ? "zh" : "en";
  if (edLang.value !== lang) edLang.value = lang;
  if (edSystem.value !== settings.editor.system) edSystem.value = settings.editor.system;
  if (edPreview.value !== state.preview) edPreview.value = state.preview;
  renderEditorLog();
}

function applyPreviewWriteBack(text) {
  flushTyping();
  state.preview = text;
  previewTa.value = text;
  edPreview.value = text;
  pushHistory(text);
  notifyParentPreview();
}

async function sendEditor() {
  if (edBusy) return;
  const text = edInput.value.trim();
  if (!text) {
    toast("先写一句你想怎么改");
    edInput.focus();
    return;
  }
  const pr = curProfile();
  if (!(pr.base_url || "").trim() || !(pr.model || "").trim()) return toast("先去「配置LLM」把 API服务地址 / 模型名 填好");
  const current = (state.preview || "").trim();
  if (!current) return toast("当前框是空的 —— 先去别的页把提示词准备好");
  edBusy = true;
  edSend.disabled = true;
  edSend.textContent = "思考中…";
  edLog.querySelector(".ed-pending")?.remove();
  const pending = document.createElement("div");
  pending.className = "ed-round ed-pending";
  pending.innerHTML = `<div class="ed-u">▸ 你：${esc(text)}</div><div class="ed-a">思考中…</div>`;
  edLog.appendChild(pending);
  edLog.scrollTop = edLog.scrollHeight;
  try {
    const res = await fetch("/text_mix/llm/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        base_url: pr.base_url.trim(),
        model: pr.model || "",
        api_key: pr.api_key || "",
        reasoning: pr.reasoning || "off",
        max_tokens: pr.max_tokens || 8192,
        system: settings.editor.system,
        current,
        request: text,
        lang: settings.editor.language === "zh" ? "zh" : "en",
      }),
    });
    const j = await res.json();
    pending.remove();
    if (!j.ok) {
      toast("LLM 修改失败：" + (j.detail || "未知错误"));
      return;
    }
    const lang = settings.editor.language === "zh" ? "zh" : "en";
    const wroteText = (lang === "zh" ? j.zh : j.en) || "";
    const log = editLogOfBox();
    log.push({
      user: text,
      raw: j.raw || "",
      zh: j.zh || "",
      en: j.en || "",
      explain: j.explain || "",
      ms: j.latency_ms || 0,
      reasoning_chars: j.reasoning_chars || 0,
      wrote: wroteText ? lang : "",
      t: nowStr(),
    });
    while (log.length > EDIT_LOG_LIMIT) log.shift();
    saveEditLogs();
    if (wroteText) {
      applyPreviewWriteBack(wroteText);
      edInput.value = "";
      toast(`已回写${lang === "zh" ? "中文版" : "英文版"}（${j.latency_ms}ms）`, {
        label: "撤销",
        fn: () => {
          undoPreview();
          toast("已撤销回写");
        },
      });
    } else {
      toast("回答里没认出【中文版】/【英文版】段落，未回写 —— 原文见记录");
    }
    renderEditorLog();
  } catch (e) {
    pending.remove();
    toast("LLM 修改失败：" + e.message);
  } finally {
    edBusy = false;
    edSend.disabled = false;
    edSend.textContent = "发送";
  }
}

// ------------------------------------------------------------------ 页面渲染（tab / 侧栏 / 占位）
function renderAll() {
  renderTabs();
  const isEditorTab = state.tab === "editor";
  for (const b of sidebarEl.querySelectorAll(".side-btn")) {
    b.classList.toggle("is-active", !isEditorTab && b.dataset.page === state.page);
  }

  const isLlmPage = state.page === "llm" && !isEditorTab;
  const showContent = !isLlmPage && !isEditorTab;
  const custom = isCustom();

  // 共用工具条跟当前会话的 query/sort 对齐
  if (showContent) {
    if (custom) {
      const ui = uiOf(activeLib());
      if (searchEl.value !== ui.query) searchEl.value = ui.query;
    } else {
      const c = ctx();
      if (searchEl.value !== c.query) searchEl.value = c.query;
      if (sortEl.value !== c.sort) sortEl.value = c.sort;
    }
  }
  sortEl.hidden = custom;
  searchEl.placeholder = custom
    ? "搜索 名字 / TAGS / 自然语言 / 原始提示词…（即时过滤）"
    : state.tab === "character"
      ? "搜索角色 / 作品…（即时过滤）"
      : "搜索画师名…（即时过滤）";

  // 角色页才显示筛选栏
  filtercol.hidden = !(showContent && state.tab === "character");
  if (!filtercol.hidden) {
    buildFilterCol();
    syncFilterCol();
  }

  for (const el of [toolbar, pager, promptblock]) el.hidden = !showContent;
  gridEl.hidden = !showContent;
  detailEl.hidden = !showContent;
  if (!showContent) emptyHint.hidden = true;

  placeholderEl.hidden = true;
  llmPageEl.hidden = !isLlmPage;
  edPage.hidden = !isEditorTab;

  if (isEditorTab) {
    renderEditorPage();
    return;
  }
  if (isLlmPage) {
    renderLlmPage();
    return;
  }
  renderList();
  renderDetail();
  updateSelHint();
  updateUndoBtns();
}

// ------------------------------------------------------------------ 面板开关（关闭时未应用的勾选忽略）
function tokensFromPreview() {
  const raw = state.preview.split(/[,\n\r]+/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const t of raw) {
    let s = t.replace(/\s*:\s*-?\d+(?:\.\d+)?\s*$/, "").trim(); // 去掉 :权重
    s = s.replace(/^[([{（【]+/, "").replace(/[)\]）】}]+$/, "").trim();
    const a = byTag.get(s.toLowerCase());
    if (a && !out.includes(a.slug)) out.push(a.slug);
  }
  return out;
}

// 角色按"触发词第一个 token（角色名）"在不在预览文本里来恢复勾选
function charSelectionFromPreview() {
  const out = [];
  for (const c of characters) {
    const tok = (c.trigger && c.trigger[0]) || c.name;
    if (tok && containsTag(state.preview, tok)) out.push(c.slug);
  }
  return out;
}

function openPanel() {
  overlay.hidden = false;
  closedScreen.hidden = true;
  caretKnown = false;

  as.selected = tokensFromPreview();
  as.focus = as.selected[0] ?? null;
  as.variant = 0;

  cs.selected = charSelectionFromPreview();
  cs.focus = cs.selected[0] ?? null;
  cs.triggerOff = new Set();
  cs.attrOn = new Set();

  renderAll();
}

function closePanel() {
  overlay.hidden = true;
  // 未应用的勾选忽略
  as.selected = [];
  as.focus = null;
  cs.selected = [];
  cs.focus = null;
  // 通知父窗口（ComfyUI 节点侧）把整个 iframe 收起来
  try {
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: "tmix:close" }, "*");
  } catch {}
}

// ------------------------------------------------------------------ 事件绑定
tabsEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".tab");
  if (!btn) return;
  const tab = btn.dataset.tab;
  if (tab === "plus") {
    createCategory();
    return;
  }
  state.tab = tab;
  if (tab !== "editor") state.lastTab = tab;
  renderAll();
});

tabsEl.addEventListener("contextmenu", (e) => {
  const t = e.target.closest(".tab[data-cat]");
  if (!t) return;
  e.preventDefault();
  openTabMenu(e, t.dataset.cat);
});

sidebarEl.addEventListener("click", (e) => {
  const btn = e.target.closest(".side-btn");
  if (!btn) return;
  if (state.tab === "editor") state.tab = state.lastTab || "artist";
  state.page = btn.dataset.page;
  if (isCustom()) uiOf(activeLib()).pageNo = 1;
  else ctx().pageNo = 1;
  renderAll();
});

searchEl.addEventListener("input", () => {
  if (isCustom()) {
    const ui = uiOf(activeLib());
    ui.query = searchEl.value;
    ui.pageNo = 1;
    renderList();
    return;
  }
  const c = ctx();
  c.query = searchEl.value;
  c.pageNo = 1;
  renderList();
});

sortEl.addEventListener("change", () => {
  if (isCustom()) return;
  const c = ctx();
  c.sort = sortEl.value;
  if (c.sort === "random") state.randomSeed = (Math.random() * 1e9) | 0;
  c.pageNo = 1;
  renderList();
});

prevBtn.addEventListener("click", () => {
  if (isCustom()) {
    const ui = uiOf(activeLib());
    if (ui.pageNo > 1) {
      ui.pageNo -= 1;
      renderList();
      gridEl.scrollTop = 0;
    }
    return;
  }
  const c = ctx();
  if (c.pageNo > 1) {
    c.pageNo -= 1;
    renderList();
    gridEl.scrollTop = 0;
  }
});
nextBtn.addEventListener("click", () => {
  if (isCustom()) {
    uiOf(activeLib()).pageNo += 1;
    renderList();
    gridEl.scrollTop = 0;
    return;
  }
  const c = ctx();
  c.pageNo += 1;
  renderList();
  gridEl.scrollTop = 0;
});

gridEl.addEventListener("click", (e) => {
  if (isCustom()) {
    const lib = activeLib();
    if (!lib) return;
    const ui = uiOf(lib);
    if (e.target.closest(".addcard")) {
      ui.mode = "new";
      ui.draft = blankDraft();
      ui.tagOff = new Set();
      renderDetail();
      return;
    }
    const card = e.target.closest(".customcard");
    if (card && card.dataset.id) {
      ui.focusId = card.dataset.id;
      ui.mode = "view";
      ui.draft = null;
      ui.tagOff = new Set();
      paintSelection();
      renderDetail();
    }
    return;
  }
  const card = e.target.closest(".card");
  if (!card) return;
  if (state.tab === "character") toggleChar(card.dataset.slug);
  else toggleSelect(card.dataset.slug);
});

// ---- 配置LLM 页
llmSelect.addEventListener("change", () => {
  settings.llm.active = llmSelect.value;
  saveSettings(true);
  resetLlmTest();
  renderLlmPage();
});
llmNewBtn.addEventListener("click", async () => {
  const name = (await askText("新配置名字", "例如：本地 Qwen3", "") || "").trim();
  if (!name) return;
  const p = { id: newId("cfg_"), name, base_url: "", model: "", api_key: "" };
  settings.llm.profiles.push(p);
  settings.llm.active = p.id;
  saveSettings(true);
  resetLlmTest();
  renderLlmPage();
  toast(`已新建配置「${name}」`);
});
for (const [el, key] of [[llmUrl, "base_url"], [llmModel, "model"], [llmKey, "api_key"]]) {
  el.addEventListener("input", () => {
    curProfile()[key] = el.value;
    saveSettings();
    resetLlmTest();
  });
}
llmEyeBtn.addEventListener("click", () => {
  llmKey.type = llmKey.type === "password" ? "text" : "password";
});
llmReasonSel.addEventListener("change", () => {
  curProfile().reasoning = llmReasonSel.value;
  saveSettings(true);
  resetLlmTest();
});
llmTestBtn.addEventListener("click", runLlmTest);
llmSelect.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  openCfgMenu(e);
});

// ---- LLM提示词编辑器
edPreview.addEventListener("input", () => {
  // 编辑器里的实时预览框 = 节点框：和 #preview-ta 共用 state.preview / 撤销历史
  state.preview = edPreview.value;
  notifyParentPreview();
  previewTa.value = edPreview.value;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    typingTimer = null;
    pushHistory(edPreview.value);
  }, 500);
});
edLang.addEventListener("change", () => {
  settings.editor.language = edLang.value === "zh" ? "zh" : "en";
  saveSettings(true);
});
edSystem.addEventListener("input", () => {
  settings.editor.system = edSystem.value;
  saveSettings();
});
edSysReset.addEventListener("click", async () => {
  const ok = await askConfirm("把系统提示词恢复为默认？", "改过的内容会被覆盖。", "恢复默认");
  if (!ok) return;
  settings.editor.system = DEFAULT_EDIT_SYSTEM;
  edSystem.value = DEFAULT_EDIT_SYSTEM;
  saveSettings(true);
  toast("已恢复默认系统提示词");
});
edSend.addEventListener("click", sendEditor);
edInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.isComposing && !e.shiftKey) {
    e.preventDefault();
    sendEditor();
  }
});

closeBtn.addEventListener("click", closePanel);
openBtn.addEventListener("click", openPanel);
overlay.addEventListener("click", (e) => {
  if (e.target === overlay) closePanel();
});

// ------------------------------------------------------------------ 启动
// ------------------------------------------------------------------ 与 ComfyUI 节点侧（父窗口）通信
function notifyParentPreview() {
  try {
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: "tmix:preview", text: state.preview }, "*");
  } catch {}
}

function applyBoxInit(d) {
  if (typeof d.boxKey === "string" && d.boxKey) BOX_KEY = d.boxKey;
  state.preview = typeof d.text === "string" ? d.text : "";
  previewTa.value = state.preview;
  if (edPreview) edPreview.value = state.preview;
  initHistory(state.preview);
  // 每次「打开面板」= 新的一次：未应用的勾选忽略，按预览文本恢复已选
  as.selected = tokensFromPreview();
  as.focus = as.selected[0] ?? null;
  as.variant = 0;
  cs.selected = charSelectionFromPreview();
  cs.focus = cs.selected[0] ?? null;
  cs.triggerOff = new Set();
  cs.attrOn = new Set();
  overlay.hidden = false;
  closedScreen.hidden = true;
  renderAll();
}

const optResultBtn = document.getElementById("optimization-result-btn");
const optResultDialog = document.getElementById("optimization-result");
optResultBtn.addEventListener("click", () => optResultDialog.showModal());
function showOptimizationResult(result) {
  optResultBtn.hidden = !result;
  if (!result && optResultDialog.open) optResultDialog.close();
  document.getElementById("optimization-result-meta").textContent = result ? `${result.skill} · ${result.cached ? "复用结果" : "已优化"}` : "";
  document.getElementById("optimization-result-original").textContent = result?.original || "";
  document.getElementById("optimization-result-text").textContent = result?.text || "";
}
window.addEventListener("message", (e) => {
  if (e.source !== window.parent || e.origin !== window.location.origin) return;
  const d = e.data;
  if (!d || typeof d !== "object") return;
  if (d.type === "tmix:init") {
    if (optResultDialog.open) optResultDialog.close();
    applyBoxInit(d);
    showOptimizationResult(d.optimization);
  } else if (d.type === "tmix:optimization") showOptimizationResult(d.result);
});

async function init() {
  let boot;
  try {
    const r = await fetch("/text_mix/bootstrap");
    if (!r.ok) throw new Error("HTTP " + r.status);
    boot = await r.json();
  } catch (err) {
    placeholderEl.hidden = false;
    placeholderEl.textContent = "数据加载失败：" + err;
    return;
  }
  artists = boot.artists || [];
  characters = boot.characters || [];
  for (const a of artists) {
    bySlug.set(a.slug, a);
    byTag.set(a.tag.toLowerCase(), a);
  }
  for (const c of characters) cBySlug.set(c.slug, c);

  try {
    state.favorites = new Set(JSON.parse(localStorage.getItem(FAV_KEY) || "[]"));
    state.cfavorites = new Set(JSON.parse(localStorage.getItem(CFAV_KEY) || "[]"));
  } catch {
    state.favorites = new Set();
    state.cfavorites = new Set();
  }

  libs = (Array.isArray(boot.libs) ? boot.libs : []).filter((l) => l && l.id && Array.isArray(l.items));
  settings = normalizeSettings(boot.settings);
  loadEditLogs();

  previewTa.value = state.preview;
  initHistory(state.preview);
  openPanel();

  // iframe 里：告诉父窗口（ComfyUI 节点侧）已就绪，等它发 tmix:init（boxKey + 这一格的文本）
  try {
    if (window.parent && window.parent !== window) window.parent.postMessage({ type: "tmix:ready" }, "*");
  } catch {}
}

init();
