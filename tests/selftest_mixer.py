"""String Mixer 系列无头自测：不依赖 ComfyUI，直接 importlib 加载节点模块并调用节点函数。

用法：python tests/selftest_mixer.py
覆盖：INPUT_TYPES 键完整性、模拟 ComfyUI 全参调用、默认全空、开关、
      纯空格跳过、trim、连接符 \\n / \\t 解码、段顺序、显示名。
"""

import importlib.util
import os
import sys

# Windows 控制台/CI runner 的 stdout 默认可能是 cp1252，中文和 emoji 会直接抛 UnicodeEncodeError。
# 这里强制 UTF-8，脚本才在任何环境下都能打印结果。
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)  # 本文件在 tests/ 下，插件根目录是上一级
INIT = os.path.join(ROOT, "__init__.py")

# 按"包"加载：python 看到 __init__.py 会自动给出 submodule_search_locations，
# 于是 __init__.py 里的相对导入和 nodes/* 子模块都能正常工作（和 ComfyUI 的加载方式一致）
spec = importlib.util.spec_from_file_location("string_mixer", INIT)
mod = importlib.util.module_from_spec(spec)
sys.modules["string_mixer"] = mod  # 子模块导入需要父包已经注册
spec.loader.exec_module(mod)
files_mod = mod.nodes.files  # 私有状态（_COMFY_BASE / _THUMB_CACHE）住在 files 模块里

failures = []


def check(name, got, expected):
    ok = got == expected
    print(f"  {'PASS' if ok else 'FAIL'}  {name}: {got!r}" + ("" if ok else f"  (期望 {expected!r})"))
    if not ok:
        failures.append(name)


def defaults_for(cls):
    """从 INPUT_TYPES 提取每个输入的默认值（模拟未连接端口的状态）。"""
    req = cls.INPUT_TYPES()["required"]
    return {k: v[1].get("default") for k, v in req.items()}


def run(cls, **overrides):
    """模拟 ComfyUI 调用：全部输入按 kwargs 传入，返回输出字符串。"""
    kwargs = defaults_for(cls)
    kwargs.update(overrides)
    return getattr(cls(), cls.FUNCTION)(**kwargs)[0]


# ---- 0) 模块级映射 ----
print("== 模块映射 ==")
check("注册表：mixer 家族 9 个 + classic 3 个",
      sorted(mod.NODE_CLASS_MAPPINGS),
      ["CameraRig", "PromptFileLoader", "PromptSanitizer", "PromptToggle",
       "StringMixer", "StringMixer5", "StringMixer7",
       "StringMixerClassic", "StringMixerClassic5", "StringMixerClassic7",
       "TextGateSplit", "TextSnapshot"])
