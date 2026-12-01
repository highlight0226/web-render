// mol_reader.js -- 纯分子格式（xyz / pdb / mol2 / mdl mol / crd / cif / GROMACS gro）解析
//
// 与 cube_reader.js 的区别：这些文件**只有原子坐标，没有体数据（格点）**，
// 因此返回的对象带 hasGrid:false —— viewer 会据此禁止把它们当作等值面的数值来源，
// 但仍可作为「分子结构来源」渲染球棍模型。
//
// 周期性：只有文件自带晶胞信息（cif / pdb 的 CRYST1 / poscar 晶格）时才置 hasCell:true，
// xyz / mol2 / mdl / crd 不含晶胞 → hasCell:false，viewer 会隐藏「周期性显示」控件。
//
// 返回的 viewer 结构与 cube 保持一致（dims/origin/axes/atoms/vol/inBohr/n），
// 其中 dims=[1,1,1] 且 axes=三条晶胞向量，这样 cellVectors(cube)=axes[i]*dims[i] 就是完整晶胞向量。
//
// 各格式**按官方定义**解析（偏差一律写成注释，不要凭"能读出来"凑）：
//   xyz   XMol：N / 注释 / N 行「元素 x y z」
//   pdb   PDB v3.3 固定列；含 CRYST1 时给晶胞；只取第一帧（MODEL…ENDMDL）
//   mol2  Tripos：@<TRIPOS>MOLECULE → ATOM（id name x y z type …）
//   mdl   MDL CTfile V2000（定宽）/ V3000（M  V30 行）
//   crd   CHARMM card（* 标题块 + 原子数行，可带 EXT）+ VMD 变体（TITLE + 打包 10F8.3）
//   cif   IUCr CIF 1.1：loop 体是空白分隔（可跨行）；**应用对称操作**展开整个晶胞
//   gro   GROMACS：固定列宽；坐标/盒向量 nm → Å；元素从残基/原子名推断

import { elementFromToken } from './elements.js';
import { parseSymops, expandSymmetry, fractToCart, cartToFract } from './symmetry.js';
import { vectorsFromParams, paramsFromVectors } from '../geom/cell.js';
import { declaredSystemKey, systemFromITNumber } from '../geom/crystal.js';
import { isHybrid36, parseSerial } from './pdb_serial.js';
import { sniffGJF, readGJF } from './gjf_reader.js';

// 晶胞参数 → 晶胞向量的**唯一实现**在 geom/cell.js（纯算法归 geom，view/io 都不该各写一份）。
// 这里保留旧名字导出：本文件与已有的调用方（以及外部脚本）都还在用它。
const cellVectorsFromParams = vectorsFromParams;
export { cellVectorsFromParams };

const NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/;
const isNum = (s) => NUM_RE.test(String(s).trim());
const isIntStr = (s) => /^[+-]?\d+$/.test(String(s).trim());

// ================================================================ 显式键（键级 / 键型）
//
// 只有部分格式自带键：MOL2(@<TRIPOS>BOND)、MDL molfile(V2000 键块 / V3000 BOND)、
// PDB(CONECT，只有连接关系没有键级)、CIF(_geom_bond_*)。
// xyz / crd / 绝大多数 cube 都不带 → 留给 geom/bonds.js 的距离判据。
//
// 统一形状：{ i, j, order, type }（i<j；order 1/2/3；type = solid / dashed / mixed / aromatic）。

/** 归一化一条键记录（i<j，键级夹到 1..3） */
function bondRec(i, j, order, type) {
  const a = Math.min(i, j), b = Math.max(i, j);
  return { i: a, j: b, order: Math.max(1, Math.min(3, Math.round(order) || 1)), type: type || 'solid' };
}

/** 同一对原子只留**先出现**的那条（CONECT 常双向重复、CIF 也可能重行） */
function dedupeBonds(list) {
  const seen = new Set(), out = [];
  for (const b of list) {
    const k = `${b.i},${b.j}`;
    if (seen.has(k)) continue;
    seen.add(k); out.push(b);
  }
  return out.length ? out : null;
}

/** MOL2 键类型 → [键级, 键型]；du/un/nc（哑键 / 未知 / 不连接）→ null（不画） */
const MOL2_BOND = {
  '1': [1, 'solid'], '2': [2, 'solid'], '3': [3, 'solid'],
  ar: [1, 'aromatic'], am: [1, 'solid'],                 // am = 酰胺（按单键画）
  du: null, un: null, nc: null,
};

/**
 * MOL2：@<TRIPOS>BOND 段，每行「键id 起点 终点 类型 [状态]」（原子序号**从 1 起**）。
 * @returns {{i,j,order,type}[]|null}
 */
function readMOL2Bonds(text, nat, idxMap) {
  const m = text.match(/@<TRIPOS>BOND\b[^\n]*\n([\s\S]*?)(?=@<TRIPOS>|$)/i);
  if (!m) return null;
  const out = [];
  for (const R of m[1].split(/\r?\n/)) {
    const t = R.trim().split(/\s+/);
    if (t.length < 4) continue;
    let i = parseInt(t[1], 10) - 1, j = parseInt(t[2], 10) - 1;
    if (idxMap) { i = idxMap[i]; j = idxMap[j]; }   // 跳过无效原子行后，原始序号 → 压缩下标
    if (!(i >= 0 && j >= 0 && i < nat && j < nat && i !== j)) continue;
    const map = MOL2_BOND[String(t[3]).toLowerCase()];
    if (!map) continue;
    out.push(bondRec(i, j, map[0], map[1]));
  }
  return dedupeBonds(out);
}

/** MDL V2000 键块：计数行第 4-6 列是键数；每条「1-3 起点 4-6 终点 7-9 类型」 */
const MDL_BOND_TYPE = {
  1: [1, 'solid'], 2: [2, 'solid'], 3: [3, 'solid'], 4: [1, 'aromatic'],
  5: [1, 'solid'],    // 单或双（未定）→ 按单键
  6: [1, 'aromatic'], // 单或芳香
  7: [2, 'solid'],    // 双或芳香
  8: [1, 'solid'],    // 任意
};

function readMDLV2000Bonds(lines, na, nb, idxMap) {
  const out = [];
  for (let k = 0; k < nb; k++) {
    const L = lines[4 + na + k];
    if (L == null) break;
    let i = parseInt(L.slice(0, 3), 10) - 1;
    let j = parseInt(L.slice(3, 6), 10) - 1;
    const ty = parseInt(L.slice(6, 9), 10);
    if (idxMap) { i = idxMap[i]; j = idxMap[j]; }
    if (!(i >= 0 && j >= 0 && i < na && j < na && i !== j)) continue;
    const map = MDL_BOND_TYPE[ty] || MDL_BOND_TYPE[1];
    out.push(bondRec(i, j, map[0], map[1]));
  }
  return dedupeBonds(out);
}

/** MDL V3000：M  V30 BEGIN BOND … 「序号 类型 起点 终点」 … END BOND */
function readMDLV3000Bonds(text, na, idxMap) {
  const recs = collectV30Records(text);
  const out = [];
  let inBond = false;
  for (const r of recs) {
    const head = r.replace(/\s+/g, ' ').toUpperCase();
    if (head === 'BEGIN BOND') { inBond = true; continue; }
    if (head === 'END BOND') { inBond = false; continue; }
    if (!inBond) continue;
    const t = r.trim().split(/\s+/);
    if (t.length < 4) continue;
    const ty = parseInt(t[1], 10);
    let i = parseInt(t[2], 10) - 1, j = parseInt(t[3], 10) - 1;
    if (idxMap) { i = idxMap[i]; j = idxMap[j]; }
    if (!(i >= 0 && j >= 0 && i < na && j < na && i !== j)) continue;
    const map = MDL_BOND_TYPE[ty] || MDL_BOND_TYPE[1];
    out.push(bondRec(i, j, map[0], map[1]));
  }
  return dedupeBonds(out);
}

