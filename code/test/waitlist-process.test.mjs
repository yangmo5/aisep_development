import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {canStartProcess,withProcessIntake} from '../agent-v1/server/core/process-intake.mjs';
import {isWaitlist} from '../agent-v1/server/core/process-waitlist.mjs';
import {canStartCollection} from '../agent-v1/server/core/collection-intake.mjs';
import {canStartActivity,requiresActivityAnalysis} from '../agent-v1/server/core/activity-intake.mjs';

const text='做个小班报名管理，满了就排候补，有人退出自动补上。';
const answer={kind:'waitlist',title:'小班报名管理',resource:'小班',entry:null};
const request=text=>({quickPrototype:true,intent:'requirements',text});
function intake(plan=answer){
  const calls=[];
  const modelClient={defaultSelection:{},async chat(messages){
    calls.push(messages);
    if(calls.length>1)throw Error('Unexpected second extraction');
    return {content:JSON.stringify(plan)};
  }};
  const workflow=withProcessIntake({modelClient,prepareIntake:packet=>({full:packet.text}),draft:()=>({full:true})});
  return {workflow,modelClient,calls};
}

test('short capacity, overflow and automatic vacancy filling select the process only on a fresh request',()=>{
  assert.equal(canStartProcess(request(text)),true);
  for(const extra of [{quickPrototype:false},{intent:'feedback'},{materials:[{}]},{images:[{}]},{reference:'x'},{intakeRequestId:'x'}])
    assert.equal(canStartProcess({...request(text),...extra}),false);
  for(const other of ['记录候补名单','报名满了排候补。','做个报名表，有人退出就删除。','记录每天的气温。'])
    assert.equal(canStartProcess(request(other)),false,other);
});

test('complex rules bypass all short extractions even when a simplified answer looks plausible',async()=>{
  const en='Manage rooms with a waitlist when full. Automatically promote the next entry after a cancellation. ';
  const examples=[...['会员优先。','候补按积分从高到低。','先补老学员。','按资历递补。','根据姓氏来补位。','轮到谁由老师决定。','按距离从近到远。','教练指定替补。','同班最多招六个孩子。','按报名顺序，但特殊情况跳过。','按成绩补位。','每班限额 8 人。','最多十人。','每班只有一个名额。',
    '固定人数。','每人占两个位置。','满员抽签。','需要审核后再补。','要登记电话和年龄。','只允许看本人。','缩班不能撤回。',
    '还要支持扩容。','补位前确认。','付费才生效。','发短信通知。','每天提醒。','候补不能退出。','不按报名顺序。',
    '老师提交后主管审批。'].map(extra=>text+extra),text.replace('自动','不要自动'),text.replace('自动','手工'),
    ...['VIPs first.','Priority by score.','Fill by surname.','Admit seniors first.','A dozen seats per room.','Three seats per room.','Capacity of 12.','Do not use FIFO.','Require approval.'].map(extra=>en+extra),
    'Manage rooms with a waiting list when full. On withdrawal promote automatically by seniority.'];
  for(const source of examples){
    assert.equal(isWaitlist(source),false,source);
    const body=request(source);
    if(!canStartProcess(body)){
      assert.equal(canStartActivity(body)||!requiresActivityAnalysis(source)&&canStartCollection(body),false,source);
    }
    const {workflow,calls}=intake();
    assert.deepEqual(await workflow.prepareIntake(body),{full:source},source);
    assert.equal(calls.length,0,source);
  }
});

test('unrelated labels, unsupported or embellished plans fall back with the untouched request',async()=>{
  for(const change of [{unsupported:true},{kind:'approval'},{resource:'篮球场'},{entry:'车牌'},{priority:'rank'},{capacity:3}]){
    const {workflow,calls}=intake({...answer,...change});
    assert.deepEqual(await workflow.prepareIntake(request(text)),{full:text});
    assert.equal(calls.length,1);
    assert.deepEqual(await workflow.draft({text}),{full:true});
  }
});

test('independent resource and entry nouns survive the same extraction in Chinese and English',async()=>{
  for(const [source,resource,entry] of [
    ['给各个展区登记展品，展区满额后展品进入候补，退出时按登记顺序自动补位。','展区','展品'],
    ['每个船坞有容量限制，船只满了排候补，有船只离开就按先来后到自动递补。','船坞','船只'],
    ['做一个排练厅报名表，满员就排候补，有人退出时按报名先后顺序自动补上，彼此互不影响。','排练厅',null],
    ['不同场次分别登记会员，满员排候补，有人退出自动将候补第一位转正。','场次','会员'],
    ['Manage workshops for members. When full, add members to the waiting list. If someone leaves, automatically promote in order of registration.','workshops','members'],
    ['Manage sessions for teams. When full, waitlist teams. On withdrawal, automatically promote in FIFO order.','sessions','teams'],
  ]){
    assert.equal(canStartProcess(request(source)),true,source);
    const {workflow,calls}=intake({...answer,title:resource,resource,entry});
    const receipt=await workflow.prepareIntake(request(source));
    assert.equal(receipt.receipt?.calls,1,source);
    const {draft,meta}=await workflow.draft({text:source,sourceBundle:{userMessages:[source]}});
    assert.equal(meta.process.kind,'waitlist');assert.equal(draft.inputText,source);
    assert.equal(draft.queries[0].name,resource);
    if(entry)assert.equal(draft.actions[1].inputFields[1].name,entry);
    assert.doesNotMatch(draft.summary,/试用假设|trial assumption/iu);
    assert.equal((await workflow.reviewCandidate({draft})).ok,true);assert.equal(calls.length,1);
  }
});

