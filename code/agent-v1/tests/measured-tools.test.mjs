import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

function simulation(t,draft){
 const v=validateDraft(draft,{inputText:draft.inputText});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,4)));
 const {space}=compileDraft(draft);const dir=createTempDir('register-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 let state=readPrototypeTrial(dir);assert.equal(state.flowCheck.status,'passed',JSON.stringify(state.flowCheck).slice(0,850));
 function post(body){state=updatePrototypeTrial(dir,{}, {version:state.version,expectedRevision:state.revision,requestId:randomUUID(),...body});return state;}
 const role=(roleId,participant)=>post({kind:'role',roleId,...(participant?{participant}:{})});
 function run(op,values,allowed=true){const before=state.worldHash;
  const input=Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
  const result=post({kind:'command',roleId:state.roleId,actionId:'action.interaction.'+op,input});
  assert.equal(result.last.status,allowed?'allowed':'denied',op+' '+JSON.stringify(result.last).slice(-420));if(!allowed)assert.equal(result.worldHash,before);return result.surface;}
 return {role,run,state:()=>state.surface};
}
const pathDesign={title:'Cable drawing',kind:'path',unit:'cm',item:'Cable',min:5,max:900,digits:2,colorAt:'end'};
test('ordered paths allow nonadjacent crossings but reject zero-length edges and wrong endpoints',async t=>{
 const {pathDraft}=await import('../server/core/path-draft.mjs');
 const {measurePath}=await import('../ui/studio/path-view.js');
 const {run,state}=simulation(t,pathDraft('Draw colored cable runs in centimeters and measure by color.',pathDesign).draft);
 const board={id:'A',name:'Cable',width:100,height:100};run('board',board);run('board',{...board,id:'B'});
 const dot=(id,x,y,sequence,color='#0088ff',board='A')=>({id,x,y,sequence,color,board});
 run('point',dot('a',2,2,1));run('point',dot('b',5,6,2));run('point',dot('c',5,6,3),false);run('point',dot('c',5,106,3),false);
 run('point',dot('c',2,2,3,'#cc7733'));run('point',dot('d',5,6,1,'#0088ff','B'));
 const computed=()=>measurePath(state().points.filter(p=>p.board==='A'),{...pathDesign,above:5});
 assert.equal(computed().total,10);assert.equal(computed().over,0);assert.equal(computed().byColor.length,2);
 run('move',{id:'b',x:2,y:2},false);run('move',{id:'c',x:101,y:5},false);run('move',{id:'b',x:8,y:10});assert.equal(computed().over,2);assert.equal(computed().total,20);
 run('undo',{id:'a'},false);run('undo',{id:'c'});assert.equal(computed().total,10);assert.equal(state().points.length,3);
 run('point',dot('e',2,2,3));assert.equal(computed().total,20);
});

test('meter readings use each asset’s own previous reading, not the previous invoice across projects',async t=>{
 const {meterDraft}=await import('../server/core/meter-draft.mjs');const {measureUsage}=await import('../ui/shared/meter-usage.js');
 const {run,state}=simulation(t,meterDraft('Record generator hours and oil purchases with periodic filter replacement.',{kind:'meter',title:'Generator log',asset:'Generator',event:'Oil',unit:'h',quantity:'liters',maintenance:'Filter',currency:'EUR',interval:120,remove:true,digits:2}).draft);
 const base={id:'a',name:'A',base:300,interval:120};run('asset',base);run('asset',{...base,id:'b'});
 const sample=(id,reading,amount,asset='a')=>({id,reading,amount,asset,day:20000,volume:22050});
 run('log',sample('1',310,200));run('log',sample('x',560,700,'b'));run('log',sample('2',340,555));run('log',sample('3',340,240),false);
 const view=()=>measureUsage(state(),base);assert.equal(view().distance,30);assert.equal(view().amount,755);assert.equal(view().entries[1].rate,'0.19');assert.equal(view().remaining,80);
 run('log',{...sample('4',370,320),volume:0},false);
 const service={id:'svc',day:20000,reading:333,asset:'a',name:'Filter replacement',amount:4000};run('service',{...service,reading:341},false);run('service',service);assert.equal(view().remaining,113);
 run('remove',{id:'2'},false);run('remove',{id:'1'});assert.equal(view().distance,0);assert.equal(view().entries[0].rate,null);
 run('log',sample('5',480,201));assert.equal(view().remaining,-27);assert.equal(view().amount,756);
});

