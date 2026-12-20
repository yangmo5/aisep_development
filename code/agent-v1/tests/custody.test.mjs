import assert from 'node:assert/strict';import {test}from'node:test';
import {withUnifiedIntake,isUnifiedQuestion}from'../server/core/unified-intake.mjs';
import {validateNewRecurringQuestions}from'../server/requirements/space/hci/recurring-clarification.mjs';
import {initialIntakeSources}from'../server/requirements/space/hci/initial-intake.mjs';
const prompt='At our archive, collect customer tapes, hold them in numbered storage, book a restoration station, check identity twice before processing and hand the masters back to their owners.';
test('a custody workflow can ask four linked choices once and omit already covered decisions',async()=>{
 const first=ask=>withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({tool:{kind:'custody',ask}})})},prepareIntake:async()=>({fallback:true})},{}).prepareIntake({text:prompt});
 const result=await first(['intake','resources','identity','settlement']);assert.equal(result.questions?.length,4);
 validateNewRecurringQuestions(result.questions,prompt);assert.ok(result.questions.every(q=>isUnifiedQuestion(q.id)));
 const fewer=await first(['resources','identity']);assert.equal(fewer.questions.length,2);assert.ok((await first(['resources','resources'])).fallback);
 const {userMessages,questions}=initialIntakeSources({result:{intake:{requestId:'request',questions:fewer.questions}}},fewer.questions.map((q,i)=>({questionId:q.id,text:['Release the slot at pickup.','Require a second clerk.'][i]})));
 let count=0;const flow=withUnifiedIntake({modelClient:{chat:async([sys,user])=>{count++;assert.ok(sys.content.includes(fewer.questions[0].text));assert.ok(user.content.includes(userMessages[0].text));return {content:'{"unsupported":true}'};}},draft:async()=>({fallback:true})},{});
 const bundle={userMessages:[{id:'source.user.1',text:prompt},...userMessages],knowledge:questions};await flow.draft({text:prompt+'\n'+userMessages[0].text,sourceBundle:bundle});assert.equal(count,1);
 questions[0].text+='modified';await flow.draft({text:prompt,sourceBundle:bundle});assert.equal(count,1);
});
import {randomUUID}from'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {validateCompiledSpace} from '../server/requirements/space/drafting/draft-gate.mjs';
import {createSpaceRecord}from'../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial}from'../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir}from'./helpers.mjs';
import {custodyDraft}from'../server/core/custody-draft.mjs';
const design={kind:'custody',title:'Archive recovery',prefix:'AR',item:'Tape',customer:'Donor',service:'Transfer',storage:'Cabinet',equipment:'Station',process:'Restore',result:'Master',roles:['Desk','Courier','Operator','Supervisor'],duplicate:'warn',release:'checkout',verifier:'peer',pickupFee:35,days:12,escalate:20,shipping:true};
async function setup(t,amend={}){
 const {draft}=custodyDraft(prompt,{...design,...amend}),v=validateDraft(draft,{inputText:prompt});assert.ok(v.valid,JSON.stringify(v.diagnostics.slice(0,4)));
 const {space}=compileDraft(draft),gate=validateCompiledSpace(space,{trajectoryId:space.trajectories[0].id});assert.ok(gate.ok,JSON.stringify(gate.diagnostics?.slice(0,4)));
 const dir=createTempDir('custody-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
 const state=()=>readPrototypeTrial(dir);let s=state();assert.equal(s.flowCheck.status,'passed',JSON.stringify(s.flowCheck).slice(0,1000));
 function send(values){s=updatePrototypeTrial(dir,{}, {version:s.version,expectedRevision:s.revision,requestId:randomUUID(),...values});return s;}
 const role=(name,participant=1)=>send({kind:'role',roleId:'role.'+name,participant}).surface;
 let at=110;
 function run(op,id,values={},allow=true){const input=Object.fromEntries(Object.entries({id,event:randomUUID(),at:at++,...values}).map(([k,v])=>[op+'.'+k,v]));const before=s.worldHash;
  const result=send({kind:'command',roleId:s.roleId,participant:s.participant,actionId:'action.interaction.'+op,input});
  assert.equal(result.last.status,allow?'allowed':'denied',op+': '+JSON.stringify(result.last.reasonCodes));if(!allow)assert.equal(result.worldHash,before);return result.surface;}
 const deny=(...args)=>run(...args,false);
 const data={customer:'Dana',item:'Master',type:'Tape',phone:'12345678',tail:'5678',address:'North',day:'20261215',start:100,end:160,service:'Basic',memo:'',extras:'',confirmed:false};
 const book=(id,changes={})=>run('book',id,{...data,...changes});
 const deliver=id=>{role('owner');run('assign',id,{person:'Sam',reason:''});role('carrier');for(const event of ['depart','collect','deliver'])run('travel',id,{step:event,reason:''});role('owner');};
 const check=(id,changes={})=>({order:id,item:'Master',tail:'5678',tag:'tag-'+id,...changes});
 return {role,run,deny,data,book,deliver,check,state:()=>s};
}
test('distinct items, supervisor resolution, two different staff and signed or tracked handover with checkout release',async t=>{
 const {book,run,role,deny,data,deliver,check}=await setup(t);const a='AR-20261215-001',b='AR-20261215-002';
 book(a);deny('book',b,data);book(b,{confirmed:true});deliver(a);deliver(b);
 const position={asset:'B',start:200,end:300,tag:'tag-'+a};run('store',a,position);deny('store',b,{...position,tag:'tag-'+b});
 run('store',b,{...position,asset:'C',tag:'tag-'+b});run('plan',a,{asset:'W',start:300,end:360});deny('plan',b,{asset:'W',start:320,end:450});
 const current=role('operator');assert.equal(current.contacts,undefined);assert.equal(current.accounts,undefined);const second=current.rows[1];
 run('check',a,check(a));deny('check',a,check(a));role('operator',2);const bad=run('check',a,check(a,{item:'Other'}));assert.equal(bad.rows[0].held,true);assert.deepEqual(bad.rows[1],second);
 deny('begin',a,{start:300});const trail=role('manager').trail;assert.equal(trail.at(-1).itemMismatch,true);assert.equal(trail.at(-1).suppliedItem,'Other');
 run('resolve',a,{reason:'Labels checked'});role('operator');run('check',a,check(a));role('operator',2);run('check',a,check(a));role('operator');
 const active=run('begin',a,{start:300});assert.equal(active.storage[0].end,300);
 const out={end:360,label:'M0',grams:89,position:'Shelf',treatment:'Returned'};deny('finish',a,{...out,grams:0});run('finish',a,out);
 role('owner');const receipt={order:a,customer:'Dana',tail:'5678',label:'M0',grams:89,mode:'pickup',signature:'Dana',recipient:'',tracking:''};
 deny('handover',a,{...receipt,signature:''});deny('handover',a,{...receipt,mode:'ship'});deny('handover',a,{...receipt,tail:'0000'});
 const completed=run('handover',a,receipt);assert.equal(completed.rows[0].status,'done');assert.deepEqual(completed.rows[1],second);deny('handover',a,receipt);
});
test('guarded cancellation retains actual charges and prevents duplicate refunds, disabled slots and downtime block only their intervals',async t=>{
 const {book,run,role,deny,deliver}=await setup(t,{verifier:'supervisor',release:'completion'});const a='AR-20261215-001';book(a);deliver(a);
 role('manager');run('blockStorage','block1',{asset:'B',start:10,end:900,reason:'Unavailable'});run('blockStation','block2',{asset:'W',start:290,end:310,reason:'Unavailable'});
 role('owner');const loc={asset:'B',start:210,end:300,tag:'tag-'+a};deny('store',a,loc);run('store',a,{...loc,asset:'A'});deny('plan',a,{asset:'W',start:300,end:360});
 const ready=run('plan',a,{asset:'W',start:310,end:370});assert.equal(ready.storage[1].end,370);
 const amount={kind:'receive',amount:10000,reason:'Deposit',reference:''};role('carrier');deny('money',a,amount);role('owner');run('money',a,amount);
 role('manager');run('cancel',a,{storageCost:500,reason:'Declined'});role('owner');deny('money',a,{...amount,kind:'request',amount:6500});run('money',a,{...amount,kind:'request',amount:6000});
 role('manager');const ending=run('refund',a,{reason:'Difference'});assert.equal(ending.accounts[0].paid,4000);assert.equal(ending.accounts[0].due,4000);deny('refund',a,{reason:'Difference'});
});
import {custodyChange,custodyRegistration} from '../server/requirements/space/custody.mjs';
import {custodyAlert,custodyConflict,custodyOrder} from '../ui/studio/custody-view.js';
test('service presentation joins by stable key, not identical item names, and age thresholds stay strict across a revision',()=>{
 const {title,...spec}=design,p={...spec,suffixSearch:false,finance:true},row={id:'AR-20261215-001',status:'ready',finished:1000,day:'20261215'};
 assert.equal(custodyOrder(p,[row],row.day),'AR-20261215-002');assert.equal(custodyAlert(p,row,1000+12*1440),'');assert.equal(custodyAlert(p,row,1001+12*1440),'late');assert.equal(custodyAlert(p,row,1001+20*1440),'escalated');
 assert.equal(custodyAlert(p,{...row,status:'done'},1001+20*1440),'');assert.equal(custodyAlert(p,{...row,status:'arrived',arrived:100},221),'delay');
 const ranges=[{order:row.id,asset:'C',start:100,end:125}];assert.equal(custodyConflict(ranges,'C',125,150),undefined);assert.equal(custodyConflict(ranges,'C',124,150).order,row.id);
 assert.equal(custodyChange(p,{days:5},'超过 12 天改为超过 5 天，现有未交接单也适用').days,5);assert.equal(custodyChange(p,{days:2},'超过 12 天改为超过 5 天'),null);assert.equal(custodyChange(p,{days:9},'超过 9 天改为超过 5 天'),null);
 assert.equal(custodyChange(p,{suffixSearch:true},'前台查电话后四位').suffixSearch,true);
 const values={'book.id':row.id,'book.phone':'1234567','book.day':row.day,'book.tail':'4567'};assert.ok(custodyRegistration(p,[],values));assert.ok(!custodyRegistration(p,[row],values));assert.ok(!custodyRegistration(p,[],{...values,'book.tail':'9876'}));
});
import {describeProcessApplication,processApplicationFiles,validateProcessInput} from '../server/harness/process-application.mjs';
import {buildCandidates} from '../server/requirements/space/materialize.mjs';
test('desktop package binds an approved multi-role editor to its routes without importing Studio or trial records',()=>{
 const {draft}=custodyDraft(prompt,design),{space}=compileDraft(draft);const {model,queryModule}=buildCandidates(space).candidates.find(c=>c.valid);
 const operations=[...model.actions,...queryModule.queries].map(({id})=>({operationId:id,path:'/api/'+id,method:id.startsWith('query')?'GET':'POST'}));
 const view=describeProcessApplication({model,queryModule,operations,title:draft.title});
 assert.equal(view?.surface?.kind,'custody');assert.equal(view.queries.length,8);assert.equal(view.commands.find(c=>c.id==='action.interaction.book').fields.find(f=>f.id==='book.confirmed').type,'bool');
 assert.equal(validateProcessInput([{id:'cmd',fields:[{id:'consent',type:'bool'}]}],'cmd',{consent:false}).ok,true);
 assert.equal(validateProcessInput([{id:'cmd',fields:[{id:'consent',type:'bool'}]}],'cmd',{consent:'true'}).ok,false);
 const files=processApplicationFiles(view);assert.ok(files['public/app.js'].includes('function createCustodyView'));assert.ok(!files['public/app.js'].includes('/requirement-space/trials'));
 assert.equal(describeProcessApplication({model,queryModule,operations:operations.slice(1),title:draft.title}),null);
});
import {evaluateExpressionV2} from '../server/requirements/value-language-v2.mjs';
test('catalog lookup pays one validation per list per expression and distinct bindings never share list results',()=>{
 const f=id=>({op:'field',id}),variable=name=>({op:'variable',name}),compare=(left,right)=>({op:'compare',operator:'eq',left,right});
 const symbols=['catalog','requests'].map(id=>({kind:'field',id,nullable:false,nonEmpty:false,valueType:{kind:'list',elementType:{kind:'integer',unit:'1'}}}));
 const lookup={op:'only',collection:{op:'filter',collection:f('catalog'),as:'item',predicate:compare(variable('item'),f('target'))}};
 symbols.push({kind:'field',id:'target',nullable:false,nonEmpty:false,valueType:{kind:'integer',unit:'1'}});
 const values={catalog:{kind:'known',value:Array.from({length:100},(_,i)=>i)},requests:{kind:'known',value:Array.from({length:100},(_,i)=>i)},target:{kind:'known',value:58}};
 const request={op:'map',collection:f('requests'),as:'query',value:compare(variable('query'),lookup)};
 const result=evaluateExpressionV2(request,{values,symbols});assert.equal(result.kind,'value',JSON.stringify(result.diagnostics?.slice(0,1)));assert.deepEqual(result.value.value,values.catalog.value.map(x=>x===58));
 values.catalog.value[58]=100;assert.equal(evaluateExpressionV2(request,{values,symbols}).diagnostics[0].code,'CARDINALITY_MISMATCH');
 values.catalog.value=[3,8,6];values.requests.value=[6,3,8];lookup.collection.predicate.right=variable('query');request.value=lookup;assert.deepEqual(evaluateExpressionV2(request,{values,symbols}).value.value,[6,3,8]);
 values.catalog.value[0]='3';assert.equal(evaluateExpressionV2(request,{values,symbols}).diagnostics[0].code,'TYPE_MISMATCH');
});
test('each operation in the handover workflow has a successful executable review example',()=>{
 const {draft}=custodyDraft(prompt,{...design,verifier:'supervisor'});const example=draft.scenarios.flatMap(s=>s.steps).filter(s=>s.expect.status==='allowed');assert.deepEqual(draft.actions.filter(a=>!example.some(s=>s.actionId===a.id)).map(a=>a.id),[]);
});
