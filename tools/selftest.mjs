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
import { readCubeAuto, sniffCube, extOf, volStats } from '../src/io/cube_reader.js';
import { detectBonds } from '../src/geom/bonds.js';
import { encodeTIFF } from '../src/io/image_codec.js';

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

// ---------------------------------------------------------------- 汇总
sec('汇总');
console.log(`通过 ${pass}，失败 ${fail}`);
if (fail) { console.log('失败项：', fails.join(' / ')); process.exit(1); }
console.log('ALL PASS');
