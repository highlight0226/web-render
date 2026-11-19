// kpath.js -- 能带 k-path 规划（纯函数；不碰 three.js / DOM）
//
// 数据来源：**Setyawan & Curtarolo, Comput. Mater. Sci. 49 (2010) 299–312** 的标准高对称点/路径，
// 数值按本机 ASE `ase/dft/kpoints.py::sc_special_points` 与 `ase/lattice/__init__.py` 的
// Bravais 变体定义逐项核对（字段名、分段逗号、点坐标）。
//
// ⚠ 三条必须讲清楚的能力边界（不要假装都能做）：
//   1) 标准路径只覆盖 **6 种格型**：cP / cF / cI / tP / oP / hP（最常见的一类）。
//      其余 8 种（tI、oI/oF/oC、mP/mC、hR、aP …）的高对称点依赖边长比/角度的分支参数
//      （Setyawan 的 η/ζ/δ/φ/ψ 等）且**要求晶胞已按标准设定标准化**；本版不猜，
//      明确回落到「几何推荐」并提示用 SeeK-path / AFLOW 生成标准路径。
//   2) 高分点的分数坐标定义在**原胞（primitive）倒格矢基**上。用户给的常是常规胞（如 fcc 的
//      立方胞），所以这里会按格心把常规胞转成原胞再求倒格矢；导出到 VASP 时再反算回
//      **当前晶胞**的倒格矢分数坐标（KPOINTS 用的就是 POSCAR 那个胞），否则点全错位。
//   3) 空间群判定来自 moyo/spglib（原子坐标 + 对称操作枚举）。这里只用其空间群/Bravais 结果
//      选标准路径表；不再从晶胞参数猜空间群。文件声明只作为降级输入。
//
// 「几何推荐」= 取第一布里渊区各不等价面心，做 Γ→面心的径向线段。仅用于快速预览 /
// 自定义能带取样，**不是标准约定**，不能与文献的 band path 直接对比。

import { paramsFromVectors, cellVolume } from './cell.js';
import { classifyCell, declaredSystemKey, CRYSTAL_SYSTEMS } from './crystal.js';
import { firstBZ, reciprocalVectors, fracToK, kToFrac, geometricHighPoints, bzSummary } from './brillouin.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/** 6 种标准格：路径字符串与高分点（分数坐标，相对**原胞**倒格矢） */
export const KPATH_LATTICES = {
  cub: {
    label: '简单立方 cP (CUB)', system: 'cubic', centering: 'P',
    path: 'GXMGRX,MR',
    points: { G: [0, 0, 0], X: [0, .5, 0], M: [.5, .5, 0], R: [.5, .5, .5] },
  },
  fcc: {
    label: '面心立方 cF (FCC)', system: 'cubic', centering: 'F',
    path: 'GXWKGLUWLK,UX',
    points: {
      G: [0, 0, 0], X: [.5, 0, .5], W: [.5, .25, .75], K: [3 / 8, 3 / 8, 3 / 4],
      L: [.5, .5, .5], U: [5 / 8, .25, 5 / 8],
    },
  },
  bcc: {
    label: '体心立方 cI (BCC)', system: 'cubic', centering: 'I',
    path: 'GHNGPH,PN',
    points: { G: [0, 0, 0], H: [.5, -.5, .5], N: [0, 0, .5], P: [.25, .25, .25] },
  },
  tet: {
    label: '简单四方 tP (TET)', system: 'tetragonal', centering: 'P',
    path: 'GXMGZRAZ,XR,MA',
    points: {
      G: [0, 0, 0], A: [.5, .5, .5], M: [.5, .5, 0], R: [0, .5, .5],
      X: [0, .5, 0], Z: [0, 0, .5],
    },
  },
  orc: {
    label: '简单正交 oP (ORC)', system: 'orthorhombic', centering: 'P',
    path: 'GXSYGZURTZ,YT,UX,SR',
    points: {
      G: [0, 0, 0], R: [.5, .5, .5], S: [.5, .5, 0], T: [0, .5, .5],
      U: [.5, 0, .5], X: [.5, 0, 0], Y: [0, .5, 0], Z: [0, 0, .5],
    },
  },
  hex: {
    label: '简单六方 hP (HEX)', system: 'hexagonal', centering: 'P',
    path: 'GMKGALHA,LM,KH',
    points: {
      G: [0, 0, 0], A: [0, 0, .5], H: [1 / 3, 1 / 3, .5], K: [1 / 3, 1 / 3, 0],
      L: [.5, 0, .5], M: [.5, 0, 0],
    },
  },
};

