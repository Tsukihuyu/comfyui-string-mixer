// 🧼 提示词净化 / Prompt Cleaner —— 左边接一段脏提示词，出来干净的
// 想说明：输入是纯 string 端口（不再有文本框）；三个开关各管一件事，改完直接出干净的一句。
app.graph.clear();

const src = LiteGraph.createNode("PrimitiveStringMultiline");
app.graph.add(src);
src.pos = [0, 40];

const n = LiteGraph.createNode("PromptSanitizer");
app.graph.add(n);
n.pos = [560, 0];

await __wait(1500);

__set(
  src,
  "value",
  "(((best quality))), masterpiece,   masterpiece , ((1girl)), 1girl, blue hair, [blurry], (smile:1.2)\n第一句。,\n第二句。",
);
await __wait(300);

__set(n, "clean_weights", true);
__set(n, "dedupe", true);
__set(n, "format", true);

const slot = (n.inputs || []).findIndex((i) => i && i.name === "string");
if (slot >= 0) src.connect(0, n, slot);
await __wait(900);

app.canvas.setDirty(true, true);
await __wait(400);
return __placeMany([src, n]);
