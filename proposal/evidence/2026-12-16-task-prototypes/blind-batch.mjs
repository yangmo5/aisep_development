import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {archive,file} from './fixtures.mjs';
import {verify,sha} from './lock.mjs';
import {experiment} from './live-kit.mjs';
const suffix=process.argv[3]==='fresh'?'-fresh':'';
const suite=archive('preflight'+suffix),draw=archive('draw'+suffix);assert.equal(suite.drawHash,sha(JSON.stringify(draw.cases)));
const batch=process.argv[3]??'first',tag=batch==='first'?'lock':batch+'-lock';
const root=resolve('code/data/studio-task-1216-'+batch);
for(const {id,firstMessage} of suite.results){
 const out='blind-'+batch+'-'+id;if(existsSync(file(out+'.json')))continue;
 const before=verify(tag);
 const {record,page,begin,close,trial,shot,elapsed,send}=await experiment(out,firstMessage,{max:3,maxKnown:35000,dataDir:root});let error;
 try{
  record.lock=before;const turn=await begin();const result=turn?.result;
  if(turn.status==='prototype'){
    const host=page.locator('#studio-prototype');await page.locator('.studio-bp[aria-busy=false]').waitFor();record.usableMs=elapsed();
    const t=await trial();record.summary={title:t.title,commands:t.commands.map(c=>[c.name,c.inputs.map(i=>i.name)]),surface:t.surface?.plan?.kind,plan:t.surface?.plan,queries:t.queries.map(q=>q.name),roles:t.roles,flowCheck:t.flowCheck.status};
    if(t.surface?.plan.kind==='flow')await page.waitForFunction(()=>{const e=document.querySelector('[data-testid=review-status]');return e&&!e.textContent.includes('正在')},null,{timeout:68000});
    if(result.meta?.deferredView)await page.waitForFunction(()=>!document.querySelector('#studio-prototype')?.innerText.includes('正在绘制'),null,{timeout:240000});
    record.visible=await host.innerText();
  }else{
    record.questions=result?.intake?.questions??result?.questions;record.state=Object.keys(result??{});
    await page.locator('.studio-work-live').waitFor({state:'hidden',timeout:12000}).catch(()=>{});
    record.visible=await page.locator('body').innerText();
  }
  record.lockAfter=verify(tag);await shot('');console.log(id,record.turn.status,record.questions?.map(q=>q.text),record.summary?.title);
 }catch(e){error=e;}finally{await close(error)}
}
