// gui.js -- 主控制面板装配（lil-gui）
//
// 结构（自上而下）：
//   分子 Molecule  ├ 来源/模式/球大小/棍粗细/质感/显示/删除文件
//                 └ 周期性显示（仅文件自带晶胞时出现）
//   等值面 Isosurfaces ├ 三个「＋ 添加…」按钮
//                     └ 每条等值面一个子文件夹（见 makeIsoFolder）
//   视图 View      显示坐标系 / 盒子三件套 / 取景 / 视角预设 / 留白
//   环境 Environment 背景（模式/底色/渐变/图片/适配）+ 灯光 + 投影
//   （出图 / 动画已移到顶栏「输出 ▾」的弹窗，见 ui/export_ui.js；右侧不再有 Export 文件夹）
//   功能 Features  ← features/index.js 注册的面板（当前为空，见 docs/DEV_GUIDE.md）
//
// 本文件末尾把刷新函数注册进 app/hooks.js —— 这是 app/ 能驱动界面的唯一通道，
// 从而避免 app → ui 的反向 import（成环）。

import GUI from 'lil-gui';
import { buildCustomLookUI, setCustomVisible, atomLookOptions, bindAtomLookCtrl,
  beginCustomEdit, endCustomEdit, syncAtomLookDeleteButton } from './custom_look_ui.js';
import {
  state, MODES, BG_MODES, BG_DIRS, BG_FITS, PROJ_MODES, ATOM_COLORS, ATOM_LOOK_NAMES,
  RAMPS, ISO_PRESET_NAMES, ISO_PRESET_OPTIONS, CELL_MODES, BOND_ORDER_MODES, LOD_MODES, molDispFor,
  hasLayers, currentCube, LAYER_KEYS,
} from '../app/state.js';
import { store, molOptions, gridOptions } from '../app/store.js';
import { session } from '../app/session.js';

const LAYER_LABEL = { H: '高层 H', M: '中层 M', L: '低层 L' };
import { hooks } from '../app/hooks.js';
import { status } from '../app/status.js';
import { removeCurrentCube, loadExtraCube, setCubeCell, clearCubeCell, restoreCubeCell, gotoFrame,
  gotoFrameForCube, selectMolecule, determineSymmetry, currentSymmetry, currentEffectiveSymmetry,
  setSymmetryOverride, setSymmetryLock, clearSymmetryOverride,
  orientCurrentCellToStandard, currentKPath, exportKPath } from '../app/actions.js';
import {
  cellVectors, paramsFromVectors, vectorsFromParamsKeep, cellVolume,
} from '../geom/cell.js';
import { classifyCell, declaredSystemKey, CRYSTAL_SYSTEMS } from '../geom/crystal.js';
import { frameCount, frameLabel, clampFrame, stepFrame } from '../geom/frames.js';
import { LATTICE_OPTIONS } from '../geom/kpath.js';
import { detectLayer } from '../geom/dimension.js';
import { analyzePointGroup, symmetrize, summarizeOperations, summarizeElements, symmetryElements } from '../geom/point_group.js';
import { characterTable, parseChar } from '../geom/character_tables.js';
import { selectSubgroup, commonSubgroups } from '../geom/subgroups.js';
import { SPACE_GROUPS, POINT_GROUPS, SYSTEM_ORDER } from '../geom/space_groups.js';
import { WRAP_MODES } from '../geom/wrap.js';
import { exportPNG } from '../app/export_png.js';
import { exportAnimationWebM, exportAnimationGIF, exportAnimationFrames } from '../app/animation_export.js';
import { frameCamera, setProjection, setViewPreset, updateFrustum } from '../view/camera.js';
import { buildBZ, disposeBZ, buildPrimitiveCell, disposePrimitiveCell, updateBZMaterial } from '../view/reciprocal_view.js';
import { resetOverlayView, setOverlayZoom, setOverlayPlanar, setOverlayFocused } from '../view/panes.js';
import { buildSymmetry } from '../view/symmetry_view.js';
import { applyBackground, applyLights, applyEnvIntensity, fitUV } from '../view/environment.js';
import { buildMolecule, updateAtomLook, updateAtomColor, setMoleculeVisible } from '../view/molecule.js';
import { buildCellBox, disposeCellBox } from '../view/cell_box.js';
import {
  addIso, rebuildIso, refreshIsoMat, recolorIso, autoRangeIso,
  removeIso, applyIsoPeriodic, isoNeedsWrap, applyIsoPreset,
} from '../view/isosurface.js';
import { addFineTuneInline, addRangeRow, addCellParamRow, addCellMatrix, addFrameTransportRow } from './widgets.js';
import { buildFeaturePanels } from '../features/index.js';

/** 界面层可变状态（lil-gui 对象都属于 UI，不进 state/store） */
export const U = {
  gui: null,
  molFolder: null, envFolder: null, molPeriodicFolder: null, periodicSymFolder: null, cellFolder: null, symFolder: null, isoRoot: null,
  cellCtrls: [],        // 盒子三件套（显示盒子/盒颜色/盒线粗），无晶胞时整组隐藏
  exportModeCtrl: null, exportFmtCtrl: null, exportQualityCtrl: null,
  // 「晶胞参数」面板（v1.11.0）
  cellFolder: null, cellEnableCtrl: null, cellModeCtrl: null, cellRestoreCtrl: null,
  cellParamCtrls: [],   // a,b,c,α,β,γ（自绘数值行，controller-like）
  cellVecCtrls: [],     // 基矢矩阵 9 个分量（自绘数值格，controller-like）
  cellMatBox: null,     // 3×3 矩阵整块 DOM（随「输入形式」显隐）
  // 「对称性」（moyo/spglib）：文件声明 / 未判定 + 手动判定按钮 + VESTA 式分级信息
  symInfoBox: null,
  ctBox: null, subgroupCtrl: null,   // 特征表 + 子群选择（v1.21.7）
  crystalDetermineCtrl: null, crystalSymprecPresetCtrl: null, crystalSymprecCtrl: null,
  symSystemCtrl: null, symPointCtrl: null, symSpaceCtrl: null, symLockCtrl: null, symResetCtrl: null,
  animFolder: null,
  // 「多帧」面板（v1.11.0）
  frameFolder: null, frameIdxCtrl: null, framePlayCtrl: null,
  frameTimers: new Map(),  // Map<cube, timer>：每个分子各自的播放定时器
  frameTransport: null,   // 紧凑播放按钮行（首帧/上一帧/播放/下一帧/末帧/倒放/循环）
  // 「倒空间 / 布里渊区 / k-path」（v1.13.0）
  bzFolder: null, bzInfoCtrl: null, bzPathCtrl: null, bzWarnCtrl: null,
  bzModeCtrl: null, bzShowCtrl: null,
  // 「周期性折叠」（v1.14.0）：无晶胞文件时整组隐藏
  wrapCtrl: null, wrapResetCtrl: null, lodCtrl: null,
  periodicRows: [],      // 周期性显示的自绘行 + 控件，合并进「晶胞与盒子」后按有无晶胞单独显隐
};

// 兼容旧回归/外部脚本的 `U.frameTimer`：它代表**当前分子**的定时器，真实状态按 cube 存在 frameTimers 里。
Object.defineProperty(U, 'frameTimer', {
  get() { const c = store.cubes[state.molCube]; return c ? (U.frameTimers.get(c) || null) : null; },
  set(v) {
    const c = store.cubes[state.molCube];
    if (!c) return;
    if (v) U.frameTimers.set(c, v); else U.frameTimers.delete(c);
  },
  enumerable: true, configurable: true,
});

/**
 * 「晶胞参数」的输入代理（UI 层对象，**不进 state**：它是面板的输入缓冲，不是渲染状态）。
 * 两种形式各占一组字段，任一改动后另一组立刻由 refreshCellUI() 反算回填 —— 这就是「联动」。
 */
const CE = {
  enabled: false,
  a: 0, b: 0, c: 0, alpha: 90, beta: 90, gamma: 90,
  v0x: 0, v0y: 0, v0z: 0, v1x: 0, v1y: 0, v1z: 0, v2x: 0, v2y: 0, v2z: 0,
};

/** 对称性判定的输入缓冲：moyo 只吃 symprec（Å）和 setting，不用长度%/角度° */
const CT = { symprecPreset: '标准', symprec: 0.05, symCube: null };
const SYMPREC_PRESETS = { '严格': 0.01, '标准': 0.05, '宽松': 0.1 };

/** 手动覆盖晶系/点群/空间群的界面缓冲；true 时防止 setValue 触发 onChange 递归 */
const SYMUI = { system: 'auto', pointGroup: 'auto', spaceGroupNumber: 0, locked: false, syncing: false };
const SYSTEM_OPTIONS = { '自动（按文件/判定）': 'auto',
  ...Object.fromEntries(SYSTEM_ORDER.map(k => [`${CRYSTAL_SYSTEMS[k].zh} ${CRYSTAL_SYSTEMS[k].en}`, k])) };
const POINT_GROUP_OPTIONS = { '自动（按空间群）': 'auto',
  ...Object.fromEntries(POINT_GROUPS.map(p => [`${p.name} · ${CRYSTAL_SYSTEMS[p.system].zh}`, p.name])) };
const SPACE_GROUP_OPTIONS = { '自动（按文件/判定）': 0,
  ...Object.fromEntries(SPACE_GROUPS.map(g => [`No.${String(g.number).padStart(3, '0')}  ${g.hm}`, g.number])) };

/** 「倒空间」面板的只读显示缓冲（v1.13.0；不进 state，纯 UI 文案） */
const BZ = { info: '（无晶胞）', path: '—', warn: '—' };
/** BZ 重画去重：切子窗口/换来源时 refreshBZUI 会被调用多次，参数没变就不重建几何 */
let lastBZKey = '';

/** 基矢矩阵的三行（对应 CE 的字段名）；行标签 a1/a2/a3、列头 x/y/z（v1.14.0 验收要求） */
const CELL_VEC_KEYS = [['v0x', 'v0y', 'v0z'], ['v1x', 'v1y', 'v1z'], ['v2x', 'v2y', 'v2z']];
const CELL_MAT_ROWS = ['a1', 'a2', 'a3'];
const CELL_MAT_COLS = ['x', 'y', 'z'];

