import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {existsSync,readdirSync} from 'node:fs';
import {archive,file} from './fixtures.mjs';
import {verify} from './lock.mjs';
import {experiment} from './live-kit.mjs';
const total=()=>readdirSync(import.meta.dirname).filter(n=>n.endsWith('.json')).reduce((acc,n)=>{const r=archive(n.slice(0,-5));return acc+(Array.isArray(r?.requests)?r.requests.reduce((a,q)=>a+(q?.model==='deepseek-flash'?(q.usage?.total_tokens??0):0),0):0)},0);
const resume=process.argv[3]==='resume',tag=resume?'short-answer-lock':'targeted-lock',dataDir=resolve('code/data/studio-task-1216-targeted');
const suite=archive('preflight-fresh');
for(const {id:key,firstMessage} of suite.results.filter(x=>['volume','events'].includes(x.id))){
 if(resume&&key!=='volume')continue;
 const first=`targeted-${key}`,answer=resume||process.argv[3]==='answer',out=first+(resume?'-continued':answer?'-answers':'');
 if(resume)assert.equal(archive(first+'-answers').requests.length,0);
 if(existsSync(file(out+'.json')))continue;
 const prev=answer?archive(first):null;if(prev&&!prev.questions?.length)continue;
 const sentences=answer?archive('targeted-responses')[key]:null;
 if(prev)assert.equal(sentences.length,prev.questions.length);
 const maxKnown=200000-total(),max=2-(prev?.requests.length??0);console.log(key,max,maxKnown);if(maxKnown<=0||max<=0)continue;
 const lock=verify(tag);
 const {app,record,page,begin,close,trial,shot,elapsed}=await experiment(out,firstMessage,{max,maxKnown,dataDir});let error;
 try{
  record.lock=lock;let turn,started;
  if(!prev)turn=await begin();
  else {
   record.project=prev.project;record.answers=sentences;await page.goto(app.baseUrl+'/?lang=zh-CN&project='+record.project);
   const card=page.getByTestId('studio-intake-card');await card.waitFor();
   for(const [i,q] of prev.questions.entries()){
    assert.ok(q.options.some(o=>o.label===sentences[i]));await card.getByText(sentences[i],{exact:true}).filter({visible:true}).first().click();
    if(i+1<prev.questions.length)await card.getByRole('button',{name:'下一题'}).click();
   }
   const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/conversation'),{timeout:350000});
   started=Date.now();await page.getByTestId('studio-intake-submit').click();const r=await response;record.serverRoundTripMs=Date.now()-started;
   const responseBody=await r.json();record.http=r.status();turn=responseBody.turn;if(!turn)throw Error(JSON.stringify(responseBody).slice(0,300));record.turn={status:turn?.status,code:turn?.result?.code,readiness:turn?.result?.readiness};
  }
  if(turn.status==='prototype'){
   await page.locator('.studio-bp[aria-busy=false]').waitFor();record.usableMs=started?Date.now()-started:elapsed();
   const t=await trial();record.summary={title:t.title,commands:t.commands.map(c=>[c.name,c.inputs.map(i=>i.name)]),plan:t.surface?.plan,queries:t.queries.map(q=>q.name),roles:t.roles,flowCheck:t.flowCheck.status};
  }else record.questions=turn.result?.intake?.questions??turn.result?.questions;
  await page.locator('.studio-work-live').waitFor({state:'hidden'}).catch(()=>{});record.visible=await page.locator('body').innerText();await shot('');record.lockAfter=verify(tag);console.log(key,turn.status,record.questions?.map(q=>q.text),record.summary?.title);
 }catch(e){error=e;}finally{await close(error)}
}
