// status.js -- 状态栏 / 错误层 / 「等候指示」遮罩
//
// 三者都是纯 DOM 交互（index.html 里的 #status / #err / #busy），不涉及渲染与数据，
// 因此任何模块都可以放心依赖本文件，不会引入环。

/** 状态栏一行字（同时打到 console，便于无头调试抓日志） */
export function status(t) {
  const el = document.getElementById('status');
  if (el) el.textContent = t;
  console.log('[viewer]', t);
}

/** 红色全屏错误层（点一下关闭） */
export function fail(t) {
  const e = document.getElementById('err');
  if (!e) return;
  e.style.display = 'grid';
  e.textContent = t;
}

// ---------------------------------------------------------------- 等候指示
// 引用计数：嵌套的 show/hide 不会提前隐藏；主线程被占用前先让旋转圈刷出来。
let busyCount = 0;

/** 显示「处理中」遮罩（pointer-events:none，纯指示、不拦交互） */
export function showBusy(msg) {
  busyCount++;
  const el = document.getElementById('busy');
  if (!el) return;
  if (msg) { const m = document.getElementById('busy-msg'); if (m) m.textContent = msg; }
  el.classList.add('show');
}

/** 关闭遮罩（与 showBusy 成对；计数归零才真正隐藏） */
export function hideBusy() {
  busyCount = Math.max(0, busyCount - 1);
  if (busyCount === 0) {
    const el = document.getElementById('busy');
    if (el) el.classList.remove('show');
  }
}

/** 让出主线程：等两帧 + 一次 macrotask，确保遮罩已绘制，再开始重活 */
export function busyYield() {
  if (typeof document !== 'undefined' && document.hidden) return Promise.resolve();
  return Promise.race([
    new Promise(res => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(res, 0)))),
    new Promise(res => setTimeout(res, 300)),   // rAF 被节流/低帧率时的兜底
  ]);
}

/**
 * 包一段同步重活：先显示遮罩并让位主线程，跑完再关。
 * @param {string} msg 遮罩文案
 * @param {() => (any|Promise<any>)} work
 */
export async function withBusy(msg, work) {
  showBusy(msg);
  await busyYield();
  try { return await work(); }
  finally { hideBusy(); }
}
