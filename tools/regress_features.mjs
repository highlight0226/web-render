// regress_features.mjs -- v1.11.0 三个新特性的端到端验证（无头 Edge + CDP）
//
//   · 功能一  周期性参数：显示 + 自定义，「边长+夹角」⇄「基矢 3×3」双向联动、手动指定晶胞
//   · 功能二  键型多样化：双键 / 三键 / 虚线 / 一实一虚（按文件键级或界面强制）
//   · 功能三  多帧（轨迹）：帧序数**从 0 起**，按子窗口存 → 分屏可停在不同帧
//
// 用法（与 tools/regress.mjs 相同的前置条件）：
//   1) 起服务器：serve.bat（http://127.0.0.1:8000/，根目录必须是 web-render/）
//   2) 起无头浏览器：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_features.mjs [--cdp 9282] [--base http://127.0.0.1:8000]
//
// 测试夹具由本脚本**现场合成**到 atest/_tmp/，不需要额外准备。
// （_syn.cube 若缺失也会按 regress.mjs 的同参数补一份，两个脚本可独立运行。）
// 退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

// ---- 现场合成夹具 ----
const here = path.dirname(fileURLToPath(import.meta.url));
const atest = path.join(here, '..', 'atest', '_tmp');
fs.mkdirSync(atest, { recursive: true });
// 苯环 12 原子（6 C + 6 H，C–C 1.398 Å）——键级相关断言全用它，脚本自带不依赖 atest 里的人工夹具
const BENZ_C = [[1.3980,0,0],[0.6990,1.2107,0],[-0.6990,1.2107,0],[-1.3980,0,0],[-0.6990,-1.2107,0],[0.6990,-1.2107,0]];
const BENZ_H = [[2.4840,0,0],[1.2420,2.1512,0],[-1.2420,2.1512,0],[-2.4840,0,0],[-1.2420,-2.1512,0],[1.2420,-2.1512,0]];
const fmt = v => v.map(x => x.toFixed(4).padStart(10)).join('');

const FIX = {
  '_traj.xyz': ['2', 'frame zero', 'C 0.000 0.000 0.000', 'C 1.340 0.000 0.000',
                '2', 'frame one',  'C 0.000 0.000 0.500', 'C 1.340 0.000 0.500',
                '2', 'frame two',  'C 0.000 0.000 1.000', 'C 1.340 0.000 1.000'].join('\n'),
  '_dbl.mol2': ['@<TRIPOS>MOLECULE', 'ethene', '4 3 0 0 0', 'SMALL', 'NO_CHARGES',
                '@<TRIPOS>ATOM',
                '1 C1  -0.669 0.000 0.000 C.3 1 UNL1 0.000',
                '2 C2   0.669 0.000 0.000 C.3 1 UNL1 0.000',
                '3 H1  -1.234 0.928 0.000 H   1 UNL1 0.000',
                '4 H2  -1.234 -0.928 0.000 H   1 UNL1 0.000',
                '@<TRIPOS>BOND', '1 1 2 2', '2 1 3 1', '3 1 4 1'].join('\n'),
  // 第二个分子（带晶胞）——「盒按分子独立」用例自带，不再依赖 regress_bz_kpath 的产物
  '_mini_cell.cif': ["data_mini", "_symmetry_space_group_name_H-M 'P 1'", '_symmetry_Int_Tables_number 1',
                     '_cell_length_a 3.0', '_cell_length_b 3.0', '_cell_length_c 3.0',
                     '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
                     'loop_', '_atom_site_label', '_atom_site_type_symbol',
                     '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
                     'C1 C 0.0 0.0 0.0'].join('\n'),
  '_cross_cell.cif': ["data_cross", "_symmetry_space_group_name_H-M 'P 1'", '_cell_length_a 5.0',
                      '_cell_length_b 5.0', '_cell_length_c 5.0', '_cell_angle_alpha 90',
                      '_cell_angle_beta 90', '_cell_angle_gamma 90',
                      'loop_', '_atom_site_label', '_atom_site_type_symbol',
                      '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z',
                      'C1 C 0.940 0.0 0.0', 'C2 C 0.020 0.0 0.0'].join('\n'),
  '_nobox.xyz': ['3', 'no cell here', 'C 0.000 0.000 0.000', 'O 1.200 0.000 0.000', 'C 2.400 0.000 0.000'].join('\n'),
  // MDL V2000，苯环交替 3 根双键（Kekulé 式）→ 文件键级档应得 6 根多重键
  '_benzene.mol': ['benzene (Kekule)', '  viewer-fixture', '', ' 12 12  0  0  0  0            999 V2000',
                   ...BENZ_C.map((p, i) => `${fmt(p)} C   0  0  0  0  0  0  0  0  0  0  0  0`),
                   ...BENZ_H.map(p => `${fmt(p)} H   0  0  0  0  0  0  0  0  0  0  0  0`),
                   '  1  2  2  0  0  0  0', '  2  3  1  0  0  0  0', '  3  4  2  0  0  0  0',
                   '  4  5  1  0  0  0  0', '  5  6  2  0  0  0  0', '  6  1  1  0  0  0  0',
                   '  1  7  1  0  0  0  0', '  2  8  1  0  0  0  0', '  3  9  1  0  0  0  0',
                   '  4 10  1  0  0  0  0', '  5 11  1  0  0  0  0', '  6 12  1  0  0  0  0',
                   'M  END'].join('\n'),
  // 标准 PDB：CONECT 双向冗余、**不含键级** → 文件档应自动退回距离推断
  '_benzene.pdb': ['REMARK   viewer fixture: standard CONECT (no bond order)',
                   ...[...BENZ_C, ...BENZ_H].map((p, i) =>
                     `HETATM${String(i + 1).padStart(5)} ${i < 6 ? 'C ' : 'H '} UNL     1    ${p.map(v => v.toFixed(3).padStart(8)).join('')}  1.00  0.00          ${i < 6 ? 'C' : 'H'}`),
                   ...[[1,2],[2,3],[3,4],[4,5],[5,6],[6,1],[1,7],[2,8],[3,9],[4,10],[5,11],[6,12]]
                     .flatMap(([a, b]) => [`CONECT${String(a).padStart(5)}${String(b).padStart(5)}`,
                                           `CONECT${String(b).padStart(5)}${String(a).padStart(5)}`]),
                   'END'].join('\n'),
};
for (const [n, t] of Object.entries(FIX)) fs.writeFileSync(path.join(atest, n), t);

/* 键级夹具集（bond_*）由 tools/make_bond_fixtures.mjs 生成：缺了就现场跑一次，
   否则那 14 条断言会被静默跳过（踩过一次：atest 清空后 features 只剩 88 项）。 */
if (!fs.existsSync(path.join(atest, 'bond_benzene_noinfo.xyz'))) {
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [path.join(here, 'make_bond_fixtures.mjs')], { stdio: 'inherit' });
}

// 功能一用到的 _syn.cube 由 regress.mjs 生成；单独跑本脚本时补一份（同参数）
const synCube = path.join(atest, '_syn.cube');
if (!fs.existsSync(synCube)) {
  const N = 40, A = 0.15, c = N * A / 2;
  let s = `synthetic alpha test\nTotally ${N * N * N} grid points\n1 0 0 0\n`;
  s += `${N} ${A} 0 0\n${N} 0 ${A} 0\n${N} 0 0 ${A}\n8 8.0 ${c} ${c} ${c}\n`;
  const b = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const x = i * A - c, y = j * A - c, z = k * A - c;
    b.push(Math.exp(-(x * x + y * y + z * z) / 0.8).toExponential(6));
  }
  fs.writeFileSync(synCube, s + b.join('\n') + '\n');
  console.log('generated', synCube);
}

