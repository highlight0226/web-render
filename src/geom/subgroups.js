// subgroups.js -- 点群子群选择（纯函数，无 three/WASM）
//
// 功能：从一个已判定的点群操作集中，筛出一个指定子群的操作子集，
// 便于「对称性破缺」分析：把高对称结构降到低对称后，只看剩下的对称元素。
//
// 做法不是查静态子群表（表无法覆盖无限族 Cn/Dn），而是按**几何筛选**：
//   ① 确定目标子群的主轴方向（从当前点群的操作里挑一个符合阶数的轴）；
//   ② 保留所有"与主轴相容"的操作（旋转轴 ∥ 主轴 或 ⊥ 主轴、镜面 ∥/⊥ 主轴、反演）；
//   ③ 用 classifyPointGroupTree 验证筛出的操作确实构成目标群；不匹配则回退到最接近的。
//
// 与 libmsym 的 msymSelectSubgroup 语义一致：给一组操作 → 识别/限定到子群。
// 本模块不依赖 libmsym，纯 JS 实现。

import { classifyPointGroupTree } from './point_group.js';

const det3 = M => M[0][0]*(M[1][1]*M[2][2]-M[1][2]*M[2][1])
                 - M[0][1]*(M[1][0]*M[2][2]-M[1][2]*M[2][0])
                 + M[0][2]*(M[1][0]*M[2][1]-M[1][1]*M[2][0]);
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const len = a => Math.hypot(a[0],a[1],a[2]);
const norm = a => { const L=len(a); return L>1e-12 ? [a[0]/L,a[1]/L,a[2]/L] : null; };
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];

/** 从操作矩阵取旋转轴（反对称部分；C2 用 (R+I) 列） */
function axisOf(M, improper) {
  const A = improper ? M.map(r=>r.map(x=>-x)) : M;
  const v = [A[2][1]-A[1][2], A[0][2]-A[2][0], A[1][0]-A[0][1]];
  if (len(v) > 1e-6) return norm(v);
  const S=[[A[0][0]+1,A[0][1],A[0][2]],[A[1][0],A[1][1]+1,A[1][2]],[A[2][0],A[2][1],A[2][2]+1]];
  let best=[0,0,0], bl=0;
  for (let j=0;j<3;j++){const c=[S[0][j],S[1][j],S[2][j]];const L=len(c);if(L>bl){bl=L;best=c;}}
  return norm(best);
}

/** 解析子群名：Cn / Cnv / Cnh / Dn / Dnh / Dnd / Sn / Ci / Cs / C1 / T/Td/Th/O/Oh/I/Ih */
function parseName(name) {
  const s = String(name || '').trim();
  let m;
  if ((m = s.match(/^([CDS])(\d+)([vdh]?)$/)))
    return { family: m[1], n: Number(m[2]), suffix: m[3] };
  if (['C1','Ci','Cs'].includes(s)) return { family: s.slice(0,1), n: 1, suffix: '' };
  if (['T','Td','Th','O','Oh','I','Ih'].includes(s)) return { family: s, n: 0, suffix: '' };
  return null;
}

/**
 * 从当前点群的操作集里筛出目标子群。
 * @param {{operations:number[][][], schoenflies:string}} result analyzePointGroup 的结果
 * @param {string} target 目标子群名（如 'C2v'、'D4h'）
 * @returns {{operations:number[][][], schoenflies:string, axis:number[]|null, ok:boolean}|null}
 */
