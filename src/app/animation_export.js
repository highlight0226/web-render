// animation_export.js -- 多帧动画导出（WebM 录制 / GIF / PNG 帧序列 ZIP）
//
// 帧系统本身不动：这里只按当前帧序 gotoFrame → 取画面 → 编码。
// 三种产物的取舍见 docs/ROADMAP.md：
//   · WebM  浏览器原生 MediaRecorder，质量好、无依赖；
//   · GIF   内置 GIF89a 编码器，方便直接分享，颜色 256 色；
//   · ZIP   逐帧 PNG（store 打包），给 ffmpeg 做 MP4/H.264 或高质 GIF。
//
// 所有 save handle 都在函数开头（用户手势同一 task）拿，拿到后才开始耗时渲染。

import { state } from './state.js';
import { store } from './store.js';
import { session } from './session.js';
import { status, fail, showBusy, hideBusy, busyYield } from './status.js';
import { S } from '../view/scene.js';
import { exportPNG } from './export_png.js';
import { gotoFrame } from './actions.js';
import { frameCount, frameLabel } from '../geom/frames.js';
import { pickSaveHandle, writeBlobToDisk } from '../io/save_blob.js';
import { encodeGIFAsync } from '../io/gif_encoder.js';
import { createZip } from '../io/zip_writer.js';

const MAX_FRAMES = 600;

function baseName() {
  const c = store.cubes[state.molCube];
  const p = session.active;
  return (c && p) ? c.name.replace(/\.[^.]+$/, '') : 'animation';
}

/** 当前分子按步长抽出的帧序号；显式暴露给自检/调试 */
export function animationFrames() {
  const c = store.cubes[state.molCube];
  const n = frameCount(c);
  if (n < 2) return [];
  const stride = Math.max(1, Math.floor(Number(state.animStride) || 1));
  const list = [];
  for (let i = 0; i < n; i += stride) list.push(i);
  if (list.length > MAX_FRAMES) {
    throw new Error(`待导出 ${list.length} 帧，超过上限 ${MAX_FRAMES}；请把「抽帧步长」调大`);
  }
  return list;
}

function nextPaint() {
  return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

function sleep(ms) {
  return ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve();
}

function pickWebMMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const t of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
    if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
  }
  return 'video/webm';
}

async function decodeBlobToRGBA(blob, size) {
  let bmp;
  if (typeof createImageBitmap === 'function') bmp = await createImageBitmap(blob);
  else {
    const url = URL.createObjectURL(blob);
    bmp = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
    URL.revokeObjectURL(url);
  }
  const cv = document.createElement('canvas');
  cv.width = size; cv.height = size;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = state.bg || '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bmp, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  if (bmp.close) bmp.close();
  return data;
}

/** 切到指定帧并拿到一张快照 Blob（不改变用户的出图设置） */
async function frameBlob(i, size, alpha) {
  const saved = { res: state.res, fmt: state.exportFmt, mode: state.exportMode, pngAlpha: state.pngAlpha };
  state.res = size;
  state.exportFmt = 'png';
  state.exportMode = 'active';
  state.pngAlpha = alpha;
  try {
    gotoFrame(i, { force: true });
    let blob = null;
    await exportPNG(b => { blob = b; });
    return blob;
  } finally {
    state.res = saved.res;
    state.exportFmt = saved.fmt;
    state.exportMode = saved.mode;
    state.pngAlpha = saved.pngAlpha;
  }
}

function restoreFrame(i) {
  gotoFrame(i, { force: true });
}

// ---------------------------------------------------------------- WebM
/** 录制当前画布为 WebM（浏览器原生，不需要 ffmpeg） */
export async function exportAnimationWebM(sink) {
  const list = animationFrames();
  if (!list.length) { fail('当前分子没有多帧（至少 2 帧才能录制动画）'); return null; }
  const mime = pickWebMMime();
  if (!mime || typeof MediaRecorder === 'undefined') {
    fail('当前浏览器不支持 MediaRecorder 录制 WebM，请改用「导出 GIF」或「导出 PNG 帧序列」');
    return null;
  }
  const canvas = S.renderer && S.renderer.domElement;
  if (!canvas || !canvas.captureStream) { fail('当前画布不支持 captureStream，无法录制'); return null; }

  const fps = Math.max(1, Math.floor(Number(state.animWebmFps) || 24));
  const name = `${baseName()}_anim_${fps}fps.webm`;
  const pick = sink ? { kind: 'none' } : await pickSaveHandle(name, { 'video/webm': ['.webm'] });
  if (pick.kind === 'cancel') { status('已取消录制'); return null; }

  const oldFrame = state.frameIndex;
  const stream = canvas.captureStream(fps);
  const chunks = [];
  let recorder;
  try { recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8000000 }); }
  catch (e) { stream.getTracks().forEach(t => t.stop()); fail(`无法创建录制器：${e.message}`); return null; }
  recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const done = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = ev => reject(ev.error || new Error('录制失败'));
  });

  showBusy(`录制 WebM（${list.length} 帧）…`);
  await busyYield();
  try {
    recorder.start(200);
    const per = 1000 / fps;
    for (let k = 0; k < list.length; k++) {
      const t0 = performance.now();
      gotoFrame(list[k], { force: true });
      await nextPaint();
      await sleep(per - (performance.now() - t0));
      if (k % 20 === 0) status(`录制中… ${k + 1}/${list.length}`);
    }
    recorder.stop();
    await done;
  } catch (e) {
    try { recorder.stop(); } catch { /* ignore */ }
    fail(`录制失败：${e && e.message ? e.message : String(e)}`);
    return null;
  } finally {
    stream.getTracks().forEach(t => t.stop());
    restoreFrame(oldFrame);
    hideBusy();
  }
  const blob = new Blob(chunks, { type: mime });
  if (!blob.size) { fail('录制结果为空，请检查浏览器权限或重试'); return null; }
  if (sink) { sink(blob); return blob; }
  const how = await writeBlobToDisk(pick, blob, name);
  status(how === 'saved' ? `已保存 ${name}` : how === 'downloaded' ? `已下载 ${name}` : '已取消保存');
  return blob;
}

