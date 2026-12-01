// writers.js -- ★ 导出格式注册表（「导出其他格式文件」的扩展点）
//
// 目的：后续要加 xyz / pdb / cif / POSCAR / cube / 图片序列… 时，
//       只需要在某个模块里 registerWriter(...)，UI 会自动多出一项，不必改 GUI 代码。
//
// 一个 writer：
// {
//   id: 'xyz',                      // 唯一标识
//   label: 'XYZ 坐标',              // 菜单显示名
//   ext: '.xyz',                    // 建议扩展名（含点）
//   mime: 'text/plain;charset=utf-8',
//   supports: (ctx) => boolean,      // 当前数据是否可导出（默认：有原子即可）
//   write: (ctx) => string | Blob,   // 生成内容
// }
//
// ctx = { name, atoms:[{Z, label, xyz:[x,y,z]}], cell:[[..],[..],[..]]|null, cube, state }
//   单位一律 Å（reader 已把 Bohr 转过来了）；cell 是**完整晶胞向量**，不是格点步长。

import { state, molDispFor } from '../app/state.js';
import { symbolOfZ } from './periodic_table.js';
import { encodeHybrid36, HYBRID36_THRESHOLD, HYBRID36_REMARK } from './pdb_serial.js';
import { store } from '../app/store.js';
import { cellVectors, paramsFromVectors } from '../geom/cell.js';
import { frameAtoms, clampFrame } from '../geom/frames.js';
import { session } from '../app/session.js';
import { cartToFract } from './symmetry.js';

const REG = [];

/**
 * 注册一个导出器。
 * @returns {boolean} 是否新增（同 id 幂等）
 */
export function registerWriter(w) {
  if (!w || !w.id || typeof w.write !== 'function') {
    throw new Error('registerWriter(w)：必须提供 id 与 write(ctx)');
  }
  if (REG.some(x => x.id === w.id)) return false;
  REG.push({ ext: '.txt', mime: 'text/plain;charset=utf-8', supports: () => true, ...w });
  return true;
}

/** 当前可用的导出器（按注册顺序；`supports(ctx)` 为假的不出现） */
export function listWriters(ctx) {
  return REG.filter(w => {
    try { return w.supports(ctx); } catch { return false; }
  });
}

/** 取导出器的 ctx（当前「分子来源」的结构） */
export function structureContext() {
  const cube = store.cubes[state.molCube];
  if (!cube) return null;
  // 「正在显示的分子」= 当前子窗口里该分子的**当前帧**（多帧文件不能导第 0 帧）
  const disp = molDispFor(session.active, cube);
  const fi = clampFrame(cube, disp && disp.frameIndex);
  const src = frameAtoms(cube, fi) || cube.atoms || [];
  const atoms = src.map(a => ({
    Z: a.Z,
    label: a.label || symbolOfZ(a.Z),
    xyz: a.xyz.slice(),
  }));
  const cell = (cube.hasCell !== false) ? cellVectors(cube) : null;
  return { name: cube.name, atoms, cell, cube, state, frameIndex: fi };
}

/**
 * 生成导出内容并返回 { name, mime, text|blob }；找不到 writer / 无结构时返回 null。
 * @param {string} id writer id
 */
export function writeStructure(id) {
  const ctx = structureContext();
  if (!ctx) return null;
  const w = REG.find(x => x.id === id);
  if (!w || !w.supports(ctx)) return null;
  const base = ctx.name.replace(/\.[^.]+$/, '');
  const out = w.write(ctx);
  if (out instanceof Blob) return { name: base + w.ext, mime: out.type || w.mime, blob: out };
  return { name: base + w.ext, mime: w.mime, text: String(out) };
}

