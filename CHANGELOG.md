# 变更日志

本项目遵循语义化版本：`主.次.修订`。
- **主**：需要用户改变使用习惯的变更（启动方式、目录结构、文件格式语义）
- **次**：新增功能
- **修订**：修 bug、调样式、改文案

---

## [1.10.0] — 2026-10-27

> 🏷 **首个发行版（v1 线：分子 / 晶体查看与渲染器）**
> 本版定位见 `docs/ROADMAP.md`：**v1 查看与渲染器（本版）→ v2 编辑器 → v3 计算化学/材料软件适配器 → v4 对话式 agent**。
> 版本号唯一来源 `src/app/version.js`（运行时 `__viewer.version` 可查）；`lib/` 第三方已精简到 5 个必需文件。
> 发行前审阅的改动见本节末尾「发行前审阅」。

**修 bug：分屏时各子窗口的显示开关互相串台（不止「盒子」一个）；并新增分屏三选项出图 + 多图片格式。**

### 修复：分屏下「显示开关」按子窗口独立（不止盒子）

**现象**：分屏时，在 a 子窗口关掉「显示盒子」后，切到 b 子窗口，GUI 里「显示盒子」的勾选框是**未勾**的，
与 b 窗口实际还显示着盒子不符。这个 bug 不止「盒子」一个选项 —— 凡是跟「显示 / 外观」相关的开关，
在分屏下都只反映（或只改）了某个全局值，导致一个窗口改了，其它窗口的几何没跟着变、勾选框也不反映当前窗口。

**根因**：`state` 里 `showMol / showCell / overlayMol / molMode / ballScale / bondRadius /
atomLook / atomColor / cellColor / cellRadius` 这些**本来就该按子窗口区分**的字段，被实现成了
**全局字面量**。而每个 pane 各自保留已建好的几何（`pane.mol.molGroup`、`pane.cell.cellGroup`）。
toggle 只重建活动 pane，其它 pane 的几何不更新；切窗口后 GUI 复选框也不 `updateDisplay` 反映当前 pane。

**修复**：沿用 `state.molCube` 已成功的「访问器代理」模式 —— 这些显示/外观字段全部改为
**per-pane 访问器**，读写落回 `session.active.disp`：

- `src/app/state.js`：删除 9 个全局字面量，新增 `paneDisp(pane)` / `currentDisp()`，
  并把每个字段用 `Object.defineProperty(state, k, { get/set })` 代理到「活动子窗口的 `disp`」。
  新子窗口的 `disp` 继承自创建时的当前窗口（`createPane` 里 `disp: currentDisp()`）。
  注意：`bondScale / bondMin / molP` 等与几何尺寸无关的仍保持全局。
- `src/view/molecule.js`：`updateAtomLook()` / `updateAtomColor()` 改为**逐 pane** 取
  `paneDisp(p).atomLook / atomColor` 应用（不再全局同一值）。
- `src/view/panes.js`：`createPane` 给 pane 挂 `disp`；`setActive` / `setSplit` 末尾调用
  `hooks.refreshExportUI`（同时让 GUI 经 `.listen()` 自动反映当前窗口）。
- 每个被影响的开关在 GUI 上都带 `.listen()`，切窗口时 `lil-gui` 自动 `updateDisplay` → 勾选框与当前窗口一致。

### 新增：分屏出图三选项 + 多图片格式

**分屏渲染模式**（`state.exportMode`，只在分屏模式下后两项生效）：
- `active`（默认，= 旧行为）：渲染**当前选中**的子窗口。
- `each`：把每个**有内容**的子窗口**逐个**渲染导出（文件名带 `_pNofM`，直接下载，不走 save picker）。
- `sheet`：把所有子窗口**拼成一张图**（`renderAll({hideGizmo:true})` 把分屏铺进正方形画布）。

GUI 行为：`single` 模式强制 `active` 并禁用后两项；`split` 模式恢复可选。
新增 `hooks.refreshExportUI` 钩子统一管这套启用/禁用与质量滑块（仅 jpeg 显示）。

**图片格式**（`state.exportFmt`，原只 png）：新增
- PNG（`image/png`）、JPEG（`image/jpeg`，含质量滑块）、**BMP**（手写 24-bit 编码器）、
  **TIFF**（手写未压缩 baseline 小端 RGB 编码器）。
- `src/io/image_codec.js`（新增零依赖编解码，不进 `lib/`）：`canvasToBlob(canvas, fmt, quality)`
  对 png/jpeg/webp 走原生 `toBlob`，对 bmp/tif 取 `ImageData` 后手写编码；`extOf` / `mimeOf` 映射。
- `src/io/save_blob.js` 新增 `downloadBlob`（`<a download>`，供 `each` 逐个下载）。
- `src/app/export_png.js` 整体重写：抽出 `snapshotPane`（临时正方形视锥 + setSize + 编码 + 恢复）、
  `exportActive / exportSheet / exportEach`，由 `exportPNG` 按模式分发。
- 调试句柄 `window.__viewer` 补挂 `buildCellBox` / `disposeCellBox`。

### 改动文件
`src/app/state.js`、`src/app/export_png.js`、`src/app/actions.js`、`src/view/panes.js`、
`src/view/molecule.js`、`src/view/cell_box.js`（无需改，已 per-pane）、`src/io/image_codec.js`（新）、
`src/io/save_blob.js`、`src/ui/gui.js`、`src/main.js`、`tools/regress.mjs`、`tools/selftest.mjs`（无新增）。

### 验证
- `node tools/selftest.mjs` → **141/141**
- `node tools/regress.mjs` → **46/46**（新增 7j：**分屏 A 关盒子不影响 B、勾选框反映当前窗口**；
  7k：**出图模式默认 active、single 强制 / split 允许 each·sheet、png/jpeg/bmp/tif 四种都能出图**）

### 后续修正（同轮）
1. **TIF 打不开**：手写 TIFF 编码器有两处错 —— ① IFD 条目数写成 8，实际写了 9 个（`ImageWidth`/`ImageLength`/
   `BitsPerSample`/`Compression`/`Photometric`/`StripOffsets`/`SamplesPerPixel`/`RowsPerStrip`/`StripByteCounts`），
   第 9 个 `StripByteCounts` 溢出到「下一个 IFD 偏移 / BitsPerSample 偏移」字段，整张目录被读坏；
   ② `BitsPerSample`（type=SHORT，count=3）错误地内联写进 4 字节值字段（3×2 字节放不下），解码器把它当成
   「外部偏移」去乱指。修法：条目数改为 9；`BitsPerSample` 的 3 个 SHORT（8/8/8）改存在 IFD 之后的独立偏移处，
   值字段写该偏移（`image_codec.js` 抽出纯函数 `encodeTIFF`，`src` 与 Node 单测共用）。
2. **分屏拼图（sheet）上方大片留白 / 比例失真**（根因有三层，须一起修才彻底）：
   - **(a) `scene.js` 的 `canvasSize()` 取 `canvas.clientWidth/clientHeight`（CSS 尺寸）**：拼图用
     `setSize(res,res,false)` 把绘制缓冲改成正方形（不更新 CSS），于是 `renderAll` 拿到的整块矩形仍是旧的**宽屏**
     尺寸 → 内容被压到左下角、上方（及右侧）留白。先修：`canvasSize()` 改用 `renderer.getSize()`
     （出图后返回 res×res，平时又等于 clientWidth）。
   - **(b) `camera.js` 的 `syncAspects()`（renderAll 实际用它算每块的视锥/矩形）也取 `clientWidth/clientHeight`**：
     这一步不修，内容会从「压到角」变成「居中但被等比缩进很窄的窗格里」—— 视觉上仍是错位。修：`syncAspects()`
     与 `aspect()` 同样改用 `renderer.getSize()`。
   - **(c) 拼图强制正方形输出**：横屏/竖屏窗口被拉成正方形后，分屏的每块子窗口变成极端长宽比（很窄很高或很宽很扁），
     内容等比缩小、上下（或左右）留下与屏幕所见不一致的大片空白。这才是用户说的「比例有问题 / 大片留白」。
     修：`exportSheet` 改为**保持窗口宽高比**（`srcW/srcH` 取自画布 CSS 尺寸，长边=`res`，短边按比例缩放），
     导出图与屏幕所见完全一致；并给 `renderAll` 加 `opts.transparent`（清屏 alpha=0、不画背景）供透明拼图。
   - 用户二次反馈「还是有大片留白」即 (b)+(c) 未修干净所致；现三层全修、regress 7l 改为断言
     **输出宽高比 ≈ 窗口宽高比（`|outA−winA|<0.03` 且非正方形）且内容居中（`centerN≈0.5`，不再被挤到角上）**。

