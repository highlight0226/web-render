// molecule.js -- 分子结构渲染（球棍 / CPK / 棍 / 线）与原子材质
//
// 数据来源：store.cubes[state.molCube]（cube 结构，含 atoms/hasCell）——**当前子窗口**的文件。
// 元素属性（颜色 / 球半径 / vdW 半径）全部来自 io/periodic_table.js，这里只做三维化。
// 周期性：只有文件自带晶胞（hasCell !== false）才允许复制镜像；xyz/mol2/mol/crd 没有晶胞，
//        即使某分子的 molP 残留非 0 值也强制按单元显示（planUnit）。
//
// 材质策略：按元素缓存材质，**球与棍共用同一元素材质** —— 棍因此自动按两端原子着色，
//          也避免每个原子都新建一次材质（反复重建会 GPU 泄漏）。
//
// ---- v1.7.0 起 ----
// ① 每块子窗口自己一份构建状态（pane.mol），不再是模块级单例
//    —— 否则切窗口时「上一块的对象」会被当成这一块的来释放，另一块就消失了。
// ② v1.15.0：同一子窗口插入多个分子后，pane.cubes 里每个 cube 都各自渲染一份，
//    显示模式 / 周期 / 帧 / 键级 / 材质 / 晶胞盒都取自己的 disp（pane.molDisp），
//    「分子来源」只决定哪一份设置被 GUI 编辑。同坐标结构跳过，避免重影。

import * as THREE from 'three';
import { state, ATOM_LOOKS, MODE_NAMES, BOND_ORDER_MODE_NAMES, PERIODIC_CAP_MOL, molDispFor } from '../app/state.js';
import { colorOf, ballRadius, vdwOfZ, hillFormula, formulaWeight } from '../io/periodic_table.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { status } from '../app/status.js';
import { S, renderOnce } from './scene.js';
import { col } from './color.js';
import { SPHERE_GEO, CYL_GEO, SPHERE_LOW_GEO, CYL_LOW_GEO, UP_CYL } from './primitives.js';
import { cellVectors, periodicShift, planPeriodic, planUnit } from '../geom/cell.js';
import { frameAtoms, frameLabel, frameCount, clampFrame } from '../geom/frames.js';
import { wrapAtoms, wrapSummary } from '../geom/wrap.js';
import { bondCrossStubs } from '../geom/wrap_bonds.js';
import {
  bondsFor, periodicBonds, crossCellBonds, isUnitFolded, detectBonds, bondStrands, bondSegments, applyBondStyle, buildBondPerps,
} from '../geom/bonds.js';
import { applyBondOrderMode } from '../geom/bond_order.js';
import { buildCellBox, disposeCellBox } from './cell_box.js';
import { buildSymmetry } from './symmetry_view.js';

/**
 * 某个子窗口的分子层状态（molGroup 球棍 / lineGroup 线式 / atomMats 元素材质）。
 * 缺字段时**就地补**（子窗口是 view/panes.js 造的，那边已按同一形状初始化）。
 * @param {object} [pane] 默认活动子窗口
 */
export function molState(pane) {
  const p = pane || session.active;
  if (!p) return { molGroup: null, lineGroup: null, atomMats: [], views: new Map() };
  if (!p.mol) p.mol = { molGroup: null, lineGroup: null, atomMats: [], views: new Map() };
  if (!p.mol.views) p.mol.views = new Map();
  return p.mol;
}

/** 超过这个原子数就自动启用 LOD（低模几何 + 轻量材质）；GUI 可强制开/关 */
export const LOD_ATOMS = 1500;

/**
 * 按当前原子质感 + 配色方案建一个元素材质（记住 Z，便于切换配色时就地改色）。
 * simple=true（大体系 LOD）时用 MeshLambertMaterial：省掉 MeshPhysicalMaterial 的
 * clearcoat / 环境反射着色器，密集体系里肉眼差别很小，但每帧开销差好几倍。
 */
/**
 * 解析当前原子质感：自定义槽位用「草稿（预览中）」或「已保存的槽位参数」，
 * 而不是 ATOM_LOOKS.custom —— 后者只是给外部兼容读的镜像。
 */
function lookFor(disp) {
  const key = disp && disp.atomLook;
  if (key === 'custom') return state.lookDraftActive ? state.lookDraft : ATOM_LOOKS.custom;
  if (key === 'matte') return ATOM_LOOKS.plastic;     // 兼容旧会话：哑光已并入塑料
  if (key && Object.prototype.hasOwnProperty.call(state.customSlots, key)) {
    // 草稿只作用于它正在编辑的槽位；新建草稿的 atomLook 是 'custom'，不会覆盖别的已保存材质
    if (state.lookDraftActive && state.activeSlot === key) return state.lookDraft;
    const slot = state.customSlots[key];
    return (slot && slot.params) || ATOM_LOOKS.custom;
  }
  return ATOM_LOOKS[key] || ATOM_LOOKS.plastic;
}

/**
 * 把一套材质参数写到 MeshPhysicalMaterial 上（build 与就地切换共用同一套逻辑）。
 * 关键：transmission 与 alpha 半透明是两条独立通路 —— 玻璃只用前者（transmission=1、
 * opacity=1），叠加 alpha 会让球失去实心高光和清晰折射边，看起来「虚」。
 * opacity<1 只用于用户自定义材质里显式想要的半透明效果。
 */
