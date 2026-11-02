// tabs.js -- 顶部「子窗口标签栏」+ 分屏下拉 + 联动开关
//
// 位置在「载入文件 / 导入分子」两个按钮右边（见 index.html 的 #tabs / #layoutBtns）。
// 每个标签 = 一个子窗口；标签上的 ✖ 关闭该子窗口（连同它载入的分子一起删掉）。
//
// 分屏用**下拉菜单**（单窗 / 横屏 / 竖屏 / 网格）而不是一排按钮；
// 联动是一个**勾选框样式**的开关，和分屏下拉做成不同外观，状态（开/关）一眼可辨。
//
// 这一层只做 DOM：点击 → 调 view/panes.js 的 setActive / app/actions.js 的 closePane。
// 数据变了要重画时，由 panes.js 通过 hooks.refreshTabs() 反过来叫这里（避免循环 import）。

import { session } from '../app/session.js';
import { state } from '../app/state.js';
import { hooks } from '../app/hooks.js';
import { status } from '../app/status.js';
import { S, syncOn } from '../view/scene.js';
import { setActive, setSplit, currentRects } from '../view/panes.js';
import { closePane } from '../app/actions.js';

// 分屏下拉选项（与 app/session.js 的 rectsOf 模式键一一对应）
const SPLITS = [
  ['single', '单窗'],
  ['lr', '横屏'],
  ['tb', '竖屏'],
  ['grid', '网格'],
];

/** 装配标签栏（只调一次） */
export function buildTabs() {
  renderTabs();
  bindSplitSelect();
  hooks.refreshTabs = renderTabs;
  hooks.refreshSyncBtn = renderSyncButton;   // 菜单切了联动后由 app/ 反过来叫它更新外观
  // 窗口尺寸变了 → 各块子窗口的位置/大小都变 → 高亮框要跟着挪
  window.addEventListener('resize', updateFocusBox);
}

/**
 * 分屏模式下，给「当前子窗口」套一个高亮边框（单窗模式不需要）。
 * 位置按 panes.currentRects() 的矩形换算成视口坐标。
 */
export function updateFocusBox() {
  const el = document.getElementById('paneFocus');
  if (!el) return;
  if (state.split === 'single' || !session.active || session.panes.length < 2) {
    el.style.display = 'none';
    return;
  }
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas) { el.style.display = 'none'; return; }
  const r = currentRects().find(x => x.pane === session.active);
  if (!r) { el.style.display = 'none'; return; }
  const b = canvas.getBoundingClientRect();
  el.style.display = 'block';
  el.style.left = (b.left + r.x) + 'px';
  el.style.top = (b.top + (b.height - (r.y + r.h))) + 'px';
  el.style.width = r.w + 'px';
  el.style.height = r.h + 'px';
}

/** 重画标签栏（子窗口增删/改名/切换后调用） */
export function renderTabs() {
  const box = document.getElementById('tabs');
  if (!box) return;
  box.innerHTML = '';

  for (let i = 0; i < session.panes.length; i++) {
    const p = session.panes[i];
    const tab = document.createElement('div');
    tab.className = 'tab' + (p === session.active ? ' active' : '');
    tab.title = `${p.name}　（子窗口 ${i + 1}／${session.panes.length}`
      + `；${p.cubes.length} 个文件，${p.isos.length} 个等值面）`;

    const nm = document.createElement('span');
    nm.className = 'tname';
    nm.textContent = p.name;
    tab.appendChild(nm);

    const x = document.createElement('button');
    x.className = 'tclose';
    x.type = 'button';
    x.textContent = '✖';
    x.title = `关闭「${p.name}」子窗口（连同它载入的文件一起删除）`;
    x.addEventListener('click', (e) => {
      e.stopPropagation();          // 别触发标签本体的「切换」点击
      closePane(p);
    });
    tab.appendChild(x);

    tab.addEventListener('click', () => setActive(p));
    box.appendChild(tab);
  }

  // 空状态提示（一启动就有一个空子窗口，正常见不到；全关掉后才会出现）
  if (!session.panes.length) {
    const hint = document.createElement('div');
    hint.className = 'tabhint';
    hint.textContent = '（没有子窗口）';
    box.appendChild(hint);
  }

  syncSplitSelect();
  renderSyncButton();
  updateFocusBox();
}

/** 把当前分屏模式同步到下拉框（菜单/程序切了分屏时，下拉框要跟着变） */
export function syncSplitSelect() {
  const sel = document.getElementById('splitSel');
  if (sel) sel.value = state.split;
}

/**
 * 「联动」开关外观：常开（state.syncPanes）时点亮，并用勾选框表示「已选中」。
 * 它和分屏下拉做成不同样式（勾选框而非下拉），状态一眼可辨。
 */
export function renderSyncButton() {
  const b = document.getElementById('syncBtn');
  if (!b) return;
  const on = syncOn();
  b.classList.toggle('on', on);
  b.title = on
    ? '联动已开启：转动 / 平移 / 缩放（以及拖左下角坐标轴）会同时作用于所有子窗口。\n点击关闭。'
    : '联动：点击开启 —— 转动 / 平移 / 缩放会同时作用于所有子窗口。\n'
      + '各子窗口按自己的取景半径等比跟随，大小不同的分子不会互相「带偏」。';
}

/**
 * 绑定分屏下拉 + 联动开关（只调一次）。
 * 分屏用 <select> 下拉；联动用勾选框式按钮 —— 两者外观明显不同。
 */
function bindSplitSelect() {
  const box = document.getElementById('layoutBtns');
  if (!box) return;
  box.innerHTML = '';

  // 分屏下拉：单窗 / 横屏 / 竖屏 / 网格
  const sel = document.createElement('select');
  sel.id = 'splitSel';
  sel.title = '分屏布局：单窗（只显示当前子窗口）/ 横屏（所有窗口横向一排）/ 竖屏（竖向一列）/ 网格（自动 ≈ 正方形）';
  for (const [mode, label] of SPLITS) {
    const o = document.createElement('option');
    o.value = mode; o.textContent = label;
    sel.appendChild(o);
  }
  sel.value = state.split;
  sel.addEventListener('change', () => setSplit(sel.value));
  box.appendChild(sel);

  // 联动开关（勾选框式，和分屏下拉区分）
  const s = document.createElement('button');
  s.type = 'button';
  s.id = 'syncBtn';
  s.className = 'toggle';
  s.innerHTML = '<span class="box"></span><span class="lbl">联动</span>';
  s.style.marginLeft = '6px';
  s.addEventListener('click', () => {
    state.syncPanes = !state.syncPanes;
    renderSyncButton();
    status(state.syncPanes
      ? '联动已开启：所有子窗口一起转 / 平移 / 缩放（再点一下关闭）'
      : '联动已关闭：各子窗口恢复独立操作');
  });
  box.appendChild(s);

  syncSplitSelect();
  renderSyncButton();
}
