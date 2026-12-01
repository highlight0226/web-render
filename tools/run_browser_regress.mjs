// run_browser_regress.mjs -- 一键跑全部「浏览器 / CDP」回归
//
// 这些回归（regress*.mjs）需要三样东西，手工准备很啰嗦：
//   1) 静态服务器（本项目零依赖，任意 http 服务器都行，根目录必须是 web-render/）
//   2) 带 --remote-debugging-port 的浏览器（无头 Edge/Chrome 即可）
//   3) 再逐个 node tools/regress*.mjs
// 本脚本把这三步包起来：起服务器 → 起无头浏览器 → 等 CDP 就绪 → 串行跑 → 清理。
//
// 用法：
//   node tools/run_browser_regress.mjs                # 全部
//   node tools/run_browser_regress.mjs regress_2d_cif # 只跑一个
//   node tools/run_browser_regress.mjs --keep         # 跑完不关服务器/浏览器（便于手动排查）
//   node tools/run_browser_regress.mjs --port 8000 --cdp 9282
//
// 前置：本机装了 Edge 或 Chrome；python（用于静态服务器）或 node 自带的简易服务器。
// 退出码：0 全过 / 2 有失败。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(argOf('--port', 8000));
const CDP = Number(argOf('--cdp', 9282));
const KEEP = argv.includes('--keep');

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 把当前 CDP page 重置到 about:blank。
 * 连续跑多个 regress 时，上一个脚本留下的 __viewer / 定时器 / 场景会污染下一个脚本的 boot
 * （偶发某个 boot 24s 内载不进夹具，导致整段测试被跳过、项数莫名少 2）。
 */
async function resetPage() {
  try {
    const tabs = await (await fetch(`http://127.0.0.1:${CDP}/json`)).json();
    const page = tabs.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
    if (!page) return;
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('CDP reset timeout')), 3000);
      ws.addEventListener('open', () => { clearTimeout(t); res(); }, { once:true });
      ws.addEventListener('error', e => { clearTimeout(t); rej(e); }, { once:true });
    });
    ws.send(JSON.stringify({ id: 1, method: 'Page.enable' }));
    ws.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: { url: 'about:blank' } }));
    await sleep(250);
    ws.close();
  } catch { }
}

/** 端口是否已被占用（占用就认为「用户已经起好了」，不再自己拉） */
function portBusy(port) {
  return new Promise(resolve => {
    const s = net.connect({ port, host: '127.0.0.1' }, () => { s.end(); resolve(true); });
    s.on('error', () => resolve(false));
    s.setTimeout(700, () => { s.destroy(); resolve(false); });
  });
}

/** 找一个可用的浏览器（Edge / Chrome） */
function findBrowser() {
  const cands = [
    process.env.BROWSER_PATH,
    // Windows
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    // Linux
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of cands) { try { if (fs.existsSync(p)) return p; } catch { } }
  // PATH 兜底（不依赖 which/command -v 外部命令）
  for (const name of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge']) {
    try {
      const hits = (process.env.PATH || '').split(path.delimiter)
        .map(d => path.join(d, name)).filter(p => { try { return fs.existsSync(p); } catch { return false; } });
      if (hits.length) return hits[0];
    } catch { }
  }
  return null;
}

const children = [];
function launch(cmd, args, opts = {}) {
  const c = spawn(cmd, args, { stdio: 'ignore', ...opts });
  children.push(c);
  return c;
}
function cleanup() {
  for (const c of children) {
    try {
      if (process.platform === 'win32' && c.pid) spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
      else c.kill('SIGKILL');
    } catch { }
  }
  children.length = 0;
}

// ---- 1. 静态服务器 ----
let serverPid = null;
if (await portBusy(PORT)) {
  console.log(`[skip] 端口 ${PORT} 已有服务在跑，直接复用`);
} else {
  const py = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', 'print(1)'], { stdio: 'ignore' });
  if (py.status === 0) {
    const c = launch(process.platform === 'win32' ? 'python' : 'python3',
      ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: root });
    serverPid = c.pid;
    console.log(`[ok] 静态服务器 http://127.0.0.1:${PORT}/（python，pid ${c.pid}）`);
  } else {
    // 没有 python：用 node 起一个最小静态服务器（含目录列表，regress_2d_cif 会 fetch 目录）
    const c = launch(process.execPath, ['-e', `
      const http=require('http'),fs=require('fs'),p=require('path');
      const root=${JSON.stringify(root)};
      http.createServer((q,s)=>{
        let u=decodeURIComponent(q.url.split('?')[0]);
        if(u.split(/[\\/]/).includes('..')){s.writeHead(403).end();return;}
        const f=p.join(root,u);
        if(!(f===root || f.startsWith(root+p.sep))){s.writeHead(403).end();return;}
        fs.stat(f,(e,st)=>{
          if(e){s.writeHead(404).end();return;}
          if(st.isDirectory()){
            const list=fs.readdirSync(f).map(n=>'<a href="'+n+'">'+n+'</a>').join('<br>');
            s.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end('<html><body>'+list+'</body></html>');
          } else {
            const mime=/\\.(js|mjs)$/.test(f)?'text/javascript':/\\.html?$/.test(f)?'text/html':/\\.css$/.test(f)?'text/css':'application/octet-stream';
            s.writeHead(200,{'Content-Type':mime}).end(fs.readFileSync(f));
          }
        });
      }).listen(${PORT},'127.0.0.1');
    `], { cwd: root });
    serverPid = c.pid;
    console.log(`[ok] 静态服务器 http://127.0.0.1:${PORT}/（node 内置，pid ${c.pid}）`);
  }
  // 等服务器就绪
  let ok = false;
  for (let i = 0; i < 40; i++) { if (await portBusy(PORT)) { ok = true; break; } await sleep(200); }
  if (!ok) { console.error('[fail] 静态服务器没起来'); cleanup(); process.exit(2); }
}