### 改动文件（修正）
`src/io/image_codec.js`（抽 `encodeTIFF`、修 IFD 条目数 + BitsPerSample 偏移）、`src/view/scene.js`
（`canvasSize` 改 `getSize`、`renderAll` 加 `transparent` 选项）、`src/view/camera.js`
（`syncAspects`/`aspect` 改 `getSize`）、`src/app/export_png.js`（`exportSheet` 保持窗口宽高比 + 透明拼图支持）、
`tools/selftest.mjs`（新增 5) TIFF 编码器单测）、`tools/regress.mjs`（新增 7l：sheet 宽高比 + 内容居中）、
`tools/tif_test.mjs`（新增，tiffinfo 校验 + 像素回读）。

### 验证（修正后）
- `node tools/selftest.mjs` → **153/153**（含 TIFF 编码器：文件头/IFD/标签/像素回读全对）
- `node tools/regress.mjs` → **48/48**（7l：**分屏 sheet 输出保持窗口宽高比（非正方形）+ 内容居中**，centerN=0.5）
- `node tools/tif_test.mjs` → 通过（`tiffinfo` 完整解析 + 3072 像素回读一致）

### 发行前审阅（打包首个发行版时做的一轮对账）

1. **新增 `src/app/version.js`（版本号唯一来源）**
   以前版本号只写在 CHANGELOG / README 里，运行中的程序**无法自证版本** —— 出图反馈、bug 定位都对不上号。
   现在导出 `VERSION / LINE / APP_NAME / TAGLINE / RELEASE_DATE / IS_RELEASE / VERSION_STRING / ABOUT / appInfo`，
   并由 `main.js` 挂到 `__viewer.version` 与 `__viewer.appInfo`，状态栏启动文案也带上 `v1.10.0`。
   ⚠ 改版本要动三处：`src/app/version.js`、`CHANGELOG.md` 顶部、`README.md` 版本行（文件头注释里写明了）。
2. **删除死依赖 `lib/PLYLoader.js`**
   它既不在 `index.html` 的 importmap 映射里，也没有任何模块 import → **完全不可达**。保留只会让人误以为支持 PLY 读入。
   `lib/` 现在只剩 5 个真正用到的 vendored 文件：three / lil-gui / OrbitControls / RoomEnvironment / BufferGeometryUtils。
   真正的 PLY **导出**在 v3 计划里（ROADMAP §3.3）；真要加 PLY 读入时再把文件放回来并补 importmap。
3. **文档与代码对账（修 5 处过时/错误）**
   - README：自检项数 `106 → 153`；补 `tools/tif_test.mjs`；目录树补 `app/version.js`、`io/image_codec.js`；
     「拼成一张图」的说法从「正方形」改成「保持窗口宽高比」（v1.10.0 后续修正改的行为）。
   - ARCHITECTURE / DEV_GUIDE：「第二阶段」措辞统一改成 v2 / v3 / v4 版本说法。
   - CHANGELOG：`[1.10.0]` 日期从误写的 `2026-10-29` 订正为 `2026-10-27`；`lib/` 清单去掉 PLYLoader。
   - **ROADMAP 整篇重写**：原来是「第二阶段 5 个功能」，现改为用户确定的**四版本规划**
     （v1 查看与渲染器 / v2 编辑器 / v3 计算化学·材料软件适配器 / v4 对话式 agent），
     并写清「为什么顺序不能颠倒」（v2 是可编辑结构的破坏性升级，v3 依赖稳定结构，v4 需要前三者的白名单动作）。
4. **审阅结论**：43 个模块 8182 行全部 `node --check` 通过；无 `TODO/FIXME/debugger` 残留；
   `console.*` 仅存在于真实的错误/告警分支（保留，便于无头回归抓日志）。

---

## [1.9.0] — 2026-10-27

**分屏改版 + 联动改为勾选开关 + 载入/导入支持多选。**

### 分屏改成下拉菜单，左右→横屏、上下→竖屏
- 顶栏原来的「单窗/左右/上下/网格」一排按钮，改成**一个下拉菜单**（`#splitSel`）：单窗 / 横屏 / 竖屏 / 网格。
- **横屏（原左右）**：所有子窗口**横向一排**（不管有多少个，全部拍在同一行）。
- **竖屏（原上下）**：所有子窗口**竖向一列**（不管有多少个，全部拍在同一列）。
- 网格不变（列数 = ⌈√n⌉）。右键菜单里也同步保留这四个选项。

### 联动：保留功能，但改成勾选开关、取消 A 快捷键
- 联动功能保留，只做开关式（标签栏一个**勾选框样式**的「联动」按钮 + 右键菜单项），开启时
  转动/平移/缩放（含拖左下角坐标轴）同时作用于所有子窗口。
- **取消快捷键 `A`** 的联动触发，避免与未来功能按键冲突 —— 只走显式开关 `state.syncPanes`。

### 载入 / 导入支持一次选多个文件
- 「载入文件」「导入分子」的 `<input>` 都加了 `multiple`；一次选中多个 → 一起加载。
- **载入**：每个文件**各开一个子窗口**（= 多次「载入」），而不是并到同一个窗口。
- **导入**：并入**当前子窗口**（同样的体系里补数据、或把几个分子叠在一起看）。
- ⚠ 这一条的原始实现曾把「批量载入」错误地做成了「并到一个窗口」（看起来像导入）。
  该 bug 在 **[1.9.1]** 修正，详见该节。

### 改动文件
`src/app/session.js`（`rectsOf` 横屏/竖屏）、`src/ui/tabs.js`（下拉 + 勾选按钮）、
`src/view/scene.js`（移除 `heldSync`、`syncOn` 只认 `state.syncPanes`）、`src/app/bindings.js`（去掉 A 键）、
`src/app/state.js`、`src/app/menu.js`、`index.html`（CSS）、`tools/regress.mjs`。

### 验证
- `node tools/selftest.mjs` → **141/141**
- `node tools/regress.mjs` → **42/42**（新增：横屏=1 行、竖屏=1 列、网格不变、下拉 value 跟随、
  A 键不再触发联动、点「联动」按钮使所有窗口朝向一致、再点关闭恢复独立、顶栏有勾选按钮与下拉、
  **批量载入每个文件各开一个子窗口**）

---

## [1.9.1] — 2026-10-28

**修 bug：批量载入被错误地实现成了「并到一个窗口」。**

### 现象
v1.9.0 给「载入文件」「导入分子」加了 `multiple` 后，一次选中多个文件走 `loadFiles`，
结果所有文件被塞进**同一个**新子窗口（读起来像「导入」），与「载入 = 每次新开子窗口」的语义冲突。

### 根因
旧 `loadFiles` 在 `added.length > 1` 时只开了一个 `createPane` 然后把全部 `added` 一次性 `adoptCubes` 进去。

### 修复（`src/app/actions.js` 的 `loadFiles`）
拆成三分支，严格区分「载入」与「导入」：

| 情形 | 行为 |
|---|---|
| `newPane===false`（「导入分子」/`?load=`/「＋ 载入新格点数据」） | 并入**当前子窗口**：当前窗口空着就复用，有内容就直接加进去 |
| 单个文件 | 新开一个子窗口（当前子窗口空着就复用，不留下空窗） |
| 一次多个文件（批量载入） | **每个文件各开一个子窗口**：第一个文件复用当前空窗，其余各自 `createPane` 后 `adoptCubes([该文件])`；新窗口数 = 文件数 |

这样「一次选多个文件载入」等价于「逐个文件依次载入」，每个文件都有自己独立的子窗口（拖多个文件同理）。

### 验证
- `node tools/regress.mjs` → **42/42**（新增 7i：**批量载入 → 每个文件各开一个子窗口（不是并到一窗）**，
  断言 3 个文件一次载入后 `panes=3`、`perPane=[1,1,1]`、非空窗口数 = 文件数；selftest 141/141 不变）

---

## [1.8.0] — 2026-10-27

**修掉「刚切分屏时画面被拉伸」**，并新增**联动**：按住 `A`（或点亮标签栏的「联动」），
转 / 平移 / 缩放就同时作用于所有子窗口。

### 修复：切分屏那一刻画面被压扁/抻长，转一下才恢复

根因：**正交相机的可见区域只由 `left/right/top/bottom` 决定，与视口矩形无关**，渲染时 three.js
只是把这套投影矩阵铺到 viewport 里。而 `renderAll` 里只改了 `pane.aspect`，**没写进相机**：

