"""Text Mix 面板后端（/text_mix/*）：user/prompt-workshop 存储 + 面板静态文件 + LLM 代理。

路由（aiohttp，仅在 ComfyUI 进程里注册）：
  GET  /text_mix/bootstrap          → {artists, characters, settings, libs}
  GET  /text_mix/panel              → 面板 HTML（节点里用 iframe 载入）
  GET  /text_mix/panel/<tail>       → 面板静态资源（app.js / style.css …）
  GET  /text_mix/img/<slug>/<file>  → 自定义品类条目图（<slug>/images/<file>）
  POST /text_mix/settings           → 写 settings.json
  POST /text_mix/libs               → 整包写自定义品类（每个 slug 一个文件夹）
  POST /text_mix/llm/{test,extract,edit} → LLM 代理（连通测试 / 提取 / 提示词编辑器）

数据落盘见仓库 STORAGE.md：<ComfyUI>/user/prompt-workshop/…
"""
from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
import os
import re
import shutil
import time
import urllib.error
import urllib.request

from ._runtime import PromptServer, web

try:  # ComfyUI 运行时才有
    import folder_paths  # type: ignore
except Exception:  # pragma: no cover
    folder_paths = None

HERE = os.path.dirname(os.path.abspath(__file__))
PKG_ROOT = os.path.dirname(HERE)
PANEL_DIR = os.path.join(PKG_ROOT, "panel")
SEED_DIR = os.path.join(PANEL_DIR, "data")

DEFAULT_CATEGORIES = [
    {"id": "outfit", "name": "服装"},
    {"id": "background", "name": "背景与环境"},
    {"id": "pose", "name": "姿势"},
]

DEFAULT_EDIT_SYSTEM = r"""你是用户的文生图提示词修改助手。用户会给你两样东西：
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
<一两句话：改了什么、为什么>"""


def default_settings():
    return {
        "llm": {
            "active": "default",
            "profiles": [
                {"id": "default", "name": "默认配置", "base_url": "", "model": "", "api_key": "", "reasoning": "off", "max_tokens": 8192}
            ],
        },
        "prompts": {},
        "editor": {"system": DEFAULT_EDIT_SYSTEM, "language": "en"},
    }


# --------------------------------------------------------------------------- 存储
def _user_dir() -> str:
    override = os.environ.get("TEXT_MIX_USER_DIR")
    if override:
        return override
    if folder_paths is not None:
        try:
            return folder_paths.get_user_directory()
        except Exception:
            pass
    return os.path.join(PKG_ROOT, "..", "user")


def workshop_dir() -> str:
    return os.path.join(_user_dir(), "prompt-workshop")


def _read_json(path, default=None):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def _write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")


def _slug_ok(slug) -> bool:
    return bool(isinstance(slug, str) and _SLUG_RE.match(slug))


def ensure_workshop() -> str:
    """建好 user/prompt-workshop/：artist / character 种子数据、settings.json、预置品类（只种一次，标记 .seeded）。"""
    root = workshop_dir()
    os.makedirs(os.path.join(root, "artist"), exist_ok=True)
    os.makedirs(os.path.join(root, "character"), exist_ok=True)
    for sub, fname in (("artist", "artists.json"), ("character", "characters.json")):
        dst = os.path.join(root, sub, fname)
        if not os.path.exists(dst):
            src = os.path.join(SEED_DIR, fname)
            if os.path.exists(src):
                try:
                    shutil.copyfile(src, dst)
                except Exception:
                    pass
    sp = os.path.join(root, "settings.json")
    if not isinstance(_read_json(sp), dict):
        _write_json(sp, default_settings())
    marker = os.path.join(root, ".seeded")
    if not os.path.exists(marker):
        for c in DEFAULT_CATEGORIES:
            d = os.path.join(root, c["id"])
            if not os.path.isdir(d):
                _write_json(os.path.join(d, "category.json"), {"name": c["name"]})
                _write_json(os.path.join(d, "items.json"), {"name": c["name"], "items": []})
        op = os.path.join(root, "library-order.json")
        if not os.path.exists(op):
            _write_json(op, {"order": [c["id"] for c in DEFAULT_CATEGORIES if os.path.isdir(os.path.join(root, c["id"]))]})
        try:
            open(marker, "w").close()
        except OSError:
            pass
    return root


