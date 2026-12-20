import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {changeSurface} from '../server/core/surface-change.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const program={kind:'schedule',title:'陶艺体验课',item:'课程',owner:'馆长',person:'老师',asset:'教室',detail:'主题',session:{member:'学员',min:2,max:10}};
const fleet={kind:'schedule',title:'器材配送',item:'配送单',owner:'调度',person:'司机',asset:'车辆',detail:'器材',address:'地址',billing:{worker:'调度',cashier:'调度',manager:'调度',people:['甲','乙','丙','丁'],minimum:2,assets:['客车','货车'],prefix:'W-',digits:3,dispatch:'later',materials:[{name:'垫片',unit:'片',stock:8,price:4},{name:'绳子',unit:'根',stock:4,price:2.25}],charge:true,deposit:true,adjust:true,requireIssue:false,partial:false,cancel:true}};
const bench={...fleet,asset:undefined,billing:{...fleet.billing,worker:'技师',manager:'店长',minimum:1,people:['何工','孙工'],assets:[],dispatch:'now',charge:false,deposit:false,adjust:false,requireIssue:true,partial:true,cancel:false}};delete bench.asset;
async function setup(t,design){
 const {scheduleDraft}=await import('../server/core/schedule-draft.mjs');const {draft}=scheduleDraft('按日期和时间排期。',design);
 const v=validateDraft(draft,{inputText:draft.inputText});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,3)));
 const compiled=compileDraft(draft);assert.ok(compiled.space,JSON.stringify(compiled.diagnostics)?.slice(0,500));
 const dir=createTempDir('schedule-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,compiled.space);
 const read=()=>readPrototypeTrial(dir);let state=read();assert.equal(state.flowCheck.status,'passed',JSON.stringify(state.flowCheck).slice(-800));
 function post(body){state=updatePrototypeTrial(dir,{}, {version:state.version,expectedRevision:state.revision,requestId:randomUUID(),...body});return state;}
 const role=(roleId,participant=1)=>post({kind:'role',roleId,...(state.participants?.length?{participant}:{})});
 function run(op,values,ok=true){const before=state.worldHash;
  const input=Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
  const result=post({kind:'command',roleId:state.roleId,actionId:'action.interaction.'+op,input});
  assert.equal(result.last.status,ok?'allowed':'denied',op+' '+JSON.stringify(result.last).slice(-420));if(!ok)assert.equal(state.worldHash,before);return result.surface;}
 async function revise(text,rule){const old=read(),{hash,revision}=old.working,working={hash,revision};const params={projectId:'trial',modelClient:{chat:async()=>({content:JSON.stringify(rule)})}};
  const {receipt}=await changeSurface(dir,{mode:'preview',working,text},params);assert.equal(read().working.hash,hash);assert.equal(read().worldHash,old.worldHash);
  await changeSurface(dir,{mode:'adopt',working,text,requestId:'test.'+randomUUID(),receipt},params);state=read();assert.notEqual(state.working.hash,hash);assert.equal(state.worldHash,old.worldHash);return state.surface;}
 return {role,run,revise,state:()=>read().surface};
}
const period={day:20241,begin:600,end:660};
test('session has two independent conflict dimensions, exclusive seats and a historical confirmation clock',async t=>{
 const {run,role,state,revise}=await setup(t,program);const a={id:'A',name:'彩釉',detail:'色卡',person:'李老师',asset:'C1',...period,capacity:2};
 run('create',a);run('create',{...a,id:'B',asset:'C2',begin:659},false);run('create',{...a,id:'B',person:'小刘'},false);
 run('create',{...a,id:'B',begin:660,end:720});run('create',{...a,id:'C',day:20242});assert.equal(state().rows.length,3);
 role('role.member',1);run('join',{id:'A',event:'M1',name:'同名'},false);role('role.host');run('confirm',{id:'B',at:0});assert.equal(state().rows[1].at,0);
 await revise('确认时要记时间',{stamp:true});run('confirm',{id:'A',at:1});assert.ok(state().rows[0].at>1000);assert.equal(state().rows[1].at,0);
 role('role.member',1);const sub={id:'A',event:'M1',name:'同名'};run('join',sub);run('join',{...sub,event:'E'},false);
 role('role.member',2);run('join',{...sub,event:'M2'});run('leave',{id:'M1'},false);role('role.member',3);run('join',{...sub,event:'M3'},false);
 role('role.member',1);run('leave',{id:'M1'});role('role.member',3);run('join',{...sub,event:'M3'});assert.deepEqual(state().members.map(r=>r.id),['M2','M3']);
});
const base={id:'A',customer:'Lee',detail:'Lighting',address:'South Hall',...period,base:40000};
const assignment={id:'A',asset:'客车',p1:true,p2:true,p3:false,p4:false};
test('shared staff OR vehicle blocks a later dispatch atomically, charged supplies and staged payments agree',async t=>{
 const {run,state,revise}=await setup(t,fleet);const a={...base,deposit:10000};run('create',{...a,deposit:50000},false);run('create',a);
 run('assign',{...assignment,p2:false},false);run('assign',assignment);run('issue',{id:'A',event:'U',material:'m1',units:2});run('cancel',{id:'A'},false);
 run('finish',{id:'A',extra:1000,discount:2100});run('issue',{id:'A',event:'V',material:'m1',units:1},false);
 const row=state().rows[0];assert.equal(row.total,39700);assert.equal(row.paid,10000);
 run('create',{...a,id:'B'});run('assign',{...assignment,id:'B',asset:'货车'},false);run('assign',{...assignment,id:'B',p1:false,p2:false,p3:true,p4:true},false);assert.equal(state().slots.length,1);
 run('assign',{...assignment,id:'B',asset:'货车',p1:false,p2:false,p3:true,p4:true});run('cancel',{id:'B'});assert.equal(state().slots.length,1);
 const pay={id:'A',event:'P',amount:9700,note:'test'};run('pay',pay,false);await revise('尾款想分次支付，并可备注。',{partial:true});run('pay',pay);
 run('pay',{...pay,event:'Q',amount:20001},false);run('pay',{...pay,event:'Q',amount:20000});assert.equal(state().rows[0].status,'settled');assert.equal(state().rows[0].paid,39700);assert.equal(state().stock[0].units,6);
});
test('cost-only supplies do not inflate revenue. Simultaneous reservation rejects the entire second booking',async t=>{
 const {run,role,state,revise}=await setup(t,bench);const a={...base,p1:true,p2:false};run('create',a);run('create',{...a,id:'B'},false);assert.equal(state().rows.length,1);
 const issue={id:'A',event:'K',material:'m2',units:3};role('role.worker2');run('issue2',issue,false);role('role.worker1');run('finish1',{id:'A'},false);run('issue1',{...issue,units:5},false);run('issue1',issue);run('finish1',{id:'A'});
 role('role.owner');run('pay',{id:'A',event:'P',amount:40000,note:''});await revise('日报显示耗材成本和毛利。',{margin:true});role('role.manager');
 const {statement}=await import('../server/requirements/space/schedule.mjs');assert.deepEqual(statement(state(),a.day),{income:40000,cost:675,margin:39325,count:1});assert.equal(state().stock[1].units,1);
});

