import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { startTrial, version } from '../gen/change.mjs';
import { replay } from '../runtime/replay.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { currentCard } from '../../studio-prototype/src/kernel-client.mjs';

const expenseFixture = new URL('./fixtures/preview-replay/expense/', import.meta.url);
const original = JSON.parse(readFileSync(new URL('contract.json', expenseFixture), 'utf8'));
const originalHtml = readFileSync(new URL('index.html', expenseFixture), 'utf8');
const layout = originalHtml.replace('<style>', '<style>\n#amount{font-size:2rem} #submitOp{display:grid;grid-template-columns:1fr auto}');
const withNote = html => html.replace('<button id="submitBtn"',
  '<label>备注<input name="memo" data-aisep-input="memo"></label><button id="submitBtn"');
const words = {
  layout:'把金额放大，提交键放在它旁边', note:'再加个选填备注', remove:'备注去掉，其他留着',
  larger:'从现在起，500 元以内提交就过，只改新单', question:'同事能看到别人的吗？',
  supervisor:'负责人也能提交', answer:'负责人能查本人单，但不得自审，需审批时由另一负责人处理。',
  public:'所有人都可以看全部单子', smaller:'新单改回 200，其他都别动', gap:'允许报销单导入附件，不改变已有规则。',
};
const people = Object.fromEntries([['a','colleague'],['b','colleague'],['x','manager'],['y','manager']]
  .map(([id,role])=>[id,{id,roles:[role]}]));
const now='2026-12-23T01:15:00.000Z';
const ok=id=>({status:'ok',id});
const rows=(...items)=>({status:'ok',rows:items});
const denied=(code,ruleId)=>({status:'denied',code,ruleId});
const submit=(actor,reason,amount,id)=>({actor:people[actor],command:'submitClaim',input:{reason,amount},expect:ok(id)});
const approve=(actor,claimId,expect=ok(claimId))=>({actor:people[actor],command:'approveClaim',input:{claimId},expect});
const mine=(actor,...values)=>({actor:people[actor],query:'myClaims',expect:rows(...values)});
const pending=(actor,...values)=>({actor:people[actor],query:'pendingApprovals',expect:rows(...values)});

// These expectations are written from the plan. The fixed response never asks
// the runtime for an expected outcome.
function cases({ limit=200, memo=false, byManager=false, publicReads=false } = {}) {
  const outcome = amount => amount<=limit ? 'approved' : 'pending';
  const item = (_id, reason, amount, status=outcome(amount)) => ({_id,reason,amount,status,...(memo && {memo:null})});
  const from = (record,actor) => ({...record,_createdBy:people[actor].id});
  const base = [200,201,300,500,501].map((amount,i)=>item(i+1,`case ${amount}`,amount));
  const open = base.filter(row=>row.status==='pending').map(row=>from(row,'a'));
  const submitByManager=submit('x','manager cost',501,6);
  const managerAllowed=byManager ? ok(6) : denied('ROLE','submitClaim');
  const settled=denied(publicReads ? 'GUARD' : 'TARGET','approveClaim');
  const primary = { id:'boundary',steps:[...base.map(row=>submit('a',row.reason,row.amount,row._id)),
    mine('a',...base),mine('b',...(publicReads ? base : [])),pending('x',...open),
    approve('x',2,limit>=201 ? settled : ok(2)),
    {...submitByManager,expect:managerAllowed},
    ...(byManager ? [mine('x',...(publicReads ? base.map(row=>row._id===2 ? {...row,status:'approved'} : row) : []),item(6,'manager cost',501)),
      approve('x',6,denied('GUARD','approveClaim')),approve('y',6)] : [])] };
  const first=item(1,'case a',300), other=item(2,'case b',501);
  const visibility={id:'readerSeparation',steps:[submit('a',first.reason,first.amount,1),submit('b',other.reason,other.amount,2),
    mine('a',...(publicReads ? [first,other] : [first])),mine('b',...(publicReads ? [first,other] : [other])),
    {...mine('x',...(publicReads ? [first,other] : [])),expect:byManager ? rows(...(publicReads ? [first,other] : [])) : denied('ROLE','myClaims')},
    pending('x',...[from(first,'a'),from(other,'b')].filter(row=>row.status==='pending'))]};
  const old=item(1,'historical cost',300,'pending');
  const history={id:'historicalPending',initial:{claim:[{...from(old,'a'),_rev:1,_createdAt:now}]},
    steps:[pending('x',from(old,'a')),approve('x',1),mine('a',{...old,status:'approved'}),pending('y'),
      approve('y',1,settled)]};
  const invalid={id:'invalidAmount',steps:[{...submit('a','bad amount',0,1),expect:denied('GUARD','submitClaim')},mine('a')]};
  // The old contract tests the original colleague-only command and two-person approval.
  const managerRejected={id:'managerRole',steps:[{...submit('x','manager cost',100,1),expect:byManager ? ok(1) : denied('ROLE','submitClaim')},
    {...mine('x',item(1,'manager cost',100)),expect:byManager ? rows(item(1,'manager cost',100)) : denied('ROLE','myClaims')}]};
  return [primary,visibility,history,invalid,managerRejected];
}

function candidate(settings, text, answer) {
  const { limit=200, memo=false, byManager=false, publicReads=false, future=false } = settings;
  const contract=structuredClone(original);
  const sources=[...contract.sources];
  for (const [id,source] of [['change',text],['decision',answer]]) if (source) sources.push({id,text:source});
  contract.sources=sources;
  const [create, accept]=contract.commands, [own, wait]=contract.queries;
  if (memo) {
    contract.entities[0].fields.push({id:'memo',type:'text'});
    create.input.push({id:'memo',type:'text'});
    create.effects[0].set.memo=['input','memo'];
    create.modifies.push('claim.memo');
    own.fields.push('memo'); wait.fields.push('memo');
  }
  if (future) {
    create.effects[0].set.status[1][2]=limit;
    create.ensures[0][2][1][2]=limit;
    accept.guard=accept.guard[1];
    wait.where=wait.where[1];
    contract.invariants=contract.invariants.filter(rule=>rule.id!=='withinLimitApproved');
  }
  if (byManager) {
    create.roles.push('manager'); create.guard.pop();
    own.roles.push('manager');
    accept.guard=['and',accept.guard,['ne',['row','_createdBy'],['actor.id']]];
  }
  if (publicReads) own.where=true;
  const refs=sources.slice(original.sources.length).map(s=>s.id);
  for (const rule of [...contract.commands,...contract.queries]) rule.sources.push(...refs);
  contract.scenarios=cases(settings).map(scenario=>({...scenario,sources:refs.length ? refs : ['s_req']}));
  return contract;
}

