// state.js -- 全局可变状态 + 全部「配置表」常量
//
// 设计原则：
//   * 这里只放**纯数据**：渲染要用的状态字段、元素表、材质预设、色标、模式枚举。
//     任何 DOM / three.js 对象都不进 state（那些在 view/ 与 ui/ 各自的模块里）。
//   * state 是**同一个对象**、各模块直接 import 后读写属性（不要解构后再改，会改到副本上）。
//   * 新增一个可调参数 = 在 state 里加字段 + 在 ui/gui.js 里 add 一行，不需要动别处。

import { BOND } from '../io/periodic_table.js';
import { session } from './session.js';

/** 全局状态（所有模块共享同一引用；改属性即时生效） */
/** 自定义原子材质参数（全局，弹窗编辑；与 ATOM_LOOKS.custom 保持同步） */
export const CUSTOM_LOOK_DEFAULTS = { roughness:0.30, metalness:0.00, specular:0.80,
  clearcoat:0.50, clearcoatRoughness:0.08, transmission:0.00,
  ior:1.45, thickness:0.50, opacity:1.00, emissive:0.00,
  lambert:false, flatShading:false, lowGeo:false };
/** 内置预设的选项名（原子质感 / 自定义面板的参考方案共用） */
export const ATOM_LOOK_NAMES = {
  '塑料': 'plastic', '金属': 'metal', '玻璃': 'crystal', '陶土': 'clay', '荧光': 'glow',
};
/** 预设可能省略某些参数；重置/新建草稿必须先用完整默认模板补齐，否则 opacity 等会残留旧值 */
export const lookParamsFrom = src => {
  const out = { ...CUSTOM_LOOK_DEFAULTS };
  for (const [k, v] of Object.entries(src || {})) {
    // 自定义材质始终走 Physical；Lambert/低模/平面着色只属于预设，不写进草稿
    if (k === 'lambert' || k === 'lowGeo' || k === 'flatShading') continue;
    out[k] = v;
  }
  return out;
};
export const CUSTOM_SLOT_KEYS = ['custom1', 'custom2', 'custom3'];

