// gizmo.js -- 左下角坐标轴导航器（Blender 风格的交互式 axis gizmo）
//
// 视觉：三根带彩色球的正轴（X 红 / Y 绿 / Z 蓝，球上有白色字母）+ 三个空心环（负轴）。
// 交互（由 bindings.js 接线、camera.js 执行）：
//   · 在 widget 内**拖动**  → 绕目标点转动视角（turntable，与主视口左键旋转手感一致）
//   · **点击**轴球 / 轴环   → 视角对齐到该轴（点负轴环 = 从反方向看）
//   · 悬停                   → 对应的球放大加亮，光标变 grab
//   · widget 外              → 完全不拦截，交给 OrbitControls
//
// 本模块**不 import scene.js**（避免 scene↔gizmo 循环）：只依赖 three 与 app/state，
// 渲染与命中测试需要的主相机通过参数传入。
//
// ⚠ 命中测试用**屏幕空间最近距离**而不是 Raycaster：
//   gizmo 里的球只有十几像素，用射线打太小、且要维护 pick 代理体；
//   直接投影 6 个 handle 的中心点比较像素距离，宽松好点，代码也短。

import * as THREE from 'three';
import { state } from '../app/state.js';

/** gizmo 层可变状态 */
export const G = {
  scene: null, cam: null, root: null,
  handles: [],        // { axis, sign, kind: 'ball'|'ring', obj, baseScale }
  rings: [],          // 需要每帧反向对齐镜头的环
  hovered: null,      // 当前悬停的 handle（用于高亮）
  rect: null,         // { x, y, w, h }：CSS px，y 从**画布底部**算（与 setViewport 一致）
  pxPerUnit: 0,       // 世界单位 → 像素（用于命中半径）
  FRUSTUM: 1.55,      // 正交视锥半高（世界单位）
};

const AXIS_DEF = [
  { axis: 'x', dir: [1, 0, 0], color: 0xff3b30, label: 'X' },
  { axis: 'y', dir: [0, 1, 0], color: 0x34c759, label: 'Y' },
  { axis: 'z', dir: [0, 0, 1], color: 0x0a84ff, label: 'Z' },
];

const BALL_R = 0.21;     // 轴球半径（世界单位）
const RING_R = 0.21;
const STEM_R = 0.028;

/** 复用的临时向量，避免每帧 new */
const _v = new THREE.Vector3();

/**
 * 初始化 gizmo（只调一次）。@returns {typeof G}
 */
export function initGizmo() {
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(
    -G.FRUSTUM, G.FRUSTUM, G.FRUSTUM, -G.FRUSTUM, 0.1, 100);
  cam.position.set(0, 0, 5);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld(true);

  const root = new THREE.Group();
  scene.add(root);
  G.scene = scene; G.cam = cam; G.root = root;

  // ---- 布光（只影响轴球，轴杆/环用的是 Basic 材质，不受光照）----
  // ⚠ 灯必须挂在 scene 上、**不能挂在 root 上**：root 每帧都要反向对齐主相机，
  //   灯跟着转的话高光会随视角一起转，球看起来永远是平的（像贴纸）。
  //   挂在 scene 上等价于「固定在屏幕左上方的布光」，球体在任何视角都有稳定立体感。
  scene.add(new THREE.AmbientLight(0xffffff, 1.25));
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
  keyLight.position.set(-0.55, 0.95, 1.0);      // 左上前方
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0xffffff, 0.55);
  rimLight.position.set(0.85, -0.75, 0.30);     // 右下补一点，避免背光面死黑
  scene.add(rimLight);

  const sphereGeo = new THREE.SphereGeometry(BALL_R, 24, 16);
  const ringGeo = new THREE.TorusGeometry(RING_R, 0.042, 8, 30);
  const stemGeo = new THREE.CylinderGeometry(STEM_R, STEM_R, 0.60, 12);
  const UP_Y = new THREE.Vector3(0, 1, 0);

  for (const a of AXIS_DEF) {
    const d = new THREE.Vector3(...a.dir);

    // ---- 轴杆（0.32 → 0.92）----
    const stem = new THREE.Mesh(stemGeo, new THREE.MeshBasicMaterial({
      color: a.color, depthTest: false, transparent: true, opacity: 0.85,
    }));
    stem.quaternion.setFromUnitVectors(UP_Y, d);
    stem.position.copy(d).multiplyScalar(0.62);
    stem.renderOrder = 1;
    root.add(stem);

    // ---- 正轴球 + 白色字母 ----
    // 受光材质（Standard）才有 Blender 那种立体高光；轴杆/环仍是 Basic（不需要明暗）。
    const ball = new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial({
      // transparent:true 不是为了半透明，而是把球也放进「透明渲染队列」：
      // 这样 stem(1) → ring(2) → ball(3) → label(4) 全按 renderOrder 排序。
      // depthTest 已关闭，不透明/透明分两趟画会导致半透明轴杆盖在球上。
      color: a.color, roughness: 0.40, metalness: 0.0,
      depthTest: false, depthWrite: false, transparent: true, opacity: 1,
    }));
    ball.position.copy(d).multiplyScalar(1.0);
    ball.renderOrder = 3;
    ball.userData = { axis: a.axis, sign: 1, kind: 'ball' };
    root.add(ball);
    G.handles.push({ axis: a.axis, sign: 1, kind: 'ball', obj: ball, baseScale: 1 });

    const lb = makeTextSprite(a.label, '#ffffff');
    lb.position.copy(ball.position);
    lb.scale.setScalar(0.40);
    lb.renderOrder = 4;
    root.add(lb);

    // ---- 负轴环（空心，始终正对镜头，见 drawGizmo）----
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: a.color, depthTest: false, transparent: true, opacity: 0.55,
    }));
    ring.position.copy(d).multiplyScalar(-1.0);
    ring.renderOrder = 2;
    ring.userData = { axis: a.axis, sign: -1, kind: 'ring' };
    root.add(ring);
    G.rings.push(ring);
    G.handles.push({ axis: a.axis, sign: -1, kind: 'ring', obj: ring, baseScale: 1 });
  }

  return G;
}

