// README 面板截图：节点里点「打开面板」→ iframe 面板的 3 张图
//   docs/images/15-text-mix-panel.png        画师页（选中 Dairi，右侧详情）
//   docs/images/16-text-mix-panel-llm.png    配置LLM 页（连通测试绿灯）
//   docs/images/17-text-mix-editor.png       LLM提示词编辑器（一轮对话）
// 用法：node tools/shots/shoot_panel.mjs   （先启动 ComfyUI；LLM 截图需要 settings.json 里已配好可用的配置）
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const OUT = path.join(ROOT, "docs", "images");
const APP = process.env.COMFY_URL || "http://127.0.0.1:8199";
const PORT = Number(process.env.CDP_PORT || 9432);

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

const profile = path.join(HERE, ".profile-panel");
const edge = spawn(findEdge(), ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "--window-size=1600,1000", APP], { stdio: "ignore" });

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
let seq = 0; const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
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
await cdp("Runtime.enable"); await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

let ready = false;
for (let i = 0; i < 90; i++) {
  ready = await evaluate("!!(window.app && window.app.graph && window.LiteGraph)").catch(() => false);
  if (ready) break;
  await sleep(1000);
}
if (!ready) throw new Error("page not ready");

const PREAMBLE = `
const __wait = (ms) => new Promise((r) => setTimeout(r, ms));
const __widget = (node, name) => (node.widgets || []).find((w) => w && w.name === name);
const __fw = () => document.querySelector("#tmix-panel-frame")?.contentWindow;
const __fd = () => document.querySelector("#tmix-panel-frame")?.contentDocument;
const __feval = (expr) => __fw().eval(expr);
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
`;

async function shot(name) {
  const s = await cdp("Page.captureScreenshot", { format: "png" });
  const out = path.join(OUT, name);
  fs.writeFileSync(out, Buffer.from(s.data, "base64"));
  console.log("✔", name, fs.statSync(out).size, "bytes");
}
async function run(label, body) {
  const v = await evaluate(`(async () => {\n${PREAMBLE}\n${body}\n})()`);
  console.log("· " + label, JSON.stringify(v).slice(0, 300));
  return v;
}

// 1) 建节点 + 打开面板
await run("open", `
app.graph.clear();
const n = LiteGraph.createNode("StringMixer");
app.graph.add(n);
n.pos = [160, 160];
await __wait(1400);
__widget(n, "box_1").value = "masterpiece, best quality, 1girl, standing, white shirt, blue skirt, classroom";
__widget(n, "box_2").value = "";
__widget(n, "box_3").value = "";
document.querySelector(".tmix-panel").click();
await __until(() => __fw() && __fw().artists && __fw().artists.length > 40000, 30000);
await __until(() => __feval("state.preview").length > 10, 8000);
await __wait(500);
return { ok: !!__fw(), tabs: [...__fd().querySelectorAll(".tab")].map(t => t.textContent.trim()) };
`);

// 2) 画师页：选一张（Dairi）→ 右侧详情（大图 + 名字 + 动作按钮）
await run("artist", `
const cd = __fd();
cd.querySelectorAll(".card")[1].click();
await __wait(1800);
return { detail: cd.querySelector(".detail-name")?.textContent };
`);
await shot("15-text-mix-panel.png");

// 3) 配置LLM：切到服装 tab → 侧栏 配置LLM → 连通测试绿灯
await run("llm", `
const cd = __fd();
[...cd.querySelectorAll(".tab")].find(t => t.textContent.trim() === "服装").click();
await __wait(300);
cd.querySelector('.side-btn[data-page="llm"]').click();
await __wait(400);
cd.querySelector("#llm-test").click();
const ok = await __until(() => cd.querySelector("#llm-dot").className.includes("llm-ok"), 120000, 300);
await __wait(300);
return { ok: !!ok, msg: cd.querySelector("#llm-testmsg").textContent.slice(0, 60) };
`);
await shot("16-text-mix-panel-llm.png");

// 4) LLM提示词编辑器：发一轮
await run("editor", `
const cd = __fd();
cd.querySelector('.tab[data-tab="editor"]').click();
await __wait(400);
__fset("#ed-input", "把姿势改成坐在椅子上，其他不变");
cd.querySelector("#ed-send").click();
const got = await __until(() => cd.querySelectorAll(".ed-round:not(.ed-pending)").length >= 1, 180000, 400);
await __wait(400);
return { got: !!got, meta: cd.querySelector(".ed-meta")?.textContent.slice(0, 60) };
`);
await shot("17-text-mix-editor.png");

ws.close(); edge.kill();
process.exit(0);
