// scene.js -- 渲染骨架：WebGLRenderer、场景、子窗口（viewport）、背景 quad、渲染循环
//
// 这一层只关心「怎么把东西画出来」，不关心业务（分子/等值面/界面）。
//
// ⚠ 可变单例都放在 S 里（同一个对象、各模块共享引用），
//   不要在别处 `let renderer = ...` 复制一份，否则切换投影/重建后就会拿到旧对象。
//
// ---- v1.7.0 起：一个渲染器 + 多个「子窗口」----
// 每个子窗口（pane，见 view/panes.js）自带：一组相机、一个 OrbitControls、一个 THREE.Group，
// 以及自己的数据桶（cubes / isos，由 app/store.js 代理）。
// 渲染是**逐子窗口**的：设 viewport + scissor 只画这一块，并且只让这个子窗口的 group 可见。
//
// 为了让全项目既有的 `S.root` / `S.camera` / `S.controls` / `S.center` / `S.R` / `S.H` 一行不改，
// 这几个**都做成了指向「活动子窗口」的访问器**（见下方 Object.defineProperties）。
// 换句话说：老代码写的都是「当前子窗口的那个东西」，语义自动正确。
//
// 渲染顺序（每个子窗口一遍）：清屏 → 背景 quad → 主场景 → 活动子窗口左下角的坐标轴导航器。

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { state } from '../app/state.js';
import { session, rectsOf } from '../app/session.js';
import { initGizmo, drawGizmo } from './gizmo.js';

/** 世界「上」方向：+Z（晶体学惯例，c 轴朝上；不是 three.js 默认的 +Y）。全项目只在这里定义一次。 */
export const WORLD_UP = new THREE.Vector3(0, 0, 1);
const UP_Y = new THREE.Vector3(0, 1, 0);

/** 场景级可变状态（全局唯一） */
export const S = {
  renderer: null,
  scene: null,

  // 所有子窗口的 group 都挂在这一个父节点下（便于统一清理/隐藏）
  paneRoot: new THREE.Group(),
  /** 活动子窗口的 group；由 view/panes.js 在切换时同步（空 = 挂到 paneRoot） */
  _activeGroup: null,

  // 背景（独立的全屏 quad 场景）
  bgScene: null, bgCam: null, bgBaseMesh: null, bgImgMesh: null,
  bgClear: new THREE.Color(0xffffff),   // 清屏色；透明出图时临时改成 alpha=0
  /** 背景图片适配的回调（由 environment.js 注入，签名 (aspect)=>void）——
   *  分屏时每块子窗口的宽高比不同，cover/contain 要按**这一块**算。
   *  用回调而不是 import，是为了避免 scene ⇄ environment 循环依赖。 */
  bgFitFor: null,

  raycaster: new THREE.Raycaster(),
  running: false,
  /** 按住 r/t/s 时左键的临时行为（新建子窗口的 OrbitControls 要沿用） */
  heldKey: null,
  /** 由 view/panes.js 注入：把活动子窗口的视角等比搬到其它子窗口（签名 (src)=>void） */
  mirrorPanes: null,
  /** 由 view/camera.js 注入：按当前分屏算每块宽高比并写进投影矩阵（签名 ()=>rects） */
  refitAll: null,
};

/** 联动是否生效：当前只由「联动」按钮/右键菜单的常开开关决定（state.syncPanes） */
export function syncOn() {
  return !!state.syncPanes;
}

/** 活动子窗口（= session.active；切换只走 panes.setActive） */
Object.defineProperty(S, 'active', {
  get() { return session.active; },
  enumerable: true, configurable: true,
});

/**
 * 「当前子窗口」的相机/控制器/取景参数。
 * 读 = 活动子窗口的；写 = 写到活动子窗口上（没有子窗口时丢弃，不会抛错）。
 */
const P = () => session.active;
function pget(k, dflt) { const p = P(); return p ? p[k] : dflt; }
function pset(k, v) { const p = P(); if (p) p[k] = v; }

