"""
String Mixer 系列 — ComfyUI 节点

功能：把一个外部 string 输入（可接端口，也可直接在控件里填）与 N 个内部文本框合并输出。
每个内部文本框各有一个独立开关（checkbox）；关掉后该框内容不参与合并。
外部输入端口未连接时视为空，自动跳过。

系列成员（仅内部文本框数量不同，合并规则完全一致）：
  * StringMixer    -> String Mixer (3-box)   3 个框
  * StringMixer5   -> String Mixer (5-box)   5 个框
  * StringMixer7   -> String Mixer (7-box)   7 个框
3 框版类名保持 StringMixer，确保已存工作流继续兼容。

注：input_string 在 Python 侧是普通 STRING 输入。现代 ComfyUI 前端里「控件」与
「端口」是共存的（每个控件旁自带连接点），不需要 JS 转换；只有很旧的前端才会
只剩文本框、无法连线。

合并规则（系列通用）：
  * 段顺序固定为：外部输入 -> Box 1 -> ... -> Box N。
  * 一段只有在「开启 且 非空」时才参与合并（纯空格视为空，一律跳过）。
  * 参与合并的段会先去掉首尾空白，再用「连接符」连接。
  * 若没有任何段满足条件，输出为空字符串。

连接符（separator）：
  * 单行 STRING，默认一个空格。
  * 支持把字面的 \\n / \\t 解码为真实换行 / Tab，方便做换行分隔。

PromptSanitizer -> Prompt Sanitizer（纯清洗节点，输入是 forceInput 的 string 端口，没有文本框）：
  三段固定管线：权重清洗 -> 去重 -> 格式化，三个功能各自独立开关。
  * 换行是硬边界：按行处理，行内仍按 ", " 连接词项，行间保留换行，空行删掉
    （CRLF / CR 先归一成 LF）。不受 format 开关影响。
  * 权重清洗（clean_weights）：
      - normalize：统一语法为 (词:w)；嵌套括号按 SD 隐式权重 (x)=1.0 / ((x))=1.1 / (((x)))=1.21，
        [词] = 0.9，裸词:1.5（要求小数点，避免误伤 "3:4"）；
        钳位到 [min_weight, max_weight]，保留两位小数，w==1.0 时输出裸词。
      - strip_all：剥掉全部权重标记，只留词。
  * 去重（dedupe）：忽略大小写，以「去掉权重后的词身」为键，cat 与 cat:1.0 视为同一词；
    保留首次出现（提示词前段权重高）。去重跨行共享。
  * 格式化（format）：下划线变空格、连续空白压缩，外加「句读标点归并」——
    连续的一串句读标点（。. ？? ！! ；; ：: ，, 、，中间只隔空格/Tab 也算同一串）
    压成一个；混着不同标点时保留优先级最高的族（句号 > 问号 > 感叹号 > 分号 >
    冒号 > 逗号 > 顿号）；全/半角混用（如 "。."）看标点前一个字符的语种取形
    （中文留全角、英文留半角），只有一种字形时不转换；整串只由感叹号/问号构成
    （!! ?? ？！ 等）豁免不压，连续句号不豁免；省略号 …、破折号 —、引号、括号不动。
    注意：逗号（半角 ,）统一以 ", " 连接是管线本身的拼接动作，恒生效。
  * 受保护块：开 `<|name|>` + 对应闭 `<|/name|>`（或 `</name|>`）整体保留——
    块内内容照常走清洗/去重/格式化（去重不跨块边界、块内不拆行），开闭 token 与块内内容
    之间不插逗号（保住 "<|style|> 内容 <|/style|>" 语法）；
    未配对的独立受保护 token 原样保留、不参与去重（出现几次留几次）。
  * 保序：输出中幸存词/ token 的相对顺序恒等于原顺序。

PromptFileLoader -> Prompt File Loader（从指定目录读一个 .txt，作为 string 输出）：
  * 目录（directory）：留空 = ComfyUI/input/prompts；相对路径相对 ComfyUI 根；也可填绝对路径。
  * 文件（file）：下拉列表 = 该目录下所有 .txt，最前面一项「（不读取文件）」。
    改完目录点节点上的「刷新文件列表」按钮重扫（JS 向后端要一次列表）。
  * 每次执行时现读文件：改完 txt 直接重跑，不用重启 ComfyUI。
  * 输出保留文件内部换行，只去掉末尾空白。
  * 不读取 / 文件不存在 / 越界路径 -> 输出空串（不抛错，方便批量跑）。
  * 编码依次尝试 utf-8-sig -> gbk -> latin-1。
  * 悬停预览：鼠标停在 file 控件或下拉列表中的某一项上，显示同目录同主文件名的
    jpg/jpeg/png/webp 缩略图（最长边 320px，后端用 PIL 缓存）；没有同名图就不显示。

PromptToggle -> Prompt Toggle（编辑框 + 按标点拆出的可点片段）：
  * 拆分：中英文逗号、句号、分号、换行；成对标点（() [] {} （） 【】 《》 〈〉 「」 『』 “” ‘’ <>）
    配对成功时内部整块不拆，<|...|> 块同样整块；刻意不切冒号（标签冒号除外）。
  * 片段开关存在节点属性里（前端写 properties，随工作流保存），排队时由前端注入 mask 输入；
    节点界面上没有 mask 控件，mask 是可选输入（API 调用不传 = 全开）。
  * join_mode：comma=用 ", " 拼接；original=保留原来的标点。
  * upstream（拼接上游）：上游文本整段排在前，本节点结果接在后面，不参与片段开关。
  * 界面：片段排在编辑框下方，点一下切换；节点高度有下限，超出滚动，拖高才铺开。
  * 片段面板（两个炸词节点共用 web_extensions/chip_panel.js）：
      - 单击 = 开关（为双击让路，延迟约 220ms 生效）；按住拖动 = 换位置（真改文本框顺序，开关与权重跟着词走）
      - 双击 = 就地改这一段：词片原地变成输入框，Enter / 点别处提交，Esc 取消；
        提交后只替换那一段的原文区间（别的标点不动），新词写回上方编辑框
      - 双击词片之间的空白 = 在这个位置插入新的一段（新词默认开启，只多插一个分隔符）；
        悬停在空白处会显示一条竖线标出插入点；词片区任何非词片位置都算，含行尾与片尾空白
      - 左侧竖排 ＋/－ = 权重 ±0.05，夹在 0.05–2.00，写进文本框（裸词 -> (词:1.15)，
        回到 1.00 自动去括号）；LoRA 段改它自己的强度（0–2.00），不套外层括号
      - 右侧 × = 从文本框删掉这一段；「撤销」管删/拖/权重/编辑，10 秒内有效
      - 最左边的锁 = 逐词锁（最高权限）：钉住的段不会被 × / 双击清空 / ✕ 清空框 /
        换新词 / 蓄水删掉；按归一化词键认词（大小写折叠、下划线当空格、不剥权重），
        重排、去重之后锁还认得那个词。锁只管"删"，不管"输出"——关掉的锁定词照样不进输出。
        换新词时：新词里有同一个锁词 -> 落在新词给的位置；没有 -> 追加到整篇末尾

蓄水模式（文本闸门 / 闸门炸词都有）：
  * 状态条上的 💧 按钮切换。开着时永不拦：每次执行把上游里「账本里没有的段」
    接到框内文本末尾（按段查重，不按整句），只增不减。
  * 归一键 = 大小写折叠 + 下划线当空格 + 压缩空白（不剥权重）；账本存 properties，
    不设上限；✕ 清空框会连账本一起清。
  * 没有"强制再蓄"这一档：蓄水时点 ✎ 和正常排队同一条路，只蓄新词。

TextSnapshot -> 文本闸门 ⛩（闸门：框空放上游进来，有字就拦下上游）：
  * 状态由"框里有没有字"表达（无意义空格/换行不算），没有额外开关：
      - 框空 + 接了上游 -> 闸门开着：执行时上游整段流进来，写进框，之后可直接改
      - 框空 + 没接上游 -> 空：没上游也没内容（界面红字直说，不静默）
      - 框里有字       -> 闸门关着：只输出框里的字；上游不同则报警"被拦下"
      - 清空框 / 点 ✕   -> 重新开闸
  * 写控件只发生在两处：①框是空的（没东西可丢）②用户点了「放入上游」并确认过。
    有字时的 queue 绝不写框。
  * 「放入上游」只跑本节点和它的上游（局部执行 + 执行缓存），不跑整条工作流。
  * ui 回报 ts_source / ts_count / ts_linked / ts_used / ts_blocked：
    ts_used=1 表示本次输出取自上游，ts_blocked=1 表示上游有内容但和框里不一样、被拦下了。

TextGateSplit -> 闸门炸词 ⛩（闸门 + 按标点炸开成可开关片段）：
  * 闸门段与 TextSnapshot 完全一致（框空放上游进来并写进框；有字只输出框内、上游有差异则报警）。
  * 炸词段复用 PromptToggle 的拆分：中英文逗号和句号、分号、换行都算分隔点；
    括号里的 (cat:1.2)、<|...|> 块整块不拆。关掉的片段不进输出。
  * 输出规则：框空 -> 上游原样；片段全开 -> 框内原样（都不重拼标点）；
    有关掉的片段 -> 按 join_mode 重拼（comma/original）；片段全关 -> 空串 + 界面红字报警。
  * 开关状态存在节点 properties（tgs_mask），排队时由前端注入 mask 输入，界面上没有那一行控件。
  * 开关按文字内容接续：改字或上游流入后，同一段词保持原来的开关状态（与 PromptToggle 一致）。
  * 片段面板与 PromptToggle 是同一份（chip_panel.js）：单击开关 / 双击就地改词 / 拖动排序 / ＋－调权重 / × 删词 / 最左的锁钉住某一段。
  * 逐词锁与状态条上的 🔒（冻结整框，properties.tgs_lock）是两件事：前者钉一个词，后者冻结整个框。
    ✕ 清空只清没锁的部分，账本里保留锁定键（否则上游会把锁词再蓄一遍）；只剩锁词时闸门仍算开着。
    蓄水时锁定词当"已经有了"，上游再送一遍也不会蓄第二份。

CameraRig -> Camera Rig（天球相机，输出相机提示词）：
  * 相机在一颗天球表面连续运动：左右拖改方位、上下拖改俯仰，滚轮 / 右侧滑轨改景别。
  * 档位化：镜头（鱼眼/广角/标准/长焦/关）、景深（浅/轻/标准/深/关）都是按钮；
    倾斜是开关；没有焦距 mm / 光圈 f 这类数字输入。
  * 权重照 bsk：方位总预算 10、高度 |el|×11、距离/景深/倾斜恒 1.0；可切自定义上限。
  * 方位 ±5° 死区：正前/正后/正左/正右内只出那一个方向、权重吃满。
  * 文案与权重上限存在 properties.camera_rig_cfg（JSON，面板里改）；
    三轴与档位存在 properties.camera_rig_vals，排队时由前端注入 inputs。
  * 前端不实现算法：预览文本来自 /camera_rig/preview 的返回值，跟节点的 build()
    是同一个 camera_rig_build()，界面显示不会和真输出漂移。
"""

