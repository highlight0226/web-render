// isosurface.js -- 等值面：数据模型、几何重建、材质、周期镜像
//
// 设计哲学（与 VMD 一致）：MO 与 ESP 本质是同一件事 ——「在分子基础上画等值面」，
// 区别只在着色方式：
//   MO  : 着固定色（正相位粉 / 负相位蓝）
//   ESP : 按**另一个 cube** 的数据做过渡色（BWR 等）
// 所以统一成「一个等值面列表」，每条自己选：数值来源 cube、等值面值、着色方式、材质、周期镜像。
//
// 一条等值面 e 的关键字段：
//   cubeIdx        数值来源（抽等值面的 cube 下标）
//   iso            等值面值（负值 = 负相位波瓣）
//   colorMode      'fixed' 固定色 | 'data' 按格点数据着色
//   colorCubeIdx   数据着色时的着色来源 cube 下标
//   ramp / lo / hi 色标与值域（autoRange=true 时取表面值的 p25/p75）
//   matPreset + opacity/roughness/reflect/metalness  材质
//   periodic       每轴镜像数（xLo..zHi）
//   mesh / vals / info / _wrap / periodicClones     运行时对象（不要在别处缓存这些引用）

import * as THREE from 'three';
import { state, RAMPS, ISO_PRESETS, isoPresetValues, PERIODIC_CAP_ISO } from '../app/state.js';
import { store, nextIsoId, firstGridCube } from '../app/store.js';
import { session } from '../app/session.js';
import { status, showBusy, hideBusy, busyYield } from '../app/status.js';
import { hooks } from '../app/hooks.js';
import { emit, EV } from '../app/bus.js';
import { S } from './scene.js';
import { col, hexToRgb } from './color.js';
import { buildIso, applyVertexColors, percentile } from '../geom/iso_builder.js';
import { cellVectors, periodicShift, planPeriodic } from '../geom/cell.js';
import { frameCamera } from './camera.js';

/** 新建等值面记录（不建 mesh，需再调 rebuildIso） */
export function newIso(o = {}) {
  const e = {
    id: nextIsoId(),
    cubeIdx: o.cubeIdx !== undefined ? o.cubeIdx : 0,
    iso: o.iso !== undefined ? o.iso : 0.05,
    visible: true,
    colorMode: o.colorMode || 'fixed',
    color: o.color || '#ff80bf',
    colorCubeIdx: o.colorCubeIdx !== undefined ? o.colorCubeIdx : 0,
    rampName: o.rampName || 'bwr',
    ramp: (RAMPS[o.rampName || 'bwr'] || RAMPS.bwr).c,
    lo: 0, hi: 1, autoRange: true,
    matPreset: ISO_PRESETS[o.matPreset] ? o.matPreset : 'light',
    ...isoPresetValues(o.matPreset || 'light'),
    mesh: null, vals: null, info: null,
    pane: session.active,        // 创建它的子窗口：异步重建时不能挂到后来切换的活动窗
    // ---- 界面相关（由 ui/gui.js 填充；这里置空是为了字段齐全、便于序列化）----
    folder: null, loCtrl: null, hiCtrl: null, isoCtrl: null,
    periodic: { xLo: 0, xHi: 0, yLo: 0, yHi: 0, zLo: 0, zHi: 0 },
    periodicClones: [],   // 周期镜像克隆（共享主网格几何/材质，仅平移）
    _wrap: false,         // 几何是否已按周期补边（用于判断要不要重跑 MC）
  };
  return e;
}

/** 等值面所属子窗口的 group；旧数据没有 pane 字段时回退到当前 S.root */
function isoGroup(e) { return (e && e.pane && e.pane.group) ? e.pane.group : S.root; }

/** 数据着色时材质基色必须是白色（顶点色才是真正的颜色） */
const isTint = (e) => e.colorMode === 'data';

/**
 * 丢弃等值面网格并释放其 GPU 资源。
 * ⚠ 必须同时 dispose **材质**：主网格与周期镜像共享同一个材质，只在这里释放一次；
 *   此前只 dispose geometry，每次改阈值/来源都会新建材质而不回收 → GPU 内存持续增长。
 */
function dropMesh(mesh, e) {
  if (!mesh) return;
  if (mesh.geometry) mesh.geometry.dispose();
  if (mesh.material) mesh.material.dispose();
  isoGroup(e).remove(mesh);
}