Object.defineProperties(S, {
  /** 所有业务对象（分子/等值面/盒子）都挂在这个 group 下 —— 即**活动子窗口**的 group */
  root: {
    get() { return S._activeGroup || S.paneRoot; },
    enumerable: true, configurable: true,
  },
  camera: {
    get: () => pget('camera', null), set: v => pset('camera', v),
    enumerable: true, configurable: true,
  },
  camOrtho: {
    get: () => pget('camOrtho', null), set: v => pset('camOrtho', v),
    enumerable: true, configurable: true,
  },
  camPersp: {
    get: () => pget('camPersp', null), set: v => pset('camPersp', v),
    enumerable: true, configurable: true,
  },
  controls: {
    get: () => pget('controls', null), set: v => pset('controls', v),
    enumerable: true, configurable: true,
  },
  /** 取景参数（frameCamera 计算、camera 模块维护；出图时也要用 H） */
  center: {
    get: () => pget('center', null), set: v => pset('center', v),
    enumerable: true, configurable: true,
  },
  R: {
    get: () => pget('R', 1), set: v => pset('R', v),
    enumerable: true, configurable: true,
  },
  H: {
    get: () => pget('H', 1), set: v => pset('H', v),
    enumerable: true, configurable: true,
  },
});

/**
 * 初始化渲染骨架（只调一次）。**不建相机** —— 相机属于子窗口，由 view/panes.js 创建。
 * @param {HTMLCanvasElement} canvas index.html 里的 #c
 */
export function initScene(canvas) {
  // alpha:true 才能让画布带 alpha 通道（透明背景出图用）。常态下清屏 alpha=1（见 environment.rebuildBaseTex），
  // 所以交互预览与以前完全一样，只是「可以」写出透明像素。
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  // 画布 CSS 尺寸由样式表决定（顶栏下方那一条），这里只同步绘图缓冲
  renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || (window.innerHeight - 46), false);
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  S.renderer = renderer;

  const scene = new THREE.Scene();
  scene.background = null;   // 注意：设为 Color 会在渲染时强制 clear，冲掉背景 quad；底色改走 setClearColor
  S.scene = scene;
  scene.add(S.paneRoot);
  S.paneRoot.name = 'pane-root';   // 子窗口 group 与各窗口的 BZ 组都挂在这里（BZ 组平时恒隐藏）

  // 背景用独立的「全屏 quad 场景」：纯色/渐变/图片都能带进最终 PNG
  S.bgScene = new THREE.Scene();
  S.bgCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const quad = new THREE.PlaneGeometry(2, 2);
  const bgMat = () => new THREE.MeshBasicMaterial({ depthTest: false, depthWrite: false, toneMapped: false });
  S.bgBaseMesh = new THREE.Mesh(quad, bgMat()); S.bgBaseMesh.frustumCulled = false; S.bgBaseMesh.renderOrder = 0;
  S.bgImgMesh = new THREE.Mesh(quad, bgMat()); S.bgImgMesh.frustumCulled = false; S.bgImgMesh.renderOrder = 1;
  S.bgImgMesh.visible = false;
  S.bgScene.add(S.bgBaseMesh, S.bgImgMesh);

  initGizmo();
  return S;
}

// ---------------------------------------------------------------- 每个子窗口的控制器
/** 左键行为：默认旋转；按住 r/t/s 时临时改（见 app/bindings.js） */
function leftButton() {
  const k = S.heldKey;
  return k ? ({ r: THREE.MOUSE.ROTATE, t: THREE.MOUSE.PAN, s: THREE.MOUSE.DOLLY })[k] : THREE.MOUSE.ROTATE;
}

/**
 * 为**某个子窗口**建 OrbitControls（绑定的是它自己的相机对象）。
 * ⚠ 所有子窗口的控制器都绑在同一个 canvas 上，靠 `enabled` 只让「鼠标所在的那个子窗口」响应 ——
 *   切换时机由 view/panes.js 的指针监听负责（capture 阶段先于 OrbitControls 自己的监听）。
 */
