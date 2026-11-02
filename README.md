# 分子 / 晶体 Web 查看器

浏览器里的分子与晶体可视化工具：**载入结构/体数据 → 交互查看 → 出高清图**，并且可以完全离线运行。

面向钠电电解液溶剂化团簇这类体系的 DFT 后处理：读 Gaussian/Multiwfn 的 cube、VASP 的 CHGCAR/LOCPOT 与常见分子结构文件，
在浏览器内跑 marching cubes 实时出等值面（MO 相位面、ESP 电子密度面），支持周期性镜像、晶胞盒子、材质预设与透明背景出图。

![技术栈](https://img.shields.io/badge/three.js-0.169-blue) ![WebGL2](https://img.shields.io/badge/WebGL2-required-green) ![no build](https://img.shields.io/badge/build-none-lightgrey) ![离线](https://img.shields.io/badge/offline-ready-brightgreen)

> **当前版本 `v1.10.0`（2026-10-27，首个发行版）**
> 版本常量在 `src/app/version.js`（唯一来源），运行时可用 `__viewer.version` 查询。
> 版本线规划：**v1 查看与渲染器（本版）→ v2 编辑器 → v3 计算化学/材料软件适配器 → v4 对话式 agent**，见 [ROADMAP](docs/ROADMAP.md)。

---

## 1. 快速开始（零依赖）

**Windows**：双击 `serve.bat`（会自动用系统自带的 PowerShell 起一个只监听 127.0.0.1 的静态服务器，并打开浏览器）。

```
serve.bat            # 默认 8000 端口
serve.bat 8010       # 换端口
```

**macOS / Linux**：`bash serve.sh`（若没有 python3，任选一个静态服务器指向本目录也可以）。

> **为什么必须用 http 而不能双击 index.html？**
> 本项目是原生 ES Modules（`<script type="module">` + importmap）。`file://` 下浏览器会以 CORS 策略拒绝加载模块，
> 页面会停在初始状态。任何静态服务器都行（PowerShell / python -m http.server / nginx / VS Code Live Server…）。

**依赖情况**

| 项 | 是否需要 |
|---|---|
| 构建步骤（npm / webpack / vite） | **不需要**，源码直接跑 |
| 联网 | **不需要**，`lib/` 里已 vendored three.js + lil-gui |
| Python / Node / Anaconda | **不需要**（`serve.ps1` 只用 Windows 自带 PowerShell；老版本 `serve.bat` 里硬编码的 anaconda 路径已移除） |
| 显卡 | 需 WebGL2（近十年的机器都支持） |

---

## 2. 能做什么

### 读文件
| 类别 | 格式 | 说明 |
|---|---|---|
| 体数据 | `.cub` `.cube`（Gaussian / Multiwfn / cubegen） | 自带原子坐标，可抽等值面 |
| 体数据 | `CHGCAR` `LOCPOT` `PARCHG`（`.chgcar` `.locpot` `.vasp`…） | VASP 网格，自动识别缩放与单位 |
| 结构 | `POSCAR` `CONTCAR`、`.xyz`、`.pdb` `CRYST1`、`.mol2`、`.mol`(V2000/V3000)、`.cif`、`.crd` | 只有原子坐标 → 可看结构、不能抽等值面 |
| 背景 | `.png` `.jpg` `.webp` `.bmp` `.gif` | 拖进来即当背景图 |

识别策略：**扩展名优先 + 内容嗅探兜底**；大网格（任一维 > 160）自动块平均降采样，保证浏览器流畅。

**所有格式都按官方定义解析**（v1.5.0 起）：POSCAR 的三种缩放因子写法 / `Selective dynamics` /
笛卡尔坐标也乘 s、MDL V3000、CHARMM CRD 的多行 `*` 标题与 `EXT`、CIF 的「loop 体换行无意义」、
cube 的负格点数表示 Å、PDB 的 altLoc 过滤…… 逐条写在 `src/io/` 对应函数的头部注释里。
- **CIF 会应用空间群对称操作**把不对称单元展开成完整晶胞（特殊位置自动去重）；
  状态栏会写明「按 N 个对称操作从 M 个原子展开」，看到原子数变多不是读错了。
- 文件本身不规范时（例如 Multiwfn 导出的转置写法 POSCAR），会**兜底修正并在状态栏给出警告**，
  绝不静默改写你的几何。

### 看什么
- 分子：球棍 / 空间填充(CPK) / 棍式 / 线式；5 种原子质感
- **载入另一个分子 → 页面里多一个「子窗口」**（同一个页面的多视口，不是浏览器新窗口，不会被弹窗策略拦）。
  顶栏「载入文件 / 导入分子」后面立刻出现**标签**，一个标签 = 一个子窗口，标签上的 **✖** 关闭它
  （该子窗口载入的文件、等值面一并删掉）。默认只显示当前选中的那个；顶栏的**下拉菜单**
  （单窗 / 横屏 / 竖屏 / 网格）可以把多个子窗口同时铺开，正在操作的那块有蓝色边框。
  - 同一个文件再载一次也是**新**子窗口 —— 想并排对比就再载一次
  - 「载入文件」「导入分子」都支持**一次选多个文件**一起加载：**载入**时每个文件各开一个子窗口（= 多次「载入」）；**导入**时并入当前子窗口
  - 想往**当前子窗口**里加东西（给已有密度面补 `*_totesp.cube` 做 ESP 着色、补 MO 的 cube），
    用顶栏 **导入分子**（或面板 `＋ 导入分子…`、右键同名项）——导入后**新旧结构同时显示**在同一视口里
  - **联动**：点亮标签栏的**「联动」勾选按钮**（或右键菜单项）后，转动/平移/缩放（含拖左下角坐标轴）
    **所有子窗口一起动**。各子窗口按自己的取景半径等比跟随，大小不同的分子不会互相「带偏」。
    （联动只走这个显式开关，不再绑定快捷键，避免与未来功能按键冲突。）
  - 分屏后每块都按自己的宽高比**等比取景**（窄格子会自动缩小视锥），画面不会被拉伸
- **出图**：单窗口模式只出当前子窗口；分屏模式可三选一 —— 当前子窗口 / 逐个子窗口渲染导出 / 拼成一张图（见下方「出什么」）
- 元素表：**118 种元素**（H–Og），每种带符号/序数/相对原子质量/范德华半径/共价半径/价电子数与构型/电负性/族周期区/分类
- 原子配色：两套可选 —— **VMD Name**（碳=青，默认，历史出图不变）与 **CPK / Jmol**（碳=灰，与 PyMOL/Chimera 一致）
- 成键：默认 `0.35 Å < d < 1.15 × (共价半径和)` 且排除碱/碱土金属（Na⁺…O 不画成棍）；面板可调「成键比例」
- 周期性显示：按**完整晶胞向量**复制原子（含跨边界成键），每轴独立设镜像数；晶胞盒子只画单元晶胞，三条棱按坐标轴三色标注
  - 载入**带晶胞**的结构（cube / CHGCAR / cif / pdb / POSCAR）会自动打开「显示盒子」，不用每次手动点；无晶胞的文件（xyz / mol2 / mol / crd）则自动隐藏该组控件
- 等值面：一条面 = 来源 cube + 等值面值 + 着色方式 + 材质 + 周期镜像。MO 双相位、ESP（按密度面 + ESP 数据着色）都是一键预设
- 数据着色：色标（BWR / RWB / 冷暖 / 彩虹 / 灰阶 / 蓝红）、值域可自动取 p25–p75 或手调
- 视图：正交/透视双相机、四个视角预设、留白可调、背景纯色/渐变/图片
  - **Z 轴朝上**（晶体学惯例，c 轴向上）：默认视角下 Z 向上、Y 向右、X 朝屏幕外，与 VESTA / OVITO / Blender 一致
- 坐标轴导航器（左下角）：**Blender 风格**——直接拖它就能转视角，点轴球/轴环把视角对齐到该轴；出图时不画它

### 出什么
- **图片出图**：800–4000 px 正方形，可选**透明背景**（直接叠到 PPT / Illustrator / Word）。
  支持 **PNG / JPEG / BMP / TIFF** 四种格式；JPEG 带质量滑块；BMP / TIFF 为零依赖手写编码器（无需库）。
  - 单窗口：出当前子窗口。
  - 分屏（后两项仅分屏生效）：「逐个子窗口」把每个有内容窗口各导出一张（文件名带 `_pNofM`，直接下载）；
    「拼成一张图」把分屏布局原样渲染进一张图，**并保持窗口宽高比**（与屏幕上看到的完全一致，不会留白或变形）。
- **结构导出**：右键 → 导出 → 结构（当前内置 XYZ；新增格式见 `src/io/writers.js`，界面会自动出现）
- **化学式与分子量**：状态栏按 Hill 式显示当前结构的组成与相对分子质量（按单元统计，不计周期镜像）

### 操作
| 操作 | 效果 |
|---|---|
| 左键拖 | 旋转 |
| 滚轮 | 缩放（以光标为中心） |
| 中键拖 | 平移 |
| 右键 | 选项菜单（点中等值面时会出现针对它的项） |
| 按住 `r` / `t` / `s` + 左键拖 | 临时改为 旋转 / 平移 / 缩放 |
| 点亮标签栏「联动」勾选按钮（或右键菜单项） | **联动**：所有子窗口一起转/平移/缩放（再点一下关闭） |
| 拖左下角**坐标轴导航器** | 旋转视角（和左键拖主视口等效，手感一致） |
| 点导航器的**轴球** / **空心环** | 视角对齐到该轴（点空心环 = 从反方向看） |
| `Esc` | 关闭菜单 |
| 拖文件到窗口 | 载入 |

---

## 3. 目录结构

```
web-render/
├─ index.html              页面骨架 + 样式 + 启动引导（importmap → src/main.js）
├─ serve.bat / serve.ps1   零依赖本地服务器（Windows 自带 PowerShell）
├─ serve.sh                macOS / Linux 用
├─ lib/                    第三方 vendored（three 0.169、lil-gui 0.19、OrbitControls…），勿改
├─ src/
│  ├─ main.js              启动装配：初始化顺序 + URL 钩子 + window.__viewer
│  ├─ app/                 状态·数据·业务动作（不知道 UI 的存在）
│  │  ├─ version.js        ★ 版本号与发行元信息（唯一来源；改版本只动这里 + CHANGELOG + README）
│  │  ├─ state.js          全局状态 + 元素表/材质预设/色标等常量
│  │  ├─ session.js        ★ 子窗口容器（panes / active）+ 分屏布局计算 rectsOf()
│  │  ├─ store.js          活动子窗口的已载入文件与等值面（cubes / isos，访问器）
│  │  ├─ bus.js            事件总线（数据变化 → 界面刷新）
│  │  ├─ hooks.js          UI 刷新钩子（app → ui 的单向通知，避免循环依赖）
│  │  ├─ status.js         状态栏 / 错误层 / 等候遮罩
│  │  ├─ actions.js        载入、智能建面、删除、清空、批量重建
│  │  ├─ export_png.js     PNG 出图（含透明背景）
│  │  ├─ menu.js           右键菜单
│  │  └─ bindings.js       文件输入 / 拖放 / 快捷键
│  ├─ io/                  文件读写
│  │  ├─ cube_reader.js    cube / CHGCAR / POSCAR / 分子格式解析（含 FORMATS 注册表）
│  │  ├─ mol_reader.js     纯分子格式解析（xyz / pdb / mol2 / mdl / crd / cif）
│  │  ├─ symmetry.js       CIF 对称操作解析与展开（分数坐标 ↔ 笛卡尔，零依赖）
│  │  ├─ periodic_table.js ★ 元素周期表（118 种元素的名称/质量/半径/价电子/电负性/颜色/成键判据）
│  │  ├─ elements.js       元素字段容错解析（PDB / MOL2 / CIF / VASP 的各种写法 → Z）
│  │  ├─ format_registry.js ★ 输入格式统一入口（registerFormat）
│  │  ├─ writers.js        ★ 导出格式注册表（registerWriter，内置 XYZ）
│  │  ├─ image_codec.js    ★ 图片编码器（BMP / TIFF，零依赖手写）
│  │  └─ save_blob.js      另存为 / 下载回退
│  ├─ geom/                纯算法（不碰 DOM，不碰业务状态）
│  │  ├─ marching_cubes.js MC 三角化
│  │  ├─ iso_builder.js    MC → 几何 + 顶点色（周期补边 + 分数坐标裁剪）
│  │  ├─ cell.js           晶胞向量、周期平移、镜像数规划
│  │  ├─ bonds.js          成键判定（距离判据）
│  │  └─ linalg.js         3×3 求逆 / 轴矩阵
│  ├─ view/                three.js 场景
│  │  ├─ scene.js          渲染器、场景、背景 quad、逐子窗口渲染、渲染循环
│  │  ├─ panes.js          ★ 子窗口：相机/控制器/group 的创建、激活、销毁、指针归属
│  │  ├─ gizmo.js          ★ 左下角坐标轴导航器（Blender 风格：拖动旋转 / 点击对齐 / 悬停高亮）
│  │  ├─ camera.js         取景 / 视角预设 / 投影切换（逐子窗口更新视锥）
│  │  ├─ environment.js    背景、灯光、环境反射
│  │  ├─ molecule.js       分子构建（模式/材质/周期镜像）
│  │  ├─ isosurface.js     等值面（几何、材质、镜像、重着色）
│  │  ├─ cell_box.js       晶胞盒子
│  │  ├─ primitives.js     共享几何（球/圆柱）
│  │  └─ color.js          sRGB ↔ THREE.Color
│  ├─ ui/                  lil-gui 面板
│  │  ├─ gui.js            主面板装配 + 各 refresh*UI
│  │  ├─ tabs.js           ★ 顶部子窗口标签栏（✖ 关闭）+ 分屏下拉 + 联动开关
│  │  └─ widgets.js        「−／＋」微调按钮、周期镜像行
│  ├─ features/index.js    ★ 功能面板注册表（第二阶段功能挂这里）
│  ├─ compute/             ★ 计算输入生成 / 输出解析注册表（含 Gaussian 参考实现）
│  └─ chat/index.js        ★ 对话适配层 + 场景摘要
├─ tools/
│  ├─ regress.mjs          端到端冒烟回归（无头 Edge + CDP，48 项）
│  ├─ selftest.mjs         解析器自检（Node，153 项）
│  ├─ tif_test.mjs         TIFF 产物校验（tiffinfo + 像素回读）
│  ├─ gui_layout_test.html 微调按钮布局回归
│  └─ periodic_test.html   周期镜像行控件回归
├─ docs/
│  ├─ ARCHITECTURE.md      分层、数据模型、关键算法约定（改代码前必读）
│  ├─ DEV_GUIDE.md         常见开发任务的操作步骤（加格式/加导出/加功能面板…）
│  └─ ROADMAP.md           版本规划：v1 查看器（本版）/ v2 编辑器 / v3 计算软件适配 / v4 agent
└─ CHANGELOG.md
```

---

## 4. 开发

**改代码**：直接改 `src/` 下对应模块，刷新页面即可（无构建）。改完 `lib/*.js` 或 `src/*` 后如果行为没变，
先确认不是缓存问题 —— `serve.ps1` 会返回 `Cache-Control: no-cache`，普通刷新即可拿到新模块。

**单元自检（纯 Node，不需要浏览器，几秒钟）**

```bash
node tools/selftest.mjs      # 153 项：元素表 / 成键判据 / 解析器 / 格式嗅探 / TIFF 编码器
node tools/tif_test.mjs      # TIFF 产物校验（tiffinfo 解析 + 像素回读）
```

无头回归当前为 **48 项**（`tools/regress.mjs`）。

**端到端回归（无头浏览器）**

```bash
# 1) 起服务器
serve.bat                     # 或 python -m http.server 8000 --bind 127.0.0.1

# 2) 起无头浏览器（另开一个终端）
msedge --headless=new --no-proxy-server --disable-sync --disable-extensions \
       --disable-gpu --enable-unsafe-swiftshader \
       --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank

# 3) 跑回归（会自己生成 40³ 测试 cube）
node tools/regress.mjs --base http://127.0.0.1:8000
```

**调试钩子**（控制台可用，无副作用）
```js
__viewer.version               // "v1.10.0"（唯一来源：src/app/version.js）
__viewer.appInfo               // { name, version, versionString, line, tagline, releaseDate, isRelease }
__viewer.state                 // 全部可调参数
__viewer.store                 // cubes / isos
__viewer.S.renderer / .camera  // three 对象
__viewer.buildMolecule()       // 重建分子
__viewer.exportPNG(b => ...)   // 出图并拿到 blob
__viewer.buildContextSummary() // 当前场景摘要（给 chat 用）
__viewer.elements              // 元素周期表：elOf / describe / colorOf / shouldBond / formulaWeight / validateTable
```

元素相关的随手查询：

```js
__viewer.elements.describe(11)        // "Na 钠 (Z=11, 22.99 u, rcov 1.66 Å, vdW 2.27 Å, 价电子 1 [3s1], …)"
__viewer.elements.colorHexOf(6,'cpk') // "#909090"
__viewer.elements.hillFormula(__viewer.store.cubes[0].atoms)
__viewer.elements.validateTable()      // { ok:true, count:118, errors:[] }
```
URL 参数：`?load=/a.cube,/b.cube`（预载）、`?diag=1`（GUI 项自查写入 title）、`?shot=png`（出图冒烟）、`?proj=persp`、`?bgMode=gradient`。

---

## 5. 文档

- **[overview/index.html](overview/index.html) —— 可视化总览白皮书**（自包含、离线可直接双击打开）：
  当前功能全景、技术路线与架构图、8 项关键技术详解，以及 **v2 编辑器 / v3 计算软件适配器 / v4 对话式 agent**
  各自「增加的功能 · 技术路线 · 关键技术 · 主要挑战」规划。想快速了解全貌从这里开始。
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) —— 分层与依赖方向、数据结构、渲染管线、**关键算法约定**（cube 单位、索引顺序、周期补边与裁剪、按数据着色的周期回绕、透明出图、lil-gui 坑）
- [docs/DEV_GUIDE.md](docs/DEV_GUIDE.md) —— 加输入格式 / 加导出格式 / 加功能面板 / 加计算输入生成器 / 加输出解析器 / 接 chat 的逐步说明
- [docs/ROADMAP.md](docs/ROADMAP.md) —— 版本规划：**v1 查看与渲染器（已完成）→ v2 编辑器 → v3 计算化学/材料软件适配器 → v4 对话式 agent**
- [CHANGELOG.md](CHANGELOG.md)

---

## 6. 致谢与许可

- [three.js](https://threejs.org/)（MIT）· [lil-gui](https://lil-gui.georgealways.com/)（MIT）
- marching cubes 端口基于 Paul Bourke 的经典实现（JS port by Mikola Lysenko）
- 配色与成像风格参考 VMD 与 Zhou et al., *PNAS* 2024（钠电电解液溶剂化结构）
