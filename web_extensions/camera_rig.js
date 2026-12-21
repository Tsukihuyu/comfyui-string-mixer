import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

/* ============================================================================
   Camera Rig —— 天球式相机节点（ComfyUI 正式版）

   状态存 node.rig（运行时）+ properties（持久化），
   排队时通过 graphToPrompt 注入 inputs；预览文本走 /camera_rig/preview，
   所以界面上那行和真正输出那行来自同一个算法。
   ========================================================================== */

const NODE_TYPE = "CameraRig";
const VALS_KEY = "camera_rig_vals";
const CFG_KEY = "camera_rig_cfg";
const VIEW_KEY = "camera_rig_view";

// Nodes 2.0（Vue 渲染）开关：框架把当前渲染器暴露在 LiteGraph.vueNodesMode
function isVueNodes() {
  return !!(typeof window !== "undefined" && window.LiteGraph && window.LiteGraph.vueNodesMode);
}

// 这些是 optional 输入，界面上不占格子，排队时注入
const HIDDEN_INPUTS = [
  "pos_azimuth", "pos_elevation", "pos_distance",
  "lens", "dof", "tilt", "weighted", "weight_mode",
];

const rad = (d) => (d * Math.PI) / 180;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap01 = (v) => (((v + 1) % 2) + 2) % 2 - 1;
const vlen = (a) => Math.hypot(a[0], a[1], a[2]) || 1;
const norm = (a) => [a[0] / vlen(a), a[1] / vlen(a), a[2] / vlen(a)];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/* ------------------------------------------------------- 词表（照 camera_rig.py / v5） */
const ELEV = [
  { key: "bird", name: "鸟瞰", tag: "directly above, aerial view" },
  { key: "high", name: "俯视", tag: "high angle, from above" },
  { key: "eye", name: "平视", tag: "eye level" },
  { key: "low", name: "仰视", tag: "low angle, from below" },
  { key: "worm", name: "虫瞰", tag: "directly below" },
];
const ELEV_GEARS = [0.7, 0.2, -0.2, -0.7];

const DIST = [
  { key: "ecu", name: "特写", tag: "extreme close-up" },
  { key: "cu", name: "近景", tag: "close-up" },
  { key: "medium", name: "中景", tag: "medium shot" },
  { key: "cowboy", name: "牛仔", tag: "cowboy shot" },
  { key: "full", name: "全身", tag: "full body" },
  { key: "wide", name: "远景", tag: "wide shot" },
];
const DIST_GEARS = [0.7, 0.2, 0.0, -0.35, -0.7];

const AZ = [
  { key: "front", name: "正前", tag: "from front" },
  { key: "right", name: "右侧", tag: "from right" },
  { key: "back", name: "正后", tag: "from behind" },
  { key: "left", name: "左侧", tag: "from left" },
];

const LENS = [
  { key: "fisheye", name: "鱼眼", tag: "fisheye" },
  { key: "wide", name: "广角", tag: "wide angle" },
  { key: "normal", name: "标准", tag: "" },
  { key: "tele", name: "长焦", tag: "telephoto lens" },
  { key: "off", name: "关", tag: "" },
];

const DOF = [
  { key: "shallow", name: "浅", tag: "shallow depth of field, bokeh" },
  { key: "mild", name: "轻", tag: "shallow depth of field" },
  { key: "neutral", name: "标准", tag: "" },
  { key: "deep", name: "深", tag: "deep depth of field" },
  { key: "off", name: "关", tag: "" },
];

const VIEW = [{ key: "fix", name: "固定30°" }, { key: "follow", name: "跟随" }];
const FLAGS = [{ key: "tilt", name: "倾斜" }, { key: "weighted", name: "权重" }];
// 「设置」不是开关，是个入口：放进附加组当第三个按钮，参与同一套宽度分配，
// 这样节点拖到最窄也不会和「跟随」叠在一起
const SETTINGS_BTN = { key: "__settings__", name: "设置", dash: true };

const TILT_TAG = "dutch angle";

/* ------------------------------------------------------- 权重常量（照 bsk） */
const W_MIN = 0.1;
const W_MAX = 10.0;
const AZ_BUDGET = 10.0;
const AZ_DEAD_W = 0.2;
const AZ_POLE = 0.9;
const AZ_DEAD_DEG = 5.0;
const ELEV_EXTRA = 11.0;
const EYE_PEAK = 3.0;
const DIST_W = 1.0;
const TILT_W = 1.0;

const fmtW = (w) => clamp(w, W_MIN, W_MAX).toFixed(2);

const elevKey = (y) => {
  for (let i = 0; i < ELEV_GEARS.length; i++) if (y >= ELEV_GEARS[i]) return ELEV[i].key;
  return ELEV[ELEV.length - 1].key;
};
const elevWeight = (y, key) => {
  if (key === "eye") {
    const t = clamp(Math.abs(y) / 0.2, 0, 1);
    return clamp(EYE_PEAK + (1 - EYE_PEAK) * t, W_MIN, W_MAX);
  }
  return clamp(Math.abs(y) * ELEV_EXTRA, W_MIN, W_MAX);
};
const distKey = (d) => {
  for (let i = 0; i < DIST_GEARS.length; i++) if (d >= DIST_GEARS[i]) return DIST[i].key;
  return DIST[DIST.length - 1].key;
};

const AZ_CENTERS = [0, 0.5, 1, -1, -0.5];
const azInDead = (az) => {
  const dead = AZ_DEAD_DEG / 180;
  return AZ_CENTERS.some((c) => Math.abs(az - c) <= dead);
};
const azSnapped = (az) => {
  const dead = AZ_DEAD_DEG / 180;
  for (const c of AZ_CENTERS) if (Math.abs(az - c) <= dead) return c;
  return az;
};

function azWeights(azIn, el) {
  const az = azSnapped(azIn);
  const a = az * Math.PI;
  const raw = {
    front: Math.max(0, Math.cos(a)),
    back: Math.max(0, -Math.cos(a)),
    left: Math.max(0, -Math.sin(a)),
    right: Math.max(0, Math.sin(a)),
  };
  const sum = raw.front + raw.back + raw.left + raw.right;
  if (sum > 0) for (const k in raw) raw[k] /= sum;

  const gate = clamp((1 - Math.abs(el)) / (1 - AZ_POLE), 0, 1);
  const budget = AZ_BUDGET * gate;

  const out = {};
  for (const k in raw) {
    const ratio = raw[k];
    const w = ratio * budget;
    if (ratio <= 0 || w < AZ_DEAD_W) continue;
    out[k] = clamp(w, W_MIN, W_MAX);
  }
  return out;
}