```js
// 旧：只改局部变量，投影矩阵还是上一个模式的
for (const p of session.panes) p.aspect = W / H;
for (const r of rects) r.pane.aspect = r.w / Math.max(1, r.h);
```

于是「1.7（整块画布）的视锥」被硬铺到「0.86（半块）」的视口上 → 横向压扁。
之后随便拖一下 / 滚一下轮，某个路径顺手调了 `updateFrustum`，画面才恢复正常 —— 也就是用户看到的
「一开始变形，转动操作后恢复正常」。

改法（`view/camera.js`）：

| 函数 | 作用 |
|---|---|
| `syncAspects()` | 按当前 `state.split` 算每块宽高比 → `pane.aspect` |
| `updateFrustumAll()` | 把每块的 `aspect` + `H` 写进投影矩阵 |
| `refitAll()` | 上面两步合一，回传矩形划分（`setSplit` / `onResize` / `renderAll` 都用它） |

`renderAll` **每帧开头**调 `S.refitAll()`（由 `camera.js` 注入，避免 scene ⇄ camera 循环 import）。

同时补上**窄视口的等比放大**：`pane.H` 是「按整块画布取景」的半高（R×margin）；分屏后若这一块
比正方形还窄（宽高比 a < 1），横向半宽只有 `H·a` 装不下内容 → 正交按 `max(H, R/a)` 放大半高、
透视按 a 放大垂直 fov。这是**等比缩放视锥**（内容整体变小），画面上没有任何形变。

验证：`setSplit('lr')` 之后立刻读相机 → 两块 `(right-left)/(top-bottom)` 与各自矩形的 `w/h` 完全相等
（0.8552 vs 0.8552）；`pane.aspect=0.5` 时 `camOrtho.top` 正好放大到 `R/0.5`。

### 新增：联动（按住 A）

- **按住 `A`**：转 / 平移 / 缩放（以及拖左下角坐标轴导航器）同时作用于所有子窗口；松开即结束。
- **常开**：标签栏新增「联动」按钮（也进了右键菜单「子窗口」一节），点亮后一直生效。
  两者取或 —— `view/scene.js` 的 `syncOn()`（`state.syncPanes || S.heldSync`）。
- 实现（`view/panes.js` 的 `mirrorPanesFrom`）不是「把鼠标事件分发给每个控制器」（那样每块会按自己的
  包围球解释位移，几个来回就跑偏），而是**每帧把活动子窗口的视角搬过去**：
  朝向完全复制；平移量与相机距离按 `pane.R / src.R` 成正比缩放 → 大小不同的分子各自保持取景；
  正交缩放复制 `camera.zoom`；`camera.up` 一起复制并 `syncOrbitAxis()`（俯视时 up 是 ±Y）。
- 顺序：先 `active.controls.update()`（吃掉这一帧输入与阻尼残量）→ 再 mirror → 再让其余窗口 update，
  这样拖动结束后的阻尼收尾也是同步的。

### 验证

`node tools/selftest.mjs` → 141/141；`node tools/regress.mjs` → **35/35**（新增 5 条：
宽高比=矩形、窄视口等比放大、按住 A 朝向一致、A 松开后不再跟随 + 按钮点亮、联动按钮存在）。

---

## [1.7.0] — 2026-10-27

**多分子查看改为「同一页面内的子窗口」**，不再开浏览器新窗口（弹窗会被安全策略拦），
并新增标签栏、✖ 关闭、左右/上下/网格分屏。

### 为什么改

浏览器 `window.open` 的失败路径太多：拖放不算「用户激活」→ 被弹窗拦截；跨窗口传百万级
`Float32Array` 还得握手 + 结构化克隆，慢且容易丢。改为一个渲染器切多个视口后，
既没有弹窗拦截问题，切换也没有任何序列化成本。

### 新增

- **`app/session.js`**：子窗口容器（`session.panes` / `session.active`）+ 纯函数
  `rectsOf(W,H,mode)` → 分屏矩形（Three.js viewport 约定，原点左下）。
- **`view/panes.js`**：子窗口生命周期 —— `createPane` / `setActive` / `dropPane` / `renamePane` /
  `setSplit` / `bindPanePointer`。每个子窗口自带一组相机、一个 `OrbitControls`、一个 `THREE.Group`。
- **`ui/tabs.js`**：顶栏标签栏（一标签 = 一子窗口，带 ✖）+ `单窗 / 左右 / 上下 / 网格` 四个分屏按钮，
  以及分屏时标出活动子窗口的蓝色边框（`#paneFocus`）。
- 右键菜单新增「子窗口」一节：导入分子 / 把当前分子放到新子窗口 / 四种分屏 / ✖ 关闭当前子窗口。
- 「导入分子」后**新旧结构同时显示**：`state.overlayMol`（面板「分子」里的「叠加显示其它结构」，默认开）。
  叠加时按坐标去重，`_density` 与 `_totesp` 这种同坐标的多份 cube 不会叠出重影。
- `window.__viewer.panes`（`list / active / create / setActive / drop / close / setSplit / rects`）方便调试与扩展。

### 变更（重要：都是「访问器代理」，老代码不用改）

| 名字 | 以前 | 现在 |
|---|---|---|
| `store.cubes` / `store.isos` / `store.isoSeq` | 全局数组 | **活动子窗口**的数组（getter/setter） |
| `state.molCube` | 全局字段 | **活动子窗口**的字段 → 各窗口记住自己选的分子 |
| `S.root` | 场景根 Group | 活动子窗口的 group |
| `S.camera` / `camOrtho` / `camPersp` / `controls` / `center` / `R` / `H` | 全局单例 | 活动子窗口的那一份 |
| `MOL` / `CELLB`（模块级单例） | 全局一份 | **删除**，改为 `molState(pane)` / `cellState(pane)`（按子窗口存） |
| `actions.loadFiles(files, {newWindow})` | 开/不开浏览器窗口 | `{newPane}`：新开 / 并入子窗口 |
| `actions.openCurrentInNewWindow()` | 开浏览器窗口 | 改名为 `openCurrentInNewPane()` |
| `refreshMolPeriodicUI` 等 hooks | — | 新增 `hooks.destroyIsoGUI()`（切窗口时**只拆不建**） |

- **删除 `app/window_link.js`** 及全部 postMessage 握手逻辑。
- 面板「分子」里去掉 `载入时开新窗口` 开关（不再有这回事），新增 `叠加显示其它结构`。
- 画布改为从顶栏下方开始（`height: calc(100vh - 46px)`），分屏时最上面那块不会被工具条压住；
  渲染尺寸一律按 `canvas.clientWidth/clientHeight` 同步。
- 出图改为**只出活动子窗口**（`renderPaneFull`），分屏布局不进 PNG。

### 修掉的坑（写进 ARCHITECTURE §5.15）

- 切窗口时用 `rebuildIsoGUI()` 拆旧面板 = 白拆：它是「先拆再建」，会按**旧窗口**的 `store.isos`
  立刻建回来 → 旧窗口的等值面面板赖在新窗口上。改用只拆不建的 `destroyIsoGUI()`。
- `renderAll` 里临时关掉的 `group.visible` 必须在循环结束后恢复，否则 `frameCamera` 的
  `traverseVisible` 量不到对象（Fit 失效）。
- 3 个子窗口排 2×2 时右下角空无一格 → 每帧开头要**整块清一次屏**，否则残留上一帧像素（像多了个分子）。
- 关闭后台子窗口时会把焦点抢走 → 清理完把焦点还给原来那个。

### 验证

- `node tools/selftest.mjs` → **141/141**。
- `node tools/regress.mjs` → **30/30**（新增/改写 5 条子窗口断言：载入必新建子窗口、导入并入当前、
  导入后叠加显示、左右分屏切成 2 列、✖ 关闭后标签同步消失；另加 2 条：分屏点右边那块会切活动窗口、
  导航器画在活动子窗口左下角）。
- 截图核对：3 个子窗口网格布局无残留、空位干净；左右分屏两个体系各自渲染；
  切换后等值面面板只显示当前窗口的；标签 ✖ 真点击可关闭。

---

## [1.6.1] — 2026-10-27

**修正 1.6.0 的开窗判据：不再猜「是不是同一套体系」，一律开新窗口。**
想往当前窗口里加东西，走新增的「导入分子」入口。

### 改动

- `actions.wantsNewWindow()` 只剩三个条件，**完全不看文件内容**：
  `opts.newWindow !== false` 且 `state.openNewWindow` 且当前窗口 `store.cubes.length > 0`。
  当前窗口空着时仍然就地载入（没必要开一个只有一份文件的窗）。
