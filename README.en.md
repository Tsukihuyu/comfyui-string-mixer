# String-Mixer

String-Mixer is a prompt editing toolkit for ComfyUI. Split a long prompt into switches you can toggle one at a time. Edit a character, outfit, or setting in separate boxes and merge them. Or take over a generated prompt before it reaches the next node. When a box needs an automatic rewrite, pick a Skill and let it run with the workflow without changing the source text.

[中文](README.md) · [Install](#install) · [Node gallery](#node-gallery) · [Latest release](#latest-release) · [Credits](#data-and-credits)

## Install

Search for `comfyui-string-mixer` in ComfyUI Manager, or run this from the ComfyUI directory:

```bash
git clone https://github.com/Tsukihuyu/comfyui-string-mixer.git custom_nodes/comfyui-string-mixer
```

Restart ComfyUI and look under **String-Mixer** in the add-node menu. Text processing works without an LLM. Set up a model service only if you plan to use the panel’s LLM tools or automatic optimization.

## Node gallery

Every screenshot below shows the real **ComfyUI Nodes 2.0** interface with working inputs and controls.

| I want to… | Use |
|---|---|
| Edit character, outfit, and setting separately, with optional rewrites | [Text Mix 3 / 5 / 7](#text-mix-3--5--7) |
| Merge text with native controls and no panel | [Text Mix Classic](#text-mix-classic-3--5--7) |
| Reorder, weight, or disable individual words in an existing prompt | [Prompt Toggle](#prompt-toggle) |
| Keep my own wording when the upstream text changes | [Text Gate](#text-gate) |
| Take in upstream text and choose which words make it through | [Text Gate Toggle](#text-gate-toggle) |
| Remove duplicate words and tidy weights or punctuation | [Prompt Cleaner](#prompt-cleaner) |
| Reuse one prompt file across multiple workflows | [Prompt File](#prompt-file) |
| Pick a viewpoint without writing camera directions by hand | [Camera Rig](#camera-rig) |

### Text Mix 3 / 5 / 7

**Change one part without digging through a single long prompt.** Incoming text goes first, followed by the participating non-empty boxes in order. Excluding a box leaves its text intact. Use your own separator, including `\n` for a line break.

![Text Mix 3: the second box is excluded; the output contains the first and third](docs/images/nodes2/mix-3.png)

- **Picker panel:** open it from any box to browse artists, characters, or your own categories, or rewrite text manually with the LLM editor.
- **Automatic optimization:** turn it on for a box and select a Skill. When the node executes, it sends each participating non-empty box to the active LLM profile, then merges the result. The source text and incoming text stay unchanged. Workflows do not store your endpoint or key. Check the switches and active endpoint before running an imported workflow.
- **Which size?** Three boxes suit short prompts; five give clothing, backgrounds, and lighting their own space; seven work well for longer or multi-subject prompts. All versions have the same features.

[Text Mix 5 screenshot](docs/images/nodes2/mix-5.png) · [Text Mix 7 screenshot](docs/images/nodes2/mix-7.png) · [Compare original and optimized text](docs/images/nodes2/optimization-result.png) · [TAG-to-caption example Skill](skillprompt/skills/tag-to-caption/SKILL.md)

### Text Mix Classic 3 / 5 / 7

**Just merge a few boxes using native controls.** Classic joins participating non-empty boxes in order. It does not have the picker panel, automatic Skill optimization, or the upstream text port from regular Text Mix.

![The three Classic variants with native text boxes, switches, and separators](docs/images/nodes2/classic.png)

### Prompt Toggle

**Turn an existing prompt into editable chips.** Click to include or exclude a chip, double-click to edit it, drag to reorder, or use `＋／－` to adjust its weight. A check means included; a dash means excluded. A lock prevents accidental deletion but does not force an excluded chip into the output.

![Prompt Toggle excludes neon reflection but keeps the weighted window light in the output](docs/images/nodes2/prompt-toggle.png)

### Text Gate

**Keep your edited paragraph even when the upstream result changes.** In the example, the upstream says daylight and a dry street, but the downstream gets your blue-hour edit. Clear the text box to let upstream flow in again, or use reservoir mode to accumulate new terms over repeated runs.

![Text Gate: new upstream text on the left, the hand-edited output on the right](docs/images/nodes2/text-gate.png)

### Text Gate Toggle

**Take in upstream text and filter it chip by chip.** It has the gate behavior, but splits the received text so you can choose which parts go downstream. Here `neon reflection` is switched off, while the other two parts pass through. Use Text Gate instead if you only need to keep or replace the whole text.

![Text Gate Toggle: the upstream includes neon reflection, but the downstream result does not](docs/images/nodes2/gate-toggle.png)

### Prompt Cleaner

**Connect messy text and get a clean result.** Weight handling, deduplication, and formatting have separate switches. Formatting folds repeated punctuation while preserving line breaks, so several paragraphs do not turn into one line.

The bottom field (删除词项) accepts one item per line or items separated by either `,` or `，`. It deletes whole items only, ignoring case and weights and treating underscores and runs of whitespace as spaces. For example, `cat` removes `(CAT:1.3)` but keeps `black cat`. Leave it blank to use the regular cleanup only.

![Prompt Cleaner shows messy input and the actual cleaned result side by side](docs/images/nodes2/prompt-cleaner.png)

### Prompt File

**Keep one prompt file and reference it from several workflows.** Select a `.txt` file; the node reads it during execution. The default directory is `input/prompts` under ComfyUI. Edit the file and run again instead of copying the new text into each workflow.

![Prompt File selects a sample .txt and outputs the file contents](docs/images/nodes2/prompt-file.png)

### Camera Rig

**Choose a viewpoint on a sphere instead of writing camera phrases by hand.** Drag to set direction and elevation, change framing, and choose a lens, depth of field, or tilt. The result is prompt text, not a direct camera control for an image model.

![Camera Rig shows the sphere and the camera description sent downstream](docs/images/nodes2/camera-rig.png)

## Latest release

**[4.0.0](https://github.com/Tsukihuyu/comfyui-string-mixer/releases/tag/v4.0.0)** · [GitHub Releases](https://github.com/Tsukihuyu/comfyui-string-mixer/releases)

- Text Mix 3/5/7 can optimize boxes during queue execution. Includes an example Skill and a result comparison in the panel.
- The Skill picker stays on a fixed row with a 360 px minimum node width. Chip switches use checks and dashes, and saved word locks are restored when a workflow reopens.
- **Breaking:** Skill Writer and Skill Layout were removed. Keep 3.3.0 if you need to run an existing workflow that uses them. Automatic optimization does not compile layouts.

## Data and credits

- Public artist index and sample images: [Anima Style Gallery](https://anima.mooshieblob.com/). Images use its CDN.
- Character data and official tags: public data from [AnimaDex](https://github.com/zetaneko/AnimaDex) and [Comfyui-Anima-Tools](https://github.com/nregret/Comfyui-Anima-Tools). The latter also inspired the node picker panel.
- The picker, custom categories, and LLM editor are implemented in this project. Please open an issue for attribution changes or takedown requests.

## License

[MIT](LICENSE)
