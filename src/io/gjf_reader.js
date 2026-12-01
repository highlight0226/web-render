// gjf_reader.js -- Gaussian 输入文件（.gjf / .com）读入
//
// 只取**坐标**（界面是结构查看器，不做量化计算）；其余语法信息完整存入 cube.gaussian 与
// atoms[i].gjfMeta，供后续功能取用，**不进 warnings / 不显示**。
//
// 读取规则（Gaussian 官网：Molecule Specifications / Constructing Z-Matrices / Scan / ONIOM）：
//
//   文件结构：
//     %chk=...                  Link 0 指令（% 开头，可多行）
//     #p B3LYP/6-31G(d) opt     路由节（# 开头，可折行）
//     (空行) / 标题 / (空行)
//     0 1                       电荷、自旋多重度；多层可有 N 组（ONIOM/QMMM）
//     坐标节：Cartesian 或 Z-matrix，或两者混合
//     (空行 或 Variables: / Constants: 标签) + 变量定义
//
//   分词：官网 "any valid separator may be used" —— 逗号、分号、空白等价。
//   元素标签：化学符号或原子序数，可后接字母数字标识（C1 / H2，≤4 字符），
//     可带括号参数 `Cl(Iso=13,Fragment=2)`；MM 方法还可带 `Atom-Type-Charge`。
//   笛卡尔行：元素 [freeze-code] x y z（官网）；可带 ONIOM 层标记等尾部字段。
//   Z-matrix 行：元素 [引用1 距离] [引用2 键角] [引用3 二面角] [格式码]
//     —— 引用号在前、数值在后；引用可为标签或行号（电荷自旋行是 line 0）。
//     键角 0°<a<180°，二面角任意。**格式码是独立字段**：普通为 0；
//     官网 Alternate Z-matrix Format 用 1 表示第三分量是"第二个键角"而非二面角（已实现）。
//   符号笛卡尔（官网混合语法）：元素 0 x y z —— 整数 0 表示后续是笛卡尔坐标，可为变量。
//   ONIOM 层标记：坐标后跟 High/Medium/Low（可缩写 H/M/L），默认 High；
//     边界原子可跟 link-atom（可含类型/电荷）、bonded-to（原子序号/标签）、3 个 scale factors。
//   变量段：`Variables:` / `Constants:` 是**显式标签，不要求前置空行**；
//     赋值 `name=value` / `name value`，支持 D 指数与逗号分隔多组。
//     扫描变量 `R1 1.41 3 0.05` = 初值 / 步数 / 步长 —— 结构只取初值，
//     完整信息（steps/stepSize）存 cube.gaussian.vars[name]，不显示。
//   显式标签后的变量行直接识别；无标签时仅在坐标节后的空行区识别，
//     以免把 `H 1 0.96` 这类坐标行误判为 `name value` 变量。
//   PBC：1/2/3 行 `TV x y z`（紧跟分子说明、无空行）表示 1D/2D/3D 周期；
//     TV 是平移向量不是原子，转成 cube.axes；单位随 Units=bohr/au 换算（BOHR2ANG）。
//
// ---- 官网有定义、本项目**未实现**（只读坐标查看器的明确取舍）----
//   · Geom=ModelA/ModelB 的 short formula matrix：输入里无真实坐标，由 Gaussian 生成 → 拒绝并提示。
//   · freeze-code（元素后可选整数，用于优化冻结）：真实 g16 夹具未出现；与 Z-matrix 引用语法有歧义，
//     当前只把「元素 0 x y z」识别为符号笛卡尔，其它整数按 Z-matrix 引用处理。
//   · 元素标签最长 4 字符：不做校验（宽松解析不会误判合法输入）。
//
// ---- 官网未定义、为兼容真实 g16 夹具的**本地扩展**（均只影响元数据，不改坐标）----
//   · 单字符 `-` 占位行、`XX` dummy、变量名含括号（R(C-C)）、`Variable:` 单数标签、
//     `name=value` 等号赋值、电荷自旋行最多 16 对、变量行消歧启发式。
//   · 1D/2D 周期的 cube.axes 用零向量补齐到 3 维（viewer 内部约定，官网无此概念）。