- **删除 `sameSystem(a, b)`**（原子数 + 元素多重集 + 包围盒尺寸 + 质心，−32 行）。
  这个判据本质上是在猜用户意图，猜错的代价是把文件塞进不该塞的窗口；不如把选择权交给两个明确的入口。
- 新增 `actions.importFiles(fileList, opts)` = `loadFiles(files, { newWindow:false })`，
  语义就是「**并进当前窗口**」，永远不尝试开窗（也就永远不受弹窗拦截影响）。

### 新增入口（三个，同一个动作）

| 位置 | 文案 |
|---|---|
| 顶栏（`载入文件` 右边，次级色 `.btn.alt`） | **导入分子** |
| 面板「分子 Molecule」 | **＋ 导入分子…** |
| 右键菜单 | **＋ 导入分子…（并入当前窗口）** |

配套的语义分工现在很直白：

- **载入文件** / 拖放 → 开新窗口（窗口空着就地载入）
- **导入分子** → 并进当前窗口。给当前体系补 `*_totesp.cube` 做 ESP 着色、补 MO 的 cube、
  或者把几个分子放进同一个窗口用「分子来源」下拉切换 —— 都走这个
- 面板开关名字从 `新分子开新窗口` 改成 **`载入时开新窗口`**（它现在只管「载入文件」这条路）

### 验证

- `node tools/selftest.mjs` → **141/141**。
- `node tools/regress.mjs` → **27/27**（把 1.6.0 的 3 条换成 4 条：
  载入会尝试开窗 / 被拦截时退回当前窗口并提示 / **同一份文件再载入一次仍然开窗** / 导入不触发开窗）。
- 端到端（真开窗，`--disable-popup-blocking`）：先载入 A（空窗口 → 就地，cubes 0→1），
  再载入 B → 父窗口 cubes 仍是 1、状态栏「已在新窗口打开 waterB.xyz；本窗口保持原样」，
  子窗口拿到 `waterB.xyz`、3 原子、标题正确。

---

## [1.6.0] — 2026-10-27

**载入「另一个分子」时自动开一扇新窗口**（当前窗口的结构保持原样），方便并排对比。
另外把「原子配色」下拉里的括号说明去掉。

> 本节里的「同一套体系」判据**已在 1.6.1 废除**，规则改为「一律开新窗口 + 导入分子并入」。

### 新增

- **`app/window_link.js`**：「在新窗口打开」的收发两端。
  父窗口 `window.open('?child=<token>')` → 子窗口启动后向 opener 报到 → 父窗口再
  `postMessage` 把**解析好的** cube 记录发过去（结构化克隆，Float32Array 不需要转 JSON）。
  两端都校验 `event.origin === location.origin` + 一次性 token。
- `app/actions.js` 拆成三段（原来是揉在一起的一个大函数）：
  `parseFiles()`（只解析，不入库）→ `wantsNewWindow()` 判定 → `adoptCubes()`（入库 / 建场景）。
  拆开的**唯一原因**就是「要不要开新窗口」这个判断必须发生在数据进 store 之前。
  `adoptCubes()` 也导出给子窗口复用（`main.js` → `initWindowLink(adoptCubes)`）。
- 右键菜单「↗ 在当前分子新窗口打开」：手动把当前分子扔到新窗口（点击算用户操作，不会被弹窗拦截）。
- 面板「分子 Molecule」新增开关 **`新分子开新窗口`**（默认开，`state.openNewWindow`）。
- 子窗口标题自动写成文件名（`water.xyz — 分子/晶体查看器`），多窗口时靠标题栏区分。

### 判定规则（`wantsNewWindow`）

| 情形 | 行为 |
|---|---|
| 当前窗口还空着 | 就地载入（没必要开窗） |
| ~~本批含**同一套体系**的文件（原子数 + 元素多重集 + 包围盒尺寸 + 质心，容差 0.5 Å 全吻合）~~ | ~~就地并入~~ → **1.6.1 已废除**，改用「导入分子」入口 |
| 其它（另一个分子） | 开新窗口 |
| `newWindow:false`（`?load=`、子窗口内部、「＋ 载入新格点数据」） | 强制就地 |

「同一套体系」用的是**格式无关**的判据而不是逐原子坐标：同一分子从 xyz / pdb / cube 导出时原子顺序可能不同，
逐原子比对会误判成"不同分子"，于是每载入一个 `*_totesp.cube` 就多开一扇窗 —— 正好把 ESP / MO 那套
「一个体系多个 cube」的工作流打碎。**（1.6.1 起这个需求改由「导入分子」承接，见上节。）**

### 降级

拖放**不一定**算「用户激活」，浏览器可能拦截弹窗。此时自动退回「就地载入」（旧行为），
并在状态栏明确说明 + 给出两条绕行建议（用「载入文件」按钮 / 右键菜单手动开窗）。
提示必须打在 `adoptCubes()` **之后** —— 里面 `buildMolecule` 会刷新状态栏，早打会被覆盖。

### 变更

- `state.js`：新增 `openNewWindow: true`。
- `ATOM_COLORS` 的键从 `'VMD Name（碳=青）'` / `'CPK / Jmol（碳=灰）'` 简化为 **`'VMD Name'` / `'CPK / Jmol'`**
  （下拉框里不再带括号说明；两套方案的差异见 ARCHITECTURE §3.3）。
- `?load=` 显式传 `{ newWindow:false }` —— 预载永远就地。

### 验证

- `node tools/selftest.mjs` → 141/141。
- `node tools/regress.mjs` → **26/26**（新增 3 条：不同分子会尝试开窗 / 被拦截时退回并提示 /
  同一套体系不触发开窗。用 stub 顶掉 `window.open`，避免回归结果依赖浏览器的弹窗拦截设置）。
- 端到端（真开窗）：拖入水分子后，父窗口 cube 数不变、子窗口拿到 3 原子 O/H/H 且标题正确。

---

## [1.5.0] — 2026-10-27

**所有输入格式改为严格按官方定义解析。** 起因：用户发现自己的 `a.poscar` 不是标准写法。
逐格式对照官方文档审计后，7 处代码偏差里有 6 处是真 bug，本次全部修掉，
并新增 **CIF 空间群对称操作展开**（新建 `io/symmetry.js`）。

### 新增

- **`io/symmetry.js`**（零依赖纯计算）：`parseFraction` / `parseSymop` / `parseSymops` /
  `expandSymmetry` / `fractToCart` / `cartToFract`。
  对称操作表达式按 IUCr 语义解析（大小写、空格、引号、`1/2-y` 与 `-y+1/2` 等价都可），
  `expandSymmetry` 按分数坐标量化后去重（落在镜面/轴上的原子不会被重复计数，也不会重复画）。
- **标注为「无元素」之外的解析提示通道**：解析器可以在结果上带 `warnings: string[]`，
  `app/actions.js` 会在 `rebuildAll` **之后**统一打到状态栏（否则会被「分子：… 185 键」覆盖掉），
  同时 `console.log` 一份。

### 修复（按官方定义）

| 格式 | 原来 | 现在（官方依据） |
|---|---|---|
| POSCAR / CHGCAR | 不认 `Selective dynamics` 行 → **整份文件被拒** | 允许出现在坐标块前（POSCAR wiki） |
| POSCAR / CHGCAR | 负缩放因子被当负长度（晶胞读成 −40 Å） | `\|s\|` 是**目标晶胞体积**，因子 `(|s|/V_raw)^(1/3)` |
| POSCAR / CHGCAR | Cartesian 坐标没乘缩放因子（整体小 s 倍） | 笛卡尔坐标**也要乘** s |
| POSCAR / CHGCAR | 坐标模式行只认整词 `Direct`/`Cartesian` | 只认**首字母**（D/d=Direct，C/c/K/k=Cartesian） |
| POSCAR / CHGCAR | 不支持 VASP 6 的三值逐轴缩放 | 三个值分别乘三条晶格向量 |
| CRD | 只认「第 2 行是纯整数」→ CHARMM 标准 `*` 标题块 + `EXT` 读不了 | 跳过**任意多行** `*` 标题，计数行允许带 `EXT` |
| CRD | 10F8.3 打包坐标用 split 拆（相邻负数粘连时把两个数并成一个） | 改用数字扫描器 |
| CRD | 元素取「原子类型」整词（`CA` → 钙） | 多字符类型取**首字母**（`CA`→C、`HN`→H），并明确告知「元素是猜的」 |
| MDL | 认 V3000 标记但按 V2000 解析 → **0 个原子** | 走 `M  V30 COUNTS` / `BEGIN ATOM`（含行尾 `-` 续行） |
| CIF | 把 loop 体的**每一行**当一条记录 → 跨行记录整条丢失 | loop 体是**空白分隔的值序列，换行无意义**；引号内的空格不拆 |
| CIF | 不应用对称操作 → 只显示不对称单元 | 按 `_symmetry_equiv_pos_as_xyz` / `_space_group_symop_operation_xyz` **展开整个晶胞** |
| PDB | 不过滤 altLoc → A/B 两套构象叠成一团 | 每个残基只保留**先出现**的那一种构象（PDB v3.3） |
| cube | 负格点数直接 `abs()` → 该轴长度按 Bohr 缩放了 0.529 倍 | 负格点数表示**该轴步长用 Å** |
| cube | 「是不是静电能」只看**文件名** | 文件名 + 文件里两行注释一起看 |

