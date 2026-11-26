// check_syntax.mjs -- 按 **ES 模块** 语法校验全部源码（浏览器是按 ESM 解析的）
//
// 为什么不能直接 `node --check src/xxx.js`：
//   项目没有 package.json 的 "type":"module"，node 会把这个 .js 当 CommonJS 解析，
//   于是某些错误（例如块注释里写了 a*/b*/c*，其中 */ 提前结束注释）**不会报错**，
//   但浏览器按 ES 模块解析时直接 SyntaxError → 整个模块加载失败 → 页面所有按钮失效。
//   （v1.21.0 踩过一次：reciprocal_view.js:71 的注释让初始化直接崩掉。）
//
// 做法：把每个 .js 复制成临时 .mjs 再 `node --check`，强制按 ESM 解析。
//
// 用法：node tools/check_syntax.mjs [目录...]   默认 src tools
// 退出码：0 全部通过；1 有文件报错

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['src', 'tools'];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p, out); }
    else if (/\.m?js$/.test(e.name)) out.push(p);
  }
  return out;
}

const tmp = os.tmpdir();
const files = dirs.flatMap(d => walk(path.resolve(root, d))).sort();
let bad = 0;

for (const f of files) {
  // 非模块文件（如 tools 下的浏览器页面脚本）也按 ESM 校验：本项目的 .js 全是模块
  const copy = path.join(tmp, `_syntax_${path.basename(f, path.extname(f))}_${process.pid}.mjs`);
  try {
    fs.copyFileSync(f, copy);
    execFileSync(process.execPath, ['--check', copy], { stdio: 'pipe' });
  } catch (e) {
    bad++;
    const msg = String(e.stderr || e.message || '').split('\n').slice(0, 6).join('\n');
    console.error(`FAIL  ${path.relative(root, f)}\n${msg}\n`);
  } finally {
    try { fs.unlinkSync(copy); } catch { /* ignore */ }
  }
}

console.log(`ESM 语法检查：${files.length} 个文件，失败 ${bad}`);
process.exit(bad ? 1 : (files.length ? 0 : 2));
