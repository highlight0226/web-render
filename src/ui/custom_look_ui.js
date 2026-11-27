// custom_look_ui.js -- 「原子质感」的自定义材质面板（直接嵌在分子面板里）
//
// 交互约定：
//   · 原子质感下拉初始只有 plastic / metal / crystal / 自定义；保存后插入「自定义1/2/3…」；
//   · 选中「自定义」= 新建（草稿），选中已保存的自定义 = 载入该槽位参数；
//   · 改滑块 = 只改**草稿**并即时预览在分子上（不写入槽位）；
//   · 点「保存」= 把草稿写进该槽位，此时才成为该自定义质感的正式参数；
//   · 「参考方案」下拉决定「重置」时填入哪套预设（塑料 / 金属 / 玻璃 / 陶土 / 荧光）。
// 槽位参数存在 state.customSlots（会话内临时，不写盘）。

import { state, ATOM_LOOKS, ATOM_LOOK_NAMES, lookParamsFrom, MOL_DISP_DEFAULTS } from '../app/state.js';
import { session } from '../app/session.js';
import { updateAtomLook } from '../view/molecule.js';
import { status } from '../app/status.js';

/** [字段, 中文名, 最小, 最大, 步长] */
const FIELDS = [
  ['roughness',         '粗糙度',       0,    1,    0.01],
  ['metalness',         '金属度',       0,    1,    0.01],
  ['transmission',      '透射',         0,    1,    0.01],
  ['ior',               '折射率',       1,    2.5,  0.01],
  ['thickness',         '厚度',         0,    4,    0.05],
  ['clearcoat',         '清漆',         0,    1,    0.01],
  ['clearcoatRoughness','清漆粗糙度',   0,    1,    0.01],
  ['specular',          '高光',         0,    1,    0.01],
  ['opacity',           '不透明度',     0.05, 1,    0.01],
  ['emissive',          '自发光',       0,    2,    0.01],
];
// 这些参数只在 MeshPhysicalMaterial 上生效（Lambert 预设的草稿一碰就自动转 Physical）
const PHYSICAL_ONLY = new Set(['metalness', 'transmission', 'ior', 'thickness',
  'clearcoat', 'clearcoatRoughness', 'specular']);

// lil-gui 抓住的是对象引用 → 用稳定代理，读写路由到草稿/当前槽位
const paramProxy = {};
const nameProxy = {};
const refProxy = { source: 'plastic' };

let folder = null, nameCtrl = null, atomLookCtrl = null, delBtn = null;
let paramCtrls = [], ctrlByKey = {};

const slot = () => state.customSlots[state.activeSlot] || null;
const slotOptions = () => Object.fromEntries(
  Object.entries(state.customSlots).map(([k, v]) => [v.name || k, k]));

/** 原子质感下拉的完整选项（预设 + 自定义槽位）；槽位改名后刷新它 */
export function atomLookOptions() {
  // 「自定义」始终是最后一个入口；保存的新材质插在它前面
  return { ...ATOM_LOOK_NAMES, ...slotOptions(), '自定义': 'custom' };
}
export function bindAtomLookCtrl(ctrl) {
  atomLookCtrl = ctrl;
  // 原生 <select> 的 <option> 里放不了按钮 → 在选项条右侧另放一个小的 ✕，
  // 仅当当前质感是**已保存的自定义材质**时显示。
  const row = ctrl.domElement;
  row.classList.add('atomLookRow');
  delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'atomLookDel';
  delBtn.textContent = '✕';
  delBtn.title = '删除当前自定义材质';
  delBtn.style.display = 'none';
  delBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
  delBtn.addEventListener('click', e => {
    e.preventDefault(); e.stopPropagation();
    const key = ctrl.getValue();
    if (key && key !== 'custom' && state.customSlots[key]) deleteCustomLook(key);
  });
  row.appendChild(delBtn);
  syncAtomLookDeleteButton();
}

/** 显示/隐藏「删除当前自定义材质」叉号 */
export function syncAtomLookDeleteButton() {
  if (!delBtn || !atomLookCtrl) return;
  const key = atomLookCtrl.getValue();
  delBtn.style.display = (key && key !== 'custom' && state.customSlots[key]) ? '' : 'none';
}

/**
 * 删除一个自定义材质槽位，并清掉所有子窗口/分子对它的引用。
 */
export function deleteCustomLook(key) {
  const s = state.customSlots[key];
  if (!s) return false;
  const name = s.name;
  delete state.customSlots[key];
  // 分子级设置按 pane 存：所有窗口都要清，不只活动窗口
  for (const p of session.panes) {
    if (!p || !p.molDisp) continue;
    for (const [, d] of p.molDisp) {
      if (d && d.atomLook === key) d.atomLook = MOL_DISP_DEFAULTS.atomLook;
    }
  }
  if (state.activeSlot === key) {
    state.activeSlot = null;
    state.lookDraftActive = false;
  }
  if (state.atomLook === key) state.atomLook = MOL_DISP_DEFAULTS.atomLook;
  refreshAtomLookOptions();
  if (atomLookCtrl) atomLookCtrl.updateDisplay();
  setCustomVisible(false);
  syncAtomLookDeleteButton();
  updateAtomLook();
  status(`已删除自定义材质「${name}」`);
  return true;
}

export function refreshAtomLookOptions() {
  if (atomLookCtrl && atomLookCtrl.options) {
    atomLookCtrl.options(atomLookOptions());
    atomLookCtrl.updateDisplay();
  }
  syncAtomLookDeleteButton();
}

