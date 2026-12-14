// panes.js -- 子窗口（viewport）的生命周期与激活
//
// 一个「子窗口」= 一块画布区域 + 一套自己的相机/控制器 + 一个自己的 THREE.Group + 自己的数据桶。
// 这不是浏览器窗口（不用 window.open，不会被安全策略/弹窗拦截），全部在同一个页面里。
//
// 职责边界：
//   · 本文件只管**几何/交互外壳**：造相机与 group、切换活动、销毁、指针落到哪一块。
//   · 数据（cubes / isos）怎么填、场景对象怎么建，是 app/actions.js 的事；
//     因为增删场景对象永远发生在「活动子窗口的 group」里（S.root 是它的代理），
//     所以 actions 里凡是要动某个非活动子窗口，**必须先 setActive**。
//
// ⚠ 每个子窗口的 OrbitControls 都绑在同一个 canvas 上，只有活动那个 enabled=true。
//   指针落到别的子窗口时，本文件的 capture 阶段监听**先于** OrbitControls 自己的监听执行，
//   把 enabled 切过去 → 那一下拖动就直接作用于新的子窗口（不需要先点一下再拖）。

import * as THREE from 'three';
import { S, WORLD_UP, makeControlsFor, syncOrbitAxis, applyPlanarConstraint } from './scene.js';
import { session, rectsOf, rectAt, overlayRect, overlayHit, paneIndex } from '../app/session.js';
import { state, currentDisp, currentMolDisp } from '../app/state.js';
import { hooks } from '../app/hooks.js';
import { updateFrustumFor, refitAll } from './camera.js';
import { disposePrimitiveCell, disposeBZ } from './reciprocal_view.js';
import { disposeSymmetry } from './symmetry_view.js';

/** 子窗口自增 id（只用于日志/调试，不参与业务） */
let seq = 0;

/** 默认视角方向（与 camera.js 的 DEFAULT_DIR 同向）：偏 +X、略偏 −Y、略高 */
const DEFAULT_DIR = new THREE.Vector3(1, -0.55, 0.45).normalize();

/** 空的子窗口名 */
export const EMPTY_NAME = '未命名';

// ---------------------------------------------------------------- 倒空间小窗（按子窗口独立）
//
// 每块子窗口**各有自己的小窗机位**：相机（正交/透视各一）、OrbitControls、二维平面锁定、缩放。
// 内容（BZ 几何对象）也存在各自的 p.bz 里（见 reciprocal_view.js）。于是：
//   · 切窗不再复位/重定位任何视角（refreshBZUI 只碰活动窗口自己的机位）；
//   · 二维窗口的「平面锁定」只作用于它自己，切到三维窗口不会被解掉；
//   · 两个窗口里的小窗旋转/缩放互不联动（各转各的相机）。
//
// 机位对象与「子窗口」同构（camOrtho/camPersp/camera/controls/center/aspect），
// 所以 camera.js 的投影切换、panes.js 的焦点管理与普通子窗口复用同一套代码。

/** 取/建某个子窗口的倒空间机位（lazy：第一次真要画小窗时才建相机） */
export function bzViewFor(pane) {
  const p = pane;
  if (!p) return null;
  if (p.bzView) return p.bzView;
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
  const persp = new THREE.PerspectiveCamera(state.fov, 1, 0.01, 10000);
  ortho.up.copy(WORLD_UP); persp.up.copy(WORLD_UP);
  S.scene.add(ortho, persp);
  const v = {
    id: 'bz', name: '倒空间', overlay: true, pane: p,
    camOrtho: ortho, camPersp: persp,
    camera: state.proj === 'persp' ? persp : ortho,
    controls: null,
    center: new THREE.Vector3(), R: 1, H: 1, aspect: 1,
    radius: 1,
    // ⚠ 平面锁定以**子窗口自己的 p.bzPlanar** 为准（refreshBZUI 在机位还没建出来时就已经
    //   算好了该窗口是二维还是三维），机位第一次建出来时必须继承它 —— 否则先出现的窗口
    //   一直是 false，等下次切回它才被判成"变化"，那一下就复位视角（用户报的"切窗重定位"）。
    planar2D: !!p.bzPlanar,
    // 缩放按窗口自己的 bzScale 初始化（切投影重建 controls 时两个相机都保留这个 zoom）
    zoom: Math.max(0.2, Math.min(4, Number(p.disp && p.disp.bzScale) || 1)),
    spin: 0,
  };
  v.camera.position.copy(DEFAULT_DIR).multiplyScalar(3);
  v.camera.lookAt(v.center);
  v.camOrtho.zoom = v.zoom; v.camPersp.zoom = v.zoom;
  p.bzView = v;
  makeControlsFor(v);
  v.controls.enabled = false;
  if (v.planar2D) applyPlanarTopDown(v);   // 二维窗口一建出来就是近俯视（而不是默认 3/4）
  return v;
}

