// Text Mix 节点外壳 —— 真界面验证（无头 Edge + CDP，连本机 ComfyUI）
//
// 用法：node tools/shots/verify_text_mix.mjs
// 只读/可逆地驱动页面：建节点、点按钮、敲字、重载旧工作流，把每一步实测值打印成 JSON。
// 截图落在 .verify/。

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = process.env.SHOT_OUT || path.join(ROOT, ".verify");
const APP = process.env.COMFY_URL || "http://127.0.0.1:8199";
const EDGE = process.env.EDGE_PATH || findEdge();

// EdgeCore 会随更新换版本目录：挑当前机器上版本号最高的那个 msedge.exe
function findEdge() {
  const root = "C:/Program Files (x86)/Microsoft/EdgeCore";
  try {
    const versions = fs
      .readdirSync(root)
      .map((name) => ({ name, parts: name.split(".").map(Number) }))
      .filter((v) => v.parts.length >= 2 && v.parts.every((n) => Number.isFinite(n)))
      .sort((a, b) => {
        for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
          const d = (a.parts[i] || 0) - (b.parts[i] || 0);
          if (d) return d;
        }
        return 0;
      });
    for (let i = versions.length - 1; i >= 0; i--) {
      const p = `${root}/${versions[i].name}/msedge.exe`;
      if (fs.existsSync(p)) return p;
    }
  } catch {}
  return "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
}
const PORT = Number(process.env.CDP_PORT || 9413);

fs.mkdirSync(OUT, { recursive: true });

const profile = path.join(HERE, ".profile-verify");
const edge = spawn(
  EDGE,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    "--window-size=1700,1300",
    APP,
  ],
  { stdio: "ignore" },
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const pages = list.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
      const page = pages.find((t) => t.url.includes(APP));
      if (page) return page;
    } catch {}
    await sleep(500);
  }
  throw new Error("浏览器没起来");
}

const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});

let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result);
};
const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

async function evaluate(expression) {
  const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  }
  return r.result.value;
}

await cdp("Runtime.enable");
await cdp("Page.enable");
await cdp("Network.enable");
await cdp("Network.setCacheDisabled", { cacheDisabled: true });
await cdp("Emulation.setDeviceMetricsOverride", {
  width: 1700, height: 1300, deviceScaleFactor: 2, mobile: false,
});

let ready = false;
for (let i = 0; i < 90; i++) {
  ready = await evaluate("!!(window.app && window.app.graph && window.LiteGraph)").catch(() => false);
  if (ready) break;
  await sleep(1000);
}
if (!ready) throw new Error(`页面没准备好：${page.url}`);
console.log(`attached: ${page.url}`);

const PREAMBLE = `
const __wait = (ms) => new Promise((r) => setTimeout(r, ms));
const __widget = (node, name) => (node.widgets || []).find((w) => w && w.name === name);
function __place(node, pad = 22) {
  const c = app.canvas;
  c.ds.scale = 1;
  c.ds.offset = [-node.pos[0] + 150, -node.pos[1] + 170];
  c.setDirty(true, true);
  const s = c.ds.scale, o = c.ds.offset;
  const titleH = (window.LiteGraph && LiteGraph.NODE_TITLE_HEIGHT) || 30;
  const x = (node.pos[0] + o[0]) * s;
  const y = (node.pos[1] + o[1]) * s - titleH * s;
  const w = node.size[0] * s;
  const h = (node.size[1] + titleH) * s;
  return { x: Math.max(0, Math.round(x - pad)), y: Math.max(0, Math.round(y - pad)),
           w: Math.round(w + pad * 2), h: Math.round(h + pad * 2) };
}
function __click(el) {
  const r = el.getBoundingClientRect();
  const opt = { bubbles: true, cancelable: true, button: 0,
    clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2),
    pointerId: 1, isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerdown", opt));
  el.dispatchEvent(new MouseEvent("mousedown", opt));
  el.dispatchEvent(new PointerEvent("pointerup", opt));
  el.dispatchEvent(new MouseEvent("mouseup", opt));
  el.dispatchEvent(new MouseEvent("click", opt));
}
function __type(el, value) {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
function __rows() {
  return [...document.querySelectorAll(".tmix-row")].map((row) => [...row.querySelectorAll("button")].map((b) => ({
    text: b.textContent, cls: b.className,
  })));
}
`;

