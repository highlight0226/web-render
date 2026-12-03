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
  // Restart 作业：没有电荷自旋行、几何来自 rwf 文件（排除 Opt=Restart / Freq=Restart 选项写法）
  if (ci < 0) {
    const routeAll = lines.slice(0, 40).join(' ');
    if (/\bgeom\s*=?\s*\(?[^)\n]*\b(allcheck|check)\b/i.test(routeAll))
      return bad('Geom=Check/AllCheck：坐标来自 checkpoint 文件，输入中无坐标');
    if (splitGJF(routeAll).some(x => /^restart$/i.test(x)))
      return bad('Restart 作业：几何来自 rwf 文件，输入中无坐标');
    return bad('未找到「电荷 自旋」整数行');
  }
  // Geom=ModelA/ModelB 的 short formula matrix 里没有真实坐标（如 `o h h`），
  // 坐标由 Gaussian 现场生成，查看器无法还原 → 明确拒绝（GaussView 同样不支持）。
  const routeBeforeCS = lines.slice(0, ci).join(' ');
  // 官网四种写法都要认：Geom=ModelA、Geom=(ModelA,Print)、Geom(ModelA)、Geom(ModelA,Print)
  if (/\bgeom\s*=?\s*\(?[^)\n]*\bmodel[ab]\b/i.test(routeBeforeCS))
    return bad('Geom=ModelA/ModelB 无真实坐标（仅短式矩阵），本查看器不支持');
  // Geom=Check / Geom=AllCheck：坐标（及电荷/基组）从 checkpoint 读取，输入里没有分子规格
  if (/\bgeom\s*=?\s*\(?[^)\n]*\b(allcheck|check)\b/i.test(routeBeforeCS))
    return bad('Geom=Check/AllCheck：坐标来自 checkpoint 文件，输入中无坐标');
  for (let i = ci + 1; i < Math.min(lines.length, ci + 12); i++) {
    const t = lines[i].trim();
    if (!t || t === '-' || t.startsWith('!')) continue;
    if (/^tv\b/i.test(t)) continue;                    // PBC 平移向量
    const p = splitGJF(t);
    if (!parseAtomLabel(p[0])) return bad(`坐标节首行「${t.slice(0, 30)}」不像原子行`);
    // 单原子体系（如 test0141 只有一个 N）：整行只有元素符号，没有坐标也合法
    if (p.length === 1) return { ok: true, chargeSpinLine: ci };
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
    const { Z, vals, cart, formatCode } = rows[i];
    if (cart) { atoms.push({ Z, xyz: cart }); continue; }   // 混合输入中的笛卡尔行（绝对坐标）
    if (i === 0) { atoms.push({ Z, xyz: [0, 0, 0] }); continue; }
    const r1 = vals[0];
    if (!r1 || !Number.isFinite(r1.v)) return null;
    // 第 2 个原子：距 ref1 为 r，方向任取（世界 +x）。ref1 未必是原点（混合输入/Z-matrix 不按
    // 行序引用时），必须从 ref1 实际位置出发 —— 旧代码写死原点会把原子放错地方。
    if (i === 1) {
      const p1 = atoms[r1.ref >= 0 ? r1.ref : 0];
      if (!p1) return null;                              // 引用尚未定义的原子
      atoms.push({ Z, xyz: [p1.xyz[0] + r1.v, p1.xyz[1], p1.xyz[2]] });
      continue;
    }
    // 第 3 个原子：距 ref1 为 r、与 ref1→ref2 夹角 θ，落在该平面内（φ=0）。
    // 同样必须用 ref1/ref2 的真实位置构造局部坐标系。
    if (i === 2) {
      const a = deg(vals[1]?.v);
      if (!Number.isFinite(a)) return null;
      const a1 = atoms[r1.ref >= 0 ? r1.ref : 0];
      if (!a1) return null;                              // ref1 尚未定义
      // ref2 无效或指向自身（前向/自引用）时退化为「只有 ref1」：沿 +x 放 r。
      // 真实文件不会这么写，但容错可避免整个文件因一行坏数据失败。
      const a2 = atoms[vals[1].ref >= 0 ? vals[1].ref : 0];
      if (!a2 || a2 === a1) {
        atoms.push({ Z, xyz: [a1.xyz[0] + r1.v, a1.xyz[1], a1.xyz[2]] });
        continue;
      }
      const p1 = a1.xyz, p2 = a2.xyz;
      let z = [p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]];
      const zl = Math.hypot(...z);
      if (zl < 1e-12) return null;
      z = z.map(v => v / zl);
      // 垂直于 z 的稳定方向 x̂（优先世界 +x，退化时用 +y）
      let x = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const xd = x[0] * z[0] + x[1] * z[1] + x[2] * z[2];
      x = x.map((v, k) => v - xd * z[k]);
      const xl = Math.hypot(...x);
      x = x.map(v => v / xl);
      const sr = r1.v * Math.sin(a), cr = r1.v * Math.cos(a);
      atoms.push({ Z, xyz: [
        p1[0] + sr * x[0] + cr * z[0],
        p1[1] + sr * x[1] + cr * z[1],
        p1[2] + sr * x[2] + cr * z[2],
      ] });
      continue;
    }
    const i1 = r1.ref, rVal = r1.v;
    const th = deg(vals[1]?.v), ph = deg(vals[2]?.v);
    const i2 = vals[1]?.ref, i3 = vals[2]?.ref;
    if (i1 < 0 || i2 < 0 || i3 < 0 || !Number.isFinite(th) || !Number.isFinite(ph)) return null;
    const p1 = atoms[i1].xyz, p2 = atoms[i2].xyz, p3 = atoms[i3].xyz;
    // Alternate Z-matrix 格式（官网：格式码 1）：第三个分量是相对 ref3 的**第二个键角**，
    // 不是二面角。新原子到 ref1 距离 r、与 ref1-ref2 夹角 θ1、与 ref1-ref3 夹角 θ2（三球交汇）。
    if (formatCode === '1' || formatCode === '-1') {
      const altSign = formatCode === '-1' ? -1 : 1;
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
      const uy = altSign * Math.sqrt(uy2);  // ±1 格式码 = 两个镜像解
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
  let inRoute = false, inLink0 = false;
  for (const L of lines) {
    const t = L.trim();
    if (t.startsWith('%')) { link0.push(t); inLink0 = true; inRoute = false; continue; }
    if (t.startsWith('#')) { route.push(t); inRoute = true; inLink0 = false; continue; }
    if (!t) { inRoute = false; inLink0 = false; continue; }   // 空行结束 Link 0 / 路由节
    if (inRoute) { route[route.length - 1] += ' ' + t; continue; }
    if (inLink0) continue;                                    // Link 0 后的标题行
    break;                                                    // 已进入标题/分子说明
  }
  return { link0, route: route.map(s => s.trim()) };
}