/** 把机位摆成"二维近俯视"默认位（不改 disp.bzScale，避免覆盖用户缩放） */
function applyPlanarTopDown(v) {
  v.camera.up.set(0, 1, 0);   // 视线 −Z 与 up +Y 垂直，lookAt 稳定（绝不能说 WORLD_UP，别改常量）
  v.camera.position.set(0, 0, 1).multiplyScalar(3);
  v.camOrtho.zoom = v.zoom; v.camPersp.zoom = v.zoom;
  v.camOrtho.updateProjectionMatrix(); v.camPersp.updateProjectionMatrix();
  if (v.controls) { v.controls.target.copy(v.center); v.controls.update(); }
  syncOrbitAxis(v);
}

/** 释放某个子窗口的倒空间机位（关窗/清空时） */
export function disposeBzView(pane) {
  const v = pane && pane.bzView;
  if (!v) return;
  if (v.controls) { v.controls.dispose(); v.controls = null; }
  S.scene.remove(v.camOrtho, v.camPersp);
  pane.bzView = null;
  if (overlayHostPane === pane) overlayHostPane = null;
}

/** 倒空间小窗的焦点（鼠标在其内时独占该窗口小窗的 controls），由 bindPanePointer 维护 */
let overlayFocused = false;
/** 指针最后命中的小窗宿主（每块子窗口各有自己的小窗；焦点/中心点都按它算） */
let overlayHostPane = null;
export function isOverlayFocused() { return overlayFocused; }
export function overlayHost() { return overlayHostPane; }
export function setOverlayFocused(v) {
  overlayFocused = !!v;
  if (overlayFocused && !overlayHostPane) overlayHostPane = session.active;
  if (!overlayFocused) overlayHostPane = null;
  for (const p of session.panes) {
    if (p.controls) p.controls.enabled = (p === session.active && !overlayFocused);
    if (p.bzView && p.bzView.controls) p.bzView.controls.enabled = (overlayFocused && p === overlayHostPane);
  }
}

/** 这一块会画倒空间小窗吗（开关开着 **且** 真有 BZ 内容）—— 渲染/命中/空白占位判断的唯一口径 */
function paneHasBz(p) {
  return !!(p && p.disp && p.disp.showBZ && p.bz && p.bz.group);
}

/** 当前会显示倒空间小窗的子窗口列表（调试与回归用；分屏时可能多于一个） */
export function bzHosts() {
  return currentRects().map(r => r.pane).filter(paneHasBz);
}

/**
 * 按每块小窗自己的矩形写死投影（半高固定 1.35：BZ 已归一到半径 1，量纲与实空间取景无关）。
 * 顺带为「真要画」的窗口建机位；不画的窗口不建，避免白占相机。
 * @param {{pane:object,x:number,y:number,w:number,h:number}[]} rects
 */
export function syncBzFrustums(rects) {
  for (const r of (rects || currentRects())) {
    if (!paneHasBz(r.pane)) continue;
    const v = bzViewFor(r.pane);
    const o = overlayRect(r);
    const a = o.w / Math.max(1, o.h);
    if (Math.abs((v.aspect || 0) - a) < 1e-6) continue;   // 宽高比没变就不重写矩阵（每帧省两次）
    v.aspect = a;
    const hh = 1.35;
    v.camOrtho.top = hh; v.camOrtho.bottom = -hh;
    v.camOrtho.left = -hh * a; v.camOrtho.right = hh * a;
    v.camOrtho.updateProjectionMatrix();
    v.camPersp.aspect = a; v.camPersp.fov = 45;
    v.camPersp.updateProjectionMatrix();
  }
}

