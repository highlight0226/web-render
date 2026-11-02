// compute/outputs.js -- ★ 计算输出文件解析（.log / .out / OUTCAR …）的注册表
//
// 与 io/format_registry.js 的分工：
//   * 若输出文件里**含结构/体数据、要直接画出来**（如 CHGCAR、cube）→ 用 registerFormat 挂在读取链上；
//   * 若只是**要提取数值**（能量、频率、收敛情况、电荷）→ 用这里的 registerOutputParser。
//
// 一个解析器：
// {
//   id: 'gaussian-log',
//   label: 'Gaussian 输出 (.log/.out)',
//   exts: ['.log', '.out'],
//   detect: (text) => boolean,                       // 快速判断
//   parse: (text) => ({                              // 解析结果（自由结构，面板自己消费）
//     program: 'gaussian', energies: [...], geometry: {...}, frequencies: [...], notes: [...]
//   }),
// }

const PARSERS = [];

/** 注册解析器（同 id 幂等） */
export function registerOutputParser(p) {
  if (!p || !p.id || typeof p.parse !== 'function') {
    throw new Error('registerOutputParser(p)：必须提供 id 与 parse(text)');
  }
  if (PARSERS.some(x => x.id === p.id)) return false;
  PARSERS.push({ exts: [], detect: () => false, ...p });
  return true;
}

/** 列出解析器（可按扩展名过滤） */
export function listOutputParsers(ext) {
  if (!ext) return PARSERS.slice();
  const e = ext.toLowerCase();
  return PARSERS.filter(p => p.exts.includes(e));
}

/** 依次尝试各解析器，返回第一个 detect 命中的解析结果 */
export function parseOutput(text, name = '') {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '';
  const order = [...PARSERS].sort((a, b) => (b.exts.includes(ext) ? 1 : 0) - (a.exts.includes(ext) ? 1 : 0));
  for (const p of order) {
    let ok = false;
    try { ok = p.detect(text); } catch { ok = false; }
    if (!ok) continue;
    try { return { id: p.id, label: p.label, ...p.parse(text) }; }
    catch (e) { return { id: p.id, label: p.label, error: e.message }; }
  }
  return null;
}

// ---------------------------------------------------------------- 内置「参考实现」
// Gaussian 输出：只提取最常见、最稳的三样 ——
//   SCF 能量（全部列出，最后一个即最终单点能）、最后一段几何、振动频率。
// 局限：只认英文字段；不处理多步 link、不区分优化/频率任务的先后顺序。
registerOutputParser({
  id: 'gaussian-log',
  label: 'Gaussian 输出 (.log/.out)',
  exts: ['.log', '.out'],
  // 嗅探：Gaussian 输出的几个稳定特征（不同版本/不同被截断的文件里未必同时出现，
  // 所以给多个候选：程序横幅、Link 行、以及最常见的 SCF Done）
  detect: t => /Gaussian,\s*Inc\.|Entering Link 1|SCF Done:|Normal termination of Gaussian/.test(t.slice(0, 40000)),
  parse: (text) => {
    const energies = [...text.matchAll(/SCF Done:\s+E\([^)]*\)\s*=\s*(-?\d+\.\d+)/g)].map(m => Number(m[1]));

    // 最后一段 "Standard orientation" / "Input orientation" 的原子坐标（Å）
    let geometry = null;
    const blocks = [...text.matchAll(/(?:Standard|Input) orientation:\s*\n\s*-{5,}\s*\n([\s\S]*?)-{5,}/g)];
    if (blocks.length) {
      const body = blocks[blocks.length - 1][1];
      const atoms = [];
      for (const line of body.split('\n')) {
        const p = line.trim().split(/\s+/);
        if (p.length < 6) continue;
        const Z = Number(p[1]);
        if (!Number.isFinite(Z) || Z < 1) continue;          // 跳过表头行
        atoms.push({ Z, xyz: [Number(p[3]), Number(p[4]), Number(p[5])] });
      }
      if (atoms.length) geometry = { atoms };
    }

    const frequencies = [...text.matchAll(/Frequencies\s*--\s*([-\d.\s]+)/g)]
      .flatMap(m => m[1].trim().split(/\s+/).map(Number))
      .filter(Number.isFinite);

    const normalEnd = /Normal termination of Gaussian/.test(text);
    return { program: 'gaussian', energies, geometry, frequencies, normalTermination: normalEnd };
  },
});
