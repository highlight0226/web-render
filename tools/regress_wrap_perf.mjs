// regress_wrap_perf.mjs -- v1.14.0 周期性折叠 + 大体系性能（真实 System_27.xtd）
//
// 夹具：atest/System_27.xtd（MS 24.1 导出的轨迹索引，6.3 MB / 12693 原子 / 11078 显式键）、
//       atest/System_27.bmp（MS 直出的参考图）。本脚本会生成三张折叠模式截图到 atest/ 供肉眼对照。
//
// 用法：
//   1) 起服务器：python -m http.server 8000 --bind 127.0.0.1（根目录 web-render/）
//   2) 起无头浏览器：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_wrap_perf.mjs [--cdp 9282] [--base http://127.0.0.1:8000] [--shots]
//
// 退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const SHOTS = argv.includes('--shots');
const here = path.dirname(fileURLToPath(import.meta.url));
const atest = path.join(here, '..', 'atest');
const XTD = path.join(atest, 'System_27.xtd');
if (!fs.existsSync(XTD)) {
  // 大夹具（12693 原子）不入库，缺失属**跳过**而非失败 → 退出码 0，
  // 与「有失败项」的 exit 2 区分开（run_browser_regress 据此标 SKIP）。
  console.log('SKIP  缺少夹具 atest/System_27.xtd（不入库，需自行准备）');
  process.exit(0);
}

const PORT = Number(argOf('--cdp', process.env.CDP_PORT || 9282));
const BASE = argOf('--base', process.env.APP_BASE || 'http://127.0.0.1:8000');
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
// 让 target 成为前台标签：后台标签的 rAF 会被浏览器节流甚至暂停，
// 而 rebuildAll 的 busyYield() 要等两帧 → 不 bringToFront 会把「加载」测成几十秒的假慢。
await send('Page.bringToFront', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
await send('Network.clearBrowserCache', {}, sessionId);
await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 820, deviceScaleFactor: 1, mobile: false }, sessionId);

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
async function shot(name) {
  const m = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
  if (m.result && m.result.data) {
    const f = path.join(atest, name);
    fs.writeFileSync(f, Buffer.from(m.result.data, 'base64'));
    console.log(`  · 截图 ${f} (${fs.statSync(f).size} bytes)`);
  }
}

// ============ 载入真实 6.3 MB .xtd ============
console.log('\n=== 载入 System_27.xtd（6.3 MB，MS 24.1）===');
const t0 = Date.now();
await send('Page.navigate', { url: `${BASE}/index.html?load=/atest/System_27.xtd` }, sessionId);
let ready = false;
for (let i = 0; i < 160; i++) {
  ready = await ev(`(() => {
    const V = window.__viewer; if (!V) return false;
    const p = V.session.active;
    return !!(V.store.cubes.length && p && p.mol && p.mol.molGroup && p.mol.molGroup.children.length);
  })()`);
  if (ready) break;
  await sleep(200);
}
const loadMs = Date.now() - t0;
check('真实 .xtd 载入完成（含解析 + 建场景 + 取景）', ready === true, `${loadMs} ms`);
check('载入耗时 < 8 s（含 6.3 MB 文本读取 + 解析 + 建场景）', loadMs < 8000, `${loadMs} ms`);
if (!ready) { await closeCdpTarget(); process.exit(2); }

const info = await ev(`(() => {
  const V = __viewer, c = V.store.cubes[V.state.molCube], C = V.cell.vectors(c);
  return { kind: c.kind, name: c.name, atoms: c.atoms.length, bonds: (c.bonds||[]).length,
    hasCell: c.hasCell, cell: C.map(v=>v.map(x=>+x.toFixed(3))),
    warnings: c.warnings, frames: (c.frames||[]).length,
    wrapCtrlVisible: V.U.wrapCtrl.domElement.style.display === '',
    modes: Object.keys(V.wrap.modes).length };
})()`);
check('运行时版本为 v1.x 发行号', /^v1\.\d+\.\d+$/.test(await ev('__viewer.version')), await ev('__viewer.version'));
check('按扩展名命中 xtd reader（MS 24.1 的 <XSD> 根）', info.kind === 'xtd', String(info.kind));
check('原子数 = 12693（跳过 736 个 ImageOf 镜像引用）', info.atoms === 12693, String(info.atoms));
check('显式键数 = 11078', info.bonds === 11078, String(info.bonds));
check('周期晶胞 34.34 × 34.34 × 105.51 Å',
  info.hasCell && Math.abs(info.cell[0][0] - 34.344) < 0.01 && Math.abs(info.cell[2][2] - 105.506) < 0.01,
  JSON.stringify(info.cell));
