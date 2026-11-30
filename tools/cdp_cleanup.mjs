// cdp_cleanup.mjs -- 浏览器回归脚本的统一收尾：任何退出路径都关闭 CDP target
//
// 为什么要单独一个文件：7 个 regress_*.mjs 各自 createTarget，但只有正常路径 closeTarget；
// boot 失败 / 未捕获异常 / Ctrl+C 时 target 会残留在浏览器里（多轮失败重跑会累积，
// 且后台标签的 rAF 节流会把"载入"测成假慢）。
//
// 用法（createTarget 之后立刻调用一次）：
//   import { installCdpCleanup } from './cdp_cleanup.mjs';
//   installCdpCleanup({ send, ws, targetId });
//
// 保证：
//   · 幂等 —— 正常路径已 closeTarget 后再 exit 不会重复发；
//   · 只挂一次 —— 多次调用只登记第一次的 target；
//   · 同步兜底 —— process 'exit' 里发不出异步消息时，至少关 WebSocket。

let _state = null;
let _installed = false;

/**
 * @param {{send:Function, ws:any, targetId:string}} s
 */
export function installCdpCleanup(s) {
  if (!s || !s.targetId) return;
  if (!_state) _state = { ...s, closed: false };
  if (_installed) return;
  _installed = true;

  const closeTarget = async () => {
    if (!_state || _state.closed) return;
    _state.closed = true;
    try { await _state.send('Target.closeTarget', { targetId: _state.targetId }); } catch { /* 已关闭/浏览器退出 */ }
    try { _state.ws.close(); } catch { /* ignore */ }
  };

  // 正常结束：先关 target 再让进程退出（process.exit 前 await 不到，所以用 beforeExit 之外的钩子）
  process.on('beforeExit', () => { closeTarget(); });
  // 未捕获异常 / 未处理拒绝：关掉 target 后以失败码退出（避免残留）
  const bounded = () => Promise.race([closeTarget(), new Promise(r => setTimeout(r, 3000))]);
  const onFatal = (e) => { console.error(e); bounded().finally(() => process.exit(2)); };
  process.on('uncaughtException', onFatal);
  process.on('unhandledRejection', onFatal);
  // 信号：Ctrl+C / kill
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { bounded().finally(() => process.exit(130)); });
  }
  // 同步兜底：异步消息发不出去时至少断开 WS
  process.on('exit', () => { try { if (_state) _state.ws.close(); } catch { /* ignore */ } });   // 无条件关，幂等
}

/** 正常路径显式收尾（脚本末尾调用）；与上面的钩子共用同一状态，幂等 */
export async function closeCdpTarget() {
  if (!_state || _state.closed) return;
  _state.closed = true;
  try { await _state.send('Target.closeTarget', { targetId: _state.targetId }); } catch { /* ignore */ }
  try { _state.ws.close(); } catch { /* ignore */ }
}
