// wrap.js -- 周期性体系的「折叠进盒子」三种模式（纯函数，不碰 three.js / DOM / store）
//
// 背景：MS 的 .xsd/.xtd 常用**未折叠的分数坐标**保存体系（System_27.xtd 的 x 分量到 −2.85…2.91），
//   即分子被摆在不同的周期副本位置。直接按原值画出来是一大片散开的超晶格，
//   而 Materials Studio 出图时会把它们搬回一个晶胞里。本模块提供三种显示口径。
//
// 三种模式（per-pane，只改**显示用坐标**，绝不改 cube.atoms / frames 里的原始数据 → 可随时无损恢复）：
//   off       不折叠：完全按文件原始坐标（MS 的 PeriodicDisplayType="Original"）
//   atom      逐原子折叠：每个原子的分数坐标取 f − floor(f) → 全部落进 [0,1)³，
//             但跨边界的分子会被拆成两半（键被拉长穿过整个盒子）
//   molecule  按分子折叠：用显式/检测出的键做并查集分组，以**分子为单位整体平移**
//             （由质心决定要减几个整晶胞），不逐原子取模 → 成键分子保持完整，
//             跨边界分子会有一部分探出盒外（这正是 MS 直出图的效果）；
//             另外，若文件把跨边界分子写成了「一端 0.99、一端 0.01」这种已取模的坐标，
//             该键两端分数差接近 ±1 → 判定为「边缘直接键连的分子」，**保持原样不折叠**，
//             避免把键强行拉成穿盒长棍。
//
// 坐标换算：world = origin + M·f（M 的列 = C0,C1,C2）；f = M⁻¹·(world − origin)。
//   ⚠ 不能拿 |C_i| 去除 —— 三斜 / 六方晶胞会算错（geom/cell.js 文件头有同一条铁律）。

import { axisMatrix, inv3 } from './linalg.js';

/** GUI 下拉用（键=中文标签，值=模式代码） */
export const WRAP_MODES = {
  '不折叠（文件原值）': 'off',
  '全部折叠进盒子（逐原子）': 'atom',
  '折叠但保持成键分子完整': 'molecule',
};
export const WRAP_MODE_NAMES = Object.fromEntries(
  Object.entries(WRAP_MODES).map(([k, v]) => [v, k]),
);

/** 并查集：把「有键相连」的原子合成一个分子；孤立原子自成一组 */
export function connectedGroups(nat, bonds) {
  const parent = new Int32Array(nat);
  for (let i = 0; i < nat; i++) parent[i] = i;
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== x) { const p = parent[x]; parent[x] = r; x = p; }
    return r;
  };
  for (const b of bonds || []) {
    const i = b.i, j = b.j;
    if (!(i >= 0 && j >= 0 && i < nat && j < nat) || i === j) continue;
    const ri = find(i), rj = find(j);
    if (ri !== rj) parent[rj] = ri;
  }
  const byRoot = new Map();
  for (let i = 0; i < nat; i++) {
    const r = find(i);
    if (!byRoot.has(r)) byRoot.set(r, []);
    byRoot.get(r).push(i);
  }
  return [...byRoot.values()];
}

/**
 * 折叠一套原子（显示用），返回新数组；原始 atoms 完全不动。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms 单元内原子（Å，笛卡尔）
 * @param {number[][]} C 三条完整晶胞向量（Å）
 * @param {number[]} [origin] 晶胞原点（Å）
 * @param {'off'|'atom'|'molecule'} mode
 * @param {{bonds?:{i:number,j:number}[], crossTol?:number}} [opts]
 *   bonds 用于并查集分组（mode='molecule' 时；不传则每个原子自成一组）
 * @returns {{
 *   atoms:object[], stats:{mode:string, movedAtoms:number, groups:number,
 *     keptGroups:number, keptAtoms:number, crossBonds:number, wrapped:boolean}
 * }|null} 晶胞退化 / mode=off 时返回原数组（stats.wrapped=false），晶胞非法返回 null
 */
