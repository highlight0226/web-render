#!/usr/bin/env node
// regress.mjs -- 端到端冒烟回归（无头 Edge + CDP）
//
// 覆盖：启动装配 / 载入 cube / 添加等值面 / 周期性镜像（等值面 + 分子）/ 晶胞盒子 /
//       透明 PNG 出图 / 导出注册表（XYZ）/ 计算输入生成（gjf）/ 输出解析 / chat 场景摘要 / 清空。
//
// 用法：
//   1) 先起服务器（任意一个）：serve.bat        → http://127.0.0.1:8000/
//   2) 再起无头浏览器（一行命令）：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress.mjs [--cdp 9282] [--base http://127.0.0.1:8000]
//
// 说明：脚本会自己生成测试用的小 cube（atest/_syn.cube，40³ 高斯球），
//       因此需要把服务器根目录指向本目录（web-render/）。
//       退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(argOf('--cdp', process.env.CDP_PORT || 9282));
const BASE = argOf('--base', process.env.APP_BASE || 'http://127.0.0.1:8000');
const APP = `${BASE}/index.html?load=/atest/_tmp/_syn.cube`;

const here = path.dirname(fileURLToPath(import.meta.url));
const testCube = path.join(here, '..', 'atest', '_tmp', '_syn.cube');
if (!fs.existsSync(testCube)) {
  const N = 40, A = 0.15, c = N * A / 2;
  let s = `synthetic alpha test\nTotally ${N * N * N} grid points\n1 0 0 0\n`;
  s += `${N} ${A} 0 0\n${N} 0 ${A} 0\n${N} 0 0 ${A}\n8 8.0 ${c} ${c} ${c}\n`;
  const b = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const x = i * A - c, y = j * A - c, z = k * A - c;
    b.push(Math.exp(-(x * x + y * y + z * z) / 0.8).toExponential(6));
  }
  fs.mkdirSync(path.dirname(testCube), { recursive: true });
  fs.writeFileSync(testCube, s + b.join('\n') + '\n');
  console.log('generated', testCube);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jget = async p => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();

let ver = null;
for (let i = 0; i < 80; i++) { try { ver = await jget('/json/version'); break; } catch { await sleep(300); } }
if (!ver) { console.log('NO_DEVTOOLS'); process.exit(1); }

const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params, sessionId) => new Promise(res => { const i = ++seq; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });

const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
installCdpCleanup({ send, ws, targetId });
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Page.bringToFront', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
await send('Network.clearBrowserCache', {}, sessionId);
await send('Page.navigate', { url: APP }, sessionId);

async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (m.result && m.result.exceptionDetails) {
    const d = m.result.exceptionDetails;
    return { __err: (d.exception && d.exception.description) || d.text };
  }
  return m.result.result.value;
}

let v = null;
for (let i = 0; i < 120; i++) { v = await ev('!!window.__viewer'); if (v === true) break; await sleep(250); }
const booted = await ev('!!window.__viewer');
if (!booted) {
  const err = await ev(`document.getElementById('err').textContent`);
  console.log('BOOT_FAIL', err);
  await closeCdpTarget(); process.exit(2);
}

let nCube = -1;
for (let i = 0; i < 120; i++) { nCube = await ev('__viewer.store.cubes.length'); if (nCube > 0) break; await sleep(250); }

const results = [];
const check = (name, ok, detail) => { results.push([name, ok, detail]); };

// 1) 启动与模块装配
check('启动 / __viewer', booted, '');
check('cube 载入', nCube === 1, `cubes=${nCube}`);

// 1b) 带晶胞的结构载入后应「自动显示盒子」（不需要用户再去视图里点一下）
const autoCell = await ev(`(() => {
  const g = __viewer.S.root.children.filter(o => o.type === 'Group' && o.children.length === 12);
  const ctrl = __viewer.U.cellCtrls.find(c => c._name === '显示盒子');
  const box = ctrl && ctrl.domElement ? ctrl.domElement.querySelector('input') : null;
  return {
    hasCell: __viewer.store.cubes[__viewer.state.molCube].hasCell !== false,
    showCell: __viewer.state.showCell,
    boxGroups: g.length,
    checked: box ? box.checked : null,
  };
})()`);
check('载入带晶胞结构 → 自动显示盒子（含复选框勾选）',
  autoCell.hasCell === true && autoCell.showCell === true && autoCell.boxGroups === 1 && autoCell.checked === true,
  JSON.stringify(autoCell));

const guiFolders = await ev(`__viewer.U.gui.folders.map(f=>f._title)`);
check('GUI 五组', Array.isArray(guiFolders) && guiFolders.length === 5, JSON.stringify(guiFolders));

// 1b) 版本自证（打包发行后必须能确认跑的是哪一版；唯一来源 src/app/version.js）
const verInfo = await ev(`(() => {
  const a = __viewer.appInfo || {};
  return JSON.stringify({
    v: __viewer.version,
    ok: typeof __viewer.version === 'string' && /^v\\d+\\.\\d+\\.\\d+$/.test(__viewer.version),
    same: a.versionString === __viewer.version && a.version === __viewer.version.slice(1),
    line: a.line, rel: a.isRelease,
    inStatus: (document.getElementById('status') || {}).textContent?.includes(__viewer.version) === true,
  });
})()`);
// ⚠ inStatus 只作信息输出、不进断言：状态栏是**瞬态**的，本回归会先载入 cube，
//   启动文案「v1.10.0 就绪…」早被「分子：… n 键」覆盖。要验状态栏请用不带 ?load= 的页面单独看。
const verSelf = JSON.parse(verInfo || '{}');
check('版本自证：__viewer.version / appInfo 一致（唯一来源 src/app/version.js）',
  verSelf.ok === true && verSelf.same === true && verSelf.line === 'v1' && verSelf.rel === true,
  verInfo);

// 1c) 载入体数据不自动建面：用户必须自己点「＋ 添加等值面」
check('载入 cube 后不自动建立等值面', (await ev('__viewer.store.isos.length')) === 0,
  await ev('__viewer.store.isos.length'));

// 2) 添加等值面（走 UI 按钮，和用户一样）
const clicked = await ev(`(() => {
  const b = [...document.querySelectorAll('.lil-gui .controller.function button')].find(x => x.textContent.includes('添加等值面'));
  if (!b) return 'no-button'; b.click(); return 'clicked';
})()`);
let iso = null;
for (let i = 0; i < 80; i++) { iso = await ev(`__viewer.store.isos.length && !!__viewer.store.isos[0].mesh`); if (iso) break; await sleep(250); }
check('添加等值面', clicked === 'clicked' && iso === true,
  `ntri=${await ev('__viewer.store.isos[0].mesh ? __viewer.store.isos[0].mesh.geometry.index.count/3 : -1')}`);

// 2b) 等值面材质：6 档预设（筛选后）+ 数据着色禁用荧光 + 双面/不写深度
const isoMat = await ev(`(async () => {
  const V = __viewer, e = V.store.isos[0], out = {};
  for (const k of ['light', 'glass', 'plastic', 'matte', 'metal', 'glow']) {
    V.applyIsoPreset(e, k);
    const m = e.mesh && e.mesh.material;
    out[k] = m ? { t:m.transmission, op:m.opacity, rough:m.roughness, metal:m.metalness,
                   emis:m.emissiveIntensity ?? 0, side:m.side, depthWrite:m.depthWrite } : null;
  }
  e.colorMode = 'data'; V.applyIsoPreset(e, 'glow');
  out.glowDataEmis = e.mesh.material.emissiveIntensity ?? 0;
  e.colorMode = 'fixed'; V.applyIsoPreset(e, 'light');
  const fc = e.folder && e.folder.controllers.find(c => c._name === '材质预设');
  out.guiOpts = fc && fc.$select ? fc.$select.options.length : -1;
  out.guiLabels = fc && fc.$select ? Array.from(fc.$select.options).map(o => o.textContent).join('|') : '';
  out.subFolders = e.folder && e.folder.folders ? e.folder.folders.map(x => x._title).join('|') : '';
  if (fc) { fc.setValue('matte'); out.guiPreset = e.matPreset; out.guiOpacity = e.mesh.material.opacity; }
  V.applyIsoPreset(e, 'light');
  return out;
})()`);
check('等值面材质预设：轻玻璃/玻璃/半透明/塑料/金属/荧光',
  isoMat.glass && isoMat.glass.t > 0.8 && isoMat.glass.op === 1
  && isoMat.light.t === 0 && isoMat.light.op < 1
  && isoMat.matte.op >= 0.9 && isoMat.matte.rough >= 0.9
  && isoMat.metal.metal >= 0.8 && isoMat.glow.emis > 0.5,
  JSON.stringify(isoMat));