const PORT = Number(argOf('--cdp', process.env.CDP_PORT || 9282));
const BASE = argOf('--base', process.env.APP_BASE || 'http://127.0.0.1:8000');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const jget = async p => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();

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
await send('Page.bringToFront', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
await send('Network.clearBrowserCache', {}, sessionId);

async function ev(expr) {
  const m = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sessionId);
  if (m.result && m.result.exceptionDetails) {
    const d = m.result.exceptionDetails;
    return { __err: (d.exception && d.exception.description) || d.text };
  }
  return m.result.result.value;
}
const results = [];
const check = (name, ok, detail) => { results.push([name, !!ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined && detail !== '' ? '  —  ' + detail : ''}`); };

async function boot(url) {
  await send('Page.navigate', { url }, sessionId);
  await sleep(350);   // 等旧页面 context 销毁，避免把上一页的 __viewer 当成新页面
  for (let i = 0; i < 120; i++) {
    const ok = await ev(`document.readyState === 'complete' && !!window.__viewer`);
    if (ok) break;
    await sleep(250);
  }
  for (let i = 0; i < 120; i++) {
    const ready = await ev(`(() => {
      const V = __viewer, p = V.session.active;
      return !!(p && p.cubes.length && p.mol && p.mol.views.size && V.U && V.U.atomLookCtrl);
    })()`);
    if (ready) break;
    await sleep(200);
  }
  const ok = (await ev('__viewer.store.cubes.length')) > 0;
  if (!ok && typeof check === 'function') check(`夹具载入 ${url.split('load=')[1] || url}`, false, 'BOOT_FAIL / 夹具缺失或载入超时');
  return ok;   // BOOT_FAIL_REGISTERED：失败必须登记 FAIL，不能静默跳过整段断言
}

// ============ 功能三：多帧 ============
console.log('\n=== 功能三：多帧（帧序数从 0 起） ===');
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_traj.xyz`)) {
  const f = await ev(`(() => {
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { frames: __viewer.frames.count(c), labels: c.frames ? c.frames.map(x=>x.label) : [],
             idx: __viewer.state.frameIndex, sameFirst: c.frames ? c.frames[0].atoms === c.atoms : null };
  })()`);
  check('多帧 XYZ → 读到 3 帧', f.frames === 3, JSON.stringify(f));
  check('首帧 atoms 与 cube.atoms 同一份（不另存）', f.sameFirst === true);
  check('默认停在第 0 帧', f.idx === 0);
  check('帧标签 = 注释行', JSON.stringify(f.labels) === JSON.stringify(['frame zero','frame one','frame two']), JSON.stringify(f.labels));

  const inc = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    const view = p.mol.views.get(c), mesh = view.meshByKey.get('atoms-ball-Z6');
    const sig = bs => bs.map(b => b.i+','+b.j+','+(b.order||1)+','+(b.type||'solid')).sort().join('|');
    const before = { mesh:mesh.uuid, geo:mesh.geometry.uuid, mat:mesh.material.uuid,
                     sig:sig(view.stats.bonds), z:mesh.instanceMatrix.array[14] };
    V.frames.goto(1);
    const view2 = p.mol.views.get(c), mesh2 = view2.meshByKey.get('atoms-ball-Z6');
    const out = { sameMesh:before.mesh === mesh2.uuid, sameGeo:before.geo === mesh2.geometry.uuid,
             sameMat:before.mat === mesh2.material.uuid, sameBonds:before.sig === sig(view2.stats.bonds),
             z:mesh2.instanceMatrix.array[14],
             zChanged:Math.abs(mesh2.instanceMatrix.array[14] - 0.5) < 1e-6,
             frame:p.molDisp.get(c).frameIndex };
    V.frames.goto(0);   // 后续断言从默认第 0 帧继续
    return out;
  })()`);
  check('小体系无显式键换帧全量重建，键表正确且坐标更新',
    !inc.sameMesh && inc.sameBonds && inc.zChanged && inc.frame === 1,
    JSON.stringify(inc));

  const stc = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    V.state.bondOrderMode = 'distance'; V.buildMolecule();
    let view = p.mol.views.get(c);
    const sig = bs => bs.map(b => b.i+','+b.j).sort().join('|');
    const before = view.meshByKey.get('atoms-ball-Z6').uuid, sig0 = sig(view.stats.bonds);
    V.frames.goto(1);
    view = p.mol.views.get(c);
    const same = before !== view.meshByKey.get('atoms-ball-Z6').uuid && sig0 === sig(view.stats.bonds);
    V.state.bondOrderMode = 'file'; V.buildMolecule(); V.frames.goto(0);
    return { same };
  })()`);
  check('无显式键的小体系多帧走全量重建，键表按当前帧刷新', stc.same === true, JSON.stringify(stc));

  const fb = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    V.state.bondOrderMode = 'dynamic'; V.buildMolecule();
    let view = p.mol.views.get(c);
    const before = view.meshByKey.get('atoms-ball-Z6').uuid, bonds0 = view.stats.bonds;
    V.frames.goto(1);
    view = p.mol.views.get(c);
    const after = view.meshByKey.get('atoms-ball-Z6').uuid;
    const recomputed = bonds0 !== view.stats.bonds;
    V.state.bondOrderMode = 'file'; V.buildMolecule(); V.frames.goto(0);
    return { rebuilt: before !== after, recomputed };
  })()`);
  check('dynamic 键级档每帧重算键表并重建几何',
    fb.recomputed === true && fb.rebuilt === true, JSON.stringify(fb));

  const vis = await ev(`__viewer.U.frameFolder.domElement.style.display`);
  check('多帧文件 → 「多帧 Frames」面板可见', vis === '', `display="${vis}"`);
  const rng = await ev(`JSON.stringify([__viewer.U.frameIdxCtrl._min, __viewer.U.frameIdxCtrl._max, __viewer.U.frameIdxCtrl._name])`);
  check('滑块范围 0..2、标题「帧 0 / 2」', rng === '[0,2,"帧 0 / 2"]', rng);

  const deferred = await ev(`(() => {
    const ctrl = __viewer.U.frameIdxCtrl, inp = ctrl.$input;
    const snap = () => ({ idx: __viewer.state.frameIndex, fill: ctrl.$fill.style.width,
      dirty: inp.classList.contains('dirty'), input: inp.value,
      status: document.getElementById('status').textContent });
    const before = snap();
    inp.value = '2';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const during = snap();
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const after = snap();
    return { before, during, after };
  })()`);
  check('输入过程中：滑块与帧号都不动，仅标记 dirty',
    deferred.during.idx === deferred.before.idx && deferred.during.fill === deferred.before.fill
      && deferred.during.dirty === true, JSON.stringify(deferred));
  check('按回车后：跳到指定帧、滑块到 100%、画面状态栏同步',
    deferred.after.idx === 2 && deferred.after.fill === '100%' && deferred.after.dirty === false
      && deferred.after.input === '2' && deferred.after.status.includes('第 2 / 2 帧'), JSON.stringify(deferred));

  const g = await ev(`(() => {
    const cam = __viewer.S.camera.position.toArray();
    __viewer.frames.goto(2);
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { idx: __viewer.state.frameIndex, z0: __viewer.frames.atoms(c, 2)[0].xyz[2],
             camBefore: cam, camAfter: __viewer.S.camera.position.toArray(),
             name: __viewer.U.frameIdxCtrl._name };
  })()`);
  check('goto(2) → 帧序数 2', g.idx === 2, String(g.idx));
  check('第 2 帧坐标 z=1.0', g.z0 === 1.0, String(g.z0));
  check('换帧**不**重新取景（相机不动）', JSON.stringify(g.camBefore) === JSON.stringify(g.camAfter));
  check('滑块标题同步「帧 2 / 2」', g.name === '帧 2 / 2', g.name);

  // 导出必须取**当前显示的帧**（多帧文件不能导第 0 帧）——structureContext 已按 frameIndex 取帧
  const fx = await ev(`(() => { __viewer.frames.goto(2); return (__viewer.writeStructure('xyz') || {}).text || ''; })()`);
  const lastLine = fx.trim().split('\n').pop().trim().split(/\s+/);
  check('多帧文件导出的 XYZ 是当前帧（第 2 帧 z=1.0）',
    Math.abs(Number(lastLine[lastLine.length - 1]) - 1.0) < 1e-6, JSON.stringify(lastLine));

  const w = await ev(`(() => { __viewer.frames.goto(99); return __viewer.state.frameIndex; })()`);
  check('越界 → 夹到末帧 2', w === 2, String(w));
  const w2 = await ev(`(() => { __viewer.frames.goto(-3); return __viewer.state.frameIndex; })()`);
  check('负数 → 夹到第 0 帧', w2 === 0, String(w2));
  const w3 = await ev(`(() => { __viewer.frames.goto(2); __viewer.frames.goto(3, {wrap:true}); return __viewer.state.frameIndex; })()`);
  check('wrap=true 越过末帧 → 回到第 0 帧', w3 === 0, String(w3));

  const play = await ev(`(() => {
    const btn = __viewer.U.framePlayCtrl;
    const b = btn.domElement.querySelector('button'); if (b) b.click();
    return !!__viewer.U.frameTimer;
  })()`);
  check('点「▶ 播放」→ 定时器启动', play === true, String(play));
  const stopped = await ev(`(() => {
    const btn = __viewer.U.framePlayCtrl;
    const b = btn.domElement.querySelector('button'); if (b) b.click();
    return !__viewer.U.frameTimer;
  })()`);
  check('再点 → 停止播放', stopped === true, String(stopped));

  // v1.15.0：紧凑播放行的 4 个新按钮 + 「导入为新帧」流程
  const tp = await ev(`(() => {
    const t = __viewer.U.frameTransport;
    return { keys: t ? Object.keys(t.buttons).sort().join(',') : '', row: !!t && !!t.row };
  })()`);
  check('播放行含 首/上一/播放/下一/末/倒放/循环 七个按钮',
    tp.keys === 'first,last,loop,next,play,prev,reverse' || tp.keys === 'first,last,loop,next,prev,reverse',
    tp.keys);

  const nav = await ev(`(() => {
    const b = __viewer.U.frameTransport.buttons;
    const revText0 = b.reverse.textContent, loopText0 = b.loop.textContent;
    __viewer.frames.goto(1); b.first.click(); const at0 = __viewer.state.frameIndex;
    b.last.click(); const atN = __viewer.state.frameIndex;
    b.reverse.click(); const rev = __viewer.state.frameReverse;
    const revOn = b.reverse.classList.contains('active');
    const revText1 = b.reverse.textContent;
    b.loop.click(); const loop = __viewer.state.frameLoop;
    const loopOn = b.loop.classList.contains('active');
    const loopText1 = b.loop.textContent;
    b.reverse.click(); b.loop.click();                       // 恢复默认，别影响后面的测试
    return { at0, atN, rev, revOn, loop, loopOn, revText0, revText1, loopText0, loopText1 };
  })()`);
  check('⏮ 跳首帧 → 0', nav.at0 === 0, String(nav.at0));
  check('⏭ 跳末帧 → 2', nav.atN === 2, String(nav.atN));
  check('⇄ 倒放切换 + 蓝色高亮', nav.rev === true && nav.revOn === true, JSON.stringify(nav));
  check('⟳ 循环⇄单次切换 + 蓝色高亮', nav.loop === false && nav.loopOn === false, JSON.stringify(nav));
  check('倒放按钮图标随状态变 → / ←', nav.revText0 === '→' && nav.revText1 === '←', JSON.stringify(nav));
  check('循环按钮图标随状态变 ∞ / 1×', nav.loopText0 === '∞' && nav.loopText1 === '1×', JSON.stringify(nav));

  const imp = await ev(`(async () => {
    const base = __viewer.store.cubes[__viewer.state.molCube];
    const n0 = __viewer.frames.count(base), cubes0 = __viewer.store.cubes.length, panes0 = __viewer.session.panes.length;
    const one = '1\\nimport one\\nNe 5 0 0\\n';
    const three = ['2','a','Ne 6 0 0','Ne 7 0 0','2','b','Ne 6 0 1','Ne 7 0 1','2','c','Ne 6 0 2','Ne 7 0 2'].join('\\n');
    const r1 = await __viewer.importFiles([new File([one], 'importOne.xyz')], { addAs: 'frames' });
    const r2 = await __viewer.importFiles([new File([three], 'importTraj.xyz')], { addAs: 'frames' });
    return { n0, cubes0, panes0, r1, r2, n: __viewer.frames.count(base),
      cubes: __viewer.store.cubes.length, panes: __viewer.session.panes.length,
      idx: __viewer.state.frameIndex, labels: base.frames.map(f => f.label),
      sameFirst: base.frames[0].atoms === base.atoms };
  })()`);
  check('导入单结构 → 追加 1 帧（起号 3）', imp.r1.count === 1 && imp.r1.from === 3, JSON.stringify(imp.r1));
  check('导入 3 帧轨迹 → 一次追加 3 帧（起号 4）', imp.r2.count === 3 && imp.r2.from === 4, JSON.stringify(imp.r2));
  check('导入为新帧后总帧数 3→7', imp.n === 7 && imp.n0 === 3, `${imp.n0} → ${imp.n}`);
  check('导入为新帧不新增 store.cubes / 子窗口', imp.cubes === imp.cubes0 && imp.panes === imp.panes0,
    `${imp.cubes0}→${imp.cubes}, ${imp.panes0}→${imp.panes}`);
  check('导入后自动停在第一个新帧', imp.idx === 4, String(imp.idx));
  check('首帧仍是 cube.atoms 同一份', imp.sameFirst === true);
  check('新帧带文件名标签', String(imp.labels[3]).includes('importOne.xyz'), JSON.stringify(imp.labels));

  const mid = await ev(`(async () => {
    const c = __viewer.store.cubes[__viewer.state.molCube];
    __viewer.frames.goto(1);
    const r = await __viewer.importFiles(
      [new File(['1\\ninsert after 1\\nAr 4 0 0\\n'], 'insertMid.xyz')], { addAs: 'frames' });
    return { from: r.from, idx: __viewer.state.frameIndex, n: __viewer.frames.count(c),
      labels: c.frames.map(f => f.label) };
  })()`);
  check('导入新帧插到当前帧的下一帧（第 1 帧后 → 起号 2）',
    mid.from === 2 && mid.idx === 2 && mid.n === 8, JSON.stringify(mid));
  check('插入后原第 2 帧顺延且新帧在前',
    String(mid.labels[2]).includes('insertMid.xyz') && mid.labels[3] === 'frame two',
    JSON.stringify(mid.labels));

  const multiDisp = await ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const pane = __viewer.session.active;
    const dt = new DataTransfer();
    dt.items.add(new File(['1\\nsecond molecule\\nNe 20 0 0\\n'], 'second.xyz'));
    const el = document.getElementById('insert');
    el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    // 插入是异步的（adoptCubes → rebuildAll → buildMolecule）：轮询等两个视图都建好，
    // 不要写死 300ms —— 连续跑多个脚本时负载高会不够，曾偶发 views=1。
    let inserted = { cubes: 0, views: 0 };
    for (let k = 0; k < 24; k++) {
      await wait(150);
      inserted = { cubes: __viewer.store.cubes.length, views: pane.mol.views.size };
      if (inserted.cubes >= 2 && inserted.views >= 2) break;
    }
    __viewer.selectMolecule(0);                  // 插入后默认活跃的是新分子，先切回原分子
    __viewer.state.molMode = 'cpk'; __viewer.state.frameIndex = 2;
    const first = { mode: __viewer.state.molMode, fi: __viewer.state.frameIndex };
    __viewer.selectMolecule(1);
    const second0 = { mol: pane.molCube, mode: __viewer.state.molMode,
      fi: __viewer.state.frameIndex, views: pane.mol.views.size };
    __viewer.state.molMode = 'line'; __viewer.state.frameIndex = 0;
    __viewer.selectMolecule(0);
    const firstAgain = { mol: pane.molCube, mode: __viewer.state.molMode, fi: __viewer.state.frameIndex };
    return { inserted, first, second0, firstAgain };
  })()`);
  check('插入后两个分子同时在场（各自独立场景对象）',
    multiDisp.inserted.cubes === 2 && multiDisp.inserted.views === 2, JSON.stringify(multiDisp));
  check('切换「分子来源」后 GUI 设置回填该分子自己的值',
    multiDisp.second0.mol === 1 && multiDisp.second0.mode === 'bs' && multiDisp.second0.fi === 2,
    JSON.stringify(multiDisp));
  check('改第二个分子的设置不影响第一个',
    multiDisp.firstAgain.mol === 0 && multiDisp.firstAgain.mode === 'cpk' && multiDisp.firstAgain.fi === 2,
    JSON.stringify(multiDisp));

  const camShow = await ev(`(() => {
    const V = __viewer, p = V.session.active;
    V.selectMolecule(0);
    const cam0 = V.S.camera.position.toArray();
    const zoom0 = V.S.camera.zoom;
    V.selectMolecule(1);
    const cam1 = V.S.camera.position.toArray();
    const zoom1 = V.S.camera.zoom;
    V.selectMolecule(0);
    const g = p.mol.views.get(p.cubes[0]).group;
    const gOther = p.mol.views.get(p.cubes[1]).group;
    const ctrl = V.U.molFolder.controllers.find(c => c._name === '显示分子');
    ctrl.setValue(false); const hidden = !g.visible; const otherAfterHide = gOther.visible;
    ctrl.setValue(true);  const shown = g.visible;
    return { cam0, cam1, zoom0, zoom1, hidden, shown, otherAfterHide };
  })()`);
  check('切换分子来源不改变相机位置/缩放（视角统一）',
    JSON.stringify(camShow.cam0) === JSON.stringify(camShow.cam1) && camShow.zoom0 === camShow.zoom1,
    JSON.stringify(camShow));
  check('「显示分子」开关立即作用于当前分子',
    camShow.hidden === true && camShow.shown === true && camShow.otherAfterHide === true,
    JSON.stringify(camShow));

  const dd = await ev(`(() => {
    const btn = document.getElementById('addBtn'), menu = document.getElementById('addMenu');
    const closed0 = !menu.classList.contains('show');
    btn.click();
    const opened = menu.classList.contains('show');
    const acts = [...menu.querySelectorAll('[data-act]')].map(b => b.dataset.act).join(',');
    const labels = [...menu.querySelectorAll('[data-act] b')].map(b => b.textContent).join('|');
    const inputs = ['file','import','insert'].map(id => !!document.getElementById(id)).join(',');
    btn.click();
    return { closed0, opened, acts, labels, inputs, closed1: !menu.classList.contains('show') };
  })()`);
  check('顶栏合并为一个下拉按钮：载入 / 导入 / 插入 三项',
    dd.closed0 && dd.opened && dd.acts === 'load,import,insert' && dd.closed1, JSON.stringify(dd));
  check('三项各有独立隐藏 input，文案标清语义',
    dd.inputs === 'true,true,true' && dd.labels === '载入文件|导入为新帧|插入到当前分子', JSON.stringify(dd));

  const routed = await ev(`(() => {
    const seen = [], orig = {};
    for (const id of ['file', 'import', 'insert']) {
      const el = document.getElementById(id);
      orig[id] = el.click;
      el.click = () => seen.push(id);
    }
    const btn = document.getElementById('addBtn');
    for (const act of ['load', 'import', 'insert']) {
      btn.click();
      document.querySelector('#addMenu [data-act="' + act + '"]').click();
    }
    for (const id of Object.keys(orig)) document.getElementById(id).click = orig[id];
    return { seen: seen.join(','), shown: document.getElementById('addMenu').classList.contains('show') };
  })()`);
  check('下拉项分别路由到 load / import / insert 三条路径',
    routed.seen === 'file,import,insert' && routed.shown === false, JSON.stringify(routed));

  await boot(`${BASE}/index.html?load=/atest/_tmp/_nobox.xyz`);
  const single = await ev(`JSON.stringify({disp: __viewer.U.frameFolder.domElement.style.display, n: __viewer.frames.current()})`);
  check('单帧文件 → 面板隐藏、帧数 1', single === '{"disp":"none","n":1}', single);

  // 顶栏「导入为新帧」→ 完整 DOM 事件链（不再经过任何询问弹窗）
  const bind = await ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const c = __viewer.store.cubes[__viewer.state.molCube];
    const before = __viewer.frames.count(c), cubes0 = __viewer.store.cubes.length;
    const dt = new DataTransfer();
    dt.items.add(new File(['1\\nbind import\\nAr 2 0 0\\n'], 'bindImport.xyz'));
    const el = document.getElementById('import');
    el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(150);
    return { before, after: __viewer.frames.count(c), cubes0,
      cubes: __viewer.store.cubes.length, idx: __viewer.state.frameIndex,
      dialogGone: !document.getElementById('importAsk') };
  })()`);
  check('导入 → 帧数 1→2、不新增 cube、不再弹窗',
    bind.before === 1 && bind.after === 2 && bind.idx === 1
      && bind.cubes === bind.cubes0 && bind.dialogGone === true, JSON.stringify(bind));

  // 顶栏「插入到当前分子」→ 并入当前子窗口叠加显示
  const mg = await ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const cubes0 = __viewer.store.cubes.length, panes0 = __viewer.session.panes.length;
    const dt = new DataTransfer();
    dt.items.add(new File(['1\\ninsert here\\nKr 9 0 0\\n'], 'insertMe.xyz'));
    const el = document.getElementById('insert');
    el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(500);
    return { cubes0, cubes: __viewer.store.cubes.length, panes0, panes: __viewer.session.panes.length,
      overlay: !!__viewer.state.overlayMol, status: document.getElementById('status').textContent };
  })()`);
  check('插入 → 作为独立结构并入当前窗（叠加显示）',
    mg.cubes === mg.cubes0 + 1 && mg.panes === mg.panes0 && mg.overlay === true, JSON.stringify(mg));
}