export function wrapAtoms(atoms, C, origin, mode = 'off', opts = {}) {
  const n = atoms && atoms.length || 0;
  const stats = { mode, movedAtoms: 0, groups: 0, keptGroups: 0, keptAtoms: 0, crossBonds: 0, wrapped: false };
  if (mode === 'off' || !n) return { atoms, stats };
  const M = axisMatrix(C), I = inv3(M);
  if (!I) return null;
  const o = origin || [0, 0, 0];
  const toFrac = (p) => {
    const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    return [0, 1, 2].map(k => I[k][0] * d[0] + I[k][1] * d[1] + I[k][2] * d[2]);
  };
  const toCart = (f) => [
    o[0] + M[0][0] * f[0] + M[0][1] * f[1] + M[0][2] * f[2],
    o[1] + M[1][0] * f[0] + M[1][1] * f[1] + M[1][2] * f[2],
    o[2] + M[2][0] * f[0] + M[2][1] * f[1] + M[2][2] * f[2],
  ];
  const frac = atoms.map(a => toFrac(a.xyz));
  const outF = frac.map(f => f.slice());
  const crossTol = (opts.crossTol !== undefined) ? opts.crossTol : 0.5;

  if (mode === 'atom') {
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) outF[i][k] = frac[i][k] - Math.floor(frac[i][k]);
    }
    stats.groups = n;
  } else {
    // ---- molecule：分组 → 判跨边界键 → 整组平移（不逐原子取模）----
    const bonds = opts.bonds || [];
    const groups = connectedGroups(n, bonds);
    stats.groups = groups.length;
    // 原子下标 → 组号（用一次并查集的结果反查，不再跑第二遍）
    const groupOf = new Int32Array(n);
    groups.forEach((g, gi) => { for (const i of g) groupOf[i] = gi; });
    // 找「一端 0.99、一端 0.01」这种文件已取模的跨边界键（分数差接近 ±1）
    const crossGroup = new Set();
    for (const b of bonds) {
      if (!(b.i >= 0 && b.j >= 0 && b.i < n && b.j < n)) continue;
      const fi = frac[b.i], fj = frac[b.j];
      if (Math.abs(fi[0] - fj[0]) > crossTol || Math.abs(fi[1] - fj[1]) > crossTol ||
          Math.abs(fi[2] - fj[2]) > crossTol) {
        crossGroup.add(groupOf[b.i]);
        stats.crossBonds++;
      }
    }
    for (const g of groups) {
      if (crossGroup.has(groupOf[g[0]])) {
        // 边缘直接键连、且文件已按周期取模的分子：保持原样，不折叠（不让键被拉成穿盒长棍）
        stats.keptGroups++; stats.keptAtoms += g.length;
        continue;
      }
      const cen = [0, 0, 0];
      for (const i of g) for (let k = 0; k < 3; k++) cen[k] += frac[i][k];
      for (let k = 0; k < 3; k++) cen[k] /= g.length;
      const shift = cen.map(c => -Math.floor(c));      // 整组平移整数个晶胞
      for (const i of g) for (let k = 0; k < 3; k++) outF[i][k] = frac[i][k] + shift[k];
    }
  }

  // ---- 生成显示用 atoms（新对象、新 xyz；原数组及其对象完全不动）----
  let moved = 0;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let changed = false;
    for (let k = 0; k < 3; k++) if (Math.abs(outF[i][k] - frac[i][k]) > 1e-9) { changed = true; break; }
    if (changed) moved++;
    out[i] = { ...atoms[i], xyz: changed ? toCart(outF[i]) : atoms[i].xyz };
  }
  stats.movedAtoms = moved;
  stats.wrapped = true;
  return { atoms: out, stats };
}

/** 状态栏 / 界面用的一句话摘要 */
export function wrapSummary(stats) {
  if (!stats || !stats.wrapped) return '未折叠（文件原值）';
  if (stats.mode === 'atom') return `逐原子折叠：移动 ${stats.movedAtoms} 个原子`;
  return `按分子折叠：${stats.groups} 个分子 / 移动 ${stats.movedAtoms} 个原子`
    + (stats.keptGroups ? `，保留 ${stats.keptGroups} 个跨边界成键分子（${stats.keptAtoms} 原子）不折叠` : '');
}
