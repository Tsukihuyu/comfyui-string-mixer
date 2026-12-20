// Text Mix 面板 · 识图提取验证（无头 Edge + CDP，连本机 ComfyUI 8199）
//
// 用法：node tools/shots/verify_vision.mjs
// 前提：8199 实例在跑；「配置LLM」当前配置指向支持多模态（能看图）的模型
// 环境变量：
//   COMFY_URL           默认 http://127.0.0.1:8199
//   CDP_PORT            默认 9432
//   VISION_TEST_IMAGE   上传用的图片（默认任务目录 fixture-768.jpg，没有就不带图）
//   SHOT_OUT            截图/报告输出目录（默认 任务目录 string-mixer-vision-extract）
//   TEXT_MIX_USER_DIR   设了才做 settings.json 磁盘断言
//
// 流程：建节点 → 打开面板 → 服装 tab → ＋ 新建表单
//       → 无图点识图按钮 → toast「先上传预览图」
//       → 上传夹具图（jpg，无内嵌 positive）→ 识图→TAGS → 撤销 → 识图→自然语言
//       → 配置LLM 页：4 个提示词框（含【识图】两个）+ 多模态提醒 + 改/恢复默认
//       → 抓 Network 请求体断言 content 数组（text + image_url data:image/jpeg）

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const TASK_DIR = path.resolve(ROOT, "../string-mixer-vision-extract");
const OUT = process.env.SHOT_OUT || TASK_DIR;
const APP = process.env.COMFY_URL || "http://127.0.0.1:8199";
const PORT = Number(process.env.CDP_PORT || 9432);
const IMG_PATH =
  process.env.VISION_TEST_IMAGE ||
  (fs.existsSync(path.join(TASK_DIR, "fixture-768.jpg")) ? path.join(TASK_DIR, "fixture-768.jpg") : "");
const USER_DIR = process.env.TEXT_MIX_USER_DIR || "";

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
const profile = path.join(HERE, ".profile-vision");
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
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
const visionBodies = [];
const nameBodies = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.method === "Runtime.exceptionThrown") errors.push(String(msg.params.exceptionDetails?.exception?.description || JSON.stringify(msg.params.exceptionDetails)).slice(0, 300));
  if (msg.method === "Network.requestWillBeSent") {
    const rq = msg.params.request || {};
    if (rq.url && rq.url.includes("/text_mix/llm/name") && rq.postData) {
      try {
        const b = JSON.parse(rq.postData);
        nameBodies.push({ keys: Object.keys(b).sort(), textLen: (b.text || "").length, textHead: (b.text || "").slice(0, 60), model: b.model });
      } catch {}
    }
    if (rq.url && rq.url.includes("/text_mix/llm/vision") && rq.postData) {
      try {
        const b = JSON.parse(rq.postData);
        visionBodies.push({
          keys: Object.keys(b).sort(),
          kind: b.kind,
          model: b.model,
          promptLen: (b.prompt || "").length,
          promptHasNSFW: (b.prompt || "").includes("NSFW"),
          promptHead: (b.prompt || "").slice(0, 40),
          imagePrefix: String(b.image || "").slice(0, 30),
          imageLen: String(b.image || "").length,
        });
      } catch {}
    }
  }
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
function __fileFromB64(sel, b64, name) {
  const fw = __fw(), fd = __fd();
  const el = fd.querySelector(sel);
  if (!el) return false;
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const f = new fw.File([arr], name, { type: "image/jpeg" });
  const dt = new fw.DataTransfer();
  dt.items.add(f);
  el.files = dt.files;
  el.dispatchEvent(new fw.Event("change", { bubbles: true }));
  return true;
}
`;

const report = { steps: {} };
async function run(label, body) {
  const value = await evaluate(`(async () => {\n${PREAMBLE}\n${body}\n})()`);
  report.steps[label] = value;
  console.log(`✔ ${label}\n   ${JSON.stringify(value).slice(0, 800)}`);
  return value;
}
async function shot(name) {
  const s = await cdp("Page.captureScreenshot", { format: "png" });
  const out = path.join(OUT, name);
  fs.writeFileSync(out, Buffer.from(s.data, "base64"));
  return out;
}

// ---------------------------------------------------------------- 1. 建节点 + 打开面板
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
return {
  artists: __feval("artists.length"),
  libs: __feval("libs.map(l => l.id + ':' + l.name).join(',')"),
  boxKey: __feval("BOX_KEY"),
};
`);

