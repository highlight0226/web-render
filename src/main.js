// main.js -- 启动装配（bootstrap）
//
// 这里只做「按顺序把各层接起来」，不含业务逻辑：
//   scene（渲染骨架）→ environment（灯光/背景）→ GUI（面板）→ 事件绑定 → 渲染循环
// 之后处理 URL 上的开发/自检钩子，并把调试句柄挂到 window.__viewer。
//
// 分层与依赖方向见 docs/ARCHITECTURE.md：
//   app/   状态·数据·业务动作（不知道 UI 的存在，通过 hooks 通知界面刷新）
//   io/    文件读写（格式注册表、导出注册表、保存）
//   geom/  纯几何/数值算法（marching cubes、周期晶格、成键）
//   view/  three.js 场景（相机/分子/等值面/盒子/环境）
//   ui/    lil-gui 面板
//   features/ compute/ chat/  第二阶段的扩展点

import { state } from './app/state.js';
import { appInfo, VERSION_STRING } from './app/version.js';
import { store } from './app/store.js';
import { session } from './app/session.js';
import { status, fail } from './app/status.js';
import { hooks } from './app/hooks.js';
import { loadFiles, clearAll, adoptCubes, importFiles, importAsFrames, closePane, openCurrentInNewPane,
  selectMolecule, setCubeCell, clearCubeCell, restoreCubeCell, gotoFrame, gotoFrameForCube, currentFrameCount,
  determineSymmetry, currentSymmetry, currentEffectiveSymmetry,
  setSymmetryOverride, setSymmetryLock, clearSymmetryOverride,
  orientCurrentCellToStandard, currentKPath, exportKPath } from './app/actions.js';
import { exportPNG } from './app/export_png.js';
import { exportAnimationWebM, exportAnimationGIF, exportAnimationFrames, animationFrames } from './app/animation_export.js';
import { bindKeys, bindUI, bindGizmoNav } from './app/bindings.js';
import { buildExportUI } from './ui/export_ui.js';
import { setCustomParams, saveCustomParams, resetCustomDraft, setCustomVisible, beginCustomEdit } from './ui/custom_look_ui.js';
import { showMenu } from './app/menu.js';
import { S, initScene, startAnimation } from './view/scene.js';
import { createPane, setActive, dropPane, setSplit, bindPanePointer, currentRects, ensureOverlayPane } from './view/panes.js';
import { initEnvironment, applyBackground, onResize } from './view/environment.js';
import { updateFrustumAll, setProjection, setViewAxis, orbitBy, setViewPreset, frameCamera } from './view/camera.js';
import { buildMolecule, updateAtomLook, updateAtomColor } from './view/molecule.js';
import { buildCellBox, disposeCellBox } from './view/cell_box.js';
import { G as GIZMO, hitTest } from './view/gizmo.js';
import { cellVectors, paramsFromVectors, vectorsFromParams, vectorsFromParamsKeep, cellVolume, orientBasis } from './geom/cell.js';
import { classifyCell, standardVectors, declaredSystemKey, systemFromITNumber,
  reprojectAtoms, orientationDelta, CRYSTAL_SYSTEMS } from './geom/crystal.js';
import { frameCount, frameAtoms, frameLabel, clampFrame, hasFrames, stepFrame, appendFrames }
  from './geom/frames.js';
import { wrapAtoms, connectedGroups, wrapSummary, WRAP_MODES } from './geom/wrap.js';
import { orderFromDistance, perceiveBondOrders, perceiveOrdersOnBonds, applyBondOrderMode,
  kekulizeAromatic, ringInfo, isConjugatedBond, valenceAudit, GV_SCALE, MULTI_BOND_Z,
  TYPICAL_VALENCE } from './geom/bond_order.js';
import { localPlanePerp, buildBondPerps } from './geom/bonds.js';
import { firstBZ, reciprocalVectors, fracToK, kToFrac, geometricHighPoints, bzSummary } from './geom/brillouin.js';
import { planKPath, kpathVASP, kpathText, kpathJSON, parseKPath, KPATH_LATTICES, LATTICE_OPTIONS,
  centeringFromMeta, detectLattice, primitiveCell, pointLabel } from './geom/kpath.js';