const splitTags = (t) =>
  String(t || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

// 读数标签与后端 camera_rig.py 的 CAMERA_RIG_AZ_LABELS 一致：
// 死区内取确定档，死区外取配比最大的方向（算法同 _azimuth_ratios）
const AZ_LABELS = { front: "正前", right: "正右", back: "正后", left: "正左" };
const azDirKey = (az) => {
  const a = azSnapped(az) * Math.PI;
  const r = { front: Math.cos(a), right: Math.sin(a), back: -Math.cos(a), left: -Math.sin(a) };
  return ["front", "back", "right", "left"].reduce((best, k) => (r[k] > r[best] ? k : best), "front");
};

/* ------------------------------------------------------- prompt */
function buildPrompt(rig) {
  const parts = [];
  const ek = elevKey(rig.el);
  const dk = distKey(rig.d);
  const lens = LENS.find((l) => l.key === rig.lensKey) || LENS[2];
  const dof = DOF.find((x) => x.key === rig.dofKey) || DOF[2];
  const azw = azWeights(rig.az, rig.el);

  if (rig.weighted) {
    for (const dir of AZ) {
      const w = azw[dir.key];
      if (w === undefined) continue;
      for (const t of splitTags(dir.tag)) parts.push(`(${t}:${fmtW(w)})`);
    }
    const ew = elevWeight(rig.el, ek);
    if (ew > 0) {
      for (const t of splitTags(ELEV.find((e) => e.key === ek).tag)) parts.push(`(${t}:${fmtW(ew)})`);
    }
    for (const t of splitTags(DIST.find((x) => x.key === dk).tag)) parts.push(`(${t}:${fmtW(DIST_W)})`);
    for (const t of splitTags(dof.tag)) parts.push(`(${t}:${fmtW(1.0)})`);
    if (rig.tilt) for (const t of splitTags(TILT_TAG)) parts.push(`(${t}:${fmtW(TILT_W)})`);
    for (const t of splitTags(lens.tag)) parts.push(t);
  } else {
    const keys = Object.keys(azw);
    if (keys.length) {
      const dom = keys.reduce((a, b) => (azw[a] >= azw[b] ? a : b));
      const dir = AZ.find((d) => d.key === dom);
      if (dir) parts.push(...splitTags(dir.tag));
      const total = Object.values(azw).reduce((a, b) => a + b, 0) || 1;
      for (const k of keys) {
        if (k === dom) continue;
        if (azw[k] / total >= 0.5) {
          const d2 = AZ.find((x) => x.key === k);
          if (d2) parts.push(...splitTags(d2.tag));
        }
      }
    }
    if (ek !== "eye") parts.push(...splitTags(ELEV.find((e) => e.key === ek).tag));
    if (dk !== "medium") parts.push(...splitTags(DIST.find((x) => x.key === dk).tag));
    for (const t of splitTags(dof.tag)) parts.push(t);
    if (rig.tilt) parts.push(...splitTags(TILT_TAG));
    for (const t of splitTags(lens.tag)) parts.push(t);
  }
  return parts.length ? parts.join(", ") + "," : "";
}

/* ------------------------------------------------------- 尺寸常量 */
const TITLE_H = 30;
const BTN_H = 19;
const BTN_ROW1 = 76;
const BTN_ROW2 = 50;
const READ_Y = 138;
const PROMPT_TOP = 118;
const PROMPT_LINE = 13;
const PROMPT_LINES = 3;
const BALL_BOT = 170;
const LAB_W = 26;
const NODE_W = 380;
const NODE_H = 680;
const RESIZE_CORNER = 16;


const HL_RGB = "232,196,138";
const LOCK_RGB = "79,214,189";
const CAM_RGB = "199,146,234";
const FIX_PITCH = 30;
const FOLLOW_PITCH = 38;
const HEMI_DEAD = 0.12;

const defaultRig = () => ({
  az: 0, el: 0.12, d: -0.15,
  lensKey: "normal", dofKey: "neutral",
  tilt: false, weighted: true, fixed: true,
});

/* ------------------------------------------------------- 滑轨几何 */
function railGeom(node) {
  const W = node.size[0];
  const H = node.size[1];
  const top = TITLE_H + 30;
  const bot = H - BALL_BOT - 30;
  const x = W - 20;
  return { x, top, bot, h: bot - top };
}
const railThumbY = (node) => {
  const g = railGeom(node);
  return g.top + ((1 - (node.rig.d + 1) / 2)) * g.h;
};

/* ------------------------------------------------------- 控件布局 */
function btnLayout(node) {
  const W = node.size[0];
  const H = node.size[1];
  const colW = (W - 16) / 2;
  const rows = [
    { y: H - BTN_ROW1, groups: [["lens", LENS, 0], ["view", VIEW, 1]] },
    { y: H - BTN_ROW2, groups: [["dof", DOF, 0], ["flag", [...FLAGS, SETTINGS_BTN], 1]] },
  ];
  const out = [];
  for (const row of rows) {
    for (const [grp, arr, col] of row.groups) {
      const x0 = 8 + col * (colW + 4);
      const avail = colW - LAB_W - 4;
      let bw = Math.min(44, (avail - (arr.length - 1) * 3) / arr.length);
      bw = Math.max(16, Math.min(bw, avail / arr.length - 3));   // 上限自适应，宁窄不溢
      let x = x0 + LAB_W;
      for (const it of arr) {
        out.push({ x, y: row.y, w: bw, h: BTN_H, key: it.key, label: it.name, grp, dash: it.dash });
        x += bw + 3;
      }
    }
  }
  return out;
}

const isOn = (node, b) => {
  const r = node.rig;
  switch (b.grp) {
    case "lens": return r.lensKey === b.key;
    case "dof": return r.dofKey === b.key;
    case "view": return b.key === "fix" ? r.fixed : !r.fixed;
    case "flag":
      if (b.key === "__settings__") return !!node._panelEl;
      return b.key === "tilt" ? r.tilt : r.weighted;
    default: return false;
  }
};

function clickBtn(node, btn) {
  const r = node.rig;
  if (btn.key === "__settings__") { togglePanel(node); return; }
  switch (btn.grp) {
    case "lens": r.lensKey = btn.key; break;
    case "dof": r.dofKey = btn.key; break;
    case "view":
      r.fixed = btn.key === "fix";
      startPitchAnim(node);
      break;
    case "flag":
      if (btn.key === "tilt") r.tilt = !r.tilt;
      else r.weighted = !r.weighted;
      break;
  }
  syncProps(node);
  node.setDirtyCanvas(true, true);
}

/* ------------------------------------------------------- 俯角动画 */
const pitchTarget = (node) => {
  const r = node.rig;
  if (r.fixed) return rad(FIX_PITCH);
  if (node._hemi > 0 && r.el < -HEMI_DEAD) node._hemi = -1;
  else if (node._hemi < 0 && r.el > HEMI_DEAD) node._hemi = 1;
  return rad(FOLLOW_PITCH) * node._hemi;
};

// 用 setTimeout 而不是 rAF：headless / 后台标签页里 rAF 会停，setTimeout 不会
function startPitchAnim(node) {
  if (node._ticking) return;
  node._ticking = true;
  const step = () => {
    const target = pitchTarget(node);
    const cur = node._pitch;
    if (Math.abs(cur - target) < 0.003) {
      node._pitch = target;
      node._ticking = false;
      node.setDirtyCanvas(true, true);
      return;
    }
    node._pitch = cur + (target - cur) * 0.2;
    node.setDirtyCanvas(true, true);
    setTimeout(step, 16);
  };
  step();
}

/* ------------------------------------------------------- 绘制 */
function paint(node, ctx) {
  const W = node.size[0];
  const H = node.size[1];
  const top = TITLE_H;
  const bot = H - BALL_BOT;
  if (bot - top < 90) return;

  const CX = W / 2 - 10;          // 给右侧滑轨让位
  const CY = (top + bot) / 2;
  const PX = Math.max(6, Math.min(W * 0.095, (bot - top) * 0.135));

  const { az, el, d } = node.rig;

  const pitch = node._pitch;
  const OBS = norm([0, Math.sin(pitch), Math.cos(pitch)]);
  const FWD = mul(OBS, -1);
  const RIGHT = norm(cross(FWD, [0, 1, 0]));
  const UP = cross(RIGHT, FWD);

  const SP = (p) => ({
    x: CX + dot(p, RIGHT) * PX,
    y: CY - dot(p, UP) * PX,
    depth: dot(p, OBS),
  });

  const R = 1.5 + (1 - (d + 1) / 2) * 2.0;

  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(6, top + 4, W - 12, bot - top - 6, 8);
  else ctx.rect(6, top + 4, W - 12, bot - top - 6);
  const bg = ctx.createRadialGradient(CX, CY - 20, 20, CX, CY, W * 0.75);
  bg.addColorStop(0, "#131320");
  bg.addColorStop(1, "#07070c");
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.restore();

  const strokePoly = (pts, style, width, fade) => {
    if (pts.length < 2) return;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (fade) {
        const al = clamp(((a.depth + b.depth) / 0.9 + 1) / 2, 0, 1);
        ctx.globalAlpha = 0.25 + 0.75 * al;
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };

  const latCircle = (elDeg, n = 72) => {
    const e = rad(elDeg);
    const rr = R * Math.cos(e);
    const yy = R * Math.sin(e);
    const out = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      out.push(SP([Math.cos(a) * rr, yy, Math.sin(a) * rr]));
    }
    return out;
  };
  const lonHalf = (azr, n = 48) => {
    const out = [];
    for (let i = 0; i <= n; i++) {
      const a = -Math.PI / 2 + (i / n) * Math.PI;
      const ce = Math.cos(a);
      out.push(SP([Math.sin(azr) * R * ce, R * Math.sin(a), Math.cos(azr) * R * ce]));
    }
    return out;
  };

  for (const e of [20, -20, 40, -40, 60, -60, 80, -80]) {
    strokePoly(latCircle(e), "rgba(120,150,210,.10)", 1, true);
  }
  strokePoly(latCircle(0), "rgba(160,190,245,.62)", 1.6, true);
  for (let deg2 = 0; deg2 < 360; deg2 += 30) {
    const major = deg2 % 90 === 0;
    strokePoly(
      lonHalf(rad(deg2)),
      major ? "rgba(160,190,245,.56)" : "rgba(120,150,210,.065)",
      major ? 1.6 : 1,
      true
    );
  }

  const camAzRad = az * Math.PI;
  const camElRad = (el * Math.PI) / 2;
  strokePoly(latCircle((camElRad * 180) / Math.PI, 96), `rgba(${HL_RGB},.68)`, 1.7, true);
  strokePoly(lonHalf(camAzRad, 64), `rgba(${HL_RGB},.56)`, 1.5, true);
  strokePoly(lonHalf(camAzRad + Math.PI, 64), `rgba(${HL_RGB},.15)`, 1, true);

  ctx.save();
  for (const [v, label] of [
    [[0, 0, 1], "前"], [[0, 0, -1], "后"], [[-1, 0, 0], "左"], [[1, 0, 0], "右"],
  ]) {
    const p = SP(mul(v, R));
    const o = SP(mul(v, R * 1.14));
    const front = p.depth > 0;
    ctx.globalAlpha = front ? 1 : 0.5;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = front ? "rgba(200,214,245,.9)" : "rgba(200,214,245,.35)";
    ctx.fill();
    ctx.font = "600 11px 'Microsoft YaHei', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(10,10,18,.85)";
    ctx.strokeText(label, o.x, o.y);
    ctx.fillStyle = front ? "rgba(238,242,253,1)" : "rgba(238,242,253,.5)";
    ctx.fillText(label, o.x, o.y);
  }
  ctx.restore();

  {
    const c = SP([0, 0, 0]);
    const sr = Math.max(5, PX * 0.16);
    const halo = ctx.createRadialGradient(c.x, c.y, sr * 0.5, c.x, c.y, sr * 3.2);
    halo.addColorStop(0, "rgba(228,234,248,.24)");
    halo.addColorStop(0.5, "rgba(210,218,240,.07)");
    halo.addColorStop(1, "rgba(210,218,240,0)");
    ctx.beginPath();
    ctx.arc(c.x, c.y, sr * 3.2, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();
    const gr = ctx.createRadialGradient(c.x - sr * 0.3, c.y - sr * 0.34, sr * 0.1, c.x, c.y, sr);
    gr.addColorStop(0, "#ffffff");
    gr.addColorStop(0.5, "#d9deec");
    gr.addColorStop(1, "#6e7590");
    ctx.beginPath();
    ctx.arc(c.x, c.y, sr, 0, Math.PI * 2);
    ctx.fillStyle = gr;
    ctx.fill();
  }

  for (const [y, color, label, glow] of [
    [R, "#ff5c7a", "北", "rgba(255,92,122,.30)"],
    [-R, "#5c9bff", "南", "rgba(92,155,255,.30)"],
  ]) {
    const p = SP([0, y, 0]);
    ctx.save();
    ctx.globalAlpha = clamp((p.depth / R) * 1.4 + 0.55, 0.28, 1);
    const gr = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, 10);
    gr.addColorStop(0, glow);
    gr.addColorStop(1, "rgba(0,0,0,0)");
    ctx.beginPath();
    ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "rgba(10,10,18,.7)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.font = "600 10px 'Microsoft YaHei', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(10,10,18,.85)";
    ctx.strokeText(label, p.x, p.y + (y > 0 ? -12 : 12));
    ctx.fillStyle = color;
    ctx.fillText(label, p.x, p.y + (y > 0 ? -12 : 12));
    ctx.restore();
  }

  {
    const ce = Math.cos(camElRad);
    const pos = [Math.sin(camAzRad) * R * ce, R * Math.sin(camElRad), Math.cos(camAzRad) * R * ce];
    const s = SP(pos);
    const c = SP([0, 0, 0]);
    const behind = s.depth < 0;
    const locked = azInDead(az);
    const aim = Math.atan2(c.y - s.y, c.x - s.x);
    const u = 13 * (behind ? 0.85 : 1);
    const rgb = locked ? LOCK_RGB : CAM_RGB;

    const halo = ctx.createRadialGradient(s.x, s.y, u * 0.4, s.x, s.y, u * 2.1);
    halo.addColorStop(0, `rgba(${rgb},${behind ? 0.2 : 0.46})`);
    halo.addColorStop(1, `rgba(${rgb},0)`);
    ctx.beginPath();
    ctx.arc(s.x, s.y, u * 2.1, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    ctx.save();
    ctx.globalAlpha = behind ? 0.55 : 1;
    ctx.translate(s.x, s.y);
    ctx.rotate(aim + (node.rig.tilt ? 0.18 : 0));
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-u * 0.95, -u * 0.62, u * 1.35, u * 1.24, u * 0.22);
    else ctx.rect(-u * 0.95, -u * 0.62, u * 1.35, u * 1.24);
    ctx.fillStyle = "#241d38";
    ctx.fill();
    ctx.strokeStyle = locked ? "#4fd6bd" : "#c792ea";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(u * 0.3, -u * 0.4);
    ctx.lineTo(u * 0.95, -u * 0.56);
    ctx.lineTo(u * 0.95, u * 0.56);
    ctx.lineTo(u * 0.3, u * 0.4);
    ctx.closePath();
    ctx.fillStyle = locked ? (behind ? "#2f7f72" : "#4fd6bd") : behind ? "#7b5aa8" : "#c792ea";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(u * 0.78, 0, u * 0.17, 0, Math.PI * 2);
    ctx.fillStyle = locked ? "#123a34" : behind ? "#2a2040" : "#1a1428";
    ctx.fill();
    ctx.restore();
  }

  // ---- 滑轨（滚轮的触屏替代）
  {
    const g = railGeom(node);
    const ty = railThumbY(node);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(g.x - 2, g.top, 4, g.h, 2) : ctx.rect(g.x - 2, g.top, 4, g.h);
    ctx.fillStyle = "rgba(255,255,255,.08)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(g.x, ty, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = "#c792ea";
    ctx.fill();
    ctx.strokeStyle = "rgba(199,146,234,.25)";
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.font = "500 8px 'Microsoft YaHei', system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(140,145,175,.85)";
    ctx.fillText("特写", g.x, g.top - 12);
    ctx.fillText("远景", g.x, g.bot + 12);
    ctx.restore();
  }

  // ---- 读数
  {
    ctx.save();
    ctx.font = "500 10px ui-monospace, Consolas, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(160,165,195,.95)";
    // 读数一律本地现算：后端返回的 readout 要等一次往返，滚轮/拖动时读数会停在上一次
    const localReadout =
      `${AZ_LABELS[azDirKey(az)]} ${Math.round(Math.abs(az) * 180)}° · ` +
      `${ELEV.find((x) => x.key === elevKey(el)).name} · ` +
      `${DIST.find((x) => x.key === distKey(d)).name}` +
      `${node.rig.fixed ? " · 固定" : " · 跟随"}`;
    ctx.fillText(localReadout, W / 2, H - READ_Y);
    ctx.restore();
  }

  // ---- prompt 预览
  {
    // 只显示后端算的。本地 buildPrompt 留着当兜底，但绝不参与显示 ——
    // 否则面板里改的文案永远不会体现在这行上（两套算法各说各话）
    const txt = node._promptText || "…";
    ctx.save();
    ctx.font = "500 9px ui-monospace, Consolas, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const maxW = W - 24;
    const lines = [];
    let line = "";
    for (const chunk of txt.split(", ")) {
      const t = line ? `${line}, ${chunk}` : chunk;
      if (ctx.measureText(t).width > maxW && line) {
        lines.push(line);
        line = chunk;
        if (lines.length === PROMPT_LINES) break;
      } else {
        line = t;
      }
    }
    if (line && lines.length < PROMPT_LINES) lines.push(line);

    // 行数不固定（1~3 行），所以在「读数下方」到「按钮上方」之间垂直居中，
    // 否则只有 1-2 行时底下会空出一大片
    const zoneTop = H - READ_Y - 8;
    const zoneBot = H - BTN_ROW1 - 7;
    const blockH = (lines.length - 1) * PROMPT_LINE;
    const startY = zoneTop + (zoneBot - zoneTop - blockH) / 2;
    lines.forEach((l, i) => {
      ctx.fillStyle = i === 0 ? "rgba(190,195,220,.9)" : "rgba(160,165,195,.75)";
      ctx.fillText(l, 12, startY + i * PROMPT_LINE);
    });
    ctx.restore();
  }

  // ---- 按钮
  const btns = btnLayout(node);
  ctx.save();
  ctx.font = "500 9px 'Microsoft YaHei', system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const colW = (W - 16) / 2;
  const labels = [
    { t: "镜头", x: 8 + LAB_W / 2 - 2, y: H - BTN_ROW1 + BTN_H / 2 },
    { t: "视角", x: 8 + colW + 4 + LAB_W / 2 - 2, y: H - BTN_ROW1 + BTN_H / 2 },
    { t: "景深", x: 8 + LAB_W / 2 - 2, y: H - BTN_ROW2 + BTN_H / 2 },
    { t: "附加", x: 8 + colW + 4 + LAB_W / 2 - 2, y: H - BTN_ROW2 + BTN_H / 2 },
  ];
  for (const l of labels) {
    ctx.fillStyle = "rgba(140,145,175,.9)";
    ctx.fillText(l.t, l.x, l.y);
  }


  for (const b of btns) {
    const on = isOn(node, b);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, 3);
    else ctx.rect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = on ? "rgba(120,80,170,.38)" : "rgba(255,255,255,.05)";
    ctx.fill();
    ctx.strokeStyle = on ? "rgba(199,146,234,.9)" : "rgba(255,255,255,.13)";
    ctx.lineWidth = 1;
    if (b.dash) ctx.setLineDash([3, 2]);   // 虚线框 = 入口，实线框 = 选项
    ctx.stroke();
    if (b.dash) ctx.setLineDash([]);
    ctx.fillStyle = on ? "#d6b6f5" : "rgba(190,195,215,.85)";
    ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 0.5);
  }
  ctx.restore();
}

