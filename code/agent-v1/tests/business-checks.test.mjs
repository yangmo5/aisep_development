import test from 'node:test';
import assert from 'node:assert/strict';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {buildInitialState,candidateSpecification} from '../server/requirements/space/projectors.mjs';
import {chooseWorkingCandidate} from '../server/requirements/space/hci/projection.mjs';
import {planTrialPeople,trialOperation} from '../server/requirements/space/hci/trial-flow.mjs';
import {checkBusinessRules,summarizeChecks} from '../server/requirements/space/hci/business-checks.mjs';

const text='学生发布留言。老师审核通过前其他同学看不到，通过后其他同学能看到。';
function fixture(list=true,detail=true){
  const roles=['学生','老师'];
  const {draft}=compileWorkspace(text,{title:'班级',summary:text,trackAuthor:true,roles,records:[
    {name:'留言',read:roles,add:{label:'发布留言',roles:['学生']},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已通过',set:'审核通过',roles:['老师']}]}]});
  const base=draft.queries[0],approved={fieldId:'flag1',equals:true};
  draft.queries=[{...base,allowedRoles:['role.r1'],...(list?{filters:[approved]}:{})},
    {...base,id:'query.work.detail',name:'详情',allowedRoles:['role.r1'],filters:[{fieldId:'id',inputFieldId:'detail.id'},...(detail?[approved]:[])]},
    {...base,id:'query.work.inbox',name:'审核',allowedRoles:['role.r2']}];
  const {space,diagnostics}=compileDraft(draft);assert.ok(space,JSON.stringify(diagnostics));return space;
}
for(const [list,detail,expected] of [[true,true,[]],[false,true,['linkedDetail','list']],[true,false,['detail']],[false,false,['detail','linkedDetail','list']]]){
  test(`verifies the other person's list=${list} and detail=${detail} on an isolated copy`,t=>{
    const dir=createTempDir('checks-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,fixture(list,detail));
    const trial=readPrototypeTrial(dir);assert.equal(trial.flowCheck.status,'passed');
    const report=trial.businessCheck;
    assert.equal(report.status,expected.length?'failed':'passed',JSON.stringify(report));
    assert.deepEqual([...new Set(report.checks.filter(c=>c.status==='failed').map(c=>c.path))].sort(),expected);
    assert.equal(trial.revision,0);assert.equal(trial.linkedRecords.tables[0].rows.length,0);
    assert.equal(readPrototypeTrial(dir).worldHash,trial.worldHash);
  });
}
function resolve(){
  const space=fixture(),candidate=chooseWorkingCandidate(buildCandidates(space),space),{specification,specIdentity}=candidateSpecification(candidate);
  return {space,candidate,specification,specIdentity,roles:candidate.model.roles,...planTrialPeople(space,candidate),initial:buildInitialState(space,candidate,space.trajectories[0]),record:{version:'test',revision:0}};
}
test('missing participants, unavailable reads, empty controls, unauthorized mutation and stale results cannot be successes',()=>{
  const r=resolve();
  assert.equal(checkBusinessRules({...r,participants:r.participants.filter(p=>p.number===1)}).status,'unmeasured');
  assert.equal(checkBusinessRules({...r,context:{personas:[]}}).status,'unmeasured');
  for(const mutate of ['timeout','empty','mass','denied-write','wrong-id']){
    const result=checkBusinessRules(r,(resolved,request)=>{
      const out=trialOperation(resolved,request);
      if(request.query&&request.number===2){
        if(mutate==='timeout')throw Error('timeout');
        if(mutate==='empty')out.rows=[];
        if(mutate==='wrong-id')out.rows=out.rows.map(row=>({...row,id:'not-the-control'}));
      }
      if(!request.query&&request.declaration.id==='action.work.set0flag1'){
        if(mutate==='mass'&&out.status==='allowed')out.state['field.work.rows0'].at(-1).flag1=true;
        if(mutate==='denied-write'&&out.status==='denied')out.state['field.work.rows0'][0].flag1=true;
      }
      return out;
    });
    assert.notEqual(result.status,'passed',mutate);assert.equal(r.initial['field.work.rows0'].length,0);
  }
  const receipt={caseId:'a',subjectKey:'v1',status:'passed'};
  assert.equal(summarizeChecks(['a'],[receipt],'v2'),'stale');
  assert.equal(summarizeChecks(['a'],[receipt,receipt],'v1'),'unmeasured');
  assert.equal(summarizeChecks(['a','b'],[receipt],'v1'),'unmeasured');
});
test('installed persona checks use separate trusted actors and do not substitute role slots',()=>{
 const r=resolve(),persona=(id,role)=>({personaId:id,roleIds:[role],actor:{id,userType:'internal'},simulated:true});
 const a=persona('person-a','role.r1'),b=persona('person-b','role.r1'),reviewer=persona('person-c','role.r2');
 const as=personas=>checkBusinessRules({...r,context:{personas},participants:[]},trialOperation);
 assert.equal(as([a,reviewer]).status,'unmeasured');assert.equal(as([a,{...b,actor:a.actor},reviewer]).status,'unmeasured');
 assert.equal(as([a,b,reviewer]).status,'passed');
});
test('read-only access never creates a receipt, a working-version receipt survives reload without any business data',async t=>{
 const {readFileSync,readdirSync,existsSync}=await import('node:fs');const {join}=await import('node:path');
 const {spaceDir}=await import('../server/requirements/space/space-store.mjs');
 const {prototypeReadiness}=await import('../server/requirements/space/hci/prototype-trials.mjs');
 const dir=createTempDir('read-cases-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,fixture());
 const folder=join(spaceDir(dir),'business-checks');
 const get=()=>readPrototypeTrial(dir,{}, {readOnlyChecks:true});
 assert.equal(existsSync(folder),false);assert.equal(get().businessCheck.status,'unmeasured');assert.equal(existsSync(folder),false);
 prototypeReadiness(dir);assert.equal(get().businessCheck.status,'passed');
 const files=readdirSync(folder);assert.equal(files.length,1);
 const receipt=readFileSync(join(folder,files[0]),'utf8');assert.doesNotMatch(receipt,/"world"|"rows"|"input"|trial\.actor|Sample|"actorId"/);
 assert.equal(JSON.parse(receipt).subjectKey,get().businessCheck.subjectKey);
});

test('the Studio cannot mark an old, missing or partially replayed result as verified',async t=>{
 const {projectUnderstanding}=await import('../ui/studio/trial-guide.js');
 const {createTranslator}=await import('../ui/shared/i18n.js');
 const dir=createTempDir('partial-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,fixture());
 const trial=readPrototypeTrial(dir),report=trial.businessCheck;
 const describe=businessCheck=>JSON.stringify(projectUnderstanding({...trial,businessCheck},trial.working,createTranslator(null,'zh-CN')));
 const missing=readPrototypeTrial(dir,{}, {readOnlyChecks:true}).businessCheck;
 assert.match(describe(missing),/暂未核实/);
 assert.match(describe(report),/已核对/);
 for(const checks of [report.checks.slice(1),[...report.checks,report.checks[0]],report.checks.map(c=>({...c,subjectKey:'wrong'}))]){
   const text=describe({...report,checks});assert.doesNotMatch(text,/已核对/);assert.match(text,/暂未核实/);
 }
 const mixed=describe({...report,checks:[{...report.checks[0],status:'failed'},...report.checks.slice(2)]});
 assert.match(mixed,/发现偏差/);assert.match(mixed,/暂未核实/);
 assert.ok(report.checks.some(c=>c.path==='linkedDetail'));assert.ok(report.checks.some(c=>c.path==='detail'));
});
test('a truncated persisted receipt cannot pass even if its own case list is truncated too',async t=>{
 const {readFileSync,readdirSync,writeFileSync}=await import('node:fs');const {join}=await import('node:path');
 const {spaceDir}=await import('../server/requirements/space/space-store.mjs');
 const {prototypeReadiness}=await import('../server/requirements/space/hci/prototype-trials.mjs');
 const dir=createTempDir('short-receipt-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,fixture());prototypeReadiness(dir);
 const folder=join(spaceDir(dir),'business-checks'),file=join(folder,readdirSync(folder)[0]);
 const result=JSON.parse(readFileSync(file,'utf8'));result.checks.pop();result.cases.pop();writeFileSync(file,JSON.stringify(result));
 assert.equal(readPrototypeTrial(dir,{}, {readOnlyChecks:true}).businessCheck.status,'unmeasured');
});

test('a visibility change covers both list and independent key lookup, preserving existing predicates and the reviewer queue',async t=>{
 const {changeLinkedDisplay}=await import('../server/core/linked-display-change.mjs');
 const {currentEvolutionSpace}=await import('../server/requirements/space/hci/evolution-candidate-store.mjs');
 const {randomUUID}=await import('node:crypto');
 const dir=createTempDir('same-source-');t.after(()=>removeTempDir(dir));const original=fixture(false,false);
 createSpaceRecord(dir,original);const prior=readPrototypeTrial(dir);assert.equal(prior.businessCheck.status,'failed');
 const {hash,revision}=prior.working,working={hash,revision},text='学生只能查看已通过的留言。';
 const options={projectId:'example',modelClient:{async chat(){return {content:JSON.stringify({roleId:'role.r1',column:'flag1',value:true})};}}};
 const {receipt}=await changeLinkedDisplay(dir,{mode:'preview',working,text},options);
 assert.equal(readPrototypeTrial(dir).businessCheck.status,'failed');
 await changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt,requestId:'test.'+randomUUID()},options);
 const next=readPrototypeTrial(dir);assert.equal(next.businessCheck.status,'passed');
 const queries=currentEvolutionSpace(dir,{hash:next.working.hash,revision:next.working.revision}).base.model.queries;
 assert.deepEqual(queries[2],original.base.model.queries[2]);
 for(const [i,q] of queries.slice(0,2).entries()){
   assert.deepEqual(q.predicate,original.base.model.queries[i].predicate);
   assert.deepEqual(q.visibility.args[0],original.base.model.queries[i].visibility);
   assert.ok(q.sourceRefs.some(id=>id.endsWith(receipt.candidateId)));
 }
});

test('a restricted parent list alone cannot verify an unrestricted child read or write',t=>{
 const roles=['学生','老师'];
 const {draft}=compileWorkspace(text,{title:'意见收集',summary:text,trackAuthor:true,roles,records:[
   {name:'留言',read:roles,add:{label:'发布留言',roles:['学生']},fields:[{label:'内容',kind:'text',required:true}],flags:[{label:'已通过',set:'审核通过',roles:['老师']}]},
   {name:'跟进',parent:'留言',read:['学生'],add:{label:'补充跟进',roles:['学生']},fields:[{label:'内容',kind:'text',required:true}]}]});
 draft.queries[0].audience={actorFields:['author'],wholeRoles:['role.r2'],whenTrue:'flag1'};
 const {space,diagnostics}=compileDraft(draft);assert.ok(space,JSON.stringify(diagnostics));
 const dir=createTempDir('linked-child-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const report=readPrototypeTrial(dir).businessCheck;
 assert.equal(report.status,'failed',JSON.stringify(report));
 assert.deepEqual([...new Set(report.checks.filter(c=>c.status==='failed').map(c=>c.path))].sort(),['childRead','childWrite']);
});
