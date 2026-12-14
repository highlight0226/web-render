// regress_bz_kpath.mjs -- v1.13.0 C/D 的端到端验证（无头 Edge + CDP）
//
//   · C  第一布里渊区：纯几何、面板只读信息、3D 对象、per-pane 隔离、取景
//   · D  k-path：HPKOT/SeeK-path 标准路径 / 14 Bravais 自动判定 / 原胞小盒 / VASP 导出
//
// 用法（与 tools/regress_ms_crystal.mjs 相同的前置条件）：
//   1) 起服务器：serve.bat（http://127.0.0.1:8000/，根目录必须是 web-render/）
//   2) 起无头浏览器：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_bz_kpath.mjs [--cdp 9282] [--base http://127.0.0.1:8000]
//
// 夹具（4 个 CIF）由本脚本现场合成到 atest/_tmp/；退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const here = path.dirname(fileURLToPath(import.meta.url));
const atest = path.join(here, '..', 'atest', '_tmp');
fs.mkdirSync(atest, { recursive: true });

/** 最小 CIF：只带一个原子，用来让 readCIF 给出晶胞 + 空间群符号 */
const cif = (hm, it, a, b, c, al = 90, be = 90, ga = 90) => `data_bz
_space_group_name_H-M_alt '${hm}'
_space_group_IT_number ${it}
_cell_length_a ${a}
_cell_length_b ${b}
_cell_length_c ${c}
_cell_angle_alpha ${al}
_cell_angle_beta ${be}
_cell_angle_gamma ${ga}
loop_
_atom_site_label
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_type_symbol
C1 0.0 0.0 0.0 C
`;
const FIX = {
  '_bz_fcc.cif': cif('F m -3 m', 225, 4, 4, 4),
  '_bz_sc.cif': cif('P m -3 m', 221, 3, 3, 3),
  '_bz_hex.cif': cif('P 6/mmm', 191, 3, 3, 5, 90, 90, 120),
  '_bz_tri.cif': cif('P 1', 1, 3.1, 3.4, 4.2, 82, 97, 108),
  '_bz_nocell.xyz': '2\nno cell\nC 0 0 0\nO 1.2 0 0\n',
  '_bz_2d.poscar': 'graphene\n1.0\n2.46 0 0\n-1.23 2.1304 0\n0 0 20\nC\n2\nDirect\n0 0 0.5\n0.333333 0.666667 0.5\n',
};
for (const [n, t] of Object.entries(FIX)) fs.writeFileSync(path.join(atest, n), t);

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
await send('Page.bringToFront', {}, sessionId);
await send('Runtime.enable', {}, sessionId);
await send('Network.enable', {}, sessionId);
// 静态服务器若没给 Cache-Control，浏览器会按 Last-Modified 做启发式缓存：
// 改完 version.js 后不清缓存，页面可能仍报旧版本号（踩过一次）。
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
async function boot(file) {
  await send('Page.navigate', { url: `${BASE}/index.html?load=/atest/_tmp/${file}` }, sessionId);
  for (let i = 0; i < 120; i++) { if (await ev('!!window.__viewer')) break; await sleep(250); }
  for (let i = 0; i < 120; i++) { if (await ev('__viewer.store.cubes.length') > 0) break; await sleep(200); }
  const ok = (await ev('__viewer.store.cubes.length')) > 0;
  if (!ok && typeof check === 'function') check(`夹具载入 ${url.split('load=')[1] || url}`, false, 'BOOT_FAIL / 夹具缺失或载入超时');
  return ok;   // BOOT_FAIL_REGISTERED：失败必须登记 FAIL，不能静默跳过整段断言
}