/** 按 e 的材质字段造材质（预设只负责填字段，之后可逐项微调） */
export function makeIsoMat(e) {
  const color = isTint(e) ? new THREE.Color(0xffffff) : col(hexToRgb(e.color));
  const m = new THREE.MeshPhysicalMaterial({
    color,
    vertexColors: isTint(e),
    transparent: true,
    opacity: e.opacity,
    roughness: e.roughness,
    metalness: e.metalness,
    side: THREE.DoubleSide,     // 双面 + three 会自动翻转背面法线，避免相位面明暗异常
    depthWrite: false,
    ior: e.ior ?? 1.45,
    clearcoat: e.clearcoat ?? 0,
    clearcoatRoughness: e.clearcoatRoughness ?? 0.1,
    envMapIntensity: e.reflect * 1.5 * state.envI,
  });
  if ('specularIntensity' in m) m.specularIntensity = e.reflect;
  m.transmission = e.transmission || 0;
  if (m.transmission > 0) m.thickness = e.thickness;
  // 自发光只对固定色等值面有意义：数据着色时 emissive 会盖掉色标，故强制关掉
  const emis = (!isTint(e) && e.emissive > 0) ? e.emissive : 0;
  m.emissiveIntensity = emis;
  if (emis > 0) m.emissive.copy(color); else m.emissive.setRGB(0, 0, 0);
  m.userData.envBase = e.reflect * 1.5;
  return m;
}

/** 切材质预设：整体覆盖材质字段并刷新材质（给 GUI 与回归脚本共用） */
export function applyIsoPreset(e, name) {
  if (!e) return false;
  const key = ISO_PRESETS[name] ? name : 'light';
  e.matPreset = key;
  Object.assign(e, isoPresetValues(key));
  if (e.mesh) refreshIsoMat(e);
  return true;
}

/** 换材质（改颜色/透明度/预设后调用）。⚠ 周期镜像是独立 Mesh、只共享 geometry，
 *  换材质时必须一起赋给它们，否则主网格与镜像颜色/透明度不一致（旧材质还会被 dispose）。 */
export function refreshIsoMat(e) {
  if (!e.mesh) return;
  const old = e.mesh.material;
  const m = makeIsoMat(e);
  e.mesh.material = m;
  if (e.periodicClones) for (const c of e.periodicClones) c.material = m;
  if (old) old.dispose();
}

/** 带「等候指示」的重建（界面按钮走这个；批量重建请用 rebuildAll 包一层） */
export function rebuildIso(e) {
  showBusy('构建等值面…');
  return busyYield().then(() => {
    try { rebuildIsoNow(e); }
    catch (err) { console.error(err); status('等值面构建失败：' + err.message); }
    finally { hideBusy(); }
  });
}

/** 移除等值面的周期镜像克隆（共享主网格的几何/材质，故只从场景移除、不释放资源） */
export function removeIsoClones(e) {
  if (!e.periodicClones) e.periodicClones = [];
  for (const m of e.periodicClones) isoGroup(e).remove(m);
  e.periodicClones = [];
}

/** 依据 e.periodic 为等值面主网格追加周期平移克隆：与主网格共享同一 geometry/material，仅按晶格平移 */
export function applyIsoPeriodic(e) {
  removeIsoClones(e);
  if (!e.mesh) return;
  // 防状态不同步：几何该补边却没补（例如 e.periodic 被别处直接改过）→ 先重建，
  // 否则镜像之间会差一个体素、在边界透出背景形成白缝
  if (isoNeedsWrap(e) !== !!e._wrap) { rebuildIso(e); return; }
  const src = store.cubes[e.cubeIdx];
  if (!src) return;
  const plan = planPeriodic(e.periodic, PERIODIC_CAP_ISO);
  if (plan.x[2] * plan.y[2] * plan.z[2] <= 1) return;   // 无周期 → 仅主网格
  const cell = cellVectors(src);        // 完整晶胞向量（不是格点步长）
  for (let n0 = plan.x[0]; n0 <= plan.x[1]; n0++)
    for (let n1 = plan.y[0]; n1 <= plan.y[1]; n1++)
      for (let n2 = plan.z[0]; n2 <= plan.z[1]; n2++) {
        if (n0 === 0 && n1 === 0 && n2 === 0) continue;   // 主网格本身即 (0,0,0)
        const sh = periodicShift(cell, n0, n1, n2);
        const m = new THREE.Mesh(e.mesh.geometry, e.mesh.material);   // 共享几何/材质
        m.position.set(sh[0], sh[1], sh[2]);
        m.renderOrder = 2;
        m.visible = e.visible;
        isoGroup(e).add(m);
        e.periodicClones.push(m);
      }
  status(`等值面 #${e.id}：追加 ${e.periodicClones.length} 个周期镜像（与主网格对齐）`);
}

