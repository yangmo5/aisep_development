import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {registerDraft} from '../server/core/register-draft.mjs';
import {validRegister,projectRegister} from '../server/requirements/space/register.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
const role='记录员',base={kind:'register',roles:[role],create:[role],edit:[role],move:[],layout:'list',stages:['在用','已归档']};
const f=(key,label,type='text',extra={})=>({key,label,type,...extra});
const recency={...base,item:'设备',fields:[f('name','名称'),f('service','维护日期','date',{pastOnly:true})],
  elapsed:{date:'service',days:30,comparison:'gt',label:'应复查',action:'今天已维护'}};
const indicator={...base,item:'测量',fields:[f('site','采集点'),f('day','采集日','date'),f('n','样本数','integer',{min:0}),f('value','单件重量','decimal',{digits:2,min:0}),f('total','总数','integer',{min:0}),f('state','条件','choice',{options:['正常','破损']})],
  calculation:{left:'n',op:'multiply',right:'value',label:'合计重量',unit:'克'},latest:{by:'site',date:'day'},
  signals:[{field:'n',comparison:'gte',value:3,label:'需补货',adjustable:true},{field:'state',comparison:'eq',value:'破损',label:'需要维修'}],bounds:[{field:'n',maxField:'total'}]};
const ratio={...base,item:'路段',fields:[f('area','区域'),f('code','路段号'),f('condition','路况','choice',{options:['畅通','积水','封闭']}),f('note','备注','text',{optional:true})],
 unique:['area','code'],filterBy:'area',share:{field:'condition',value:'畅通',label:'畅通比例'},history:true};
