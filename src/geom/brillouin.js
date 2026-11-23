// brillouin.js -- 倒格子与第一布里渊区（Wigner–Seitz，纯函数；不碰 three.js / DOM）
//
// 全模块采用 **2π 约定**：B_i · C_j = 2π δ_ij，B 的单位是 2π/Å。
//   · A = axisMatrix(C)（列 = 三条实空间晶胞向量），A⁻¹ 的**行**就是倒格矢（未乘 2π）。
//   · 所以 reciprocalVectors(C) = 2π · (A⁻¹ 的每一行)。
//   · VASP / QE 的「reciprocal / crystal_b」写的是**分数坐标**（相对 B_i），与 2π 因子无关；
//     而画在三维场景里的 cart = Σ frac_i · B_i 带着 2π/Å 的量纲 —— 见 view/reciprocal_view.js
//     的「示意缩放」，绝不能把倒空间坐标直接当成 Å 与分子画在一起。
//
// 第一布里渊区 = 倒空间里以 Γ=0 为中心的 Wigner–Seitz 原胞：
//   对每个非零倒格矢 G，取半空间 k·G ≤ |G|²/2（即离 Γ 比离 G 更近）。
//   这些半空间的交是一个凸多面体。实现方式是「从一个足够大的立方体出发，逐平面裁剪凸多面体」
//   （Sutherland–Hodgman 推广到 3D：逐面裁剪 + 用交点拼出新的截面）。
//
// 为什么不用 Voronoi / QuickHull：本项目要求零依赖且能在纯 Node 自测里跑，
//   凸半空间裁剪只用向量运算，且能同时给出「每个面对应的 G」（高对称点 / 面心直接可用）。
//   正确性用一个强不变量校验：V(BZ) 必须等于 |det(B)| = (2π)³ / V(cell)。
//
// 参考：Setyawan & Curtarolo, Comput. Mater. Sci. 49 (2010) 299；ASE ase/dft/bz.py 的 BZ 定义。

import { axisMatrix, inv3 } from './linalg.js';
import { cellVolume } from './cell.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const L = len(a); return L > 1e-15 ? mul(a, 1 / L) : [0, 0, 0]; };

/**
 * 三条完整晶胞向量 → 三条倒格矢（**列/行约定与 cellVectors 一致：返回 [B0,B1,B2]，每个是 xyz 向量**）。
 * @param {number[][]} C 三条完整实空间晶胞向量（Å）
 * @param {boolean} [twoPi=true] false 时省略 2π（此时单位是 1/Å）
 * @returns {number[][]|null} 晶胞退化时 null
 */
export function reciprocalVectors(C, twoPi = true) {
  const A = axisMatrix(C);
  const I = inv3(A);
  if (!I) return null;
  const k = twoPi ? 2 * Math.PI : 1;
  return I.map(row => row.map(v => v * k));
}

/** 倒格子原胞体积 |det(B)|；twoPi=true 时应等于 (2π)³ / V(cell) */
export function reciprocalVolume(B) {
  return Math.abs(dot(B[0], cross(B[1], B[2])));
}

/** 分数坐标（相对 B_i）→ 倒空间笛卡尔坐标（2π/Å 或 1/Å，取决于 B 的约定） */
export function fracToK(B, f) {
  return add(add(mul(B[0], f[0]), mul(B[1], f[1])), mul(B[2], f[2]));
}

/**
 * kToFrac 的快版：同一组倒格矢 B 要对多个 k 点反算时，先把 B⁻¹ 求一次。
 * 路径规划里每个高分点都要 kToFrac(B, cart)，原实现每点一次 inv3(axisMatrix(B))。
 * @returns {(k:number[]) => number[]|null}
 */
export function makeKToFrac(B) {
  const I = inv3(axisMatrix(B));
  if (!I) return () => null;
  return (k) => [
    I[0][0] * k[0] + I[0][1] * k[1] + I[0][2] * k[2],
    I[1][0] * k[0] + I[1][1] * k[1] + I[1][2] * k[2],
    I[2][0] * k[0] + I[2][1] * k[1] + I[2][2] * k[2],
  ];
}

/** 倒空间笛卡尔坐标 → 分数坐标（相对 B_i）；多点调用请用 makeKToFrac 复用逆矩阵 */
export function kToFrac(B, k) {
  return makeKToFrac(B)(k);
}

/** 初始立方体：足够大，保证一定包含整个第一布里渊区（R = 2·max|B_i|） */
function initialCube(R) {
  const v = [
    [-R, -R, -R], [R, -R, -R], [R, R, -R], [-R, R, -R],
    [-R, -R, R], [R, -R, R], [R, R, R], [-R, R, R],
  ];
  // 每个面按「从外面看逆时针」给，法向朝外（叉积已核对）
  const faces = [
    [0, 3, 2, 1], [4, 5, 6, 7],   // z = −R / +R
    [0, 4, 7, 3], [1, 2, 6, 5],   // x = −R / +R
    [0, 1, 5, 4], [3, 7, 6, 2],   // y = −R / +R
  ].map(f => ({ v: f }));
  return { verts: v, faces };
}

