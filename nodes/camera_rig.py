"""Camera Rig —— 天球式相机节点（新）

与 `camera.py` 的 CameraMixer 并存，互不影响。区别：

  * 参数以天球为准：方位 / 高度 / 距离三轴连续 `-1…1`，其余全是离散档位
  * 镜头、景深都是**档位**，不再走焦距 mm / 光圈 f 值
  * 倾斜只有一个开关，没有强度
  * 权重尺度照 bsk：方位总预算 10、高度 |el|×11、距离/景深/倾斜恒 1.0
  * 权重模式 = 开关；开 → 默认档(bsk) 或 自定义档（五个上限各自设）

算法真源 only here。前端只负责把三轴和档位写进 properties，不重算 prompt。
"""

import json
import math

from ._runtime import PromptServer, web

# ------------------------------------------------------------------ 词表
CAMERA_RIG_LENS_KEYS = ("fisheye", "wide", "normal", "tele", "off")
CAMERA_RIG_DOF_KEYS = ("shallow", "mild", "neutral", "deep", "off")
CAMERA_RIG_DIR_KEYS = ("front", "right", "back", "left")
CAMERA_RIG_ELEV_KEYS = ("bird", "high", "eye", "low", "worm")
CAMERA_RIG_DIST_KEYS = ("ecu", "cu", "medium", "cowboy", "full", "wide")

# 景别 5 条界线（值 >= 界线 就落在该档）
CAMERA_RIG_DISTANCE_GEARS = (0.7, 0.2, 0.0, -0.35, -0.7)

# 高度 4 条界线：对称，平视档 = [-0.2, 0.2)
CAMERA_RIG_ELEV_GEARS = (0.7, 0.2, -0.2, -0.7)

# 死区里用的是 locked 那一组的四个确定档
CAMERA_RIG_AZ_CENTERS = (
    (0.0, "front"),
    (0.5, "right"),
    (1.0, "back"),
    (-1.0, "back"),
    (-0.5, "left"),
)

CAMERA_RIG_ELEV_LABELS = {"bird": "鸟瞰", "high": "俯视", "eye": "平视",
                          "low": "仰视", "worm": "虫瞰"}
CAMERA_RIG_DIST_LABELS = {"ecu": "特写", "cu": "近景", "medium": "中景",
                          "cowboy": "牛仔", "full": "全身", "wide": "远景"}
CAMERA_RIG_AZ_LABELS = {"front": "正前", "right": "正右", "back": "正后", "left": "正左"}

CAMERA_RIG_WEIGHT_MODES = ("bsk 默认", "自定义上限", "关闭权重 (裸词)")
CAMERA_RIG_WM_BSK, CAMERA_RIG_WM_CUSTOM, CAMERA_RIG_WM_RAW = CAMERA_RIG_WEIGHT_MODES

