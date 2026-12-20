import {test} from 'node:test';import assert from 'node:assert/strict';
import {worksheet,validateSheet,inputUnits,renderNumber,sheetValues} from '../server/requirements/space/worksheet.mjs';
const form={kind:'worksheet',inputs:[{key:'length',label:'Length',min:0.01},{key:'factor',label:'Factor',min:1},{key:'cut',label:'Offcut',min:0},{key:'bundle',label:'Per roll',min:1,whole:true}],outputs:[
 {key:'net',label:'Net',formula:'(length-cut)*factor/100',unit:'m',digits:2},{key:'buy',label:'Buy',formula:'ceil(net/bundle)',unit:'rolls',digits:0}],checks:[{condition:'cut<=length',message:'Offcut exceeds length'}]};
const row=(v={})=>({id:'A',name:'A',switched:false,credit:false,...Object.fromEntries(Object.entries({length:100,factor:1,cut:0,bundle:1,...v}).map(([k,n])=>[k,inputUnits(n)]))});
test('user equations, exact fractions before ceiling, earlier results and validation',()=>{
 assert.ok(validateSheet(form));assert.equal(inputUnits('0.9'),900);assert.equal(inputUnits('5.0005'),null);
 assert.deepEqual(sheetValues(form,row({length:100.001})).text,{net:'1.00',buy:'2'});
 assert.deepEqual(sheetValues(form,row({length:300,factor:1.1,cut:100})).text,{net:'2.20',buy:'3'});
 assert.equal(sheetValues(form,row({length:110,cut:10})).text.buy,'1');
 assert.throws(()=>sheetValues(form,row({bundle:0})));assert.throws(()=>sheetValues(form,row({cut:120})),/Offcut exceeds length/);
 assert.throws(()=>sheetValues(form,row({factor:0.9})));assert.throws(()=>sheetValues(form,row({bundle:1.8})));
 for(const formula of ['a+b','net','1/','1 2','x(0)','length.value','sqrt(length)','ceil()','this','constructor'])assert.equal(validateSheet({...form,outputs:[{...form.outputs[0],formula}]}),false);
});
test('summary and suggested purchase switches never mutate projected values',()=>{
 const rows=[row({length:101}),{...row({length:321}),id:'B',switched:true}];
 const a=worksheet({...form,sum:'net'},rows);assert.equal(a.count,1);assert.equal(a.total,'1.01');
 const b=worksheet({...form,roundUp:{value:'net',step:0.5}},rows);assert.equal(b.entries[0].suggested,undefined);assert.equal(b.entries[1].suggested,'3.50');assert.equal(b.entries[1].text.net,'3.21');
});
test('a stock count is effective from its own position only and each confirmed run consumes stock once',()=>{
 const cfg={...form,deduct:[{value:'net',pack:'bundle',count:'buy'}]},set={...row({length:1.25}),credit:true,id:'credit'},old=row(),second={...row({length:150}),id:'B'};
 const after=worksheet(cfg,[old,set,second]);assert.equal(after.entries.length,2);assert.equal(after.entries[0].text.buy,'1');assert.equal(after.entries[1].missing.net,'0.25');assert.equal(after.entries[1].needed.buy,'1');assert.equal(renderNumber(after.remaining.net,2),'0.00');
});
test('a displayed precision in round() can be used as explicit intermediate precision',()=>{
 const cfg={...form,outputs:[{key:'out',label:'cost',formula:'round(length/3,2)*3',digits:2}]};
 assert.equal(sheetValues(cfg,row({length:1})).text.out,'0.99');
});

test('a different batch size scales only the requested measures, leaves the controls and saved run untouched',async()=>{
 const {scaleInputs}=await import('../server/requirements/space/worksheet.mjs');
 const plan={...form,compare:3,scale:{basis:'length',targets:['cut']}};
 assert.ok(validateSheet(plan));const original=row({length:15,cut:4.5,bundle:2});
 assert.deepEqual(scaleInputs(plan,original,'18'),{length:18000,cut:5400,bundle:2000,factor:1000});assert.equal(original.length,15000);
 assert.throws(()=>scaleInputs(plan,original,0));assert.throws(()=>scaleInputs(plan,{...original,length:0},2));
 assert.equal(validateSheet({...plan,scale:{basis:'length',targets:['length']}}),false);
 assert.equal(validateSheet({...plan,scale:{basis:'length',targets:['unknown']}}),false);
 assert.equal(validateSheet({...plan,deduct:[{value:'net',pack:'bundle',count:'buy'}]}),false);
 const {worksheetDraft}=await import('../server/core/worksheet-draft.mjs');const {validateDraft}=await import('../server/requirements/space/drafting/draft-schema.mjs');
 const text='Save and compare different measured plans.',built=worksheetDraft(text,{...plan,title:'Measurements'});
 assert.ok(built.draft.actions.some(a=>a.id==='action.interaction.remove'));
 const checked=validateDraft(built.draft,{inputText:text});assert.ok(checked.valid,JSON.stringify(checked.diagnostics));
});