function applyLookToMat(m, L) {
  if (m.emissive && m.color) {
    m.emissive.copy(m.color);
    m.emissiveIntensity = L.emissive || 0;
  }
  if (m.isMeshLambertMaterial) {
    if ('flatShading' in m) m.flatShading = !!L.flatShading;
    m.needsUpdate = true;
    return;
  }
  m.roughness = L.roughness;
  m.metalness = L.metalness;
  m.clearcoat = L.clearcoat;
  m.clearcoatRoughness = L.clearcoatRoughness ?? 0.08;
  if ('specularIntensity' in m) m.specularIntensity = L.specular;
  // sheen（陶土的柔和绒边）：切回其它档必须清零，否则残留会让塑料/玻璃发灰
  if ('sheen' in m) {
    m.sheen = L.sheen || 0;
    m.sheenRoughness = L.sheenRoughness ?? 0.5;
    if (m.sheen > 0 && m.sheenColor && m.color) m.sheenColor.copy(m.color);
  }
  // 玻璃档需要更强的环境反射才有「晶莹」高光；envBoost 记录基准倍率
  m.userData.envBase = L.envBoost || 1;
  m.envMapIntensity = state.envI * m.userData.envBase;
  m.transmission = L.transmission || 0;
  if (m.transmission > 0) {
    m.ior = L.ior ?? 1.45;
    m.thickness = L.thickness ?? 0.8;
  }
  const op = (L.opacity != null && L.opacity < 1) ? L.opacity : 1;
  m.opacity = op;
  m.transparent = op < 1;
  m.needsUpdate = true;
}

function makeAtomMat(Z, bag, simple, disp) {
  const color = col(colorOf(Z, disp.atomColor));
  const L = lookFor(disp);
  let m;
  if (simple || L.lambert) {
    m = new THREE.MeshLambertMaterial({ color });
    if (simple) m.userData.simple = true;
    applyLookToMat(m, L);          // 塑料=0 自发光；陶土=0.06 + flatShading
  } else {
    m = new THREE.MeshPhysicalMaterial({
      color,
      roughness: L.roughness, metalness: L.metalness,
      clearcoat: L.clearcoat, clearcoatRoughness: L.clearcoatRoughness ?? 0.08,
      envMapIntensity: state.envI * (L.envBoost || 1),
    });
    applyLookToMat(m, L);
  }
  m.userData.Z = Z;
  bag.push(m);
  return m;
}

/**
 * 塑料档用 MeshLambertMaterial（纯漫反射），其它档是 MeshPhysicalMaterial。
 * 不重建几何：按旧材质逐个换网格上的 material 引用，并同步 view.mats。
 * LOD（userData.simple）本来就是 Lambert，保持不动。
 */
function ensureMaterialClass(view, wantLambert, st) {
  const mats = view.mats || [];
  if (!mats.length || mats.some(m => m.userData.simple)) return;
  const isLambert = !!mats[0].isMeshLambertMaterial;
  if (isLambert === wantLambert) return;
  const swap = new Map();
  for (const old of mats) {
    let next;
    if (wantLambert) {
      next = new THREE.MeshLambertMaterial({ color: old.color.clone() });
    } else {
      next = new THREE.MeshPhysicalMaterial({ color: old.color.clone() });
    }
    next.userData.Z = old.userData.Z;
    swap.set(old, next);
  }
  for (const g of [view.group, view.lineGroup]) {
    if (!g) continue;
    g.traverse(o => {
      if (!o.isMesh) return;
      const next = swap.get(o.material);
      if (next) o.material = next;
    });
  }
  for (let i = 0; i < mats.length; i++) {
    const old = mats[i], next = swap.get(old);
    view.mats[i] = next;
    // st.atomMats 是环境反射/释放用的另一份引用，必须一起换；否则新材质泄漏、旧材质被重复 dispose
    if (st && st.atomMats) {
      const k = st.atomMats.indexOf(old);
      if (k >= 0) st.atomMats[k] = next;
    }
  }
  for (const old of swap.keys()) old.dispose();
}

/**
 * 陶土档用低模几何（球 8×6 / 圆柱 8 段）配合 flatShading 做陶坯切面；
 * 只换 InstancedMesh 的 geometry 引用，共享几何不 dispose。LOD 体系本来就是低模，跳过。
 */
function ensureGeometryLevel(view, wantLow) {
  const mats = view.mats || [];
  if (!mats.length || mats.some(m => m.userData.simple)) return;
  const map = wantLow
    ? [[SPHERE_GEO, SPHERE_LOW_GEO], [CYL_GEO, CYL_LOW_GEO]]
    : [[SPHERE_LOW_GEO, SPHERE_GEO], [CYL_LOW_GEO, CYL_GEO]];
  for (const g of [view.group, view.lineGroup]) {
    if (!g) continue;
    g.traverse(o => {
      if (!o.isMesh || !o.geometry) return;
      for (const [from, to] of map) if (o.geometry === from) { o.geometry = to; break; }
    });
  }
}

/** 切换原子质感（不重建几何，只改现有材质参数）——每个分子按**自己的** atomLook 改 */
export function updateAtomLook() {
  for (const p of session.panes) {
    const st = molState(p);
    for (const [cube, view] of st.views) {
      const L = lookFor(molDispFor(p, cube));
      ensureMaterialClass(view, !!L.lambert, st);
      ensureGeometryLevel(view, !!L.lowGeo);
      for (const m of (view.mats || [])) {
        if (m.userData.simple) continue;        // LOD 的 Lambert 材质没有这些参数
        applyLookToMat(m, L);
      }
    }
  }
}

/**
 * 切换原子配色（VMD / CPK）——每个子窗口按**自己的** atomColor 改。
 * 球与棍是材质着色 → 就地改 color，不用重建几何；
 * 线式是顶点色（烘进 BufferGeometry）→ 调用方需重建分子（见 ui/gui.js）。
 */
export function updateAtomColor() {
  for (const p of session.panes) {
    const st = molState(p);
    for (const [cube, view] of st.views) {
      const ac = molDispFor(p, cube).atomColor;
      for (const m of (view.mats || [])) {
        m.color.copy(col(colorOf(m.userData.Z, ac)));
        // 荧光档的 emissive 也按元素色更新，否则切换 VMD/CPK 后仍残留旧色。
        if (m.emissive && m.emissiveIntensity > 0) m.emissive.copy(m.color);
        m.needsUpdate = true;
      }
    }
  }
}

