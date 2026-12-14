// selftest.mjs -- 单元自检（不依赖任何外部数据文件，全部现场合成）
//
//   node tools/selftest.mjs
//
// 覆盖三块最容易悄悄坏掉的东西：
//   1) 元素周期表（118 项完整性 + 抽查数值 + 颜色/半径/价电子/分子量）
//   2) 成键判据（shouldBond 的边界与离子性排除）
//   3) 元素字段容错解析（PDB / MOL2 / CIF / XYZ / 同位素 的各种写法）
//   4) cube 解析与格式嗅探（1 行 / 2 行注释两种表头、错误输入拦截）
//
// 退出码：全部通过 0，有失败 1（可直接挂进 CI 或 serve.bat 的自检）。

import {
  validateTable, elOf, symbolOfZ, zOfSymbol, massOfZ, vdwOfZ, rcovOfZ, valenceOfZ,
  confOfZ, enOfZ, categoryOfZ, colorOf, colorHexOf, ballRadius,
  shouldBond, BOND, covalentSum, maxBondLength, IONIC,
  hillFormula, formulaWeight, composition, fmtConf, describe, tableSummary, EL,
} from '../src/io/periodic_table.js';
import { elementFromToken, elementStrict, speciesToZ } from '../src/io/elements.js';
import { inv3 } from '../src/geom/linalg.js';
import { readCube, readCHGCAR, readCubeAuto, sniffCube, extOf, volStats, downsampleCube } from '../src/io/cube_reader.js';
import { listWriters } from '../src/io/writers.js';
import { ATOM_LOOKS, ATOM_LOOK_NAMES, lookParamsFrom, MOL_DISP_DEFAULTS,
  CUSTOM_LOOK_DEFAULTS, state, ISO_PRESETS, ISO_PRESET_NAMES, ISO_PRESET_OPTIONS, isoPresetValues } from '../src/app/state.js';
import { registerChatAdapter, listChatAdapters, sendChat } from '../src/chat/index.js';
import { detectBonds, bondsFor, periodicBonds, crossCellBonds, isUnitFolded, bondStrands, bondSegments, dashSpans, perpBasis, applyBondStyle,
  AROM_INSET,
  localPlanePerp, buildBondPerps } from '../src/geom/bonds.js';
import { polyacene, biphenyl, sixRingWithN, fiveRingWithNH, cyclohexane, overValentC, tropylium }
  from './geom_fixtures.mjs';
import { orderFromDistance, perceiveBondOrders, perceiveOrdersOnBonds, applyBondOrderMode,
  kekulizeAromatic, ringInfo, ringDirs, isConjugatedBond, canPiAtom, valenceAudit, GV_SCALE, MULTI_BOND_Z,
  TYPICAL_VALENCE } from '../src/geom/bond_order.js';
import { readXYZ, readMOL2, readMDL, readPDB, readCIF,
  sniffXYZ, sniffPDB, sniffMOL2, sniffMDL, sniffCRD } from '../src/io/mol_reader.js';
import { readXSD, readXTD, sniffXSD, sniffXTD, parseXML, registerMSFormats } from '../src/io/ms_reader.js';
import { readGRO, sniffGRO } from '../src/io/mol_reader.js';
import { readGromacsTop, attachGromacsTopology } from '../src/io/gromacs_top.js';
import { encodeGIF, encodeGIFAsync } from '../src/io/gif_encoder.js';
import { createZip, ZIP_CRC32_FOR_TEST } from '../src/io/zip_writer.js';
import { classifyCell, snapCellToSystem, standardVectors, reprojectAtoms, orientationDelta, orientBasis, CRYSTAL_SYSTEMS, systemFromITNumber } from '../src/geom/crystal.js';
import { frameCount, frameAtoms, frameLabel, clampFrame, hasFrames, stepFrame, appendFrames }
  from '../src/geom/frames.js';
import {
  cellVectors, axesFromCell, cellVolume, paramsFromVectors, vectorsFromParams, vectorsFromParamsKeep,
} from '../src/geom/cell.js';
import { encodeTIFF } from '../src/io/image_codec.js';
import { firstBZ, reciprocalVectors, reciprocalVolume, fracToK, kToFrac,
  geometricHighPoints, bzSummary } from '../src/geom/brillouin.js';
import { applyPrimitiveTransform } from '../src/geom/hpkot.js';
import { sampleTrilinear } from '../src/geom/sample_trilinear.js';
import { planKPath, parseKPath, pointLabel, centeringFromMeta, detectLattice,
  primitiveCell, kpathVASP, kpathText, kpathJSON, KPATH_LATTICES, LATTICE_OPTIONS } from '../src/geom/kpath.js';
import { BRAVAIS_VARIANTS, variantPoints } from '../src/geom/hpkot.js';
import { niggliReduce } from '../src/geom/niggli.js';
import { planKPath2D, classify2D, firstBZ2D } from '../src/geom/kpath2d.js';
import { detectLayer } from '../src/geom/dimension.js';
import { wrapAtoms, connectedGroups, wrapSummary, WRAP_MODES } from '../src/geom/wrap.js';
import { bondCrossStubs, clipToUnitBox } from '../src/geom/wrap_bonds.js';
import { formatCellNum } from '../src/ui/widgets.js';
import { encodeHybrid36, decodeHybrid36, HYBRID36_MAX } from '../src/io/pdb_serial.js';
import { readGJF, sniffGJF } from '../src/io/gjf_reader.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS  ${name}${extra !== undefined ? '  —  ' + extra : ''}`); }
  else { fail++; fails.push(name); console.log(`FAIL  ${name}${extra !== undefined ? '  —  ' + extra : ''}`); }
}
function eq(name, got, want) { ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); }
function near(name, got, want, tol) {
  ok(name, Math.abs(got - want) <= (tol === undefined ? 1e-6 : tol), `got ${got} want ${want}±${tol === undefined ? 1e-6 : tol}`);
}
function sec(t) { console.log('\n' + '─'.repeat(70) + '\n' + t + '\n' + '─'.repeat(70)); }

// ---------------------------------------------------------------- 1) 元素表
sec('1) 元素周期表完整性');
{
  const v = validateTable();
  ok('validateTable 无错误', v.ok, `count=${v.count} errors=${v.errors.length}`);
  if (!v.ok) v.errors.slice(0, 10).forEach(e => console.log('      ·', e));
  eq('元素总数 = 118', v.count, 118);

  const s = tableSummary();
  eq('分类计数合计 = 118', Object.values(s.byCategory).reduce((a, b) => a + b, 0), 118);
  eq('离子性元素 11 个（碱金属 6 + 碱土金属除 Be 5）', s.ionicCount, 11);

  // 抽查：Z 连续、符号唯一、区/族/周期
  ok('Z=1..118 全部存在', [...Array(118)].every((_, i) => !!EL[i + 1]));
  eq('首/末元素', [symbolOfZ(1), symbolOfZ(118)], ['H', 'Og']);
}

sec('2) 关键数值抽查（对照文献值）');
{
  near('C 相对原子质量', massOfZ(6), 12.011, 1e-6);
  near('Na 相对原子质量', massOfZ(11), 22.98976928, 1e-8);
  near('O 范德华半径', vdwOfZ(8), 1.52);
  near('Na 范德华半径', vdwOfZ(11), 2.27);
  near('C 共价半径 (Cordero)', rcovOfZ(6), 0.76);
  near('O 共价半径', rcovOfZ(8), 0.66);
  eq('C 价电子数', valenceOfZ(6), 4);
  eq('Fe 价电子数 (ns+(n-1)d)', valenceOfZ(26), 8);
  eq('Na 价电子构型', confOfZ(11), '3s1');
  near('F 电负性', enOfZ(9), 3.98);
  eq('稀有气体无 Pauling 电负性 → 0', enOfZ(10), 0);
  eq('C 分类', categoryOfZ(6), 'nonmetal');
  eq('Au 分类', categoryOfZ(79), 'transition');
  eq('I 分类', categoryOfZ(53), 'halogen');
  eq('La 分类', categoryOfZ(57), 'lanthanide');
  eq('C 的 族/周期/区', [elOf(6).group, elOf(6).period, elOf(6).block], [14, 2, 'p']);
  eq('Fe 的 族/周期/区', [elOf(26).group, elOf(26).period, elOf(26).block], [8, 4, 'd']);
  eq('La 的 族/区', [elOf(57).group, elOf(57).block], [3, 'f']);
  eq('Og 的 族/周期/区', [elOf(118).group, elOf(118).period, elOf(118).block], [18, 7, 'p']);
  eq('价电子构型上标渲染', fmtConf('2s2 2p4'), '2s² 2p⁴');
  ok('describe(C) 含关键字段', /C 碳.*Z=6.*2s2 2p2.*第2周期 第14族 p区/.test(describe(6)), describe(6));
}

sec('3) 颜色（VMD / CPK 两套都合法）');
{
  eq('VMD 碳 = 青', colorHexOf(6, 'vmd'), '#00ffff');
  eq('CPK 碳 = 灰', colorHexOf(6, 'cpk'), '#909090');
  eq('VMD 钠 = 紫', colorHexOf(11, 'vmd'), '#8c29d9');
  eq('CPK 钠 = 紫(Jmol)', colorHexOf(11, 'cpk'), '#ab5cf2');
  const all = [...Array(118)].map((_, i) => i + 1).every(Z =>
    ['vmd', 'cpk'].every(s => {
      const c = colorOf(Z, s);
      return Array.isArray(c) && c.length === 3 && c.every(v => v >= 0 && v <= 1);
    }));
  ok('118 种元素两套配色全部在 [0,1]', all);
  ok('未知元素兜底为灰', colorHexOf(999, 'cpk') === '#999999');
  ok('外推到 128 号元素不崩', symbolOfZ(128) === 'X' && vdwOfZ(128) === 1.70);
}

sec('4) 球半径（球棍式）与 vdW（CPK）');
{
  eq('H 球半径 = 0.20', ballRadius(1), 0.20);
  eq('C 球半径 = 0.30', ballRadius(6), 0.30);
  eq('Na 球半径 = 0.28', ballRadius(11), 0.28);
  ok('未调过的元素落在 [0.20, 0.40]', [26, 53, 79, 92].every(Z => { const r = ballRadius(Z); return r >= 0.20 && r <= 0.40; }));
  ok('CPK 球用真实 vdW（Na 明显大于 C）', vdwOfZ(11) > vdwOfZ(6) * 1.2);
}

sec('5) 成键判据（默认 BOND = min 0.35 / scale 1.15）');
{
  eq('默认参数', [BOND.min, BOND.scale, BOND.ionicExcluded], [0.35, 1.15, true]);
  ok('C–C 1.54 Å 成键', shouldBond(6, 6, 1.54));
  ok('C=C 1.34 Å 成键', shouldBond(6, 6, 1.34));
  ok('C–C 2.60 Å 不成键', !shouldBond(6, 6, 2.60));
  ok('C–C 1.70 Å 成键（上限 1.15×1.52=1.75，1.05 时会被漏掉）', shouldBond(6, 6, 1.70));
  ok('C–C 1.78 Å 不成键（仍在上限外）', !shouldBond(6, 6, 1.78));
  ok('C–O 1.43 Å 成键', shouldBond(6, 8, 1.43));
  ok('O–H 0.96 Å 成键', shouldBond(8, 1, 0.96));
  ok('C–S 1.82 Å 成键', shouldBond(6, 16, 1.82));
  ok('P–O 1.60 Å 成键', shouldBond(15, 8, 1.60));
  ok('Na–O 2.35 Å 不成键（离子性接触被排除）', !shouldBond(11, 8, 2.35));
  ok('Mg–O 2.10 Å 不成键', !shouldBond(12, 8, 2.10));
  ok('Be 不排除 → Be–H 1.33 Å 成键', shouldBond(4, 1, 1.33), 'Be 以共价为主');
  ok('重合副本 d=0.1 不成键（下限生效）', !shouldBond(6, 6, 0.10));
  ok('换 scale 到 1.30 → C–C 1.90 Å 可成键', shouldBond(6, 6, 1.90, { scale: 1.30 }));
  ok('scale 不变时 C–C 1.90 Å 不成键', !shouldBond(6, 6, 1.90));
  near('共价半径和 C+O', covalentSum(6, 8), 1.42);
  near('C–O 最大键长', maxBondLength(6, 8), 1.42 * 1.15);
  ok('Fe–Fe 2.48 Å 成键', shouldBond(26, 26, 2.48));
  ok('离子性集合含 Na/K/Ca 不含 Be', IONIC.has(11) && IONIC.has(19) && IONIC.has(20) && !IONIC.has(4));
}

sec('6) detectBonds 端到端（乙醇骨架）');
{
  // C-C 1.52, C-O 1.43, C-H 1.09, O-H 0.96, 远端放一个 Na（2.35 Å，不该成键）
  const atoms = [
    { Z: 6, xyz: [0.00, 0, 0] },     // C1
    { Z: 6, xyz: [1.52, 0, 0] },     // C2
    { Z: 8, xyz: [2.10, 1.30, 0] },  // O  (C2–O ≈ 1.43)
    { Z: 1, xyz: [-0.36, 1.03, 0] }, // H  (C1–H ≈ 1.09)
    { Z: 1, xyz: [1.88, -1.03, 0] }, // H  (C2–H ≈ 1.09)
    { Z: 1, xyz: [3.03, 1.45, 0] },  // H  (O–H ≈ 0.96)
    { Z: 11, xyz: [2.10, 3.60, 0] }, // Na (距 O 2.30 → 排除)
  ];
  const b = detectBonds(atoms);
  const has = (i, j) => b.some(([p, q]) => (p === i && q === j) || (p === i && q === j));
  ok('C1–C2 成键', has(0, 1), JSON.stringify(b));
  ok('C2–O 成键', has(1, 2));
  ok('O–H 成键', has(2, 5));
  ok('Na 没有任何键', !b.some(([p, q]) => p === 6 || q === 6), `bonds=${JSON.stringify(b)}`);
  // 关掉离子性排除 → Na–O 应出现
  const b2 = detectBonds(atoms, { ionic: false });
  ok('ionic:false 时 Na–O 出现', b2.some(([p, q]) => p === 6 || q === 6));
  eq('detectBonds 结果下标 i<j', b.every(([p, q]) => p < q), true);
}

sec('7) 元素字段容错解析');
{
  eq('VASP 物种 Na1', speciesToZ('Na1'), 11);
  eq('VASP 物种 O_s', speciesToZ('O_s'), 8);
  eq('VASP 物种 Fe_pv', speciesToZ('Fe_pv'), 26);
  eq('VASP 物种 C', speciesToZ('C'), 6);
  eq('全大写 CL', elementFromToken('CL'), 17);
  eq('小写 cl', elementFromToken('cl'), 17);
  eq('MOL2 杂化后缀 C.3', elementFromToken('C.3'), 6);
  eq('MOL2 N.ar', elementFromToken('N.ar'), 7);
  eq('PDB 前导数字 1HB', elementFromToken('1HB'), 1);
  eq('PDB CA → Ca（经典歧义，靠 77-78 列规避）', elementFromToken('CA'), 20);
  eq('同位素 D → H', elementFromToken('D'), 1);
  eq('同位素 T → H', elementFromToken('T'), 1);
  eq('空/垃圾 → 0', [elementFromToken(''), elementFromToken(null), elementFromToken('###')].join(','), '0,0,0');
  eq('严格模式 CA → Ca', elementStrict('CA'), 20);
  eq('严格模式拒绝 1HB', elementStrict('1HB'), 0);
  eq('元素符号反查 O', zOfSymbol('O'), 8);
}

sec('8) 化学式与分子量');
{
  const etoh = [{ Z: 6 }, { Z: 6 }, { Z: 8 }, { Z: 1 }, { Z: 1 }, { Z: 1 }, { Z: 1 }, { Z: 1 }, { Z: 1 }];
  eq('Hill 式 C2H6O', hillFormula(etoh), 'C2H6O');
  near('乙醇分子量', formulaWeight(etoh), 46.068, 0.002);
  eq('组成统计（按 Z 升序）', Object.entries(composition(etoh)), [['H', 6], ['C', 2], ['O', 1]]);
  eq('无 C 时按字母序', hillFormula([{ Z: 1 }, { Z: 1 }, { Z: 8 }]), 'H2O');
  eq('单个原子不带 1', hillFormula([{ Z: 8 }]), 'O');
}

// ---------------------------------------------------------------- 2) cube
/** 合成一个 cube 文本；titleLines=2 模拟 Multiwfn 的两行注释 */
function makeCube({ dims = [3, 3, 3], nat = 1, titleLines = 1, axis = 0.5 } = {}) {
  const lines = [];
  lines.push('synthetic cube for selftest');
  if (titleLines === 2) lines.push(`Totally ${dims[0] * dims[1] * dims[2]} grid points`);
  lines.push(`${String(nat).padStart(5)}${'0.000000'.padStart(13)}${'0.000000'.padStart(13)}${'0.000000'.padStart(13)}`);
  for (let i = 0; i < 3; i++) {
    const v = [0, 0, 0]; v[i] = axis;
    lines.push(`${String(dims[i]).padStart(5)}${v.map(x => x.toFixed(6).padStart(13)).join('')}`);
  }
  for (let a = 0; a < nat; a++) {
    lines.push(`${String(8).padStart(5)}${'8.0'.padStart(13)}${'0.000000'.padStart(13)}${'0.000000'.padStart(13)}${'0.000000'.padStart(13)}`);
  }
  const n = dims[0] * dims[1] * dims[2];
  const vals = [];
  for (let i = 0; i < n; i++) vals.push((Math.sin(i * 0.7) * 0.5).toFixed(6));
  // 每行 6 个，模拟真实 cube 的换行方式
  for (let i = 0; i < vals.length; i += 6) lines.push(vals.slice(i, i + 6).map(v => v.padStart(12)).join(''));
  return lines.join('\n') + '\n';
}

sec('9) cube 解析（1 行 / 2 行注释两种表头）');
{
  for (const tl of [1, 2]) {
    const txt = makeCube({ titleLines: tl });
    const r = readCubeAuto(txt, `syn${tl}.cub`);
    eq(`${tl} 行注释 → kind`, r.kind, 'cube');
    eq(`${tl} 行注释 → dims`, r.cube.dims, [3, 3, 3]);
    eq(`${tl} 行注释 → 原子数`, r.cube.atoms.length, 1);
    eq(`${tl} 行注释 → 元素`, symbolOfZ(r.cube.atoms[0].Z), 'O');
    eq(`${tl} 行注释 → 有格点数据`, r.cube.hasGrid !== false, true);
    // nat>0 → Bohr，0.5 Bohr = 0.2646 Å
    near(`${tl} 行注释 → 轴长换算 (Å)`, Math.hypot(...r.cube.axes[0]), 0.5 * 0.529177210903, 1e-6);
    const st = volStats(r.cube.vol);
    ok(`${tl} 行注释 → 体数据有正有负`, st.min < 0 && st.max > 0 && st.absmax > 0.4, JSON.stringify(st));
  }
}

sec('10) 格式嗅探与错误输入拦截');
{
  // 注意：sniffCube 返回 {ok, reason}，不是布尔 —— 对象永远 truthy，必须看 .ok
  ok('合法 cube 被嗅探为 cube', sniffCube(makeCube()).ok === true);
  ok('xyz 不被当成 cube', sniffCube('3\nc\nC 0 0 0\nH 1 0 0\nH 0 1 0\n').ok === false);
  ok('JSON 不被当成 cube', sniffCube(JSON.stringify({ a: 1, b: [1, 2, 3] })).ok === false);
  ok('散文不被当成 cube', sniffCube('你好，这是一段普通文本。\n没有表头。\n1 2 3\n').ok === false);
  let threw = false;
  try { readCubeAuto('not a cube\nxx yy\n', 'junk.cube'); } catch { threw = true; }
  ok('扩展名是 .cube 但内容是垃圾 → 抛错', threw);
  // readCubeAuto 是**统一读取入口**（cube + CHGCAR + POSCAR + 分子格式都走它），
  // 所以 xyz 应该被 mol 格式正常接管，返回 kind='xyz' 而不是抛错。
  const xr = readCubeAuto('3\nc\nC 0 0 0\nH 1 0 0\nH 0 1 0\n', 'mol.xyz');
  eq('xyz 由 mol 格式接管（kind=xyz，无格点数据）', [xr.kind, xr.cube.hasGrid], ['xyz', false]);
  eq('xyz 原子数', xr.cube.atoms.length, 3);

  // GROMACS .gro：nm → Å、3 值盒、元素从残基/原子名推断
  const groLine = (rn, res, an, num, x, y, z) =>
    String(rn).padStart(5) + res.padEnd(5) + an.padEnd(5) + String(num).padStart(5)
    + x.toFixed(3).padStart(8) + y.toFixed(3).padStart(8) + z.toFixed(3).padStart(8);
  const groText = ['water', '3',
    groLine(1, 'SOL', 'OW', 1, 0, 0, 0),
    groLine(1, 'SOL', 'HW1', 2, 0.057, 0, 0),
    groLine(1, 'SOL', 'HW2', 3, 0, 0.057, 0),
    '3.0 3.0 3.0'].join('\n');
  ok('sniffGRO 识别标准 .gro', sniffGRO(groText).ok === true, JSON.stringify(sniffGRO(groText)));
  const gr = readCubeAuto(groText, 'water.gro');
  ok('GROMACS .gro 坐标 nm→Å（0.057 nm → 0.57 Å）',
    gr.kind === 'gro' && Math.abs(gr.cube.atoms[1].xyz[0] - 0.57) < 1e-9,
    JSON.stringify([gr.kind, gr.cube.atoms[1].xyz]));
  ok('GROMACS .gro 盒向量 nm→Å（3 nm → 30 Å）',
    gr.cube.hasCell && Math.abs(gr.cube.cell.a - 30) < 1e-9, JSON.stringify(gr.cube.cell));

  const triGro = ['tri', '1', groLine(1, 'CA', 'CA', 1, 0, 0, 0),
    '3.0 4.0 5.0 0.5 0.0 0.2 0.0 0.0 0.3'].join('\n');
  const tg = readGRO(triGro, 'tri.gro');
  ok('GROMACS .gro 三斜盒按 GROMACS 9 值顺序组装',
    tg.hasCell && Math.abs(tg.axes[0][1] - 5) < 1e-9 && Math.abs(tg.axes[1][0] - 2) < 1e-9
      && Math.abs(tg.axes[2][1] - 3) < 1e-9, JSON.stringify(tg.axes));
  ok('GROMACS .gro 残基 CA 识别为钙，蛋白质 ALA/CA 识别为碳',
    tg.atoms[0].Z === 20 && readGRO(['t','1',groLine(1,'ALA','CA',1,0,0,0),'3 3 3'].join('\n'),'ala.gro').atoms[0].Z === 6,
    JSON.stringify([tg.atoms[0].Z]));

  // GROMACS 拓扑：单分子 / [ molecules ] 多分子展开 / 挂键
  const topItp = ['[ moleculetype ]','SOL 3','[ atoms ]',
    '1 OW 1 SOL OW 1 -0.834 15.9994','2 HW 1 SOL HW1 1 0.417 1.008','3 HW 1 SOL HW2 1 0.417 1.008',
    '[ bonds ]','1 2 1','1 3 1'].join('\n');
  const tp = readGromacsTop(topItp, 'water.itp');
  ok('GROMACS .itp 读出 3 原子 / 2 键', tp.atoms.length === 3 && tp.bonds.length === 2, JSON.stringify([tp.atoms.length, tp.bonds.length]));
  const top2 = topItp + '\n[ molecules ]\nSOL 2\n';
  const tp2 = readGromacsTop(top2, 'water2.top');
  ok('GROMACS [ molecules ] SOL 2 → 6 原子 / 4 键且全局编号不串',
    tp2.atoms.length === 6 && tp2.bonds.length === 4
      && tp2.bonds[2].i === 3 && tp2.bonds[2].j === 4, JSON.stringify(tp2.bonds));
  const attachCube = readGRO(['water','3',groLine(1,'SOL','OW',1,0,0,0),groLine(1,'SOL','HW1',2,.05,0,0),groLine(1,'SOL','HW2',3,0,.05,0),'2 2 2'].join('\n'),'w.gro');
  const ar = attachGromacsTopology(attachCube, tp);
  ok('GROMACS 拓扑挂到同原子数坐标结构', ar.ok && ar.bonds === 2 && attachCube.bonds.length === 2, JSON.stringify(ar));
  let mismatch = false;
  try { attachGromacsTopology(attachCube, tp2); } catch { mismatch = true; }
  ok('GROMACS 拓扑原子数不匹配时拒绝挂键', !mismatch && attachGromacsTopology(attachCube, tp2).ok === false, 'checked');
  eq('extOf 边界', ['a.cub', 'a.CUBE', 'archive.tar.gz', 'noext'].map(extOf), ['.cub', '.cube', '.gz', '']);
}

// ---------------------------------------------------------------- 11) 各格式「官方写法」定点测试
// 这里每一条都对应一种**以前读错/读不了**的官方写法，改动解析器时如果哪条变红就是回归。
sec('11) POSCAR（VASP 官方定义的几种写法）');
{
  // ① Selective dynamics：官方 POSCAR 允许在坐标块前插这一行，旧实现不认 → 整份文件被拒
  const sel = `Si selective
  1.0
    5.43 0 0
    0 5.43 0
    0 0 5.43
  Si
  2
Selective dynamics
Direct
  0.0 0.0 0.0   T T T
  0.25 0.25 0.25   F F F
`;
  const d1 = readCubeAuto(sel, 'sel.vasp');
  eq('① Selective dynamics → 仍识别为 poscar', d1.kind, 'poscar');
  eq('① 原子数 2（不再整份被拒）', d1.cube.atoms.length, 2);
  eq('① 元素 Si', d1.cube.atoms[0].Z, 14);
  near('① 1/4 体对角坐标', Math.hypot(...d1.cube.atoms[1].xyz), 5.43 * 0.25 * Math.sqrt(3), 1e-9);

  // ② 负缩放因子 = 目标晶胞体积（官方定义），旧实现读成负长度
  const neg = `neg scale
  -512.0
    4.0 0 0
    0 4.0 0
    0 0 4.0
  Si
  1
Direct
  0.5 0.5 0.5
`;
  const c2 = readCubeAuto(neg, 'neg.vasp').cube;
  near('② 负缩放 -512 → 体积 512 的立方胞，边长 8 Å', Math.hypot(...c2.axes[0]), 8, 1e-9);
  near('② 中心原子落在 (4,4,4)', Math.hypot(...c2.atoms[0].xyz), Math.hypot(4, 4, 4), 1e-9);

  // ③ Cartesian 坐标同样乘缩放因子（官方规定），旧实现漏乘
  const cart = `cart scale
  2.0
    3.0 0 0
    0 3.0 0
    0 0 3.0
  Si
  1
Cartesian
  0.5 0.5 0.5
`;
  const c3 = readCubeAuto(cart, 'cart.vasp').cube;
  near('③ Cartesian 坐标乘 s（0.5×2=1.0）', c3.atoms[0].xyz[0], 1.0, 1e-9);
  near('③ 晶格也乘 s（3×2=6）', c3.axes[0][0], 6, 1e-9);

  // ④ VASP 6 的三值逐轴缩放
  const sc3 = `3 scales
  1.0 2.0 0.5
    4.0 0 0
    0 4.0 0
    0 0 4.0
  Si
  1
Direct
  0.5 0.5 0.5
`;
  const c4 = readCubeAuto(sc3, 'sc3.vasp').cube;
  eq('④ 逐轴缩放 (4,8,2)', [c4.axes[0][0], c4.axes[1][1], c4.axes[2][2]], [4, 8, 2]);

  // ⑤ 坐标模式行只认首字母（官方：D/d=Direct，C/c/K/k=Cartesian）
  const dLine = `letter
  1.0
    2.0 0 0
    0 2.0 0
    0 0 2.0
  H
  1
d
  0.5 0.5 0.5
`;
  near('⑤ 小写 d 也当 Direct', Math.hypot(...readCubeAuto(dLine, 'l1.vasp').cube.atoms[0].xyz), Math.hypot(1, 1, 1), 1e-9);
  const kLine = dLine.replace('\nd\n', '\nk\n');
  near('⑤ k 当 Cartesian（不乘晶格）', readCubeAuto(kLine, 'l2.vasp').cube.atoms[0].xyz[0], 0.5, 1e-9);
}