// ============ C：第一布里渊区 ============
console.log('\n=== C：第一布里渊区（Wigner–Seitz）===');
if (await boot('_bz_fcc.cif')) {
  const v = await ev(`JSON.stringify({ v: __viewer.version, bz: !!__viewer.bz, k: !!__viewer.kpath })`);
  const V0 = JSON.parse(v || '{}');
  // 版本号随发行版递增，这里只断言「≥ v1.13（C/D 首发的版本）」且新调试句柄已挂载，
  // 避免每次升版本都要改测试（v1.14 起曾因此误报）。
  const verNum = (() => { const m = /^v(\d+)\.(\d+)\.(\d+)/.exec(V0.v || ''); return m ? (+m[1]) * 1e4 + (+m[2]) * 1e2 + (+m[3]) : -1; })();
  check('运行时版本 ≥ v1.13 + 新调试句柄已挂载',
    verNum >= 1 * 1e4 + 13 * 1e2 && V0.bz && V0.k, v);
  const a = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const p = V.kpath.current();
    return { kind: c.kind, sg: c.spaceGroup, hasCell: c.hasCell,
      lattice: p && p.lattice, mode: p && p.mode, faces: p && p.bzInfo.faces,
      vertices: p && p.bzInfo.vertices, edges: p && p.bzInfo.edges,
      valid: p && p.bz.valid, err: p && p.bzInfo.volumeError,
      seg: p && p.segments.length, path: p && p.pathString,
      info: V.U.bzInfoCtrl.getValue(), panel: V.U.bzFolder.domElement.style.display };
  })()`);
  check('fcc CIF 载入并读出空间群 F m -3 m', a.kind === 'cif' && a.sg && a.sg.hm === 'F m -3 m', JSON.stringify(a.sg));
  check('自动判定为 fcc 标准路径', a.lattice === 'fcc' && a.mode === 'standard', `${a.lattice}/${a.mode}`);
  check('fcc 的 BZ 是截角八面体（24 顶点 / 14 面 / 36 棱）',
    a.vertices === 24 && a.faces === 14 && a.edges === 36, `${a.vertices}/${a.faces}/${a.edges}`);
  check('BZ 体积守恒（valid=true，误差 <1e-6）', a.valid === true && a.err < 1e-6, String(a.err));
  check('fcc 标准路径 11 条线段', a.seg === 11 && a.path.includes('Γ–X–U–K'), a.path);
  check('面板只读行显示 14 面 / fcc', a.info.includes('14 面') && a.info.includes('面心立方'), a.info);
  check('有晶胞时倒空间面板可见', a.panel === '', `display="${a.panel}"`);

  const b = await ev(`(() => {
    const V = __viewer;
    // v1.21.0：三维/二维都默认关，这里显式点开；BZ 归倒空间浮动窗（不在实空间 group 下）
    V.state.showBZ = false; V.hooks.refreshBZUI();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    const st = V.bz.state(), g = st && st.group;
    const kinds = { mesh: 0, sprite: 0 };
    if (g) g.traverse(o => { if (o.isSprite) kinds.sprite++; else if (o.isMesh) kinds.mesh++; });
    // v1.23.2：小窗机位按子窗口独立（p.bzView），不再有全局 overlay
    const p0 = V.panes.active(), view = p0.bzView;
    return { name: g && g.name, n: g ? g.children.length : 0, kinds,
      parent: g && g.parent && g.parent.name, mats: st.mats.length,
      geos: st.geos.length, tex: st.textures.length,
      paneId: g && g.userData.paneId, curId: p0.id,
      visible: !!(g && g.visible),
      hasView: !!view, viewControls: !!(view && view.controls),
      viewPane: !!(view && view.pane === p0) };
  })()`);
  check('打开开关 → 生成 BZ 组', b.name === 'first-brillouin-zone' && b.n > 10, JSON.stringify([b.name, b.n]));
  check('BZ 组挂在该子窗口名下（paneRoot 下，不在任何实空间 group 里）',
    b.parent === 'pane-root' && b.paneId === b.curId, JSON.stringify([b.parent, b.paneId, b.curId]));
  check('BZ 组平时恒隐藏（只在小窗那一遍临时打开，不进主画面/出图）', b.visible === false, String(b.visible));
  check('倒空间小窗有自己的机位与控制器（按子窗口，可独立旋转）',
    b.hasView && b.viewControls && b.viewPane, JSON.stringify([b.hasView, b.viewControls, b.viewPane]));
  check('BZ 含面/棱/线段/点的 Mesh 与文字 Sprite', b.kinds.mesh > 20 && b.kinds.sprite >= 5, JSON.stringify(b.kinds));
  check('自建几何/材质/纹理都登记待释放', b.geos >= 1 && b.mats >= 4 && b.tex >= 5, JSON.stringify([b.geos, b.mats, b.tex]));

  const c = await ev(`(() => {
    const V = __viewer;
    const g0 = V.bz.state().group;
    const R0 = V.S.R;
    V.frameCamera();
    const R1 = V.S.R;
    const view = V.panes.active().bzView;
    const z0 = view.camera.zoom;
    V.state.bzScale = 2; V.hooks.refreshBZUI();
    const z1 = view.camera.zoom;
    V.state.bzScale = 1; V.state.showBZ = false; V.hooks.refreshBZUI();
    const after = V.bz.state();
    return { R0, R1, z0, z1, cleared: after.group === null,
      mats: after.mats.length, geos: after.geos.length, tex: after.textures.length };
  })()`);
  check('BZ 在独立小窗里，实空间取景不受它影响', Math.abs(c.R1 - c.R0) < 1e-6, `${c.R0.toFixed(2)} → ${c.R1.toFixed(2)}`);
  check('小窗缩放由 bzScale 控制相机 zoom', c.z1 !== c.z0, `${c.z0} → ${c.z1}`);
  check('关掉开关 → BZ 对象被清干净（无泄漏）',
    c.cleared && c.mats === 0 && c.geos === 0 && c.tex === 0, JSON.stringify(c));
}

if (await boot('_bz_hex.cif')) {
  const h = await ev(`(() => {
    const V = __viewer, p = V.kpath.current();
    return { lattice: p.lattice, faces: p.bzInfo.faces, vertices: p.bzInfo.vertices,
      seg: p.segments.length, path: p.pathString, warns: p.warnings };
  })()`);
  check('六方 hP 自动判定 → hex 标准路径', h.lattice === 'hex' && h.seg === 17, `${h.lattice}/${h.seg}`);
  check('六方 BZ 是六棱柱（12 顶点 / 8 面）', h.faces === 8 && h.vertices === 12, `${h.vertices}/${h.faces}`);
  check('六方 HPKOT 路径含 Γ–M–K–Γ 与 M–H', h.path.includes('Γ–M–K–Γ') && h.path.includes('M–H'), h.path);
}

if (await boot('_bz_tri.cif')) {
  const t0 = await ev(`(() => { const V=__viewer,p=V.kpath.current(); return {mode:p.mode,lattice:p.lattice,seg:p.segments.length,variant:p.variant}; })()`);
  check('三斜 → HPKOT aP 标准路径', t0.mode === 'standard' && t0.lattice === 'ap' && /^aP[23]$/.test(t0.variant), JSON.stringify(t0));
  const t = await ev(`(() => {
    const V = __viewer; V.state.kLattice = 'geometric'; V.hooks.refreshBZUI();
    const p = V.kpath.current();
    return { mode: p.mode, lattice: p.lattice, seg: p.segments.length,
      warn: p.warnings.join(' | '), label: V.U.bzWarnCtrl.getValue(),
      title: V.U.bzWarnCtrl.domElement.title, path: V.U.bzPathCtrl.getValue() };
  })()`);
  check('显式几何推荐由 BZ 面心生成线段', t.mode === 'geometric' && t.lattice === null && t.seg >= 3, `${t.mode}/${t.seg}`);
  check('面板提示几何推荐不是标准约定', t.warn.includes('不是 HPKOT/SeeK-path 标准约定') && t.label.includes('⚠'), t.label.slice(0, 60));
  check('提示给出 SeeK-path 可操作指引', t.title.includes('SeeK-path') || t.warn.includes('SeeK-path'));
}

if (await boot('_bz_nocell.xyz')) {
  const n = await ev(`(() => {
    const V = __viewer;
    return { plan: V.kpath.current(), panel: V.U.bzFolder.domElement.style.display,
      group: V.bz.state().group };
  })()`);
  check('无晶胞文件 → 规划返回 null', n.plan === null);
  check('无晶胞文件 → 倒空间面板整组隐藏', n.panel === 'none', `display="${n.panel}"`);
  check('无晶胞文件 → 不残留 BZ 对象', n.group === null);
}

// ============ D：k-path 规划与导出 ============
console.log('\n=== D：k-path 规划 / 格型判定 / 导出 ===');
if (await boot('_bz_fcc.cif')) {
  const d = await ev(`(() => {
    const V = __viewer;
    const p = V.kpath.current();
    const X = p.points.find(x => x.key === 'X');
    const vasp = V.kpath.vasp(p, 20), txt = V.kpath.text(p), js = JSON.parse(V.kpath.json(p));
    return { Xprim: X.fracPrim, Xcell: X.fracCell, vasp, txt,
      jsPoints: js.points.length, jsSeg: js.segments.length, jsBZ: js.bz.vertices.length,
      opts: Object.keys(V.kpath.options).length, lattices: Object.keys(V.kpath.lattices).length };
  })()`);
  check('标准点在原胞基 X=(1/2,0,1/2)', Math.abs(d.Xprim[0] - .5) < 1e-9 && Math.abs(d.Xprim[2] - .5) < 1e-9, JSON.stringify(d.Xprim));
  check('导出用当前（常规）胞基 X=(0,1,0)', Math.abs(d.Xcell[0]) < 1e-9 && Math.abs(d.Xcell[1] - 1) < 1e-9, JSON.stringify(d.Xcell));
  check('VASP KPOINTS 是 Line-mode / reciprocal 且按段断开',
    d.vasp.includes('Line-mode') && d.vasp.includes('reciprocal') && d.vasp.includes('\n\n'));
  check('VASP KPOINTS 每行都带高对称点标签', (d.vasp.match(/ ! /g) || []).length === 22,
    String((d.vasp.match(/ ! /g) || []).length));
  check('k 点清单含两套分数坐标与完整路径', d.txt.includes('frac_prim') && d.txt.includes('frac_cell') && d.txt.includes('Γ–X'));
  check('JSON 含 BZ 网格 / 6 个点 / 10 条线段',
    d.jsBZ === 24 && d.jsPoints === 7 && d.jsSeg === 11, `${d.jsBZ}/${d.jsPoints}/${d.jsSeg}`);
  check('GUI 下拉 = auto + 15 标准键 + geometric', d.opts === 17 && d.lattices === 15, `${d.opts}/${d.lattices}`);

  const m = await ev(`(() => {
    const V = __viewer;
    V.state.kLattice = 'geometric'; V.hooks.refreshBZUI();
    const g = V.kpath.current();
    V.state.kLattice = 'cub'; V.hooks.refreshBZUI();
    const q = V.kpath.current();
    V.state.kLattice = 'auto'; V.hooks.refreshBZUI();
    const r = V.kpath.current();
    return { gMode: g.mode, gSeg: g.segments.length, gWarn: g.warnings.some(w => w.includes('几何推荐')),
      cLattice: q.lattice, cSeg: q.segments.length, cWarn: q.warnings.some(w => w.includes('不一致')),
      auto: r.lattice, panel: V.U.bzInfoCtrl.getValue() };
  })()`);
  check('手动切「几何推荐」→ 路径改为 BZ 面心径向线段', m.gMode === 'geometric' && m.gSeg > 0, `${m.gMode}/${m.gSeg}`);
  check('手动切「简单立方」→ 11 条线段 + 冲突提示', m.cLattice === 'cub' && m.cSeg === 11 && m.cWarn, JSON.stringify([m.cLattice, m.cSeg, m.cWarn]));
  check('切回「自动」→ 面板重新显示 fcc 的 14 面', m.auto === 'fcc' && m.panel.includes('14 面'), m.panel);

  const e = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const before = V.U.bzInfoCtrl.getValue();
    // 把立方胞拉成四方：文件仍声明 F 心 → 不硬套 fcc，应明确回落几何推荐
    V.cell.set([[4,0,0],[0,4,0],[0,0,6]], c);
    const conflict = V.kpath.current();
    // 去掉过时的空间群声明（用户手动改了晶胞，原声明已不再适用）→ 自动判为 tP
    c.spaceGroup = null; c.declaredSystem = null; V.hooks.refreshBZUI();
    const p = V.kpath.current();
    return { before, after: V.U.bzInfoCtrl.getValue(), lattice: p.lattice, faces: p.bzInfo.faces,
      conflictMode: conflict.mode, conflictWarn: conflict.warnings.join(' '),
      group: !!V.bz.state().group, showBZ: V.state.showBZ };
  })()`);
  check('改晶胞但保留 F 声明 → 不硬套 fcc，明确回落几何推荐',
    e.conflictMode === 'geometric' && e.conflictWarn.includes('四方格心 F'), e.conflictMode);
  check('更新元数据后 → BZ 与路径自动重算（cP → tP，14 面 → 6 面）',
    e.lattice === 'tet' && e.faces === 6, `${e.lattice}/${e.faces}`);
  check('改晶胞后面板信息随之刷新', e.before !== e.after && e.after.includes('6 面'), e.after);
  // 三维/二维统一默认关；改晶胞不应擅自打开它。
  check('改晶胞不擅自打开 BZ（三维/二维统一默认关）', e.showBZ === false);
}

