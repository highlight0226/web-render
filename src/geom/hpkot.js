// hpkot.js -- HPKOT 2017 / SeeK-path 的 Bravais 变体选择、原胞变换与坐标求值
//
// 数据表来自 SeeK-path v2.0.1（MIT License）的 seekpath/hpkot/band_path_data。
// SeeK-path 的 get_path() 先按空间群/晶胞比例选扩展变体（tI1/tI2、mC1…），
// 再用对应变体的 points.txt / path.txt / k_vector_parameters.txt 生成路径。
// 这里把这些数据与分支规则移到浏览器端，保证 14 种 Bravais 格都能走标准路径。

import { HPKOT_DATA } from './hpkot_data.js';
import { paramsFromVectors } from './cell.js';
import { reciprocalVectors } from './brillouin.js';
import { niggliReduce } from './niggli.js';

export const BRAVAIS_VARIANTS = {
  cP: ['cP1', 'cP2'], cF: ['cF1', 'cF2'], cI: ['cI1'],
  tP: ['tP1'], tI: ['tI1', 'tI2'],
  oP: ['oP1'], oF: ['oF1', 'oF2', 'oF3'], oI: ['oI1', 'oI2', 'oI3'],
  oC: ['oC1', 'oC2'], oA: ['oA1', 'oA2'],
  hP: ['hP1', 'hP2'], hR: ['hR1', 'hR2'],
  mP: ['mP1'], mC: ['mC1', 'mC2', 'mC3'],
  aP: ['aP2', 'aP3'],
};

/** 常规胞 → 原胞的 P 矩阵（Table 3；行向量约定与 SeeK-path get_P_matrix 一致） */
export const HPKOT_P = {
  cP: [[1,0,0],[0,1,0],[0,0,1]], tP: [[1,0,0],[0,1,0],[0,0,1]],
  hP: [[1,0,0],[0,1,0],[0,0,1]], oP: [[1,0,0],[0,1,0],[0,0,1]],
  mP: [[1,0,0],[0,1,0],[0,0,1]], aP: [[1,0,0],[0,1,0],[0,0,1]],
  cF: [[0,.5,.5],[.5,0,.5],[.5,.5,0]],
  oF: [[0,.5,.5],[.5,0,.5],[.5,.5,0]],
  cI: [[-.5,.5,.5],[.5,-.5,.5],[.5,.5,-.5]],
  tI: [[-.5,.5,.5],[.5,-.5,.5],[.5,.5,-.5]],
  oI: [[-.5,.5,.5],[.5,-.5,.5],[.5,.5,-.5]],
  hR: [[2/3,-1/3,-1/3],[1/3,1/3,-2/3],[1/3,1/3,1/3]],
  oC: [[.5,.5,0],[-.5,.5,0],[0,0,1]],
  oA: [[0,0,1],[.5,.5,0],[-.5,.5,0]],
  mC: [[.5,-.5,0],[.5,.5,0],[0,0,1]],
};

