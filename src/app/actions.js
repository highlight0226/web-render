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

import { PANE_DISP_DEFAULTS, state, IMG_EXT, KIND_NAMES } from './state.js';
import { molDispFor, activeMolDisp, dropMolDisp } from './state.js';
import { store, firstGridCube } from './store.js';
import { session } from './session.js';
import { status, fail, showBusy, hideBusy, busyYield } from './status.js';
import { hooks } from './hooks.js';
import { emit, EV } from './bus.js';
import { readDocument, volStats } from '../io/format_registry.js';
import { readGromacsTop, attachGromacsTopology } from '../io/gromacs_top.js';
import { loadBgImage } from '../view/environment.js';
import { buildMolecule, updateMoleculeFrame, disposeMolecule, setMoleculeVisible, retargetActiveMolecule } from '../view/molecule.js';
import { disposeCellBox } from '../view/cell_box.js';
import { rebuildIsoNow, disposeIso, refreshIsoMat, applyIsoPeriodic, isoNeedsWrap } from '../view/isosurface.js';
import { cellVectors, cellVolume, axesFromCell, paramsFromVectors } from '../geom/cell.js';
import { classifyCell, snapCellToSystem, standardVectors, reprojectAtoms, orientationDelta,
  declaredSystemKey, systemFromITNumber, CRYSTAL_SYSTEMS } from '../geom/crystal.js';
import { SPACE_GROUPS, SPACE_GROUP_BY_NUMBER, pointGroupSystem, spaceGroupsFor } from '../geom/space_groups.js';
import { analyzeSymmetry } from './symmetry.js';
import { frameCount, frameAtoms, frameLabel, clampFrame, appendFrames } from '../geom/frames.js';
import { planKPath, kpathVASP, kpathText, kpathJSON } from '../geom/kpath.js';
import { planKPath2D } from '../geom/kpath2d.js';
import { detectLayer } from '../geom/dimension.js';
import { saveText } from '../io/save_blob.js';
import { disposeBZ } from '../view/reciprocal_view.js';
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
 * @param {{reframe?:boolean, newPane?:boolean}} [opts]
 *   reframe=true（默认）重建后重新取景；false 保留当前视角（如仅补一个着色 cube）。
 *   newPane=false 强制并入当前子窗口（合并语义）；不传则按上面的「载入」语义（每文件新窗口）。
 */