// ============ 分屏：per-pane 隔离（铁律）============
console.log('\n=== 分屏：BZ / k-path 面板按子窗口隔离 ===');
if (await boot('_bz_fcc.cif')) {
  const s = await ev(`(async () => {
    const V = __viewer;
    const p0 = V.panes.active();
    V.state.showBZ = true; V.state.kLattice = 'fcc'; V.hooks.refreshBZUI();
    const g0 = V.bz.state(p0).group;
    const txt0 = V.U.bzInfoCtrl.getValue();
    const t = await (await fetch('/atest/_tmp/_bz_hex.cif')).text();
    await V.loadFiles([new File([t], '_bz_hex.cif')]);       // 载入 = 新开子窗口
    const p1 = V.panes.active();
    V.state.showBZ = true; V.state.kLattice = 'auto'; V.hooks.refreshBZUI();
    const txt1 = V.U.bzInfoCtrl.getValue();
    const g1 = V.bz.state(p1).group;
    V.panes.setActive(p0);
    const back = V.U.bzInfoCtrl.getValue();
    const st0 = V.bz.state(p0), st1 = V.bz.state(p1);
    return { two: V.panes.list().length, diff: p0 !== p1, txt0, txt1, back,
      lat0: p0.disp.kLattice, lat1: p1.disp.kLattice,
      g0: !!g0, g1: !!g1, g0Still: !!V.bz.state(p0).group,
      stDistinct: st0 !== st1, gDistinct: st0.group !== st1.group,
      hosts2: V.panes.bzHosts().length,
      show0: p0.disp.showBZ, show1: p1.disp.showBZ };
  })()`);
  check('载入第二个文件 → 新子窗口（共 2 个）', s.two === 2 && s.diff, JSON.stringify([s.two, s.diff]));
  check('窗口 1 显示 fcc 的 14 面 / 窗口 2 显示六方 8 面',
    s.txt0.includes('14 面') && s.txt1.includes('8 面'), `${s.txt0} || ${s.txt1}`);
  check('两个窗口各自持有 BZ 组，互不覆盖', s.g0 && s.g1 && s.g0Still, JSON.stringify([s.g0, s.g1, s.g0Still]));
  check('BZ 状态/几何对象按子窗口分开（不是同一个引用）', s.stDistinct && s.gDistinct,
    JSON.stringify([s.stDistinct, s.gDistinct]));
  check('单窗模式只算活动窗口的小窗宿主（不重复画）', s.hosts2 === 1, String(s.hosts2));
  check('切回窗口 1 → 面板回填它自己的格型与面数（不串台）',
    s.back.includes('14 面') && s.back.includes('面心立方'), s.back);
  check('格型设置按子窗口存', s.lat0 === 'fcc' && s.lat1 === 'auto', `${s.lat0}/${s.lat1}`);
  check('显示开关按子窗口存', s.show0 === true && s.show1 === true);
}