check('解析提示已收敛（≤4 条，不再逐条刷 736 次）', info.warnings.length <= 4, JSON.stringify(info.warnings));
check('提示含超范围坐标 + 镜像引用 + .trj 不解析',
  info.warnings.some(w => w.includes('6327')) && info.warnings.some(w => w.includes('镜像原子引用'))
  && info.warnings.some(w => w.includes('.trj')));
check('有晶胞时「周期性折叠」控件可见 + 三种模式', info.wrapCtrlVisible && info.modes === 3,
  `${info.wrapCtrlVisible}/${info.modes}`);
const place = await ev(`(() => {
  const V = __viewer;
  return { inFolder: V.U.molPeriodicFolder.domElement.contains(V.U.wrapCtrl.domElement),
           inMolTop: V.U.molFolder.domElement === V.U.wrapCtrl.domElement.parentElement };
})()`);
check('「折叠进盒子」控件已移入「周期性显示」分组内（不再是分子根下的独立项）',
  place.inFolder === true, JSON.stringify(place));

// ============ 渲染架构 / draw call ============
console.log('\n=== InstancedMesh 渲染与 draw call ===');
const perf = await ev(`(async () => {
  const V = __viewer, p = V.session.active, g = p.mol.molGroup;
  const kids = g.children;
  const inst = kids.filter(o => o.isInstancedMesh);
  const instances = inst.reduce((s,o)=>s+o.count,0);
  const m = await import('/src/view/scene.js');
  const r = V.S.renderer;
  const old = r.info.autoReset;
  r.info.autoReset = false; r.info.reset();
  m.renderAll({ hideGizmo: true });
  const calls = r.info.render.calls;
  const triangles = r.info.render.triangles;
  r.info.autoReset = old;
  const t1 = performance.now(); V.buildMolecule(); const buildMs = performance.now() - t1;
  return { kids: kids.length, inst: inst.length, instances, calls, triangles, buildMs,
    names: inst.slice(0,5).map(o=>o.name),
    hasBounds: inst.every(o => !!o.boundingBox && !!o.boundingSphere) };
})()`);
check('分子层全部是 InstancedMesh（不再是 3.6 万个独立 Mesh）',
  perf.inst === perf.kids && perf.inst > 0, `kids=${perf.kids} inst=${perf.inst}`);
check('按元素分组后网格数 < 30', perf.inst < 30, `inst=${perf.inst} 例：${perf.names.join(', ')}`);
check('实例总数 ≈ 球 + 棍段（约 3.5 万）', perf.instances > 30000, String(perf.instances));
check('一次 renderAll 的 draw call < 100（改造前约 3.6 万）', perf.calls < 100, `calls=${perf.calls}`);
check('LOD 后三角形 < 300 万（高模约 975 万）', perf.triangles < 3000000, `tris=${perf.triangles}`);
check('LOD 开关默认「自动」且已生效（Lambert 材质）',
  (await ev(`__viewer.U.lodCtrl.getValue()`)) === 'auto'
  && (await ev(`__viewer.session.active.mol.atomMats.every(m => m.userData.simple === true)`)) === true,
  `tris=${perf.triangles}`);
check('每个 InstancedMesh 都算了包围盒/包围球（防转视角整块消失）', perf.hasBounds === true);
check('buildMolecule 重建耗时 < 1500 ms', perf.buildMs < 1500, `${perf.buildMs.toFixed(0)} ms`);

