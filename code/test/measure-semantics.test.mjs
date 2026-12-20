import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Store} from '../agent-v1/server/store.mjs';
import {createTempDir,removeTempDir} from '../agent-v1/tests/helpers.mjs';
import {createSpaceRecord} from '../agent-v1/server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {validateDraft} from '../agent-v1/server/requirements/space/drafting/draft-schema.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../agent-v1/server/requirements/space/drafting/draft-gate.mjs';
import {canStartActivity,requiresActivityAnalysis,compileActivity,withActivityIntake} from '../agent-v1/server/core/activity-intake.mjs';
import {createActivityView} from '../agent-v1/ui/studio/activity-prototype.js';
import {dailyReport,dayKey} from '../agent-v1/ui/shared/activity-data.js';

const receipt=(name,folder='probes')=>JSON.parse(readFileSync(new URL(`../../proposal/evidence/2026-12-15-${folder}/${name}.json`,import.meta.url),'utf8'));
const today='2026-12-15',yesterday='2026-12-14',now=new Date(2026,11,15,12);
const pair=(zh,en)=>({zh,en});
const temp='每天记录室外温度，最近七天看变化。';
const meter='车间每天记录电表读数，想看每天用了多少电。';
function answer(text,aggregate,changes={}){
  const reading=aggregate==='meter-delta';
  const label=reading?pair('电表读数','Meter reading'):pair('温度','Temperature');
  return {title:label,measure:{quote:text,label,unit:reading?pair('度','kWh'):pair('°C','°C'),
    aggregate,kind:reading?'nonnegative':'signed',precision:2,quick:null,goal:null,days:7,...changes},reminder:null,excluded:[]};
}
function install(t,draft){
  const checked=validateDraft(draft,{inputText:draft.inputText});
  assert.ok(checked.valid,JSON.stringify(checked.diagnostics.slice(0,4)));
  const {space}=compileDraft(draft);
  const gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});
  assert.ok(gate.ok,JSON.stringify(gate.diagnostics.slice(0,4)));
  const root=createTempDir('measure-');t.after(()=>removeTempDir(root));
  const store=new Store({dataRoot:root});
  const dir=store.projectDir(store.createProject({title:'measure'}).id);
  createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir,{});
  const log=(amount,date=today,extra={},status='allowed')=>{
    const prior=read(),op=extra.rowId?'edit':'add';
    const input=Object.fromEntries(Object.entries({date,amount,...extra}).map(([key,v])=>[`${op}.${key}`,v]));
    const result=updatePrototypeTrial(dir,{}, {kind:'command',actionId:`action.collection.${op}`,input,
      version:prior.version,working:prior.working,expectedRevision:prior.revision,requestId:`log-${prior.revision}`});
    assert.equal(result.last.status,status,JSON.stringify(result.last));
    if(status==='denied')assert.equal(result.worldHash,prior.worldHash);
    return result.activity;
  };
  return {read,log};
}
const report=a=>dailyReport(a.rows,a.goal,a.measure.days,now,a.measure);

test('archived C and D have the same positive kind but only C may add 20 and 22',t=>{
  for(const key of ['C','D']){
    const {input,extract}=receipt('first-'+key),{steps}=receipt('trial-'+key);
    assert.equal(extract.measure.kind,'positive');
    const {read,log}=install(t,compileActivity(input,extract));
    for(const {n,day} of steps.filter(x=>x.name==='log'))log(n,day);
    const a=read().activity,r=report(a);
    assert.equal(r.days.length,7);
    assert.equal(a.basis.days,'七');
    if(key==='C'){
      assert.equal(r.total,42);assert.equal(r.days.at(-2).total,3);
      assert.equal(report(log(4,yesterday)).days.at(-2).total,7);
      assert.equal(report(read().activity).total,42);
    }else{
      assert.equal(steps.at(-1).value,'42'); // the archived failure, never the new expectation
      assert.equal(a.measure.aggregate,'observations');assert.equal(a.quick,null);
      assert.equal(r.total,null);assert.equal(r.days[0].status,'missing');assert.equal(r.days[0].total,null);
      assert.deepEqual(r.days.at(-1).points.map(p=>p.amount),[20,22]);
      assert.deepEqual(a.series.map(day=>day.points.map(p=>p.amount)),[[21],[20,22]]);
    }
  }
});

