// regress_2d_cif.mjs -- atest/layer_cif/ 73 个真实二维材料（按 layer group 组织）的全量验证
//
// 断言：
//   · 每个 CIF 都能载入、被判定为二维候选，并按 2D Bravais 出平面 BZ 与 k-path
//   · 5 种 2D Bravais（HEX2D / SQR / RECT / CRECT / OBL）都被覆盖
//   · 文件名里的 LG 编号与 index.json 一致；层群覆盖面与 README 声明一致（73/80）
//   · 3D 场景里 BZ 组确实建出网格与文字标签（显示检查）
//   · 手动切回「按三维」后同一结构仍走 HPKOT 标准路径
//
// 用法（前置条件同其它回归脚本）：
//   1) 起服务器：python -m http.server 8000（根目录 web-render/）
//   2) 起无头浏览器：msedge --headless=new --no-proxy-server --disable-gpu \
//        --enable-unsafe-swiftshader --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_2d_cif.mjs [--cdp 9282] [--base http://127.0.0.1:8000]

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(argOf('--cdp', process.env.CDP_PORT || 9282));
const BASE = argOf('--base', process.env.APP_BASE || 'http://127.0.0.1:8000');
const here = path.dirname(fileURLToPath(import.meta.url));

// 本地索引（与网页无关，纯做一致性核对）
const dir = path.join(here, '..', 'atest', 'layer_cif');
const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf-8'));
const MISSING = [19, 30, 49, 53, 73, 75, 76];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jget = async p => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();
const ver = await jget('/json/version');
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise(r => (ws.onopen = r));
let seq = 0; const pending = new Map();
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params, sessionId) => new Promise(res => {
  const i = ++seq; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params, sessionId }));
});
const { result: { targetId } } = await send('Target.createTarget', { url: 'about:blank' });
installCdpCleanup({ send, ws, targetId });
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
await send('Page.bringToFront', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
await send('Network.clearBrowserCache', {}, sessionId);
await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);

