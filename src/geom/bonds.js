// bonds.js -- 成键判定（距离判据）
//
// 判据本体在 io/periodic_table.js 的 shouldBond()（数据与默认值都在那边），
// 这里只负责「遍历所有原子对 + 套用当前界面参数」。
//
// 默认判据：min < d < scale × (rcov_i + rcov_j)，且两端都不是碱/碱土金属（Be 除外）。
// scale 默认 1.15（可在界面「成键比例」调），min 默认 0.35 Å。
//
// 为什么用共价半径和而不是 vdW 和：vdW 和约为键长的 1.6–1.9 倍，用它当上限会把
// 「非键接触」全判成键，分子会被几百根棍糊成一团。
// 为什么排除碱/碱土金属：电解液/溶剂化团簇里 Na⁺…O 距离 2.3–2.4 Å 正好落在 C–O 的判据区间，
// 但那是配位作用不是共价键 —— 真实配位由等值面 / ESP 图表达，不该画成棍。
//
// 该判据对周期体系天然有效：调用方先把原子按晶格复制成超晶格，
// 跨边界的键由距离判据自动覆盖，不需要特殊处理。
// （前提是平移量取**完整晶胞向量**，见 view/molecule.js 的注释。）

import { state } from '../app/state.js';
import { shouldBond, rcovOfZ } from '../io/periodic_table.js';

/**
 * @param {{Z:number, xyz:number[]}[]} atoms 原子列表（坐标单位 Å）
 * @param {{scale?:number, min?:number, ionic?:boolean}} [opts]
 *        不传则用 state 里的界面参数（bondScale / bondMin）
 * @returns {[number, number][]} 成键的原子下标对（i < j）
 */
export function detectBonds(atoms, opts) {
  const scale = (opts && opts.scale !== undefined) ? opts.scale : state.bondScale;
  const min = (opts && opts.min !== undefined) ? opts.min : state.bondMin;
  const o = { scale, min, ionic: (opts && opts.ionic !== undefined) ? opts.ionic : undefined };

  const bonds = [];
  const n = atoms.length;
  // 半径先查一遍（每原子两次查表 × O(N²) 对 → 提到循环外，元素种类很少，收益明显）
  const rc = new Float64Array(n);
  for (let i = 0; i < n; i++) rc[i] = rcovOfZ(atoms[i].Z);

  for (let i = 0; i < n; i++) {
    const ai = atoms[i].xyz;
    const Zi = atoms[i].Z;
    for (let j = i + 1; j < n; j++) {
      const aj = atoms[j].xyz;
      const dx = ai[0] - aj[0], dy = ai[1] - aj[1], dz = ai[2] - aj[2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      // 先用最松的上限剪枝：超过 sum × 最大 scale 一定不成键
      const cut = scale * (rc[i] + rc[j]);
      if (d <= min || d >= cut) continue;
      if (shouldBond(Zi, atoms[j].Z, d, o)) bonds.push([i, j]);
    }
  }
  return bonds;
}

/** 某个原子在给定原子列表里的邻居数（保留给未来的「编辑分子 / 配位数统计」） */
export function coordinationNumber(atoms, idx, opts) {
  const o = opts || { scale: state.bondScale, min: state.bondMin };
  const a = atoms[idx];
  if (!a) return 0;
  let n = 0;
  for (let j = 0; j < atoms.length; j++) {
    if (j === idx) continue;
    const b = atoms[j];
    const dx = a.xyz[0] - b.xyz[0], dy = a.xyz[1] - b.xyz[1], dz = a.xyz[2] - b.xyz[2];
    if (shouldBond(a.Z, b.Z, Math.sqrt(dx * dx + dy * dy + dz * dz), o)) n++;
  }
  return n;
}
