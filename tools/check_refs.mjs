// check_refs.mjs -- 静态检查"调用了却没 import/定义"的顶层标识符
//
// 为什么需要：`node --check` 只查语法，抓不到 `buildSymmetry()` 这类未定义调用
//   —— v1.21.3 的页面初始化失败就是它（molecule.js 调了但没 import）。
// 做法：极简词法扫描（去注释/字符串）→ 收集 import 名 + 本文件声明名 → 找出被调用/引用的未知标识符。
// 只报**明确是函数调用**的未知名，误报少；白名单放全局对象（window/document/Math/THREE...）。
//
// 用法：node tools/check_refs.mjs [目录...]   默认 src
// 退出码：0 无问题；1 有可疑未定义调用；2 零覆盖（目录不存在/无 .js 文件）

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['src'];
const GLOBAL = new Set([
  'window','document','console','Math','JSON','Object','Array','Number','String','Boolean','Date','Map','Set',
  'Promise','Symbol','BigInt','RegExp','Error','TypeError','Float32Array','Float64Array','Uint8Array','Int16Array',
  'Uint16Array','Int32Array','Uint32Array','ArrayBuffer','DataView','performance','requestAnimationFrame',
  'cancelAnimationFrame','setTimeout','clearTimeout','setInterval','clearInterval','fetch','URL','Blob','File',
  'FileReader','Image','Worker','TextEncoder','TextDecoder','AbortController','structuredClone','queueMicrotask',
  'if','for','while','switch','catch','return','typeof','instanceof','new','function','class','await','async',
  'import','export','default','from','let','const','var','this','super','true','false','null','undefined','NaN','Infinity',
]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(p, out); }
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

// 去块注释 / 行注释 / 字符串（保留换行以便行号对齐）
function strip(src) {
  let out = '', i = 0, n = src.length;
  while (i < n) {
    const c = src[i], d = src[i+1];
    if (c === '/' && d === '*') { out += '  '; i += 2; while (i < n && !(src[i] === '*' && src[i+1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; } out += '  '; i += 2; continue; }
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += ' '; i++;
      while (i < n) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        if (src[i] === q) { out += ' '; i++; break; }
        // 模板串里的 ${...} 保留（里面有真实代码）
        if (q === '`' && src[i] === '$' && src[i+1] === '{') {
          out += '${'; i += 2; let depth = 1;
          while (i < n && depth > 0) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') { depth--; if (!depth) { out += '}'; i++; break; } }
            out += src[i++];
          }
          continue;
        }
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}


// 收集全项目 export 的函数名 → 这些是"跨模块可用"的候选
const exported = new Map();
const allFiles = dirs.flatMap(d => walk(path.resolve(root, d)));
for (const f of allFiles) {
  const code = strip(fs.readFileSync(f, 'utf8'));
  for (const m of code.matchAll(/\bexport\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) {
    if (!exported.has(m[1])) exported.set(m[1], []);
    exported.get(m[1]).push(path.relative(root, f));
  }
  for (const m of code.matchAll(/\bexport\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\([^)]*\)|[\w$]+)\s*=>/g)) {
    if (!exported.has(m[1])) exported.set(m[1], []);
    exported.get(m[1]).push(path.relative(root, f));
  }
}

let bad = 0;
for (const f of allFiles) {
  const raw = fs.readFileSync(f, 'utf8');
  const code = strip(raw);
  const imported = new Set();
  for (const m of raw.matchAll(/import\s+([\s\S]*?)\s+from\s+['"][^'"]+['"]/g)) {
    for (const nm of m[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (!['as','type'].includes(nm[1])) imported.add(nm[1]);
    }
  }
  const declared = new Set(imported);
  for (const m of code.matchAll(/\b(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);
  // 本文件内 export 的也算有定义
  for (const m of code.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1]);

  const lines = code.split('\n');
  const rawLines = raw.split('\n');
  for (let li = 0; li < lines.length; li++) {
    for (const m of lines[li].matchAll(/(^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const nm = m[2];
      if (declared.has(nm) || !exported.has(nm)) continue;   // 只关心"别的模块导出了、这里却没引入"
      // 排除对象里的方法定义 `foo() {}`（不是调用）
      const after = lines[li].slice(m.index + m[0].length).trimStart();
      // 方法定义 `foo() {}` / `foo() {},` 的特征：调用括号后紧跟 { 或 ,（调用后面通常是 ; 或 ) 或 .）
      const tail = after.trimStart();
      // 方法定义 foo() {} / foo() {}, 的 tail 从 `(` 之后开始，所以形如 `) {},` —— 也要排除
      if (tail.startsWith('{') || tail.startsWith(',') || tail.startsWith('=>')
        || /^\)\s*\{\s*\},?\s*$/.test(tail)) continue;
      // hooks.js 的占位对象方法 `refreshXxxUI() {}` / `stopAllPlay() {},`。
      // 必须用 strip 后的 lines[li]（与 li 同源）；用 rawLines[li] 会因 strip 删行而错位 → 误报。
      if (f.replace(/\\/g,'/').endsWith('app/hooks.js') && /^\s*\w+\(\)\s*\{\s*\},?$/.test(lines[li] || '')) continue;
      console.error(`跨模块函数未 import  ${path.relative(root, f)}:${li+1}  ${nm}()  定义于 ${exported.get(nm).join(',')}`);
      console.error(`    ${(rawLines[li] || '').trim().slice(0, 100)}`);
      bad++;
    }
  }
}
console.log(`未定义调用检查：${bad} 个可疑（扫描 ${allFiles.length} 文件）`);
process.exit(bad ? 1 : (allFiles.length ? 0 : 2));
