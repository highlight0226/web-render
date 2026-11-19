// geom_fixtures.mjs -- 键级 / 芳香环验证用的**理想化分子几何**（纯数据，无副作用）
//
// 被 tools/make_bond_fixtures.mjs（写 atest 夹具）与 tools/selftest.mjs（单测）共用，
// 避免同一套几何在两处各写一遍 —— 几何一旦写错，两边会一起错，恰恰测不出来。
//
// 统一约定：多环体系用**全部等长**的理想几何（C–C = 1.40 Å）。这是有意的：
// 键长完全相等时「Kekulé 交替」只能靠图论（最大匹配）决定，而不是靠长短差异，
// 比真实分子（萘 1.36/1.40/1.42）更能暴露算法缺陷。

const H3 = Math.sqrt(3);

/**
 * 线性稠环（并苯 polyacene）：n 个六元环共用一条边。
 *
 * 用**理想化几何**（全部 C–C = CC、正六边形）是有意的：键长完全相等时，
 * 「凯库勒交替」只能靠图论（匹配约束）决定，而不是靠长短差异 —— 这是更难、更能暴露错误的情形。
 * 真实分子里键长交替（萘 1.36/1.40/1.42），会掩盖「贪心挑最短」本身的缺陷。
 *
 * @param {number} n 环数（1=苯 2=萘 3=蒽 4=并四苯）
 * @returns {{atoms, bonds, rings:number, ringBonds:number, kekule:number, formula:string}}
 */
function polyacene(n, CC = 1.40, CH = 1.086) {
  const H3 = Math.sqrt(3);
  const atoms = [], bonds = [];
  const ringVerts = [];                             // 每个环的 6 个顶点（按环序）
  const centers = [];
  const tops = [];                                  // 每个环的顶部两个顶点：60° / 120°

  const r0 = [];
  for (let k = 0; k < 6; k++) {
    const t = k * Math.PI / 3;
    r0.push(atoms.length);
    atoms.push({ el: 'C', xyz: [CC * Math.cos(t), CC * Math.sin(t), 0] });
  }
  ringVerts.push(r0); centers.push([0, 0]); tops.push([r0[1], r0[2]]);

  for (let i = 1; i < n; i++) {
    const cy = i * H3 * CC;
    const [sharedA, sharedB] = tops[i - 1];         // 上一环顶部的 60° / 120° 顶点
    const idx = [];
    for (const [dx, dy] of [[1, 0], [0.5, H3 / 2], [-0.5, H3 / 2], [-1, 0]]) {
      idx.push(atoms.length);
      atoms.push({ el: 'C', xyz: [dx * CC, cy + dy * CC, 0] });
    }
    ringVerts.push([sharedA, idx[0], idx[1], idx[2], idx[3], sharedB]);
    centers.push([0, cy]);
    tops.push([idx[1], idx[2]]);                    // 本环的 60° / 120° 顶点
  }

  // 环上的键（去重）
  const seen = new Set();
  for (const ring of ringVerts) {
    for (let k = 0; k < ring.length; k++) {
      const i = ring[k], j = ring[(k + 1) % ring.length];
      const key = Math.min(i, j) + ',' + Math.max(i, j);
      if (seen.has(key)) continue;
      seen.add(key);
      bonds.push({ i, j, order: 1, ar: true });
    }
  }

  // 氢：只连 2 根环键的碳各补 1 个 H（沿所属环中心向外；桥头碳有 3 根环键 → 不补）
  const deg = new Uint8Array(atoms.length);
  for (const b of bonds) { deg[b.i]++; deg[b.j]++; }
  const owner = new Map();
  ringVerts.forEach((ring, r) => { for (const v of ring) if (!owner.has(v)) owner.set(v, centers[r]); });
  const nC = atoms.length;
  for (let v = 0; v < nC; v++) {
    if (deg[v] !== 2) continue;
    const c = owner.get(v) || [0, 0];
    const d = [atoms[v].xyz[0] - c[0], atoms[v].xyz[1] - c[1], 0];
    const L = Math.hypot(d[0], d[1]) || 1;
    atoms.push({ el: 'H', xyz: [atoms[v].xyz[0] + CH * d[0] / L, atoms[v].xyz[1] + CH * d[1] / L, 0] });
    bonds.push({ i: v, j: atoms.length - 1, order: 1 });
  }
  // 化学预期：C = 4n+2、H = 2n+4、环上键 = 5n+1、Kekulé 双键 = 2n+1
  return {
    atoms, bonds, rings: n, ringBonds: 5 * n + 1, kekule: 2 * n + 1,
    formula: `C${4 * n + 2}H${2 * n + 4}`,
  };
}

