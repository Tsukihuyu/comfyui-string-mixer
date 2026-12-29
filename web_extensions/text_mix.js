// Text Mix（StringMixer / StringMixer5 / StringMixer7）—— 节点外壳界面
//
// 每格（按 3 / 5 / 7 版本数量）：
//   原生多行文本框 → 固定一行：[打开面板] [自动优化预览] [拨杆 · 参与 / 不参与]
// 最底下一行：分隔符
//
// 原生 enable_i、separator 控件被隐藏（值照旧随工作流保存和序列化，界面不显示）；
// 原生的 box_i 多行文本框照旧是「原生高度」，我们只在它下面插一行自绘按钮。
// 三个版本共用这一份代码，只差框数。

import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

const NODE_COUNTS = { StringMixer: 3, StringMixer5: 5, StringMixer7: 7 };
const ROW_H = 20; // 按钮行高度
const MIN_NODE_WIDTH = 360; // 留足同排的 Skill 下拉；只限制宽，不动高
const SEP_H = 22; // 分隔符行高度
const SEP_PAD = 8; // 分隔符行下面到节点底边要留的空（紧贴底边太憋屈）
// 自绘行的 DOM 控件 margin 比原生控件（10）小得多：既少浪费纵向空隙，又不抢横向宽度
const ROW_MARGIN = 2;
const STYLE_ID = "tmix-style";