/** 该等值面是否需要「周期补边」（任一轴有非零镜像，且来源带晶胞） */
export function isoNeedsWrap(e) {
  const src = store.cubes[e.cubeIdx];
  if (!src || src.hasCell === false) return false;
  const p = e.periodic || {};
  return !!(p.xLo || p.xHi || p.yLo || p.yHi || p.zLo || p.zHi);
}

/** 同步执行 marching-cubes 构建（无等候指示；由 rebuildIso / actions.rebuildAll 包好 busy 后调用） */
export function rebuildIsoNow(e) {
  const src = store.cubes[e.cubeIdx];
  if (!src) return;
  if (src.hasGrid === false) {                 // 纯分子文件：没有体数据，抽不出等值面
    e.info = null; e.vals = null;
    removeIsoClones(e);
    dropMesh(e.mesh, e); e.mesh = null;
    status(`等值面 #${e.id}：数值来源「${src.name}」是纯分子文件，没有格点数据，无法绘制等值面（请改选含体数据的文件）`);
    emit(EV.ISO_CHANGED, { iso: e });
    return;
  }
  const cc = e.colorMode === 'data' ? store.cubes[e.colorCubeIdx] : null;
  // 开周期性镜像时给网格补一圈幽灵层（闭合一个完整晶胞），否则镜像之间在边界会留一道缝
  const wrap = isoNeedsWrap(e);
  const { geometry, info } = buildIso(src, e.iso, {
    colorCube: cc,
    lo: e.autoRange ? undefined : e.lo,
    hi: e.autoRange ? undefined : e.hi,
    ramp: e.ramp, autoRange: e.autoRange, wrap,
  });
  e._wrap = wrap;
  if (e.mesh) {
    removeIsoClones(e);              // 先移除镜像克隆（共享 geometry/材质），再释放主网格
    dropMesh(e.mesh, e);
    e.mesh = null;
  }
  if (!geometry) {
    e.info = info; e.vals = null;
    status(`等值面 #${e.id}：iso=${e.iso} 下没有面（试试更小的值）`);
    emit(EV.ISO_CHANGED, { iso: e });
    return;
  }
  const m = new THREE.Mesh(geometry, makeIsoMat(e));
  m.renderOrder = 2;                 // 透明壳层最后画
  m.visible = e.visible;
  isoGroup(e).add(m);
  e.mesh = m; e.info = info; e.vals = info.vals;
  if (info.vals) { e.lo = info.lo; e.hi = info.hi; }
  applyIsoPeriodic(e);               // 依据 e.periodic 追加周期镜像（共享几何/材质，与主网格对齐）
  status(`等值面 #${e.id}：${info.ntri} 三角面 / ${info.nverts} 顶点，MC ${info.tmc.toFixed(0)}ms` +
         (info.vals ? `，值域 ${info.vmin.toFixed(4)}..${info.vmax.toFixed(4)}，lo/hi=${info.lo.toFixed(4)}/${info.hi.toFixed(4)}` : '') +
         (e.periodicClones.length ? `（含 ${e.periodicClones.length} 个周期镜像）` : ''));
  emit(EV.ISO_CHANGED, { iso: e });
}

/** 只改色标/范围 → 不重跑 MC（顶点色重算） */
export function recolorIso(e) {
  if (!e.mesh || !e.vals) return;
  if (e.autoRange) { e.lo = percentile(e.vals, 0.25); e.hi = percentile(e.vals, 0.75); }
  if (e.hi - e.lo < 1e-12) {
    e.hi = e.lo + 1e-12;
    if (hooks.refreshRangeUI) hooks.refreshRangeUI(e);   // lo>hi 被夹紧后输入框必须回写，否则色标显示错位
  }
  applyVertexColors(e.mesh.geometry, e.vals, e.lo, e.hi, e.ramp);
  status(`等值面 #${e.id} 重着色 lo=${e.lo.toFixed(4)} hi=${e.hi.toFixed(4)}`);
  emit(EV.ISO_CHANGED, { iso: e });
}