# ---------------------------------------------------------------------------
# 插件入口：这里只做「汇总注册」；节点实现分别在
#   nodes/        纯文本 / 相机类节点（mixer 家族，不联网）
#   skillprompt/  LLM 写词 + 布局编译（子包，自带 endpoint 配置与规则书）
# ---------------------------------------------------------------------------
from .nodes import NODE_CLASS_MAPPINGS as _MIXER_CLASSES
from .nodes import NODE_DISPLAY_NAME_MAPPINGS as _MIXER_NAMES

NODE_CLASS_MAPPINGS = dict(_MIXER_CLASSES)
NODE_DISPLAY_NAME_MAPPINGS = dict(_MIXER_NAMES)

try:
    from .skillprompt import NODE_CLASS_MAPPINGS as _SP_CLASSES
    from .skillprompt import NODE_DISPLAY_NAME_MAPPINGS as _SP_NAMES
except Exception as _exc:  # 子包出问题不该拖垮 mixer 家族
    print(f"[string-mixer] SkillPrompt 子包未加载：{_exc!r}")
else:
    NODE_CLASS_MAPPINGS.update(_SP_CLASSES)
    NODE_DISPLAY_NAME_MAPPINGS.update(_SP_NAMES)

# 前端扩展目录：ComfyUI 只在这个属性存在时才加载 web_extensions/ 里的 .js
WEB_DIRECTORY = "./web_extensions"