sec('12) MDL V3000 / CHARMM CRD / CIF 官方写法');
{
  // V3000：原子数在 M  V30 COUNTS 里，第 4 行计数列全是 0（旧实现按 V2000 解析 → 0 个原子）
  const v3 = `methane
  Mrv2211 07272513452D

  0  0  0     0  0            999 V3000
M  V30 BEGIN CTAB
M  V30 COUNTS 5 4 0 0 0
M  V30 BEGIN ATOM
M  V30 1 C 0.0 0.0 0.0 0
M  V30 2 H 0.63 0.63 0.63 0
M  V30 3 H -0.63 -0.63 0.63 0
M  V30 4 H -0.63 0.63 -0.63 0
M  V30 5 H 0.63 -0.63 -0.63 0
M  V30 END ATOM
M  V30 BEGIN BOND
M  V30 1 1 1 2
M  V30 END BOND
M  V30 END CTAB
M  END
`;
  const dv = readCubeAuto(v3, 'v3.mol');
  eq('V3000 → kind=mdl', dv.kind, 'mdl');
  eq('V3000 原子数 5', dv.cube.atoms.length, 5);
  eq('V3000 元素 C/H', [dv.cube.atoms[0].Z, dv.cube.atoms[1].Z], [6, 1]);
  near('V3000 H 坐标 0.63', dv.cube.atoms[1].xyz[0], 0.63, 1e-12);

  // CHARMM 标准 card：多行 `*` 标题块 + 计数行带 EXT（旧实现只看第 2 行是不是纯整数）
  const crd = `*
*  ALA DIALA
*  generated for test
*
   3  EXT
    1    1 ALA  N      1.00000    2.00000    3.00000  PROA 1     0.00000
    2    1 ALA  CA     2.00000    2.00000    3.00000  PROA 1     0.00000
    3    1 ALA  C      3.00000    2.00000    3.00000  PROA 1     0.00000
`;
  const dc = readCubeAuto(crd, 'charmm.crd');
  eq('CHARMM CRD（* 标题 + EXT）→ kind=crd', dc.kind, 'crd');
  eq('CHARMM CRD 原子数 3', dc.cube.atoms.length, 3);
  eq('CHARMM CRD 元素按原子类型首字母猜（N / CA→C）', [dc.cube.atoms[0].Z, dc.cube.atoms[1].Z], [7, 6]);
  near('CHARMM CRD 固定列取对 x', dc.cube.atoms[1].xyz[0], 2.0, 1e-9);
  ok('CHARMM CRD 给出「元素是猜的」警告', (dc.cube.warnings || []).some(w => /原子类型/.test(w)));

  // CIF loop 体：值序列跨行（官方语义），旧实现按行当记录 → 丢原子
  const cifWrap = `data_test
_cell_length_a 10
_cell_length_b 10
_cell_length_c 10
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_type_symbol
Na1 0.0
0.0 0.0 Na
Cl2 0.5 0.5
0.5 Cl
O3 0.25 0.25 0.25 O
`;
  const cw = readCubeAuto(cifWrap, 'wrap.cif').cube;
  eq('CIF loop 跨行 → 3 原子', cw.atoms.length, 3);
  eq('CIF loop 跨行 → 元素 Na/Cl/O', cw.atoms.map(a => a.Z), [11, 17, 8]);
  near('CIF 分数坐标换算（Cl 在 5,5,5）', Math.hypot(...cw.atoms[1].xyz), Math.hypot(5, 5, 5), 1e-9);

  // CIF 对称展开：只给不对称单元，靠对称操作还原整个晶胞
  const nacl = `data_NaCl
_cell_length_a 5.64
_cell_length_b 5.64
_cell_length_c 5.64
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x, y, z'
'-x, -y, -z'
'-x, y+1/2, -z+1/2'
'x, -y+1/2, z+1/2'
'-x+1/2, -y, z+1/2'
'x+1/2, -y+1/2, -z'
'x+1/2, y, -z+1/2'
'-x+1/2, y+1/2, z'
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_type_symbol
Na 0 0 0 Na
Cl 0.5 0 0 Cl
`;
  const cn = readCubeAuto(nacl, 'nacl.cif').cube;
  eq('CIF 对称展开 → NaCl 惯用胞 4 Na + 4 Cl',
    [cn.atoms.filter(a => a.Z === 11).length, cn.atoms.filter(a => a.Z === 17).length], [4, 4]);
  eq('CIF 对称展开记录 symmetry.from/to', [cn.symmetry.from, cn.symmetry.to], [2, 8]);
  ok('CIF 展平后坐标都在晶胞内', cn.atoms.every(a => a.xyz.every(v => v >= -1e-6 && v < 5.64 + 1e-6)));

  // 特殊位置上的原子被多个操作映射到同一点 → 必须去重，不能重复计数
  const spec = `data_special
_cell_length_a 4
_cell_length_b 4
_cell_length_c 4
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_space_group_symop_operation_xyz
'x, y, z'
'-x, -y, -z'
'-x, y, -z'
'x, -y, z'
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_type_symbol
Na 0 0 0 Na
`;
  eq('特殊位置原子被 4 个操作映射到同一点 → 只留 1 个', readCubeAuto(spec, 'spec.cif').cube.atoms.length, 1);
}

sec('13) PDB altLoc 与 cube 负格点数');
{
  // 同一残基有 A/B 两套构象：只保留先出现的那套（PDB v3.3 约定），否则球棍模型会重叠成一团
  // 严格按固定列拼行：1-6 记录名 / 7-11 序号 / 13-16 原子名 / 17 altLoc / 18-20 残基名 /
  // 22 链 / 23-26 残基号 / 31-38 x / 39-46 y / 47-54 z / 55-60 occ / 61-66 B / 77-78 元素
  const mkAtom = (alt, x) => {
    const g = (v) => v.toFixed(3).padStart(8);
    return 'ATOM  ' + '    1' + ' ' + ' CA ' + alt + 'ALA' + ' ' + 'A' + '   1' + '    '
      + g(x) + g(0) + g(0) + '  1.00' + '  0.00' + '          ' + ' C';
  };
  const pdb = [mkAtom('B', 5.0), mkAtom('A', 1.0), mkAtom('A', 1.5), 'END'].join('\n');
  const dp = readCubeAuto(pdb, 'alt.pdb').cube;
  eq('altLoc A/B 只保留一种构象（先出现的 B）', dp.atoms.length, 1);
  near('保留的是先出现的那个坐标', dp.atoms[0].xyz[0], 5.0, 1e-6);
  ok('altLoc 行元素取 77-78 列（C）', dp.atoms[0].Z === 6, dp.atoms[0].Z);

  // cube 负格点数 → 该轴的步长向量单位是 Å（不是 Bohr）
  const head = [
    'cube neg', 'probe',
    '   1   0.0   0.0   0.0',
    '  -4   1.0   0.0   0.0',      // 负格点数 → 1 Å
    '   4   0.0   1.0   0.0',      // 正格点数 → Bohr
    '   4   0.0   0.0   1.0',
    '   8   0.0   0.0   0.0   0.0',
  ];
  const vol = [];
  for (let i = 0; i < 64; i++) vol.push((i % 5) * 0.1 - 0.2);
  const cn = readCubeAuto(head.join('\n') + '\n' + vol.join(' ') + '\n', 'neg.cub').cube;
  near('负格点数轴按 Å（1.0）', Math.hypot(...cn.axes[0]), 1.0, 1e-9);
  near('正格点数轴按 Bohr（0.5292）', Math.hypot(...cn.axes[1]), 0.529177210903, 1e-9);
  eq('dims 取绝对值', cn.dims, [4, 4, 4]);
}

// ---------------------------------------------------------------- 5) TIFF 编码器（手写零依赖）
sec('5) 手写 TIFF 编码器（encodeTIFF，零依赖）');
{
  // 造一张 64×48 的渐变 RGBA，跑一遍字节编码并回读校验
  const w = 64, h = 48;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = Math.round(255 * x / (w - 1));
    data[i + 1] = Math.round(255 * y / (h - 1));
    data[i + 2] = 128;
    data[i + 3] = 255;
  }
  const buf = encodeTIFF(data, w, h);
  const dv = new DataView(buf);
  const le = true;
  ok('文件头 II 小端', dv.getUint8(0) === 0x49 && dv.getUint8(1) === 0x49);
  ok('魔数 42', dv.getUint16(2, le) === 42);
  const ifdOff = dv.getUint32(4, le);
  ok('IFD 偏移 = 8', ifdOff === 8, `got ${ifdOff}`);
  const nEnt = dv.getUint16(ifdOff, le);
  ok('IFD 条目数 = 9（含 StripByteCounts）', nEnt === 9, `got ${nEnt}`);
  // 解析 IFD：收集需要的标签
  let offW = -1, offH = -1, bpsOff = -1, pxOff = -1, sp = -1, photo = -1;
  for (let k = 0; k < nEnt; k++) {
    const e = ifdOff + 2 + k * 12;
    const tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), val = dv.getUint32(e + 8, le);
    if (tag === 0x0100) offW = val;
    if (tag === 0x0101) offH = val;
    if (tag === 0x0102) bpsOff = val;          // 这是「偏移」而非内联值
    if (tag === 0x0111) pxOff = val;
    if (tag === 0x0115) sp = val;
    if (tag === 0x0106) photo = val;
  }
  ok('ImageWidth = 64', offW === w, `got ${offW}`);
  ok('ImageLength = 48', offH === h, `got ${offH}`);
  ok('SamplesPerPixel = 3', sp === 3, `got ${sp}`);
  ok('Photometric = 2（RGB）', photo === 2, `got ${photo}`);
  // BitsPerSample 必须在 IFD 之后存 3 个 SHORT = 8/8/8
  ok('BitsPerSample 指向 IFD 之外的偏移', bpsOff > ifdOff + 2 + nEnt * 12, `bpsOff=${bpsOff}`);
  ok('BitsPerSample = 8/8/8',
    dv.getUint16(bpsOff, le) === 8 && dv.getUint16(bpsOff + 2, le) === 8 && dv.getUint16(bpsOff + 4, le) === 8);
  ok('像素数据紧接 BitsPerSample 之后（偏移正确）', pxOff >= bpsOff + 6, `pxOff=${pxOff} bpsOff=${bpsOff}`);
  // 像素回读：逐像素 RGB 与输入一致
  let mismatch = 0;
  for (let p = 0; p < w * h; p++) {
    const o = pxOff + p * 3;
    if (dv.getUint8(o) !== data[p * 4] || dv.getUint8(o + 1) !== data[p * 4 + 1] || dv.getUint8(o + 2) !== data[p * 4 + 2]) mismatch++;
  }
  ok('像素回读全部一致（3072 像素）', mismatch === 0, `mismatch=${mismatch}`);
}

// ---------------------------------------------------------------- 12) 晶胞参数（参数 ⇄ 基矢，v1.11.0）
sec('12) 晶胞参数：参数形式 ⇄ 基矢形式');
{
  // 正交
  const C0 = vectorsFromParams(3, 4, 5, 90, 90, 90);
  // cos(90°) 不是精确的 0（~6e-17），所以按分量近似比较，不比严格相等
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    near(`正交晶胞 C${i}[${j}]`, C0[i][j], [[3, 0, 0], [0, 4, 0], [0, 0, 5]][i][j], 1e-12);
  }
  const p0 = paramsFromVectors(C0);
  near('回算 a', p0.a, 3, 1e-9);
  near('回算 α/β/γ 全 90', [p0.alpha, p0.beta, p0.gamma].reduce((s, v) => s + Math.abs(v - 90), 0), 0, 1e-9);

  // 三斜往返：params → vectors → params 应逐位复原
  const tri = { a: 5.123, b: 6.234, c: 7.345, alpha: 78.9, beta: 95.4, gamma: 112.3 };
  const Ct = vectorsFromParams(tri.a, tri.b, tri.c, tri.alpha, tri.beta, tri.gamma);
  ok('三斜参数 → 向量（非退化）', !!Ct);
  const pt = paramsFromVectors(Ct);
  near('往返 a', pt.a, tri.a, 1e-9);
  near('往返 α', pt.alpha, tri.alpha, 1e-9);
  near('往返 β', pt.beta, tri.beta, 1e-9);
  near('往返 γ', pt.gamma, tri.gamma, 1e-9);
  near('体积（三斜）', cellVolume(Ct),
    tri.a * tri.b * tri.c * Math.sqrt(1 - Math.cos(tri.alpha * Math.PI / 180) ** 2
      - Math.cos(tri.beta * Math.PI / 180) ** 2 - Math.cos(tri.gamma * Math.PI / 180) ** 2
      + 2 * Math.cos(tri.alpha * Math.PI / 180) * Math.cos(tri.beta * Math.PI / 180) * Math.cos(tri.gamma * Math.PI / 180)),
    1e-6);

  // 退化输入必须被拒（返回 null），绝不能造出 NaN 几何
  eq('γ=180°（sinγ=0）→ null', vectorsFromParams(1, 1, 1, 90, 90, 180), null);
  eq('边长 0 → null', vectorsFromParams(0, 1, 1, 90, 90, 90), null);
  eq('零向量 → params null', paramsFromVectors([[0, 0, 0], [1, 0, 0], [0, 1, 0]]), null);
  near('共面（三向量线性相关）→ 体积 0', cellVolume([[1, 0, 0], [0, 1, 0], [1, 1, 0]]), 0, 1e-12);

  // axes ⇄ 晶胞向量：axes[i] = C_i / dims[i]（cellVectors 严格互逆）
  const dims = [10, 20, 30];
  const fake = { axes: axesFromCell(Ct, dims), dims };
  const back = cellVectors(fake);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    near(`axes×dims 复原 C${i}[${j}]`, back[i][j], Ct[i][j], 1e-12);
  }
  eq('dims=[1,1,1] 时 axes 就是晶胞向量', axesFromCell(C0, [1, 1, 1]), C0);

  // 改参数但保持取向：把规范晶胞整体转 40°，再把 a 翻倍 → a 的方向仍应是转过的方向
  const th = 40 * Math.PI / 180;
  const rotZ = (v) => [v[0] * Math.cos(th) - v[1] * Math.sin(th), v[0] * Math.sin(th) + v[1] * Math.cos(th), v[2]];
  const Crot = C0.map(rotZ);
  const Ckept = vectorsFromParamsKeep(Crot, 6, 4, 5, 90, 90, 90);   // a: 3 → 6
  near('保持取向：a 变长到 6', Math.hypot(...Ckept[0]), 6, 1e-9);
  const nrm = (v) => { const L = Math.hypot(...v); return v.map(x => x / L); };
  const d0 = nrm(Crot[0]), d1 = nrm(Ckept[0]);
  near('保持取向：C₀ 方向不变', Math.hypot(d0[0] - d1[0], d0[1] - d1[1], d0[2] - d1[2]), 0, 1e-9);
  const pk = paramsFromVectors(Ckept);
  eq('保持取向：参数按新请求', [pk.a, pk.b, pk.c].map(v => Math.round(v * 1e6) / 1e6), [6, 4, 5]);
  near('保持取向：仍是正交', pk.alpha + pk.beta + pk.gamma, 270, 1e-9);
  eq('无原晶胞时退回规范取向', vectorsFromParamsKeep(null, 3, 4, 5, 90, 90, 90), C0);
}

// ---------------------------------------------------------------- 13) 键型（双/三/虚线/一实一虚，v1.11.0）
sec('13) 键型规划与显式键解析');
{
  const A = [0, 0, 0], B = [1.4, 0, 0];
  // ---- 垂直基：单位、垂直于键方向、且与调用次序无关（确定性）
  const [p, v] = perpBasis(A, B);
  near('perpBasis 是单位向量', Math.hypot(...p), 1, 1e-12);
  near('perpBasis 垂直于键方向', p[0] * 1 + p[1] * 0 + p[2] * 0, 0, 1e-12);
  near('第二个基也垂直于键方向', v[0], 0, 1e-12);
  eq('perpBasis 可重复（不抖动）', perpBasis(A, B)[0], p);
  eq('反向键仍是同一个偏移方向', perpBasis(B, A)[0].map(x => Math.abs(x)), p.map(x => Math.abs(x)));

  // ---- 股数 / 虚实
  eq('单键 = 1 股实线', bondStrands(A, B, 1, 'solid', 0.24).map(s => s.dash), [false]);
  eq('双键 = 2 股实线', bondStrands(A, B, 2, 'solid', 0.24).map(s => s.dash), [false, false]);
  eq('三键 = 3 股实线', bondStrands(A, B, 3, 'solid', 0.24).map(s => s.dash), [false, false, false]);
  eq('虚线键（单键）= 1 股虚线', bondStrands(A, B, 1, 'dashed', 0.24).map(s => s.dash), [true]);
  eq('虚线键（双键）= 2 股都虚', bondStrands(A, B, 2, 'dashed', 0.24).map(s => s.dash), [true, true]);
  eq('一实一虚（单键）拆成 2 股：实+虚', bondStrands(A, B, 1, 'mixed', 0.24).map(s => s.dash), [false, true]);
  eq('一实一虚（双键）也是实+虚', bondStrands(A, B, 2, 'mixed', 0.24).map(s => s.dash), [false, true]);
  eq('芳香键 = 实+虚', bondStrands(A, B, 1, 'aromatic', 0.24).map(s => s.dash), [false, true]);
  {
    // 球棍式（symmetric，默认）：两股对称偏 ±s/2
    const sBs = bondStrands(A, B, 2, 'solid', 0.24);
    near('球棍式双键两股对称偏移 = s/2', Math.hypot(...sBs[0].off), 0.12, 1e-12);
    // 棍式/线式（axis-side）：第一股在键轴、第二股偏 sep×AROM_INSET
    const s2 = bondStrands(A, B, 2, 'solid', 0.24, null, null, 'axis-side');
    near('棍式双键第一股在键轴上不偏移', Math.hypot(...s2[0].off), 0, 1e-12);
    near('棍式双键第二股偏移 = sep × AROM_INSET',
      Math.hypot(...s2[1].off), 0.24 * AROM_INSET, 1e-12);
    const s3 = bondStrands(A, B, 3, 'solid', 0.24);
    near('三键外侧两股间距 = 2×sep', Math.hypot(s3[0].off[0] - s3[2].off[0], s3[0].off[1] - s3[2].off[1], s3[0].off[2] - s3[2].off[2]), 0.48, 1e-12);
    near('三键中间那股不偏移', Math.hypot(...s3[1].off), 0, 1e-12);
    // 多键粗细：棍式（axis-side）双键两股**与单键同粗**（区分靠偏移，不靠缩细，
    // 否则同位置的封口球会比股大一截）；球棍式（symmetric）仍按 0.78× 收细。
    eq('单股粗细 = 1.0×', bondStrands(A, B, 1, 'solid', 0.24)[0].rScale, 1);
    eq('棍式双键第一股 = 1.0×（与单键同粗）', s2[0].rScale, 1);
    eq('棍式双键第二股 = 0.78×（收细）', s2[1].rScale, 0.78);
    eq('球棍式双键两股 = 0.78×', sBs[0].rScale, 0.78);
    eq('三股粗细 = 0.62×', s3[0].rScale, 0.62);
    // 芳香键：实线留在键轴上（环的轮廓）+ 一条**内圈**虚线；稠环共用边两侧各一条
    const ar = bondStrands(A, B, 1, 'aromatic', 0.24);
    eq('芳香键 = 轴上实线 + 一条内圈虚线（实线不偏移）',
      [ar.length, ar[0].dash, ar[1].dash, Math.hypot(...ar[0].off)], [2, false, true, 0]);
    ok('芳香键内圈虚线比实线细', ar[1].rScale < ar[0].rScale, `${ar[1].rScale} vs ${ar[0].rScale}`);
    near('芳香键内圈偏移 = AROM_INSET × sep', Math.hypot(...ar[1].off), 0.24 * AROM_INSET, 1e-12);
    const ar2 = bondStrands(A, B, 1, 'aromatic', 0.24, [0, 0, 1], [-1, 1]);
    eq('稠环共用边 → 两侧各一条内圈虚线（共 3 股）', [ar2.length, ar2.filter(x => x.dash).length], [3, 2]);
  }

  // ---- 虚线切段
  {
    const sp = dashSpans(A, B, [0, 0, 0], { step: 0.35, duty: 0.5, max: 24 });
    eq('1.4 Å / 0.35 = 4 段', sp.length, 4);
    ok('每段都落在键内', sp.every(([s, e]) => s[0] >= -1e-12 && e[0] <= 1.4 + 1e-12));
    near('虚线占位比 = duty', sp.reduce((t, [s, e]) => t + (e[0] - s[0]), 0) / 1.4, 0.5, 1e-9);
    ok('段与段之间有空隙', sp.every(([s], k) => k === 0 || s[0] > sp[k - 1][1][0]));
    eq('键长为 0 时不产生段', dashSpans(A, A, [0, 0, 0]), []);
    ok('超长键段数受 max 限制', dashSpans([0, 0, 0], [100, 0, 0], [0, 0, 0], { step: 0.3, max: 24 }).length === 24);
  }

  // ---- 半段（按两端元素着色）
  {
    const segs = bondSegments(A, B, [0, 0, 0], false);
    eq('实线一股 → 2 个半段', segs.length, 2);
    eq('半段归属：i 端 / j 端', segs.map(s => s.end), [0, 1]);
    near('分界点在正中', segs[0].b[0], 0.7, 1e-12);
    const dseg = bondSegments(A, B, [0, 0, 0], true, { step: 0.35 });
    ok('虚线的每个半段都在自己那一侧', dseg.every(s => (s.end === 0 ? s.b[0] <= 0.7 + 1e-9 : s.a[0] >= 0.7 - 1e-9)));
  }

  // ---- 界面强制键型
  eq('强制单键', applyBondStyle({ i: 0, j: 1, order: 3, type: 'dashed' }, 'single'), { i: 0, j: 1, order: 1, type: 'solid' });
  eq('强制双键', applyBondStyle({ i: 0, j: 1, order: 1 }, 'double'), { i: 0, j: 1, order: 2, type: 'solid' });
  eq('强制三键', applyBondStyle({ i: 0, j: 1, order: 1 }, 'triple'), { i: 0, j: 1, order: 3, type: 'solid' });
  eq('强制虚线（保留键级）', applyBondStyle({ i: 0, j: 1, order: 2 }, 'dashed'), { i: 0, j: 1, order: 2, type: 'dashed' });
  eq('强制一实一虚', applyBondStyle({ i: 0, j: 1, order: 2 }, 'mixed'), { i: 0, j: 1, order: 2, type: 'mixed' });
  eq('auto 原样保留', applyBondStyle({ i: 0, j: 1, order: 2, type: 'aromatic' }, 'auto'), { i: 0, j: 1, order: 2, type: 'aromatic' });

  // ---- bondsFor：显式键优先 + 周期镜像复制 + 去重
  {
    const atoms = [
      { Z: 6, xyz: [0, 0, 0] }, { Z: 8, xyz: [1.2, 0, 0] }, { Z: 6, xyz: [3, 0, 0] },
    ];
    const ex = { bonds: [{ i: 0, j: 1, order: 2, type: 'solid' }], nat: 3 };
    const b1 = bondsFor(atoms, { explicit: ex });
    eq('有显式键时不再跑距离判据', b1.length, 1);
    eq('显式键的键级被保留', [b1[0].order, b1[0].type], [2, 'solid']);

    // 周期展开成 2 个镜像：显式键复制一份，跨边界键由距离判据补上
    const ext = [...atoms, { Z: 6, xyz: [5, 0, 0] }, { Z: 8, xyz: [6.2, 0, 0] }, { Z: 6, xyz: [8, 0, 0] }];
    const b2 = bondsFor(ext, { explicit: ex });
    ok('镜像后键数增加（显式复制 + 跨边界补键）', b2.length >= 2, `bonds=${b2.length}`);
    ok('两个镜像各有一根双键', b2.filter(b => b.order === 2).length === 2);
    eq('无重复键', new Set(b2.map(b => `${b.i},${b.j}`)).size, b2.length);

    eq('没有显式键 → 退回距离判据', bondsFor(atoms).length >= 1, true);
  }

  // ---- 各格式的显式键解析
  {
    const mol2 = [
      '@<TRIPOS>MOLECULE', 't', ' 3 2 0 0 0', 'SMALL', 'NO_CHARGES',
      '@<TRIPOS>ATOM',
      '      1 C1          0.0000    0.0000    0.0000 C.3',
      '      2 C2          1.4000    0.0000    0.0000 C.2',
      '      3 O1          2.5000    0.0000    0.0000 O.2',
      '@<TRIPOS>BOND',
      '     1    1    2 2',
      '     2    2    3 ar',
      '     3    1    3 du',
    ].join('\n');
    const b = readMOL2(mol2, 'a.mol2').bonds;
    eq('MOL2 键数（哑键 du 被丢弃）', b.length, 2);
    eq('MOL2 双键', [b[0].i, b[0].j, b[0].order], [0, 1, 2]);
    eq('MOL2 芳香键', [b[1].i, b[1].j, b[1].type], [1, 2, 'aromatic']);
  }
  {
    const mdl = [
      'title', '  prog', 'comment',
      '  3  2  0  0  0  0  0  0  0  0999 V2000',
      '    0.0000    0.0000    0.0000 C   0  0',
      '    1.4000    0.0000    0.0000 C   0  0',
      '    2.5000    0.0000    0.0000 O   0  0',
      '  1  2  2  0',
      '  2  3  1  0',
      'M  END',
    ].join('\n');
    const b = readMDL(mdl, 'a.mol').bonds;
    eq('MDL V2000 键数', b.length, 2);
    eq('MDL V2000 双键（类型 2）', [b[0].i, b[0].j, b[0].order], [0, 1, 2]);
    eq('MDL V2000 单键（类型 1）', [b[1].i, b[1].j, b[1].order], [1, 2, 1]);
  }
  {
    const v3 = [
      'title', '  prog', 'comment',
      '  0  0  0  0  0  0  0  0  0  0999 V3000',
      'M  V30 COUNTS 3 2 0 0 0',
      'M  V30 BEGIN ATOM',
      'M  V30 1 C 0.0000 0.0000 0.0000 0',
      'M  V30 2 C 1.4000 0.0000 0.0000 0',
      'M  V30 3 O 2.5000 0.0000 0.0000 0',
      'M  V30 END ATOM',
      'M  V30 BEGIN BOND',
      'M  V30 1 2 1 2',
      'M  V30 2 1 2 3',
      'M  V30 END BOND',
      'M  V30 END CTAB',
      'M  END',
    ].join('\n');
    const b = readMDL(v3, 'a.mol').bonds;
    eq('MDL V3000 键数', b.length, 2);
    eq('MDL V3000 双键（类型 2）', [b[0].i, b[0].j, b[0].order], [0, 1, 2]);
  }
  {
    // PDB：CONECT 只给连接关系，键级一律 1；双向重复要能去掉
    const pdb = [
      'CRYST1   10.000   10.000   10.000  90.00  90.00  90.00 P 1',
      'ATOM      1  C   ALA A   1       0.000   0.000   0.000  1.00  0.00           C',
      'ATOM      2  O   ALA A   1       1.200   0.000   0.000  1.00  0.00           O',
      'CONECT    1    2',
      'CONECT    2    1',
      'END',
    ].join('\n');
    const r = readPDB(pdb, 'a.pdb');
    eq('PDB CONECT → 1 条键（双向去重）', r.bonds.length, 1);
    eq('PDB 键级一律 1', [r.bonds[0].i, r.bonds[0].j, r.bonds[0].order], [0, 1, 1]);
  }
  {
    const cif = [
      'data_t',
      '_cell_length_a 10', '_cell_length_b 10', '_cell_length_c 10',
      '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
      'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
      'C1 0.1 0.1 0.1', 'C2 0.2 0.1 0.1',
      'loop_', '_geom_bond_atom_site_label_1', '_geom_bond_atom_site_label_2', '_geom_bond_multiplicity',
      'C1 C2 2',
    ].join('\n');
    const r = readCIF(cif, 'a.cif');
    eq('CIF _geom_bond → 1 条键', r.bonds.length, 1);
    eq('CIF 多重度 2 → 双键', [r.bonds[0].i, r.bonds[0].j, r.bonds[0].order], [0, 1, 2]);
  }
  {
    // xyz 没有键信息 → bonds 应为 undefined（渲染时退回距离判据）
    const xyz = ['3', 'c', 'C 0.0 0.0 0.0', 'O 1.2 0.0 0.0', 'C 3.0 0.0 0.0'].join('\n');
    eq('XYZ 不产生显式键', readXYZ(xyz, 'a.xyz').bonds, undefined);
  }
}

