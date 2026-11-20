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

  // ---- 出图 ----
  bg: '#ffffff',         // 底色（同时用作渲染清屏色）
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
  bgMode: 'solid', bg2: '#dfe6f2', bgDir: 'v', bgFit: 'cover', bgImage: '',
  amb: 0.25, keyL: 2.6, fillL: 0.8, rimL: 1.2, envI: 1.0, keyAz: 35, keyEl: 30,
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
const MOL_DISP_DEFAULTS = {
  showMol: true,
  showCell: false, cellColor: '#6b7280', cellRadius: 0.03,
  molMode: 'bs', ballScale: 1.35, bondRadius: 0.13,
  atomLook: 'steel', atomColor: 'vmd',
  bondStyle: 'auto',
  bondOrderMode: 'file',
  bondAromatic: true,
  bondSep: 2.8,
  frameIndex: 0,
  frameFps: 8,
  frameReverse: false,
  frameLoop: true,
  cellMode: 'params',
  atomWrap: 'off',
  // 周期性镜像：每轴 [负向镜像数, 正向镜像数]，含 0 即单元本身（每分子独立）
  molP: { xLo: 0, xHi: 0, yLo: 0, yHi: 0, zLo: 0, zHi: 0 },
};

/** 窗口级默认设置（切分子不改变） */
const PANE_DISP_DEFAULTS = {
  overlayMol: true,          // 兼容旧字段：v1.15.0 起所有 cube 都各自渲染，恒为 true 语义
  atomLod: 'auto',
  showBZ: false,
  bzShowPath: true,
  bzLabels: true,
  bzScale: 1.0,
  bzOffset: 1.35,
  bzOpacity: 0.16,
  bzColor: '#4f8cff',
  bzPathColor: '#ff7a45',
  kLattice: 'auto',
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
export function currentDisp() { return { ...paneDisp() }; }

const cloneMolDisp = (d) => ({ ...d, molP: { ...(d.molP || MOL_DISP_DEFAULTS.molP) } });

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
/** 原子材质预设（MeshPhysicalMaterial 的可见参数子集） */
export const ATOM_LOOKS = {
  plastic: { roughness:0.35, metalness:0.00, specular:0.50, clearcoat:0.00 },
  glossy:  { roughness:0.10, metalness:0.00, specular:1.00, clearcoat:1.00 },
  metal:   { roughness:0.15, metalness:0.32, specular:1.00, clearcoat:0.00 },
  steel:   { roughness:0.12, metalness:0.25, specular:1.00, clearcoat:1.00 },
  pearl:   { roughness:0.16, metalness:0.15, specular:0.90, clearcoat:1.00 },
};

/** 等值面材质预设：transmission>0 → 透射玻璃；=0 → alpha 半透明 */
export const ISO_PRESETS = {
  light:    { transmission:0.00, opacity:0.35, roughness:0.06, metalness:0.00, ior:1.40, clearcoat:1.0, reflect:0.50 },
  glass:    { transmission:0.92, opacity:1.00, roughness:0.05, metalness:0.00, ior:1.45, clearcoat:1.0, reflect:0.50 },
  plastic:  { transmission:0.00, opacity:0.55, roughness:0.35, metalness:0.00, ior:1.40, clearcoat:0.0, reflect:0.50 },
  metal:    { transmission:0.00, opacity:0.80, roughness:0.18, metalness:0.85, ior:1.40, clearcoat:0.0, reflect:0.60 },
  metglass: { transmission:0.55, opacity:1.00, roughness:0.08, metalness:0.45, ior:1.45, clearcoat:1.0, reflect:0.70 },
  pearl:    { transmission:0.25, opacity:0.85, roughness:0.16, metalness:0.12, ior:1.40, clearcoat:1.0, reflect:0.60 },
};
export const ISO_PRESET_NAMES = {
  light:'轻玻璃(VMD风格)', glass:'玻璃', plastic:'塑料', metal:'金属', metglass:'金属玻璃', pearl:'珍珠',
};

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
export const MODES = { '球棍式': 'bs', '空间填充(CPK)': 'cpk', '棍式': 'stick', '线式': 'line' };
export const MODE_NAMES = { bs: '球棍式', cpk: '空间填充(CPK)', stick: '棍式', line: '线式' };

/** 键型（v1.11.0）：auto 按文件自带键级；其余强制按所选画法（覆盖规则见 geom/bonds.js applyBondStyle） */
export const BOND_STYLES = {
  '自动(按文件)': 'auto', '单键': 'single', '双键': 'double', '三键': 'triple',
  '虚线': 'dashed', '一实一虚': 'mixed', '芳香键(一实一虚)': 'aromatic',
};
/** 反向表（代码 → 中文名）：状态栏提示用，别再手写一份容易走偏的字面量 */
export const BOND_STYLE_NAMES = Object.fromEntries(
  Object.entries(BOND_STYLES).map(([k, v]) => [v, k]),
);

/**
 * 键级来源（v1.14.0，验收 v1.11.0 ② 时新增；2026-11-13 简化为三档并收紧「基于文件」）：
 *   off      全单键
 *   file     只信文件：MDL/MOL2/CIF 的键级 + PDB 重复 CONECT 的非标准约定。
 *            文件**没有**键级记录时分两种情形：
 *              · 有连接（标准 PDB / MS xsd·xtd，source='connectivity'）→ **沿用文件连接、只按距离判键级**；
 *              · 无任何键信息（xyz / cube / crd，source='none'）→ **全单键，不做任何推断**
 *                （2026-11-13 用户要求：这一档的语义就是「文件说什么就画什么」）。
 *   distance 多键级（基于距离）：忽略文件一切键信息，按 GaussView 式阈值重判连接与键级（含单键）
 * 判据与调研依据见 geom/bond_order.js 文件头。
 */
export const BOND_ORDER_MODES = {
  '全单键': 'off',
  '多键级（基于文件）': 'file',
  '多键级（基于距离）': 'distance',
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
