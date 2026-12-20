import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store} from '../agent-v1/server/store.mjs';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {createSpaceRecord} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {validateDraft} from '../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {canStartActivity,compileActivity,withActivityIntake} from '../agent-v1/server/core/activity-intake.mjs';
import {dayKey,dailyReport,dueAt} from '../agent-v1/ui/shared/activity-data.js';

const log='每天记录阅读页数，默认12页，目标40页，最近7天合计';
const alert='每隔45分钟提醒我起身活动';
const label=(zh,en)=>({zh,en});
const title=label('阅读计划','Reading');
const measure={quote:'每天记录阅读页数',label:label('阅读页数','Pages read'),unit:label('页','pages'),kind:'positive',quick:12,goal:40,days:7};
const reminder={quote:alert,message:label('起来活动一下','Time to move'),minutes:45};
const both={title,measure,reminder,excluded:[]};
const text=log+'。'+alert;
const body=text=>({text,quickPrototype:true});
function install(t,source=text,answer=both){
  const draft=compileActivity(source,answer);
  const v=validateDraft(draft,{inputText:source});assert.equal(v.valid,true,JSON.stringify(v.diagnostics.slice(0,4)));
  const {space}=compileDraft(draft);
  const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});
  assert.equal(gate.ok,true,JSON.stringify(gate.diagnostics.slice(0,5)));
  const root=createTempDir('aisep-activity-');t.after(()=>removeTempDir(root));
  const store=new Store({dataRoot:root}),dir=store.projectDir(store.createProject({title:'test'}).id);
  createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir,{});
  let trial=read();
  const send=(payload,expected='allowed')=>{
    const last=trial;
    trial=updatePrototypeTrial(dir,{}, {...payload,requestId:`submit-${trial.revision}`,version:trial.version,expectedRevision:trial.revision,working:trial.working});
    if(payload.kind==='command')assert.equal(trial.last.status,expected,JSON.stringify(trial.last));
    if(expected==='denied')assert.equal(trial.worldHash,last.worldHash);
    return trial.activity;
  };
  const run=(actionId,input,expected)=>send({kind:'command',actionId,input},expected);
  const add=(amount,date='2026-12-15',expected)=>run('action.collection.add',{'add.amount':amount,'add.date':date},expected);
  return {read,send,run,add};
}
test('daily and interval requests use the same structured turn and preserve source evidence',async()=>{
  for(const s of [log,alert,text,'Log my daily mileage. No reminders.','Remind me to stretch every 20 minutes.'])assert.ok(canStartActivity(body(s)),s);
  for(const s of ['任务看板','做个通讯录',text+'，需要主管审批',alert+'，关闭页面后发邮件',text+'，每人只能看自己的',text+'，如果未完成才提醒','每天早上8点提醒','每天记录订单，关联库存','每隔5分钟提醒，附上照片'])assert.ok(!canStartActivity(body(s)),s);
  assert.equal(canStartActivity({...body(log),images:[{}]}),false);
  let calls=0;
  const intake=withActivityIntake({modelClient:{chat:async messages=>{assert.equal(messages[1].content,text);calls++;return {content:JSON.stringify(both)};}}});
  const res=await intake.prepareIntake({text});assert.equal(res.questions.length,0);
  const packet=await intake.draft({text,sourceBundle:{userMessages:[text]}});
  assert.equal(packet.draft.inputText,text);assert.equal(calls,1);
  assert.equal(packet.draft.presentation.activity.basis.minutes,'45');
  assert.equal(packet.draft.presentation.activity.basis.goal,'40');
  assert.equal((await intake.reviewCandidate({draft:packet.draft})).ok,true);
});
test('missing actions, conflicting defaults, unsupported conditions or ungrounded descriptions cannot pass',async()=>{
  for(const change of [{reminder:null},{measure:null},{measure:{...measure,quick:3}},{measure:{...measure,unit:label('克','g')}},{reminder:{...reminder,minutes:60}},{measure:{...measure,quote:'虚构任务'}},{measure:{...measure,days:14}},{measure:{...measure,goal:20}},{unsupported:true}])assert.throws(()=>compileActivity(text,{...both,...change}));
  for(const s of [log+'，不提醒',text+'，不要目标',text+'，不要趋势',text+'，审批后才能录入'])assert.throws(()=>compileActivity(s,both));
  const wrong=compileActivity(text,both);wrong.queries=[];
  assert.equal(validateDraft(wrong,{inputText:text}).valid,false);
  const fallback=withActivityIntake({modelClient:{chat:async()=>({content:'{"unsupported":true}'})},prepareIntake:async p=>p.text});
  assert.equal(await fallback.prepareIntake({text}),text);
});
test('native trial commits validated logs, settings and interval state independently; refresh and reset',t=>{
  const {read,add,run,send}=install(t);
  const a=add(12);assert.equal(a.rows.length,1);assert.equal(a.enabled,false);
  add(-4,undefined,'denied');add(0,undefined,'denied');add(5,'2026-02-29','denied');add(3,'2026-12-99','denied');
  add(8);add(5,'2026-12-09');add(99,'2026-12-08');
  const settings=(minutes,enabled,expected)=>run('action.activity.interval',{'interval.minutes':minutes,'interval.enabled':enabled},expected);
  settings(0,true,'denied');const b=settings(2,true);assert.equal(b.enabled,true);assert.ok(Date.parse(b.startedAt));
  run('action.activity.goal',{'goal.value':-1},'denied');run('action.activity.goal',{'goal.value':30});
  const state=read().activity;assert.equal(state.startedAt,b.startedAt);assert.equal(state.minutes,2);assert.equal(state.goal,30);
  const report=dailyReport(state.rows,state.goal,state.measure.days,new Date(2026,11,15,23,59));
  assert.equal(report.total,20);assert.equal(report.remaining,10);assert.equal(report.percent,66.7);
  assert.deepEqual(report.days.map(x=>x.total),[5,0,0,0,0,0,20]);
  const next=dailyReport(state.rows,15,7,new Date(2026,11,16));assert.equal(next.total,0);assert.equal(next.days.at(-2).complete,true);
  assert.equal(dailyReport(state.rows,15,7,new Date(2026,11,15)).remaining,0);
  assert.equal(settings(1,false).startedAt,null);assert.equal(read().activity.rows.length,4);
  assert.equal(send({kind:'role',roleId:null}),undefined);send({kind:'role',roleId:'role.owner'});
  const reset=send({kind:'reset'});assert.equal(reset.goal,40);assert.equal(reset.rows.length,0);assert.equal(reset.enabled,false);
});
test('reminder alone has only native settings. There is no send command or hidden table',t=>{
  const {read,run}=install(t,alert+'，不要记录',{title,measure:null,reminder,excluded:['不要记录']});
  assert.deepEqual(read().commands.map(x=>x.id),['action.activity.interval']);assert.deepEqual(read().queries,[]);
  const a=run('action.activity.interval',{'interval.minutes':5,'interval.enabled':true});assert.equal(a.measure,null);
  assert.equal(a.minutes,5);assert.equal(a.rows,undefined);
});
test('counts only, signed values and independent feature removal',t=>{
  const source='每日打卡工具。只记录每天打卡次数，不要提醒，不设目标。';
  const count={...measure,quote:'打卡次数',unit:label('次','times'),kind:'count',quick:1,days:0,goal:null};
  const {read,add}=install(t,source,{title,measure:count,reminder:null,excluded:['不要提醒','不设目标']});
  assert.equal(read().commands.length,1);add(2,undefined,'denied');assert.equal(add(1).rows[0].amount,1);
  const signed=install(t,'每天记录积分变化，允许负数',{title,measure:{...measure,quote:'积分变化',unit:label('分','pts'),kind:'signed',goal:null},reminder:null,excluded:[]});
  assert.equal(signed.add(-3).rows[0].amount,-3);assert.equal(signed.read().activity.basis.quick,null);
});
test('interval is anchored, never early, no burst after suspension, and stops when disabled',()=>{
  const start=new Date(2026,11,31,23,59,0).getTime();const rule={enabled:true,minutes:1,startedAt:new Date(start).toISOString()};
  assert.equal(dayKey(new Date(start+60000)),'2027-01-01');
  assert.equal(dueAt(rule,start+59999),null);assert.equal(dueAt(rule,start+60000),start+60000);
  assert.equal(dueAt(rule,start+61000,start+60000),null);assert.equal(dueAt(rule,start+510000,start+60000),start+480000);
  assert.equal(dueAt({...rule,minutes:2},start+60000),null);assert.equal(dueAt({...rule,enabled:false},start+60000),null);
});