// ---------------------------------------------------------------- 9) 多帧 / 轨迹（v1.11.0）
sec('9) 多帧 / 轨迹（帧序数从 0 起）');
{
  // ---- 纯数据模型：单帧退化语义 ----
  const one = { atoms: [{ Z: 6, xyz: [0, 0, 0] }] };
  eq('无 frames → 帧数 1', frameCount(one), 1);
  ok('无 frames → 不是多帧', !hasFrames(one));
  eq('frames 只有 1 帧 → 帧数 1', frameCount({ atoms: one.atoms, frames: [{ atoms: one.atoms }] }), 1);
  eq('单帧取原子 → 就是 cube.atoms', frameAtoms(one, 0), one.atoms);
  eq('单帧夹取越界序数 → 0', clampFrame(one, 99), 0);
  eq('单帧无标签', frameLabel(one, 0), '');

  // ---- 多帧：0 起、越界夹取、首帧不另存 ----
  const fa = [{ Z: 1, xyz: [0, 0, 0] }], fb = [{ Z: 1, xyz: [1, 0, 0] }], fc = [{ Z: 1, xyz: [2, 0, 0] }];
  const multi = { atoms: fa, frames: [{ atoms: fa, label: 'f0' }, { atoms: fb, label: 'f1' }, { atoms: fc, label: 'f2' }] };
  eq('3 帧 → 帧数 3', frameCount(multi), 3);
  ok('3 帧 → 是多帧', hasFrames(multi));
  eq('frameAtoms(0) → 首帧（与 cube.atoms 同一份，不另存）', frameAtoms(multi, 0), fa);
  eq('frameAtoms(2) → 末帧', frameAtoms(multi, 2), fc);
  eq('越界 → 夹到末帧', frameAtoms(multi, 99), fc);
  eq('负数 → 夹到第 0 帧', frameAtoms(multi, -5), fa);
  eq('小数 → 四舍五入', frameAtoms(multi, 1.4), fb);
  eq('clampFrame 上界', clampFrame(multi, 7), 2);
  eq('clampFrame 下界', clampFrame(multi, -7), 0);
  eq('帧标签', [frameLabel(multi, 0), frameLabel(multi, 2)], ['f0', 'f2']);
  eq('越界取标签也夹到末帧', frameLabel(multi, 99), 'f2');

  // ---- XYZ 拼接多帧 ----
  const xyz3 = [
    '2', 'step 0', 'H 0.0 0.0 0.0', 'H 0.7 0.0 0.0',
    '2', 'step 1', 'H 0.0 0.0 0.1', 'H 0.7 0.0 0.1',
    '2', 'step 2', 'H 0.0 0.0 0.2', 'H 0.7 0.0 0.2',
  ].join('\n');
  const rx = readXYZ(xyz3, 'traj.xyz');
  eq('XYZ 三帧 → 帧数 3', frameCount(rx), 3);
  eq('XYZ 首帧 atoms 即 cube.atoms', rx.atoms, rx.frames[0].atoms);
  eq('XYZ 帧标签（注释行）', rx.frames.map(f => f.label), ['step 0', 'step 1', 'step 2']);
  // v1.14.1 懒解析：i>0 的帧不预存 atoms，改为 frameLoader 按需解析；坐标仍必须正确
  ok('懒帧：第 2 帧不预存 atoms（只有 frameLoader）',
    rx.frames[2].atoms === undefined && typeof rx.frameLoader === 'function');
  eq('XYZ 第 2 帧坐标（懒解析）', frameAtoms(rx, 2)[1].xyz, [0.7, 0, 0.2]);
  eq('XYZ 各帧原子数一致（懒解析）', [0, 1, 2].map(i => frameAtoms(rx, i).length), [2, 2, 2]);
  ok('XYZ 帧整齐 → 无告警', !rx.warnings);
  // 懒帧有界缓存：重复取同一帧应命中（对象引用一致）
  ok('懒帧缓存命中（同一引用）', frameAtoms(rx, 2) === frameAtoms(rx, 2));
  // 元素序号复用首帧（第 2 帧 H 仍是 Z=1）
  eq('懒帧复用首帧元素序号', frameAtoms(rx, 2).map(a => a.Z), [1, 1]);

  // v1.14.1：旧的 2000 帧 / 200 万原子硬截断已取消（改为懒解析）——2100 帧不再被截
  const many = [];
  for (let k = 0; k < 2100; k++) many.push('1', 'f' + k, 'H 0 0 ' + (k * 0.01).toFixed(3));
  const rMany = readXYZ(many.join('\n'), 'many.xyz');
  eq('超过旧的 2000 帧上限也不再截断', frameCount(rMany), 2100);
  eq('第 2099 帧懒解析正确', frameAtoms(rMany, 2099)[0].xyz, [0, 0, 20.99]);

  // 单帧 xyz 不应产生 frames 字段（避免单帧文件白白多占内存 / 触发界面显示）
  const rx1 = readXYZ('2\nonly\nH 0.0 0.0 0.0\nH 0.7 0.0 0.0', 'a.xyz');
  eq('单帧 XYZ 不产生 frames', rx1.frames, undefined);
  eq('单帧 XYZ 帧数 1', frameCount(rx1), 1);

  // 末帧不完整 → 停止读取 + 告警，绝不静默丢数据
  const rxBad = ['2', 'ok', 'H 0.0 0.0 0.0', 'H 0.7 0.0 0.0', '3', 'truncated', 'H 0 0 0'].join('\n');
  const rb = readXYZ(rxBad, 'bad.xyz');
  eq('末帧截断 → 只保留完整帧', frameCount(rb), 1);
  ok('末帧截断 → 有告警', Array.isArray(rb.warnings) && rb.warnings.length > 0, rb.warnings && rb.warnings[0]);

  // 各帧原子数不一致 → 告警（但仍读进来，用户可能确实在看变组成轨迹）
  const rxMix = ['1', 'a', 'H 0 0 0', '2', 'b', 'H 0 0 0', 'H 1 0 0'].join('\n');
  const rm = readXYZ(rxMix, 'mix.xyz');
  eq('各帧原子数不一致 → 仍然读成 2 帧', frameCount(rm), 2);
  ok('各帧原子数不一致 → 有告警', Array.isArray(rm.warnings) && rm.warnings.length > 0);

  // ---- PDB MODEL / ENDMDL 多帧 ----
  const atomLine = (ser, z) =>
    `ATOM  ${String(ser).padStart(5)}  C   ALA A   1       0.000   0.000   ${z.toFixed(3).padStart(7)}  1.00  0.00           C`;
  const pdb3 = [
    'MODEL        1', atomLine(1, 0.0), 'ENDMDL',
    'MODEL        2', atomLine(1, 1.0), 'ENDMDL',
    'MODEL        3', atomLine(1, 2.0), 'ENDMDL',
    'END',
  ].join('\n');
  const rp = readPDB(pdb3, 'traj.pdb');
  eq('PDB 三帧 → 帧数 3', frameCount(rp), 3);
  eq('PDB 首帧 atoms 即 cube.atoms', rp.atoms, rp.frames[0].atoms);
  eq('PDB 帧标签 = MODEL 序号', rp.frames.map(f => f.label), ['1', '2', '3']);
  eq('PDB 第 1 帧 z 坐标（懒解析入口）', frameAtoms(rp, 1)[0].xyz[2], 1.0);
  ok('PDB 多帧不预先物化（除首帧外走 frameLoader）',
    rp.frames.slice(1).every(f => !f.atoms) && typeof rp.frameLoader === 'function',
    JSON.stringify(rp.frames.map(f => !!f.atoms)));

  const rp1 = readPDB([atomLine(1, 0), 'END'].join('\n'), 'a.pdb');
  eq('无 MODEL 的 PDB → 单帧，不产生 frames', rp1.frames, undefined);

  // altLoc 过滤必须**逐帧独立**：否则第 0 帧记下的构象会把后面所有帧的同名原子全滤掉
  // 列位：13-16 原子名（" CA "）、17 altLoc、18-20 残基名、22 链
  const altOf = (ser, alt, z) =>
    `ATOM  ${String(ser).padStart(5)}  CA ${alt}ALA A   1       0.000   0.000   ${z.toFixed(3).padStart(7)}  1.00  0.00           C`;
  const pdbAlt = [
    'MODEL        1', altOf(1, 'A', 0.0), altOf(2, 'B', 0.0), 'ENDMDL',
    'MODEL        2', altOf(1, 'A', 1.0), altOf(2, 'B', 1.0), 'ENDMDL',
    'END',
  ].join('\n');
  const ra = readPDB(pdbAlt, 'alt.pdb');
  eq('altLoc 逐帧过滤：2 帧各留 1 个原子', [0,1].map(i => frameAtoms(ra, i).length), [1, 1]);
  eq('altLoc 逐帧过滤：第 2 帧 z 正确', frameAtoms(ra, 1)[0].xyz[2], 1.0);
}

// ---------------------------------------------------------------- MS 格式与晶系判定（v1.12.0）
sec('14) Materials Studio .xsd / .xtd 解析');
{
  const nearVec = (name, got, want) =>
    ok(name, got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) <= 1e-9),
      `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  const XSD_PERIODIC = `<?xml version="1.0" encoding="UTF-8"?>
<XSD Version="6.0">
  <AtomisticTreeRoot ID="1" NumChildren="1">
    <!-- MS 周期体系 -->
    <SymmetrySystem ID="2"><MappingSet ID="9"><MappingFamily ID="10">
      <IdentityMapping ID="11">
        <SpaceGroup ID="6" Parent="2" XYZ="0.00,0.00,0.00"
          AVector="4.0000000000000000,0.0000000000000000,0.0000000000000000"
          BVector="0.0000000000000000,5.0000000000000000,0.0000000000000000"
          CVector="0.0000000000000000,0.0000000000000000,6.0000000000000000"
          OrientationBase="C along Z, B in YZ plane" LongName="P 1" ITNumber="1"
          System="Orthorhombic" SchoenfliesName="D2-1" Centering="3D Primitive-Centered"/>
        <Atom3d ID="4" Components="C" XYZ="0.1,0.2,0.3"/>
        <Atom3d ID="5" Components="O" XYZ="0.5,0.4,0.6"/>
        <Bond ID="7" Connects="4,5"/>
      </IdentityMapping>
    </MappingFamily></MappingSet></SymmetrySystem>
  </AtomisticTreeRoot>
