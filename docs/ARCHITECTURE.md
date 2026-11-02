# 架构说明（改代码前必读）

本文档说明**代码怎么分层、数据长什么样、哪些约定不能破坏**。所有「为什么会这样写」的坑都记在第 5 节，
遇到「改了没生效 / 出现奇怪缝隙 / 颜色不对」时，先去那里对一遍。

---

## 1. 设计目标与边界

- 纯前端、**无构建步骤**：原生 ES Modules + importmap，`src/` 直接跑，`lib/` 是 vendored 第三方。
- 浏览器内完成解析 + marching cubes，所以等值面值可以实时拖动。
- 本版（**v1.10.0**）只做「看 + 出图」。**编辑分子**（v2）、**与计算软件对接**（v3）、**对话**（v4）属于后续大版本，
  接口已经预留（见 `docs/ROADMAP.md`）。版本常量在 `src/app/version.js`。

---

## 2. 分层与依赖方向

```
                 ┌───────────────┐
                 │   src/main.js │  装配（只按顺序调 init，不含业务）
                 └───────┬───────┘
        ┌────────────────┼─────────────────┐
        ▼                ▼                 ▼
   ┌─────────┐     ┌──────────┐      ┌──────────┐
   │  app/   │     │  view/   │      │   ui/    │
   │ 业务动作 │     │ three.js │      │ lil-gui  │
   └────┬────┘     └────┬─────┘      └────┬─────┘
        │               │                 │
        ▼               ▼                 │
   ┌─────────┐     ┌──────────┐           │
   │  io/    │     │  geom/   │◄──────────┘
   │ 读写文件 │     │ 纯算法   │
   └─────────┘     └──────────┘
```

**依赖规则**

| 层 | 允许依赖 | 说明 |
|---|---|---|
| `geom/` | `io/periodic_table.js`（元素半径/成键判据）与 three 的 `Vector3` 等基础类 | 纯函数，便于单测与复用 |
| `io/` | `geom/linalg`、`app/state` | 不依赖 view / ui；`periodic_table.js` 零依赖，谁都能 import |
| `view/` | `geom/`、`io/`、`app/state`、`app/status` | 不 import `ui/` |
| `ui/` | 全部 | 叶子层，只有它可以同时知道业务与视图 |
| `app/` | 除 `ui/` 以外 | **app 需要刷新界面时走 `app/hooks.js`**，绝不 import `ui/` |

> **为什么要 `hooks.js`**：`ui/gui.js` 的按钮要调 `actions.loadFiles()`，而 `actions` 完成后又要让下拉框重建。
> 若 `actions` 直接 import `ui/gui.js` 就形成循环（ESM 能跑，但初始化顺序极难排查）。
> 所以 ui 在装配完成后把自己的刷新函数**赋值**给 `hooks`，app 只调 `hooks.xxx()`；默认实现是空函数，
> 因此在 ui 尚未就绪时调用也安全。

**其它解耦手段**

- `app/bus.js` 事件总线：数据变化（`cubes:changed` / `iso:added` …）通过事件广播，扩展功能可以只订阅、不改主流程。
- `view/scene.js` 的 `S` 对象：所有「可变单例」（renderer / scene / root / camera / controls / H / R / center / raycaster…）都挂在它上面。
  **不要在别的模块另外 `let renderer`** —— 切换投影、重建后就会拿到旧对象。
  ⚠ 其中 `root` / `camera` / `camOrtho` / `camPersp` / `controls` / `center` / `R` / `H` 是**指向「活动子窗口」的访问器**
  （v1.7.0 起一个页面里有多个子窗口，见 §5.15）。老代码写 `S.root.children` / `S.camera` 依旧正确，
  语义自动是「当前子窗口的」。
- 同一套做法贯穿各视图模块：`ENV`（environment，全局一份，灯光与背景共享）、`G`（gizmo）、`U`（gui 的控件引用）。
  **这些导出的是对象本身，永远 `import { X }` 后读 `X.field`**，不要解构。
- ⚠ 分子层与盒子层的状态**不再**是模块级单例：**按子窗口**存在 `pane.mol` / `pane.cell`，
  用 `molecule.molState(pane)` / `cell_box.cellState(pane)` 取（默认取活动子窗口）。
  做成单例的话，切窗口时会把另一块的对象当成自己的释放掉，那一块就凭空消失了。

---

## 3. 数据模型

### 3.1 文件记录（`store.cubes[i]`）

体数据与纯结构文件共用同一个「cube 记录」结构，靠 `hasGrid` 区分：

| 字段 | 含义 |
|---|---|
| `name` | 文件名 |
| `kind` | 格式 id（`cube` / `chgcar` / `poscar` / `xyz` / `pdb` / `mol2` / `mdl` / `cif` / `crd`） |
| `atoms` | `[{ Z, xyz:[x,y,z] }]`，**单位 Å** |
| `dims` | `[n0, n1, n2]` 格点数（纯结构文件为 `[1,1,1]`） |
| `origin` | 网格原点（Å） |
| `axes` | `[A0, A1, A2]`，**相邻格点的步长向量**（不是晶胞向量！见 5.2） |
| `vol` | `Float32Array`，`n0*n1*n2` 个体数据值（纯结构文件为空） |
| `hasGrid` | `false` = 纯结构文件，**不能抽等值面** |
| `hasCell` | `false` = 无晶胞信息（xyz/mol2/mol/crd），**不允许周期性显示** |
| `inBohr` | 坐标原本是 Bohr（读入时已乘 0.529177 转 Å） |
| `stats` | `{ min, max, absmax }`（体数据才有） |
| `densityUnit` / `noElement` | 可选提示（单位、元素缺失） |
| `warnings` | 可选，`string[]` 非致命解析提示（如「该 POSCAR 不是标准写法」「CRD 的元素是猜的」）；由 `actions.js` 打到状态栏 |
| `symmetry` | 可选，CIF 专用 `{ ops, from, to }`（对称操作数 / 展开前原子数 / 展开后） |
| `conventionFixed` | 可选，POSCAR 专用 `true` = 文件坐标是非标准转置写法，已兜底修正并警告 |