### 变更

- `pickVASPConvention` → `vaspConventionScores`：**官方约定永远优先**，不再静默改写几何。
  只有当「转置写法明显更合理」（最近邻平均失配 `trn < 0.5 × std` 且 `trn < 0.2`）时才兜底修正，
  并在结果上置 `conventionFixed: true` + 一条可见警告，让用户知道该文件不是标准 POSCAR。
  判据用两种写法的失配**比值**而不是绝对阈值 —— 实测标准文件 `std/trn ≈ 0.05/0.12`、
  非标准文件 `≈ 0.13/0.05`，绝对阈值分不开。
- `readCIF`：晶胞「先到先得」与块内有没有原子解耦（VESTA 多相 CIF 常把晶胞与原子写在两个 `data_` 块）。
  展开只在**晶胞真实存在**时做 —— 小分子 CIF 常用 `a=b=c=1` 占位，此时按分数坐标取模会把原子压成一团。

### 验证

- `node tools/selftest.mjs` → **141/141 PASS**（新增第 11–13 节共 33 条，逐条对应上表的官方写法）。
- `node tools/regress.mjs` → **23/23 PASS**。
- 样例对账（`atest/a.*`，以 `a.xyz` 的 170 原子为基准）：
  `a.pdb / a.mol / a.cif / a.cube / a.crd / a.poscar` 全部 170 原子，RMSD ≤ 0.0005 Å；
  `a.poscar` 走兜底修正路径并给出警告（官方写法 RMSD 14.15 Å → 修正后 0.000 Å）。

---

## [1.4.1] — 2026-10-27

**成键判据的上限系数 1.05 → 1.15**（放宽约 10%）。

### 变更

- `io/periodic_table.js`：`BOND.scale` 改为 **1.15**；`state.bondScale` 同步改为 1.15（GUI「成键比例」滑块的初始值）。
- 阈值变为 `d < 1.15 × (rcov_i + rcov_j)`：C–C 1.75 Å、C–O 1.63 Å、C–S 2.08 Å、Fe–Fe 2.89 Å。
  目的是补上偏长的弱配位 / 氢键 / 金属–配体键（1.05 时 C–C 只到 1.60 Å，1.70 Å 的拉长键会被漏掉）。
  仍然远离 vdW 接触距离（C···C ≈ 3.4 Å），不会把非键接触糊成棍。
- 界面滑块的量程 0.80–1.60 不变，1.15 落在可调区间内，随时可以再微调或改回。

### 验证

- `node tools/selftest.mjs` → **108/108 PASS**（新增 2 条边界断言：
  `C–C 1.70 Å 成键`（1.05 时会漏）、`C–C 1.78 Å 不成键`（仍在上限 1.748 外））。
- 文档同步：ARCHITECTURE 成键判据小节、DEV_GUIDE「2.4 调成键判据」、README 能力列表。

---

## [1.4.0] — 2026-10-27

**世界「上」方向改为 +Z**（原来沿用 three.js 默认的 +Y）。修正坐标轴导航器的观感：
Z 轴朝上、**X 轴朝屏幕外**、Y 轴向右 —— 与 VESTA / OVITO / Materials Studio / Blender 的晶体学惯例一致。

### 变更

- `view/scene.js` 新增 **`WORLD_UP = (0, 0, 1)`**（全项目唯一定义处）与 **`syncOrbitAxis()`**。
  `makeControls()` 在构造 OrbitControls **之前**先把 `camera.up` 设成 `WORLD_UP`。
- `view/camera.js`：
  - 默认视角 `DEFAULT_DIR = (1, −0.55, 0.45)`：相机在 +X 侧偏 −Y、略高处 → X 朝屏幕外、Y 向右、Z 向上。
  - 视角预设按 Z-up 重定义：`iso` / `front`（从 +X 沿 −X 看）/ `side`（从 −Y 沿 +Y 看）/ `top`（从 +Z 俯视）。
  - `orbitBy()` 的 turntable **极轴改成世界上下方向**：先把相机偏移用四元数转到「+Y 为极轴」的参考系里算球坐标，
    再转回来（这正是 OrbitControls 内部的做法）。
  - 新增 `applyUp()`：沿 ±Z 看时换一个 up，并同步 OrbitControls 极轴。
  - 新增 `snapControls()`：预设 / 对齐时清掉阻尼残留，落点精确。
- `view/environment.js`：灯光**高度角改为从 XY 平面起算**（原来按 Y 轴算，Z-up 下「高度角 30°」会变成侧面打光）。

### 修复

- **坐标轴导航器看起来「不对」：Z 轴朝屏幕外、Y 轴朝上。**
  这**不是** gizmo 的投影算错（`root.quaternion = camera.quaternion⁻¹` 本来就是对的，
  实测屏幕位置与直接投影世界轴逐点吻合），而是世界 up 用了 three.js 默认的 **+Y**。
  → 统一改 Z-up 后，导航器自然变成 Z 在上、X 朝外、Y 向右。
- **只改 `camera.up` 不够：OrbitControls 在构造时就把 `object.up` 烘成内部 `_quat`，之后不再读**
  （`lib/OrbitControls.js:132`）。漏掉这步的表现是「画面是 Z-up，但拖动却绕 Y 轴转」——
  水平拖动时地平线会翻。→ 新增 `syncOrbitAxis()`，凡是改 up 的地方（`makeControls` / `applyUp` / `orbitBy`）都调它。
- **视角预设偏约 1°**：OrbitControls 开阻尼后，上次拖动残留的 `_sphericalDelta` 会在 `update()` 里继续生效，
  把刚设好的相机又推开。→ `snapControls()` 先清零残留再同步目标点，俯视/侧视现在是精确的 `(0,0,1)` / `(0,−1,0)`。

### 验证

- `node tools/regress.mjs --base http://127.0.0.1:8133` → **22/22 PASS**，新增 1 项：
  `Z-up 约定（Z 在上方、X 朝屏幕外）` —— 断言 `camera.up=(0,0,1)`、Z 轴在导航器里最低（屏幕 y 最小）、
  X 轴的 gizmo 空间 depth 最大（最靠近镜头）。
- 原有「拖动导航器旋转」断言改为**在 XY 平面量方位角**：Z-up 下沿 +Z 看时相机正落在极轴上，
  水平拖动不会改变位置（这正是极轴的定义），所以起始视角换成 `iso`。
- 探针：画布上水平拖 120 px → `Δel = 0`、`Δaz = 0.60`（严格绕竖直轴）；
  预设 `front/side/top` 方向 = `(1,0,0)` / `(0,−1,0)` / `(0,0,1)`。
- 截图确认：导航器 Z 在上、X 朝外；晶胞盒子那三条按轴着色的棱（红 X / 绿 Y / 蓝 Z）与导航器完全一致。

---

## [1.3.0] — 2026-10-27

**载入带晶胞的结构时自动显示盒子。**

### 新增

- `app/actions.js` 的 `loadFiles()`：选定「分子来源」后，若该文件 `hasCell !== false`
  （cube / CHGCAR / cif / pdb 的 CRYST1 / POSCAR…），自动把 `state.showCell` 置为 `true`。
  看清单元晶胞是这类结构最基本的诉求，不必每次载入都去「视图 View」里手动点一下。
  - 置位发生在 `rebuildAll()` **之前** —— `buildMolecule() → buildCellBox()` 会读它；
    复选框的勾选状态由随后的 `refreshMolPeriodicUI()`（内部 `updateDisplay()`）同步，不会出现
    「盒子画出来了但勾选框是空的」。
  - **只强制打开，不反向关闭**：关掉盒子是用户的显式选择，不该被「载入一个无晶胞文件」悄悄改回来
    （那类文件本来也画不出盒子，三个控件是隐藏的）。
