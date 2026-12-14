// reciprocal_view.js -- 第一布里渊区 + k-path 的绘制（v1.21.0 起画在倒空间小窗）
//
// ⚠ 量纲：倒空间是 2π/Å、实空间是 Å，不能画在同一坐标系。v1.21.0 起 BZ 不再按 Å
//   平移到晶胞旁边，而是**归一到半径 1、以原点为中心**，画在子窗口左上角的小窗里；
//   形状与夹角准确，真实 k 值一律看导出的分数坐标 / JSON（geom/kpath.js）。
//
// per-pane 约定（v1.23.2 严格按子窗口）：**内容与机位都归各自子窗口**——
//   · 内容：`p.bz.group`（本文件的 bzState()）；
//   · 机位：`p.bzView`（相机 + OrbitControls + 平面锁定 + 缩放，见 view/panes.js 的 bzViewFor）。
// 于是切窗不复位视角、二维平面锁定只作用于那一块、两个窗口转动/缩放互不联动；
// 没开或没有有效晶胞的窗口不建 group，也不会出现"空白占位小窗"。
// 原胞小盒（p.primitiveCell）同样按子窗口存。
// 高分点绘制前经 geom/fold_bz.js 折回第一 BZ（只改绘制，不改 plan/导出）。
// 只增删显示对象，绝不调用 frameCamera()（会重置用户视角）。

import * as THREE from 'three';
import { state } from '../app/state.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { cellVectors, cellVolume } from '../geom/cell.js';
import { SPHERE_GEO, CYL_GEO, UP_CYL } from './primitives.js';
import { S } from './scene.js';
import { makeFolder } from '../geom/fold_bz.js';

/** BZ 显示对象归**该子窗口**所有；小窗机位（相机/控制器）在 view/panes.js 的 bzViewFor() 里，按窗口独立 */
export function bzState(pane) {
  const p = pane || session.active;
  if (!p) return { group: null, mats: [], geos: [], textures: [] };
  if (!p.bz) p.bz = { group: null, mats: [], geos: [], textures: [] };
  return p.bz;
}

/** 每个子窗口自己的“原胞小盒”对象（与 BZ 分开，showBZ=false 也能显示） */
export function primitiveCellState(pane) {
  const p = pane || session.active;
  if (!p) return { group: null, mats: [], textures: [], geos: [] };
  if (!p.primitiveCell) p.primitiveCell = { group: null, mats: [], textures: [], geos: [] };
  return p.primitiveCell;
}

/** 只释放原胞小盒，不影响 BZ */
export function disposePrimitiveCell(pane) {
  const p = pane || session.active;
  if (!p) return;
  const st = primitiveCellState(p);
  if (st.group) { p.group.remove(st.group); st.group = null; }
  for (const m of st.mats) m.dispose();
  for (const t of st.textures) t.dispose();
  for (const g of st.geos) g.dispose();
  st.mats = []; st.textures = []; st.geos = [];
}

/** 释放 BZ 对象（共享的 SPHERE_GEO / CYL_GEO 不碰） */
export function disposeBZ(pane) {
  const p = pane || session.active;
  if (!p) return;
  const st = bzState(p);
  if (st.group) {
    st.group.parent && st.group.parent.remove(st.group);
    st.group = null;
  }
  for (const g of st.geos) g.dispose();
  for (const m of st.mats) m.dispose();
  for (const t of st.textures) t.dispose();
  st.geos = []; st.mats = []; st.textures = [];
  st.faceMat = st.wireMat = st.pathMat = st.pointMat = null;
  st.spin = 0;                     // 2D 平面内转角是 per-pane 的，随 group 一起清
}

/** 只更新 BZ 材质（颜色/透明度），不重建几何与 canvas 标签纹理 —— GUI 拖动颜色时的轻量路径 */
export function updateBZMaterial() {
  // 颜色/透明度是全局设置：所有子窗口的小窗一起改（各自几何不同、材质各自持有）
  for (const p of session.panes) {
    const st = bzState(p);
    if (!st.group) continue;
    if (st.faceMat) {
      st.faceMat.color.set(state.bzColor);
      st.faceMat.opacity = Math.max(0.02, Math.min(0.85, state.bzOpacity));
    }
    if (st.wireMat) st.wireMat.color.set(state.bzColor);
    if (st.pathMat) st.pathMat.color.set(state.bzPathColor);
    if (st.pointMat) st.pointMat.color.set(state.bzPathColor);
  }
}

/**
 * 倒空间小窗的坐标轴：从原点出发的 a*、b*、c* 三条彩色轴 + 端点标签。
 * 轴长随归一 BZ 半径；Z-up 约定（c* 朝上）。
 */