// ============ 功能二：键型多样化 ============
console.log('\n=== 功能二：键型多样化 ===');
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_dbl.mol2`)) {
  const b = await ev(`(() => {
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return c.bonds.map(x => [x.i, x.j, x.order, x.type]);
  })()`);
  check('MOL2 键级：C=C 为 2、C-H 为 1', JSON.stringify(b) === JSON.stringify([[0,1,2,'solid'],[0,2,1,'solid'],[0,3,1,'solid']]), JSON.stringify(b));

  // v1.14.0：棍是按元素分组的 InstancedMesh，段数 = 各网格的 count 之和（旧版直接数 Mesh）
  const cyl = () => ev(`(() => { let n=0; __viewer.session.active.group.traverse(o => {
    if (o.isMesh && o.geometry.type === 'CylinderGeometry') n += o.isInstancedMesh ? o.count : 1;
  }); return n; })()`);
  const nAuto = await cyl();
  check('自动(按文件) = 双键 2 股 + 单键 2 根 → 8 段', nAuto === 8, `auto=${nAuto}`);
  // v1.21.17 移除了界面「键型」强制下拉（只留文件/距离判据），强制画法不再有入口，
  // 故原先 single/double/triple/dashed/mixed 的段数断言一并删除。
  // applyBondStyle（规范化：order 钳 1..3、type 默认 solid）在 tools/selftest.mjs 里单测。
}

// ============ 功能一：晶胞参数 ============
console.log('\n=== 功能一：晶胞参数（两形式联动 + 手动指定） ===');
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_syn.cube`)) {
  const c0 = await ev(`(() => {
    const c = __viewer.store.cubes[__viewer.state.molCube];
    const p = __viewer.cell.params(__viewer.cell.vectors(c));
    return { hasCell: c.hasCell !== false, a: +p.a.toFixed(3) };
  })()`);
  // 该 cube 的 nat=8>0 → 按约定坐标是 Bohr：40×0.15 = 6.0 Bohr = 3.1751 Å
  check('cube 自带晶胞 → 读到 a=3.175 Å（6.0 Bohr）', c0.hasCell === true && Math.abs(c0.a - 3.1751) < 1e-3, JSON.stringify(c0));

  await ev(`(() => {
    __viewer.state.cellMode = 'params';
    const a = __viewer.U.cellParamCtrls[0];
    a.setValue(8.0); a._callOnFinishChange();
    return 1;
  })()`);
  // setCubeCell 会触发重建，等一帧再读；连续跑多脚本时偶发读不到 c.cell
  await new Promise(res => setTimeout(res, 500));
  const link = await ev(`(() => {
    const c = __viewer.store.cubes[__viewer.state.molCube];
    const C = __viewer.cell.vectors(c);
    return { a: +__viewer.cell.params(C).a.toFixed(4), len0: +Math.hypot(...C[0]).toFixed(4),
             cellA: +(c.cell ? c.cell.a : NaN).toFixed(4), backup: !!c.cellBackup, manual: !!c.cellManual };
  })()`);
  check('改 a=8.0 → 参数与基矢同步（|C₀| = 8）', Math.abs(link.a - 8) < 1e-3 && Math.abs(link.len0 - 8) < 1e-3, JSON.stringify(link));
  check('改动前备份原值 + 标记手动', link.backup === true && link.manual === true);

  const modeSwitch = await ev(`(() => {
    __viewer.state.cellMode = 'vectors'; __viewer.hooks.refreshCellUI();
    const shown = __viewer.U.cellVecCtrls.map(c => c.domElement.style.display !== 'none');
    const hidden = __viewer.U.cellParamCtrls.map(c => c.domElement.style.display === 'none');
    return { vecShown: shown.every(Boolean), paramHidden: hidden.every(Boolean), n: shown.length };
  })()`);
  check('切「基矢 3×3」→ 显示 9 分量、隐藏 6 参数', modeSwitch.vecShown && modeSwitch.paramHidden && modeSwitch.n === 9, JSON.stringify(modeSwitch));

  const rev = await ev(`(() => {
    const c0x = __viewer.U.cellVecCtrls[0];
    c0x.setValue(12.0); c0x._callOnFinishChange();
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { a: +c.cell.a.toFixed(4), paramShown: __viewer.U.cellParamCtrls[0].getValue() };
  })()`);
  check('改基矢 C₀x=12 → 参数侧 a 同步为 12（反向联动）', Math.abs(rev.a - 12) < 1e-3 && Math.abs(rev.paramShown - 12) < 1e-3, JSON.stringify(rev));

  const rest = await ev(`(() => {
    __viewer.cell.restore();
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { a: +__viewer.cell.params(__viewer.cell.vectors(c)).a.toFixed(4), manual: !!c.cellManual };
  })()`);
  check('恢复文件原值 → a 回到 3.175 Å', Math.abs(rest.a - 3.1751) < 1e-3 && rest.manual === false, JSON.stringify(rest));

  // ---- v1.14.0 验收改进：无滑块 / 输入框+两侧± / 3×3 矩阵 / 截断显示 / 回车才生效 ----
  console.log('\n=== 功能一 UI 改进（v1.14.0）：无滑块 · 矩阵 a1/a2/a3 · 截断 · 回车生效 ===');
  await ev(`(() => { __viewer.state.cellMode = 'params'; __viewer.hooks.refreshCellUI(); return 1; })()`);
  const ui = await ev(`(() => {
    const V = __viewer, U = V.U, p0 = U.cellParamCtrls[0];
    const inp = p0.el.querySelector('input.cellNum');
    const btns = [...p0.el.querySelectorAll('button.perBtn')];
    const matRows = [...U.cellMatBox.querySelectorAll('.cellMatRow')];
    return {
      hasSlider: !!p0.domElement.querySelector('.slider, input[type=range]'),
      nBtns: btns.length, btnText: btns.map(b => b.textContent),
      inputType: inp.type, shown: inp.value,
      matInputs: U.cellMatBox.querySelectorAll('input.cellNum').length,
      rowLabels: matRows.slice(1).map(r => r.querySelector('.cellLab').textContent),
      colLabels: [...U.cellMatBox.querySelectorAll('.cellMatColLab')].map(e => e.textContent),
      paramShown: p0.domElement.style.display !== 'none',
      matShown: U.cellMatBox.style.display !== 'none',
    };
  })()`);
  check('参数行没有滑块（只有输入框 + 两个 ± 按钮）',
    ui.hasSlider === false && ui.nBtns === 2 && ui.btnText.join('') === '−＋' && ui.inputType === 'text',
    JSON.stringify(ui));
  check('数值显示已截断（≤4 位小数、无浮点长尾）',
    /^-?\d+(\.\d{1,4})?$/.test(ui.shown), ui.shown);
  check('基矢是 3×3 矩阵：9 个输入框，行标 a1/a2/a3、列头 x/y/z',
    ui.matInputs === 9 && ui.rowLabels.join(',') === 'a1,a2,a3' && ui.colLabels.join(',') === 'x,y,z',
    JSON.stringify({ n: ui.matInputs, rows: ui.rowLabels, cols: ui.colLabels }));
  check('「输入形式」切换时矩阵/参数行整块显隐', ui.paramShown === true && ui.matShown === false,
    JSON.stringify({ paramShown: ui.paramShown, matShown: ui.matShown }));

  const commit = await ev(`(() => {
    const V = __viewer, p0 = V.U.cellParamCtrls[0], inp = p0.el.querySelector('input');
    const a = () => +V.cell.params(V.cell.vectors(V.store.cubes[V.state.molCube])).a.toFixed(4);
    const a0 = a();
    inp.value = '9.5'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    const during = { a: a(), dirty: inp.classList.contains('dirty') };
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const after = { a: a(), dirty: inp.classList.contains('dirty'), shown: inp.value };
    return { a0, during, after };
  })()`);
  check('输入过程中不生效（且有未提交提示）',
    Math.abs(commit.during.a - commit.a0) < 1e-6 && commit.during.dirty === true,
    JSON.stringify(commit));
  check('按回车后才生效（a → 9.5，提示清除、显示仍截断）',
    Math.abs(commit.after.a - 9.5) < 1e-3 && commit.after.dirty === false && commit.after.shown === '9.5',
    JSON.stringify(commit.after));

  const bump = await ev(`(() => {
    const V = __viewer, p0 = V.U.cellParamCtrls[0], inp = p0.el.querySelector('input');
    const a = () => +V.cell.params(V.cell.vectors(V.store.cubes[V.state.molCube])).a.toFixed(4);
    const before = a();
    const btns = p0.el.querySelectorAll('button.perBtn');
    btns[1].click(); const plus = a();
    btns[0].click(); const back = a();
    return { before, plus, back, shown: inp.value };
  })()`);
  check('两侧 ± 按钮立即生效（＋0.1 / −0.1，无需回车）',
    Math.abs(bump.plus - bump.before - 0.1) < 1e-3 && Math.abs(bump.back - bump.before) < 1e-3,
    JSON.stringify(bump));

  const mat = await ev(`(() => {
    const V = __viewer; V.state.cellMode = 'vectors'; V.hooks.refreshCellUI();
    const cell = V.U.cellVecCtrls[0], inp = cell.el.querySelector('input');
    const vx = () => +V.cell.vectors(V.store.cubes[V.state.molCube])[0][0].toFixed(4);
    const before = vx();
    inp.value = '14.25'; inp.dispatchEvent(new Event('input', { bubbles: true }));
    const during = vx();
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return { before, during, after: vx(), paramShown: V.U.cellParamCtrls[0].getValue(),
             matShown: V.U.cellMatBox.style.display !== 'none' };
  })()`);
  check('矩阵格同样是「输入中不生效、回车才生效」',
    Math.abs(mat.during - mat.before) < 1e-6 && Math.abs(mat.after - 14.25) < 1e-3,
    JSON.stringify(mat));
  check('矩阵改动仍与参数侧联动（a 同步为 14.25）',
    Math.abs(mat.paramShown - 14.25) < 1e-3 && mat.matShown === true, JSON.stringify(mat));

  await boot(`${BASE}/index.html?load=/atest/_tmp/_nobox.xyz`);
  const man = await ev(`(() => {
    const before = __viewer.store.cubes[__viewer.state.molCube].hasCell !== false;
    const okSet = __viewer.cell.set([[10,0,0],[0,10,0],[0,0,10]]);
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { before, okSet, hasCell: c.hasCell !== false,
             a: +__viewer.cell.params(__viewer.cell.vectors(c)).a.toFixed(3) };
  })()`);
  check('无晶胞 xyz → 可手动指定晶胞 10×10×10', man.before === false && man.okSet === true && man.hasCell === true && Math.abs(man.a - 10) < 1e-3, JSON.stringify(man));

  const deg = await ev(`(() => {
    const ok = __viewer.cell.set([[1,0,0],[2,0,0],[0,1,0]]);   // 共面 → 退化
    const c = __viewer.store.cubes[__viewer.state.molCube];
    return { ok, a: +__viewer.cell.params(__viewer.cell.vectors(c)).a.toFixed(3) };
  })()`);
  check('退化晶胞被拒绝、数据保持原样（a 仍 10）', deg.ok === false && Math.abs(deg.a - 10) < 1e-3, JSON.stringify(deg));

  // 晶胞盒子 = 一个含 12 条棱（细圆柱 Mesh）的 Group，不是 LineSegments
  const box = await ev(`(() => {
    __viewer.state.showCell = true; __viewer.buildMolecule();
    return __viewer.S.root.children.filter(o => o.type === 'Group' && o.children.length === 12).length;
  })()`);
  check('手动晶胞后「显示盒子」能画边框（12 条棱）', box === 1, `boxGroups=${box}`);
}

