import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {setTimeout as delay} from 'node:timers/promises';import {direct} from './direct.mjs';import {runStudio} from './studio.mjs';
import {check,put,read,file,now,line,has,hash,sha,order,limits,ids,data} from './base.mjs';
const name=s=>'runs/'+s+'.json';const fallback='没有其他特别要求，按常见做法处理。';
const suite=read('sealed.json');assert.equal(hash(file('sealed.json')),fs.readFileSync(file('sealed.sha256'),'utf8').trim());assert.deepEqual(suite.cases.map(c=>c.id),ids);
export function pair(id){
 const runs=order(id).map(side=>read(name(id+'n'+side)));
 const facts=r=>[...new Set(r.rounds.flatMap(g=>(g.answers??[]).map((answer,i)=>answer===fallback?'':`${g.questions[i].text} — ${answer}`)).filter(Boolean))].sort();
 const a=facts(runs[0]),b=facts(runs[1]);const union=[...new Set([...a,...b])];
 const same=JSON.stringify(a)===JSON.stringify(b)&&!runs.some(r=>r.rounds.some(g=>g.timeout));
 return {same,union,main:id+(same?'n':'m')};
}
async function job(run){if(has(name(run)))return;if(has('start/'+run+'.json'))throw Error('Start already recorded for '+run);const [,id,phase,side]=/^([PRLI][123])([nmc])([AD])$/.exec(run);const c=suite.cases.find(i=>i.id===id);let prompt=c.first,from;const stage=phase==='c'?'change':'initial';if(phase==='m'){const {same,union}=pair(id);assert.ok(!same);prompt+='\n'+union.join('\n')}if(phase==='c'){from=pair(id).main+side;prompt=c.change} const lock=check();const r={run,id,side,stage,phase,from,project:from?read(name(from)).project:undefined,at:now(),code:lock,prompt,requests:[],rounds:[],wait:0,limit:limits[stage]};put('start/'+run+'.json',{at:r.at,code:lock,prompt,from,limit:r.limit});const start=Date.now();console.log(now(),run,'start');
 async function ask(qs,signal){const n=r.rounds.length,key=run+'-'+n;const g={key,at:now(),questions:qs};r.rounds.push(g);const f='answers/'+key+'.json';let answers;const t=Date.now();put('questions/'+key+'.json',g);console.log(key,qs.map(q=>q.text));
 if(phase==='n'&&!n&&qs.length<=4){while(!has(f)&&Date.now()-t<360000&&!signal?.aborted){await delay(450);r.wait=Date.now()-t}if(has(f)){answers=read(f);assert.equal(answers.length,qs.length);assert.ok(answers.every(a=>typeof a==='string'))}else g.timeout=true}
 g.answers=qs.map((q,i)=>answers?.[i]||fallback);g.until=now();put('answered/'+key+'.json',g);return g.answers;}
 try{if(side==='A')await runStudio(r,ask,from?(await import('./change.mjs')).amend:null);else await direct(r,ask)}catch(e){r.runnerError=e.message.slice(0,280)}finally{r.end=now();r.elapsed=Date.now()-start-r.wait;r.known=r.requests.reduce((n,q)=>n+(q.total??0),0);r.missing=r.requests.filter(q=>q.total==null).length;if(r.elapsed>r.limit.ms||r.known>=r.limit.tokens||r.requests.length>r.limit.calls)r.cut=true;r.afterLock=check();put(name(run),r);line('completed.jsonl',{run,elapsed:r.elapsed,known:r.known,missing:r.missing,requests:r.requests.length,finish:r.finish??r.turns?.at(-1)?.status,error:r.error??r.runnerError,cut:r.cut,html:!!r.html,surface:r.surface});console.log(now(),run,r.known,r.title,r.finish,r.error??r.runnerError)}
}
if(process.argv[2]==='--live'){
 check(true);
 const jobs=process.argv.slice(3);
 async function worker(){while(jobs.length){
  const key=jobs.shift();if(key.length===4){await job(key);continue;}
  const [first,second]=order(key.slice(0,2));const begin=job(key+first);await delay(450);await Promise.all([begin,job(key+second)]);
 }}
 await Promise.all([worker(),worker()]);
}
