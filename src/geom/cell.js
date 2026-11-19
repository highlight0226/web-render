// cell.js -- 晶胞 / 周期性几何（纯函数，不碰 three.js 对象）
//
// 全项目最重要的一条约定：
//   **cube.axes[i] 是「相邻格点之间的步长」（如 0.1146 Å），不是晶胞向量。**
//   完整晶胞向量 C_i = dims[i] × axes[i]（与 VMD 读 cube/PBC 时的 cell 定义一致）。
//   历史上直接拿 axes 当平移向量用过 → 所有镜像与本体重合，看起来"没有周期性镜像"，
//   而且成键检测会在重合副本之间造出几百条伪键。
//
// 分数坐标必须解 M·t = p − origin（M 的列是 axes），不能拿 |C| 去除 ——
// 三斜/六方晶胞（如 120° 的 b 轴 (-0.153, 0.265, 0)）会算出 fracMin=−0.5 这种假结果。

import { axisMatrix } from './linalg.js';

/** 完整晶胞向量 C_i = dims[i] × axes[i]（Å） */
export function cellVectors(cube) {
  return cube.axes.map((a, i) => [a[0] * cube.dims[i], a[1] * cube.dims[i], a[2] * cube.dims[i]]);
}

/**
 * 完整晶胞向量 C_i → cube 的 axes（**格点步长**）：axes[i] = C_i / dims[i]。
 * 与 cellVectors() 严格互逆；dims=[1,1,1]（纯分子文件）时 axes 就是晶胞向量本身。
 */
export function axesFromCell(C, dims) {
  return C.map((v, i) => {
    const d = (dims && dims[i]) || 1;
    return [v[0] / d, v[1] / d, v[2] / d];
  });
}

const _len = (v) => Math.hypot(v[0], v[1], v[2]);
const _dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

/** 晶胞体积 |C0 · (C1 × C2)|（Å³）；退化（共面/零向量）时趋近 0 */
export function cellVolume(C) {
  if (!C || C.length !== 3) return 0;
  const [A, B, D] = C;
  const cx = B[1] * D[2] - B[2] * D[1];
  const cy = B[2] * D[0] - B[0] * D[2];
  const cz = B[0] * D[1] - B[1] * D[0];
  return Math.abs(A[0] * cx + A[1] * cy + A[2] * cz);
}

/**
 * 三条完整晶胞向量 → 晶胞参数 (a,b,c,α,β,γ)（角度单位：度）。
 * 约定：α = ∠(C1,C2)，β = ∠(C0,C2)，γ = ∠(C0,C1)（标准晶体学）。
 * @returns {{a:number,b:number,c:number,alpha:number,beta:number,gamma:number}|null} 退化时 null
 */
export function paramsFromVectors(C) {
  if (!C || C.length !== 3) return null;
  const [A, B, D] = C;
  const a = _len(A), b = _len(B), c = _len(D);
  if (!(a > 1e-9 && b > 1e-9 && c > 1e-9)) return null;
  const ang = (u, v) => {
    const x = _dot(u, v) / (_len(u) * _len(v));
    return Math.acos(Math.max(-1, Math.min(1, x))) * 180 / Math.PI;
  };
  return { a, b, c, alpha: ang(B, D), beta: ang(A, D), gamma: ang(A, B) };
}

/**
 * 晶胞参数 (a,b,c,α,β,γ) → 三条晶胞向量（Å）。**标准晶体学约定**：
 *   a 沿 +x；b 落在 xy 平面（与 a 夹角 γ）；c 由 α/β 的余弦关系解出（取 z>0 那一支）。
 * @returns {number[][]|null} [C0,C1,C2]；参数退化（边长非正、sinγ=0、或 α/β 不满足三角不等式）时 null
 */
export function vectorsFromParams(a, b, c, alpha, beta, gamma) {
  if (!(a > 0 && b > 0 && c > 0)) return null;
  const al = alpha * Math.PI / 180, be = beta * Math.PI / 180, ga = gamma * Math.PI / 180;
  const sg = Math.sin(ga), cg = Math.cos(ga), cb = Math.cos(be), ca = Math.cos(al);
  if (Math.abs(sg) < 1e-9) return null;
  const cx = c * cb;
  const cy = c * (ca - cb * cg) / sg;
  const cz2 = c * c - cx * cx - cy * cy;
  if (!(cz2 > 0)) return null;
  return [[a, 0, 0], [b * cg, b * sg, 0], [cx, cy, Math.sqrt(cz2)]];
}

/** 3×3 矩阵乘（行×列） */
function mul3(A, B) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
    out[r][c] = A[r][0] * B[0][c] + A[r][1] * B[1][c] + A[r][2] * B[2][c];
  return out;
}