/** 组装 viewer 用的结果对象（无体数据） */
export function molResult(name, atoms, hasCell, cellVec, cellParams, extra) {
  return {
    name,
    atoms,
    dims: [1, 1, 1],
    origin: [0, 0, 0],
    axes: hasCell ? cellVec : [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
    vol: new Float32Array(0),
    n: 0,
    inBohr: false,
    hasGrid: false,                                   // 纯分子：无格点数据
    hasCell: !!hasCell,                               // 有晶胞 → 允许周期性显示
    cell: hasCell ? cellParams : null,
    noElement: !!(extra && extra.noElement),
    ...(extra || {}),
  };
}

/** 把「全 1 的占位晶胞」视为无晶胞（CIF/PDB 用 a=b=c=1 表示无周期边界） */
function isDummyCell(a, b, c) {
  const eq = (x) => Math.abs(x - 1) < 1e-6;
  return eq(a) && eq(b) && eq(c);
}

/**
 * 逐行游标：只取需要的行，不构造整份行数组。
 * 数百 MB 轨迹里 `text.split(/\r?\n/)` 会一次生成上千万字符串，嗅探阶段绝不能这么做。
 */
function makeLineCursor(text, from) {
  let p = (typeof from === 'number' && from >= 0) ? from : 0;
  return () => {
    if (p >= text.length) return null;
    const q = text.indexOf('\n', p);
    const e = q < 0 ? text.length : q;
    const raw = text.slice(p, e);
    p = q < 0 ? text.length : q + 1;
    return raw.charCodeAt(raw.length - 1) === 13 ? raw.slice(0, -1) : raw;   // 空行要保留（MDL 第 4 行计数）
  };
}

// ================================================================ XYZ
// 格式：第 1 行原子数 N；第 2 行注释；其后 N 行「元素 x y z」（Å，笛卡尔）。
export function sniffXYZ(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text || text.length < 8) return bad('文件太小，不像 XYZ');
  // ⚠ 只按索引读前几行，**绝不 split 全文**：多帧轨迹可达数百 MB / 上千万行，
  //   一次 split 就会生成上千万个字符串（既慢又爆内存）。
  const nextLine = makeLineCursor(text);
  let line = nextLine();
  while (line !== null && line.trim() === '') line = nextLine();
  if (line === null) return bad('空文件');
  const head = line.trim();
  const n = parseInt(head, 10);
  if (!isFinite(n) || n <= 0 || !isIntStr(head)) {
    return bad(`第 1 行「${head}」不是原子数（XYZ 首行必须是整数）`);
  }
  if (n > 5e6) return bad(`原子数 ${n} 过大`);
  line = nextLine();                                    // 注释行
  if (line === null) return bad('缺少注释行');
  // 只抽查前 8 行坐标即可判定是 XYZ；完整校验在 readXYZ 里逐帧做（不必先读完 n 行）。
  const want = Math.min(n, 8);
  let seen = 0;
  for (let k = 0; k < want; k++) {
    const L = nextLine();
    if (L === null) { if (seen === 0) return bad(`原子数声明 ${n} 个，实际只有 0 行坐标`); break; }
    const t = L.trim().split(/\s+/);
    if (t.length < 4) return bad(`第 ${k + 3} 行字段不足 4 个（应为 元素 x y z）`);
    if (!/^[A-Za-z]/.test(t[0])) return bad(`第 ${k + 3} 行首字段「${t[0]}」不是元素符号`);
    if (!isNum(t[1]) || !isNum(t[2]) || !isNum(t[3])) return bad(`第 ${k + 3} 行坐标不是数字`);
    seen++;
  }
  if (seen === 0) return bad('缺少原子坐标行');
  return { ok: true, nat: n };
}

// 轨迹上限：只保留一个「帧数」防呆闸（防止病态文件产出上百万个 descriptor）。
// ⚠ v1.14.1 起**取消了原来的 2,000,000 原子总上限**：那是「一次性解析所有帧」的产物，
//   System_27.xyz（1001 帧 × 12693 原子 = 1270 万）会被它截到 157 帧。现在改为**懒解析**
//   （只完整解析第 0 帧，其余帧切换时按需解析），因此不再需要按总原子数截断。
const FRAME_HARD_MAX = 200000;
const PDB_FRAME_MAX = 2000;

/**
 * 把 [start,end) 内的 n 行「元素 x y z」解析成原子数组。
 * baseZ 给出时复用其元素序号（轨迹各帧原子顺序/元素通常不变，省掉逐行元素表的查表），
 * 但坐标始终按本帧文本解析。返回 null 表示某行不是合法的「元素 x y z」。
 */
function parseXYZBody(text, start, end, n, baseZ) {
  const atoms = new Array(n);
  let p = start;
  for (let k = 0; k < n; k++) {
    let q = text.indexOf('\n', p);
    if (q < 0 || q > end) q = end;
    const t = text.slice(p, q).trim().split(/\s+/);
    if (t.length < 4) return null;
    let Z;
    if (baseZ && baseZ[k]) Z = baseZ[k].Z;
    else {
      if (!/^[A-Za-z]/.test(t[0]) || !isNum(t[1]) || !isNum(t[2]) || !isNum(t[3])) return null;
      Z = elementFromToken(t[0]);
    }
    // 元素后紧跟 x y z（第 2–4 列）；若还有第 5 列（电荷/自旋），按原实现忽略，不参与坐标。
    if (!isNum(t[1]) || !isNum(t[2]) || !isNum(t[3])) return null;
    atoms[k] = { Z, xyz: [parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3])] };
    p = q + 1;
  }
  return atoms;
}

/**
 * XYZ 多帧（拼接轨迹）：「N / 注释 / N 行坐标」不断重复。
 * 帧序数从 0 起；首帧的原子数组直接就是 cube.atoms（不另存一份）。
 *
 * ⚠ v1.14.1：**懒解析**。一个大轨迹（如 1001 帧 × 12693 原子 ≈ 423 MB / 1270 万原子）
 *   若一次性建出 1270 万个 `{Z,xyz}` 对象会占 1–2 GB 并卡死。现在只：
 *   ① 用索引扫描一遍文本，记下每帧的字符区间 [bodyStart, bodyEnd) 与注释；
 *   ② 完整解析第 0 帧（= cube.atoms）；
 *   ③ 其余帧挂 `cube.frameLoader(idx)`，`frameAtoms(cube,i)` 首次访问时才解析（见 geom/frames.js）。
 *   全过程**不 split 全文**（否则 1290 万行字符串照样爆内存）。
 */
export function readXYZ(text, name) {
  const s = sniffXYZ(text);
  if (!s.ok) throw new Error(`XYZ 解析失败：${s.reason}`);
  const warnings = [];
  const frames = [];
  const len = text.length;
  let p = 0;
  let firstAtoms = null;

  while (true) {
    // 跳过空行（只认 \n / \r）
    while (p < len) { const ch = text.charCodeAt(p); if (ch === 10 || ch === 13) p++; else break; }
    if (p >= len) break;
    const hdrEnd = text.indexOf('\n', p);
    const hdrRaw = (hdrEnd < 0 ? text.slice(p) : text.slice(p, hdrEnd)).replace(/\r$/, '');
    const head = hdrRaw.trim();
    if (!isIntStr(head)) break;                        // 后面不是帧头 → 正常收尾
    const n = parseInt(head, 10);
    if (!(n > 0)) break;
    if (hdrEnd < 0) { warnings.push(`第 ${frames.length} 帧缺少注释行，未读取该帧及之后内容`); break; }
    // 注释行
    const cEnd = text.indexOf('\n', hdrEnd + 1);
    const comment = (cEnd < 0 ? text.slice(hdrEnd + 1) : text.slice(hdrEnd + 1, cEnd)).replace(/\r$/, '');
    const bodyStart = cEnd < 0 ? len : cEnd + 1;
    // 跳过 n 行原子，定位本帧结束（= 下一帧开始）
    let q = bodyStart, incomplete = false;
    for (let k = 0; k < n; k++) {
      if (q >= len) { incomplete = true; break; }
      const nl = text.indexOf('\n', q);
      if (nl < 0) { q = len; if (k < n - 1) incomplete = true; break; }
      q = nl + 1;
    }
    const bodyEnd = q;
    if (incomplete) {
      warnings.push(`第 ${frames.length} 帧声明 ${n} 个原子，但文件在此提前结束，未读取该帧`);
      break;
    }
    const desc = { label: comment.trim(), nat: n, _span: [bodyStart, bodyEnd] };
    frames.push(desc);
    if (frames.length === 1) {
      // 首帧立即完整解析（cube.atoms 需要，元素序号也从它取）
      const atoms = parseXYZBody(text, bodyStart, bodyEnd, n);
      if (!atoms) { frames.pop(); warnings.push('第 0 帧有一行不是「元素 x y z」，未读取'); break; }
      desc.atoms = atoms;
      firstAtoms = atoms;
    }
    if (frames.length >= FRAME_HARD_MAX) {
      warnings.push(`轨迹超过 ${FRAME_HARD_MAX} 帧上限，只读取前 ${frames.length} 帧`);
      break;
    }
    p = bodyEnd;
  }

  if (!frames.length || !firstAtoms) throw new Error('XYZ 解析失败：未读到任何原子坐标');
  const n0 = firstAtoms.length;
  if (frames.some(f => f.nat !== n0)) {
    warnings.push(`各帧原子数不一致（首帧 ${n0} 个）—— 逐帧的化学式与键会随之变化，请确认这真是同一条轨迹`);
  }
  // XYZ 没有任何键信息 → 键级来源标记 'none'（file 模式据此整套按距离推断）
  const r = molResult(name, firstAtoms, false, null, null,
    { bondOrderSource: 'none', ...(warnings.length ? { warnings } : {}) });
  if (frames.length > 1) {
    // 只在有第 2 帧起才挂 frames；第 0 帧的 atoms 已在上面放好（=== cube.atoms）
    r.frames = frames;
    // 懒解析入口：i>0 的帧首次访问时按 [bodyStart,bodyEnd) 解析，元素序号复用首帧。
    // 挂在 cube 上而不是 import 到 geom/ —— 保持 geom 不依赖 io 的分层约定。
    r.frameText = text;
    r.frameLoader = (i) => {
      const f = frames[i];
      if (!f || !f._span) return null;
      return parseXYZBody(text, f._span[0], f._span[1], f.nat, firstAtoms);
    };
  }
  return r;
}

