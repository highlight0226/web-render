# 变更日志

本项目遵循语义化版本：`主.次.修订`。
- **主**：需要用户改变使用习惯的变更（启动方式、目录结构、文件格式语义）
- **次**：新增功能
- **修订**：修 bug、调样式、改文案

---

## [未发布]

- 新增「ONIOM 分层显示」开关（模仿 GaussView）：H 层球棍式、M 层棍式、L 层线式，颜色仍按元素；
  仅对含 ONIOM 层标记的文件生效，普通文件视觉不变。逐原子套用对应显示模式的外观，draw call 不变；
  周期镜像保留 gjfMeta.layer。
- **显示模式外观调整**：球棍式 1.0× / **棍式 1.7× 粗棍（Tube）** / **线式 0.4× 细棍（Wire）**，
  三者都是 InstancedMesh 圆柱（线式不再用 LineSegments）；空间填充即 CPK，名称保持中文原名。
- 修「两非共线键看似断开」：改为**所有模式都画球**——球棍式/CPK 按元素半径，
  棍式/线式的球半径锁定为该模式键半径（与键相切、与元素无关、不受 ballScale 影响），
  GUI「球大小」控件在棍式/线式自动禁用。取代原先只给度2非共线原子补小球的方案。
  效率实测（10 原子）：棍式/线式三角形 1440→16160（与球棍式相同），draw call 3→6；
  大体系 LOD 用低模球（96 三角形/个，12693 原子约 +122 万三角形），开销可控、值得。
- 修读取/坐标转换：Alternate Z-matrix 格式码 `-1`（符号镜像）此前未识别，导致 test0011 甲烷两个 H 重合；
  现在 ±1 都走双键角几何且按符号取镜像，正四面体 4 根 CH 键长一致。
  修 `collectHeader` 把标题/电荷/坐标行全吞进路由节的问题（影响 `units=bohr` 判定准确性）。
- 修 ONIOM 球棍模式下 M/L 层（无球）的 junction cap 被外层 `mode==='bs'` 分支跳过的问题。
- 修读取边界：单原子输入（test0141 只有 `N`）不再被 sniff 误拒；`ONIOM=(...)` 写法（test0605）
  正确识别多层（此前只认 `ONIOM(...)`）；Geom=Connectivity 显式键表（test0736）正确解析。
- 修 Z-matrix 第 2/3 个原子的定位：此前写死"ref1 在原点"，当 `引用1` 不指向首个原子时坐标错位
  （test0288 第 3 个 H 与第 5 个完全重合）。现在从 ref1/ref2 的真实位置构造局部坐标系；
  前向引用（指向未定义原子）容错为退化放置，不整文件失败。
- 连接表只在路由声明 `Geom=Connectivity` 时解析：此前 `Geom=ModRed` 的 `2 1 3` / `5 6` 会被误判为
  连接（14 个文件造出错误键）；`Geom=(Connectivity,AddGIC)` 括号写法一并支持。
- 无坐标文件识别补全：`Restart`（几何来自 rwf）、`Geom=AllCheck` 一并归类（此前报"未找到电荷自旋行"）。
- 新增 `tools/regress_g16_com.mjs`：1156 个 G16 夹具全量交叉校验（解析分类 / 原子数 == 坐标行数 /
  Cartesian 数值逐字段比对 / 无 >3.2Å 假键 / 重合提示）。
- **重构 GJF 读取流程**（`src/io/gjf_reader.js`）：按 `--Link1--` 分作业块 → 分节（Link0/路由/标题/
  电荷自旋/坐标+附加）→ 逐行严格判定 Cartesian/Z-matrix/混合 → 语法校验。要点：
  ① 坐标行在第一个空行前**连续收集、不跳过**（不再出现"扣原子"）；
  ② 统一判据按 p[1] 的数值形态（整数引用 / 小数坐标 / 格式码 0|-1），字段数奇偶不再作为判据；
  ③ 不合语法的行进 `warnings[]`（附行号），不再静默 break；
  ④ Geom 四种写法（`=ModelA`、`=(ModelA,Print)`、`(ModelA)`、`=Check`）统一识别为无坐标。
  批量：883 个有坐标文件 100% 可读、273 个无坐标正确拒绝（此前 951 含误读）。
  新增 `docs/GAUSSIAN_INPUT.md`：官网规范 + 1156 个真实文件的实证语法（含 12 条官网未列明写法）。
- 修 test0736 坐标错位：MM 原子类型的电荷码（如 `O-O_3_z -1 x y z L` 的 `-1`）此前未识别为
  格式码位，导致 154 个原子的坐标整体错位一格，Connectivity 里的 217↔840 被错算成 31.75 Å
  （真值 1.62947 Å）、成键看起来乱成一团。现在 `-1` 与 `0` 一样跳过，坐标与键表都正确
  （1037 根键，最大 1.953 Å）。注：文件本身没有 --Link1--，此前关于"多作业段拼接"的判断有误。
- **多键画法按显示模式分开**（`bondStrands(..., layout)`）：
  · **球棍式**（`symmetric`）：保持经典对称双股 ±sep/2，且**完全不加端帽** ——
    球棍式原子球很大（元素半径 × ballScale），两股都埋在球里，本来就不需要封口；
  · **棍式/线式**（`axis-side`）：**在键轴上的那股与单键同粗**（rScale=1），
    平移出去的那股收细（双键 0.78× / 三键 0.62×）。
- **棍式/线式下没有「元素球」**，球只用来封端口，半径 = **它所封的那根股的半径**：
  · 单键 0.221；双键 轴上 0.221 / 偏移 0.172；三键 中间 0.221 / 两侧 0.137 ——
    每颗球都与自己的股相切。规则一句话：**球半径 = 球所封那根股的半径**。
  · 反例（都试过、都错）：两股一起缩细但球仍是单键粗细（球比股胖 28%）、
    球取元素半径、球取 1.12× 股半径。
- 同一原子连多根多键（如羧基 C 连两个 O）时，各股按自己的 `perp` 偏移，
  实测 0605 两帽相距 0.65 Å（分在两侧），各自贴着对应股的端部，因此**不做合并**；
  只对「中心距 < 0.6×半径」的近乎重合帽做去重（`addCaps`），避免叠画 z-fighting。
  几何背景：棍式两股对称偏 ±1.4r 超出原子球半径，trim 不可行、单球包住需 1.60r。
- 修潜在崩溃：`updateMoleculeFrame()` 里误写成 `c.gaussian`（该函数参数是 `cube`），
  仅在 ≥20000 原子的增量换帧路径触发（现有夹具最大 5635 原子，测试无法覆盖 → ReferenceError）。
- 性能：`detectBonds` 空间哈希桶键由字符串拼两套改为整数编码（6000 原子 27 邻域查询省约 16 万次拼接）；
  `atomStyles` 层配置只解析 3 次（H/M/L），不再每原子构造 `layerDisp` 临时对象；
  `addAtomsTo` 的 perp/sides 查表 key 只拼一次；跨胞 `shiftByKey` 改整数键；
  清掉 `atomStyles` 里未使用的 `multiKey` 字段。
- **渲染结构重构**（`src/view/molecule.js`）：新增 `atomStyles()` 一次性预计算每原子的
  模式/球半径/键半径/可见/是否画棍，渲染循环只查表。此前每个原子调 3 次 `layerDisp`、
  每根键调 6 次（`effectiveMode` ×2 + `layerDisp` ×4），1000 原子约 9000 次重复查找。
  同时修 ghost 球用全局 `mode` 判半径的 bug（ONIOM 分层下会算错），并把键半径统一取两端较大者。
  删除死代码 `effectiveMode` 与 `addLines`（全模式已改用 InstancedMesh，LineSegments 路径无调用）。
- 分层增强：层下拉按文件实际存在的层生成（如 0706 只有 H/M，不显示 L）；每层新增「显示该层」开关，
  关闭后该层原子与跨层键都不画（0706 关 M 层球数 3624→56）。
- 修 Geom=ModelA/ModelB 误读：短式矩阵（如 test0203 的 `o h h`）无真实坐标，此前被误读成 1 个原子；
  现在 sniff 阶段明确拒绝（193 个 g16 夹具从"误读"改为"正确拒绝"）。批量断言分母改为排除无坐标文件。
- 「ONIOM 分层显示」改名「分层显示」：仅对含层标记的文件出现、载入时默认开启；
  新增「编辑层」下拉（H/M/L），显示模式/球大小/棍粗细逐层独立（H 球棍 / M 棍式 / L 线式为默认）；
  用稳定代理 layerModesProxy/layerUIProxy 让 GUI 控件跨分子/跨层保持引用；rebuildAll 后同步控件显隐。
- 切显示模式不再调用 frameCamera()：保留用户当前视角（与周期设置一致），需要取景时用「重新取景 Fit」。
- 验证：selftest 807、浏览器 372（features +13）、5 个几何脚本全过；g16 夹具 951 可读 / 193 ModelA 正确拒绝。

## [1.23.0] — 2026-12-01

- 新增 **Gaussian 输入文件（`.gjf`/`.com`）读入**：注册为新输入格式，
  支持笛卡尔坐标与 **Z-矩阵**（内坐标按前 3 个参考原子重建笛卡尔，含二面角分支）；
  解析 Link 0 / 路由节 / 电荷 / 自旋，作为提示写入 warnings；不做计算、不做导出。
  实测水分子 Z-矩阵键长 0.96 Å、键角 104.50°，甲烷 4 根 CH 键长一致。
- Z-矩阵变量补全：`name=value` / `name value`、逗号分隔多组、Fortran `D` 指数均在坐标节后的空行区解析并代入；
  坐标后空行的非坐标内容（力场参数、`--Link1--` 下一作业）不会误读为原子。
- `run_browser_regress` 的 CDP profile 目录改为按端口+pid 唯一化（避免残留 profile 锁导致 CDP 起不来）。
- 用 g16 自带 1156 个 `.com` 测试输入批量验证并据此扩展解析：逗号分隔电荷/Z-matrix、
  带编号标签引用（C1/H2）、原子序数坐标、dummy X 原子、`-` 占位行、`name value` / 逗号 / D 指数 /
  扫描变量（`r 0.96 2 0.05`）、带括号变量名（R(C-C)）、ONIOM 四整数电荷行、注释行。
  当前 1134/1156（98%）可读；未读的多为 `geom=check/modela` 等**输入里本就没有坐标**的文件（正确拒绝）。
  selftest 固化批量冒烟（≥85%）与 5 个具体样本断言。
- 依官网补全：Variables:/Constants: 显式标签（不要求空行）、扫描变量只取初值、含括号参数的原子标签。
- 依官网重构读入：按 Molecule Specifications / ONIOM 语法完整解析原子标签（MM 类型/电荷/括号参数）、
  ONIOM 层标记/link atom/bonded-to/scale factors、多层电荷自旋；扫描变量完整存 steps/stepSize（不显示，只用初值）；
  所有计算元数据存 cube.gaussian 与 atoms[i].gjfMeta，不进 warnings。119 个 ONIOM 夹具全部可读。
- 补：XX 双字母 dummy、Variable: 单数标签、混合笛卡尔/Z-matrix 行（`元素 0 x y z`、变量坐标）。
- 修正：PBC 平移向量 `TV` 按官网不是原子（GaussView 也不认），改作晶胞向量；
  1/2/3 行对应 1D/2D/3D 周期，`units=bohr` 的坐标与 TV 统一转 Å（与 cube_reader 约定一致）。
- 官网语法一致性审计：修正 5 处与官网冲突——原子序数标签（6/1 曾被当 dummy）、
  括号参数内逗号被拆散、MM 电荷负号丢失、混合笛卡尔/Z-matrix 逐行判定、格式码 0/1 按官网独立字段；
  实现官网 Alternate Z-matrix（格式码 1 = 第二个键角）。官网定义但未实现的规则（ModelA short formula、
  freeze-code、标签长度校验）与本地扩展（`-`/`XX`/变量名括号/`Variable:` 单数/等号赋值等）已在源码头部分类列明。
- 验证：selftest 802（新增 26 条）、浏览器 360（新增 2 条 UI 载入断言）。

## [1.22.28] — 2026-12-01

- 第十轮全仓审查（修第九轮引入的回归）：
  - PDB 末尾（MODEL 外）CONECT 不再被帧号过滤（第九轮"截断帧 CONECT 过滤"误伤文件末尾连接表）。
  - `downsampleCube` 的 axes 改为按 原格点/新格点 缩放，保证 `dims×axes`（晶胞尺寸）守恒（ceil 过冲不再放大晶胞）。
  - PDB 导出 `f8_3/f6_2` 对非有限值（Infinity/NaN）也返回 `*` 占位。
  - `push_via_api`：`--probe` 不重试（失败 <1s 即中止）；`--branch/--tag` 缺值明确报错；
    tag ref 的 422 already-exists 视为幂等成功。
  - 三个浏览器回归脚本的 `boot()` 失败现在会登记 FAIL（此前静默跳过整段断言仍报 PASS）。
  - `verify_pointgroup_files` 容差与 GUI 统一为 0.1（覆盖生产路径）；`make_layer_fixtures` 重生成时清理旧 CIF。
- 修复最后一个已知限制：PDB serial 超过 5 位十进制时改用 **hybrid-36**（PDB 社区约定），
  在 REMARK 声明；`readPDB` 按声明解码 serial 与 CONECT，导出→回读对偶。
  ≤99999 原子仍用十进制、行为完全不变。实测 100001 原子导出每行 78 列、坐标与 CONECT 大序号回读正确。
- 验证：selftest 776、浏览器 358（另 wrap_perf 33）、5 个几何脚本全过。

## [1.22.27] — 2026-11-30

- 第七/八/九轮全仓审查修复（详见下方的历史段说明）：
  - 解析：PDB 懒解析（骨架扫描 + 首帧物化 + 按需帧，8 帧有界缓存）；V3000 跳行键重映射；
    多 data_ 块 CIF 晶胞取原子所在块；纯符号 token 判非法；altLoc 按原子去重（含残基名/iCode）；
    CONECT 分帧去重与截断过滤；元素优先 77-78 列、缺失按 serial 回退；裸 END 识别。
  - 视图：无晶胞分子切窗不再误删同窗其它分子的盒子；倒空间小窗切投影重建 controls、
    机位用快照并恢复 target/up；关闭活动窗补原胞盒释放。
  - 工具链：push_via_api 逐提交推送（历史完整、SHA 一致）、`--probe` 无需凭证、
    `--dry-run` 不写 tag、merge/gpgsig 明确拒绝；cdp_cleanup 超时与早退路径；
    verify 脚本路径锚定与夹具数校验；5 个回归脚本补 bringToFront。
  - 导出：PDB `f8_3/f6_2` 超长用 `*` 占位（PDB 规范），不静默截断。
- 本轮共修 30+ 项确定性缺陷，含多轮修复互相引入的回归；每轮均做了全量回归验证。
- 验证：selftest 770、浏览器 358（72+111+51+61+24+6，另 wrap_perf 33 项）、5 个几何脚本全过。

## [1.22.26] — 2026-11-27

- 新增 `tools/push_via_api.mjs`：通过 GitHub Git Data API 推送（blob → tree → commit → ref），
  绕开本机 `git push` 会触发网络重置的问题；支持 `--probe` / `--dry-run` / `--tag` / `--branch` / `--force`，
  内置连接重置检测（探测失败或 ECONNRESET/ETIMEDOUT 立即中止，不重试）。
- 实测：临时分支完整推送成功，远端 commit SHA 与本地一致。

## [1.22.25] — 2026-11-27

- 第六轮全仓审查（不改变功能、不升版本）：
  - `iso_builder` 一维网格（某维=1）采样越界导致着色 NaN，`n===1` 直接取该点。
  - MOL2 / MDL V2000 原子行被跳过时，显式键按原始序号重映射，不再连错原子。
  - 降采样跳过非法体素（NaN 不再污染整块）；等值面微调按钮实时读 `_min/_max`（不再被旧 ±2 钳住）。
  - `recolorIso` 在 lo>hi 夹紧后回写范围控件；关闭子窗口兜底释放对称元素 GPU 资源。
  - 测试工具：`verify_bz_bounds` 零覆盖 exit 2；`tif_test` 像素回读不依赖 tiffinfo；
    `regress_2d_cif` 去掉重复的「切自动」恒真断言；`findBrowser` 支持 macOS/Linux/PATH。
  - 落地此前 CHANGELOG 声称但未写入的 `.wasm` MIME（serve.ps1 + 内置 server）；
    `serve.ps1` 补目录列表（回归脚本依赖）与自动开浏览器失败兜底。
  - 同步 docs 版本与 README 测试计数。
  - 两个遗留修完：`sampleTrilinear` 抽到零依赖 `geom/sample_trilinear.js` 并补一维网格回归；
    新增 `tools/cdp_cleanup.mjs`，7 个 regress 脚本统一在 boot 失败/未捕获异常/信号时关闭 CDP target
    （异常路径实测 exit 2 且 target 不残留）。
- 验证：selftest 763、浏览器 358、verify_bz_bounds 29/29 等 5 个几何脚本全过。

## [1.22.24] — 2026-11-27

- 环境面板新增**「灯光跟随视角」开关**（默认关）：
  - 关闭（默认）：主光/补光/轮廓光固定在世界坐标，每帧无需重算灯位，渲染更快、高光稳定。
  - 打开：灯位与目标按当前子窗口相机旋转，灯光相对视角固定，旋转视角时受光关系不变；
    多窗口各自使用自己的相机参考系（渲染前按窗更新）。
- 浏览器回归：默认关时旋转后灯位不变、打开后相机局部光向不变、关闭后恢复世界固定。
- 切换开关那一刻用补偿四元数保住世界光向连续，角度不跳变。
- 等值面材质标签调整：`matte` 显示为「塑料」（不透明粗糙，与原子材质塑料对应），原 `plastic` 显示为「半透明」。
  内部键与参数不变，已有会话/脚本里的 `matPreset` 值继续有效。
- 第五轮全仓审查修复：
  - 灯光补偿改为「切换时反解角度」，去掉残留四元数；角度控件与真实光向一致，分屏下按最后渲染窗取参考，切换不跳变。
  - CHGCAR 非法体数据不再抛 `ReferenceError`；`parseVolume` 空白分隔的非法 token 不再静默写成 0。
  - 新增等值面的自动取景改到几何建成之后；倒空间小窗复位同步 `state.bzScale`；`arcball.js` 统一用 `three` 裸导入（修 CDN 回退）。
  - 测试工具：regress 两处恒真断言改为真校验，`check_refs` 零覆盖 exit 2，`tif_test` 用系统临时目录；
    内置静态服务器与 `serve.ps1` 补 `.wasm` MIME。同步 README/ROADMAP 与发布日期。
- 2D crect 高分点基准修复：A₁/X/Y 改按 ASE 约定的常规胞倒格矢换算（BZ 仍用原胞），越界归零；
  `verify_bz_bounds` 2D/layer 71/73 → 73/73。
- 3D Niggli 修复：入口/出口补转置对齐 spglib 列向量约定（原来对行向量算成列点积），
  aP 变体选择恢复正确；3D/layer 显著越界 2 → 0；两个 aP 夹具按修正后变体重命名。
- hR 菱方遗留修复：`planKPath` 对无 stdBasis 的菱方原胞用整数变换重建六方常规胞供变体判定，
  hR1/hR2 不再选错；`verify_bz_bounds` 移除 hR 跳过，3D/kpath 29/29 全过。
- 验证：selftest 759、浏览器 358 全过。

## [1.22.23] — 2026-11-26

- 灯光恢复**世界固定**：v1.22.22 的“跟随相机”头灯会把塑料正面照平；现在旋转视角不再改变灯位。
- **废除高光塑料，把原「哑光」重命名为「塑料」并设为默认**：塑料改用 MeshLambertMaterial 纯漫反射、
  无镜面/环境高光、`emissiveIntensity=0`，不再看起来像自发光；旧 `matte` 值自动映射到 `plastic`。
- 修复 Lambert 预设创建时未走 `applyLookToMat` 的问题：塑料现在明确关闭自发光，陶土的自发光/平面着色正常生效。
- 荧光档切换 VMD/CPK 配色时同步更新 `emissive`，不再残留旧元素色。
- 验证：浏览器新增“塑料为无自发光平滑 Lambert / 荧光 emissive>0 且跟随颜色”断言；全量 354 项通过。

## [1.22.22] — 2026-11-26

- **灯光改为相对视角固定**：主光/补光/轮廓光不再固定在世界坐标中；每个子窗口渲染前按该窗相机
  重设方向与 target，旋转视角时物体上的受光关系保持不变。多窗口各自使用自己的相机参考系。
- 修复 GUI 的 `onChange(applyLights)` 把数值当相机传入，导致环境光/主光/补光/轮廓光控件调整失效；
  回调改为无参调用，`applyLights()` 内也只接受真正的相机对象。
- 验证：全量 353 项通过。

## [1.22.21] — 2026-11-26

- **成键比例基准结论**：保持默认 `1.15`。AIMD 末帧从 1.15→1.20 键数不变，1.25 才多 1 根 1.169 Å 的
  拉长 O–H；但 kpath_cif 的 `oF1_COD1007207` 在 1.20 会从 98 根暴涨到 182 根，
  全局放大阈值误连风险远高于收益。H₂ 继续用专用 0.85 Å 下限。
- **跨胞检测自适应**：ghost 候选数 > 27×单元原子数时改走直接全镜像。
  kpath_cif 总耗时从「ghost 全走」的 0.27× 提升到 0.89×；AIMD 192 原子仍走 ghost，比直接镜像快 2.66×；
  合成 500/2000/6000 原子快 2.1–2.8×。