/** 装配全部面板（只调一次；等值面文件夹之后动态增删） */
export function buildGUI() {
  const gui = new GUI({ title: '统一控制', width: 320 });
  U.gui = gui;

  // ---------------------------------------------------------------- 分子
  /** 控件锁定：棍式/线式锁球大小（球=键半径），CPK 锁棍粗细（CPK 无棍） */
  U.syncMolSizeControls = function syncMolSizeControls() {
    const mode = state.layerUI.molMode;
    const ballLocked = (mode === 'stick' || mode === 'line');
    if (U.ballScaleCtrl) {
      if (ballLocked) U.ballScaleCtrl.disable(); else U.ballScaleCtrl.enable();
      U.ballScaleCtrl.domElement.classList.toggle('locked', ballLocked);
    }
    const bondLocked = (mode === 'cpk');
    if (U.bondRadiusCtrl) {
      if (bondLocked) U.bondRadiusCtrl.disable(); else U.bondRadiusCtrl.enable();
      U.bondRadiusCtrl.domElement.classList.toggle('locked', bondLocked);
    }
  };

  /** 分层控件显隐：仅可分层文件显示开关；开关开时显示「编辑层」下拉 */
  U.syncLayerControls = function syncLayerControls() {
    const cube = currentCube(), can = hasLayers(cube);
    const on = can && !!state.oniomLayers;
    if (U.layerCtrl) U.layerCtrl.domElement.style.display = can ? '' : 'none';
    if (U.layerIdxCtrl) U.layerIdxCtrl.domElement.style.display = on ? '' : 'none';
    if (U.layerVisibleCtrl) U.layerVisibleCtrl.domElement.style.display = on ? '' : 'none';
    if (!on || !cube || !cube.gaussian || !cube.gaussian.layers) return;
    // 层选项按文件实际存在的层生成（如 0706 只有 H/M，不显示 L）
    const present = Object.keys(cube.gaussian.layers).filter(k => ['H','M','L'].includes(k));
    // 用 DOM 隐藏不存在的层选项（不能调 controller.options()——它会销毁并新建 controller）
    const sel = U.layerIdxCtrl?.domElement?.querySelector('select');
    if (sel) {
      for (const o of sel.options) {
        const k = LAYER_KEYS.find(k => LAYER_LABEL[k] === o.textContent);
        o.hidden = !!k && !present.includes(k);
      }
    }
    // 当前层不在文件里 → 回到第一层
    const cur = LAYER_KEYS[state.layerIdx || 0];
    if (present.length && !present.includes(cur)) state.layerIdx = LAYER_KEYS.indexOf(present[0]);
  };

  U.molFolder = gui.addFolder('分子 Molecule');
  U.molFolder.add(state, 'molCube', molOptions()).name('分子来源').onChange(v => selectMolecule(v));
  U.molModeCtrl = U.molFolder.add(state.layerUI, 'molMode', MODES).name('显示模式').onChange(v => {
    state.layerUI.ballScale = (v === 'cpk') ? 0.85 : 1.35;   // CPK 用 vdW 半径，尺度不同
    // 棍式/线式的球半径 = 该模式键半径（与元素无关、与键相切），球大小不可调
    U.syncMolSizeControls();
    buildMolecule();
    hooks.refreshMolUI();
    // 切显示模式不重新取景：保留用户当前视角（与周期设置一致）
  });
  // 分层显示（GaussView 风格）；仅对含层标记的文件出现，且默认开启
  U.layerCtrl = U.molFolder.add(state, 'oniomLayers').name('分层显示')
    .onChange(() => { U.syncLayerControls(); buildMolecule(); hooks.refreshMolUI(); }).listen();
  U.layerIdxCtrl = U.molFolder.add(state, 'layerIdx',
    { '高层 H': 0, '中层 M': 1, '低层 L': 2 }).name('编辑层')
    .onChange(() => { hooks.refreshMolUI(); }).listen();
  U.layerVisibleCtrl = U.molFolder.add(state.layerUI, 'visible').name('显示该层')
    .onChange(() => { buildMolecule(); hooks.refreshMolUI(); }).listen();
  U.ballScaleCtrl = U.molFolder.add(state.layerUI, 'ballScale', 0.1, 3.0, 0.01).name('球大小')
    .onFinishChange(buildMolecule).listen();
  addFineTuneInline(U.ballScaleCtrl, 0.05);
  U.bondRadiusCtrl = U.molFolder.add(state.layerUI, 'bondRadius', 0.02, 0.5, 0.005).name('棍粗细')
    .onFinishChange(buildMolecule).listen();
  addFineTuneInline(U.bondRadiusCtrl, 0.01);
  U.syncMolSizeControls();
  // 原子质感：预设（塑料/金属/玻璃/陶土/荧光）+ 自定义（选中即展开就地编辑面板）
  const atomLookCtrl = U.molFolder.add(state, 'atomLook', atomLookOptions())
    .name('原子质感').onChange(v => {
      if (Object.values(ATOM_LOOK_NAMES).includes(v)) {
        endCustomEdit();
        setCustomVisible(false);
      } else {
        beginCustomEdit(v);
        setCustomVisible(true);
      }
      updateAtomLook();
      syncAtomLookDeleteButton();
    });
  U.atomLookCtrl = atomLookCtrl;
  bindAtomLookCtrl(atomLookCtrl);
  buildCustomLookUI(U.molFolder, U);
  // 配色：所有模式（含线式的细棍）都是材质着色 → 就地改色，不重建几何
  U.molFolder.add(state, 'atomColor', ATOM_COLORS).name('原子配色').onChange(() => {
    updateAtomColor();
  });
  // 成键比例：共价半径和的倍数上限。调大能补上长一点的键（金属-金属、氢键争议键），
  // 调小能去掉勉强够得着的接触。改完必须重建（键的几何要重算）。
  // ---- 键级来源（v1.14.0）：是否显示多键、键级从哪来 ----
  const bomCtrl = U.molFolder.add(state, 'bondOrderMode', BOND_ORDER_MODES).name('成键方式')
    .onChange(() => { buildMolecule(); hooks.refreshMolUI(); }).listen();
  bomCtrl.domElement.title = '· 全单键：所有键画成单实线。\n'
    + '· 基于文件：只信文件 —— MDL / MOL2 / CIF 的键级 + PDB「重复 CONECT」非标准约定（Jmol 兼容）；'
    + '文件只给连接不给键级时（标准 PDB、MS xsd/xtd）沿用文件连接、只按距离判键级；'
    + '**文件完全没有键信息时（xyz / cube / crd）全按单键显示，不做推断**。\n'
    + '· 基于距离（静态）：忽略文件键级，按 GaussView 式共价半径阈值重判连接与键级（含单键），'
    + '并识别 5/6 元芳香环；选中时算一次并缓存，多帧播放走增量更新、不逐帧重算。\n'
    + '· 基于距离（动态）：同一套距离判据，但每一帧都重新判断连接与键级；适合构型变化导致成键改变的过程。\n'
    + '⚠ 距离推断是**可视化层面的形式键级**，非 Wiberg/Mayer 量子化学键级；'
    + '金属配位、超价、自由基/离子等电荷转移体系会失真（价态上限只按中性常见价态）。';

  // ---- 芳香键画法（v1.14.0，2026-11-13）：一实一虚 ⇄ Kekulé 交替 ----
  U.aromCtrl = U.molFolder.add(state, 'bondAromatic').name('芳香键(一实一虚)')
    .onChange(() => { buildMolecule(); hooks.refreshMolUI(); }).listen();
  U.aromCtrl.domElement.title = '开：芳香环 = **环的实线轮廓 + 环内一圈虚线**（离域表示）。'
    + '实线留在键轴上，虚线朝环心偏移；稠环的共用边两侧各画一条。\n'
    + '关：把芳香环 **Kekulé 化**成交替的单/双键（每个环原子至多参与一根双键，稠环同样适用）。\n'
    + '芳香环的来源：MOL2 的 ar / CIF 的 _geom_bond_type A，以及「基于距离」档下识别出的 5/6 元共轭环。\n'
    + '「全单键」档下本开关无效。';

  // 多键间距：双键/三键两股之间的距离 = 该值 × 棍粗细
  const sepCtrl = U.molFolder.add(state, 'bondSep', 1.0, 5.0, 0.05).name('多键间距(×棍粗)')
    .onFinishChange(() => buildMolecule()).listen();
  addFineTuneInline(sepCtrl, 0.1);

  addFineTuneInline(U.molFolder.add(state, 'bondScale', 0.80, 1.60, 0.01).name('成键比例')
    .onFinishChange(() => buildMolecule()).listen(), 0.02);
  U.molFolder.add(state, 'showMol').name('显示分子').onChange(v => setMoleculeVisible(v));

  // ---- 大体系渲染 LOD（v1.14.0）----
  U.lodCtrl = U.molFolder.add(state, 'atomLod', LOD_MODES).name('大体系渲染')
    .onChange(() => buildMolecule()).listen();
  U.lodCtrl.domElement.title =
    '大体系的瓶颈是三角形数量（12693 个 32×24 球 ≈ 975 万三角形），不是 draw call。\n'
    + '· 自动：原子数 > 1500 时自动用 8×6 低模球 / 8 段圆柱 + Lambert 材质，三角形降到约 1/7，旋转流畅。\n'
    + '· 强制精细：始终用 32×24 高模 + MeshPhysicalMaterial（论文级出图；大体系会卡）。\n'
    + '切换只重建几何，不重新取景。';
  // v1.15.0：插入的各分子恒同时显示，旧「叠加显示其它结构」开关已无意义 → 移除。
  // 面板里的按钮走「插入」路径（并入当前子窗口，成为另一个独立设置的分子）。
  const addMolCtrl = U.molFolder.add({ a: () => document.getElementById('insert').click() }, 'a').name('＋ 插入分子…');
  addMolCtrl.domElement.title = '把结构插入当前子窗口：它与已有分子同时显示，但显示 / 周期 / 多帧 / 晶胞盒各自独立；\n'
    + '用上方的「分子来源」下拉选择要设置哪一个。';
  U.molFolder.add({ a: () => removeCurrentCube() }, 'a').name('✖ 删除当前文件');

  // ---- 周期性显示（并入「晶胞与盒子」大面板；只在当前来源自带晶胞时出现）----
  // 改周期设置**不**调用 frameCamera()，否则用户的视角每次都被重置
  U.periodicSymFolder = gui.addFolder('周期性与对称性 Periodicity & Symmetry');
  U.cellFolder = U.periodicSymFolder.addFolder('晶胞与盒子 Cell & Box');
  U.symFolder = U.periodicSymFolder.addFolder('对称性 Symmetry');
  U.molPeriodicFolder = U.cellFolder;      // 兼容旧脚本：它就是合并后的同一面板
  const rebP = () => { buildMolecule(); };
  const mkR = (l, h, lab) => {
    const row = addRangeRow(U.cellFolder, state.molP, l, h, lab, rebP, { includeZero:true });
    U.periodicRows.push(row); return row;
  };
  mkR('xLo', 'xHi', 'x'); mkR('yLo', 'yHi', 'y'); mkR('zLo', 'zHi', 'z');
  // ---- 周期性折叠（v1.14.0，放在「周期性显示」分组内）----
  // 只改显示用坐标、不动 cube.atoms / frames，所以「不折叠」是**无损恢复**。
  // ⚠ 切换模式会让分子的空间范围从多个周期突然收进一个盒子 → 必须重新取景（否则看到空画面），
  //   这与「只增删显示对象的开关不要取景」不矛盾：这里是几何整体变位，不是加/减一个可见物。
  const reWrap = () => { buildMolecule(); frameCamera(); };
  U.wrapCtrl = U.cellFolder.add(state, 'atomWrap', WRAP_MODES).name('折叠进盒子')
    .onChange(reWrap).listen();
  U.periodicRows.push(U.wrapCtrl.domElement);
  U.wrapCtrl.domElement.title =
    '文件里的原子常被摆在不同周期副本位置（如 MS .xtd 的分数坐标可到 ±4），直接画是一大片散开的超晶格。\n'
    + '· 不折叠：完全按文件原值（MS 的 PeriodicDisplayType="Original"）。\n'
    + '· 全部折叠(逐原子)：每个原子取模进 [0,1)³；跨边界的键会在周期边缘截断成两截，不再在盒内相连。\n'
    + '· 折叠但保持成键分子完整：用键把原子并成分子，整组平移进盒（不逐原子取模）；\n'
    + '  跨边界分子会有一部分探出盒外，文件已按周期取模的「边缘直接键连分子」保持原样不折叠 —— 对应 MS 直出图。\n'
    + '⚠ 只改显示坐标，原始数据不动；随时选「不折叠」即可恢复。切换后会自动重新取景。';
  U.wrapResetCtrl = U.cellFolder.add({
    a: () => { state.atomWrap = 'off'; reWrap(); hooks.refreshMolUI(); },
  }, 'a').name('↺ 不折叠（恢复文件原值）');
  U.periodicRows.push(U.wrapResetCtrl.domElement);
  U.wrapResetCtrl.domElement.title = '一键回到载入时的坐标（等价于把「折叠进盒子」选成「不折叠」）。';

  // ---- 晶胞参数（显示 + 自定义；「边长+夹角」⇄「基矢 3×3」实时联动）----
  // 数据真值是 cube 的**完整晶胞向量**（cellVectors = axes × dims）；两种形式只是同一组向量的两种写法。
  // 无晶胞的文件（xyz/mol2/mol/crd）也可以在这里**手动开一个晶胞** → 周期性显示与盒子随即可用。
  U.cellEnableCtrl = U.periodicSymFolder.add(CE, 'enabled').name('启用周期性').onChange(v => {
    const c = store.cubes[state.molCube];
    if (!c) { refreshCellUI(); return; }
    if (!v) {
      // clearCubeCell 可能被「对称性锁定」拒绝（返回 false）——此时必须把勾选状态拨回去，
      // 否则界面显示"未启用周期性"而晶胞其实还在，面板与实际不符。
      if (clearCubeCell(c) === false) {
        CE.enabled = !!(c && c.hasCell !== false);
        if (U.cellEnableCtrl) U.cellEnableCtrl.updateDisplay();
        refreshCellUI();
      }
      return;
    }
    // 打开：原本就有合法晶胞 → 不用动；没有 → 用「包住分子的正交盒子」给个起点，再让用户改成真实晶胞
    const cur = (c.hasCell !== false) ? cellVectors(c) : null;
    if (cur && cellVolume(cur) > 1e-6) { refreshCellUI(); return; }
    const box = atomBox(c.atoms);
    if (!box) { status('⚠ 该文件没有原子坐标，无法给出初始晶胞'); refreshCellUI(); return; }
    const pad = 1.0;
    const o = box.lo.map(v => v - pad);
    const C = [0, 1, 2].map(k => {
      const v = [0, 0, 0]; v[k] = Math.max(0.5, box.size[k] + 2 * pad); return v;
    });
    setCubeCell(C, c, { origin: o });
    status(`已按分子包围盒（各向外扩 ${pad} Å）给出初始正交晶胞，请再按需要改成真实晶胞；` +
           '改完可用「周期性显示」复制镜像、「显示盒子」画边框。');
  });
  U.cellEnableCtrl.domElement.title = '文件自带晶胞（cif / pdb / poscar / cube…）时这里默认就是开的。\n'
    + 'xyz / mol2 / mol / crd 不含晶胞信息 —— 勾选它可以**手动指定**一个，随后即可周期性显示、画晶胞盒子。';

  U.cellModeCtrl = U.cellFolder.add(state, 'cellMode', CELL_MODES).name('输入形式')
    .onChange(() => refreshCellUI());

  // 形式一：边长 + 夹角 —— **无滑块**的输入行 [标签][− 输入框 ＋]。
  // ⚠ 改任一个仍保持晶胞当前取向（只改形状，见 vectorsFromParamsKeep）；
  //   输入过程中绝不重建，按 Enter / 移开焦点才写回（± 按钮是明确动作，立即生效）。
  const paramDefs = [
    ['a', 'a (Å)', 0.1, 200, 0.1], ['b', 'b (Å)', 0.1, 200, 0.1], ['c', 'c (Å)', 0.1, 200, 0.1],
    ['alpha', 'α (°)', 1, 179, 1], ['beta', 'β (°)', 1, 179, 1], ['gamma', 'γ (°)', 1, 179, 1],
  ];
  for (const [key, label, min, max, step] of paramDefs) {
    const cell = addCellParamRow(U.cellFolder, label, {
      get: () => CE[key],
      set: v => { CE[key] = v; },
      onCommit: () => applyCellEdit('params', key),
      step, min, max, digits: 4,
      title: `${label}：输入数值后按回车才生效；两侧的 −/＋ 每次 ${step}，点击立即生效`,
    });
    U.cellParamCtrls.push(cell);
  }

  // 形式二：3×3 基矢矩阵，三行 a1/a2/a3、列头 x/y/z（Å，世界坐标分量）。
  // 数值同样截断显示、输入完成才生效；改完由 refreshCellUI() 反算回填参数侧，联动不变。
  const mat = addCellMatrix(U.cellFolder, CELL_MAT_COLS, CELL_MAT_ROWS,
    CELL_VEC_KEYS.map((ks, i) => ks.map((k, j) => ({
      get: () => CE[k],
      set: v => { CE[k] = v; },
      onCommit: () => applyCellEdit('vectors'),
      step: 0.1, digits: 4,
      title: `基矢 ${CELL_MAT_ROWS[i]} 的 ${CELL_MAT_COLS[j]} 分量 (Å)：输入后按回车才生效；−/＋ 每次 0.1`,
    }))));
  U.cellMatBox = mat.box;
  U.cellVecCtrls.push(...mat.cells);

  U.cellRestoreCtrl = U.cellFolder.add({ a: () => restoreCubeCell() }, 'a').name('↺ 恢复文件原值');
  U.cellRestoreCtrl.domElement.title = '退回该文件载入时的晶胞（含「原本没有晶胞」这种情况）。\n只有在晶胞被改过之后才出现这一项。';

  // ---- 对称性（moyo/spglib）：文件声明 / 未判定 + 手动结构判定 ----
  // 判定走 Worker 里的 moyo-wasm：空间群 → 晶系/格系/Bravais/Wyckoff；不再做几何猜晶系。
  U.symInfoBox = document.createElement('div');
  U.symInfoBox.className = 'symTree';
  U.symInfoBox.title = 'Setting number（设置编号）不是空间群编号：它选择该空间群的一种标准设定，'
    + '包括唯一轴/晶轴顺序、原点选择（origin choice 1/2）和单斜胞选择。'
    + '例如 P 2_1/c (#14) 的 1–3 是 b 轴三种胞选择，4–6 是 c 轴，7–9 是 a 轴；F m -3 m (#225) 只有 1 种。\n'
    + '来源：基于文件 / 基于结构判定（moyo-wasm）。';
  U.symInfoBox.innerHTML = '<div class="symEmpty">（无晶胞）</div>';
  U.cellFolder.$children.appendChild(U.symInfoBox);
  // 特征表（只读 DOM；点群判定后填充，无晶胞时显示）
  U.ctBox = document.createElement('div');
  U.ctBox.className = 'symTree';
  U.ctBox.style.cssText = 'max-height:260px;overflow:auto;font-family:var(--font-mono);font-size:11px;';
  U.ctBox.innerHTML = '';
  U.symFolder.$children.appendChild(U.ctBox);
  // 子群选择（lil-gui 下拉；选项在判定后动态刷新）
  U.subgroupState = { group: '—' };
  U.subgroupCtrl = U.symFolder.add(U.subgroupState, 'group', ['—']).name('子群选择')
    .onChange(v => {
      const c = store.cubes[state.molCube];
      const pg = c && c.pointGroupState && c.pointGroupState.result;
      if (!pg) return;
      if (!v || v === '—') c.pointGroupState.subgroup = null;
      else {
        const g = selectSubgroup(pg, v);
        c.pointGroupState.subgroup = g;
        if (g && !g.ok) status(`子群 ${v} 为近似筛选（得到 ${g.schoenflies}）`);
      }
      buildSymmetry();
      refreshCrystalUI();
    });
  U.subgroupCtrl.domElement.title = '从当前点群筛出一个子群的对称操作，对称元素按子群显示。\n'
    + '复杂降阶（如 D6h→D3h）为近似筛选，状态栏会提示。';

  // ---- 手动覆盖：晶系 / 点群 / 空间群三者互相约束 ----
  U.symSystemCtrl = U.cellFolder.add(SYMUI, 'system', SYSTEM_OPTIONS).name('晶系')
    .onChange(() => applySymSelection('system'));
  U.symSystemCtrl.domElement.title = '手动指定晶系。选定后会自动挑一个该晶系的空间群，并据此确定点群；\n'
    + '锁定时晶胞参数会按该晶系约束。选「自动」清除手动覆盖。';

  U.symPointCtrl = U.cellFolder.add(SYMUI, 'pointGroup', POINT_GROUP_OPTIONS).name('点群')
    .onChange(() => applySymSelection('point'));
  U.symPointCtrl.domElement.title = '32 个晶体学点群之一。选择点群会自动确定晶系，并在该点群内挑一个空间群；\n'
    + '选「自动」时按空间群/晶系的标准点群处理。';

  U.symSpaceCtrl = U.cellFolder.add(SYMUI, 'spaceGroupNumber', SPACE_GROUP_OPTIONS).name('空间群')
    .onChange(() => applySymSelection('space'));
  U.symSpaceCtrl.domElement.title = '230 个 ITA 空间群。选定后自动推出晶系与点群；\n'
    + '这是分类覆盖，不会重新计算对称操作或 Wyckoff 位置。';

  U.symLockCtrl = U.cellFolder.add(SYMUI, 'locked').name('🔒 锁定对称性')
    .onChange(v => {
      if (SYMUI.syncing) return;
      setSymmetryLock(v);
      refreshCrystalUI();
    });
  U.symLockCtrl.domElement.title = '锁定后：① 重新判定不会覆盖手动晶系/点群/空间群；\n'
    + '② 晶胞参数与格矢编辑会按选定晶系自动投影并提示。解锁后手动分类仍保留。';

  U.symResetCtrl = U.cellFolder.add({ a: () => { clearSymmetryOverride(); refreshCrystalUI(); } }, 'a')
    .name('↺ 恢复判定结果');
  U.symResetCtrl.domElement.title = '清除手动覆盖和锁定，回到文件声明 / moyo 判定结果。';

  U.crystalDetermineCtrl = U.cellFolder.add({ a: async () => {
    try { await determineSymmetry({ symprec: CT.symprec }); }
    catch (err) { status(`空间群判定失败：${err && err.message ? err.message : err}`); }
  } }, 'a').name('⚙ 判定空间群');
  U.crystalDetermineCtrl.domElement.title = '用 moyo-wasm 从晶胞 + 原子坐标判定空间群，再查表给出晶系/格系/Bravais。\n'
    + '不修改晶胞与原子坐标；判定结果按分子各自保存。';
  // 非周期体系（团簇 / 分子）的点群判定：与空间群互斥显示，同一按钮位置。
  U.pointGroupCtrl = U.cellFolder.add({ a: () => {
    const c = store.cubes[state.molCube];
    if (!c || !c.atoms || c.atoms.length < 2) { status('当前分子原子不足，无法判定点群'); return; }
    const t0 = performance.now();
    // 大体系（如 C60，60 原子）判定约 100–150 ms；先刷出「判定中」再计算，
    // 避免点击后界面短暂无响应让人以为卡住。
    status(`点群判定中…（${c.atoms.length} 个原子）`);
    setTimeout(() => {
      try {
        if (c !== store.cubes[state.molCube]) return;   // 切分子/切窗后丢弃过期结果
        const r = analyzePointGroup(c.atoms, { tolerance: 0.1 });
        if (!r) { status('点群判定失败'); return; }
        c.pointGroupState = { result: r, at: Date.now() };
        buildSymmetry();
        refreshCrystalUI();
        status(`分子点群：${r.schoenflies}（${r.hermann}），${r.nOps || '∞'} 个对称操作，`
          + `耗时 ${(performance.now()-t0).toFixed(0)} ms`);
      } catch (err) {
        status(`点群判定失败：${err && err.message ? err.message : err}`);
      }
    }, 16);
  } }, 'a').name('⚙ 判定分子点群');
  U.symmetrizeCtrl = U.cellFolder.add({ a: () => {
    const c = store.cubes[state.molCube];
    const pg = c && c.pointGroupState && c.pointGroupState.result;
    if (!pg || !pg.operations || !pg.operations.length) { status('请先判定分子点群'); return; }
    const sym = symmetrize(c.atoms, pg, { tolerance: pg.tolerance });
    if (!sym || sym.length !== c.atoms.length) { status('对称化失败'); return; }
    // 写回当前帧原子（不增帧、不动晶胞），重建分子
    for (let i = 0; i < c.atoms.length; i++) c.atoms[i].xyz = sym[i].xyz.slice();
    if (c.frames && c.frames.length) { /* frames[0] 与 atoms 共享时不另写 */ }
    buildMolecule();
    buildSymmetry();
    hooks.refreshMolUI && hooks.refreshMolUI();
    status(`已按 ${pg.schoenflies} 对称化，最大校正 ${sym.maxShift.toFixed(4)} Å`);
  } }, 'a').name('↺ 按点群对称化');
  U.symmetrizeCtrl.domElement.title = '把当前畸变结构投影到最近的高对称构型（libmsym msymSymmetrizeElements 思路）：\n'
    + '每个原子取其在所有对称操作下像的平均位置。会修改当前分子的原子坐标。';
  // 挂在「对称性」面板：与周期性无关（团簇默认无晶胞也要能显示）
  U.showSymCtrl = U.symFolder.add(state, 'showSym').name('显示对称元素')
    .onChange(() => { buildSymmetry(); refreshCrystalUI(); });
  U.showSymCtrl.domElement.title = '画出点群的对称元素（旋转轴红橙、镜面淡蓝半透明、反演中心金黄、反轴淡紫）。\n'
    + '按当前取景半径截断为示意尺寸；需先判定分子点群。\n'
    + '勾选后下方会按**操作构成**逐类列出开关（如 24×C5、20×S6、15×σ…），默认全显示。';

  // 按操作构成分类的开关：判定后动态重建（C60 会有 8 项：E/C2/C3/C5/i/σ/S6/S10）
  U.symElemCtrls = [];
  U.pointGroupCtrl.domElement.title = '对**非周期体系**（团簇/分子）识别点群：去质心 → 枚举旋转轴与镜面 → 按元素匹配原子 → spglib 点群表。\n'
    + '双原子/线性分子给 C∞v / D∞h；其余给 32 种晶体学点群之一。容差固定 0.1 Å，判定按分子各自保存。';

  U.crystalSymprecPresetCtrl = U.cellFolder.add(CT, 'symprecPreset', Object.keys(SYMPREC_PRESETS)).name('精度档')
    .onChange(v => {
      const x = SYMPREC_PRESETS[v];
      if (x) { CT.symprec = x; U.crystalSymprecCtrl.updateDisplay(); }
    });
  U.crystalSymprecCtrl = U.cellFolder.add(CT, 'symprec', 0.001, 0.5, 0.001).name('symprec (Å)')
    .onChange(() => {
      CT.symprecPreset = '自定义';
      U.crystalSymprecPresetCtrl.updateDisplay();
    });
  U.crystalSymprecCtrl.domElement.title = 'moyo/spglib 的原子映射距离容差（Å）。严格 0.01 / 标准 0.05 / 宽松 0.1。\n'
    + '这是搜索的起点/上限，不是最终值：moyo 在迭代中可能调整容差后重试。\n'
    + '精修结构用严格，DFT 弛豫后的结构常用 0.05–0.1。';

  U.cellOrientCtrl = U.cellFolder.add({ a: () => orientCurrentCellToStandard() }, 'a').name('⤾ 摆正到标准取向');
  U.cellOrientCtrl.domElement.title = '把晶胞转到晶体学规范取向（a 沿 +x、b 在 xy 平面、c 的 z>0）。\n'
    + '只改朝向，不改 a/b/c/角度；按分数坐标不变同步重投影全部帧的原子坐标。';
  U.cellFolder.close();

  // ---- 多帧（轨迹）：**帧序数从 0 起**，按子窗口存 → 分屏时各窗可停在不同帧 ----
  // 只在文件确实是多帧时出现（单帧文件显示这一组没有意义）。
  // 滑块范围随文件帧数重设（0..N-1），显示成「帧 i / N-1」—— 用户一眼看到 0 起与总数。
  U.frameFolder = U.molFolder.addFolder('多帧 Frames');
  U.frameIdxCtrl = U.frameFolder.add(state, 'frameIndex', 0, 0, 1).name('帧')
    // fromSlider=true 表示值来自滑块/输入框的正式提交：必须 force，否则 gotoFrame 会因
    // 「值已等于 state.frameIndex」提前返回，只动滑块不重建分子（用户报的 bug）。
    .onChange(v => gotoFrame(v, { fromSlider: true, force: true }));
  U.frameIdxCtrl.domElement.title = '帧序数**从 0 开始记**（与 VMD / Python 索引一致）。\n'
    + '换帧只换原子坐标：晶胞与体数据不动 → 不重建等值面，也不重新取景（视角不会跳）。\n'
    + '拖动滑块立即生效；在右边数字框里输入时**不会生效**，按回车才跳帧，Esc / 移开焦点撤销。';
  installDeferredFrameInput(U.frameIdxCtrl);
  // 播放按钮仍是 lil-gui controller（回归脚本按它的 button 点击），但被搬进下面的紧凑行里
  U.framePlayCtrl = U.frameFolder.add({ a: () => togglePlay() }, 'a').name('▶ 播放');
  U.framePlayCtrl.domElement.title = '播放 / 停止。方向由 ⇄ 倒放决定，到边界是绕回还是停止由 ⟳ 决定。';
  U.frameTransport = addFrameTransportRow(U.frameFolder, U.framePlayCtrl, {
    first: () => gotoFrame(0),
    prev: () => gotoFrame(state.frameIndex - 1),
    next: () => gotoFrame(state.frameIndex + 1),
    last: () => gotoFrame(frameCount(store.cubes[state.molCube]) - 1),
    reverse: () => { state.frameReverse = !state.frameReverse; syncFrameTransport(); },
    loop: () => { state.frameLoop = !state.frameLoop; syncFrameTransport(); },
  });
  syncFrameTransport();                       // 初始图标与开关状态对齐（→/∞）
  U.frameFolder.add(state, 'frameFps', 1, 60, 1).name('播放速度(帧/秒)')
    .onChange(() => { if (U.frameTimer) { stopPlay(); togglePlay(); } });   // 改速度 → 立刻按新速度重开
  U.frameFolder.close();

  // ---------------------------------------------------------------- 等值面
  U.isoRoot = gui.addFolder('等值面 Isosurfaces');
  U.isoRoot.add({ a: () => addIso() }, 'a').name('＋ 添加等值面');

  // ---------------------------------------------------------------- 视图
  const fv = gui.addFolder('视图 View');
  const axesCtrl = fv.add(state, 'showAxes').name('显示坐标系');
  axesCtrl.domElement.title = '左下角坐标轴导航器：拖动它可旋转视角，点击轴球/轴环把视角对齐到该轴（正轴看回来 / 负轴从背面看）。出图时不画它。';
  // 盒子：单元晶胞边框（只画一个周期）；仅在当前分子来源自带晶胞时可用。
  // 开关不重新取景，避免视角被重置。
  U.cellCtrls.push(fv.add(state, 'showCell').name('显示盒子').onChange(() => {
    const lens = buildCellBox();
    const c = store.cubes[state.molCube];
    let tag;
    if (!state.showCell) tag = '已隐藏盒子';
    else if (lens) tag = `已显示盒子：单元晶胞 ${lens.map(v => v.toFixed(2)).join(' × ')} Å`;
    else tag = '无法显示盒子：当前文件不含晶胞信息';
    status(tag + (c ? `　（来源 ${c.name}）` : ''));
  }));
  U.cellCtrls.push(fv.addColor(state, 'cellColor').name('盒颜色').onChange(() => buildCellBox()));
  const cRad = fv.add(state, 'cellRadius', 0.005, 0.20, 0.005).name('盒线粗')
    .onFinishChange(() => buildCellBox()).listen();
  addFineTuneInline(cRad, 0.005);
  U.cellCtrls.push(cRad);
  fv.add({ fit: () => frameCamera() }, 'fit').name('重新取景 Fit');
  fv.add({ p: 'iso' }, 'p', ['iso', 'front', 'side', 'top']).name('视角预设').onChange(setViewPreset);
  addFineTuneInline(fv.add(state, 'margin', 0.8, 2.0, 0.01).name('留白 margin').onChange(frameCamera), 0.02);

  // ---------------------------------------------------------------- 环境
  U.envFolder = gui.addFolder('环境 Environment');
  U.envFolder.add(state, 'bgMode', BG_MODES).name('背景模式').onChange(() => { applyBackground(); hooks.refreshEnvUI(); });
  U.envFolder.addColor(state, 'bg').name('底色').onChange(() => applyBackground());
  U.envFolder.addColor(state, 'bg2').name('渐变色').onChange(() => applyBackground());
  U.envFolder.add(state, 'bgDir', BG_DIRS).name('渐变方向').onChange(() => applyBackground());
  U.envFolder.add({ a: () => document.getElementById('bgfile').click() }, 'a').name('背景图片…');
  U.envFolder.add(state, 'bgFit', BG_FITS).name('图片适配').onChange(() => { fitUV(); hooks.refreshEnvUI(); });
  U.envFolder.add(state, 'lightFollowView').name('灯光跟随视角').onChange(() => {
    applyLights();
    // 切换会把当前光向反解成角度，控件必须跟着回填（自绘行不在 controllers 的 updateDisplay 里自动同步）
    if (U.keyAzCtrl) U.keyAzCtrl.updateDisplay();
    if (U.keyElCtrl) U.keyElCtrl.updateDisplay();
  });
  addFineTuneInline(U.envFolder.add(state, 'amb', 0, 2, 0.01).name('环境光').onChange(() => applyLights()), 0.02);
  addFineTuneInline(U.envFolder.add(state, 'keyL', 0, 6, 0.05).name('主光强度').onChange(() => applyLights()), 0.1);
  addFineTuneInline(U.envFolder.add(state, 'fillL', 0, 4, 0.05).name('补光强度').onChange(() => applyLights()), 0.05);
  addFineTuneInline(U.envFolder.add(state, 'rimL', 0, 4, 0.05).name('轮廓光强度').onChange(() => applyLights()), 0.05);
  U.keyAzCtrl = U.envFolder.add(state, 'keyAz', -180, 180, 1).name('主光方位角°').onChange(() => applyLights());
  addFineTuneInline(U.keyAzCtrl, 1);
  U.keyElCtrl = U.envFolder.add(state, 'keyEl', -80, 80, 1).name('主光高度角°').onChange(() => applyLights());
  addFineTuneInline(U.keyElCtrl, 1);
  addFineTuneInline(U.envFolder.add(state, 'envI', 0, 3, 0.05).name('环境反射强度').onChange(applyEnvIntensity), 0.05);
  U.envFolder.add(state, 'proj', PROJ_MODES).name('投影方式').onChange(setProjection);
  addFineTuneInline(U.envFolder.add(state, 'fov', 10, 90, 1).name('视场角 FOV°').onChange(() => { updateFrustum(); frameCamera(); }), 1);

  // ---------------------------------------------------------------- 倒空间 / 布里渊区 / k-path（v1.13.0）
  // ⚠ 倒空间 (2π/Å) 与实空间 (Å) 量纲不同：场景里画的 BZ 是**示意缩放**，
  //   只有形状/夹角/线段比例准确；真实 k 值看导出文件。这个限制写在面板标题与各控件 tooltip 里。
  const fbz = U.periodicSymFolder.addFolder('倒空间 Brillouin / k-path');
  U.bzFolder = fbz;
  fbz.domElement.title = '第一布里渊区 = 倒格子的 Wigner–Seitz 原胞；k-path 按 HPKOT 2017 / SeeK-path 标准约定规划。\n'
    + '⚠ 图中 BZ 已按晶胞尺寸做示意缩放并摆到分子旁边，绝对尺寸只是排版（量纲不同）；实际 k 值以导出文件为准。';
  const rebBZ = () => hooks.refreshBZUI();
  U.bzPrimCtrl = fbz.add(state, 'showPrimitiveCell').name('显示原胞（小盒）').onChange(rebBZ);
  U.bzPrimCtrl.domElement.title = '从真实晶胞的原点出发画原胞体积示意盒（按体积比^1/3 缩放）。\n'
    + '用当前 k-path 实际采用的原胞：F/I/C 常规胞会先转成原胞；体积越小说明常规胞越大。\n'
    + '这是排版示意，小盒的位置/缩放不表示真实空间位置；真实关系看导出的原胞基矢。';
  const showCtrl = fbz.add(state, 'showBZ').name('显示倒空间与k-path').onChange(v => {
    if (!v) setOverlayFocused(false);   // 关小窗时释放焦点，恢复主画面拖动
    rebBZ();
    if (v) {
      setOverlayZoom(state.bzScale);
      status('已在左上角打开倒空间小窗（独立坐标轴，可自由旋转/缩放）；鼠标移出小窗即可继续操作主画面。');
    }
  });
  U.bzShowCtrl = showCtrl;             // 名称固定「显示倒空间与k-path」，二维/三维都由它控制
  showCtrl.domElement.title = '三维/二维都默认不显示；点开后在活动子窗口左上角出现独立的倒空间小窗。\n'
    + '小窗有独立的相机与坐标轴，可自由旋转；不影响主画面的视角与取景。';
  // 二维专用两档开关：只在检测到二维层状结构时显示；三维结构恒按三维生成，不给这个开关。
  const dimModeCtrl = fbz.add(state, 'bzDimMode', { '2D（平面 Bravais）': '2d', '3D（HPKOT）': '3d' })
    .name('按【2D / 3D】生成 BZ/k-path').onChange(rebBZ);
  dimModeCtrl.domElement.title = '只对本面板里检测到的二维层状结构有效：\n'
    + '2D → 5 种 2D Bravais（ASE）的平面 BZ 与 k-path；3D → 按三维 HPKOT 生成。\n'
    + '三维结构没有真空层，恒定按三维生成，这个开关会自动隐藏。';
  U.bzModeCtrl = dimModeCtrl;
  U.bzLatticeCtrl = fbz.add(state, 'kLattice', LATTICE_OPTIONS).name('格型 / 路径约定').onChange(rebBZ);
  U.bzLatticeCtrl.domElement.title = '自动：按 moyo 判定的晶系 + Bravais 格心选 HPKOT 14 种 Bravais 及扩展变体；\n'
    + '判不出来的（tI / oI / oF / oC / mP / mC / hR / aP）回落「几何推荐」，并明确提示用 SeeK-path 生成标准路径。\n'
    + '也可手动指定，覆盖自动判定（例如文件没写格心但其实是 fcc）。';
  U.bzPathToggleCtrl = fbz.add(state, 'bzShowPath').name('显示 k-path').onChange(rebBZ);
  U.bzLabelsCtrl = fbz.add(state, 'bzLabels').name('高对称点标签').onChange(rebBZ);
  U.bzScaleCtrl = fbz.add(state, 'bzScale', 0.2, 3.0, 0.05).name('小窗缩放').onChange(v => { setOverlayZoom(v); rebBZ(); }).listen();
  // 颜色/透明度只改材质，不重建 BZ 几何 + canvas 标签纹理（原 onChange(rebBZ) 每次全量重建，拖动时很卡）
  fbz.add(state, 'bzOpacity', 0.02, 0.80, 0.01).name('面不透明度').onChange(updateBZMaterial).listen();
  fbz.addColor(state, 'bzColor').name('面 / 棱颜色').onChange(updateBZMaterial);
  fbz.addColor(state, 'bzPathColor').name('k-path 颜色').onChange(updateBZMaterial);
  fbz.add(state, 'kPoints', 2, 100, 1).name('每段取样点数').listen()
    .domElement.title = '只影响导出的 VASP KPOINTS：Line-mode 里每条线段的插值点数。';

  U.bzInfoCtrl = fbz.add(BZ, 'info').name('布里渊区').disable().listen();
  U.bzPathCtrl = fbz.add(BZ, 'path').name('k-path').disable().listen();
  U.bzWarnCtrl = fbz.add(BZ, 'warn').name('提示').disable().listen();

  fbz.add({ a: () => resetOverlayView() }, 'a').name('⤢ 倒空间小窗复位视角')
    .domElement.title = '把左上角倒空间小窗的相机复位到默认 3/4 俯视；鼠标在小窗内拖动可自由旋转，滚轮缩放。';
  fbz.add({ a: () => exportKPath('vasp') }, 'a').name('⬇ 导出 VASP KPOINTS')
    .domElement.title = 'Line-mode / reciprocal。分数坐标已反算回**当前晶胞**（POSCAR 那个胞）的倒格矢基，可直接配套使用。';
  fbz.add({ a: () => exportKPath('txt') }, 'a').name('⬇ 导出 k 点清单')
    .domElement.title = '可读清单：两套分数坐标（原胞 / 当前晶胞）、倒空间笛卡尔坐标、路径与全部提示。';
  fbz.add({ a: () => exportKPath('json') }, 'a').name('⬇ 导出 JSON(含BZ网格)')
    .domElement.title = '机器可读：倒格矢、BZ 顶点/面/棱、全部高分点与线段，便于后续接 SeeK-path 或绘图脚本。';
  fbz.add({ a: () => {
    const t = BZ.path;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(() => status(`已复制路径：${t}`), () => status(`路径：${t}`));
    } else status(`路径：${t}`);
  } }, 'a').name('⧉ 复制路径字符串');
  fbz.close();

  // ---------------------------------------------------------------- 扩展功能（features/ 注册的面板）
  buildFeaturePanels(gui);

  U.molFolder.open(); U.isoRoot.open(); U.envFolder.open();
  applyPanelLayout();          // 最终重排：晶胞与盒子 / 对称性 两个分区
  refreshEnvUI();
  return gui;
}