/**

/**
 * 按 `--Link1--` 分作业块（官网：每个作业从 Link 0 重新开始）。
 * 只解析第一个作业块的分子规格；其余块的分子规格不参与（查看器一次显示一个结构）。
 */
function splitJobs(lines) {
  const jobs = []; let cur = [];
  for (const l of lines) {
    if (/^--\s*link1\s*--$/i.test(l.trim())) { jobs.push(cur); cur = []; }
    else cur.push(l);
  }
  if (cur.some(l => l.trim())) jobs.push(cur);
  return jobs;
}

/** 坐标行：首 token 是合法原子标签 / 原子序数 / `-` 占位 */
function isAtomLine(p) {
  if (!p.length) return false;
  if (p[0] === '-') return true;
  return !!parseAtomLabel(p[0]);
}

/** 变量定义行（严格结尾，避免把 `H 1 0.96` 坐标行误判） */
function isVarLine(t) { return VAR_DECL_RE.test(t) || VAR_DRIFT_RE.test(t); }

/** Connectivity 行：整数 + 若干 (整数 浮点) 对；孤立原子只写一个整数 */
function isConnLine(p) {
  if (!p.length || !/^\d+$/.test(p[0])) return false;
  if (p.length === 1) return true;
  if ((p.length - 1) % 2 !== 0) return false;
  for (let k = 1; k < p.length; k += 2) {
    if (!/^\d+$/.test(p[k]) || !isNum(p[k + 1])) return false;
  }
  return true;
}

