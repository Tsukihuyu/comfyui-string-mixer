# String-Mixer

String-Mixer 是 ComfyUI 的提示词编辑工具箱。把长提示词拆成能单独开关的词片，把人物、服饰和场景分格编辑再合并，或接住上游生成的文本，改好后再交给下游。需要自动改写时，给文本混合的某一格选一个 Skill，排队时处理，原文不动。

[English](README.en.md) · [安装](#安装) · [节点图册](#节点图册) · [最新版本](#最新版本) · [数据来源与致谢](#数据来源与致谢)

## 安装

可以在 ComfyUI Manager 里搜索 `comfyui-string-mixer`，也可以在 ComfyUI 目录下手动安装：

```bash
git clone https://github.com/Tsukihuyu/comfyui-string-mixer.git custom_nodes/comfyui-string-mixer
```

重启 ComfyUI，在添加节点菜单的 **String-Mixer** 分类中找节点。普通文本处理不需要配置 LLM；使用选词面板里的 LLM 功能或开启自动优化时，才需要配置模型服务。

## 节点图册

以下实机截图均使用 **ComfyUI Nodes 2.0**。输入、输出预览和开关都用实际工作流展示。

| 如果你想…… | 选这个节点 |
|---|---|
| 把人物、服饰、场景和光线分开编辑，需要时按规则改写 | [文本混合 3 / 5 / 7](#文本混合-3--5--7) |
| 保留一个简单的合并节点，不用选词面板 | [文本混合 Classic](#文本混合-classic-3--5--7) |
| 在现成提示词里选词、调权重、排序 | [提示词炸词](#提示词炸词--prompt-toggle) |
| 上游变了，但不想覆盖自己改好的整段文字 | [文本闸门](#文本闸门--text-gate) |
| 接住上游提示词，还想逐词挑出要用的部分 | [闸门炸词](#闸门炸词--text-gate-toggle) |
| 清理重复词、权重写法和多余标点 | [提示词净化](#提示词净化--prompt-cleaner) |
| 让多个工作流读取同一份提示词文件 | [提示词文件](#提示词文件--prompt-file) |
| 不手写英文镜头词，直接用天球选视角 | [相机镜头](#相机镜头--camera-rig) |

### 文本混合 3 / 5 / 7

**只改想改的一格，不用在整段提示词里来回找。** 上游端口文字排在最前面，后面依次合并参与的非空文本框。关掉一格不会清空它；分隔符可改，也支持 `\n` 换行。

![文本混合 3：第二格不参与，输出保留第一格与第三格](docs/images/nodes2/mix-3.png)

- **选词**：每格的「打开面板」可查画师、角色和自建分类，也能在面板里手动用 LLM 改词。
- **自动优化**：在某格开启开关并选择 Skill。Queue 执行到节点时，用面板「配置LLM」当前选中的服务处理参与合并的非空格，再把结果送给下游。原文不覆盖，上游端口文字不改写。工作流不保存服务地址或密钥；运行导入的工作流前，先确认自动优化开关和当前端点。
- **选格数**：3 格适合短提示词；5 格可以把服饰、背景和光线分开；7 格适合长提示词或多人物分段。功能相同，区别是槽位数。

[文本混合 5 实机图](docs/images/nodes2/mix-5.png) · [文本混合 7 实机图](docs/images/nodes2/mix-7.png) · [自动优化原文／输出对照](docs/images/nodes2/optimization-result.png) · [TAG 转自然语言示例 Skill](skillprompt/skills/tag-to-caption/SKILL.md)

### 文本混合 Classic 3 / 5 / 7

**只要合并，不需要面板或自动优化。** Classic 保留原生控件，按顺序合并参与的非空文本框。它没有新版的选词面板、Skill 自动优化或上游文本端口。

![三个 Classic 变体：原生文本框、开关和分隔符](docs/images/nodes2/classic.png)

### 提示词炸词 / Prompt Toggle

**把现成的提示词拆成可以单独编辑的词片。** 点一下切换是否参与输出，双击改词，拖动排序，`＋／－` 调权重。勾表示参与，短横表示不参与；小锁防误删，但不会把关闭的词强制送到下游。

![提示词炸词：霓虹反光被排除，带权重的暖窗光仍在输出里](docs/images/nodes2/prompt-toggle.png)

### 文本闸门 / Text Gate

**保住你改好的整段文本，不让上游盖掉它。** 例如，上游给出「白天、干燥街道」，而你在闸门里改成了「蓝调时刻、雨、湿路面」；下游拿到的是你的版本。清空文本框可重新接收上游。要逐轮累积新词，则用「蓄水」。

![文本闸门：左边是新上游，右边仍输出手动编辑过的文本](docs/images/nodes2/text-gate.png)

### 闸门炸词 / Text Gate Toggle

**接住上游之后，还能决定哪些词送出去。** 它保留闸门能力，同时把接收到的文本拆成词片。下图在上游的三项里关掉了 `neon reflection`；另外两项仍送到下游。只想保留整段时，用文本闸门更简单。

![闸门炸词：上游含霓虹反光，筛选后的下游结果不含该词](docs/images/nodes2/gate-toggle.png)

### 提示词净化 / Prompt Cleaner

**把杂乱的文本接进来，输出清理后的文本。** 权重处理、去重、格式化可以分别开关。格式化会归并重复标点；换行仍保留，不把多段文字挤成一行。

底部「删除词项」可填一行一项，也可用中英文逗号分隔。只删除完整词项，比对时忽略大小写、权重，下划线和连续空白都视作一个空格。比如 `cat` 会删掉 `(CAT:1.3)`，但保留 `black cat`。留空时沿用原有清洗行为。

![提示词净化：左侧原文有重复词和多余标点，右侧是实际输出](docs/images/nodes2/prompt-cleaner.png)

### 提示词文件 / Prompt File

**常用提示词维护一份，多个工作流都可以引用它。** 在节点里选 `.txt` 文件，执行时读取内容。默认从 ComfyUI 的 `input/prompts` 找文件；更新文件后重新排队，不用在每个工作流复制一遍。

![提示词文件：选择示例 txt，右侧显示读取出的文字](docs/images/nodes2/prompt-file.png)

### 相机镜头 / Camera Rig

**在天球上选机位，不必自己拼英文镜头词。** 拖动控制方位和仰俯，调整景别，再选镜头、景深或倾斜。节点输出的是可接进提示词链的文字，不直接控制生成模型里的相机。

![相机镜头：天球机位和输出的镜头描述同屏](docs/images/nodes2/camera-rig.png)

## 最新版本

**[4.0.0](https://github.com/Tsukihuyu/comfyui-string-mixer/releases/tag/v4.0.0)** · [查看 GitHub Releases](https://github.com/Tsukihuyu/comfyui-string-mixer/releases)

- Mix 3/5/7 增加 Queue 自动优化和示例 Skill，优化结果可在面板查看。
- Skill 下拉保持同排，Mix 最小宽度 360 px；炸词改用勾和短横，并修复保存后重开工作流时逐词锁不生效的问题。
- **不兼容变更**：Skill Writer、Skill Layout 已移除。仍引用这两个节点的旧工作流如需原样运行，请保留 3.3.0。新版自动优化不负责布局编译。

## 数据来源与致谢

- 画师公开索引与样图：[Anima Style Gallery](https://anima.mooshieblob.com/)，样图使用其 CDN。
- 角色数据与官方 tags：[AnimaDex](https://github.com/zetaneko/AnimaDex) 和 [Comfyui-Anima-Tools](https://github.com/nregret/Comfyui-Anima-Tools) 的公开数据。后者也启发了在节点里加选词面板的想法。
- 本项目实现了选词面板、自定义分类与 LLM 编辑器。如需调整署名或下架，请通过 Issue 联系。

## License

[MIT](LICENSE)