// ============ 功能二补充：四档成键方式 / 芳香键 / 多键粗细 / 价态体检 ============
console.log('\n=== 功能二补充：多键开关（v1.14.0） ===');
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_benzene.mol`)) {
  const gui = await ev(`(() => {
    const V = __viewer;
    let ctrl = null;
    for (const c of V.U.molFolder.controllers) if (c._name === '成键方式') ctrl = c;
    return { has: !!ctrl, values: ctrl ? [...ctrl._values] : [], cur: V.state.bondOrderMode };
  })()`);
  check('GUI 有「成键方式」下拉，4 个选项（全单键/基于文件/静态距离/动态距离）',
    gui.has === true && gui.values.length === 4
    && gui.values.join(',') === 'off,file,distance,dynamic' && gui.cur === 'file', JSON.stringify(gui));

  const modes = await ev(`(() => {
    const V = __viewer, out = {};
    const rods = () => { let n = 0; V.session.active.mol.molGroup.traverse(o => {
      if (o.isInstancedMesh && o.name.startsWith('atoms-bond-')) n += o.count; }); return n; };
    for (const m of ['off', 'file', 'distance', 'dynamic']) {
      V.state.bondOrderMode = m; V.buildMolecule();
      out[m] = { rods: rods(), multi: V.store.cubes[V.state.molCube].bonds.filter(b => b.order > 1).length };
    }
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return out;
  })()`);
  check('off → 全部单键（棍段数最少）', modes.off.rods < modes.file.rods, JSON.stringify(modes));
  check('file → 3 根双键（苯环 Kekulé 式，文件键级生效）',
    modes.file.multi === 3 && modes.file.rods > modes.off.rods, JSON.stringify(modes.file));
  // distance 档把苯环整环判为芳香 → 每根键画成一实一虚，虚线段数远多于双股实线
  check('distance → 芳香环一实一虚，段数多于 file 档',
    modes.distance.rods > modes.file.rods, JSON.stringify(modes.distance));
  check('dynamic 与静态 distance 用同一套距离判据（键级数一致）',
    modes.dynamic.rods === modes.distance.rods && modes.dynamic.multi === modes.distance.multi,
    JSON.stringify({dynamic:modes.dynamic, distance:modes.distance}));

  // 芳香环识别：直接读推断结果（stats 由 perceiveBondOrders 给出）
  const arom = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const r = V.bondOrder.perceive(c.atoms, { singleScale: V.bondOrder.GV.single });
    return { rings: r.stats.aromaticRings, aromatic: r.stats.aromatic, multi: r.stats.multi,
             under: r.stats.valenceUnder, over: r.stats.valenceOver };
  })()`);
  check('苯环 → 识别 6 根芳香环键（保 aromatic，不做 Kekulé 交替）',
    arom.rings === 6 && arom.aromatic === 6 && arom.multi === 0, JSON.stringify(arom));
  check('苯环价态体检无误报（芳香键按 1.5 计 → C 恰好 4 价）',
    arom.under === 0 && arom.over === 0, JSON.stringify(arom));

  // 多键粗细：每股半径单股 1.0× / 双股 0.78× / 三股 0.62×
  const thin = await ev(`(async () => {
    const B = await import('/src/geom/bonds.js');
    const a = [0,0,0], b = [1.4,0,0];
    const s1 = B.bondStrands(a, b, 1, 'solid', 0.30, null);
    const s2 = B.bondStrands(a, b, 2, 'solid', 0.30, null);
    const s3 = B.bondStrands(a, b, 3, 'solid', 0.30, null);
    return { n: [s1.length, s2.length, s3.length], r: [s1[0].rScale, s2[0].rScale, s3[0].rScale] };
  })()`);
  check('多键股数 1/2/3 且粗细 1.0×/0.78×/0.62×（两股不糊成一根粗棒）',
    thin.n.join(',') === '1,2,3' && thin.r.join(',') === '1,0.78,0.62', JSON.stringify(thin));

  // 芳香键开关（v1.14.0，2026-11-13）：开 = 一实一虚；关 = Kekulé 交替
  const ar = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const cp = () => c.bonds.map(b => ({ ...b }));
    const o = { source: c.bondOrderSource, kind: c.kind };
    const on  = V.bondOrder.apply(c.atoms, cp(), 'distance', { ...o, aromatic: true });
    const off = V.bondOrder.apply(c.atoms, cp(), 'distance', { ...o, aromatic: false });
    return { onArom: on.stats.aromaticRings, onMode: on.stats.aromaticMode, rings: on.stats.ringCount,
             offArom: off.stats.aromaticRings, offMode: off.stats.aromaticMode,
             offDbl: off.bonds.filter(b => b.order > 1).length };
  })()`);
  check('芳香键开 = 一实一虚（6 根 aromatic / 1 个环）',
    ar.onArom === 6 && ar.onMode === 'aromatic' && ar.rings === 1, JSON.stringify(ar));
  check('芳香键关 = Kekulé 交替（6 根环键变 3 根双键 + 3 单键，无 aromatic 残留）',
    ar.offArom === 0 && ar.offMode === 'kekule' && ar.offDbl === 3, JSON.stringify(ar));

  // 两个新开关在 GUI 里存在，且默认值符合预期（芳香开、价态约束开）
  const sw = await ev(`(() => {
    const V = __viewer, names = [];
    for (const c of V.U.molFolder.controllers) names.push(c._name);
    return { names, arom: V.state.bondAromatic, val: V.state.bondValenceCap };
  })()`);
  check('GUI 有「芳香键(一实一虚)」开关且默认开启（价态约束已改为恒开、不再是选项）',
    sw.names.includes('芳香键(一实一虚)') && sw.names.includes('价态约束键级') === false
    && sw.arom === true, JSON.stringify(sw));

  // 双键并列方向：用局部平面法检查 buildBondPerps 的结果（图形上不再沿 z 上下叠）
  const perp = await ev(`(async () => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const B = await import('/src/geom/bonds.js');
    const perps = B.buildBondPerps(c.atoms, c.bonds);
    const norm = v => { const L = Math.hypot(...v); return v.map(x => x / L); };
    const cross = (u, w) => [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]];
    const dot = (u, w) => u[0]*w[0]+u[1]*w[1]+u[2]*w[2];
    const adj = new Map();
    for (const b of c.bonds) { if (!adj.has(b.i)) adj.set(b.i, []); if (!adj.has(b.j)) adj.set(b.j, []);
      adj.get(b.i).push(b.j); adj.get(b.j).push(b.i); }
    const out = [];
    for (const b of c.bonds.filter(x => x.order > 1)) {
      const a = c.atoms[b.i].xyz, z = c.atoms[b.j].xyz;
      const d = norm(z.map((v, k) => v - a[k]));
      let n = null;
      for (const [ctr, o] of [[a, b.i], [z, b.j]]) for (const k of (adj.get(o) || []).filter(k => k !== b.i && k !== b.j)) {
        const q = c.atoms[k].xyz, v = cross(d, [q[0]-ctr[0], q[1]-ctr[1], q[2]-ctr[2]]);
        const L = Math.hypot(...v); if (L < 1e-6) continue;
        const w = v.map(x => x / L); if (!n) n = w.slice(); else { const s = dot(n, w) >= 0 ? 1 : -1;
          n = [n[0]+s*w[0], n[1]+s*w[1], n[2]+s*w[2]]; }
      }
      if (!n) continue;
      n = norm(n);
      const p = perps.get(b.i + ',' + b.j);
      out.push({ key: b.i + '-' + b.j, has: !!p, outOfPlane: p ? Math.abs(dot(p, n)) : null });
    }
    return out;
  })()`);
  check('3 根双键都算出了局部平面并列方向', perp.length === 3 && perp.every(x => x.has), JSON.stringify(perp));
  check('并列方向全部落在分子局部平面内（|p·n| ≈ 0）',
    perp.every(x => x.outOfPlane < 1e-6), JSON.stringify(perp.map(x => +x.outOfPlane.toFixed(4))));
}

// 「基于文件」在完全无键信息的文件上**不再推断**（2026-11-13 用户要求）→ 全单键
if (await boot(`${BASE}/index.html?load=/atest/_tmp/bond_benzene_noinfo.xyz`)) {
  const none = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const rods = () => { let n = 0; V.session.active.mol.molGroup.traverse(o => {
      if (o.isInstancedMesh && o.name.startsWith('atoms-bond-')) n += o.count; }); return n; };
    const st = V.session.active.mol;               // 渲染实际用的键表（xyz 的 cube.bonds 是空的）
    const bo = (mode) => V.bondOrder.apply(c.atoms, st.rawBonds.map(b => ({ ...b })), mode,
      { source: c.bondOrderSource, kind: c.kind });
    const f = bo('file'), d = bo('distance');
    V.state.bondOrderMode = 'file'; V.buildMolecule(); const rodsFile = rods();
    V.state.bondOrderMode = 'distance'; V.buildMolecule(); const rodsDist = rods();
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return { src: c.bondOrderSource, fileFrom: f.stats.from, distFrom: d.stats.from,
             fileMulti: f.stats.multi + f.stats.resonant, distMulti: d.stats.multi + d.stats.resonant,
             fileRods: rodsFile, distRods: rodsDist, nBonds: st.rawBonds.length };
  })()`);
  check('xyz（无键信息）在「基于文件」档 = 全单键（不做推断），切到距离档才出多键',
    none && none.fileFrom === '文件无键信息（全单键）' && none.fileMulti === 0
    && none.distMulti > 0 && none.fileRods < none.distRods && none.src === 'none',
    JSON.stringify(none));
}

