// bond_order.js -- 「键级来源」：文件记录 vs 基于原子距离的键级感知（纯函数，不碰 three.js / DOM）
//
// 调研依据（2026-11-12 初版 / 2026-11-13 补充价态与芳香环部分）：
//
// 【1】Jmol/JSmol《Tech Note: Jmol bonding/auto-bonding rules》(Miguel Howard, 2003)：
//   · 文件若带连接信息则直接采用、不做化学合理性检查；没有才 auto-bonding。
//   · auto-bonding 纯看距离：0.4 Å < d < (r_i + r_j) + 0.45 Å，**不考虑价态**。
//     ⚠ 但 Jmol 从几何**不判多重键**（永远单键），所以它是「不判键级」而非「不约束价态」。
//   · CONECT 的非标准多键写法：① 同一条 CONECT 记录内重复 target；
//     ② 另有一条 source 与 target 顺序完全相同的 CONECT 记录。
//     PDB 规范要求连接表双向冗余（A→B 与 B→A 各写一次），这不能算多键。
//
// 【2】GaussView（科音论坛 ljy714 的判据逆向 + HITS《Intermolecular covalent interactions》讲义）：
//   · 用**经验共价半径和** S = r_i + r_j，按 d/S 分档：
//     单键 < 1.06·S（PDB 因坐标精度低放宽为 1.06×1.1 = 1.166·S）、
//     共振 0.94·S、双键 0.90·S、三键 0.81·S（C 半径 0.77 Å →
//     C–C 阈值 1.7956 / 1.4476 / 1.3860 / 1.2474 Å）。
//   · **只对 C / N / O / Si / P / S 判更高形式键级**；之后还会做杂化、芳香环、
//     官能团与「补齐剩余价键（fill any remaining multiple bond valences）」等化学校验。
//
// 【3】OpenBabel / Avogadro（Roger Sayle《Bond Age》Daylight MUG 2001 流程，OpenBabel mol.cpp
//   PerceiveBondOrders 即此实现；Avogadro 的「Perceive Bonds」直接调用它）：
//     连接 → 由连接数与键角定杂化 → 「aliasing」检查（要有双键，邻居也必须能有多重键）
//     → 找 5/6 元近平面环 → 芳香性判定并**指派 Kekulé 键** → 官能团 → **补齐剩余多重键价**。
//   OpenBabel 的 ConnectTheDots 甚至会在清理阶段检查「原子不超过其价态」。
//
// 【4】xyz2mol（Jensen 2016）/ RDKit `rdDetermineBonds.DetermineBonds`（2022.09 起内置）：
//     先按共价半径定连接，再「枚举每个原子的可能价态、搜索合法的键级组合」，
//     **强制标准价态约束、任何原子都不得超过其常见成键容量**；
//     自由基则通过「把多出的电子放成自由基」而不是硬凑双键来处理
//     （`allowChargedFragments=False` → radical electrons）。
//     RDKit 的 Kekulize 是回溯搜索「合法单/双分配 + 合法价态」。
//
// 【结论：价态是否必须参与键级判定？】——**必须，但只约束「键级」不约束「连接」**。
//   · 所有真正**判定键级**的工具（GaussView / OpenBabel / OEChem / xyz2mol / RDKit）
//     都把价态作为硬约束；不做键级判定的 Jmol 才「不考虑价态」。
//     纯距离分档会出现「甲烷碳 5 价」「一个碳三根双键」这类明显错误，必须用价态兜住。
//   · 反之，用价态去卡**连接**会漏键：坐标无法给出价态，金属配位/超价/自由基/带电体系
//     一上来就「违反」常见价态（如 Na⁺…O 配位、SF₆ 的 S=6、PCl₅ 的 P=5）。
//     所以本项目：连接纯距离（同 Jmol），价态只在**键级升级**时把关。
//   · 价态表按**中性常见价态**（TYPICAL_VALENCE），所以自由基会「少 1 价」——
//     这与 xyz2mol 的处理一致：宁可少配一个双键，也不越过价态上限；
//     体检里的「价态不足」就是自由基/阳离子/少配位的提示，**不参与渲染**。
//   · 用户可关掉价态约束（GUI「价态约束键级」/ `valenceCap:false`），退化为纯距离分档。
//
// 【本项目取舍】沿用 `io/periodic_table.js` 的共价半径表（C=0.76 Å，Cordero/Pyykkö 系），
//   不用 GaussView 的经验表（C=0.77 Å）——差异约 0.018 Å，但保持全项目一套半径。
//   连接判据复用 `detectBonds()` 的空间哈希（min 0.35 Å、排除碱/碱土金属）。
//
// ⚠ 这是**可视化层面的形式键级**，不是量子化学键级（Wiberg / Mayer）。
//   对金属配位、超价、电荷转移体系会失真。

import { rcovOfZ } from '../io/periodic_table.js';
import { detectBonds } from './bonds.js';

/** 可形成更高形式键级的元素（GaussView 规则） */
export const MULTI_BOND_Z = new Set([6, 7, 8, 14, 15, 16]);   // C N O Si P S

