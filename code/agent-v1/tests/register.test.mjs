import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const bench={kind:'register',title:'Calibration',item:'Device',roles:['Lead','Assistant'],create:['Lead'],edit:['Lead'],move:['Lead','Assistant'],remove:['Lead'],
 fields:[{key:'instrument',label:'Instrument',type:'text'},{key:'due',label:'Due',type:'date'},{key:'room',label:'Room',type:'text'},{key:'count',label:'Remaining uses',type:'integer',min:1}],
 stages:['New','Checked','Retired'],layout:'list',deadline:{date:'due',days:7},zero:'count',filterBy:'room',totals:true};
function simulation(t,draft){
 const v=validateDraft(draft,{inputText:draft.inputText});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,4)));
 const {space}=compileDraft(draft);const dir=createTempDir('register-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 let state=readPrototypeTrial(dir);assert.equal(state.flowCheck.status,'passed',JSON.stringify(state.flowCheck).slice(0,850));
 function post(body){state=updatePrototypeTrial(dir,{}, {version:state.version,expectedRevision:state.revision,requestId:randomUUID(),...body});return state;}
 const role=roleId=>post({kind:'role',roleId});
 function run(op,values,allowed=true){const before=state.worldHash;
  const input=Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
  const result=post({kind:'command',roleId:state.roleId,actionId:'action.interaction.'+op,input});
  assert.equal(result.last.status,allowed?'allowed':'denied',op+' '+JSON.stringify(result.last).slice(-420));if(!allowed)assert.equal(result.worldHash,before);return result.surface;}
 return {role,run,state:()=>state.surface};
}
test('grouped deadlines include both boundaries, follow a viewing date and only zero the finished item',async t=>{
 const {registerDraft}=await import('../server/core/register-draft.mjs');const {projectRegister}=await import('../server/requirements/space/register.mjs');
 const {draft}=registerDraft('Track remaining uses by calibration date and room.',bench);
 const {role,run,state}=simulation(t,draft),item={id:'A',instrument:'A',room:'North',due:21000,count:3};
 run('create',item);run('create',{...item,id:'B',room:'East'});run('create',{...item,id:'C',count:0},false);run('create',{...item,id:'D',instrument:' '},false);
 const list=(day,scope)=>projectRegister(state(),{day,scope});assert.equal(list(20992).soon,0);assert.equal(list(20993).soon,2);assert.equal(list(21000).soon,2);assert.equal(list(21001).late,2);assert.equal(list(21000,'East').soon,1);
 role('role.r2');run('stage',{id:'B',stage:'Retired'});run('stage',{id:'B',stage:'New'},false);run('remove',{id:'B'},false);
 assert.equal(list(21001).late,1);assert.equal(list(21001).done,1);assert.equal(state().rows[0].count,3);assert.equal(state().rows[1].count,0);assert.equal(state().rows[0].due,21000);
});
test('independent workload threshold counts by person AND day. Comments keep actor and row across state changes',async t=>{
 const {registerDraft}=await import('../server/core/register-draft.mjs');const {projectRegister}=await import('../server/requirements/space/register.mjs');
 const {deadline,zero,totals,...cfg}=bench;const {draft}=registerDraft('Coordinate device calibration tasks with comments.',{...cfg,layout:'board',archive:['Lead'],comment:['Lead','Assistant'],load:{field:'room',date:'due',limit:3}});
 const {role,run,state}=simulation(t,draft),item={instrument:'A',room:'North',due:21000,count:3};
 for(const id of ['a','b','c'])run('create',{...item,id});run('create',{...item,id:'d',due:21001});run('create',{...item,id:'e',room:'South'});
 const list=()=>projectRegister(state(),{day:21000,scope:'North'});assert.equal(list().warnings.length,1);assert.equal(list().warnings[0].count,3);
 role('role.r2');run('comment',{id:'b',event:'e',at:1,body:'Check',by:'Robin'});run('comment',{id:'b',event:'z',at:2,body:' ',by:'Robin'},false);
 run('stage',{id:'c',stage:'Retired'});assert.equal(list().warnings.length,0);assert.equal(state().notes[0].record,'b');assert.equal(state().notes[0].actor,'trial.actor.role.r2');assert.equal(state().notes.length,1);
 role('role.r1');run('archive',{id:'b'},false);run('archive',{id:'c'});assert.equal(list().rows.length,3);run('remove',{id:'b'});assert.equal(state().notes.length,0);
});

test('a global deadline total needs no grouping key. The choice to delete is independent of measurement fields',async()=>{
 const {validRegister}=await import('../server/requirements/space/register.mjs');
 const {filterBy,title,...plain}=bench;assert.equal(validRegister(plain),true);
 const {withUnifiedIntake}=await import('../server/core/unified-intake.mjs');
 const modelClient={chat:async()=>({content:JSON.stringify({tool:{kind:'register',ask:['columns','signals']}})})};
 const workflow=withUnifiedIntake({modelClient,prepareIntake:async()=>({})},{});
 const q=await workflow.prepareIntake({text:'Track tool dates.'});assert.equal(q.questions.length,2);assert.match(q.questions[0].text,/delete/i);
});

