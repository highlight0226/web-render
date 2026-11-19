// reciprocal_view.js -- 第一布里渊区 + k-path 的三维示意绘制（view 层，per-pane）
//
// ⚠ 量纲：倒空间坐标是 2π/Å，实空间原子坐标是 Å —— **两者不能直接画在一个坐标系里**。
//   这里做的是「示意图」：把 BZ 的所有倒空间坐标统一乘一个标量 s，使 BZ 外接球半径
//   变成 0.55 ×（晶胞平均边长）× bzScale（Å），再整体平移到晶胞旁边（bzOffset）。
//   因此**形状、夹角、线段比例是准确的，绝对尺寸只是排版**，实际 k 值一律以导出的
//   分数坐标 / JSON 为准（geom/kpath.js）。这个换算在 UI 与文档里都必须写明。
//
// 与 cell_box.js 同样的 per-pane 约定：每个子窗口一份 `p.bz`，对象挂在 pane.group 下，
// 切窗口不动别人的 group，只刷新 GUI（hooks.refreshBZUI）。
//
// 只增删显示对象，不调用 frameCamera()（铁律：会重置用户视角）。BZ 默认摆在晶胞旁边，
// 若当前取景看不到，请点面板里的「⤢ 取景到倒空间」显式动作。

import * as THREE from 'three';
import { state } from '../app/state.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { cellVectors } from '../geom/cell.js';
import { SPHERE_GEO, CYL_GEO, UP_CYL } from './primitives.js';

/** 每个子窗口自己的 BZ 显示对象（v1.13.0；不能做模块级单例） */
export function bzState(pane) {
  const p = pane || session.active;
  if (!p) return { group: null, mats: [], geos: [], textures: [] };
  if (!p.bz) p.bz = { group: null, mats: [], geos: [], textures: [] };
  return p.bz;
}

/** 释放 BZ 对象（共享的 SPHERE_GEO / CYL_GEO 不碰） */
export function disposeBZ(pane) {
  const p = pane || session.active;
  if (!p) return;
  const st = bzState(p);
  if (st.group) {
    p.group.remove(st.group);          // 自建几何/材质/纹理统一由下面的 st.geos/mats/textures 释放
    st.group = null;
  }
  for (const g of st.geos) g.dispose();
  for (const m of st.mats) m.dispose();
  for (const t of st.textures) t.dispose();
  st.geos = []; st.mats = []; st.textures = [];
}

/** 文字标签 Sprite（canvas 纹理，零依赖；返回 {sprite, texture, material} 由调用方登记释放） */
function makeLabel(text, st, scale) {
  const cv = document.createElement('canvas');
  cv.width = 192; cv.height = 96;
  const g = cv.getContext('2d');
  g.clearRect(0, 0, cv.width, cv.height);
  g.font = 'bold 52px system-ui, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 8; g.strokeStyle = 'rgba(12,18,30,0.92)';
  g.strokeText(text, 96, 48);
  g.fillStyle = '#ffffff';
  g.fillText(text, 96, 48);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(scale * 1.9, scale * 0.95, 1);
  sp.renderOrder = 20;
  st.textures.push(tex); st.mats.push(mat);
  return sp;
}

/** 一根细圆柱（共享 CYL_GEO）；a/b 是已经换算好的场景坐标 */
function addRod(group, a, b, radius, mat, st) {
  const A = new THREE.Vector3(a[0], a[1], a[2]);
  const B = new THREE.Vector3(b[0], b[1], b[2]);
  const d = new THREE.Vector3().subVectors(B, A);
  const L = d.length();
  if (L < 1e-9) return;
  const m = new THREE.Mesh(CYL_GEO, mat);
  m.position.copy(A).addScaledVector(d, 0.5);
  m.scale.set(radius, L, radius);
  m.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(UP_CYL, d.clone().normalize()));
  group.add(m);
}