export function makeControlsFor(pane) {
  if (!pane || !S.renderer) return null;
  if (pane.controls) pane.controls.dispose();
  const cam = pane.camera;
  // ⚠ OrbitControls 在**构造时**就把 object.up 烘成内部的 _quat（见 lib/OrbitControls.js），
  //   之后不再读 up。所以这里必须先设好相机的 up，否则会出现「画面是 Z-up、拖动却绕 Y 轴转」。
  cam.up.copy(WORLD_UP);
  const c = new OrbitControls(cam, S.renderer.domElement);
  c.enableDamping = true; c.dampingFactor = 0.08; c.zoomToCursor = true;
  // 垂直方向走标准球坐标（phi∈[0,π] = 180° 行程，覆盖整个球面）。
  // 曾试过放开成"连续翻滚"（允许 phi 越界），但 OrbitControls 每帧都用 setFromVector3
  // 从相机位置重算 phi（只会给出 [0,π]），负 phi 活不过一帧 → 位置在极点两侧反复跳。
  // 真要无限翻滚得换 trackball（四元数累积）模型，见 README 的说明。
  // 左键旋转 · 中键平移 · 右键留给选项菜单（RIGHT:null 才不会被 OrbitControls 抢走）
  c.mouseButtons = { LEFT: leftButton(), MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
  c.enabled = (pane === session.active);
  // 左键旋转**全部**交给轨迹球（view/arcball.js）：OrbitControls 是 turntable 模型，
  // phi∈[0,π] 只有 180° 行程、翻过极点就转不动（PyMOL 用 virtual trackball 正是为了这个）。
  // 主视图与倒空间小窗各自按指针所在区域分别旋转（见 app/bindings.js），互不影响。
  c.enableRotate = false;
  pane.controls = c;
  syncOrbitAxis(pane);
  // 倒空间小窗显示二维 BZ 时：锁在近俯视，只允许绕 c 轴在平面内转动（禁止平移/上下翻）。
  // 放在这里而不是只在 panes.js 设一次：切换投影会重建 controls，约束必须重新落到新对象上。
  if (pane.planar2D) applyPlanarConstraint(c);
  return c;
}

/**
 * 二维 BZ 模式：相机固定正俯视，只禁用 OrbitControls 的**旋转**（它没有 roll 自由度，
 * 靠锁极角模拟会让 up 与视线共线、lookAt 退化）；平移与缩放照常可用。
 * 「平面内转动」由 panes.js 绕 BZ group 的 Z 轴拖动实现。
 */
export function applyPlanarConstraint(c) {
  if (!c) return;
  c.enableRotate = false;
  c.enablePan = true;
  c.enableZoom = true;
  c.minPolarAngle = 0;
  c.maxPolarAngle = Math.PI;
}

/** 为活动子窗口重建设置器（切换正交/透视后必须重建） */
export function makeControls() {
  return makeControlsFor(session.active);
}

/**
 * 把 OrbitControls 的旋转极轴同步成相机的 up。
 * 它只在构造时读一次 up，所以「俯视/仰视」这类临时换 up 的视角必须调这个，
 * 否则拖动会绕着一根不是画面竖直方向的轴转（表现为地平线乱翻）。
 * @param {object} [pane] 目标子窗口（默认活动子窗口）
 */
export function syncOrbitAxis(pane) {
  const p = pane || session.active;
  const c = p && p.controls;
  if (!c || !c._quat || !p.camera) return;
  c._quat.setFromUnitVectors(p.camera.up, UP_Y);
  c._quatInverse.copy(c._quat).invert();
}

/** 按住 r/t/s 时把左键行为应用到**所有**子窗口（否则切过去会不生效） */
export function applyHeldKey(k) {
  S.heldKey = k;
  for (const p of session.panes) {
    if (p.controls) p.controls.mouseButtons.LEFT = leftButton();
  }
}

// ---------------------------------------------------------------- 渲染
/** 画布 CSS 尺寸 */
// ⚠ 必须用 renderer 的**逻辑尺寸**（renderer.getSize），不能用 canvas.clientWidth：
//   出图时我们用 setSize(res,res,false) 把绘制缓冲改成正方形，但 canvas 的 CSS 尺寸没变，
//   clientWidth 仍是旧的宽屏尺寸 → renderAll 的 scissor/viewport 矩形算错（拼图比例失真、上方留白）。
//   getSize 在出图后会返回 res×res，平时又等于 clientWidth，所以两种场景都对。
const _sz2 = new THREE.Vector2();
function canvasSize() {
  const r = S.renderer;
  if (r) { r.getSize(_sz2); return { W: _sz2.x, H: _sz2.y }; }
  return { W: window.innerWidth, H: window.innerHeight };
}

/**
 * 按当前分屏模式把**所有可见子窗口**画一遍（每块一个 scissor 视口）。
 * @param {{hideGizmo?:boolean, transparent?:boolean}} [opts] transparent=真时不画背景、清屏 alpha=0（透明出图）
 */
export function renderAll(opts = {}) {
  const { renderer } = S;
  if (!renderer) return;
  const { W, H } = canvasSize();
  const transparent = !!opts.transparent;

  // 每块子窗口的宽高比 → **逐块**写进相机投影矩阵。
  // ⚠ 必须每帧做：分屏模式 / 窗口尺寸一变，每块的视口矩形就变了；只改 p.aspect 而不更新
  //   投影矩阵 → 画面会被拉伸（正交相机的 left/right 还是旧的），要等下次某处顺手调了
  //   updateFrustum 才恢复 —— 那正是「一开始变形，转一下才好」的由来。
  //   refitAll 由 camera.js 注入（scene ⇄ camera 不能互相 import），并回传矩形划分。
  const rects = (S.refitAll && S.refitAll()) || rectsOf(W, H, state.split);

  const prevAuto = renderer.autoClear;
  renderer.autoClear = false;
  // 先把整块画布清一遍：分屏时若某块区域没有子窗口（例如 3 个窗口排成 2×2，右下角空着），
  // 那块不会被任何 scissor 覆盖，不清就会残留上一帧的像素（看着像"多出来一个分子"）。
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, W, H);
  if (transparent) renderer.setClearColor(0x000000, 0);     // 透明：alpha=0
  else renderer.setClearColor(S.bgClear, 1);
  renderer.clear(true, true, false);

  renderer.setScissorTest(true);

  // BZ 组挂在 paneRoot 下、平时恒隐藏：主画面/背景图片那几遍绝不能看见它。
  for (const p of session.panes) if (p.bz && p.bz.group) p.bz.group.visible = false;

  for (const r of rects) {
    renderer.setViewport(r.x, r.y, r.w, r.h);
    renderer.setScissor(r.x, r.y, r.w, r.h);
    // 只让这一块子窗口的对象可见（其余 group 关掉）——最简单的隔离办法，子窗口数不会多到有性能问题
    for (const q of session.panes) q.group.visible = (q === r.pane);
    if (transparent) renderer.setClearColor(0x000000, 0);
    else renderer.setClearColor(S.bgClear, 1);
    renderer.clear(true, true, false);
    if (!transparent) {
      if (S.bgFitFor) S.bgFitFor(r.w / Math.max(1, r.h));   // 背景图片按这一块的宽高比适配
      renderer.render(S.bgScene, S.bgCam);
    }
    if (S.lightForCamera) S.lightForCamera(r.pane.camera);
    renderer.render(S.scene, r.pane.camera);
  }

  // ---- 倒空间小窗：**每个开了开关且确有 BZ 内容的子窗口**各画一份在自己左上角 ----
  // ⚠ 判据是「这一块自己的 disp.showBZ + 自己的 p.bz.group」：
  //   · 只开了开关、没内容（空窗 / 无晶胞 / 还没规划）→ 不画，绝不留空白占位方块；
  //   · 分屏时几块都开着 → 各画各的（内容/机位都按子窗口存，互不覆盖、互不联动）。
  if (session.active && !opts.hideGizmo && !transparent) {
    const hosts = rects.filter(r => r.pane && r.pane.disp && r.pane.disp.showBZ && r.pane.bz && r.pane.bz.group);
    if (hosts.length) {
      // 各窗口小窗的投影先按自己的矩形写好（顺带为要画的窗口建机位）
      if (S.syncBzFrustums) S.syncBzFrustums(rects);
      for (const q of session.panes) q.group.visible = false;
      for (const r of hosts) {
        const v = r.pane.bzView;
        const o = (S.overlayRectFor && S.overlayRectFor(r)) || null;
        if (!o || !v) continue;
        for (const q of session.panes) if (q.bz && q.bz.group) q.bz.group.visible = (q === r.pane);
        renderer.setViewport(o.x, o.y, o.w, o.h);
        renderer.setScissor(o.x, o.y, o.w, o.h);
        renderer.clear(true, true, false);            // 小窗自己的底色，盖住底下主画面
        if (S.bgFitFor) S.bgFitFor(o.w / Math.max(1, o.h));
        renderer.render(S.bgScene, S.bgCam);
        if (S.lightForCamera) S.lightForCamera(v.camera);
        renderer.render(S.scene, v.camera);
        if (r.pane.bz.group) r.pane.bz.group.visible = false;
      }
    }
  }

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, W, H);
  // ⚠ 必须恢复成全部可见：frameCamera 用的是 group.traverseVisible，
  //   留着上一帧的「只有某一块可见」会让取景算不到任何对象（表现为 Fit 失效）。
  for (const p of session.panes) p.group.visible = true;
  // BZ 组恒隐藏：出图/取景都不该把它算进去（它的量纲本来就不是实空间）
  for (const p of session.panes) if (p.bz && p.bz.group) p.bz.group.visible = false;

  // ---- 坐标轴导航器：只画在**活动子窗口**的左下角（出图时不画，那是操作提示物）----
  if (state.showAxes && !opts.hideGizmo && session.active) {
    const r = rects.find(x => x.pane === session.active);
    if (r) drawGizmo(renderer, session.active.camera, r);
  }
  renderer.autoClear = prevAuto;
}

