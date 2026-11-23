// verify_geometry.mjs -- 纯 Node 几何功能核对（无需浏览器）
//
// 覆盖：3D HPKOT 标准/几何推荐路径、BZ 体积不变量、fracCell 反算自洽；
//       2D 五种 Bravais 分类/路径/平面 BZ；kToFrac 快版一致性；真空层判定。
// 用法：node tools/verify_geometry.mjs
import { planKPath } from '../src/geom/kpath.js';
import { planKPath2D, classify2D, firstBZ2D } from '../src/geom/kpath2d.js';
import { firstBZ, reciprocalVectors, kToFrac, makeKToFrac, fracToK } from '../src/geom/brillouin.js';
import { detectLayer } from '../src/geom/dimension.js';

let pass = 0, fail = 0;
const ck = (name, ok, d='') => { ok ? pass++ : fail++; console.log(`${ok?'PASS':'FAIL'}  ${name}${d?'  —  '+d:''}`); };

// 1) 3D fcc：标准路径 + BZ 体积不变量（几何推荐 fmt 也测一次）
const C3 = [[3.52,0,0],[0,3.52,0],[0,0,3.52]];
const meta3 = { number:225, hm:'F m -3 m', bravaisClass:'cF', system:'cubic', stdCell:null };
const p3 = planKPath(C3, { meta: meta3 });
ck('3D fcc 标准路径 Γ–X–U–K 起', p3 && p3.mode==='standard' && p3.pathString.includes('Γ–X–U–K'), p3&&p3.pathString);
ck('3D BZ 体积守恒（valid）', p3 && p3.bz.valid && p3.bzInfo.volumeError < 1e-6, p3&&String(p3.bzInfo.volumeError));
ck('3D 高分点 fracCell 反算自洽', p3 && p3.points.every(p => {
  const back = kToFrac(reciprocalVectors(C3), p.cart);
  return back && Math.max(...back.map((x,i)=>Math.abs(x-p.fracCell[i]))) < 1e-6;
}));
const pg = planKPath(C3, { lattice:'geometric' });
ck('几何推荐模式仍有 BZ 与路径', pg && pg.mode==='geometric' && pg.bz.valid && pg.segments.length>0, pg&&String(pg.segments.length));

// 2) 2D 五类：BZ 单面多边形 + 路径 + 分类
const cells = {
  hex: [[2.46,0,0],[-1.23,2.132,0],[0,0,20]],
  square: [[3,0,0],[0,3,0],[0,0,20]],
  rect: [[3,0,0],[0,5,0],[0,0,20]],
  crect: [[4,0,0],[4*Math.cos(80*Math.PI/180),4*Math.sin(80*Math.PI/180),0],[0,0,20]], // a=b=4, γ=80° → 心矩形
  oblique: [[3,0,0],[1.2,4.2,0],[0,0,20]], // a≠b, γ≠90 → 斜方
};
for (const [k,C] of Object.entries(cells)) {
  const cls = classify2D(C), p = planKPath2D(C);
  ck(`2D ${k}: 分类/路径/BZ`, cls.key===k && p && p.dim==='2d' && p.bzInfo.faces===1 && p.segments.length>0,
     `${cls.key}/${p&&p.pathString}/${p&&p.bzInfo.faces}`);
}
// 3) makeKToFrac 与 kToFrac 一致
const B = reciprocalVectors(C3), f = makeKToFrac(B), k = fracToK(B,[.25,.5,.125]);
ck('makeKToFrac 与 kToFrac 数值一致', Math.max(...kToFrac(B,k).map((x,i)=>Math.abs(x-f(k)[i]))) < 1e-12);
// 4) detectLayer：有 vacuum / 无 vacuum
const atoms20 = [{xyz:[0,0,0]}];
ck('detectLayer: 20Å 真空判二维', detectLayer(cells.hex, atoms20.concat([{xyz:[0,0,0.1]}])).is2D === true);
ck('detectLayer: 3.5Å 周期不判二维', detectLayer([[3,0,0],[0,3,0],[0,0,3.5]], atoms20.concat([{xyz:[0,0,0.1]}])).is2D === false);
// 5) firstBZ2D 复用外部 B 与自算 B 一致
const a = firstBZ2D(cells.hex), b2 = firstBZ2D(cells.hex, { B: reciprocalVectors(cells.hex) });
ck('firstBZ2D(B=复用) 与自算一致', a && b2 && a.vertices.length===b2.vertices.length && Math.abs(a.volume-b2.volume)<1e-9);

console.log(`\n${pass}/${pass+fail} passed`);
process.exit(fail?2:0);
