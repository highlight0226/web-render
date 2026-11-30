// verify_pointgroup_files.mjs -- 用 atest/pointgroup 下的真实结构文件验证点群判定
//
// 目录约定：atest/pointgroup/<name>.xyz  （XYZ 格式；元素符号 + x y z）
// 每个文件对应的**期望点群**写在 EXPECT 表里；新增分子时同步登记。
// 这些文件来自 RCSB 理想配体几何（BNZ/HOH/NH3/CO2）与本项目按标准几何构造的高对称分子，
// 见 atest/pointgroup/README.md。
//
// 用法：node tools/verify_pointgroup_files.mjs

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePointGroup } from '../src/geom/point_group.js';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'atest/pointgroup');

// 元素符号 → 原子序数（覆盖常见元素；未知记 0，判定时按同元素处理）
const Z = {
  H:1, He:2, Li:3, Be:4, B:5, C:6, N:7, O:8, F:9, Ne:10,
  Na:11, Mg:12, Al:13, Si:14, P:15, S:16, Cl:17, Ar:18, K:19, Ca:20,
  Ti:22, V:23, Cr:24, Mn:25, Fe:26, Co:27, Ni:28, Cu:29, Zn:30,
  Br:35, Mo:42, I:53,
};

/** 期望点群表：文件名（不含 .xyz）→ { group, note } */
const EXPECT = {
  benzene_C6H6: { group: 'D6h', note: '苯环 + H，平面六方' },
  water_H2O:    { group: 'C2v', note: '水，弯曲' },
  ammonia_NH3:  { group: 'C3v', note: '氨，三角锥' },
  CO2:          { group: 'D∞h', note: '直线对称（同核线性）' },
  methane_CH4:  { group: 'Td',  note: '正四面体' },
  SF6:          { group: 'Oh',  note: '正八面体' },
  BF3:          { group: 'D3h', note: '平面三方' },
  PCl5:         { group: 'D3h', note: '三角双锥' },
  cubane_C8H8:  { group: 'Oh',  note: '立方烷' },
  ethane_staggered_C2H6: { group: 'D3d', note: '乙烷交叉式' },
  ferrocene_D5d: { group: 'D5d', note: '二茂铁交错式（夹心）' },
  C60:          { group: 'Ih',  note: '富勒烯' },
};

function readXYZ(path) {
  const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/);
  const n = Number(lines[0]);
  if (!Number.isFinite(n) || n < 1) return null;
  const atoms = [];
  for (let i = 0; i < n; i++) {
    const p = (lines[2 + i] || '').trim().split(/\s+/);
    if (p.length < 4) return null;
    atoms.push({ Z: Z[p[0]] ?? 0, xyz: [Number(p[1]), Number(p[2]), Number(p[3])] });
  }
  return atoms;
}

if (!existsSync(DIR)) {
  console.error(`FAIL：${DIR} 不存在（夹具缺失，不能算通过）`);
  process.exit(2);
}

let pass = 0, fail = 0;
const files = readdirSync(DIR).filter(f => f.toLowerCase().endsWith('.xyz')).sort();
for (const f of files) {
  const name = f.replace(/\.xyz$/i, '');
  const exp = EXPECT[name];
  const atoms = readXYZ(path.join(DIR, f));
  if (!atoms) { console.log(`FAIL  ${name}（无法解析）`); fail++; continue; }
  // 大体系（C60 60 原子）按原子数收紧容差（GUI 固定 0.1，本脚本对 >40 原子用 0.08）
  const tol = atoms.length > 40 ? 0.08 : 0.1;
  const r = analyzePointGroup(atoms, { tolerance: tol, maxN: 12 });
  const got = r ? r.schoenflies : 'null';
  if (!exp) { console.log(`FAIL  ${name.padEnd(22)} 未登记期望值（got=${got}）`); fail++; continue; }
  const ok = got === exp.group;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(22)} got=${String(got).padEnd(6)} want=${exp.group.padEnd(6)} ops=${r?.nOps ?? '-'}  ${exp.note}`);
}

for (const name of Object.keys(EXPECT)) {
  if (!files.includes(`${name}.xyz`) && !files.includes(`${name}.XYZ`)) {
    console.log(`FAIL  ${name.padEnd(22)} 期望夹具缺失`); fail++;
  }
}
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 2 : 0);