def load_libs(root: str):
    """读用户目录里的自定义品类（每个 slug 一个文件夹），按 library-order.json 排序。"""
    order = (_read_json(os.path.join(root, "library-order.json"), {}) or {}).get("order") or []
    if not isinstance(order, list):
        order = []
    slugs = [
        d
        for d in os.listdir(root)
        if os.path.isdir(os.path.join(root, d)) and d not in ("artist", "character") and _slug_ok(d)
    ]
    slugs.sort(key=lambda s: (order.index(s) if s in order else 10**6, s))
    out = []
    for slug in slugs:
        cat = _read_json(os.path.join(root, slug, "category.json"), {}) or {}
        doc = _read_json(os.path.join(root, slug, "items.json"), {}) or {}
        name = cat.get("name") or doc.get("name") or slug
        items = []
        for it in doc.get("items") or []:
            if not isinstance(it, dict):
                continue
            it = dict(it)
            img = it.get("image") or ""
            if isinstance(img, str) and img and not img.startswith(("data:", "http://", "https://", "/text_mix/img/")):
                it["image"] = f"/text_mix/img/{slug}/{img.split('/')[-1]}"
            items.append(it)
        out.append({"id": slug, "name": name, "items": items})
    return out


def save_libs(root: str, libs) -> None:
    """整包写：每品类一个 <slug>/ 文件夹（category.json / items.json / images/）。数组里没有的品类文件夹会被删。"""
    if not isinstance(libs, list):
        raise ValueError("libs 必须是数组")
    keep = set()
    for lib in libs:
        if not isinstance(lib, dict):
            continue
        slug = str(lib.get("id") or "")
        if not _slug_ok(slug) or slug in ("artist", "character"):
            continue
        keep.add(slug)
        d = os.path.join(root, slug)
        os.makedirs(os.path.join(d, "images"), exist_ok=True)
        name = str(lib.get("name") or slug)
        _write_json(os.path.join(d, "category.json"), {"name": name})
        out_items = []
        referenced = set()
        for it in lib.get("items") or []:
            if not isinstance(it, dict):
                continue
            iid = str(it.get("id") or "")
            it2 = {k: it.get(k) for k in ("id", "name", "tags", "natural", "positive", "fav", "created") if k in it}
            img = it.get("image") or ""
            rel = ""
            if isinstance(img, str) and img.startswith("data:"):
                try:
                    _head, b64 = img.split(",", 1)
                    fname = f"{iid or 'img'}.webp"
                    with open(os.path.join(d, "images", fname), "wb") as f:
                        f.write(base64.b64decode(b64))
                    rel = f"images/{fname}"
                except Exception:
                    rel = ""
            elif isinstance(img, str) and img.startswith("/text_mix/img/"):
                fname = img.rsplit("/", 1)[-1]
                rel = f"images/{fname}"
            elif isinstance(img, str) and img.strip():
                rel = img if img.startswith("images/") else f"images/{img.split('/')[-1]}"
            if rel:
                referenced.add(rel.split("/")[-1])
            it2["image"] = rel
            out_items.append(it2)
        _write_json(os.path.join(d, "items.json"), {"name": name, "items": out_items})
        # 清掉没被任何条目引用的图片
        imgdir = os.path.join(d, "images")
        try:
            for f in os.listdir(imgdir):
                if f not in referenced:
                    try:
                        os.remove(os.path.join(imgdir, f))
                    except OSError:
                        pass
        except FileNotFoundError:
            pass
    # 删除数组里已经没有的品类文件夹
    for nm in os.listdir(root):
        if (
            nm not in ("artist", "character")
            and nm not in keep
            and _slug_ok(nm)
            and os.path.isdir(os.path.join(root, nm))
        ):
            try:
                shutil.rmtree(os.path.join(root, nm))
            except Exception:
                pass
    order = [str(l.get("id")) for l in libs if isinstance(l, dict) and _slug_ok(str(l.get("id") or ""))]
    _write_json(os.path.join(root, "library-order.json"), {"order": order})