/** 倒空间小窗复位到默认机位（3/4 俯视；二维 BZ 时改成近正俯视）——只复位**指定/活动**窗口 */
export function resetOverlayView(pane) {
  const p = pane || overlayHostPane || session.active;
  const v = p && p.bzView;
  if (!v) return;
  v.center.set(0, 0, 0);
  // 二维俯视：up 必须用 +Y（视线是 −Z，两者垂直 → lookAt 稳定）；
  // 绝不能用 +Z：up 与视线共线会让画面翻滚/抖动，这就是之前"拖拽不对"的根因。
  v.camera.up.copy(v.planar2D ? new THREE.Vector3(0, 1, 0) : WORLD_UP);
  v.camera.position.copy(v.planar2D
    ? new THREE.Vector3(0, 0, 1)
    : DEFAULT_DIR).multiplyScalar(3);
  v.zoom = 1;
  v.camOrtho.zoom = 1; v.camOrtho.updateProjectionMatrix();
  v.camPersp.zoom = 1; v.camPersp.updateProjectionMatrix();
  if (p.disp) p.disp.bzScale = 1;       // 与缩放控件绑定值同步，避免 refreshBZUI 又把 zoom 设回去
  // 平面内转角也是 per-pane 的：只清这一块窗口自己的 BZ 转角
  v.spin = 0;
  if (p.bz && p.bz.group) p.bz.group.rotation.set(0, 0, 0);
  if (v.controls) { v.controls.target.copy(v.center); v.controls.update(); }
  syncOrbitAxis(v);
}

/**
 * 倒空间小窗的「二维 BZ」模式：锁近俯视视角，只允许在平面内转动。
 * 由 refreshBZUI 在 plan.dim 变化时调用；**只作用于活动窗口自己的机位** ——
 * 别的窗口是二维还是三维与它无关，切窗也不会互相解开/重置。
 *
 * ⚠ 标记（p.bzPlanar）**无条件先写**：机位是懒建的，refreshBZUI 往往跑在
 *   「打开 showBZ → 还没画过一帧」的时刻，此时 bzView 还不存在；若在这里 return，
 *   这块窗口的平面锁就丢到下次切回来才补上，补的动作会被当成"维度变了"而复位视角。
 */
export function setOverlayPlanar(is2D) {
  const p = session.active;
  if (!p) return;
  const val = !!is2D;
  p.bzPlanar = val;
  const v = p.bzView;
  if (!v) return;                        // 还没建机位：等 bzViewFor 按 p.bzPlanar 初始化
  const changed = !!v.planar2D !== val;
  v.planar2D = val;
  if (v.controls) {
    if (val) applyPlanarConstraint(v.controls);
    else {
      v.controls.enableRotate = false;   // 三维旋转也交给轨迹球（arcball），见 app/bindings.js
      v.controls.enablePan = true;
      v.controls.enableZoom = true;
    }
  }
  if (changed) resetOverlayView(p);      // 只有这一块窗口的维度真的变了才复位
}

/** 倒空间小窗缩放（正交/透视都用 camera.zoom，连续可调）——作用于活动窗口自己的机位 */
export function setOverlayZoom(z) {
  const v = session.active && session.active.bzView;
  if (!v) return;
  const val = Math.max(0.2, Math.min(4, Number(z) || 1));
  v.zoom = val;
  v.camOrtho.zoom = val; v.camOrtho.updateProjectionMatrix();
  v.camPersp.zoom = val; v.camPersp.updateProjectionMatrix();
}

/** 按给定宿主矩形算倒空间小窗矩形（scene.renderAll 已算好 rects，避免重复 currentRects） */
export function overlayRectForActive(host) {
  return host ? overlayRect(host) : null;
}

/**
 * 新建子窗口并（默认）激活它。
 * @param {{name?:string, activate?:boolean}} [o]
 * @returns {object} pane
 */