/**
 * 电荷自旋行之后的内容分类。**严格边界**（见 docs/GAUSSIAN_INPUT.md §3.8）：
 *   · 坐标行 = 第一个空行之前的全部合法原子行，**连续收集、不跳过**；
 *   · 空行之后进入附加区：变量段 / Connectivity / 其余（未识别一律记 warning，不静默丢弃）。
 * @returns {{coordLines:string[], tvLines:number[][], varLines:string[], connLines:string[],
 *            unknown:{line:string,no:number,reason:string}[]}}
 */
function classifyBody(lines, from, geomConn) {
  const out = { coordLines: [], tvLines: [], varLines: [], connLines: [], unknown: [], tailExtra: 0 };
  let sawCoord = false, tail = false;
  for (let i = from; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) { if (sawCoord) tail = true; continue; }
    if (/^%|^#|^--|^\$\$/.test(t)) break;          // 下一个作业块 / 输入结束
    if (t.startsWith('!')) continue;                // 注释行
    const p = splitGJF(t);
    // PBC 平移向量（电荷自旋后、坐标前，1~3 行）
    if (/^tv$/i.test(p[0]) && !tail) {
      out.tvLines.push(p.slice(1, 4).map(x => toNum(x)));
      sawCoord = true; continue;
    }
    // 变量/常数段标签（可不前置空行）
    if (/^(Variables?|Constants?)\s*:?\s*$/i.test(t)) { tail = true; continue; }
    if (!tail) {
      // 坐标区：只收合法原子行，**连续**
      if (isAtomLine(p)) { out.coordLines.push(t); sawCoord = true; continue; }
      out.unknown.push({ line: t, no: i + 1, reason: '坐标节里出现无法识别的行' });
      continue;
    }
    // 附加区
    if (isVarLine(t)) { out.varLines.push(t); continue; }
    // 连接表只在 Geom=Connectivity 声明时才解析：否则 `2 1 3` / `5 6` 这类
    // ModRedundant 行会被误当成连接（造出错误键）。
    if (geomConn && isConnLine(p)) { out.connLines.push(t); continue; }
    out.tailExtra++;                               // 附加节本就不解析（ModRedundant/NBO 等），只计数
  }
  return out;
}

/**
 * 解析一行坐标，统一判据（docs/GAUSSIAN_INPUT.md §3.6）。
 * 返回 { Z, label, cart? } 或 { Z, label, vals, formatCode }；无法解析返回 null 并记 warning。
 */
function parseCoordLine(p, vars, nat, labelMap, lineNo, warnings, SCALE) {
  const label = parseAtomLabel(p[0]);
  if (!label) { warnings.push(`第 ${lineNo} 行无法识别元素「${p[0]}」`); return null; }
  const num = (tok) => resolveZVal(tok, vars);

  // 1) 符号笛卡尔：格式码 0 或 -1（MM 电荷码），后跟 3 个坐标
  if ((p[1] === '0' || p[1] === '-1') && p.length >= 5) {
    const xyz = [p[2], p[3], p[4]].map(t => num(t) * SCALE);
    if (!xyz.every(Number.isFinite)) { warnings.push(`第 ${lineNo} 行符号笛卡尔坐标无法求值：${p.join(' ')}`); return null; }
    return { Z: label.Z, label, cart: xyz, tailFrom: 5 };
  }
  // 2) 单原子（Z-matrix 首行或单原子体系）
  if (p.length === 1) return { Z: label.Z, label, cart: [0, 0, 0], tailFrom: 1 };
  // 3) 标准 4 字段笛卡尔
  if (p.length === 4) {
    const xyz = [p[1], p[2], p[3]].map(t => num(t) * SCALE);
    if (xyz.every(Number.isFinite)) return { Z: label.Z, label, cart: xyz, tailFrom: 4 };
    warnings.push(`第 ${lineNo} 行笛卡尔坐标无法求值：${p.join(' ')}`);
    return null;
  }
  // 4) Z-matrix：引用位是「整数行号或标签」、与数值成对；末尾可再跟格式码（故字段数可为奇/偶）
  const isRefTok = (tok) => /^\d+$/.test(tok) || !!(labelMap && labelMap.has(String(tok).toLowerCase()));
  if (isRefTok(p[1]) && p.length >= 3) {
    const vals = []; let consumed = 1;
    for (let k = 1; k + 1 < p.length && vals.length < 3; k += 2) {
      if (!isRefTok(p[k])) break;
      const v = num(p[k + 1]);
      vals.push({ v: v * (vals.length === 0 ? SCALE : 1), ref: refOf(p[k], nat, labelMap) });
      consumed = k + 2;
    }
    if (vals.length) {
      let formatCode = null;
      const fc = p[consumed];
      if (fc === '0' || fc === '1' || fc === '-1') { formatCode = fc; consumed++; }
      return { Z: label.Z, label, vals, formatCode, tailFrom: consumed };
    }
  }
  // 5) 小数开头的笛卡尔（MM 原子类型 + 3 坐标 + 尾部）
  if (p.length >= 4) {
    const xyz = [p[1], p[2], p[3]].map(t => num(t) * SCALE);
    if (xyz.every(Number.isFinite)) return { Z: label.Z, label, cart: xyz, tailFrom: 4 };
  }
  warnings.push(`第 ${lineNo} 行既不像 Cartesian 也不像 Z-matrix：${p.join(' ')}`);
  return null;
}

