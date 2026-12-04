// bonds.js -- 成键判定（距离判据）+ 键型规划（双键 / 三键 / 虚线 / 一实一虚）
//
// 判据本体在 io/periodic_table.js 的 shouldBond()（数据与默认值都在那边），
// 这里只负责「遍历所有原子对 + 套用当前界面参数」。
//
// 默认判据：min < d < scale × (rcov_i + rcov_j)，且两端都不是碱/碱土金属（Be 除外）。
// scale 默认 1.15（可在界面「成键比例」调），min 默认 0.35 Å。
//
// 为什么用共价半径和而不是 vdW 和：vdW 和约为键长的 1.6–1.9 倍，用它当上限会把
// 「非键接触」全判成键，分子会被几百根棍糊成一团。
// 为什么排除碱/碱土金属：电解液/溶剂化团簇里 Na⁺…O 距离 2.3–2.4 Å 正好落在 C–O 的判据区间，
// 但那是配位作用不是共价键 —— 真实配位由等值面 / ESP 图表达，不该画成棍。
//
// 该判据对周期体系天然有效：调用方先把原子按晶格复制成超晶格，
// 跨边界的键由距离判据自动覆盖，不需要特殊处理。
// （前提是平移量取**完整晶胞向量**，见 view/molecule.js 的注释。）
//
// ---- v1.11.0：键型 ----
// 文件自带键级/键型时（MOL2 / MDL / SDF / PDB CONECT / CIF）**以文件为准**，
// 距离判据只用来补周期镜像之间的跨边界键。键的几何（几股、哪股虚线、虚线怎么切）
// 全部在这里算成**纯数据**，view/ 只负责把它变成 three.js 网格 —— 与分层约定一致。

import { state } from '../app/state.js';
import { shouldBond, rcovOfZ, H_H_BOND_MAX } from '../io/periodic_table.js';
import { axisMatrix, inv3 } from './linalg.js';

/**
 * @param {{Z:number, xyz:number[]}[]} atoms 原子列表（坐标单位 Å）
 * @param {{scale?:number, min?:number, ionic?:boolean}} [opts]
 *        不传则用 state 里的界面参数（bondScale / bondMin）
 * @returns {[number, number][]} 成键的原子下标对（i < j）
 */
export function detectBonds(atoms, opts) {
  const scale = (opts && opts.scale !== undefined) ? opts.scale : state.bondScale;
  const min = (opts && opts.min !== undefined) ? opts.min : state.bondMin;
  // 含氧/卤素/硫等阴离子时，金属–金属的远距离接触通常是晶格接触（TbNbO4 的 Nb–Nb 3.49 Å），
  // 只有明显短于共价半径和（<0.98×）才当作真正的金属–金属键保留。
  const ANION_Z = new Set([7, 8, 9, 15, 16, 17, 34, 35, 53]);
  const anion = (opts && opts.anion !== undefined) ? opts.anion : atoms.some(a => ANION_Z.has(a.Z));
  const o = { scale, min, anion,
    ionic: (opts && opts.ionic !== undefined) ? opts.ionic : undefined };

  const bonds = [];
  const n = atoms.length;
  // 半径先查一遍（每原子两次查表 × 大量原子对 → 提到循环外，元素种类很少，收益明显）
  const rc = new Float64Array(n);
  let maxRc = 0;
  for (let i = 0; i < n; i++) { rc[i] = rcovOfZ(atoms[i].Z); if (rc[i] > maxRc) maxRc = rc[i]; }

  // ---- 空间哈希（v1.14.0）：把 O(N²) 降成 O(N × 邻域密度) ----
  // 任何可能成键的两原子距离都 < scale·(rc_i+rc_j) ≤ 2·scale·maxRc，
  // 所以格子边长取这个最松上限后，只需检查自己 + 相邻 27 个桶。
  // 对 System_27 这种 12693 原子（外加周期镜像）的体系，这是加载/重建能否可用的关键。
  // 桶键用整数编码：每原子 27 次邻域查询，字符串拼接曾是热点（5635 原子 → 15 万次拼接）。
  // 三轴各偏移 2048 后按 4096 进制打包，覆盖 ±2048 格点（cell ≥ 0.9 → ±1843 Å），
  // 远超真实分子范围；2^36 ≈ 6.9e10 < 2^53，整数精确。极端坐标钳到边界（仅影响分桶密度，
  // test() 的距离判定保证结果不变）。
  const HK = 2048;
  const hkey = (ix, iy, iz) => {
    const cx = ix < -HK ? 0 : (ix > HK - 1 ? HK * 2 - 1 : ix + HK);
    const cy = iy < -HK ? 0 : (iy > HK - 1 ? HK * 2 - 1 : iy + HK);
    const cz = iz < -HK ? 0 : (iz > HK - 1 ? HK * 2 - 1 : iz + HK);
    return (cx * 4096 + cy) * 4096 + cz;
  };
  const cell = Math.max(0.9, 2 * scale * maxRc, H_H_BOND_MAX + 0.05);   // H–H 特例上限 0.85，桶不能比它小
  const useGrid = Number.isFinite(cell) && n >= 64;
  const buckets = new Map();
  const cells = useGrid ? new Int32Array(n * 3) : null;
  if (useGrid) {
    for (let i = 0; i < n; i++) {
      const p = atoms[i].xyz;
      const ix = Math.floor(p[0] / cell), iy = Math.floor(p[1] / cell), iz = Math.floor(p[2] / cell);
      cells[i * 3] = ix; cells[i * 3 + 1] = iy; cells[i * 3 + 2] = iz;
      const k = hkey(ix, iy, iz);
      let b = buckets.get(k);
      if (!b) { b = []; buckets.set(k, b); }
      b.push(i);
    }
  }

  const test = (i, j) => {
    const ai = atoms[i].xyz, aj = atoms[j].xyz;
    const dx = ai[0] - aj[0], dy = ai[1] - aj[1], dz = ai[2] - aj[2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    let cut = scale * (rc[i] + rc[j]);         // 超过上限一定不成键
    // 与 shouldBond 的 H2 例外保持一致（否则会在粗筛阶段提前丢掉）
    if (atoms[i].Z === 1 && atoms[j].Z === 1) cut = Math.max(cut, H_H_BOND_MAX);
    if (d <= min || d >= cut) return;
    if (shouldBond(atoms[i].Z, atoms[j].Z, d, o)) bonds.push([i, j]);
  };

  if (useGrid) {
    for (let i = 0; i < n; i++) {
      const ix = cells[i * 3], iy = cells[i * 3 + 1], iz = cells[i * 3 + 2];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const b = buckets.get(hkey(ix + dx, iy + dy, iz + dz));
        if (!b) continue;
        for (const j of b) if (j > i) test(i, j);
      }
    }
    // 桶内遍历顺序不等于下标顺序 → 排序，保证与旧版 O(N²) 完全一致（自测/下游都依赖确定性）
    bonds.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  } else {
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) test(i, j);
  }
  return bonds;
}

