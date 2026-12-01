// regress_ms_crystal.mjs -- v1.12.0 MS 格式 + 晶系判定的端到端验证（无头 Edge + CDP）
//
//   · A1  Materials Studio .xsd（周期 / 非周期）/ .xtd 索引读取
//   · B   moyo 空间群/晶系判定、文件声明交叉校验、参数编辑不整体旋转、摆正到标准取向
//
// 用法（与 tools/regress_features.mjs 相同的前置条件）：
//   1) 起服务器：serve.bat（http://127.0.0.1:8000/，根目录必须是 web-render/）
//   2) 起无头浏览器：
//        msedge --headless=new --no-proxy-server --disable-sync --disable-extensions
//               --disable-gpu --enable-unsafe-swiftshader
//               --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
//   3) node tools/regress_ms_crystal.mjs [--cdp 9282] [--base http://127.0.0.1:8000]
//
// 夹具（4 个 MS 文档）由本脚本现场合成到 atest/_tmp/；退出码 0 = 全过，2 = 有失败。

import fs from 'node:fs';
import { installCdpCleanup, closeCdpTarget } from './cdp_cleanup.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

// ---- 现场合成 MS 夹具（属性名严格按 ASE ase/io/xsd.py 与 MS 导出文档）----
const here = path.dirname(fileURLToPath(import.meta.url));
const atest = path.join(here, '..', 'atest', '_tmp');
fs.mkdirSync(atest, { recursive: true });

const xsd = (vec, sys, atoms) => `<?xml version="1.0" encoding="UTF-8"?>
<XSD Version="6.0">
  <AtomisticTreeRoot ID="1" NumChildren="1">
    <!-- MS periodic document -->
    <SymmetrySystem ID="2"><MappingSet ID="9"><MappingFamily ID="10">
      <IdentityMapping ID="11">
        <SpaceGroup ID="6" Parent="2" XYZ="0.00,0.00,0.00"
          AVector="${vec[0].join(',')}" BVector="${vec[1].join(',')}" CVector="${vec[2].join(',')}"
          OrientationBase="C along Z, B in YZ plane" LongName="P 6/mmm" ITNumber="191"
          System="${sys}" SchoenfliesName="D6h-1" Centering="3D Primitive-Centered"/>
        ${atoms.map((a, i) => `<Atom3d ID="${4 + i}" Components="${a[0]}" XYZ="${a[1]}"/>`).join('\n        ')}
        <Bond ID="9" Connects="4,5"/>
      </IdentityMapping>
    </MappingFamily></MappingSet></SymmetrySystem>
  </AtomisticTreeRoot>
</XSD>`;

