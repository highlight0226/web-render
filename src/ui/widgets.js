// widgets.js -- lil-gui 控件增强（自绘「−／＋」微调按钮、周期镜像行）
//
// ⚠ 两个已知的 lil-gui 坑（改样式/结构时务必留意）：
//   1) lil-gui 自带 `.lil-gui button { width:100% }`，会压过我们注入的按钮，把滑块挤没。
//      所以 index.html 里的选择器必须写成 `.lil-gui .finebtn`（双类，特异性更高）。
//   2) `controller.setValue()` 只触发 onChange，不触发 onFinishChange；
//      而「重建等值面 / 重建分子」挂在 onFinishChange 上 → 必须手动补一次
//      `controller._callOnFinishChange()`，否则点了加减号不立即生效。

/**
 * 给数值型控制器在「滑块/数字框」两侧加「−」「＋」按钮。
 * 布局顺序：[−][滑块][＋][数值输入框]。
 * @param {object} controller lil-gui 控制器
 * @param {number} step 每次增减量
 */
export function addFineTuneInline(controller, step) {
  if (!controller || !controller.$widget) return;
  const w = controller.$widget;
  const obj = controller.object, prop = controller.property;
  const mk = (delta, ch, where) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'finebtn'; b.textContent = ch;
    b.title = (delta > 0 ? '增加 ' : '减少 ') + Math.abs(delta);
    const stop = e => { e.preventDefault(); e.stopPropagation(); };
    b.addEventListener('pointerdown', stop);
    b.addEventListener('mousedown', stop);
    b.addEventListener('click', ev => {
      stop(ev);
      let v = obj[prop] + delta;
      // 范围可能被后续逻辑改写（如 updateIsoRange 按 absmax 扩范围），必须实时读而非闭包缓存
      const min = controller._min, max = controller._max;
      if (min !== null && min !== undefined && v < min) v = min;
      if (max !== null && max !== undefined && v > max) v = max;
      controller.setValue(v);              // setValue 会触发 onChange
      controller._callOnFinishChange();    // 再补一次 onFinishChange（重建逻辑挂在它上面）
    });
    if (where === 'prepend') w.insertBefore(b, w.firstChild);
    else {                                  // 'beforeInput'：插到数值输入框前面
      const inp = w.querySelector('input');
      if (inp) w.insertBefore(b, inp); else w.appendChild(b);
    }
  };
  mk(-step, '−', 'prepend');   // 最左侧：减少
  mk(step, '＋', 'beforeInput'); // 滑块与数值框之间：增加
}

/**
 * 周期镜像行：自绘「轴 [−][下限][＋] .. [−][上限][＋]」。
 * 每个数字框两侧各一个 −/＋ 按钮（±1，范围 −6..6）；数字框用 type=text + inputmode=numeric
 * （彻底去掉浏览器原生上下箭头，避免与输入框重叠点不动）。
 * @param {object} folder lil-gui 文件夹
 * @param {object} obj 目标对象（如 state.molP / iso.periodic）
 * @param {string} loProp 下限属性名（−方向）
 * @param {string} hiProp 上限属性名（+方向）
 * @param {string} label 轴标签（x/y/z）
 * @param {() => void} onChange 任一侧改动后的回调
 */