/** 常规胞 C（行=晶格矢量）→ 原胞（P 的列组合；等价于 SeeK-path 的 (L^T P)^T） */
export function applyPrimitiveTransform(C, bravais) {
  const P = HPKOT_P[bravais] || HPKOT_P.cP;
  const out = [[0,0,0],[0,0,0],[0,0,0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    out[i][j] = P[0][i] * C[0][j] + P[1][i] * C[1][j] + P[2][i] * C[2][j];
  }
  return out;
}

// ---------------------------------------------------------------- 表达式求值
// points.txt / k_vector_parameters.txt 里的公式只含 + - * / 括号、sqrt 和变量名。
function evalExpr(src, env) {
  const s = String(src);
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const ident = () => {
    ws();
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  const factor = () => {
    ws();
    if (s[i] === '+') { i++; return factor(); }
    if (s[i] === '-') { i++; return -factor(); }
    if (s[i] === '(') { i++; const v = expr(); ws(); if (s[i] === ')') i++; return v; }
    const n = /^(?:\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (n) { i += n[0].length; return Number(n[0]); }
    const name = ident();
    if (!name) return 0;
    ws();
    if (s[i] === '(') {
      i++; const v = expr(); ws(); if (s[i] === ')') i++;
      return name === 'sqrt' ? Math.sqrt(v) : (name === 'abs' ? Math.abs(v) : 0);
    }
    return Number(env[name]) || 0;
  };
  const term = () => {
    let v = factor();
    for (;;) {
      ws();
      if (s[i] === '*') { i++; v *= factor(); }
      else if (s[i] === '/') { i++; v /= factor(); }
      else break;
    }
    return v;
  };
  const expr = () => {
    let v = term();
    for (;;) {
      ws();
      if (s[i] === '+') { i++; v += term(); }
      else if (s[i] === '-') { i++; v -= term(); }
      else break;
    }
    return v;
  };
  return expr();
}

function baseEnv(C) {
  const p = paramsFromVectors(C);
  if (!p) return null;
  const r = Math.PI / 180;
  return {
    a: p.a, b: p.b, c: p.c,
    cosalpha: Math.cos(p.alpha * r), cosbeta: Math.cos(p.beta * r), cosgamma: Math.cos(p.gamma * r),
    sinalpha: Math.sin(p.alpha * r), sinbeta: Math.sin(p.beta * r), singamma: Math.sin(p.gamma * r),
    pi: Math.PI,
  };
}

/** 按数据文件顺序求参数（后面的公式可引用前面已算出的参数） */
export function variantParams(variant, C) {
  const d = HPKOT_DATA[variant];
  const env = baseEnv(C);
  if (!d || !env) return null;
  for (const [name, formula] of (d.params || [])) env[name] = evalExpr(formula, env);
  return env;
}

/** 取某个变体的高分点（已求值） */
export function variantPoints(variant, C) {
  const d = HPKOT_DATA[variant];
  const env = variantParams(variant, C);
  if (!d || !env) return [];
  return Object.entries(d.points).map(([key, xyz]) => ({
    key, fracPrim: xyz.map(e => evalExpr(e, env)),
  }));
}

/** 变体路径（flat path.txt 已转成相邻点对） */
export function variantPath(variant) {
  const d = HPKOT_DATA[variant];
  return d ? d.path.map(p => p.slice()) : [];
}

/** 仅用于显示：GAMMA→Γ、SIGMA_0→Σ₀ 等 */
export function pointLabel(key) {
  const k = String(key || '');
  if (k === 'Gamma' || k === 'GAMMA') return 'Γ';
  if (k === 'G') return 'G';
  const greek = { SIGMA: 'Σ', DELTA: 'Δ', LAMBDA: 'Λ' };
  const m = /^([A-Z]+)(?:_?([0-9]+))?$/.exec(k);
  if (!m) return k;
  const base = greek[m[1]] || m[1];
  return base + (m[2] ? [...m[2]].map(d => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]).join('') : '');
}

// ---------------------------------------------------------------- 变体选择
function sgNumber(meta) {
  const n = Number(meta && (meta.number || meta.itNumber));
  return Number.isFinite(n) ? n : null;
}

/** aP：用倒数格夹角符号尝试选 aP2/aP3；失败时按 aP2 并给出提示 */
function selectAP(C) {
  const B0 = reciprocalVectors(C);
  const B2 = B0 && niggliReduce(B0, 1e-5);
  if (!B2) return { variant: 'aP2', warning: '三斜倒数胞 Niggli 约化失败，按 aP2 处理' };
  const C2 = reciprocalVectors(B2);
  const p2 = paramsFromVectors(B2);
  if (!C2 || !p2) return { variant: 'aP2', warning: '三斜约化胞还原失败，按 aP2 处理' };
  const cosOf = p => [Math.cos(p.alpha * Math.PI / 180), Math.cos(p.beta * Math.PI / 180), Math.cos(p.gamma * Math.PI / 180)];
  const c2 = cosOf(p2);
  const cond = [
    Math.abs(p2.b * p2.c * c2[0]),
    Math.abs(p2.c * p2.a * c2[1]),
    Math.abs(p2.a * p2.b * c2[2]),
  ];
  const M2s = [
    [[0,0,1],[1,0,0],[0,1,0]],
    [[0,1,0],[0,0,1],[1,0,0]],
    [[1,0,0],[0,1,0],[0,0,1]],
  ];
  const idx = cond.indexOf(Math.min(...cond));
  const applyRight = (L, M) => [0,1,2].map(i => [0,1,2].map(j =>
    M[0][i] * L[0][j] + M[1][i] * L[1][j] + M[2][i] * L[2][j]));
  const C3 = applyRight(C2, M2s[idx]);
  const p3 = paramsFromVectors(reciprocalVectors(C3));
  if (!p3) return { variant: 'aP2', warning: '三斜 M2 变换后晶胞无效，按 aP2 处理' };
  const c3 = cosOf(p3);
  let M3;
  if (c3[0] > 0 && c3[1] > 0 && c3[2] > 0) M3 = [[1,0,0],[0,1,0],[0,0,1]];
  else if (c3[0] <= 0 && c3[1] <= 0 && c3[2] <= 0) M3 = [[1,0,0],[0,1,0],[0,0,1]];
  else if (c3[0] > 0 && c3[1] <= 0 && c3[2] <= 0) M3 = [[1,0,0],[0,-1,0],[0,0,-1]];
  else if (c3[0] <= 0 && c3[1] > 0 && c3[2] > 0) M3 = [[1,0,0],[0,-1,0],[0,0,-1]];
  else if (c3[0] <= 0 && c3[1] > 0 && c3[2] <= 0) M3 = [[-1,0,0],[0,1,0],[0,0,-1]];
  else if (c3[0] > 0 && c3[1] <= 0 && c3[2] > 0) M3 = [[-1,0,0],[0,1,0],[0,0,-1]];
  else if (c3[0] <= 0 && c3[1] <= 0 && c3[2] > 0) M3 = [[-1,0,0],[0,-1,0],[0,0,1]];
  else if (c3[0] > 0 && c3[1] > 0 && c3[2] <= 0) M3 = [[-1,0,0],[0,-1,0],[0,0,1]];
  else return { variant: 'aP2', warning: '三斜 M3 分支未识别，按 aP2 处理' };
  const C4 = applyRight(C3, M3);
  const p4 = paramsFromVectors(reciprocalVectors(C4));
  if (!p4) return { variant: 'aP2', warning: '三斜 M3 变换后晶胞无效，按 aP2 处理' };
  const c4 = cosOf(p4);
  if (c4.every(x => x <= 1e-10)) return { variant: 'aP2', cell: C4 };
  if (c4.every(x => x >= -1e-10)) return { variant: 'aP3', cell: C4 };
  return { variant: 'aP2', cell: C4, warning: '三斜约化后仍不是全锐/全钝，按 aP2 处理' };
}

/**
 * 按 SeeK-path/**
 * 按 SeeK-path get_path() 的规则选扩展变体。
 * @returns {{variant:string, warning?:string}}
 */
export function selectHpkotVariant(bravais, C, meta) {
  const p = paramsFromVectors(C);
  if (!p) return { variant: BRAVAIS_VARIANTS[bravais]?.[0] || 'cP1' };
  const { a, b, c } = p;
  const beta = p.beta * Math.PI / 180;
  const cb = Math.cos(beta), sb = Math.sin(beta);
  const sg = sgNumber(meta);
  switch (bravais) {
    case 'cP': return { variant: sg && sg >= 195 && sg <= 206 ? 'cP1' : 'cP2' };
    case 'cF': return { variant: sg && sg >= 195 && sg <= 206 ? 'cF1' : 'cF2' };
    case 'cI': return { variant: 'cI1' };
    case 'tP': return { variant: 'tP1' };
    case 'tI': return { variant: c <= a ? 'tI1' : 'tI2' };
    case 'oP': return { variant: 'oP1' };
    case 'oF': {
      const ia = 1/(a*a), ib = 1/(b*b), ic = 1/(c*c);
      if (ia > ib + ic) return { variant: 'oF1' };
      if (ic > ia + ib) return { variant: 'oF2' };
      return { variant: 'oF3' };
    }
    case 'oI': {
      const v = [[c,1,'c'],[b,3,'b'],[a,2,'a']].sort((x,y) => y[0] - x[0]);
      return { variant: 'oI' + v[0][1] };
    }
    case 'oC': return { variant: a <= b ? 'oC1' : 'oC2' };
    case 'oA': return { variant: b <= c ? 'oA1' : 'oA2' };
    case 'hP': {
      const h1 = new Set([143,144,145,146,147,148,149,151,153,157,159,160,161,162,163]);
      return { variant: sg && h1.has(sg) ? 'hP1' : 'hP2' };
    }
    case 'hR': return { variant: Math.sqrt(3)*a <= Math.sqrt(2)*c ? 'hR1' : 'hR2' };
    case 'mP': return { variant: 'mP1' };
    case 'mC': {
      if (b < a * sb) return { variant: 'mC1' };
      const s = -a * cb / c + a * a * sb * sb / (b * b);
      return { variant: s <= 1 ? 'mC2' : 'mC3' };
    }
    case 'aP': return selectAP(C);
    default: return { variant: BRAVAIS_VARIANTS[bravais]?.[0] || 'cP1' };
  }
}