- **逐帧拓扑复查阈值**：小体系（展开后 <20000 原子）直接全量重建，避免“复查+增量”重复开销。
  AIMD 实测复查+增量 9.08 ms/帧 > 全量重建 7.16 ms/帧；大体系才做复查后增量。
- **全量重建耗时拆分**：System_27 3×3×3 总重建约 1.8 s，其中纯拓扑 1.56 s（旧 5.26 s），
  几何/材质绘制约 0.25 s；大体系瓶颈主要是拓扑，ghost-shell 的 3.4–4.4× 加速直接受益。
- 周期范围输入增加约束：每个轴的下限必须 ≤0、上限必须 ≥0，保证周期区间始终包含本胞 0；
  等值面周期性显示行同样适用。
- 全仓审查修复：
  - 斜胞分数坐标必须用逆矩阵行向量，修正 `cellGhostPlan()` / `isUnitFolded()` 的列向量误用；
    H–H 0.85 Å 常量集中到 `periodic_table.js`，`maxBondLength()` 与 `shouldBond()` 保持一致。
  - 跨胞检测的直接回退沿用 `plan.rng`，不再固定 ±1，避免高压小胞漏键。
  - 修图片导出弹窗 `#dGo` 回调的 `single is not defined`；导出失败时也恢复相机/画布尺寸。
  - 修后台标签 `busyYield()` 永久挂起、对称性 Worker 出错未 terminate、chat 适配器可用性绕过。
  - ZIP 本地头压缩方法写 0；MS XML 非法 Unicode 实体跳过；GROMACS `[ molecules ]` 展开上限 2,000,000。
  - `serve.ps1` 路径边界改为带分隔符；菜单异步导出异常统一显示错误层。
  - 测试脚本零覆盖/夹具缺失不得假绿：run_browser_regress 缺失脚本计 FAIL，check_syntax 零文件 exit 2，
    check_refs 尊重目录参数，verify_pointgroup_files / verify_bz_fold 缺夹具或零覆盖计 FAIL。
  - 同步 README 测试计数与夹具路径、版本文档。
  - 第四轮审查新增：run_browser_regress 内置静态服务器补路径边界；CDP reset 加 WS 超时/错误兜底；
    三个 regress 脚本零断言覆盖计 FAIL；parseVolume 非法 token 不再卡死并警告；
    PDB 导出固定列超宽截断；背景图加载加序号避免旧图覆盖新图；RoomEnvironment dispose；
    同坐标分子去重释放 line geometry/material；原子配色考虑同窗其它线式分子；
    等值面记录所属子窗口，异步重建不再挂错窗口。
- 五个遗留项处理：
  - `inv3` 改相对行列式阈值，均匀缩放的小晶胞不再误判奇异；补均匀缩放/共面回归。
  - 体数据上限降到 3×10⁷；CHGCAR 用置换环原地重排，不再额外分配完整 Float32Array。
  - 2D `crect` BZ 改用原胞倒格矢，面积恢复为常规胞倒格面积的 2×，高分点不越界。
  - 芳香环 DFS 预算按候选键数缩放（20 万–200 万），并暴露 `ringBudgetExhausted`。
  - GIF 输出改分块 Uint8Array、索引帧逐帧处理、颜色缓存限界；新增 `encodeGIFAsync` 每 8 帧让出主线程。
- 验证：selftest 753、浏览器 352 全过。

## [1.22.20] — 2026-11-26

- **修复手动立方锁定输入**：锁定立方/四方后只改一条边长时，旧实现会与其它两边取平均，
  导致输入 12.4138 只“逐步逼近”。现在把编辑值广播给受约束的等长边，a=b=c 精确等于输入值。
- **修复无盒 AIMD 轨迹的成键**：CP2K `h2-TRAJECTORY-pos-1.xyz` 手动指定 12.4138 Å 立方盒后，
  末帧 H₂（最小镜像 0.779 Å，直接距离 16.98 Å）和跨胞 OH（最小镜像 1.00 Å）现在都能成键。
  - H–H 判据补 0.85 Å 下限（原 `1.15×rcov` = 0.713 Å 短于真实 H₂）；
  - ghost 边界余量 5 Å，覆盖未折叠坐标跨胞情形；
  - 无显式键的多帧轨迹逐帧复查拓扑，键表不变走增量，变化才全量重建（AIMD 反应可检出）。
- 验证：selftest 743、浏览器 352 全过；真实轨迹末帧 126 键，H₂ 与跨胞 OH 均存在。

## [1.22.19] — 2026-11-25

- **单胞显示补跨周期键**：未开多重周期镜像、且原子已折叠进晶胞时，用最小镜像检测跨胞键，
  并在晶胞壁截断成两截（不新增外部原子）。未折叠坐标（MS 原始超晶胞）不套用，避免误截断。
- ghost-shell 的单元键检测抽成 `crossCellBonds()` / `isUnitFolded()` 复用；单元键按 (i,j,平移) 去重。
- **ghost-shell 小体系回退**：kpath_cif 基准显示小胞 ghost 反而慢约 3×，且非折叠坐标的小胞会漏键；
  展开后 <20000 原子改用旧全镜像判据，≥20000 才走 ghost-shell（System_27 3×3×3 快 3.9×、5×5×5 快 5.1×，键表逐键一致）。
- **kpath_cif 两档差异排查**：33 个 CIF 中 12 个在「基于文件 / 基于距离」下不同。
  原因是两档连接判据不同（1.15× 默认连接全单键 vs 1.06× GaussView 重判 + 键级/芳香/价态），
  且对称展开的 CIF 显式 `_geom_bond` 暂不映射；属模式语义差异，**本轮不修**。
- 验证：selftest 741、浏览器 350 全过（新增单胞跨胞键夹具与断言）。

## [1.22.18] — 2026-11-25

- **嗅探阶段不再 split 全文**：PDB / MOL2 / MDL / CRD / GRO 的 `sniff*()` 改成共享逐行游标，
  只读取判定所需行（PDB/VMD-CRD 仍需扫全文计数，但不再生成整份行数组）。
  空行语义保留，MDL 第 4 行计数行判定不变。
- 新增 selftest：200 KB 文本喂给全部 sniff，断言阶段不对超长字符串调用 `split`。
- 验证：selftest 739、浏览器 349 全过（使用独立端口避免复用旧服务器）。

## [1.22.17] — 2026-11-25

- **周期镜像成键改 ghost-shell**：`periodicBonds()` 只在单元原子 + 必要的边界 ghost 原子上跑一次距离判据，
  得到 `(单元 i, 单元 j, 相对平移)` 后按显示镜像列表映射到所有副本；显式键仍按镜像复制且优先。
  避免旧实现对 3×3×3 镜像全量重复检测（万原子体系从约 34 万原子降为单元 + 少量边界副本）。
- 选择 ghost 范围时按晶面间距估算每轴层数，只给靠近边界的原子造对应平移的 ghost；小胞/斜胞会自动加层。
- 验证：selftest 738（新增跨胞键/显式键与旧算法逐键一致），System_27 大体系 11078 键与折叠断言不变。

## [1.22.16] — 2026-11-25

- **多帧播放增量更新**：抽出 `prepareFrameScene()` 作为全量重建/换帧共用的坐标入口；
  `updateMoleculeFrame()` 只改目标分子的实例矩阵/线式顶点，复用几何、材质、键表，
  不重建其它分子、晶胞盒与对称元素。播放定时器静默状态栏，手动切帧仍刷新。
- **成键方式新增动态距离档**：`成键方式` 下拉从三档变四档 ——
  `全单键 / 基于文件 / 基于距离（静态） / 基于距离（动态）`。
  静态档选中时算一次并缓存键表，多帧播放走增量更新；动态档每帧重算（回退全量重建）。
  原「多键显示 / 键级来源」与状态栏「键级来源=」统一改名为「成键方式」。
- 验证：selftest 736、浏览器 349（regress 72 / features 102 / ms 51 / bz 61 / 2d 24 / anim 6 / wrap 33）全过。

## [1.22.15] — 2026-11-24

- **修 CIF `_geom_bond` 在对称展开后的错位**：`mC3_COD7230067.cif`（TbNbO4，C2/c）展开成 24 原子后，
  旧 `cifBonds()` 仍用原始不对称单元下标映射，5 条显式键全落到前 4 个 Nb 上 → 画面只剩 Nb–Nb 假键。
  现在「发生对称展开」时不使用未映射的 `_geom_bond`，回退距离判据；未展开的 CIF 仍以文件键为准。
- **离子晶体不画金属–金属晶格接触**：f 区元素与金属的接触不判键；含 O/F/S 等阴离子时，
  金属–金属仅当距离 < 0.98×(共价半径和) 才保留。TbNbO4 从 5 根假键修正为 27 根 Nb–O/Tb–O，无 Nb–Nb/Tb–Tb/Nb–Tb。
- 验证：selftest 734、浏览器全量 345 全过。

## [1.22.13] — 2026-11-24

- 分子默认原子质感改为**哑光**（`MOL_DISP_DEFAULTS.atomLook = 'matte'`），新载入结构默认无强反光。
- 等值面材质下拉标签去掉括号：`轻玻璃 / 玻璃 / 塑料 / 哑光 / 金属 / 荧光`（内部键不变）。
- 新增 `.nojekyll`，用于 GitHub Pages 直接托管（避免 Jekyll 处理静态目录）。

## [1.22.12] — 2026-11-24

- **自定义材质不再常驻提示**：删除面板底部的条件说明，改为每个参数自己的悬停 tooltip
  （透射/折射率/厚度/清漆/清漆粗糙度/高光/不透明度/自发光），不再占用面板高度。
- **等值面材质重写**（按原子材质的粒度）：
  - 预设筛选为 `轻玻璃（VMD）/玻璃（透射）/塑料（半透明）/哑光（不透明表面）/金属（费米面）/荧光（固定色）`；
    剔除陶土（低模+平面着色不适合 marching cubes 大表面）、金属玻璃/珍珠（与已有档重复）。
  - 新增 `材质细节` 子面板：透射、折射率、厚度、金属度、清漆、清漆粗糙度、自发光都可逐项微调；
    预设只负责填一套完整字段（`ISO_MAT_KEYS` / `isoPresetValues`）。
  - 等值面材质改为全部从 `e` 字段构造，不再直接读预设（旧条目回退轻玻璃）；数据着色时强制关闭
    emissive，避免荧光盖掉 ESP 色标；`双面 / 不写深度` 保持。
  - 删除 `makeIsoMat` 里重复的一行 `specularIntensity` 赋值。
- 验证：selftest 731、浏览器 308（regress 71，含等值面预设/GUI 切换/双面与数据着色断言）全过。

## [1.22.11] — 2026-11-24

- **新增「荧光」预设**：按元素颜色设置 `emissive` + `emissiveIntensity=0.85`，原子明显自亮；
  本项目没有 bloom 后期，所以**不产生外部光晕**（面板提示里明确说明），避免误解为真的发光灯。
  `applyLookToMat()`  previously 只在 Lambert 分支写 emissive，现在 Physical 分支也写，切回其它档会归零。
- **自定义面板新增「自发光」滑块（0–2）**，与参考方案/草稿/保存流程一致；`CUSTOM_LOOK_DEFAULTS`
  增 `emissive/lambert/flatShading/lowGeo` 等字段，`lookParamsFrom()` 仍保证重置补齐所有字段。
- **解释"某些滑块看起来没用"**：面板底部常驻生效条件提示 ——
  折射率/厚度需透射>0；清漆粗糙度需清漆>0；高光受金属度影响（金属越高影响越小）；
  自发光只自亮不发光晕。每个相关滑块也有 tooltip。
  Lambert 草稿（哑光/陶土参考方案）一旦碰 Physical 专属参数，自动切回 Physical 并清掉 flatShading/低模。
- 验证：selftest 727、浏览器 307（regress 68，含荧光、提示与自发光断言）全过；截图确认荧光档自亮但无光晕。

## [1.22.10] — 2026-11-24

- **陶土与塑料再拉开**：仅靠 sheen/roughness 仍不够明显，陶土改为 **Lambert + flatShading +
  低模几何**（球 8×6、圆柱 8 段）+ 极弱自发光，呈现切面陶坯感；塑料仍是光滑 Physical 高模。
  `view/molecule.js::ensureGeometryLevel()` 就地替换 InstancedMesh 的共享几何引用（不 dispose、
  不重建分子），LOD 体系跳过；构建时若当前质感就是陶土也直接用低模几何。
- 截图确认：塑料光滑、哑光平滑无高光、陶土切面明显，三者肉眼可分。
- 验证：selftest 726 项、浏览器 305 项（regress 66 含材质类/几何级别断言）全过。

## [1.22.9] — 2026-11-24

- **哑光/陶土与塑料拉开视觉差距**：只调 roughness/specular 在小球上差异太小，
  改为**真正不同的材质类**：哑光走 `MeshLambertMaterial`（纯漫反射、零高光、无环境反射），
  陶土走 `MeshPhysicalMaterial + sheen=1 / sheenRoughness=0.6 / roughness=0.78`（柔软绒边），
  塑料仍是中等粗糙 + 清漆微光。截图确认三档肉眼可辨（哑光明显平实、陶土有绒边、塑料有亮高光）。
- `view/molecule.js` 新增 `ensureMaterialClass()`：质感切换时**不重建几何**，就地替换网格的
  material 引用并同步 `view.mats`，旧材质 dispose；LOD 的 Lambert 材质保持不动。
- 回归补：哑光=Lambert、陶土=Physical+sheen、切回塑料恢复 Physical；selftest 726 项、
  浏览器 305 项（regress 66）全过。

## [1.22.8] — 2026-11-24

- **修「重置/新建草稿残留旧参数」**：`resetDraft()` 与 `beginCustomEdit()` 之前直接把预设
  `Object.assign` 到草稿，预设没写的字段（最明显是 `opacity`）会保留上一次的值。
  新增 `lookParamsFrom()`：先用 `CUSTOM_LOOK_DEFAULTS` 补齐全部 9 项，再叠加预设 →
  切到玻璃/哑光等参考方案时 `opacity` 确实回到 1，`ior`/`roughness`/`envBoost` 等也可靠复位。
- **原子质感新增两档预设**：**哑光**（`roughness 0.88 / specular 0.16 / clearcoat 0 / envBoost 0.65`，
  低反光、论文图与大体系更清爽）与 **陶土**（`roughness 0.58 / specular 0.38 / clearcoat 0.18 /
  envBoost 0.85`，柔和但有层次）。两档同时出现在「原子质感」和自定义面板的「参考方案」里。
- 验证：selftest 726 项（新增预设差异与 `lookParamsFrom` 补齐断言）、浏览器 304 项
  （regress 65，含 opacity 复位与哑光/陶土材质采样断言）全过。

## [1.22.7] — 2026-11-24

- **已保存的自定义材质可在「原子质感」选项条右端用 ✕ 删除**：原生 `<select>` 的 `<option>`
  放不了按钮，所以在 lil-gui 控件行右侧加了独立小按钮（`.atomLookDel`），仅当前质感是已保存自定义时显示。
  删除时同步：移除 `customSlots[key]`、清掉**所有子窗口/分子** `molDisp.atomLook` 对该键的引用、
  回退当前质感为塑料、刷新下拉选项、关闭编辑面板并就地更新材质。
- 修保存后叉号刷新顺序：`saveDraft()` 先写 `state.atomLook` 再刷新选项/按钮，否则新槽位已保存但叉号不显示。
- 验证：regress 64 项（叉号出现/删除后下拉与引用清理）全过。
- 调研（未实现）：Molecular Nodes / PyMOL `blender_style` 的 10 种材质为 studio / AO / matte / glossy /
  clay / flat / outline / transparent / glass / subsurface。适合本项目补的候选：
  **matte**（哑光低反光，大体系/论文图）、**clay**（柔和高光无玻璃感）、**satin/陶瓷**（介于塑料与金属）、
  **subsurface/蜡质**（柔和透光，但 WebGL 只能近似，开销较高）；studio/AO/outline 属于光照或后处理，
  透明/flat 更适合作示意或表面叠加，不建议作为原子常规预设。

## [1.22.6] — 2026-11-24

- **自定义材质改为「保存后生成」**：原子质感下拉初始只有 `塑料 | 金属 | 玻璃 | 自定义`；
  点「自定义」进入新建草稿（默认名 自定义1/2/3…、保存前可改），调节参数只预览，
  **点「保存」才生成 `customN` 槽位并插入下拉**（位于「自定义」入口之前）。
  选中已保存的自定义材质可再编辑；`state.customSlots` 初始为空，`customSeq` 控制默认名递增。
- **改「参考方案」自动执行一次重置**（把该预设参数填入草稿），不再需要手点重置按钮。
- **晶胞盒子去光影**：12 条棱从 `MeshStandardMaterial` 改为 `MeshBasicMaterial`
  （`toneMapped:false` / `depthWrite:false` / `renderOrder=-1`），不再被光照、反射、遮挡或投下阴影，
  玻璃原子里也不会被折射成一团乱线 —— 截图确认是干净示意线框。
- 验证：selftest 723、浏览器 302（regress 63 含初始只有 4 项、保存插入/改名、参考方案自动重置、
  盒边材质类型等断言）全过。

## [1.22.5] — 2026-11-24

按反馈把自定义材质的「编辑 / 保存」语义与入口理清。

- **自定义槽位直接进入「原子质感」下拉**：塑料 / 金属 / 玻璃 / 自定义1 / 自定义2 / 自定义3；
  去掉了面板里独立的「方案」下拉。选中某个自定义槽位即在下方展开编辑面板。
- **拖动滑块只做预览，不写入槽位**：草稿存 `state.lookDraft`，`state.lookDraftActive=true` 时
  `view/molecule.js::lookFor()` 用草稿渲染；**点「保存」才把草稿写入 `customSlots[key].params`**
  并关闭预览。切换走非自定义质感时丢弃草稿（回到已保存参数）。
- **「从预设复制」改名为「参考方案」**：它决定「重置（按参考方案）」按钮填入哪套预设
  （塑料 / 金属 / 玻璃），而不是写死默认常量；改选单不会自动覆盖当前草稿。
- 槽位改名同步刷新「原子质感」下拉标签（`atomLookOptions()` / lil-gui `controller.options()`）。
- 验证：regress 63 项（质感下拉含自定义1/2/3、无「方案」、预览不改槽位、保存后写入、
  重置按参考方案且不动槽位、改名同步、拖滑块相机位移 0）全过。

## [1.22.4] — 2026-11-24

按反馈把自定义材质从弹窗改为就地面板，并继续打磨玻璃质感。

- **自定义材质不再是弹窗**：选中「原子质感 → 自定义」后，就在其下方展开「自定义材质」面板，
  边调边看分子，画面不被遮挡；原 `dlgMat` / `material_ui.js` 已删除。
- **拖面板滑块不再带动分子旋转**：轨迹球在 window 捕获阶段工作，之前 UI 控件上的 pointerdown
  也会启动旋转（`app/bindings.js`）。现在按 `e.target.closest(...)` 排除 `.lil-gui` 等 UI 元素；回归实测相机位移 0。
- **3 个临时槽位**：方案默认「自定义1/2/3」，可改名（下拉标签同步）；参数存在 `state.customSlots`（会话内）。
- **「从预设复制」下拉**：以塑料 / 金属 / 玻璃为起点；另有「重置为默认」。
- **9 个参数滑块**：粗糙度 / 金属度 / 透射 / 折射率 / 厚度 / 清漆 / 清漆粗糙度 / 高光 / 不透明度，
  即时写入当前槽位并就地更新材质。稳定代理对象绑定 lil-gui，切槽位只换路由不换引用。
- **预设改名与打磨**：`玻璃/水晶 → 玻璃`；`roughness 0 / ior 1.7 / thickness 2 /
  clearcoatRoughness 0 / envBoost 1.6`，截图确认晶莹剔透。
- 兼容：`state.customLook` 保留为「当前槽位参数」访问器。
- 验证：selftest 723 项、浏览器 301 项（regress 62 含 5 项材质面板断言）全过。

## [1.22.3] — 2026-11-24

按反馈重做材质/背景，并加入自定义材质弹窗（参考 ChemBlender 的 Principled BSDF 思路）。

- **玻璃不再是「虚」的半透明球**：v1.22.2 用 `transmission 0.6 + alpha 0.62` 双重透明，
  球失去实心高光和清晰折射边。改为**真玻璃**：`transmission=1 / roughness=0.02 / ior=1.5 /
  thickness=1.2 / opacity=1 / transparent=false`（alpha 只在自定义里显式要半透明时才开）。
  build 与就地切换统一走 `applyLookToMat()`，切回实心时 transmission/transparent/opacity 全部复位。
- **默认背景由纯白改为浅蓝灰径向渐变**（`#e9eef6 → #c3d0e0`）：纯色白底透射后还是白，
  看不出玻璃折射；渐变底色给出折射内容与对比。实测截图：透过碳环能看到后面的键，边缘高光清晰。
- **plastic / metal 参数微调**：塑料更哑光（roughness .42 / clearcoat .06），
  金属更明确（metalness .90 / roughness .18）——三档差异一眼可辨。
- **新增「自定义…」材质档**：GUI 下拉第 4 项，弹窗里 8 个滑块实时显示数值
  （粗糙度 / 金属度 / 透射 / 折射率 / 厚度 / 清漆 / 高光 / 不透明度），带「恢复默认 / 取消 / 应用」；
  参数存全局 `state.customLook`，应用时同步到 `ATOM_LOOKS.custom` 并就地更新所有材质。
  弹窗沿用输出弹窗的遮罩/Esc/取消关闭机制。
- **测试稳定性**：`run_browser_regress.mjs` 在每两个回归脚本之间把 CDP page 重置到 about:blank。
  此前连续跑时偶发某段 boot 失败、项数莫名少 2（单独跑全过）——页面状态污染，已消除。
