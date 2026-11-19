// regress_bz_kpath.mjs -- v1.13.0 C/D 的端到端验证（无头 Edge + CDP）
//
//   · C  第一布里渊区：纯几何、面板只读信息、3D 对象、per-pane 隔离、取景
//   · D  k-path：Setyawan 标准路径 / 格型自动判定 / 几何推荐回落 / VASP 导出文本
//
// 用法（与 tools/regress_ms_crystal.mjs 相同的前置条件）：
//   1) 起服务器：serve.bat（http://127.0.0.1:8000/，根目录必须是 web-render/）
//   2) 起无头浏览器：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_bz_kpath.mjs [--cdp 9282] [--base http://127.0.0.1:8000]
//
// 夹具（4 个 CIF）由本脚本现场合成到 atest/；退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const here = path.dirname(fileURLToPath(import.meta.url));
const atest = path.join(here, '..', 'atest');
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
const { result: { sessionId } } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, sessionId);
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
  await send('Page.navigate', { url: `${BASE}/index.html?load=/atest/${file}` }, sessionId);
  for (let i = 0; i < 120; i++) { if (await ev('!!window.__viewer')) break; await sleep(250); }
  for (let i = 0; i < 120; i++) { if (await ev('__viewer.store.cubes.length') > 0) break; await sleep(200); }
  return (await ev('__viewer.store.cubes.length')) > 0;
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
  check('fcc 标准路径 10 条线段', a.seg === 10 && a.path.includes('U–X'), a.path);
  check('面板只读行显示 14 面 / fcc', a.info.includes('14 面') && a.info.includes('面心立方'), a.info);
  check('有晶胞时倒空间面板可见', a.panel === '', `display="${a.panel}"`);

  const b = await ev(`(() => {
    const V = __viewer;
    V.state.showBZ = true; V.hooks.refreshBZUI();
    const st = V.bz.state(), g = st && st.group;
    const kinds = { mesh: 0, sprite: 0 };
    if (g) g.traverse(o => { if (o.isSprite) kinds.sprite++; else if (o.isMesh) kinds.mesh++; });
    return { name: g && g.name, n: g ? g.children.length : 0, kinds,
      parent: g && g.parent && g.parent.name, mats: st.mats.length,
      geos: st.geos.length, tex: st.textures.length };
  })()`);
  check('打开开关 → 活动子窗口里生成 BZ 组', b.name === 'first-brillouin-zone' && b.n > 10, JSON.stringify([b.name, b.n]));
  check('BZ 组挂在活动子窗口的 group 下', /^pane#\d+$/.test(b.parent || ''), String(b.parent));
  check('BZ 含面/棱/线段/点的 Mesh 与文字 Sprite', b.kinds.mesh > 20 && b.kinds.sprite >= 5, JSON.stringify(b.kinds));
  check('自建几何/材质/纹理都登记待释放', b.geos >= 1 && b.mats >= 4 && b.tex >= 5, JSON.stringify([b.geos, b.mats, b.tex]));

  const c = await ev(`(() => {
    const V = __viewer;
    const g0 = V.bz.state().group;
    const R0 = V.S.R;
    V.frameCamera();
    const R1 = V.S.R;
    V.state.bzScale = 2; V.hooks.refreshBZUI();
    const g1 = V.bz.state().group;
    V.state.bzScale = 1; V.state.showBZ = false; V.hooks.refreshBZUI();
    const after = V.bz.state();
    return { changed: g0 !== g1, R0, R1, cleared: after.group === null,
      mats: after.mats.length, geos: after.geos.length, tex: after.textures.length };
  })()`);
  check('改示意缩放会重建 BZ 几何（带缓存去重，不同参数才重建）', c.changed === true);
  check('重新取景把并排的 BZ 一起纳入（取景半径变大）', c.R1 > c.R0 * 1.15, `${c.R0.toFixed(2)} → ${c.R1.toFixed(2)}`);
  check('关掉开关 → BZ 对象被清干净（无泄漏）',
    c.cleared && c.mats === 0 && c.geos === 0 && c.tex === 0, JSON.stringify(c));
}

if (await boot('_bz_hex.cif')) {
  const h = await ev(`(() => {
    const V = __viewer, p = V.kpath.current();
    return { lattice: p.lattice, faces: p.bzInfo.faces, vertices: p.bzInfo.vertices,
      seg: p.segments.length, path: p.pathString, warns: p.warnings };
  })()`);
  check('六方 hP 自动判定 → hex 标准路径', h.lattice === 'hex' && h.seg === 9, `${h.lattice}/${h.seg}`);
  check('六方 BZ 是六棱柱（12 顶点 / 8 面）', h.faces === 8 && h.vertices === 12, `${h.vertices}/${h.faces}`);
  check('六方路径含 Γ–M–K–Γ 与 K–H 断点', h.path.includes('Γ–M–K–Γ') && h.path.includes('K–H'), h.path);
}