export function createPane(o = {}) {
  const id = ++seq;
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
  const persp = new THREE.PerspectiveCamera(state.fov, 1, 0.01, 10000);
  ortho.up.copy(WORLD_UP); persp.up.copy(WORLD_UP);
  S.scene.add(ortho, persp);

  const group = new THREE.Group();
  group.name = `pane#${id}`;
  S.paneRoot.add(group);

  const pane = {
    id,
    name: o.name || EMPTY_NAME,
    // ---- 数据桶（app/store.js 的 cubes/isos/isoSeq 是「活动子窗口」这几个字段的代理）----
    cubes: [], isos: [], isoSeq: 0, molCube: 0,
    // 每个子窗口独立的「显示 / 外观」状态（v1.10.0）：继承当前窗口的设置，使新子窗口长得像当前这个
    disp: currentDisp(),
    // v1.15.0：分子级设置也继承当前分子（新窗第一个 cube 用它初始化自己的那份）
    molDispTemplate: currentMolDisp(),
    // ---- 场景对象（模块级单例改成按子窗口存，见 view/molecule.js molState / cell_box.js cellState）----
    mol: { molGroup: null, lineGroup: null, atomMats: [] },
    cell: { cellGroup: null, cellMats: [] },
    sym: { group: null, mats: [], geos: [], textures: [] },   // 点群对称元素（v1.21.3）
    bz: { group: null, mats: [], geos: [], textures: [] },   // v1.13.0 第一布里渊区 / k-path
    // v1.23.2：这块窗口的倒空间小窗是否锁「二维平面」——标记独立于机位存在，
    // 因为 refreshBZUI 会在机位还没建出来时先算好它（见 bzViewFor / setOverlayPlanar）
    bzPlanar: false,
    bzView: null,          // 倒空间小窗机位（相机/控制器，lazy 建，见 bzViewFor）
    // ---- 渲染外壳 ----
    group, camOrtho: ortho, camPersp: persp,
    camera: state.proj === 'persp' ? persp : ortho,
    controls: null,
    center: new THREE.Vector3(), R: 1, H: 1, aspect: 1,
  };
  // 初始机位（frameCamera 会重新算；先给个合理位置，免得空窗口看着像坏了）
  pane.camera.position.copy(DEFAULT_DIR).multiplyScalar(10);
  pane.camera.lookAt(pane.center);
  pane.camOrtho.near = 0.01; pane.camOrtho.far = 100000;
  pane.camPersp.near = 0.01; pane.camPersp.far = 100000;

  session.panes.push(pane);
  makeControlsFor(pane);
  updateFrustumFor(pane);
  if (o.activate !== false) setActive(pane);
  else hooks.refreshTabs();
  return pane;
}

/**
 * 切换活动子窗口（画布上高亮的那一块）。
 *
 * 顺序很关键：**先**拆掉旧子窗口的等值面文件夹（这时 store.isos 还指向旧的），
 * 再换 active，最后为新子窗口重建界面。否则旧窗口的 lil-gui 文件夹会挂在那儿，
 * 点一下就作用到新窗口的同名对象上。
 * ⚠ 这里必须用 destroyIsoGUI（只拆不建）：rebuildIsoGUI 会按**旧窗口**的 store.isos
 *   把刚拆掉的文件夹又建回来，等于没拆。
 */