check("显示名注册表与节点注册表一致", set(mod.NODE_DISPLAY_NAME_MAPPINGS), set(mod.NODE_CLASS_MAPPINGS))
check("旧 CameraMixer 已移除", "CameraMixer" in mod.NODE_CLASS_MAPPINGS, False)
check("3框版显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["StringMixer"], "🧵 文本混合 3 / Text Mix 3")
check("5框版显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["StringMixer5"], "🧵 文本混合 5 / Text Mix 5")
check("7框版显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["StringMixer7"], "🧵 文本混合 7 / Text Mix 7")
check("3框版类名未变（工作流兼容）",
      mod.NODE_CLASS_MAPPINGS["StringMixer"].__name__, "StringMixer")

for name, cls, n in [
    ("StringMixer (3-box)", mod.StringMixer, 3),
    ("StringMixer5 (5-box)", mod.StringMixer5, 5),
    ("StringMixer7 (7-box)", mod.StringMixer7, 7),
]:
    print(f"== {name} ==")
    req = cls.INPUT_TYPES()["required"]
    opt = cls.INPUT_TYPES().get("optional", {})

    # 键完整性：box_1..N + enable_1..N + separator（全是控件）
    expected_keys = {"separator"} | {
        f"box_{i}" for i in range(1, n + 1)
    } | {f"enable_{i}" for i in range(1, n + 1)}
    check(f"INPUT_TYPES 键完整（{len(expected_keys)} 个）", set(req), expected_keys)

    # 上游输入是纯端口（forceInput、不在 required 控件里）
    check("input_string 不在 required 控件里", "input_string" in req, False)
    check("input_string 是可选端口（forceInput）",
          opt.get("input_string", ({}, {}))[1].get("forceInput"), True)
    check("box 控件带占位提示",
          all(req[f"box_{i}"][1].get("placeholder") == mod.nodes.mixers.BOX_PLACEHOLDER
              for i in range(1, n + 1)), True)
    check("默认分隔符 ', '", req["separator"][1]["default"], ", ")

    # 模拟 ComfyUI 全参调用（签名必须能吃下所有输入键）
    check("默认全空 -> 空串", run(cls), "")
    check("不接上游（input_string=None）-> 照常合并", run(cls, **{f"box_{n}": "B"}), "B")

    # 上游输入 + 全部框开启且非空 -> 段顺序 上游 -> Box1..N
    kwargs = {f"box_{i}": f" b{i} " for i in range(1, n + 1)}
    check("段顺序 上游->Box1..N + trim", run(cls, input_string="EXT", **kwargs),
          ", ".join(["EXT"] + [f"b{i}" for i in range(1, n + 1)]))

    # 关掉中间一个框 -> 该段跳过
    if n >= 2:
        kwargs = {f"box_{i}": f"b{i}" for i in range(1, n + 1)}
        kwargs[f"enable_{n // 2 + 1}"] = False
        expected = [f"b{i}" for i in range(1, n + 1) if i != n // 2 + 1]
        check(f"关掉 box_{n // 2 + 1} -> 跳过", run(cls, **kwargs), ", ".join(expected))

    # 纯空格视为空 -> 跳过
    check("纯空格框被跳过", run(cls, input_string="A", **{f"box_{n}": "   "}), "A")

    # 连接符解码：字面 \n / \t
    check("连接符 \\n 解码", run(cls, input_string="A", **{f"box_{n}": "B"}, separator="\\n"), "A\nB")
    check("连接符 \\t 解码", run(cls, input_string="A", **{f"box_{n}": "B"}, separator="\\t"), "A\tB")
    check("空连接符", run(cls, input_string="A", **{f"box_{n}": "B"}, separator=""), "AB")

    # 全关 -> 空串
    off = {f"enable_{i}": False for i in range(1, n + 1)}
    check("全关 + 有内容 -> 空串", run(cls, input_string="", **{
        f"box_{i}": f"b{i}" for i in range(1, n + 1)
    }, **off), "")

# ---- Classic（老版 3/5/7：纯控件 + 分隔符，没有外部输入）----
for name, cls, n in [
    ("StringMixerClassic (3-box)", mod.StringMixerClassic, 3),
    ("StringMixerClassic5 (5-box)", mod.StringMixerClassic5, 5),
    ("StringMixerClassic7 (7-box)", mod.StringMixerClassic7, 7),
]:
    print(f"== {name} ==")
    spec = cls.INPUT_TYPES()
    req = spec["required"]
    expected_keys = {"separator"} | {f"box_{i}" for i in range(1, n + 1)} | {f"enable_{i}" for i in range(1, n + 1)}
    check(f"INPUT_TYPES 键完整（{len(expected_keys)} 个，无 input_string）", set(req), expected_keys)
    check("没有 optional（不带外部输入）", spec.get("optional", {}), {})
    check("默认分隔符是空格", req["separator"][1]["default"], " ")
    check("显示名带 Classic 后缀", mod.NODE_DISPLAY_NAME_MAPPINGS[cls.__name__].endswith("Classic"), True)
    check("默认全空 -> 空串", run(cls), "")
    kwargs = {f"box_{i}": f" b{i} " for i in range(1, n + 1)}
    check("全开 -> 按序合并（默认空格连接）", run(cls, **kwargs), " ".join(f"b{i}" for i in range(1, n + 1)))
    kwargs[f"enable_{n}"] = False
    check("关掉末格 -> 跳过", run(cls, **kwargs), " ".join(f"b{i}" for i in range(1, n)))
    check("连接符 \\n 解码", run(cls, box_1="A", box_2="B", separator="\\n") if n >= 2 else "A\nB", "A\nB")
    check("不认 input_string（传了也不影响）", run(cls, input_string="EXT", box_1="A"), "A")

# ---- PromptSanitizer（Prompt Sanitizer）----
print("== PromptSanitizer (Prompt Sanitizer) ==")
PS = mod.PromptSanitizer
req = PS.INPUT_TYPES()["required"]
optional = PS.INPUT_TYPES().get("optional", {})
check("INPUT_TYPES 键完整",
      set(req),
      {"string", "clean_weights", "weight_mode", "min_weight", "max_weight", "dedupe", "format"})
check("显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["PromptSanitizer"], "🧼 提示词净化 / Prompt Cleaner")
check("输入 string 是纯端口（forceInput，无文本框）", req["string"][1].get("forceInput"), True)
check("删除词项是可选多行框", optional.get("delete_items", (None, {}))[1].get("multiline"), True)
check("删除词项默认为空", optional.get("delete_items", (None, {}))[1].get("default"), "")
check("整项删除忽略大小写、权重、下划线与多余空格",
      run(PS, string="1girl, (MASTERPIECE:1.3), best_quality, Best   Quality, blue eyes",
          delete_items="masterpiece， best quality"), "1girl, blue eyes")
check("不删包含该词的其他词项，也不解释正则或通配符",
      run(PS, string="cat, (CAT:1.3), cat ears, catgirl, a girl with a cat, dog, dog*",
          delete_items="cat\ndog*"), "cat ears, catgirl, a girl with a cat, dog")
check("关闭常规清洗仍删除全部命中，保留其他项的原写法",
      run(PS, string="(red_hair:1.3), red hair:1.2, [red hair], BLUE_EYES, BLUE_EYES",
          clean_weights=False, dedupe=False, format=False, delete_items="red hair"),
      "BLUE_EYES, BLUE_EYES")
check("受保护标记不删，块内普通词和块外普通词都删",
      run(PS, string="cat, <|style|> ((Cat)) <|/style|>, dog, <|subject|>",
          delete_items="cat, <|style|>, <|/style|>, <|subject|>"),
      "<|style|> <|/style|>, dog, <|subject|>")
check("删除清空整行时不留空行，保留其他行的顺序",
      run(PS, string="a, cat\ncat\ndog, cat", delete_items="， CAT, " + chr(13) + chr(10)), "a\ndog")
check("全部词项命中可输出空串", run(PS, string="cat, (cat:1.3)", delete_items="cat"), "")
check("删除框只有空项时不改变常规清洗结果",
      run(PS, string="a。，b\n (cat:1.0), CAT, blue_eyes", delete_items="\n，\t,  "),
      run(PS, string="a。，b\n (cat:1.0), CAT, blue_eyes"))
check("逗号在权重括号内时仍按完整词项匹配",
      run(PS, string="a, (a, b:1.5), c", delete_items="(a, b:1.3)"), "a, c")

# 权重清洗 - normalize
check("标准 (w:1.5) 原样", run(PS, string="(sky:1.5), cloud"), "(sky:1.5), cloud")
check("嵌套 ((w)) -> 1.1", run(PS, string="((fire))"), "(fire:1.1)")
check("三层 (((w))) -> 1.21", run(PS, string="(((fire)))"), "(fire:1.21)")
check("嵌套带显式权重取显式", run(PS, string="((fire:1.3))"), "(fire:1.3)")
check("[w] -> 0.9", run(PS, string="[blur]"), "(blur:0.9)")
check("[w:1.2] 取显式", run(PS, string="[blur:1.2]"), "(blur:1.2)")
check("裸词:1.5 -> 加括号", run(PS, string="sky:1.5"), "(sky:1.5)")
check("3:4 不误判为权重", run(PS, string="ratio 3:4"), "ratio 3:4")
check("钳位上限 9.9 -> 8.0", run(PS, string="(sky:9.9)"), "(sky:8)")
check("钳位下限 0.05 -> 0.1", run(PS, string="(sky:0.05)"), "(sky:0.1)")
check("w==1.0 -> 裸词", run(PS, string="(sky:1.0)"), "sky")
check("括号内整数权重 (sky:2)", run(PS, string="(sky:2)"), "(sky:2)")
check("多词标签 (long exposure:1.2)", run(PS, string="(long exposure:1.2)"), "(long exposure:1.2)")
check("括号内逗号不切段", run(PS, string="(a, b:1.5), c"), "(a, b:1.5), c")
check("(sky:1.5) 与 sky 视为同一词", run(PS, string="(sky:1.5), sky"), "(sky:1.5)")

# 权重清洗 - strip_all
check("strip_all 剥光标记", run(PS, string="(sky:1.5), ((fire)), [blur]", weight_mode="strip_all"),
      "sky, fire, blur")

# 去重
check("忽略大小写去重", run(PS, string="cat, Cat, CAT"), "cat")
check("cat 与 cat:1.0 同词", run(PS, string="cat:1.0, cat"), "cat")
check("去重保留首次的权重", run(PS, string="(cat:1.5), cat"), "(cat:1.5)")
check("去重关 -> 全留", run(PS, string="cat, cat", dedupe=False), "cat, cat")
check("保序：幸存项相对顺序 == 原顺序", run(PS, string="zeta, alpha, zeta, mid, alpha"), "zeta, alpha, mid")

# 受保护块
check("style 块语法保留（真实用例，一字不动）",
      run(PS, string="<|style|> anime illustration, anime coloring <|/style|>"),
      "<|style|> anime illustration, anime coloring <|/style|>")
check("块内内容照常清洗",
      run(PS, string="<|style|> cat:1.5, ((fire)), cat <|/style|>"),
      "<|style|> (cat:1.5), (fire:1.1) <|/style|>")
check("去重不跨块边界（块内词不被块外同名词吃掉）",
      run(PS, string="cat, <|style|> cat, dog <|/style|>"),
      "cat, <|style|> cat, dog <|/style|>")
check("多块 + 块外正常去重",
      run(PS, string="<|style|> a <|/style|>, b, b, <|style|> c <|/style|>"),
      "<|style|> a <|/style|>, b, <|style|> c <|/style|>")
check("老式闭 token </style|> 也配块",
      run(PS, string="<|style|> cat:1.5 </style|>"),
      "<|style|> (cat:1.5) </style|>")
check("空块保留结构",
      run(PS, string="<|style|>   <|/style|>"),
      "<|style|> <|/style|>")
check("未配对 token 独立保留、不参与去重",
      run(PS, string="<|style|> a <|style|> b"),
      "<|style|>, a, <|style|>, b")

# 格式化
check("下划线变空格", run(PS, string="cyber_punk"), "cyber punk")
check("逗号标准化 a,,b,  c ,d", run(PS, string="a,,b,  c ,d"), "a, b, c, d")
check("format 关 -> 下划线保留", run(PS, string="cyber_punk", format=False), "cyber_punk")

# 组合 / 边界
check("组合示例", run(PS, string="(sky:1.5), sky, Cloud, 蓝天白云, cyber_punk, 蓝天白云"),
      "(sky:1.5), Cloud, 蓝天白云, cyber punk")
check("中文标签不被拆坏", run(PS, string="蓝天白云, 蓝天白云"), "蓝天白云")
check("空输入 -> 空串", run(PS, string=""), "")
check("全关 = 仅逗号拼接", run(PS, string="  cat ,  cat  ", clean_weights=False, dedupe=False, format=False),
      "cat, cat")

# ---- 3.3.0：句读标点归并 + 换行硬边界 ----
print("\n== PromptSanitizer: 句读标点归并 / 换行硬边界 ==")
check("句号+逗号连着 -> 保留句点（全角）", run(PS, string="a。，b"), "a。b")
check("句号+逗号连着 -> 保留句点（半对半）", run(PS, string="a。,b"), "a。b")
check("句点+逗号+回车 -> 句点、回车、下一句", run(PS, string="a。,\nb"), "a。\nb")
check("回车是硬边界：两行各自保留", run(PS, string="第一句。\n第二句。"), "第一句。\n第二句。")
check("空行删掉（含连续空行）", run(PS, string="a\n\n\nb"), "a\nb")
check("首尾空行去掉", run(PS, string="\na\nb\n"), "a\nb")
check("多行无标点不再压成一行", run(PS, string="1girl, blue hair\nmasterpiece"), "1girl, blue hair\nmasterpiece")
check("连续半角逗号照旧一个", run(PS, string="a,,b"), "a, b")
check("全角逗号重复压成一个（不当分隔符）", run(PS, string="a，，b"), "a，b")
check("优先级：句号 > 逗号", run(PS, string="你好。，世界"), "你好。世界")
check("优先级：问号 > 逗号", run(PS, string="a，？"), "a？")
check("优先级：分号 > 逗号", run(PS, string="a,;b"), "a;b")
check("同级混用按语境取形：中文留全角", run(PS, string="你好。.,你好"), "你好。你好")
check("同级混用按语境取形：英文留半角", run(PS, string="hello.。, world"), "hello. world")
check("只有一种字形时不转换", run(PS, string="hello。。"), "hello。")
check("豁免：!! 原样", run(PS, string="Wow!! yes"), "Wow!! yes")
check("豁免：?? 原样", run(PS, string="really?? yes"), "really?? yes")
check("豁免：？！ 原样", run(PS, string="真的？！"), "真的？！")
check("不豁免：连续句号压成一个", run(PS, string="a。。b"), "a。b")
check("不豁免：... 压成 .", run(PS, string="yes... ok"), "yes. ok")
check("省略号 …… 原样", run(PS, string="等等……然后"), "等等……然后")
check("破折号 —— 原样", run(PS, string="等等——然后"), "等等——然后")
check("引号原样", run(PS, string="“嗯”, 好"), "“嗯”, 好")
check("方括号原样", run(PS, string="【注】, a"), "【注】, a")
check("标点串中间夹空格也算连续", run(PS, string="a。 。b"), "a。b")
check("format 关 -> 标点不归并", run(PS, string="a。，b", format=False), "a。，b")
check("format 关 -> 换行仍是硬边界", run(PS, string="a\n\nb", format=False), "a\nb")
check("行尾孤逗号消失", run(PS, string="a,\nb"), "a\nb")
check("CRLF 归一成 LF", run(PS, string="line1。\r\nline2"), "line1。\nline2")
check("块内标点也归并（块内不拆行）",
      run(PS, string="<|style|> a。,\nb <|/style|>"), "<|style|> a。 b <|/style|>")
check("跨行去重仍共享 seen", run(PS, string="cat\ndog\ncat"), "cat\ndog")

# ---------------------------------------------------------------- PromptFileLoader
print("\n== PromptFileLoader (Prompt File Loader) ==")

import shutil
import tempfile

PFL = mod.PromptFileLoader
req = PFL.INPUT_TYPES()["required"]
check("INPUT_TYPES 键完整", sorted(req.keys()),
      ["affix", "directory", "file", "prefix", "suffix"])
check("显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["PromptFileLoader"], "📄 提示词文件 / Prompt File")
check("默认 directory 为空（= ComfyUI/input/prompts）", req["directory"][1]["default"], "")
check("file 下拉首项是「不读取文件」", req["file"][0][0], mod.NO_FILE)

tmp = tempfile.mkdtemp(prefix="pfl_test_")
_old_base = files_mod._COMFY_BASE
files_mod._COMFY_BASE = tmp  # 空目录 / 相对目录都落到临时目录下

d = os.path.join(tmp, "input", "prompts")
os.makedirs(d)


def _write(name, text, encoding="utf-8", base=d):
    p = os.path.join(base, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding=encoding) as f:
        f.write(text)
    return p


_write("b.txt", "B")
_write("A.txt", "A")
_write("c.png", "not a txt")
os.makedirs(os.path.join(d, "d.txt"))  # 名字像 txt 的目录不该被列出

check("只列 .txt 且忽略大小写排序", mod.list_txt_files(""), ["A.txt", "b.txt"])
check("默认选「不读取文件」-> 空串", run(PFL), "")
check("选「不读取文件」即使目录有文件 -> 空串", run(PFL, file=mod.NO_FILE), "")
check("文件不存在 -> 空串", run(PFL, file="gone.txt"), "")
check("非 .txt -> 空串", run(PFL, file="c.png"), "")
check("../ 越界 -> 空串", run(PFL, file="../evil.txt"), "")
check("子路径 -> 空串", run(PFL, file="sub/evil.txt"), "")

_write("multi.txt", "第一行\n第二行\n\n")
check("多行原样保留、末尾空白去掉", run(PFL, file="multi.txt"), "第一行\n第二行")

_write("bom.txt", "带 BOM 的中文", encoding="utf-8-sig")
check("utf-8-sig（BOM）正确解码", run(PFL, file="bom.txt"), "带 BOM 的中文")

_write("gbk.txt", "国标编码中文，测试", encoding="gbk")
check("gbk 回退正确解码", run(PFL, file="gbk.txt"), "国标编码中文，测试")

rel = os.path.join(tmp, "other")
os.makedirs(rel)
_write("x.txt", "别的目录", base=rel)

# ---- 前后缀模板 ----
_it = mod.PromptFileLoader.INPUT_TYPES()
check("前后缀：四个选项", _it["required"]["affix"][0], ["无", "MOSS", "Krea2", "自定义"])
check("前后缀：默认无", _it["required"]["affix"][1].get("default"), "无")
check("前后缀：自定义前缀默认空", _it["required"]["prefix"][1].get("default"), "")
check("前后缀：自定义后缀默认空", _it["required"]["suffix"][1].get("default"), "")

_write("body.txt", "cat, dog")
check("无 -> 正文原样", run(PFL, file="body.txt"), "cat, dog")
check("MOSS -> 前<|style|>空格 + 正文 + 空格<|/style|>",
      run(PFL, file="body.txt", affix="MOSS"), "<|style|> cat, dog <|/style|>")
check("Krea2 -> 两个冒号后都有空格",
      run(PFL, file="body.txt", affix="Krea2"), "Style: cat, dog Subject: ")
check("自定义 -> 只有前缀", run(PFL, file="body.txt", affix="自定义", prefix="A "), "A cat, dog")
check("自定义 -> 只有后缀", run(PFL, file="body.txt", affix="自定义", suffix=" B"), "cat, dog B")
check("自定义 -> 前后缀都用", run(PFL, file="body.txt", affix="自定义", prefix="[", suffix="]"),
      "[cat, dog]")
check("自定义 -> 都留空 = 原样", run(PFL, file="body.txt", affix="自定义"), "cat, dog")
check("非自定义时 prefix/suffix 不生效",
      run(PFL, file="body.txt", affix="MOSS", prefix="XX", suffix="YY"),
      "<|style|> cat, dog <|/style|>")
check("不读文件 -> 前后缀也不加", run(PFL, affix="MOSS"), "")
check("相对目录（相对 ComfyUI 根）", run(PFL, directory="other", file="x.txt"), "别的目录")
check("绝对目录", run(PFL, directory=rel, file="x.txt"), "别的目录")
check("目录不存在 -> 列表只有「不读取文件」", mod.list_txt_files("nope_donotexist"),
      [])
check("目录带引号也能认", run(PFL, directory=f'"{rel}"', file="x.txt"), "别的目录")

# 同名缩略图匹配 / 缩略图生成
_write("粗笔触.txt", "x")
_write("粗笔触.JPG", "fake")  # 只有扩展名大小写不同
check("同名图匹配（.JPG 大小写不敏感）",
      os.path.basename(mod.find_preview_image("", "粗笔触.txt") or ""), "粗笔触.JPG")
_write("赛璐璐.txt", "x")
_write("赛璐璐.png", "fake")
check("同名 png 命中", os.path.basename(mod.find_preview_image("", "赛璐璐.txt") or ""), "赛璐璐.png")
check("无同名图 -> None", mod.find_preview_image("", "multi.txt"), None)
check("哨兵「不读取文件」-> None", mod.find_preview_image("", mod.NO_FILE), None)
check("越界文件名 -> None", mod.find_preview_image("", "../evil.txt"), None)
check("非 txt 文件名 -> None", mod.find_preview_image("", "c.png"), None)

try:
    from PIL import Image as _Image
except ImportError:  # 没装 Pillow 的机器（CI、干净环境）跳过这组检查，别让整份自测挂掉
    _Image = None
    print("  SKIP  Pillow 未安装：跳过缩略图尺寸检查")

if _Image is not None:
    _big = os.path.join(d, "大图.txt")
    open(_big, "w", encoding="utf-8").write("x")
    _img_path = os.path.join(d, "大图.png")
    _Image.new("RGBA", (900, 600), (10, 200, 90, 128)).save(_img_path)
    _bytes, _mime = mod.preview_thumb(_img_path)
    check("缩略图是 png（保留透明）", _mime, "image/png")
    check("缩略图最长边 <= 320", max(_Image.open(__import__("io").BytesIO(_bytes)).size), 320)
files_mod._THUMB_CACHE.clear()

files_mod._COMFY_BASE = _old_base
shutil.rmtree(tmp, ignore_errors=True)

# ---------------------------------------------------------------- PromptToggle
print("\n== PromptToggle (Prompt Toggle) ==")

import json

PT = mod.PromptToggle
req = PT.INPUT_TYPES()["required"]
check("INPUT_TYPES 键", sorted(req.keys()), ["join_mode", "text"])
check("mask 是可选输入（界面上不出现）",
      "mask" in PT.INPUT_TYPES().get("optional", {}), True)
check("显示名", mod.NODE_DISPLAY_NAME_MAPPINGS["PromptToggle"], "💥 提示词炸词 / Prompt Toggle")
check("有可选上游端口",
      "upstream" in PT.INPUT_TYPES().get("optional", {}), True)


def segs(t):
    return [s for s, _ in mod.split_prompt_segments(t)]


check("英文逗号", segs("a, b, c"), ["a", "b", "c"])
check("中文标点 逗号句号分号", segs("天空，云。雨；风"), ["天空", "云", "雨", "风"])
check("换行也拆", segs("a\nb"), ["a", "b"])
check("括号内逗号不拆", segs("(a, b:1.2), c"), ["(a, b:1.2)", "c"])
check("嵌套括号不拆", segs("((a, b)), c"), ["((a, b))", "c"])
check("冒号不拆（护 3:4 与权重）", segs("ratio 3:4, (cat:1.2)"), ["ratio 3:4", "(cat:1.2)"])
check("style 块整块不拆", segs("<|style|> a, b <|/style|>"), ["<|style|> a, b <|/style|>"])
check("纯标点 -> 空", segs(" , , . "), [])
check("首尾空白去掉", segs("  a  ,  b  "), ["a", "b"])

check("默认全开", mod.apply_toggle("a, b, c", ""), "a, b, c")
check("关掉中间", mod.apply_toggle("a, b, c", json.dumps([1, 0, 1])), "a, c")
check("全关 -> 空串", mod.apply_toggle("a, b", json.dumps([0, 0])), "")
check("mask 长度不符 -> 全开", mod.apply_toggle("a, b, c", json.dumps([0])), "a, b, c")
check("mask 不是 JSON -> 全开", mod.apply_toggle("a, b", "not json"), "a, b")
check("original 模式保留原标点",
      mod.apply_toggle("a, b；c。d", json.dumps([1, 0, 1, 0]), "original"), "a；c")
check("original 模式保留逗号后的空格",
      mod.apply_toggle("a, b, c", json.dumps([1, 0, 1]), "original"), "a, c")
check("节点调用（关中间）", run(PT, text="a, b, c", mask=json.dumps([1, 0, 1])), "a, c")
check("拼接上游：上游整段在前，本节点结果在后",
      run(PT, text="a, b, c", mask=json.dumps([1, 0, 1]), upstream="x, y"), "x, y, a, c")
check("上游不参与片段开关（mask 只作用于编辑框）",
      run(PT, text="a, b", mask=json.dumps([0, 1]), upstream="x, y"), "x, y, b")
check("编辑框空 + 有上游 -> 只输出上游", run(PT, text="", upstream="x, y"), "x, y")
check("上游为空不影响输出", run(PT, text="a, b", upstream="   "), "a, b")
check("空文本 -> 空串", run(PT, text=""), "")

# --- 冒号标签（Krea2 那种 Style: / Subject:）---
split = mod.nodes.toggle.split_prompt_segments
check("冒号段单独炸出来：Style:",
      [b for b, _ in split("Style: anime, color")], ["Style:", "anime", "color"])
check("冒号段单独炸出来：中文冒号",
      [b for b, _ in split("风格：描写，光线")], ["风格：", "描写", "光线"])
check("冒号后没空格也拆", [b for b, _ in split("Style:anime")], ["Style:", "anime"])
check("3:4 比例不拆", [b for b, _ in split("ratio 3:4")], ["ratio 3:4"])
check("裸权重 cat:1.5 不拆", [b for b, _ in split("cat:1.5, dog")], ["cat:1.5", "dog"])
check("括号权重 (cat:1.2) 不拆", [b for b, _ in split("(cat:1.2), dog")], ["(cat:1.2)", "dog"])
check("受保护块里的冒号不拆",
      [b for b, _ in split("<|style|> a: b <|/style|>")], ["<|style|> a: b <|/style|>"])

_KREA = "Style: anime, flat color Subject: 1girl"
check("全开 = 原文，不重拼（两个炸词节点一致）",
      mod.apply_toggle(_KREA, json.dumps([1, 1, 1, 1, 1])), _KREA)
check("关掉最后一段：标签前用句点+空格",
      mod.apply_toggle(_KREA, json.dumps([1, 1, 1, 1, 0])),
      "Style: anime, flat color. Subject:")
check("original 模式：原样还原",
      mod.apply_toggle(_KREA, json.dumps([1, 1, 1, 1, 1]), "original"), _KREA)
check("关掉 Subject: 之后剩的段用逗号接",
      mod.apply_toggle(_KREA, json.dumps([1, 1, 1, 0, 1])),
      "Style: anime, flat color, 1girl")
check("关掉 Style: 之后不以空格开头",
      mod.apply_toggle(_KREA, json.dumps([0, 1, 1, 1, 1])),
      "anime, flat color. Subject: 1girl")
...
# --- 词片右上角的 × ：从文本里彻底删掉一段（drop_segment）
drop = mod.nodes.toggle.drop_segment
check("删中间一段（保留原标点）", drop("a, b, c, d", 2), "a, b, d")
check("删最后一段不留尾逗号", drop("a, b, c", 2), "a, b")
check("删第一段不留开头逗号", drop("a, b, c", 0), "b, c")
check("只剩一段时删光", drop("a", 0), "")
check("越界 -> 原样返回", drop("a, b", 9), "a, b")
check("换行也保留", drop("a\nb\nc", 1), "a\nc")
check("删掉标签后面的词：标签前仍是句点", drop("Style: anime, flat color Subject: 1girl", 1),
      "Style: flat color. Subject: 1girl")
check("冒号不参与分段（3:4 不被切开）", drop("3:4, cat", 1), "3:4")
check("删一段后重新拆分，片段数减一",
      [s for s, _ in mod.split_prompt_segments(drop("a, b, c", 1))], ["a", "c"])

# ---------------------------------------------------------------------- TextSnapshot
print()
print("TextSnapshot（文本闸门）")

_ts_it = mod.TextSnapshot.INPUT_TYPES()
check("快照：text 是多行控件", _ts_it["required"]["text"][1].get("multiline"), True)
check("快照：source 是端口（forceInput）", _ts_it["optional"]["source"][1].get("forceInput"), True)
check("快照：是输出节点（局部执行只认它）", mod.TextSnapshot.OUTPUT_NODE, True)
check("快照：返回一个 string", mod.TextSnapshot.RETURN_TYPES, ("STRING",))

_ts = mod.TextSnapshot()
_r = _ts.snapshot(text="改过的词", source="上游 原文")
check("快照：有内容时输出编辑框（不是上游）", _r["result"], ("改过的词",))
check("快照：上游原文回传前端", _r["ui"]["ts_source"], ["上游 原文"])
check("快照：段数", _r["ui"]["ts_count"], [1])
check("快照：接线标记", _r["ui"]["ts_linked"], [1])
check("快照：本次输出取自快照", _r["ui"]["ts_used"], [0])

_r0 = _ts.snapshot(text="", source=None)
check("空框 + 没上游：输出空", _r0["result"], ("",))
check("空框 + 没上游：标记为 0", _r0["ui"]["ts_linked"], [0])
check("空框 + 没上游：不算取自上游", _r0["ui"]["ts_used"], [0])

_r1 = _ts.snapshot(text="", source="")
check("空框 + 上游为空串：仍算接线", _r1["ui"]["ts_linked"], [1])
check("空框 + 上游为空串：输出仍为空", _r1["result"], ("",))

_rf = _ts.snapshot(text="", source="上游 原文")
check("空框 + 有上游：跟随，直接输出上游", _rf["result"], ("上游 原文",))
check("空框 + 有上游：标记本次取自上游", _rf["ui"]["ts_used"], [1])

_rw = _ts.snapshot(text="   \n ", source="上游 原文")
check("纯空白也算空框：跟随上游", _rw["result"], ("上游 原文",))

_rl = _ts.snapshot(text="", source=["甲乙", "丙丁"])
check("列表上游两段", _rl["ui"]["ts_count"], [2])
check("列表上游按空行拼接（跟随态直接输出）", _rl["result"], ("甲乙\n\n丙丁",))

_rn = _ts.snapshot(text="", source=123)
check("非字符串上游转成文本", _rn["result"], ("123",))

_rs = _ts.snapshot(text="空格里的快照", source="上游")
check("快照优先于上游", _rs["result"], ("空格里的快照",))

# ---- 闸门：被拦下的判定
_rb = _ts.snapshot(text="我的词", source="上游的另一些词")
check("闸门：上游不同 -> 报被拦下", _rb["ui"]["ts_blocked"], [1])
check("闸门：被拦时仍输出框内", _rb["result"], ("我的词",))

_rsame = _ts.snapshot(text="上游", source="上游")
check("闸门：框内与上游一致 -> 不算拦", _rsame["ui"]["ts_blocked"], [0])

_rblank = _ts.snapshot(text="上游 \n", source="上游")
check("闸门：只有空白差异 -> 不算拦", _rblank["ui"]["ts_blocked"], [0])

_rnone = _ts.snapshot(text="我的词", source=None)
check("闸门：没接上游 -> 不算拦", _rnone["ui"]["ts_blocked"], [0])

_rempty = _ts.snapshot(text="我的词", source="")
check("闸门：上游为空 -> 不算拦", _rempty["ui"]["ts_blocked"], [0])

_rgate = _ts.snapshot(text="   \n", source="上游词")
check("闸门：框内只有空白 -> 开闸，输出上游", _rgate["result"], ("上游词",))
check("闸门：开闸那次不算拦", _rgate["ui"]["ts_blocked"], [0])

# ---------------------------------------------------------------------- TextGateSplit
print()
print("TextGateSplit（闸门炸词）")

_gs_it = mod.TextGateSplit.INPUT_TYPES()
check("闸门炸词：join_mode 两个选项", _gs_it["required"]["join_mode"][0], ["comma", "original"])
check("闸门炸词：source 是端口", _gs_it["optional"]["source"][1].get("forceInput"), True)
check("闸门炸词：mask 是隐藏状态输入", _gs_it["optional"]["mask"][1].get("default"), "")
check("闸门炸词：是输出节点", mod.TextGateSplit.OUTPUT_NODE, True)

_gs = mod.TextGateSplit()


def gs(text, join_mode="comma", mask="", source=None, adopt=""):
    return _gs.run(text=text, join_mode=join_mode, mask=mask, source=source, adopt=adopt)


_r = gs("", source="红裙。长发; 微笑")
check("空框 -> 上游原样通过（不炸不重拼）", _r["result"], ("红裙。长发; 微笑",))
check("空框 -> 标记取自上游", _r["ui"]["ts_used"], [1])

_r = gs("红裙。长发; 微笑", mask=json.dumps([1, 1, 1]))
check("全开 -> 箱内原样（不动标点）", _r["result"], ("红裙。长发; 微笑",))
check("全开 -> 段数", _r["ui"]["tgs_total"], [3])
check("全开 -> 不算全关", _r["ui"]["tgs_all_off"], [0])

_r = gs("红裙, 长发, 微笑", mask=json.dumps([1, 0, 1]))
check("关中间一段 -> comma 重拼", _r["result"], ("红裙, 微笑",))
check("关中间一段 -> 开着的段数", _r["ui"]["tgs_kept"], [2])

_r = gs("红裙。长发; 微笑", join_mode="original", mask=json.dumps([1, 0, 1]))
check("关中间一段 -> original 保留原分隔符", _r["result"], ("红裙; 微笑",))

_r = gs("红裙, 长发", mask=json.dumps([0, 0]))
check("全关 -> 输出空", _r["result"], ("",))
check("全关 -> 报警标记", _r["ui"]["tgs_all_off"], [1])

_r = gs("红裙, 长发", mask=json.dumps([1, 0, 1]))
check("mask 长度对不上 -> 视为全开，箱内原样", _r["result"], ("红裙, 长发",))

_r = gs("红裙, 长发", mask="不是JSON")
check("mask 坏值 -> 视为全开", _r["result"], ("红裙, 长发",))

_r = gs("我的词", source="上游的另一些词")
check("箱内有字 + 上游不同 -> 报被拦下", _r["ui"]["ts_blocked"], [1])
check("被拦时仍输出箱内", _r["result"], ("我的词",))

_r = gs("红裙, 长发", mask=json.dumps([1, 0]))
check("上游为空不算拦", _r["ui"]["ts_blocked"], [0])

_r = gs("", source=None)
check("空框 + 没上游 -> 输出空", _r["result"], ("",))
check("空框 + 没上游 -> 不算取自上游", _r["ui"]["ts_used"], [0])

# adopt：没动过手时让新上游直接进来（本次就用新词），动过手则照旧拦
_r = gs("旧词, 旧的", mask=json.dumps([1, 1]), source="新词, 新的", adopt="1")
check("adopt=1 -> 本次直接输出新上游", _r["result"], ("新词, 新的",))
check("adopt=1 -> 标记已换词", _r["ui"]["tgs_adopted"], [1])
check("adopt=1 -> 取自上游", _r["ui"]["ts_used"], [1])
check("adopt=1 -> 不报拦下", _r["ui"]["ts_blocked"], [0])
check("adopt=1 -> 不误报全关", _r["ui"]["tgs_all_off"], [0])

_r = gs("旧词, 旧的", source="新词, 新的", adopt="1")
check("adopt=1 关过词也照换（关词由前端判为动过手，不该注入 1）", _r["result"], ("新词, 新的",))

_r = gs("我的词", source="上游的另一些词", adopt="0")
check("adopt=0 -> 照旧拦下", _r["ui"]["ts_blocked"], [1])
check("adopt=0 -> 输出箱内", _r["result"], ("我的词",))
check("adopt=0 -> 不算换词", _r["ui"]["tgs_adopted"], [0])

_r = gs("我的词", source="", adopt="1")
check("adopt=1 但上游为空 -> 保留箱内", _r["result"], ("我的词",))
check("adopt=1 但上游为空 -> 不算换词", _r["ui"]["tgs_adopted"], [0])

_r = gs("我的词", source=None, adopt="1")
check("adopt=1 但没接线 -> 保留箱内", _r["result"], ("我的词",))
check("adopt=1 但没接线 -> 不算换词", _r["ui"]["tgs_adopted"], [0])

_r = gs("", source="上游词", adopt="1")
check("adopt=1 且框空 -> 走框空那条路", _r["result"], ("上游词",))
check("adopt=1 且框空 -> 不算换词（本来就是空的）", _r["ui"]["tgs_adopted"], [0])

# ============================================================ CameraRig（天球相机）
print("\n--- CameraRig 天球相机 ---")
rig = importlib.import_module("string_mixer.nodes.camera_rig")


def rig_cfg(mode="bsk", az_cap=10.0):
    cfg = json.loads(json.dumps(rig.CAMERA_RIG_DEFAULTS))
    cfg["weight"]["mode"] = mode
    cfg["weight"]["caps"]["azimuth"] = az_cap
    return cfg


def rig_run(cfg, **kw):
    text, _info = rig.camera_rig_build(cfg, **kw)
    return text.split(", ")[0]   # 只看方位那一段，其余轴有各自的测试


# 档名归一化：中文档名 / 英文键都得落到 bsk|custom|raw，认不出来回空串。
check("档名归一化：三个中文档名",
      [rig._norm_weight_mode(m) for m in rig.CAMERA_RIG_WEIGHT_MODES], ["bsk", "custom", "raw"])
check("档名归一化：英文键大小写无关", rig._norm_weight_mode("CUSTOM"), "custom")
check("档名归一化：认不出来 -> 空串（回落 _cfg）", rig._norm_weight_mode("???"), "")

# 权重模式的唯一真源是 _cfg.weight.mode；weight_mode 输入不能把它压掉。
check("面板选 bsk 默认 -> 忽略自定义上限（10）",
      rig_run(rig_cfg("custom", 7.0), azimuth=0.0, weight_mode="bsk 默认"), "(from front:10.00)")
check("面板选自定义上限 7 -> 用 7",
      rig_run(rig_cfg("custom", 7.0), azimuth=0.0, weight_mode="自定义上限"), "(from front:7.00)")
check("weight_mode 不传 -> 全由 _cfg 决定",
      rig_run(rig_cfg("custom", 7.0), azimuth=0.0), "(from front:7.00)")
check("面板选裸词 -> 不出权重（末尾逗号是设计如此）",
      rig_run(rig_cfg("raw"), azimuth=0.0, weight_mode="关闭权重 (裸词)"), "from front,")
check("weighted 关 -> 裸词盖过一切",
      rig_run(rig_cfg("custom", 7.0), azimuth=0.0, weight_mode="自定义上限", weighted=False), "from front,")

print()
if failures:
    print(f"共 {len(failures)} 项失败：{failures}")
    sys.exit(1)
print("全部通过 ✔")