/** GUI 下拉用：auto / 6 种标准格 / 几何推荐 */
export const LATTICE_OPTIONS = {
  '自动判定(按晶系+格心)': 'auto',
  ...Object.fromEntries(Object.entries(KPATH_LATTICES).map(([k, v]) => [v.label, k])),
  '几何推荐(非标准，任意晶胞)': 'geometric',
};

/** 内部 key → 显示标签：G 写成 Γ，数字后缀写成下标 */
export function pointLabel(key) {
  if (key === 'G') return 'Γ';
  return key.replace(/([0-9]+)$/, (m) => [...m].map(d => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]).join(''));
}

/** 解析 ASE / Setyawan 的紧凑路径串：'GXMGRX,MR' → [['G','X','M','G','R','X'], ['M','R']] */
export function parseKPath(str) {
  return String(str || '').split(',').map(s => s.match(/[A-Z][a-z0-9]*/g) || []).filter(a => a.length);
}

/**
 * 从 moyo 判定结果 / 文件空间群元数据读出 Bravais 格心字母。
 * 支持 `bravaisClass`（cP/cF/cI/tP/tI/oP/oF/oS/mP/mS/hP/hR/aP）、
 * MS 的 LongName / Centering、CIF 的 H-M 符号。
 */
export function centeringFromMeta(meta) {
  if (!meta) return null;
  const bc = String(meta.bravaisClass || '').trim();
  if (/^[a-z][A-Z]$/.test(bc)) return bc[1];
  const hm = String(meta.hm || '').trim();
  if (hm) {
    const c = hm.charAt(0).toUpperCase();
    if ('PIFCRAB'.includes(c)) return c;         // A/B/C 都归到「底心」，见调用方处理
  }
  const s = String(meta.centering || '').toLowerCase();
  if (s.includes('body')) return 'I';
  if (s.includes('face') || s.includes('all-face')) return 'F';
  if (s.includes('base') || s.includes('side')) return 'C';
  if (s.includes('rhombohedral')) return 'R';
  if (s.includes('primitive')) return 'P';
  return null;
}

/**
 * 自动判定格型：优先用 moyo 判定/文件声明的晶系 + 格心，几何判定只作降级。
 * 只在「能被 6 种标准格覆盖」时返回 key，否则 null（调用方回落几何推荐并说明原因）。
 */
export function detectLattice(C, meta) {
  const geo = classifyCell(C);
  if (geo.invalid) return { key: null, info: geo, centering: null, reason: '晶胞退化' };
  const cent = centeringFromMeta(meta);
  // 优先用 moyo 判定的晶系（或文件声明），几何只做降级/退化检查：
  // 轻微畸变的 DFT 胞不该因为 a/b/c 不严格相等就丢掉已判定的立方/六方路径。
  const declared = declaredSystemKey(meta && meta.system);
  const system = declared || geo.system;
  const info = declared ? { ...geo, system, systemZh: CRYSTAL_SYSTEMS[system].zh } : geo;
  const bad = (reason) => ({ key: null, info, centering: cent, reason });
  switch (system) {
    case 'cubic': {
      if (cent === 'I') return { key: 'bcc', info, centering: cent, source: '判定晶系 + 格心 I' };
      if (cent === 'F') return { key: 'fcc', info, centering: cent, source: '判定晶系 + 格心 F' };
      if (cent && cent !== 'P') return bad(`立方晶胞声明格心 ${cent}，本版标准路径只支持 P/I/F`);
      return { key: 'cub', info, centering: cent || 'P', source: cent ? '判定晶系 + 格心 P' : '判定晶系（未声明格心，按 P 处理）' };
    }
    case 'tetragonal':
      if (cent && cent !== 'P') return bad('体心四方 tI 需分支参数与标准化原胞，本版不生成标准路径');
      return { key: 'tet', info, centering: cent || 'P', source: '判定晶系' };
    case 'orthorhombic':
      if (cent && cent !== 'P') return bad(`正交格心 ${cent}（oI/oF/oC）需标准化原胞，本版不生成标准路径`);
      return { key: 'orc', info, centering: cent || 'P', source: '判定晶系' };
    case 'hexagonal':
      if (cent && cent !== 'P') return bad('R 心六方设置需先转成菱方原胞');
      return { key: 'hex', info, centering: cent || 'P', source: '判定晶系' };
    default:
      return bad(`${info.systemZh}晶系 / 格心 ${cent || '未知'} 不在本版 6 种标准格范围内`);
  }
}

