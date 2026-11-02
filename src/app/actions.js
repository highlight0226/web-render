// actions.js -- 业务动作（「做什么」）
//
// 与 ui/ 的分工：这里不碰 lil-gui 控件，需要界面刷新时调用 hooks.xxx()；
// ui/ 只负责把按钮接到这些函数上。这样 app → ui 不反向依赖，模块图无环。
//
// ---- 子窗口模型（v1.7.0）----
// 一个页面里可以同时开多个「子窗口」，每个子窗口有自己的文件/等值面/相机。
//   · 「载入文件」/ 拖放  → **总是新开一个子窗口**（当前这个空着就复用它）
//   · 「导入分子」        → 并入**当前子窗口**（同一个体系里补数据源 / 把两个分子叠在一起看）
//   · 标签上的 ✖          → closePane()，连同该子窗口载入的文件一起删掉
//
// ⚠ 场景对象的增删永远发生在「活动子窗口的 group」里（scene.js 的 S.root 是它的代理），
//   所以任何要动**非活动**子窗口的清理，必须先 setActive() 切过去再动。

import { state, IMG_EXT, KIND_NAMES } from './state.js';
import { store, firstGridCube } from './store.js';
import { session } from './session.js';
import { status, fail, showBusy, hideBusy, busyYield } from './status.js';
import { hooks } from './hooks.js';
import { emit, EV } from './bus.js';
import { readDocument, volStats } from '../io/format_registry.js';
import { loadBgImage } from '../view/environment.js';
import { buildMolecule, disposeMolecule, setMoleculeVisible } from '../view/molecule.js';
import { disposeCellBox } from '../view/cell_box.js';
import { newIso, rebuildIsoNow, disposeIso, refreshIsoMat } from '../view/isosurface.js';
import { percentile } from '../geom/iso_builder.js';
import { frameCamera } from '../view/camera.js';
import { createPane, setActive, dropPane, renamePane, paneIsEmpty, EMPTY_NAME } from '../view/panes.js';

/**
 * 载入一批文件（拖放 / 「载入文件」/ `?load=` 都走这里）。
 *
 * 图片 → 当成背景；其余 → 交给 readDocument 按扩展名 + 内容嗅探识别。
 *
 * 子窗口语义（与顶栏「载入文件」= 新窗口、「导入分子」= 并入当前窗口 一致）：
 *   · **单个文件**：新开一个子窗口（当前子窗口空着就复用它，免得留一个空窗）。
 *     即便是同一个文件再载一次，也是一个新的子窗口 —— 想看两份并排对比就再载一次。
 *   · **一次选中多个文件（批量载入）**：每个文件**各开一个子窗口**（= 多次「载入」），
 *     而不是把它们并到一个窗口里（那会是「导入」的行为）。
 *   · `newPane=false`（「导入分子」、`?load=`、「＋ 载入新格点数据」传这个）→ 强制并入当前子窗口。
 *
 * @param {FileList|File[]} fileList
 * @param {{auto?:boolean, reframe?:boolean, newPane?:boolean}} [opts]
 *   auto=true（默认）按文件名智能建立等值面；false 只加入候选。
 *   reframe=true（默认）重建后重新取景；false 保留当前视角（如仅补一个着色 cube）。
 *   newPane=false 强制并入当前子窗口（合并语义）；不传则按上面的「载入」语义（每文件新窗口）。
 */