### 3.2 等值面（`store.isos[i]`）

| 字段 | 含义 |
|---|---|
| `cubeIdx` | **数值来源**（抽等值面的 cube 下标） |
| `iso` | 等值面值（负值 = 负相位波瓣） |
| `colorMode` | `'fixed'` 固定色 / `'data'` 按格点数据着色 |
| `color`, `colorCubeIdx`, `ramp`, `lo`, `hi`, `autoRange` | 固定色 / 着色来源 / 色标 / 值域 |
| `matPreset`, `opacity`, `roughness`, `reflect`, `metalness` | 材质 |
| `periodic` | `{xLo,xHi,yLo,yHi,zLo,zHi}` 每轴镜像数（含 0 = 仅单元） |
| `mesh`, `vals`, `info`, `_wrap`, `periodicClones` | **运行时对象**，不要缓存到别处；`_wrap` 记录几何是否已按周期补边 |
| `folder`, `isoCtrl`, `loCtrl`, `hiCtrl` | lil-gui 控件引用（UI 层填充） |

`store.isos` 与 `store.cubes` 是**数组引用**，重建时会被整体替换（`store.isos = keep`），
所以其它模块必须 `import { store }` 后读 `store.isos`，不能把数组本身存起来。

### 3.3 元素周期表（`io/periodic_table.js`）

**全项目唯一的元素数据来源**，118 种元素（H–Og）。其他模块一律调它的函数取值，
`app/state.js` 里**不再**保留元素表（那里只有界面可调参数）。

每个元素的字段：

| 字段 | 含义 | 来源 |
|---|---|---|
| `Z` `sym` `name` `zh` | 序数 / 符号 / 英文名 / 中文名（Z ≥ 104 留空） | — |
| `mass` | 相对原子质量 | IUPAC 2021 标准原子量；放射性元素取最长寿命同位素质量数 |
| `vdw` | 范德华半径 (Å) | Bondi 1964（主族）+ Alvarez 2013（金属/镧系） |
| `rcov` | 共价半径 (Å) | Cordero 2008（低自旋） |
| `val` | 价电子数 | 主族 = 最外层 ns+np；d 区 = ns+(n−1)d（= 族序数）；f 区 = 4f+5d+6s |
| `conf` | 价电子构型（ASCII，如 `'2s2 2p4'`） | `fmtConf()` 渲染上标 |
| `en` | Pauling 电负性（无值者 0） | — |
| `cat` | 分类 `alkali/alkaline/transition/post/metalloid/nonmetal/halogen/noble/lanthanide/actinide` | — |
| `group` `period` `block` | 族 / 周期 / 区（s p d f） | **由 Z 推导**，不手写 |
| `ionic` | 是否碱/碱土金属（Be 除外） | 决定成键时是否排除 |
| `color.cpk` `color.vmd` | 两套颜色的 `[r,g,b]`（0..1） | 见下 |

**两套配色**（`state.atomColor`，界面「原子配色」）

| 方案 | 碳 | 用途 |
|---|---|---|
| `vmd`（默认） | 青 `#00ffff` | VMD "Name" 风格；本项目历史配色，**已出图不受影响** |
| `cpk` | 灰 `#909090` | CPK / Jmol 标准，与 PyMOL / Chimera / Jmol 默认一致 |

`vmd` 只覆盖了 10 个常用元素（H B C N O F Na P S Cl），其余回落到 `cpk` —— 这是有意为之：
把默认方案从 `vmd` 换成 `cpk` 会让过去所有图里的碳从青色变灰。若要整篇图统一改用 CPK，
在面板里切换即可（球/棍是材质着色 → 就地改色；线式是顶点色 → 需重建）。

**成键判据**（`BOND` + `shouldBond()`）

```
min < d < scale × (rcov_i + rcov_j)      min = 0.35 Å,  scale = 1.15
且 两端都不是碱/碱土金属（Be 除外）
```

- 用**共价半径和**而不是 vdW 和：后者约为键长的 1.6–1.9 倍，会把非键接触全判成键。
- 排除碱/碱土金属：溶剂化团簇里 Na⁺…O 距离 2.3–2.4 Å 恰在 C–O 判据区间内，但那是配位不是共价键。
  Be 例外，因为 Be 的化合物（BeH₂/BeCl₂）以共价为主。
- `scale = 1.15` 的校验（阈值 = scale × 共价半径和）：C–C 1.75 ≥ 1.54 ✓ / C–O 1.63 ≥ 1.43 ✓ /
  O–H 1.12 ≥ 0.96 ✓ / C–S 2.08 ≥ 1.82 ✓ / P–O 2.00 ≥ 1.60 ✓；Fe–Fe 2.89 ≥ 2.48 ✓。
  比 1.05 宽容约 10%，用来照顾偏长的弱配位 / 氢键 / 金属–配体键；离 vdW 接触（C···C ≈ 3.4 Å）还很远。