export const state = {
  // ---- 分子 ----
  // ⚠ molCube 不在这里写死，而是文件末尾用访问器代理成「当前子窗口的 molCube」——
  //   每个子窗口各自记住自己选的是哪个文件，切标签不会串。
  // ⚠ 下列「分子显示/外观」与「晶胞盒子」字段**不写死在 state 上**，改为按子窗口存（见文件末尾的访问器代理）：
  //   molMode / ballScale / bondRadius / atomLook / atomColor / showMol / overlayMol
  //   showCell / cellColor / cellRadius
  // 原因：分屏时每个子窗口应当**独立**控制自己的显示；切窗口后 GUI 用 updateDisplay 刷新即可反映当前窗口。
  // 之前它们是全局面板状态，导致一个窗口改了「显示盒子」，其它窗口的几何没跟着变、勾选框也不对 —— v1.10.0 修复。
  // 注意：bondScale / bondMin / molP 仍保持全局（对所有子窗口一致）。

  // ---- 成键判据 ----
  // 默认值**从 io/periodic_table.js 的 BOND 派生**，不在这里另写一份：
  //   这两处一旦各写各的，就会出现「代码里的判据是 A、界面滑块显示的是 B」的静默不一致。
  //   GUI 的「成键比例」改的是 state.bondScale（BOND 保持出厂默认，作为「恢复默认」的基准）。
  bondScale: BOND.scale, // 上限系数：d < bondScale × (rcov_i + rcov_j)
  bondMin: BOND.min,     // 下限（Å），排除重合副本产生的伪键

  // ---- 周期性显示（molP）与晶胞盒子（showCell 等）----
  // v1.15.0 起改为**每个分子一份**（同一子窗口里插入多个分子时各自独立），见文件末尾的
  // MOL_DISP_DEFAULTS / molDispFor()。这里不再写死，全部由访问器路由。

  // 自定义材质：保存后才生成槽位；初始下拉只有「自定义」一个入口
  customSlots: {},             // key → { name, params }
  customSeq: 0,                // 默认名 自定义1 / 2 / 3 …
  activeSlot: null,            // 正在编辑的槽位；null = 新建（尚未保存）
  // 自定义编辑草稿：滑块只改草稿（预览），点「保存」才写入 customSlots
  lookDraft: { ...CUSTOM_LOOK_DEFAULTS }, lookDraftActive: false,
  lookDraftName: '自定义1',    // 保存前可改
  // ---- 出图 ----
  bg: '#e9eef6',         // 底色（渐变起点）：浅蓝灰，衬得出玻璃折射（v1.22.3 前是纯白）
  margin: 1.40,          // 取景留白系数
  res: 1600,             // 出图分辨率（正方形边长 px）
  pngAlpha: false,       // 背景透明（PNG 带 alpha 通道，供 PPT/AI 叠加）
  // 出图范围（single 模式恒为 'active'）：active=当前子窗口 / each=逐个渲染各子窗口 / sheet=所有子窗口合为一张图
  exportMode: 'active',
  exportFmt: 'png',      // png | jpeg | bmp | tif
  exportQuality: 0.92,  // jpeg 质量（0..1）
  // 多帧动画导出（WebM / GIF / PNG 帧序列）
  animFps: 12,           // GIF / PNG 序列的采样帧率
  animWebmFps: 24,       // WebM 录制帧率
  animRes: 480,          // GIF 边长 / PNG 帧序列边长（正方形）
  animStride: 1,         // 抽帧步长（1 = 每帧都导出）

  // ---- 环境：背景（纯色 / 渐变 / 图片）、灯光、投影 ----
  bgMode: 'gradient', bg2: '#c3d0e0', bgDir: 'radial', bgFit: 'cover', bgImage: '',
  amb: 0.25, keyL: 2.6, fillL: 0.8, rimL: 1.2, envI: 1.0, keyAz: 35, keyEl: 30,
  // 灯光跟随视角：默认关（世界固定，渲染更快）；打开后灯位/目标按当前相机旋转，受光关系不随视角变
  lightFollowView: false,
  proj: 'ortho', fov: 35,
  showAxes: true,        // 左下角坐标轴导航器开关（可拖动旋转 / 点击对齐，出图时不画）

  // ---- 子窗口分屏 ----
  // single 只显示当前子窗口（默认）/ lr 横屏（全部横向一排）/ tb 竖屏（全部竖向一列）/ grid 自动网格。
  // 具体切分见 app/session.js 的 rectsOf()。
  split: 'single',
  // 联动：转/移/缩放（以及拖左下角坐标轴）同时作用于**所有**子窗口。
  // 常开开关，由标签栏的「联动」勾选框按钮 / 右键菜单控制（不再绑定快捷键，防按键冲突）。
  syncPanes: false,
};

/**
 * 「分子来源」= **当前子窗口**里的 store.cubes 下标。
 *
 * 做成访问器而不是普通字段，是为了让「切标签 → 各窗记住自己选的分子」这件事
 * 对全项目透明：molecule.js / gui.js / actions.js 里所有 `state.molCube` 的读写
 * 都不用改，自动落到活动子窗口上。
 */
Object.defineProperty(state, 'molCube', {
  get() { return session.active ? session.active.molCube : 0; },
  set(v) { if (session.active) session.active.molCube = v; },
  enumerable: true,
  configurable: true,
});

// ---------------------------------------------------------------- 显示 / 外观状态
//
// v1.10.0 起按子窗口存；v1.15.0 起进一步拆分：
//   · **窗口级** `pane.disp`：BZ / k-path / LOD 等属于整个视口的设置；
//   · **分子级** `pane.molDisp`（Map<cube, disp>）：分子显示、键型键级、周期性、多帧、
//     晶胞盒子等 —— 同一子窗口插入多个分子后，每个分子各有一份，由「分子来源」下拉切换。
// `state.X` 仍是统一入口：访问器按字段归属自动路由到这两者之一，所有现有模块无需改读写方式。