test('numbered specifications retain titles, quoted actions and measurable delivery requirements without using a second model turn',t=>{
  const source='**需求名称：每日笔记**\n1. 每天记录阅读页数，目标40页。\n2. 点击“完成一节”默认12页，最近7天合计。\n3. 关闭应用后数据不丢失。\n- 支持离线使用。\n- 操作不超过 2 次点击。\n- 启动时间小于 3 秒。';
  const answer={measure,reminder:null,excluded:[]};
  const draft=compileActivity(source,answer);assert.equal(draft.title,'每日笔记');assert.equal(draft.presentation.activity.measure.caption,'完成一节');
  assert.deepEqual(draft.qualities.map(q=>[q.target.metric,q.target.operator,q.target.value]),[['offline','eq',1],['primary-interaction','lte',2],['startup','lt',3]]);
  const {read,run,add}=install(t,source,answer);const a=read().activity;assert.equal(a.deliveryChecks.length,3);
  add(12);run('action.activity.quick',{'quick.value':0},'denied');run('action.activity.quick',{'quick.value':8});
  assert.equal(read().activity.quick,8);assert.equal(read().activity.rows[0].amount,12);assert.equal(read().activity.measure.quick,12);
});

test('an unrelated example cannot relax a conflicting interval, and half-hour wording is grounded',()=>{
  const half={...reminder,quote:'每半小时提醒',minutes:30};
  const answer={title,measure:null,reminder:half,excluded:[]};
  assert.equal(compileActivity('每半小时提醒我休息',answer).presentation.activity.basis.minutes,'每半小时');
  assert.throws(()=>compileActivity('每半小时提醒我休息',{...answer,reminder:{...half,minutes:20}}));
  assert.throws(()=>compileActivity(text+'，每隔10分钟再次提醒。比如有空时。',both));
  assert.throws(()=>compileActivity(text,{...both,reminder:{...reminder,trigger:'manual'}}));
  const draft=compileActivity(text,both);draft.presentation.activity.reminder.quote='每隔90分钟提醒';
  assert.equal(validateDraft(draft,{inputText:text}).valid,false);
});

