# String-Mixer

**Let AI generate. Let humans compose.**

A text-processing and prompt-orchestration toolkit for ComfyUI.

It started from a simple thought: why does editing a prompt always mean hunting through one long text box, copying, and deleting?

So the text mixer came first, then prompt splitting, the text gate, and the combinations between them.

Today you can split a prompt into individual chips and enable or disable each one; you can receive whatever an LLM generates and take over the input whenever you want, keeping your own edits; and you can combine text from different sources into a prompt workflow of your own.

The project also includes prompt cleaning, file-based prompts, a visual camera rig, and skill-driven prompt helpers.

All of it does four things: **split, join, hold back, clean up**.

Since 3.0, Text Mix also grew a picker panel: 42k artists, 8k characters, build-your-own category libraries (clothing / pose / background…), plus LLM profiles and a conversational prompt editor — **from writing it yourself, to picking it, to saying one sentence and letting it rewrite**.

It is a small toolkit that grew out of real use. I hope it makes your ComfyUI workflows a little smoother.

中文：[README.md](README.md)

---

## Changelog

### 3.3.0 — Prompt Cleaner: port-only input + sentence-punctuation dedupe

- **The input is now a plain string socket** on the left edge — no typeable text box (`forceInput`). Existing Prompt Cleaner nodes in saved workflows must be deleted and re-added: one widget fewer, so saved values shift.
- **Sentence-punctuation dedupe** (part of the *format* switch): a run of sentence punctuation (`. 。 ? ？ ! ！ ; ； : ： , ， 、`, spaces in between included) collapses to one mark; a period beats a comma; a newline after the period survives as "period → newline → next sentence" (`a。,\nb` → `a。\nb`). Mixed marks keep period > question > exclamation > semicolon > colon > comma > dunhao; mixed full/half-width forms follow the preceding character's script (Chinese → full-width, English → half-width); `!!`, `??`, `？！` are exempt; repeated periods are not; `…`, `—`, quotes and brackets are untouched.
- **Line breaks are hard boundaries**: cleaned per line, newlines kept, blank lines dropped (dedupe state is shared across lines) — multi-line input is no longer squashed into one line.

### 3.2.0 — ComfyUI Nodes 2.0 (Vue renderer) support

- **Every node with a custom UI now renders and works under Nodes 2.0**: Text Gate Toggle, Prompt Toggle, Text Gate, Text Mix 3/5/7, Prompt File and Camera Rig.
- **Text Gate Toggle / Prompt Toggle / Text Gate**: the text box and chip area now follow the Vue row model (growable regions) — the textarea grows with its content lines and the chip area takes the remaining height; resizing the node reflows both.
- **Text Mix 3 / 5 / 7**: the button rows and separator row align with the text box again (the Nodes 2.0 row is already as wide as the box, so the legacy 8px inset compensation is dropped).
- **Prompt File**: prefix / suffix really hide when affix isn't 自定义 (uses the new frontend's `widget.hidden`).
- **Camera Rig**: the whole sphere UI moved into a DOM canvas filling the node body — sphere dragging, rail, buttons, wheel, double-click reset and the settings panel all work as before.
- Legacy canvas rendering (Nodes 2.0 off) is unchanged.

### 3.1.0 — image extraction: no embedded JSON needed

- **Vision buttons**: the new/edit entry form gains a row — `使用识图从图片提取<品类>为自然语言` / `…为TAGS` — which sends the uploaded preview image straight to the model in the active 「配置LLM」 profile (**must be multimodal / able to see images**) and writes the result into the matching box (undoable); clicking without an image asks you to upload one first.
- **Two 【识图】 prompts per category**: below the two conversion prompts on the 「配置LLM」 page there are now two vision prompts (no `{{input}}` needed — the image travels with the message); defaults for 服装 / 背景与环境 / 姿势 plus the generic template, editable, and `↺ 恢复默认` restores all four. The defaults instruct the model to answer NSFW content truthfully (no refusing, no downplaying).
- Backend route `/text_mix/llm/vision` (prompt + image data URL → OpenAI multimodal format; same think-stripping / cleaning / empty-content retry as extract).
- **Auto-naming**: when the name field is empty, a successful LLM extraction (text or vision, TAGS or natural language) also generates a Chinese name (≤10 characters, no punctuation, plain with a touch of imagery) and fills it in; an existing name is left untouched; Undo clears the auto name as well. Backend route `/text_mix/llm/name`.

