// crystal.js -- 晶系判定 / 标准取向（纯函数，不碰 three.js、不碰 DOM）
//
// 能力边界（重要，别越界）：
//   * 本模块只从**晶胞参数** (a,b,c,α,β,γ) 判 **7 个晶系 / 晶族**（几何判据）。
//   * **点群 / 空间群不能只靠晶胞参数判定** —— 必须知道原子坐标并枚举对称操作
//     （spglib / FINDSYM 级的工作）。所以这里不做点群；文件里若自带空间群符号
//     （MS xsd 的 SpaceGroup@LongName / CIF 的 _space_group_name_H-M_alt），
//     只作为**只读信息**显示并与几何判定交叉校验，不拿来"算"对称性。
//   * 14 种 Bravais 格还需要格心信息（P/I/F/C/R），单靠三条原胞向量判不出完整格子类型；
//     这是后续 BZ / k-path 阶段要处理的事，不在这里假装能判。
//
// 取向铁律：
//   1) 参数编辑 = 几何形状变化，**绝不整体旋转**（见 cell.js 的 vectorsFromParamsKeep）。
//   2) 「摆正到标准取向」是用户显式触发的一次性动作，且必须**同步重投影原子坐标**，
//      否则晶胞转了、分子没转 → 盒子与分子分离。绝不能混进参数编辑里隐式做。

import { paramsFromVectors, vectorsFromParams, vectorsFromParamsKeep, orientBasis, cellVolume } from './cell.js';
import { axisMatrix, inv3 } from './linalg.js';

export { orientBasis };

/** 7 晶系的中英文名与特征约束（IUCr 常用约定） */
export const CRYSTAL_SYSTEMS = {
  cubic:        { zh: '立方',   en: 'cubic',        feature: 'a=b=c，α=β=γ=90°' },
  tetragonal:   { zh: '四方',   en: 'tetragonal',   feature: 'a=b，α=β=γ=90°' },
  orthorhombic: { zh: '正交',   en: 'orthorhombic', feature: 'α=β=γ=90°（边长任意）' },
  hexagonal:    { zh: '六方',   en: 'hexagonal',    feature: 'a=b，α=β=90°，γ=120°（或 60°）' },
  trigonal:     { zh: '三方(菱方轴)', en: 'trigonal', feature: 'a=b=c，α=β=γ≠90°' },
  monoclinic:   { zh: '单斜',   en: 'monoclinic',   feature: 'α=γ=90°，β≠90°（唯一轴 b）' },
  triclinic:    { zh: '三斜',   en: 'triclinic',    feature: '无约束' },
};

const DEFAULT_TOL = { length: 0.01, angle: 1.0 };

/** 归一化偏差：长度按相对容差、角度按绝对容差；<=1 视为满足 */
function lenDev(x, y, T) {
  return Math.abs(x - y) / (T.length * Math.max(1, Math.abs(x), Math.abs(y)));
}
function angDev(v, w, T) { return Math.abs(v - w) / T.angle; }

/** 当前参数是不是「六方轴」设定（a≈b、α≈β≈90°、γ≈60/120°）。
 *  三方可写成菱方轴（a=b=c、α=β=γ）或六方轴（a=b、γ=120）——后者不能按菱方吸附，
 *  否则 a/b/c 会被压成同一个平均值、角度也被抹平（真实晶胞直接毁掉）。 */
function hasHexagonalAxes(p, T) {
  return constraints('hexagonal', p, T, 'b').every(x => x <= 1);
}

/**
 * 某晶系的全部约束（返回归一化偏差列表）。
 * 注意 IUCr 约定里「a≠b≠c」的 ≠ 是**不必相等**，不是「必须不等」——
 * 所以正交/四方/立方按「约束从多到少」的顺序依次尝试，先命中谁算谁。
 */