/* ------------------------------------------------------- 交互 */
/* ------------------------------------------------------- 持久化 */
function readVals(node) {
  const o = node.properties?.[VALS_KEY];
  const r = defaultRig();
  if (o && typeof o === "object") {
    const num = (k, d) => (Number.isFinite(o[k]) ? o[k] : d);
    r.az = num("pos_azimuth", r.az);
    r.el = num("pos_elevation", r.el);
    r.d = num("pos_distance", r.d);
    if (typeof o.lens === "string") r.lensKey = o.lens;
    if (typeof o.dof === "string") r.dofKey = o.dof;
    if (typeof o.tilt === "boolean") r.tilt = o.tilt;
    if (typeof o.weighted === "boolean") r.weighted = o.weighted;
  }
  return r;
}

function syncProps(node) {
  // 拖拽时不每帧写；松手/点击后统一落盘一次。
  // 计时器挂在节点上：两张相机图同时拖时，模块级的单定时器会互相取消。
  clearTimeout(node._syncTimer);
  node._syncTimer = setTimeout(() => {
    const r = node.rig || defaultRig();
    node.properties = node.properties || {};
    node.properties[VALS_KEY] = {
      pos_azimuth: r.az,
      pos_elevation: r.el,
      pos_distance: r.d,
      lens: r.lensKey,
      dof: r.dofKey,
      tilt: !!r.tilt,
      weighted: !!r.weighted,
    };
    node.properties[VIEW_KEY] = { fixed: !!r.fixed };
    app.graph?.change?.();
    scheduleBackend(node);     // 后端校正预览（cfg 只有后端吃得到）
  }, 180);
}

