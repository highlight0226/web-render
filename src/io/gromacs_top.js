// gromacs_top.js -- GROMACS .top / .itp 拓扑读取（只取原子与键，不含坐标）
//
// GROMACS 的拓扑文件没有坐标；它必须和 .gro / .pdb 等坐标文件配对使用。
// 本模块只回答两件事：
//   1) 顶层 [ molecules ] 展开后一共有多少原子；
//   2) 按 1-based 原子编号给出的 [ bonds ] / [ constraints ] / [ settles ] 展开成全局键。
//
// ⚠ 不解析 #include：.top 通常把分子定义放在 .itp 里。若当前文件只有 #include，
//   会明确报错并提示直接载入被包含的 .itp；不做路径猜测。
// ⚠ 键一律按单键（GROMACS 的 [ bonds ] 没有键级概念）。

const SECTION_RE = /^\s*\[\s*([^\]]+?)\s*\]\s*$/;

/** 去掉行内 `;` 注释；保留空行用于分节判断 */
function cleanLine(line) {
  const i = line.indexOf(';');
  return (i >= 0 ? line.slice(0, i) : line).trim();
}

export function sniffGromacsTop(text) {
  if (!text || text.length < 20) return { ok: false, reason: '文件太小，不像 GROMACS 拓扑' };
  const head = text.slice(0, 200000);
  if (!/^\s*\[\s*(moleculetype|atoms|bonds|molecules)\s*\]/im.test(head)) {
    return { ok: false, reason: '没有 [ moleculetype ] / [ atoms ] / [ bonds ] 段' };
  }
  return { ok: true };
}

function pushBond(list, i, j) {
  if (!Number.isInteger(i) || !Number.isInteger(j) || i < 1 || j < 1 || i === j) return;
  list.push([Math.min(i, j), Math.max(i, j)]);
}

/**
 * @returns {{
 *   name:string, atoms:{resName:string, atomName:string}[], bonds:{i:number,j:number,order:number,type:string}[],
 *   moleculeTypes:string[], warnings:string[]
 * }}
 *   bonds 的 i/j 是**全局 0-based** 下标，可直接挂到 cube.bonds。
 */
export function readGromacsTop(text, name = 'topology.top') {
  const lines = text.split(/\r?\n/);
  const types = [];
  let cur = null;
  let section = '';
  let includeCount = 0;
  const molecules = [];

  const ensureType = () => {
    if (!cur) {
      cur = { name: '', atoms: [], bonds: [], constraints: [], settles: [] };
      types.push(cur);
    }
    return cur;
  };

  for (const raw of lines) {
    if (/^\s*#include\b/.test(raw)) { includeCount++; continue; }
    const line = cleanLine(raw);
    if (!line) continue;
    const m = line.match(SECTION_RE);
    if (m) { section = m[1].toLowerCase(); continue; }

    const f = line.split(/\s+/);
    if (section === 'moleculetype') {
      if (!cur || cur.atoms.length) {
        cur = { name: f[0], atoms: [], bonds: [], constraints: [], settles: [] };
        types.push(cur);
      } else if (!cur.name) cur.name = f[0];
    } else if (section === 'atoms') {
      // nr type resnr residue atom cgnr charge mass
      if (f.length >= 5) {
        ensureType().atoms.push({ resName: f[3], atomName: f[4] });
      }
    } else if (section === 'bonds' || section === 'constraints') {
      if (f.length >= 2) {
        const i = parseInt(f[0], 10), j = parseInt(f[1], 10);
        if (Number.isInteger(i) && Number.isInteger(j)) {
          const t = ensureType();
          (section === 'bonds' ? t.bonds : t.constraints).push([i, j]);
        }
      }
    } else if (section === 'settles') {
      // ow funct doh dhh：用连续三个原子表示一个水分子
      const ow = parseInt(f[0], 10);
      if (Number.isInteger(ow)) ensureType().settles.push(ow);
    } else if (section === 'molecules') {
      // name count
      const count = parseInt(f[1], 10);
      if (f[0] && Number.isInteger(count) && count > 0) molecules.push({ name: f[0], count });
    }
  }

  const warnings = [];
  if (includeCount && types.every(t => !t.atoms.length)) {
    throw new Error(`GROMACS 拓扑「${name}」只有 #include，没有内联 [ atoms ]；请直接载入对应的 .itp 文件`);
  }
  const withAtoms = types.filter(t => t.atoms.length);
  if (!withAtoms.length) throw new Error(`GROMACS 拓扑「${name}」没有 [ atoms ] 段`);

  // 没有 [ molecules ] 时（典型 .itp），取第一个有原子的 moleculetype，按 1 个分子处理。
  const recipe = molecules.length
    ? molecules
    : [{ name: withAtoms[0].name || '', count: 1 }];
  const byName = new Map(withAtoms.map(t => [t.name, t]));
  const atoms = [];
  const bonds = [];
  for (const r of recipe) {
    const t = byName.get(r.name) || (molecules.length ? null : withAtoms[0]);
    if (!t) { warnings.push(`[ molecules ] 引用了未定义的 moleculetype「${r.name}」，已跳过`); continue; }
    const base = atoms.length;
    const size = t.atoms.length || 0;
    if (!Number.isFinite(size) || base + r.count * size > 2000000) {
      throw new Error(`GROMACS 拓扑「${name}」展开原子数超过 2,000,000，拒绝继续`);
    }
    for (let k = 0; k < r.count; k++) {
      for (const a of t.atoms) atoms.push(a);
      for (const [i, j] of t.bonds.concat(t.constraints)) pushBond(bonds, base + k * t.atoms.length + i, base + k * t.atoms.length + j);
      for (const ow of t.settles) {
        const b = base + k * t.atoms.length + ow;
        pushBond(bonds, b, b + 1);
        pushBond(bonds, b, b + 2);
      }
    }
  }
  if (!atoms.length) throw new Error(`GROMACS 拓扑「${name}」展开后没有原子`);
  // 去重（同一对原子可能同时出现在 bonds / constraints）
  const seen = new Set();
  const unique = [];
  for (const [i, j] of bonds) {
    const k = `${i},${j}`;
    if (seen.has(k) || i > atoms.length || j > atoms.length) continue;
    seen.add(k);
    unique.push({ i: i - 1, j: j - 1, order: 1, type: 'solid' });
  }
  if (!unique.length) warnings.push('拓扑中没有 [ bonds ] / [ constraints ] / [ settles ]，只应用了原子匹配');
  return { name, atoms, bonds: unique, moleculeTypes: withAtoms.map(t => t.name), warnings };
}

/**
 * 把拓扑键挂到坐标 cube 上。原子数必须完全一致（不按名称猜，避免错位）。
 * @returns {{ok:boolean, reason?:string, bonds?:number}}
 */
export function attachGromacsTopology(cube, top) {
  if (!cube || !cube.atoms) return { ok: false, reason: '没有坐标结构' };
  if (cube.atoms.length !== top.atoms.length) {
    return { ok: false, reason: `拓扑 ${top.atoms.length} 原子，坐标 ${cube.atoms.length} 原子，数量不一致` };
  }
  cube.bonds = top.bonds.map(b => ({ ...b }));
  cube.bondOrderSource = top.bonds.length ? 'connectivity' : 'none';
  cube.topology = { name: top.name, molecules: top.moleculeTypes, bonds: top.bonds.length };
  return { ok: true, bonds: top.bonds.length };
}