# ------------------------------------------------------------------ 默认配置
CAMERA_RIG_DEFAULTS = {
    "tags": {
        "azimuth": {
            "enabled": True,
            # 死区外：按配比出词
            "directions": {
                "front": {"tag": "from front", "enabled": True},
                "right": {"tag": "from right", "enabled": True},
                "back": {"tag": "from behind", "enabled": True},
                "left": {"tag": "from left", "enabled": True},
            },
            # 死区内：确定档。默认 tag 与 directions 完全一致，
            # 想区分（例如改成 straight-on front view）时单独改这里。
            "locked": {
                "front": {"tag": "from front", "enabled": True, "readout": "正前"},
                "right": {"tag": "from right", "enabled": True, "readout": "正右"},
                "back": {"tag": "from behind", "enabled": True, "readout": "正后"},
                "left": {"tag": "from left", "enabled": True, "readout": "正左"},
            },
        },
        "elevation": {
            "enabled": True,
            "tiers": {
                "bird": {"tag": "directly above, aerial view", "enabled": True},
                "high": {"tag": "high angle, from above", "enabled": True},
                "eye": {"tag": "eye level", "enabled": True},
                "low": {"tag": "low angle, from below", "enabled": True},
                "worm": {"tag": "directly below", "enabled": True},
            },
        },
        "distance": {
            "enabled": True,
            "tiers": {
                "ecu": {"tag": "extreme close-up", "enabled": True},
                "cu": {"tag": "close-up", "enabled": True},
                "medium": {"tag": "medium shot", "enabled": True},
                "cowboy": {"tag": "cowboy shot", "enabled": True},
                "full": {"tag": "full body", "enabled": True},
                "wide": {"tag": "wide shot", "enabled": True},
            },
        },
        "fov": {
            "enabled": True,
            # 档位直接对应，不再按 mm 挑
            "bands": {
                "fisheye": {"tag": "fisheye", "enabled": True},
                "wide": {"tag": "wide angle", "enabled": True},
                "normal": {"tag": "", "enabled": True},
                "tele": {"tag": "telephoto lens", "enabled": True},
                "off": {"tag": "", "enabled": True},
            },
        },
        "dof": {
            "enabled": True,
            "bands": {
                "shallow": {"tag": "shallow depth of field, bokeh", "enabled": True},
                "mild": {"tag": "shallow depth of field", "enabled": True},
                "neutral": {"tag": "", "enabled": True},
                "deep": {"tag": "deep depth of field", "enabled": True},
                "off": {"tag": "", "enabled": True},
            },
        },
        "tilt": {"tag": "dutch angle", "enabled": True},
    },
    # 权重：开关在节点上（weighted），这里是模式与五个上限
    "weight": {
        "mode": "bsk",          # bsk | custom | raw
        "caps": {
            "azimuth": 10.0,    # 四向瓜分的总预算
            "elevation": 11.0,  # 高度系数 |el| × 它
            "distance": 1.0,
            "dof": 1.0,
            "tilt": 1.0,
        },
    },
    "pole": 0.9,        # |el| 超过它，方位整体衰减到 0
    "eye_band": 0.2,    # 平视档半径（对称 ±band）
    "az_dead": 5.0,     # 正前/正后/正左/正右 各 ±5°
    "az_emit_min": 0.2, # 权重低于这个值不发（残渣）
    "eye_peak": 3.0,    # 平视中心权重，档界处降到 1.0
    "weight_min": 0.1,
    "weight_max": 10.0,
}


def camera_rig_cfg(raw):
    """把 _cfg JSON 叠到默认配置上；坏 JSON 当空配置，绝不抛错。"""
    cfg = json.loads(json.dumps(CAMERA_RIG_DEFAULTS))
    if raw:
        try:
            got = json.loads(raw)
        except (TypeError, ValueError):
            got = None
        if isinstance(got, dict):
            _rig_merge(cfg, got)
    return cfg


def _rig_merge(base, over):
    for key, val in over.items():
        if isinstance(base.get(key), dict) and isinstance(val, dict):
            _rig_merge(base[key], val)
        else:
            base[key] = val


# ------------------------------------------------------------------ 小工具
def _clamp(v, lo, hi):
    if not isinstance(v, (int, float)) or v != v:   # NaN 兜底
        return lo
    return lo if v < lo else hi if v > hi else v


def _split(tag):
    return [t.strip() for t in str(tag or "").split(",") if t.strip()]


def _azimuth_ratios(az, dead_deg):
    """方位 -> 四向配比；落在死区里返回单方向 1.0。"""
    az = _clamp(az, -1.0, 1.0)
    dead = max(0.0, float(dead_deg)) / 180.0
    if dead > 0.0:
        for center, key in CAMERA_RIG_AZ_CENTERS:
            if abs(az - center) <= dead:
                out = {k: 0.0 for k in CAMERA_RIG_DIR_KEYS}
                out[key] = 1.0
                return out, key
    angle = az * math.pi
    ratios = {
        "front": max(0.0, math.cos(angle)),
        "back": max(0.0, -math.cos(angle)),
        "right": max(0.0, math.sin(angle)),
        "left": max(0.0, -math.sin(angle)),
    }
    total = sum(ratios.values())
    if total > 0:
        for k in ratios:
            ratios[k] /= total
    return ratios, None


def _elevation_key(el, pole=1.0, band=None):
    """档界和天球完全一致：>=0.7 鸟瞰 / >0.2 俯视 / >=-0.2 平视 / >-0.7 仰视 / 其余虫瞰。

    pole 只用于方位衰减，不参与分档 —— 天球到得了 ±90° 极点，
    如果按 pole 分档，0.7~0.9 这段前端叫鸟瞰、后端叫俯视，两边就会对不上。
    """
    for gear, key in zip(CAMERA_RIG_ELEV_GEARS, ("bird", "high", "eye", "low")):
        if el >= gear:
            return key
    return "worm"