// ---------------------------------------------------------------- 面板布局（最终重排）
/**
 * 把构建阶段分散创建的控件按用户约定的分区/顺序归位。
 * 只搬 DOM，不改任何回调与状态；控件仍然挂在原来的 controller 列表里。
 */
function applyPanelLayout() {
  if (!U.periodicSymFolder || !U.cellFolder || !U.symFolder) return;
  const cellKids = U.cellFolder.$children;
  const intoCell = (el) => { if (el) cellKids.appendChild(el); };   // appendChild 会把已在本容器的元素搬到末尾，正好用来排序

  // 「晶胞与盒子」：晶格参数/基矢 → 周期性镜像 → 折叠方式 → 盒子三件套
  // （「启用周期性」已上提到总面板顶层，见下方 rootKids 排序）
  intoCell(U.cellModeCtrl && U.cellModeCtrl.domElement);
  for (const ctrl of U.cellParamCtrls) intoCell(ctrl && ctrl.domElement);
  intoCell(U.cellMatBox);
  for (const ctrl of U.cellVecCtrls) intoCell(ctrl && ctrl.domElement);
  intoCell(U.cellRestoreCtrl && U.cellRestoreCtrl.domElement);
  for (const el of U.periodicRows) intoCell(el);
  for (const ctrl of U.cellCtrls) intoCell(ctrl && ctrl.domElement);

  // 「对称性」：VESTA 式只读信息 + 判定按钮/容差 + 摆正；倒空间不再挂在这里。
  const symKids = U.symFolder.$children;
  // 无条件 appendChild：已在本容器的元素也要重排到列表顺序（否则 add 顺序决定位置，信息区可能不在开头）
  const intoSym = (el) => { if (el) symKids.appendChild(el); };
  for (const el of [U.symInfoBox,
    U.symSystemCtrl && U.symSystemCtrl.domElement,
    U.symPointCtrl && U.symPointCtrl.domElement,
    U.symSpaceCtrl && U.symSpaceCtrl.domElement,
    U.symLockCtrl && U.symLockCtrl.domElement,
    U.symResetCtrl && U.symResetCtrl.domElement,
    U.crystalDetermineCtrl && U.crystalDetermineCtrl.domElement,
    U.pointGroupCtrl && U.pointGroupCtrl.domElement,
    U.symmetrizeCtrl && U.symmetrizeCtrl.domElement,
    U.showSymCtrl && U.showSymCtrl.domElement,
    ...(U.symElemCtrls || []).map(c => c && c.domElement),
    U.subgroupCtrl && U.subgroupCtrl.domElement,
    U.ctBox,
    U.crystalSymprecPresetCtrl && U.crystalSymprecPresetCtrl.domElement,
    U.crystalSymprecCtrl && U.crystalSymprecCtrl.domElement,
    U.cellOrientCtrl && U.cellOrientCtrl.domElement]) intoSym(el);

  // 顶层顺序：「启用周期性」→「晶胞与盒子」→「对称性」→「倒空间」。
  // 用 insertBefore(firstChild) 逆序插入，保证它们**稳定占据最前**且顺序正确
  // （appendChild 只是移到末尾，若 $children 里还有其它节点就排不到第一）。
  const rootKids = U.periodicSymFolder.$children;
  const rootOrder = [
    U.cellEnableCtrl && U.cellEnableCtrl.domElement,   // ← 必须是第一个
    U.cellFolder && U.cellFolder.domElement,
    U.symFolder && U.symFolder.domElement,
    U.bzFolder && U.bzFolder.domElement,
  ].filter(Boolean);
  for (let i = rootOrder.length - 1; i >= 0; i--) rootKids.insertBefore(rootOrder[i], rootKids.firstChild);
  U.periodicSymFolder.title('周期性与对称性 Periodicity & Symmetry');
  U.periodicSymFolder.open();
  U.cellFolder.title('晶胞与盒子 Cell & Box');
  U.cellFolder.open();
  U.symFolder.title('对称性 Symmetry');
  U.symFolder.open();
  if (U.bzFolder) U.bzFolder.title('倒空间 Brillouin / k-path');
  refreshCellUI();   // 搬完 DOM 再按当前 cellMode 收起另一种输入形式，避免两种形式同时露出来
}