export function setActive(pane) {
  if (!pane || pane === session.active) return null;
  hooks.destroyIsoGUI();                 // 拆掉旧窗口的（store.isos 此时仍是旧的）
  const prev = session.active;
  // 原胞小盒是 per-pane 的：切窗前清掉旧窗的，否则它残留在旧 group 里（buildPrimitiveCell 只清当前窗）
  if (prev) disposePrimitiveCell(prev);
  if (prev) hooks.stopPanePlay(prev);     // 旧窗口的播放停掉：帧号写入只认活动窗口
  if (prev && prev.controls) prev.controls.enabled = false;

  session.active = pane;                 // ⚠ 必须在 setOverlayFocused 之前：
  S._activeGroup = pane.group;           //   它按 `p === session.active` 逐个设 enabled，
  setOverlayFocused(false);              //   若此时 active 还是 prev，会把刚禁用的旧窗又启用
  if (pane.controls) pane.controls.enabled = true;

  updateFrustumFor(pane);
  hooks.refreshMolCubeDropdown();        // 分子来源下拉 / 周期性可用性 / 「分子」各控件显示值
  hooks.rebuildIsoGUI();                 // 建新窗口的
  hooks.refreshMolUI();
  // 以下是**按子窗口存**的面板 → 必须把新窗口的值回填进去，否则显示的是上一个窗口的
  if (hooks.refreshCellUI) hooks.refreshCellUI();      // 晶胞参数（各窗可以是不同晶胞）
  if (hooks.refreshBZUI) hooks.refreshBZUI();          // 布里渊区 / k-path（各窗可显示不同格型与路径）
  if (hooks.refreshFrameUI) hooks.refreshFrameUI();    // 多帧（各窗可以停在不同的帧）
  hooks.refreshTabs();
  if (hooks.refreshExportUI) hooks.refreshExportUI();   // 出图范围/格式控件随分屏模式刷新
  return pane;
}

/**
 * 摘掉一个子窗口的外壳（**调用前必须已经把它的场景对象与数据清干净**，见 actions.closePane）。
 * 若摘的是活动窗口，自动激活相邻的一个。
 */
export function dropPane(pane) {
  const i = paneIndex(pane);
  if (i < 0) return;
  if (pane.controls) { pane.controls.dispose(); pane.controls = null; }
  disposeSymmetry(pane);   // 对称元素的几何/材质/标签纹理，关窗兜底释放（否则 GPU 资源泄漏）
  disposePrimitiveCell(pane);  // 活动窗关闭时 setActive 自清理不会触发，这里兜底
  disposeBZ(pane);             // 该窗口自己的倒空间几何（v1.23.2 起 BZ 按子窗口存）
  disposeBzView(pane);         // 该窗口自己的倒空间机位（相机 + 控制器，v1.23.2 起按子窗口）
  S.scene.remove(pane.camOrtho, pane.camPersp);
  S.paneRoot.remove(pane.group);
  session.panes.splice(i, 1);

  if (session.active !== pane) { hooks.refreshTabs(); return; }
  session.active = null;
  S._activeGroup = null;
  const next = session.panes[Math.min(i, session.panes.length - 1)];
  if (next) setActive(next);
  else hooks.refreshTabs();
}

/** 改名（载入文件后把「未命名」换成文件名） */
export function renamePane(pane, name) {
  if (!pane || !name) return;
  pane.name = name;
  hooks.refreshTabs();
}

/** 该子窗口是否有数据（没有子窗口 / 空窗口时载入文件会直接复用它，而不是再开一个空窗） */
export function paneIsEmpty(pane) {
  return !pane || pane.cubes.length === 0;
}

/**
 * 设置分屏模式（single / lr 横屏 / tb 竖屏 / grid）。
 * ⚠ 必须走 refitAll（先按新矩形算每块宽高比，再写进投影矩阵）：
 *   只调 updateFrustumAll 会用**上一模式**的宽高比去铺**新矩形**，画面立刻被拉伸。
 */
export function setSplit(mode) {
  const m = ['single', 'lr', 'tb', 'grid'].includes(mode) ? mode : 'single';
  if (state.split === m) return;
  state.split = m;
  refitAll();
  hooks.refreshTabs();
  if (hooks.refreshExportUI) hooks.refreshExportUI();   // 出图范围选项只在分屏模式下可用
}

/** 当前分屏的矩形划分（CSS px，原点左下）—— 供命中测试与外部查询用 */
/**
 * 指针是否落在**某个**倒空间小窗的矩形内（分屏时可能有多个小窗）。
 * 命中时顺手记下宿主子窗口，供轨迹球/平面拖拽使用。
 * @param {number} clientX
 * @param {number} clientY
 */
export function isPointInOverlay(clientX, clientY) {
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas) return false;
  const cr = canvas.getBoundingClientRect();
  for (const r of currentRects()) {
    if (!paneHasBz(r.pane)) continue;                 // 没开 / 没内容的窗口不参与命中（不占位）
    if (overlayHit(r, cr, clientX, clientY)) { overlayHostPane = r.pane; return true; }
  }
  return false;
}