# ---------------------------------------------------------------------------
# 兼容导出：拆模块之前所有名字都在根 __init__.py 上，脚本和单测按名字取；
# 这里继续透出一份，别让外部脚本集体失效。
# ---------------------------------------------------------------------------
from .nodes.camera_rig import (  # noqa: E402,F401
    CAMERA_RIG_DEFAULTS,
    CAMERA_RIG_WEIGHT_MODES,
    CameraRig,
    camera_rig_build,
    camera_rig_cfg,
)
from .nodes.files import (  # noqa: E402,F401
    NO_FILE,
    PromptFileLoader,
    find_preview_image,
    list_txt_files,
    preview_thumb,
)
from .nodes.gates import (  # noqa: E402,F401
    TextGateSplit,
    TextSnapshot,
    absorb_upstream,
    append_chunk,
    parse_reservoir,
    seg_key,
)
from .nodes.mixers import (  # noqa: E402,F401
    PromptSanitizer,
    StringMixer,
    StringMixer5,
    StringMixer7,
    StringMixerClassic,
    StringMixerClassic5,
    StringMixerClassic7,
    sanitize_prompt,
)
from .nodes.toggle import (  # noqa: E402,F401
    PromptToggle,
    adjust_weight,
    apply_toggle,
    compose_bodies,
    drop_segment,
    edit_segment,
    format_weight,
    insert_segment,
    keep_pinned,
    merge_pins,
    merge_upstream,
    move_segment,
    parse_pins,
    parse_weight,
    set_weight,
    split_prompt_segments,
    split_spans,
)