// ---------------------------------------------------------------- 2. 服装 tab → ＋ 新建表单 → 识图按钮存在 + title 提醒
await run("2_form_buttons", `
const cd = __fd();
[...cd.querySelectorAll(".tab")].find(t => t.textContent.trim() === "服装").click();
await __wait(300);
__fclick('.side-btn[data-page="all"]');
await __wait(300);
cd.querySelector(".addcard").click();
await __wait(400);
const vn = cd.querySelector("#c-vis-nat"), vt = cd.querySelector("#c-vis-tags");
return {
  formShown: !!cd.querySelector("#c-save"),
  natLabel: vn ? vn.textContent : null,
  tagsLabel: vt ? vt.textContent : null,
  natTitle: vn ? vn.title : null,
  tagsTitle: vt ? vt.title : null,
  hasLLMButtons: !!cd.querySelector("#c-llm-nat") && !!cd.querySelector("#c-llm-tags"),
};
`);
await shot("vision-01-form.png");

// ---------------------------------------------------------------- 3. 没图就点 → toast「先上传预览图」
await run("3_click_without_image", `
const cd = __fd();
cd.querySelector("#c-vis-tags").click();
await __wait(200);
return { toast: cd.querySelector("#toast").textContent };
`);

// ---------------------------------------------------------------- 4. 上传夹具图（外部图：jpg，无内嵌 positive）
if (IMG_PATH) {
  const b64 = fs.readFileSync(IMG_PATH).toString("base64");
  await run("4_upload", `
const cd = __fd();
cd.querySelector("#c-upload").click();
await __wait(200);
const ok = __fileFromB64("#c-file-input", ${JSON.stringify(b64)}, "fixture-768.jpg");
const up = await __until(() => String(__feval("(uiOf(activeLib()).draft || {}).image || ''")).startsWith("data:image/"), 20000, 300);
if (!up) return { ok, uploaded: false, toast: cd.querySelector("#toast").textContent };
await __wait(400);
return {
  ok, uploaded: true,
  imagePrefix: __feval("uiOf(activeLib()).draft.image.slice(0, 30)"),
  imageLen: __feval("uiOf(activeLib()).draft.image.length"),
  positive: __feval("uiOf(activeLib()).draft.positive || ''"),
  metaPositive: __feval("uiOf(activeLib()).draft.metaPositive || null"),
  toast: cd.querySelector("#toast").textContent,
  previewImg: !!cd.querySelector(".cpreview img"),
  visBtnsExist: !!cd.querySelector("#c-vis-nat") && !!cd.querySelector("#c-vis-tags"),
};
`);
  await shot("vision-02-form-uploaded.png");
} else {
  report.steps["4_upload"] = "skipped（没有 VISION_TEST_IMAGE / fixture-768.jpg）";
  console.log("skipped 4_upload");
}

// ---------------------------------------------------------------- 5. 识图 → TAGS（真发 x1-proxy 的 Qwen4）→ 名字栏留空 → 自动取名
await run("5_vision_tags", `
const cd = __fd();
const t0 = Date.now();
cd.querySelector("#c-vis-tags").click();
const got = await __until(() => (cd.querySelector("#c-tags")?.value || "").length > 0, 300000, 500);
const named = await __until(() => (cd.querySelector("#c-name")?.value || "").length > 0, 120000, 300);
return {
  got: !!got,
  named: !!named,
  ms: Date.now() - t0,
  tags: cd.querySelector("#c-tags").value,
  name: cd.querySelector("#c-name").value,
  toast: cd.querySelector("#toast").textContent,
};
`);
await shot("vision-03-tags.png");

// ---------------------------------------------------------------- 5b. 撤销 toast → #c-tags 回空，自动取的名字也清回空
await run("5b_undo", `
const cd = __fd();
const act = cd.querySelector("#toast .toast-act");
if (!act) return { hasUndo: false, toast: cd.querySelector("#toast").textContent };
act.click();
await __wait(300);
return { hasUndo: true, tagsAfterUndo: cd.querySelector("#c-tags").value, nameAfterUndo: cd.querySelector("#c-name").value, toast: cd.querySelector("#toast").textContent };
`);

// ---------------------------------------------------------------- 6. 识图 → 自然语言 → 名字栏空 → 再次自动取名
await run("6_vision_natural", `
const cd = __fd();
const t0 = Date.now();
cd.querySelector("#c-vis-nat").click();
const got = await __until(() => (cd.querySelector("#c-natural")?.value || "").length > 0, 300000, 500);
const named = await __until(() => (cd.querySelector("#c-name")?.value || "").length > 0, 120000, 300);
return {
  got: !!got,
  named: !!named,
  ms: Date.now() - t0,
  natural: cd.querySelector("#c-natural").value,
  name: cd.querySelector("#c-name").value,
  toast: cd.querySelector("#toast").textContent,
};
`);
await shot("vision-04-natural.png");

// ---------------------------------------------------------------- 6b. 名字栏已有内容 → 再提取也不自动改名
await run("6b_name_kept", `
const cd = __fd();
const before = cd.querySelector("#c-name").value;
const old = cd.querySelector("#toast").textContent;
cd.querySelector("#c-vis-tags").click();
const done = await __until(() => { const t = cd.querySelector("#toast").textContent; return t !== old && t.includes("已识图提取为"); }, 300000, 300);
return { done: !!done, nameBefore: before, nameAfter: cd.querySelector("#c-name").value, same: before === cd.querySelector("#c-name").value, toast: cd.querySelector("#toast").textContent };
`);