def _distance_key(dist):
    for gear, key in zip(CAMERA_RIG_DISTANCE_GEARS, CAMERA_RIG_DIST_KEYS):
        if dist >= gear:
            return key
    return CAMERA_RIG_DIST_KEYS[-1]


# ------------------------------------------------------------------ 算法
_WM_NORMAL = {
    CAMERA_RIG_WM_BSK: "bsk", "bsk": "bsk",
    CAMERA_RIG_WM_CUSTOM: "custom", "custom": "custom",
    CAMERA_RIG_WM_RAW: "raw", "raw": "raw",
}


def _norm_weight_mode(value):
    """把中文档名 / 英文键统一成 bsk|custom|raw；认不出来就返回空串。

    单一真源是 _cfg.weight.mode；weight_mode 输入只是给 API 直接调用留的口子。
    """
    s = str(value or "").strip()
    return _WM_NORMAL.get(s) or _WM_NORMAL.get(s.lower(), "")


def camera_rig_build(cfg, azimuth=0.0, elevation=0.0, distance=0.0,
                     lens="normal", dof="neutral", tilt=False,
                     weighted=True, weight_mode=None):
    """返回 (提示词, 状态)。

    唯一的算法真源；前端不重算，只把参数传进来。

    两段式：先收集 (段, 键, tag, 权重)，再按模式输出。
    这样裸词模式才能做「只留主导档」这种事。
    """
    tags = cfg["tags"]
    mode = (_norm_weight_mode(weight_mode)
            or _norm_weight_mode(cfg.get("weight", {}).get("mode"))
            or "bsk")
    if not weighted:
        mode = "raw"

    wmin = float(cfg.get("weight_min", 0.1))
    wmax = float(cfg.get("weight_max", 10.0))
    caps = dict(cfg.get("weight", {}).get("caps", {}))
    if mode == "bsk":
        caps = {"azimuth": 10.0, "elevation": 11.0,
                "distance": 1.0, "dof": 1.0, "tilt": 1.0}
    cap_az = float(caps.get("azimuth", 10.0))
    cap_el = float(caps.get("elevation", 11.0))
    cap_dist = float(caps.get("distance", 1.0))
    cap_dof = float(caps.get("dof", 1.0))
    cap_tilt = float(caps.get("tilt", 1.0))

    pole = _clamp(float(cfg.get("pole", 0.9)), 0.3, 1.0)
    band = max(0.05, min(float(cfg.get("eye_band", 0.2)), pole))
    dead_deg = float(cfg.get("az_dead", 5.0))
    emit_min = float(cfg.get("az_emit_min", 0.2))
    eye_peak = float(cfg.get("eye_peak", 3.0))

    az = _clamp(float(azimuth), -1.0, 1.0)
    el = _clamp(float(elevation), -1.0, 1.0)
    dist = _clamp(float(distance), -1.0, 1.0)
    lens = str(lens or "normal").strip().lower()
    dof = str(dof or "neutral").strip().lower()
    if lens not in CAMERA_RIG_LENS_KEYS:
        lens = "normal"
    if dof not in CAMERA_RIG_DOF_KEYS:
        dof = "neutral"

    # ---------------------------------------------------------- 收集
    stage = []          # [(kind, key, tag, weight)]

    # 方位
    ratios, locked_key = _azimuth_ratios(az, dead_deg)
    gate = 1.0
    if abs(el) > pole:
        gate = max(0.0, (1.0 - abs(el)) / (1.0 - pole))
    az_cfg = tags["azimuth"]
    az_w = {}
    if az_cfg.get("enabled", True) and gate > 0.0:
        budget = cap_az * gate
        if locked_key:
            item = (az_cfg.get("locked") or {}).get(locked_key) or {}
            if item.get("enabled", True) and str(item.get("tag", "")).strip():
                az_w[locked_key] = _clamp(budget, wmin, cap_az)
        else:
            for key in CAMERA_RIG_DIR_KEYS:
                ratio = ratios.get(key, 0.0)
                item = (az_cfg.get("directions") or {}).get(key) or {}
                if ratio <= 0.0 or not item.get("enabled", True):
                    continue
                if not str(item.get("tag", "")).strip():
                    continue
                w = ratio * budget
                if w < emit_min:        # 残渣不发
                    continue
                az_w[key] = _clamp(w, wmin, cap_az)
    for key in CAMERA_RIG_DIR_KEYS:
        if key in az_w:
            src = az_cfg.get("locked" if locked_key else "directions") or {}
            item = src.get(key) or {}
            tag = item.get("tag", "")
            if str(tag).strip():
                stage.append(("az", key, tag, az_w[key]))

    # 高度
    el_key = _elevation_key(el, pole, band)
    el_cfg = tags["elevation"]
    if el_cfg.get("enabled", True):
        item = (el_cfg.get("tiers") or {}).get(el_key) or {}
        if item.get("enabled", True) and str(item.get("tag", "")).strip():
            if el_key == "eye":
                t = _clamp(abs(el) / 0.2, 0.0, 1.0)     # 平视档半宽固定 0.2
                w = eye_peak + (1.0 - eye_peak) * t
            else:
                w = abs(el) * cap_el
            stage.append(("el", el_key, item["tag"], _clamp(w, wmin, max(cap_el, wmax))))

    # 景别
    dist_key = _distance_key(dist)
    d_cfg = tags["distance"]
    if d_cfg.get("enabled", True):
        item = (d_cfg.get("tiers") or {}).get(dist_key) or {}
        if item.get("enabled", True) and str(item.get("tag", "")).strip():
            stage.append(("dist", dist_key, item["tag"], _clamp(cap_dist, wmin, wmax)))

    # 景深
    dof_cfg = tags["dof"]
    if dof_cfg.get("enabled", True):
        item = (dof_cfg.get("bands") or {}).get(dof) or {}
        if item.get("enabled", True) and str(item.get("tag", "")).strip():
            stage.append(("dof", dof, item["tag"], _clamp(cap_dof, wmin, wmax)))

    # 倾斜
    tilt_cfg = tags["tilt"]
    if tilt_cfg.get("enabled", True) and tilt:
        stage.append(("tilt", "on", tilt_cfg.get("tag", "dutch angle"),
                      _clamp(cap_tilt, wmin, wmax)))

    # 镜头放最后（恒为裸词，不带权重）—— 与天球输出顺序一致
    fov_cfg = tags["fov"]
    if fov_cfg.get("enabled", True):
        item = (fov_cfg.get("bands") or {}).get(lens) or {}
        if item.get("enabled", True) and str(item.get("tag", "")).strip():
            stage.append(("lens", lens, item["tag"], None))

    # ---------------------------------------------------------- 输出
    parts = []
    if mode == "raw":
        # 方位：只留主导档 + 占比 >= 50% 的次要档
        az_items = [s for s in stage if s[0] == "az"]
        if az_items:
            total = sum(s[3] for s in az_items) or 1.0
            dom = max(az_items, key=lambda s: s[3])
            keep = [s for s in az_items
                    if s[1] == dom[1] or (s[3] / total) >= 0.5]
            for s in keep:
                parts.extend(_split(s[2]))
        for kind, key, tag, _w in stage:
            if kind == "az":
                continue
            # 默认档不出词：平视、中景
            if kind == "el" and key == "eye":
                continue
            if kind == "dist" and key == "medium":
                continue
            parts.extend(_split(tag))
    else:
        for kind, key, tag, w in stage:
            for t in _split(tag):
                if kind == "lens" or w is None:
                    parts.append(t)                      # 镜头始终裸词
                else:
                    parts.append(f"({t}:{_clamp(w, wmin, wmax):.2f})")

    text = ""
    if parts:
        text = ", ".join(parts) + ","     # 权重/裸词都带末尾逗号，照 v5

    info = {
        "azimuth_key": locked_key or (max(ratios, key=lambda k: ratios[k]) if ratios else "front"),
        "azimuth_locked": bool(locked_key),
        "azimuth_weights": {k: round(v, 2) for k, v in az_w.items()},
        "elevation_key": el_key,
        "distance_key": dist_key,
        "lens": lens,
        "dof": dof,
        "gate": round(gate, 3),
        "mode": mode,
        "readout": (
            f"{CAMERA_RIG_AZ_LABELS.get(locked_key or (max(ratios, key=lambda k: ratios[k]) if ratios else 'front'), '?')}"
            f" {abs(az) * 180:.0f}°"
            f" · {CAMERA_RIG_ELEV_LABELS.get(el_key, '?')}"
            f" · {CAMERA_RIG_DIST_LABELS.get(dist_key, '?')}"
        ),
    }
    return text, info