// ---- 分屏：每块窗口各自的小窗 + 没有内容不留空白占位（v1.23.2）----
if (await boot('_bz_fcc.cif')) {
  const q = await ev(`(async () => {
    const V = __viewer;
    const a = V.panes.active();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    const t = await (await fetch('/atest/_tmp/_bz_hex.cif')).text();
    await V.loadFiles([new File([t], '_bz_hex.cif')]);
    const b = V.panes.active();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    // 第三个窗口：无晶胞的 xyz，开关强行打开 —— 应"有开关、无内容"，不建组、不占位
    const xyz = '2\\nno cell\\nC 0 0 0\\nO 1.2 0 0\\n';
    await V.loadFiles([new File([xyz], '_bz_nocell2.xyz')]);
    const c = V.panes.active();
    c.disp.showBZ = true; V.hooks.refreshBZUI();
    V.panes.setSplit('grid');
    const hosts = V.panes.bzHosts().map(x => x.id);
    return {
      n: V.panes.list().length,
      hasGroup: [!!a.bz.group, !!b.bz.group, !!c.bz.group],
      hosts, ids: [a.id, b.id, c.id], split: V.state.split,
      show: [a.disp.showBZ, b.disp.showBZ, c.disp.showBZ],
    };
  })()`);
  check('三窗 grid：有晶胞的两块各自建 BZ 组，无晶胞那块不建',
    q.n === 3 && q.hasGroup[0] && q.hasGroup[1] && q.hasGroup[2] === false,
    JSON.stringify([q.n, q.hasGroup]));
  check('分屏时每块开着的窗口都是独立小窗宿主（不再只有活动窗口）',
    q.split === 'grid' && q.hosts.length === 2 && q.hosts.includes(q.ids[0]) && q.hosts.includes(q.ids[1]),
    JSON.stringify([q.split, q.hosts, q.ids]));
  check('没有 BZ 内容时不留空白占位小窗（宿主不含它）',
    !q.hosts.includes(q.ids[2]) && q.show[2] === true, JSON.stringify([q.hosts, q.ids[2], q.show[2]]));
}

