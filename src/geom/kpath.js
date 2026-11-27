// kpath.js -- HPKOT 2017 / SeeK-path 标准 k-path 规划（纯函数；不碰 three.js / DOM）
//
// 重写说明（v1.18.0）：放弃原先只覆盖 8 种格型的 Setyawan 手工表，改为数据驱动：
//   1) `hpkot_data.js` 原样收录 SeeK-path v2.0.1 的 29 个扩展变体（points/path/params）；
//   2) `hpkot.js` 按 SeeK-path `get_path()` 的规则选变体（tI1/tI2、oF1/2/3、mC1/2/3…）；
//   3) 本文件负责：moyo 标准常规胞 → HPKOT 原胞 → 倒格矢/BZ → 高分点/线段 → 导出。
//
// 约定：
//   · 高分点 fracPrim 定义在 **HPKOT 原胞**的倒格矢基上；
//   · VASP 导出用 fracCell，反算回用户当前晶胞的倒格矢基；
//   · 几何推荐仍保留，但只在用户显式选「几何推荐」或晶胞无法判定时使用。
//   · 三斜 aP 先对倒数胞做 spglib Niggli 约化，再按 SeeK-path M2/M3 选 aP2/aP3。

import { paramsFromVectors, cellVolume } from './cell.js';
import { classifyCell, declaredSystemKey, CRYSTAL_SYSTEMS } from './crystal.js';
import { firstBZ, reciprocalVectors, fracToK, makeKToFrac, geometricHighPoints, bzSummary } from './brillouin.js';
import {
  BRAVAIS_VARIANTS, HPKOT_P, applyPrimitiveTransform, selectHpkotVariant,
  variantPoints, variantPath, pointLabel,
} from './hpkot.js';

export { pointLabel };
export const KPATH_LATTICES = {
  cub: { bravais: 'cP', label: '简单立方 cP', system: 'cubic' },
  fcc: { bravais: 'cF', label: '面心立方 cF', system: 'cubic' },
  bcc: { bravais: 'cI', label: '体心立方 cI', system: 'cubic' },
  tet: { bravais: 'tP', label: '简单四方 tP', system: 'tetragonal' },
  ti:  { bravais: 'tI', label: '体心四方 tI', system: 'tetragonal' },
  orc: { bravais: 'oP', label: '简单正交 oP', system: 'orthorhombic' },
  of:  { bravais: 'oF', label: '面心正交 oF', system: 'orthorhombic' },
  oi:  { bravais: 'oI', label: '体心正交 oI', system: 'orthorhombic' },
  oc:  { bravais: 'oC', label: 'C 心正交 oC', system: 'orthorhombic' },
  oa:  { bravais: 'oA', label: 'A 心正交 oA', system: 'orthorhombic' },
  hex: { bravais: 'hP', label: '简单六方 hP', system: 'hexagonal' },
  hr:  { bravais: 'hR', label: '菱方 hR', system: 'trigonal' },
  mp:  { bravais: 'mP', label: '简单单斜 mP', system: 'monoclinic' },
  mc:  { bravais: 'mC', label: 'C 心单斜 mC', system: 'monoclinic' },
  ap:  { bravais: 'aP', label: '三斜 aP', system: 'triclinic' },
};

/** GUI 下拉：auto + 14 种 Bravais + 几何推荐 */
export const LATTICE_OPTIONS = {
  '自动判定(按空间群 + Bravais)': 'auto',
  ...Object.fromEntries(Object.entries(KPATH_LATTICES).map(([k, v]) => [`${v.label} (HPKOT)`, k])),
  '几何推荐(非标准，任意晶胞)': 'geometric',
};

/** 兼容旧测试/外部脚本：解析 ASE 风格紧凑路径串（新标准表已不用它） */
export function parseKPath(str) {
  return String(str || '').split(',').map(s => s.match(/[A-Z][a-z0-9]*/g) || []).filter(a => a.length);
}

