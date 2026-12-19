// Text Mix 面板 × 节点 整合验证（无头 Edge + CDP，连本机 ComfyUI 8199）
//
// 用法：node tools/shots/verify_text_mix_panel.mjs
// 流程：建节点 → 点「打开面板」→ iframe 里玩画师页（选中/插入回节点框）→ 自定义品类存取（写盘）
//       → 配置LLM（x1-proxy / Qwen4）→ 连通测试 → LLM 提取 → 提示词编辑器 → 关/重开 / 换框
// 截图落 .verify/，报告落 .verify/text_mix_panel_report.json

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = process.env.SHOT_OUT || path.join(ROOT, ".verify");
const APP = process.env.COMFY_URL || "http://127.0.0.1:8199";
const PORT = Number(process.env.CDP_PORT || 9431);
// 可选：user/prompt-workshop 目录（设了才做磁盘断言）
const USER_DIR = process.env.TEXT_MIX_USER_DIR || "";

function readEnvFile(p) {
  const out = {};
  try {
    for (const line of fs.readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
  return out;
}
// 可选：LLM 自测端点（不给就跳过 LLM 三步）
//   TEXT_MIX_TEST_URL / TEXT_MIX_TEST_MODEL / TEXT_MIX_TEST_KEY
//   或 TEXT_MIX_TEST_ENV_FILE + TEXT_MIX_TEST_ENV_NAME（从 .env 读 key）
const TEST_URL = process.env.TEXT_MIX_TEST_URL || "";
const TEST_MODEL = process.env.TEXT_MIX_TEST_MODEL || "";
const TEST_KEY =
  process.env.TEXT_MIX_TEST_KEY ||
  (process.env.TEXT_MIX_TEST_ENV_FILE
    ? readEnvFile(process.env.TEXT_MIX_TEST_ENV_FILE)[process.env.TEXT_MIX_TEST_ENV_NAME || "API_KEY"] || ""
    : "");
const HAVE_LLM = !!(TEST_URL && TEST_KEY);

function findEdge() {
  const root = "C:/Program Files (x86)/Microsoft/EdgeCore";
  try {
    const vs = fs.readdirSync(root).filter((n) => /^\d+\./.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (let i = vs.length - 1; i >= 0; i--) {
      const p = `${root}/${vs[i]}/msedge.exe`;
      if (fs.existsSync(p)) return p;
    }
  } catch {}
  return "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
}

fs.mkdirSync(OUT, { recursive: true });
const profile = path.join(HERE, ".profile-verify");
const edge = spawn(findEdge(), ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1700,1300", APP], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function target() {
  for (let i = 0; i < 90; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === "page" && t.url.includes(APP));
      if (page) return page;
    } catch {}
    await sleep(500);
  }
  throw new Error("no page");
}
const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.method === "Runtime.exceptionThrown") errors.push(String(msg.params.exceptionDetails?.exception?.description || JSON.stringify(msg.params.exceptionDetails)).slice(0, 300));
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  msg.error ? p.rej(new Error(JSON.stringify(msg.error))) : p.res(msg.result);
};
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
async function evaluate(expression) {
  const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
await cdp("Runtime.enable"); await cdp("Page.enable"); await cdp("Network.enable");
await cdp("Network.setCacheDisabled", { cacheDisabled: true });
await cdp("Emulation.setDeviceMetricsOverride", { width: 1700, height: 1300, deviceScaleFactor: 1.5, mobile: false });

let ready = false;
for (let i = 0; i < 90; i++) {
  ready = await evaluate("!!(window.app && window.app.graph && window.LiteGraph)").catch(() => false);
  if (ready) break;
  await sleep(1000);
}
if (!ready) throw new Error("ComfyUI page not ready");
console.log("attached:", page.url);

const PREAMBLE = `
const __wait = (ms) => new Promise((r) => setTimeout(r, ms));
const __widget = (node, name) => (node.widgets || []).find((w) => w && w.name === name);
const __fw = () => document.querySelector("#tmix-panel-frame")?.contentWindow;
const __fd = () => document.querySelector("#tmix-panel-frame")?.contentDocument;
const __feval = (expr) => __fw().eval(expr);
const __fclick = (sel) => { const el = __fd()?.querySelector(sel); if (!el) return false; el.click(); return true; };
const __fset = (sel, val) => { const el = __fd()?.querySelector(sel); if (!el) return false; el.value = val; el.dispatchEvent(new (__fw().Event)("input", { bubbles: true })); return true; };
async function __until(fn, ms = 15000, step = 200) {
  const t0 = Date.now();
  for (;;) {
    let v = false;
    try { v = fn(); } catch {}
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await __wait(step);
  }
}
function __click(el) {
  const r = el.getBoundingClientRect();
  const opt = { bubbles: true, cancelable: true, button: 0, clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2), pointerId: 1, isPrimary: true };
  el.dispatchEvent(new PointerEvent("pointerdown", opt));
  el.dispatchEvent(new MouseEvent("mousedown", opt));
  el.dispatchEvent(new PointerEvent("pointerup", opt));
  el.dispatchEvent(new MouseEvent("mouseup", opt));
  el.dispatchEvent(new MouseEvent("click", opt));
}
`;

const report = { steps: {} };
async function run(label, body) {
  const value = await evaluate(`(async () => {\n${PREAMBLE}\n${body}\n})()`);
  report.steps[label] = value;
  console.log(`✔ ${label}\n   ${JSON.stringify(value).slice(0, 600)}`);
  return value;
}
async function shot(name) {
  const s = await cdp("Page.captureScreenshot", { format: "png" });
  const out = path.join(OUT, name);
  fs.writeFileSync(out, Buffer.from(s.data, "base64"));
  return out;
}

// ---------------------------------------------------------------- 1. 建节点 + 打开面板（iframe 起来、bootstrap 到位、boxKey、预览=节点框文本）
await run("1_open_panel", `
app.graph.clear();
const n = LiteGraph.createNode("StringMixer");
app.graph.add(n);
n.pos = [200, 220];
window.__n = n;
await __wait(1500);
__widget(n, "box_1").value = "masterpiece, best quality";
__click(document.querySelector(".tmix-panel"));
await __until(() => __fw() && __fw().artists && __fw().artists.length > 40000, 30000);
await __until(() => __fw() && __feval("state.preview") === "masterpiece, best quality", 8000);
const host = document.querySelector("#tmix-panel-host");
return {
  hostDisplay: host ? getComputedStyle(host).display : null,
  frameSrc: document.querySelector("#tmix-panel-frame")?.getAttribute("src"),
  artists: __feval("artists.length"),
  characters: __feval("characters.length"),
  libs: __feval("libs.map(l => l.id + ':' + l.name).join(',')"),
  boxKey: __feval("BOX_KEY"),
  preview: __feval("state.preview"),
  tabs: [...__fd().querySelectorAll(".tab")].map(t => t.textContent.trim()),
};
`);
await shot("panel-01-open.png");

// ---------------------------------------------------------------- 2. 画师页：选一张 → 插入到光标后 → 节点框被回写（父窗口 widget）
await run("2_artist_insert", `
const cd = __fd();
cd.querySelectorAll(".card")[1].click();
await __wait(400);
const detailName = cd.querySelector(".detail-name")?.textContent;
__fclick("#d-insert");
await __wait(500);
return {
  detailName,
  previewInFrame: __feval("state.preview"),
  boxWidget: __widget(window.__n, "box_1").value,
  same: __feval("state.preview") === __widget(window.__n, "box_1").value,
};
`);

// ---------------------------------------------------------------- 3. 自定义品类：加一条 → 写盘 → 删掉（disk check 在 node 侧）
await run("3_custom_add", `
const cd = __fd();
[...cd.querySelectorAll(".tab")].find(t => t.textContent.trim() === "服装").click();
await __wait(400);
cd.querySelector(".addcard").click();
await __wait(300);
__fset("#c-name", "整合测试条目");
__fset("#c-pos", "1girl, sailor collar, brown plaid pleated skirt, classroom");
cd.querySelector("#c-save").click();
await __wait(1200);
return { cards: cd.querySelectorAll(".customcard").length, items: __feval("libs.find(l => l.id === 'outfit').items.length") };
`);
if (USER_DIR) {
  const p = path.join(USER_DIR, "outfit", "items.json");
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(p, "utf8")); } catch {}
  report.steps["3_custom_disk"] = { exists: !!doc, items: doc?.items?.length ?? 0, name: doc?.items?.[0]?.name ?? null };
  console.log("✔ 3_custom_disk", JSON.stringify(report.steps["3_custom_disk"]));
} else {
  report.steps["3_custom_disk"] = "skipped（没设 TEXT_MIX_USER_DIR）";
}
await run("3_custom_delete", `
const cd = __fd();
cd.querySelector(".customcard").click();
await __wait(300);
cd.querySelector("#c-del").click();
await __wait(250);
cd.querySelector(".dlgbox-ok").click();
await __wait(1000);
return { cards: cd.querySelectorAll(".customcard").length };
`);
if (USER_DIR) {
  const p = path.join(USER_DIR, "outfit", "items.json");
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(p, "utf8")); } catch {}
  report.steps["3_custom_disk_after_delete"] = { items: doc?.items?.length ?? -1 };
  console.log("✔ 3_custom_disk_after_delete", JSON.stringify(report.steps["3_custom_disk_after_delete"]));
}