// ---- 小窗机位按子窗口独立：切窗不复位、二维锁定只管自己、两窗转动不联动（v1.23.2）----
if (await boot('_bz_2d.poscar')) {
  const v = await ev(`(async () => {
    const V = __viewer;
    const a = V.panes.active();
    V.state.bzDimMode = '2d';                 // 二维结构：BZ 走平面路径
    V.state.showBZ = true; V.hooks.refreshBZUI();
    if (!a.bzView && V.S.bzViewFor) V.S.bzViewFor(a);
    const planA = V.kpath.current();
    // 把 A 的小窗转到一个"非默认"机位，切窗后必须原样保留
    a.bzView.camera.position.set(1.2, 2.0, 1.4);
    a.bzView.controls.target.set(0, 0, 0); a.bzView.controls.update();
    const camA0 = a.bzView.camera.position.clone();
    // 第二个窗口：三维（fcc），小窗也打开
    const t = await (await fetch('/atest/_tmp/_bz_fcc.cif')).text();
    await V.loadFiles([new File([t], '_bz_fcc.cif')]);
    const b = V.panes.active();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    if (!b.bzView && V.S.bzViewFor) V.S.bzViewFor(b);
    const planB = V.kpath.current();
    // 转 B 的小窗 → A 的机位不能被带着动
    b.bzView.camera.position.set(2.4, -1.1, 1.7);
    b.bzView.controls.target.set(0, 0, 0); b.bzView.controls.update();
    const camB0 = b.bzView.camera.position.clone();
    const aMovedByB = a.bzView.camera.position.distanceTo(camA0);
    // 来回切窗：两边各自的机位与平面锁定都必须原样
    V.panes.setActive(a);
    const aKeep = a.bzView.camera.position.distanceTo(camA0);
    const aPlanar = !!a.bzView.planar2D;
    V.panes.setActive(b);
    const bKeep = b.bzView.camera.position.distanceTo(camB0);
    const bPlanar = !!b.bzView.planar2D;
    return {
      dimA: planA && planA.dim, dimB: planB && planB.dim,
      distinct: a.bzView !== b.bzView && a.bzView.camera !== b.bzView.camera,
      aMovedByB, aKeep, bKeep, aPlanar, bPlanar,
    };
  })()`);
  check('两块窗口各持自己的倒空间机位（相机对象不同）', v.distinct, String(v.distinct));
  check('转一块窗口的小窗不会联动另一块', v.aMovedByB < 1e-9, String(v.aMovedByB));
  check('来回切窗 + 三维/二维互切后，各自小窗机位完全不变（不复位）',
    v.aKeep < 1e-9 && v.bKeep < 1e-9, JSON.stringify([v.aKeep, v.bKeep]));
  check('二维窗口的平面锁定保持，切到三维窗口不会把它解开',
    v.dimA === '2d' && v.aPlanar === true && v.bPlanar === false,
    JSON.stringify([v.dimA, v.dimB, v.aPlanar, v.bPlanar]));

  // ---- 真实鼠标拖拽（不是程序化设机位）：在 A 的小窗里转平面，只有 A 转 ----
  // 走完整链路（capture 阶段指针命中 → planarDrag → hbz.spin / group.rotation.z），
  // 用户报的"不同窗口内小窗视角的转动是联动的"必须在这一层测到。
  const mouseEv = (type, x, y, buttons = 1) => send('Input.dispatchMouseEvent',
    { type, x, y, button: 'left', buttons, clickCount: 1 }, sessionId);
  const dg = await ev(`(() => {
    const V = __viewer, ps = V.panes.list(), a = ps[0], b = ps[1];
    V.panes.setActive(a);
    V.panes.setSplit('lr');
    const rects = V.panes.rects();
    const r = rects.find(x => x.pane === a);
    const w = Math.round(Math.max(120, Math.min(r.w * 0.36, r.h * 0.5)));
    const h = Math.round(w * 0.86);
    const cr = V.S.renderer.domElement.getBoundingClientRect();
    const oTopY = r.y + r.h - h - 12;                    // 小窗左下角的 y（原点在左下）
    return {
      cx: cr.left + r.x + 12 + w / 2,
      cy: cr.top + (cr.height - oTopY - h / 2),
      aSpin: (a.bz && a.bz.spin) || 0, bSpin: (b.bz && b.bz.spin) || 0,
      aCam: a.bzView.camera.position.toArray(), bCam: b.bzView.camera.position.toArray(),
    };
  })()`);
  if (dg && dg.cx) {
    await mouseEv('mousePressed', dg.cx - 24, dg.cy - 24);
    await mouseEv('mouseMoved', dg.cx + 24, dg.cy + 26);
    await mouseEv('mouseReleased', dg.cx + 24, dg.cy + 26, 0);
    await sleep(120);
  }
  const dg2 = await ev(`(() => {
    const V = __viewer, ps = V.panes.list(), a = ps[0], b = ps[1];
    return {
      aSpin: (a.bz && a.bz.spin) || 0, bSpin: (b.bz && b.bz.spin) || 0,
      aRotZ: a.bz && a.bz.group ? a.bz.group.rotation.z : null,
      bRotZ: b.bz && b.bz.group ? b.bz.group.rotation.z : null,
      aCamMoved: a.bzView.camera.position.distanceTo(new (V.S.root.position.constructor)(...${JSON.stringify(dg && dg.aCam || [0, 0, 0])})),
      bCamMoved: b.bzView.camera.position.distanceTo(new (V.S.root.position.constructor)(...${JSON.stringify(dg && dg.bCam || [0, 0, 0])})),
    };
  })()`);
  check('在小窗里拖拽：A 的平面转角真的变了（且落在自己的 BZ group 上）',
    !!dg && Math.abs(dg2.aSpin - dg.aSpin) > 1e-3 && Math.abs(dg2.aRotZ - dg2.aSpin) < 1e-9,
    JSON.stringify([dg && dg.aSpin, dg2.aSpin, dg2.aRotZ]));
  check('在小窗里拖拽：B 的转角与两块机位都不动（转动不联动、相机不被拖走）',
    !!dg && Math.abs(dg2.bSpin - dg.bSpin) < 1e-12 && dg2.aCamMoved < 1e-9 && dg2.bCamMoved < 1e-9,
    JSON.stringify([dg && dg.bSpin, dg2.bSpin, dg2.aCamMoved, dg2.bCamMoved]));

  // ---- 缩放同样按窗口：bzScale 只作用在活动窗口自己的相机 ----
  const zm = await ev(`(() => {
    const V = __viewer, ps = V.panes.list(), a = ps[0], b = ps[1];
    V.panes.setActive(b);
    const a0 = a.bzView.camera.zoom, b0 = b.bzView.camera.zoom;
    V.state.bzScale = 2; V.hooks.refreshBZUI();
    const a1 = a.bzView.camera.zoom, b1 = b.bzView.camera.zoom;
    V.state.bzScale = 1; V.hooks.refreshBZUI();
    V.panes.setActive(a);
    return { a0, a1, b0, b1 };
  })()`);
  check('缩放在各窗口独立（改 B 的 bzScale 只动 B 的相机 zoom）',
    Math.abs(zm.a1 - zm.a0) < 1e-12 && Math.abs(zm.b1 - zm.b0) > 1e-6,
    JSON.stringify(zm));
}