// 设计取舍：不做导出；method/basis 等计算设置不进 UI，只存元数据。

import { elementFromToken } from './elements.js';
import { BOHR2ANG } from './cube_reader.js';   // 与项目其它 reader 统一：内部一律 Å

const isNum = (s) => Number.isFinite(parseFloat(String(s)));
const NUM_RE = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[EeDd][+-]?\\d+)?';
const toNum = (s) => parseFloat(String(s).replace(/[Dd]/g, 'E'));

/**
 * 分词：官网 "any valid separator may be used" —— 逗号、分号、空白等价。
 * 但括号参数 `C(Iso=13,Fragment=2)` 内的逗号**不是**分隔符（官网原文示例），需保护。
 */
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

/** 元素 token：剥掉标签尾部数字（C1→C），保留双字母元素（Cl/Br） */
function elementToken(tok) {
  if (!tok) return tok;
  const m = String(tok).match(/^([A-Za-z]{1,2}?)\d*$/);
  return m ? m[1] : tok;
}

/**
 * 元素序号（官网：Element-label 是化学符号**或原子序数**）。
 * 顺序很重要：纯数字必须是原子序数（元素表会把数字退化成 0/dummy）。
 */
function atomicNumber(tok) {
  if (!tok) return NaN;
  if (/^\d+$/.test(tok)) return parseInt(tok, 10);     // 官网：原子序数
  return elementFromToken(elementToken(tok));          // Xe=54；X/XX/X1=0（dummy）
}

/** 是否 ONIOM 层标记 token（H/M/L，可写全 High/Medium/Low） */
const LAYER_RE = /^(high|medium|low|[hml])$/i;
function layerOf(tok) {
  if (!tok || !LAYER_RE.test(tok)) return null;
  const s = tok.toLowerCase();
  return s[0] === 'h' ? 'H' : s[0] === 'm' ? 'M' : 'L';
}

/** 从原子 token 中拆出元素、MM 原子类型/电荷、括号参数 */
function parseAtomLabel(tok) {
  if (!tok) return null;
  if (/^tv$/i.test(tok)) return null;                  // PBC 平移向量 TV，不是原子
  if (tok === '-') return { Z: 0, label: '-', rest: '' };
  // 括号参数：Cl(Iso=13,Fragment=2) —— splitGJF 已把逗号拆开，这里按原始 token 截到 '('
  let head = tok, params = null;
  const pi = tok.indexOf('(');
  if (pi >= 0) {
    head = tok.slice(0, pi);
    params = tok.slice(pi + 1).replace(/\)$/, '');
  }
  // MM 原子类型/电荷（官网 Element-label[–Atom-type[–Charge]]，例 C-CA--0.25）：
  // 第一个 '-' 分隔 Atom-type，第二个 '-' 是电荷本身的负号，必须完整保留符号。
  const mm = head.match(/^([A-Za-z]+)(\d*)(?:-([A-Za-z0-9_]+))?(?:-([+-][\d.]+))?$/);
  const label = mm ? mm[0] : head;
  const Z = atomicNumber(mm ? mm[1] : head);
  if (!Number.isFinite(Z)) return null;
  return { Z, label, atomType: mm && mm[3] ? mm[3] : null, mmCharge: mm && mm[4] ? toNum(mm[4]) : null, params };
}

/**
 * 快速判断是否为 Gaussian 输入（只看表头与坐标节形态，不解析全文）。
 */