/** 分子级默认设置（每个 cube 一份，切「分子来源」即切到它的这一份） */
export const MOL_DISP_DEFAULTS = {
  showMol: true,
  showCell: false,
  showSym: false,          // 显示点群对称元素（总开关），按分子保存；分类开关存 cube.pointGroupState.elemShow
  cellColor: '#6b7280', cellRadius: 0.03,
  molMode: 'bs', ballScale: 1.35, bondRadius: 0.13,
  atomLook: 'plastic', atomColor: 'vmd',
  bondOrderMode: 'file',
  bondAromatic: true,
  bondSep: 2.8,
  frameIndex: 0,
  frameFps: 8,
  frameReverse: false,
  frameLoop: true,
  cellMode: 'params',
  atomWrap: 'off',
  // 分层显示（模仿 GaussView：H 球棍 / M 管状 / L 线框），只对含层标记的文件生效
  oniomLayers: false,
  layerIdx: 0,                     // 当前编辑的层：0=H, 1=M, 2=L
  layerModes: {                    // 每层独立的显示模式与尺寸（GaussView 风格默认值）
    H: { molMode:'bs',    ballScale:1.35, bondRadius:0.13, visible:true },
    M: { molMode:'stick', ballScale:1.35, bondRadius:0.13, visible:true },
    L: { molMode:'line',  ballScale:1.35, bondRadius:0.13, visible:true },
  },
  // 周期性镜像：每轴 [负向镜像数, 正向镜像数]，含 0 即单元本身（每分子独立）
  molP: { xLo: 0, xHi: 0, yLo: 0, yHi: 0, zLo: 0, zHi: 0 },
};

/** 窗口级默认设置（切分子不改变） */
export const PANE_DISP_DEFAULTS = {
  overlayMol: true,          // 兼容旧字段：v1.15.0 起所有 cube 都各自渲染，恒为 true 语义
  atomLod: 'auto',
  showBZ: false,              // 三维/二维统一默认关：用户点「显示倒空间与k-path」才开浮动小窗
  showPrimitiveCell: false,   // 在真实晶胞盒内用小盒示意当前 k-path 使用的原胞
  bzShowPath: true,
  bzLabels: true,
  bzScale: 1.0,
  bzOffset: 1.35,
  bzOpacity: 0.16,
  bzColor: '#4f8cff',
  bzPathColor: '#ff7a45',
  kLattice: 'auto',
  bzDimMode: '2d',    // 二维结构才有效：'2d'=平面 Bravais / '3d'=HPKOT；三维结构恒为 '3d'，开关隐藏
  kPoints: 20,
};

/** 取某子窗口的窗口级 disp（缺则补默认；无活动窗口时回退到共享默认对象，仅用于只读） */
export function paneDisp(pane) {
  const p = pane || session.active;
  if (!p) return PANE_DISP_DEFAULTS;
  if (!p.disp) p.disp = { ...PANE_DISP_DEFAULTS };
  return p.disp;
}

/** 新建子窗口时用来继承「当前窗口」的窗口级设置 */
export function currentDisp() {
  const d = { ...paneDisp() };
  // 「显示倒空间与k-path」「显示原胞（小盒）」是**窗口自己的展示物**，不随新窗口继承：
  // 继承会让新开的窗口凭空多出一个自己没点过的小窗（没内容时还是个空白方块）。
  d.showBZ = false;
  d.showPrimitiveCell = false;
  return d;
}

const cloneMolDisp = (d) => ({
  ...d,
  molP: { ...(d.molP || MOL_DISP_DEFAULTS.molP) },
  layerModes: Object.fromEntries(['H','M','L'].map(k => [k, { ...((d.layerModes || MOL_DISP_DEFAULTS.layerModes)[k]) }])),
});

/** 新建子窗口时继承「当前分子」的分子级设置（第一个 cube 会用它初始化自己的那份） */
export function currentMolDisp() { return cloneMolDisp(activeMolDisp()); }

/**
 * 取某子窗口里某个 cube 的**分子级** disp。没有就新建（默认从模板继承，通常是当前分子）。
 * ⚠ key 用 cube 对象本身而不是下标 —— 删除文件后下标会重排，对象引用不会。
 */
export function molDispFor(pane, cube, template) {
  const p = pane || session.active;
  const fallback = template || (p && p.molDispTemplate) || MOL_DISP_DEFAULTS;
  if (!cube) return cloneMolDisp(fallback);  // 空窗：只用临时副本，绝不往 Map 里塞 undefined
  if (!p) return cloneMolDisp(fallback);
  if (!p.molDisp) p.molDisp = new Map();
  let d = p.molDisp.get(cube);
  if (!d) {
    d = cloneMolDisp(fallback);
    p.molDisp.set(cube, d);
  }
  return d;
}

