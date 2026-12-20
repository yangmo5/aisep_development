import test from 'node:test';import assert from 'node:assert/strict';
import {clockField,clockLabel,clockText} from '../ui/studio/prototype-fields.js';
import {timeLayout,weekOptions} from '../ui/studio/record-time.js';
import {compileComposableRules} from '../server/core/composable-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';
const integer=(id,name)=>({id,name,type:'integer'});
const week=integer('w','周次'),day=integer('d','星期（1=周一，7=周日）');
const start=integer('a','预约开始（当日分钟数，如540=09:00）'),end=integer('b','预约结束（当日分钟数）');
const date={id:'date',type:'text',name:'日期'};
const name={id:'person',type:'text',name:'值班人'};
const cn=(a,b)=>a,en=(a,b)=>b;
test('explicit civil time annotations are not durations; pair only matching intervals',()=>{
 assert.ok(clockField(start));assert.equal(clockLabel(start.name),'预约开始');assert.equal(clockText(0),'00:00');
 for(const label of ['实际用时（分钟）','保留（分钟数，如60=1小时）','开始（当日分钟数，结束只能在当天下午）'])assert.equal(clockField(integer('k',label)),false);
 const time=timeLayout([date,start,end,integer('c','实际开始（当日分钟数）')],cn);
 const row={date:'2026-12-19',a:840,b:930,c:0};
 assert.equal(time.caption(row),'2026-12-19 · 14:00–15:30');assert.equal(time.caption({...row,a:0}),'2026-12-19 · 00:00–15:30');
 assert.equal(time.caption({...row,b:1460}),'');assert.equal(time.caption({...row,date:'无'}),'');
 assert.equal(timeLayout([date,start,integer('x','实际结束（当日分钟数）')],cn),null);
 assert.equal(timeLayout([date,start,end,integer('g','交接开始（当日分钟数）'),integer('h','交接结束（当日分钟数）')],cn),null);
});

test('week slots require an explicit numbering scheme; align names without guessing locale defaults',()=>{
 const row={w:1,d:7,person:'林'};const layout=timeLayout([name,week,day],cn);
 assert.equal(layout.caption(row),'第 1 周 · 周日');assert.equal(layout.caption({...row,d:0}),'');
 assert.equal(timeLayout([week,day,name],en).caption(row),'Week 1 · Sun');
 assert.equal(timeLayout([week,integer('d','星期'),name],cn),null);
 assert.equal(weekOptions(integer('d','星期（1=周日，7=周六）'),cn),null);
 assert.deepEqual(weekOptions(day,cn)[0],{value:1,label:'周一'});
 assert.equal(weekOptions({...day,type:'text'},cn),null);
});

function mount(t,cycle){
 const ref={key:'target',ref:'jobs',type:'text',label:'任务'};
 const spec={title:'温度记录',summary:'记录交接结果',tables:[{key:'jobs',label:'任务',fields:[
  {key:'targetTemp',type:'integer',label:'设温'}, {key:'actual',type:'integer',default:0,label:'实际温度'},
  {key:'arrival',type:'integer',default:0,label:'到达（当日分钟数）'}, {key:'stage',type:'text',default:'新建',label:'状态'}]}],
  actions:[{key:'create',label:'新建',inputs:[{key:'targetTemp',type:'integer',label:'设温'}],effects:[{op:'insert',table:'jobs',values:{targetTemp:'targetTemp'}}]},
   ...[['arrive','接收','新建','到达','arrival'],['check','测量','到达',cycle?'新建':'已测','actual']].map(([key,label,old,next,column])=>({key,label,
     inputs:[ref,{key:'v',label:'测量值',type:'integer'}],checks:[{when:`find(jobs, j => j.id == target).stage == '${old}'`,message:'阶段不对'}],
     effects:[{op:'update',table:'jobs',where:'id == target',set:{stage:`'${next}'`,[column]:'v'}}]}))],
  examples:[{name:'测量',steps:[{action:'create',input:{id:'s1',targetTemp:0},expect:'allowed'},...['arrive','check'].map(action=>({action,input:{target:'s1',v:0},expect:'allowed'}))]}]};
 const {space,diagnostics}=compileDraft(compileComposableRules('记录交接结果',spec).draft);assert.deepEqual(diagnostics,[]);
 const dir=createTempDir('zero-test-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);let trial=readPrototypeTrial(dir);
 return (name,input)=>{
  trial=updatePrototypeTrial(dir,{}, {version:trial.version,expectedRevision:trial.revision,requestId:'try.'+trial.revision,kind:'command',actionId:'action.rules.'+name,input:Object.fromEntries(Object.entries(input).map(([key,v])=>['rules.'+name+'.'+key,v]))});
  assert.equal(trial.last.status,'allowed');assert.equal(trial.linkedRecords.tables[0].rows[0].targetTemp,0);return trial.linkedRecords.tables[0].pendingValues??[];
 };
}
test('unwritten zero, entered zero and midnight are distinct on a linear path, never inferred from the value alone',t=>{
 const act=mount(t,false),input={target:'A',v:0};
 assert.deepEqual(act('create',{id:'A',targetTemp:0}),[{key:'A',columns:['actual','arrival']}]);
 assert.deepEqual(act('arrive',input),[{key:'A',columns:['actual']}]);
 assert.deepEqual(act('check',input),[]);
 const cycle=mount(t,true);assert.deepEqual(cycle('create',{id:'A',targetTemp:0}),[]);
 cycle('arrive',input);assert.deepEqual(cycle('check',input),[]);
});

test('a binding uses the visible name and slot, not a changing list index, and respects pending values in every presentation',async()=>{
 const {recordTimes}=await import('../ui/studio/record-time.js');
 const rooms=[{id:'s1',person:'松厅',date:'2026-12-22',a:840,b:930,c:0},{id:'s2',person:'竹厅',date:'2026-12-22',a:840,b:930,c:0},
  {id:'s3',person:'松厅',date:'2026-12-22',a:840,b:930,c:0},{id:'s4',person:'兰厅',date:'2026-12-22',a:0,b:960,c:3}];
 const columns=[date,start,end,{...name,name:'场地'},integer('c','进场（当日分钟数）')];
 const table={key:'id',autoKey:true,columns:columns.map(f=>f.id),rows:rooms,pendingValues:[{key:'s1',columns:['c']},{key:'s4',columns:['a']}]};
 const lines=recordTimes(table,columns,cn);
 assert.equal(lines.title(rooms[0]),'松厅 · 2026-12-22 · 14:00–15:30');
 assert.equal(lines.caption(rooms[1]),'竹厅 · 2026-12-22 · 14:00–15:30');
 assert.match(lines.caption(rooms[2]),/松厅.*14:00.*#1 \/ 2$/);assert.match(lines.caption(rooms[0]),/#2 \/ 2$/);
 assert.equal(lines.slot(rooms[3]),'');assert(lines.deferred(rooms[0],columns.at(-1)));assert(!lines.deferred(rooms[1],columns.at(-1)));
 assert(!lines.details(rooms[0]).some(f=>['date','a','b','c','person'].includes(f.id)));
 assert(lines.details(rooms[1]).some(f=>f.id==='c'));
 const keyOnly=recordTimes({...table,columns:['a','b','date']},columns,cn);
 assert.doesNotMatch(keyOnly.caption(rooms[1]),/厅/);
});