// 稠环：萘 / 蒽 / 联苯 / 吡啶 / 吡咯 的芳香环识别（「基于距离」档）
console.log('\n=== 芳香环 / 稠环（v1.14.0，2026-11-13） ===');
for (const [file, want] of [
  ['bond_naphthalene.xyz', { rings: 2, ringBonds: 11, kekule: 5 }],
  ['bond_anthracene.xyz', { rings: 3, ringBonds: 16, kekule: 7 }],
  ['bond_tetracene.xyz', { rings: 4, ringBonds: 21, kekule: 9 }],
  ['bond_biphenyl.xyz', { rings: 2, ringBonds: 12, kekule: 6 }],
  ['bond_pyridine.xyz', { rings: 1, ringBonds: 6, kekule: 3 }],
  ['bond_pyrrole.xyz', { rings: 1, ringBonds: 5, kekule: 2 }],
  ['bond_cyclohexane.xyz', { rings: 0, ringBonds: 0, kekule: 0 }],
]) {
  if (!(await boot(`${BASE}/index.html?load=/atest/_tmp/${file}`))) continue;
  const r = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const st = V.session.active.mol;
    const cp = () => st.rawBonds.map(b => ({ ...b }));
    V.state.bondOrderMode = 'distance'; V.buildMolecule();
    const on = V.bondOrder.apply(c.atoms, cp(), 'distance', { source: c.bondOrderSource, aromatic: true });
    const off = V.bondOrder.apply(c.atoms, cp(), 'distance', { source: c.bondOrderSource, aromatic: false });
    const dbl = off.bonds.filter(b => b.order > 1);
    const cnt = new Map();
    for (const b of dbl) { cnt.set(b.i, (cnt.get(b.i) || 0) + 1); cnt.set(b.j, (cnt.get(b.j) || 0) + 1); }
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return { rings: on.stats.ringCount, ringBonds: on.stats.aromaticRings, resonant: on.stats.resonant,
             kekule: dbl.length, maxPerAtom: Math.max(0, ...cnt.values()),
             under: on.stats.valenceUnder, over: on.stats.valenceOver };
  })()`);
  check(`${file.replace('bond_', '')}：${want.rings} 环 / ${want.ringBonds} 根环键 / Kekulé ${want.kekule} 双键，且每原子至多 1 根双键`,
    r && r.rings === want.rings && r.ringBonds === want.ringBonds && r.kekule === want.kekule
    && r.maxPerAtom <= 1 && r.under === 0 && r.over === 0, JSON.stringify(r));
}

// 芳香键的「内圈虚线」：共用边必须两侧都给方向（否则有一侧会画到环外）
if (await boot(`${BASE}/index.html?load=/atest/_tmp/bond_naphthalene.xyz`)) {
  const sd = await ev(`(() => {
    const V = __viewer;
    V.state.bondOrderMode = 'distance'; V.buildMolecule();
    const st = V.session.active.mol;
    const map = st.aromSides || new Map();
    let one = 0, two = 0;
    for (const v of map.values()) { if (v.length === 1) one++; else if (v.length === 2) two++; }
    // 每根芳香键的虚线偏移方向都必须指向本环的环心（用环心方向点乘验证）
    let bad = 0;
    for (const [k, list] of (st.aromDirs || new Map())) {
      const p = st.perps ? st.perps.get(k) : null;
      if (!p) continue;
      const sides = map.get(k) || [];
      for (const u of list) {
        const d = u[0] * p[0] + u[1] * p[1] + u[2] * p[2];
        if (Math.abs(d) < 1e-6) continue;
        if (!sides.includes(d > 0 ? 1 : -1)) bad++;
      }
    }
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return { one, two, bad, total: map.size };
  })()`);
  check('萘：11 根芳香键都有内圈方向，共用边两侧都给（1 根 2 侧）',
    sd.total === 11 && sd.one === 10 && sd.two === 1, JSON.stringify(sd));
  check('每根芳香键的内圈虚线都指向环心（不存在画到环外的股）', sd.bad === 0, JSON.stringify(sd));
}

// 价态约束键级：开关到底改变什么（中心碳连 3 根 1.35 Å 短键）
if (await boot(`${BASE}/index.html?load=/atest/_tmp/bond_overvalence.xyz`)) {
  const cap = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    V.state.bondOrderMode = 'distance'; V.buildMolecule();
    const st = V.session.active.mol;
    const sum = (bs) => { const m = new Map(); for (const b of bs) { m.set(b.i,(m.get(b.i)||0)+b.order); m.set(b.j,(m.get(b.j)||0)+b.order); } return m.get(0); };
    // 界面固定走「价态约束开」；关掉只是纯函数的调试入口
    const on = { central: sum(st.bonds), capped: st.boStats.capped, dbl: st.bonds.filter(b=>b.order>1).length, over: st.boStats.valenceOver };
    const loose = V.bondOrder.apply(c.atoms, st.rawBonds.map(b => ({ ...b })), 'distance',
      { source: c.bondOrderSource, kind: c.kind, valenceCap: false });
    const off = { central: sum(loose.bonds), capped: loose.stats.capped, dbl: loose.bonds.filter(b=>b.order>1).length, over: loose.stats.valenceOver };
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return { on, off };
  })()`);
  check('价态约束（恒开）：中心碳 4 价、2 根被降为单键',
    cap.on.central === 4 && cap.on.capped === 2 && cap.on.dbl === 1, JSON.stringify(cap.on));
  check('纯函数关掉价态约束：3 根都判双键 → 中心碳 6 价（不可能结构）',
    cap.off.central === 6 && cap.off.capped === 0 && cap.off.dbl === 3 && cap.off.over > 0,
    JSON.stringify(cap.off));
  const sc = await ev(`(() => { const V = __viewer; let has = false;
    for (const c of V.U.molFolder.controllers) if (c._name === '价态约束键级') has = true;
    return { has, arom: (() => { let h = false; for (const c of V.U.molFolder.controllers) if (c._name === '芳香键(一实一虚)') h = true; return h; })() }; })()`);
  check('GUI 不再有「价态约束键级」开关（改为恒开），但仍保留「芳香键(一实一虚)」',
    sc.has === false && sc.arom === true, JSON.stringify(sc));
}

