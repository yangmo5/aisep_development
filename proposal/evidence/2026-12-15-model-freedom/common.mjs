import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {readStudioConfig} from '../../../code/studio-config.mjs';
import {estimateTokens} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';
export const file=k=>path.resolve(import.meta.dirname,k),read=k=>JSON.parse(fs.readFileSync(file(k),'utf8')),sha=b=>createHash('sha256').update(b).digest('hex');
export const launch=()=>createRequire(import.meta.url)('playwright').chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
export const plan=read('plan.json'),locked=sha(fs.readFileSync(file('plan.json')));assert.equal(locked,'fc28ab9d5e993d93365855c790fa441021d62ca4785391638ee57be7a2fa0d91');
export async function studio(arm,key,existing=false){
 const base=arm==='old'?process.env.AISEP_OLD_ROOT:file('../../..'); assert.ok(base);
 if(arm==='old')for(const [name,hash] of Object.entries(read('baseline.json').files))assert.equal(sha(fs.readFileSync(path.resolve(base,name))),hash);
 const {startServer}=await import(pathToFileURL(path.join(base,'code/agent-v1/server/index.mjs')).href);
 const dataDir=`data/studio-freedom-${arm}-${key}`;
 const {options}=readStudioConfig({overrides:{port:0,dataDir}});assert.equal(fs.existsSync(options.dataRoot),existing);
 const app=await startServer({...options,uiDir:path.join(base,'code/agent-v1/ui')});
 const model=app.modelClient;assert.ok(model.configured);assert.equal(model.defaultSelection.model,plan.model);assert.equal(model.defaultSelection.reasoningEffort,'high');assert.equal(model.clients.size,0);model.config.maxRetries=0;
 return {app,model,dataDir};
}
export function measure({arm,key,stage='first',model,dataDir}){
 const label=`${arm}-${key}-${stage}`,out=file(label+'.json');assert.ok(!fs.existsSync(out));
 const t=Date.now(),s={arm,key,stage,dataDir,locked,input:plan.cases[key][stage==='first'?'input':'change'],started:new Date(t).toISOString(),events:[],failures:[],total:0,unknown:0,limits:plan.limits};
 const save=()=>fs.writeFileSync(out,JSON.stringify(s,null,2)+'\n');save();let reserved=0;
 const finish=()=>{s.finished=new Date().toISOString();save();console.log(label,s.status,s.total,s.readyMs,s.failures,s.cut);};
 const elapsed=()=>Date.now()-t;
 model.config.fetchImpl=async(url,init)=>{
  assert.match(url,/^https:\/\/api\.deepseek\.com(\/v1)?\/chat\/completions$/);const b=JSON.parse(init.body);assert.equal(b.stream,false);assert.equal(b.model,plan.model);assert.equal(b.reasoning_effort,'high');
  const est=estimateTokens(b),remaining=480000-elapsed();
  if(s.cut||remaining<=0||s.events.length>=15||s.total+reserved+est>145000){s.cut??=remaining<=0?'time':s.events.length>=15?'calls':'tokens';save();throw Error('Experiment limit');}
  const call=s.events.length+1,e={call,atMs:elapsed(),est,hash:sha(init.body),model:b.model,effort:b.reasoning_effort,temperature:b.temperature,maxTokens:b.max_tokens??null,format:b.response_format?.type??'text'};s.events.push(e);reserved+=est;save();console.log(label,call,'start',est,e.maxTokens);
  try{
   const resp=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(remaining)])});e.http=resp.status;
   if(resp.ok){const r=await resp.clone().json(),c=r.choices[0],u=r.usage,answer=c.message.content??'';
    Object.assign(e,{stop:c.finish_reason,responseModel:r.model,usage:u,answerHash:sha(answer),chars:answer.length});
    if(Number.isFinite(u?.total_tokens))s.total+=u.total_tokens;else s.unknown++;
    if(arm==='direct'||call===1||b.messages[0]?.content?.includes('prototype fragment'))fs.writeFileSync(file(label+`-${call}.txt`),answer,{flag:'wx'});
    if(s.total>145000)s.cut='tokens';
   }else s.unknown++;
   return resp;
  }catch(err){e.error=err.name;s.unknown++;s.cut=elapsed()>=479990?'time':'transport';throw err;}
  finally{reserved-=est;e.ms=elapsed()-e.atMs;save();console.log(label,call,e.http,e.stop,e.ms,s.total);}
 };return {s,finish,save,elapsed,label};
}
export const html=(key,stage)=>fs.readFileSync(file(`direct-${key}-${stage}-1.txt`),'utf8').trim().replace(/^```(?:html)?\s*/i,'').replace(/\s*```$/,'');
export async function directPage(page,key,stage){
 const url='http://isolated.invalid/'+key;await page.route('**/*',r=>r.request().url()===url&&r.request().isNavigationRequest()?r.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'; object-src 'none'; worker-src 'none'"},body:html(key,stage)}):r.abort());await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('body').waitFor();
}