</XSD>`;

  ok('sniffXSD 认出周期 XSD', sniffXSD(XSD_PERIODIC).ok);
  ok('sniffXSD 拒绝普通文本', !sniffXSD('ATOM 1 C 0 0 0').ok);
  ok('sniffXSD 给出压缩 xsd 的可操作提示', /压缩/.test(sniffXSD('PK\u0003\u0004 blah').reason || ''));
  ok('sniffXTD 认出 XTD 根元素', sniffXTD('<XTD Version="6.0"><AtomisticTreeRoot/></XTD>').ok);

  const c = readXSD(XSD_PERIODIC, 'cell.xsd');
  eq('周期 XSD 原子数与元素', [c.atoms.length, c.atoms[0].Z, c.atoms[1].Z], [2, 6, 8]);
  nearVec('周期 XSD 分数坐标已换算成笛卡尔', c.atoms[0].xyz, [0.4, 1.0, 1.8]);
  nearVec('周期 XSD 第二原子笛卡尔', c.atoms[1].xyz, [2.0, 2.0, 3.6]);
  ok('周期 XSD 带晶胞', c.hasCell === true && c.hasGrid === false);
  near('周期 XSD a=4', c.cell.a, 4, 1e-9);
  near('周期 XSD c=6', c.cell.c, 6, 1e-9);
  eq('周期 XSD 显式键（Bond/Connects → 下标）', c.bonds, [{ i: 0, j: 1, order: 1, type: 'solid' }]);
  eq('周期 XSD 读出 MS 自带的晶系/空间群元数据',
    [c.msSymmetry.system, c.msSymmetry.hm, c.msSymmetry.itNumber], ['Orthorhombic', 'P 1', '1']);
  eq('周期 XSD 无告警', c.warnings, []);

  const XSD_MOL = `<XSD Version="6.0"><AtomisticTreeRoot ID="1"><Molecule ID="2" Name="mol">
    <Atom3d ID="3" Components="C" XYZ="1.0,2.0,3.0"/>
    <Atom3d ID="4" Components="H" XYZ="1.0,2.0,4.0"/>
    <Bond ID="5" Connects="3,4"/>
  </Molecule></AtomisticTreeRoot></XSD>`;
  const m = readXSD(XSD_MOL, 'mol.xsd');
  eq('非周期 XSD 的 XYZ 是笛卡尔（不换算）', m.atoms[0].xyz, [1, 2, 3]);
  ok('非周期 XSD 无晶胞', m.hasCell === false);
  eq('非周期 XSD 显式键', m.bonds, [{ i: 0, j: 1, order: 1, type: 'solid' }]);

  const XTD = `<XTD Version="6.0"><AtomisticTreeRoot ID="1">
    <Trajectory NumFrames="12" FrameData=".trj"/>
    <Molecule ID="2"><Atom3d ID="3" Components="C" XYZ="0,0,0"/></Molecule>
  </AtomisticTreeRoot></XTD>`;
  const t = readXTD(XTD, 'traj.xtd');
  eq('XTD 能读出结构', t.atoms.length, 1);
  ok('XTD 明确告警 .trj 私有二进制不解析', t.warnings.some(w => w.includes('.trj')));
  ok('XTD 读出索引声明的帧数', t.warnings.some(w => w.includes('12 帧')));

  // XML 子集：命名空间前缀、实体、自闭合、注释、CDATA、属性值里的 '>'
  const doc = parseXML(`<?xml version="1.0"?><!-- c --><ms:Root a="1 &gt; 0" b='&quot;q&quot;'>
    <ms:Child x="1"/><![CDATA[plain text]]></ms:Root>`);
  const rt = findAllMS(doc, 'Root')[0];
  eq('XML 实体与命名空间前缀', [rt.attrs.a, rt.attrs.b], ['1 > 0', '"q"']);
  eq('XML 自闭合子元素', findAllMS(doc, 'Child')[0].attrs.x, '1');
  ok('XML CDATA 文本', rt.text.includes('plain text'));

  registerMSFormats();     // 注册到统一格式表（与 boot() 里做的是同一件事）
  const auto = readCubeAuto(XSD_MOL, 'mol.xsd');
  eq('readCubeAuto 按扩展名分派到 xsd', auto.kind, 'xsd');
  eq('readCubeAuto 的 xsd 结果无格点', auto.cube.hasGrid, false);
}
function findAllMS(node, tag) {   // 小工具：selftest 里的 findAll（避免和被测模块的同名函数混淆）
  const out = [], t = tag.toLowerCase();
  (function walk(n) { for (const c of n.children || []) { if (c.tag.toLowerCase() === t) out.push(c); walk(c); } })(node);
  return out;
}

sec('15) 晶系判定 / 标准取向 / 参数编辑不旋转');
{
  const V = vectorsFromParams;
  const Ccub = V(3, 3, 3, 90, 90, 90);
  const Ctet = V(3, 3, 5, 90, 90, 90);
  const Cort = V(3, 4, 5, 90, 90, 90);
  const Chex = V(3, 3, 5, 90, 90, 120);
  const Ctri = V(3, 3, 3, 70, 70, 70);
  const Cmon = V(3, 4, 5, 90, 105, 90);
  const CtriCl = V(3, 4, 5, 80, 85, 100);
  const sys = (C) => classifyCell(C).system;
  eq('7 晶系逐一判定', [sys(Ccub), sys(Ctet), sys(Cort), sys(Chex), sys(Ctri), sys(Cmon), sys(CtriCl)],
    ['cubic', 'tetragonal', 'orthorhombic', 'hexagonal', 'trigonal', 'monoclinic', 'triclinic']);
  eq('晶系表 7 项', Object.keys(CRYSTAL_SYSTEMS).length, 7);
  eq('标准晶胞置信度高', classifyCell(Chex).confidence, 'high');
  eq('六方 γ=60° 同样判为六方', sys(V(3, 3, 5, 90, 90, 60)), 'hexagonal');
  eq('轻微容差内扰动仍是四方', sys(V(3, 3.02, 5, 90, 90, 90)), 'tetragonal');
  eq('三斜给出最接近的晶系', classifyCell(CtriCl).nearest, 'monoclinic');
  eq('唯一轴 c 的单斜被明确报告',
    [classifyCell(V(3, 4, 5, 90, 90, 105)).system, classifyCell(V(3, 4, 5, 90, 90, 105)).uniqueAxis],
    ['monoclinic', 'c']);
  ok('退化晶胞判为 invalid', classifyCell([[1, 0, 0], [0, 1, 0], [0, 0, 0]]).invalid);

  // orientBasis：严格正交、右手系
  const E = orientBasis(CtriCl);
  const dot = (i, j) => E[0][i] * E[0][j] + E[1][i] * E[1][j] + E[2][i] * E[2][j];
  near('E 列 0·1 正交', dot(0, 1), 0, 1e-12);
  near('E 列 1·2 正交', dot(1, 2), 0, 1e-12);
  near('E 列归一', dot(2, 2), 1, 1e-12);
  const det = E[0][0] * (E[1][1] * E[2][2] - E[1][2] * E[2][1])
            - E[0][1] * (E[1][0] * E[2][2] - E[1][2] * E[2][0])
            + E[0][2] * (E[1][0] * E[2][1] - E[1][1] * E[2][0]);
  near('E 是右手系 det=+1', det, 1, 1e-12);

  // 关键回归：对任意（含旋转过的）晶胞，用自身参数回代应还原自身
  const th = 0.6, cs = Math.cos(th), sn = Math.sin(th);
  const Rz = [[cs, -sn, 0], [sn, cs, 0], [0, 0, 1]];
  const rot = (C) => C.map(v => [
    Rz[0][0] * v[0] + Rz[0][1] * v[1] + Rz[0][2] * v[2],
    Rz[1][0] * v[0] + Rz[1][1] * v[1] + Rz[1][2] * v[2],
    Rz[2][0] * v[0] + Rz[2][1] * v[1] + Rz[2][2] * v[2],
  ]);
  const Cr = rot(CtriCl), pr = paramsFromVectors(Cr);
  const back = vectorsFromParamsKeep(Cr, pr.a, pr.b, pr.c, pr.alpha, pr.beta, pr.gamma);
  let maxErr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) maxErr = Math.max(maxErr, Math.abs(back[i][k] - Cr[i][k]));
  ok('旋转过的三斜晶胞：自身参数回代精确还原（QR 一致性）', maxErr < 1e-9, `maxErr=${maxErr}`);

  // 核心需求：改参数只改形状，角度严格等于输入、朝向不动
  const C3 = vectorsFromParamsKeep(Cr, pr.a, pr.b, pr.c + 1, pr.alpha, pr.beta, pr.gamma);
  const p3 = paramsFromVectors(C3);
  near('改 c 后 c 精确 +1', p3.c, pr.c + 1, 1e-9);
  near('改 c 后 α 不变', p3.alpha, pr.alpha, 1e-9);
  near('改 c 后 γ 不变', p3.gamma, pr.gamma, 1e-9);
  near('改 c 后整体朝向不变（无集体旋转）', orientationDelta(Cr, C3), 0, 1e-6);

  // 反复拖动参数不应累积漂移（老式矩阵反解的痛点）
  let Cc = Cr;
  for (let i = 0; i < 60; i++) {
    const q = paramsFromVectors(Cc);
    Cc = vectorsFromParamsKeep(Cc, q.a + (i % 2 ? 0.01 : -0.01), q.b, q.c, q.alpha, q.beta, q.gamma);
  }
  near('反复编辑 60 次后角度仍精确', paramsFromVectors(Cc).gamma, pr.gamma, 1e-8);
  near('反复编辑 60 次后朝向不漂移', orientationDelta(Cr, Cc), 0, 1e-6);

  // 按晶系吸附：保持朝向，只把参数吸到理想值
  const Cnear = V(3, 3.05, 5, 90, 90, 118);
  const snapped = snapCellToSystem(Cnear, 'hexagonal');
  const ps = paramsFromVectors(snapped.C);
  near('吸附后 γ=120°', ps.gamma, 120, 1e-8);
  near('吸附后 a=b', ps.a, ps.b, 1e-8);
  near('吸附保持当前朝向', orientationDelta(Cnear, snapped.C), 0, 1e-6);
  eq('吸附返回晶系与改动清单', snapped.system, 'hexagonal');
  ok('吸附列出被改的参数', snapped.changes.length >= 2, snapped.changes.join(' | '));

  // 规范取向 + 原子同步重投影
  const Cs = standardVectors(Chex, 'hexagonal');
  near('规范取向 a 沿 +x（y=0）', Cs[0][1], 0, 1e-9);
  near('规范取向 a 沿 +x（z=0）', Cs[0][2], 0, 1e-9);
  near('规范取向 b 在 xy 平面', Cs[1][2], 0, 1e-9);
  near('规范取向 γ=120°', paramsFromVectors(Cs).gamma, 120, 1e-9);
  const at = [{ Z: 6, xyz: [1.5, 1.0, 2.5] }];        // 在 Cort 里 f=(0.5,0.25,0.5)
  const Cnew = [[3, 0, 0], [0, 4, 0], [0, 0, 8]];
  const moved = reprojectAtoms(at, Cort, Cnew, [0, 0, 0]);
  ok('重投影保持分数坐标（c 拉长 → z 同比例变）',
    moved[0].xyz.every((v, i) => Math.abs(v - [1.5, 1.0, 4.0][i]) <= 1e-9), JSON.stringify(moved[0].xyz));
  ok('重投影不改原数组', at[0].xyz[2] === 2.5);

  const rotC = Cort.map(v => [-v[1], v[0], v[2]]);
  near('orientationDelta 报告 90° 旋转', orientationDelta(Cort, rotC), 90, 1e-6);

  // v1.12.0 修正：三方用六方轴时不能按菱方（a=b=c、α=β=γ）吸附，否则晶胞会被毁掉
  const CtrigHex = V(5, 5, 13, 90, 90, 120);
  const snappedHex = snapCellToSystem(CtrigHex, 'trigonal');
  const pth = paramsFromVectors(snappedHex.C);
  near('三方（六方轴）吸附后 a 仍 = 5', pth.a, 5, 1e-8);
  near('三方（六方轴）吸附后 c 仍 = 13', pth.c, 13, 1e-8);
  near('三方（六方轴）吸附后 γ 仍 = 120', pth.gamma, 120, 1e-8);
  near('三方（六方轴）吸附不把角度抹成 100°', pth.beta, 90, 1e-8);

  // 「摆正」只旋转、不改形状：三斜晶胞的参数与体积必须原样保留
  const CtriRaw = V(3.1, 4.2, 5.3, 78, 83, 71);
  const CtriStd = standardVectors(CtriRaw);
  const pb = paramsFromVectors(CtriRaw), pc = paramsFromVectors(CtriStd);
  near('摆正三斜：a 不变', pc.a, pb.a, 1e-9);
  near('摆正三斜：b 不变', pc.b, pb.b, 1e-9);
  near('摆正三斜：c 不变', pc.c, pb.c, 1e-9);
  near('摆正三斜：α 不变', pc.alpha, pb.alpha, 1e-9);
  near('摆正三斜：β 不变', pc.beta, pb.beta, 1e-9);
  near('摆正三斜：γ 不变', pc.gamma, pb.gamma, 1e-9);
  near('摆正三斜：体积不变', cellVolume(CtriStd), cellVolume(CtriRaw), 1e-9);

  // IT 编号 → 晶系（CIF 常只有 IT 号，没有显式 crystal-system 标签）
  eq('IT 1 → 三斜', systemFromITNumber(1), 'triclinic');
  eq('IT 14 → 单斜', systemFromITNumber(14), 'monoclinic');
  eq('IT 62 → 正交', systemFromITNumber(62), 'orthorhombic');
  eq('IT 139 → 四方', systemFromITNumber(139), 'tetragonal');
  eq('IT 167 → 三方', systemFromITNumber(167), 'trigonal');
  eq('IT 194 → 六方', systemFromITNumber(194), 'hexagonal');
  eq('IT 225 → 立方', systemFromITNumber(225), 'cubic');
}

// ---------------------------------------------------------------- X) 第一布里渊区（v1.13.0 C）
sec('X) 倒格子与第一布里渊区（Wigner–Seitz 半空间裁剪）');
{
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const len = v => Math.hypot(v[0], v[1], v[2]);
  const cub = [[3, 0, 0], [0, 3, 0], [0, 0, 3]];
  const a = 4;
  const fccConv = [[a, 0, 0], [0, a, 0], [0, 0, a]];
  const fccPrim = [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]];
  const bccPrim = [[-a / 2, a / 2, a / 2], [a / 2, -a / 2, a / 2], [a / 2, a / 2, -a / 2]];
  const hex = [[3, 0, 0], [-1.5, 3 * Math.sqrt(3) / 2, 0], [0, 0, 5]];
  const tri = [[3.1, 0, 0], [0.4, 3.4, 0], [0.3, -0.2, 4.2]];

  const B = reciprocalVectors(cub);
  ok('倒格矢 B·C = 2π δ（对角）', [0, 1, 2].every(i => Math.abs(dot(B[i], cub[i]) - 2 * Math.PI) < 1e-9));
  ok('倒格矢 B·C = 0（非对角）', [0, 1, 2].every(i => [0, 1, 2].every(j => i === j || Math.abs(dot(B[i], cub[j])) < 1e-9)));
  near('倒格子体积 = (2π)³ / V(cell)', reciprocalVolume(B), 8 * Math.PI ** 3 / cellVolume(cub), 1e-9);
  ok('twoPi=false 时 B·C = 1', Math.abs(dot(reciprocalVectors(cub, false)[0], cub[0]) - 1) < 1e-9);
  eq('退化晶胞 → 倒格矢 null', reciprocalVectors([[1, 0, 0], [2, 0, 0], [0, 0, 1]]), null);
  const f = [0.25, -0.5, 0.75];
  ok('fracToK / kToFrac 互逆', kToFrac(B, fracToK(B, f)).every((v, i) => Math.abs(v - f[i]) < 1e-9));

  const cases = [
    ['简单立方 sc', cub, [8, 6, 12]],
    ['面心立方 fcc（原胞）', fccPrim, [24, 14, 36]],
    ['体心立方 bcc（原胞）', bccPrim, [14, 12, 24]],
    ['六方 hcp', hex, [12, 8, 18]],
  ];
  for (const [name, C, shape] of cases) {
    const bz = firstBZ(C);
    ok(`${name} BZ 顶点/面/棱 = ${shape.join('/')}`,
      bz && bz.vertices.length === shape[0] && bz.faces.length === shape[1] && bz.edges.length === shape[2],
      bz ? `${bz.vertices.length}/${bz.faces.length}/${bz.edges.length}` : 'null');
    ok(`${name} 欧拉公式 V−E+F=2`, bz.vertices.length - bz.edges.length + bz.faces.length === 2);
    ok(`${name} BZ 体积守恒（Wigner–Seitz 覆盖 1 个倒格子原胞）`, bz.valid,
      `V=${bz.volume.toFixed(6)} 理论=${bz.theoretical.toFixed(6)} 误差=${bzSummary(bz).volumeError.toExponential(2)}`);
    // 所有顶点必须落在每个面的半空间 k·G ≤ |G|²/2 内（裁剪正确性的直接检验）
    ok(`${name} 所有顶点都在每个半空间内`, bz.faceNormals.every(G =>
      bz.vertices.every(v => dot(v, G) <= dot(G, G) / 2 + 1e-8 * dot(G, G))));
    ok(`${name} 面数 = 起作用的裁剪平面数`, bz.planes.length === bz.faces.length);
  }
  const t = firstBZ(tri);
  ok('任意三斜晶胞也能生成合法 BZ（体积守恒）', !!t && t.valid, t ? `V=${t.volume.toFixed(4)}` : 'null');
  const b1 = firstBZ(cub, { shell: 1 }), b2 = firstBZ(cub, { shell: 2 });
  eq('shell=1 与 shell=2 得到同一 BZ（顶点数/面数）', [b1.vertices.length, b1.faces.length], [b2.vertices.length, b2.faces.length]);
  eq('退化晶胞 → BZ null', firstBZ([[1, 0, 0], [2, 0, 0], [0, 0, 1]]), null);
  const gp = geometricHighPoints(b2);
  eq('立方 BZ 的不等价面心 = 3 个（±x/±y/±z）', gp.length, 3);
  ok('不等价面心的分数坐标 = 半整数', gp.every(p => p.frac.some(v => Math.abs(Math.abs(v) - 0.5) < 1e-8)));
  near('BZ 外接半径 = √3·π/a（立方）', b2.radius, Math.sqrt(3) * Math.PI / 3, 1e-9);
}

// ---------------------------------------------------------------- Y) k-path（v1.13.0 D）
sec('Y) 能带 k-path 规划 / Setyawan 2010 表 / 导出');
{
  const f3 = v => v.map(x => Math.abs(x) < 1e-9 ? 0 : x);
  const nearV = (name, got, want) => ok(name, got.every((v, i) => Math.abs(v - want[i]) < 1e-8),
    `got [${got.map(x => x.toFixed(4))}] want [${want}]`);
  const a = 4;
  const cub = [[3, 0, 0], [0, 3, 0], [0, 0, 3]];
  const fccConv = [[a, 0, 0], [0, a, 0], [0, 0, a]];
  const bccConv = [[a, 0, 0], [0, a, 0], [0, 0, a]];
  const hex = [[3, 0, 0], [-1.5, 3 * Math.sqrt(3) / 2, 0], [0, 0, 5]];
  const tri = [[3.1, 0, 0], [0.4, 3.4, 0], [0.3, -0.2, 4.2]];

  eq('标准格型恰好 15 种（14 Bravais + 旧键）', Object.keys(KPATH_LATTICES).sort(), ['ap','bcc','cub','fcc','hex','hr','mc','mp','oa','oc','of','oi','orc','tet','ti'].sort());
  const nL = [[4,0,0],[0.4,5,0],[0.3,0.4,6]];
  const nR = niggliReduce(nL);
  ok('Niggli 约化保持体积且幂等', !!nR && Math.abs(cellVolume(nR) - cellVolume(nL)) < 1e-9
    && JSON.stringify(niggliReduce(nR)) === JSON.stringify(nR), nR && JSON.stringify(nR));
  // 行向量晶格：metric 必须是 a·a/b·b/c·c，不能算成列点积（spglib C 用列向量约定，入口需转置）
  const lg = niggliReduce([[1.7734,0,0],[0.2,1.0232,0],[0.1,-0.3,0.3947]]);
  const lens = lg ? [0,1,2].map(i => Math.hypot(...lg[i])) : [];
  const asc = lens.every((v,i) => i === 0 || lens[i-1] <= v + 1e-6);
  ok('Niggli 约化按行向量晶格算度量（约化后边长升序）',
    !!lg && asc && lens[0] < 0.6 && lens[2] > 1.5, JSON.stringify(lens.map(v => +v.toFixed(4))));
  const layerC = [[2.46,0,0],[-1.23,2.1304,0],[0,0,20]];
  const layerAtoms = [{ xyz: [0,0,10] }, { xyz: [0,0,10] }];
  eq('二维检测：单原子层 + 20 Å 真空 → is2D', detectLayer(layerC, layerAtoms).is2D, true);
  eq('二维检测：真空 20 Å 厚度 ≈ 0', detectLayer(layerC, layerAtoms).thickness, 0);
  eq('二维检测：3D 晶胞不误判', detectLayer([[3,0,0],[0,3,0],[0,0,6]],
    [{xyz:[0,0,0]},{xyz:[0,0,3]},{xyz:[0,0,6]}]).is2D, false);
  const d2hex = planKPath2D(layerC);
  eq('2D 六角：HEX2D + Γ-M-K-Γ', [classify2D(layerC).key, d2hex.pathString], ['hex', 'Γ–M–K–Γ']);
  const d2sq = planKPath2D([[3,0,0],[0,3,0],[0,0,20]]);
  eq('2D 正方：SQR 路径', [classify2D([[3,0,0],[0,3,0],[0,0,20]]).key, d2sq.pathString], ['square', 'M–Γ–X–M']);
  const d2rect = planKPath2D([[3,0,0],[0,5,0],[0,0,20]]);
  eq('2D 矩形：RECT 路径', [classify2D([[3,0,0],[0,5,0],[0,0,20]]).key, d2rect.pathString], ['rect', 'Γ–X–S–Y–Γ–S']);
  const d2ob = planKPath2D([[3,0,0],[1.2,4,0],[0,0,20]]);
  eq('2D 斜方：OBL 路径', [classify2D([[3,0,0],[1.2,4,0],[0,0,20]]).key, d2ob.pathString], ['oblique', 'Γ–Y–H–C–H₁–X–Γ']);
  ok('2D BZ 面积守恒', [d2hex, d2sq, d2rect, d2ob].every(p => p && p.bzInfo.valid));
  eq('HPKOT 14 Bravais 全覆盖', Object.keys(BRAVAIS_VARIANTS).sort(), ['aP','cF','cI','cP','hP','hR','mC','mP','oA','oC','oF','oI','oP','tI','tP'].sort());
  eq('HPKOT 29 个扩展变体都有数据', Object.values(BRAVAIS_VARIANTS).flat().length, 29);
  const badVariant = [];
  for (const [br, vs] of Object.entries(BRAVAIS_VARIANTS)) for (const v of vs) {
    const pts = variantPoints(v, [[4,0,0],[0.3,5,0],[0.2,0.4,6]]);
    if (!pts.length || pts.some(p => p.fracPrim.some(x => !Number.isFinite(x)))) badVariant.push(v);
  }
  ok('所有变体坐标求值有限', badVariant.length === 0, JSON.stringify(badVariant));
  const cases = {
    cub: [[4,0,0],[0,4,0],[0,0,4],{system:'cubic',bravaisClass:'cP',number:221}],
    fcc: [[4,0,0],[0,4,0],[0,0,4],{system:'cubic',bravaisClass:'cF',number:225}],
    bcc: [[4,0,0],[0,4,0],[0,0,4],{system:'cubic',bravaisClass:'cI',number:229}],
    tet: [[4,0,0],[0,4,0],[0,0,6],{system:'tetragonal',bravaisClass:'tP',number:123}],
    ti: [[4,0,0],[0,4,0],[0,0,6],{system:'tetragonal',bravaisClass:'tI',number:139}],
    orc: [[4,0,0],[0,5,0],[0,0,6],{system:'orthorhombic',bravaisClass:'oP',number:62}],
    of: [[4,0,0],[0,5,0],[0,0,6],{system:'orthorhombic',bravaisClass:'oF',number:69}],
    oi: [[4,0,0],[0,5,0],[0,0,6],{system:'orthorhombic',bravaisClass:'oI',number:71}],
    oc: [[4,0,0],[0,5,0],[0,0,6],{system:'orthorhombic',bravaisClass:'oC',number:65}],
    oa: [[4,0,0],[0,5,0],[0,0,5.5],{system:'orthorhombic',bravaisClass:'oA',number:67}],
    hex: [[4,0,0],[-2,3.4641016,0],[0,0,6],{system:'hexagonal',bravaisClass:'hP',number:191}],
    hr: [[4,0,0],[-2,3.4641016,0],[0,0,14],{system:'trigonal',bravaisClass:'hR',number:166}],
    mp: [[4,0,0],[0,5,0],[-1,0,6],{system:'monoclinic',bravaisClass:'mP',number:4}],
    mc: [[4,0,0],[0,5,0],[-1,0,6],{system:'monoclinic',bravaisClass:'mC',number:5}],
    ap: [[4,0,0],[0.4,5,0],[0.3,0.4,6],{system:'triclinic',bravaisClass:'aP',number:1}],
  };
  const badPlan = [];
  for (const [k, v] of Object.entries(cases)) {
    const C = v.slice(0, 3), meta = v[3];
    const p = planKPath(C, { meta });
    if (!p || p.mode !== 'standard' || !p.segments.length || p.points.some(q => q.fracPrim.some(x => !Number.isFinite(x)))) badPlan.push(k);
  }
  ok('14 种 Bravais 都能生成标准路径', badPlan.length === 0, JSON.stringify(badPlan));
  const tiC = c => planKPath([[4,0,0],[0,4,0],[0,0,c]], { meta: { system:'tetragonal', bravaisClass:'tI', number:139 } }).variant;
  eq('tI 分支 c≤a→tI1 / c>a→tI2', [tiC(3), tiC(6)], ['tI1','tI2']);
  const oFV = (a,b,c) => planKPath([[a,0,0],[0,b,0],[0,0,c]], { meta: { system:'orthorhombic', bravaisClass:'oF', number:69 } }).variant;
  eq('oF 三个分支', [oFV(3,4,5), oFV(3,4,2), oFV(3,3,4)], ['oF1','oF2','oF3']);
  const oIV = (a,b,c) => planKPath([[a,0,0],[0,b,0],[0,0,c]], { meta: { system:'orthorhombic', bravaisClass:'oI', number:71 } }).variant;
  eq('oI 按最长轴选变体', [oIV(3,4,5), oIV(5,4,3), oIV(3,5,4)], ['oI1','oI2','oI3']);
  const oCV = (a,b) => planKPath([[a,0,0],[0,b,0],[0,0,6]], { meta: { system:'orthorhombic', bravaisClass:'oC', number:65 } }).variant;
  eq('oC 分支 a≤b→oC1 / a>b→oC2', [oCV(4,5), oCV(5,4)], ['oC1','oC2']);
  const oAV = (b,c) => planKPath([[4,0,0],[0,b,0],[0,0,c]], { meta: { system:'orthorhombic', bravaisClass:'oA', number:67 } }).variant;
  eq('oA 分支 b≤c→oA1 / b>c→oA2', [oAV(4,5), oAV(5,4)], ['oA1','oA2']);
  const hRV = (a,c) => planKPath([[a,0,0],[-a/2,a*Math.sqrt(3)/2,0],[0,0,c]], { meta: { system:'trigonal', bravaisClass:'hR', number:166 } }).variant;
  eq('hR 分支 √3a≤√2c→hR1 / 否则 hR2', [hRV(4,10), hRV(4,3)], ['hR1','hR2']);
  const apC = [[7.3147481945,0,0],[0.7419908418,4.0068274463,0],[-1.5410580167,1.1240575045,6.0915762887]];
  const apP = planKPath(apC, { meta: { system:'triclinic', bravaisClass:'aP', number:1 } });
  eq('aP3 全锐分支可复现', [apP.lattice, apP.variant], ['ap','aP3']);
  ok('aP 约化前后体积不变', Math.abs(cellVolume(apP.primitive.C) - cellVolume(apC)) < 1e-6,
    String(cellVolume(apP.primitive.C) / cellVolume(apC)));
  eq('GUI 选项 = auto + 15 标准键 + geometric', Object.keys(LATTICE_OPTIONS).length, 17);
  eq('解析 Setyawan 紧凑路径串', parseKPath('GXMGRX,MR'), [['G', 'X', 'M', 'G', 'R', 'X'], ['M', 'R']]);
  eq('标签 Gamma→Γ、G 保持 G、数字后缀→下标', [pointLabel('Gamma'), pointLabel('G'), pointLabel('X'), pointLabel('Z_1')], ['Γ', 'G', 'X', 'Z₁']);

  eq('H-M 符号首字母给格心 F', centeringFromMeta({ hm: 'F m -3 m' }), 'F');
  eq('H-M 符号首字母给格心 P', centeringFromMeta({ hm: 'P 6/mmm' }), 'P');
  eq('MS Centering 字符串给格心 I', centeringFromMeta({ centering: '3D Body-Centered' }), 'I');
  eq('无元数据 → null', centeringFromMeta(null), null);
  eq('moyo bravaisClass cF → 格心 F', centeringFromMeta({ bravaisClass: 'cF' }), 'F');
  eq('moyo bravaisClass tI → 格心 I', centeringFromMeta({ bravaisClass: 'tI' }), 'I');

  eq('自动判定：立方 + F → fcc', detectLattice(fccConv, { hm: 'Fm-3m' }).key, 'fcc');
  eq('自动判定：立方 + I → bcc', detectLattice(bccConv, { hm: 'Im-3m' }).key, 'bcc');
  eq('自动判定：立方 + P → cub', detectLattice(cub, { hm: 'Pm-3m' }).key, 'cub');
  eq('自动判定：未声明格心按 P（并给提示）', detectLattice(cub, null).key, 'cub');
  eq('自动判定：六方 → hex', detectLattice(hex, { hm: 'P 6/mmm' }).key, 'hex');
  eq('自动判定：体心四方 → ti', detectLattice([[3, 0, 0], [0, 3, 0], [0, 0, 5]], { hm: 'I 4/mmm' }).key, 'ti');
  eq('自动判定：三斜 → ap', detectLattice(tri, null).key, 'ap');
  const monoStd = [[7.3378, 0, 0], [0, 11.7477, 0], [-3.6531, 0, 3.6689]];
  eq('自动判定：底心单斜 → mc', detectLattice(monoStd, { system: 'monoclinic', bravaisClass: 'mC' }).key, 'mc');
  const mcPlan = planKPath(monoStd, { meta: { system: 'monoclinic', bravaisClass: 'mC' } });
  ok('mC 使用 HPKOT 路径与原胞变换', !!mcPlan && mcPlan.mode === 'standard'
    && mcPlan.pathString.includes('I₂') && mcPlan.primitive.converted,
    mcPlan && mcPlan.pathString);
  // moyo 判定/文件声明优先于晶胞度量：轻微畸变的立方 F 胞仍用 fcc 标准路径
  const fccSlight = [[4.1, 0, 0], [0, 4, 0], [0, 0, 4]];
  eq('轻微畸变 + 判定晶系 cubic/Bravais cF → 仍选 fcc',
    detectLattice(fccSlight, { hm: 'Fm-3m', system: 'cubic', bravaisClass: 'cF' }).key, 'fcc');

  const pf = primitiveCell(fccConv, 'fcc'), pb = primitiveCell(bccConv, 'bcc');
  ok('F 心常规胞 → 原胞体积 = 1/4', Math.abs(cellVolume(pf.C) - cellVolume(fccConv) / 4) < 1e-9);
  ok('I 心常规胞 → 原胞体积 = 1/2', Math.abs(cellVolume(pb.C) - cellVolume(bccConv) / 2) < 1e-9);
  eq('常规胞转换标记', [pf.converted, pb.converted], [true, true]);
  const fccPrim = [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]];
  eq('已经是原胞（α≈60°）时不再转换', primitiveCell(fccPrim, 'fcc').converted, false);
  eq('P 格不转换', primitiveCell(cub, 'cub').converted, false);
  const hRconv = [[4,0,0],[-2,3.4641016,0],[0,0,14]];
  const phr = primitiveCell(hRconv, 'hr');
  ok('hR 六方常规胞 → 原胞体积 = 1/3', phr.converted && Math.abs(cellVolume(phr.C) - cellVolume(hRconv)/3) < 1e-6,
    String(cellVolume(phr.C)/cellVolume(hRconv)));

  const Psc = planKPath(cub, { name: 'sc', meta: { hm: 'Pm-3m' } });
  eq('sc：标准模式 / cP', [Psc.mode, Psc.lattice], ['standard', 'cub']);
  eq('sc：11 条 HPKOT 线段', Psc.segments.length, 11);
  eq('sc：路径字符串', Psc.pathString, 'Γ–X–M–Γ–R–X–R–M');
  eq('sc：每个高分点的 cell 分数坐标 = 原胞（P 格）', Psc.points.every(p => p.fracPrim.every((v, i) => Math.abs(v - p.fracCell[i]) < 1e-8)), true);

  const Pf = planKPath(fccConv, { name: 'fcc', meta: { hm: 'Fm-3m' }, nPoints: 20 });
  eq('fcc：标准模式 / 11 条线段', [Pf.lattice, Pf.segments.length], ['fcc', 11]);
  const F = key => Pf.points.find(p => p.key === key).fracCell.map(x => Math.abs(x) < 1e-9 ? 0 : x);
  nearV('fcc X → 常规胞 (0,1,0)', F('X'), [0, 1, 0]);
  nearV('fcc W → 常规胞 (1/2,1,0)', F('W'), [.5, 1, 0]);
  nearV('fcc K → 常规胞 (3/4,3/4,0)', F('K'), [.75, .75, 0]);
  nearV('fcc U → 常规胞 (1/4,1,1/4)', F('U'), [.25, 1, .25]);
  nearV('fcc L → 常规胞 (1/2,1/2,1/2)', F('L'), [.5, .5, .5]);
  ok('fcc：提示已把分数坐标反算回当前晶胞', Pf.warnings.some(w => w.includes('反算回当前')));

  const Pb = planKPath(bccConv, { name: 'bcc', meta: { hm: 'Im-3m' } });
  eq('bcc：路径分段', Pb.pathString, 'Γ–H–N–Γ–P–H–P–N');
  nearV('bcc N → 常规胞 (1/2,1/2,0)', Pb.points.find(p => p.key === 'N').fracCell.map(x => Math.abs(x) < 1e-9 ? 0 : x), [.5, .5, 0]);

  const Ph = planKPath(hex, { name: 'hex', meta: { hm: 'P 6/mmm' } });
  eq('hex：17 条线段', Ph.segments.length, 17);
  nearV('hex K = (1/3,1/3,0)', Ph.points.find(p => p.key === 'K').fracPrim, [1 / 3, 1 / 3, 0]);
  eq('hex：无格心提示（文件已给 P）', Ph.warnings.filter(w => w.includes('未提供空间群')).length, 0);

  const Pt = planKPath(tri, { name: 'tri' });
  eq('三斜 → HPKOT aP2/aP3 标准路径', [Pt.mode, Pt.lattice, /^aP[23]$/.test(Pt.variant)], ['standard', 'ap', true]);
  const Pg = planKPath(tri, { name: 'tri', lattice: 'geometric' });
  eq('显式几何推荐', Pg.mode, 'geometric');
  ok('几何推荐：线段数 = 不等价面心数', Pg.segments.length === geometricHighPoints(Pg.bz).length);
  ok('几何推荐：明确提示不是 HPKOT 标准约定', Pg.warnings.some(w => w.includes('不是 HPKOT/SeeK-path 标准约定')));
  ok('几何推荐：提示 SeeK-path', Pg.warnings.some(w => w.includes('SeeK-path')));
  ok('无格心元数据：给出「按 P 处理」提醒', planKPath(cub, { name: 'sc' }).warnings.some(w => w.includes('按 P')));
  eq('手动指定 geometric 覆盖自动判定', planKPath(cub, { lattice: 'geometric' }).mode, 'geometric');
  ok('手动指定与自动判定冲突时给出警告',
    planKPath(cub, { lattice: 'fcc', meta: { hm: 'Pm-3m' } }).warnings.some(w => w.includes('按') && w.includes('生成')));

  const vasp = kpathVASP(Pf, 20);
  ok('VASP KPOINTS 含 Line-mode / reciprocal', vasp.includes('Line-mode') && vasp.includes('reciprocal'));
  eq('VASP KPOINTS 非空行数 = 4 + 2×线段数', vasp.split('\n').filter(Boolean).length, 4 + 2 * Pf.segments.length);
  ok('VASP 首段起点用当前晶胞分数坐标', vasp.split('\n')[4].startsWith('0.00000000'));
  ok('VASP 段间用空行断开（逗号 = 断点）', vasp.includes('! U–X') === false && vasp.includes('\n\n'));
  ok('k 点清单含两套分数坐标说明', kpathText(Pf).includes('frac_prim') && kpathText(Pf).includes('frac_cell'));
  ok('k 点清单写出路径', kpathText(Pf).includes(Pf.pathString));
  const js = JSON.parse(kpathJSON(Pf));
  eq('JSON 含 BZ 顶点数 / 点数 / 线段数', [js.bz.vertices.length, js.points.length, js.segments.length],
    [Pf.bz.vertices.length, Pf.points.length, Pf.segments.length]);
  eq('JSON 里同时有两套倒格矢', [js.reciprocal.length, js.reciprocalCurrentCell.length], [3, 3]);
}

// ---------------------------------------------------------------- Z) CIF 空间群符号（k-path 自动判定要用）
sec('Z) CIF 空间群符号（只读格心字母）');
{
  const cif = `data_fcc