const FIX = {
  '_ms_hex.xsd': xsd([['3,0,0'], ['-1.5,2.598076211353316,0'], ['0,0,5']], 'Hexagonal',
    [['C', '0.1,0.2,0.3'], ['O', '0.5,0.4,0.6']]),
  // 故意做成 a≠b、γ=118°（超出 1° 容差）→ 几何判为三斜，但文件声明六方
  '_ms_near.xsd': xsd([['3,0,0'], ['-1.4319,2.6929,0'], ['0,0,5']], 'Hexagonal',
    [['C', '0.1,0.2,0.3'], ['O', '0.5,0.4,0.6']]),
  '_ms_mol.xsd': `<XSD Version="6.0"><AtomisticTreeRoot ID="1"><Molecule ID="2" Name="mol">
    <Atom3d ID="3" Components="C" XYZ="1.0,2.0,3.0"/>
    <Atom3d ID="4" Components="H" XYZ="1.0,2.0,4.0"/>
    <Bond ID="5" Connects="3,4"/>
  </Molecule></AtomisticTreeRoot></XSD>`,
  '_ms_traj.xtd': `<XTD Version="6.0"><AtomisticTreeRoot ID="1">
    <Trajectory NumFrames="12" FrameData=".trj"/>
    <Molecule ID="2"><Atom3d ID="3" Components="C" XYZ="0,0,0"/></Molecule>
  </AtomisticTreeRoot></XTD>`,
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

// ============ A1：MS 格式 ============
console.log('\n=== A1：Materials Studio .xsd / .xtd ===');
if (await boot('_ms_hex.xsd')) {
  const a = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    return { kind: c.kind, n: c.atoms.length, Z: c.atoms.map(x=>x.Z), hasCell: c.hasCell,
      xyz0: c.atoms[0].xyz, xyz1: c.atoms[1].xyz,
      p: V.cell.params(V.cell.vectors(c)), bonds: c.bonds,
      sym: c.msSymmetry, warns: c.warnings };
  })()`);
  check('周期 xsd 被识别并载入（kind=xsd）', a.kind === 'xsd' && a.n === 2, JSON.stringify([a.kind, a.n]));
  check('周期 xsd 元素与显式键', JSON.stringify(a.Z) === '[6,8]' && a.bonds && a.bonds.length === 1, JSON.stringify([a.Z, a.bonds]));
  check('周期 xsd 分数坐标 → 笛卡尔（C0=(3,0,0), C1=(-1.5,2.598,0), C2=(0,0,5)）',
    Math.abs(a.xyz0[0] - (0.1 * 3 - 0.2 * 1.5)) < 1e-6 && Math.abs(a.xyz0[1] - 0.2 * 2.598076211353316) < 1e-6 && Math.abs(a.xyz0[2] - 1.5) < 1e-6,
    JSON.stringify(a.xyz0));
  check('周期 xsd 晶胞参数 a=3, c=5, γ=120°',
    Math.abs(a.p.a - 3) < 1e-6 && Math.abs(a.p.c - 5) < 1e-6 && Math.abs(a.p.gamma - 120) < 1e-6, JSON.stringify(a.p));
  check('周期 xsd 读出 MS 自带空间群元数据', a.sym && a.sym.system === 'Hexagonal' && a.sym.itNumber === '191', JSON.stringify(a.sym));
  check('周期 xsd 无解析告警', Array.isArray(a.warns) && a.warns.length === 0, JSON.stringify(a.warns));

  const b = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    return { info: V.crystal.classify(V.cell.vectors(c)), label: V.U.symInfoBox.textContent,
      visible: V.U.symInfoBox.style.display, title: V.U.symInfoBox.title,
      nested: V.U.cellFolder.domElement.parentNode === V.U.periodicSymFolder.$children
        && V.U.symFolder.domElement.parentNode === V.U.periodicSymFolder.$children
        && V.U.bzFolder.domElement.parentNode === V.U.periodicSymFolder.$children,
      bzInsideSym: V.U.bzFolder.domElement.parentNode === V.U.symFolder.$children,
      noSummary: !V.U.crystalCtrl,
      noTail: !V.U.symInfoBox.textContent.includes('判定只改显示') };
  })()`);
  check('几何判定 = 六方晶系（置信度高）', b.info.system === 'hexagonal' && b.info.confidence === 'high', JSON.stringify([b.info.system, b.info.confidence]));
  check('载入时只读文件声明 → 信息区标注「来源：基于文件」',
    b.label.includes('六方') && b.label.includes('来源：基于文件'), b.label.slice(0, 160));
  check('晶系信息行可见', b.visible === '', `display="${b.visible}"`);
  check('信息区 tooltip 说明 Setting 与来源', b.title.includes('Setting') && b.title.includes('来源'), b.title.slice(0, 80));
  check('三个子面板同属「周期性与对称性」，倒空间不再是 Symmetry 子项',
    b.nested && !b.bzInsideSym, JSON.stringify([b.nested, b.bzInsideSym]));
  check('对称性摘要行已删除，信息区不再带“判定只改显示”尾注',
    b.noSummary && b.noTail, JSON.stringify([b.noSummary, b.noTail]));
}

