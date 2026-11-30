// camera.js -- 取景与投影（正交 / 透视双相机）
//
// 取景参数（center / R / H）存在 scene.S 上，因为出图（app/export_png.js）也要用 H
// 来把正交视锥临时改成正方形。
//
// ⚠ **世界「上」方向是 +Z**（`WORLD_UP`），不是 three.js 默认的 +Y。
//   这是晶体学 / 材料学惯例（c 轴朝上），也是 VESTA / OVITO / Materials Studio / Blender 的做法：
//     · Z 向上时，默认视角把相机放在 +X 侧 → **X 轴指向屏幕外**，Y 向右，Z 向上
//     · 左下角坐标轴导航器会忠实反映这套约定（它只是把相机朝向搬到小视口里）
//   若改回 Y-up，所有与「上下」有关的计算（取景、预设、拖拽极轴、gizmo 观感）都要一起改。

import * as THREE from 'three';
import { state } from '../app/state.js';
import { status } from '../app/status.js';
import { hooks } from '../app/hooks.js';
import { S, makeControlsFor, WORLD_UP, syncOrbitAxis } from './scene.js';
import { session, rectsOf, overlayRect } from '../app/session.js';

/** 默认视角方向（相机相对旋转中心）：偏 +X、略偏 −Y、略高 → X 朝屏幕外，Y 向右，Z 向上 */
const DEFAULT_DIR = new THREE.Vector3(1, -0.55, 0.45).normalize();

/**
 * 立刻把相机位置「钉死」到当前设置：
 * OrbitControls 开了阻尼后，上一次拖动残留的增量会在随后的 update() 里继续生效，
 * 让「视角预设 / 点轴球对齐」偏出 1° 左右。这里把残留增量清零再同步目标点。
 */
function snapControls() {
  const c = S.controls;
  if (!c) return;
  if (c._sphericalDelta) c._sphericalDelta.set(0, 0, 0);
  if (c._panOffset) c._panOffset.set(0, 0, 0);
  c.target.copy(S.center);
  c.update();
}

/**
 * 给相机设好 up。视线与 WORLD_UP 平行时（俯视/仰视）必须换一个 up，
 * 否则 lookAt 退化、朝向不确定（画面会随机翻滚）。
 * 换完 up 还要同步 OrbitControls 的旋转极轴（它只在构造时读一次 up）。
 */
function applyUp(cam, dir) {
  cam.up.copy(WORLD_UP);
  if (Math.abs(dir.z) > 0.999) cam.up.set(0, dir.z > 0 ? 1 : -1, 0);
  syncOrbitAxis();
}

/** 视口宽高比：**活动子窗口那一块**的（分屏时不是整块画布） */
export function aspect() {
  const p = session.active;
  if (p && p.aspect > 0) return p.aspect;
  const r = S.renderer;
  if (r) { const v = aspect._v || (aspect._v = new THREE.Vector2()); r.getSize(v); return v.x / Math.max(1, v.y); }
  return window.innerWidth / window.innerHeight;
}

/**
 * 按当前分屏模式，把每块子窗口的**视口宽高比**算出来写进 p.aspect（不碰投影矩阵）。
 *
 * ⚠ 这是「分屏后画面被拉伸」的根因所在，务必理解：
 *   正交相机的可见区域由 left/right/top/bottom 四个数决定，**与视口矩形无关**；
 *   渲染时 three.js 只是把这块投影矩阵铺到 viewport 里。所以「宽高比变了」必须
 *   **同时**改投影矩阵，否则旧宽高比会被硬拉成新矩形的形状（左右压扁/上下抻长）。
 *   → 算宽高比（本函数）与写投影矩阵（updateFrustumAll）必须成对调用，见 refitAll()。
 *
 * @returns {Array<{pane:object,x:number,y:number,w:number,h:number}>} 当前矩形划分
 */
export function syncAspects() {
  // ⚠ 必须用 renderer 的**逻辑尺寸**（`getSize`），不能用 canvas.clientWidth/clientHeight：
  //   出图时 exportSheet 用 setSize(res,res,false) 把绘制缓冲改成正方形，但 canvas 的 CSS 尺寸没变，
  //   clientWidth/Height 仍是旧的宽屏尺寸 → 算出的矩形与视锥仍按宽屏，而缓冲已是正方形，
  //   内容被压到左下角、上方（及右侧）留白。getSize 出图后返回 res×res，平时又等于 clientWidth。
  const _sz = syncAspects._sz || (syncAspects._sz = new THREE.Vector2());
  const r = S.renderer;
  let W, H;
  if (r) { r.getSize(_sz); W = _sz.x; H = _sz.y; }
  else { W = window.innerWidth; H = window.innerHeight; }
  const aAll = (W > 0 && H > 0) ? W / H : 1;
  // 没进 rects 的（单窗模式下藏起来的）按整块画布估 —— 免得切回来时视锥是陈旧的
  for (const p of session.panes) p.aspect = aAll;
  const rects = rectsOf(W, H, state.split);
  for (const r of rects) r.pane.aspect = r.w / Math.max(1, r.h);
  return rects;
}

