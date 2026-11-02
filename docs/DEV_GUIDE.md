# 开发指南（常见任务怎么改）

先读 [ARCHITECTURE.md](ARCHITECTURE.md) 的第 2 节（分层）与第 5 节（约定）。下面每个任务都给**可直接复制的代码**。

---

## 0. 三条心法

1. **改状态就改 `state`，改界面就改 `ui/`，别在业务代码里操作 DOM/控件。**
2. **app → ui 一律走 `hooks`**；view 之间共享可变对象一律走 `S` / `ENV` / `G`，不要复制引用。
   ⚠ 分子层与盒子层的状态**不是**单例，按子窗口存在 `pane.mol` / `pane.cell`，用 `molState(pane)` / `cellState(pane)` 取。
3. **改完跑一遍冒烟回归**（`node tools/regress.mjs`），它覆盖了周期镜像、透明出图、扩展点这些最容易坏的路径。

---

## 1. 加一个可调参数（最简单）

```js
// ① src/app/state.js —— 加字段（给个默认值）
export const state = {
  /* … */
  ghost: 0.5,
};

// ② src/ui/gui.js —— 在合适的文件夹里加一行
addFineTuneInline(
  U.envFolder.add(state, 'ghost', 0, 1, 0.01).name('示例参数').onChange(() => { /* 需要即时应用时 */ }),
  0.02,   // 「−/＋」按钮的步长
);
```

规则：
- 需要拖拽过程中实时生效 → 用 `.onChange()`；拖动结束才重建 → 用 `.onFinishChange()`（重活别放 `onChange`）。
- 加 `addFineTuneInline(ctrl, step)` 就有「−／＋」微调按钮。
- 需要内部 `.listen()` 的（会被程序改动显示值）记得 `.listen()`，否则界面不跟着变。
- 如果这个参数只影响显示对象、不改变几何，**不要**调 `frameCamera()`（会让视角跳）。

---

## 2. 改元素数据（加元素 / 换配色 / 调成键）

元素表只有一份：`src/io/periodic_table.js`。**不要**在别处再建表。

### 2.1 改某个现成元素的数值

找到 `RAW` 数组里对应的那一行，按列序改：

```
// Z   sym   name        zh    mass      vdw   rcov  val  conf        EN    cat        color
[  6, 'C',  'Carbon',   '碳',  12.011,   1.70, 0.76,  4, '2s2 2p2',  2.55, 'nonmetal', '#909090'],
//  ↑序数 ↑符号 ↑英文名  ↑中文 ↑原子量  ↑vdW  ↑共价  ↑价电子 ↑构型    ↑电负性 ↑分类    ↑CPK 色
```

`group` / `period` / `block` 是**推导**出来的（`groupOf` / `periodOf` / `blockOf`），不要手写。

### 2.2 加一种元素（例如补到 119 号）

`EL` 是按 `RAW` 逐行生成的，加一行即可；`EL[Z]` / `BY_SYMBOL` / `Z_OF` 会自动包含它。
唯一要注意的是 `periodOf` / `groupOf` 的边界表要跟着扩（第 8 周期目前按 7 周期处理）。

### 2.3 换配色方案 / 加配色方案

两套方案定义在 `VMD_OVERRIDE`（VMD 覆盖表）与每行的 `color` 列（CPK 基准）。
新增第三套：

```js
// 1) 在 periodic_table.js 里加覆盖表
const MY_SCHEME = { 6: [0.2, 0.2, 0.2], 8: [1, 0, 0] };

// 2) 建表处补一份
color: { cpk, vmd: VMD_OVERRIDE[r[C.Z]] || cpk, mine: MY_SCHEME[r[C.Z]] || cpk },

// 3) colorOf() 里加分支
return scheme === 'cpk' ? el.color.cpk : scheme === 'mine' ? el.color.mine : el.color.vmd;

// 4) app/state.js 的 ATOM_COLORS 里加一项（界面下拉自动出现）
export const ATOM_COLORS = { 'VMD Name（碳=青）': 'vmd', 'CPK / Jmol（碳=灰）': 'cpk', '我的配色': 'mine' };
```

配色切换走 `view/molecule.js` 的 `updateAtomColor()`：球/棍是材质着色 → 就地改 `material.color`，
**不用重建几何**；线式是顶点色（烘进 BufferGeometry）→ 调用方需 `buildMolecule()`。

### 2.4 调成键判据

默认值在 `periodic_table.js` 末尾：