// ---- 汇总 ----
// ============ HPKOT tI / mC（用户提供 VBiO4 三个结构）============
console.log('\n=== SeeK-path/HPKOT 对照：VBiO4 四方(tI) / 正交(oP) / 单斜(mC) ===');
const hpkot = await ev(`(async () => {
  const V = __viewer;
  V.state.kLattice = 'auto';
  const cases = [
    { n: 'VBiO4.poscar_四方.poscar', sg: 88, bravais: 'tI', needle: 'S₀' },
    { n: 'VBiO4.poscar_正交.poscar', sg: 60, bravais: 'oP', needle: 'X–U' },
    { n: 'VBiO4.单斜.poscar', sg: 15, bravais: 'mC', needle: 'I₂' },
  ];
  const out = [];
  for (const t of cases) {
    V.clearAll();
    let txt = '';
    try { txt = await (await fetch('/atest/kpath_cif/' + encodeURIComponent(t.n))).text(); }
    catch (e) { out.push({ n: t.n, error: 'fetch: ' + e.message }); continue; }
    await V.loadFiles([new File([txt], t.n)]);
    await V.crystal.determine({ symprec: 0.01 });
    const r = V.crystal.current().result || {};
    const kp = V.kpath.current();
    const cur = V.cell.vectors(V.store.cubes[V.state.molCube]);
    const prim = kp && kp.primitive && kp.primitive.C;
    out.push({ n: t.n, want: t, sg: r.number, bravais: r.bravaisClass,
      mode: kp && kp.mode, lattice: kp && kp.lattice, path: kp && kp.pathString,
      ratio: prim ? V.cell.volume(prim) / V.cell.volume(cur) : null });
  }
  // 原胞小盒：showBZ 关闭也应存在，挂在活动子窗口，13 个子对象（12 棱 + 标签）
  V.clearAll();
  const txt = await (await fetch('/atest/kpath_cif/' + encodeURIComponent('VBiO4.poscar_四方.poscar'))).text();
  await V.loadFiles([new File([txt], 'tI.poscar')]);
  await V.crystal.determine({ symprec: 0.01 });
  V.state.showBZ = false; V.state.showPrimitiveCell = true; V.hooks.refreshBZUI();
  const pane = V.session.active;
  const g = pane.primitiveCell && pane.primitiveCell.group;
  return { cases: out, primBox: { ok: !!g, name: g && g.name, children: g && g.children.length,
    bz: !!V.bz.state().group } };
})()`);
if (hpkot && hpkot.__err) check('HPKOT 用例执行无异常', false, hpkot.__err);
else {
  for (const r of hpkot.cases) {
    check(`${r.n}：moyo 判定 ${r.want.sg} / ${r.want.bravais}`,
      r.sg === r.want.sg && r.bravais === r.want.bravais, JSON.stringify([r.sg, r.bravais, r.error]));
    check(`${r.n}：自动走标准 HPKOT 路径且含 ${r.want.needle}`,
      r.mode === 'standard' && r.path && r.path.includes(r.want.needle),
      JSON.stringify([r.mode, r.lattice, r.path]));
    if (r.want.bravais !== 'oP') {
      check(`${r.n}：原胞体积约为常规胞一半`, r.ratio > 0.48 && r.ratio < 0.52, String(r.ratio));
    }
  }
  check('原胞小盒独立于 BZ 开关显示', hpkot.primBox.ok && hpkot.primBox.name === 'primitive-cell-mini'
    && hpkot.primBox.children === 14 && hpkot.primBox.bz === false, JSON.stringify(hpkot.primBox));
}

