// version.js -- 版本与发行元信息（**唯一来源**）
//
// 为什么要单独一个文件：以前版本号只写在 CHANGELOG / README 里，运行中的程序无法自证版本，
// 出图文件名、状态栏、bug 反馈都对不上号。现在代码、界面、文档三处都从这里取。
//
// 改版本号的步骤（别只改一处）：
//   1. 本文件的 VERSION
//   2. CHANGELOG.md 顶部加对应章节
//   3. README.md 的「版本」行
//   4. docs/ROADMAP.md 当前版本 / docs/ARCHITECTURE.md 当前版本（概览页另标历史快照）
//
// 版本线规划见 docs/ROADMAP.md：
//   v1 = 分子 / 晶体查看与渲染器（当前，已完成；MS / GROMACS / 晶系 / 布里渊区 / 周期折叠见 v1.12–v1.19）
//   v2 = 编辑器（改结构）
//   v3 = 计算化学 / 计算材料软件适配器（生成输入 + 解析输出）
//   v4 = 对话式 agent

/** 语义化版本号 */
export const VERSION = '1.22.25';

/** 版本线：v1 = 查看与渲染器 */
export const LINE = 'v1';

/** 应用名（与 index.html 的 <title> 保持一致） */
export const APP_NAME = '分子 / 晶体 Web 查看器';

/** 这一版的定位（一句话，给状态栏和「关于」用） */
export const TAGLINE = '交互预览 + 高清出图 + 多帧动画 + 3D/2D k-path';

/** 发行日期（YYYY-MM-DD；改动发布时更新） */
export const RELEASE_DATE = '2026-11-27';

/** 是否为正式发行版（false 表示开发中的快照） */
export const IS_RELEASE = true;

/** 完整版本串，如 `v1.19.0` */
export const VERSION_STRING = `v${VERSION}`;

/** 一行式标识，如 `分子 / 晶体 Web 查看器 v1.19.0（2026-11-20）` */
export const ABOUT = `${APP_NAME} ${VERSION_STRING}（${RELEASE_DATE}）`;

/** 打包自证用：给 __viewer 与自检脚本 */
export const appInfo = {
  name: APP_NAME,
  version: VERSION,
  versionString: VERSION_STRING,
  line: LINE,
  tagline: TAGLINE,
  releaseDate: RELEASE_DATE,
  isRelease: IS_RELEASE,
};