/** M（列 = 三条向量）→ 向量数组 */
function colsOf(M) {
  return [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
}

/**
 * 当前晶胞的「纯朝向」正交基 E（返回行×列矩阵，列 = e0/e1/e2，与 axisMatrix 同形式）。
 *
 * 由三条格矢的方向做 Gram-Schmidt：e0 ∥ C0，e1 是 C1 去掉 e0 分量后的方向，
 * e2 = e0 × e1（右手系）。结果**只含旋转**（det E = +1），不含剪切 / 伸缩。
 *
 * 为什么显式做这一步（v1.12.0）：老版 vectorsFromParamsKeep 是用矩阵反解
 *   Q = A_cur · A_can⁻¹（A_can 是同参数下「规范取向」的上三角矩阵）来保持朝向的。
 * 数学上 Q 与本函数算出的 E 是同一个 QR 分解的 Q，但它是**乘积里漂出来的浮点矩阵**：
 * 不严格正交，用户反复拖动参数时误差会累积，格矢会慢慢歪 / 转（「集体旋转」的观感）；
 * 而且 inv3(A_can) 遇到近奇异晶胞会直接放弃、退回规范取向，造成突跳。
 * 现在每次都从当前格矢重新 Gram-Schmidt 并归一化 → 严格 det E = +1、无累积漂移、
 * 不需要求逆。参数编辑只改形状，朝向始终不动。
 *
 * 要注意：这解决的是「朝向漂移」，不是「形状改变时格矢方向本来就该变」——
 * 改 γ 时 C1 必然转动，那是几何本身。晶系提示与内部吸附工具见 geom/crystal.js。
 * @param {number[][]|null} C 三条完整晶胞向量
 * @returns {number[][]} 3×3 正交矩阵；C 退化时返回单位阵
 */
export function orientBasis(C) {
  const unit = (v) => { const L = Math.hypot(v[0], v[1], v[2]); return L > 1e-12 ? [v[0] / L, v[1] / L, v[2] / L] : null; };
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const mul = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
  const I = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  if (!C || C.length !== 3 || cellVolume(C) < 1e-9) return I;
  const e0 = unit(C[0]) || [1, 0, 0];
  const b1 = unit(C[1]) || [0, 1, 0];
  let e1 = unit(sub(b1, mul(e0, dot(b1, e0))));
  if (!e1) {
    // C1 与 C0 平行：用世界 z（z 也平行时改用 y）兜一个垂直方向
    const alt = Math.abs(e0[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
    e1 = unit(sub(alt, mul(e0, dot(alt, e0)))) || [0, 1, 0];
  }
  const e2 = [
    e0[1] * e1[2] - e0[2] * e1[1],
    e0[2] * e1[0] - e0[0] * e1[2],
    e0[0] * e1[1] - e0[1] * e1[0],
  ];
  return [[e0[0], e1[0], e2[0]], [e0[1], e1[1], e2[1]], [e0[2], e1[2], e2[2]]];
}

/**
 * 改 (a,b,c,α,β,γ) 但**保持晶胞当前的空间朝向**（只改形状，绝不整体旋转）。
 *
 * 做法：先用 orientBasis(C) 取当前朝向的**纯旋转** E，再令 A_new = E · A_can(new)。
 * 因为 E 是正交矩阵，paramsFromVectors(A_new) 严格等于输入的六个参数（数值误差内），
 * 且晶胞的世界朝向与修改前一致 —— 原子坐标不用动，盒子也不会与分子错位。
 *
 * 对比 vectorsFromParams()：那个按标准约定把 a 摆到 +x、b 摆进 xy 平面，是「规范取向」，
 * 只能用于用户显式要求的「摆正到标准取向」（此时必须同步重投影原子，见 geom/crystal.js）。
 * @param {number[][]|null} C 当前三条完整晶胞向量（退化 → 直接用规范取向）
 * @returns {number[][]|null}
 */
export function vectorsFromParamsKeep(C, a, b, c, alpha, beta, gamma) {
  const Cn = vectorsFromParams(a, b, c, alpha, beta, gamma);
  if (!Cn) return null;
  if (!paramsFromVectors(C)) return Cn;               // 原先没有合法晶胞 → 无从谈"保持取向"
  return colsOf(mul3(orientBasis(C), axisMatrix(Cn)));
}

/** 周期镜像平移向量 = n0·C0 + n1·C1 + n2·C2（单位 Å） */
export function periodicShift(cell, n0, n1, n2) {
  const C0 = cell[0], C1 = cell[1], C2 = cell[2];
  return [
    n0 * C0[0] + n1 * C1[0] + n2 * C2[0],
    n0 * C0[1] + n1 * C1[1] + n2 * C2[1],
    n0 * C0[2] + n1 * C1[2] + n2 * C2[2],
  ];
}

/**
 * 把 {xLo,xHi,yLo,yHi,zLo,zHi} 整理成每轴 [lo, hi, span]，并按 cap 限制总镜像数。
 * 超量时优先收缩跨度最大的轴（保证结果可预期，不会悄无声息地只留一个轴）。
 */
export function planPeriodic(p, cap) {
  const r = {};
  for (const a of ['x', 'y', 'z']) {
    let lo = Math.round(p[a + 'Lo']), hi = Math.round(p[a + 'Hi']);
    if (lo > hi) { const t = lo; lo = hi; hi = t; }
    lo = Math.max(-6, Math.min(6, lo));
    hi = Math.max(-6, Math.min(6, hi));
    if (hi < lo) hi = lo;
    r[a] = [lo, hi, hi - lo + 1];
  }
  let guard = 0;
  while (r.x[2] * r.y[2] * r.z[2] > cap && guard++ < 1000) {
    const a = ['x', 'y', 'z'].sort((u, v) => r[v][2] - r[u][2])[0];
    if (r[a][1] > 0) r[a][1]--;
    else if (r[a][0] < 0) r[a][0]++;
    else if (r[a][0] > 0) r[a][0]--;
    else r[a][1]++;
    r[a][2] = r[a][1] - r[a][0] + 1;
  }
  return r;
}

/** 每轴都只有 (0,0,0) 一个单元 —— 用于「文件不含晶胞信息，不允许周期性显示」的情形 */
export function planUnit() {
  return { x: [0, 0, 1], y: [0, 0, 1], z: [0, 0, 1] };
}

/** 把周期性设置压成字符串，便于比较「是否需要重建」（可选工具，供功能扩展使用） */
export function periodicKey(p) {
  const g = (k) => Math.round(Number(p && p[k]) || 0);
  return ['xLo','xHi','yLo','yHi','zLo','zHi'].map(g).join(',');
}
