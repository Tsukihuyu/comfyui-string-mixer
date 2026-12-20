# Text Mix 面板 · 数据落盘与后端接口

面板（选词/配置 LLM/提示词编辑器）的存储都放在 ComfyUI 用户目录下的一个专属文件夹：

```
<ComfyUI>/user/prompt-workshop/          ← folder_paths.get_user_directory() + "/prompt-workshop"
```

全部**明文 JSON + 文件夹**（不建 SQLite），方便看、改、备份。

## 目录结构（当前实现）

```
prompt-workshop/
├─ settings.json            「配置LLM」页：多份 LLM 配置 + 每品类的转换提示词 + 提示词编辑器的系统提示词
├─ library-order.json       自定义品类的 tab 顺序（{"order": ["outfit", …]}）
├─ .seeded                  预置品类已种过的一次性标记（删了不会复活）
│
├─ artist/
│  └─ artists.json          面板用的画师扁平索引（42,197 条，6.0MB）—— 首次 bootstrap 时从包内 panel/data/ 种子拷来
├─ character/
│  └─ characters.json       8,000 条角色（含官方 tags、筛选字段）—— 同上
│
└─ <slug>/                  自定义品类（文件夹名 = 新建品类时填的英文 slug）
   ├─ category.json         {"name": "服装"}        显示名（重命名只改这里；slug 不变）
   ├─ items.json            {"name": "服装", "items": [...]}
   └─ images/<item-id>.webp 上传的预览图（≤600×900 webp）；items.json 里只存相对路径 images/<id>.webp
```

预置品类（首次运行自动建好空品类，`.seeded` 标记只种一次）：`outfit` 服装 / `background` 背景与环境 / `pose` 姿势。

## settings.json

```json
{
  "llm": {
    "active": "default",
    "profiles": [
      { "id": "default", "name": "默认配置", "base_url": "http://127.0.0.1:8494/v1/",
        "model": "Swift-Qwen4-35B-A3B-Huihui-GSQ-RCO-IQ3_S", "api_key": "sk-…",
        "reasoning": "off", "max_tokens": 8192 }
    ]
  },
  "prompts": {
    "outfit": { "tags": "…{{input}}…", "natural": "…{{input}}…", "imgTags": "…", "imgNatural": "…" }
  },
  "editor": { "system": "你是用户的文生图提示词修改助手……", "language": "en" }
}
```

- `llm.profiles` 可多份（至少 1 份），`active` = 当前选的 id；输入即存（防抖 300ms → POST）。
- `reasoning`（思考强度）：`off / low / medium / high / xhigh`；请求体（llama.cpp / Strata 方言）：非 off → `reasoning_effort: <level>`；
  off → `reasoning_effort: "none"` + `chat_template_kwargs: {"enable_thinking": false}`。
  （llama.cpp 上的 Qwen3.8 模板只认 low/medium/xhigh，high 会 500；Qwen4/Strata 四档都认。）
- `prompts` 只有**自定义品类**（按 slug）才有，每品类四段：`tags` / `natural`（文字版「转换提示词」，`{{input}}` = 条目 positive；没写占位符时后端把原文接在末尾）
  + `imgTags` / `imgNatural`（【识图】版提示词，**不用 `{{input}}`**——上传的图片会和提示词一起发给模型）。
  默认模板在 `panel/app.js` 的 `DEF_PROMPTS`：`outfit` / `background` / `pose` 各一套（含两份识图版，NSFW 内容要求模型如实回答、不拒绝不弱化）；其它新建品类用通用模板（品类名填进「…」里）。
  转 TAGS → 英文 tag 列表；转自然语言 → **英文自然语言句子**（默认提示词要求英文输出）。
  【识图】用的是「配置LLM」当前激活的那份配置，**模型必须支持多模态（能看图）**。