- 验证：selftest **722 项**全过；浏览器 **299 项**全过
  （regress 60 含 3 项材质/弹窗断言 + features 97 + ms_crystal 51 + bz_kpath 61 + 2d_cif 24 + animation 6）。

## [1.22.2] — 2026-11-23

- **原子质感 5 种精简为 3 种**（用户反馈「一些分子的材质差异不大」）：
  保留 **塑料**（哑光实心）/ **金属**（反光实心），删除 glossy / steel / pearl
  （三者与 plastic/metal 只差 roughness/clearcoat 的百分之几十，大体系并排时肉眼难辨），
  新增 **玻璃/水晶**：`transmission 0.6 + ior 1.45 + alpha 半透明 0.62 + clearcoat 1.0`，
  颜色沿用当前配色 → 有色玻璃。GUI 下拉改为中文（塑料 / 金属 / 玻璃/水晶）。
  - 只走透射（transmission）对小球不显眼（透到的是背景纯色）—— 叠加 alpha 半透明后
    相邻原子/键能直接透出来，「玻璃」观感才成立；实测截图确认透过碳环能看到后面的键。
  - `updateAtomLook` 就地切换时**必须复位** `transparent/opacity`（从玻璃切回实心时残留会继续透）。
  - 兼容：旧分子设置里存的 `atomLook:'steel'` 等已删的值会回落到 `plastic`（fallback 已有）。
- 顺带把 `updateAtomLook / updateAtomColor` 暴露到 `__viewer`（GUI onChange 一直用它们，
  调试脚本此前调不到会静默失败）。
- selftest 新增 4 项材质断言（三种键、玻璃参数、实心档无透射、默认值）→ **720 项**全过；
  浏览器 regress 57 + features 97 全过。

## [1.22.1] — 2026-11-23

顶栏 UI 改版：结构导出与出图/动画都收进两个下拉按钮，参数走弹窗，右侧面板回收空间。

- **顶栏去掉「分子 / 晶体 Web 查看器」标题**，左侧第一个就是 `＋ 添加文件 ▾`。
- **新增 `导出 ▾`**：把正在显示的结构写成文件，条目由 `io/writers.js` 注册表**动态生成**
  （当前结构有晶胞时 7 项含 POSCAR/CIF，无晶胞时只出 xyz/pdb/mol2/gro/crd），点一下直接存盘。
- **新增 `输出 ▾`**：把「出图」与「多帧动画」合并成一个入口，只列**动作**
  （渲染图片 / 录制 WebM / 导出 GIF / 导出 PNG 帧序列），需要设参数的一律弹窗：
  图片弹窗（分辨率 / 图片格式 / JPEG 质量 / 出图范围 / 背景透明）、动画弹窗（尺寸 / fps / WebM fps / 抽帧步长）。
  点遮罩空白或 Esc 关闭，取消即放弃。
- **右侧面板回收**：删除「出图 Export」文件夹（含「多帧动画」子文件夹），
  腾出的空间给分子/晶胞/对称性等面板；`refreshExportUI` 改为同步弹窗内的原生控件。
- **修：右侧面板压住顶栏**。lil-gui 默认 `position:fixed; top:0`，会盖住顶栏右半（状态栏被挡）。
  改为 `top:46px`、`max-height:calc(100vh - 46px)`，并把它的 `z-index` 从运行时的 1001 压到 19
  （低于顶栏 20 / 下拉 30 / 弹窗 60），否则下拉菜单与弹窗会被面板遮挡。
  注意 lil-gui 的样式是运行时注入的，覆盖必须带 `!important`。
- 兼容：`U.exportFmtCtrl / U.exportModeCtrl / U.exportQualityCtrl` 仍指向弹窗里的对应元素
  （旧回归脚本的 `domElement.querySelector('select')` 取法继续有效）。
- 测试：regress 新增 5 项顶栏/下拉/弹窗断言（57 项）；修 regress_features 一处**偶发**时序
  （插入分子后固定等 300 ms 不够，连续跑多脚本时会拿到 views=1，改为轮询等待）。
  浏览器合计 **296 项**全过。

## [1.22.0] — 2026-11-23

- **结构导出扩展到 7 种格式**（与「支持加载」的格式对应）。走既有的 `io/writers.js` 注册表，
  右键菜单自动生成「结构 → …」各项，新增格式不必改 GUI：
  `XYZ` / `VASP POSCAR` / `CIF` / `PDB` / `Tripos MOL2` / `GROMACS GRO` / `CHARMM CRD`。
  - **POSCAR**：缩放 1.0、按元素分组、`Direct`（分数坐标；奇异晶胞自动回退 `Cartesian`）
  - **CIF**：`P 1` + 晶胞参数 + 分数坐标（不做对称展开）
  - **PDB**：严格固定列 + `CONECT`（多键按重复行，Jmol 兼容约定 → 读取器能还原键级）
  - **MOL2**：原子 + 键 + 键级（芳香记 `ar`）
  - **GRO**：固定列宽、坐标单位 nm、正交 3 值 / 三斜 9 值盒
  - **CRD**：CHARMM 宽松文本
  - 有晶胞的格式在无晶胞时自动不出现（`supports` 判据）；无键信息的文件不写键块
- **修 `structureContext()` 取第 0 帧的问题**：多帧文件导出拿到的是第一帧，而不是**正在显示的帧**。
  改为按 `molDispFor(active).frameIndex` + `frameAtoms()` 取当前帧（`ctx.frameIndex` 一并给出）。
- 验证：selftest 新增 **18 项** round-trip（写 → 用自家读取器读回 → 比对原子数/元素/坐标/晶胞/键），
  含三斜 GRO 的 9 值盒与 PDB/MOL2 的键级还原；regress 52（+2：7 种格式都在注册表且产出非空）、
  regress_features 97（+1：多帧导出取当前帧）。
  浏览器合计 **291 项**全过，纯 Node **716 项**全过。

## [1.21.21] — 2026-11-23

- **首次跑通全部浏览器（CDP）回归**，并修掉它们抓出的 2 个真 bug：
  - `clearAll()` 只重置了 `p.molDisp` / `molCube`，**漏了窗口级 `p.disp`** → 「清空全部」后再载入
    结构会沿用上一个的 `showBZ=true`（默认应关）、`bzScale`/`kLattice` 等也是上一个的值。
    改为原地 `Object.assign(p.disp, PANE_DISP_DEFAULTS)`（保持引用，lil-gui 的代理对象不能换）。
  - `refreshBZUI()` 从不把 `bzScale` 作用到相机（`setOverlayZoom` 只在「打开 BZ」那一次调过）→
    切子窗口后小窗缩放不跟随该窗口的设置、程序改 state 也不生效。补上 `if (state.showBZ) setOverlayZoom(state.bzScale)`。
- **新增一键脚本 `tools/run_browser_regress.mjs`**：自动起静态服务器（python，没有则用 node 内置）
  + 无头 Edge/Chrome + 等 CDP 就绪 + 串行跑全部 + 清理；端口被占用则复用。
  支持只跑其中一个、`--keep` 保留服务排查。汇总区分 PASS / FAIL / SKIP。
- `regress_wrap_perf.mjs` 缺大夹具时改为打印 `SKIP` 并 `exit 0`（此前用 2，与「有失败」同码）。
- 修两处**过时断言**（功能已演进，测试没跟上）：`regress_features` 里「强制键型」的 6 项
  （v1.21.17 已移除该下拉，`applyBondStyle` 的规范化由 selftest 覆盖）；
  `regress_ms_crystal` 里「无晶胞 → 信息区整块隐藏」（v1.21.x 起信息区置顶常驻并给出「无晶胞」提示）。
- **实测结果**：regress 50 + features 96 + ms_crystal 51 + bz_kpath 61 + 2d_cif 24 +
  animation 6 = **288 项全过**；wrap_perf 缺夹具 SKIP。
- 纯 Node 回归同样全过：check_syntax 91 / check_refs 0 / selftest 698 / verify_geometry 13 /
  verify_point_group 78 / verify_group_theory 51 / verify_pointgroup_files 12。

## [1.21.20] — 2026-11-23

- **倒空间小窗也改用轨迹球**（此前仍是 OrbitControls 的 turntable，垂直只到 180°）。
  `setOverlayPlanar(false)` 与 `makeControlsFor` 都不再启用内置旋转，三维 BZ 与主视图一致可无限翻滚；
  二维 BZ 仍锁死俯视（平面内转动由 `panes.js` 的 `planarDrag` 负责，这是刻意的）。
- **修「倒空间内拖动会把分子一起转」**：轨迹球之前只排除 gizmo widget，不知道指针是否在倒空间小窗内，
  所以在小窗里拖会去转主视图。新增 `panes.isPointInOverlay(x,y)`，轨迹球按**指针所在区域**选相机：
  小窗内 → `overlay.camera` + `overlay.center`；其余 → 活动子窗口的相机 + `controls.target`。
  验证（真实 three 对象）：只转小窗 30 帧，主相机位移 0、up 变化 0；小窗累计转角 360°（可翻过头顶）。
- **修事件绑定顺序**（`main.js`）：`bindGizmoNav` 原先比 `bindPanePointer` 先注册，两者都在 window
  capture 阶段按注册顺序执行 —— 分屏时按下瞬间 `session.active` 还是旧窗口，会拿错矩形判断区域。
  改为先 `bindPanePointer`（切窗口）再 `bindGizmoNav`。
- 验证：check_syntax 90 / check_refs 0 / selftest 698 / verify_geometry 13 / verify_point_group 78 全过。

## [1.21.19] — 2026-11-23

- **主视图改为轨迹球旋转（可无限翻滚）**，做法借鉴 PyMOL 的 *virtual trackball*。
  - 背景：OrbitControls 是 turntable 模型，用球坐标 `(phi, theta)` 绕固定「上」方向转，
    `phi∈[0,π]` 只有 180° 行程 —— 向上翻到头就再也转不动（`theta` 是周期量所以左右无碍）。
  - 主流分两派：**PyMOL 默认 virtual trackball**（可无限翻滚）；VESTA / Chimera 默认 turntable（180° 限制）。
  - 实现：新增 `view/arcball.js`，用**增量式四元数**绕相机自身的右轴/上轴旋转
    （水平拖绕上轴、垂直拖绕右轴，`up` 跟着转 → 无极点）。
    没有用 Shoemake 的绝对位置 arcball：那种要把屏幕点投到虚拟球，拖出画布后球外映射会饱和、转着转着就停。
  - 接线：主视图 `controls.enableRotate = false`（左键交给轨迹球），倒空间小窗保持不变；
    `bindings.js` 在空白处左键拖动时接管（gizmo widget 上仍走原逻辑）。
  - 「重新取景 / 点坐标轴球对齐」会把 `up` 复位成世界 +Z（翻滚后回到标准朝向）。
  - 代价：翻过头顶后画面会倾斜/颠倒 —— 这是翻滚的固有观感。
  - 数学验证：连续向上拖 200 帧累计 720°（可无限）、单步位移恒定无跳变、`up` 保持单位向量。
- 删掉 v1.21.18 试过的 `crossPoles` 补丁（`phi` 层面打补丁不可行，已由轨迹球取代）。

## [1.21.17] — 2026-11-23

全代码审核（io/geom/view/app/ui 四路并行 + 人工验证每条结论），修复 16 项 + 移除 1 个冗余控件。

### 会崩或静默产生错误数据（严重）
- **BMP 导出**（`io/image_codec.js`）：行填充写成 `(w*3)%4`，正确是 `(4-w*3%4)%4`。
  w=1/2 时写越界抛 RangeError，w=3 时每行少 2 字节 → 图像斜切。
  顺手抽出 `encodeBMPBytes(data,w,h)` 纯函数（不依赖 Blob，可在 Node 单测）。
- **MDL V2000 计数行**（`io/mol_reader.js`）：用 `split(/\s+/)[0]` 取原子数，
  而原子数 ≥100 时这一行常写成 `100101`（中间无空格）→ 被读成"声明 10 万个原子"并拒绝文件。
  改为固定列 `slice(0,3)/slice(3,6)`（非标准写法才回退 split），100/101/250 原子实测通过。
- **点群误判**（`geom/point_group.js`）：阶数枚举没有几何约束，
  弯曲 0.12 Å 的 CO2 被判成 **C16v**、单边弯 0.3 Å 判 **D16h**（三原子分子不可能有 16 重轴）。
  根因：22.5° 旋转的弧位移 0.047 Å < tol，被当成合法操作。
  新增 `maxShellCount()`：**n 重轴要求某个垂直壳层至少有 n 个原子**（2 个原子撑不起 C3+），
  枚举上限按壳层收紧。修后弯曲 CO2 → C2v（物理正确），苯 D6h / SF6 Oh / C60 Ih 不受影响。

### 功能/状态错误
- **切子窗口后两个视图同时响应拖动**（`view/panes.js`）：`setOverlayFocused(false)` 在
  `session.active = pane` 之前调用，它按 `p === session.active` 逐个设 enabled，
  把刚禁用的旧窗又启用了。调整顺序。
- **切「分子来源」后视图不更新**（`app/actions.js`）：lil-gui 先写 `state.molCube` 再调 onChange，
  所以 `pane.molCube === i` 恒真、走早退分支，`st.molGroup` 仍指向旧分子
  （对称元素/显示开关作用在旧分子上）。新增 `retargetActiveMolecule()` 轻量重指（避免大体系全量重建）。
- **关闭子窗口不停播放定时器**（`app/actions.js`）：timer 继续引用已销毁的 cube。
  新增 `hooks.stopAllPlay`，closePane 先停。
- **跨窗口播放改错窗口**（`app/actions.js` + `view/panes.js`）：`gotoFrameForCube` 用
  `session.active` 的 molDisp，切窗口后会改新窗口的帧或静默失效。加两道防线：
  切窗口停旧窗播放（`hooks.stopPanePlay`）+ 分子不在活动窗口时直接返回。
- **对称性锁定时关周期性**（`ui/gui.js`）：`clearCubeCell` 返回 false（拒绝）被忽略 →
  勾选框已取消、晶胞却还在。现在回滚勾选并刷新面板。
- **同名文件下拉互相覆盖**（`app/store.js`）：`o[c.name] = i` 后者覆盖前者，第一个永远选不到。
  重名加序号后缀（value 仍是索引）。`gridOptions` 同样修。

### 资源泄漏（GPU / 内存）
- **等值面材质从不释放**（`view/isosurface.js`）：只 dispose geometry，
  每次改阈值/数值来源都新建 `MeshPhysicalMaterial` 而不回收 → GPU 内存持续增长。
  抽 `dropMesh()` 统一释放 geometry + material（主网格与周期镜像共享材质，只释放一次）。

### 界面显示不同步
- **BZ 面板控件切窗不回填**（`ui/gui.js`）：原胞盒/格型/显示 k-path/标签/缩放是子窗口级设置，
  切窗后显示旧值。存入 `U.bzXxxCtrl` 并在 `refreshBZUI` 统一 `updateDisplay`。
- **周期性镜像输入框不回填**（`ui/widgets.js`）：`addRangeRow` 返回纯 DOM（无 `updateDisplay`），
  切分子后仍显示上个分子的镜像范围。给它挂 `updateDisplay()` 并在 `refreshMolPeriodicUI` 调用。

### 结构与工具
- **`inv3` 重复实现**：`geom/linalg.js` 与 `io/symmetry.js` 各一份，且前者缺 `isFinite`
  （NaN 矩阵会返回 NaN 而非 null）。合并到 linalg 并补检查（io 层已普遍依赖 geom）。
- **特征表缓存**：`characterTable()` 对程序生成的无限族结果做缓存，避免 GUI 每次 refresh 重算。
- **`check_refs.mjs` 误报**：用 strip 后的 `lines[li]` 索引查未 strip 的 `rawLines[li]`，索引错位；
  且方法定义 `foo() {},` 的 tail 从 `(` 之后开始（形如 `) {},`）没被排除。两处都修。
- **移除「键型」下拉**（v1.11.0 遗留）：键型一律按文件/距离判据，`applyBondStyle`
  保留为规范化函数（order 钳 1..3、type 默认 solid）。

### 验证
纯 Node 回归全过：check_syntax 90 / check_refs 0 / selftest 698 / verify_geometry 13 /
verify_bz_bounds / verify_bz_fold 1089 点 / verify_point_group 78 / verify_group_theory 51 /
verify_pointgroup_files 12。
`regress*.mjs`（浏览器 DevTools 类）需 Chrome 实例，当前环境无浏览器未运行。

## [1.21.16] — 2026-11-23

- **新增真实结构点群回归** `tools/verify_pointgroup_files.mjs` + `atest/pointgroup/`：12 个结构
  文件覆盖 `D∞h / C2v / C3v / D3h / D3d / D5d / D6h / Td / Oh / Ih`（含 D3d/D5d/Ih 等非晶体学群），
  全部 12/12 通过。来源：RCSB 理想配体几何（苯/水/氨/CO₂，`ligands/download/{CCD}_ideal.sdf`）
  + 按标准几何构造（甲烷/SF₆/BF₃/PCl₅/立方烷/乙烷/二茂铁）+ `c60.pdb` 转换。
  目录内含 README 记录每个文件的来源、键长与期望点群。
  （PubChem PUG REST 在本机 TLS 握手失败 exit 35，故改用 RCSB；RCSB 的 `CH4`/`SF6`/`BFR`/`CUB`
  实际指向别的配体，这几个分子改用构造几何。）
- C60 判定保持 ~130 ms（已从 423 ms 提速 3.3×）。本轮试过的两个方向**均无效**并已回滚：
  ① `candidateOrders` 用「sin 比值查表」替代 `asin` —— 实测 23 次内层比较比一次 `asin` 更贵（240 ms）；
  ② 抽样 n/12 个同元素原子 —— C60 的 C5 轴只有特定几只原子能反推出正确阶，抽样会漏（判成 Th/96 操作）。
- 验证：check_syntax 90 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 78 + verify_group_theory 51 + verify_pointgroup_files 12 全过。

## [1.21.15] — 2026-11-23

- **分类开关改按「对称元素」而非「操作」**：开关名字只保留元素类名（`C2` / `σ` / `S3`…），
  不再显示操作数；每根轴 / 每个面一个开关，与画面实际画出的元素一一对应。
  新增 `summarizeElements(els)`（纯函数）：按元素类汇总，每根轴只计一次。
  苯：24 个操作 ↔ **19 个元素**（`1×C6 1×S6 1×C3 1×S3 7×C2 1×i 7×σ`）；
  C60：120 个操作 ↔ **63 个元素**（`6×S10 10×S6 6×C5 10×C3 15×C2 1×i 15×σ`）。
- **信息区新增两行**：「对称元素数」+「元素组成」，与「显示对称元素」下的开关逐项对应
  （紧跟在「对称操作数 / 操作构成」之后）。
- `verify_point_group.mjs` 70 → **78 项**（元素汇总：总数/组成/按阶排序/开关集合==元素集合）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 78 + verify_group_theory 51 全过。

## [1.21.14] — 2026-11-23

- **根本上修「不受控制的对称元素」**（如苯出现无法开关的 S3）：
  根因是**两套分类逻辑**——`summarizeOperations`（GUI 开关来源）按「操作阶」分类，
  而 `symmetryElements`（实际绘制）按「转角反推」分类。S3 的操作阶是 6，于是被并进 S6：
  开关显示「S6（4）」，画面上却是 S3×1 + S6×1，S3 无人可控。
  解决：抽出**唯一**分类入口 `classifyOperation(M)`，两处共用（proper 用「最小 m 使 Mᵐ=I」、
  improper 用「转角反推 360k/n=θ」、反演按 trace=−3 与镜面区分）。苯现在有独立的 S3（2）/S6（2）。
- **新增不变量回归**：5 个分子（苯/C60/H2O/CH4/SF6）的每个元素 label 必须存在于开关集合中，
  锁住这类"两处分家"的回归。
- **C60 镜面看不清**：15 个半透明方片叠成一团淡蓝。改为每个镜面加**不透明边框**
  （EdgesGeometry，只画外框 4 边）+ 填充不透明度按镜面数递减（>8 个用 0.10、>4 用 0.16、否则 0.24）。
- 开关提示改为说明「N 个对称操作」，并注明每根轴/每个面只画一个（元素数可少于操作数）。
- `verify_point_group.mjs` 64 → **70 项**。
- 验证：check_syntax 90 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 70 + verify_group_theory 51 全过。

## [1.21.13] — 2026-11-23

- **修对称元素分类错误**（三个独立 bug）：
  ① 反轴 order **硬编码为 2** → 所有 S6/S10 被标成 S2（C60 曾出现 16 个"S2 轴"）。
     改为由 improper 操作旋转部分转角解 `360k/n = θ` 的最小整数 n（S10³ 的 108° 正确得 n=10，
     直接 `round(360/108)=3` 会错标成 S3）。
  ② proper 旋转用 `round(360/转 角)` 求阶 → **C5²（144°）算出 `round(2.5)=3`**，5 条 C5 轴被误标成
     C3（C60 曾显示 19 个 C2、15 个 C3）。改用「最小 m 使 Mᵐ=I」求阶。
  ③ 轴去重按坐标取整到 1e-3 → 同一轴的两个操作浮点噪声分家。改为按**方向夹角**去重（1e-2 ≈ 0.6°）。
  修后 C60 元素精确为 i×1 / C2×15 / C3×10 / C5×6 / σ×15 / S6×10 / S10×6。
