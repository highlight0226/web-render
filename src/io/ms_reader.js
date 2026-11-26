// ms_reader.js -- Materials Studio .xsd / .xtd 读取（零依赖，纯字符串 XML）
//
// 格式依据：ASE `ase/io/xsd.py` 的 read_xsd() / _write_xsd_html()，以及 MS 导出的 xsd 文档。
//   <XSD> → <AtomisticTreeRoot>
//     · 周期体系：<SymmetrySystem> → <MappingSet> → <MappingFamily> → <IdentityMapping>
//         - <Atom3d Components="C" XYZ="u,v,w" ID="4"/>   ← XYZ 是**分数坐标**
//         - <SpaceGroup AVector="x,y,z" BVector="..." CVector="..." System="Triclinic"
//                       LongName="P 1" ITNumber="1" OrientationBase="C along Z, B in YZ plane"/>
//     · 非周期体系：<Molecule>
//         - <Atom3d Components="C" XYZ="x,y,z" ID="3"/>   ← XYZ 是**笛卡尔坐标**
//     · 连接：<Bond Connects="4,5"/>（引用 Atom3d 的 ID），键级 MS 常规文件不写 → 默认单键
//
// ⚠ 为什么不用 DOMParser：tools/selftest.mjs 跑在纯 Node 里（没有 DOM），而解析逻辑必须
//   浏览器 / 自测**同一份**，否则会出现「浏览器能读、单测读不了」。这里只实现 MS 文档
//   实际用到的 XML 子集：元素、属性、自闭合、注释、CDATA、XML 声明、实体、命名空间前缀。
//
// ⚠ .xtd 只是**索引文档**（XML），逐帧坐标存放在同目录同名隐藏 .trj 里（MS 私有二进制，
//   无公开规范）。本模块只读 xtd 里的结构并明确告警，不逆向 .trj —— 轨迹请在 MS 里
//   导出 .xyz / .arc 后再载入（见 docs/ROADMAP.md 的 v2 说明）。

import { elementFromToken } from './elements.js';
import { fractToCart } from './symmetry.js';
import { paramsFromVectors, cellVolume } from '../geom/cell.js';
import { declaredSystemKey } from '../geom/crystal.js';
import { molResult } from './mol_reader.js';
import { registerFormat } from './format_registry.js';

const lc = (s) => String(s).toLowerCase();

// ---------------------------------------------------------------- 极简 XML 解析器

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, k) => {
    if (k[0] === '#') {
      const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10FFFF ? String.fromCodePoint(n) : m;
    }
    return ENT[k] !== undefined ? ENT[k] : m;
  });
}

/** 找标签的 '>'，跳过引号内部（属性值里出现 '>' 是合法 XML） */
function tagEnd(s, start) {
  let q = '';
  for (let k = start; k < s.length; k++) {
    const ch = s[k];
    if (q) { if (ch === q) q = ''; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '>') return k;
  }
  return s.length - 1;
}

function parseTag(raw) {
  const m = raw.match(/^\s*([^\s/>]+)/);
  if (!m) return null;
  const tag = m[1].replace(/^.*:/, '');              // 去命名空间前缀（ms:Atom3d → Atom3d）
  const attrs = {};
  const re = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g;
  re.lastIndex = m[0].length;
  let x;
  while ((x = re.exec(raw))) {
    const key = x[1].replace(/^.*:/, '').toLowerCase();
    const v = x[2] !== undefined ? x[2] : (x[3] !== undefined ? x[3] : x[4]);
    attrs[key] = decode(v);
  }
  return { tag, attrs };
}