// ---------------------------------------------------------------- 内置导出器
/** XYZ：第一行原子数、第二行注释，随后每行 `元素 x y z`（Å）。最通用的结构交换格式。 */
registerWriter({
  id: 'xyz',
  label: 'XYZ 坐标',
  ext: '.xyz',
  supports: (ctx) => !!ctx && ctx.atoms.length > 0,
  write: (ctx) => [
    String(ctx.atoms.length),
    `${ctx.name} — exported by 分子/晶体 Web 查看器 (Å)`,
    ...ctx.atoms.map(a => `${a.label} ${a.xyz[0].toFixed(6)} ${a.xyz[1].toFixed(6)} ${a.xyz[2].toFixed(6)}`),
  ].join('\n') + '\n',
});

// ---------------------------------------------------------------- 结构格式（与「支持加载」的格式对应）
// 单位一律 Å。有晶胞的格式要求 ctx.cell（完整晶胞向量）；无晶胞时菜单里自动不出现。
const f6 = n => Number(n).toFixed(6);
// PDB 固定列：超长时按规范用 '*' 占位，不能 slice 截断（会把 1e8 读成 1e7，静默错一个数量级）
const f8_3 = n => { const v = Number(n); if (!Number.isFinite(v)) return '********'; const s = v.toFixed(3); return s.length <= 8 ? s.padStart(8) : '********'; };
const f6_2 = n => { const v = Number(n); if (!Number.isFinite(v)) return '******'; const s = v.toFixed(2); return s.length <= 6 ? s.padStart(6) : '******'; };

/** 按元素分组（POSCAR 要求同种元素相邻）：保持首次出现顺序 */
function groupByElement(atoms) {
  const order = [], byZ = new Map();
  atoms.forEach((a, i) => {
    if (!byZ.has(a.Z)) { byZ.set(a.Z, { Z: a.Z, label: a.label, idx: [] }); order.push(a.Z); }
    byZ.get(a.Z).idx.push(i);
  });
  return order.map(z => byZ.get(z));
}

/** 分数坐标；无晶胞或奇异晶胞时返回 null（调用方回退笛卡尔） */
function fracOf(atoms, cell) {
  if (!cell) return null;
  const out = atoms.map(a => cartToFract(a.xyz, cell));
  return out.some(x => !x) ? null : out;
}

/** 键表（cube.bonds 可能为 undefined：无键信息的文件） */
function bondsOf(ctx) {
  const b = ctx.cube && ctx.cube.bonds;
  return Array.isArray(b) ? b : [];
}

/** VASP POSCAR：缩放 1.0、按元素分组的直接坐标。可被 readCubeAuto 直接读回。 */
registerWriter({
  id: 'poscar',
  label: 'VASP POSCAR',
  ext: '.vasp',
  supports: ctx => !!ctx && ctx.atoms.length > 0 && !!ctx.cell,
  write: ctx => {
    const g = groupByElement(ctx.atoms);
    const fr = fracOf(ctx.atoms, ctx.cell);
    const L = [`${ctx.name} — exported by 分子/晶体 Web 查看器`, '1.0'];
    for (const v of ctx.cell) L.push(`  ${f6(v[0])}  ${f6(v[1])}  ${f6(v[2])}`);
    L.push('  ' + g.map(x => x.label).join('  '));
    L.push('  ' + g.map(x => x.idx.length).join('  '));
    if (fr) {
      L.push('Direct');
      for (const x of g) for (const i of x.idx) L.push(`  ${f6(fr[i][0])}  ${f6(fr[i][1])}  ${f6(fr[i][2])}`);
    } else {
      L.push('Cartesian');
      for (const x of g) for (const i of x.idx) {
        const p = ctx.atoms[i].xyz;
        L.push(`  ${f6(p[0])}  ${f6(p[1])}  ${f6(p[2])}`);
      }
    }
    return L.join('\n') + '\n';
  },
});