// ================================================================ 键型（v1.11.0）

/** 键型：solid 实线 / dashed 虚线 / mixed 一实一虚 / aromatic 芳香（一实一虚） */
export const BOND_TYPES = ['solid', 'dashed', 'mixed', 'aromatic'];

/**
 * 键级/键型的**规范化**：order 钳到 1..3、type 缺省为 solid。
 * （v1.21.17 起界面不再提供「键型」强制下拉 —— 键型一律按文件/距离判据来，本函数只做规范化。
 *  保留 style 参数的分支是为了不破坏既有调用与将来可能的导出选项。）
 * @param {{i:number,j:number,order?:number,type?:string}} bd
 * @param {string} [style] 不传 = auto（只规范化）
 */
export function applyBondStyle(bd, style) {
  let order = Math.max(1, Math.min(3, Math.round(bd.order || 1)));
  let type = bd.type || 'solid';
  switch (style) {
    case 'single': order = 1; type = 'solid'; break;
    case 'double': order = 2; type = 'solid'; break;
    case 'triple': order = 3; type = 'solid'; break;
    case 'dashed': type = 'dashed'; break;
    case 'mixed': type = 'mixed'; break;
    case 'aromatic': type = 'aromatic'; break;   // 芳香键：一实一虚（与 mixed 同形，语义不同）
    default: break;                       // 'auto'
  }
  return { i: bd.i, j: bd.j, order, type };
}

/**
 * 与键方向垂直的两个单位向量（用作多键的偏移方向）。
 *
 * 选取规则：**取与键方向夹角最大的那个坐标轴**做 Gram–Schmidt 正交化。
 * 必须是确定性的（不能随机、不能依赖相邻原子），否则每次重建几何多键都会抖/翻转。
 * @param {number[]} a 起点 [x,y,z]
 * @param {number[]} b 终点
 * @returns {[number[], number[]]} [u, v]（互相垂直且都垂直于键方向；退化时给一组标准基）
 */
export function perpBasis(a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (!(L > 1e-9)) return [[1, 0, 0], [0, 1, 0]];
  const u = [d[0] / L, d[1] / L, d[2] / L];
  const AX = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  let r = AX[0], best = Math.abs(u[0]);
  for (let k = 1; k < 3; k++) { const s = Math.abs(u[k]); if (s < best) { best = s; r = AX[k]; } }
  const dot = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
  let p = [r[0] - u[0] * dot, r[1] - u[1] * dot, r[2] - u[2] * dot];
  let pn = Math.hypot(p[0], p[1], p[2]);
  if (!(pn > 1e-9)) { p = [0, u[2], -u[1]]; pn = Math.hypot(p[0], p[1], p[2]); }
  if (!(pn > 1e-9)) { p = [1, 0, 0]; pn = 1; }
  p = [p[0] / pn, p[1] / pn, p[2] / pn];
  // v = u × p（右手系，两个垂直方向都给出来，便于将来排布三角形三键）
  const v = [u[1] * p[2] - u[2] * p[1], u[2] * p[0] - u[0] * p[2], u[0] * p[1] - u[1] * p[0]];
  return [p, v];
}