- **分类开关不再列 E**：恒等操作没有可视化元素，`rebuildSymElemCtrls` 跳过 `type==='E'`。
- **C60 再提速**（423 → 约 140 ms）：
  - 新增 `candidateOrders()`：由「参考原子到同元素原子的弦长」反推该轴**可能**的旋转阶，
    不再盲试 n=2..maxN（无效轴的候选列表通常为空，直接跳过）。只对 ≥40 原子且球形体系启用。
  - 判定按钮先刷「点群判定中…」再计算（`setTimeout 16ms`），避免点击后短暂无响应。
  - 状态栏去掉无意义的「几何类型」字段。
- `verify_point_group.mjs` 55 → **64 项**（C60 元素分类计数 7 类 + 无 S2 + 无 E）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 64 + verify_group_theory 51 全过。

## [1.21.12] — 2026-11-23

- **对称元素分类开关改按「操作构成」动态生成**：不再是固定的轴/镜面/反演/反轴 4 类，
  而是判定后按 `summarizeOperations()` 的每类逐项生成（C60 → `E / C2 / C3 / C5 / i / σ / S6 / S10` 共 8 项，
  名字带数量如「C5（24）」）；状态存 `cube.pointGroupState.elemShow`（按分子保存），默认全显示。
  `filterSymmetryElements()` 改为按操作标签 map 过滤；`symmetryElements()` 的元素新增 `label` 字段。
- **点群判定提速**（C60 从 423 ms → ~170 ms；普通分子 1.5–5 ms）：
  ① 候选轴去重改哈希、`grid` 改数值 key（省字符串拼接）；
  ② **弦长必要条件预筛**：旋转/镜面保持距离，`2r·sin(θ/2)` / `2|p·n|` 必须出现在原子对距离表中
     （O(log n) 二分），只对「≥40 原子且球形」体系启用（小体系与畸变团簇会被误杀）；
  ③ **三原子和按几何自适应**：只有球形（cubic/icosahedral）体系才需要——C60 的五边形偏移轴
     （h=±1.55，不在过球心平面）、SF6 的 C3 轴（3 个 F 之和）才需要；其它点群用 ~950 个轻量轴即可。
     非球形体系因此快一个量级。
- `verify_point_group.mjs` 55 项全部通过（含 C60 Ih/120、畸变 CH4 Td、30 原子团簇无假操作）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 55 + verify_group_theory 51 全过。

## [1.21.11] — 2026-11-23

面板排版与信息细化：
- **「启用周期性」稳定占首位**：改 `insertBefore(firstChild)` 逆序插入，确保它在「周期性与对称性」
  下第一个（appendChild 只移到末尾，若 `$children` 有其它节点就排不到第一）。
- **「对称性」信息区置顶**：`intoSym` 改为无条件 `appendChild`（原来 `parentNode !== symKids`
  会跳过已在本容器的元素，导致位置由 add 顺序决定、信息区不一定在开头）。
- **对称元素分项开关加缩进**：新增 `.symElemRow` 样式（`padding-left:20px`），视觉上作为
  「显示对称元素」的子项。
- **「对称操作」→「对称操作数」并列出构成**：新增 `summarizeOperations()`，按操作阶统计
  各类数量，如 C60 → `1×E 15×C2 20×C3 24×C5 1×i 15×σ 20×S6 24×S10`。
  阶数用「最小 m 使 Mᵐ=I」求——用转角 `round(360/deg)` 会把 C5²(144°) 算成 C2、S10³(108°)
  算成 S3；反演 i 的阶也是 2，必须按 trace=−3 与镜面区分。
- **删除「几何类型」显示**：`classifyGeometry` 的 1e-3 阈值下，0.02 Å 级畸变即判 asymmetric，
  对真实优化结构大多无意义（仍保留函数用于线性判定内部使用）。
- `verify_point_group.mjs` 46 → **55 项**（操作构成：H2O 4 个、C60 各类计数）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 55 + verify_group_theory 51 全过。

## [1.21.10] — 2026-11-23

- **「启用周期性」上提到顶层**：从「晶胞与盒子」子面板移到「周期性与对称性」顶层（最前一项）；
  未勾选时整个「晶胞与盒子」子面板 `display:none` 完全收起，不再留空行。
  `refreshCellUI` 的显示条件改为 `has && CE.enabled`。
- **对称元素按类型分项开关**：勾选「显示对称元素」后出现 4 个分项（轴 Cn / 镜面 σ / 反演中心 i / 反轴 Sn），
  默认全显示；每项独立控制，`buildSymmetry` 按 `filterSymmetryElements()` 过滤（纯函数，便于测试）。
  state 新增 `showSymAxis/showSymMirror/showSymInv/showSymRotor`（分子级，随分子保存）。
  这些开关挂在「对称性」面板（与周期性无关），切分子时手动 `updateDisplay()` 同步。
- `verify_point_group.mjs` 40 → **46 项**（类型过滤：默认全显示/关某类/全关为空）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 46 + verify_group_theory 51 全过。

## [1.21.9] — 2026-11-23

按 libmsym 的办法重构特征表为**混合策略**：
- **多面体群硬编码查表**：静态表 20 → **22 张**，从 libmsym（MIT）源码移植 Oh 表，
  并用 g 表示 × Au 直积构造 Ih 表；两者均通过「Σdim²=群阶 + 行正交」自检。
  至此 Td/Oh/Ih 等主要多面体群全部可用（T/Th/O/I 仍暂缺）。
- **无限族程序化生成**：新增 `geom/ct_generate.js`，按 n 实时生成 Cn/Cnv/Cnh/Dn/Dnh
  的特征表（Cn 用 exp(2πikj/n)，Cnv/Dn 按 n 奇偶分镜面类，Cnh/Dnh 用直积）。
  每张生成表都经 `verifyGeneratedTable()` 正交自检，不通过则返回 null。
  `characterTable('C9')` / `D7h` 等未预存的群现在也能得到表（n≤24）。
- `characterTable()` 统一入口：静态优先，名字形如 C5v/D7h 且静态未收录 → 生成。
- `verify_group_theory.mjs` 39 → **51 项**（Oh/Ih + 6 个程序生成群 + 混合接口）。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 40 + verify_group_theory 51 全过。

## [1.21.8] — 2026-11-23

- **倒空间关闭时彻底收起小窗**：`scene.renderAll` 加 `state.showBZ` 条件——关闭时不再清屏/不占
  左上角区域（此前只隐藏 group 但仍清屏，会遮挡主画面）；`panes.inOverlay` 同样检查 showBZ，
  避免鼠标作用在隐形小窗上；GUI 关小窗时释放 overlay 焦点，主画面拖动立即恢复。
- **特征表扩充 17 → 20 张**：新增 C5 / D3h / D2d（C3h 构造未过正交自检，不收录）。
- **点群判定提速 11×**：C60 从 **4.2 s → 0.4 s**（仍正确判 Ih / 120 操作）。
  瓶颈是 9222 个候选轴 × ~76 个操作 = 70 万次验证；修法：
  ① 轴生成去重改哈希 key（原 O(n²) 线性扫描）；
  ② `quickOpCheck` 采样 8 个原子做预筛，完整验证从 70 万次降到 120 次；
  ③ **轴级预筛**：试镜面 + 一个 n 重旋转，都不成立就跳过整轴（注意必须含镜面，
     否则纯镜面轴被跳会让 H2O 从 C2v 掉成 C2）。
- 验证：check_syntax 88 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 40 + verify_group_theory 39 全过。

## [1.21.7] — 2026-11-23

- **特征表（Character table）**：新增 `geom/character_tables.js`，收录 17 种常见点群
  （C1/Cs/Ci/C2/C3/C4/C6/C2v/C3v/C4v/C2h/D2/D3/D2h/D3d/D4h/Td）的标准特征表，
  每张表经「Σdim²=群阶」+「行正交」双重自检；`parseChar()` 支持实数与 a+bj 复数特征标。
  对称性面板在无晶胞且已判定时显示当前点群的特征表（含不可约表示名、各类操作数与特征标）。
  ⚠ Oh / Ih 特征表暂未收录（手写数据未通过正交自检，不放入错误数据）。
- **子群选择**：新增 `geom/subgroups.js::selectSubgroup()`：从当前点群的操作集按几何筛出子群操作，
  用判定树验证；Td→T/C3v/C2v/C3、D6h→C6/C2v/Cs 均验证通过。
  复杂降阶（如 D6h→D3h）为近似筛选并明确提示。选子群后对称元素按子群重绘。
- GUI：对称性面板加「子群选择」下拉（选项按当前点群动态刷新）+ 特征表只读 DOM。
- 新增 `tools/verify_group_theory.mjs`（36 项）：17 张表自洽、复数解析、行正交、子群选择。
- 验证：check_syntax 89 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 40 + verify_group_theory 36 全过。

## [1.21.6] — 2026-11-23

点群识别补齐 libmsym 的 18 种类型（消除差距）：
- **补 K/Kh 球对称群**：单原子现在返回 Kh（此前返回 null），与 libmsym `MSYM_POINT_GROUP_TYPE_K/Kh` 对齐。
- **取消 n 硬上限**：默认 maxN 8→16、显式上限 12→24（libmsym 无硬编码上限，由操作阶数决定）。
- **Sn 判据改为 libmsym 逻辑**：从"反轴转角必须等于 180/n"改为"存在反轴(s != NULL) 且无 σv/σh"，
  反轴阶数由 S_n 转角推导；补 D2d 特例（C2 主轴 + 垂直反轴 → 换反轴为主轴）。
- 导出 `classifyPointGroupTree()` 便于用纯操作矩阵验证分类分支（无需构造真实分子几何）。
- `verify_point_group.mjs` 37 → **40 项**：S4/S6 操作集（Sn 分支）+ 单原子 Kh。
  S4/S6 用操作矩阵验证（真实 S4 分子几何极罕见，spglib 实测常见"候选"多为 D2d/D3d）。
- 验证：check_syntax 85 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 40 全过。

## [1.21.5] — 2026-11-23

- **弃用 32 种晶体学点群表，改判定树直接推导点群名**：用户指出晶体学表无法覆盖非晶体点群。
  `classifyPointGroupTree()` 按操作结构走标准判定树：
  ① 按方向归并真旋转轴 → 最高阶 n；
  ② 轴结构判多面体群（6×C5→I/Ih，3×C4+4×C3→O/Oh，4×C3→T/Td/Th）；
  ③ 主轴族按垂直 C2 / σv / σh / S2n 分 Dnh/Dnd/Dn、Cnv、Cnh、Sn、Cn；
  ④ 无主轴按 i / σ 分 Ci/Cs/C1。
  这样 Cn/Dn/Cnv/Dnh/Dnd/Sn 无限族全部自然覆盖（C5/C7/D5d/D7d/Ih），无需任何 finite 表。
- 删掉 `PG_TABLE`（spglib 32 项）；`signature` 仍返回供调试，但不再参与判名。
- 多面体群判据改用**轴结构**而非 `geometry.spherical`（后者受 0.02 Å 级畸变影响会把 CH4 错判 C3v）。
- `verify_point_group.mjs` 32 → **37 项**（新增 D5h/D7h/D5d/D7d 非晶体学群；修正早先把平面环误标 C5 的测试构造）。
- 验证：check_syntax 85 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 37 全过。

## [1.21.4] — 2026-11-23

- **修 C60 错判为 Th/Tm（应为 Ih）**：根因有两层：
  ① `signatureFromOps` 把 C5(72°/144°) 真旋转误归进 C2 桶、S10(36°/108°) 误归进 S6 桶，
     签名虚高成 `[0,0,44,15,1,1,39,20,0,0]`；改为用 `acos((tr±1)/2)` 统一反推 proper/improper
     转角，非晶体学高重旋转归入"其他"槽。
  ② **Ih 不在 spglib 的 32 种晶体学点群表里**（5 重轴非晶体学），最近邻只能落到 Th；
     新增 I/Ih 特判：检测到 ≥12 个 C5 操作且几何为球陀螺 → I，有反演/镜面 → Ih。
  C60 实测：**Ih，120 个操作**（tol 0.02–0.1 稳定），与文献一致。
- `verify_point_group.mjs` 27 → **32 项**（新增 C60：原子数/点群/操作数/C5 轴/反演中心）。
- 验证：check_syntax 85 + check_refs 0 + selftest 698 + verify_geometry 13 + verify_bz_bounds
  + verify_bz_fold + verify_point_group 32 全过。

## [1.21.3-hotfix] — 2026-11-22

- **修页面初始化失败**（v1.21.3 引入）：
  ① `state.js` 加 `showSym` 时把同行的 `cellColor` / `cellRadius` 吞进行尾注释 →
  `state.cellColor` 为 undefined，GUI 初始化晶胞颜色控件时崩；
  ② `view/molecule.js` 调用了 `buildSymmetry()` 但**没 import** → 模块求值期 ReferenceError。
  两处都已修复，并做了 CDP 无头浏览器验证（`__viewer` 就绪、104 按钮、状态栏 v1.21.3）。
- **新增 `tools/check_refs.mjs`**：静态检查「调用了别的模块导出的函数但本文件没 import」。
  `node --check` 只查语法，抓不到这类运行时 ReferenceError（v1.21.3 与更早的 `rebuildAll` 都是这类）。
  `node tools/check_syntax.mjs && node tools/check_refs.mjs` 应作为改动后的固定两步。

## [1.21.3] — 2026-11-22

- **对称元素可视化**：新增「显示对称元素」开关（分子点群判定后出现），把点群的对称元素画进
  当前子窗口：旋转轴 Cn（红橙双向杆 + 端部阶数标签）、镜面 σ（淡蓝半透明方片）、
  反演中心 i（金黄球）、反轴 Sn（淡紫）。按当前取景半径截成示意尺寸，中心在分子质心；
  per-pane 状态存 `pane.sym`，开关/切分子/切窗都不重建分子、不 frameCamera。
- `geom/point_group.js` 新增 `symmetryElements(result)`：由操作矩阵的 det/trace 与特征值方向
  提取元素；C2(180°) 的旋转矩阵对称、反对称部分为零，改用 (R+I) 的非零列求轴（否则丢 C2）。
- `verify_point_group.mjs` 22 → **27 项**（H2O 1轴+2镜面、CH4 3×C2+4×C3+6σ、苯 C6 轴与反演中心）。
- 验证：check_syntax 84 + selftest 698 + verify_geometry 13 + verify_bz_bounds + verify_bz_fold + verify_point_group 27 全过。

## [1.21.2] — 2026-11-22

以 libmsym（MIT，mcodev31/libmsym）为基准对标并修复点群实现：
- **修假操作 bug**：30 原子团簇在 tol=0.1 时曾产生 101 个假操作（D2 应 4 个）。
  根因是贪心原子匹配在松容差下单向误配 + 近似矩阵去重不足。
  改为 libmsym 式「置换签名 + 操作类型(det/trace)」去重，操作数在所有容差下稳定为 4。
- **容差分级**：默认 0.05 Å 且按原子数缩放（libmsym 多阈值 / PySCF `tol/√(1+n)` 思路）。
- **等价集约束**：仅把**空间重合**的同元素原子（<1e-4 Å）归为一组，操作只在组内置换；
  正常分子的对称等价原子不受约束（此前误按距离聚类拆散苯环，已修）。
- **几何预分类**：移植 libmsym `eigenvaluesToGeometry` 的 7 类（球/线性/平面规则·不规则/
  扁·长多面体/不对称），结果进判定与信息区显示。
- **对称化输出**：新增 `symmetrize()`（libmsym `msymSymmetrizeElements` 思路），
  GUI 加「↺ 按点群对称化」按钮，把畸变结构投影到最近高对称构型（实测苯畸变 0.02 Å → 校正 0.017 Å）。
- `verify_point_group.mjs` 15 → **22 项**（新增几何分类 3、对称化 2、大团簇假操作 2）。
- 验证：check_syntax 83 + selftest 698 + verify_geometry 13 + verify_bz_bounds + verify_bz_fold + verify_point_group 22 全过。

## [1.21.1] — 2026-11-22

- **非周期体系（团簇 / 分子）点群识别**：新增 `geom/point_group.js`（纯 JS，无 WASM/依赖），
  去质心 → 枚举候选轴（惯量主轴 + 原子和/差/叉 + 三原子和）→ 生成旋转/反轴/镜面/反演操作 →
  按元素+距离容差验证 → 统计 spglib 10 维 signature → 查表（BSD-3，32 种晶体学点群）。
  双原子与线性分子特判 C∞v / D∞h。
- GUI「对称性」面板：无晶胞时显示「⚙ 判定分子点群」按钮，结果按分子存 `cube.pointGroupState`，
  显示 Schoenflies/Hermann–Mauguin 符号、操作数、等价原子组；有晶胞时仍走 moyo-wasm 空间群。
- 新增 `tools/verify_point_group.mjs`（15 项）：H2O C2v、CH4 Td、NH3 C3v、苯 D6h、BF3 D3h、
  SF6 Oh、CO2 D∞h、CO C∞v、轻微畸变鲁棒性、元素等价性（CH3D 降级）等全过。
- 说明：不替换 moyo-wasm（3D 空间群继续用它）；点群与空间群互补，覆盖非周期体系。
- 验证：check_syntax 83 + selftest 698 + verify_geometry 13 + verify_bz_bounds + verify_bz_fold + verify_point_group 15 全过。

## [1.21.0-review2] — 2026-11-21

倒空间代码二次审计（结构/性能/排错）：
- **修 bug**：切投影重建 overlay 控制器后恢复二维俯视的 `camera.up=+Y`（否则视线与 up 共线、
  `lookAt` 退化），并统一走 `setOverlayFocused` 管理焦点；`camera.js ⇄ panes.js` 用 S 注入解耦，
  不引入循环依赖。
- **修 bug**：overlay group 默认 `visible=false`，`renderPaneFull`（出图）显式隐藏 → BZ 不进主画面/导出图。
- **修 bug**：`planKPath()` 几何推荐模式不再重复算 BZ/重复警告；`fracCell` 反算失败不再静默回退到
  prim 基（会写错 KPOINTS）而是令规划无效；`geometricHighPoints()` 用 `makeKToFrac` 复用逆矩阵。
- **修 bug**：二维 BZ 的 `firstBZ2D()` 现在直接填 `planes`（边中点 G=2M），不再依赖 fold_bz 从顶点序重建；
  `foldIntoBZ` 改为 `makeFolder(plan)` 工厂：预计算半空间+按 |G| 排序的平移表+memo，失败数可查并告警；
  实测折叠提速 **10.4×**（2.34ms→0.22ms/轮）。
- **修 bug**：切窗清理旧 pane 的原胞小盒（原来只清当前窗，旧窗残留）；overlay 拖拽按 pointerId 匹配
  （多指不串）；动画循环在无 BZ 时跳过 overlay.controls.update。
- **性能**：GUI 颜色/透明度走 `updateBZMaterial()` 轻量更新，不再重建几何+标签纹理；
  scene.js 复用已算的 rect，不重复 currentRects。
- 验证：check_syntax 80 + selftest 698 + verify_geometry 13 + verify_bz_bounds + verify_bz_fold 全过。

## [1.21.0-display-fold] — 2026-11-21

- **彻底解决"高分点画在 BZ 外面"的显示问题**：新增 `geom/fold_bz.js::foldIntoBZ()`，
  在**绘制时**把高分点 cart 加一个倒格矢折回第一 BZ（k-path 线段两端点同样折叠；BZ 是凸集，
  折回后端点连线也落在 BZ 内）。plan.points[].cart / fracCell 与 KPOINTS/JSON 导出**完全不改**——
  物理 k 点不变，只是把"同一 k 点的 BZ 内等价表示"画出来。
- `view/reciprocal_view.js` 的球/标签/线段全部走折叠；去重 key 用折叠后坐标（±k 等价只画一次）。
- 新增 `tools/verify_bz_fold.mjs`：2D/3D × 两个 CIF 目录共 **1089 个高分点，折叠前 34 越界 → 折叠后 0**。
- 验证：check_syntax 80 + selftest 698 + verify_geometry 13 + verify_bz_bounds + verify_bz_fold 全过。

## [1.21.0] — 2026-11-21

- **倒空间独立子窗口**：BZ/k-path 不再与实空间并排画在同一 group，改到一个**浮在活动子窗口左上角的
  独立小窗**（约 1/3 宽，`session.overlay`，不进 panes 列表 → 不参与分屏/标签/联动）。
  小窗有自己的相机与 OrbitControls、自己的坐标轴 a*/b*/c*（Z-up），鼠标在小窗内可自由旋转/滚轮缩放，
  移出即恢复主画面操作；BZ 归一到半径 1、以原点为中心，不再用 Å 偏移到晶胞旁边。
- **显示默认值统一**：三维/二维都默认**不显示**倒空间（`showBZ:false`），由「显示倒空间与k-path」开关点开。
  二维仍提示"当前结构为二维层状结构"，二维专用「按【2D / 3D】生成 BZ/k-path」两档开关保持。
- GUI：「并排偏移」移除，「示意缩放」改为小窗相机缩放，新增「⤢ 倒空间小窗复位视角」。
  渲染骨架 `renderAll()` 在主视口之后叠加渲染 overlay 视口；`refitAll()` 同步其投影。
- **修二维高分点越界**（LG006/007/018/022/047，越界量 0.5–1.1）：根因是 ASE 的 2D oblique / crect
  高分点表假设**约化胞 γ≤90°**，而 2DMatPedia 的 CIF 常给 γ>90°（如 LG007 γ=115.8°），
  直接套表 H/C/H₁、X/A₁ 落到 BZ 外。`planKPath2D()` 现在在 γ>90° 时先做合法基变换 b→−b
  （γ'=180°−γ），用约化胞算 BZ/高分点，`Bcell` 仍是原晶胞的倒格矢 → VASP 导出的分数坐标反算回原胞
  （实测误差 0）。全 73 个 layer CIF 从 61/73 → **73/73 无越界**。