/**
 * 把**单个子窗口**画满整块画布（出图用：一张图只出一个子窗口）。
 * @param {object} [pane] 默认活动子窗口
 * @param {{transparent?:boolean}} [opts]
 */
export function renderPaneFull(pane, opts = {}) {
  const { renderer } = S;
  const p = pane || session.active;
  if (!renderer || !p) return;
  const sz = renderer.getSize(new THREE.Vector2());
  const prevAuto = renderer.autoClear;
  const transparent = !!opts.transparent;
  renderer.autoClear = false;
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, sz.x, sz.y);
  for (const q of session.panes) q.group.visible = (q === p);
  // 倒空间小窗（各窗自己的 BZ 组/机位）不进单窗出图
  for (const q of session.panes) if (q.bz && q.bz.group) q.bz.group.visible = false;
  renderer.setClearColor(transparent ? 0x000000 : S.bgClear, transparent ? 0 : 1);
  renderer.clear(true, true, false);
  if (!transparent) {
    if (S.bgFitFor) S.bgFitFor(1);          // 出图固定正方形
    renderer.render(S.bgScene, S.bgCam);
  }
  if (S.lightForCamera) S.lightForCamera(p.camera);
  renderer.render(S.scene, p.camera);
  for (const q of session.panes) q.group.visible = true;
  renderer.autoClear = prevAuto;
}

