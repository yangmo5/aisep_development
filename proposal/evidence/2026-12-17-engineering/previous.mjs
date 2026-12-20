import fs from 'node:fs';import assert from 'node:assert/strict';import path from 'node:path';
const [suffix,walk,tag,phase='draft']=process.argv.slice(2);for(const key of [suffix,walk,tag])assert.match(key,/^[a-z0-9-]+$/);
const load=p=>JSON.parse(fs.readFileSync(p));const project='p_20261216_9c0f43';const previous=load(path.join(import.meta.dirname,walk,'walk.json'));assert.equal(previous.id,project);assert.ok(previous.opened);
const observe=async()=>await fetch(previous.url+'health',{signal:AbortSignal.timeout(6000)}).then(r=>r.status).catch(()=>null);
const out={at:new Date().toISOString(),suffix,previous:previous.url,priorRun:previous.runId,before:await observe()};
const life=await fetch('http://127.0.0.1:'+(process.env.STUDY_PORT||'4367')+'/api/projects/'+project+'/lifecycle').then(r=>r.json());const saved=load('code/data/studio-engineering-1217'+suffix+'/projects/'+project+'/deployment-application-state.json');
Object.assign(out,{after:await observe(),saved:saved.status,revision:saved.revision,status:life.deployment?.status,previousVersion:life.deployment?.previous?.revision??null,reasons:life.deployment?.reasons?.map(v=>v.code),current:life.development?.current,permitted:life.permittedActions?.openSystem});
console.log(out);fs.writeFileSync(path.join(import.meta.dirname,tag+'.json'),JSON.stringify(out,null,2),{flag:'wx'});
assert.equal(out.after,200,'old service stays usable while changing a working requirement');assert.equal(out.current,phase==='adopted');assert.equal(out.permitted,false,'old app cannot be shown as current for new rules');
