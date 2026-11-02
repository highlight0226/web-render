// format_registry.js -- ★ 输入格式的统一入口（「输出文件解析」也挂在这里）
//
// 底层实现是 io/cube_reader.js 里的 FORMATS 表（cube / CHGCAR·LOCPOT / POSCAR + 全部纯分子格式）。
// 本文件只做两件事：
//   1) 把 `registerFormat()` 作为**公开扩展点**导出；
//   2) 提供 `readDocument()`，把解析结果归一成「文档」描述，供上层统一消费。
//
// 后续新增（例如 Gaussian .log / ORCA .out / VASP OUTCAR 的能量与频率）：
//   registerFormat({
//     kind: 'gaussian-log',
//     exts: ['.log', '.out'],
//     sniff: t => ({ ok: /Gaussian,\s*Inc\./.test(t.slice(0, 4000)) }),
//     parse: (t, name) => ({
//       name, kind: 'gaussian-log',
//       hasGrid: false, hasCell: false,
//       atoms: parseGeometry(t),          // 若含结构，可直接画出来
//       calc: { energy: ..., freqs: [...] },   // 计算结果的额外字段，功能面板自行取用
//     }),
//   });
// 归一后的 document.kind 会等于注册时的 kind，面板可以按它分发（见 features/index.js）。

import { readCubeAuto, registerFormat, listFormats, volStats } from './cube_reader.js';

export { registerFormat, listFormats, volStats };

/**
 * 读取一个文件文本 → 统一文档描述。
 * @param {string} text 文件全文
 * @param {string} name 文件名（决定扩展名提示）
 * @param {{maxDim?:number}} [opts] 体数据自动降采样阈值
 * @returns {{
 *   kind:string, name:string, cube:object, by:'ext'|'content',
 *   hasGrid:boolean, hasCell:boolean,
 *   downsampled?:boolean, factor?:number, origDims?:number[]
 * }}
 * @throws Error（`e.notCube === true` 表示没有任何格式匹配）
 */
export function readDocument(text, name, opts) {
  const r = readCubeAuto(text, name, opts);
  const c = r.cube;
  return {
    kind: r.kind,
    name,
    cube: c,
    by: r.by,
    hasGrid: c.hasGrid !== false,
    hasCell: c.hasCell !== false,
    downsampled: r.downsampled,
    factor: r.factor,
    origDims: r.origDims,
  };
}
