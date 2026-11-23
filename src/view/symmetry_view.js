// symmetry_view.js -- 点群对称元素的可视化（view 层，per-pane）
//
// 画的是**示意**：对称元素是无限延伸的几何对象，场景中按当前分子的取景半径 R
// 截成有限长度/大小。颜色约定：
//   旋转轴 Cn  红橙   镜面 σ  淡蓝半透明   反演中心 i  金黄
//   反轴 Sn    淡紫   中心统一在分子质心（与 point_group.js 的去质心一致）
//
// per-pane 约定：状态存 pane.sym，group 挂 pane.group；只增删显示对象，
// 不 frameCamera、不改分子。数据源是 cube.pointGroupState.result（由 GUI 判定得到）。

import * as THREE from 'three';
import { state } from '../app/state.js';
import { store } from '../app/store.js';
import { session } from '../app/session.js';
import { symmetryElements, filterSymmetryElements } from '../geom/point_group.js';
import { SPHERE_GEO, CYL_GEO, UP_CYL } from './primitives.js';

/** 每个子窗口自己的对称元素对象（不能做模块级单例） */
export function symState(pane) {
  const p = pane || session.active;
  if (!p) return { group: null, mats: [], geos: [] };
  if (!p.sym) p.sym = { group: null, mats: [], geos: [] };
  return p.sym;
}

/** 释放（共享的 SPHERE_GEO / CYL_GEO 不碰） */
export function disposeSymmetry(pane) {
  const p = pane || session.active;
  if (!p) return;
  const st = symState(p);
  if (st.group) {
    st.group.parent && st.group.parent.remove(st.group);
    st.group = null;
  }
  for (const g of st.geos) g.dispose();
  for (const m of st.mats) m.dispose();
  if (st.textures) for (const t of st.textures) t.dispose();
  st.geos = []; st.mats = []; st.textures = [];
}

/** 文字标签 Sprite（复刻 reciprocal_view 的做法，登记到 st 统一释放） */
function label(text, R, st) {
  const cv = document.createElement('canvas');
  cv.width = 160; cv.height = 80;
  const ctx = cv.getContext('2d');
  ctx.font = 'bold 48px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 7; ctx.strokeStyle = 'rgba(12,18,30,0.9)';
  ctx.strokeText(text, 80, 40);
  ctx.fillStyle = '#fff'; ctx.fillText(text, 80, 40);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  st.textures = st.textures || [];
  st.textures.push(tex); st.mats.push(mat);
  const sp = new THREE.Sprite(mat);
  sp.scale.set(R * 0.30, R * 0.15, 1);
  sp.renderOrder = 20;
  return sp;
}

/** 画一根从 −L 到 +L 的细杆（中心在原点，方向 dir） */
function rod(dir, L, r, mat, st, g) {
  const m = new THREE.Mesh(CYL_GEO, mat);
  m.position.set(dir[0]*L/2, dir[1]*L/2, dir[2]*L/2);
  m.scale.set(r, L, r);
  m.quaternion.setFromUnitVectors(UP_CYL, new THREE.Vector3(...dir));
  g.add(m);
}

/**
 * 构建当前分子的对称元素。无点群判定 / 开关关 → 清空。
 * @param {number[]} [center] 分子质心（世界坐标 Å）；不传则取当前 pane 的 center
 */
export function buildSymmetry(center) {
  const p = session.active;
  disposeSymmetry(p);
  if (!p || !state.showSym) return null;
  const c = store.cubes[state.molCube];
  const state0 = c && c.pointGroupState;
  const pg0 = state0 && state0.result;
  if (!pg0 || !pg0.operations || !pg0.operations.length) return null;
  // 子群选择：若用户选了子群，只画子群的操作（对称性破缺可视化）
  const sub = state0 && state0.subgroup;
  const pg = sub && sub.operations && sub.operations.length
    ? { ...pg0, operations: sub.operations, schoenflies: sub.schoenflies }
    : pg0;

  const R = Math.max(1, p.R || 3);                       // 取景半径 → 示意尺寸
  const L = R * 0.85, rodR = R * 0.008;
  const st = symState(p);
  const group = new THREE.Group();
  group.name = 'symmetry-elements';
  const origin = center ? new THREE.Vector3(...center) : p.center.clone();
  group.position.copy(origin);
  // 分类显示：按「操作构成」的每类标签（C5/σ/i/S10…）单独控制，状态存在 cube.pointGroupState.elemShow
  const showMap = (state0 && state0.elemShow) || {};
  const els = filterSymmetryElements(symmetryElements(pg), showMap);
  const colors = { axis: 0xe4572e, mirror: 0x4aa3d8, inversion: 0xffd54a, rotoreflection: 0x9b72cf };
  // 镜面填充的不透明度随数量递减：15 个面（C60）叠加时若都用 0.24 会糊成一团，
  // 此时压到 0.10 靠边框辨识；少数镜面（水 2 个）保持明显的填充。
  const nMirror = els.filter(e => e.type === 'mirror').length;
  const mirrorOpacity = nMirror > 8 ? 0.10 : nMirror > 4 ? 0.16 : 0.24;

  for (const el of els) {
    if (el.type === 'inversion') {
      const mat = new THREE.MeshBasicMaterial({ color: colors.inversion });
      st.mats.push(mat);
      const m = new THREE.Mesh(SPHERE_GEO, mat);
      m.scale.setScalar(R * 0.045);
      group.add(m);
      continue;
    }
    if (el.type === 'mirror') {
      // 半透明方片 + **不透明边框**：高对称体系（C60 有 15 个镜面）里纯半透明片会叠成
      // 一团淡蓝、完全分不清个体；加边框后每个面的轮廓清晰可辨。
      const geo = new THREE.PlaneGeometry(L, L);
      st.geos.push(geo);
      const mat = new THREE.MeshBasicMaterial({
        color: colors.mirror, transparent: true, opacity: mirrorOpacity,
        side: THREE.DoubleSide, depthWrite: false,
      });
      st.mats.push(mat);
      const m = new THREE.Mesh(geo, mat);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), new THREE.Vector3(...el.dir));

      // 边框：EdgesGeometry 只取外框 4 条边（比 wireframe 干净），作为子对象跟随同一位姿
      const eg = new THREE.EdgesGeometry(geo);
      st.geos.push(eg);
      const em = new THREE.LineBasicMaterial({ color: colors.mirror, transparent: true, opacity: 0.9 });
      st.mats.push(em);
      m.add(new THREE.LineSegments(eg, em));
      group.add(m);

      const lab = label(`σ`, R, st);
      lab.position.set(...el.dir.map(x => x * L * 0.52));
      group.add(lab);
      continue;
    }
    // 轴 / 反轴：双向细杆 + 端部阶数标签
    const mat = new THREE.MeshBasicMaterial({ color: colors[el.type] || colors.axis });
    st.mats.push(mat);
    rod(el.dir, L, rodR, mat, st, group);
    // 负方向也画半根（轴是双向的）
    const neg = el.dir.map(x => -x);
    rod(neg, L, rodR, mat, st, group);
    const txt = el.type === 'rotoreflection' ? `S${el.order}` : `C${el.order}`;
    const lab = label(txt, R, st);
    lab.position.set(...el.dir.map(x => x * L * 1.08));
    group.add(lab);
  }

  st.group = group;
  p.group.add(group);
  return { count: els.length, group };
}