export function addRangeRow(folder, obj, loProp, hiProp, label, onChange, opts) {
  const o = opts || {};
  const includeZero = !!o.includeZero;   // 周期范围必须包含本胞 0：lo<=0、hi>=0
  const clampOne = (v, prop) => {
    let n = Math.max(-6, Math.min(6, Math.round(Number(v) || 0)));
    if (includeZero) n = (prop === loProp) ? Math.min(0, n) : Math.max(0, n);
    return n;
  };
  if (includeZero) {
    obj[loProp] = clampOne(obj[loProp], loProp);
    obj[hiProp] = clampOne(obj[hiProp], hiProp);
  }
  const row = document.createElement('div'); row.className = 'perRow';
  const lab = document.createElement('span'); lab.className = 'perLab'; lab.textContent = label;
  row.appendChild(lab);

  const refs = [];      // {prop, inp}：供 row.updateDisplay() 把外部改动（切分子/切窗口）回填到输入框
  const makeNum = (prop, tip) => {
    const wrap = document.createElement('span'); wrap.className = 'perNumWrap';
    const minus = document.createElement('button'); minus.type = 'button'; minus.className = 'perBtn'; minus.textContent = '−';
    const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'numeric'; inp.className = 'perNum'; inp.value = obj[prop]; inp.title = tip;
    const plus = document.createElement('button'); plus.type = 'button'; plus.className = 'perBtn'; plus.textContent = '＋';
    wrap.append(minus, inp, plus);
    const set = delta => { const v = clampOne(Number(inp.value || 0) + delta, prop); inp.value = v; obj[prop] = v; if (onChange) onChange(); };
    const commit = () => { obj[prop] = clampOne(inp.value, prop); inp.value = obj[prop]; if (onChange) onChange(); };
    minus.addEventListener('click', () => set(-1));
    plus.addEventListener('click', () => set(1));
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); inp.blur(); } });
    refs.push({ prop, inp });
    return wrap;
  };

  const sep = document.createElement('span'); sep.className = 'perMark'; sep.textContent = '..';
  const grp = document.createElement('span'); grp.className = 'perGroup';
  grp.append(
    makeNum(loProp, includeZero ? `${label} 方向下限：必须 ≤0（0 = 仅单元本身）` : '−x 方向下限（含 0 = 仅单元本身）'),
    sep,
    makeNum(hiProp, includeZero ? `${label} 方向上限：必须 ≥0（0 = 仅单元本身）` : '+x 方向上限（含 0 = 仅单元本身）')
  );
  row.append(lab, grp);
  folder.$children.appendChild(row);          // 放进文件夹的可折叠内容区
  // 自绘行不在 folder.controllers 里，切分子/切窗口**不会**自动回填 → 必须显式调用它。
  // 只写差异，避免打断用户正在输入的内容（仅当值真的变了才覆盖）。
  row.updateDisplay = () => {
    for (const { prop, inp } of refs) {
      const v = String(obj[prop] ?? '');
      if (inp.value !== v && document.activeElement !== inp) inp.value = v;
    }
  };
  return row;
}

// ---------------------------------------------------------------- 多帧播放按钮行（v1.14.0 UI 改进）
/**
 * 一排紧凑的播放控制按钮：⏮ 首帧 | ◀ 上一帧 | [播放] | 下一帧 ▶ | ⏭ 末帧 | ⇄ 倒放 | ⟳ 循环。
 *
 * 为什么自绘：lil-gui 的 `add({}, 'fn')` 每个按钮独占一行，6 个按钮会把「多帧」文件夹撑得很长；
 * 这里复用周期参数的 `.perRow/.perBtn` 样式（注意双类选择器压过 lil-gui 自带 `button{width:100%}`）。
 * 播放按钮**直接把 lil-gui 的 framePlayCtrl.domElement 搬进行内** —— 这样既紧凑，
 * 又保留既有回归依赖的 `U.framePlayCtrl.domElement.querySelector('button')` 入口。
 *
 * @returns {{row:HTMLElement, buttons:object}} buttons 里的 reverse/loop 有 `.active` 状态
 */