/** 解析成 {tag, attrs, children, text} 树；根节点 tag='#doc' */
export function parseXML(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const root = { tag: '#doc', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { stack[stack.length - 1].text += src.slice(i); break; }
    if (lt > i) stack[stack.length - 1].text += src.slice(i, lt);
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4); i = e < 0 ? src.length : e + 3; continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      stack[stack.length - 1].text += src.slice(lt + 9, e < 0 ? src.length : e);
      i = e < 0 ? src.length : e + 3; continue;
    }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) { i = tagEnd(src, lt + 2) + 1; continue; }
    const e = tagEnd(src, lt + 1);
    let raw = src.slice(lt + 1, e).trim();
    i = e + 1;
    if (raw[0] === '/') { if (stack.length > 1) stack.pop(); continue; }
    const self = raw.endsWith('/');
    if (self) raw = raw.slice(0, -1);
    const t = parseTag(raw);
    if (!t) continue;
    const node = { tag: t.tag, attrs: t.attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!self) stack.push(node);
  }
  return root;
}

/**
 * 大 MS 文档的**快速扫描**（v1.14.0）：一次线性扫过全文，只为本模块真正用到的标签建节点，
 * 其余（尤其是每个 Atom3d 里的 <Properties> 及 63 个 <Property> 定义）一律跳过。
 *
 * 为什么需要：System_27.xtd 有 6.3 MB / 12693 Atom3d / 12695 Properties / 11806 Bond，
 *   完整建树会生成十几万个节点对象 + 大量字符串切片，加载要好几秒且 GC 压力大。
 *   快速路径生成的是**扁平伪树**：把需要的节点全挂到 AtomisticTreeRoot 下当直接子节点，
 *   正好匹配真实 MS 文档本来就靠 ID 引用（而不是 XML 嵌套）的结构，
 *   因此下游 findAll / directChildren 的回退逻辑无需任何改动。
 * 小文档仍走 parseXML() 完整树（selftest 的小夹具、需要 text/嵌套语义的场景）。
 */
const MS_WANTED = new Set([
  'atomistictreeroot', 'symmetrysystem', 'identitymapping', 'spacegroup',
  'atom3d', 'bond', 'trajectory', 'molecule', 'bead', 'restrictedproperties',
]);
function scanMSNodes(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const root = { tag: '#doc', attrs: {}, children: [], text: '' };
  const nodes = [];
  let atr = null, i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) break;
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt + 9); i = e < 0 ? src.length : e + 3; continue; }
    if (src.startsWith('<?', lt) || src.startsWith('<!', lt)) { i = tagEnd(src, lt + 2) + 1; continue; }
    const e = tagEnd(src, lt + 1);
    let raw = src.slice(lt + 1, e).trim();
    i = e + 1;
    if (raw[0] === '/') continue;
    const head = raw.match(/^([^\s/>]+)/);
    if (!head || !MS_WANTED.has(head[1].replace(/^.*:/, '').toLowerCase())) continue;
    const self = raw.endsWith('/');
    if (self) raw = raw.slice(0, -1);
    const t = parseTag(raw);
    if (!t) continue;
    const node = { tag: t.tag, attrs: t.attrs, children: [], text: '' };
    if (t.tag.toLowerCase() === 'atomistictreeroot') { atr = node; root.children.push(node); }
    else nodes.push(node);
  }
  if (!atr) { atr = { tag: 'AtomisticTreeRoot', attrs: {}, children: [], text: '' }; root.children.push(atr); }
  atr.children = nodes;
  return root;
}

/** 大文档阈值：超过它就走快速扫描（小文档保持完整树，行为逐位不变） */
const MS_FAST_MIN = 256 * 1024;

/** 全部同名后代（大小写不敏感） */
export function findAll(node, tag) {
  const out = [], t = lc(tag);
  (function walk(n) {
    for (const c of n.children || []) { if (lc(c.tag) === t) out.push(c); walk(c); }
  })(node);
  return out;
}
export function findFirst(node, tag) { return findAll(node, tag)[0] || null; }

/** 大小写不敏感地取属性（MS 用 XYZ / Components 这种大写开头的名字） */
export function attr(node, ...names) {
  if (!node) return undefined;
  for (const n of names) {
    const v = node.attrs[lc(n)];
    if (v !== undefined && v !== '') return v;
  }
  return undefined;
}

