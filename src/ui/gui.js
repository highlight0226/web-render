// gui.js -- 主控制面板装配（lil-gui）
//
// 结构（自上而下）：
//   分子 Molecule  ├ 来源/模式/球大小/棍粗细/质感/显示/删除文件
//                 └ 周期性显示（仅文件自带晶胞时出现）
//   等值面 Isosurfaces ├ 三个「＋ 添加…」按钮
//                     └ 每条等值面一个子文件夹（见 makeIsoFolder）
//   视图 View      显示坐标系 / 盒子三件套 / 取景 / 视角预设 / 留白
//   环境 Environment 背景（模式/底色/渐变/图片/适配）+ 灯光 + 投影
//   出图 Export    分辨率 / 背景透明 / ▶ Render PNG
//   功能 Features  ← features/index.js 注册的面板（当前为空，见 docs/DEV_GUIDE.md）
//
// 本文件末尾把刷新函数注册进 app/hooks.js —— 这是 app/ 能驱动界面的唯一通道，
// 从而避免 app → ui 的反向 import（成环）。

import GUI from 'lil-gui';
import {
  state, MODES, BG_MODES, BG_DIRS, BG_FITS, PROJ_MODES, ATOM_COLORS,
  RAMPS, ISO_PRESETS, ISO_PRESET_NAMES,
} from '../app/state.js';
import { store, molOptions, gridOptions } from '../app/store.js';
import { hooks } from '../app/hooks.js';
import { status } from '../app/status.js';
import { removeCurrentCube, loadExtraCube } from '../app/actions.js';
import { exportPNG } from '../app/export_png.js';
import { frameCamera, setProjection, setViewPreset, updateFrustum } from '../view/camera.js';
import { applyBackground, applyLights, applyEnvIntensity, fitUV } from '../view/environment.js';
import { buildMolecule, updateAtomLook, updateAtomColor, setMoleculeVisible } from '../view/molecule.js';
import { buildCellBox, disposeCellBox } from '../view/cell_box.js';
import {
  addIso, addMODual, addESP, rebuildIso, refreshIsoMat, recolorIso, autoRangeIso,
  removeIso, applyIsoPeriodic, isoNeedsWrap,
} from '../view/isosurface.js';
import { addFineTuneInline, addRangeRow } from './widgets.js';
import { buildFeaturePanels } from '../features/index.js';

/** 界面层可变状态（lil-gui 对象都属于 UI，不进 state/store） */
export const U = {
  gui: null,
  molFolder: null, envFolder: null, molPeriodicFolder: null, isoRoot: null,
  cellCtrls: [],        // 盒子三件套（显示盒子/盒颜色/盒线粗），无晶胞时整组隐藏
  exportModeCtrl: null, exportFmtCtrl: null, exportQualityCtrl: null,
};