### 3.0.1 — the classic text mixers are back

- **New `StringMixerClassic` / `StringMixerClassic5` / `StringMixerClassic7`** (display name `🧵 文本混合 3/5/7 Classic`): the old plain-widget flavour — toggle boxes + separator only, no panel, no external input. Coexists with the new panel-enabled `StringMixer` 3/5/7 — use whichever you prefer.

### 3.0.0 — Text Mix grows a picker panel on every box

- **New Text Mix 3 / 5 / 7 shell**: two buttons under each box — `打开面板` and `本框启用：开|关` (green / red); a custom separator row; `input_string` is now a pure port (unconnected = empty); old workflows migrate automatically.
- **Picker panel (new)**: 打开面板 opens a full-screen panel (iframe) — real libraries of 42,197 artists / 8,000 characters (search · sort · filter · favourites · paging); selecting a card does `插入到光标后 / 复制 / 替换` and writes back into that box live.
- **Custom category libraries (new)**: `服装` / `背景与环境` / `姿势` pre-seeded, `＋` creates your own; entries carry name / TAGS / natural language / raw positive prompt; uploaded previews are converted to webp; PNG-embedded positive prompts can be read back.
- **配置LLM (new)**: multiple profiles + reasoning effort (off/low/medium/high/xhigh) + max_tokens 8192; connectivity test (/models + a real 1-token chat); per-category conversion prompts with one-click LLM extraction (undoable).
- **LLM prompt editor (new)**: always the last tab. State a new requirement in plain words; the LLM rewrites this box's prompt under minimal / reasonable / faithful rules, answers in 中文版 / 英文版 / 修改说明, and writes the chosen language back as a whole; 20 exchanges kept per box.
- **Data lives in `ComfyUI/user/prompt-workshop/`** (plain JSON, see docs/text-mix-storage.md); LLM calls go through the local backend with chain-of-thought stripping, output cleaning and retries.

### 2.0.0 — the old camera node is gone; only the sphere remains

- **Removed the old `CameraMixer` node** (`nodes/camera.py` and its frontend). It had been marked deprecated since 1.4.0; `CameraRig` now owns the display name "🎥 相机镜头 / Camera Rig".
- **Existing workflows**: a workflow that still contains `CameraMixer` will show that node as missing — delete it and drop in a `CameraRig` to re-place the camera. Every other node is unaffected.
- **Fixed: scrolling for shot size did not refresh the prompt preview.** The wheel handler only changed the distance and never took the save / backend-preview path; only clicking the rail did. Both now take the same exit, and `properties` is written too (a wheel-only shot size used to be lost when the workflow was saved).
- **Feel and details**: wheel steps are normalised by `deltaY` magnitude (trackpads and high-precision wheels no longer slam into the clamp); preview debounce 180 → 80 ms with per-node timers; the readout line is computed locally every frame (same labels and formula as the backend, keeping the fixed/follow suffix).

### 1.4.1 — CameraRig now remembers its pose

- **Fixed: a loaded workflow dropped the camera back to defaults.** The saved pose sat in `properties`, but LiteGraph creates the node first and applies `properties` afterwards, while the node only read them once at creation. Worse, a single click on any button then wrote those defaults back, so the saved pose was genuinely lost. State is now re-read in `onConfigure`, and survives refresh, reopen and restart.
- **Fixed: the panel's weight mode was overridden by a constant injected at queue time.** Choosing "bare words" still emitted weights, and "bsk default" still used the custom caps. `_cfg.weight.mode` is now the single source of truth, with the backend normalising both Chinese labels and English keys.
- **Fixed: two CameraRig nodes cancelled each other's save debounce.** The timer now lives on each node.

### 1.4.0 — the camera moved onto a celestial sphere, and every tag is editable

