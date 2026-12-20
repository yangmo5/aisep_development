// The two adopted native workspaces use different domains and role counts. No live projects are mutated.
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {readSpaceRecord} from '../../../code/agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {readReleaseReview} from '../../../code/agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {suggestProcessReview,compileDirectReleaseContract} from '../../../code/agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
import {describeProcessApplication,processApplicationFiles} from '../../../code/agent-v1/server/harness/process-application.mjs';
import {buildApplicationScaffold} from '../../../code/agent-v1/server/harness/application-scaffold-seeder.mjs';
const dir=path.resolve(import.meta.dirname,'../../../code/data');
const stub=(id)=>path.join(dir,'studio-roles-1216/projects/p_20261216_'+id);
function scope(id){const {space}=readSpaceRecord(stub(id));return chooseWorkingCandidate(buildCandidates(space),space)}
function viewOf(id,apply=()=>{}){
 const {model,queryModule}=scope(id);
 const operations=[...model.actions.map(a=>({operationId:a.id,path:'/store/'+a.id,method:'POST'})),...queryModule.queries.map(q=>({operationId:q.id,path:'/store/'+q.id,method:'GET'}))];
 apply({model,queryModule,operations});return describeProcessApplication({model,queryModule,operations,title:model.title});
}
for(const id of ['9c0f43','08b8b7'])test('native physical app and field binding '+id,()=>{
 const view=viewOf(id);assert.ok(view?.linked);assert.ok(view.zh);
 assert.equal(view.commands.length,id==='9c0f43'?4:5);
 assert.equal(view.queries.length,id==='9c0f43'?3:1);
 const files=processApplicationFiles(view);assert.match(files['public/index.html'],/zh-CN/);assert.ok(files['public/app.js']);
 if(id==='9c0f43'){
   const action=view.commands.find(c=>c.id==='action.order.confirm');assert.equal(action.target,'query.orders.read');assert.equal(action.fields[0].bound,'orderNo');
   assert.ok(action.rules.some(r=>r.includes('20')&&r.includes('单价')));assert.ok(action.rules.some(r=>r.includes('剩余剂数')));
   assert.equal(view.queries.find(q=>q.id==='query.receivables.current').labels.amount,'应收金额');
 }else{
   const start=view.commands.find(c=>c.id==='action.printTask.start');assert.equal(start.fields[0].bound,'taskKey');assert.deepEqual(start.roles,['role.printer']);
   assert.ok(start.rules.some(r=>r.includes('耗材充足')&&r.includes('提交人')));
 }
 assert.equal(viewOf(id,({operations})=>operations.splice(0,1)),null);
 assert.equal(viewOf(id,({queryModule})=>queryModule.queries[0].allowedRoles=[]),null);
});
for(const id of ['9c0f43','08b8b7'])test('editable criteria retain actual business facts '+id,t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aisep-criteria-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.cpSync(stub(id),dir,{recursive:true,filter:p=>!fs.lstatSync(p).isSymbolicLink()&&!path.basename(p).startsWith('.env')});
 const {working}=readReleaseReview(dir);suggestProcessReview(dir,{workingRevision:working.revision,workingHash:working.hash});
 const criteria=compileDirectReleaseContract(dir).suggestion.acceptance.map(a=>a.text).join('\n');assert.doesNotMatch(criteria,/Direct release acceptance/);
 if(id==='9c0f43'){for(const value of ['护士','每剂单价','剂次','20','剩余剂数','确认接种'])assert.ok(criteria.includes(value),value);}
 else for(const value of ['提交人','打印员','耗材管理员','耗材充足'])assert.ok(criteria.includes(value),value);
});
test('a real frozen clinical V3 release can seed all application files without asking for a new business design',()=>{
 const project=path.join(dir,'studio-engineering-1217/projects/p_20261216_9c0f43');
 const read=p=>JSON.parse(fs.readFileSync(path.join(project,p)));
 const {bundle}=read('dsl/requirement-space/requirements-release/versions/baseline.requirements.be9ba6ba4115dc73a0fec66b.json');
 const developmentInput=read('runs/r_mxqeaneo_bbce/harness/attempt-1/inputs/development-input.json');
 const s=buildApplicationScaffold({specification:bundle.packageV4.specification,profile:developmentInput.applicationProfile,developmentInput});
 assert.equal(s.prefilled,true);assert.ok(s.modelFiles.every(name=>s.files.some(f=>f.path===name)));
});
test('the same accepted handoff groups only the six role confirmations while the independent inventory state stays separate',()=>{
 const view=viewOf('08b8b7'),checks=view.queries[0].confirmations;assert.equal(checks.length,6);
 assert.deepEqual([...new Set(checks.map(c=>c.role))],['提交人','打印员','耗材管理员']);
 assert.deepEqual(checks.map(c=>c.id),view.queries[0].columns.slice(1,7));
 const simple=viewOf('9c0f43');assert.ok(simple.queries.every(q=>!q.confirmations));
});