test('explicit headcount bounds override illustrative numbers and a customer is never requested twice',async()=>{
 const {scheduleDraft}=await import('../server/core/schedule-draft.mjs');
 const actual=scheduleDraft('最多参与人数3到6人，预约时不得撞期。',program).draft.presentation.surface;
 assert.deepEqual(actual.session,{...program.session,min:3,max:6});
 assert.deepEqual(scheduleDraft('门票每张3到6元。',program).draft.presentation.surface.session,program.session);
 const route=scheduleDraft('客户、出发地和目的地。',{...fleet,detail:'客户',address:'出发地与目的地'}).draft.presentation.surface;
 assert.deepEqual([route.detail,route.address],['出发地','目的地']);
});
test('daily schedule scale covers the whole day without moving adjacent time boundaries or mutating records',async()=>{
 const {scheduleDay}=await import('../server/requirements/space/schedule.mjs');
 const rows=Object.freeze([{id:'second',day:8,begin:615,end:720},{id:'other',day:7,begin:0,end:1},{id:'first',day:8,begin:480,end:615},{id:'twin',day:8,begin:615,end:660}]);
 const scale=scheduleDay(rows,8);
 assert.deepEqual(scale.days,[7,8]);assert.deepEqual(scale.rows.map(x=>x.id),['first','second','twin']);
 assert.ok(scale.start<=480&&scale.end>=720&&scale.end-scale.start>=360);assert.equal(scale.start%60,0);assert.equal(scale.end%60,0);
 assert.equal(scale.rows[0].end,scale.rows[1].begin);assert.equal(scheduleDay(rows,7).start,0);
 const late=scheduleDay([{id:'night',day:1,begin:1428,end:1439}],1);assert.equal(late.end,1440);assert.equal(late.end-late.start,360);
 assert.deepEqual(scheduleDay([],1),{days:[],rows:[],start:0,end:1440});
});