/** CIF：P1（不做对称展开），晶胞参数 + 分数坐标。 */
registerWriter({
  id: 'cif',
  label: 'CIF 晶体',
  ext: '.cif',
  supports: ctx => !!ctx && ctx.atoms.length > 0 && !!ctx.cell,
  write: ctx => {
    const p = paramsFromVectors(ctx.cell);
    const fr = fracOf(ctx.atoms, ctx.cell);
    if (!p || !fr) return '';
    const safe = String(ctx.name).replace(/[^\w.\-]+/g, '_');
    const L = [
      `data_${safe}`,
      `_audit_creation_method   '分子/晶体 Web 查看器'`,
      `_cell_length_a    ${f6(p.a)}`,
      `_cell_length_b    ${f6(p.b)}`,
      `_cell_length_c    ${f6(p.c)}`,
      `_cell_angle_alpha ${f6(p.alpha)}`,
      `_cell_angle_beta  ${f6(p.beta)}`,
      `_cell_angle_gamma ${f6(p.gamma)}`,
      `_symmetry_space_group_name_H-M   'P 1'`,
      `_symmetry_Int_Tables_number      1`,
      `loop_`,
      `_symmetry_equiv_pos_as_xyz`,
      `  'x, y, z'`,
      `loop_`,
      `_atom_site_label`,
      `_atom_site_type_symbol`,
      `_atom_site_fract_x`,
      `_atom_site_fract_y`,
      `_atom_site_fract_z`,
    ];
    ctx.atoms.forEach((a, i) => {
      L.push(`  ${a.label}${i + 1}  ${a.label}  ${f6(fr[i][0])}  ${f6(fr[i][1])}  ${f6(fr[i][2])}`);
    });
    return L.join('\n') + '\n';
  },
});

/** PDB：ATOM 记录（严格固定列）+ CONECT（多键按重复行，Jmol 兼容约定）。 */
registerWriter({
  id: 'pdb',
  label: 'PDB 结构',
  ext: '.pdb',
  supports: ctx => !!ctx && ctx.atoms.length > 0,
  write: ctx => {
    // serial 超过 5 位十进制时启用 hybrid-36（PDB 社区约定），并在 REMARK 声明；
    // reader 按声明解码，保证导出→回读对偶；≤99999 时行为完全不变。
    const hybrid = ctx.atoms.length > HYBRID36_THRESHOLD;
    const serial = (n) => hybrid ? encodeHybrid36(n) : String(n).padStart(5);
    const L = [
      `REMARK   exported by 分子/晶体 Web 查看器`,
      ...(hybrid ? [HYBRID36_REMARK] : []),
    ];
    ctx.atoms.forEach((a, i) => {
      const nm = String(a.label || 'X').padEnd(4).slice(0, 4);
      const p = a.xyz;
      // 1-6 ATOM / 7-11 serial / 13-16 name / 18-20 resName / 22 chain / 23-26 resSeq / 31-38 xyz / 77-78 element
      // PDB 固定列：1-6 ATOM / 7-11 serial / 13-16 name / 17 altLoc / 18-20 resName /
      // 22 chain / 23-26 resSeq / 31-38 x / 39-46 y / 47-54 z / 55-60 occ / 61-66 temp / 77-78 element
      const elem = symbolOfZ(a.Z || 0).toUpperCase().padStart(2).slice(-2);
      L.push('ATOM  ' + serial(i + 1) + ' ' + nm
        + ' MOL A' + String(1).padStart(4) + '    '
        + f8_3(p[0]) + f8_3(p[1]) + f8_3(p[2])
        + f6_2(1) + f6_2(0) + ' '.repeat(10) + elem);
    });
    for (const b of bondsOf(ctx)) {
      const i = b.i + 1, j = b.j + 1;
      const reps = Math.max(1, Math.min(3, Math.round(b.order || 1)));
      for (let k = 0; k < reps; k++) {
        L.push('CONECT' + serial(i) + serial(j));
      }
    }
    L.push('END');
    return L.join('\n') + '\n';
  },
});

