// store.js -- 运行时数据仓库（已载入的文件 / 等值面列表）
//
// 为什么单独成模块：这些是**数组引用**，会被替换（`store.cubes = []`），
// 如果各模块各自 `let cubes = []` 就会出现「A 清空了、B 还拿着旧数组」。
// 统一放在 store 对象上，所有模块 import 同一个 store，读 `store.cubes` 永远是最新的。
//
// ⚠ v1.7.0 起**每个子窗口有自己的一套数据**：
//   `store.cubes` / `store.isos` / `store.isoSeq` 是**活动子窗口**（app/session.js）的代理，
//   读写都落到当前那个子窗口上。好处是全项目所有 `store.cubes[i]` / `store.isos.push(...)`
//   一行都不用改，语义自动变成「当前子窗口的文件/等值面」。
//   想动别的子窗口的数据，先 `panes.setActive(那个子窗口)`（这也是唯一的正确做法：
//   场景对象的增删都发生在「活动子窗口的 group」里，见 view/scene.js 的 S.root）。

import { session } from './session.js';
import { state } from './state.js';

export const store = {
  /** 等值面自增 id（全局唯一：标签切换时不会重号，便于日志/菜单区分） */
  isoSeqGlobal: 0,
};

const AP = () => session.active;

Object.defineProperties(store, {
  /** 已载入的文件记录（**当前子窗口**；体数据 hasGrid:true，纯结构 hasGrid:false） */
  cubes: {
    get() { const p = AP(); return p ? p.cubes : []; },
    set(v) { const p = AP(); if (p) p.cubes = v; },
    enumerable: true, configurable: true,
  },
  /** 等值面条目（**当前子窗口**；字段见 view/isosurface.js 的 newIso） */
  isos: {
    get() { const p = AP(); return p ? p.isos : []; },
    set(v) { const p = AP(); if (p) p.isos = v; },
    enumerable: true, configurable: true,
  },
  /** 等值面 id 序号（**当前子窗口**；关掉标签后该窗口的编号从 1 重新开始无妨，id 只用于本窗口内定位） */
  isoSeq: {
    get() { const p = AP(); return p ? p.isoSeq : 0; },
    set(v) { const p = AP(); if (p) p.isoSeq = v; },
    enumerable: true, configurable: true,
  },
});

/** 取下一个等值面 id（本子窗口内递增） */
export function nextIsoId() { return ++store.isoSeq; }

/** 清空**当前子窗口**的数据（只重置数据，不动场景对象 —— 场景清理由 actions 负责） */
export function resetStore() {
  store.cubes = [];
  store.isos = [];
  store.isoSeq = 0;
}

/** 当前子窗口里第一个含体数据（格点）的文件下标；没有则 -1 */
export function firstGridCube() {
  return store.cubes.findIndex(c => c.hasGrid !== false);
}

/** 「分子来源」下拉选项：当前子窗口里所有已载入文件（含纯分子文件） */
export function molOptions() {
  // ⚠ 用 name 当 key 时，同名文件（很常见：不同目录的同名 xyz）会互相覆盖 →
  //   前者在下拉里消失、永远选不到。重名时加序号后缀区分（value 仍是索引，不影响选中）。
  const o = {}, seen = new Map();
  store.cubes.forEach((c, i) => {
    const n = seen.get(c.name) || 0;
    seen.set(c.name, n + 1);
    o[n === 0 ? c.name : `${c.name}（${n + 1}）`] = i;
  });
  return o;
}

/** 「数值来源(等值面/着色)」下拉选项：只列**含体数据（格点）**的文件 ——
 *  纯分子文件（xyz/pdb/mol2/crd/cif/poscar）没有格点，选了也抽不出面。 */
export function gridOptions() {
  const o = {}, seen = new Map();
  store.cubes.forEach((c, i) => {
    if (c.hasGrid === false) return;
    const n = seen.get(c.name) || 0;
    seen.set(c.name, n + 1);
    o[n === 0 ? c.name : `${c.name}（${n + 1}）`] = i;   // 同名同样要区分
  });
  return o;
}

/** 按文件名主干配对（`_density` / `_totesp` 后缀去掉后同名视为同一体系） */
export function stemOf(name) {
  return name.replace(/\.(cub|cube)$/i, '').replace(/_density$/, '').replace(/_totesp$/, '');
}

/** 当前「分子来源」的记录（可能为 undefined：文件被删空） */
export function currentCube() {
  return store.cubes[state.molCube];
}
