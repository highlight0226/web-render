// primitives.js -- 共享几何（球 / 圆柱）
//
// 全场景共用两个几何体：球（原子）与圆柱（键、晶胞棱）。
// 复用可以省显存、也省创建时间；代价是**谁都不能 dispose 它们** ——
// 重建分子时只 dispose 材质与自建几何，这两个是长寿对象（见 molecule.disposeMolecule / cell_box.disposeCellBox）。

import * as THREE from 'three';

/** 单位球（半径 1，靠 mesh.scale 缩放成各元素半径） */
export const SPHERE_GEO = new THREE.SphereGeometry(1, 32, 24);

/** 单位圆柱（半径 1、高 1、轴向 +Y，靠 scale/quaternion 摆到两原子之间） */
export const CYL_GEO = new THREE.CylinderGeometry(1, 1, 1, 20);

/** 圆柱默认轴向（把 +Y 转到某个方向用 setFromUnitVectors(UP_CYL, dir)） */
export const UP_CYL = new THREE.Vector3(0, 1, 0);
