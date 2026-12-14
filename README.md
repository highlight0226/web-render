# 分子 / 晶体 Web 查看器

浏览器里的分子与晶体可视化工具：**载入结构/体数据 → 交互查看 → 出高清图**，并且可以完全离线运行。

面向钠电电解液溶剂化团簇这类体系的 DFT 后处理：读 Gaussian/Multiwfn 的 cube、VASP 的 CHGCAR/LOCPOT 与常见分子结构文件，
在浏览器内跑 marching cubes 实时出等值面（MO 相位面、ESP 电子密度面），支持周期性镜像、晶胞盒子、材质预设与透明背景出图。

![技术栈](https://img.shields.io/badge/three.js-0.169-blue) ![WebGL2](https://img.shields.io/badge/WebGL2-required-green) ![no build](https://img.shields.io/badge/build-none-lightgrey) ![离线](https://img.shields.io/badge/offline-ready-brightgreen)

> **当前版本 `v1.23.2`（2026-12-14）** —— 倒空间小窗按子窗口（内容 + 机位各自独立）+ 跨胞键截断修复：
> 分层显示逐层独立模式/球大小/棍粗细/可见性；棍式下没有元素球，球只由键端封口产生，
> 多键在棍式下改为对称等粗多股（双键 0.40R / 三键 0.25R，股各有端帽），球棍式/线式画法不变。
> 前版：Gaussian 输入文件（`.gjf`/`.com`）读入 —— 笛卡尔 / Z-矩阵（变量、扫描、Alternate 双键角）/
> 混合坐标 / ONIOM 多层 / PBC 平移向量，依官网语法实现并用 g16 自带 1156 个输入验证
> （883 有坐标全部可读、273 无坐标正确拒绝）。
> 更前版：第十轮审查 + PDB serial hybrid-36、末尾 CONECT、downsample 晶胞守恒、push 重试边界。
> 前版：环境面板「灯光跟随视角」开关、原子材质塑料=原哑光 Lambert、等值面材质标签调整（半透明/塑料）。
> 更早：2D crect 与 3D Niggli/hR 的 k-path 基准修复、倒空间浮动子窗口、HPKOT 全 14 Bravais。
> 更早：2D 真空层检测与二维/三维 k-path 切换、HPKOT 全 14 Bravais 标准 k-path、原胞小盒、多帧动画。
> 前几版：VESTA 式对称性分级显示、晶系/点群/空间群手动覆盖与锁定、「周期性与对称性」三面板重组、
> GROMACS `.gro` 坐标与 `.top/.itp` 拓扑键、右键菜单/手势抑制。
> 更早：周期性三模式折叠、大体系实例化渲染、第一布里渊区与 k-path、MS `.xsd`/`.xtd` 读取、
> 晶胞参数两形式联动、键型多样化、多帧轨迹。
> `.trj` 私有轨迹**已决定不做**；版本常量在 `src/app/version.js`（唯一来源），运行时可用 `__viewer.version` 查询。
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
> 大文件按行游标嗅探，不在识别阶段对全文 `split`；数百 MB 轨迹不会因格式试探产生巨额临时字符串。
| 体数据 | `CHGCAR` `LOCPOT` `PARCHG`（`.chgcar` `.locpot` `.vasp`…） | VASP 网格，自动识别缩放与单位 |
| 结构 | `POSCAR` `CONTCAR`、`.xyz`、`.pdb` `CRYST1`、`.mol2`、`.mol`(V2000/V3000)、`.cif`、`.crd`、GROMACS `.gro`、Gaussian 输入 `.gjf`/`.com`、Materials Studio `.xsd`/`.xtd` | 只有原子坐标 → 可看结构、不能抽等值面 |
| 背景 | `.png` `.jpg` `.webp` `.bmp` `.gif` | 拖进来即当背景图 |

> Gaussian 输入 `.gjf`/`.com` 支持**笛卡尔坐标**与 **Z-矩阵**（内坐标自动转笛卡尔）。变量段按官网规则识别：
> `Variables:` / `Constants:` **显式标签**（不要求前置空行），或无标签时在坐标后的空行区；赋值支持
> `name=value` / `name value`、逗号分隔与 D 指数；扫描变量 `R1 1.41 3 0.05`（初值/步数/步长）**只取初值**写入结构。
> 元素标签可带编号（C1）或括号参数（Cl(Iso=1.0e20)），引用可用标签或行号；逗号与空白等价。
> > ONIOM 多层坐标（H/M/L 层标记、link atom、bonded-to、scale factors）与多层电荷/自旋完整读入；
> PBC 平移向量 `TV` 按官网识别为**晶胞向量（不是原子）**，1/2/3 行对应 1D/2D/3D 周期，`units=bohr` 自动转 Å；
> 扫描变量的步数/步长等配套信息也完整存储（不显示，结构只用初值）。
> 「分层显示」开关模仿 GaussView：仅对含 ONIOM 层标记的文件出现且默认开启；可逐层设置显示模式/球大小/棍粗细/是否显示，层选项按文件实际存在的层生成。
> 显示模式外观：球棍式 1.0× / 棍式 1.7× 粗棍 / 线式 0.4× 细棍（均为圆柱），空间填充即 CPK；
> 所有模式都画球：球棍式/CPK 按元素半径，**棍式/线式球半径锁定为该模式键半径**（与键相切、与元素无关），
> 此时「球大小」控件自动禁用。实测棍式/线式三角形数 1440→16160（与球棍式相同），draw call 3→6；大体系 LOD 低模球（96 三角形/个），开销可控。
> 不做量化计算、不导出 `.gjf`（导出继续用 xyz/mol2/pdb）。实测 g16 自带 1156 个 `.com`：883 个有真实坐标的**全部**可读（100%）、273 个无坐标（ModelA 265 + Restart 6 + Check/AllCheck 2）正确拒绝；
使用 `node tools/regress_g16_com.mjs` 做全量交叉校验（原子数/坐标值/键长），格式规范见 `docs/GAUSSIAN_INPUT.md`。
> GROMACS `.gro` 支持固定列宽原子行、nm→Å、3/9 值盒向量；`.top/.itp` 可解析拓扑键并与同原子数的 `.gro` 配对载入。多帧 `.gro` 目前只读第 0 帧。验证夹具可由回归脚本现场合成。

识别策略：**扩展名优先 + 内容嗅探兜底**；大网格（任一维 > 160）自动块平均降采样，保证浏览器流畅。

**所有格式都按官方定义解析**（v1.5.0 起）：POSCAR 的三种缩放因子写法 / `Selective dynamics` /
笛卡尔坐标也乘 s、MDL V3000、CHARMM CRD 的多行 `*` 标题与 `EXT`、CIF 的「loop 体换行无意义」、
cube 的负格点数表示 Å、PDB 的 altLoc 过滤…… 逐条写在 `src/io/` 对应函数的头部注释里。
- **CIF 会应用空间群对称操作**把不对称单元展开成完整晶胞（特殊位置自动去重）；
  展开后 `_geom_bond` 的下标不再对应，自动回退到距离判据（避免把键映射到错误的同元素原子）；
  状态栏会写明「按 N 个对称操作从 M 个原子展开」，看到原子数变多不是读错了。
- 文件本身不规范时（例如 Multiwfn 导出的转置写法 POSCAR），会**兜底修正并在状态栏给出警告**，
  绝不静默改写你的几何。

### 看什么
- 分子：球棍 / 空间填充(CPK) / 棍式 / 线式；**原子质感**下拉初始只有
    **塑料**（默认；原「哑光」改为塑料：MeshLambertMaterial 纯漫反射、无高光、无自发光，粉质平实，
    适合大体系与论文图）/ **金属** / **玻璃**（晶莹真透射：transmission=1、roughness=0、IOR 1.7、厚度 2、
    清漆粗糙度 0、环境反射 1.6×）/ **陶土**（Lambert + flatShading + 低模球/键，平面切面的陶坯感）
    / **荧光**（按元素颜色自发光，emissiveIntensity 0.85；**没有 bloom 后期，所以是自亮、不带外部光晕**）
    / **自定义**。
    点「自定义」在其下方展开面板（参考方案=塑料/金属/玻璃/陶土/荧光、名称、10 个材质参数滑块（含自发光）、
    「重置（按参考方案）」与「保存」）：拖滑块只预览、改参考方案自动重置草稿，
    **点「保存」才把新材质插入原子质感下拉**（默认名 自定义1/2/3，保存前可改）；
    已保存自定义材质的选项条**右端有 ✕**，点它删除该材质（同步清掉所有子窗口/分子的引用）。
    玻璃需要非纯色背景才衬得出折射 —— 默认背景是浅蓝灰径向渐变（`#e9eef6 → #c3d0e0`）。
- 晶胞盒子 12 条棱是无光照的示意线（MeshBasicMaterial、不写深度），不会被原子反射、遮挡或投下阴影。
- **载入另一个分子 → 页面里多一个「子窗口」**（同一个页面的多视口，不是浏览器新窗口，不会被弹窗策略拦）。
  顶栏的**「＋ 添加文件 ▾」**按钮后面立刻出现**标签**，一个标签 = 一个子窗口，标签上的 **✖** 关闭它
  （该子窗口载入的文件、等值面一并删掉）。默认只显示当前选中的那个；顶栏的**分屏下拉**
  （单窗 / 横屏 / 竖屏 / 网格）可以把多个子窗口同时铺开，正在操作的那块有蓝色边框。
  - 同一个文件再载一次也是**新**子窗口 —— 想并排对比就再载一次
  - 顶栏一个按钮下拉三项，三项都支持**一次选多个文件**：
    - **载入文件**：每个文件各开一个子窗口（= 多次「载入」），原有行为不变；
    - **导入为新帧**：原子作为新帧**插到当前帧的下一帧**（不新增子窗口、不改晶胞与等值面，
      多帧文件会接入全部帧），导入后停在第一个新帧；
    - **插入到当前分子**：作为独立结构并入当前子窗口，新旧结构**同时显示**但设置各自独立；
      用「分子来源」下拉选中某一个后再改显示 / 周期 / 多帧 / 晶胞盒，不影响其它分子。
  - 想往**当前子窗口**里加体数据源（给已有密度面补 `*_totesp.cube` 做 ESP 着色、补 MO 的 cube），
    用面板 `＋ 导入分子…`（新增格点数据）或右键「＋ 插入到当前分子…」。
  - **联动**：点亮标签栏的**「联动」勾选按钮**（或右键菜单项）后，转动/平移/缩放（含拖左下角坐标轴）
    **所有子窗口一起动**。各子窗口按自己的取景半径等比跟随，大小不同的分子不会互相「带偏」。
    （联动只走这个显式开关，不再绑定快捷键，避免与未来功能按键冲突。）
  - 分屏后每块都按自己的宽高比**等比取景**（窄格子会自动缩小视锥），画面不会被拉伸
- **顶栏三个入口**：`＋ 添加文件 ▾`（载入 / 导入为新帧 / 插入）、`导出 ▾`（结构文件，格式随当前结构变化）、
  `输出 ▾`（渲染图片 / WebM / GIF / PNG 帧序列，参数在弹窗里设）。右侧面板不再有「出图 Export」文件夹。
- **出图**：`输出 ▾ → 渲染图片`，弹窗里选分辨率 / 图片格式 / 是否透明背景 / 出图范围；
  单窗口模式只能出当前子窗口，分屏模式可三选一 —— 当前子窗口 / 逐个子窗口渲染导出 / 拼成一张图。
- **结构导出（7 种格式）**：右键菜单「结构 → …」把**正在显示的分子**（当前子窗口 + **当前帧**）写成文件，
  与「支持加载」的格式对应：`XYZ` / `VASP POSCAR` / `CIF` / `PDB` / `Tripos MOL2` / `GROMACS GRO` / `CHARMM CRD`。
  - 走 `src/io/writers.js` 的注册表：新增格式只需 `registerWriter(...)`，菜单自动多一项，不用改 GUI；
    每种格式都有「写出去 → 用自己的读取器读回 → 比对原子/元素/坐标/晶胞/键」的 round-trip 回归。
  - 有晶胞的（POSCAR/CIF/GRO）保留晶胞（GRO 写正交 3 值或三斜 9 值盒）；**无晶胞时 POSCAR/CIF 自动不出现在菜单**。
  - PDB 写严格固定列 + `CONECT`（多键按重复行，读取器能还原键级）；MOL2 写键与键级（芳香记 `ar`）；
    CIF 用 `P 1` + 分数坐标（不做对称展开）；POSCAR 用 `Direct`（奇异晶胞自动回退 `Cartesian`）。
- **多帧动画导出**：顶栏 `输出 ▾ → 录制 WebM / 导出 GIF / 导出 PNG 帧序列`，参数在弹窗里设
  （帧率、尺寸、抽帧步长，上限 600 帧）。WebM 浏览器原生、GIF 内置 256 色编码、
  PNG 序列打成 ZIP 可交给 ffmpeg。
  MP4 推荐从 ZIP 合成：`ffmpeg -framerate 12 -i frame_%04d.png -c:v libx264 -pix_fmt yuv420p anim.mp4`。
- 元素表：**118 种元素**（H–Og），每种带符号/序数/相对原子质量/范德华半径/共价半径/价电子数与构型/电负性/族周期区/分类
- 原子配色：两套可选 —— **VMD Name**（碳=青，默认，历史出图不变）与 **CPK / Jmol**（碳=灰，与 PyMOL/Chimera 一致）
- 成键：默认 `0.35 Å < d < 1.15 × (共价半径和)` 且排除碱/碱土金属（Na⁺…O 不画成棍）；面板可调「成键比例」。
  周期镜像范围每个轴的下限必须 ≤0、上限必须 ≥0（区间始终包含本胞）。
  周期镜像用 **ghost-shell**：只在单元 + 边界邻胞上检测一次跨胞键，再按平移量映射到全部镜像，
  不再对 3×3×3 的每份副本各跑一遍成键检测。
  单胞显示（未开多重周期镜像）但手动指定了晶胞时，也会检测最小镜像跨胞键：
  已折叠坐标画到晶胞壁截断，未折叠的 AIMD 坐标把键端平移到同一胞并补 ghost 原子。
  H–H 判据有 0.85 Å 下限，避免把真实 H₂（0.74–0.80 Å）漏掉。
- **成键方式**：`分子 Molecule → 成键方式`，决定**连接与键级从哪来**，共四档
  （v1.21.17 起不再提供「键型」全局强制覆盖：键型一律按文件/距离判据来）：
  - `全单键`：所有键画成单实线。
  - `基于文件`（默认）：键级来自 MDL mol·sdf / MOL2 / CIF，以及 PDB `CONECT` 的**非标准重复写法**（Jmol 兼容）。
    文件只给连接不给键级时（标准 PDB、MS xsd·xtd）**沿用文件连接、只按距离判键级** —— 不重推连接，
    否则 1.06·S 的窄阈值会丢掉长键/配位键；**文件完全没有键信息时（xyz / cube / crd）则全按单键显示、不做推断**
    —— 这一档的语义是「文件说什么就画什么」，想看推断请切下一档。
    ⚠ PDB 官方 `CONECT` 只有连接、**不含键级**，且规范要求双向冗余；GaussView 导出 PDB 会丢键级 ——
    想按原键级看请用 `.mol`/`.sdf`/`.mol2`。
  - `基于距离（静态）`：忽略文件信息，按 **GaussView / Jmol** 的思路重判连接与键级（含单键）：
    共价半径和 `S` 分档 `1.06·S` 单键（PDB `1.166·S`）/ `0.94·S` 共振 / `0.90·S` 双 / `0.81·S` 三，
    仅 C/N/O/Si/P/S 参与多重键，再做**价态裁剪**与 **Kekulé 化**（苯环呈现 3 单 + 3 双），
    并识别 **5/6 元芳香环**（整环画成**一实一虚**）。**选中该档时算一次并保存键表**，
    多帧播放走增量更新、不逐帧重算；判据出处见 `src/geom/bond_order.js` 文件头与 CHANGELOG v1.14.0。
  - `基于距离（动态）`：与静态档用同一套距离判据，但**每一帧都重新判断连接与键级**；
    适合构型变化导致成键改变的过程，播放时回退到全量重建。
  - 多股键每股收细（双股 `0.78×`、三股 `0.62×`），两股并排不糊成一根粗棒；
    股间距由「多键间距(×棍粗)」调，**默认 2.8**（棍半径 0.13 时两股中心距 0.364 Å，正面能明显分开）。
  - 「芳香键(一实一虚)」开关：开 = **环的实线轮廓 + 环内一圈虚线**（实线留在键轴上、虚线朝环心偏移，
    稠环共用边两侧各一条）；关 = **Kekulé 化**成交替单/双键
    （最大匹配，保证没有两根双键共用一个原子）。芳香环识别覆盖苯/萘/蒽/并四苯/联苯/吡啶/吡咯/䓬鎓（**5/6/7 元**），
    环数用 E−V+C 计算，稠环也按整环处理。芳香环判定是**三道判据**：距离（≤ 共价半径和）+ 近平面（<0.25 Å）
    + **配位数/价态**（sp³ 碳 4 根 σ 键不可能参与 π 体系）—— 所以被力场拉长到 1.47 Å 的苯环仍能认出来，
    而环己烯/醚环不会被误判。
  - **价态约束恒开**（不是显示选项）：升级双/三键时受中性常见价态上限约束，避免「一个碳 6 价」这类不可能结构；
    超价的那根键降回单键并在状态栏计数。它**不约束连接**（连接纯距离，同 Jmol）。
    真实体系触发很少（`System_27.xtd` 11078 根键里只有个位数），因此不需要给用户一个开关。
    纯函数入口仍可 `applyBondOrderMode(..., {valenceCap:false})` 取纯距离结果。
    对照夹具：`atest/_tmp/bond_overvalence.xyz`（开 → 中心碳 4 价；关 → 6 价）。
  - **价态只用于键级裁剪，不用于连接判定**：连接纯看距离（同 Jmol），所以自由基/金属配位/超价不会漏键；
    键级升级受 `TYPICAL_VALENCE` 约束，自由基宁可少配也不越价。状态栏会提示「N 个原子价态不足 / 超价」。
  - ⚠ 距离推断是**可视化形式键级**，非 Wiberg/Mayer 键级；金属配位、超价、电荷转移体系会失真。
  - 双键/三键的并列方向由两端邻居算出**分子局部平面**，两股画在平面内（不再沿 z 上下叠）。
- **晶胞参数**：「边长 + 夹角」（6 行 `[−][输入][＋]`，**无滑块**）⇄「基矢 3×3」**矩阵**（列头 x/y/z、行标 `a1`/`a2`/`a3`）实时双向联动，改参数保持晶胞取向、不整体旋转；可给无晶胞文件手动启用晶胞，并随时 `↺ 恢复文件原值`。数值按 4 位小数截断显示，**输入完成按回车（或移开焦点）才生效**，`−/＋` 点击立即生效，`Esc` 撤销未提交的输入。
- 周期性显示：按**完整晶胞向量**复制原子（含跨边界成键），每轴独立设镜像数；晶胞盒子只画单元晶胞，三条棱按坐标轴三色标注
  - 载入**带晶胞**的结构（cube / CHGCAR / cif / pdb / POSCAR）会自动打开「显示盒子」，不用每次手动点；无晶胞的文件（xyz / mol2 / mol / crd）则自动隐藏该组控件
- **周期性折叠（v1.14.0）**：MS 的 `.xsd`/`.xtd` 常把分子摆在不同周期副本位置（分数坐标可到 ±4），
  直接画是一大片散开的超晶格。`晶胞与周期 Cell & Periodic → 折叠进盒子` 给三种口径：
  **不折叠**（文件原值）、**全部折叠进盒子**（逐原子取模；**跨周期的键在晶胞壁截断成两截，不再穿盒**）、
  **折叠但保持成键分子完整**（按键把原子并成分子、整组平移；边缘成键分子不折叠、可探出盒外 —— 与 MS 直出图一致）。
  ⚠ 只改**显示用坐标**，原始数据不动：`↺ 不折叠（恢复文件原值）` 随时无损恢复；切换会自动重新取景。
  📌 折叠在视图层、与格式无关：凡**自带晶胞**的格式（cif/pdb/POSCAR/cube/VASP/MS xsd·xtd…）都能用；
  无晶胞的 xyz/mol2/mol/crd 因没有盒子而不提供。
- **大体系性能（v1.14.0）**：球/棍按元素合并成 `InstancedMesh`（System_27.xtd 从约 3.6 万个 Mesh
  降到 8 个网格 / 21 次 draw call）；原子数 > 1500 自动启用低模几何 + Lambert 材质
  （三角形约 975 万 → 175 万），`大体系渲染` 下拉可强制「精细(论文图)」或「简化(流畅)」。
  这两项加速对**所有格式、所有体系**一律生效（与是否周期无关）。
- **多帧轨迹（懒解析）**：XYZ 拼接 / PDB MODEL 多帧，帧序数从 0 起；
  一行 `⏮ ◀ [▶ 播放] ▶ ⏭ | → ∞` 包含首帧/上一帧/播放/下一帧/末帧、
  **方向切换 `→`/`←`** 与 **循环 `∞` / 单次 `1×`**（单次到边界自动停），速度可调。
  帧数字框在输入过程中不生效（琥珀描边提示未提交），**按回车**才跳到指定帧，滑块与画面同步。
  大轨迹**只完整解析第 0 帧**，其余帧切换时按需解析（8 帧有界缓存）—— 例：历史上用 423 MB / 1001 帧的
  `System_27.xyz` 验证（本地历史夹具、不入库，可按需删除；回归改用 `System_27.xtd`），载入解析约 0.2–0.7 s
  （旧版一次性解析会被 200 万原子上限截到 157 帧），
  单帧切换约 10–50 ms。`sniffXYZ` 不再对全文 `split`，大文件嗅探近乎瞬时。
- **对称性（moyo/spglib 结构判定）**：载入时只读文件声明，读不到显示 `P 1 · 未判定`；
  「对称性」面板点「⚙ 判定空间群」后，在 Worker 里用本地 `moyo-wasm` 从晶胞 + 原子坐标判定，
  一次给出空间群、晶系、格系、晶族、Bravais、点群、对称操作数与 Wyckoff；可设 `symprec (Å)`。
  信息按 VESTA 层级显示：晶系 → 点阵类型 → 空间群名称/编号/设置 → 对称操作/Wyckoff。
  `Setting` 是空间群的标准设定编号（唯一轴/原点选择/胞选择），不是空间群编号。
  来源只标“基于文件”或“基于结构判定”，不在信息区显示 symprec。
  也可手动覆盖**晶系 / 点群 / 空间群**：三者互相推导；锁定后重新判定不覆盖手动分类，
  晶胞参数与格矢按选定晶系自动约束。解锁后手动分类保留，可点「恢复判定结果」清除。
- **非周期体系点群（v1.21.1）**：分子 / 团簇没有平移对称性（空间群不适用），
  「对称性」面板在无晶胞时提供「⚙ 判定分子点群」：`geom/point_group.js` 纯 JS 实现
  （枚举对称操作 → spglib 10 维 signature → 点群符号），双原子/线性分子给 C∞v / D∞h。
  结果与空间群判定互补、按分子保存；有晶胞时仍用 moyo-wasm 判定空间群。
  容差按原子数缩放、按 libmsym 思路用置换签名去重（避免大团簇假操作），
  并可「↺ 按点群对称化」把畸变结构投影到最近高对称构型。
  「显示对称元素」开关把 Cn 轴 / σ 镜面 / i 反演中心 / Sn 反轴画进场景（示意尺寸，按取景半径截断），
  并可**按对称元素分项开关**（每根轴/每个面一个开关，默认全显示）；信息区同时给出
  「对称操作数 / 操作构成」与「对称元素数 / 元素组成」，两者与开关逐项对应。
  「启用周期性」在面板顶层，不勾选时整个「晶胞与盒子」子面板收起。
  判名用判定树直接推导（不依赖 32 种晶体学表）：覆盖 libmsym 的全部 18 种点群类型 ——
  K/Kh 球对称、Ci/Cs、Cn/Cnv/Cnh/Dn/Dnh/Dnd/Sn 无限族、T/Td/Th/O/Oh/I/Ih 多面体群；
  非晶体学群如 C5/D5d/D7d/Ih（C60 → Ih，120 操作）均支持。n 默认上限 16（显式可到 24）。
  对称性面板还能显示**特征表**（22 张静态表 + 无限族 Cn/Cnv/Cnh/Dn/Dnh 按 n 程序生成，均经群阶/正交自检）并做**子群选择**
  （筛出子群操作，对称元素按子群重绘）。
- **面板布局**：顶部「周期性与对称性 Periodicity & Symmetry」统管三个同级子面板：
  **晶胞与盒子**、**对称性**、**倒空间 Brillouin / k-path**；倒空间不再嵌在对称性下面。
- **倒空间（v1.13.0）**：`倒空间 Brillouin / k-path` 面板可显示**第一布里渊区**（倒格子 Wigner–Seitz 原胞）、
  高对称点与 k-path 线段，缩放/偏移/透明度/配色都可调，按子窗口独立保存。
  ⚠ 倒空间是 2π/Å、实空间是 Å —— 场景里画的 BZ 已按归一半径 1 放进**独立的浮动小窗**，
  形状/夹角准确、绝对尺寸只是排版；真实 k 值以导出文件为准。显示开关不重置主画面视角。
  - **倒空间小窗（v1.21.0 / v1.23.2 起内容与机位都按子窗口）**：点「显示倒空间与k-path」后，BZ 画在**该子窗口**左上角的小窗里
    （约 1/3 宽，独立坐标轴 a*b*c*），鼠标在小窗内可旋转/平移/缩放，不影响主画面。
    分屏时**每个开了开关且确有 BZ 内容的窗口各画一份**（内容/几何按子窗口存，互不覆盖、互不借用）；
    只开开关但没有内容（空窗 / 无晶胞）不画，不留空白占位方块。新开窗口不继承这个开关。
    **各窗口的小窗机位也是自己的**：切窗回来视角原样保留（不重定位）、缩放/复位只动自己那块、
    两块窗口里拖小窗各转各的不联动；二维窗口的正俯视锁定只属于它自己，切到三维窗口不会被解开。
    二维 BZ 锁正俯视、左键绕中心转（转盘手势）、中键平移；三维自由旋转。点「⤢ 倒空间小窗复位视角」恢复机位。
  - **二维检测**：沿 c 轴找连续真空层；检测到层状结构后状态栏提示，并出现二维专用开关
    「按【2D / 3D】生成 BZ/k-path」（勾选=ASE 5 种 2D Bravais：HEX2D/SQR/RECT/CRECT/OBL，
    取消=HPKOT 三维）；三维结构不显示该开关、恒按三维。三维/二维都默认不显示倒空间。
    二维不是 layer-group 完整标准（见下）。
  - **标准 k-path 覆盖 HPKOT 全 14 种 Bravais**（`hpkot_data.js` 收录 SeeK-path 29 个扩展变体）；
    若手动选「几何推荐」则只作快速预览，不宣称与 SeeK-path 一致。
  - 全部变体按 SeeK-path/HPKOT 规则选点并用标准常规胞算原胞；「显示原胞（小盒）」可在真实晶胞内看原胞相对大小。
  - 文献依据：HPKOT = Hinuma–Pizzi–Kumagai–Oba–Tanaka 2017（*Comp. Mater. Sci.* 128, 140，
    [DOI](https://doi.org/10.1016/j.commatsci.2016.10.015) / [arXiv:1602.06402](https://arxiv.org/abs/1602.06402)），
    SeeK-path 即该文的实现；早期六格型表来自 Setyawan–Curtarolo 2010（*Comp. Mater. Sci.* 49, 299，
    [DOI](https://doi.org/10.1016/j.commatsci.2010.05.010)）。
  - 文件没写格心时按 P 格处理，面板会提醒；fcc/bcc 常规胞会自动转成原胞，导出的 VASP KPOINTS
    又把分数坐标反算回当前（POSCAR）晶胞的倒格矢基。
  - **高分点"越出 BZ"的含义（技术定论）**：若高分点落在画出的 BZ 外，先区分两种情况——
    ① 加一个**倒格矢**即可回到 BZ 内 → 该点物理合法（同一个 k 点的等价表示），只是被画在了
    第一布里渊区外，因为 ASE/HPKOT 表用的是标准胞约定、而当前晶胞可能是非约化/非标准轴；
    ② 加任何倒格矢都回不来 → 规划真错，需修约定适配。
    **本项目 ① 类越界不影响 k-path 正确性**：导出的 VASP KPOINTS / JSON 用 `fracCell`（反算回
    用户当前晶胞的倒格矢基，实测反算误差 0），能带计算的取样点是对的；影响的只是小窗里
    "点画在 BZ 外面"的观感。
    **显示已彻底解决（v1.21.0）**：`geom/fold_bz.js::foldIntoBZ()` 在**绘制时**把每个高分点加一个
    倒格矢折回第一 BZ（线段端点同样折叠；BZ 是凸集，线段随之落在内），plan/导出完全不改。
    `verify_bz_fold.mjs` 对 2D/3D × 两个目录共 1103 个高分点断言：折叠前 30 个越界 → 折叠后 **0 个**。
    `verify_bz_bounds.mjs` 另检查规划层越界（mP/2D 约定适配已修，显著越界当前为 0，剩 11 个微小越界均为 ① 类）。
    spglib 判定 + 标准胞（moyo 的 stdBasis）若可用，则优先按它规划，可消除大部分约定类越界。
- 等值面材质（按原子材质的粒度重写）：**轻玻璃/玻璃/半透明/塑料/金属/荧光** 六档预设（「塑料」=内部 `matte` 不透明粗糙，与原子材质对应；「半透明」=内部 `plastic`）；`材质细节` 子面板可继续微调透射、折射率、厚度、金属度、清漆、
   清漆粗糙度、自发光。数据着色（ESP）时自发光自动禁用，避免盖掉色标；陶土、金属玻璃、珍珠因不适合
   大面积 marching-cubes 表面或与已有档重复，未纳入。
- 等值面：一条面 = 来源 cube + 等值面值 + 着色方式 + 材质 + 周期镜像。载入文件**不会自动建面**；在「等值面」面板用 `＋ 添加等值面` 自己建立并设定来源、值与着色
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
- **k-path 导出（v1.13.0）**：VASP `KPOINTS`（Line-mode / reciprocal，可直接配 POSCAR）、
  k 点清单（两套分数坐标 + 2π/Å 笛卡尔坐标 + 路径与警告）、JSON（倒格矢 + BZ 网格 + 全部点与线段）；
  路径字符串可一键复制。三种导出都按当前晶胞与所选格型实时重算。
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
├─ lib/                    第三方 vendored（three 0.169、lil-gui 0.19、OrbitControls、moyo-wasm…），勿改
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
│  │  ├─ actions.js        载入、结构/场景重建、删除、清空、批量重建
│  │  ├─ export_png.js     PNG 出图（含透明背景）
│  │  ├─ menu.js           右键菜单
│  │  ├─ bindings.js       文件输入 / 拖放 / 快捷键
│  │  ├─ symmetry.js       moyo 输入转换 + Worker 异步调用
│  │  └─ symmetry_worker.js Worker 内跑 moyo-wasm（空间群判定）
│  ├─ io/                  文件读写
│  │  ├─ cube_reader.js    cube / CHGCAR / POSCAR / 分子格式解析（含 FORMATS 注册表）
│  │  ├─ mol_reader.js     纯分子格式解析（xyz / pdb / mol2 / mdl / crd / cif / gro）
│  │  └─ ms_reader.js      Materials Studio xsd / xtd（自带极简 XML 解析，零依赖）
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
│  │  ├─ cell.js           晶胞向量、周期平移、镜像数规划、保持朝向的参数改写
│  │  ├─ crystal.js        几何提示 / 标准取向 / 原子重投影（最终晶系由 moyo 判定）
│  │  ├─ space_groups.js   ★ 230 个空间群 → 晶系/点群/Bravais（手动覆盖用）
│  │  ├─ frames.js         多帧语义（帧序数从 0 起）
│  │  ├─ wrap.js           ★ 周期性三模式折叠（并查集分子分组 / 分数坐标，显示用、可无损恢复）
│  │  ├─ bonds.js          成键判定（空间哈希）+ 键型分段 + 局部平面并列方向
│  │  ├─ bond_order.js     ★ 成键方式四档：只信文件 / 沿用连接判键级 / 静态距离 / 动态距离（GaussView 判据 + 价态裁剪 + 芳香环 + 最大匹配 Kekulé）
│  │  ├─ brillouin.js      ★ 倒格子 + 第一布里渊区（Wigner–Seitz 半空间裁剪）
│  │  ├─ kpath.js          ★ HPKOT 标准 k-path / 格型判定 / 原胞转换 / 导出文本
│  │  ├─ kpath2d.js        ★ 2D Bravais 分类 / 2D BZ / 2D k-path
│  │  ├─ dimension.js      ★ c 轴真空层 / 二维层状检测
│  │  ├─ hpkot.js          ★ SeeK-path 变体选择 / P 矩阵 / 坐标公式求值
│  │  ├─ hpkot_data.js     ★ SeeK-path 29 个扩展变体的 points/path/params 数据
│  │  ├─ niggli.js         ★ spglib Niggli 约化移植（三斜 aP 用）
│  │  └─ linalg.js         3×3 求逆 / 轴矩阵
│  ├─ view/                three.js 场景
│  │  ├─ scene.js          渲染器、场景、背景 quad、逐子窗口渲染、渲染循环
│  │  ├─ panes.js          ★ 子窗口：相机/控制器/group 的创建、激活、销毁、指针归属
│  │  ├─ gizmo.js          ★ 左下角坐标轴导航器（Blender 风格：拖动旋转 / 点击对齐 / 悬停高亮）
│  │  ├─ camera.js         取景 / 视角预设 / 投影切换（逐子窗口更新视锥）
│  │  ├─ environment.js    背景、灯光、环境反射
│  │  ├─ molecule.js       ★ 分子构建（按元素 InstancedMesh / 大体系 LOD / 周期折叠 / 镜像）
│  │  ├─ primitives.js     共享几何（球/圆柱 高模 + 低模）
│  │  ├─ isosurface.js     等值面（几何、材质、镜像、重着色）
│  │  ├─ cell_box.js       晶胞盒子
│  │  ├─ reciprocal_view.js ★ 第一布里渊区 / k-path 的 3D 示意绘制（per-pane，示意缩放）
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
│  ├─ regress.mjs          端到端冒烟回归（无头 Edge + CDP，72 项）
│  ├─ regress_features.mjs 晶胞参数 / 键型 / 成键方式 / 芳香环 / 多帧 / 导入方式定向回归（111 项，夹具自合成）
│  ├─ regress_ms_crystal.mjs  MS 格式 + moyo 对称性判定回归（51 项）
│  ├─ regress_bz_kpath.mjs 布里渊区 / k-path 回归（74 项；含 29 个真实 3D CIF 全量扫描「点不越界」、小窗按窗口独立）
│  ├─ regress_2d_cif.mjs  ★ 二维材料 / 维度显示回归（24 项；73 个真实单层 + 载入策略）
│  ├─ make_layer_fixtures.py ★ 从 2DMatPedia 整库重建 atest/layer_cif（spglib 判层群）
│  ├─ regress_wrap_perf.mjs ★ 真实 System_27.xtd 折叠 / 性能回归（33 项，--shots 出三张对照图）
│  ├─ regress_animation.mjs 多帧动画导出回归（WebM / GIF / PNG 序列，6 项）
│  ├─ make_bond_fixtures.mjs ★ 生成 atest/_tmp 键级/芳香环验证文件集
│  ├─ geom_fixtures.mjs    ★ 上述夹具的理想化几何（与 selftest 共用同一份）
│  ├─ selftest.mjs         解析器 + 几何纯函数自检（Node，827 项）
│  ├─ verify_geometry.mjs  ★ 3D/2D k-path + BZ + 真空检测的纯 Node 功能核对（13 项，无需浏览器）
│  ├─ check_syntax.mjs     ★ 全源码按 ES 模块语法校验（93 文件；node --check 会把 .js 当 CJS 漏错）
│  ├─ check_refs.mjs       ★ 静态查跨模块调用是否漏 import（补语法检查抓不到的运行时错）
│  ├─ verify_bz_bounds.mjs ★ 全部 2D/3D CIF 规划越界检查（102 个夹具；3D hR 需 stdBasis 跳过）
│  ├─ verify_bz_fold.mjs   ★ 绘制折叠后全部高分点在 BZ 内（1103 点：30 越界 → 0）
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
node tools/selftest.mjs      # 827 项：元素表 / 成键 / ghost-shell 与单胞跨胞键 / H2 / 成键方式 / 大文本嗅探 / 解析器 / 晶胞·晶系 / 多帧（含懒解析）/ 折叠（含跨周期键截断）/ 布里渊区 / k-path / TIFF
node tools/tif_test.mjs      # TIFF 产物校验（tiffinfo 解析 + 像素回读）
node tools/verify_geometry.mjs  # 3D/2D k-path + BZ 不变量核对（13 项）
node tools/check_syntax.mjs     # 按 **ES 模块** 语法校验全部 src/tools（改动后必跑）
node tools/check_refs.mjs       # 静态查「调了别的模块的函数却没 import」（运行时 ReferenceError 防线）
node tools/verify_bz_bounds.mjs  # 全部 CIF 的规划越界检查
node tools/verify_bz_fold.mjs    # 绘制折叠后 1103 个高分点全部在 BZ 内
node tools/verify_point_group.mjs # 分子/团簇点群识别（78 项，18 类型全覆盖）
node tools/verify_group_theory.mjs # 特征表自洽 + 程序生成 + 子群选择（51 项）
node tools/verify_pointgroup_files.mjs # 真实结构文件点群回归（atest/pointgroup，12 项）
```

**推送到远端（不用 git push）**

```bash
node tools/push_via_api.mjs --probe        # 只探 API 连通（判断是否被重置）
node tools/push_via_api.mjs --dry-run      # 只算差异，不写远端
node tools/push_via_api.mjs                # 逐提交推送当前 HEAD 到 origin/main（Git Data API）
node tools/push_via_api.mjs --tag v1.22.26 # 推送并创建/更新 tag
```

本机 `git push` 走 `github.com:443` 会触发网络重置（连浏览器都受影响），而 `api.github.com` 稳定。
该脚本用 Git Data API **逐提交**推送（每个提交单独建 tree/commit，历史完整、普通提交 SHA 与本地一致），并内置重置检测：
探测失败或任一请求出现 `ECONNRESET/ETIMEDOUT` 就**立即中止、不重试**。退出码 0 成功 / 2 网络问题 / 3 需 `--force` / 4 凭证。

浏览器 / CDP 回归需 **Node ≥ 22**（脚本用全局 `WebSocket`）；纯 Node 的 selftest / verify_* 无此要求。

浏览器（CDP）回归共 **352 项**（不含 `wrap_perf`）：`regress.mjs` 73 + `regress_features.mjs` 124 +
`regress_ms_crystal.mjs` 51 + `regress_bz_kpath.mjs` 74 + `regress_2d_cif.mjs` 24 +
`regress_animation.mjs` 6（都连同一个 CDP 端口，顺次运行；夹具由脚本现场合成到 `atest/_tmp/`）。
`regress_wrap_perf.mjs` 另有 33 项，需要 6.3 MB 的 `atest/System_27.xtd`（不入库），
缺失时打印 `SKIP` 并以 0 退出（与「有失败」的 2 区分）。

**一键跑全部**（自动起静态服务器 + 无头浏览器，跑完自动关闭）：

```bash
node tools/run_browser_regress.mjs                  # 全部
node tools/run_browser_regress.mjs regress_2d_cif   # 只跑其中一个
node tools/run_browser_regress.mjs --keep           # 跑完保留服务，便于手动排查
node tools/run_browser_regress.mjs --port 8000 --cdp 9282
```

前置：本机有 Edge 或 Chrome（找不到时用 `BROWSER_PATH` 指定）、python（没有则自动改用
node 内置静态服务器）。端口已被占用时直接复用现成服务。
加上 `selftest.mjs` 的 827 项，全套共 **1179 项**（含 wrap_perf 则 1212 项），全部通过。
另有 `node tools/regress_g16_com.mjs`：1156 个 Gaussian 输入夹具全量交叉校验（883 可读 / 273 无坐标正确拒绝 / 0 失败，6 项断言全过）。

⚠ 选 CDP 端口时避开 Windows 为 Hyper-V 保留的排除段（用 `netsh interface ipv4 show excludedportrange protocol=tcp` 查看）。
例如 9282 常被排除，Edge 会报 `bind() 0x271D` 且 CDP 起不来；改用 `--cdp 9520` 即可。

**夹具目录 `atest/`**（`.gitignore` 忽略整目录；下列是需要保留的资产，其余都是运行时产物）：

| 路径 | 内容 |
|---|---|
| `atest/kpath_cif/` | 三维 k-path 夹具：29 个 COD CIF（覆盖 24/29 个 HPKOT 扩展变体）+ 3 个 VBiO4 POSCAR + README 实测表 |
| `atest/layer_cif/` | 二维夹具：73 个 2DMatPedia 单层 CIF（覆盖 73/80 个 layer group）+ `index.json` + README |
| `atest/pointgroup/` | 点群验证夹具：12 个 XYZ + README（`verify_pointgroup_files.mjs` 用） |
| `atest/System_27.xtd` | 6.3 MB 大体系夹具（12693 原子，`wrap_perf` 回归用） |
| `atest/_tmp/` | 运行时空目录：各回归脚本现场合成的夹具（`_bz_*.cif`、`_benzene.*`、`bond_*`、`_syn.cube`、`_ms_*.xsd`…），删掉会自动重建 |
⚠ 跑无头回归前确认静态服务器存活、脚本会 `Page.bringToFront`：服务器挂掉 / 后台标签 rAF 被节流
都会把「载入」测成几十秒的假慢。

**端到端回归（无头浏览器）**

```bash
# 1) 起服务器
serve.bat                     # 或 python -m http.server 8000 --bind 127.0.0.1

# 2) 起无头浏览器（另开一个终端）
msedge --headless=new --no-proxy-server --disable-sync --disable-extensions \
       --disable-gpu --enable-unsafe-swiftshader \
       --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank

# 3) 跑回归（regress.mjs 会自己生成 40³ 测试 cube，其余脚本自己合成夹具）
node tools/regress.mjs --base http://127.0.0.1:8000
node tools/regress_features.mjs
node tools/regress_ms_crystal.mjs
node tools/regress_bz_kpath.mjs
node tools/regress_2d_cif.mjs
node tools/regress_wrap_perf.mjs --shots   # 真实 6.3 MB xtd：折叠三模式 + draw call/三角形；生成三张对照图
```

**调试钩子**（控制台可用，无副作用）
```js
__viewer.version               // "v1.23.1"（唯一来源：src/app/version.js）
__viewer.appInfo               // { name, version, versionString, line, tagline, releaseDate, isRelease }
__viewer.state                 // 全部可调参数（含 atomWrap / atomLod）
__viewer.store                 // cubes / isos
__viewer.wrap.atoms(A, C, o, 'molecule', { bonds })  // 三模式折叠（纯函数，不改 A）
__viewer.bz.first(C)           // 任意晶胞 → 第一布里渊区（顶点/面/棱/体积）
__viewer.kpath.current()       // 当前文件的 k-path 规划（含 BZ、高分点、线段、警告）
__viewer.kpath.vasp(plan, 20)  // VASP KPOINTS 文本（不改状态，可直接看）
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
  技术路线与架构图、8 项关键技术详解，以及 **v2 编辑器 / v3 计算软件适配器 / v4 对话式 agent**
  各自「增加的功能 · 技术路线 · 关键技术 · 主要挑战」规划。想快速了解全貌从这里开始。
  ⚠ 它是 **v1.10.0 时的快照**，v1.11–v1.15 的新能力（晶胞参数 / 键型 / 多帧 / MS·GROMACS 格式 / 晶系 /
  布里渊区 / 周期折叠）请看 [CHANGELOG.md](CHANGELOG.md) 与本 README。
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) —— 分层与依赖方向、数据结构、渲染管线、**关键算法约定**（cube 单位、索引顺序、周期补边与裁剪、按数据着色的周期回绕、透明出图、lil-gui 坑）
- [docs/DEV_GUIDE.md](docs/DEV_GUIDE.md) —— 加输入格式 / 加导出格式 / 加功能面板 / 加计算输入生成器 / 加输出解析器 / 接 chat 的逐步说明
- [docs/ROADMAP.md](docs/ROADMAP.md) —— 版本规划：**v1 查看与渲染器（已完成）→ v2 编辑器 → v3 计算化学/材料软件适配器 → v4 对话式 agent**
- [CHANGELOG.md](CHANGELOG.md)

---

## 6. 致谢与许可

- [three.js](https://threejs.org/)（MIT）· [lil-gui](https://lil-gui.georgealways.com/)（MIT）
- marching cubes 端口基于 Paul Bourke 的经典实现（JS port by Mikola Lysenko）
- 配色与成像风格参考 VMD 与 Zhou et al., *PNAS* 2024（钠电电解液溶剂化结构）
