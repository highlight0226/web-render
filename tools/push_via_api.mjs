// push_via_api.mjs -- 通过 GitHub REST API 推送（绕过 git 的 HTTPS 推送）
//
// 为什么需要它：本机 `git push`（github.com:443）会触发网络重置，连浏览器都受影响；
// 而 api.github.com 稳定可用。此脚本用 Git Data API 完成同样的推送，并内置
// 「连接是否被重置」的检测 —— 一旦发现异常立即中止，不重试、不持续触发。
//
// 用法：
//   node tools/push_via_api.mjs --probe              # 只检测 API 连通（判断是否被重置）
//   node tools/push_via_api.mjs --dry-run            # 只算差异，不写远端
//   node tools/push_via_api.mjs                      # 推送当前 HEAD 到 origin/main
//   node tools/push_via_api.mjs --branch dev         # 推到其它已存在的分支
//   node tools/push_via_api.mjs --tag v1.22.26       # 推送并创建/更新该 tag
//   node tools/push_via_api.mjs --force              # 允许非快进（远端有本地没有的提交）
//
// 退出码：0 成功/已是最新；2 网络被重置或推送失败；3 需要 --force（历史分叉）；4 用法/凭证问题
//
// 凭证：优先 env GITHUB_TOKEN / GH_TOKEN，否则用 `git credential fill` 取。

import { execFileSync } from 'node:child_process';

const API = (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/$/, '');
const ARGS = process.argv.slice(2);
const has = (f) => ARGS.includes(f);
const valOf = (f, d = null) => { const i = ARGS.indexOf(f); return i >= 0 && ARGS[i + 1] ? ARGS[i + 1] : d; };

/** 网络错误判定：这些是"连接被重置/不可达"，不是业务错误 */
const NET_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'UND_ERR_SOCKET']);

function fail(code, msg) { console.error(msg); process.exit(code); }

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: opts.binary ? 'buffer' : 'utf8', maxBuffer: 64 << 20, ...opts });
}

function getToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN.trim();
  try {
    // 直接喂 stdin，避免依赖 shell 的 printf（Windows cmd 没有）
    const out = execFileSync('git', ['credential', 'fill'], {
      input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', timeout: 30000,
    });
    const m = out.match(/^password=(.*)$/m);
    if (m) return m[1].trim();
  } catch { /* 落到下面 */ }
  return null;
}

function getRepo() {
  const url = git(['remote', 'get-url', 'origin']).trim();
  const m = url.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/);
  if (!m) fail(4, `无法从 origin 解析仓库：${url}`);
  return `${m[1]}/${m[2]}`;
}

