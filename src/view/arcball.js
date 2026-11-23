// arcball.js -- 轨迹球旋转（PyMOL 式的「任意方向翻滚」）
//
// 为什么需要它：OrbitControls 是 **turntable** 模型 —— 用球坐标 (phi, theta) 绕固定的
// 「上」方向转，phi∈[0,π] 只有 180° 行程，转到正上/正下方就再也转不动（实测：向上最多
// 翻 180°，松手再拖不动；左右因为 theta 是周期量所以不受限）。
// 主流分子查看器分两派：**PyMOL 默认 virtual trackball**（可无限翻滚），
// VESTA / Chimera 默认 turntable（固定 up，180° 限制）。
//
// 实现选择：**增量式四元数**（而非 Shoemake 的绝对位置 arcball）。
//   · 绝对位置 arcball 要把屏幕点投到虚拟球上，拖出画布后球外映射会"饱和"，转着转着就不动了；
//   · 增量式每帧只转「这一小段位移对应的角度」，绕**相机自身的右轴/上轴**：
//       水平拖 → 绕相机上轴转（不改变 up，画面像转盘）
//       垂直拖 → 绕相机右轴转（up 跟着倾斜 → 翻过头顶）
//     绕的是相机的局部轴而不是世界的固定轴，所以没有「极点」概念，可以一直翻下去。
// 代价：翻过头顶后画面会倾斜（"上"真的翻了）—— 这是翻滚固有的观感，不是 bug。
// 重新取景（frameCamera）会把 up 复位成世界 +Z。

import * as THREE from '../../lib/three.module.js';

const _right = new THREE.Vector3();
const _upv = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q = new THREE.Quaternion();

/**
 * 按一次拖动增量旋转相机（增量式，由调用方逐帧推进）。
 *
 * @param {THREE.Camera} camera
 * @param {THREE.Vector3} target 旋转中心（controls.target）
 * @param {number} dx 本次水平位移（像素，右为正）
 * @param {number} dy 本次垂直位移（像素，下为正）
 * @param {number} h 视口高度（像素）—— 用来把位移换算成角度：满屏高度 ≈ 转 360°，
 *                     与 OrbitControls 在 rotateSpeed=1 时的观感一致
 * @returns {boolean} 是否真的转了
 */
export function rotateByDrag(camera, target, dx, dy, h) {
  if (!camera || !target || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  if (!(h > 1)) return false;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return false;

  const k = (Math.PI * 2) / h;                 // 每像素对应的弧度
  // 相机自身的右轴 / 上轴（用四元数转单位轴，不依赖 matrix 是否已更新）
  _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
  _upv.set(0, 1, 0).applyQuaternion(camera.quaternion);

  // 水平拖动 → 绕相机上轴；垂直拖动 → 绕相机右轴。符号与 OrbitControls 同向（右拖右转、下拖下转）。
  _q1.setFromAxisAngle(_upv, -dx * k);
  _q2.setFromAxisAngle(_right, -dy * k);
  _q.copy(_q1).multiply(_q2);

  // 相机绕 target 公转
  camera.position.sub(target).applyQuaternion(_q).add(target);
  // ⚠ up 必须跟着转：否则翻过极点后视线与 up 共线，lookAt 会退化（画面随机翻滚）
  camera.up.applyQuaternion(_q).normalize();
  camera.lookAt(target);
  return true;
}

/** 把相机的 up 复位成世界「上」（重新取景 / 回到默认朝向时用） */
export function resetUp(camera, worldUp) {
  if (camera && worldUp) camera.up.copy(worldUp);
}