- **修三维 LG007 C 点越界**（用户复核发现上一轮漏修；同属 unique-axis 约定问题）：
  HPKOT 的 mP 表要求 β 为钝角，而层状 CIF 常把斜角放在 γ（unique axis c）。
  `planKPath()` 在无 moyo stdBasis 时对 mP 做合法基变换：γ>90° 用 (a,b,c)→(a,c,b)，
  γ<90° 用 (a,b,c)→(a,c,−b)，都使 β 成钝角；BZ 不变、VASP 分数坐标反算回原胞（实测误差 0）。
  LG007 C 点 0.244 → 0，LG005（γ=73°）也降到边界。
- 3D hR 越界是纯 Node 扫描缺 moyo `stdBasis` 的假阳性；真实浏览器路径由 `regress_bz_kpath` 覆盖。
- **新增 `tools/verify_bz_bounds.mjs`**：2D/3D × 两个 CIF 目录全量越界断言（2D 73/73、3D kpath 28/29、
  3D layer 60/73）；剩余 2 个 aP 极端 c 轴约化越界（LG010/011）标为已知限制，11 个微小越界为理想点 vs 畸变胞。
- **二维 BZ 锁俯视视角**：按**实际采用的路径维度**（`plan.dim === '2d'`，不是结构是否二维）给倒空间
  小窗加约束：相机固定正俯视、up 改为 +Y（与视线 −Z 垂直，`lookAt` 不退化），只关闭 OrbitControls 的
  旋转（**平移与滚轮缩放保留**），**平面内转动改为左键绕小窗中心的转盘拖拽 → BZ group 的 rotation.z**
  （转角存在 `overlay.planarSpin`，group 重建不丢；中键平移仍走 OrbitControls）。
  切回三维路径恢复自由视角。约束写在 `scene.js::applyPlanarConstraint()`，
  投影切换重建控制器后仍生效；二维小窗只画 a*/b* 轴（c* 俯视时只是一个点）。
- ⚠ 第一版用 `minPolarAngle=maxPolarAngle=0.012` + `up=+Z` 模拟俯视，up 与视线几乎共线导致
  `lookAt` 退化、拖拽方向错乱；已改为上面的 up=+Y + 拖 group 方案。
- **修页面初始化崩溃**：`reciprocal_view.js` 的注释写成 `a*/b*/c*`，其中 `*/` 提前结束块注释，
  浏览器按 ES 模块解析直接 `SyntaxError: Invalid regular expression` → 模块加载失败 → 文件按钮全失效。
  改成 `a*、b*、c*` 并用新增的 `tools/check_syntax.mjs` 全量复核。
- **新增 `tools/check_syntax.mjs`**：把 .js 复制成临时 .mjs 再 `node --check`，强制按 ES 模块解析。
  直接 `node --check xx.js` 会按 CommonJS 解析，注释提前终止这类错误**不报**（本次就是因此漏过）。
- 验证：selftest 698 + verify_geometry 13 + check_syntax（77 文件）全过；按用户选择未启服务/浏览器，无头回归未跑。

## [1.20.0-code-review] — 2026-11-20

对称性与倒空间代码集中审查（不改物理约定、不改界面行为）：
- **性能**：`planKPath()` 标准模式不再白算一次 `firstBZ(Cbase)`（标准路径用的是原胞 `prim.C` 的 BZ，
  `Cbase` 的 BZ 只在几何推荐模式需要）；新增 `brillouin.makeKToFrac(B)` 预求逆，
  `planKPath`/`planKPath2D` 的所有高分点共享一次 B⁻¹（原来每点一次 `inv3`）；
  `firstBZ2D(C,{B})` 可复用已算好的倒格矢；`refreshBZUI()` 把 `detectLayer()` 结果传给
  `currentKPath({layer})`，一次刷新最多从 3 次全原子扫描降到 1 次。
- **结构**：`currentKPath()` 的 opts JSDoc 补齐 `dim`/`layer` 两个已有参数；2D plan 的 `Bcell: B` 显式化。
- **新增纯 Node 验证** `tools/verify_geometry.mjs`（13 项）：fcc 标准/几何推荐路径、BZ 体积守恒、
  `fracCell` 反算自洽、五种 2D Bravais 分类与平面 BZ、`makeKToFrac` 一致性、真空检测、BZ 的 B 复用。
- 验证：`selftest` 698 + `verify_geometry` 13 全过；全仓库 JS `node --check` 无语法错误。
  无头回归（bz_kpath / 2d_cif 等）按用户选择未跑（未启静态服务器/浏览器）。

## [1.20.0] — 2026-11-20

- **倒空间显示按维度分流**：显示开关统一叫「显示倒空间与k-path」，**二维/三维都由它控制**
  （三维默认开、二维默认关，均可手动切换）。三维结构不显示任何维度开关、恒按 HPKOT 生成；
  二维层状结构载入后状态栏提示「当前结构为二维层状结构（c 轴真空 …Å）…可在倒空间面板点
  『显示倒空间与k-path』打开」，并出现二维专用两档开关「按【2D / 3D】生成 BZ/k-path」
  （2D=平面 Bravais，3D=HPKOT）。
- **移除**原「维度 / 路径约定」三档下拉（`kpathDim`）与只读「维度检测」行；二维/三维的选择只通过上面的
  二维专用两档开关（`bzDimMode`）完成。维度自动判定沿用 `geom/dimension.js`（沿 c 轴最大无原子间隙），
  **只用于 k-path 生成与显示策略**，不再尝试层群判定。切换分子时按新分子的维度重设默认显示与开关显隐。
- 提示文本由 `applyBZDisplayForMolecule()` 返回、在 `rebuildAll()` 之后打：否则会被 `buildMolecule`
  的「分子：… 原子/键」状态覆盖（项目里踩过同类的坑）。
- **二维结构也支持「显示原胞（小盒）」**：`buildPrimitiveCell()` 不再因 `plan.dim === '2d'` 直接跳过；
  2D plan 的 `primitive.C` 就是层胞三维向量（含 c），按三维小盒方式画即可。回归断言检查
  二维结构打开开关后生成 `primitive-cell-mini` 组。
- **修「导入二维后要点两次才显示 BZ」**：载入时 actions 把 `state.showBZ=false`、二维模式设 `'2d'`，
  但 lil-gui 的复选框/下拉仍显示旧值（程序改 state 不会自动同步 UI）——用户第一次点被当成"没反应"。
  `refreshBZUI()` 现在对 `bzShowCtrl` 与 `bzModeCtrl` 都调 `updateDisplay()`（自绘行不在 controllers 里，
  必须显式调用），载入后界面与 state 一致，点一次即显示。
- **放弃前端 layer group 判定**：moyo-wasm 官方功能矩阵中 `Layer group → Dataset from cell / Group identification`
  对 JS/WASM 均为 ❌（npm 最新 0.22.0 的 wasm 与本地逐字节同版）；`spglibjs` 无 layer API；本机无
  Rust/Emscripten 工具链。曾试「操作指纹」与「精确操作集匹配」，对 73 个真实单层只有 55–62/73 命中，
  不足以交付，代码全部回退。二维 k-path 维持 5 种 2D Bravais（ASE）约定，层群编号仅作夹具标注。
- 验证：`selftest` 698 / `regress` 50 / `regress_features` 102 / `regress_ms_crystal` 51 /
  `regress_bz_kpath` 60 / `regress_2d_cif` 22 / `regress_animation` 6 = **989 项全过**。
  `regress.mjs` 的「周期性镜像（分子）」计数需排除默认显示的 BZ 组，`regress_bz_kpath` 三条断言按
  「三维默认开 / 二维文案」更新。

## [1.19.1] — 2026-11-20

修 hR（菱方）结构高对称点越出第一布里渊区的两个实质 bug，并把「不得越界」变成回归断言。

- **`currentKPath()` 漏传 moyo 标准常规胞**：规划器只拿到用户当前的菱方原胞（α≈57.4°），
  于是按六方常规胞的 `sqrt(3)a vs sqrt(2)c` 规则错选 hR 变体、高分点算在错误的倒格子上
  （`hR2_COD1000164` 的 `T` 点 `r/R=1.508`）。现在 `meta` 一并带 `stdCell`（`result.stdBasis`）与 `number`。
- **`centeringFromMeta()` 不认识 spglib 的 `oS`**：spglib 把 A/B/C 心正交统一标成 `oS`
  （orthorhombic side-centered），旧代码只认 `oP/oA/oB/oC` 字面量，C 心正交被当成 P 格。
  现在按 H-M 符号首字母还原为 oA/oC，oA/oB 缺失时按 C 处理。
- **判定来源语义修正**：判定**成功**后来源一律记为「基于结构判定」——哪怕结果与文件声明一致
  也不再冒充「基于文件」，并在信息区加一行「判定与文件声明一致」；状态栏同步标注。
- **判定失败可见化**：判定失败（如含重叠/无序占位的结构 moyo 报 `PrimitiveSymmetrySearchError`）
  现在会：弹红色错误层（点一下关闭）+ 对称性信息区持久显示 `⚠ 最近一次判定失败：…` +
  状态栏提示。此前只有一条转瞬即逝的状态栏消息，信息区仍写「来源：基于文件」，像「点了没反应」。
  失败记录存 `symState.lastError`（按分子保存），成功判定或重新判定时清除。
- **修复：判定后 BZ/k-path 3D 不刷新**——`refreshBZUI` 的重建去重 key 不含规划结果，
  先开 BZ 再点「判定空间群」时晶胞向量没变、key 相同，3D 仍是用判定前 meta 建的旧几何
  （面板文字已更新，画面却不动）。key 现在包含 `plan.variant/mode/lattice/dim`、原胞基矢与
  `symState` 摘要，判定一变就重建。
- **回归加严**：`regress_bz_kpath.mjs` 末尾新增全量扫描 —— 把 `atest/kpath_cif/` 的 29 个真实 CIF
  按**用户真实顺序**（先开 BZ → 再点判定）逐个走一遍，断言：每个高对称点都满足 `k·G ≤ |G|²/2`
  （29/29 `outside=0`，`r/R ≤ 1`）；判定后 3D 组的棱/线段/点/标签数量与判定后规划一致；
  判定成功 → 来源「基于结构判定」且信息区一致；判定失败 → `lastError` + 弹层 + 信息区 ⚠ 全部就位；
  并新增「文件名里的变体 == 实测变体」断言，避免夹具静默漂移。
- **夹具校正**：按实测变体重命名 5 个 CIF（`cF1→cF2`、`mP1→aP3`、`oF2→oF1`、`oI2→oI1`、`oI3→oI1`），
  hR 换成真正落在 hR1/hR2 的两个结构（`hR1_COD1000164` / `hR2_COD1000489`）。
  `atest/kpath_cif/README.md` 改为实测表，并明确写出**尚未覆盖的 5 个变体**（cF1/mP1/oF2/oI2/oI3）及原因。
- 验证：`selftest.mjs` 698 / `regress.mjs` 50 / `regress_features.mjs` 88 /
  `regress_ms_crystal.mjs` 51 / `regress_bz_kpath.mjs` 60 / `regress_animation.mjs` 6，合计 **953 项全过**
  （`regress_wrap_perf.mjs` 需 `atest/_tmp/System_27.xtd` 大夹具，本机缺失，跳过）。

- **新增二维材料测试集 `atest/layer_cif/`**：从 **2DMatPedia**（Sci Data 6, 86 (2019)）的全库 6351 条单层里，
  用 spglib 2.8 的 `get_layergroup(aperiodic_dir=2)` 逐条判层群，每个层群留一个代表 → **73 个 CIF，
  覆盖 80 个 layer group 中的 73 个**（缺 19/30/49/53/73/75/76：真实材料里"只有纯旋转、没有相应镜面"的
  对称性几乎不存在，2DMatPedia 一条都没有）。文件名 `LG###_<化学式>_<2dm 编号>.cif`，
  统一写成 P1 + 全部原子（层群不是 3D 空间群，CIF 里无法声明，信息放在文件头注释与 `index.json`）。
  重建工具：`tools/make_layer_fixtures.py`（缺 `db.json.gz` 时自动下载）。
- **新增 `tools/regress_2d_cif.mjs`（15 项）**：73 个单层逐个载入 → 全部判为二维、落到 5 种 2D Bravais
  （hex/square/rect/crect/oblique 全覆盖）、平面 BZ 单面多边形、路径非空、3D 里画出网格与标签；
  另断言文件名 LG 与 `index.json` 一致、层群覆盖面与 README 声明一致，以及 graphene 切「按三维」仍走 HPKOT hP。
- **`atest/` 重组**：只保留 `kpath_cif/`（29 个 COD CIF + 3 个 VBiO4 POSCAR）与 `layer_cif/` 两个夹具集；
  各回归脚本的运行时夹具统一生成到 `atest/_tmp/`（`_bz_*`、`_benzene.*`、`bond_*`、`_syn.cube`、`_ms_*`…），
  旧的散落夹具全部删除，`tools/make_bond_fixtures.mjs` 输出目录同步改到 `_tmp`。
- **修复测试基础设施两处静默失效**：`regress_features.mjs` 在 `bond_*` 夹具缺失时会**静默跳过 14 条断言**
  （只剩 88 项，长期被误当"全过"）——现在缺夹具时自动调用 `make_bond_fixtures.mjs`，恢复到 102 项；
  `regress_ms_crystal.mjs` 的 `?load=` 路径未跟随 `_tmp` 迁移，导致 0/0（全部用例被跳过）。
- 验证（干净 `atest` 起跑）：`selftest` 698 / `regress` 50 / `regress_features` 102 / `regress_ms_crystal` 51 /
  `regress_bz_kpath` 60 / `regress_2d_cif` 15 / `regress_animation` 6 = **982 项全过**
  （`regress_wrap_perf` 需 `atest/_tmp/System_27.xtd`，缺失时跳过）。

## [1.19.0] — 2026-11-20

- **二维层状检测**：新增 `geom/dimension.js`，沿 c 轴找最大无原子间隙；真空 ≥5 Å 且占 c 的 20% 时标记为二维候选。
- **二维/三维切换**：倒空间面板新增「维度 / 路径约定」（自动 / 按三维 / 按二维）；检测到二维时默认二维，用户可手动切回三维。
- **2D Bravais k-path**：新增 `geom/kpath2d.js`，按 ASE `special_paths` 实现 HEX2D/SQR/RECT/CRECT/OBL 的 2D BZ 与路径；不是 80 个 layer group 的完整标准。
- 二维 BZ 画成面内 Wigner–Seitz 多边形；`kpathDim=2d` 时原胞小盒自动隐藏。
- 验证：`selftest.mjs` 698 / `regress_bz_kpath.mjs` 58 / 其它无头 242，合计 **998 项全过**。

## [1.18.0] — 2026-11-20

- **k-path 改为 HPKOT/SeeK-path 数据驱动**：放弃原 8 种手工表，新增 `geom/hpkot_data.js`
  （29 个扩展变体的 points/path/params）、`geom/hpkot.js`（变体选择、P 矩阵、公式求值）
  与 `geom/niggli.js`（spglib Niggli 约化移植）。
  覆盖全部 14 种 Bravais：cP/cF/cI/tP/tI/oP/oF/oI/oC/oA/hP/hR/mP/mC/aP。
- **变体分支**按 SeeK-path `get_path()`：`cP1/cP2`、`cF1/cF2`、`tI1/tI2`、`oF1/2/3`、
  `oI1/2/3`、`oC1/2`、`oA1/2`、`hP1/2`、`hR1/2`、`mC1/2/3`、`aP2/aP3`。
- 原胞变换使用 HPKOT Table 3；moyo 标准常规胞存在时优先使用；VASP KPOINTS 仍反算回用户当前晶胞。
- 三斜 aP 已移植 spglib `niggli.c` 的 Niggli 约化，并按 SeeK-path 的 M2/M3 规则选 aP2/aP3。
- 验证：`selftest.mjs` 690 / `regress_bz_kpath.mjs` 54 / 其它无头 242，合计 **986 项全过**。

## [1.17.0] — 2026-11-20

- **k-path 接入 HPKOT tI / mC**：体心四方与底心单斜不再回落几何推荐，按 SeeK-path/HPKOT 变体规则
  （tI1/tI2、mC1/mC2/mC3）给高分点与建议路径；moyo 给标准常规胞时优先用它算原胞，
  VASP KPOINTS 仍按用户当前晶胞反算分数坐标。
- **原胞小盒**：倒空间面板新增「显示原胞（小盒）」，与真实晶胞盒共用原点，按原胞/常规胞体积比做等效示意，
  加粗琥珀色棱、淡色面与「原胞」标签；独立于 BZ 开关，per-pane 保存。
- 原因排查：用户提供的 VBiO4 三结构判定为 tI(No.88) / oP(No.60) / mC(No.15)；
  旧版只覆盖 cP/cF/cI/tP/oP/hP，且单斜/体心四方晶胞未按 HPKOT 标准常规胞+原胞处理，
  所以与 SeeK-path 不同。
- 验证：`selftest.mjs` 675 / `regress_bz_kpath.mjs` 54 / 其它无头 242，合计 **971 项全过**。
- 移除 `atest/` 中版本化的 GROMACS 示例文件；`.gitignore` 恢复为忽略整个夹具目录。
- `index.html` 入口脚本加时间戳并声明 no-cache，避免本地浏览器缓存旧版 `main.js` 导致右侧面板消失、按钮失灵。

## [1.16.0] — 2026-11-19

- **多帧动画导出**：`app/animation_export.js` 提供三种产物：
  - **WebM**：`canvas.captureStream()` + `MediaRecorder` 原生录制，独立 WebM 帧率；
  - **GIF**：内置 `io/gif_encoder.js`（中位切分 256 色 + GIF89a LZW），循环播放；
  - **PNG 帧序列 ZIP**：`io/zip_writer.js` store 打包，交给 ffmpeg 合成 MP4 / 高质量 GIF。
- 动画帧率、尺寸、抽帧步长独立配置；单次最多 600 帧；导出结束后恢复原帧号与出图设置。
- 出图面板新增「多帧动画 Animation」子面板，右键菜单同步三个入口。
- **移除自动建面**：载入 `HOMO/LUMO` / `*_density` / CHGCAR 等文件不再按文件名自动建立等值面；
  所有等值面都由用户在面板里手动添加，避免不需要的面占用显存与视野。
- 验证：`selftest.mjs` 673 / `regress_animation.mjs` 6 /
  `regress_ms_crystal.mjs` 51 / `regress_bz_kpath.mjs` 45 /
  `regress_features.mjs` 102 / `regress.mjs` 50 / `regress_wrap_perf.mjs` 33，合计 **960 项全过**。

## [1.15.0] — 2026-11-19

> 本版整合：多帧/导入/插入、VESTA 式对称性分级显示、晶系/点群/空间群手动覆盖与锁定、
> 「周期性与对称性」三面板重组、GROMACS `.gro` / `.top` / `.itp`、右键菜单与手势抑制。
> ✅ 2026-11-18 用户确认：v1.11.0 ③ 多帧、v1.14.0 周期折叠与大体系性能通过。
> ❌ `.trj` 私有轨迹**确定不做**（A2 关闭）；`.xtd` 仍只读结构并提示逐帧坐标不可用。
> 🧪 回归夹具由脚本现场合成；GROMACS 测试文件已在 v1.17 移除。

### 2026-11-19 对称性重做（moyo/spglib 结构判定）
- **替换旧交互**：旧「指定晶系 / 指定空间群 / 应用指定 / 按对称锁定 / 按晶系吸附」入口被统一的
  晶系/点群/空间群覆盖控件取代；未锁定时晶胞参数/格矢完全自由，锁定后按选定晶系约束。
- **新增 moyo-wasm**：`lib/moyo/` 本地化 `@spglib/moyo-wasm`（JS 胶水 + wasm，离线可用）；
  判定放在 Module Worker（`src/app/symmetry_worker.js`），主线程不卡。
- **判定链路**：`cube.atoms` 笛卡尔坐标 → 分数坐标 → `analyze_cell(cell, symprec, 'Standard')`
  → `space_group_type(no)`。一次得到空间群号/H-M/Hall、晶系、格系、晶族、Bravais、点群、
  对称操作数、Wyckoff、标准化/原胞基矢与实际 symprec。
- **状态模型**：`cube.symState`（`source: file|none|moyo`、`system`、`spaceGroup`、
  `fileSpaceGroup`、`symprec`、`result`）。载入只读文件声明，读不到显示 `P 1 · 未判定`；
  只有点「⚙ 判定空间群」才计算。结果按分子各自保存，切窗/切来源互不影响。
- **容差**：GUI 只暴露 `symprec (Å)`（严格 0.01 / 标准 0.05 / 宽松 0.1），
  不再用长度%/角度°猜空间群。文件声明与判定不一致时并列提示，不静默覆盖。
- **BZ / k-path**：k-path 选表优先使用 moyo 判定的晶系 + `bravaisClass`，几何只做降级；
  `centeringFromMeta()` 支持 cP/cF/cI/tP/tI/oP/oF/oS/mP/mS/hP/hR/aP。
  BZ 仍用原胞倒格矢做 Wigner–Seitz（F/I 常规胞按需转原胞）。
- **VESTA 式分级显示**：对称性信息改为只读信息块，按
  `晶系 → 点阵类型 → 空间群名称 → 空间群编号 → 设置编号 → 对称操作 → Wyckoff`
  分级缩进；再补点群、格系/晶族、Bravais 与来源。设置编号由 Hall 设置表序号得到。
- **面板重组**：新增顶层「周期性与对称性 Periodicity & Symmetry」，下辖
  「晶胞与盒子 Cell & Box」「对称性 Symmetry」「倒空间 Brillouin / k-path」三个同级子面板；
  倒空间不再挂在 Symmetry 下面。删除「对称性」摘要行（信息区已有全部内容）和信息区末尾
  “判定只改显示…”尾注。