def bootstrap_data():
    root = ensure_workshop()
    return {
        "artists": _read_json(os.path.join(root, "artist", "artists.json"), []) or [],
        "characters": _read_json(os.path.join(root, "character", "characters.json"), []) or [],
        "settings": _read_json(os.path.join(root, "settings.json"), None) or default_settings(),
        "libs": load_libs(root),
    }


# --------------------------------------------------------------------------- 面板静态文件
_CT = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".json": "application/json",
    ".webp": "image/webp",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}


def _content_type(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    return _CT.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"


def _panel_file(tail: str):
    base = os.path.abspath(PANEL_DIR)
    p = os.path.abspath(os.path.join(base, tail))
    if not (p == base or p.startswith(base + os.sep)):
        return None
    if not os.path.isfile(p):
        return None
    return p


def _file_response(path: str):
    with open(path, "rb") as f:
        body = f.read()
    ct = _content_type(path)
    # no-store：面板 HTML/JS/CSS 改完刷新即生效，不吃浏览器缓存
    hdrs = {"Cache-Control": "no-store"}
    if ct.startswith("text/") or ct == "application/json":
        return web.Response(body=body, content_type=ct, charset="utf-8", headers=hdrs)
    return web.Response(body=body, content_type=ct, headers=hdrs)


# --------------------------------------------------------------------------- LLM 代理（从原型 serve.py 搬来）
REASONING_LEVELS = ("off", "low", "medium", "high", "xhigh")
_THINK_PAIR = re.compile(r"<think>.*?</think>", re.S)

_LABEL_RE = re.compile(r"^(?:#{1,3}\s*)?(?:TAGS?|输出|结果|答案|自然语言|Output|Answer)\s*[:：]\s*", re.I)

_ED_HEAD = re.compile(
    r"^\s*(?:#{1,4}\s*)?(?:【|\*\*)?\s*(中文版?|英文版?|english(?:\s*version)?|修改说明)\s*(?:】|\*\*)?\s*[:：]?\s*",
    re.M | re.I,
)



def _short(body, n=160):
    try:
        return body.decode("utf-8", "replace")[:n]
    except Exception:
        return ""


def strip_think(text):
    """把思维链从 content 里剥掉：<think>…</think>、未闭合的 <think>…、多余的 </think> 前缀。"""
    if not text:
        return ""
    t = _THINK_PAIR.sub("", text)
    if "<think>" in t:  # 没闭合（多半是被 max_tokens 截断）
        t = t.split("<think>", 1)[0]
    if "</think>" in t:  # 模板已经开过思考、只剩收尾标签
        t = t.rsplit("</think>", 1)[1]
    return t.strip()


def _chat_payload(model, messages, reasoning, max_tokens=1200):
    """按「思考强度」组装 OpenAI 兼容请求体（llama.cpp / Strata 方言）：
    off  → reasoning_effort=none + chat_template_kwargs.enable_thinking=false
    其它 → reasoning_effort=low|medium|high|xhigh
    """
    level = reasoning if reasoning in REASONING_LEVELS else "off"
    body = {"model": model, "messages": messages, "temperature": 0.2, "max_tokens": max_tokens}
    if level == "off":
        body["reasoning_effort"] = "none"
        body["chat_template_kwargs"] = {"enable_thinking": False}
    else:
        body["reasoning_effort"] = level
    return body


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward a queued prompt or Authorization header to a redirect target.


def _post_json(url, body, key, timeout, *, allow_redirects=True):
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data)
    req.add_header("Content-Type", "application/json")
    if key:
        req.add_header("Authorization", "Bearer " + key)
    opener = urllib.request.urlopen if allow_redirects else urllib.request.build_opener(_NoRedirect()).open
    with opener(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _chat_with_fallback(base, model, key, messages, level, max_tokens, timeout=600, *, allow_redirects=True):
    """POST {base}/chat/completions。Qwen3.8 那种只认 low/medium/xhigh 的模板遇到 5xx + 模板报错时，
    把 high 降成 medium 重试一次。返回 (json, 实际 level, note)；失败抛 RuntimeError(说明)。"""

    def attempt(lv):
        return _post_json(base + "/chat/completions", _chat_payload(model, messages, lv, max_tokens), key, timeout,
                          allow_redirects=allow_redirects)

    try:
        return attempt(level), level, ""
    except urllib.error.HTTPError as e:
        raw = _short(e.read(), 600)
        if e.code >= 500 and level == "high" and re.search(r"reason|jinja|template", raw, re.I):
            try:
                return attempt("medium"), "medium", "该端点不接受 high（模板限制），已按 medium 重试"
            except urllib.error.HTTPError as e2:
                raise RuntimeError(f"HTTP {e2.code} {_short(e2.read())}".strip()) from None
            except Exception as e2:
                raise RuntimeError(f"连不上：{e2}") from None
        raise RuntimeError(f"HTTP {e.code} {raw}".strip()) from None
    except Exception as e:
        raise RuntimeError(f"连不上：{e}") from None


def clean_output(text, kind="natural"):
    """清洗 LLM 输出：剥 ``` 围栏行、去「TAGS:」之类前缀；tags 只留第一行并统一逗号。"""
    t = (text or "").strip()
    if "```" in t:
        t = "\n".join(ln for ln in t.splitlines() if not ln.strip().startswith("```")).strip()
    t = _LABEL_RE.sub("", t).strip()
    if kind == "tags":
        lines = [ln.strip() for ln in t.splitlines() if ln.strip()]
        t = lines[0] if lines else ""
        t = re.sub(r"^(?:[-*•]\s*)+", "", t).strip()
        t = re.sub(r"^\d+[.)、]\s*", "", t).strip()
        t = t.strip("\"'`").strip()
        parts = [p.strip() for p in re.split(r"[,，]", t) if p.strip()]
        t = ", ".join(parts)
    else:
        t = t.strip().strip("\"'“”").strip()
    return t


def llm_test(payload):
    """连通测试：① GET {base}/models ② 必发一条 1-token chat —— 一起验证 KEY、模型名、思考档位。"""
    base = (payload.get("base_url") or "").strip().rstrip("/")
    model = (payload.get("model") or "").strip()
    key = payload.get("api_key") or ""
    level = payload.get("reasoning") or "off"
    if not base:
        return {"ok": False, "detail": "没填 API服务地址"}
    if not base.lower().startswith(("http://", "https://")):
        return {"ok": False, "detail": "API服务地址要以 http:// 或 https:// 开头"}
    if not model:
        return {"ok": False, "detail": "没填模型名"}
    t0 = time.time()
    models_note = ""
    try:
        req = urllib.request.Request(base + "/models")
        if key:
            req.add_header("Authorization", "Bearer " + key)
        with urllib.request.urlopen(req, timeout=12) as r:
            body = r.read()
        data = json.loads(body.decode("utf-8", "replace") or "{}")
        ids = [str(m.get("id")) for m in data.get("data", []) if isinstance(m, dict) and m.get("id")]
        if ids:
            if any(i.lower() == model.lower() for i in ids):
                models_note = f"{model} 在模型列表里"
            else:
                models_note = f"模型列表里没看到「{model}」（共 {len(ids)} 个）"
    except urllib.error.HTTPError as e:
        if e.code not in (404, 405):
            return {"ok": False, "detail": f"GET /models → HTTP {e.code} {_short(e.read())}".strip()}
    except Exception as e:
        return {"ok": False, "detail": f"连不上：{e}"}

    try:
        j, _used_level, note = _chat_with_fallback(base, model, key, [{"role": "user", "content": "ping"}], level, 8, timeout=120)
    except RuntimeError as e:
        extra = f"（{models_note}）" if models_note else ""
        return {"ok": False, "detail": f"chat 失败：{e}{extra}".strip()}
    if not (j.get("choices") or []):
        return {"ok": False, "detail": "chat 返回里没有 choices"}
    dt = int((time.time() - t0) * 1000)
    detail = "chat 通过" + (f"；{models_note}" if models_note else "") + (f"；{note}" if note else "")
    return {"ok": True, "latency_ms": dt, "detail": detail}


def llm_extract(payload):
    """LLM 提取：模板 + 原始提示词 → 当前配置的模型 → 剥思维链 + 清洗 → 纯文本。"""
    base = (payload.get("base_url") or "").strip().rstrip("/")
    model = (payload.get("model") or "").strip()
    key = payload.get("api_key") or ""
    level = payload.get("reasoning") or "off"
    kind = payload.get("kind") or "natural"
    prompt = payload.get("prompt") or ""
    inp = payload.get("input") or ""
    try:
        max_tokens = int(payload.get("max_tokens") or 8192)
    except Exception:
        max_tokens = 8192
    if not base:
        return {"ok": False, "detail": "没填 API服务地址"}
    if not base.lower().startswith(("http://", "https://")):
        return {"ok": False, "detail": "API服务地址要以 http:// 或 https:// 开头"}
    if not model:
        return {"ok": False, "detail": "没填模型名"}
    if not inp.strip():
        return {"ok": False, "detail": "没有原始提示词（positive）可提取"}
    if "{{input}}" in prompt:
        full = prompt.replace("{{input}}", inp)
    else:  # 没写占位符 → 原文接末尾
        full = prompt.rstrip() + "\n\n" + inp
    t0 = time.time()
    note = ""
    msg = None
    content = ""
    text = ""
    j = None
    for _attempt in range(2):
        try:
            j, _used_level, note2 = _chat_with_fallback(base, model, key, [{"role": "user", "content": full}], level, max_tokens)
        except RuntimeError as e:
            return {"ok": False, "detail": str(e)}
        if note2:
            note = note2
        try:
            msg = j["choices"][0]["message"]
        except Exception:
            return {"ok": False, "detail": "返回体里没有 choices[0].message"}
        content = msg.get("content") or ""
        text = clean_output(strip_think(content), kind)
        if text:
            break
        # 空内容：多半是思考把 max_tokens 吃光了 → 翻倍再试一次
        max_tokens *= 2
    dt = int((time.time() - t0) * 1000)
    rc_field = (msg or {}).get("reasoning_content") or (msg or {}).get("reasoning") or ""
    reasoning_chars = len(rc_field) if rc_field else max(0, len(content.strip()) - len(strip_think(content)))
    usage = (j or {}).get("usage") or {}
    out = {
        "ok": True,
        "text": text,
        "latency_ms": dt,
        "reasoning_used": bool(reasoning_chars),
        "reasoning_chars": reasoning_chars,
        "usage": {"prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens")},
    }
    if note:
        out["note"] = note
    return out