test('Studio M uses one synthetic answer and native detail for two independent queues, refusals and restart',async t=>{
  const {startServer}=await import('../agent-v1/server/index.mjs');
  const dataRoot=createTempDir('aisep-waitlist-http-');
  const {modelClient,calls}=intake();
  const start=()=>startServer({host:'127.0.0.1',port:0,dataRoot,modelClient,enableTitleGeneration:false,engine:'v2',env:{},loadEnv:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  let server;
  t.after(async()=>{try{await server?.close();}finally{removeTempDir(dataRoot);}});
  server=await start();
  async function json(path,body,expected=200){
    const r=await fetch(server.baseUrl+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const result=await r.json();
    assert.ok(expected===200?r.ok:r.status===expected,JSON.stringify(result).slice(0,420));return result;
  }
  const {project}=await json('/api/projects',{title:'M'});
  const base=`/api/projects/${project.id}/requirement-space`,path=base+'/trials';
  const {turn}=await json(base+'/conversation',{...request(text),materials:[],requestId:'waitlist-'+randomUUID()});
  assert.equal(turn.status,'prototype',turn.result?.code);assert.equal(turn.result.meta.promptVersion,'waitlist/1');
  assert.equal(turn.result.meta.calls,1);assert.equal(calls[0].at(-1).content,text);
  let trial=await json(path);
  assert.match(trial.scope,/试用假设.*(?:顺序|先到)/u);
  const [table]=trial.linkedRecords.tables;
  assert.equal(table.key,'resourceId');assert.equal(table.create[0].auto,false);
  assert.deepEqual(table.rows,[]);assert.equal(table.related[0].scoped,true);
  assert.equal(table.related[0].rows,undefined);
  assert.deepEqual(table.links.map(l=>[l.actionId,l.inputId]),[
    ['action.process.register','register.resourceId'],['action.process.withdraw','withdraw.resourceId']]);
  async function act(op,resourceId,value,expected='allowed'){
    const actionId=`action.process.${op}`,cmd=trial.commands.find(c=>c.id===actionId);
    assert.equal(cmd.inputs.length,2);
    const input={[`${op}.resourceId`]:resourceId,[`${op}.${op==='create'?'capacity':'entry'}`]:value};
    const prior=trial.worldHash;
    trial=await json(path,{kind:'command',roleId:trial.roleId,actionId,input,working:trial.working,requestId:'waitlist-'+randomUUID(),
      version:trial.version,expectedRevision:trial.revision});
    assert.equal(trial.last.status,expected,JSON.stringify(trial.last));
    if(expected==='denied')assert.equal(trial.worldHash,prior);
  }
  const selection=(resourceId,view=trial)=>path+'?'+new URLSearchParams({table:table.queryId,key:JSON.stringify(resourceId),
    revision:String(view.revision),version:view.version});
  async function roster(resourceId){
    const {related}=await json(selection(resourceId));assert.equal(related.length,1);
    assert.ok(related[0].rows.every(row=>row.resourceId===resourceId));
    return related[0].rows.map(r=>[r.entry,r.status,r.waitOrder]);
  }
  const a='晚班',b='早班';
  await act('create',' ',1,'denied');await act('create',a,0,'denied');await act('create',a,-1,'denied');
  await act('register',a,'甲','denied');await act('create',a,1);await act('create',b,2);
  await act('register',a,'甲');await act('register',a,'乙');
  assert.deepEqual(await roster(a),[['甲','已录取',0],['乙','候补',1]]);
  await act('register',b,'甲');await act('register',b,'丁');await act('register',b,'乙');
  const other=[['甲','已录取',0],['丁','已录取',0],['乙','候补',1]];
  assert.deepEqual(await roster(b),other);
  await act('register',a,'甲','denied');await act('register',a,'乙','denied');await act('register',a,'  ','denied');
  await act('withdraw',a,'丁','denied');await act('create',b,1,'denied');
  const old=trial;
  await act('withdraw',a,'甲');
  assert.deepEqual(await roster(a),[['甲','已退出',0],['乙','已录取',0]]);
  assert.deepEqual(await roster(b),other);
  assert.equal((await json(selection(a,old),null,409)).error,'TRIAL_STALE');
  await act('withdraw',a,'甲','denied');
  for(const who of ['Z','B','A'])await act('register',a,who);
  await act('withdraw',a,'B');await act('withdraw',a,'B','denied');
  await act('register',a,'B');await act('withdraw',a,'乙');
  const expected=[['甲','已退出',0],['乙','已退出',0],['Z','已录取',0],['B','已退出',0],['A','候补',1],['B','候补',2]];
  assert.deepEqual(await roster(a),expected);
  const saved=trial.worldHash;
  await server.close();server=await start();trial=await json(path);
  assert.equal(trial.worldHash,saved);assert.deepEqual(await roster(a),expected);assert.deepEqual(await roster(b),other);
  await act('withdraw',a,'A');await act('withdraw',a,'Z');
  assert.deepEqual((await roster(a)).at(-1),['B','已录取',0]);
  await act('withdraw',a,'B');await act('register',a,'新');
  assert.deepEqual((await roster(a)).at(-1),['新','已录取',0]);
  assert.deepEqual(await roster(b),other);assert.equal(calls.length,1);
  assert.equal(server.store.listRuns(project.id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
});
