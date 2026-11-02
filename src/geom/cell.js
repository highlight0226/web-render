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

/** 完整晶胞向量 C_i = dims[i] × axes[i]（Å） */
export function cellVectors(cube) {
  return cube.axes.map((a, i) => [a[0] * cube.dims[i], a[1] * cube.dims[i], a[2] * cube.dims[i]]);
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
