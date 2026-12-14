// wrap_bonds.js -- 逐原子折叠后的「跨周期键截断」纯几何（不依赖 three.js / DOM）
//
// 背景：在「全部折叠进盒子（逐原子）」模式下，本应跨晶胞边界成键的两个原子被各自取模进 [0,1)³
// （一个落在 0.99、一个落在 0.01），它们之间的键会被画成一条**穿盒长棍** —— 这是错的。
// 本模块把这种键在周期边缘截断成两截：键从每个原子沿**真实键方向**（分数差取最短路径，
// 即把 ±1 的误偏移减掉）画到晶胞壁为止，两边各一截，不再在盒内相连。
//
// 坐标换算：world = origin + M·f（M 的列 = C0,C1,C2）；f = M⁻¹·(world − origin)。

import { axisMatrix, inv3 } from './linalg.js';

/**
 * 把线段 (p0,p1) 夹到单位盒 [0,1]³（Liang–Barsky），返回裁剪后的两端分数坐标；无交返回 null。
 */
export function clipToUnitBox(p0, p1) {
  // 边界噪声：晶胞向量带 1e-16 量级非对角项时，落在盒壁上的原子会算成 -2e-17，
  // 若按“已在盒外”处理，Liang–Barsky 会得到 t1 < 0 → 返回 null，调用方只能画未平移的
  // 穿盒长键（oC2_COD1000280 实测）。这里把 |δ| < 1e-9 的端点夹回 [0,1]。
  const EPS = 1e-9;
  const snap = (v) => v < 0 ? (v > -EPS ? 0 : v) : (v > 1 ? (v < 1 + EPS ? 1 : v) : v);
  const q0 = p0.map(snap), q1 = p1.map(snap);
  let t0 = 0, t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = q1[k] - q0[k];
    if (Math.abs(d) < 1e-12) { if (q0[k] < -EPS || q0[k] > 1 + EPS) return null; continue; }
    let ta, tb;
    if (d > 0) { ta = (0 - q0[k]) / d; tb = (1 - q0[k]) / d; }
    else { ta = (1 - q0[k]) / d; tb = (0 - q0[k]) / d; }
    if (ta > tb) { const t = ta; ta = tb; tb = t; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return null;
  }
  const lerp = (a, b, t) => a + (b - a) * t;
  return [[lerp(q0[0], q1[0], t0), lerp(q0[1], q1[1], t0), lerp(q0[2], q1[2], t0)],
          [lerp(q0[0], q1[0], t1), lerp(q0[1], q1[1], t1), lerp(q0[2], q1[2], t1)]];
}

/**
 * 跨周期键的截断端点（笛卡尔；A→壁、B→壁）。非跨周期键返回 null（调用方照常画整根键）。
 * @param {number[]} A 原子 i 的笛卡尔坐标（已折叠进 [0,1)³）
 * @param {number[]} B 原子 j 的笛卡尔坐标（已折叠进 [0,1)³）
 * @param {number[][]} C 三条完整晶胞向量（Å）
 * @param {number[]} [origin] 晶胞原点（Å）
 * @returns {[[number[],number[]],[number[],number[]]]|null}
 */
export function bondCrossStubs(A, B, C, origin) {
  const M = axisMatrix(C), I = inv3(M);
  if (!I) return null;
  const o = origin || [0, 0, 0];
  const toFrac = (p) => {
    const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    return [I[0][0] * d[0] + I[0][1] * d[1] + I[0][2] * d[2],
            I[1][0] * d[0] + I[1][1] * d[1] + I[1][2] * d[2],
            I[2][0] * d[0] + I[2][1] * d[1] + I[2][2] * d[2]];
  };
  const toCart = (f) => [
    o[0] + M[0][0] * f[0] + M[0][1] * f[1] + M[0][2] * f[2],
    o[1] + M[1][0] * f[0] + M[1][1] * f[1] + M[1][2] * f[2],
    o[2] + M[2][0] * f[0] + M[2][1] * f[1] + M[2][2] * f[2],
  ];
  const fA = toFrac(A), fB = toFrac(B);
  const df = [fB[0] - fA[0], fB[1] - fA[1], fB[2] - fA[2]];
  let cross = false;
  for (let k = 0; k < 3; k++) {
    if (df[k] > 0.5) { df[k] -= 1; cross = true; }
    else if (df[k] < -0.5) { df[k] += 1; cross = true; }
  }
  if (!cross) return null;                 // 真实短键，正常画
  const sA = clipToUnitBox(fA, [fA[0] + df[0], fA[1] + df[1], fA[2] + df[2]]);
  const sB = clipToUnitBox(fB, [fB[0] - df[0], fB[1] - df[1], fB[2] - df[2]]);
  if (!sA || !sB) return null;
  return [[toCart(sA[0]), toCart(sA[1])], [toCart(sB[0]), toCart(sB[1])]];
}