_space_group_name_H-M_alt 'F m -3 m'
_space_group_IT_number 225
_cell_length_a 4.0
_cell_length_b 4.0
_cell_length_c 4.0
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_type_symbol
C1 0.0 0.0 0.0 C
`;
  const r = readCIF(cif, 'fcc.cif');
  eq('CIF 保留 H-M 符号', r.spaceGroup && r.spaceGroup.hm, 'F m -3 m');
  eq('CIF 保留 IT 编号', r.spaceGroup && r.spaceGroup.itNumber, '225');
  eq('CIF 由 IT 225 推出声明晶系 = 立方', r.declaredSystem, 'cubic');
  eq('该符号的格心 = F', centeringFromMeta(r.spaceGroup), 'F');
  eq('据此自动判定为 fcc', detectLattice(cellVectors(r), r.spaceGroup).key, 'fcc');
}

// ---------------------------------------------------------------- AA) 周期性折叠（v1.14.0）
sec('AA) 周期性折叠：三模式 / 分子分组 / 无损恢复');
{
  const C = [[10, 0, 0], [0, 10, 0], [0, 0, 10]];
  const A = [
    { Z: 6, xyz: [1, 1, 1] }, { Z: 8, xyz: [2, 1, 1] },   // 同一分子（键 0-1）
    { Z: 6, xyz: [11, 1, 1] },                              // +1 个晶胞的副本
    { Z: 6, xyz: [21, 1, 1] },                              // +2 个晶胞的副本
  ];
  const bonds = [{ i: 0, j: 1 }];
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

  eq('GUI 三模式枚举', Object.values(WRAP_MODES), ['off', 'atom', 'molecule']);
  eq('connectedGroups：键连通 + 孤立原子', connectedGroups(5, [{ i: 0, j: 1 }, { i: 2, j: 3 }]),
    [[0, 1], [2, 3], [4]]);

  const off = wrapAtoms(A, C, [0, 0, 0], 'off', { bonds });
  ok('off：直接返回原数组引用（零复制）', off.atoms === A && off.stats.wrapped === false);
  eq('off：坐标逐位不变', off.atoms.map(a => a.xyz), A.map(a => a.xyz));
  ok('off 摘要说明未折叠', wrapSummary(off.stats).includes('未折叠'));

  const atom = wrapAtoms(A, C, [0, 0, 0], 'atom', { bonds });
  ok('逐原子折叠：所有 x 落进 [0,10)', atom.atoms.every(a => a.xyz[0] >= 0 && a.xyz[0] < 10),
    JSON.stringify(atom.atoms.map(a => a.xyz[0])));
  ok('逐原子折叠：副本与本体重合',
    atom.atoms[2].xyz.every((v, k) => Math.abs(v - atom.atoms[0].xyz[k]) < 1e-9),
    JSON.stringify(atom.atoms[2].xyz));
  eq('逐原子折叠：移动 2 个原子', atom.stats.movedAtoms, 2);
  ok('折叠不修改原始 atoms（可无损恢复）', A[2].xyz[0] === 11 && A[3].xyz[0] === 21);

  const mol = wrapAtoms(A, C, [0, 0, 0], 'molecule', { bonds });
  eq('按分子折叠：3 个分子组', mol.stats.groups, 3);
  near('按分子折叠：分子内键长不变（整组平移）',
    dist(mol.atoms[0].xyz, mol.atoms[1].xyz), dist(A[0].xyz, A[1].xyz), 1e-9);
  ok('按分子折叠：副本按质心整组搬回',
    mol.atoms[2].xyz.every((v, k) => Math.abs(v - A[0].xyz[k]) < 1e-9),
    JSON.stringify(mol.atoms[2].xyz));
  ok('按分子折叠摘要含分子数', wrapSummary(mol.stats).includes('3 个分子'));

  // 「边缘直接键连的分子」：文件已按周期取模，一端 0.99 一端 0.01（键两端分数差 ≈ 0.98）
  const cross = [
    { Z: 6, xyz: [9.9, 5, 5] }, { Z: 6, xyz: [0.1, 5, 5] },  // 跨边界成键
    { Z: 6, xyz: [15, 5, 5] },                                  // 普通副本，应折叠
  ];
  const cx = wrapAtoms(cross, C, [0, 0, 0], 'molecule', { bonds: [{ i: 0, j: 1 }] });
  eq('跨边界成键分子保持原样（不折叠）', [cx.atoms[0].xyz, cx.atoms[1].xyz],
    [cross[0].xyz, cross[1].xyz]);
  eq('跨边界统计', [cx.stats.keptGroups, cx.stats.keptAtoms, cx.stats.crossBonds], [1, 2, 1]);
  eq('同文件里的普通副本仍被折叠', cx.atoms[2].xyz, [5, 5, 5]);

  // 三斜晶胞：分数坐标必须解 M⁻¹，不能用 |C_i| 去除
  const triC = [[10, 0, 0], [3, 9, 0], [1, 2, 11]];
  const M = [[10, 3, 1], [0, 9, 2], [0, 0, 11]];
  const f = [2.3, -1.2, 0.4];
  const p = [0, 1, 2].map(k => M[k][0] * f[0] + M[k][1] * f[1] + M[k][2] * f[2]);
  const tri = wrapAtoms([{ Z: 6, xyz: p }], triC, [0, 0, 0], 'atom');
  const back = [0, 1, 2].map(k => tri.atoms[0].xyz[k]);
  // 折回后的分数应等于 f − floor(f) = (0.3, 0.8, 0.4)
  const expect = [0, 1, 2].map(k => M[k][0] * 0.3 + M[k][1] * 0.8 + M[k][2] * 0.4);
  ok('三斜晶胞折叠正确（矩阵求逆，非按边长除）',
    back.every((v, k) => Math.abs(v - expect[k]) < 1e-8), JSON.stringify(back));
  eq('退化晶胞 → null', wrapAtoms(A, [[1, 0, 0], [2, 0, 0], [0, 0, 1]], [0, 0, 0], 'atom'), null);
}

// ---------------------------------------------------------------- BC) 跨周期键截断（v1.14.0 修正）
sec('BC) 逐原子折叠后跨周期键在边缘截断（不再穿盒相连）');
{
  const C = [[34.34, 0, 0], [0, 34.34, 0], [0, 0, 105.51]];
  const inBox = (p) => p.every(v => v >= -1e-6 && v <= 105.51 + 1e-6);
  // 跨 x 边界：原子 A 在 0.99·Lx，B 在 0.01·Lx（折叠后被取模到盒两端）
  const A = [0.99 * 34.34, 17.17, 52.755];
  const B = [0.01 * 34.34, 17.17, 52.755];
  const s = bondCrossStubs(A, B, C);
  ok('跨周期键 → 返回两截截断端点', !!s, s ? 'ok' : 'null');
  if (s) {
    ok('两截都在单元盒内', inBox(s[0][0]) && inBox(s[0][1]) && inBox(s[1][0]) && inBox(s[1][1]));
    ok('A 端截到 +x 盒壁', Math.abs(s[0][1][0] - 34.34) < 1e-3);
    ok('B 端截到 -x 盒壁', Math.abs(s[1][1][0]) < 1e-3);
    // 截断后两截之间的最大距离应远小于「穿盒长棍」(≈34 Å)；每截 ≤ 盒边长
    const len = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    ok('A 截 ≤ 盒边长', len(s[0][0], s[0][1]) <= 34.34 + 1e-6);
    ok('B 截 ≤ 盒边长', len(s[1][0], s[1][1]) <= 34.34 + 1e-6);
  }
  // 真实短键（不在盒两端）应返回 null，照常画整根
  eq('真实短键不截断', bondCrossStubs([5, 5, 5], [6.5, 5, 5], C), null);
  // 三斜晶胞里的跨边界键也能正确截断（用矩阵求逆换算）
  const triC = [[5, 0.3, 0], [0, 6, 0], [0.2, 0, 7]];
  const toCart = (f) => [
    f[0] * triC[0][0] + f[1] * triC[1][0] + f[2] * triC[2][0],
    f[0] * triC[0][1] + f[1] * triC[1][1] + f[2] * triC[2][1],
    f[0] * triC[0][2] + f[1] * triC[1][2] + f[2] * triC[2][2],
  ];
  const tA = toCart([0.99, 0.5, 0.5]);
  const tB = toCart([0.01, 0.5, 0.5]);
  const ts = bondCrossStubs(tA, tB, triC);
  ok('三斜晶胞跨边界键也截断', !!ts, ts ? 'ok' : 'null');
  // clipToUnitBox 基本正确性
  const c1 = clipToUnitBox([0.1, 0.2, 0.3], [0.9, 0.2, 0.3]);
  ok('clipToUnitBox 无裁剪', c1 && c1[0][0] === 0.1 && c1[1][0] === 0.9);
  const c2 = clipToUnitBox([0.2, 0.2, 0.2], [1.8, 0.2, 0.2]);
  ok('clipToUnitBox 夹在 1.0', c2 && Math.abs(c2[1][0] - 1.0) < 1e-9, JSON.stringify(c2));
  // 盒壁原子的分数坐标常带 -1e-17 量级噪声（晶胞向量有 1e-16 非对角项时）：
  // 若当成已出盒，裁剪会返回 null，渲染层就会画未平移的穿盒长键（oC2_COD1000280）。
  const noiseC = [[13.215, 0, 0], [3.639e-16, 5.943, 0], [3.636e-16, 3.636e-16, 5.938]];
  const ns = bondCrossStubs([11.09, 2.971, 0], [0, 2.229, 2.225], noiseC);
  ok('盒壁浮点噪声不使跨胞截断整体失败', !!ns, ns ? 'ok' : 'null');
  if (ns) {
    const len = (p, q) => Math.hypot(p[0]-q[0], p[1]-q[1], p[2]-q[2]);
    ok('噪声情况下至少一侧截断长度 > 0', len(ns[0][0], ns[0][1]) > 0.1 || len(ns[1][0], ns[1][1]) > 0.1,
      `A=${len(ns[0][0], ns[0][1]).toFixed(3)} B=${len(ns[1][0], ns[1][1]).toFixed(3)}`);
  }
}

// ---------------------------------------------------------------- BB) 成键检测空间哈希（v1.14.0）
sec('BB) detectBonds 空间哈希：结果与暴力 O(N²) 完全一致');
{
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const mk = (n, spread, shifted) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push({
      Z: [6, 8, 1][i % 3],
      xyz: [rnd() * spread + (shifted ? -spread : 0), rnd() * spread, rnd() * spread],
    });
    return out;
  };
  const brute = (atoms, scale = 1.15, min = 0.35) => {
    const out = [];
    for (let i = 0; i < atoms.length; i++) for (let j = i + 1; j < atoms.length; j++) {
      const a = atoms[i].xyz, b = atoms[j].xyz;
      const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let cut = scale * (rcovOfZ(atoms[i].Z) + rcovOfZ(atoms[j].Z));
      if (atoms[i].Z === 1 && atoms[j].Z === 1) cut = Math.max(cut, 0.85);
      if (d > min && d < cut && shouldBond(atoms[i].Z, atoms[j].Z, d, { scale, min })) out.push([i, j]);
    }
    return out;
  };
  for (const [name, atoms] of [
    ['400 原子 / 20 Å 盒（触发网格）', mk(400, 20, false)],
    ['300 原子 / 含负坐标', mk(300, 20, true)],
  ]) {
    const fast = detectBonds(atoms, { scale: 1.15, min: 0.35 });
    const ref = brute(atoms);
    ok(`${name}：空间哈希 == 暴力法（${ref.length} 根键）`, JSON.stringify(fast) === JSON.stringify(ref),
      `fast=${fast.length} brute=${ref.length}`);
  }
  eq('小体系（<64 原子）走原路径，结果不变',
    detectBonds([{ Z: 6, xyz: [0, 0, 0] }, { Z: 8, xyz: [1.2, 0, 0] }], { scale: 1.15, min: 0.35 }), [[0, 1]]);
}

// ---------------------------------------------------------------- CC) MS 大文档快速扫描（v1.14.0）
sec('CC) MS 大文档快速扫描 / .xtd 嗅探');
{
  const pad = '<Property Name="ForcefieldType" Type="Enumerated"/>'.repeat(6500);  // ≈ 330 KB
  const atomXml = [
    '<Atom3d ID="10" Components="C" XYZ="0.1,0.2,0.3"/>',
    '<Atom3d ID="11" Components="O" XYZ="0.2,0.2,0.3"/>',
    '<Atom3d ID="12" Components="H" XYZ="0.3,0.2,0.3"/>',
    '<Atom3d ID="13" ImageOf="10" Visible="0"/>',           // 镜像原子引用：无 XYZ，应跳过
  ].join('');
  const bondXml = '<Bond ID="20" Connects="10,11"/><Bond ID="21" Connects="11,12"/>';
  const body = (p) => `<?xml version="1.0" encoding="latin1"?><XSD Version="24.1"><AtomisticTreeRoot ID="1">`
    + `<SymmetrySystem ID="2" PeriodicDisplayType="Original"><MappingSet><MappingFamily><IdentityMapping>`
    + `<SpaceGroup AVector="10,0,0" BVector="0,12,0" CVector="0,0,14" LongName="P 1" System="Triclinic" ITNumber="1"/>`
    + atomXml + bondXml
    + `</IdentityMapping></MappingFamily></MappingSet></SymmetrySystem>${p}`
    + `<Trajectory Frame="0" Type="trj"/></AtomisticTreeRoot></XSD>`;
  const big = body(pad), small = body('');
  ok('合成文档超过快速扫描阈值 256 KB', big.length > 256 * 1024, `${big.length} bytes`);
  ok('sniffXTD 接受 MS 24.1 的 <XSD> 根', sniffXTD(big).ok === true);
  ok('sniffXTD 拒绝无关文本', sniffXTD('hello world').ok === false);
  const c = readXTD(big, 'big.xtd'), c2 = readXTD(small, 'small.xtd');
  eq('快速扫描：原子数（跳过镜像引用）', c.atoms.length, 3);
  eq('快速扫描：显式键数', c.bonds.length, 2);
  eq('快速扫描：显式键下标', c.bonds.map(b => [b.i, b.j]), [[0, 1], [1, 2]]);
  ok('快速扫描：周期晶胞与分数坐标换算',
    c.hasCell && Math.abs(c.atoms[0].xyz[0] - 1) < 1e-9 && Math.abs(c.atoms[0].xyz[1] - 2.4) < 1e-9,
    JSON.stringify(c.atoms[0].xyz));
  eq('快速扫描与完整树解析坐标一致', c.atoms.map(a => a.xyz), c2.atoms.map(a => a.xyz));
  eq('快速扫描与完整树解析键一致', c.bonds, c2.bonds);
  ok('镜像引用节点只汇总成 1 条提示', c.warnings.filter(w => w.includes('镜像原子引用')).length === 1,
    JSON.stringify(c.warnings));
  ok('快速路径不误报「原子节点不在标准容器内」',
    !c.warnings.some(w => w.includes('全文档扫描')));
  ok('xtd 提示 .trj 不解析', c.warnings.some(w => w.includes('.trj')));
  ok('大文档解析后的伪树仍可被 findAll 遍历', parseXML(big).children.length >= 1);
}

// ---------------------------------------------------------------- BD) 晶胞参数数值截断（v1.14.0 UI 改进）
sec('BD) 晶胞参数数值显示截断（formatCellNum）');
{
  eq('浮点噪声 34.343999999999994 → 34.344', formatCellNum(34.343999999999994), '34.344');
  eq('整数不带多余尾零 12 → 12', formatCellNum(12), '12');
  eq('1/3 保留 4 位 → 0.3333', formatCellNum(1 / 3), '0.3333');
  eq('−0 归零', formatCellNum(-0), '0');
  eq('NaN / 非数值 → 0（不显示 NaN）', formatCellNum(NaN), '0');
  eq('极小值归零', formatCellNum(1e-9), '0');
  eq('105.5060000001 → 105.506', formatCellNum(105.5060000001), '105.506');
  eq('自定义精度 2 位', formatCellNum(1 / 3, 2), '0.33');
  ok('字符串数字也能规范化', formatCellNum('3.14159265') === '3.1416');
}

// ---------------------------------------------------------------- BE) 键级来源：PDB (b) / 距离推断 / 局部平面并列方向
sec('BE) 键级来源开关：重复 CONECT(b) · 距离判级 · 双键并列方向');
{
  // ---- (a) 标准 PDB：双向冗余不能当多键 ----
  const atom2 = [
    'ATOM      1  C   ALA A   1       0.000   0.000   0.000  1.00  0.00           C',
    'ATOM      2  O   ALA A   1       1.200   0.000   0.000  1.00  0.00           O',
  ];
  const std = readPDB([...atom2, 'CONECT    1    2', 'CONECT    2    1', 'END'].join('\n'), 'std.pdb');
  eq('(a) 标准双向冗余 → 1 条单键', std.bonds.map(b => b.order), [1]);
  eq('(a) 键级来源标记 = connectivity', std.bondOrderSource, 'connectivity');
  ok('(a) 明确提示 PDB 不含键级', (std.warnings || []).some(w => w.includes('不含键级')));

  // ---- (b) 非标准约定：同一行重复 target / 整行重复 ----
  const rep = readPDB([...atom2, 'CONECT    1    2    2', 'CONECT    2    1    1', 'END'].join('\n'), 'rep.pdb');
  eq('(b) 同一行重复 target → 双键', rep.bonds.map(b => b.order), [2]);
  eq('(b) 键级来源标记 = conect-multi', rep.bondOrderSource, 'conect-multi');
  ok('(b) 提示这是非标准约定', (rep.warnings || []).some(w => w.includes('非标准约定')));
  const dup = readPDB([...atom2, 'CONECT    1    2', 'CONECT    1    2', 'CONECT    2    1', 'END'].join('\n'), 'dup.pdb');
  eq('(b) 整行重复 → 双键', dup.bonds.map(b => b.order), [2]);
  const tri = readPDB([...atom2, 'CONECT    1    2    2    2', 'CONECT    2    1    1    1', 'END'].join('\n'), 'tri.pdb');
  eq('(b) 重复 3 次 → 三键', tri.bonds.map(b => b.order), [3]);
  eq('(b) 重复 4 次 → 夹到 3', readPDB([...atom2, 'CONECT    1    2    2    2    2', 'END'].join('\n'), 'q.pdb').bonds.map(b => b.order), [3]);

  // ---- 距离分档（GaussView 系数 + 项目半径 C=0.76）----
  eq('只有 C/N/O/Si/P/S 参与多重键判级', [...MULTI_BOND_Z].sort((a, b) => a - b), [6, 7, 8, 14, 15, 16]);
  eq('C–C 1.20 Å → 三键', orderFromDistance(6, 6, 1.20).order, 3);
  eq('C–C 1.34 Å → 双键', orderFromDistance(6, 6, 1.34).order, 2);
  eq('C–C 1.39 Å → 共振键(aromatic)', orderFromDistance(6, 6, 1.39), { order: 1, type: 'aromatic' });
  eq('C–C 1.54 Å → 单键', orderFromDistance(6, 6, 1.54), { order: 1, type: 'solid' });
  eq('含 H 的键一律单键', orderFromDistance(6, 1, 0.9), { order: 1, type: 'solid' });
  eq('Na–O 配位一律单键', orderFromDistance(11, 8, 2.0), { order: 1, type: 'solid' });
  eq('GaussView 单键系数（pdb 放宽）> 常规', GV_SCALE.singlePdb > GV_SCALE.single, true);

  // ---- 完整感知（含单键）：甲烷 4 根 C–H，全部单键且不会超价 ----
  const ch4 = [
    { Z: 6, xyz: [0, 0, 0] }, { Z: 1, xyz: [1.09, 0, 0] }, { Z: 1, xyz: [-1.09, 0, 0] },
    { Z: 1, xyz: [0, 1.09, 0] }, { Z: 1, xyz: [0, -1.09, 0] },
  ];
  const pm = perceiveBondOrders(ch4, { singleScale: GV_SCALE.single });
  eq('甲烷感知到 4 根 C–H 单键', pm.bonds.length, 4);
  ok('甲烷没有键被误判成多重键', pm.stats.multi === 0, JSON.stringify(pm.stats));
  eq('碳的价态上限 = 4', TYPICAL_VALENCE[6], 4);
  // 乙炔 HC≡CH：C–C 1.20 Å 应判三键
  const c2h2 = [
    { Z: 1, xyz: [-2.26, 0, 0] }, { Z: 6, xyz: [-1.06, 0, 0] },
    { Z: 6, xyz: [0.14, 0, 0] }, { Z: 1, xyz: [1.34, 0, 0] },
  ];
  const pc = perceiveBondOrders(c2h2, { singleScale: GV_SCALE.single });
  eq('乙炔 C≡C 判为三键', pc.bonds.find(b => b.i === 1 && b.j === 2).order, 3);
  // Kekulé 化：共振档的键在价态允许时升级为双键，其余降为单键（GaussView 的芳环检查）
  {
    // 苯环 6 根等长 C–C（1.3948 Å 落在共振档）+ 6 根 C–H
    const benz = [];
    for (let k = 0; k < 6; k++) {
      const t = k * Math.PI / 3;
      benz.push({ Z: 6, xyz: [1.3948 * Math.cos(t), 1.3948 * Math.sin(t), 0] });
    }
    for (let k = 0; k < 6; k++) {
      const t = k * Math.PI / 3;
      benz.push({ Z: 1, xyz: [2.48 * Math.cos(t), 2.48 * Math.sin(t), 0] });
    }
    const noK = perceiveBondOrders(benz, { singleScale: GV_SCALE.single, kekulize: false });
    const rings = perceiveBondOrders(benz, { singleScale: GV_SCALE.single, kekulize: true });
    eq('不 Kekulé 化 → 6 根共振键、0 根双键', [noK.stats.aromatic, noK.stats.multi], [6, 0]);
    eq('识别出芳香环 → 6 根键保留 aromatic、不 Kekulé',
      [rings.stats.aromaticRings, rings.stats.ringCount, rings.stats.kekule], [6, 1, 0]);
    // 「芳香键显示」关闭时走 kekulizeAromatic（GUI 开关的同一入口）
    const kk = perceiveBondOrders(benz, { singleScale: GV_SCALE.single });
    const nK = kekulizeAromatic(benz, kk.bonds);
    eq('芳香键关闭 → Kekulé 成 3 根双键（苯环交替）',
      [nK, kk.bonds.filter(b => b.order > 1).length, kk.bonds.filter(b => b.type === 'aromatic').length],
      [3, 3, 0]);
    ok('Kekulé 化遵守价态：每个碳的键级和 ≤ 4', (() => {
      const v = new Float64Array(benz.length);
      for (const b of kk.bonds) { v[b.i] += b.order; v[b.j] += b.order; }
      return v.slice(0, 6).every(x => x <= 4);
    })());
    // 5 元芳香环（吡咯式）也应被识别。正五边形：边长 L = 2R·sin(36°) → R = L / (2 sin36°)
    const five = [];
    const R5 = 1.39 / (2 * Math.sin(Math.PI / 5));
    for (let k = 0; k < 5; k++) {
      const t = k * 2 * Math.PI / 5;
      five.push({ Z: 6, xyz: [R5 * Math.cos(t), R5 * Math.sin(t), 0] });
    }
    const r5 = perceiveBondOrders(five, { singleScale: GV_SCALE.single });
    eq('5 元全共振环也识别为芳香环', r5.stats.aromaticRings, 5);
  }

  // ---- 三档模式 ----
  const fakeBonds = [{ i: 0, j: 1, order: 2, type: 'solid' }, { i: 1, j: 2, order: 1, type: 'aromatic' }];
  const off = applyBondOrderMode(ch4, fakeBonds, 'off', {});
  eq('off：全部单键实线', off.bonds.map(b => [b.order, b.type]), [[1, 'solid'], [1, 'solid']]);
  const file = applyBondOrderMode(ch4, fakeBonds, 'file', { source: 'explicit' });
  eq('file + 文件有键级 → 原样保留', file.bonds.map(b => b.order), [2, 1]);
  eq('file + 文件有键级 → 来源标为「文件记录」', file.stats.from, '文件记录');
  // 有连接无键级（标准 PDB / MS xsd·xtd）→ **沿用文件连接**，只按距离判键级
  const fileConn = applyBondOrderMode(ch4, [{ i: 0, j: 1, order: 1, type: 'solid' }], 'file', { source: 'connectivity' });
  ok('file + 文件有连接无键级 → 沿用文件连接（不重推连接）',
    fileConn.stats.from === '原子距离（沿用文件连接）' && fileConn.bonds.length === 1,
    JSON.stringify(fileConn.stats));
  // 完全没有键信息（xyz / cube）→ **不再推断**（2026-11-13 用户要求：这一档只信文件）
  const fileNone = applyBondOrderMode(ch4, [{ i: 0, j: 1, order: 1, type: 'solid' }], 'file', { source: 'none' });
  ok('file + 文件无任何键信息 → 全单键、不做推断',
    fileNone.stats.from === '文件无键信息（全单键）' && fileNone.bonds.length === 1
    && fileNone.bonds.every(b => b.order === 1 && b.type === 'solid'), JSON.stringify(fileNone.stats));
  const dist = applyBondOrderMode(ch4, fakeBonds, 'distance', { source: 'explicit' });
  eq('distance：忽略文件键级、重判为 4 根单键', dist.bonds.length, 4);
  ok('共振键计入 multi 统计',
    applyBondOrderMode(ch4, fakeBonds, 'file', { source: 'explicit' }).stats.resonant === 1);

  // ---- 局部平面并列方向：苯环躺在 xy 平面 → 偏移方向 z 分量应为 0 ----
  const ring = [
    { Z: 6, xyz: [1.40, 0, 0] }, { Z: 6, xyz: [0.70, 1.212, 0] }, { Z: 6, xyz: [-0.70, 1.212, 0] },
    { Z: 6, xyz: [-1.40, 0, 0] }, { Z: 6, xyz: [-0.70, -1.212, 0] }, { Z: 6, xyz: [0.70, -1.212, 0] },
    { Z: 1, xyz: [2.48, 0, 0] }, { Z: 1, xyz: [1.24, 2.147, 0] }, { Z: 1, xyz: [-1.24, 2.147, 0] },
    { Z: 1, xyz: [-2.48, 0, 0] }, { Z: 1, xyz: [-1.24, -2.147, 0] }, { Z: 1, xyz: [1.24, -2.147, 0] },
  ];
  const rb = [];
  for (let k = 0; k < 6; k++) rb.push({ i: k, j: (k + 1) % 6, order: k % 2 === 0 ? 2 : 1, type: 'solid' });
  for (let k = 0; k < 6; k++) rb.push({ i: k, j: k + 6, order: 1, type: 'solid' });
  const perps = buildBondPerps(ring, rb);
  ok('为多重键预算了局部平面方向', perps.size === 3, `size=${perps.size}`);
  ok('苯环双键的并列方向落在环平面内（|p.z|=0）',
    [...perps.values()].every(p => Math.abs(p[2]) < 1e-9), JSON.stringify([...perps.values()]));
  ok('并列方向垂直于键轴', [...perps.entries()].every(([key, p]) => {
    const [i, j] = key.split(',').map(Number);
    const d = ring[j].xyz.map((v, k) => v - ring[i].xyz[k]);
    return Math.abs(p[0] * d[0] + p[1] * d[1] + p[2] * d[2]) < 1e-9;
  }));
  // 无邻居 → 返回 null，bondStrands 退回 perpBasis
  eq('无邻居时 localPlanePerp 返回 null', localPlanePerp([0, 0, 0], [1.4, 0, 0], []), null);
  eq('线性分子（邻居在键轴上）也返回 null', localPlanePerp([0, 0, 0], [1.4, 0, 0], [[3, 0, 0]]), null);
  // 传入的 perp 会被正交化到新键方向
  const forced = bondStrands([0, 0, 0], [0, 0, 1.4], 2, 'solid', 0.24, [1, 0, 0], null, 'axis-side');
  eq('指定 perp 仍保持 2 股', forced.length, 2);
  near('指定 perp 下第二股偏移 = sep × AROM_INSET', Math.hypot(...forced[1].off), 0.24 * AROM_INSET, 1e-12);
}

// ---------------------------------------------------------------- BG 多帧播放步进 / 追加为新帧
sec('BG 多帧：播放步进（方向 / 循环）与导入为新帧');

{
  const A = (z) => ({ Z: 6, xyz: [0, 0, z] });
  const cube = { atoms: [A(0)], frames: [{ atoms: null }, { atoms: [A(1)] }, { atoms: [A(2)] }] };
  cube.frames[0] = { atoms: cube.atoms };
  eq('三帧夹具', frameCount(cube), 3);
  eq('正向下一步 0→1', stepFrame(cube, 0, 1, true).index, 1);
  eq('正向末帧绕回 2→0（循环）', stepFrame(cube, 2, 1, true).index, 0);
  eq('倒放一步 2→1', stepFrame(cube, 2, -1, true).index, 1);
  eq('倒放到头绕回末帧 0→2（循环）', stepFrame(cube, 0, -1, true).index, 2);
  const fwd = stepFrame(cube, 2, 1, false);
  eq('单次播放到末帧 → done=true 且停在末帧', [fwd.index, fwd.done], [2, true]);
  const rev = stepFrame(cube, 0, -1, false);
  eq('倒放单次到第 0 帧 → done=true 且停在 0 帧', [rev.index, rev.done], [0, true]);
  eq('单帧文件播放 → done=true', [stepFrame({ atoms: [A(0)] }, 0, 1, true).index,
    stepFrame({ atoms: [A(0)] }, 0, 1, true).done], [0, true]);

  // 追加为新帧：首帧必须仍与 cube.atoms 同一份
  const c2 = { atoms: [A(0)], name: 'traj.xyz' };
  const r = appendFrames(c2, [{ atoms: [A(1)], label: 'imported.xyz' }]);
  eq('单帧 cube 追加 1 帧 → 从 1 号开始、共 2 帧', [r.from, r.count, frameCount(c2)], [1, 1, 2]);
  ok('frames[0].atoms 仍就是 cube.atoms（首帧不另存）', c2.frames[0].atoms === c2.atoms);
  eq('新帧 label 与坐标正确', [c2.frames[1].label, frameAtoms(c2, 1)[0].xyz[2]], ['imported.xyz', 1]);

  // 多帧 cube 再追加：原帧不动、编号接着排
  const r2 = appendFrames(c2, [{ atoms: [A(2)], label: 'x' }, { atoms: [A(3)], label: 'y' }]);
  eq('再追加 2 帧 → 从 2 号开始、共 4 帧', [r2.from, r2.count, frameCount(c2)], [2, 2, 4]);
  eq('原 0/1 帧没被改', [frameAtoms(c2, 0)[0].xyz[2], frameAtoms(c2, 1)[0].xyz[2]], [0, 1]);

  // 指定插入位置：导入为新帧时要插到**当前帧的下一帧**，不是无脑追加到末尾
  const c4 = { atoms: [A(0)], frames: [{ atoms: null }, { atoms: [A(1)] }, { atoms: [A(2)] }] };
  c4.frames[0].atoms = c4.atoms;
  const r3 = appendFrames(c4, [{ atoms: [A(8)], label: 'after 0' }], 1);
  eq('插到当前帧下一帧：起号 1、总帧数 4', [r3.from, frameCount(c4)], [1, 4]);
  eq('插入后帧序 0,新,1,2', [0, 1, 2, 3].map(i => frameAtoms(c4, i)[0].xyz[2]), [0, 8, 1, 2]);
  const r4 = appendFrames(c4, [{ atoms: [A(9)], label: 'end' }], 99);
  eq('插入位置越界 → 夹到末尾', [r4.from, frameCount(c4)], [4, 5]);

  // 懒帧 entry：loader 按需解析，不必物化全部
  let calls = 0;
  const c3 = { atoms: [A(0)] };
  appendFrames(c3, [{ loader: () => { calls++; return [A(9)]; }, label: 'lazy' }]);
  eq('懒帧未访问时不解析', calls, 0);
  eq('首次取懒帧才解析', frameAtoms(c3, 1)[0].xyz[2], 9);
  eq('解析只发生一次', calls, 1);
  ok('frames[0].atoms 未被 loader 覆盖', c3.frames[0].atoms === c3.atoms);
}

// ---------------------------------------------------------------- BF 芳香环 / 稠环 / Kekulé 交替
sec('BF 芳香环判定：联苯 / 并苯（萘·蒽·并四苯）/ 杂环 / 对照');

{
  // 理想化几何由 tools/geom_fixtures.mjs 提供 —— 与 atest 夹具**同一份**，避免两处各写一遍。
  // 这些体系全部键长相等（C–C 1.40），「交替」只能靠图论决定，最能暴露匹配算法的缺陷。
  // geom_fixtures 里是 {el:'C', xyz}（写文件用），几何算法要 {Z, xyz} → 在这里转一次
  const EL = { H: 1, C: 6, N: 7, O: 8, S: 16 };
  const toAtoms = (mol) => mol.atoms.map(a => ({ Z: EL[a.el], xyz: a.xyz }));

  const cases = [
    ['苯',      polyacene(1),     { rings: 1, ringBonds: 6,  kekule: 3 }],
    ['萘',      polyacene(2),     { rings: 2, ringBonds: 11, kekule: 5 }],
    ['蒽',      polyacene(3),     { rings: 3, ringBonds: 16, kekule: 7 }],
    ['并四苯',  polyacene(4),     { rings: 4, ringBonds: 21, kekule: 9 }],
    ['联苯',    biphenyl(),       { rings: 2, ringBonds: 12, kekule: 6 }],
    ['吡啶',    sixRingWithN(),   { rings: 1, ringBonds: 6,  kekule: 3 }],
    ['吡咯',    fiveRingWithNH(), { rings: 1, ringBonds: 5,  kekule: 2 }],
    ['䓬鎓(7元)', tropylium(),      { rings: 1, ringBonds: 7,  kekule: 3 }],
    ['环己烷（对照）', cyclohexane(), { rings: 0, ringBonds: 0, kekule: 0 }],
  ];

  for (const [name, mol, want] of cases) {
    const atoms = toAtoms(mol);
    const r = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single });
    // 芳香环识别：环数 / 环上键数 / 环上键全部标 aromatic 且 order=1
    const ringBonds = r.bonds.filter(b => b.type === 'aromatic');
    eq(`${name}：芳香环数 = ${want.rings}`, r.stats.ringCount, want.rings);
    eq(`${name}：环上键数 = ${want.ringBonds}`, r.stats.aromaticRings, want.ringBonds);
    ok(`${name}：环上键全部为 aromatic 且 order=1`,
      ringBonds.length === want.ringBonds && ringBonds.every(b => b.order === 1),
      JSON.stringify(r.stats));

    // 芳香环上的原子不做价态体检（离域键不可与典型价态相比）→ 不该有误报
    eq(`${name}：芳香原子不产生价态误报`, [r.stats.valenceUnder, r.stats.valenceOver], [0, 0]);

    // 「芳香键关闭」→ Kekulé：双键数 = 化学预期
    const kk = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single });
    const nDbl = kekulizeAromatic(atoms, kk.bonds);
    eq(`${name}：Kekulé 双键数 = ${want.kekule}`, nDbl, want.kekule);
    ok(`${name}：Kekulé 后不再有 aromatic 残留`,
      kk.bonds.every(b => b.type !== 'aromatic'), `${kk.bonds.filter(b => b.type === 'aromatic').length} 根残留`);

    // Kekulé 合法性：每个原子至多 1 根双键（等价于「没有相邻双键」）+ 不超价
    const cnt = new Map();
    for (const b of kk.bonds) if (b.order > 1) {
      cnt.set(b.i, (cnt.get(b.i) || 0) + 1);
      cnt.set(b.j, (cnt.get(b.j) || 0) + 1);
    }
    ok(`${name}：每个原子至多参与 1 根双键（交替正确）`,
      [...cnt.values()].every(n => n === 1), JSON.stringify([...cnt.entries()].filter(([, n]) => n > 1)));

    const val = new Float64Array(mol.atoms.length);
    for (const b of kk.bonds) { val[b.i] += b.order; val[b.j] += b.order; }
    ok(`${name}：Kekulé 后无原子超价`,
      atoms.every((a, i) => {
        const v = TYPICAL_VALENCE[a.Z];
        return v === undefined || val[i] <= v + 1e-9;
      }), Array.from(val).join(','));
  }

  // 稠环的「交替」还要保证不出现「两根双键共用一个顶点」以外的病态解：
  // 萘的 11 根环键里 5 根双键 + 6 根单键，且双键构成完美匹配（10 个碳全部覆盖）
  {
    const mol = polyacene(2); const atoms = toAtoms(mol);
    const kk = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single });
    kekulizeAromatic(atoms, kk.bonds);
    const dbl = kk.bonds.filter(b => b.order > 1);
    const covered = new Set();
    for (const b of dbl) { covered.add(b.i); covered.add(b.j); }
    eq('萘：5 根双键覆盖全部 10 个环碳（完美匹配）', covered.size, 10);
  }
  {
    // 联苯的桥键是单键：两个苯环各自完美匹配，6 根双键分布在两个环上，桥键不会被升成双键
    const mol = biphenyl(); const atoms = toAtoms(mol);
    const kk = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single });
    kekulizeAromatic(atoms, kk.bonds);
    const ringV = new Set(); for (let i = 0; i < 12; i++) ringV.add(i);
    const perRing = [0, 0];
    for (const b of kk.bonds) {
      if (b.order !== 2) continue;
      if (b.i < 6 && b.j < 6) perRing[0]++;
      else if (b.i >= 6 && b.j >= 6) perRing[1]++;
    }
    eq('联苯：每个苯环各 3 根双键（桥键保持单键）', perRing, [3, 3]);
  }

  // 「基于文件」+「文件只给连接」的萘（标准 CONECT 式）→ 沿用连接、判出芳香环
  {
    const mol = polyacene(2); const atoms = toAtoms(mol);
    const base = mol.bonds.map(b => ({ i: b.i, j: b.j, order: 1, type: 'solid' }));
    const r = perceiveOrdersOnBonds(atoms, base);
    eq('萘（沿用文件连接）：2 个芳香环 / 11 根环键', [r.stats.ringCount, r.stats.aromaticRings], [2, 11]);
    eq('萘（沿用文件连接）：不重推连接（19 根键原样保留）', r.bonds.length, 19);
  }

  // 环候选距离门槛：d ≤ 共价半径和（1.00）。放宽是有意的 —— 真实力场里苯环常被拉到 1.47 Å，
  // 化学合理性交给「近平面 + 配位数」两道判据（见下面的 canPiAtom 用例）。
  ok('C–C 1.40 Å → 环候选', isConjugatedBond(6, 6, 1.40));
  ok('C–C 1.47 Å（被拉长的苯环）→ 仍是环候选', isConjugatedBond(6, 6, 1.47));
  ok('C–C 1.53 Å（环己烷单键）→ 非候选', !isConjugatedBond(6, 6, 1.53));
  ok('C–O 1.36 Å（呋喃）→ 环候选', isConjugatedBond(6, 8, 1.36));
  ok('C–O 1.43 Å（醚单键）→ 非候选', !isConjugatedBond(6, 8, 1.43));

  // 「成键数 / 价态」判据：sp³ 碳（4 根 σ 键）不可能参与 π 体系
  ok('C 3 配位（sp²）→ 可参与芳香环', canPiAtom(6, 3));
  ok('C 4 配位（sp³）→ 不可参与（环己烯/C–H2 环被挡在这里）', !canPiAtom(6, 4));
  ok('N 3 配位（吡咯 N–H）→ 可以（用孤对）', canPiAtom(7, 3));
  ok('N 4 配位 → 不可以', !canPiAtom(7, 4));
  ok('O 2 配位（呋喃）→ 可以', canPiAtom(8, 2));
  ok('O 3 配位（醚氧再连一根）→ 不可以', !canPiAtom(8, 3));

  // ---- 价态约束到底在做什么：中心碳连 3 根 1.35 Å 短键 ----
  {
    const atoms = toAtoms(overValentC());
    const sum = (bs) => { const v = new Float64Array(atoms.length); for (const b of bs) { v[b.i] += b.order; v[b.j] += b.order; } return v[0]; };
    const on = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single, valenceCap: true });
    const off = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single, valenceCap: false });
    eq('价态约束开：中心碳 4 价（1 双 + 2 单），2 根被降为单键',
      [sum(on.bonds), on.stats.capped], [4, 2]);
    eq('价态约束关：3 根都判双键 → 中心碳 6 价（化学上不可能）',
      [sum(off.bonds), off.stats.capped], [6, 0]);
    ok('开价态约束后不再报「超价」', on.stats.valenceOver === 0 && off.stats.valenceOver > 0,
      `on=${on.stats.valenceOver} off=${off.stats.valenceOver}`);
  }

  // ---- 芳香环必须近平面：把苯的一个碳拉出平面 0.6 Å → 不再是芳香环 ----
  {
    const mol = polyacene(1);
    mol.atoms[0].xyz = [mol.atoms[0].xyz[0], mol.atoms[0].xyz[1], 0.6];
    const r = perceiveBondOrders(toAtoms(mol), { singleScale: GV_SCALE.single });
    eq('非平面六元环（一个碳偏离 0.6 Å）→ 不判为芳香环', r.stats.ringCount, 0);
  }

  // ---- 环心方向：稠环共用边给出**两个相反**的方向（两侧都画内圈虚线） ----
  {
    const atoms = toAtoms(polyacene(2));
    const r = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single });
    const dirs = ringDirs(atoms, r.bonds);
    eq('萘：11 根芳香键都有环心方向', dirs.size, 11);
    const two = [...dirs.values()].filter(d => d.length === 2);
    eq('萘：只有共用边有 2 个方向（两侧都在环内）', two.length, 1);
    const [u, w] = two[0];
    ok('共用边的两个环心方向相反（点积 < 0）', u[0] * w[0] + u[1] * w[1] + u[2] * w[2] < -0.9,
      String(u[0] * w[0] + u[1] * w[1] + u[2] * w[2]));
  }

  // 价态约束开关：关掉后不再裁剪，可能出现违反价态的结构（仅供调试）
  {
    const atoms = toAtoms(polyacene(1));
    const on = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single, valenceCap: true });
    const off = perceiveBondOrders(atoms, { singleScale: GV_SCALE.single, valenceCap: false });
    eq('价态约束开启：苯 1 个芳环 6 根环键', [on.stats.ringCount, on.stats.aromaticRings], [1, 6]);
    eq('价态约束关闭：环识别不受影响（环判定与价态无关）',
      [off.stats.ringCount, off.stats.aromaticRings], [1, 6]);
  }
}

// ---------------------------------------------------------------- 动画导出编码器
sec('动画导出编码器（GIF / ZIP）');
{
  const w = 4, h = 4;
  const frames = [];
  for (let f = 0; f < 3; f++) {
    const a = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      a[i * 4] = f * 60; a[i * 4 + 1] = 100; a[i * 4 + 2] = 180; a[i * 4 + 3] = 255;
    }
    frames.push(a);
  }
  const gif = encodeGIF(frames, { width: w, height: h, fps: 10 });
  const magic = String.fromCharCode(...gif.slice(0, 6));
  ok('GIF89a 头 / 尾与循环扩展', magic === 'GIF89a' && gif[gif.length - 1] === 0x3b
    && gif.includes(0x21) && gif.includes(0xff), `${magic}/${gif.length}`);
  const gifAsync = await encodeGIFAsync(frames, { width: w, height: h, fps: 10 }, 2);
  ok('GIF 异步编码与同步编码字节完全一致',
    gifAsync.length === gif.length && gifAsync.every((v, i) => v === gif[i]), `${gif.length}/${gifAsync.length}`);
  eq('CRC32 标准向量', ZIP_CRC32_FOR_TEST(new TextEncoder().encode('123456789')) >>> 0, 0xcbf43926);
  const blob = await createZip([{ name: 'frame_0000.png', blob: new Blob([new Uint8Array([1, 2, 3])]) }]);
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  ok('ZIP store 本地头与 MIME', head[0] === 0x50 && head[1] === 0x4b && blob.type === 'application/zip',
    JSON.stringify([Array.from(head), blob.type]));
}

// ---------------------------------------------------------------- 结构导出（写 → 读回）
sec('结构导出：每种格式写出去都能被自己的读取器读回（round-trip）');
{
  const mkCtx = (atoms, cell, bonds) => ({
    name: 'rt', atoms, cell, cube: { bonds }, state: {},
  });
  const atoms = [
    { Z: 6, label: 'C', xyz: [0, 0, 0] },
    { Z: 8, label: 'O', xyz: [1.2, 0.1, 0.05] },
    { Z: 1, label: 'H', xyz: [0, 1.05, 0] },
  ];
  const bonds = [{ i: 0, j: 1, order: 2, type: 'solid' }, { i: 0, j: 2, order: 1, type: 'solid' }];
  const ctx = mkCtx(atoms, [[10, 0, 0], [0, 10, 0], [0, 0, 10]], bonds);
  const ids = listWriters(ctx).map(w => w.id);
  ok('注册表含全部 7 种结构格式', ids.join(',') === 'xyz,poscar,cif,pdb,mol2,gro,crd', ids.join(','));

  // 逐格式往返：原子数 / 元素 / 坐标误差
  const tolOf = { gro: 0.02, cif: 1e-5, poscar: 1e-5 };   // GRO 坐标存 nm 3 位小数 → 0.01 Å 量级
  for (const w of listWriters(ctx)) {
    const text = w.write(ctx);
    if (typeof text !== 'string' || text.length < 10) { ok(`${w.id} 生成内容`, false, '空'); continue; }
    const r = readCubeAuto(text, 'rt' + w.ext);
    const b = r && r.cube ? r.cube : null;
    if (!b || !b.atoms || !b.atoms.length) { ok(`${w.id} 可读回`, false, 'null'); continue; }
    const nOk = b.atoms.length === atoms.length;
    const zOk = b.atoms.every((a, i) => a.Z === atoms[i].Z);
    let maxErr = 0;
    for (let i = 0; i < Math.min(b.atoms.length, atoms.length); i++)
      for (let k = 0; k < 3; k++) maxErr = Math.max(maxErr, Math.abs(b.atoms[i].xyz[k] - atoms[i].xyz[k]));
    const tol = tolOf[w.id] ?? 1e-6;
    ok(`${w.id} 往返（原子/元素/坐标 ≤${tol}）`, nOk && zOk && maxErr <= tol,
      `n=${b.atoms.length}/${atoms.length} Z${zOk ? '✓' : '✗'} Δ=${maxErr.toExponential(1)}`);
  }

  // 带晶胞的格式必须读回晶胞
  for (const id of ['poscar', 'cif', 'gro']) {
    const w = listWriters(ctx).find(x => x.id === id);
    const b = readCubeAuto(w.write(ctx), 'rt' + w.ext).cube;
    ok(`${id} 晶胞被保留`, b.hasCell !== false, `hasCell=${b.hasCell}`);
  }

  // 键：PDB（重复 CONECT）与 MOL2（键级列）都要读回 2 根键
  for (const id of ['pdb', 'mol2']) {
    const w = listWriters(ctx).find(x => x.id === id);
    const b = readCubeAuto(w.write(ctx), 'rt' + w.ext).cube;
    ok(`${id} 键被保留（含双键）`, Array.isArray(b.bonds) && b.bonds.length === 2
      && b.bonds.some(x => Math.round(x.order) === 2), JSON.stringify(b.bonds));
  }

  // 无晶胞时不提供 POSCAR/CIF（它们必须有晶胞）
  const noCell = listWriters(mkCtx(atoms, null, bonds)).map(w => w.id);
  ok('无晶胞时 POSCAR/CIF 不出现在导出列表', !noCell.includes('poscar') && !noCell.includes('cif'), noCell.join(','));

  // 三斜晶胞：GRO 必须写 9 值盒且能被读回
  const triCtx = mkCtx(atoms, [[10, 0, 0], [3, 9, 0], [1, 2, 8]], bonds);
  const gw = listWriters(triCtx).find(w => w.id === 'gro');
  const boxLine = gw.write(triCtx).trim().split('\n').pop().trim().split(/\s+/);
  ok('GRO 三斜写 9 值盒向量', boxLine.length === 9, `${boxLine.length} 值`);
  const gb = readCubeAuto(gw.write(triCtx), 'tri.gro').cube;
  let cellErr = 0;
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++)
    cellErr = Math.max(cellErr, Math.abs(gb.axes[i][k] - triCtx.cell[i][k]));
  ok('GRO 三斜晶胞往返误差 < 1e-4 Å', cellErr < 1e-4, cellErr.toExponential(1));

  // POSCAR 用 Direct（分数坐标），CIF 用 P1
  ok('POSCAR 写出 Direct 坐标', listWriters(ctx).find(w => w.id === 'poscar').write(ctx).split('\n')[7].trim() === 'Direct', '');
  ok('CIF 写出 P 1 空间群', /_symmetry_space_group_name_H-M\s+'P 1'/.test(
    listWriters(ctx).find(w => w.id === 'cif').write(ctx)), '');
}

// ---- 斜胞分数坐标与 H-H 上限一致性 ----
{
  const C = [[4,0,0],[-2,3.464,0],[0,0,6]];
  const p = (a,b,c) => [4*a-2*b, 3.464*b, 6*c];
  const unit = [{ Z:6, xyz:p(0.12,0.3,0.5) }, { Z:6, xyz:p(0.88,0.3,0.5) }];
  const cross = crossCellBonds(unit, C, [0,0,0], { explicit:null });
  ok('斜胞跨胞键使用逆矩阵行向量，不误用列向量',
    isUnitFolded(unit, C, [0,0,0]) && cross.length === 1 && cross[0].s[0] === -1,
    JSON.stringify(cross));
  ok('maxBondLength(1,1) 与 shouldBond 的 H2 例外一致', maxBondLength(1,1) >= 0.85,
    String(maxBondLength(1,1)));
}
// ---- H2 判据与未折叠跨胞键 ----
ok('H–H 0.779 Å 判为成键（真实 H2，共价半径×1.15 会漏）',
  detectBonds([{ Z:1, xyz:[0,0,0] }, { Z:1, xyz:[0.779,0,0] }]).length === 1);
{
  const L = 12.4138, C = [[L,0,0],[0,L,0],[0,0,L]];
  const unit = [
    { Z:1, xyz:[1.8994320408, 10.2155512311, -2.412449056] },   // 末帧 H2 一端
    { Z:1, xyz:[14.2576698921, 10.1406215259, 9.2281698468] },  // 另一端写在相邻镜像
    { Z:8, xyz:[12.9, 2.0, 1.0] },
    { Z:1, xyz:[-0.50, 2.0, 1.0] },
  ];
  const cross = crossCellBonds(unit, C, [0,0,0], { explicit:null });
  ok('未折叠坐标的跨胞 H2 / OH 均被最小镜像检测',
    cross.some(b => (b.i===0 && b.j===1) || (b.i===1 && b.j===0))
    && cross.some(b => (b.i===2 && b.j===3) || (b.i===3 && b.j===2)),
    JSON.stringify(cross));
}
// ---- 单胞无镜像的跨周期键 ----
{
  const C = [[5,0,0],[0,5,0],[0,0,5]];
  const unit = [{ Z:6, xyz:[4.7,0,0] }, { Z:6, xyz:[0.1,0,0] }];
  const cross = crossCellBonds(unit, C, [0,0,0], { explicit:null });
  ok('单胞无镜像也能检测最小镜像跨胞键',
    isUnitFolded(unit, C, [0,0,0]) && cross.length === 1 && cross[0].s[0] === 1,
    JSON.stringify(cross));
  const unf = [{ Z:6, xyz:[-2.3,0,0] }, { Z:6, xyz:[7.1,0,0] }];
  ok('未折叠坐标不套用单胞跨键截断', isUnitFolded(unf, C, [0,0,0]) === false);
}
// ---- 大文本嗅探：不得对全文 split ----
{
  const big = 'X'.repeat(200000);
  const pdb = 'ATOM      1  C   UNL     1       1.000   2.000   3.000  1.00  0.00           C\n'
    + 'REMARK ' + big + '\nEND\n';
  const mol2 = '@<TRIPOS>MOLECULE\nx\n1 0\n@<TRIPOS>ATOM\n1 C 0.0 0.0 0.0 C.3 1 UNL 0.0\n'
    + '@<TRIPOS>BOND\n' + big + '\n';
  const mdl = 'x\n  prog\n\n  1  0  0  0  0  0            999 V2000\n'
    + '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n'
    + big + '\nM  END\n';
  const crd = 'TITLE\n' + big + '\n';
  const gro = 'title\n2\n    1ALA     N    1   1.000   2.000   3.000\n'
    + '    2ALA    CA    2   4.000   5.000   6.000\n   5.0   5.0   5.0\n' + big;
  const xyz = '1\n' + big + '\nC 0 0 0\n';
  const orig = String.prototype.split;
  let bigSplits = 0;
  String.prototype.split = function (...args) {
    if (this.length > 100000) bigSplits++;
    return orig.apply(this, args);
  };
  try {
    for (const [fn, text] of [[sniffXYZ,xyz],[sniffPDB,pdb],[sniffMOL2,mol2],
                              [sniffMDL,mdl],[sniffCRD,crd],[sniffGRO,gro]]) fn(text);
  } finally { String.prototype.split = orig; }
  ok('大文本嗅探全程不对全文调用 split', bigSplits === 0, `bigSplits=${bigSplits}`);
}
// ---- 周期 ghost-shell 成键：与全镜像旧算法逐键一致 ----
{
  const C = [[5, 0, 0], [0, 5, 0], [0, 0, 5]];
  const expand = (unit) => {
    const atoms = [], images = [];
    for (let a=-1; a<=1; a++) for (let b=-1; b<=1; b++) for (let c=-1; c<=1; c++) {
      images.push([a, b, c]);
      for (const t of unit) atoms.push({ Z:t.Z, xyz:[t.xyz[0]+a*5, t.xyz[1]+b*5, t.xyz[2]+c*5] });
    }
    return { atoms, images };
  };
  // 跨胞键：4.7 Å + 0.1 Å 经 +x 平移后相距 0.4 Å
  const u1 = [{ Z:6, xyz:[4.7,0,0] }, { Z:6, xyz:[0.1,0,0] }];
  const e1 = expand(u1);
  const old1 = bondsFor(e1.atoms, { explicit:null });
  const now1 = periodicBonds(u1, e1.atoms, { C, origin:[0,0,0], images:e1.images, explicit:null });
  ok('ghost-shell 跨胞键与全镜像 detectBonds 完全一致',
    now1.length === old1.length && JSON.stringify(now1) === JSON.stringify(old1),
    `old=${old1.length} new=${now1.length} first=${JSON.stringify(now1[0])}`);
  // 显式键：每个镜像复制一份，且优先于距离键
  const u2 = [{ Z:6, xyz:[1,1,1] }, { Z:8, xyz:[2,1,1] }];
  const e2 = expand(u2), ex = { bonds:[{ i:0, j:1, order:2, type:'solid' }], nat:2 };
  const old2 = bondsFor(e2.atoms, { explicit:ex });
  const now2 = periodicBonds(u2, e2.atoms, { C, origin:[0,0,0], images:e2.images, explicit:ex });
  ok('ghost-shell 显式键按镜像复制且优先于距离键',
    JSON.stringify(now2) === JSON.stringify(old2) && now2.length === 27,
    `old=${old2.length} new=${now2.length}`);
}
// ---- CIF 显式键映射 / f 区金属–金属 ----
{
  // 带 2 个对称操作的最小 CIF：Tb1 在原点，O1 在 x=0.2，_geom_bond 只覆盖不对称单元。
  // 旧实现展开后仍用原始下标，会把 Tb–O 映射成展开列表前几个原子（本例是 Tb–Tb 假键）。
  const cif = [
    'data_t', '_cell_length_a 6', '_cell_length_b 6', '_cell_length_c 6',
    '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
    "_symmetry_space_group_name_H-M 'P -1'", 'loop_', '_symmetry_equiv_pos_as_xyz',
    "'x,y,z'", "'-x,-y,-z'", 'loop_', '_atom_site_label', '_atom_site_type_symbol',
    '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
    'Tb1 Tb 0 0 0', 'O1 O 0.2 0 0', 'loop_',
    '_geom_bond_atom_site_label_1', '_geom_bond_atom_site_label_2', '_geom_bond_distance',
    'Tb1 O1 1.2',
  ].join('\n');
  const rc = readCIF(cif, 't');
  ok('CIF 对称展开后不再使用未映射的 _geom_bond（回退距离判据）',
    rc.bondOrderSource === 'none' && !rc.bonds,
    `source=${rc.bondOrderSource} bonds=${rc.bonds && rc.bonds.length} atoms=${rc.atoms.length}`);
}
{
  // 对称操作会重排原子但原子数不变（全轨道）时，也不能沿用原始 label→下标映射。
  const cif2 = [
    'data_t2', '_cell_length_a 8', '_cell_length_b 8', '_cell_length_c 8',
    '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
    'loop_', '_symmetry_equiv_pos_as_xyz', "'x,y,z'", "'y,x,z'",
    'loop_', '_atom_site_label', '_atom_site_type_symbol', '_atom_site_fract_x',
    '_atom_site_fract_y', '_atom_site_fract_z',
    'L1 C 0.2 0.3 0', 'L3 C 0.8 0.7 0', 'L2 C 0.3 0.2 0', 'L4 C 0.7 0.8 0',
    'loop_', '_geom_bond_atom_site_label_1', '_geom_bond_atom_site_label_2', '_geom_bond_distance',
    'L1 L2 1.4',
  ].join('\n');
  const rc2 = readCIF(cif2, 't2');
  ok('CIF 全轨道但原子重排时仍忽略未映射的 _geom_bond',
    rc2.bondOrderSource === 'none' && !rc2.bonds,
    `source=${rc2.bondOrderSource} bonds=${rc2.bonds && rc2.bonds.length} atoms=${rc2.atoms.length}`);
}
{
  const ctx = { name: 't', atoms: [{ Z: 8, label: 'O1', xyz: [1.25, 2.5, 3.75] }], cell: null };
  const w = listWriters(ctx).find(x => x.id === 'pdb');
  const line = w && w.write(ctx).split('\n').find(x => x.startsWith('ATOM'));
  ok('PDB 导出符合固定列（resName/chain/坐标/元素不偏移）',
    !!line && line.slice(12, 16) === 'O1  ' && line.slice(17, 20) === 'MOL'
    && line.slice(21, 22) === 'A' && Math.abs(parseFloat(line.slice(30, 38)) - 1.25) < 1e-6
    && Math.abs(parseFloat(line.slice(38, 46)) - 2.5) < 1e-6
    && line.slice(76, 78) === ' O',
    line ? JSON.stringify({name:line.slice(12,16), res:line.slice(17,20), chain:line.slice(21,22),
      x:line.slice(30,38), y:line.slice(38,46), el:line.slice(76,78)}) : 'no-writer');
}
ok('f 区元素与金属的远距离接触不判成键（Tb–Tb / Tb–Nb），Tb–O 正常',
  shouldBond(65, 65, 3.84) === false && shouldBond(65, 41, 3.596) === false
  && shouldBond(65, 8, 2.383) === true,
  `TbTb=${shouldBond(65,65,3.84)} TbNb=${shouldBond(65,41,3.596)} TbO=${shouldBond(65,8,2.383)}`);
ok('含阴离子时，过长的金属–金属接触不判键（Nb–Nb 3.49 Å）',
  shouldBond(41, 41, 3.49, { anion:true }) === false
  && shouldBond(41, 41, 3.20, { anion:true }) === true,
  `long=${shouldBond(41,41,3.49,{anion:true})} short=${shouldBond(41,41,3.20,{anion:true})}`);

// ---------------------------------------------------------------- 原子材质预设
sec('原子材质预设（塑料=缎面 Lambert；金属/玻璃/陶土/荧光 + 自定义）');
ok('原子预设含塑料/金属/玻璃/陶土/荧光 + 自定义',
  Object.keys(ATOM_LOOKS).join(',') === 'plastic,metal,crystal,clay,glow,custom', Object.keys(ATOM_LOOKS).join(','));
ok('选项名不含哑光，塑料即原哑光预设',
  JSON.stringify(ATOM_LOOK_NAMES) === JSON.stringify({'塑料':'plastic','金属':'metal','玻璃':'crystal','陶土':'clay','荧光':'glow'}),
  JSON.stringify(ATOM_LOOK_NAMES));
ok('塑料=平滑 Lambert，陶土=平面着色 Lambert',
  ATOM_LOOKS.plastic.lambert === true && ATOM_LOOKS.plastic.flatShading !== true
  && ATOM_LOOKS.clay.lambert === true && ATOM_LOOKS.clay.flatShading === true
  && ATOM_LOOKS.clay.emissive > 0 && ATOM_LOOKS.clay.lowGeo === true
  && ATOM_LOOKS.plastic.lowGeo !== true,
  `plastic=${JSON.stringify(ATOM_LOOKS.plastic)} clay=${JSON.stringify(ATOM_LOOKS.clay)}`);
ok('lookParamsFrom 补齐预设未写出的字段（重置不会残留 opacity）',
  lookParamsFrom(ATOM_LOOKS.crystal).opacity === 1
  && lookParamsFrom(ATOM_LOOKS.plastic).opacity === 1
  && lookParamsFrom(ATOM_LOOKS.crystal).ior === 1.7
  && lookParamsFrom(ATOM_LOOKS.plastic).roughness === 1.00,
  JSON.stringify(lookParamsFrom(ATOM_LOOKS.plastic)));
ok('玻璃档是真透射（transmission=1、低 roughness、IOR≈1.5、不叠加 alpha）',
  ATOM_LOOKS.crystal.transmission === 1 && ATOM_LOOKS.crystal.roughness <= 0.05
  && ATOM_LOOKS.crystal.ior >= 1.4 && ATOM_LOOKS.crystal.opacity == null,
  `t=${ATOM_LOOKS.crystal.transmission} rough=${ATOM_LOOKS.crystal.roughness} ior=${ATOM_LOOKS.crystal.ior} alpha=${ATOM_LOOKS.crystal.opacity}`);
ok('实心档（塑料/金属）没有透射参数（切换时 transmission 会复位 0）',
  !ATOM_LOOKS.plastic.transmission && !ATOM_LOOKS.metal.transmission, '');
ok('自定义默认参数齐全（13 项：含自发光/材质类型）', Object.keys(CUSTOM_LOOK_DEFAULTS).length === 13,
  Object.keys(CUSTOM_LOOK_DEFAULTS).join(','));
ok('默认质感 plastic（塑料）', MOL_DISP_DEFAULTS.atomLook === 'plastic', MOL_DISP_DEFAULTS.atomLook);
ok('初始无自定义槽位（质感下拉只有 自定义 入口）',
  state.lookDraftActive === false && Object.keys(state.customSlots).length === 0
  && state.customSeq === 0 && state.lookDraftName === '自定义1', JSON.stringify(state.customSlots));
// 保存后生成槽位 / 默认名递增由浏览器回归 regress.mjs 覆盖（需要 GUI 与 lil-gui 控件）
ok('默认背景非纯白且为渐变（衬托玻璃折射）',
  state.bgMode === 'gradient' && state.bg !== '#ffffff', `${state.bgMode} ${state.bg} → ${state.bg2}`);
ok('荧光档按元素色自发光，且自定义默认不自发光',
  ATOM_LOOKS.glow.emissive > 0.5 && ATOM_LOOKS.glow.lambert !== true
  && CUSTOM_LOOK_DEFAULTS.emissive === 0 && ATOM_LOOKS.clay.emissive > 0,
  `glow=${ATOM_LOOKS.glow.emissive} custom=${CUSTOM_LOOK_DEFAULTS.emissive}`);

// ---------------------------------------------------------------- 等值面材质预设
sec('等值面材质预设（按原子材质思路重写，筛选适合表面的档位）');
ok('等值面预设为 light/glass/plastic/matte/metal/glow',
  Object.keys(ISO_PRESETS).join(',') === 'light,glass,plastic,matte,metal,glow', Object.keys(ISO_PRESETS).join(','));
ok('剔除不适合等值面的陶土/金属玻璃/珍珠',
  !ISO_PRESETS.clay && !ISO_PRESETS.metglass && !ISO_PRESETS.pearl, Object.keys(ISO_PRESETS).join(','));
ok('轻玻璃=alpha、玻璃=真透射、塑料(matte)不透明、荧光自发光',
  ISO_PRESETS.light.transmission === 0 && ISO_PRESETS.light.opacity < 1
  && ISO_PRESETS.glass.transmission > 0.8 && ISO_PRESETS.matte.opacity >= 0.9
  && ISO_PRESETS.matte.roughness >= 0.9 && ISO_PRESETS.glow.emissive > 0.5,
  JSON.stringify({light:ISO_PRESETS.light, glass:ISO_PRESETS.glass, matte:ISO_PRESETS.matte, glow:ISO_PRESETS.glow}));
ok('等值面显示名：塑料=matte（对应原子材质）、半透明=plastic，内部键不变',
  ISO_PRESET_NAMES.matte === '塑料' && ISO_PRESET_NAMES.plastic === '半透明'
  && ISO_PRESET_OPTIONS['塑料'] === 'matte' && ISO_PRESET_OPTIONS['半透明'] === 'plastic',
  JSON.stringify(ISO_PRESET_NAMES));
ok('未知预设回退到轻玻璃，字段完整',
  isoPresetValues('nope').transmission === 0 && isoPresetValues('nope').opacity === ISO_PRESETS.light.opacity
  && Object.keys(isoPresetValues('glass')).length === 10,
  JSON.stringify(isoPresetValues('nope')));

// ---------------------------------------------------------------- 芳香环预算
{
  const atoms = Array.from({length:6}, (_,i) => ({ Z:6, xyz:[Math.cos(i*Math.PI/3)*1.4, Math.sin(i*Math.PI/3)*1.4, 0] }));
  const bonds = atoms.map((_,i) => ({ i, j:(i+1)%6, order:1, type:'solid' }));
  const lens = bonds.map((_,i) => Math.hypot(atoms[i].xyz[0]-atoms[(i+1)%6].xyz[0], atoms[i].xyz[1]-atoms[(i+1)%6].xyz[1]));
  const r0 = ringInfo(atoms, bonds, lens, 0);
  const r1 = ringInfo(atoms, bonds, lens, 200000);
  ok('芳香环预算耗尽会写入 budgetExhausted',
    r0.budgetExhausted === true && r1.budgetExhausted === false,
    `r0=${r0.budgetExhausted} r1=${r1.budgetExhausted}`);
}

// ---------------------------------------------------------------- 2D crect BZ
{
  const g = 110 * Math.PI / 180, a = 4;
  const C = [[a,0,0],[a*Math.cos(g), a*Math.sin(g),0],[0,0,20]];
  const plan = planKPath2D(C);
  const B = reciprocalVectors(C);
  const areaConv = Math.abs(B[0][0]*B[1][1] - B[0][1]*B[1][0]);
  const out = plan && plan.bz && plan.bz.vertices ? plan.bz.vertices.filter(v => {
    let d = -1e9;
    for (const G of plan.bz.planes) d = Math.max(d, v[0]*G[0] + v[1]*G[1] - (G[0]*G[0]+G[1]*G[1])/2);
    return d > 1e-6;
  }).length : -1;
  ok('2D crect BZ 用原胞倒格矢：面积=2×常规胞倒格面积且点不越界',
    !!plan && plan.bz.valid && Math.abs(plan.bz.volume / areaConv - 2) < 1e-6 && out === 0,
    JSON.stringify({ area:plan && plan.bz && plan.bz.volume, conv:areaConv, out }));
  // 高分点必须用常规胞倒格矢换算（ASE 约定）；只查 BZ 顶点会漏掉 A₁ 越界。
  const a1 = plan && plan.points.find(p => p.key === 'A1');
  const dA1 = a1 ? Math.max(...plan.bz.planes.map(G =>
    a1.cart[0]*G[0] + a1.cart[1]*G[1] - (G[0]*G[0] + G[1]*G[1])/2)) : Infinity;
  ok('2D crect 高分点 cart 落在 BZ 内（A₁ 用常规胞倒格矢换算）',
    dA1 <= 0.05, `A1 d=${dA1.toFixed(4)} cart=${JSON.stringify(a1 && a1.cart)}`);
}

// ---------------------------------------------------------------- 一维网格三线性采样
{
  const cube = { dims:[1,4,4], vol:new Float32Array(16) };
  for (let i = 0; i < cube.vol.length; i++) cube.vol[i] = i + 1;
  const s0 = sampleTrilinear(cube, 0.5, 1.5, 2.5, false);
  const s1 = sampleTrilinear(cube, 0.5, 1.5, 2.5, true);
  ok('一维网格（某维=1）三线性采样不越界，夹紧/wrap 都返回有限值',
    Number.isFinite(s0) && s0 > 0 && Number.isFinite(s1) && s1 > 0,
    `clamp=${s0} wrap=${s1}`);
  // 正常三维网格的角点值应精确等于采样点值
  const c3 = { dims:[2,2,2], vol:new Float32Array([1,2,3,4,5,6,7,8]) };
  ok('正常三维网格三线性采样角点值精确',
    sampleTrilinear(c3, 0, 0, 0, false) === 1 && sampleTrilinear(c3, 1, 1, 1, false) === 8,
    `${sampleTrilinear(c3,0,0,0,false)}/${sampleTrilinear(c3,1,1,1,false)}`);
}

// ---------------------------------------------------------------- Gaussian 输入（.gjf / .com）
{
  const waterCart = `%chk=water.chk