const CSS = `
.tmix-row { display: flex; gap: 6px; width: 100%; height: ${ROW_H}px; box-sizing: border-box; padding: 0 8px; }
.tmix-btn {
  flex: 0 0 auto; min-width: 0; height: ${ROW_H}px; box-sizing: border-box;
  display: flex; align-items: center; justify-content: center; gap: 6px; padding: 0 7px; white-space: nowrap;
  border: 1px solid rgba(255, 255, 255, .16); border-radius: 5px;
  background: rgba(255, 255, 255, .05); color: #d7dce3;
  font: inherit; font-size: 11px; font-weight: 600; line-height: 1; cursor: pointer;
  transition: background-color .15s ease, border-color .15s ease, color .15s ease;
}
.tmix-btn:hover { background: rgba(255, 255, 255, .10); border-color: rgba(255, 255, 255, .30); }
.tmix-toggle { margin-left: auto; width: 86px; justify-content: space-between; }
.tmix-toggle-label { margin-inline-start: auto; text-align: right; }
.tmix-toggle.is-off { color: #bfc5c6; }
.tmix-toggle:focus-visible { outline: 1px solid #b1d1bc; outline-offset: 1px; }
.tmix-track {
  display: block; position: relative; flex: 0 0 23px; width: 23px; height: 12px;
  border-radius: 7px; background: #4b5052; transition: background-color .15s ease;
}
.tmix-track::before {
  content: ""; position: absolute; left: 2px; top: 2px; width: 8px; height: 8px;
  border-radius: 50%; background: #bac0c2; transition: transform .15s ease, background-color .15s ease;
}
.tmix-btn.is-on .tmix-track { background: #3d6451; }
.tmix-btn.is-on .tmix-track::before { transform: translateX(11px); background: #c4ddcb; }
.tmix-opt { display: flex; flex: 1 1 0; min-width: 0; container-type: inline-size; }
.tmix-opt-inline { display: flex; gap: 4px; width: 100%; min-width: 0; }
.tmix-opt-switch { padding: 0 5px; gap: 4px; }
.tmix-opt-select {
  min-width: 0; flex: 1 1 0; padding: 0 4px; display: block;
  overflow: hidden; text-overflow: ellipsis; color-scheme: dark;
}
.tmix-opt-select option { color: #d7dce3; background: #232728; }
.tmix-opt-compact { display: none; gap: 4px; padding: 0 5px; max-width: 100%; }
.tmix-opt-compact-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.tmix-opt-dot { width: 6px; height: 6px; border-radius: 50%; background: #8b9498; flex: none; }
.tmix-opt-compact.is-on .tmix-opt-dot { background: #a3c9af; }
.tmix-opt-caret { width: 8px; height: 8px; flex: none; }
@container (max-width: 140px) {
  .tmix-opt-inline { display: none; }
  .tmix-opt-compact { display: flex; }
}
@container (max-width: 64px) {
  .tmix-opt-caret { display: none; }
}
.tmix-opt-pop {
  position: fixed; inset: auto; margin: 0; box-sizing: border-box; width: min(244px, calc(100vw - 16px));
  padding: 9px; border: 1px solid #4b5152; border-radius: 8px;
  background: #222526; color: #e1e6e4; box-shadow: 0 5px 16px #0006;
  font: 12px/1.4 system-ui, sans-serif;
}
.tmix-opt-pop:popover-open { display: grid; gap: 8px; }
.tmix-opt-pop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.tmix-opt-pop-head b { font-weight: 650; }
.tmix-opt-pop .tmix-btn { height: 25px; }
.tmix-opt-pop label { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; }
.tmix-opt-pop label .tmix-opt-select { width: 100%; }
.tmix-opt :focus-visible { outline: 1px solid #b1d1bc; outline-offset: 1px; }
@media (prefers-reduced-motion: reduce) {
  .tmix-btn, .tmix-track, .tmix-track::before { transition: none; }
}
.tmix-sepwrap {
  display: flex; flex-direction: column; width: 100%; box-sizing: border-box;
  height: ${SEP_H + SEP_PAD}px; padding: 0 8px ${SEP_PAD}px;
}
.tmix-sep {
  display: flex; align-items: center; gap: 8px; width: 100%; height: ${SEP_H}px;
  box-sizing: border-box; padding: 0 8px; border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, .14); background: rgba(255, 255, 255, .04);
}
.tmix-sep-label { flex: 0 0 auto; font-size: 11px; font-weight: 600; color: #9aa4b2; }
.tmix-sep-input {
  flex: 1 1 auto; min-width: 0; padding: 0; border: 0; outline: 0; background: transparent;
  color: #e5e7eb; font: inherit; font-size: 11px; text-align: right;
}
/* Nodes 2.0（Vue 渲染）：行宽已经和文本框等宽（老画布是行宽多给 16px、再靠左右 8px 内缩
   把它对齐到文本框）；Vue 下再内缩 8px 就比文本框窄一圈 → 直接去掉左右内边距 */
[data-node-id] .tmix-row { padding-left: 0; padding-right: 0; }
[data-node-id] .tmix-sepwrap { padding-left: 0; padding-right: 0; }
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

function getWidget(node, name) {
  return (node.widgets || []).find((w) => w && w.name === name);
}

// 旧版分隔符里的字面 \n / \t 要按真实换行 / Tab 处理（与后端 _decode_separator 一致）
function decodeSeparator(s) {
  return String(s || "").replace(/\\n/g, "\n").replace(/\\t/g, "\t");
}

function paintToggle(btn, on) {
  btn.querySelector(".tmix-toggle-label").textContent = on ? "参与" : "不参与";
  btn.setAttribute("aria-checked", String(on));
  btn.classList.toggle("is-on", on);
  btn.classList.toggle("is-off", !on);
}

// ------------------------------------------------------------------ 面板：/text_mix/panel 的 iframe 覆盖层
const PANEL_URL = "/text_mix/panel";
const tmixPanel = { host: null, frame: null, ready: false, box: null };

function ensurePanelHost() {
  if (tmixPanel.host && document.body.contains(tmixPanel.host)) return tmixPanel.frame;
  const host = document.createElement("div");
  host.id = "tmix-panel-host";
  host.style.cssText = "position:fixed;inset:0;z-index:20000;display:none;";
  const frame = document.createElement("iframe");
  frame.id = "tmix-panel-frame";
  frame.src = PANEL_URL;
  frame.style.cssText = "width:100vw;height:100vh;border:0;display:block;background:#15171b;";
  frame.setAttribute("allow", "clipboard-read; clipboard-write");
  host.appendChild(frame);
  document.body.appendChild(host);
  tmixPanel.host = host;
  tmixPanel.frame = frame;
  tmixPanel.ready = false;
  window.addEventListener("message", onPanelMessage);
  return frame;
}

function postToPanel(msg) {
  try {
    tmixPanel.frame?.contentWindow?.postMessage(msg, window.location.origin);
  } catch {}
}

function onPanelMessage(e) {
  if (!tmixPanel.frame || e.source !== tmixPanel.frame.contentWindow) return;
  const d = e.data || {};
  if (d.type === "tmix:ready") {
    tmixPanel.ready = true;
    if (tmixPanel.box) postToPanel({ type: "tmix:init", boxKey: tmixPanel.box.boxKey, text: tmixPanel.box.text0(), optimization: tmixPanel.box.result() });
    return;
  }
  if (d.type === "tmix:close") {
    hidePanel();
    return;
  }
  if (d.type === "tmix:preview" && tmixPanel.box) {
    const { node, boxW } = tmixPanel.box;
    const text = String(d.text ?? "");
    if (boxW.value !== text) {
      boxW.value = text;
      boxW.callback?.(text);
      node.setDirtyCanvas?.(true, true);
      app.graph?.change?.();
    }
  }
}

function hidePanel() {
  if (tmixPanel.host) tmixPanel.host.style.display = "none";
  tmixPanel.box = null;
}

// 「打开面板」：显示 iframe 覆盖层，把这一格的 boxKey 与当前文本发进去
function openPanel(node, index) {
  const st = node.__tmix;
  const row = st?.rows?.find((r) => r.index === index);
  if (!row) return;
  ensurePanelHost();
  tmixPanel.box = {
    node,
    boxW: row.boxW,
    boxKey: `${node.id}:${index}`,
    text0: () => String(row.boxW.value ?? ""),
    result: () => st.results.get(index) || null,
  };
  tmixPanel.host.style.display = "block";
  if (tmixPanel.ready) postToPanel({ type: "tmix:init", boxKey: tmixPanel.box.boxKey, text: tmixPanel.box.text0(), optimization: tmixPanel.box.result() });
}

function stopCanvasDrag(el) {
  for (const name of ["pointerdown", "mousedown"]) {
    el.addEventListener(name, (e) => e.stopPropagation());
  }
}

const OPT_SKILLS_URL = "/text_mix/optimization/skills";
const OPT_PROPERTY = "tmix_optimization";
let optSkills = null, optSkillsRequest = null;
let optPopoverSerial = 0;
const optimizationRecipients = new Map();
api.addEventListener("executed", ({ detail }) => {
  const output = detail?.output;
  const token = output?.tmix_optimization_recipient?.[0];
  if (typeof token !== "string") return;
  const node = optimizationRecipients.get(token)?.deref();
  if (!node) { optimizationRecipients.delete(token); return; }
  const results = output.tmix_optimization;
  if (!Array.isArray(results)) return;
  node.__tmix.results = new Map(results.map(item => [item.index, item]));
  if (tmixPanel.box?.node === node) postToPanel({ type: "tmix:optimization", result: tmixPanel.box.result() });
});

function loadOptimizationSkills(refresh = false) {
  if (optSkills && !refresh) return Promise.resolve(optSkills);
  if (!optSkillsRequest) {
    optSkillsRequest = fetch(OPT_SKILLS_URL, { cache: "no-store" }).then(async (res) => {
      if (!res.ok) throw new Error("Skill 列表不可用");
      const items = await res.json();
      optSkills = Array.isArray(items) ? items.filter(x => typeof x?.id === "string" && typeof x.name === "string") : [];
      return optSkills;
    }).finally(() => { optSkillsRequest = null; });
  }
  return optSkillsRequest;
}

function optimizationPlan(node) {
  const saved = node.properties?.[OPT_PROPERTY] || {};
  const plan = {};
  for (const { index } of node.__tmix?.rows || []) {
    const config = saved[index];
    if (config?.on === true) plan[index] = typeof config.skill === "string" ? config.skill : "";
  }
  if (!Object.keys(plan).length) return "";
  plan._ui = node.__tmix.recipient;
  return JSON.stringify(plan);
}

function makeOptimizationControls(node, index) {
  const group = document.createElement("div");
  group.className = "tmix-opt";
  const hint = "排队执行时按 Skill 优化参与合并的非空文本；使用面板当前 LLM 配置，不覆盖原文";
  const state = { on: false, skill: "" };
  let skills = [];
  const store = () => {
    node.properties ||= {};
    const saved = node.properties[OPT_PROPERTY] || {};
    node.properties[OPT_PROPERTY] = { ...saved, [index]: { ...state } };
    app.graph?.change?.();
  };
  const sync = () => {
    const saved = node.properties?.[OPT_PROPERTY]?.[index];
    state.on = saved?.on === true;
    state.skill = typeof saved?.skill === "string" ? saved.skill : "";
    paint();
  };
  const refresh = (force = false) => {
    void loadOptimizationSkills(force).then(items => { skills = items; paint(); }).catch(() => {});
  };

  const inline = document.createElement("div");
  inline.className = "tmix-opt-inline";
  const pop = document.createElement("div");
  pop.className = "tmix-opt-pop";
  pop.id = `tmix-opt-pop-${++optPopoverSerial}`;
  pop.setAttribute("popover", "auto");
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", `第 ${index} 格自动优化设置`);
  const button = (cls, label) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `tmix-btn ${cls}`;
    el.textContent = label;
    return el;
  };
  const compact = button("tmix-opt-compact", "");
  compact.setAttribute("aria-haspopup", "dialog");
  compact.setAttribute("aria-controls", pop.id);
  compact.setAttribute("popovertarget", pop.id);
  compact.setAttribute("aria-expanded", "false");
  // 图标只是区分状态与浮层入口；宽度不随开关改变。
  compact.innerHTML = `<span class="tmix-opt-dot" aria-hidden="true"></span><span class="tmix-opt-compact-label"></span><svg class="tmix-opt-caret" viewBox="0 0 8 8" aria-hidden="true"><path d="m1.5 2.75 2.5 2.5 2.5-2.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const compactLabel = compact.querySelector(".tmix-opt-compact-label");

  const switches = [];
  const selects = [];
  function controls() {
    const toggle = button("tmix-opt-switch", "");
    const track = document.createElement("span");
    track.className = "tmix-track";
    track.setAttribute("aria-hidden", "true");
    toggle.append(track, "自动优化");
    toggle.title = hint;
    toggle.setAttribute("role", "switch");
    toggle.addEventListener("click", (e) => {
      e.stopPropagation();
      state.on = !state.on;
      store();
      paint();
    });
    const select = document.createElement("select");
    select.className = "tmix-btn tmix-opt-select";
    select.setAttribute("aria-label", `第 ${index} 格使用的 Skill`);
    select.addEventListener("focus", () => refresh(true));
    select.addEventListener("change", (e) => {
      e.stopPropagation();
      state.skill = select.value;
      store();
      paint();
    });
    switches.push(toggle);
    selects.push(select);
    return { toggle, select };
  }
  function paint() {
    for (const toggle of switches) {
      toggle.classList.toggle("is-on", state.on);
      toggle.setAttribute("aria-checked", String(state.on));
    }
    const selected = skills.find(({ id }) => id === state.skill);
    const choice = selected?.name || (state.skill ? `缺少 Skill：${state.skill}` : "未选 Skill");
    const options = [{ id: "", name: "选择 Skill" }, ...skills];
    if (state.skill && !selected) options.push({ id: state.skill, name: choice });
    for (const select of selects) {
      if (select.options.length !== options.length || options.some((o, i) => select.options[i]?.value !== o.id || select.options[i]?.text !== o.name)) {
        select.replaceChildren(...options.map(o => new Option(o.name, o.id)));
      }
      select.value = state.skill;
      select.title = choice;
    }
    compact.classList.toggle("is-on", state.on);
    compactLabel.textContent = state.on ? "优化开" : "优化关";
    compact.setAttribute("aria-label", `自动优化${state.on ? "开" : "关"}，${choice}，打开设置`);
    compact.title = `${hint} · ${choice}`;
  }

  const wide = controls();
  const narrow = controls();
  inline.append(wide.toggle, wide.select);
  const head = document.createElement("div");
  head.className = "tmix-opt-pop-head";
  const heading = document.createElement("b");
  heading.textContent = "优化设置";
  const close = button("tmix-opt-close", "完成");
  head.append(heading, close);
  const label = document.createElement("label");
  label.append("Skill", narrow.select);
  pop.append(head, narrow.toggle, label);

  let frame = 0;
  // 浏览器负责开关、点空白和 Escape；画布移动时关闭已脱离锚点的浮层。
  compact.addEventListener("click", (e) => e.stopPropagation());
  pop.addEventListener("toggle", () => {
    cancelAnimationFrame(frame);
    const opened = pop.matches(":popover-open");
    compact.setAttribute("aria-expanded", String(opened));
    if (!opened) return;
    const anchor = compact.getBoundingClientRect();
    const rowRight = group.parentElement.getBoundingClientRect().right;
    const left = Math.max(8, Math.min(rowRight, window.innerWidth - 8) - pop.offsetWidth);
    const top = anchor.bottom + 5 + pop.offsetHeight <= window.innerHeight - 8
      ? anchor.bottom + 5 : Math.max(8, anchor.top - pop.offsetHeight - 5);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    narrow.toggle.focus({ preventScroll: true });
    const watchAnchor = () => {
      if (!pop.isConnected || !pop.matches(":popover-open")) return;
      const rect = compact.getBoundingClientRect();
      if (!rect.width || Math.abs(rect.left - anchor.left) > 1 ||
          Math.abs(rect.top - anchor.top) > 1 || Math.abs(rect.width - anchor.width) > 1) {
        pop.hidePopover();
        return;
      }
      frame = requestAnimationFrame(watchAnchor);
    };
    frame = requestAnimationFrame(watchAnchor);
  });
  close.addEventListener("click", (e) => {
    e.stopPropagation();
    pop.hidePopover();
    compact.focus({ preventScroll: true });
  });
  stopCanvasDrag(pop);
  // 保留按钮、下拉和浮层的浏览器默认键盘行为，不让按键冒泡给 ComfyUI 的画布快捷键。
  for (const event of ["keydown", "keyup"]) {
    group.addEventListener(event, (e) => e.stopPropagation());
  }
  group.append(inline, compact, pop);
  sync();
  refresh();
  return { group, sync };
}

