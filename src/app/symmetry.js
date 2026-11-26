// symmetry.js -- 调用 Worker 里的 moyo-wasm 做空间群/晶系判定
//
// 输入对 moyo 是 (cell, fractional positions, atomic numbers)。我们的 cube 存笛卡尔坐标，
// 因此这里统一换算；晶胞向量用完整晶胞向量（axes × dims），单位 Å。

import { cellVectors } from '../geom/cell.js';
import { cartToFract } from '../io/symmetry.js';

let worker = null;
let seq = 0;
const pending = new Map();

function getWorker() {
  if (worker || typeof Worker === 'undefined') return worker;
  worker = new Worker(new URL('./symmetry_worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data || {};
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (ok) p.resolve(result); else p.reject(new Error(error || 'moyo 判定失败'));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || '对称性 Worker 异常'));
    pending.clear();
    try { worker.terminate(); } catch (_) { /* 已退出 */ }
    worker = null;
  };
  return worker;
}

/** 把当前 cube 打包成 moyo 的 MoyoCell 输入结构 */
export function symmetryCellFromCube(cube) {
  const C = cellVectors(cube);
  if (!C || C.length !== 3) return null;
  const positions = [], numbers = [];
  for (const at of (cube.atoms || [])) {
    if (!at || !Array.isArray(at.xyz)) continue;
    const f = cartToFract(at.xyz, C);
    if (!f) continue;
    positions.push(f);
    numbers.push(Number(at.Z) || 0);
  }
  if (!positions.length) return null;
  return { lattice: { basis: C.flat() }, positions, numbers };
}

/** 异步判定；返回 JSON 化结果（可直接写入 cube.symState.result） */
export function analyzeSymmetry({ cube, symprec = 0.05 }) {
  const cell = symmetryCellFromCube(cube);
  if (!cell) return Promise.reject(new Error('没有可用原子或合法晶胞'));
  const w = getWorker();
  if (!w) return Promise.reject(new Error('当前浏览器不支持 Module Worker'));
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, cell, symprec });
  });
}
