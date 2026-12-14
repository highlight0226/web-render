// bindings.js -- DOM 事件绑定（拖放 / 文件按钮 / 右键菜单 / 快捷键 r t s a / 坐标轴导航器）
//
// 只做「把事件接到动作上」，不含业务逻辑。

import { S, applyHeldKey, syncOrbitAxis } from '../view/scene.js';
import { loadFiles, importFiles } from './actions.js';
import { loadBgImage } from '../view/environment.js';
import { showMenu } from './menu.js';
import { status } from './status.js';
import { hitTest, setHover } from '../view/gizmo.js';
import { orbitBy, setViewAxis } from '../view/camera.js';
import { rotateByDrag } from '../view/arcball.js';
import { isPointInOverlay, overlayHost } from '../view/panes.js';
import { session } from './session.js';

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
  // 三个语义各自一个隐藏 input（避免共享「当前模式」状态，右键菜单也能直接 .click()）
  //   #file   = 载入：新开子窗口（原行为，不变）
  //   #import = 导入：作为新帧（插到当前帧的下一帧）
  //   #insert = 插入：并入当前子窗口，与已有分子叠加显示
  const bindPick = (id, mode) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', async e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';                    // 同一文件可再次选择
      if (!files.length) return;
      if (mode === 'load') await loadFiles(files);
      else await importFiles(files, { addAs: mode === 'merge' ? 'merge' : 'frames' });
    });
  };
  bindPick('file', 'load');
  bindPick('import', 'frames');
  bindPick('insert', 'merge');

  // 顶栏下拉按钮：选中一项 → 点开对应的隐藏 input
  const addBtn = document.getElementById('addBtn');
  const addMenu = document.getElementById('addMenu');
  if (addBtn && addMenu) {
    addBtn.addEventListener('click', e => {
      e.stopPropagation();
      addMenu.classList.toggle('show');
    });
    addMenu.addEventListener('click', e => {
      const item = e.target.closest('[data-act]');
      if (!item) return;
      e.stopPropagation();
      addMenu.classList.remove('show');
      const el = document.getElementById(item.dataset.act === 'load' ? 'file'
        : item.dataset.act === 'insert' ? 'insert' : 'import');
      if (el) el.click();
    });
  }
  document.getElementById('bgfile').addEventListener('change', e => {
    if (e.target.files && e.target.files[0]) loadBgImage(e.target.files[0]);
    e.target.value = '';
  });

  // 右键 → 应用自己的选项菜单（OrbitControls 的 RIGHT 已置空，不会同时转视角）。
  // 画布上的 contextmenu 仍交给 showMenu；其它区域/默认浏览器右键菜单一律抑制，
  // 避免与浏览器鼠标手势/原生菜单叠加。
  S.renderer.domElement.addEventListener('contextmenu', showMenu);
  window.addEventListener('contextmenu', e => { e.preventDefault(); }, true);
  // 右键按下也阻止默认动作，避免浏览器把“按住右键拖动”解释成鼠标手势/前进后退。
  // 只拦右键，不影响左键旋转/选择；contextmenu 仍会触发画布上的 showMenu。
  window.addEventListener('mousedown', e => { if (e.button === 2) e.preventDefault(); }, true);
  window.addEventListener('auxclick', e => { if (e.button === 2) e.preventDefault(); });

  document.addEventListener('pointerdown', e => {
    const menu = document.getElementById('menu');
    if (menu.style.display === 'block' && !menu.contains(e.target)) menu.style.display = 'none';
    const addMenu = document.getElementById('addMenu');
    if (addMenu && addMenu.classList.contains('show') && !addMenu.contains(e.target)
        && e.target.id !== 'addBtn') addMenu.classList.remove('show');
  }, true);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      document.getElementById('menu').style.display = 'none';
      const addMenu = document.getElementById('addMenu');
      if (addMenu) addMenu.classList.remove('show');
    }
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
/** 轨迹球拖动状态（左键在空白处拖动 → PyMOL 式任意翻滚） */
let adrag = null;

/** 绑定 gizmo 的鼠标交互（需在 initScene 之后调用，只调一次） */
export function bindGizmoNav() {
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas || bindGizmoNav.done) return;
  bindGizmoNav.done = true;

  const onDown = e => {
    if (e.button !== 0 || gdrag || adrag) return;
    // ⚠ 轨迹球监听在 window 捕获阶段，UI 控件上的按下也会先到这里。
    //   不排除的话，拖右侧面板（或弹窗）里的滑块会同时把分子转起来。
    if (e.target && e.target.closest && e.target.closest(
      '.lil-gui, #dlgMask, #menu, #bar, .ddMenu, input, select, textarea, button')) return;
    const hit = hitTest(e.clientX, e.clientY, canvas);
    if (!hit.inWidget) {
      // 空白处左键拖动 → 轨迹球（PyMOL 的 virtual trackball）。
      // 按**指针所在区域**选相机：倒空间小窗内转小窗、其余转当前分子视图 —— 两者必须独立，
      // 否则在小窗里拖会把分子一起转了。
      let cam = null, tgt = null, who = null;
      if (isPointInOverlay(e.clientX, e.clientY)) {
        // 小窗机位按子窗口独立：用**指针命中的那一块**自己的相机（各转各的，互不联动）
        const v = overlayHost() && overlayHost().bzView;
        // 二维 BZ 锁死俯视（平面内转动由 panes.js 的 planarDrag 负责）→ 不接管
        if (!v || !v.camera || v.planar2D) return;
        cam = v.camera;
        tgt = v.center || (v.controls && v.controls.target);
        who = v;
      } else {
        const pane = session.active;
        if (!pane || !pane.camera) return;
        cam = pane.camera;
        tgt = (pane.controls && pane.controls.target) || S.center;
        who = pane;
      }
      if (!cam || !tgt) return;
      adrag = { xl: e.clientX, yl: e.clientY, cam, tgt, who };
      canvas.style.cursor = 'grabbing';
      window.addEventListener('pointermove', onArcMove, true);
      window.addEventListener('pointerup', onArcUp, true);
      window.addEventListener('pointercancel', onArcUp, true);
      return;
    }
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

  const onArcMove = e => {
    if (!adrag) return;
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const dx = e.clientX - adrag.xl, dy = e.clientY - adrag.yl;
    adrag.xl = e.clientX; adrag.yl = e.clientY;
    if (rotateByDrag(adrag.cam, adrag.tgt, dx, dy, r.height)) {
      syncOrbitAxis(adrag.who);     // up 变了 → OrbitControls 的旋转极轴跟着复位（pan 方向才对）
    }
  };

  const onArcUp = () => {
    if (!adrag) return;
    window.removeEventListener('pointermove', onArcMove, true);
    window.removeEventListener('pointerup', onArcUp, true);
    window.removeEventListener('pointercancel', onArcUp, true);
    canvas.style.cursor = '';
    adrag = null;
  };

  // 悬停反馈（不在拖动中才更新，避免拖动时高亮乱跳）
  canvas.addEventListener('pointermove', e => {
    if (gdrag || adrag) return;
    const hit = hitTest(e.clientX, e.clientY, canvas);
    setHover(hit.handle);
    canvas.style.cursor = hit.inWidget ? 'grab' : '';
  });
  canvas.addEventListener('pointerleave', () => {
    if (gdrag || adrag) return;
    setHover(null);
    canvas.style.cursor = '';
  });

  window.addEventListener('pointerdown', onDown, true);
}
