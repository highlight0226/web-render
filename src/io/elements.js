// elements.js -- 元素字段的**容错解析**（把各种文件格式里的元素写法归一成原子序数 Z）
//
// 数据本身（符号/序数/质量/半径/价电子/颜色…）不在这里，全部在 ./periodic_table.js。
// 本文件只解决一件事：面对五花八门的「元素字段」写法，尽量猜对是哪个元素。
//
// 各格式的实际写法：
//   · VASP 物种名     C / Na1 / O_s / Fe_pv（后缀是赝势标签）
//   · PDB 原子名      1HB / CA / HG2（前导数字是远程/分支标识，CA 可能是 α 碳而非钙）
//   · SYBYL(MOL2)     C.3 / N.am / C.ar（点号后是杂化态）
//   · CIF             _atom_site_type_symbol（C）或 label（C1 / C12）
//   · XYZ / CRD       标准元素符号，偶见小写或全大写（cl / CL）
//   · 同位素标记      D（氘）/ T（氚）→ 都按 H 处理

import { Z_OF, symbolOfZ, EL } from './periodic_table.js';

// 常见的「不是元素符号但化学意义明确」的别名
const ALIAS = {
  D: 1, T: 1,              // 氘 / 氚 → 氢
  X: 0,                    // 占位符
};

/** 元素符号 → 原子序数（区分大小写查表；未命中返回 0） */
export const SYMBOL_TO_Z = Z_OF;

export { symbolOfZ };

/** 是否是一个合法元素符号（标准大小写） */
export function isElementSymbol(s) {
  return !!EL[Z_OF[String(s || '')]];
}

/** VASP 物种名 → Z（C / Na1 / O_s 等，仅取首部字母段） */
export function speciesToZ(label) {
  const m = String(label == null ? '' : label).match(/^[A-Za-z]{1,2}/);
  if (!m) return 0;
  const w = m[0];
  const cap = w[0].toUpperCase() + w.slice(1).toLowerCase();
  // 先试两字母（Na/Cl/Si…），再退一字母（避免 "C1" 被当成 Ca 之类）
  if (Z_OF[cap]) return Z_OF[cap];
  return Z_OF[w[0].toUpperCase()] || 0;
}

/**
 * 从任意「元素字段」容错解析原子序数。
 *
 * 依次尝试：
 *   1. 去 SYBYL 杂化后缀（.3 / .ar / .am）
 *   2. 去前导数字（1HB → HB、2HG2 → HG2）
 *   3. 取前 1–3 个字母
 *   4. 标准大小写查表（Cl / Na / Fe）
 *   5. 退化到首字母（HB → H、CB → C；注意 CA 会先命中 Ca，这是 PDB 的经典歧义，
 *      调用方对 PDB 应优先用 77–78 列的元素字段，别走原子名）
 *
 * @returns {number} 原子序数；无法判定返回 0（渲染为兜底灰球）
 */
export function elementFromToken(tok) {
  const s = String(tok == null ? '' : tok).trim();
  if (!s) return 0;

  let t = s.split('.')[0];                    // C.3 / N.am → C / N
  t = t.replace(/^[0-9]+/, '');               // 1HB / 2HG2 → HB / HG2
  const m = t.match(/^[A-Za-z]{1,3}/);
  if (!m) return 0;
  const w = m[0];

  const cap = w[0].toUpperCase() + w.slice(1).toLowerCase();
  if (Z_OF[cap]) return Z_OF[cap];

  const one = w[0].toUpperCase();             // HB → H，FE → F（"Fe" 已在上面命中）
  if (ALIAS[one] !== undefined) return ALIAS[one];
  return Z_OF[one] || 0;
}

/**
 * 严格解析：只接受「标准元素符号」，不做首字母退化。
 * 用于 POSCAR 的物种行、CIF 的 type_symbol 这类本来就规范的来源，
 * 避免把 "CA"（钙 vs α-碳）猜错。
 */
export function elementStrict(tok) {
  const w = String(tok == null ? '' : tok).trim().match(/^[A-Za-z]{1,2}/);
  if (!w) return 0;
  const cap = w[0][0].toUpperCase() + w[0].slice(1).toLowerCase();
  return Z_OF[cap] || 0;
}