/** 生成带文字的精灵（始终面向相机、不受光照影响） */
function makeTextSprite(text, color) {
  const N = 96;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d');
  g.fillStyle = color;
  g.font = 'bold 66px Arial, Helvetica, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, N / 2, N / 2 + 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({
    map: tex, depthTest: false, transparent: true,
  }));
  sp.scale.set(0.40, 0.40, 0.40);
  return sp;
}

/**
 * 画 gizmo（由 scene.renderAll 调用，每个活动子窗口一份）。
 * 负责：同步朝向 → 算视口矩形 → 设置 scissor 小视口渲染 → 恢复视口。
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Camera} mainCamera 主相机（用它决定坐标轴朝向）
 * @param {{x:number,y:number,w:number,h:number}} [area] 所属子窗口的矩形（CSS px，原点左下）；
 *        不传则按整块画布算。导航器画在**这个矩形的左下角**，分屏时才不会跑到别的窗口上。
 */
export function drawGizmo(renderer, mainCamera, area) {
  if (!G.scene || !mainCamera) return;

  // 坐标轴朝向 = 主相机朝向的逆（标准「方位罗盘」行为）
  G.root.quaternion.copy(mainCamera.quaternion).invert();
  // 环要始终正对镜头：父级转了 q⁻¹，子级补一个 q 就抵消了
  for (const r of G.rings) r.quaternion.copy(mainCamera.quaternion);
  G.root.updateMatrixWorld(true);

  const sz = renderer.getSize(new THREE.Vector2());
  const a = area || { x: 0, y: 0, w: sz.x, h: sz.y };
  const size = Math.max(110, Math.min(200, Math.round(Math.min(a.w, a.h) * 0.22)));
  const m = 14;
  const vx = a.x + m, vy = a.y + m;      // 贴着这一块子窗口的左下角
  G.rect = { x: vx, y: vy, w: size, h: size };
  G.pxPerUnit = size / (2 * G.FRUSTUM);

  renderer.setScissorTest(true);
  renderer.setViewport(vx, vy, size, size);
  renderer.setScissor(vx, vy, size, size);
  renderer.clearDepth();
  renderer.render(G.scene, G.cam);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, sz.x, sz.y);
}

// ---------------------------------------------------------------- 命中测试

/**
 * 判断某个客户端坐标（clientX/clientY）是否落在 gizmo 上，以及命中了哪个 handle。
 * @param {number} clientX
 * @param {number} clientY
 * @param {HTMLCanvasElement} canvas
 * @returns {{inWidget:boolean, handle:null|{axis:string,sign:number,kind:string}}}
 */
export function hitTest(clientX, clientY, canvas) {
  const miss = { inWidget: false, handle: null };
  if (!state.showAxes || !G.rect || !G.root) return miss;

  const b = canvas.getBoundingClientRect();
  const px = clientX - b.left;            // 从左边
  const py = clientY - b.top;             // 从上边
  const r = G.rect;
  // 视口坐标 y 从底部算，转到「从上往下」
  const top = b.height - (r.y + r.h);
  if (px < r.x || px > r.x + r.w || py < top || py > top + r.h) return miss;

  // widget 内的本地像素坐标（左上为原点），用于和投影点比较
  const lx = px - r.x, ly = py - top;

  G.root.updateMatrixWorld(true);
  const cands = [];
  for (const h of G.handles) {
    h.obj.getWorldPosition(_v);
    const hz = _v.z;                          // gizmo 空间 z：越大越靠近镜头
    _v.project(G.cam);
    const hx = (_v.x * 0.5 + 0.5) * r.w;
    const hy = (1 - (_v.y * 0.5 + 0.5)) * r.h;
    const dist = Math.hypot(lx - hx, ly - hy);
    const slop = (h.kind === 'ball' ? BALL_R : RING_R) * G.pxPerUnit + 6;
    if (dist <= slop) cands.push({ h, dist, hz });
  }
  // 多个 handle 投影重合时（例如正对某轴，正轴球压在负轴环上）优先取离镜头更近的
  cands.sort((p, q) => (q.hz - p.hz) || (p.dist - q.dist));
  const best = cands.length ? cands[0].h : null;
  return { inWidget: true, handle: best ? { axis: best.axis, sign: best.sign, kind: best.kind } : null };
}

/** 高亮某个 handle（悬停反馈）；传 null 取消高亮 */
export function setHover(handle) {
  const key = handle ? `${handle.axis}${handle.sign}` : null;
  const cur = G.hovered ? `${G.hovered.axis}${G.hovered.sign}` : null;
  if (key === cur) return;
  if (G.hovered) restoreHandle(G.hovered);
  G.hovered = null;
  if (handle) {
    const h = G.handles.find(x => x.axis === handle.axis && x.sign === handle.sign);
    if (h) {
      G.hovered = h;
      if (h.kind === 'ball') h.obj.scale.setScalar(1.28);
      else h.obj.material.opacity = 1.0;
    }
  }
}

function restoreHandle(h) {
  if (h.kind === 'ball') h.obj.scale.setScalar(h.baseScale);
  else h.obj.material.opacity = 0.55;
}
