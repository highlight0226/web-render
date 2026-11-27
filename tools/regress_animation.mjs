// regress_animation.mjs -- v1.16.0 多帧动画导出端到端验证（无头 Edge + CDP）
//
//   · WebM  MediaRecorder 原生录制，EBML 头
//   · GIF   内置 GIF89a 编码，浏览器可解码，尺寸/循环
//   · ZIP   逐帧 PNG 序列，3 个本地文件头，导出设置与当前帧被恢复
//
// 前置条件同 regress_features.mjs：静态服务器 + CDP 无头浏览器。
// 退出码 0 = 全过，2 = 有失败。

import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(argOf('--cdp', process.env.CDP_PORT || 9282));
const BASE = argOf('--base', process.env.APP_BASE || 'http://127.0.0.1:8000');
const jget = async p => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();
const sleep = ms => new Promise(r => setTimeout(r, ms));

const results = [];
const check = (name, ok, extra) => { results.push([name, !!ok]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  —  ' + extra : ''}`); };

const ver = await jget('/json/version');
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params, sessionId) => new Promise(res => { const i = ++seq; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
installCdpCleanup({ send, ws, targetId });
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
await send('Network.clearBrowserCache', {}, sessionId);
await send('Page.bringToFront', {}, sessionId);

async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (m.result && m.result.exceptionDetails) {
    const d = m.result.exceptionDetails;
    return { __err: (d.exception && d.exception.description) || d.text };
  }
  return m.result.result.value;
}

await send('Page.navigate', { url: `${BASE}/index.html` }, sessionId);
for (let i = 0; i < 120; i++) { if (await ev('!!window.__viewer')) break; await sleep(100); }

console.log('\n=== 多帧动画导出 ===');
const r = await ev(`(async () => {
  const V = __viewer;
  const xyz = [0, 1, 2].map(f => ['3', 'frame ' + f, 'C 0 0 0',
    'H ' + (1 + 0.1 * f).toFixed(3) + ' 0 0', 'H 0 ' + (1 + 0.1 * f).toFixed(3) + ' 0'].join('\\n')).join('\\n');
  await V.loadFiles([new File([xyz], 'anim.xyz')]);
  V.state.animRes = 96; V.state.animFps = 5; V.state.animWebmFps = 10;
  const before = { res: V.state.res, fmt: V.state.exportFmt, mode: V.state.exportMode,
    alpha: V.state.pngAlpha, frame: V.state.frameIndex };
  const frames = V.animation.frames();
  const errs = [];
  let gif = null, zip = null, webm = null;
  try { gif = await V.animation.gif(b => b); } catch (e) { errs.push('gif: ' + e.message); }
  try { zip = await V.animation.framesZip(b => b); } catch (e) { errs.push('zip: ' + e.message); }
  try { webm = await V.animation.webm(b => b); } catch (e) { errs.push('webm: ' + e.message); }
  const head = async (b, n) => b ? Array.from(new Uint8Array(await b.slice(0, n).arrayBuffer())) : null;
  let gifWH = null;
  if (gif) { try { const bmp = await createImageBitmap(gif); gifWH = [bmp.width, bmp.height]; bmp.close(); } catch {} }
  let zipHeaders = 0;
  if (zip) {
    const a = new Uint8Array(await zip.arrayBuffer());
    for (let i = 0; i + 3 < a.length; i++) {
      if (a[i] === 0x50 && a[i + 1] === 0x4b && a[i + 2] === 0x03 && a[i + 3] === 0x04) zipHeaders++;
    }
  }
  const after = { res: V.state.res, fmt: V.state.exportFmt, mode: V.state.exportMode,
    alpha: V.state.pngAlpha, frame: V.state.frameIndex };
  return { frames, errs, before, after, gifWH,
    gifType: gif && gif.type, gifHead: await head(gif, 6), gifBytes: gif && gif.size,
    zipType: zip && zip.type, zipHead: await head(zip, 4), zipHeaders, zipBytes: zip && zip.size,
    webmType: webm && webm.type, webmHead: await head(webm, 4), webmBytes: webm && webm.size };
})()`);
if (r && r.__err) check('动画导出执行无异常', false, r.__err);
else {
  check('3 帧 XYZ 导出帧序号 [0,1,2]', JSON.stringify(r.frames) === '[0,1,2]', JSON.stringify(r.frames));
  check('三种导出均无异常', Array.isArray(r.errs) && r.errs.length === 0, JSON.stringify(r.errs));
  check('GIF89a 头且浏览器可解码为 96×96',
    r.gifType === 'image/gif' && String.fromCharCode(...(r.gifHead || [])) === 'GIF89a'
      && JSON.stringify(r.gifWH) === '[96,96]', JSON.stringify([r.gifType, r.gifHead, r.gifWH, r.gifBytes]));
  check('ZIP 含 3 个 PNG 本地头',
    r.zipType === 'application/zip' && r.zipHeaders === 3,
    JSON.stringify([r.zipType, r.zipHead, r.zipHeaders, r.zipBytes]));
  check('WebM 为 EBML/VP9 视频',
    !!r.webmType && r.webmType.startsWith('video/webm')
      && JSON.stringify(r.webmHead) === '[26,69,223,163]',
    JSON.stringify([r.webmType, r.webmHead, r.webmBytes]));
  check('导出后恢复帧号与出图设置', JSON.stringify(r.before) === JSON.stringify(r.after),
    JSON.stringify([r.before, r.after]));
}

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
await closeCdpTarget();
process.exit(failed.length ? 2 : 0);