test('the built-in stage can be filtered without adding a second status column or accepting arbitrary field names',async()=>{
 const {validRegister}=await import('../server/requirements/space/register.mjs');const {title,...p}=bench;
 assert.equal(validRegister({...p,filterBy:'stage'}),true);assert.equal(validRegister({...p,filterBy:'other'}),false);
});

test('multi-product reservations, assembly and partial receipts preserve both physical and free stock',async t=>{
 const {fulfillmentDraft}=await import('../server/core/fulfillment-draft.mjs');
 const plan={kind:'fulfillment',title:'Print shop',roles:['Counter','Bindery','Owner'],reserve:true,partial:true,cancel:true,
  materials:[{name:'Paper',unit:'sheets',stock:500},{name:'Spine',unit:'sets',stock:6}],
  products:[{name:'Book',unit:'copies',price:12,stock:4,recipe:[{name:'Paper',units:100},{name:'Spine',units:1}]},{name:'Leaflet',unit:'copies',price:3,stock:10,recipe:[{name:'Paper',units:2}]}]};
 const {draft}=fulfillmentDraft('Reserve book orders, make batches with shared inputs, dispatch and record receipts.',plan);
 const {role,run,state}=simulation(t,draft);
 const order={customer:'Workshop',id:'A',product:'P1',quantity:3};
 run('order',order);run('confirm',{id:'A'});run('confirm',{id:'A'},false);
 assert.equal(state().orders[0].total,36);assert.equal(state().rows[0].free,1);assert.equal(state().rows[0].held,3);
 run('order',{...order,id:'B'});run('confirm',{id:'B'},false);assert.equal(state().orders[1].status,'draft');
 run('batch',{id:'L',product:'P1',quantity:1},false);
 role('role.r2');assert.equal(state().payments,undefined);assert.equal(state().orders,undefined);
 run('batch',{id:'L',product:'P1',quantity:4});run('start',{id:'L'});run('start',{id:'L'},false);run('finish',{id:'L'});run('finish',{id:'L'},false);
 assert.deepEqual(state().materials.map(r=>r.stock),[100,2]);assert.equal(state().rows[0].free,5);assert.equal(state().rows[0].held,3);
 run('batch',{id:'M',product:'P2',quantity:3});run('start',{id:'M'});run('finish',{id:'M'});assert.deepEqual(state().materials.map(r=>r.stock),[94,2]);assert.equal(state().rows[1].free,13);
 run('batch',{id:'N',product:'P1',quantity:1});run('start',{id:'N'},false);assert.deepEqual(state().materials.map(r=>r.stock),[94,2]);
 role('role.r1');run('confirm',{id:'B'});run('cancel',{id:'B'});run('cancel',{id:'B'},false);assert.equal(state().rows[0].free,5);assert.equal(state().rows[0].held,3);
 const payment={id:'A',event:'e1',amount:24,at:123};run('pay',payment,false);run('ship',{id:'A'});run('cancel',{id:'A'},false);run('pay',payment);run('pay',payment,false);
 run('pay',{...payment,event:'e2',amount:13},false);run('pay',{...payment,event:'e2',amount:12});assert.equal(state().orders[0].status,'paid');assert.equal(state().rows[0].held,0);
 role('role.r3');assert.deepEqual(state().payments.map(v=>v.amount),[24,12]);assert.equal(state().orders[1].status,'cancelled');
});