export async function loadFiles(fileList, opts = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  showBusy('载入 / 解析…');
  try {
    const { added, errs } = await parseFiles(files);
    if (errs.length) {
      status(errs.length + ' 个文件未能载入（见右上角红色提示 / Console）');
      if (!added.length) fail('无法识别的文件格式：\n\n' + errs.join('\n'));
    }
    if (!added.length) return;

    const merge = opts.newPane === false;            // 显式「导入」/ ?load= → 合并到当前子窗口
    if (merge) {
      // 并入当前子窗口：当前子窗口空着就复用，有内容就直接加进去（不新开）
      if (!session.active) createPane({ name: added[0].name });
      await adoptCubes(added, opts);
    } else if (added.length === 1) {
      // 单个文件：当前子窗口空着就复用，否则新开一个（不留下空窗）
      if (!session.active) createPane({ name: added[0].name });
      else if (!paneIsEmpty(session.active)) createPane({ name: added[0].name });
      await adoptCubes(added, opts);
    } else {
      // 批量载入：每个文件各开一个子窗口 —— 与「载入 = 新子窗口」一致（拖多个文件同理）
      // 第一个文件可复用当前空窗口，其余各自新开；新窗口数 = 文件数
      for (let i = 0; i < added.length; i++) {
        const reuse = (i === 0 && session.active && paneIsEmpty(session.active));
        if (!reuse) createPane({ name: added[i].name });
        await adoptCubes([added[i]], opts);
      }
    }
  } finally {
    hideBusy();
  }
}

/**
 * 「导入分子」：把文件**并进当前子窗口**（不新开子窗口）。
 *
 * 用途：给当前体系补数据源（密度面 + totesp 做 ESP 着色、补 MO 的 cube），
 * 或者把另一个分子导进来 —— 导入后**两个结构会同时显示**在同一个视口里
 * （见 view/molecule.js 的叠加显示），而不是把原来的顶掉。
 */
export async function importFiles(fileList, opts = {}) {
  return loadFiles(fileList, { ...opts, newPane: false });
}

/**
 * 解析一批文件 → 得到已识别但**还没进 store** 的 cube 记录。
 * 拆出来是为了先决定「开不开新子窗口」——进 store 之后就晚了。
 * @returns {Promise<{added:object[], errs:string[]}>}
 */
async function parseFiles(files) {
  const added = [], errs = [];
  for (const f of files) {
    if (IMG_EXT.test(f.name)) { loadBgImage(f); continue; }
    status(`解析 ${f.name} …`);
    let text;
    try { text = await f.text(); }
    catch (e) { errs.push(`${f.name}：读不出文本内容（${e.message}）`); continue; }
    try {
      const doc = readDocument(text, f.name);
      const c = doc.cube;
      c.kind = doc.kind;
      added.push(c);
      const how = `［识别方式=${doc.by === 'ext' ? '按扩展名' : '按内容'}］`;
      if (c.hasGrid === false) {
        // ---- 纯分子文件：只有原子坐标，没有体数据 → 不能抽等值面 ----
        c.stats = null;
        const per = c.hasCell ? '有晶胞信息（可周期性显示）' : '无晶胞信息（不可周期性显示）';
        // 对称展开（CIF）：告诉用户原子数是怎么来的，不然会以为文件被读错
        const sym = (c.symmetry && c.symmetry.to > c.symmetry.from)
          ? `，按 ${c.symmetry.ops} 个对称操作从 ${c.symmetry.from} 个不对称单元原子展开`
          : '';
        status(`${f.name}：分子文件 ${KIND_NAMES[doc.kind] || doc.kind}，${c.atoms.length} 原子（Å）${sym}，${per}；` +
               `该文件没有格点数据，不能绘制等值面　${how}`);
        if (c.noElement) status(`⚠ ${f.name}：该格式不携带元素信息，原子将以灰色占位球显示；可改载入 xyz / pdb / cif 等带元素的文件。`);
      } else {
        c.stats = volStats(c.vol);
        const du = c.densityUnit ? `，密度单位 ${c.densityUnit}` : '';
        status(`${f.name}：${c.dims.join('×')} 格点，${c.atoms.length} 原子，` +
               `坐标 ${c.inBohr ? 'Bohr(已转Å)' : 'Å'}${du}，|max|=${c.stats.absmax.toFixed(4)}　${how}`);
        if (doc.downsampled) {
          status(`⚠ ${f.name}：原始网格 ${doc.origDims.join('×')} 过大，已自动降采样至 ${c.dims.join('×')}（因子 ${doc.factor}）以便浏览器流畅渲染；分子坐标不变，可拖动「等值面值」观察。`);
        }
      }
      // 解析器给出的非致命提示（非标准 POSCAR 的坐标约定、负缩放因子、CRD 无元素列、对称展开截断…）
      // 一律打到状态栏 —— 绝不允许静默修正用户的文件。
      for (const w of (c.warnings || [])) status(`⚠ ${f.name}：${w}`);
    } catch (e) {
      errs.push(e.message);
      console.warn('[viewer] 跳过', f.name, e.message);
    }
  }
  return { added, errs };
}

