// verify_point_group.mjs -- 分子/团簇点群识别的纯 Node 回归（无需浏览器/WASM）
//
// 覆盖：常见点群（C1/Cs/Ci/C2/C2v/C2h/D2h/C3v/D3h/Td/D6h/Oh）、
//       线性分子（C∞v/D∞h）、容差鲁棒性、元素等价性、等价原子分组。
// 用法：node tools/verify_point_group.mjs

import { analyzePointGroup, symmetrize, classifyGeometry, symmetryElements, classifyPointGroupTree, filterSymmetryElements, summarizeOperations, summarizeElements } from '../src/geom/point_group.js';

let pass = 0, fail = 0;
const check = (name, got, want, extra='') => {
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(24)} got=${got} want=${want}${extra ? '  ' + extra : ''}`);
};

const atom = (Z, xyz) => ({ Z, xyz });
const ring = (n, R, Z) => Array.from({length:n}, (_,i) => {
  const t = 2*Math.PI*i/n;
  return atom(Z, [R*Math.cos(t), R*Math.sin(t), 0]);
});

// ---- 基础点群 ----
check('H2O', analyzePointGroup([atom(8,[0,0,0]), atom(1,[.757,.586,0]), atom(1,[-.757,.586,0])], {tolerance:.1}).schoenflies, 'C2v');
check('CH4 (Td)', analyzePointGroup([atom(6,[0,0,0]), ...[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(v=>atom(1,v.map(x=>x*.629)))], {tolerance:.1}).schoenflies, 'Td');
check('NH3 (C3v)', analyzePointGroup([atom(7,[0,0,.3]), ...[0,1,2].map(i=>{const t=2*Math.PI*i/3;return atom(1,[.94*Math.cos(t),.94*Math.sin(t),-.1]);})], {tolerance:.05}).schoenflies, 'C3v');
check('benzene (D6h)', analyzePointGroup([...ring(6,1.39,6), ...ring(6,2.47,1)], {tolerance:.05}).schoenflies, 'D6h');
check('BF3 (D3h)', analyzePointGroup([atom(5,[0,0,0]), ...[0,1,2].map(i=>{const t=2*Math.PI*i/3;return atom(9,[1.3*Math.cos(t),1.3*Math.sin(t),0]);})], {tolerance:.05}).schoenflies, 'D3h');
check('SF6 (Oh)', analyzePointGroup([atom(16,[0,0,0]), ...[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].map(v=>atom(9,v.map(x=>x*1.56)))], {tolerance:.05}).schoenflies, 'Oh');
check('CH2Cl2 (D2h)', analyzePointGroup([
  atom(6,[0,0,0]), atom(1,[.9,0,.6]), atom(1,[-.9,0,-.6]), atom(17,[0,1.5,0]), atom(17,[0,-1.5,0]),
], {tolerance:.1}).schoenflies, 'D2h');

// ---- 线性分子 ----
check('CO2 (D∞h)', analyzePointGroup([atom(6,[0,0,0]), atom(8,[1.16,0,0]), atom(8,[-1.16,0,0])], {tolerance:.1}).schoenflies, 'D∞h');
check('CO (C∞v)', analyzePointGroup([atom(6,[0,0,0]), atom(8,[1.13,0,0])], {tolerance:.1}).schoenflies, 'C∞v');

// ---- 低对称 ----
check('CH3Cl (C3v)', analyzePointGroup([atom(6,[0,0,0]), ...[0,1,2].map(i=>{const t=2*Math.PI*i/3;return atom(1,[1.09*Math.cos(t),1.09*Math.sin(t),.36]);}), atom(17,[0,0,-1.5])], {tolerance:.05}).schoenflies, 'C3v');
check('isosceles HHO (C2v)', analyzePointGroup([atom(1,[0,0,0]), atom(1,[1,0,0]), atom(8,[.5,.8,0])], {tolerance:.05}).schoenflies, 'C2v');

// ---- 元素等价性：把 Td 的一个 H 换成 D 应大幅降对称 ----
const methaneMixed=[atom(6,[0,0,0]), atom(1,[.629,.629,.629]), atom(1,[.629,-.629,-.629]), atom(1,[-.629,.629,-.629]), atom(2,[-.629,-.629,.629])];
const mixed = analyzePointGroup(methaneMixed, {tolerance:.1});
check('CH3D 不是 Td', mixed.schoenflies === 'Td' ? 'Td' : 'lowered', 'lowered', `got=${mixed.schoenflies}`);

// ---- 等价原子分组 ----
const benz = analyzePointGroup([...ring(6,1.39,6), ...ring(6,2.47,1)], {tolerance:.05});
check('benzene 等价组数=2', benz.equivalent.length, 2);
check('benzene 等价组大小=6/6', benz.equivalent.map(g=>g.length).sort().join('/'), '6/6');

// ---- 容差鲁棒性：轻微畸变仍判 Td ----
const distorted=[atom(6,[0,0,0]), ...[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map((v,i)=>atom(1,v.map(x=>x*.629+(i===0?.02:0))))];
check('CH4 轻微畸变仍 Td', analyzePointGroup(distorted, {tolerance:.15}).schoenflies, 'Td');

// ---- 几何预分类（libmsym eigenvaluesToGeometry 移植）----
const clsWater = classifyGeometry(
  [{Z:8,xyz:[0,0,0]}, {Z:1,xyz:[.757,.586,0]}, {Z:1,xyz:[-.757,.586,0]}].map(a=>a.xyz), [8,1,1]);
check('H2O 几何=平面', clsWater.kind === 'planar-irregular' || clsWater.kind === 'planar-regular' ? clsWater.kind : 'planar*', 'planar-irregular');
const clsLinear = classifyGeometry([[0,0,0],[1.16,0,0],[-1.16,0,0]], [6,8,8]);
check('CO2 几何=线性', clsLinear.kind, 'linear');
const clsMethane = classifyGeometry(
  [[0,0,0],[.629,.629,.629],[.629,-.629,-.629],[-.629,.629,-.629],[-.629,-.629,.629]], [6,1,1,1,1]);
check('CH4 几何=球陀螺', clsMethane.kind, 'spherical');

// ---- 对称化输出（libmsym msymSymmetrizeElements 思路）----
const distortedBenz = [...ring(6,1.39,6), ...ring(6,2.47,1)].map((a,i) => ({
  Z:a.Z, xyz:a.xyz.map((x,j) => x + (i%3===0 ? 0.02 : 0) * (j===1?1:0)),
}));
const pgBenz = analyzePointGroup(distortedBenz, {tolerance:.08});
const symBenz = symmetrize(distortedBenz, pgBenz, {tolerance:.08});
check('对称化返回等长原子表', symBenz.length, 12);
check('对称化降低畸变', symBenz.maxShift > 0 && symBenz.maxShift < 0.5 ? 'ok' : 'bad', 'ok', `shift=${symBenz.maxShift.toFixed(4)}`);

// ---- 大团簇假操作 bug（本次修复核心）：30 原子 D2h 团簇不应产生 >4 个操作 ----
let seed=42; const rnd=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296-0.5;};
const cluster=[];
for(const v of [[-1,-1,-1],[1,1,-1],[1,-1,1],[-1,1,1]]) cluster.push({Z:11,xyz:[v[0]*3,v[1]*4,v[2]*2].map(x=>x+rnd()*.04)});
for(const v of [[-1,0,0],[1,0,0],[0,-1,0],[0,1,0],[0,0,-1],[0,0,1]]) cluster.push({Z:17,xyz:v.map(x=>x*5+rnd()*.04)});
for(let i=0;i<20;i++) cluster.push({Z:8,xyz:[(i%4-1.5)*2,(Math.floor(i/4)-2)*2,rnd()*.04]});
const pgCluster = analyzePointGroup(cluster, {tolerance:.1});
check('30 原子团簇点群=D2', pgCluster.schoenflies, 'D2');
check('30 原子团簇操作数=4（无假操作）', pgCluster.nOps, 4);

// ---- 对称元素提取（供 3D 可视化）----
const elWater = symmetryElements(analyzePointGroup([atom(8,[0,0,0]), atom(1,[.757,.586,0]), atom(1,[-.757,.586,0])], {tolerance:.05}));
check('H2O 元素: 1轴+2镜面', `${elWater.filter(e=>e.type==='axis').length}/${elWater.filter(e=>e.type==='mirror').length}`, '1/2');
const elMethane = symmetryElements(analyzePointGroup([atom(6,[0,0,0]), ...[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(v=>atom(1,v.map(x=>x*.629)))], {tolerance:.05}));
check('CH4 元素: 3×C2+4×C3', `${elMethane.filter(e=>e.type==='axis'&&e.order===2).length}/${elMethane.filter(e=>e.type==='axis'&&e.order===3).length}`, '3/4');
check('CH4 元素: 6镜面', elMethane.filter(e=>e.type==='mirror').length, 6);
const elBenz = symmetryElements(analyzePointGroup([...ring(6,1.39,6), ...ring(6,2.47,1)], {tolerance:.05}));
check('苯元素: 有C6轴', elBenz.some(e=>e.type==='axis'&&e.order===6) ? 'yes' : 'no', 'yes');
check('苯元素: 有反演中心', elBenz.some(e=>e.type==='inversion') ? 'yes' : 'no', 'yes');

// ---- C60 富勒烯（Ih，非晶体学点群；用户实测曾错判 Th/Tm）----
const phi=(1+Math.sqrt(5))/2;
const ico=[];for(const s1 of [-1,1])for(const s2 of [-1,1])ico.push([0,s1,s2*phi],[s1,s2*phi,0],[s1*phi,0,s2]);
const dd=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const icoEdges=[];for(let i=0;i<12;i++)for(let j=i+1;j<12;j++)if(Math.abs(dd(ico[i],ico[j])-2)<1e-6)icoEdges.push([i,j]);
const lerp=(a,b,t)=>a.map((x,i)=>x*(1-t)+b[i]*t);
const c60=[];for(const [i,j] of icoEdges){c60.push({Z:6,xyz:lerp(ico[i],ico[j],1/3)});c60.push({Z:6,xyz:lerp(ico[i],ico[j],2/3)});}
const pgC60 = analyzePointGroup(c60,{tolerance:.05,maxN:10});
check('C60 原子数=60', c60.length, 60);
check('C60 点群=Ih（非晶体学）', pgC60.schoenflies, 'Ih');
check('C60 操作数=120', pgC60.nOps, 120);
const elC60 = symmetryElements(pgC60);
check('C60 有 C5 轴', elC60.some(e=>e.type==='axis'&&e.order===5) ? 'yes' : 'no', 'yes');
check('C60 有反演中心', elC60.some(e=>e.type==='inversion') ? 'yes' : 'no', 'yes');

// ---- 非晶体学无限族（判定树应自然覆盖，无需表格）----
const cycle = (n, R, Z=6, phase=0) => Array.from({length:n},(_,i)=>{
  const t=2*Math.PI*i/n+phase; return atom(Z,[R*Math.cos(t),R*Math.sin(t),0]);
});
// 平面正 n 元环本身就是 Dnh（有 n 条垂直 C2 + σh），不是 Cn
check('平面五元环 → D5h', analyzePointGroup(cycle(5,1.4),{tolerance:.05,maxN:12}).schoenflies, 'D5h');
check('平面七元环 → D7h', analyzePointGroup(cycle(7,1.4),{tolerance:.05,maxN:12}).schoenflies, 'D7h');
check('平面六元环 → D6h', analyzePointGroup(cycle(6,1.4),{tolerance:.05,maxN:12}).schoenflies, 'D6h');
// 交错双层 n 元环（同元素、上下错开 π/n）→ Dnd
const stagger = (n) => [...cycle(n,1.4,6,0), ...cycle(n,1.4,6,Math.PI/n).map(a=>({Z:a.Z,xyz:[a.xyz[0],a.xyz[1],1.2]}))];
check('交错双层五环 → D5d', analyzePointGroup(stagger(5),{tolerance:.05,maxN:12}).schoenflies, 'D5d');
check('交错双层七环 → D7d', analyzePointGroup(stagger(7),{tolerance:.05,maxN:12}).schoenflies, 'D7d');

// ---- Sn 反轴族（用纯操作矩阵验证分类分支；真实 S4 分子几何极罕见）----
const matI=[[1,0,0],[0,1,0],[0,0,1]];
const matMul=(A,B)=>[0,1,2].map(i=>[0,1,2].map(j=>A[i][0]*B[0][j]+A[i][1]*B[1][j]+A[i][2]*B[2][j]));
const rotZ=deg=>{const t=deg*Math.PI/180,c=Math.cos(t),s=Math.sin(t);return [[c,-s,0],[s,c,0],[0,0,1]]};
const sigH=[[1,0,0],[0,1,0],[0,0,-1]];
const S4ops=[matI,rotZ(180),matMul(rotZ(90),sigH),matMul(rotZ(270),sigH)];
const S6ops=[matI,rotZ(120),rotZ(240),matMul(rotZ(60),sigH),matMul(rotZ(180),sigH),matMul(rotZ(300),sigH)];
check('S4 操作集 → S4', classifyPointGroupTree(S4ops,null).schoenflies, 'S4');
check('S6 操作集 → S6', classifyPointGroupTree(S6ops,null).schoenflies, 'S6');
// K/Kh 单原子球对称
const kh=analyzePointGroup([atom(11,[1,2,3])]);
check('单原子 → Kh', kh.schoenflies, 'Kh');

// ---- 对称元素按类型过滤（GUI 分类开关）----
const elBenz2 = symmetryElements(analyzePointGroup([...ring(6,1.39,6), ...ring(6,2.47,1)], {tolerance:.05}));
const total = elBenz2.length, nM = elBenz2.filter(e=>e.type==='mirror').length;
check('默认全显示', filterSymmetryElements(elBenz2, {}).length, total);
check('关镜面后减少', filterSymmetryElements(elBenz2, {'σ':false}).length, total-nM);
check('关镜面无 mirror', filterSymmetryElements(elBenz2, {'σ':false}).some(e=>e.type==='mirror')?'has':'none', 'none');
check('关 C6 后无 C6', filterSymmetryElements(elBenz2, {'C6':false}).some(e=>e.label==='C6')?'has':'none', 'none');
check('关反演无 inversion', filterSymmetryElements(elBenz2, {'i':false}).some(e=>e.type==='inversion')?'has':'none', 'none');
const allKeys=Object.fromEntries([...new Set(elBenz2.map(e=>e.label))].map(k=>[k,false]));
check('全关为空', filterSymmetryElements(elBenz2, allKeys).length, 0);

// ---- 对称操作汇总（面板「对称操作数」的构成）----
const sumW = summarizeOperations(analyzePointGroup([atom(8,[0,0,0]), atom(1,[.757,.586,0]), atom(1,[-.757,.586,0])], {tolerance:.05}).operations);
check('H2O 操作构成总数', sumW.reduce((s,g)=>s+g.count,0), 4);
check('H2O 有 1×C2', sumW.find(g=>g.label==='C2')?.count, 1);
check('H2O 有 2×σ', sumW.find(g=>g.label==='σ')?.count, 2);
const sumC60 = summarizeOperations(pgC60.operations);
check('C60 构成总数=120', sumC60.reduce((s,g)=>s+g.count,0), 120);
check('C60 有 24×C5', sumC60.find(g=>g.label==='C5')?.count, 24);
check('C60 有 20×S6', sumC60.find(g=>g.label==='S6')?.count, 20);
check('C60 有 24×S10', sumC60.find(g=>g.label==='S10')?.count, 24);
check('C60 有反演 i', sumC60.find(g=>g.label==='i')?.count, 1);
check('C60 有 15×σ', sumC60.find(g=>g.label==='σ')?.count, 15);

// ---- 对称元素分类计数（C60 的 Ih：i1/C2·15/C3·10/C5·6/σ15/S6·10/S10·6）----
const elC60full = symmetryElements(pgC60);
const cntC60 = {};
for (const e of elC60full) cntC60[e.label] = (cntC60[e.label] || 0) + 1;
check('C60 元素 i=1', cntC60['i'] || 0, 1);
check('C60 元素 C2=15', cntC60['C2'] || 0, 15);
check('C60 元素 C3=10', cntC60['C3'] || 0, 10);
check('C60 元素 C5=6', cntC60['C5'] || 0, 6);
check('C60 元素 σ=15', cntC60['σ'] || 0, 15);
check('C60 元素 S6=10', cntC60['S6'] || 0, 10);
check('C60 元素 S10=6', cntC60['S10'] || 0, 6);
check('C60 无 S2 轴（S2 即 i）', cntC60['S2'] || 0, 0);
check('C60 无 E 元素', cntC60['E'] || 0, 0);

// ---- 不变量：每个画出来的对称元素，其 label 必须存在于分类开关（summarizeOperations）里 ----
// 这条锁住「不受控制的 S3」这类回归：两处分类必须同源（classifyOperation）。
const invariantMols = {
  '苯(D6h)': [...ring(6,1.39,6), ...ring(6,2.47,1)],
  'C60(Ih)': c60,
  'H2O(C2v)': [atom(8,[0,0,0]), atom(1,[.757,.586,0]), atom(1,[-.757,.586,0])],
  'CH4(Td)': [atom(6,[0,0,0]), ...[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(v=>atom(1,v.map(x=>x*.629)))],
  'SF6(Oh)': [atom(16,[0,0,0]), ...[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]].map(v=>atom(9,v.map(x=>x*1.56)))],
};
for (const [name, mol] of Object.entries(invariantMols)) {
  const rr = analyzePointGroup(mol, { tolerance: .05, maxN: 10 });
  const swLabels = new Set(summarizeOperations(rr.operations).map(g => g.label));
  const elLabels = [...new Set(symmetryElements(rr).map(e => e.label))];
  const orphan = elLabels.filter(l => !swLabels.has(l));
  check(`${name} 元素都有对应开关`, orphan.length ? orphan.join('+') : 'none', 'none');
}
// 苯的 S3 必须独立成项（此前被并进 S6，导致页面出现不受控的 S3）
const benzS3 = summarizeOperations(analyzePointGroup([...ring(6,1.39,6), ...ring(6,2.47,1)],{tolerance:.05}).operations).find(g=>g.label==='S3');
check('苯 S3 独立成项', benzS3 ? benzS3.count : 0, 2);

// ---- 对称元素汇总（面板「对称元素数 / 元素组成」，与分类开关一一对应）----
const elB = symmetryElements(benz);
const sumB = summarizeElements(elB);
check('苯 元素总数=19', elB.length, 19);
check('苯 元素组成求和=19', sumB.reduce((s,g)=>s+g.count,0), 19);
check('苯 组成有 7×C2', sumB.find(g=>g.label==='C2')?.count, 7);
check('苯 组成有 1×S3', sumB.find(g=>g.label==='S3')?.count, 1);
check('苯 组成有 1×S6', sumB.find(g=>g.label==='S6')?.count, 1);
check('苯 组成按阶降序', sumB[0].order >= sumB[sumB.length-1].order, true);
const sumC = summarizeElements(symmetryElements(pgC60));
check('C60 元素总数=63', sumC.reduce((s,g)=>s+g.count,0), 63);
// 开关集合 == 元素集合：每个元素的 label 都必须有开关，反之开关不该多余
const swB = new Set(sumB.map(g=>g.label));
const elBs = new Set(elB.map(e=>e.label));
check('苯 开关集合==元素集合', [...elBs].every(l=>swB.has(l)) && swB.size===elBs.size, true);

console.log(`\n${pass}/${pass+fail} passed`);
process.exit(fail ? 2 : 0);
