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

  // ---- 周期性显示（分子）：每轴 [负向镜像数, 正向镜像数]，含 0 即单元本身 ----
  molP: { xLo: 0, xHi: 0, yLo: 0, yHi: 0, zLo: 0, zHi: 0 },

  // ---- 晶胞盒子（只画单元晶胞）----
  // 注：showCell / cellColor / cellRadius 已改为按子窗口存（见文件末尾代理），这里不再写死。

  // ---- 出图 ----
  bg: '#ffffff',         // 底色（同时用作渲染清屏色）
  margin: 1.40,          // 取景留白系数
  res: 1600,             // 出图分辨率（正方形边长 px）
  pngAlpha: false,       // 背景透明（PNG 带 alpha 通道，供 PPT/AI 叠加）
  // 出图范围（single 模式恒为 'active'）：active=当前子窗口 / each=逐个渲染各子窗口 / sheet=所有子窗口合为一张图
  exportMode: 'active',
  exportFmt: 'png',      // png | jpeg | bmp | tif
  exportQuality: 0.92,  // jpeg 质量（0..1）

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

// ---------------------------------------------------------------- 每个子窗口独立的「显示 / 外观」状态
//
// v1.10.0 起按子窗口存（与上面的 molCube 同思路的访问器代理）。
// 之前这些是全局面板状态：分屏时在一个子窗口里把「显示盒子 / 显示分子 / 球棍模式…」改了，
// 其它子窗口的几何不会跟着变、GUI 勾选框也不反映当前窗口 → 属于同一类 bug（见 CHANGELOG v1.10.0）。
// 现在 `state.X` 的读写都落到「活动子窗口」的 `pane.disp` 上；切窗口时用 updateDisplay 刷新面板即可。
const DISP_DEFAULTS = {
  showMol: true, overlayMol: true,
  showCell: false, cellColor: '#6b7280', cellRadius: 0.03,
  molMode: 'bs', ballScale: 1.35, bondRadius: 0.13,
  atomLook: 'steel', atomColor: 'vmd',
};

/**
 * 取某子窗口的 disp（缺则补默认；无活动窗口时回退到共享默认对象，仅用于只读）。
 * @param {object} [pane] 默认活动子窗口
 */
export function paneDisp(pane) {
  const p = pane || session.active;
  if (!p) return DISP_DEFAULTS;
  if (!p.disp) p.disp = { ...DISP_DEFAULTS };
  return p.disp;
}

/** 新建子窗口时用来继承「当前窗口」的显示 / 外观设置（没有则取默认） */
export function currentDisp() { return { ...paneDisp() }; }

for (const k of Object.keys(DISP_DEFAULTS)) {
  Object.defineProperty(state, k, {
    get() { return paneDisp()[k]; },
    set(v) { const p = session.active; if (p) paneDisp(p)[k] = v; },
    enumerable: true, configurable: true,
  });
}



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
