// menu.js -- 右键选项菜单
//
// 快捷键入口：右键画布任意处。若右键点中了某个等值面，菜单顶部会出现「针对它」的几项
// （隐藏/切换着色/重算/移除），否则只有全局项。

import * as THREE from 'three';
import { state } from './state.js';
import { store } from './store.js';
import { status, fail } from './status.js';
import { hooks } from './hooks.js';
import { S } from '../view/scene.js';
import { frameCamera, setViewPreset, setProjection } from '../view/camera.js';
import { applyBackground } from '../view/environment.js';
import { addIso, removeIso, rebuildIso, refreshIsoMat } from '../view/isosurface.js';
import { exportPNG } from './export_png.js';
import { exportAnimationWebM, exportAnimationGIF, exportAnimationFrames } from './animation_export.js';
import { clearAll, openCurrentInNewPane, closePane } from './actions.js';
import { setShowMol } from './actions.js';
import { setSplit } from '../view/panes.js';
import { session } from './session.js';
import { listWriters, structureContext, writeStructure } from '../io/writers.js';
import { saveBlob, saveText } from '../io/save_blob.js';

/** 右键点到的等值面（用于弹出针对它的菜单项） */
export function pickIso(ev) {
  const el = S.renderer.domElement;
  const r = el.getBoundingClientRect();
  const p = new THREE.Vector2(
    ((ev.clientX - r.left) / r.width) * 2 - 1,
    -((ev.clientY - r.top) / r.height) * 2 + 1);
  S.raycaster.setFromCamera(p, S.camera);
  const meshes = store.isos.filter(e => e.mesh).map(e => e.mesh);
  const hit = S.raycaster.intersectObjects(meshes, false);
  if (!hit.length) return null;
  return store.isos.find(e => e.mesh === hit[0].object) || null;
}

/**
 * 导出当前结构（走 io/writers.js 的注册表）。
 * @param {string} id writer id
 */
export async function exportStructure(id) {
  const out = writeStructure(id);
  if (!out) { status('当前没有可导出的结构（先在「分子来源」里选一个有原子的文件）'); return; }
  const how = out.blob
    ? await saveBlob(out.blob, out.name, { [out.mime]: [out.name.slice(out.name.lastIndexOf('.'))] })
    : await saveText(out.text, out.name, out.mime);
  if (how === 'saved') status(`已保存 ${out.name}`);
  else if (how === 'downloaded') status(`已下载 ${out.name}`);
  else if (how === 'cancel') status('已取消导出');
  else status('导出失败：浏览器既不能写入所选文件，也不能触发下载');
}