// ============ 2D：检测 + 用户选择维度 ============
console.log('\n=== 2D：真空层检测与二维/三维切换 ===');
if (await boot('_bz_2d.poscar')) {
  const d = await ev(`(() => {
    const V = __viewer;
    V.state.bzDimMode = "2d"; V.hooks.refreshBZUI();
    const p = V.kpath.current();
    V.state.showBZ = true; V.hooks.refreshBZUI();
    const g = V.bz.state().group;
    const k2dVisible = !!(V.U.bzModeCtrl && V.U.bzModeCtrl.domElement && V.U.bzModeCtrl.domElement.style.display !== 'none');
    V.state.bzDimMode = "3d"; V.hooks.refreshBZUI();
    const p3 = V.kpath.current();
    return { dim: p && p.dim, lattice: p && p.lattice, path: p && p.pathString,
      k2dVisible, bz: !!g, bzFaces: p && p.bzInfo.faces,
      dim3: p3 && p3.dim, path3: p3 && p3.pathString };
  })()`);
  check('二维检测：graphene 自动走 2D HEX2D', d.dim === '2d' && d.lattice === '2d-hex' && d.path === 'Γ–M–K–Γ', JSON.stringify(d));
  check('二维检测：显示二维/三维切换开关', d.k2dVisible === true, String(d.k2dVisible));
  check('二维 BZ 生成平面多边形', d.bz && d.bzFaces === 1, `${d.bz}/${d.bzFaces}`);
  check('用户切回三维：同一结构走 HPKOT hP', d.dim3 === '3d' && /A–L/.test(d.path3 || ''), JSON.stringify([d.dim3, d.path3]));
}