// ---------------------------------------------------------------- 晶胞参数（v1.11.0）
/** 原子坐标的轴对齐包围盒（手动新建晶胞时用来给一个能罩住分子的初始盒子） */
function atomBox(atoms) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const a of (atoms || [])) {
    for (let k = 0; k < 3; k++) {
      const v = a.xyz[k];
      if (!isFinite(v)) continue;
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  }
  if (!isFinite(lo[0])) return null;
  return { lo, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/**
 * 把面板当前这一侧的输入写回 cube（另一侧由 setCubeCell → hooks.refreshCellUI 自动回填）。
 * @param {'params'|'vectors'} mode 用户正在操作的是哪一种形式
 */
function applyCellEdit(mode, editedKey) {
  const c = store.cubes[state.molCube];
  if (!c) return;
  if (!CE.enabled) { refreshCellUI(); return; }
  // 锁定晶系时 setCubeCell 会按理想约束吸附；立方取 a/b/c 平均。
  // 用户只改其中一条边时，先把这条边广播给受约束的其它边，否则新值会被旧值拉回均值。
  const lock = c.symState && c.symState.manual;
  if (mode === 'params' && lock && lock.locked && ['a','b','c'].includes(editedKey)) {
    const v = CE[editedKey];
    if (lock.system === 'cubic') { CE.a = CE.b = CE.c = v; }
    else if (lock.system === 'tetragonal' && (editedKey === 'a' || editedKey === 'b')) { CE.a = CE.b = v; }
  }
  let C = null;
  if (mode === 'vectors') {
    C = CELL_VEC_KEYS.map(ks => ks.map(k => Number(CE[k]) || 0));
  } else {
    // 保持当前取向：否则动一下 c 的长度，斜着的晶胞会整个转回"规范取向"，与不动的原子错位
    const cur = (c.hasCell !== false) ? cellVectors(c) : null;
    C = vectorsFromParamsKeep(cur, CE.a, CE.b, CE.c, CE.alpha, CE.beta, CE.gamma);
  }
  if (!C) { status('⚠ 这组晶胞参数无解（α/β/γ 的组合不构成合法晶胞），已忽略本次输入'); refreshCellUI(); return; }
  setCubeCell(C, c);        // 内部会重建 + hooks.refreshCellUI()
}

/**
 * 从当前「分子来源」读晶胞 → 回填面板两种形式 → 按当前输入形式显示对应行。
 * 切子窗口 / 换分子来源 / 载入或删除文件 / 晶胞被改动后都要跑一次。
 */
export function refreshCellUI() {
  if (!U.cellFolder) return;
  const c = store.cubes[state.molCube];
  const has = !!c;
  const C = (c && c.hasCell !== false) ? cellVectors(c) : null;
  const p = C ? paramsFromVectors(C) : null;
  const live = !!(p && cellVolume(C) > 1e-6);

  CE.enabled = live;
  CE.a = p ? p.a : 0; CE.b = p ? p.b : 0; CE.c = p ? p.c : 0;
  CE.alpha = p ? p.alpha : 90; CE.beta = p ? p.beta : 90; CE.gamma = p ? p.gamma : 90;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) CE[CELL_VEC_KEYS[i][j]] = C ? C[i][j] : 0;

  const row = (ctrl, show) => { if (ctrl && ctrl.domElement) ctrl.domElement.style.display = show ? '' : 'none'; };
  // ⚠ row() 收的是 **controller**（取 ctrl.domElement）；folder 的 domElement 本身就是 DOM 节点，
  //   传进去会取到 undefined → 隐藏静默失效（v1.11.0 遗留，v1.13.0 修正）。
  // 「晶胞与盒子」整块只在**有分子且启用周期性**时展开 —— 未启用时完全收起，不留空行
  if (U.cellFolder.domElement) U.cellFolder.domElement.style.display = (has && CE.enabled) ? '' : 'none';
  row(U.cellEnableCtrl, has);
  row(U.cellModeCtrl, has);
  for (const ctrl of U.cellParamCtrls) row(ctrl, live && state.cellMode === 'params');
  // 矩阵 9 个数值格的 domElement 都指向同一个 box → 这里 9 次赋的是同一个 display，值一致；
  // 显式再写一次是为了让「整块显隐」这件事在代码里看得见（也方便以后改成按格控制）。
  if (U.cellMatBox) U.cellMatBox.style.display = (live && state.cellMode === 'vectors') ? '' : 'none';
  for (const ctrl of U.cellVecCtrls) row(ctrl, live && state.cellMode === 'vectors');
  // 「恢复文件原值」只在晶胞被改过时出现（没改过就没有"原值"可退回）
  row(U.cellRestoreCtrl, !!(c && c.cellBackup));

  for (const ctrl of [U.cellEnableCtrl, U.cellModeCtrl, U.cellRestoreCtrl,
    ...U.cellParamCtrls, ...U.cellVecCtrls]) {
    if (ctrl) ctrl.updateDisplay();
  }
  hooks.refreshCrystalUI();       // 晶系判定信息 + 两个动作的可用性随之刷新
  // 放在 refreshCellUI 末尾（而不是 refreshCrystalUI 里）：后者在无晶胞时会提前 return，
  // 那样无晶胞文件就永远不会把「倒空间」面板收起来。
  hooks.refreshBZUI();
}

/**
 * 下拉框变更：把“晶系 / 点群 / 空间群”作为一个自洽三元组交给 app 层。
 * 改上级字段时清空下级字段，避免旧的 SG 编号反过来覆盖新晶系。
 */
function applySymSelection(kind) {
  if (SYMUI.syncing) return;
  if (kind === 'system') {
    SYMUI.pointGroup = 'auto';
    SYMUI.spaceGroupNumber = 0;
    if (SYMUI.system === 'auto') { clearSymmetryOverride(); SYMUI.locked = false; }
    else setSymmetryOverride({ system: SYMUI.system, locked: SYMUI.locked });
  } else if (kind === 'point') {
    SYMUI.spaceGroupNumber = 0;
    if (SYMUI.pointGroup === 'auto') {
      if (SYMUI.system === 'auto') { clearSymmetryOverride(); SYMUI.locked = false; }
      else setSymmetryOverride({ system: SYMUI.system, locked: SYMUI.locked });
    } else {
      setSymmetryOverride({ pointGroup: SYMUI.pointGroup, locked: SYMUI.locked });
    }
  } else if (kind === 'space') {
    if (!SYMUI.spaceGroupNumber) {
      if (SYMUI.system === 'auto' && SYMUI.pointGroup === 'auto') {
        clearSymmetryOverride(); SYMUI.locked = false;
      } else {
        setSymmetryOverride({
          system: SYMUI.system === 'auto' ? undefined : SYMUI.system,
          pointGroup: SYMUI.pointGroup === 'auto' ? undefined : SYMUI.pointGroup,
          locked: SYMUI.locked,
        });
      }
    } else {
      setSymmetryOverride({ spaceGroupNumber: SYMUI.spaceGroupNumber, locked: SYMUI.locked });
    }
  }
  refreshCrystalUI();
}

// 按操作构成动态生成的分类开关：只在「判定结果对象」变化时重建（避免每次 refresh 闪烁）
let _symElemPg = null;
function rebuildSymElemCtrls(cube, pg, groups) {
  if (_symElemPg === pg) return;      // 同一份判定结果 → 不重建
  _symElemPg = pg;
  for (const c of U.symElemCtrls) c.destroy();
  U.symElemCtrls = [];
  if (!pg || !groups || !groups.length) { _symElemPg = null; return; }
  const st = cube.pointGroupState;
  st.elemShow = st.elemShow || {};     // 按分子保存每类的显示开关
  for (const g of groups) {
    if (g.type === 'E') continue;                                // 恒等没有可视化元素
    if (!(g.label in st.elemShow)) st.elemShow[g.label] = true;   // 默认全显示
    // 开关名只用元素类名（C2/σ/S3…），不显示操作阶——数量见信息区的「元素组成」
    const ctrl = U.symFolder.add(st.elemShow, g.label)
      .name(g.label)
      .onChange(() => buildSymmetry());
    ctrl.domElement.classList.add('symElemRow');
    ctrl.domElement.title = `显示 / 隐藏画面上全部 ${g.count} 个 ${g.label} 元素。\n`
      + `（与信息区「元素组成」中的 ${g.count}×${g.label} 对应）`;
    U.symElemCtrls.push(ctrl);
  }
  // 插到「显示对称元素」之后，保持子项紧邻父开关
  if (U.showSymCtrl && U.showSymCtrl.domElement && U.showSymCtrl.domElement.parentNode) {
    let anchor = U.showSymCtrl.domElement;
    for (const ctrl of U.symElemCtrls) {
      anchor.parentNode.insertBefore(ctrl.domElement, anchor.nextSibling);
      anchor = ctrl.domElement;
    }
  }
}

/** HTML 转义（模块级，供特征表等信息区共用） */
const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/** 渲染特征表到 U.ctBox（Schoenflies 约定；未收录的群显示提示） */
function renderCharacterTable(name) {
  if (!U.ctBox) return;
  const t = characterTable(name);
  if (!t) { U.ctBox.innerHTML = `<div class="symEmpty">（点群 ${esc(name)} 的特征表暂未收录）</div>`; return; }
  const fmt = z => {
    const {re, im} = parseChar(z);
    if (Math.abs(im) < 1e-6) return (Math.abs(re)<1e-6?'0':re.toFixed(2).replace(/\.00$/,''));
    if (Math.abs(re) < 1e-6) return im.toFixed(2).replace(/\.00$/,'')+'i';
    return re.toFixed(2).replace(/\.00$/,'')+(im>0?'+':'')+im.toFixed(2).replace(/\.00$/,'')+'i';
  };
  const head = `<div style="color:var(--color-text-primary);margin-bottom:4px">${esc(name)} 特征表</div>`
    + `<div style="display:grid;grid-template-columns:56px repeat(${t.classes.length},1fr);gap:1px 3px">`
    + `<div style="color:var(--color-text-tertiary)"> irreps </div>`
    + t.classes.map(cl=>`<div style="color:var(--color-text-tertiary);text-align:center">${esc(cl.label)}</div>`).join('');
  const body = t.irreps.map(r =>
    `<div style="color:var(--color-text-secondary)">${esc(r.name)}</div>`
    + r.chars.map(ch=>`<div style="text-align:center">${fmt(ch)}</div>`).join('')
  ).join('');
  U.ctBox.innerHTML = head + body + '</div>';
}

/** 刷新子群下拉选项（判定后调用） */
function refreshSubgroupOptions(name) {
  if (!U.subgroupCtrl) return;
  const opts = ['—', ...commonSubgroups(name)];
  const ctrl = U.subgroupCtrl;
  if (!opts.includes(U.subgroupState.group)) U.subgroupState.group = '—';
  // 项目范式（见 refreshMolCubeDropdown）：用控制器自带的 options() 重建选项
  ctrl.options(opts);
  ctrl.updateDisplay();
}

/**
 * 对称性只读状态与按钮可用性（moyo/spglib）。
 * 手动覆盖优先；判定是显式动作；锁定既保护分类也约束晶胞编辑。
 */
function refreshCrystalUI() {
  if (!U.symFolder) return;
  const c = store.cubes[state.molCube];
  const C = (c && c.hasCell !== false) ? cellVectors(c) : null;
  const live = !!(C && cellVolume(C) > 1e-6);
  const row = (ctrl, show) => { if (ctrl && ctrl.domElement) ctrl.domElement.style.display = show ? '' : 'none'; };
  for (const ctrl of [U.crystalDetermineCtrl, U.crystalSymprecPresetCtrl, U.crystalSymprecCtrl,
    U.symSystemCtrl, U.symPointCtrl, U.symSpaceCtrl, U.symLockCtrl, U.cellOrientCtrl]) row(ctrl, live);
  row(U.pointGroupCtrl, !live);                 // 无晶胞（团簇/分子）才显示点群判定
  row(U.symmetrizeCtrl, !live && !!(c && c.pointGroupState && c.pointGroupState.result));
  const hasPg = !!(c && c.pointGroupState && c.pointGroupState.result);
  row(U.showSymCtrl, !live && hasPg);
  // 分类开关：仅「显示对称元素」勾选且已判定点群时展开
  for (const ctrl of (U.symElemCtrls || [])) row(ctrl, !live && hasPg && state.showSym);
  // 切分子后这些开关是 per-molecule 的，必须手动同步显示（它们不在 molFolder.controllers 里）
  if (U.showSymCtrl) U.showSymCtrl.updateDisplay();
  for (const ctrl of (U.symElemCtrls || [])) ctrl.updateDisplay();
  if (U.symInfoBox) U.symInfoBox.style.display = '';
  if (!live) {
    const pg = c && c.pointGroupState && c.pointGroupState.result;
    // 按**对称元素**重建分类开关（每根轴/每个面一个开关，与画面一一对应）
    rebuildSymElemCtrls(c, pg, pg ? summarizeElements(symmetryElements(pg)) : null);
    for (const ctrl of (U.symElemCtrls || [])) row(ctrl, !!pg && state.showSym);
    const shownName = (pg && c.pointGroupState.subgroup && c.pointGroupState.subgroup.schoenflies)
      || (pg && pg.schoenflies) || 'C1';
    renderCharacterTable(shownName);
    row(U.subgroupCtrl, !!pg);
    if (pg) refreshSubgroupOptions(pg.schoenflies);
    else if (U.ctBox) U.ctBox.innerHTML = '';
    if (U.symInfoBox) {
      // 操作构成：如 "1×E  15×C2  20×C3  24×C5  1×i  15×σ  20×S6  24×S10"
      const parts = pg ? summarizeOperations(pg.operations) : [];
      const comp = parts.map(g => `${g.count}×${g.label}`).join('  ');
      const els = pg ? symmetryElements(pg) : [];
      const elParts = summarizeElements(els);
      const elComp = elParts.map(g => `${g.count}×${g.label}`).join('  ');
      const elTotal = els.length;
      U.symInfoBox.innerHTML = pg
        ? `<div class="symRow lvl1"><span class="symKey">体系</span><span class="symVal">非周期（分子 / 团簇）</span></div>`
          + `<div class="symRow lvl2"><span class="symKey">点群</span><span class="symVal">${esc(pg.schoenflies)}（${esc(pg.hermann)}）</span></div>`
          + `<div class="symRow lvl3"><span class="symKey">对称操作数</span><span class="symVal">${pg.nOps || '∞'}</span></div>`
          + (comp ? `<div class="symRow lvl4"><span class="symKey">操作构成</span><span class="symVal">${esc(comp)}</span></div>` : '')
          + `<div class="symRow lvl3"><span class="symKey">对称元素数</span><span class="symVal">${elTotal}</span></div>`
          + (elComp ? `<div class="symRow lvl4"><span class="symKey">元素组成</span><span class="symVal">${esc(elComp)}</span></div>` : '')
          + `<div class="symNote">基于原子坐标判定（容差 ${pg.tolerance ? pg.tolerance.toFixed(3) : '—'} Å）</div>`
        : '<div class="symEmpty">（无晶胞 · 分子/团簇可判定点群）</div>';
    }
    row(U.symResetCtrl, false);
    return;
  }

  if (U.ctBox) U.ctBox.innerHTML = '';
  row(U.subgroupCtrl, false);
  for (const ctrl of (U.symElemCtrls || [])) row(ctrl, false);
  const sym = currentSymmetry();
  const eff = currentEffectiveSymmetry(c);
  const r = sym.result;
  const manual = !!(sym.manual);
  const sgText = (eff && eff.hm) || 'P 1';
  const number = eff ? eff.spaceGroupNumber : null;
  const sysKey = eff ? eff.system : 'triclinic';
  const sys = CRYSTAL_SYSTEMS[sysKey] || { zh: sysKey || '—', en: sysKey || '—' };
  const cent = (eff && /^[a-z]([A-Z])$/.test(eff.bravais || '') ? eff.bravais[1] : (sgText || '')[0]) || '—';
  const centZh = { P: '简单', I: '体心', F: '面心', C: '底心', A: 'A 底心', B: 'B 底心', R: '菱方' }[cent] || '';
  const srcText = { file: '基于文件', moyo: '基于结构判定', none: '未判定' }[sym.source] || '未判定';
  const line = (lvl, k, v) => (v === '' || v == null)
    ? '' : `<div class="symRow lvl${lvl}"><span class="symKey">${esc(k)}</span><span class="symVal">${esc(v)}</span></div>`;

  // VESTA 的信息层级：晶系 → 点阵类型 → 空间群名称/编号/设置 → 对称操作/Wyckoff。
  // 手动覆盖时，操作/Wyckoff/格系仍是原判定的，不再冒充手动选择的结果。
  const rows = [
    line(1, '晶系', `${sys.zh}  ${sys.en}`),
    line(2, '点阵类型', cent === '—' ? '—' : `${cent}${centZh ? `（${centZh}）` : ''}`),
    line(2, '空间群', sgText || '—'),
    line(3, '空间群编号', number == null ? '—' : number),
    line(3, '设置编号', !manual && r && r.settingNumber ? r.settingNumber : '—'),
    line(3, '对称操作', !manual && r ? r.operations : '—'),
    line(3, 'Wyckoff', !manual && r && r.wyckoffs && r.wyckoffs.length ? r.wyckoffs.join(', ') : '—'),
    line(2, '点群', eff && eff.pointGroup ? eff.pointGroup : '—'),
    line(2, '格系 / 晶族', !manual && r ? `${r.latticeSystem || '—'} / ${r.crystalFamily || '—'}` : '—'),
  ].join('');
  // 来源只区分“文件声明 / 结构判定”；手动覆盖单独一行说明，symprec 不展示。
  const notes = [`来源：${srcText}`];
  // 最近一次判定失败必须持久可见：否则信息区仍写着“基于文件”，看起来像「点了没反应」。
  if (sym.lastError) {
    notes.push(`⚠ 最近一次判定失败：${sym.lastError}——以上显示仍是${srcText}，可调整 symprec 后重试。`);
  }
  if (!sym.manual && r && sym.source === 'moyo' && sym.fileSpaceGroup && sym.fileSpaceGroup.itNumber
    && Number(sym.fileSpaceGroup.itNumber) === r.number) {
    notes.push(`判定与文件声明一致（No.${r.number}），来源已切换为结构判定。`);
  }
  if (sym.manual) {
    notes.push(`手动覆盖：${sys.zh} · 点群 ${sym.manual.pointGroup} · No.${sym.manual.spaceGroupNumber} ${sym.manual.hm}`
      + `${sym.manual.locked ? '（已锁定）' : '（未锁定）'}`);
  }
  if (!sym.manual && r && sym.source === 'moyo' && sym.fileSpaceGroup && sym.fileSpaceGroup.itNumber
    && Number(sym.fileSpaceGroup.itNumber) !== r.number) {
    notes.push(`⚠ 文件声明 No.${sym.fileSpaceGroup.itNumber} 与判定 No.${r.number} 不一致，请核对判定结果。`);
  }
  if (U.symInfoBox) {
    U.symInfoBox.innerHTML = rows + notes.map(t => `<div class="symNote${t.startsWith('⚠') ? ' warn' : ''}">${esc(t)}</div>`).join('');
  }
  row(U.symResetCtrl, manual);

  // 回填下拉框（syncing 防止 setValue 触发 onChange 递归）
  if (U.symSystemCtrl) {
    SYMUI.syncing = true;
    SYMUI.system = sysKey || 'auto';
    SYMUI.pointGroup = (eff && eff.pointGroup) || 'auto';
    SYMUI.spaceGroupNumber = number || 0;
    SYMUI.locked = !!(sym.manual && sym.manual.locked);
    for (const ctrl of [U.symSystemCtrl, U.symPointCtrl, U.symSpaceCtrl, U.symLockCtrl]) ctrl.updateDisplay();
    SYMUI.syncing = false;
  }
  // 只在切换分子时回填该分子上次用的 symprec；同一分子内保留用户正在输入的值。
  if (CT.symCube !== c) { CT.symCube = c; CT.symprec = Number(sym.symprec) || 0.05; }
  CT.symprecPreset = Object.keys(SYMPREC_PRESETS).find(k => SYMPREC_PRESETS[k] === CT.symprec) || '自定义';
  U.crystalSymprecCtrl.updateDisplay(); U.crystalSymprecPresetCtrl.updateDisplay();
}

// ---------------------------------------------------------------- 晶胞参数（v1.11.0）
/** 原子坐标的轴对齐包围盒（手动新建晶胞时用来给一个能罩住分子的初始盒子） */
function refreshBZUI() {
  if (!U.bzFolder) return null;
  const c = store.cubes[state.molCube];
  const det = (c && c.hasCell !== false) ? detectLayer(cellVectors(c), c.atoms, { origin: c.origin }) : null;
  // detectLayer 要扫描全部原子，一次刷新只算一次：规划直接复用，不再重扫。
  const plan = c ? currentKPath({ layer: det }) : null;
  // 二维 BZ 是 z=0 平面 → 倒空间小窗锁近俯视、只允许平面内旋转；三维恢复自由视角。
  // 按**实际采用的路径维度**（plan.dim）判断，不是结构是否二维（用户可手动切到三维路径）。
  setOverlayPlanar(!!(plan && plan.dim === '2d'));
  // 二维专用开关只在二维结构出现；三维结构恒定按三维，不显示它。
  // lil-gui 自带 .lil-gui button{width:100%}，这里直接写控制器父节点的 display（见 refreshCellUI 的同类处理）。
  const is2D = !!(det && det.is2D);
  if (U.bzModeCtrl) {
    const row = U.bzModeCtrl.domElement;
    if (row) row.style.display = is2D ? '' : 'none';
    // ⚠ 载入二维结构时 actions 会把 bzDimMode 设成 '2d'（程序改 state），
    // lil-gui 的选择框不会自己跟着变 → 必须手动 updateDisplay，
    // 否则界面显示旧值、用户点一下被当"没反应"，要点两下才对（v1.20.0 实测踩到）。
    U.bzModeCtrl.updateDisplay();
  }
  // 显示开关名称固定「显示倒空间与k-path」：二维/三维都由它控制（三维默认开、二维默认关）。
  // 载入时 state.showBZ 被按维度重置，复选框必须同步，否则要点两次才打开 BZ。
  if (U.bzShowCtrl) U.bzShowCtrl.updateDisplay();
  // 这些是**子窗口级**设置（pane.disp）：切窗口后值会变，控件必须跟着回填，
  // 否则界面显示上个窗口的值、点一下被当"没反应"。
  for (const ctrl of [U.bzPrimCtrl, U.bzLatticeCtrl, U.bzPathToggleCtrl, U.bzLabelsCtrl, U.bzScaleCtrl]) {
    if (ctrl) ctrl.updateDisplay();
  }
  // 缩放是**相机参数**（不是 DOM 上的值）：切窗口 / 程序改 state 后必须真的作用到相机，
  // updateDisplay 只改控件外观。此前只在「打开 BZ」那一次调过，切窗口后缩放不跟随（回归抓到）。
  if (state.showBZ) setOverlayZoom(state.bzScale);
  // 同样注意：这里是 folder 的 DOM 节点，不是 controller（别用 row()，见 refreshCellUI 里的说明）
  if (U.bzFolder.domElement) U.bzFolder.domElement.style.display = plan ? '' : 'none';
  const upd = () => { for (const x of [U.bzInfoCtrl, U.bzPathCtrl, U.bzWarnCtrl]) if (x) x.updateDisplay(); };

  if (!plan) {
    BZ.info = '（无有效晶胞）'; BZ.path = '—'; BZ.warn = '载入带晶胞的结构后可用';
    upd();
    if (lastBZKey) { lastBZKey = ''; disposeBZ(); disposePrimitiveCell(); }
    return null;
  }

  const bi = plan.bzInfo;
  BZ.info = `${plan.latticeLabel} · ${bi.faces} 面 / ${bi.vertices} 顶点 / ${bi.edges} 棱`
    + ` · V=${bi.volume.toFixed(3)} (2π/Å)³`;
  BZ.path = plan.pathString.length > 46 ? plan.pathString.slice(0, 44) + '…' : plan.pathString;
  BZ.warn = plan.warnings.length ? `⚠ ${plan.warnings.length} 条：${plan.warnings[0]}` : '标准路径 · 无提示';
  upd();
  U.bzInfoCtrl.domElement.title =
    `${plan.latticeLabel}（${plan.dim === '2d' ? '2D Bravais（ASE）' : plan.mode === 'standard' ? 'HPKOT 2017 标准路径' : '几何推荐，非标准'}）\n`
    + `来源：${plan.source}\n原胞：${plan.primitive.note}\n`
    + `BZ 体积 ${bi.volume.toFixed(6)}，理论 ${bi.theoretical.toFixed(6)} (2π/Å)³，`
    + `相对误差 ${(bi.volumeError * 100).toExponential(2)}%\n`
    + `⚠ 图中 BZ 已按示意缩放（形状/夹角准确，绝对尺寸只是排版）；真实 k 值见导出文件。`;
  U.bzPathCtrl.domElement.title = `完整路径（「|」为断点）：\n${plan.pathString}\n\n共 ${plan.segments.length} 条连续线段；`
    + `分数坐标有「原胞」与「当前晶胞」两套，VASP KPOINTS 用后者。`;
  U.bzWarnCtrl.domElement.title = plan.warnings.length
    ? plan.warnings.map((w, i) => `${i + 1}. ${w}`).join('\n\n')
    : '该路径符合 HPKOT 2017 / SeeK-path 标准约定，无额外提示。\n\n'
      + '能力边界：标准路径覆盖 14 种 Bravais；三斜 aP 使用 spglib Niggli 约化 + HPKOT M2/M3。';

  const C = (c.hasCell !== false) ? cellVectors(c) : null;
  // ⚠ key 必须包含规划结果本身：先开 BZ 再点「判定空间群」时晶胞向量不变，
  // 但 stdBasis/变体/原胞都会变（v1.19.1 hR 越界排查时发现 3D 不刷新就是这个原因）。
  const sym = c.symState || null;
  const key = JSON.stringify([
    session.active && session.active.id, c.name, c.origin, C,
    state.showBZ, state.showPrimitiveCell, state.bzDimMode, state.kLattice, state.bzShowPath, state.bzLabels,
    det && det.is2D, det && Number.isFinite(det.vacuum) ? det.vacuum.toFixed(2) : null,
    // bzScale=overlay 相机 zoom；bzOpacity/bzColor/bzPathColor=纯材质（走 updateBZMaterial），均不进几何 key
    plan.variant, plan.mode, plan.lattice, plan.dim,
    plan.primitive && plan.primitive.C
      ? plan.primitive.C.map(v => v.map(x => Math.round(x * 1e6) / 1e6)) : null,
    sym ? [sym.source, sym.lastError || null, sym.result ? sym.result.number : null] : null,
  ]);
  if (key !== lastBZKey) { lastBZKey = key; buildBZ(plan); buildPrimitiveCell(plan); }
  return plan;
}

// ---------------------------------------------------------------- 多帧（轨迹）
/**
 * 让「帧」控件右侧的**数字输入框**变成「输入中不生效、回车才提交」。
 *
 * lil-gui 的 NumberController 在 `$input` 的 `input` 事件里直接 `setValue()`：
 * 一边打字一边滑块就跟着走，而 `gotoFrame()` 又因为「值已经等于 state.frameIndex」
 * 提前返回、不重建分子 —— 表现就是「滑块动了、画面没跳」。
 * 这里在**祖先节点的捕获阶段**截住 `$input` 的 input/change/keydown/wheel，
 * 不让 lil-gui 看到；只有 Enter 才调用 `gotoFrame(..., {force:true})` 正式提交。
 * 滑块本身（lil-gui 的 `$slider` 指针事件）不受影响，仍是拖动即生效。
 *
 * ⚠ 必须在 controller 建好后立刻调用；`U.frameIdxCtrl.updateDisplay()` 仍保持原样可用。
 */
function installDeferredFrameInput(ctrl) {
  const inp = ctrl && ctrl.$input;
  if (!inp || !ctrl.domElement) return;
  inp.classList.add('frameIdxInput');
  let pending = false;

  const fromInput = e => e.target === inp;
  const block = e => { if (fromInput(e)) e.stopPropagation(); };

  ctrl.domElement.addEventListener('input', e => {
    if (!fromInput(e)) return;                  // 滑块的 input 事件（若有）照常放行
    e.stopPropagation();
    pending = true;
    inp.classList.add('dirty');
  }, true);
  ctrl.domElement.addEventListener('change', block, true);
  ctrl.domElement.addEventListener('wheel', block, true);
  ctrl.domElement.addEventListener('keydown', e => {
    if (!fromInput(e)) return;
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = parseFloat(inp.value);
      pending = false;
      inp.classList.remove('dirty');
      inp.blur();                               // 先让 lil-gui 结束 _inputFocused，updateDisplay 才会回写输入框
      if (!Number.isNaN(v)) gotoFrame(v, { force: true });
      else ctrl.updateDisplay();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      pending = false;
      inp.classList.remove('dirty');
      inp.blur();
      ctrl.updateDisplay();
    }
  }, true);
  // 移开焦点 = 撤销（只撤销尚未提交的输入；Enter 里先清了 pending 就不会再覆盖）
  inp.addEventListener('blur', () => {
    if (!pending) return;
    pending = false;
    inp.classList.remove('dirty');
    ctrl.updateDisplay();
  }, true);
}

