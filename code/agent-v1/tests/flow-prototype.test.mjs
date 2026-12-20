import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileFlow} from '../server/core/flow-draft.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const exchange={title:'同伴反馈',subject:'反馈',summary:'选一位同伴发反馈，双方可以来回补充。',layout:'thread',address:'person',
  roles:[{name:'同伴',people:['林一','程二','赵三']}],submit:'发送',fields:[{label:'反馈内容',kind:'longText'}]};
const dispatch={title:'送样',subject:'样品',summary:'交给指定检测员，接收后检测。',layout:'inbox',address:'person',
  roles:[{name:'送检人'},{name:'检测员',people:['孔明','孔明']}],submit:'送检',fields:[{label:'样品名',kind:'text'}],
  start:'待接收',steps:[{action:'接收',state:'已接收'},{action:'完成检测',state:'已检测'}]};
const reserve={title:'选席',subject:'座位申请',summary:'观众申请座位，主持人确认。',layout:'board',address:'team',
  roles:[{name:'观众'},{name:'主持人'}],submit:'申请',fields:[{label:'座位',kind:'choice',options:['东','西']},{label:'场次',kind:'text'}],
  start:'待确认',steps:[{action:'确认',state:'已确认'}],uniqueOn:['座位','场次']};
function compile(plan,edit=()=>{}){
  const {draft}=compileFlow(plan.summary,plan);edit(draft);
  const check=validateDraft(draft,{inputText:plan.summary});assert.ok(check.valid,JSON.stringify(check.diagnostics?.slice(0,2)));
  const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0]?.id});
  assert.ok(gate.ok,JSON.stringify(gate.diagnostics.slice(0,2)));return space;
}
function setup(t,plan,edit){
  const space=compile(plan,edit),dir=createTempDir('flow-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir),rows=()=>read().surface.rows;
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body})};
  const role=(i,participant=1)=>op({kind:'role',roleId:read().roles[i].id,participant});
  const who=(i,n)=>read().surface.people.find(p=>p.roleId===read().roles[i].id&&p.number===n).id;
  function run(name,values,expected='allowed'){
    const before=read();const result=op({kind:'command',actionId:'action.interaction.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
    assert.equal(result.last.status,expected,JSON.stringify(result.last));if(expected==='denied')assert.equal(result.worldHash,before.worldHash);return result;
  }
  return {dir,read,rows,role,who,run};
}
test('direct exchange reads only both sides, accepts arbitrary text, survives reopening and excludes a third participant',t=>{
  const {read,rows,who,role,run}=setup(t,exchange);const a=who(0,1),b=who(0,2),c=who(0,3),f1='独立内容 '+randomUUID();
  assert.equal(read().flowCheck.status,'passed');assert.equal(rows().length,0);
  run('create',{id:'x',target:b,f1});run('create',{id:'y',target:c,f1:'单独给丙'});
  role(0,2);assert.deepEqual(rows().map(r=>[r.id,r.author,r.target,r.f1]),[['x',a,b,f1]]);
  run('create',{id:'z',target:a,f1:'收到'});role(0,1);assert.equal(rows().find(r=>r.author===b).f1,'收到');
  role(0,3);assert.deepEqual(rows().map(r=>r.id),['y']);
  for(const target of [c,'missing'])run('create',{id:'w',target,f1:'无效'},'denied');
  run('create',{id:'w',target:a,f1:'   '},'denied');
});
test('named handoff uses identity despite duplicate names, rejects repeat and out of turn operations',t=>{
  const {read,rows,who,role,run}=setup(t,dispatch);const target=who(1,2);assert.equal(read().flowCheck.status,'passed');
  run('create',{id:'x',target,f1:'样品一'});role(1,1);assert.equal(rows().length,0);run('move1',{id:'x'},'denied');
  role(1,2);assert.equal(rows().length,1);run('move2',{id:'x'},'denied');run('move1',{id:'x'});run('move1',{id:'x'},'denied');
  role(0);assert.equal(rows()[0].state,'已接收');role(0,2);assert.equal(rows().length,0);role(1,2);run('move2',{id:'x'});assert.equal(rows()[0].state,'已检测');
});
test('one decision per selected tuple, conflict does not change world and independent tuples proceed',t=>{
  const {read,rows,role,run}=setup(t,reserve);assert.equal(read().flowCheck.status,'passed');
  run('create',{id:'x',f1:'东',f2:'上午'});role(0,2);run('create',{id:'y',f1:'东',f2:'上午'});run('create',{id:'z',f1:'西',f2:'上午'});
  run('create',{id:'bad',f1:'南',f2:'上午'},'denied');role(1);assert.equal(rows().length,3);
  run('move1',{id:'x'});
  assert.ok(!run('move1',{id:'x'},'denied').last.reasonCodes.includes('FLOW_DECISION_TAKEN'));
  assert.ok(run('move1',{id:'y'},'denied').last.reasonCodes.includes('FLOW_DECISION_TAKEN'));
  run('move1',{id:'z'});role(0,2);
  assert.deepEqual(rows().map(r=>[r.id,r.state]),[['y','待确认'],['z','已确认']]);role(0);assert.equal(rows()[0].state,'已确认');
});

test('an author-only read and a shared read both fail an independent probe despite passing the generated writes',t=>{
  for(const audience of [{actorFields:['author']},null]){
    const {read,rows}=setup(t,exchange,draft=>{
      draft.scenarios[0].steps.length=1;
      if(audience)draft.queries[0].audience=audience;else delete draft.queries[0].audience;
    });
    const {flowCheck}=read();assert.equal(flowCheck.scenarios[0].status,'passed');
    assert.equal(flowCheck.status,'failed');assert.ok(flowCheck.scenarios.at(-1).steps.some(s=>s.reason==='readback'));
    assert.deepEqual(rows(),[]);
  }
});
test('an independent readback notices a different recipient even if the write example blesses the mistake',t=>{
  const {read}=setup(t,exchange,draft=>{
    const wrong='trial.person.3.role.owner';
    draft.actions[0].effects[0].expr.appendRecord.target={literal:{type:'text',value:wrong}};
    draft.scenarios[0].steps.length=1;
    draft.scenarios[0].steps[0].expect.state['field.interaction.rows'][0].target=wrong;
  });
  const {flowCheck}=read();assert.equal(flowCheck.scenarios[0].status,'passed');assert.equal(flowCheck.status,'failed');
});
test('audience fields are typed and cannot name a non-reader role',()=>{
  for(const audience of [{actorFields:[]},{actorFields:['f1']},{actorFields:['author'],wholeRoles:['role.ghost']}]){
    const {draft}=compileFlow(dispatch.summary,{...dispatch,fields:[{label:'值',kind:'integer'}]});
    assert.equal(validateDraft(draft,{inputText:dispatch.summary}).valid,true);
    draft.queries[0].audience=audience;
    assert.equal(validateDraft(draft,{inputText:dispatch.summary}).valid,false);
  }
});
import {withUnifiedIntake,canStartUnified,isUnifiedQuestion} from '../server/core/unified-intake.mjs';
function fakeModel(...replies){
  const calls=[];
  const build=()=>withUnifiedIntake({modelClient:{async chat(messages,tools,options){
    calls.push({messages,options});return {content:JSON.stringify(replies.shift()),usage:{total_tokens:36}};
  }},prepareIntake:async packet=>({fallback:true,...packet}),draft:async packet=>({fallback:true,...packet})},{});
  return {build,calls};
}
test('ordinary text uses one design call for layout, actions and scoped reads with no extra visual call',async()=>{
  for(const flow of [exchange,dispatch,reserve]){
    const text=flow.summary;assert.equal(canStartUnified({text,quickPrototype:true}),true);
    const {build,calls}=fakeModel({flow});const w=build(),intake=await w.prepareIntake({text});
    assert.equal(intake.receipt?.kind,'unified');assert.deepEqual(intake.questions,[]);
    const built=await w.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});
    assert.equal(calls.length,1);assert.equal(calls[0].options.maxTokens,undefined);assert.match(calls[0].messages[0].content,/"flow"/);
    assert.equal(built.meta.surface.layout,flow.layout);assert.equal(built.meta.calls,1);assert.ok(built.validation.ok);
  }
});
test('a model-authored business question resumes only its own design and preserves the actual answer and pending scope',async()=>{
  const text='提出问题，由同伴解答。',answer='指定同伴，暂留小组讨论。';
  const question={text:'发给谁来解答？',options:['自行选择同伴','交给整个小组']};
  const {build,calls}=fakeModel({flowQuestions:[question]},{flow:{...exchange,pending:['小组讨论']}});
  const intake=await build().prepareIntake({text});const q=intake.questions?.[0];assert.ok(q&&isUnifiedQuestion(q.id));
  assert.equal(q.text,question.text);assert.equal(q.options[0].label,question.options[0]);
  const userMessages=[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:answer}];
  const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:answer.length}];
  const sourceBundle={userMessages,knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:userMessages[1].id,entries}}]};
  const packet={text:text+'\n'+answer,sourceBundle};const built=await build().draft(packet);
  assert.equal(calls.length,2);assert.ok(calls[1].messages.some(m=>m.content.includes(q.text)));assert.ok(calls[1].messages.some(m=>m.content.includes(answer)));
  assert.deepEqual(built.meta.surface.pending,['小组讨论']);assert.equal(built.draft.inputText,packet.text);
  sourceBundle.knowledge[0].text='不同的问题';assert.ok((await build().draft(packet)).fallback);assert.equal(calls.length,2);
});
test('unresolved rules and an invalid number of questions retain the full source instead of enabling an incomplete action',async()=>{
  for(const [text,reply] of [
    ['同一座位同一场次只能确认一次。',{flow:{...reserve,uniqueOn:[]}}],['为同事提供建议',{flow:{...exchange,unmodeled:'只看最近的五条'}}],
    ['帮忙处理',{flowQuestions:Array(5).fill({text:'a',options:['1','2']})}],['相互留言',{flow:{...exchange,fields:[{label:'正文',kind:'text',limit:30}]}}],
  ]){
    const {build}=fakeModel(reply);const result=await build().prepareIntake({text});assert.equal(result.fallback,true);assert.equal(result.text,text);
  }
});

