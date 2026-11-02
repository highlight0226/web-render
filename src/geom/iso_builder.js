// iso_builder.js -- 体数据 → 等值面几何（浏览器端）
//
// 关键约定（与 Python 端 cube_mesh.py 一致）：
//   * MC 在「索引空间」跑：不传 bounds 时 potential 收到原始网格索引、输出也是原始索引。
//     （内部 scale = bounds[1]/dims，默认 bounds=[[0,0,0],dims] → scale 恰为 1。）
//   * potential = vol - iso：MC 抽取的是 potential 的零等值面，即 vol = iso 的面；
//     因此负值 iso 自然得到负相位波瓣（vol = -|iso|），MO 正负相位统一处理。
//   * 索引 → 世界用完整仿射：world = origin + k0*A0 + k1*A1 + k2*A2（兼容非正交轴）。
//   * 按数据着色时，用「着色 cube」自身原点/轴求逆，把世界坐标换回它的索引空间再三线性采样，
//     这样密度网格与 ESP 粗网格分辨率不同也不会偏。

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { marchingCubes } from './marching_cubes.js';
import { inv3, axisMatrix } from './linalg.js';

const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** 把三角形按晶胞精确裁剪（在分数坐标里做，兼容三斜晶胞）。
 *  为什么必须裁：MC 的曲面在定义域边界处是被"截断"的（开口边），而开口边具体落在哪，
 *  取决于边界处用的是哪一层邻点。主网格若覆盖 [0,C]，它在高端用第 n−1 层邻点截断，
 *  而相邻镜像在低端用第 1 层邻点截断 → 两条截断曲线天然错开约一个体素 → 透出背景形成一条白缝。
 *  两端都补幽灵层后，曲面在边界两侧都是"完整"的周期曲面，再统一裁到分数坐标 [0,1]：
 *  每个网格恰好占满自己的晶胞，第 k 格的 x=1 面与第 k+1 格的 x=0 面截出的曲线完全相同 → 严丝合缝。 */
function clipToUnitCell(P, cells, Minv, dims, o) {
  const nTri = cells.length;
  const planes = [];
  for (let k = 0; k < 3; k++) { planes.push([k, 1, 0]); planes.push([k, -1, 1]); }   // k: 轴; s: 符号; c: 常数
  const outP = [];
  const outCells = [];
  const f = [[0, 0, 0], [0, 0, 0]];
  const toFrac = (p, dst) => {
    // Minv·(p−o) 得到的是**索引坐标**（轴向量是「每格步长」），再除以 dims 才是分数坐标
    const dx = p[0] - o[0], dy = p[1] - o[1], dz = p[2] - o[2];
    dst[0] = (Minv[0][0] * dx + Minv[0][1] * dy + Minv[0][2] * dz) / dims[0];
    dst[1] = (Minv[1][0] * dx + Minv[1][1] * dy + Minv[1][2] * dz) / dims[1];
    dst[2] = (Minv[2][0] * dx + Minv[2][1] * dy + Minv[2][2] * dz) / dims[2];
  };
  let poly = [];
  let inp = [];
  for (let t = 0; t < nTri; t++) {
    poly = [0, 1, 2].map(v => {
      const b = cells[t][v] * 3;
      return [P[b], P[b + 1], P[b + 2]];
    });
    let alive = true;
    for (let pi = 0; pi < 6 && alive; pi++) {
      const [k, s, c] = planes[pi];
      inp = poly; poly = [];
      if (!inp.length) { alive = false; break; }
      for (let i = 0; i < inp.length; i++) {
        const A = inp[i], B = inp[(i + 1) % inp.length];
        toFrac(A, f[0]); const dA = s * (f[0][k] - c);
        toFrac(B, f[1]); const dB = s * (f[1][k] - c);
        if (dA >= 0) poly.push(A);
        if ((dA >= 0) !== (dB >= 0)) {
          const u = dA / (dA - dB);
          poly.push([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u]);
        }
      }
      if (poly.length < 3) alive = false;
    }
    if (!alive || poly.length < 3) continue;
    const base = outP.length / 3;
    for (const p of poly) outP.push(p[0], p[1], p[2]);
    for (let i = 1; i + 1 < poly.length; i++) outCells.push([base, base + i, base + i + 1]);
  }
  return { P: new Float32Array(outP), cells: outCells };
}