def llm_vision(payload):
    """LLM 识图：识图提示词 + 图片(data URL) → 当前配置的模型（需支持多模态）→ 剥思维链 + 清洗 → 纯文本。"""
    base = (payload.get("base_url") or "").strip().rstrip("/")
    model = (payload.get("model") or "").strip()
    key = payload.get("api_key") or ""
    level = payload.get("reasoning") or "off"
    kind = payload.get("kind") or "natural"
    prompt = payload.get("prompt") or ""
    image = (payload.get("image") or "").strip()
    try:
        max_tokens = int(payload.get("max_tokens") or 8192)
    except Exception:
        max_tokens = 8192
    if not base:
        return {"ok": False, "detail": "没填 API服务地址"}
    if not base.lower().startswith(("http://", "https://")):
        return {"ok": False, "detail": "API服务地址要以 http:// 或 https:// 开头"}
    if not model:
        return {"ok": False, "detail": "没填模型名"}
    if not prompt.strip():
        return {"ok": False, "detail": "没有识图提示词"}
    if not image:
        return {"ok": False, "detail": "没有图片 —— 先上传预览图"}
    if not image.startswith("data:image/"):
        return {"ok": False, "detail": "图片数据不是 data:image/… URL"}
    messages = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": image}},
            ],
        }
    ]
    t0 = time.time()
    note = ""
    msg = None
    content = ""
    text = ""
    j = None
    for _attempt in range(2):
        try:
            j, _used_level, note2 = _chat_with_fallback(base, model, key, messages, level, max_tokens)
        except RuntimeError as e:
            return {"ok": False, "detail": str(e)}
        if note2:
            note = note2
        try:
            msg = j["choices"][0]["message"]
        except Exception:
            return {"ok": False, "detail": "返回体里没有 choices[0].message"}
        content = msg.get("content") or ""
        text = clean_output(strip_think(content), kind)
        if text:
            break
        # 空内容：多半是思考把 max_tokens 吃光了 → 翻倍再试一次
        max_tokens *= 2
    dt = int((time.time() - t0) * 1000)
    rc_field = (msg or {}).get("reasoning_content") or (msg or {}).get("reasoning") or ""
    reasoning_chars = len(rc_field) if rc_field else max(0, len(content.strip()) - len(strip_think(content)))
    usage = (j or {}).get("usage") or {}
    out = {
        "ok": True,
        "text": text,
        "latency_ms": dt,
        "reasoning_used": bool(reasoning_chars),
        "reasoning_chars": reasoning_chars,
        "usage": {"prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens")},
    }
    if note:
        out["note"] = note
    return out