/** 典型价态上限：给「距离分档」做一次价态裁剪，避免一个碳被判成三根双键 */
export const TYPICAL_VALENCE = {
  1: 1, 6: 4, 7: 3, 8: 2, 14: 4, 15: 3, 16: 2,
};

/** GaussView 相对共价半径和 S 的分档系数 */
export const GV_SCALE = {
  single: 1.06,        // mol2 / gjf 等
  singlePdb: 1.166,    // 1.06 × 1.1，PDB 坐标只有 3 位小数
  resonant: 0.94,
  double: 0.90,
  triple: 0.81,
};

// 键级来源模式的代码见 app/state.js 的 BOND_ORDER_MODES（UI 文案归 app 层，geom 只认代码）。

const dist3 = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

/**
 * 单根键按距离判形式键级（纯函数，可单测）。
 * @returns {{order:number, type:string}} 共振键映射为 order=1 + type='aromatic'（画成一实一虚）
 */
export function orderFromDistance(Zi, Zj, d) {
  const S = rcovOfZ(Zi) + rcovOfZ(Zj);
  if (!(S > 0) || !isFinite(d)) return { order: 1, type: 'solid' };
  const t = d / S;
  if (!MULTI_BOND_Z.has(Zi) || !MULTI_BOND_Z.has(Zj)) return { order: 1, type: 'solid' };
  if (t <= GV_SCALE.triple) return { order: 3, type: 'solid' };
  if (t <= GV_SCALE.double) return { order: 2, type: 'solid' };
  if (t <= GV_SCALE.resonant) return { order: 1, type: 'aromatic' };
  return { order: 1, type: 'solid' };
}

/**
 * 「芳香环候选」的**距离门槛**：d ≤ 1.00 × 共价半径和（即「不比单键长」）。
 *
 * 这里刻意**放宽到 1.00**，因为环判定不能只靠距离：
 *   · 真实力场/MD 结构里苯环常被压/拉变形（实测 System_27.xtd 的苯环 C–C 在 1.40–1.47 Å 之间，
 *     最大比值 0.997），若按 GaussView 的共振档 0.94 卡，一整片苯环会因为其中一根键偏长而全部失效
 *     —— 表现出来就是「环不显示成芳香、Kekulé 少一根双键」。
 *   · 真正的化学筛选交给后面两道：**近平面**（RING_PLANE_TOL）与**配位数/价态**
 *     （`canPiAtom`：sp³ 碳有 4 根 σ 键 → 不可能再有 p 轨道参与共轭）。
 *     所以环己烷（C–C 1.53/1.52 = 1.007，超出 1.00）与本规则无关；
 *     环己烯（1.50/1.52 = 0.987 会被纳入候选）则由「4 配位碳」直接否掉。
 *
 * ⚠ 这只影响**环识别**，不改变单根键的形式键级判定（那个仍按 GaussView 分档）。
 */
export const RING_MAX_RATIO = 1.00;

/**
 * 芳香环的**近平面**容差（Å）：环上所有原子到最佳平面的最大偏离超过它就判为非芳香环。
 *
 * 为什么需要：真实的三维密堆体系（MD 快照、聚合物、电解液团簇）里，六元环常常是被
 * 折叠/扭曲出来的「个头合适」的环，距离判据会把它们当成芳香环 → 屏幕上凭空多出一圈虚线弧。
 * OpenBabel 的芳香性判定同样要求「5/6 元且近平面」。平面分子（苯/萘/蒽/吡啶/吡咯）偏离 ≈0。
 */
export const RING_PLANE_TOL = 0.25;

/**
 * 这根键是否落在「共轭候选」区间，且两端都是能形成多重键的元素。
 *
 * 芳香环识别**不能**用「已经被判成 aromatic」的键作候选：真实稠环（萘 1.36–1.42 Å、
 * 蒽同类）里总有一两根短到落进「双键」档（≤0.90·S），若按类型筛就会漏掉整个环。
 * 所以候选只看**距离**，环上的键最终再统一改判。
 */
export function isConjugatedBond(Zi, Zj, d) {
  if (!MULTI_BOND_Z.has(Zi) || !MULTI_BOND_Z.has(Zj)) return false;
  const S = rcovOfZ(Zi) + rcovOfZ(Zj);
  if (!(S > 0)) return false;
  return d / S <= RING_MAX_RATIO;
}

/**
 * 环原子能否参与共轭（π 体系）：**σ 配位数**必须给它留出 p 轨道或孤对。
 *
 *   · C / Si（价态 4）：σ ≤ 3 —— sp³ 碳有 4 根 σ 键，没有 p 轨道可用，不可能成芳香环；
 *   · N / P（价态 3）：σ ≤ 3 —— 吡啶 N（σ=2）用 p 电子，吡咯 N（σ=3）用孤对；
 *   · O / S（价态 2）：σ ≤ 2 —— 呋喃/噻吩的杂原子。
 *
 * 这条是「成键数」判据，能挡掉距离判据挡不住的假环：环己烯、环己烷衍生物、醚/胺环
 * （它们环上的碳都是 4 配位）。
 */