- **New node `CameraRig`**: the camera travels across a sphere while a grey-white dot marks the subject at the centre. Drag sideways for azimuth, vertically for elevation, scroll (or the rail on the right) for shot size — all three axes are continuous, not stepped.
- **Gears instead of numbers**: lens (fisheye / wide / normal / tele / off) and depth of field (shallow / mild / neutral / deep / off) became buttons. No more `focal_mm` or `f_stop` — image models can't read `85mm` or `f/1.4`, they only understand `wide angle` and `shallow depth of field`.
- **bsk weight scale**: azimuth budget 10, elevation `|el|×11`, distance / dof / tilt fixed at 1.0. Switch to "custom caps" to set all five independently.
- **Azimuth deadzone**: within ±5° of front / back / left / right only that direction is emitted at full weight; outside it, weights split by angle.
- **Every tag is editable**: the 设置 button opens a nine-section panel — azimuth ratios, azimuth locked directions, elevation, distance, lens, dof, tilt, weights, fine tuning. Each tag's text can be edited and switched off individually, effective immediately.
- **Two view modes**: fixed 30° pitch by default; "follow" looks down from above in the northern hemisphere and flips below the equator.
- The old `CameraMixer` is still registered, marked deprecated, so existing workflows keep working.

### 1.3.1 — the weight +/- no longer drifts upward

- The `＋` / `－` weight buttons are now drawn as vectors. They used fullwidth glyphs, and although the boxes were centred the ink sat 7px / 4px above the baseline by different amounts — which read as each symbol drifting upward and sitting unevenly.

### 1.3.0 — chips became editable, and pinnable

- **Edit a chip in place**: double-click a chip and it turns into a wrapping editor that grows with the text (long segments are no longer squeezed into a narrow slit). Only that segment is replaced; every other character stays put. `Esc` cancels, clearing deletes it.
- **Insert in empty space**: double-click between chips, after the last chip of a row, or in the empty area below them to add a new segment at the nearest gap; a thin line marks the insertion point on hover.
- **Per-chip lock**: the small padlock at the far left (cyan = pinned, grey-green = free). A pinned segment cannot be deleted with ×, emptied by hand, removed by ✕ clear, overwritten by an upstream text, or duplicated by reservoir absorbing. Locking never forces output — a pinned segment that is switched off still stays out of the result.
- **Colour fade**: the on/off switch fades between green and red over 0.28 s.
- **Fixes**: the Text Gate Toggle node grew by 12 px on every layout pass on some frontends; long chips collapsed into a one-line editor; chip gaps 6 px → 8 px.

