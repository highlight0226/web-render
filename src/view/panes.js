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
import { disposePrimitiveCell } from './reciprocal_view.js';
import { disposeSymmetry } from './symmetry_view.js';

/** 子窗口自增 id（只用于日志/调试，不参与业务） */
let seq = 0;

/** 默认视角方向（与 camera.js 的 DEFAULT_DIR 同向）：偏 +X、略偏 −Y、略高 */
const DEFAULT_DIR = new THREE.Vector3(1, -0.55, 0.45).normalize();

/** 空的子窗口名 */
export const EMPTY_NAME = '未命名';

// ---------------------------------------------------------------- 倒空间浮动子窗口
//
// 它不是 session.panes 的一员：不参与标签栏/分屏排布/联动，也不会被 setActive 切换。
// 生命周期跟随整个会话（建一次），显示内容跟随**活动子窗口**的 k-path 规划。
// 交互上它像一个普通子窗口：指针落进它的矩形 → 只有它的 controls 生效。

/** 建倒空间浮动子窗口（幂等；相机/控制器/Group 结构与普通 pane 同构） */
export function ensureOverlayPane() {
  if (session.overlay) return session.overlay;
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
  const persp = new THREE.PerspectiveCamera(state.fov, 1, 0.01, 10000);
  ortho.up.copy(WORLD_UP); persp.up.copy(WORLD_UP);
  S.scene.add(ortho, persp);
  const group = new THREE.Group();
  group.name = 'bz-overlay';
  group.visible = false;            // 默认不画；只有 renderAll 叠加小窗时才临时打开（不进主画面/出图）
  S.paneRoot.add(group);

  const ov = {
    id: 'bz', name: '倒空间', overlay: true,
    cubes: [], isos: [], isoSeq: 0, molCube: 0, disp: {}, molDispTemplate: {},
    mol: { molGroup: null, lineGroup: null, atomMats: [] },
    cell: { cellGroup: null, cellMats: [] },
    sym: { group: null, mats: [], geos: [], textures: [] },   // 点群对称元素（v1.21.3）
    bz: { group: null, mats: [], geos: [], textures: [] },
    primitiveCell: null,
    group, camOrtho: ortho, camPersp: persp,
    camera: state.proj === 'persp' ? persp : ortho,
    controls: null,
    center: new THREE.Vector3(), R: 1, H: 1, aspect: 1,
    // 倒空间是独立坐标系：BZ 以原点为中心、半径归一到 1，不复用实空间的 Å 尺度
    radius: 1,
  };
  ov.camera.position.copy(DEFAULT_DIR).multiplyScalar(3);
  ov.camera.lookAt(ov.center);
  session.overlay = ov;
  makeControlsFor(ov);
  ov.controls.enabled = false;
  updateFrustumFor(ov);
  // 坐标轴（k 空间的 a*/b*/c* 方向）随 BZ 一起显示，用户可自由旋转查看
  return ov;
}

/** 倒空间小窗的焦点（鼠标在其内时独占 controls），由 bindPanePointer 维护 */
let overlayFocused = false;
export function isOverlayFocused() { return overlayFocused; }
export function setOverlayFocused(v) {
  overlayFocused = !!v;
  const ov = session.overlay;
  if (ov && ov.controls) ov.controls.enabled = overlayFocused;
  for (const p of session.panes) if (p.controls) p.controls.enabled = (p === session.active && !overlayFocused);
}

/** 倒空间小窗复位到默认机位（3/4 俯视；二维 BZ 时改成近正俯视） */
export function resetOverlayView() {
  const ov = session.overlay;
  if (!ov) return;
  ov.center.set(0, 0, 0);
  // 二维俯视：up 必须用 +Y（视线是 −Z，两者垂直 → lookAt 稳定）；
  // 绝不能用 +Z：up 与视线共线会让画面翻滚/抖动，这就是之前"拖拽不对"的根因。
  ov.camera.up.copy(ov.planar2D ? new THREE.Vector3(0, 1, 0) : WORLD_UP);
  ov.camera.position.copy(ov.planar2D
    ? new THREE.Vector3(0, 0, 1)
    : DEFAULT_DIR).multiplyScalar(3);
  ov.camOrtho.zoom = 1; ov.camOrtho.updateProjectionMatrix();
  ov.camPersp.zoom = 1; ov.camPersp.updateProjectionMatrix();
  state.bzScale = 1;                    // 与缩放控件绑定值同步，避免 refreshBZUI 又把 zoom 设回去
  ov.planarSpin = 0;                    // 复位时清掉平面内转角
  if (ov.bz && ov.bz.group) ov.bz.group.rotation.set(0, 0, 0);
  if (ov.controls) { ov.controls.target.copy(ov.center); ov.controls.update(); }
  syncOrbitAxis(ov);
}