- 界面「成键比例」直接改 `state.bondScale`（0.80–1.60）：调大补上偏长的键（金属–金属），调小去掉勉强够到的接触。

**API 一览**

| 类别 | 函数 |
|---|---|
| 查表 | `EL[Z]`（对象字典）、`BY_SYMBOL[sym]`、`Z_OF[sym]`、`elOf(Z)`、`symbolOfZ`、`zOfSymbol` |
| 属性 | `massOfZ` `vdwOfZ` `rcovOfZ` `valenceOfZ` `confOfZ` `enOfZ` `categoryOfZ` `ballRadius` |
| 颜色 | `colorOf(Z, 'vmd'\|'cpk')` → `[r,g,b]`、`colorHexOf(Z, scheme)` → `'#rrggbb'` |
| 成键 | `shouldBond(Zi, Zj, d, opts)`、`covalentSum`、`maxBondLength`、`IONIC`、`BOND` |
| 统计 | `formulaWeight(atoms)`、`composition(atoms)`、`hillFormula(atoms)` |
| 展示/自检 | `describe(Z)`（单行人读摘要）、`tableSummary()`、`validateTable()` |

`validateTable()` 会检查 Z 连续 1..118、符号唯一且大小写规范、vdW > rcov、颜色合法、构型可解析。
**注意它不检查「质量随 Z 单调递增」**——Ar>K、Co>Ni、Te>I、Th>Pa、U>Np、Pu>Am 都是真实的周期表异常。

---

## 4. 渲染管线

一帧按**当前分屏模式**把每个子窗口各画一遍（`view/scene.js` 的 `renderAll`）：

0. **每帧先 `S.refitAll()`**：按当前分屏算每块子窗口的宽高比，并把 `aspect`+`H` 写进各自的投影矩阵
   （不这么做，切分屏的瞬间画面会被拉伸 —— 详见 §5.15「宽高比与视锥」）
1. 先整块清屏（`setScissorTest(false)` + 全画布 `clear`）—— 分屏时没被任何子窗口占到的格子才不会残留上一帧
1. 对每个子窗口矩形（`app/session.js` 的 `rectsOf`）：
   `setViewport` + `setScissor` 只圈住这一块，清屏 → **背景**（`bgScene`+`bgCam`，全屏 quad 会正好铺满当前视口）
   → **主场景**（`scene` + 这个子窗口自己的相机）；同时只让这个子窗口的 `group.visible = true`
2. 循环结束后把各 `group.visible` 全部恢复成 `true`（`frameCamera` 用 `traverseVisible`，留着关掉会让 Fit 失效）
3. **坐标轴导航器**：只画在**活动子窗口**的左下角（`drawGizmo(renderer, cam, 该子窗口的矩形)`）

两遍渲染而不是 `scene.background` 的原因：`scene.background = Color` 会在渲染时强制 clear，
把背景 quad 冲掉，而且图片背景也没法带进最终 PNG。
背景图片的 cover/contain 适配按**每块子窗口的宽高比**算（`S.bgFitFor` 回调，避免 scene ⇄ environment 循环 import）。

**出图**（`app/export_png.js`）走 `renderPaneFull(pane)`：把**一个**子窗口铺满整块画布（一张图只出一个子窗口），
另外临时改：
- 相机视锥 → 正方形（正交改 `±H`，透视改 `aspect=1`）
- `setPixelRatio(1)` + `setSize(res, res)`
- 透明出图时 `renderPaneFull(pane, { transparent: true })`
- 出图一律不画导航器 —— 那是操作提示物，不该进论文图
- 画完恢复尺寸/像素比后调 `renderAll()` 把分屏画面重画一遍

### 刷新策略（很重要）

| 改动 | 该做什么 | 原因 |
|---|---|---|
| 文件增删 | `actions.rebuildAll(reframe)`：重建分子 + 所有等值面 + 重建等值面文件夹 | 下拉项变了，控件必须重建 |
| 换分子来源 / 显示模式 | `buildMolecule()` + `frameCamera()` | 尺寸变了，需重取景 |
| 改「周期性显示」镜像数 | `buildMolecule()`（分子）/ `applyIsoPeriodic()`（等值面） | **不要** `frameCamera()`，否则视角每次都被重置 |
| 只开/关显示对象（盒子、显示分子、坐标系） | 只改 `visible` | 同上，调 `frameCamera` 会让视角跳 |
| 改色标 / lo-hi | `recolorIso()`，不重跑 MC | 顶点色重算即可 |
| 改等值面值 / 来源 / 着色方式 | `rebuildIso()`（异步带遮罩） | 几何要重算 |

---

## 5. 关键约定（踩过的坑，改代码前务必核对）

### 5.1 cube 的单位与索引顺序

- 表头 `nat > 0` → 坐标是 **Bohr**，必须乘 `0.529177210903`；`nat < 0` → 已是 Å。
  体数据是 e/Bohr³ → 乘 `6.74833` 转 e/Å³。
- **索引顺序**：`index = i0*(n1*n2) + i1*n2 + i2`（第一个表头轴变化最慢）。
- **注释行数不固定**：Multiwfn 写 2 行（`Generated by Multiwfn` + `Totally N grid points`），
  标准 Gaussian/cubegen 只写 1 行。写死行数会让整张表头错位 → 用 `looksLikeNatLine()` 判断。