/**
 * 把解析好的 cube 记录**收进当前子窗口**：入 store → 选分子来源 → 建等值面 → 重建 → 取景。
 * @param {object[]} cubes
 * @param {{auto?:boolean, reframe?:boolean}} [opts]
 */
export async function adoptCubes(cubes, opts = {}) {
  const auto = opts.auto !== false;
  const reframe = opts.reframe !== false;
  const pane = session.active;
  if (!pane) return;
  const added = [];
  for (const c of (cubes || [])) { store.cubes.push(c); added.push(c); }
  if (!added.length) return;
  showBusy('建立场景…');
  try {
    // 空窗口第一次载入 → 用文件名给标签命名（标签栏就是靠它区分的）
    if (pane.name === EMPTY_NAME) renamePane(pane, added[0].name);

    // 分子结构来源：本次载入里「有格点」的优先（能同时出等值面）；全是纯分子文件时取最后载入的那个，
    // 这样用户载入什么就看到什么（而不是停留在旧文件上、以为没生效）。
    const gi = added.findIndex(c => c.hasGrid !== false);
    state.molCube = (gi >= 0) ? store.cubes.indexOf(added[gi]) : store.cubes.indexOf(added[added.length - 1]);
    if (state.molCube < 0 || state.molCube >= store.cubes.length) state.molCube = 0;

    // 带晶胞的结构（cube / CHGCAR / cif / pdb / poscar…）载入时，默认把「显示盒子」打开：
    // 看清单元晶胞是这类结构最基本的诉求，省得每次都要去「视图 View」里手动点一下。
    // ⚠ 只在「有晶胞」时强制打开，**不反向关闭** —— 关掉盒子是用户的显式选择，
    //   不该被载入一个无晶胞的文件悄悄改回来（那种文件本来也画不出盒子，控件是隐藏的）。
    // 必须在 rebuildAll 之前置位：buildMolecule → buildCellBox 会读它；
    // 复选框的勾选状态由随后的 refreshMolPeriodicUI（内部 updateDisplay）同步。
    const curCube = store.cubes[state.molCube];
    if (curCube && curCube.hasCell !== false) state.showCell = true;

    if (auto) autoSetup(added);
    await rebuildAll(reframe);
    // 解析提示必须**放在 rebuildAll 之后**再打一遍：buildMolecule 会把状态栏刷成
    // 「分子：… 170 原子，185 键」，先打的警告会被整条覆盖，用户等于看不到。
    const warns = [];
    for (const c of added) for (const w of (c.warnings || [])) warns.push(`${c.name}：${w}`);
    if (warns.length) status('⚠ ' + warns.join('　｜　'));
    emit(EV.CUBES_CHANGED, { added: added.length });
    hooks.refreshTabs();
  } finally {
    hideBusy();
  }
}

/**
 * 按文件名智能建立等值面（只作用于**当前子窗口**的数据）：
 *   HOMO/LUMO               → 双相位
 *   *_density(+_totesp)     → ESP 表面（有配对 totesp 就按数据着色）
 *   CHGCAR / LOCPOT         → 经验等密度面
 *   其它                    → |max|×5%
 */
