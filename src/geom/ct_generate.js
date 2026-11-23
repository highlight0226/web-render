// ct_generate.js -- 无限族点群特征表的**程序化生成**（libmsym 思路）
//
// libmsym 对 Cn/Cnv/Cnh/Sn/Dn/Dnh/Dnd 不用静态表，而是按阶数 n 实时构造表示。
// 本模块照此实现：给定族名与 n，按标准群论公式生成类（class）与不可约表示特征标。
// 多面体群（T/O/I 族）是有限集合，仍用静态表（见 character_tables.js）。
//
// ⚠ 所有生成结果都经 verifyGeneratedTable() 自检（Σdim²=群阶 + 行正交）；
//   未通过的表不会进入输出，避免错误数据污染 GUI。

const TAU = 2 * Math.PI;
const cis = k => ({ re: Math.cos(k), im: Math.sin(k) });
const z = (re, im = 0) => ({ re, im });
const add = (a,b) => z(a.re+b.re, a.im+b.im);
const mul = (a,b) => z(a.re*b.re - a.im*b.im, a.re*b.im + a.im*b.re);
const scale = (a,s) => z(a.re*s, a.im*s);
const conj = a => z(a.re, -a.im);
const close = (a,b) => Math.abs(a.re-b.re) < 1e-7 && Math.abs(a.im-b.im) < 1e-7;
const fmt = a => {
  if (Math.abs(a.im) < 1e-9) return String(Math.abs(a.re)<1e-9 ? 0 : Math.round(a.re*1e9)/1e9);
  if (Math.abs(a.re) < 1e-9) return `${Math.round(a.im*1e9)/1e9}j`;
  const im = Math.round(a.im*1e9)/1e9;
  return `${Math.round(a.re*1e9)/1e9}${im>0?'+':''}${im}j`;
};

/** 自检：Σdim²=群阶 + 行正交（带类大小权重） */
export function verifyGeneratedTable(t) {
  if (!t || !t.classes || !t.irreps) return false;
  const order = t.classes.reduce((s,c)=>s+c.n, 0);
  if (t.irreps.reduce((s,r)=>s+r.dim*r.dim, 0) !== order) return false;
  if (t.irreps.some(r => r.chars.length !== t.classes.length)) return false;
  for (let i = 0; i < t.irreps.length; i++) for (let j = i; j < t.irreps.length; j++) {
    const a = t.irreps[i].chars.map(parseZ), b = t.irreps[j].chars.map(parseZ);
    let v = z(0,0);
    for (let k = 0; k < order && k < t.classes.length; k++) v = add(v, scale(mul(a[k], conj(b[k])), t.classes[k].n));
    if (!close(v, z(i===j ? order : 0, 0))) return false;
  }
  return true;
}
function parseZ(s) {
  if (typeof s === 'number') return z(s);
  const v = String(s).trim();
  if (/j$/.test(v)) {
    const b = v.slice(0,-1);
    const ab = b.match(/^([-+]?[0-9.eE]+)([-+][0-9.eE]+)$/);
    if (ab) return z(parseFloat(ab[1])||0, parseFloat(ab[2])||0);
    return z(0, b===''||b==='+' ? 1 : (b==='-' ? -1 : parseFloat(b)));
  }
  return z(parseFloat(v)||0);
}

/** 把 [{label,n},chars[]] 封成表对象（char 转字符串） */
function pack(classes, irreps) {
  return {
    classes: classes.map(c => ({ label: c.label, n: c.n, order: c.order || 0 })),
    irreps: irreps.map(r => ({ name: r.name, dim: r.dim, chars: r.chars.map(fmt) })),
  };
}

/** Cn（n 个一维复数表示，阿贝尔群：每元素自成一类） */
function genC(n) {
  const classes = Array.from({length:n}, (_,j) => ({ label: j===0?'E':(j===1?`C${n}`:`C${n}^${j}`), n:1, order:n }));
  const irreps = Array.from({length:n}, (_,k) => ({
    name: k===0 ? 'A' : (k===n/2 ? 'B' : `E${k}`),
    dim: 1,
    chars: Array.from({length:n}, (_,j) => cis(TAU*k*j/n)),
  }));
  return pack(classes, irreps);
}

/** Cnv / Dn：n 偶数时 4 个一维 + n/2−1 个二维；n 奇数时 2 个一维 + (n−1)/2 个二维
 *  类：E, 2Cn^k (k=1..⌊(n-1)/2⌋), 若 n 偶则 Cn/2, 然后 n 个 σv (Cnv) 或 n 个 C2' (Dn)
 *  一维表示：旋转部分 1 或 (−1)^k；镜面/垂直C2 部分 ±1
 *  二维 E_m：旋转 2cos(2πmk/n)，镜面/垂直C2 为 0
 */
