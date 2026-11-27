// environment.js -- 环境：背景（纯色/渐变/图片）、灯光、环境反射强度
//
// 背景是「独立的全屏 quad 场景」（见 scene.js 的 renderOnce 两遍渲染），
// 所以背景模式/渐变/图片都由这里维护；scene.js 只管把它画出来。
//
// 灯光：环境光 + 主光/补光/轮廓光（方位角/高度角 → 方向），
// 环境反射用 RoomEnvironment 生成的 PMREM 贴图，强度由 state.envI 统一缩放。

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { state } from '../app/state.js';
import { status, fail } from '../app/status.js';
import { session } from '../app/session.js';
import { S } from './scene.js';
import { col, hexColor, hexToRgb } from './color.js';
import { molState } from './molecule.js';
import { refitAll } from './camera.js';

/** 环境层可变状态 */
export const ENV = {
  ambLight: null, keyLight: null, fillLight: null, rimLight: null,
  pmrem: null, envTex: null,
  bgBaseTex: null,   // 纯色 / 渐变 背景（canvas 生成）
  bgTex: null,       // 背景图片纹理
};

/** 初始化灯光 + 环境反射贴图（在 initScene 之后调用一次） */
export function initEnvironment() {
  ENV.pmrem = new THREE.PMREMGenerator(S.renderer);
  const room = new RoomEnvironment();
  try { ENV.envTex = ENV.pmrem.fromScene(room, 0.04).texture; }
  finally { room.dispose(); }
  S.scene.environment = ENV.envTex;

  ENV.ambLight = new THREE.AmbientLight(0xffffff, state.amb);
  ENV.keyLight = new THREE.DirectionalLight(0xffffff, state.keyL);
  ENV.fillLight = new THREE.DirectionalLight(0xffffff, state.fillL);
  ENV.rimLight = new THREE.DirectionalLight(0xffffff, state.rimL);
  for (const l of [ENV.keyLight, ENV.fillLight, ENV.rimLight]) {
    S.scene.add(l, l.target);              // target 必须在场景里，方向才会随 updateMatrixWorld 生效
  }
  S.scene.add(ENV.ambLight);
  applyLights();
}

const _lightDir = new THREE.Vector3();
let _lastFollow = null;

// 方位角绕「上方向」+Z 转（0° = +Y 方向，向 +X 增加），高度角从 XY 平面起算。
// camera 传入时把方向乘相机旋转、target 跟随相机位置 → 灯光相对视角固定，受光关系不随视角变；
// camera 不传时固定在世界坐标（默认，渲染更快、高光稳定）。
function dirFromAngles(light, camera, azDeg, elDeg) {
  const az = THREE.MathUtils.degToRad(azDeg), el = THREE.MathUtils.degToRad(elDeg);
  _lightDir.set(Math.cos(el) * Math.sin(az), Math.cos(el) * Math.cos(az), Math.sin(el));
  if (camera) _lightDir.applyQuaternion(camera.quaternion);
  const ox = camera ? camera.position.x : 0, oy = camera ? camera.position.y : 0, oz = camera ? camera.position.z : 0;
  light.position.set(ox + 100 * _lightDir.x, oy + 100 * _lightDir.y, oz + 100 * _lightDir.z);
  if (light.target) {
    light.target.position.set(ox, oy, oz);
    light.target.updateMatrixWorld();
  }
}

