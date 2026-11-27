// sample_trilinear.js -- 体数据三线性采样（纯函数，零依赖，可在 Node 里直接单测）
//
// 为什么单独成文件：采样只依赖 cube 的 dims/vol，与 three.js 无关；
// 放在 iso_builder.js 里会因 `import * as THREE from 'three'` 让 Node 自测无法加载
// （浏览器端靠 importmap 提供 three，Node 没有包解析）。
//
// 采样索引规则（与 iso_builder.js 文件头的 MC 约定一致）：
//   wrap=true ：格点按 n 回绕（周期体系必须用，k∈[n−1,n] 要插值到 f[n]≡f[0]）；
//   wrap=false：索引夹紧（单分子 cube 的常规做法），某维 n=1 时直接取该唯一点。

/**
 * 三线性采样。
 * @param {{dims:number[], vol:ArrayLike<number>}} cube 体数据（dims 为 [n0,n1,n2]）
 * @param {number} k0 @param {number} k1 @param {number} k2 索引空间坐标
 * @param {boolean} wrap 是否按周期回绕
 * @returns {number}
 */
export function sampleTrilinear(cube, k0, k1, k2, wrap) {
  const [n0, n1, n2] = cube.dims;
  const v = cube.vol;
  const idx = (a, b, c) => a * (n1 * n2) + b * n2 + c;

  // 拆整数/小数；返回两个采样索引（wrap 时按 n 回绕，否则夹紧）
  const prep = (k, n) => {
    if (wrap) {
      const i = Math.floor(k);
      const f = k - i;
      const a = ((i % n) + n) % n;
      const b = (((i + 1) % n) + n) % n;
      return [a, b, f];
    }
    if (n === 1) return [0, 0, 0];   // 单一格点：任意采样位置都取该点，避免 i+1 越界成 NaN
    if (k < 0) k = 0; else if (k > n - 1) k = n - 1;
    let i = Math.floor(k);
    let f = k - i;
    if (i >= n - 1) { i = n - 2 < 0 ? 0 : n - 2; f = 1; }
    if (i < 0) { i = 0; f = 0; }
    return [i, i + 1, f];
  };
  const [a0, b0, f0] = prep(k0, n0);
  const [a1, b1, f1] = prep(k1, n1);
  const [a2, b2, f2] = prep(k2, n2);

  const c000 = v[idx(a0, a1, a2)], c100 = v[idx(b0, a1, a2)];
  const c010 = v[idx(a0, b1, a2)], c110 = v[idx(b0, b1, a2)];
  const c001 = v[idx(a0, a1, b2)], c101 = v[idx(b0, a1, b2)];
  const c011 = v[idx(a0, b1, b2)], c111 = v[idx(b0, b1, b2)];

  const x00 = c000 + (c100 - c000) * f0;
  const x10 = c010 + (c110 - c010) * f0;
  const x01 = c001 + (c101 - c001) * f0;
  const x11 = c011 + (c111 - c011) * f0;
  const y0 = x00 + (x10 - x00) * f1;
  const y1 = x01 + (x11 - x01) * f1;
  return y0 + (y1 - y0) * f2;
}