/** '1.0,2.0,3.0' / '1 2 3' → [1,2,3]；不足三个数返回 null */
function nums(s) {
  return String(s == null ? '' : s).split(/[,\s;]+/).filter(Boolean)
    .map(Number).filter(Number.isFinite);
}
function vec3(s) { const v = nums(s); return v.length >= 3 ? [v[0], v[1], v[2]] : null; }

/** 向量可以写成属性 XYZ、X/Y/Z 三个属性、子元素文本、或元素自身文本 —— 全都兼容 */
function vecOf(node, keys) {
  if (!node) return null;
  for (const k of keys) { const v = vec3(attr(node, k)); if (v) return v; }
  const xyz = [attr(node, 'X'), attr(node, 'Y'), attr(node, 'Z')];
  if (xyz.every(v => v !== undefined)) { const v = vec3(xyz.join(',')); if (v) return v; }
  const v = vec3(node.text); if (v) return v;
  return null;
}

function directChildren(node, tag) {
  const t = lc(tag);
  return (node.children || []).filter(c => lc(c.tag) === t);
}

/** MS 的 Bond 没有键级字段；只有个别文件带 Order / Type，做宽容推断 */
function bondOrderType(node) {
  const raw = String(attr(node, 'Order', 'BondOrder', 'Type', 'BondType') || '').trim().toLowerCase();
  if (/^(2|d|double)$/.test(raw)) return { order: 2, type: 'solid' };
  if (/^(3|t|triple)$/.test(raw)) return { order: 3, type: 'solid' };
  if (/^(a|ar|am|aromatic)$/.test(raw)) return { order: 1, type: 'aromatic' };
  if (/^(h|hydrogen|hbond)$/.test(raw)) return { order: 1, type: 'dashed' };
  return { order: 1, type: 'solid' };
}

// ---------------------------------------------------------------- 结构解析（xsd / xtd 共用）