### 5.2 axes 是「步长」，不是晶胞向量

```
cube.axes[i]  = 相邻格点之间的步长（例如 0.1146 Å）
晶胞向量 C_i   = dims[i] × axes[i]                  ← 平移/画盒子都用这个
世界坐标 p     = origin + M·k,  M 的三列 = A0/A1/A2
分数坐标 t     = (M⁻¹·(p − origin)) / dims          ← 必须先求逆再逐轴除 dims
```

直接拿 `axes` 当平移向量 → 所有镜像与本体重合（看起来"没有周期性镜像"），
并且成键检测会在重合副本之间造出几百条伪键，把分子糊成一团。
用 `|C|` 当长度去除（而不是解 `M t = p−o`）→ 三斜/六方晶胞会算出 `fracMin = −0.5` 这种假结果。

### 5.3 等值面的周期补边与裁剪（两步，缺一不可）

格点是「N 个点的周期采样」：第 `N−1` 层与第 0 层相邻，周期为 `N` 而非 `N−1`。

1. **两端各补 1 层幽灵层**：`dn = dims + 2`，索引回绕，使定义域变成 `[−A, C+A]`，
   让曲面在晶胞两侧都是完整周期曲面（否则 MC 在定义域边界的截断曲线，取决于边界用哪一层邻点）。
2. **按分数坐标 `[0,1]` 精确裁剪**（Sutherland–Hodgman 6 个半空间 + 扇形三角化）：
   每个网格恰好占满自己晶胞 → 第 k 格 `x=C` 面与第 k+1 格 `x=0` 面切痕完全相同。

只做 1 会「镜像重叠、半透明面在边界叠浓」；只做 2 会「差一个体素，边界透出背景形成白缝」。

### 5.4 按格点数据着色必须周期回绕

三线性采样默认**夹紧**：`k ∈ [n−1, n]` 整层被夹成常数 `f[n−1]`，而周期上正确值是 `f[n] ≡ f[0]`。
几何裁满晶胞后这一层会被画出来 → 主网格切边涂 `f[n−1]`、镜像切边涂 `f[0]`，
两条切边**重合但颜色不同**，双极色标下看起来像「两侧颜色反了」。
所以 `buildIso` 的 `sampleTrilinear(..., wrap)` 在周期体系里必须 `wrap = true`。
（着色 cube 自己没有晶胞信息时不回绕，避免把非周期数据的边缘值绕到另一边。）

### 5.5 法线用「场梯度」而不是三角面法线

三角面法线在**切边**处只能看到半侧三角形（另一半在相邻镜像的网格里），
于是接缝两侧对同一位置算出不同法线 → 即使几何严丝合缝也会看到一条明暗折线。
用场中心差分梯度算法线，周期模式下 `k` 与 `k+N` 采样完全相同 → 接缝两侧同一个法线。

### 5.6 周期镜像是「共享几何/材质的克隆」

`applyIsoPeriodic()` 生成的是独立 `Mesh`，但共享主网格的 `geometry`/`material`，只设 `position`。
因此：
- **换材质必须同步**：`refreshIsoMat()` 里要把新材质同时赋给 `e.periodicClones`，再 dispose 旧材质。
- **释放时只从场景移除克隆**，不 dispose 几何（主网格还在用）。
- 几何是否补边与镜像数是否 > 0 相关：`e._wrap` 与 `isoNeedsWrap(e)` 不一致时必须**重跑 MC**。

### 5.7 资源释放规则

| 对象 | 能否 dispose |
|---|---|
| `SPHERE_GEO` / `CYL_GEO`（`view/primitives.js`） | **不能**，全场共享 |
| 分子材质（按元素） | 能，每次重建前统一 dispose |
| 等值面几何 | 能（先移除克隆再 dispose） |
| 盒子材质 | 能（`cellMats`） |
| 背景纹理 | 能（换图/换模式时） |

反复出现「重建后显存只涨不降」基本都是漏了 dispose；反过来「突然变黑/报 `BufferGeometry` 已释放」
基本都是把共享几何 dispose 了。

### 5.8 透明背景出图

三件事必须同时成立，少一个就等于没透明：

1. `WebGLRenderer({ alpha: true })` —— 否则画布没有 alpha 通道
2. 跳过背景 quad（`renderPaneFull(pane, {transparent:true})`）
3. `setClearColor(0x000000, 0)` —— 只跳背景不清 alpha，透明区会被不透明底色填死

**不要把 `premultipliedAlpha` 设成 `false`**：three 的混合是 `SRC_ALPHA/ONE_MINUS_SRC_ALPHA`，
写进 framebuffer 的 RGB 本来就是预乘值，canvas 默认 `premultipliedAlpha: true` 才自洽；
设成 `false` 会让半透明边缘**二次乘 alpha 变暗**（深色底上一圈黑边）。

验证方法：把透明 PNG 叠到白底，与「不透明白底」那张逐像素比，平均差应 < 1（实测 0.057/255）。

### 5.9 File System Access API

`showSaveFilePicker()` **必须在用户手势的同一个 task 里调用**。
一旦先 `await` 了高分辨率渲染，transient activation 可能已失效 → 抛 `SecurityError`。
所以 `exportPNG` 的顺序是：算文件名 → 立刻拿句柄 → 再渲染 → 再写入。
`AbortError` = 用户取消（不是错误）。拿不到句柄或写入失败 → 回退 `<a download>`。