- `editor.system` / `editor.language`：LLM提示词编辑器（三段格式：`【中文版】/【英文版】/【修改说明】`）与回写语言 `en`/`zh`。
- **思维链过滤**（后端做）：只用 `choices[0].message.content`，不用 `reasoning_content`；content 里的 `<think>…</think>`（含未闭合 / 多余 `</think>`）一律剥掉。
- **输出清洗**：剥 ``` 围栏行、去「TAGS:/输出:/结果:」前缀；tags 只留第一行、去编号/引号；`max_tokens` 默认 8192，空内容 ×2 重试一次；`high` 遇 5xx 模板报错自动降 `medium` 重试。

## items.json

```json
{
  "name": "服装",
  "items": [
    {
      "id": "it_qq1z2x",
      "name": "奶油白水手服 + 格纹短裙",
      "tags": "cream white serafuku, sailor collar, brown plaid pleated skirt",
      "natural": "She wears a cream-white serafuku with a sailor collar, paired with a brown plaid pleated skirt.",
      "positive": "masterpiece, very aesthetic, …（原始提示词）",
      "image": "images/it_qq1z2x.webp",
      "fav": false,
      "created": "2026-12-19 13:40"
    }
  ]
}
```

（后端返回给面板时 `image` 会被换成 URL `/text_mix/img/<slug>/<file>`；面板 POST 回来时可以是 dataURL，后端落成 `images/<id>.webp`。）

## 后端路由（nodes/text_mix_lib.py）

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/text_mix/bootstrap` | `{artists, characters, settings, libs}` 一次给全（约 10MB，0.2s） |
| GET | `/text_mix/panel` | 面板 HTML（节点里用 iframe 载入）；`/text_mix/panel/<file>` 为静态资源 |
| GET | `/text_mix/img/<slug>/<file>` | 自定义品类条目图 |
| POST | `/text_mix/settings` | 整份写 `settings.json`（临时文件→rename） |
| POST | `/text_mix/libs` | 整包写自定义品类（数组里没有的品类文件夹会被删；dataURL 图 → `images/<id>.webp`；清孤儿图） |
| POST | `/text_mix/llm/test` | 连通测试：GET /models + 必发 1-token chat（带思考档位） |
| POST | `/text_mix/llm/extract` | 条目表单的「用LLM提取为 TAGS / 自然语言」 |
| POST | `/text_mix/llm/vision` | 条目表单的「使用识图从图片提取为 TAGS / 自然语言」（识图提示词 + 图片 data URL → 多模态模型） |
| POST | `/text_mix/llm/name` | 条目名字留空时自动起名（刚提取出的文字 → 中文名，≤10 字、无标点） |
| POST | `/text_mix/llm/edit` | LLM提示词编辑器（system + 当前提示词 + 新需求 → 三段解析） |

## 前端怎么调它

- 节点每格「打开面板」→ `web_extensions/text_mix.js` 建一个全屏 iframe（`/text_mix/panel`），postMessage 通信：
  - 父 → 面板：`tmix:init {boxKey, text}`；面板 → 父：`tmix:ready` / `tmix:preview {text}`（实时回写该格的 widget）/ `tmix:close`。
  - `boxKey = "<node.id>:<boxIndex>"`：**LLM提示词编辑器的对话记录按框存**在浏览器 localStorage（`tmixEditorLogs`，每框最多 20 来回）——关面板/换框/刷新不丢，各框互不干扰。
- 面板前端在 `panel/`（`index.html` / `app.js` / `style.css` / `data/*.json` 种子数据），不是 ComfyUI 的 `web_extensions/*.js` 扩展（因为 `/extensions` 会把 web 目录下所有 `.js` 递归当扩展 import）。

## 尚未做（规划）

- `artist/` 的 `manifest.json` / `shards/` / `source.json`（上游原样分片 + 来源记录）与「刷新数据库」；目前只放了扁平 `artists.json`。
- 画师/角色收藏仍存浏览器 localStorage（未落 `favorites.json`）。
- 画师样图 / 角色缩略图未落 `cache/`（直接走 CDN URL）。