// ================================================================ PDB
// 固定列格式（1-based）：
//   CRYST1  7-15 a, 16-24 b, 25-33 c, 34-40 α, 41-47 β, 48-54 γ
//   ATOM    31-38 x, 39-46 y, 47-54 z, 77-78 元素符号（权威），13-16 原子名（备选）
function pdbField(line, c1, c2) {                       // 1-based 闭区间
  if (line.length < c1) return '';
  return line.slice(c1 - 1, c2).trim();
}

export function sniffPDB(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text || text.length < 20) return bad('文件太小，不像 PDB');
  const nextLine = makeLineCursor(text);
  let n = 0, badCoord = 0;
  for (let L = nextLine(); L !== null; L = nextLine()) {
    const rec = L.slice(0, 6);
    if (rec === 'ATOM  ' || rec === 'HETATM') {
      const x = pdbField(L, 31, 38), y = pdbField(L, 39, 46), z = pdbField(L, 47, 54);
      if (isNum(x) && isNum(y) && isNum(z)) n++; else badCoord++;
    }
  }
  if (!n) return bad(badCoord ? `有 ${badCoord} 条 ATOM/HETATM 记录但坐标不是数字` : '没有 ATOM / HETATM 记录');
  return { ok: true, nat: n };
}

function scanPDBSkeleton(text) {
  const len = text.length;
  const hybrid = isHybrid36(text);
  let p = 0;
  let cellParams = null;
  const conects = [], frames = [];  // conects: {row, model}
  let curStart = -1, lastAtomEnd = 0, sawAtom = false;
  let curLabel = '', inModel = false;
  const finish = () => {
    if (curStart >= 0 && sawAtom) frames.push({ label: curLabel, _span: [curStart, lastAtomEnd] });
    curStart = -1; sawAtom = false;
  };
  while (p < len) {
    const lineStart = p;
    let q = text.indexOf('\n', p);
    const lineEnd = q < 0 ? len : q;
    let raw = text.slice(lineStart, lineEnd);
    p = q < 0 ? len : q + 1;
    if (raw.charCodeAt(raw.length - 1) === 13) raw = raw.slice(0, -1);
    const rec = raw.slice(0, 6);
    if (rec.startsWith('REMARK') && hybrid) { /* hybrid 声明仅在文件头扫描时读取，这里无需处理 */ }
    if (rec === 'CRYST1' && !cellParams) {
      const a = parseFloat(pdbField(raw, 7, 15)), b = parseFloat(pdbField(raw, 16, 24)), c = parseFloat(pdbField(raw, 25, 33));
      const al = parseFloat(pdbField(raw, 34, 40)), be = parseFloat(pdbField(raw, 41, 47)), ga = parseFloat(pdbField(raw, 48, 54));
      if ([a, b, c, al, be, ga].every(v => isFinite(v))) cellParams = { a, b, c, alpha: al, beta: be, gamma: ga };
      continue;
    }
    if (rec === 'MODEL ') { finish(); inModel = true; curLabel = pdbField(raw, 11, 14) || String(frames.length + 1); continue; }
    if (rec === 'ENDMDL') { finish(); inModel = false; continue; }
    if (rec === 'ATOM  ' || rec === 'HETATM') {
      if (curStart < 0) curStart = lineStart;
      lastAtomEnd = p; sawAtom = true; continue;
    }
    if (rec === 'CONECT') {
      // hybrid-36 模式：serial 可能含字母，必须按固定 5 列解码（不能用 scanNums）
      const nums = hybrid
        ? [6,11,16,21].map(a => parseSerial(raw.slice(a, a + 5), true)).filter(v => Number.isFinite(v))
        : scanNums(raw.slice(6));
      // MODEL 外（文件末尾统一连接表）记 -1：不能按当前帧数当成被截断帧过滤掉
      if (nums.length >= 2) conects.push({ row: nums.map(v => Math.round(v)), model: inModel ? frames.length : -1 });
      continue;
    }
    if (rec.trim() === 'END' && !inModel) { finish(); break; }
  }
  finish();
  return { cellParams, conects, frames, hybrid };
}

function parsePDBBody(text, span, firstZBySerial, hybrid) {
  const [start, end] = span;
  let p = start;
  const atoms = [], serialToIdx = new Map(), altSeen = new Map();
  while (p < end) {
    let q = text.indexOf('\n', p);
    if (q < 0 || q > end) q = end;
    let raw = text.slice(p, q);
    p = q + 1;
    if (raw.charCodeAt(raw.length - 1) === 13) raw = raw.slice(0, -1);
    const rec = raw.slice(0, 6);
    if (rec !== 'ATOM  ' && rec !== 'HETATM') continue;
    const x = parseFloat(pdbField(raw, 31, 38)), y = parseFloat(pdbField(raw, 39, 46)), z = parseFloat(pdbField(raw, 47, 54));
    if (![x, y, z].every(isFinite)) continue;
    const altLoc = pdbField(raw, 17, 17);
    if (altLoc) {
      const key = `${pdbField(raw, 18, 20)}|${pdbField(raw, 22, 27)}|${pdbField(raw, 13, 16).trim()}`;
      const prev = altSeen.get(key);
      if (prev === undefined) altSeen.set(key, altLoc);
      else if (prev !== altLoc) continue;
    }
    const k = atoms.length;
    const ser = parseSerial(pdbField(raw, 7, 11), hybrid);
    // 元素优先用权威的 77-78 列；缺失时按 serial 查首帧元素（不能按压缩下标复用：帧间原子数变化会错位），
    // 最后才退回行尾 token / 原子名（'CA' 会被猜成 Ca，只有在没有其它线索时才用）。
    let Z = elementFromToken(pdbField(raw, 77, 78));
    if (!Z && isFinite(ser) && firstZBySerial && firstZBySerial.has(ser)) Z = firstZBySerial.get(ser);
    if (!Z) { const tk = raw.trim().split(/\s+/); Z = elementFromToken(tk[tk.length - 1]); }
    if (!Z) Z = elementFromToken(pdbField(raw, 13, 16));
    atoms.push({ Z, xyz: [x, y, z] });
    if (isFinite(ser) && !serialToIdx.has(ser)) serialToIdx.set(ser, k);
  }
  return { atoms, serialToIdx };
}

export function readPDB(text, name) {
  const s = sniffPDB(text);
  if (!s.ok) throw new Error(`PDB 解析失败：${s.reason}`);
  const { cellParams, conects, frames, hybrid } = scanPDBSkeleton(text);
  if (!frames.length) throw new Error('PDB 解析失败：未读到任何原子坐标');
  const warnings = [];
  if (frames.length > PDB_FRAME_MAX) {
    warnings.push(`轨迹超过上限（${PDB_FRAME_MAX} 帧），只保留前 ${PDB_FRAME_MAX} 帧`);
    frames.length = PDB_FRAME_MAX;
  }
  const first = parsePDBBody(text, frames[0]._span, null, hybrid);
  // 首帧 serial → 元素：后续帧元素列缺失时按 serial 回退（原子号 'CA' 歧义，不能直接猜成 Ca）
  const firstZBySerial = new Map();
  for (const [ser, idx] of first.serialToIdx) firstZBySerial.set(ser, first.atoms[idx].Z);
  if (!first.atoms.length) throw new Error('PDB 解析失败：未读到任何原子坐标');
  frames[0].atoms = first.atoms;
  if (frames.length > 1) {
    for (let i = 1; i < frames.length; i++) delete frames[i].atoms;
    warnings.push(`PDB 多帧：只解析首帧的键与晶胞，切帧仅换原子坐标（共 ${frames.length} 帧）`);
  }
  const atoms = first.atoms;
  // 跨 MODEL 重复的同一条 CONECT 视为同一根键（只保留第一次出现的那一帧），
  // 但同一 MODEL 内整行重复仍保留 —— 那是 Jmol 非标准多键写法。
  const bySig = new Map();
  for (const c of conects) {
    if (c.model >= 0 && c.model >= frames.length) continue;   // 只过滤被帧上限截断的帧内 CONECT；-1=文件末尾全局连接表，必须保留
    const sig = c.row.join(',');
    if (!bySig.has(sig)) bySig.set(sig, new Map());
    const perModel = bySig.get(sig);
    if (!perModel.has(c.model)) perModel.set(c.model, []);
    perModel.get(c.model).push(c.row);
  }
  const dedupConects = [];
  for (const perModel of bySig.values()) {
    const firstModel = Math.min(...perModel.keys());
    for (const row of perModel.get(firstModel)) dedupConects.push(row);
  }
  const pb = pdbBonds(dedupConects, first.serialToIdx);
  const bonds = pb.bonds;
  if (bonds) {
    warnings.push('PDB 的 CONECT 只记录连接关系、不含键级（wwPDB v3.3）。'
      + '成键方式为「基于文件」时会沿用本文件的连接、只按键长判键级；'
      + '想要纯粹按距离重判连接请切到「基于距离（静态）」或「基于距离（动态）」，或改用 mol/sdf/mol2 保留原键级。');
  }
  if (pb.multi > 0) {
    warnings.push(`检测到 ${pb.multi} 处重复 CONECT 多键写法：这是 Jmol 等程序使用的**非标准约定**，`
      + '已按重复次数解释为双/三键（PDB 官方不提供键级）。若与预期不符请改用 mol/sdf/mol2。');
  }
  const hasCell = !!(cellParams && !isDummyCell(cellParams.a, cellParams.b, cellParams.c));
  const cellVec = cellParams ? cellVectorsFromParams(cellParams.a, cellParams.b, cellParams.c, cellParams.alpha, cellParams.beta, cellParams.gamma) : null;
  const extra = {
    bonds: bonds || undefined,
    bondOrderSource: pb.multi > 0 ? 'conect-multi' : (bonds ? 'connectivity' : 'none'),
    warnings: warnings.length ? warnings : undefined,
  };
  const r = molResult(name, atoms, hasCell && !!cellVec, cellVec, cellParams, extra);
  if (frames.length > 1) {
    r.frames = frames;
    r.frameText = text;
    r.frameLoader = (i) => {
      const f = frames[i];
      if (!f || !f._span) return null;
      return parsePDBBody(text, f._span, firstZBySerial, hybrid).atoms;
    };
  }
  return r;
}


