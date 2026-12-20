import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTempDir,removeTempDir} from './helpers.mjs';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {projectUnderstanding} from '../ui/studio/trial-guide.js';
import {proposeComposableChange} from '../server/core/composable-change.mjs';
import {auditCoverage} from '../server/core/coverage-audit.mjs';
import {decisionQuestions} from '../server/core/question-group.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
import {buildApplicationScaffold,browserBusinessService} from '../server/harness/application-scaffold-seeder.mjs';
import {compileApplicationContractDraft} from '../server/requirements/space/hci/application-contract-compiler.mjs';
import {directPresentationBinding} from '../server/requirements/space/hci/direct-release-compiler.mjs';
import {calendarGates} from '../server/requirements/space/hci/calendar-gates.mjs';
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

const request='记录展品入馆日期，不到期不允许撤展。',answer='入馆当天是第1天，第3天才可以撤展。';
function exhibit(days=3){
  return {title:'展品管理',summary:'手动撤展',tables:[{key:'exhibits',label:'展品',fields:[
    {key:'arrival',type:'date',label:'入馆日期'}, {key:'removed',type:'bool',label:'撤展',default:false}]}],
    actions:[{key:'enter',label:'入馆',inputs:[{key:'arrival',type:'date',label:'入馆日期'}],effects:[{op:'insert',table:'exhibits',values:{arrival:'arrival'}}]},
    {key:'leave',label:'撤展',inputs:[{key:'exhibit',type:'text',ref:'exhibits',label:'展品'}],let:{age:'daysBetween(find(exhibits, r => r.id == exhibit).arrival, today()) + 1'},checks:[
      {when:`age >= ${days}`,message:'仍在展期'},{when:'!find(exhibits, r => r.id == exhibit).removed',message:'已撤展'}],
      effects:[{op:'update',table:'exhibits',where:'id == exhibit',set:{removed:true}}]}],
    examples:[{name:'展期',steps:[{action:'enter',input:{id:'x',arrival:'2024-02-28'},expect:'allowed'},
      {action:'leave',today:'2024-02-29',input:{exhibit:'x'},expect:'denied'},
      {action:'leave',today:'2024-03-15',input:{exhibit:'x'},expect:'allowed'}]}]};
}
function mount(t,plan=exhibit(),source=request+answer){
  const {draft}=compileComposableRules(source,plan), {space,diagnostics}=compileDraft(draft);assert.deepEqual(diagnostics,[]);
  const gate=validateCompiledSpace(space);assert.ok(gate.ok,JSON.stringify(gate.diagnostics));
  const dir=createTempDir('calendar-'); t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const run=(op,data)=>{const {version,revision:expectedRevision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision,requestId:randomUUID(),kind:'command',actionId:`action.rules.${op}`,input:Object.fromEntries(Object.entries(data).map(([k,v])=>[`rules.${op}.${k}`,v]))})};
  return {read,run,space,dir};
}

test('only the server clock determines a calendar transition; fixed examples replay independently of today',t=>{
  t.mock.timers.enable({apis:['Date'],now:+new Date(2024,1,29,23,59)});
  const {read,run}=mount(t), initial=read();
  assert.equal(initial.flowCheck.status,'passed');assert.equal(initial.businessDate,'2024-02-29');
  assert.equal(initial.commands[0].inputs.at(-1).display,'date');assert.equal(initial.commands[1].inputs.length,1);
  assert.match(JSON.stringify(projectUnderstanding(initial,initial.working,{locale:'zh-CN'})),/第 3 天/);
  for(const arrival of ['2023-02-29','0000-02-29','2024-04-31','2024-2-26','2024-01-01T12:00:00Z',20000]){
    const r=run('enter',{id:'a',arrival});assert.notEqual(r.last.status,'allowed');assert.equal(r.worldHash,initial.worldHash);
  }
  for(const id of ['a','b'])assert.equal(run('enter',{id,arrival:'2024-02-28'}).last.status,'allowed');
  const waiting=read();assert.equal(waiting.businessRules.find(r=>r.kind==='calendarGate').offset,2);
  for(const extra of [{},{'system.today':'2030-03-01'},{today:'2030-03-01'},{age:3}]){
    const r=run('leave',{exhibit:'a',...extra});assert.notEqual(r.last.status,'allowed');assert.equal(r.worldHash,waiting.worldHash);
  }
  assert.equal(run('leave',{exhibit:'a'}).last.status,'denied');
  t.mock.timers.tick(60000);assert.equal(read().businessDate,'2024-03-01');assert.equal(read().worldHash,waiting.worldHash);
  assert.equal(run('leave',{exhibit:'a'}).last.status,'allowed');assert.equal(run('leave',{exhibit:'a'}).last.status,'denied');
  assert.deepEqual(read().linkedRecords.tables[0].rows.map(r=>[r.id,r.arrival,r.removed]),[['a','2024-02-28',true],['b','2024-02-28',false]]);
});

