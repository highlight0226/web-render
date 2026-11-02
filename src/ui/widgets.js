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
  const min = controller._min, max = controller._max;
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
export function addRangeRow(folder, obj, loProp, hiProp, label, onChange) {
  const clamp = v => Math.max(-6, Math.min(6, Math.round(Number(v) || 0)));
  const row = document.createElement('div'); row.className = 'perRow';
  const lab = document.createElement('span'); lab.className = 'perLab'; lab.textContent = label;
  row.appendChild(lab);

  const makeNum = (prop, tip) => {
    const wrap = document.createElement('span'); wrap.className = 'perNumWrap';
    const minus = document.createElement('button'); minus.type = 'button'; minus.className = 'perBtn'; minus.textContent = '−';
    const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'numeric'; inp.className = 'perNum'; inp.value = obj[prop]; inp.title = tip;
    const plus = document.createElement('button'); plus.type = 'button'; plus.className = 'perBtn'; plus.textContent = '＋';
    wrap.append(minus, inp, plus);
    const set = delta => { const v = clamp(Number(inp.value || 0) + delta); inp.value = v; obj[prop] = v; if (onChange) onChange(); };
    const commit = () => { obj[prop] = clamp(inp.value); inp.value = obj[prop]; if (onChange) onChange(); };
    minus.addEventListener('click', () => set(-1));
    plus.addEventListener('click', () => set(1));
    inp.addEventListener('change', commit);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { commit(); inp.blur(); } });
    return wrap;
  };

  const sep = document.createElement('span'); sep.className = 'perMark'; sep.textContent = '..';
  const grp = document.createElement('span'); grp.className = 'perGroup';
  grp.append(
    makeNum(loProp, '−x 方向下限（含 0 = 仅单元本身）'),
    sep,
    makeNum(hiProp, '+x 方向上限（含 0 = 仅单元本身）')
  );
  row.append(lab, grp);
  folder.$children.appendChild(row);          // 放进文件夹的可折叠内容区
  return row;
}
