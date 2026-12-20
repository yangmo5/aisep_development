import assert from 'node:assert/strict';
import test from 'node:test';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {buildInitialState,candidateSpecification} from '../server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../server/requirements/space/hci/projection.mjs';
import {planTrialPeople,trialOperation} from '../server/requirements/space/hci/trial-flow.mjs';
import {checkBusinessRules} from '../server/requirements/space/hci/business-checks.mjs';
import {outcomeClaims} from '../server/requirements/space/hci/outcome-claims.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';

const request='参展报名：作者小何送审后，评委甲、乙能看到并评阅，评阅结果作者能看到；送审前只有作者自己看草稿，其他作者始终看不到，同名另一份互不影响。';
const readClaim=(text,more=[])=>outcomeClaims([{id:'source.user.1',text,kind:'user_stated'},...more]).find(c=>c.kind==='stageAccess');
function plan(readers=['评委甲','评委乙']){
 const roles=['作者',...readers];
 return {title:'参展报名',summary:'作者自行投稿',roles,
  tables:[{key:'works',label:'作品',read:roles,fields:[{key:'title',type:'text',label:'作品名'},{key:'creator',type:'text',label:'作者'},
    {key:'sent',type:'bool',label:'已送审',default:false},{key:'opinion',type:'text',label:'评阅结果',default:''}],
   visibility:{authorField:'creator',roleWhen:[{roles:readers,field:'sent',values:[true]}]}}],
  actions:[{key:'create',label:'存草稿',roles:['作者'],inputs:[{key:'title',type:'text',label:'作品名'}],effects:[{op:'insert',table:'works',values:{title:'title',creator:'actorId'}}]},
   {key:'advance',label:'送审作品',roles:['作者'],inputs:[{key:'which',type:'text',label:'作品',ref:'works'}],effects:[{op:'update',table:'works',where:'id == which',set:{sent:true}}]},
   {key:'review',label:'评阅',roles:readers,inputs:[{key:'which',type:'text',label:'作品',ref:'works'},{key:'opinion',type:'text',label:'评阅结果'}],effects:[{op:'update',table:'works',where:'id == which',set:{opinion:'opinion'}}]}],
  examples:[{name:'只存一个草稿',steps:[{action:'create',input:{id:'e1',title:'示例'},expect:'allowed'}]}]};
}
function resolve(spec=plan(),text=request){
 const {draft}=compileComposableRules(text,spec);const {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
 const candidate=chooseWorkingCandidate(buildCandidates(space),space),{specification,specIdentity}=candidateSpecification(candidate);
 return {space,candidate,specification,specIdentity,roles:candidate.model.roles,...planTrialPeople(space,candidate),initial:buildInitialState(space,candidate,space.trajectories[0]),record:{version:'test',revision:0}};
}

test('the user states the read boundaries, not the generated role list or the sample',()=>{
 const c=readClaim(request);assert.ok(c);assert.equal(c.condition.author,'作者');assert.deepEqual(c.condition.readers,['评委甲','评委乙']);
 assert.equal(c.condition.release,'送审');assert.equal(c.condition.handle,'评阅');assert.equal(c.condition.result,'评阅结果');
 assert.ok(c.spans.length>=4);for(const span of c.spans)assert.ok(request.slice(span.start,span.end).length);
 const alt=readClaim('确认前只有供应商本人可以查看草稿，其他供应商一直看不到。确认后采购和法务都能查看并批注，供应商可以查看批注结果。');
 assert.ok(alt);assert.deepEqual(alt.condition.readers,['采购','法务']);assert.equal(alt.condition.release,'确认');
 for(const text of [request.replace('其他作者始终看不到，',''),request.replace('送审前','交付前'),request.replace('送审前','如果送审前'),request.replace('其他作者始终','其他作者暂时'),request.replace('能看到并评阅','看不到并评阅'),request+'但老作品例外。']){
  const claim=readClaim(text);assert.ok(!claim||claim.uncertain,text);
 }
 for(const role of ['assistant','user']){const claim=readClaim(request,[{id:'changed',kind:'feedback',role,text:'现在改为送审前也可见。'}]);assert.equal(!!claim&&!claim.uncertain,role==='assistant')}
});

test('two named roles and two people of a single role both handle the same submitted row in forked rehearsals',()=>{
 for(const roles of [['评委甲','评委乙'],['评委']]){
  const r=resolve(plan(roles)),before=structuredClone(r.initial),handlers=new Set();
  assert.equal(r.participants.length,4,'two author identities and two actual readers');
  const report=checkBusinessRules(r,(resolved,packet)=>{if(packet.declaration.id==='action.rules.review')handlers.add(`${packet.roleId}:${packet.number}`);return trialOperation(resolved,packet)});
  assert.equal(report.status,'passed',JSON.stringify(report.checks));assert.equal(handlers.size,2);assert.deepEqual(before,r.initial);
  const check=report.checks.find(c=>c.path==='stageAccess');assert.equal(check.probes.ownerResult,2);assert.equal(check.probes.peer,'own-only');
 }
});

test('a working happy path cannot stand in for the other reader, the peer or the owner result',()=>{
 for(const [kind,modify] of [
  ['draft',s=>s.tables[0].visibility={authorField:'creator',wholeRoles:['评委甲','评委乙']}],
  ['peer',s=>s.tables[0].visibility={authorField:'creator',whenTrue:'sent'}],
  ['missing-reader',s=>s.tables[0].visibility.roleWhen[0].roles=['评委甲']],
  ['wrong-result',s=>s.actions[2].effects[0].set.opinion="'默认结果'"],
  ['wrong-target',s=>s.actions[1].effects[0].where='title == which'],
 ]){const s=plan();modify(s);const report=checkBusinessRules(resolve(s));assert.equal(report.status,'failed',kind+': '+JSON.stringify(report.checks));}
 const r=resolve();assert.equal(checkBusinessRules({...r,participants:r.participants.filter(p=>p.number===1)}).status,'unmeasured');
 const unavailable=checkBusinessRules(r,()=>{throw Error('execution interrupted')});assert.equal(unavailable.status,'unmeasured');
});

test('saved independent readback reaches Studio, with no trial rows and no extra calls on refresh',t=>{
 const dir=createTempDir('stage-release-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,resolve().space);
 const a=readPrototypeTrial(dir),b=readPrototypeTrial(dir);assert.equal(a.businessCheck.status,'passed',JSON.stringify(a.businessCheck.checks));
 assert.deepEqual(a.businessCheck,b.businessCheck);assert.equal(b.revision,0);assert.deepEqual(b.linkedRecords.tables[0].rows,[]);
 for(const locale of ['zh-CN','en']){const guide=projectUnderstanding(b,b.working,{locale});const row=guide.rows.find(c=>c.key==='rule.stageAccess');
  assert.ok(row);assert.match(row.text,locale==='zh-CN'?/草稿/:/draft/i);assert.doesNotMatch(row.text,/trial\.|role\.r|\.rules\./)}
});

test('an unverified prerequisite, exception or new actor cannot disappear into the phrase before a handoff',()=>{
 for(const text of [request.replace('作者小何','作者缴清参展费'),request.replace('作者小何','管家代'),request.replace('作者小何','作者已经付款'),request+'管理员全程可查阅全部记录。']){
  const claim=readClaim(text);assert.ok(!claim||claim.uncertain,text);
  assert.notEqual(checkBusinessRules(resolve(plan(),text))?.status,'passed');
 }
 const changed={id:'changed',kind:'feedback',text:'送审后评委丙能评阅。'};
 assert.notEqual(readClaim(request,[changed])?.uncertain,false);
});

test('other readers, missing operators, and another pending record are real counterexamples',()=>{
 for(const [kind,modify] of [
  ['extra',s=>{s.roles.push('助理');s.tables[0].visibility.wholeRoles=['助理']}],
  ['denied',s=>s.actions[2].roles=['评委甲']],
  ['multiple',s=>s.actions[2].effects[0].where='sent == true'],
 ]){const s=plan();modify(s);const report=checkBusinessRules(resolve(s));assert.equal(report.status,'failed',kind+': '+JSON.stringify(report.checks));}
});

test('no explicit name: visible flow is still exercised; no proof of a same-name test is invented',t=>{
 const p=plan();p.tables[0].fields[0].label='地块';p.actions[0].inputs[0].label='地块';
 const dir=createTempDir('stage-label-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,resolve(p).space);
 const trial=readPrototypeTrial(dir),report=trial.businessCheck;
 assert.equal(report.status,'unmeasured');assert.equal(report.checks.find(c=>c.path==='stageAccess').status,'passed');
 assert.equal(report.checks.find(c=>c.path==='sameLabel').status,'unmeasured');
 const summary=projectUnderstanding(trial,trial.working,{locale:'zh-CN'});
 assert.ok(summary.rows.some(c=>c.label==='实测'&&c.text.includes('草稿')));assert.ok(summary.rows.some(c=>c.label==='暂未核实'&&c.text.includes('同名')));
 assert.ok(summary.more.every(s=>!s.includes('同名的另一份草稿未改变')));
});

import {buildDirectReleaseScenarios} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {validateStructure} from '../server/dsl/schema.mjs';
import {scenarioV2Schema} from '../server/requirements/scenario-v2.mjs';
import {reviewControls} from '../server/requirements/space/hci/review-controls.mjs';
function twoAuthors(denied=false){
  const spec=plan();spec.examples[0].steps=['小何甲','小何乙'].map((actor,i)=>({actor,action:'create',input:{id:'w'+i,title:'同名展品'},expect:'allowed'}));
  if(denied)spec.examples[0].steps.push({actor:'小何丙',action:'advance',input:{which:'w0'},expect:'denied'});
  const {space,candidate}=resolve(spec),queries=candidate.queryModule.queries;
  const acceptanceOf=new Map([...candidate.model.actions,...queries].map(o=>[o.id,'acceptance.direct.'+o.id]));
  const [scenario]=buildDirectReleaseScenarios({space,candidate,trajectory:space.trajectories[0],queries,acceptanceOf});return scenario;
}
test('a query replays the same named person as the command, not an ASCII schema identifier',()=>{
  const scenario=twoAuthors(),query=scenario.steps.find(s=>s.kind==='query'&&s.expect.status==='allowed');
  assert.equal(query.actorId,'小何甲');assert.deepEqual(validateStructure(scenario,scenarioV2Schema),[]);
  for(const change of [{actorId:''},{actorId:1},{actorRoles:['不存在的角色']},{id:'非法结构键'}]){
    const bad=structuredClone(scenario);Object.assign(bad.steps.find(s=>s.id===query.id),change);
    assert.ok(validateStructure(bad,scenarioV2Schema).length);
  }
});
test('local review reads each known author through their own view, with no cross-person copy',()=>{
  const rows=twoAuthors().steps.filter(s=>s.kind==='query'&&s.expect.status==='allowed');
  assert.deepEqual(rows.map(s=>[s.actorId,s.expect.rows.map(r=>r.id)]),[['小何甲',['w0']],['小何乙',['w1']]]);
});
test('drafted access criteria use the original words and preserve a same-name control, not an implementation assertion',()=>{
  const {space,candidate}=resolve();const id='query.rules.works';
  const lines=reviewControls(space,candidate,true).lines.get(id).join('。');
  assert.match(lines,/送审前仅作者本人.*评委甲、评委乙.*其他作者始终不可见.*同名/);
  const other=resolve(plan(),request+'但评委看不到退回的作品。');
  assert.equal(reviewControls(other.space,other.candidate,true).lines.get(id),undefined);
});

test('a participant with only a refused action can still exercise their own granted query, without seeing either draft',()=>{
  const reads=twoAuthors(true).steps.filter(s=>s.kind==='query'&&s.expect.status==='allowed');
  assert.deepEqual(reads.map(s=>[s.actorId,s.expect.rows.map(r=>r.id)]),[['小何甲',['w0']],['小何乙',['w1']],['小何丙',[]]]);
});