function setup(t,plan,text='登记并查看记录'){
 assert.ok(validRegister(plan));const {draft}=registerDraft(text,{title:'试用',...structuredClone(plan)});
 const check=validateDraft(draft,{inputText:text});assert.ok(check.valid,JSON.stringify(check.diagnostics?.slice(0,2)));
 const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0]?.id});assert.ok(gate.ok,JSON.stringify(gate.diagnostics.slice(0,2)));
 const dir=createTempDir('analytical-register-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir),project=options=>projectRegister(read().surface,{day:20032,...options});
 const op=body=>{const {revision,version}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body});};
 const switchTo=participant=>op({kind:'role',roleId:read().roles[0].id,participant});
 const run=(name,values,status='allowed')=>{
  const before=read();const next=op({kind:'command',actionId:'action.interaction.'+name,input:Object.fromEntries(Object.entries(values).map(([key,v])=>[name+'.'+key,v]))});
  assert.equal(next.last.status,status,JSON.stringify(next.last));if(status==='denied')assert.equal(next.worldHash,before.worldHash);return next;
 };
 return {dir,read,project,run,switchTo};
}
test('elapsed since a past event differs from a deadline, exact boundary and one-click refresh use calendar days',t=>{
 const {read,project,run}=setup(t,recency);for(const [id,service] of [['now',20032],['edge',20002],['old',20001]])run('create',{id,name:'同名',service});
 const data=project();assert.deepEqual(data.rows.map(r=>[r.row.id,r.elapsed,r.stale]),[['old',31,true],['edge',30,false],['now',0,false]]);assert.equal(data.stale,1);
 run('touch',{id:'old',day:1});const updated=read().surface.rows.find(r=>r.id==='old'),today=new Date();
 assert.equal(updated.service,Math.floor((+today-today.getTimezoneOffset()*60000)/86400000));assert.equal(read().surface.rows.find(r=>r.id==='edge').service,20002);
});
test('observations retain a time series and derive quantities with an adjustable threshold, zero and out-of-order dates',t=>{
 const {run,project,read}=setup(t,indicator);
 const add=(id,site,day,n,total=8,status='allowed')=>run('create',{id,site,day,n,total,value:125,state:id==='z'?'破损':'正常'},status);
 add('a','东',20000,4);add('z','东',20002,0);add('b','西',20001,3);add('c','东',20001,5);add('d','北',20001,6,4,'denied');
 const view=project();assert.equal(view.rows.length,4);assert.deepEqual(view.rows.map(r=>r.computed),[5,0,3.75,6.25]);
 assert.deepEqual(view.latest.map(r=>[r.row.id,r.signals]),[['z',['需要维修']],['b',['需补货']]]);
 run('threshold1',{value:4});assert.deepEqual(project().latest[1].signals,[]);assert.equal(read().surface.rows.length,4);assert.equal(read().flowCheck.status,'passed');
});
test('filtered proportions use distinct current rows, while the native event log preserves previous choices and actor',t=>{
 const {run,project,read,switchTo}=setup(t,ratio);assert.equal(project().share.percent,null);
 const put=(op,id,condition,status)=>run(op,{id,area:'东',code:id,condition,note:condition+'记录'},status);
 put('create','A','畅通');put('create','B','封闭');assert.equal(project().share.percent,50);
 switchTo(2);put('edit','B','畅通');assert.equal(project().share.percent,100);
 run('create',{id:'C',area:'东',code:'B',condition:'封闭',note:'重复'},'denied');
 put('edit','A','积水');assert.equal(project().share.percent,50);
 run('create',{id:'D',area:'西',code:'B',condition:'封闭',note:''});assert.equal(project({scope:'东'}).share.percent,50);assert.equal(project({scope:'西'}).share.percent,0);
 const events=read().surface.changes.filter(r=>r.record==='B');assert.equal(events.length,2);assert.notEqual(events[0].actor,events[1].actor);assert.equal(events[0].note,'封闭记录');assert.equal(events[1].condition,'畅通');assert.ok(events[0].at>0);
});
import {withUnifiedIntake,isUnifiedQuestion} from '../server/core/unified-intake.mjs';
import {designedQuestions,resumeDesigned} from '../server/core/question-group.mjs';
test('a targeted business question resumes a register with the exact user formula and answer, independent of a handoff',async()=>{
 const text='记录不同采集点的测量结果，想按条件提示。',response='每个点取最新一次，样本数乘单件重量。满3个提醒补货，可调整。';
 const question={text:'怎么算每次的重量？',options:['样本数乘单件重量','直接称重']};
 const replies=[{registerQuestions:[question]},{tool:{...indicator,title:'测量记录'}}],calls=[];
 const api=withUnifiedIntake({modelClient:{async chat(messages){calls.push(messages);return {content:JSON.stringify(replies.shift())};}},prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})},{});
 const intake=await api.prepareIntake({text}),q=intake.questions?.[0];assert.ok(isUnifiedQuestion(q?.id));assert.equal(q.text,question.text);
 const userMessages=[{id:'source.user.1',text},{id:'source.user.intakeAnswers',text:response}];
 const entries=[{questionId:q.id,questionStart:0,questionEnd:q.text.length,answerStart:0,answerEnd:response.length}];
 const sourceBundle={userMessages,knowledge:[{id:'knowledge.intake.questions',text:q.text,applicability:{answerSourceId:userMessages[1].id,entries}}]};
 const result=await api.draft({text:text+'\n'+response,sourceBundle});
 assert.equal(result.meta.surface.calculation.op,'multiply');assert.ok(result.validation.ok);assert.equal(calls.length,2);
 assert.ok(calls[1][0].content.includes(q.text));assert.ok(calls[1].some(m=>m.content.includes(response)));
 assert.notEqual(q.id,designedQuestions('flow',[question])[0].id);assert.equal(resumeDesigned('flow',sourceBundle,userMessages[1]),null);
 sourceBundle.knowledge[0].text='替换问题';assert.equal(resumeDesigned('register',sourceBundle,userMessages[1]),null);assert.equal(calls.length,2);
});
test('one misplaced composite key is recovered without guessing conflicting uniqueness policies',()=>{
 const plan=structuredClone(ratio);plan.fields[1].unique=plan.unique;delete plan.unique;
 const {draft}=registerDraft('登记路况',{...plan,title:'路况表'});
 assert.deepEqual(draft.presentation.surface.unique,['area','code']);assert.equal(plan.fields[1].unique.length,2);
 assert.throws(()=>registerDraft('登记路况',{...plan,title:'路况表',unique:['area']}));
});
test('invalid measurements never create a row, stale edit or empty indicator',t=>{
 const plan=structuredClone(indicator);plan.calculation.op='divide';
 const {run,project}=setup(t,plan);
 const reading={id:'r',site:'南',day:20000,n:5,total:6,value:125,state:'正常'};
 run('create',{...reading,value:0},'denied');run('create',reading);
 run('edit',{...reading,total:2},'denied');run('threshold1',{value:-1},'denied');
 assert.equal(project().rows.length,1);assert.equal(project().rows[0].computed,4);
});
import {canStartActivity,requiresActivityAnalysis,recordBasedReminder} from '../server/core/activity-intake.mjs';
test('the latest persisted observation or a dated record triggers a cue, not a repeating timer',()=>{
 for(const text of ['想记每批测量并根据最新一次提醒。','按上次保养日期提醒','Alert based on the latest entry']){
  assert.equal(recordBasedReminder(text),true,text);assert.equal(canStartActivity({text,quickPrototype:true}),false,text);
 }
 for(const text of ['每60分钟提醒一次','每天记录体温，只有本人可见','记录每批的最新值，每隔60分钟提醒我','Email an alert based on the latest entry'])assert.equal(recordBasedReminder(text),false,text);
 assert.equal(requiresActivityAnalysis('每天记录体温，只有本人可见'),true);
});
import {checkedDesignCard} from '../server/core/question-group.mjs';
import {registerFacets} from '../server/requirements/space/register.mjs';
test('exact field filters remain available when the model only chose full-text search',()=>{
 const plan={...recency,fields:[...recency.fields,f('grouping','分类'),f('tag','备注','text',{optional:true})],search:['name','grouping']};
 const rows=[{id:'a',name:'北',grouping:'南',service:80,tag:''},{id:'b',name:'南',grouping:'北',service:85,tag:'南'},{id:'c',name:'南区',grouping:'南区',service:88,tag:'南'}];
 const original=structuredClone(plan),all=registerFacets(plan,rows);assert.deepEqual(all.map(g=>g.key),['name','grouping']);
 const visible=projectRegister({plan,rows},{day:115,scope:'南',filterField:'grouping'});assert.deepEqual(visible.rows.map(r=>r.row.id),['a']);assert.equal(visible.stale,1);
 assert.equal(projectRegister({plan,rows},{day:115,scope:'南',filterField:'tag'}).rows.length,3);
 assert.equal(projectRegister({plan,rows},{day:115,search:'南'}).rows.length,3);assert.deepEqual(plan,original);
});
test('latest on the same day follows entry order, unaffected by sorting the displayed rows',()=>{
 const plan={...indicator,sort:{field:'n',order:'asc'}};
 const rows=[{site:'东',day:90,id:'first',n:4},{site:'东',day:90,id:'second',n:0}];
 const visible=projectRegister({plan,rows},{day:100});assert.equal(visible.latest[0].row.id,'second');
});
test('designed intake cards support one to four original-language questions with exact visible choices, never hidden answers',()=>{
 for(const kind of ['register','flow']){
  const list=Array.from({length:4},(_,i)=>({text:`第${i+1}个条件该如何判断？`,options:['有数据','缺数据','已作废','暂不判断']}));
  const questions=designedQuestions(kind,list);assert.deepEqual(checkedDesignCard(questions),questions);
  const changed=structuredClone(questions);changed[0].options[1].text='完全不同的业务条件';assert.equal(checkedDesignCard(changed),null);
  assert.equal(checkedDesignCard(questions.toReversed()),null);assert.equal(designedQuestions(kind,[...list,list[0]]),null);
 }
});
const area={...base,item:'订单',fields:[f('ref','名称'),f('len','长','decimal',{digits:2,min:0.01}),f('width','宽','decimal',{digits:2,min:0.01}),f('layers','层数','integer',{min:1}),f('day','上次核对','date',{pastOnly:true})],
 calculation:{label:'总面积',formula:'len * width * layers / 10000',digits:2,unit:'平方米'},elapsed:{date:'day',comparison:'gte',days:7,label:'请核对',action:'已核对'}};