/**
 * 多键并列方向：落在**键两端的局部平面内**且垂直于键轴。
 *
 * ⚠ 为什么不用 perpBasis()：它只按「与键轴最不平行的坐标轴」取一个垂直方向，确定性但
 *   完全不看分子几何。平面分子（如苯环躺在 xy 平面）的键轴也在 xy 内 → 一律选到 z 轴，
 *   两股双键会沿 z **上下叠**，正面看几乎重合；侧链键又选到 x/y，各键方向东倒西歪。
 *   真实化学画法把并列的两股画在分子平面内 —— 局部平面由两端原子的**其它邻居**决定。
 *
 * 算法（纯函数、确定性、不依赖相机）：
 *   n = 各邻居的 normalize(d × (P_k − 端点)) 之和（符号先对齐，避免平面两侧互相抵消）
 *   p = normalize(n × d)  → 落在 (d, 邻居) 平面内且垂直于 d
 *   无邻居 / 退化（线性分子）时返回 null，调用方退回 perpBasis()。
 *
 * @param {number[]} a 键起点
 * @param {number[]} b 键终点
 * @param {number[][]} neighbors 两端原子的其它邻居坐标（可为空）
 * @returns {number[]|null} 单位偏移方向
 */
export function localPlanePerp(a, b, neighbors) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (!(L > 1e-9) || !neighbors || !neighbors.length) return null;
  const u = [d[0] / L, d[1] / L, d[2] / L];
  let n = null;
  for (const q of neighbors) {
    const r = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
    const v = [u[1] * r[2] - u[2] * r[1], u[2] * r[0] - u[0] * r[2], u[0] * r[1] - u[1] * r[0]];
    const vl = Math.hypot(v[0], v[1], v[2]);
    if (!(vl > 1e-6)) continue;                       // 邻居正好在键轴上 → 无法确定平面
    const w = [v[0] / vl, v[1] / vl, v[2] / vl];
    if (!n) n = w.slice();
    else {
      const s = (n[0] * w[0] + n[1] * w[1] + n[2] * w[2]) >= 0 ? 1 : -1;
      n = [n[0] + s * w[0], n[1] + s * w[1], n[2] + s * w[2]];
    }
  }
  if (!n) return null;
  const nl = Math.hypot(n[0], n[1], n[2]);
  if (!(nl > 1e-6)) return null;
  n = [n[0] / nl, n[1] / nl, n[2] / nl];
  // p = n × d；再正交化一次（浮点误差），并保证单位长度
  let p = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  const dot = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
  p = [p[0] - u[0] * dot, p[1] - u[1] * dot, p[2] - u[2] * dot];
  const pl = Math.hypot(p[0], p[1], p[2]);
  if (!(pl > 1e-6)) return null;
  return [p[0] / pl, p[1] / pl, p[2] / pl];
}

/**
 * 为一组键预算「局部平面并列方向」，只给需要多股的键算（开销 O(键数 × 配位数)）。
 * @param {{Z:number, xyz:number[]}[]} atoms
 * @param {{i:number,j:number,order:number,type:string}[]} bonds
 * @returns {Map<string, number[]>} key = `${i},${j}`，只含能算出有效方向的键
 */
export function buildBondPerps(atoms, bonds) {
  const out = new Map();
  const adj = new Map();
  for (const b of bonds) {
    if (!adj.has(b.i)) adj.set(b.i, []);
    if (!adj.has(b.j)) adj.set(b.j, []);
    adj.get(b.i).push(b.j);
    adj.get(b.j).push(b.i);
  }
  for (const b of bonds) {
    const need = (b.order > 1) || b.type === 'aromatic' || b.type === 'mixed' || b.type === 'dashed';
    if (!need) continue;
    const a = atoms[b.i], z = atoms[b.j];
    if (!a || !z) continue;
    const nb = [];
    for (const k of (adj.get(b.i) || [])) if (k !== b.j && atoms[k]) nb.push(atoms[k].xyz);
    for (const k of (adj.get(b.j) || [])) if (k !== b.i && atoms[k]) nb.push(atoms[k].xyz);
    const p = localPlanePerp(a.xyz, z.xyz, nb);
    if (p) out.set(`${b.i},${b.j}`, p);
  }
  return out;
}

/**
 * 一根键 → 若干「股」（strand）。
 *   键级 1 → 1 股；2 → ±sep/2 两股；3 → −sep/0/+sep 三股（**共线偏移**，与常规化学画法一致）。
 *   solid  全实线；dashed 全虚线；mixed/aromatic 一实一虚（单键时拆成两股：实 + 虚）。
 * @param {number[]} a 起点
 * @param {number[]} b 终点
 * @param {number} order 键级 1/2/3
 * @param {string} type BOND_TYPES
 * @param {number} sep 相邻两股的中心间距（Å）
 * @param {number[]} [perp] 指定的并列方向（由 localPlanePerp 算出）；不传则用 perpBasis 的确定性回退
 * @returns {{off:number[], dash:boolean, rScale:number}[]}
 *   off = 该股相对键轴的世界系偏移；rScale = 该股半径相对单键的系数
 *   （多股时每股变细，否则双键总宽会是单键的 2 倍多、三键 3 倍，视觉上糊成一根粗棒）
 */
/** 芳香键「内圈虚线」相对 sep 的倍数（sep = 棍半径 × 多键间距） */
export const AROM_INSET = 1.15;

/**
 * @param {number[]} [perp] 局部平面内的垂直方向（多键并列方向）
 * @param {number[]} [sides] 仅 aromatic/mixed 用：内圈虚线画在哪一侧（+1 / -1，可两个都给）。
 *   由 `bond_order.js::ringDirs()` 给出「指向环心」的方向、再由调用方与 perp 对比符号得到。
 *   不给时退回 +1（单侧）。
 */