/** 活动子窗口当前「分子来源」的那份分子级设置 */
export function activeMolDisp(pane) {
  const p = pane || session.active;
  const cube = p && p.cubes[p.molCube || 0];
  return cube ? molDispFor(p, cube) : cloneMolDisp(MOL_DISP_DEFAULTS);
}

/** 删除 cube 时顺手丢掉它的设置，避免 Map 持有已卸下的结构 */
export function dropMolDisp(cube, pane) {
  const p = pane || session.active;
  if (p && p.molDisp) p.molDisp.delete(cube);
}

for (const k of Object.keys(PANE_DISP_DEFAULTS)) {
  Object.defineProperty(state, k, {
    get() { return paneDisp()[k]; },
    set(v) { const p = session.active; if (p) paneDisp(p)[k] = v; },
    enumerable: true, configurable: true,
  });
}
for (const k of Object.keys(MOL_DISP_DEFAULTS)) {
  if (k === 'molP') continue;                  // molP 用下面的稳定代理，见下
  Object.defineProperty(state, k, {
    get() { return activeMolDisp()[k]; },
    set(v) { const d = activeMolDisp(); if (d) d[k] = v; },
    enumerable: true, configurable: true,
  });
}

/** 兼容旧脚本：`state.customLook` = 当前槽位参数（新建时是草稿） */
Object.defineProperty(state, 'customLook', {
  get() {
    const s = state.customSlots[state.activeSlot];
    return s ? s.params : state.lookDraft;
  },
  set(v) {
    const s = state.customSlots[state.activeSlot];
    Object.assign(s ? s.params : state.lookDraft, v);
  },
  enumerable: true, configurable: true,
});

// molP 是**对象**，GUI 的 addRangeRow 在装配时就抓住了 `state.molP` 的引用。
// 若每次切分子都换成新对象，滑块会继续写旧分子 → 必须做成稳定的代理对象，
// 内部读写再路由到当前分子的 molP。
const MOL_P_KEYS = ['xLo', 'xHi', 'yLo', 'yHi', 'zLo', 'zHi'];
const molPProxy = {};
for (const k of MOL_P_KEYS) {
  Object.defineProperty(molPProxy, k, {
    get() { return activeMolDisp().molP[k]; },
    set(v) { activeMolDisp().molP[k] = v; },
    enumerable: true, configurable: true,
  });
}
Object.defineProperty(state, 'molP', { value: molPProxy, enumerable: true, configurable: true });

// 分层显示：GUI 控件抓住的是稳定的 layerModesProxy 引用，内部按当前分子 + 当前编辑层路由。
// 切分子/切层都不换对象，否则 lil-gui 会继续写旧层。
export const LAYER_KEYS = ['H', 'M', 'L'];
const layerModesProxy = {};
for (const k of ['molMode', 'ballScale', 'bondRadius', 'visible']) {
  Object.defineProperty(layerModesProxy, k, {
    get() {
      const d = activeMolDisp(), key = LAYER_KEYS[d.layerIdx || 0];
      return (d.layerModes && d.layerModes[key] && d.layerModes[key][k]) ?? MOL_DISP_DEFAULTS.layerModes[key][k];
    },
    set(v) {
      const d = activeMolDisp(), key = LAYER_KEYS[d.layerIdx || 0];
      if (!d.layerModes) d.layerModes = cloneMolDisp(MOL_DISP_DEFAULTS).layerModes;
      d.layerModes[key][k] = v;
    },
    enumerable: true, configurable: true,
  });
}
Object.defineProperty(state, 'layerModes', { value: layerModesProxy, enumerable: true, configurable: true });

// GUI 的显示模式/球大小/棍粗细控件：分层开启且文件可分层时读写当前层，否则读写全局 disp。
// 做成稳定代理，控件装配后无需重建（切分子/切层自动跟随）。
const layerUIProxy = {};
for (const k of ['molMode', 'ballScale', 'bondRadius', 'visible']) {
  Object.defineProperty(layerUIProxy, k, {
    get() {
      const d = activeMolDisp();
      if (d.oniomLayers && hasLayers(currentCube())) return layerModesProxy[k];
      // 非分层模式：visible 恒为 true（所有原子都显示），其余读全局 disp
      return k === 'visible' ? true : d[k];
    },
    set(v) {
      const d = activeMolDisp();
      if (d.oniomLayers && hasLayers(currentCube())) layerModesProxy[k] = v;
      else if (k === 'visible') { /* 非分层模式不可关闭，忽略 */ }
      else d[k] = v;
    },
    enumerable: true, configurable: true,
  });
}
Object.defineProperty(state, 'layerUI', { value: layerUIProxy, enumerable: true, configurable: true });