/**
 * 兼容旧扩展点（features/ 与文档里一直这么叫）：画一帧。
 * 现在等价于 renderAll() —— 按当前分屏模式把所有可见子窗口画一遍。
 */
export const renderOnce = renderAll;

/** 启动渲染循环（幂等） */
export function startAnimation() {
  if (S.running) return;
  S.running = true;
  const tick = () => {
    requestAnimationFrame(tick);
    const act = session.active;
    // 1) 先让活动子窗口吃掉这一帧的输入（含阻尼残量）
    if (act && act.controls) act.controls.update();
    // 2) 联动（「联动」开关开启时）：把活动子窗口的朝向/平移/缩放等比搬到所有子窗口。
    //    放在 update() 之后，所以拖动结束后阻尼的收尾动作也会一起同步，不会一个先停一个后停。
    if (act && syncOn() && S.mirrorPanes) S.mirrorPanes(act);
    // 3) 其余子窗口各自 update（没有输入时是空转，只为把阻尼残量收干净）
    for (const p of session.panes) if (p !== act && p.controls) p.controls.update();
    // 4) 倒空间小窗的阻尼单独收尾（不参与联动）：只 update 真有内容的那些窗口自己的机位
    for (const p of session.panes) {
      const v = p.bzView;
      if (v && v.controls && p.disp && p.disp.showBZ && p.bz && p.bz.group) v.controls.update();
    }
    renderAll();
  };
  requestAnimationFrame(tick);
}