// ---------------------------------------------------------------- 4. 配置LLM（x1-proxy / Qwen4）→ 自动存 settings.json → 连通测试
if (HAVE_LLM) {
await run("4_llm_fill", `
__fclick('.side-btn[data-page="llm"]');
await __wait(300);
__fset("#llm-url", ${JSON.stringify(TEST_URL)});
__fset("#llm-model", ${JSON.stringify(TEST_MODEL)});
__fset("#llm-key", ${JSON.stringify(TEST_KEY)});
await __wait(800);
return { llmShown: !__fd().querySelector("#llm-page").hidden, dot: __fd().querySelector("#llm-dot").className };
`);
if (USER_DIR) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(USER_DIR, "settings.json"), "utf8")); } catch {}
  const pr = st?.llm?.profiles?.[0] || {};
  report.steps["4_llm_disk"] = { url: pr.base_url, model: pr.model, hasKey: !!pr.api_key, keyLen: (pr.api_key || "").length, reasoning: pr.reasoning, max_tokens: pr.max_tokens };
  console.log("✔ 4_llm_disk", JSON.stringify(report.steps["4_llm_disk"]));
}
await run("4_llm_test", `
__fclick("#llm-test");
const ok = await __until(() => { const c = __fd().querySelector("#llm-dot").className; return c.includes("llm-ok") || c.includes("llm-fail"); }, 120000, 300);
return { dot: __fd().querySelector("#llm-dot").className, msg: __fd().querySelector("#llm-testmsg").textContent };
`);
await shot("panel-02-llm.png");