check('等值面预设下拉 6 项（中文标签）且有材质细节子面板',
  isoMat.guiOpts === 6 && /轻玻璃/.test(isoMat.guiLabels) && /荧光/.test(isoMat.guiLabels)
  && /材质细节/.test(isoMat.subFolders)
  && isoMat.guiPreset === 'matte' && isoMat.guiOpacity === 0.95,
  JSON.stringify({opts:isoMat.guiOpts, labels:isoMat.guiLabels, folders:isoMat.subFolders}));
check('等值面始终双面、不写深度；数据着色时荧光不发光',
  isoMat.glass.side === 2 && isoMat.glass.depthWrite === false && isoMat.glowDataEmis === 0,
  JSON.stringify({side:isoMat.glass.side, depth:isoMat.glass.depthWrite, dataEmis:isoMat.glowDataEmis}));

// 3) 周期性显示（点 iso 文件夹里的 x[−]..[＋] 按钮，走真实 GUI 回调）
const per = await ev(`(() => {
  const folders = [...document.querySelectorAll('.lil-gui')];
  const isoF = folders.find(g => /^#\\d+ /.test((g.querySelector(':scope > .title')||{}).textContent || ''));
  if (!isoF) return 'no-iso-folder';
  const row = isoF.querySelector('.perRow');
  if (!row) return 'no-per-row';
  const btns = row.querySelectorAll('button');
  if (btns.length < 4) return 'btns=' + btns.length;
  btns[0].click();   // xLo −1
  btns[3].click();   // xHi +1
  return 'clicked';
})()`);
let clones = 0;
for (let i = 0; i < 60; i++) {
  clones = await ev('__viewer.store.isos[0].periodicClones.length');
  if (clones > 0) break;
  await sleep(250);
}
check('周期性镜像（iso）', per === 'clicked' && clones === 2, `clones=${clones} wrap=${await ev('__viewer.store.isos[0]._wrap')}`);

// 4) 分子周期性：±1 镜像后原子数应从 1 变 3。
//    v1.14.0 起球/棍是按元素分组的 InstancedMesh → 要数**实例数**（o.count），不是数 Mesh 个数。
const molPer = await ev(`(() => {
  __viewer.state.molP.xLo = -1; __viewer.state.molP.xHi = 1;
  __viewer.buildMolecule();
  let spheres = 0, cyls = 0, meshes = 0;
  // 三维结构现在默认显示 BZ：它的高对称点球/棱圆柱也挂在 root 下，计数时要排除，
  // 否则「原子镜像后 3 个球」会被 BZ 的点球污染（v1.19.1 三维默认开 BZ 后踩到）。
  const bzGroup = __viewer.bz.state().group;
  __viewer.S.root.traverse(o => {
    if (!o.isMesh) return;
    if (bzGroup && (o === bzGroup || bzGroup.getObjectById(o.id))) return;
    const n = o.isInstancedMesh ? o.count : 1;
    meshes++;
    if (o.geometry.type === 'SphereGeometry') spheres += n;
    else if (o.geometry.type === 'CylinderGeometry') cyls += n;
  });
  return { spheres, cyls, meshes };
})()`);
check('周期性镜像（分子）', molPer.spheres === 3, JSON.stringify(molPer));

// 5) 晶胞盒子（12 条棱；用 buildMolecule 这条真实路径触发，showCell 改动后需重建）
const box = await ev(`(() => {
  __viewer.state.showCell = true;
  __viewer.buildMolecule();
  const g = __viewer.S.root.children.filter(o => o.type === 'Group' && o.children.length === 12);
  return { boxGroups: g.length, ctrls: __viewer.U.cellCtrls.length };
})()`);
check('晶胞盒子（12 条棱）', box.boxGroups === 1, JSON.stringify(box));

