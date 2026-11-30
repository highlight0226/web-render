// verify_bz_fold.mjs -- 验证「绘制折叠」把全部越界高分点折回第一 BZ（纯 Node）
//
// 原理：ASE/HPKOT 高分点可能落在非标准胞的 BZ 外，但与 BZ 内某点相差一个倒格矢。
// geom/fold_bz.js::foldIntoBZ 在**绘制时**把点折回 BZ（不改 plan 与导出）。
// 本脚本对两个 CIF 目录 × 2D/3D 全部高分点断言：折叠后 0 越界。
import fs from 'node:fs';import path from 'node:path';
import { planKPath } from '../src/geom/kpath.js';
import { planKPath2D } from '../src/geom/kpath2d.js';
import { makeFolder } from '../src/geom/fold_bz.js';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '..', 'atest');
const SYM='H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr'.split(' ');const Z={};SYM.forEach((s,i)=>Z[s]=i+1);
function parse(txt){const par={};for(const l of txt.split('\n')){const p=l.trim().split(/\s+/);if(p.length>=2&&p[0].startsWith('_cell_'))par[p[0]]=parseFloat(p[1].replace(/\(.*\)/,''));}par._sg=parseInt((txt.match(/_space_group_IT_number\s+(\d+)/)||[])[1]||0);
  const a=par._cell_length_a,b=par._cell_length_b,c=par._cell_length_c;if(!a||!b||!c)return null;
  const al=(par._cell_angle_alpha||90)*Math.PI/180,be=(par._cell_angle_beta||90)*Math.PI/180,ga=(par._cell_angle_gamma||90)*Math.PI/180;
  const C=[[a,0,0],[b*Math.cos(ga),b*Math.sin(ga),0],[c*Math.cos(be),c*(Math.cos(al)-Math.cos(be)*Math.cos(ga))/Math.sin(ga),Math.sqrt(Math.max(c*c-(c*Math.cos(be))**2-(c*(Math.cos(al)-Math.cos(be)*Math.cos(ga))/Math.sin(ga))**2,1e-12))]];
  return {C,sg:par._sg};}
function planes(plan){if(plan.bz.planes&&plan.bz.planes.length)return plan.bz.planes;
  const V=plan.bz.vertices||[],pl=[];for(let i=0;i<V.length;i++){const A=V[i],B=V[(i+1)%V.length],M=[(A[0]+B[0])/2,(A[1]+B[1])/2,(A[2]+B[2])/2];if(Math.hypot(...M)>1e-12)pl.push(M.map(x=>2*x));}return pl;}
function outside(k,pl){let d=-1e9;for(const G of pl){const v=k[0]*G[0]+k[1]*G[1]+k[2]*G[2]-(G[0]**2+G[1]**2+G[2]**2)/2;if(v>d)d=v;}return d;}
let total=0,before=0,after=0,skipped=0;const bad=[];
const EXPECT_COUNT = { [path.join(DATA, 'layer_cif')]: 73, [path.join(DATA, 'kpath_cif')]: 29 };
for(const [label,dir,is2D] of [['2D',path.join(DATA, 'layer_cif'),true],['3D-layer',path.join(DATA, 'layer_cif'),false],['3D-kpath',path.join(DATA, 'kpath_cif'),false]]){
  const cifs = fs.readdirSync(dir).filter(f=>f.endsWith('.cif'));
  if (EXPECT_COUNT[dir] && cifs.length < EXPECT_COUNT[dir]) { console.log(`FAIL  ${dir} 夹具不足：${cifs.length}/${EXPECT_COUNT[dir]}`); skipped++; }
  for(const fn of cifs){const cell=parse(fs.readFileSync(path.join(dir,fn),'utf8'));if(!cell){skipped++;continue;}
    const plan=is2D?planKPath2D(cell.C):planKPath(cell.C,{lattice:'auto',meta:cell.sg?{number:cell.sg}:null});if(!plan){skipped++;continue;}
    const pl=planes(plan);
    for(const p of plan.points){total++;if(outside(p.cart,pl)>1e-6)before++;
      const folder=makeFolder(plan);const folded=folder.fold(p.cart);const d=outside(folded,pl);if(d>1e-6){after++;bad.push([label,fn,p.label,d.toFixed(4)]);}
    }
  }
}
console.log(`总点数 ${total}，跳过文件 ${skipped}，折叠前越界 ${before}，折叠后越界 ${after}`);
bad.slice(0,15).forEach(x=>console.log('  FAIL',x.join(' | ')));
process.exit((after || skipped || !total) ? 2 : 0);