export async function loadFiles(fileList, opts = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  showBusy('载入 / 解析…');
  try {
    const { added, errs, topos } = await parseFiles(files);
    const topo = topos.length ? attachTopologies(added, topos) : { applied: 0, messages: [] };
    errs.push(...topo.messages);
    if (errs.length) {
      status(errs.length + ' 个文件未能载入（见右上角红色提示 / Console）');
      if (!added.length) fail('无法识别的文件格式：\n\n' + errs.join('\n'));
    }
    if (!added.length) {
      if (topo.applied) { await rebuildAll(false); status(topo.messages.join('；')); }
      return;
    }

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
 * 「导入分子」入口。v1.15.0 起**默认作为当前结构的新帧**（不新开子窗口、不叠加显示），
 * 也可以显式传 `addAs:'merge'` 回到旧的「并入当前子窗口、两个结构同时显示」语义。
 *
 * 顶栏的「载入 / 导入 / 插入」下拉直接选定语义再调用：
 *   · 载入 → loadFiles()（新开子窗口）
 *   · 导入 → importFiles(files)（默认 addAs:'frames'，新帧）
 *   · 插入 → importFiles(files,{addAs:'merge'})（并入当前窗叠加显示）
 * 程序化调用不传 opts 时也按「新帧」处理，与界面默认一致。
 *
 * @param {FileList|File[]} fileList
 * @param {{addAs?:'frames'|'merge', reframe?:boolean}} [opts]
 */
export async function importFiles(fileList, opts = {}) {
  if (opts.addAs === 'merge') return loadFiles(fileList, { ...opts, newPane: false });
  return importAsFrames(fileList, opts);
}

/**
 * 把导入的文件**追加为当前分子来源的新帧**（v1.15.0）。
 *
 * 与「并入现有分子」的区别：
 *   · 并入 = 每个文件都进 store.cubes，作为独立结构**同时显示**；
 *   · 新帧 = 文件只贡献原子坐标，接到当前 cube.frames 末尾，**同一时刻只显示一帧**。
 *     晶胞、体数据、等值面都不变（帧只换坐标，见 geom/frames.js 文件头）。
 *
 * 多帧文件一次导入会把它**所有帧**接进来；i>0 帧用懒 loader 转接，绝不把
 * 上千帧一次性物化。当前还没有任何结构时，第一个文件先当基础结构载入。
 * 插入位置 = **当前帧的下一帧**（不是简单追加到末尾），便于在轨迹中间补结构。
 *
 * @returns {Promise<{from:number, count:number}>} 新帧起号与数量
 */
export async function importAsFrames(fileList, opts = {}) {
  const files = Array.from(fileList || []);
  if (!files.length) return { from: 0, count: 0 };
  showBusy('导入为帧…');
  try {
    const { added, errs, topos } = await parseFiles(files);
    if (topos.length) errs.push('拓扑文件请与坐标文件通过「载入」一起打开；导入为帧不会挂拓扑键');
    if (errs.length) {
      status(errs.length + ' 个文件未能导入（见右上角红色提示 / Console）');
      if (!added.length) fail('无法识别的文件格式：\n\n' + errs.join('\n'));
    }
    if (!added.length) return { from: 0, count: 0 };

    let pending = added;
    if (!store.cubes.length || !store.cubes[state.molCube]) {
      // 空窗口没有可承接帧的「当前结构」→ 第一个文件先正常载入当第 0 帧
      if (!session.active) createPane({ name: added[0].name });
      await adoptCubes([added[0]], { reframe: opts.reframe });
      status(`当前还没有结构，已先把「${added[0].name}」载入为基础结构；其余文件才作为新帧追加。`);
      pending = added.slice(1);
    }
    if (!pending.length) return { from: 0, count: 0 };

    const target = store.cubes[state.molCube];
    // 插到当前帧的**下一帧**：在轨迹中间补结构时，不必先看完后面所有帧。
    // 当前已在末帧时 from === frames.length，等价于末尾追加。
    const insertAt = clampFrame(target, state.frameIndex) + 1;
    const entries = [], gridNames = [];
    for (const src of pending) {
      if (src.hasGrid !== false) gridNames.push(src.name);
      const n = frameCount(src);
      for (let i = 0; i < n; i++) {
        if (!src.atoms || !src.atoms.length) break;
        const rawLabel = frameLabel(src, i);
        const label = n > 1
          ? `${src.name} · ${rawLabel || '帧 ' + i}`
          : `${src.name}${rawLabel ? ' · ' + rawLabel : ''}`;
        if (i === 0) entries.push({ atoms: src.atoms, label });
        else {
          const f = src.frames[i];
          if (f && f.atoms) entries.push({ atoms: f.atoms, label });
          else entries.push({ loader: () => frameAtoms(src, i), label });
        }
      }
    }
    const r = appendFrames(target, entries, insertAt);
    if (r.count) {
      // 跳到第一根新帧：内部会重建分子并刷新面板，但**不重新取景**（轨迹查看铁律）
      gotoFrame(r.from, { force: true });
      emit(EV.STRUCTURE_CHANGED, { frames: r.count });
    }
    const warns = [];
    if (gridNames.length) warns.push(`${gridNames.join('、')} 含格点数据：只把原子作为帧接入，等值面数值来源不变`);
    for (const c of pending) for (const w of (c.warnings || [])) warns.push(`${c.name}：${w}`);
    if (warns.length) {
      status(`已追加 ${r.count} 帧到第 ${r.from} 帧之后（当前共 ${frameCount(target)} 帧）；⚠ ` + warns.slice(0, 2).join('　｜　'));
      if (warns.length > 2) console.warn('[viewer] 导入为帧的全部提示：', warns);
    } else {
      status(`已把 ${r.count} 个结构追加为「${target.name}」的第 ${r.from}–${r.from + r.count - 1} 帧（当前共 ${frameCount(target)} 帧）；晶胞与等值面未变`);
    }
    return r;
  } finally {
    hideBusy();
  }
}

/**
 * 解析一批文件 → 得到已识别但**还没进 store** 的 cube 记录。
 * 拆出来是为了先决定「开不开新子窗口」——进 store 之后就晚了。
 * @returns {Promise<{added:object[], errs:string[]}>}
 */
async function parseFiles(files) {
  const added = [], errs = [], topos = [];
  for (const f of files) {
    if (IMG_EXT.test(f.name)) { loadBgImage(f); continue; }
    status(`解析 ${f.name} …`);
    let text;
    try { text = await f.text(); }
    catch (e) { errs.push(`${f.name}：读不出文本内容（${e.message}）`); continue; }
    // .top/.itp 没有坐标，不能当结构载入；先收起来，等坐标文件解析后配对挂键。
    if (/\.(top|itp)$/i.test(f.name)) {
      try { topos.push(readGromacsTop(text, f.name)); status(`拓扑 ${f.name}：已读取，等待匹配坐标文件`); }
      catch (e) { errs.push(`${f.name}：${e.message}`); }
      continue;
    }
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
      // 大文件可能产生大量提示（旧版会逐条 status → 几百次 DOM 写入 + console.log）。
      // 这里只逐条打前 3 条，其余汇总；完整清单仍随文件记录保留，adoptCubes 会再汇总一遍。
      const ws = c.warnings || [];
      for (const w of ws.slice(0, 3)) status(`⚠ ${f.name}：${w}`);
      if (ws.length > 3) status(`⚠ ${f.name}：另有 ${ws.length - 3} 条解析提示（见下方汇总）`);
    } catch (e) {
      errs.push(e.message);
      console.warn('[viewer] 跳过', f.name, e.message);
    }
  }
  return { added, errs, topos };
}

/**
 * 把 .top/.itp 的键挂到原子数匹配的坐标结构上。
 * 优先本次新载入的坐标，其次当前分子来源；不按原子名猜，避免拓扑错位。
 */
function attachTopologies(cubes, topos) {
  const targets = [];
  for (const c of [...(cubes || []), store.cubes[state.molCube]]) {
    if (c && c.atoms && c.atoms.length && !targets.includes(c)) targets.push(c);
  }
  const messages = [];
  let applied = 0;
  for (const top of topos) {
    const target = targets.find(c => c.atoms.length === top.atoms.length);
    if (!target) {
      messages.push(`拓扑「${top.name}」：${top.atoms.length} 原子，没有找到原子数相同的坐标结构`);
      continue;
    }
    const r = attachGromacsTopology(target, top);
    if (!r.ok) { messages.push(`拓扑「${top.name}」：${r.reason}`); continue; }
    applied++;
    for (const w of (top.warnings || [])) target.warnings = [...(target.warnings || []), w];
    messages.push(`拓扑「${top.name}」→「${target.name}」：${r.bonds} 根键`);
  }
  return { applied, messages };
}

/**
 * 把解析好的 cube 记录**收进当前子窗口**：入 store → 选分子来源 → 建等值面 → 重建 → 取景。
 * @param {object[]} cubes
 * @param {{reframe?:boolean}} [opts]
 */
export async function adoptCubes(cubes, opts = {}) {
  const reframe = opts.reframe !== false;
  const pane = session.active;
  if (!pane) return;
  const wasEmpty = !pane.cubes.length;          // 空窗第一次载入才自动开盒；插入的新分子继承已有分子的设置
  const prevMolCube = pane.molCube;
  const added = [];
  // 新结构各自继承一份「当前分子」的显示设置：插入后两个分子外观接近、但之后可各自改。
  // 新建的空子窗口要从 createPane 保存的 molDispTemplate 继承（此时 activeMolDisp 还没 cube 可用）。
  const template = store.cubes.length ? activeMolDisp(pane)
    : (pane.molDispTemplate || activeMolDisp(pane));
  for (const c of (cubes || [])) {
    store.cubes.push(c);
    initSymmetryState(c);
    const d = molDispFor(pane, c, template);
    // 可分层显示结构（ONIOM）：默认开启分层显示（GaussView 风格，用户可再关）
    if (c.gaussian && c.gaussian.oniom) d.oniomLayers = true;
    added.push(c);
  }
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
    if (wasEmpty && curCube && curCube.hasCell !== false) state.showCell = true;
    // 三维默认显示 BZ/k-path；二维默认关（只在这一次载入时设，之后不盖用户的开关）
    const dimTip = applyBZDisplayForMolecule(curCube);

    await rebuildAll(reframe);
    // 解析提示必须**放在 rebuildAll 之后**再打一遍：buildMolecule 会把状态栏刷成
    // 「分子：… 170 原子，185 键」，先打的警告会被整条覆盖，用户等于看不到。
    const warns = [];
    for (const c of added) for (const w of (c.warnings || [])) warns.push(`${c.name}：${w}`);
    if (warns.length) {
      status('⚠ ' + warns.slice(0, 3).join('　｜　')
        + (warns.length > 3 ? `　｜　（另有 ${warns.length - 3} 条，见 Console）` : ''));
      if (warns.length > 3) console.warn('[viewer] 全部解析提示：', warns);
    }
    // 二维层状提示最后打，保证不被上面的分子/警告状态覆盖（状态栏只留一行）。
    if (dimTip) status(dimTip);
    emit(EV.CUBES_CHANGED, { added: added.length });
    hooks.refreshTabs();
  } catch (err) {
    // 重建失败：回滚刚入栈的文件，避免「下拉里有、场景里没有」的幽灵分子
    for (const c of added) {
      const k = pane.cubes.indexOf(c);
      if (k >= 0) pane.cubes.splice(k, 1);
      if (pane.molDisp) pane.molDisp.delete(c);
    }
    pane.molCube = prevMolCube;
    throw err;
  } finally {
    hideBusy();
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
  hooks.stopPanePlay(p);               // 只停本窗播放：其它分屏窗口的轨迹继续播放
  for (const e of p.isos.slice()) disposeIso(e);
  p.isos = [];
  disposeMolecule(p);
  disposeCellBox(p);
  disposeBZ(p);                        // v1.13.0：布里渊区也是 per-pane 对象，关窗要一起释放
  p.cubes = [];

  dropPane(p);                         // 摘掉相机/控制器/group；若摘的是活动窗口会自动激活相邻的
  if (prevActive && prevActive !== p && session.panes.includes(prevActive)) setActive(prevActive);

  if (!session.panes.length) createPane();   // 保底：留一个空窗口
  hooks.refreshMolCubeDropdown();
  hooks.rebuildIsoGUI();
  hooks.refreshMolUI();
  hooks.refreshCellUI();                 // 按子窗口存的面板 → 跟着新窗口回填
  hooks.refreshFrameUI();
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
  hooks.refreshCellUI();
  hooks.refreshFrameUI();
  if (reframe) frameCamera();
}

/** 清空全部：所有子窗口的数据都清掉，最后只留一个空子窗口 */
export function clearAll() {
  for (const p of session.panes.slice()) {
    setActive(p);
    for (const e of p.isos.slice()) disposeIso(e);
    p.isos = [];
    p.cubes = [];
    p.molDisp = new Map();
    // ⚠ 窗口级设置（showBZ / bzScale / kLattice / bzDimMode…）也要复位：
    //   否则「清空全部」后再载入结构会沿用上一个结构的 showBZ=true（默认应关）。
    //   原地 Object.assign 保持 p.disp 引用，避免 lil-gui 抓到的代理对象失效。
    if (p.disp) Object.assign(p.disp, PANE_DISP_DEFAULTS);
    p.isoSeq = 0;
    p.molCube = 0;
    p.name = EMPTY_NAME;
    disposeMolecule(p);
    disposeCellBox(p);
    disposeBZ(p);
  }
  // 只留第一个，其余摘掉外壳
  for (const p of session.panes.slice(1)) dropPane(p);
  if (!session.panes.length) createPane();
  else setActive(session.panes[0]);

  hooks.refreshMolCubeDropdown();
  hooks.rebuildIsoGUI();
  hooks.refreshMolUI();
  hooks.refreshCellUI();
  hooks.refreshFrameUI();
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
  const pane = session.active;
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
  const removed = store.cubes[idx];
  store.cubes.splice(idx, 1);
  dropMolDisp(removed, pane);
  state.molCube = store.cubes.length ? Math.max(0, Math.min(state.molCube, store.cubes.length - 1)) : 0;

  hooks.rebuildIsoGUI();                 // 下拉选项变了，等值面文件夹整体重建
  hooks.refreshMolCubeDropdown();        // 顺带刷新「周期性显示」/ 周期盒的可用性
  buildMolecule();                       // 内部会按新来源重建周期盒
  frameCamera();
  hooks.refreshCellUI();
  hooks.refreshFrameUI();                // 换来源 → 帧数可能从多帧变成单帧（面板要收起）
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

// ---------------------------------------------------------------- 晶胞参数（v1.11.0）
//
// 「完整晶胞向量」是唯一的真值：cube.axes 存的是**格点步长**（axes[i] = C_i / dims[i]），
// 由 axesFromCell() 反算回去，与 geom/cell.js 的 cellVectors() 严格互逆。
// 参数 (a,b,c,α,β,γ) 只是同一组向量的另一种写法（paramsFromVectors），界面两种形式实时联动。
//
// 手动指定：xyz / mol2 / mol / crd 这类不含晶胞的文件也可以**手动开一个晶胞**（周期性镜像、
// 晶胞盒子随后都可用）。第一次改动前会把原值备份到 cube.cellBackup，「恢复文件原值」可退回。

/**
 * 取某个文件的完整晶胞向量（Å）。
 * @param {object} [c] 目标文件（默认「分子来源」）
 * @returns {number[][]|null} 无晶胞 / 无该文件时 null
 */
export function cubeCellVectors(c) {
  const cube = c || store.cubes[state.molCube];
  if (!cube || cube.hasCell === false) return null;
  return cellVectors(cube);
}

/**
 * 收集 cube 里所有「原子数组」的唯一引用。
 * ⚠ frames[0].atoms === cube.atoms（v1.11.0 约定：首帧不另存一份），必须去重，
 *   否则「摆正晶胞」时同一套原子会被重投影两次（坐标连乘两次变换）。
 */
function uniqueAtomLists(c) {
  const out = [], seen = new Set();
  const push = (a) => { if (a && !seen.has(a)) { seen.add(a); out.push(a); } };
  push(c.atoms);
  // 懒帧（只读轨迹的 i>0 帧）没有 f.atoms —— 它们**从不被本地修改**（每次按需从原文重解析），
  // 所以既不需要备份、也不需要「摆正」时去旋转；这里只收集已物化的帧，避免把一个 1001 帧的
  // 大轨迹（1270 万原子）在这里一次性物化而爆内存。
  if (Array.isArray(c.frames)) for (const f of c.frames) if (f.atoms) push(f.atoms);
  return out;
}

/** 该 cube 是否存在「懒帧」（尚未物化的 i>0 帧）；摆正取向时据此提示可能只作用于已解析帧 */
function hasLazyFrames(c) {
  return !!(c && Array.isArray(c.frames) && c.frames.some((f, i) => i > 0 && !f.atoms));
}

/** 改动前留一份原值（只留第一次的，避免被后续编辑覆盖成「改过的值」） */
function backupCell(c) {
  if (c.cellBackup) return;
  c.cellBackup = {
    hasCell: c.hasCell !== false,
    axes: (c.axes || [[0, 0, 0], [0, 0, 0], [0, 0, 0]]).map(v => v.slice()),
    origin: (c.origin || [0, 0, 0]).slice(),
    cell: c.cell ? { ...c.cell } : null,
    // 「摆正到标准取向」会同步旋转原子坐标 → 恢复原值时必须连原子一起退回，
    // 否则晶胞回去了、分子还留在旋转后的位置，盒子与分子分离。
    atomLists: uniqueAtomLists(c).map(list => ({
      list, xyz: list.map(a => (a.xyz ? a.xyz.slice() : [0, 0, 0])),
    })),
  };
}

/**
 * 把三条完整晶胞向量写回 cube，并重建分子 / 晶胞盒子 / 相关等值面。
 * ⚠ 不调用 frameCamera()：改晶胞只是「显示内容」的调整，重置视角会把用户摆好的机位打掉。
 * @param {number[][]} C 三条完整晶胞向量（Å）
 * @param {object} [cube] 目标文件（默认「分子来源」）
 * @param {{origin?:number[]}} [opts] 同时改写盒子原点（手动新建晶胞时用来让盒子罩住分子）
 * @returns {boolean} 是否应用成功（晶胞退化时返回 false，且**不改动数据**）
 */
export function setCubeCell(C, cube, opts) {
  const c = cube || store.cubes[state.molCube];
  if (!c) { status('没有可设置晶胞的文件'); return false; }
  let symNote = '';
  // 锁定对称性时，所有晶胞写回都先投影到选定晶系的约束；显式恢复/摆正可传
  // ignoreSymmetryLock 跳过（恢复文件原值不应被改写，摆正只旋转不改形状）。
  const lock = c.symState && c.symState.manual;
  const lockSystem = lock && lock.locked && CRYSTAL_SYSTEMS[lock.system] ? lock.system : null;
  if (!(opts && opts.ignoreSymmetryLock) && lockSystem) {
    const snapped = snapCellToSystem(C, lockSystem);
    if (snapped) {
      C = snapped.C;
      if (snapped.changes && snapped.changes.length) {
        symNote = `；已按锁定晶系「${CRYSTAL_SYSTEMS[lockSystem].zh}」约束：${snapped.changes.join('、')}`;
      }
    }
  }
  if (!C || C.length !== 3 || cellVolume(C) < 1e-6) {
    status('⚠ 晶胞退化（有零向量 / 三向量共面），已忽略本次修改');
    return false;
  }
  const idx = store.cubes.indexOf(c);
  backupCell(c);
  c.axes = axesFromCell(C, c.dims || [1, 1, 1]);
  if (opts && opts.origin) c.origin = opts.origin.slice();
  c.cell = paramsFromVectors(C);
  c.hasCell = true;
  c.cellManual = true;
  rebuildAfterCellChange(idx);
  const p = c.cell;
  const grid = (c.hasGrid !== false)
    ? '；⚠ 该文件含格点数据，改动晶胞会同时改变格点覆盖的物理区域（体数据本身不重采样）' : '';
  status(`晶胞：${p.a.toFixed(3)} × ${p.b.toFixed(3)} × ${p.c.toFixed(3)} Å，` +
         `α=${p.alpha.toFixed(2)}° β=${p.beta.toFixed(2)}° γ=${p.gamma.toFixed(2)}°，` +
         `体积 ${cellVolume(C).toFixed(2)} Å³（${(opts && opts.reason) || '手动指定'}）${grid}${symNote}`);
  return true;
}

/** 关掉晶胞（回到「无周期边界」）：axes 归零、hasCell=false，周期性显示与盒子随后自动隐藏 */
export function clearCubeCell(cube) {
  const c = cube || store.cubes[state.molCube];
  if (!c) return false;
  if (c.symState && c.symState.manual && c.symState.manual.locked) {
    status('⚠ 对称性已锁定，先解除锁定或点「恢复判定结果」再关闭晶胞');
    return false;
  }
  const idx = store.cubes.indexOf(c);
  backupCell(c);
  c.axes = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  c.origin = c.cellBackup.origin.slice();
  c.cell = null;
  c.hasCell = false;
  c.cellManual = true;
  rebuildAfterCellChange(idx);
  const had = c.cellBackup && c.cellBackup.hasCell;
  status(`已关闭「${c.name}」的晶胞（该文件原本${had ? '有' : '无'}晶胞，可用「恢复文件原值」退回）`);
  return true;
}

/** 退回文件里原本的晶胞（没备份 = 没改过 → 提示无需操作） */
export function restoreCubeCell(cube) {
  const c = cube || store.cubes[state.molCube];
  if (!c) return false;
  if (c.symState && c.symState.manual && c.symState.manual.locked) {
    status('⚠ 对称性已锁定，先解除锁定或点「恢复判定结果」再恢复文件原值');
    return false;
  }
  if (!c.cellBackup) { status('该文件的晶胞尚未被修改，无需恢复'); return false; }
  const b = c.cellBackup;
  const idx = store.cubes.indexOf(c);
  c.axes = b.axes.map(v => v.slice());
  c.origin = b.origin.slice();
  c.cell = b.cell ? { ...b.cell } : null;
  c.hasCell = b.hasCell;
  c.cellManual = false;
  // 原子坐标一并退回（若曾执行过「摆正到标准取向」）
  if (b.atomLists) for (const e of b.atomLists) {
    for (let i = 0; i < e.list.length; i++) if (e.xyz[i]) e.list[i].xyz = e.xyz[i].slice();
  }
  rebuildAfterCellChange(idx);
  const t = (b.hasCell && b.cell) ? `：${b.cell.a.toFixed(3)} × ${b.cell.b.toFixed(3)} × ${b.cell.c.toFixed(3)} Å` : '（无晶胞）';
  status(`已把「${c.name}」的晶胞恢复为文件原值${t}`);
  return true;
}

// ---------------------------------------------------------------- 对称性状态（moyo/spglib）
//
// 载入时只读文件声明；读不到就明确写 P 1 / 未判定。真正的空间群/晶系判定是用户点按钮后
// 调用 moyo-wasm 的显式动作。晶胞参数编辑不再受任何“指定晶系/锁定”约束。
export const DEFAULT_SYMPREC = 0.05;   // Å；严格 0.01 / 标准 0.05 / 宽松 0.1

export function initSymmetryState(c) {
  if (!c || c.symState) return c && c.symState;
  const sg = c.msSymmetry || c.spaceGroup || null;
  const declared = declaredSystemKey(c.declaredSystem
    || (c.msSymmetry && c.msSymmetry.system) || null);
  c.symState = declared
    ? { source: 'file', system: declared, spaceGroup: sg && (sg.hm || sg.itNumber) ? sg : null,
        fileSpaceGroup: sg && (sg.hm || sg.itNumber) ? sg : null,
        symprec: DEFAULT_SYMPREC, result: null, manual: null, lastError: null }
    : { source: 'none', system: 'triclinic', spaceGroup: { hm: 'P 1', itNumber: 1 },
        fileSpaceGroup: null, symprec: DEFAULT_SYMPREC, result: null, manual: null, lastError: null };
  return c.symState;
}

/** 当前分子的对称性状态（没有就现场补，兼容旧 cube） */
export function currentSymmetry() {
  const c = store.cubes[state.molCube];
  return c ? initSymmetryState(c) : null;
}

/** 空间群号 → 表中一行；无号时返回 null */
function symRow(number) {
  const n = Number(number);
  return Number.isInteger(n) && n >= 1 && n <= 230 ? SPACE_GROUP_BY_NUMBER.get(n) : null;
}

/** 在晶系/点群约束下选一个空间群：优先保留当前编号，否则取表里第一个。 */
function pickSpaceGroup(system, pointGroup, preferredNumber) {
  let list = spaceGroupsFor({ system, pointGroup });
  if (!list.length) list = spaceGroupsFor({ system });
  if (!list.length) list = SPACE_GROUPS;
  return list.find(g => g.number === Number(preferredNumber)) || list[0];
}

/**
 * 当前实际用于显示/约束的对称性：手动覆盖优先，否则文件声明 / moyo 判定。
 * 返回值是普通对象，不直接暴露 symState 内部引用。
 */
export function currentEffectiveSymmetry(cube) {
  const c = cube || store.cubes[state.molCube];
  const sym = c ? initSymmetryState(c) : null;
  if (!sym) return null;
  if (sym.manual) {
    const row = symRow(sym.manual.spaceGroupNumber);
    return {
      system: row ? row.system : sym.manual.system,
      pointGroup: row ? row.pointGroup : sym.manual.pointGroup,
      spaceGroupNumber: row ? row.number : sym.manual.spaceGroupNumber,
      hm: row ? row.hm : sym.manual.hm,
      bravais: row ? row.bravais : null,
      stdBasis: sym.result && sym.result.stdBasis ? sym.result.stdBasis : null,
      operations: null, wyckoffs: [], settingNumber: null,
      manual: true, locked: !!sym.manual.locked,
    };
  }
  const r = sym.result;
  // 文件声明取**当前** c.spaceGroup：用户改晶胞后显式清掉声明时必须立即失效，
  // 不能继续用缓存的 sym.fileSpaceGroup 把 k-path 锁在旧格型上。
  const liveFile = !r && !sym.manual;
  const sg = liveFile ? (c.spaceGroup || c.msSymmetry || null)
    : (sym.fileSpaceGroup || sym.spaceGroup || null);
  const number = r ? r.number : (sg && Number(sg.itNumber) ? Number(sg.itNumber) : null);
  const row = symRow(number);
  return {
    system: r?.crystalSystem || row?.system || (liveFile && !sg && !c.declaredSystem ? 'triclinic' : sym.system) || 'triclinic',
    pointGroup: r?.geometricCrystalClass || row?.pointGroup || null,
    spaceGroupNumber: number,
    hm: r?.hm || sg?.hm || row?.hm || 'P 1',
    bravais: r?.bravaisClass || row?.bravais || null,
    stdBasis: r?.stdBasis || null,
    operations: r?.operations ?? null,
    wyckoffs: r?.wyckoffs || [],
    settingNumber: r?.settingNumber ?? null,
    manual: false, locked: false,
  };
}

/** 锁定/手动覆盖时，把当前晶胞投影到选定晶系的约束（保持朝向，不动原子）。 */
function constrainCellToSymmetry(c) {
  const m = c && c.symState && c.symState.manual;
  if (!m || !m.locked || !CRYSTAL_SYSTEMS[m.system] || c.hasCell === false) return false;
  const C = cellVectors(c);
  if (!C || cellVolume(C) < 1e-6) return false;
  const snapped = snapCellToSystem(C, m.system);
  if (!snapped) return false;
  const delta = Math.max(...snapped.C.flatMap((v, i) => v.map((x, j) => Math.abs(x - C[i][j]))));
  if (delta < 1e-7) return false;
  setCubeCell(snapped.C, c, { ignoreSymmetryLock: true, reason: `按锁定晶系「${CRYSTAL_SYSTEMS[m.system].zh}」约束` });
  return true;
}

/**
 * 手动覆盖晶系/点群/空间群。三者互相约束：
 *   · 给空间群号 → 由表推出晶系+点群；
 *   · 给点群 → 由表推出晶系，并在该点群内选空间群；
 *   · 只给晶系 → 在该晶系内选空间群（优先保留原编号）。
 * locked=true 时保护覆盖值，并把当前晶胞投影到该晶系约束。
 */
export function setSymmetryOverride(patch = {}) {
  const c = store.cubes[state.molCube];
  if (!c) return false;
  const sym = initSymmetryState(c);
  const cur = currentEffectiveSymmetry(c);
  let row = null;
  if (patch.spaceGroupNumber != null) row = symRow(patch.spaceGroupNumber);
  if (!row) {
    let system = patch.system || cur.system || 'triclinic';
    let pg = patch.pointGroup || null;
    if (!pg && system === cur.system) pg = cur.pointGroup;
    if (pg) system = pointGroupSystem(pg) || system;
    row = pickSpaceGroup(system, pg, cur.spaceGroupNumber);
  }
  const locked = patch.locked == null ? !!(sym.manual && sym.manual.locked) : !!patch.locked;
  sym.manual = {
    system: row.system, pointGroup: row.pointGroup,
    spaceGroupNumber: row.number, hm: row.hm, locked,
  };
  if (locked) constrainCellToSymmetry(c);
  hooks.refreshCrystalUI();
  hooks.refreshBZUI();
  status(`对称性手动覆盖：${CRYSTAL_SYSTEMS[row.system].zh} · 点群 ${row.pointGroup} · `
    + `No.${row.number} ${row.hm}${locked ? '（已锁定，晶胞编辑受该晶系约束）' : ''}`);
  return true;
}

/** 锁定开关：没有手动覆盖时，先把当前显示值固化成手动值再锁。 */
export function setSymmetryLock(locked) {
  const c = store.cubes[state.molCube];
  if (!c) return false;
  const sym = initSymmetryState(c);
  if (!sym.manual) {
    const cur = currentEffectiveSymmetry(c);
    const row = symRow(cur.spaceGroupNumber) || pickSpaceGroup(cur.system, cur.pointGroup, cur.spaceGroupNumber);
    sym.manual = {
      system: row.system, pointGroup: row.pointGroup,
      spaceGroupNumber: row.number, hm: row.hm, locked: !!locked,
    };
  } else {
    sym.manual.locked = !!locked;
  }
  if (locked) constrainCellToSymmetry(c);
  hooks.refreshCrystalUI();
  hooks.refreshBZUI();
  status(locked
    ? `已锁定对称性：${CRYSTAL_SYSTEMS[sym.manual.system].zh} · 点群 ${sym.manual.pointGroup} · No.${sym.manual.spaceGroupNumber}；晶胞编辑按此晶系约束。`
    : '已解除对称性锁定；手动分类仍保留，可用「恢复判定结果」清除。');
  return true;
}

/** 清除手动覆盖，回到文件声明 / moyo 判定值。 */
export function clearSymmetryOverride() {
  const c = store.cubes[state.molCube];
  if (!c) return false;
  const sym = initSymmetryState(c);
  if (!sym.manual) { status('当前没有手动对称性覆盖'); return false; }
  sym.manual = null;
  hooks.refreshCrystalUI();
  hooks.refreshBZUI();
  status('已恢复为文件声明 / 结构判定结果');
  return true;
}

/**
 * 手动判定：把晶胞 + 原子送给 Worker 里的 moyo-wasm，得到空间群及晶系/格系/Bravais 等。
 * 只改对称性显示，不改原子坐标或晶胞参数。
 */
export async function determineSymmetry(opts = {}) {
  const c = store.cubes[state.molCube];
  const sym = currentSymmetry();
  if (!c || !sym || c.hasCell === false) { status('该文件没有晶胞，无法判定空间群'); return false; }
  const C = cellVectors(c);
  if (!C || cellVolume(C) < 1e-6) { status('⚠ 晶胞退化，无法判定对称性'); return false; }
  const symprec = Number(opts.symprec) > 0 ? Number(opts.symprec) : DEFAULT_SYMPREC;
  const keepManual = !!(sym.manual && sym.manual.locked);
  sym.symprec = symprec;
  sym.lastError = null;                // 新一轮判定先清掉上一次的失败记录
  status('正在用 moyo 判定对称性…');
  try {
    const result = await analyzeSymmetry({ cube: c, symprec });
    // symprec 是“请求值/迭代起点”；result.symprec 是 moyo 实际使用的值。
    result.requestedSymprec = symprec;
    sym.result = result;
    if (!keepManual) {
      sym.manual = null;             // 未锁定时，重新判定恢复为自动结果
      sym.source = 'moyo';
      sym.system = result.crystalSystem || sym.system;
      sym.spaceGroup = { hm: result.hm, itNumber: result.number };
    }
    hooks.refreshCrystalUI();
    hooks.refreshBZUI();
    // 判定成功后来源一律记为「基于结构判定」——哪怕结果恰好与文件声明相同，
    // 也不能继续冒充“基于文件”，否则用户分不清是没判还是判了。
    const same = !!(sym.fileSpaceGroup && sym.fileSpaceGroup.itNumber
      && Number(sym.fileSpaceGroup.itNumber) === result.number);
    status(keepManual
      ? `判定完成：${result.hm} (No.${result.number})，但对称性已锁定，保留手动分类与晶胞约束。`
      : `对称性判定完成：${result.hm} (No.${result.number}) · ${result.crystalSystem} · `
        + `Bravais ${result.bravaisClass || '—'} · ${result.operations} 个操作`
        + `${same ? '（与文件声明一致）' : ''}。`);
    return true;
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    // 失败必须可见：只改状态栏的话，信息区仍显示“来源：基于文件”，
    // 用户会误以为「点了判定没反应」。这里弹错误层 + 信息区持久 ⚠ 行双保险。
    sym.lastError = msg;
    hooks.refreshCrystalUI();
    const shown = (sym.spaceGroup && sym.spaceGroup.hm) || 'P 1';
    fail(`对称性判定失败：${msg}\n\n`
      + `当前仍显示文件声明（${shown}）。含重叠/无序占位的结构 spglib 无法建原胞，属数据本身限制；\n`
      + `也可调整 symprec 后重试。`);
    status(`⚠ 对称性判定失败：${msg}`);
    return false;
  }
}

// ---------------------------------------------------------------- 晶系判定与标准取向（v1.12.0）
//
// 铁律：参数编辑（ui 的 applyCellEdit）永远保持当前朝向、绝不整体旋转；
// 「摆正到标准取向」是用户显式点按钮才发生的一次性动作，且必须同步重投影原子，
// 否则晶胞转了、分子没转 → 盒子与分子分离。

/**
 * 当前晶胞的摆正目标晶系：文件声明 / moyo 判定优先，几何判定降级。
 */
function cellCrystalTarget(c, C) {
  const info = classifyCell(C);
  const cs = currentSymmetry();
  const dKey = (cs && cs.system && cs.source !== 'none' ? cs.system : null)
    || declaredSystemKey(c && (c.declaredSystem || (c.msSymmetry && c.msSymmetry.system)));
  let target = null, source = '无';
  if (dKey) { target = dKey; source = '文件声明'; }
  else if (info.system !== 'triclinic') { target = info.system; source = '几何判定'; }
  else if (info.nearestGap < 9) { target = info.nearest; source = '最接近的晶系'; }
  return { info, target, source, declared: dKey };
}

/**
 * 「摆正到标准取向」：把晶胞转到晶体学规范取向（a 沿 +x、b 在 xy 平面），
 * 并**按分数坐标不变**同步重投影全部帧的原子。这是唯一会整体旋转晶胞的动作。
 * ⚠ 旋转是绕 cube.origin 做的；恢复原值会把原子坐标一并退回。
 */
export function orientCurrentCellToStandard(cube) {
  const c = cube || store.cubes[state.molCube];
  if (!c || c.hasCell === false) { status('该文件没有晶胞，无法摆正取向'); return false; }
  const C = cellVectors(c);
  if (cellVolume(C) < 1e-6) { status('⚠ 晶胞退化，无法摆正取向'); return false; }
  // 懒帧（按需解析的大轨迹）无法在合理内存内全部旋转 → 拒绝，避免「首帧转了、其余帧没转」的错位。
  if (hasLazyFrames(c)) {
    status('⚠ 该轨迹为按需解析（帧数过多），暂不支持「摆正取向」作用于全部帧；纯查看与切换帧不受影响。');
    return false;
  }
  const { info, target, source } = cellCrystalTarget(c, C);
  const sys = target || info.system;
  // 只规范朝向，**不改 a/b/c/角度**；晶胞参数可自由编辑。
  const Cnew = standardVectors(C);
  if (!Cnew || cellVolume(Cnew) < 1e-6) { status('⚠ 无法生成标准取向晶胞（数据未改动）'); return false; }
  const delta = orientationDelta(C, Cnew);
  backupCell(c);                                   // 必须在动原子之前备份原始坐标
  const origin = c.origin || [0, 0, 0];
  let n = 0;
  for (const list of uniqueAtomLists(c)) {
    const moved = reprojectAtoms(list, C, Cnew, origin);
    for (let i = 0; i < list.length; i++) list[i].xyz = moved[i].xyz;   // 就地改，保住所有引用
    n += list.length;
  }
  setCubeCell(Cnew, c, { ignoreSymmetryLock: true });
  status(`已把「${c.name}」摆正到${CRYSTAL_SYSTEMS[sys].zh}的标准取向（来源：${source}；a 沿 +x、b 在 xy 平面）；` +
         `整体旋转 ${delta.toFixed(2)}°，同步重投影 ${n} 个原子坐标（含全部帧）。` +
         `只改朝向，a/b/c/角度保持原值；` +
         `可用「↺ 恢复文件原值」一并退回。`);
  return true;
}

/** 晶胞变了之后的统一重建动作（分子 + 盒子 + 用到该文件的等值面） */
function rebuildAfterCellChange(idx) {
  buildMolecule();                        // 内部会重建晶胞盒子；周期镜像也按新向量平移
  for (const e of store.isos) {
    if (e.cubeIdx !== idx && e.colorCubeIdx !== idx) continue;
    // 「跨边界补边」依赖晶胞 → 必须重跑 marching cubes；只是镜像平移 → 重新摆一遍克隆即可
    if (isoNeedsWrap(e)) rebuildIsoNow(e);
    else applyIsoPeriodic(e);
  }
  hooks.refreshMolPeriodicUI();           // 周期性显示 / 盒子控件的可用性可能变了
  hooks.refreshCellUI();
  hooks.refreshBZUI();                    // 晶胞变了 → BZ / k-path 必须整个重算（不能复用旧倒格矢）
  emit(EV.STRUCTURE_CHANGED, { cell: true });
}

// ---------------------------------------------------------------- 倒空间 / k-path（v1.13.0）
//
// 这里是 **app 层唯一的规划入口**：geom/kpath.js 是纯函数（不知道 store/state），
// view/reciprocal_view.js 只按 plan 画几何。界面（gui.js）与调试句柄都走 currentKPath()，
// 保证「画面上的 BZ / 高分点」与「导出的 KPOINTS」永远是同一份计算结果。
//
// 晶胞被改动后由 hooks.refreshBZUI() 统一重算 + 重画（挂在 refreshCellUI 的末尾），
// 切子窗口时 panes.setActive() 也会显式刷一次 —— 这些状态都是 per-pane 的。

/**
 * 当前「分子来源」的 k-path 规划（含第一布里渊区几何）。
 * @param {{lattice?:string, nPoints?:number, dim?:'2d'|'3d', layer?:object}} [opts] 覆盖 per-pane 的界面选项（调试/导出用）；layer 可传入已算好的 detectLayer 结果避免重复扫描原子
 * @returns {object|null} 无有效晶胞时 null
 */
export function currentKPath(opts = {}) {
  const c = store.cubes[state.molCube];
  if (!c || c.hasCell === false) return null;
  const C = cellVectors(c);
  if (cellVolume(C) < 1e-6) return null;
  // 手动覆盖优先，其次 moyo 判定，最后才用**当前** c.spaceGroup/msSymmetry。
  // 不能直接用 sym.fileSpaceGroup 缓存：用户改晶胞后可显式清掉 c.spaceGroup，
  // 此时旧声明应失效并回落几何判定（regress_bz_kpath 的 F→tP 用例）。
  const sym = currentSymmetry();
  const eff = currentEffectiveSymmetry(c);
  const meta = (eff && eff.manual)
    ? { hm: eff.hm, centering: eff.bravais, bravaisClass: eff.bravais, system: eff.system,
        stdCell: eff.stdBasis || null }
    : (sym && sym.source === 'moyo' && sym.result)
      ? { hm: sym.result.hm, centering: sym.result.bravaisClass,
          bravaisClass: sym.result.bravaisClass, system: sym.result.crystalSystem,
          number: sym.result.number, stdCell: sym.result.stdBasis || null }
      : (c.spaceGroup || c.msSymmetry || null);
  const layer = opts.layer || detectLayer(C, c.atoms, { origin: c.origin });
  // 二维结构由开关决定按二维还是三维；三维结构恒按三维（开关在 UI 里隐藏）。
  const want2D = opts.dim ? opts.dim === '2d' : (layer.is2D && state.bzDimMode !== '3d');
  if (want2D && layer.is2D) {
    const p2 = planKPath2D(C, { name: c.name, nPoints: opts.nPoints || state.kPoints || 20 });
    if (p2) { p2.dim = '2d'; p2.layer = layer; return p2; }
  }
  const p = planKPath(C, {
    lattice: opts.lattice || state.kLattice || 'auto',
    meta,
    name: c.name,
    nPoints: opts.nPoints || state.kPoints || 20,
  });
  if (p) {
    p.dim = '3d';
    p.layer = layer;
    if (want2D && !layer.is2D) p.warnings.push('选择了二维模式，但未检测到足够的 c 轴真空层；已按三维生成。');
  }
  return p;
}

/**
 * 载入/切换分子时按维度设置 k-path 生成方式（三维恒 HPKOT；二维按二维 Bravais），
 * 并给出二维层状结构的状态栏提示。显示开关 showBZ 与维度无关：三维/二维都默认关，
 * 由用户点「显示倒空间与k-path」打开浮动小窗。
 *
 * 返回提示文本，由调用方在 rebuildAll 之后打（否则会被 buildMolecule 的状态栏刷新盖掉）。
 */
function applyBZDisplayForMolecule(c, announce = true) {
  if (!c || c.hasCell === false) return null;
  const C = cellVectors(c);
  if (!C) return null;
  const layer = detectLayer(C, c.atoms, { origin: c.origin });
  if (layer.is2D) {
    state.bzDimMode = '2d';             // 二维结构默认按二维生成 k-path（开关可切到三维）
    if (!announce) return null;
    const gap = Number.isFinite(layer.vacuum) ? `（c 轴真空 ${layer.vacuum.toFixed(1)} Å）` : '';
    return `当前结构为二维层状结构${gap}；倒空间与 k-path 按二维 Bravais 生成，默认不显示 —— `
      + `可在「倒空间」面板点「显示倒空间与k-path」打开浮动小窗。`;
  }
  // 三维结构恒按 HPKOT；显示开关与二维统一：都默认关（state.showBZ 不在这里改）。
  return null;
}

/**
 * 导出 k-path（按钮直接调用，无 await 前置 → showSaveFilePicker 仍在用户手势的同一 task 里）。
 * @param {'vasp'|'txt'|'json'} fmt
 * @returns {boolean} 是否发起保存
 */
export function exportKPath(fmt = 'vasp') {
  const plan = currentKPath();
  if (!plan || !plan.valid) { status('当前文件没有有效晶胞，无法规划 k-path'); return false; }
  const c = store.cubes[state.molCube];
  const base = (c.name || 'structure').replace(/\.[^.]+$/, '');
  let text, name, mime;
  if (fmt === 'vasp') {
    text = kpathVASP(plan, state.kPoints); name = base + '_KPOINTS';
  } else if (fmt === 'json') {
    text = kpathJSON(plan); name = base + '_kpath.json'; mime = 'application/json;charset=utf-8';
  } else {
    text = kpathText(plan); name = base + '_kpath.txt';
  }
  saveText(text, name, mime).catch(e => fail('导出 k-path 失败：' + e.message));
  const kind = fmt === 'vasp' ? 'VASP KPOINTS（Line-mode / reciprocal）' : fmt === 'json' ? 'JSON（含 BZ 网格与全部点）' : 'k 点清单';
  status(`已导出 ${kind}：${plan.latticeLabel}，${plan.segments.length} 条线段，路径 ${plan.pathString}`
    + (plan.warnings.length ? `　⚠ ${plan.warnings[0]}` : ''));
  return true;
}

// ---------------------------------------------------------------- 多帧 / 轨迹（v1.11.0）
//
// 帧序数**从 0 起记**，按子窗口存（pane.disp.frameIndex）→ 分屏时各窗可以停在不同帧对比。
// 帧只换**原子坐标**：晶胞与体数据都不跟着变 —— 所以换帧
//   · 不重建等值面（体数据与帧无关）；
//   · **不重新取景**（否则每按一次「下一帧」视角就跳一下，轨迹根本没法看）。

/**
 * 跳到第 i 帧（越界自动夹到 [0, N-1]）。
 * @param {number} i 目标帧（0 起；-1 → 0，N → N-1）
 * @param {{wrap?:boolean}} [opts] wrap=true 时越界从另一端绕回（播放用，让轨迹能循环）
 * @returns {number} 实际落到的帧序数；单帧文件返回 0 且不重建
 */
export function gotoFrame(i, opts) {
  const c = store.cubes[state.molCube];
  const n = frameCount(c);
  if (n <= 1) return 0;                       // 单帧文件：这个动作没有意义，也不该刷状态栏
  let fi = clampFrame(c, i);
  const raw = Math.round(Number(i) || 0);
  if (opts && opts.wrap && (raw < 0 || raw > n - 1)) {
    fi = raw < 0 ? n - 1 : 0;                 // 越界绕回（滑块不会越界，但「◀/▶」会）
  }
  if (fi === clampFrame(c, state.frameIndex) && !(opts && opts.force)) {
    state.frameIndex = fi;                    // 帧没变也把 disp 同步一下（换窗后首次）
    hooks.refreshFrameUI();
    return fi;
  }
  state.frameIndex = fi;
  if (!updateMoleculeFrame(c, opts)) buildMolecule();   // 能增量就只改坐标，不能则全量重建
  hooks.refreshFrameUI();
  emit(EV.STRUCTURE_CHANGED, { frame: fi });
  return fi;
}

/**
 * 给**指定分子**（不一定是活动分子）换帧，不改当前选中的分子来源。
 * 播放定时器在后台给另一个分子步进时走这里；帧号写在那分子自己的 disp 上。
 */
export function gotoFrameForCube(cube, i, opts = {}) {
  const pane = session.active;
  if (!pane || !cube) return 0;
  const disp = pane.molDisp && pane.molDisp.get(cube);
  // 分子不在当前子窗口（用户切走了）：不改任何东西。
  // 否则会拿活动窗口的 molDisp 去改别的窗口的分子，或静默失效。
  if (!disp) return 0;
  const n = frameCount(cube);
  if (n <= 1) return 0;
  let fi = clampFrame(cube, i);
  const raw = Math.round(Number(i) || 0);
  if (opts.wrap && (raw < 0 || raw > n - 1)) fi = raw < 0 ? n - 1 : 0;
  const changed = fi !== disp.frameIndex || !!opts.force;
  disp.frameIndex = fi;
  if (changed) {
    if (!updateMoleculeFrame(cube, opts)) buildMolecule();  // 只改目标分子；拓扑变了才全量重建
    emit(EV.STRUCTURE_CHANGED, { frame: fi, cube: cube.name });
  }
  if (cube === store.cubes[state.molCube]) hooks.refreshFrameUI();
  return fi;
}

/**
 * 切换当前子窗口里的「分子来源」（v1.15.0：这是分子选择选项卡）。
 *
 * 每个 cube 都有自己的分子级 disp（显示模式 / 周期 / 帧 / 晶胞盒），切换时只是把
 * `pane.molCube` 指过去，所有 `state.X` 访问器自动落到新分子的那一份；
 * 所有分子仍然同时显示（渲染层按 pane.cubes 全量绘制）。
 */
export function selectMolecule(idx) {
  const pane = session.active;
  if (!pane || !store.cubes.length) return false;
  const i = Math.max(0, Math.min(store.cubes.length - 1, Math.round(Number(idx) || 0)));
  if (pane.molCube === i) {
    // lil-gui 的下拉会先写 state.molCube（= pane.molCube）再调 onChange，
    // 所以这里 `pane.molCube === i` 恒真、拿不到旧值。必须主动把「活动分子」的
    // 兼容入口重指到目标分子的视图，否则对称元素/显示开关仍作用在旧分子上。
    if (!retargetActiveMolecule(pane, i)) buildMolecule();   // 视图缺失（如重复结构未入 views）才全量重建
    const dimTip0 = applyBZDisplayForMolecule(store.cubes[i]);
    hooks.refreshMolUI(); hooks.refreshMolPeriodicUI(); hooks.refreshCellUI();
    hooks.refreshFrameUI(); hooks.refreshBZUI(); hooks.refreshTabs();
    if (dimTip0) status(dimTip0);
    return true;
  }
  pane.molCube = i;
  // 倒空间按新分子的维度决定默认显示（三维开 / 二维关+提示）；与切分子不重新取景的约定一致。
  const dimTip = applyBZDisplayForMolecule(store.cubes[i]);
  // 不再停播放：每个分子有自己的定时器，切走后它继续按自己的帧/方向/速度走。
  buildMolecule();
  hooks.refreshMolUI();
  hooks.refreshMolPeriodicUI();
  hooks.refreshCellUI();
  hooks.refreshFrameUI();
  hooks.refreshBZUI();
  hooks.refreshTabs();
  const c = store.cubes[i];
  status(dimTip
    ? `已选择分子「${c.name}」。${dimTip}`
    : `已选择分子「${c.name}」（设置已切到它的独立显示 / 周期 / 多帧 / 晶胞盒）`);
  return true;
}

/** 当前子窗口的帧数（单帧文件 = 1） */
export function currentFrameCount() { return frameCount(store.cubes[state.molCube]); }

// ---------------------------------------------------------------- 重建

/** 重建「分子 + 全部等值面 + 界面」（载入/删除文件后调用） */
export async function rebuildAll(reframe = true) {
  const targetPane = session.active;          // 异步等待期间用户可能切窗，重建必须回到目标窗口
  if (!targetPane) return;
  showBusy('重建全部…');
  await busyYield();
  if (session.active !== targetPane) setActive(targetPane);
  try {
    buildMolecule();
    for (const e of store.isos) rebuildIsoNow(e);
    hooks.refreshMolCubeDropdown();
    hooks.refreshMolUI();              // 分层控件按当前文件是否可分层显隐、尺寸控件按层锁定
    hooks.rebuildIsoGUI();
    hooks.refreshCellUI();
    hooks.refreshBZUI();
    hooks.refreshFrameUI();
    if (reframe) frameCamera();
    emit(EV.STRUCTURE_CHANGED, {});
  } catch (err) {
    console.error(err); fail('重建失败：' + err.message);
    throw err;                               // 让调用方知道入栈的文件没建成，别报「载入成功」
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
    await loadFiles(inp.files, { reframe: false, newPane: false });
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