export function showMenu(ev) {
  ev.preventDefault();
  const menu = document.getElementById('menu');
  menu.innerHTML = '';
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => {
      menu.style.display = 'none';
      Promise.resolve().then(fn).catch(e => fail(String((e && e.message) || e)));
    };
    menu.appendChild(b);
  };
  const head = t => { const d = document.createElement('div'); d.className = 'mh'; d.textContent = t; menu.appendChild(d); };
  const sep = () => { const d = document.createElement('div'); d.className = 'sep'; menu.appendChild(d); };

  // ---- 点中等值面时：针对它的操作 ----
  const e = pickIso(ev);
  if (e) {
    head(`等值面 #${e.id}`);
    add(e.visible ? '隐藏此等值面' : '显示此等值面', () => {
      e.visible = !e.visible;
      if (e.mesh) e.mesh.visible = e.visible;
      for (const m of (e.periodicClones || [])) m.visible = e.visible;
      hooks.refreshIsoCtrlUI(e);
    });
    add(`着色方式 → ${e.colorMode === 'data' ? '固定色' : '按格点数据着色'}`, () => {
      e.colorMode = e.colorMode === 'data' ? 'fixed' : 'data';
      refreshIsoMat(e); rebuildIso(e); hooks.refreshIsoCtrlUI(e);
    });
    add('重算（当前等值面值）', () => rebuildIso(e));
    add('✖ 移除此等值面', () => removeIso(e));
    sep();
  }

  // ---- 视图 ----
  head('视图');
  add('重新取景 Fit', () => frameCamera());
  add('视角：等轴', () => setViewPreset('iso'));
  add('视角：正面', () => setViewPreset('front'));
  add('视角：侧面', () => setViewPreset('side'));
  add('视角：俯视', () => setViewPreset('top'));
  add(`投影 → ${state.proj === 'ortho' ? '透视' : '正交'}`, () => setProjection(state.proj === 'ortho' ? 'persp' : 'ortho'));
  sep();

  // ---- 环境 ----
  head('环境');
  const nextBg = { solid: '渐变', gradient: '图片', image: '纯色' }[state.bgMode];
  add(`背景 → ${nextBg}`, () => {
    state.bgMode = { solid: 'gradient', gradient: 'image', image: 'solid' }[state.bgMode];
    applyBackground(); hooks.refreshEnvUI();
  });
  add('加载背景图片…', () => document.getElementById('bgfile').click());
  sep();

  // ---- 对象 ----
  head('对象');
  add(state.showMol ? '隐藏分子' : '显示分子', () => {
    setShowMol(!state.showMol);
    hooks.refreshMolUI();
  });
  add('＋ 添加等值面', () => addIso());
  sep();

  // ---- 子窗口（同一页面内的多视口，不是浏览器窗口）----
  head(`子窗口（共 ${session.panes.length} 个）`);
  add('＋ 载入文件…（新开子窗口）', () => { const el = document.getElementById('file'); if (el) el.click(); });
  add('＋ 导入为新帧…（当前帧下一帧）', () => { const el = document.getElementById('import'); if (el) el.click(); });
  add('＋ 插入到当前分子…（叠加显示）', () => { const el = document.getElementById('insert'); if (el) el.click(); });
  add('↗ 把当前分子放到新子窗口', () => openCurrentInNewPane());
  const LAYOUT_LABEL = { single: '单窗', lr: '横屏', tb: '竖屏', grid: '网格' };
  for (const m of ['single', 'lr', 'tb', 'grid']) {
    add(`${state.split === m ? '✓ ' : '　'}分屏：${LAYOUT_LABEL[m]}`, () => setSplit(m));
  }
  add(`${state.syncPanes ? '✓ ' : '　'}联动所有子窗口视角（顶栏「联动」开关）`, () => {
    state.syncPanes = !state.syncPanes;
    hooks.refreshSyncBtn();
    status(state.syncPanes
      ? '联动已开启：转 / 平移 / 缩放会同时作用于所有子窗口'
      : '联动已关闭：各子窗口恢复独立操作');
  });
  add(`✖ 关闭当前子窗口（${session.active ? session.active.name : '无'}）`, () => closePane());
  sep();

  // ---- 导出 ----
  head('导出');
  add('▶ Render PNG', () => exportPNG());
  add('▶ 录制 WebM（多帧）', () => exportAnimationWebM());
  add('▶ 导出 GIF（多帧）', () => exportAnimationGIF());
  add('▶ 导出 PNG 帧序列 ZIP（多帧）', () => exportAnimationFrames());
  // 导出结构：由 io/writers.js 注册表驱动，新增格式会自动出现在这里
  const ctx = structureContext();
  const ws = ctx ? listWriters(ctx) : [];
  for (const w of ws) add(`结构 → ${w.label}（${w.ext}）`, () => exportStructure(w.id));
  if (!ws.length) add('（没有可导出的结构）', () => {});
  sep();

  add('清除全部', () => clearAll());

  menu.style.display = 'block';
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  menu.style.left = Math.min(ev.clientX, window.innerWidth - mw - 8) + 'px';
  menu.style.top = Math.min(ev.clientY, window.innerHeight - mh - 8) + 'px';
}