function constraints(system, p, T, uniqueAxis) {
  const { a, b, c, alpha, beta, gamma } = p;
  const L = (x, y) => lenDev(x, y, T), A = (v, w) => angDev(v, w, T);
  switch (system) {
    case 'cubic':        return [L(a, b), L(b, c), A(alpha, 90), A(beta, 90), A(gamma, 90)];
    case 'tetragonal':   return [L(a, b), A(alpha, 90), A(beta, 90), A(gamma, 90)];
    case 'orthorhombic': return [A(alpha, 90), A(beta, 90), A(gamma, 90)];
    // 六方 γ=60° 与 120° 是同一格子的两种取法，按当前值就近吸附
    case 'hexagonal':    return [L(a, b), A(alpha, 90), A(beta, 90), A(gamma, gamma >= 90 ? 120 : 60)];
    // 三方可以是菱方轴（a=b=c、α=β=γ）或六方轴（a=b、α=β=90、γ=60/120）；
    // 取两种设定的较小偏差，避免把六方轴三方判成“离三方很远”。
    case 'trigonal': {
      const rh = [L(a, b), L(b, c), A(alpha, beta), A(beta, gamma)];
      const hx = [L(a, b), A(alpha, 90), A(beta, 90), A(gamma, gamma >= 90 ? 120 : 60)];
      const pen = d => d.reduce((s, x) => s + x * x, 0);
      return pen(rh) <= pen(hx) ? rh : hx;
    }
    case 'monoclinic':   return uniqueAxis === 'c'
      ? [A(alpha, 90), A(beta, 90)]            // 非标准设定：唯一轴 c
      : [A(alpha, 90), A(gamma, 90)];          // 标准设定：唯一轴 b
    default:             return [];
  }
}

const NON_TRICLINIC = ['cubic', 'tetragonal', 'orthorhombic', 'hexagonal', 'trigonal', 'monoclinic'];

/**
 * 把文件里自带的晶系名（MS xsd 的 SpaceGroup@System，如 "Orthorhombic"）映射到本模块的键。
 * 只用于和几何判定**交叉校验**并显示，不参与判定本身。
 */
export function declaredSystemKey(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/[\s_-]/g, '');
  if (!s) return null;
  for (const k of NON_TRICLINIC) if (s.startsWith(k)) return k;
  if (s.startsWith('rhombohedral')) return 'trigonal';
  if (s.startsWith('triclinic')) return 'triclinic';
  return null;
}

/**
 * 由空间群 IT 编号判晶系（CIF 往往没有显式 crystal-system 标签，但有 IT 号）。
 * 区间按 International Tables：1–2 三斜、3–15 单斜、16–74 正交、75–142 四方、
 * 143–167 三方、168–194 六方、195–230 立方。
 */
export function systemFromITNumber(raw) {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1 || n > 230) return null;
  if (n <= 2) return 'triclinic';
  if (n <= 15) return 'monoclinic';
  if (n <= 74) return 'orthorhombic';
  if (n <= 142) return 'tetragonal';
  if (n <= 167) return 'trigonal';
  if (n <= 194) return 'hexagonal';
  return 'cubic';
}

/** 对称性由低到高（P1 → 立方）；用于判断“指定目标是否提高了对称性”。 */
export function systemRank(system) {
  return ({ triclinic: 1, monoclinic: 2, orthorhombic: 3,
    trigonal: 4, hexagonal: 4, tetragonal: 5, cubic: 6 })[system] || 0;
}

/**
 * 从用户填写的空间群（IT 编号或 H-M 符号）猜晶系。
 * IT 编号是精确的；H-M 只做**保守启发式**，识别不出来时返回 null，
 * 界面会要求用户再显式选晶系，不假装算出了空间群对称性。
 */
export function systemFromSpaceGroup(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return null;
  const n = systemFromITNumber(s);
  if (n) return n;
  const x = s.toLowerCase().replace(/\s+/g, '');
  if (/m-3|-3m|432|^23$|^i23$/.test(x)) return 'cubic';
  if (x.includes('6')) return 'hexagonal';
  if (x.startsWith('r') || x.includes('-3') || x.includes('3')) return 'trigonal';
  if (x.includes('4')) return 'tetragonal';
  const twos = (x.match(/2/g) || []).length;
  const ms = (x.match(/m/g) || []).length;
  if (twos >= 2 || ms >= 2 || x.includes('mmm')
      || (!x.includes('/') && x.length >= 4 && ms >= 1)) return 'orthorhombic';
  if (twos === 1 || ms === 1 || x.includes('/')) return 'monoclinic';
  if (x === 'p1' || x === '-1' || x === 'p-1') return 'triclinic';
  return null;
}