let TOKEN = null;
/** 单次 API 调用；网络异常返回 {net:true, code} 而不是抛出，便于统一判定"被重置" */
async function api(method, p, body) {
  const init = {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'viewer-push-script',
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  let res;
  try {
    res = await fetch(API + p, init);
  } catch (e) {
    const c = e?.cause;
    const code = c?.code || c?.errors?.[0]?.code || e?.code || 'UNKNOWN';
    return { net: true, code, message: c?.message || e?.message || String(e) };
  }
  let data = null;
  const text = await res.text().catch(() => '');
  if (text) { try { data = JSON.parse(text); } catch { data = { raw: text }; } }
  return { net: false, status: res.status, data };
}

/** 探测连通：GET /rate_limit（轻量、不写数据） */
async function probe() {
  const r = await api('GET', '/rate_limit');
  if (r.net) return { ok: false, reason: `连接失败（${r.code}）`, detail: r.message };
  if (r.status !== 200) return { ok: false, reason: `HTTP ${r.status}`, detail: JSON.stringify(r.data).slice(0, 200) };
  return { ok: true, remaining: r.data?.rate?.remaining ?? '?' };
}

async function main() {
  const repo = getRepo();
  const branch = valOf('--branch', 'main');
  const localHead = git(['rev-parse', 'HEAD']).trim();
  const shortHead = localHead.slice(0, 7);
  TOKEN = getToken();
  if (!TOKEN) fail(4, '没有可用凭证：设置 GITHUB_TOKEN，或先让 git credential 存好 token');

  console.log(`仓库 ${repo}  分支 ${branch}  本地 HEAD ${shortHead}`);

  // 0) 探测
  console.log('探测 api.github.com …');
  const pr = await probe();
  if (!pr.ok) {
    console.error(`✗ API 不可用：${pr.reason}${pr.detail ? ' — ' + pr.detail : ''}`);
    console.error('  判定：网络被重置/不可达。已中止，未做任何写入。稍后再试，不要改用 git push。');
    process.exit(2);
  }
  console.log(`✓ API 可用（剩余配额 ${pr.remaining}）`);
  if (has('--probe')) return;

  // 1) 远端 main
  const refRes = await api('GET', `/repos/${repo}/git/ref/heads/${branch}`);
  if (refRes.net) fail(2, `✗ 读取远端 ${branch} 时连接被重置（${refRes.code}）。已中止。`);
  if (refRes.status === 404) fail(4, `✗ 远端没有 ${branch} 分支（脚本只推送已存在的分支）`);
  if (refRes.status !== 200) fail(2, `✗ 读取远端 ${branch} 失败：HTTP ${refRes.status}`);
  const remoteSha = refRes.data.object.sha;
  console.log(`远端 ${branch} ${remoteSha.slice(0, 7)}`);

  if (remoteSha === localHead) {
    console.log('✓ 已是最新（远端 main == 本地 HEAD），无需推送');
    await maybeTag(repo, localHead);
    return;
  }

  // 2) 快进检查
  let ancestor = false;
  try { git(['merge-base', '--is-ancestor', remoteSha, localHead]); ancestor = true; } catch { ancestor = false; }
  if (!ancestor && !has('--force')) {
    console.error(`✗ 历史分叉：远端 ${remoteSha.slice(0, 7)} 不是本地 ${shortHead} 的祖先。`);
    console.error('  确认要覆盖远端时加 --force；否则先 merge/rebase。已中止。');
    process.exit(3);
  }
  if (!ancestor) console.log('⚠ 非快进：--force 已指定，将以本地 HEAD 覆盖 main');

  // 3) 差异清单（远端 → 本地）
  const diff = git(['diff', '--name-status', remoteSha, localHead]).trim();
  const lines = diff ? diff.split('\n').map(l => l.split('\t')) : [];
  const puts = lines.filter(([st]) => st !== 'D');
  console.log(`差异：${puts.length} 个新增/修改，${lines.length - puts.length} 个删除${has('--dry-run') ? '（dry-run，不写入）' : ''}`);

  if (has('--dry-run')) {
    for (const [st, p] of lines) console.log(`  ${st}  ${p}`);
    return;
  }

  // 4) 上传 blob
  const entries = [];
  let done = 0;
  for (const [st, p] of lines) {
    if (st === 'D') { entries.push({ path: p, mode: '100644', type: 'blob', sha: null }); continue; }
    const content = git(['show', `${localHead}:${p}`], { binary: true });
    const mode = git(['ls-tree', localHead, '--', p]).trim().split(/\s+/)[0] || '100644';
    const r = await api('POST', `/repos/${repo}/git/blobs`,
      { content: content.toString('base64'), encoding: 'base64' });
    if (r.net) fail(2, `✗ 上传 ${p} 时连接被重置（${r.code}）。已中止，远端未更新。`);
    if (r.status !== 200 && r.status !== 201) fail(2, `✗ 上传 ${p} 失败：HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    entries.push({ path: p, mode, type: 'blob', sha: r.data.sha });
    if (++done % 10 === 0) console.log(`  已上传 ${done}/${lines.length}`);
  }
  console.log(`  已上传 ${lines.length}/${lines.length} 个 blob`);

  // 5) tree（以远端 tree 为 base）
  const remoteCommit = await api('GET', `/repos/${repo}/git/commits/${remoteSha}`);
  if (remoteCommit.net) fail(2, `✗ 读取远端 commit 时连接被重置（${remoteCommit.code}）。已中止。`);
  if (remoteCommit.status !== 200) fail(2, `✗ 读取远端 commit 失败：HTTP ${remoteCommit.status}`);
  const baseTree = remoteCommit.data.tree.sha;

  const treeRes = await api('POST', `/repos/${repo}/git/trees`, { base_tree: baseTree, tree: entries });
  if (treeRes.net) fail(2, `✗ 建 tree 时连接被重置（${treeRes.code}）。已中止。`);
  if (treeRes.status !== 200 && treeRes.status !== 201) fail(2, `✗ 建 tree 失败：HTTP ${treeRes.status} ${JSON.stringify(treeRes.data).slice(0, 200)}`);
  console.log(`tree ${treeRes.data.sha.slice(0, 7)}`);

  // 6) commit（沿用本地 message 与作者信息）
  const raw = git(['cat-file', 'commit', localHead], { binary: true });
  const sep = raw.indexOf('\n\n');
  const message = raw.slice(sep + 2).toString('utf8');
  const header = raw.slice(0, sep).toString('utf8');
  const pick = (key) => {
    const m = header.match(new RegExp(`^${key} (.+?) <(.+?)> (\\d+) ([+-]\\d{4})$`, 'm'));
    if (!m) return null;
    const d = new Date(Number(m[3]) * 1000);
    const off = m[4];
    const sign = off[0] === '-' ? -1 : 1;
    const hh = Number(off.slice(1, 3)), mm = Number(off.slice(3, 5));
    const local = new Date(d.getTime() + sign * (hh * 60 + mm) * 60000);
    const pad = (n) => String(n).padStart(2, '0');
    const iso = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T` +
      `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}${off.slice(0, 3)}:${off.slice(3)}`;
    return { name: m[1], email: m[2], date: iso };
  };
  const author = pick('author'), committer = pick('committer');

  const body = { message, tree: treeRes.data.sha, parents: [remoteSha] };
  if (author) body.author = author;
  if (committer) body.committer = committer;

  const commitRes = await api('POST', `/repos/${repo}/git/commits`, body);
  if (commitRes.net) fail(2, `✗ 建 commit 时连接被重置（${commitRes.code}）。已中止，远端未更新。`);
  if (commitRes.status !== 200 && commitRes.status !== 201) fail(2, `✗ 建 commit 失败：HTTP ${commitRes.status} ${JSON.stringify(commitRes.data).slice(0, 300)}`);
  const newSha = commitRes.data.sha;
  console.log(`commit ${newSha.slice(0, 7)}`);

  // 7) 更新 main
  const upd = await api('PATCH', `/repos/${repo}/git/refs/heads/${branch}`, { sha: newSha, force: !!has('--force') || !ancestor });
  if (upd.net) fail(2, `✗ 更新 ${branch} 时连接被重置（${upd.code}）。远端仍是 ${remoteSha.slice(0, 7)}。`);
  if (upd.status !== 200 && upd.status !== 201) fail(2, `✗ 更新 ${branch} 失败：HTTP ${upd.status} ${JSON.stringify(upd.data).slice(0, 300)}`);
  console.log(`✓ ${branch} → ${newSha.slice(0, 7)}`);

  await maybeTag(repo, localHead);
}

/** --tag <name>：创建/更新 annotated tag 指向本地 HEAD */
async function maybeTag(repo, target) {
  const name = valOf('--tag');
  if (!name) return;
  const r = await api('POST', `/repos/${repo}/git/tags`,
    { tag: name, message: name, object: target, type: 'commit' });
  if (r.net) fail(2, `✗ 建 tag 对象时连接被重置（${r.code}）。`);
  if (r.status !== 200 && r.status !== 201) fail(2, `✗ 建 tag 对象失败：HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  const u = await api('PATCH', `/repos/${repo}/git/refs/tags/${name}`, { sha: r.data.sha, force: true });
  if (u.net) fail(2, `✗ 更新 tag ref 时连接被重置（${u.code}）。`);
  if (u.status !== 200 && u.status !== 201) {
    // ref 不存在时 PATCH 是 422，需要 POST 新建
    const c = await api('POST', `/repos/${repo}/git/refs`, { ref: `refs/tags/${name}`, sha: r.data.sha });
    if (c.net) fail(2, `✗ 新建 tag ref 时连接被重置（${c.code}）。`);
    if (c.status !== 200 && c.status !== 201) fail(2, `✗ 新建 tag ref 失败：HTTP ${c.status} ${JSON.stringify(c.data).slice(0, 200)}`);
  }
  console.log(`✓ tag ${name} → ${target.slice(0, 7)}`);
}

main().catch((e) => {
  const code = e?.cause?.code || e?.cause?.errors?.[0]?.code || e?.code;
  if (NET_CODES.has(code)) fail(2, `✗ 网络被重置（${code}）。已中止，未完成写入。`);
  fail(2, `✗ 失败：${e?.stack || e}`);
});