/**
 * 某块子窗口取景用的**正交半高**。
 * p.H 是「按整块画布取景」时的半高（= R × margin）。分屏后若这一块比正方形还窄
 * （宽高比 a < 1），横向半宽只有 H·a，装不下半径为 R 的内容 → 把半高压到 ≥ R/a。
 * 这是**等比放大视锥**（内容整体缩小），不是拉伸，所以画面上不会有任何形变。
 */
function halfHeightFor(p, a) {
  const H = (p.H > 0) ? p.H : 1;
  if (a >= 1) return H;
  const R = (p.R > 0) ? p.R : H;
  return Math.max(H, R / Math.max(a, 1e-3));
}

/**
 * 某块子窗口取景用的**透视垂直 fov**。窄视口（a < 1）时水平视野会跟着变窄导致内容被裁，
 * 这里按 a 把垂直 fov 放大（保持水平视野不变）—— 同样是等比缩放，不会变形。
 */
function perspVfovFor(a) {
  const fov = state.fov;
  if (a >= 1) return fov;
  const t = Math.tan(THREE.MathUtils.degToRad(fov) * 0.5) / Math.max(a, 1e-3);
  return THREE.MathUtils.radToDeg(2 * Math.atan(t));
}

/**
 * 把某个子窗口的取景半径 H 与宽高比同步到它的投影矩阵。
 * 分屏之后每块尺寸不同，所以必须**逐块**更新（见 updateFrustumAll）。
 * @param {object} p 子窗口
 */
export function updateFrustumFor(p) {
  if (!p || !p.camOrtho || !p.camPersp) return;
  const a = (p.aspect > 0) ? p.aspect : aspect();
  if (state.proj === 'ortho') {
    const { camOrtho } = p;
    const hh = halfHeightFor(p, a);
    camOrtho.top = hh; camOrtho.bottom = -hh;
    camOrtho.left = -hh * a; camOrtho.right = hh * a;
    camOrtho.updateProjectionMatrix();
  } else {
    const { camPersp } = p;
    camPersp.fov = perspVfovFor(a); camPersp.aspect = a;
    camPersp.updateProjectionMatrix();
  }
}

/** 所有子窗口都同步一遍（窗口 resize / 分屏模式变化时用） */
export function updateFrustumAll() {
  for (const p of session.panes) updateFrustumFor(p);
}

/**
 * 「宽高比 + 投影矩阵」成对刷新：先按当前分屏算每块的宽高比，再逐块写进相机。
 * 分屏切换、窗口尺寸变化、以及**每一帧渲染前**都要调它（见 scene.js renderAll）。
 * @returns 当前矩形划分（renderAll 直接拿去用，省一次重复计算）
 */
export function refitAll() {
  const rects = syncAspects();
  updateFrustumAll();
  // 倒空间浮动窗：用自己小窗的宽高比；半高固定（BZ 已归一到半径≈1），与实空间取景无关
  const ov = session.overlay;
  if (ov && ov.camOrtho && ov.camPersp) {
    const rect = rects.find(r => r.pane === session.active);
    if (rect) {
      const r2 = overlayRect(rect);
      if (r2) ov.aspect = r2.w / Math.max(1, r2.h);
    }
    const a = ov.aspect > 0 ? ov.aspect : 1;
    const hh = 1.35;                       // 容纳归一半径 1 的 BZ + 高对称点标签
    ov.camOrtho.top = hh; ov.camOrtho.bottom = -hh;
    ov.camOrtho.left = -hh * a; ov.camOrtho.right = hh * a;
    ov.camOrtho.updateProjectionMatrix();
    ov.camPersp.aspect = a; ov.camPersp.fov = 45; ov.camPersp.updateProjectionMatrix();
  }
  return rects;
}

/** 把当前取景半径 H 与宽高比同步到**活动子窗口**的投影矩阵 */
export function updateFrustum() {
  syncAspects();                       // 宽高比必须是当前的，否则取完景画面还是拉伸的
  updateFrustumFor(session.active);
}