/** 装配全部面板（只调一次；等值面文件夹之后动态增删） */
export function buildGUI() {
  const gui = new GUI({ title: '统一控制', width: 320 });
  U.gui = gui;

  // ---------------------------------------------------------------- 分子
  U.molFolder = gui.addFolder('分子 Molecule');
  U.molFolder.add(state, 'molCube', molOptions()).name('分子来源').onChange(() => {
    hooks.refreshMolPeriodicUI();      // 换来源 → 周期性显示是否可用随之变化（xyz 等无晶胞 → 隐藏）
    buildMolecule(); frameCamera();
  });
  U.molFolder.add(state, 'molMode', MODES).name('显示模式').onChange(v => {
    state.ballScale = (v === 'cpk') ? 0.85 : 1.35;   // CPK 用 vdW 半径，尺度不同
    buildMolecule();
    hooks.refreshMolUI();
    frameCamera();   // 切到更大的模式（cpk/球棍）后分子会超出紧凑取景视野 → 重新取景，避免"消失"
  });
  addFineTuneInline(U.molFolder.add(state, 'ballScale', 0.1, 3.0, 0.01).name('球大小').onFinishChange(buildMolecule).listen(), 0.05);
  addFineTuneInline(U.molFolder.add(state, 'bondRadius', 0.02, 0.5, 0.005).name('棍粗细').onFinishChange(buildMolecule).listen(), 0.01);
  U.molFolder.add(state, 'atomLook', ['plastic', 'glossy', 'metal', 'steel', 'pearl']).name('原子质感').onChange(updateAtomLook);
  // 配色：球/棍是材质着色 → 就地改色（不重建几何）；线式是顶点色 → 必须重建
  U.molFolder.add(state, 'atomColor', ATOM_COLORS).name('原子配色').onChange(() => {
    updateAtomColor();
    if (state.molMode === 'line') buildMolecule();
  });
  // 成键比例：共价半径和的倍数上限。调大能补上长一点的键（金属-金属、氢键争议键），
  // 调小能去掉勉强够得着的接触。改完必须重建（键的几何要重算）。
  addFineTuneInline(U.molFolder.add(state, 'bondScale', 0.80, 1.60, 0.01).name('成键比例')
    .onFinishChange(() => buildMolecule()).listen(), 0.02);
  U.molFolder.add(state, 'showMol').name('显示分子').onChange(v => setMoleculeVisible(v));
  // 叠加显示：同一个子窗口里若有**多个不同结构**（「导入分子」导进来的另一个分子），一起画出来
  const ovCtrl = U.molFolder.add(state, 'overlayMol').name('叠加显示其它结构').onChange(() => buildMolecule());
  ovCtrl.domElement.title = '一个子窗口里有多个不同的结构时（用「导入分子」导进来的另一个分子），\n'
    + '把「分子来源」之外的结构也一起画出来 —— 同一视口里同时看到两者。\n'
    + '原子集完全相同的（_density 与 _totesp 常带同一套坐标）会自动去重，不会叠出重影。';
  U.molFolder.add({ a: () => document.getElementById('import').click() }, 'a').name('＋ 导入分子…');
  U.molFolder.add({ a: () => removeCurrentCube() }, 'a').name('✖ 删除当前文件');

  // ---- 周期性显示（只在当前来源自带晶胞时出现）----
  // 改周期设置**不**调用 frameCamera()，否则用户的视角每次都被重置
  U.molPeriodicFolder = U.molFolder.addFolder('周期性显示');
  const rebP = () => { buildMolecule(); };
  const mkR = (l, h, lab) => addRangeRow(U.molPeriodicFolder, state.molP, l, h, lab, rebP);
  mkR('xLo', 'xHi', 'x'); mkR('yLo', 'yHi', 'y'); mkR('zLo', 'zHi', 'z');
  U.molPeriodicFolder.close();

  // ---------------------------------------------------------------- 等值面
  U.isoRoot = gui.addFolder('等值面 Isosurfaces');
  U.isoRoot.add({ a: () => addIso() }, 'a').name('＋ 添加等值面');
  U.isoRoot.add({ a: () => addMODual() }, 'a').name('＋ MO 双相位(+/-)');
  U.isoRoot.add({ a: () => addESP() }, 'a').name('＋ ESP 表面(ρ=0.001)');

  // ---------------------------------------------------------------- 视图
  const fv = gui.addFolder('视图 View');
  const axesCtrl = fv.add(state, 'showAxes').name('显示坐标系');
  axesCtrl.domElement.title = '左下角坐标轴导航器：拖动它可旋转视角，点击轴球/轴环把视角对齐到该轴（正轴看回来 / 负轴从背面看）。出图时不画它。';
  // 盒子：单元晶胞边框（只画一个周期）；仅在当前分子来源自带晶胞时可用。
  // 开关不重新取景，避免视角被重置。
  U.cellCtrls.push(fv.add(state, 'showCell').name('显示盒子').onChange(() => {
    const lens = buildCellBox();
    const c = store.cubes[state.molCube];
    let tag;
    if (!state.showCell) tag = '已隐藏盒子';
    else if (lens) tag = `已显示盒子：单元晶胞 ${lens.map(v => v.toFixed(2)).join(' × ')} Å`;
    else tag = '无法显示盒子：当前文件不含晶胞信息';
    status(tag + (c ? `　（来源 ${c.name}）` : ''));
  }));
  U.cellCtrls.push(fv.addColor(state, 'cellColor').name('盒颜色').onChange(() => buildCellBox()));
  const cRad = fv.add(state, 'cellRadius', 0.005, 0.20, 0.005).name('盒线粗')
    .onFinishChange(() => buildCellBox()).listen();
  addFineTuneInline(cRad, 0.005);
  U.cellCtrls.push(cRad);
  fv.add({ fit: () => frameCamera() }, 'fit').name('重新取景 Fit');
  fv.add({ p: 'iso' }, 'p', ['iso', 'front', 'side', 'top']).name('视角预设').onChange(setViewPreset);
  addFineTuneInline(fv.add(state, 'margin', 0.8, 2.0, 0.01).name('留白 margin').onChange(frameCamera), 0.02);

  // ---------------------------------------------------------------- 环境
  U.envFolder = gui.addFolder('环境 Environment');
  U.envFolder.add(state, 'bgMode', BG_MODES).name('背景模式').onChange(() => { applyBackground(); hooks.refreshEnvUI(); });
  U.envFolder.addColor(state, 'bg').name('底色').onChange(() => applyBackground());
  U.envFolder.addColor(state, 'bg2').name('渐变色').onChange(() => applyBackground());
  U.envFolder.add(state, 'bgDir', BG_DIRS).name('渐变方向').onChange(() => applyBackground());
  U.envFolder.add({ a: () => document.getElementById('bgfile').click() }, 'a').name('背景图片…');
  U.envFolder.add(state, 'bgFit', BG_FITS).name('图片适配').onChange(() => { fitUV(); hooks.refreshEnvUI(); });
  addFineTuneInline(U.envFolder.add(state, 'amb', 0, 2, 0.01).name('环境光').onChange(applyLights), 0.02);
  addFineTuneInline(U.envFolder.add(state, 'keyL', 0, 6, 0.05).name('主光强度').onChange(applyLights), 0.1);
  addFineTuneInline(U.envFolder.add(state, 'fillL', 0, 4, 0.05).name('补光强度').onChange(applyLights), 0.05);
  addFineTuneInline(U.envFolder.add(state, 'rimL', 0, 4, 0.05).name('轮廓光强度').onChange(applyLights), 0.05);
  addFineTuneInline(U.envFolder.add(state, 'keyAz', -180, 180, 1).name('主光方位角°').onChange(applyLights), 1);
  addFineTuneInline(U.envFolder.add(state, 'keyEl', -80, 80, 1).name('主光高度角°').onChange(applyLights), 1);
  addFineTuneInline(U.envFolder.add(state, 'envI', 0, 3, 0.05).name('环境反射强度').onChange(applyEnvIntensity), 0.05);
  U.envFolder.add(state, 'proj', PROJ_MODES).name('投影方式').onChange(setProjection);
  addFineTuneInline(U.envFolder.add(state, 'fov', 10, 90, 1).name('视场角 FOV°').onChange(() => { updateFrustum(); frameCamera(); }), 1);

  // ---------------------------------------------------------------- 出图
  const fe = gui.addFolder('出图 Export');
  fe.add(state, 'res', [800, 1200, 1600, 2000, 3000, 4000]).name('分辨率');
  // 只影响出图，不影响交互预览：跳过背景层 + 清屏 alpha=0 → PNG 带 alpha 通道
  const alphaCtrl = fe.add(state, 'pngAlpha').name('背景透明');
  alphaCtrl.domElement.title = '仅影响出图：不画背景（清屏 alpha=0），输出可直接叠到 PPT / Illustrator / Word 的透明 PNG；交互预览仍按「背景模式」显示。';
  // 出图范围：single 模式恒为「当前子窗口」；分屏模式下可逐子窗口渲染、或拼成一张图
  const modeCtrl = fe.add(state, 'exportMode', {
    '当前子窗口': 'active', '逐个渲染各子窗口': 'each', '所有子窗口合为一张图': 'sheet',
  }).name('出图范围');
  modeCtrl.domElement.title = 'single 模式只有「当前子窗口」；分屏模式才启用后两项（逐个渲染 / 拼成一张图）。';
  U.exportModeCtrl = modeCtrl;
  // 图片格式（png / jpeg / bmp / tif）
  const fmtCtrl = fe.add(state, 'exportFmt', { 'PNG': 'png', 'JPEG': 'jpeg', 'BMP': 'bmp', 'TIFF': 'tif' }).name('图片格式');
  const qCtrl = fe.add(state, 'exportQuality', 0.1, 1.0, 0.01).name('JPEG 质量').listen();
  qCtrl.domElement.title = '仅 JPEG 有效（0.1–1.0，越大越清晰、文件越大）';
  U.exportFmtCtrl = fmtCtrl; U.exportQualityCtrl = qCtrl;
  fe.add({ go: () => exportPNG() }, 'go').name('▶ 渲染导出');

  // ---------------------------------------------------------------- 扩展功能（features/ 注册的面板）
  buildFeaturePanels(gui);

  U.molFolder.open(); U.isoRoot.open(); fe.open(); U.envFolder.open();
  refreshEnvUI();
  return gui;
}