/**
 * 释放某个子窗口上一轮构建的对象与材质（几何是共享的 SPHERE_GEO/CYL_GEO，不能 dispose）。
 * @param {object} [pane] 默认活动子窗口
 */
export function disposeMolecule(pane) {
  const p = pane || session.active;
  const st = molState(p);
  const grp = p ? p.group : S.root;
  const dropGroup = g => {
    if (!g) return;
    g.traverse(o => { if (o.isInstancedMesh && typeof o.dispose === 'function') o.dispose(); });
    grp.remove(g);
  };
  // v1.15.0：同一子窗口里有多个分子 → 每个分子一组，全部释放
  const legacyMol = st.molGroup, legacyLine = st.lineGroup;
  const inViews = v => v.group === legacyMol || v.lineGroup === legacyLine;
  const hadLegacy = [...st.views.values()].some(inViews);
  for (const view of st.views.values()) {
    dropGroup(view.group);
    if (view.lineGroup) {
      if (view.lineGroup.geometry) view.lineGroup.geometry.dispose();
      if (view.lineGroup.material) view.lineGroup.material.dispose();
      grp.remove(view.lineGroup);
    }
  }
  st.views.clear();
  if (legacyMol && !hadLegacy) dropGroup(legacyMol);
  if (legacyLine && !hadLegacy) {
    if (legacyLine.geometry) legacyLine.geometry.dispose();
    if (legacyLine.material) legacyLine.material.dispose();
    grp.remove(legacyLine);
  }
  st.molGroup = null; st.lineGroup = null;
  for (const m of st.atomMats) m.dispose();
  st.atomMats = [];
}

/** 取某个文件的「显式键」描述（给 bondsFor 用）；没有就 null（退回距离判据） */
function explicitOf(cube, nat) {
  return (cube && cube.bonds && cube.bonds.length) ? { bonds: cube.bonds, nat } : null;
}

/** 两套原子坐标是否「同一套」（元素相同、坐标逐个在 1e-4 Å 内一致） */
function sameAtoms(a, b) {
  if (!a || !b || a.length !== b.length || !a.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].Z !== b[i].Z) return false;
    const p = a[i].xyz, q = b[i].xyz;
    if (Math.abs(p[0] - q[0]) > 1e-4 || Math.abs(p[1] - q[1]) > 1e-4 || Math.abs(p[2] - q[2]) > 1e-4) return false;
  }
  return true;
}

// ---------------------------------------------------------------- 实例化渲染（v1.14.0）
//
// ⚠ 性能铁律：以前每个球 / 每半根键都是**一个独立 Mesh**。System_27.xtd 有 12693 原子 +
//   11806 键 ≈ 3.6 万个 Mesh → 每帧 3.6 万次 draw call，旋转必然卡死。
//   现在按**元素材质**分组：每种元素一个 InstancedMesh(球) + 一个 InstancedMesh(棍)，
//   常见体系只有 5–10 种元素 → draw call 从 3.6 万降到 ~20，几何/材质共享不变。
//   视觉完全保留：球与棍仍共用同一套按元素缓存的材质，棍仍按两端元素分两截着色，
//   键型（双/三/虚线/一实一虚）仍走 geom/bonds.js 的纯数据规划。
//
// 另一个坑：InstancedMesh 默认 frustumCulled=true，若不显式 computeBoundingSphere()，
// three.js 会拿**单位球/单位圆柱**的包围球去做视锥剔除 → 大体系一转角度就整块消失。
// computeBoundingBox() 同理是 frameCamera() 的 Box3.setFromObject 需要的。

const _P = new THREE.Vector3(), _A = new THREE.Vector3(), _B = new THREE.Vector3();
const _D = new THREE.Vector3(), _DIR = new THREE.Vector3();
const _Q = new THREE.Quaternion(), _S = new THREE.Vector3();

/** 单位球 → 实例矩阵（位置 + 半径缩放） */
function sphereMatrix(p, r) {
  _P.set(p[0], p[1], p[2]);
  _Q.identity();
  _S.setScalar(r);
  return new THREE.Matrix4().compose(_P, _Q, _S);
}

/** 单位圆柱（+Y 方向、半径 1、高 1）→ 实例矩阵（平移 + 旋转 + 缩放） */
function rodMatrix(p, q, radius) {
  _A.set(p[0], p[1], p[2]);
  _B.set(q[0], q[1], q[2]);
  _D.subVectors(_B, _A);
  const L = _D.length();
  if (L < 1e-6) return null;
  _DIR.copy(_D).multiplyScalar(1 / L);
  _P.copy(_A).addScaledVector(_D, 0.5);
  _Q.setFromUnitVectors(UP_CYL, _DIR);
  _S.set(radius, L, radius);
  return new THREE.Matrix4().compose(_P, _Q, _S);
}

function pushMatrix(map, Z, m) {
  if (!m) return;
  let list = map.get(Z);
  if (!list) { list = []; map.set(Z, list); }
  list.push(m);
}

/** 一根截断键的一截（从原子到晶胞壁）：按单元素着色，多键/虚线股数照常 */
function addStub(col, p, q, Z, bd, radius, sep, perp, sides) {
  for (const s of bondStrands(p, q, bd.order, bd.type, sep, perp, sides)) {
    const r = radius * (s.rScale || 1);
    for (const seg of bondSegments(p, q, s.off, s.dash, s.dashOpts)) {
      pushMatrix(col.rods, Z, rodMatrix(seg.a, seg.b, r));
    }
  }
}

/** 一次重建的收集器：按元素序号攒好所有球/棍的实例矩阵 */
function newCollector() { return { spheres: new Map(), rods: new Map() }; }

/**
 * 芳香键内圈虚线的**符号**：把 `ringDirs()` 给出的「指向环心」方向投影到 perp 上取正负。
 * 返回 Map<"i,j", number[]>，单环 → [±1]，稠环共用边 → [-1, 1]（两侧都画）。
 */