function readMSDocument(text, name, kind) {
  const src = String(text == null ? '' : text);
  const flat = src.length > MS_FAST_MIN;            // 快速路径：节点是扁平的（MS 靠 ID 引用）
  const root = flat ? scanMSNodes(src) : parseXML(src);
  const atr = findFirst(root, 'AtomisticTreeRoot');
  if (!atr) throw new Error(`${kind.toUpperCase()} 解析失败：缺少 <AtomisticTreeRoot>，不是有效的 Materials Studio 文档`);
  const warnings = [];

  // ---- 判定周期体系，找到装 Atom3d 的容器 ----
  const symSys = findFirst(atr, 'SymmetrySystem');
  let container = null, periodic = false;
  if (symSys) {
    periodic = true;
    container = findFirst(symSys, 'IdentityMapping') || symSys;
  } else {
    container = findFirst(atr, 'Molecule');
  }
  if (!container) { container = atr; warnings.push('未找到 IdentityMapping / Molecule 容器，已按全文档扫描原子节点'); }

  // ---- 晶胞向量（周期体系）----
  const sg = findFirst(atr, 'SpaceGroup') || findFirst(root, 'SpaceGroup');
  let C = null;
  if (periodic && sg) {
    const av = vec3(attr(sg, 'AVector')) || vecOf(findFirst(sg, 'AVector'), ['XYZ']);
    const bv = vec3(attr(sg, 'BVector')) || vecOf(findFirst(sg, 'BVector'), ['XYZ']);
    const cv = vec3(attr(sg, 'CVector')) || vecOf(findFirst(sg, 'CVector'), ['XYZ']);
    if (av && bv && cv) {
      C = [av, bv, cv];
      if (cellVolume(C) < 1e-9) { C = null; warnings.push('SpaceGroup 的三条晶胞向量退化（共面/零向量），已忽略'); }
    }
  }
  if (periodic && !C) {
    periodic = false;
    warnings.push('周期体系未读到合法的 AVector/BVector/CVector，已按非周期分子处理：XYZ 会被当作笛卡尔坐标，请核对结果');
  }

  // ---- 原子 ----
  let atomNodes = directChildren(container, 'Atom3d');
  if (!atomNodes.length) {
    atomNodes = findAll(atr, 'Atom3d');
    // MS 大文档（.xtd / 24.1 的 .xsd）把 Atom3d 作为 ATR 的直接子节点、靠 ID 互相引用，
    // 这是**正常结构**；只有走完整树的小文档出现这种情形才值得提醒核对。
    if (atomNodes.length && !flat) warnings.push('原子节点不在标准容器内，已按全文档扫描读取（请核对结构是否完整）');
  }
  const atoms = [], idMap = new Map();
  let noElement = false, outOfRange = 0, missingXYZ = 0;
  const missingIds = [];
  for (const n of atomNodes) {
    const f = vec3(attr(n, 'XYZ')) || vec3([attr(n, 'X'), attr(n, 'Y'), attr(n, 'Z')].join(',')) || vec3(n.text);
    // MS 文档里还有一批「镜像原子引用」自闭合节点（<Atom3d ID=… ImageOf=… Visible="0"/>），
    // 没有 XYZ 也没有 Components。先跳过再判元素，否则会误报「部分原子元素无法识别」；
    // 逐条 push 警告也会在大文件里产生几百条（状态栏/console 被刷爆）→ 汇总成一条。
    if (!f) {
      missingXYZ++;
      if (missingIds.length < 3) missingIds.push(String(attr(n, 'ID') || '?'));
      continue;
    }
    const sym = attr(n, 'Components', 'Element', 'Name') || '';
    const Z = elementFromToken(sym);
    if (!Z) noElement = true;
    if (periodic && f.some(v => v < -1e-6 || v > 1 + 1e-6)) outOfRange++;
    const xyz = periodic ? fractToCart(f, C) : f;
    const id = attr(n, 'ID');
    if (id !== undefined) idMap.set(String(id), atoms.length);
    atoms.push({ Z, xyz });
  }
  if (!atoms.length) throw new Error(`${kind.toUpperCase()} 解析失败：未读到任何 <Atom3d> 原子`);
  if (noElement) warnings.push('部分原子的 Components 无法识别为元素符号（显示为 0 号），请核对');
  if (missingXYZ) warnings.push(`${missingXYZ} 个 <Atom3d> 是镜像原子引用（ImageOf，无坐标，已跳过；例：${missingIds.join('、')}）`);
  if (outOfRange) warnings.push(`${outOfRange} 个原子的分数坐标超出 [0,1]（MS 允许，表示超晶胞/镜像原子）；`
    + '若要收进一个晶胞，请用「分子 Molecule → 周期性折叠」选择折叠模式');

  // ---- 显式键（Bond / Connects 引用 Atom3d 的 ID）----
  let bondNodes = directChildren(container, 'Bond');
  if (!bondNodes.length) bondNodes = findAll(atr, 'Bond');
  const bonds = [];
  for (const b of bondNodes) {
    const ids = nums(attr(b, 'Connects', 'Atoms', 'Connections'));
    if (ids.length < 2) continue;
    const i = idMap.get(String(Math.round(ids[0]))), j = idMap.get(String(Math.round(ids[1])));
    if (i === undefined || j === undefined || i === j) continue;
    bonds.push({ i, j, ...bondOrderType(b) });
  }
  if (bondNodes.length && !bonds.length) warnings.push('读到 <Bond> 但无法对应到原子 ID，已忽略显式键（改用距离判据）');

  // ---- MS 自带的对称性元数据（B 阶段用它和几何判定交叉校验）----
  const msSymmetry = sg ? {
    system: attr(sg, 'System') || '',                       // 例：Triclinic / Cubic
    hm: attr(sg, 'LongName') || attr(sg, 'GroupName') || '',   // 例：P 1
    itNumber: attr(sg, 'ITNumber') || '',
    schoenflies: attr(sg, 'SchoenfliesName') || '',
    orientationBase: attr(sg, 'OrientationBase') || '',    // 例：C along Z, B in YZ plane
    lattice: attr(sg, 'Lattice') || '', centering: attr(sg, 'Centering') || '',
  } : null;

  // ---- 其它不直接支持的内容 → 明确告警，不静默丢 ----
  if (findAll(atr, 'Bead').length) warnings.push('含 <Bead>（Mesocite 粗粒化珠子），本查看器按普通原子处理');
  if (findAll(atr, 'RestrictedProperties').length) warnings.push('含 <RestrictedProperties>（固定原子约束），约束信息未导入');

  if (kind === 'xtd') {
    const traj = findFirst(atr, 'Trajectory') || findFirst(root, 'Trajectory');
    const nFrames = traj ? Number(attr(traj, 'NumFrames', 'Frames', 'NumImages')) : NaN;
    if (Number.isFinite(nFrames) && nFrames > 0) warnings.push(`该轨迹索引声明 ${nFrames} 帧`);
    warnings.push('XTD 只是轨迹索引：逐帧坐标存放在同目录同名隐藏文件 .trj（MS 私有二进制，本查看器不解析）。'
      + '请在 Materials Studio 里把轨迹导出为 .xyz / .arc 后再载入（见 v2 路线说明）。');
  }

  const extra = { warnings };
  if (bonds.length) extra.bonds = bonds;
  // Bond@Connects 只有连接关系、没有键级字段 → 只有 connection，auto 模式会退回距离推断
  extra.bondOrderSource = bonds.length ? 'connectivity' : 'none';
  if (msSymmetry) extra.msSymmetry = msSymmetry;
  if (msSymmetry) extra.declaredSystem = declaredSystemKey(msSymmetry.system);
  return molResult(name, atoms, periodic && !!C, C, C ? paramsFromVectors(C) : null, extra);
}