#p B3LYP/6-31G(d) opt freq

water optimization

0 1
O  0.000000  0.000000  0.117300
H  0.000000  0.757200 -0.469200
H  0.000000 -0.757200 -0.469200

`;
  const d1 = readCubeAuto(waterCart, 'water.gjf');
  ok('Gaussian 笛卡尔输入：识别为 gjf、无格点/无晶胞、原子正确',
    d1.kind === 'gjf' && d1.cube.atoms.length === 3
      && d1.cube.atoms.map(a=>a.Z).join(',') === '8,1,1'
      && d1.cube.hasGrid === false && d1.cube.hasCell === false,
    JSON.stringify({kind:d1.kind, Z:d1.cube.atoms.map(a=>a.Z), warn:d1.cube.warnings}));
  ok('Gaussian 笛卡尔键长合理（OH ≈ 0.96 Å）',
    Math.abs(Math.hypot(...d1.cube.atoms[0].xyz.map((v,i)=>v-d1.cube.atoms[1].xyz[i])) - 0.9578) < 1e-3);
  const waterZ = `#p HF/STO-3G

water z-matrix

0 1
O
H 1 0.96
H 1 0.96 2 104.5

`;
  const d2 = readCubeAuto(waterZ, 'water_z.com');
  const a = d2.cube.atoms[1].xyz, b = d2.cube.atoms[2].xyz;
  const ang = Math.acos((a[0]*b[0]+a[1]*b[1]+a[2]*b[2])/(0.96*0.96))*180/Math.PI;
  ok('Gaussian Z-矩阵（.com）：键长/键角转换正确',
    d2.kind === 'gjf' && Math.abs(Math.hypot(...a)-0.96)<1e-6 && Math.abs(ang-104.5)<1e-3,
    JSON.stringify({ ang:ang.toFixed(2), Z:d2.cube.atoms.map(x=>x.Z) }));
  const ch4 = `#p HF/STO-3G