/** 从 moyo 判定/文件声明读格心；A/B/C 都归到底心 C */
export function centeringFromMeta(meta) {
  if (!meta) return null;
  const bc = String(meta.bravaisClass || '').trim();
  const hm = String(meta.hm || '').trim();
  // spglib/moyo 用 oS 表示 orthorhombic side-centered（A/B/C 三种等价 setting 都归到 oS）。
  // 具体是 A 还是 C 要看 H-M 符号首字母；不能把 oS 当成简单 P 格。
  if (bc === 'oS') {
    const c0 = hm.charAt(0).toUpperCase();
    return 'ABC'.includes(c0) ? c0 : 'C';
  }
  if (/^[a-z][A-Z]$/.test(bc)) return bc[1];
  if (hm) {
    const c = hm.charAt(0).toUpperCase();
    if ('PIFCRAB'.includes(c)) return c;
  }
  const s = String(meta.centering || '').toLowerCase();
  if (s.includes('body')) return 'I';
  if (s.includes('face')) return 'F';
  if (s.includes('base') || s.includes('side')) return 'C';
  if (s.includes('rhombohedral')) return 'R';
  if (s.includes('primitive')) return 'P';
  return null;
}

/**
 * 自动判定 Bravais 格型（14 种全覆盖）。moyo/文件声明优先，几何只做降级。
 * 返回 key 是 KPATH_LATTICES 的键，bravais 是 HPKOT 两字母类。
 */
export function detectLattice(C, meta) {
  const geo = classifyCell(C);
  if (geo.invalid) return { key: null, info: geo, centering: null, bravais: null, reason: '晶胞退化' };
  const cent = centeringFromMeta(meta);
  const declared = declaredSystemKey(meta && meta.system);
  const system = declared || geo.system;
  const info = declared ? { ...geo, system, systemZh: CRYSTAL_SYSTEMS[system]?.zh || system } : geo;
  const mk = (key, bravais, source) => ({ key, bravais, info, centering: cent || 'P', source });
  const bad = reason => ({ key: null, bravais: null, info, centering: cent, reason });

  switch (system) {
    case 'cubic':
      if (cent === 'F') return mk('fcc', 'cF', '判定晶系 + 格心 F');
      if (cent === 'I') return mk('bcc', 'cI', '判定晶系 + 格心 I');
      return mk('cub', 'cP', cent ? '判定晶系 + 格心 P' : '判定晶系（未声明格心，按 P）');
    case 'tetragonal':
      if (cent === 'I') return mk('ti', 'tI', '判定晶系 + 格心 I');
      if (cent && cent !== 'P') return bad(`四方格心 ${cent} 不是 tP/tI，需先标准化或重新判定`);
      return mk('tet', 'tP', '判定晶系');
    case 'orthorhombic':
      if (cent === 'F') return mk('of', 'oF', '判定晶系 + 格心 F');
      if (cent === 'I') return mk('oi', 'oI', '判定晶系 + 格心 I');
      if (cent === 'C') return mk('oc', 'oC', '判定晶系 + 格心 C');
      if (cent === 'A' || cent === 'B') return mk('oa', 'oA', '判定晶系 + 底心 A/B');
      return mk('orc', 'oP', '判定晶系');
    case 'monoclinic':
      if (cent === 'C' || cent === 'A' || cent === 'B') return mk('mc', 'mC', '判定晶系 + 底心 C');
      return mk('mp', 'mP', '判定晶系');
    case 'hexagonal':
      return cent === 'R' ? mk('hr', 'hR', '判定晶系 + 格心 R') : mk('hex', 'hP', '判定晶系');
    case 'trigonal':
      return cent === 'R' ? mk('hr', 'hR', '判定三方/菱方 + 格心 R') : mk('hex', 'hP', '判定三方 + 格心 P');
    case 'triclinic':
      return mk('ap', 'aP', '判定三斜');
    default:
      return bad(`${info.systemZh || system}晶系不在 14 种 Bravais 内`);
  }
}