// 标准 PDB（无键级）→ 文件档**沿用文件连接、只按距离判键级**（不重推连接），否则这一档在 PDB 上等于「全单键」
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_benzene.pdb`)) {
  const info = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    return { multi: c.bonds.filter(b => b.order > 1).length, src: c.bondOrderSource,
             warn: (c.warnings || []).filter(w => w.includes('不含键级')).length };
  })()`);
  check('(a) 标准 PDB 解析出 0 根多重键 + 明确提示格式限制',
    info.multi === 0 && info.src === 'connectivity' && info.warn === 1, JSON.stringify(info));

  const fallback = await ev(`(() => {
    const V = __viewer;
    const rods = () => { let n = 0; V.session.active.mol.molGroup.traverse(o => {
      if (o.isInstancedMesh && o.name.startsWith('atoms-bond-')) n += o.count; }); return n; };
    V.state.bondOrderMode = 'off';  V.buildMolecule(); const off = rods();
    V.state.bondOrderMode = 'file'; V.buildMolecule(); const file = rods();
    V.state.bondOrderMode = 'distance'; V.buildMolecule(); const dist = rods();
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    return { off, file, dist };
  })()`);
  check('文件档在无键级 PDB 上仍显示多键（沿用文件连接 + 距离判键级，不退回全单键）',
    fallback.file > fallback.off && fallback.file === fallback.dist, JSON.stringify(fallback));
}

// 自由基：连接按纯距离判，价态只用于键级裁剪 → 少 1 价时报「价态不足」，不硬凑双键
if (await boot(`${BASE}/index.html?load=/atest/_tmp/bond_methyl_radical.xyz`)) {
  const rad = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const r = V.bondOrder.perceive(c.atoms, { singleScale: V.bondOrder.GV.single });
    return { bonds: r.bonds.length, multi: r.stats.multi, under: r.stats.valenceUnder, over: r.stats.valenceOver };
  })()`);
  check('·CH₃ → 3 根单键、0 多重键、1 个原子价态不足（自由基提示）',
    rad.bonds === 3 && rad.multi === 0 && rad.under === 1 && rad.over === 0, JSON.stringify(rad));
}

// v1.15.0：同一子窗口里两个分子各自持有 showCell / 盒颜色 / 周期设置
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_syn.cube`)) {
  const cellTest = await ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    __viewer.state.showCell = false; __viewer.buildMolecule();   // 让新插入的分子继承「不开盒」
    const text = await (await fetch('/atest/_tmp/_mini_cell.cif')).text();
    const dt = new DataTransfer();
    dt.items.add(new File([text], 'mini.cif'));
    const el = document.getElementById('insert');
    el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(300);
    const p = __viewer.session.active;
    __viewer.selectMolecule(0);
    __viewer.state.showCell = true; __viewer.buildMolecule();
    const a = { boxes: p.cell.boxes.size, first: __viewer.state.showCell };
    __viewer.selectMolecule(1);
    const b = { second: __viewer.state.showCell, boxes: p.cell.boxes.size };
    __viewer.state.showCell = true; __viewer.buildMolecule();
    const c = { boxes: p.cell.boxes.size, second: __viewer.state.showCell };
    return { a, b, c };
  })()`);
  check('晶胞盒按分子独立：第一分子开盒时第二分子仍关',
    cellTest.a.boxes === 1 && cellTest.b.second === false && cellTest.b.boxes === 1, JSON.stringify(cellTest));
  check('第二分子单独开盒 → 两个盒子并存且各自独立',
    cellTest.c.boxes === 2 && cellTest.c.second === true, JSON.stringify(cellTest));
}

// 倒空间小窗：切投影后 controls 必须绑定到当前相机
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_mini_cell.cif`)) {
  const proj = await ev(`(() => {
    const V = __viewer, p = V.panes.active();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    // v1.23.2：小窗机位按子窗口建（p.bzView）；先确保已建，别依赖 rAF 时序
    if (!p.bzView && V.S.bzViewFor) V.S.bzViewFor(p);
    const out = { n: 0, same: [], centered: [] };
    for (const m of ['ortho', 'persp', 'ortho']) {
      const ctrl = V.U.envFolder.controllers.find(c => c.property === 'proj');
      ctrl.setValue(m);
      const v = p.bzView, c = v.controls;
      out.n++; out.same.push(!!c && c.object === v.camera);
      out.centered.push(v.camera.position.length() > 0.1);
    }
    V.state.showBZ = false; V.hooks.refreshBZUI();
    return out;
  })()`);
  check('切投影后倒空间小窗 controls 绑定当前相机且机位有效（按子窗口机位）',
    proj && proj.n === 3 && proj.same.every(Boolean) && proj.centered.every(Boolean), JSON.stringify(proj));
}

// v1.15.0：两个分子的多帧播放各自独立，切分子不打断对方的播放
if (await boot(`${BASE}/index.html?load=/atest/_tmp/_traj.xyz`)) {
  const play = await ev(`(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const V = __viewer, p = V.session.active;
    const traj = '2\\na\\nC 0 0 0\\nC 1.3 0 0\\n2\\nb\\nC 0 0 0.5\\nC 1.3 0 0.5\\n2\\nc\\nC 0 0 1\\nC 1.3 0 1\\n';
    const dt = new DataTransfer();
    dt.items.add(new File([traj], 'traj2.xyz'));
    const el = document.getElementById('insert');
    el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(300);
    const c0 = p.cubes[0], c1 = p.cubes[1];
    V.selectMolecule(0);
    V.state.frameFps = 60;
    const btn = () => V.U.framePlayCtrl.domElement.querySelector('button').textContent;
    const btn0 = btn();
    V.U.framePlayCtrl.domElement.querySelector('button').click();
    const t0 = !!V.U.frameTimers.get(c0), label0 = btn();
    const i0a = p.molDisp.get(c0).frameIndex;
    V.selectMolecule(1);
    const label1 = btn(), t0AfterSwitch = !!V.U.frameTimers.get(c0);
    let i0b = p.molDisp.get(c0).frameIndex;
    for (let k = 0; k < 20 && i0b === i0a; k++) { await wait(50); i0b = p.molDisp.get(c0).frameIndex; }
    V.U.framePlayCtrl.domElement.querySelector('button').click();
    const t1 = !!V.U.frameTimers.get(c1);
    V.selectMolecule(0);
    const labelBack = btn();
    for (const t of V.U.frameTimers.values()) clearInterval(t);
    V.U.frameTimers.clear();
    return { btn0, t0, label0, i0a, label1, t0AfterSwitch, i0b, t1, labelBack };
  })()`);
  check('播放定时器按分子持有，切分子不打断原分子播放',
    play.t0 === true && play.t0AfterSwitch === true && play.i0b !== play.i0a, JSON.stringify(play));
  check('播放按钮只反映当前分子状态，切回后恢复 ⏸',
    play.btn0 === '▶ 播放' && play.label0 === '⏸ 停止'
      && play.label1 === '▶ 播放' && play.t1 === true && play.labelBack === '⏸ 停止', JSON.stringify(play));
}

// ---- TbNbO4：CIF 对称展开后不能把 _geom_bond 映射错位；f 区金属–金属不画 ----
if (await boot(`${BASE}/index.html?load=/atest/kpath_cif/mC3_COD7230067.cif`)) {
  const tb = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const st = V.session.active.mol;
    const bs = st.bonds || [];
    const by = {};
    for (const b of bs) {
      const k = c.atoms[b.i].Z + '-' + c.atoms[b.j].Z;
      by[k] = (by[k] || 0) + 1;
    }
    return { n: c.atoms.length, source: c.bondOrderSource || 'none', nBonds: bs.length, by };
  })()`);
  check('TbNbO4：不再出现 Nb–Nb / Tb–Tb / Nb–Tb 假键',
    tb.source === 'none' && !tb.by['41-41'] && !tb.by['65-65'] && !tb.by['41-65']
    && (tb.by['8-65'] || 0) > 0 && (tb.by['41-8'] || 0) > 0,
    JSON.stringify(tb));
}

if (await boot(`${BASE}/index.html?load=/atest/_tmp/_cross_cell.cif`)) {
  const xb = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    const view = p.mol.views.get(c);
    let rods = 0;
    view.group.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-bond-')) rods += o.count; });
    return { bonds:view.stats.bonds.length, rods };
  })()`);
  check('单胞无镜像也画最小镜像跨胞键（边界两截）',
    xb.bonds === 1 && xb.rods > 0, JSON.stringify(xb));
}