/** 同步「⇄ 倒放」「⟳ 循环」两个切换按钮的图标 / 标题 / 高亮（开 = 蓝色或琥珀色） */
function syncFrameTransport() {
  const b = U.frameTransport && U.frameTransport.buttons;
  if (!b) return;
  b.reverse.classList.toggle('active', !!state.frameReverse);
  b.loop.classList.toggle('active', !!state.frameLoop);
  // 图标本身也随状态变：正放 → / 倒放 ←；循环 ∞ / 单次 1×
  // 只靠背景高亮不够直观（深色主题下不仔细看不出按钮已经切换过）。
  b.reverse.textContent = state.frameReverse ? '←' : '→';
  b.loop.textContent = state.frameLoop ? '∞' : '1×';
  b.reverse.title = state.frameReverse ? '倒放中（点一次恢复正放 →）' : '正放中（点一次改为倒放 ←）';
  b.loop.title = state.frameLoop ? '循环播放中 ∞（点一次改为单次 1×）' : '单次播放中 1×（到边界自动停止，点一次改为循环 ∞）';
}

/**
 * 播放 / 停止：每个分子一个定时器（`U.frameTimers`）。
 *
 * 切「分子来源」不会停止其它分子的播放 —— 它们各自按自己的帧号 / 方向 / 速度继续走；
 * 播放按钮的 ▶/⏸ 只反映**当前分子**的状态。
 * 步进规则在 geom/frames.js::stepFrame，这里只负责节奏。
 */
