// verify_group_theory.mjs -- 特征表自洽 + 子群选择回归
import fs from 'node:fs';
import { CHARACTER_TABLES, characterTable, verifyTable, parseChar } from '../src/geom/character_tables.js';
import { generateCharacterTable, verifyGeneratedTable } from '../src/geom/ct_generate.js';
import { analyzePointGroup } from '../src/geom/point_group.js';
import { selectSubgroup, commonSubgroups } from '../src/geom/subgroups.js';
let pass=0,fail=0;
const check=(name,got,want)=>{const ok=got===want;ok?pass++:fail++;console.log(`${ok?'PASS':'FAIL'}  ${name.padEnd(30)} got=${got} want=${want}`)};
const A=(Z,xyz)=>({Z,xyz});

// 每张表：维数平方和=群阶，行列数一致，行正交
for(const name of Object.keys(CHARACTER_TABLES)) check(`${name} 自洽`,verifyTable(name),true);
check('收录表数=22',Object.keys(CHARACTER_TABLES).length,22);
check('未收录返回 null',characterTable('T')===null,true);
// 解析复数
check('parseChar 复数',JSON.stringify(parseChar('-0.5+0.866j')),JSON.stringify({re:-0.5,im:0.866}));
check('parseChar 纯虚',JSON.stringify(parseChar('1j')),JSON.stringify({re:0,im:1}));
// 特征标行正交（抽测 C3v）
const t=characterTable('C3v');
const order=t.classes.reduce((s,c)=>s+c.n,0);
let orth=true;
for(let i=0;i<t.irreps.length;i++)for(let j=0;j<t.irreps.length;j++){
  let v=0;
  for(let k=0;k<t.classes.length;k++){
    const a=parseChar(t.irreps[i].chars[k]),b=parseChar(t.irreps[j].chars[k]);
    v+=t.classes[k].n*(a.re*b.re+a.im*b.im);
  }
  if(Math.abs(v-(i===j?order:0))>1e-6) orth=false;
}
check('C3v 行正交',orth,true);

// 子群选择：Td 分子
const ch4=[A(6,[0,0,0]),...[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]].map(v=>A(1,v.map(x=>x*.629)))];
const td=analyzePointGroup(ch4,{tolerance:.05});
check('CH4=Td',td.schoenflies,'Td');
for(const [target,want] of [['T','T'],['C3v','C3v'],['C2v','C2v'],['C3','C3']]){
  const g=selectSubgroup(td,target);
  check(`Td→${target}`,g&&g.schoenflies,want);
  check(`Td→${target} ok`,g&&g.ok,true);
}
// 苯 D6h
const benz=[];for(let i=0;i<6;i++){const q=i*Math.PI/3;benz.push(A(6,[1.39*Math.cos(q),1.39*Math.sin(q),0]));}
for(let i=0;i<6;i++){const q=i*Math.PI/3;benz.push(A(1,[2.47*Math.cos(q),2.47*Math.sin(q),0]));}
const d6h=analyzePointGroup(benz,{tolerance:.05});
for(const [target,want] of [['C6','C6'],['C2v','C2v'],['Cs','Cs']]){
  const g=selectSubgroup(d6h,target);
  check(`D6h→${target}`,g&&g.schoenflies,want);
}
check('D6h 子群候选非空',commonSubgroups('D6h').length>3,true);
check('无效子群名返回 null',selectSubgroup(td,'XYZ')===null,true);

// 程序化生成（libmsym 无限族办法）：静态未存的任意 n 也能生成并通过自检
for(const [f,n] of [['Cn',9],['Cnv',5],['Cnv',8],['Cnh',7],['Dn',9],['Dnh',7]]){
  const t=generateCharacterTable(f,n);
  check(`${f}${n} 程序生成`,t?verifyGeneratedTable(t):false,true);
}
check('C9 走混合接口',characterTable('C9')!==null,true);
check('D7h 走混合接口',characterTable('D7h')!==null,true);
check('Ih 静态表可用',characterTable('Ih')!==null,true);
check('Oh 静态表可用',characterTable('Oh')!==null,true);

console.log(`\n${pass}/${pass+fail} passed`);
process.exit(fail?2:0);