const results = [];
async function shot(name, clip) {
  await sleep(250);
  const s = await cdp("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: true,
    clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 },
  });
  const out = path.join(OUT, name);
  fs.writeFileSync(out, Buffer.from(s.data, "base64"));
  return out;
}
async function run(label, body) {
  const value = await evaluate(`(async () => {\n${PREAMBLE}\n${body}\n})()`);
  results.push({ step: label, ...value });
  console.log(`✔ ${label}\n   ${JSON.stringify(value)}`);
  return value;
}

// ---------------------------------------------------------------- 1. 建节点
const created = await run(
  "建 3 框节点：控件顺序 / 显隐 / DOM 行",
  `
app.graph.clear();
const n = LiteGraph.createNode("StringMixer");
app.graph.add(n);
n.pos = [0, 0];
window.__n = n;
await __wait(1800);
const rows = __rows();
return {
  widgetOrder: n.widgets.map((w) => w.name),
  hidden: n.widgets.filter((w) => w.hidden).map((w) => w.name),
  serialized: n.widgets.filter((w) => w.serialize !== false).map((w) => w.name),
  rows,
  textareas: document.querySelectorAll(".tmix-row").length ? [...document.querySelectorAll("textarea.comfy-multiline-input")].map(t => t.placeholder) : [],
  sepValue: document.querySelector(".tmix-sep-input")?.value,
  sepLabel: document.querySelector(".tmix-sep-label")?.textContent,
  size: [...n.size],
};
`,
);

// ---------------------------------------------------------------- 1b. 空节点截图（占位提示）
const clipFresh = await run("算包围盒（空节点）", `return __place(window.__n, 24);`);
await shot("text-mix-node-fresh.png", clipFresh);

// ---------------------------------------------------------------- 2. 敲字 / 点开关 / 改分隔符
const interact = await run(
  "敲字 + 点第 2 格开关 + 改分隔符 + 点打开面板",
  `
const n = window.__n;
const tas = [...document.querySelectorAll("textarea.comfy-multiline-input")];
__type(tas[0], "masterpiece, best quality");
__type(tas[1], "1girl, blue hair");
__type(tas[2], "cinematic lighting");
await __wait(300);
const toggles = [...document.querySelectorAll(".tmix-toggle")];
__click(toggles[1]);
await __wait(300);
const sep = document.querySelector(".tmix-sep-input");
__type(sep, " | ");
await __wait(200);
// 打开面板按钮：现在是 iframe 覆盖层（面板本体在 /text_mix/panel）
__click(document.querySelector(".tmix-panel"));
await __wait(800);
const __host = document.querySelector("#tmix-panel-host");
const __frame = document.querySelector("#tmix-panel-frame");
const opened = { host: !!__host, display: __host ? getComputedStyle(__host).display : null, src: __frame ? __frame.getAttribute("src") : null };
if (__host) __host.style.display = "none"; // 收起，别挡后面的截图
return {
  box1: __widget(n, "box_1").value,
  box2: __widget(n, "box_2").value,
  box3: __widget(n, "box_3").value,
  enable2: __widget(n, "enable_2").value,
  toggleTexts: toggles.map((b) => b.textContent),
  toggleCls: toggles.map((b) => b.className),
  separator: __widget(n, "separator").value,
  opened,
};
`,
);

// ---------------------------------------------------------------- 2b. 5 框 / 7 框版
const family = await run(
  "5 框 / 7 框版：行数、隐藏控件、序列化长度",
  `
const out = {};
for (const type of ["StringMixer5", "StringMixer7"]) {
  app.graph.clear();
  const m = LiteGraph.createNode(type);
  app.graph.add(m);
  m.pos = [0, 0];
  await __wait(1200);
  out[type] = {
    rows: document.querySelectorAll(".tmix-row").length,
    hidden: m.widgets.filter((w) => w.hidden).map((w) => w.name).length,
    serializable: m.widgets.filter((w) => w.serialize !== false).map((w) => w.name).length,
    size: [...m.size],
  };
  window.__last = m;
}
app.graph.clear();
window.__n2 = null;
return out;
`,
);