function aromSides(dirs, perps) {
  const out = new Map();
  if (!dirs || !dirs.size || !perps) return out;
  for (const [k, list] of dirs) {
    const p = perps.get(k);
    if (!p) continue;
    const set = new Set();
    for (const u of list) {
      const d = u[0] * p[0] + u[1] * p[1] + u[2] * p[2];
      if (Math.abs(d) > 1e-6) set.add(d > 0 ? 1 : -1);
    }
    if (set.size) out.set(k, [...set].sort((a, b) => a - b));
  }
  return out;
}

/**
 * 一根键拆成若干股 / 若干半段，分别归到两端元素的棍实例里。
 * 单键 = 2 段；双键 = 4 段；三键 = 6 段；虚线再按 dashSpans 切短段。
 */
function addBondTo(col, ai, aj, bd, radius, sep, perp, sides) {
  const A = ai.xyz, B = aj.xyz;
  for (const s of bondStrands(A, B, bd.order, bd.type, sep, perp, sides)) {
    const r = radius * (s.rScale || 1);      // 多股时每股更细，避免双/三键糊成一根粗棒
    for (const seg of bondSegments(A, B, s.off, s.dash, s.dashOpts)) {
      pushMatrix(col.rods, seg.end === 0 ? ai.Z : aj.Z, rodMatrix(seg.a, seg.b, r));
    }
  }
}

/**
 * 把一套原子（+键）收集进 col（**不直接建 three.js 对象**）。
 * 主结构与叠加结构共用同一个 col，最后一次性 flush 成 InstancedMesh。
 * @param {object} [opts] { truncateCross:boolean, C:number[][], origin:number[] }
 *   truncateCross=true（仅「全部折叠(逐原子)」模式）时，跨周期键会在晶胞边缘截断成两截。
 */
function addAtomsTo(col, atoms, bonds, mode, opts, disp) {
  opts = opts || {};
  const truncate = !!(opts.truncateCross && opts.C);   // 只在逐原子折叠时需要
  const perps = opts.perps;                            // 局部平面并列方向（buildBondPerps 预算）
  const sidesMap = opts.sides;                         // 芳香键内圈虚线画在哪一侧（ringDirs → 符号）
  // 球：球棍式(逐元素视觉半径) 与 空间填充(CPK, 真实 vdW 半径)；其余模式无球
  if (mode === 'bs' || mode === 'cpk') {
    for (const at of atoms) {
      const base = (mode === 'cpk') ? vdwOfZ(at.Z) : ballRadius(at.Z);
      pushMatrix(col.spheres, at.Z, sphereMatrix(at.xyz, base * disp.ballScale));
    }
  }
  // 棍：球棍式 / 棍式。多键（双/三键）按垂直方向偏移成若干股，虚线切成短段。
  if (mode === 'bs' || mode === 'stick') {
    const sep = disp.bondRadius * disp.bondSep;
    for (const raw of bonds) {
      if (raw.i >= atoms.length || raw.j >= atoms.length) continue;
      const ai = atoms[raw.i], aj = atoms[raw.j];
      const bd = applyBondStyle(raw);
      const perp = perps ? perps.get(`${raw.i},${raw.j}`) : undefined;
      const sides = sidesMap ? sidesMap.get(`${raw.i},${raw.j}`) : undefined;
      // 手动给无盒 XYZ 指定晶胞后，跨胞键的另一端可能写在相邻镜像里（坐标未折叠）。
      // 有 shift 时把 j 端平移到 i 端所在胞，并补一个 ghost 原子，否则键会画成穿盒长棍。
      if (!truncate && raw.shift && opts.C && !raw.ghostDrawn) {
        const s = raw.shift, sh = [0,1,2].map(k =>
          s[0]*opts.C[0][k] + s[1]*opts.C[1][k] + s[2]*opts.C[2][k]);
        const bj = { Z: aj.Z, xyz: [aj.xyz[0]+sh[0], aj.xyz[1]+sh[1], aj.xyz[2]+sh[2]] };
        if (mode === 'bs' || mode === 'cpk') {
          const base = (mode === 'cpk') ? vdwOfZ(bj.Z) : ballRadius(bj.Z);
          pushMatrix(col.spheres, bj.Z, sphereMatrix(bj.xyz, base * disp.ballScale));
        }
        addBondTo(col, ai, bj, bd, disp.bondRadius, sep, perp, sides);
        continue;
      }
      if (truncate) {
        const stubs = bondCrossStubs(ai.xyz, aj.xyz, opts.C, opts.origin);
        if (stubs) {   // 跨周期键：从每个原子沿真实键方向画到晶胞壁（A→壁、B→壁），不再穿盒相连
          addStub(col, stubs[0][0], stubs[0][1], ai.Z, bd, disp.bondRadius, sep, perp, sides);
          addStub(col, stubs[1][0], stubs[1][1], aj.Z, bd, disp.bondRadius, sep, perp, sides);
          continue;
        }
      }
      addBondTo(col, ai, aj, bd, disp.bondRadius, sep, perp, sides);
    }
  }
}

/** 把收集器一次性刷成按元素分组的 InstancedMesh；lod=true 时用低模几何 */
function flushInstances(g, col, elMat, lod) {
  const sphereGeo = lod ? SPHERE_LOW_GEO : SPHERE_GEO;
  const cylGeo = lod ? CYL_LOW_GEO : CYL_GEO;
  const mk = (geo, Z, list, kind) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, elMat(Z), list.length);
    const arr = im.instanceMatrix.array;
    for (let i = 0; i < list.length; i++) list[i].toArray(arr, i * 16);
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();       // 否则视锥剔除按单位几何算 → 转视角时整块消失
    im.computeBoundingBox();          // frameCamera() 的 Box3.setFromObject 需要
    im.userData.Z = Z;
    im.name = `atoms-${kind}-Z${Z}`;  // 回归脚本按名字数实例网格
    g.add(im);
  };
  for (const [Z, list] of col.spheres) mk(sphereGeo, Z, list, 'ball');
  for (const [Z, list] of col.rods) mk(cylGeo, Z, list, 'bond');
}

