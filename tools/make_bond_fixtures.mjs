// make_bond_fixtures.mjs -- 生成「键级显示」验证文件集到 atest/_tmp/
//
// 用法：node tools/make_bond_fixtures.mjs
//
// 所有分子用**真实键长**构造（苯 C–C 1.398 / C–H 1.086、乙烯 C=C 1.339、
// 乙炔 C≡C 1.203、羰基 C=O 1.222 …），这样「多键级（基于距离）」才能按
// GaussView 判据正确分档。生成的文件与预期结果见 atest/_tmp/BOND_FIXTURES.md。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', 'atest', '_tmp');
fs.mkdirSync(OUT, { recursive: true });

import { polyacene, naphthaleneKekule, biphenyl, sixRingWithN, fiveRingWithNH, cyclohexane,
  overValentC, tropylium } from './geom_fixtures.mjs';

const R = 1.398;          // 苯环 C–C
const RH = 2.484;         // 苯环 C–H 距离（C 半径处 1.398 + 1.086）

/** 苯：D6h，C 在半径 1.398，H 沿同一方向再伸 1.086 */
function benzene() {
  const atoms = [];
  for (let k = 0; k < 6; k++) {
    const t = k * Math.PI / 3;
    atoms.push({ el: 'C', xyz: [R * Math.cos(t), R * Math.sin(t), 0] });
  }
  for (let k = 0; k < 6; k++) {
    const t = k * Math.PI / 3;
    atoms.push({ el: 'H', xyz: [RH * Math.cos(t), RH * Math.sin(t), 0] });
  }
  // 环键 0-1-2-3-4-5-0；C–H 为 k → k+6
  const bonds = [];
  for (let k = 0; k < 6; k++) bonds.push({ i: k, j: (k + 1) % 6, order: k % 2 === 0 ? 2 : 1 });
  for (let k = 0; k < 6; k++) bonds.push({ i: k, j: k + 6, order: 1 });
  return { atoms, bonds };
}

/** 乙烯：C=C 1.339，C–H 1.086，平面 */
function ethylene() {
  const h = 1.339 / 2;
  const c = Math.cos(Math.PI / 3) * 1.086, s = Math.sin(Math.PI / 3) * 1.086;
  const atoms = [
    { el: 'C', xyz: [-h, 0, 0] }, { el: 'C', xyz: [h, 0, 0] },
    { el: 'H', xyz: [-h - c, s, 0] }, { el: 'H', xyz: [-h - c, -s, 0] },
    { el: 'H', xyz: [h + c, s, 0] }, { el: 'H', xyz: [h + c, -s, 0] },
  ];
  const bonds = [
    { i: 0, j: 1, order: 2 },
    { i: 0, j: 2, order: 1 }, { i: 0, j: 3, order: 1 },
    { i: 1, j: 4, order: 1 }, { i: 1, j: 5, order: 1 },
  ];
  return { atoms, bonds };
}

/** 乙炔：C≡C 1.203，C–H 1.063，线性 */
function ethyne() {
  const hc = 1.203 / 2, hh = hc + 1.063;
  const atoms = [
    { el: 'C', xyz: [-hc, 0, 0] }, { el: 'C', xyz: [hc, 0, 0] },
    { el: 'H', xyz: [-hh, 0, 0] }, { el: 'H', xyz: [hh, 0, 0] },
  ];
  const bonds = [{ i: 0, j: 1, order: 3 }, { i: 0, j: 2, order: 1 }, { i: 1, j: 3, order: 1 }];
  return { atoms, bonds };
}

/** 丙酮：C=O 1.222、C–C 1.507、C–H 1.090（验证酮羰基与价态裁剪） */
function acetone() {
  const cc = 1.507, co = 1.222, ch = 1.090;
  const ang = 109.5 * Math.PI / 180;
  const atoms = [
    { el: 'C', xyz: [0, 0, 0] },                                  // 羰基碳
    { el: 'O', xyz: [0, co, 0] },                                 // 羰基氧（+y）
    { el: 'C', xyz: [-cc, -0.35, 0] },                            // 甲基 1
    { el: 'C', xyz: [cc, -0.35, 0] },                             // 甲基 2
  ];
  // 两个甲基各 3 个 H，绕 C–C 轴展开
  for (const [cx, dir] of [[-cc, -1], [cc, 1]]) {
    for (let k = 0; k < 3; k++) {
      const phi = k * 2 * Math.PI / 3;
      atoms.push({ el: 'H', xyz: [cx + dir * ch * Math.cos(ang), -0.35 + ch * Math.sin(ang) * Math.cos(phi), ch * Math.sin(ang) * Math.sin(phi)] });
    }
  }
  const bonds = [
    { i: 0, j: 1, order: 2 },                    // C=O
    { i: 0, j: 2, order: 1 }, { i: 0, j: 3, order: 1 },
  ];
  for (let k = 4; k <= 9; k++) bonds.push({ i: k <= 6 ? 2 : 3, j: k, order: 1 });
  return { atoms, bonds };
}