methane

-1 2
C
H 1 1.09
H 1 1.09 2 109.5
H 1 1.09 2 109.5 3 120.0
H 1 1.09 2 109.5 3 240.0

`;
  const d3 = readGJF(ch4, 'ch4.gjf');
  ok('Gaussian Z-矩阵二面角分支 + 电荷/多重度提示',
    d3.atoms.length === 5 && d3.atoms.slice(1).every(x =>
      Math.abs(Math.hypot(...x.xyz)-1.09)<1e-6)
      && d3.gaussian.charge === -1 && d3.gaussian.mult === 2,
    JSON.stringify({ n:d3.atoms.length, charge:d3.gaussian.charge, mult:d3.gaussian.mult }));
  // Z-matrix 变量（name=value / name value / 逗号分隔 / D 指数）+ 空行后非坐标内容
  const varTxt = `#p B3LYP/6-31G(d)

water vars

0 1
O
H 1 r1
H 1 r1 2 a1

r1 0.96
a1 1.045D2

--Link1--
#p HF/STO-3G
`;
  const rv = readGJF(varTxt, 'vars.gjf');
  const va = rv.atoms[1].xyz, vb = rv.atoms[2].xyz;
  const vaAngle = Math.acos((va[0]*vb[0]+va[1]*vb[1]+va[2]*vb[2])/(0.96*0.96))*180/Math.PI;
  ok('Z-matrix 变量声明（name value / D 指数）解析并代入坐标',
    rv.atoms.length === 3 && Math.abs(Math.hypot(...va)-0.96) < 1e-6
      && Math.abs(vaAngle-104.5) < 1e-3
      && Math.abs(rv.gaussian.vars.r1.value-0.96) < 1e-9
      && Math.abs(rv.gaussian.vars.a1.value-104.5) < 1e-9,
    JSON.stringify({ vars:rv.gaussian.vars, angle:+vaAngle.toFixed(2) }));
  const cartTail = `#p HF/STO-3G

cart junk

0 1
O 0.0 0.0 0.0
H 0.0 0.757 0.0