/** 按 state 的强度/角度重设四盏灯；camera 为视角参考系（跟随模式） */
export function applyLights(camera) {
  const { ambLight, keyLight, fillLight, rimLight } = ENV;
  if (!ambLight) return;
  const follow = !!state.lightFollowView;
  // GUI 的 onChange 会把数值作为第一个参数传进来，只接受真正的相机对象。
  const camArg = (camera && camera.isCamera) ? camera : ((session.active && session.active.camera) || null);
  // 开关切换瞬间：把「当前世界光向」反解成新的方位角/高度角，让光向连续且角度控件始终对应真实方向。
  // 光向从灯光对象本身读（position−target），天然是最后渲染的那一窗 —— 分屏下不会用错相机。
  //   关闭跟随：f(角) = 当前世界光向
  //   打开跟随：R_cam·f(角) = 当前世界光向 → f(角) = R_cam⁻¹·世界光向
  if (_lastFollow !== null && _lastFollow !== follow) {
    const l = keyLight, t = l && l.target;
    if (l && t) {
      const w = l.position.clone().sub(t.position).normalize();
      const local = (follow && camArg) ? w.applyQuaternion(camArg.quaternion.clone().invert()) : w;
      state.keyAz = THREE.MathUtils.radToDeg(Math.atan2(local.x, local.y));
      state.keyEl = THREE.MathUtils.radToDeg(Math.asin(Math.max(-1, Math.min(1, local.z))));
    }
  }
  _lastFollow = follow;
  const cam = follow ? camArg : null;
  ambLight.intensity = state.amb;
  keyLight.intensity = state.keyL;  dirFromAngles(keyLight, cam, state.keyAz, state.keyEl);
  fillLight.intensity = state.fillL; dirFromAngles(fillLight, cam, state.keyAz + 120, state.keyEl - 25);
  rimLight.intensity = state.rimL;  dirFromAngles(rimLight, cam, state.keyAz - 130, 55);
  // 仅跟随模式挂每帧更新回调；世界固定模式完全不挂，scene.js 直接跳过（零额外开销）
  S.lightForCamera = follow ? (c) => applyLights(c) : null;
}

/** 环境反射强度：统一乘到所有材质（**所有子窗口**的原子 + 等值面）的 envMapIntensity 上 */
export function applyEnvIntensity() {
  const put = (m, base) => { if (m) { m.userData.envBase = base; m.envMapIntensity = base * state.envI; } };
  for (const p of session.panes) {
    // 保留 applyLookToMat 写入的 envBoost（玻璃 1.6×、哑光 0×），别重置为 1
    for (const m of molState(p).atomMats) put(m, m.userData.envBase ?? 1);
    for (const e of p.isos) if (e.mesh && e.mesh.material) put(e.mesh.material, e.reflect * 1.5);
  }
}

function disposeTex(t) { if (t) t.dispose(); }

/** 纯色 / 渐变 → canvas 纹理，贴在底层全屏 quad 上（同时更新清屏色） */
export function rebuildBaseTex() {
  disposeTex(ENV.bgBaseTex);
  const N = 512;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (state.bgMode === 'gradient') {
    if (state.bgDir === 'radial') {
      c.width = c.height = N;
      const rg = g.createRadialGradient(N / 2, N / 2, N * 0.04, N / 2, N / 2, N * 0.62);
      rg.addColorStop(0, state.bg); rg.addColorStop(1, state.bg2);
      g.fillStyle = rg; g.fillRect(0, 0, N, N);
    } else {
      const vert = state.bgDir[0] === 'v';
      c.width = vert ? 8 : N; c.height = vert ? N : 8;
      const rev = state.bgDir.slice(-1) === 'r';
      const from = rev ? state.bg2 : state.bg, to = rev ? state.bg : state.bg2;
      const lg = vert ? g.createLinearGradient(0, 0, 0, c.height) : g.createLinearGradient(0, 0, c.width, 0);
      lg.addColorStop(0, from); lg.addColorStop(1, to);
      g.fillStyle = lg; g.fillRect(0, 0, c.width, c.height);
    }
  } else {
    c.width = c.height = 4;
    g.fillStyle = state.bg; g.fillRect(0, 0, 4, 4);
  }
  ENV.bgBaseTex = new THREE.CanvasTexture(c);
  ENV.bgBaseTex.colorSpace = THREE.SRGBColorSpace;
  ENV.bgBaseTex.minFilter = ENV.bgBaseTex.magFilter = THREE.LinearFilter;
  S.bgBaseMesh.material.map = ENV.bgBaseTex;
  S.bgBaseMesh.material.needsUpdate = true;
  // scene.background 不能设为 Color（会强制 clear 冲掉背景 quad），
  // 底色用 setClearColor：透射材质的采样与异常兜底都走它
  S.bgClear = col(hexToRgb(state.bg));
  S.renderer.setClearColor(S.bgClear, 1);
}