- `tools/regress.mjs` 新增 1 项断言：载入带晶胞文件后 `state.showCell=true`、场景里有 12 条棱的盒子组、
  且「显示盒子」复选框 `checked=true`。

### 变更

- `state.js` 的 `showCell` 注释补充说明「初始 false、载入时自动置 true」。

### 验证

- `node tools/regress.mjs --base http://127.0.0.1:8133` → **21/21 PASS**
- 探针两种文件各验一遍：
  - 带晶胞 `_syn.cube` → `showCell=true`、`boxGroups=1`、三个控件可见 → PASS
  - 无晶胞 `_np.xyz` → `showCell=false`、`boxGroups=0`、三个控件全部隐藏 → PASS

---

## [1.2.0] — 2026-10-27

**可拖动坐标轴导航器**：左下角那套坐标轴从「只能看的静态指示」升级为 Blender 风格的交互式 axis gizmo。

### 新增

- **`src/view/gizmo.js`** —— 独立模块（`G` 单例），**不 import `scene.js`**（避免 scene ↔ gizmo 循环），
  主相机由 `drawGizmo(renderer, mainCamera)` 传参进来。每轴一组：
  - 彩色轴杆（`renderOrder=1`）
  - **正轴球**带白色字母（`renderOrder=3` / 字母 sprite=4），受光材质 → Blender 那种立体高光
  - **负轴空心环**（`renderOrder=2`，`TorusGeometry`），每帧反向对齐镜头 → 始终正对视线
  - 配色沿用坐标轴三色：X 红 `#ff3b30` / Y 绿 `#34c759` / Z 蓝 `#0a84ff`
- **交互**（`app/bindings.js` 的 `bindGizmoNav()`）：
  - 在 widget 内**拖动** → 绕目标点 turntable 旋转，`ORBIT_SPEED = π/300` rad/px（拖 300 px 转半圈，
    与主视口左键手感一致）
  - **点击**轴球 / 轴环 → 视角对齐该轴（点空心环 = 从反方向看），带 4 px 死区区分点击与拖动
  - **悬停** → 对应轴球放大 1.28×、轴环不透明度拉满、光标变 `grab`
  - widget 外 → 完全不拦截，原样交给 `OrbitControls`
- `view/camera.js`：`orbitBy(dxPx, dyPx)`（球坐标增量）、`setViewAxis(axis, sign)`
- 「视图 → 显示坐标系」的悬停说明写明可拖动 / 可点击，并说明**出图时不画它**
- 调试入口 `__viewer.gizmo / hitTest / setViewAxis / orbitBy`

### 变更

- `view/scene.js` 精简：删掉 `gizmoScene / gizmoCam / gizmoAxes` 与旧的 `buildGizmo()` / `makeTextSprite()`，
  改为 `initGizmo()` + `drawGizmo()`；`renderOnce(opts)` 新增 `hideGizmo` 选项。
- `app/export_png.js` 的两处 `renderOnce` 都传 `hideGizmo: true`（出图帧 + 恢复帧）。
- 轴球材质 `MeshBasicMaterial` → `MeshStandardMaterial`（roughness 0.40），
  灯光挂在 `G.scene` 而**不是** `G.root` 上（root 每帧反向对齐主相机，灯跟着转会永远没有明暗）。
- 窗口过小时导航器尺寸不再无限缩：`max(140, min(200, min(w,h) × 0.20))`。

### 修复

- **拖动导航器「转得飞快 + 抖动」**。根因：`OrbitControls` 绑在 canvas 的 `pointerdown` 与导航器各自
  把同一段位移应用了一次。→ 在 **`window` 捕获阶段**监听并 `stopPropagation()`，抢在 `OrbitControls` 之前。
  实测拖 30 px 的 Δθ = `30 × π/300` = **0.3142** rad（重复应用会是 0.6283，这个数就是判据）。
- **轴球被半透明轴杆盖住**。three 把不透明/透明分两趟画，而这里全是 `depthTest: false`，
  深度测试帮不上忙。→ 轴球也标 `transparent: true`（`opacity` 仍为 1），让
  stem(1) → ring(2) → ball(3) → label(4) 全在透明队列里按 `renderOrder` 排序。
- **视角贴到 ±Y 时画面翻滚**。`orbitBy` 把极角夹在 `[0.04, π−0.04]`；`setViewAxis` 沿 ±Y 看时换 `camera.up`。
- **出图里带着导航器**。`renderOnce` 新增 `hideGizmo`，出图帧跳过（导航器是操作提示物，不该出现在论文图里）。

### 验证

- `node tools/regress.mjs --base http://127.0.0.1:<port>` → **20/20 PASS**（新增 3 项，用真实鼠标事件
  `Input.dispatchMouseEvent` 驱动：6 个轴标记 + 3 个负轴环齐全 / 拖动 Δθ 精确且不重复应用 / 点 +X 球后方向为 `(1,0,0)`）
- `node tools/selftest.mjs` → **106/106 PASS**
- 交互探针 8/8：水平/垂直拖动角度精确、拖动时相机距离不变、悬停命中放大、点 +X、点 −Z、
  widget 外拖动仍走 OrbitControls、关闭「显示坐标系」后不再拦截
- 出图不含导航器：同一画面「开坐标系」与「关坐标系」各导一张 320 px 图，
  左下角 200×200 区域**逐像素差异 0**（此前误判过一次：那颗合成高斯球本身的等值面就占了左下角，
  红色球体也会命中「彩色像素」判据 —— 判据要改成两次出图互比，不能只看颜色）

---

## [1.1.0] — 2026-10-27

**元素周期表**：从「10 种元素硬编码 + 其余一律灰球」升级为完整 118 种元素的数据模块。

### 新增

- **`src/io/periodic_table.js`** —— 全项目唯一的元素数据来源，118 种元素（H–Og）逐条记录：
  - `mass` 相对原子质量（IUPAC 2021；放射性元素取最长寿命同位素质量数）
  - `vdw` 范德华半径（Bondi 1964 + Alvarez 2013）、`rcov` 共价半径（Cordero 2008 低自旋）
  - `val` 价电子数 + `conf` 价电子构型（ASCII `'2s2 2p4'`，`fmtConf()` 渲染上标）
  - `en` Pauling 电负性、`cat` 分类（碱金属/碱土/过渡/主族金属/类金属/非金属/卤素/稀有气体/镧系/锕系）
  - `group` `period` `block`（s/p/d/f）——**由 Z 推导**，不手写，避免抄错
  - `ionic` 是否碱/碱土金属（Be 除外），驱动成键排除
  - 中文名（Z ≥ 104 的超重元素尚无统一中文名，留空）
- **两套原子配色**（界面「原子配色」，`state.atomColor`）：
  - `vmd`（默认）—— VMD "Name" 风格，碳=青 `#00ffff`，其余同 CPK。**历史出图完全不变**。
  - `cpk` —— CPK / Jmol 标准，碳=灰 `#909090`，与 PyMOL / Chimera / Jmol 默认一致。
  - 切换时球/棍就地改 `material.color`（不重建几何）；线式是顶点色，需重建。
- **成键判据集中化**：`BOND = { min: 0.35, scale: 1.05, ionicExcluded: true }` + `shouldBond(Zi, Zj, d, opts)`。
  界面新增「成键比例」滑块（0.80–1.60，带 ± 微调）→ 直接改 `state.bondScale`，用来补长键或去掉勉强够到的接触。
- **化学式与分子量**：`hillFormula()` / `formulaWeight()` / `composition()`；状态栏显示 `C2H6O　46.07 u`，
  chat 场景摘要额外逐元素列出完整属性（符号/中文名/质量/半径/价电子/电负性/周期族区）。
- **`tools/selftest.mjs` 重写**：从「读 `example/` 下的文件」改为**自包含单元自检**（合成数据），
  106 项断言覆盖元素表完整性、关键文献值抽查、两套配色、球半径、成键判据边界、`detectBonds` 端到端、
  元素字段容错解析、化学式、cube 解析（1 行/2 行注释）、格式嗅探与错误拦截。纯 Node 运行，几秒钟完成。
- 调试入口 `__viewer.elements`（`elOf` / `describe` / `colorOf` / `colorHexOf` / `shouldBond` / `hillFormula` /
  `formulaWeight` / `tableSummary` / `validateTable` …）。

### 变更

