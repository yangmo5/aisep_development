// Offline inspection of two synthetic cases. Outputs contain no prompts or generated deliberations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {canStartLinkedList} from '../../../code/agent-v1/server/core/linked-list-intake.mjs';
import {canStartProcess} from '../../../code/agent-v1/server/core/process-intake.mjs';
import {canStartActivity,requiresActivityAnalysis} from '../../../code/agent-v1/server/core/activity-intake.mjs';
import {canStartTimer} from '../../../code/agent-v1/server/core/session-timer.mjs';
import {canStartCollection} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {chooseWorkingCandidate} from '../../../code/agent-v1/server/requirements/space/hci/projection.mjs';
import {buildCandidates} from '../../../code/agent-v1/server/requirements/space/materialize.mjs';
import {buildInitialState,candidateSpecification} from '../../../code/agent-v1/server/requirements/space/projectors.mjs';
import {trialOperation} from '../../../code/agent-v1/server/requirements/space/hci/trial-flow.mjs';
const load=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const dir=import.meta.dirname;
const root=path.resolve(dir,'../../..');
const batch=path.join(dir,'../2026-12-15-model-freedom');
const {L,R}=load(path.join(batch,'plan.json')).cases;
const first=load(path.join(batch,'new-R-first.json'));
assert.equal(first.input,R.input);assert.equal(first.id,'p_20261215_c70769');
const project=path.join(root,'code/data/studio-freedom-new-R/projects',first.id);
const workflow=path.join(project,'.aisep/requirements-workflow');
const spaceFile=path.join(project,'dsl/requirement-space/space.json');
const browser=load(path.join(dir,'browser.json'));
assert.equal(sha(spaceFile),browser.source);
const space=load(spaceFile);
const candidate=chooseWorkingCandidate(buildCandidates(space),space);
const resolved={candidate,space,...candidateSpecification(candidate)};
function check(secondNumber){
  let state=buildInitialState(space,candidate,space.trajectories[0]??null);
  const steps=[];
  for(const [action,values] of [['register',[1,'红伞']],['register',[secondNumber,'手套']],['markClaimed',[1]]]){
    const declaration=candidate.model.actions.find(x=>x.id===`action.lostItem.${action}`);
    const input=Object.fromEntries(declaration.inputFields.map((f,i)=>[f.id,values[i]]));
    const r=trialOperation(resolved,{declaration,state,roleId:'role.dutyStaff',input});
    state=r.state;steps.push({action,values,status:r.status,claimed:state['field.lostItem.rows'].filter(r=>r.claimed).map(r=>r.description)});
  }
  return steps;
}
// Mirrors the order of first-turn eligibility checks in server/index.mjs. No model or fallback is run.
function firstRoute(text){
  const body={quickPrototype:true,text};
  if(canStartTimer(body))return 'timer';
  if(canStartProcess(body))return 'process';
  if(canStartActivity(body))return 'activity';
  if(canStartLinkedList(body))return 'linked-list';
  return !requiresActivityAnalysis(text)&&canStartCollection(body)?'try-collection':'full';
}
const routes=[L.input,L.input.replace('点展位','点击展位'),L.input.replace('点展位','点一下展位'),L.input.replace('点展位','选中展位'),L.input+L.change].map(text=>({text,firstRoute:firstRoute(text)}));
const calls=[],groups={};
for(const event of first.events){
  const {hash}=load(path.join(workflow,'calls',String(event.call).padStart(8,'0')+'.json'));
  assert.match(hash,/^[a-f0-9]{64}$/);
  const {role,usage,projectId}=load(path.join(workflow,'objects',hash+'.json'));
  assert.equal(projectId,first.id);
  assert.equal(usage.totalTokens,event.usage.total_tokens);assert.equal(usage.promptTokens,event.usage.prompt_tokens);
  const group=groups[role]??={calls:0,tokens:0,input:0,ms:0};
  group.calls++;group.tokens+=usage.totalTokens;group.input+=usage.promptTokens;group.ms+=event.ms;
  calls.push({call:event.call,role,tokens:usage.totalTokens,ms:event.ms});
}
assert.equal(calls.reduce((n,c)=>n+c.tokens,0),first.total);
const audits=[],guards=[];
for(const name of fs.readdirSync(path.join(workflow,'objects')).sort()){
  const item=load(path.join(workflow,'objects',name));
  if(item.name==='audit_semantic_grounding')audits.push({name,ok:item.result.ok,codes:item.result.findings.map(f=>f.code)});
  if(item.unitId==='unit.lostItem.operations')guards.push({name,registerGuard:item.actions.find(a=>a.id==='action.lostItem.register').guard,markGuard:item.actions.find(a=>a.id==='action.lostItem.markClaimed').guard});
}
const files=['server/index.mjs','server/core/linked-list-intake.mjs','server/requirements/space/hci/trial-flow.mjs','server/requirements/space/hci/linked-records.mjs','server/requirements/simulator.mjs','ui/studio/business-prototype.js'];
const hashes=Object.fromEntries(files.map(name=>[name,sha(path.join(root,'code/agent-v1',name))]));
const report={hashes,routes,source:browser.source,revision:space.revision,readyMs:first.readyMs,totalTokens:first.total,calls,groups,audits,guards,control:check(2),duplicate:check(1)};
const out=path.join(dir,'review.json');
if(process.argv.includes('--capture'))fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
assert.deepEqual(report,load(out));assert.deepEqual(report.duplicate.at(-1).claimed,browser.changed);
assert.deepEqual(report.control.at(-1).claimed,['红伞']);assert.deepEqual(browser.changed,['红伞','手套']);
console.log(JSON.stringify({routes,groups,control:report.control.at(-1).claimed,duplicate:browser.changed,modelCalls:0}));