export function bondStrands(a, b, order, type, sep, perp, sides, layout, aromSep) {
  let p = perp;
  if (p) {
    // 指定方向也必须严格垂直于键轴（跨周期截断键会换方向，旧 perp 可能不再垂直）
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const L = Math.hypot(d[0], d[1], d[2]);
    if (L > 1e-9) {
      const u = [d[0] / L, d[1] / L, d[2] / L];
      const dot = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
      const q = [p[0] - u[0] * dot, p[1] - u[1] * dot, p[2] - u[2] * dot];
      const ql = Math.hypot(q[0], q[1], q[2]);
      p = ql > 1e-6 ? [q[0] / ql, q[1] / ql, q[2] / ql] : null;
    } else p = null;
  }
  if (!p) [p] = perpBasis(a, b);
  const n = Math.max(1, Math.min(3, Math.round(order) || 1));
  const s = Math.max(0, sep || 0) || 0;
  // 每股粗细：单股保持原半径；双股 0.78×；三股 0.62×。
  // 常数取自化学绘图的观感（两股加起来 ≈ 单股宽的 1.6 倍，不会糊成一根粗棒）。
  const rMulti = (cnt) => (cnt >= 3 ? 0.62 : (cnt === 2 ? 0.78 : 1));
  const mk = (t, dash, cnt) => ({ off: [p[0] * t, p[1] * t, p[2] * t], dash, rScale: rMulti(cnt) });
  // 双键两种画法：
  //   · 'axis-side'（棍式/线式）：第一股留在键轴（单键位置，被原子球覆盖），
  //     第二股偏 `s * AROM_INSET`（同芳香键内圈）。只有偏移股需要端帽。
  //   · 'symmetric'（球棍式，默认）：两股对称偏 ±s/2。球棍式的原子球很大（元素半径×scale），
  //     两股都埋在球里，不需要任何端帽，也不必为了封口改变经典画法。
  const DBL_OFF = s * AROM_INSET;
  // axis-side 的双键两股：
  //   · 第一股在键轴上（就是单键该在的位置）→ **与单键同粗**（rScale=1），
  //     它的封口球就是原子位置那颗，球与股严格相切；
  //   · 第二股平移到旁边 → 收细到 0.78×，它的端帽也是 0.78×，同样与股相切。
  //   两股粗细不同、两颗球大小也不同，但各自贴合（此前两股都缩细，导致第一股"球比股粗"）。
  const mkFull = (t, dash) => ({ off: [p[0] * t, p[1] * t, p[2] * t], dash, rScale: 1 });
  const dblStrands = (dash) => (layout === 'axis-side')
    ? [mkFull(0, dash), mk(DBL_OFF, dash, 2)]
    : [mk(-s / 2, dash, 2), mk(s / 2, dash, 2)];
  if (type === 'mixed' || type === 'aromatic') {
    if (n === 1) {
      // 芳香键（与「强制一实一虚」共用）：**实线留在键轴上**、虚线朝**环内侧**偏移。
      // 以前是两股对称偏 ±s/2，而偏移方向只由 perp 的正负决定、与环的内外无关 ——
      // 结果同一张图里有的虚线在环内、有的跑到环外（用户实测 bond_naphthalene 就是如此）。
      // 现在实线构成环的清晰轮廓，虚线是内圈弧（ChemDraw 的芳香环画法）；
      // 稠环共用边两侧都属于环内 → sides 会给出两个符号，两侧各画一条内圈虚线。
      // 芳香键虚线偏移必须独立于双键/三键的 s：balanced 下 s = 0.50R 很小，
      // 若用它算偏移，虚线会整根埋在实线里。第 9 参 aromSep 由调用侧传
      // bondRadius × bondSep；缺省时保持旧行为（s * AROM_INSET）。
      const d = (aromSep !== undefined ? aromSep : s) * AROM_INSET;
      const signs = (sides && sides.length) ? sides : [1];
      // 内圈虚线比双键那两股更细、虚线段更长（step 0.40 vs 默认 0.30），
      // 否则短段 + 细半径会像一串珠子，而不是一条「内圈弧」。
      // trim：两端各收 16%（沿键轴），虚线就不会顶到原子、相邻两根也不会在顶点交叉，
      // 一圈虚线正好围成一个**内接的小多边形**（六元环时就是一个内六边形）。
      const dashOpts = { step: 0.42, duty: 0.50, trim: 0.16 };
      const out = [mk(0, false, 1)];
      for (const sg of signs) {
        out.push({ off: [p[0] * sg * d, p[1] * sg * d, p[2] * sg * d], dash: true, rScale: 0.55, dashOpts });
      }
      return out;
    }
    // 芳香 Kekulé 双键：symmetric（球棍式）两股对称一实一虚；其余（含 balanced 棍式、
    // axis-side 线式）实线留在键轴、虚线朝环内侧偏移。
    // balanced 下 s = 0.50R 已比旧 sep 小，虚线偏移用固定系数保证与实线分得开。
    return (layout === 'symmetric')
      ? [mk(-s / 2, false, 2), mk(s / 2, true, 2)]
      : [mkFull(0, false), { off: [p[0]*DBL_OFF, p[1]*DBL_OFF, p[2]*DBL_OFF], dash: true, rScale: 0.55, dashOpts: { step: 0.42, duty: 0.50, trim: 0.16 } }];
  }
  // 三键：中间那股在键轴上（单键位置）→ 与单键同粗；两侧平移出去的收细。
  // 与双键同一套规则（否则中间股 0.62× 而原子位球是单键粗细，又会出现"球套细棍"）。
  const tripleStrands = (dash) => [mk(-s, dash, 3), mkFull(0, dash), mk(s, dash, 3)];
  if (type === 'dashed') {
    if (n === 2) return dblStrands(true);
    if (n === 3) return tripleStrands(true);
    return [mk(0, true, 1)];
  }
  // 'balanced'（仅棍式 stick 使用）：对称等粗多股，股端球帽没入原子处的单键球帽。
  // 参数由调用侧按 s = 0.50R(双键) / 0.70R(三键) 传入；股半径 r = 0.40R / 0.25R。
  // 三键取平面 -s,0,+s（不用 120° 三角分布）。
  if (layout === 'balanced' && n >= 2) {
    const rr = n === 3 ? 0.25 : 0.40;
    const mkB = (t) => ({ off: [p[0] * t, p[1] * t, p[2] * t], dash: false, rScale: rr });
    return n === 3 ? [mkB(-s), mkB(0), mkB(s)] : [mkB(-s), mkB(s)];
  }
  if (n === 2) return dblStrands(false);
  if (n === 3) return tripleStrands(false);
  return [mk(0, false, 1)];
}