function syncPlayBtn() {
  if (U.framePlayCtrl) U.framePlayCtrl.name(U.frameTimer ? '⏸ 停止' : '▶ 播放');
}

function togglePlay(cube) {
  const c = cube || store.cubes[state.molCube];
  const pane = session.active;
  if (!c || !pane) return;
  if (U.frameTimers.get(c)) { stopPlay(c); return; }
  const n = frameCount(c);
  if (n <= 1) { status('当前文件只有 1 帧，没有轨迹可播放'); return; }
  const disp = pane.molDisp.get(c);
  const fps = Math.min(60, Math.max(1, (disp && disp.frameFps) || 8));
  const timer = setInterval(() => {
    const d = pane.molDisp.get(c);
    if (!d) { stopPlay(c); return; }
    const s = stepFrame(c, d.frameIndex, d.frameReverse ? -1 : 1, !!d.frameLoop);
    gotoFrameForCube(c, s.index, { wrap: !!d.frameLoop, silent: true });
    if (s.done) {
      stopPlay(c);
      if (c === store.cubes[state.molCube]) status(`单次播放结束：停在第 ${s.index} 帧`);
    }
  }, 1000 / fps);
  U.frameTimers.set(c, timer);
  if (c === store.cubes[state.molCube]) syncPlayBtn();
}