export function currentRects() {
  const el = S.renderer && S.renderer.domElement;
  const W = (el && el.clientWidth) || window.innerWidth;
  const H = (el && el.clientHeight) || window.innerHeight;
  return rectsOf(W, H, state.split);
}

/**
 * 绑定「指针落在哪一块就切到哪一块」。
 * ⚠ 必须是 canvas 的 **capture** 阶段：OrbitControls 的 pointerdown 在冒泡阶段，
 *   capture 先跑，我们把 enabled 切好，那一下拖动就直接转动新子窗口了。
 *   （bindings.js 里 gizmo 的 window-capture 监听可能更早并 stopPropagation —— 那是刻意的：
 *    拖坐标轴不该切换子窗口。）
 */
export function bindPanePointer() {
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas || bindPanePointer.done) return;
  bindPanePointer.done = true;

  const pick = e => {
    const rects = currentRects();
    return rectAt(rects, canvas.getBoundingClientRect(), e.clientX, e.clientY);
  };
  // 倒空间小窗盖在它所属子窗口的左上角：命中时只切 controls 焦点，不改活动子窗口。
  // 分屏时每块可能各有一个小窗，命中测试按"先找到哪块"决定焦点宿主。
  const inOverlay = e => isPointInOverlay(e.clientX, e.clientY);

  // 二维 BZ：OrbitControls 已关掉旋转（它没有 roll 自由度），平面内转动靠拖 BZ group 的 Z 角。
  // ⚠ 不能在 capture 阶段 stopPropagation：中键平移要靠 OrbitControls 自己处理（enablePan=true）。
  //   左键的旋转由下面的 window pointermove 处理 —— 与 OrbitControls 不冲突（它 enableRotate=false）。
  let planarDrag = null;
  const hostOf = () => overlayHostPane || session.active;
  const overlayCenterClient = () => {
    const owner = hostOf();
    const host = currentRects().find(r => r.pane === owner);
    if (!host) return null;
    const o = overlayRect(host), cr = canvas.getBoundingClientRect();
    return { x: cr.left + o.x + o.w / 2, y: cr.top + (cr.height - o.y - o.h / 2) };
  };
  const pointerAngle = (e, ctr) => Math.atan2(-(e.clientY - ctr.y), e.clientX - ctr.x);

  canvas.addEventListener('pointerdown', e => {
    setOverlayFocused(inOverlay(e));
    if (overlayFocused) {
      const hp = hostOf(), hbz = hp && hp.bz;
      const hv = hp && hp.bzView;
      // 只接管**左键**：中键/右键留给 OrbitControls 平移（右键菜单仍由 bindings 管理）
      if (e.button === 0 && hv && hv.planar2D && hbz && hbz.group) {
        const ctr = overlayCenterClient();
        if (ctr) planarDrag = { id: e.pointerId, pane: hp, a0: pointerAngle(e, ctr), z0: hbz.spin || 0 };
      }
      return;                          // 在倒空间窗里拖动 → 只动 BZ，不动主视角
    }
    const r = pick(e);
    if (r && r.pane !== session.active) setActive(r.pane);
  }, true);

  window.addEventListener('pointermove', e => {
    if (!planarDrag || e.pointerId !== planarDrag.id) return;   // 多指/切窗时只认发起拖拽的那根指针
    // 拖拽期间宿主被关窗/关开关（group 没了）→ 直接作废这次手势
    const hbz = planarDrag.pane && planarDrag.pane.bz;
    if (!hbz || !hbz.group) { planarDrag = null; return; }
    const ctr = overlayCenterClient();
    if (!ctr) { planarDrag = null; return; }
    // 绕小窗中心的转盘手势：鼠标转多少度，BZ 就转多少度（与当前角度无关，手感前后一致）
    let da = pointerAngle(e, ctr) - planarDrag.a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    hbz.spin = planarDrag.z0 + da;      // 2D 转角按子窗口存，各小窗互不影响
    hbz.group.rotation.z = hbz.spin;
  });
  window.addEventListener('pointerup', e => { if (planarDrag && e.pointerId === planarDrag.id) planarDrag = null; });
  window.addEventListener('pointercancel', e => { if (planarDrag && e.pointerId === planarDrag.id) planarDrag = null; });

  // 滚轮缩放同理：先切活动，再让（此时才 enabled 的）控制器处理 pinch/zoom
  canvas.addEventListener('wheel', e => {
    if (inOverlay(e)) { setOverlayFocused(true); return; }
    setOverlayFocused(false);
    const r = pick(e);
    if (r && r.pane !== session.active) setActive(r.pane);
  }, { capture: true, passive: true });
}