function addAxes(parent, st, R, planar = false) {
  const L = R * 1.12;
  // 二维 BZ 锁俯视：c* 垂直于屏幕只会投影成一个点，只画面内的 a*、b*
  const axes = [
    { d: [1, 0, 0], c: 0xe4572e, t: 'a*' },
    { d: [0, 1, 0], c: 0x2d9b57, t: 'b*' },
    ...(planar ? [] : [{ d: [0, 0, 1], c: 0x2f6fd0, t: 'c*' }]),
  ];
  for (const a of axes) {
    const mat = new THREE.MeshBasicMaterial({ color: a.c, depthTest: false });
    st.mats.push(mat);
    const rod = new THREE.Mesh(CYL_GEO, mat);
    rod.position.set(a.d[0] * L / 2, a.d[1] * L / 2, a.d[2] * L / 2);
    rod.scale.set(R * 0.012, L, R * 0.012);
    rod.quaternion.setFromUnitVectors(UP_CYL, new THREE.Vector3(...a.d));
    rod.renderOrder = 18;
    parent.add(rod);
    const lab = makeLabel(a.t, st, R * 0.11);
    lab.position.set(a.d[0] * L * 1.12, a.d[1] * L * 1.12, a.d[2] * L * 1.12);
    parent.add(lab);
  }
}