- **symprec 显示修正**：界面不再在每次刷新时把输入值重置为上次判定值；信息区只标
  “基于文件 / 基于结构判定”，不显示请求值或实际使用的 symprec。
- **手动对称性 + 锁定**：新增 `space_groups.js`（230 SG → 晶系/点群/Bravais 表），
  晶系/点群/空间群三个下拉互相推导（选 SG 推晶系+点群，选点群推晶系并选 SG）。
  锁定后：① 重新判定不覆盖手动分类；② 晶胞参数/格矢写回按选定晶系投影
  （`setCubeCell` 统一入口；恢复原值/关闭晶胞在锁定期间被拒绝，摆正取向可显式绕过）。
  解锁后手动分类保留，「恢复判定结果」清除覆盖；未锁定时重新判定自动清除旧覆盖。
- **新增 GROMACS `.gro`**：固定列宽原子行；坐标与盒向量 nm→Å；支持 3 值正交盒和
  GROMACS 9 值三斜盒；元素从残基名（NA/CL/CA/MG…）与原子名（蛋白 CA→C、OW→O、HW→H）推断；
  多帧 `.gro` 当前只读第 0 帧并提示。
- **新增 GROMACS `.top/.itp` 拓扑键**：解析 `[ moleculetype ]` / `[ atoms ]` / `[ bonds ]` /
  `[ constraints ]` / `[ settles ]` / `[ molecules ]`，按全局原子编号展开后挂到原子数相同的
  `.gro/.pdb` 结构；`[ bonds ]` 一律单键。与坐标文件一起「载入」即可配对，单独载入则尝试匹配当前分子。
- 移除等值面面板和右键菜单里的「MO 双相位」「ESP 表面」示例按钮（v1.16 进一步移除载入时的智能建面）。
- **右键手势抑制**：全局阻止 `contextmenu`、右键 `mousedown` 默认动作与 `auxclick`，
  避免浏览器右键菜单/鼠标手势叠加；画布右键仍弹应用自己的菜单。
- 验证：`selftest.mjs` 670 / `regress_ms_crystal.mjs` 51 / `regress_bz_kpath.mjs` 45 /
  `regress_features.mjs` 102 / `regress.mjs` 49 / `regress_wrap_perf.mjs` 33，合计 **950 项全过**。

### 2026-11-18 v1.12.0 B 修正（晶系与标准取向）
- **三方六方轴不再被按菱方吸附**：`idealParams('trigonal')` 先判当前是菱方轴（a=b=c、α=β=γ）
  还是六方轴（a=b、γ=60/120、α=β=90）；后者保持 a/b/c 与 90° 夹角，不再压成平均值。
- **「摆正到标准取向」只旋转、不改形状**：`standardVectors()` 默认保留当前 a/b/c/角度，
  不再顺手调用 `idealParams`（此前三斜会被先吸到“最接近晶系”，晶胞形状被改）。
  想同时标准化参数，先点「⟲ 按晶系吸附」。状态栏明确写出“只改朝向，a/b/c/角度保持原值”。
- **吸附提示分数坐标变化**：原子笛卡尔坐标不动、晶胞形状改变时，状态栏提示“键长/键角可能轻微变化”。
- **CIF 声明晶系接入**：解析 `_space_group_crystal_system` / `_symmetry_cell_setting`；
  缺省时按空间群 IT 编号区间推导（1–2 三斜 … 195–230 立方），统一写入 `cube.declaredSystem`。
  吸附目标与面板交叉校验不再只认 MS 的 `msSymmetry`。
- **文案修正**：几何六方 + 文件声明三方时显示「六方胞 · 文件声明三方（六方轴）」，不再误报“不符”；
  晶系判定 tooltip 写明容差（长度 1%、角度 1°）。
- 新增回归：三方六方轴吸附保形、三斜摆正保形保体积、CIF IT 167/225 声明晶系、面板文案。
- 验证基线：`selftest.mjs` **658**、`regress_features.mjs` 102、`regress.mjs` 49、
  `regress_ms_crystal.mjs` **42**、`regress_bz_kpath.mjs` 45、`regress_wrap_perf.mjs` 33，
  合计 **933 项全过**。

### 2026-11-19 面板分区重排
- 「晶胞与盒子 Cell & Box」：从上到下 = 启用周期性 → 晶格参数/基矢设置 → 周期性镜像设置 → 折叠方式 → 显示盒子/盒颜色/盒线粗。
  盒子三件套从「视图 View」移入本面板末尾（控件引用与回调不变）。
- 「对称性 Symmetry」：晶系/空间群状态 + 判定/指定/加锁 + 倒空间 Brillouin/k-path 子面板合并于此。
- `applyPanelLayout()` 只在 buildGUI 末尾搬 DOM，不改状态/回调；回归新增分区归属与顺序断言。
- 验证：`regress_ms_crystal.mjs` 44/44；全套 931 项全过。

### 2026-11-18 晶系/空间群重做（取代上面的 v1.12.0 B 流程）
- **面板合并**：周期性显示 / 折叠与晶胞参数并入同一个「晶胞与周期 Cell & Periodic」文件夹；
  无晶胞时只隐藏周期相关行，「启用晶胞」仍留在面板里。
- **不再主动判定**：载入时只读文件声明，读不到就明确写 `P 1 · 未判定`；状态存 `cube.crystal`
  （`source: file|none|manual|user`、`system`、`spaceGroup`、`locked`、`tol`）。
- **手动判定**：新增「⚙ 判定晶系」按钮 + 容差档（严格/标准/宽松）与自定义长度%/角度°；
  判定后标注「手动判定」。只判 7 晶系，**不反推点群/空间群**。
- **指定晶系/空间群 + 加锁**：旧「⟲ 按晶系吸附」按钮取消。指定低对称（如 P1）直接生效；
  指定高对称时按最大归一化偏差分档：≤1×容差直接应用，1–3×弹窗确认吸附，>3×弹窗警告并拒绝。
  「🔒 锁定对称」后，所有晶胞参数/格矢编辑都经 `setCubeCell()` 统一投影到目标对称约束，相关参数联动。
- 空间群可填 IT 编号（精确）或 H-M 符号（保守启发式）；只取对称约束与显示，不做空间群运算。
- 验证基线不变：`selftest.mjs` 658 / `regress_ms_crystal.mjs` 44 / 其余回归合计 931 项全过。

### 2026-11-18 验收修复（视角 / 显示开关 / 播放 / 按钮名）
- 切「分子来源」**不再重新取景**：同一子窗口的相机位置、缩放、平移统一，切分子只换设置目标。
- 「显示分子」直接作用于当前分子的那组 InstancedMesh 并立刻刷画面；大体系（如 `System_27.xtd`）也不再要等下一次操作才消失。
- 播放定时器改成**每分子一个**（`U.frameTimers: Map<cube, timer>`）：
  切分子不会停掉另一分子的播放，各自按自己的帧号 / 方向 / 速度走；播放按钮 ▶/⏸ 只反映当前分子。
  新增 `actions.gotoFrameForCube()` 给非活动分子步进，不改「分子来源」。
- 顶栏按钮由「载入 / 导入 / 插入 ▾」改名为 **「＋ 添加文件 ▾」**（下拉三项文案不变）。
- **修复「显示分子」连带藏掉同窗其它分子**：不再只改 `st.molGroup`（活动分子的兼容入口，可能是旧组），
  改为遍历 `pane.mol.views`，按每个分子自己的 `showMol` 设置各自组；缺省（undefined）视为显示。
  活动分子因同坐标去重没有独立组时再重建一次。

### 2026-11-18：插入的分子各自持有显示设置
- 「插入」后同一子窗口里的多个分子**同时显示**，但各自独立保存：
  分子显示模式 / 球棍尺寸 / 材质配色 / 键型键级 / 周期折叠与镜像 / 当前帧与播放 / 晶胞盒子（开关·颜色·线粗）。
  用原本的**「分子来源」下拉**选择要设置哪一个；切过去后 GUI 自动回填那一分子的值，
  改它不会影响其它分子。BZ / k-path / 等值面仍按子窗口。
- 状态层：`state.js` 把 `DISP_DEFAULTS` 拆成窗口级 `pane.disp` 与分子级 `pane.molDisp: Map<cube, disp>`；
  `state.X` 访问器自动路由。`molP` 用稳定代理对象，避免 lil-gui 的 `addRangeRow` 抓住旧分子引用。
  新窗 / 新插入的分子继承当前分子的设置（`molDispTemplate`），空窗第一次载入才自动开晶胞盒。
- 渲染层：`molecule.js` 按 pane.cubes 逐个渲染，每个分子一组 `InstancedMesh`（`pane.mol.views`），
  同坐标结构去重；`cell_box.js` 按分子各画一个盒（`pane.cell.boxes`），保留 `molGroup`/`cellGroup` 作为活动分子入口。
- 移除旧「叠加显示其它结构」开关（现在恒同时显示），面板按钮改为「＋ 插入分子…」。

### 2026-11-17 三轮修复（用户验收反馈）
- **帧数输入框改为延迟提交**：原先 lil-gui 在 `$input` 的 `input` 事件里直接 `setValue()`，
  一边打字滑块一边走，而 `gotoFrame()` 又因「值已等于 `state.frameIndex`」提前返回 →
  「滑块动了、画面没跳」。现在在祖先捕获阶段拦住输入框的 `input/change/keydown/wheel`，
  输入过程中只加琥珀 `dirty` 描边，**按回车**才 `gotoFrame(v,{force:true})` 正式提交
  （滑块与画面同时到位），Esc / 移开焦点撤销；拖滑块仍然是即时生效。
- **导入为新帧的插入位置 = 当前帧的下一帧**（不再无脑追加到末尾）；
  `appendFrames(cube, entries, at)` 新增可选 `at`（省略 = 末尾，允许 `at === frames.length`），
  已在末帧时等价于追加。
- **倒放 / 循环按钮图标随状态变**：正放 `→` / 倒放 `←`，循环 `∞` / 单次 `1×`，
  并给两个「开」态分别用琥珀 / 蓝色高亮，不再只靠背景色区分。
- **顶栏合并为「载入 / 导入 / 插入」单按钮下拉**（用户 2026-11-17 下午要求）：
  「载入」保持原行为（新开子窗口）；「导入」= 作为新帧；「插入」= 并入当前分子叠加显示。
  原先每次弹窗询问的方式选择随之移除 —— 三种语义现在由下拉项直接表达，不必二次确认。
- 验证基线更新：`selftest.mjs` **658**、`regress_features.mjs` **102/102**、
  `regress.mjs` 49、`regress_ms_crystal.mjs` **42**、`regress_bz_kpath.mjs` 45、
  `regress_wrap_perf.mjs` 33，合计 **933 项全过**。

### 多帧按钮布局与播放方向
- 「多帧 Frames」文件夹里的 7 个控制收成**一行**：`⏮ ◀ [▶ 播放] ▶ ⏭ | → ∞`。
  播放按钮仍是原来的 lil-gui controller，只是 DOM 被搬进行内（旧回归的点击入口不破坏）。
- 新增 **⏮ 首帧 / ⏭ 末帧**（`gotoFrame(0)` / `gotoFrame(N-1)`）。
- 新增 **⇄ 倒放**（per-pane `state.frameReverse`）、**⟳ 循环 ⇄ 单次**（per-pane `state.frameLoop`，默认循环）。
  播放规则收敛到纯函数 `geom/frames.js::stepFrame(cube,i,dir,loop)` → `{index,done}`；
  单次到边界自动停并提示，切子窗口时随其它 frame 状态一起刷新。

### 顶栏单按钮下拉：载入 / 导入 / 插入
- 一个按钮 `#addBtn` 展开三项，**三个隐藏 input 各自绑定一种语义**（不共享「当前模式」状态，
  右键菜单也能直接 `.click()` 对应 input）：
  - **载入文件**：`loadFiles()`，新开子窗口（批量载入每文件各一窗）——行为完全不变。
  - **导入为新帧**：`importFiles(files)`（`addAs:'frames'`），原子插到**当前帧的下一帧**；
    不新增子窗口 / `store.cubes`，晶胞与等值面都不变，导入后停在第一个新帧。
    多帧文件一次接入**全部帧**，i>0 的懒帧通过 loader 转接（不会物化上千帧）。
    含格点数据的文件只取原子，状态栏明确提示格点数据不会加入。
  - **插入到当前分子**：`importFiles(files,{addAs:'merge'})`，并入当前子窗口、新旧结构叠加显示
    （给密度面补 `*_totesp.cube` / MO cube 用这项）。
- 移除原 `hooks.askImportMode()` 与 `ui/widgets.js::askImportMode()` 弹窗 —— 三项语义已由下拉直接选择。
- `appendFrames(cube, entries, at?)`（`frames[0].atoms === cube.atoms` 不变式、懒帧 loader 可转接、
  可选插入位置）、`lazyFrameAtoms()` 支持帧对象自带 loader；两者在 selftest 的 BG 组覆盖。
- 验证：`selftest.mjs` **658** 项纯函数全过；`regress_features.mjs` 102/102
  （下拉三项路由、导入为新帧与插入位置、完整 DOM 事件链、延迟提交、新按钮图标）；
  `regress.mjs` 的旧导入断言已显式改为 `addAs:'merge'`。

---

## [1.14.0] — 2026-11-09

> 🏷 **新增**：周期性体系的三模式「折叠进盒子」；**大体系渲染与加载性能** overhaul。
> 用真实的 `atest/System_27.xtd`（MS 24.1，6.3 MB / 12693 原子 / 11078 显式键）对照
> `atest/System_27.bmp`（MS 直出图）验证，折叠后的长条形致密结构、边缘探出的分子与 MS 一致。
> ✅ **已由用户确认验收**：v1.11.0 ① 晶胞参数、v1.12.0 A1（MS xsd/xtd 读取）— 2026-11-12；
> **v1.11.0 ② 键型 / 键级 / 芳香键全部改动 — 2026-11-13**（三档键级来源、PDB (a)+(b)、双键并列方向、
> 多键粗细、芳香键一实一虚 ⇄ Kekulé、稠环与 5/6/7 元环判定、内圈虚线、价态约束恒开）。
> ✅ **多帧与性能也已确认**（2026-11-18）：v1.11.0 ③ 多帧、v1.14.0 周期性三模式折叠、
> 大体系实例化渲染与 LOD。**仍待验证**：v1.12.0 B（晶系与标准取向）、v1.13.0 C+D
> （布里渊区 / k-path）、v1.14.0 其余（晶胞参数自绘面板、多帧 XYZ 懒解析、分屏出图三模式）；
> **git 仍保持未提交**。
> A2（`.trj` 私有二进制轨迹、多文件配对）**已决定不做**；`.xtd` 仍只读结构并提示逐帧坐标不可用。
> 验证（当时版本）：`selftest.mjs` 619、`regress.mjs` 49、`regress_features.mjs` 70、
> `regress_ms_crystal.mjs` 36、`regress_bz_kpath.mjs` 45、`regress_wrap_perf.mjs` 33，全部通过（共 852 项）。
> 📌 **适用范围**：折叠在 `view/molecule.js` / `geom/wrap.js`（视图层，与格式无关）——凡**自带晶胞**的格式
> （cif / pdb / POSCAR / cube / VASP / MS xsd·xtd …）都可用；无晶胞的 xyz / mol2 / mol / crd 因无盒子而不提供。
> `InstancedMesh` + LOD 性能加速对**所有格式、所有体系**一律生效（与是否周期无关）。

### 新增一：周期性折叠（三模式，可随时无损恢复）

MS 的 `.xsd`/`.xtd` 常用**未折叠的分数坐标**保存体系：System_27.xtd 的 x 分量到 −2.85…2.91，
6327 个原子在 [0,1) 之外，直接画是横跨多个周期的一大片超晶格。新建 `src/geom/wrap.js`：

| 模式 | 行为 | 适用 |
|---|---|---|
| `不折叠（文件原值）` | 完全按文件坐标（MS `PeriodicDisplayType="Original"`） | 对照原始结构、恢复 |
| `全部折叠进盒子（逐原子）` | 每个原子分数坐标取 `f − floor(f)` → 全部进 [0,1)³；**跨周期的键在晶胞壁截断成两截，不再穿盒相连** | 只要原子都在盒内 |
| `折叠但保持成键分子完整` | 用键做并查集分组，按**分子质心**整体平移整数个晶胞；不逐原子取模 | **对应 MS 直出图**：分子完整，边缘分子探出盒外 |

- 第三种还处理「文件已按周期取模」的边缘分子：若某根键两端分数差接近 ±1（一端 0.99、一端 0.01），
  判定为**边缘直接键连的分子并保持原样不折叠**，避免把键拉成穿盒长棍。
- **逐原子折叠的跨边界键截断**（新增 `src/geom/wrap_bonds.js`）：逐原子取模会把跨边界成键的两原子分别搬到
  0.99 / 0.01，直接连会得到一条**横穿盒子的长棍**。改为：分数差取最短路径（把 ±1 误偏移减掉）得到真实键方向，
  再从**每个原子沿真实键方向画到晶胞壁**（Liang–Barsky 把线段夹进 [0,1]³），两边各一截、到壁即止，
  球棍式与线式都生效。纯几何、可单测（`selftest` 的 BC 组）。
- **折叠开关已并进「周期性显示」分组**（不再散在「分子」根下）：它与周期性显示同属"按晶胞复制"语义。
- **只改显示用坐标**：`wrapAtoms()` 返回新数组，`cube.atoms` / `frames` 一个字节都不动 →
  切回「不折叠」或点 `↺ 不折叠（恢复文件原值）` 即无损恢复；改晶胞、切帧都按当前帧重算。
- 面板「分子 Molecule → 周期性折叠」+ 恢复按钮，按子窗口存（分屏可对比折叠前后）。
  切换会**重新取景**（几何整体变位，不是加/减一个显示物，与既有"开关不取景"铁律不矛盾）。
- 实测（真实文件）：不折叠 x∈[−98,100] Å；逐原子折叠 x∈[0,34.34]、y∈[0,34.34]；
  按分子折叠 x∈[−6.9,41.5]（边缘探出 ≈7 Å），识别 1696 个连通分子，
  抽样 200 根键的键长变化 **0**，切回 off 后画面与原始逐位一致。
- 回归脚本 `--shots` 会生成 `atest/_wrap_off.png` / `_wrap_atom.png` / `_wrap_molecule.png`
  三张 front 视图截图，可直接与 MS 的 `System_27.bmp` 对照。

### 修订：多帧 XYZ 显示全部帧 + 懒解析（423 MB / 1001 帧）

- **Bug**：`readXYZ` 原有一道 `FRAME_ATOM_MAX = 2,000,000` 的总原子上限，`atest/System_27.xyz`
  （1001 帧 × 12693 原子 ≈ 1270 万）被截到 **157 帧**（2000000 / 12693 ≈ 157.5）。
  该上限本是「一次性解析所有帧」时代的产物，已**取消**，只保留一个 20 万帧的防呆闸。
- **懒解析**：不再一次性建出 1270 万个 `{Z,xyz}` 对象（会占 1–2 GB 并卡死）。改为：
  ① 索引扫描一遍文本，记录每帧 `[bodyStart, bodyEnd)` 与注释；② 只完整解析第 0 帧（= `cube.atoms`）；
  ③ 其余帧挂 `cube.frameLoader(idx)`，`geom/frames.js::frameAtoms(cube,i)` 首次访问时按需解析，
  并做 8 帧有界 LRU 缓存（播放/拖动不会越积越多）。
- **sniffXYZ 不再 split 全文**：旧实现对 443 MB 文本 `split(/\r?\n/)` → 1290 万个字符串（慢且爆内存）；
  现在只按索引读前 8 行即可判定 XYZ，完整校验留给逐帧解析。
- 实测（真实 423 MB 文件，纯 Node）：`readXYZ` **233 ms** 得到 **1001 帧**；单帧懒解析 10–17 ms、
  命中缓存 0 ms；坐标与文件逐位一致（首帧首原子、末帧末原子均核对）。浏览器端确认 `frames=1001`。
- 能力边界：懒帧**从不被本地修改**，所以「改晶胞备份 / 恢复」只作用于已物化的帧；
  若一条巨大的轨迹又被手动加了晶胞并要「摆正取向」，会明确拒绝并提示（无法在合理内存内旋转全部帧）。

### 修订：晶胞参数面板交互（v1.11.0 ① 的验收改进）

按用户逐项验收 v1.11.0 ① 时的四点要求改造 `ui/widgets.js` + `ui/gui.js` + `index.html`：

1. **去掉滑块**：a/b/c/α/β/γ 六行原来是 lil-gui 的数值控制器（自带长条滑块）+ 注入的 −/＋ 按钮。
   现改为自绘 `[标签][−][输入框][＋]`，`type=text` + `inputmode=decimal`，彻底没有滑块和原生上下箭头。
2. **基矢改 3×3 矩阵**：原来 9 个独立行 `C₀x…C₂z` → 一个矩阵块，列头 `x / y / z`、三行标注
   **`a1` / `a2` / `a3`**，每格同样是 `[−][输入框][＋]`（紧凑尺寸，320 px 面板内不挤压）。
3. **数值显示截断**：`formatCellNum(v, 4)` 固定 4 位小数后去尾零 —— `34.343999999999994` → `34.344`、
   `12` → `12`。只影响**显示**，`CE` 缓冲与 `applyCellEdit()` 仍用原值计算，不损失精度。
4. **输入完成才生效**：输入过程中只标 `dirty`（输入框描边变琥珀色提示"尚未生效"），
   **绝不重建分子**；按 `Enter` 或移开焦点才写回并 `applyCellEdit()`；`Esc` 撤销本次输入。
   `−/＋` 是明确的单次动作，点击**立即**生效（每次 ±0.1，角度 ±1°）。