// ---------------------------------------------------------------- 单条等值面的控件
/** 按「数值来源 cube」的真实密度尺度（|max|）动态设定等值面滑块范围 */
function updateIsoRange(e) {
  const isoCtrl = e.isoCtrl;
  if (!isoCtrl) return;
  const c = store.cubes[e.cubeIdx];
  const M = (c && c.stats) ? Math.max(2, c.stats.absmax * 1.5) : 2;
  isoCtrl._min = -M;
  isoCtrl._max = M;
  if (typeof e.iso === 'number') {
    if (e.iso > M) e.iso = M;
    if (e.iso < -M) e.iso = -M;
  }
  isoCtrl.updateDisplay();
}

/** 为一条等值面创建子文件夹（每次重建都新建，避免残留绑定到旧对象的控件行） */
export function makeIsoFolder(e) {
  const srcName = store.cubes[e.cubeIdx] ? store.cubes[e.cubeIdx].name : '(无)';
  const f = U.isoRoot.addFolder(`#${e.id} ${srcName}`);
  e.folder = f;
  const rampOpts = Object.keys(RAMPS).reduce((o, k) => (o[RAMPS[k].name] = k, o), {});

  f.add(e, 'visible').name('显示').onChange(v => {
    if (e.mesh) e.mesh.visible = v;
    for (const m of (e.periodicClones || [])) m.visible = v;
  });

  // 「数值来源」= 抽等值面的那个 cube（所有情况都存在，始终可选）
  // 下拉只列**含格点数据**的文件：纯分子文件没有体数据，选了也抽不出面。
  f.add(e, 'cubeIdx', gridOptions()).name('数值来源(等值面)').onChange(() => { rebuildIso(e); updateIsoRange(e); });
  f.add({ a: () => loadExtraCube(i => { e.cubeIdx = i; refreshIsoCtrlUI(e); rebuildIso(e); updateIsoRange(e); }) }, 'a')
    .name('＋ 载入新格点数据(数值源)');

  const isoCtrl = f.add(e, 'iso', -2, 2, 0.0005).name('等值面值').onFinishChange(() => rebuildIso(e));
  addFineTuneInline(isoCtrl, 0.001);
  e.isoCtrl = isoCtrl;
  updateIsoRange(e);

  f.add(e, 'colorMode', { '固定色': 'fixed', '按格点数据着色': 'data' })
    .name('着色方式').onChange(() => { refreshIsoMat(e); rebuildIso(e); refreshIsoCtrlUI(e); });
  f.addColor(e, 'color').name('颜色(固定色)').onChange(() => refreshIsoMat(e));
  // 「数值来源(着色)」= 数据着色时给等值面上色用的 cube；固定色时隐藏
  f.add(e, 'colorCubeIdx', gridOptions()).name('数值来源(着色)').onChange(() => rebuildIso(e));
  f.add({ a: () => loadExtraCube(i => { e.colorCubeIdx = i; refreshIsoCtrlUI(e); rebuildIso(e); }) }, 'a')
    .name('＋ 载入新格点数据(着色)');
  f.add(e, 'rampName', rampOpts).name('色标').onChange(v => { e.ramp = RAMPS[v].c; recolorIso(e); });
  const loC = f.add(e, 'lo').name('值范围·低').step(0.0001).onFinishChange(() => { e.autoRange = false; recolorIso(e); });
  const hiC = f.add(e, 'hi').name('值范围·高').step(0.0001).onFinishChange(() => { e.autoRange = false; recolorIso(e); });
  e.loCtrl = loC; e.hiCtrl = hiC;
  addFineTuneInline(loC, 0.0002); addFineTuneInline(hiC, 0.0002);
  f.add({ a: () => autoRangeIso(e) }, 'a').name('自动范围(四分位 p25/p75)');

  f.add(e, 'matPreset', ISO_PRESET_NAMES).name('材质预设').onChange(v => {
    const P = ISO_PRESETS[v];
    e.opacity = P.opacity; e.roughness = P.roughness; e.reflect = P.reflect; e.metalness = P.metalness;
    refreshIsoMat(e); refreshIsoCtrlUI(e);
  });
  addFineTuneInline(f.add(e, 'opacity', 0.02, 1.0, 0.01).name('不透明度').onChange(() => refreshIsoMat(e)).listen(), 0.02);
  addFineTuneInline(f.add(e, 'roughness', 0.0, 1.0, 0.01).name('粗糙度').onChange(() => refreshIsoMat(e)).listen(), 0.02);
  addFineTuneInline(f.add(e, 'reflect', 0.0, 1.0, 0.01).name('反光度').onChange(() => refreshIsoMat(e)).listen(), 0.02);
  f.add({ a: () => removeIso(e) }, 'a').name('✖ 移除');

  // ---- 周期性显示：「要不要补边」变了要重跑 MC；只是镜像数量增减 → 平移克隆即可 ----
  const fp = f.addFolder('周期性显示');
  const rebP = () => { if (isoNeedsWrap(e) !== !!e._wrap) rebuildIso(e); else applyIsoPeriodic(e); };
  const mkR = (l, h, lab) => addRangeRow(fp, e.periodic, l, h, lab, rebP);
  mkR('xLo', 'xHi', 'x'); mkR('yLo', 'yHi', 'y'); mkR('zLo', 'zHi', 'z');
  fp.close();

  refreshIsoCtrlUI(e);
}