test('observations keep negative decimals, true zero, date order and corrections after reloading',t=>{
  const {read,log}=install(t,compileActivity(temp,answer(temp,'observations')));
  log(0);log(-2.75,yesterday);log(1.2);log(8,'2024-02-29');
  for(const [n,d] of [[null,today],['',today],[0.001,today],[5,'2026-02-29'],[5,'2026-13-01'],[5,'2026-1-5']])log(n,d,{},'denied');
  log(9,'2026-04-31',{rowId:2},'denied');
  const r=report(read().activity);
  assert.deepEqual(r.days.at(-1).points.map(p=>p.amount),[0,1.2]);
  assert.equal(r.days.at(-2).points[0].amount,-2.75);
  assert.equal(r.days.at(-3).status,'missing');
  log(-1.25,yesterday,{rowId:2});
  assert.deepEqual(read().activity.rows.map(r=>r.amount),[0,-1.25,1.2,8]);
  assert.equal(report(read().activity).days.at(-2).points[0].amount,-1.25);
});

test('O originally declined. A synthetic answer produces only supported adjacent usage, also after backfill',t=>{
  const raw=receipt('first-O');assert.equal(raw.input,meter);assert.equal(raw.extract.unsupported,true);
  assert.throws(()=>compileActivity(raw.input,raw.extract));
  const {read,log}=install(t,compileActivity(meter,answer(meter,'meter-delta')));
  const device={device:'A',minute:480};
  const first=log(100,'2026-12-13',device).series[0];
  assert.equal(first.status,'baseline');assert.equal(first.total,null);
  const gap=log(115,today,device).series.at(-1);
  assert.equal(gap.total,null);assert.equal(gap.points[0].delta,15);assert.equal(gap.points[0].from,'2026-12-13');
  assert.equal(report(read().activity).days.at(-2).status,'missing');
  log(100,yesterday,device);
  assert.deepEqual(read().activity.series.map(d=>d.total),[null,0,15]);
  log(101.05,yesterday,{...device,rowId:3});
  assert.deepEqual(read().activity.series.map(d=>d.total),[null,1.05,13.95]);
  log(-1,today,device,'denied');log(1,today,{...device,minute:1440},'denied');
  log(2,today,device,'denied');
  log(3,'2026-12-16',device);log(8,'2026-12-17',device);
  log(900,'2026-12-18',{device:'B',minute:480});
  const series=read().activity.series;
  assert.deepEqual(series.slice(-3).map(d=>[d.status,d.total]),[['rollback',null],['pending',null],['baseline',null]]);
  assert.equal(series.at(-1).points[0].delta,null);
});

test('meter intervals with irregular times or multiple devices never fabricate a single daily amount',t=>{
  const {log,read}=install(t,compileActivity(meter,answer(meter,'meter-delta')));
  log(100,yesterday,{device:'A',minute:60});log(114,today,{device:'A',minute:120});
  log(110,today,{device:'A',minute:90});log(900,today,{device:'B',minute:60});
  const d=read().activity.series.at(-1);
  assert.equal(d.total,null);
  assert.deepEqual(d.points.filter(p=>p.device==='A').map(p=>[p.status,p.delta]),[['interval',10],['interval',4]]);
  assert.equal(d.points.find(p=>p.device==='B').status,'baseline');
});

test('new structured turn supports decimals on daily increments, no new route for a standalone distance list',async t=>{
  const text='每天记录跑步距离，按天合计，单位公里，保留两位小数，最近7天。';
  assert.equal(canStartActivity({text,quickPrototype:true}),true);
  assert.equal(canStartActivity({text:receipt('first-R').input,quickPrototype:true}),false);
  const synthetic=answer(text,'daily-sum',{label:pair('距离','Distance'),unit:pair('公里','km'),kind:'positive',quick:1,goal:3});
  let calls=0;
  const intake=withActivityIntake({modelClient:{chat:async()=>{calls++;return {content:JSON.stringify(synthetic)};}}});
  const request=await intake.prepareIntake({text});assert.deepEqual(request.questions,[]);
  const {draft}=await intake.draft({text,sourceBundle:{userMessages:[text]}});assert.equal(calls,1);
  const {log,read}=install(t,draft);
  log(0.1);log(0.2);assert.equal(report(read().activity).total,0.3);
  log(2.75);log(2.751,today,{},'denied');
  assert.equal(report(read().activity).total,3.05);
  assert.equal(report(read().activity).remaining,0);
  assert.throws(()=>compileActivity(text,{...synthetic,measure:{...synthetic.measure,precision:1}}));
});

