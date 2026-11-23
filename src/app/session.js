// session.js -- 「当前会话」容器：这一页里开了哪些子窗口、哪个是活动的
//
// 为什么单独成模块：
//   * store.js 要把 cubes / isos / isoSeq 代理成「当前子窗口」的数组，
//     而子窗口对象本身是 view/panes.js 造的（含 THREE.Group / 相机 / OrbitControls），
//     若 store 直接 import view/panes.js 就形成 app → view 的依赖。
//   * 这里只放一个**纯容器**（不 import 任何模块）：view 层往里登记子窗口，
//     app 层从里读「当前是哪个」。两边都不用反向 import，模块图保持无环。
//
// 子窗口对象（由 view/panes.js 创建）的字段约定见 docs/ARCHITECTURE.md §5.16。
// 本文件不认识 THREE，只当作「带 id / name / cubes / isos 的普通对象」来用。

/** 会话状态：子窗口列表（顺序 = 标签顺序）+ 当前活动的那个 */
export const session = {
  panes: [],
  active: null,
  /**
   * 倒空间专用**浮动子窗口**（v1.21.0）：不属于 panes 列表（不参与分屏排布/标签/联动），
   * 渲染时叠加在活动子窗口左上角。结构由 view/panes.js 创建，字段与 pane 同构
   * （camera/controls/group/bz/primitiveCell…），但 cubes 恒为空——它只画 k 空间。
   */
  overlay: null,
};

/** 当前活动子窗口（没有子窗口时为 null） */
export function activePane() { return session.active; }

/** 子窗口在标签栏里的下标（找不到返回 -1） */
export function paneIndex(p) { return session.panes.indexOf(p); }

/** 按 id 找子窗口 */
export function paneById(id) { return session.panes.find(p => p.id === id) || null; }

/**
 * 按布局模式把画布切成若干矩形。
 *
 * 坐标遵循 Three.js 的 viewport 约定：**原点在画布左下角**、单位 CSS px。
 * 标签顺序 = 排布顺序：先左→右、再上→下（第 0 个在左上角）。
 *
 * 布局规则（所有子窗口一定都看得见，不做隐藏/分页）：
 *   single  只画当前活动子窗口，铺满画布
 *   lr      横屏：所有子窗口**横向一排**（不管多少个，全部拍在同一行）
 *   tb      竖屏：所有子窗口**竖向一列**（不管多少个，全部拍在同一列）
 *   grid    网格：列数 = ceil(√n)，尽量接近正方形
 *
 * @param {number} W 画布 CSS 宽
 * @param {number} H 画布 CSS 高
 * @param {'single'|'lr'|'tb'|'grid'} mode
 * @returns {{pane:object, x:number, y:number, w:number, h:number}[]}
 */
export function rectsOf(W, H, mode) {
  const panes = session.panes;
  if (!panes.length || W <= 0 || H <= 0) return [];

  if (mode === 'single') {
    const p = session.active || panes[0];
    return [{ pane: p, x: 0, y: 0, w: W, h: H }];
  }

  const n = panes.length;
  let cols, rows;
  if (mode === 'lr') { cols = n; rows = 1; }                 // 横屏：全部横向一排（1 行）
  else if (mode === 'tb') { rows = n; cols = 1; }            // 竖屏：全部竖向一列（1 列）
  else { cols = Math.ceil(Math.sqrt(n)); rows = Math.ceil(n / cols); }   // grid：≈正方形网格

  const cw = W / cols, ch = H / rows;
  return panes.map((p, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    // 行号从上往下数：第 0 行贴顶 → y = H - (r+1)*ch
    return { pane: p, x: c * cw, y: H - (r + 1) * ch, w: cw, h: ch };
  });
}

/**
 * 倒空间浮动小窗在**某个子窗口矩形内**的位置（左上角，约 1/3 宽，近方形）。
 * 坐标与 rectsOf 一致（原点左下）。
 * @param {{x:number,y:number,w:number,h:number}} rect 宿主子窗口矩形
 * @returns {{x:number,y:number,w:number,h:number}}
 */
export function overlayRect(rect) {
  const w = Math.round(Math.max(120, Math.min(rect.w * 0.36, rect.h * 0.5)));
  const h = Math.round(w * 0.86);
  return { x: rect.x + 12, y: rect.y + rect.h - h - 12, w, h };
}

/** 画布坐标（clientX/clientY）→ 是否落在倒空间浮动小窗里 */
export function overlayHit(rect, canvasRect, clientX, clientY) {
  const o = overlayRect(rect);
  const px = clientX - canvasRect.left;
  const py = clientY - canvasRect.top;
  const top = canvasRect.height - (o.y + o.h);
  return px >= o.x && px <= o.x + o.w && py >= top && py <= top + o.h;
}

/** 画布坐标（clientX/clientY）→ 落在哪个矩形里；不在任何矩形内返回 null */
export function rectAt(rects, canvasRect, clientX, clientY) {
  const px = clientX - canvasRect.left;
  const py = clientY - canvasRect.top;
  for (const r of rects) {
    // rect 的 y 从底部算，转成「从上往下」
    const top = canvasRect.height - (r.y + r.h);
    if (px >= r.x && px <= r.x + r.w && py >= top && py <= top + r.h) return r;
  }
  return null;
}