if (await boot('_bz_tri.cif')) {
  const t = await ev(`(() => {
    const V = __viewer, p = V.kpath.current();
    return { mode: p.mode, lattice: p.lattice, seg: p.segments.length,
      warn: p.warnings.join(' | '), label: V.U.bzWarnCtrl.getValue(),
      title: V.U.bzWarnCtrl.domElement.title, path: V.U.bzPathCtrl.getValue() };
  })()`);
  check('三斜 → 回落几何推荐（非标准）', t.mode === 'geometric' && t.lattice === null, `${t.mode}/${t.lattice}`);
  check('几何推荐由 BZ 面心生成线段', t.seg >= 3 && t.seg <= 8, String(t.seg));
  check('面板明确提示「非 Setyawan 标准约定」', t.warn.includes('不是 Setyawan 标准约定') && t.label.includes('⚠'), t.label.slice(0, 60));
  check('提示给出 SeeK-path / AFLOW 可操作指引', t.title.includes('SeeK-path') || t.warn.includes('SeeK-path'));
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
  check('VASP KPOINTS 每行都带高对称点标签', (d.vasp.match(/ ! /g) || []).length === 20,
    String((d.vasp.match(/ ! /g) || []).length));
  check('k 点清单含两套分数坐标与完整路径', d.txt.includes('frac_prim') && d.txt.includes('frac_cell') && d.txt.includes('Γ–X'));
  check('JSON 含 BZ 网格 / 6 个点 / 10 条线段',
    d.jsBZ === 24 && d.jsPoints === 6 && d.jsSeg === 10, `${d.jsBZ}/${d.jsPoints}/${d.jsSeg}`);
  check('GUI 下拉 = auto + 6 标准格 + geometric', d.opts === 8 && d.lattices === 6, `${d.opts}/${d.lattices}`);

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
  check('手动切「简单立方」→ 6 条线段 + 冲突提示', m.cLattice === 'cub' && m.cSeg === 6 && m.cWarn, JSON.stringify([m.cLattice, m.cSeg, m.cWarn]));
  check('切回「自动」→ 面板重新显示 fcc 的 14 面', m.auto === 'fcc' && m.panel.includes('14 面'), m.panel);

  const e = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const before = V.U.bzInfoCtrl.getValue();
    // 把立方胞拉成四方：文件仍声明 F 心 → 不硬套 fcc，应明确回落几何推荐
    V.cell.set([[4,0,0],[0,4,0],[0,0,6]], c);
    const conflict = V.kpath.current();
    // 去掉过时的空间群声明（用户手动改了晶胞，原声明已不再适用）→ 自动判为 tP
    c.spaceGroup = null; V.hooks.refreshBZUI();
    const p = V.kpath.current();
    return { before, after: V.U.bzInfoCtrl.getValue(), lattice: p.lattice, faces: p.bzInfo.faces,
      conflictMode: conflict.mode, conflictWarn: conflict.warnings.join(' '),
      group: !!V.bz.state().group, showBZ: V.state.showBZ };
  })()`);
  check('改晶胞但保留 F 声明 → 不硬套 fcc，明确回落几何推荐',
    e.conflictMode === 'geometric' && e.conflictWarn.includes('体心四方'), e.conflictMode);
  check('更新元数据后 → BZ 与路径自动重算（cP → tP，14 面 → 6 面）',
    e.lattice === 'tet' && e.faces === 6, `${e.lattice}/${e.faces}`);
  check('改晶胞后面板信息随之刷新', e.before !== e.after && e.after.includes('6 面'), e.after);
  check('改晶胞不擅自打开 BZ 显示（保持用户开关）', e.showBZ === false && e.group === false);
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
    const t = await (await fetch('/atest/_bz_hex.cif')).text();
    await V.loadFiles([new File([t], '_bz_hex.cif')]);       // 载入 = 新开子窗口
    const p1 = V.panes.active();
    V.state.showBZ = true; V.state.kLattice = 'auto'; V.hooks.refreshBZUI();
    const txt1 = V.U.bzInfoCtrl.getValue();
    const g1 = V.bz.state(p1).group;
    V.panes.setActive(p0);
    const back = V.U.bzInfoCtrl.getValue();
    return { two: V.panes.list().length, diff: p0 !== p1, txt0, txt1, back,
      lat0: p0.disp.kLattice, lat1: p1.disp.kLattice,
      g0: !!g0, g1: !!g1, g0Still: !!V.bz.state(p0).group,
      show0: p0.disp.showBZ, show1: p1.disp.showBZ };
  })()`);
  check('载入第二个文件 → 新子窗口（共 2 个）', s.two === 2 && s.diff, JSON.stringify([s.two, s.diff]));
  check('窗口 1 显示 fcc 的 14 面 / 窗口 2 显示六方 8 面',
    s.txt0.includes('14 面') && s.txt1.includes('8 面'), `${s.txt0} || ${s.txt1}`);
  check('两个窗口各自持有 BZ 组，互不覆盖', s.g0 && s.g1 && s.g0Still, JSON.stringify([s.g0, s.g1, s.g0Still]));
  check('切回窗口 1 → 面板回填它自己的格型与面数（不串台）',
    s.back.includes('14 面') && s.back.includes('面心立方'), s.back);
  check('格型设置按子窗口存', s.lat0 === 'fcc' && s.lat1 === 'auto', `${s.lat0}/${s.lat1}`);
  check('显示开关按子窗口存', s.show0 === true && s.show1 === true);
}

// ---- 汇总 ----
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
ws.close();
process.exit(failed.length ? 2 : 0);
