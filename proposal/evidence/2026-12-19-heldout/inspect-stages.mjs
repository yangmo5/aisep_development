import {read} from './base.mjs';
for (const id of ['L1','I3','I2','P3','R3']) {const r=read('runs/'+id+'nA.json');console.log(id,r.requests.map(q=>{let a;try{a=JSON.parse(q.answer)}catch{}return (a?Object.keys(a).slice(0,2).join('/'):'?')+' '+(q.answer?.length||0)}).join(', ').slice(0,202),r.turns?.at(-1)?.status);}