/** 面的 Newell 法向（凸多边形任意绕序都稳） */
function faceNormal(vs, face) {
  const n = [0, 0, 0];
  for (let i = 0; i < face.length; i++) {
    const a = vs[face[i]], b = vs[face[(i + 1) % face.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

/** 面的重心 */
function faceCenter(vs, face) {
  const c = [0, 0, 0];
  for (const i of face) { c[0] += vs[i][0]; c[1] += vs[i][1]; c[2] += vs[i][2]; }
  return mul(c, 1 / face.length);
}

/** 去掉相邻重复索引（裁剪产生的零长度边） */
function dedupeCycle(ids) {
  const out = [];
  for (const i of ids) if (!out.length || out[out.length - 1] !== i) out.push(i);
  if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
  return out;
}

/**
 * 用一个半空间 k·G ≤ |G|²/2 裁剪凸多面体。
 * @returns {{verts:number[][], faces:{v:number[]}[], changed:boolean}}
 */
function clipHalfSpace(poly, G) {
  const g2 = dot(G, G);
  const d = g2 / 2;
  const eps = 1e-9 * Math.max(1, g2);       // 相对容差，避免 B 很大/很小时误判
  const sd = poly.verts.map(v => dot(v, G) - d);
  const inside = x => x <= eps;

  const verts = poly.verts.slice();
  const seen = new Map();                    // 交点量化 key → 顶点下标（保证共享边只生成一个点）
  const q = 1e-7 * Math.max(1e-9, Math.sqrt(g2));
  const keyOf = p => p.map(x => Math.round(x / q)).join(',');
  const addPoint = (p) => {
    const k = keyOf(p);
    if (seen.has(k)) return seen.get(k);
    const i = verts.length; verts.push(p); seen.set(k, i);
    return i;
  };

  const faces = [];
  const cutPts = [];
  for (const f of poly.faces) {
    const ids = f.v;
    const nf = [];
    for (let j = 0; j < ids.length; j++) {
      const ia = ids[j], ib = ids[(j + 1) % ids.length];
      const inA = inside(sd[ia]), inB = inside(sd[ib]);
      if (inA) nf.push(ia);
      if (inA !== inB) {
        let t = sd[ia] / (sd[ia] - sd[ib]);
        t = Math.max(0, Math.min(1, t));
        const p = add(poly.verts[ia], mul(sub(poly.verts[ib], poly.verts[ia]), t));
        nf.push(addPoint(p));
        cutPts.push(p);
      }
    }
    const clean = dedupeCycle(nf);
    if (clean.length >= 3) faces.push({ v: clean });
  }

  if (cutPts.length >= 3) {
    // 截面：所有交点按围绕 +G 的极角排序（u,v,Ĝ 构成右手系 → 面法向 = +G，朝外）
    const gh = norm(G);
    const tmp = Math.abs(gh[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
    const u = norm(cross(tmp, gh));
    const v = cross(gh, u);
    const org = mul(G, 0.5);                 // 平面上的一点：dot(G/2, G) = |G|²/2
    const uniq = new Map();
    for (const p of cutPts) uniq.set(keyOf(p), p);
    const pts = [...uniq.values()].sort((a, b) => {
      const ra = sub(a, org), rb = sub(b, org);
      return Math.atan2(dot(ra, v), dot(ra, u)) - Math.atan2(dot(rb, v), dot(rb, u));
    });
    if (pts.length >= 3) faces.push({ v: pts.map(addPoint) });
  }
  return { verts, faces, changed: cutPts.length > 0 };
}

/** 顶点去重并重建紧凑的 faces / edges */
function compact(verts, faces, scale) {
  const q = 1e-7 * Math.max(1e-9, scale);
  const key = p => p.map(x => Math.round(x / q)).join(',');
  const map = new Map();
  const V = [];
  const remap = (i) => {
    const k = key(verts[i]);
    if (map.has(k)) return map.get(k);
    const j = V.length; V.push(verts[i]); map.set(k, j); return j;
  };
  const F = [], E = [], edgeSet = new Set();
  for (const f of faces) {
    const ids = dedupeCycle(f.v.map(remap));
    if (ids.length < 3) continue;
    F.push(ids);
    for (let j = 0; j < ids.length; j++) {
      const a = ids[j], b = ids[(j + 1) % ids.length];
      const e = a < b ? `${a},${b}` : `${b},${a}`;
      if (!edgeSet.has(e)) { edgeSet.add(e); E.push(a < b ? [a, b] : [b, a]); }
    }
  }
  return { vertices: V, faces: F, edges: E };
}

/** 凸多面体体积：以原点（Γ，必在内部）为顶点对每个面做三角扇 */
function polyVolume(verts, faces) {
  let V = 0;
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      V += Math.abs(dot(verts[f[0]], cross(verts[f[i]], verts[f[i + 1]]))) / 6;
    }
  }
  return V;
}

/**
 * 生成第一布里渊区。
 * @param {number[][]} C 三条完整晶胞向量（Å）
 * @param {{shell?:number, twoPi?:boolean}} [opts] shell = 倒格矢枚举范围（默认 2，即 n_i ∈ [−2,2]）
 * @returns {{
 *   vertices:number[][], faces:number[][], edges:number[][], faceNormals:number[][],
 *   planes:number[][], B:number[][], volume:number, theoretical:number,
 *   radius:number, faceCenters:number[][], valid:boolean
 * }|null}
 *   faceNormals[i] 是第 i 个面对应的**倒格矢 G**（k = G/2 落在该面中心），
 *   可直接拿来当高对称点的候选；volume 与 theoretical 的相对误差是算法正确性的不变量。
 */
export function firstBZ(C, opts = {}) {
  const shell = Math.max(1, Math.min(3, Math.round(opts.shell || 2)));
  const B = reciprocalVectors(C, opts.twoPi !== false);
  if (!B || cellVolume(C) < 1e-9) return null;

  // ---- 枚举倒格矢 G（排除 0），按长度升序裁剪（近的先裁，数值更稳）----
  const Gs = [];
  for (let i = -shell; i <= shell; i++)
    for (let j = -shell; j <= shell; j++)
      for (let k = -shell; k <= shell; k++) {
        if (!i && !j && !k) continue;
        Gs.push(add(add(mul(B[0], i), mul(B[1], j)), mul(B[2], k)));
      }
  Gs.sort((a, b) => dot(a, a) - dot(b, b));

  const scale = Math.max(...B.map(len));
  let poly = initialCube(2 * scale);
  const planes = [];
  for (const G of Gs) {
    const r = clipHalfSpace(poly, G);
    if (r.changed) planes.push(G);
    poly = r;
    if (!poly.faces.length) return null;
  }

  const { vertices, faces, edges } = compact(poly.verts, poly.faces, scale);
  if (vertices.length < 4 || faces.length < 4) return null;

  // ---- 每个面的 G：由面几何反推（平面 dot(k,n̂)=h ⇒ G = 2h·n̂），与裁剪记录互为校验 ----
  const faceNormals = [], faceCenters = [];
  for (const f of faces) {
    const c = faceCenter(vertices, f);
    let n = norm(faceNormal(vertices, f));
    if (dot(n, c) < 0) n = mul(n, -1);
    const h = Math.max(0, dot(c, n));
    faceNormals.push(mul(n, 2 * h));
    faceCenters.push(mul(n, h));
  }

  const volume = polyVolume(vertices, faces);
  const theoretical = reciprocalVolume(B);
  const radius = Math.max(...vertices.map(len));
  return {
    vertices, faces, edges, faceNormals, faceCenters, planes, B,
    volume, theoretical, radius,
    valid: theoretical > 0 && Math.abs(volume - theoretical) / theoretical < 1e-6,
  };
}

/**
 * 由 BZ 几何给出「不等价」的高对称点候选（面心为主，可加棱中点 / 顶点）。
 * ±k 视为等价（时间反演对称），用第一个非零分量为正作为代表方向。
 * ⚠ 这是**几何推荐**，不是 Setyawan 的标准约定 —— 标准路径见 geom/kpath.js。
 * @returns {{label:string, frac:number[], cart:number[]}[]}
 */
export function geometricHighPoints(bz, opts = {}) {
  if (!bz) return [];
  const withEdges = !!opts.edges, withVertices = !!opts.vertices;
  const raw = bz.faceCenters.slice();
  if (withEdges) for (const [a, b] of bz.edges) raw.push(mul(add(bz.vertices[a], bz.vertices[b]), 0.5));
  if (withVertices) for (const v of bz.vertices) raw.push(v);
  const q = 1e-6 * Math.max(1, bz.radius);
  const seen = new Map();
  const out = [];
  const toFrac = makeKToFrac(bz.B);   // B 固定：逆矩阵只求一次，不在循环里重复
  for (const k of raw) {
    if (len(k) < q) continue;
    const s = canonicalSign(k);
    const key = s.map(x => Math.round(x / q)).join(',');
    if (seen.has(key)) continue;
    seen.set(key, 1);
    const f = toFrac(s);
    if (!f) continue;
    out.push({ label: `P${out.length + 1}`, frac: f, cart: s });
  }
  return out;
}

/** ±k 等价：选第一个非零分量为正的那个 */
function canonicalSign(k) {
  for (const x of k) {
    if (Math.abs(x) > 1e-9) return x > 0 ? k : mul(k, -1);
  }
  return k;
}

/** 只读摘要（GUI 状态栏 / 调试用） */
export function bzSummary(bz) {
  if (!bz) return null;
  return {
    vertices: bz.vertices.length, faces: bz.faces.length, edges: bz.edges.length,
    planes: bz.planes.length, volume: bz.volume, theoretical: bz.theoretical,
    volumeError: bz.theoretical > 0 ? Math.abs(bz.volume - bz.theoretical) / bz.theoretical : Infinity,
    radius: bz.radius, valid: bz.valid,
  };
}
