// pdb_serial.js -- PDB serial 字段的 hybrid-36 编解码
//
// PDB v3.3 规定 serial 在 7-11 列（5 字符）：十进制最多 99999。
// 超过时若用 padStart(5) 直接写 6 位数字，整行固定列右移，坐标/元素全错。
//
// 采用 PDB 社区（PyMOL / VMD）的 hybrid-36 约定：每位 0-9 / A-Z 共 36 进制，
// 5 位可表示到 36^5-1 = 60466175。为避免"纯数字 5 位"的十进制/hybrid-36 歧义，
// 本实现**只在 serial > 99999 时启用** hybrid-36，并在 REMARK 行声明；
// reader 看到声明才按 hybrid-36 解码，否则保持原有 parseInt 行为。

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const HYBRID36_MAX = 36 ** 5 - 1;          // 60466175
export const HYBRID36_REMARK = 'REMARK   hybrid-36 serial numbers';
export const HYBRID36_THRESHOLD = 99999;          // 超过才启用

/** 把正整数编码成 5 字符 hybrid-36（不足左补 '0'）；超范围返回 null */
export function encodeHybrid36(n) {
  if (!Number.isInteger(n) || n < 0 || n > HYBRID36_MAX) return null;
  let s = '';
  for (let i = 0; i < 5; i++) { s = DIGITS[n % 36] + s; n = Math.floor(n / 36); }
  return s;
}

/** 解析 5 字符 hybrid-36；非法字符或超范围返回 NaN */
export function decodeHybrid36(s) {
  if (typeof s !== 'string' || s.length !== 5) return NaN;
  let n = 0;
  for (const ch of s.toUpperCase()) {
    const d = DIGITS.indexOf(ch);
    if (d < 0) return NaN;
    n = n * 36 + d;
  }
  return n;
}

/** 文本是否声明了 hybrid-36 serial */
export function isHybrid36(text) {
  return typeof text === 'string' && /^REMARK\s+hybrid-36 serial numbers/im.test(text);
}

/** 解析一个 serial 字段：hybrid 模式用 hybrid-36，否则用十进制（现有行为） */
export function parseSerial(field, hybrid) {
  return hybrid ? decodeHybrid36(field) : parseInt(field, 10);
}