/** 萘，但把 5 根双键**按文件明确写出**（用来验证「基于文件 + 文件标芳香/键级」两条路径） */
function naphthaleneKekule() {
  const mol = polyacene(2);
  const pairs = [[3, 4], [5, 0], [1, 6], [7, 8], [9, 2]];    // 一组覆盖全部 10 个碳的匹配
  for (const b of mol.bonds) {
    b.ar = false;
    const key = Math.min(b.i, b.j) + ',' + Math.max(b.i, b.j);
    b.order = pairs.some(([i, j]) => (Math.min(i, j) + ',' + Math.max(i, j)) === key) ? 2 : 1;
  }
  return mol;
}

/** 联苯：两个苯环由一根 1.48 Å 单键相连（> 0.94·S → 不参与共轭子图，两个环各自独立） */
function biphenyl(CC = 1.398, CH = 1.086, bridge = 1.48) {
  const atoms = [], bonds = [];
  const cx = CC + bridge / 2;                       // 两环中心到原点的距离
  const centers = [[-cx, 0], [cx, 0]];
  const rings = [[], []];
  centers.forEach((c, r) => {
    for (let k = 0; k < 6; k++) {
      const t = k * Math.PI / 3;
      rings[r].push(atoms.length);
      atoms.push({ el: 'C', xyz: [c[0] + CC * Math.cos(t), c[1] + CC * Math.sin(t), 0] });
    }
  });
  for (const ring of rings) {
    for (let k = 0; k < 6; k++) bonds.push({ i: ring[k], j: ring[(k + 1) % 6], order: 1, ar: true });
  }
  // 桥键：环 A 的 0° 顶点 ↔ 环 B 的 180° 顶点
  bonds.push({ i: rings[0][0], j: rings[1][3], order: 1 });
  const ipso = new Set([rings[0][0], rings[1][3]]);
  for (let v = 0; v < 12; v++) {
    if (ipso.has(v)) continue;
    const c = v < 6 ? centers[0] : centers[1];
    const d = [atoms[v].xyz[0] - c[0], atoms[v].xyz[1] - c[1]];
    const L = Math.hypot(d[0], d[1]) || 1;
    atoms.push({ el: 'H', xyz: [atoms[v].xyz[0] + CH * d[0] / L, atoms[v].xyz[1] + CH * d[1] / L, 0] });
    bonds.push({ i: v, j: atoms.length - 1, order: 1 });
  }
  return { atoms, bonds, rings: 2, ringBonds: 12, kekule: 6, formula: 'C12H10' };
}

/** 六元杂环（吡啶式）：顶点 0 换成 N，半径使 C–C = CC 键长 */
function sixRingWithN(CC = 1.398, CH = 1.086) {
  const atoms = [], bonds = [];
  for (let k = 0; k < 6; k++) {
    const t = k * Math.PI / 3;
    atoms.push({ el: k === 0 ? 'N' : 'C', xyz: [CC * Math.cos(t), CC * Math.sin(t), 0] });
  }
  for (let k = 0; k < 6; k++) bonds.push({ i: k, j: (k + 1) % 6, order: 1, ar: true });
  for (let k = 1; k < 6; k++) {                     // N 上没有 H
    const t = k * Math.PI / 3;
    atoms.push({ el: 'H', xyz: [(CC + CH) * Math.cos(t), (CC + CH) * Math.sin(t), 0] });
    bonds.push({ i: k, j: atoms.length - 1, order: 1 });
  }
  return { atoms, bonds, rings: 1, ringBonds: 6, kekule: 3, formula: 'C5H5N' };
}

/** 五元杂环（吡咯式）：顶点 0 = N–H，正五边形，边长 = CC */
function fiveRingWithNH(CC = 1.40, CH = 1.086, NH = 1.01) {
  const R = CC / (2 * Math.sin(Math.PI / 5));
  const atoms = [], bonds = [];
  for (let k = 0; k < 5; k++) {
    const t = Math.PI / 2 + k * 2 * Math.PI / 5;
    atoms.push({ el: k === 0 ? 'N' : 'C', xyz: [R * Math.cos(t), R * Math.sin(t), 0] });
  }
  for (let k = 0; k < 5; k++) bonds.push({ i: k, j: (k + 1) % 5, order: 1, ar: true });
  for (let k = 0; k < 5; k++) {
    const t = Math.PI / 2 + k * 2 * Math.PI / 5;
    const L = (k === 0) ? NH : CH;
    atoms.push({ el: 'H', xyz: [(R + L) * Math.cos(t), (R + L) * Math.sin(t), 0] });
    bonds.push({ i: k, j: atoms.length - 1, order: 1 });
  }
  return { atoms, bonds, rings: 1, ringBonds: 5, kekule: 2, formula: 'C4H5N' };
}

