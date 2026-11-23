// dimension.js -- 层状/二维材料检测（纯函数）
//
// 约定：c 轴是可能的堆叠方向。把原子投影到 c 轴，找最大的无原子间隙；
// 若该间隙足够大（默认 ≥ 5 Å 且占 c 的 20% 以上），视为“二维层状候选”。
// 这不是 layer-group 判定，也不替代真空层/厚度的人工检查；只是把“是否按二维处理”的决定权交给用户。

const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];

/**
 * @param {number[][]} C 完整晶胞向量（Å）
 * @param {{xyz:number[]}[]} atoms 笛卡尔坐标
 * @param {{origin?:number[], minVacuum?:number, minFraction?:number}} [opts]
 */
export function detectLayer(C, atoms, opts = {}) {
  if (!C || C.length !== 3 || !Array.isArray(atoms) || atoms.length < 2) {
    return { is2D: false, reason: '原子或晶胞不足' };
  }
  const D = C[2];
  const L = Math.hypot(D[0], D[1], D[2]);
  if (!(L > 1e-6)) return { is2D: false, reason: 'c 轴退化' };
  const o = opts.origin || [0, 0, 0];
  const zs = [];
  for (const at of atoms) {
    if (!at || !Array.isArray(at.xyz)) continue;
    const v = [at.xyz[0] - o[0], at.xyz[1] - o[1], at.xyz[2] - o[2]];
    let z = dot(v, D) / (L * L);
    z -= Math.floor(z);
    zs.push(z);
  }
  if (zs.length < 2) return { is2D: false, reason: '有效原子不足' };
  zs.sort((a, b) => a - b);
  // 周期性首尾间隙也要算进去
  let gap = 1 - zs[zs.length - 1] + zs[0];
  let g0 = zs[zs.length - 1], g1 = zs[0] + 1;
  for (let i = 1; i < zs.length; i++) {
    const d = zs[i] - zs[i - 1];
    if (d > gap) { gap = d; g0 = zs[i - 1]; g1 = zs[i]; }
  }
  const vacuum = gap * L;
  const thickness = Math.max(0, L - vacuum);
  const minVacuum = Number(opts.minVacuum ?? 5);
  const minFraction = Number(opts.minFraction ?? 0.20);
  const is2D = vacuum >= minVacuum && gap >= minFraction;   // 单原子层 thickness=0 也算二维
  return {
    is2D, axis: 'c', vacuum, thickness, cLength: L,
    gapStart: g0, gapEnd: g1,
    reason: is2D ? '沿 c 轴检测到连续真空层' : '未检测到足够的 c 轴真空层',
  };
}