NAME_PROMPT = """下面是一条 AI 绘画条目的内容（英文 tag 串或英文句子）。请给它起一个中文名字：

1. 不超过 10 个字，不含任何标点、空格。
2. 直白易懂，一看就知道说的是什么；又带一点画面感、好记（可以带色彩词）。
3. 只输出名字本身，不要引号、解释或 Markdown（例：奶油白水手服）。

内容：
"""


def clean_name(raw):
    """把模型的回答清成「名字」：去围栏行、取第一行、去「名字：」前缀、去空白与标点，截到 10 个字。"""
    t = "\n".join(ln for ln in (raw or "").splitlines() if not ln.strip().startswith("```"))
    lines = [ln.strip() for ln in t.splitlines() if ln.strip()]
    t = lines[0] if lines else ""
    t = re.sub(r"^(?:名字|名称|条目名|条目名称|名字建议|name)\s*[:：]\s*", "", t, flags=re.I).strip()
    t = re.sub(r"[\s\W_]+", "", t, flags=re.UNICODE)
    return t[:10]


def llm_name(payload):
    """条目自动取名：刚提取出的文字 → 当前配置的模型 → 中文名（≤10 字，无标点）。"""
    base = (payload.get("base_url") or "").strip().rstrip("/")
    model = (payload.get("model") or "").strip()
    key = payload.get("api_key") or ""
    level = payload.get("reasoning") or "off"
    inp = (payload.get("text") or "").strip()
    try:
        max_tokens = int(payload.get("max_tokens") or 8192)
    except Exception:
        max_tokens = 8192
    if not base:
        return {"ok": False, "detail": "没填 API服务地址"}
    if not base.lower().startswith(("http://", "https://")):
        return {"ok": False, "detail": "API服务地址要以 http:// 或 https:// 开头"}
    if not model:
        return {"ok": False, "detail": "没填模型名"}
    if not inp:
        return {"ok": False, "detail": "没有可用来取名的文字"}
    full = NAME_PROMPT + inp
    t0 = time.time()
    note = ""
    msg = None
    content = ""
    name = ""
    j = None
    for _attempt in range(2):
        try:
            j, _used_level, note2 = _chat_with_fallback(base, model, key, [{"role": "user", "content": full}], level, max_tokens)
        except RuntimeError as e:
            return {"ok": False, "detail": str(e)}
        if note2:
            note = note2
        try:
            msg = j["choices"][0]["message"]
        except Exception:
            return {"ok": False, "detail": "返回体里没有 choices[0].message"}
        content = msg.get("content") or ""
        name = clean_name(strip_think(content))
        if name:
            break
        # 空内容：多半是思考把 max_tokens 吃光了 → 翻倍再试一次
        max_tokens *= 2
    if not name:
        return {"ok": False, "detail": "模型没返回可用的名字"}
    dt = int((time.time() - t0) * 1000)
    rc_field = (msg or {}).get("reasoning_content") or (msg or {}).get("reasoning") or ""
    reasoning_chars = len(rc_field) if rc_field else max(0, len(content.strip()) - len(strip_think(content)))
    usage = (j or {}).get("usage") or {}
    out = {
        "ok": True,
        "name": name,
        "latency_ms": dt,
        "reasoning_used": bool(reasoning_chars),
        "reasoning_chars": reasoning_chars,
        "usage": {"prompt_tokens": usage.get("prompt_tokens"), "completion_tokens": usage.get("completion_tokens")},
    }
    if note:
        out["note"] = note
    return out