/** 常规胞 → 原胞的线性组合（与 ASE `ase/lattice` 的 _cell() 一致，行=格矢） */
function centeringMap(C, kind) {
  const [A, B, D] = C;
  if (kind === 'F') return [
    mul(add(B, D), .5), mul(add(A, D), .5), mul(add(A, B), .5),
  ];
  if (kind === 'I') return [
    mul(add(add(mul(A, -1), B), D), .5),
    mul(add(add(A, mul(B, -1)), D), .5),
    mul(add(add(A, B), mul(D, -1)), .5),
  ];
  return C;
}

/** 已经传进来的是原胞吗？fcc 原胞 α=60°，bcc 原胞 α=109.47°（a=b=c） */
function isPrimitiveAlready(C, key) {
  const p = paramsFromVectors(C);
  if (!p) return false;
  const eqLen = Math.abs(p.a - p.b) < 1e-6 && Math.abs(p.b - p.c) < 1e-6;
  const eqAng = Math.abs(p.alpha - p.beta) < 1 && Math.abs(p.beta - p.gamma) < 1;
  if (!eqLen || !eqAng) return false;
  const t = key === 'fcc' ? 60 : 109.4712206;
  return Math.abs(p.alpha - t) < 1.0;
}

/**
 * 按格型给出用于倒空间计算的**原胞**。
 * @returns {{C:number[][], converted:boolean, note:string}}
 */
export function primitiveCell(C, key) {
  const def = KPATH_LATTICES[key];
  if (!def || !def.centering || def.centering === 'P') {
    return { C, converted: false, note: '按当前晶胞作原胞（P 格或几何模式）' };
  }
  if (isPrimitiveAlready(C, key)) {
    return { C, converted: false, note: `当前晶胞已是 ${key} 原胞（α≈${paramsFromVectors(C).alpha.toFixed(2)}°），不再转换` };
  }
  const P = centeringMap(C, def.centering);
  return {
    C: P, converted: true,
    note: `已按 ${def.centering} 格心把常规胞转成原胞（${def.label} 的高分点定义在原胞倒格矢基上）`,
  };
}

/**
 * 综合规划：原胞 → 倒格矢 → 第一布里渊区 → 高分点 → 路径线段 → 导出内容。
 * @param {number[][]} C 当前（可能是常规）晶胞的三条完整向量（Å）
 * @param {{
 *   lattice?:string, meta?:object, name?:string, nPoints?:number,
 *   shell?:number, geometricExtra?:boolean
 * }} [opts]
 * @returns {object|null} 晶胞退化时 null
 */