/** 文字标签 Sprite（canvas 纹理，零依赖；texture/material 已登记到 st，由 disposeBZ 统一释放） */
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
  const on = !!(pane && pane.disp && pane.disp.showBZ);
  if (!pane || !on || !plan || !plan.bz || !c || c.hasCell === false) return null;

  // v1.21.0：BZ 画在倒空间小窗里，以原点为中心、归一半径 1；
  // v1.23.2：内容与机位**都归各自子窗口**（p.bz / p.bzView），渲染时每个开了开关的窗口各画一份。
  const targetR = 1;                       // 与 panes.js 的小窗半高 1.35 配套
  const center = [0, 0, 0];
  const s = targetR / Math.max(1e-12, plan.bz.radius);
  const w = k => [s * k[0], s * k[1], s * k[2]];
  // 折叠器一次建好：预计算半空间与倒格矢平移表 + memo（上百个点/端点共用），
  // 不再每点重建 planes/闭包/枚举（旧版主要性能浪费）。
  const folder = makeFolder(plan);
  const fold = folder.fold;

  const st = bzState(pane);
  const g = new THREE.Group();
  g.name = 'first-brillouin-zone';
  g.userData.paneId = pane.id;
  g.visible = false;                 // 只在 renderAll 的"小窗这一遍"临时打开，不进主画面/出图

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
  st.faceMat = faceMat; st.wireMat = wireMat;   // 轻量材质更新用（不重建几何/纹理）
  const wireR = targetR * 0.008;
  for (const [i, j] of plan.bz.edges) addRod(g, w(plan.bz.vertices[i]), w(plan.bz.vertices[j]), wireR, wireMat, st);

  // ---- k-path 线段（段间断开；每段独立画）----
  const pathMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.bzPathColor) });
  st.mats.push(pathMat);
  st.pathMat = pathMat;
  const pathR = targetR * 0.016;
  if (state.bzShowPath) for (const seg of plan.segments) {
    // 端点各自折回 BZ（凸集 → 线段也都在 BZ 内），只影响绘制，不影响导出的分数坐标
    addRod(g, w(fold(seg.cart[0])), w(fold(seg.cart[1])), pathR, pathMat, st);
  }

  // ---- Γ 点 + 高对称点 + 文字标签 ----
  const gammaMat = new THREE.MeshBasicMaterial({ color: 0xffd54a });
  const pointMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.bzPathColor) });
  st.mats.push(gammaMat, pointMat);
  st.pointMat = pointMat;
  const ball = (k, r, mat) => {
    const m = new THREE.Mesh(SPHERE_GEO, mat);
    const v = w(k); m.position.set(v[0], v[1], v[2]); m.scale.setScalar(r);
    g.add(m);
  };
  ball([0, 0, 0], targetR * 0.045, gammaMat);
  const seen = new Set();
  for (const p of plan.points) {
    if (p.key === 'G' || p.key === 'Gamma') continue;
    const kk = fold(p.cart);                  // 绘制用：折回 BZ 的等价点
    const key = kk.map(x => x.toFixed(5)).join(',');
    if (seen.has(key)) continue;              // 折叠后重合的点只画一次（如 ±k 等价）
    seen.add(key);
    ball(kk, targetR * 0.030, pointMat);
    if (state.bzLabels) {
      const lab = makeLabel(p.label, st, targetR * 0.16);
      const v = w(kk);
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

  // 折叠失败的点是真异常（旧实现静默留在 BZ 外）：控制台明确报出，便于定位。
  if (folder.failed() > 0) console.warn(`[BZ] ${folder.failed()} 个高分点无法用倒格矢折回第一 BZ（仅在绘制层，导出不受影响）`);
  st.group = g;
  // 挂在 paneRoot 下（与子窗口的 group 同级）：pane.group 是实空间分子/晶胞盒，
  // 两者生命周期不同，混在一起会让"隐藏分子"顺手把 BZ 也关了。
  const root = (pane.group && pane.group.parent) || pane.group;
  root.add(g);
  // 内容一出现就把该窗口自己的机位建好：机位是懒建的，而 refreshBZUI 里
  // 「二维平面锁 / 缩放」都写在建机位之前（那时还没有 bzView 可写），
  // 这里补建能保证它们按 p.bzPlanar / p.disp.bzScale 立刻生效，也避免首帧拿不到机位不画。
  if (S.bzViewFor) S.bzViewFor(pane);
  // 二维平面内转角存在 pane.bz 上（group 重建不丢），面板拖拽只改这一个数
  if (plan.dim === '2d' && st.spin) g.rotation.z = st.spin;
  // 坐标轴：k 空间的 a*、b*、c*（倒格矢方向），随 BZ 一起显示；2D 俯视只画面内的 a*/b*
  addAxes(g, st, targetR, plan.dim === '2d');
  return {
    faces: plan.bz.faces.length, edges: plan.bz.edges.length,
    points: plan.points.length, segments: state.bzShowPath ? plan.segments.length : 0,
    center, radius: targetR,
  };
}


/** 取一组从原点出发、落在当前惯用胞内的原胞基矢（只用于小盒示意） */
function displayPrimitiveVectors(C, plan) {
  const vc = cellVolume(C);
  const vp = plan && plan.primitive && plan.primitive.C ? cellVolume(plan.primitive.C) : vc;
  // 真实 I/C/F 原胞从惯用胞原点出发必然越出盒子；这里按体积比做等效示意：
  // 同原点、同轴、边长 = 体积比^(1/3)，保证小盒完全落在原盒内。
  const ratio = vc > 1e-9 ? Math.max(0.02, Math.min(1, vp / vc)) : 1;
  const s = ratio > 0.99 ? 0.92 : Math.cbrt(ratio);   // P 胞轻微内缩，避免和原子盒完全重合
  return C.map(v => v.map(x => x * s));
}

/**
 * 在真实晶胞盒里画原胞盒：与原盒共用原点，小盒从原点向内展开。
 * I/C/F 常规胞取同原点的合法原胞基矢；P 胞与原子盒重合，轻微内缩以免完全盖住。
 */
export function buildPrimitiveCell(plan, opts = {}) {
  const pane = opts.pane || session.active;
  disposePrimitiveCell(pane);
  const c = store.cubes[state.molCube];
  // 二维模式也画：2D plan 的 primitive.C 就是层胞三维向量（含 c），按三维小盒画即可。
  if (!pane || !state.showPrimitiveCell || !plan || !c || c.hasCell === false) return null;
  const C = cellVectors(c);
  const P = displayPrimitiveVectors(C, plan);
  if (!C || !P) return null;
  const avgCur = C.reduce((s, v) => s + Math.hypot(v[0], v[1], v[2]), 0) / 3;
  const avgPrim = P.reduce((s, v) => s + Math.hypot(v[0], v[1], v[2]), 0) / 3;
  if (!(avgCur > 1e-6 && avgPrim > 1e-6)) return null;

  // displayPrimitiveVectors 已经按体积比缩放；这里只做归一，P 胞也已经内缩。
  const scale = avgCur / Math.max(1e-9, avgPrim);
  const origin = (c.origin || [0, 0, 0]).slice();
  const V = (i, j, k) => [0, 1, 2].map(d =>
    origin[d] + scale * (i * P[0][d] + j * P[1][d] + k * P[2][d]));

  const st = primitiveCellState(pane);
  const g = new THREE.Group();
  g.name = 'primitive-cell-mini';

  // 淡色面先画，让这个小盒在复杂分子里也一眼可见；不写深度，避免遮挡原子。
  const corner = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]].map(c => V(...c));
  const faceIdx = [[0,1,2,3],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]];
  const pos = [], idx = [];
  for (const f of faceIdx) {
    const base = pos.length / 3;
    for (const v of f) pos.push(corner[v][0], corner[v][1], corner[v][2]);
    for (let j = 1; j + 1 < f.length; j++) idx.push(base, base + j, base + j + 1);
  }
  const faceGeo = new THREE.BufferGeometry();
  faceGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  faceGeo.setIndex(idx);
  faceGeo.computeVertexNormals();
  const faceMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffb703'), transparent: true, opacity: 0.10,
    side: THREE.DoubleSide, depthWrite: false,
  });
  const faceMesh = new THREE.Mesh(faceGeo, faceMat);
  faceMesh.renderOrder = 3;
  g.add(faceMesh);
  st.geos.push(faceGeo); st.mats.push(faceMat);

  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff9f1c') });
  st.mats.push(mat);
  const radius = avgCur * 0.006;
  for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) addRod(g, V(0, j, k), V(1, j, k), radius, mat, st);
  for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) addRod(g, V(i, 0, k), V(i, 1, k), radius, mat, st);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) addRod(g, V(i, j, 0), V(i, j, 1), radius, mat, st);
  const label = makeLabel('原胞', st, avgCur * 0.12);
  label.position.set(...V(1, 1, 1));
  g.add(label);
  pane.group.add(g);
  st.group = g;
  return { scale, edges: 12 };
}