/** 当前活动子窗口的「分子来源」cube */
export function currentCube() {
  const p = session.active;
  return p ? p.cubes[p.molCube || 0] : null;
}


/** 分子是否可分层显示（含 ONIOM 层标记） */
export function hasLayers(cube) { return !!(cube && cube.gaussian && cube.gaussian.oniom); }




// ---------------------------------------------------------------- 元素数据
//
// 元素表**不在这里**：符号/序数/相对原子质量/范德华半径/共价半径/价电子/电负性/分类/颜色
// 全部集中在 `io/periodic_table.js`（118 种元素，含族/周期/区与默认成键判据 BOND）。
//
//   import { elOf, symbolOfZ, colorOf, ballRadius, shouldBond } from '../io/periodic_table.js';
//
// 之所以从 state.js 挪走：state.js 的定位是「界面可调参数」，而元素表是**只读的物理常数**，
// 两者混在一起会引诱人去改常数。数据只有一份，改元素只改 io/periodic_table.js 一处。

/** 原子配色方案（lil-gui 用「键=标签、值=代码」） */
export const ATOM_COLORS = { 'VMD Name': 'vmd', 'CPK / Jmol': 'cpk' };

// ---------------------------------------------------------------- 材质预设
/**
 * 原子材质预设（MeshPhysicalMaterial 参数子集）。
 * v1.22.3 重做：玻璃档用**真透射**（transmission=1 / roughness≈0 / IOR 1.5），
 * 不再叠加 alpha 半透明 —— 后者是「看着很虚」的根源（半透明球没有实心高光与清晰折射边）。
 * 玻璃需要环境与背景才有折射内容，默认背景因此改为非纯白的浅蓝灰径向渐变。
 * custom 档由用户在「原子质感 → 自定义…」弹窗里改，参数存 state.customLook。
 */
export const ATOM_LOOKS = {
  // 塑料：缎面/粉质 Lambert（原「哑光」）—— 高粗糙、无镜面/环境高光，不会看起来像自发光
  plastic: { lambert:true, roughness:1.00, metalness:0.00, specular:0.00,
             clearcoat:0.00, clearcoatRoughness:1.00, envBoost:0.00, sheen:0.00 },
  metal:   { roughness:0.18, metalness:0.90, specular:1.00, clearcoat:0.00 },
  // 晶莹玻璃：零粗糙镜面 + 高 IOR + 较厚体积折射 + 强环境高光；清漆也零粗糙
  crystal: { roughness:0.00, metalness:0.00, specular:1.00, clearcoat:1.00,
             clearcoatRoughness:0.00, transmission:1.00, ior:1.70, thickness:2.00,
             envBoost:1.6 },
  // 陶土：平面着色的陶坯质感（Lambert + flatShading + 极弱自发光）
  clay:    { lambert:true, flatShading:true, lowGeo:true, emissive:0.06,
             roughness:0.85, metalness:0.00, specular:0.00, clearcoat:0.00,
             clearcoatRoughness:0.90, envBoost:0.00, sheen:0.00 },
  // 荧光：按元素颜色自发光（无后期 bloom，所以是「自亮」而不是带光晕）
  glow:    { roughness:0.32, metalness:0.00, specular:0.55, clearcoat:0.18,
             clearcoatRoughness:0.12, transmission:0.00, ior:1.45, thickness:0.50,
             envBoost:0.90, emissive:0.85 },
  custom:  { roughness:0.30, metalness:0.00, specular:0.80, clearcoat:0.50,
             transmission:0.00, ior:1.45, thickness:0.50, emissive:0.00 },
};