test('calendar examples require a real day, not an action input or the machine date',()=>{
  for(const date of [undefined,'2025-02-29','2025-11-31',12]){
    const plan=exhibit();plan.examples[0].steps[1].today=date;
    assert.throws(()=>compileComposableRules(request,plan),/today/);
  }
  const p=exhibit();p.invariants=[{key:'bad',label:'随时变化',when:'daysBetween(today(),today()) == 0'}];assert.throws(()=>compileComposableRules(request,p),/today/);
});

test('a later and stricter calendar rule can compile without turning historical decisions into invariants',t=>{
  const {space}=mount(t);const result=proposeComposableChange(space,{text:'第5天方可撤展，已撤展不变。',nextRules:exhibit(5),candidateId:'later'});
  assert.ok(result.space);assert.equal(result.space.base.model.constraints.length,space.base.model.constraints.length);
});

for(const kind of ['decisions','registerQuestions','worksheetQuestions'])test(`default ${kind} settles business policy, not the shape of the implementation`,async()=>{
  const question={text:'展期多久？',options:['三天','五天'],reason:'三天后即可周转。'};
  const replies=[{[kind]:[question]},{rules:exhibit()}], calls=[];
  const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify(replies.shift())}}},prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})});
  const q=(await api.prepareIntake({text:request})).questions?.[0];assert.ok(q);
  if(kind==='decisions')assert.equal(q.recommendation.kind,'ai');
  const userMessages=[{id:'source.user.1',text:request},{id:'source.user.intakeAnswers',text:answer}];
  const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:answer.length}];
  const sourceBundle={userMessages,knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:userMessages[1].id,entries}}]};
  const result=await api.draft({text:request+'\n'+answer,sourceBundle});
  assert.match(calls[1][0].content,/daysBetween/);assert.ok(result.validation?.ok);assert.equal(calls.length,2);
});

test('an unrelated hand-entered pair of numbers is not evidence of a date-based permission',t=>{
  const {space}=mount(t);
  assert.equal(auditCoverage(request+answer,space).ok,true);
  const manual=structuredClone(space);
  manual.base.model.actions[1].guard={op:'compare',operator:'gte',left:{op:'field',id:'manualCounter'},right:{op:'literal',value:3}};
  assert.equal(auditCoverage(request+answer,manual).missing[0]?.kind,'calendar-gate');
  assert.ok(auditCoverage('按手动填写的天数计算租金，只记录合同日期。',manual).ok);
  assert.ok(auditCoverage('记录归档日期和合同流水号。',manual).ok);
});

test('a suggested answer must stand on its own, not promise a missing number',()=>{
  const q={text:'展期多少天？',options:['入馆当天算第1天，满我填写的天数','从次日算，满三天'],reason:'方便核对'};
  assert.equal(decisionQuestions([q]),null);
  q.options[0]='每件展品入馆时分别填写展期，按当天起算';assert.equal(decisionQuestions([q])[0].recommendation.kind,'ai');
});

function compiledExhibit(days=3){
  const {draft}=compileComposableRules(request+answer,exhibit(days));
  const {space}=compileDraft(draft);const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
  const specification={model,queryModule};
  const entries=[...model.actions.map(operation=>({operation,kind:'command'})),...queryModule.queries.map(operation=>({operation,kind:'query'}))];
  const semantics={entities:model.entities,operations:entries.map(e=>({id:e.operation.id,kind:e.kind})),presentationBindings:entries.map(directPresentationBinding)};
  const {contract}=compileApplicationContractDraft({specification,semantics},{libraries:[],verification:{suites:[]}});
  return {draft,specification,semantics,contract};
}