test('contradictory sums, changed units and unsafe shortcuts cannot silently change the meaning',()=>{
  const d=receipt('first-D'),c=receipt('first-C');
  assert.throws(()=>compileActivity(d.input,{...d.extract,measure:{...d.extract.measure,aggregate:'daily-sum'}}));
  assert.throws(()=>compileActivity(c.input,{...c.extract,measure:{...c.extract.measure,aggregate:'observations'}}));
  assert.throws(()=>compileActivity(temp,answer(temp,'observations',{days:14})));
  assert.throws(()=>compileActivity(temp,answer(temp,'observations',{unit:pair('公里','km')})));
  for(const text of ['每天记录温度，超过30度提醒','每天记录电表读数，按阶梯价结算','每天记录温度，计算日均值','每天记录体温，只有本人可见']){
    assert.equal(canStartActivity({quickPrototype:true,text}),false,text);assert.equal(requiresActivityAnalysis(text),true,text);
  }
  const draft=compileActivity(d.input,d.extract);draft.presentation.activity.measure.aggregate='daily-sum';
  assert.equal(validateDraft(draft,{inputText:d.input}).valid,false);
});

test('historical water, reminder and quick entry remain daily quantities',t=>{
  const {input,answer}=receipt('first','activities').cases.C;
  const {read,log}=install(t,compileActivity(input,answer));
  log(250);log(300);log(0,today,{},'denied');
  const a=read().activity,r=report(a);
  assert.equal(a.quick,250);assert.equal(a.minutes,60);assert.equal(r.total,550);assert.equal(r.remaining,950);
  assert.equal(a.measure.aggregate,'daily-sum');
});

test('missing days and present but unknown readings are distinct from measured zero',()=>{
  const m=answer(temp,'observations').measure;
  const r=dailyReport([{date:yesterday,amount:null},{date:today,amount:0}],null,3,now,m);
  assert.deepEqual(r.days.map(d=>d.status),['missing','unknown','observed']);
  assert.equal(r.days.at(-1).points[0].amount,0);
});

test('legacy temperature binding opens with a suggested correction and keeps its source amounts',t=>{
  const {input,extract}=receipt('first-D');
  const old=compileActivity(input.replace('水温','产量'),{...extract,measure:{...extract.measure,quote:'每天记录鱼缸产量',unit:pair('件','items')}});
  // Reconstruct the pre-v3 closed binding with its positive integer controls.
  old.inputText=input;old.sources[0].text=input;
  old.clauses[0].text=old.clauses[0].text.replace('产量','水温');
  old.presentation.activity.measure={...extract.measure,aggregate:'daily-sum'};
  old.presentation.activity.basis={goal:null,minutes:null,unit:null,days:null,quick:null};
  const {log,read}=install(t,old);log(20);log(22);
  const a=read().activity;
  assert.equal(a.measure.aggregate,'daily-sum');assert.equal(a.suggestedAggregate,'observations');
  assert.deepEqual(a.rows.map(r=>r.amount),[20,22]);assert.equal(a.series[0].total,null);
});

test('a level, a consumption amount and a cumulative meter are different in short CN and EN requests',()=>{
  const examples=[['每天记录湿度，看最近七天的变化。','observations','%'],['Log daily outdoor temperature changes.','observations','°C'],
    ['每天记录用电量，按天合计。','daily-sum','kWh'],['Record daily electricity meter readings and show daily usage.','meter-delta','kWh']];
  for(const [text,type,unit] of examples){
    const legacy=answer(text,type,{kind:'positive',unit:pair(unit,unit),quick:1});
    delete legacy.measure.aggregate;delete legacy.measure.precision;
    assert.equal(compileActivity(text,legacy).presentation.activity.measure.aggregate,type,text);
  }
});

test('the maintained engineering verifier can load the activity schema from the server module tree',async()=>{
  const {createDefaultApplicationEngineeringVerifierRegistry,createApplicationEngineeringVerifierRegistryV3}=await import('../agent-v1/server/core/application-web-sqlite-engineering-registry.mjs');
  assert.doesNotThrow(()=>createDefaultApplicationEngineeringVerifierRegistry());
  assert.doesNotThrow(()=>createApplicationEngineeringVerifierRegistryV3());
});