/** 半透明多边形面（一个 BufferGeometry 装所有面，按三角扇展开） */
function addFaces(group, bz, w, mat, st) {
  const pos = [], idx = [];
  for (const f of bz.faces) {
    const base = pos.length / 3;
    for (const i of f) { const v = w(bz.vertices[i]); pos.push(v[0], v[1], v[2]); }
    for (let j = 1; j + 1 < f.length; j++) idx.push(base, base + j, base + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 2;
  group.add(mesh);
  st.geos.push(g);
}

/**
 * 绘制（或清除）当前子窗口的 BZ / k-path。
 * @param {object|null} plan geom/kpath.js 的 planKPath() 结果（null = 无有效晶胞）
 * @param {{pane?:object}} [opts]
 * @returns {{faces:number, edges:number, points:number, segments:number}|null}
 */
export function buildBZ(plan, opts = {}) {
  const pane = opts.pane || session.active;
  disposeBZ(pane);
  const c = store.cubes[state.molCube];
  if (!pane || !state.showBZ || !plan || !plan.bz || !c || c.hasCell === false) return null;

  const C = cellVectors(c);
  const avg = C.reduce((s, v) => s + Math.hypot(v[0], v[1], v[2]), 0) / 3;
  if (!(avg > 1e-6)) return null;
  const o = c.origin || [0, 0, 0];
  const center = [
    o[0] + (C[0][0] + C[1][0] + C[2][0]) / 2 + state.bzOffset * avg,
    o[1] + (C[0][1] + C[1][1] + C[2][1]) / 2,
    o[2] + (C[0][2] + C[1][2] + C[2][2]) / 2,
  ];
  const targetR = 0.55 * avg * Math.max(0.05, state.bzScale);
  const s = targetR / Math.max(1e-12, plan.bz.radius);
  const w = k => [
    center[0] + s * k[0], center[1] + s * k[1], center[2] + s * k[2],
  ];

  const st = bzState(pane);
  const g = new THREE.Group();
  g.name = 'first-brillouin-zone';

  // ---- 半透明面 ----
  const faceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(state.bzColor), transparent: true,
    opacity: Math.max(0.02, Math.min(0.85, state.bzOpacity)),
    side: THREE.DoubleSide, depthWrite: false,
  });
  st.mats.push(faceMat);
  addFaces(g, plan.bz, w, faceMat, st);

  // ---- 棱（细圆柱，出图不会退化成 1px）----
  const wireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.bzColor) });
  st.mats.push(wireMat);
  const wireR = targetR * 0.008;
  for (const [i, j] of plan.bz.edges) addRod(g, w(plan.bz.vertices[i]), w(plan.bz.vertices[j]), wireR, wireMat, st);

  // ---- k-path 线段（段间断开；每段独立画）----
  const pathMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.bzPathColor) });
  st.mats.push(pathMat);
  const pathR = targetR * 0.016;
  if (state.bzShowPath) for (const seg of plan.segments) {
    addRod(g, w(seg.cart[0]), w(seg.cart[1]), pathR, pathMat, st);
  }

  // ---- Γ 点 + 高对称点 + 文字标签 ----
  const gammaMat = new THREE.MeshBasicMaterial({ color: 0xffd54a });
  const pointMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.bzPathColor) });
  st.mats.push(gammaMat, pointMat);
  const ball = (k, r, mat) => {
    const m = new THREE.Mesh(SPHERE_GEO, mat);
    const v = w(k); m.position.set(v[0], v[1], v[2]); m.scale.setScalar(r);
    g.add(m);
  };
  ball([0, 0, 0], targetR * 0.045, gammaMat);
  const seen = new Set();
  for (const p of plan.points) {
    if (p.key === 'G') continue;
    const key = p.cart.map(x => x.toFixed(5)).join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    ball(p.cart, targetR * 0.030, pointMat);
    if (state.bzLabels) {
      const lab = makeLabel(p.label, st, targetR * 0.16);
      const v = w(p.cart);
      lab.position.set(v[0] + targetR * 0.06, v[1] + targetR * 0.06, v[2] + targetR * 0.06);
      g.add(lab);
    }
  }
  if (state.bzLabels) {
    const lab = makeLabel('Γ', st, targetR * 0.18);
    lab.position.set(center[0] + targetR * 0.07, center[1] + targetR * 0.07, center[2] + targetR * 0.07);
    g.add(lab);
    // Z-up 提示：倒格子 b1×b2 方向用一个小球标出 Γ 在原点即可，不额外画倒格子轴
  }

  st.group = g;
  pane.group.add(g);
  return {
    faces: plan.bz.faces.length, edges: plan.bz.edges.length,
    points: plan.points.length, segments: state.bzShowPath ? plan.segments.length : 0,
    center, radius: targetR,
  };
}
