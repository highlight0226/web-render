// niggli.js -- spglib Niggli 约化的 JavaScript 移植
//
// 直接对应 spglib `src/niggli.c`（BSD-3-Clause, Copyright (C) 2023 Atsushi Togo）。
// 输入/输出都是 3×3 行向量晶格；算法用 8 个整数幺模变换步骤迭代到 Niggli 标准胞。
// 这里只做 bulk（aperiodic_axis = -1），不包含 layer 分支。

const EPS_DEFAULT = 1e-5;

const mul = (A, B) => {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j];
  }
  return C;
};
const transpose = (A) => [[A[0][0], A[1][0], A[2][0]], [A[0][1], A[1][1], A[2][1]], [A[0][2], A[1][2], A[2][2]]];
const metric = (L) => mul(transpose(L), L);

function params(L) {
  const G = metric(L);
  return {
    A: G[0][0], B: G[1][1], C: G[2][2],
    xi: 2 * G[1][2], eta: 2 * G[0][2], zeta: 2 * G[0][1],
    l: 0, m: 0, n: 0,
  };
}

function setAngleTypes(p, eps) {
  p.l = p.xi < -eps ? -1 : (p.xi > eps ? 1 : 0);
  p.m = p.eta < -eps ? -1 : (p.eta > eps ? 1 : 0);
  p.n = p.zeta < -eps ? -1 : (p.zeta > eps ? 1 : 0);
}

const I = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
function step1(p, eps) {
  if (p.A > p.B + eps || (!(Math.abs(p.A - p.B) > eps) && Math.abs(p.xi) > Math.abs(p.eta) + eps)) {
    return [[0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  }
  return null;
}
function step2(p, eps) {
  if (p.B > p.C + eps || (!(Math.abs(p.B - p.C) > eps) && Math.abs(p.eta) > Math.abs(p.zeta) + eps)) {
    return [[-1, 0, 0], [0, 0, -1], [0, -1, 0]];
  }
  return null;
}
function step3(p) {
  if (p.l * p.m * p.n !== 1) return null;
  const i = p.l === -1 ? -1 : 1;
  const j = p.m === -1 ? -1 : 1;
  const k = p.n === -1 ? -1 : 1;
  return [[i, 0, 0], [0, j, 0], [0, 0, k]];
}
function step4(p) {
  if (p.l === -1 && p.m === -1 && p.n === -1) return null;
  if (p.l * p.m * p.n !== 0 && p.l * p.m * p.n !== -1) return null;
  let i = 1, j = 1, k = 1, r = -1;
  if (p.l === 1) i = -1;
  if (p.l === 0) r = 0;
  if (p.m === 1) j = -1;
  if (p.m === 0) r = 1;
  if (p.n === 1) k = -1;
  if (p.n === 0) r = 2;
  if (i * j * k === -1) {
    if (r === 0) i = -1;
    if (r === 1) j = -1;
    if (r === 2) k = -1;
  }
  return [[i, 0, 0], [0, j, 0], [0, 0, k]];
}
function step5(p, eps) {
  if (Math.abs(p.xi) > p.B + eps
    || (!(Math.abs(p.B - p.xi) > eps) && 2 * p.eta < p.zeta - eps)
    || (!(Math.abs(p.B + p.xi) > eps) && p.zeta < -eps)) {
    const T = I();
    if (p.xi > 0) T[1][2] = -1;
    if (p.xi < 0) T[1][2] = 1;
    return T;
  }
  return null;
}
function step6(p, eps) {
  if (Math.abs(p.eta) > p.A + eps
    || (!(Math.abs(p.A - p.eta) > eps) && 2 * p.xi < p.zeta - eps)
    || (!(Math.abs(p.A + p.eta) > eps) && p.zeta < -eps)) {
    const T = I();
    if (p.eta > 0) T[0][2] = -1;
    if (p.eta < 0) T[0][2] = 1;
    return T;
  }
  return null;
}
function step7(p, eps) {
  if (Math.abs(p.zeta) > p.A + eps
    || (!(Math.abs(p.A - p.zeta) > eps) && 2 * p.xi < p.eta - eps)
    || (!(Math.abs(p.A + p.zeta) > eps) && p.eta < -eps)) {
    const T = I();
    if (p.zeta > 0) T[0][1] = -1;
    if (p.zeta < 0) T[0][1] = 1;
    return T;
  }
  return null;
}
function step8(p, eps) {
  if (p.xi + p.eta + p.zeta + p.A + p.B < -eps
    || (!(Math.abs(p.xi + p.eta + p.zeta + p.A + p.B) > eps) && 2 * (p.A + p.eta) + p.zeta > eps)) {
    return [[1, 0, 1], [0, 1, 1], [0, 0, 1]];
  }
  return null;
}

/**
 * Niggli 约化。失败返回 null（与 spglib 的返回 0 对应）。
 * @param {number[][]} lattice 3×3 行向量
 * @param {number} [eps=1e-5]
 * @returns {number[][]|null}
 */
export function niggliReduce(lattice, eps = EPS_DEFAULT) {
  if (!Array.isArray(lattice) || lattice.length !== 3
    || lattice.some(r => !Array.isArray(r) || r.length !== 3 || r.some(v => !Number.isFinite(v)))) return null;
  // spglib 的 C 实现按「列=晶格矢量」约定算 metric = Mᵀ·M，Python 包装传入前先 transpose。
  // 本项目对外一律用行向量晶格，这里入口转置、出口转回，8 个 step 的矩阵方向不用改。
  // 直接把行向量喂给 metric 会算成列点积，导致 aP 约化选错变体（高分点越出 BZ）。
  let L = transpose(lattice);
  let p = params(L);
  setAngleTypes(p, eps);
  const steps = [step1, step2, step3, step4, step5, step6, step7, step8];
  for (let attempt = 0; attempt < 1000; attempt++) {
    let j = 0;
    for (; j < 8; j++) {
      const T = steps[j](p, eps);
      if (!T) continue;
      L = mul(L, T);
      p = params(L);
      setAngleTypes(p, eps);
      // 与 spglib 相同：这些步骤改变了度量，回到 step1 重新扫
      if (j === 1 || j === 4 || j === 5 || j === 6 || j === 7) break;
    }
    if (j === 8) return transpose(L);   // 转回行向量约定（与入口对应）
  }
  return null;
}
