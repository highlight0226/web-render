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

import { state } from '../app/state.js';
import { symbolOfZ } from './periodic_table.js';
import { store } from '../app/store.js';
import { cellVectors } from '../geom/cell.js';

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
  const atoms = (cube.atoms || []).map(a => ({
    Z: a.Z,
    label: a.label || symbolOfZ(a.Z),
    xyz: a.xyz.slice(),
  }));
  const cell = (cube.hasCell !== false) ? cellVectors(cube) : null;
  return { name: cube.name, atoms, cell, cube, state };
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