// oC2_COD1000280：C 心正交，晶胞向量带 1e-16 非对角项，盒壁 S 的分数坐标会算成 -2e-17。
// 截断函数若把它当成"已出盒"，会整体返回 null → 渲染层按普通键画**未平移的整根**，
// 于是跨胞键变成横穿同一晶胞的 11.3 Å 长棍（拆成两半后每截 5.6 Å）。
if (await boot(`${BASE}/index.html?load=/atest/kpath_cif/oC2_COD1000280.cif`)) {
  const oc = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    V.state.bondOrderMode = 'file'; V.buildMolecule();
    const view = p.mol.views.get(c);
    let max = 0, rods = 0;
    view.group.traverse(o => {
      if (!(o.isInstancedMesh && o.name.startsWith('atoms-bond-'))) return;
      const a = o.instanceMatrix.array;
      for (let k = 0; k < o.count; k++) {
        const m = a.subarray(k * 16, k * 16 + 16);
        const L = Math.hypot(m[4], m[5], m[6]);
        if (L > max) max = L;
        rods++;
      }
    });
    return { max:+max.toFixed(3), rods, bonds:view.stats.bonds.length };
  })()`);
  // 实心单键按 1/2 分色，最长 ≤ 最长键/2（La–S 3.168 → 1.584）；出现 >2 就是未平移长棍
  check('oC2：跨胞键在盒壁截断，不再画成穿胞长棍', oc.max < 2.0, JSON.stringify(oc));
}

if (await boot(`${BASE}/index.html?load=/atest/_tmp/_mini_cell.cif`)) {
  const locked = await ev(`(() => {
    const V = __viewer, p = V.session.active, c = p.cubes[p.molCube];
    c.symState = c.symState || {};
    c.symState.manual = { system:'cubic', pointGroup:'m-3', SG:221, locked:true };
    const inp = V.U.cellParamCtrls[0].domElement.querySelector('input');
    inp.value = '12.4138';
    inp.dispatchEvent(new Event('input', { bubbles:true }));
    inp.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter', bubbles:true, cancelable:true }));
    return { a:c.cell.a, b:c.cell.b, c:c.cell.c };
  })()`);
  check('立方锁定时只改 a 会把 12.4138 精确广播给 b/c',
    locked.a === 12.4138 && locked.b === 12.4138 && locked.c === 12.4138, JSON.stringify(locked));
}

if (await boot(`${BASE}/index.html?load=/atest/_tmp/_mini_cell.cif`)) {
  const lim = await ev(`(() => {
    const V = __viewer, row = V.U.periodicRows[0], inps = row.querySelectorAll('input');
    inps[0].value = '2'; inps[0].dispatchEvent(new Event('change', { bubbles:true }));
    const lo = V.state.molP.xLo;
    inps[1].value = '-3'; inps[1].dispatchEvent(new Event('change', { bubbles:true }));
    const hi = V.state.molP.xHi;
    inps[0].value = '0'; inps[0].dispatchEvent(new Event('change', { bubbles:true }));
    inps[1].value = '0'; inps[1].dispatchEvent(new Event('change', { bubbles:true }));
    return { lo, hi };
  })()`);
  check('周期范围下限被限制 ≤0、上限被限制 ≥0',
    lim.lo === 0 && lim.hi === 0, JSON.stringify(lim));
}

if (await boot(`${BASE}/index.html?load=/atest/_tmp/_mini_cell.cif`)) {
  const lit = await ev(`(() => {
    const V=__viewer, S=V.S, p=V.session.active, cam=S.camera, lights=[];
    S.scene.traverse(o => { if (o.isDirectionalLight) lights.push(o); });
    if (!lights.length) return { n:0, ok:false };
    const pos0 = lights.map(l => l.position.clone()), tar0 = lights.map(l => l.target.position.clone());
    const p0 = cam.position.clone();
    V.orbitBy(140, 0);
    const posSame = lights.every((l,i) => l.position.distanceTo(pos0[i]) < 1e-9);
    const tarSame = lights.every((l,i) => l.target.position.distanceTo(tar0[i]) < 1e-9);
    const ambCtrl = V.U.envFolder.controllers.find(c => c.property === 'amb');
    const oldAmb = V.state.amb;
    ambCtrl.setValue(1.23);
    let ambInt = null;
    S.scene.traverse(o => { if (o.isAmbientLight) ambInt = o.intensity; });
    ambCtrl.setValue(oldAmb);
    const lookCtrl = V.U.atomLookCtrl, oldLook = V.state.atomLook;
    lookCtrl.setValue('plastic');
    const pm = p.mol.views.get(p.cubes[0]).mats[0];
    const plastic = { ei:pm.emissiveIntensity, type:pm.type, flat:pm.flatShading, low:pm.userData.simple };
    lookCtrl.setValue('glow');
    const gm = p.mol.views.get(p.cubes[0]).mats[0];
    const glow = { ei:gm.emissiveIntensity, em:gm.emissive.getHexString(), color:gm.color.getHexString() };
    lookCtrl.setValue(oldLook);
    // 灯光跟随视角开关：默认关，打开后灯位/目标随相机旋转，关闭后恢复世界固定
    const followCtrl = V.U.envFolder.controllers.find(c => c.property === 'lightFollowView');
    const defaultOff = V.state.lightFollowView === false && !!followCtrl;
    const worldDir = () => lights[0].position.clone().sub(lights[0].target.position).normalize();
    const w0 = worldDir();
    followCtrl.setValue(true);
    const w1 = worldDir();              // 打开那一刻：世界方向应与切换前一致
    const openDot = w0.dot(w1);
    const light0 = lights[0];
    const local = () => light0.position.clone().sub(light0.target.position).normalize()
      .applyQuaternion(cam.quaternion.clone().invert());
    S.lightForCamera(cam);
    const ld0 = local(), cam0 = cam.position.clone(), lp0 = light0.position.clone();
    V.orbitBy(150, 0);
    S.lightForCamera(cam);              // 模拟渲染前的灯光更新
    const ld1 = local(), followDot = ld0.dot(ld1);
    const followMoved = cam.position.distanceTo(cam0) > 1e-6
      && light0.target.position.distanceTo(cam.position) < 1e-6
      && light0.position.distanceTo(lp0) > 1e-6;
    const w2 = worldDir();
    followCtrl.setValue(false);
    const w3 = worldDir();              // 关闭那一刻：世界方向应与切换前一致
    const closeDot = w2.dot(w3);
    const posBack = lights.map(l => l.position.clone());
    V.orbitBy(20, 0);
    const backFixed = lights.every((l,i) => l.position.distanceTo(posBack[i]) < 1e-9);
    // 关闭后角度控件必须与真实世界光向一致（无隐藏补偿残留）
    const az = V.state.keyAz * Math.PI / 180, el = V.state.keyEl * Math.PI / 180;
    const expect = [Math.cos(el)*Math.sin(az), Math.cos(el)*Math.cos(az), Math.sin(el)];
    const wNow = worldDir(), angleDot = expect[0]*wNow.x + expect[1]*wNow.y + expect[2]*wNow.z;
    return { n:lights.length, moved:cam.position.distanceTo(p0)>1e-6, posSame, tarSame, ambInt,
             plastic, glow, defaultOff, followMoved, followDot, openDot, closeDot, backFixed, angleDot };
  })()`);
  check('灯光世界固定：旋转视角后灯位/目标不变 + 环境光控件仍能改强度',
    lit.ok !== false && lit.n === 3 && lit.moved && lit.posSame && lit.tarSame
      && Math.abs(lit.ambInt - 1.23) < 1e-9,
    JSON.stringify(lit));
  check('灯光跟随视角开关：默认关，打开后灯位/目标随相机转，关闭后恢复世界固定',
    lit.defaultOff === true && lit.followMoved === true && lit.followDot > 0.999999
      && lit.backFixed === true,
    JSON.stringify({ defaultOff:lit.defaultOff, followMoved:lit.followMoved,
      followDot:lit.followDot, backFixed:lit.backFixed }));
  check('切换灯光跟随视角开关那一刻世界光向不跳变',
    lit.openDot > 0.999999 && lit.closeDot > 0.999999,
    JSON.stringify({ openDot:lit.openDot, closeDot:lit.closeDot }));
  check('切回世界固定后角度控件与真实光向一致（无隐藏补偿残留）',
    lit.angleDot > 0.999999, JSON.stringify({ angleDot:lit.angleDot }));
  check('塑料为无自发光平滑 Lambert，荧光档 emissive 跟随颜色',
    lit.plastic.ei === 0 && lit.plastic.type === 'MeshLambertMaterial' && lit.plastic.flat === false
      && lit.glow.ei > 0 && lit.glow.em === lit.glow.color,
    JSON.stringify({ plastic:lit.plastic, glow:lit.glow }));
}

// 分层显示：改名、按文件显隐、默认开启、逐层独立设置
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0678.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0678.com`)) {
    const lay = await ev(`(() => {
      const V = __viewer, U = V.U;
      const on = V.state.oniomLayers;
      const sw = U.layerCtrl?.domElement.style.display !== 'none';
      const dd = U.layerIdxCtrl?.domElement.style.display !== 'none';
      const names = U.molFolder.controllers.map(c => c._name);
      // M 层设为 line（默认 stick），再切回 H 看是否独立
      V.state.layerIdx = 1; U.syncLayerControls && U.syncLayerControls();
      const m0 = V.state.layerUI.molMode;
      V.state.layerUI.molMode = 'line'; V.buildMolecule();
      const m1 = V.state.layerUI.molMode;
      V.state.layerIdx = 0;
      const h = V.state.layerUI.molMode;
      V.state.layerIdx = 1; V.state.layerUI.molMode = m0; V.state.layerIdx = 0;
      V.buildMolecule();
      return { on, sw, dd, hasNewName: names.includes('分层显示'), noOldName: !names.includes('ONIOM 分层显示'), m0, m1, h };
    })()`);
    check('分层显示：改名/默认开启/可分层文件显隐/逐层独立设置',
      lay.on === true && lay.sw === true && lay.dd === true && lay.hasNewName && lay.noOldName
        && lay.m0 === 'stick' && lay.m1 === 'line' && lay.h === 'bs',
      JSON.stringify(lay));
  }
}
// 0706 只有 H/M 两层：层下拉按实际层生成；每层显示开关生效
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0706.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0706.com`)) {
    const r = await ev(`(async () => {
      const V = __viewer, U = V.U;
      const sel = U.layerIdxCtrl?.domElement?.querySelector('select');
      const opts = sel ? [...sel.options].filter(o => !o.hidden).map(o => o.textContent) : [];
      const hasL = opts.some(x => /低层 L/.test(x));
      // 关掉 M 层可见性，球数应减少
      const balls = () => { let n=0; V.S.root.traverse(o=>{ if(o.isInstancedMesh&&o.name.startsWith('atoms-ball-')) n+=o.count; }); return n; };
      // ⚠ 分子是在载入后的下一帧才建出来的：不等它，before 会取到 0，
      //   "隐藏后球数减少"就成了 0 → 56 的假阳性（v1.23.2 实测偶发一次）。
      for (let i = 0; i < 60 && balls() === 0; i++) await new Promise(x => setTimeout(x, 50));
      const before = balls();
      V.state.layerIdx = 1; V.U.syncLayerControls && V.U.syncLayerControls();
      V.state.layerUI.visible = false; V.buildMolecule();
      const after = balls();
      V.state.layerUI.visible = true; V.buildMolecule();
      return { opts, hasL, before, after };
    })()`);
    check('分层显示：层选项按实际层生成（0706 无 L）且每层可隐藏',
      r.opts.length === 2 && !r.hasL && r.before > r.after && r.after >= 0,
      JSON.stringify(r));
  }
}

// 普通分子文件：分层控件隐藏
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0000.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0000.com`)) {
    const plain = await ev(`(() => {
      const V = __viewer, U = V.U;
      return { sw: U.layerCtrl?.domElement.style.display, dd: U.layerIdxCtrl?.domElement.style.display };
    })()`);
    check('分层显示：普通文件隐藏分层控件',
      plain.sw === 'none' && plain.dd === 'none', JSON.stringify(plain));
  }
}