/** 透视下让半径为 R 的物体按 margin 填满画面所需的相机距离 */
export function perspDist() {
  return (S.R * state.margin) / Math.tan(THREE.MathUtils.degToRad(state.fov) / 2);
}

/** 按场景里「可见对象」的包围球重新取景（改结构后调用；只增删显示对象的开关不要调它，否则视角会跳） */
export function frameCamera() {
  const box = new THREE.Box3();
  const objs = [];
  S.root.traverseVisible(o => { if (o.isMesh || o.isLine) objs.push(o); });
  for (const o of objs) { const b = new THREE.Box3().setFromObject(o); if (!b.isEmpty()) box.union(b); }
  if (box.isEmpty()) return;
  const sph = box.getBoundingSphere(new THREE.Sphere());
  S.center.copy(sph.center);
  S.R = Math.max(sph.radius, 1e-3);
  S.H = S.R * state.margin;
  const dir = DEFAULT_DIR.clone();
  applyUp(S.camera, dir);
  if (state.proj === 'ortho') {
    S.camOrtho.near = Math.max(0.01, S.R * 0.01);
    S.camOrtho.far = Math.max(1000, S.R * 100);
    S.camera.position.copy(S.center).addScaledVector(dir, S.R * 6);
  } else {
    const d = perspDist();
    S.camPersp.near = Math.max(S.R * 0.01, d - 4 * S.R);
    S.camPersp.far = Math.max(1000, d + 20 * S.R);
    S.camera.position.copy(S.center).addScaledVector(dir, d);
  }
  updateFrustum();
  S.controls.target.copy(S.center);
  S.controls.update();
}

/**
 * 视角预设：iso 等轴 / front 前视 / side 侧视 / top 俯视（不动距离与取景半径，只换方向）。
 * Z-up 约定下各自看到的画面：
 *   iso   → X 朝屏幕外、Y 向右、Z 向上（默认视角）
 *   front → 相机在 +X 侧，沿 −X 看：X 指向屏幕外，Y 向右，Z 向上
 *   side  → 相机在 −Y 侧，沿 +Y 看：X 向右，Z 向上
 *   top   → 相机在 +Z 侧，俯视：X 向右，Y 向上
 */
export function setViewPreset(name) {
  const d = {
    iso: [1, -0.55, 0.45],
    front: [1, 0, 0],
    side: [0, -1, 0],
    top: [0, 0, 1],
  }[name] || [1, -0.55, 0.45];
  const v = new THREE.Vector3(...d).normalize();
  applyUp(S.camera, v);
  const dist = (state.proj === 'persp') ? perspDist() : S.R * 6;
  S.camera.position.copy(S.center).addScaledVector(v, dist);
  snapControls();
}

/**
 * 切换正交 / 透视。每个子窗口的 OrbitControls 绑的是具体相机对象，必须逐个重建。
 * 只对**活动子窗口**重新取景（其余窗口保持各自已有的视角与缩放，不去重置它们）。
 */
export function setProjection(mode) {
  state.proj = mode;
  for (const p of session.panes) {
    p.camera = (mode === 'persp') ? p.camPersp : p.camOrtho;
    makeControlsFor(p);
    updateFrustumFor(p);
  }
  // 倒空间小窗也跟着切投影（它的 controls 焦点状态保持不变）
  const ov = session.overlay;
  if (ov) {
    // 快照旧机位（不能用引用：persp→ortho 时 oldCam===camPersp，交叉拷贝会改成拷自己）
    const oldCam = ov.camera;
    const oldPos = oldCam.position.clone();
    const oldUp = oldCam.up.clone();
    const oldTarget = ov.controls ? ov.controls.target.clone() : ov.center.clone();
    ov.camera = (mode === 'persp') ? ov.camPersp : ov.camOrtho;
    ov.camera.position.copy(oldPos);
    makeControlsFor(ov);   // 重建 controls（会重置 up/target 并按 lookAt 重算四元数）
    // 三维：恢复平移目标与翻滚过的 up，再显式 update 让 lookAt 按最终姿态重算（oldQuat 会被 lookAt 覆盖，无需拷贝）
    if (!ov.planar2D) {
      if (ov.controls) ov.controls.target.copy(oldTarget);
      ov.camera.up.copy(oldUp);
      syncOrbitAxis(ov);
      if (ov.controls) ov.controls.update();
    }
    // makeControlsFor 会把 camera.up 重置成 WORLD_UP(+Z)；二维俯视需要 +Y，否则视线与 up 共线、
    // lookAt 退化、拖拽乱翻。重建后按模式复位机位，并由焦点管理器统一同步 enabled。
    // 通过 S 注入调用（camera ⇄ panes 不能互相 import，和 S.refitAll 同样的解耦方式）
    if (ov.planar2D && S.resetOverlayView) S.resetOverlayView();
    else syncOrbitAxis(ov);
    if (S.setOverlayFocused) S.setOverlayFocused(false);   // 重建后清焦点，不绕过 overlayFocused 状态
  }
  frameCamera();
  status(`投影：${mode === 'persp' ? '透视 (fov ' + state.fov + '°)' : '正交'}`);
  hooks.refreshEnvUI();
}