const rounds={...base,item:'样本',fields:[f('title','编号')],stages:['待查','完成'],move:[role],log:{action:'记录查看',item:'查看',roles:[role],oncePerDay:true}};
test('one expression and one elapsed date can coexist without a manually entered duration or result',t=>{
 const {read,run,project}=setup(t,area);const entry={id:'I',ref:'A',len:12050,width:5000,layers:3,day:20026};
 run('create',entry);const first=project().rows[0];assert.equal(first.computed,1.81);assert.equal(first.stale,false);
 run('edit',{...entry,day:20025,len:12000});const second=project().rows[0];assert.equal(second.computed,1.8);assert.equal(second.stale,true);
 for(const width of [0,-10])run('edit',{...entry,width},'denied');
 assert.equal(project().rows[0].computed,1.8);run('touch',{id:'I'});
 const date=new Date();assert.equal(project({day:Math.floor((+date-date.getTimezoneOffset()*60000)/86400000)}).rows[0].elapsed,0);
 assert.equal(read().surface.rows[0].len,12000);
 for(const formula of ['unknown+2','len ** width','len = 0','len + day','ref * 2','len > 1','10'])assert.equal(validRegister({...area,calculation:{...area.calculation,formula}}),false,formula);
});
test('a zero divisor in a composed formula refuses a save with unchanged data',t=>{
 const plan={...area,calculation:{label:'每组数值',formula:'len * width / (layers - 2)'}};
 const {run,project}=setup(t,plan);const row={id:'I',ref:'Z',len:125,width:100,layers:3,day:20022};run('create',row);
 run('edit',{...row,layers:2},'denied');assert.equal(project().rows[0].computed,1.25);
});
test('dated occurrences bind the current person and one parent, reject duplicate day for that object and retain last by date',t=>{
 const {read,run,switchTo,project}=setup(t,rounds);
 for(const id of ['A','B'])run('create',{id,title:'同名'});
 const put=(id,day,expected)=>run('log',{id,day,event:'client-value'},expected);
 put('A',20001);switchTo(2);put('A',20001,'denied');put('A',20003);put('B',20003);put('A',20002);put('X',20002,'denied');put('A',28000,'denied');
 const a=project().rows[0],b=project().rows[1];assert.equal(a.events.length,3);assert.equal(b.events.length,1);assert.equal(a.events[0].day,20003);
 assert.notEqual(a.events[0].actor,a.events.at(-1).actor);assert.equal(b.events[0].actor,a.events[0].actor);
 assert.ok(a.events.every(v=>v.record==='A'&&v.at>0&&v.id!=='client-value'));
 run('stage',{id:'B',stage:'完成'});assert.equal(project().rows[0].row.stage,'待查');assert.equal(read().flowCheck.status,'passed');
});
test('same-day repetitions are allowed unless explicitly prohibited, and their dates follow one selected record',t=>{
 const plan={...rounds,log:{...rounds.log,oncePerDay:false},remove:[role]};const {read,run,project}=setup(t,plan);
 for(const id of ['a','b'])run('create',{id,title:'相同内容'});
 for(const id of ['a','b','a'])run('log',{id,day:20001});assert.equal(project().rows[0].events.length,2);
 run('remove',{id:'a'});assert.equal(read().surface.events.length,1);assert.equal(read().surface.events[0].record,'b');
});