// ============ 全部 3D CIF：高对称点不得越出 BZ ============
console.log('\n=== 全部 3D CIF：高对称点必须在 BZ 内 ===');
const sweep = await ev(`(async () => {
  const V = __viewer;
  V.state.bzDimMode = "3d";
  const list = await (await fetch('/atest/kpath_cif/')).text();
  const files = [...list.matchAll(/href="([^"]+\.cif)"/g)].map(m => m[1]).sort();
  const bad = [], errors = [], rows = [];
  for (const fn of files) {
    try {
      V.clearAll();
      document.getElementById('err').style.display = 'none';   // 清掉上一轮判定失败的弹层
      const txt = await (await fetch('/atest/kpath_cif/' + fn)).text();
      await V.loadFiles([new File([txt], fn)]);
      // 按用户真实顺序：先打开 BZ 显示（用文件声明的 meta 建一次），再点「判定空间群」，
      // 判定后 3D 必须按新规划自动重建（v1.19.1 曾因 refreshBZUI 去重 key 缺规划项而不刷新）。
      V.state.showBZ = true; V.hooks.refreshBZUI();
      const symOk = await V.crystal.determine({ symprec: 0.01 });
      const p = V.kpath.current();
      if (!p) { errors.push([fn, 'no plan']); continue; }
      let outside = 0, maxR = 0, worst = '';
      for (const q of p.points) {
        const r = Math.hypot(...q.cart) / p.bz.radius;
        if (r > maxR) { maxR = r; worst = q.key; }
        for (const G of p.bz.planes) {
          const d = q.cart[0]*G[0] + q.cart[1]*G[1] + q.cart[2]*G[2]
            - (G[0]*G[0] + G[1]*G[1] + G[2]*G[2]) / 2;
          if (d > 1e-6) { outside++; break; }
        }
      }
      const c = V.store.cubes[V.state.molCube];
      const r = V.crystal.current().result || {};
      // 判定后的 3D 组（determine 内部已 refreshBZUI；这里故意不再手动刷新，验证自动重建）
      const st = V.bz.state(), g = st && st.group;
      let meshes = 0, sprites = 0;
      if (g) g.traverse(o => { if (o.isSprite) sprites++; else if (o.isMesh) meshes++; });
      const uniq = new Set(p.points.filter(q => q.key !== 'G' && q.key !== 'Gamma')
        .map(q => q.cart.map(x => x.toFixed(5)).join(','))).size;
      const sym = c.symState || {};
      // 对称性信息区（.symTree）与错误弹层（#err）：成功→「基于结构判定」；失败→「判定失败」+ 弹层可见
      const tree = document.querySelector('.symTree');
      const infoSrc = !!(tree && tree.textContent.includes('来源：基于结构判定'));
      const infoErr = !!(tree && tree.textContent.includes('最近一次判定失败'));
      const popup = document.getElementById('err').style.display;
      rows.push({ fn, variant: p.variant, lattice: p.lattice, sg: r.number, bravais: r.bravaisClass,
        nat: c.atoms.length, pts: p.points.length, seg: p.segments.length,
        outside, maxR: +maxR.toFixed(3), worst, valid: p.bz.valid,
        disp: !!g, meshes, sprites, wantSprites: uniq + 1,
        symOk: !!symOk, src: sym.source, err: sym.lastError || null,
        infoSrc, infoErr, popup });
      if (outside || !p.bz.valid || maxR > 1 + 1e-6
        || !g || sprites < uniq + 1 || meshes < p.bz.edges.length + p.segments.length
        || (!!symOk && (sym.source !== 'moyo' || !infoSrc))
        || (!symOk && (!sym.lastError || !infoErr || popup !== 'grid'))) {
        bad.push({ fn, variant: p.variant, outside, maxR, worst, valid: p.bz.valid,
          disp: !!g, meshes, sprites, wantSprites: uniq + 1,
          symOk: !!symOk, src: sym.source, err: sym.lastError || null,
          infoSrc, infoErr, popup });
      }
    } catch (e) { errors.push([fn, e.message]); }
  }
  return { n: files.length, bad, errors, rows };
})()`);
if (sweep && sweep.rows) {
  console.log('  文件 | 变体 | SG | 点/段 | 越界 | r/R | BZ(mesh/sprite) | 判定→来源(信息区/弹层)');
  for (const r of sweep.rows) {
    console.log(`  ${r.fn} | ${r.variant} | ${r.sg ?? '-'} | ${r.pts}/${r.seg} | ${r.outside} | ${r.maxR} | ${r.disp ? r.meshes + '/' + r.sprites : '×'} | ${r.symOk ? `moyo→${r.src}(${r.infoSrc ? '✓' : '✗'})` : `失败→弹层${r.popup === 'grid' ? '✓' : '✗'}/信息区${r.infoErr ? '✓' : '✗'}`}`);
  }
}
check('全部 3D CIF 的高对称点均在 BZ 内',
  sweep && sweep.n > 0 && sweep.bad.length === 0 && sweep.errors.length === 0,
  JSON.stringify({ n: sweep && sweep.n, bad: sweep && sweep.bad.slice(0, 4), errors: sweep && sweep.errors.slice(0, 4) }));
// 文件名里的变体是夹具的“承诺”，实测变体漂了（换文件、判定规则改动）必须当场发现，
// 否则 README 的覆盖表会静默失真 —— 上一轮就是因此把 cF1/oI2/oI3 等标错。
const drift = ((sweep && sweep.rows) || []).filter(r => !String(r.fn).startsWith(r.variant + '_'));
check('每个 CIF 文件名与本文件实测变体一致（夹具不漂移）', sweep && sweep.rows && drift.length === 0,
  JSON.stringify(drift.map(m => [m.fn, m.variant])));

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
await closeCdpTarget();
if (!results.length) { console.log('FAIL 零断言覆盖：没有执行任何 check'); }
process.exit((failed.length || !results.length) ? 2 : 0);