test('a single person-to-person layout accepts an adjacent roster and localized audience without discarding conflicting choices',async()=>{
  const text='让同学互相发建议';
  const flow={...exchange,roles:[{name:'同学'}],address:'联系人',people:['小敏','阿杰','小雨']};
  const {build,calls}=fakeModel({flow});const w=build();const result=await w.prepareIntake({text});
  assert.equal(result.receipt?.kind,'unified');const built=await w.draft({text,sourceBundle:{userMessages:[{id:'source.user.1',text}]}});
  assert.equal(calls.length,1);assert.equal(built.meta.surface.address,'person');assert.deepEqual(built.meta.surface.roles[0].people,flow.people);
  for(const conflict of [{...flow,address:'everyone'},{...flow,roles:exchange.roles},{...dispatch,people:flow.people},{...flow,roles:[{name:'同学',exception:true}]}]){
    assert.ok((await fakeModel({flow:conflict}).build().prepareIntake({text})).fallback);
  }
});

import {scheduleTaskReview,readTaskReview} from '../server/core/task-review.mjs';
import {mutateSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {studioReply} from '../ui/shared/conversation-content.js';
function prototypeTurn(data){
  return {requestId:'turn.first',status:'prototype',text:'给同伴发一封信。',sourceBundle:{userMessages:[{id:'source.user.1',text:'给同伴发一封信。'},{id:'source.user.intakeAnswers',text:'选一个同伴，暂留小组讨论。'}]},
    result:{meta:{surface:data.surface.plan},draftHash:'draft-one',readiness:{status:'passed',working:data.working}}};
}
test('one asynchronous review observes the user, actual controls and readback, never live records or generator ratings',async t=>{
  const {dir,who,read,run,role}=setup(t,exchange);const turn=prototypeTurn(read()),working=read().working;
  run('create',{id:'user.1',target:who(0,2),f1:'这条私人试用内容不进入审查'});
  const before=read().worldHash,started=Promise.withResolvers(),finish=Promise.withResolvers(),calls=[];
  const model={async chat(messages,tools,options){calls.push({messages,options});started.resolve();return finish.promise}};
  const task=scheduleTaskReview(dir,turn,model);await started.promise;
  assert.equal(readTaskReview(dir,working).status,'pending');scheduleTaskReview(dir,turn,model);assert.equal(calls.length,1);
  const packet=JSON.parse(calls[0].messages.at(-1).content);assert.match(JSON.stringify(packet),/暂留小组讨论/);assert.match(JSON.stringify(packet),/returned/);
  assert.deepEqual(packet.operations.filter(op=>op.kind==='query').map(op=>[op.stage,op.observedRows,op.matchesExpected]),[
    ['receive',1,true],['isolated',0,true],['returned',2,true],['separate',1,true],['retained',2,true]]);
  assert.deepEqual(packet.operations.find(op=>op.stage==='returned').comparedColumns,['id','target','f1','author']);
  assert.match(JSON.stringify(packet),/反馈内容/);assert.doesNotMatch(JSON.stringify(packet),/这条私人|readiness|passed|draft-one/);
  assert.equal(read().worldHash,before);
  finish.resolve({content:JSON.stringify({observations:['换人后可读回。'],gaps:['未覆盖小组讨论。'],approval:true}),usage:{total_tokens:132}});await task;
  const saved=readTaskReview(dir,working);assert.equal(saved.status,'reviewed');assert.deepEqual(saved.gaps,['未覆盖小组讨论。']);assert.equal(saved.usage.total_tokens,132);assert.equal(saved.approval,undefined);
  assert.equal(saved.evidenceStatus,'current');assert.equal(saved.reviewedSteps,packet.operations.length);
  assert.match(saved.probeHash,/^[0-9a-f]{64}$/);role(0,2);assert.equal(readTaskReview(dir,working).evidenceStatus,'current');
  await scheduleTaskReview(dir,turn,model);assert.equal(calls.length,1);assert.equal(read().worldHash,before);
  assert.match(studioReply(turn,'zh-CN'),/程二/);assert.match(studioReply(turn,'en'),/reply/i);
});
test('an older asynchronous review never attaches to a newer working version',async t=>{
  const {dir,read}=setup(t,exchange),before=read().working,started=Promise.withResolvers(),finish=Promise.withResolvers();
  const task=scheduleTaskReview(dir,prototypeTurn(read()),{async chat(){started.resolve();return finish.promise}});await started.promise;
  mutateSpaceRecord(dir,{expectedRevision:before.revision},space=>{space.title='改名后的工作版'});
  finish.resolve({content:'{"observations":["old result"],"gaps":[]}'});await task;
  assert.equal(readTaskReview(dir,before).status,'outdated');assert.equal(readTaskReview(dir,read().working).status,'unverified');
});
test('a timeout, empty advice or unparseable response never implies verification and never runs another call',async t=>{
  for(const content of [null,'broken','{"observations":[],"gaps":[]}']){
    const {dir,read}=setup(t,exchange),turn=prototypeTurn(read());let count=0;
    const model={async chat(){count++;if(!content)throw Error('timeout');return {content}}};
    await scheduleTaskReview(dir,turn,model);await scheduleTaskReview(dir,turn,model);
    assert.equal(count,1);assert.equal(readTaskReview(dir,read().working).status,'unverified');assert.equal(read().flowCheck.status,'passed');
  }
});

test('a single independent replay checks cross-person duplicates and varies each unique component in isolation',t=>{
  const plan={...reserve,fields:[...reserve.fields,{label:'日期',kind:'date'},{label:'序次',kind:'integer'}],uniqueOn:['座位','场次','日期','序次']};
  const {read,rows}=setup(t,plan);const report=read().flowCheck.scenarios.at(-1);
  assert.equal(report.status,'passed');assert.equal(report.steps.find(s=>s.stage==='duplicate').number,2);
  assert.deepEqual(report.steps.filter(s=>s.stage==='distinct').map(s=>s.distinctField),plan.uniqueOn);
  assert.ok(report.steps.filter(s=>s.stage==='pending').some(s=>s.observedRows===2&&s.matchesExpected));
  assert.deepEqual(rows(),[]);
});
test('the other worker still cannot read a named item after each transition',t=>{
  const {read}=setup(t,dispatch);const steps=read().flowCheck.scenarios.at(-1).steps;
  assert.deepEqual(steps.filter(s=>s.stage==='otherAfter').map(s=>[s.number,s.observedRows]),[[2,0],[2,0]]);
});

import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayRequest} from '../ui/shared/linked-display.js';
test('flow presentation changes run in a copy, do not leak trial writes, and keep the original user and scope across successive changes',async t=>{
  const {dir,read,who,role,run}=setup(t,exchange);const b=who(0,2);
  run('create',{id:'m',target:b,f1:'保留的内容'});role(0,2);
  const config={projectId:'fixture',modelClient:{chat(){throw Error('A direct display request should be local')}}};
  async function preview(text){
    const before=read(),{hash,revision}=before.working,working={hash,revision};
    assert.equal(displayRequest(text,before),'flow');const v=await changeLinkedDisplay(dir,{mode:'preview',text,working},config);
    assert.equal(v.checks.status,'passed');assert.equal(read().worldHash,before.worldHash);assert.equal(read().version,before.version);
    const target={comparison:v.comparison,side:'new'};const trial=readPrototypeTrial(dir,target);
    assert.equal(trial.participant,2);assert.equal(trial.surface.rows[0].f1,'保留的内容');
    const copy=updatePrototypeTrial(dir,target,{version:trial.version,expectedRevision:trial.revision,requestId:randomUUID(),roleId:trial.roleId,participant:2,kind:'command',actionId:'action.interaction.create',input:{'create.id':randomUUID(),'create.target':who(0,1),'create.f1':'副本里的新记录'}});
    assert.equal(copy.surface.rows.length,2);assert.equal(read().surface.rows.length,1);
    const adopt=()=>changeLinkedDisplay(dir,{mode:'adopt',working,text,receipt:v.receipt,requestId:'apply.'+randomUUID()},config);
    return {trial,adopt};
  }
  const first=await preview('改成蓝色，给当前会话加一个搜索框。');assert.ok(first.trial.surface.plan.search);assert.equal(read().surface.plan.search,undefined);
  await first.adopt();assert.equal(read().surface.plan.search,true);assert.equal(read().participant,2);assert.equal(read().surface.rows.length,1);
  const second=await preview('用 Ctrl+Enter 发送');assert.equal(second.trial.surface.plan.submitKey,'ctrlEnter');await second.adopt();
  assert.equal(read().surface.plan.search,true);assert.equal(read().surface.plan.submitKey,'ctrlEnter');assert.equal(read().surface.rows.length,1);
  const last=await preview('改成紫色');role(0,3);await assert.rejects(last.adopt(),e=>e.code==='TRIAL_STALE');assert.equal(read().surface.rows.length,0);
  assert.equal(displayRequest('改成蓝色，还要能查看其他人的所有记录。',read()),null);
});

