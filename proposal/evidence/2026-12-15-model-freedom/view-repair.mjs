import {file,read,sha,launch,studio,plan,measure} from './common.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
assert.equal(process.argv[2],'--live');const key='I',arm='repair';const original=read('new-I-first.json').events[0];const text=fs.readFileSync(file('new-I-first-1.txt'),'utf8');assert.equal(sha(text),original.answerHash);
const a=await studio(arm,key),{app,model}=a,browser=await launch(),page=await browser.newPage({viewport:{width:1440,height:900}});
await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill(plan.cases.I.input);
const {s,finish,elapsed,label}=measure({arm,key,...a});let replay=false;const fetchLive=model.config.fetchImpl;
model.config.fetchImpl=async(url,init)=>{
 if(!replay){assert.equal(sha(init.body),original.hash);replay=true;s.replay={source:'new-I-first-1.txt',tokens:original.usage.total_tokens,originalMs:original.ms};return new Response(JSON.stringify({model:original.responseModel,choices:[{message:{role:'assistant',content:text},finish_reason:'stop'}],usage:original.usage}),{headers:{'content-type':'application/json'}});}
 assert.equal(s.events.length,0);const b=JSON.parse(init.body);assert.equal(b.max_tokens,undefined);assert.ok(b.messages[0].content.includes('prototype fragment'));return fetchLive(url,init);
};
try{
 const pending=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/requirement-space/conversation'),{timeout:300000});await page.getByTestId('studio-start-submit').click();const res=await pending;const d=await res.json();s.responseMs=elapsed();s.id=res.url().split('/projects/')[1].split('/')[0];s.status=d.turn.status;s.builds=app.store.listRuns(s.id).filter(r=>r.scope!=='requirements_candidate_only').length;
 const view=await fetch(app.baseUrl+`/api/projects/${s.id}/requirement-space/workbench`).then(r=>r.json());s.validated=view.trialView?.ok;s.problem=view.trialView?.error;
 if(s.validated){await page.locator('.cp-visual iframe:visible').waitFor({timeout:9000});s.readyMs=elapsed();}
 await page.screenshot({path:file(label+'.png')});console.log('validation',s.validated,s.problem);
}catch(e){s.failures.push(e.message?.slice(0,190))}finally{finish();await app.close();await browser.close()}
