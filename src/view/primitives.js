// primitives.js -- 共享几何（球 / 圆柱）
//
// 全场景共用两个几何体：球（原子）与圆柱（键、晶胞棱）。
// 复用可以省显存、也省创建时间；代价是**谁都不能 dispose 它们** ——
// 重建分子时只 dispose 材质与自建几何，这两个是长寿对象（见 molecule.disposeMolecule / cell_box.disposeCellBox）。

import * as THREE from 'three';

/** 单位球（半径 1，靠 mesh.scale 缩放成各元素半径）—— 高模：论文级出图 */
export const SPHERE_GEO = new THREE.SphereGeometry(1, 32, 24);

/** 单位圆柱（半径 1、高 1、轴向 +Y，靠 scale/quaternion 摆到两原子之间）—— 高模 */
export const CYL_GEO = new THREE.CylinderGeometry(1, 1, 1, 20);

// ---- 低模（v1.14.0 大体系 LOD）----
// ⚠ draw call 降到 ~20 之后，真正卡的是**三角形数量**：
//   12693 个 32×24 球 ≈ 975 万三角形，加上 2.2 万根 20 段圆柱 ≈ 90 万，
//   集显 / 软件渲染每帧要几秒。低模把球降到 8×6（约 80 面）、圆柱降到 8 段，
//   总量降到约 1/7，密集体系里肉眼几乎看不出差别；出论文图可强制切回高模。
export const SPHERE_LOW_GEO = new THREE.SphereGeometry(1, 8, 6);
export const CYL_LOW_GEO = new THREE.CylinderGeometry(1, 1, 1, 8);

/** 圆柱默认轴向（把 +Y 转到某个方向用 setFromUnitVectors(UP_CYL, dir)） */
export const UP_CYL = new THREE.Vector3(0, 1, 0);