```js
export const BOND = { min: 0.35, scale: 1.15, ionicExcluded: true };
```

- `scale`：上限系数 `d < scale × (rcov_i + rcov_j)`。调大补上偏长的键（如金属–金属、N–O 弱键），
  调小去掉勉强够到的接触。界面「成键比例」直接改 `state.bondScale`，不需要改代码。
- `min`：下限，排除重合副本（周期镜像平移量写错时最典型的症状就是一堆伪键）。
- `ionicExcluded`：是否排除碱/碱土金属（`IONIC` 集合，Be 不在里面）。

要按元素单独放宽（例如允许 S–S 长键），改 `shouldBond()`：

```js
export function shouldBond(Zi, Zj, d, opts) {
  const o = opts || BOND;
  // 特例：S–S 用更松的阈值（二硫键 2.05 Å）
  if ((Zi === 16 && Zj === 16)) return d > 0.35 && d < 2.20;
  ...
}
```

改完跑 `node tools/selftest.mjs`（第 5 节有成键判据的断言，会直接告诉你是哪条变了）。

---

## 3. 加一个输入格式

场景：要读 Gaussian `.log` / ORCA `.out` / VASP `OUTCAR` 的结构，或别的体数据格式。

```js
// src/io/format_registry.js 里已经导出 registerFormat，在任意模块顶部注册即可
import { registerFormat } from '../io/format_registry.js';

registerFormat({
  kind: 'orcar-out',                       // 唯一 id，会写进 cube.kind
  exts: ['.out'],
  sniff: (text) => ({ ok: /\* O   R   C   A \*/.test(text.slice(0, 4000)) }),
  parse: (text, name) => ({
    name,
    kind: 'orcar-out',
    atoms: parseAtoms(text),               // [{ Z, xyz:[x,y,z] }]，单位 Å
    hasGrid: false,                        // 没有体数据 → 不能抽等值面
    hasCell: false,                        // 没有晶胞 → 「周期性显示」自动隐藏
    dims: [1, 1, 1], origin: [0, 0, 0],
    axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    vol: new Float32Array(0), inBohr: false, n: 0,
  }),
});
```

- **顺序** = 尝试顺序；扩展名只决定「先试谁」，最终以 `sniff` 为准。
- `sniff` 要快、要保守（只做正则/前几千字符的检查），所有格式都嗅探失败才会报错。
- 体数据格式请照 `cube_reader.js` 里的 `readCube` / `readCHGCAR` 写，注意单位换算（Bohr / e·Bohr⁻³）。
- 纯结构文件**必须** `hasGrid: false`，否则会被当成等值面的数值来源。

### 3.1 两条硬规矩（v1.5.0 之后）

**① 按官方定义，不要按「能读出来」。**
写新解析器前，先去官方文档把格式规定抄进函数头注释（单位、列位、哪种字段可省、哪种写法等价），
再写代码。`io/` 里现有的 9 个格式都是这么做的，头部注释就是它们的「官方依据清单」。
历史上 7 处偏差里有 6 处是「像这样也能读出来」凑出来的 bug（最典型：POSCAR 的坐标约定用转置写法、
CIF 把 loop 体的每一行当一条记录、CRD 只认第 2 行是纯整数）。

**② 非致命问题用 `warnings` 上报，不要静默修。**
解析器在返回对象上加一个 `warnings: string[]` 即可，`app/actions.js` 会在 `rebuildAll` 之后
统一打到状态栏（并 `console.log`）。顺序很关键 —— 早打会被 `buildMolecule` 的状态刷新覆盖掉。

```js
return {
  /* …正常字段… */
  warnings: ['该 POSCAR 的分数坐标不符合官方约定，已按转置写法解释坐标…'],
  conventionFixed: true,        // 自定义标记，UI/测试可用
};
```

如果格式存在**结构性歧义**（同一串字节有两种合法解释），正确做法是：
按官方解释优先 → 用可量化的判据（如化学键长失配）发现异常 → 兜底修正 + **必须出警告**。
判据优先用**比值**而不是绝对阈值（见 `readPOSCAR` 的 `vaspConventionScores`）。

---

## 4. 加一个导出格式

