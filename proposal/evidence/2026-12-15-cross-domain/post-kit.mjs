import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {readStudioConfig} from '../../../code/studio-config.mjs';import {estimateTokens} from '../../../code/experiments/tier0-oneagent-vs-dsh-2026-12-12/lib/budget.mjs';import {put,log,sha,file,read,cases,hash,book,now} from './shared.mjs';
export const plan=read('plan.json');assert.equal(hash(book),plan.casebook);
export const launch=()=>createRequire(import.meta.url)('playwright').chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
export function pick(key){if(/^Y0[1-4]$/.test(key))return read('random/Y1.json').find(c=>c.id===key);const n=Math.ceil(Number(key.slice(1))/4);if(key.startsWith('H')){
 assert.ok(fs.existsSync(file('candidate.json')));
 if(fs.existsSync(file('holdout-scope.json'))){
  const scope=read('holdout-scope.json');assert.equal(scope.candidate,hash('candidate.json'));
  const replacement=scope.replacements?.[key];if(replacement){
    assert.equal(replacement.sha,hash('supplement/'+key+'.json'));
    const [c]=read('supplement/'+key+'.json');assert.equal(c.id,key);assert.equal(c.family,read('candidate.json').pairs.find(p=>p.key===key).family);return c;
  }
 }
}const list=key.startsWith('X')?read('random/X'+n+'.json'):key.startsWith('G')?read('random/G'+n+'.json'):key.startsWith('H')?read('sealed/H'+n+'.json'):[...cases.historical,...cases.public]; const c=list.find(c=>c.id===key);assert.ok(c,key);return c;}
export async function open(arm,key,existing=false,source){assert.match(arm+'-'+key,/^[a-zA-Z0-9-]+$/);const root=file('../../../'+(source??(arm==='postrun'?'tmp/cross-post/code':arm==='initial'?'tmp/cross-initial/code':arm==='locked'?'tmp/cross-locked/code':'code')));const {options}=readStudioConfig({overrides:{port:0,dataDir:`data/cross-${arm}-${key}`}});assert.equal(fs.existsSync(options.dataRoot),existing,options.dataRoot);const {startServer}=await import(pathToFileURL(path.join(root,'agent-v1/server/index.mjs')).href);const app=await startServer({...options,uiDir:path.join(root,'agent-v1/ui')});const model=app.modelClient;assert.equal(model.defaultSelection.model,plan.model);assert.equal(model.defaultSelection.reasoningEffort,plan.reasoning);model.config.maxRetries=0;return {app,model,root};}
export function meter(model,arm,key,stage,text,phase='prototype'){
 const label=`${arm}/${key}-${stage}`,start=Date.now(),elapsed=()=>Date.now()-start,L=phase==='prototype'?plan.limits.perPrototypeTurn:plan.limits.perEngineeringRun;
 const r={arm,key,stage,phase,text,started:now(),events:[],total:0,unknown:0};put(label+'.json',r);const save=()=>put(label+'.json',r,true);let pending=0;
 model.config.fetchImpl=async(url,init)=>{
  assert.match(url,/^https:\/\/api\.deepseek\.com(\/v1)?\/chat\/completions$/);const b=JSON.parse(init.body);assert.equal(b.model,plan.model);assert.equal(b.reasoning_effort,plan.reasoning);assert.equal(b.stream,false);
  const estimate=estimateTokens(b),remaining=Math.min(L.ms-elapsed(),Date.parse(plan.end)-Date.now());if(r.cut||remaining<=0||r.events.length>=L.requests||r.total+pending+estimate>L.estimatedPlusSpent){r.cut??=remaining<=0?'time':r.events.length>=L.requests?'calls':'tokens';save();throw Error('Experiment limit');}
  const call=r.events.length+1,e={call,atMs:elapsed(),estimate,started:now(),hash:sha(init.body),model:b.model,effort:b.reasoning_effort,maxTokens:b.max_tokens??null,format:b.response_format?.type??'text'};r.events.push(e);pending+=estimate;save();console.log(label,call,'start');
  try{const res=await fetch(url,{...init,redirect:'error',signal:AbortSignal.any([init.signal,AbortSignal.timeout(remaining)].filter(Boolean))});e.http=res.status;
   if(res.ok){const raw=await res.clone().json(),c=raw.choices[0],u=raw.usage,answer=c.message.content??'';Object.assign(e,{stop:c.finish_reason,responseModel:raw.model,usage:u,answerHash:sha(answer),chars:answer.length});if(Number.isFinite(u?.total_tokens))r.total+=u.total_tokens;else r.unknown++;if(phase==='prototype')put(label+`-${call}.txt`,answer);if(r.total>L.estimatedPlusSpent)r.cut='tokens';}
   else r.unknown++;return res;
  }catch(err){e.error=err.name;r.unknown++;r.cut=elapsed()>=L.ms?'time':'transport';throw err;}
  finally{pending-=estimate;e.ms=elapsed()-e.atMs;save();log({label,phase,...e});console.log(label,call,e.http,e.stop,e.ms,r.total);}
 };return {r,label,save,elapsed,finish(){r.end=now();save();console.log(label,r.status,r.readyMs,r.cut??'');}};
}