test('the projected client never enters the business date, while pure generated semantics replay the bound clock',()=>{
  const {draft,specification,semantics,contract}=compiledExhibit();
  const bundle=browserBusinessService(specification);
  const run=Function('bundle',bundle.source+'\nreturn runCommand;')({specification:bundle.specification});
  let world={};for(const step of draft.scenarios[0].steps){const result=run(step.actionId,{...step,world});assert.equal(result.status,step.expect.status);world=result.state;}
  const api=contract.http.operations.find(o=>o.operationId==='action.rules.leave');
  assert.deepEqual(Object.keys(api.requestSchema.properties),['rules.leave.exhibit']);
  assert.deepEqual(semantics.presentationBindings[1].inputFields.map(f=>f.inputFieldId),['rules.leave.exhibit']);
});

test('a counted duration and unrelated prohibition do not assert a waiting period; reversed or missing boundaries cannot pass',t=>{
  const {space}=mount(t);const wrong=structuredClone(space);
  wrong.base.model.actions[1].guard={op:'literal',value:true};
  for(const text of ['填写请假日期和请假天数，满3天需总监审批，申请人不能审批自己的申请。',
    'Leave request with start date; requests over 3 days need director approval; employees cannot approve their own requests.'])assert.ok(auditCoverage(text,wrong).ok);
  for(const when of ['age <= 3','age >= 1','age >= 4','daysBetween(today(), find(exhibits, r => r.id == exhibit).arrival) >= 2']){
    const p=exhibit();p.actions[1].checks[0].when=when;
    const candidate=compileDraft(compileComposableRules(request+answer,p).draft).space;
    assert.equal(auditCoverage(request+answer,candidate).ok,false,when);
  }
});

test('a missing optional date is allowed; the dependent action is a refusal, not an execution error',t=>{
  const p=exhibit();p.actions[0].inputs[0].required=false;
  const {run}=mount(t,p);const r=run('enter',{id:'a',arrival:''});assert.equal(r.last.status,'allowed');
  const refused=run('leave',{exhibit:'a'});assert.equal(refused.last.status,'denied');assert.equal(refused.worldHash,r.worldHash);
});

test('a calendar gate projects only through views with the matching field and key, not just the first view',t=>{
  const {space,read}=mount(t),candidate=buildCandidates(space).candidates.find(c=>c.valid);
  const queries=read().queries,copy=structuredClone(candidate),q=copy.queryModule.queries[0];
  copy.queryModule.queries.unshift({...q,id:'summary',projection:{op:'count'}});
  copy.queryModule.queries.push({...q,id:'second'});
  const views=[...queries,{...queries[0],id:'second'}];
  assert.deepEqual(calendarGates(copy,views).map(g=>g.queryId),[q.id,'second']);
});

async function generatedRepository(t,days){
  const {contract,specification}=compiledExhibit(days);
  const profile={schema:'aisep-generated-web-sqlite/3',profileHash:'a'.repeat(64),contract};
  const scaffold=buildApplicationScaffold({profile,specification});
  const dir=createTempDir('calendar-sqlite-');
  t.after(()=>removeTempDir(dir));
  const repository='application/lib/repository.mjs';
  for (const path of ['rdl/generated/business-service.mjs',repository]) {
    const target=join(dir,path);
    mkdirSync(dirname(target),{recursive:true});
    writeFileSync(target,scaffold.files.find(f=>f.path===path).bytes);
  }
  return {contract,repo:await import(pathToFileURL(join(dir,repository)).href)};
}