```js
// src/io/writers.js
import { registerWriter } from '../io/writers.js';

registerWriter({
  id: 'pdb',
  label: 'PDB',
  ext: '.pdb',
  mime: 'text/plain;charset=utf-8',
  supports: (ctx) => ctx.atoms.length > 0,
  write: (ctx) => {
    const lines = [`HEADER    ${ctx.name}`];
    ctx.atoms.forEach((a, i) => {
      lines.push(
        `ATOM  ${String(i + 1).padStart(5)} ${a.label.padEnd(4)}MOL A   1    ` +
        a.xyz.map(v => v.toFixed(3).padStart(8)).join('') + '  1.00  0.00',
      );
    });
    lines.push('END');
    return lines.join('\n') + '\n';       // 也可以直接返回 Blob
  },
});
```

- `ctx` 由 `structureContext()` 提供：`{ name, atoms:[{Z,label,xyz}], cell, cube, state }`，**坐标单位 Å**。
- `cell` 是完整晶胞向量（不是格点步长），需要晶胞信息的格式（POSCAR / CIF）用它。
- 注册后**右键 → 导出 → 结构 → …** 会自动出现这一项，无需改菜单代码。
- 需要自定义文件名时在 `write` 里返回 `Blob`，或者直接改 `ext`。

---

## 5. 加一个功能面板（推荐做法）

后续版本的功能（v2 编辑分子、v3 生成输入/解析输出、v4 对话）都做成 feature，一个文件一个面板。

```js
// src/features/gen_gaussian.js
import { registerFeature } from './index.js';
import { buildInput } from '../compute/inputs.js';
import { structureContext } from '../io/writers.js';
import { saveText } from '../io/save_blob.js';

registerFeature({
  id: 'gen-gaussian',
  title: '生成 Gaussian 输入',
  order: 200,
  init({ folder, status }) {
    const opt = { route: '#p B3LYP/6-31G(d) opt freq', charge: 0, mult: 1 };
    folder.add(opt, 'route').name('Route 段');
    folder.add(opt, 'charge', -3, 3, 1).name('电荷');
    folder.add(opt, 'mult', 1, 5, 1).name('自旋多重度');
    folder.add({
      go: async () => {
        const ctx = structureContext();
        if (!ctx) { status('先在「分子来源」里选一个有原子的文件'); return; }
        const out = buildInput('gaussian-gjf', ctx, opt);
        if (!out) { status('生成失败（没有可用的生成器）'); return; }
        const f = out.files[0];
        const how = await saveText(f.text, f.name);
        status(how === 'saved' ? `已保存 ${f.name}（${out.note || ''}）`
             : how === 'downloaded' ? `已下载 ${f.name}` : '已取消');
      },
    }, 'go').name('▶ 生成并保存 .gjf');
  },
});
```

然后在 `src/main.js` 顶部加一行 import 就生效：

```js
import './features/gen_gaussian.js';   // ★ 注册一个功能面板（没有就删掉这一行）
```

`init(ctx)` 里可用的东西：

| 字段 | 内容 |
|---|---|
| `folder` | 本功能专属的 lil-gui 子文件夹 |
| `state` / `store` | 全局状态 / 数据 |
| `bus` | 事件总线（`bus.on(EV.CUBES_CHANGED, ...)`） |
| `hooks` | 界面刷新钩子 |
| `actions` | `loadFiles` / `rebuildAll` / `clearAll` / `removeCubeAt` … |
| `view` | `{ S, frameCamera, setViewPreset, setProjection, buildMolecule, renderOnce }`（`renderOnce` 现在就是 `renderAll`：按当前分屏把所有子窗口画一遍） |
| `ui.rebuild()` | 重建全部功能面板（注册新 feature 后调） |
| `status` | 状态栏输出 |

> 只有存在已注册的 feature 时，主面板末尾才会出现「功能 Features」文件夹；一个都没有时界面完全不变。

---

## 6. 加计算输入生成器 / 输出解析器

**输入**（`compute/inputs.js`）：

```js
registerInputGenerator({
  id: 'vasp-poscar',
  label: 'VASP POSCAR',
  program: 'vasp',
  supports: (ctx) => !!ctx.cell,             // 只有带晶胞的结构才显示
  options: [{ key: 'scale', label: '缩放', type: 'number', default: 1 }],
  build: (ctx, opt) => ({
    files: [{ name: 'POSCAR', text: makePoscar(ctx, opt) }],
    note: `${ctx.atoms.length} 原子`,
  }),
});
```
已内置 `gaussian-gjf` 作为参考实现（`buildInput('gaussian-gjf', ctx, {route, charge, mult})`）。

**输出**（`compute/outputs.js`）：

