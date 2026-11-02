// symmetry.js -- CIF 对称操作（解析 + 展开）
//
// CIF 里通常只给**不对称单元**（asymmetric unit）的原子，要靠对称操作才能还原整个晶胞。
// 常见标签：
//   loop_ _symmetry_equiv_pos_as_xyz        （旧式，大量老文件仍用它）
//   loop_ _space_group_symop_operation_xyz  （新式）
// 值形如 'x, y, z' / '-x, y+1/2, -z+1/2' / '1/2+x, 1/2-y, -z'（大小写、空格、引号都不固定）。
//
// 本模块只做纯计算，不碰 DOM / three.js：
//   parseSymop(expr)                 → { R:3×3 整数, t:3 分数平移 }，无法识别时返回 null
//   expandSymmetry(atoms, ops, opts) → 应用全部操作 + 去重（特殊位置的等价点会重合）
//   fractToCart / cartToFract        → 与晶胞向量互转（晶胞三行 = a/b/c 向量）

/** 变量 → 列下标 */
const AXIS = { x: 0, y: 1, z: 2 };

/** "1/2" / "-1/2" / "0.5" → 数值；解析失败返回 NaN */
export function parseFraction(tok) {
  const m = /^([+-]?)(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(String(tok).trim());
  if (!m) return NaN;
  const sign = m[1] === '-' ? -1 : 1;
  const num = Number(m[2]);
  const den = m[3] === undefined ? 1 : Number(m[3]);
  if (!den) return NaN;
  return sign * (num / den);
}

/**
 * 解析一条对称操作表达式，例如 "-x, y+1/2, -z+1/2"。
 * 支持：x / -x / 2x（少数文件） / 常数项 1/2、0.5、-1/3，顺序任意（"1/2-y" 与 "-y+1/2" 等价）。
 * @param {string} expr
 * @returns {{R:number[][], t:number[]}|null}
 */
export function parseSymop(expr) {
  if (!expr) return null;
  const s = String(expr).trim().replace(/^['"]|['"]$/g, '').replace(/\s+/g, '');
  if (!s) return null;
  const parts = s.split(',');
  if (parts.length !== 3) return null;
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const t = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    // 在最外层插入 '+', 把 "-y+1/2" 拆成 ["-y", "1/2"]；"x-y" → ["x", "-y"]
    const toks = parts[i].replace(/-/g, '+-').split('+').filter(v => v !== '');
    if (!toks.length) return null;
    for (const tok of toks) {
      const mv = /^([+-]?)(\d*)([xyz])$/i.exec(tok);
      if (mv) {
        const sign = mv[1] === '-' ? -1 : 1;
        const coef = mv[2] === '' ? 1 : Number(mv[2]);
        const k = AXIS[mv[3].toLowerCase()];
        R[i][k] += sign * coef;
        continue;
      }
      const v = parseFraction(tok);
      if (!isFinite(v)) return null;
      t[i] += v;
    }
  }
  return { R, t };
}

/** 两个操作是否等价（用于给操作列表去重） */
function sameOp(a, b) {
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) if (a.R[i][j] !== b.R[i][j]) return false;
    if (Math.abs(a.t[i] - b.t[i]) > 1e-6) return false;
  }
  return true;
}

/**
 * 把一批表达式解析成操作表，自动去重并丢弃无法识别的条目。
 * @param {string[]} exprs
 * @returns {{ops:Array<{R:number[][],t:number[]}>, bad:string[]}}
 */
export function parseSymops(exprs) {
  const ops = [], bad = [];
  for (const e of exprs || []) {
    const op = parseSymop(e);
    if (!op) { bad.push(String(e)); continue; }
    if (!ops.some(o => sameOp(o, op))) ops.push(op);
  }
  return { ops, bad };
}

/** 把分数坐标规约到 [0,1) */
function wrap(v) {
  const x = v % 1;
  return x < 0 ? x + 1 : x;
}

/** 去重用的键：分数坐标按 1e-4 量化后取模，避免浮点误差导致同一位置被判成两个 */
const Q = 10000;
function siteKey(f, Z) {
  const a = Math.round(wrap(f[0]) * Q) % Q;
  const b = Math.round(wrap(f[1]) * Q) % Q;
  const c = Math.round(wrap(f[2]) * Q) % Q;
  return `${Z}|${a}|${b}|${c}`;
}

/**
 * 对一个不对称单元应用全部对称操作。
 * 落在特殊位置（镜面/轴上）的原子会被多个操作映射到同一点 —— 会去重，不会重复计数。
 * @param {Array<{f:number[], Z:number}>} atoms 分数坐标原子
 * @param {Array<{R:number[][], t:number[]}>} ops 对称操作（空 → 原样返回）
 * @param {{maxAtoms?:number}} [opts] 展开后原子数上限（防止异常文件把内存打爆）
 * @returns {{atoms:Array<{f:number[], Z:number}>, ops:number, duplicates:number, capped:boolean}}
 */
export function expandSymmetry(atoms, ops, opts) {
  const list = (ops && ops.length) ? ops : [{ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }];
  const maxAtoms = (opts && opts.maxAtoms) || 20000;
  const out = [];
  const seen = new Set();
  let duplicates = 0, capped = false;

  for (const at of atoms) {
    const f = at.f;
    for (const op of list) {
      const g = [0, 1, 2].map(i => wrap(op.R[i][0] * f[0] + op.R[i][1] * f[1] + op.R[i][2] * f[2] + op.t[i]));
      const key = siteKey(g, at.Z);
      if (seen.has(key)) { duplicates++; continue; }
      if (out.length >= maxAtoms) { capped = true; break; }
      seen.add(key);
      out.push({ f: g, Z: at.Z });
    }
    if (capped) break;
  }
  return { atoms: out, ops: list.length, duplicates, capped };
}

/**
 * 分数坐标 → 笛卡尔：r = fa·C0 + fb·C1 + fc·C2（C_i 为晶胞向量，单位 Å）
 * @param {number[]} f
 * @param {number[][]} cellVec 三行 = a/b/c 向量
 */
export function fractToCart(f, cellVec) {
  return [
    f[0] * cellVec[0][0] + f[1] * cellVec[1][0] + f[2] * cellVec[2][0],
    f[0] * cellVec[0][1] + f[1] * cellVec[1][1] + f[2] * cellVec[2][1],
    f[0] * cellVec[0][2] + f[1] * cellVec[1][2] + f[2] * cellVec[2][2],
  ];
}

/** 3×3 求逆（行主序），奇异时返回 null */
function inv3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!isFinite(det) || Math.abs(det) < 1e-12) return null;
  const s = 1 / det;
  return [
    [A * s, (c * h - b * i) * s, (b * f - c * e) * s],
    [B * s, (a * i - c * g) * s, (c * d - a * f) * s],
    [C * s, (b * g - a * h) * s, (a * e - b * d) * s],
  ];
}

/**
 * 笛卡尔 → 分数：f = r·C⁻¹（C 的三行是晶胞向量）。奇异晶胞返回 null。
 * @param {number[]} r
 * @param {number[][]} cellVec
 */
export function cartToFract(r, cellVec) {
  const inv = inv3(cellVec);
  if (!inv) return null;
  return [
    r[0] * inv[0][0] + r[1] * inv[1][0] + r[2] * inv[2][0],
    r[0] * inv[0][1] + r[1] * inv[1][1] + r[2] * inv[2][1],
    r[0] * inv[0][2] + r[1] * inv[1][2] + r[2] * inv[2][2],
  ];
}