export function addFrameTransportRow(folder, playCtrl, handlers) {
  const row = document.createElement('div');
  row.className = 'perRow frameTransport';
  const lab = document.createElement('span');
  lab.className = 'perLab'; lab.textContent = '⏵';
  const group = document.createElement('span');
  group.className = 'perGroup';
  row.append(lab, group);

  const mk = (text, title, fn, extraClass) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'perBtn frameBtn' + (extraClass ? ' ' + extraClass : '');
    b.textContent = text; b.title = title;
    b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); fn(); });
    group.appendChild(b);
    return b;
  };
  const buttons = {
    first: mk('⏮', '跳到最后一帧之外的另一端：第 0 帧', handlers.first),
    prev: mk('◀', '上一帧', handlers.prev),
  };
  if (playCtrl && playCtrl.domElement) {
    playCtrl.domElement.classList.add('framePlayInline');
    group.appendChild(playCtrl.domElement);
  }
  buttons.next = mk('▶', '下一帧', handlers.next);
  buttons.last = mk('⏭', '跳到最后一帧', handlers.last);
  const sep = document.createElement('span'); sep.className = 'perMark'; sep.textContent = '|';
  group.appendChild(sep);
  buttons.reverse = mk('→', '正放中（点一次改为倒放 ←）', handlers.reverse, 'frameRevBtn');
  buttons.loop = mk('∞', '循环播放中 ∞（点一次改为单次 1×）', handlers.loop, 'frameLoopBtn');
  folder.$children.appendChild(row);
  return { row, buttons };
}

// ---------------------------------------------------------------- 晶胞参数数值行（v1.14.0 UI 改进）
//
// 与 lil-gui 数值控制器的区别（用户验收要求）：
//   * **没有滑块**：只有输入框 + 左右两个 −/＋ 按钮（lil-gui 的 add(obj,k,min,max,step) 会带滑块）。
//   * **数值显示截断**：固定小数位后去掉多余尾零，不显示 34.343999999999994 这种浮点噪声。
//   * **输入完成才生效**：输入过程中只标 dirty，绝不重建；按 Enter（或移开焦点）才写回并重建。
//     ± 按钮是明确的单次动作，点了立即生效。
//   * 返回的对象**刻意长得像 lil-gui controller**（domElement / setValue / getValue /
//     updateDisplay / _callOnFinishChange），这样 tools/regress_features.mjs 的既有断言不用改；
//     也和本文件 addFineTuneInline 的「setValue 后补 _callOnFinishChange」约定一致。

/**
 * 数值显示截断：固定 digits 位小数 → 去尾零。`34.343999999999994` → `'34.344'`，`12` → `'12'`。
 * 纯函数（不碰 DOM），可被 tools/selftest.mjs 直接测。
 */
export function formatCellNum(v, digits = 4) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  return String(parseFloat(n.toFixed(digits)));
}

/**
 * 造一个「[−][输入框][＋]」数值格。
 * @param {{
 *   get:()=>number, set:(v:number)=>void, onCommit:()=>void,
 *   step?:number, min?:number|null, max?:number|null, digits?:number,
 *   title?:string, compact?:boolean
 * }} opts
 * @returns {object} controller-like 数值格
 */