export function canPiAtom(Z, sigma) {
  const v = TYPICAL_VALENCE[Z];
  if (v === undefined) return false;
  const donor = (Z === 7 || Z === 8 || Z === 15 || Z === 16);   // N P O S 可用孤对
  return sigma <= (donor ? v : v - 1);
}

/**
 * 从原子坐标**完整感知**连接 + 键级（含单键）。
 * 连接判据复用 detectBonds 的空间哈希；单键上限按 GaussView 系数（不是项目默认 1.15），
 * 所以 distance 模式是一套自洽的判据，不与「文件记录」模式混用阈值。
 *
 * 距离分档之后还有三步化学校验：
 *   ① 芳香环识别：在**共轭候选子图**上找 5/6 元简单环，命中后整环改判 `aromatic`（单键 + 一实一虚）；
 *   ② 价态裁剪：每根键先占 1 价，能升级的键按键长升序贪心分配额外价态，超价降回单键；
 *   ③ Kekulé 化：**不在芳香环上**的共振键，在价态允许时升级为双键，其余降单键。
 * 三步都是确定性的、不依赖相机/随机，结果可单测。
 *
 * **价态限制到底在哪一步？**（详见文件头的调研结论）
 *   · **连接判定（谁和谁成键）不看价态** —— 与 Jmol 一致，纯距离判据。
 *   · **键级分配（单→双/三）看价态** —— GaussView / OpenBabel / xyz2mol / RDKit 全都如此。
 *     由此带来的边界：自由基（·CH₃）少 1 价时不会升出双键；离子按中性价态算可能少判；
 *     超价（SF₆、PCl₅）被压成单键。需要纯距离时 `valenceCap:false`。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms
 * @param {{singleScale?:number, min?:number, valenceCap?:boolean, kekulize?:boolean,
 *          ringBudget?:number}} [opts]
 * @returns {{bonds:{i:number,j:number,order:number,type:string}[], stats:object}}
 */
export function perceiveBondOrders(atoms, opts = {}) {
  const singleScale = opts.singleScale || GV_SCALE.single;
  const min = opts.min !== undefined ? opts.min : 0.35;
  const pairs = detectBonds(atoms, { scale: singleScale, min });
  const bonds = [], lens = [];
  for (const [i, j] of pairs) {
    const d = dist3(atoms[i].xyz, atoms[j].xyz);
    const { order, type } = orderFromDistance(atoms[i].Z, atoms[j].Z, d);
    bonds.push({ i, j, order, type });
    lens.push(d);
  }
  return refineOrders(atoms, bonds, lens, opts);
}

/**
 * **在已有连接表上**只判键级，不重判「谁和谁成键」（纯函数）。
 *
 * 用于「文件给了连接、但没给键级」的格式（标准 PDB 的 CONECT、Materials Studio 的
 * Bond 段）：此时连接是文件的事实，若改用距离阈值重推，会把 1.06·S 之外的长键
 * （含被作者刻意连上的配位键）整批丢掉 —— 实测 MS 的 System_27.xtd（11078 根键）
 * 重推后只剩 7866 根。所以连接一律沿用文件，只按距离分档。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms
 * @param {{i:number,j:number}[]} base 文件连接表
 * @param {object} [opts] 同 perceiveBondOrders（singleScale 在此无效）
 */
export function perceiveOrdersOnBonds(atoms, base, opts = {}) {
  const bonds = [], lens = [];
  for (const b of base) {
    const d = dist3(atoms[b.i].xyz, atoms[b.j].xyz);
    const { order, type } = orderFromDistance(atoms[b.i].Z, atoms[b.j].Z, d);
    bonds.push({ i: b.i, j: b.j, order, type });
    lens.push(d);
  }
  return refineOrders(atoms, bonds, lens, opts);
}