function genCnvOrDn(n, vLabels, vSignName) {
  const even = n % 2 === 0;
  const rotClasses = [{label:'E',n:1}];
  for (let k = 1; k <= Math.floor((n-1)/2); k++) rotClasses.push({label:`2C${n}^${k}`,n:2});
  // n 偶时 k=n/2 的类大小是 1（不是 2），下面单独加；上面循环到 floor((n-1)/2)=n/2-1 ✓
  if (even) rotClasses.push({label:`C${n}^${n/2}`,n:1});   // 幂次统一用 ^k 表示，便于解析
  // n 个镜面（Cnv）/ 垂直 C2（Dn）的共轭类划分：
  //   n 奇 → 1 类（n 个）；n 偶 → 2 类（各 n/2 个：σv/σd 或 C2'/C2"）
  const vCount = even ? 2 : 1;
  const classes = [...rotClasses];
  for (let v = 0; v < vCount; v++)
    classes.push({label: `${even ? (v===0?'n/2':'n/2')+vLabels : 'n'+vLabels}`, n: even ? n/2 : n});
  const nc = classes.length;
  const vStart = rotClasses.length;
  const isV = i => i >= vStart;
  const vIndex = i => i - vStart;
  const irreps = [];
  // 一维：A 类（旋转 +1）与 B 类（旋转 (−1)^k，仅 n 偶）
  irreps.push({name:'A1',dim:1,chars:classes.map((_,i)=>z(isV(i)?1:1))});
  irreps.push({name:'A2',dim:1,chars:classes.map((_,i)=>z(isV(i)?-1:1))});
  if (even) {
    const kOf = c => { const m=c.label.match(/\^(\d+)$/); return m?Number(m[1]):0; };
    irreps.push({name:'B1',dim:1,chars:classes.map((c,i)=>isV(i)?z(vIndex(i)%2===0?1:-1):z(c.label==='E'?1:(kOf(c)%2? -1:1)))});
    irreps.push({name:'B2',dim:1,chars:classes.map((c,i)=>isV(i)?z(vIndex(i)%2===0?-1:1):z(c.label==='E'?1:(kOf(c)%2? -1:1)))});
  }
  // 二维 E_m
  for (let m = 1; m <= (even ? n/2-1 : (n-1)/2); m++) {
    const ch = classes.map((c,i) => {
      if (isV(i)) return z(0);
      if (c.label === 'E') return z(2);
      // 从 label 提取幂次 k
      const kk = c.label.match(/\^(\d+)$/);
      const k = kk ? Number(kk[1]) : (c.label.startsWith('C') && !c.label.includes('^') ? n/2 : 0);
      return z(2*Math.cos(TAU*m*k/n));
    });
    irreps.push({name:`E${m}`,dim:2,chars:ch});
  }
  return pack(classes, irreps);
}

/**
 * 生成无限族特征表。
 * @param {'Cn'|'Cnv'|'Cnh'|'Dn'|'Dnh'|'Dnd'|'Sn'} family
 * @param {number} n 阶数（≥2）
 * @returns {object|null} 通过自检的表，否则 null
 */
export function generateCharacterTable(family, n) {
  n = Math.round(Number(n));
  if (!Number.isFinite(n) || n < 2 || n > 24) return null;
  let t = null;
  switch (family) {
    case 'C': case 'Cn': t = genC(n); break;
    case 'Cnv': t = genCnvOrDn(n, 'σv', 'v'); break;
    case 'Dn': t = genCnvOrDn(n, "C2'", 'd'); break;
    case 'Cnh': t = genCnh(n); break;
    case 'Dnh': t = genDnh(n); break;
    default: return null;   // 其余族暂不生成；不返回未验证数据
  }
  return verifyGeneratedTable(t) ? t : null;
}

/** Cnh = Cn × Cs：2n 个一维表示，类 = Cn 的 n 个类各乘 E/σh */
function genCnh(n) {
  const classes = [];
  for (let j = 0; j < n; j++) {
    classes.push({ label: j === 0 ? 'E' : `C${n}^${j}`, n: 1 });
    classes.push({ label: j === 0 ? 'σh' : `S${n}^${j}`, n: 1 });
  }
  const irreps = [];
  for (let k = 0; k < n; k++) for (const s of [1, -1]) {
    const chars = classes.map((_, i) => {
      const j = Math.floor(i / 2), isSigma = i % 2 === 1;
      return mul(cis(TAU * k * j / n), z(isSigma ? s : 1));
    });
    irreps.push({ name: `${k === 0 ? 'A' : (k === n / 2 ? 'B' : `E${k}`)}${s === 1 ? 'g' : 'u'}`, dim: 1, chars });
  }
  return pack(classes, irreps);
}

/** Dnh = Dn × {σh}：Dn 的每个类复制成 g/u 两份 */
function genDnh(n) {
  const dn = genCnvOrDn(n, "C2'", 'd');    // 已 pack 的 Dn 表
  const vCount = n % 2 === 0 ? 2 : 1;
  const rot = [{ label: 'E', n: 1 }];
  for (let k = 1; k <= Math.floor((n - 1) / 2); k++) rot.push({ label: `2C${n}^${k}`, n: 2 });
  if (n % 2 === 0) rot.push({ label: `C${n}^${n / 2}`, n: 1 });
  const baseClasses = rot.concat(Array.from({ length: vCount }, (_, v) =>
    ({ label: `${n % 2 === 0 ? 'n/2' : 'n'}C2'`, n: n % 2 === 0 ? n / 2 : n })));
  const classes = [];
  for (const c of baseClasses) {
    classes.push({ label: c.label, n: c.n });
    classes.push({ label: c.label + '·σh', n: c.n });
  }
  const irreps = [];
  for (const r of dn.irreps) for (const s of [1, -1]) {
    const chars = [];
    r.chars.forEach((ch, i) => { chars.push(parseZ(ch)); chars.push(scale(parseZ(ch), s)); });
    irreps.push({ name: r.name + (s === 1 ? 'g' : 'u'), dim: r.dim, chars });
  }
  return pack(classes, irreps);
}
