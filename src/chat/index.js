// chat/index.js -- ★ 对话（Chat）集成适配层
//
// 目标：把「当前场景」变成可发送给大模型的上下文，并留好适配器接口。
// 本项目**不内置任何 API Key / 端点**，也不主动联网；接入方式有两种：
//   1) 宿主注入：外部脚本 / 扩展调用 registerChatAdapter() 注册一个已有的会话能力；
//   2) 自建后端：自己写一个 adapter，把请求转发到你们的代理（推荐，Key 留在服务端）。
//
// 一个 adapter：
// {
//   id: 'local-proxy',
//   label: '本地代理',
//   available: () => true,                 // 可选：探测是否可用（同步）
//   send: async (messages, { onDelta, signal }) => string,   // 返回完整回复；支持流式就调 onDelta
// }
//   messages = [{ role:'system'|'user'|'assistant', content:string }, ...]

import { state, ISO_PRESET_NAMES } from '../app/state.js';
import { hillFormula, formulaWeight, describe } from '../io/periodic_table.js';
import { store } from '../app/store.js';
import { cellVectors } from '../geom/cell.js';

const ADAPTERS = [];

/** 注册一个对话适配器（同 id 幂等；UI 出现后再调也可以，面板自行监听） */
export function registerChatAdapter(a) {
  if (!a || !a.id || typeof a.send !== 'function') {
    throw new Error('registerChatAdapter(a)：必须提供 id 与 send(messages, opts)');
  }
  if (ADAPTERS.some(x => x.id === a.id)) return false;
  ADAPTERS.push({ label: a.id, available: () => true, ...a });
  return true;
}

/** 已注册适配器 */
export function listChatAdapters() {
  return ADAPTERS.filter(a => { try { return a.available(); } catch { return false; } })
    .map(a => ({ id: a.id, label: a.label }));
}

/**
 * 发送一次对话。
 * @param {{role:string, content:string}[]} messages
 * @param {{adapterId?:string, onDelta?:(t:string)=>void, signal?:AbortSignal}} [opts]
 */
export async function sendChat(messages, opts = {}) {
  const available = ADAPTERS.filter(a => { try { return a.available(); } catch { return false; } });
  if (!available.length) throw new Error('没有可用的对话适配器（先用 registerChatAdapter 注册）');
  const id = opts.adapterId || available[0].id;
  const a = available.find(x => x.id === id);
  if (!a) throw new Error(`未找到可用对话适配器：${id}`);
  return a.send(messages, { onDelta: opts.onDelta, signal: opts.signal });
}

/**
 * 把当前场景压成一段紧凑文本，作为 system / user 上下文喂给模型。
 * 只含结构统计与视图状态，**不含任何体数据本身**（避免几十 MB 的网格进 prompt）。
 */
export function buildContextSummary() {
  const out = [];
  out.push(`# 当前场景（分子/晶体 Web 查看器）`);
  out.push(`载入文件数：${store.cubes.length}`);
  store.cubes.forEach((c, i) => {
    const mark = i === state.molCube ? '（当前分子来源）' : '';
    const kind = c.hasGrid === false ? '纯结构' : '体数据';
    out.push(`- [${i}] ${c.name}｜${kind}${c.dims && c.hasGrid !== false ? `｜格点 ${c.dims.join('×')}` : ''}${mark}`);
  });

  const cur = store.cubes[state.molCube];
  if (cur) {
    out.push('');
    out.push(`## 结构：${cur.name}`);
    const atoms = cur.atoms || [];
    const count = new Map();
    for (const a of atoms) count.set(a.Z, (count.get(a.Z) || 0) + 1);
    // Hill 式化学式 + 分子量（周期镜像只是复制，这里按**单元**统计）
    out.push(`原子数：${atoms.length}（${hillFormula(atoms) || '未知'}）　分子量 ${formulaWeight(atoms).toFixed(2)} u`);
    // 逐元素一行完整属性：模型不必自己回忆元素性质，也就不会编错
    for (const Z of [...count.keys()].sort((a, b) => a - b)) {
      out.push(`  · ${describe(Z)} × ${count.get(Z)}`);
    }
    if (cur.hasCell !== false) {
      const cell = cellVectors(cur).map(v => Math.hypot(v[0], v[1], v[2]).toFixed(3)).join(' × ');
      out.push(`晶胞：${cell} Å`);
      const p = state.molP;
      out.push(`周期性显示：X[${p.xLo},${p.xHi}] Y[${p.yLo},${p.yHi}] Z[${p.zLo},${p.zHi}]`);
    } else {
      out.push('晶胞：无（不可周期性显示）');
    }
  }

  out.push('');
  out.push(`## 等值面（${store.isos.length} 个）`);
  for (const e of store.isos) {
    const src = store.cubes[e.cubeIdx];
    const tint = e.colorMode === 'data'
      ? `按数据着色（来源 ${(store.cubes[e.colorCubeIdx] || {}).name || '?'}，色标 ${e.rampName}，lo/hi=${e.lo.toFixed(4)}/${e.hi.toFixed(4)}）`
      : `固定色 ${e.color}`;
    const per = ['x', 'y', 'z'].map(a => (e.periodic[a + 'Lo'] || e.periodic[a + 'Hi'])
      ? `${a}[${e.periodic[a + 'Lo']},${e.periodic[a + 'Hi']}]` : '').filter(Boolean).join(' ');
    out.push(`- #${e.id} 来源=${src ? src.name : '?'} iso=${e.iso} 材质=${ISO_PRESET_NAMES[e.matPreset] || e.matPreset} `
      + `不透明度=${e.opacity} ${tint}${per ? ' 周期镜像 ' + per : ''}${e.mesh ? ` 三角面=${e.info ? e.info.ntri : '?'}` : '（未构建）'}`);
  }
  out.push('');
  out.push(`## 视图`);
  out.push(`投影=${state.proj}${state.proj === 'persp' ? `（fov ${state.fov}°）` : ''} 背景=${state.bgMode} 留白=${state.margin}`);
  return out.join('\n');
}
