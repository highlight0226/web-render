// fold_bz.js -- 把高分点（cart）折叠回第一布里渊区，纯函数（无 three/DOM）
//
// 背景见 README「高分点越出 BZ 的含义」：ASE/HPKOT 表点定义在标准胞基上，当前晶胞若非约化/非标准轴，
// 表点 cart 可能落在按实际晶胞算出的 BZ 外 —— 但它与 BZ 内某点相差一个倒格矢（物理同一 k 点）。
// 折叠只用于**绘制**，不改 plan.points[].cart / fracCell，也不改导出的 KPOINTS。
// BZ 是凸集，端点折回后 k-path 线段也自动落在 BZ 内。

/**
 * 建一个折叠器：把 plan 的半空间与倒格矢平移表**预计算一次**，
 * 之后对多个高分点/线段端点折叠时不再重复构造（view 层一次构建要折上百次）。
 * @param {object} plan currentKPath() 的结果（含 bz / B / dim）
 * @returns {{fold:(cart:number[])=>number[], failed:()=>number} 折叠器
 */
export function makeFolder(plan) {
  const bz = plan && plan.bz, B = plan && plan.B;
  const empty = { fold: k => k, failed: () => 0 };
  if (!bz || !B) return empty;

  // 半空间：3D 直接用 bz.planes；2D 的 firstBZ2D 只给多边形 → 由边中点重建 G=2M。
  let planes = bz.planes;
  if (plan.dim === '2d' || !planes || !planes.length) {
    const V = bz.vertices || [];
    planes = [];
    for (let i = 0; i < V.length; i++) {
      const a = V[i], b = V[(i + 1) % V.length];
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (Math.hypot(...m) > 1e-12) planes.push(m.map(x => 2 * x));
    }
  }
  if (!planes.length) return empty;

  // 预存 |G|²/2：inBZ 判定时不再每点重算
  const half = planes.map(g => (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) / 2);
  const inBZ = k => {
    for (let i = 0; i < planes.length; i++) {
      const g = planes[i];
      if (k[0] * g[0] + k[1] * g[1] + k[2] * g[2] > half[i] + 1e-6) return false;
    }
    return true;
  };

  // 平移候选：按欧氏 |G| 升序（旧实现按 Chebyshev 壳，顺序与注释不符且不是最近优先）。
  // 搜索上界由 BZ 外接半径与最短倒格矢推导：|cart| ≤ radius，
  // 需要的平移满足 |G| ≲ 2·radius → 系数上限取 ceil(2·radius / min|B_i|)，至少 2。
  const lens = B.map(v => Math.hypot(...v)).filter(x => x > 1e-12);
  const minB = lens.length ? Math.min(...lens) : 0;
  const R = Number(bz.radius) || 0;                     // bz.radius 是标量（外接球半径）
  const cap = Math.max(2, Math.min(6, Math.ceil(2 * R / (minB || 1))));
  const shifts = [];
  for (let i = -cap; i <= cap; i++) for (let j = -cap; j <= cap; j++) for (let k = -cap; k <= cap; k++) {
    if (!i && !j && !k) continue;
    const G = [
      i * B[0][0] + j * B[1][0] + k * B[2][0],
      i * B[0][1] + j * B[1][1] + k * B[2][1],
      i * B[0][2] + j * B[1][2] + k * B[2][2],
    ];
    shifts.push({ G, n2: G[0] * G[0] + G[1] * G[1] + G[2] * G[2] });
  }
  shifts.sort((a, b) => a.n2 - b.n2);

  const memo = new Map();
  let failures = 0;
  const fold = (cart) => {
    const key = cart.map(x => x.toFixed(8)).join(',');
    if (memo.has(key)) return memo.get(key);
    if (inBZ(cart)) { memo.set(key, cart); return cart; }   // 已在内（含边界）→ 原样，避免抖动
    for (const s of shifts) {
      const kk = [cart[0] + s.G[0], cart[1] + s.G[1], cart[2] + s.G[2]];
      if (inBZ(kk)) { memo.set(key, kk); return kk; }
    }
    failures++;
    memo.set(key, cart);                  // 找不到：保持原样，不比旧版更差；失败数可查
    return cart;
  };
  return { fold, failed: () => failures };
}

/**
 * 单次折叠（兼容包装）。多点调用请用 makeFolder(plan).fold 复用预计算与 memo。
 * @returns {number[]} 落在 BZ 内的等价 cart（找不到时原样返回）
 */
export function foldIntoBZ(cart, plan) {
  return makeFolder(plan).fold(cart);
}