/** 键级后处理（芳香环 → 价态裁剪 → Kekulé → 体检）。三个入口共用。 */
function refineOrders(atoms, bonds, lens, opts = {}) {
  const doCap = opts.valenceCap !== false;
  const doKekule = opts.kekulize !== false;
  const stats = {
    pairs: bonds.length, multi: 0, aromatic: 0, capped: 0, kekule: 0,
    aromaticRings: 0, ringCount: 0,
  };

  // ---- ① 芳香环识别：环上整段改判 aromatic（单键 + 一实一虚），并**撤掉**距离档给的双/三键 ----
  // 这就是「芳香键显示」：环上每根键画成一实一虚，而不是被 Kekulé 成交替单/双。
  const ring = ringInfo(atoms, bonds, lens, opts.ringBudget);
  if (ring.bonds.size) {
    for (const k of ring.bonds) { const b = bonds[k]; b.order = 1; b.type = 'aromatic'; }
  }
  stats.aromaticRings = ring.bonds.size;
  stats.ringCount = ring.rings;
  stats.ringBudgetExhausted = !!ring.budgetExhausted;
  for (const b of bonds) { if (b.order > 1) stats.multi++; if (b.type === 'aromatic') stats.aromatic++; }

  // 价态账本：每根键先占 1 价（最低消费）。后面两步都在这本账上做贪心分配，
  // ⚠ 这里千万不能记 `Math.max(1, b.order)` —— 那是「已经分配完」的记账方式。
  //   若把 C≡C 先记成 3 价，再想给它补 2 点额外键级就会算出 5 > 4 而误降成单键。
  const used = doCap ? new Float64Array(atoms.length) : null;
  if (used) for (const b of bonds) { used[b.i] += 1; used[b.j] += 1; }

  // ---- ② 价态裁剪：GaussView 的「fill remaining multiple bond valences」简化版 ----
  // 能升级的键按**键长升序**贪心分配额外价态（C≡C 比 C=C 更该拿额外价态），超价降回单键。
  if (doCap) {
    const cand = bonds.map((b, k) => ({ k, d: lens[k], extra: b.order - 1 }))
      .filter(x => x.extra > 0).sort((x, y) => x.d - y.d || x.k - y.k);
    for (const c of cand) {
      const b = bonds[c.k];
      if (fitsValence(atoms, used, b, c.extra)) {
        used[b.i] += c.extra; used[b.j] += c.extra;
      } else {
        b.order = 1; b.type = 'solid'; stats.multi--; stats.capped++;
      }
    }
  }

  // ---- ③ Kekulé 化：**不在芳香环上**的共振键（链状共轭段），在价态与匹配约束下升级为双键 ----
  if (doKekule) {
    const rest = [];
    bonds.forEach((b, k) => { if (b.type === 'aromatic' && !ring.bonds.has(k)) rest.push(k); });
    stats.kekule += kekuleAssign(atoms, bonds, lens, rest, used, doCap);
    // 统计：Kekulé 处理过的键已从 aromatic 变成 solid
    stats.aromatic = bonds.filter(b => b.type === 'aromatic').length;
    stats.multi = bonds.filter(b => b.order > 1).length;
  }

  // 价态体检（自由基 / 离子 / 超价提示）：只报数，不参与渲染。
  const audit = valenceAudit(atoms, bonds);
  stats.valenceUnder = audit.under;
  stats.valenceOver = audit.over;
  return { bonds, stats };
}

/** 价态是否还容得下 extra 点额外键级（used 为 null 时视为不受限） */
function fitsValence(atoms, used, b, extra) {
  if (!used) return true;
  const vi = TYPICAL_VALENCE[atoms[b.i].Z] ?? Infinity;
  const vj = TYPICAL_VALENCE[atoms[b.j].Z] ?? Infinity;
  return used[b.i] + extra <= vi && used[b.j] + extra <= vj;
}

/**
 * 把一批「当前是单键」的候选键尽量多地升级为双键，返回升级成功的根数。
 *
 * 化学约束有两条：
 *   ① **匹配约束**：同一个原子最多参与一根双键。苯环每个碳已经占了 3 价（2 根环键 + C–H），
 *      单靠价态上限它能连吃 2 根双键，但真实 Kekulé 结构里每个碳只在 1 根双键里；
 *      稠环桥头碳有 3 根环键、没有氢，价态上限同样拦不住「两根双键」。
 *   ② **价态上限**（`useCap`）：`TYPICAL_VALENCE` 允许才占。
 *
 * 这两条一起等价于「在合法边的子图上求**最大匹配**」。早期实现是「按键长升序贪心」（Kuhn 的
 * 朴素近似），苯/萘这类对称体系恰好能对，但蒽/并四苯会对出少 1–2 根双键的次优解
 * （实测蒽 6 根、并四苯 7 根，化学上是 7 根和 9 根）。所以改成真求最大匹配：
 *   · 合法边子图若**二部图**（苯、萘、蒽、联苯、吡啶…多环芳烃都是）→ Kuhn 增广路，得到精确最大匹配；
 *   · 否则（含 5 元奇数环，如吡咯）→ 退回按键长升序的贪心（吡咯的最大匹配本来就是 2 根，
 *     奇数环必然有一个原子落单，贪心结果已是最优）。
 * 最大匹配天然保证「没有相邻双键」，这正是 Kekulé 式要求的交替性。
 *
 * 键长只用于**打破平局**（`q(d)` 量化到 1e-3 Å，避免理想几何里浮点噪声影响结果）。
 */