test('generated SQLite commands use the local day and tighten pending actions without rewriting completed ones',async t=>{
  t.mock.timers.enable({apis:['Date'],now:+new Date(2024,1,29,12)});
  const {contract,repo}=await generatedRepository(t,3);
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(contract.database.schemaSql);
  const actor={actorId:'test',roles:['role.r1']};
  const leave=(service,id)=>service.executeCommand(db,'action.rules.leave',{
    'rules.leave.exhibit':id,'rules.leave.system.today':'2030-03-01'
  },actor).status;
  for(const id of ['x','y']){
    const result=repo.executeCommand(db,'action.rules.enter',{'rules.enter.id':id,'rules.enter.arrival':'2024-02-28'},actor);
    assert.equal(result.status,'allowed');
  }
  const initial=repo.loadWorld(db);
  assert.equal(leave(repo,'x'),'denied');
  assert.deepEqual(repo.loadWorld(db),initial);
  t.mock.timers.tick(86400000);
  assert.equal(leave(repo,'x'),'allowed');
  const saved=repo.loadWorld(db);
  const records=state=>Object.values(state).flat().map(row=>[row.id,row.removed]);
  assert.deepEqual(records(saved),[['x',true],['y',false]]);
  const {repo:stricter}=await generatedRepository(t,5);
  assert.equal(leave(stricter,'y'),'denied');
  assert.deepEqual(stricter.loadWorld(db),saved);
  t.mock.timers.tick(2*86400000);
  assert.equal(leave(stricter,'y'),'allowed');
  assert.deepEqual(records(stricter.loadWorld(db)),[['x',true],['y',true]]);
});

test('counting from the next day never describes arrival as day one',t=>{
  t.mock.timers.enable({apis:['Date'],now:+new Date(2024,2,1,12)});
  const p=exhibit();
  p.actions[1].let.age='daysBetween(find(exhibits, r => r.id == exhibit).arrival, today())';
  const {read,run}=mount(t,p,request+'入馆当日不计，从次日起满3天才能撤展。'), trial=read();
  const guide=locale=>JSON.stringify(projectUnderstanding(trial,trial.working,{locale}));
  assert.match(guide('zh-CN'),/入馆日期.*3 天后/);
  assert.doesNotMatch(guide('zh-CN'),/算第 1 天/);
  assert.match(guide('en-US'),/3 days after/);
  assert.equal(run('enter',{id:'a',arrival:'2024-02-28'}).last.status,'allowed');
  assert.equal(run('leave',{exhibit:'a'}).last.status,'denied');
  t.mock.timers.tick(86400000);
  assert.equal(run('leave',{exhibit:'a'}).last.status,'allowed');
});

import {prototypeReadiness,forkWorkingTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord,spaceDir} from '../server/requirements/space/space-store.mjs';
import {readFileSync,readdirSync} from 'node:fs';

test('user-specified calendar boundaries are measured on two fresh records, never inferred from green examples',t=>{
  for(const [days,reason] of [[3,null],[4,'unexpected-denial'],[6,'unexpected-denial']]){
    const {read,dir}=mount(t,exhibit(days));
    const snapshot=readPrototypeTrial(dir,{},{readOnlyChecks:true});
    assert.equal(snapshot.businessCheck?.status,'unmeasured');
    const ready=prototypeReadiness(dir),result=readPrototypeTrial(dir,{},{readOnlyChecks:true});
    assert.equal(result.flowCheck.status,'passed');assert.equal(ready.businessStatus,reason?'failed':'passed');
    const report=result.businessCheck,c=report.checks[0];assert.equal(c.path,'calendarBoundary');
    assert.equal(c.reason??null,reason,JSON.stringify(c));
    assert.equal(result.revision,0);assert.equal(result.worldHash,snapshot.worldHash);
    const ui=JSON.stringify(projectUnderstanding(result,result.working,{locale:'zh-CN'}));
    assert.match(ui,reason?/发现偏差.*第 3 天/:/已核对.*第 2 天.*第 3 天/);
    if(!reason){
      assert.equal(c.probes.early,'denied');assert.equal(c.probes.due,'allowed');
      const folder=join(spaceDir(dir),'business-checks'),file=join(folder,readdirSync(folder)[0]);
      const saved=JSON.parse(readFileSync(file,'utf8'));delete saved.checks[0].probes.early;writeFileSync(file,JSON.stringify(saved));
      assert.equal(readPrototypeTrial(dir,{},{readOnlyChecks:true}).businessCheck.status,'unmeasured');
    }
    assert.equal(read().worldHash,snapshot.worldHash);
  }
});