// 回到 3 框节点以便后面两步用（2 步里用的是 window.__n，已随 graph.clear 一起被清掉；重建一份）
const reset = await run(
  "重建 3 框并填值（给后面序列化 / 迁移用）",
  `
app.graph.clear();
const n = LiteGraph.createNode("StringMixer");
app.graph.add(n);
n.pos = [0, 0];
window.__n = n;
await __wait(1200);
const tas = [...document.querySelectorAll("textarea.comfy-multiline-input")];
__type(tas[0], "masterpiece, best quality");
__type(tas[1], "1girl, blue hair");
__type(tas[2], "cinematic lighting");
__wait(200);
const toggles = [...document.querySelectorAll(".tmix-toggle")];
__click(toggles[1]);
await __wait(300);
const sep = document.querySelector(".tmix-sep-input");
__type(sep, " | ");
await __wait(200);
return { sep: __widget(n, "separator").value, enable2: __widget(n, "enable_2").value };
`,
);

const clip = await run("算包围盒", `return __place(window.__n, 24);`);
const shotPath = await shot("text-mix-node.png", clip);
console.log(`shot: ${shotPath}`);

// ---------------------------------------------------------------- 3. 序列化
const serialized = await run(
  "node.serialize()：widgets_values 仍是 [box1, en1, ...] + separator",
  `
const n = window.__n;
const s = n.serialize();
return { widgets_values: s.widgets_values, hasNamed: !!s.widgets_values_named,
         named: s.widgets_values_named ? Object.keys(s.widgets_values_named) : null };
`,
);

// ---------------------------------------------------------------- 4. 旧工作流迁移
const migrated = await run(
  "旧版工作流（input_string 还是文本框）载入后的值",
  `
app.graph.clear();
const legacy = {
  last_node_id: 1, last_link_id: 0,
  nodes: [{
    id: 1, type: "StringMixer", pos: [0, 0], size: [420, 400], flags: {}, order: 0, mode: 0,
    inputs: [],
    outputs: [{ name: "string", type: "STRING", links: [], localized_name: "string" }],
    properties: {},
    widgets_values: ["OLD HEAD", "b1", true, "b2", false, "b3", true, " / "],
  }],
  links: [], groups: [], config: {}, extra: {}, version: 0.4,
};
await app.loadGraphData(legacy);
await __wait(1500);
const n = app.graph.getNodeById(1);
window.__n = n;
return {
  box1: __widget(n, "box_1").value,
  box2: __widget(n, "box_2").value,
  box3: __widget(n, "box_3").value,
  enable1: __widget(n, "enable_1").value,
  enable2: __widget(n, "enable_2").value,
  enable3: __widget(n, "enable_3").value,
  separator: __widget(n, "separator").value,
  toggleTexts: [...document.querySelectorAll(".tmix-toggle")].map((b) => b.textContent),
  sepShown: document.querySelector(".tmix-sep-input")?.value,
};
`,
);

const clip2 = await run("算包围盒2", `return __place(window.__n, 24);`);
const shot2 = await shot("text-mix-legacy-loaded.png", clip2);
console.log(`shot: ${shot2}`);

// ---------------------------------------------------------------- 5. 新格式重载（往返）
const roundtrip = await run(
  "新格式工作流保存 → 重新载入后值保持",
  `
const n = window.__n;
const saved = n.serialize();
saved.widgets_values = null; delete saved.widgets_values;
const plain = JSON.parse(JSON.stringify(saved));
plain.widgets_values = ["x1", false, "x2", true, "x3", false];
app.graph.clear();
const wf = { last_node_id: 1, last_link_id: 0, nodes: [plain], links: [], groups: [], config: {}, extra: {}, version: 0.4 };
await app.loadGraphData(wf);
await __wait(1200);
const m = app.graph.getNodeById(1);
window.__n = m;
return {
  box1: __widget(m, "box_1").value, box3: __widget(m, "box_3").value,
  en1: __widget(m, "enable_1").value, en3: __widget(m, "enable_3").value,
  toggles: [...document.querySelectorAll(".tmix-toggle")].map((b) => b.textContent),
};
`,
);

console.log("\n=== 汇总 ===");
console.log(JSON.stringify(results, null, 1));
ws.close();
edge.kill();