// ---------------------------------------------------------------- 格式注册（公开扩展点）

export function sniffXSD(text) {
  const whole = String(text == null ? '' : text);
  if (/^PK\u0003\u0004/.test(whole)) return { ok: false, reason: '这是压缩过的 .xsd，请在 Materials Studio 里另存为未压缩 XML' };
  const head = whole.slice(0, 8000);
  if (!/<\s*(?:[\w.-]+:)?XSD\b/i.test(head)) return { ok: false, reason: '不是 XSD（缺少 <XSD> 根元素）' };
  if (!/AtomisticTreeRoot/i.test(head)) return { ok: false, reason: 'XSD 缺少 <AtomisticTreeRoot>' };
  return { ok: true };
}
export function sniffXTD(text) {
  const head = String(text == null ? '' : text).slice(0, 8000);
  // ⚠ MS 24.1 导出的 .xtd 根元素其实仍是 **<XSD Version="24.1">**（带 <Trajectory> 节点），
  //   并没有 <XTD> 根。旧版只认 <XTD → 6.3 MB 的 System_27.xtd 嗅探落空，
  //   readCubeAuto 只好把全文挨个喂给十几个别的 sniff（XYZ/CIF/PDB… 都要 split 全文），
  //   这是「加载慢」最直接的来源。扩展名提示优先时这里一次命中即可。
  if (!/<\s*(?:[\w.-]+:)?(?:XTD|XSD)\b/i.test(head)) {
    return { ok: false, reason: '不是 XTD（缺少 <XTD>/<XSD> 根元素）' };
  }
  if (!/AtomisticTreeRoot/i.test(head)) return { ok: false, reason: 'XTD 缺少 <AtomisticTreeRoot>' };
  return { ok: true };
}

export function readXSD(text, name) { return readMSDocument(text, name, 'xsd'); }
export function readXTD(text, name) { return readMSDocument(text, name, 'xtd'); }

/** 在 boot() 里调用一次，把两种 MS 格式挂进统一格式注册表 */
export function registerMSFormats() {
  registerFormat({ kind: 'xsd', exts: ['.xsd'], sniff: sniffXSD, parse: readXSD });
  registerFormat({ kind: 'xtd', exts: ['.xtd'], sniff: sniffXTD, parse: readXTD });
}