Older versions: [commit history](https://github.com/Tsukihuyu/comfyui-string-mixer/commits/main).

---

## Contents

Install · Node overview · Text Gate · Text Gate Toggle · Prompt Toggle · Text Mix 3/5/7 · Prompt Cleaner · Prompt File · Camera Rig · Skill Writer / Skill Layout · SkillPrompt setup

---

## Install

Drop it into `ComfyUI/custom_nodes/` and restart ComfyUI:

```bash
cd ComfyUI/custom_nodes
git clone <this repository> comfyui-string-mixer
```

- Front-end changes only need `Ctrl+Shift+R`; **Python changes need a ComfyUI restart**.
- The core nodes have no dependencies; the thumbnails in `📄 Prompt File` use Pillow (it still works without it, just without thumbnails).
- Everything lives under the **`String-Mixer`** category in the right-click menu, with `SkillPrompt` as its subcategory.

---

## Node overview

| Node | What it does | When you reach for it |
|---|---|---|
| ⛩ **Text Gate** | Upstream text: let it through, replace it with yours, or accumulate it | "I want to change a couple of words upstream gave me" |
| ⛩ **Text Gate Toggle** | Gate + per-chip switches (follows upstream until you touch it) | "Use part of what upstream gave me" |
| 💥 **Prompt Toggle** | Split one sentence into chips; toggle, weight, reorder | "Is this word even doing anything?" |
| 🧵 **Text Mix 3 / 5 / 7** | External input + N boxes, merged — each with a picker panel | "Keep quality, subject, outfit apart — or pick / LLM-edit in the panel" |
| 🧼 **Prompt Cleaner** | Strip stray brackets, duplicates, extra spaces | "A dirty prompt pasted from somewhere" |
| 📄 **Prompt File** | Read a .txt from a folder | "I want prompts managed as files" |
| 🎥 **Camera Rig** | Visual camera placement → shot language | "I can't remember *from above* and friends" |
| ✍️ **Skill Writer** | Rulebook + LLM → finished prompt | "Fix the rules of how to write" |
| 🧭 **Skill Layout** | Structured layout → layout prompt | "Positions by numbers, not left/right" |

---

# Node details

## ⛩ Text Gate

![Text Gate](docs/images/01-text-gate.png)

**Switch freely between upstream input and your own edits.**

When an upstream node, an LLM or a file hands you a block of text and you only want to change part of it, there is no need to copy the whole thing — and no need to go back and edit upstream.

Text Gate gives you an editable box:

- **Pass through automatically**: when the box is empty, upstream text is received and passed on as-is.
- **Take over manually**: once you type into the box, upstream is held back and your text is what goes out.
- **Follow again**: clear the box and upstream flows through once more.
- **Reservoir mode**: every time upstream produces something, only the words you have *not absorbed yet* are appended to the end of the box — never blocked, never removed.

The box is both the display and the editor. What you see is exactly what downstream receives.

The mode button in the status bar flips between `🚧 拦截模式` (purple) and `💧 蓄水模式` (water blue). In reservoir mode upstream simply accumulates: if upstream inserts one word in the middle, only that word is absorbed; repeats are not absorbed twice. Absorbed words are remembered in the node properties and saved with the workflow; clearing the box clears that record too, so upstream can fill it again. Reservoir mode ignores "did you touch it" and the manual lock entirely.

It suits workflows that switch between dynamic text and hand edits — and workflows where each new generation from upstream slowly builds up one long prompt.

**In practice**: upstream is 81 characters, you type six segments, those six go out.

```
upstream: masterpiece, best quality, 1girl, blue hair, kimono, cherry blossoms, smile, ...
output:   masterpiece, best quality, 1girl, blue hair, kimono, cherry blossoms
```

> "Last run" in the status bar is a real timestamp: it records what upstream was when the queue reached this node, so you can tell whether the snapshot is current.

---

## ⛩ Text Gate Toggle

![Text Gate Toggle: untouched, following upstream](docs/images/02-gate-toggle.png)

![Text Gate Toggle: segments off + manual lock](docs/images/02b-gate-locked.png)

**Let a dynamically generated prompt be edited and controlled word by word.**

This is Text Gate combined with Prompt Toggle. It receives upstream text *and* splits it into chips, so you can pick which pieces actually reach the output.

Its defining behaviour: **the node decides by whether you have interfered with the text, not merely by whether the box is empty.**

- **Follow automatically**: untouched text is replaced by the latest upstream text on every run.
- **Per-chip switches**: click a chip to enable or disable it; a disabled chip stays in place and can be switched back on. The switch fades between green and red (0.28 s), so you can see the node react.
- **Edit a chip in place**: double-click a chip and it becomes an input box; Enter (or clicking elsewhere) replaces only that segment — every other character and delimiter stays put. `Esc` cancels, clearing it deletes the segment.
- **Insert on double-click in empty space**: double-click the empty space next to the chips (between them, at the end of a row, or below them) and a new segment is inserted at the nearest gap — on by default, and only one delimiter is added. Hovering the empty space shows a thin line marking the insertion point.
- **Per-chip lock**: the small padlock at the far left of a chip is the highest authority. A pinned segment cannot be deleted with ×, emptied by hand, removed by the ✕ clear, overwritten by an upstream text, or duplicated by reservoir absorbing. Locking protects against deletion only — it does not force the segment into the output. When new text arrives, a pinned word follows the new text's position if present there, and is appended to the very end if absent.
- **Chip weight**: `＋` / `－` on the left of a chip adjusts its weight and writes the result into the text box; a LoRA segment has its own strength field adjusted instead.
- **Drag to reorder**: hold a chip, drag it, release — the text box is reordered and the switch and weight travel with that word.
- **Edit by hand**: changing the text or deleting a chip puts the node into manual takeover.
- **Manual lock**: lock the current text even without editing it, so later upstream updates cannot overwrite it.
- **Follow again**: unlock or reset the interference and upstream flows in once more.

Both a comma join and an original-punctuation join are supported, with special handling for colon labels like `Style:` / `Subject:` and for ratio and weight syntax; balanced punctuation (`<lora:…>`, `[a, b]`, `《…》`, quotes and friends) is kept whole so nothing inside it is split.

The same mode button lives here: switch to `💧 蓄水模式` and new upstream words accumulate run after run instead of overwriting what you have edited.

![Reservoir mode](docs/images/14-reservoir.png)

It suits most prompts that arrive from upstream: you keep the automation and still step in whenever the result needs adjusting.

**In practice**: three of ten segments switched off.

```
input:  masterpiece, best quality, 1girl, blue hair, kimono, cherry blossoms, smile, looking at viewer, shallow depth of field, cinematic light
output: masterpiece, best quality, 1girl, kimono, cherry blossoms, smile, cinematic light
```

---

## 💥 Prompt Toggle

![Prompt Toggle](docs/images/03-prompt-toggle.png)

**Split a whole prompt into chips you can control independently.**

Testing whether a word actually affects the result no longer means copying, deleting and restoring the whole block of text.

Prompt Toggle recognises independent segments and turns them into interactive chips:

- **Enable/disable per chip**: click a chip to decide whether it takes part in the output.
- **Edit in place**: double-click a chip to rewrite that one segment; `Esc` cancels, clearing it deletes the segment.
- **Insert in the empty space**: double-click the gap between chips to add a new segment there (on by default).
- **The text is kept**: a disabled chip is not deleted; switch it back on and it returns.
- **Delete for real**: remove a chip you no longer want, with a short undo window.
- **Chip weight**: `＋` / `－` on the left add or subtract 0.05; a bare word becomes `(blue hair:1.15)` and goes back to bare form at 1.00.
- **Drag to reorder**: hold a chip, drag it, release; the switch and weight follow that word.
- **Flexible rejoin**: comma join or original-punctuation join.
- **Syntax protection**: colon labels, numeric ratios and weight expressions are recognised, and balanced punctuation (brackets, book-title marks, quotes, `<lora:…>`) is kept whole — a tag like `<lora:003.Aesthetic_Quality_Modifiers:0.80>` is never torn apart.

You can edit only the text inside the node, or connect upstream text and have it prepended verbatim to the result.

It suits testing prompts one item at a time, adjusting tag combinations, and fine control over what an image model reads.

```
input:  masterpiece, best quality, 1girl, blue hair, kimono, cherry blossoms, smile, looking at viewer, shallow depth of field, cinematic light
off:    best quality / cherry blossoms / looking at viewer / shallow depth of field
output: masterpiece, 1girl, blue hair, kimono, smile, cinematic light
```

---

## 🧵 Text Mix 3 / 5 / 7

![Text Mix 3](docs/images/04-mix-3.png)

**Break a prompt into boxes that each mind their own business — and give every box a picker panel.**

A complete prompt carries quality words, subject, outfit, environment and lighting; keep it all in one box and every edit means hunting through the whole thing. Text Mix 3 / 5 / 7 splits it into 3, 5 or 7 independent boxes:

- **Edit separately, switch separately**: each box has a `本框启用：开|关` toggle (green / red) — off means the box is skipped in the merge, its text stays editable.
- **Upstream input is a pure port** (`input_string`; unconnected = empty). Merge order is fixed: external input → box 1 → …
- **Custom separator** on the bottom row (literal `\n` / `\t` decode to newline / tab).
- Old workflows' `widgets_values` are migrated automatically; output is unchanged.

**Classic edition**: the old plain-widget flavour is still here — `文本混合 3/5/7 Classic` (`StringMixerClassic` / `StringMixerClassic5` / `StringMixerClassic7`): just toggle boxes + separator, no panel, and the external input is dropped; it lives alongside the new nodes — pick whichever you like.

**The big change in this release: the 打开面板 button on every box** — a full-screen panel opens, and whatever you pick is written straight back into that box:

![Artist panel](docs/images/15-text-mix-panel.png)

- **Two real libraries — artists and characters**: 42,197 artists (Anima Style Gallery index) + 8,000 characters (AnimaDex / official tags). Instant search, sort by post count, character filters by gender / hair colour / hair length / eye colour / series; sample images, ★ favourites, 40 per page. Selecting a card fills the right-hand detail — `插入到光标后 / 复制 / 替换` — and writes back into this box live.
- **Custom category libraries**: `服装 / 背景与环境 / 姿势` come pre-seeded, `＋` creates your own (props, styles… anything). Each entry has name / TAGS / natural language / raw positive prompt fields: upload a preview image (auto-converted to webp), 「尝试读取图片提示词」 pulls the positive prompt embedded in a PNG, TAGS become tickable chips.
- **One-click LLM extraction**: `使用LLM从提示词提取为 TAGS / 自然语言` — every category has its own conversion prompt (clothing / background / pose defaults, editable, resettable); TAGS come out as one clean line, natural language as English sentences; every result has an Undo.
- **Vision extraction**: no embedded JSON? No problem — `使用识图从图片提取<品类>为自然语言 / 为TAGS` sends the uploaded preview image straight to the model in the active 「配置LLM」 profile (**must be multimodal / able to see images**). Every category also has two 【识图】 prompts (defaults included, editable, resettable); results land in the matching box with an Undo.

![LLM configuration](docs/images/16-text-mix-panel-llm.png)

- **配置LLM**: multiple profiles (API URL / model name / API key / reasoning effort off·low·medium·high·xhigh / max_tokens); the connectivity test checks `/models` and then sends a real 1-token chat (key, model and effort verified together) with a grey/yellow/green/red lamp. Thinking models' chain-of-thought is stripped automatically; output is cleaned (code fences, `TAGS:` prefixes) and retried when empty.
- **LLM prompt editor** (always the last tab): skip the templates and just say it — “把姿势改成坐在椅子上，其他不变”. The LLM rewrites this box's prompt under three rules (minimal / reasonable / faithful), answers in 中文版 / 英文版 / 修改说明 sections, and writes the language you chose back into the node box as a whole (undoable); 20 exchanges of history are kept per box.
- **Your data stays on your machine**: `ComfyUI/user/prompt-workshop/` (plain JSON, see [docs/text-mix-storage.md](docs/text-mix-storage.md)); LLM calls are made by the local backend, never via a third party.

![LLM prompt editor](docs/images/17-text-mix-editor.png)

**Why it helps**: changing an outfit edits one box; trying other lighting toggles another; when you're stuck, hit 打开面板 and let the artist library / custom library / LLM write it for you — **the same skeleton is reusable across workflows**.

```
external: (empty)
box 1: masterpiece, best quality
box 2: 1girl, blue hair        ← off (red)
box 3: cherry blossoms, soft light
separator: ", "
output: masterpiece, best quality, cherry blossoms, soft light
```

---

## 🧼 Prompt Cleaner

![Prompt Cleaner](docs/images/07-cleaner.png)

**Clean up redundant formatting so the text stays consistent.**

The input is a **string input socket** on the left edge (wire it from an upstream node — there is no text box any more).

Prompts copied from other models, workflows or reference material often arrive with duplicate words, redundant brackets, stray spaces, doubled punctuation and inconsistent weight syntax.

Prompt Cleaner handles all of that in one place:

- **Weight handling**: normalise weights, or strip weight expressions entirely.
- **Duplicate removal**: find and drop repeated prompts.
- **Formatting**: unify commas and spacing, and collapse runs of sentence punctuation (`。，` → `。`); **line breaks are kept as boundaries**.
- **Weight range**: clamp weights to a floor and ceiling so nothing runs away.

Each step can be switched on independently.

It suits imported prompts, complicated weight expressions, and normalising text inputs across a workflow.

```
input:  (((best quality))), masterpiece,   masterpiece , ((1girl)), 1girl, blue hair, [blurry], (smile:1.2)
output: (best quality:1.21), masterpiece, (1girl:1.1), blue hair, (blurry:0.9), (smile:1.2)
```

**Punctuation dedupe** (part of the *format* switch): a run of sentence punctuation (`. 。 ? ？ ! ！ ; ； : ： , ， 、` — even with spaces in between) collapses to a single mark; a period beats a comma, and a newline after it survives as "period → newline → next sentence":

```
input:  a。,\nb            →  output: a。\nb
input:  第一句。\n第二句。  →  output: 第一句。\n第二句。
```

- Mixed marks keep the highest-priority family: period > question > exclamation > semicolon > colon > comma > dunhao (、)
- Mixed full/half-width forms (`。.`, `，,`) follow the preceding character's script: Chinese keeps the full-width form, English keeps the half-width one; a single-width run is left as typed
- Expressive repeats (`!!`, `??`, `？！`) are left alone; repeated periods (`。。` and up) collapse to one
- `…`, `—`, quotes and brackets are never touched

---

## 📄 Prompt File

![Prompt File](docs/images/08-file.png)

**Keep prompts as files and share them between workflows.**

Prompts you use often are better stored as plain text files than copied into yet another workflow.

Prompt File reads `.txt` files from a chosen folder and lets you pick one from a dropdown.

- **Folder read**: read prompt files from a folder inside ComfyUI's input directory.
- **Quick switching**: choose a different file from the dropdown.
- **Thumbnail preview**: if an image with the same name exists, hovering previews it.
- **Affix presets**: plain text, MOSS, Krea2 and custom affix formats.
- **Reuse**: the same file can be read by many workflows; edit the file and every reader updates.

It suits managing common prompt templates, character descriptions and style presets without scattering them across workflows.

**Why it helps**: a prompt becomes a **file** — versionable, shareable, and shared by several workflows at once. Edit the file and every reference follows.

---

## 🎥 Camera Rig

![Camera Rig](docs/images/09-camera.png)

**Put the camera on a celestial sphere — drag it and get real English shot language.**

`from above`, `high angle`, `cowboy shot`… shot vocabulary is long, hard to remember and even harder to picture in combination. This node turns camera placement into a sphere you can spin:

- **Celestial sphere**: the camera travels its surface while the grey-white dot at the centre is your subject. Drag sideways for azimuth, vertically for elevation — continuous, not stepped — with 前 / 后 / 左 / 右 / 北 / 南 visible on the sphere.
- **Rail / wheel**: the vertical bar on the right sets shot size (close-up ↔ wide); the mouse wheel does the same.
- **Lens / depth-of-field buttons**: fisheye / wide / normal / tele, shallow / light / normal / deep. No `85mm` or `f/1.4` — models only understand `wide angle` and `shallow depth of field`.
- **Weights follow bsk**: azimuth budget 10, elevation |el|×11, distance / dof / tilt fixed at 1.0; switch to “custom caps” to set all five yourself.
- **Every tag is editable**: 设置 opens nine collapsible groups — change any tag's text, switch it off individually, effective immediately.
- **Dead zone**: within ±5° of front / back / left / right only that direction is emitted at full weight; outside, weights split by angle.
- **Two view modes**: fixed 30° pitch, or “follow” — looks down from above in the northern hemisphere and flips below the equator.
- The state is saved with the workflow; reload, reopen, restart — it's all still there.

The live preview line is exactly what the queue will output (same algorithm on both sides):

```
azimuth = right-front · high angle · cowboy shot · shallow dof
(from front:5.47), (from right:4.53), (high angle:4.95), (from above:4.95),
(cowboy shot:1.00), (shallow depth of field:1.00), (bokeh:1.00)
```

---

## ✍️ Skill Writer

**Have an LLM write prompts according to rules you define.**

Every model and workflow expects its own prompt format, structure and phrasing. Rather than rewriting the prompt — or re-describing the rules — every time, keep those requirements in a rulebook.

Skill Writer calls an OpenAI-compatible endpoint with your input, the rulebook and the requested output format.

- **Custom rulebooks**: define generation rules in `SKILL.md`.
- **Multiple skills**: keep several rulebooks and switch between them.
- **Output formats**: Caption, Tag and Layout modes.
- **Any endpoint**: manage OpenAI-compatible endpoints in a config file.
- **Reuse**: edit the rulebook and every workflow using it follows.

The rulebook defines the standard; the node calls the model and assembles the input.

It suits building your own prompt-writing standard, so the LLM produces text suited to your models and workflows.

---

## 🧭 Skill Layout

**Turn a structured layout into precise positional prompt text.**

Describing a layout in natural language — `left`, `right`, `center` — is imprecise and ambiguous.

Skill Layout does not use an LLM at all: it reads structured layout data and converts element positions into prompt text.

- **Structured input**: layout data with a `summary` and per-element `box` coordinates.
- **Numeric positioning**: describe positions with coordinates and sizes.
- **Automatic wording**: organise the layout into text an image model can use.
- **Local only**: no API, no network, no extra model call.

It suits turning visual layout analysis into prompt text, so the model understands how several subjects relate to each other in the frame.

---

## SkillPrompt setup

The `skillprompt` subpackage needs two things.

**1. An OpenAI-compatible endpoint**

```bash
cp skillprompt/skillprompt.ini.example skillprompt/skillprompt.ini
```

```ini
[lmstudio]
name = LM Studio 8B
base_url = http://127.0.0.1:1234/v1
model = qwen3-8b-instruct
```

Each `[section]` becomes one entry in the dropdown; restart ComfyUI after editing it.

> `skillprompt.ini` holds addresses and possibly keys, **it is in `.gitignore` — do not commit it**.

**2. A rulebook**

```
skillprompt/skills/<name>/SKILL.md
```

One folder per rulebook, shown in the dropdown by folder name. The bundled `skillprompt/skills/demo/SKILL.md` is an **empty file** that only demonstrates the layout — write your own content to actually use it.

---

## License

MIT