test('the clock is not a form field; mixed records, wrong observed effects, and missing counting conventions cannot pass',t=>{
  const wrong=exhibit();wrong.actions[1].effects[0].set.removed=false;
  const empty=mount(t,wrong).read();assert.equal(empty.flowCheck.status,'passed');assert.equal(empty.businessCheck?.status,'failed');
  const multiple=exhibit();multiple.actions[1].checks[0].when='exists(exhibits, x => daysBetween(x.arrival, today()) + 1 >= 3)';
  const result=mount(t,multiple).read();assert.equal(result.flowCheck.status,'passed');assert.equal(result.businessCheck?.checks[0].reason,'unexpected-permission');
  const next=exhibit();next.actions[1].let.age='daysBetween(find(exhibits, r => r.id == exhibit).arrival, today())';
  const excluded=mount(t,next,request+'当日不计，从次日起满3天才能撤展。').read();
  assert.equal(excluded.businessCheck?.status,'passed');assert.equal(excluded.businessCheck.checks[0].condition.offset,3);
  assert.equal(mount(t,next).read().businessCheck?.status,'failed');
  for(const s of ['满3天才能撤展。','当天算第1天，第3天才可撤展，特批除外。','当天算第1天，第3天才可撤展，满5天才能转让。']){
    assert.equal(mount(t,exhibit(),request+s).read().businessCheck?.status,'unmeasured',s);
  }
});

test('a proposed calendar change rehearses old pending and completed records across the actual carry path',t=>{
  const {dir}=mount(t,exhibit(6),request+'入馆当天是第1天，第6天才可以撤展。');
  const base=readSpaceRecord(dir).space;prototypeReadiness(dir);
  const original=readPrototypeTrial(dir);const text='展期从6天改成3天，旧的未撤展记录也按3天重新判断，已撤展的保持不变。';
  for(const days of [3,5]){
    const comparison='candidate-'+days;
    const {space}=proposeComposableChange(base,{text,nextRules:exhibit(days),candidateId:comparison});
    const {trial}=forkWorkingTrial(dir,comparison,space),check=trial.businessCheck;
    assert.equal(check?.status,days===3?'passed':'failed',JSON.stringify(check));
    if(days===3){const old=check.checks.find(c=>c.path==='calendarHistory');assert.equal(old?.probes.completed,'retained');assert.equal(old.probes.pending,'allowed');assert.equal(old.probes.tomorrow,'allowed');}
    assert.notEqual(check.subjectKey,original.businessCheck.subjectKey);
    assert.deepEqual(readPrototypeTrial(dir,{comparison,side:'new'},{readOnlyChecks:true}).businessCheck,check);
    assert.equal(readPrototypeTrial(dir).businessCheck.subjectKey,original.businessCheck.subjectKey);
    assert.equal(trial.worldHash,original.worldHash);
  }
});

import {checkBusinessRules} from '../server/requirements/space/hci/business-checks.mjs';
import {trialOperation,planTrialPeople} from '../server/requirements/space/hci/trial-flow.mjs';
import {buildInitialState,candidateSpecification} from '../server/requirements/space/projectors.mjs';
import {outcomeClaims,releasePolicy} from '../server/requirements/space/hci/outcome-claims.mjs';

test('a substituted calendar date, dirty refusal, query-only mismatch and wrong row cannot hide behind replay',t=>{
  const {space}=mount(t),candidate=buildCandidates(space).candidates[0],{specification,specIdentity}=candidateSpecification(candidate);
  const r={space,candidate,specification,specIdentity,roles:candidate.model.roles,...planTrialPeople(space,candidate),initial:buildInitialState(space,candidate),record:{version:'test'}};
  for(const mode of ['wrong-target','unexpected-write','readback','execution','stuck']){
    const check=checkBusinessRules(r,(r,req)=>{
      const out=trialOperation(r,req),rows=out.state?.['field.rules.exhibits'];
      if(mode==='execution'&&req.query)throw Error('Unavailable');
      if(mode==='unexpected-write'&&out.status==='denied')rows[0].removed=true;
      if(mode==='readback'&&req.query)out.rows=out.rows.map(x=>({...x,removed:false}));
      if(mode==='wrong-target'&&rows?.some(x=>x.removed))rows.forEach(x=>{x.removed=true;});
      if(mode==='stuck'&&req.input['rules.leave.exhibit']==='A')return {status:'denied',state:req.state};
      return out;
    });
    assert.equal(check.status,mode==='execution'?'unmeasured':'failed',mode);
    if(mode!=='stuck')assert.equal(check.checks[0].reason,mode);
    assert.deepEqual(r.initial,{'field.rules.exhibits':[]});
  }
});