/** 甲基自由基 ·CH3：C 只有 3 根 C–H（价态 3 → 应报「价态不足」） */
function methylRadical() {
  const atoms = [{ el: 'C', xyz: [0, 0, 0] }];
  for (let k = 0; k < 3; k++) {
    const t = k * 2 * Math.PI / 3;
    atoms.push({ el: 'H', xyz: [1.079 * Math.cos(t), 1.079 * Math.sin(t), 0] });
  }
  const bonds = [0, 1, 2].map(k => ({ i: 0, j: k + 1, order: 1 }));
  return { atoms, bonds };
}

// ---------------------------------------------------------------- 写出各格式

/** MDL V2000 */
function mdlV2000(name, mol, comment = '') {
  const { atoms, bonds } = mol;
  const L = [];
  L.push(name, '  viewer-fixture', comment || '');
  L.push(`${String(atoms.length).padStart(3)}${String(bonds.length).padStart(3)}  0  0  0  0            999 V2000`);
  for (const a of atoms) {
    L.push(`${a.xyz[0].toFixed(4).padStart(10)}${a.xyz[1].toFixed(4).padStart(10)}${a.xyz[2].toFixed(4).padStart(10)} ${a.el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
  }
  for (const b of bonds) {
    L.push(`${String(b.i + 1).padStart(3)}${String(b.j + 1).padStart(3)}${String(b.order).padStart(3)}  0  0  0  0`);
  }
  L.push('M  END');
  return L.join('\n') + '\n';
}

/** MDL V3000 */
function mdlV3000(name, mol) {
  const { atoms, bonds } = mol;
  const L = ['', `  viewer-${name}`, ''];
  L.push('  0  0  0     0  0              0 V3000');
  L.push('M  V30 BEGIN CTAB');
  L.push(`M  V30 COUNTS ${atoms.length} ${bonds.length} 0 0 0`);
  L.push('M  V30 BEGIN ATOM');
  atoms.forEach((a, k) => L.push(`M  V30 ${k + 1} ${a.el} ${a.xyz[0].toFixed(6)} ${a.xyz[1].toFixed(6)} ${a.xyz[2].toFixed(6)} 0`));
  L.push('M  V30 END ATOM');
  L.push('M  V30 BEGIN BOND');
  bonds.forEach((b, k) => L.push(`M  V30 ${k + 1} ${b.order} ${b.i + 1} ${b.j + 1}`));
  L.push('M  V30 END BOND');
  L.push('M  V30 END CTAB');
  L.push('M  END');
  return L.join('\n') + '\n';
}

/** Tripos MOL2（芳香环用 ar 类型） */
function mol2(name, mol, aromaticRing = false) {
  const { atoms, bonds } = mol;
  // aromaticRing = true 时：环键里带 ar 标记的（或前 6 个原子之间的键）写成 ar
  const isAr = (b) => (b.ar === true) || (aromaticRing && b.i < 6 && b.j < 6);
  const arAtom = new Uint8Array(atoms.length);
  for (const b of bonds) if (isAr(b)) { arAtom[b.i] = 1; arAtom[b.j] = 1; }
  const L = ['@<TRIPOS>MOLECULE', name, `${atoms.length} ${bonds.length} 0 0 0`, 'SMALL', 'NO_CHARGES', ''];
  L.push('@<TRIPOS>ATOM');
  atoms.forEach((a, k) => {
    const t = a.el === 'C' ? (arAtom[k] ? 'C.ar' : 'C.3')
      : a.el === 'N' ? (arAtom[k] ? 'N.ar' : 'N.3')
      : a.el === 'O' ? 'O.2' : 'H';
    L.push(`${k + 1} ${a.el}${k + 1} ${a.xyz[0].toFixed(4)} ${a.xyz[1].toFixed(4)} ${a.xyz[2].toFixed(4)} ${t} 1 UNL1 0.0000`);
  });
  L.push('@<TRIPOS>BOND');
  bonds.forEach((b, k) => {
    const ty = isAr(b) ? 'ar' : (b.order === 3 ? '3' : b.order === 2 ? '2' : '1');
    L.push(`${k + 1} ${b.i + 1} ${b.j + 1} ${ty}`);
  });
  return L.join('\n') + '\n';
}

/** XYZ（只有坐标，没有任何键信息） */
function xyz(mol, comment = 'no bond info') {
  const L = [String(mol.atoms.length), comment];
  for (const a of mol.atoms) L.push(`${a.el} ${a.xyz[0].toFixed(6)} ${a.xyz[1].toFixed(6)} ${a.xyz[2].toFixed(6)}`);
  return L.join('\n') + '\n';
}

/** PDB 原子行 + CONECT */
function pdb(mol, conectRows) {
  const L = [`REMARK   viewer fixture: ${conectRows.length} CONECT rows`];
  mol.atoms.forEach((a, k) => {
    const ser = String(k + 1).padStart(5);
    const x = a.xyz[0].toFixed(3).padStart(8), y = a.xyz[1].toFixed(3).padStart(8), z = a.xyz[2].toFixed(3).padStart(8);
    L.push(`HETATM${ser} ${a.el.padEnd(3)} UNL     1    ${x}${y}${z}  1.00  0.00          ${a.el}`);
  });
  for (const row of conectRows) L.push('CONECT' + row.map(n => String(n).padStart(5)).join(''));
  L.push('END');
  return L.join('\n') + '\n';
}

/** 标准 CONECT：每条键双向各写一次（符合 wwPDB 冗余规定，不携带键级） */
function standardConects(mol) {
  const rows = [];
  for (const b of mol.bonds) {
    rows.push([b.i + 1, b.j + 1]);
    rows.push([b.j + 1, b.i + 1]);
  }
  return rows;
}

/** 非标准 (b)：指定键把 target 在同一条记录里重复，表示多键 */
function repeatConects(mol, multiPairs) {
  const map = new Map();      // serial -> targets[]
  const key = (a, b) => `${a},${b}`;
  const mult = new Map();
  for (const [i, j] of multiPairs) { mult.set(key(i + 1, j + 1), 2); mult.set(key(j + 1, i + 1), 2); }
  for (const b of mol.bonds) {
    const a = b.i + 1, c = b.j + 1;
    if (!map.has(a)) map.set(a, []);
    if (!map.has(c)) map.set(c, []);
    map.get(a).push(c);
    map.get(c).push(a);
    const m = mult.get(key(a, c)) || 1;
    for (let k = 1; k < m; k++) map.get(a).push(c);   // 同一行重复 target
  }
  const rows = [];
  for (const [src, ts] of map) rows.push([src, ...ts.sort((x, y) => x - y)]);
  rows.sort((x, y) => x[0] - y[0]);
  return rows;
}

/** CIF：带 _geom_bond_multiplicity 的显式键级 */
function cif() {
  return [
    'data_bond_fixture',
    '_cell_length_a 10.0', '_cell_length_b 10.0', '_cell_length_c 10.0',
    '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
    'loop_',
    '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
    'C1 0.100 0.100 0.100',
    'C2 0.220 0.100 0.100',
    'O1 0.340 0.100 0.100',
    'loop_',
    '_geom_bond_atom_site_label_1', '_geom_bond_atom_site_label_2', '_geom_bond_multiplicity',
    'C1 C2 2',
    'C2 O1 3',
  ].join('\n') + '\n';
}

// ---------------------------------------------------------------- 文件清单
const files = {
  // 1) MDL V2000：苯（3 单 + 3 双）+ 丙酮（C=O 双键）各一个
  'bond_benzene_v2000.mol': mdlV2000('benzene (Kekule)', benzene(), '3 alternating C=C'),
  'bond_acetone_v2000.mol': mdlV2000('acetone', acetone(), 'C=O double bond'),
  'bond_ethyne_v2000.mol': mdlV2000('ethyne', ethyne(), 'C#C triple bond'),

  // 2) MDL V3000：苯（走 V3000 解析路径）
  'bond_benzene_v3000.mol': mdlV3000('benzene_v3000', benzene()),

  // 3) MOL2：苯用 ar 芳香键类型
  'bond_benzene_ar.mol2': mol2('benzene_aromatic', benzene(), true),
  'bond_ethylene.mol2': mol2('ethylene', ethylene(), false),

  // 4) 标准 PDB：CONECT 只有连接、双向冗余 → 不应出现多键
  'bond_benzene_standard.pdb': pdb(benzene(), standardConects(benzene())),

  // 5) 非标准 (b)：乙烯的 C=C 用「同一行重复 target」表示
  'bond_ethylene_repeat_conect.pdb': pdb(ethylene(), repeatConects(ethylene(), [[0, 1]])),

  // 6) 无任何键信息的 XYZ：靠距离推断
  'bond_benzene_noinfo.xyz': xyz(benzene(), 'benzene, coordinates only'),
  'bond_acetone_noinfo.xyz': xyz(acetone(), 'acetone, coordinates only'),

  // 7) CIF：显式 multiplicity 2 / 3
  'bond_multiplicity.cif': cif(),

  // 8) 自由基：应报「价态不足」
  'bond_methyl_radical.xyz': xyz(methylRadical(), 'methyl radical (valence under)'),

  // 9) 稠环 / 多苯环：验证芳香环识别 + Kekulé 交替（只有坐标，走「基于距离」档）
  'bond_naphthalene.xyz': xyz(polyacene(2), 'naphthalene, ideal geometry (all C-C 1.40)'),
  'bond_anthracene.xyz': xyz(polyacene(3), 'anthracene, ideal geometry (all C-C 1.40)'),
  'bond_tetracene.xyz': xyz(polyacene(4), 'tetracene, ideal geometry (all C-C 1.40)'),
  'bond_biphenyl.xyz': xyz(biphenyl(), 'biphenyl, rings linked by 1.48 A single bond'),
  'bond_pyridine.xyz': xyz(sixRingWithN(), 'pyridine (6-ring with N)'),
  'bond_pyrrole.xyz': xyz(fiveRingWithNH(), 'pyrrole (5-ring with N-H)'),
  'bond_tropylium.xyz': xyz(tropylium(), 'tropylium C7H7+ (7-membered aromatic ring)'),
  'bond_cyclohexane.xyz': xyz(cyclohexane(), 'cyclohexane control: no aromatic ring'),

  // 10) 萘的 MOL2（文件明确标 ar）+ MDL（文件明确标 Kekulé 交替双键）
  'bond_naphthalene_ar.mol2': mol2('naphthalene_aromatic', polyacene(2)),
  'bond_naphthalene_v2000.mol': mdlV2000('naphthalene (Kekule)', naphthaleneKekule(),
    '5 alternating C=C written in file'),

  // 11) 价态约束的对照：中心碳连 3 根 1.35 Å 短键 → 关掉价态约束会变成 6 价
  'bond_overvalence.xyz': xyz(overValentC(), 'central C with three 1.35 A bonds (valence-cap demo)'),
};

for (const [n, t] of Object.entries(files)) fs.writeFileSync(path.join(OUT, n), t);

// ---------------------------------------------------------------- 预期说明
const doc = `# 键级显示验证文件集（atest/_tmp）

由 \`node tools/make_bond_fixtures.mjs\` 生成，全部用**真实/理想化键长**构造。
三档含义：「全单键」= 第 1 档；「多键级（基于文件）」= 第 2 档；「多键级（基于距离）」= 第 3 档。

## 三档语义（2026-11-13 收紧）

| 档位 | 有键级记录（MDL/MOL2/CIF、PDB 重复 CONECT） | 只有连接（标准 PDB、MS xsd·xtd） | 什么都没有（xyz/cube/crd） |
|---|---|---|---|
| 全单键 | 全单实线 | 全单实线 | 全单实线 |
| **基于文件** | **用文件的键级/键型** | **沿用文件连接，只按距离判键级** | **全单键（不再推断）** |
| 基于距离 | 忽略文件，重判连接+键级 | 同左 | 同左 |

> 「基于文件」在完全没有键信息的文件上**不做任何推断** —— 这一档的语义就是「文件说什么就画什么」。
> 想看推断请切「基于距离」。状态栏会写明 \`文件无键信息（全单键）\`。

## 芳香键：一实一虚 ⇄ Kekulé（GUI 开关「芳香键(一实一虚)」）

- **开**（默认）：芳香环画成「**环的实线轮廓 + 环内一圈虚线**」—— 实线留在键轴上（不偏移），
  虚线朝**环内侧**偏移 1.15 × 多键间距，比实线更细（0.55×）、虚线段更长。
  稠环的**共用边两侧都属于环内**，所以两侧各画一条内圈虚线。
  （早期版本是两股对称偏 ±sep/2，偏移方向只由 perp 的正负决定、与环内外无关 →
  同一张图里有的虚线跑到环外。现在由 ringDirs() 用环心方向定符号。）
- **关**：Kekulé 化成交替的单/双键。分配用**最大匹配**（二部图 Kuhn 增广路；含 5 元奇数环时退化为按键长贪心），
  因此天然满足「**没有任何两根双键共用一个原子**」= 交替正确。
- 芳香环的两条来源：① 文件明确标芳香（MOL2 的 \`ar\`、CIF 的 \`_geom_bond_type A\`）；
  ② 「基于距离」档在**共轭候选子图**上找 **5/6/7 元**闭合环，并且要过三道判据：
  **距离**（环上每根键 d ≤ 共价半径和，放宽以容纳力场变形）+ **近平面**（最大偏离 < 0.25 Å）
  + **配位数/价态**（sp³ 碳 4 根 σ 键不可能参与 π 体系；N/P ≤3、O/S ≤2 可用孤对）。

## 芳香 / 稠环验证集

| 文件 | 体系 | 环数 | 环上键 | 一实一虚 | Kekulé 双键 |
|---|---|---|---|---|---|
| \`bond_benzene_noinfo.xyz\` | 苯 C6H6 | 1 | 6 | 6 根 | **3**（交替） |
| \`bond_naphthalene.xyz\` | 萘 C10H8（并苯 n=2） | 2 | 11 | 11 根 | **5** |
| \`bond_anthracene.xyz\` | 蒽 C14H10（n=3） | 3 | 16 | 16 根 | **7** |
| \`bond_tetracene.xyz\` | 并四苯 C18H12（n=4） | 4 | 21 | 21 根 | **9** |
| \`bond_biphenyl.xyz\` | 联苯 C12H10（两环由 1.48 Å 单键相连） | 2 | 12 | 12 根 | **6**（每环 3 根，桥键保持单键） |
| \`bond_pyridine.xyz\` | 吡啶 C5H5N（六元含 N） | 1 | 6 | 6 根 | **3** |
| \`bond_pyrrole.xyz\` | 吡咯 C4H5N（五元含 N–H） | 1 | 5 | 5 根 | **2**（N 已 3 价，落单） |
| \`bond_tropylium.xyz\` | 䓬鎓 C7H7⁺（七元芳环） | 1 | 7 | 7 根 | **3** |
| \`bond_cyclohexane.xyz\` | 环己烷（对照） | 0 | 0 | — | **0** |
| \`bond_naphthalene_ar.mol2\` | 萘，文件标 \`ar\` | 2 | 11 | 文件 aromatic | 5（关闭芳香显示后） |
| \`bond_naphthalene_v2000.mol\` | 萘，文件写死 5 根双键 | 2 | 11 | —（文件是 Kekulé） | 5（原样） |

稠环用**全部等长**的理想几何（C–C 1.40 Å）是刻意的：键长完全相等时，交替只能靠图论决定，
比真实分子（萘 1.36/1.40/1.42）更能暴露匹配算法的缺陷 —— 早期贪心实现在这里只给出蒽 6 根、并四苯 7 根双键。

## 单键 / 多键 / 特殊约定

| 文件 | 构造要点 | 全单键 | 多键级（基于文件） | 多键级（基于距离） |
|---|---|---|---|---|
| \`bond_benzene_v2000.mol\` | MDL V2000，苯环交替 3 双键 + 6 C–H | 12 单 | **3 双键** | 6 根芳香键 |
| \`bond_benzene_v3000.mol\` | MDL V3000，同上 | 12 单 | **3 双键** | 6 根芳香键 |
| \`bond_acetone_v2000.mol\` | C=O 1.222 Å | 10 单 | **1 双键** | 1 双键 |
| \`bond_ethyne_v2000.mol\` | C≡C 1.203 Å | 3 单 | **1 三键** | 1 三键 |
| \`bond_benzene_ar.mol2\` | MOL2，环键 \`ar\` | 12 单 | **6 根芳香键** | 6 根芳香键 |
| \`bond_ethylene.mol2\` | MOL2，C=C 1.339 Å | 5 单 | **1 双键** | 1 双键 |
| \`bond_benzene_standard.pdb\` | 标准 CONECT，双向冗余、**无键级** | 12 单 | **6 根芳香键**（沿用文件连接 + 距离判键级，并提示 PDB 不含键级） | 6 根芳香键 |
| \`bond_ethylene_repeat_conect.pdb\` | 非标准：同一 CONECT 行重复 target 表示 C=C | 5 单 | **1 双键** + 告警 | 1 双键 |
| \`bond_benzene_noinfo.xyz\` | 只有坐标 | 12 单 | **12 单（不推断）** | 6 根芳香键 |
| \`bond_acetone_noinfo.xyz\` | 只有坐标 | 10 单 | **10 单（不推断）** | 1 双键 |
| \`bond_multiplicity.cif\` | \`_geom_bond_multiplicity\` = 2 / 3（几何上不可能同时成立，专门暴露价态裁剪） | 2 单 | **1 双键 + 1 三键**（信文件） | 重判后 C2 超价 → 一根降单键 |
| \`bond_methyl_radical.xyz\` | ·CH₃（碳只有 3 根键） | 3 单 | **3 单（不推断）** | 3 单 + 提示「1 个原子价态不足」 |
| \`bond_overvalence.xyz\` | 中心碳连 **3 根 1.35 Å** 短键（价态约束的对照） | 9 单 | 9 单（不推断） | **开约束：1 双 + 2 单（中心碳 4 价）**；关约束：3 双（中心碳 **6 价**，不可能） |

## 多键粗细

双键每股半径 = 单键 × 0.78，三键 × 0.62 —— 两股并排总宽接近单键的 1.6 倍，不会糊成一根粗棒。
「多键间距(×棍粗)」改两股中心距，**默认 2.8**（棍半径 0.13 → 两股中心距 0.364 Å，正面看能明显分开；
早期 2.2 时两股几乎贴合，双键看起来像一根粗棒）。

## 价态约束键级（**恒开，不是显示选项**）

调研结论（详见 \`src/geom/bond_order.js\` 文件头）：**凡是真正判定键级的工具都用价态做硬约束** ——
GaussView「fill any remaining multiple bond valences」、OpenBabel/Avogadro \`PerceiveBondOrders\`
（Sayle《Bond Age》流程）、OEChem \`OEPerceiveBondOrders\`、xyz2mol / RDKit \`DetermineBonds\`
（「枚举可能价态、强制标准价态约束」）。唯一「不考虑价态」的 Jmol 从几何**根本不判多重键**。
所以本项目：**连接纯距离（同 Jmol），价态只约束键级升级**（否则会出现甲烷碳 5 价、一个碳三根双键）。

- 自由基（·CH₃）：少 1 价 → 不会硬凑双键，状态栏提示「N 个原子价态不足」；
- 离子按中性价态算 → 可能少判；超价（SF₆、PCl₅）会被压成单键；
- 需要纯距离结果（调试）：\`__viewer.bondOrder.perceive(atoms, { valenceCap: false })\`
  或 \`applyBondOrderMode(..., { valenceCap: false })\`；界面上没有这个开关。
- **芳香环上的原子不做价态体检**：芳香键是离域键，按 1 或 1.5 折算都不与典型价态可比
  （苯环碳按 1 算是 3 → 误报不足；萘桥头碳按 1.5 算是 4.5 → 误报超价）。

## 回归夹具

\`System_27.xtd\` / \`System_27.bmp\` 是为 \`tools/regress_wrap_perf.mjs\` 保留的真实 MS 夹具，
不属于键级验证集。原 atest 其余内容已备份到 \`C:/tmp/atest-backup-2026-11-13/\`。
`;
fs.writeFileSync(path.join(OUT, 'BOND_FIXTURES.md'), doc);

console.log(`已生成 ${Object.keys(files).length} 个验证文件 + BOND_FIXTURES.md → ${OUT}`);
for (const n of Object.keys(files)) console.log('  ', n);