export function sniffGJF(text) {
  const bad = (reason) => ({ ok: false, reason });
  if (!text || text.length < 20) return bad('文件太小，不像 Gaussian 输入');
  const lines = text.split(/\r?\n/);
  let ci = -1;
  for (let i = 0; i < Math.min(lines.length, 80); i++) {
    // 电荷自旋：常规 2 个整数；ONIOM/QMMM 多层为 N 组整数
    if (/^[+-]?\d+(?:\s*[, ]\s*[+-]?\d+){1,31}$/.test(lines[i].trim())) { ci = i; break; }
  }
  if (ci < 0) return bad('未找到「电荷 自旋」整数行');
  for (let i = ci + 1; i < Math.min(lines.length, ci + 12); i++) {
    const t = lines[i].trim();
    if (!t || t === '-' || t.startsWith('!')) continue;
    if (/^tv\b/i.test(t)) continue;                    // PBC 平移向量
    const p = splitGJF(t);
    if (!parseAtomLabel(p[0])) return bad(`坐标节首行「${t.slice(0, 30)}」不像原子行`);
    for (let k = i; k < Math.min(lines.length, i + 4); k++) {
      const q = splitGJF(lines[k]);
      if (q.length > 1 && (isNum(q[1]) || /^[A-Za-z_]/.test(q[1]))) return { ok: true, chargeSpinLine: ci };
    }
    return bad('坐标节里没有数字（既不像 Cartesian 也不像 Z-matrix）');
  }
  return bad('电荷自旋行之后没有坐标节');
}

/** Z-matrix 引用：标签优先（大小写不敏感），再按 1-based 行号 */
function refOf(tok, nat, labelMap) {
  if (tok === undefined || tok === '0' || tok === '-1') return -1;
  if (labelMap) {
    const v = labelMap.get(String(tok).toLowerCase());
    if (v !== undefined) return v;
  }
  const n = parseInt(tok, 10);
  return Number.isInteger(n) && n >= 1 && n <= nat ? n - 1 : -1;
}

/**
 * 变量定义：返回 Map<name, {value, steps, stepSize, constant, section}>。
 * 结构只用 value；steps/stepSize/constant 等配套信息完整保留但不显示。
 */