function proof(settings, currentText) {
  return data=>({scenarios:cases(settings).map(testCase=>({...testCase,
    sources:[data.sources.findLast(s=>s.text===currentText)?.id ?? data.sources[0].id]}))});
}

// This control is authored from the archived V1 scenario and the stated
// change. It deliberately does not call cases(), copy candidate expectations,
// or replace the archived actors/inputs with an amount-equivalent record.
function archivedExpenseControl(settings, data, currentText) {
  const source=data.sources.findLast(source=>source.text===currentText);
  assert.ok(source,`missing source for archived control: ${currentText}`);
  const limit=settings.limit ?? 200;
  const byManager=settings.byManager===true;
  const publicReads=settings.publicReads===true;
  const c1={id:'c1',roles:['colleague']};
  const m1={id:'m1',roles:['manager']};
  const m2={id:'m2',roles:['manager']};
  const firstApproved=201<=limit;
  const managerStatus=100<=limit ? 'approved' : 'pending';
  const withMemo=row=>settings.memo ? {...row,memo:null} : row;
  const first=withMemo({_id:1,reason:'培训',amount:201,status:firstApproved?'approved':'pending'});
  const manager=withMemo({_id:2,reason:'负责人报销',amount:100,status:managerStatus});
  const pendingRows=[
    ...(!firstApproved ? [{...first,_createdBy:'c1'}] : []),
    ...(byManager && managerStatus==='pending' ? [{...manager,_createdBy:'m1'}] : []),
  ];
  const approvedFirst=withMemo({...first,status:'approved'});
  const visibleToC1=publicReads && byManager ? [approvedFirst,manager] : [approvedFirst];
  const settled=denied(publicReads && byManager ? 'GUARD' : 'TARGET','approveClaim');
  return { id:'archived_over_limit_first_approval', sources:[source.id], steps:[
    {actor:c1,command:'submitClaim',input:{reason:'培训',amount:201},expect:ok(1)},
    {actor:m1,command:'submitClaim',input:{reason:'负责人报销',amount:100},
      expect:byManager ? ok(2) : denied('ROLE','submitClaim')},
    {actor:m1,query:'pendingApprovals',expect:rows(...pendingRows)},
    {actor:m1,command:'approveClaim',input:{claimId:1},
      expect:firstApproved ? settled : ok(1)},
    {actor:c1,query:'myClaims',expect:rows(...visibleToC1.map(row=>({...row})))},
    {actor:m1,query:'pendingApprovals',expect:rows(...(
      byManager && managerStatus==='pending' ? [{...manager,_createdBy:'m1'}] : []))},
    {actor:m2,command:'approveClaim',input:{claimId:1},expect:settled},
  ] };
}

function archivedVisibilityControl(settings, data, currentText) {
  const source=data.sources.findLast(source=>source.text===currentText);
  assert.ok(source,`missing source for archived control: ${currentText}`);
  const limit=settings.limit ?? 200;
  const publicReads=settings.publicReads===true;
  const memo=settings.memo===true;
  const c1={id:'c1',roles:['colleague']};
  const c2={id:'c2',roles:['colleague']};
  const m1={id:'m1',roles:['manager']};
  const withMemo=row=>memo ? {...row,memo:null} : row;
  const first=withMemo({_id:1,reason:'同事一',amount:50,status:'approved'});
  const second=withMemo({_id:2,reason:'同事二',amount:300,status:300<=limit?'approved':'pending'});
  const visible=publicReads ? [first,second] : undefined;
  return { id:'archived_own_and_pending_visibility', sources:[source.id], steps:[
    {actor:c1,command:'submitClaim',input:{reason:'同事一',amount:50},expect:ok(1)},
    {actor:c2,command:'submitClaim',input:{reason:'同事二',amount:300},expect:ok(2)},
    {actor:c1,query:'myClaims',expect:rows(...(visible ?? [first]))},
    {actor:c2,query:'myClaims',expect:rows(...(visible ?? [second]))},
    {actor:m1,query:'pendingApprovals',expect:rows(...(
      300<=limit ? [] : [{...second,_createdBy:'c2'}]))},
  ] };
}

function installExpense(projectDir, baselineContract=original) {
  const root=join(projectDir,'kernel'), file=join(root,'working.sqlite');
  mkdirSync(root,{recursive:true});
  openKernel(baselineContract,{filename:file}).close();
  const baseline={sources:baselineContract.sources,scenarios:baselineContract.scenarios,now,aligned:true,
    passedIds:baselineContract.scenarios.map(s=>s.id),disagreements:[]};
  assert.equal(replay(baselineContract,baselineContract.scenarios,{now}).passed,true);
  startTrial(file,{contract:baselineContract,html:originalHtml,verification:baseline});
  return file;
}

function fixedExpenseModel() {
  const calls=[], queue=[];
  const modelClient={async chat(turns) {
    const data=JSON.parse(turns.at(-1).content);
    const kind=data.sources ? 'expectation' : data.request ? 'ui' : 'contract';
    calls.push({kind,data});
    assert.ok(queue.length,`no fixed reply for ${kind}`);
    const next=queue.shift();
    if (next instanceof Error) throw next;
    const result=typeof next==='function' ? await next(data) : next;
    return {content:typeof result==='string' ? result : JSON.stringify(result),usage:{total_tokens:13}};
  }};
  return {modelClient,calls,queue};
}

function setup(t, baselineContract=original) {
  let trial;
  t.after(()=>trial?.close());
  const projectDir=dirname(tempFile(t)), file=installExpense(projectDir,baselineContract);
  const {modelClient,calls,queue}=fixedExpenseModel();
  const options={modelClient,inspect:async()=>({controls:[]})};
  trial=createKernelTrial(projectDir,options);
  const view=()=>trial.view().kernel;
  const method=(method,body={})=>trial.action({method,session:view().session,...body});
  const change=(requestId,text,more={})=>trial.submit({requestId,text,session:view().session,
    ...(view().preview && {previewRequestId:view().preview.request}),...more});
  const action=method=>({method,session:view().session,previewRequestId:view().preview?.request});
  const post=(actor,amount,reason,extra={})=>method('command',{id:'submitClaim',actor,input:{reason,amount,...extra}});
  const query=(id,actor)=>method('query',{id,actor}).rows;
  return { projectDir,file,view,method,change,action,post,query,queue,calls,
    frame:()=>trial.frame(view().session)[0], service:()=>trial,
    restart(){trial.close();trial=createKernelTrial(projectDir,options);} };
}