test('participants can form a named group and continue its thread without leaking to non-members or mixing direct notes',t=>{
  const group={...exchange,groups:{label:'讨论组',create:'新建讨论组',post:'组内留言'}};
  const {read,role,who,run}=setup(t,group);
  const [a,b,c,d]=[1,2,3,4].map(n=>who(0,n));const id='circle.1',name='读书讨论';
  assert.equal(read().flowCheck.status,'passed');assert.ok(read().flowCheck.scenarios.at(-1).steps.some(s=>s.stage==='groupReply'));
  run('create',{id:'personal',target:b,f1:'只有甲和乙知道'});
  for(const member2 of [a,b,'unknown',''])run('openGroup',{id,name,member1:b,member2,member3:''},'denied');
  run('openGroup',{id,name,member1:b,member2:c,member3:''});run('openGroup',{id,name,member1:b,member2:d,member3:''},'denied');
  run('post',{id:'first',group:id,f1:'讨论第一章'});role(0,3);
  assert.deepEqual(read().surface.rows,[]);assert.deepEqual(read().surface.groups.map(g=>g.name),[name]);assert.equal(read().surface.posts[0].f1,'讨论第一章');
  run('post',{id:'second',group:id,f1:'第三人补充'});role(0,4);assert.deepEqual(read().surface.groups,[]);assert.deepEqual(read().surface.posts,[]);
  run('post',{id:'rejected',group:id,f1:'非成员发言'},'denied');role(0,1);
  run('openGroup',{id:'circle.2',name,member1:b,member2:d,member3:''});run('post',{id:'third',group:'circle.2',f1:'另一个同名小组'});
  role(0,3);assert.deepEqual(read().surface.posts.map(r=>r.f1),['讨论第一章','第三人补充']);
  role(0,4);assert.deepEqual(read().surface.posts.map(r=>r.f1),['另一个同名小组']);
  role(0,2);assert.equal(read().surface.posts.length,3);assert.equal(read().surface.rows.length,1);
});