/** 恢复自动范围（p25/p75）并重着色；没有采样值就重建 */
export function autoRangeIso(e) {
  e.autoRange = true;
  if (e.vals) {
    e.lo = percentile(e.vals, 0.25); e.hi = percentile(e.vals, 0.75);
    recolorIso(e);
    hooks.refreshRangeUI(e);
  } else rebuildIso(e);
}

/** 释放一条等值面的全部资源（不动 store.isos 数组本身；folder 由 UI 侧销毁） */
export function disposeIso(e) {
  removeIsoClones(e);
  dropMesh(e.mesh, e); e.mesh = null;
  if (e.folder) { e.folder.destroy(); e.folder = null; }
}

/** 从列表移除一条等值面并重新取景 */
export function removeIso(e) {
  const i = store.isos.indexOf(e);
  if (i >= 0) store.isos.splice(i, 1);
  disposeIso(e);
  emit(EV.ISO_REMOVED, { iso: e });
  frameCamera();
}

// ---------------------------------------------------------------- 快捷创建
/** 等值面必须有体数据来源；没有可用格点文件时给出提示并返回 -1 */
export function requireGridSource() {
  const i = firstGridCube();
  if (i < 0) {
    status('当前没有含格点数据（体数据）的文件，不能添加等值面；纯分子文件（xyz/pdb/mol2/mol/cif/crd/poscar）只有原子坐标。');
    return -1;
  }
  // 当前「分子来源」若是纯分子文件，则退回到第一个有格点的文件（否则等值面会建在无体数据的来源上）
  const cur = store.cubes[state.molCube];
  if (cur && cur.hasGrid !== false) return state.molCube;
  return i;
}

/** 添加一条普通等值面（iso=0.05） */
export function addIso() {
  const ci = requireGridSource(); if (ci < 0) return;
  const e = newIso({ cubeIdx: ci, iso: 0.05 });
  store.isos.push(e);
  hooks.makeIsoFolder(e);
  emit(EV.ISO_ADDED, { iso: e });
  return rebuildIso(e).then(() => frameCamera());   // 必须等几何建成再取景，否则新面不入画
}

/** 添加 MO 双相位（+v 粉 / −v 蓝），LUMO 用更小的默认值 */
export function addMODual() {
  const ci = requireGridSource(); if (ci < 0) return;
  const c = store.cubes[ci];
  const up = c ? c.name.toUpperCase() : '';
  const v = up.includes('LUMO') ? 0.014 : 0.035;
  const a = newIso({ cubeIdx: ci, iso: v, color: '#ff80bf' });
  const b = newIso({ cubeIdx: ci, iso: -v, color: '#0000ff' });
  store.isos.push(a, b);
  hooks.makeIsoFolder(a); hooks.makeIsoFolder(b);
  emit(EV.ISO_ADDED, { iso: a }); emit(EV.ISO_ADDED, { iso: b });
  return Promise.all([rebuildIso(a), rebuildIso(b)]).then(() => frameCamera());
}

/** 添加 ESP 表面（ρ=0.001；若能配对到 _totesp 就直接按数据着色） */
export function addESP() {
  const di = store.cubes.findIndex(c => (c.hasGrid !== false) && c.name.toUpperCase().includes('_DENSITY'));
  let e;
  if (di >= 0) {
    const st = store.cubes[di].name.replace(/\.(cub|cube)$/i, '').replace(/_density$/, '');
    const ti = store.cubes.findIndex(x => x.name.toUpperCase().includes('_TOTESP') &&
      x.name.replace(/\.(cub|cube)$/i, '').replace(/_totesp$/, '') === st);
    e = ti >= 0
      ? newIso({ cubeIdx: di, iso: 0.001, colorMode: 'data', colorCubeIdx: ti })
      : newIso({ cubeIdx: di, iso: 0.001, colorMode: 'fixed', color: '#8fd0ff' });
  } else {
    const ci = requireGridSource(); if (ci < 0) return;
    e = newIso({ cubeIdx: ci, iso: 0.001, colorMode: 'fixed', color: '#8fd0ff' });
  }
  store.isos.push(e);
  hooks.makeIsoFolder(e);
  emit(EV.ISO_ADDED, { iso: e });
  return rebuildIso(e).then(() => frameCamera());
}