export function autoSetup(added) {
  const stem = (name) => name.replace(/\.(cub|cube)$/i, '').replace(/_density$/, '').replace(/_totesp$/, '');
  for (const c of added) {
    if (c.hasGrid === false) continue;      // 纯分子文件没有体数据，不能建等值面
    const up = c.name.toUpperCase();
    const ci = store.cubes.indexOf(c);
    if (up.includes('_TOTESP')) continue;   // ESP 数据源，只用来给密度面着色
    if (up.includes('_DENSITY')) {
      // 有配对的 totesp 才按数据着色，否则先给固定色，等 totesp 载入后再切过去
      const st = stem(c.name);
      const ti = store.cubes.findIndex(x => x.name.toUpperCase().includes('_TOTESP') && stem(x.name) === st);
      const e = ti >= 0
        ? newIso({ cubeIdx: ci, iso: 0.001, colorMode: 'data', colorCubeIdx: ti })
        : newIso({ cubeIdx: ci, iso: 0.001, colorMode: 'fixed', color: '#8fd0ff' });
      store.isos.push(e);
    } else if (up.includes('HOMO') || up.includes('LUMO')) {
      const v = up.includes('LUMO') ? 0.014 : 0.035;
      store.isos.push(newIso({ cubeIdx: ci, iso: v, color: '#ff80bf' }));
      store.isos.push(newIso({ cubeIdx: ci, iso: -v, color: '#0000ff' }));
    } else if (c.kind === 'chgcar') {
      // VASP CHGCAR/电荷类：裸密度在核区有极大 PAW 增强峰，absmax 不可用；用经验等密度面（e/Å³）。
      // LOCPOT 是静电势(eV)，量级不同，改用分位数给一个适中默认面。
      if (up.includes('LOCPOT')) {
        const q = percentile(c.vol, 0.9);
        store.isos.push(newIso({ cubeIdx: ci, iso: Math.max(0.01, q * 0.05), color: '#80b0ff' }));
      } else {
        store.isos.push(newIso({ cubeIdx: ci, iso: 0.05, color: '#80b0ff' }));
      }
    } else {
      store.isos.push(newIso({ cubeIdx: ci, iso: Math.max(0.001, c.stats.absmax * 0.05), color: '#80b0ff' }));
    }
  }
  // totesp 后到时，把之前没配对上的 ESP 等值面切到「按数据着色」
  for (const e of store.isos) {
    const src = store.cubes[e.cubeIdx];
    if (!src || !src.name.toUpperCase().includes('_DENSITY')) continue;
    const st = stem(src.name);
    const ti = store.cubes.findIndex(x => x.name.toUpperCase().includes('_TOTESP') && stem(x.name) === st);
    if (ti < 0) continue;
    if (e.colorMode !== 'data' || e.colorCubeIdx === e.cubeIdx || e.colorCubeIdx === undefined) {
      e.colorMode = 'data';
      e.colorCubeIdx = ti;
    }
  }
}

/**
 * 关闭一个子窗口：删掉它载入的全部文件、等值面与场景对象，标签栏里也去掉。
 * 关掉最后一个时会自动补一个空子窗口（否则画布上什么都没有、也没有「活动窗口」可用）。
 * @param {object} pane 目标子窗口（默认当前活动的）
 */
export function closePane(pane) {
  const p = pane || session.active;
  if (!p) { status('没有可关闭的子窗口'); return; }
  const name = p.name;
  const prevActive = session.active;   // 关的是后台窗口时，处理完要把焦点还给它

  setActive(p);                        // 清理必须发生在活动子窗口里（S.root 是它的代理）
  for (const e of p.isos.slice()) disposeIso(e);
  p.isos = [];
  disposeMolecule(p);
  disposeCellBox(p);
  p.cubes = [];

  dropPane(p);                         // 摘掉相机/控制器/group；若摘的是活动窗口会自动激活相邻的
  if (prevActive && prevActive !== p && session.panes.includes(prevActive)) setActive(prevActive);

  if (!session.panes.length) createPane();   // 保底：留一个空窗口
  hooks.refreshMolCubeDropdown();
  hooks.rebuildIsoGUI();
  hooks.refreshMolUI();
  hooks.refreshTabs();
  emit(EV.CUBES_CHANGED, { added: 0 });
  status(`已关闭子窗口「${name}」`);
}