/**
 * 虚线：把「已偏移的那条线」切成若干短段。
 * 段数按**键长/周期**算（不写死段数），这样长短不同的键虚线疏密看起来一致；
 * 上限 max 防止超长键（周期镜像）生成海量网格。
 * @param {number[]} a 起点（未偏移）
 * @param {number[]} b 终点（未偏移）
 * @param {number[]} off 该股的偏移
 * @param {{step?:number, duty?:number, max?:number}} [opts] step=实+空的周期(Å)，duty=实线占比
 * @returns {[number[], number[]][]} 若干 [段起点, 段终点]（世界坐标，已含偏移）
 */
export function dashSpans(a, b, off, opts) {
  const step = (opts && opts.step) || 0.30;
  const duty = Math.max(0.1, Math.min(0.9, (opts && opts.duty) || 0.55));
  const maxN = (opts && opts.max) || 24;
  const P = [a[0] + off[0], a[1] + off[1], a[2] + off[2]];
  const Q = [b[0] + off[0], b[1] + off[1], b[2] + off[2]];
  const d = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (!(L > 1e-9)) return [];
  const n = Math.max(2, Math.min(maxN, Math.round(L / step)));
  const out = [];
  const at = (t) => [P[0] + d[0] * t, P[1] + d[1] * t, P[2] + d[2] * t];
  for (let k = 0; k < n; k++) out.push([at(k / n), at((k + duty) / n)]);
  return out;
}

/**
 * 一根键的一个股 → 若干「半段」（用于按两端元素分别着色：球棍/棍式里每根键画成两截）。
 * @param {number[]} a 起点（未偏移）
 * @param {number[]} b 终点（未偏移）
 * @param {number[]} off 该股偏移
 * @param {boolean} dash 是否画成虚线
 * @param {object} [opts] 传给 dashSpans
 * @returns {{a:number[], b:number[], end:0|1}[]} end=0 属于 i 端原子，1 属于 j 端原子
 */
export function bondSegments(a, b, off, dash, opts) {
  // trim：两端各收一个比例（沿键轴），用于芳香内圈虚线 —— 让它不顶到原子、
  // 相邻两根不在顶点交叉，整圈围成一个内接多边形。
  const trim = Math.max(0, Math.min(0.45, (opts && opts.trim) || 0));
  if (trim > 0) {
    const t = trim, a0 = a, b0 = b;
    a = [a0[0] + (b0[0] - a0[0]) * t, a0[1] + (b0[1] - a0[1]) * t, a0[2] + (b0[2] - a0[2]) * t];
    b = [b0[0] + (a0[0] - b0[0]) * t, b0[1] + (a0[1] - b0[1]) * t, b0[2] + (a0[2] - b0[2]) * t];
  }
  const P = [a[0] + off[0], a[1] + off[1], a[2] + off[2]];
  const Q = [b[0] + off[0], b[1] + off[1], b[2] + off[2]];
  const d = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]];
  const LL = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (!(LL > 1e-18)) return [];
  const spans = dash ? dashSpans(a, b, off, opts) : [[P, Q]];
  const param = (p) => ((p[0] - P[0]) * d[0] + (p[1] - P[1]) * d[1] + (p[2] - P[2]) * d[2]) / LL;
  const at = (t) => [P[0] + d[0] * t, P[1] + d[1] * t, P[2] + d[2] * t];
  const out = [];
  for (const [s, e] of spans) {
    const ts = Math.max(0, Math.min(1, param(s)));
    const te = Math.max(0, Math.min(1, param(e)));
    if (te <= 0.5) out.push({ a: s, b: e, end: 0 });
    else if (ts >= 0.5) out.push({ a: s, b: e, end: 1 });
    else { const m = at(0.5); out.push({ a: s, b: m, end: 0 }); out.push({ a: m, b: e, end: 1 }); }
  }
  return out;
}