// ---------------------------------------------------------------- 5. LLM 提取（服装条目：positive → tags）
await run("5_extract", `
const cd = __fd();
[...cd.querySelectorAll(".tab")].find(t => t.textContent.trim() === "服装").click();
await __wait(200);
__fclick('.side-btn[data-page="all"]');
await __wait(400);
cd.querySelector(".addcard").click();
await __wait(300);
__fset("#c-name", "LLM提取测试");
__fset("#c-pos", "1girl, sailor collar, brown plaid pleated skirt, classroom, standing");
cd.querySelector("#c-llm-tags").click();
const got = await __until(() => (cd.querySelector("#c-tags")?.value || "").length > 0, 180000, 400);
return { got: !!got, tags: cd.querySelector("#c-tags").value, toast: cd.querySelector("#toast").textContent };
`);

// ---------------------------------------------------------------- 6. 提示词编辑器（x1-proxy 的 Qwen4）
await run("6_editor", `
const cd = __fd();
[...cd.querySelectorAll(".tab")].find(t => t.getAttribute("data-tab") === "editor").click();
await __wait(400);
const model = cd.querySelector("#ed-model").textContent;
const sysOk = cd.querySelector("#ed-system").value.includes("【中文版】");
__fset("#ed-input", "把姿势改成坐在椅子上，其他不变");
cd.querySelector("#ed-send").click();
const got = await __until(() => cd.querySelectorAll(".ed-round:not(.ed-pending)").length >= 1, 180000, 400);
return {
  model, sysOk, got: !!got,
  rounds: cd.querySelectorAll(".ed-round").length,
  meta: cd.querySelector(".ed-meta")?.textContent.slice(0, 80),
  preview: __feval("state.preview").slice(0, 120),
  boxWidget: __widget(window.__n, "box_1").value.slice(0, 120),
  same: __feval("state.preview") === __widget(window.__n, "box_1").value,
};
`);
await shot("panel-03-editor.png");
} else {
  report.steps["4-6_llm"] = "skipped（没设 TEXT_MIX_TEST_URL / KEY）";
}

// ---------------------------------------------------------------- 7. 关面板 → 隐藏；重开 → 还在；换第 2 格 → boxKey 切换
await run("7_close_reopen_box2", `
const cd = __fd();
cd.querySelector("#close-btn").click();
await __wait(300);
const hiddenAfterClose = getComputedStyle(document.querySelector("#tmix-panel-host")).display === "none";
__click(document.querySelectorAll(".tmix-panel")[0]);
await __wait(400);
const shownAgain = getComputedStyle(document.querySelector("#tmix-panel-host")).display !== "none";
__widget(window.__n, "box_2").value = "1girl, standing";
__click(document.querySelectorAll(".tmix-panel")[1]);
await __wait(600);
return {
  hiddenAfterClose, shownAgain,
  boxKey2: __feval("BOX_KEY"),
  preview2: __feval("state.preview"),
  expectKey: String(window.__n.id) + ":2",
};
`);

report.errors = errors.slice(0, 8);
fs.writeFileSync(path.join(OUT, "text_mix_panel_report.json"), JSON.stringify(report, null, 2));
console.log("\nDONE. errors:", JSON.stringify(report.errors));
ws.close(); edge.kill();
process.exit(0);