test('an event per selected object is not a personal daily total, while real timers and restrictive policies keep their route',()=>{
 for(const text of ['两位同事分别记录到访，每个地点每天一次。','多人记录领用，每件工具每天一次','Log each room visit once per day','每天记录每台设备的巡查人']){
  assert.equal(canStartActivity({quickPrototype:true,text}),false,text);assert.equal(requiresActivityAnalysis(text),false,text);
 }
 for(const text of ['记录每天喝水量和最近七天的总量','Log my daily total','记录每天的工作时长'])assert.equal(canStartActivity({quickPrototype:true,text}),true,text);
 for(const text of ['每天记录每件作品，仅限本人可见','每天记录每台设备，邮件提醒管理员','每个工位每天记录一次，主管审批','每天给每台设备记录一次，要求附件'])assert.equal(requiresActivityAnalysis(text),true,text);
});

import {splitInputClauses} from '../server/requirements/space/drafting/draft-schema.mjs';
import {buildInitialIntake,requireInitialIntakeConfirmation,initialIntakeSources} from '../server/requirements/space/hci/initial-intake.mjs';
import {canonicalHash} from '../server/requirements/identity.mjs';
test('a one-character unit, a number, or a letter stays paired with its question as a verbatim user clause',()=>{
 const qs=designedQuestions('register',[{text:'以什么单位计？',options:['升','克']},{text:'最少需要多少？',options:['1','2']},{text:'Which line?',options:['A','B']}]);
 const text='记录多个货柜的容量。',projectId='project',requestId='intake.first',payload={text},initialIntake={userMaterials:[]};
 const intake=buildInitialIntake({projectId,requestId,questions:qs,inputHash:canonicalHash(payload),frozenContext:initialIntake});
 const original={text,payload,requestId,initialIntake,status:'intake-clarification',result:{intake}};
 const answers=qs.map(q=>({questionId:q.id,text:q.options[0].text}));
 const accept=answers=>requireInitialIntakeConfirmation({original,projectId,hasSpace:false,input:{intakeHash:intake.hash,answers}});
 assert.equal(accept(answers),original);
 const {userMessages:[m],questions:[q]}=initialIntakeSources(original,answers);
 assert.equal(m.text,'升\n1\nA');assert.deepEqual(splitInputClauses(m.text).map(c=>c.text),['升','1','A']);
 for(const [i,e] of q.applicability.entries.entries())assert.equal(m.text.slice(e.answerStart,e.answerEnd),answers[i].text);
 const result=resumeDesigned('register',{userMessages:[{text},m],knowledge:[q]},m);assert.equal(result.answer,m.text);
 for(const missing of ['','  ','。',';','\n'])assert.throws(()=>accept([{...answers[0],text:missing},...answers.slice(1)]),e=>e.code.startsWith('INITIAL_INTAKE_ANSWERS_'));
 const {draft}=registerDraft([text,m.text].join('\n'),{...area,title:'核算'}),{space}=compileDraft(draft);
 const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.equal(gate.ok,true,JSON.stringify(gate.diagnostics.slice(0,3)));
 assert.deepEqual(space.sourceLedger.clauses.slice(-3).map(c=>c.text),['升','1','A']);
 const value='X\nA.\n0\n编号\n。';for(const c of splitInputClauses(value))assert.equal(value.slice(c.start,c.end),c.text);
});