function kekuleAssign(atoms, bonds, lens, idxs, usedIn, useCap) {
  if (!idxs.length) return 0;
  const used = usedIn || (() => {
    const u = new Float64Array(atoms.length);
    for (const b of bonds) { u[b.i] += Math.max(1, b.order); u[b.j] += Math.max(1, b.order); }
    return u;
  })();

  // ① 合法边：两端都还剩 1 点空价（价态关闭时全部合法）
  const okEdge = idxs.filter(k => {
    if (!useCap) return true;
    const b = bonds[k];
    const vi = TYPICAL_VALENCE[atoms[b.i].Z] ?? Infinity;
    const vj = TYPICAL_VALENCE[atoms[b.j].Z] ?? Infinity;
    return used[b.i] + 1 <= vi && used[b.j] + 1 <= vj;
  });

  const matchedPairs = new Set();
  const ek = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
  if (okEdge.length) {
    const adj = new Map();
    for (const k of okEdge) {
      const b = bonds[k];
      if (!adj.has(b.i)) adj.set(b.i, []);
      if (!adj.has(b.j)) adj.set(b.j, []);
      adj.get(b.i).push(b.j); adj.get(b.j).push(b.i);
    }
    // ② 二着色（顺带判断二部性）
    const color = new Map();
    let bipartite = true;
    for (const s of adj.keys()) {
      if (color.has(s)) continue;
      color.set(s, 0);
      const stack = [s];
      while (stack.length) {
        const v = stack.pop();
        for (const w of adj.get(v)) {
          if (!color.has(w)) { color.set(w, 1 - color.get(v)); stack.push(w); }
          else if (color.get(w) === color.get(v)) bipartite = false;
        }
      }
    }
    if (bipartite) {
      // Kuhn：对左部每个点找增广路
      const matchRight = new Map();          // right → left
      const tryKuhn = (u, seen) => {
        for (const w of adj.get(u)) {
          if (seen.has(w)) continue;
          seen.add(w);
          if (!matchRight.has(w) || tryKuhn(matchRight.get(w), seen)) {
            matchRight.set(w, u);
            return true;
          }
        }
        return false;
      };
      for (const u of adj.keys()) if (color.get(u) === 0) tryKuhn(u, new Set());
      for (const [w, u] of matchRight) matchedPairs.add(ek(u, w));
    } else {
      // 非二部（含 5 元奇数环）→ 按键长升序贪心
      const q = d => Math.round(d * 1000);
      const order = okEdge.slice().sort((a, b) => q(lens[a]) - q(lens[b]) || a - b);
      const taken = new Set();
      for (const k of order) {
        const b = bonds[k];
        if (taken.has(b.i) || taken.has(b.j)) continue;
        taken.add(b.i); taken.add(b.j);
        matchedPairs.add(ek(b.i, b.j));
      }
    }
  }

  // ③ 落盘：命中匹配的升为双键，其余归一为单实线
  let n = 0;
  for (const k of idxs) {
    const b = bonds[k];
    const isDouble = matchedPairs.has(ek(b.i, b.j));
    b.order = isDouble ? 2 : 1;
    b.type = 'solid';
    if (isDouble) { n++; if (used) { used[b.i] += 1; used[b.j] += 1; } }
  }
  return n;
}

/**
 * 把**所有** aromatic 键 Kekulé 成交替单/双（「芳香显示」开关关闭时用）。
 *
 * 与 perceiveBondOrders 里的 ③ 是同一套贪心，只是作用域从「环外共振键」换成「全部芳香键」。
 * 返回升级为双键的根数。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms
 * @param {{i:number,j:number,order:number,type:string}[]} bonds **原地修改**
 * @param {{valenceCap?:boolean}} [opts]
 */
export function kekulizeAromatic(atoms, bonds, opts = {}) {
  const lens = bonds.map(b => dist3(atoms[b.i].xyz, atoms[b.j].xyz));
  const idxs = [];
  bonds.forEach((b, k) => { if (b.type === 'aromatic') idxs.push(k); });
  if (!idxs.length) return 0;
  return kekuleAssign(atoms, bonds, lens, idxs, null, opts.valenceCap !== false);
}

/**
 * 芳香环识别结果。
 *
 * 候选集 = **共轭键子图**（`isConjugatedBond`，只看距离不看已判类型），
 * 对每根候选键做**限深 DFS**：从一端绕回另一端，路径 4 条边→5 元环、5 条边→6 元环。
 *
 * 为什么候选看距离而不看类型、为什么允许环上有「短键」：
 *   真实稠环的键长是交替的（萘 1.36 / 1.40 / 1.42 Å），1.36 Å 会被距离档判成双键；
 *   若按 `type==='aromatic'` 筛候选，整个萘环会因为这一根短键而识别失败。
 *
 * `rings`（环数）用**环数公式**算：E − V + C（连通分量数），比数 DFS 命中次数可靠 ——
 *   萘 E=11 / V=10 / C=1 → 2 个环；蒽 16−14+1 = 3；联苯两块各自成环 → 6−6+2 = 2。
 *
 * @param {boolean} [wantCycles] 是否回传环的**顶点序列**（画「内圈虚线」要用：判环内侧方向）
 * @returns {{bonds:Set<number>, rings:number, cycles:number[][]}}
 */
