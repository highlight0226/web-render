// linalg.js -- 3×3 线性代数小工具（体数据网格 ⇄ 世界坐标共用）
//
// 约定（全项目一致，改这里就要同步改 cube_reader / iso_builder / cell）：
//   * cube.axes = [A0, A1, A2]，每个 Ai 是「相邻格点之间的步长向量」（不是晶胞向量！）
//     完整晶胞向量 C_i = dims[i] × A_i（见 view/cell.js 的 cellVectors）
//   * 世界坐标 = origin + M · k，其中 M 的三列分别是 A0/A1/A2（axisMatrix）
//   * 因此 M⁻¹·(p − origin) 得到的是**索引坐标 k**（单位＝格点），
//     要得到分数坐标还必须再除以 dims —— 这一步漏掉会让所有几何被裁空（曾经踩过）。

/** 列向量矩阵 M：world = origin + M · k，M 的三列 = axes[0..2] */
export function axisMatrix(axes) {
  return [
    [axes[0][0], axes[1][0], axes[2][0]],
    [axes[0][1], axes[1][1], axes[2][1]],
    [axes[0][2], axes[1][2], axes[2][2]],
  ];
}

/** 3×3 求逆（列向量为轴）；奇异矩阵返回 null（调用方须自行判断，别当单位阵用） */
export function inv3(m) {
  const [a, b, c] = [m[0][0], m[0][1], m[0][2]];
  const [d, e, f] = [m[1][0], m[1][1], m[1][2]];
  const [g, h, i] = [m[2][0], m[2][1], m[2][2]];
  const A = (e * i - f * h), B = -(d * i - f * g), C = (d * h - e * g);
  const det = a * A + b * B + c * C;
  // 相对判据：det 的量纲是 Å³，绝对 1e-12 会把整体缩放的小晶胞误判为奇异。
  const n0 = Math.hypot(m[0][0], m[1][0], m[2][0]);
  const n1 = Math.hypot(m[0][1], m[1][1], m[2][1]);
  const n2 = Math.hypot(m[0][2], m[1][2], m[2][2]);
  const scale = n0 * n1 * n2;
  if (!isFinite(det) || !isFinite(scale) || scale === 0 || Math.abs(det) <= 1e-12 * scale) return null;
  const s = 1 / det;
  const out = [
    [A * s, (c * h - b * i) * s, (b * f - c * e) * s],
    [B * s, (a * i - c * g) * s, (c * d - a * f) * s],
    [C * s, (b * g - a * h) * s, (a * e - b * d) * s],
  ];
  return out.every(row => row.every(Number.isFinite)) ? out : null;
}