/** MOL2：含键与键级（aromatic 记为 ar）。 */
registerWriter({
  id: 'mol2',
  label: 'Tripos MOL2',
  ext: '.mol2',
  supports: ctx => !!ctx && ctx.atoms.length > 0,
  write: ctx => {
    const bs = bondsOf(ctx);
    const L = ['@<TRIPOS>MOLECULE', String(ctx.name).replace(/\s+/g, '_'),
      `  ${ctx.atoms.length} ${bs.length} 0 0 0`, 'SMALL', 'NO_CHARGES', '', ''];
    L.push('@<TRIPOS>ATOM');
    ctx.atoms.forEach((a, i) => {
      const p = a.xyz;
      L.push(`${String(i + 1).padStart(7)} ${(a.label + (i + 1)).padEnd(8)} `
        + `${p[0].toFixed(4).padStart(10)} ${p[1].toFixed(4).padStart(10)} ${p[2].toFixed(4).padStart(10)} `
        + `${a.label.padEnd(4)} 1 MOL 0.0000`);
    });
    if (bs.length) {
      L.push('@<TRIPOS>BOND');
      bs.forEach((b, k) => {
        const ord = b.type === 'aromatic' ? 'ar'
          : b.type === 'dashed' || b.type === 'mixed' ? '1'
            : String(Math.max(1, Math.min(3, Math.round(b.order || 1))));
        L.push(`${String(k + 1).padStart(6)} ${String(b.i + 1).padStart(6)} ${String(b.j + 1).padStart(6)} ${ord}`);
      });
    }
    return L.join('\n') + '\n';
  },
});

/** GROMACS .gro：固定列宽，坐标单位 nm（Å/10），盒向量 3 或 9 值。 */
registerWriter({
  id: 'gro',
  label: 'GROMACS GRO',
  ext: '.gro',
  supports: ctx => !!ctx && ctx.atoms.length > 0,
  write: ctx => {
    const L = [`${ctx.name} — exported by 分子/晶体 Web 查看器`, String(ctx.atoms.length).padStart(5)];
    ctx.atoms.forEach((a, i) => {
      const p = a.xyz.map(x => x / 10);        // Å → nm
      L.push(String(1).padStart(5) + 'MOL  ' + String(a.label).padStart(5).slice(-5)
        + String(i + 1).padStart(5)
        + p[0].toFixed(3).padStart(8) + p[1].toFixed(3).padStart(8) + p[2].toFixed(3).padStart(8));
    });
    if (ctx.cell) {
      // 盒行：3 值（正交）或 9 值（三斜，GROMACS 顺序 v1x v2y v3z v1y v1z v2x v2z v3x v3y）
      const C = ctx.cell.map(v => v.map(x => x / 10));
      const ortho = Math.abs(C[0][1]) < 1e-6 && Math.abs(C[0][2]) < 1e-6
        && Math.abs(C[1][0]) < 1e-6 && Math.abs(C[1][2]) < 1e-6
        && Math.abs(C[2][0]) < 1e-6 && Math.abs(C[2][1]) < 1e-6;
      const vals = ortho
        ? [C[0][0], C[1][1], C[2][2]]
        : [C[0][0], C[1][1], C[2][2], C[0][1], C[0][2], C[1][0], C[1][2], C[2][0], C[2][1]];
      L.push(vals.map(v => v.toFixed(5).padStart(10)).join(''));
    } else {
      L.push((0).toFixed(5).padStart(10).repeat(3));
    }
    return L.join('\n') + '\n';
  },
});

/** CHARMM .crd：宽松文本（读取器按空白切分），坐标 Å。 */
registerWriter({
  id: 'crd',
  label: 'CHARMM CRD',
  ext: '.crd',
  supports: ctx => !!ctx && ctx.atoms.length > 0,
  write: ctx => {
    const L = [`* ${ctx.name} — exported by 分子/晶体 Web 查看器`, '*', String(ctx.atoms.length).padStart(5)];
    ctx.atoms.forEach((a, i) => {
      const p = a.xyz;
      L.push(String(i + 1).padStart(5) + String(1).padStart(5) + ' MOL  '
        + String(a.label).padEnd(4).slice(0, 4)
        + p[0].toFixed(5).padStart(10) + p[1].toFixed(5).padStart(10) + p[2].toFixed(5).padStart(10)
        + '  MOL  ' + String(1).padStart(5) + '    0.00000');
    });
    return L.join('\n') + '\n';
  },
});
