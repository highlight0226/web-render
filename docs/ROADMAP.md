# 版本路线图

> 📊 想要**带图的总览**（当前功能全景 / 技术路线与架构图 / 关键技术详解 / 各版本规划），
> 请看 **[`overview/index.html`](../overview/index.html)**（自包含静态页，双击即可打开）。
> 本文件是那一版的**文字展开版**（落点与验收更细）。

**当前工作版本：`v1.22.21`（2026-11-26）** —— 版本号唯一来源 `src/app/version.js`。

本项目的演进按**四个大版本**划分，每一版都在前一版之上增加一类能力，而不是零散堆功能：

| 版本 | 定位 | 一句话 | 状态 |
|---|---|---|---|
| **v1** | **分子 / 晶体查看与渲染器** | 载入结构/体数据 → 交互查看 → 出高清图 | ✅ **已发行（v1.19.0）** |
| **v2** | **编辑器** | 在浏览器里改结构：增删原子、改元素/坐标/键、撤销重做 | 计划中 |
| **v3** | **计算化学 / 计算材料软件适配器** | 生成 Gaussian/ORCA/VASP/CP2K 输入 + 解析其输出 + 更多导出格式 | 计划中（部分已留接口） |
| **v4** | **对话式 agent** | 用自然语言问体系、下指令（工具调用） | 计划中（接口已留） |

划分理由：v1 只**读和画**，数据模型是「cube 记录 + atoms 数组」，稳定且已充分验证；
v2 要把 `atoms` 换成「可编辑结构」，是**数据模型的破坏性升级**，必须单独一个大版本；
v3 是「与外部程序对话」的 I/O 层，依赖 v1/v2 的稳定结构；v4 需要前三者都有白名单动作可调用。
所以顺序不能颠倒 —— 这也解释了为什么 v1 先做成「只出不进」的查看器。

> 已预留的扩展点（v2/v3/v4 直接挂上来即可，不用改核心）：
> `io/format_registry.js`、`io/writers.js`、`features/index.js`、`compute/inputs.js`、
> `compute/outputs.js`、`chat/index.js`。全部同时挂到 `window.__viewer`。


