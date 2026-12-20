import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {planLinkedRecords} from '../server/requirements/space/hci/linked-records.mjs';
import {readPrototypeDetail,readPrototypeTrial,savePrototypeComparison,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {linkedGroups} from '../ui/studio/linked-records.js';
import {createTempDir,removeTempDir} from './helpers.mjs';

// Different subject, storage names, captions and input order from the archived trials.
const text=id=>({id,type:'text'});
const list=(id,...fields)=>({id,name:id,type:'list',element:{fields},default:[]});
const expr=input=>({input});
const literal=value=>({literal:{type:'text',value}});
const eq=(name,fieldId,value)=>({compare:['eq',{get:{record:{var:name},fieldId}},value]});
const match=name=>({and:[eq(name,'item',expr('end.what')),eq(name,'box',expr('end.where')),eq(name,'stage',literal('open'))]});
const action=(id,inputFields,fieldId,expr,guard)=>({id,name:'Work',entityId:'entity.files',allowedRoles:['role.editor'],
  inputFields,effects:[{fieldId,expr}],...(guard?{guard}:{})});
function folders(filters){
  const inputText='Keep items in their own folder.';
  const hasKey=input=>({hasKey:{from:{field:'folders'},key:{code:expr(input)}}});
  const draft={schema:'aisep-rdl-space-draft/1',title:'Archive',inputText,
    clauses:[{text:inputText,kind:'behavior',targetStage:'behavior'}],sources:[{id:'source.user.1',kind:'user_stated',text:inputText}],
    entities:[{id:'entity.files',name:'Files',fields:[list('folders',text('code')),list('entries',text('item'),text('box'),text('stage'),text('secret'))]}],
    roles:[{id:'role.editor',name:'Editor'},{id:'role.reader',name:'Reader'}],holes:[],
    actions:[action('make',[text('new.code')],'folders',{appendRecord:{code:expr('new.code')}},{not:hasKey('new.code')}),
      action('put',[text('put.what'),text('put.where')],'entries',{appendRecord:{item:expr('put.what'),box:expr('put.where'),stage:literal('open'),secret:literal('private')}},hasKey('put.where')),
      action('end',[text('end.what'),text('end.where')],'entries',{map:{from:{field:'entries'},as:'e',value:{if:[match('e'),
        {update:{record:{var:'e'},fields:{stage:literal('closed')}}},{var:'e'}]}}},
        {compare:['gt',{count:{filter:{from:{field:'entries'},as:'z',where:match('z')}}},{literal:{type:'integer',unit:'1',value:0}}]})],
    queries:[{id:'places',name:'Places',sourceFieldId:'folders',businessKey:{scope:'entity.files',columns:['code']}},
      {id:'contents',name:'Contents',sourceFieldId:'entries',allowedRoles:['role.editor'],...(filters?{filters}:{})}],
    trajectory:{id:'example',name:'Keep',steps:[{id:'first',actionId:'make',input:{'new.code':'A'}},
      {id:'second',actionId:'put',input:{'put.where':'A','put.what':'book'}}]}};
  const {diagnostics,space}=compileDraft(draft);assert.deepEqual(diagnostics,[]);return space;
}
function session(t,space){
  const dir=createTempDir('relation-results-');t.after(()=>removeTempDir(dir));
  const target={comparison:'files',side:'new'};
  savePrototypeComparison(dir,'files',space,space);
  const read=()=>readPrototypeTrial(dir,target);
  function send(payload){
    const v=read();return updatePrototypeTrial(dir,target,{version:v.version,expectedRevision:v.revision,requestId:randomUUID(),...payload});
  }
  const command=(actionId,input)=>send({kind:'command',actionId,input});
  const detail=(key,v=read())=>readPrototypeDetail(dir,target,{table:'places',key:JSON.stringify(key),revision:String(v.revision),version:v.version});
  return {read,command,send,detail};
}

test('detail scopes a keyless query on the server, re-reads updates and never returns hidden fields or other folders',t=>{
  const {read,command,detail,send}=session(t,folders());
  for(const code of ['east','west']){
    assert.equal(command('make',{'new.code':code}).last.status,'allowed');
    command('put',{'put.what':code+'-only','put.where':code});
  }
  const before=read();assert.equal(before.linkedRecords.tables.length,1);
  assert.equal(before.linkedRecords.tables[0].related.length,1);
  assert.equal(before.linkedRecords.tables[0].related[0].rows,undefined);
  const result=detail('east');
  assert.deepEqual(result.related[0].rows,[{box:'east',item:'east-only',stage:'open'}]);
  assert.doesNotMatch(JSON.stringify(result),/west-only|private/);
  assert.equal(read().revision,before.revision);
  assert.throws(()=>detail('gone'),{code:'TRIAL_STALE'});
  const denied=command('end',{'end.where':'east','end.what':'west-only'});
  assert.equal(denied.last.status,'denied');assert.equal(denied.worldHash,before.worldHash);
  assert.equal(command('end',{'end.where':'east','end.what':'east-only'}).last.status,'allowed');
  assert.throws(()=>detail('east',before),{code:'TRIAL_STALE'});
  assert.equal(detail('east').related[0].rows[0].stage,'closed');
  assert.equal(detail('west').related[0].rows[0].stage,'open');
  const other=send({kind:'role',roleId:'role.reader'});
  assert.deepEqual(other.linkedRecords.tables[0].related,[]);
  assert.deepEqual(detail('east').related,[]);
});

test('the scope input must agree across the mandatory lookup, every write branch and the direct projection',()=>{
  const {model}=folders().base;
  const plan=()=>planLinkedRecords({model,queryModule:{queries:model.queries}})[0];
  const child=model.queries[1];child.projection.fields.alias=child.projection.fields.box;delete child.projection.fields.box;
  assert.equal(plan().related[0]?.parent,'alias');
  assert.equal(plan().links.find(l=>l.actionId==='end')?.inputId,'end.where');
  const update=model.actions[2].effects[0].value;
  update.value.else=structuredClone(update.value);
  update.value.else.condition.args[1].right.id='end.what';
  assert.ok(!plan().links.some(l=>l.actionId==='end'));
  child.projection.fields.alias=child.projection.fields.item;
  assert.deepEqual(plan().related,[]);
});

test('optional joins, paged child queries and ambiguous read projections do not create a shortcut',()=>{
  const {model}=folders().base;
  const plan=()=>planLinkedRecords({model,queryModule:{queries:model.queries}})[0];
  const q=model.queries[1];model.queries.push({...q,id:'other'});
  assert.deepEqual(plan().related,[]);model.queries.pop();
  q.window={limitInputId:'page'};assert.deepEqual(plan().related,[]);delete q.window;
  model.actions[1].guard={op:'any',args:[model.actions[1].guard,{op:'literal',value:true}]};
  assert.deepEqual(plan().related,[]);
});

test('hierarchy search includes deep descendants while cycles and missing parents stay disconnected',()=>{
  const table={columns:['seq','up','title'],key:'seq',parent:'up',hierarchy:{root:0},ordered:true,
    rows:[[1,0,'top'],[2,1,'second'],[3,2,'third'],[4,5,'cycle'],[5,4,'loop'],[6,99,'orphan'],[7,7,'self'],[8,0,'other']]
      .map(([seq,up,title])=>({seq,up,title}))};
  assert.deepEqual(linkedGroups(table).rows.map(r=>r.seq),[1,8]);
  const found=linkedGroups(table,'third');assert.deepEqual(found.rows.map(r=>r.seq),[1]);
  assert.equal(found.unlinked,4);assert.equal(linkedGroups(table,'loop').total,0);
  assert.equal(found.children.get(2)[0].title,'third');
});

function outline(){
  const inputText='Add outline headings below an existing heading.';
  const integer=id=>({id,type:'integer',unit:'1'});
  const draft={schema:'aisep-rdl-space-draft/1',title:'Outline',inputText,
    clauses:[{text:inputText,kind:'behavior',targetStage:'behavior'}],sources:[{id:'source.user.1',kind:'user_stated',text:inputText}],
    entities:[{id:'entity.files',name:'Outline',fields:[list('nodes',integer('u'),text('caption'),integer('n'))]}],
    holes:[],roles:[{id:'role.editor',name:'Editor'}],
    actions:[action('insert',[integer('above'),text('word')],'nodes',{appendRecord:{u:expr('above'),caption:expr('word'),
      n:{add:[{count:{field:'nodes'}},{literal:{type:'integer',unit:'1',value:1}}]}}})],
    queries:[{id:'list',name:'Contents',sourceFieldId:'nodes'},
      {id:'below',name:'Contents',sourceFieldId:'nodes',filters:[{fieldId:'u',inputFieldId:'anchor'}]}],
    trajectory:{id:'example',name:'Outline',steps:[0,1,2].map((above,i)=>({id:'step.add'+i,actionId:'insert',
      input:{word:'item'+i,above},expect:{status:'allowed'}}))}};
  const {diagnostics,space}=compileDraft(draft);assert.deepEqual(diagnostics,[]);return space;
}

test('an append-only sequence with a proven root and a direct child query supports parent selection without a business key',t=>{
  const {read,command}=session(t,outline());
  const table=()=>read().linkedRecords?.tables[0];
  assert.equal(table()?.key,'n');assert.equal(table().parent,'u');assert.equal(table().hierarchy.root,0);
  assert.equal(table().hierarchy.inputId,'above');
  for(const [word,above] of [['First',0],['Same',1],['Same',2]])assert.equal(command('insert',{word,above}).last.status,'allowed');
  assert.deepEqual(table().rows.map(r=>[r.n,r.u,r.caption]),[[1,0,'First'],[2,1,'Same'],[3,2,'Same']]);
});

test('a second parent interpretation, hidden expansion, mutable sequence or unsupported root disables inferred hierarchy',()=>{
  for(const change of [s=>s.base.model.queries.push({...s.base.model.queries[1],id:'alternative'}),
    s=>{s.base.model.queries[1].visibility.value=false;},
    s=>{s.base.model.actions[0].effects[0].value.right.items[0].fields.n.right.value=2;},
    s=>{s.trajectories[0].steps[0].input.above=7;}]){
    const space=outline();change(space);const {model}=space.base;
    assert.deepEqual(planLinkedRecords({model,queryModule:{queries:model.queries}},space),[]);
  }
});

test('a declared filter is applied before the per-folder projection even when hidden rows exist',t=>{
  const {command,detail}=session(t,folders([{fieldId:'stage',equals:'open'}]));
  command('make',{'new.code':'box'});
  for(const item of ['visible','archived'])command('put',{'put.where':'box','put.what':item});
  assert.equal(command('end',{'end.where':'box','end.what':'archived'}).last.status,'allowed');
  const result=detail('box');
  assert.deepEqual(result.related[0]?.rows,[{box:'box',item:'visible',stage:'open'}]);
  assert.doesNotMatch(JSON.stringify(result),/archived|closed|private/);
});

test('the root sentinel comes from an applicable example and contradictory roots prevent automatic selection',()=>{
  const space=outline(),{model}=space.base;
  const plan=()=>planLinkedRecords({model,queryModule:{queries:model.queries}},space);
  space.trajectories[0].steps[0].input.above=-1;
  assert.equal(plan()[0]?.hierarchy.root,-1);
  const other=structuredClone(space.trajectories[0]);other.steps[0].input.above=0;space.trajectories.push(other);
  assert.deepEqual(plan(),[]);
});

test('a name picker offers unique visible choices for homonyms, never orphans or cycles',async()=>{
  const {parentOptions}=await import('../ui/studio/linked-hierarchy.js');
  const table={columns:['k','up','title'],key:'k',parent:'up',hierarchy:{root:0},
    rows:[[1,0,'Pat'],[2,1,'Pat'],[3,2,'Max'],[4,9,'Missing'],[5,5,'Loop']].map(([k,up,title])=>({k,up,title}))};
  const options=parentOptions(table,linkedGroups(table,'Max'),row=>row.title,(_,en)=>en);
  assert.deepEqual(options.map(o=>o.value),[0,1,2,3]);
  assert.notEqual(options[1].label,options[2].label);assert.equal(options[3].label,'Max');
});

test('localized captions never translate a name or change the value supplied to a command',async()=>{
  const {relationValue}=await import('../ui/studio/relation-presentation.js');
  const zh={locale:'zh-CN'};
  assert.equal(relationValue({name:'Account status'},'enrolled',zh),'已录取');
  assert.equal(relationValue({name:'Display name'},'enrolled',zh),'enrolled');
  assert.equal(relationValue({name:'Status'},'enrolled',{locale:'en'}),'enrolled');
  assert.equal(relationValue({name:'Status'},'Custom',zh),'Custom');
});

test('adding a descendant opens only its ancestors and selects the page containing its root',async()=>{
  const hierarchy=await import('../ui/studio/linked-hierarchy.js');
  const rows=Array.from({length:21},(_,i)=>({k:i+1,p:0}));rows.push({k:22,p:21});
  const before={rows,key:'k',parent:'p',ordered:true,hierarchy:{root:0}};
  const after={...before,rows:[...rows,{k:23,p:22}]};
  assert.deepEqual(hierarchy.revealInsertion(before,after,[2,21,22],20),{page:1,collapsed:[2]});
  const separate={...before,rows:[...rows,{k:23,p:0}]};
  assert.deepEqual(hierarchy.revealInsertion(before,separate,[2,21],20),{page:1,collapsed:[2,21]});
});