/** 按着色方式显示/隐藏相关控件 */
export function refreshIsoCtrlUI(e) {
  if (!e.folder) return;
  const data = e.colorMode === 'data';
  for (const c of e.folder.controllers) {
    const n = c._name || '';
    let show = true;
    if (n === '颜色(固定色)') show = !data;
    if (n === '数值来源(着色)' || n === '色标' || n === '值范围·低' || n === '值范围·高' ||
        n === '自动范围(四分位 p25/p75)' || n === '＋ 载入新格点数据(着色)') show = data;
    const row = c.domElement;
    if (row) row.style.display = show ? '' : 'none';
    c.updateDisplay();
  }
}

/** **只拆不建**：销毁当前活动子窗口的等值面文件夹（切换子窗口前调用） */
export function destroyIsoGUI() {
  for (const e of store.isos) if (e.folder) { e.folder.destroy(); e.folder = null; }
}

/** 重建全部等值面文件夹（文件增删后下拉项变化时必须整体重建） */
export function rebuildIsoGUI() {
  destroyIsoGUI();
  for (const e of store.isos) makeIsoFolder(e);
}

// ---------------------------------------------------------------- 刷新
/** 「周期性显示」整组的可用性：只有当前分子来源自带晶胞时才显示 */
export function refreshMolPeriodicUI() {
  const c = store.cubes[state.molCube];
  const hasCell = !!c && c.hasCell !== false;
  if (U.molPeriodicFolder) {
    const el = U.molPeriodicFolder.domElement;     // lil-gui 文件夹的根 DOM（含标题行与内容区）
    if (el) {
      el.style.display = hasCell ? '' : 'none';
      el.title = hasCell ? '按晶胞向量复制原子（含跨边界成键）' : '当前文件不含晶胞信息，无法周期性显示';
    }
  }
  // 盒子三件套（在「视图 View」里）与文件夹同命运：无晶胞时一并隐藏（画不出盒子）
  for (const ctrl of U.cellCtrls) {
    if (!ctrl) continue;
    if (ctrl.domElement) ctrl.domElement.style.display = hasCell ? '' : 'none';
    ctrl.updateDisplay();
  }
  if (!hasCell) disposeCellBox();     // 切到无晶胞文件 → 清掉残留盒子
  return hasCell;
}

