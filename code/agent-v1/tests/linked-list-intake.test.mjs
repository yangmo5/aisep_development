import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {canStartLinkedList,withLinkedListIntake} from '../server/core/linked-list-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeDetail,readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

// The first request and trial values are from model-freedom/plan.json, case L.
const requests=[
  ['给书展登记展位和每个展位的参展作品，点展位只看这个展位的作品。','展位','参展作品'],
  ['记录菜园和每块菜园里种的蔬菜，点击菜园只显示该菜园的蔬菜。','菜园','蔬菜'],
  ['登记相册，在每个相册下添加照片标题，点开相册查看对应的照片标题。','相册','照片标题'],
  ['Track research projects and notes for each project. Click a project to see only its notes.','research projects','notes'],
  ['Record albums and tracks. Each track belongs to one album. Select an album to view its tracks.','albums','tracks'],
];
const [original,parent,child]=requests[0];
const body=text=>({quickPrototype:true,text});
function harness(reply){
  const calls=[],fallbacks=[];
  const workflow=withLinkedListIntake({
    modelClient:{async chat(messages,tools,options){
      calls.push({messages,tools,options});
      return {content:typeof reply==='string'?reply:JSON.stringify(reply),usage:{total_tokens:42}};
    }},
    async prepareIntake(packet){fallbacks.push(packet);return {full:true};},
    async draft(packet){return {full:true,...packet};},
  });
  return {workflow,calls,fallbacks};
}
async function prepare([text,parent,child]){
  assert.equal(canStartLinkedList(body(text)),true,text);
  const {workflow,calls,fallbacks}=harness({parent,child});
  const result=await workflow.prepareIntake({text});
  assert.deepEqual(fallbacks,[]);
  assert.equal(result.receipt.kind,'linked-list');
  assert.deepEqual(result.questions,[]);
  assert.equal(calls.length,1);
  const [{messages,tools,options}]=calls;
  assert.deepEqual(messages.at(-1),{role:'user',content:text});
  assert.deepEqual(tools,[]);
  assert.equal(options.maxTokens,4096);
  assert.equal(options.responseFormat,'json_object');
  const prepared=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
  assert.equal(prepared.validation.ok,true);
  assert.equal(prepared.meta.usage.total_tokens,42);
  assert.deepEqual(prepared.meta.linkedList,{parent,child});
  const {draft}=prepared;
  assert.equal(draft.inputText,text);
  assert.deepEqual(draft.sources.filter(s=>s.kind==='user_stated').map(s=>s.text),[text]);
  assert.deepEqual(draft.queries.map(q=>q.name),[parent,child]);
  assert.equal((await workflow.reviewCandidate({draft})).ok,true);
  assert.equal((await workflow.reviewCandidate({draft:{...draft,title:'changed'}})).ok,false);
  assert.equal(calls.length,1);
  const {space,diagnostics}=compileDraft(draft);
  assert.deepEqual(diagnostics,[]);
  return space;
}

// Read the same bindings as the Studio form. No knowledge of generated action or input IDs.
async function trial(t,request){
  const space=await prepare(request);
  const dir=createTempDir('linked-list-');t.after(()=>removeTempDir(dir));
  createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const initial=read();
  assert.equal(initial.flowCheck.status,'passed');
  assert.equal(initial.linkedRecords.tables.length,1);
  const [table]=initial.linkedRecords.tables;
  assert.deepEqual(table.rows,[]);
  assert.equal(table.related.length,1);
  const [related]=table.related,[link]=table.links;
  assert.ok(related.filter && related.parent);
  assert.equal(related.rows,undefined);
  assert.equal(link.related,true);
  assert.equal(link.actionId,related.create[0].actionId);
  function form(plan,binding){
    assert.equal(plan.create.length,1);
    const [add]=plan.create;
    assert.equal(add.auto,true);
    const command=initial.commands.find(c=>c.id===add.actionId);
    const fields=command.inputs.filter(f=>f.id!==add.inputId && f.id!==binding?.inputId);
    assert.equal(fields.length,1);
    assert.equal(fields[0].type,'text');
    assert.ok(fields[0].name && !/编号|\bid\b/iu.test(fields[0].name));
    return (name,id,owner)=>{
      const {version,revision}=read();
      const input={[fields[0].id]:name,[add.inputId]:id,...(binding?{[binding.inputId]:owner}:{})};
      return updatePrototypeTrial(dir,{}, {kind:'command',requestId:randomUUID(),version,expectedRevision:revision,actionId:add.actionId,input});
    };
  }
  const detail=(key,view=read())=>readPrototypeDetail(dir,{}, {table:table.queryId,key:JSON.stringify(key),revision:String(view.revision),version:view.version}).related[0].rows;
  return {read,detail,add:form(table),put:form(related,link),table,related};
}