# ------------------------------------------------------------------ 节点
class CameraRig:
    """天球相机：拖三轴 + 选档位，输出相机提示词。"""

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {},
            "optional": {
                "pos_azimuth": ("FLOAT", {"default": 0.0, "min": -1.0, "max": 1.0, "step": 0.01,
                                          "tooltip": "方位：0=正前，±0.5=左右 90°，±1=正后"}),
                "pos_elevation": ("FLOAT", {"default": 0.0, "min": -1.0, "max": 1.0, "step": 0.01,
                                            "tooltip": "高度：>0 俯视，<0 仰视，±1 为鸟瞰/虫瞰"}),
                "pos_distance": ("FLOAT", {"default": 0.0, "min": -1.0, "max": 1.0, "step": 0.01,
                                           "tooltip": "距离：>0 近，<0 远，落在 6 档景别上"}),
                "lens": (list(CAMERA_RIG_LENS_KEYS), {"default": "normal",
                                                      "tooltip": "镜头档：鱼眼/广角/标准/长焦/关"}),
                "dof": (list(CAMERA_RIG_DOF_KEYS), {"default": "neutral",
                                                    "tooltip": "景深档：浅/轻/标准/深/关"}),
                "tilt": ("BOOLEAN", {"default": False, "tooltip": "倾斜：开就输出 dutch angle"}),
                "weighted": ("BOOLEAN", {"default": True, "tooltip": "权重开关：关掉输出裸词"}),
                "weight_mode": (list(CAMERA_RIG_WEIGHT_MODES), {"default": CAMERA_RIG_WM_BSK,
                                                                "tooltip": "权重模式；自定义上限在 _cfg 里设"}),
                "_cfg": ("STRING", {"default": "", "tooltip": "文案与权重上限（JSON），前端自动注入"}),
            },
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("相机提示词",)
    FUNCTION = "build"
    CATEGORY = "String-Mixer"
    DESCRIPTION = ("天球相机：拖天球定方位/高度/距离，按钮选镜头/景深/倾斜，"
                   "输出 bsk 尺度的相机提示词。取代旧的 CameraMixer。")

    def build(self, pos_azimuth=0.0, pos_elevation=0.0, pos_distance=0.0,
              lens="normal", dof="neutral", tilt=False, weighted=True,
              weight_mode=CAMERA_RIG_WM_BSK, _cfg=""):
        text, _info = camera_rig_build(
            camera_rig_cfg(_cfg),
            azimuth=pos_azimuth,
            elevation=pos_elevation,
            distance=pos_distance,
            lens=lens,
            dof=dof,
            tilt=bool(tilt),
            weighted=bool(weighted),
            weight_mode=weight_mode,
        )
        return (text,)