- 数值格刻意做成 **controller-like**（`domElement` / `setValue` / `getValue` / `updateDisplay` /
  `_callOnFinishChange`），所以 `tools/regress_features.mjs` 原有的双向联动断言无需改动；
  这与 `addFineTuneInline` 里「`setValue()` 后补 `_callOnFinishChange()`」的既有约定一致。
- 两形式**双向联动、保持取向不整体旋转、手动启用晶胞、恢复原值**等语义全部不变（`CE` 缓冲 +
  `applyCellEdit()` 原样保留）；矩阵 9 格的 `domElement` 指向同一矩阵容器，随「输入形式」整块显隐。
- 新增 `regress_features.mjs` 9 项端到端断言（无滑块 / 矩阵标签 / 截断 / 输入中不生效 / 回车生效 /
  ± 生效 / 矩阵联动），`selftest` 新增 `formatCellNum` 9 项。截图 `atest/_cell_params.png`、
  `atest/_cell_matrix.png` 供肉眼对照。

### 修订：键级来源开关 + (b) 重复 CONECT 兼容 + 双键并列方向（v1.11.0 ② 验收改进）

用户在逐项验收 v1.11.0 ② 时发现：`A.mol`（MDL V3000，6 根双键）能显示多键，
`A.pdb`（GaussView 导出）不显示多键，且双键两股并列方向不正常。三件事一起处理：

**(a) 保留格式限制的明确说明**（不是 bug）：wwPDB v3.3 的 `CONECT` 只有「中心原子 + 最多 4 个邻居」，
**没有键级字段**；规范要求连接表双向冗余（A→B 与 B→A 各写一次）。`A.pdb` 的 34 个原子对恰好各出现
2 次，全都来自双向冗余；GaussView 导出 PDB 时把 mol 的键级丢掉了。现在解析时会给出明确提示：
「PDB 的 CONECT 只记录连接关系、不含键级……若需多重键请用 mol/sdf/mol2，或把键级来源切到距离推断」。

**(b) 被动兼容非标准多键写法**（不作为标准格式要求）：按 Jmol/JSmol 官方技术说明，
同一条 `CONECT` 记录内重复 target、或另有 source 与 target 顺序完全相同的第二条记录，
表示双/三键。现在按「行内重复次数 × 整行重复次数」解释成 order（夹到 1..3），同一无向对取两端较大值；
**双向冗余不算多键**（只在同一 source 内计数）。检测到才启用并给出「非标准约定」告警，
未检测到的标准文件行为完全不变。`cube.bondOrderSource` 标记来源：
`explicit`（MDL/MOL2/CIF）/ `conect-multi` / `connectivity`（标准 PDB / MS xsd）/ `none`。

**「多键显示 / 键级来源」开关收敛为三档**（`state.bondOrderMode`，按子窗口存）：

| 模式 | 行为 |
|---|---|
| `全单键` | 每根键画成单实线（键型也归一为 solid，避免 aromatic 仍拆两股） |
| `多键级（基于文件）`（默认） | MDL/MOL2/CIF 的键级 + (b) 约定；**文件只给连接不给键级**时（标准 PDB、MS xsd·xtd）**沿用文件连接、只按距离判键级**；文件完全没有键信息时（xyz / cube / crd）退回整套距离推断 |
| `多键级（基于距离）` | 忽略一切文件信息，按 GaussView 式阈值重判**连接与键级（含单键）**，并识别 5/6 元芳香环 |

- **为什么「基于文件」不能对无键级文件直接重推连接**（v1.14.0 修）：1.06·S 比项目的默认成键比例 1.15 更窄，
  重推会丢掉长键/配位键 —— 实测 MS `System_27.xtd`（文件 11078 根键）重推后只剩 **7866** 根，
  实例总数从 35795 掉到 28425。因此新增 `perceiveOrdersOnBonds(atoms, base)`：**沿用文件连接、只在已有键上分档**；
  只有 `source='none'`（xyz/cube/crd，文件无任何键信息）才走完整重推。状态栏 `from` 区分四种文案：
  `文件记录` / `全部单键` / `原子距离（沿用文件连接）` / `原子距离（文件无键级记录）`。

- **多键粗细**：多股时每股收细 —— 双股 `0.78×`、三股 `0.62×`（单股不变），并在 `bondStrands` 里返回
  `rScale` 交给 `molecule.js` 乘到圆柱半径上。两股并排的总宽约单股的 1.6 倍，不会糊成一根粗棒；
  股间中心距仍由「多键间距(×棍粗)」控制。
- **芳香键显示**：新增 `aromatic` 键型的完整链路 —— ① MOL2 的 `ar` / CIF 的 `_geom_bond_type A` 直接标芳香；
  ② 距离模式下由 `findAromaticRings()` 找出「环上每根键都落在共振档（0.90–0.94·S）」的 **5/6 元简单环**，
  整环保留 `aromatic`（画成一实一虚），**不参与 Kekulé 交替**；环外共振键仍按 Kekulé 处理。
  环搜索是限深 DFS（4/5 条边）+ 步数预算 20 万，大体系里退化为「不识别环、全部 Kekulé」，不会卡死。
- **价态限制在哪一步**（用户问）：**连接判定不看价态**（与 Jmol 一致，纯距离；价态无法从坐标得到，
  用价态卡连接会直接漏键 → 金属配位/超价/自由基一上来就不合法）；**键级分配看价态**
  （`TYPICAL_VALENCE`，每根键先占 1 价，按键长升序贪心升级，超价降回单键），否则会出现「甲烷碳 5 价」。
  由此带来三个已知边界：自由基（·CH₃）少 1 价 → **宁可少配也不越价**；离子按中性价态算 → 可能少判；
  超价（SF₆/PCl₅）会被压成单键。`valenceAudit()` 只**报数**不参与渲染，状态栏提示「N 个原子价态不足 / 超价」，
  `__viewer.bondOrder.perceive(atoms, {valenceCap:false})` 可关掉价态约束。
  芳香键在体检里按 **1.5 价**计（否则苯环碳 2×1+1=3 会被误报为价态不足）。
- **距离判据调研依据**（`geom/bond_order.js` 文件头有完整出处）：
  · **Jmol/JSmol**《Tech Note: Jmol bonding/auto-bonding rules》(2003)：文件有连接信息就用文件、
    没有才 auto-bond；auto-bond 纯看距离 `0.4 < d < rᵢ+rⱼ+0.45 Å`，不考虑价态；
    CONECT 多键的两种非标准写法即上面的 (b)。
  · **GaussView**（科音论坛 ljy714 的判据逆向 + HITS《Intermolecular covalent interactions》讲义）：
    用经验共价半径和 `S = rᵢ+rⱼ`，单键 `< 1.06·S`（PDB 因坐标精度放宽 `1.06×1.1 = 1.166·S`）、
    共振 `0.94·S`、双键 `0.90·S`、三键 `0.81·S`；**只对 C/N/O/Si/P/S 判多重键**；
    C–C 的 PDB 阈值 `1.7956 / 1.4476 / 1.3860 / 1.2474 Å`（对应 C 半径 0.77 Å）。
    之后还会做杂化、芳香环、**指派 Kekulé 键**、补齐剩余价键等化学校验。
  · 本项目沿用自己 `io/periodic_table.js` 的半径表（C=0.76 Å，Cordero/Pyykkö 系），
    不用 GaussView 的经验表（C=0.77），差约 0.018 Å；连接判据复用 `detectBonds` 的空间哈希。
- 距离分档后的两步化学校验：**价态裁剪** + **Kekulé 化**（共振档按键长升序升级为双键，其余降单键）。
  排序键把键长量化到 **1e-3 Å** —— 苯环 6 根 C–C 理论等长，浮点噪声（1e-15）会打乱贪心次序，
  只得到 2 根双键而不是交替的 3 根。
  ⚠ 这是**可视化层面的形式键级**，非 Wiberg/Mayer 量子化学键级；金属配位、超价、电荷转移体系会失真。

**双键并列方向修复**（原 bug）：`perpBasis()` 只按「与键轴最不平行的坐标轴」取垂直方向，
确定性但完全不看分子几何 —— 平面分子（苯环躺在 xy 平面）的键轴也在 xy 内 → 一律选到 z 轴，
两股双键沿 z **上下叠**，正面看几乎重合；侧链键又选到 x/y，方向东倒西歪。
现改为 `localPlanePerp()`：由键两端**其它邻居**算出局部平面法向 `n`，取 `p = n × d`
（落在分子平面内且垂直于键轴）；无邻居/线性分子退回 `perpBasis()`。
`buildBondPerps()` 只为需要多股的键预算方向（O(键数×配位数)），球棍式与线式都传下去，
截断键的旧方向会重新正交化。用 `A.mol` 实测 6 根双键的 `|p·n|` 由 `0.337…1.000` 全部降到 `≈0`。

**验证夹具集重做**（`atest/`）：原 `A.mol / A.pdb / A.cif / A.xyz` 与 443 MB 的 `System_27.xyz`
已清空（备份在 `C:/tmp/atest-backup-2026-11-13/`，25 个文件 / 434 MB 已核对），只保留
`System_27.xtd` + `System_27.bmp` 给 `regress_wrap_perf.mjs`。新增 `tools/make_bond_fixtures.mjs`
生成 **12 个真实键长**的验证文件（`atest/BOND_FIXTURES.md` 有一张「三档各显示成什么」的对照表）：
苯/丙酮/乙炔的 MDL V2000（+ 苯 V3000）、苯与乙烯的 MOL2、标准 PDB 与「重复 CONECT」PDB、
无键信息的两份 xyz、带 `_geom_bond_multiplicity` 的 CIF（故意几何矛盾，用来暴露价态裁剪）、
以及 ·CH₃ 自由基。

- 验证：`selftest` **520** 项（BE 组：(a)/(b) 解析、距离分档、价态裁剪、Kekulé、芳香环识别（6 元/5 元）、
  三档模式、沿用连接 vs 整套重推、局部平面方向、多键 `rScale`）；`regress_features` **54** 项
  （GUI 三档下拉 / 各档段数 / 芳香环「一实一虚」段数 / `rScale` 1.0·0.78·0.62 / `|p·n|≈0` /
  标准 PDB 沿用连接后仍显示多键 / 自由基价态提示）。回归脚本改为**自合成**夹具
  （`_benzene.mol`、`_benzene.pdb`，`_syn.cube` 缺失时按 `regress.mjs` 同参数补），不再依赖 atest 里的人工文件。
- 状态栏现在明确写出「键级来源＝…／…：N 根多重键 + M 根共振键 + K 根芳香环键 + 价态不足/超价数」，
  `__viewer.bondOrder` 暴露纯函数（`perceive` / `perceiveOnBonds` / `apply` / `audit` / `GV` / `perps`）。

### 修订：键级显示再收紧 + 芳香键开关 + 稠环验证（2026-11-13）

按用户逐项验收 v1.11.0 ② 的键级功能后，又改了四件事：

**① 「多键级（基于文件）」不再做整套距离推断**（语义收紧）
早期为了让这一档在 xyz / cube 上也能看到多键，文件没有键信息时自动按距离重推。
结果是同一份 xyz 在「基于文件」和「基于距离」两档下看起来完全一样 —— 看不出开关在起作用，
也分不清「文件没给」与「算法判的」。现在：
| 文件情况 | 行为 |
|---|---|
| 有键级记录（MDL/MOL2/CIF、PDB 重复 CONECT） | 用文件的键级/键型 |
| 只有连接（标准 PDB、MS xsd·xtd） | 沿用文件连接，只按距离判键级（v1.14.0 上一轮修的） |
| **完全没有键信息（xyz / cube / crd）** | **全单键，不做任何推断** ← 本次改动 |

状态栏 `from` 写「文件无键信息（全单键）」。想看推断请切「多键级（基于距离）」。

**② 芳香键显示开关**（`state.bondAromatic`，per-pane，默认开）
开 = 芳香环画**一实一虚**（离域表示）；关 = **Kekulé 化**成交替单/双键（`kekulizeAromatic()`）。
「全单键」档下该开关自动灰掉。状态栏写明「N 个芳香环 M 根键（一实一虚 / Kekulé 交替 / 按文件键级）」。

**③ 价态约束做成开关，并给出调研结论**（`state.bondValenceCap`，默认开）
**结论：价态必须参与「键级」判定，但不参与「连接」判定。** 依据：
· **GaussView** 的判据最后一步就是「fill any remaining multiple bond valences」；
· **OpenBabel / Avogadro** 的 `PerceiveBondOrders`（Roger Sayle《Bond Age》Daylight MUG 2001 流程）
  同样是「连接 → 杂化 → aliasing 检查 → 芳环 → Kekulé → 官能团 → **补齐剩余多重键价**」；
· **OEChem** `OEPerceiveBondOrders`、**xyz2mol / RDKit** `DetermineBonds`
  明确「枚举可能价态、搜索合法键级组合、**强制标准价态约束**」，自由基用「多出的电子放成自由基」处理；
· 唯一「不考虑价态」的 **Jmol** 从几何**根本不判多重键**（auto-bond 恒为单键）——
  所以它是「不判键级」，不是「判了但不受价态约束」。
反过来用价态卡**连接**会直接漏键（Na⁺…O 配位、SF₆ 的 S=6、PCl₅ 的 P=5 一上来就「超价」），
所以本项目的分工是：连接纯距离（同 Jmol），价态只约束键级升级。
关掉开关即退化为纯距离分档（可能出现甲烷碳 5 价这类结果，仅供调试 / 极端体系）。

**④ 芳香环识别重构 + 稠环验证**
- 候选集从「已判为 aromatic 的键」改为**共轭候选子图（只看距离）** —— 真实稠环的键长是交替的
  （萘 1.36/1.40/1.42 Å），短的那根会被距离档判成双键，按类型筛候选会让整个萘环识别失败。
- 环候选门槛按元素对分两档 `RING_SCALE = { homo: 0.94, hetero: 0.98 }`：C–C 沿用 GaussView 的共振上限，
  含 N/O/S 的键放宽到 0.98 —— 杂芳香环的 C–O/C–S 只比单键短 ≈5%（呋喃 1.362 Å、噻吩 1.714 Å），
  用 0.94 卡会把呋喃/噻吩/吡啶整套判成「不共轭」。0.98 仍能排除真正的单键
  （哌啶 C–N 1.00、醚 C–O 1.007、硫醚 C–S 1.005）。
- **Kekulé 化改为求最大匹配**：二部图用 Kuhn 增广路，含 5 元奇数环时退化为按键长贪心。
  原来是「按键长升序贪心」，苯/萘侥幸正确，但蒽只给 6 根、并四苯只给 7 根双键（化学上是 7 和 9）。
  最大匹配天然满足「没有两根双键共用一个原子」= 交替正确。
- **芳香原子不做价态体检**：离域键按 1 或 1.5 折算都不与典型价态可比 ——
  苯环碳按 1 算是 3（误报不足），萘桥头碳按 1.5 算是 4.5（误报超价）。改为直接跳过。
- **环数用环数公式** E − V + C 计算（比数 DFS 命中次数可靠）：萘 11−10+1 = 2、蒽 16−14+1 = 3。

**新增验证夹具（9 个）**：`bond_naphthalene.xyz` / `bond_anthracene.xyz` / `bond_tetracene.xyz`（并苯 n=2/3/4）、
`bond_biphenyl.xyz`（联苯，两环由 1.48 Å 单键相连）、`bond_pyridine.xyz`（六元含 N）、
`bond_pyrrole.xyz`（五元含 N–H）、`bond_cyclohexane.xyz`（对照：不该出芳香环）、
`bond_naphthalene_ar.mol2`（文件标 `ar`）、`bond_naphthalene_v2000.mol`（文件写死 5 根双键）。
理想化几何（全部等长 C–C 1.40 Å）由 `tools/geom_fixtures.mjs` 提供，**生成器与单测共用同一份**。

| 体系 | 环数 | 环上键 | Kekulé 双键 |
|---|---|---|---|
| 苯 | 1 | 6 | 3 |
| 萘 | 2 | 11 | 5 |
| 蒽 | 3 | 16 | **7** |
| 并四苯 | 4 | 21 | **9** |
| 联苯 | 2 | 12 | 6（每环 3，桥键保持单键） |
| 吡啶 | 1 | 6 | 3 |
| 吡咯 | 1 | 5 | **2**（N 已 3 价，落单） |
| 环己烷（对照） | 0 | 0 | 0 |

- 另修三处：`st.rawBonds / st.bonds / st.boStats` 现在挂在子窗口的分子状态上
  （xyz / cube 的 `cube.bonds` 是空的，无头回归要读「本次渲染实际用的键表」）；
  状态栏芳香信息改为「环数 + 真正标 aromatic 的键数」，避免文件按 Kekulé 写时显示「一实一虚」；
  价态账本初始化改回「每根键先记 1 价」（曾误记 `max(1, order)`，导致 C≡C 被误降成单键）。
- 验证：`selftest` **595**（新增 BF 组 40 项：8 个体系的环数/环键/双键/交替/超价 + 环候选门槛 + 价态开关）、
  `regress_features` **65**（新增芳香键开关、两个 GUI 开关、xyz 文件档全单键、7 个稠环体系端到端）。
  全套与其余回归共 **823 项**全过。

### 修订：芳香键画法 / 多键可见性 / 价态开关定论（2026-11-13 第三轮）

用户在验收芳香环显示时提了三点：① 环虚线应该在里面，`bond_naphthalene` 有一根画到环外；
② 双键/芳键不够明显，是加大空隙还是给分子加轮廓；③ 价态约束到底做什么、要不要默认开。

**① 环虚线必须朝环内（真 bug）**
以前芳香键是「两股对称偏 ±sep/2」，偏移方向只由 `perp` 的正负决定，而 `localPlanePerp()` 只保证
「垂直于键轴、落在分子平面内」，**符号是任意的** → 同一张图里有的虚线在环内、有的跑到环外。
现在：
- `ringInfo(..., wantCycles)` 回传**环的顶点序列**；
- 新增 `ringDirs()`：每个芳香键 → 指向它所属环**环心**的单位方向（稠环共用边属于两个环 → 两个方向）；
- `bondStrands()` 的芳香分支改成「**实线留在键轴上**（构成环的清晰轮廓）+ 虚线朝环内侧偏移
  `AROM_INSET(1.15) × sep`」；共用边两侧各画一条 → 稠环两个环都有完整的内圈弧。
- 线的粗细：内圈虚线 0.55×（比实线细）、虚线段更长（step 0.42 / duty 0.50），不再像一串珠子。

**② 多键可见性**：`bondSep` 默认 **2.2 → 2.8**（棍半径 0.13 时两股中心距 0.286 → 0.364 Å）。
实测正面看双键两股已能明显分开；早期值下两股几乎贴合、看起来像一根粗棒。
没有加「整体轮廓线」——那是后期合成（描边）效果，属于另一个量级的改动；这次先把键本身画清楚。

**③ 芳香环加近平面判据**（顺带发现）：`System_27.xtd` 这种三维密堆体系里，
距离判据会把折叠出来的「个头合适」的六元环也当成芳香环。现在要求环上所有原子到最佳平面的
最大偏离 < `RING_PLANE_TOL = 0.25 Å`（OpenBabel 的芳香性判定同样要求近平面）。平面分子偏离 ≈0。

**④ 价态约束开关：定论为默认开启**
- **它做什么**：距离分档会给出「一个碳连 3 根 1.35 Å 短键 → 3 根双键 → 6 价」这类不可能结构。
  价态约束在**升级双/三键**时按 `TYPICAL_VALENCE` 把关，超了就把该键降回单键（`stats.capped` 计数，
  状态栏写「N 根因价态上限降为单键」）。它**不约束连接**（连接纯距离，同 Jmol）。
- **怎么看出来**：新增夹具 `bond_overvalence.xyz`（中心碳连 3 根 1.35 Å 短键）。开关开 →
  1 双 + 2 单（中心碳 4 价，2 根被降）；开关关 → 3 双（中心碳 6 价，状态栏提示 1 个原子超价）。
- **在真实体系里触发多少**：`System_27.xtd`（12693 原子 / 11078 键 / 432 根多重键）里只触发 **5 次**，
  即「绝大多数键不受影响、少数歧义键被兜住」——正是想要的性价比，因此**保持默认开启**。

**⑤ 验证**：`selftest` **605**（新增：价态开/关对照、非平面环不判芳香、萘共用边两方向相反、
芳香键三股几何）；`regress_features` **69**（新增：萘 11 根芳香键内圈方向 + 共用边两侧、
每根虚线都指向环心、价态开关端到端）。全套 **837 项**全过。

### 修订：环判定改「距离+平面+配位数」、芳香虚线截断、价态约束改恒开（2026-11-13 第四轮）

**① System_27.xtd 的苯环终于显示成芳环（真 bug，也是本轮主要 bug）**
该文件是力场/MM 结构，苯环 C–C 被拉伸到 **1.40–1.47 Å**（最大 d/S = 0.997）。
旧判据要求环上每根键都落在 GaussView 共振档 `0.94·S`（C–C 1.429 Å）以内，
于是**一整片苯环因为其中一根键偏长而全部识别失败**：只剩 5 根芳香键 + 1 根普通单键，
Kekulé 时只能配出 2 根双键 —— 用户看到的就是「不按芳环显示」「少了一个键」。
现在实测 **11 → 80 个芳环、66 → 453 根芳香键**（perceive 仅 62 ms）。