function setupNode(node) {
  if (node.__tmix) return;
  const count = NODE_COUNTS[node.type];
  if (!count) return;
  injectStyle();

  const st = (node.__tmix = { count, rows: [], sepInput: null, results: new Map() });
  const configWidget = getWidget(node, "optimization");
  if (configWidget) {
    configWidget.hidden = true;
    // Only the API prompt needs this input; the workflow stores settings in node.properties.
    configWidget.serialize = false;
    configWidget.serializeValue = () => optimizationPlan(node);
  }
  // Runtime-only recipient: cached events can arrive before ComfyUI registers the queued workflow.
  // A fresh token per node instance prevents results from leaking to another graph with the same node ID.
  st.recipient = Array.from(crypto.getRandomValues(new Uint32Array(4)), x => x.toString(16).padStart(8, "0")).join("");
  optimizationRecipients.set(st.recipient, new WeakRef(node));
  const onRemoved = node.onRemoved;
  node.onRemoved = function () {
    optimizationRecipients.delete(st.recipient);
    return onRemoved?.apply(this, arguments);
  };

  for (let i = 1; i <= count; i++) {
    const boxW = getWidget(node, `box_${i}`);
    const enableW = getWidget(node, `enable_${i}`);
    if (!boxW || !enableW) continue;

    // 占位提示：原生多行框的 textarea 就是 widget.element（前端把它做成 DOM 控件）
    const ta = boxW.element || boxW.inputEl;
    if (ta && ta.tagName === "TEXTAREA") {
      ta.placeholder = "直接输入，或点下方「打开面板」选择…";
    }

    const row = document.createElement("div");
    row.className = "tmix-row";
    stopCanvasDrag(row);

    const panelBtn = document.createElement("button");
    panelBtn.type = "button";
    panelBtn.className = "tmix-btn tmix-panel";
    panelBtn.textContent = "打开面板";
    panelBtn.title = "打开面板，为这一格挑选并填入提示词";
    panelBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPanel(node, i);
    });

    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "tmix-btn tmix-toggle";
    toggleBtn.title = "关掉后这一格不参与合并；文字照旧可以编辑";
    toggleBtn.setAttribute("role", "switch");
    toggleBtn.setAttribute("aria-label", "本框参与合并");
    const track = document.createElement("span");
    track.className = "tmix-track";
    track.setAttribute("aria-hidden", "true");
    const toggleLabel = document.createElement("span");
    toggleLabel.className = "tmix-toggle-label";
    toggleBtn.append(track, toggleLabel);
    paintToggle(toggleBtn, Boolean(enableW.value));
    toggleBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      enableW.value = !enableW.value;
      enableW.callback?.(enableW.value);
      paintToggle(toggleBtn, Boolean(enableW.value));
      node.setDirtyCanvas?.(true, true);
      app.graph?.change?.();
    });

    const optimization = makeOptimizationControls(node, i);
    row.append(panelBtn, optimization.group, toggleBtn);

    const rowWidget = node.addDOMWidget(`tmix_row_${i}`, "tmix_row", row, { serialize: false, margin: ROW_MARGIN });
    rowWidget.serialize = false;
    // 实测：可见高度 = computeSize + 4 − 2*margin，占位高度 = computeSize + 4
    rowWidget.computeSize = (width) => [width ?? 260, ROW_H];

    st.rows.push({ index: i, boxW, enableW, rowWidget, toggleBtn, optimization });
  }

  // ---- 分隔符行（自绘，隐藏原生 separator 控件）
  const sepW = getWidget(node, "separator");
  // 外面套一层：给下方留出底边距，不然分隔符行几乎贴着节点底边
  const sepWrap = document.createElement("div");
  sepWrap.className = "tmix-sepwrap";
  stopCanvasDrag(sepWrap);
  const sepEl = document.createElement("div");
  sepEl.className = "tmix-sep";
  stopCanvasDrag(sepEl);

  const sepLabel = document.createElement("span");
  sepLabel.className = "tmix-sep-label";
  sepLabel.textContent = "分隔符";

  const sepInput = document.createElement("input");
  sepInput.type = "text";
  sepInput.className = "tmix-sep-input";
  sepInput.spellcheck = false;
  sepInput.value = String(sepW?.value ?? ", ");
  sepInput.title = "各格之间用这个字串连接；字面 \\n / \\t 会当成真换行 / Tab";
  sepInput.addEventListener("input", () => {
    if (!sepW) return;
    sepW.value = sepInput.value;
    sepW.callback?.(sepInput.value);
    node.setDirtyCanvas?.(true, true);
    app.graph?.change?.();
  });

  sepEl.append(sepLabel, sepInput);
  sepWrap.append(sepEl);
  const sepWidget = node.addDOMWidget("tmix_sep", "tmix_sep", sepWrap, { serialize: false, margin: ROW_MARGIN });
  sepWidget.serialize = false;
  sepWidget.computeSize = (width) => [width ?? 260, SEP_H + SEP_PAD];
  st.sepInput = sepInput;

  // ---- 原生控件：隐藏 enable_i 和 separator（值照旧序列化）
  for (const r of st.rows) r.enableW.hidden = true;
  if (sepW) sepW.hidden = true;

  // ---- 重排控件：box_1, row_1, enable_1, box_2, row_2, enable_2, ..., sepDow, separator
  // 序列化只认 serialize !== false 的控件，所以剩下的顺序仍是 box_1, enable_1, ..., separator
  const ordered = [];
  for (const r of st.rows) ordered.push(r.boxW, r.rowWidget, r.enableW);
  ordered.push(sepWidget);
  if (sepW) ordered.push(sepW);
  for (const w of node.widgets) {
    if (!ordered.includes(w)) ordered.push(w);
  }
  node.widgets.splice(0, node.widgets.length, ...ordered);

  // 画布拖拽取 computeSize 的最小值；直接 setSize 则走 onResize。
  const computeSize = node.computeSize;
  node.computeSize = function (out) {
    const size = computeSize.call(this, out);
    size[0] = Math.max(MIN_NODE_WIDTH, size[0]);
    return size;
  };
  const onResize = node.onResize;
  node.onResize = function (size) {
    if (size) size[0] = Math.max(MIN_NODE_WIDTH, size[0]);
    return onResize?.apply(this, arguments);
  };
  const ensureMinWidth = () => {
    if (node.size[0] < MIN_NODE_WIDTH) node.setSize([MIN_NODE_WIDTH, node.size[1]]);
  };
  ensureMinWidth();

  // ---- 载入工作流后的同步 / 老工作流迁移
  const onConfigure = node.onConfigure;
  node.onConfigure = function (info) {
    const r = onConfigure?.apply(this, arguments);
    ensureMinWidth();
    migrateLegacy(this);
    syncFromWidgets(this);
    return r;
  };
}