/**
 * PDB CONECT → 显式键列表（含非标准多键约定的兼容支持）。
 *
 * 官方规范（wwPDB v3.3 Connectivity Section）：CONECT 只列出连接原子序号，
 * **没有键级字段**；并要求连接表双向冗余（A→B 与 B→A 各写一次）。
 * 所以「某个原子对出现 2 次」是规范冗余，绝不能当成双键 —— A.pdb 的 34 对键正是如此。
 *
 * 兼容（b）：Jmol/JSmol 技术说明里记载的两种非标准多键写法，只在**同一 source 内**计数：
 *   ① 同一条 CONECT 记录里重复某个 target（重复 2 次 = 双键，3 次 = 三键）；
 *   ② 另有「source 与 target 顺序完全相同」的第二条 CONECT 记录（整行重复 = 双键）。
 * 这两种都按 `行内重复次数 × 整行重复次数` 解释成 order（夹到 1..3），再按无向对取最大值。
 * ⚠ 这是**被动兼容、不作为标准格式要求**：没检测到就完全按官方规范处理，绝不改变标准文件的结果。
 *
 * 只保留「两端原子我们都读进来了」的键 —— 被 altLoc 丢弃的构象不能凭空连上。
 * @returns {{bonds:object[]|null, multi:number}} multi = 用非标准约定解出的多重键条数
 */
function pdbBonds(conects, serialToIdx) {
  if (!conects || !conects.length) return { bonds: null, multi: 0 };
  // 按「整条记录」合并重复（约定 ②）：source + targets 顺序完全一样
  const rows = new Map();
  for (const row of conects) {
    if (serialToIdx.get(row[0]) === undefined) continue;
    const sig = row.join(',');
    let e = rows.get(sig);
    if (!e) { e = { row, rep: 0 }; rows.set(sig, e); }
    e.rep++;
  }
  const pairOrder = new Map();
  for (const { row, rep } of rows.values()) {
    const a = serialToIdx.get(row[0]);
    const inRow = new Map();                       // 约定 ①：同一条记录内重复 target
    for (let k = 1; k < row.length; k++) {
      const b = serialToIdx.get(row[k]);
      if (b === undefined || b === a) continue;
      inRow.set(b, (inRow.get(b) || 0) + 1);
    }
    for (const [b, cnt] of inRow) {
      const ord = Math.max(1, Math.min(3, cnt * rep));
      const key = `${Math.min(a, b)},${Math.max(a, b)}`;
      // 单键也要记录（ord=1）；同一无向对取两端里**更高**的那个约定次数
      if (!pairOrder.has(key) || ord > pairOrder.get(key)) pairOrder.set(key, ord);
    }
  }
  const out = [];
  let multi = 0;
  for (const [key, ord] of pairOrder) {
    const [i, j] = key.split(',').map(Number);
    if (ord > 1) multi++;
    out.push(bondRec(i, j, ord, 'solid'));
  }
  return { bonds: dedupeBonds(out), multi };
}

// ================================================================ MOL2 (Tripos)
// @<TRIPOS>ATOM 行：id name x y z type [subst_id subst_name [charge]]
// type 是 SYBYL 类型（C.3 / N.am / C.ar / Cl），取点号前的字母作元素。
export function sniffMOL2(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text) return bad('空文件');
  if (!/@<TRIPOS>MOLECULE/i.test(text)) return bad('缺少 @<TRIPOS>MOLECULE 段（不是 Tripos MOL2）');
  const at = /@<TRIPOS>ATOM\b/i.exec(text);
  if (!at) return bad('缺少 @<TRIPOS>ATOM 段');
  const nextLine = makeLineCursor(text, at.index + at[0].length);
  let rows = 0, first = null;
  for (let L = nextLine(); L !== null; L = nextLine()) {
    if (/^@<TRIPOS>/i.test(L.trim())) break;
    if (!L.trim()) continue;
    if (rows === 0) first = L.trim().split(/\s+/);
    rows++;
  }
  if (!rows) return bad('@<TRIPOS>ATOM 段没有原子');
  if (!first || first.length < 6 || !isNum(first[2]) || !isNum(first[3]) || !isNum(first[4])) {
    return bad('@<TRIPOS>ATOM 首行字段不足（应至少 id name x y z type）');
  }
  return { ok: true, nat: rows };
}

export function readMOL2(text, name) {
  const s = sniffMOL2(text);
  if (!s.ok) throw new Error(`MOL2 解析失败：${s.reason}`);
  const m = text.match(/@<TRIPOS>ATOM\b[^\n]*\n([\s\S]*?)(?=@<TRIPOS>|$)/i);
  const rows = m[1].split(/\r?\n/).filter(x => x.trim() !== '');
  const atoms = [], idxMap = [];
  for (let rowIdx = 0; rowIdx < rows.length; rowIdx++) {
    const t = rows[rowIdx].trim().split(/\s+/);
    if (t.length < 6) continue;
    const x = parseFloat(t[2]), y = parseFloat(t[3]), z = parseFloat(t[4]);
    if (![x, y, z].every(isFinite)) continue;
    const Z = elementFromToken(t[5]) || elementFromToken(t[1]);   // type 优先，其次 name
    idxMap[rowIdx] = atoms.length;
    atoms.push({ Z, xyz: [x, y, z] });
  }
  if (!atoms.length) throw new Error('MOL2 解析失败：@<TRIPOS>ATOM 段没有有效原子');
  const bonds = readMOL2Bonds(text, atoms.length, idxMap);   // 键级 / 键型（双键 / 三键 / 芳香）
  // MOL2 可用 @<TRIPOS>CRYSIN 携带晶胞（我们的样本没有）
  const cm = text.match(/@<TRIPOS>CRYSIN\b[^\n]*\n\s*([^\n]+)/i);
  let hasCell = false, cellVec = null, cellParams = null;
  if (cm) {
    const v = cm[1].trim().split(/\s+/).map(Number).filter(isFinite);
    if (v.length >= 6 && !isDummyCell(v[0], v[1], v[2])) {
      cellParams = { a: v[0], b: v[1], c: v[2], alpha: v[3], beta: v[4], gamma: v[5] };
      cellVec = cellVectorsFromParams(v[0], v[1], v[2], v[3], v[4], v[5]);
      hasCell = !!cellVec;
    }
  }
  return molResult(name, atoms, hasCell, cellVec, cellParams,
    bonds ? { bonds, bondOrderSource: 'explicit' } : { bondOrderSource: 'none' });
}

// ================================================================ MDL molfile (V2000/V3000)
// V2000（定宽）：第 4 行计数行「aaabbb…V2000」，其后 na 行原子「x y z symbol …」
// V3000（CTfile 新式）：第 4 行含 V3000；原子在
//     M  V30 BEGIN CTAB
//     M  V30 COUNTS na nb ...          ← 原子/键的个数在这里，不在第 4 行
//     M  V30 BEGIN ATOM
//     M  V30 1 C -0.5 0.2 0.0 0        ← 序号 元素 x y z 原子映射 [选项]
//     M  V30 END ATOM
//   注意 V3000 的第 4 行计数列全是 0，旧实现按 V2000 解析会得到 0 个原子。
// 记录里已经剥掉 "M  V30 " 前缀，所以从序号开始匹配：序号 元素 x y z [原子映射] [选项…]
const V3000_NUM = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?';
const V3000_ATOM_RE = new RegExp(`^(\\d+)\\s+(\\S+)\\s+(${V3000_NUM})\\s+(${V3000_NUM})\\s+(${V3000_NUM})(?:\\s+.*)?$`);