// ============ 三种折叠模式 ============
console.log('\n=== 三模式折叠 / 无损恢复 ===');
const modes = await ev(`(() => {
  const V = __viewer, c = V.store.cubes[V.state.molCube];
  const C = V.cell.vectors(c), o = c.origin || [0,0,0];
  const orig = c.atoms.map(a => a.xyz.slice());
  const ranges = {}, stats = {};
  const dist = (p,q) => Math.hypot(p[0]-q[0],p[1]-q[1],p[2]-q[2]);
  let bondLensOff = null, bondLensMol = null;
  for (const m of ['off','atom','molecule']) {
    const r = V.wrap.atoms(c.atoms, C, o, m, { bonds: c.bonds });
    const xs = r.atoms.map(a=>a.xyz[0]), ys = r.atoms.map(a=>a.xyz[1]);
    ranges[m] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    stats[m] = r.stats;
    if (m === 'off') bondLensOff = c.bonds.slice(0,200).map(b=>dist(r.atoms[b.i].xyz,r.atoms[b.j].xyz));
    if (m === 'molecule') bondLensMol = c.bonds.slice(0,200).map(b=>dist(r.atoms[b.i].xyz,r.atoms[b.j].xyz));
  }
  const maxBondDiff = Math.max(...bondLensOff.map((v,i)=>Math.abs(v-bondLensMol[i])));
  return { ranges, stats, maxBondDiff, origIntact: c.atoms.every((a,i)=>a.xyz.every((v,k)=>v===orig[i][k])) };
})()`);
const R = modes.ranges;
check('不折叠：x 跨多个周期（-98…100 Å）', R.off[0] < -90 && R.off[1] > 90, JSON.stringify(R.off));
check('逐原子折叠：全部收进盒子 x∈[0,34.34]、y∈[0,34.34]',
  R.atom[0] >= -1e-6 && R.atom[1] <= 34.345 && R.atom[2] >= -1e-6 && R.atom[3] <= 34.345,
  JSON.stringify(R.atom.map(v => +v.toFixed(2))));
check('按分子折叠：成键分子整体平移，边缘少量探出盒外（≈MS 直出图）',
  R.molecule[0] < 0 && R.molecule[1] > 34.34 && R.molecule[0] > -20 && R.molecule[1] < 60,
  JSON.stringify(R.molecule.map(v => +v.toFixed(2))));
check('按分子折叠：抽样 200 根键的键长完全不变（分子没被拆开）',
  modes.maxBondDiff < 1e-6, `maxDiff=${modes.maxBondDiff}`);
check('按分子折叠：识别出 1696 个连通分子', modes.stats.molecule.groups === 1696,
  String(modes.stats.molecule.groups));
check('三种模式都未改动 cube.atoms（恢复无损）', modes.origIntact === true);

const cycle = await ev(`(() => {
  const V = __viewer, c = V.store.cubes[V.state.molCube];
  const snap = c.atoms.map(a=>a.xyz.slice());
  const box = () => { const g=V.session.active.mol.molGroup; let lo=Infinity,hi=-Infinity;
    g.traverse(o=>{ if(o.isInstancedMesh && o.boundingBox){ lo=Math.min(lo,o.boundingBox.min.x); hi=Math.max(hi,o.boundingBox.max.x); }});
    return [lo,hi]; };
  V.state.atomWrap='off'; V.buildMolecule(); const b0=box();
  V.state.atomWrap='molecule'; V.buildMolecule(); V.frameCamera(); const b1=box();
  V.state.atomWrap='atom'; V.buildMolecule(); V.frameCamera(); const b2=box();
  V.state.atomWrap='off'; V.buildMolecule(); V.frameCamera(); const b3=box();
  return { b0,b1,b2,b3, restored: c.atoms.every((a,i)=>a.xyz.every((v,k)=>v===snap[i][k])),
    mode: V.state.atomWrap, label: V.U.wrapCtrl.getValue() };
})()`);
check('面板切换 off→molecule→atom→off，画面范围随之变化',
  cycle.b0[0] < -90 && cycle.b2[0] >= -1 && cycle.b1[0] < cycle.b2[0],
  JSON.stringify([cycle.b0, cycle.b1, cycle.b2].map(b => b.map(v => +v.toFixed(1)))));
check('切回「不折叠」后画面与最初完全一致（↺ 恢复有效）',
  Math.abs(cycle.b3[0] - cycle.b0[0]) < 1e-6 && Math.abs(cycle.b3[1] - cycle.b0[1]) < 1e-6,
  JSON.stringify(cycle.b3.map(v => +v.toFixed(1))));
check('恢复后原始原子坐标逐位不变 + 下拉回到 off',
  cycle.restored && cycle.mode === 'off', `${cycle.mode} / ${cycle.label}`);