/** 已经是原胞的快速判断（fcc/bcc 原胞角；hR 菱方轴） */
function isPrimitiveAlready(C, bravais) {
  const p = paramsFromVectors(C);
  if (!p) return false;
  const eqLen = Math.abs(p.a - p.b) < 1e-6 && Math.abs(p.b - p.c) < 1e-6;
  const eqAng = Math.abs(p.alpha - p.beta) < 1 && Math.abs(p.beta - p.gamma) < 1;
  if (bravais === 'cF') return eqLen && eqAng && Math.abs(p.alpha - 60) < 1;
  if (bravais === 'cI') return eqLen && eqAng && Math.abs(p.alpha - 109.4712206) < 1;
  if (bravais === 'hR') return eqLen && eqAng && p.alpha > 1 && p.alpha < 120;
  return false;
}

/**
 * 常规胞 → 原胞。使用 SeeK-path Table 3 的 P 矩阵；已传原胞时不再二次变换。
 * @returns {{C:number[][], converted:boolean, note:string, bravais:string}}
 */
export function primitiveCell(C, key) {
  const def = KPATH_LATTICES[key] || (Object.values(KPATH_LATTICES).find(v => v.bravais === key));
  const bravais = def ? def.bravais : (key || 'cP');
  if (!HPKOT_P[bravais] || bravais === 'aP' || ['cP','tP','hP','oP','mP'].includes(bravais)) {
    return { C, converted: false, note: '按当前晶胞作原胞（P 格或三斜）', bravais };
  }
  if (isPrimitiveAlready(C, bravais)) {
    return { C, converted: false, note: `当前晶胞已是 ${bravais} 原胞，不再转换`, bravais };
  }
  return {
    C: applyPrimitiveTransform(C, bravais), converted: true, bravais,
    note: `已按 HPKOT Table 3 的 ${bravais} 格心把常规胞转成原胞`,
  };
}

/** 常规胞/原胞都用当前晶胞的 origin；只改 k 点基 */
function stdCell(meta) {
  const sf = meta && meta.stdCell;
  if (!Array.isArray(sf) || sf.length !== 9 || !sf.every(v => Number.isFinite(v))) return null;
  const rows = [[sf[0], sf[1], sf[2]], [sf[3], sf[4], sf[5]], [sf[6], sf[7], sf[8]]];
  return cellVolume(rows) > 1e-9 ? rows : null;
}

/**
 * 综合规划：标准常规胞 → HPKOT 原胞 → BZ → 变体路径 → 当前晶胞分数坐标。
 */