// ---------------------------------------------------------------- GIF
/** 把多帧导成循环 GIF（同步编码，先收集 RGBA 再一次性编码） */
export async function exportAnimationGIF(sink) {
  const list = animationFrames();
  if (!list.length) { fail('当前分子没有多帧（至少 2 帧才能导出动画）'); return null; }
  const fps = Math.max(1, Math.floor(Number(state.animFps) || 12));
  const size = Math.max(64, Math.floor(Number(state.animRes) || 480));
  const name = `${baseName()}_anim_${size}_${fps}fps.gif`;
  const pick = sink ? { kind: 'none' } : await pickSaveHandle(name, { 'image/gif': ['.gif'] });
  if (pick.kind === 'cancel') { status('已取消导出'); return null; }

  const oldFrame = state.frameIndex;
  showBusy(`采集 GIF 帧（${list.length} 帧）…`);
  await busyYield();
  let frames;
  try {
    frames = [];
    for (let k = 0; k < list.length; k++) {
      const blob = await frameBlob(list[k], size, false);
      if (!blob) throw new Error('有一帧渲染失败');
      frames.push(await decodeBlobToRGBA(blob, size));
      if (k % 10 === 0) status(`采集 GIF 帧… ${k + 1}/${list.length}`);
    }
  } catch (e) {
    fail(`GIF 采集失败：${e.message || e}`);
    restoreFrame(oldFrame); hideBusy();
    return null;
  }
  status('GIF 编码中…');
  await busyYield();
  let blob;
  try {
    const gif = await encodeGIFAsync(frames, { width: size, height: size, fps });
    blob = new Blob([gif], { type: 'image/gif' });
  } catch (e) {
    fail(`GIF 编码失败：${e.message || e}`);
    restoreFrame(oldFrame); hideBusy();
    return null;
  }
  restoreFrame(oldFrame);
  hideBusy();
  if (sink) { sink(blob); return blob; }
  const how = await writeBlobToDisk(pick, blob, name);
  status(how === 'saved' ? `已保存 ${name}` : how === 'downloaded' ? `已下载 ${name}` : '已取消保存');
  return blob;
}

// ---------------------------------------------------------------- PNG 帧序列
/** 逐帧 PNG 打包成 ZIP（可交给 ffmpeg 合成 MP4 / 高质量 GIF） */
export async function exportAnimationFrames(sink) {
  const list = animationFrames();
  if (!list.length) { fail('当前分子没有多帧（至少 2 帧才能导出动画）'); return null; }
  const size = Math.max(64, Math.floor(Number(state.animRes) || 800));
  const name = `${baseName()}_frames_${size}.zip`;
  const pick = sink ? { kind: 'none' } : await pickSaveHandle(name, { 'application/zip': ['.zip'] });
  if (pick.kind === 'cancel') { status('已取消导出'); return null; }

  const oldFrame = state.frameIndex;
  showBusy(`渲染帧序列（${list.length} 帧）…`);
  await busyYield();
  let blob;
  try {
    const entries = [];
    for (let k = 0; k < list.length; k++) {
      const png = await frameBlob(list[k], size, !!state.pngAlpha);
      if (!png) throw new Error('有一帧渲染失败');
      const label = frameLabel(store.cubes[state.molCube], list[k]) || '';
      entries.push({ name: `frame_${String(k).padStart(4, '0')}.png`, blob: png, label });
      if (k % 10 === 0) status(`渲染帧序列… ${k + 1}/${list.length}`);
    }
    blob = await createZip(entries.map(e => ({ name: e.name, blob: e.blob })));
  } catch (e) {
    fail(`帧序列导出失败：${e.message || e}`);
    restoreFrame(oldFrame); hideBusy();
    return null;
  }
  restoreFrame(oldFrame);
  hideBusy();
  if (sink) { sink(blob); return blob; }
  const how = await writeBlobToDisk(pick, blob, name);
  status(how === 'saved' ? `已保存 ${name}` : how === 'downloaded' ? `已下载 ${name}` : '已取消保存');
  return blob;
}