test('reviewed forms preserve submitted values and return notes, requiring the holder and a separate reviewer',async t=>{
 const {reviewFormDraft}=await import('../server/core/review-form-draft.mjs');
 const plan={title:'Inspection sheets',kind:'reviewForm',item:'Inspection',key:'Reference',editor:'Inspector',reviewer:'Supervisor',fields:[{name:'Site',type:'text'},{name:'Date',type:'date'},{name:'Notes',type:'text',optional:true}],fieldNotes:true};
 const {run,role,state}=simulation(t,reviewFormDraft('Take an inspection, submit, require supervisor review and notes on rejected fields.',plan).draft);
 const key={id:'K'},op=(name,input={},pass=true)=>run(name,{...key,at:123,event:randomUUID(),...input},pass);
 const saved={v1:'Hall',v2:20000,v3:''};op('register');op('register',{},false);op('claim');op('save',saved);op('submit',saved);
 op('save',{...saved,v1:'Annex'},false);op('approve',{},false);role('role.reviewer');op('return',{reason:' '},false);op('annotate',{reason:'Please verify',field:'v8'},false);op('annotate',{reason:'Please verify',field:'v2'});
 role('role.owner');op('submit',{...saved,v2:20001});role('role.reviewer');op('approve');op('return',{reason:'Revoke'},false);
 const data=state();assert.equal(data.rows[0].status,'approved');assert.equal(data.rows[0].v2,20001);assert.deepEqual(data.versions.map(r=>r.v2),[20000,20001]);assert.equal(data.events.filter(r=>r.field==='v2').length,1);
});

test('made-to-order production reserves a whole recipe or records only shortages, and never consumes a different order’s reservation',async t=>{
 const {fulfillmentDraft}=await import('../server/core/fulfillment-draft.mjs');
 const p={kind:'fulfillment',mode:'inputs',title:'Custom printing',roles:['Sales','Press'],cancel:true,deposit:true,thresholds:true,
  materials:[{name:'Paper',unit:'sheets',stock:10},{name:'Ink',unit:'ml',stock:12}],products:[{name:'Cards',unit:'box',price:15,recipe:[{name:'Paper',units:2},{name:'Ink',units:4}]}]};
 const {run,role,state}=simulation(t,fulfillmentDraft('Reserve supplies for each print job and collect the balance on acceptance.',p).draft);
 const op=(name,id='A',body={},expected=true)=>run(name,{id,at:100,event:randomUUID(),...body},expected);
 const input={customer:'April',quantity:2,product:'P1',day:20001,note:'',deposit:10};
 op('order','A',input);op('order','B',input);op('confirm');op('confirm','B');assert.deepEqual(state().materials.map(m=>m.held),[4,8]);assert.equal(state().rows[1].status,'short');
 op('deliver','B',{},false);op('pay','A',{amount:20},false);op('cancel');assert.deepEqual(state().materials.map(m=>m.held),[0,0]);
 role('role.r2');op('confirm','B');op('start','B');op('start','B',{},false);op('finish','B');op('receive','M2',{quantity:1,supplier:'Warehouse'});op('threshold','M2',{quantity:5});
 assert.deepEqual(state().materials.map(m=>[m.stock,m.held]),[[6,0],[5,0]]);assert.equal(state().materials[1].minimum,5);
 role('role.r1');op('cancel','B',{},false);op('deliver','B');op('pay','B',{amount:21},false);op('pay','B',{amount:20});assert.equal(state().rows[1].status,'paid');
});