import * as registers from '../server/requirements/space/register.mjs';
test('a missing last-event date leaves only that cue undecided, keeps its calculation, and never aliases the epoch',t=>{
 const optional={...area,history:true,fields:area.fields.map(f=>f.key==='day'?{...f,optional:true}:f)};
 const {read,run,project}=setup(t,optional),missing=registers.missingRegisterDay;
 const row={ref:'样例',len:12000,width:5000,layers:3};
 run('create',{...row,id:'missing',day:missing});run('create',{...row,id:'epoch',day:0});run('create',{...row,id:'first',day:-719162});
 assert.equal(registers.registerText(optional.fields.at(-1),missing),'');assert.equal(registers.registerText(optional.fields.at(-1),0),'1970-01-01');
 assert.equal(registers.registerText(optional.fields.at(-1),-719162),'0001-01-01');
 assert.deepEqual(project().rows.map(i=>i.row.id),['first','epoch','missing']);
 const empty=project().rows.at(-1);assert.equal(empty.computed,1.8);assert.equal(empty.elapsed,null);assert.equal(empty.stale,false);assert.equal(project().stale,2);assert.equal(project().undated,1);
 run('edit',{...row,id:'missing',day:missing-1},'denied');run('edit',{...row,id:'missing',day:20025});assert.equal(project().stale,3);
 run('edit',{...row,id:'missing',day:missing});run('touch',{id:'missing'});assert.equal(project().undated,0);assert.notEqual(read().surface.changes.at(-1).day,missing);
 const strict=setup(t,area);strict.run('create',{...row,id:'bad',day:missing},'denied');
 assert.equal(validRegister({...optional,latest:{by:'ref',date:'day'}}),false);
 assert.equal(validRegister({...optional,elapsed:undefined,deadline:{date:'day',days:3}}),false);
});