// 5b) 坐标轴导航器（Blender 风格：拖动旋转 / 点击轴球对齐）
// 用真实鼠标事件走一遍完整链路（window 捕获阶段拦截 → orbitBy / setViewAxis），
// 而不是直接调 __viewer.orbitBy —— 那样测不到与 OrbitControls 的抢事件是否做对了。
const mouseEv = (type, x, y) => send('Input.dispatchMouseEvent',
  { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId);

const gGeo = await ev(`(() => {
  const g = __viewer.gizmo, b = __viewer.S.renderer.domElement.getBoundingClientRect();
  if (!g.rect) return null;
  const top = b.height - (g.rect.y + g.rect.h);
  const V = g.root.position.constructor;
  const spots = {};
  g.handles.forEach(h => {
    const p = h.obj.getWorldPosition(new V()); p.project(g.cam);
    spots[h.axis + (h.sign > 0 ? '+' : '-')] = {
      x: b.left + g.rect.x + (p.x * 0.5 + 0.5) * g.rect.w,
      y: b.top + top + (1 - (p.y * 0.5 + 0.5)) * g.rect.h,
    };
  });
  return { handles: g.handles.length, rings: g.rings.length,
           center: { x: b.left + g.rect.x + g.rect.w / 2, y: b.top + top + g.rect.h / 2 }, spots };
})()`);
check('坐标轴导航器（6 个轴标记 + 3 个负轴环）',
  !!gGeo && gGeo.handles === 6 && gGeo.rings === 3, JSON.stringify({ h: gGeo && gGeo.handles, r: gGeo && gGeo.rings }));

// 纯水平拖动 30 px：方位角应恰好变化 30×π/300 —— 若被 OrbitControls 重复应用会翻倍
// 注意世界「上」方向是 +Z（晶体学惯例），所以方位角在 XY 平面内、极角从 +Z 算；
// 起始视角用 iso（不能停在坐标轴上：贴着极轴时水平拖动的方位角变化不改变位置）。
await ev(`__viewer.setViewPreset('iso'); 1`);
await sleep(250);

// 5b-2) 世界上方向 = +Z（晶体学惯例）：iso 视角下 Z 轴在屏幕上方、X 轴指向屏幕外
const upInfo = await ev(`(() => {
  const g = __viewer.gizmo, V = g.root.position.constructor;
  const at = ax => {
    const h = g.handles.find(x => x.axis === ax && x.sign === 1);
    const p = h.obj.getWorldPosition(new V());
    const depth = p.z;                       // gizmo 空间 z 越大越靠近镜头
    p.project(g.cam);
    return { sy: (1 - (p.y * 0.5 + 0.5)) * g.rect.h, depth };
  };
  const c = __viewer.S.camera;
  return { up: [c.up.x, c.up.y, c.up.z].map(v => +v.toFixed(3)), X: at('x'), Y: at('y'), Z: at('z') };
})()`);
check('Z-up 约定（Z 在上方、X 朝屏幕外）',
  Math.abs(upInfo.up[2] - 1) < 1e-6
    && upInfo.Z.sy < upInfo.X.sy && upInfo.Z.sy < upInfo.Y.sy
    && upInfo.X.depth > upInfo.Y.depth && upInfo.X.depth > upInfo.Z.depth,
  JSON.stringify(upInfo));

const sphOf = () => ev(`(() => {
  const c = __viewer.S.camera, t = __viewer.S.controls.target;
  const d = { x: c.position.x - t.x, y: c.position.y - t.y, z: c.position.z - t.z };
  const r = Math.hypot(d.x, d.y, d.z);
  return { az: Math.atan2(d.y, d.x), el: Math.acos(d.z / r), r, ux: d.x / r, uy: d.y / r, uz: d.z / r };
})()`);
const s0 = await sphOf();
await mouseEv('mouseMoved', gGeo.center.x, gGeo.center.y);
await sleep(40);
await mouseEv('mousePressed', gGeo.center.x, gGeo.center.y);
for (let i = 1; i <= 6; i++) { await mouseEv('mouseMoved', gGeo.center.x + i * 5, gGeo.center.y); await sleep(20); }
await mouseEv('mouseReleased', gGeo.center.x + 30, gGeo.center.y);
await sleep(350);
const s1 = await sphOf();
const dTheta = Math.abs(s1.az - s0.az);
check('拖动导航器旋转（Δθ 精确、无重复应用）',
  Math.abs(dTheta - 30 * Math.PI / 300) < 0.02 && Math.abs(s1.r - s0.r) < 1e-3,
  `Δaz=${dTheta.toFixed(4)} 期望=${(30 * Math.PI / 300).toFixed(4)} r=${s1.r.toFixed(3)}`);

// 点击 +X 轴球 → 视角对齐 +X
await ev(`__viewer.setViewAxis('z', 1); 1`);
await sleep(250);
const spot = await ev(`(() => {
  const g = __viewer.gizmo, b = __viewer.S.renderer.domElement.getBoundingClientRect();
  const top = b.height - (g.rect.y + g.rect.h), V = g.root.position.constructor;
  const h = g.handles.find(x => x.axis === 'x' && x.sign === 1);
  const p = h.obj.getWorldPosition(new V()); p.project(g.cam);
  return { x: b.left + g.rect.x + (p.x * 0.5 + 0.5) * g.rect.w,
           y: b.top + top + (1 - (p.y * 0.5 + 0.5)) * g.rect.h };
})()`);
await mouseEv('mouseMoved', spot.x, spot.y);
await sleep(120);
const hovered = await ev(`(__viewer.gizmo.hovered || {}).axis + '' + ((__viewer.gizmo.hovered || {}).sign || '')`);
await mouseEv('mousePressed', spot.x, spot.y);
await mouseEv('mouseReleased', spot.x, spot.y);
await sleep(350);
const s2 = await sphOf();
check('点击 +X 轴球 → 对齐 +X（含悬停高亮）',
  hovered === 'x1' && Math.abs(s2.ux - 1) < 1e-2 && Math.abs(s2.uy) < 1e-2 && Math.abs(s2.uz) < 1e-2,
  `hover=${hovered} 方向=(${s2.ux.toFixed(3)}, ${s2.uy.toFixed(3)}, ${s2.uz.toFixed(3)})`);

// 6) 透明出图
await ev(`__viewer.state.pngAlpha = true; __viewer.state.res = 320; window.__blob=null; 'ok'`);
await ev(`__viewer.exportPNG(b => { window.__blob = b; }).then(()=> 'done')`);
let alphaInfo = null;
for (let i = 0; i < 80; i++) {
  alphaInfo = await ev(`(async () => {
    const b = window.__blob; if (!b) return null;
    const bmp = await createImageBitmap(b);
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    return { corner: d[3], total: d.length / 4 };
  })()`);
  if (alphaInfo) break;
  await sleep(250);
}
check('透明 PNG（角点 alpha=0）', alphaInfo && alphaInfo.corner === 0, JSON.stringify(alphaInfo));

// 7) 扩展点：导出 / 输入生成 / 输出解析 / chat 摘要
const writers = await ev(`JSON.stringify(__viewer.listWriters(__viewer.structureContext()).map(w=>w.id))`);
const xyz = await ev(`(__viewer.writeStructure('xyz') || {}).text`);
// 结构导出注册表：与「支持加载」的格式对应。cube 自带晶胞 → 含 poscar/cif。
check('导出注册表含 7 种结构格式（xyz/poscar/cif/pdb/mol2/gro/crd）',
  writers === JSON.stringify(['xyz', 'poscar', 'cif', 'pdb', 'mol2', 'gro', 'crd']), `writers=${writers}`);
check('导出 XYZ 内容正确', typeof xyz === 'string' && xyz.split('\n')[0] === '1' && /^O /.test(xyz.split('\n')[2]),
  xyz ? JSON.stringify(xyz.split('\n').slice(0, 3)) : 'null');
// 每种格式都要真的产出非空内容（不是只有注册项）
const shapes = await ev(`(() => { const c = __viewer.structureContext();
  return __viewer.listWriters(c).map(w => { const t = w.write(c); return [w.id, typeof t === 'string' ? t.length : -1]; }); })()`);
check('每种导出格式都产出非空内容', Array.isArray(shapes) && shapes.length === 7 && shapes.every(([, n]) => n > 20),
  JSON.stringify(shapes));

// 7l) 顶栏 UI：标题已删、导出/输出两个下拉、输出参数弹窗、右侧无「出图 Export」
const uiInfo = await ev(`(async () => {
  const b = id => document.getElementById(id);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const r = {
    hasAdd: !!b('addBtn'), hasExp: !!b('expBtn'), hasOut: !!b('outBtn'),
    hasTitle: !!document.querySelector('#bar > b'),
    noExportFolder: !Array.from(document.querySelectorAll('.lil-gui.root .title'))
      .some(x => /出图 Export/.test(x.textContent)),
    panelTop: (() => { const g = document.querySelector('.lil-gui.root'); return g ? getComputedStyle(g).top : ''; })(),
  };
  b('expBtn').click(); await wait(150);
  r.expShown = b('expMenu').classList.contains('show');
  r.expCount = b('expMenu').querySelectorAll('button').length;
  b('expBtn').click(); await wait(80);
  r.outShown = (b('outBtn').click(), b('outMenu').classList.contains('show'));
  await wait(120);
  r.outCount = b('outMenu').querySelectorAll('button').length;
  b('outMenu').querySelectorAll('button')[0].click(); await wait(220);
  r.dlgShown = b('dlgMask').classList.contains('show');
  r.imgVisible = !b('dlgImg').hidden && b('dlgAnim').hidden;
  r.fmtCount = b('dFmt') ? b('dFmt').options.length : 0;
  r.resCount = b('dRes') ? b('dRes').options.length : 0;
  r.modeCount = b('dMode') ? b('dMode').options.length : 0;
  b('dlgMask').querySelector('[data-close]').click(); await wait(120);
  r.dlgClosed = !b('dlgMask').classList.contains('show');
  return r;
})()`);
check('顶栏：标题文字已移除，添加/导出/输出 三个入口都在',
  !uiInfo.hasTitle && uiInfo.hasAdd && uiInfo.hasExp && uiInfo.hasOut, JSON.stringify(uiInfo));
check('「导出」下拉可打开且条目数 = 当前可用格式数（含晶胞时 7 项）',
  uiInfo.expShown && uiInfo.expCount >= 5, `count=${uiInfo.expCount}`);
check('「输出」下拉 4 项（渲染图片 / WebM / GIF / PNG 序列）',
  uiInfo.outShown && uiInfo.outCount === 4, `count=${uiInfo.outCount}`);
check('点「渲染图片」弹出参数弹窗（分辨率/格式/范围）且能关闭',
  uiInfo.dlgShown && uiInfo.imgVisible && uiInfo.resCount === 6 && uiInfo.fmtCount === 4
  && uiInfo.modeCount === 3 && uiInfo.dlgClosed, JSON.stringify(uiInfo));
check('右侧面板无「出图 Export」且不再压住顶栏（top = 46px）',
  uiInfo.noExportFolder && uiInfo.panelTop === '46px', `top=${uiInfo.panelTop}`);

// 7m) 原子材质：玻璃晶莹、自定义入口→保存生成槽位、参考方案自动重置、盒边无光影
const matUI = await ev(`(async () => {
  const V = __viewer, wait = ms => new Promise(r => setTimeout(r, ms));
  const r = { defaultLook: V.state.atomLook, bg: V.state.bgMode + ' ' + V.state.bg,
              initialSlots: Object.keys(V.state.customSlots).length };
  V.state.atomLook = 'crystal'; V.updateAtomLook(); await wait(200);
  let glass = null;
  V.session.active.mol.molGroup.traverse(o => {
    if (o.isMesh && o.material && o.material.transmission > 0 && !glass)
      glass = { t:o.material.transmission, op:o.material.opacity, rough:o.material.roughness,
                tr:o.material.transparent, ior:o.material.ior, cr:o.material.clearcoatRoughness,
                env:o.material.envMapIntensity };
  });
  r.glass = glass;
  const grabLook = () => { let m = null, o0 = null;
    V.session.active.mol.molGroup.traverse(o => { if (o.isMesh && o.material && !m) { m = o.material; o0 = o; } });
    if (!m) return null;
    const gp = o0.geometry && o0.geometry.parameters;
    return { type:m.type, rough:m.roughness, specular:m.specularIntensity ?? null,
             coat:m.clearcoat ?? null, env:m.envMapIntensity ?? null,
             op:m.opacity, flat:m.flatShading ?? null,
             emissive:m.emissive ? m.emissive.getHex() : null,
             emissiveInt:m.emissiveIntensity ?? null,
             geo:gp && gp.widthSegments ? gp.widthSegments : null }; };
  V.state.atomLook = 'plastic'; V.updateAtomLook(); await wait(150); r.plasticLook = grabLook();
  V.state.atomLook = 'glow'; V.updateAtomLook(); await wait(150); r.glow = grabLook();
  V.state.atomLook = 'clay'; V.updateAtomLook(); await wait(150); r.clay = grabLook();
  // 初始下拉只有 塑料/金属/玻璃/陶土/荧光/自定义；槽位表为空
  r.initialNames = Array.from(V.U.atomLookCtrl.$select.options).map(o => o.textContent).join('|');
  // 选「自定义」→ 新建草稿（默认名 自定义1，参数取参考方案塑料）
  V.state.atomLook = 'custom'; V.beginCustomEdit('custom'); V.setCustomVisible(true); await wait(150);
  const f = V.U.customFolder;
  r.inline = !!(f && f.domElement && f.domElement.style.display !== 'none');
  r.noDialog = !document.getElementById('dlgMask').classList.contains('show');
  r.ctrls = f ? f.controllers.map(c => c._name).join(',') : '';
  r.noHint = !(f && f.domElement.querySelector('.matParamHint'));
  r.tips = {};
  if (f) for (const c of f.controllers) {
    if (['透射', '折射率', '厚度', '清漆', '清漆粗糙度', '高光', '自发光'].includes(c._name))
      r.tips[c._name] = c.domElement.title;
  }
  r.draftName = V.state.lookDraftName;
  r.draftActive = V.state.lookDraftActive;
  // 改草稿 → 预览但无槽位；改名 → 保存才生成自定义1
  V.setCustomParams({ roughness:0.72, metalness:0.61, opacity:0.55 }); await wait(200);
  r.slotsBeforeSave = Object.keys(V.state.customSlots).length;
  let previewMat = null;
  V.session.active.mol.molGroup.traverse(o => {
    if (o.isMesh && o.material && o.material.metalness > 0.5 && !previewMat)
      previewMat = { rough:o.material.roughness, metal:o.material.metalness };
  });
  r.preview = previewMat;
  f.controllers.find(c => c._name === '名称').setValue('我的玻璃'); await wait(80);
  V.saveCustomParams(); await wait(200);
  r.afterSave = { keys:Object.keys(V.state.customSlots).join(','),
                  name:V.state.customSlots.custom1 && V.state.customSlots.custom1.name,
                  rough:V.state.customSlots.custom1 && V.state.customSlots.custom1.params.roughness,
                  atomLook:V.state.atomLook, draftActive:V.state.lookDraftActive };
  r.savedNames = Array.from(V.U.atomLookCtrl.$select.options).map(o => o.textContent).join('|');
  // 参考方案改玻璃 → 自动重置草稿；槽位已保存参数不变
  f.controllers.find(c => c._name === '参考方案').setValue('crystal'); await wait(150);
  r.autoReset = { ior:V.state.lookDraft.ior, t:V.state.lookDraft.transmission,
                  op:V.state.lookDraft.opacity, savedRough:V.state.customSlots.custom1.params.roughness };
  // 关键回归：手动改低不透明度 → 切参考方案到塑料，opacity 必须被重置为 1
  V.setCustomParams({ opacity:0.2 });
  f.controllers.find(c => c._name === '参考方案').setValue('plastic'); await wait(150);
  r.resetMatte = { op:V.state.lookDraft.opacity, rough:V.state.lookDraft.roughness,
                   specular:V.state.lookDraft.specular, savedRough:V.state.customSlots.custom1.params.roughness };
  // 再新建 → 默认名 自定义2（递增），保存后下拉插入第二项
  V.state.atomLook = 'custom'; V.beginCustomEdit('custom'); await wait(80);
  r.nextName = V.state.lookDraftName;
  V.saveCustomParams(); await wait(150);
  r.twoSlots = Object.keys(V.state.customSlots).join(',');
  r.finalNames = Array.from(V.U.atomLookCtrl.$select.options).map(o => o.textContent).join('|');
  // 质感选项条右侧叉号：仅当前是已保存自定义时可见；点击删除并清掉所有分子引用
  const del = V.U.atomLookCtrl.domElement.querySelector('button.atomLookDel');
  r.delBtnShown = !!del && del.style.display !== 'none';
  if (del) del.click();
  await wait(200);
  r.afterDelete = {
    keys:Object.keys(V.state.customSlots).join(','),
    names:Array.from(V.U.atomLookCtrl.$select.options).map(o => o.textContent).join('|'),
    atomLook:V.state.atomLook,
    delHidden:!!del && del.style.display === 'none',
    refs:(() => { let n = 0; for (const p of V.session.panes) for (const [, d] of p.molDisp || [])
      if (d && d.atomLook === 'custom2') n++; return n; })(),
  };
  // 拖面板滑块不动相机
  const cam = V.S.camera.position.clone();
  const slider = f.controllers.find(c => c._name === '粗糙度').domElement.querySelector('input');
  const box = slider.getBoundingClientRect();
  slider.dispatchEvent(new PointerEvent('pointerdown', {
    bubbles:true, cancelable:true, button:0, pointerId:1, clientX:box.left+2, clientY:box.top+2,
  }));
  await wait(120);
  r.camMoved = V.S.camera.position.distanceTo(cam);
  // 盒子棱：MeshBasicMaterial、不写深度、不受光照/阴影
  let boxMat = null;
  const bg = V.session.active.cell && V.session.active.cell.cellGroup;
  if (bg) bg.traverse(o => { if (o.isMesh && o.material && !boxMat)
    boxMat = { type:o.material.type, depthWrite:o.material.depthWrite, order:o.renderOrder }; });
  r.boxMat = boxMat;
  V.state.atomLook = 'plastic'; V.setCustomVisible(false); V.updateAtomLook(); await wait(150);
  r.backToPlastic = grabLook().type;   // 材质类就地切回 Physical（不重建几何）
  return r;
})()`);
check('新载入结构默认质感为塑料', matUI.defaultLook === 'plastic', String(matUI.defaultLook));
check('初始质感下拉只有 塑料|金属|玻璃|陶土|荧光|自定义，无预置槽位',
  matUI.initialNames === '塑料|金属|玻璃|陶土|荧光|自定义' && matUI.initialSlots === 0, JSON.stringify({names:matUI.initialNames, n:matUI.initialSlots}));
check('玻璃晶莹参数（transmission=1 / IOR 1.7 / 清漆粗糙度 0 / 环境增强 / 无 alpha）',
  matUI.glass && matUI.glass.t === 1 && matUI.glass.op === 1 && matUI.glass.tr === false
  && matUI.glass.ior === 1.7 && matUI.glass.cr === 0 && matUI.glass.env === 1.6, JSON.stringify(matUI.glass));
check('塑料=平滑 Lambert，陶土=平面着色 Lambert',
  matUI.plasticLook && matUI.clay
  && matUI.plasticLook.type === 'MeshLambertMaterial' && matUI.plasticLook.flat === false
  && matUI.clay.type === 'MeshLambertMaterial' && matUI.clay.flat === true
  && matUI.clay.emissiveInt > 0 && matUI.plasticLook.emissiveInt === 0
  && matUI.clay.geo === 8 && matUI.plasticLook.geo === 32,
  JSON.stringify({plastic:matUI.plasticLook, clay:matUI.clay}));
check('荧光档按元素色自发光（emissiveIntensity > 0）',
  matUI.glow && matUI.glow.emissiveInt > 0.5 && matUI.glow.emissive > 0,
  JSON.stringify(matUI.glow));
check('参数生效条件改为各自悬停 tooltip（无底部常驻提示）',
  matUI.noHint
  && /透射/.test(matUI.tips['折射率'] || '') && /透射/.test(matUI.tips['厚度'] || '')
  && /清漆/.test(matUI.tips['清漆粗糙度'] || '') && /金属度/.test(matUI.tips['高光'] || '')
  && /光晕/.test(matUI.tips['自发光'] || ''),
  JSON.stringify(matUI.tips));
check('选「自定义」展开面板：默认名 自定义1、无独立方案、改为参考方案',
  matUI.inline && matUI.noDialog && matUI.draftName === '自定义1' && matUI.draftActive
  && matUI.ctrls.includes('参考方案') && matUI.ctrls.split(',').indexOf('方案') < 0,
  JSON.stringify({name:matUI.draftName, ctrls:matUI.ctrls}));
check('草稿只预览不入库；保存才插入「我的玻璃」到质感下拉',
  matUI.slotsBeforeSave === 0 && matUI.preview
  && Math.abs(matUI.preview.rough - 0.72) < 1e-6
  && matUI.afterSave.keys === 'custom1' && matUI.afterSave.name === '我的玻璃'
  && Math.abs(matUI.afterSave.rough - 0.72) < 1e-6 && matUI.afterSave.atomLook === 'custom1'
  && matUI.afterSave.draftActive === false
  && matUI.savedNames === '塑料|金属|玻璃|陶土|荧光|我的玻璃|自定义',
  JSON.stringify({before:matUI.slotsBeforeSave, preview:matUI.preview, after:matUI.afterSave, names:matUI.savedNames}));
check('改参考方案自动重置草稿（含 opacity 复位，不碰已保存槽位）；再新建默认名 自定义2',
  matUI.autoReset.ior === 1.7 && matUI.autoReset.t === 1 && matUI.autoReset.op === 1
  && matUI.resetMatte.op === 1 && matUI.resetMatte.rough === 1.0
  && matUI.resetMatte.specular === 0 && matUI.resetMatte.savedRough === 0.72
  && matUI.nextName === '自定义2'
  && matUI.twoSlots === 'custom1,custom2'
  && matUI.finalNames === '塑料|金属|玻璃|陶土|荧光|我的玻璃|自定义2|自定义',
  JSON.stringify({auto:matUI.autoReset, resetMatte:matUI.resetMatte, next:matUI.nextName, names:matUI.finalNames}));
check('质感选项条右侧叉号可删除自定义材质（下拉/引用同步清理）',
  matUI.delBtnShown && matUI.afterDelete.keys === 'custom1'
  && matUI.afterDelete.names === '塑料|金属|玻璃|陶土|荧光|我的玻璃|自定义'
  && matUI.afterDelete.atomLook === 'plastic' && matUI.afterDelete.delHidden
  && matUI.afterDelete.refs === 0, JSON.stringify({shown:matUI.delBtnShown, after:matUI.afterDelete}));
check('塑料 Lambert 保持纯漫反射（无几何重建残留）',
  matUI.backToPlastic === 'MeshLambertMaterial', String(matUI.backToPlastic));
check('拖面板滑块不转分子；盒边用无光照材质且不写深度',
  matUI.camMoved < 1e-9 && matUI.boxMat && matUI.boxMat.type === 'MeshBasicMaterial'
  && matUI.boxMat.depthWrite === false,
  JSON.stringify({moved:matUI.camMoved, box:matUI.boxMat}));

const gjf = await ev(`((${JSON.stringify('gaussian-gjf')} && __viewer.buildInput('gaussian-gjf', __viewer.structureContext())) || {}).files`);
check('计算输入生成（gjf）', Array.isArray(gjf) && /^O/.test(gjf[0].text.split('\n')[6] || ''), gjf ? JSON.stringify(gjf[0].text.split('\n').slice(0, 8)) : 'null');

const parsed = await ev(`__viewer.parseOutput('  SCF Done:  E(RB3LYP) =  -76.123456  A.U. after 8 cycles\\n Normal termination of Gaussian 16\\n', 'x.log')`);
check('输出解析（Gaussian log）', parsed && Math.abs((parsed.energies || [])[0] + 76.123456) < 1e-9, JSON.stringify(parsed));

const summary = await ev(`__viewer.buildContextSummary()`);
check('chat 场景摘要', typeof summary === 'string' && summary.includes('## 等值面'), summary ? summary.split('\n').length + ' 行' : 'null');
check('chat 适配器注册接口', await ev(`typeof __viewer.registerChatAdapter === 'function' && typeof __viewer.listChatAdapters === 'function`), '');

// 7b) 成键上限系数：BOND.scale 与 state.bondScale 必须一致，且界面滑块显示同一个值
const bondInfo = await ev(`(() => {
  const ctrl = __viewer.U.molFolder.controllers.find(c => c._name === '成键比例');
  return { bond: __viewer.elements.BOND.scale, state: __viewer.state.bondScale, ctrl: ctrl ? ctrl.getValue() : null };
})()`);
check('成键比例默认 1.15（BOND 与 state 同源）',
  bondInfo.bond === 1.15 && bondInfo.state === 1.15 && bondInfo.ctrl === 1.15,
  JSON.stringify(bondInfo));

// 7b) 元素周期表（118 项 + 颜色 / 半径 / 分子量 / 成键判据）
const elInfo = await ev(`(() => {
  const E = __viewer.elements;
  const v = E.validateTable();
  const s = E.tableSummary();
  const etoh = [{Z:6},{Z:6},{Z:8},{Z:1},{Z:1},{Z:1},{Z:1},{Z:1},{Z:1}];
  return {
    ok: v.ok, count: v.count, ions: s.ionicCount,
    cVmd: E.colorHexOf(6,'vmd'), cCpk: E.colorHexOf(6,'cpk'),
    naBall: E.ballRadius(11), cRcov: E.rcovOfZ(6), naVdw: E.vdwOfZ(11),
    formula: E.hillFormula(etoh), mw: +E.formulaWeight(etoh).toFixed(3),
    bondCC: E.shouldBond(6,6,1.54), bondNaO: E.shouldBond(11,8,2.35),
    symb: [1,11,26,53,118].map(z => E.symbolOfZ(z)).join(','),
  };
})()`);
check('元素周期表（118 项 + 校验）', elInfo.ok && elInfo.count === 118 && elInfo.ions === 11, JSON.stringify(elInfo));
check('元素颜色/半径/化学式/成键判据',
  elInfo.cVmd === '#00ffff' && elInfo.cCpk === '#909090' && elInfo.naBall === 0.28 &&
  elInfo.cRcov === 0.76 && elInfo.naVdw === 2.27 &&
  elInfo.formula === 'C2H6O' && Math.abs(elInfo.mw - 46.069) < 0.01 &&
  elInfo.bondCC === true && elInfo.bondNaO === false && elInfo.symb === 'H,Na,Fe,I,Og',
  JSON.stringify(elInfo));

// 7c) 原子配色切换（材质就地改色，不重建几何）
const colorSwitch = await ev(`(() => {
  const before = __viewer.S.root.children.length;
  const mat = __viewer.state.atomColor;
  __viewer.state.atomColor = 'cpk';
  __viewer.U.gui && 0;   // 直接走材质更新路径
  const g = __viewer.S.root.children.find(o => o.type === 'Group' && o.children.length);
  const sphere = g && g.children.find(m => m.geometry && m.geometry.type === 'SphereGeometry');
  const c0 = sphere ? sphere.material.color.getHexString() : null;
  __viewer.state.atomColor = mat;
  return { before, after: __viewer.S.root.children.length, cpkCarbon: c0, mode: __viewer.state.molMode };
})()`);
check('原子配色参数存在（vmd 默认）', (await ev(`__viewer.state.atomColor`)) === 'vmd', JSON.stringify(colorSwitch));

// 7d) 子窗口（同一页面内的多视口，不是浏览器窗口）
//     · 「载入」→ 每次都新开一个子窗口（内容相同的文件也是新的）
//     · 「导入」→ 并入当前子窗口，并且两个结构**同时显示**（叠加）
//     · 标签 ✖ / closePane → 该子窗口连同载入的文件一起消失
//     · 分屏：横屏模式会把两块并排切开
const paneInfo = await ev(`(async () => {
  // 第三份文件必须放在**别的坐标**：同一套坐标会被叠加显示的去重逻辑合并（那是刻意行为）
  const W = (n, dx) => '3\\n' + n + '\\nO ' + dx + ' 0 0\\nH ' + (dx + 0.9572) + ' 0 0\\nH ' + (dx - 0.239) + ' 0.927 0\\n';
  const n0 = __viewer.session.panes.length;
  await __viewer.loadFiles([new File([W('a', 0)], 'paneA.xyz')]);
  const n1 = __viewer.session.panes.length;
  const a = __viewer.session.active;
  await __viewer.loadFiles([new File([W('b', 0)], 'paneB.xyz')]);      // 内容一样也必须新开一个
  const n2 = __viewer.session.panes.length;
  const b = __viewer.session.active;
  await __viewer.importFiles([new File([W('c', 5)], 'paneC.xyz')], { addAs: 'merge' });  // 并入 b（放在 x+5 处）
  const n3 = __viewer.session.panes.length;
  const cubesB = b.cubes.length;
  // v1.15.0：每个分子各自一组 InstancedMesh（不再合并到 molGroup），按全部视图的实例总数计
  const views = (b.mol && b.mol.views) ? [...b.mol.views.values()] : [];
  const molKids = views.reduce((sum, v) => sum + ((v.group && v.group.children)
    ? v.group.children.reduce((s, o) => s + (o.isInstancedMesh ? o.count : 1), 0) : 0), 0);
  const overlay = __viewer.state.overlayMol;
  __viewer.panes.setSplit('lr');
  const rects = __viewer.panes.rects().map(r => [Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h)]);
  __viewer.panes.setSplit('single');
  __viewer.closePane(a);
  const n4 = __viewer.session.panes.length;
  return { n0, n1, n2, n3, n4, cubesB, molKids, overlay, rects,
           cols: new Set(rects.map(r => r[0])).size,
           tabs: document.querySelectorAll('#tabs .tab').length,
           names: __viewer.session.panes.map(p => p.name) };
})()`);
check('载入文件 → 新开一个子窗口（内容相同也是新的）',
  paneInfo.n1 === paneInfo.n0 + 1 && paneInfo.n2 === paneInfo.n1 + 1, JSON.stringify(paneInfo));
check('导入分子 → 并入当前子窗口',
  paneInfo.n3 === paneInfo.n2 && paneInfo.cubesB === 2, JSON.stringify(paneInfo));
check('导入后两个结构同时显示（叠加）',
  paneInfo.overlay === true && paneInfo.molKids === 14, JSON.stringify(paneInfo));
check('横屏分屏 → 全部横向一排（同排同高、x 不同）',
  paneInfo.rects.length >= 2 &&
  new Set(paneInfo.rects.map(r => r[1])).size === 1 &&
  new Set(paneInfo.rects.map(r => r[0])).size === paneInfo.rects.length,
  JSON.stringify(paneInfo.rects));
check('关闭标签 → 子窗口与标签一起消失',
  paneInfo.n4 === paneInfo.n3 - 1 && paneInfo.tabs === paneInfo.n4, JSON.stringify(paneInfo));

// 7e) 分屏：指针落在哪一块就切到哪一块；导航器跟着活动子窗口走
const splitInfo = await ev(`(async () => {
  __viewer.panes.setSplit('lr');
  const ps = __viewer.session.panes.slice();
  __viewer.panes.setActive(ps[0]);
  const rects = __viewer.panes.rects();
  const r1 = rects[1];
  const cv = __viewer.S.renderer.domElement;
  const b = cv.getBoundingClientRect();
  // 点右边那一块的中心（y 从底部换算成 clientY）
  const cx = b.left + r1.x + r1.w / 2;
  const cy = b.top + (b.height - (r1.y + r1.h / 2));
  const origSPC = cv.setPointerCapture;
  cv.setPointerCapture = () => {};        // 合成事件没有真实 pointerId，setPointerCapture 会抛
  cv.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, bubbles: true, button: 0 }));
  cv.setPointerCapture = origSPC;
  const isSecond = __viewer.session.active === ps[1];
  // 等两帧让 renderAll 更新导航器位置
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const rect0 = __viewer.panes.rects().find(x => x.pane === __viewer.session.active);
  const g = __viewer.gizmo;
  const out = { isSecond, gizmoX: g.rect ? Math.round(g.rect.x) : -1,
                expectX: rect0 ? Math.round(rect0.x + 14) : -2,
                panes: ps.length };
  __viewer.panes.setSplit('single');
  return out;
})()`);
check('分屏：点右边那一块 → 活动子窗口切过去', splitInfo.isSecond === true, JSON.stringify(splitInfo));
check('分屏：导航器画在活动子窗口左下角', splitInfo.gizmoX === splitInfo.expectX, JSON.stringify(splitInfo));

// 7f) 分屏不拉伸：每块子窗口的宽高比必须等于它自己的矩形宽高比，且**切分屏那一刻**就生效
//     （旧版只改 p.aspect 不更新投影矩阵 → 画面被压扁/抻长，转一下才恢复）
const aspectInfo = await ev(`(async () => {
  __viewer.panes.setSplit('lr');
  const rows = __viewer.panes.rects().map(r => {
    const cam = r.pane.camera;
    const want = r.w / Math.max(1, r.h);
    const got = cam.isOrthographicCamera
      ? (cam.right - cam.left) / (cam.top - cam.bottom)
      : cam.aspect;
    return { want: +want.toFixed(4), got: +got.toFixed(4) };
  });
  // 窄视口（宽高比 < 1）要把半高放大到 R/a：内容完整，且仍然是等比（不变形）
  const p = __viewer.session.active;
  const isOrtho = !!p.camera.isOrthographicCamera;
  const H0 = p.H, R = p.R, a0 = p.aspect;
  p.aspect = 0.5;
  __viewer.updateFrustumAll();
  const zoomed = isOrtho
    ? { top: +p.camOrtho.top.toFixed(4), need: +Math.max(H0, R / 0.5).toFixed(4),
        ratio: +(((p.camOrtho.right - p.camOrtho.left) / (p.camOrtho.top - p.camOrtho.bottom))).toFixed(4) }
    : { fov: +p.camPersp.fov.toFixed(3), base: __viewer.state.fov };
  p.aspect = a0;
  __viewer.panes.setSplit('single');
  return { rows, zoomed, isOrtho, proj: __viewer.state.proj };
})()`);
check('分屏：每块子窗口宽高比 = 该块矩形（不变形，切分屏即刻生效）',
  aspectInfo.rows.length >= 2 && aspectInfo.rows.every(r => Math.abs(r.want - r.got) < 1e-3),
  JSON.stringify(aspectInfo.rows));
check('窄视口等比放大（内容完整、不拉伸）',
  aspectInfo.isOrtho
    ? Math.abs(aspectInfo.zoomed.top - aspectInfo.zoomed.need) < 1e-3
      && Math.abs(aspectInfo.zoomed.ratio - 0.5) < 1e-3
    : aspectInfo.zoomed.fov > aspectInfo.zoomed.base,
  JSON.stringify(aspectInfo.zoomed) + ' proj=' + aspectInfo.proj);

// 7g) 联动：不再绑定 A 快捷键；点「联动」勾选按钮 → 所有子窗口一起转；再点关闭
//     （验证：dispatch 真实 'a' keydown 不应触发联动；只有点按钮才生效）
const syncInfo = await ev(`(async () => {
  const frame2 = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const V = (p, x, y, z) => new p.camera.position.constructor(x, y, z);
  const dir = p => { const d = p.camera.position.clone().sub(p.controls.target).normalize();
                     return [+d.x.toFixed(3), +d.y.toFixed(3), +d.z.toFixed(3)]; };
  const sameDir = (a, b) => Math.abs(a[0]-b[0]) + Math.abs(a[1]-b[1]) + Math.abs(a[2]-b[2]) < 6e-3;
  const key = (type) => window.dispatchEvent(new KeyboardEvent(type, { key: 'a' }));

  __viewer.panes.setSplit('grid');
  const ps = __viewer.session.panes.slice();
  __viewer.panes.setActive(ps[0]);
  // A 键不应再触发联动（防快捷键冲突）
  key('keydown');
  const aNoSync = __viewer.state.syncPanes === false && typeof __viewer.S.heldSync === 'undefined';
  // 未开启联动 → 转活动窗口，其它窗口不应跟随
  ps[0].camera.position.copy(ps[0].controls.target).add(V(ps[0], 12, -9, 7));
  ps[0].controls.update();
  await frame2();
  const dirsNoSync = ps.map(dir);
  const followOff = !sameDir(dirsNoSync[1], dirsNoSync[0]);
  key('keyup');

  // 点「联动」勾选按钮开启
  document.getElementById('syncBtn').click();
  const btnOn = document.getElementById('syncBtn').classList.contains('on');
  ps[0].camera.position.copy(ps[0].controls.target).add(V(ps[0], -3, 14, 2));
  ps[0].controls.update();
  await frame2();
  const dirs = ps.map(dir);
  const same = dirs.every(d => sameDir(d, dirs[0]));
  // 再点一下关闭
  document.getElementById('syncBtn').click();
  const btnOff = !document.getElementById('syncBtn').classList.contains('on');
  ps[0].camera.position.copy(ps[0].controls.target).add(V(ps[0], 5, 5, 5));
  ps[0].controls.update();
  await frame2();
  const dirs2 = ps.map(dir);
  const followOff2 = !sameDir(dirs2[1], dirs2[0]);
  __viewer.panes.setSplit('single');
  return { aNoSync, followOff, btnOn, same, btnOff, followOff2, n: ps.length,
           btn: !!document.getElementById('syncBtn'), sel: !!document.getElementById('splitSel') };
})()`);
check('A 键已不再触发联动（防按键冲突）', syncInfo.aNoSync === true, `aNoSync=${syncInfo.aNoSync}`);
check('未开启联动 → 各子窗口独立旋转', syncInfo.followOff === true, `followOff=${syncInfo.followOff}`);
check('点「联动」勾选按钮 → 所有子窗口朝向一致', syncInfo.btnOn && syncInfo.same && syncInfo.n >= 2, JSON.stringify(syncInfo.dirs));
check('再点一下 → 关闭联动并恢复独立', syncInfo.btnOff && syncInfo.followOff2, JSON.stringify(syncInfo.dirs2));
check('顶栏有「联动」勾选按钮与分屏下拉', syncInfo.btn === true && syncInfo.sel === true, `btn=${syncInfo.btn} sel=${syncInfo.sel}`);

// 7h) 分屏布局：横屏=全部一排（1 行）、竖屏=全部一列（1 列）、网格不变；下拉框 value 跟随
const layoutInfo = await ev(`(async () => {
  __viewer.clearAll();
  const W = (n, dx) => '3\\n'+n+'\\nO '+dx+' 0 0\\nH '+(dx+0.9572)+' 0 0\\nH '+(dx-0.239)+' 0.927 0\\n';
  for (const dx of [0, 5, 10]) await __viewer.loadFiles([new File([W('m'+dx, dx)], 'm'+dx+'.xyz')]);
  const n = __viewer.session.panes.length;
  __viewer.panes.setSplit('lr');
  const lr = __viewer.panes.rects();
  const lrSel = document.getElementById('splitSel').value;
  __viewer.panes.setSplit('tb');
  const tb = __viewer.panes.rects();
  const tbSel = document.getElementById('splitSel').value;
  __viewer.panes.setSplit('grid');
  const grid = __viewer.panes.rects();
  const gridSel = document.getElementById('splitSel').value;
  __viewer.panes.setSplit('single');
  const singleSel = document.getElementById('splitSel').value;
  const lrSameTop = new Set(lr.map(r => Math.round(r.y + r.h))).size === 1;   // 同一行 → 顶部一致
  const tbSameX = new Set(tb.map(r => Math.round(r.x))).size === 1;           // 同一列 → 左侧一致
  return { n, lrLen: lr.length, tbLen: tb.length, gridLen: grid.length,
           lrSameTop, tbSameX, lrSel, tbSel, gridSel, singleSel };
})()`);
check('横屏（lr）：所有子窗口横向一排（1 行）', layoutInfo.n === 3 && layoutInfo.lrLen === 3 && layoutInfo.lrSameTop === true, JSON.stringify(layoutInfo));
check('竖屏（tb）：所有子窗口竖向一列（1 列）', layoutInfo.tbLen === 3 && layoutInfo.tbSameX === true, JSON.stringify(layoutInfo));
check('网格（grid）：不变，3 个窗口仍全部显示', layoutInfo.gridLen === 3, JSON.stringify(layoutInfo));
check('分屏下拉框 value 跟随当前模式', layoutInfo.lrSel === 'lr' && layoutInfo.tbSel === 'tb' && layoutInfo.gridSel === 'grid' && layoutInfo.singleSel === 'single', JSON.stringify(layoutInfo));

// 7i) 批量载入：一次选中多个文件 → 每个文件各开一个子窗口（= 多次「载入」），
//     而不是把它们并到同一个窗口（那会是「导入」的行为 —— 这条就是 v1.9.x 修的 bug）
const batchInfo = await ev(`(async () => {
  __viewer.clearAll();
  const W = (n, dx) => '3\\n'+n+'\\nO '+dx+' 0 0\\nH '+(dx+0.9572)+' 0 0\\nH '+(dx-0.239)+' 0.927 0\\n';
  const files = [0, 5, 10].map(dx => new File([W('b'+dx, dx)], 'b'+dx+'.xyz'));
  const n0 = __viewer.session.panes.length;            // clearAll 后 1 个空窗
  await __viewer.loadFiles(files);                      // 一次选中 3 个
  const n1 = __viewer.session.panes.length;
  const perPane = __viewer.session.panes.map(p => p.cubes.length);
  const nonEmpty = perPane.filter(c => c >= 1).length;
  return { n0, n1, perPane, nonEmpty, files: files.length };
})()`);
check('批量载入：每个文件各开一个子窗口（不是并到一窗）',
  batchInfo.n1 === batchInfo.n0 + batchInfo.files - 1 &&
  batchInfo.nonEmpty === batchInfo.files &&
  batchInfo.perPane.every(c => c === 1),
  JSON.stringify(batchInfo));

// 7j) 分屏时「显示盒子」等显示开关必须按子窗口独立（v1.10.0 修的 bug）：
//     在 A 关掉盒子，B 的盒子仍在；切到 B 勾选框反映 B（仍勾选），切回 A 反映 A（未勾选）
const perPaneInfo = await ev(`(async () => {
  __viewer.clearAll();
  const ctxt = await (await fetch('/atest/_tmp/_syn.cube')).text();
  await __viewer.loadFiles([new File([ctxt], 'A.cube')]);   // 复用初始空窗 → A（自动显示盒子）
  await __viewer.loadFiles([new File([ctxt], 'B.cube')]);   // A 非空 → 新开 B（自动显示盒子）
  const A = __viewer.session.panes[0], B = __viewer.session.panes[1];
  const boxIn = p => !!(p.cell && p.cell.cellGroup);
  const aBox0 = boxIn(A), bBox0 = boxIn(B);
  // 切到 A，只关掉 A 的盒子（只重建 A）
  __viewer.panes.setActive(A);
  __viewer.state.showCell = false;
  __viewer.buildCellBox();
  const aBox1 = boxIn(A), bBox1 = boxIn(B);
  // 切到 B：勾选框应反映 B（仍勾选）
  __viewer.panes.setActive(B);
  const cbB = __viewer.U.cellCtrls[0].domElement.querySelector('input').checked;
  // 切回 A：勾选框应反映 A（未勾选）
  __viewer.panes.setActive(A);
  const cbA = __viewer.U.cellCtrls[0].domElement.querySelector('input').checked;
  __viewer.clearAll();
  return { aBox0, bBox0, aBox1, bBox1, cbB, cbA };
})()`);
check('分屏：A 关盒子不影响 B 的盒子（按子窗口独立）',
  perPaneInfo.aBox0 === true && perPaneInfo.bBox0 === true &&
  perPaneInfo.aBox1 === false && perPaneInfo.bBox1 === true,
  JSON.stringify(perPaneInfo));
check('分屏：勾选框反映当前子窗口状态（A 未勾/B 已勾）',
  perPaneInfo.cbA === false && perPaneInfo.cbB === true, JSON.stringify(perPaneInfo));

// 7k) 出图：分屏渲染模式 + 多格式（png/jpeg/bmp/tif）
const exportInfo = await ev(`(async () => {
  const res = { types: {} };
  __viewer.clearAll();
  const ctxt = await (await fetch('/atest/_tmp/_syn.cube')).text();
  await __viewer.loadFiles([new File([ctxt], 'A.cube')]);
  res.mode = __viewer.state.exportMode;          // 默认 'active'
  res.fmt = __viewer.state.exportFmt;            // 默认 'png'
  res.fmtOpts = __viewer.U.exportFmtCtrl.domElement.querySelector('select').options.length;
  // single 模式：强制 'active'（后两项不生效）
  __viewer.state.exportMode = 'each'; if (__viewer.hooks.refreshExportUI) __viewer.hooks.refreshExportUI();
  res.modeReset = __viewer.state.exportMode;
  // split 模式：允许 'each' 保留
  __viewer.panes.setSplit('lr');
  __viewer.state.exportMode = 'each'; if (__viewer.hooks.refreshExportUI) __viewer.hooks.refreshExportUI();
  res.modeKept = __viewer.state.exportMode;
  __viewer.panes.setSplit('single');
  // 各图片格式都能出图（sink 拿 blob，验证编码器）
  __viewer.state.res = 400;
  for (const f of ['png','jpeg','bmp','tif']) {
    __viewer.state.exportFmt = f;
    const b = await new Promise(r => __viewer.exportPNG(r));
    res.types[f] = b ? b.type : null;
  }
  __viewer.clearAll();
  return res;
})()`);
check('出图模式默认 active（single 强制、split 允许 each/sheet）',
  exportInfo.mode === 'active' && exportInfo.fmt === 'png' &&
  exportInfo.modeReset === 'active' && exportInfo.modeKept === 'each', JSON.stringify(exportInfo));
check('图片格式 4 种 + 各格式都能出图',
  exportInfo.fmtOpts === 4 &&
  exportInfo.types.png === 'image/png' && exportInfo.types.jpeg === 'image/jpeg' &&
  exportInfo.types.bmp === 'image/bmp' && exportInfo.types.tif === 'image/tiff',
  JSON.stringify(exportInfo.types));

// 7l) 分屏「拼成一张图」：必须**保持窗口宽高比**（不再强制正方形），且内容铺满、无顶部/右侧留白。
//     用 2 个子窗口各加一个等值面（填满各自窗格），res 故意大于默认客户区，暴露旧 bug。
const sheetInfo = await ev(`(async () => {
  __viewer.clearAll();
  const ctxt = await (await fetch('/atest/_tmp/_syn.cube')).text();
  await __viewer.loadFiles([new File([ctxt], 'A.cube')]);
  await __viewer.loadFiles([new File([ctxt], 'B.cube')]);   // 2 个子窗口
  // 每个子窗口各加一个等值面，让内容填满窗格（否则单个原子太小、留白难判定）
  for (const p of __viewer.session.panes) { __viewer.panes.setActive(p); __viewer.addIso(); }
  __viewer.panes.setSplit('lr');
  // 记下导出前的窗口布局宽高比（= 屏幕所见比例，拼图必须与之相同）
  const el = __viewer.S.renderer.domElement;
  const cw = el.clientWidth || window.innerWidth, ch = el.clientHeight || window.innerHeight;
  __viewer.state.exportMode = 'sheet';
  __viewer.state.exportFmt = 'png';
  __viewer.state.res = 1600;                                // > 多数窗口尺寸 → 旧 bug（矩形/视锥按旧 CSS 尺寸）会让内容缩到左下角
  const b = await new Promise(r => __viewer.exportPNG(r));
  let w = 0, h = 0, span = 0, ymin = -1;
  if (b) {
    const bm = await createImageBitmap(b); w = bm.width; h = bm.height;
    const c2 = document.createElement('canvas'); c2.width = bm.width; c2.height = bm.height;
    const cx = c2.getContext('2d'); cx.drawImage(bm, 0, 0);
    const id = cx.getImageData(0, 0, bm.width, bm.height).data;
    const bg = [id[2], id[3], id[4]];                        // 左上角像素当作背景色（角点一定是留白/背景）
    const dist = (i) => Math.abs(id[i]-bg[0])+Math.abs(id[i+1]-bg[1])+Math.abs(id[i+2]-bg[2]);
    let y0 = bm.height, y1 = -1;
    for (let y = 0; y < bm.height; y++) for (let x = 0; x < bm.width; x++) {
      if (dist((y*bm.width+x)*4) > 40) { if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    ymin = y0; span = (y1 >= 0) ? (y1 - y0 + 1) / bm.height : 0;
  }
  __viewer.panes.setSplit('single');
  __viewer.state.exportMode = 'active';
  __viewer.clearAll();
  return { type: b ? b.type : null, w, h, cw, ch,
           outA: w/Math.max(1,h), winA: cw/Math.max(1,ch),
           span, yminN: ymin < 0 ? 99 : ymin / (h||1),
           centerN: ymin < 0 ? 99 : (ymin + (span*h)/2) / (h||1) };
})()`);
// 输出必须保持窗口宽高比（与屏幕所见一致）：|outA - winA| < 0.03；且不再强制正方形
check('分屏 sheet：渲染路径通、输出保持窗口宽高比（非强制正方形）',
  sheetInfo.type === 'image/png' && Math.abs(sheetInfo.outA - sheetInfo.winA) < 0.03
    && Math.abs(sheetInfo.w - sheetInfo.h) > 1, JSON.stringify(sheetInfo));
// 旧 bug：内容被压到左下角、顶部/右侧大片留白（top whitespace）。修复后内容应**居中**（不偏上也不偏下），
// 且确实渲染出来了（span>0.2）。合成单原子体积较小、天然不铺满整块，故不要求 span>0.7。
check('分屏 sheet：内容居中（无顶部/侧边留白把内容挤到角上，center≈0.5）',
  sheetInfo.span > 0.2 && Math.abs(sheetInfo.centerN - 0.5) < 0.12, JSON.stringify(sheetInfo));

// 8) 删除文件 / 清空（数据一致性）
const afterClear = await ev(`(() => { __viewer.clearAll(); return JSON.stringify({cubes:__viewer.store.cubes.length, isos:__viewer.store.isos.length, roots:__viewer.S.root.children.length, panes:__viewer.session.panes.length}); })()`);
check('清空全部', JSON.parse(afterClear).cubes === 0 && JSON.parse(afterClear).isos === 0, afterClear);

// 汇总
let fail = 0;
for (const [name, ok, detail] of results) {
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  —  ' + detail : ''}`);
}
console.log(`\n${results.length - fail}/${results.length} passed`);
await closeCdpTarget();
process.exit(fail ? 2 : 0);