NODE_CLASS_MAPPINGS = {"CameraRig": CameraRig}
NODE_DISPLAY_NAME_MAPPINGS = {"CameraRig": "Camera Rig (天球相机)"}


if PromptServer is not None:

    @PromptServer.instance.routes.get("/camera_rig/preview")
    async def _camera_rig_preview(request):
        """给前端画图用：提示词 + 当前档位 + 叠好的完整配置。

        前端不复制任何算法 —— 画什么、显示什么全部照这里的返回值来，
        所以「界面上那行」和「真正排队输出的那行」不可能不一致。
        """
        q = request.query

        def num(key, default):
            try:
                v = float(q.get(key, default))
                return default if v != v else v     # NaN 兜底
            except (TypeError, ValueError):
                return default

        def flag(key, default):
            return str(q.get(key, str(default))).lower() in ("true", "1", "yes")

        cfg = camera_rig_cfg(q.get("_cfg", ""))
        text, info = camera_rig_build(
            cfg,
            azimuth=num("pos_azimuth", 0.0),
            elevation=num("pos_elevation", 0.0),
            distance=num("pos_distance", 0.0),
            lens=q.get("lens", "normal"),
            dof=q.get("dof", "neutral"),
            tilt=flag("tilt", False),
            weighted=flag("weighted", True),
            weight_mode=q.get("weight_mode", ""),
        )
        return web.json_response({
            "text": text,
            "info": info,
            "cfg": cfg,
            "lens_keys": list(CAMERA_RIG_LENS_KEYS),
            "dof_keys": list(CAMERA_RIG_DOF_KEYS),
            "weight_modes": list(CAMERA_RIG_WEIGHT_MODES),
        })