function parseGaussianVars(lines) {
  const vars = new Map();
  let section = 'Variables';
  for (const raw of lines) {
    const t = raw.trim();
    if (!t || /^%|^#|^--|^\$\$/.test(t)) continue;
    if (/^Variables\s*:?\s*$/i.test(t)) { section = 'Variables'; continue; }
    if (/^Constants\s*:?\s*$/i.test(t)) { section = 'Constants'; continue; }
    // 一行可多组（逗号/分号分隔）；每组取初值及其后的扫描参数
    for (const piece of t.split(/[,;]/)) {
      const q = piece.trim();
      if (!q) continue;
      const m = q.match(new RegExp(`^([A-Za-z_][\\w()+-]*)\\s*(?:=|\\s)\\s*(${NUM_RE})(.*)$`));
      if (!m) continue;
      const nums = splitGJF(m[3]).filter(x => isNum(x)).map(toNum);
      vars.set(m[1], {
        value: toNum(m[2]),
        steps: nums.length >= 1 ? nums[0] : null,
        stepSize: nums.length >= 2 ? nums[1] : null,
        constant: section === 'Constants',
        section,
      });
    }
  }
  return vars;
}

/** 取 Z-matrix 字段数值：直接数字，或查变量（大小写不敏感，支持 -变量名） */
function resolveZVal(tok, vars) {
  if (tok === undefined) return NaN;
  if (isNum(tok)) return toNum(tok);
  const m = tok.trim().match(/^([+-]?)([A-Za-z_][\w()+-]*)$/);
  if (!m) return NaN;
  const sign = m[1] === '-' ? -1 : 1;
  const key = m[2];
  if (vars.has(key)) return sign * vars.get(key).value;
  for (const [k, v] of vars) if (k.toLowerCase() === key.toLowerCase()) return sign * v.value;
  return NaN;
}

/**
 * Z-matrix → Cartesian：第 0 个在原点；第 1 个沿 +x；第 2 个在 xy 平面；
 * 第 i≥3 个用 (r,θ,φ) 相对 ref1/ref2/ref3 构造局部坐标系。
 */
function zmatrixToCartesian(rows) {
  const atoms = [];
  const deg = (d) => d * Math.PI / 180;
  for (let i = 0; i < rows.length; i++) {
    const { Z, vals, cart, alternate } = rows[i];
    if (cart) { atoms.push({ Z, xyz: cart }); continue; }   // 混合输入中的笛卡尔行（绝对坐标）
    if (i === 0) { atoms.push({ Z, xyz: [0, 0, 0] }); continue; }
    const r1 = vals[0];
    if (!r1 || !Number.isFinite(r1.v)) return null;
    if (i === 1) { atoms.push({ Z, xyz: [r1.v, 0, 0] }); continue; }
    if (i === 2) {
      const a = deg(vals[1]?.v);
      if (!Number.isFinite(a)) return null;
      atoms.push({ Z, xyz: [r1.v * Math.cos(a), r1.v * Math.sin(a), 0] });
      continue;
    }
    const i1 = r1.ref, rVal = r1.v;
    const th = deg(vals[1]?.v), ph = deg(vals[2]?.v);
    const i2 = vals[1]?.ref, i3 = vals[2]?.ref;
    if (i1 < 0 || i2 < 0 || i3 < 0 || !Number.isFinite(th) || !Number.isFinite(ph)) return null;
    const p1 = atoms[i1].xyz, p2 = atoms[i2].xyz, p3 = atoms[i3].xyz;
    // Alternate Z-matrix 格式（官网：格式码 1）：第三个分量是相对 ref3 的**第二个键角**，
    // 不是二面角。新原子到 ref1 距离 r、与 ref1-ref2 夹角 θ1、与 ref1-ref3 夹角 θ2（三球交汇）。
    if (alternate) {
      let z = [p2[0]-p1[0], p2[1]-p1[1], p2[2]-p1[2]];
      const zl = Math.hypot(...z);
      if (zl < 1e-12) return null;
      z = z.map(v => v / zl);
      let v3 = [p3[0]-p1[0], p3[1]-p1[1], p3[2]-p1[2]];
      const v3l = Math.hypot(...v3);
      if (v3l < 1e-12) return null;
      v3 = v3.map(v => v / v3l);
      // ref3 方向在 (z, x') 平面内：x' 是 z 的垂线，指向 ref3 一侧
      const cz = v3[0]*z[0] + v3[1]*z[1] + v3[2]*z[2];
      let xp = [v3[0]-cz*z[0], v3[1]-cz*z[1], v3[2]-cz*z[2]];
      let xl = Math.hypot(...xp);
      if (xl < 1e-9) { xp = Math.abs(z[0]) < 0.9 ? [1,0,0] : [0,1,0];
        const dd = xp[0]*z[0]+xp[1]*z[1]+xp[2]*z[2];
        xp = xp.map((v,k)=>v-dd*z[k]); xl = Math.hypot(...xp); }
      xp = xp.map(v => v / xl);
      const yp = [z[1]*xp[2]-z[2]*xp[1], z[2]*xp[0]-z[0]*xp[2], z[0]*xp[1]-z[1]*xp[0]];
      // 单位向量 u 满足 u·z = cos θ1，u·v3 = cos θ2；v3 = cz*z + sx*xp（sx=sin between）
      const c1 = Math.cos(th), c2 = Math.cos(ph);
      const sx = Math.sqrt(Math.max(0, 1 - cz*cz));
      const ux = sx > 1e-9 ? (c2 - c1*cz) / sx : 0;
      const uy2 = Math.max(0, 1 - c1*c1 - ux*ux);
      const uy = Math.sqrt(uy2);   // 两解（±），取 + 与常规 Z-matrix 一致性
      const loc = [rVal*ux, rVal*uy, rVal*c1];
      atoms.push({ Z, xyz: [
        p1[0] + loc[0]*xp[0] + loc[1]*yp[0] + loc[2]*z[0],
        p1[1] + loc[0]*xp[1] + loc[1]*yp[1] + loc[2]*z[1],
        p1[2] + loc[0]*xp[2] + loc[1]*yp[2] + loc[2]*z[2],
      ] });
      continue;
    }
    let z = [p2[0]-p1[0], p2[1]-p1[1], p2[2]-p1[2]];
    const zl = Math.hypot(...z);
    if (zl < 1e-12) return null;
    z = z.map(v => v / zl);
    const v23 = [p3[0]-p2[0], p3[1]-p2[1], p3[2]-p2[2]];
    const d = v23[0]*z[0] + v23[1]*z[1] + v23[2]*z[2];
    let x = [v23[0]-d*z[0], v23[1]-d*z[1], v23[2]-d*z[2]];
    let xl = Math.hypot(...x);
    if (xl < 1e-9) {
      x = Math.abs(z[0]) < 0.9 ? [1,0,0] : [0,1,0];
      const dd = x[0]*z[0] + x[1]*z[1] + x[2]*z[2];
      x = x.map((v, k) => v - dd*z[k]);
      xl = Math.hypot(...x);
    }
    x = x.map(v => v / xl);
    const y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
    const st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(ph), cp = Math.cos(ph);
    const loc = [rVal*st*cp, rVal*st*sp, rVal*ct];
    atoms.push({
      Z,
      xyz: [
        p1[0] + loc[0]*x[0] + loc[1]*y[0] + loc[2]*z[0],
        p1[1] + loc[0]*x[1] + loc[1]*y[1] + loc[2]*z[1],
        p1[2] + loc[0]*x[2] + loc[1]*y[2] + loc[2]*z[2],
      ],
    });
  }
  return atoms;
}

/**
 * 收集 Link 0 指令与路由节（含折行）。
 */
function collectHeader(lines) {
  const link0 = [], route = [];
  let inRoute = false;
  for (const L of lines) {
    const t = L.trim();
    if (t.startsWith('%')) { link0.push(t); inRoute = false; continue; }
    if (t.startsWith('#')) { route.push(t); inRoute = true; continue; }
    if (inRoute && t) { route[route.length - 1] += ' ' + t; continue; }
    if (t && link0.length && !t.startsWith('%')) break;
  }
  return { link0, route: route.map(s => s.trim()) };
}

/**
 * 解析 Gaussian 输入文件 → viewer 结构记录（molResult 形状）。
 */
export function readGJF(text, name) {
  const sn = sniffGJF(text);
  if (!sn.ok) throw new Error(`Gaussian 输入解析失败：${sn.reason}`);
  const lines = text.split(/\r?\n/);
  const { link0, route } = collectHeader(lines);
  const routeText = route.join(' ');
  const oniom = /oniom\s*\(/i.test(routeText);
  // Gaussian 默认长度 Å；units=bohr/au 时坐标与 TV 都要转 Å（与 cube_reader 一致）
  const unitsBohr = /units\s*=\s*(bohr|au)\b/i.test(routeText);
  const SCALE = unitsBohr ? BOHR2ANG : 1;

  // 电荷/自旋：每组两个整数（ONIOM 多层可多组）
  const csTokens = splitGJF(lines[sn.chargeSpinLine]);
  const chargeSpinPairs = [];
  for (let i = 0; i + 1 < csTokens.length; i += 2) {
    chargeSpinPairs.push([parseInt(csTokens[i], 10), parseInt(csTokens[i+1], 10)]);
  }
  const [charge, mult] = chargeSpinPairs[0] || [0, 1];

  // 坐标节 + 变量段
  const coordLines = [], tvLines = [], tailLines = [];
  let seenCoord = false, varSection = false, tail = false;
  for (let i = sn.chargeSpinLine + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) { if (seenCoord) tail = true; continue; }
    if (/^%|^#|^--|^\$\$/.test(t)) break;
    if (t.startsWith('!')) continue;
    const p = splitGJF(t);
    // PBC 平移向量 TV：紧跟分子说明（无空行），1/2/3 行表示 1D/2D/3D 周期
    if (/^tv\b/i.test(p[0]) && !tail) { tvLines.push(p.slice(1, 4).map(t => toNum(t) * SCALE)); seenCoord = true; continue; }
    if (/^(Variables?|Constants?)\s*:?\s*$/i.test(t)) { varSection = true; tail = true; continue; }
    // 带括号参数的原子标签（C(Iso=13,...)）含 '=' 与 ','，不能当变量行
    const varLine = !p[0].includes('(') && (VAR_DECL_RE.test(t) || /^[A-Za-z_][\w()+-]*\s*=/i.test(t));
    const atomLike = (t === '-' || !!parseAtomLabel(p[0]) || (/^\d+$/.test(p[0]) && +p[0] >= 1 && +p[0] <= 118))
      && !varLine;
    if (!varSection && atomLike && !tail) { coordLines.push(t); seenCoord = true; }
    else if ((varSection || tail) && (VAR_DECL_RE.test(t) || VAR_DRIFT_RE.test(t))) tailLines.push(t);
    else break;
  }
  if (!coordLines.length) throw new Error('Gaussian 输入解析失败：没有坐标行');
  const vars = parseGaussianVars(tailLines);

  // Cartesian 判据（官网：笛卡尔是 Z-matrix 的特例，可带格式码 0）：
  //   普通：元素 x y z          → 坐标 p[1..3]
  //   带格式码：元素 0 x y z     → 坐标 p[2..4]（0 是普通 Z-matrix 格式码）
  //   坐标可为变量（V1 / -V1），用 resolveZVal 代入。
  const cartRows = coordLines.map(l => {
    const p = splitGJF(l);
    const coordAt = [1, 2, 3];
    let ci = 1;
    // 官网：元素后的整数 0 表示后续是（符号）笛卡尔坐标。
    // 普通笛卡尔可带 ONIOM 层标记等尾部字段（C -0.006 0 0.06 H）→ 坐标是前 3 个数值。
    // Z-matrix 的引用是整数、字段成对（H 1 0.96 2 109.47）→ 排除。
    const symbolicCart = p[1] === '0' && p.length >= 5;
    if (symbolicCart) ci = 2;
    const raw = p.slice(ci, ci + 3);
    const vals = raw.map(t => resolveZVal(t, vars) * SCALE);
    const refLike = /^\d+$/.test(p[ci] || '') && p.length > ci + 3;   // 整数引用 + 成对字段 → Z-matrix
    const ok = !refLike && raw.length === 3 && vals.every(Number.isFinite);
    return { p, isCart: ok, ci, vals };
  });
  const isCart = cartRows.every(r => r.isCart);

  // 每条坐标行的尾部元数据（ONIOM layer / link atom / bonded-to / scale factors）
  const atomMeta = [];
  function parseTail(p, from) {
    const rest = p.slice(from);
    const meta = { layer: 'H', linkAtom: null, bondedTo: null, scaleFactors: null };
    if (!rest.length) return meta;
    const li = rest.findIndex(x => LAYER_RE.test(x));
    if (li < 0) {
      // 非 ONIOM 行但有多余字段（如 MM 参数）：原样保留，不解释
      if (rest.length) meta.extra = rest.slice();
      return meta;
    }
    meta.layer = layerOf(rest[li]);
    const after = rest.slice(li + 1);
    if (after.length) {
      // link-atom（可含类型/电荷），bonded-to（数字或标签），scale factors（至多 3 个数值）
      let k = 0;
      if (after[k] && !isNum(after[k])) {
        const la = parseAtomLabel(after[k]);
        meta.linkAtom = la ? { label: la.label, atomType: la.atomType, charge: la.mmCharge } : after[k];
        k++;
      }
      if (after[k] && (isNum(after[k]) || /^[A-Za-z]\d*$/.test(after[k]))) {
        meta.bondedTo = isNum(after[k]) ? Math.round(toNum(after[k])) : after[k];
        k++;
      }
      const sf = after.slice(k, k + 3).filter(isNum).map(toNum);
      if (sf.length) meta.scaleFactors = sf;
      const leftover = after.slice(k + (meta.scaleFactors ? meta.scaleFactors.length : 0));
      if (leftover.length) meta.extra = leftover;
    }
    return meta;
  }

  let atoms;
  if (isCart) {
    atoms = [];
    for (let idx = 0; idx < cartRows.length; idx++) {
      const r = cartRows[idx], p = r.p;
      const label = parseAtomLabel(p[0]);
      if (!label) throw new Error(`Gaussian 输入解析失败：未知元素「${p[0]}」`);
      const meta = parseTail(p, r.ci + 3);
      atoms.push({ Z: label.Z, xyz: r.vals, gjfMeta: { ...label, ...meta, line: idx + 1 } });
    }
  } else {
    const labelMap = new Map();
    coordLines.forEach((l, idx) => {
      const first = splitGJF(l)[0];
      if (first && first !== '-') labelMap.set(first.toLowerCase(), idx);
    });
    const rows = coordLines.map(l => {
      const p = splitGJF(l);
      const label = parseAtomLabel(p[0]);
      const vals = [];
      // 混合输入：某行直接给出 3 个坐标值（可含变量）→ 当作笛卡尔绝对坐标
      // 仅「元素 + 恰好 3 个坐标」才算笛卡尔行；Z-matrix 行有 5/7 个字段（引用/值成对）不会命中
      const zCartCI = p[1] === '0' && p.length >= 5 ? 2 : 1;
      if (p.length === 4 || (p[1] === '0' && p.length === 5)) {
        const raw = p.slice(zCartCI, zCartCI + 3).map(t => resolveZVal(t, vars) * SCALE);
        if (raw.every(Number.isFinite)) return {
          Z: label ? label.Z : 0, vals: [], cart: raw, label,
          meta: parseTail(p, zCartCI + 3),
        };
      }
      // 按官网：引用/数值成对出现（最多 3 对），其后可选单个格式码 0（普通）或 1（alternate 双键角），
      // 格式码之后才是 ONIOM 层标记等额外参数。
      let alternate = false, consumed = 1;
      for (let k = 1; k + 1 < p.length && vals.length < 3; k += 2) {
        // 引用/数值对；格式码在循环之后单独识别（引用号本身也可能是 0/1，不能在此 break）
        const val = resolveZVal(p[k+1], vars);
        vals.push({ v: val * (vals.length === 0 ? SCALE : 1), ref: refOf(p[k], coordLines.length, labelMap) });
        consumed = k + 2;
      }
      if (p[consumed] === '0' || p[consumed] === '1') {
        alternate = p[consumed] === '1'; consumed++;
      }
      return { Z: label ? label.Z : 0, vals, label, alternate, meta: parseTail(p, consumed) };
    });
    const built = zmatrixToCartesian(rows);
    if (!built) throw new Error('Gaussian 输入解析失败：Z-matrix 内坐标无法转换为笛卡尔坐标');
    atoms = built.map((a, i) => ({
      ...a,
      gjfMeta: { ...(rows[i].label || {}), ...(rows[i].meta || {}), line: i + 1 },
    }));
  }

  // warnings 只保留用户需要知道的格式限制，不显示计算元数据
  const warnings = [];
  if (!isCart) warnings.push('Z-matrix（内坐标）已转换为笛卡尔坐标（Å）');

  return {
    name,
    atoms,
    dims: [1, 1, 1],
    origin: [0, 0, 0],
    axes: [[0,0,0],[0,0,0],[0,0,0]],
    vol: new Float32Array(0),
    n: 0,
    inBohr: false,                 // 内部已转 Å（cube_reader 同约定）
    hasGrid: false,
    // PBC：TV 行给出平移向量（Å；若 route 含 units=bohr 则需换算）
    hasCell: tvLines.length > 0,
    axes: tvLines.length ? [...tvLines, ...Array(3 - tvLines.length).fill([0,0,0])] : [[0,0,0],[0,0,0],[0,0,0]],
    cell: null,
    bondOrderSource: 'none',
    // 全部语法信息存这里，不显示
    gaussian: {
      charge, mult, chargeSpinPairs, link0, route, oniom,
      cartesian: isCart,
      translationVectors: tvLines, unitsBohr,
      vars: Object.fromEntries(vars),          // {name: {value, steps, stepSize, constant, section}}
      layers: atoms.reduce((m, a) => { const l = a.gjfMeta?.layer || 'H'; (m[l] ??= []).push(a.gjfMeta.line); return m; }, {}),
    },
    warnings,
  };
}

// 变量声明正则（严格结尾：坐标行 `H 1 0.96` 不能误判为变量）
const VAR_DECL_RE = /^[A-Za-z_][\w()+-]*\s*(=|\s)\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][+-]?\d+)?([,;]|$)/;
// 变量段内额外接受：扫描变量 `HOH=100.0 5 2.0`（等号或空格 + 后续数字）
const VAR_DRIFT_RE = /^[A-Za-z_][\w()+-]*\s*(=|\s)\s*[+-]?[\d.].*([\s,;][+-]?[\d.])/;