some force field parameters
Amber=On
`;
  const rt = readGJF(cartTail, 'tail.gjf');
  ok('笛卡尔坐标后空行写非坐标内容不会误读为原子',
    rt.atoms.length === 2 && rt.gaussian.cartesian === true,
    JSON.stringify({ n:rt.atoms.length, cart:rt.gaussian.cartesian }));

  // g16 自带测试输入（atest/com/*.com，1156 个真实文件）批量冒烟：
  //   覆盖逗号 Z-matrix、变量声明/扫描、标签引用、原子序数坐标、ONIOM 等；
  //   geom=check / modela 等**无坐标**文件被拒属正确行为，故只断言成功率下限。
  const comDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'atest', 'com');
  if (fs.existsSync(comDir)) {
    const cfs = fs.readdirSync(comDir).filter(f => /\.com$/i.test(f)).sort();
    let solved = 0, noGeom = 0, candidates = 0;
    for (const f of cfs) {
      const t = fs.readFileSync(path.join(comDir, f), 'utf8');
      const sn = sniffGJF(t);
      // 明确无坐标的（ModelA/ModelB 短式矩阵、geom=check）被拒属正确行为 → 不进分母
      if (!sn.ok) {
        if (/ModelA|ModelB|checkpoint|Checkpoint/i.test(sn.reason)) noGeom++;
        continue;
      }
      candidates++;
      try { const r = readGJF(t, f); if (r.atoms && r.atoms.length) solved++; } catch { /* 特殊写法，计入未覆盖 */ }
    }
    ok('g16 真实测试输入批量解析（>=95% 有几何文件可读）',
      cfs.length >= 1000 && candidates >= 850 && solved >= Math.floor(candidates * 0.95),
      `总 ${cfs.length}，无坐标 ${noGeom}，候选 ${candidates}，成功 ${solved}（${(solved/candidates*100).toFixed(1)}%）`);
    // 单原子体系（test0141 只有一个 N）应可读；ONIOM=(...) 写法（test0605）应识别多层
    const singleFile = path.join(comDir, 'test0141.com');
    if (fs.existsSync(singleFile)) {
      const rs = readGJF(fs.readFileSync(singleFile, 'utf8'), 'test0141.com');
      ok('单原子 Gaussian 输入可读（不被 sniff 误拒）', rs.atoms.length === 1 && rs.atoms[0].Z === 7,
        JSON.stringify({ n: rs.atoms.length, Z: rs.atoms[0]?.Z }));
    }
    const oniomEqFile = path.join(comDir, 'test0605.com');
    if (fs.existsSync(oniomEqFile)) {
      const re = readGJF(fs.readFileSync(oniomEqFile, 'utf8'), 'test0605.com');
      const ls = new Set(re.atoms.map(a => a.gjfMeta?.layer));
      ok('ONIOM=(...) 写法识别多层（test0605 H/M/L）',
        re.gaussian.oniom === true && ['H','M','L'].every(k => ls.has(k)),
        JSON.stringify({ oniom: re.gaussian.oniom, layers: [...ls] }));
    }
    // Z-matrix 前三个原子：ref1 不指向原点时必须从 ref1 真实位置出发（test0288 第 3 原子 ref1=2）
    if (fs.existsSync(path.join(comDir, 'test0288.com'))) {
      const r88 = readGJF(fs.readFileSync(path.join(comDir, 'test0288.com'), 'utf8'), 'test0288.com');
      const d = (i, j) => {
        const a = r88.atoms[i].xyz, b = r88.atoms[j].xyz;
        return Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
      };
      // 原文：C1-C2=1.3185，两个 C-H=1.0766；旧实现把 ref1 当原点导致 H 重合
      const d12 = d(0,1), d23 = d(1,2), d15 = d(0,4);
      ok('Z-matrix 第 2/3 原子按 ref1 真实位置定位（test0288 无原子重合）',
        r88.atoms.length === 6
          && Math.abs(d12 - 1.3185) < 1e-3
          && Math.abs(d23 - 1.0766) < 1e-3
          && Math.abs(d15 - 1.0766) < 1e-3
          && d(2,4) > 1.0,                   // 原子3 与 5 不再重合
        JSON.stringify({ n:r88.atoms.length, d12:+d12.toFixed(4), d23:+d23.toFixed(4), d15:+d15.toFixed(4), d35:+d(2,4).toFixed(4) }));
    }

    // Geom 四种写法都要被判为「无坐标」：=ModelA、(ModelA,Print)、geom(modela)、=Check
    const geomReject = [
      ['test0061.com', /ModelA/i, '(modela,print)'],
      ['test0074.com', /ModelA/i, '=modela'],
      ['test0739.com', /ModelA/i, 'geom(modela) 无等号'],
      ['test0176.com', /checkpoint/i, 'geom=check'],
    ];
    let rejOk = 0, rejTotal = 0;
    const rejDetail = [];
    for (const [f, re, kind] of geomReject) {
      const fp = path.join(comDir, f);
      if (!fs.existsSync(fp)) continue;
      rejTotal++;
      const sn = sniffGJF(fs.readFileSync(fp, 'utf8'));
      if (!sn.ok && re.test(sn.reason || '')) rejOk++;
      else rejDetail.push(`${f}(${kind})`);
    }
    ok('Geom 各写法（ModelA/括号/无等号/Check）都被正确判为无坐标',
      rejTotal > 0 && rejOk === rejTotal, JSON.stringify({ rejOk, rejTotal, bad: rejDetail }));

    // 坐标节连续性：0736 的 855 个原子必须一个不少（重构后仍全收）
    if (fs.existsSync(path.join(comDir, 'test0736.com'))) {
      const r736 = readGJF(fs.readFileSync(path.join(comDir, 'test0736.com'), 'utf8'), 'test0736.com');
      const lines736 = r736.atoms.map(a => a.gjfMeta.line);
      const contiguous = lines736.every((v, i) => v === i + 1);
      ok('坐标节连续收集（test0736 855 原子不扣行、行号连续）',
        r736.atoms.length === 855 && contiguous,
        JSON.stringify({ n: r736.atoms.length, contiguous, first: lines736.slice(0, 3), last: lines736.slice(-2) }));
    }

    // 不合语法要告警而非静默跳过：造一个坐标 + 垃圾行的文件
    {
      const badText = '#p hf/sto-3g\n\ntitle\n\n0 1\nO 0.0 0.0 0.0\nH 0.0 0.76 0.0\n??? garbage line\nH 0.0 -0.76 0.0\n\n';
      let bw = null;
      try { bw = readGJF(badText, 'bad.gjf'); } catch { /* 也可能整体拒绝 */ }
      const hasWarn = !!(bw && bw.warnings.some(w => /第 3 行|无法识别|不像/.test(w)));
      ok('不合语法的坐标行给出 warning（不静默漏过）',
        hasWarn || bw === null,
        JSON.stringify({ n: bw?.atoms.length, warnings: bw?.warnings }));
    }

    // test0736：MM 原子类型电荷码 -1（如 `O-O_3_z -1 x y z`）必须与 0 一样占格式码位，
    // 否则 154 个原子坐标错位一格 → 假的长键。文件 connectivity 里 217↔840 实测 1.62947 Å。
    const connFile = path.join(comDir, 'test0736.com');
    if (fs.existsSync(connFile)) {
      const rc = readGJF(fs.readFileSync(connFile, 'utf8'), 'test0736.com');
      const a = rc.atoms[216].xyz, b = rc.atoms[839].xyz;
      const d = Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
      const merged = bondsFor(rc.atoms, { explicit: { bonds: rc.bonds, nat: rc.atoms.length } });
      const maxD = Math.max(...merged.map(({ i, j }) => {
        const p = rc.atoms[i].xyz, q = rc.atoms[j].xyz;
        return Math.hypot(p[0]-q[0], p[1]-q[1], p[2]-q[2]);
      }));
      ok('MM 电荷码 -1 不使坐标错位（test0736 217↔840 = 1.629Å，无假长键）',
        rc.bonds && rc.bonds.length > 1000 && rc.bondOrderSource === 'explicit'
          && Math.abs(d - 1.62947) < 1e-3 && maxD < 3,
        JSON.stringify({ d: +d.toFixed(5), bonds: merged.length, maxD: +maxD.toFixed(3) }));
    }

    // Geom=ModelA 的短式矩阵（如 test0203 `o h h`）无真实坐标，必须拒绝而非误读成 1 个原子
    const modelaFile = path.join(comDir, 'test0203.com');
    if (fs.existsSync(modelaFile)) {
      const mt = fs.readFileSync(modelaFile, 'utf8');
      const sn = sniffGJF(mt);
      let threw = false;
      try { readGJF(mt, 'test0203.com'); } catch { threw = true; }
      ok('Geom=ModelA 短式矩阵被拒绝（不被误读成单原子）',
        sn.ok === false && /ModelA/i.test(sn.reason || '') && threw,
        JSON.stringify(sn));
    }

    // Variables: 标签（紧跟坐标，无空行）+ 扫描变量取初值
    const varFile = path.join(comDir, 'test0238.com');
    if (fs.existsSync(varFile)) {
      const rv2 = readGJF(fs.readFileSync(varFile, 'utf8'), 'test0238.com');
      ok('g16 Variables: 标签（无空行）解析出变量',
        rv2.atoms.length === 3 && Math.abs(rv2.gaussian.vars.R2.value - 1.11832946) < 1e-9,
        JSON.stringify({ n:rv2.atoms.length, vars:rv2.gaussian.vars }));
    }
    // XX dummy 原子、混合笛卡尔/Z-matrix、Variable: 单数标签
    for (const [fn, nat, firstZ] of [['test0154.com',30,0], ['test0545.com',4,2],
                                      ['test0225.com',9,8], ['test0661.com',2,6]]) {
      const fp2 = path.join(comDir, fn);
      if (!fs.existsSync(fp2)) continue;
      const rx = readGJF(fs.readFileSync(fp2, 'utf8'), fn);
      ok(`g16 ${fn}：dummy/混合坐标/Variable: 标签解析正确`,
        rx.atoms.length === nat && rx.atoms[0].Z === firstZ,
        `n=${rx.atoms.length} Z0=${rx.atoms[0].Z}`);
    }

    // PBC 平移向量 TV 不是原子：应作为晶胞向量，且 units=bohr 要转 Å
    const pbcFile = path.join(comDir, 'test0545.com');
    if (fs.existsSync(pbcFile)) {
      const rp = readGJF(fs.readFileSync(pbcFile, 'utf8'), 'test0545.com');
      ok('g16 PBC：TV 不作原子、作晶胞向量，units=bohr 转 Å',
        rp.atoms.length === 4 && rp.hasCell === true
          && Math.abs(rp.axes[0][2] - 8 * 0.529177210903) < 1e-6
          && rp.gaussian.translationVectors.length === 1 && rp.gaussian.unitsBohr === true,
        JSON.stringify({ n:rp.atoms.length, axes:rp.axes, tv:rp.gaussian.translationVectors }));
    }

    // Alternate Z-matrix（格式码 ±1 = 第二键角）：test0011 甲烷应正四面体，±1 为镜像
    const altFile = path.join(comDir, 'test0011.com');
    if (fs.existsSync(altFile)) {
      const ra = readGJF(fs.readFileSync(altFile, 'utf8'), 'test0011.com');
      const c0 = ra.atoms[0].xyz;
      const ds = ra.atoms.slice(1).map(a => Math.hypot(...a.xyz.map((v,i)=>v-c0[i])));
      const zs = ra.atoms.slice(3).map(a => +a.xyz[2].toFixed(4));
      ok('g16 Alternate Z-matrix（±1 第二键角）：甲烷正四面体、±镜像正确',
        ra.atoms.length === 5 && ds.every(d => Math.abs(d - 1.09) < 1e-3)
          && Math.abs(zs[0] + zs[1]) < 1e-6 && Math.abs(zs[0]) > 0.5,
        JSON.stringify({ ds:ds.map(d=>+d.toFixed(3)), zs, fmt:ra.atoms.slice(3).map(a=>a.gjfMeta.formatCode) }));
    }

    // ONIOM 多层坐标：层标记 / link atom / bonded-to / scale factors
    const oniomFile = path.join(comDir, 'test0678.com');
    if (fs.existsSync(oniomFile)) {
      const ro = readGJF(fs.readFileSync(oniomFile, 'utf8'), 'test0678.com');
      const m = ro.atoms[3].gjfMeta;                      // 第 4 行：C ... M H 4 0.72 0.72 0.72
      ok('g16 ONIOM：层分配与 link atom / bonded-to / scale factors 完整存储',
        ro.gaussian.oniom === true && ro.atoms.length === 10
          && ro.gaussian.layers.H.join(',') === '1,2,3'
          && ro.gaussian.layers.M.join(',') === '4,6,7'
          && ro.gaussian.layers.L.join(',') === '5,8,9,10'
          && m.layer === 'M' && m.linkAtom?.label === 'H' && m.bondedTo === 1
          && m.scaleFactors?.length === 3 && Math.abs(m.scaleFactors[0] - 0.723886) < 1e-9,
        JSON.stringify({ layers:ro.gaussian.layers, meta:m }));
    }
    // 多层电荷/自旋（QMMM）
    const qmmmFile = path.join(comDir, 'test0562.com');
    if (fs.existsSync(qmmmFile)) {
      const rq = readGJF(fs.readFileSync(qmmmFile, 'utf8'), 'test0562.com');
      ok('g16 多层电荷/自旋完整存储',
        JSON.stringify(rq.gaussian.chargeSpinPairs) === '[[-1,2],[-1,1],[0,2]]',
        JSON.stringify(rq.gaussian.chargeSpinPairs));
    }

    const scanFile = path.join(comDir, 'test0153.com');
    if (fs.existsSync(scanFile)) {
      const rs = readGJF(fs.readFileSync(scanFile, 'utf8'), 'test0153.com');
      ok('g16 扫描变量取初值（HOH=100.0 5 2.0 → 100.0）',
        rs.atoms.length === 3 && Math.abs(rs.gaussian.vars.HOH.value - 100.0) < 1e-9
        && rs.gaussian.vars.HOH.steps === 5 && rs.gaussian.vars.HOH.stepSize === 2,
        JSON.stringify({ n:rs.atoms.length, vars:rs.gaussian.vars }));
    }

    // 几个代表性样本的具体断言
    for (const [fn, nat] of [['test0000.com',3], ['test0001.com',2], ['test0010.com',3],
                             ['test0092.com',3], ['test0143.com',6]]) {
      const fp = path.join(comDir, fn);
      if (!fs.existsSync(fp)) continue;
      const r = readGJF(fs.readFileSync(fp, 'utf8'), fn);
      ok(`g16 样本 ${fn} 解析出 ${nat} 原子`, r.atoms.length === nat,
        `got ${r.atoms.length}, Z=${r.atoms.map(a=>a.Z).join(',')}`);
    }
  }

    // balanced layout 仅棍式使用：双键对称等粗 0.40R、三键平面 ±0.70R 等粗 0.25R
    {
      const R = 0.221, d2s = R * 0.50, d3s = R * 0.70;
      const v2 = bondStrands([0,0,0], [1.4,0,0], 2, 'solid', d2s, null, null, 'balanced');
      const v3 = bondStrands([0,0,0], [1.4,0,0], 3, 'solid', d3s, null, null, 'balanced');
      eq('balanced 双键 2 股', v2.length, 2);
      eq('balanced 双键等粗 0.40', v2[0].rScale, 0.40);
      ok('balanced 双键对称 ±0.50R',
        Math.abs(Math.hypot(...v2[0].off) - d2s) < 1e-9 && Math.abs(Math.hypot(...v2[1].off) - d2s) < 1e-9,
        JSON.stringify(v2.map(x => x.off)));
      eq('balanced 三键 3 股', v3.length, 3);
      eq('balanced 三键等粗 0.25', v3[1].rScale, 0.25);
      ok('balanced 三键平面 -s,0,+s',
        v3[1].off.every(v => v === 0) && Math.abs(Math.hypot(...v3[0].off) - d3s) < 1e-9
          && Math.abs(Math.hypot(...v3[2].off) - d3s) < 1e-9,
        JSON.stringify(v3.map(x => x.off)));
      ok('balanced 端帽完全没入原子球帽',
        d2s + R * 0.40 < R && d3s + R * 0.25 < R,
        JSON.stringify({ double: +(d2s + R*0.40).toFixed(4), triple: +(d3s + R*0.25).toFixed(4), R }));
      // 其他 layout 不受影响
      const old2 = bondStrands([0,0,0], [1.4,0,0], 2, 'solid', 0.619, null, null, 'axis-side');
      eq('axis-side（线式）双键第一股仍 1.0', old2[0].rScale, 1);
      eq('axis-side（线式）双键第二股仍 0.78', old2[1].rScale, 0.78);
      const oldS = bondStrands([0,0,0], [1.4,0,0], 2, 'solid', 0.24, null, null, 'symmetric');
      eq('symmetric（球棍式）双键仍是 0.78', oldS[0].rScale, 0.78);
    }

  // 官网语法合规：混合坐标 / 原子序数标签 / 括号参数 / MM 电荷 / alternate 格式码
  {
    const mixed = `#p test

official mixed Cartesian+Z

0 1
O 0 xo  0.  zo
C 0 0.  yc  0.
C 0 0. -yc  0.
H 2 r1 3 a1 1  b1

xo -1.
zo  0.
yc  1.
r1 1.08
a1 125.
b1  90.
`;
    const rm = readGJF(mixed, 'mixed.gjf');
    ok('官网混合笛卡尔/Z-matrix（格式码 0 + 引用对）',
      rm.atoms.length === 4
        && Math.abs(rm.atoms[0].xyz[0] + 1) < 1e-6
        && Math.abs(rm.atoms[1].xyz[1] - 1) < 1e-6
        && rm.atoms[2].xyz.every(Number.isFinite),
      JSON.stringify(rm.atoms.map(a=>a.xyz)));
    const atnum = readGJF('#p test\n\na\n\n0 1\n6 0.0 0.0 0.0\n1 1.0 0.0 0.0\n', 'at.gjf');
    ok('官网 Element-label 可为原子序数（6=C、1=H，不是 dummy）',
      atnum.atoms.map(a=>a.Z).join(',') === '6,1',
      JSON.stringify(atnum.atoms.map(a=>a.Z)));
    const params = readGJF('#p test\n\na\n\n0 1\nC-CA--0.25 0.0 0.0 0.0\n', 'mm.gjf');
    ok('官网 MM 原子类型/电荷（C-CA--0.25 电荷为 -0.25）',
      params.atoms[0].gjfMeta.mmCharge === -0.25,
      JSON.stringify(params.atoms[0].gjfMeta));
    const paren = readGJF('#p test\n\na\n\n0 1\nC(Iso=13,Fragment=2) 0.0 0.0 0.0\nO 1.5 0.0 0.0\n', 'p.gjf');
    ok('官网括号参数含逗号不拆散（C(Iso=13,Fragment=2)）',
      paren.atoms.length === 2 && Math.abs(paren.atoms[1].xyz[0] - 1.5) < 1e-6
        && /Fragment=2/.test(paren.atoms[0].gjfMeta.params || ''),
      JSON.stringify(paren.atoms[0].gjfMeta.params));
  }

  // 非 Gaussian 文件不应被误判
  const sn = sniffGJF('3\ncomment\nC 0 0 0\nH 1 0 0\nH 0 1 0\nH 0 0 1');
  ok('普通 xyz 不会被 sniff 误判为 Gaussian 输入',
    sn.ok === false, JSON.stringify(sn));
}

// ---------------------------------------------------------------- PDB serial hybrid-36（>99999 原子）
{
  const cases = [0, 9, 10, 35, 36, 99999, 100000, 123456, 1000000, HYBRID36_MAX];
  ok('hybrid-36 编解码边界值全部往返一致',
    cases.every(n => { const e = encodeHybrid36(n); return e && e.length === 5 && decodeHybrid36(e) === n; }),
    JSON.stringify(cases.map(n => [n, encodeHybrid36(n)])));
  const atoms = [{ Z:6, label:'C', xyz:[0,0,0] }, { Z:8, label:'O', xyz:[1,0,0] }];
  for (let i = 2; i < 100001; i++) atoms.push({ Z:6, label:'C', xyz:[i/1000, 0, 0] });
  const ctx = { name:'big', atoms, cube:{ bonds:[{ i:0, j:100000, order:1 }] } };
  const text = listWriters(ctx).find(w => w.id === 'pdb').write(ctx);
  const lines = text.split('\n');
  const atomLines = lines.filter(l => l.startsWith('ATOM'));
  ok('100001 原子 PDB 导出：每行仍 78 列且声明 hybrid-36',
    text.includes('hybrid-36 serial numbers') && atomLines.length === 100001
      && atomLines.every(l => l.length === 78),
    `lines=${atomLines.length} lastLen=${atomLines[atomLines.length-1].length}`);
  const back = readPDB(text, 'big.pdb');
  ok('hybrid-36 serial 回读对偶（原子数/坐标/CONECT 大序号）',
    back.atoms.length === 100001
      && Math.abs(back.atoms[100000].xyz[0] - atoms[100000].xyz[0]) < 1e-6
      && back.bonds && back.bonds.length === 1 && back.bonds[0].j === 100000,
    JSON.stringify({ n:back.atoms.length, bonds:back.bonds }));
  const smallAtoms = atoms.slice(0, 2);
  const small = listWriters({ name:'s', atoms:smallAtoms }).find(w=>w.id==='pdb').write({ name:'s', atoms:smallAtoms });
  ok('≤99999 原子的 PDB 导出保持十进制（不改变现有行为）',
    !small.includes('hybrid-36') && small.split('\n').find(l=>l.startsWith('ATOM')).slice(6,11) === '    1');
}

// ---------------------------------------------------------------- PDB 末尾 CONECT / downsample 晶胞守恒
{
  const A = (s, z) => 'ATOM  ' + String(s).padStart(5) + ' C   ALA A   1    '
    + '   0.000' + '   0.000' + String(z).padStart(8) + '  1.00  0.00           C';
  const r = readPDB([A(1,0),A(2,0),'MODEL     2',A(1,1),A(2,1),'ENDMDL','CONECT    1    2','END'].join('\n'), 'tail.pdb');
  ok('PDB 末尾（MODEL 外）CONECT 不被帧号过滤',
    !!r.bonds && r.bonds.length === 1 && r.bonds[0].order === 1,
    JSON.stringify({ src:r.bondOrderSource, bonds:r.bonds }));
  // downsample 的 ceil 过冲不能改变晶胞尺寸（dims × axes 必须守恒）
  const cube = { dims:[161,100,100], axes:[[0.1,0,0],[0,0.1,0],[0,0,0.1]],
    vol:new Float32Array(161*100*100).fill(1) };
  const d = downsampleCube(cube, 160).cube;
  const before = cube.dims.map((n,i)=>n*cube.axes[i][0]);
  const after = d.dims.map((n,i)=>n*d.axes[i][0]);
  ok('downsample 后晶胞尺寸不变（dims×axes 守恒）',
    before.every((v,i)=>Math.abs(v-after[i]) < 1e-9),
    JSON.stringify({ before, after, dims:d.dims }));
}

// ---------------------------------------------------------------- PDB 懒帧：元素按行独立 / altLoc 原子级 / 跨帧 CONECT
{
  const L = (ser, el, z, alt) => 'ATOM  ' + String(ser).padStart(5) + ' ' + el.padEnd(4)
    + (alt ? alt : ' ') + 'ALA A   1    ' + String(0).padStart(8) + String(0).padStart(8)
    + String(z).padStart(8) + '  1.00  0.00          ' + el;
  const txt = [L(1,'C',0),L(2,'N',0),L(3,'O',0),'MODEL     2',L(1,'N',1),L(2,'O',2),'ENDMDL','END'].join('\n');
  const r = readPDB(txt, 'elem.pdb');
  ok('PDB 帧间原子数不同时元素按行独立（不复用首帧错位）',
    r.atoms.map(a=>a.Z).join(',') === '6,7,8'
      && frameAtoms(r,1).map(a=>a.Z).join(',') === '7,8',
    JSON.stringify({ f0:r.atoms.map(a=>a.Z), f1:frameAtoms(r,1).map(a=>a.Z) }));
  // 同残基不同原子的 altLoc 可用性不同：CA 有 A/B，CB 只有 B → 两者都要留下
  const alt = [L(1,'C',0,'A').replace('ALA','ALA').slice(0,16)+'A'+L(1,'C',0,'A').slice(17),
               L(1,'C',1,'B').slice(0,16)+'B'+L(1,'C',1,'B').slice(17),
               L(2,'C',2,'B').replace(' C ',' CB').slice(0,16)+'B'+L(2,'C',2,'B').slice(17)].join('\n');
  const ra = readPDB(alt, 'alt.pdb');
  ok('PDB altLoc 按原子去重（不同原子的构象集合可不同）',
    ra.atoms.length === 2, JSON.stringify(ra.atoms.map(a=>a.Z)));
  // 跨 MODEL 重复的同一条 CONECT 不算多键
  const cb = [L(1,'C',0),L(2,'O',0),'CONECT    1    2','MODEL     2',L(1,'C',1),L(2,'O',1),'CONECT    1    2','ENDMDL','END'].join('\n');
  const rb = readPDB(cb, 'conect.pdb');
  ok('跨 MODEL 重复的 CONECT 不被判成非标准多键',
    rb.bonds && rb.bonds.length === 1 && rb.bonds[0].order === 1,
    JSON.stringify({ source:rb.bondOrderSource, bonds:rb.bonds }));
}

// ---------------------------------------------------------------- 解析边界：V3000 跳行与多块 CIF
{
  const v3 = `skip
  test

  0  0  0     0  0            999 V3000
M  V30 BEGIN CTAB
M  V30 COUNTS 4 2 0 0 0
M  V30 BEGIN ATOM
M  V30 1 C 0.0 0.0 0.0 0
M  V30 2 H bad 0.0 0.0 0
M  V30 3 O 2.0 0.0 0.0 0
M  V30 4 H 3.0 0.0 0.0 0
M  V30 END ATOM
M  V30 BEGIN BOND
M  V30 1 1 1 3
M  V30 2 1 3 4
M  V30 END BOND
M  V30 END CTAB
M  END
`;
  const d = readMDL(v3, 'skip3.mol');
  ok('V3000 跳过非法原子行后键按原始序号重映射（1–3 连 C–O）',
    d.atoms.length === 3 && d.bonds.length === 2
      && d.bonds[0].i === 0 && d.bonds[0].j === 1 && d.bonds[1].j === 2,
    JSON.stringify({ atoms:d.atoms.map(a=>a.Z), bonds:d.bonds }));
  const cif = [
    'data_first', '_cell_length_a 3', '_cell_length_b 3', '_cell_length_c 3',
    '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
    'data_second', '_cell_length_a 5', '_cell_length_b 5', '_cell_length_c 5',
    '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
    'loop_', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
    '_atom_site_type_symbol', ' 0 0 0 C',
  ].join('\n');
  const c = readCIF(cif, 'twoblock.cif');
  ok('多 data_ 块 CIF 的晶胞取原子所在块（与坐标自洽）',
    !!c.cell && Math.abs(c.cell.a - 5) < 1e-6 && Math.abs(c.atoms[0].xyz[0]) < 1e-6,
    JSON.stringify({ cell:c.cell, atom:c.atoms[0] && c.atoms[0].xyz }));
  const ct = ['test','1 0 0 0','2 1 0 0','1 0 1 0','1 0 0 1','1 0 0 0 0'].join('\n') + '\n' + '1 - 3';
  const cc = readCube(ct, 'sign.cube');
  ok('纯符号 token 被判非法（NaN + invalid 计数）',
    cc.vol.invalid === 1 && Number.isNaN(cc.vol[1]),
    `invalid=${cc.vol.invalid}`);
}

// ---------------------------------------------------------------- 解析边界：跳行后键错位 / 一维网格 / NaN 降采样
{
  const t = ['@<TRIPOS>MOLECULE','x',' 4 1','SMALL','USER_CHARGES','@<TRIPOS>ATOM',
    ' 1 C1 0.0 0.0 0.0 C.3 1 RES 0.0',
    ' 2 H1 nan 0.0 0.0 H 1 RES 0.0',
    ' 3 O1 2.0 0.0 0.0 O.3 1 RES 0.0',
    ' 4 H2 3.0 0.0 0.0 H 1 RES 0.0',
    '@<TRIPOS>BOND',' 1 1 3 1'].join('\n');
  const m = readMOL2(t, 'skip.mol2');
  ok('MOL2 跳过无效原子行后键按原始序号重映射（1–3 连 C–O 而非 C–H）',
    m.atoms.length === 3 && m.bonds.length === 1 && m.bonds[0].i === 0 && m.bonds[0].j === 1,
    JSON.stringify({ atoms:m.atoms.map(a=>a.Z), bonds:m.bonds }));
  const ds = downsampleCube({ dims:[16,4,4], axes:[[1,0,0],[0,1,0],[0,0,1]],
    vol: (() => { const v = new Float32Array(16*4*4); v[0] = NaN; for (let i=1;i<v.length;i++) v[i]=i; return v; })() }, 2);
  const nanCount = Array.from(ds.cube.vol).filter(Number.isNaN).length;
  ok('降采样跳过非法体素，NaN 不污染整块', nanCount === 0
    && Number.isFinite(ds.cube.vol[0]) && ds.cube.vol[0] > 0,
    `NaN=${nanCount} dims=${ds.cube.dims.join('x')} first=${ds.cube.vol[0]}`);
}

// ---------------------------------------------------------------- hR 菱方原胞适配
{
  // 菱方原胞：a=b=c=7.31，α=β=γ≈57.43°（六方常规胞 a=7.31,c=17.9 经 P_hR 变换）
  const H = [[7.31,0,0],[-3.655,6.333,0],[0,0,17.9]];   // γ=120°（HPKOT hR 常规胞约定）
  const primitives = applyPrimitiveTransform(H, 'hR');
  const plan = planKPath(primitives, { name:'rhombohedral' });
  const worst = !plan ? Infinity : Math.max(...plan.points.map(pt =>
    Math.max(...plan.bz.planes.map(G =>
      pt.cart[0]*G[0] + pt.cart[1]*G[1] + pt.cart[2]*G[2]
        - (G[0]**2 + G[1]**2 + G[2]**2)/2))));
  ok('菱方原胞 auto 按 hR 生成标准路径且高分点不越界',
    !!plan && plan.lattice === 'hr' && plan.variant === 'hR1' && worst <= 0.05,
    JSON.stringify({ lattice:plan && plan.lattice, variant:plan && plan.variant, worst }));
}

// ---------------------------------------------------------------- CHGCAR 原地重排
{
  const txt = ['CHGCAR','1.0','1 0 0','0 1 0','0 0 1','C','1','Direct','0 0 0','2 2 2',
    '1 2 3 4 5 6 7 8'].join('\n');
  const r = readCubeAuto(txt, 'grid.chgcar');
  ok('CHGCAR x-fastest → z-fastest 原地重排正确',
    JSON.stringify(Array.from(r.cube.vol)) === JSON.stringify([1,5,3,7,2,6,4,8]),
    JSON.stringify(Array.from(r.cube.vol)));
}

// ---------------------------------------------------------------- inv3 相对判据
{
  const mk = a => [[a,0,0],[0,a,0],[0,0,a]];
  const big = inv3(mk(3)), small = inv3(mk(3e-6));
  const flat = inv3([[1,0,0],[0,1,0],[1,1,0]]);
  ok('inv3 均匀缩放不改变可逆性',
    !!big && !!small && Math.abs(big[0][0] - 1/3) < 1e-12 && Math.abs(small[0][0] - 1/3e-6) < 1e-6,
    `big=${JSON.stringify(big)} small=${JSON.stringify(small)}`);
  ok('inv3 严格共面矩阵返回 null', flat === null, String(flat));
}

// ---------------------------------------------------------------- CHGCAR 非法体数据与空白非法 token
{
  const txt = ['test comment padding padding padding padding','1.0','10 0 0','0 10 0',
    '0 0 10','O','1','Direct','0 0 0','2 1 1','1.0X2.0'].join('\n');
  const r = readCHGCAR(txt, 'bad.chgcar');
  ok('CHGCAR 非法体数据不抛 ReferenceError，记警告并留 NaN',
    Array.from(r.vol).some(Number.isNaN) && (r.warnings || []).some(w => /非法数值/.test(w)),
    JSON.stringify(r.warnings));
  const ct = ['test','1 0 0 0','2 1 0 0','1 0 1 0','1 0 0 1','1 0 0 0 0'].join('\n') + '\n' + '1.0 ***** 2.0';
  const c = readCube(ct, 'bad2.cube');
  ok('parseVolume 空白分隔的非法 token 被识别（不再静默写 0）',
    c.vol.invalid === 1 && Number.isNaN(c.vol[1]) && (c.warnings || []).some(w => /非法数值/.test(w)),
    `invalid=${c.vol.invalid} warnings=${JSON.stringify(c.warnings)}`);
}

// ---------------------------------------------------------------- 体数据非法 token
{
  const vals = Array.from({ length:1000 }, (_, i) => i === 900 ? 'nan' : '1');
  const txt = ['bad', 'late nan', '0 0 0 0', '10 1 0 0', '10 0 1 0', '10 0 0 1', vals.join(' ')].join('\n');
  const r = readCubeAuto(txt, 'late_nan.cube');
  ok('体数据后部非法 token 触发警告且不让游标卡死',
    r.kind === 'cube' && Array.from(r.cube.vol).includes(NaN)
      && r.cube.warnings.some(w => /非法数值/.test(w)),
    `warn=${JSON.stringify(r.cube.warnings || [])} tail=${Array.from(r.cube.vol).slice(-3)}`);
}

// ---------------------------------------------------------------- chat 适配器
sec('chat 适配器可用性');
registerChatAdapter({ id:'selftest-chat', label:'selftest', available:()=>true, send:async()=> 'OK' });
const chatListed = listChatAdapters().some(a => a.id === 'selftest-chat');
const chatReply = await sendChat([], { adapterId:'selftest-chat' });
ok('sendChat 使用真实适配器对象（不被 listChatAdapters 的浅拷贝破坏）',
  chatListed && chatReply === 'OK', `listed=${chatListed} reply=${chatReply}`);

// ---------------------------------------------------------------- 汇总
sec('汇总');
console.log(`通过 ${pass}，失败 ${fail}`);
if (fail) { console.log('失败项：', fails.join(' / ')); process.exit(1); }
console.log('ALL PASS');
