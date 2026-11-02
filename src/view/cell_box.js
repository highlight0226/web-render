// cell_box.js -- 晶胞盒子（只画**单元晶胞**的 12 条棱）
//
// 设计取舍：
//   * 只画一个周期 —— 不随「周期性显示」的镜像数变大（镜像只是平移复制原子，盒子始终是单元晶胞）。
//   * 12 条棱用细圆柱而非 LineSegments：线宽可控，高分辨率出图时不会退化成 1px。
//   * 从原点角点出发、沿 C0/C1/C2 的三条棱用坐标轴三色（X 红 / Y 绿 / Z 蓝）标注，其余九条用「盒颜色」。
//   * ⚠ 释放时不能 dispose 共享的 CYL_GEO（棱全是它的实例）。

import * as THREE from 'three';
import { state } from '../app/state.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { S } from './scene.js';
import { col, hexToRgb } from './color.js';
import { cellVectors } from '../geom/cell.js';
import { CYL_GEO, UP_CYL } from './primitives.js';

/**
 * 某个子窗口的盒子状态（cellGroup 盒子对象 / cellMats 材质）。
 * ⚠ v1.7.0 起按子窗口存：以前是模块级单例，多窗口时会互相把对方的盒子「释放」掉。
 * @param {object} [pane] 默认活动子窗口
 */
export function cellState(pane) {
  const p = pane || session.active;
  if (!p) return { cellGroup: null, cellMats: [] };
  if (!p.cell) p.cell = { cellGroup: null, cellMats: [] };
  return p.cell;
}

/** 靠近原点那三条棱的配色 = 坐标轴三色（与左下角坐标轴导航器一致） */
export const CELL_AXIS_HEX = ['#ff3b30', '#34c759', '#0a84ff'];

/**
 * 释放盒子对象与材质（不碰共享几何）。
 * @param {object} [pane] 默认活动子窗口
 */
export function disposeCellBox(pane) {
  const p = pane || session.active;
  const st = cellState(p);
  const grp = p ? p.group : S.root;
  if (st.cellGroup) {
    st.cellGroup.traverse(o => {
      if (o.isMesh && o.geometry && o.geometry !== CYL_GEO) o.geometry.dispose();
    });
    grp.remove(st.cellGroup);
    st.cellGroup = null;
  }
  for (const m of st.cellMats) m.dispose();
  st.cellMats = [];
}

/**
 * 画**当前子窗口**单元晶胞的 12 条棱：起点 = origin、跨度 = 1×C0 + 1×C1 + 1×C2。
 * @returns {number[]|null} 三条晶胞棱长（Å），无法画（无晶胞/未开启）时 null
 */
export function buildCellBox() {
  disposeCellBox();
  const pane = session.active;
  const c = store.cubes[state.molCube];
  if (!c || !state.showCell || c.hasCell === false) return null;
  const cell = cellVectors(c);
  const o = c.origin || [0, 0, 0];
  if (!cell || cell.some(v => Math.hypot(v[0], v[1], v[2]) < 1e-6)) return null;   // 无有效晶胞向量

  const corner = (i, j, k) => new THREE.Vector3(
    o[0] + i * cell[0][0] + j * cell[1][0] + k * cell[2][0],
    o[1] + i * cell[0][1] + j * cell[1][1] + k * cell[2][1],
    o[2] + i * cell[0][2] + j * cell[1][2] + k * cell[2][2],
  );
  // 每条棱第 3 项 = 轴标记：0/1/2 = 原点出发沿 C0/C1/C2 的那条，-1 = 其余九条
  const edges = [];
  for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++)
    edges.push([corner(0, j, k), corner(1, j, k), (j === 0 && k === 0) ? 0 : -1]);   // 沿 C0
  for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++)
    edges.push([corner(i, 0, k), corner(i, 1, k), (i === 0 && k === 0) ? 1 : -1]);   // 沿 C1
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
    edges.push([corner(i, j, 0), corner(i, j, 1), (i === 0 && j === 0) ? 2 : -1]);   // 沿 C2

  const mk = hex => new THREE.MeshStandardMaterial({
    color: col(hexToRgb(hex)), roughness: 0.45, metalness: 0.10,
  });
  const st = cellState(pane);
  const baseMat = mk(state.cellColor);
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
    m.scale.set(state.cellRadius, len, state.cellRadius);
    m.quaternion.copy(new THREE.Quaternion().setFromUnitVectors(UP_CYL, dir));
    g.add(m);
  }
  st.cellGroup = g;
  pane.group.add(g);
  return cell.map(v => Math.hypot(v[0], v[1], v[2]));
}