import {worksheetDraft} from '../server/core/worksheet-draft.mjs';
import {worksheet,validateSheet} from '../server/requirements/space/worksheet.mjs';
const measured={kind:'worksheet',title:'Ink blends',journal:{item:'Blend',date:'Mix date',remove:true},inputs:[{key:'base',label:'Base',unit:'ml',min:0.001},{key:'ink',label:'Pigment',unit:'ml',min:0}],outputs:[{key:'percent',label:'Strength',unit:'%',formula:'100*ink/(base+ink)',digits:2}],band:{value:'percent',min:'2.5',max:'4',labels:['light','target','dark']}};
test('journal additions affect just one of two identically named blends, do not mutate the first entry and reject negative or empty increments',t=>{
 const {draft}=worksheetDraft('Calculate the strength of named blends and keep additions.',{...measured,increment:'Add material'}),{run,state}=simulation(t,draft);
 const row={id:'A',name:'same',day:20500,base:975000,ink:25000};run('run',row);run('run',{...row,id:'B',day:20501});
 const inc={id:'E',parent:'A',day:20503,base:0,ink:0};for(const change of [{},{ink:-1},{day:20499,ink:1},{parent:'X',ink:5}])run('increment',{...inc,...change},false);
 run('increment',{...inc,ink:15000});run('increment',{...inc,ink:15000},false);
 const {rows,additions,plan}=state();const result=worksheet(plan,rows,additions).entries;
 assert.equal(rows[0].ink,25000);assert.equal(result.length,2);assert.equal(result[0].row.id,'A');assert.equal(result[0].text.percent,'3.94');assert.equal(result[0].combined.ink,40000);assert.equal(result[1].text.percent,'2.50');
 run('edit',{...row,day:20504},false);run('remove',{id:'A'});assert.equal(state().additions.length,0);assert.equal(state().rows[0].id,'B');
});
test('classification uses the exact result at both closed boundaries, separate from rounded display',()=>{
 const {title,...plan}=measured;assert.ok(validateSheet(plan));for(const [ink,label] of [[24999,'light'],[25000,'target'],[40000,'target'],[40001,'dark']]){
  const e=worksheet(plan,[{id:'A',day:20305,ink,base:1000000-ink}]).entries[0];assert.equal(e.band,label);
 }
 assert.equal(validateSheet({...plan,band:{...plan.band,value:'missing'}}),false);assert.equal(validateSheet({...plan,journal:undefined,increment:'add'}),false);
});

test('a seating plan for color-coded sections counts only filled cells and undoes one continuous stroke, including a resize boundary',async t=>{
 const {matrixDraft}=await import('../server/core/matrix-draft.mjs');const {projectMatrix}=await import('../server/requirements/space/matrix.mjs');
 const p={kind:'matrix',title:'Sections',item:'Zone',max:200,depth:20,brush:true};const {run,state}=simulation(t,matrixDraft('Partition a venue into colored blocks with a palette, blank cells and undo.',p).draft);
 const create={id:'A',cols:4,rows:3,name:'Main'};run('board',{...create,cols:0},false);run('board',create);run('board',{...create,id:'B'});
 const color={id:'C',board:'A',name:'Aisle',ink:'#198489'};run('color',color);run('color',{...color,id:'D'},false);run('color',{...color,id:'E',board:'B'});
 const a={board:'A',id:'1',tool:'fill',tone:'C',cells:'[0]',cols:4,rows:3};
 for(const patch of [{tone:'missing'},{tone:'E'},{cells:'[12]'},{cells:'[-1]'},{cells:'[0,2]'},{tool:'undo',cells:'',tone:''}])run('stroke',{...a,...patch},false);
 const check=(n,blank)=>{const c=projectMatrix(state(),'A');assert.equal(c.counts.get('C'),n);assert.equal(c.blank,blank);assert.equal(projectMatrix(state(),'B').blank,12)};
 run('stroke',a);const event=(id,tool,cells='',tone='',cols=4,rows=3)=>run('stroke',{board:'A',id,tool,cells,tone,cols,rows});event('2','brush','[1,2,3]','C');check(4,8);event('3','undo');check(1,11);event('4','redo');check(4,8);
 event('5','resize','','',2,2);check(2,2);event('6','undo');check(4,8);event('7','clear','[0]');check(3,9);run('stroke',{...a,id:'8',tool:'redo',tone:'',cells:''},false);
 for(let i=0;i<20;i++)event('p'+i,i%2?'clear':'fill','[0]',i%2?'':'C');for(let i=0;i<20;i++)event('u'+i,'undo');check(3,9);
});

