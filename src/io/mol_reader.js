// mol_reader.js -- 纯分子格式（xyz / pdb / mol2 / mdl mol / crd / cif）解析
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

import { elementFromToken } from './elements.js';
import { parseSymops, expandSymmetry, fractToCart, cartToFract } from './symmetry.js';

const NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][+-]?\d+)?$/;
const isNum = (s) => NUM_RE.test(String(s).trim());
const isIntStr = (s) => /^[+-]?\d+$/.test(String(s).trim());

/**
 * 由晶胞参数 (a,b,c, α,β,γ) 生成三条晶胞向量（Å），标准晶体学约定：
 *   a 沿 x 轴；b 在 xy 平面（夹角 γ）；c 由 α/β 的余弦关系解出。
 * @returns {number[][]|null} [C0,C1,C2]，参数退化时返回 null
 */
export function cellVectorsFromParams(a, b, c, alpha, beta, gamma) {
  if (!(a > 0 && b > 0 && c > 0)) return null;
  const al = alpha * Math.PI / 180, be = beta * Math.PI / 180, ga = gamma * Math.PI / 180;
  const sg = Math.sin(ga), cg = Math.cos(ga), cb = Math.cos(be), ca = Math.cos(al);
  if (Math.abs(sg) < 1e-9) return null;
  const cx = c * cb;
  const cy = c * (ca - cb * cg) / sg;
  const cz2 = c * c - cx * cx - cy * cy;
  if (!(cz2 > 0)) return null;
  return [[a, 0, 0], [b * cg, b * sg, 0], [cx, cy, Math.sqrt(cz2)]];
}

/** 组装 viewer 用的结果对象（无体数据） */
function molResult(name, atoms, hasCell, cellVec, cellParams, extra) {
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

// ================================================================ XYZ
// 格式：第 1 行原子数 N；第 2 行注释；其后 N 行「元素 x y z」（Å，笛卡尔）。
export function sniffXYZ(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text || text.length < 8) return bad('文件太小，不像 XYZ');
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  if (i >= lines.length) return bad('空文件');
  const n = parseInt(lines[i].trim(), 10);
  if (!isFinite(n) || n <= 0 || !isIntStr(lines[i].trim())) {
    return bad(`第 1 行「${lines[i].trim()}」不是原子数（XYZ 首行必须是整数）`);
  }
  if (n > 5e6) return bad(`原子数 ${n} 过大`);
  i++;                                                  // 注释行
  if (i >= lines.length) return bad('缺少注释行');
  i++;
  if (i >= lines.length) return bad('缺少原子坐标行');
  let seen = 0;
  for (let k = 0; k < n; k++, i++) {
    if (i >= lines.length) return bad(`原子数声明 ${n} 个，实际只有 ${seen} 行坐标`);
    const t = lines[i].trim().split(/\s+/);
    if (t.length < 4) return bad(`第 ${i + 1} 行字段不足 4 个（应为 元素 x y z）`);
    if (!/^[A-Za-z]/.test(t[0])) return bad(`第 ${i + 1} 行首字段「${t[0]}」不是元素符号`);
    if (!isNum(t[1]) || !isNum(t[2]) || !isNum(t[3])) return bad(`第 ${i + 1} 行坐标不是数字`);
    seen++;
  }
  return { ok: true, nat: n };
}

export function readXYZ(text, name) {
  const s = sniffXYZ(text);
  if (!s.ok) throw new Error(`XYZ 解析失败：${s.reason}`);
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  const n = parseInt(lines[i].trim(), 10);
  i += 2;                                               // 原子数 + 注释
  const atoms = [];
  for (let k = 0; k < n; k++, i++) {
    const t = lines[i].trim().split(/\s+/);
    atoms.push({ Z: elementFromToken(t[0]), xyz: [parseFloat(t[1]), parseFloat(t[2]), parseFloat(t[3])] });
  }
  return molResult(name, atoms, false, null, null);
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
  const lines = text.split(/\r?\n/);
  let n = 0, badCoord = 0;
  for (const L of lines) {
    const rec = L.slice(0, 6);
    if (rec === 'ATOM  ' || rec === 'HETATM') {
      const x = pdbField(L, 31, 38), y = pdbField(L, 39, 46), z = pdbField(L, 47, 54);
      if (isNum(x) && isNum(y) && isNum(z)) n++; else badCoord++;
    }
  }
  if (!n) return bad(badCoord ? `有 ${badCoord} 条 ATOM/HETATM 记录但坐标不是数字` : '没有 ATOM / HETATM 记录');
  return { ok: true, nat: n };
}

