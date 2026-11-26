// export_png.js -- 出图（多种格式 + 分屏模式）
//
// 关键点：
//   1) 文件名与「另存为」句柄必须在**用户手势的同一个 task** 里拿到（先算名字 → 立刻 picker），
//      然后再去做高分辨率渲染。反过来（先渲染再 picker）会因为 transient activation 失效而抛 SecurityError。
//   2) 渲染尺寸改成正方形 res×res：正交相机把视锥改成 ±H，透视相机只改 aspect=1。
//   3) 透明背景：renderPaneFull({transparent:true}) 跳过背景层 + 清屏 alpha=0。
//   4) 出图范围（state.exportMode）：
//        · active（默认）= 只出当前活动子窗口（论文常用，不带别人）。
//        · each（仅分屏生效）= 每个有数据的子窗口各渲染一张、分别下载。
//        · sheet（仅分屏生效）= 把整个分屏布局（横屏/竖屏/网格）渲染成**一张**拼合图。
//   5) 图片格式（state.exportFmt）：png / jpeg / bmp / tif（见 io/image_codec.js）。

import * as THREE from 'three';
import { state } from './state.js';
import { store } from './store.js';
import { session } from './session.js';
import { status, fail, showBusy, hideBusy, busyYield } from './status.js';
import { S, renderPaneFull, renderAll } from '../view/scene.js';
import { pickSaveHandle, writeBlobToDisk, downloadBlob } from '../io/save_blob.js';
import { canvasToBlob, extOf, mimeOf } from '../io/image_codec.js';

/** 文件名前缀（当前活动子窗口的来源文件名，去扩展名） */
function baseName() {
  const pane = session.active;
  return (pane && store.cubes[state.molCube])
    ? store.cubes[state.molCube].name.replace(/\.[^.]+$/, '')
    : 'render';
}

/**
 * 把**单个子窗口**画成正方形并编码为指定格式（不改变全局 scene/分屏，仅临时改该相机视锥与画布尺寸）。
 * @returns {Promise<Blob|null>}
 */
async function snapshotPane(pane, res, alpha, fmt, q) {
  const { renderer } = S;
  if (!renderer || !pane) return null;
  const cam = pane.camera;
  const ortho = !!cam.isOrthographicCamera;
  const saved = ortho
    ? { l: cam.left, r: cam.right, t: cam.top, b: cam.bottom }
    : { a: cam.aspect };
  const oldPR = renderer.getPixelRatio();
  const oldSize = renderer.getSize(new THREE.Vector2());
  let blob = null;
  try {
    // 输出方形图：正交把视锥改成 ±H，透视只改宽高比
    if (ortho) { cam.left = -pane.H; cam.right = pane.H; cam.top = pane.H; cam.bottom = -pane.H; }
    else { cam.aspect = 1; }
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(1);
    renderer.setSize(res, res, false);
    renderPaneFull(pane, { transparent: alpha });
    blob = await canvasToBlob(renderer.domElement, fmt, q);
  } finally {
    // 即使编码失败也必须恢复现场（相机 / 像素比 / 尺寸）
    if (ortho) { cam.left = saved.l; cam.right = saved.r; cam.top = saved.t; cam.bottom = saved.b; }
    else { cam.aspect = saved.a; }
    cam.updateProjectionMatrix();
    renderer.setPixelRatio(oldPR);
    renderer.setSize(oldSize.x, oldSize.y, false);
    renderAll();
  }
  return blob;
}

/** 当前子窗口 → 单张图（默认行为，等价于旧版「Render PNG」） */
async function exportActive(sink, res, alpha, fmt, q, base) {
  const name = `${base}_${state.proj}_${res}${alpha ? '_alpha' : ''}${extOf(fmt)}`;
  const pick = sink ? { kind: 'none' } : await pickSaveHandle(name, { [mimeOf(fmt)]: [extOf(fmt)] });
  if (pick.kind === 'cancel') { status('已取消导出'); return null; }
  showBusy('导出图片…');
  await busyYield();                              // 先让旋转圈刷出来，再跑高分辨率渲染
  try {
    const blob = await snapshotPane(session.active, res, alpha, fmt, q);
    if (!blob) { fail('渲染失败：画布过大或显存不足，请把「分辨率」调小后重试'); return null; }
    if (sink) { sink(blob); return blob; }
    const how = await writeBlobToDisk(pick, blob, name);
    const tag = `${res}×${res} ${fmt.toUpperCase()}${alpha ? '，透明背景' : ''}`;
    if (how === 'saved') status(`已保存 ${name}（${tag}）`);
    else if (how === 'downloaded') status(`已下载 ${name}（${tag}）　若没看到文件，请检查浏览器「下载」或允许弹出保存对话框`);
    else if (how === 'cancel') status('已取消保存');
    else fail('导出失败：既无法写入所选文件，也无法触发下载（可能被浏览器的沙箱/弹窗策略拦截）');
    return blob;
  } finally {
    hideBusy();
  }
}