/** 刷新「分子来源」下拉与各等值面的数值来源下拉 */
export function refreshMolCubeDropdown() {
  if (U.molFolder) {
    for (const c of U.molFolder.controllers) {
      if (c._name !== '分子来源') continue;
      // 文件被删空时给一个占位项，避免下拉里残留已删除的文件名
      c.options(store.cubes.length ? molOptions() : { '（无已载入文件）': 0 }).updateDisplay();
    }
  }
  refreshMolPeriodicUI();   // 即使文件被删空也要跑：把「周期性显示」与盒子控件一并隐藏
  for (const e of store.isos) {
    if (!e.folder) continue;
    for (const c of e.folder.controllers) {
      if (c._name === '数值来源(等值面)' || c._name === '数值来源(着色)') c.options(gridOptions()).updateDisplay();
    }
  }
}

/** 分子相关控件的显示值刷新 */
export function refreshMolUI() {
  if (!U.molFolder) return;
  for (const c of U.molFolder.controllers) c.updateDisplay();
}

/** 某条等值面的 lo/hi 输入框显示值刷新 */
export function refreshRangeUI(e) {
  if (e.loCtrl) e.loCtrl.updateDisplay();
  if (e.hiCtrl) e.hiCtrl.updateDisplay();
}

/** 按背景模式 / 投影方式显示或隐藏对应控件 */
export function refreshEnvUI() {
  if (!U.envFolder) return;
  for (const c of U.envFolder.controllers) {
    const n = c._name || '';
    let show = true;
    if (n === '渐变色' || n === '渐变方向') show = (state.bgMode === 'gradient');
    if (n === '图片适配') show = (state.bgMode === 'image');
    if (n === '底色') show = (state.bgMode !== 'image') || (state.bgFit === 'contain');
    if (n === '视场角 FOV°') show = (state.proj === 'persp');
    const row = c.domElement;
    if (row) row.style.display = show ? '' : 'none';
    c.updateDisplay();
  }
}