export function readPDB(text, name) {
  const s = sniffPDB(text);
  if (!s.ok) throw new Error(`PDB 解析失败：${s.reason}`);
  const lines = text.split(/\r?\n/);
  let cellParams = null;
  const atoms = [];
  let inModel = false;
  // altLoc（第 17 列）：同一残基的原子可能有多套构象（A/B/C…），全读进来会让球棍模型重叠成一团。
  // PDB v3.3 的约定是「每个原子只保留一种构象」——这里按残基记住先出现的那种，其余丢弃。
  const altSeen = new Map();
  for (const L of lines) {
    const rec = L.slice(0, 6);
    if (rec === 'CRYST1' && !cellParams) {
      const a = parseFloat(pdbField(L, 7, 15)), b = parseFloat(pdbField(L, 16, 24)), c = parseFloat(pdbField(L, 25, 33));
      const al = parseFloat(pdbField(L, 34, 40)), be = parseFloat(pdbField(L, 41, 47)), ga = parseFloat(pdbField(L, 48, 54));
      if ([a, b, c, al, be, ga].every(v => isFinite(v))) cellParams = { a, b, c, alpha: al, beta: be, gamma: ga };
      continue;
    }
    if (rec === 'MODEL ') { inModel = true; continue; }
    if (rec === 'ENDMDL') { if (atoms.length) break; else continue; }   // 多帧轨迹：只取第一帧
    if (rec === 'ATOM  ' || rec === 'HETATM') {
      const x = parseFloat(pdbField(L, 31, 38)), y = parseFloat(pdbField(L, 39, 46)), z = parseFloat(pdbField(L, 47, 54));
      if (![x, y, z].every(isFinite)) continue;
      const altLoc = pdbField(L, 17, 17);
      if (altLoc) {
        const key = `${pdbField(L, 22, 22)}|${pdbField(L, 23, 26)}|${pdbField(L, 18, 21)}`;   // 链|残基号|残基名
        const prev = altSeen.get(key);
        if (prev === undefined) altSeen.set(key, altLoc);
        else if (prev !== altLoc) continue;      // 已有另一种构象 → 这一行属于被丢弃的那套
      }
      // 元素：优先 77-78 列（权威）；再退化到行尾最后一个字段；最后用 13-16 列原子名
      let Z = elementFromToken(pdbField(L, 77, 78));
      if (!Z) { const tk = L.trim().split(/\s+/); Z = elementFromToken(tk[tk.length - 1]); }
      if (!Z) Z = elementFromToken(pdbField(L, 13, 16));
      atoms.push({ Z, xyz: [x, y, z] });
      continue;
    }
    if (rec === 'END   ' && !inModel) break;
  }
  if (!atoms.length) throw new Error('PDB 解析失败：未读到任何原子坐标');
  // a=b=c=1 是 PDB 规定的「无晶胞」占位值
  const hasCell = !!(cellParams && !isDummyCell(cellParams.a, cellParams.b, cellParams.c));
  const cellVec = cellParams ? cellVectorsFromParams(cellParams.a, cellParams.b, cellParams.c, cellParams.alpha, cellParams.beta, cellParams.gamma) : null;
  return molResult(name, atoms, hasCell && !!cellVec, cellVec, cellParams);
}

