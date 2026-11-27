// kpath2d.js -- 二维 Bravais 格的 k-path / 二维 BZ（纯函数）
//
// 采用 ASE 的二维 Bravais 约定（OBL / RECT / CRECT / HEX2D / SQR），
// 它是目前最透明、可复现的二维表；不是 layer-group 的完整标准。
// 只处理 c 轴为真空/堆叠方向、a,b 在平面内的层状胞。

import { paramsFromVectors } from './cell.js';
import { reciprocalVectors, fracToK, makeKToFrac } from './brillouin.js';
import { pointLabel } from './hpkot.js';

const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot2 = (a, b) => a[0]*b[0] + a[1]*b[1];
const norm2 = a => Math.hypot(a[0], a[1]);
const add2 = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul2 = (a, s) => [a[0]*s, a[1]*s];

/** 二维 Bravais 分类（按面内 a,b,γ；c 是层方向） */
export function classify2D(C) {
  const p = paramsFromVectors(C);
  if (!p) return { key: null, label: '二维晶胞退化' };
  const a = p.a, b = p.b, gamma = p.gamma;
  const eq = (x, y, t = 0.02) => Math.abs(x - y) <= t * Math.max(1, Math.abs(x), Math.abs(y));
  const ang = (x, y, t = 1.5) => Math.abs(x - y) <= t;
  if (eq(a, b) && (ang(gamma, 120) || ang(gamma, 60))) {
    return { key: 'hex', label: '2D 六角 HEX2D', a, b, gamma };
  }
  if (eq(a, b) && ang(gamma, 90)) {
    return { key: 'square', label: '2D 正方 SQR', a, b, gamma };
  }
  if (ang(gamma, 90)) {
    return { key: 'rect', label: '2D 矩形 RECT', a, b, gamma };
  }
  if (eq(a, b)) {
    return { key: 'crect', label: '2D 心矩形 CRECT', a, b, gamma };
  }
  return { key: 'oblique', label: '2D 斜方 OBL', a, b, gamma };
}

function clipPolygon(poly, g) {
  const d = dot2(g, g) / 2;
  const out = [];
  const inside = p => dot2(p, g) <= d + 1e-9;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const inA = inside(A), inB = inside(B);
    if (inA) out.push(A);
    if (inA !== inB) {
      const den = dot2(sub2(B, A), g);
      if (Math.abs(den) > 1e-14) {
        const t = (d - dot2(A, g)) / den;
        const P = add2(A, mul2(sub2(B, A), Math.max(0, Math.min(1, t))));
        out.push(P);
      }
    }
  }
  return out;
}

function polygonArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

/** 二维第一布里渊区：面内 Wigner-Seitz 多边形 */
export function firstBZ2D(C, opts = {}) {
  // 外部（planKPath2D）已算好 B 时直接复用，避免重复 inv3(axisMatrix(C))
  const B3 = opts.B || reciprocalVectors(C);
  if (!B3) return null;
  const b1 = [B3[0][0], B3[0][1]];
  const b2 = [B3[1][0], B3[1][1]];
  const maxLen = Math.max(norm2(b1), norm2(b2));
  if (!(maxLen > 1e-9)) return null;
  let R = 4 * maxLen;
  let poly = [[-R, -R], [R, -R], [R, R], [-R, R]];
  const shell = Math.max(1, Math.round(opts.shell || 2));
  for (let n1 = -shell; n1 <= shell; n1++) for (let n2 = -shell; n2 <= shell; n2++) {
    if (!n1 && !n2) continue;
    const g = add2(mul2(b1, n1), mul2(b2, n2));
    poly = clipPolygon(poly, g);
    if (poly.length < 3) return null;
  }
  const area = polygonArea(poly);
  const expected = Math.abs(b1[0] * b2[1] - b1[1] * b2[0]);
  const radius = Math.max(...poly.map(norm2));
  const vertices = poly.map(p => [p[0], p[1], 0]);
  const n = vertices.length;
  const faces = [Array.from({ length: n }, (_, i) => i)];
  const edges = Array.from({ length: n }, (_, i) => [i, (i + 1) % n]);
  // 2D 的半空间 G = 2·边中点（Wigner–Seitz 以原点为中心），与 3D bz.planes 同语义。
  // 直接填好，fold_bz 不必再从顶点序重建（顶点序/数值异常会导致平面错）。
  const planes = [];
  for (let i = 0; i < n; i++) {
    const a = vertices[i], b = vertices[(i + 1) % n];
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0];
    if (Math.hypot(m[0], m[1]) > 1e-12) planes.push([2 * m[0], 2 * m[1], 0]);
  }
  return {
    vertices, faces, edges, planes, faceNormals: [[0, 0, 1]],
    faceCenters: [[0, 0, 0]], volume: area, theoretical: expected,
    radius, valid: expected > 0 && Math.abs(area - expected) / expected < 1e-6,
  };
}