/** 线式：按原子顶点着色的一组线段（虚线键在这里同样按 dashSpans 断开来画） */
function addLines(atoms, bonds, opts, disp) {
  const pts = [], cols = [], cc = new THREE.Color();
  const sep = disp.bondRadius * disp.bondSep;
  const push = (p, c) => {
    pts.push(p[0], p[1], p[2]);
    // sRGB→线性：与 col() 一致，否则线色与球/棍色不一致
    cc.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace); cols.push(cc.r, cc.g, cc.b);
  };
  const truncate = !!(opts && opts.truncateCross && opts.C);
  const perps = opts && opts.perps;
  for (const raw of bonds) {
    if (raw.i >= atoms.length || raw.j >= atoms.length) continue;
    const bd = applyBondStyle(raw);
    const ai = atoms[raw.i], aj0 = atoms[raw.j];
    let aj = aj0;
    if (!truncate && raw.shift && opts.C) {
      const sh = raw.shift;
      const d = [0,1,2].map(k => sh[0]*opts.C[0][k] + sh[1]*opts.C[1][k] + sh[2]*opts.C[2][k]);
      aj = { Z:aj0.Z, xyz:[aj0.xyz[0]+d[0], aj0.xyz[1]+d[1], aj0.xyz[2]+d[2]] };
    }
    const ci = colorOf(ai.Z, disp.atomColor), cj = colorOf(aj0.Z, disp.atomColor);
    if (truncate) {
      const stubs = bondCrossStubs(ai.xyz, aj.xyz, opts.C, opts.origin);
      if (stubs) {   // 跨周期键：截断成两截（A→壁、B→壁），整截用各自原子色
        push(stubs[0][0], ci); push(stubs[0][1], ci);
        push(stubs[1][0], cj); push(stubs[1][1], cj);
        continue;
      }
    }
    const perp = perps ? perps.get(`${raw.i},${raw.j}`) : undefined;
    const sides = (opts && opts.sides) ? opts.sides.get(`${raw.i},${raw.j}`) : undefined;
    for (const s of bondStrands(ai.xyz, aj.xyz, bd.order, bd.type, sep, perp, sides)) {
      for (const seg of bondSegments(ai.xyz, aj.xyz, s.off, s.dash, s.dashOpts)) {
        push(seg.a, seg.end === 0 ? ci : cj);
        push(seg.b, seg.end === 0 ? ci : cj);
      }
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true }));
}

/**
 * 按 cube + disp + 帧号生成「用于渲染的原子列表」。
 * 这是全量重建与增量换帧共用的唯一入口，避免两条路径的周期/折叠逻辑漂移。
 */
function prepareFrameScene(c, disp, fi) {
  const base = frameAtoms(c, fi) || c.atoms;
  const nFrames = frameCount(c);
  const C = (c.hasCell !== false) ? cellVectors(c) : null;
  const origin = c.origin || [0, 0, 0];
  const wrapMode = disp.atomWrap || 'off';
  let unit = base, wrapStats = null;
  if (C && wrapMode !== 'off') {
    const groupBonds = (wrapMode === 'molecule')
      ? ((c.bonds && c.bonds.length) ? c.bonds : detectBonds(base)) : [];
    const w = wrapAtoms(base, C, c.origin || [0, 0, 0], wrapMode, { bonds: groupBonds });
    if (w) { unit = w.atoms; wrapStats = w.stats; }
  }
  const canPeriodic = (c.hasCell !== false);
  const plan = canPeriodic ? planPeriodic(disp.molP, PERIODIC_CAP_MOL) : planUnit();
  const periodic = (plan.x[2] > 1 || plan.y[2] > 1 || plan.z[2] > 1);
  let atoms = unit;
  const images = [];
  if (periodic) {
    const ext = [];
    for (let n0 = plan.x[0]; n0 <= plan.x[1]; n0++)
      for (let n1 = plan.y[0]; n1 <= plan.y[1]; n1++)
        for (let n2 = plan.z[0]; n2 <= plan.z[1]; n2++) {
          images.push([n0, n1, n2]);
          const sh = periodicShift(C, n0, n1, n2);
          for (const at of unit) {
            ext.push({ Z: at.Z, xyz: [at.xyz[0] + sh[0], at.xyz[1] + sh[1], at.xyz[2] + sh[2]] });
          }
        }
    atoms = ext;
  } else images.push([0, 0, 0]);
  return { base, nFrames, C, origin, wrapMode, wrapStats, unit, atoms, images,
    canPeriodic, plan, periodic };
}

/** 大体系才用 ghost-shell：小胞基准慢约 3×，且非折叠坐标小胞会漏键 */
const GHOST_MIN_ATOMS = 20000;