function syncFromWidgets(node) {
  const st = node.__tmix;
  if (!st) return;
  for (const r of st.rows) {
    paintToggle(r.toggleBtn, Boolean(r.enableW.value));
    r.optimization.sync();
  }
  const sepW = getWidget(node, "separator");
  if (st.sepInput && sepW) st.sepInput.value = String(sepW.value ?? "");
}

// 旧工作流（input_string 还是文本框那版）的位置序列：
//   [input_string, box_1, enable_1, ..., box_N, enable_N, separator]  （2N+2 个）
// 新版少掉了第一格（input_string 成了纯端口）：  [box_1, enable_1, ..., separator]（2N+1 个）
// configure 会按位置把旧值塞进新控件（全错位），这里按旧布局取回真值再填一遍。
// 注意：原始数组要在 ComfyUI 自己的 migrateWidgetsValues 之前留存（见 beforeRegisterNodeDef
// 里对 prototype.configure 的包裹），到 onConfigure 时它已经被截断过了。
function migrateLegacy(node) {
  const st = node.__tmix;
  if (!st) return;
  const raw = node.__tmixRaw;
  node.__tmixRaw = null;
  const N = st.count;
  const vals = raw?.widgets_values;
  if (!Array.isArray(vals) || vals.length !== 2 * N + 2) return;

  const boxes = [];
  const enables = [];
  for (let i = 0; i < N; i++) {
    boxes.push(String(vals[1 + i * 2] ?? ""));
    enables.push(Boolean(vals[2 + i * 2]));
  }
  const sep = String(vals[2 * N + 1] ?? ", ");
  const oldInput = String(vals[0] ?? "");

  // 旧版里上游文本框永远排最前、永远参与合并。把它并进第一个启用的框，输出不变。
  // 若上游端口本来就接着线（连入值覆盖文本框），旧文本框里的值不生效，也就不搬。
  const linked = raw.linked_input || (node.inputs || []).some((inp) => inp.name === "input_string" && inp.link != null);
  const head = oldInput.trim();
  if (!linked && head) {
    let k = enables.findIndex(Boolean);
    if (k < 0) {
      enables[0] = true;
      k = 0;
    }
    const tail = boxes[k].trim();
    boxes[k] = tail ? `${head}${decodeSeparator(sep)}${tail}` : head;
  }

  for (let i = 1; i <= N; i++) {
    const bw = getWidget(node, `box_${i}`);
    const ew = getWidget(node, `enable_${i}`);
    if (bw) bw.value = boxes[i - 1];
    if (ew) ew.value = enables[i - 1];
  }
  const sepW = getWidget(node, "separator");
  if (sepW) sepW.value = sep;
}

app.registerExtension({
  name: "StringMixer.TextMix",
  beforeRegisterNodeDef(nodeType, nodeData) {
    if (!NODE_COUNTS[nodeData?.name]) return;

    // 在 ComfyUI 的 configure 改写 widgets_values（migrateWidgetsValues）之前，把原始序列留一份：
    // 旧布局的 2N+2 个值到 onConfigure 时已经被截成 2N+1 个，认不出是旧格式了。
    const prevConfigure = nodeType.prototype.configure;
    nodeType.prototype.configure = function (info) {
      try {
        this.__tmixRaw = {
          widgets_values: Array.isArray(info?.widgets_values) ? info.widgets_values.slice() : null,
          linked_input: Array.isArray(info?.inputs)
            ? info.inputs.some((i) => i && i.name === "input_string" && i.link != null)
            : false,
        };
      } catch {
        this.__tmixRaw = null;
      }
      return prevConfigure.apply(this, arguments);
    };

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated?.apply(this, arguments);
      setupNode(this);
      return r;
    };
  },
  loadedGraphNode(node) {
    if (NODE_COUNTS[node.type]) setupNode(node);
  },
});