/**
 * 手动把「当前分子」开到一个**新子窗口**里（右键菜单用）。
 * 注意不是浏览器新窗口 —— 同一页面内多一块视口，不会被弹窗策略拦。
 */
export function openCurrentInNewPane() {
  const cur = store.cubes[state.molCube];
  if (!cur) { status('当前没有可打开的分子'); return null; }
  const hasCell = cur.hasCell !== false;
  // ⚠ createPane 内部就会 setActive，所以「要搬的东西」必须在此之前取出来
  const p = createPane({ name: cur.name });
  p.cubes.push(cur);          // 结构是不可变的解析结果，两个子窗口共享同一个对象是安全的
  p.molCube = 0;
  if (hasCell) state.showCell = true;
  adoptCubesSync(p, true);
  hooks.refreshTabs();
  status(`已把「${cur.name}」放到新的子窗口`);
  return p;
}

/** 同步版重建（不解析、不入库，只按该子窗口现有数据重建场景） */
function adoptCubesSync(pane, reframe) {
  setActive(pane);
  if (pane.cubes.length && pane.molCube >= pane.cubes.length) pane.molCube = 0;
  buildMolecule();
  for (const e of pane.isos) rebuildIsoNow(e);
  hooks.refreshMolCubeDropdown();
  hooks.rebuildIsoGUI();
  if (reframe) frameCamera();
}

/** 清空全部：所有子窗口的数据都清掉，最后只留一个空子窗口 */
export function clearAll() {
  for (const p of session.panes.slice()) {
    setActive(p);
    for (const e of p.isos.slice()) disposeIso(e);
    p.isos = [];
    p.cubes = [];
    p.isoSeq = 0;
    p.molCube = 0;
    p.name = EMPTY_NAME;
    disposeMolecule(p);
    disposeCellBox(p);
  }
  // 只留第一个，其余摘掉外壳
  for (const p of session.panes.slice(1)) dropPane(p);
  if (!session.panes.length) createPane();
  else setActive(session.panes[0]);

  hooks.refreshMolCubeDropdown();
  hooks.rebuildIsoGUI();
  hooks.refreshMolUI();
  hooks.refreshTabs();
  emit(EV.CUBES_CHANGED, { added: 0 });
  status('已清除全部');
}

/**
 * 删除**当前子窗口**里第 idx 个已载入文件：移除依赖它的等值面、重映射其余下标、重建界面与分子。
 * （删除文件是「数据变了」的强语义，必须重映射下标，否则等值面会指到别的文件上）
 */
export function removeCubeAt(idx) {
  if (idx < 0 || idx >= store.cubes.length) return;
  const name = store.cubes[idx].name;
  let dropped = 0, toFixed = 0;
  const keep = [];
  for (const e of store.isos) {
    if (e.cubeIdx === idx) { disposeIso(e); dropped++; continue; }        // 数值来源被删 → 整条移除
    if (e.colorMode === 'data' && e.colorCubeIdx === idx) {                // 仅着色来源被删 → 退回固定色
      e.colorMode = 'fixed';
      refreshIsoMat(e);
      toFixed++;
    }
    if (e.cubeIdx > idx) e.cubeIdx--;
    if (e.colorCubeIdx > idx) e.colorCubeIdx--;
    keep.push(e);
  }
  store.isos = keep;
  store.cubes.splice(idx, 1);
  state.molCube = store.cubes.length ? Math.max(0, Math.min(state.molCube, store.cubes.length - 1)) : 0;

  hooks.rebuildIsoGUI();                 // 下拉选项变了，等值面文件夹整体重建
  hooks.refreshMolCubeDropdown();        // 顺带刷新「周期性显示」/ 周期盒的可用性
  buildMolecule();                       // 内部会按新来源重建周期盒
  frameCamera();
  emit(EV.CUBES_CHANGED, { added: -1 });
  hooks.refreshTabs();
  const tail = dropped ? `；同时移除 ${dropped} 个以它为数值来源的等值面` : '';
  const tail2 = toFixed ? `，${toFixed} 个改为固定色（原着色来源已删）` : '';
  status(`已删除「${name}」${tail}${tail2}；本子窗口剩余 ${store.cubes.length} 个文件`);
}