// ---------------------------------------------------------------- 坐标轴导航器（gizmo）驱动
//
// 拖动 gizmo 时我们不能走 OrbitControls 的鼠标逻辑（那套只认画布上的拖动），
// 所以直接改相机位置：把「相机相对旋转中心」的向量拆成球坐标，改方位角/极角再还原。
// 极角必须夹住：phi 到 0 或 π 时 camera.up 与视线平行，lookAt 会退化（画面翻滚）。

/** 每像素转多少弧度（gizmo 手感：拖动 ~300 px 转半圈） */
const ORBIT_SPEED = Math.PI / 300;
const _sph = new THREE.Spherical();
const _off = new THREE.Vector3();

// THREE.Spherical 的极轴写死是 +Y，而我们的世界「上」是 +Z。
// OrbitControls 内部就是这么处理的：先用一个四元数把 object.up 转到 +Y，算完再转回来。
// 这里照做 —— 这样「极轴」自动等于世界上下方向，拖拽手感与主视口左键旋转完全一致。
const _UP_Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion().setFromUnitVectors(WORLD_UP, _UP_Y);
const _qInv = _q.clone().invert();

/**
 * 按屏幕像素位移绕当前旋转中心转动视角（turntable，符号与主视口左键旋转一致）。
 * @param {number} dxPx 水平位移（右为正）
 * @param {number} dyPx 垂直位移（下为正，与 clientX/Y 同向）
 */
export function orbitBy(dxPx, dyPx) {
  const cam = S.camera;
  if (!cam) return;
  const target = S.controls ? S.controls.target : S.center;
  _off.copy(cam.position).sub(target);
  if (_off.lengthSq() < 1e-12) return;
  _off.applyQuaternion(_q);           // 进入「+Y 为极轴」的参考系
  _sph.setFromVector3(_off);
  _sph.theta -= dxPx * ORBIT_SPEED;   // 右拖 → 方位角减小（和左键旋转同手感）
  _sph.phi -= dyPx * ORBIT_SPEED;     // 下拖 → 极角减小（从上方俯视）
  _sph.phi = THREE.MathUtils.clamp(_sph.phi, 0.04, Math.PI - 0.04);
  _off.setFromSpherical(_sph).applyQuaternion(_qInv);   // 转回世界系
  cam.position.copy(target).add(_off);
  cam.up.copy(WORLD_UP);
  syncOrbitAxis();                    // 从「俯视」等临时 up 拖回来时，极轴要跟着复位
  cam.lookAt(target);
  if (S.controls) S.controls.update();
}

/**
 * 把视角对齐到某个坐标轴（点 gizmo 上的轴球 / 轴环时调用）。
 * 只换方向，不动旋转中心与距离。
 * @param {'x'|'y'|'z'} axis
 * @param {1|-1} sign 1 = 从正轴看回来，-1 = 从负轴看
 */
export function setViewAxis(axis, sign) {
  const d = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[axis];
  if (!d) return;
  const v = new THREE.Vector3(...d).multiplyScalar(sign === -1 ? -1 : 1).normalize();
  const dist = (state.proj === 'persp') ? perspDist() : S.R * 6;
  applyUp(S.camera, v);               // 沿 ±Z 看时视线与 up 平行 → 内部会换成 ±Y
  S.camera.position.copy(S.center).addScaledVector(v, dist);
  snapControls();
  const NAME = { x: 'X', y: 'Y', z: 'Z' };
  status(`视角：沿 ${sign === -1 ? '−' : '+'}${NAME[axis]} 轴`);
}

// 把 refitAll 挂到 S 上：渲染循环（scene.js renderAll）每帧都要「算宽高比 + 写投影矩阵」，
// 但 scene.js 不能 import 本模块（camera.js → scene.js 已是单向依赖，反过来就成环）。
// 和 S.bgFitFor 是同一套注入手法。
S.refitAll = refitAll;