/**
 * 取「当前这套原子要画的键」（含键级 / 键型）。
 *
 * 优先用**文件自带的显式键**（MOL2 / MDL / SDF / PDB CONECT / CIF）；
 * 距离判据只在两种情况下参与：①文件没给键；②原子被周期镜像复制过（nimg>1）——
 * 此时显式键按每个镜像整体平移复制一份，距离判据补上**跨边界**的键。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms 已展开的原子（含周期镜像）
 * @param {object} [opts]
 *   opts.explicit {bonds:{i,j,order,type}[], nat:number} 文件的显式键，nat = **单元**原子数
 *   opts.detect   true 时无论如何都跑一遍距离判据（补键）
 * @returns {{i:number, j:number, order:number, type:string}[]}（已按 i,j 排序，无重复）
 */
export function bondsFor(atoms, opts) {
  const o = opts || {};
  const ex = o.explicit;
  const nat = (ex && ex.nat) || atoms.length;
  const nimg = Math.max(1, Math.round(atoms.length / Math.max(1, nat)));
  const map = new Map();
  const put = (i, j, order, type) => {
    if (i === j || i < 0 || j < 0 || i >= atoms.length || j >= atoms.length) return;
    const a = Math.min(i, j), b = Math.max(i, j);
    const k = `${a},${b}`;
    if (map.has(k)) return;                       // 显式键优先，不被距离判据覆盖
    map.set(k, { i: a, j: b, order: Math.max(1, Math.min(3, Math.round(order || 1))), type: type || 'solid' });
  };
  const hasEx = !!(ex && ex.bonds && ex.bonds.length);
  if (hasEx) {
    for (let n = 0; n < nimg; n++) {
      for (const bd of ex.bonds) put(bd.i + n * nat, bd.j + n * nat, bd.order, bd.type);
    }
  }
  if (!hasEx || nimg > 1 || o.detect === true) {
    for (const [i, j] of detectBonds(atoms, o)) put(i, j, 1, 'solid');
  }
  return [...map.values()].sort((x, y) => (x.i - y.i) || (x.j - y.j));
}

/**
 * 周期镜像下的成键检测（ghost-shell）。
 *
 * 旧做法：先把单元原子复制成全部镜像，再在**所有镜像原子**上跑 detectBonds——
 * 3×3×3 时等价于把同一套键算 27 遍。这里改为：
 *   1) 只在「单元原子 + 可能跨界的少量 ghost 原子」上跑一次距离判据；
 *   2) 得到 (单元原子 i, 单元原子 j, 相对平移 s) 的键；
 *   3) 按显示镜像列表把这条键映射到 (image+t, i) — (image+t+s, j)，两端都在显示范围内才保留。
 * 显式键仍按每个镜像复制一次，且优先于距离键（与 bondsFor 一致）。
 *
 * @param {{Z:number, xyz:number[]}[]} unit 单元原子（已按 atomWrap 折叠）
 * @param {{Z:number, xyz:number[]}[]} atoms 已展开的显示原子（用于索引映射/非法时回退）
 * @param {object} opts { C, origin, images, explicit, scale, min, ionic }
 * @returns {{i:number,j:number,order:number,type:string}[]}
 */