/** 停止指定分子的播放（不传 = 当前分子）；切子窗口 / 单帧文件时也要停 */
function stopPlay(cube) {
  const c = cube || store.cubes[state.molCube];
  if (!c) return;
  const timer = U.frameTimers.get(c);
  if (timer) clearInterval(timer);
  U.frameTimers.delete(c);
  if (c === store.cubes[state.molCube]) syncPlayBtn();
}

/** 停止所有定时器（清空 / 关闭窗口时用） */
function stopAllPlay() {
  for (const t of U.frameTimers.values()) clearInterval(t);
  U.frameTimers.clear();
  syncPlayBtn();
}

/**
 * 刷新「多帧」面板：单帧文件整组隐藏；多帧文件按实际帧数重设滑块范围。
 * 帧序数从 0 起 → 范围是 0..N-1，文案写成「帧 i / N-1」，与状态栏一致。
 */
export function refreshFrameUI() {
  if (!U.frameFolder) return;
  const c = store.cubes[state.molCube];
  const n = frameCount(c);
  const multi = n > 1;

  U.frameFolder.domElement.style.display = multi ? '' : 'none';
  if (!multi) { stopPlay(); return; }

  const fi = clampFrame(c, state.frameIndex);
  state.frameIndex = fi;                 // 越界（比如从 20 帧文件切到 5 帧文件）→ 夹回合法值
  if (U.frameIdxCtrl) {
    U.frameIdxCtrl.min(0).max(n - 1).step(1);
    const lab = frameLabel(c, fi);
    U.frameIdxCtrl.name(`帧 ${fi} / ${n - 1}`);
    U.frameIdxCtrl.domElement.title = `共 ${n} 帧，**帧序数从 0 起**（0 .. ${n - 1}）。`
      + (lab ? `\n本帧注释：${lab}` : '');
    U.frameIdxCtrl.updateDisplay();
  }
  for (const ctrl of U.frameFolder.controllers) ctrl.updateDisplay();
  syncFrameTransport();
  syncPlayBtn();                         // ▶/⏸ 反映当前分子自己的播放状态
}

// ---------------------------------------------------------------- 单条等值面的控件
/** 按「数值来源 cube」的真实密度尺度（|max|）动态设定等值面滑块范围 */
function updateIsoRange(e) {
  const isoCtrl = e.isoCtrl;
  if (!isoCtrl) return;
  const c = store.cubes[e.cubeIdx];
  const M = (c && c.stats) ? Math.max(2, c.stats.absmax * 1.5) : 2;
  isoCtrl._min = -M;
  isoCtrl._max = M;
  if (typeof e.iso === 'number') {
    if (e.iso > M) e.iso = M;
    if (e.iso < -M) e.iso = -M;
  }
  isoCtrl.updateDisplay();
}