async function setupExpenseHttp(t) {
  let app;
  t.after(async()=>app?.close());
  const dataRoot=dirname(tempFile(t));
  const {modelClient,calls,queue}=fixedExpenseModel();
  const {createApp}=await import('../../server/index.mjs');
  const options={dataRoot,loadEnv:false,newTrialBackend:'kernel',kernelAuthoring:'rdl',modelClient,
    modelName:'fixed-expense',enableTitleGeneration:false,localWorkspaceConfig:false,harnessConfig:{enabled:false}};
  async function start() { app=createApp(options); await app.listen(); }
  const api=async (suffix,body)=>{
    const response=await fetch(app.baseUrl+suffix,body && {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    return {status:response.status,data:await response.json()};
  };
  await start();
  const created=await api('/api/projects',{title:'隔离报销回放'});
  assert.equal(created.status,200);
  const project=created.data.project.id;
  installExpense(app.store.projectDir(project));
  const path=`/api/projects/${project}/requirement-space`;
  const view=async()=>{
    const result=await api(path+'/workbench');
    assert.equal(result.status,200);
    return result.data.kernel;
  };
  const turns=async()=>{
    const result=await api(path+'/conversation');
    assert.equal(result.status,200);
    return result.data.turns;
  };
  const context=async()=>{
    const {session,preview,working}=await view();
    return {session,base:working,previewRequestId:preview?.request};
  };
  const change=async (requestId,text,extra)=>api(path+'/conversation',{...await context(),requestId,text,...extra});
  const action=async (method,extra)=>api(path+'/kernel',{...await context(),method,...extra});
  const exportWork=async()=>{
    const {working}=await view();
    return action('export',{confirmed:true,number:working.revision,hash:working.hash});
  };
  return {view,turns,change,action,exportWork,context,calls,queue,
    async restart(){await app.close(); await start();}};
}

const style={feedback:'appearance'};
const card={decisions:[{text:'负责人自己的单由谁处理？',options:[words.answer,'允许自审'],reason:'由另一人处理可分开提交与审批。'}]};
const thresholdHtml = threshold => withNote(layout).replaceAll('200 元',`${threshold} 元`);
function queueBusiness(p, settings, text, html, answer, controls={}) {
  const contract=candidate(settings,text,answer);
  const report=replay(contract,contract.scenarios,{now});
  assert.deepEqual(report.scenarios.filter(s=>!s.passed).map(s=>({id:s.id,failed:s.steps.filter(step=>!step.passed)})),[]);
  p.queue.push(contract,data=>{
    const expected=proof(settings,answer ?? text)(data);
    if (controls.expense !== false && (settings.future || settings.byManager || settings.publicReads)) {
      expected.scenarios.push(archivedExpenseControl(settings,data,text));
    }
    if (controls.visibility !== false && (settings.future || settings.publicReads)) {
      expected.scenarios.push(archivedVisibilityControl(settings,data,text));
    }
    return expected;
  }, html);
}

function queueUnverifiedChange(target, settings, text, answer) {
  const contract=candidate(settings,text,answer);
  target.queue.push(contract,data=>{
    const plan=proof(settings,answer ?? text)(data);
    plan.scenarios[0].steps[0].expect=denied('ROLE','submitClaim');
    return plan;
  },'{invalid revision');
}

function assertHttpError(result, error) {
  assert.equal(result.status,409,JSON.stringify(result.data));
  assert.equal(result.data.error,error);
}

function replyTo(card) {
  return {intent:'confirm-feedback',feedbackRequestId:card.requestId,questionnaireHash:card.questionnaireHash,
    answers:[{questionId:card.questions[0].id,text:words.answer}]};
}

test('three sentences on archived expense V1 can adopt a single net appearance',async t=>{
  const p=setup(t);
  const first=p.post('colleague-1',300,'原先待批');
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  assert.equal(p.view().preview.stepCount,1);
  assert.equal(p.post('colleague-1',100,'只在副本').status,'ok');
  const stale=p.action('adopt');
  queueBusiness(p,{memo:true},words.note,withNote(layout));
  await p.change('note',words.note);
  assert.equal(p.calls.at(-1).data.previousHtml,layout);
  assert.equal(p.calls.at(-1).data.request,words.note);
  assert.equal(p.view().preview.stepCount,2);
  assert.equal(p.query('myClaims','colleague-1')[1].reason,'只在副本');
  assert.equal(p.query('myClaims','colleague-1')[1].memo,null);
  assert.throws(()=>p.service().action(stale),{code:'STALE_BASE'});
  p.restart();
  assert.equal(p.view().preview.request,'note');
  assert.equal(p.query('myClaims','colleague-1').length,2);
  assert.equal(p.post('colleague-2',105,'有预览备注',{memo:'临时备注'}).status,'ok');
  queueBusiness(p,{},words.remove,layout);
  const removal=await p.change('remove',words.remove);
  assert.equal(p.calls.at(-1).data.previousHtml,withNote(layout));
  assert.equal(p.calls.at(-1).data.request,words.remove);
  assert.equal(p.view().preview.stepCount,3);
  assert.equal(p.view().preview.presentationOnly,true);
  assert.deepEqual(removal.result.verification,p.view().preview.verification);
  assert.deepEqual(p.view().preview.changes,[]);
  assert.ok(p.view().preview.trialConflict);
  assert.equal(p.view().preview.contract.entities[0].fields.some(f=>f.id==='memo'),false);
  p.method('adopt',{previewRequestId:'remove'});
  assert.equal(p.view().current.number,1);
  assert.deepEqual(p.view().current.appearances,['remove']);
  assert.deepEqual(p.view().current.contract,original);
  assert.deepEqual(p.query('pendingApprovals','manager-1').map(r=>r._id),[first.id]);
  assert.deepEqual(p.query('myClaims','colleague-2'),[]);
  assert.match(p.frame(),/#amount\{font-size:2rem\}/u);
  assert.equal(p.queue.length,0);
});

test('local preservation requests bounded independent evidence and keeps an unresolved change blocked',async t=>{
  const p=setup(t);
  queueBusiness(p,{future:true,limit:500},words.larger,thresholdHtml(500),undefined,
    {expense:false,visibility:false});
  p.queue.splice(2,0,data=>{
    assert.ok(data.previousControls?.length);
    assert.doesNotMatch(JSON.stringify(data),/"(?:actual|expected|expect|guard|effects)"/u);
    return {unresolved:'The independent reviewer cannot establish this result.'};
  });
  await assert.rejects(p.change('unresolved-local',words.larger),error=>{
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.equal(error.diagnostic?.recovery,'PRESERVATION_OUTCOME_UNRESOLVED');
    return true;
  });
  assert.equal(p.calls.filter(call=>call.data.previousControls).length,1);
  assert.equal(p.view().current.number,1);
  assert.equal(p.view().preview,undefined);
});

test('candidate self-check without the archived control still blocks the threshold change',async t=>{
  const p=setup(t), settings={future:true,limit:500};
  p.queue.push(candidate(settings,words.larger),proof(settings,words.larger),thresholdHtml(500));
  await assert.rejects(p.change('candidate-only',words.larger),error=>{
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.equal(error.diagnostic?.reason,'OUTCOME_EVIDENCE_MISSING');
    assert.equal(error.diagnostic?.rule,'over_limit_first_approval');
    assert.equal(error.diagnostic?.step,3);
    return true;
  });
  assert.equal(p.view().preview,undefined);
  assert.equal(p.view().current.number,1);
});

test('an amount-equivalent but differently keyed control cannot replace 培训/201 evidence',async t=>{
  const p=setup(t), settings={future:true,limit:500};
  p.queue.push(candidate(settings,words.larger),data=>{
    const control=archivedExpenseControl(settings,data,words.larger);
    for (const step of control.steps) {
      if (step.input?.amount===201) step.input.amount=202;
      if (step.expect?.rows) step.expect.rows=step.expect.rows.map(row=>
        row.amount===201 ? {...row,amount:202} : row);
    }
    return {scenarios:[control]};
  },thresholdHtml(500));
  await assert.rejects(p.change('wrong-record',words.larger),error=>{
    assert.equal(error.code,'BUSINESS_REGRESSION');
    assert.ok(['over_limit_first_approval','invariants.withinLimitApproved'].includes(error.diagnostic?.rule));
    assert.ok(['OUTCOME_EVIDENCE_MISSING','RULE_REMOVED'].includes(error.diagnostic?.reason));
    return true;
  });
  assert.equal(p.view().preview,undefined);
});

test('local preservation can replay a source-supported focal query before making a preview',async t=>{
  const baseline=structuredClone(original);
  const control=baseline.scenarios.find(scene=>scene.id==='own_and_pending_visibility');
  baseline.scenarios=[{...control,steps:control.steps.slice(0,4)}];
  const p=setup(t,baseline);
  queueBusiness(p,{future:true,limit:500},words.larger,originalHtml,undefined,
    {expense:false,visibility:false});
  p.queue.splice(2,0,data=>({changes:[{rowId:2,field:'status',value:'approved',
    source:data.sources.findLast(item=>item.text===words.larger).id,quote:words.larger}]}));
  const turn=await p.change('local-supported',words.larger);
  assert.ok(turn.result.preservation.replaced.some(item=>item.scenario===control.id && item.step===4));
  assert.equal(p.view().preview.request,'local-supported');
  assert.equal(p.view().current.number,1);
  assert.equal(p.calls.filter(call=>call.data.previousControls).length,1);
});

test('stopping a local preservation review cannot install its late result',async t=>{
  const baseline=structuredClone(original);
  const control=baseline.scenarios.find(scene=>scene.id==='own_and_pending_visibility');
  baseline.scenarios=[{...control,steps:control.steps.slice(0,4)}];
  const p=setup(t,baseline),started=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(()=>release.resolve());
  queueBusiness(p,{future:true,limit:500},words.larger,originalHtml,undefined,
    {expense:false,visibility:false});
  p.queue.splice(2,0,async data=>{
    started.resolve(); await release.promise;
    return {changes:[{rowId:2,field:'status',value:'approved',
      source:data.sources.findLast(item=>item.text===words.larger).id,quote:words.larger}]};
  });
  const {session,working}=p.view();
  const requestScope={session,working,actor:'colleague-1',previewRequestId:null};
  const pending=p.service().submit({requestId:'stop-local-review',text:words.larger,
    session,actor:requestScope.actor,requestScope});
  await Promise.race([started.promise,pending.then(()=>{throw Error('Expected pending independent review');})]);
  p.service().stopRequest('stop-local-review',requestScope);
  await assert.rejects(pending,{code:'REQUEST_STOPPED'});
  release.resolve();
  assert.equal(p.view().current.number,1);
  assert.equal(p.view().preview,undefined);
});

test('the eight-round expense replay preserves the archived contract boundaries and historical records',async t=>{
  const p=setup(t);
  const {id:small}=p.post('colleague-1',200,'旧 200');
  const {id:old}=p.post('colleague-1',300,'旧 300');
  const {id:other}=p.post('colleague-2',241,'同事乙');
  const row=(actor,id)=>p.query('myClaims',actor).find(r=>r._id===id);
  const canApprove=(actor,id)=>p.query('pendingApprovals',actor).some(r=>r._id===id);
  const adopt=()=>p.method('adopt',{previewRequestId:p.view().preview.request});
  const approveRow=(actor,id)=>p.method('command',{id:'approveClaim',actor,input:{claimId:id}});
  assert.equal(row('colleague-1',small).status,'approved');
  assert.equal(row('colleague-1',old).status,'pending');
  assert.equal(row('colleague-2',old),undefined);
  assert.equal(canApprove('manager-1',small),false);
  assert.equal(canApprove('manager-2',old),true);

  // 1. A layout-only adoption still uses V1.
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  adopt();
  assert.equal(p.view().current.number,1);
  assert.equal(row('colleague-1',old).status,'pending');
  assert.deepEqual(p.view().current.contract,original);

  // 2. The next page receives the adopted layout and existing rows get NULL.
  queueBusiness(p,{memo:true},words.note,withNote(layout));
  await p.change('note',words.note);
  assert.equal(p.calls.at(-1).data.previousHtml,layout);
  assert.equal(row('colleague-1',old).memo,null);
  assert.equal(row('colleague-2',old),undefined);
  adopt();
  assert.equal(p.view().current.number,2);

  // 3. Check both old and new 300 before and after adoption.
  const raised={memo:true,future:true,limit:500};
  queueBusiness(p,raised,words.larger,thresholdHtml(500));
  const raising=await p.change('raise',words.larger);
  assert.equal(p.calls.at(-1).data.previousHtml,withNote(layout));
  assert.ok(raising.result.preservation.held>0);
  assert.ok(raising.result.preservation.replaced.length>0);
  for (const amount of [200,201,300,500,501]) {
    const made=p.post('colleague-1',amount,`试填 ${amount}`);
    assert.equal(made.status,'ok');
    assert.equal(row('colleague-1',made.id).status,amount<=500 ? 'approved' : 'pending');
  }
  assert.equal(canApprove('manager-1',old),true);
  assert.equal(approveRow('manager-1',old).status,'ok');
  adopt();
  assert.equal(row('colleague-1',old).status,'pending');
  assert.equal(canApprove('manager-2',old),true);
  const {id:new300}=p.post('colleague-1',300,'新 300',{memo:'保留备注'});
  assert.equal(row('colleague-1',new300).status,'approved');
  assert.equal(row('colleague-1',new300).memo,'保留备注');
  assert.equal(p.view().current.number,3);

  // 4. A question uses current facts and produces neither a version nor a page (contextUsage meters the Q&A turn).
  const { contextUsage: _beforeQ, ...beforeQuestion } = p.view();
  p.queue.push({feedback:'answer',reply:'同事只能看到本人提交的单子。'});
  assert.equal((await p.change('ask',words.question)).status,'answered');
  const { contextUsage: _afterQ, ...afterQuestion } = p.view();
  assert.deepEqual(afterQuestion,beforeQuestion);
  assert.equal(row('colleague-2',new300),undefined);
  assert.equal(row('colleague-1',other),undefined);

  // 5. Change only the conflicting manager decision, then check both people.
  p.queue.push(card);
  const pendingCard=(await p.change('manager-question',words.supervisor)).result.clarification;
  const manager={...raised,byManager:true};
  queueBusiness(p,manager,words.supervisor,thresholdHtml(500),words.answer);
  await p.change('manager-answer','',replyTo(pendingCard));
  adopt();
  const {id:self}=p.post('manager-1',501,'负责人本人');
  assert.equal(row('manager-1',self).status,'pending');
  assert.equal(row('manager-2',self),undefined);
  assert.equal(approveRow('manager-1',self).code,'GUARD');
  assert.equal(row('manager-1',self).status,'pending');
  assert.equal(approveRow('manager-2',self).status,'ok');
  assert.equal(row('manager-1',self).status,'approved');
  assert.equal(p.view().current.number,4);

  // 6. An agreed broad read can be tried and abandoned without leaking trial data.
  const publicPage=thresholdHtml(500).replace('我的报销','全部报销');
  queueBusiness(p,{...manager,publicReads:true},words.public,publicPage);
  await p.change('visibility',words.public);
  assert.ok(p.view().preview.visibility.some(effect=>effect.added.includes(old)));
  assert.equal(row('colleague-2',old).reason,'旧 300');
  const {id:onlyPreview}=p.post('colleague-2',480,'不会进入工作库');
  const oldWindow=p.action('adopt');
  p.method('discard',{previewRequestId:'visibility'});
  assert.equal(p.view().current.number,4);
  assert.equal(row('colleague-2',onlyPreview),undefined);
  assert.equal(row('colleague-2',old),undefined);

  // 7. Reverse the future boundary, then race two real SQLite connections.
  queueBusiness(p,{...manager,limit:200},words.smaller,thresholdHtml(200));
  await p.change('lower',words.smaller);
  adopt();
  const {id:passes}=p.post('colleague-1',200,'新 200');
  const {id:waits}=p.post('colleague-1',201,'新 201');
  assert.equal(row('colleague-1',passes).status,'approved');
  assert.equal(row('colleague-1',waits).status,'pending');
  assert.equal(row('colleague-1',new300).status,'approved');
  assert.equal(row('colleague-1',new300).memo,'保留备注');
  const own2=p.post('manager-1',501,'仍不能自审').id;
  assert.equal(approveRow('manager-1',own2).code,'GUARD');
  const worker = `import {openKernel} from ${JSON.stringify(new URL('../runtime/runtime.mjs',import.meta.url).href)};
    import {version} from ${JSON.stringify(new URL('../gen/change.mjs',import.meta.url).href)};
    const [filename,id,target]=process.argv.slice(1);
    using kernel=openKernel(version(filename).contract,{filename});
    console.log(JSON.stringify(kernel.command('approveClaim',{id,roles:['manager']},{claimId:Number(target)})));`;
  const run=promisify(execFile);
  const outcomes=await Promise.all(['manager-1','manager-2'].map(actor=>run(process.execPath,
    ['--input-type=module','-e',worker,p.file,actor,String(waits)]).then(result=>JSON.parse(result.stdout))));
  assert.equal(outcomes.filter(result=>result.status==='ok').length,1);
  assert.equal(outcomes.find(result=>result.status!=='ok').code,'TARGET');
  assert.equal(row('colleague-1',waits).status,'approved');

  // 8. A stale window cannot adopt. Restart restores the same accepted facts.
  assert.throws(()=>p.service().action(oldWindow),{code:'STALE_BASE'});
  const callsBeforeReview=p.calls.length;
  p.restart();
  assert.equal(p.view().current.number,5);
  assert.equal(p.view().history.length,4);
  assert.equal(version(p.file,1).contract.queries[0].roles.includes('manager'),false);
  assert.equal(row('colleague-1',old).status,'pending');
  assert.equal(canApprove('manager-2',old),true);
  assert.equal(row('colleague-1',new300).status,'approved');
  assert.match(p.frame(),/#amount\{font-size:2rem\}/u);
  assert.equal(p.calls.length,callsBeforeReview);
  const unsupported=candidate({...manager,limit:200},words.gap);
  unsupported.gaps=[{text:'允许报销单导入附件',sources:['change']}];
  p.queue.push(unsupported);
  assert.equal((await p.change('gap',words.gap)).status,'blocked');
  p.queue.push(style,thresholdHtml(200).replace('<main>','<main class="alternate">'));
  await p.change('style-after-gap','把正文留出一点边距');
  adopt();
  p.restart();
  const {working,unimplemented}=p.view();
  assert.equal(unimplemented[0].requestId,'gap');
  assert.throws(()=>p.method('export',{number:working.revision,hash:working.hash,confirmed:true}),{code:'UNIMPLEMENTED_CHANGE'});
  assert.equal(p.view().current.request,'lower');
  p.method('withdrawUnimplemented',{requestId:'gap',confirmed:true});
  assert.deepEqual(p.view().unimplemented,[]);
  assert.equal(p.queue.length,0);
  t.diagnostic(`fixed replies=${p.calls.length}; approvals=${outcomes.map(result=>result.status).sort().join('/')}`);
});

test('clarification, a failed redraw and late requests leave the current preview usable',async t=>{
  const p=setup(t);
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  const selected=p.view().preview.contract.entities[0].id;
  const {id}=p.post('colleague-1',300,'继续试填');
  const reference=p.method('select',{entity:selected,id,actor:'colleague-1'});
  p.queue.push({feedback:'answer',reply:'仍然可以试填。'});
  assert.equal((await p.change('answer-in-preview','现在还能试填吗？')).status,'answered');
  assert.deepEqual(p.view().unimplemented,[]);
  p.queue.push(style,Object.assign(new Error('controlled offline reply'),{code:'network'}));
  await assert.rejects(p.change('failed','把颜色调暖一些',{reference}),{code:'VIEW_INTERRUPTED'});
  assert.equal(p.view().preview.request,'layout');
  assert.deepEqual(p.view().unimplemented,[]);
  assert.equal(p.query('myClaims','colleague-1')[0].reason,'继续试填');
  p.restart();
  const {resumeInput,canResumeView}=p.view();
  assert.equal(canResumeView,true);
  assert.equal(resumeInput.previewRequestId,'layout');
  assert.equal(resumeInput.reference.session,p.view().session);
  let release, entered;
  const drawing=new Promise(resolve=>{entered=resolve;});
  const response=new Promise(resolve=>{release=resolve;});
  p.queue.push(()=>{entered();return response;});
  const retry=p.change('retry',resumeInput.text,{...resumeInput,resumeView:true});
  await drawing;
  await assert.rejects(p.change('overlap','第二个并发提交'),{code:'BUSY'});
  assert.throws(()=>p.method('adopt',{previewRequestId:'layout'}),{code:'BUSY'});
  p.post('colleague-1',120,'重画时的试填');
  release(layout.replace('<main>','<main class="warm">'));
  assert.equal((await retry).result.resumedView,true);
  assert.equal(p.view().preview.request,'retry');
  assert.equal(p.query('myClaims','colleague-1').length,2);
  p.queue.push(card);
  const applying=(await p.change('card-in-preview',words.supervisor)).result.clarification;
  assert.equal(applying.previewRequestId,'retry');
  p.restart();
  const allowed={byManager:true};
  queueBusiness(p,allowed,words.supervisor,layout.replace('<main>','<main class="warm">'),words.answer);
  await p.change('answer-card-in-preview','',replyTo(applying));
  assert.equal(p.view().preview.stepCount,3);
  assert.equal(p.view().preview.parentRequestId,'retry');
  assert.equal(p.query('myClaims','colleague-1').length,2);
  p.method('undo',{previewRequestId:'answer-card-in-preview'});
  p.method('undo',{previewRequestId:'retry'});
  assert.equal(p.view().preview.stepCount,1);
  assert.equal(p.view().preview.request,'layout');
  assert.equal(p.query('myClaims','colleague-1').length,2);
  await assert.rejects(p.change('stale-card','',replyTo(applying)),{code:'STALE_CARD'});
  await assert.rejects(p.change('stale-draft','从旧草稿继续',{previewRequestId:'retry'}),{code:'STALE_BASE'});
  assert.throws(()=>p.method('discard',{previewRequestId:'retry'}),{code:'STALE_BASE'});
  p.method('undo',{previewRequestId:'layout'});
  assert.equal(p.view().preview,undefined);
  assert.deepEqual(p.query('myClaims','colleague-1'),[]);
  assert.equal(p.queue.length,0);
});

test('a fresh process restores the preview and the server remeasures after a concurrent work write',async t=>{
  const p=setup(t);
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  p.post('colleague-1',300,'进程重启后可读');
  const old=p.action('adopt');
  p.service().close();
  const worker=`import { createKernelTrial } from ${JSON.stringify(new URL('../../server/core/kernel-trial.mjs',import.meta.url).href)};
    const [, , projectDir, old] = process.argv;
    const trial=createKernelTrial(projectDir,{modelClient:null});
    try {
      const before=trial.view().kernel;
      const current={session:before.session,previewRequestId:before.preview.request};
      let stale;
      try { trial.action(JSON.parse(old)); } catch (error) { stale=error.code; }
      const read=trial.action({...current,method:'query',id:'myClaims',actor:'colleague-1'});
      console.log(JSON.stringify({before:before.preview.request, stale, read}));
    } finally { trial.close(); }`;
  const result=JSON.parse(execFileSync(process.execPath,['--input-type=module','-e',worker,'-',p.projectDir,JSON.stringify(old)],{encoding:'utf8'}));
  assert.equal(result.before,'layout');
  assert.equal(result.stale,'STALE_BASE');
  assert.equal(result.read.rows[0].reason,'进程重启后可读');
  p.restart();
  using writer=openKernel(original,{filename:p.file});
  assert.equal(writer.command('submitClaim',{id:'colleague-1',roles:['colleague']},{reason:'并行已采用库写入',amount:200}).status,'ok');
  const oldHead=p.view();
  assert.equal(oldHead.preview,undefined);
  assert.equal(oldHead.previewError,'STALE_BASE');
  assert.equal(oldHead.canPreview,true);
  p.method('preview');
  assert.equal(p.view().preview.request,'layout');
  assert.equal(p.view().preview.stepCount,1);
  const work=p.method('query',{id:'myClaims',actor:'colleague-1'});
  assert.deepEqual(work.rows.map(row=>row.reason),['并行已采用库写入']);
  assert.equal(p.calls.length,2);
});

test('the Studio HTTP route accepts a preview request, rejects an expired one, and restores undo after restart',async t=>{
  const p=await setupExpenseHttp(t);
  const changed=layout.replace('<main>','<main class="new-look">');
  p.queue.push(style,layout,style,changed);
  assert.equal((await p.change('one',words.layout)).status,200);
  const originalContext=await p.context();
  assert.equal((await p.change('two','调整版面样式')).status,200);
  assertHttpError(await p.action('adopt',originalContext),'STALE_BASE');
  assert.deepEqual((await p.view()).unimplemented,[]);
  await p.restart();
  assert.equal((await p.view()).preview.stepCount,2);
  const result=await p.action('undo',{previewRequestId:'two'});
  assert.equal(result.status,200);
  assert.equal(result.data.kernel.preview.request,'one');
  assert.equal(result.data.kernel.preview.canUndo,true);
  assert.equal(p.queue.length,0);
});

test('HTTP keeps an unverified change as a durable delivery block until exact retry or explicit withdrawal',async t=>{
  const p=await setupExpenseHttp(t);
  const { note, future } = JSON.parse(readFileSync(new URL('requests.json', expenseFixture), 'utf8'));
  const pendingIds=async()=> (await p.view()).unimplemented.map(item=>item.requestId);
  const submit=(request, extra)=>p.change(request.requestId,request.text,extra);
  const addClaim=(reason)=>p.action('command',{actor:'colleague-1',id:'submitClaim',input:{reason,amount:300}});
  const history=async()=> (await p.action('query',{actor:'colleague-1',id:'myClaims'})).data.rows;
  assert.equal((await addClaim('旧 300')).data.status,'ok');

  p.queue.push(style,layout);
  assert.equal((await p.change(note.previewRequestId,words.layout)).status,200);
  assert.equal((await addClaim('上稿试填')).data.status,'ok');
  const before=await p.view(), oldContext=await p.context();

  queueUnverifiedChange(p,{memo:true},note.text);
  assertHttpError(await submit(note),'UNVERIFIED_CHANGE');
  const {unimplemented,contextUsage:_afterCtx,...after}=await p.view();
  const {unimplemented:empty,contextUsage:_beforeCtx,...beforeFailure}=before;
  assert.deepEqual(after,beforeFailure);
  assert.deepEqual(empty,[]);
  assert.deepEqual(unimplemented.map(item=>[item.requestId,item.quotes]),[[note.requestId,[note.text]]]);
  assert.deepEqual((await history()).map(row=>row.reason),['旧 300','上稿试填']);
  assert.equal((await p.action('adopt')).status,200);
  assert.deepEqual((await history()).map(row=>row.reason),['旧 300']);
  assertHttpError(await p.exportWork(),'UNIMPLEMENTED_CHANGE');

  const settings={future:true,limit:500}, page=layout.replaceAll('200 元','500 元');
  queueUnverifiedChange(p,settings,future.text);
  assertHttpError(await submit(future),'UNVERIFIED_CHANGE');
  assert.deepEqual(await pendingIds(),[note.requestId,future.requestId]);
  const failedTurns=(await p.turns()).filter(turn=>turn.status==='blocked');
  assert.deepEqual(failedTurns.map(turn=>[turn.requestId,turn.text]),[[note.requestId,note.text],[future.requestId,future.text]]);
  assertHttpError(await p.exportWork(),'UNIMPLEMENTED_CHANGE');
  assertHttpError(await p.change('stale-future','过期请求',oldContext),'STALE_BASE');
  assert.deepEqual(await pendingIds(),[note.requestId,future.requestId]);

  await p.restart();
  assert.deepEqual(await pendingIds(),[note.requestId,future.requestId]);
  assertHttpError(await p.exportWork(),'UNIMPLEMENTED_CHANGE');
  const dropNote={requestId:note.requestId,confirmed:true};
  assertHttpError(await p.action('withdrawUnimplemented',{...dropNote,confirmed:false}),'WITHDRAW_CONFIRMATION');
  assert.equal((await p.action('withdrawUnimplemented',dropNote)).status,200);
  const calls=p.calls.length;
  assertHttpError(await submit(note,oldContext),'UNVERIFIED_CHANGE');
  assertHttpError(await submit(future),'UNVERIFIED_CHANGE');
  assert.equal(p.calls.length,calls);
  assert.deepEqual(await pendingIds(),[future.requestId]);
  assert.deepEqual((await p.turns()).filter(turn=>turn.status==='blocked'),failedTurns);

  p.queue.push(style,layout.replace('<main>','<main class="unrelated">'));
  assert.equal((await p.change('unrelated-style','把按钮颜色调暖一些')).status,200);
  assert.equal((await p.action('adopt')).status,200);
  assert.deepEqual(await pendingIds(),[future.requestId]);
  assertHttpError(await p.exportWork(),'UNIMPLEMENTED_CHANGE');

  // The retry includes the exact archived c1/m1/m2 + 培训/201 control. A
  // different set of records or an amount-equivalent claim cannot establish
  // the old call's changed result.
  queueBusiness(p,settings,future.text,page);
  const retried = await p.change('expense-live-future-retry',future.text);
  assert.equal(retried.status,200,JSON.stringify(retried.data));
  assert.deepEqual(await pendingIds(),[future.requestId]);
  assert.equal((await p.action('discard')).status,200);
  assertHttpError(await p.exportWork(),'UNIMPLEMENTED_CHANGE');
  assert.equal((await p.action('preview')).status,200);
  assert.equal((await p.action('adopt')).status,200);
  assert.deepEqual(await pendingIds(),[]);
  assert.equal((await addClaim('新 300')).data.status,'ok');
  assert.deepEqual((await history()).map(row=>[row.reason,row.status]),[['旧 300','pending'],['新 300','approved']]);
  const exported=await p.exportWork();
  assert.equal(exported.status,200,JSON.stringify(exported.data));
  assert.equal(exported.data.number,2);
  assert.equal(exported.data.deliveryEvidence.acceptance.basis,'traceable_expectations');
  assert.equal(exported.data.deliveryEvidence.acceptance.independence,'unknown');
  assert.equal(exported.data.deliveryEvidence.acceptance.executions,1);
  assert.equal(exported.data.deliveryEvidence.acceptance.expectationScenarios,2);
  assert.equal(exported.data.deliveryEvidence.acceptance.sameSourceScenarios,7);
  // Both independently authored controls are traceable; no changed scenario
  // is accepted solely through an untraceable legacy expectation.
  assert.equal(exported.data.deliveryEvidence.acceptance.legacyUntraceableScenarios ?? 0,0);
  assert.equal(p.queue.length,0);
});

test('unverified resolution uses the exact retry source and ignores a near-duplicate request',async t=>{
  const p=setup(t);
  queueUnverifiedChange(p,{future:true,limit:500},words.larger);
  await assert.rejects(p.change('failed-threshold',words.larger),{code:'UNVERIFIED_CHANGE'});
  assert.equal(p.view().unimplemented[0].requestId,'failed-threshold');
  const near=`${words.larger}。`;
  queueBusiness(p,{memo:true},near,withNote(layout));
  await p.change('near-threshold',near);
  p.method('adopt',{previewRequestId:'near-threshold'});
  assert.deepEqual(p.view().unimplemented.map(item=>item.requestId),['failed-threshold']);
  const before=p.service().turns().length;
  await assert.rejects(p.change('failed-threshold',words.larger),{code:'UNVERIFIED_CHANGE'});
  assert.equal(p.service().turns().length,before);
  queueBusiness(p,{memo:true,future:true,limit:500},words.larger,thresholdHtml(500));
  await p.change('exact-threshold',words.larger);
  assert.equal(p.view().unimplemented.length,1);
  p.method('adopt',{previewRequestId:'exact-threshold'});
  assert.deepEqual(p.view().unimplemented,[]);
});

test('a failed preview answer leaves the card and session usable and only the same confirmed answer can settle it',async t=>{
  const p=setup(t);
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  queueUnverifiedChange(p,{byManager:true},words.supervisor);
  await assert.rejects(p.change('failed-before-card',words.supervisor),{code:'UNVERIFIED_CHANGE'});
  p.queue.push(card);
  const ask=(await p.change('policy-card',words.supervisor)).result.clarification;
  const answer=replyTo(ask);
  const before=p.view();
  queueUnverifiedChange(p,{byManager:true},words.supervisor,words.answer);
  await assert.rejects(p.change('failed-answer','',answer),{code:'UNVERIFIED_CHANGE'});
  const failed=p.service().turns().at(-1);
  assert.deepEqual(failed.answers,answer.answers);
  assert.equal(failed.feedbackRequestId,ask.requestId);
  assert.deepEqual(failed.result.unimplemented.quotes,[words.supervisor,words.answer]);
  assert.equal(p.view().session,before.session);
  assert.deepEqual(p.view().preview,before.preview);
  assert.equal(currentCard(p.service().turns(),p.view()).requestId,ask.requestId);
  const alternateText='负责人可以提交，只能由另一负责人处理。';
  const alternate={...answer,answers:[{questionId:answer.answers[0].questionId,text:alternateText}]};
  queueUnverifiedChange(p,{byManager:true},words.supervisor,alternateText);
  await assert.rejects(p.change('failed-alternate','',alternate),{code:'UNVERIFIED_CHANGE'});
  p.restart();
  assert.notEqual(p.view().session,before.session);
  assert.equal(p.view().preview.request,before.preview.request);
  assert.equal(currentCard(p.service().turns(),p.view()).requestId,ask.requestId);
  await assert.rejects(p.change('bad-confirm','',{...answer,questionnaireHash:'expired'}),{code:'STALE_CARD'});
  const issues=()=>p.view().unimplemented.map(item=>item.requestId);
  const open=['failed-before-card','failed-answer','failed-alternate'];
  assert.deepEqual(issues(),open);

  queueBusiness(p,{byManager:true},words.supervisor,layout,words.answer);
  await p.change('retried-answer','',answer);
  assert.deepEqual(issues(),open);
  p.method('adopt',{previewRequestId:'retried-answer'});
  assert.deepEqual(issues(),['failed-alternate']);
  assert.equal(p.queue.length,0);
});

test('question and transport failures do not turn into pending changes',async t=>{
  const p=setup(t);
  p.queue.push({feedback:'answer',reply:'旧 300 元仍等负责人处理。'});
  const question=await p.change('question','旧 300 元怎么办？',{intent:'question'});
  assert.equal(question.status,'answered');
  queueUnverifiedChange(p,{future:true,limit:500},words.larger);
  await assert.rejects(p.change('misclassified-question',words.larger,{intent:'question'}),{code:'QUESTION_UNANSWERED'});
  p.queue.push(new Error('controlled transport outage'));
  await assert.rejects(p.change('offline',words.larger),{code:'MODEL_ERROR'});
  assert.deepEqual(p.view().unimplemented,[]);
  assert.deepEqual(p.service().turns().map(turn=>turn.requestId),['question']);
  assert.equal(p.queue.length,0);
});

test('the same text addressed to different records cannot settle an unverified change',async t=>{
  const p=setup(t), actor='colleague-1';
  const {id:first}=p.post(actor,200,'第一笔');
  const {id:second}=p.post(actor,200,'第二笔');
  const select=id=>p.method('select',{ actor, id, entity:'claim', read:{query:'myClaims',input:{}} });
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  for (const [requestId,id] of [['failed-first',first],['failed-second',second],['repeated-first',first]]) {
    queueUnverifiedChange(p,{memo:true},words.note);
    await assert.rejects(p.change(requestId,words.note,{reference:select(id)}),{code:'UNVERIFIED_CHANGE'});
  }
  p.method('adopt',{previewRequestId:'layout'});
  const keys=()=>p.view().unimplemented.map(item=>item.requestId);
  assert.deepEqual(keys(),['failed-first','failed-second']);
  p.restart();
  queueBusiness(p,{memo:true},words.note,withNote(layout));
  await p.change('retry-first',words.note,{reference:select(first)});
  assert.deepEqual(keys(),['failed-first','failed-second']);
  p.queue.push(style,withNote(layout).replace('<main>','<main class="compacted">'));
  await p.change('further-style','把表单间距稍作调整。');
  p.method('discard',{previewRequestId:'further-style'});
  p.method('preview');
  p.method('adopt',{previewRequestId:'further-style'});
  assert.deepEqual(keys(),['failed-second']);
  assert.equal(p.service().turns().find(turn=>turn.requestId==='repeated-first').status,'blocked');
  assert.equal(p.queue.length,0);
});

test('an independently unrequested read expansion is rejected before it can replace a draft',async t=>{
  const p=setup(t);
  p.queue.push(style,layout);
  await p.change('layout',words.layout);
  const unauthorized=candidate({memo:true},words.note);
  unauthorized.queries[0].where=true;
  // The author drops both old tests and the second identity. Regenerate the
  // independent fixture without giving it any approval to broaden access.
  unauthorized.scenarios=unauthorized.scenarios.filter(s=>s.id==='invalidAmount');
  const narrow=data=>({scenarios:proof({memo:true},words.note)(data).scenarios.filter(s=>s.id==='invalidAmount' || s.id==='historicalPending')});
  p.queue.push(unauthorized,narrow);
  await assert.rejects(p.change('permission-drift',words.note),{code:'BUSINESS_REGRESSION'});
  assert.equal(p.view().preview.request,'layout');
  assert.deepEqual(p.view().preview.contract,original);
  assert.equal(p.queue.length,0);
});

test('a resolved request stays outstanding until the evidence is adopted',async t=>{
  const p=setup(t);
  const blocked=candidate({},words.supervisor);
  blocked.gaps=[{text:words.supervisor,sources:['change']}];
  p.queue.push(blocked);
  assert.equal((await p.change('missing',words.supervisor)).status,'blocked');
  const finished=`${words.supervisor}。${words.answer}`;
  queueBusiness(p,{byManager:true},finished,layout);
  await p.change('done',finished);
  assert.deepEqual(p.view().unimplemented.map(item=>item.requestId),['missing']);
  p.method('discard',{previewRequestId:'done'});
  assert.equal(p.view().unimplemented.length,1);
  p.restart();
  p.method('preview');
  p.method('adopt',{previewRequestId:'done'});
  assert.deepEqual(p.view().unimplemented,[]);
  assert.equal(p.service().turns().find(turn=>turn.requestId==='missing').status,'blocked');
  assert.equal(p.queue.length,0);
});

test('a late reply from another service instance cannot replace the newer preview journal',async t=>{
  const p=setup(t);
  const revision=Promise.withResolvers(), delayedResult=Promise.withResolvers();
  queueUnverifiedChange(p,{memo:true},words.note);
  const invalid=p.queue.pop();
  p.queue.push(()=>{ revision.resolve(); return delayedResult.promise; });
  const delayed=p.change('delayed',words.note);
  await revision.promise;
  const newer=layout.replace('<main>','<main class="fresh">');
  const replies=[style,newer];
  const sibling=createKernelTrial(p.projectDir,{modelClient:{async chat(){
    const next=replies.shift();
    return {content:typeof next==='string' ? next : JSON.stringify(next),usage:{total_tokens:8}};
  }},inspect:async()=>({controls:[]})});
  try {
    await sibling.submit({requestId:'newer',text:'调整布局',session:sibling.view().kernel.session});
  } finally { sibling.close(); delayedResult.resolve(invalid); }
  await assert.rejects(delayed,{code:'STALE_BASE'});
  assert.equal(p.view().preview.request,'newer');
  assert.match(p.frame(),/class="fresh"/u);
  assert.equal(p.service().turns().some(turn=>turn.requestId==='delayed'),false);
  assert.deepEqual(p.view().unimplemented,[]);
});