test('source ledger excludes suggestions, questions and unsupported exceptions; superseding a rule invalidates its old meaning',()=>{
  const source=(text,kind='user_stated')=>({id:'u.'+kind,kind,text});
  const original=source(request+answer);
  for(const fake of [{role:'assistant'},{confirmed:false},{kind:'transcript_archive'},{kind:'imported'},{kind:'ai_suggested'}]){
    assert.deepEqual(outcomeClaims([{...original,...fake}]),[]);
  }
  const later=source('从3天改为7天。','feedback');assert.equal(outcomeClaims([original,later])[0].condition.days,7);
  for(const text of ['这是例子，不是规则。','取消撤展的等待限制。','不再需要等到第3天才可以撤展。','仅新进展品调整，旧记录仍按3天。','改成等通知，不再限制天数。']){
    const c=outcomeClaims([original,source(text,'feedback')]);assert.ok(!c.length||c[0].uncertain,text);
  }
  const head='预约，按实际时长结账，留5分钟打扫。';
  for(const text of ['提前离开不释放时段。','不提前释放。','保留到原预约结束。','提前离场不得释放。'])assert.equal(releasePolicy(head+text)?.policy,'keep',text);
  for(const text of ['提前离开后可释放时段。','提前离开后清扫完就可以重新预约。'])assert.equal(releasePolicy(head+text)?.policy,'release',text);
  assert.equal(releasePolicy(head+'提前离开是释放还是保留到原预约结束？')?.policy,'unknown');
});

test('a quantity cutoff uses the same probes, without taking numbers from guards, examples, or unrelated fields',t=>{
  const text='登记打包件数，至少5件才能发货。';
  const spec=limit=>({title:'仓库',summary:'包裹处理',tables:[{key:'orders',label:'打包记录',fields:[{key:'units',label:'件数',type:'integer'},
      {key:'flag',label:'已发货',type:'bool',default:false}]}],actions:[
    {key:'pack',label:'打包',inputs:[{key:'size',label:'件数',type:'integer'}],effects:[{op:'insert',table:'orders',values:{units:'size'}}]},
    {key:'send',label:'发货',inputs:[{key:'ref',label:'单号',type:'text',ref:'orders'}],checks:[{when:`find(orders, x => x.id == ref).units >= ${limit}`,message:'未达起发数量'}],
      effects:[{op:'update',table:'orders',where:'id == ref',set:{flag:true}}]}],examples:[{name:'大单',steps:[{action:'pack',input:{id:'order',size:12},expect:'allowed'},{action:'send',input:{ref:'order'},expect:'allowed'}]}]});
  for(const n of [4,5,6]){const trial=mount(t,spec(n),text).read();assert.equal(trial.flowCheck.status,'passed');
    assert.equal(trial.businessCheck?.status,n===5?'passed':'failed',JSON.stringify(trial.businessCheck));}
  const ambiguous=spec(5);ambiguous.actions[0].inputs.push({key:'other',label:'其他件数',type:'integer'});ambiguous.examples[0].steps[0].input.other=12;
  assert.equal(mount(t,ambiguous,text).read().businessCheck.status,'unmeasured');
});