/** 把 "M  V30 …" 行收集成记录（处理行尾 '-' 续行） */
function collectV30Records(text) {
  const out = [];
  let acc = null;
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*M\s+V30\s?(.*)$/.exec(raw);
    if (!m) continue;
    const s = m[1].trim();
    acc = (acc === null) ? s : acc + s;
    if (acc.endsWith('-')) { acc = acc.slice(0, -1).trim(); continue; }   // 续行
    out.push(acc);
    acc = null;
  }
  if (acc !== null) out.push(acc);
  return out;
}

export /**
 * V2000 计数行解析。格式是**固定列** aaabbb…：原子数占 0-2、键数占 3-5。
 * ⚠ 不能用 split(/\s+)[0]：原子数 ≥100 时（如 100 原子/101 键）这一行常写成
 *   "100101"（中间无空格），split 会得到整个 "100101" → 误判成声明 10 万个原子而拒绝文件。
 * 列式取不到数字时（非标准写法）才退回按空白切分。
 * @returns {{na:number, nb:number}}
 */
function parseV2000Counts(cnt) {
  const s = String(cnt || '');
  let na = parseInt(s.slice(0, 3), 10);
  let nb = parseInt(s.slice(3, 6), 10);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) {
    const t = s.trim().split(/\s+/);
    if (!Number.isFinite(na)) na = parseInt(t[0], 10);
    if (!Number.isFinite(nb)) nb = parseInt(t[1], 10);
  }
  return { na: Number.isFinite(na) ? na : 0, nb: Number.isFinite(nb) ? nb : 0 };
}

export function sniffMDL(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text) return bad('空文件');
  const nextLine = makeLineCursor(text);
  const lines = [];
  for (let i = 0; i < 4; i++) { const L = nextLine(); if (L === null) break; lines.push(L); }
  if (lines.length < 4) return bad('行数不足 4，不像 MDL molfile');
  const cnt = lines[3] || '';
  if (!/V(2000|3000)/i.test(cnt)) return bad('第 4 行缺少 V2000 / V3000 标记（不是 MDL molfile）');
  if (/V3000/i.test(cnt)) {
    let m = null;
    for (let i = 0; i < 200; i++) {
      const L = nextLine(); if (L === null) break;
      m = /^M\s+V30\s+COUNTS\s+(\d+)\s+(\d+)/.exec(L);
      if (m) break;
    }
    if (!m) return bad('V3000 文件缺少「M  V30 COUNTS 原子数 键数」行（前 200 行）');
    const na = parseInt(m[1], 10);
    if (!(na > 0)) return bad(`V3000 COUNTS 的原子数「${m[1]}」不合法`);
    return { ok: true, nat: na, v3000: true };
  }
  const { na } = parseV2000Counts(cnt);
  if (!isFinite(na) || na <= 0) return bad(`计数行「${cnt.trim()}」的原子数不合法`);
  for (let i = 0; i < na; i++) if (nextLine() === null) return bad(`声明 ${na} 个原子，实际原子行不足`);
  return { ok: true, nat: na, v3000: false };
}

/** V3000：从 M  V30 记录里取 ATOM 段的原子 */
function readMDLV3000Atoms(text) {
  const recs = collectV30Records(text);
  const atoms = [], idxMap = [];
  let inAtom = false;
  for (const r of recs) {
    const head = r.replace(/\s+/g, ' ').toUpperCase();
    if (head === 'BEGIN ATOM') { inAtom = true; continue; }
    if (head === 'END ATOM') { inAtom = false; continue; }
    if (!inAtom) continue;
    const m = V3000_ATOM_RE.exec(r.replace(/\s+/g, ' '));
    if (!m) continue;
    const x = Number(m[3]), y = Number(m[4]), z = Number(m[5]);
    if (![x, y, z].every(isFinite)) continue;
    const id = parseInt(m[1], 10) - 1;
    if (id >= 0) idxMap[id] = atoms.length;
    atoms.push({ Z: elementFromToken(m[2]), xyz: [x, y, z] });
  }
  return { atoms, idxMap };
}

export function readMDL(text, name) {
  const s = sniffMDL(text);
  if (!s.ok) throw new Error(`MDL molfile 解析失败：${s.reason}`);
  let atoms, bonds = null;
  if (s.v3000) {
    const v3 = readMDLV3000Atoms(text);
    atoms = v3.atoms;
    bonds = readMDLV3000Bonds(text, atoms.length, v3.idxMap);
  } else {
    const lines = text.split(/\r?\n/);
    const cnt = lines[3] || '';
    const { na, nb } = parseV2000Counts(cnt);   // 固定列取数（≥100 原子时行内无空格）
    atoms = [];
    const idxMap = [];
    for (let i = 0; i < na; i++) {
      const t = (lines[4 + i] || '').trim().split(/\s+/);
      if (t.length < 4) continue;
      const x = parseFloat(t[0]), y = parseFloat(t[1]), z = parseFloat(t[2]);
      if (![x, y, z].every(isFinite)) continue;
      idxMap[i] = atoms.length;
      atoms.push({ Z: elementFromToken(t[3]), xyz: [x, y, z] });
    }
    bonds = readMDLV2000Bonds(lines, na, nb, idxMap);
  }
  if (!atoms.length) throw new Error('MDL molfile 解析失败：原子块没有有效原子');
  return molResult(name, atoms, false, null, null,
    bonds ? { bonds, bondOrderSource: 'explicit' } : { bondOrderSource: 'none' });
}

// ================================================================ CRD (CHARMM / VMD)
// 官方 CHARMM card 格式（charmm/io.doc）：
//   若干行 `*` 开头的标题（**可以多行**，最后一行常是一个孤立的 `*`）
//   → 原子数行（%5d，官方允许后面接一个 `EXT` 标记表示扩展格式，如 `   170  EXT`）
//   → 每原子一行，列(1-based)：1-5 序号, 6-10 残基号, 12-15 残基名, 17-20 原子类型,
//                              21-30 x, 31-40 y, 41-50 z
// VMD 简写变体：首行 "TITLE : Created by VMD with N atoms"，其后全是打包的 10F8.3 坐标，
//   **不含元素信息**（渲染成灰色占位球）。10F8.3 里负数可能首尾相连（-123.456-234.567），
//   所以不能用 split 拆，得用数字正则扫。
const NUM_SCAN_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?/g;

/** 取一行里所有数字（能正确处理固定宽度格式中相邻负数粘连的情况） */
function scanNums(s) {
  NUM_SCAN_RE.lastIndex = 0;
  const out = [];
  let m;
  while ((m = NUM_SCAN_RE.exec(s)) !== null) out.push(parseFloat(m[0]));
  return out;
}

/** 跳过开头的 `*` 标题块，返回第一个非标题行的下标 */
function crdTitleEnd(lines) {
  let i = 0;
  while (i < lines.length && /^\*/.test(lines[i].trim())) i++;
  return i;
}

export function sniffCRD(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text || text.length < 20) return bad('文件太小，不像 CRD');
  const nextLine = makeLineCursor(text);
  const raw = [];
  let firstIdx = -1;
  for (let i = 0; i < 64; i++) {
    const L = nextLine(); if (L === null) break;
    raw.push(L);
    if (firstIdx < 0 && L.trim() !== '') firstIdx = i;
  }
  const firstTxt = firstIdx >= 0 ? raw[firstIdx] : '';
  if (!(/^\*/.test(firstTxt.trim()) || /^TITLE\b/i.test(firstTxt.trim()))) {
    return bad('首行不是标题行（CHARMM 以 * 开头，VMD 变体以 TITLE 开头）');
  }
  if (/^TITLE\b/i.test(firstTxt.trim())) {
    // VMD 变体：标题行之后全是打包坐标（游标扫全文，但不构造行数组）
    const scan = makeLineCursor(text);
    for (let i = 0; i <= firstIdx; i++) scan();
    let total = 0;
    for (let L = scan(); L !== null; L = scan()) total += scanNums(L).length;
    if (total < 3) return bad('VMD 变体标题行之后没有可识别的坐标数据');
    return { ok: true, nat: Math.floor(total / 3), variant: 'vmd' };
  }
  const iCount = crdTitleEnd(raw);
  if (iCount >= raw.length) return bad('只有标题行，没有原子数行');
  const t = raw[iCount].trim().split(/\s+/).filter(Boolean);
  const n = parseInt(t[0], 10);
  if (!isIntStr(t[0]) || !(n > 0)) return bad(`原子数行「${raw[iCount].trim()}」不合法（应为整数，可带 EXT）`);
  return { ok: true, nat: n, variant: 'charmm', countLine: iCount };
}