// ---------------------------------------------------------------- 联动（「联动」开关开启时）
//
// 需求：分屏时开启「联动」，转动/平移/缩放（或拖坐标轴导航器）会**所有子窗口**一起动。
// 开关在标签栏的勾选框按钮（view/ui/tabs.js）或右键菜单里，不再绑定快捷键（防按键冲突）。
//
// 做法不是「把鼠标事件分发给每个控制器」（那会让每块各自按自己的包围球解释位移，很快跑偏），
// 而是**把活动子窗口的视角搬过去**——每帧一次，语义统一、没有累积误差：
//   · 朝向：完全复制（四元数/位置方向一致）
//   · 距离与平移：按各自的取景半径 R 成比例缩放 → 大分子窗口不会被小分子窗口「带偏」
//   · 正交缩放：复制 camera.zoom（它本来就是相对视锥的，天生可比）
// gizmo 拖动走的是 camera.orbitBy，改的也是活动子窗口的相机 → 同一套搬运自动覆盖。

const _tgt = new THREE.Vector3();
const _off = new THREE.Vector3();

/**
 * 把 src 子窗口的视角（方向 / 平移 / 缩放）成比例搬到其它所有子窗口。
 * @param {object} src 源子窗口（通常是活动子窗口）
 */
export function mirrorPanesFrom(src) {
  if (!src || !src.camera || !session.panes.length) return;
  const sCtl = src.controls;
  const sTarget = sCtl ? sCtl.target : src.center;
  const sR = (src.R > 0) ? src.R : 1;
  const srcOrtho = !!src.camera.isOrthographicCamera;

  for (const p of session.panes) {
    if (p === src || !p.controls || !p.camera) continue;
    const k = ((p.R > 0) ? p.R : 1) / sR;          // 取景半径之比 = 平移/距离的缩放系数
    // 1) 旋转中心：对方自己的中心 + 源窗口的平移量 × 比例（各自绕自己的中心平移）
    _tgt.copy(sTarget).sub(src.center).multiplyScalar(k).add(p.center);
    p.controls.target.copy(_tgt);
    // 2) 相机位置：与目标点之间的偏移量按同一比例缩放 → 朝向一致、相对距离一致
    _off.copy(src.camera.position).sub(sTarget).multiplyScalar(k).add(_tgt);
    p.camera.position.copy(_off);
    // 3) 上方向（俯视/仰视时会是 ±Y，不是 WORLD_UP）→ 必须一起复制并复位极轴
    p.camera.up.copy(src.camera.up);
    // 4) 正交的「缩放」在 camera.zoom 上（滚轮/双指改变的是它，不是位置）
    if (srcOrtho && p.camera.isOrthographicCamera) p.camera.zoom = src.camera.zoom;
    syncOrbitAxis(p);
    p.controls.update();                            // 内部会 lookAt(target)，把新姿态落到矩阵上
  }
}

// 渲染循环每帧调用（见 scene.js startAnimation）—— scene.js 不能 import 本模块（会成环），
// 所以和 S.refitAll 一样走注入。
S.mirrorPanes = mirrorPanesFrom;
S.overlayRectFor = overlayRectForActive;
S.resetOverlayView = resetOverlayView;
S.setOverlayFocused = setOverlayFocused;
S.syncBzFrustums = syncBzFrustums;    // 每帧为各窗口的小窗写投影（camera.js 不能 import 本模块）
S.bzViewFor = bzViewFor;