// ONIOM 分层显示（GaussView 风格）：H 球棍 / M 管状 / L 线框 —— 开启后只有 H 层画球
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0678.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0678.com`)) {
    const layers = await ev(`(() => {
      const V = __viewer, c = V.store.cubes[V.state.molCube];
      const ballStat = () => { let n = 0, rs = [];
        V.S.root.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-ball-')) {
          n += o.count; const m=o.instanceMatrix.array;
          rs.push(Math.hypot(m[0],m[1],m[2])); } });
        return { n, rs: rs.sort((a,b)=>a-b) }; };
      const stat = ballStat();
      return { nat: c.atoms.length, oniom: !!(c.gaussian && c.gaussian.oniom),
        layers: (c.gaussian && c.gaussian.layers) || {}, stat };
    })()`);
    // 所有原子都有球（球半径随元素/层变化）；ONIOM 层元数据完整
    check('ONIOM 文件：层元数据完整、全原子有球',
      layers.oniom === true && layers.nat === 10 && layers.stat.n === 10
        && (layers.layers.H || []).length === 3 && (layers.layers.M || []).length === 3
        && (layers.layers.L || []).length === 4,
      JSON.stringify(layers));
  }
}

// 双键端口：第一股留键轴（原子球覆盖）、第二股偏移并各自加小球帽
if (fs.existsSync(path.join(here, '..', 'atest', '_tmp', '_dbl.mol2'))) {
  if (await boot(`${BASE}/index.html?load=/atest/_tmp/_dbl.mol2`)) {
    const caps = await ev(`(() => {
      const V = __viewer;
      const nat = V.store.cubes[0].atoms.length;
      let balls = 0, radii = [];
      V.state.oniomLayers = false;                 // 关分层：统一棍式，球帽半径一致
      V.state.molMode = 'stick'; V.buildMolecule();
      V.S.root.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-ball-')) {
        balls += o.count; const m=o.instanceMatrix.array;
        for (let i=0;i<o.count;i++) radii.push(Math.hypot(m[i*16],m[i*16+1],m[i*16+2])); } });
      V.state.molMode = 'bs'; V.buildMolecule();
      let bsBalls = 0;
      V.S.root.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-ball-')) bsBalls += o.count; });
      return { nat, balls, bsBalls, minR: Math.min(...radii), maxR: Math.max(...radii) };
    })()`);
    // 棍式（仅 stick）：球全部由键端封口产生，没有"原子球"。
    // 乙烯：2 根 C–H 单键 → 4 颗键半径大球；C=C 两股 → 4 颗小球，其中 C 端的 2 颗被大球盖住
    // → 4 + 2 = 6？实测 7：H 端两颗大球 + C 端两颗大球 + C=C 两股在 C 端各 1（去重后两股分开）
    check('棍式所有球由键端封口产生（单键大球 + 多键小球帽）',
      caps.balls > caps.nat && caps.minR < caps.maxR
        && Math.abs(caps.minR - 0.13 * 1.2 * 0.40) < 1e-3
        && Math.abs(caps.maxR - 0.13 * 1.2) < 1e-3,
      JSON.stringify(caps));
    // 球棍式：原子球很大（元素半径×scale），双股对称偏移都埋在球里 → 一颗帽都不加
    check('球棍式双键不加端帽（对称偏移、键端没入球内）',
      caps.bsBalls === caps.nat, JSON.stringify({ nat: caps.nat, bsBalls: caps.bsBalls }));
  }
}

// 切显示模式不重置视角（相机位置/朝向保持）
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0000.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0000.com`)) {
    const cam = await ev(`(() => {
      const V = __viewer, c = V.S.camera;
      c.position.set(2.3, 1.7, 3.1); c.lookAt(0, 0, 0); c.updateMatrixWorld();
      const pos0 = c.position.toArray(), q0 = c.quaternion.toArray();
      for (const k of ['stick','line','cpk','bs']) V.state.molMode = k, V.buildMolecule();
      return { pos0, pos1: c.position.toArray(), q0, q1: c.quaternion.toArray() };
    })()`);
    const same = cam.pos0.every((v,i)=>Math.abs(v-cam.pos1[i])<1e-6)
              && cam.q0.every((v,i)=>Math.abs(v-cam.q1[i])<1e-6);
    check('切显示模式不重置视角（相机位置与朝向保持）', same, JSON.stringify(cam));
  }
}

// 显示模式外观：球棍 1.0× / 棍式 1.2× 棍 / 线式 0.4× 细棍（都是圆柱，线式不再用 LineSegments）
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0000.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0000.com`)) {
    const radii = await ev(`(() => {
      const V = __viewer;
      const pick = () => { let r = 0;
        V.S.root.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-bond-') && !r) {
          const m = new Float32Array(16); o.instanceMatrix.array.slice(0,16).forEach((v,i)=>m[i]=v);
          r = Math.hypot(m[0],m[1],m[2]); } });
        return r; };
      const out = {};
      const ballR = () => { let r=0; V.S.root.traverse(o => { if(o.isInstancedMesh && o.name.startsWith('atoms-ball-') && !r) { const m=o.instanceMatrix.array; r=Math.hypot(m[0],m[1],m[2]); } }); return r; };
      for (const k of ['bs','stick','line']) { V.state.molMode = k; V.buildMolecule(); out[k] = pick(); out[k+'Ball'] = ballR(); out[k+'Disabled'] = !!(V.U && V.U.ballScaleCtrl && V.U.ballScaleCtrl._disabled); }
      V.state.molMode = 'bs'; V.buildMolecule();
      return out;
    })()`);
    const r0 = radii.bs || 0;
    check('显示模式外观：棍式 1.2× 棍、线式 0.4× 细棍（圆柱）',
      r0 > 0 && Math.abs(radii.stick / r0 - 1.2) < 0.02 && Math.abs(radii.line / r0 - 0.4) < 0.02,
      JSON.stringify(radii));
  }
}

// 棍式/线式：球半径与键半径相切、与元素无关；球大小控件禁用
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0000.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0000.com`)) {
    const tang = await ev(`(() => {
      const V = __viewer;
      const radius = (prefix) => { let r=0; V.S.root.traverse(o => {
        if (o.isInstancedMesh && o.name.startsWith(prefix) && !r) { const m=o.instanceMatrix.array; r=Math.hypot(m[0],m[1],m[2]); } }); return r; };
      V.state.molMode='stick'; V.U.syncMolSizeControls && V.U.syncMolSizeControls(); V.buildMolecule();
      const sb=radius('atoms-bond-'), sBall=radius('atoms-ball-');
      const sDis=!!(V.U.ballScaleCtrl && V.U.ballScaleCtrl._disabled);
      V.state.molMode='line'; V.U.syncMolSizeControls && V.U.syncMolSizeControls(); V.buildMolecule();
      const lb=radius('atoms-bond-'), lBall=radius('atoms-ball-');
      const lDis=!!(V.U.ballScaleCtrl && V.U.ballScaleCtrl._disabled);
      V.state.molMode='bs'; V.U.syncMolSizeControls && V.U.syncMolSizeControls(); V.buildMolecule();
      const bsDis=!!(V.U.ballScaleCtrl && V.U.ballScaleCtrl._disabled);
      V.state.molMode='cpk'; V.U.syncMolSizeControls && V.U.syncMolSizeControls(); V.buildMolecule();
      const cpkBondDis=!!(V.U.bondRadiusCtrl && V.U.bondRadiusCtrl._disabled);
      const cpkBallDis=!!(V.U.ballScaleCtrl && V.U.ballScaleCtrl._disabled);
      V.state.molMode='bs'; V.U.syncMolSizeControls && V.U.syncMolSizeControls(); V.buildMolecule();
      return { sb, sBall, lb, lBall, sDis, lDis, bsDis, cpkBondDis, cpkBallDis };
    })()`);
    check('棍式/线式球与键相切（半径相等）且球大小控件禁用',
      Math.abs(tang.sBall - tang.sb) < 1e-3 && Math.abs(tang.lBall - tang.lb) < 1e-3
        && tang.sDis === true && tang.lDis === true && tang.bsDis === false
        && tang.cpkBondDis === true && tang.cpkBallDis === false,
      JSON.stringify(tang));
  }
}

// 棍式下水分子（O 连两根非共线键）补 junction cap，避免 V 形缺口看似断开
if (fs.existsSync(path.join(here, '..', 'atest', 'com', 'test0000.com'))) {
  if (await boot(`${BASE}/index.html?load=/atest/com/test0000.com`)) {
    const cap = await ev(`(() => {
      const V = __viewer;
      V.state.molMode = 'stick'; V.buildMolecule();
      let n = 0;
      V.S.root.traverse(o => { if (o.isInstancedMesh && o.name.startsWith('atoms-ball-')) n += o.count; });
      const got = n;
      V.state.molMode = 'bs'; V.buildMolecule();
      return { n: got };
    })()`);
    check('棍式：所有原子都有与键相切的球（水分子 3 个）',
      cap.n === 3, JSON.stringify(cap));
  }
}

// Gaussian 输入格式（.gjf / .com）：笛卡尔 + Z-matrix 经 UI 载入路径
if (fs.existsSync(path.join(here, '..', 'atest', '_tmp'))) {
  const fdir = path.join(here, '..', 'atest', '_tmp');
  const cart = path.join(fdir, '_test_water.gjf');
  const zmat = path.join(fdir, '_test_ch4.com');
  fs.writeFileSync(cart, [
    '%chk=water.chk', '#p B3LYP/6-31G(d) opt', '', 'water', '', '0 1',
    'O 0.000000 0.000000 0.117300',
    'H 0.000000 0.757200 -0.469200',
    'H 0.000000 -0.757200 -0.469200', '', '',
  ].join('\n'));
  fs.writeFileSync(zmat, [
    '#p HF/STO-3G', '', 'methane z-matrix with variables', '', '-1 2',
    'C', 'H 1 r', 'H 1 r 2 a',
    'H 1 r 2 a 3 d', 'H 1 r 2 a 3 d2', '',
    'r=1.09', 'a 109.5', 'd=120.0,d2=240.0', '',
  ].join('\n'));
  if (await boot(`${BASE}/index.html?load=/atest/_tmp/_test_water.gjf`)) {
    const g = await ev(`(() => {
      const c = __viewer.store.cubes[0];
      return { kind:c.kind, nat:c.atoms.length, Z:c.atoms.map(a=>a.Z), grid:c.hasGrid, cell:c.hasCell };
    })()`);
    check('Gaussian .gjf 经 UI 载入：识别为 gjf、水分子 3 原子、无格点',
      g.kind === 'gjf' && g.nat === 3 && g.Z.join(',') === '8,1,1'
        && g.grid === false && g.cell === false, JSON.stringify(g));
  }
  if (await boot(`${BASE}/index.html?load=/atest/_tmp/_test_ch4.com`)) {
    const m = await ev(`(() => {
      const c = __viewer.store.cubes[0], p = c.xyz || c.atoms;
      return { kind:c.kind, nat:c.atoms.length, Z:c.atoms.map(a=>a.Z),
        dists:c.atoms.slice(1).map(a=>Math.hypot(...a.xyz)) };
    })()`);
    check('Gaussian .com Z-matrix 经 UI 载入：甲烷 5 原子、4 根 CH 键长一致',
      m.kind === 'gjf' && m.nat === 5 && m.Z.join(',') === '6,1,1,1,1'
        && m.dists.every(d => Math.abs(d - 1.09) < 1e-3), JSON.stringify(m));
  }
  fs.rmSync(cart, { force: true }); fs.rmSync(zmat, { force: true });
}

console.log('\n' + '─'.repeat(60));
const bad = results.filter(r => !r[1]);
console.log(`${results.length - bad.length}/${results.length} passed`);
if (bad.length) { console.log('失败：'); for (const b of bad) console.log('  - ' + b[0] + '  ' + (b[2] || '')); }
await closeCdpTarget();
if (!results.length) { console.log('FAIL 零断言覆盖：没有执行任何 check'); }
process.exit((bad.length || !results.length) ? 2 : 0);