**k-path 文献依据（优先级从方法到实现）**：
1. Y. Hinuma, G. Pizzi, Y. Kumagai, F. Oba, I. Tanaka, *Band structure diagram paths based on crystallography*,
   Comput. Mater. Sci. **128** (2017) 140–184. DOI [10.1016/j.commatsci.2016.10.015](https://doi.org/10.1016/j.commatsci.2016.10.015)，
   arXiv [1602.06402](https://arxiv.org/abs/1602.06402)。**HPKOT** 即这五位作者姓氏首字母；
   SeeK-path 直接实现这篇论文：Table 3 给常规胞→原胞变换，Tables 69–92 给高分点坐标，并给出建议路径。
2. W. Setyawan, S. Curtarolo, *High-throughput electronic band structure calculations: Challenges and tools*,
   Comput. Mater. Sci. **49**(2) (2010) 299–312. DOI [10.1016/j.commatsci.2010.05.010](https://doi.org/10.1016/j.commatsci.2010.05.010)，
   arXiv [1004.2974](https://arxiv.org/abs/1004.2974)。AFLOW/Setyawan 约定；本项目早期 cP/cF/cI/tP/oP/hP 表源于此，v1.18 已统一改为 HPKOT。
3. A. Togo, I. Tanaka, *Spglib: a software library for crystal symmetry search*,
   Sci. Technol. Adv. Mater. Methods **4**(1) (2024) 2384822. DOI [10.1080/27660400.2024.2384822](https://doi.org/10.1080/27660400.2024.2384822)。
   SeeK-path 用 spglib 做对称性/Bravais 判定；本项目用兼容的 `@spglib/moyo-wasm` 判定。

---

## v1 —— 分子 / 晶体查看与渲染器（✅ 已完成，v1.19.0）

**目标**：把 DFT / 分子动力学的结构与体数据，在浏览器里**看明白并出成论文级图片**，全程离线、零安装。

### 已具备
- **读入**：cube（Gaussian / Multiwfn / cubegen）、CHGCAR / LOCPOT / PARCHG、POSCAR / CONTCAR、
  xyz、pdb、mol2、mol(V2000/V3000)、cif、crd、Materials Studio xsd/xtd；背景图 png/jpg/webp/bmp/gif。全部按官方定义解析，CIF 会展开空间群对称操作。
- **渲染**：分子四种模式（球棍 / CPK / 棍式 / 线式）+ 5 种质感；marching cubes 实时等值面（MO 双相位、ESP 着色）；
  周期镜像与晶胞盒子（按完整晶胞向量）；118 元素两套配色；色标与值域；正交/透视双相机；
  **Z 轴朝上**（晶体学惯例）；Blender 风格可拖动坐标轴导航器。
- **多视口**：页面内「子窗口」（不是浏览器弹窗，不被拦截）+ 标签栏 + 单窗/横屏/竖屏/网格分屏 + 联动开关。
- **晶胞与晶体学**：晶胞参数两种形式实时联动（可手动开晶胞）、基于 `moyo-wasm` 的结构对称性判定（空间群→晶系/Bravais）、
  显式摆正到标准取向（同步重投影原子）、**第一布里渊区示意绘制**、**能带 k-path 规划与导出**、
  **周期性三模式折叠**（不折叠 / 逐原子（跨周期键在晶胞壁截断）/ 按成键分子整体折叠，可无损恢复；
  对齐 MS 直出图），折入口在「周期性显示」分组内；对凡自带晶胞的格式一律可用。
- **键级来源**：三档开关按子窗口存 —— 全单键 / 多键级（基于文件）/ 多键级（基于距离）。
  「基于文件」= MDL·MOL2·CIF 键级 + PDB 重复 CONECT 非标准约定的被动兼容；有连接无键级时
  （标准 PDB、MS xsd·xtd）**沿用文件连接、只按距离判键级**；**完全无键信息时（xyz/cube/crd）全单键、不推断**。
  「基于距离」= GaussView 式共价半径分档 + 价态约束（恒开）+ **5/6/7 元芳香环识别** + **最大匹配 Kekulé**
  （二部图 Kuhn 增广路），含单键。
  芳香环判定三道判据：距离（≤ 共价半径和）+ 近平面（<0.25 Å）+ **配位数/价态**（sp3 碳不可能参与 π）。
  显示开关只剩一个：**芳香键(一实一虚) ⇄ Kekulé**。
  验证覆盖苯/萘/蒽/并四苯/联苯/吡啶/吡咯/䓬鎓/环己烷（对照），环数用 E−V+C。
  多股键每股收细（双 0.78× / 三 0.62×），双键并列方向落在分子局部平面内（不再沿 z 上下叠）。
  价态只用于键级裁剪、不用于连接判定（自由基/超价会提示而非漏键）。
  调研结论：GaussView / OpenBabel / OEChem / xyz2mol·RDKit 判键级时全部受价态约束。详见 `geom/bond_order.js` 文件头。
- **大体系**：按元素 `InstancedMesh`（3.6 万 draw call → 21）、原子数 > 1500 自动 LOD
  （975 万 → 175 万三角形）、MS 大文档单次标签扫描、`detectBonds` 空间哈希；
  真实 `System_27.xtd`（6.3 MB / 12693 原子）完整载入约 3 s、重建 42 ms。
- **出图**：800–4000 px、PNG / JPEG / BMP / TIFF（后两者为零依赖手写编码器）、透明背景；
  分屏时「当前 / 逐个 / 拼成一张（保持窗口宽高比）」三选一；
  另有结构 XYZ、VASP `KPOINTS`（Line-mode）、k 点清单与 JSON（含 BZ 网格）。
- **扩展点**：输入格式、导出格式、功能面板、计算输入生成、输出解析、chat 适配，六类注册表均已就位。

### 已明确的「不做」（留到后面版本）
- 不改结构（v2）；不生成/解析计算软件文件（v3，仅 Gaussian 参考实现）；不对话（v4）。

### 晶体学扩展（分阶段，依赖链 A1 → B → C → D → A2）

| 阶段 | 内容 | 状态 |
|---|---|---|
| **A1** | Materials Studio `.xsd`（周期 / 非周期两套路径）、`.xtd` 索引读取 | ✅ 已实现（v1.12.0） |
| **B** | moyo/spglib 结构对称性判定（空间群 + 晶系/格系/Bravais + Wyckoff）+ 文件声明交叉校验 + **参数编辑永不整体旋转** + 显式摆正到标准取向（同步重投影原子） | ✅ 已实现（2026-11-19，取代早期几何吸附方案） |
| **C** | 第一布里渊区（倒格子 + Wigner-Seitz 半空间裁剪）示意绘制 | ✅ 已实现（v1.13.0） |
| **D** | 能带 k-path 规划（HPKOT 3D + 2D Bravais + VASP KPOINTS 等导出） | ✅ 已实现（v1.19.0 增加 2D 检测/切换） |
| **A2** | `.xtd` + `.trj` 私有二进制轨迹、多文件配对载入 | ❌ **不做**（用户 2026-11-18 决定；`.xtd` 仍只读结构并提示逐帧坐标不可用） |

**为什么是这个顺序**：Setyawan & Curtarolo 2010（*Comp. Mater. Sci.* 49, 299）与
Hinuma et al. 2017（*Comp. Mater. Sci.* 128, 140，SeeK-path 依据）的标准 k-path
**要求输入晶胞已标准化**；Hinuma et al. 2017（SeeK-path）会主动旋转晶胞并返回标准化原胞。
所以「晶胞标准化」必须是**显式、可控、只发生一次**的动作，绝不能混在参数编辑里隐式做 ——
因此 B 阶段最终落地为：moyo 判定只给分类信息、不改结构；「摆正」仍是用户显式、同步旋转原子的一次性动作。

**C/D 实际落点**：
- `geom/brillouin.js` 倒格矢 + 半空间裁剪（体积守恒 `V(BZ)=(2π)³/V(cell)` 作不变量），
  `view/reciprocal_view.js` 画 per-pane 的面/棱/Γ/高分点/路径线段。倒空间 2π/Å 与实空间 Å
  量纲不同 → 场景里是**示意缩放**，形状准确、绝对尺寸只是排版；真实 k 值以导出为准。
- `geom/kpath.js` 改为 SeeK-path 数据驱动：`hpkot_data.js` 收录 29 个扩展变体，
  `hpkot.js` 按 SeeK-path `get_path()` 规则选变体，**完整覆盖 14 种 Bravais**；
  F/I/C/R 常规胞按 Table 3 转原胞，VASP 导出再反算回当前胞的倒格矢基。
  只有用户显式选「几何推荐」或晶胞无法判定时才用 Γ→各 BZ 面心，并明确标为非标准。
- 新增 `hooks.refreshBZUI`（晶胞/来源/子窗口变化时统一重算重画）、`__viewer.bz` / `__viewer.kpath`，
  验证脚本 `tools/regress_bz_kpath.mjs`（61 项）+ selftest 全格型检查。

**仍需的能力边界**：点群 / 空间群不能只靠晶胞参数判定 —— 现在通过本地 `moyo-wasm` +
Module Worker 从原子坐标判定；文件空间群符号（MS `SpaceGroup@LongName` /
CIF `_space_group_name_H-M_alt`）仅作只读声明与交叉校验。k-path 选表优先使用判定出的晶系与 Bravais 类，几何判定只作降级。
**SeeK-path 的标准化流程**已移植进 `geom/hpkot.js` / `hpkot_data.js`，覆盖 14 种 Bravais 与 29 个扩展变体。
二维材料另有 `geom/dimension.js`（c 轴真空层检测）与 `geom/kpath2d.js`（5 种 2D Bravais）；
它提供的是 Bravais 级约定，不是 80 个 layer group 的完整路径标准。
三斜 aP 已移植 spglib `niggli.c`，并按 HPKOT 的 M2/M3 规则选 aP2/aP3；
磁性格子/非时间反演路径不在当前查看器范围。


---

## v2 —— 编辑器

**目标**：在浏览器里改结构 —— 增删原子、改元素、改坐标（拖拽或输入框）、增删键、改键级，支持撤销/重做。

**落点**
- 新增 `src/model/structure.js`：把「cube 记录 + atoms 数组」升级为可编辑结构
  `{ atoms:[{id,Z,xyz,label}], bonds:[{i,j,order}], cell, editable:true }`，带快照/撤销栈。
- `view/molecule.js` 改为从 `structure` 读，不再直接从 `cube.atoms` 算键；
  `geom/bonds.js` 的 `detectBonds()` 降级为「初始猜测」，之后以 `structure.bonds` 为准。
- `features/edit_molecule.js`：面板（选择 / 移动 / 加原子 / 删原子 / 改元素 / 撤销），
  `registerFeature({ id:'edit-molecule', order:300 })`。
- 拾取：`S.raycaster` + 球体 mesh 的 `userData.atomId`（`view/molecule.js` 建球时补上）。

**需要新增的接口**
- `structure.commit()` / `structure.undo()` / `structure.snapshot()`
- `bus` 新事件：`EV.STRUCTURE_DIRTY`（结构变了但未重建）、`EV.STRUCTURE_COMMIT`（已提交，需重建）

**风险**
- 周期性显示下编辑：镜像里的原子是复制品，编辑必须作用到「单元内原子的分数坐标」，否则一改就跳回。
  建议：编辑时自动关闭周期性显示，或只在单元格内允许拖拽。
- 结构一改，体数据网格就不再对应 → 面板需提示「结构已修改，体数据可能不再匹配」。
- 撤销栈不要存 `Float32Array` 全量快照（吃内存），只存 `atoms/bonds` 轻量副本。

**验收**：加/删一个原子后，等值面不受影响、盒子不变、导出 XYZ 原子数正确、撤销能回到原状。

---

## v3 —— 计算化学 / 计算材料软件适配器

**目标**：让查看器成为**计算流程的枢纽** —— 把当前结构变成各程序的输入，并把算完的输出读回来、送回画面。

### 3.1 生成输入文件
**落点**：`src/compute/inputs.js`（注册表 + 参考实现 `gaussian-gjf` 已就位），面板 `features/gen_input.js`（示例见 DEV_GUIDE 第 4 节）。
- 每个程序一个 `registerInputGenerator({ id, label, program, options, build })`。
- Gaussian：`.gjf`（已有）/ `.com` 别名；多步任务（opt→freq→td）用多段 route。
- ORCA：`! B3LYP def2-SVP Opt Freq` + `* xyz charge mult ... *`。
- VASP：`POSCAR` + `INCAR` + `KPOINTS` + `POTCAR`（POTCAR 只给占位说明，**不内置版权文件**）。
- CP2K：`&GLOBAL` / `&FORCE_EVAL` 段。
- 模板：`options` 里用 `type:'select'` 提供常用 route（opt+freq / 单点 / TD-DFT / 溶剂化 SMD）。
- 电荷与多重度：默认从文件名推断（`_anion` / `_radical`），面板可改。

### 3.2 解析输出文件
**落点**：`src/compute/outputs.js`（注册表 + 参考实现 `gaussian-log` 已就位），面板 `features/calc_results.js`。
- Gaussian：SCF 能量序列（已有）+ `Standard orientation` 逐段几何 + 频率/强度 + 热力学量。
  轨迹动画：把每步几何塞进 `structure`，时间轴逐帧 `buildMolecule()`（每帧只换位置，不重建材质）。
- VASP：`OUTCAR` 的 `free  energy   TOTEN` 序列 + `POSITION TOTAL-FORCE` 块。
- ORCA：`FINAL SINGLE POINT ENERGY` + `CARTESIAN COORDINATES (ANGSTROEM)`。
- 与 `registerFormat` 的分工：输出里含体数据（CHGCAR 之类）走格式注册表直接画；只提数值的走 `registerOutputParser`。

### 3.3 导出更多格式
**落点**：`src/io/writers.js`，每格式一个 `registerWriter`（已内置 `xyz` 作模板）。
- 结构：pdb / cif / poscar / mol2；体数据：cube（注意 Bohr/Å 与 `nat>0` 单位标记）。
- 等值面网格：**PLY / OBJ**（`view/isosurface.js` 的 `e.mesh.geometry` 已有 position/index，加 `toPLY(geometry)`；论文补图建议二进制）。
- 批量：`features/export_batch.js`，遍历 `store.isos` × 视角出一套 PNG。

**验收**：生成的 `.gjf` 丢给 Gaussian 能正常跑完第一步且坐标与画面一致（Å）；
导出的 POSCAR 能被 VASP/ASE 重新读入；解析出的优化步数与文件一致，末帧几何 RMSD ≈ 0；
PLY 在 MeshLab 里比例正确。

---

## v4 —— 对话式 agent

**目标**：用自然语言问当前体系、下指令 —— 「这个等值面值合适吗」「把 ESP 面透明度降到 0.2」「生成 opt+freq 输入」。

**落点**：`src/chat/index.js`（适配器接口 + `buildContextSummary()` 已就位），面板 `features/chat.js`。

**需要做的**
- 后端：一个转发代理（**Key 留在服务端**），支持流式（`onDelta`）。
- 前端：消息列表 + 输入框；发送前把 `buildContextSummary()` 作为 system 上下文。
- **工具调用（关键）**：给模型一份「可执行动作表」，让它输出结构化指令而不是直接改代码：
  ```js
  const TOOLS = {
    setParam: (path, value) => { /* state 白名单路径 */ },
    addIso: () => __viewer.addIso(),
    exportPNG: () => __viewer.exportPNG(),
    buildInput: (id, opt) => ...,
  };
  ```
  只暴露白名单动作，参数做范围校验（数值必须落在控件 min..max 内）。
- 安全：**不把体数据发给模型**；不在页面里存 Key。

**验收**：说「把 ESP 面不透明度改成 0.2」能真的改到 0.2 且界面同步；
说「生成 B3LYP/6-31G(d) 的 opt+freq 输入」能落盘正确的 `.gjf`。

---

## 打磨项（不占大版本，随手可做）

| 项 | 说明 | 倾向归入 |
|---|---|---|
| 会话保存/载入 | `state` + 每个 `iso` 参数（不含 mesh）+ 文件名序列化成 JSON，一键恢复 | v2 |
| 更多导出格式 / 批量出图 | 见 v3.3 | v3 |
| 视觉提升 | SSAO / 描边（论文风格）、色标色条随图导出、等值面剖切（clipping plane） | v1 后续小版本 |
| 性能 | 等值面重建放 Web Worker（`iso_builder.js` 已是纯函数，好迁移）；体数据 `Uint8` 量化传 Worker | v1 后续小版本 |
| 移动端 | 触摸手势、面板折叠（当前 GUI 宽 320 在手机上偏宽） | v1 后续小版本 |
| 多方案对比 | 两个 `root` 各组偏移，或分屏两个 `WebGLRenderer`（共享材质要 clone） | v2 |