/* ============================================================ Nodes 2.0：DOM canvas 版 */
//
// Nodes 2.0 的节点体是 DOM 网格，onDrawForeground 画在节点画布上的东西会被裁掉
// （整块界面看不见）。这里给节点加一个撑满节点体的 DOM <canvas> 控件，把同一份
// paint() 画到它的 ctx 上；交互（滑轨 / 按钮 / 拖天球 / 双击复位 / 滚轮）挂到
// canvas 的指针事件上。老画布路径（onDrawForeground + onMouseDown）一点不动。
//
// 坐标系约定：paint() 用的是「整节点坐标」（最上面 TITLE_H 是标题条）。
// Vue 下没有 canvas 标题条，所以把画布当成节点体：view.size = [画布宽, 画布高 + TITLE_H]，
// 再 ctx.translate(0, -TITLE_H)，paint() 里的所有 y 原样成立。

const RIG_WIDGET = "rig_canvas";
const RIG_MIN_H = 420;   // 画布最小高度（≤ 这个数 paint 里的天球区会被压没）

function rigView(node) {
  const cv = node._rigCanvas;
  if (!node._rigVue || !cv || !cv.isConnected) return null;
  const W = Math.round(cv.clientWidth);
  const Hc = Math.round(cv.clientHeight);
  if (W < 80 || Hc < 80) return null;
  const v = Object.create(node);
  v.size = [W, Hc + TITLE_H];
  return v;
}

