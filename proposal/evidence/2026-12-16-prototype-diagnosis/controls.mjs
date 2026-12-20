// Mechanism controls. No production edits. Only simulated users from versioned, synthetic scenario data.
import {mkdtempSync,writeFileSync,cpSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {archive} from '../2026-12-16-task-prototypes/fixtures.mjs';
import {verify,sha} from '../2026-12-16-task-prototypes/lock.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,compileDirectReleaseContract,requireDirectReleaseWork,buildDirectReleaseScenarios} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {runTrajectory} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {previewIdentity} from '../../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs';
import {flowPeople} from '../../../code/agent-v1/server/requirements/space/flow.mjs';
import {registerDraft} from '../../../code/agent-v1/server/core/register-draft.mjs';
import {compileDraft} from '../../../code/agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {practiceEntries} from '../../../code/agent-v1/server/knowledge/practices.mjs';
const report={lock:verify('delivery-lock'),at:new Date().toISOString(),query:[],minimal:[],defaults:[]};
const temp=()=>mkdtempSync(join(tmpdir(),'aisep-logic-control-')),pin=working=>({workingRevision:working.revision,workingHash:working.hash}),hash=x=>sha(JSON.stringify(x));
for(const a of archive('studio-projects').projects.filter(a=>['thread','board','inbox'].includes(a.layout)&&!a.source.includes('events'))){
 assert.match(a.id,/^p_20261216_[a-z0-9]{6}$/);assert.equal(a.origin,'code/data/studio-task-1216');const src=resolve(a.origin,'projects',a.id),dir=temp();assert.ok(readdirSync(src,{recursive:true,withFileTypes:true}).every(e=>!e.isSymbolicLink()));cpSync(src,dir,{recursive:true});
 const {working}=readReleaseReview(dir);assert.equal(working.hash,a.working.hash);
 const {space,candidate}=requireDirectReleaseWork(dir,pin(working)),queries=candidate.queryModule.queries;
 const trajectory=space.trajectories[0];const [sc]=buildDirectReleaseScenarios({space,candidate,trajectory,queries,acceptanceOf:new Map()});
 const q=sc.steps.find(s=>s.queryId==='query.interaction.rows');assert.ok(q);assert.equal(q.actorId,null);
 const people=flowPeople(space.presentation.surface,previewIdentity),author=people[0];assert.equal(author.id,trajectory.steps[0].actorId);
 const record={source:a.source,query:q.queryId,generated:{expect:q.expect.status,reasons:q.expect.reasonCodes,actorId:q.actorId,roles:q.actorRoles},probes:[]};
 for(const [variant,actorId,actorRoles] of [['original',null,q.actorRoles],['only-id',author.id,q.actorRoles],['real-author',author.id,[author.roleId]],['single-role-without-id',null,[author.roleId]]]){
  const probe=structuredClone(space),t=probe.trajectories[0];t.steps.push({id:'probe.read',kind:'query',queryId:q.queryId,actorId,actorRoles,input:q.input});
  const run=runTrajectory(probe,candidate,t.id,{includeConstraintFailures:true});assert.equal(run.error,null);const last=run.steps.at(-1);
  record.probes.push({variant,roles:actorRoles,actorId,status:last.status,reasons:last.reasonCodes,rows:last.rows?.length??null,worldHash:hash(last.before),unchanged:hash(last.before)===hash(last.after)});
 }
 assert.equal(new Set(record.probes.map(p=>p.worldHash)).size,1);report.query.push(record);
 console.log(a.source,record.generated,record.probes.map(p=>[p.variant,p.status,p.rows]));
}
const text='逐笔登记包数和每包重量，按包数乘每包重量自动计算总重。';
for(const [op,allowEdit] of [['multiply',false],['add',false],['multiply',true]]){
 const tool={kind:'register',title:'总重登记',item:'装箱记录',roles:['登记员'],create:['登记员'],move:[],stages:['在用','已归档'],layout:'list',fields:[{key:'number',type:'integer',label:'包数',min:1},{key:'weight',type:'integer',label:'每包重量',min:1}],calculation:{left:'number',op,right:'weight',label:'总重',unit:'克'},...(allowEdit?{edit:['登记员']}:{})};
 const dir=temp(),{draft}=registerDraft(text,tool),{space}=compileDraft(draft);createSpaceRecord(dir,space);const {working}=readReleaseReview(dir);
 const rec={text,op,allowEdit,working:working.hash};
 try{
  const suggested=suggestProcessReview(dir,pin(working));assert.ok(suggested.ok);const {suggestion,contract,presentationEffects}=compileDirectReleaseContract(dir);
  rec.status='drafted';rec.suggestionHash=hash(suggestion);rec.effects=presentationEffects?.length??0;rec.acceptance=suggestion.acceptance.map(a=>a.text);rec.acceptanceHash=hash(suggestion.acceptance);rec.scenarioHash=hash(suggestion.specification.scenarios);rec.presentationBindingHash=hash(suggestion.specification.presentationBindings);rec.semanticPlansHash=hash(suggestion.specification.semanticPlans);rec.contractKeys=Object.keys(contract);rec.steps=suggestion.specification.scenarios.flatMap(s=>s.steps.map(step=>[step.actionId??step.queryId,step.expect.status]));
 }catch(e){if(!e.code)throw e;rec.status=e.code;rec.details=e.diagnostics?.map(d=>[d.code,d.objectId]);}
 const after=readReleaseReview(dir);assert.equal(after.contract,null);assert.equal(after.versions.length,0);report.minimal.push(rec);console.log(op,allowEdit,rec.status,rec.acceptance,rec.details);
}
for(const c of archive('archived-routes-delivery').cases.filter(x=>/^(first|fresh)\//.test(x.task))){
 const entries=practiceEntries(c.first);report.defaults.push({source:c.task,first:c.first,practiceIds:entries.map(p=>p.id)});
}
report.defaults.push({source:'positive control',first:'登记作品名称和价格，支持导出 CSV。',practiceIds:practiceEntries('登记作品名称和价格，支持导出 CSV。').map(e=>e.id)});
console.log(report.defaults.map(d=>[d.source,d.practiceIds]));report.lockAfter=verify('delivery-lock');
if(process.argv.includes('--record'))writeFileSync(join(import.meta.dirname,'controls.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});else console.log(JSON.stringify(report,null,2));