function makeCellNum(opts) {
  const {
    get, set, onCommit, step = 0.1, min = null, max = null,
    digits = 4, title = '', compact = false,
  } = opts;
  const wrap = document.createElement('span');
  wrap.className = compact ? 'cellNumWrap compact' : 'cellNumWrap';

  const mkBtn = (ch, delta, tip) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'perBtn'; b.textContent = ch; b.title = tip;
    // 别让按钮抢焦点/触发 lil-gui 的拖拽逻辑
    const stop = e => { e.preventDefault(); e.stopPropagation(); };
    b.addEventListener('pointerdown', stop);
    b.addEventListener('mousedown', stop);
    b.addEventListener('click', e => {
      stop(e);
      const base = Number(inp.value);
      const v = clamp((Number.isFinite(base) ? base : get()) + delta);
      cell.setValue(v);
      dirty = true;          // setValue 会 show() 清 dirty，这里补回来
      commit(true);          // 明确动作 → 立即生效，无需按回车
    });
    return b;
  };
  const inp = document.createElement('input');
  inp.type = 'text'; inp.inputMode = 'decimal'; inp.className = 'cellNum';
  inp.title = title || '输入数值后按回车（或移开焦点）生效；两侧的 −/＋ 立即生效';
  const minus = mkBtn('−', -step, `减少 ${step}`);
  const plus = mkBtn('＋', step, `增加 ${step}`);
  wrap.append(minus, inp, plus);

  let dirty = false;
  const show = () => {
    inp.value = formatCellNum(get(), digits);
    inp.classList.remove('dirty');
  };
  const clamp = v => {
    let x = v;
    if (min !== null && x < min) x = min;
    if (max !== null && x > max) x = max;
    return x;
  };
  const commit = (force) => {
    if (!dirty && !force) return;
    const raw = inp.value.trim();
    if (raw === '') { show(); dirty = false; return; }            // 清空 ≠ 0，恢复上次值
    const v = Number(raw);
    if (!Number.isFinite(v)) { show(); dirty = false; return; }   // 非法输入 → 恢复上次值，不生效
    set(clamp(v));
    show();
    dirty = false;
    if (onCommit) onCommit();
  };

  const cell = {
    el: wrap,
    /** 整行 / 矩阵容器的 DOM，由 addCellParamRow / addCellMatrix 回填（refreshCellUI 靠它整行隐藏） */
    domElement: null,
    updateDisplay: show,
    getValue: () => get(),
    /** 与 lil-gui 一致：只改值 + 触发 onChange（这里 onChange 为空），提交交给 _callOnFinishChange */
    setValue: (v) => { const n = Number(v); if (Number.isFinite(n)) set(clamp(n)); show(); },
    _callOnFinishChange: () => commit(true),
  };

  inp.addEventListener('input', () => { dirty = true; inp.classList.add('dirty'); });
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(false); inp.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); show(); dirty = false; inp.blur(); }
  });
  inp.addEventListener('change', () => commit(false));   // 移开焦点 = 输入完成
  show();
  return cell;
}

/**
 * 一行参数：[标签][− 输入框 ＋]。用于 a/b/c/α/β/γ。
 * @returns {object} controller-like 数值格（domElement = 整行）
 */
export function addCellParamRow(folder, label, opts) {
  const row = document.createElement('div');
  row.className = 'perRow cellParamRow';
  const lab = document.createElement('span');
  lab.className = 'cellLab'; lab.textContent = label;
  const cell = makeCellNum(opts);
  cell.domElement = row;
  row.append(lab, cell.el);
  folder.$children.appendChild(row);
  return cell;
}

/**
 * 3×3 基矢矩阵：一行列头（x/y/z）+ 三行数据，行标签 a1/a2/a3。
 * @param {object} folder
 * @param {string[]} colLabels 列头
 * @param {string[]} rowLabels 行标签（长度 3）
 * @param {object[][]} optsGrid 3×3 个 makeCellNum 的参数
 * @returns {{box:HTMLElement, cells:object[]}} cells 共 9 个，domElement 都指向 box（整块一起显隐）
 */
export function addCellMatrix(folder, colLabels, rowLabels, optsGrid) {
  const box = document.createElement('div');
  box.className = 'cellMat';
  const head = document.createElement('div');
  head.className = 'cellMatRow cellMatHead';
  const blank = document.createElement('span');
  blank.className = 'cellLab'; blank.textContent = '';
  head.appendChild(blank);
  for (const cl of colLabels) {
    const s = document.createElement('span');
    s.className = 'cellMatColLab'; s.textContent = cl;
    head.appendChild(s);
  }
  box.appendChild(head);

  const cells = [];
  for (let i = 0; i < 3; i++) {
    const row = document.createElement('div');
    row.className = 'cellMatRow';
    const lab = document.createElement('span');
    lab.className = 'cellLab'; lab.textContent = rowLabels[i];
    lab.title = `第 ${i + 1} 条基矢 ${rowLabels[i]}（Å，世界坐标 x/y/z 分量）`;
    row.appendChild(lab);
    for (let j = 0; j < 3; j++) {
      const cell = makeCellNum({ ...optsGrid[i][j], compact: true });
      cell.domElement = box;
      row.appendChild(cell.el);
      cells.push(cell);
    }
    box.appendChild(row);
  }
  folder.$children.appendChild(box);
  return { box, cells };
}