function defs2D(key, a, b, gamma) {
  const deg = Math.PI / 180;
  const cg = Math.cos(gamma * deg), sg = Math.sin(gamma * deg);
  if (key === 'hex') return {
    points: { Gamma: [0,0], M: [.5,0], K: [1/3,1/3] },
    path: [['Gamma','M'],['M','K'],['K','Gamma']],
  };
  if (key === 'square') return {
    points: { Gamma: [0,0], M: [.5,.5], X: [0,.5] },
    path: [['M','Gamma'],['Gamma','X'],['X','M']],
  };
  if (key === 'rect') return {
    points: { Gamma: [0,0], X: [.5,0], S: [.5,.5], Y: [0,.5] },
    path: [['Gamma','X'],['X','S'],['S','Y'],['Y','Gamma'],['Gamma','S']],
  };
  if (key === 'crect') {
    const sina2 = Math.sin(gamma / 2 * deg) ** 2;
    const sina = Math.sin(gamma * deg) ** 2;
    const eta = sina2 / sina;
    const xi = eta * cg;
    return {
      points: { Gamma: [0,0], X: [eta,-eta], A1: [.5+xi,.5-xi], Y: [.5,.5] },
      path: [['Gamma','X'],['X','A1'],['A1','Y'],['Y','Gamma']],
    };
  }
  // oblique
  const eta = (1 - a * cg / b) / (2 * sg * sg);
  const nu = .5 - eta * b * cg / a;
  return {
    points: { Gamma: [0,0], Y: [0,.5], H: [eta,1-nu], C: [.5,.5], H1: [1-eta,nu], X: [.5,0] },
    path: [['Gamma','Y'],['Y','H'],['H','C'],['C','H1'],['H1','X'],['X','Gamma']],
  };
}

/**
 * 二维 k-path 规划。
 * @param {number[][]} C 完整晶胞（c 为真空方向）
 */