/** 按当前帧的显示原子重新构建键表（全量重建与逐帧拓扑复查共用） */
function detectFrameBonds(c, disp, sc) {
  const explicit = explicitOf(c, sc.unit.length);
  const hasExplicit = !!(explicit && explicit.bonds && explicit.bonds.length);
  let rawBonds = sc.periodic
    ? (sc.atoms.length >= GHOST_MIN_ATOMS
        ? periodicBonds(sc.unit, sc.atoms, { C:sc.C, origin:sc.origin, images:sc.images, explicit })
        : bondsFor(sc.atoms, { explicit }))
    : bondsFor(sc.atoms, { explicit });
  const unitCross = !sc.periodic && sc.C && sc.wrapMode === 'off' && !hasExplicit;
  if (unitCross) {
    const seen = new Set(rawBonds.map(b => `${Math.min(b.i,b.j)},${Math.max(b.i,b.j)}`));
    for (const b of crossCellBonds(sc.unit, sc.C, sc.origin, { explicit })) {
      const k = `${Math.min(b.i,b.j)},${Math.max(b.i,b.j)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      rawBonds.push({ i:b.i, j:b.j, order:1, type:'solid', cross:true, shift:b.s });
    }
  }
  const boOpts = {
    source: c.bondOrderSource, kind: c.kind,
    aromatic: disp.bondAromatic !== false,
    valenceCap: true,
  };
  const bo = applyBondOrderMode(sc.atoms, rawBonds, disp.bondOrderMode || 'file', boOpts);
  // applyBondOrderMode 会重建 bond 对象，把跨胞平移量带回去供渲染端点使用
  const shiftByKey = new Map(rawBonds.filter(b => b.shift)
    .map(b => [`${Math.min(b.i,b.j)},${Math.max(b.i,b.j)}`, b.shift]));
  const bonds = bo.bonds.map(b => {
    const sh = shiftByKey.get(`${Math.min(b.i,b.j)},${Math.max(b.i,b.j)}`);
    return sh ? { ...b, shift:sh } : b;
  });
  return { bonds, rawBonds, bo, unitCross, foldedForStubs: unitCross && isUnitFolded(sc.unit, sc.C, sc.origin) };
}

/** 键表拓扑签名（含键级/键型/跨胞平移）；换帧时用它决定增量还是全量 */
function bondSig(bonds) {
  return bonds.map(b => `${b.i},${b.j},${b.order || 1},${b.type || 'solid'},${(b.shift || []).join('/')}`)
    .sort().join('|');
}

/** 几何无关的显示参数指纹：这些变了必须全量重建；帧号故意不在里面 */
function topologyKeyFor(c, disp) {
  return JSON.stringify({
    mode: disp.molMode, wrap: disp.atomWrap || 'off', p: disp.molP,
    bo: disp.bondOrderMode || 'file', arom: disp.bondAromatic !== false,
    color: disp.atomColor, ball: disp.ballScale,
    bondRadius: disp.bondRadius, bondSep: disp.bondSep,
    look: lookFor(disp), lod: state.atomLod || 'auto',
    hasCell: c.hasCell !== false, cell: c.cell, origin: c.origin,
  });
}

/** 元素序列签名（帧间原子数/顺序变化 → 键索引失效，必须全量重建） */
function elementSig(atoms) {
  const sig = new Uint16Array(atoms.length);
  for (let i = 0; i < atoms.length; i++) sig[i] = atoms[i].Z || 0;
  return sig;
}
function sameElementSig(atoms, sig) {
  if (!sig || atoms.length !== sig.length) return false;
  for (let i = 0; i < atoms.length; i++) if ((atoms[i].Z || 0) !== sig[i]) return false;
  return true;
}

/**
 * 渲染**一个**分子，返回它的场景对象与本帧统计。
 * 所有原本读 state.X 的分子级设置都改读 disp.X —— 这样同一子窗口里每个 cube 可以各有一套。
 * @param {boolean} opts.render false = 只算统计、不入场景（同坐标结构去重时用）
 */
function renderOneMolecule(c, disp, pane, st, opts) {
  const g = new THREE.Group();
  const mats = [];

  // ---- 多帧 / 周期折叠 / 周期镜像：只生成显示用坐标，cube 数据一个字节都不动 ----
  const fi = clampFrame(c, disp.frameIndex);
  const sc = prepareFrameScene(c, disp, fi);
  const { base, nFrames, C, origin, wrapMode, wrapStats, plan, periodic, unit, atoms, images, canPeriodic } = sc;

  const detected = detectFrameBonds(c, disp, sc);
  const { bonds, rawBonds, bo, foldedForStubs } = detected;
  const perps = buildBondPerps(atoms, bonds);
  const sides = aromSides(bo.aromDirs, perps);
  const drawOpts = { truncateCross: (wrapMode === 'atom' || foldedForStubs), C, origin, perps, sides };

  // 大体系 LOD 是窗口级设置（对所有分子一致）
  const lodMode = state.atomLod || 'auto';
  const lod = (lodMode === 'auto') ? (atoms.length > LOD_ATOMS) : (lodMode === 'low');

  const mode = disp.molMode;
  const matCache = new Map();
  const elMat = (Z) => {
    if (!matCache.has(Z)) matCache.set(Z, makeAtomMat(Z, mats, lod, disp));
    return matCache.get(Z);
  };

  const col = newCollector();
  addAtomsTo(col, atoms, bonds, mode, drawOpts, disp);
  const lines = (mode === 'line') ? addLines(atoms, bonds, drawOpts, disp) : null;

  let meshByKey = null;
  if (opts.render !== false) {
    const lowGeo = lod || !!lookFor(disp).lowGeo;
    flushInstances(g, col, elMat, lowGeo);
    meshByKey = new Map();
    g.traverse(o => { if (o.isInstancedMesh) meshByKey.set(o.name, o); });
    const vis = disp.showMol !== false;      // 缺省视为显示，避免旧 disp 没这个字段时整组被藏掉
    if (lines) { lines.visible = vis; pane.group.add(lines); }
    g.visible = vis;
    pane.group.add(g);
    st.atomMats.push(...mats);
  } else {
    for (const m of mats) m.dispose();
    if (lines) { lines.geometry.dispose(); lines.material.dispose(); }
  }

  // ---- 状态栏文案（只给活动分子打；其它分子不刷状态栏）----
  let ptag = periodic
    ? `周期镜像×${plan.x[2] * plan.y[2] * plan.z[2]}(X${plan.x[0]}..${plan.x[1]} Y${plan.y[0]}..${plan.y[1]} Z${plan.z[0]}..${plan.z[1]})`
    : '单元';
  if (!canPeriodic && Object.values(disp.molP || {}).some(v => +v !== 0)) {
    ptag += '（该文件不含晶胞信息，周期性显示不可用）';
  }
  const wtag = (wrapStats && wrapStats.wrapped) ? `　折叠=${wrapSummary(wrapStats)}` : '';
  const ltag = (atoms.length > LOD_ATOMS) ? `　渲染=${lod ? '简化(低模+Lambert)' : '精细(高模)'}` : '';
  const formula = hillFormula(base), mass = formulaWeight(base);
  const multi = bonds.reduce((s, b) => s + (b.order > 1 ? 1 : 0), 0);
  const resonant = bonds.reduce((s, b) => s + ((b.type === 'aromatic' || b.type === 'mixed') ? 1 : 0), 0);
  const aromTag = bo.stats.ringCount
    ? `，${bo.stats.ringCount} 个芳香环`
      + (bo.stats.aromaticRings ? ` ${bo.stats.aromaticRings} 根键` : '')
      + (bo.stats.aromaticMode === 'kekule' ? '（Kekulé 交替）'
        : (bo.stats.aromaticRings ? '（一实一虚）' : '（按文件键级）'))
    : '';
  const btag = `（成键方式=${BOND_ORDER_MODE_NAMES[disp.bondOrderMode || 'file'] || disp.bondOrderMode}`
    + `／${bo.stats.from}：${multi} 根多重键${resonant ? ` + ${resonant} 根共振键` : ''}${aromTag}`
    + `${bo.stats.capped ? `，${bo.stats.capped} 根因价态上限降为单键` : ''}`
    + `${(bo.stats.valenceUnder || bo.stats.valenceOver) ? `，${bo.stats.valenceUnder} 个原子价态不足 / ${bo.stats.valenceOver} 个超价` : ''}`
    + '）';
  const ftag = nFrames > 1 ? `，第 ${fi} / ${nFrames - 1} 帧` : '';
  const flab = frameLabel(c, fi);
  const text = `分子：${c.name}${ftag}${flab ? `（${flab}）` : ''}，${atoms.length} 原子（${ptag}），${bonds.length} 键${btag}，`
    + `模式=${MODE_NAMES[mode]}　${formula}　${mass.toFixed(2)} u${wtag}${ltag}`;
  return { group: g, lineGroup: lines, mats, text, meshByKey,
    elements: elementSig(atoms), topologyKey: topologyKeyFor(c, disp),
    stats: { rawBonds, bonds, boStats: bo.stats, aromDirs: bo.aromDirs, aromSides: sides, perps } };
}

/**
 * 重建当前子窗口**所有**分子（各自用自己的 disp）+ 所有晶胞盒。
 *
 * v1.15.0 起「插入」进来的分子不再是共用一套设置的叠加层：
 * pane.cubes 里每个 cube 都独立渲染一份，显示模式 / 周期 / 帧 / 键级 / 材质 / 晶胞盒各自独立；
 * 「分子来源」下拉只决定**哪一份设置被 GUI 编辑**、状态栏显示谁。
 * 原子集完全相同的结构（_density.cube 与 _totesp.cube）仍跳过绘制，避免 z-fighting。
 */
/**
 * 把「活动分子的兼容入口」重指到第 i 个分子**已建好的视图**，不重建几何。
 * 切分子下拉时 lil-gui 会先写 `state.molCube`（→ pane.molCube），所以 selectMolecule 里
 * `pane.molCube === i` 恒真、拿不到"变化前"的值；此时 st.molGroup 仍指向旧分子，
 * 任何走兼容入口的代码（对称元素、显示开关）都会作用在旧分子上。
 * @returns {boolean} 视图存在并重指成功；false 表示需要全量 buildMolecule
 */
export function retargetActiveMolecule(pane, i) {
  const st = pane && pane.mol;
  if (!st || !st.views) return false;
  const cube = store.cubes[i];
  const v = st.views.get(cube);
  if (!v) return false;
  st.molGroup = v.group;
  st.lineGroup = v.lineGroup;
  if (v.stats) {
    st.rawBonds = v.stats.rawBonds; st.bonds = v.stats.bonds;
    st.boStats = v.stats.boStats; st.aromDirs = v.stats.aromDirs;
    st.aromSides = v.stats.aromSides; st.perps = v.stats.perps;
  }
  buildSymmetry();   // 对称元素按当前活动分子重建，别留在上一个分子
  return true;
}

export function buildMolecule() {
  const pane = session.active;
  disposeMolecule();
  if (!store.cubes.length || !pane) { disposeCellBox(); return; }

  const st = molState(pane);
  const active = store.cubes[state.molCube];
  const seen = [];       // 已绘制的单元原子集（同坐标去重）
  let activeView = null, activeText = '';
  for (const cube of store.cubes) {
    const disp = molDispFor(pane, cube);
    const fi = clampFrame(cube, disp.frameIndex);
    const base = frameAtoms(cube, fi) || cube.atoms;
    const duplicate = seen.some(a => sameAtoms(a, base));
    if (!duplicate) seen.push(base);
    const view = renderOneMolecule(cube, disp, pane, st, { render: !duplicate });
    if (!duplicate) st.views.set(cube, view);
    if (cube === active) {
      activeView = view; activeText = view.text;
      st.rawBonds = view.stats.rawBonds;
      st.bonds = view.stats.bonds;
      st.boStats = view.stats.boStats;
      st.aromDirs = view.stats.aromDirs;
      st.aromSides = view.stats.aromSides;
      st.perps = view.stats.perps;
    }
  }
  if (activeView) { st.molGroup = activeView.group; st.lineGroup = activeView.lineGroup; }
  const shown = [...st.views.keys()];
  const extra = shown.length > 1
    ? `　｜ 本窗同时显示 ${shown.length} 个分子：${shown.map(c => c.name).join('、')}`
    : '';
  if (activeText) status(activeText + extra);
  buildCellBox();       // 每个分子按自己的 showCell/颜色/粗细画盒
  buildSymmetry();      // 点群对称元素（开关关 / 未判定时直接清空）
}

/**
 * 给指定分子换帧：只更新坐标相关的实例矩阵/线式顶点，不重建材质、晶胞、对称元素。
 * @returns {boolean} true=增量更新成功；false=拓扑/参数变化，调用方应回退全量 buildMolecule
 */
export function updateMoleculeFrame(cube, opts = {}) {
  const pane = session.active;
  if (!pane || !cube) return false;
  const st = molState(pane);
  const disp = molDispFor(pane, cube);
  const view = st.views.get(cube);
  if (!disp || !view || !view.meshByKey) return false;

  const fi = clampFrame(cube, disp.frameIndex);
  const sc = prepareFrameScene(cube, disp, fi);
  const mode = disp.bondOrderMode || 'file';
  const src = cube.bondOrderSource || 'none';
  if (opts.force || view.topologyKey !== topologyKeyFor(cube, disp)
      || !sameElementSig(sc.atoms, view.elements)) return false;

  // 文件无显式键时，连接本身就是按坐标推的；AIMD 反应帧必须逐帧复查拓扑。
  // 若复查发现键表没变仍走增量；变了才回退全量重建。
  const mayChange = (mode === 'dynamic' || (src === 'connectivity' && mode !== 'off')
    || (src === 'none' && frameCount(cube) > 1 && mode !== 'off'));
  // 小体系里拓扑检测本身就是瓶颈（AIMD 192 原子实测：复查+增量 9.1 ms > 全量 7.2 ms），
  // 直接全量重建反而更快；大体系才值得复查拓扑后走增量。
  if (mayChange && sc.atoms.length < GHOST_MIN_ATOMS) return false;
  let bonds = view.stats.bonds;
  let aromDirs = view.stats.aromDirs;
  let detected = null;
  if (mayChange) {
    detected = detectFrameBonds(cube, disp, sc);
    if (bondSig(detected.bonds) !== bondSig(view.stats.bonds)) return false;
    bonds = detected.bonds;
    aromDirs = detected.bo.aromDirs;
    view.stats.bonds = bonds;
    view.stats.boStats = detected.bo.boStats;
    view.stats.aromDirs = aromDirs;
  }
  const perps = buildBondPerps(sc.atoms, bonds);
  const sides = aromSides(aromDirs, perps);
  const drawOpts = { truncateCross: (sc.wrapMode === 'atom'
    || (detected && detected.foldedForStubs)), C: sc.C, origin: sc.origin, perps, sides };
  const col = newCollector();
  addAtomsTo(col, sc.atoms, bonds, disp.molMode, drawOpts, disp);

  // 实例数量/元素分组必须完全一致才能就地写矩阵；否则回退全量重建
  const wantKeys = [];
  for (const [Z, list] of col.spheres) wantKeys.push(`atoms-ball-Z${Z}`);
  for (const [Z, list] of col.rods) wantKeys.push(`atoms-bond-Z${Z}`);
  const haveKeys = [...view.meshByKey.keys()];
  if (wantKeys.length !== haveKeys.length) return false;
  for (const key of wantKeys) if (!view.meshByKey.has(key)) return false;

  const writeMatrices = (prefix, groups) => {
    for (const [Z, list] of groups) {
      const mesh = view.meshByKey.get(`${prefix}-Z${Z}`);
      if (!mesh || mesh.count !== list.length) return false;
      const arr = mesh.instanceMatrix.array;
      for (let i = 0; i < list.length; i++) list[i].toArray(arr, i * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.computeBoundingBox();
    }
    return true;
  };
  if (!writeMatrices('atoms-ball', col.spheres)) return false;
  if (!writeMatrices('atoms-bond', col.rods)) return false;

  if (disp.molMode === 'line') {
    const lines = addLines(sc.atoms, bonds, drawOpts, disp);
    if (!view.lineGroup || !lines) return false;
    lines.material.dispose();              // 只取新 geometry，材质沿用原 LineSegments
    const oldGeo = view.lineGroup.geometry;
    view.lineGroup.geometry = lines.geometry;
    if (oldGeo) oldGeo.dispose();
  }

  view.stats.perps = perps;
  view.stats.aromSides = sides;
  const flab = frameLabel(cube, fi);
  const tag = `第 ${fi} / ${frameCount(cube) - 1} 帧${flab ? `（${flab}）` : ''}`;
  view.text = view.text.replace(/第 \d+ \/ \d+ 帧(（[^）]*）)?/, tag);
  if (cube === store.cubes[state.molCube]) {
    st.bonds = bonds; st.perps = perps; st.aromSides = sides;
    if (!opts.silent) status(view.text);
  }
  renderOnce();
  return true;
}

/** 显示/隐藏**当前分子**（球棍与线两套对象一起切）；其它分子按它们自己的 showMol 各自保持 */
export function setMoleculeVisible(v) {
  const p = session.active;
  if (!p) return;
  const st = molState(p);
  const active = p.cubes[p.molCube || 0];
  const d = active && molDispFor(p, active);
  if (d) d.showMol = v;                      // 入口可能来自 actions.setShowMol，这里再兜一次
  // ⚠ 不能只改 st.molGroup：它只是活动分子的入口，历史上还可能是上一轮的组。
  //   逐视图按各自的 showMol 设置，才能保证「藏当前分子」绝不会连带藏掉同窗其它分子。
  for (const [cube, view] of st.views) {
    const vis = molDispFor(p, cube).showMol !== false;
    if (view.group) view.group.visible = vis;
    if (view.lineGroup) view.lineGroup.visible = vis;
  }
  if (!active || !st.views.has(active)) {
    // 活动分子因同坐标去重没单独建组 → 重建一次，让它按 showMol 参与/退出显示
    buildMolecule();
  }
  renderOnce();
}