/** 出图控件刷新：分屏模式才允许「逐个 / 拼成一张图」；JPEG 才显示质量滑块 */
export function refreshExportUI() {
  const single = state.split === 'single';
  if (U.exportModeCtrl) {
    if (single) {
      if (state.exportMode !== 'active') state.exportMode = 'active';  // 单窗没有"多窗口"可言
      U.exportModeCtrl.disable();
    } else {
      U.exportModeCtrl.enable();
    }
    U.exportModeCtrl.updateDisplay();
  }
  if (U.exportQualityCtrl) {
    const show = (state.exportFmt === 'jpeg');
    U.exportQualityCtrl.domElement.style.display = show ? '' : 'none';
    U.exportQualityCtrl.updateDisplay();
  }
}

// ---------------------------------------------------------------- 注册给 app 层
hooks.refreshMolCubeDropdown = refreshMolCubeDropdown;
hooks.refreshMolUI = refreshMolUI;
hooks.refreshMolPeriodicUI = refreshMolPeriodicUI;
hooks.refreshEnvUI = refreshEnvUI;
hooks.refreshExportUI = refreshExportUI;
hooks.refreshIsoCtrlUI = refreshIsoCtrlUI;
hooks.rebuildIsoGUI = rebuildIsoGUI;
hooks.destroyIsoGUI = destroyIsoGUI;
hooks.makeIsoFolder = makeIsoFolder;
hooks.refreshRangeUI = refreshRangeUI;
hooks.rebuildFeaturePanels = () => buildFeaturePanels(U.gui, { rebuild: true });