/**
 * CHARMM CRD **没有元素列**，只有力场「原子类型」（N / CA / HN / NH3 / HD1 …）。
 * 力场类型的首字母几乎总是元素字母，所以按首字母猜；单字符类型直接就是元素。
 * 这只是猜测（CA 既可能是 α-碳，也可能是钙），调用方会给用户一条警告。
 */
function guessElementFromType(t) {
  const s = String(t || '').trim();
  if (!s) return 0;
  if (s.length === 1) return elementFromToken(s);
  return elementFromToken(s.charAt(0)) || elementFromToken(s);
}

export function readCRD(text, name) {
  const s = sniffCRD(text);
  if (!s.ok) throw new Error(`CRD 解析失败：${s.reason}`);
  const raw = text.split(/\r?\n/);
  const atoms = [];
  let noElement = false;
  const warnings = [];
  if (s.variant === 'charmm') {
    // 固定列优先（官方定义）；万一列位对不上（某些工具缩进不同），退回「按空白分词取第 5~7 个」。
    for (let i = s.countLine + 1, n = 0; n < s.nat && i < raw.length; i++) {
      const L = raw[i];
      if (!L.trim()) continue;
      let x = parseFloat(pdbField(L, 21, 30));
      let y = parseFloat(pdbField(L, 31, 40));
      let z = parseFloat(pdbField(L, 41, 50));
      let Z = guessElementFromType(pdbField(L, 17, 20));
      if (![x, y, z].every(isFinite)) {
        const t = L.trim().split(/\s+/);
        if (t.length < 7) continue;
        x = parseFloat(t[4]); y = parseFloat(t[5]); z = parseFloat(t[6]);
        if (![x, y, z].every(isFinite)) continue;
        if (!Z) Z = guessElementFromType(t[3]);
      }
      atoms.push({ Z, xyz: [x, y, z] });
      n++;
    }
    warnings.push('CHARMM CRD 没有元素列，元素是按力场原子类型的首字母猜的（如 CA→C、HN→H）；仅供参考。');
  } else {
    // VMD 变体：把标题行之后的所有数字按 3 个一组读成坐标（该格式不含元素信息）
    const i0 = raw.findIndex(l => l.trim() !== '');
    const nums = [];
    for (let i = i0 + 1; i < raw.length; i++) { for (const v of scanNums(raw[i])) nums.push(v); }
    const n = Math.floor(nums.length / 3);
    if (n < 1) throw new Error('CRD 解析失败：坐标数量不足 3 个');
    for (let i = 0; i < n; i++) {
      atoms.push({ Z: 0, xyz: [nums[i * 3], nums[i * 3 + 1], nums[i * 3 + 2]] });
    }
    noElement = true;                                   // 元素未知 → 渲染为占位灰球
  }
  if (!atoms.length) throw new Error('CRD 解析失败：未读到有效坐标');
  // CRD 也没有键信息 → 键级来源 'none'
  return molResult(name, atoms, false, null, null,
    { noElement, bondOrderSource: 'none', ...(warnings.length ? { warnings } : {}) });
}

// ================================================================ CIF
// IUCr CIF 1.1 要点（旧实现有两处违反）：
//   ① loop_ 体是**空白分隔的值序列，换行没有任何含义** —— 一行可能是半行记录，也可能塞了好几行记录。
//      旧实现把每一行当成一条记录，跨行的行会被整条丢掉（大晶胞 CIF 会莫名少原子）。
//   ② CIF 通常只给**不对称单元**，要应用 `_symmetry_equiv_pos_as_xyz` /
//      `_space_group_symop_operation_xyz` 才能还原整个晶胞 → 交给 symmetry.js 展开。
// 由 data_ 分块；块内 _cell_length_a/b/c + _cell_angle_alpha/beta/gamma 给晶胞，
// loop_ 里的 _atom_site_* 给原子（坐标多为分数坐标 _atom_site_fract_*，也有 _atom_site_Cartn_*）。
// 一个文件可含多个 data_ 块（VESTA 多相），优先取「有原子且晶胞非退化」的块。
export function sniffCIF(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text || text.length < 30) return bad('文件太小，不像 CIF');
  if (!/^\s*data_/m.test(text) && !/^\s*_cell_length_a\b/m.test(text) && !/^\s*_atom_site_/m.test(text)) {
    return bad('既没有 data_ 块，也没有 _cell_length_a / _atom_site_ 标签');
  }
  if (!/_atom_site_(fract|Cartn)_x\b/i.test(text)) return bad('缺少 _atom_site_ 坐标标签');
  return { ok: true };
}

/** 对称操作标签（新旧两套写法，大小写不敏感） */
const SYMOP_TAGS = new Set([
  '_symmetry_equiv_pos_as_xyz',
  '_space_group_symop_operation_xyz',
  '_space_group_symop.operation_xyz',
  '_symmetry_equiv_pos_as_xyz_',                     // 个别老文件带尾下划线
]);
const isSymopTag = (t) => SYMOP_TAGS.has(t) || /^_symmetry_equiv_pos_as_xyz/.test(t);

/** 把 loop 体的若干行扫成 token 序列（引号内的空格不拆；`#` 之后到行尾是注释） */
function cifTokens(lines) {
  const out = [];
  for (const s of lines) {
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\f') { i++; continue; }
      if (c === '#') break;                          // 行内注释
      if (c === "'" || c === '"') {
        const q = c;
        let j = i + 1, buf = '';
        while (j < s.length) {
          if (s[j] === q && (j + 1 >= s.length || /\s/.test(s[j + 1]))) break;
          buf += s[j]; j++;
        }
        out.push(buf);
        i = j + 1;
        continue;
      }
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j++;
      out.push(s.slice(i, j));
      i = j;
    }
  }
  return out;
}

function parseCIFBlock(lines) {
  const cellParams = {};
  const loops = [];
  const symopExprs = [];                              // 对称操作表达式（loop 或单值两种写法都收）
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) continue;
    if (/^loop_\s*$/i.test(t)) {
      const tags = [];
      let j = i + 1;
      while (j < lines.length && /^\s*_/.test(lines[j])) { tags.push(lines[j].trim().split(/\s+/)[0].toLowerCase()); j++; }
      // loop 体：一直收行到下一个 loop_ / data_ / 新建标签 / 分号文本块为止，再统一按 token 切记录
      const body = [];
      while (j < lines.length) {
        const r = lines[j].trim();
        if (r === '') { j++; continue; }
        if (r.startsWith('#') || r.startsWith(';') || /^loop_\s*$/i.test(r) || /^data_/i.test(r) || /^_/.test(r)) break;
        body.push(lines[j]);
        j++;
      }
      const toks = cifTokens(body);
      const ncol = tags.length || 1;
      const rows = [];
      for (let k = 0; k + ncol <= toks.length; k += ncol) rows.push(toks.slice(k, k + ncol));
      loops.push({ tags, rows });
      // 对称操作列
      const col = tags.findIndex(isSymopTag);
      if (col >= 0) for (const r of rows) if (r[col]) symopExprs.push(r[col]);
      i = j - 1;
      continue;
    }
    if (/^_/.test(t)) {
      // ⚠ CIF 标签里允许连字符（如 `_space_group_name_H-M_alt`）—— 早期正则只收
      //   [A-Za-z0-9_.] 会把这类标签整行丢掉，导致 k-path 自动判定读不到格心字母。
      const m = t.match(/^(_[^\s]+)\s+(.+)$/);
      if (m) {
        const key = m[1].toLowerCase();
        let v = m[2].trim();
        v = v.replace(/^['"]|['"]$/g, '');              // 去引号
        v = v.replace(/\(.*?\)\s*$/, '');               // 去不确定度 (3)
        cellParams[key] = v;
        if (isSymopTag(key)) symopExprs.push(v);        // 单值写法（一行一个操作）
      }
    }
  }
  return { cellParams, loops, symopExprs };
}

/**
 * CIF 的显式键（_geom_bond_*）。
 * 只在**原子没被对称展开**时可用：展开后下标与 _atom_site_label 不再一一对应，
 * 强行套用会把键连到错误的原子上 —— 那种情况退回距离判据（view 层自动兜底）。
 * @param {object[]} loops 本块的全部 loop
 * @param {object} siteLoop 含 _atom_site_* 的那个 loop
 * @param {number} nat 原子数
 * @returns {{i,j,order,type}[]|null}
 */