/** 「✖ 删除当前文件」：删的是「分子来源」下拉里选中的那个文件 */
export function removeCurrentCube() {
  if (!store.cubes.length) { status('当前没有已载入的文件可删除'); return; }
  const name = store.cubes[state.molCube].name;
  const dep = store.isos.filter(e => e.cubeIdx === state.molCube).length;
  const colDep = store.isos.filter(e => e.colorMode === 'data' && e.colorCubeIdx === state.molCube && e.cubeIdx !== state.molCube).length;
  const msg = `删除文件「${name}」？` +
    (dep ? `\n\n有 ${dep} 个等值面以它为数值来源，会一并删除。` : '') +
    (colDep ? `\n另有 ${colDep} 个等值面用它做着色来源，将退回固定色。` : '');
  if (typeof confirm === 'function' && !confirm(msg)) { status('已取消删除'); return; }
  removeCubeAt(state.molCube);
}

/** 重建「分子 + 全部等值面 + 界面」（载入/删除文件后调用） */
export async function rebuildAll(reframe = true) {
  showBusy('重建全部…');
  await busyYield();
  try {
    buildMolecule();
    for (const e of store.isos) rebuildIsoNow(e);
    hooks.refreshMolCubeDropdown();
    hooks.rebuildIsoGUI();
    if (reframe) frameCamera();
    emit(EV.STRUCTURE_CHANGED, {});
  } catch (err) {
    console.error(err); fail('重建失败：' + err.message);
  } finally {
    hideBusy();
  }
}

/**
 * 选一个本地文件补进「候选列表」（不自动建等值面、不重置视角）。
 * @param {(idx:number)=>void} onReady 新文件的下标回调
 */
export function loadExtraCube(onReady) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true; inp.accept = '';
  inp.onchange = async () => {
    if (!inp.files || !inp.files.length) return;
    const before = store.cubes.length;
    // 仅加文件，不重置当前视角；也**绝不**开新子窗口 —— 这里就是给当前等值面补数据源，
    // 拆到另一个子窗口等于把它废了。
    await loadFiles(inp.files, { auto: false, reframe: false, newPane: false });
    if (store.cubes.length > before) {
      // 这里是给「等值面数值来源 / 着色」补数据 —— 必须是含格点的文件
      const ng = [];
      for (let i = before; i < store.cubes.length; i++) if (store.cubes[i].hasGrid === false) ng.push(store.cubes[i].name);
      if (ng.length) status(`⚠ ${ng.join('、')} 是纯分子文件，没有格点数据，不能作为等值面的数值来源（但仍可在「分子来源」里显示结构）`);
      const gi = store.cubes.findIndex((c, i) => i >= before && c.hasGrid !== false);
      onReady(gi >= 0 ? gi : store.cubes.length - 1);
    } else {
      status('载入取消，或文件无法识别为已知格式');
    }
  };
  inp.click();
}

/** 显示/隐藏分子（界面开关用） */
export function setShowMol(v) {
  state.showMol = v;
  setMoleculeVisible(v);
}

/** 供其他模块查询：当前是否有可用体数据 */
export function hasGridData() { return firstGridCube() >= 0; }
