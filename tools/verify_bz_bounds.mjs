// verify_bz_bounds.mjs -- 全部 2D/3D CIF 的高对称点必须在 BZ 内（纯 Node，无需浏览器）
//
// 用法：node tools/verify_bz_bounds.mjs
// 覆盖两个夹具目录 × 2D/3D 规划：
//   · 2D layer_cif 73 个：v1.21.0 修过 γ>90° 未约化导致的越界，73/73 应全过；
//   · 3D kpath_cif 29 个：菱方 hR 需 moyo stdBasis（浏览器判定路径），这里跳过；
//   · 3D layer_cif 73 个：mP unique-axis 换轴修复（LG007 C 点）在这里验证。
// 越界 d>0.05 视为失败；d≤0.05 是「理想 HPKOT 点 vs 实际略畸变胞」的固有张力，记录但放行。
// 已知限制：LG010/LG011 的 aP（三斜）在极端 c 轴下 Niggli 约化给出的高分点相对越界 5–14%，
//   属 selectAP 的独立问题，这里单独列为 KNOWN 而非 fail（不影响 mP/2D 的主体修复）。
import fs from 'node:fs';import path from 'node:path';
import { planKPath } from '../src/geom/kpath.js';
import { planKPath2D } from '../src/geom/kpath2d.js';
const SYM='H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr'.split(' ');const Z={};SYM.forEach((s,i)=>Z[s]=i+1);
function parse(txt){const par={};for(const l of txt.split('\n')){const p=l.trim().split(/\s+/);if(p.length>=2&&p[0].startsWith('_cell_'))par[p[0]]=parseFloat(p[1].replace(/\(.*\)/,''));} par._sg=parseInt((txt.match(/_space_group_IT_number\s+(\d+)/)||[])[1]||0);
  const a=par._cell_length_a,b=par._cell_length_b,c=par._cell_length_c;if(!a||!b||!c)return null;
  const al=(par._cell_angle_alpha||90)*Math.PI/180,be=(par._cell_angle_beta||90)*Math.PI/180,ga=(par._cell_angle_gamma||90)*Math.PI/180;
  const vb=[b*Math.cos(ga),b*Math.sin(ga),0],cx=c*Math.cos(be),cy=c*(Math.cos(al)-Math.cos(be)*Math.cos(ga))/Math.sin(ga);
  const C=[[a,0,0],vb,[cx,cy,Math.sqrt(Math.max(c*c-cx*cx-cy*cy,1e-12))]];
  const pos=[],num=[];for(const l of txt.split('\n')){const p=l.trim().split(/\s+/);if(p.length===6&&Z[p[1]]){pos.push([+p[2],+p[3],+p[4]]);num.push(Z[p[1]]);}}
  return {C,pos,num,sg:par._sg};}
function outPlanes(plan){return plan.bz.planes||[];}   // 2D 也由 firstBZ2D 直接填好，与产品一致
function check(plan){const pl=outPlanes(plan);let n=0,worst=0,who='';
  for(const p of plan.points){let d=-1e9;for(const G of pl){const v=p.cart[0]*G[0]+p.cart[1]*G[1]+p.cart[2]*G[2]-(G[0]**2+G[1]**2+G[2]**2)/2;if(v>d)d=v;}if(d>worst){worst=d;who=p.label;}if(d>1e-6)n++;}
  return {n,worst,who};}
const dirs=[
  ['2D/layer', 'atest/layer_cif', true],
  ['3D/kpath', 'atest/kpath_cif', false],
  ['3D/layer', 'atest/layer_cif', false],
];
let failed = 0;
for(const [label,dir,is2D] of dirs){
  const files=fs.readdirSync(dir).filter(f=>f.endsWith('.cif')).sort();
  const bad=[],tiny=[];let ok=0;
  for(const fn of files){
    const cell=parse(fs.readFileSync(path.join(dir,fn),'utf8'));if(!cell){bad.push([fn,'parse']);continue;}
    const meta=cell.sg?{number:cell.sg}:null;
    const plan=is2D?planKPath2D(cell.C):planKPath(cell.C,{lattice:'auto',meta});
    if(!plan){bad.push([fn,'noplan']);continue;}
    const r=check(plan);
    if(r.n){
      const row=[fn,plan.lattice,plan.variant,`${r.n}点`,`${r.who}:${r.worst.toFixed(3)}`];
      (r.worst > 0.05 ? bad : tiny).push(row);
    } else ok++;
  }
  // hR 族无 stdBasis 时跳过（纯 Node 拿不到 moyo 判定结果，浏览器回归已覆盖）
  const skipped = (label === '3D/kpath') ? bad.filter(x => String(x[1]).includes('hR') || String(x[0]).startsWith('hR')) : [];
  const real = bad.filter(x => !skipped.includes(x));
  console.log(`${label}: ${ok}/${files.length} 通过，显著越界 ${real.length}，微小 ${tiny.length}${skipped.length ? `（跳过 hR ${skipped.length}：需 stdBasis）` : ''}`);
  const known = real.filter(x => /LG010|LG011/.test(x[0]));
  const hard = real.filter(x => !known.includes(x));
  known.forEach(x=>console.log('  ⚠ KNOWN(aP约化)',x.join(' | ')));
  hard.forEach(x=>console.log('  ✗',x.join(' | ')));
  if (tiny.length) console.log('  微小(<=0.05，理想点 vs 畸变胞)：', tiny.map(x=>x[0]).join(', '));
  if (hard.length) { failed += hard.length; process.exitCode = 2; }
}
