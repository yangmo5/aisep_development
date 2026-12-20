import fs from 'node:fs';import {read,f} from './inputs.mjs';
let n=0,t=0;for(const file of fs.readdirSync(f('.')).filter(x=>/^(first|next|again)-.\.json$/.test(x))){const j=read(file),events=j.events.filter(e=>e.type==='model_call_end'),total=events.reduce((s,v)=>s+v.total,0);n+=j.events.filter(e=>e.type==='model_call_start').length;t+=total;
console.log(file,j.cut??j.error??j.status??'...',events.length,total,Math.round(j.responseMs/1000)||'',j.trial?.commands?.join(' | ')??j.questions?.map(x=>x.text)?.join(' | ')??'')}
console.log(n,t);