/** 所有子窗口拼成一张图（沿用当前分屏布局；隐藏坐标轴导航器）
 * ⚠ 关键点：输出**保持当前窗口的宽高比**（长边 = res），而不是强制正方形。
 *   若强制正方形，分屏（尤其横屏/竖屏）的每块会变成「很窄很高」或「很宽很扁」，内容被等比缩小、
 *   上下（或左右）留大片空白，且与屏幕上看到的「比例」不一致。保持宽高比后，每块的子窗口比例与屏幕
 *   完全一致，分子大小不变、无留白。 */
async function exportSheet(sink, res, alpha, fmt, q, base) {
  const name = `${base}_sheet_${res}${alpha ? '_alpha' : ''}${extOf(fmt)}`;
  const pick = sink ? { kind: 'none' } : await pickSaveHandle(name, { [mimeOf(fmt)]: [extOf(fmt)] });
  if (pick.kind === 'cancel') { status('已取消导出'); return null; }
  showBusy('导出拼合图…');
  await busyYield();
  try {
    const { renderer } = S;
    if (!renderer) { fail('还没有可导出的子窗口'); return null; }
    // 源宽高比 = 当前画布（窗口）的布局比例；拼图按它缩放，长边 = res
    const el = renderer.domElement;
    const srcW = el.clientWidth || window.innerWidth;
    const srcH = el.clientHeight || window.innerHeight;
    const a = srcW / Math.max(1, srcH);
    let outW, outH;
    if (a >= 1) { outW = res; outH = Math.max(1, Math.round(res / a)); }
    else { outH = res; outW = Math.max(1, Math.round(res * a)); }
    const oldPR = renderer.getPixelRatio();
    const oldSize = renderer.getSize(new THREE.Vector2());
    let blob = null;
    try {
      renderer.setPixelRatio(1);
      renderer.setSize(outW, outH, false);
      renderAll({ hideGizmo: true });               // 按 outW×outH 把各子窗口铺进去（refitAll 写各自视锥）
      blob = await canvasToBlob(renderer.domElement, fmt, q);
    } finally {
      renderer.setPixelRatio(oldPR);
      renderer.setSize(oldSize.x, oldSize.y, false);
      renderAll();                                  // 恢复显示尺寸与分屏
    }
    if (!blob) { fail('渲染失败：画布过大或显存不足，请把「分辨率」调小后重试'); return null; }
    if (sink) { sink(blob); return blob; }
    const how = await writeBlobToDisk(pick, blob, name);
    const tag = `${outW}×${outH} ${fmt.toUpperCase()}（全部分屏拼合，保持窗口比例）`;
    if (how === 'saved') status(`已保存 ${name}（${tag}）`);
    else if (how === 'downloaded') status(`已下载 ${name}（${tag}）`);
    else if (how === 'cancel') status('已取消保存');
    else fail('导出失败：既无法写入所选文件，也无法触发下载');
    return blob;
  } finally {
    hideBusy();
  }
}

/** 每个有数据的子窗口各渲染一张（分别下载；无法反复弹 picker，故走下载） */
async function exportEach(res, alpha, fmt, q, base) {
  const panesWithData = session.panes.filter(p => p.cubes.length);
  if (!panesWithData.length) { fail('没有可导出的子窗口'); return null; }
  showBusy('逐个渲染子窗口…');
  await busyYield();
  try {
    const n = panesWithData.length;
    let ok = 0;
    for (let i = 0; i < n; i++) {
      const p = panesWithData[i];
      const blob = await snapshotPane(p, res, alpha, fmt, q);
      if (!blob) continue;
      const nm = `${base}_p${i + 1}of${n}_${p.name}_${res}${extOf(fmt)}`;
      if (downloadBlob(blob, nm)) ok++;
    }
    status(`已逐个导出 ${ok}/${n} 个子窗口（${fmt.toUpperCase()}，文件名带 _pNofM）`);
    return null;
  } finally {
    hideBusy();
  }
}

/**
 * 导出图片。
 * @param {(blob:Blob)=>void} [sink] 传入则只把 blob 交给它、不落盘（自检 / 测试用；仅 'active'/'sheet' 会回调）
 * @returns {Promise<Blob|null>}
 */
export async function exportPNG(sink) {
  const res = state.res;
  const alpha = !!state.pngAlpha;
  const fmt = state.exportFmt || 'png';
  const q = (fmt === 'jpeg') ? (state.exportQuality ?? 0.92) : undefined;
  const base = baseName();
  // single 模式没有「多窗口」可言 → 一律按 'active' 出当前子窗口
  const mode = (state.split === 'single') ? 'active' : state.exportMode;

  if (mode === 'sheet') return await exportSheet(sink, res, alpha, fmt, q, base);
  if (mode === 'each') return await exportEach(res, alpha, fmt, q, base);
  return await exportActive(sink, res, alpha, fmt, q, base);
}