/** 开始编辑某个槽位：把已保存参数载入草稿并开启预览 */
export function beginCustomEdit(key) {
  state.activeSlot = (key && key !== 'custom' && state.customSlots[key]) ? key : null;
  const saved = slot();
  if (saved) {
    Object.assign(state.lookDraft, lookParamsFrom(saved.params));
    state.lookDraftName = saved.name;
  } else {
    // 新建：默认名依次递增，参数取参考方案
    state.lookDraftName = `自定义${state.customSeq + 1}`;
    Object.assign(state.lookDraft, lookParamsFrom(ATOM_LOOKS[refProxy.source] || ATOM_LOOKS.plastic));
  }
  state.lookDraftActive = true;
  updateAtomLook();          // 预览：按草稿渲染
  if (folder) refreshCtrls();
}

/** 结束编辑：关掉草稿预览，回到当前槽位已保存参数 */
export function endCustomEdit() {
  state.lookDraftActive = false;
  updateAtomLook();
}

function preview() {
  state.lookDraftActive = true;
  updateAtomLook();          // 只预览，不写 slot.params
}

function resetDraft() {
  Object.assign(state.lookDraft, lookParamsFrom(ATOM_LOOKS[refProxy.source] || ATOM_LOOKS.plastic));
  preview(); refreshCtrls();
}

function saveDraft() {
  let s = slot();
  if (!s) {
    state.customSeq += 1;
    const key = `custom${state.customSeq}`;
    s = state.customSlots[key] = { name: state.lookDraftName, params: {} };
    state.activeSlot = key;
  } else {
    s.name = state.lookDraftName;
  }
  Object.assign(s.params, state.lookDraft);   // ★ 保存才写入槽位
  state.lookDraftActive = false;
  // 让「原子质感」下拉显示新材质（直接赋值 + updateDisplay，避免触发 onChange 重入）
  if (atomLookCtrl) {
    state.atomLook = state.activeSlot;
    atomLookCtrl.updateDisplay();
  }
  refreshAtomLookOptions();                   // 此时 getValue() 已是新槽位 → 叉号显示
  updateAtomLook();
}

function refreshCtrls() {
  for (const c of paramCtrls) c.updateDisplay();
  if (nameCtrl) nameCtrl.updateDisplay();
  refreshHints();
}

/** 把每个参数的生效条件写在各自控件的悬停提示里（不常驻占面板空间） */
function refreshHints() {
  const setTitle = (k, txt) => { if (ctrlByKey[k]) ctrlByKey[k].domElement.title = txt; };
  setTitle('roughness', '表面粗糙度：越大越漫反射；哑光可到 1');
  setTitle('metalness', '金属度：0=绝缘体/塑料，1=金属；越高越反光、高光参数影响越小');
  setTitle('transmission', '透射 > 0 时玻璃折射才生效，同时让折射率/厚度可见');
  setTitle('ior', '折射率：透射 > 0 时最明显；无透射时只轻微影响高光');
  setTitle('thickness', '厚度：透射 > 0 时决定体积厚度与折射明显程度');
  setTitle('clearcoat', '清漆层强度：清漆 > 0 后清漆粗糙度才有意义');
  setTitle('clearcoatRoughness', '清漆粗糙度：仅在清漆 > 0 时生效');
  setTitle('specular', '非金属高光强度：金属度越高，影响越小');
  setTitle('opacity', '不透明度：与透射是两条独立通路，别同时拉太高，否则会发虚');
  setTitle('emissive', '自发光 0–2：按元素颜色自亮；项目无 bloom 后期，不产生外部光晕');
}
/** 在「分子 Molecule」文件夹里构建自定义面板（只调一次） */
export function buildCustomLookUI(molFolder, U) {
  for (const [key] of FIELDS) {
    Object.defineProperty(paramProxy, key, {
      get() { return state.lookDraft[key]; },
      set(v) {
        if (PHYSICAL_ONLY.has(key) && state.lookDraft.lambert) {
          state.lookDraft.lambert = false;
          state.lookDraft.flatShading = false;
          state.lookDraft.lowGeo = false;
        }
        state.lookDraft[key] = v;
        refreshHints();
        preview();
      },
      enumerable: true, configurable: true,
    });
  }
  Object.defineProperty(nameProxy, 'name', {
    get() { return state.lookDraftName; },
    set(v) {
      state.lookDraftName = String(v || '').trim() || '自定义';
      const s = slot();
      if (s) { s.name = state.lookDraftName; refreshAtomLookOptions(); }
    },
    enumerable: true, configurable: true,
  });

  folder = molFolder.addFolder('自定义材质');
  U.customFolder = folder;

  nameCtrl = folder.add(nameProxy, 'name').name('名称')
    .onFinishChange(() => {
      const s = slot();
      if (s) { s.name = state.lookDraftName; refreshAtomLookOptions(); }
    });

  folder.add(refProxy, 'source', ATOM_LOOK_NAMES)
    .name('参考方案').onChange(() => resetDraft());   // 改参考方案 → 自动重置一次

  for (const [key, label, min, max, step] of FIELDS) {
    const c = folder.add(paramProxy, key, min, max, step).name(label).onChange(() => preview());
    paramCtrls.push(c); ctrlByKey[key] = c;
  }

  folder.add({ reset: resetDraft }, 'reset').name('重置（按参考方案）');
  folder.add({ save: saveDraft }, 'save').name('保存');

  setCustomVisible(false);
}

/** 只在选中自定义槽位时展开 */
export function setCustomVisible(v) {
  if (folder && folder.domElement) folder.domElement.style.display = v ? '' : 'none';
}

/** 测试/调试用：改草稿并预览（等价于拖滑块，不保存） */
export function setCustomParams(patch) {
  Object.assign(state.lookDraft, patch);
  preview();
  if (folder) refreshCtrls();
}

/** 测试/调试用：点「保存」 */
export function saveCustomParams() { saveDraft(); }
export function resetCustomDraft() { resetDraft(); }
