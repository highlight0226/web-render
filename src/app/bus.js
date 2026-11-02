// bus.js -- 极简事件总线（模块解耦 + 给后续扩展功能挂接点）
//
// 为什么需要：视图层（view/）不应该反过来 import UI 层（ui/），
// 否则模块图成环。凡是「数据变了、界面该刷新」这类通知，一律走事件。
//
// 用法：
//   import { on, emit, EV } from '../app/bus.js';
//   const off = on(EV.CUBES_CHANGED, () => refreshDropdown());
//   emit(EV.CUBES_CHANGED, { added: 2 });

const listeners = new Map();   // evt -> Set<fn>

/**
 * 订阅事件。
 * @returns {() => void} 取消订阅（务必在销毁面板时调用，避免悬挂监听）
 */
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => off(evt, fn);
}

/** 取消订阅 */
export function off(evt, fn) {
  const s = listeners.get(evt);
  if (s) s.delete(fn);
}

/** 触发事件（监听器抛错不会影响其它监听器，只打日志） */
export function emit(evt, payload) {
  const s = listeners.get(evt);
  if (!s) return;
  for (const fn of [...s]) {
    try { fn(payload); }
    catch (e) { console.error(`[bus] 监听 ${evt} 抛错：`, e); }
  }
}

/** 已注册的事件名（写进文档，避免拼错字符串） */
export const EV = {
  /** 文件列表变化：{ added: number } —— 下拉框、删除按钮等应刷新 */
  CUBES_CHANGED: 'cubes:changed',
  /** 分子结构（来源/模式/周期）重建完成 —— 需要重取景/更新统计的功能可监听 */
  STRUCTURE_CHANGED: 'structure:changed',
  /** 等值面新增：{ iso } */
  ISO_ADDED: 'iso:added',
  /** 等值面移除：{ iso } */
  ISO_REMOVED: 'iso:removed',
  /** 等值面重建/改色完成：{ iso } */
  ISO_CHANGED: 'iso:updated',
  /** 场景对象就绪（renderer/scene/camera 可用）—— 扩展功能初始化面板时机 */
  SCENE_READY: 'scene:ready',
};