function scheduleRigPaint(node) {
  if (node._rigPaintPending) return;
  node._rigPaintPending = true;
  setTimeout(() => {
    node._rigPaintPending = false;
    paintRigCanvas(node);
  }, 16);
}

function paintRigCanvas(node) {
  const cv = node._rigCanvas;
  const v = rigView(node);
  if (!cv || !v) return;
  const W = v.size[0];
  const Hc = v.size[1] - TITLE_H;
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.max(1, Math.round(W * dpr));
  const ph = Math.max(1, Math.round(Hc * dpr));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  const ctx = cv.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, Hc + TITLE_H);
  ctx.save();
  ctx.translate(0, -TITLE_H);
  try { paint(v, ctx); } finally { ctx.restore(); }
}

// 指针位置 → 整节点坐标（和 paint 同一套）
function rigCanvasPos(node, e) {
  const cv = node._rigCanvas;
  if (!cv) return null;
  const r = cv.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const lx = ((e.clientX - r.left) / r.width) * cv.clientWidth;
  const ly = ((e.clientY - r.top) / r.height) * cv.clientHeight;
  return [lx, ly + TITLE_H];
}

// 滚轮调距离（老画布的 bindWheel 与 Vue 的 canvas 滚轮共用）
function nudgeDistance(node, dy) {
  if (!dy) return;
  const step = clamp(Math.abs(dy) / 100, 0.25, 1) * 0.07;
  node.rig.d = clamp(node.rig.d - Math.sign(dy) * step, -1, 1);
  syncProps(node);      // 与滑轨同一条路：落盘 + 让后端重算预览
  node.setDirtyCanvas(true, true);
}

function attachVue(node) {
  if (node._rigVue) return;
  node._rigVue = true;

  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;width:100%;height:100%;min-height:0;overflow:hidden;";
  const cv = document.createElement("canvas");
  cv.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;display:block;";
  wrap.appendChild(cv);
  node._rigCanvas = cv;

  const wdg = node.addDOMWidget(RIG_WIDGET, RIG_WIDGET, wrap, { serialize: false });
  wdg.serialize = false;
  // 可伸缩区：吃掉节点体的剩余高度（Vue 的节点体布局会给它分配高度）
  wdg.computeSize = undefined;
  wdg.computeLayoutSize = () => ({ minWidth: 0, minHeight: RIG_MIN_H });

  // 节点重画请求（setDirtyCanvas）→ 重画 canvas
  if (!node._rigDirtyWrapped) {
    node._rigDirtyWrapped = true;
    const origDirty = node.setDirtyCanvas.bind(node);
    node.setDirtyCanvas = function (...args) {
      const r = origDirty(...args);
      if (node._rigVue) scheduleRigPaint(node);
      return r;
    };
  }
  // 节点改尺寸 / 首帧布局：canvas 尺寸一变就重画
  if (typeof ResizeObserver !== "undefined") {
    node._rigRO = new ResizeObserver(() => { if (node._rigVue) scheduleRigPaint(node); });
    node._rigRO.observe(cv);
  }

  cv.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const pos = rigCanvasPos(node, e);
    if (pos && handleDown(node, pos, e)) e.preventDefault();
  });
  cv.addEventListener("dblclick", (e) => {
    const pos = rigCanvasPos(node, e);
    if (pos && handleDbl(node, pos)) e.preventDefault();
  });
  cv.addEventListener("wheel", (e) => {
    const pos = rigCanvasPos(node, e);
    if (!pos) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 100 : e.deltaMode === 2 ? 800 : 1;
    nudgeDistance(node, e.deltaY * unit);
  }, { passive: false });
}

/* ------------------------------------------------------- 命中测试（老画布与 Vue 共用） */
// pos 是「整节点坐标」；老画布下 v = 节点本身，Vue 下 v = 画布视图（rigView）
function handleDown(node, pos, e) {
  if (!pos) return false;
  const v = rigView(node) || node;
  if (pos[1] < TITLE_H) return false;
  if (pos[0] > v.size[0] - RESIZE_CORNER && pos[1] > v.size[1] - RESIZE_CORNER) return false;

  // 滑轨
  const g = railGeom(v);
  // 热区放宽到 ±16：滑轨很细，手指点时容易偏出去落到天球上
  if (pos[0] >= g.x - 16 && pos[0] <= g.x + 16 && pos[1] >= g.top - 20 && pos[1] <= g.bot + 20) {
    const setRel = (localY) => {
      if (!Number.isFinite(localY)) return;
      const rel = clamp((localY - g.top) / (g.h || 1), 0, 1);
      node.rig.d = clamp(1 - 2 * rel, -1, 1);
      syncProps(node);
      node.setDirtyCanvas(true, true);
    };
    // 按下这一下：直接用节点本地坐标，不碰任何坐标换算（最可靠）
    setRel(pos[1]);
    dragLoop((ev) => {
      if (node._rigVue) {
        // Vue：canvas 在节点体里（上沿不是节点上沿），直接按 canvas 的 DOM 矩形换算，
        // 不走 graph 坐标（convertEventToCanvasOffset 会差一个 标题条+端口 的高度）
        const p = rigCanvasPos(node, ev);
        if (p) setRel(p[1]);
        return;
      }
      // 老画布：必须用官方的 convertEventToCanvasOffset。
      // 手写 graph = (client - rect - offset) / scale 是错的，
      // 正确是 (client - rect) / scale - offset，scale≠1 时会偏到极端值。
      try {
        const gp = app.canvas.convertEventToCanvasOffset(ev);
        if (gp) setRel(gp[1] - node.pos[1]);
      } catch {
        /* 转换失败就不动，别把 d 写成 NaN */
      }
    }, () => {});
    return true;
  }

  // 按钮
  for (const b of btnLayout(v)) {
    if (pos[0] >= b.x && pos[0] <= b.x + b.w && pos[1] >= b.y && pos[1] <= b.y + b.h) {
      clickBtn(node, b);
      return true;
    }
  }

  // 天球拖动
  const start = { x: e.clientX, y: e.clientY, az: node.rig.az, el: node.rig.el };
  dragLoop(
    (ev) => {
      const dx = (ev.clientX - start.x) / 200;
      const dy = (ev.clientY - start.y) / 160;
      node.rig.az = wrap01(start.az + dx * 2);
      node.rig.el = clamp(start.el - dy * 2, -1, 1);
      if (!node.rig.fixed) startPitchAnim(node);
      syncProps(node);
      node.setDirtyCanvas(true, true);
    },
    null,
    start
  );
  return true;
}