/**
 * 等值面材质预设（按原子材质的同一套思路重写）。
 * 等值面与原子球不同：大面积、双面、常需要半透明/透射，所以挑选时**不能照搬原子材质**：
 *   · 塑料（内部键 matte）：不透明密度面最稳，避免大曲面高光过曝；与原子材质的「塑料」对应；
 *   · 轻玻璃/玻璃：电子密度、MO 等需要看见内部结构；玻璃靠 transmission，轻玻璃靠 alpha；
 *   · 半透明（内部键 plastic）：半透明但保留一点高光，适合一般表面；
 *   · 金属：主要给费米面/能带等值面，密度面会显得脏；
 *   · 荧光：只有固定色（MO 正负相位）合适，数据着色（ESP）时不启用自发光，否则会盖掉色标。
 * 不加入陶土（低模+平面着色对 marching cubes 表面太碎）、金属玻璃/珍珠（与已有档重复）。
 * transmission>0 → 透射玻璃；=0 → alpha 半透明。
 */
export const ISO_PRESETS = {
  light:   { transmission:0.00, opacity:0.35, roughness:0.35, metalness:0.00, ior:1.40, clearcoat:0.00, clearcoatRoughness:0.40, reflect:0.35, thickness:0.40, emissive:0.00 },
  glass:   { transmission:0.92, opacity:1.00, roughness:0.06, metalness:0.00, ior:1.50, clearcoat:1.00, clearcoatRoughness:0.04, reflect:0.50, thickness:0.50, emissive:0.00 },
  plastic: { transmission:0.00, opacity:0.55, roughness:0.42, metalness:0.00, ior:1.40, clearcoat:0.06, clearcoatRoughness:0.10, reflect:0.45, thickness:0.40, emissive:0.00 },
  matte:   { transmission:0.00, opacity:0.95, roughness:0.95, metalness:0.00, ior:1.40, clearcoat:0.00, clearcoatRoughness:1.00, reflect:0.15, thickness:0.40, emissive:0.00 },
  metal:   { transmission:0.00, opacity:0.88, roughness:0.20, metalness:0.90, ior:1.45, clearcoat:0.00, clearcoatRoughness:0.20, reflect:0.70, thickness:0.40, emissive:0.00 },
  glow:    { transmission:0.00, opacity:0.92, roughness:0.38, metalness:0.00, ior:1.40, clearcoat:0.10, clearcoatRoughness:0.20, reflect:0.40, thickness:0.40, emissive:0.65 },
};
// 显示名：塑料=matte（不透明粗糙，对应原子材质塑料），半透明=plastic（半透明微光）。
// 内部键保持不变，避免破坏已有会话 / 回归脚本里的 matPreset 值。
export const ISO_PRESET_NAMES = {
  light:'轻玻璃', glass:'玻璃', plastic:'半透明', matte:'塑料', metal:'金属', glow:'荧光',
};
/** lil-gui 的下拉需要「标签→值」；ISO_PRESET_NAMES 反过来给日志/摘要用 */
export const ISO_PRESET_OPTIONS = Object.fromEntries(
  Object.entries(ISO_PRESET_NAMES).map(([k, v]) => [v, k]));
/** 等值面材质参数键（预设与自定义共用；改预设时整体覆盖） */
export const ISO_MAT_KEYS = ['transmission','opacity','roughness','metalness','ior',
  'clearcoat','clearcoatRoughness','reflect','thickness','emissive'];
/** 把预设展开成 e 上的完整材质字段 */
export function isoPresetValues(name) {
  const P = ISO_PRESETS[name] || ISO_PRESETS.light;
  const out = {};
  for (const k of ISO_MAT_KEYS) out[k] = P[k];
  return out;
}

/** 数据着色色标：[低, 中, 高]（sRGB 0..1） */
export const RAMPS = {
  bwr:  { name:'BWR 蓝白红',     c:[[0.00,0.00,1.00],[1.00,1.00,1.00],[1.00,0.00,0.00]] },
  rwb:  { name:'RWB 红白蓝',     c:[[1.00,0.00,0.00],[1.00,1.00,1.00],[0.00,0.00,1.00]] },
  cool: { name:'冷-暖',          c:[[0.00,0.60,1.00],[1.00,1.00,1.00],[1.00,0.55,0.00]] },
  jet:  { name:'彩虹',           c:[[0.00,0.00,0.60],[0.00,1.00,1.00],[1.00,0.00,0.00]] },
  gray: { name:'灰阶',           c:[[0.15,0.15,0.15],[0.50,0.50,0.50],[0.92,0.92,0.92]] },
  br:   { name:'蓝-红(无白)',     c:[[0.00,0.00,1.00],[0.50,0.50,0.50],[1.00,0.00,0.00]] },
};

