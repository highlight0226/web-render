// point_group.js -- 非周期体系（分子 / 团簇）的点群识别，纯函数（无 three/DOM/WASM）
//
// 与 moyo-wasm（3D 空间群）互补：团簇没有平移对称性，空间群不适用，要用**点群**。
// 算法参考 pymatgen PointGroupAnalyzer（久经验证），但用更通用的做法：
//   不去猜"陀螺类型"，而是**枚举候选旋转轴 → 生成操作 → 按原子映射验证 → 统计 signature**，
//   这样 Td/Oh 的 C3/C4 轴（不等于惯量主轴）也能覆盖。
//
// 判名用**判定树**直接推导（见 classifyPointGroupTree），覆盖无限族 Cn/Dn/Cnv/Dnh/Dnd/Sn
// 与多面体群 T/Td/Th/O/Oh/I/Ih —— 32 种晶体学点群表无法覆盖 C5/C7/Ih，故不查表。
// signature（10 维操作计数）仍保留于返回值，供调试/统计；语义参考 spglib src/pointgroup.c：
//   [0] S6 [1] S4 [2] 其他反轴/高重旋转 [3] 镜面 [4] 反演 [5] 恒等
//   [6] C2 [7] C3 [8] C4 [9] C6
// （spglib 内部计数：每个 n 重轴贡献 n−1 个非平凡旋转；例如 C3 轴贡献 2）
//
// 线性分子（D∞h / C∞v）是连续群，不在 32 种晶体学点群表内，单独判定。
//
// ⚠ 输入 atoms 为笛卡尔坐标（Å），{Z, xyz} 或 {Z, position}，Z 决定元素等价性。
//   团簇须先去质心（内部处理），不依赖晶胞。

import { massOfZ } from '../io/periodic_table.js';

/** spglib 32 种点群表：[signature, Hermann–Mauguin, Schoenflies] */
const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const len = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const L = len(a); return L > 1e-12 ? [a[0]/L, a[1]/L, a[2]/L] : null; };
const add = (a, b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const mul = (a, s) => [a[0]*s, a[1]*s, a[2]*s];

/** 绕单位轴 n 旋转角 θ 的 3×3 矩阵（Rodrigues） */
function rotAxis(n, theta) {
  const c = Math.cos(theta), s = Math.sin(theta), t = 1 - c;
  const [x, y, z] = n;
  return [
    [t*x*x + c,    t*x*y - s*z, t*x*z + s*y],
    [t*x*y + s*z,  t*y*y + c,   t*y*z - s*x],
    [t*x*z - s*y,  t*y*z + s*x, t*z*z + c],
  ];
}

/** 矩阵乘向量 */
function mv(M, v) {
  return [
    M[0][0]*v[0] + M[0][1]*v[1] + M[0][2]*v[2],
    M[1][0]*v[0] + M[1][1]*v[1] + M[1][2]*v[2],
    M[2][0]*v[0] + M[2][1]*v[1] + M[2][2]*v[2],
  ];
}

/** 3×3 矩阵乘 */
function mm(A, B) {
  const C = [[0,0,0],[0,0,0],[0,0,0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j];
  return C;
}

/** Mat3 的行列式（判定 proper/improper） */
function det3(M) {
  return M[0][0]*(M[1][1]*M[2][2]-M[1][2]*M[2][1])
       - M[0][1]*(M[1][0]*M[2][2]-M[1][2]*M[2][0])
       + M[0][2]*(M[1][0]*M[2][1]-M[1][1]*M[2][0]);
}

/** 对称 3×3 的本征向量（Jacobi 迭代；只需轴方向，不需要本征值） */
function principalAxes(points, weights) {
  const I = [[0,0,0],[0,0,0],[0,0,0]];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], w = weights[i];
    const r2 = dot(p, p);
    for (let a = 0; a < 3; a++) {
      I[a][a] += w * (r2 - p[a]*p[a]);
      for (let b = a+1; b < 3; b++) I[a][b] -= w * p[a]*p[b];
    }
  }
  for (let a = 0; a < 3; a++) for (let b = 0; b < a; b++) I[a][b] = I[b][a];
  // Jacobi：反复消去最大非对角元
  const A = I.map(r => r.slice());
  let V = [[1,0,0],[0,1,0],[0,0,1]];
  for (let iter = 0; iter < 100; iter++) {
    let p = 0, q = 1, mx = Math.abs(A[0][1]);
    for (const [a,b] of [[0,2],[1,2]]) if (Math.abs(A[a][b]) > mx) { mx = Math.abs(A[a][b]); p = a; q = b; }
    if (mx < 1e-12) break;
    const phi = 0.5 * Math.atan2(2*A[p][q], A[q][q] - A[p][p]);
    const c = Math.cos(phi), s = Math.sin(phi);
    const Ap = A[p].slice(), Aq = A[q].slice();
    for (let k = 0; k < 3; k++) {
      A[p][k] = c*Ap[k] - s*Aq[k]; A[q][k] = s*Ap[k] + c*Aq[k];
    }
    for (let k = 0; k < 3; k++) {
      const apk = A[k][p], aqk = A[k][q];
      A[k][p] = c*apk - s*aqk; A[k][q] = s*apk + c*aqk;
    }
    const Vp = [V[0][p],V[1][p],V[2][p]], Vq = [V[0][q],V[1][q],V[2][q]];
    for (let k = 0; k < 3; k++) {
      V[k][p] = c*Vp[k] - s*Vq[k]; V[k][q] = s*Vp[k] + c*Vq[k];
    }
  }
  const axes = [], idx = [];
  for (let j = 0; j < 3; j++) {
    const v = norm([V[0][j], V[1][j], V[2][j]]);
    if (v) { axes.push(v); idx.push(j); }
  }
  // 本征值 = diag(Vᵀ A V)，按轴顺序对应
  const values = idx.map(j => {
    const v = [V[0][j], V[1][j], V[2][j]];
    let sum = 0;
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) sum += v[a] * A[a][b] * v[b];
    return sum;
  });
  return { axes, values };
}

/**
 * 惯量本征值 → 几何分类（移植 libmsym geometry.c::eigenvaluesToGeometry，7 类）。
 * e 为**升序排列**的本征值（Å²·amu），阈值 1e-3 与其默认 geometry threshold 一致。
 * 大本征值用相对误差（避免极大晶胞数值溢出），小值用绝对误差。
 */
export function classifyGeometry(points, weights, threshold = 1e-3) {
  if (!points || points.length < 3) return { kind: 'unknown' };
  const { values } = principalAxes(points, weights || points.map(() => 1));
  const e = values.slice().sort((a,b) => a-b);
  const eqRel = (a,b) => Math.abs(a-b) / (Math.abs(a)+Math.abs(b) || 1) < threshold;
  const eqAbs = (a,b) => Math.abs(a-b) < threshold;
  const e01 = eqAbs(0, e[0]);
  const e12 = e[1] > 1 ? eqRel(e[0], e[1]) : eqAbs(e[0], e[1]);
  const e23 = e[2] > 1 ? eqRel(e[1], e[2]) : eqAbs(e[1], e[2]);
  const planar = e[2] > 1 ? eqRel(e[0]+e[1], e[2]) : eqAbs(e[0]+e[1], e[2]);
  const names = {
    spherical: 'spherical', linear: 'linear', planarRegular: 'planar-regular',
    planarIrregular: 'planar-irregular', oblate: 'polyhedral-oblate',
    prolate: 'polyhedral-prolate', asymmetric: 'asymmetric',
  };
  let kind = 'asymmetric';
  if (e12 && e23) kind = 'spherical';
  else if (e01 && e23) kind = 'linear';
  else if (planar) kind = e12 ? 'planarRegular' : 'planarIrregular';
  else if (e12) kind = 'oblate';
  else if (e23) kind = 'prolate';
  return { kind: names[kind], eigenvalues: e, planar, spherical: e12 && e23, linear: e01 && e23 };
}