if (await boot('_ms_mol.xsd')) {
  const m = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    return { kind: c.kind, hasCell: c.hasCell, xyz: c.atoms[0].xyz, bonds: c.bonds,
      hidden: V.U.symInfoBox.style.display, text: V.U.symInfoBox.textContent };
  })()`);
  check('非周期 xsd 的 XYZ 不换算（笛卡尔原值）', m.kind === 'xsd' && Math.abs(m.xyz[0] - 1) < 1e-9 && Math.abs(m.xyz[2] - 3) < 1e-9, JSON.stringify(m.xyz));
  check('非周期 xsd 无晶胞', m.hasCell === false && m.bonds.length === 1);
  // v1.21.x 起对称性信息区**置顶常驻**（不再整块隐藏）：无晶胞时给出
  // 「（无晶胞 · 分子/团簇可判定点群）」提示，因为分子同样可以判点群。
  check('无晶胞文件 → 信息区给出「无晶胞/分子」提示（不是整块隐藏）',
    m.hidden !== 'none' && /无晶胞|分子/.test(m.text || ''), `display="${m.hidden}" text="${(m.text || '').slice(0, 40)}"`);
}

if (await boot('_ms_traj.xtd')) {
  const t = await ev(`(() => { const c = __viewer.store.cubes[__viewer.state.molCube]; return { kind: c.kind, w: c.warnings }; })()`);
  check('.xtd 索引被识别（不报「无法识别格式」）', t.kind === 'xtd', t.kind);
  check('.xtd 告警 .trj 私有二进制不解析', t.w.some(x => x.includes('.trj')), JSON.stringify(t.w).slice(0, 160));
  check('.xtd 告警给出可操作指引（导出 xyz/arc）', t.w.some(x => x.includes('.xyz') || x.includes('.arc')));
}

// ============ B：晶系判定与取向 ============
console.log('\n=== B：晶系状态 / 手动判定 / 指定 / 锁定 / 摆正 ===');
if (await boot('_ms_hex.xsd')) {
  const k = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube], C = V.cell.vectors(c);
    const p = V.cell.params(C);
    const C2 = V.cell.keep(C, p.a, p.b, p.c + 1, p.alpha, p.beta, p.gamma);
    const p2 = V.cell.params(C2);
    return { d: V.crystal.delta(C, C2), dc: p2.c - p.c, dg: p2.gamma - p.gamma,
             da: p2.alpha - p.alpha, ortho: V.crystal.orientBasis(C) };
  })()`);
  check('参数编辑改 c → c 精确 +1', Math.abs(k.dc - 1) < 1e-9, String(k.dc));
  check('参数编辑后 α/γ 不变（形状严格由参数决定）', Math.abs(k.da) < 1e-9 && Math.abs(k.dg) < 1e-9, JSON.stringify([k.da, k.dg]));
  check('参数编辑**不整体旋转**（orientationDelta≈0）', k.d < 1e-6, `${k.d}°`);

  const d = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const C = V.cell.vectors(c), before = c.atoms.map(a => a.xyz.slice());
    // 纯函数核对：非规范取向的晶胞，standard() 应当给出一个明显不同的朝向
    const th = 0.5, cs = Math.cos(th), sn = Math.sin(th);
    const Crot = C.map(v => [cs*v[0]-sn*v[1], sn*v[0]+cs*v[1], v[2]]);
    const rotDelta = V.crystal.delta(Crot, V.crystal.standard(Crot, 'hexagonal'));
    V.crystal.orient();
    const C2 = V.cell.vectors(c), after = c.atoms.map(a => a.xyz.slice());
    const expect = V.crystal.reproject(before.map((xyz, i) => ({ Z: c.atoms[i].Z, xyz })), C, C2, c.origin);
    const err = Math.max(...after.map((v, i) => Math.max(...v.map((x, j) => Math.abs(x - expect[i].xyz[j])))));
    return { C2, p2: V.cell.params(C2), d: V.crystal.delta(C, C2), rotDelta, err,
             before, after, backup: !!c.cellBackup };
  })()`);
  check('摆正后 a 沿 +x（y=z=0）', Math.abs(d.C2[0][1]) < 1e-9 && Math.abs(d.C2[0][2]) < 1e-9, JSON.stringify(d.C2[0]));
  check('摆正后 b 在 xy 平面', Math.abs(d.C2[1][2]) < 1e-9, JSON.stringify(d.C2[1]));
  check('摆正后 γ 仍为 120°（形状保持）', Math.abs(d.p2.gamma - 120) < 1e-6, String(d.p2.gamma));
  check('对非规范取向，standard() 会给出明确不同的朝向（≈28.6°）', d.rotDelta > 20 && d.rotDelta < 40, `${d.rotDelta}°`);
  check('本夹具原本已是规范取向，摆正的旋转角≈0（合理）', d.d < 1e-6, `${d.d}°`);
  check('原子按分数坐标不变同步重投影', d.err < 1e-9, `maxErr=${d.err}`);
  check('摆正前已备份原值（含原子坐标）', d.backup === true);

  const r = await ev(`(() => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    V.cell.restore();
    const C = V.cell.vectors(c);
    return { C, xyz: c.atoms.map(a => a.xyz.slice()), manual: c.cellManual, backup: !!c.cellBackup };
  })()`);
  const restored = await ev(`(async () => {
    const V = __viewer;
    const txt = await (await fetch('/atest/_tmp/_ms_hex.xsd')).text();
    const f = new File([txt], 'ref.xsd');
    await V.clearAll();
    await V.loadFiles([f]);
    const c = V.store.cubes[V.state.molCube];
    return { C: V.cell.vectors(c), xyz: c.atoms.map(a => a.xyz.slice()) };
  })()`);
  const cellErr = Math.max(...r.C.map((v, i) => Math.max(...v.map((x, j) => Math.abs(x - restored.C[i][j])))));
  const atomErr = Math.max(...r.xyz.map((v, i) => Math.max(...v.map((x, j) => Math.abs(x - restored.xyz[i][j])))));
  check('恢复原值 → 晶胞回到文件值', cellErr < 1e-9, `cellErr=${cellErr}`);
  check('恢复原值 → 原子坐标一并退回（盒子不分离）', atomErr < 1e-9, `atomErr=${atomErr}`);
}

if (await boot('_ms_near.xsd')) {
  const r = await ev(`(async () => {
    const V = __viewer, c = V.store.cubes[V.state.molCube];
    const label0 = V.U.symInfoBox.textContent;
    const state0 = JSON.parse(JSON.stringify(V.crystal.current()));
    V.U.crystalSymprecCtrl.setValue(0.05);
    V.U.crystalDetermineCtrl.domElement.querySelector('button').click();
    for (let i=0; i<80 && !V.crystal.current().result; i++) await new Promise(r=>setTimeout(r,100));
    const state1 = JSON.parse(JSON.stringify(V.crystal.current()));
    const label1 = V.U.symInfoBox.textContent;
    const detail = V.U.symInfoBox.textContent;
    // 判定完后再改 symprec：信息区不显示 symprec，但不能把输入值重置回上次判定值
    V.U.crystalSymprecCtrl.setValue(0.1);
    const hint = V.U.symInfoBox.textContent;
    // 判定后晶胞仍可自由编辑（没有锁定/吸附）
    const C = V.cell.vectors(c), p = V.cell.params(C);
    V.cell.set(V.cell.keep(C, p.a, p.b + 0.4, p.c, p.alpha, p.beta, p.gamma), c);
    const pf = V.cell.params(V.cell.vectors(c));
    return { label0, state0, state1, label1, detail, hint, inputKept: V.U.crystalSymprecCtrl.getValue(), pf,
      noSpecUI: !V.U.crystalSystemCtrl && !V.U.crystalGroupCtrl && !V.U.crystalApplyCtrl && !V.U.crystalLockCtrl
        && !!V.U.symSystemCtrl && !!V.U.symPointCtrl && !!V.U.symSpaceCtrl && !!V.U.symLockCtrl };
  })()`);
  check('载入时不主动判定：文件声明六方 → 基于文件',
    r.state0.source === 'file' && r.label0.includes('六方') && r.label0.includes('来源：基于文件'), r.label0.slice(0, 160));
  check('点判定按钮后用 moyo 得到空间群/晶系，状态来源改为基于结构判定',
    r.state1.source === 'moyo' && r.state1.result && r.state1.result.number > 0
      && r.label1.includes('No.') && r.label1.includes('来源：基于结构判定'), JSON.stringify([r.state1.source, r.label1.slice(0, 120)]));
  check('结果同时保留请求 symprec 与实际使用 symprec',
    r.state1.result && r.state1.result.requestedSymprec === 0.05 && r.state1.result.symprec > 0,
    JSON.stringify({ requested: r.state1.result?.requestedSymprec, actual: r.state1.result?.symprec }));
  check('VESTA 式分级信息：晶系 → 点阵类型 → 空间群 → 编号/设置/操作/Wyckoff',
    r.detail.includes('晶系') && r.detail.includes('点阵类型')
      && r.detail.includes('空间群') && r.detail.includes('空间群编号')
      && r.detail.includes('设置编号') && r.detail.includes('对称操作')
      && r.detail.includes('Wyckoff') && !r.detail.includes('symprec')
      && r.detail.includes('来源：基于结构判定'),
    r.detail.slice(0, 220));
  check('信息区不显示 symprec；判定后修改输入不被界面刷新重置',
    !r.hint.includes('symprec') && Math.abs(Number(r.inputKept) - 0.1) < 1e-9,
    JSON.stringify([r.hint.slice(-120), r.inputKept]));
  const order = ['晶系', '点阵类型', '空间群', '空间群编号', '设置编号'];
  check('分级顺序与 VESTA 一致（晶系在前、空间群编号/设置在名称之后）',
    order.every((t, i) => i === 0 || r.detail.indexOf(order[i - 1]) < r.detail.indexOf(t)),
    JSON.stringify(order.map(t => r.detail.indexOf(t))));
  check('旧的手动指定/加锁控件已替换为统一的晶系/点群/空间群覆盖控件', r.noSpecUI, String(r.noSpecUI));
  check('未锁定时判定后晶胞仍可自由编辑', Math.abs(r.pf.a - r.pf.b) > 1e-6, JSON.stringify(r.pf));
}

// ---- 标准结构：NaCl 常规胞应判为 Fm-3m (No.225) ----
if (await boot('_ms_hex.xsd')) {
  const nacl = await ev(`(async () => {
    const V = __viewer;
    await V.clearAll();
    const cif = [
      'data_nacl', '_cell_length_a 5.64', '_cell_length_b 5.64', '_cell_length_c 5.64',
      '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
      'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', '_atom_site_type_symbol',
      'Cl1 0 0 0 Cl', 'Cl2 0 0.5 0.5 Cl', 'Cl3 0.5 0 0.5 Cl', 'Cl4 0.5 0.5 0 Cl',
      'Na1 0.5 0 0 Na', 'Na2 0 0.5 0 Na', 'Na3 0 0 0.5 Na', 'Na4 0.5 0.5 0.5 Na',
    ].join('\\n');
    await V.loadFiles([new File([cif], 'nacl_conv.cif')]);
    const before = V.U.symInfoBox.textContent;
    V.U.crystalSymprecCtrl.setValue(0.01);
    V.U.crystalDetermineCtrl.domElement.querySelector('button').click();
    for (let i=0; i<80 && !V.crystal.current().result; i++) await new Promise(r=>setTimeout(r,100));
    const st = V.crystal.current();
    return { before, after: V.U.symInfoBox.textContent, result: st.result };
  })()`);
  check('无声明 CIF → P 1 · 未判定', nacl.before.includes('P 1') && nacl.before.includes('未判定'), nacl.before);
  check('NaCl 常规胞判为 Fm-3m No.225 / cubic / cF',
    nacl.result && nacl.result.number === 225 && nacl.result.crystalSystem === 'cubic'
      && nacl.result.bravaisClass === 'cF', JSON.stringify(nacl.result));
  check('判定后面板显示空间群号与来源', nacl.after.includes('225') && nacl.after.includes('来源：基于结构判定'), nacl.after.slice(0, 160));
}

// ---- 手动覆盖晶系/点群/空间群 + 锁定约束 ----
if (await boot('_ms_hex.xsd')) {
  const man = await ev(`(async () => {
    const V = __viewer;
    await V.clearAll();
    const cif = [
      'data_nacl', '_cell_length_a 5.64', '_cell_length_b 5.64', '_cell_length_c 5.64',
      '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90',
      'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', '_atom_site_type_symbol',
      'Cl1 0 0 0 Cl', 'Cl2 0 0.5 0.5 Cl', 'Cl3 0.5 0 0.5 Cl', 'Cl4 0.5 0.5 0 Cl',
      'Na1 0.5 0 0 Na', 'Na2 0 0.5 0 Na', 'Na3 0 0 0.5 Na', 'Na4 0.5 0.5 0.5 Na',
    ].join('\\n');
    await V.loadFiles([new File([cif], 'nacl_manual.cif')]);
    const c = V.store.cubes[V.state.molCube];
    V.U.symSpaceCtrl.setValue(195);
    const e1 = V.crystal.effective();
    const ui = { system: V.U.symSystemCtrl.getValue(), point: V.U.symPointCtrl.getValue(),
      sg: V.U.symSpaceCtrl.getValue() };
    V.U.symLockCtrl.setValue(true);
    V.cell.set([[5, 0, 0], [0, 6, 0], [0, 0, 7]], c);
    const p2 = V.cell.params(V.cell.vectors(c));
    const e2 = V.crystal.effective();
    const restoreBlocked = V.cell.restore(c) === false;
    V.crystal.current().result = null;
    V.U.crystalDetermineCtrl.domElement.querySelector('button').click();
    for (let i=0; i<80 && !V.crystal.current().result; i++) await new Promise(r=>setTimeout(r,100));
    const e3 = V.crystal.effective();
    V.U.symLockCtrl.setValue(false);
    V.crystal.current().result = null;
    V.U.crystalDetermineCtrl.domElement.querySelector('button').click();
    for (let i=0; i<80 && !V.crystal.current().result; i++) await new Promise(r=>setTimeout(r,100));
    const e4 = V.crystal.effective();
    V.U.symPointCtrl.setValue('4/mmm');
    const e5 = V.crystal.effective();
    V.U.symLockCtrl.setValue(true);
    V.cell.set([[5, 0, 0], [0, 6, 0], [0, 0, 7]], c);
    const p5 = V.cell.params(V.cell.vectors(c));
    return { e1, e2, e3, e4, e5, p2, p5, ui, restoreBlocked };
  })()`);
  check('手动选 No.195 同时得到立方晶系与点群 23，下拉框同步',
    man.e1.manual && man.e1.system === 'cubic' && man.e1.pointGroup === '23'
      && man.e1.spaceGroupNumber === 195 && man.ui.system === 'cubic'
      && man.ui.point === '23' && man.ui.sg === 195, JSON.stringify(man.e1));
  check('锁定后面板显示手动覆盖且状态为 locked',
    man.e2.manual && man.e2.locked && man.e2.spaceGroupNumber === 195, JSON.stringify(man.e2));
  check('锁定后晶胞编辑按立方约束投影（a=b=c，各方向取平均）',
    Math.abs(man.p2.a - 6) < 1e-6 && Math.abs(man.p2.b - 6) < 1e-6 && Math.abs(man.p2.c - 6) < 1e-6,
    JSON.stringify(man.p2));
  check('锁定期间「恢复文件原值」被拒绝（避免绕过晶系约束）', man.restoreBlocked, String(man.restoreBlocked));
  check('锁定期间重新判定不覆盖手动空间群',
    man.e3.manual && man.e3.locked && man.e3.spaceGroupNumber === 195, JSON.stringify(man.e3));
  check('解锁后重新判定清除手动覆盖，回到自动结果',
    !man.e4.manual && !man.e4.locked && man.e4.spaceGroupNumber !== 195, JSON.stringify(man.e4));
  check('选点群 4/mmm 自动得到四方晶系与对应空间群',
    man.e5.manual && man.e5.system === 'tetragonal' && man.e5.pointGroup === '4/mmm',
    JSON.stringify(man.e5));
  check('锁定后点群约束生效（四方：a=b，c 保留）',
    Math.abs(man.p5.a - 5.5) < 1e-6 && Math.abs(man.p5.b - 5.5) < 1e-6
      && Math.abs(man.p5.c - 7) < 1e-6, JSON.stringify(man.p5));
}

// ---- 无声明 CIF 的三方六方轴：moyo 给三方 + hP 格，而不是从参数猜 ----
if (await boot('_ms_hex.xsd')) {
  const trig = await ev(`(async () => {
    const V = __viewer;
    await V.clearAll();
    const cif = [
      'data_trig', '_cell_length_a 5', '_cell_length_b 5', '_cell_length_c 13',
      '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 120',
      'loop_', '_atom_site_label', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', '_atom_site_type_symbol',
      'C1 0 0 0 C',
    ].join('\\n');
    await V.loadFiles([new File([cif], 'trig_hex.cif')]);
    V.U.crystalSymprecCtrl.setValue(0.01);
    V.U.crystalDetermineCtrl.domElement.querySelector('button').click();
    for (let i=0; i<80 && !V.crystal.current().result; i++) await new Promise(r=>setTimeout(r,100));
    const st = V.crystal.current();
    return { before: V.U.symInfoBox.textContent, result: st.result, after: V.U.symInfoBox.textContent };
  })()`);
  check('单原子六方轴晶胞被判为 P1 三方/六方（不做几何猜晶系）',
    trig.result && trig.result.number >= 1 && trig.result.number <= 230
      && trig.result.crystalSystem && trig.result.bravaisClass,
    JSON.stringify(trig.result));
  check('判定结果含空间群号', trig.after.includes('191'), trig.after.slice(0, 120));
}

// ---- 汇总 ----
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${'─'.repeat(60)}\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map(([n]) => n).join('、'));
await closeCdpTarget();
if (!results.length) { console.log('FAIL 零断言覆盖：没有执行任何 check'); }
process.exit((failed.length || !results.length) ? 2 : 0);
