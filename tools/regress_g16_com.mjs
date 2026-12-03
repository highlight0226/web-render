// regress_g16_com.mjs -- G16 自带测试输入（atest/com/*.com，1156 个真实文件）全量解析回归
//
// 目的：gjf_reader 每次改动后确认「不扣原子、不错坐标、不误判边界」。
// 与 selftest 里的批量冒烟互补：这里做**交叉校验**，selftest 只统计成功率。
//
// 检查项：
//   1. 解析成功 / 无坐标正确拒绝 / 失败 三分类；
//   2. 原子数交叉校验：解析出的原子数 == 文件坐标区合法原子行数（防「扣原子」）；
//   3. 坐标数值比对：Cartesian 文件逐字段与原文一致（含 units=bohr 缩放）；
//   4. 键长合理性：距离判据下不得出现 >3.2 Å 的“键”；
//   5. 重合检查：不同原子间距 <0.3 Å 需人工确认（dummy/扫描起点属正常）。
//
// 用法：node tools/regress_g16_com.mjs [--verbose]
// 退出码：0 全过；2 有失败项。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sniffGJF, readGJF } from '../src/io/gjf_reader.js';
import { detectBonds } from '../src/geom/bonds.js';

const VERBOSE = process.argv.includes('--verbose');
const here = path.dirname(fileURLToPath(import.meta.url));
const comDir = path.join(here, '..', 'atest', 'com');

if (!fs.existsSync(comDir)) {
  console.log('SKIP  缺少夹具目录 atest/com/（G16 测试输入，不入库）');
  process.exit(0);
}