// Exercise the real renderer through its injected element factory. No browser,
// transport, storage or clock overrides are needed for these view assertions.
function renderActivity(t,activity,submit=()=>{}){
  const elements=[];
  function el(tag,cls='',text=''){
    const children=[],events={};
    const element={tag,cls,children,textContent:text,dataset:{},events,classList:{toggle(){}},style:{setProperty(){}},
      append(...xs){children.push(...xs);},prepend(...xs){children.unshift(...xs);},after(){},
      setAttribute(k,v){this[k]=v;},addEventListener(k,fn){events[k]=fn;},
      get valueAsNumber(){return Number(this.value);}};
    elements.push(element);return element;
  }
  const view=createActivityView({el,tr:zh=>zh,locale:'zh-CN',formKey:'test',submit});
  t.after(()=>view.stop());
  view.render({activity,busy:false,error:''});view.stop();
  return {find:id=>elements.find(e=>e.dataset.testid==='activity-'+id),elements,
    text:()=>elements.map(e=>e.textContent).join(' '),columns:elements.filter(e=>e.dataset.date)};
}
test('the log and chart both show concurrent observations, including zero, without a guessed quick button',t=>{
  const {input,extract}=receipt('first-D'),{log}=install(t,compileActivity(input,extract));
  const date=dayKey();log(20,date);log(22,date);
  const a=log(0,date),view=renderActivity(t,a);
  assert.match(view.find('total').textContent,/20.+22.+0/u);
  assert.equal(view.find('quick'),undefined);assert.equal(Number(view.find('amount').step),0.01);
  assert.equal(view.find('amount').min,undefined);assert.equal(view.columns.length,7);
  assert.match(view.columns.at(-1)['aria-label'],/20.+22.+0/u);
  assert.match(view.columns[0]['aria-label'],/缺测/u);assert.doesNotMatch(view.text(),/42/u);
  assert.ok(view.find('edit-1'));
});

test('meter view labels the baseline, daily usage and original readings separately',t=>{
  const {log}=install(t,compileActivity(meter,answer(meter,'meter-delta'))),date=new Date();
  const previous=new Date(date.getFullYear(),date.getMonth(),date.getDate()-1,12),device={device:'A',minute:480};
  log(100,dayKey(previous),device);
  const view=renderActivity(t,log(115,dayKey(date),device));
  assert.equal(view.find('total').textContent,'15');assert.match(view.text(),/基线/u);
  assert.match(view.text(),/08:00/u);assert.match(view.text(),/115/u);
  assert.equal(view.find('time').type,'time');assert.equal(view.find('device').type,'text');
  assert.equal(view.find('quick'),undefined);
});

test('decimal goal and quick defaults survive integer-only draft validation and retain their scale',t=>{
  const text='每天记录跑步距离，默认0.25公里，目标2.75公里，最近七天。';
  const synthetic=answer(text,'daily-sum',{label:pair('距离','Distance'),unit:pair('公里','km'),kind:'positive',quick:0.25,goal:2.75});
  const {read,log}=install(t,compileActivity(text,synthetic));
  const a=read().activity;
  assert.deepEqual([a.quick,a.measure.quick,a.goal,a.measure.goal],[0.25,0.25,2.75,2.75]);
  assert.equal(report(log(0.2)).remaining,2.55);
  const rounding={...synthetic,measure:{...synthetic.measure,quick:0.251}};
  assert.throws(()=>compileActivity(text,rounding));
});

test('short level and meter requests retain their meaning even without a day keyword',()=>{
  for(const [text,type] of [['记录鱼缸水温，看变化。','observations'],['记录电表读数，算相邻两次用量。','meter-delta']]){
    assert.equal(canStartActivity({quickPrototype:true,text}),true,text);
    assert.equal(compileActivity(text,answer(text,type)).presentation.activity.measure.aggregate,type);
    assert.ok(requiresActivityAnalysis(text+'超过阈值报警'));
  }
  assert.equal(canStartActivity({text:'记录每次跑步距离，比如 2.75 公里。',quickPrototype:true}),false);
});