for(const request of requests)test(`two named lists with scoped details: ${request[0]}`,async t=>{
  const {read,add,put,detail,table,related}=await trial(t,request);
  const a=randomUUID(),b=randomUUID();
  const [first,second,...items]=request===requests[0]?['东厅','西厅','春','夏','秋']:['North','South','One','Two','Three'];
  assert.equal(add(first,a).last.status,'allowed');
  assert.equal(add(second,b).last.status,'allowed');
  const before=read();
  assert.deepEqual(detail(a),[]);
  for(const [i,item] of items.entries())assert.equal(put(item,randomUUID(),i===2?b:a).last.status,'allowed');
  const fresh=read().linkedRecords.tables[0];
  assert.deepEqual(fresh.rows.map(row=>[row[table.key],row.name]),[[a,first],[b,second]]);
  assert.deepEqual(detail(a).map(row=>[row[related.parent],row.name]),[[a,items[0]],[a,items[1]]]);
  assert.deepEqual(detail(b).map(row=>[row[related.parent],row.name]),[[b,items[2]]]);
  assert.throws(()=>detail(a,before),{code:'TRIAL_STALE'});
  assert.throws(()=>detail(randomUUID()),{code:'TRIAL_STALE'});
});

test('duplicate labels are ordinary data, orphan, blank and duplicate-key writes leave both lists intact',async t=>{
  const {add,put,detail,read}=await trial(t,requests[2]);
  const a=randomUUID(),b=randomUUID(),id=randomUUID();
  for(const key of [a,b])assert.equal(add('同名',key).last.status,'allowed');
  assert.equal(put('同名内容',id,a).last.status,'allowed');
  assert.equal(put('同名内容',randomUUID(),a).last.status,'allowed');
  const before=read();
  for(const reject of [()=>add('  ',randomUUID()),()=>add('重复键',a),()=>put('无归属',randomUUID(),randomUUID()),
    ()=>put('混用名称',randomUUID(),'同名'),()=>put('重复键',id,b),()=>put('  ',randomUUID(),b)]){
    assert.equal(reject().last.status,'denied');
    assert.equal(read().worldHash,before.worldHash);
  }
  assert.deepEqual(detail(a).map(row=>row.name),['同名内容','同名内容']);
  assert.deepEqual(detail(b),[]);
});

test('eligibility is restricted to a new plain-text quick prototype',()=>{
  for(const extra of [{quickPrototype:false},{intent:'feedback'},{reference:{}},{intakeRequestId:'pending'},
    {materials:[{}]},{images:['part']},{text:null},{text:' '},{text:' '.repeat(900)+original}]){
    assert.equal(canStartLinkedList({...body(original),...extra}),false);
  }
  assert.equal(canStartLinkedList(null),false);
});