/** ghost 候选计划：返回归一化原子、晶面间距、层数、边界标记与候选数 */
function cellGhostPlan(unit, C, origin, opts, maxDisp) {
  const o = opts || {};
  const inv = inv3(axisMatrix(C));
  if (!inv || !unit || !unit.length) return null;
  const scale = (o.scale !== undefined) ? o.scale : state.bondScale;
  let maxRc = 0;
  for (const a of unit) maxRc = Math.max(maxRc, rcovOfZ(a.Z));
  const cutoff = Math.max(2 * scale * maxRc, H_H_BOND_MAX);
  const cr = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const dot = (a, b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const len = a => Math.sqrt(dot(a, a));
  const vol = Math.abs(dot(C[0], cr(C[1], C[2])));
  const h = [vol / len(cr(C[1], C[2])), vol / len(cr(C[2], C[0])), vol / len(cr(C[0], C[1]))];
  const rng = h.map((d, k) => {
    if (!isFinite(d) || d <= 0) return 1;
    return Math.min(Math.ceil(cutoff / d) + 1, Math.max(1, maxDisp ? maxDisp[k] : 1) + 1);
  });
  const norm = unit.map(a => {
    const dx = a.xyz[0]-origin[0], dy = a.xyz[1]-origin[1], dz = a.xyz[2]-origin[2];
    const raw = [
      inv[0][0]*dx + inv[0][1]*dy + inv[0][2]*dz,
      inv[1][0]*dx + inv[1][1]*dy + inv[1][2]*dz,
      inv[2][0]*dx + inv[2][1]*dy + inv[2][2]*dz,
    ];
    const k = raw.map(x => Math.floor(x));
    const f = raw.map((x, i) => x - k[i]);
    const p = [origin[0] + C[0][0]*f[0] + C[1][0]*f[1] + C[2][0]*f[2],
               origin[1] + C[0][1]*f[0] + C[1][1]*f[1] + C[2][1]*f[2],
               origin[2] + C[0][2]*f[0] + C[1][2]*f[1] + C[2][2]*f[2]];
    return { atom: { Z:a.Z, xyz:p }, f, k };
  });
  const near = norm.map(a => a.f.map((x, k) => Math.min(x, 1-x) * h[k] <= cutoff));
  let count = 0;
  near.forEach(flags => {
    count++;                                  // 中央原子
    if (!flags.some(Boolean)) return;
    for (let n0=-rng[0]; n0<=rng[0]; n0++)
      for (let n1=-rng[1]; n1<=rng[1]; n1++)
        for (let n2=-rng[2]; n2<=rng[2]; n2++) {
          const t = [n0, n1, n2];
          if (t.some(Boolean) && t.every((v, k) => v === 0 || flags[k])) count++;
        }
  });
  return { cutoff, h, rng, norm, near, count };
}

function detectUnitBonds(unit, C, origin, opts, maxDisp) {
  const o = opts || {};
  const plan = cellGhostPlan(unit, C, origin, o, maxDisp);
  if (!plan) return [];
  const { cutoff, h, rng, norm, near } = plan;
  const ghost = [], meta = [];
  norm.forEach((a, u) => {
    ghost.push(a.atom); meta.push({ u, s: [0, 0, 0] });
    if (!near[u].some(Boolean)) return;
    for (let n0=-rng[0]; n0<=rng[0]; n0++)
      for (let n1=-rng[1]; n1<=rng[1]; n1++)
        for (let n2=-rng[2]; n2<=rng[2]; n2++) {
          const t = [n0, n1, n2];
          if (!t.some(Boolean)) continue;
          if (t.some((v, k) => v !== 0 && !near[u][k])) continue;
          const sh = periodicShiftLocal(C, n0, n1, n2);
          ghost.push({ Z:a.atom.Z,
            xyz:[a.atom.xyz[0]+sh[0], a.atom.xyz[1]+sh[1], a.atom.xyz[2]+sh[2]] });
          meta.push({ u, s: t });
        }
  });
  const raw = detectBonds(ghost, o);
  const unitBonds = [], seen = new Set();
  const sign = s => { for (const v of s) if (v) return v > 0 ? 1 : -1; return 0; };
  const add = (i, j, relNorm) => {
    // 归一化后 j 的镜像相对 i 的平移 relNorm，换回原始坐标还要补 k_i - k_j。
    const rel = [0,1,2].map(a => relNorm[a] + norm[i].k[a] - norm[j].k[a]);
    const k = `${i},${j},${rel.join(',')}`;
    if (seen.has(k)) return;
    seen.add(k); unitBonds.push({ i, j, s:rel });
  };
  for (const [a, b] of raw) {
    const ma = meta[a], mb = meta[b];
    // 以原子下标 i<j 固定方向；若顺序相反，平移量也取反。
    // ⚠ 不能只保留“正向平移”：跨 -x/-y/-z 的键会被整批丢掉（kpath_cif 实测 25/29 不一致）。
    const rel = [mb.s[0]-ma.s[0], mb.s[1]-ma.s[1], mb.s[2]-ma.s[2]];
    if (ma.u < mb.u) add(ma.u, mb.u, rel);
    else if (ma.u > mb.u) add(mb.u, ma.u, [-rel[0], -rel[1], -rel[2]]);
    else if (rel.some(Boolean)) {
      const sg = sign(rel);
      const r = sg < 0 ? [-rel[0], -rel[1], -rel[2]] : rel;
      add(ma.u, mb.u, r);              // 原子与自身周期镜像的键：只保留一个方向
    }
  }
  return unitBonds;
}

function periodicShiftLocal(C, n0, n1, n2) {
  return [n0*C[0][0]+n1*C[1][0]+n2*C[2][0],
          n0*C[0][1]+n1*C[1][1]+n2*C[2][1],
          n0*C[0][2]+n1*C[1][2]+n2*C[2][2]];
}

/** 单元原子是否都落在 [0,1) 分数坐标内（未折叠的超晶胞不做单胞跨键截断） */
export function isUnitFolded(unit, C, origin) {
  if (!C || !unit || !unit.length) return false;
  const inv = inv3(axisMatrix(C));
  if (!inv) return false;
  const o = origin || [0,0,0], eps = 1e-6;
  for (const a of unit) {
    const dx = a.xyz[0]-o[0], dy = a.xyz[1]-o[1], dz = a.xyz[2]-o[2];
    const f = [
      inv[0][0]*dx + inv[0][1]*dy + inv[0][2]*dz,
      inv[1][0]*dx + inv[1][1]*dy + inv[1][2]*dz,
      inv[2][0]*dx + inv[2][1]*dy + inv[2][2]*dz,
    ];
    if (f.some(x => x < -eps || x > 1 + eps)) return false;
  }
  return true;
}

/** 单胞显示（无周期镜像）时的最小镜像跨胞键：返回 {i,j,s}（s 非 0） */
export function crossCellBonds(unit, C, origin, opts) {
  if (!C || !unit || !unit.length) return [];
  const o = origin || [0,0,0];
  const plan = cellGhostPlan(unit, C, o, opts, [3,3,3]);
  // 用「实际展开原子数」比较两条路径；回退路径已按 plan.rng 展开，不再是固定 27 镜像。
  if (plan) {
    const directCount = unit.length * plan.rng.reduce((m, r) => m * (2 * r + 1), 1);
    if (directCount < plan.count) return directCrossBonds(unit, C, o, opts, plan.rng);
  }
  return detectUnitBonds(unit, C, o, opts, [3,3,3])
    .filter(b => b.s.some(Boolean));
}

/** 直接展开 plan.rng 范围内的镜像取跨胞键（ghost 候选更多时的快速回退） */
function directCrossBonds(unit, C, origin, opts, rng) {
  const r = (rng || [1,1,1]).map(x => Math.max(0, x));
  const meta = [], atoms = [];
  for (let n0=-r[0]; n0<=r[0]; n0++)
    for (let n1=-r[1]; n1<=r[1]; n1++)
      for (let n2=-r[2]; n2<=r[2]; n2++) {
        const s = [n0, n1, n2], sh = periodicShiftLocal(C, n0, n1, n2);
        unit.forEach((a, u) => {
          meta.push({ u, s });
          atoms.push({ Z:a.Z, xyz:[a.xyz[0]+sh[0], a.xyz[1]+sh[1], a.xyz[2]+sh[2]] });
        });
      }
  const raw = detectBonds(atoms, opts || {});
  const out = [], seen = new Set();
  const sign = s => { for (const v of s) if (v) return v > 0 ? 1 : -1; return 0; };
  const add = (i, j, rel) => {
    const k = `${i},${j},${rel.join(',')}`;
    if (seen.has(k)) return;
    seen.add(k); out.push({ i, j, s:rel });
  };
  for (const [a, b] of raw) {
    const ma = meta[a], mb = meta[b];
    const rel = [mb.s[0]-ma.s[0], mb.s[1]-ma.s[1], mb.s[2]-ma.s[2]];
    if (ma.u < mb.u) add(ma.u, mb.u, rel);
    else if (ma.u > mb.u) add(mb.u, ma.u, [-rel[0], -rel[1], -rel[2]]);
    else if (rel.some(Boolean)) {
      const sg = sign(rel);
      add(ma.u, mb.u, sg < 0 ? [-rel[0], -rel[1], -rel[2]] : rel);
    }
  }
  return out.filter(b => b.s.some(Boolean));
}

/**
 * 周期镜像下的成键检测（ghost-shell）。
 * 旧做法：先把单元原子复制成全部镜像，再在所有镜像原子上跑 detectBonds；
 * 这里只检测一次单元键 + 相对平移，再按显示镜像列表映射。
 */
export function periodicBonds(unit, atoms, opts) {
  const o = opts || {};
  const C = o.C, images = o.images;
  const nat = unit.length;
  if (!C || !images || images.length < 1 || nat < 1) return bondsFor(atoms, o);
  if (!inv3(axisMatrix(C))) return bondsFor(atoms, o);
  const unitBonds = detectUnitBonds(unit, C, o.origin || [0,0,0], o,
    [0,1,2].map(k => Math.max(...images.map(im => Math.abs(im[k])))));
  return mapUnitBonds(unitBonds, images, nat, o);
}

/** 把 (单元键 + 相对平移) 展开到显示镜像上；显式键优先（独立实现，供 ghost 路径复用） */
function mapUnitBonds(unitBonds, images, nat, opts) {
  const o = opts || {};
  const map = new Map();
  const put = (i, j, order, type) => {
    if (i === j || i < 0 || j < 0 || i >= nat * images.length || j >= nat * images.length) return;
    const a = Math.min(i, j), b = Math.max(i, j), k = `${a},${b}`;
    if (!map.has(k)) map.set(k, { i:a, j:b, order:Math.max(1, Math.min(3, Math.round(order||1))), type:type||'solid' });
  };
  const idx = new Map(images.map((im, k) => [im.join(','), k]));
  const ex = o.explicit;
  if (ex && ex.bonds && ex.bonds.length) {
    images.forEach((im, k) => { for (const bd of ex.bonds) put(k*nat+bd.i, k*nat+bd.j, bd.order, bd.type); });
  }
  for (const ub of unitBonds) {
    const sKey = [ub.s[0], ub.s[1], ub.s[2]].join(',');
    images.forEach((im, k) => {
      const t = idx.get([im[0]+ub.s[0], im[1]+ub.s[1], im[2]+ub.s[2]].join(','));
      if (t === undefined) return;
      put(k*nat+ub.i, t*nat+ub.j, 1, 'solid');
    });
  }
  return [...map.values()].sort((a, b) => (a.i-b.i) || (a.j-b.j));
}

/** 某个原子在给定原子列表里的邻居数（保留给未来的「编辑分子 / 配位数统计」） */
export function coordinationNumber(atoms, idx, opts) {
  const o = opts || { scale: state.bondScale, min: state.bondMin };
  const a = atoms[idx];
  if (!a) return 0;
  let n = 0;
  for (let j = 0; j < atoms.length; j++) {
    if (j === idx) continue;
    const b = atoms[j];
    const dx = a.xyz[0] - b.xyz[0], dy = a.xyz[1] - b.xyz[1], dz = a.xyz[2] - b.xyz[2];
    if (shouldBond(a.Z, b.Z, Math.sqrt(dx * dx + dy * dy + dz * dz), o)) n++;
  }
  return n;
}