/**
 * 生成候选旋转轴：惯量主轴 + 原子径向 + 成对原子的和/差方向 + 三个坐标基。
 * 对 Td/Oh 这类高对称群，C3 轴常沿体对角线（可由两个原子方向的和得到）。
 */
function candidateAxes(points, Z, opts = {}) {
  const useTriple = opts.triple !== false;
  const n = points.length;
  // 轴 ± 等价的去重用量化 key（O(1) 哈希，取代旧版 out.some() 的 O(n²) 线性扫描）。
  // 量化步长 1e-4：比对称容差细，不会把不同轴误并；同方向的数值噪声会归到同 key。
  const seen = new Set();
  const out = [];
  const push = v => {
    if (Math.abs(v[0])+Math.abs(v[1])+Math.abs(v[2]) < 1e-12) return;
    // ± 规范：首个非零分量为正（在未归一化的整数上做，省 sqrt）
    const s = (v[0] < 0 || (v[0] === 0 && v[1] < 0) || (v[0] === 0 && v[1] === 0 && v[2] < 0)) ? -1 : 1;
    // 量化到 1e-3：方向误差 ~0.001 rad → 半径 1.6 Å 处位移 0.002 Å，远小于对称容差（~0.03 Å）
    const q0 = Math.round(v[0]*s*1e3), q1 = Math.round(v[1]*s*1e3), q2 = Math.round(v[2]*s*1e3);
    // gcd 约简使 2v 与 v 同 key（比例等价）
    const g = (a,b)=>b?g(b,a%b):Math.abs(a);
    const gg = g(g(q0,q1),q2) || 1;
    const k = `${q0/gg},${q1/gg},${q2/gg}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push(norm(v));
  };
  for (const a of principalAxes(points, Z.map(z => massOfZ(z) || 1)).axes) push(a);
  for (const p of points) push(p);                       // 原子径向（Cn 常沿此）
  // 两两和/差/叉 O(n²)
  for (let i = 0; i < n; i++)
    for (let j = i+1; j < n; j++) {
      push(add(points[i], points[j]));
      push(sub(points[i], points[j]));
      push(cross(points[i], points[j]));
    }
  // 三原子和：只有**球形（cubic / icosahedral）**体系才需要。
  //   C60 的 C5 轴穿过偏轴五边形（h=±1.55，不在过球心平面上），原子对 cross 给不出方向；
  //   SF6 的 C3 轴沿 3 个 F 之和。其它点群（含 Td 的 CH4：C3 轴就是原子径向）都不需要。
  //   跳过它可把候选轴从 ~9000 降到 ~950，普通分子判定快一个量级。
  if (useTriple) {
    for (let i = 0; i < n; i++) for (let j = i+1; j < n; j++) for (let k = j+1; k < n; k++)
      push(add(add(points[i], points[j]), points[k]));
  }
  push([1,0,0]); push([0,1,0]); push([0,0,1]);
  return out;
}

/**
 * 等价集：同元素、距离在 tolEq 内的原子归为同一组（libmsym 的 equivalence set 思路）。
 * 对称操作只能在**同一等价集内置换**原子 —— 这是避免松容差下假操作的关键。
 */
function equivalenceSets(Z, points, tolEq) {
  const parent = Z.map((_,i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  for (let i = 0; i < Z.length; i++) for (let j = i+1; j < Z.length; j++)
    if (Z[i] === Z[j] && len(sub(points[i], points[j])) < tolEq) parent[find(j)] = find(i);
  const groups = new Map();
  for (let i = 0; i < Z.length; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }
  // 只有长度>1 的组（重合位点）才设编号；其余原子标 -1（不约束，允许映到任意同元素原子）
  const eqOf = new Int16Array(Z.length).fill(-1);
  for (const g of groups.values())
    if (g.length > 1) for (const i of g) eqOf[i] = g[0];
  return eqOf;
}

/**
 * 验证操作矩阵：每个原子必须映到**同元素 + 同一等价集**的原子，且双向匹配唯一。
 * @param {Uint16Array} [eqOf] 等价集编号（libmsym 式约束；不传则只按元素）
 */
function isValidOp(M, points, Z, tol, eqOf) {
  const n = points.length;
  const used = new Uint8Array(n);
  const map = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const q = mv(M, points[i]);
    let found = -1, best = tol;
    for (let j = 0; j < n; j++) {
      if (used[j] || Z[j] !== Z[i]) continue;
      if (eqOf && eqOf[i] >= 0 && eqOf[j] !== eqOf[i]) continue;   // 重合位点只在组内换
      const d = len(sub(q, points[j]));
      if (d < best) { best = d; found = j; }
    }
    if (found < 0) return false;
    used[found] = 1; map[i] = found;
  }
  // 双向校验：map 必须是一个**置换**（双向唯一），每个 j 恰好被一个 i 映射。
  // 上面的 used[] 已保证每个 j 只被用一次；这里再确认 map 是满射（每个 j 都有原像）。
  const seenTarget = new Uint8Array(n);
  for (let i = 0; i < n; i++) seenTarget[map[i]] = 1;
  for (let j = 0; j < n; j++) if (!seenTarget[j]) return false;
  return true;
}

/** 操作矩阵去重（按元素量化） */
function opKey(M) {
  return M.flat().map(x => Math.round(x*1e5)/1e5).join(',');
}

/** 从操作集合算 spglib 10 维 signature（计的是每个轴的 n−1 个非平凡操作） */
function signatureFromOps(ops) {
  // spglib 10 维签名：[S6, S4, 其他反轴/高重, σ, i, E, C2, C3, C4, C6]
  // ⚠ v1.21.4 修：C60(Ih) 的 C5(72°/144°) 与 S10(36°/108°) 曾被误归进 C2/S6 桶，
  //   导致签名 [0,0,44,15,1,1,39,20,0,0] → 最近邻错配 Th。
  //   正解：improper 用 cosθ=(tr+1)/2 反推 S_n 的旋转角；proper 用 (tr−1)/2。
  //   非 2/3/4/6 的高重旋转（C5/C7…）计入 t[2]（spglib 的"其他反轴"槽，Ih 表 t[2]=8）。
  const t = [0,0,0,0,0,0,0,0,0,0];
  const bucket = deg => {
    if (Math.abs(deg - 180) < 1e-3) return 6;     // C2
    if (Math.abs(deg - 120) < 1e-3) return 7;     // C3
    if (Math.abs(deg - 90)  < 1e-3) return 8;     // C4
    if (Math.abs(deg - 60)  < 1e-3) return 9;     // C6
    return -1;                                    // 高重/非晶体学（C5 等）
  };
  for (const M of ops) {
    const d = det3(M);
    const tr = M[0][0] + M[1][1] + M[2][2];
    if (d > 0 && Math.abs(tr - 3) < 1e-6) { t[5]++; continue; }   // E
    if (d < 0 && Math.abs(tr + 3) < 1e-6) { t[4]++; continue; }   // i
    if (d > 0) {
      const deg = Math.acos(Math.max(-1, Math.min(1, (tr-1)/2))) * 180 / Math.PI;
      const b = bucket(deg);
      if (b >= 0) t[b]++; else t[2]++;             // C5 等归入 t[2]
    } else {
      // S_n 矩阵 = C_n · σ_h，其 trace = 2cosθ − 1 → cosθ = (tr+1)/2
      const deg = Math.acos(Math.max(-1, Math.min(1, (tr+1)/2))) * 180 / Math.PI;
      if (Math.abs(deg) < 1e-3) t[3]++;            // σ（S1）
      else if (Math.abs(deg - 60) < 1e-3) t[0]++;  // S6
      else if (Math.abs(deg - 90) < 1e-3) t[1]++;  // S4
      else t[2]++;                                 // S10 等 → t[2]
    }
  }
  return t;
}

/** 线性链判定：所有原子近似共线（到最佳直线的最大距离 < tol） */
function checkLinear(points, Z, tol, axes, geometry) {
  if (points.length < 3 || !axes.length) return null;
  if (geometry && geometry.kind === 'linear') { /* 继续；常规路径也能处理线性 */ }
  // 取惯量主轴中"原子投影跨度最大"的一条作链轴
  let bestAxis = null, bestSpan = -1;
  for (const a of axes) {
    const projs = points.map(p => dot(p, a));
    const span = Math.max(...projs) - Math.min(...projs);
    if (span > bestSpan) { bestSpan = span; bestAxis = a; }
  }
  if (!bestAxis) return null;
  const maxOff = Math.max(...points.map(p => {
    const proj = dot(p, bestAxis);
    return len(sub(p, mul(bestAxis, proj)));
  }));
  if (maxOff > tol) return null;                    // 不是直线
  // 沿轴反射 / 垂直反射
  const hasInv = isValidOp(mul([[1,0,0],[0,1,0],[0,0,1]], -1), points, Z, tol);
  const I = [[1,0,0],[0,1,0],[0,0,1]];
  const sigmaH = I.map((row,i) => row.map((v,j) => (i===j ? 1 : 0) - 2*bestAxis[i]*bestAxis[j]));
  const perp = Math.abs(bestAxis[2]) < 0.9 ? [0,0,1] : [0,1,0];
  const v = norm(sub(perp, mul(bestAxis, dot(perp, bestAxis))));
  const sigmaV = I.map((row,i) => row.map((x,j) => (i===j ? 1 : 0) - 2*v[i]*v[j]));
  const hasH = isValidOp(sigmaH, points, Z, tol);
  const hasV = isValidOp(sigmaV, points, Z, tol);
  const sym = hasInv || hasH ? 'D∞h' : (hasV ? 'C∞v' : 'C∞');
  return { symbol: sym, schoenflies: sym, linear: true, nOps: 0, operations: [], signature: null };
}

/**
 * 空间网格：把原子按立方格索引，供「映射到哪」的最近邻查询。
 * 大体系（C60 60 原子）里每次查询遍历全部候选 → 9222 轴 × 10 预筛 × 60 = 44M 次比较；
 * 网格把候选降到同格/邻格（通常 1–3 个），是判定提速的主要来源。
 * @returns {(p:number[], z:number, maxD:number) => number[]} 查询函数：返回可能命中的原子下标
 */
function buildGrid(points, Z, cell) {
  const map = new Map();
  // 数值 key（O(1)，比字符串拼接快得多）：坐标量化到 1e-3 后打包成整数
  const enc = (x, y, z) => (x + 1024) * 4194304 + (y + 1024) * 2048 + (z + 1024);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const k = enc(Math.floor(p[0]/cell), Math.floor(p[1]/cell), Math.floor(p[2]/cell));
    let arr = map.get(k);
    if (!arr) { arr = []; map.set(k, arr); }
    arr.push(i);
  }
  // 只收集「同元素 + 在 maxD 内」的候选；maxD 用平方比较省 sqrt
  const query = (p, z, maxD) => {
    const r = Math.max(1, Math.ceil(maxD / cell));
    const cx = Math.floor(p[0]/cell), cy = Math.floor(p[1]/cell), cz = Math.floor(p[2]/cell);
    const best = maxD * maxD;
    const out = [];
    for (let dx = -r; dx <= r; dx++) {
      const bx = (cx+dx+1024) * 4194304;
      for (let dy = -r; dy <= r; dy++) {
        const by = (cy+dy+1024) * 2048;
        for (let dz = -r; dz <= r; dz++) {
          const arr = map.get(bx + by + (cz+dz+1024));
          if (!arr) continue;
          for (let t = 0; t < arr.length; t++) {
            const j = arr[t];
            if (Z[j] !== z) continue;
            const q = points[j];
            const ddx = p[0]-q[0], ddy = p[1]-q[1], ddz = p[2]-q[2];
            if (ddx*ddx + ddy*ddy + ddz*ddz <= best) out.push(j);
          }
        }
      }
    }
    return out;
  };
  // has：只判「是否存在同元素原子」，不建数组（预筛专用，避免每次调用分配数组）
  query.has = (p, z, maxD) => {
    const r = Math.max(1, Math.ceil(maxD / cell));
    const cx = Math.floor(p[0]/cell), cy = Math.floor(p[1]/cell), cz = Math.floor(p[2]/cell);
    const best = maxD * maxD;
    for (let dx = -r; dx <= r; dx++) {
      const bx = (cx+dx+1024) * 4194304;
      for (let dy = -r; dy <= r; dy++) {
        const by = (cy+dy+1024) * 2048;
        for (let dz = -r; dz <= r; dz++) {
          const arr = map.get(bx + by + (cz+dz+1024));
          if (!arr) continue;
          for (let t = 0; t < arr.length; t++) {
            const j = arr[t];
            if (Z[j] !== z) continue;
            const q = points[j];
            const ddx = p[0]-q[0], ddy = p[1]-q[1], ddz = p[2]-q[2];
            if (ddx*ddx + ddy*ddy + ddz*ddz <= best) return true;
          }
        }
      }
    }
    return false;
  };
  return query;
}

/**
 * 从几何反推「该轴**可能**有的旋转阶」，避免盲试 n=2..maxN。
 * 取参考原子 p0（不在轴上），它到同元素原子 q 的距离 d 决定旋转角：
 *   d = 2·r·sin(θ/2)  →  θ = 2·asin(d/(2r))（或补角 2π−θ）
 * 若 θ 是 360/n 的整数倍，则 n 是该轴的可能阶。
 * 无效轴的 d 集合几乎是随机的，反推出的整数 n 很少 → 预筛次数大幅下降。
 */
function candidateOrders(axis, points, Z, tol, maxN) {
  const n = points.length;
  // 参考原子：第一个不在轴上的
  let p0 = null, r = 0, z0 = 0;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const ap = axis[0]*p[0] + axis[1]*p[1] + axis[2]*p[2];
    const r2 = p[0]*p[0] + p[1]*p[1] + p[2]*p[2] - ap*ap;
    if (r2 > 1e-8) { p0 = p; r = Math.sqrt(r2); z0 = Z[i]; break; }
  }
  if (!p0) return [];
  const twoR = 2 * r;
  const orders = new Set();
  // 全扫同元素原子（C60 的 C5 轴只有特定几只原子能反推出正确阶，抽样会漏）。
  // 用 asin 而非「sin 查表」：实测 23 次内层比较比一次 asin 更贵（V8 对 asin 优化好）。
  for (let j = 0; j < n; j++) {
    if (Z[j] !== z0) continue;
    const q = points[j];
    const dx = p0[0]-q[0], dy = p0[1]-q[1], dz = p0[2]-q[2];
    const sv = Math.sqrt(dx*dx + dy*dy + dz*dz) / twoR;
    if (sv > 1) continue;
    const th = 2 * Math.asin(Math.min(1, sv)) * 180 / Math.PI;
    for (const deg of [th, 360 - th]) {
      if (deg < 1e-6) continue;
      const n0 = Math.round(360 / deg);
      if (n0 >= 2 && n0 <= maxN && Math.abs(360/n0 - deg) < 0.6) orders.add(n0);
    }
  }
  return [...orders];
}



/**
 * 弦长索引：同元素原子对的距离（排序），用于 **O(log n) 的轴预筛**。
 * 原理：旋转/镜面保持距离，所以「原子 p 旋转 θ 后的像」必须是同元素原子，
 * 且弦长 |p−q| = 2·r_p·sin(θ/2)（r_p = p 到轴的距离）必然出现在原子对距离集合里。
 * 这是**必要条件**，不会误杀有效轴，但能一次性筛掉绝大多数无效轴。
 */
function buildChordIndex(points, Z) {
  const groups = new Map();          // z -> 升序距离数组
  for (let i = 0; i < points.length; i++) for (let j = i+1; j < points.length; j++) {
    if (Z[i] !== Z[j]) continue;
    const d = len(sub(points[i], points[j]));
    let a = groups.get(Z[i]);
    if (!a) { a = []; groups.set(Z[i], a); }
    a.push(d);
  }
  for (const a of groups.values()) a.sort((x, y) => x - y);
  return (z, d, tol) => {
    const a = groups.get(z);
    if (!a || !a.length) return false;
    let lo = 0, hi = a.length - 1, pos = a.length;
    while (lo <= hi) { const m = (lo+hi) >> 1; if (a[m] >= d - tol) { pos = m; hi = m-1; } else lo = m+1; }
    return pos < a.length && a[pos] <= d + tol;
  };
}

/**
 * 轴级快速预筛（不构造矩阵）：直接用 Rodrigues 公式算采样原子的像。
 * 轴级预筛要跑 ~10 万次，省掉 9 元素矩阵构造与查表可显著提速。
 * @param {'rot'|'mirror'} kind 旋转或镜面（镜面法向 = axis）
 */
/**
 * 该轴上「同一垂直壳层」最多有多少个原子。
 * 几何约束：n 重旋转要求非轴原子的方位角能被 n 等分，所以一个壳层至少要有 n 个原子
 * （2 个原子最多撑起 C2）。缺了这条，近线性分子会被判出荒谬的高重轴 ——
 * 例如弯曲 0.12 Å 的 CO2：O 到轴只有 0.12 Å，22.5° 旋转的弧位移 0.047 Å < tol，
 * 于是 16 重旋转"成立"，被判成 C16v / D16h（三原子分子根本不可能有 16 重轴）。
 * @returns {number} 最大壳层原子数（不含落在轴上的原子）
 */
function maxShellCount(axis, points, tol) {
  const rs = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const ap = axis[0]*p[0] + axis[1]*p[1] + axis[2]*p[2];
    const r2 = p[0]*p[0] + p[1]*p[1] + p[2]*p[2] - ap*ap;
    rs.push(r2 > 1e-8 ? Math.sqrt(r2) : -1);   // -1 = 在轴上，不参与
  }
  let best = 0;
  for (let i = 0; i < rs.length; i++) {
    if (rs[i] < 0) continue;
    let c = 0;
    for (let j = 0; j < rs.length; j++)
      if (rs[j] >= 0 && Math.abs(rs[j] - rs[i]) <= 2 * tol) c++;
    if (c > best) best = c;
  }
  return best;
}

function chordScreen(chords, spherical, axis, angle, kind, points, Z, tol) {
  // 只对「大 + 球形」体系启用：小体系本身只要 1–5 ms；非球形的大团簇（畸变）会因
  // 轴方向偏移被弦长必要条件误杀。球形体系原子多、结构规整，正是耗时所在且风险最低。
  if (!chords || points.length < 40 || !spherical) return true;
  const n = points.length;
  const step = Math.max(1, Math.floor(n / 8));
  for (let i = 0; i < n; i += step) {
    const p = points[i];
    const ap = axis[0]*p[0] + axis[1]*p[1] + axis[2]*p[2];
    // ⚠ 镜面与旋转的弦长公式不同：
    //   镜面（法向 = axis）：|p−q| = 2·|p·n|（沿法向的分量）
    //   旋转：|p−q| = 2·r·sin(θ/2)，r 是**到旋转轴**的垂直距离
    const d = kind === 'mirror'
      ? 2*Math.abs(ap)
      : 2*Math.sqrt(Math.max(0, p[0]*p[0] + p[1]*p[1] + p[2]*p[2] - ap*ap)) * Math.abs(Math.sin(angle/2));
    if (d < 1e-10) continue;                        // 在轴上 / 在镜面内：映到自身
    // 容差放宽到 3×tol：畸变结构（0.02–0.04 Å 扰动）会让弦长偏离，且这只是必要条件筛，
    // 放宽不会引入错误操作（后续 quickAxisCheck + 完整验证才是判据）
    if (!chords(Z[i], d, tol * 3)) return false;
  }
  return true;
}

function quickAxisCheck(axis, angle, kind, points, Z, tol, eqOf, grid) {
  const n = points.length;
  // 只采样 2 个原子：预筛只需排除明显无效的轴，假阳性由 addOp 里的完整验证兜底。
  // 无效轴（占绝大多数）几乎第 1 个原子就失败，采样数与成本近似成正比。
  const step = Math.max(1, Math.floor(n / 8));   // 8 个采样：6 个时假阳性暴增反变慢
  const [ax, ay, az] = axis;
  const c = kind === 'rot' ? Math.cos(angle) : 0;
  const s = kind === 'rot' ? Math.sin(angle) : 0;
  const k1 = kind === 'rot' ? 1 - c : 2;
  for (let i = 0; i < n; i += step) {
    const p = points[i];
    const ap = ax*p[0] + ay*p[1] + az*p[2];
    let qx, qy, qz;
    if (kind === 'rot') {
      // p·c + (a×p)·s + a(a·p)(1−c)
      const cx = ay*p[2] - az*p[1], cy = az*p[0] - ax*p[2], cz = ax*p[1] - ay*p[0];
      qx = p[0]*c + cx*s + ax*ap*k1;
      qy = p[1]*c + cy*s + ay*ap*k1;
      qz = p[2]*c + cz*s + az*ap*k1;
    } else {
      // 镜面：p − 2a(a·p)
      qx = p[0] - 2*ax*ap; qy = p[1] - 2*ay*ap; qz = p[2] - 2*az*ap;
    }
    const q = [qx, qy, qz];
    // 有重合位点（eqOf>=0）时必须逐点校验组内一致性；否则用布尔查询（不分配数组）
    if (grid && !(eqOf && eqOf[i] >= 0)) {
      if (!grid.has(q, Z[i], tol)) return false;
    } else if (grid) {
      const cand = grid(q, Z[i], tol);
      let ok = false;
      for (let t = 0; t < cand.length; t++) {
        const j = cand[t];
        if (eqOf[i] >= 0 && eqOf[j] !== eqOf[i]) continue;
        ok = true; break;
      }
      if (!ok) return false;
    } else {
      let ok = false;
      for (let j = 0; j < n; j++) {
        if (Z[j] !== Z[i]) continue;
        const dx = qx-points[j][0], dy = qy-points[j][1], dz = qz-points[j][2];
        if (dx*dx+dy*dy+dz*dz < tol*tol) { ok = true; break; }
      }
      if (!ok) return false;
    }
  }
  return true;
}

/**
 * 快速预筛：只用少数采样原子验证操作矩阵，明显不合法立即返回 false。
 * 大体系候选轴 × 操作数可达数十万，完整 O(n²) 验证太慢；
 * 取 8 个分散采样原子，任一映不到同元素原子即淘汰。
 */
function quickOpCheck(M, points, Z, tol, eqOf, grid) {
  const n = points.length;
  const step = Math.max(1, Math.floor(n / 8));
  for (let i = 0; i < n; i += step) {
    const q = mv(M, points[i]);
    let ok = false;
    const cand = grid ? grid(q, Z[i], tol) : null;
    const m = cand ? cand.length : n;
    for (let ci = 0; ci < m; ci++) {
      const j = cand ? cand[ci] : ci;
      if (Z[j] !== Z[i]) continue;
      if (eqOf && eqOf[i] >= 0 && eqOf[j] !== eqOf[i]) continue;
      if (len(sub(q, points[j])) < tol) { ok = true; break; }
    }
    if (!ok) return false;
  }
  return true;
}

/**
 * 计算操作矩阵诱导的原子置换签名；不合法返回 null。
 * 这是 libmsym「先找置换、再定操作」的核心：置换相同 = 同一个对称操作。
 */
function mapPermutation(M, points, Z, tol, eqOf, grid) {
  const n = points.length;
  const used = new Uint8Array(n);
  const map = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const q = mv(M, points[i]);
    let found = -1, best = tol;
    const cand = grid ? grid(q, Z[i], tol) : null;
    const m = cand ? cand.length : n;
    for (let ci = 0; ci < m; ci++) {
      const j = cand ? cand[ci] : ci;
      if (used[j] || Z[j] !== Z[i]) continue;
      if (eqOf && eqOf[i] >= 0 && eqOf[j] !== eqOf[i]) continue;
      const d = len(sub(q, points[j]));
      if (d < best) { best = d; found = j; }
    }
    if (found < 0) return null;
    used[found] = 1; map[i] = found;
  }
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) seen[map[i]] = 1;
  for (let j = 0; j < n; j++) if (!seen[j]) return null;
  return Array.from(map).join(',');
}

/**
 * 从点群的操作矩阵提取可视化的**对称元素**（轴 / 镜面 / 反演中心 / 反轴）。
 * 返回去重后的元素列表，供 view 层画 3D 示意。
 *
 * 提取原理：
 *   · 真旋转 R（det=+1）：旋转轴是 R 的特征值 +1 的向量 = R 的反对称部分
 *     a ∝ (R21−R12, R02−R20, R10−R01)；旋转角 θ=acos((trR−1)/2)，阶 n=2π/θ。
 *   · 镜面 σ（det=−1, tr=+1）：法向 n 是 R 的特征值 −1 的向量 = (I−R) 的非零列。
 *   · 反演 i（det=−1, tr=−3）：无方向，只有一个中心点。
 *   · 反轴 S_n（det=−1, 其他 tr）：轴同真旋转的 (R·(−I)) 的反对称部分。
 *
 * @returns {{type:'axis'|'mirror'|'inversion'|'rotoreflection', order:number, dir:number[], power?:number}[]}
 */
/**
 * 操作阶：最小 m（≤24）使 Mᵐ = I。
 * ⚠ 必须用这个而不是 round(360/转角)：C5² 的转角 144° 会算出 round(2.5)=3，
 *   把 C60 的 5 条 C5 轴误标成 C3（面板里曾出现 19 个 C2、15 个 C3）。
 */
function opOrder(M) {
  let P = M;
  for (let m = 1; m <= 24; m++) {
    if (Math.abs(P[0][0] - 1) < 1e-6 && Math.abs(P[1][1] - 1) < 1e-6 && Math.abs(P[2][2] - 1) < 1e-6 &&
        Math.abs(P[0][1]) < 1e-6 && Math.abs(P[1][0]) < 1e-6 && Math.abs(P[0][2]) < 1e-6 &&
        Math.abs(P[2][0]) < 1e-6 && Math.abs(P[1][2]) < 1e-6 && Math.abs(P[2][1]) < 1e-6) return m;
    P = mm(P, M);
  }
  return 0;
}

/** 由 improper 操作旋转部分的转角反推 S_n 的 n：解 360k/n = θ，取最小整数 n */
function improperOrderFromAngle(deg) {
  const t = Math.max(0.5, Math.min(179.5, deg));
  for (let n = 2; n <= 24; n++) {
    for (let k = 1; k <= n; k++) {
      if (Math.abs(360*k/n - t) < 0.5) return n;   // 0.5° 容差足够区分不同 n
    }
  }
  return Math.round(360 / t) || 0;
}

/**
 * 把 symmetryElements() 的输出按「元素类」汇总（不是操作数）：每根轴/每个面只算一次。
 * 用于面板的「对称元素数」与分类开关——与画面实际画出的元素一一对应。
 * @param {{type:string,label:string,order?:number}[]} els
 * @returns {{type:string,label:string,order:number,count:number}[]} 按 order 降序
 */
export function summarizeElements(els) {
  const m = new Map();
  for (const e of (els || [])) {
    const k = `${e.type}|${e.label}`;
    if (!m.has(k)) m.set(k, { type: e.type, label: e.label, order: e.order || 1, count: 0 });
    m.get(k).count++;
  }
  return [...m.values()].sort((a, b) => (b.order - a.order) || a.label.localeCompare(b.label));
}

/**
 * **唯一**的操作分类入口（summarizeOperations 与 symmetryElements 共用）。
 * 早前两处各写一套：summarize 用「操作阶」、symmetryElements 用「转角反推」，
 * 结果 S3（阶 6）在开关里被算进 S6，而画面上却是 S3 —— 出现「不受控制的 S3」。
 *
 * 分类规则：
 *   det>0, tr=3 → E；det>0 其他 → Cn（n = 最小 m 使 Mᵐ=I，避免 C5² 的 144° 算成 3）
 *   det<0, tr=-3 → i（反演，其阶也是 2）
 *   det<0, tr=1 → σ（镜面）
 *   det<0 其他 → Sn（n 由旋转部分转角反推：360k/n=θ 的最小整数解）
 * @returns {{type:string, label:string, order:number}}
 */
export function classifyOperation(M) {
  const d = det3(M);
  const tr = M[0][0] + M[1][1] + M[2][2];
  if (d > 0) {
    if (Math.abs(tr - 3) < 1e-6) return { type: 'E', label: 'E', order: 1 };
    const n = opOrder(M) || 2;
    return { type: 'rotation', label: `C${n}`, order: n };
  }
  if (Math.abs(tr + 3) < 1e-6) return { type: 'inversion', label: 'i', order: 1 };
  if (Math.abs(tr - 1) < 1e-6) return { type: 'mirror', label: 'σ', order: 1 };
  const deg = Math.acos(Math.max(-1, Math.min(1, (tr + 1) / 2))) * 180 / Math.PI;
  const n = improperOrderFromAngle(deg) || 2;
  return { type: 'rotoreflection', label: `S${n}`, order: n };
}

export function symmetryElements(result) {
  if (!result || !Array.isArray(result.operations)) return [];
  const out = [];
  // 去重必须按「方向夹角」而不是坐标取整：同一轴的两个操作（C3 与 C3²）提取出的
  // 方向有浮点噪声，取整会分家（C60 曾因此得到 19 个 C2、15 个 C3）。
  const pushAxis = (type, dir, order, label) => {
    const n = norm(dir);
    if (!n) return;
    const c = (n[0] < -1e-12 || (Math.abs(n[0]) < 1e-12 && n[1] < -1e-12)
      || (Math.abs(n[0]) < 1e-12 && Math.abs(n[1]) < 1e-12 && n[2] < 0)) ? mul(n, -1) : n;
    for (const e of out) {
      // 容差 1e-2（≈0.6°）：轴提取有浮点噪声；对称轴之间最小夹角约 36°，不会误并
      if (e.type === type && e.order === order && Math.abs(Math.abs(dot(e.dir, c)) - 1) < 1e-2) return;
    }
    out.push({ type, dir: c, order, label });
  };
  const axisFrom = (M, improper) => {
    const A = improper ? M.map(r => r.map(x => -x)) : M;   // S_n = C_n · i
    const asym = [A[2][1] - A[1][2], A[0][2] - A[2][0], A[1][0] - A[0][1]];
    if (len(asym) > 1e-6) return asym;
    const S = [[A[0][0]+1, A[0][1], A[0][2]],
               [A[1][0], A[1][1]+1, A[1][2]],
               [A[2][0], A[2][1], A[2][2]+1]];
    let best = [0,0,0], bl = 0;
    for (let j = 0; j < 3; j++) {
      const v = [S[0][j], S[1][j], S[2][j]];
      const L = len(v);
      if (L > bl) { bl = L; best = v; }
    }
    return best;
  };
  for (const M of result.operations) {
    const c = classifyOperation(M);       // ← 唯一分类入口
    if (c.type === 'E') continue;         // 恒等没有可视化元素
    if (c.type === 'inversion') {
      if (!out.some(e => e.type === 'inversion'))
        out.push({ type: 'inversion', dir: [0,0,0], order: 1, label: 'i' });
      continue;
    }
    if (c.type === 'mirror') {
      // 镜面法向 = (I−R) 的非零列
      const C = [[1-M[0][0], -M[0][1], -M[0][2]],
                 [-M[1][0], 1-M[1][1], -M[1][2]],
                 [-M[2][0], -M[2][1], 1-M[2][2]]];
      let best = null, bl = 0;
      for (let j = 0; j < 3; j++) {
        const v = [C[0][j], C[1][j], C[2][j]];
        const L = len(v);
        if (L > bl) { bl = L; best = v; }
      }
      if (best) pushAxis('mirror', best, 1, 'σ');
      continue;
    }
    // 旋转轴 / 反轴
    pushAxis(c.type === 'rotation' ? 'axis' : 'rotoreflection',
      axisFrom(M, c.type !== 'rotation'), c.order, c.label);
  }
  return out;
}

/**
 * 把对称操作矩阵汇总成「类」的计数（用于面板显示「对称操作数」及其构成）。
 * 返回按阶数降序的数组：{ type, order, count, label }
 *
 * ⚠ 操作阶必须用「最小 m 使 Mᵐ=I」求，不能用转角 round(360/deg)：
 *   C5²(144°) 会算成 2、S10³(108°) 会算成 3，把 C60 的类统计全打乱。
 */
export function summarizeOperations(ops) {
  const groups = new Map();
  for (const M of (ops || [])) {
    const c = classifyOperation(M);       // ← 与 symmetryElements 共用同一分类
    const k = `${c.type}:${c.order}`;
    if (!groups.has(k)) groups.set(k, { type: c.type, order: c.order, label: c.label, count: 0 });
    groups.get(k).count++;
  }
  return [...groups.values()].sort((a, b) => (b.order - a.order) || a.label.localeCompare(b.label));
}

/**
 * 按类型过滤对称元素（纯函数，供 view 层与测试共用）。
 * showMap 按**操作标签**（C5 / σ / i / S10 …）给布尔；缺省视为显示。
 * @param {{type:string,label?:string,order:number}[]} els symmetryElements() 的输出
 * @param {Record<string, boolean>} showMap 例：{ 'C5': false, 'σ': true }
 */
export function filterSymmetryElements(els, showMap = {}) {
  return (els || []).filter(el => {
    const key = el.label || (el.type === 'inversion' ? 'i'
      : el.type === 'mirror' ? 'σ'
      : el.type === 'axis' ? `C${el.order}` : `S${el.order}`);
    return showMap[key] !== false;   // 缺省显示
  });
}

/**
 * 对称化：把畸变结构投影到最近的高对称构型（libmsym msymSymmetrizeElements 思路）。
 * 对每个原子，收集它在所有对称操作下的像，取平均后得到对称等价位置，再平均回自身。
 * @returns {{Z:number, xyz:number[]}[]} 对称化后的原子（顺序不变）
 */
export function symmetrize(atoms, result, opts = {}) {
  const list = (atoms || []).filter(a => a && Array.isArray(a.xyz) && a.xyz.length >= 3);
  if (!result || !result.operations || !result.operations.length || !list.length) return list;
  const tol = Number(opts.tolerance ?? result.tolerance ?? 0.05);
  // 去质心（与判定一致）
  const W = list.map(a => massOfZ(a.Z) || 1);
  const sw = W.reduce((s,w) => s+w, 0);
  const center = [0,0,0];
  for (let i = 0; i < list.length; i++)
    for (let d = 0; d < 3; d++) center[d] += W[i]*list[i].xyz[d]/sw;
  const P = list.map(a => sub(a.xyz, center));
  const Z = list.map(a => a.Z);
  // 对每个原子，找它在各操作下的像的位置，求平均
  const acc = P.map(() => [0,0,0]);
  const cnt = P.map(() => 0);
  for (const M of result.operations) for (let i = 0; i < P.length; i++) {
    const q = mv(M, P[i]);
    // 找到 q 对应的原子 j（同元素、最近）
    let best = -1, bd = tol * 4;                 // 对称化可放宽一点（畸变结构）
    for (let j = 0; j < P.length; j++) {
      if (Z[j] !== Z[i]) continue;
      const d = len(sub(q, P[j]));
      if (d < bd) { bd = d; best = j; }
    }
    if (best >= 0) { for (let d = 0; d < 3; d++) acc[best][d] += q[d]; cnt[best]++; }
  }
  const out = P.map((p,i) => {
    const q = cnt[i] ? mul(acc[i], 1/cnt[i]) : p;
    return { Z: Z[i], xyz: add(q, center) };
  });
  // 计算最大校正量
  let maxShift = 0;
  for (let i = 0; i < out.length; i++) maxShift = Math.max(maxShift, len(sub(out[i].xyz, list[i].xyz)));
  out.maxShift = maxShift;
  return out;
}

/**
 * 按点群判定树**直接推导**点群名（不依赖 32 种表 → 覆盖 C5/C7/D5/S10 等非晶体学群）。
 * 输入是已枚举出的全部对称操作。判定树参考标准群论流程 + PySCF/libmsym 的做法。
 *
 * 步骤：
 *   ① 统计真旋转轴（det=+1, 转角=360/n）按轴方向归类，找最高阶 n；
 *   ② 多面体群：球陀螺 + C5 → I/Ih；球陀螺 + C4/C3 → O/Oh 或 T 族；
 *   ③ 主轴族：n 条垂直 C2 → D 族；σv → Cnv；σh → Cnh；S2n → Sn；否则 Cn；
 *   ④ 无主轴：i → Ci；σ → Cs；C1。
 */
export function classifyPointGroupTree(ops, geometry) {
  const E = [], C = [], sig = [], S = [];   // 反演、真旋转轴、镜面法向、反轴
  for (const M of ops) {
    const d = det3(M);
    const tr = M[0][0] + M[1][1] + M[2][2];
    if (d > 0 && Math.abs(tr - 3) < 1e-6) continue;
    if (d < 0 && Math.abs(tr + 3) < 1e-6) { E.push(true); continue; }
    if (d > 0) {
      const deg = Math.acos(Math.max(-1, Math.min(1, (tr-1)/2))) * 180 / Math.PI;
      const n = Math.round(360 / deg);
      if (n >= 2 && Math.abs(360/n - deg) < 1e-2) {
        const dir = axisFromRotation(M, false);
        C.push({ n, dir });
      }
    } else {
      const deg = Math.acos(Math.max(-1, Math.min(1, (tr+1)/2))) * 180 / Math.PI;
      if (Math.abs(deg) < 1e-3) {
        // 镜面法向 = (I−R) 的非零列
        const A = [[1-M[0][0],-M[0][1],-M[0][2]],[-M[1][0],1-M[1][1],-M[1][2]],[-M[2][0],-M[2][1],1-M[2][2]]];
        let best = [0,0,0], bl = 0;
        for (let j = 0; j < 3; j++) { const v=[A[0][j],A[1][j],A[2][j]]; const L=len(v); if (L>bl) {bl=L;best=v;} }
        sig.push(best);
      } else {
        // 反轴 S_n：轴方向 = (−M) 的旋转轴；阶数由转角推
        const dir = axisFromRotation(M, true);
        const n = Math.max(2, Math.round(180 / Math.min(deg, 180-deg)) * 2);
        if (len(dir) > 1e-6) S.push({ dir: norm(dir), deg, order: n });
      }
    }
  }
  const hasInv = E.length > 0, nSig = sig.length;
  // 按方向把同轴旋转归并，取每轴最高阶
  const axes = [];
  for (const c of C) {
    const n = norm(c.dir);
    if (!n) continue;
    const found = axes.find(a => Math.abs(Math.abs(dot(a.dir,n)) - 1) < 1e-2);
    if (found) found.n = Math.max(found.n, c.n);
    else axes.push({ n: c.n, dir: n });
  }
  const maxN = axes.length ? Math.max(...axes.map(a => a.n)) : 1;
  // ⚠ 不再依赖 geometry.spherical：0.02 Å 级畸变就会让惯量本征值差异超过分类阈值，
  //   CH4 畸变结构被判成 asymmetric → 漏掉 Td。直接用**轴结构**判多面体群更稳健：
  //   4 条 C3 轴 = T 族；3 条 C4 轴 + 4 条 C3 = O 族；6 条 C5 = I 族。
  {
    const c5 = axes.filter(a => a.n === 5).length;
    const c4 = axes.filter(a => a.n === 4).length;
    const c3 = axes.filter(a => a.n === 3).length;
    if (c5 >= 6) return { schoenflies: hasInv || nSig ? 'Ih' : 'I', hermann: hasInv || nSig ? 'm-3-5' : '532' };
    if (c4 >= 3 && c3 >= 4) return { schoenflies: hasInv ? 'Oh' : 'O', hermann: hasInv ? 'm-3m' : '432' };
    if (c3 >= 4) {
      // T 族：看有无 σd / i / S4
      const s4 = ops.filter(M => { const d=det3(M),tr=M[0][0]+M[1][1]+M[2][2];
        return d<0 && Math.abs(tr+1)<1e-3; }).length;
      if (nSig >= 6 && s4 >= 3) return { schoenflies: 'Td', hermann: '-43m' };
      if (hasInv) return { schoenflies: 'Th', hermann: 'm-3' };
      return { schoenflies: 'T', hermann: '23' };
    }
  }

  // ③ 主轴族
  if (maxN >= 2) {
    const main = axes.find(a => a.n === maxN).dir;
    // σh：法向 ∥ 主轴
    const sigmaH = sig.some(v => Math.abs(Math.abs(dot(norm(v), main)) - 1) < 1e-3);
    const sigmaV = sig.some(v => Math.abs(dot(norm(v), main)) < 1e-3);
    // 垂直 C2：轴 ⊥ 主轴
    const perpC2 = axes.some(a => a.n === 2 && Math.abs(dot(a.dir, main)) < 1e-3);
    if (perpC2) {
      // D 族：看 σh 与 σd
      if (sigmaH) return { schoenflies: `D${maxN}h`, hermann: `${maxN}/mmm` };
      if (sigmaV) return { schoenflies: `D${maxN}d`, hermann: `-${maxN}m2` };
      return { schoenflies: `D${maxN}`, hermann: `${maxN}22` };
    }
    if (sigmaV) return { schoenflies: `C${maxN}v`, hermann: `${maxN}mm` };
    if (sigmaH) return { schoenflies: `C${maxN}h`, hermann: `${maxN}/m` };
    // libmsym 的 Sn 判据：存在反轴（s != NULL）且无 σv/σh → Sn 族。
    // 反轴阶数 n 由 S_n 的转角决定：S_n 的旋转部分转角 = 360/n；
    // S2= Ci、S4(90°)、S6(60°)、S10(36°)… 对应 schoenflies S{n}。
    if (S.length) {
      // D2d 特例（libmsym determinePointGroup）：主轴 C2 + 反轴方向不平行 → 换反轴为主轴
      if (maxN === 2 && S.some(q => Math.abs(dot(q.dir, main)) < 1 - 1e-2)) {
        const sMain = S.find(q => Math.abs(dot(q.dir, main)) < 1 - 1e-2).dir;
        const sSigV = sig.some(v => Math.abs(dot(norm(v), sMain)) < 1e-3);
        const sSigH = sig.some(v => Math.abs(Math.abs(dot(norm(v), sMain)) - 1) < 1e-3);
        const sC2 = axes.some(a => a.n === 2 && Math.abs(dot(a.dir, sMain)) < 1e-3);
        if (sC2 || sSigV) return { schoenflies: sSigH ? 'D4h' : (sSigV ? 'D2d' : 'D2'),
                                   hermann: sSigH ? '4/mmm' : (sSigV ? '-42m' : '222') };
      }
      const sN = Math.max(...S.map(q => q.order));
      return { schoenflies: `S${sN}`, hermann: `-${sN}` };
    }
    return { schoenflies: `C${maxN}`, hermann: String(maxN) };
  }

  // ④ 低对称
  if (hasInv) return { schoenflies: 'Ci', hermann: '-1' };
  if (nSig >= 1) return { schoenflies: 'Cs', hermann: 'm' };
  return { schoenflies: 'C1', hermann: '1' };
}

/** 从操作矩阵求旋转轴（反对称部分；C2 用 (R+I) 非零列） */
function axisFromRotation(M, improper) {
  const A = improper ? M.map(r => r.map(x => -x)) : M;
  const asym = [A[2][1]-A[1][2], A[0][2]-A[2][0], A[1][0]-A[0][1]];
  if (len(asym) > 1e-6) return asym;
  const S = [[A[0][0]+1,A[0][1],A[0][2]],[A[1][0],A[1][1]+1,A[1][2]],[A[2][0],A[2][1],A[2][2]+1]];
  let best=[0,0,0],bl=0;
  for (let j=0;j<3;j++){const v=[S[0][j],S[1][j],S[2][j]];const L=len(v);if(L>bl){bl=L;best=v;}}
  return best;
}

/**
 * 识别分子 / 团簇的点群。
 * @param {{Z:number, xyz:number[]}[]} atoms 笛卡尔坐标（Å）
 * @param {{tolerance?:number, maxN?:number}} [opts] 距离容差（默认 0.1 Å）、最高旋转重数（默认 8）
 * @returns {{symbol:string, schoenflies:string, hermann:string, nOps:number, operations:number[][][], signature:number[]|null, equivalent:number[][]}|null}
 */
export function analyzePointGroup(atoms, opts = {}) {
  const count0 = (atoms || []).length;
  // libmsym/PySCF：容差随体系尺寸收紧，避免大团簇贪心匹配产生假操作。
  // 用户给定 tolerance 时视为"基准容差"（0.05 Å @ ~20 原子），再按原子数缩放。
  const baseTol = Number(opts.tolerance ?? 0.05);
  const tol = opts.tolerance != null ? baseTol : baseTol / Math.sqrt(1 + count0 / 20);
  // maxN：libmsym 无硬上限（由输入操作的最大阶决定）。这里默认自适应到 16，
  // 显式 maxN 可用到 24；超过 24 的高重轴在分子体系中极罕见，避免枚举爆炸。
  const maxN = Math.max(2, Math.min(24, Math.round(opts.maxN || 16)));
  const list = (atoms || []).filter(a => a && Array.isArray(a.xyz) && a.xyz.length >= 3);
  // 单原子：球对称连续群 K / Kh（libmsym 的 MSYM_POINT_GROUP_TYPE_K/Kh）
  if (list.length === 1) {
    const sym = 'Kh';
    return { symbol: sym, schoenflies: sym, hermann: sym, nOps: 0,
             operations: [], signature: null, equivalent: [[0]], spherical: true, tolerance: tol };
  }
  if (list.length < 2) return null;
  // 双原子：同核 D∞h，异核 C∞v（连续群，先于常规流程返回）
  if (list.length === 2) {
    const sym = list[0].Z === list[1].Z ? 'D∞h' : 'C∞v';
    return { symbol: sym, schoenflies: sym, hermann: sym, nOps: 0,
             operations: [], signature: null, equivalent: [[0],[1]], linear: true, tolerance: tol };
  }

  // 去质心（按质量加权；元素未知时等权）
  const W = list.map(a => massOfZ(a.Z) || 1);
  const sw = W.reduce((s,w) => s+w, 0);
  const center = [0,0,0];
  for (let i = 0; i < list.length; i++)
    for (let d = 0; d < 3; d++) center[d] += W[i] * list[i].xyz[d] / sw;
  const points = list.map(a => sub(a.xyz, center));
  const Z = list.map(a => Number(a.Z) || 0);
  // 几何分类（libmsym eigenvaluesToGeometry 的 7 类）——用于线性判定与高对称群筛选
  const geometry = classifyGeometry(points, W);
  // 球形体系（C60/SF6/CH4 的理想构型）才需要三原子和轴；其余先用轻量轴集跑一遍
  let axes = candidateAxes(points, Z, { triple: geometry && geometry.spherical === true });
  // 等价集（libmsym）：只把**空间几乎重合**的同元素原子归为一组（如 CIF 的重叠位点）；
  // 正常分子的对称等价原子距离很远，不能按距离聚类 —— 否则苯环 6 个 C 被拆成 6 组。
  // 用一个极小的绝对阈值（1e-4 Å）而非 tol，避免误聚类。
  const eqOf = equivalenceSets(Z, points, 1e-4);
  // 空间网格：格子取 max(2·tol, 0.3)，保证 tol 内必在同格或邻格
  const grid = buildGrid(points, Z, Math.max(2 * tol, 0.3));
  const chords = buildChordIndex(points, Z);

  // 线性分子特判（连续群，不在 32 表内）
  const linear = checkLinear(points, Z, tol, axes, geometry);
  if (linear) return { ...linear, geometry, tolerance: tol };

  // 收集所有有效操作
  const ops = [];
  const seenMat = new Set(), seenPerm = new Set();
  const addOp = M => {
    // 点群由"原子置换 + 操作类型"决定：畸变结构下同一对称操作会因轴微偏产生多个近似矩阵，
    // 但置换相同。按置换去重（libmsym permutation 阈值思路）可消除假操作膨胀。
    const k = opKey(M);
    if (seenMat.has(k)) return;
    // 快速预筛：先用少数采样原子淘汰明显无效的矩阵，避免 70 万次完整 O(n²) 验证
    if (!quickOpCheck(M, points, Z, tol, eqOf, grid)) return;
    const perm = mapPermutation(M, points, Z, tol, eqOf, grid);
    if (!perm) return;
    // 同一置换下，det/trace（操作类型）不同也算不同操作（如 C2 与 σh 都交换两原子）
    const d = det3(M);
    const tr = M[0][0] + M[1][1] + M[2][2];
    const typeKey = `${perm}|${d>0?'p':'i'}|${Math.round(tr*100)}`;
    if (seenPerm.has(typeKey)) return;
    seenMat.add(k); seenPerm.add(typeKey); ops.push(M);
  };
  const I = [[1,0,0],[0,1,0],[0,0,1]];
  addOp(I);
  addOp([[-1,0,0],[0,-1,0],[0,0,-1]]);               // 反演
  for (const a of axes) {
    // 轴级预筛：真旋转或镜面（σh）任一成立才保留该轴。
    // ⚠ 必须包含镜面 —— 纯镜面轴没有真旋转，漏检会让 H2O 从 C2v 掉成 C2。
    let axisOK = false;
    // 镜面：法向 = 轴
    if (chordScreen(chords, geometry && geometry.spherical, a, 0, 'mirror', points, Z, tol)
      && quickAxisCheck(a, 0, 'mirror', points, Z, tol, eqOf, grid)) axisOK = true;
    // 旋转：只试「弦长反推出来」的可能阶（无效轴的候选列表通常为空 → 直接跳过）
    if (!axisOK) {
      // 大 + 球形体系才用弦长反推（畸变会让角度偏差超出反推容差，导致漏阶）；
      // 小体系/畸变团簇退回盲试 n=2..maxN（它们本身很快）。
      const useReverse = points.length >= 40 && geometry && geometry.spherical;
      const candN = useReverse ? candidateOrders(a, points, Z, tol, maxN)
                               : Array.from({ length: maxN - 1 }, (_, i) => i + 2);
      // 壳层约束：n ≥ 3 时要求该轴某个垂直壳层至少有 n 个原子（见 maxShellCount 注释）。
      // 只在需要时算一次，避免对每个 n 重复扫描。
      let shell = -1;
      for (const n0 of candN) {
        if (n0 > 2) {
          if (shell < 0) shell = maxShellCount(a, points, tol);
          if (shell < n0) continue;
        }
        const ang = 2*Math.PI/n0;
        if (chordScreen(chords, geometry && geometry.spherical, a, ang, 'rot', points, Z, tol)
          && quickAxisCheck(a, ang, 'rot', points, Z, tol, eqOf, grid)) { axisOK = true; break; }
      }
    }
    if (!axisOK) continue;
    // ⚠ 枚举上限必须按壳层收：n 重旋转要求某个垂直壳层至少有 n 个原子（2 个原子撑不起 C3+）。
    //   否则容差会把"小角度旋转后原子几乎没动"当成高重轴 —— 弯曲 0.12 Å 的 CO2 曾因此判成
    //   C16v/D16h（22.5° 旋转的弧位移 0.047 Å < tol，于是 16 重"成立"）。
    const shellN = Math.max(2, Math.min(maxN, maxShellCount(a, points, tol) || 2));
    for (let n = 2; n <= shellN; n++)
      for (let k = 1; k < n; k++) addOp(rotAxis(a, 2*Math.PI*k/n));
    // 镜面：垂直于 a
    addOp(I.map((row,i) => row.map((x,j) => (i===j ? 1 : 0) - 2*a[i]*a[j])));
    // 旋转反射 S_n^k = C_n^k · σ_h（k 与 n 互质；S4 必须同时取 k=1,3 才是 6 个 S4 操作）
    for (let n = 2; n <= shellN; n++) {
      const sh = I.map((row,i) => row.map((x,j) => (i===j ? 1 : 0) - 2*a[i]*a[j]));
      for (let k = 1; k < n; k++) {
        // gcd(k,n)=1 才是本原 S_n（k 与 n 有公因子会退化成低阶反轴，由别的轴覆盖）
        let g = (x,y) => y ? g(y, x%y) : x;
        if (g(k,n) !== 1) continue;
        addOp(mm(rotAxis(a, 2*Math.PI*k/n), sh));
      }
    }
  }

  const sig = signatureFromOps(ops);
  // v1.21.5：直接用判定树推导点群名（覆盖 C5/C7/D5/S10/Ih 等非晶体学群），
  // 不再靠 32 种晶体学表最近邻（那会把 C60 错配成 Th）。表保留仅供 sig 参考/兼容。
  const best = classifyPointGroupTree(ops, geometry);

  // 等价原子分组（由找到的操作推导）
  const parent = list.map((_,i) => i);
  const find = x => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const union = (a,b) => { const ra=find(a), rb=find(b); if (ra!==rb) parent[rb]=ra; };
  for (const M of ops) for (let i = 0; i < points.length; i++) {
    const q = mv(M, points[i]);
    for (let j = 0; j < points.length; j++)
      if (Z[i] === Z[j] && len(sub(q, points[j])) < tol) { union(i,j); break; }
  }
  const groups = new Map();
  for (let i = 0; i < list.length; i++) {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(i);
  }

  return {
    symbol: best.schoenflies, schoenflies: best.schoenflies, hermann: best.hermann,
    nOps: ops.length, operations: ops, signature: sig,
    equivalent: [...groups.values()], tolerance: tol,
  };
}