/** 与 gjf_reader 同款分词（括号内逗号不拆） */
function splitGJF(s) {
  const out = []; let cur = '', depth = 0;
  for (const ch of String(s).trim()) {
    if (ch === '(') { depth++; cur += ch; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); cur += ch; continue; }
    if (depth === 0 && /[\s,;]/.test(ch)) { if (cur) { out.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
const isAtomTok = (t) => {
  if (!t) return false;
  if (t === '-') return true;
  if (/^tv$/i.test(t)) return false;
  if (/^\d+$/.test(t)) return +t >= 1 && +t <= 118;
  return /^[A-Za-z]/.test(t);
};

/** 数文件坐标区的合法原子行数（电荷自旋行后、第一个空行/变量段前） */
function countCoordRows(lines) {
  let ci = -1;
  for (let i = 0; i < Math.min(lines.length, 80); i++) {
    if (/^[+-]?\d+(?:\s*[, ]\s*[+-]?\d+){1,31}$/.test(lines[i].trim())) { ci = i; break; }
  }
  if (ci < 0) return -1;
  let n = 0;
  for (let i = ci + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) break;
    if (/^%|^#|^--|^\$\$/.test(t)) break;
    if (t.startsWith('!')) continue;
    if (/^(Variables?|Constants?)\s*:?\s*$/i.test(t)) break;
    const p = splitGJF(t);
    if (/^tv$/i.test(p[0])) continue;
    if (isAtomTok(p[0])) n++;
    else break;
  }
  return n;
}

const files = fs.readdirSync(comDir).filter(f => /\.com$/i.test(f)).sort();
const st = {
  total: files.length, ok: 0, noGeom: 0, failed: 0,
  rejects: {}, failures: [], atomMismatch: [], coordMismatch: [], longBonds: [], overlaps: [],
  cart: 0, zmat: 0, oniom: 0, withConn: 0, totalAtoms: 0, maxAtoms: { n: 0, f: '' },
};

for (const f of files) {
  let txt;
  try { txt = fs.readFileSync(path.join(comDir, f), 'utf8'); }
  catch (e) { st.failed++; st.failures.push(`${f}: READ ${e.message}`); continue; }

  const sn = sniffGJF(txt);
  if (!sn.ok) {
    const r = sn.reason || 'unknown';
    const key = /ModelA|ModelB/i.test(r) ? 'Geom=ModelA/B'
      : /checkpoint/i.test(r) ? 'Geom=Check/AllCheck'
      : /Restart 作业/.test(r) ? 'Restart'
      : /没有坐标行/.test(r) ? '无坐标行'
      : '其他';
    st.rejects[key] = (st.rejects[key] || 0) + 1;
    st.noGeom++;
    if (key === '其他') st.failures.push(`${f}: 未归类拒绝 — ${r}`);
    continue;
  }

  let r;
  try { r = readGJF(txt, f); }
  catch (e) { st.failed++; st.failures.push(`${f}: ${e.message}`); continue; }
  if (!r.atoms || !r.atoms.length) { st.failed++; st.failures.push(`${f}: 空结构`); continue; }
  if (r.atoms.some(a => !a.xyz || a.xyz.length !== 3 || !a.xyz.every(Number.isFinite))) {
    st.failed++; st.failures.push(`${f}: 坐标含非法值`); continue;
  }

  st.ok++;
  st.totalAtoms += r.atoms.length;
  if (r.atoms.length > st.maxAtoms.n) st.maxAtoms = { n: r.atoms.length, f };
  if (r.gaussian.oniom) st.oniom++;
  if (r.bonds) st.withConn++;
  if (r.gaussian.cartesian) st.cart++; else st.zmat++;

  // 2) 原子数交叉校验
  const expect = countCoordRows(txt.split(/\r?\n/));
  if (expect >= 0 && expect !== r.atoms.length) {
    st.atomMismatch.push(`${f}: parsed ${r.atoms.length} vs file ${expect}`);
  }

  // 3) 坐标数值比对（仅纯 4 字段 Cartesian 行）
  if (r.gaussian.cartesian) {
    const lines = txt.split(/\r?\n/);
    let ci = -1;
    for (let i = 0; i < Math.min(lines.length, 80); i++) {
      if (/^[+-]?\d+(?:\s*[, ]\s*[+-]?\d+){1,31}$/.test(lines[i].trim())) { ci = i; break; }
    }
    if (ci >= 0) {
      const scale = r.gaussian.unitsBohr ? 0.529177210903 : 1;
      let k = 0;
      for (let i = ci + 1; i < lines.length && k < r.atoms.length; i++) {
        const t = lines[i].trim();
        if (!t) break;
        if (/^%|^#|^--/.test(t)) break;
        if (t.startsWith('!')) continue;
        const p = splitGJF(t);
        if (!isAtomTok(p[0])) break;
        if (p.length === 4) {
          const want = [1, 2, 3].map(c => parseFloat(p[c].replace(/[Dd]/, 'E')) * scale);
          if (want.every(Number.isFinite)) {
            const got = r.atoms[k].xyz;
            if (want.some((v, c) => Math.abs(v - got[c]) > 1e-4)) {
              st.coordMismatch.push(`${f}: 原子 ${k + 1} 原文 ${want.join(',')} vs 解析 ${got.join(',')}`);
            }
          }
        }
        k++;
      }
    }
  }

  // 4) 键长合理性
  const bonds = detectBonds(r.atoms);
  for (const [i, j] of bonds) {
    const a = r.atoms[i].xyz, b = r.atoms[j].xyz;
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (d > 3.2) { st.longBonds.push(`${f}: ${i + 1}-${j + 1} = ${d.toFixed(2)} Å`); break; }
  }

  // 5) 重合检查
  let overlapHit = false;
  for (let i = 0; i < r.atoms.length && !overlapHit; i++) {
    for (let j = i + 1; j < r.atoms.length; j++) {
      const a = r.atoms[i].xyz, b = r.atoms[j].xyz;
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.3) {
        st.overlaps.push(`${f}: ${i + 1}-${j + 1}`);
        overlapHit = true; break;
      }
    }
  }
}

const pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '—';
const line = (ok, name, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  —  ' + detail : ''}`);
  return ok;
};

console.log('════════ G16 自带测试输入全量解析回归 ════════');
console.log(`文件总数 ${st.total}  成功 ${st.ok} (${pct(st.ok, st.total)})  无坐标 ${st.noGeom}  失败 ${st.failed}`);
console.log(`构成：Cartesian ${st.cart} · Z-matrix ${st.zmat} · ONIOM ${st.oniom} · 含连接表 ${st.withConn}`);
console.log(`原子总计 ${st.totalAtoms}，最大 ${st.maxAtoms.n} (${st.maxAtoms.f})`);
console.log('拒绝分类：' + Object.entries(st.rejects).map(([k, v]) => `${k} ${v}`).join(' · '));
console.log('');

let pass = 0, total = 0;
const T = (ok, name, detail) => { total++; if (line(ok, name, detail)) pass++; };

T(st.failed === 0, '无解析失败', st.failed ? st.failures.slice(0, 5).join(' | ') : `${st.ok} 成功`);
T(st.ok >= 880, '成功数 ≥ 880（真实可解析文件全覆盖）', `got ${st.ok}`);
T(!st.rejects['其他'], '无未归类的拒绝原因', JSON.stringify(st.rejects));
T(st.atomMismatch.length === 0, '原子数交叉校验：解析数 == 文件坐标行数',
  st.atomMismatch.length ? st.atomMismatch.slice(0, 5).join(' | ') : '全部一致');
T(st.coordMismatch.length === 0, 'Cartesian 坐标数值与原文一致',
  st.coordMismatch.length ? st.coordMismatch.slice(0, 5).join(' | ') : `比对 ${st.cart} 个文件`);
T(st.longBonds.length === 0, '无超长“键”（>3.2 Å）',
  st.longBonds.length ? st.longBonds.slice(0, 5).join(' | ') : '全部合理');

console.log('');
if (st.overlaps.length) {
  console.log(`⚠ 原子重合 <0.3 Å：${st.overlaps.length} 个（dummy 原子 / 扫描起点属正常，需人工确认）`);
  if (VERBOSE) for (const o of st.overlaps) console.log('  ' + o);
}
if (st.failures.length) {
  console.log('失败明细：');
  for (const x of st.failures) console.log('  ' + x);
}

console.log('');
console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 2);