**② 环判定的三道判据（按用户要求：不能只看距离）**
| 判据 | 规则 | 作用 |
|---|---|---|
| 距离 | 环上每根键 `d ≤ 1.00 × 共价半径和` | 只负责把「像环的」找出来（放宽到「不比单键长」，容纳变形） |
| **近平面** | 环原子到最佳平面最大偏离 < `RING_PLANE_TOL = 0.25 Å` | 排除三维密堆里折叠出来的假环 |
| **配位数 / 价态** | `canPiAtom()`：C/Si 需 σ ≤ 3（sp³ 碳 4 根 σ 键无 p 轨道可用）；N/P σ ≤ 3、O/S σ ≤ 2（可用孤对） | 挡掉环己烯、醚/胺环、氢化芳环 |

三道都过才判芳香环。环己烷（C–C 1.53/1.52 = 1.007）连距离这道都过不了；
环己烯（1.50/1.52 = 0.987）靠配位数挡掉。

**③ 支持 5 / 6 / 7 元芳环**（原来只认 5、6）：七元芳环（䓬/䓬鎓）现在也能识别，
Kekulé 双键数 = floor(n/2)（7 元 → 3 根）。新增夹具 `bond_tropylium.xyz`（C7H7⁺）。

**④ 芳香内圈虚线两端截断**（按用户要求）
以前虚线沿整根键铺满、一直顶到原子，相邻两根在顶点交叉成一团。
现在 `bondSegments(..., {trim: 0.16})` 沿键轴两端各收 16%，一圈虚线正好围成**内接的小多边形**
（六元环就是内六边形），顶点处留出干净的缺口，不再交叉。

**⑤ 价态约束键级改为恒开、撤掉 GUI 选项**（按用户要求）
它只是「升级双/三键时按典型价态把关」的内部规则，不是需要用户理解的显示选项；
保留在纯函数 API（`applyBondOrderMode(..., {valenceCap:false})`）供调试与单测。
状态栏不再出现「价态约束已关闭」。真实体系触发率很低（System_27 的 11078 根键里 1–5 次）。

**⑥ 验证**：`selftest` **619**（新增：5/7 元环、`canPiAtom` 六条、放宽后的距离门槛）、
`regress_features` **70**（价态恒开 + GUI 无该选项、内圈方向、稠环两侧）、`regress` 49、
`ms_crystal` 36、`bz_kpath` 45、`wrap_perf` 33（实例 36223、载入 2.59 s）。共 **852 项**全过。

### 新增二：加载与旋转性能（针对 12693 原子体系）

| 环节 | 改造前 | 改造后 |
|---|---|---|
| 格式嗅探 | `.xtd` 的 `sniffXTD` 只认 `<XTD>` 根，但 **MS 24.1 的 .xtd 根其实是 `<XSD>`** → 扩展名提示落空，6.3 MB 全文被挨个喂给十几个 sniff（XYZ/CIF/PDB… 都会 split 全文） | `sniffXTD` 接受 `<XSD>`/`<XTD>` 根，扩展名一次命中 |
| XML 解析 | 完整建树（12693 Atom3d + 12695 Properties + 11806 Bond… 十几万节点） | 大文档（>256 KB）走 `scanMSNodes()` 单次线性扫描，只为用到的标签建扁平伪树（MS 本来就靠 ID 引用） |
| 解析提示 | 736 个「镜像原子引用」节点逐条 `status()` + `console.log` | 汇总成 1 条；`parseFiles` / `adoptCubes` 也只逐条打前 3 条 |
| 成键检测 | `detectBonds()` 纯 O(N²) | 均匀网格空间哈希 O(N·邻域密度)，输出排序保持与旧版逐位一致（自检对照暴力法） |
| 渲染 draw call | 每个球/每半根键一个独立 Mesh ≈ **3.6 万个** | 按元素分组的 `InstancedMesh`：System_27 只要 **8 个网格 / 21 次 draw call** |
| 每帧三角形 | 12693 个 32×24 球 + 2.2 万根 20 段圆柱 ≈ **975 万** | 大体系自动 LOD（8×6 球 / 8 段圆柱 + Lambert 材质）≈ **175 万**；`大体系渲染` 下拉可强制精细（论文图）或强制简化 |

- `InstancedMesh` 必须显式 `computeBoundingSphere()` / `computeBoundingBox()`：否则 three.js 拿单位几何的
  包围球做视锥剔除，转视角会整块消失；`disposeMolecule()` 也要逐个调 `mesh.dispose()` 释放实例矩阵显存。
- LOD 阈值 1500 原子，按子窗口存；小体系仍走高模 + `MeshPhysicalMaterial`（出图质量不变）。
- 真实文件端到端：载入 **3.0 s**（含 6.3 MB 读取 + 解析 217 ms + 建场景 + 取景），
  `buildMolecule()` 重建 **42 ms**，一次 `renderAll` 21 次 draw call / 175 万三角形。
- ⚠ 无头验证的两个坑（写在这里免得以后误判「加载慢」）：① 静态服务器必须存活 —— 服务器挂掉时
  导航失败会把载入测成 40 s；② 后台标签的 `requestAnimationFrame` 会被节流，而 `rebuildAll` 的
  `busyYield()` 要等两帧 → 回归脚本必须 `Page.bringToFront`（真实用户在前台标签不受影响）。

### 顺带修掉 / 明确的边界

- `.xtd` 里 736 个 `<Atom3d ImageOf=… Visible="0"/>` 是**镜像原子引用**，不是真原子：现在跳过并汇总提示，
  不再误报「部分原子元素无法识别」；解析结果 12693 原子 / 11078 键。
- 大文档快速路径不再误报「原子节点不在标准容器内」（MS 扁平 ID 引用是正常结构）。
- `regress.mjs` / `regress_features.mjs` 里数「独立 Mesh 个数」的断言改为数 **InstancedMesh 的实例数**，
  验证意图（球/棍/键段数量）保持不变。
- 能力边界：MS 用 `ImageMapping` 表达的跨周期显示副本本版仍不导入（A2 范畴）；
  点群/空间群判定、标准 k-path 的另外 8 种 Bravais 格仍不做，见 v1.12 / v1.13 章节。

---

## [1.13.0] — 2026-11-04

> 🏷 **新增两条能力**：第一布里渊区示意绘制（C）、能带 k-path 规划与导出（D）。
> ⚠ **v1.11.0 的三项 / v1.12.0 的 A1+B 仍待用户验证**；**git 仍保持未提交**，等逐个验收后再入库。
> A2（`.xtd` + `.trj` 私有二进制轨迹、多文件配对载入）用户仍在考虑，本版**完全未动**。
> 验证：`selftest.mjs` 418 项、`regress.mjs` 49 项、`regress_features.mjs` 33 项、
> `regress_ms_crystal.mjs` 36 项、新增 `regress_bz_kpath.mjs` 45 项，全部通过；230 条 import 全解析。

### 新增一：第一布里渊区（阶段 C）

- 新建 `src/geom/brillouin.js`（纯函数，零依赖）：倒格矢 `B_i·C_j = 2πδ_ij`；
  枚举倒格矢 G 的半空间 `k·G ≤ |G|²/2`，从大立方体出发逐平面裁剪凸多面体
  （3D Sutherland–Hodgman：逐面裁剪 + 交点拼截面），输出**顶点 / 面 / 棱 / 每个面对应的 G / 体积**。
- 正确性不变量：`V(BZ) = |det B| = (2π)³/V(cell)`。四种基准格子全部命中教科书结果：
  简单立方 8/6/12（立方体）、fcc 24/14/36（截角八面体）、bcc 14/12/24（菱形十二面体）、
  六方 12/8/18（六棱柱），体积相对误差约 1e-16；任意三斜也守恒。
- 新建 `src/view/reciprocal_view.js`：半透明面 + 细圆柱棱 + Γ 点 + 高对称点小球/文字标签 +
  k-path 线段，全部 **per-pane**（`pane.bz`），关窗/清空会连材质与 canvas 纹理一起释放。
- **量纲铁律**：倒空间是 2π/Å、实空间是 Å，不能直接同场画。这里把 BZ 统一乘一个示意标量
  （外接球半径 → 0.55×晶胞平均边长×`bzScale`）并摆到晶胞旁边（`bzOffset`）。
  **形状/夹角/线段比例准确，绝对尺寸只是排版**；真实 k 值一律看导出文件。
  打开开关**不自动取景**（遵守「只增删显示对象不重置视角」），面板里给了显式的
  `⤢ 重新取景(含布里渊区)`，`frameCamera()` 会把并排的 BZ 一起纳入包围球。

### 新增二：能带 k-path 规划与导出（阶段 D）

- 新建 `src/geom/kpath.js`：路径表与高对称点按 **Setyawan & Curtarolo 2010**
  （*Comp. Mater. Sci.* 49, 299）逐项核对本机 ASE `ase/dft/kpoints.py::sc_special_points`
  与 `ase/lattice/__init__.py` 的 Bravais 变体定义。覆盖 **6 种标准格**：
  cP / cF / cI / tP / oP / hP；`GXMGRX,MR`、`GXWKGLUWLK,UX`、`GHNGPH,PN`、
  `GXMGZRAZ,XR,MA`、`GXSYGZURTZ,YT,UX,SR`、`GMKGALHA,LM,KH`（逗号 = 断点）。
- **原胞是关键**：高分点定义在原胞倒格矢基上，而用户手里的常是常规胞。
  `primitiveCell()` 按格心 F/I 把常规胞转成原胞（已是原胞时按 α≈60°/109.47° 识别，绝不二次转换）；
  导出 VASP KPOINTS 时再用 `kToFrac()` 把分数坐标**反算回当前晶胞**（即 POSCAR 那个胞）的倒格矢基。
  例如 fcc 的 X：原胞 (1/2,0,1/2) → 常规胞 (0,1,0)，W→(1/2,1,0)、K→(3/4,3/4,0)、U→(1/4,1,1/4)。
- 格型判定 = `classifyCell()` 的 7 晶系 + 文件空间群符号的**格心字母** P/I/F/C/R
  （MS `SpaceGroup@LongName` / CIF `_space_group_name_H-M_alt`；CIF 现在会把它存进 `cube.spaceGroup`）。
  判不出的格型**不硬套**，明确回落到「几何推荐」（Γ→各不等价 BZ 面心的径向线段），
  面板提示用 SeeK-path / AFLOW 生成文献可比的标准路径。
- 面板「倒空间 Brillouin / k-path」：显示开关、格型下拉、示意缩放/偏移/透明度/配色、
  三行只读信息（面数·体积 / 路径 / 警告），以及三个导出按钮：
  **VASP KPOINTS**（Line-mode / reciprocal，段间空行断开，第 2 行是纯整数）、
  **k 点清单**（两套分数坐标 + 2π/Å 笛卡尔坐标 + 路径 + 警告）、
  **JSON**（倒格矢、BZ 顶点/面/棱、全部点与线段）。路径字符串可一键复制。
- 调试句柄 `__viewer.bz`（`first/reciprocal/fracToK/kToFrac/highPoints/build/...`）与
  `__viewer.kpath`（`plan/current/lattices/options/detect/primitive/vasp/text/json/save`）。

### 顺带修掉的三处既有问题

- `io/mol_reader.js` 的 CIF 标签正则只收 `[A-Za-z0-9_.]`，把含连字符的标签整行丢掉
  （`_space_group_name_H-M_alt` 就是典型）→ 改为 `^(_[^\s]+)\s+(.+)$`。
- `ui/gui.js` 的 `row()` 收的是 **controller**（`ctrl.domElement`），却被传了 folder 的
  DOM 元素 → 隐藏静默失效（v1.11.0 起「无文件时隐藏晶胞参数面板」其实没生效）。
  现在两处都直接对 `folder.domElement.style.display` 赋值。
- `kpathVASP()` 第 2 行曾带 `! 注释`，VASP 部分版本会读失败 → 改成纯整数，采样点数写进首行注释。

### 能力边界（别误用）

- **点群 / 空间群仍不做判定**：需要原子坐标 + 对称操作枚举（spglib / FINDSYM 级）。
  空间群符号在本版只用来读格心字母，并与 7 晶系几何判定交叉校验。
- **标准路径只覆盖 6 种格型**。另外 8 种 Bravais 格（tI、oI/oF/oC、mP/mC、hR、aP…）的
  高分点依赖边长比/角度的分支参数（η/ζ/δ/φ/ψ…）且要求晶胞已按标准设定标准化，
  本版不猜、不硬套，一律回落几何推荐并给出提示。要用文献可比路径请先标准化原胞并走 SeeK-path / AFLOW。
- 六方 γ=60° 与 120° 是同一格子的两种取法；Setyawan HEX 路径按 **γ=120°** 定义，
  γ=60° 时面板会提醒先吸附/摆正再核对高分点位置。
- 文件没写空间群/格心时自动判定按 **P 格**处理，面板会提醒；实际是 I/F/C 心格子请手动选格型，
  否则高分点会错位。

---

## [1.12.0] — 2026-11-03

> 🏷 **新增两条能力**：Materials Studio `.xsd` / `.xtd` 读取；晶系判定 + 标准取向 / 按晶系吸附。
> ⚠ **v1.11.0 的三项（晶胞参数 / 键型 / 多帧）仍待用户验证**；本版在其基础上继续开发，
> **git 仍保持未提交**，等逐个验收后再入库。
> 验证：`selftest.mjs` 331 项、`regress.mjs` 49 项、`regress_features.mjs` 33 项、
> `regress_ms_crystal.mjs` 36 项，全部通过。

### 新增一：Materials Studio `.xsd` / `.xtd`

- 新建 `src/io/ms_reader.js`，通过 `registerFormat()` 挂进统一格式注册表（`boot()` 里调用一次）。
  **自带极简 XML 解析**（元素 / 属性 / 自闭合 / 注释 / CDATA / 实体 / 命名空间前缀），不用 DOMParser ——
  因为 `tools/selftest.mjs` 跑在纯 Node 里没有 DOM，解析逻辑必须浏览器与自测同一份。
- 标签与属性名依据 **ASE `ase/io/xsd.py`** 核实：周期体系 `SymmetrySystem → MappingSet →
  MappingFamily → IdentityMapping` 下 `Atom3d@XYZ` 是**分数坐标**、`SpaceGroup@AVector/BVector/CVector`
  是笛卡尔晶胞向量；非周期体系 `Molecule` 下 `Atom3d@XYZ` 是笛卡尔。`Bond@Connects` 复用 v1.11.0 的 `cube.bonds`。
- 分数坐标用现成 `fractToCart()` 换算；晶胞写回 `axes`/`cell`；`Bead`、`RestrictedProperties`、
  分数坐标越界、缺元素符号等都走 `warnings[]`。MS 自带的 `System`/`LongName`/`ITNumber`/
  `OrientationBase` 存进 `cube.msSymmetry`（只读信息）。
- `.xtd` 只作**索引**：能读出结构，但明确告警「逐帧坐标在同目录隐藏 `.trj`（私有二进制），
  本查看器不解析，请在 MS 里导出 `.xyz`/`.arc` 再载入」。压缩过的 `.xsd`（PK 头）给出另存提示。

### 新增二：晶系判定与标准取向

- 新建 `src/geom/crystal.js`（纯函数）：`classifyCell()` 按 (a,b,c,α,β,γ) 的等长/直角关系判
  **7 晶系**，给置信度、偏离项、最接近晶系；含单斜「唯一轴 c」非标准设定、六方 γ=60/120 两种取法、
  IUCr 的「≠ 是不必相等而非必须不等」陷阱。`snapCellToSystem()` 吸附参数、
  `standardVectors()` 给规范取向、`reprojectAtoms()` 按分数坐标不变重投影原子、
  `orientationDelta()` 报告整体旋转角。
- **「晶胞参数 Cell」面板**新增只读「晶系判定」行（含置信度与「与文件声明一致/不符」交叉校验）、
  `⟲ 按晶系吸附`、`⤾ 摆正到标准取向` 两个显式动作；`hooks.refreshCrystalUI` 统一刷新。
- 吸附 / 摆正的目标晶系优先级：**文件自带声明 > 几何判定 > 三斜时最接近的晶系**。
  （实测：α=β=90°、γ=118° 几何上是单斜·唯一轴 c，但 MS 声明 Hexagonal → 按声明吸附到 γ=120°。）

### 修掉的「格矢集体旋转」观感

`geom/cell.js` 的 `vectorsFromParamsKeep()` 原本用矩阵反解 `Q = A_cur·A_can⁻¹` 保持取向。
数学上 Q 与 QR 分解的 Q 一致，但它是**乘积里漂出来的浮点矩阵**，不严格正交：反复拖动参数会累积误差，
格矢慢慢歪 / 转；`inv3(A_can)` 遇到近奇异晶胞还会直接退回规范取向造成突跳。
现改为每次从当前格矢重新 Gram-Schmidt 得到**严格正交**的朝向基 `orientBasis()`（`det=+1`、无累积漂移、
不求逆）→ 形状完全由六个参数决定、朝向完全由 E 决定。单测验证：任意旋转过的三斜晶胞自身参数回代精确还原、
改 `c` 后角度不变且 `orientationDelta≈0`、反复编辑 60 次无漂移。

**铁律**：参数编辑**绝不**整体旋转晶胞（原子不动）；「摆正到标准取向」是用户显式点的一次性动作，
且必须同步重投影**全部帧**的原子坐标（否则盒子与分子分离），并在 `cellBackup` 里备份原子坐标，
让「↺ 恢复文件原值」能把晶胞与原子一并退回。

### 尚未实现（按依赖链逐个交付）
- **C** 第一布里渊区示意（倒格子 + Wigner-Seitz 半空间裁剪）；
- **D** 能带 k-path 规划（Setyawan 2010 的 14 Bravais 格高分点）；
- **A2** `.trj` 私有二进制轨迹 + 多文件配对载入（无官方规范 / 样本，待拍板）。

---

## [1.11.0] — 2026-11-03

> 🏷 **新增三个查看能力**：晶胞参数（可自定义、两形式联动）、键型多样化、多帧轨迹。
> 版本号唯一来源 `src/app/version.js`；`node tools/selftest.mjs` 276 项、`tools/regress.mjs` 49 项、
> `tools/regress_features.mjs` 33 项全部通过。

### 新增一：周期性参数 — 显示与自定义（两种形式互相联动）

**做了什么**：「分子」面板下新增 **「晶胞参数 Cell」** 文件夹，用两种等价形式显示并可编辑同一组晶胞：

| 形式 | 内容 |
|---|---|
| **边长 + 夹角** | a、b、c（Å）与 α、β、γ（°） |
| **基矢 3×3** | 三条完整晶胞向量 C₀/C₁/C₂ 的 9 个分量（Å） |

- **实时双向联动**：改任一侧，另一侧立刻反算回填（真值始终是「完整晶胞向量」）。
  改参数时用 `vectorsFromParamsKeep()` **保持晶胞当前取向**，只改形状 —— 不会把摆好的晶胞突然转回标准取向。
- **手动指定晶胞**：xyz / mol2 / mol / crd 这类本身不含晶胞的文件，可以勾选「启用晶胞」手动开一个，
  随后周期性显示与晶胞盒子即可用（无原子坐标的文件会提示）。第一次改动前自动备份原值，
  「↺ 恢复文件原值」可退回。
- **退化保护**：零向量 / 三向量共面（体积 ≈ 0）的晶胞会被**拒绝且不改动数据**，只提示。

**关键约定（沿用既有）**：`cube.axes[i]` 是**格点步长**，完整晶胞向量 `C_i = dims[i] × axes[i]`；
改晶胞只重建分子 / 盒子 / 相关等值面，**不 `frameCamera()`**（不动用户摆好的视角）。

### 新增二：键型多样化（双键 / 三键 / 虚线 / 一实一虚）

- **数据层**：新增可选 `cube.bonds = [{ i, j, order, type }]`。此前**所有格式的显式键段都被丢弃**，
  `bond` 只是 `[i, j]`；现在解析：MOL2 `@<TRIPOS>BOND`（`1/2/3/ar/am`）、MDL·SDF 键块（V2000 与 V3000）、
  PDB `CONECT`（只给连接不给键级 → 一律 order=1）、CIF `_geom_bond_*_multiplicity`。
  没有显式键的文件仍走距离判据，一律 order=1。
- **渲染层**：单键 = 两段半圆柱（按两端元素着色，与原来一致）；双键 = 2 股平行偏移；三键 = 3 股；
  虚线 = 分段短圆柱；一实一虚 = 1 实 + 1 虚。偏移方向由**确定性垂直向量**算出（纯函数在 `geom/bonds.js`），不会抖动。
- **控制**：「键型」下拉 —— `自动(按文件)` / 单键 / 双键 / 三键 / 虚线 / 一实一虚（后五项是**强制**画法，
  盖掉文件键级，供示意图与检查连接关系用）；「多键间距(×棍粗)」调两股间距。均为 per-pane。

### 新增三：多帧（轨迹）显示，帧序数从 0 起

- **数据层**：`cube.frames = [{ atoms, label? }]`，**首帧不另存一份**（`frames[0].atoms === cube.atoms`），
  单帧文件不产生 `frames` 字段；`frameIndex` 按子窗口存 → **分屏时各窗可停在不同帧对比**。
- **解析**：XYZ 拼接多帧（重复「N / 注释 / N 行坐标」）、PDB `MODEL … ENDMDL`。
  末帧不完整 / 各帧原子数不一致 → **停止读取并告警**，不静默丢数据；超过上限同样告警后截断。
  PDB 的 altLoc 构象过滤**逐帧独立**（否则第 0 帧的选择会把后面所有帧的同名原子滤掉）。
- **界面**：「多帧 Frames」文件夹 —— 帧滑块（**范围 0..N-1，标题显示「帧 i / N-1」**）、上一帧 / 下一帧、
  ▶ 播放（循环，可调帧/秒）、⏮ 回到第 0 帧。单帧文件时整组隐藏。
- **换帧只换原子坐标**：晶胞与体数据不动 → **不重建等值面**、**不重新取景**（视角不会每帧跳）。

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