function handleDbl(node, pos) {
  if (!pos || pos[1] < TITLE_H) return false;
  const v = rigView(node) || node;
  if (pos[0] > v.size[0] - RESIZE_CORNER && pos[1] > v.size[1] - RESIZE_CORNER) return false;
  for (const b of btnLayout(v)) {
    if (pos[0] >= b.x && pos[0] <= b.x + b.w && pos[1] >= b.y && pos[1] <= b.y + b.h) return false;
  }
  node.rig = defaultRig();
  node._hemi = 1;
  syncProps(node);
  startPitchAnim(node);
  node.setDirtyCanvas(true, true);
  return true;
}

function attach(node) {
  node.rig = readVals(node);
  const view = node.properties?.[VIEW_KEY];
  if (view && typeof view.fixed === "boolean") node.rig.fixed = view.fixed;
  if (node._pitch === undefined) node._pitch = rad(FIX_PITCH);
  if (node._hemi === undefined) node._hemi = 1;

  node.onDrawForeground = function (ctx) {
    if (isVueNodes()) return;   // Nodes 2.0：画在 DOM canvas 上（attachVue），不走节点画布
    if (this.flags && this.flags.collapsed) return;
    paint(this, ctx);
  };

  node.onMouseDown = function (e, pos) {
    return handleDown(this, pos, e);
  };

  node.onDblClick = function (e, pos) {
    return handleDbl(this, pos);
  };

  node.onResize = function (size) {
    if (size) {
      size[0] = Math.max(330, size[0]);   // 再窄左列 5 个按钮就会顶到右列
      size[1] = Math.max(500, size[1]);
    }
    this.setDirtyCanvas(true, true);
  };

  if (isVueNodes()) attachVue(node);
}

/* 统一的拖动循环：pointerup 丢了也能靠 buttons 自停 */
function dragLoop(onMove, onEnd, start) {
  let alive = true;
  const stop = () => {
    if (!alive) return;
    alive = false;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerup", stop, true);
    window.removeEventListener("pointercancel", stop, true);
    window.removeEventListener("mouseup", stop, true);
    window.removeEventListener("blur", stop, true);
    if (onEnd) onEnd();
  };
  const move = (ev) => {
    if (!ev.buttons || !(ev.buttons & 1)) { stop(); return; }
    onMove(ev);
  };
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerup", stop, true);
  window.addEventListener("pointercancel", stop, true);
  window.addEventListener("mouseup", stop, true);
  window.addEventListener("blur", stop, true);
  if (start) onMove({ clientX: start.x, clientY: start.y, buttons: 1 });
}

/* ---- 滚轮：LiteGraph 不派发 wheel 给节点，自己在 canvas 上截 */
let wheelBound = false;
function bindWheel() {
  if (wheelBound) return;
  const canvasEl = app.canvas && app.canvas.canvas;
  if (!canvasEl) return;
  wheelBound = true;

  canvasEl.addEventListener(
    "wheel",
    (e) => {
      let p;
      try {
        p = app.canvas.convertEventToCanvasOffset(e);
      } catch {
        return;
      }
      if (!p) return;
      for (const n of app.graph._nodes || []) {
        if (n.type !== NODE_TYPE || !n.rig) continue;
        if (p[0] < n.pos[0] || p[0] > n.pos[0] + n.size[0]) continue;
        if (p[1] < n.pos[1] || p[1] > n.pos[1] + n.size[1]) continue;
        // 传统滚轮一格约 100px；触控板/高精度滚轮会拆成很多小事件，
        // 按幅度归一化并留下限，否则一划就撞到 ±1 边界。
        const unit = e.deltaMode === 1 ? 100 : e.deltaMode === 2 ? 800 : 1;
        const dy = e.deltaY * unit;
        if (!dy) continue;
        e.preventDefault();
        e.stopPropagation();
        nudgeDistance(n, dy);
        return;
      }
    },
    { capture: true, passive: false }
  );
}


/* ============================================================ 配置面板 */
const PANEL_W = 380;

function readCfgStr(node) {
  const raw = node.properties?.[CFG_KEY];
  return typeof raw === "string" ? raw : "";
}

function writeCfg(node, cfgObj) {
  node.properties = node.properties || {};
  node.properties[CFG_KEY] = JSON.stringify(cfgObj);
  app.graph?.change?.();
}

// 后端算的预览（吃 _cfg），本地那份只是拖动时的即时反馈。
// 计时器挂节点上：两张相机图同时动时，模块级单定时器会互相取消。
const PREVIEW_DEBOUNCE = 80;
function scheduleBackend(node) {
  clearTimeout(node._backendTimer);
  node._backendTimer = setTimeout(() => fetchPreview(node), PREVIEW_DEBOUNCE);
}

async function fetchPreview(node) {
  const r = node.rig || defaultRig();
  const q = new URLSearchParams({
    pos_azimuth: String(r.az),
    pos_elevation: String(r.el),
    pos_distance: String(r.d),
    lens: r.lensKey,
    dof: r.dofKey,
    tilt: r.tilt ? "true" : "false",
    weighted: r.weighted ? "true" : "false",
    _cfg: readCfgStr(node),
  });
  try {
    const res = await api.fetchApi(`/camera_rig/preview?${q.toString()}`);
    const data = await res.json();
    node._promptText = data.text || "";
    node.setDirtyCanvas(true, true);
  } catch (e) {
    /* 后端没起来就用本地算的，不打断操作 */
  }
}