```js
registerOutputParser({
  id: 'vasp-outcar',
  label: 'VASP OUTCAR',
  exts: ['.outcar'],
  detect: t => /vasp\.\d|POSITION\s+TOTAL-FORCE/.test(t.slice(0, 4000)),
  parse: t => ({ program: 'vasp', energies: [...], geometry: {...} }),
});

// 使用
const r = parseOutput(text, 'OUTCAR');   // → { id, label, energies, ... } 或 null
```
已内置 `gaussian-log`（提取 SCF 能量 / 最后一段几何 / 振动频率）。

> 若输出文件里**含体数据、要直接画出来**（CHGCAR、cube），不要挂这里 —— 用第 3 节的 `registerFormat`。

---

## 7. 接 chat

本项目不内置 Key / 端点。两种接法：

```js
// ① 自建代理（推荐：Key 留在服务端）
import { registerChatAdapter, buildContextSummary } from '../chat/index.js';

registerChatAdapter({
  id: 'proxy',
  label: '本地代理',
  send: async (messages, { onDelta, signal }) => {
    const res = await fetch('http://127.0.0.1:9000/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages }),
      signal,
    });
    const data = await res.json();
    return data.reply;
  },
});

// ② 组装上下文（结构统计 + 等值面列表，不含体数据本身）
const sys = { role: 'system', content: '你是计算化学助手。\n\n' + buildContextSummary() };
const reply = await sendChat([sys, { role: 'user', content: '这个体系为什么用 0.001 的等值面？' }]);
```

注意：`buildContextSummary()` 只给**统计信息**（原子数、元素、晶胞、等值面参数），
不会把几十 MB 的网格塞进 prompt；需要具体数值时自己从 `__viewer.store` 取。

---

## 8. 调试与验证

**控制台**

```js
__viewer.state                        // 改任何参数
__viewer.store.cubes / .isos          // 数据
__viewer.S.renderer.info              // 显存统计（geometries / textures）
__viewer.buildMolecule()              // 快速重建
__viewer.buildContextSummary()        // 场景摘要（看数据对不对）
```

**URL 钩子**（只在带参时触发）
| 参数 | 作用 |
|---|---|
| `?load=/a.cube,/b.xyz` | 免手选直接载入（路径相对于站点根） |
| `?diag=1` | 12 秒后把所有 GUI 项名 + 关键可见性写进 `document.title` |
| `?shot=png` | 3 秒后出图，把字节数写进错误层 |
| `?proj=persp` / `?bgMode=gradient` | 预设投影 / 背景 |
| `?testmodes=1` | 用合成分子遍历四种显示模式 |

**无头回归**

```bash
powershell -NoProfile -ExecutionPolicy Bypass -File serve.ps1 -Port 8000 -NoOpen
# 另一终端：
msedge --headless=new --no-proxy-server --disable-sync --disable-extensions \
       --disable-gpu --enable-unsafe-swiftshader \
       --remote-debugging-port=9282 --user-data-dir=C:/tmp/edgeTest about:blank
node tools/regress.mjs --base http://127.0.0.1:8000
```

无头踩坑备忘：
- **必须加 `--no-proxy-server`**（环境里若有 `HTTP_PROXY`，连 127.0.0.1 也会 502）。
- 页面有 `requestAnimationFrame` 常驻循环时，`--virtual-time-budget` / `--dump-dom` 可能挂住；
  用 CDP 轮询 `Runtime.evaluate` 更稳。
- 改完 `lib/*.js` 或 `src/*.js` 后，先 `Network.setCacheDisabled({cacheDisabled:true})` 再 `Page.navigate`，
  否则拿到的是旧模块（这个坑非常浪费时间）。
- `--screenshot` 必须给**绝对路径**；纯 DOM 页可以干净退出，WebGL 页建议读日志后 `taskkill`。

---

## 9. 改坐标轴导航器（一个「自绘 + 自接事件」的控件范例）

左下角那个 Blender 风格轴导航器是**唯一不经过 lil-gui、自己接管鼠标**的控件，改它或者照着它做新控件，
看这几处就够：

| 想改什么 | 改哪里 |
|---|---|
| 轴的颜色 / 字母 | `view/gizmo.js` 的 `AXIS_DEF`（`color` / `label`） |
| 球 / 环 / 杆的粗细 | `BALL_R`、`RING_R`、`STEM_R` |
| 导航器大小、边距 | `drawGizmo()` 里的 `size = max(140, min(200, …))` 与 `m = 14` |
| 拖动灵敏度 | `view/camera.js` 的 `ORBIT_SPEED`（`π/300` ≈ 拖 300 px 转半圈） |
| 悬停反馈 | `setHover()` / `restoreHandle()`（球放大 1.28×，环不透明度 1.0） |
| 事件接线 | `app/bindings.js` 的 `bindGizmoNav()` |