test('a tuning question keeps the JSON response contract through the submitted card',async()=>{
 const {withUnifiedIntake}=await import('../server/core/unified-intake.mjs');
 const {initialIntakeSources}=await import('../server/requirements/space/hci/initial-intake.mjs');
 const original='Compare batches, tuning the rate on screen.';let count=0,followup;
 const modelClient={chat:async(msg,tools,options)=>{assert.equal(options.responseFormat,'json_object');count++;
  if(count===1)return {content:JSON.stringify({tool:{kind:'tuning',ask:['parameters','saved']}})};
  followup=msg[0].content;return {content:JSON.stringify({tool:{...form,compare:3,notes:['Temperature'],title:'Batch rates'}})};}};
 const engine=withUnifiedIntake({modelClient,prepareIntake:async()=>({}),draft:async()=>({})},{});
 const {questions}=await engine.prepareIntake({text:original});assert.equal(questions.length,2);
 const {userMessages,questions:knowledge}=initialIntakeSources({result:{intake:{requestId:'Q',questions}}},questions.map(q=>({questionId:q.id,text:q.options[0].text})));
 const r=await engine.draft({text:original+'\n'+userMessages[0].text,sourceBundle:{userMessages:[{id:'source.user.1',text:original},...userMessages],knowledge}});
 assert.match(followup,/JSON/i);assert.ok(r.ok);assert.equal(r.meta.surface.compare,3);
});
test('saved estimates can be ordered by an exact result without reordering any transactions',async()=>{
 const {sheetOrder}=await import('../server/requirements/space/worksheet.mjs');
 const plan={...form,sort:{value:'net',order:'desc'},copy:true,clipboard:true};assert.ok(validateSheet(plan));
 const saved=[100,100.002,100.001,100.001,1100].map((length,i)=>({...row({length}),id:String(i)}));const before=structuredClone(saved);
 const {entries}=worksheet(plan,saved);assert.deepEqual(sheetOrder(entries),[4,3,2,1,0]);
 assert.deepEqual(sheetOrder(entries,'desc'),[4,1,3,2,0]);assert.deepEqual(sheetOrder(entries,'asc'),[0,3,2,1,4]);
 assert.deepEqual(entries.map(e=>e.row),before);assert.deepEqual(saved,before);
 for(const rule of [{sort:{value:'cut',order:'asc'}},{sort:{value:'buy',order:'desc',limit:1}},{sort:null},{clipboard:'yes'},{copy:0},{copy:true,increment:'more'},{sort:{value:'net',order:'reverse'}}])assert.equal(validateSheet({...form,...rule}),false);
});

test('a journal total adds all posted rounded line amounts, independently of selectable estimates',()=>{
 const journal={item:'Invoice',date:'Service date',remove:false,total:'price'};
 const spec={kind:'worksheet',inputs:[{key:'units',label:'Units',min:1,whole:true}],outputs:[{key:'price',label:'Fee',formula:'units/3',digits:2}],journal};
 const entries=[1,2,3].map(n=>({id:'R'+n,name:'R'+n,units:1000,day:20210,switched:n===1}));
 assert.equal(validateSheet(spec),true);const w=worksheet(spec,entries);
 assert.equal(w.total,'0.99');assert.equal(w.count,3);assert.equal(worksheet(spec,[]).total,'0.00');
 assert.equal(validateSheet({...spec,sum:'price'}),false);
 for(const total of ['missing','units',0,null])assert.equal(validateSheet({...spec,journal:{...journal,total}}),false);
 const estimate=worksheet({...spec,journal:undefined,sum:'price'},entries);
 assert.equal(estimate.count,2);assert.equal(estimate.total,'0.67');
});
