// Create an independent Studio data root once. Leave working specs, user decisions and source archives untouched.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {Store} from '../../../code/agent-v1/server/store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../../../code/agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {code,dir,read} from './meter.mjs';
const root=path.join(code,'data/studio-overnight-showcase');
const subjects=[['expense-final','公司费用报销'],['receiving-final','采购收货与质检'],['loan-final','设备借还'],['repair-v1','园区报修'],['visitor-second','访客接待'],['holdout-first','印刷申请'],['leave-first','活动室借用审批'],['content-v2','Editorial workflow'],['proof-replay','Proof approvals · 重放'],['list-v1','个人读书清单'],['board-v2','活动筹备看板'],['calc-v1','印刷报价']];
assert.ok(!fs.existsSync(root),'This showcase already exists. It may have user data.');
const entries=subjects.map(([run,title])=>{
 const {id,status,request,key,sourceRun}=read(run);assert.match(id,/^p_\d+_[a-f0-9]+$/);assert.equal(status,'prototype');
 const project=path.join(code,'data/studio-overnight/projects',id);
 const review=readReleaseReview(project);assert.ok(review.versions.length===0&&!review.suggestion&&!review.contract);
 const trial=readPrototypeTrial(project,{});assert.ok(trial.history.length===0);if(trial.recordBoard)assert.ok(trial.recordBoard.samples.available);
 return {run,title,id,request,key,workingHash:review.working.hash,origin:sourceRun?'archived reply replayed from '+sourceRun:'live prototype copy',url:`http://127.0.0.1:4336/?lang=${['proof','content'].includes(key)?'en':'zh-CN'}&project=${id}`};
});
assert.equal(new Set(entries.map(x=>x.id)).size,entries.length);
fs.mkdirSync(root);const store=new Store({dataRoot:root});
const now=Date.now();
for(const entry of [...entries].reverse()){
 const p=store.projectDir(entry.id);fs.cpSync(path.join(code,'data/studio-overnight/projects',entry.id),p,{recursive:true,errorOnExist:true,force:false});
 store.updateProject(entry.id,old=>({...old,title:entry.title,updatedAt:new Date(now-entries.indexOf(entry)*1000).toISOString()}));
 let trial=readPrototypeTrial(p,{});
 if(trial.recordBoard){
  const {version,revision:expectedRevision,working}=trial;
  trial=updatePrototypeTrial(p,{},{kind:'examples',version,expectedRevision,working,requestId:'showcase-examples'});
  assert.ok(trial.recordBoard.samples.count>0);assert.equal(trial.history.length,0);assert.equal(trial.last,null);
  entry.samples=trial.recordBoard.samples.count;
 }else entry.samples=0;
 assert.equal(readReleaseReview(p).working.hash,entry.workingHash);
 assert.equal(readReleaseReview(p).versions.length,0);
 console.log(entry.run,entry.id,entry.samples);
}
assert.deepEqual(store.listProjects().map(p=>p.id),entries.map(e=>e.id));
fs.writeFileSync(path.join(dir,'showcase.json'),JSON.stringify(entries,null,2)+'\n',{flag:'wx'});