- **元素表从 `app/state.js` 移到 `io/periodic_table.js`**。`state.js` 的定位是「界面可调参数」，
  而元素表是只读的物理常数，混在一起会引诱人去改常数。
  → 任何 `import { ELEMENTS } from '../app/state.js'` 都要改成从 `io/periodic_table.js` 取 `elOf()` / `symbolOfZ()`。
  旧的字面量数组格式 `ELEMENTS[Z] = [符号, vdW, rcov, 颜色]` **已移除**，现在一律是带名字段的对象。
- `IONIC` 集合从 7 个补全到 11 个（补上 Sr / Ba / Ra，仍排除 Be）—— Be 的化合物以共价为主，
  排除掉会让 BeH₂ / BeCl₂ 整个分子画不出键。
- `elements.js` 只保留解析职责；新增 `elementStrict()`（不做首字母退化，给它本来就规范的来源用）与
  `isElementSymbol()`；`speciesToZ()` 正则收窄到 1–2 字母，避免把 `C1` 之类误判成 Ca。
- `detectBonds()` 把共价半径查询提到双重循环之外（`Float64Array` 预取），大超晶格下明显更快；
  新增 `coordinationNumber()`。

### 修复

- **超过 10 种元素的体系一律显示成灰球**（Si、Fe、Cu、Br、I、Se、Ca、Mg、Zn、Ti…）。
  根因就是元素表只有 10 条，其余全部落到 `DEF_EL` 的灰色兜底。
  实测 22 种元素样张：改造前 12 个灰球，改造后 22 个材质颜色全部与 `colorHexOf()` 期望值逐位一致。

### 验证

- `node tools/selftest.mjs` → **106/106 PASS**
- `node tools/regress.mjs` → **17/17 PASS**（原 14 项 + 元素表完整性 + 颜色/半径/化学式/成键判据）
- 118 种元素：Z 连续无空洞、符号唯一且大小写规范、`vdW > rcov` 全部成立、两套颜色全在 [0,1]、
  价电子构型全部可解析、族/周期/区全部有值。
- 已知不必检查的：**相对原子质量不随 Z 单调**（Ar>K、Co>Ni、Te>I、Th>Pa、U>Np、Pu>Am 都是真实异常），
  `validateTable()` 因此只查「大体随 Z 增长 + 不出现数量级错位」。

---

## [1.0.0] — 2026-10-27

第一阶段功能收尾：**结构化重构 + 零依赖打包 + 完整文档 + 第二阶段扩展点**。

### 破坏性变更（升级须知）

- **目录结构重排**：`main.js` → `src/main.js`；自研模块按层拆入 `src/{app,io,geom,view,ui}/`；
  `lib/` 现在**只放第三方 vendored 代码**（three / lil-gui / OrbitControls / RoomEnvironment / BufferGeometryUtils），不再混入自研文件。
  （v1.10.0 发行前审阅又删掉了 `lib/PLYLoader.js`：它既没进 `index.html` 的 importmap，也没有任何模块 import，
  属于完全不可达的死依赖 —— 保留只会让人误以为支持 PLY 读入。真正的 PLY **导出**在 v3 计划里，见 ROADMAP。）
  → **升级后必须硬刷新（Ctrl+F5）**，否则浏览器可能仍在执行旧路径的缓存模块。
- **启动方式**：双击 `serve.bat` 即可，不再需要 anaconda / python。
  `serve.ps1` 只用 Windows 自带 PowerShell，绑 `127.0.0.1`，带 `Cache-Control: no-cache`。
- `tools/gui_layout_test.html`、`tools/periodic_test.html` 改为 import 真实产品代码（`src/ui/widgets.js`），
  不再内联复制一份 —— 以后改控件只需改一处。

### 新增

- **分层架构**（35 个模块 / 5075 行）：
  `app/`（状态·数据·业务动作，不知道 UI 存在）→ `io/`（文件读写）→ `geom/`（纯算法）→ `view/`（three.js）→ `ui/`（lil-gui）。
  依赖只允许单向向下，`app` 与 `ui` 之间通过 `app/hooks.js` 的空函数钩子解耦（避免循环 import）。
- **输入格式注册表** `io/format_registry.js`：`registerFormat()` + `readDocument()` 统一入口。
- **导出器注册表** `io/writers.js`：`registerWriter()`，内置 XYZ；右键菜单「导出 → 结构」自动列出所有已注册格式。
- **功能面板注册表** `features/index.js`：`registerFeature()`，第二阶段的独立功能（编辑分子等）可直接挂到 GUI 的「功能 Features」文件夹。
- **计算输入生成注册表** `compute/inputs.js`：`registerInputGenerator()`，内置 Gaussian `.gjf`；
  选项用声明式表单（`options`）描述，界面自动生成控件。
- **输出解析注册表** `compute/outputs.js`：`registerOutputParser()`，内置 Gaussian `.log`（能量、收敛、正常终止）。
- **对话适配层** `chat/index.js`：`registerChatAdapter()` / `sendChat()` / `buildContextSummary()`（只输出统计，不外传体数据）。
- **文档**：`docs/ARCHITECTURE.md`（分层 + 数据结构 + 11 条关键算法坑）、`docs/DEV_GUIDE.md`（8 类开发任务的逐步说明）、
  `docs/ROADMAP.md`（第二阶段 5 个功能的落点与验收）、重写 `README.md`。
- **回归** `tools/regress.mjs`：无头 Edge + CDP 端到端 14 项冒烟测试，自动生成 40³ 测试 cube，带 `--cdp` / `--base` 参数。
- 调试句柄 `window.__viewer` 扩展：格式/导出/功能/输入生成/输出解析/chat 六组注册接口全部可从控制台调用。

### 变更

- `serve.bat` 改写为三级回退：`where powershell` → `serve.ps1`；否则 `py -3 -m http.server`；否则 `python -m http.server`。
- `serve.ps1` 重写为**纯 ASCII**（0 个非 ASCII 字节），路径全部从 `$PSScriptRoot` 推导。
  原因：Windows PowerShell 5.1 用 ANSI 代码页读取 BOM-less UTF-8 脚本，中文注释的双字节序列会吞掉换行，导致解析报「Try 语句缺少 Catch 或 Finally」。
- 静态服务器从 `HttpListener` 改为 `TcpListener`（避开需要管理员权限的 URL ACL）。

### 修复

- `tools/selftest.mjs` 的 import 路径未跟上模块迁移（`lib/` → `src/io/`）。
- 输出解析器 `detect()` 过于严格：只认 `Gaussian, Inc.` / `Entering Link 1`，
  截断过的 log 片段（只留 `SCF Done` + `Normal termination`）识别不到。现放宽为四选一。

### 验证

- `node --check` 全部 35 个模块通过；相对 import 引用完整性 35/35（0 缺失）。
- 回归 **14/14 PASS**（启动装配、cube 载入、GUI 五组、等值面 4088 面、等值面周期镜像 clones=2 wrap=true、
  分子周期镜像 spheres=3、晶胞盒子 12 棱 + 3 控件、透明 PNG 角点 alpha=0、XYZ 导出、gjf 生成、Gaussian log 解析、
  chat 摘要、适配器注册接口、清空全部）。在 python server（8132）与 PowerShell server（8133）上各跑一遍。
- 打包实测：`index.html → text/html`、`src/main.js → text/javascript`、`lib/three.module.js → text/javascript`、
  404 → 404、`HEAD` → 200、772 KB 文件 0.0277 s 且 `cmp` 逐字节一致、`../../windows/win.ini` → 403。

---

## [0.9.0] — 2026-10-27

### 新增

- **PNG 透明度选项**：Render 面板新增「背景透明」，输出带 alpha 通道的 PNG，可直接叠到 PPT / Illustrator / Word。
  文件名自动加 `_alpha` 后缀以示区分。

### 修复（三个坑，缺一不可）

1. `WebGLRenderer` 原来 `alpha:false` → 画布根本没有 alpha 通道，不管怎么清屏 PNG 都不透明。改为 `alpha:true`。
2. `renderOnce({transparent:true})` 跳过背景 quad，否则背景图/渐变被画进去。
3. 同时 `setClearColor(0x000000, 0)`。只跳背景不清 alpha，透明区会被上一帧填死。

> **不能**把 `premultipliedAlpha` 设成 `false`。three 的混合是 `SRC_ALPHA / ONE_MINUS_SRC_ALPHA`，
> framebuffer 里的 RGB 本身就是预乘值，canvas 默认 `premultipliedAlpha:true` 才自洽；
> 设 `false` 会让半透明边缘二次乘 alpha 变暗（深色底上一圈黑边）。

### 验证