test('precision and sign stay bound to the declared source after changing a draft',()=>{
  const text='每天记录水温，保留两位小数。';
  const draft=compileActivity(text,answer(text,'observations'));
  for(const patch of [{precision:1},{kind:'nonnegative'},{unit:pair('米','m')}]){
    const changed=structuredClone(draft);Object.assign(changed.presentation.activity.measure,patch);
    assert.equal(validateDraft(changed,{inputText:text}).valid,false,JSON.stringify(patch));
  }
});

test('Studio conversation replays C/D and synthetic O, then reads the same measurements after server restart',async t=>{
  const {startServer}=await import('../agent-v1/server/index.mjs');
  const dataRoot=createTempDir('measure-http-');
  let app,reply,calls=0;
  const modelClient={defaultSelection:{},async chat(){
    if(!reply)throw Error('Unexpected analysis during trial');
    const content=JSON.stringify(reply);reply=null;calls++;return {content};
  }};
  const start=()=>startServer({dataRoot,port:0,modelClient,env:{},loadEnv:false,engine:'v2',enableTitleGeneration:false,
    canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'}});
  t.after(async()=>{await app?.close();removeTempDir(dataRoot);});app=await start();
  const request=async(path,body)=>{
    const res=await fetch(app.baseUrl+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
    const data=await res.json();assert.equal(res.status,200,JSON.stringify(data).slice(0,360));return data;
  };
  const saved=[];
  for(const key of ['C','D','O']){
    const {input:text,extract}=receipt('first-'+key);
    const {project}=await request('/api/projects',{title:'Trial '+key});
    const base=`/api/projects/${project.id}/requirement-space`;
    reply=key==='O'?answer(text,'meter-delta'):extract;
    const {turn}=await request(base+'/conversation',{requestId:'measure-first',intent:'requirements',text,quickPrototype:true,materials:[]});
    assert.equal(turn.status,'prototype',turn.result?.code);assert.equal(turn.result.meta.promptVersion,'activity/3');
    let trial=await request(base+'/trials');
    const entries=key==='O'?[[100,yesterday],[115,today]]:key==='D'?[[-1.25,yesterday],[20,today],[22,today]]:[[20,today],[22,today]];
    for(const [n,date] of entries){
      const input={'add.date':date,'add.amount':n,...(key==='O'?{'add.device':'A','add.minute':480}:{})};
      trial=await request(base+'/trials',{kind:'command',actionId:'action.collection.add',input,requestId:`test-${trial.revision}`,
        version:trial.version,working:trial.working,expectedRevision:trial.revision});
      assert.equal(trial.last.status,'allowed');
    }
    assert.equal(trial.flowCheck.status,'passed');
    assert.equal(trial.activity.series.at(-1).total,{C:42,D:null,O:15}[key]);
    assert.deepEqual(trial.activity.rows.map(r=>r.amount),entries.map(e=>e[0]));
    assert.equal(app.store.listRuns(project.id).filter(r=>r.scope!=='requirements_candidate_only').length,0);
    saved.push([base,trial.activity.series]);
  }
  await app.close();app=await start();
  for(const [base,series] of saved)assert.deepEqual((await request(base+'/trials')).activity.series,series);
  assert.equal(calls,3);
});

test('short temperature requests preserve levels and reject omitted measures or contradictory sums',()=>{
  const text='每天测水温，看最近七天的变化。';
  assert.equal(canStartActivity({quickPrototype:true,text}),true);
  assert.equal(compileActivity(text,answer(text,'observations')).presentation.activity.measure.kind,'signed');
  for(const request of ['每天记录水温和湿度。','每天记录水温和电表读数。','每天记录水温，按天相加。']){
    assert.throws(()=>compileActivity(request,answer(request,'observations')),request);
  }
});

test('a real net zero is distinguishable from a day without entries in the daily chart',t=>{
  const text='每天记录积分变化，允许负数。';
  const {log}=install(t,compileActivity(text,answer(text,'daily-sum',{kind:'signed',precision:0,quick:1,label:pair('积分','Points'),unit:pair('分','points')})));
  const date=dayKey();log(1,date);
  const view=renderActivity(t,log(-1,date));
  assert.match(view.columns[0]['aria-label'],/无记录/u);assert.match(view.columns.at(-1)['aria-label'],/0 分/u);
  assert.doesNotMatch(view.columns.at(-1)['aria-label'],/无记录/u);
});
