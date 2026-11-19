// frames.js -- 多帧（轨迹）数据模型（纯函数，不碰 three.js / DOM）
//
// 为什么单独成模块：帧是**数据模型**层面的概念（cube 里多了一套坐标），
// 但解析（谁产生帧）、渲染（哪一帧被画出来）、界面（滑块/播放）分处三层，
// 各自去判断 `cube.frames` 的形状迟早会写出三份不一致的判据 —— 收敛到这里。
//
// 约定（全项目一致）：
//   * **帧序数从 0 开始记**（与 VMD 的下标、Python 的索引一致）。界面也按 0 起显示 `第 i / N-1 帧`。
//   * `cube.frames = [{ atoms, label? }]`，**首帧不另存一份**：frames[0].atoms 就是 cube.atoms，
//     这样单帧文件不会白白多占一倍内存，现有所有读 `cube.atoms` 的代码也全部继续有效。
//   * 没有 frames / 只有 1 帧 → 下面这些函数全部退化成单帧语义，调用方不需要写分支。
//   * 帧只换**原子坐标**，不换晶胞与体数据：晶胞是文件的属性（界面「晶胞参数」单独改），
//     等值面用的是体数据，与帧无关 → 换帧**不重建等值面**、**不重新取景**。

/** 帧数（无 frames 或只有 1 帧 → 1） */
export function frameCount(cube) {
  const f = cube && cube.frames;
  return (f && f.length > 1) ? f.length : 1;
}

/** 是否真是多帧文件 */
export function hasFrames(cube) { return frameCount(cube) > 1; }

/** 把任意帧序数夹到 [0, N-1]（负数、小数、越界都会被规整） */
export function clampFrame(cube, i) {
  const n = frameCount(cube);
  const k = Math.round(Number(i) || 0);
  if (!isFinite(k)) return 0;
  return k < 0 ? 0 : (k > n - 1 ? n - 1 : k);
}

// 懒帧解析的**有界缓存**：cube -> { order:[idx], map:Map<idx, atoms> }。
// 播放/拖动时只保留最近若干帧的原子对象，避免走一遍 1001 帧就把 1270 万个对象全留在内存里。
const _lazy = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
const LAZY_CACHE_MAX = 8;

function lazyFrameAtoms(cube, idx) {
  const f = cube.frames && cube.frames[idx];
  if (!f) return null;
  if (f.atoms) return f.atoms;                         // 已物化（首帧或曾解析过）
  // loader 可以从 cube（文件自带懒帧）来，也可以挂在帧对象上（「导入为新帧」把别的 cube 的帧接进来）
  const loader = (typeof f.loader === 'function') ? f.loader
    : (typeof cube.frameLoader === 'function' ? cube.frameLoader : null);
  if (!loader) return null;
  let st = _lazy && _lazy.get(cube);
  if (!st) { st = { order: [], map: new Map() }; if (_lazy) _lazy.set(cube, st); }
  if (st.map.has(idx)) return st.map.get(idx);
  const atoms = loader(idx);
  if (!atoms) return null;
  st.map.set(idx, atoms);
  st.order.push(idx);
  while (st.order.length > LAZY_CACHE_MAX) {
    const old = st.order.shift();
    st.map.delete(old);
  }
  return atoms;
}

/**
 * 取第 i 帧的原子数组。
 * 首帧（i=0）直接返回 cube.atoms；i>0 时若该帧是「懒帧」（无 atoms，只有 frameLoader），
 * 首次访问按需解析并做有界缓存（见 lazyFrameAtoms）。
 * @param {object} cube
 * @param {number} i 帧序数（0 起；越界自动夹到最后一帧）
 * @returns {{Z:number, xyz:number[]}[]}
 */
export function frameAtoms(cube, i) {
  if (!cube) return null;
  const n = frameCount(cube);
  if (n <= 1) return cube.atoms;
  const idx = clampFrame(cube, i);
  if (idx === 0) return cube.atoms;
  return lazyFrameAtoms(cube, idx) || cube.atoms;
}

/**
 * 第 i 帧的注释标签（XYZ 的第 2 行 / PDB 的 MODEL 序号）。
 * 没有就返回空串 —— 界面只把它当提示，不参与任何判据。
 */
export function frameLabel(cube, i) {
  if (!cube || !hasFrames(cube)) return '';
  const f = cube.frames[clampFrame(cube, i)];
  return (f && f.label) ? String(f.label) : '';
}

/**
 * 播放步进（纯函数）：从当前帧按方向走一步，返回 `{index, done}`。
 *
 * `done=true` 表示「单次播放已到边界、该停了」，此时 index 就是边界帧（不会越界）。
 * `loop=true` 时两个边界都绕回（正向末帧→0、倒放 0→末帧），永不 done。
 * 供 UI 定时器调用，也便于单测 —— 播放的「方向 / 循环」规则不该散在定时器回调里。
 */
export function stepFrame(cube, i, dir = 1, loop = true) {
  const n = frameCount(cube);
  if (n <= 1) return { index: 0, done: true };
  const cur = clampFrame(cube, i);
  const d = dir < 0 ? -1 : 1;
  const raw = cur + d;
  if (raw < 0) return loop ? { index: n - 1, done: false } : { index: 0, done: true };
  if (raw > n - 1) return loop ? { index: 0, done: false } : { index: n - 1, done: true };
  return { index: raw, done: false };
}

/**
 * 把若干结构**追加为 cube 的新帧**（就地修改 cube.frames，纯数据、不碰渲染）。
 *
 * 不变式（与 geom/frames.js 的文件头约定一致）：
 *   · `frames[0].atoms` 必须就是 `cube.atoms` —— 单帧文件第一次被追加时要先补出这一项；
 *   · 新帧只带原子（+可选 label/loader），**不改晶胞与体数据**；
 *   · 每条 entry = `{ atoms?, loader?, label? }`，`loader(idx)` 用于接住别的 cube 的懒帧
 *     （「导入为新帧」不必把 1001 帧全部物化）。
 *
 * @param {number} [at] 插入位置（0 起）。省略 = 追加到末尾；给定时允许等于帧数（即末尾插入）。
 * @returns {{from:number, count:number}} 新帧的起号与数量（供界面跳到第一帧新帧）
 */
export function appendFrames(cube, entries, at) {
  if (!cube || !Array.isArray(entries) || !entries.length) return { from: 0, count: 0 };
  if (!Array.isArray(cube.frames) || cube.frames.length < 2) {
    cube.frames = [{ atoms: cube.atoms, label: (cube.frames && cube.frames[0] && cube.frames[0].label) || '' }];
  }
  // 兜住「frames[0] 与 cube.atoms 不是同一份」的脏数据（其它模块可能手工改过）
  cube.frames[0].atoms = cube.atoms;
  delete cube.frames[0].loader;
  const n = cube.frames.length;
  const from = (Number.isInteger(at) && at >= 0) ? Math.min(at, n) : n;
  const added = [];
  for (const e of entries) {
    const f = { label: e.label || '' };
    if (e.atoms) f.atoms = e.atoms;
    if (typeof e.loader === 'function') f.loader = e.loader;
    added.push(f);
  }
  cube.frames.splice(from, 0, ...added);
  return { from, count: added.length };
}