// ---------------------------------------------------------------- 枚举 / 别名
export const BG_MODES = { '纯色': 'solid', '渐变': 'gradient', '图片': 'image' };
export const BG_DIRS = { '垂直(上→下)': 'v', '垂直(下→上)': 'vr', '水平(左→右)': 'h', '水平(右→左)': 'hr', '径向': 'radial' };
export const BG_FITS = { '裁剪填满 cover': 'cover', '完整显示 contain': 'contain', '拉伸 stretch': 'stretch' };
export const PROJ_MODES = { '正交 Orthographic': 'ortho', '透视 Perspective': 'persp' };

/** 显示模式：lil-gui 的 OptionController 用「键=标签、值=代码」→ 键必须可读、值必须是 buildMolecule 认识的代码 */
export const MODES = { '球棍式': 'bs', 'CPK': 'cpk', '棍式': 'stick', '线式': 'line' };
export const MODE_NAMES = { bs: '球棍式', cpk: 'CPK', stick: '棍式', line: '线式' };

/**
 * 键级来源（v1.14.0，验收 v1.11.0 ② 时新增；2026-11-13 简化为三档并收紧「基于文件」）：
 *   off      全单键
 *   file     只信文件：MDL/MOL2/CIF 的键级 + PDB 重复 CONECT 的非标准约定。
 *            文件**没有**键级记录时分两种情形：
 *              · 有连接（标准 PDB / MS xsd·xtd，source='connectivity'）→ **沿用文件连接、只按距离判键级**；
 *              · 无任何键信息（xyz / cube / crd，source='none'）→ **全单键，不做任何推断**
 *                （2026-11-13 用户要求：这一档的语义就是「文件说什么就画什么」）。
 *   distance 基于距离（静态）：忽略文件键信息，按 GaussView 式阈值重判连接与键级（含单键）；
 *             在选中该档 / 参数变化时算一次并缓存，多帧播放用增量换帧复用键表。
 *   dynamic  基于距离（动态）：同一套距离判据，但每一帧都重算键表（连接/键级随帧变化的结构用）。
 * 判据与调研依据见 geom/bond_order.js 文件头。
 */
export const BOND_ORDER_MODES = {
  '全单键': 'off',
  '基于文件': 'file',
  '基于距离（静态）': 'distance',
  '基于距离（动态）': 'dynamic',
};
export const BOND_ORDER_MODE_NAMES = Object.fromEntries(
  Object.entries(BOND_ORDER_MODES).map(([k, v]) => [v, k]),
);

/** 晶胞参数的输入形式（v1.11.0）：两种形式实时双向联动，这里只是「界面用哪一种」 */
export const CELL_MODES = { '边长 + 夹角': 'params', '基矢 3×3': 'vectors' };

/** 大体系渲染 LOD（v1.14.0）：低模几何 + Lambert 材质 vs 论文级高模 */
export const LOD_MODES = {
  '自动(按原子数)': 'auto', '强制简化(流畅)': 'low', '强制精细(论文图)': 'high',
};

/** 文件格式中文名（reader 返回的 kind → 状态栏显示名） */
export const KIND_NAMES = {
  cube: 'cube（体数据）', chgcar: 'CHGCAR/LOCPOT（VASP 体数据）', poscar: 'POSCAR/CONTCAR（VASP 结构）',
  xyz: 'XYZ', pdb: 'PDB', mol2: 'MOL2(Tripos)', mdl: 'MDL molfile', cif: 'CIF', crd: 'CRD(CHARMM/VMD)',
};

/** 图片扩展名（拖进来的图片当背景，不当结构文件） */
export const IMG_EXT = /\.(png|jpe?g|webp|bmp|gif)$/i;

/** 周期性镜像上限：分子键检测 O(N²) 随镜像数平方增长 → 卡得紧；等值面仅平移克隆 → 宽松 */
export const PERIODIC_CAP_MOL = 27;    // 3×3×3
export const PERIODIC_CAP_ISO = 125;   // 5×5×5