def parse_editor_sections(raw):
    """把「LLM提示词编辑器」的回答切成 中文版 / 英文版 / 修改说明 三段（认 【中文版】、**中文版**、## 中文版、中文版： 等写法）。"""
    t = "\n".join(ln for ln in (raw or "").splitlines() if not ln.strip().startswith("```"))
    parts = _ED_HEAD.split(t)
    sec = {"zh": "", "en": "", "explain": ""}
    for i in range(1, len(parts), 2):
        key = parts[i].lower()
        body = (parts[i + 1] if i + 1 < len(parts) else "").strip()
        if "中文" in key:
            sec["zh"] = body
        elif "英文" in key or "english" in key:
            sec["en"] = body
        elif "修改说明" in key:
            sec["explain"] = body
    if not sec["zh"] and not sec["en"]:
        # 没认出段头 → 按行兜底：含中文的行当 zh、含英文字母的行当 en
        lines = [ln.strip() for ln in t.splitlines() if ln.strip()]
        sec["zh"] = next((ln for ln in lines if re.search(r"[\u4e00-\u9fff]", ln)), "")
        sec["en"] = next((ln for ln in lines if not re.search(r"[\u4e00-\u9fff]", ln) and re.search(r"[A-Za-z]", ln)), "")
    return sec


def llm_edit(payload):
    """LLM 提示词编辑器：系统提示词 + 当前提示词 + 新需求 → 原样回答（已滤思考）+ 三段解析。"""
    base = (payload.get("base_url") or "").strip().rstrip("/")
    model = (payload.get("model") or "").strip()
    key = payload.get("api_key") or ""
    level = payload.get("reasoning") or "off"
    system = payload.get("system") or ""
    current = payload.get("current") or ""
    request = payload.get("request") or ""
    try:
        max_tokens = int(payload.get("max_tokens") or 8192)
    except Exception:
        max_tokens = 8192
    if not base:
        return {"ok": False, "detail": "没填 API服务地址"}
    if not base.lower().startswith(("http://", "https://")):
        return {"ok": False, "detail": "API服务地址要以 http:// 或 https:// 开头"}
    if not model:
        return {"ok": False, "detail": "没填模型名"}
    if not request.strip():
        return {"ok": False, "detail": "没有新需求"}
    if not current.strip():
        return {"ok": False, "detail": "当前提示词是空的"}
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": f"当前提示词：\n{current}\n\n用户的新需求：\n{request}"},
    ]
    t0 = time.time()
    note = ""
    content = ""
    raw = ""
    msg = None
    j = None
    for _attempt in range(2):
        try:
            j, _used, note2 = _chat_with_fallback(base, model, key, messages, level, max_tokens)
        except RuntimeError as e:
            return {"ok": False, "detail": str(e)}
        if note2:
            note = note2
        try:
            msg = j["choices"][0]["message"]
        except Exception:
            return {"ok": False, "detail": "返回体里没有 choices[0].message"}
        content = msg.get("content") or ""
        raw = strip_think(content).strip()
        if raw:
            break
        max_tokens *= 2  # 空（多半思考吃光额度）→ 翻倍再试一次
    sec = parse_editor_sections(raw)
    dt = int((time.time() - t0) * 1000)
    rc_field = (msg or {}).get("reasoning_content") or (msg or {}).get("reasoning") or ""
    reasoning_chars = len(rc_field) if rc_field else max(0, len(content.strip()) - len(strip_think(content)))
    out = {
        "ok": True,
        "raw": raw,
        "zh": sec["zh"],
        "en": sec["en"],
        "explain": sec["explain"],
        "latency_ms": dt,
        "reasoning_used": bool(reasoning_chars),
        "reasoning_chars": reasoning_chars,
    }
    if note:
        out["note"] = note
    return out