test('do not send unexpressed conditions into collection intake, or disrupt ordinary flat lists',async()=>{
  const {requiresActivityAnalysis}=await import('../agent-v1/server/core/activity-intake.mjs');
  for(const task of ['每天记录仪表读数，每人只看自己的','Record my daily output with attachments','每隔30分钟提醒我，周末除外','每天记录阅读，连续一小时才提醒','每天打卡，上传附件']){
    assert.equal(canStartActivity(body(task)),false,task);assert.equal(requiresActivityAnalysis(task),true,task);
  }
  for(const task of ['联系人清单','管理图书借还','每天使用的任务清单','计算商品价格'])assert.equal(requiresActivityAnalysis(task),false,task);
});

test('multi-turn activity evolution adds and removes countdown reminder while preserving trial records and settings',async t=>{
  assert.equal(canStartActivity(body('我想做一个每天喝水的记录仪，加一个倒计时，每45min提醒我喝一次水')),true);
  assert.equal(canStartActivity(body('做一个25分钟番茄钟倒计时')),false);
  const {changeLinkedDisplay}=await import('../agent-v1/server/core/linked-display-change.mjs');
  const {buildCandidates}=await import('../agent-v1/server/requirements/space/materialize.mjs');
  const {describeProcessApplication}=await import('../agent-v1/server/harness/process-application.mjs');
  const {displayRequest}=await import('../agent-v1/ui/shared/linked-display.js');
  const waterSource='我想做一个每天喝水的记录仪';
  const waterAnswer={title:label('喝水记录仪','Water Tracker'),measure:{quote:'每天喝水',label:label('喝水量','Water intake'),unit:label('毫升','ml'),aggregate:'daily-sum',precision:0,kind:'positive',quick:250,goal:2000,days:7},reminder:null,excluded:[]};
  const draft=compileActivity(waterSource,waterAnswer);
  const {space}=compileDraft(draft);
  const root=createTempDir('aisep-activity-evo-');t.after(()=>removeTempDir(root));
  const store=new Store({dataRoot:root}),project=store.createProject({title:'喝水记录仪'}),dir=store.projectDir(project.id);
  createSpaceRecord(dir,space);
  const step=(payload)=>{
    const cur=readPrototypeTrial(dir,{});
    return updatePrototypeTrial(dir,{},{...payload,requestId:`req-${cur.revision}`,version:cur.version,expectedRevision:cur.revision,working:cur.working});
  };
  step({kind:'command',actionId:'action.activity.quick',input:{'quick.value':200}});
  step({kind:'command',actionId:'action.activity.goal',input:{'goal.value':3000}});
  for(const d of ['2026-12-17','2026-12-17','2026-12-17'])step({kind:'command',actionId:'action.collection.add',input:{'add.amount':200,'add.date':d}});
  const live=readPrototypeTrial(dir,{});
  assert.equal(live.activity.rows.length,3);
  assert.equal(displayRequest('加一个倒计时，每45min提醒我喝一次水',live),'activity');
  assert.equal(displayRequest('为什么不提醒？',live),null);
  assert.equal(displayRequest('采用',live),null);

  const addClient={chat:async()=>({content:JSON.stringify({
    title:label('喝水记录仪','Water Tracker'),
    measure:{...waterAnswer.measure,quick:200,goal:3000},
    reminder:{quote:'每45min提醒我喝一次水',message:label('该喝水了','Time to drink water'),minutes:45},
    summary:label('已添加每45分钟喝水倒计时提醒','Added 45-minute water reminder countdown'),
  }),usage:{prompt_tokens:100,completion_tokens:80}})};
  const w=t=>({revision:t.working.revision,hash:t.working.hash});
  const previewAdd=await changeLinkedDisplay(dir,{mode:'preview',working:w(live),text:'加一个倒计时，每45min提醒我喝一次水'},{projectId:project.id,modelClient:addClient});
  assert.equal(previewAdd.rule.kind,'activity');
  assert.equal(previewAdd.impact.rows,3);
  assert.equal(previewAdd.impact.minutes,45);
  const copyTrial=readPrototypeTrial(dir,{comparison:previewAdd.comparison,side:'new'});
  assert.equal(copyTrial.activity.rows.length,3);
  assert.equal(copyTrial.activity.quick,200);
  assert.equal(copyTrial.activity.goal,3000);
  assert.equal(copyTrial.activity.minutes,45);
  const afterInterval=updatePrototypeTrial(dir,{comparison:previewAdd.comparison,side:'new'},{
    kind:'command',actionId:'action.activity.interval',input:{'interval.minutes':45,'interval.enabled':true},
    requestId:'preview-interval',version:copyTrial.version,expectedRevision:copyTrial.revision,working:copyTrial.working,
  });
  assert.equal(afterInterval.activity.enabled,true);
  assert.ok(Date.parse(afterInterval.activity.startedAt));

  const adoptedAdd=await changeLinkedDisplay(dir,{mode:'adopt',working:w(live),text:'加一个倒计时，每45min提醒我喝一次水',receipt:previewAdd.receipt,requestId:'adopt-1'},{projectId:project.id});
  assert.equal(adoptedAdd.revision,2);
  const afterAdopt=readPrototypeTrial(dir,{});
  assert.equal(afterAdopt.activity.rows.length,3);
  assert.equal(afterAdopt.activity.quick,200);
  assert.equal(afterAdopt.activity.goal,3000);
  assert.equal(afterAdopt.activity.minutes,45);
  assert.equal(afterAdopt.activity.enabled,false);
  const {readSpaceRecord}=await import('../agent-v1/server/requirements/space/space-store.mjs');
  const nextSpace=readSpaceRecord(dir).space;
  const cand=buildCandidates(nextSpace).candidates.find(c=>c.valid);
  const ops=[...cand.model.actions,...cand.queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
  const appDesc=describeProcessApplication({model:cand.model,queryModule:cand.queryModule,operations:ops,title:nextSpace.title});
  assert.equal(appDesc?.activity?.reminder?.minutes,45);

  const removeClient={chat:async()=>({content:JSON.stringify({
    title:label('喝水记录仪','Water Tracker'),
    measure:{...waterAnswer.measure,quick:200,goal:3000},
    reminder:null,
    summary:label('已取消定时喝水提醒','Removed scheduled water reminder'),
  }),usage:{}})};
  const previewRemove=await changeLinkedDisplay(dir,{mode:'preview',working:w(afterAdopt),text:'取消倒计时提醒'},{projectId:project.id,modelClient:removeClient});
  await changeLinkedDisplay(dir,{mode:'adopt',working:w(afterAdopt),text:'取消倒计时提醒',receipt:previewRemove.receipt,requestId:'adopt-2'},{projectId:project.id});
  const afterRemove=readPrototypeTrial(dir,{});
  assert.equal(afterRemove.activity.rows.length,3);
  assert.equal(afterRemove.activity.reminder,null);
});

test('chinese feedback scope matching uses Han bigrams, offers non-empty broad areas, and routes with model',async()=>{
  const {resolveFeedbackScope,resolveFeedbackTargetWithModel}=await import('../agent-v1/server/requirements/space/hci/feedback-scope.mjs');
  const draft=compileActivity('我想做一个每天喝水的记录仪',{title:label('喝水记录仪','Water Tracker'),measure:{quote:'每天喝水',label:label('喝水量','Water intake'),unit:label('毫升','ml'),aggregate:'daily-sum',precision:0,kind:'positive',quick:250,goal:2000,days:7},reminder:null,excluded:[]});
  const {space}=compileDraft(draft);
  const ambiguous=resolveFeedbackScope(space,{text:'加一个完全无关的图标颜色设置',projectId:'p_test'});
  assert.equal(ambiguous.clarification.code,'FEEDBACK_TARGET_REQUIRED');
  assert.ok(ambiguous.clarification.candidates.length>0);
  assert.match(ambiguous.clarification.question,/业务部分|业务/);

  const targetRes=await resolveFeedbackTargetWithModel(space,{text:'加个按钮',projectId:'p_test',modelClient:{chat:async()=>({content:JSON.stringify({mode:'target',objectId:'action.collection.add',objectKind:'action'})})}});
  assert.equal(targetRes.mode,'target');
  assert.equal(targetRes.reference.objectId,'action.collection.add');

  const sliceRes=await resolveFeedbackTargetWithModel(space,{text:'加个新模块',projectId:'p_test',modelClient:{chat:async()=>({content:JSON.stringify({mode:'add-slice'})})}});
  assert.equal(sliceRes.mode,'add-slice');

  const clarifyRes=await resolveFeedbackTargetWithModel(space,{text:'改一下',projectId:'p_test',modelClient:{chat:async()=>({content:JSON.stringify({mode:'clarify',question:'请确认修改哪个区域',candidateIds:['entity.collection']})})}});
  assert.equal(clarifyRes.mode,'clarify');
  assert.equal(clarifyRes.clarification.candidates.length,1);
});