test('shift capacity is local to one event. The exchange needs both the other member and the scheduler. Cancelling preserves history.',async t=>{
 const {rosterDraft}=await import('../server/core/roster-draft.mjs');const {run,role,state}=simulation(t,rosterDraft('Fill volunteer shifts at a museum, one per day. The lead must approve exchanges after acceptance.',{
  kind:'roster',title:'Gallery duty',owner:'Coordinator',member:'Guide',verifier:'Supervisor',item:'Day',slots:[{name:'Lobby',capacity:1},{name:'Hall',capacity:2}],checks:['Keys','Lights'],single:true,swap:true}).draft);
 const open=id=>{run('create',{id,name:'Same',cap1:1,cap2:2});run('open',{id});};open('A');open('B');run('lock',{id:'A'},false);
 const join=(id,slot,n,ok=true,event='A')=>run('join',{id,slot,name:n,group:event},ok);
 role('role.member');join('a','s1','Kim');join('bad','s2','Kim',false);join('aa','s1','Kim',true,'B');
 role('role.member',2);join('b','s1','Sam',false);join('b','s2','Sam');run('leave',{id:'a'},false);
 role('role.member');run('request',{id:'cross',source:'a',target:'aa'},false);run('request',{id:'R',source:'a',target:'b'});run('consent',{id:'R'},false);
 role('role.owner');run('approve',{id:'R'},false);role('role.member',2);run('consent',{id:'R'});assert.deepEqual(state().claims.map(r=>r.slot),['s1','s1','s2']);
 role('role.owner');run('approve',{id:'R'});assert.deepEqual(state().claims.map(r=>r.slot),['s2','s1','s1']);run('approve',{id:'R'},false);run('lock',{id:'A'},false);
 role('role.member',3);join('c','s2','Mo');role('role.verifier');run('verify',{id:'A',c1:true,c2:false});role('role.owner');run('lock',{id:'A'},false);
 role('role.verifier');run('verify',{id:'A',c1:true,c2:true});role('role.owner');run('lock',{id:'A'});role('role.member');run('leave',{id:'a'},false);role('role.owner');run('cancel',{id:'A'});run('open',{id:'A'},false);assert.equal(state().claims.length,4);assert.equal(state().rows[1].status,'open');
});

test('a work order holds parts and labor separately, requires approval on new orders and restores only unreturned parts once on cancellation',async t=>{
 const {workOrderDraft}=await import('../server/core/work-order-draft.mjs');
 const {run,state,role}=simulation(t,workOrderDraft('Equipment orders with parts, labor and payment on collection. Confirm before use.',{
  kind:'workOrder',title:'Audio equipment desk',asset:'Equipment',issue:'Reported fault',owner:'Intake',worker:'Engineer',cashier:'Cashier',part:'Component',labor:'Labor',stages:['Inspect','Working','Ready','Collected'],approval:true}).draft);
 run('register',{id:'A',customer:'M',asset:'100',issue:'No sound'});role('role.worker');run('stock',{id:'P',name:'Switch',stock:5,price:125});
 const charge={id:'A',line:'W',name:'Check',amount:350};run('labor',charge,false);assert.equal(state().rows[0].total,0);
 run('inspect',{id:'A',line:'W',amount:350});assert.equal(state().lines[0].name,'Inspection');const take={id:'A',line:'1',part:'P',units:2};run('issue',take,false);run('finish',{id:'A'},false);assert.equal(state().rows[0].status,'open');role('role.owner');run('accept',{id:'A'});
 role('role.worker');run('inspect',{id:'A',line:'after',amount:350},false);run('issue',take);run('issue',{...take,line:'2',units:4},false);run('issue',{...take,line:'3',units:1});run('return',{id:'A',line:'3'});run('return',{id:'A',line:'3'},false);assert.equal(state().parts[0].stock,3);assert.equal(state().rows[0].total,600);run('finish',{id:'A'});
 role('role.cashier');run('pay',{id:'A',event:'E1',amount:601},false);run('pay',{id:'A',event:'E1',amount:500});run('deliver',{id:'A'},false);
 role('role.owner');run('cancel',{id:'A',event:'E2'});run('cancel',{id:'A',event:'E3'},false);assert.equal(state().parts[0].stock,5);assert.deepEqual(state().payments.map(r=>r.amount),[500,-500]);assert.equal(state().rows[0].paid,0);assert.equal(state().rows[0].status,'cancelled');
});