# --------------------------------------------------------------------------- 路由
if PromptServer is not None:
    _routes = PromptServer.instance.routes

    @_routes.get("/text_mix/optimization/skills")
    async def _text_mix_optimization_skills(request):
        from .mix_optimize import catalog
        return web.json_response(await asyncio.to_thread(catalog))

    @_routes.get("/text_mix/bootstrap")
    async def _text_mix_bootstrap(request):
        data = await asyncio.to_thread(bootstrap_data)
        return web.json_response(data)

    @_routes.get("/text_mix/panel")
    async def _text_mix_panel_index(request):
        p = _panel_file("index.html")
        if p is None:
            return web.Response(status=404)
        return _file_response(p)

    @_routes.get("/text_mix/panel/{tail:.*}")
    async def _text_mix_panel_asset(request):
        p = _panel_file(request.match_info.get("tail", ""))
        if p is None:
            raise web.HTTPNotFound()
        return _file_response(p)

    @_routes.get("/text_mix/img/{slug}/{fname}")
    async def _text_mix_img(request):
        slug = request.match_info.get("slug", "")
        fname = request.match_info.get("fname", "")
        if not _slug_ok(slug) or not re.fullmatch(r"[A-Za-z0-9_.\-]{1,120}", fname or ""):
            raise web.HTTPNotFound()
        p = os.path.join(workshop_dir(), slug, "images", fname)
        if not os.path.isfile(p):
            raise web.HTTPNotFound()
        return _file_response(p)

    @_routes.post("/text_mix/settings")
    async def _text_mix_save_settings(request):
        try:
            payload = await request.json()
        except Exception:
            return web.json_response({"ok": False, "detail": "bad json"}, status=400)
        if not isinstance(payload, dict):
            return web.json_response({"ok": False, "detail": "bad payload"}, status=400)
        root = await asyncio.to_thread(ensure_workshop)
        await asyncio.to_thread(_write_json, os.path.join(root, "settings.json"), payload)
        return web.json_response({"ok": True})

    @_routes.post("/text_mix/libs")
    async def _text_mix_save_libs(request):
        try:
            payload = await request.json()
        except Exception:
            return web.json_response({"ok": False, "detail": "bad json"}, status=400)
        if not isinstance(payload, list):
            return web.json_response({"ok": False, "detail": "bad payload"}, status=400)
        root = await asyncio.to_thread(ensure_workshop)
        try:
            await asyncio.to_thread(save_libs, root, payload)
        except Exception as e:  # noqa: BLE001
            return web.json_response({"ok": False, "detail": str(e)}, status=500)
        return web.json_response({"ok": True})

    @_routes.post("/text_mix/llm/{action}")
    async def _text_mix_llm(request):
        action = request.match_info.get("action", "")
        fn = {"test": llm_test, "extract": llm_extract, "edit": llm_edit, "vision": llm_vision, "name": llm_name}.get(action)
        if fn is None:
            raise web.HTTPNotFound()
        try:
            payload = await request.json()
        except Exception:
            payload = {}
        if not isinstance(payload, dict):
            payload = {}
        out = await asyncio.to_thread(fn, payload)
        return web.json_response(out)
