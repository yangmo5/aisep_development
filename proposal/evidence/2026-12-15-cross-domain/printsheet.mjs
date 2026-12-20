import {read}from'./shared.mjs';import fs from'node:fs';
for(const arg of process.argv.slice(2))if(fs.existsSync(arg+'-answer-1.txt')){let t=read(arg+'-answer-1.txt')?.tool;console.log(arg,t?.inputs?.map(i=>[i.key,i.label,i.unit,i.min,i.initial].join('/')).join(' '),t?.outputs?.map(i=>i.key+'='+i.formula).join(' '),t?.checks?.map(i=>i.condition));}