/**
 * 当前晶胞相对目标晶系的最大归一化偏差（<=tol 即满足约束）。
 * 与 classifyCell 用同一套归一化：长度按相对误差、角度按绝对误差。
 */
export function systemDeviation(C, system, tol) {
  const p = paramsFromVectors(C);
  if (!p || !CRYSTAL_SYSTEMS[system]) return { maxDev: Infinity, penalty: Infinity };
  const T = { ...DEFAULT_TOL, ...(tol || {}) };
  const d = system === 'triclinic' ? [] : constraints(system, p, T, 'b');
  return { maxDev: d.length ? Math.max(...d) : 0,
    penalty: d.reduce((s, x) => s + x * x, 0) };
}

/**
 * 判定晶系。
 * @param {number[][]} C 三条完整晶胞向量（Å）
 * @param {{length?:number, angle?:number}} [tol] length=相对容差(默认 1%)，angle=角度容差(默认 1°)
 * @returns {{
 *   system:string, systemZh:string, feature:string, confidence:'high'|'medium'|'low',
 *   maxDev:number, params:object|null, uniqueAxis:'b'|'c'|null,
 *   nearest:string, nearestZh:string, nearestGap:number, violations:string[], invalid:boolean
 * }}
 */
export function classifyCell(C, tol) {
  const T = { ...DEFAULT_TOL, ...(tol || {}) };
  const p = paramsFromVectors(C);
  const invalid = !p || cellVolume(C) < 1e-9;
  if (invalid) {
    return { system: 'triclinic', systemZh: CRYSTAL_SYSTEMS.triclinic.zh,
      feature: CRYSTAL_SYSTEMS.triclinic.feature, confidence: 'low', maxDev: Infinity,
      params: p || null, uniqueAxis: null, nearest: 'triclinic', nearestZh: '三斜',
      nearestGap: Infinity, violations: ['晶胞退化（零向量 / 三向量共面），无法判定晶系'], invalid: true };
  }
  const { a, b, c, alpha, beta, gamma } = p;
  const A = (v, w) => angDev(v, w, T);

  // ---- 硬判定：约束从强到弱 ----
  let system = null, uniqueAxis = null, devs = null;
  const tryOne = (s, ua) => {
    const d = constraints(s, p, T, ua);
    return d.length && d.every(x => x <= 1) ? d : null;
  };
  // 顺序很关键：cubic ⊂ tetragonal ⊂ orthorhombic，必须先试约束最多的
  for (const s of ['cubic', 'tetragonal', 'orthorhombic', 'hexagonal', 'trigonal']) {
    const d = tryOne(s, 'b');
    if (d) { system = s; devs = d; break; }
  }
  if (!system) {
    // 单斜：标准设定唯一轴 b；也接受唯一轴 c 的非标准设定（并明确报告）
    const db = tryOne('monoclinic', 'b');
    if (db) { system = 'monoclinic'; uniqueAxis = 'b'; devs = db; }
    else {
      const dc = tryOne('monoclinic', 'c');
      if (dc) { system = 'monoclinic'; uniqueAxis = 'c'; devs = dc; }
    }
  }
  if (!system) { system = 'triclinic'; devs = []; }

  // ---- 最接近的晶系（仅用于几何提示；最终晶系以 moyo 判定/文件声明为准）----
  let nearest = 'triclinic', nearestGap = Infinity;
  for (const s of NON_TRICLINIC) {
    for (const ua of (s === 'monoclinic' ? ['b', 'c'] : ['b'])) {
      const d = constraints(s, p, T, ua);
      const pen = d.reduce((acc, x) => acc + x * x, 0);
      if (pen < nearestGap) { nearestGap = pen; nearest = s; }
    }
  }

  const maxDev = devs.length ? Math.max(...devs) : 0;
  const confidence = system === 'triclinic' ? 'low'
    : (maxDev <= 0.25 ? 'high' : maxDev <= 0.75 ? 'medium' : 'low');

  const violations = [];
  if (system === 'triclinic') {
    violations.push(`未满足任何晶系的容差；最接近 ${CRYSTAL_SYSTEMS[nearest].zh}`
      + `（归一化失配 ${nearestGap.toFixed(2)}）—— 仅几何度量提示，请用 moyo 判定空间群`);
  } else if (maxDev > 0.75) {
    violations.push('已接近容差上限，参数略有偏差；请用 moyo 判定空间群确认');
  }
  if (system === 'monoclinic' && uniqueAxis === 'c') {
    violations.push('唯一轴是 c（非标准设定）；晶体学标准设定应为唯一轴 b');
  }
  if (system === 'hexagonal' && gamma < 90) {
    violations.push('γ=60° 与 120° 表示同一六方格子，本判定按当前分支处理');
  }
  // 明确列出偏离直角 / 等长的量，便于用户诊断
  if (system === 'triclinic') {
    if (A(alpha, 90) > 1) violations.push(`α=${alpha.toFixed(2)}° 偏离 90°`);
    if (A(beta, 90) > 1) violations.push(`β=${beta.toFixed(2)}° 偏离 90°`);
    if (A(gamma, 90) > 1) violations.push(`γ=${gamma.toFixed(2)}° 偏离 90°`);
  }

  return {
    system, systemZh: CRYSTAL_SYSTEMS[system].zh, feature: CRYSTAL_SYSTEMS[system].feature,
    confidence, maxDev, params: p, uniqueAxis,
    nearest, nearestZh: CRYSTAL_SYSTEMS[nearest].zh, nearestGap, violations, invalid: false,
  };
}