import { planKPath2D, classify2D, firstBZ2D } from './geom/kpath2d.js';
import { detectLayer } from './geom/dimension.js';
import { addIso, applyIsoPreset } from './view/isosurface.js';
import { buildBZ, disposeBZ, bzState, buildPrimitiveCell, disposePrimitiveCell } from './view/reciprocal_view.js';
import { buildGUI, U, refreshEnvUI } from './ui/gui.js';
import { buildTabs } from './ui/tabs.js';
import { registerFormat, listFormats } from './io/format_registry.js';
import { registerMSFormats } from './io/ms_reader.js';
import { registerWriter, listWriters, structureContext, writeStructure } from './io/writers.js';
import { registerFeature, listFeatures } from './features/index.js';
import { registerInputGenerator, listInputGenerators, buildInput } from './compute/inputs.js';
import { registerOutputParser, parseOutput } from './compute/outputs.js';
import { registerChatAdapter, sendChat, buildContextSummary } from './chat/index.js';
import {
  EL, elOf, symbolOfZ, zOfSymbol, massOfZ, vdwOfZ, rcovOfZ, valenceOfZ, enOfZ,
  colorOf, colorHexOf, ballRadius, shouldBond, BOND, IONIC, describe,
  hillFormula, formulaWeight, composition, tableSummary, validateTable,
} from './io/periodic_table.js';

/** 初始化整个应用（只调一次；出错时显示红色错误层，而不是白屏） */
function boot() {
  registerMSFormats();          // MS .xsd / .xtd 走统一格式注册表（扩展点，不塞进 FORMATS 常量表）
  const canvas = document.getElementById('c');
  initScene(canvas);        // 渲染器 + 场景 + 背景 quad + 坐标轴导航器（不含相机）
  initEnvironment();        // 灯光 + 环境反射（依赖 S.scene）
  createPane();             // 第一块（空）子窗口：保证任何时候都有一个活动窗口
  ensureOverlayPane();      // 倒空间浮动小窗（不进 panes 列表，默认隐藏，开 BZ 时叠加显示）
  buildGUI();
  buildTabs();              // 顶部标签栏 + 分屏按钮

  bindKeys();
  bindUI();
  buildExportUI();          // 顶栏「导出 ▾ / 输出 ▾」两个下拉 + 输出参数弹窗（替代右侧出图面板）
  // ⚠ 顺序有意义：两者都在 window capture 阶段，按注册顺序执行。
  //   必须先切子窗口（更新 session.active），后面的轨迹球 / gizmo 才能按「正确的那一块」
  //   判断指针区域（分屏时否则会拿旧窗口的矩形）。
  bindPanePointer();        // 指针落到哪一块子窗口就切到哪一块（capture 阶段，先于 OrbitControls）
  bindGizmoNav();           // 左下角坐标轴拖动 / 空白处轨迹球旋转（依赖 renderer.domElement）
  applyBackground();

  window.addEventListener('resize', () => {
    onResize();             // 内部已 refitAll（宽高比 + 视锥）+ 背景适配
  });

  startAnimation();
  // 状态栏带版本号：出图反馈 / bug 定位时一眼能确认跑的是哪一版
  status(`${VERSION_STRING} 就绪：载入文件（cube / CHGCAR / POSCAR / xyz / pdb / mol2 / mol / cif / crd / gjf·com，可多选或拖入）`);
  handleUrlHooks();
}