export function planKPath2D(C, opts = {}) {
  const cls = classify2D(C);
  if (!cls.key) return null;
  // ⚠ 约定适配（v1.21.0 修复 LG006/007/018/022/047 高分点越界）：
  //   ASE 的 2D oblique / crect 表假设**约化胞 γ ≤ 90°**。
  //   2DMatPedia 等来源常给 γ>90°（如 LG007 γ=115.8°），直接套表会让 H/C/H₁、X/A₁ 跑到 BZ 外。
  //   合法基变换 b → −b 把 γ 变成 180°−γ（<90°），BZ 物理不变，表的分数坐标才成立。
  const reduce = cls.gamma > 90 + 1e-6;
  const Cr = reduce ? [C[0], C[1].map(x => -x), C[2]] : C;
  const clsR = reduce ? classify2D(Cr) : cls;
  if (!clsR.key) return null;
  const d = defs2D(clsR.key, clsR.a, clsR.b, clsR.gamma);
  // crect 的常规胞是带心的，BZ 必须用**原胞**的倒格矢；否则面积只有真实值的一半。
  const Cplan = (clsR.key === 'crect')
    ? [[(Cr[0][0]+Cr[1][0])/2, (Cr[0][1]+Cr[1][1])/2, (Cr[0][2]+Cr[1][2])/2],
       [(Cr[1][0]-Cr[0][0])/2, (Cr[1][1]-Cr[0][1])/2, (Cr[1][2]-Cr[0][2])/2],
       Cr[2]]
    : Cr;
  const B = reciprocalVectors(Cplan);         // BZ 几何用约化/原胞的倒格矢（crect 原胞面积=常规胞一半 → BZ 面积 2×）
  const Bcell = reciprocalVectors(C);         // 导出仍反算回**原始晶胞**的倒格矢基
  // crect 的 A₁/X/Y 分数坐标是 ASE 按**常规胞倒格矢**定义的，不能乘原胞 B（会跑出 BZ）。
  // 其它 5 档常规胞=原胞，Bconv 与 B 相同。
  const Bconv = (clsR.key === 'crect') ? reciprocalVectors(Cr) : B;
  if (!B || !Bcell || !Bconv) return null;
  const bz = firstBZ2D(Cplan, { shell: Math.max(1, Math.min(3, Math.round(opts.shell || 2))), B });
  if (!bz) return null;
  const toFracCell = makeKToFrac(Bcell);
  const points = [];
  for (const [key, xy] of Object.entries(d.points)) {
    const fracPrim = [xy[0], xy[1], 0];
    const cart = fracToK(Bconv, fracPrim);
    const f = toFracCell(cart);
    if (!f) return null;             // fracCell 必须反算回原晶胞，失败不静默回退
    points.push({ key, fracPrim, cart, fracCell: f });
  }
  for (const p of points) p.label = pointLabel(p.key);
  const map = new Map(points.map(p => [p.key, p]));
  const segments = [];
  for (const [a, b] of d.path) {
    const A = map.get(a), Bp = map.get(b);
    if (!A || !Bp) continue;
    segments.push({
      from: A.key, to: Bp.key, label: `${A.label}–${Bp.label}`,
      fracPrim: [A.fracPrim, Bp.fracPrim], fracCell: [A.fracCell, Bp.fracCell],
      cart: [A.cart, Bp.cart], length: Math.hypot(...[0,1,2].map(i => Bp.cart[i] - A.cart[i])),
    });
  }
  const flat = [];
  for (const [a, b] of d.path) {
    if (!flat.length) flat.push(a);
    if (b !== flat[flat.length - 1]) flat.push(b);
  }
  return {
    name: opts.name || '', mode: '2d', dim: '2d', lattice: `2d-${cls.key}`,
    latticeLabel: cls.label, bravais: cls.key, variant: null, variantNote: '2D Bravais',
    source: '2D Bravais / ASE special_paths' + (reduce ? '（γ>90° 已按 b→−b 约化）' : ''),
    warnings: [
      '二维模式按 5 种 2D Bravais 约定（ASE special_paths）；不是 80 个 layer group 的完整路径标准。',
      'a、b 必须在二维平面内，c 为真空/堆叠方向；路径只取 kz=0 的平面。',
      ...(reduce ? ['原胞 γ>90°：已用 b→−b 约化到 γ<90° 再套 ASE 表；BZ 形状不变，导出的分数坐标已反算回原晶胞。'] : []),
    ],
    points, path: d.path, segments,
    pathString: flat.map(pointLabel).join('–'),
    primitive: { C, converted: false, note: '二维模式：当前层胞即原胞', bravais: cls.key },
    B, Bcell, bz, bzInfo: {
      vertices: bz.vertices.length, faces: bz.faces.length, edges: bz.edges.length,
      planes: 0, volume: bz.volume, theoretical: bz.theoretical,
      volumeError: Math.abs(bz.volume - bz.theoretical) / bz.theoretical,
      radius: bz.radius, valid: bz.valid,
    },
    nPoints: Math.max(1, Math.round(opts.nPoints || 20)),
    valid: segments.length > 0,
  };
}