export function ringInfo(atoms, bonds, lens, budget, wantCycles) {
  const cand = new Set();
  bonds.forEach((b, k) => {
    if (isConjugatedBond(atoms[b.i].Z, atoms[b.j].Z, lens[k])) cand.add(k);
  });
  if (cand.size < 5) return { bonds: new Set(), rings: 0, cycles: [], budgetExhausted:false };

  const adj = new Map();
  for (const k of cand) {
    const b = bonds[k];
    if (!adj.has(b.i)) adj.set(b.i, []);
    if (!adj.has(b.j)) adj.set(b.j, []);
    adj.get(b.i).push({ k, to: b.j });
    adj.get(b.j).push({ k, to: b.i });
  }
  // σ 配位数（**全部**键，不只是候选键）：芳香性判据要看每个环原子还剩不剩 p 轨道
  const deg = new Uint32Array(atoms.length);
  for (const b of bonds) { if (b.i < deg.length) deg[b.i]++; if (b.j < deg.length) deg[b.j]++; }
  // 预算随候选键规模缩放；保留硬上限，避免恶意/异常大体系无限搜索。
  const left0 = (budget === undefined) ? Math.min(2000000, Math.max(200000, cand.size * 2000)) : budget;
  let left = left0;
  const ringBonds = new Set();
  const cycles = [];
  const seenCycle = new Set();

  for (const k0 of cand) {
    // wantCycles 时**不跳过**已被别的环覆盖的键：稠环共用边必须被两个环各找到一次，
    // 才能知道它两侧都是「环内」、两侧都要画内圈虚线。
    if (!wantCycles && ringBonds.has(k0)) continue;
    if (left <= 0) break;
    const b0 = bonds[k0];
    const path = [];
    const nodes = [b0.i];
    const seenEdge = new Set([k0]);
    const seenNode = new Set([b0.i]);
    const rec = (node, depth) => {
      if (depth > 6) return false;
      for (const e of (adj.get(node) || [])) {
        if (left <= 0) return false;
        if (seenEdge.has(e.k)) continue;
        if (e.to === b0.i) continue;                       // 只能从 b0.j 回到起点
        left--;
        seenEdge.add(e.k); path.push(e.k);
        if (e.to === b0.j) {
          // 1 根起始键 + path.length 根 = 环的边数，只认 5 / 6 元环
          const n = 1 + path.length;
          // 5 / 6 / 7 元环都算：七元芳环（䓬/䓬鎓）虽然不是常见情形，但同一套判据能覆盖
          if (n >= 5 && n <= 7) {
            const cyc = nodes.concat([e.to]);
            if (isAromaticRing(atoms, cyc, deg)) {
              ringBonds.add(k0);
              for (const k of path) ringBonds.add(k);
              if (wantCycles && cycles.length < 512) {
                const key = cyc.slice().sort((x, y) => x - y).join(',');
                if (!seenCycle.has(key)) { seenCycle.add(key); cycles.push(cyc); }
              }
              return true;
            }
            // 非平面（折叠/扭曲的环）→ 不算芳香环，继续找别的回路
          }
        } else if (!seenNode.has(e.to)) {
          seenNode.add(e.to); nodes.push(e.to);
          if (rec(e.to, depth + 1)) return true;
          nodes.pop(); seenNode.delete(e.to);
        }
        path.pop(); seenEdge.delete(e.k);
      }
      return false;
    };
    rec(b0.i, 0);
  }

  return { bonds: ringBonds, rings: cyclomatic(ringBonds, bonds), cycles, budgetExhausted: left <= 0 };
}

/**
 * 环能否算芳香环：**近平面** + 每个环原子的**σ 配位数**允许 π 参与（`canPiAtom`）。
 * 两道都过才算 —— 距离判据只负责把环「找出来」，化学合理性靠这两条。
 */
function isAromaticRing(atoms, cyc, deg) {
  for (const v of cyc) if (!canPiAtom(atoms[v].Z, deg[v])) return false;
  return isPlanarRing(atoms, cyc);
}

/** 环顶点是否近平面：取第一个非共线三点定平面，最大偏离 < RING_PLANE_TOL */
function isPlanarRing(atoms, cyc) {
  const m = cyc.length;
  if (m < 4) return true;
  const P = (i) => atoms[cyc[i]].xyz;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  let n = null;
  for (let a = 1; a < m - 1 && !n; a++) {
    for (let b = a + 1; b < m && !n; b++) {
      const v = cross(sub(P(a), P(0)), sub(P(b), P(0)));
      const L = Math.hypot(v[0], v[1], v[2]);
      if (L > 1e-6) n = [v[0] / L, v[1] / L, v[2] / L];
    }
  }
  if (!n) return true;                    // 全部共线 → 交给别的判据
  for (let i = 1; i < m; i++) {
    if (Math.abs(dot(sub(P(i), P(0)), n)) > RING_PLANE_TOL) return false;
  }
  return true;
}

/** 子图的环数 = E − V + C（连通分量数）。O(B)。 */
function cyclomatic(edgeSet, bonds) {
  if (!edgeSet.size) return 0;
  const parent = new Map();
  const find = (x) => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(x) !== r) { const nx = parent.get(x); parent.set(x, r); x = nx; }
    return r;
  };
  const nodes = new Set();
  for (const k of edgeSet) { nodes.add(bonds[k].i); nodes.add(bonds[k].j); }
  for (const v of nodes) parent.set(v, v);
  for (const k of edgeSet) {
    const a = find(bonds[k].i), b = find(bonds[k].j);
    if (a !== b) parent.set(a, b);
  }
  const roots = new Set();
  for (const v of nodes) roots.add(find(v));
  return edgeSet.size - nodes.size + roots.size;
}

/**
 * 芳香键的「环内侧方向」：每个 aromatic 键 → 指向它所属环**环心**的单位向量（可能两个）。
 *
 * 画图时虚线要往环内偏移，就必须知道哪一侧是环内。以前用 `localPlanePerp()` 只保证
 * 「垂直于键轴且落在分子平面内」，**符号是任意的** → 同一张图里有的虚线在环内、有的跑到环外。
 * 这里用环的顶点序列算环心，给出真正指向内部的方向；稠环的共用边属于两个环，
 * 于是得到两个方向 → 两侧各画一条内圈虚线。
 *
 * 只算 aromatic 键（文件标了 ar 或距离档识别出的环），没有就立即返回空 Map。
 *
 * @returns {Map<string, number[][]>} key = 键在 bonds 里的 `i,j` 写法（与 buildBondPerps 对齐）
 */