function cifBonds(loops, siteLoop, nat) {
  let bl = null;
  for (const lp of loops) {
    if (lp.tags.includes('_geom_bond_atom_site_label_1') && lp.tags.includes('_geom_bond_atom_site_label_2')) { bl = lp; break; }
  }
  if (!bl) return null;
  const iL1 = bl.tags.indexOf('_geom_bond_atom_site_label_1');
  const iL2 = bl.tags.indexOf('_geom_bond_atom_site_label_2');
  const iMul = bl.tags.indexOf('_geom_bond_multiplicity');
  const iTy = Math.max(bl.tags.indexOf('_geom_bond_type'), bl.tags.indexOf('_ccdc_geom_bond_type'));
  // 标签 → 下标（优先 _atom_site_label，没有就用元素符号列）
  let iLab = siteLoop.tags.indexOf('_atom_site_label');
  if (iLab < 0) iLab = siteLoop.tags.indexOf('_atom_site_type_symbol');
  if (iLab < 0) return null;
  const idxOf = new Map();
  siteLoop.rows.forEach((row, k) => { if (k < nat && row[iLab] != null) idxOf.set(String(row[iLab]), k); });
  const out = [];
  for (const row of bl.rows) {
    const a = idxOf.get(String(row[iL1])), b = idxOf.get(String(row[iL2]));
    if (a === undefined || b === undefined || a === b) continue;
    let order = 1, type = 'solid';
    if (iMul >= 0) {
      const m = parseFloat(String(row[iMul]).replace(/\(.*?\)/, ''));
      if (isFinite(m)) order = Math.max(1, Math.min(3, Math.round(m)));
    }
    if (iTy >= 0) {
      const t = String(row[iTy]).replace(/['"]/g, '').trim().toUpperCase();
      if (t === 'D' && order < 2) order = 2;
      else if (t === 'T' && order < 3) order = 3;
      else if (t === 'A') type = 'aromatic';
    }
    out.push(bondRec(a, b, order, type));
  }
  return dedupeBonds(out);
}

export function readCIF(text, name) {
  const s = sniffCIF(text);
  if (!s.ok) throw new Error(`CIF 解析失败：${s.reason}`);
  const rawLines = text.split(/\r?\n/);
  const blocks = [];
  let cur = null;
  for (const L of rawLines) {
    if (/^data_/i.test(L.trim())) { cur = { lines: [] }; blocks.push(cur); continue; }
    if (cur) cur.lines.push(L);
  }
  if (!blocks.length) blocks.push({ lines: rawLines });

  const cands = [];
  const warnings = [];
  const num0 = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/\(.*?\)/, '')); return isFinite(x) ? x : NaN; };
  let bestCell = null;                                 // 全文件范围内第一个「非退化晶胞」
  let totalOps = 0, totalExpanded = 0;
  // 空间群符号（v1.13.0）：只取 P/I/F/C/R 格心字母给 k-path 自动判定用，
  // 不做点群/空间群判定（需要原子坐标 + 对称操作枚举，见 geom/crystal.js）。
  let sgHM = null, sgIT = '', sgSystemRaw = null;
  for (const b of blocks) {
    const { cellParams, loops, symopExprs } = parseCIFBlock(b.lines);
    if (!sgHM) {
      sgHM = cellParams['_space_group_name_h-m_alt']
        || cellParams['_symmetry_space_group_name_h-m'] || null;
      sgIT = cellParams['_space_group_it_number']
        || cellParams['_symmetry_int_tables_number'] || '';
      // 新式/旧式 CIF 的晶系标签（很多文件只给空间群，下面再用 IT 号兜底）
      sgSystemRaw = cellParams['_space_group_crystal_system']
        || cellParams['_symmetry_cell_setting'] || null;
    }
    // 晶胞「先到先得」：必须在 siteLoop 检查之前，否则「有晶胞无原子」的块会被跳过、真晶胞丢失。
    {
      const a0 = num0(cellParams['_cell_length_a']), b0 = num0(cellParams['_cell_length_b']), c0 = num0(cellParams['_cell_length_c']);
      let al0 = num0(cellParams['_cell_angle_alpha']), be0 = num0(cellParams['_cell_angle_beta']), ga0 = num0(cellParams['_cell_angle_gamma']);
      if (!isFinite(al0)) al0 = 90; if (!isFinite(be0)) be0 = 90; if (!isFinite(ga0)) ga0 = 90;
      if (!bestCell && [a0, b0, c0, al0, be0, ga0].every(isFinite) && !isDummyCell(a0, b0, c0)) {
        const v = cellVectorsFromParams(a0, b0, c0, al0, be0, ga0);
        if (v) bestCell = { cellVec: v, cellParams: { a: a0, b: b0, c: c0, alpha: al0, beta: be0, gamma: ga0 } };
      }
    }
    // 找含 _atom_site_* 的 loop
    let siteLoop = null;
    for (const lp of loops) {
      if (lp.tags.some(t => /^_atom_site_(fract|cartn)_x$/.test(t))) { siteLoop = lp; break; }
    }
    if (!siteLoop) continue;
    const idx = (tag) => siteLoop.tags.indexOf(tag);
    const fract = idx('_atom_site_fract_x') >= 0;
    const ix = idx(fract ? '_atom_site_fract_x' : '_atom_site_cartn_x');
    const iy = idx(fract ? '_atom_site_fract_y' : '_atom_site_cartn_y');
    const iz = idx(fract ? '_atom_site_fract_z' : '_atom_site_cartn_z');
    let iType = idx('_atom_site_type_symbol');
    if (iType < 0) iType = idx('_atom_site_label');
    if (ix < 0 || iy < 0 || iz < 0) continue;

    const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/\(.*?\)/, '')); return isFinite(x) ? x : NaN; };
    let a = num(cellParams['_cell_length_a']), bb = num(cellParams['_cell_length_b']), c = num(cellParams['_cell_length_c']);
    let al = num(cellParams['_cell_angle_alpha']), be = num(cellParams['_cell_angle_beta']), ga = num(cellParams['_cell_angle_gamma']);
    if (!isFinite(al)) al = 90; if (!isFinite(be)) be = 90; if (!isFinite(ga)) ga = 90;
    const cellOK = isFinite(a) && isFinite(bb) && isFinite(c) && !isDummyCell(a, bb, c);
    const cellVec = (isFinite(a) && isFinite(bb) && isFinite(c)) ? cellVectorsFromParams(a, bb, c, al, be, ga) : null;

    const rawAtoms = [];                               // {Z, f} 或 {Z, xyz}
    for (const row of siteLoop.rows) {
      const t = row;
      if (Math.max(ix, iy, iz, iType) >= t.length) continue;
      const fx = num(t[ix]), fy = num(t[iy]), fz = num(t[iz]);
      if (![fx, fy, fz].every(isFinite)) continue;
      const Z = iType >= 0 ? elementFromToken(t[iType]) : 0;
      if (fract) rawAtoms.push({ Z, f: [fx, fy, fz] });
      else rawAtoms.push({ Z, xyz: [fx, fy, fz] });
    }
    if (!rawAtoms.length) continue;

    // ---- 应用对称操作，把不对称单元展开成整个晶胞 ----
    // 只在**晶胞真实存在**时展开：小分子 CIF 常用 a=b=c=1 作占位，此时坐标本来就是笛卡尔量级，
    // 一旦按分数坐标取模 [0,1) 会被压成一团（这也是为什么不展开无晶胞的块）。
    const { ops } = parseSymops(symopExprs);
    let atoms;
    if (cellOK && cellVec) {
      const base = fract
        ? rawAtoms.map(x => ({ Z: x.Z, f: x.f }))
        : rawAtoms.map(x => ({ Z: x.Z, f: cartToFract(x.xyz, cellVec) })).filter(x => x.f);
      const ex = expandSymmetry(base, ops, { maxAtoms: 20000 });
      atoms = ex.atoms.map(x => ({ Z: x.Z, xyz: fractToCart(x.f, cellVec) }));
      if (ex.atoms.length !== rawAtoms.length) {
        totalExpanded++;
        if (ex.capped) warnings.push(`对称操作展开后原子数超过 20000，已截断（请检查该 CIF 的对称操作是否异常）。`);
      }
      totalOps = Math.max(totalOps, ex.ops);
    } else {
      // 无真晶胞：fract 标签下的数值其实就是笛卡尔坐标（Multiwfn/VESTA 导出的常见写法），按原值用
      atoms = rawAtoms.map(x => ({ Z: x.Z, xyz: x.f || x.xyz }));
    }
    // 显式键只在「没做对称展开」时可信：展开后原子按元素重排，cifBonds 里
    // 用 _atom_site_label 映射到的仍是**原始不对称单元的下标**，不能再拿去索引展开后的原子
    // （否则会全落到前几个同元素原子上，例如 TbNbO4 的 5 根 Nb–Nb 假键）。
    // 即使展开后原子数不变，只要存在非恒等操作，原子顺序也可能被 expandSymmetry 重排；
    // cifBonds 用原始 label→原始下标，重排后会连错原子，因此这种情况一律回退距离判据。
    const nonIdentitySym = symopExprs.some(op => !/^\s*x\s*,\s*y\s*,\s*z\s*$/i.test(String(op)));
    const expanded = atoms.length !== rawAtoms.length || nonIdentitySym;
    const bonds = expanded ? null : cifBonds(loops, siteLoop, atoms.length);
    cands.push({ atoms, cellOK, cellVec, cellParams: { a, b: bb, c, alpha: al, beta: be, gamma: ga }, rawCount: rawAtoms.length, bonds });
  }
  if (!cands.length) throw new Error('CIF 解析失败：未找到含有效原子坐标的 _atom_site_ 块');
  // 原子取第一个有原子的块；晶胞必须取原子所在块（坐标按它展开），否则坐标与盒子错位。
  const atomB = cands[0];
  const cellSrc = (atomB.cellOK && atomB.cellVec) ? atomB : bestCell;
  const hasCell = !!cellSrc;
  const extra = {};
  if (warnings.length) extra.warnings = warnings;
  if (atomB.bonds) extra.bonds = atomB.bonds;
  extra.bondOrderSource = atomB.bonds ? 'explicit' : 'none';
  extra.symmetry = { ops: totalOps, from: atomB.rawCount, to: atomB.atoms.length };
  if (sgHM) extra.spaceGroup = { hm: sgHM, itNumber: sgIT };
  // 统一的「文件声明晶系」：显式标签优先，其次用空间群 IT 号推（CIF 通常没有显式标签）。
  extra.declaredSystem = declaredSystemKey(sgSystemRaw) || systemFromITNumber(sgIT) || null;
  return molResult(name, atomB.atoms, hasCell, cellSrc ? cellSrc.cellVec : null, cellSrc ? cellSrc.cellParams : null, extra);
}