// ---- 2. 无头浏览器 ----
if (await portBusy(CDP)) {
  console.log(`[skip] CDP 端口 ${CDP} 已有浏览器，直接复用`);
} else {
  const exe = findBrowser();
  if (!exe) {
    console.error('[fail] 没找到 Edge/Chrome。可设环境变量 BROWSER_PATH 指向浏览器可执行文件。');
    if (serverPid && !KEEP) cleanup();
    process.exit(2);
  }
  launch(exe, [
    '--headless=new', '--no-proxy-server', '--disable-sync', '--disable-extensions',
    '--disable-gpu', '--enable-unsafe-swiftshader',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${path.join(os.tmpdir(), `web-render-cdp-profile-${CDP}-${process.pid}`)}`,
    'about:blank',
  ]);
  console.log(`[ok] 无头浏览器（${path.basename(exe)}，CDP ${CDP}）`);
}

// 等 CDP 可访问
let cdpOk = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(`http://127.0.0.1:${CDP}/json/version`); if (r.ok) { cdpOk = true; break; } } catch { }
  await sleep(300);
}
if (!cdpOk) { console.error('[fail] CDP 未就绪'); if (!KEEP) cleanup(); process.exit(2); }

// ---- 3. 串行跑回归 ----
const ALL = ['regress', 'regress_features', 'regress_ms_crystal', 'regress_bz_kpath', 'regress_2d_cif', 'regress_animation', 'regress_wrap_perf'];
const picked = argv.filter(a => /^regress/.test(a));
const list = picked.length ? picked : ALL;

const results = [];
for (const name of list) {
  const file = path.join(here, `${name}.mjs`);
  if (!fs.existsSync(file)) {
    console.log(`[miss] ${name}.mjs 不存在，计为失败`);
    results.push({ name, code: 2, skipped:false });
    continue;
  }
  process.stdout.write(`\n──── ${name} ────\n`);
  await resetPage();      // 清掉上一个脚本的页面状态，避免偶发跳项
  const r = await new Promise(res => {
    const c = spawn(process.execPath, [file, '--cdp', String(CDP), '--base', `http://127.0.0.1:${PORT}`],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', d => { out += d; process.stdout.write(d); });
    c.stderr.on('data', d => process.stderr.write(d));
    c.on('exit', code => res({ code, out }));
  });
  // 脚本自己打印 SKIP（如缺大夹具）时也算跳过，不要标成 PASS 误导
  results.push({ name, code: r.code, skipped: /^SKIP/m.test(r.out) });
}

// ---- 4. 汇总 ----
console.log('\n════════ 汇总 ════════');
for (const r of results) {
  // 0 = 全过；2 = 有失败项；其它非 0 退出码 = 失败（含缺夹具/脚本崩溃）
  // 只有「显式打印 SKIP 且退出码 0」算跳过；崩溃/未捕获异常(code 1)一律算失败
  const skipped = r.code === 0 && r.skipped;
  const tag = r.code === 2 || (r.code !== 0 && !skipped) ? 'FAIL' : skipped ? 'SKIP' : 'PASS';
  const note = tag === 'FAIL' ? '（有失败项）' : tag === 'SKIP' ? '（缺夹具等前置，已跳过）' : '';
  console.log(`${tag}  ${r.name}${note}`);
}
const bad = results.filter(r => r.code === 2 || (r.code !== 0 && !(r.code === 0 && r.skipped)));
if (!KEEP) { cleanup(); console.log('\n[ok] 已关闭本次启动的服务器与浏览器'); }
else console.log(`\n[keep] 服务器/浏览器保留运行：http://127.0.0.1:${PORT}/  CDP ${CDP}`);
process.exit(bad.length ? 2 : 0);