/** 环己烷（对照）：正六边形、C–C 1.53 Å > 0.94·S → 不该被认成芳香环，也不该出双键 */
function cyclohexane(CC = 1.53, CH = 1.09) {
  const atoms = [], bonds = [];
  for (let k = 0; k < 6; k++) {
    const t = k * Math.PI / 3;
    atoms.push({ el: 'C', xyz: [CC * Math.cos(t), CC * Math.sin(t), 0] });
  }
  for (let k = 0; k < 6; k++) bonds.push({ i: k, j: (k + 1) % 6, order: 1 });
  for (let k = 0; k < 6; k++) {                     // 每个 C 两个 H（上下各一个，C–H 严格 = CH）
    const t = k * Math.PI / 3;
    const c = [CC * Math.cos(t), CC * Math.sin(t), 0];
    for (const s of [1, -1]) {
      const dir = [Math.cos(t + s * 0.55), Math.sin(t + s * 0.55), s * 0.62];
      const L = Math.hypot(dir[0], dir[1], dir[2]);
      atoms.push({ el: 'H', xyz: [c[0] + CH * dir[0] / L, c[1] + CH * dir[1] / L, CH * dir[2] / L] });
      bonds.push({ i: k, j: atoms.length - 1, order: 1 });
    }
  }
  return { atoms, bonds, rings: 0, ringBonds: 0, kekule: 0, formula: 'C6H12' };
}

/**
 * 价态约束的「反例」夹具：中心碳连**三根 1.35 Å 的短 C–C**（距离判据会判成 3 根双键 → 6 价）。
 *
 * 用来演示 GUI「价态约束键级」到底在做什么：
 *   开（默认）→ 只保留 2 根双键（4 价），第 3 根降为单键，状态栏提示「1 根因价态上限降为单键」；
 *   关        → 3 根双键，中心碳 6 价（化学上不可能，只作调试 / 极端体系用）。
 */
function overValentC(CC = 1.35, CH = 1.09) {
  const atoms = [{ el: 'C', xyz: [0, 0, 0] }];
  const bonds = [];
  for (let k = 0; k < 3; k++) {
    const t = Math.PI / 2 + k * 2 * Math.PI / 3;
    const p = [CC * Math.cos(t), CC * Math.sin(t), 0];
    atoms.push({ el: 'C', xyz: p });
    const ci = atoms.length - 1;
    bonds.push({ i: 0, j: ci, order: 1 });
    for (const sg of [1, -1]) {                     // 两个 H 朝**外**张开（±60°），不朝邻位碳
      const a = t + sg * (Math.PI / 3);
      atoms.push({ el: 'H', xyz: [p[0] + CH * Math.cos(a), p[1] + CH * Math.sin(a), 0] });
      bonds.push({ i: ci, j: atoms.length - 1, order: 1 });
    }
  }
  return { atoms, bonds, rings: 0, ringBonds: 0, kekule: 0, formula: 'C4H6' };
}

/**
 * 䓬鎓离子 C7H7⁺（七元芳环）：正七边形、边长 1.40 Å、每个碳 1 个 H。
 * 用来验证「非六元芳环」——5 元（吡咯）与 7 元都要能识别，Kekulé 双键数 = floor(n/2) = 3。
 */
function tropylium(CC = 1.40, CH = 1.086) {
  const R = CC / (2 * Math.sin(Math.PI / 7));
  const atoms = [], bonds = [];
  for (let k = 0; k < 7; k++) {
    const t = Math.PI / 2 + k * 2 * Math.PI / 7;
    atoms.push({ el: 'C', xyz: [R * Math.cos(t), R * Math.sin(t), 0] });
  }
  for (let k = 0; k < 7; k++) bonds.push({ i: k, j: (k + 1) % 7, order: 1, ar: true });
  for (let k = 0; k < 7; k++) {
    const t = Math.PI / 2 + k * 2 * Math.PI / 7;
    atoms.push({ el: 'H', xyz: [(R + CH) * Math.cos(t), (R + CH) * Math.sin(t), 0] });
    bonds.push({ i: k, j: atoms.length - 1, order: 1 });
  }
  return { atoms, bonds, rings: 1, ringBonds: 7, kekule: 3, formula: 'C7H7+' };
}

export { polyacene, naphthaleneKekule, biphenyl, sixRingWithN, fiveRingWithNH, cyclohexane,
  overValentC, tropylium };
