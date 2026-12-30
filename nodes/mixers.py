"""String Mixer 家族（3/5/7 框）+ Prompt Sanitizer。

纯文本处理，不依赖 ComfyUI，可以单独 import 做单测。
"""
import json
import re

from . import mix_optimize
from .textscan import PROTECTED_TOKEN_RE, _split_segments  # noqa: F401

# 每格文本框空着时显示的占位提示（前端也认 INPUT_TYPES 里的 placeholder）
BOX_PLACEHOLDER = "直接输入，或点下方「打开面板」选择…"


class _StringMixerBase:
    """String Mixer 系列基类：INPUT_TYPES 生成与合并逻辑，子类只需声明 BOX_COUNT。"""

    BOX_COUNT = 0  # 子类必须覆盖

    @classmethod
    def INPUT_TYPES(cls):
        required = {}
        for i in range(1, cls.BOX_COUNT + 1):
            required[f"box_{i}"] = ("STRING", {
                "default": "", "multiline": True,
                "placeholder": BOX_PLACEHOLDER,
            })
            required[f"enable_{i}"] = ("BOOLEAN", {"default": True})
        required["separator"] = ("STRING", {"default": ", ", "multiline": False})
        # 上游输入是纯端口：不接线就没有（按空处理），没有可手填的文本框
        return {
            "required": required,
            "optional": {
                "input_string": ("STRING", {"forceInput": True}),
                "optimization": ("STRING", {"default": ""}),
            },
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("string",)
    FUNCTION = "merge"
    CATEGORY = "String-Mixer"
    OUTPUT_NODE = False
    HAS_INTERMEDIATE_OUTPUT = True  # Keep result details on cached graph runs.

    @staticmethod
    def _decode_separator(s):
        """把连接符里字面的 \\n / \\t 解码为真实换行 / Tab。"""
        if not s:
            return ""
        return s.replace("\\n", "\n").replace("\\t", "\t")

    @classmethod
    def IS_CHANGED(cls, optimization="", **kwargs):
        try:
            return mix_optimize.fingerprint(optimization, cls.BOX_COUNT, kwargs)
        except RuntimeError:
            # Let merge raise the actionable error instead of reusing a previous execution.
            return float("nan")

    def merge(self, separator, input_string=None, optimization="", **kwargs):
        jobs, profile = mix_optimize.resolve(optimization, self.BOX_COUNT, kwargs)
        replacements, report = {}, []
        for i, sid, raw, rules in jobs:
            try:
                result, cached = mix_optimize.optimize(sid, raw, rules, profile)
            except RuntimeError as exc:
                raise RuntimeError(f"文本混合第 {i} 格 · {sid}：{exc}") from None
            replacements[i] = result
            report.append({"index": i, "skill": sid, "original": raw, "text": result, "cached": cached})
        segments = [str(input_string).strip()] if input_string is not None else []
        for i in range(1, self.BOX_COUNT + 1):
            if kwargs.get(f"enable_{i}", False):
                segments.append(replacements.get(i, str(kwargs.get(f"box_{i}") or "").strip()))
        out = (self._decode_separator(separator).join(text for text in segments if text),)
        if not report:
            return out
        return {"ui": {"tmix_optimization": report, "tmix_optimization_recipient": mix_optimize.recipient(optimization)},
                "result": out}


class StringMixer(_StringMixerBase):
    """文本混合 3 / Text Mix 3：外部 string 与 3 个独立开关文本框合并。

    类名保持 StringMixer，兼容已存工作流。
    """

    BOX_COUNT = 3


class StringMixer5(_StringMixerBase):
    """文本混合 5 / Text Mix 5：外部 string 与 5 个独立开关文本框合并。"""

    BOX_COUNT = 5


class StringMixer7(_StringMixerBase):
    """文本混合 7 / Text Mix 7：外部 string 与 7 个独立开关文本框合并。"""

    BOX_COUNT = 7


class _StringMixerClassicBase:
    """Classic（老版）文本混合：只有 N 个开关文本框 + 分隔符。

    老样子的回归版：原生控件（没有面板、没有「本框启用」自绘按钮），也不带外部输入。
    新面板版请用 StringMixer / StringMixer5 / StringMixer7。
    """

    BOX_COUNT = 0

    @classmethod
    def INPUT_TYPES(cls):
        required = {}
        for i in range(1, cls.BOX_COUNT + 1):
            required[f"box_{i}"] = ("STRING", {"default": "", "multiline": True})
            required[f"enable_{i}"] = ("BOOLEAN", {"default": True})
        required["separator"] = ("STRING", {"default": " ", "multiline": False})
        return {"required": required}

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("string",)
    FUNCTION = "merge"
    CATEGORY = "String-Mixer"
    OUTPUT_NODE = False

    @staticmethod
    def _decode_separator(s):
        """把连接符里字面的 \\n / \\t 解码为真实换行 / Tab。"""
        if not s:
            return ""
        return s.replace("\\n", "\n").replace("\\t", "\t")

    def merge(self, separator, **kwargs):
        segments = []
        for i in range(1, self.BOX_COUNT + 1):
            text = kwargs.get(f"box_{i}", "")
            enabled = kwargs.get(f"enable_{i}", False)
            if enabled and text:
                trimmed = str(text).strip()
                if trimmed:
                    segments.append(trimmed)
        return (self._decode_separator(separator).join(segments),)


class StringMixerClassic(_StringMixerClassicBase):
    """文本混合 3 Classic / Text Mix 3 Classic：老版纯控件样式（无外部输入、无面板）。"""

    BOX_COUNT = 3


class StringMixerClassic5(_StringMixerClassicBase):
    """文本混合 5 Classic / Text Mix 5 Classic。"""

    BOX_COUNT = 5


class StringMixerClassic7(_StringMixerClassicBase):
    """文本混合 7 Classic / Text Mix 7 Classic。"""

    BOX_COUNT = 7


# ============================================================
# Prompt Sanitizer —— 纯逻辑段（不依赖 ComfyUI，可直接单测）
# ============================================================

# 受保护特殊 token：`<|style|>`、`</style|>`，以及任何 `<|...|>` / `</...|>` 形态
# 裸词:权重 要求小数点（避免把 "3:4" 这类比例误判成权重）；括号/方括号内允许整数
_BARE_WEIGHT_RE = re.compile(r":(-?\d+\.\d+)\s*$")
_BRACKET_WEIGHT_RE = re.compile(r":(-?\d+(?:\.\d+)?)\s*$")


def _split_word_weight(s, allow_int):
    """拆出末尾的 ':权重'，返回 (词身, 权重|None)。"""
    pattern = _BRACKET_WEIGHT_RE if allow_int else _BARE_WEIGHT_RE
    m = pattern.search(s)
    if m:
        return s[:m.start()].strip(), float(m.group(1))
    return s.strip(), None


def parse_weight_tag(tag):
    """解析单个标签的权重语法 -> (词身, 权重)。

    支持：(词:1.5) / ((词)) / (((词))) / [词] / [词:1.2] / 词:1.5 / 裸词。
    嵌套括号无显式权重时按 SD 隐式权重 (x)=1.0 / ((x))=1.1 / (((x)))=1.21；[词] = 0.9。
    """
    t = tag.strip()
    if t.startswith("[") and t.endswith("]") and len(t) >= 2:
        word, w = _split_word_weight(t[1:-1], allow_int=True)
        return word, (w if w is not None else 0.9)
    if t.startswith("(") and t.endswith(")") and len(t) >= 2:
        n_open = len(t) - len(t.lstrip("("))
        n_close = len(t) - len(t.rstrip(")"))
        if 0 < n_open == n_close:
            word, w = _split_word_weight(t[n_open:len(t) - n_close], allow_int=True)
            if w is None:
                # SD 隐式权重：(x)=1.0, ((x))=1.1, (((x)))=1.21
                w = 1.1 ** (n_open - 1)
            return word, w
        # 括号不配对：当普通文本落到下面的裸词分支
    word, w = _split_word_weight(t, allow_int=False)
    return word, (w if w is not None else 1.0)


def _fmt_weight(w):
    """2.00 -> '2'，1.10 -> '1.1'，1.21 -> '1.21'。"""
    s = f"{w:.2f}".rstrip("0").rstrip(".")
    return s if s else "0"




def _split_tags(text, separators=","):
    """按指定分隔符切标签，圆括号内不拆分；去首尾空白、丢空段。"""
    tags, buf, depth = [], [], 0
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch in separators and depth == 0:
            tags.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    tags.append("".join(buf))
    return [t.strip() for t in tags if t.strip()]


def _delete_key(word):
    """仅供整项删除比较；不影响实际渲染或现有去重键。"""
    return " ".join(word.replace("_", " ").casefold().split())


def _parse_delete_items(text):
    keys = set()
    for line in (text or "").splitlines():
        for tag in _split_tags(line, separators=",，"):
            word, _ = parse_weight_tag(tag)
            key = _delete_key(word)
            if key:
                keys.add(key)
    return keys


def _render_tags(chunk, seen, clean_weights, weight_mode,
                 min_weight, max_weight, dedupe, fmt, delete_keys):
    """切标签 -> 整项删除 -> 清洗 -> 去重（共享 seen）-> 格式化。"""
    out = []
    for tag in _split_tags(chunk):
        word, w = parse_weight_tag(tag) if clean_weights or delete_keys else (tag, 1.0)
        if delete_keys and _delete_key(word) in delete_keys:
            continue
        if clean_weights:
            if weight_mode == "strip_all":
                rendered = word
            else:
                w = round(max(min_weight, min(max_weight, w)), 2)
                rendered = word if w == 1.0 else f"({word}:{_fmt_weight(w)})"
            key_src = word  # 去重键用词身，(sky:1.5) 与 sky 视为同一词
        else:
            rendered = tag
            key_src = tag
        if dedupe:
            key = key_src.lower()
            if key in seen:
                continue
            seen.add(key)
        if fmt:
            rendered = re.sub(r"\s+", " ", rendered.replace("_", " ")).strip()
        out.append(rendered)
    return out


# ---------- 句读标点归并（format 开关的一部分） ----------
# 参与归并的「句读类」标点：族 -> (中文全角形, 英文半角形|None)
_PUNCT_FAMILIES = {
    "period": ("。", "."),
    "question": ("？", "?"),
    "exclaim": ("！", "!"),
    "semi": ("；", ";"),
    "colon": ("：", ":"),
    "comma": ("，", ","),
    "dunhao": ("、", None),
}
# 一串里混着不同标点时保留谁（越靠前越优先）
_PUNCT_PRIORITY = ["period", "question", "exclaim", "semi", "colon", "comma", "dunhao"]
_PUNCT_CHAR = {}  # 字符 -> (族, 是否全角)
for _fam, (_cn, _en) in _PUNCT_FAMILIES.items():
    _PUNCT_CHAR[_cn] = (_fam, True)
    if _en:
        _PUNCT_CHAR[_en] = (_fam, False)

# 连续标点串：≥2 个句读标点，中间只允许夹空格 / Tab（夹空格的也算同一串，一并吃掉）
_PUNCT_RUN_RE = re.compile(
    rf"[{re.escape(''.join(_PUNCT_CHAR))}](?:[ \t]*[{re.escape(''.join(_PUNCT_CHAR))}])+"
)

# 表达性重复豁免：整串只由感叹号 / 问号构成时原样保留（!! ?? ？！ ...）。
# 连续句号不豁免（"。。" 及以上必压成一个）。
_EXEMPT_FAMILIES = {"question", "exclaim"}


def _is_cjk_context(ch):
    """标点前一个字符算中文语境还是英文语境（全/半角混用时决定取哪个字形）。"""
    o = ord(ch)
    return (
        0x2010 <= o <= 0x2027      # — – ‘ ’ “ ” … 等中文里常用的标点
        or 0x3000 <= o <= 0x303F   # 中文标点（。《》「」…）
        or 0x3040 <= o <= 0x30FF   # 假名
        or 0x3400 <= o <= 0x4DBF   # CJK 扩展 A
        or 0x4E00 <= o <= 0x9FFF   # CJK 基本区
        or 0xAC00 <= o <= 0xD7AF   # 谚文
        or 0xF900 <= o <= 0xFAFF   # CJK 兼容汉字
        or 0xFF00 <= o <= 0xFFEF   # 全角形式
    )


def _punct_context_char(line, start, end):
    """标点串前一个非空白字符；行首没有就看后一个；都没有返回 None。"""
    i = start - 1
    while i >= 0 and line[i] in " \t":
        i -= 1
    if i >= 0:
        return line[i]
    j = end
    while j < len(line) and line[j] in " \t":
        j += 1
    if j < len(line):
        return line[j]
    return None


def _collapse_punct_run(m):
    """一串（≥2 个）句读标点 -> 一个。"""
    run = m.group(0)
    chars = [c for c in run if c in _PUNCT_CHAR]
    fams = {_PUNCT_CHAR[c][0] for c in chars}
    if fams <= _EXEMPT_FAMILIES:
        return run  # !! / ?? / ？！ 这类表达性重复不动
    fam = min(fams, key=_PUNCT_PRIORITY.index)  # 保留优先级最高的那个族
    forms = [c for c in chars if _PUNCT_CHAR[c][0] == fam]
    cn, en = _PUNCT_FAMILIES[fam]
    has_cn = cn in forms
    has_en = en is not None and en in forms
    if not (has_cn and has_en):
        return forms[0]  # 只有一种字形：原样保留，不做全半角转换
    ctx = _punct_context_char(m.string, m.start(), m.end())
    want_cn = ctx is None or _is_cjk_context(ctx)
    return cn if want_cn else en


def dedupe_punct(line):
    """把一行文本里的连续句读标点归并成一个（format 开关的一部分）。"""
    return _PUNCT_RUN_RE.sub(_collapse_punct_run, line)


def _render_line(line, seen, clean_weights, weight_mode,
                 min_weight, max_weight, dedupe, fmt, delete_keys):
    """先按原规则归并标点，再拆词项、整项删除和常规清洗。"""
    if fmt:
        line = dedupe_punct(line)
    return _render_tags(line, seen, clean_weights, weight_mode,
                        min_weight, max_weight, dedupe, fmt, delete_keys)


def sanitize_prompt(text, clean_weights=True, weight_mode="normalize",
                    min_weight=0.1, max_weight=8.0, dedupe=True, fmt=True, delete_items=""):
    """三段管线：权重清洗 -> 去重 -> 格式化。保序（幸存项相对顺序 == 原顺序）。

    换行是硬边界：按行处理，行内用 ", " 连接词项，行间保留 "\n"，空行删掉
    （CRLF / CR 先归一成 LF）。

    格式化（fmt）额外做句读标点归并——连续的一串句读标点（中间只隔空格/Tab 也算
    同一串）压成一个：
      * 混着不同标点时保留优先级最高的族：
        句号 > 问号 > 感叹号 > 分号 > 冒号 > 逗号 > 顿号；
      * 全/半角混用（如 "。."、".,"）看标点前一个字符的语种取形：中文语境留全角，
        英文语境留半角；只有一种字形时不改字形；
      * 整串只由感叹号/问号构成（!! ?? ？！ 等）豁免不压；连续句号不豁免；
      * "…"、"—"、引号、括号不在归并集合里，原样不动。

    受保护块（<|style|> ... <|/style|> 等）整体保留：块内内容照常走
    清洗/去重/格式化（去重不跨块边界、块内不拆行），开闭 token 与块内内容之间
    不插逗号；未配对的独立受保护 token 原样保留、不参与去重。
    """
    if not text:
        return ""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    delete_keys = _parse_delete_items(delete_items)
    lines = [[]]  # 每行一个 unit 列表；换行是硬边界
    seen = set()
    for seg in _split_segments(text):
        kind = seg[0]
        if kind == "block":
            open_tok, inner, close_tok = seg[1]
            # 块内内容独立去重（全新 seen），不与块外互吃；块内不拆行
            inner_units = _render_line(inner.replace("\n", " "), set(),
                                       clean_weights, weight_mode,
                                       min_weight, max_weight, dedupe, fmt, delete_keys)
            inner_str = ", ".join(inner_units)
            lines[-1].append(f"{open_tok} {inner_str} {close_tok}" if inner_str
                             else f"{open_tok} {close_tok}")
        elif kind == "token":
            lines[-1].append(seg[1])
        else:
            for i, part in enumerate(seg[1].split("\n")):
                if i > 0:
                    lines.append([])
                lines[-1].extend(_render_line(part, seen, clean_weights, weight_mode,
                                              min_weight, max_weight, dedupe, fmt, delete_keys))
    rendered = [", ".join(x for x in ln if x) for ln in lines]
    rendered = [ln for ln in rendered if ln.strip()]
    return "\n".join(rendered)


class PromptSanitizer:
    """Prompt Sanitizer：纯提示词清洗节点（权重清洗 / 去重 / 格式化，三个独立开关）。

    上游提示词使用纯 string 端口；末尾多行框可选填待删除的词项。
    命中的整项在权重清洗和去重之前过滤；输出保序。
    换行是硬边界：按行处理、行间保留换行、空行删掉。
    格式化（format）额外做句读标点归并（连续标点串压成一个，句号优先；详见
    sanitize_prompt 的说明）。
    受保护块（<|style|> ... <|/style|> 等）整体保留，开闭 token 与块内内容
    之间不插逗号，块内内容照常处理但去重不跨块边界。
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "string": ("STRING", {"forceInput": True}),
            "clean_weights": ("BOOLEAN", {
                "default": True,
                "tooltip": "权重清洗：normalize=统一 (词:w) 语法并钳位到范围；strip_all=剥掉全部权重标记",
            }),
            "weight_mode": (["normalize", "strip_all"], {
                "default": "normalize",
                "tooltip": "normalize=规范化+钳位；strip_all=删光所有权重标记（如 (sky:1.5) -> sky）",
            }),
            "min_weight": ("FLOAT", {
                "default": 0.1, "min": 0.05, "max": 10.0, "step": 0.05,
                "tooltip": "权重下限（normalize 模式生效）",
            }),
            "max_weight": ("FLOAT", {
                "default": 8.0, "min": 0.1, "max": 100.0, "step": 0.1,
                "tooltip": "权重上限（normalize 模式生效）",
            }),
            "dedupe": ("BOOLEAN", {
                "default": True,
                "tooltip": "去重：忽略大小写，cat 与 cat:1.0 视为同一词；保留首次出现，顺序不变",
            }),
            "format": ("BOOLEAN", {
                "default": True,
                "tooltip": "格式化：下划线变空格、连续空白压缩、句读标点归并（连续一串标点压成一个，句号优先；!!/?? 豁免）。换行保留为行边界、逗号统一 ', ' 连接恒生效",
            }),
        }, "optional": {
            "delete_items": ("STRING", {
                "default": "", "multiline": True, "display_name": "删除词项",
                "placeholder": "删除词项",
                "tooltip": "换行或中英文逗号分隔；整项匹配，忽略大小写、权重、下划线与多余空白。留空只做常规清洗。",
            }),
        }}

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("string",)
    FUNCTION = "sanitize"
    CATEGORY = "String-Mixer"
    OUTPUT_NODE = False

    def sanitize(self, string, clean_weights, weight_mode,
                 min_weight, max_weight, dedupe, format, delete_items=""):
        return (sanitize_prompt(
            string,
            clean_weights=clean_weights,
            weight_mode=weight_mode,
            min_weight=min_weight,
            max_weight=max_weight,
            dedupe=dedupe,
            fmt=format,
            delete_items=delete_items,
        ),)
