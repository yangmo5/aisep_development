import {read,put,has,data,file,now,line,limits,order,check} from './base.mjs';import {pair} from './run.mjs';import {runStudio} from './studio.mjs';import {direct} from './direct.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
export async function amend({page,r,trial,settle,snap,ask}){
 const text=page.locator('#hci-conversation-form textarea[name=message]');const before=await trial();r.before={world:before?.worldHash,working:before?.working};r.http=[];page.on('response',res=>{if(res.request().method()==='POST')r.http.push([res.url().split('/').pop(),res.status()])});
 const apply=page.getByTestId('surface-apply').or(page.getByTestId('collection-change-apply')).or(page.locator('dialog[open]').getByRole('button',{name:'采用',exact:true})).first();
 if(!await text.isVisible())await text.waitFor({timeout:3200});await text.fill(r.prompt);await page.locator('#hci-conversation-form .studio-send').click();r.sent=now();await page.waitForTimeout(1600);await settle();
 r.preview=await page.locator('body').innerText();await snap('preview');
 if(await apply.isVisible()&&await apply.isEnabled()){r.adoption='simulation on a test copy';await apply.click();await page.waitForTimeout(1200);await settle()}
 await page.waitForTimeout(450);const t=await trial();r.after={world:t?.worldHash,working:t?.working};await snap('feedback');await page.reload();await page.waitForTimeout(1350);await snap('reopen');r.reopen=await page.locator('body').innerText();
}
const spec=read('sealed.json');
async function one(run){const id=run.slice(0,2),side=run[3],stage=run[2]==='c'?'change':'repair';const m=pair(id).main+side;const c=spec.cases.find(c=>c.id===id);const fault=stage==='repair'?read('faults/'+id+side+'.json'):null;const from=fault?.from??m;assert.ok([m,id+'c'+side,id+'x'+side].includes(from));const orig=read('runs/'+from+'.json');const prompt=fault?.feedback??c.change;const key=side==='A'&&has('checks/'+from+'/operate.json')?'operate-'+from:side==='A'&&has('checks/'+from+'/roles.json')?'roles-'+from:from;
 const r={run,from:key,parent:from,id,side,phase:run[2],stage,at:now(),code:check(),project:orig.project,requests:[],rounds:[],wait:0,limit:limits[stage],prompt};put('start/'+run+'.json',{at:r.at,code:r.code,prompt,from:key,limit:r.limit});console.log(run,r.at);const start=Date.now();const ask=async questions=>{const answers=questions.map(()=> '没有其他特别要求，按常见做法处理。');r.rounds.push({questions,answers});return answers};
 try{if(side==='D')await direct(r,ask);else await runStudio(r,ask,amend)}catch(e){r.runnerError=e.message.slice(0,250)}finally{r.end=now();r.elapsed=Date.now()-start;r.known=r.requests.reduce((n,q)=>n+(q.total??0),0);r.missing=r.requests.filter(q=>q.total==null).length;r.afterLock=check();put('runs/'+run+'.json',r);console.log(run,r.elapsed,r.known,r.http,r.error??r.runnerError,r.adoption,r.after?.working?.revision)}
}
if(process.argv[2]==='--feedback'){check(true);const jobs=process.argv.slice(3);const task=async()=>{while(jobs.length){const k=jobs.shift();if(!has('start/'+k+'.json'))await one(k)}};await Promise.all([task(),task(),task()]);}