**照抄时必须守住的 5 条**（每条都是踩过的坑，细节见 ARCHITECTURE §5.12）：

1. 事件要监听 **`window` 的捕获阶段**（第三个参数 `true`）并 `stopPropagation()`，
   否则 `OrbitControls` 也会拿到这次 `pointerdown`，位移被应用两次 → 「转得飞快 + 抖动」。
2. 命中测试用**屏幕空间最近距离**（`project(cam)` 后比像素），不要用 `Raycaster`。
3. 所有子物体 `depthTest: false` 时必须**全部标 `transparent: true`**，靠 `renderOrder` 排序；
   留一个不透明就会被后画的半透明物体盖住。
4. 每帧要反向对齐主相机的物体（`G.root`），**灯光不能挂在它下面** —— 否则高光随视角转、永远是平的。
5. 只影响「画不画」的开关（`state.showAxes`）走 `renderAll()` 里的判断，**不要 `frameCamera()`**，
   否则视角会被重置。

> **动相机 up 之前先读这条**：本项目的世界「上」是 **+Z**（`view/scene.js` 的 `WORLD_UP`，晶体学惯例），
> 不是 three.js 默认的 +Y。而且 **OrbitControls 只在构造时读一次 `object.up`**（烘成内部 `_quat`），
> 所以改完 `camera.up` 必须调 `syncOrbitAxis()`，否则会出现「画面是 Z-up、拖动却绕 Y 轴转」。
> 详见 ARCHITECTURE §5.11。

**改完怎么验**（3 分钟）：

```bash
# 起服务器 + 无头 Edge（见上一节），然后：
node tools/regress.mjs --base http://127.0.0.1:8000
# 里面已有 3 项导航器断言：6 个轴标记 + 3 个负轴环齐全 / 拖动 Δθ 精确（不翻倍）/ 点 +X 后方向为 (1,0,0)
```

控制台手验：

```js
__viewer.gizmo.handles.length                     // 应为 6（3 球 + 3 环）
__viewer.gizmo.rect                               // 视口矩形（CSS px，y 从画布底部算）
__viewer.hitTest(x, y, __viewer.S.renderer.domElement)   // 手动命中测试
__viewer.orbitBy(30, 0)                           // 直接转；点一下应正好 0.3142 rad
```

> 需要确认「出图里没有导航器」时，**不要**数左下角的彩色像素（分子/等值面本身就可能占在那里）。
> 正确判据：同一画面分别 `state.showAxes = true / false` 各导一张图，**逐像素比较应完全一致**。

---

## 10. 代码风格约定

- **注释写中文、写「为什么」**：约束条件、踩过的坑、不明显的取舍。显而易见的「赋值」不需要注释。
- **错误要落地**：用户能看到 → `fail()`（红色层）或 `status()`（状态栏）；开发者要能看到 → `console.error`。
- **重活要包遮罩**：`showBusy/hideBusy` 成对（可嵌套），前先 `await busyYield()` 让旋转圈刷出来。
- **异步别静默失败**：`try/catch` 里至少要 `console.error`，否则用户只会看到「点了没反应」。
- **不要新增全局变量**：状态进 `state`，数据进 `store`，视图对象进 `S`/`ENV`，界面对象进 `U`。
  属于某个子窗口的东西（分子层、盒子层、相机、控制器）放 `view/panes.js` 造的 pane 对象上。
- **命名**：`buildXxx` 建对象、`refreshXxx` 只改界面、`disposeXxx` 只释放、`planXxx` 是纯计算。

### 相机这块的三个「必须一起做」

1. **改了视口宽高比，必须同时写投影矩阵**：正交相机的可见区域只看 `left/right/top/bottom`，
   与 viewport 无关。只改 `pane.aspect` 不改相机 → 画面被拉伸（1.7.0 踩过，见 CHANGELOG 1.8.0）。
   统一走 `view/camera.js` 的 `refitAll()`（= `syncAspects()` + `updateFrustumAll()`），
   `setSplit` / `onResize` / `renderAll` 每帧都用它。
2. **改了 `camera.up`，必须 `syncOrbitAxis(pane)`**：`OrbitControls` 只在构造时把 `up` 烘成内部 `_quat`。
3. **要动非活动子窗口的相机，必须先 `panes.setActive(它)`**，否则改的是 `S.camera`（活动那个）。
