// hooks.js -- UI 刷新钩子（解耦 app/ ⇄ ui/）
//
// 问题：ui/gui.js 需要调用 actions（点按钮 → loadFiles / addIso…），
//       而 actions 又需要让界面刷新（下拉框选项变了、等值面文件夹要重建…）。
//       若 actions 直接 import ui/gui.js 就成环（ESM 循环虽然能跑，但初始化顺序极易踩坑）。
//
// 方案：ui/ 在装配完成后把自己的刷新函数注册进 hooks；app/ 只调用 hooks.xxx。
//       默认实现是空函数 —— 所以在 ui 尚未装配时调用也安全（无副作用）。
//
// 新增一种「需要被 app 触发的界面刷新」时：在这里加一个空函数，在 ui/gui.js 末尾赋值。

export const hooks = {
  /** 刷新「分子来源」等下拉框的选项 */
  refreshMolCubeDropdown() {},

  /** 刷新分子相关控件显示（分子来源/模式/球大小…） */
  refreshMolUI() {},

  /** 「周期性显示」与晶胞盒子三件套的可用性（无晶胞文件 → 隐藏） */
  refreshMolPeriodicUI() { return false; },

  /** 按背景模式 / 投影方式显示或隐藏对应控件 */
  refreshEnvUI() {},

  /** 按着色方式显示/隐藏某条等值面的控件 */
  refreshIsoCtrlUI(_iso) {},

  /** 重建全部等值面文件夹（文件增删后下拉项变化时必须重建） */
  rebuildIsoGUI() {},

  /**
   * **只拆不建**：销毁当前（活动子窗口的）等值面文件夹，不重建。
   * 切换子窗口时必须用这个 —— 用 rebuildIsoGUI 会在「拆掉旧窗口的」之后
   * 立刻又按旧窗口的 store.isos 建回来，等于没拆（旧窗口的面板就留在新窗口上了）。
   */
  destroyIsoGUI() {},

  /** 为一条等值面创建控件文件夹 */
  makeIsoFolder(_iso) {},

  /** 刷新某条等值面的 lo/hi 输入框显示值 */
  refreshRangeUI(_iso) {},

  /** 重新构建「功能」面板（features/ 注册的功能变化后调用） */
  rebuildFeaturePanels() {},

  /** 重建顶部标签栏（子窗口增删/改名/切换/分屏模式变化后调用） */
  refreshTabs() {},

  /** 刷新「联动」开关的外观（按住 A / 点按钮 / 菜单切换后调用） */
  refreshSyncBtn() {},
};
