// 🎥 相机镜头 / Camera Rig —— 天球相机：方位 / 高度 / 景别
// 想说明：拖天球或用按钮选机位，预览行就是排队时真输出的那句；不用记英文模板。
app.graph.clear();
const n = LiteGraph.createNode("CameraRig");

// 状态存在 properties.camera_rig_vals：在 add() 之前放好，再 onConfigure 让节点读回。
n.properties = n.properties || {};
n.properties.camera_rig_vals = {
  pos_azimuth: 0.22,
  pos_elevation: 0.45,
  pos_distance: -0.25,
  lens: "normal",
  dof: "shallow",
  tilt: false,
  weighted: true,
};
n.properties.camera_rig_view = { fixed: true };

app.graph.add(n);
n.pos = [0, 0];
n.onConfigure?.();          // attach 重新读 properties（createNode 时 properties 还是空的）

await __wait(3000);
app.canvas.setDirty(true, true);
await __wait(700);
return __place(n);