/** 把参数吸附到某晶系的理想约束（只改数值，不动取向） */
export function idealParams(p, system, uniqueAxis, tol) {
  const T = { ...DEFAULT_TOL, ...(tol || {}) };
  const mean = (...xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const q = { a: p.a, b: p.b, c: p.c, alpha: p.alpha, beta: p.beta, gamma: p.gamma };
  switch (system) {
    case 'cubic': {
      const m = mean(p.a, p.b, p.c);
      q.a = q.b = q.c = m; q.alpha = q.beta = q.gamma = 90; break;
    }
    case 'tetragonal': {
      const m = mean(p.a, p.b); q.a = q.b = m; q.alpha = q.beta = q.gamma = 90; break;
    }
    case 'orthorhombic': q.alpha = q.beta = q.gamma = 90; break;
    case 'hexagonal': {
      const m = mean(p.a, p.b); q.a = q.b = m;
      q.alpha = q.beta = 90; q.gamma = p.gamma >= 90 ? 120 : 60; break;
    }
    case 'trigonal': {
      // 三方有两种合法轴设定：菱方（a=b=c、α=β=γ）或六方轴（a=b、γ=60/120、α=β=90）。
      // 必须先看当前几何是哪一种，绝不能一律按菱方处理。
      if (hasHexagonalAxes(p, T)) {
        const m = mean(p.a, p.b); q.a = q.b = m;
        q.alpha = q.beta = 90; q.gamma = p.gamma >= 90 ? 120 : 60;
      } else {
        const m = mean(p.a, p.b, p.c), t = mean(p.alpha, p.beta, p.gamma);
        q.a = q.b = q.c = m; q.alpha = q.beta = q.gamma = t;
      }
      break;
    }
    case 'monoclinic':
      if (uniqueAxis === 'c') { q.alpha = q.beta = 90; }
      else { q.alpha = q.gamma = 90; }
      break;
    default: break;                       // triclinic：本来就没有约束
  }
  const changes = [];
  for (const k of ['a', 'b', 'c', 'alpha', 'beta', 'gamma']) {
    if (Math.abs(q[k] - p[k]) > 1e-9) changes.push(`${k}: ${p[k].toFixed(3)} → ${q[k].toFixed(3)}`);
  }
  return { params: q, changes };
}

/**
 * 内部工具（无 GUI）：把边长/夹角吸附到该晶系理想值，**保持当前世界朝向**（不动原子）。
 * 新对称性流程不通过界面调用它；保留给纯函数测试与特殊脚本。
 * @param {number[][]} C 当前三条完整晶胞向量
 * @param {string} [system] 目标晶系；不传时取 classifyCell 的判定（三斜则取最接近的晶系）
 * @param {object} [tol] 容差
 * @returns {{C:number[][], params:object, system:string, changes:string[]}|null}
 */
export function snapCellToSystem(C, system, tol) {
  const p = paramsFromVectors(C);
  if (!p) return null;
  const info = classifyCell(C, tol);
  let s = system;
  if (!s || !CRYSTAL_SYSTEMS[s]) {
    s = info.system !== 'triclinic' ? info.system : (info.nearestGap < 9 ? info.nearest : 'triclinic');
  }
  const { params: q, changes } = idealParams(p, s, info.uniqueAxis, tol);
  const Cn = vectorsFromParamsKeep(C, q.a, q.b, q.c, q.alpha, q.beta, q.gamma);
  if (!Cn) return null;
  return { C: Cn, params: q, system: s, changes };
}

/**
 * 「摆正到标准取向」用的规范取向晶胞向量（a 沿 +x、b 在 xy 平面、c 的 z>0）。
 *
 * v1.12.0 修正：默认**只旋转、不改变形状**（a/b/c/角度原样保留）。
 * 「摆正」和「吸附」是两件事 —— 想让晶胞参数也标准化，请先调 snapCellToSystem。
 * @param {object} [opts] { idealize:boolean } 仅测试/特殊用途可显式要求同时吸附参数
 * ⚠ 调用方必须同时用 reprojectAtoms() 重投影原子，否则分子与盒子会分离。
 */
export function standardVectors(C, system, tol, opts) {
  const p = paramsFromVectors(C);
  if (!p) return null;
  const idealize = !!(opts && opts.idealize);
  if (!idealize) return vectorsFromParams(p.a, p.b, p.c, p.alpha, p.beta, p.gamma);
  const info = classifyCell(C, tol);
  const s = system || (info.system !== 'triclinic' ? info.system : info.nearest);
  const { params: q } = idealParams(p, s, info.uniqueAxis, tol);
  return vectorsFromParams(q.a, q.b, q.c, q.alpha, q.beta, q.gamma);
}

/**
 * 晶胞从 C_old 改成 C_new 后，按**分数坐标不变**重投影原子笛卡尔坐标。
 * 这是「摆正到标准取向」时唯一自洽的做法：p − o = M_old·f = M_new·f'，f'=f。
 * 只用于用户显式触发的整体取向变更；普通参数编辑**不要**调用（那会让分子被拉伸）。
 * @returns {object[]} 新的 atoms 数组（不改原对象）
 */
export function reprojectAtoms(atoms, Cold, Cnew, origin) {
  const M1 = axisMatrix(Cold), I1 = inv3(M1);
  if (!I1 || !Cnew || Cnew.length !== 3) return atoms;
  const M2 = axisMatrix(Cnew), o = origin || [0, 0, 0];
  return atoms.map((at) => {
    const d = [at.xyz[0] - o[0], at.xyz[1] - o[1], at.xyz[2] - o[2]];
    const f = [
      I1[0][0] * d[0] + I1[0][1] * d[1] + I1[0][2] * d[2],
      I1[1][0] * d[0] + I1[1][1] * d[1] + I1[1][2] * d[2],
      I1[2][0] * d[0] + I1[2][1] * d[1] + I1[2][2] * d[2],
    ];
    const r = [
      M2[0][0] * f[0] + M2[0][1] * f[1] + M2[0][2] * f[2],
      M2[1][0] * f[0] + M2[1][1] * f[1] + M2[1][2] * f[2],
      M2[2][0] * f[0] + M2[2][1] * f[1] + M2[2][2] * f[2],
    ];
    return { ...at, xyz: [r[0] + o[0], r[1] + o[1], r[2] + o[2]] };
  });
}

/** 两条晶胞的**整体取向差**（度）。只看朝向、不看形状；用于报告「这次改动会转多少度」 */
export function orientationDelta(C1, C2) {
  const E1 = orientBasis(C1), E2 = orientBasis(C2);
  // R = E2 · E1ᵀ；tr(R) 只与两正交基的相对旋转有关
  let tr = 0;
  for (let i = 0; i < 3; i++) {
    for (let k = 0; k < 3; k++) tr += E2[i][k] * E1[i][k];
  }
  const cs = Math.max(-1, Math.min(1, (tr - 1) / 2));
  return Math.acos(cs) * 180 / Math.PI;
}