test('ambiguous ownership, more fields, roles and additional behavior bypass extraction, even on direct use',async()=>{
  for(const text of [
    '记录姓名和温度，温度允许负数和小数。','登记项目和任务，点项目查看所有任务。','登记项目和任务。',
    '登记项目和每个项目的任务，点项目看该项目的负责人。','登记项目和每个小组的任务，点击项目只看它的任务。',
    '登记项目和每个项目的任务和负责人，点击项目只看它的任务。','登记项目和每个项目的任务，每项任务下再登记步骤，点项目只看该项目的任务。',
    '管理员登记项目和每个项目的任务，点项目只看该项目的任务。',original+'只有本人可以登记。',original+'在展位列表显示各自的作品数量。',
    original+'作品要填写作者和日期。',original+'允许删除和修改。',original+'名称不能重复。',original+'还要上传附件。',
    'Track projects and tasks for each project. Click a project to see all tasks.',
    'Register groups and members for each group. Only owners can add members. Click a group to see its members.',
    'Track albums and tracks with prices for each album. Select an album to see its tracks.',
    'Record albums and tracks for each album. Click an album to view its tracks sorted by date.',
  ]){
    assert.equal(canStartLinkedList(body(text)),false,text);
    const {workflow,calls,fallbacks}=harness({parent,child});
    assert.deepEqual(await workflow.prepareIntake({text}),{full:true});
    assert.deepEqual(fallbacks,[{text}]);assert.equal(calls.length,0);
  }
});

test('only exact source labels in the right roles are accepted, without inferred fields or rules',async()=>{
  for(const reply of ['{',null,{unsupported:true},{parent},{parent,child:''},{parent:child,child:parent},
    {parent:'书展',child},{parent,child:'作品编号'},{parent,child:'参展'},{parent,child,fields:['编号']},
    {parent,child,unique:true},{parent,child,permissions:[]},{parent,child:{name:child}}]){
    const {workflow,calls,fallbacks}=harness(reply);
    assert.deepEqual(await workflow.prepareIntake({text:original}),{full:true});
    assert.equal(calls.length,1);assert.equal(fallbacks.length,1);
    assert.equal(fallbacks[0].text,original);
    assert.equal(fallbacks[0].shortcut.kind,'linked-list');
    const result=await workflow.draft({text:original});
    assert.equal(result.full,true);assert.equal(result.text,original);
  }
});

test('equivalent ownership and exclusive-detail phrases retain the complete record nouns',async()=>{
  for(const request of [
    ['登记车队和每个车队下的车辆，点击车队看对应明细。','车队','车辆'],
    ['记录客户和每个客户的联系记录，点击客户查看其对应的联系记录。','客户','联系记录'],
    ['登记剧团和演员，每位演员属于一个剧团，选择剧团时只显示该剧团的演员。','剧团','演员'],
    ['登记仓库和货物，货物归属仓库，点开仓库只显示里面的货物。','仓库','货物'],
    ['Keep a list of shelves and books on each shelf. Select a shelf to see its books.','shelves','books'],
    ['Log batches and samples per batch. Click on a batch to list its samples only.','batches','samples'],
    ['Create folders and add files to each folder. Open a folder to see only the files in it.','folders','files'],
    ['Register galleries and their exhibits. Clicking a gallery shows only its exhibits.','galleries','exhibits'],
  ])await prepare(request);
});

test('embedded conditions, ambiguous references and missing ownership never become part of a record label',()=>{
  for(const text of [
    '登记项目和每个项目的已完成任务，点击项目查看任务。',
    '登记订单和每个订单的商品含备注，点订单只看订单的商品。',
    '登记订单和每个订单的带备注商品，点订单只看订单的商品。',
    '登记团队和每个团队的成员，点击团队显示全部团队的成员。',
    '登记小组和每个小组的成员，点击小组只看另一个小组的成员。',
    '登记项目和任务，点击项目看任务。',
    '登记团队和每个团队的成员，点团队只看团队的成员并导入数据。',
    'Track projects and completed tasks per project. Select a project to see its tasks.',
    'Register sessions and notes in each session. Click a session to see the notes for another session.',
    'Log meetings and notes. Click a meeting to see all notes.',
    'Add groups and members for each group. Click a group to view its members and details.',
  ])assert.equal(canStartLinkedList(body(text)),false,text);
});