// ============ 逐原子折叠：跨周期键被截断进盒子（不穿盒）============
console.log('\n=== 逐原子折叠：全部收进单元晶胞，跨周期键在边缘截断 ===');
const foldBox = await ev(`(() => {
  const V = __viewer, p = V.session.active;
  const read = (mode) => {
    V.state.atomWrap = mode; V.buildMolecule();
    let mn = Infinity, mx = -Infinity, neg = 0;
    p.mol.molGroup.children.forEach(o => {
      if (!o.isInstancedMesh) return;
      const arr = o.instanceMatrix.array;
      for (let i = 0; i < o.count; i++) {
        const x = arr[i*16+12], y = arr[i*16+13], z = arr[i*16+14];
        mn = Math.min(mn, x, y, z); mx = Math.max(mx, Math.abs(x), Math.abs(y), Math.abs(z));
        if (x < -0.25 || y < -0.25 || z < -0.25) neg++;
      }
    });
    return { mn, mx, neg };
  };
  const off = read('off'), atom = read('atom');
  V.state.atomWrap = 'off'; V.buildMolecule();
  return { off, atom };
})()`);
check('逐原子折叠：所有实例都在单元晶胞内（仅盒壁处双键的亚 Å 偏移，无穿盒长棍）',
  foldBox.atom.neg <= 8 && foldBox.atom.mn > -0.5, `neg=${foldBox.atom.neg} min=${foldBox.atom.mn.toFixed(3)}`);
check('不折叠：实例中心跨多个周期（min 为负、范围远超单元晶胞）',
  foldBox.off.mn < -50 && foldBox.off.mx > foldBox.atom.mx,
  `off(min=${foldBox.off.mn.toFixed(1)},max=${foldBox.off.mx.toFixed(1)}) atom(max=${foldBox.atom.mx.toFixed(1)})`);
check('折叠不增加 draw call（仍是 ~21 个实例网格）',
  (await ev(`(() => { const p=__viewer.session.active; return p.mol.molGroup.children.filter(o=>o.isInstancedMesh).length; })()`)) < 30);

// ============ per-pane 隔离 ============
console.log('\n=== 分屏：折叠设置按子窗口独立 ===');
const panes = await ev(`(async () => {
  const V = __viewer;
  const p0 = V.panes.active();
  V.state.atomWrap = 'molecule'; V.buildMolecule();
  const txt = '3\\nsmall\\nC 0 0 0\\nO 1.2 0 0\\nH -0.5 0.9 0\\n';
  await V.loadFiles([new File([txt], 'mini.xyz')]);
  const p1 = V.panes.active();
  const wd = p => { const c = p.cubes[p.molCube]; return p.molDisp.get(c).atomWrap; };
  const wrap1 = wd(p1);
  V.state.atomWrap = 'off';
  V.panes.setActive(p0);
  return { n: V.panes.list().length, wrap0: V.state.atomWrap, wrap0raw: wd(p0),
    wrap1, ctrl: V.U.wrapCtrl.getValue(), visible0: V.U.wrapCtrl.domElement.style.display,
    visible1: wrap1 };
})()`);
check('载入第二个文件 → 新子窗口，折叠设置不串台',
  panes.n === 2 && panes.wrap0 === 'molecule' && panes.wrap1 === 'molecule',
  JSON.stringify([panes.n, panes.wrap0, panes.wrap1]));
check('切回原窗口后面板回填它自己的折叠模式', panes.wrap0raw === 'molecule', panes.ctrl);

// ============ 截图（可选，用于和 MS 的 System_27.bmp 对照）============
if (SHOTS) {
  console.log('\n=== 生成三模式截图（线式 + front 视图，对照 MS 直出图）===');
  await ev(`(async () => {
    const V = __viewer;
    V.panes.setActive(V.panes.list()[0]);
    V.state.molMode = 'line'; V.state.showCell = true; V.state.showAxes = false;
    V.state.atomWrap = 'off'; V.buildMolecule(); V.frameCamera(); V.setViewPreset('front');
  })()`);
  for (const [m, f] of [['off', '_wrap_off.png'], ['atom', '_wrap_atom.png'], ['molecule', '_wrap_molecule.png']]) {
    await ev(`(() => { const V=__viewer; V.state.atomWrap='${m}'; V.buildMolecule(); V.frameCamera(); V.setViewPreset('front'); return 1; })()`);
    await sleep(500);
    await shot(f);
  }
}

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
console.log(`载入 ${loadMs} ms / 重建 ${perf.buildMs.toFixed(0)} ms / draw call ${perf.calls} / 三角形 ${perf.triangles} / 实例 ${perf.instances}`);
await closeCdpTarget();
process.exit(failed.length ? 2 : 0);