function togglePanel(node) {
  if (node._panelEl) {
    node._panelEl.remove();
    node._panelEl = null;
    node.setDirtyCanvas(true, true);
    return;
  }
  const el = document.createElement("div");
  el.className = "cr-panel";
  el.style.cssText = [
    "position:fixed", "right:24px", "top:80px", "width:" + PANEL_W + "px",
    "max-height:calc(100vh - 120px)", "overflow:auto", "z-index:99999",
    "background:#1b1b26", "color:#c9cbe0", "border:1px solid #33334a",
    "border-radius:10px", "box-shadow:0 12px 40px rgba(0,0,0,.6)",
    "font:12px/1.5 'Microsoft YaHei', system-ui, sans-serif",
  ].join(";");
  el.addEventListener("pointerdown", (e) => e.stopPropagation());
  el.addEventListener("wheel", (e) => e.stopPropagation());

  const head = document.createElement("div");
  head.style.cssText =
    "display:flex;align-items:center;justify-content:space-between;padding:10px 14px;" +
    "border-bottom:1px solid #2a2a3d;position:sticky;top:0;background:#1b1b26;z-index:2";
  const title = document.createElement("div");
  title.textContent = "相机镜头 · 文案与权重";
  title.style.cssText = "font-weight:600;color:#e6e8f5";
  const close = document.createElement("button");
  close.textContent = "×";
  close.style.cssText =
    "background:none;border:none;color:#888;font-size:18px;cursor:pointer;line-height:1;padding:0 4px";
  close.onclick = () => togglePanel(node);
  head.append(title, close);
  el.appendChild(head);

  const body = document.createElement("div");
  body.style.cssText = "padding:8px 12px 14px";
  body.textContent = "加载中…";
  el.appendChild(body);

  document.body.appendChild(el);
  node._panelEl = el;
  node.setDirtyCanvas(true, true);

  // 拿后端完整配置（叠过默认值）
  (async () => {
    try {
      const r = node.rig || defaultRig();
      const q = new URLSearchParams({
        pos_azimuth: String(r.az), pos_elevation: String(r.el), pos_distance: String(r.d),
        lens: r.lensKey, dof: r.dofKey,
        tilt: String(!!r.tilt), weighted: String(!!r.weighted),
        _cfg: readCfgStr(node),
      });
      const res = await api.fetchApi(`/camera_rig/preview?${q.toString()}`);
      const data = await res.json();
      renderForm(node, body, data.cfg || {});
    } catch (e) {
      body.textContent = "读取配置失败：" + e;
    }
  })();
}

function sectionEl(titleText, open) {
  const d = document.createElement("details");
  if (open) d.open = true;
  d.style.cssText = "border-bottom:1px solid #23233380;padding:6px 0";
  const sum = document.createElement("summary");
  sum.textContent = titleText;
  sum.style.cssText = "cursor:pointer;color:#a9b2d6;font-weight:600;font-size:11px;padding:3px 0";
  d.appendChild(sum);
  return d;
}

function tagRow(getCfg, patch, label, path) {
  const row = document.createElement("div");
  row.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 0";

  const name = document.createElement("span");
  name.textContent = label;
  name.style.cssText = "flex:0 0 54px;font-size:11px;opacity:.7;white-space:nowrap;overflow:hidden";

  const inp = document.createElement("input");
  inp.type = "text";
  inp.style.cssText =
    "flex:1;min-width:0;background:#12121a;border:1px solid #2e2e44;border-radius:4px;" +
    "color:#cfd2e6;font:11px ui-monospace,Consolas,monospace;padding:3px 6px";
  const node0 = path.reduce((o, k) => (o == null ? o : o[k]), getCfg());
  inp.value = node0?.tag ?? "";

  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = node0?.enabled !== false;
  cb.style.cssText = "flex:0 0 auto;accent-color:#c792ea;cursor:pointer";

  inp.oninput = () => { patch(path, "tag", inp.value); };
  cb.onchange = () => { patch(path, "enabled", cb.checked); };

  row.append(name, inp, cb);
  return row;
}

function numRow(label, getVal, setVal, step) {
  const row = document.createElement("div");
  row.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 0";
  const name = document.createElement("span");
  name.textContent = label;
  name.style.cssText = "flex:0 0 74px;font-size:11px;opacity:.7;white-space:nowrap";
  const inp = document.createElement("input");
  inp.type = "number";
  inp.step = String(step ?? 0.01);
  inp.value = String(getVal());
  inp.style.cssText =
    "flex:0 0 90px;background:#12121a;border:1px solid #2e2e44;border-radius:4px;" +
    "color:#cfd2e6;font:11px ui-monospace,Consolas,monospace;padding:3px 6px";
  inp.oninput = () => {
    const v = parseFloat(inp.value);
    if (Number.isFinite(v)) setVal(v);
  };
  row.append(name, inp);
  return row;
}