### 5.10 lil-gui

- 自带 `.lil-gui button { width: 100% }`，会把你注入的按钮撑满、挤掉滑块 →
  自定义按钮的样式选择器必须是 `.lil-gui .finebtn`（双类，特异性更高）。
- `controller.setValue()` **只触发 `onChange`，不触发 `onFinishChange`**；
  而「重建等值面 / 重建分子」挂在 `onFinishChange` 上 → 必须补 `controller._callOnFinishChange()`，
  否则「−/＋」按钮点了不立即生效。
- 子文件夹的 DOM class 是 `lil-gui closed`（不是 `.folder`），标题在 `:scope > .title`；
  按钮（function 控制器）的名字在 `<button>` 内部，`.controller > .name` 抓不到。
- 「周期性显示」里 `xLo/xHi` 是**镜像下标**不是个数（±1 两个镜像要 `xLo=-1, xHi=1`）。

### 5.11 世界「上」方向是 +Z（不是 three.js 默认的 +Y）

- 唯一来源：`view/scene.js` 的 **`WORLD_UP = (0, 0, 1)`**。**不要在各处手写 `up.set(0, 1, 0)`**。
- 为什么改：three.js 默认 Y-up，但晶体学 / 材料学一律 **Z-up**（c 轴朝上，VESTA / OVITO / Blender 都是）。
  用 Y-up 时左下角导航器会显示「Y 在上、Z 朝屏幕外」，看起来就像坐标轴装反了 —— 而它其实忠实反映了相机。
- 默认视角 `DEFAULT_DIR = (1, −0.55, 0.45)`（相机在 +X 侧偏 −Y、略高）：
  **X 朝屏幕外、Y 向右、Z 向上**。视角预设也随之定义：`front` 从 +X 看、`side` 从 −Y 看、`top` 从 +Z 俯视。
- **⚠ OrbitControls 在构造时就把 `object.up` 烘成内部 `_quat`，之后不再读**（`lib/OrbitControls.js:132`）。
  所以只改 `camera.up` 不够：表现是「画面是 Z-up，但拖动却绕 Y 轴转」，水平拖动时地平线会翻。
  → 凡是改动 up 的地方都要调 `scene.js` 的 **`syncOrbitAxis(pane)`**（`makeControlsFor` / `applyUp` / `orbitBy` 都已调）。
- **turntable 的极轴 = 世界上下方向**：`orbitBy()` 用 `setFromUnitVectors(WORLD_UP, +Y)` 造一个四元数，
  把相机偏移转进「+Y 为极轴」的参考系算球坐标，再转回来。这样与 OrbitControls 的手感逐位一致。
  （`THREE.Spherical` 的极轴写死是 +Y，不能直接对世界向量用。）
- 俯视 / 仰视（视线与 up 平行）必须换一个 up，否则 `lookAt` 退化、画面翻滚 → `applyUp()` 统一处理。
  换完 up 同样要 `syncOrbitAxis()`。
- **灯光的高度角也要从 XY 平面起算**（`environment.js` 的 `dirFromAngles`）。按 Y 轴算的话，
  Z-up 世界里「高度角 30°」实际是把灯放在水平方向，物体会被侧面打光。
- 视角预设 / 点轴球对齐时调 `snapControls()`：先清掉阻尼残留（`_sphericalDelta` / `_panOffset`）再 `update()`，
  否则上一次拖动的余量会把刚设好的相机再推开约 1°。

### 5.12 坐标轴导航器（`view/gizmo.js`）

Blender 风格的轴导航器。**可变单例是 `G`**（scene / cam / root / handles / rings / hovered / rect / pxPerUnit），
与 `S`、`ENV`、`U` 同级，不要在别处复制引用。
**只有一套 gizmo**：它跟随**活动子窗口**的相机朝向，画在那个子窗口矩形的左下角（`G.rect` 里带上了子窗口偏移，
所以 `hitTest` 在分屏下依然准确）。

**几何**：每轴一组 = 轴杆（`renderOrder=1`）+ 正轴球带白色字母（3 / 4）+ 负轴空心环（2）。
负轴环是 `TorusGeometry`，**每帧 `quaternion.copy(mainCamera.quaternion)` 抵消父级旋转** → 始终正对镜头。

**朝向**：`G.root.quaternion.copy(mainCamera.quaternion).invert()` —— 标准「方位罗盘」行为。

**⚠ 事件必须先于 OrbitControls 拿到 `pointerdown`**。做法是监听 `window` 的**捕获阶段**并 `stopPropagation()`：

```js
window.addEventListener('pointerdown', onDown, true);   // true = 捕获
// 命中 gizmo → e.stopPropagation()，OrbitControls 绑在 canvas 上的 pointerdown 就收不到
```

若两套旋转逻辑都跑（导航器一份 + OrbitControls 一份），手感是「转得飞快 + 抖动」，
而且拖动量会被应用两次。用 `controls.enabled = false` 也行，但要在 `pointerup` 精确恢复，
捕获阶段拦截更短平快。实测：拖 30 px 的转角 Δθ = 30 × π/300 = 0.3142 rad；若被重复应用会是 0.6283。

**命中测试用屏幕空间最近距离，不要用 `Raycaster`**：轴球只有十几像素，射线太难打中，还要维护 pick 代理体。
把 6 个 handle 的中心 `project(G.cam)` 到 widget 本地像素坐标，比距离即可；多个 handle 投影重合时
（正对某轴，正轴球压在负轴环上）按 gizmo 空间的 `z` 排序，离镜头近的优先。