test('an isolated second actor can read the actual event, owner, day, history and last-event update with zero trial writes',t=>{
 for(const p of [rounds,{...rounds,history:true},ratio,area,recency,indicator]){
  const {read}=setup(t,p);const {flowCheck,surface}=read();const probe=flowCheck.scenarios.find(s=>s.independent);
  assert.ok(probe,p.item);assert.equal(probe.status,'passed',JSON.stringify(probe.steps.filter(s=>s.reason)));
  assert.equal(surface.rows.length,0);assert.equal(surface.events?.length??0,0);assert.equal(surface.changes?.length??0,0);
  assert.ok(probe.steps.some(s=>s.stage==='savedRow'&&s.matchesExpected&&s.changed===false));
  if(p.history)assert.ok(probe.steps.some(s=>s.stage==='snapshots'&&s.matchesExpected));
  if(p.log){
   assert.ok(probe.steps.some(s=>s.stage==='logAgain'&&s.status==='denied'&&!s.changed));
   assert.ok(probe.steps.some(s=>s.stage==='readLog'&&s.observedRows===2&&s.comparedColumns.includes('actor')&&s.comparedColumns.includes('record')));
  }
  if(p.elapsed?.action)assert.ok(probe.steps.some(s=>s.stage==='updatedDay'&&s.matchesExpected));
  assert.ok(!JSON.stringify(probe).includes('trial.actor.'));assert.equal(read().worldHash,read().worldHash);
 }
});
test('changing only the stored operator, parent key or timestamp can satisfy write examples, but never independent readback',t=>{
 for(const [field,type,value] of [['actor','text','Someone else'],['record','text','A'],['at','integer',3]]){
  const {draft}=registerDraft('记录每次到访。',{...rounds,title:'到访登记'});
  const log=draft.actions.find(a=>a.id==='action.interaction.log');log.effects[0].expr.appendRecord[field]={literal:{type,value,...(type==='integer'?{unit:'1'}:{})}};
  const check=validateDraft(draft,{inputText:draft.inputText});assert.ok(check.valid,JSON.stringify(check.diagnostics.slice(0,2)));
  const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.ok(gate.ok,JSON.stringify(gate.diagnostics.slice(0,2)));
  const dir=createTempDir('register-probe-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const {flowCheck,surface}=readPrototypeTrial(dir);assert.equal(flowCheck.scenarios[0].status,'passed');assert.equal(flowCheck.status,'failed',field);
  assert.equal(flowCheck.scenarios.at(-1).steps.find(s=>s.reason)?.reason,'readback');assert.deepEqual(surface.events,[]);
 }
});


import {changeSurface} from '../server/core/surface-change.mjs';
function amendments(ctx){
 const params={projectId:'demo',modelClient:{async chat(){throw Error('Unexpected model request.')}}};
 return async text=>{
  const before=ctx.read(),{revision,hash}=before.working,working={revision,hash};
  const result=await changeSurface(ctx.dir,{mode:'preview',working,text},params);
  assert.equal(ctx.read().worldHash,before.worldHash);assert.equal(ctx.read().working.hash,hash);assert.equal(result.usage,null);
  return {...result,apply:()=>changeSurface(ctx.dir,{mode:'adopt',working,text,requestId:'test.'+randomUUID(),receipt:result.receipt},params)};
 };
}
test('two local amendments keep history, optional fields, event actors and existing write rules intact',async t=>{
 const ctx=setup(t,{...rounds,history:true}),{run,read,switchTo}=ctx,preview=amendments(ctx);
 run('create',{id:'U',title:'甲'});switchTo(2);run('log',{id:'U',day:20004});run('stage',{id:'U',stage:'完成'});
 const saved=read().surface,one=await preview('加一列可选文本「备注」。');
 assert.deepEqual(one.rule,{optional:'备注'});assert.deepEqual(read().surface,saved);await one.apply();
 const after=read().surface,k=after.plan.fields.at(-1).key;
 assert.deepEqual(after.rows,saved.rows.map(row=>({...row,[k]:''})));assert.deepEqual(after.changes,saved.changes.map(row=>({...row,[k]:''})));assert.deepEqual(after.events,saved.events);
 run('edit',{id:'U',title:'甲',[k]:'保留'});const two=await preview('Add an optional text field called LocationNote.');await two.apply();
 const now=read().surface,j=now.plan.fields.at(-1).key;assert.notEqual(k,j);assert.equal(now.rows[0][k],'保留');assert.equal(now.changes.at(-1)[k],'保留');assert.equal(now.changes.at(-1)[j],'');
 assert.equal(read().flowCheck.status,'passed');run('log',{id:'U',day:20004},'denied');run('create',{id:'V',title:'',[k]:'ok',[j]:'x'},'denied');
 run('edit',{id:'U',title:'甲',[k]:'保留',[j]:'new'});assert.equal(read().surface.changes.at(-1)[j],'new');
});
test('an exact elapsed rule change previews locally, requires adoption, preserves the original date and detects a stale preview',async t=>{
 const ctx=setup(t,recency),{run,read,project}=ctx,preview=amendments(ctx);
 const now=new Date(),day=Math.floor((+now-now.getTimezoneOffset()*60000)/86400000);
 run('create',{id:'U',name:'A',service:day-14});assert.equal(project({day}).stale,0);
 const snapshot=read().surface.rows,first=await preview('把提醒改成满 14 天。');assert.equal(project({day}).stale,0);
 assert.deepEqual(first.rule,{elapsed:{comparison:'gte',days:14}});assert.equal(first.impact.before,0);assert.equal(first.impact.after,1);assert.equal(first.impact.evaluated,1);await first.apply();assert.equal(project({day}).stale,1);assert.deepEqual(read().surface.rows,snapshot);
 const second=await preview('超过14天再提醒');await second.apply();assert.equal(project({day}).stale,0);
 const stale=await preview('Change the reminder to 7 days.');run('create',{id:'B',name:'B',service:day-13});await assert.rejects(stale.apply(),{code:'EVOLUTION_WORK_STALE'});assert.equal(read().surface.plan.elapsed.days,14);
});
test('local register edits only cover the complete statement and the exact previous days if stated',async()=>{
 const {localRegisterChange:parse}=await import('../server/core/register-intake.mjs');
 assert.deepEqual(parse(recency,'把提醒从30天改成15天'),{elapsed:{days:15,comparison:'gt'}});
 assert.deepEqual(parse(recency,'按名称筛选。'),{filterBy:'name'});
 assert.deepEqual(parse(recency,'按维护日期降序排列'),{sort:{field:'service',order:'desc'}});
 assert.deepEqual(parse(recency,'Add an optional text field called Notes.'),{optional:'Notes'});
 for(const text of ['加一列必填备注','把提醒从50天改成15天','满14天提醒并通知所有人','按名称筛选，只允许本人查看','按名称筛选再删除已完成的','Add a required text field called Notes.','Add an optional text field called Notes and delete existing entries.'])assert.ok(!parse(recency,text),text);
});
test('a date filter uses calendar labels and keeps missing dates distinct from the epoch',()=>{
 const plan={...area,filterBy:'day',fields:area.fields.map(f=>f.key==='day'?{...f,optional:true}:f)};
 const data={plan,rows:[{id:'X',day:0},{id:'Y',day:registers.missingRegisterDay}]};
 const options=projectRegister(data,{day:0}).groups;
 assert.deepEqual(options.map(o=>o.label),['1970-01-01','—']);
 assert.equal(projectRegister(data,{day:0,scope:options[1].value}).rows[0].row.id,'Y');
});

test('an allowed RDL example cannot pass the trial if the real form rejects the formula, date, code or event day',t=>{
 const now=new Date(),future=Math.floor((+now-now.getTimezoneOffset()*60000)/86400000)+1;
 const byCode={...rounds,fields:[f('title','编号','text',{format:'code'})]};
 const division={...area,calculation:{label:'每组数值',formula:'len * width / (layers - 2)'}};
 for(const [p,slot,value] of [[division,'create.layers',2],[area,'create.day',future],[byCode,'create.title','A B'],[rounds,'log.day',future]]){
  const {draft}=registerDraft('按对象登记。',{...p,title:'登记'}),steps=draft.scenarios[0].steps;
  for(const step of steps)if(Object.hasOwn(step.input,slot))step.input[slot]=value;
  assert.ok(validateDraft(draft,{inputText:draft.inputText}).valid);
  const {space}=compileDraft(draft);assert.ok(validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id}).ok,slot);
  const dir=createTempDir('register-example-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const {flowCheck,surface}=readPrototypeTrial(dir),scenario=flowCheck.scenarios[0];
  assert.equal(scenario.status,'failed',slot);const denial=scenario.steps.find(s=>s.expected==='allowed'&&s.status==='denied');
  assert.equal(denial?.changed,false,slot);assert.equal(flowCheck.scenarios.at(-1).status,'passed');assert.deepEqual(surface.rows,[]);
 }
});
test('a valid formula need not work with all numeric sample fields equal to one',t=>{
 for(const formula of ['len * width / (layers - 1)','layers / (len - width)']){
  const plan={...area,calculation:{label:'每组数值',formula}};
  const {read,run}=setup(t,plan);assert.equal(read().flowCheck.status,'passed',formula);
  run('create',{id:'I',ref:'Z',len:100,width:100,layers:1,day:20022},'denied');
  run('create',{id:'I',ref:'Z',len:125,width:100,layers:3,day:20022});
 }
});
test('a constrained sample respects ordered counts before the first isolated readback',t=>{
 const plan={...indicator,fields:indicator.fields.map(field=>field.key==='n'?{...field,min:7}:field)};
 assert.equal(setup(t,plan).read().flowCheck.status,'passed');
});