export function ringDirs(atoms, bonds, opts = {}) {
  const aromIdx = [];
  bonds.forEach((b, k) => { if (b.type === 'aromatic') aromIdx.push(k); });
  if (!aromIdx.length) return new Map();

  const lens = bonds.map(b => dist3(atoms[b.i].xyz, atoms[b.j].xyz));
  const info = ringInfo(atoms, bonds, lens, opts.ringBudget, true);
  if (!info.cycles.length) return new Map();

  // 环的边是无向的，但 buildBondPerps 的 key 用的是 bonds 里的原始 (i,j) 顺序 → 先建对照表
  const keyOf = new Map();
  for (const b of bonds) {
    const mn = Math.min(b.i, b.j), mx = Math.max(b.i, b.j);
    keyOf.set(mn + ',' + mx, b.i + ',' + b.j);
  }

  const out = new Map();
  for (const cyc of info.cycles) {
    const m = cyc.length;
    const c = [0, 0, 0];
    for (const v of cyc) { c[0] += atoms[v].xyz[0]; c[1] += atoms[v].xyz[1]; c[2] += atoms[v].xyz[2]; }
    c[0] /= m; c[1] /= m; c[2] /= m;
    for (let t = 0; t < m; t++) {
      const i = cyc[t], j = cyc[(t + 1) % m];
      const kk = keyOf.get(Math.min(i, j) + ',' + Math.max(i, j));
      if (!kk) continue;
      const a = atoms[i].xyz, b2 = atoms[j].xyz;
      const d = [c[0] - (a[0] + b2[0]) / 2, c[1] - (a[1] + b2[1]) / 2, c[2] - (a[2] + b2[2]) / 2];
      const L = Math.hypot(d[0], d[1], d[2]);
      if (L < 1e-9) continue;
      const u = [d[0] / L, d[1] / L, d[2] / L];
      let arr = out.get(kk);
      if (!arr) { arr = []; out.set(kk, arr); }
      // 同一环可能被 DFS 找到多次 → 按方向去重
      if (!arr.some(w => w[0] * u[0] + w[1] * u[1] + w[2] * u[2] > 0.999)) arr.push(u);
    }
  }
  return out;
}

/**
 * 价态体检：统计「按中性常见价态看价态不足 / 超价」的原子数。
 *
 * 只为给用户一个提示（自由基、离子、超价体系），不参与任何渲染决策。
 * **参与芳香环的原子一律跳过**：芳香键是离域键，无论按 1（本实现）还是按 1.5（旧实现）
 * 折算都得不到与「典型价态」可比的总和 ——
 *   苯环碳 = 2 环键 + 1 C–H：按 1 算是 3（误报不足）、按 1.5 算是 4（恰好，但这是巧合）；
 *   萘的桥头碳 = 3 根环键：按 1.5 算是 4.5（误报超价）。
 * 与其引入一套「π 电子贡献」的启发式，不如明确声明「芳香原子不做价态体检」。
 *
 * @param {{Z:number}[]} atoms
 * @param {{i:number,j:number,order:number,type:string}[]} bonds
 * @returns {{under:number, over:number, total:number}}
 */
export function valenceAudit(atoms, bonds) {
  const sum = new Float64Array(atoms.length);
  const arom = new Uint8Array(atoms.length);
  for (const b of bonds) {
    const o = Math.max(1, b.order || 1);
    sum[b.i] += o; sum[b.j] += o;
    if (b.type === 'aromatic') { arom[b.i] = 1; arom[b.j] = 1; }
  }
  let under = 0, over = 0, total = 0;
  for (let k = 0; k < atoms.length; k++) {
    const v = TYPICAL_VALENCE[atoms[k].Z];
    if (v === undefined || arom[k]) continue;
    total++;
    if (sum[k] < v - 1e-9) under++;
    else if (sum[k] > v + 1e-9) over++;
  }
  return { under, over, total };
}