**⚠ 轴球必须 `transparent: true`**（`opacity` 仍为 1）。three 把不透明与透明分两趟画，
而这里全是 `depthTest: false`，靠 `renderOrder` 排序；球若留不透明队列会先画，
后画的半透明轴杆就会盖在球上。标了透明才能让 stem(1)→ring(2)→ball(3)→label(4) 全序生效。

**⚠ 灯挂在 `G.scene` 上，不能挂在 `G.root` 上**。root 每帧反向对齐主相机，
灯跟着转的话高光会随视角一起转，球看起来永远是平的（像贴纸）。
挂在 scene 上等价于「固定在屏幕左上方的布光」。轴杆/环用 `MeshBasicMaterial`，只有球用受光材质。

**极角要夹紧**：`orbitBy` 里 `phi = clamp(phi, 0.04, π−0.04)`，否则贴到 0/π 时 `lookAt` 退化、画面翻滚。
`setViewAxis` 沿 ±Z 看时视线与 `WORLD_UP` 平行，`applyUp()` 会自动把 up 换成 ±Y（并同步 OrbitControls 极轴）。

**改完务必验的 4 件事**：① 拖导航器的 Δθ 精确（不翻倍）② 拖动时相机距离不变 ③ 点轴球后方向单位向量正确
④ 关闭「显示坐标系」后不再拦截事件。`tools/regress.mjs` 已含前三条，用真实鼠标事件驱动。

### 5.13 缓存

改完 `src/` 或 `lib/` 后行为没变，先怀疑缓存：普通刷新即可（`serve.ps1` 返回 `Cache-Control: no-cache`）。
`python -m http.server` 也会带 `Last-Modified`，但无头调试时建议显式 `Network.setCacheDisabled`。

### 5.14 各输入格式都**按官方定义**解析（v1.5.0 起）

`io/` 里每个解析函数开头的注释都写明「官方依据 + 已知偏差」。动它们之前先看这张表，
别凭「这样也能读出来」凑 —— 曾经正是这么凑出来的 7 处偏差，其中 6 处是真 bug。

| 格式 | 官方依据 | 最容易写错的点 |
|---|---|---|
| XYZ | XMol | 首行必须是整数原子数；`nat > 0` |
| PDB | PDB v3.3 固定列 | 元素取 77–78 列；**altLoc（17 列）必须过滤**，否则多套构象叠成一团 |
| MOL2 | Tripos | `type` 是 SYBYL 类型（`C.3`/`N.am`），元素取点号前 |
| MDL | CTfile **V2000 / V3000** | V3000 的原子数在 `M  V30 COUNTS`，第 4 行计数列全是 0；`M  V30` 行尾 `-` 是续行 |
| CRD | CHARMM card | 标题是**任意多行** `*`；计数行可带 `EXT`；**没有元素列**，元素只能从原子类型首字母猜 |
| CIF | IUCr CIF 1.1 | loop 体是**空白分隔的值序列，换行无意义**；通常只给不对称单元，要**应用对称操作** |
| cube | Gaussian cube | `nat > 0` → Bohr；**格点数 < 0 → 该轴步长用 Å** |
| CHGCAR / LOCPOT | VASP wiki + chg2cube.pl | 体数据是 `ρ·V_cell`，要除回体积；x 最内、z 最外 |
| POSCAR / CONTCAR | VASP wiki POSCAR | 缩放因子三种写法；`Selective dynamics`；笛卡尔坐标也要乘 s；坐标模式只认首字母 |

**POSCAR 的分数坐标约定**：官方是 `r = f·L`（L 的三行就是 a/b/c 向量），**不是** `L·f`。
一些工具（Multiwfn 等）导出时用了转置写法。`readPOSCAR` 的策略是「官方优先」：
先用官方约定算，再用 `vaspConventionScores()` 算两种写法的最近邻失配，
只有当转置写法明显更合理（`trn < 0.5·std` 且 `trn < 0.2`）时才兜底修正，
并且 **`conventionFixed = true` + 一条可见警告** —— 绝不静默替换用户的几何。
（判据必须用**比值**：标准文件 `std/trn ≈ 0.05/0.12`，非标准 `≈ 0.13/0.05`，绝对阈值分不开。）

**CIF 对称展开**（`io/symmetry.js`，零依赖）：只在该块的晶胞**真实存在**时才展开。
小分子 CIF 常用 `a=b=c=1` 当占位，此时 `_atom_site_fract_*` 里的数其实就是笛卡尔量级，
一旦按分数坐标取模 `[0,1)` 会把整个分子压成一团。特殊位置上的原子会被多个操作映射到同一点，
`expandSymmetry` 按分数坐标 ×1e4 量化去重，不会重复计数。

**解析提示（`warnings`）**：解析器可以在结果上带 `warnings: string[]`（非致命）。
`app/actions.js` 会在 `rebuildAll` **之后**统一打到状态栏 —— 顺序很关键，
`buildMolecule` 会把状态栏刷成「分子：… 185 键」，先打的提示会被整条覆盖，用户等于看不到。

### 5.15 子窗口（同一页面内的多视口）与分屏

**不再用 `window.open` 开浏览器窗口**（v1.7.0 起）。浏览器弹窗会被安全策略/弹窗拦截挡掉，
而且两个窗口之间传百万级 `Float32Array` 还要握手 + 结构化克隆，代价高、失败路径多。
现在全部在**同一个页面**里：一个 WebGL 渲染器，切成若干视口（下称「子窗口」），
每个子窗口有自己的数据、相机、控制器。