/**
 * 背景图片的适配：cover 裁中间、contain 完整显示（留白用底色）、stretch 拉伸。
 * @param {number} [aspectOverride] 目标区域宽高比；分屏时传**每块子窗口**的（默认整块画布）
 */
export function fitUV(aspectOverride) {
  const t = ENV.bgTex;
  if (!t || !t.image) return;
  const ia = (t.image.width || 1) / (t.image.height || 1);
  const el = S.renderer.domElement;
  const va = (aspectOverride > 0)
    ? aspectOverride
    : ((el.clientWidth || window.innerWidth) / (el.clientHeight || window.innerHeight));
  t.center.set(0.5, 0.5);
  t.offset.set(0, 0);
  if (state.bgFit === 'stretch') {
    S.bgImgMesh.scale.set(1, 1, 1); t.repeat.set(1, 1);
  } else if (state.bgFit === 'cover') {
    S.bgImgMesh.scale.set(1, 1, 1);
    t.repeat.set(ia > va ? va / ia : 1, ia > va ? 1 : ia / va);
  } else {                                  // contain：整图可见，其余露出底色
    const wf = ia > va ? 1 : ia / va, hf = ia > va ? va / ia : 1;
    S.bgImgMesh.scale.set(wf, hf, 1); t.repeat.set(1, 1);
  }
}

/** 应用当前背景设置（改模式/颜色/图片后调用） */
export function applyBackground() {
  rebuildBaseTex();
  const useImg = (state.bgMode === 'image') && !!ENV.bgTex;
  S.bgImgMesh.visible = useImg;
  if (useImg) { S.bgImgMesh.material.map = ENV.bgTex; S.bgImgMesh.material.needsUpdate = true; }
  fitUV();
}

/** 载入背景图片（拖进来的图片 / 「背景图片…」按钮） */
let bgLoadSeq = 0;
export function loadBgImage(file) {
  const seq = ++bgLoadSeq;
  const url = URL.createObjectURL(file);
  const img = new Image();
  const done = () => URL.revokeObjectURL(url);
  img.onload = () => {
    if (seq !== bgLoadSeq) { done(); return; }   // 已被更新的选择取代：丢弃旧图
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    disposeTex(ENV.bgTex); ENV.bgTex = t;
    state.bgImage = file.name; state.bgMode = 'image';
    applyBackground();
    status(`背景图片：${file.name}（${img.width}×${img.height}）`);
    done();
  };
  img.onerror = () => { done(); if (seq === bgLoadSeq) fail('背景图片读取失败：' + file.name); };
  img.src = url;
}

/** 视口尺寸变化：同步渲染尺寸与背景适配（各子窗口的投影矩阵由 refitAll 负责） */
export function onResize() {
  const el = S.renderer.domElement;
  S.renderer.setSize(el.clientWidth || window.innerWidth, el.clientHeight || (window.innerHeight - 46), false);
  refitAll();           // 分屏时每块尺寸都跟着变 → 宽高比 + 视锥一起重算（否则画面拉伸）
  fitUV();              // 背景图片的适配与视口宽高比有关
}

// 渲染循环里每画一块子窗口都要按那块自己的宽高比重算背景适配 → 把 fitUV 挂到 S 上，
// 避免 scene.js 反过来 import 本模块（那样就循环了）。
S.bgFitFor = (aspect) => fitUV(aspect);