/**
 * 按 GUI 的「键级来源」模式，把 bondsFor() 的键表加工成最终键表。
 *
 * 三档语义（2026-11-13 按用户要求收紧「基于文件」）：
 *   off       全部单键（键型也归一为 solid）
 *   file      **只信文件**。有键级记录（explicit / conect-multi）→ 原样；
 *             只有连接（connectivity：标准 PDB / MS xsd·xtd）→ 沿用连接、只按距离判键级；
 *             什么都没有（none：xyz / cube / crd）→ **全单键，不再整套按距离推断**。
 *   distance / dynamic  忽略文件，连接与键级都按距离重判；dynamic 表示逐帧重算。
 *
 * 为什么 file+none 不再退回距离推断：这一档的语义就是「文件说什么就画什么」。
 * 早期为了让用户「在这一档也能看到多键」而自动推断，结果是同一份 xyz 在 file 与
 * distance 两档下看起来一模一样，反而看不出开关在起作用、也分不清「文件没给」与
 * 「算法判的」。现在缺失就是缺失，用户想看推断就切 distance。
 *
 * @param {{Z:number, xyz:number[]}[]} atoms 已展开的原子（含周期镜像）
 * @param {{i:number,j:number,order:number,type:string}[]} base bondsFor() 的结果（显式键优先）
 * @param {'off'|'file'|'distance'|'dynamic'} mode
 * @param {{source?:string, kind?:string, valenceCap?:boolean, aromatic?:boolean,
 *          ringBudget?:number}} [opts]
 *   source: cube.bondOrderSource — 'explicit'（MDL/MOL2/CIF 带键级）/
 *           'conect-multi'（PDB 检测到重复 CONECT 非标准约定）/
 *           'connectivity'（只有连接，无键级）/ 'none'（无键）
 *   aromatic: false = 把芳香键 Kekulé 成交替单/双（GUI「芳香键(一实一虚)」关闭）
 * @returns {{bonds:object[], stats:object}}
 *   stats.from 是状态栏文案：'文件记录' / '全部单键' / '原子距离（沿用文件连接）' /
 *   '原子距离' / '文件无键信息（全单键）'；stats.aromaticMode = 'aromatic' | 'kekule'。
 */
export function applyBondOrderMode(atoms, base, mode = 'file', opts = {}) {
  const src = opts.source || 'none';
  const hasRecord = (src === 'explicit' || src === 'conect-multi');
  const aromaticOn = opts.aromatic !== false;
  const single = () => base.map(b => ({ i: b.i, j: b.j, order: 1, type: 'solid' }));

  let bonds = base, from = '文件记录', capped = 0;
  let ringCount = 0, aromRingBonds = 0;

  if (mode === 'off') {
    // 「全单键」= 每根键都画成单实线。键型也要归一：aromatic/mixed 在
    // bondStrands 里会拆成两股（一实一虚），视觉上仍是「多股键」，与开关语义冲突。
    // 键型交给 bonds.applyBondStyle 规范化（界面已无「键型」下拉）。
    bonds = single();
    from = '全部单键';
  } else if (mode === 'distance' || mode === 'dynamic') {
    const r = perceiveBondOrders(atoms, {
      singleScale: opts.kind === 'pdb' ? GV_SCALE.singlePdb : GV_SCALE.single,
      valenceCap: opts.valenceCap,
      ringBudget: opts.ringBudget,
    });
    bonds = r.bonds; capped = r.stats.capped;
    ringCount = r.stats.ringCount; aromRingBonds = r.stats.aromaticRings;
    from = '原子距离';
  } else if (hasRecord) {
    // 文件明确给了键级 → 原样用（只补一个环信息用于状态栏）
    const lens = bonds.map(b => dist3(atoms[b.i].xyz, atoms[b.j].xyz));
    const ri = ringInfo(atoms, bonds, lens, opts.ringBudget);
    ringCount = ri.rings; aromRingBonds = ri.bonds.size;
  } else if (src === 'connectivity' && base.length) {
    const r = perceiveOrdersOnBonds(atoms, base, {
      valenceCap: opts.valenceCap,
      ringBudget: opts.ringBudget,
    });
    bonds = r.bonds; capped = r.stats.capped;
    ringCount = r.stats.ringCount; aromRingBonds = r.stats.aromaticRings;
    from = '原子距离（沿用文件连接）';
  } else {
    // 文件无任何键信息 → 不再推断（用户 2026-11-13 要求）
    bonds = single();
    from = '文件无键信息（全单键）';
  }

  // 芳香键显示开关：关闭时把所有 aromatic 键 Kekulé 成交替单/双
  let aromaticMode = 'aromatic';
  if (!aromaticOn && mode !== 'off') {
    kekulizeAromatic(atoms, bonds, { valenceCap: opts.valenceCap });
    aromaticMode = 'kekule';
  }

  // 共振键（aromatic）在 bondStrands 里画成「一实一虚」两股，视觉上也是多键，
  // 所以一起计入 multi 并单列 resonant / aromaticRings，避免状态栏显示「0 根多重键」误导用户。
  let multi = 0, resonant = 0, aromBonds = 0;
  for (const b of bonds) {
    if (b.order > 1) multi++;
    if (b.type === 'aromatic' || b.type === 'mixed') { resonant++; multi++; }
    if (b.type === 'aromatic') aromBonds++;
  }
  // 芳香键的「环内侧方向」（画内圈虚线用）：没有 aromatic 键时是空 Map，零额外开销。
  const aromDirs = ringDirs(atoms, bonds, { ringBudget: opts.ringBudget });

  // off 模式是用户主动选的「全单键」，价态必然偏低 → 不做体检，免得误报一堆「自由基」。
  const audit = (mode === 'off') ? { under: 0, over: 0 } : valenceAudit(atoms, bonds);
  return {
    bonds, aromDirs,
    stats: {
      mode, from, multi, resonant, aromaticRings: aromBonds, ringCount,
      capped, valenceUnder: audit.under, valenceOver: audit.over, aromaticMode,
    },
  };
}
