// molecule.js -- 分子结构渲染（球棍 / CPK / 棍 / 线）与原子材质
//
// 数据来源：store.cubes[state.molCube]（cube 结构，含 atoms/hasCell）——**当前子窗口**的文件。
// 元素属性（颜色 / 球半径 / vdW 半径）全部来自 io/periodic_table.js，这里只做三维化。
// 周期性：只有文件自带晶胞（hasCell !== false）才允许复制镜像；xyz/mol2/mol/crd 没有晶胞，
//        即使 state.molP 残留非 0 值也强制按单元显示（planUnit）。
//
// 材质策略：按元素缓存材质，**球与棍共用同一元素材质** —— 棍因此自动按两端原子着色，
//          也避免每个原子都新建一次材质（反复重建会 GPU 泄漏）。
//
// ---- v1.7.0 起 ----
// ① 每块子窗口自己一份构建状态（pane.mol），不再是模块级单例
//    —— 否则切窗口时「上一块的对象」会被当成这一块的来释放，另一块就消失了。
// ② 叠加显示（state.overlayMol）：一个子窗口里有**多个不同结构**时（「导入分子」导进来的另一个分子），
//    除「分子来源」之外的结构也画出来 → 同一视口里同时看到两者。
//    原子集完全相同的（_density.cube 与 _totesp.cube 常带同一套坐标）自动去重，不会出现重影闪烁。

import * as THREE from 'three';
import { state, ATOM_LOOKS, MODE_NAMES, PERIODIC_CAP_MOL, paneDisp } from '../app/state.js';
import { colorOf, ballRadius, vdwOfZ, hillFormula, formulaWeight } from '../io/periodic_table.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { status } from '../app/status.js';
import { S } from './scene.js';
import { col } from './color.js';
import { SPHERE_GEO, CYL_GEO, UP_CYL } from './primitives.js';
import { cellVectors, periodicShift, planPeriodic, planUnit } from '../geom/cell.js';
import { detectBonds } from '../geom/bonds.js';
import { buildCellBox, disposeCellBox } from './cell_box.js';

/**
 * 某个子窗口的分子层状态（molGroup 球棍 / lineGroup 线式 / atomMats 元素材质）。
 * 缺字段时**就地补**（子窗口是 view/panes.js 造的，那边已按同一形状初始化）。
 * @param {object} [pane] 默认活动子窗口
 */
export function molState(pane) {
  const p = pane || session.active;
  if (!p) return { molGroup: null, lineGroup: null, atomMats: [] };
  if (!p.mol) p.mol = { molGroup: null, lineGroup: null, atomMats: [] };
  return p.mol;
}

/** 按当前原子质感 + 配色方案建一个元素材质（记住 Z，便于切换配色时就地改色） */
function makeAtomMat(Z, bag) {
  const L = ATOM_LOOKS[state.atomLook] || ATOM_LOOKS.steel;
  const m = new THREE.MeshPhysicalMaterial({
    color: col(colorOf(Z, state.atomColor)),
    roughness: L.roughness, metalness: L.metalness,
    clearcoat: L.clearcoat, clearcoatRoughness: 0.1, envMapIntensity: 1.0 * state.envI,
  });
  if ('specularIntensity' in m) m.specularIntensity = L.specular;
  m.userData.envBase = 1.0;
  m.userData.Z = Z;
  bag.push(m);
  return m;
}