无头 CDP 读像素（320×320）：透明图四角 alpha=0，全不透明像素 5063、半透明 16703、全透明占 86.4%；
不透明图全图 alpha=255。**合成一致性**：透明图叠白底 vs 白底原图，平均差 0.057/255、最大 2、>12 的像素 0。

---

## [0.8.2] — 2026-10-26

### 修复

- **等值面按格点数据着色时，周期镜像边界颜色不连续（两侧颜色看起来是反的）**。
  根因：`sampleTrilinear` 在 `k ∈ [n−1, n]` 时把索引夹紧到 `n−1`，导致边界整层变成常数值；
  双极色标（BWR / RWB）下这个常数值刚好落在对侧区间 → 「颜色反了」。
  改为**索引按 N 回绕**（`f[n] ≡ f[0]`）后两侧严格连续。`wrapColor = wrap && cc.hasCell !== false`。

### 变更

- 文案：「MO/ESP 统一控制」→「统一控制」。

---

## [0.8.1] — 2026-10-26

### 修复

- **等值面周期镜像在边界处仍有接缝（只剩一条细缝）**。
  根因：格点几何只覆盖 `[0, (N−1)·A]`，与相邻镜像拼起来差一个体素。
  引入**两步法**：
  1. 两端各补 1 层幽灵层（`dn = dims + 2`，索引回绕），定义域扩到 `[−A, C+A]`；
  2. 按分数坐标 `[0,1]` 精确裁剪（Sutherland–Hodgman 6 个半空间 + 扇形三角化）。
  只做①会在边界重叠叠浓（半透明面变暗），只做②会露白缝。

- **法线在接缝处折线**：三角面法线在切边处只能看到半侧三角形（另一半在相邻镜像网格里）。
  改用**场中心差分梯度**算法线 —— 周期下 `k` 与 `k+N` 采样相同，接缝两侧得到同一法线。

### 变更

- 文案：「按照 cube 数据着色」→「按照格点数据着色」（纠正语义：着色源是格点采样值，不是 cube 文件本身）。
- 色标新增 **RWB**（红-白-蓝）。
- 去掉顶部的「背景图片」按钮（背景图改从右侧环境面板或直接拖入）。
- 标题：「MO/ESP Web 查看器」→「分子/晶体 Web 查看器」。

---

## [0.7.0] — 2026-10-25

### 新增

- **晶胞盒子**：画且只画**单元晶胞**（角点 ∈ {0,1}），**不随「周期性显示」的镜像数变大**。
  12 条棱用细圆柱（非 LineSegments）；从原点出发沿 C₀/C₁/C₂ 的三条棱按坐标轴三色 `#ff3b30 / #34c759 / #0a84ff`，
  其余用盒颜色。

### 变更

- 「周期性盒子」更名为「显示盒子」，从分子面板移到**视图 View → 显示坐标系**下方；新增「盒颜色」「盒线粗」。

### 修复

- 勾选「显示盒子」后视角会跳：`showCell` 这类纯显示开关**不能再调 `frameCamera()`**（它会把相机重置成固定方向）。
- 无晶胞的结构（xyz / mol2 / md l / crd）→ 盒子三件套与「周期性显示」同组隐藏。

---

## [0.6.0] — 2026-10-24

### 新增

- **纯分子/结构格式支持**：`.xyz`、`.pdb`（含 `CRYST1`）、`.mol2`、`.mol`（MDL V2000/V3000）、`.cif`、`.crd`、`POSCAR`/`CONTCAR`。
  统一走 `readCubeAuto`：扩展名优先 + 内容嗅探兜底。
- **VASP 体数据**：`CHGCAR` / `LOCPOT` / `PARCHG`。
- 纯结构文件 `hasGrid:false` —— 不能抽等值面（等值面的「数值来源」下拉只列有体数据的文件）；
  是否允许周期性显示只看 `hasCell`。
- 大网格自动块平均降采样（任一维 > 160）。

### 修复

- POSCAR 的 `Direct → Cartesian` 用 `pickVASPConvention()` 自动选标准 `Lᵀ·f` 或转置 `L·f`
  （Multiwfn 导出的是转置，选错会整体偏 ~15 Å）。
- `a = b = c = 1` 视为「无晶胞」占位值（PDB / CIF 常见）。
- `elementFromToken` 去掉 SYBYL 后缀（`C.3` / `N.ar`）；PDB 元素取 77–78 列。
- VASP 无 species 行时从注释行恢复元素名。

---

## [0.5.0] — 2026-10-23

### 新增

- **周期性显示（分子 + 等值面各自独立）**：每轴 X/Y/Z 各「负向 / 正向镜像数」。
  分子按晶格复制原子 → 成键判定自然覆盖跨边界成键；
  等值面把主网格按同一晶格**平移克隆**（共享 geometry / material，仅改 `position`）。
  上限：分子 27 个镜像、等值面 125 个。

> **⚠ 周期平移向量必须取完整晶胞向量 `C_i = dims[i] × axes[i]`（Å）。**
> `cube.axes[i]` 本身只是相邻格点的步长（约 0.1 Å），直接拿它平移会让所有镜像与本体重合
> → 看起来「没有周期性镜像」，并且成键判定会在重合副本之间产生几百条伪键把分子糊成一团。

- 周期性显示加「等候指示」全屏遮罩（引用计数防嵌套提前隐藏，`pointer-events:none` 不挡交互）。

### 变更

- GUI 宽度从 245 提到 320（默认太窄，拖滑块费劲）。
- 所有可拖拽数值参数加 `−` / `＋` 微调按钮，布局 `[−][滑块][＋][数值框]`。

> **lil-gui 坑**：`setValue()` 只触发 `onChange`，不触发 `onFinishChange`。
> 而 iso / 色标上下限 / 球大小 / 棍粗细的重建逻辑挂在 `onFinishChange` 上 →
> ± 按钮必须在 `setValue()` 后手动补一次 `controller._callOnFinishChange()`，否则按了不生效。
> **CSS 坑**：lil-gui 自带 `.lil-gui button{width:100%}` 会压过自定义样式把按钮撑满挤掉滑块，
> 选择器必须写 `.lil-gui .finebtn`。

---

## [0.4.0] — 2026-10-22

### 新增

- **ESP 一键预设**：按密度面 + 用 ESP 数据着色，色标取表面值的 p25–p75（每分子相对归一）。
- **材质预设** 5 种（原子质感）+ 等值面独立材质控制（透明度 / 粗糙度 / 反光度 / 双面）。
- **色标** BWR / 冷暖 / 彩虹 / 灰阶 / 蓝红，值域自动或手调。
- 分子显示模式：球棍 / 空间填充(CPK) / 棍式 / 线式。
- 视图：正交/透视双相机可切、四个视角预设、留白可调。
- 背景：纯色 / 渐变 / 图片；投影 ortho/persp 可切。
- 右键菜单：点中等值面时出现针对该面的项。
- 快捷键：按住 `r` / `t` / `s` + 左键拖 = 旋转 / 平移 / 缩放。

---

## [0.3.0] — 2026-10-21

### 新增

- **MO 双相位等值面**（蓝 + 粉半透明相位着色），风格对齐 Zhou et al., *PNAS* 2024。
- 多等值面并存：一条面 = 来源 cube + 等值面值 + 着色方式 + 材质 + 周期镜像。
- 等值面拾取（射线检测）与单独删除。

### 修复

- 共享几何不能被 `dispose()`（`CYL_GEO` 等），只释放材质与实例。

---

## [0.2.0] — 2026-10-21

### 新增

- **cube 文件读取**（Gaussian / Multiwfn / cubegen），支持 1 行或 2 行注释。
- **marching cubes** 三角化（移植 Mikola Lysenko 的 JS 版本，转 ESM 放 `lib/`）。
- 等值面几何构建 + 顶点色。
- PNG 出图 800–4000 px 正方形（`showSaveFilePicker`，失败回退 `<a download>`）。

> **坑**：`showSaveFilePicker` 必须挂在用户手势的同一个 task 里，任何 `await` 之后 transient activation 可能失效 → `SecurityError`。
> 所以顺序必须是「算文件名 → 立刻拿句柄 → 再渲染」。

---

## [0.1.0] — 2026-10-20

首个可跑版本：单文件 `main.js`（1803 行），Three.js 0.169 + WebGL2 + lil-gui，读 cube、跑 marching cubes、转、出图。

在它之前还有一段探索：用 Blender + Cycles 与 VMD + Tachyon 离线渲染 MO / ESP 的脚本（见上级目录 `SKILL/`、`MO/render_all.py`），
最终因为「交互调机位 + 即时出图」的需求转向浏览器方案。