/**
 * 解析 Gaussian 输入文件 → viewer 结构记录（molResult 形状）。
 * 流程：按 --Link1-- 分块 → 常规作业分节（Link0/路由/标题/电荷自旋/坐标+附加）→
 *       逐行严格解析坐标 → 语法校验（不合语法进 warnings，不静默漏过）。
 * 详见 docs/GAUSSIAN_INPUT.md。
 */
export function readGJF(text, name) {
  const sn = sniffGJF(text);
  if (!sn.ok) throw new Error(`Gaussian 输入解析失败：${sn.reason}`);
  const allLines = text.split(/\r?\n/);
  const jobs = splitJobs(allLines);
  const lines = jobs[0] || allLines;                 // 只取第一个作业块

  const { link0, route } = collectHeader(lines);
  const routeText = route.join(' ');
  const oniom = /oniom\s*=?\s*\(/i.test(routeText);   // ONIOM(...) 与 ONIOM=(...) 两种写法
  const geomConn = /\bgeom\s*=?\s*\(?[^)\n]*\bconnect/i.test(routeText);
  // Gaussian 默认长度 Å；units=bohr/au 时坐标与 TV 都要转 Å（与 cube_reader 一致）
  const unitsBohr = /units\s*=\s*(bohr|au)\b/i.test(routeText);
  const SCALE = unitsBohr ? BOHR2ANG : 1;

  // 电荷/自旋：每组两个整数（ONIOM 多层可多组）。行号相对 job 块。
  const warnings = [];
  const csLine = lines[sn.chargeSpinLine] || '';
  const csTokens = splitGJF(csLine);
  const chargeSpinPairs = [];
  for (let i = 0; i + 1 < csTokens.length; i += 2) {
    const q = parseInt(csTokens[i], 10), m = parseInt(csTokens[i + 1], 10);
    if (Number.isFinite(q) && Number.isFinite(m)) chargeSpinPairs.push([q, m]);
  }
  if (!chargeSpinPairs.length) warnings.push(`电荷自旋行无法解析：${csLine.trim()}`);
  const [charge, mult] = chargeSpinPairs[0] || [0, 1];

  // 分节：坐标 / TV / 变量 / Connectivity / 未识别
  const cls = classifyBody(lines, sn.chargeSpinLine + 1, geomConn);
  const coordLines = cls.coordLines;
  const tvLines = cls.tvLines.map(v => v.map(x => x * SCALE));
  if (!coordLines.length) throw new Error('Gaussian 输入解析失败：没有坐标行');
  for (const u of cls.unknown) warnings.push(`第 ${u.no} 行${u.reason}：${u.line}`);
  const tailExtra = cls.tailExtra;

  const vars = parseGaussianVars(cls.varLines);

  // Geom=Connectivity 显式键表（官网：原子 邻居 键级 ...）→ 0-based bond
  const explicitBonds = [];
  if (cls.connLines.length) {
    for (const l of cls.connLines) {
      const p = splitGJF(l);
      const ci = parseInt(p[0], 10) - 1;
      for (let k = 1; k + 1 < p.length; k += 2) {
        const cj = parseInt(p[k], 10) - 1, order = toNum(p[k + 1]);
        if (ci < 0 || cj < 0 || ci === cj || !Number.isFinite(order)) continue;
        explicitBonds.push({ i: Math.min(ci, cj), j: Math.max(ci, cj), order, type: 'explicit' });
      }
    }
  }

  // 逐行解析坐标（引用标签映射：标签 → 0-based 行索引）
  const nat = coordLines.length;
  const labelMap = new Map();
  coordLines.forEach((l, idx) => {
    const first = splitGJF(l)[0];
    if (first && first !== '-') labelMap.set(first.toLowerCase(), idx);
  });
  const rows = [];
  for (let i = 0; i < coordLines.length; i++) {
    const p = splitGJF(coordLines[i]);
    const r = parseCoordLine(p, vars, nat, labelMap, i + 1, warnings, SCALE);
    if (r) rows.push({ ...r, p, meta: parseTail(p, r.tailFrom) });
  }
  if (!rows.length) throw new Error('Gaussian 输入解析失败：所有坐标行都无法解析');

  // 有任一行是 Z-matrix → 整体走内坐标转换（笛卡尔行作为绝对值落位）
  const allCart = rows.every(r => r.cart);
  let atoms;
  if (allCart) {
    atoms = rows.map((r, i) => ({
      Z: r.Z, xyz: r.cart,
      gjfMeta: { ...r.label, ...r.meta, line: i + 1 },
    }));
  } else {
    const built = zmatrixToCartesian(rows);
    if (!built) throw new Error('Gaussian 输入解析失败：Z-matrix 内坐标无法转换为笛卡尔坐标');
    atoms = built.map((a, i) => ({
      ...a,
      gjfMeta: { ...(rows[i].label || {}), ...(rows[i].meta || {}),
        ...(rows[i].formatCode ? { formatCode: rows[i].formatCode } : {}), line: i + 1 },
    }));
    if (built.length !== rows.length) warnings.push('Z-matrix 转换后原子数与坐标行数不一致');
  }

  if (!allCart) warnings.push('Z-matrix（内坐标）已转换为笛卡尔坐标（Å）');

  // 每条坐标行的尾部元数据（ONIOM layer / link atom / bonded-to / scale factors / 片段号）
  function parseTail(p, from) {
    const rest = p.slice(from);
    const meta = { layer: 'H', linkAtom: null, bondedTo: null, scaleFactors: null };
    if (!rest.length) return meta;
    const li = rest.findIndex(x => LAYER_RE.test(x));
    if (li < 0) {
      // 非 ONIOM 行但有多余字段（MM 参数 / Counterpoise 片段号）：原样保留
      meta.extra = rest.slice();
      return meta;
    }
    meta.layer = layerOf(rest[li]);
    const after = rest.slice(li + 1);
    if (after.length) {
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

  return {
    name,
    atoms,
    dims: [1, 1, 1],
    origin: [0, 0, 0],
    vol: new Float32Array(0),
    n: 0,
    inBohr: false,                 // 内部已转 Å（cube_reader 同约定）
    hasGrid: false,
    hasCell: tvLines.length > 0,
    axes: tvLines.length ? [...tvLines, ...Array(3 - tvLines.length).fill([0, 0, 0])] : [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
    cell: null,
    bonds: explicitBonds.length ? explicitBonds : null,
    bondOrderSource: explicitBonds.length ? 'explicit' : 'none',
    gaussian: {
      charge, mult, chargeSpinPairs, link0, route, oniom,
      cartesian: allCart,
      translationVectors: tvLines, unitsBohr,
      vars: Object.fromEntries(vars),
      jobCount: jobs.length,
      layers: atoms.reduce((m, a) => { const l = a.gjfMeta?.layer || 'H'; (m[l] ??= []).push(a.gjfMeta.line); return m; }, {}),
    },
    warnings,
  };
}


// 变量声明正则（严格结尾：坐标行 `H 1 0.96` 不能误判为变量）
const VAR_DECL_RE = /^[A-Za-z_][\w()+-]*\s*(=|\s)\s*[+-]?(?:\d+\.?\d*|\.\d+)(?:[EeDd][+-]?\d+)?([,;]|$)/;
// 变量段内额外接受：扫描变量 `HOH=100.0 5 2.0`（等号或空格 + 后续数字）
const VAR_DRIFT_RE = /^[A-Za-z_][\w()+-]*\s*(=|\s)\s*[+-]?[\d.].*([\s,;][+-]?[\d.])/;
