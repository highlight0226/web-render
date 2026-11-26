// export_ui.js -- 顶栏的「导出 ▾ / 输出 ▾」两个下拉按钮 + 输出参数弹窗
//
// 设计：
//   · 「导出」= 结构文件（走 io/writers.js 注册表，格式与「支持加载」对应），点一下直接存盘；
//   · 「输出」= 出图与动画渲染合并成一个入口：菜单只选**动作**，需要设参数的地方一律弹窗
//     （分辨率/格式/透明/范围/fps/步长），取消即放弃，不污染右侧面板。
// 与旧版的关系：v1.22.1 起右侧面板不再有「出图 Export」文件夹（位置回收给其他面板），
// 参数仍存在 state 上（res/pngAlpha/exportMode/exportFmt/exportQuality/anim*），
// 所以 app/export_png.js 与 app/animation_export.js 一行都不用改。

import { U } from './gui.js';
import { state } from '../app/state.js';
import { listWriters, structureContext } from '../io/writers.js';
import { exportStructure } from '../app/menu.js';
import { exportPNG } from '../app/export_png.js';
import { exportAnimationWebM, exportAnimationGIF, exportAnimationFrames } from '../app/animation_export.js';

const RES_OPTS = [800, 1200, 1600, 2000, 3000, 4000];
const ANIM_RES_OPTS = [320, 480, 640, 800, 1200];
const FMT_OPTS = [['png', 'PNG（带透明通道）'], ['jpeg', 'JPEG'], ['bmp', 'BMP'], ['tif', 'TIFF']];
let savedMultiExportMode = 'active';   // 分屏「输出范围」的上次选择，单窗打开弹窗不覆盖它
const MODE_OPTS = [
  ['active', '当前子窗口'],
  ['each', '逐个渲染各子窗口'],
  ['sheet', '所有子窗口合为一张图'],
];
const ANIM_ACTS = {
  webm: { title: '录制 WebM', run: () => exportAnimationWebM(), webmFps: true },
  gif: { title: '导出 GIF（循环）', run: () => exportAnimationGIF(), webmFps: false },
  frames: { title: '导出 PNG 帧序列（ZIP）', run: () => exportAnimationFrames(), webmFps: false },
};

const $ = id => document.getElementById(id);

/** 用一组 [value,label] 填满 <select>，并选中当前值 */
function fillSelect(sel, opts, cur) {
  sel.innerHTML = '';
  for (const [v, label] of opts) {
    const o = document.createElement('option');
    o.value = String(v); o.textContent = label;
    sel.appendChild(o);
  }
  sel.value = String(cur);
}

let built = false;

