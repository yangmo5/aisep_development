import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withUnifiedIntake,isUnifiedQuestion} from '../server/core/unified-intake.mjs';
import {validateNewRecurringQuestions} from '../server/requirements/space/hci/recurring-clarification.mjs';
const routes=[['serviceOrders',['register','work','cash','closing'],'We take in clocks, track each repair and charge the balance on collection.'],['occupancy',['assets','dates','payment'],'I need to rent studio spaces by the day and collect charges at checkout.'],['placement',['objects','placement'],'We put parts in tray positions by grade and must track who moved what.']];
for(const [kind,ask,text]of routes)test(`defer only open ${kind} decisions on one native card`,async()=>{
 const response=keys=>withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({tool:{kind,ask:keys}})})},prepareIntake:async()=>({fallback:true})},{}).prepareIntake({text});
 const r=await response(ask);assert.equal(r.questions?.length,ask.length);assert.ok(r.questions.every(q=>isUnifiedQuestion(q.id)));validateNewRecurringQuestions(r.questions,text);
 const last=await response(ask.slice(-1));assert.deepEqual(last.questions,[r.questions.at(-1)]);assert.equal((await response([ask[0],ask[0]])).fallback,true);
});
import {compileExpression} from '../server/requirements/space/drafting/draft-schema.mjs';
import {evaluateExpressionV2} from '../server/requirements/value-language-v2.mjs';
test('sum in drafts preserves units, rejects text, and executes an exact empty or positive total',()=>{
 const fields=new Map([['prices',{valueType:{kind:'list',elementType:{kind:'integer',unit:'cent'}}}],['labels',{valueType:{kind:'list',elementType:{kind:'text'}}}]]);
 const expected={kind:'integer',unit:'cent'};
 const {ast,type,diagnostics}=compileExpression({sum:{field:'prices'}},{fields});assert.deepEqual(diagnostics,[]);assert.deepEqual(type,expected);
 const symbols=[{id:'prices',kind:'field',...fields.get('prices'),nullable:false,nonEmpty:false}];
 for(const value of [[],[1301,795,300]]){const r=evaluateExpressionV2(ast,{symbols,values:{prices:{kind:'known',value}}});assert.equal(r.value?.value,value.length?2396:0);}
 assert.equal(compileExpression({sum:{field:'labels'}},{fields}).diagnostics[0]?.code,'DRAFT_TYPE_MISMATCH');
});
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord}from'../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial}from'../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir}from'./helpers.mjs';
import {randomUUID}from'node:crypto';
const prototype=(t,draft)=>{
 const v=validateDraft(draft,{inputText:draft.inputText});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,4)));
 const {space}=compileDraft(draft);const dir=createTempDir('orders-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 let s=readPrototypeTrial(dir);assert.equal(s.flowCheck.status,'passed',JSON.stringify(s.flowCheck).slice(0,850));
 function post(body){s=updatePrototypeTrial(dir,{}, {version:s.version,expectedRevision:s.revision,requestId:randomUUID(),...body});return s;}
 const role=name=>post({kind:'role',roleId:'role.'+name}).surface;
 function run(op,body,ok=true){const before=s.worldHash;
  const result=post({kind:'command',roleId:s.roleId,actionId:'action.interaction.'+op,...body});
  assert.equal(result.last.status,ok?'allowed':'denied',op+' '+JSON.stringify(result.last).slice(-420));if(!ok)assert.equal(result.worldHash,before);return result.surface;}
 return {role,run,state:()=>s.surface};
};
const desk={kind:'serviceOrders',title:'Watch service',prefix:'WT',annual:true,item:'Watch',service:'Repair',customer:'Client',roles:['Reception','Maker','Cashier','Manager'],stages:['Waiting','Repair','Check','Ready'],perItem:true,rework:true,zero:false,cancel:true,lock:true,methods:['Card','Cash']};
const bind=(op,values)=>Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]));
test('service intake is atomic, unfinished items block pickup, rework and day lock preserve the ledger',async t=>{
 const {serviceOrdersDraft}=await import('../server/core/orders-draft.mjs');
 const {draft}=serviceOrdersDraft('Track watch repair orders, deposits, rework and payment.',desk);
 const {role,run}=prototype(t,draft),id='WT-2026-0001',day='2026-07-13',batch=(amount,price=35)=>[...[60,price].map((price,i)=>bind('line',{id:'line'+i,order:id,item:'Dial',service:'Clean',price})),bind('register',{id,day,customer:'Sam',deposit:amount,method:'Cash',fee:0,event:randomUUID(),at:1})];
 run('register',{batch:batch(30,-1)},false);run('register',{batch:batch(100)},false);const saved=run('register',{batch:batch(15)});assert.equal(saved.rows[0].total,95);assert.equal(saved.lines.length,2);
 const act=(op,values,expected=true)=>run(op,{input:bind(op,{id,event:randomUUID(),at:1,...values})},expected);
 const settle=(amount,success)=>act('collect',{day,method:'Card',amount,discount:0,reason:''},success);
 const step=(line,stage,reason='',ok=true)=>act('advance',{line,stage,reason},ok);
 role('worker');step('line0',3,'',false);for(const s of [1,2,3])step('line0',s);
 role('cashier');settle(80,false);role('worker');for(const s of [1,2])step('line1',s);step('line1',0,'',false);step('line1',0,'polish again');for(const s of [1,2,3])step('line1',s);
 role('cashier');settle(79,false);settle(81,false);const done=settle(80,true);assert.equal(done.rows[0].status,'done');assert.equal(done.payments.length,2);settle(80,false);
 role('manager');act('close',{day});role('owner');const b=batch(10).map((row,i)=>i===2?{...row,'register.id':'WT-2026-0002'}:{...row,'line.id':'other'+i,'line.order':'WT-2026-0002'});run('register',{batch:b},false);
});
test('a complete single top-level service tool and a wrapped tool share the same native checks', async()=>{
 const {initialIntakeSources}=await import('../server/requirements/space/hci/initial-intake.mjs');
 const [kind,ask,original]=routes[0],workflow={prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})};
 const answer=response=>withUnifiedIntake({...workflow,modelClient:{chat:async()=>({content:JSON.stringify(response)})}},{});
 const {questions}=await answer({tool:{kind,ask}}).prepareIntake({text:original});
 const {userMessages,questions:knowledge}=initialIntakeSources({result:{intake:{requestId:'Q',questions}}},questions.map(q=>({questionId:q.id,text:q.options[0].text})));
 const packet={text:original+'\n'+userMessages[0].text,sourceBundle:{userMessages:[{id:'source.user.1',text:original},...userMessages],knowledge}};
 const [intake,work,pay,manage]=desk.roles,named={...desk,roles:{manage,work,intake,pay}};
 const direct=await answer(named).draft(packet);assert.ok(direct.ok);const wrapped=await answer({tool:named}).draft(packet);assert.deepEqual(direct.draft,wrapped.draft);
 assert.ok((await answer({...named,other:'extra'}).draft(packet)).fallback);assert.ok((await answer({...named,unsupported:true}).draft(packet)).fallback);
});
test('categorized tray movements are revision checked and can be frozen then reopened without losing occupancy',async t=>{
 const {placementDraft}=await import('../server/core/placement-draft.mjs');
 const {draft}=placementDraft('Grade and assign parts to workshop trays.',{kind:'placement',title:'Workshop',item:'Part',author:'Maker',group:'Tray',category:'Grade',roles:['Clerk','Coordinator'],types:['A','B'],levels:4,columns:4,mixed:false,freeze:true,editable:true});
 const {role,run}=prototype(t,draft);
 const act=(op,v,ok=true)=>run(op,{input:bind(op,{...v,event:randomUUID(),at:1})},ok);
 const item=(id,category='A')=>act('create',{id,name:'Bolt',author:'Jay',category});
 item('x');item('y','B');item('z');role('worker');act('batch',{id:'B',name:'Tray',category:'A',levels:2,columns:2});
 const move=(id,revision,slot,ok=true)=>act('move',{id,group:'B',revision,slot},ok);
 const lock=(revision,locked,ok=true)=>act('freeze',{id:'B',revision,locked},ok);
 lock(1,true,false);move('x',1,1);move('y',2,2,false);move('z',2,1,false);move('x',2,3);move('x',2,2,false);
 const closed=lock(3,true);assert.equal(closed.groups[0].revision,4);assert.equal(closed.rows[0].slot,3);move('x',4,0,false);move('z',4,2,false);lock(4,false);
 const returned=move('x',5,0);assert.equal(returned.groups[0].revision,6);assert.equal(returned.rows[0].slot,0);assert.equal(returned.events.length,9);
});
test('daily rental charges, interval edges, advance refund, housekeeping and maintenance remain independent',async t=>{
 const {occupancyDraft}=await import('../server/core/occupancy-draft.mjs');
 const {draft}=occupancyDraft('Rent recording spaces with cleaning and usage charges.',{kind:'occupancy',title:'Spaces',resource:'Studio',units:['A','B'],roles:['Desk','Owner','Cleaning'],turnover:true,inclusive:false,deposit:'credit',maintenance:true});
 const {role,run}=prototype(t,draft);const act=(op,id,v={},ok=true)=>run(op,{input:bind(op,{id,...v,event:randomUUID(),at:1})},ok);
 const book=(id,start,end,ok=true)=>act('book',id,{unit:'A',customer:'Kai',start,end,rate:380,deposit:800},ok);
 book('x',100,102);book('y',101,103,false);book('y',102,103);act('arrive','x');act('arrive','y',{},false);act('extra','x',{name:'Lunch',count:2,price:35});act('settle','x',{amount:-40},false);act('settle','x',{amount:30});
 const clean=role('cleaner');assert.equal(clean.rows.length,2);assert.equal(clean.orders,undefined);assert.ok(!JSON.stringify(clean).includes('Kai'));
 act('maintenance','A',{note:'Damaged',repair:true});role('owner');book('z',110,115,false);role('cleaner');act('maintenance','A',{note:'',repair:false});role('owner');act('arrive','y');act('settle','y',{amount:-420});const s=role('cleaner');assert.equal(s.rows[0].status,'dirty');act('clean','A');
});