#### 数据与场景的归属

| 层 | 位置 | 说明 |
|---|---|---|
| 子窗口对象 | `view/panes.js` → `session.panes`（`app/session.js` 只是容器） | `{id, name, cubes, isos, isoSeq, molCube, mol, cell, group, camOrtho, camPersp, camera, controls, center, R, H, aspect}` |
| `store.cubes` / `store.isos` / `store.isoSeq` | **访问器**，读写都落到活动子窗口 | 全项目原有的 `store.cubes[i]` / `store.isos.push(...)` 一行不用改 |
| `state.molCube` | **访问器**，落到活动子窗口 | 因此切标签时「各自记住选的是哪个文件」 |
| `state.showMol/showCell/overlayMol/molMode/ballScale/bondRadius/atomLook/atomColor/cellColor/cellRadius` | **访问器**，落到活动子窗口的 `pane.disp`（v1.10.0 起） | 这些**显示/外观**开关本来就应按子窗口区分 —— 否则分屏时一个窗口关盒子会串到别的窗口、且 GUI 勾选框不反映当前窗口。新窗口的 `disp` 继承创建时的当前窗口（`currentDisp()`）；GUI 带 `.listen()` 切窗口自动刷新 |
| `S.root` / `S.camera` / `S.controls` / `S.center` / `S.R` / `S.H` | **访问器**，指向活动子窗口 | 场景对象增删、取景、出图都自动作用在当前窗口 |
| `pane.mol` / `pane.cell` | 按子窗口存（`molState()` / `cellState()`） | 以前是 `MOL` / `CELLB` 模块级单例，多窗口会互相释放 |
| 灯光 / 背景 / 环境反射 | 全局一份（`ENV`） | 所有子窗口共享同一套观感 |

> **铁律：要动某个非活动子窗口的数据或场景对象，先 `panes.setActive(它)`。**
> 因为所有增删都发生在「活动子窗口的 group」里。`actions.closePane()` / `clearAll()` 就是先切再清。

#### 布局（`app/session.js` 的 `rectsOf`）

纯函数：`rectsOf(W, H, mode)` → `[{pane, x, y, w, h}]`（Three.js viewport 约定，**原点在左下角**，CSS px）。

| mode | 规则 |
|---|---|
| `single` | 只画活动子窗口，铺满画布（默认） |
| `lr` 横屏 | 所有子窗口**横向一排**（1 行，不管多少个） |
| `tb` 竖屏 | 所有子窗口**竖向一列**（1 列，不管多少个） |
| `grid` | 列数 = ⌈√n⌉，尽量接近正方形 |

所有子窗口一定都看得见（不做隐藏/分页），所以「分屏 = 平铺全部」。

⚠ 横屏/竖屏是把 n 个窗口**全部**拍在一行/一列 —— 窗口多了每一块会变窄，此时 `refitAll` 的
窄视口等比放大（见上）会让内容整体缩小、而不是变形。选择项做成了顶栏的**下拉菜单**
（`ui/tabs.js` 的 `#splitSel`，选项：单窗 / 横屏 / 竖屏 / 网格），右键菜单里也保留了同样的四项。

#### 交互细节（踩过的坑）

- **每个子窗口一个 `OrbitControls`，都绑在同一个 canvas 上**，只有活动那个 `enabled = true`。
  `view/panes.js` 的 `bindPanePointer()` 在 canvas 的 **capture 阶段**监听 `pointerdown` / `wheel`：
  capture 先于 OrbitControls 自己的冒泡监听，切好 `enabled` 后**那一下拖动就直接作用于新子窗口**（不用先点一下）。
- 切窗口时**必须用 `hooks.destroyIsoGUI()`（只拆不建）**，不能用 `rebuildIsoGUI()` ——
  后者会按**旧窗口**的 `store.isos` 把刚拆掉的文件夹又建回来，旧窗口的等值面面板就赖在新窗口上了。
- `frameCamera()` 用 `group.traverseVisible` 量包围盒，所以 `renderAll` 循环里临时关掉的 `visible`
  必须在循环结束后**恢复成 true**，否则 Fit 会算不到任何对象。
- 分屏时若某格没有子窗口（例如 3 个排成 2×2），那一格不会被任何 scissor 覆盖 →
  每帧开头必须**整块清一次屏**，否则残留上一帧像素，看起来像「多出来一个分子」。
- 画布从顶栏下方开始（`#c { height: calc(100vh - 46px); margin-top: 46px }`），
  否则分屏时最上面那块会被工具条压掉一截。渲染尺寸一律按 `canvas.clientWidth/clientHeight` 同步。
- 分屏时用 DOM 高亮框（`#paneFocus`）标出活动子窗口，位置由 `ui/tabs.js` 按 `currentRects()` 换算。

#### 宽高比与视锥（v1.7.1：分屏不再拉伸）

**正交相机的可见区域只由 `left/right/top/bottom` 决定，与视口矩形无关**；渲染时 three.js 只是把这套
投影矩阵铺到 `viewport` 里。所以「视口宽高比变了」必须**同时**改投影矩阵，否则旧宽高比会被硬拉成新矩形的形状。

