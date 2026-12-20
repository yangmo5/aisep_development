import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
import {launch,sha} from '../2026-12-15-model-freedom/common.mjs';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {estimateTokens} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
export {launch};
export const file=name=>path.resolve(import.meta.dirname,name),read=name=>JSON.parse(fs.readFileSync(file(name),'utf8'));
export const plan=read('plan.json'),locked=sha(fs.readFileSync(file('plan.json')));
assert.equal(locked,'269da243fdda903401fddecf76ea0c3331dbaeebccfcd0625a62aa44b16fe75f');
export const dataDir=(arm,key)=>`data/studio-unified-${arm}-${key}`;
export async function open(arm,key){
 const root=file(arm.startsWith('old')?'../../../tmp/unified-baseline/code':'../../../code');
 const {options}=readStudioConfig({overrides:{port:0,dataDir:dataDir(arm,key)}});
 const {startServer}=await import(pathToFileURL(path.join(root,'agent-v1/server/index.mjs')).href);
 const app=await startServer({...options,uiDir:path.join(root,'agent-v1/ui')});
 const model=app.modelClient;assert.equal(model.defaultSelection.model,plan.model);assert.equal(model.defaultSelection.reasoningEffort,'high');model.config.maxRetries=0;
 return {app,model};
}
export function meter(model,arm,key,index,real=true){
 const label=`${arm}-${key}-${index}`,out=file(label+'.json');assert.ok(!fs.existsSync(out));
 const started=Date.now(),elapsed=()=>Date.now()-started;
 const report={arm,key,index,locked,text:plan.cases[key][index],started:new Date().toISOString(),events:[],total:0,unknown:0};
 const save=()=>fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');save();let reserved=0;
 model.config.fetchImpl=async(url,init)=>{
   assert.match(url,/^https:\/\/api\.deepseek\.com(\/v1)?\/chat\/completions$/);const b=JSON.parse(init.body);assert.equal(b.stream,false);assert.equal(b.model,plan.model);assert.equal(b.reasoning_effort,plan.reasoning);
   const est=estimateTokens(b),remaining=480000-elapsed();
   if(!real||report.cut||remaining<=0||report.events.length>=15||report.total+reserved+est>145000){report.cut??= !real?'unexpected':remaining<=0?'time':report.events.length>=15?'calls':'tokens';save();throw Error('Experiment limit');}
   const call=report.events.length+1,e={call,atMs:elapsed(),est,hash:sha(init.body),model:b.model,effort:b.reasoning_effort,temperature:b.temperature,maxTokens:b.max_tokens??null,format:b.response_format?.type??'text'};report.events.push(e);reserved+=est;save();console.log(label,call,'start');
   try{
    const resp=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(remaining)])});e.http=resp.status;
    if(resp.ok){const r=await resp.clone().json(),c=r.choices[0],u=r.usage,answer=c.message.content??'';
     Object.assign(e,{stop:c.finish_reason,responseModel:r.model,usage:u,answerHash:sha(answer),chars:answer.length});
     if(Number.isFinite(u?.total_tokens))report.total+=u.total_tokens;else report.unknown++;
     if(arm==='direct'||call===1&&e.format==='json_object')fs.writeFileSync(file(label+`-${call}.txt`),answer,{flag:'wx'});
     if(report.total>145000)report.cut='tokens';
    }else report.unknown++;return resp;
   }catch(err){e.error=err.name;report.unknown++;report.cut=elapsed()>=480000?'time':'transport';throw err;}
   finally{reserved-=est;e.ms=elapsed()-e.atMs;save();console.log(label,call,e.http,e.stop,e.ms,report.total);}
 };
 return {report,elapsed,save,label,finish(){report.finished=new Date().toISOString();save();console.log(label,report.status,report.readyMs,report.cut??'');}};
}
export const html=(key,i)=>fs.readFileSync(file(`direct-${key}-${i}-1.txt`),'utf8').trim().replace(/^```(?:html)?\s*/i,'').replace(/\s*```$/,'');
export async function mount(page,key,index){const url='http://isolated.invalid/'+key;await page.unrouteAll();await page.route('**/*',r=>r.request().url()===url&&r.request().isNavigationRequest()?r.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'; object-src 'none'; worker-src 'none'"},body:html(key,index)}):r.abort());await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('body').waitFor();}