export function planKPath(C, opts = {}) {
  if (!C || C.length !== 3 || cellVolume(C) < 1e-9) return null;
  const requested = opts.lattice || 'auto';
  const meta = opts.meta || null;
  const det = detectLattice(C, meta);
  const warnings = [];
  let key, source;

  if (requested === 'auto') {
    key = det.key; source = det.source || '自动判定';
    if (!key) warnings.push(`自动判定失败：${det.reason} → 回落「几何推荐」。`);
  } else if (requested === 'geometric') {
    key = null; source = '手动指定：几何推荐';
  } else if (KPATH_LATTICES[requested]) {
    key = requested; source = '手动指定';
  } else {
    key = det.key; source = '无效的格型选项，按自动判定';
  }

  const def = key ? KPATH_LATTICES[key] : null;
  if (!def && requested !== 'geometric' && requested !== 'auto') key = null;

  const mode = def ? 'standard' : 'geometric';
  // geometric 模式不猜格心：直接用当前晶胞当原胞
  const prim = def ? primitiveCell(C, key) : { C, converted: false, note: '几何推荐按当前晶胞作原胞' };
  const B = reciprocalVectors(prim.C);                 // 原胞倒格矢（2π/Å）
  const Bcell = reciprocalVectors(C);                 // 当前晶胞倒格矢（导出 VASP 用）
  if (!B || !Bcell) return null;
  const bz = firstBZ(prim.C, { shell: opts.shell || 2 });
  if (!bz) return null;
  if (!bz.valid) warnings.push('布里渊区体积与理论值偏差偏大（可能是极端各向异性晶胞），形状仅供参考');

  // ---- 高分点 ----
  let points, path;
  if (def) {
    points = Object.entries(def.points).map(([k, frac]) => ({ key: k, fracPrim: frac }));
    path = parseKPath(def.path);
    if (key === 'hex' && det.info && det.info.params && det.info.params.gamma < 90) {
      warnings.push('六方 γ=60° 与 γ=120° 是同一格子的两种取法；Setyawan 的 HEX 路径按 γ=120° 定义，'
        + 'γ=60° 时请先确认对称性判定结果与晶胞设定一致。');
    }
    if (det.key && det.key !== key) {
      warnings.push(`自动判定为 ${KPATH_LATTICES[det.key].label}，与手动指定的 ${def.label} 不一致；按手动指定生成。`);
    }
  } else {
    const gp = geometricHighPoints(bz, { edges: !!opts.geometricExtra, vertices: !!opts.geometricExtra });
    points = [{ key: 'G', fracPrim: [0, 0, 0] }, ...gp.map(p => ({ key: p.label, fracPrim: p.frac }))];
    path = gp.map(p => ['G', p.label]);               // 每段都是 Γ→面心的径向线段（段间断开）
    warnings.push('这是**几何推荐路径**：由第一布里渊区不等价面心生成，不是 Setyawan 标准约定；'
      + '可用于快速预览/自定义取样，不能与文献标准能带路径直接对比。');
    warnings.push('如需文献可比的标准路径，请用 SeeK-path / AFLOW 对标准化原胞生成，或手动指定 6 种标准格之一。');
  }

  // ---- 补齐每个点的两种分数坐标与倒空间笛卡尔坐标 ----
  for (const p of points) {
    p.label = pointLabel(p.key);
    p.cart = fracToK(B, p.fracPrim);
    p.fracCell = kToFrac(Bcell, p.cart) || p.fracPrim;
  }
  const map = new Map(points.map(p => [p.key, p]));

  // ---- 展开成分段线段（逗号 = 断开，不连线）----
  const segments = [];
  for (const sec of path) {
    for (let i = 0; i + 1 < sec.length; i++) {
      const a = map.get(sec[i]), b = map.get(sec[i + 1]);
      if (!a || !b) { warnings.push(`路径中的点 ${sec[i]}→${sec[i + 1]} 未定义，已跳过`); continue; }
      segments.push({
        from: a.key, to: b.key, label: `${a.label}–${b.label}`,
        fracPrim: [a.fracPrim, b.fracPrim], fracCell: [a.fracCell, b.fracCell],
        cart: [a.cart, b.cart], length: len(sub(b.cart, a.cart)),
      });
    }
  }
  const pathString = path.map(s => s.map(k => pointLabel(k)).join('–')).join(' | ');
  if (prim.converted) warnings.push(prim.note + '；VASP KPOINTS 已把分数坐标反算回当前（常规）晶胞的倒格矢基。');
  if (!meta || !centeringFromMeta(meta)) {
    warnings.push('文件未提供空间群/格心信息：自动判定按 P（简单）格处理；'
      + '若实际是 I/F/C 心格子，请在「格型」里手动选，否则高分点会错位。');
  }

  return {
    name: opts.name || '', mode, lattice: key, latticeLabel: def ? def.label : '几何推荐',
    source, warnings, points, path, segments, pathString,
    primitive: prim, B, Bcell, bz, bzInfo: bzSummary(bz),
    nPoints: Math.max(1, Math.round(opts.nPoints || 20)),
    valid: segments.length > 0,
  };
}

const f3 = v => v.map(x => (Math.abs(x) < 1e-10 ? 0 : x).toFixed(8)).join('  ');