// ---------------------------------------------------------------- URL 开发/自检钩子
// 生产无害：不带参数时全都不触发。
function handleUrlHooks() {
  const q = new URLSearchParams(location.search);

  if (q.get('bgMode')) { state.bgMode = q.get('bgMode'); applyBackground(); refreshEnvUI(); }
  if (q.get('proj')) setProjection(q.get('proj'));
  if (q.get('menu')) setTimeout(() => showMenu({ preventDefault() {}, clientX: 420, clientY: 360 }), 2500);

  // ?load=/路径1,/路径2 —— 由服务器直接拉取并走正常 loadFiles 流程（免手选文件）
  const pre = q.get('load');
  if (pre) setTimeout(() => {
    const names = pre.split(',').map(s => s.trim()).filter(Boolean);
    Promise.all(names.map(n => fetch(n).then(r => {
      if (!r.ok) throw new Error(`${n} → HTTP ${r.status}`);
      return r.text().then(t => new File([t], n.split('/').pop()));
    }))).then(fs => loadFiles(fs, { newPane: false }))   // 预载永远并入第一个（空）子窗口
       .catch(e => fail('?load= 预载失败：' + e.message));
  }, 400);

  // ?shot=png —— 出图冒烟测试：把字节数打到错误层，便于无头截图核对
  if (q.get('shot') === 'png') setTimeout(() => exportPNG(b => {
    document.title = 'PNG_OK ' + b.size;
    fail('PNG_EXPORT_OK\nbytes=' + b.size);
  }), 3000);

  // ?diag —— GUI 项自查：把关键控件是否存在/可见写进 title，供无头读取
  if (q.get('diag')) setTimeout(() => {
    const openAll = g => { if (g && g.open) g.open(); (g.folders || []).forEach(openAll); };
    openAll(U.gui); openAll(U.isoRoot);
    const names = [...document.querySelectorAll('.lil-gui .controller > .name')].map(n => n.textContent);
    const fbs = document.querySelectorAll('.finebtn').length;
    const btns = [...document.querySelectorAll('.lil-gui .controller.function button')].map(b => b.textContent);
    const hasLoadVal = btns.includes('＋ 载入新格点数据(数值源)');
    const hasLoadCol = btns.includes('＋ 载入新格点数据(着色)');
    const hasValSrc = names.includes('数值来源(等值面)');
    const hasColorSrc = names.includes('数值来源(着色)');
    const rowOf = (label) => [...document.querySelectorAll('.lil-gui .controller')].find(c => {
      const nm = c.querySelector('.name'); return nm && nm.textContent === label;
    });
    const csRow = rowOf('数值来源(着色)');
    const vsRow = rowOf('数值来源(等值面)');
    const colorSrcVisible = csRow ? getComputedStyle(csRow).display !== 'none' : false;
    const valSrcVisible = vsRow ? getComputedStyle(vsRow).display !== 'none' : false;
    // 周期性显示整组的可见性（xyz 等无晶胞文件应隐藏）
    const perFolderEl = [...document.querySelectorAll('.lil-gui')].find(g => {
      const t = g.querySelector(':scope > .title'); return t && t.textContent === '周期性显示';
    });
    const perVisible = perFolderEl ? getComputedStyle(perFolderEl).display !== 'none' : null;
    const msg = `finebtn=${fbs} valSrc=${hasValSrc}/${valSrcVisible} colorSrc=${hasColorSrc}/${colorSrcVisible} `
      + `loadVal=${hasLoadVal} loadCol=${hasLoadCol} periodic=${perVisible} n=${names.length} [${names.join('|')}]`;
    document.title = 'DIAG ' + msg; console.log('[diag]', msg);
  }, 12000);

  // ?testmodes=1 —— 遍历四种分子显示模式，确认 buildMolecule 不抛错（合成小分子，无需异步载入）
  if (location.search.includes('testmodes=1')) {
    try {
      if (!store.cubes.length) {
        store.cubes.push({ name: 'SYNTH', atoms: [
          { Z: 6, xyz: [0, 0, 0] }, { Z: 8, xyz: [1.2, 0, 0] },
          { Z: 1, xyz: [-0.5, 0.8, 0] }, { Z: 1, xyz: [-0.5, -0.8, 0] },
        ], axes: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], dims: [10, 10, 10] });
        state.molCube = store.cubes.length - 1;
      }
      const out = document.createElement('pre'); out.id = 'testout';
      const modes = ['bs', 'cpk', 'stick', 'line'];
      const res = [];
      for (const m of modes) {
        state.molMode = m;
        buildMolecule();
        const groups = S.root.children.filter(o => o.type === 'Group' || o.isLineSegments);
        res.push(`${m}:root=${groups.length}`);
      }
      out.textContent = 'MODES_OK ' + res.join(' | ');
      document.body.appendChild(out);
      console.log('[testmodes]', out.textContent);
    } catch (e) {
      const out = document.createElement('pre'); out.id = 'testout'; out.textContent = 'MODES_FAIL ' + e.message;
      document.body.appendChild(out);
      console.error(e);
    }
  }
}