test('role permissions follow named duties even when an all-access owner is mentioned first',async()=>{
 const {bindDeskRoles,deskPrompt}=await import('../server/core/desk-intake.mjs');
 const kind='occupancy',roles={all:'Director',turnover:'Stage hand',booking:'Attendant'};
 assert.match(deskPrompt({kind,asked:'roles'}),/"booking":/);
 assert.deepEqual(bindDeskRoles({kind,roles}).roles,['Attendant','Director','Stage hand']);
 assert.throws(()=>bindDeskRoles({kind,roles:['Director','Attendant','Stage hand']}));
 assert.throws(()=>bindDeskRoles({kind,roles:{...roles,more:'other'}}));
 assert.throws(()=>bindDeskRoles({kind,roles:{...roles,booking:''}}));
 assert.deepEqual(bindDeskRoles({kind:'placement',roles:{coordinate:'Curator',register:'Assistant'}}).roles,['Assistant','Curator']);
 assert.deepEqual(bindDeskRoles({kind:'serviceOrders',roles:{work:'Maker',manage:'Director',intake:'Clerk',pay:'Clerk'}}).roles,['Clerk','Maker','Clerk','Director']);
});

test('one targeted correction may bind named duties, never change the original amount policy, actors or extra rules',async()=>{
 const {initialIntakeSources}=await import('../server/requirements/space/hci/initial-intake.mjs');
 const [kind,ask,original]=routes[1],workflow={prepareIntake:async()=>({fallback:true}),draft:async()=>({fallback:true})};
 const engine=modelClient=>withUnifiedIntake({...workflow,modelClient},{});
 const {questions}=await engine({chat:async()=>({content:JSON.stringify({tool:{kind,ask}})})}).prepareIntake({text:original});
 const {userMessages,questions:knowledge}=initialIntakeSources({result:{intake:{requestId:'Q',questions}}},questions.map((q,i)=>({questionId:q.id,text:i===0?'Owner can do everything, Clerk can book, Cleaner prepares the booth. Units A and B.':q.options[0].text})));
 const packet={text:original+'\n'+userMessages[0].text,sourceBundle:{userMessages:[{id:'source.user.1',text:original},...userMessages],knowledge}};
 const tool={kind,title:'Studio bookings',resource:'Booth',units:['A','B'],roles:['Owner','Clerk','Cleaner'],turnover:true,inclusive:false,deposit:'credit'};
 const named={booking:'Clerk',all:'Owner',turnover:'Cleaner'};
 async function run(second,first={tool}){
  let calls=0;const r=await engine({chat:async msgs=>{calls++;assert.ok(calls<=2);if(calls===2){assert.match(msgs[0].content,/roles/);assert.ok(msgs.at(-1).content.includes('Clerk'));}
   return {content:JSON.stringify(calls===1?first:second),usage:{total_tokens:calls*10}};}}).draft(packet);
  return {calls,r};}
 const {calls,r}=await run({roles:named});assert.equal(calls,2);assert.ok(r.ok);assert.equal(r.meta.calls,2);assert.equal(r.meta.usage.total_tokens,30);assert.deepEqual(r.meta.surface.roles,['Clerk','Owner','Cleaner']);
 for(const v of [{roles:{...named,turnover:'Owner'}},{roles:named,deposit:'separate'},{unsupported:true}])assert.ok((await run(v)).r.fallback);
 assert.equal((await run(null,{tool:{...tool,roles:named}})).calls,1);assert.equal((await run(null,{unsupported:true})).calls,1);
});