v1.7.0 的 bug 就在这：`renderAll` 只改了 `pane.aspect`，没写进相机 → 切分屏的瞬间画面被压扁/抻长，
要等下一次某个路径顺手调了 `updateFrustum`（拖另一块、滚轮缩放…）才恢复。

现在由 `view/camera.js` 提供一对函数，**成对调用**、且**每帧都调**：

| 函数 | 作用 |
|---|---|
| `syncAspects()` | 按当前 `state.split` 算每块子窗口的宽高比写进 `pane.aspect`（不在 rects 里的按整块画布估） |
| `updateFrustumAll()` | 把每块的 `aspect` + `H` 写进投影矩阵 |
| `refitAll()` | 上面两步合一，回传矩形划分（`setSplit` / `onResize` / `renderAll` 都用它） |

`renderAll` 每帧开头调 `S.refitAll()`（由 `camera.js` 注入 —— `scene.js` 不能反向 import 它，否则成环，
和 `S.bgFitFor` 是同一套手法）。

**窄视口还要等比放大**：`pane.H` 是「按整块画布取景」的半高（= R × margin）。分屏后若这一块比正方形还窄
（宽高比 a < 1），横向半宽只有 `H·a`，装不下半径为 R 的内容 → 正交按 `max(H, R/a)` 放大半高，
透视按 a 放大垂直 fov（保持水平视野）。这是**等比放大视锥**、内容整体缩小，画面不会有任何形变。

#### 联动（「联动」勾选开关开启时，所有子窗口一起转）

- 开关：标签栏的**勾选框式按钮** `联动`（`ui/tabs.js` 的 `#syncBtn`，与分屏下拉做成不同外观，状态一眼可辨）
  或右键菜单的「联动所有子窗口视角」项 —— 都只切 `state.syncPanes`。**不再绑定快捷键**（防与未来功能按键冲突）。
  `view/scene.js` 的 `syncOn()` 现在只返回 `!!state.syncPanes`。
- 实现见 `view/panes.js` 的 `mirrorPanesFrom(src)`，渲染循环**每帧**调用一次（`scene.js` 的 `tick`）：
  - 朝向完全复制；
  - 平移量与相机距离按 `pane.R / src.R` **成比例缩放** → 大小不同的分子各自保持取景，不会互相「带偏」；
  - 正交缩放复制 `camera.zoom`（它本来就是相对视锥的，天生可比）；
  - `camera.up` 一起复制并 `syncOrbitAxis()`（俯视/仰视时 up 是 ±Y）。
- 为什么不「把鼠标事件分发给每个控制器」：每块会按自己的包围球解释位移，几个来回就跑偏了。
  搬视角没有累积误差，而且 `camera.orbitBy()`（拖左下角坐标轴）改的也是活动窗口的相机，**自动被覆盖**。
- 顺序：先 `active.controls.update()`（吃掉这一帧输入与阻尼残量）→ 再 mirror → 再让其余窗口 update。
  这样拖动结束后的阻尼收尾也是同步的，不会一个先停一个后停。

#### 载入 / 导入的语义

- 「载入文件」/ 拖放 → **总是新开一个子窗口**（当前子窗口空着就复用它，免得留一个空窗）。
  同一个文件再载一次也是新子窗口 —— 想并排对比就再载一次。
  - **一次选中多个文件（批量载入）**：每个文件**各开一个子窗口**（= 多次「载入」），不是并到同一个窗口
    （那是「导入」的行为）。第一个文件复用当前空窗，其余各自新开；新窗口数 = 文件数。
    （v1.9.1 修掉了「批量载入被并到一个窗口」的 bug。）
- 「导入分子」→ 并入**当前子窗口**（`actions.importFiles()` = `loadFiles(files, { newPane:false })`），
  并且**两个结构同时显示**：`view/molecule.js` 会把「分子来源」之外的结构也画进同一个 group
  （`state.overlayMol`，默认开）。原子集完全相同的（`_density` 与 `_totesp` 常带同一套坐标）会按坐标去重，
  不会叠出重影。
- 标签上的 ✖ → `actions.closePane()`：删掉该子窗口的全部文件/等值面/场景对象；
  关掉最后一个时自动补一个空子窗口（否则没有「活动窗口」可用）。
- 出图只出**活动子窗口**（一张图只出一个体系）。

## 6. 扩展点一览

| 想加什么 | 改哪里 | 界面会不会自动出现 |
|---|---|---|
| 输入格式（新结构/体数据） | `io/format_registry.js` → `registerFormat({kind,sniff,parse,exts})` | 会自动进 `readCubeAuto` 的识别链 |
| 导出格式 | `io/writers.js` → `registerWriter({id,label,ext,write})` | 右键「导出 → 结构」自动多一项 |
| 一个功能面板 | `features/index.js` → `registerFeature({id,title,init})` | 主面板末尾多出「功能 Features」文件夹 |
| 计算输入生成 | `compute/inputs.js` → `registerInputGenerator`（已内置 Gaussian gjf 参考实现） | 需自己写面板调用（参考 `DEV_GUIDE` 示例） |
| 输出文件解析 | `compute/outputs.js` → `registerOutputParser`（已内置 Gaussian log 参考实现） | 同上 |
| 对话能力 | `chat/index.js` → `registerChatAdapter` + `buildContextSummary()` | 同上 |
| 一个新参数 | `app/state.js` 加字段 → `ui/gui.js` 加一行 `add()` | 是 |

详细步骤与代码示例见 [DEV_GUIDE.md](DEV_GUIDE.md)。