// Source-only regression cases from the independent review. The statements
// following the first one can come from a submitted card or a later change.
test('later answers, negative statements and superseding decisions have distinct outcomes',()=>{
  const from=(text,kind='user_stated')=>({id:'source.'+kind,kind,text});
  const first=from('记录日期，第5天可领用。'),yes=from('首日算第1天。','user_answer');
  const complete=outcomeClaims([first,yes])[0];assert.equal(complete.condition.offset,4);assert.ok(!complete.uncertain);
  const conflicting=outcomeClaims([from('首日算第1天，第5天可领用。'),from('首日不计。','user_answer')])[0];
  assert.ok(conflicting.uncertain||conflicting.condition.offset===5);
  assert.ok(!outcomeClaims([from('首日算第1天，第5天可领用，不能手动输入天数。')])[0].uncertain);
  const old=outcomeClaims([from('首日算第1天，第5天可领用。'),from('改为第3天，旧未领用不重判仍按原5天，已领用保持不变。','feedback')]);
  assert.equal(old[1]?.condition.pending,'original');
  for(const [text,policy] of [['提前离场不自动释放','keep'],['提前离场不能提前释放','keep'],['提前离场不保留原时段，清扫后释放','release']]){
    assert.equal(releasePolicy('预约，间隔15分钟清扫，'+text).policy,policy,text);
  }
  for(const earlier of ['提前离场保留原时段','提前离场是否释放待定']){
    const result=outcomeClaims([from('预约，间隔15分钟清扫，'+earlier),from('改为清扫后释放。','feedback')]).at(-1);
    assert.equal(result.condition.policy,'release');assert.ok(!result.uncertain);
  }
});

test('a change cannot silently reassess old pending entries that the user wanted to keep on original terms',t=>{
  const {dir}=mount(t,exhibit(6),request+'入馆当天是第1天，第6天才可以撤展。');
  const base=readSpaceRecord(dir).space;
  const {space}=proposeComposableChange(base,{text:'改为第3天，旧未撤展不重判仍按原6天，已撤展保持不变。',nextRules:exhibit(3),candidateId:'no-reprice'});
  const check=forkWorkingTrial(dir,'no-reprice',space).trial.businessCheck;
  assert.equal(check.checks[0].status,'passed');assert.equal(check.checks[1].status,'failed');
  assert.equal(check.checks[1].reason,'unexpected-permission');
});

test('a redundant missing-record branch is not an exemption from the date gate; a real alternative remains optional',t=>{
  const spec=exhibit();
  spec.actions[1].checks[0].when='!exists(exhibits, x => x.id == exhibit) || age >= 3';
  const {space,read}=mount(t,spec);
  assert.equal(auditCoverage(request+answer,space).ok,true);
  const trial=read();assert.equal(trial.businessCheck.status,'passed');assert.equal(trial.businessRules.find(r=>r.kind==='calendarGate')?.offset,2);
  for(const condition of ["!exists(exhibits, x => x.id == 'other')",'!exists(exhibits, x => x.id == exhibit && x.removed)','exists(exhibits, x => x.id == exhibit)']){
    spec.actions[1].checks[0].when=condition+' || age >= 3';
    const candidate=compileDraft(compileComposableRules(request+answer,spec).draft).space;
    assert.equal(auditCoverage(request+answer,candidate).ok,false,condition);
  }
});

test('linked application fields project the same server clock, record identity and date as the trial',async t=>{
 const {describeLinkedApplication}=await import('../server/harness/linked-application.mjs');
 for(const manual of [false,true]){
  const plan=exhibit();
  // The compiler supplies its own surrogate when id is omitted. Test a
  // declared business identifier, not a missing explicit input in the plan.
  if(manual)plan.actions[0].inputs.unshift({key:'id',type:'text',label:'展品编号'});
  const {space,read}=mount(t,plan,(manual?'填写展品编号。':'')+request+answer);
  const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
  const operations=[...model.actions.map(a=>({operationId:a.id,method:'POST',path:'/command'})),
    ...queryModule.queries.map(q=>({operationId:q.id,method:'GET',path:'/records'}))];
  const view=describeLinkedApplication({model,queryModule,operations,title:'展品管理'});
  assert.ok(view);const [create,leave]=view.commands;const trial=read();
  assert.deepEqual(leave.fields.map(f=>f.id),trial.commands[1].inputs.map(f=>f.id));
  assert.equal(leave.fields[0].bound,'id');assert.equal(create.fields.find(f=>f.column==='arrival').display,'date');
  assert.equal(!!create.fields.find(f=>f.column==='id').auto,!manual);
  assert.equal(!!view.queries[0].autoKey,!manual);
  assert.deepEqual(create.fields.filter(f=>!f.auto).map(f=>f.id),trial.commands[0].inputs.filter(f=>!f.managed).map(f=>f.id));
 }
});