// ================================================================ MOL2 (Tripos)
// @<TRIPOS>ATOM 行：id name x y z type [subst_id subst_name [charge]]
// type 是 SYBYL 类型（C.3 / N.am / C.ar / Cl），取点号前的字母作元素。
export function sniffMOL2(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text) return bad('空文件');
  if (!/@<TRIPOS>MOLECULE/i.test(text)) return bad('缺少 @<TRIPOS>MOLECULE 段（不是 Tripos MOL2）');
  const m = text.match(/@<TRIPOS>ATOM\b[^\n]*\n([\s\S]*?)(?=@<TRIPOS>|$\n?)/i);
  if (!m) return bad('缺少 @<TRIPOS>ATOM 段');
  const rows = m[1].split(/\r?\n/).filter(s => s.trim() !== '');
  if (!rows.length) return bad('@<TRIPOS>ATOM 段没有原子');
  const t = rows[0].trim().split(/\s+/);
  if (t.length < 6 || !isNum(t[2]) || !isNum(t[3]) || !isNum(t[4])) {
    return bad('@<TRIPOS>ATOM 首行字段不足（应至少 id name x y z type）');
  }
  return { ok: true, nat: rows.length };
}

export function readMOL2(text, name) {
  const s = sniffMOL2(text);
  if (!s.ok) throw new Error(`MOL2 解析失败：${s.reason}`);
  const m = text.match(/@<TRIPOS>ATOM\b[^\n]*\n([\s\S]*?)(?=@<TRIPOS>|$)/i);
  const rows = m[1].split(/\r?\n/).filter(x => x.trim() !== '');
  const atoms = [];
  for (const R of rows) {
    const t = R.trim().split(/\s+/);
    if (t.length < 6) continue;
    const x = parseFloat(t[2]), y = parseFloat(t[3]), z = parseFloat(t[4]);
    if (![x, y, z].every(isFinite)) continue;
    const Z = elementFromToken(t[5]) || elementFromToken(t[1]);   // type 优先，其次 name
    atoms.push({ Z, xyz: [x, y, z] });
  }
  if (!atoms.length) throw new Error('MOL2 解析失败：@<TRIPOS>ATOM 段没有有效原子');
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
  return molResult(name, atoms, hasCell, cellVec, cellParams);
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

export function sniffMDL(text) {
  const bad = (r) => ({ ok: false, reason: r });
  if (!text) return bad('空文件');
  const lines = text.split(/\r?\n/);
  if (lines.length < 4) return bad('行数不足 4，不像 MDL molfile');
  const cnt = lines[3] || '';
  if (!/V(2000|3000)/i.test(cnt)) return bad('第 4 行缺少 V2000 / V3000 标记（不是 MDL molfile）');
  if (/V3000/i.test(cnt)) {
    const m = /^M\s+V30\s+COUNTS\s+(\d+)\s+(\d+)/m.exec(text);
    if (!m) return bad('V3000 文件缺少「M  V30 COUNTS 原子数 键数」行');
    const na = parseInt(m[1], 10);
    if (!(na > 0)) return bad(`V3000 COUNTS 的原子数「${m[1]}」不合法`);
    return { ok: true, nat: na, v3000: true };
  }
  const na = parseInt(cnt.trim().split(/\s+/)[0], 10);
  if (!isFinite(na) || na <= 0) return bad(`计数行「${cnt.trim()}」的原子数不合法`);
  if (lines.length < 4 + na) return bad(`声明 ${na} 个原子，实际只有 ${lines.length - 4} 行`);
  return { ok: true, nat: na, v3000: false };
}

/** V3000：从 M  V30 记录里取 ATOM 段的原子 */
function readMDLV3000Atoms(text) {
  const recs = collectV30Records(text);
  const atoms = [];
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
    atoms.push({ Z: elementFromToken(m[2]), xyz: [x, y, z] });
  }
  return atoms;
}

