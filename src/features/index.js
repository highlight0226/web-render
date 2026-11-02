// features/index.js -- ★ 功能面板注册表（第二阶段功能的统一挂载点）
//
// 后面要加的「编辑分子 / 生成计算输入 / 解析输出文件 / 对话」等等，
// 都应该做成一个 feature：自己一个子文件夹、自己管自己的状态，主 GUI 不必改动。
//
// 一个 feature：
// {
//   id: 'edit-molecule',            // 唯一标识
//   title: '编辑分子',               // 面板标题（显示为子文件夹名）
//   order: 100,                      // 排序（小的在前；内置面板是 10/20/30…）
//   init(ctx) {                      // 建面板；ctx 见下
//     ctx.folder.add({ a: () => {} }, 'a').name('示例按钮');
//   },
//   dispose() {},                    // 可选：面板销毁时的清理（取消订阅等）
// }
//
// ctx = {
//   folder,        // lil-gui 子文件夹（feature 专属）
//   gui,           // 根 GUI（需要挂到别处时用）
//   state, store,  // 全局状态 / 数据
//   bus, hooks,    // 事件总线 / 界面刷新钩子
//   actions,       // 业务动作（loadFiles / rebuildAll / clearAll…）
//   view,          // { S, frameCamera, setViewPreset, buildMolecule, ... } 常用视图入口
//   ui: { rebuild: () => void },   // 请求重建全部功能面板
// }

import { state } from '../app/state.js';
import { store } from '../app/store.js';
import * as bus from '../app/bus.js';
import { hooks } from '../app/hooks.js';
import * as actions from '../app/actions.js';
import { S, renderOnce } from '../view/scene.js';
import { frameCamera, setViewPreset, setProjection } from '../view/camera.js';
import { buildMolecule } from '../view/molecule.js';
import { status } from '../app/status.js';

const FEATURES = [];
let featureFolder = null;
let currentGui = null;

/**
 * 注册一个功能面板（幂等：同 id 只保留第一个）。
 * 注册后可调 hooks.rebuildFeaturePanels() 让它立刻出现。
 */
export function registerFeature(f) {
  if (!f || !f.id || typeof f.init !== 'function') {
    throw new Error('registerFeature(f)：必须提供 id 与 init(ctx)');
  }
  if (FEATURES.some(x => x.id === f.id)) return false;
  FEATURES.push({ title: f.id, order: 100, ...f });
  FEATURES.sort((a, b) => (a.order || 100) - (b.order || 100));
  if (currentGui) buildFeaturePanels(currentGui, { rebuild: true });
  return true;
}

/** 注销功能面板 */
export function unregisterFeature(id) {
  const i = FEATURES.findIndex(x => x.id === id);
  if (i < 0) return false;
  FEATURES[i].dispose && FEATURES[i].dispose();
  FEATURES.splice(i, 1);
  if (currentGui) buildFeaturePanels(currentGui, { rebuild: true });
  return true;
}

/** 已注册的功能清单 */
export function listFeatures() {
  return FEATURES.map(f => ({ id: f.id, title: f.title, order: f.order }));
}

/**
 * 装配「功能 Features」文件夹（没有任何 feature 时整组不出现，不占地方）。
 * @param {object} gui 根 lil-gui 实例
 * @param {{rebuild?:boolean}} [opts]
 */
export function buildFeaturePanels(gui, opts = {}) {
  currentGui = gui;
  if (featureFolder) { featureFolder.destroy(); featureFolder = null; }
  if (!gui || !FEATURES.length) return null;

  const folder = gui.addFolder('功能 Features');
  const ctxBase = {
    gui, state, store, bus, hooks, actions,
    view: { S, renderOnce, frameCamera, setViewPreset, setProjection, buildMolecule },
    status,
    ui: { rebuild: () => buildFeaturePanels(gui, { rebuild: true }) },
  };
  for (const f of FEATURES) {
    const sub = folder.addFolder(f.title);
    try {
      f.init({ ...ctxBase, folder: sub, id: f.id });
    } catch (e) {
      console.error(`[features] ${f.id} 初始化失败：`, e);
      sub.add({ e: () => {} }, 'e').name(`⚠ ${f.id} 初始化失败（见 Console）`);
    }
  }
  if (!opts.rebuild) folder.open();
  featureFolder = folder;
  return folder;
}