test('an explicit requirement change is reversible without manufacturing past dates, notes, history or events',async t=>{
 const plan={...rounds,history:true,fields:[f('name','名称'),f('startDate','开始日期','date',{pastOnly:true}),f('note','备注')]};
 const ctx=setup(t,plan),{run,read,switchTo}=ctx,preview=amendments(ctx),missing=registers.missingRegisterDay;
 const data={id:'A',name:'第一份',startDate:20005,note:'原样'};
 run('create',data);run('log',{id:'A',day:20007});const before=read();
 const optional=await preview('请把开始日期改成选填。');assert.deepEqual(optional.rule,{required:{field:'startDate',value:false}});
 assert.deepEqual(optional.impact,{blank:0,count:1});assert.deepEqual(read().surface,before.surface);
 run('edit',{...data,startDate:missing},'denied');await optional.apply();
 assert.deepEqual(read().surface.changes,before.surface.changes);assert.deepEqual(read().surface.events,before.surface.events);
 switchTo(2);run('create',{...data,id:'B',startDate:missing});run('edit',{...data,startDate:28000},'denied');
 const tighten=await preview('开始日期改回必填');assert.deepEqual(tighten.impact,{blank:1,count:2});const blank=read();await tighten.apply();
 assert.equal(blank.worldHash,read().worldHash);assert.equal(registers.registerText(read().surface.plan.fields[1],missing),'');
 run('edit',{...data,id:'B',startDate:missing},'denied');run('edit',{...data,id:'B',startDate:20009});
 const notes=await preview('备注可以不填');await notes.apply();run('edit',{...data,note:''});
 assert.equal(read().surface.changes.at(-1).note,'');assert.equal(read().surface.events.length,1);assert.equal(read().flowCheck.status,'passed');
 await (await preview('增加一列选填文本「说明」')).apply();assert.equal(read().surface.plan.fields.length,4);
});
test('only complete, exact edits to eligible columns can change required input',async()=>{
 const {localRegisterChange:parse}=await import('../server/core/register-intake.mjs');
 const plan={...recency,fields:[...recency.fields,f('memo','Contact note','text',{optional:true})]};
 assert.deepEqual(parse(plan,'将「维护日期」设为可选'),{required:{field:'service',value:false}});
 assert.deepEqual(parse(plan,'Make Contact note required.'),{required:{field:'memo',value:true}});
 assert.deepEqual(parse(plan,'set the 维护日期 to optional'),{required:{field:'service',value:false}});
 for(const text of ['把名称改成选填','不要把维护日期设为选填','维护日期改成选填并删除旧值','把日期改成选填','Make Contact note required and remove all dates.','把维护日期改成必填'])assert.equal(parse(plan,text),undefined,text);
 for(const [p,text] of [[ratio,'区域改成选填'],[indicator,'采集日改成选填'],[indicator,'样本数改为选填'],[{...recency,elapsed:undefined,deadline:{date:'service',days:3}},'维护日期改为选填']])assert.equal(parse(p,text),undefined,text);
});