/** 为一条等值面创建子文件夹（每次重建都新建，避免残留绑定到旧对象的控件行） */
export function makeIsoFolder(e) {
  const srcName = store.cubes[e.cubeIdx] ? store.cubes[e.cubeIdx].name : '(无)';
  const f = U.isoRoot.addFolder(`#${e.id} ${srcName}`);
  e.folder = f;
  const rampOpts = Object.keys(RAMPS).reduce((o, k) => (o[RAMPS[k].name] = k, o), {});

  f.add(e, 'visible').name('显示').onChange(v => {
    if (e.mesh) e.mesh.visible = v;
    for (const m of (e.periodicClones || [])) m.visible = v;
  });

  // 「数值来源」= 抽等值面的那个 cube（所有情况都存在，始终可选）
  // 下拉只列**含格点数据**的文件：纯分子文件没有体数据，选了也抽不出面。
  f.add(e, 'cubeIdx', gridOptions()).name('数值来源(等值面)').onChange(() => { rebuildIso(e); updateIsoRange(e); });
  f.add({ a: () => loadExtraCube(i => { e.cubeIdx = i; refreshIsoCtrlUI(e); rebuildIso(e); updateIsoRange(e); }) }, 'a')
    .name('＋ 载入新格点数据(数值源)');

  const isoCtrl = f.add(e, 'iso', -2, 2, 0.0005).name('等值面值').onFinishChange(() => rebuildIso(e));
  addFineTuneInline(isoCtrl, 0.001);
  e.isoCtrl = isoCtrl;
  updateIsoRange(e);

  f.add(e, 'colorMode', { '固定色': 'fixed', '按格点数据着色': 'data' })
    .name('着色方式').onChange(() => { refreshIsoMat(e); rebuildIso(e); refreshIsoCtrlUI(e); });
  f.addColor(e, 'color').name('颜色(固定色)').onChange(() => refreshIsoMat(e));
  // 「数值来源(着色)」= 数据着色时给等值面上色用的 cube；固定色时隐藏
  f.add(e, 'colorCubeIdx', gridOptions()).name('数值来源(着色)').onChange(() => rebuildIso(e));
  f.add({ a: () => loadExtraCube(i => { e.colorCubeIdx = i; refreshIsoCtrlUI(e); rebuildIso(e); }) }, 'a')
    .name('＋ 载入新格点数据(着色)');
  f.add(e, 'rampName', rampOpts).name('色标').onChange(v => { e.ramp = RAMPS[v].c; recolorIso(e); });
  const loC = f.add(e, 'lo').name('值范围·低').step(0.0001).onFinishChange(() => { e.autoRange = false; recolorIso(e); });
  const hiC = f.add(e, 'hi').name('值范围·高').step(0.0001).onFinishChange(() => { e.autoRange = false; recolorIso(e); });
  e.loCtrl = loC; e.hiCtrl = hiC;
  addFineTuneInline(loC, 0.0002); addFineTuneInline(hiC, 0.0002);
  f.add({ a: () => autoRangeIso(e) }, 'a').name('自动范围(四分位 p25/p75)');

  const matCtrl = f.add(e, 'matPreset', ISO_PRESET_OPTIONS).name('材质预设')
    .onChange(v => { applyIsoPreset(e, v); refreshIsoCtrlUI(e); });
  matCtrl.domElement.title = '等值面材质：轻玻璃/玻璃适合看内部；塑料适合不透明密度面；'
    + '半透明介于两者之间；金属主要给费米面；荧光只对固定色（MO 正负相位）有意义，数据着色时不发光。';
  const opacityCtrl = f.add(e, 'opacity', 0.02, 1.0, 0.01).name('不透明度')
    .onChange(() => refreshIsoMat(e)).listen();
  opacityCtrl.domElement.title = 'alpha 半透明；与透射是两条独立通路，玻璃档可保持 1';
  addFineTuneInline(opacityCtrl, 0.02);
  const roughCtrl = f.add(e, 'roughness', 0.0, 1.0, 0.01).name('粗糙度')
    .onChange(() => refreshIsoMat(e)).listen();
  roughCtrl.domElement.title = '表面粗糙度；塑料拉到 1，玻璃拉到 0';
  addFineTuneInline(roughCtrl, 0.02);
  const reflectCtrl = f.add(e, 'reflect', 0.0, 1.0, 0.01).name('反光度')
    .onChange(() => refreshIsoMat(e)).listen();
  reflectCtrl.domElement.title = '同时影响环境反射与高光强度；数值面太亮时降低它';
  addFineTuneInline(reflectCtrl, 0.02);

  // 材质细节：预设只是起点，下面每一项都可单独微调（改完全局刷新材质）
  const adv = f.addFolder('材质细节');
  adv.domElement.title = '预设未覆盖的物理参数；数据着色时自发光自动禁用（否则会盖掉色标）';
  const advRow = (key, label, min, max, step, tip) => {
    const c = adv.add(e, key, min, max, step).name(label)
      .onChange(() => refreshIsoMat(e)).listen();
    c.domElement.title = tip;
    return c;
  };
  advRow('transmission', '透射', 0, 1, 0.01, '>0 走透射玻璃；折射率/厚度在透射>0时才明显');
  advRow('ior', '折射率', 1, 2.5, 0.01, '透射>0 时最明显；无透射时只轻微影响高光');
  advRow('thickness', '厚度', 0, 3, 0.05, '透射>0 时决定体积折射厚度');
  advRow('metalness', '金属度', 0, 1, 0.01, '金属表面用；密度面通常保持 0');
  advRow('clearcoat', '清漆', 0, 1, 0.01, '清漆层强度；清漆>0 后清漆粗糙度才有意义');
  advRow('clearcoatRoughness', '清漆粗糙度', 0, 1, 0.01, '仅在清漆>0 时生效');
  advRow('emissive', '自发光', 0, 2, 0.01, '固定色等值面有效；数据着色时禁用，避免盖掉色标');
  adv.close();
  f.add({ a: () => removeIso(e) }, 'a').name('✖ 移除');

  // ---- 周期性显示：「要不要补边」变了要重跑 MC；只是镜像数量增减 → 平移克隆即可 ----
  const fp = f.addFolder('周期性显示');
  const rebP = () => { if (isoNeedsWrap(e) !== !!e._wrap) rebuildIso(e); else applyIsoPeriodic(e); };
  const mkR = (l, h, lab) => addRangeRow(fp, e.periodic, l, h, lab, rebP, { includeZero:true });
  mkR('xLo', 'xHi', 'x'); mkR('yLo', 'yHi', 'y'); mkR('zLo', 'zHi', 'z');
  fp.close();

  refreshIsoCtrlUI(e);
}

/** 按着色方式显示/隐藏相关控件 */
export function refreshIsoCtrlUI(e) {
  if (!e.folder) return;
  const data = e.colorMode === 'data';
  for (const c of e.folder.controllers) {
    const n = c._name || '';
    let show = true;
    if (n === '颜色(固定色)') show = !data;
    if (n === '数值来源(着色)' || n === '色标' || n === '值范围·低' || n === '值范围·高' ||
        n === '自动范围(四分位 p25/p75)' || n === '＋ 载入新格点数据(着色)') show = data;
    const row = c.domElement;
    if (row) row.style.display = show ? '' : 'none';
    c.updateDisplay();
  }
}

/** **只拆不建**：销毁当前活动子窗口的等值面文件夹（切换子窗口前调用） */
export function destroyIsoGUI() {
  for (const e of store.isos) if (e.folder) { e.folder.destroy(); e.folder = null; }
}

/** 重建全部等值面文件夹（文件增删后下拉项变化时必须整体重建） */
export function rebuildIsoGUI() {
  destroyIsoGUI();
  for (const e of store.isos) makeIsoFolder(e);
}

// ---------------------------------------------------------------- 刷新
/** 「周期性显示」整组的可用性：只有当前分子来源自带晶胞时才显示 */
export function refreshMolPeriodicUI() {
  const c = store.cubes[state.molCube];
  const hasCell = !!c && c.hasCell !== false;
  if (U.molPeriodicFolder) {
    const el = U.molPeriodicFolder.domElement;     // 已合并为「晶胞与盒子」面板，不能整组隐藏
    if (el) el.title = hasCell ? '周期性显示 / 折叠与晶胞参数（当前文件有晶胞）' : '当前文件不含晶胞信息，可在本面板启用晶胞';
  }
  // 周期性显示相关行：只在有晶胞时显示；「启用晶胞」等其它行保持可见
  for (const el of U.periodicRows) {
    if (el && el.style) el.style.display = hasCell ? '' : 'none';
    // 自绘行（addRangeRow 的产物）有 updateDisplay；纯 DOM 元素没有，直接跳过。
    // 它们是分子级设置，切分子/切窗口后必须回填，否则显示上一个分子的镜像范围。
    if (el && typeof el.updateDisplay === 'function') el.updateDisplay();
  }
  // 盒子三件套（在「视图 View」里）与文件夹同命运：无晶胞时一并隐藏（画不出盒子）
  for (const ctrl of U.cellCtrls) {
    if (!ctrl) continue;
    if (ctrl.domElement) ctrl.domElement.style.display = hasCell ? '' : 'none';
    ctrl.updateDisplay();
  }
  // 折叠只对带晶胞的文件有意义 → 与「周期性显示」同命运；切窗口时 .listen() 会回填本窗的值
  for (const ctrl of [U.wrapCtrl, U.wrapResetCtrl]) {
    if (!ctrl) continue;
    if (ctrl.domElement) ctrl.domElement.style.display = hasCell ? '' : 'none';
    ctrl.updateDisplay();
  }
  if (!hasCell) buildCellBox();       // 按各分子 showCell 重建，不清掉同窗其它分子的盒子
  refreshCellUI();                    // 晶胞参数面板随之回填（该文件是否自带晶胞 / 具体数值）
  return hasCell;
}

/** 刷新「分子来源」下拉与各等值面的数值来源下拉 */
export function refreshMolCubeDropdown() {
  if (U.molFolder) {
    for (const c of U.molFolder.controllers) {
      if (c._name !== '分子来源') continue;
      // 文件被删空时给一个占位项，避免下拉里残留已删除的文件名
      c.options(store.cubes.length ? molOptions() : { '（无已载入文件）': 0 }).updateDisplay();
    }
  }
  refreshMolPeriodicUI();   // 即使文件被删空也要跑：把「周期性显示」与盒子控件一并隐藏
  for (const e of store.isos) {
    if (!e.folder) continue;
    for (const c of e.folder.controllers) {
      if (c._name === '数值来源(等值面)' || c._name === '数值来源(着色)') c.options(gridOptions()).updateDisplay();
    }
  }
}

/** 分子相关控件的显示值刷新 */
export function refreshMolUI() {
  if (!U.molFolder) return;
  for (const c of U.molFolder.controllers) c.updateDisplay();
  if (U.syncLayerControls) U.syncLayerControls();
  if (U.syncMolSizeControls) U.syncMolSizeControls();
  const lk = state.atomLook;
  setCustomVisible(lk === 'custom' || !!state.customSlots[lk]);
  syncAtomLookDeleteButton();
  // 「全单键」档下芳香键画法没有意义（所有键都被压成单实线）→ 灰掉，避免用户以为开关失灵
  if (U.aromCtrl) {
    const off = (state.bondOrderMode === 'off');
    if (off) U.aromCtrl.disable(); else U.aromCtrl.enable();
    U.aromCtrl.updateDisplay();
  }
}

/** 某条等值面的 lo/hi 输入框显示值刷新 */
export function refreshRangeUI(e) {
  if (e.loCtrl) e.loCtrl.updateDisplay();
  if (e.hiCtrl) e.hiCtrl.updateDisplay();
}

/** 按背景模式 / 投影方式显示或隐藏对应控件 */
export function refreshEnvUI() {
  if (!U.envFolder) return;
  for (const c of U.envFolder.controllers) {
    const n = c._name || '';
    let show = true;
    if (n === '渐变色' || n === '渐变方向') show = (state.bgMode === 'gradient');
    if (n === '图片适配') show = (state.bgMode === 'image');
    if (n === '底色') show = (state.bgMode !== 'image') || (state.bgFit === 'contain');
    if (n === '视场角 FOV°') show = (state.proj === 'persp');
    const row = c.domElement;
    if (row) row.style.display = show ? '' : 'none';
    c.updateDisplay();
  }
}

/** 出图控件刷新：分屏模式才允许「逐个 / 拼成一张图」；JPEG 才显示质量滑块 */
export function refreshExportUI() {
  // v1.22.1 起「出图 / 动画」从右侧面板移到顶栏「输出」弹窗，这里改为同步弹窗内的原生控件
  // （弹窗未构建/未打开时也无害：元素不存在就跳过）。
  const single = state.split === 'single';
  const modeSel = document.getElementById('dMode');
  if (modeSel) {
    if (single) {
      if (state.exportMode !== 'active') state.exportMode = 'active';  // 单窗没有"多窗口"可言
      modeSel.disabled = true;
      modeSel.value = 'active';
    } else {
      modeSel.disabled = false;
      if (modeSel.value !== state.exportMode) modeSel.value = state.exportMode;
    }
  }
  const qRow = document.getElementById('dQualityRow');
  if (qRow) qRow.style.display = (state.exportFmt === 'jpeg') ? '' : 'none';
}

// ---------------------------------------------------------------- 注册给 app 层
hooks.refreshMolCubeDropdown = refreshMolCubeDropdown;
hooks.refreshMolUI = refreshMolUI;
hooks.refreshMolPeriodicUI = refreshMolPeriodicUI;
hooks.refreshCellUI = refreshCellUI;
hooks.refreshCrystalUI = refreshCrystalUI;
hooks.refreshBZUI = refreshBZUI;
hooks.refreshFrameUI = refreshFrameUI;
hooks.stopAllPlay = stopAllPlay;   // 全清空时停掉所有播放定时器（防泄漏）
hooks.stopPanePlay = (pane) => {   // 切窗口时停掉旧窗口的播放（定时器只认活动窗口的 molDisp）
  if (!pane || !pane.cubes) return;
  for (const c of pane.cubes) stopPlay(c);
};
hooks.refreshEnvUI = refreshEnvUI;
hooks.refreshExportUI = refreshExportUI;
hooks.refreshIsoCtrlUI = refreshIsoCtrlUI;
hooks.rebuildIsoGUI = rebuildIsoGUI;
hooks.destroyIsoGUI = destroyIsoGUI;
hooks.makeIsoFolder = makeIsoFolder;
hooks.refreshRangeUI = refreshRangeUI;
hooks.rebuildFeaturePanels = () => buildFeaturePanels(U.gui, { rebuild: true });
hooks.stopFramePlay = stopPlay;