/** 构建两个下拉与弹窗（只调一次，在 bindUI 之后） */
export function buildExportUI() {
  if (built) return;
  built = true;

  const mask = $('dlgMask');
  const dlgImg = $('dlgImg');
  const dlgAnim = $('dlgAnim');

  const showDlg = which => {
    mask.classList.add('show');
    dlgImg.hidden = which !== 'img';
    dlgAnim.hidden = which !== 'anim';
  };
  const hideDlg = () => { mask.classList.remove('show'); };

  // ---------- 「导出」= 结构文件 ----------
  const expBtn = $('expBtn'), expMenu = $('expMenu');
  const fillExportMenu = () => {
    expMenu.innerHTML = '';
    const ctx = structureContext();
    const ws = ctx ? listWriters(ctx) : [];
    if (!ws.length) {
      const b = document.createElement('button');
      b.type = 'button'; b.disabled = true;
      b.innerHTML = '<b>没有可导出的结构</b><small>先在「分子来源」里选一个有原子的文件</small>';
      expMenu.appendChild(b);
      return;
    }
    for (const w of ws) {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<b>${w.label}</b><small>${w.ext} · 当前子窗口 + 当前帧</small>`;
      b.addEventListener('click', () => { expMenu.classList.remove('show'); exportStructure(w.id); });
      expMenu.appendChild(b);
    }
  };
  expBtn.addEventListener('click', e => {
    e.stopPropagation();
    const open = expMenu.classList.contains('show');
    expMenu.classList.remove('show');
    if (!open) { fillExportMenu(); expMenu.classList.add('show'); }
  });

  // ---------- 「输出」= 出图 + 动画 ----------
  const outBtn = $('outBtn'), outMenu = $('outMenu');
  const OUT_ACTS = [
    ['img', '渲染图片', '当前窗口 / 各子窗口 / 拼图；可选透明背景'],
    ['webm', '录制 WebM', '浏览器原生录制，用当前窗口分辨率'],
    ['gif', '导出 GIF', '256 色循环 GIF，可设尺寸与帧率'],
    ['frames', '导出 PNG 帧序列', '打包 ZIP，可交给 ffmpeg 合成 MP4'],
  ];
  for (const [id, label, desc] of OUT_ACTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<b>${label}</b><small>${desc}</small>`;
    b.addEventListener('click', () => {
      outMenu.classList.remove('show');
      if (id === 'img') openImg(); else openAnim(id);
    });
    outMenu.appendChild(b);
  }
  outBtn.addEventListener('click', e => {
    e.stopPropagation();
    const open = outMenu.classList.contains('show');
    outMenu.classList.toggle('show', !open);
  });

  // ---------- 图片弹窗 ----------
  fillSelect($('dRes'), RES_OPTS.map(v => [v, `${v} px`]), state.res);
  fillSelect($('dFmt'), FMT_OPTS, state.exportFmt);
  fillSelect($('dMode'), MODE_OPTS, state.exportMode);

  // 兼容旧回归/外部脚本：它们用 U.exportFmtCtrl.domElement.querySelector('select') 取选项数
  U.exportFmtCtrl = { domElement: $('dFmtWrap') };
  U.exportModeCtrl = { domElement: $('dModeWrap') };
  U.exportQualityCtrl = { domElement: $('dQualityRow') };

  const syncImgDialog = () => {
    $('dRes').value = String(state.res);
    $('dFmt').value = state.exportFmt;
    $('dMode').value = state.exportMode;
    $('dQuality').value = String(state.exportQuality);
    $('dAlpha').checked = !!state.pngAlpha;
    $('dQualityRow').style.display = (state.exportFmt === 'jpeg') ? '' : 'none';
    const single = state.split === 'single';
    $('dMode').disabled = single;               // 单窗没有"多窗口"可言
    if (single) {
      if (state.exportMode !== 'active') savedMultiExportMode = state.exportMode;
      state.exportMode = 'active'; $('dMode').value = 'active';
    } else {
      state.exportMode = savedMultiExportMode;
      $('dMode').value = savedMultiExportMode;
    }
  };
  const openImg = () => { syncImgDialog(); showDlg('img'); };

  $('dFmt').addEventListener('change', () => {
    state.exportFmt = $('dFmt').value;
    $('dQualityRow').style.display = (state.exportFmt === 'jpeg') ? '' : 'none';
  });
  $('dGo').addEventListener('click', () => {
    const single = state.split === 'single';
    state.res = Number($('dRes').value) || 1600;
    state.exportFmt = $('dFmt').value;
    if (!single) savedMultiExportMode = $('dMode').value;
    state.exportMode = $('dMode').value;
    state.exportQuality = Math.max(0.1, Math.min(1, Number($('dQuality').value) || 0.92));
    state.pngAlpha = $('dAlpha').checked;
    hideDlg();
    exportPNG();
  });

  // ---------- 动画弹窗 ----------
  fillSelect($('aRes'), ANIM_RES_OPTS.map(v => [v, `${v} px`]), state.animRes);
  let animKind = 'gif';

  const syncAnimDialog = () => {
    const a = ANIM_ACTS[animKind] || ANIM_ACTS.gif;
    $('aTitle').textContent = a.title;
    $('aRes').value = String(state.animRes);
    $('aFps').value = String(state.animFps);
    $('aWfps').value = String(state.animWebmFps);
    $('aStride').value = String(state.animStride);
    $('aWfpsRow').style.display = a.webmFps ? '' : 'none';   // WebM 用它自己的帧率
    $('aGo').textContent = a.webmFps ? '开始录制' : '开始导出';
  };
  const openAnim = kind => { animKind = kind; syncAnimDialog(); showDlg('anim'); };

  $('aGo').addEventListener('click', () => {
    state.animRes = Number($('aRes').value) || 640;
    state.animFps = Math.max(1, Math.min(60, Number($('aFps').value) || 12));
    state.animWebmFps = Math.max(1, Math.min(60, Number($('aWfps').value) || 24));
    state.animStride = Math.max(1, Math.min(20, Number($('aStride').value) || 1));
    const a = ANIM_ACTS[animKind] || ANIM_ACTS.gif;
    hideDlg();
    a.run();
  });

  // ---------- 关闭 ----------
  mask.addEventListener('click', e => {
    if (e.target === mask) hideDlg();           // 点遮罩空白处关闭
  });
  for (const b of mask.querySelectorAll('[data-close]')) b.addEventListener('click', hideDlg);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && mask.classList.contains('show')) { hideDlg(); e.stopPropagation(); }
  });

  // 点页面其它地方时收起下拉
  document.addEventListener('click', () => {
    expMenu.classList.remove('show');
    outMenu.classList.remove('show');
  });
}