test('explicit stage role edits affect the command and readback together, never previous records, event roles or visibility',async t=>{
 const admin='负责人',clerk='记录员',p={...rounds,history:true,roles:[admin,clerk],create:[admin,clerk],edit:[admin,clerk],move:[admin],log:{...rounds.log,roles:[clerk]}};
 const ctx=setup(t,p),{run,read,dir}=ctx,preview=amendments(ctx);
 const choose=n=>{const {revision,version}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),kind:'role',roleId:`role.r${n}`});};
 run('create',{id:'A',title:'样本'});choose(2);run('log',{id:'A',day:20001});const original=read();
 run('stage',{id:'A',stage:'完成'},'denied');const both=await preview('让记录员也可以修改状态。');assert.deepEqual(both.rule,{move:[admin,clerk]});
 assert.deepEqual(read().surface,original.surface);await both.apply();assert.equal(original.worldHash,read().worldHash);
 run('stage',{id:'A',stage:'完成'});assert.equal(read().surface.changes.at(-1).actor,'trial.actor.role.r2');
 choose(1);run('log',{id:'A',day:20002},'denied');assert.equal(read().surface.rows[0].stage,'完成');
 const limit=await preview('只有记录员能改状态');await limit.apply();run('stage',{id:'A',stage:'待查'},'denied');
 assert.equal(read().flowCheck.status,'passed');assert.ok(read().flowCheck.scenarios.at(-1).steps.some(s=>s.stage==='restrictedStage'&&s.status==='denied'&&s.roleId==='role.r1'&&!s.changed));
 choose(2);run('stage',{id:'A',stage:'待查'});assert.deepEqual(read().surface.events,original.surface.events);
 await (await preview('加一列可选文本「备注」')).apply();assert.equal(read().flowCheck.status,'passed');assert.deepEqual(read().surface.plan.move,[clerk]);
});
test('a role correction requires a complete action, an existing unambiguous role and an existing status workflow',async()=>{
 const {localRegisterChange:parse}=await import('../server/core/register-intake.mjs');
 const p={...rounds,roles:['管理员','记录员','同事'],move:['管理员']};
 assert.deepEqual(parse(p,'记录员也能改状态'),{move:['管理员','记录员']});assert.deepEqual(parse(p,'只允许同事调整状态'),{move:['同事']});
 assert.deepEqual(parse(p,'Allow 记录员 to also change status.'),{move:['管理员','记录员']});assert.deepEqual(parse(p,'Only 同事 can change the status.'),{move:['同事']});
 for(const text of ['所有人都能改','记录员能改状态吗','允许新用户也能改状态','不让记录员也能修改状态','记录员也可以修改状态并删除全部','同事也可以改状态，且只能看自己的记录','只有管理员能改状态','移除管理员','管理员也能删除记录','记录员也可以改审批状态'])assert.equal(parse(p,text),undefined,text);
 assert.equal(parse({...p,move:[]},'让记录员也可以修改状态'),undefined);
});

test('independent display probes catch a shifted cutoff, stale latest row, invalid total, wrong operation or stale event owner',async t=>{
 const {registerProjectionChecks}=await import('../server/requirements/space/hci/register-readback.mjs');
 for(const [p,key,damage] of [
  [recency,'elapsedEdge',v=>{v.rows[0].stale=!v.rows[0].stale;}],
  [ratio,'shareCount',v=>{v.share.total++;}],
  [indicator,'latestRow',v=>{if(v.rows.length>1)v.latest[0]=v.rows.at(-1);}],
  [indicator,'computedValue',v=>{v.rows[0].computed*=2;}],
  [rounds,'eventOrder',v=>{v.rows[0].events.reverse();}]
 ]){
  const {read,run}=setup(t,p),probe=read().flowCheck.scenarios.at(-1);assert.ok(probe.steps.some(s=>s.stage===key&&s.matchesExpected),key);
  const row=p===recency?{name:'记录',service:20000}:p===ratio?{area:'东',code:'K',condition:'封闭',note:''}:p===rounds?{title:'A'}:{site:'东',day:20000,n:4,total:5,value:125,state:'正常'};
  run('create',{id:'R',...row});if(p===rounds)for(const day of [20000,20001])run('log',{id:'R',day});
  const surface=read().surface,original=structuredClone(surface);
  const checks=registerProjectionChecks(surface,(...args)=>{const v=projectRegister(...args);damage(v);return v;});
  assert.equal(checks.find(r=>r.stage===key)?.matchesExpected,false,key);assert.deepEqual(surface,original);
  assert.ok(registerProjectionChecks(surface).every(r=>r.matchesExpected));
 }
});

test('a date on a record is not a daily measure; alerts and approvals still need their own handling',()=>{
  const examples=['记下寄存日期，寄存当天算第1天，满7天才可以标为逾期，不能提前标。',
    '记录送检日期，首日不计，第4天才能取回，不得当天取回。','记录入库日期，入库当天是第一天，第3天可出库。'];
  for(const text of examples){
    assert.equal(canStartActivity({quickPrototype:true,text}),false,text);
    assert.equal(requiresActivityAnalysis(text),false,text);
  }
  for(const end of ['需主管审批','邮件推送','每天提醒我检查','每隔30分钟提醒']){
    const text=examples[0]+end;
    assert.equal(canStartActivity({quickPrototype:true,text}),false,text);
    assert.equal(requiresActivityAnalysis(text),true,text);
  }
  for(const text of ['记下当天喝水量。','每天记录体重，显示最近7天。','每隔30分钟提醒我喝水。']){
    assert.equal(canStartActivity({quickPrototype:true,text}),true,text);
  }
});