test('a dated pass can include or exclude its first day, with precise quantities and immutable closed history',async t=>{
 const {registerDraft}=await import('../server/core/register-draft.mjs');const {projectRegister,validRegister}=await import('../server/requirements/space/register.mjs');
 const plan={kind:'register',item:'Pass',roles:['Clerk'],create:['Clerk'],edit:['Clerk'],move:['Clerk'],stages:['Active','Used'],layout:'list',fields:[{type:'text',key:'title',label:'Pass',limit:24},{type:'date',key:'start',label:'Activation',pastOnly:true},{type:'integer',key:'length',label:'Valid days',min:1,max:120},{type:'decimal',key:'volume',label:'Allowed volume',digits:2,min:0.01,max:100}],deadline:{date:'start',duration:'length',includeStart:true,days:3},hideDone:true,search:['title']};
 assert.ok(validRegister(plan));const {draft}=registerDraft('Track the lifetime of activated passes.',{title:'Passes',...plan});const {run,state}=simulation(t,draft);
 const pass={id:'1',title:'Adult',start:19781,length:3,volume:110};run('create',pass);run('create',{...pass,start:19780,length:20,id:'2'});
 run('create',{...pass,id:'3',volume:10001},false);run('edit',{...pass,start:Date.now()/86400000|0,title:'01234567890123456789012345'},false);
 run('edit',{...pass,start:Math.ceil(Date.now()/86400000)+4},false);
 const view=projectRegister(state(),{day:19783});assert.deepEqual(view.rows.map(x=>x.row.id),['1','2']);assert.equal(view.rows[0].days,0);assert.equal(view.rows[0].expires,19783);
 assert.equal(projectRegister({...state(),plan:{...plan,deadline:{...plan.deadline,includeStart:false}}},{day:19783}).rows[0].days,1);
 run('stage',{id:'1',stage:'Used'});assert.equal(projectRegister(state(),{day:19783}).rows.length,1);assert.equal(projectRegister(state(),{day:19783,archives:true}).rows.length,2);assert.equal(projectRegister(state(),{day:19783,search:'junior'}).rows.length,0);
 assert.equal(validRegister({...plan,deadline:{date:'start',duration:'title',days:3,includeStart:true}}),false);
});
test('catalogue labels compose in field order and show an optional suffix only on that record',async t=>{
 const {registerDraft}=await import('../server/core/register-draft.mjs');const {registerLabel}=await import('../server/requirements/space/register.mjs');
 const p={kind:'register',item:'Print',roles:['Studio'],create:['Studio'],edit:['Studio'],move:['Studio'],stages:['Proof','Filed'],layout:'list',unique:['plate'],fields:[{type:'text',key:'plate',label:'Plate',format:'code'},{type:'text',key:'paper',label:'Paper'},{type:'integer',key:'copies',label:'Copies',min:1,max:99},{type:'text',optional:true,key:'alert',label:'Keep dry',flag:'DRY'}],label:{fields:['plate','paper','copies'],separator:' / ',quantity:'copies',suffix:'alert'}};
 const {draft}=registerDraft('A list of art prints with generated labels.',{...p,title:'Prints'});const {run,state}=simulation(t,draft);
 const r={id:'id1',plate:'P-01',paper:'Silk',copies:3,alert:''};run('create',r);run('create',{...r,id:'id2',copies:1},false);run('create',{...r,id:'id3',plate:'P 03'},false);
 assert.equal(registerLabel(p,state().rows[0]),'P-01 / Silk×3');run('edit',{...r,alert:'other'},false);run('edit',{...r,alert:'DRY'});assert.equal(registerLabel(p,state().rows[0]),'P-01 / Silk×3 / DRY');
});

test('a new optional grouping attribute is blank on earlier rows and cannot weaken a prior requirement', async t=>{
 const {registerDraft}=await import('../server/core/register-draft.mjs');const {changeSurface}=await import('../server/core/surface-change.mjs');
 const plan={...bench};delete plan.filterBy;delete plan.totals;
 const {draft}=registerDraft('Record device uses and calibration dates.',plan);const {space}=compileDraft(draft);
 const dir=createTempDir('reg-change-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const read=()=>readPrototypeTrial(dir);function post(body){const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body});}
 post({kind:'role',roleId:'role.r1'});
 const create=values=>post({kind:'command',roleId:'role.r1',actionId:'action.interaction.create',input:Object.fromEntries(Object.entries(values).map(([k,v])=>['create.'+k,v]))});
 const a={id:'D1',instrument:'Laser',room:'Darkroom',due:25000,count:3};const old=create(a);assert.equal(old.last.status,'allowed');
 const {revision,hash}=old.working,working={revision,hash},text='Group by Department and count active items.',params={projectId:'trial',modelClient:{chat:async()=>({content:JSON.stringify({group:'Department'})})}};
 const {receipt}=await changeSurface(dir,{mode:'preview',working,text},params);assert.equal(read().worldHash,old.worldHash);
 await changeSurface(dir,{mode:'adopt',working,text,requestId:'update.'+randomUUID(),receipt},params);
 const state=read().surface,k=state.plan.filterBy;assert.equal(state.rows[0][k],'');assert.deepEqual(state.rows[0],{...old.surface.rows[0],[k]:''});
 assert.equal(create({...a,id:'D2',room:'',[k]:'Ops'}).last.status,'denied');assert.equal(create({...a,id:'D2',[k]:'Ops'}).last.status,'allowed');assert.equal(read().surface.rows[0][k],'');
});
test('changing language keeps the blank bucket, even with a user group named exactly like the placeholder',async()=>{
 const {projectRegister}=await import('../server/requirements/space/register.mjs');
 const state={plan:{filterBy:'location',group:'location',stages:['Open','Done']},rows:['','未分组','Ungrouped','@empty',''].map((location,id)=>({id,location,stage:'Open'}))};
 const zh=projectRegister(state,{other:'未分组'});assert.equal(zh.groups.length,4);
 assert.equal(zh.groups[0].open,2);assert.equal(zh.groups[0].label,'未分组');assert.notEqual(zh.groups[0].label,zh.groups[1].label);
 for(const [i,g]of zh.groups.entries()){
  const en=projectRegister(state,{scope:g.value,other:'Ungrouped'});
  assert.equal(en.groups[0].label,'Ungrouped');assert.notEqual(en.groups[0].label,en.groups[2].label);
  assert.deepEqual(en.rows.map(x=>x.row.id),i?[i]:[0,4]);
 }
});