async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (m.result && m.result.exceptionDetails) {
    const d = m.result.exceptionDetails;
    return { __err: (d.exception && d.exception.description) || d.text };
  }
  return m.result.result.value;
}
const results = [];
const check = (name, ok, detail) => {
  results.push([name, !!ok]);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined && detail !== '' ? '  —  ' + detail : ''}`);
};

await send('Page.navigate', { url: `${BASE}/index.html` }, sessionId);
for (let i = 0; i < 120; i++) { if (await ev('!!window.__viewer')) break; await sleep(250); }

// ============ 0. 载入时的维度显示策略（三维默认开 / 二维默认关+提示） ============
console.log('\n=== 载入时按维度自动设置 BZ 显示 ===');
const loadPolicy = await ev(`(async () => {
  const V = __viewer;
  const out = {};
  for (const [key, url] of [['3d', '/atest/kpath_cif/aP3_COD1000072.cif'],
                            ['2d', '/atest/layer_cif/LG080_C_2dm3993.cif']]) {
    V.clearAll();
    const txt = await (await fetch(url)).text();
    await V.loadFiles([new File([txt], key + '.cif')]);
    out[key] = {
      showBZ: !!V.state.showBZ,
      status: document.getElementById('status').textContent,
      k2dVisible: !!(V.U.bzModeCtrl && V.U.bzModeCtrl.domElement && V.U.bzModeCtrl.domElement.style.display !== 'none'),
      switchName: (V.U.bzShowCtrl && V.U.bzShowCtrl._name) || '',
      checkbox: (() => { const el = V.U.bzShowCtrl && V.U.bzShowCtrl.domElement
        && V.U.bzShowCtrl.domElement.querySelector('input[type=checkbox]'); return el ? !!el.checked : null; })(),
      hasGroup: !!V.bz.state().group,
    };
  }
  return out;
})()`);
check('三维结构载入后默认不显示 BZ/k-path（与二维统一）', loadPolicy && loadPolicy['3d'].showBZ === false,
  JSON.stringify([loadPolicy && loadPolicy['3d'].showBZ, loadPolicy && loadPolicy['3d'].hasGroup]));
check('三维结构不显示二维切换开关（显示开关名为「显示倒空间与k-path」）',
  loadPolicy && loadPolicy['3d'].switchName === '显示倒空间与k-path' && !loadPolicy['3d'].k2dVisible,
  JSON.stringify([loadPolicy && loadPolicy['3d'].switchName, loadPolicy && loadPolicy['3d'].k2dVisible]));
check('二维结构载入后默认不显示 BZ/k-path', loadPolicy && loadPolicy['2d'].showBZ === false,
  JSON.stringify(loadPolicy && loadPolicy['2d']));
check('二维结构载入时状态栏提示「当前结构为二维层状结构」',
  loadPolicy && loadPolicy['2d'].status.includes('当前结构为二维层状结构'),
  loadPolicy && loadPolicy['2d'].status);
check('载入后复选框与 state.showBZ 同步（点一次即可显示）',
  loadPolicy && ['3d','2d'].every(k => loadPolicy[k].checkbox === loadPolicy[k].showBZ),
  JSON.stringify(['3d', loadPolicy && loadPolicy['3d'].checkbox, loadPolicy && loadPolicy['3d'].showBZ,
                  '2d', loadPolicy && loadPolicy['2d'].checkbox, loadPolicy && loadPolicy['2d'].showBZ]));
check('二维结构显示开关名为「显示倒空间与k-path」且出现二维切换开关',
  loadPolicy && loadPolicy['2d'].switchName === '显示倒空间与k-path' && loadPolicy['2d'].k2dVisible,
  JSON.stringify([loadPolicy && loadPolicy['2d'].switchName, loadPolicy && loadPolicy['2d'].k2dVisible]));

// ============ 1. 夹具自身的一致性（不需要浏览器） ============
console.log('\n=== 夹具一致性（index.json / 文件名 / 覆盖面）===');
check('layer_cif 共 73 个 CIF', index.length === 73, String(index.length));
check('每个文件的 LG 编号唯一且与文件名一致',
  index.every(r => r.file.startsWith(`LG${String(r.lg).padStart(3, '0')}_`) && fs.existsSync(path.join(dir, r.file))),
  index.filter(r => !r.file.startsWith(`LG${String(r.lg).padStart(3, '0')}_`)).map(r => r.file).join(','));
const lgs = index.map(r => r.lg).sort((a, b) => a - b);
check('覆盖 73 个不同层群，缺的正好是 19/30/49/53/73/75/76',
  new Set(lgs).size === 73 && MISSING.every(n => !lgs.includes(n))
  && Array.from({ length: 80 }, (_, i) => i + 1).filter(n => !lgs.includes(n)).join() === MISSING.join(),
  `缺：${Array.from({ length: 80 }, (_, i) => i + 1).filter(n => !lgs.includes(n)).join(',')}`);
check('所有层群都带 spglib 符号、原子数 ≥ 1、c 为真空方向（c > a 且 c > b）',
  index.every(r => r.sym && r.nat >= 1 && r.c > Math.max(r.a, r.b)), '');

// ============ 2. 逐个载入：2D 检测 / BZ / k-path / 显示 ============
console.log('\n=== 逐个载入：二维检测 / 平面 BZ / 2D k-path / 三维显示 ===');
const sweep = await ev(`(async () => {
  const V = __viewer;
  V.state.bzDimMode = "2d";
  const list = await (await fetch('/atest/layer_cif/')).text();
  const files = [...list.matchAll(/href="([^"]+\\.cif)"/g)].map(m => m[1]).sort();
  const rows = [], errors = [];
  for (const fn of files) {
    try {
      V.clearAll();
      const txt = await (await fetch('/atest/layer_cif/' + fn)).text();
      await V.loadFiles([new File([txt], fn)]);
      const c = V.store.cubes[V.state.molCube];
      const p = V.kpath.current();
      if (!p) { errors.push([fn, 'no plan']); continue; }
      const defaultShowBZ = V.state.showBZ;   // 载入后、未手动点开时的默认值：二维应为 false
      const switchName = V.U.bzShowCtrl && V.U.bzShowCtrl._name;
      V.state.showBZ = true; V.hooks.refreshBZUI();
      const st = V.bz.state(), g = st && st.group;
      let meshes = 0, sprites = 0;
      if (g) g.traverse(o => { if (o.isSprite) sprites++; else if (o.isMesh) meshes++; });
      // 二维也按三维方式画原胞小盒：打开开关 → 应出现 primitive-cell-mini 组
      V.state.showPrimitiveCell = true; V.hooks.refreshBZUI();
      const primGroup = V.session.active.primitiveCell && V.session.active.primitiveCell.group;
      const primName = primGroup && primGroup.name;
      V.state.showPrimitiveCell = false; V.hooks.refreshBZUI();
      rows.push({ fn, nat: c.atoms.length, dim: p.dim, lattice: p.lattice,
        path: p.pathString, seg: p.segments.length, faces: p.bzInfo.faces,
        verts: p.bzInfo.vertices, meshes, sprites, primName: primName || '',
        bzOk: !!(p.bz && p.bz.valid),
        k2dVisible: !!(V.U.bzModeCtrl && V.U.bzModeCtrl.domElement && V.U.bzModeCtrl.domElement.style.display !== 'none'),
        showBZ: !!defaultShowBZ, switchName: switchName || '' });
    } catch (e) { errors.push([fn, e.message]); }
  }
  return { n: files.length, rows, errors };
})()`);
if (sweep && sweep.rows) {
  console.log('  文件 | 原子 | 维度 | 2D Bravais | 段 | BZ(面/顶点) | mesh/sprite | 路径');
  for (const r of sweep.rows) {
    console.log(`  ${r.fn} | ${r.nat} | ${r.dim} | ${r.lattice} | ${r.seg} | ${r.faces}/${r.verts} | ${r.meshes}/${r.sprites} | ${String(r.path).slice(0, 40)}`);
  }
}
const rows = (sweep && sweep.rows) || [];
check('73 个文件全部载入并规划成功（无异常）',
  sweep && sweep.n === 73 && rows.length === 73 && sweep.errors.length === 0,
  JSON.stringify({ n: sweep && sweep.n, ok: rows.length, errors: sweep && sweep.errors.slice(0, 3) }));
const not2d = rows.filter(r => r.dim !== '2d');
check('全部被判定为二维（dim=2d）', rows.length === 73 && not2d.length === 0,
  not2d.map(r => `${r.fn}:${r.dim}`).join(', '));
const badLat = rows.filter(r => !/^2d-(hex|square|rect|crect|oblique)$/.test(String(r.lattice)));
check('全部落到 5 种 2D Bravais 之一', badLat.length === 0, badLat.map(r => `${r.fn}:${r.lattice}`).join(', '));
const latSet = [...new Set(rows.map(r => r.lattice))].sort();
check('5 种 2D Bravais 全覆盖（hex/square/rect/crect/oblique）', latSet.length === 5, latSet.join(','));
check('二维 BZ 都是单个平面多边形（faces=1）', rows.every(r => r.faces === 1), 
  rows.filter(r => r.faces !== 1).map(r => `${r.fn}:${r.faces}`).join(', '));
check('每条路径都有线段，且无越界', rows.every(r => r.seg > 0 && r.bzOk),
  rows.filter(r => !(r.seg > 0 && r.bzOk)).map(r => r.fn).join(', '));
const noDraw = rows.filter(r => !(r.meshes > 0 && r.sprites > 0));
check('二维结构按三维方式画出原胞小盒（primitive-cell-mini）',
  rows.every(r => r.primName === 'primitive-cell-mini'),
  rows.filter(r => r.primName !== 'primitive-cell-mini').map(r => `${r.fn}:${r.primName}`).join(', '));
check('每个结构在 3D 里都画出 BZ 网格与高对称点标签', noDraw.length === 0,
  noDraw.map(r => `${r.fn}:${r.meshes}/${r.sprites}`).join(', '));
check('二维结构显示「按【2D / 3D】生成 BZ/k-path」两档开关', rows.every(r => r.k2dVisible),
  rows.filter(r => !r.k2dVisible).map(r => r.fn).join(', '));
check('二维结构默认不显示 BZ（与三维统一，提示后由用户点开）', rows.every(r => !r.showBZ),
  rows.filter(r => r.showBZ).map(r => r.fn).join(', '));
check('显示开关两种维度下都叫「显示倒空间与k-path」',
  rows.every(r => r.switchName === '显示倒空间与k-path'),
  rows.filter(r => r.switchName !== '显示倒空间与k-path')[0]?.switchName || '');

// ============ 3. 用户切回「按三维」仍能出 HPKOT 路径 ============
console.log('\n=== 切回「按三维」：同一结构走 HPKOT 标准路径 ===');
const back3d = await ev(`(async () => {
  const V = __viewer;
  V.clearAll();
  const txt = await (await fetch('/atest/layer_cif/LG080_C_2dm3993.cif')).text();
  await V.loadFiles([new File([txt], 'LG080_C_2dm3993.cif')]);
  V.state.bzDimMode = "3d"; V.hooks.refreshBZUI();
  const p3 = V.kpath.current();
  const out = { dim3: p3 && p3.dim, lattice3: p3 && p3.lattice, path3: p3 && p3.pathString,
    seg3: p3 && p3.segments.length, variant3: p3 && p3.variant };
  V.state.bzDimMode = "2d"; V.hooks.refreshBZUI();
  const p2 = V.kpath.current();
  out.dim2 = p2 && p2.dim; out.path2 = p2 && p2.pathString;
  V.clearAll();
  await V.loadFiles([new File([txt], 'LG080_C_2dm3993.cif')]);
  out.dimAuto = V.kpath.current() && V.kpath.current().dim;
  return out;
})()`);
check('graphene 切「按三维」→ HPKOT hP 路径（含 Γ–M–K–Γ 与 A–L–H）',
  back3d && back3d.dim3 === '3d' && /Γ–M–K–Γ/.test(back3d.path3 || '') && /A–L–H/.test(back3d.path3 || ''),
  JSON.stringify(back3d));
check('切「按二维」→ HEX2D 的 Γ–M–K–Γ', back3d && back3d.dim2 === '2d' && back3d.path2 === 'Γ–M–K–Γ', back3d && back3d.path2);
check('重载后回到默认二维路径', back3d && back3d.dimAuto === '2d', back3d && back3d.dimAuto);

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
await closeCdpTarget();
process.exit(failed.length ? 2 : 0);
