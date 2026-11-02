// bindings.js -- DOM 事件绑定（拖放 / 文件按钮 / 右键菜单 / 快捷键 r t s a / 坐标轴导航器）
//
// 只做「把事件接到动作上」，不含业务逻辑。

import { S, applyHeldKey } from '../view/scene.js';
import { loadFiles, importFiles } from './actions.js';
import { loadBgImage } from '../view/environment.js';
import { showMenu } from './menu.js';
import { status } from './status.js';
import { hitTest, setHover } from '../view/gizmo.js';
import { orbitBy, setViewAxis } from '../view/camera.js';

let heldKey = null;

/**
 * r=旋转 / t=平移 / s=缩放：按住时临时改写左键行为。
 * ⚠ 要改**所有子窗口**的控制器 —— 只改活动那个的话，切到别的子窗口后按键就不生效了。
 */
export function setHeldKey(k) {
  heldKey = k;
  applyHeldKey(k || null);
  status(k ? `左键临时改为「${({ r:'旋转', t:'平移', s:'缩放' })[k]}」(${k.toUpperCase()})` : '左键恢复为旋转');
}

/** 键盘：按住 r/t/s 临时改左键模式（输入框里打字时不触发）。联动不再绑定快捷键，改用顶栏「联动」按钮。 */
export function bindKeys() {
  const typing = e => {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  };
  window.addEventListener('keydown', e => {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'r' || k === 't' || k === 's') setHeldKey(k);
  });
  window.addEventListener('keyup', e => {
    const k = (e.key || '').toLowerCase();
    if (heldKey && k === heldKey) setHeldKey(null);
  });
  window.addEventListener('blur', () => setHeldKey(null));
}

/** 文件输入 / 背景图片 / 右键菜单 / 拖放 */
export function bindUI() {
  // 「载入文件」= 新开一个子窗口（当前子窗口的内容保持原样）
  document.getElementById('file').addEventListener('change', e => {
    loadFiles(e.target.files);
    e.target.value = '';
  });
  // 「导入分子」= 并入**当前**子窗口（newPane:false），两个结构会同时显示
  const imp = document.getElementById('import');
  if (imp) imp.addEventListener('change', e => {
    importFiles(e.target.files);
    e.target.value = '';
  });
  document.getElementById('bgfile').addEventListener('change', e => {
    if (e.target.files && e.target.files[0]) loadBgImage(e.target.files[0]);
    e.target.value = '';
  });

  // 右键 → 选项菜单（OrbitControls 的 RIGHT 已置空，不会同时转视角）
  S.renderer.domElement.addEventListener('contextmenu', showMenu);

  document.addEventListener('pointerdown', e => {
    const menu = document.getElementById('menu');
    if (menu.style.display === 'block' && !menu.contains(e.target)) menu.style.display = 'none';
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') document.getElementById('menu').style.display = 'none';
  });

  const stop = ev => { ev.preventDefault(); ev.stopPropagation(); };
  document.addEventListener('dragover', stop);
  document.addEventListener('drop', e => {
    stop(e);
    if (e.dataTransfer && e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
  });
}

/** 供外部（如右键菜单）读取当前修饰键状态 */
export function getHeldKey() { return heldKey; }

/** 便捷：让页面上的隐藏 input 弹选择框 */
export function pickBgImage() {
  const el = document.getElementById('bgfile');
  if (el) el.click();
}

// ---------------------------------------------------------------- 坐标轴导航器（Blender 风格）
//
// 交互约定：
//   · 在 widget 内**拖动** → 转视角（turntable，和主视口左键同手感）
//   · widget 内**点击**轴球/轴环 → 视角对齐到该轴
//   · widget 外 → 完全不拦截，OrbitControls 照常工作
//
// ⚠ 为什么监听在 window 的**捕获阶段**：
//   OrbitControls 把 pointerdown 绑在 canvas 上。窗口捕获阶段先于目标元素触发，
//   在这里 stopPropagation() 就轮到不了 canvas —— 否则拖 gizmo 会同时触发 OrbitControls 旋转，
//   两套逻辑叠加会出现「转得飞快 + 抖动」。比 controls.enabled=false 更可靠（后者要猜时序）。

/** gizmo 拖动状态（模块级单例，同一时刻只可能有一个拖动） */
let gdrag = null;

/** 绑定 gizmo 的鼠标交互（需在 initScene 之后调用，只调一次） */
export function bindGizmoNav() {
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas || bindGizmoNav.done) return;
  bindGizmoNav.done = true;

  const onDown = e => {
    if (e.button !== 0 || gdrag) return;
    const hit = hitTest(e.clientX, e.clientY, canvas);
    if (!hit.inWidget) return;                 // 不在 widget 上 → 放行给 OrbitControls
    e.preventDefault();
    e.stopPropagation();                       // 抢在 OrbitControls 的 pointerdown 之前
    gdrag = { x0: e.clientX, y0: e.clientY, xl: e.clientX, yl: e.clientY, moved: false, handle: hit.handle };
    if (S.controls) S.controls.enabled = false;
    canvas.style.cursor = 'grabbing';
    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragUp, true);
    window.addEventListener('pointercancel', onDragUp, true);
  };

  const onDragMove = e => {
    if (!gdrag) return;
    e.preventDefault();
    e.stopPropagation();
    const dx = e.clientX - gdrag.xl, dy = e.clientY - gdrag.yl;
    gdrag.xl = e.clientX; gdrag.yl = e.clientY;
    // 4 px 死区：区分「点击对齐」与「拖动旋转」，避免手抖把点击变成微小旋转
    if (!gdrag.moved && Math.hypot(e.clientX - gdrag.x0, e.clientY - gdrag.y0) > 4) {
      gdrag.moved = true;
      setHover(null);
      if (gdrag.handle) status('拖动坐标轴旋转视角');
    }
    if (gdrag.moved) orbitBy(dx, dy);
  };

  const onDragUp = () => {
    if (!gdrag) return;
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragUp, true);
    window.removeEventListener('pointercancel', onDragUp, true);
    if (S.controls) S.controls.enabled = true;
    canvas.style.cursor = '';
    const clickHandle = (!gdrag.moved && gdrag.handle) ? gdrag.handle : null;
    gdrag = null;
    setHover(null);
    if (clickHandle) setViewAxis(clickHandle.axis, clickHandle.sign);   // 点轴球 → 对齐
  };

  // 悬停反馈（不在拖动中才更新，避免拖动时高亮乱跳）
  canvas.addEventListener('pointermove', e => {
    if (gdrag) return;
    const hit = hitTest(e.clientX, e.clientY, canvas);
    setHover(hit.handle);
    canvas.style.cursor = hit.inWidget ? 'grab' : '';
  });
  canvas.addEventListener('pointerleave', () => {
    if (gdrag) return;
    setHover(null);
    canvas.style.cursor = '';
  });

  window.addEventListener('pointerdown', onDown, true);
}