// ================================================================ GROMACS .gro
// 格式：标题 / 原子数 / N 行原子 / 盒向量（3 或 9 个值）。
// 坐标与盒向量单位都是 nm → 本查看器统一换算成 Å（×10）。
// 原子行固定列：残基号 1-5、残基名 6-10、原子名 11-15、原子号 16-20、x 21-28、y 29-36、z 37-44；
// 后面的速度列忽略。
//
// .gro 没有元素字段，元素只能从残基/原子名推断。不能直接对 CA 用 elementFromToken（会得到钙）：
// 蛋白质里的 CA 是 α-碳。这里先用残基名识别离子（NA/CL/CA/MG/ZN…），否则把
// C/N/O/S/P/H 开头的常见力场原子名按首字母归类（CA/CB/CD → C，OW/HW → O/H）。

const GRO_ION_RES = new Set([
  'NA', 'CL', 'K', 'MG', 'CA', 'ZN', 'FE', 'CU', 'MN', 'CO', 'NI', 'LI', 'AL',
  'BR', 'IOD', 'F', 'SR', 'BA', 'CS', 'RB', 'CD', 'HG', 'PB', 'AG', 'AU', 'PT',
]);

function groElement(resName, atomName) {
  const r = String(resName || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (GRO_ION_RES.has(r)) {
    const z = elementFromToken(r);
    if (z) return z;
  }
  const a = String(atomName || '').trim().replace(/^[0-9]+/, '');
  const first = a.charAt(0).toUpperCase();
  if ('CNOSPH'.includes(first)) return elementFromToken(first);
  return elementFromToken(a);
}

/** 解析一行 .gro 原子；不是原子行（列宽/数字不对）返回 null */
function parseGroAtom(line) {
  if (!line || line.length < 44) return null;
  const x = parseFloat(line.slice(20, 28));
  const y = parseFloat(line.slice(28, 36));
  const z = parseFloat(line.slice(36, 44));
  if (![x, y, z].every(Number.isFinite)) return null;
  return {
    resName: line.slice(5, 10).trim(),
    atomName: line.slice(10, 15).trim(),
    xyz: [x * 10, y * 10, z * 10],       // nm → Å
  };
}

/** 解析 .gro 盒向量：3 值 = 正交；9 值 = GROMACS 三斜顺序（nm） */
function groCell(line) {
  const v = line.trim().split(/\s+/).map(Number);
  if (!(v.length === 3 || v.length === 9) || !v.every(Number.isFinite)) return null;
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  if (v.length === 3) {
    C[0][0] = v[0] * 10; C[1][1] = v[1] * 10; C[2][2] = v[2] * 10;
  } else {
    // v1x v2y v3z v1y v1z v2x v2z v3x v3y
    C[0][0] = v[0] * 10; C[1][1] = v[1] * 10; C[2][2] = v[2] * 10;
    C[0][1] = v[3] * 10; C[0][2] = v[4] * 10;
    C[1][0] = v[5] * 10; C[1][2] = v[6] * 10;
    C[2][0] = v[7] * 10; C[2][1] = v[8] * 10;
  }
  return { C, v };
}

export function sniffGRO(text) {
  const bad = (reason) => ({ ok: false, reason });
  if (!text || text.length < 20) return bad('文件太小，不像 GROMACS .gro');
  const nextLine = makeLineCursor(text);
  const title = nextLine(), nLine = nextLine();
  if (title === null || nLine === null) return bad('行数不足');
  const n = parseInt(nLine.trim(), 10);
  if (!Number.isInteger(n) || n <= 0) return bad('第 2 行不是有效的原子数');
  const have = Math.min(n, 20);
  for (let i = 0; i < have; i++) {
    const L = nextLine();
    if (L === null || !parseGroAtom(L)) return bad(`第 ${3 + i} 行不是合法原子行（固定列宽不匹配）`);
  }
  for (let i = have; i < n; i++) if (nextLine() === null) return bad('原子行数量不足');
  const cellLine = nextLine();
  if (!cellLine || !groCell(cellLine)) return bad('缺少 3 或 9 个数值的盒向量行');
  return { ok: true, nat: n };
}

export function readGRO(text, name) {
  const s = sniffGRO(text);
  if (!s.ok) throw new Error(`GROMACS .gro 解析失败：${s.reason}`);
  const lines = text.split(/\r?\n/);
  const n = parseInt(lines[1].trim(), 10);
  const atoms = [];
  for (let i = 0; i < n; i++) {
    const a = parseGroAtom(lines[2 + i]);
    if (!a) throw new Error(`GROMACS .gro 解析失败：第 ${3 + i} 行不是合法原子行`);
    atoms.push({ Z: groElement(a.resName, a.atomName), xyz: a.xyz });
  }
  const cellLine = lines[2 + n];
  const box = groCell(cellLine);
  const warnings = [];
  if (!box) warnings.push('未读到有效盒向量，按无晶胞结构处理');
  if (atoms.some(a => !a.Z)) warnings.push('部分原子名无法推断元素，已用灰色兜底球显示');
  // 允许多帧拼接的 .gro；首帧之后的盒向量可能不同，当前数据模型只有一份 cell。
  const consumed = 3 + n;                    // 标题 + 原子数 + n 原子 + 盒
  if (lines.slice(consumed).some(L => L.trim())) {
    warnings.push('检测到多帧 .gro：当前只读取第 0 帧（逐帧坐标暂不导入）');
  }
  const cellVec = box ? box.C : null;
  const cellParams = cellVec ? paramsFromVectors(cellVec) : null;
  const hasCell = !!cellParams && Math.abs(cellParams.a) > 1e-9 && Math.abs(cellParams.b) > 1e-9
    && Math.abs(cellParams.c) > 1e-9;
  return molResult(name, atoms, hasCell, cellVec, cellParams, {
    warnings: warnings.length ? warnings : undefined,
  });
}

// ---------------------------------------------------------------- 扩展名提示
export const MOL_EXTS = {
  xyz: ['.xyz'],
  pdb: ['.pdb', '.ent'],
  mol2: ['.mol2', '.mol'],
  mdl: [],                       // MDL molfile 也常用 .mol，靠内容区分（V2000/V3000 标记）
  crd: ['.crd', '.cor'],
  cif: ['.cif'],
  gro: ['.gro'],
  gjf: ['.gjf', '.com'],
};

/** 供 FORMATS 注册表使用：每种纯分子格式自带 sniff / parse（顺序即尝试顺序） */
export const MOL_FORMATS = [
  { kind: 'mol2', sniff: sniffMOL2, parse: readMOL2, exts: MOL_EXTS.mol2 },
  { kind: 'mdl', sniff: sniffMDL, parse: readMDL, exts: MOL_EXTS.mdl },
  { kind: 'pdb', sniff: sniffPDB, parse: readPDB, exts: MOL_EXTS.pdb },
  { kind: 'cif', sniff: sniffCIF, parse: readCIF, exts: MOL_EXTS.cif },
  { kind: 'crd', sniff: sniffCRD, parse: readCRD, exts: MOL_EXTS.crd },
  { kind: 'xyz', sniff: sniffXYZ, parse: readXYZ, exts: MOL_EXTS.xyz },
  { kind: 'gro', sniff: sniffGRO, parse: readGRO, exts: MOL_EXTS.gro },
  { kind: 'gjf', sniff: sniffGJF, parse: readGJF, exts: MOL_EXTS.gjf },
];