/** VASP KPOINTS（Line-mode / reciprocal）：坐标相对**当前晶胞**倒格矢，可直接配 POSCAR 使用 */
export function kpathVASP(plan, n) {
  if (!plan || !plan.segments.length) return '';
  const N = Math.max(1, Math.round(n || plan.nPoints || 20));
  // 第 2 行必须是**纯整数**：VASP 用列表式读取这一行，尾随 `! 注释` 在部分版本里会读失败；
  // 而且 `!` 只留给后面每条 k 点行的标签注释（回归脚本也据此数标签行）。
  const head = [
    `k-path ${plan.mode === 'standard' ? plan.latticeLabel : '几何推荐'} for ${plan.name || 'structure'} — 每段 ${N} 点`,
    String(N),
    'Line-mode',
    'reciprocal',
  ].join('\n');
  const body = plan.segments.map(s =>
    `${f3(s.fracCell[0])}   ! ${pointLabel(s.from)}\n${f3(s.fracCell[1])}   ! ${pointLabel(s.to)}`,
  ).join('\n\n');
  return head + '\n' + body + '\n';
}

/** 可读清单：两套分数坐标 + 倒空间笛卡尔坐标 + 路径 + 提醒 */
export function kpathText(plan) {
  if (!plan) return '';
  const L = [];
  L.push(`# k-path 规划：${plan.name || '(未命名)'}   ${plan.latticeLabel}（${plan.mode === 'standard' ? 'Setyawan 2010 标准路径' : '几何推荐，非标准'}）`);
  L.push(`# 来源：${plan.source}`);
  L.push(`# 原胞：${plan.primitive.note}`);
  L.push(`# 布里渊区：${plan.bzInfo.faces} 面 / ${plan.bzInfo.vertices} 顶点 / ${plan.bzInfo.edges} 棱，`
    + `体积 ${plan.bzInfo.volume.toFixed(6)} (2π/Å)³（理论 ${plan.bzInfo.theoretical.toFixed(6)}）`);
  L.push('#');
  L.push('# frac_prim  : 相对原胞倒格矢（标准路径的定义基）');
  L.push('# frac_cell  : 相对当前晶胞倒格矢（VASP KPOINTS / 与 POSCAR 配套）');
  L.push('# cart       : 倒空间笛卡尔坐标，单位 2π/Å');
  L.push('#');
  L.push('# label  frac_prim                    frac_cell                    cart(2π/Å)');
  for (const p of plan.points) L.push(`  ${p.label.padEnd(5)} ${f3(p.fracPrim).padEnd(27)} ${f3(p.fracCell).padEnd(27)} ${f3(p.cart)}`);
  L.push('#');
  L.push(`# 路径：${plan.pathString}`);
  L.push(`# 共 ${plan.segments.length} 条连续线段，段间「|」为断点`);
  for (const w of plan.warnings) L.push('# ⚠ ' + w);
  return L.join('\n') + '\n';
}

/** 机器可读 JSON（含倒格矢、BZ 顶点/面、全部点与线段，便于后续接 SeeK-path 或绘图脚本） */
export function kpathJSON(plan) {
  if (!plan) return '{}';
  return JSON.stringify({
    name: plan.name, mode: plan.mode, lattice: plan.lattice, latticeLabel: plan.latticeLabel,
    pathString: plan.pathString, path: plan.path, warnings: plan.warnings,
    primitive: { vectors: plan.primitive.C, converted: plan.primitive.converted, note: plan.primitive.note },
    reciprocal: plan.B, reciprocalCurrentCell: plan.Bcell,
    bz: {
      vertices: plan.bz.vertices, faces: plan.bz.faces, edges: plan.bz.edges,
      faceNormals: plan.bz.faceNormals, volume: plan.bz.volume, theoretical: plan.bz.theoretical,
    },
    points: plan.points.map(p => ({ label: p.label, key: p.key, fracPrim: p.fracPrim, fracCell: p.fracCell, cart: p.cart })),
    segments: plan.segments.map(s => ({ from: s.from, to: s.to, fracPrim: s.fracPrim, fracCell: s.fracCell, length: s.length })),
  }, null, 2) + '\n';
}