// ---------------------------------------------------------------- 调试 / 扩展句柄
window.__viewer = {
  // 版本与发行信息（唯一来源：src/app/version.js）
  version: VERSION_STRING, appInfo,
  // 核心对象
  state, store, S, U, hooks, session,
  // 常用动作
  loadFiles, clearAll, exportPNG, buildMolecule, buildCellBox, disposeCellBox, addIso, applyIsoPreset, showMenu, status, fail,
  // 原子质感 / 配色的就地切换（GUI onChange 用它们；调试脚本也要能直接调）
  updateAtomLook, updateAtomColor, setCustomParams, saveCustomParams, resetCustomDraft, setCustomVisible, beginCustomEdit,
  adoptCubes, importFiles, importAsFrames, closePane, openCurrentInNewPane, selectMolecule,
  // 晶胞参数的读取与改写（v1.11.0：两种形式联动 + 手动指定）
  cell: { vectors: cellVectors, params: paramsFromVectors, fromParams: vectorsFromParams,
    keep: vectorsFromParamsKeep, volume: cellVolume, set: setCubeCell, clear: clearCubeCell, restore: restoreCubeCell },
  // 晶系判定 / 标准取向（v1.12.0）：7 晶系几何判定，参数编辑永不整体旋转
  crystal: {
    classify: classifyCell, systems: CRYSTAL_SYSTEMS, declaredKey: declaredSystemKey,
    systemFromIT: systemFromITNumber,
    standard: standardVectors, orientBasis,
    reproject: reprojectAtoms, delta: orientationDelta,
    determine: determineSymmetry, current: currentSymmetry, effective: currentEffectiveSymmetry,
    setOverride: setSymmetryOverride, setLock: setSymmetryLock, clearOverride: clearSymmetryOverride,
    orient: orientCurrentCellToStandard,
  },
  // 周期性折叠（v1.14.0）：三模式，纯函数；切回 off 即无损恢复（原始 cube.atoms 从未被改）
  wrap: { atoms: wrapAtoms, groups: connectedGroups, summary: wrapSummary, modes: WRAP_MODES },
  // 键级来源（v1.14.0）：文件记录 / 距离推断 / 全部单键；双键并列方向 = 局部平面法
  // perceive = 连接+键级整体重推；perceiveOnBonds = 沿用文件连接、只判键级
  // ringInfo / kekulizeAromatic 供调试与无头验证（芳环识别与 Kekulé 交替正确性检查）
  bondOrder: {
    orderFromDistance, perceive: perceiveBondOrders, perceiveOnBonds: perceiveOrdersOnBonds,
    apply: applyBondOrderMode, audit: valenceAudit,
    rings: ringInfo, kekulize: kekulizeAromatic, isConjugated: isConjugatedBond,
    GV: GV_SCALE, multiElements: MULTI_BOND_Z, valence: TYPICAL_VALENCE,
    localPlanePerp, perps: buildBondPerps,
  },
  // 第一布里渊区（v1.13.0）：倒格子 + Wigner–Seitz 半空间裁剪；纯函数，可脱离页面直接算
  bz: {
    primitiveBox: { build: buildPrimitiveCell, dispose: disposePrimitiveCell },
    first: firstBZ, reciprocal: reciprocalVectors, fracToK, kToFrac,
    highPoints: geometricHighPoints, summary: bzSummary,
    build: buildBZ, dispose: disposeBZ, state: bzState,
  },
  // 能带 k-path（v1.18.0）：HPKOT/SeeK-path 全 14 Bravais + 29 变体；导出 VASP/清单/JSON
  kpath: {
    plan: planKPath, current: currentKPath, lattices: KPATH_LATTICES, options: LATTICE_OPTIONS,
    parse: parseKPath, label: pointLabel, centering: centeringFromMeta, detect: detectLattice,
    primitive: primitiveCell, vasp: kpathVASP, text: kpathText, json: kpathJSON, save: exportKPath,
    plan2d: planKPath2D, classify2d: classify2D, bz2d: firstBZ2D, layer: detectLayer,
  },
  // 多帧 / 轨迹（v1.11.0）：帧序数从 0 起，按子窗口存（分屏可停在不同帧）
  frames: { count: frameCount, atoms: frameAtoms, label: frameLabel, clamp: clampFrame,
    has: hasFrames, goto: gotoFrame, gotoCube: gotoFrameForCube, current: currentFrameCount, step: stepFrame, append: appendFrames },
  // 多帧动画导出（v1.16.0）：WebM / GIF / PNG 帧序列 ZIP
  animation: { frames: animationFrames, webm: exportAnimationWebM,
    gif: exportAnimationGIF, framesZip: exportAnimationFrames },
  // 子窗口（同一页面内的多视口；不是浏览器窗口）
  panes: {
    list: () => session.panes, active: () => session.active,
    create: createPane, setActive, drop: dropPane, close: closePane, setSplit,
    rects: currentRects,
  },
  // ★ 扩展点（第二阶段功能从这里挂进来）
  registerFormat, listFormats,
  registerWriter, listWriters, structureContext, writeStructure,
  registerFeature, listFeatures,
  registerInputGenerator, listInputGenerators, buildInput,
  registerOutputParser, parseOutput,
  registerChatAdapter, sendChat, buildContextSummary,
  // 坐标轴导航器（拖动旋转 / 点击对齐）
  gizmo: GIZMO, hitTest, setViewAxis, orbitBy,
  // 取景（调试用；Z-up 约定见 view/camera.js 文件头）
  setViewPreset, frameCamera, updateFrustumAll,
  // 元素周期表（io/periodic_table.js）：查表 / 颜色 / 成键判据 / 分子量
  elements: {
    EL, IONIC, BOND,
    elOf, symbolOfZ, zOfSymbol, massOfZ, vdwOfZ, rcovOfZ, valenceOfZ, enOfZ,
    colorOf, colorHexOf, ballRadius, shouldBond, describe,
    hillFormula, formulaWeight, composition, tableSummary, validateTable,
  },
};

try {
  boot();
} catch (e) {
  fail('初始化失败（需支持 WebGL2 的浏览器，且必须用本地服务器打开而非 file://）：' + e.message);
  console.error(e);
}