/** 三线性采样。
 *  wrap=false：索引越界夹紧（单分子 cube 的常规做法）。
 *  wrap=true ：索引按 n 回绕。**周期体系必须用这个**：格点是「N 个点的周期采样」，
 *  裸夹紧会把 k ∈ [n−1, n] 整层都夹成常数 f[n−1]，而正确值是插值到 f[n] ≡ f[0]。
 *  后果就是等值面最后/最前一个体素层的**颜色错误且不连续**（双极色标下看起来"两侧颜色反了"）。 */
function sampleTrilinear(cube, k0, k1, k2, wrap) {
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

/** low → mid → high 三段渐变（t∈[0,1]） */
export function rampRGB(t, low, mid, high) {
  t = clamp01(t);
  let a, b, f;
  if (t < 0.5) { a = low; b = mid; f = t * 2; } else { a = mid; b = high; f = (t - 0.5) * 2; }
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/**
 * 构建等值面。
 * @param cube  几何来源 cube
 * @param iso   等值面值（可正可负）
 * @param opts  { colorCube, lo, hi, ramp:[[r,g,b]x3], autoRange, wrap }
 *   wrap=true：周期体系专用（开启「周期性显示」时）。格点只有 N 个点、步长 A = C/N，
 *   裸网格只覆盖 [0, (N−1)·A]，而 MC 在定义域边界处的曲面是开口截断，截断曲线又取决于
 *   边界用的是哪一层邻点 → 与相邻镜像拼起来必然错开约一个体素（等值面"断开"）。
 *   解法分两步（缺一不可）：
 *     1) 两端各补一层幽灵层（第 −1 层 = 第 N−1 层、第 N 层 = 第 0 层），
 *        让曲面在晶胞两侧都是"完整"的周期曲面（定义域 [−A, C+A]）；
 *     2) 把生成结果按分数坐标 [0,1] 精确裁剪，每个网格恰好占满一个晶胞，
 *        于是第 k 格的 x=C 面与第 k+1 格的 x=0 面截出的曲线完全相同 → 严丝合缝、无重叠无双层。
 * @returns {{geometry, info}}
 */
export function buildIso(cube, iso, opts = {}) {
  const [n0, n1, n2] = cube.dims;
  const vol = cube.vol;
  const s12 = n1 * n2;
  const wrap = !!opts.wrap && n0 > 2 && n1 > 2 && n2 > 2;
  let dn, potential, halo = 0;
  if (wrap) {
    halo = 1;
    dn = [n0 + 2 * halo, n1 + 2 * halo, n2 + 2 * halo];
    const wi = (a, n) => { let t = (a - halo) % n; if (t < 0) t += n; return t; };
    potential = (a0, a1, a2) => vol[wi(a0, n0) * s12 + wi(a1, n1) * n2 + wi(a2, n2)] - iso;
  } else {
    potential = (a0, a1, a2) => vol[a0 * s12 + a1 * n2 + a2] - iso;
    dn = [n0, n1, n2];
  }

  const t0 = performance.now();
  const res = marchingCubes(dn, potential);
  const tMC = performance.now() - t0;

  const pos = res.positions;
  let cells = res.cells;
  const nv = pos.length;
  if (nv === 0) {
    return { geometry: null, info: { nverts: 0, ntri: 0, tmc: tMC } };
  }

  // 索引空间 → 世界坐标（完整仿射）；wrap 时定义域第一格对应分数坐标 −halo
  const M = axisMatrix(cube.axes);
  const o = cube.origin;
  const hx = halo * (M[0][0] + M[0][1] + M[0][2]);
  const hy = halo * (M[1][0] + M[1][1] + M[1][2]);
  const hz = halo * (M[2][0] + M[2][1] + M[2][2]);
  const P = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    const p = pos[i];
    const k0 = p[0], k1 = p[1], k2 = p[2];
    P[i * 3] = o[0] - hx + k0 * M[0][0] + k1 * M[0][1] + k2 * M[0][2];
    P[i * 3 + 1] = o[1] - hy + k0 * M[1][0] + k1 * M[1][1] + k2 * M[1][2];
    P[i * 3 + 2] = o[2] - hz + k0 * M[2][0] + k1 * M[2][1] + k2 * M[2][2];
  }

  // wrap：两端补层后曲面会伸到晶胞外一圈 → 精确裁回 [0,1]（保证镜像之间严格拼合、不重叠）
  let Pout = P;
  if (wrap) {
    const Minv0 = inv3(M);
    if (Minv0) {
      const cl = clipToUnitCell(P, cells, Minv0, [n0, n1, n2], o);
      if (cl.cells.length === 0) {
        return { geometry: null, info: { nverts: 0, ntri: 0, tmc: tMC } };
      }
      Pout = cl.P; cells = cl.cells;
    }
  }

  const idx = new Uint32Array(cells.length * 3);
  for (let i = 0; i < cells.length; i++) {
    idx[i * 3] = cells[i][0];
    idx[i * 3 + 1] = cells[i][1];
    idx[i * 3 + 2] = cells[i][2];
  }

  // 焊接重复顶点：Bourke 式 MC 每个三角面各自吐顶点（9800 个），不焊接的话
  // computeVertexNormals 只能拿到单个三角面的法线 → 棱面感；焊完才是光滑表面，
  // 顶点数也回到与 skimage(Lewiner) 一致的量级（2450）。
  const g0 = new THREE.BufferGeometry();
  g0.setAttribute('position', new THREE.BufferAttribute(Pout, 3));
  g0.setIndex(new THREE.BufferAttribute(idx, 1));
  const g = mergeVertices(g0, 1e-4);
  const PA = g.getAttribute('position').array;
  const nvw = PA.length / 3;

  const info = { nverts: nvw, ntri: g.index.count / 3, tmc: tMC, lo: 0, hi: 1, vmin: 0, vmax: 0, vals: null };

  // ---- 按数据着色（在焊接后的顶点上采样，顶点更少且顶点色自然对齐）----
  const cc = opts.colorCube;
  if (cc) {
    const Minv = inv3(axisMatrix(cc.axes));
    if (Minv) {
      // 周期上色：几何已铺满整晶胞，着色场也必须按周期回绕采样，
      // 否则最后/最前一个体素层会颜色错乱、镜像边界处出现明显色差（双极色标下像"反色"）。
      // 着色 cube 自己没有晶胞信息时不回绕（避免把非周期数据的边缘值绕到另一边）。
      const wrapColor = wrap && cc.hasCell !== false;
      const co = cc.origin;
      const vals = new Float64Array(nvw);
      for (let i = 0; i < nvw; i++) {
        const dx = PA[i * 3] - co[0], dy = PA[i * 3 + 1] - co[1], dz = PA[i * 3 + 2] - co[2];
        const k0 = Minv[0][0] * dx + Minv[0][1] * dy + Minv[0][2] * dz;
        const k1 = Minv[1][0] * dx + Minv[1][1] * dy + Minv[1][2] * dz;
        const k2 = Minv[2][0] * dx + Minv[2][1] * dy + Minv[2][2] * dz;
        vals[i] = sampleTrilinear(cc, k0, k1, k2, wrapColor);
      }
      let lo = opts.lo, hi = opts.hi;
      if (opts.autoRange || lo === undefined || hi === undefined || hi <= lo) {
        lo = percentile(vals, 0.25);
        hi = percentile(vals, 0.75);
      }
      if (hi - lo < 1e-12) hi = lo + 1e-12;
      const ramp = opts.ramp || [[0, 0, 1], [1, 1, 1], [1, 0, 0]];
      const C = new Float32Array(nvw * 3);
      const tmp = new THREE.Color();
      for (let i = 0; i < nvw; i++) {
        const t = (vals[i] - lo) / (hi - lo);
        const rgb = rampRGB(t, ramp[0], ramp[1], ramp[2]);
        // 渐变色是 sRGB 显示值；three 以线性处理顶点色 → 转线性
        tmp.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
        C[i * 3] = tmp.r; C[i * 3 + 1] = tmp.g; C[i * 3 + 2] = tmp.b;
      }
      g.setAttribute('color', new THREE.BufferAttribute(C, 3));
      info.lo = lo; info.hi = hi; info.vals = vals;
      let vmin = Infinity, vmax = -Infinity;
      for (let i = 0; i < nvw; i++) { if (vals[i] < vmin) vmin = vals[i]; if (vals[i] > vmax) vmax = vals[i]; }
      info.vmin = vmin; info.vmax = vmax;
    }
  }

  g.computeVertexNormals();
  // ---- 法线改用「场梯度」----
  // 三角面法线在**切边**处只能看到半侧三角形（另一侧的三角形在相邻镜像的网格里），
  // 于是接缝两侧对同一位置算出的法线不同 → 即使几何严丝合缝，也会看到一道明暗折线。
  // 用场的中心差分梯度算法线：周期模式下 k 与 k+N 采样完全相同，接缝两侧得到**同一个法线** → 折线消失；
  // 顺带也让等值面比三角面法线更光滑。
  const MsrcInv = inv3(M);
  if (MsrcInv) {
    const nvw2 = g.getAttribute('position').count;
    const PA2 = g.getAttribute('position').array;
    const MC = g.getAttribute('normal').array;
    const NB = new Float32Array(nvw2 * 3);
    // 索引空间采样：周期 → 回绕；非周期 → 夹紧
    const at = (i, j, k) => {
      if (wrap) {
        i = ((i % n0) + n0) % n0; j = ((j % n1) + n1) % n1; k = ((k % n2) + n2) % n2;
      } else {
        i = i < 0 ? 0 : (i > n0 - 1 ? n0 - 1 : i);
        j = j < 0 ? 0 : (j > n1 - 1 ? n1 - 1 : j);
        k = k < 0 ? 0 : (k > n2 - 1 ? n2 - 1 : k);
      }
      return vol[i * s12 + j * n2 + k];
    };
    for (let i = 0; i < nvw2; i++) {
      const dx = PA2[i * 3] - o[0], dy = PA2[i * 3 + 1] - o[1], dz = PA2[i * 3 + 2] - o[2];
      const k0 = MsrcInv[0][0] * dx + MsrcInv[0][1] * dy + MsrcInv[0][2] * dz;
      const k1 = MsrcInv[1][0] * dx + MsrcInv[1][1] * dy + MsrcInv[1][2] * dz;
      const k2 = MsrcInv[2][0] * dx + MsrcInv[2][1] * dy + MsrcInv[2][2] * dz;
      const a0 = Math.round(k0), a1 = Math.round(k1), a2 = Math.round(k2);
      const g0 = 0.5 * (at(a0 + 1, a1, a2) - at(a0 - 1, a1, a2));
      const g1 = 0.5 * (at(a0, a1 + 1, a2) - at(a0, a1 - 1, a2));
      const g2 = 0.5 * (at(a0, a1, a2 + 1) - at(a0, a1, a2 - 1));
      // 世界系梯度 = (M⁻¹)ᵀ · g_k
      const nx = MsrcInv[0][0] * g0 + MsrcInv[1][0] * g1 + MsrcInv[2][0] * g2;
      const ny = MsrcInv[0][1] * g0 + MsrcInv[1][1] * g1 + MsrcInv[2][1] * g2;
      const nz = MsrcInv[0][2] * g0 + MsrcInv[1][2] * g1 + MsrcInv[2][2] * g2;
      const L = Math.hypot(nx, ny, nz);
      if (L < 1e-20) { NB[i * 3] = MC[i * 3]; NB[i * 3 + 1] = MC[i * 3 + 1]; NB[i * 3 + 2] = MC[i * 3 + 2]; }
      else { NB[i * 3] = nx / L; NB[i * 3 + 1] = ny / L; NB[i * 3 + 2] = nz / L; }
    }
    // 与三角面法线对一下朝向（梯度指向数值增大方向，可能与绕序相反）→ 整体翻或不翻
    let sgn = 0;
    const step = Math.max(1, Math.floor(nvw2 / 500));
    for (let i = 0; i < nvw2; i += step) sgn += NB[i * 3] * MC[i * 3] + NB[i * 3 + 1] * MC[i * 3 + 1] + NB[i * 3 + 2] * MC[i * 3 + 2];
    if (sgn < 0) for (let i = 0; i < NB.length; i++) NB[i] = -NB[i];
    g.setAttribute('normal', new THREE.BufferAttribute(NB, 3));
  }
  g.computeBoundingSphere();
  return { geometry: g, info };
}

/** 分位数（对外暴露，便于不重跑 MC 就重算 lo/hi） */
export function percentile(arr, q) {
  const s = Array.from(arr).sort((x, y) => x - y);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (i - lo);
}

/**
 * 只重刷顶点色（不重跑 marching cubes）：改色标/值范围时用。
 * @param vals 每个顶点在着色 cube 上的采样值
 */
export function applyVertexColors(geometry, vals, lo, hi, ramp) {
  if (!vals) return;
  if (hi - lo < 1e-12) hi = lo + 1e-12;
  const n = vals.length;
  const C = new Float32Array(n * 3);
  const tmp = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const rgb = rampRGB((vals[i] - lo) / (hi - lo), ramp[0], ramp[1], ramp[2]);
    tmp.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
    C[i * 3] = tmp.r; C[i * 3 + 1] = tmp.g; C[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geometry.getAttribute('color').needsUpdate = true;
}