function renderForm(node, body, cfg) {
  body.replaceChildren();

  const setPath = (path, key, val) => {
    let o = cfg;
    for (let i = 0; i < path.length; i++) {
      if (!o[path[i]] || typeof o[path[i]] !== "object") o[path[i]] = {};
      o = o[path[i]];
    }
    o[key] = val;
    writeCfg(node, cfg);
    scheduleBackend(node);
  };

  // 方位（配比）
  const azSec = sectionEl("方位 · 配比（死区外）", true);
  [["front", "正前"], ["right", "右侧"], ["back", "正后"], ["left", "左侧"]].forEach(([k, label]) => {
    azSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "azimuth", "directions", k]));
  });
  body.appendChild(azSec);

  // 方位（死区确定档）
  const lockSec = sectionEl("方位 · 死区确定档（±5° 内）", true);
  [["front", "正前"], ["right", "正右"], ["back", "正后"], ["left", "正左"]].forEach(([k, label]) => {
    lockSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "azimuth", "locked", k]));
  });
  body.appendChild(lockSec);

  // 高度
  const elSec = sectionEl("高度（5 档）", false);
  [["bird", "鸟瞰"], ["high", "俯视"], ["eye", "平视"], ["low", "仰视"], ["worm", "虫瞰"]].forEach(([k, label]) => {
    elSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "elevation", "tiers", k]));
  });
  body.appendChild(elSec);

  // 景别
  const diSec = sectionEl("景别（6 档）", false);
  [["ecu", "特写"], ["cu", "近景"], ["medium", "中景"], ["cowboy", "牛仔"], ["full", "全身"], ["wide", "远景"]]
    .forEach(([k, label]) => {
      diSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "distance", "tiers", k]));
    });
  body.appendChild(diSec);

  // 透视
  const fovSec = sectionEl("镜头 / 透视（5 档）", false);
  [["fisheye", "鱼眼"], ["wide", "广角"], ["normal", "标准"], ["tele", "长焦"], ["off", "关"]].forEach(([k, label]) => {
    fovSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "fov", "bands", k]));
  });
  body.appendChild(fovSec);

  // 景深
  const dofSec = sectionEl("景深（5 档）", false);
  [["shallow", "浅"], ["mild", "轻"], ["neutral", "标准"], ["deep", "深"], ["off", "关"]].forEach(([k, label]) => {
    dofSec.appendChild(tagRow(() => cfg, setPath, label, ["tags", "dof", "bands", k]));
  });
  body.appendChild(dofSec);

  // 倾斜
  const tiltSec = sectionEl("倾斜", false);
  tiltSec.appendChild(tagRow(() => cfg, setPath, "dutch", ["tags", "tilt"]));
  body.appendChild(tiltSec);

  // 权重
  const wSec = sectionEl("权重", true);
  const modeRow = document.createElement("div");
  modeRow.style.cssText = "display:flex;align-items:center;gap:6px;padding:2px 0 6px";
  const mName = document.createElement("span");
  mName.textContent = "模式";
  mName.style.cssText = "flex:0 0 74px;font-size:11px;opacity:.7";
  const sel = document.createElement("select");
  sel.style.cssText =
    "flex:1;background:#12121a;border:1px solid #2e2e44;border-radius:4px;" +
    "color:#cfd2e6;font:11px system-ui;padding:3px 6px";
  [["bsk", "bsk 默认（方位10/高度11/其余1）"], ["custom", "自定义上限"], ["raw", "裸词（无权重）"]]
    .forEach(([v, t]) => {
      const o = document.createElement("option");
      o.value = v; o.textContent = t;
      if ((cfg.weight?.mode || "bsk") === v) o.selected = true;
      sel.appendChild(o);
    });
  const isCustom = () => (cfg.weight?.mode || "bsk") === "custom";
  const capInputs = [];
  sel.onchange = () => {
    cfg.weight = cfg.weight || {};
    cfg.weight.mode = sel.value;
    writeCfg(node, cfg);
    scheduleBackend(node);
    capInputs.forEach((i) => { i.disabled = !isCustom(); i.style.opacity = isCustom() ? "1" : ".4"; });
  };
  modeRow.append(mName, sel);
  wSec.appendChild(modeRow);

  [["azimuth", "方位预算", 0.5], ["elevation", "高度系数", 0.5],
   ["distance", "景别", 0.05], ["dof", "景深", 0.05], ["tilt", "倾斜", 0.05]]
    .forEach(([k, label, step]) => {
      const row = numRow(label, () => cfg.weight?.caps?.[k] ?? 1, (v) => {
        cfg.weight = cfg.weight || {};
        cfg.weight.caps = cfg.weight.caps || {};
        cfg.weight.caps[k] = v;
        writeCfg(node, cfg);
        scheduleBackend(node);
      }, step);
      const inp = row.querySelector("input");
      inp.disabled = !isCustom();
      inp.style.opacity = isCustom() ? "1" : ".4";
      capInputs.push(inp);
      wSec.appendChild(row);
    });
  body.appendChild(wSec);

  // 细分度
  const fineSec = sectionEl("细分度（一般不用动）", false);
  [["pole", "极区阈值", 0.01], ["eye_band", "平视半宽", 0.01],
   ["az_dead", "方位死区°", 0.5], ["az_emit_min", "残渣阈值", 0.01], ["eye_peak", "平视峰值", 0.1]]
    .forEach(([k, label, step]) => {
      fineSec.appendChild(numRow(label, () => cfg[k] ?? 0, (v) => {
        cfg[k] = v;
        writeCfg(node, cfg);
        scheduleBackend(node);
      }, step));
    });
  body.appendChild(fineSec);

  const tip = document.createElement("div");
  tip.textContent = "改动立即生效，存进工作流。哪一项留空/关掉就是不出那个词。";
  tip.style.cssText = "margin-top:10px;font-size:10px;color:#6d7192;line-height:1.6";
  body.appendChild(tip);
}

/* ------------------------------------------------------- 排队注入 */
// weight_mode 是枚举输入，后端会校验；这里把 _cfg 的模式键翻译成档名。
// 两个来源必须是同一份（_cfg.weight.mode），否则面板选的和出图又对不上。
const WM_LABEL = { bsk: "bsk 默认", custom: "自定义上限", raw: "关闭权重 (裸词)" };

function weightModeLabel(node) {
  try {
    const c = JSON.parse(node.properties?.[CFG_KEY] || "{}");
    return WM_LABEL[c?.weight?.mode] || WM_LABEL.bsk;
  } catch {
    return WM_LABEL.bsk;
  }
}

let injectionInstalled = false;
function installInjection() {
  if (injectionInstalled) return;
  injectionInstalled = true;
  const orig = app.graphToPrompt.bind(app);
  app.graphToPrompt = async function (...args) {
    const res = await orig(...args);
    const out = res?.output || {};
    for (const node of app.graph?._nodes || []) {
      if (node.type !== NODE_TYPE) continue;
      const entry = out[String(node.id)];
      if (!entry || !entry.inputs) continue;
      const r = node.rig || defaultRig();
      entry.inputs.pos_azimuth = r.az;
      entry.inputs.pos_elevation = r.el;
      entry.inputs.pos_distance = r.d;
      entry.inputs.lens = r.lensKey;
      entry.inputs.dof = r.dofKey;
      entry.inputs.tilt = !!r.tilt;
      entry.inputs.weighted = !!r.weighted;
      // 权重模式跟着 _cfg.weight.mode 走（面板写的唯一真源）。
      // 别在这里塞常量：那样面板选「裸词」也照出权重词。
      entry.inputs.weight_mode = weightModeLabel(node);
      entry.inputs._cfg = node.properties?.[CFG_KEY] || "";
    }
    return res;
  };
}

/* ------------------------------------------------------- 注册 */
app.registerExtension({
  name: "CameraRig.UI",
  async setup() {
    bindWheel();
  },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== NODE_TYPE) return;

    const onCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onCreated?.apply(this, arguments);
      this.size = [NODE_W, NODE_H];
      this.title = "🎥 相机镜头 / Camera Rig";
      this.resizable = true;
      this._pitch = rad(FIX_PITCH);
      this._hemi = 1;
      attach(this);
      bindWheel();
      installInjection();
      // _cfg 和 8 个 optional 输入界面上不占格子
      setTimeout(() => {
        const drop = new Set(["_cfg", ...HIDDEN_INPUTS]);
        this.widgets = (this.widgets || []).filter((w) => !(w && drop.has(w.name)));
        this.inputs = (this.inputs || []).filter((i) => !(i && drop.has(i.name)));
        fetchPreview(this);      // 首帧就去问后端，别显示空白
        this.setDirtyCanvas(true, true);
      }, 0);
      return r;
    };

    // LiteGraph 加载工作流时：先 createNode 跑 onNodeCreated（此刻 properties 还是空的），
    // 之后才 node.configure() 把 properties / size 应用回来。
    // 少了这一段，天球会停在默认状态；而用户随便点一下按钮，syncProps 就会把
    // 默认值写回 properties —— 存好的机位就真的没了（不只是显示不对）。
    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = onConfigure?.apply(this, arguments);
      attach(this);
      // 俯角直接落位，别从默认 30° 滑过去
      if (this.rig.fixed) {
        this._pitch = rad(FIX_PITCH);
      } else {
        this._hemi = this.rig.el < -HEMI_DEAD ? -1 : 1;
        this._pitch = rad(FOLLOW_PITCH) * this._hemi;
      }
      this.setDirtyCanvas(true, true);
      fetchPreview(this);
      return r;
    };
  },
});