/**
 * 倒空间小窗的「二维 BZ」模式：锁近俯视视角，只允许在平面内转动。
 * 由 refreshBZUI 在 plan.dim 变化时调用；只在模式真的切换时复位机位，别每次刷新都把用户的转动清掉。
 */
export function setOverlayPlanar(is2D) {
  const ov = session.overlay;
  if (!ov) return;
  const v = !!is2D;
  const changed = !!ov.planar2D !== v;
  ov.planar2D = v;
  if (ov.controls) {
    if (v) applyPlanarConstraint(ov.controls);
    else {
      ov.controls.enableRotate = false;   // 三维旋转也交给轨迹球（arcball），见 app/bindings.js
      ov.controls.enablePan = true;
      ov.controls.enableZoom = true;
    }
  }
  if (changed) resetOverlayView();
}

/** 倒空间小窗缩放（正交/透视都用 camera.zoom，连续可调） */
export function setOverlayZoom(z) {
  const ov = session.overlay;
  if (!ov) return;
  const v = Math.max(0.2, Math.min(4, Number(z) || 1));
  ov.camOrtho.zoom = v; ov.camOrtho.updateProjectionMatrix();
  ov.camPersp.zoom = v; ov.camPersp.updateProjectionMatrix();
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
 * 指针是否落在倒空间小窗的矩形内。
 * 供 app/bindings.js 的轨迹球判断「该转哪个相机」—— 小窗与分子视图必须各自独立旋转。
 * @param {number} clientX
 * @param {number} clientY
 */
export function isPointInOverlay(clientX, clientY) {
  const canvas = S.renderer && S.renderer.domElement;
  if (!state.showBZ || !canvas || !session.overlay) return false;
  const host = currentRects().find(r => r.pane === session.active);
  return host ? overlayHit(host, canvas.getBoundingClientRect(), clientX, clientY) : false;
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
  // 倒空间小窗在活动子窗口上层：命中它时只切 controls 焦点，不改活动子窗口
  const inOverlay = e => {
    // 小窗关闭时不参与鼠标命中（scene.renderAll 也已完全跳过它）
    if (!state.showBZ) return false;
    const host = currentRects().find(r => r.pane === session.active);
    return host ? overlayHit(host, canvas.getBoundingClientRect(), e.clientX, e.clientY) : false;
  };

  // 二维 BZ：OrbitControls 已关掉旋转（它没有 roll 自由度），平面内转动靠拖 BZ group 的 Z 角。
  // ⚠ 不能在 capture 阶段 stopPropagation：中键平移要靠 OrbitControls 自己处理（enablePan=true）。
  //   左键的旋转由下面的 window pointermove 处理 —— 与 OrbitControls 不冲突（它 enableRotate=false）。
  let planarDrag = null;
  const overlayCenterClient = () => {
    const host = currentRects().find(r => r.pane === session.active);
    if (!host) return null;
    const o = overlayRect(host), cr = canvas.getBoundingClientRect();
    return { x: cr.left + o.x + o.w / 2, y: cr.top + (cr.height - o.y - o.h / 2) };
  };
  const pointerAngle = (e, ctr) => Math.atan2(-(e.clientY - ctr.y), e.clientX - ctr.x);

  canvas.addEventListener('pointerdown', e => {
    setOverlayFocused(inOverlay(e));
    if (overlayFocused) {
      const ov = session.overlay;
      // 只接管**左键**：中键/右键留给 OrbitControls 平移（右键菜单仍由 bindings 管理）
      if (e.button === 0 && ov && ov.planar2D && ov.bz && ov.bz.group) {
        const ctr = overlayCenterClient();
        if (ctr) planarDrag = { id: e.pointerId, a0: pointerAngle(e, ctr), z0: ov.planarSpin || 0 };
      }
      return;                          // 在倒空间窗里拖动 → 只动 BZ，不动主视角
    }
    const r = pick(e);
    if (r && r.pane !== session.active) setActive(r.pane);
  }, true);

  window.addEventListener('pointermove', e => {
    if (!planarDrag || e.pointerId !== planarDrag.id) return;   // 多指/切窗时只认发起拖拽的那根指针
    const ov = session.overlay;
    if (!ov || !ov.bz || !ov.bz.group) { planarDrag = null; return; }
    const ctr = overlayCenterClient();
    if (!ctr) { planarDrag = null; return; }
    // 绕小窗中心的转盘手势：鼠标转多少度，BZ 就转多少度（与当前角度无关，手感前后一致）
    let da = pointerAngle(e, ctr) - planarDrag.a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    ov.planarSpin = planarDrag.z0 + da;
    ov.bz.group.rotation.z = ov.planarSpin;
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
