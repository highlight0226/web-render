// color.js -- 颜色小工具（sRGB 十六进制 / 0..1 三元组 → THREE.Color）
//
// 注意 sRGB：元素配色、色标都是「给人看的 sRGB 值」，而 three 内部按线性空间混合，
// 所以必须 `setRGB(r,g,b, SRGBColorSpace)` 让 three 做一次转换；直接 setRGB 会偏亮/偏艳。

import * as THREE from 'three';

/** [r,g,b]（sRGB 0..1）→ THREE.Color（已转线性工作空间） */
export function col(rgb) {
  return new THREE.Color().setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
}

/** '#rrggbb' → [r,g,b]（0..1，sRGB） */
export function hexToRgb(h) {
  h = String(h).replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

/** '#rrggbb' → THREE.Color（已转线性工作空间） */
export function hexColor(h) { return col(hexToRgb(h)); }