// ---------------------------------------------------------------- 6c. 文字版提取（LLM从提示词）同样触发自动取名
await run("6c_text_extract_named", `
const cd = __fd();
const ni = cd.querySelector("#c-name");
ni.value = ""; ni.dispatchEvent(new (__fw().Event)("input", { bubbles: true }));
__fset("#c-pos", "1girl, sailor collar, brown plaid pleated skirt, classroom, standing");
const old = cd.querySelector("#toast").textContent;
cd.querySelector("#c-llm-tags").click();
const done = await __until(() => { const t = cd.querySelector("#toast").textContent; return t !== old && t.includes("已提取为"); }, 300000, 300);
return { done: !!done, name: cd.querySelector("#c-name").value, tags: cd.querySelector("#c-tags").value, toast: cd.querySelector("#toast").textContent };
`);

// ---------------------------------------------------------------- 7. 配置LLM 页：4 个提示词框 + 【识图】标签 + 多模态提醒
await run("7_llm_page_prompts", `
const cd = __fd();
__fclick('.side-btn[data-page="llm"]');
await __wait(500);
const vals = (sel) => cd.querySelector(sel)?.value || "";
const labels = [...cd.querySelectorAll(".llm-pt-label")].map(e => e.textContent);
const hint = cd.querySelector(".llm-pt-hint")?.textContent || "";
return {
  title: cd.querySelector(".llm-pt-title")?.textContent,
  labels,
  ids: ["#llm-pt-tags", "#llm-pt-natural", "#llm-pt-imgtags", "#llm-pt-imgnatural"].map(s => !!cd.querySelector(s)),
  imgTagsHasNSFW: vals("#llm-pt-imgtags").includes("NSFW"),
  imgNaturalHasNSFW: vals("#llm-pt-imgnatural").includes("NSFW"),
  imgTagsHasInputPlaceholder: vals("#llm-pt-imgtags").includes("{{input}}"),
  hintHasMultimodal: hint.includes("多模态"),
  hint: hint.slice(0, 200),
};
`);
await shot("vision-05-llm-page.png");

// ---------------------------------------------------------------- 7b. 改识图提示词 → 自动存盘；7c. 恢复默认（四个一起回）
await run("7b_prompt_edit", `
const cd = __fd();
const ta = cd.querySelector("#llm-pt-imgtags");
ta.value = ta.value + "\\nAPPEND-TEST";
ta.dispatchEvent(new (__fw().Event)("input", { bubbles: true }));
await __wait(900);
return {
  inMem: (__feval("settings.prompts.outfit.imgTags") || "").endsWith("APPEND-TEST"),
  imgNaturalUntouched: !(__feval("settings.prompts.outfit.imgNatural") || "").includes("APPEND-TEST"),
};
`);
await sleep(600);
if (USER_DIR) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(USER_DIR, "settings.json"), "utf8")); } catch {}
  const p = st?.prompts?.outfit || {};
  report.steps["7b_disk"] = {
    hasImgTags: typeof p.imgTags === "string" && p.imgTags.endsWith("APPEND-TEST"),
    imgNaturalHasNSFW: (p.imgNatural || "").includes("NSFW"),
    tagsHasPlaceholder: (p.tags || "").includes("{{input}}"),
  };
  console.log("✔ 7b_disk", JSON.stringify(report.steps["7b_disk"]));
} else {
  report.steps["7b_disk"] = "skipped（没设 TEXT_MIX_USER_DIR）";
}
await run("7c_reset_default", `
const cd = __fd();
cd.querySelector("#llm-pt-reset").click();
await __wait(300);
const ok = cd.querySelector(".dlgbox-ok");
if (!ok) return { dialog: false };
ok.click();
await __wait(800);
const t = cd.querySelector("#llm-pt-imgtags")?.value || "";
return { dialog: true, restored: t.includes("NSFW") && !t.includes("APPEND-TEST"), imgNaturalHasNSFW: (cd.querySelector("#llm-pt-imgnatural")?.value || "").includes("NSFW") };
`);

// ---------------------------------------------------------------- 8. 抓到的 /text_mix/llm/vision 请求体
report.steps["8_network"] = visionBodies;
console.log("✔ 8_network", JSON.stringify(visionBodies).slice(0, 800));
report.steps["8b_name_network"] = nameBodies;
console.log("✔ 8b_name_network", JSON.stringify(nameBodies).slice(0, 800));

report.errors = errors.slice(0, 8);
fs.writeFileSync(path.join(OUT, "vision_report.json"), JSON.stringify(report, null, 2));
console.log("\nDONE. errors:", JSON.stringify(report.errors));
ws.close(); edge.kill();
process.exit(0);