export function readMDL(text, name) {
  const s = sniffMDL(text);
  if (!s.ok) throw new Error(`MDL molfile 解析失败：${s.reason}`);
  let atoms;
  if (s.v3000) {
    atoms = readMDLV3000Atoms(text);
  } else {
    const lines = text.split(/\r?\n/);
    const na = parseInt(lines[3].trim().split(/\s+/)[0], 10);
    atoms = [];
    for (let i = 0; i < na; i++) {
      const t = (lines[4 + i] || '').trim().split(/\s+/);
      if (t.length < 4) continue;
      const x = parseFloat(t[0]), y = parseFloat(t[1]), z = parseFloat(t[2]);
      if (![x, y, z].every(isFinite)) continue;
      atoms.push({ Z: elementFromToken(t[3]), xyz: [x, y, z] });
    }
  }
  if (!atoms.length) throw new Error('MDL molfile 解析失败：原子块没有有效原子');
  return molResult(name, atoms, false, null, null);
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
  const raw = text.split(/\r?\n/);
  if (!raw.length) return bad('空文件');
  const firstTxt = raw.find(l => l.trim() !== '') || '';
  if (!(/^\*/.test(firstTxt.trim()) || /^TITLE\b/i.test(firstTxt.trim()))) {
    return bad('首行不是标题行（CHARMM 以 * 开头，VMD 变体以 TITLE 开头）');
  }
  if (/^TITLE\b/i.test(firstTxt.trim())) {
    // VMD 变体：标题行之后全是打包坐标
    let total = 0;
    const i0 = raw.findIndex(l => l.trim() !== '');
    for (let i = i0 + 1; i < raw.length; i++) total += scanNums(raw[i]).length;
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
  return molResult(name, atoms, false, null, null, { noElement, ...(warnings.length ? { warnings } : {}) });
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
      const m = t.match(/^(_[A-Za-z0-9_.]+)\s+(.+)$/);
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
  let bestCell = null;                                 // 全文件范围内第一个「非退化晶胞」
  let totalOps = 0, totalExpanded = 0;
  for (const b of blocks) {
    const { cellParams, loops, symopExprs } = parseCIFBlock(b.lines);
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
    // 晶胞与原子可能分处两个 data_ 块（VESTA 多相 CIF 常见）：晶胞「先到先得」，与块内有没有原子无关，
    // 否则先遇到「有晶胞无原子」的块就会错过真晶胞。
    if (!bestCell && cellOK && cellVec) bestCell = { cellVec, cellParams: { a, b: bb, c, alpha: al, beta: be, gamma: ga } };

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
    cands.push({ atoms, cellOK, cellVec, cellParams: { a, b: bb, c, alpha: al, beta: be, gamma: ga }, rawCount: rawAtoms.length });
  }
  if (!cands.length) throw new Error('CIF 解析失败：未找到含有效原子坐标的 _atom_site_ 块');
  // 原子取第一个有原子的块；晶胞优先取全文件第一个非退化晶胞，其次退回原子所在块自己的晶胞。
  const atomB = cands[0];
  const cellSrc = bestCell || (atomB.cellOK && atomB.cellVec ? atomB : null);
  const hasCell = !!cellSrc;
  const extra = {};
  if (warnings.length) extra.warnings = warnings;
  extra.symmetry = { ops: totalOps, from: atomB.rawCount, to: atomB.atoms.length };
  return molResult(name, atomB.atoms, hasCell, cellSrc ? cellSrc.cellVec : null, cellSrc ? cellSrc.cellParams : null, extra);
}

// ---------------------------------------------------------------- 扩展名提示
export const MOL_EXTS = {
  xyz: ['.xyz'],
  pdb: ['.pdb', '.ent'],
  mol2: ['.mol2', '.mol'],
  mdl: [],                       // MDL molfile 也常用 .mol，靠内容区分（V2000/V3000 标记）
  crd: ['.crd', '.cor'],
  cif: ['.cif'],
};

/** 供 FORMATS 注册表使用：每种纯分子格式自带 sniff / parse（顺序即尝试顺序） */
export const MOL_FORMATS = [
  { kind: 'mol2', sniff: sniffMOL2, parse: readMOL2, exts: MOL_EXTS.mol2 },
  { kind: 'mdl', sniff: sniffMDL, parse: readMDL, exts: MOL_EXTS.mdl },
  { kind: 'pdb', sniff: sniffPDB, parse: readPDB, exts: MOL_EXTS.pdb },
  { kind: 'cif', sniff: sniffCIF, parse: readCIF, exts: MOL_EXTS.cif },
  { kind: 'crd', sniff: sniffCRD, parse: readCRD, exts: MOL_EXTS.crd },
  { kind: 'xyz', sniff: sniffXYZ, parse: readXYZ, exts: MOL_EXTS.xyz },
];
