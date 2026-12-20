import fs from 'node:fs';import {file,has,read} from './base.mjs';
for(const f of fs.readdirSync(file('start'))){const k=f.slice(0,-5);if(has('runs/'+f)){const r=read('runs/'+f);console.log(k,r.elapsed/1000,r.known,r.turns?.map(t=>t.status).join('>')??r.finish,r.surface??'',r.error??r.runnerError??'',r.html?'HTML':'');}else console.log(k,'running',has('live/'+k+'.jsonl')?fs.readFileSync(file('live/'+k+'.jsonl'),'utf8').trim().split('\n').length:0)}
await import('./pending.mjs');