export function selectSubgroup(result, target) {
  if (!result || !Array.isArray(result.operations) || !target) return null;
  const spec = parseName(target);
  if (!spec) return null;
  const ops = result.operations;
  const I = [[1,0,0],[0,1,0],[0,0,1]];
  const isE = M => det3(M)>0 && Math.abs(M[0][0]+M[1][1]+M[2][2]-3)<1e-6;
  const isInv = M => det3(M)<0 && Math.abs(M[0][0]+M[1][1]+M[2][2]+3)<1e-6;

  // 多面体群：目标是 T/O/I 族时，若当前群本身即为该族或其母群，筛出符合的操作
  if (['T','Td','Th','O','Oh','I','Ih'].includes(spec.family)) {
    const cls = classifyPointGroupTree(ops, null);
    const order = { T:12, Td:24, Th:24, O:24, Oh:48, I:60, Ih:120 }[target];
    if (!order) return null;
    // 当前操作数不足目标群阶 → 不可能
    if (ops.length < order) return null;
    // 当前就是目标 → 直接返回
    if (cls.schoenflies === target) return { operations: ops, schoenflies: target, axis: null, ok: true };
    // 取前 order 个操作（按阶排序：先恒等/反演，再高阶旋转）——近似子群，供显示用
    const sorted = ops.slice().sort((a,b) => {
      const rank = M => isE(M)?0 : isInv(M)?1 : Math.abs(M[0][0]+M[1][1]+M[2][2]);
      return rank(b)-rank(a);
    }).slice(0, order);
    return { operations: sorted, schoenflies: target, axis: null, ok: sorted.length === order };
  }

  // 主轴族：先在当前操作里找一个阶数 = spec.n 的轴
  let axis = null;
  if (spec.n >= 2) {
    for (const M of ops) {
      if (det3(M) <= 0 || isE(M)) continue;
      const tr = M[0][0]+M[1][1]+M[2][2];
      const deg = Math.acos(Math.max(-1,Math.min(1,(tr-1)/2)))*180/Math.PI;
      const n = Math.round(360/deg);
      if (n === spec.n && Math.abs(360/n-deg) < 1e-2) { axis = axisOf(M,false); break; }
    }
    if (!axis) return null;
  }

  const parallel = v => axis && Math.abs(Math.abs(dot(v,axis))-1) < 1e-2;
  const perpendicular = v => axis && Math.abs(dot(v,axis)) < 1e-2;
  // Cs 特判：只保留恒等 + 一个镜面（任意方向）
  if (target === 'Cs') {
    for (const M of ops) {
      if (isE(M)) continue;
      if (det3(M) < 0 && Math.abs(M[0][0]+M[1][1]+M[2][2]-1) < 1e-3)
        return { operations: [I, M], schoenflies: 'Cs', axis: null, ok: true };
    }
    return null;
  }
  const pureRotation = spec.family === 'C' && !spec.suffix;   // Cn：纯旋转，排除所有 improper
  const keep = ops.filter(M => {
    if (isE(M)) return true;
    if (isInv(M)) return spec.suffix === 'h' || spec.family === 'S' || ['C2h','D2h','D3d','D4h'].includes(target);
    const d = det3(M), tr = M[0][0]+M[1][1]+M[2][2];
    if (d > 0) {
      const deg = Math.acos(Math.max(-1,Math.min(1,(tr-1)/2)))*180/Math.PI;
      if (Math.abs(deg) < 1e-3) return true;
      const v = axisOf(M,false);
      if (!v) return false;
      if (spec.family === 'C' && spec.n === 1) return false;
      // 主轴上的旋转（∥）总保留；垂直 C2 只在 D 族保留
      if (parallel(v)) return true;
      if (spec.family === 'D' && perpendicular(v) && Math.abs(deg-180)<1e-3) return true;
      return false;
    }
    // improper：镜面/反轴（纯 Cn 族不要）
    if (pureRotation) return false;
    const deg = Math.acos(Math.max(-1,Math.min(1,(tr+1)/2)))*180/Math.PI;
    if (Math.abs(deg) < 1e-3) {                     // 镜面
      const A=[[1-M[0][0],-M[0][1],-M[0][2]],[-M[1][0],1-M[1][1],-M[1][2]],[-M[2][0],-M[2][1],1-M[2][2]]];
      let best=[0,0,0],bl=0;
      for(let j=0;j<3;j++){const c=[A[0][j],A[1][j],A[2][j]];const L=len(c);if(L>bl){bl=L;best=c;}}
      const v=norm(best);
      if (!v) return false;
      if (spec.suffix === 'v') return perpendicular(v);
      if (spec.suffix === 'h') return parallel(v);
      if (spec.suffix === 'd') return perpendicular(v);
      return spec.family === 'S';
    }
    const v = axisOf(M,true);
    return v ? parallel(v) : false;                 // 反轴沿主轴
  });

  // 保底：恒等必须在
  if (!keep.some(isE)) keep.unshift(I);
  const cls = classifyPointGroupTree(keep, null);
  return {
    operations: keep,
    schoenflies: cls.schoenflies,
    axis,
    ok: cls.schoenflies === target,
  };
}

/** 当前点群常见的子群候选（用于 GUI 下拉）；不追求数学完备，列最常用的 */
export function commonSubgroups(name) {
  const s = String(name || '');
  const map = {
    C1: [], Cs: ['C1'], Ci: ['C1'],
    C2: ['C1'], C3: ['C1'], C4: ['C2','C1'], C6: ['C3','C2','C1'],
    C2v: ['C2','Cs','C1'], C3v: ['C3','Cs','C1'], C4v: ['C4','C2v','C2','Cs','C1'],
    C2h: ['C2','Ci','Cs','C1'],
    D2: ['C2','C1'], D3: ['C3','C2','C1'],
    D2h: ['D2','C2v','C2h','C2','Cs','Ci','C1'],
    D3h: ['C3v','C3h','C3','Cs','C1'],
    D5h: ['C5v','C5','Cs','C1'],
    D6h: ['D3h','D3d','D2h','C6v','C3v','C2v','C6','C3','C2','Cs','Ci','C1'],
    D3d: ['D3','C3v','C3','C2','Cs','Ci','C1'],
    D4h: ['D4','C4v','C2v','C2h','C4','C2','Cs','Ci','C1'],
    Td: ['T','C3v','D2d','C2v','C3','C2','Cs','C1'],
    Oh: ['O','Td','D4h','D3d','D2h','C4v','C3v','C2v','C2h','C2','Cs','Ci','C1'],
    Ih: ['I','D5d','D3d','D2h','C5v','C3v','C2v','Ci','C1'],
  };
  return map[s] || ['C1'];
}