export function planKPath(C, opts = {}) {
  if (!C || C.length !== 3 || cellVolume(C) < 1e-9) return null;
  const meta = opts.meta || null;
  const cs = stdCell(meta);
  let Cbase = cs || C;
  const warnings = [];
  if (cs) warnings.push('已用 moyo 判定的标准常规胞计算 HPKOT 原胞与高分点；VASP 导出仍反算回你当前晶胞。');

  const det = detectLattice(Cbase, meta);
  const requested = opts.lattice || 'auto';
  let key = requested === 'auto' ? det.key : (requested === 'geometric' ? null : requested);
  if (requested !== 'auto' && requested !== 'geometric' && !KPATH_LATTICES[key]) {
    warnings.push(`未知格型 ${requested}，按自动判定 ${det.key || '几何推荐'} 处理`);
    key = det.key;
  }
  let def = key ? KPATH_LATTICES[key] : null;
  let mode = def ? 'standard' : 'geometric';
  if (!def && det.reason) warnings.push(`自动判定失败：${det.reason} → 回落几何推荐`);

  // ⚠ mP（P 格单斜）约定适配（v1.21.0 修 LG005/006/007/018/022/047 的 C 点越界）：
  //   HPKOT 的 mP 表假设 **β 是唯一非直角**（unique axis b）；2DMatPedia 这类层状 CIF 常把
  //   斜角放在 γ（unique axis c），直接套表高分点会跑到 BZ 外（如 LG007 γ=115.8°，C 越界 0.244）。
  //   无 moyo stdBasis 时做合法轴变换 (a,b,c)→(a,c,b)：新 β'=旧 γ，α'/γ'=90，BZ 物理不变。
  //   VASP 导出仍用原始 C 的倒格矢（下方 Bcell = reciprocalVectors(C)），分数坐标自动反算回原胞。
  //   有 stdBasis 时 moyo 已给标准轴，不再变换。
  if (!cs && key === 'mp') {
    const p = paramsFromVectors(Cbase);
    const near90 = x => Math.abs(x - 90) < 1e-3;
    if (p && near90(p.alpha) && near90(p.beta) && !near90(p.gamma)) {
      // HPKOT 约定 β 为钝角（标准 mP）。两种情形都要把斜角搬到 β：
      //   γ>90°（如 LG007 115.8°）→ 换轴 (a,b,c)→(a,c,b)，新 β'=γ 仍是钝角；
      //   γ<90°（如 LG005 73.5°） → 换轴后 c→−c，使 β'=180−γ 为钝角。
      // 都是合法整数基变换（det=±1），BZ 体积/形状不变；VASP 导出仍反算回原胞。
      if (p.gamma > 90 + 1e-3) {
        Cbase = [Cbase[0], Cbase[2], Cbase[1]];
        warnings.push('单斜胞 γ>90°（unique axis c）：已按 (a,b,c)→(a,c,b) 换轴适配 HPKOT 的 β 约定。');
      } else {
        Cbase = [Cbase[0], Cbase[2], Cbase[1].map(x => -x)];
        warnings.push('单斜胞 γ<90°（unique axis c）：已按 (a,b,c)→(a,c,−b) 换轴使 β 为钝角，适配 HPKOT 约定。');
      }
      warnings.push('BZ 形状不变，VASP 导出的分数坐标已反算回原晶胞。');
    }
  }

  // ⚠ hR（菱方）约定适配（无 stdBasis 时）：
  //   detectLattice 对「菱方轴」的 a=b=c、α=β=γ≠90° 判为 trigonal，但格心按 P 记 → key=hex/hP；
  //   即使显式指定 hr，用户给的也常是菱方原胞而非六方常规胞。
  //   HPKOT 的 hR1/hR2 变体公式期望**六方常规胞**的 (a,c)，直接拿菱方原胞会选错变体。
  //   用整数变换 (r1,r2,r3) → (r1−r2, r2−r3, r1+r2+r3) 重建六方常规胞（det=3，体积×3），
  //   primitiveCell() 再用 HPKOT_P.hR 把它转回菱方原胞 → BZ 仍是原胞、导出反算回原始 C。
  //   有 stdBasis 时 moyo 已给标准常规胞，不再变换。
  if (!cs && (key === 'hex' || key === 'hr') && det.info && det.info.system === 'trigonal') {
    const p0 = paramsFromVectors(Cbase);
    const eqLen = p0 && Math.abs(p0.a - p0.b) < 1e-3 && Math.abs(p0.b - p0.c) < 1e-3;
    const eqAng = p0 && Math.abs(p0.alpha - p0.beta) < 1 && Math.abs(p0.beta - p0.gamma) < 1;
    if (eqLen && eqAng && p0.alpha > 1 && p0.alpha < 120) {
      const [r1, r2, r3] = Cbase;
      const sub = (a, b) => a.map((v, i) => v - b[i]);
      const add3 = (...vs) => vs[0].map((_, i) => vs.reduce((t, v) => t + v[i], 0));
      Cbase = [sub(r1, r2), sub(r2, r3), add3(r1, r2, r3)];
      key = 'hr';
      const def2 = KPATH_LATTICES[key];
      if (def2) { def = def2; mode = 'standard'; }
      warnings.push('菱方轴原胞（三方 P）：已用整数变换重建六方常规胞，按 hR 标准路径生成（而非 hP）；BZ 仍为菱方原胞，导出反算回原晶胞。');
    }
  }

  // ⚠ BZ 只算一次，且只在需要时算：
  //   · 几何推荐模式要先有 BZ 才能取不等价面心 → 这里必须算 Cbase 的 BZ；
  //   · 标准模式用的是原胞 prim.C 的 BZ，与 Cbase 的 BZ 无关 —— 旧实现在这里先算一次
  //     firstBZ(Cbase)，随后又算 firstBZ(prim.C)，前一次纯属浪费（凸多面体裁剪是重头）。
  let bz = null;
  if (!def) {
    bz = firstBZ(Cbase, { shell: opts.shell || 2 });
    if (!bz) return null;
    if (!bz.valid) warnings.push('布里渊区体积与理论值偏差偏大（可能是极端各向异性晶胞），形状仅供参考');
  }

  let points, path, variant = null, variantNote = '';
  let Cpath = Cbase, vi = null;
  if (def) {
    vi = selectHpkotVariant(def.bravais, Cbase, meta);
    variant = vi.variant;
    if (vi.cell) Cpath = vi.cell;              // aP 的 Niggli + M2/M3 约化胞
    if (vi.warning) warnings.push(vi.warning);
    if (!meta || !meta.number) {
      if (['cP','cF','hP'].includes(def.bravais)) warnings.push(`没有空间群编号，${def.bravais} 变体按默认规则选择（${variant}）`);
    }
    points = variantPoints(variant, Cpath).map(p => ({ ...p }));
    path = variantPath(variant);
    variantNote = `HPKOT ${variant}`;
    if (det.key && det.key !== key) {
      warnings.push(`自动判定为 ${KPATH_LATTICES[det.key].label}，与手动指定的 ${def.label} 不一致；按手动指定生成`);
    }
  } else {
    const gp = geometricHighPoints(bz, { edges: !!opts.geometricExtra, vertices: !!opts.geometricExtra });
    points = [{ key: 'Gamma', fracPrim: [0, 0, 0] }, ...gp.map(p => ({ key: p.label, fracPrim: p.frac }))];
    path = gp.map(p => ['Gamma', p.label]);
    warnings.push('几何推荐路径：由第一布里渊区不等价面心生成，不是 HPKOT/SeeK-path 标准约定。');
    warnings.push('需要文献可比路径时，请载入完整结构并点「⚙ 判定空间群」，让 14 种 Bravais 自动选表。');
    variantNote = '几何推荐';
  }

  const prim = def ? primitiveCell(Cpath, key) : { C: Cbase, converted: false, note: '几何推荐按当前晶胞作原胞', bravais: null };
  if (def && def.bravais === 'aP') prim.note = `HPKOT ${variant}：已对倒数胞做 Niggli 约化并应用 M2/M3`;
  const B = reciprocalVectors(prim.C);
  const Bcell = reciprocalVectors(C);
  if (!B || !Bcell) return null;
  // 几何推荐模式上面已对 Cbase 算过 BZ（prim.C===Cbase），直接复用；
  // 标准模式原胞 prim.C 与 Cbase 不同，这里才需要重算。避免重复裁剪 + 重复警告。
  if (def) {
    bz = firstBZ(prim.C, { shell: opts.shell || 2 });
    if (!bz) return null;
    if (!bz.valid) warnings.push('布里渊区体积与理论值偏差偏大（可能是极端各向异性晶胞），形状仅供参考');
  }

  // B⁻¹ 只求一次：所有高分点都要把 cart 反算回当前晶胞的分数坐标。
  const toFracCell = makeKToFrac(Bcell);
  for (const p of points) {
    p.label = pointLabel(p.key);
    p.cart = fracToK(B, p.fracPrim);
    const f = toFracCell(p.cart);
    // ⚠ 不变量：fracCell 必须反算回**当前晶胞**的倒格矢基；反算失败绝不能静默回退到
    //   prim 基的 fracPrim（那会把错基坐标写进 KPOINTS）。失败即令规划无效。
    if (!f) return null;
    p.fracCell = f;
  }
  const map = new Map(points.map(p => [p.key, p]));
  const segments = [];
  const pairs = path;
  for (const [aKey, bKey] of pairs) {
    const a = map.get(aKey), b = map.get(bKey);
    if (!a || !b) continue;
    segments.push({
      from: a.key, to: b.key, label: `${a.label}–${b.label}`,
      fracPrim: [a.fracPrim, b.fracPrim], fracCell: [a.fracCell, b.fracCell],
      cart: [a.cart, b.cart], length: Math.hypot(...[0,1,2].map(i => b.cart[i] - a.cart[i])),
    });
  }
  const flat = [];
  for (const [a, b] of pairs) {
    if (!flat.length) flat.push(a);
    if (b !== flat[flat.length - 1]) flat.push(b);
  }
  const pathString = flat.map(pointLabel).join('–');
  if (prim.converted) warnings.push(prim.note + '；VASP KPOINTS 已把分数坐标反算回当前晶胞的倒格矢基。');
  if (!meta || !centeringFromMeta(meta)) warnings.push('文件未提供空间群/格心信息：自动判定按 P（简单）格处理；若实际是 I/F/C 心格子，请先「⚙ 判定空间群」。');

  return {
    name: opts.name || '', mode, lattice: key, latticeLabel: def ? `${def.label} · ${variant}` : '几何推荐',
    bravais: def ? def.bravais : null, variant, variantNote,
    source: def ? `HPKOT 2017 / SeeK-path · ${variant}` : '几何推荐',
    warnings, points, path, segments, pathString,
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
  const head = [
    `k-path ${plan.dim === '2d' ? plan.latticeLabel : plan.mode === 'standard' ? plan.latticeLabel : '几何推荐'} for ${plan.name || 'structure'} — 每段 ${N} 点`,
    String(N), 'Line-mode', 'reciprocal',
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
  L.push(`# k-path 规划：${plan.name || '(未命名)'}   ${plan.latticeLabel}（${plan.dim === '2d' ? '2D Bravais / ASE special_paths' : plan.mode === 'standard' ? 'HPKOT 2017 标准路径' : '几何推荐，非标准'}）`);
  L.push(`# 来源：${plan.source}`);
  L.push(`# 原胞：${plan.primitive.note}`);
  L.push(`# 布里渊区：${plan.bzInfo.faces} 面 / ${plan.bzInfo.vertices} 顶点 / ${plan.bzInfo.edges} 棱，`
    + `体积 ${plan.bzInfo.volume.toFixed(6)} (2π/Å)³（理论 ${plan.bzInfo.theoretical.toFixed(6)}）`);
  L.push('#');
  L.push('# frac_prim  : 相对 HPKOT 原胞倒格矢（标准路径的定义基）');
  L.push('# frac_cell  : 相对当前晶胞倒格矢（VASP KPOINTS / 与 POSCAR 配套）');
  L.push('# cart       : 倒空间笛卡尔坐标，单位 2π/Å');
  L.push('#');
  L.push('# label  frac_prim                    frac_cell                    cart(2π/Å)');
  for (const p of plan.points) L.push(`  ${p.label.padEnd(5)} ${f3(p.fracPrim).padEnd(27)} ${f3(p.fracCell).padEnd(27)} ${f3(p.cart)}`);
  L.push('#');
  L.push(`# 路径：${plan.pathString}`);
  L.push(`# 共 ${plan.segments.length} 条连续线段`);
  for (const w of plan.warnings) L.push('# ⚠ ' + w);
  return L.join('\n') + '\n';
}

/** 机器可读 JSON（含倒格矢、BZ 顶点/面、全部点与线段） */
export function kpathJSON(plan) {
  if (!plan) return '{}';
  return JSON.stringify({
    name: plan.name, mode: plan.mode, lattice: plan.lattice, bravais: plan.bravais, variant: plan.variant,
    latticeLabel: plan.latticeLabel, pathString: plan.pathString, path: plan.path, warnings: plan.warnings,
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