/** 切换原子质感（不重建几何，只改现有材质参数）——每个子窗口按**自己的** atomLook 改 */
export function updateAtomLook() {
  for (const p of session.panes) {
    const L = ATOM_LOOKS[paneDisp(p).atomLook] || ATOM_LOOKS.steel;
    for (const m of molState(p).atomMats) {   // 球与棍(按元素)共用这些材质，一并更新质感
      m.roughness = L.roughness; m.metalness = L.metalness; m.clearcoat = L.clearcoat;
      if ('specularIntensity' in m) m.specularIntensity = L.specular;
      m.needsUpdate = true;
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
    const ac = paneDisp(p).atomColor;
    for (const m of molState(p).atomMats) {
      m.color.copy(col(colorOf(m.userData.Z, ac)));
      m.needsUpdate = true;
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
  if (st.molGroup) { grp.remove(st.molGroup); st.molGroup = null; }
  if (st.lineGroup) {
    if (st.lineGroup.geometry) st.lineGroup.geometry.dispose();
    if (st.lineGroup.material) st.lineGroup.material.dispose();
    grp.remove(st.lineGroup);
    st.lineGroup = null;
  }
  for (const m of st.atomMats) m.dispose();
  st.atomMats = [];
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

/**
 * 把一套原子（+键）画进 group。
 * @param {THREE.Group} g 目标 group
 * @param {object[]} atoms {Z, xyz}
 * @param {number[][]} bonds 顶点下标对
 * @param {(Z:number)=>THREE.Material} elMat 元素材质（球与棍共用）
 * @param {string} mode bs / cpk / stick
 */
function addAtoms(g, atoms, bonds, elMat, mode) {
  // 球：球棍式(逐元素视觉半径) 与 空间填充(CPK, 真实 vdW 半径)；其余模式无球
  if (mode === 'bs' || mode === 'cpk') {
    for (const at of atoms) {
      const base = (mode === 'cpk') ? vdwOfZ(at.Z) : ballRadius(at.Z);
      const m = new THREE.Mesh(SPHERE_GEO, elMat(at.Z));
      m.scale.setScalar(base * state.ballScale);
      m.position.set(at.xyz[0], at.xyz[1], at.xyz[2]);
      g.add(m);
    }
  }
  // 棍：球棍式 / 棍式；每根键拆成两段，分别用两端原子的元素材质着色
  if (mode === 'bs' || mode === 'stick') {
    for (const [i, j] of bonds) {
      if (i >= atoms.length || j >= atoms.length) continue;
      const a = new THREE.Vector3(...atoms[i].xyz), b = new THREE.Vector3(...atoms[j].xyz);
      const d = new THREE.Vector3().subVectors(b, a);
      const len = d.length();
      if (len < 1e-6) continue;
      const dir = d.clone().normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(UP_CYL, dir);
      // 半 1: a → 中点（用 i 端元素材质）
      const m1 = new THREE.Mesh(CYL_GEO, elMat(atoms[i].Z));
      m1.position.copy(a).addScaledVector(d, 0.25);
      m1.scale.set(state.bondRadius, len / 2, state.bondRadius);
      m1.quaternion.copy(q);
      g.add(m1);
      // 半 2: 中点 → b（用 j 端元素材质）
      const m2 = new THREE.Mesh(CYL_GEO, elMat(atoms[j].Z));
      m2.position.copy(a).addScaledVector(d, 0.75);
      m2.scale.set(state.bondRadius, len / 2, state.bondRadius);
      m2.quaternion.copy(q);
      g.add(m2);
    }
  }
}

/** 线式：按原子顶点着色的一组线段 */
function addLines(atoms, bonds) {
  const pts = [], cols = [], cc = new THREE.Color();
  for (const [i, j] of bonds) {
    if (i >= atoms.length || j >= atoms.length) continue;
    const ci = colorOf(atoms[i].Z, state.atomColor);
    const cj = colorOf(atoms[j].Z, state.atomColor);
    pts.push(atoms[i].xyz[0], atoms[i].xyz[1], atoms[i].xyz[2]);
    pts.push(atoms[j].xyz[0], atoms[j].xyz[1], atoms[j].xyz[2]);
    // sRGB→线性：与 col() 一致，否则线色与球/棍色不一致
    cc.setRGB(ci[0], ci[1], ci[2], THREE.SRGBColorSpace); cols.push(cc.r, cc.g, cc.b);
    cc.setRGB(cj[0], cj[1], cj[2], THREE.SRGBColorSpace); cols.push(cc.r, cc.g, cc.b);
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  lg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true }));
}

/**
 * 按当前来源 / 显示模式 / 周期性设置重建**当前子窗口**的分子（同时重建晶胞盒子）。
 * 「分子来源」= 主结构（周期性 + 晶胞盒子都由它决定）；其余结构按叠加显示处理。
 */
export function buildMolecule() {
  const pane = session.active;
  disposeMolecule();

  const c = store.cubes[state.molCube];
  if (!c) { disposeCellBox(); return; }   // 文件被删空 → 分子与周期盒一并清掉

  const st = molState(pane);
  const mode = state.molMode;
  const g = new THREE.Group();

  // ---- 周期性：把单元原子按晶格向量复制成 (超)晶格；边界处的键由 detectBonds 距离判据自然覆盖 ----
  const canPeriodic = (c.hasCell !== false);
  const plan = canPeriodic ? planPeriodic(state.molP, PERIODIC_CAP_MOL) : planUnit();
  const periodic = (plan.x[2] > 1 || plan.y[2] > 1 || plan.z[2] > 1);
  let atoms = c.atoms;
  if (periodic) {
    const cell = cellVectors(c);          // 完整晶胞向量（不是格点步长）
    const ext = [];
    for (let n0 = plan.x[0]; n0 <= plan.x[1]; n0++)
      for (let n1 = plan.y[0]; n1 <= plan.y[1]; n1++)
        for (let n2 = plan.z[0]; n2 <= plan.z[1]; n2++) {
          const sh = periodicShift(cell, n0, n1, n2);
          for (const at of c.atoms) {
            ext.push({ Z: at.Z, xyz: [at.xyz[0] + sh[0], at.xyz[1] + sh[1], at.xyz[2] + sh[2]] });
          }
        }
    atoms = ext;
  }
  const bonds = detectBonds(atoms);

  // 按元素缓存材质：球与棍共用 → 棍自动按元素着色，且避免重复建材质
  const matCache = new Map();
  const elMat = (Z) => {
    if (!matCache.has(Z)) matCache.set(Z, makeAtomMat(Z, st.atomMats));
    return matCache.get(Z);
  };

  addAtoms(g, atoms, bonds, elMat, mode);
  // 线（WebGL 线宽恒为 1px，不提供粗细调节）：按原子顶点着色
  const lines = (mode === 'line') ? addLines(atoms, bonds) : null;

  // ---- 叠加显示：同一子窗口里其它结构（「导入分子」导进来的）也画出来 ----
  // 与主结构原子集完全相同的跳过（同一体系的多份 cube 常带同一套坐标，重复画只会 z-fighting）
  const over = [];
  if (state.overlayMol) {
    for (let i = 0; i < store.cubes.length; i++) {
      if (i === state.molCube) continue;
      const o = store.cubes[i];
      if (!o.atoms || !o.atoms.length) continue;
      if (sameAtoms(o.atoms, c.atoms)) continue;
      if (over.some(x => sameAtoms(x.atoms, o.atoms))) continue;
      over.push(o);
      const oa = o.atoms;
      addAtoms(g, oa, detectBonds(oa), elMat, mode);
    }
  }

  if (lines) {
    st.lineGroup = lines;
    st.lineGroup.visible = state.showMol;
    pane.group.add(st.lineGroup);
  }

  st.molGroup = g;
  st.molGroup.visible = state.showMol;
  pane.group.add(st.molGroup);

  let ptag = periodic
    ? `周期镜像×${plan.x[2] * plan.y[2] * plan.z[2]}(X${plan.x[0]}..${plan.x[1]} Y${plan.y[0]}..${plan.y[1]} Z${plan.z[0]}..${plan.z[1]})`
    : '单元';
  if (!canPeriodic && Object.values(state.molP).some(v => +v !== 0)) {
    ptag += '（该文件不含晶胞信息，周期性显示不可用）';
  }
  // 化学式与分子量按**单元**统计（周期镜像只是复制，乘上会误导）
  const formula = hillFormula(c.atoms);
  const mass = formulaWeight(c.atoms);
  const overTag = over.length
    ? `　＋ 叠加 ${over.length} 个结构（${over.map(o => o.name).join('、')}）`
    : '';
  status(`分子：${c.name}，${atoms.length} 原子（${ptag}），${bonds.length} 键，模式=${MODE_NAMES[mode]}　`
    + `${formula}　${mass.toFixed(2)} u${overTag}`);
  buildCellBox();   // 盒子只画单元晶胞，与「周期性显示」的镜像数无关
}

/** 显示/隐藏分子（球棍与线两套对象一起切）——改的是**当前子窗口** */
export function setMoleculeVisible(v) {
  const st = molState();
  if (st.molGroup) st.molGroup.visible = v;
  if (st.lineGroup) st.lineGroup.visible = v;
}
