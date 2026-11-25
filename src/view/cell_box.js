// cell_box.js -- 晶胞盒子（只画**单元晶胞**的 12 条棱）
//
// 设计取舍：
//   * 只画一个周期 —— 不随「周期性显示」的镜像数变大（镜像只是平移复制原子，盒子始终是单元晶胞）。
//   * 12 条棱用细圆柱而非 LineSegments：线宽可控，高分辨率出图时不会退化成 1px。
//   * 从原点角点出发、沿 C0/C1/C2 的三条棱用坐标轴三色（X 红 / Y 绿 / Z 蓝）标注，其余九条用「盒颜色」。
//   * ⚠ 释放时不能 dispose 共享的 CYL_GEO（棱全是它的实例）。
//   * v1.15.0：同一子窗口插入多个分子后，每个分子按**自己的** showCell/cellColor/cellRadius 画盒子。

import * as THREE from 'three';
import { state, molDispFor } from '../app/state.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { S } from './scene.js';
import { col, hexToRgb } from './color.js';
import { cellVectors } from '../geom/cell.js';
import { CYL_GEO, UP_CYL } from './primitives.js';

/**
 * 某个子窗口的盒子状态：
 *   · `boxes` = Map<cube, Group>，每个分子一个盒子；
 *   · `cellGroup` / `cellMats` 保留为**活动分子**的入口（旧回归与调试依赖）。
 */
export function cellState(pane) {
  const p = pane || session.active;
  if (!p) return { cellGroup: null, cellMats: [], boxes: new Map() };
  if (!p.cell) p.cell = { cellGroup: null, cellMats: [], boxes: new Map() };
  if (!p.cell.boxes) p.cell.boxes = new Map();
  return p.cell;
}

/** 靠近原点那三条棱的配色 = 坐标轴三色（与左下角坐标轴导航器一致） */
export const CELL_AXIS_HEX = ['#ff3b30', '#34c759', '#0a84ff'];

/**
 * 释放**所有分子**的盒子对象与材质（不碰共享几何）。
 * @param {object} [pane] 默认活动子窗口
 */
export function disposeCellBox(pane) {
  const p = pane || session.active;
  const st = cellState(p);
  const grp = p ? p.group : S.root;
  const drop = g => {
    if (!g) return;
    g.traverse(o => {
      if (o.isMesh && o.geometry && o.geometry !== CYL_GEO) o.geometry.dispose();
    });
    grp.remove(g);
  };
  const legacyInBoxes = st.cellGroup && [...st.boxes.values()].includes(st.cellGroup);
  for (const g of st.boxes.values()) drop(g);
  if (st.cellGroup && !legacyInBoxes) drop(st.cellGroup);
  st.boxes.clear();
  st.cellGroup = null;
  for (const m of st.cellMats) m.dispose();
  st.cellMats = [];
}

/** 给一个分子画单元盒；返回三条棱长，画不了则 null */
function buildBoxFor(cube, disp, pane) {
  if (!cube || !disp.showCell || cube.hasCell === false) return null;
  const cell = cellVectors(cube);
  const o = cube.origin || [0, 0, 0];
  if (!cell || cell.some(v => Math.hypot(v[0], v[1], v[2]) < 1e-6)) return null;

  const corner = (i, j, k) => new THREE.Vector3(
    o[0] + i * cell[0][0] + j * cell[1][0] + k * cell[2][0],
    o[1] + i * cell[0][1] + j * cell[1][1] + k * cell[2][1],
    o[2] + i * cell[0][2] + j * cell[1][2] + k * cell[2][2],
  );
  // 每条棱第 3 项 = 轴标记：0/1/2 = 原点出发沿 C0/C1/C2 的那条，-1 = 其余九条
  const edges = [];
  for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++)
    edges.push([corner(0, j, k), corner(1, j, k), (j === 0 && k === 0) ? 0 : -1]);
  for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++)
    edges.push([corner(i, 0, k), corner(i, 1, k), (i === 0 && k === 0) ? 1 : -1]);
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
    edges.push([corner(i, j, 0), corner(i, j, 1), (i === 0 && j === 0) ? 2 : -1]);

  // 盒子棱只是示意线框：用 MeshBasicMaterial（不受光照、不反射环境、不参与阴影），
  // 并且不写深度、不参与玻璃的透射/遮挡 —— 否则盒子边会在晶莹原子里被折射/投影，画面很乱。
  const mk = hex => new THREE.MeshBasicMaterial({
    color: col(hexToRgb(hex)), toneMapped: false,
    depthWrite: false, transparent: true, opacity: 1,
  });
  const st = cellState(pane);
  const baseMat = mk(disp.cellColor);
  const axisMats = CELL_AXIS_HEX.map(mk);
  st.cellMats.push(baseMat, ...axisMats);

  const g = new THREE.Group();
  for (const [a, b, ax] of edges) {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-6) continue;
    const dir = d.clone().normalize();
    const m = new THREE.Mesh(CYL_GEO, ax >= 0 ? axisMats[ax] : baseMat);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.scale.set(disp.cellRadius, len, disp.cellRadius);
    m.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(UP_CYL, dir));
    m.renderOrder = -1;        // 先画线框，不让它盖住/被折射进原子
    g.add(m);
  }
  pane.group.add(g);
  st.boxes.set(cube, g);
  return cell.map(v => Math.hypot(v[0], v[1], v[2]));
}

/**
 * 重建当前子窗口里**所有分子**的晶胞盒子（各自用自己的设置）。
 * @returns {number[]|null} 活动分子三条晶胞棱长（Å），没画则 null
 */
export function buildCellBox() {
  disposeCellBox();
  const pane = session.active;
  if (!pane) return null;
  let activeLens = null;
  for (const cube of store.cubes) {
    const lens = buildBoxFor(cube, molDispFor(pane, cube), pane);
    if (cube === store.cubes[state.molCube]) activeLens = lens;
  }
  // 兼容旧入口：cellGroup 指向活动分子的盒子（没有则为 null）
  cellState(pane).cellGroup = cellState(pane).boxes.get(store.cubes[state.molCube]) || null;
  return activeLens;
}
