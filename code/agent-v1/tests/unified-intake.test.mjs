import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {canStartUnified,withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileWorkspace} from '../server/core/workspace-draft.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord,readSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,readPrototypeDetail,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {currentDisplay} from '../server/requirements/space/hci/linked-records.mjs';
import {workingIdentity} from '../server/requirements/space/hci/governance.mjs';
import {changeLinkedDisplay} from '../server/core/linked-display-change.mjs';
import {displayTable} from '../ui/shared/linked-display.js';
import {ambiguousRecordTarget} from '../server/requirements/space/hci/record-target.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const owner='登记人',observer='访客';
const record=(name,parent)=>({name,...(parent?{parent}:{}),fields:[{label:name+'名称',kind:'text',required:true}],read:[owner,observer],add:{label:'登记'+name,roles:[owner]}});
const base=()=>({title:'采集记录',summary:'选择采集点查看标本',roles:[owner,observer],records:[record('采集点'),record('标本','采集点')]});
const marked=()=>({...base(),summary:'登记人可以登记和签收',records:[{...record('物品'),flags:[{label:'已签收',set:'签收',roles:[owner]}]}]});
function mock(reply){
  const calls=[];
  const workflow=withUnifiedIntake({modelClient:{chat:async(messages,tools,options)=>{
    calls.push({messages,options});return {content:JSON.stringify(reply),usage:{total_tokens:27}};
  }},prepareIntake:async packet=>({fallback:true,...packet})},{});
  return {calls,workflow};
}
function setup(t,description,proposal){
  const {draft}=compileWorkspace(description,proposal);
  assert.ok(validateDraft(draft,{inputText:description}).valid);
  const {space}=compileDraft(draft),dir=createTempDir('unified-trial-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body})};
  const run=(name,values)=>op({kind:'command',actionId:'action.work.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
  const role=name=>op({kind:'role',roleId:read().roles.find(r=>r.name===name).id});
  const view=()=>readSpaceRecord(dir).space;
  const preview=async(text,reply)=>{
    const {revision,hash}=workingIdentity(view()),working={revision,hash};let calls=0;
    const config={projectId:'example',modelClient:{async chat(){calls++;return {content:JSON.stringify(reply)}}}};
    const before=read();const result=await changeLinkedDisplay(dir,{mode:'preview',text,working},config);
    assert.equal(read().worldHash,before.worldHash);assert.equal(read().version,before.version);
    const adopt=(override=text)=>changeLinkedDisplay(dir,{mode:'adopt',text:override,receipt:result.receipt,working,requestId:'apply.'+randomUUID()},{projectId:config.projectId});
    return {result,adopt,calls};
  };
  role(owner);return {dir,read,run,role,preview,op,display:()=>currentDisplay(dir,view())};
}

test('first turn describes a selected action independent of its wording or list vocabulary',async()=>{
  for(const text of ['点一下采集点只看它的标本','Pick a site to browse its specimens.','选中采集点只看对应标本。']){
    assert.ok(canStartUnified({text,quickPrototype:true}));assert.equal(canStartUnified({text,quickPrototype:true,materials:['doc']}),false);
    const {workflow,calls}=mock({workspace:base()});const intake=await workflow.prepareIntake({text});
    assert.equal(intake.receipt.kind,'unified');assert.equal(calls.length,1);assert.equal(calls[0].options.maxTokens,undefined);
    const built=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
    assert.ok(built.validation.ok);assert.equal(built.draft.inputText,text);assert.equal(built.meta.calls,1);
    assert.equal(built.draft.queries[1].filters[0].fieldId,'parentId');assert.equal((await workflow.reviewCandidate({draft:built.draft})).ok,true);
  }
});
test('personal form remains a native collection. Unsupported rules and lost bindings keep the original message',async()=>{
  const collection={title:'观鸟',record:'观察',fields:[{label:'鸟名',kind:'text',required:true}],states:[],edit:true,remove:false};
  const {workflow}=mock({collection});const text='记一下鸟名，可修改。';await workflow.prepareIntake({text});
  assert.equal((await workflow.draft({text,sourceBundle:{userMessages:[text]}})).draft.domain,'collection');
  for(const [message,reply] of [['访客只能查看已批准的记录',{collection}],['选中采集点只看它的标本',{collection}],['录入照片',{unsupported:true}],['编号唯一',{workspace:base()}],['采集点与标本',{workspace:{...base(),records:[record('采集点'),record('标本','未知对象')]}}],['保留额外规则',{workspace:{...base(),extraRule:true}}]]){
    const {workflow}=mock(reply);const result=await workflow.prepareIntake({text:message});assert.ok(result.fallback);assert.equal(result.text,message);
  }
});
test('row identity survives duplicate names, count and reorder. Orphans and duplicate technical keys cannot write',async t=>{
  const {read,run,preview,dir,display}=setup(t,'登记采集点，选择采集点查看标本。',base());
  const rows=()=>read().linkedRecords.tables[0];const get=id=>{const {revision,version}=read();return readPrototypeDetail(dir,{}, {table:rows().queryId,key:JSON.stringify(id),revision:String(revision),version}).related[0].rows.map(r=>r.f1)};
  for(const id of ['a','b'])run('add0',{id,f1:'同名'});
  const add=(id,parentId)=>run('add1',{id,f1:id,parentId});add('甲','a');add('乙','b');add('丙','b');
  const original=read().worldHash;
  for(const res of [add('丁','c'),add('乙','a'),run('add0',{id:'a',f1:'新'})]){assert.equal(res.last.status,'denied');assert.equal(res.worldHash,original)}
  const count=await preview('在采集点列表显示各自的标本数量。');assert.equal(count.calls,0);await assert.rejects(count.adopt('变更过的原话'));await count.adopt();
  assert.deepEqual(rows().counts,[1,2]);
  await assert.rejects(preview('按标本数量从多到少排。',{child:'query.work.q1'}));
  const order=await preview('按标本数量从多到少排。',{child:'query.work.q1',order:'desc'});await order.adopt();
  assert.deepEqual(rows().rows.map(r=>r.id),['b','a']);assert.equal(read().worldHash,original);assert.deepEqual(get('a'),['甲']);assert.deepEqual(get('b'),['乙','丙']);
  const cards=await preview('切换卡片',{layout:'cards'});await cards.adopt();assert.equal(display().layout,'cards');assert.equal(display().order,'desc');
  add('丁','a');add('戊','a');assert.deepEqual(rows().counts,[3,2]);assert.equal(rows().rows[0].id,'a');assert.deepEqual(get('b'),['乙','丙']);
});
test('default display is reversible. Access restriction removes rows from actual reads, preserving the authorized writer and stored records',async t=>{
  const {read,run,role,preview,op,display}=setup(t,'登记人签收物品，访客只能查看。',marked());
  for(const id of ['a','b'])run('add0',{id,f1:'同名'});run('set0flag1',{id:'b'});
  const hash=read().worldHash;role(observer);const roleId=read().roleId;
  assert.deepEqual(read().inputs,{});assert.equal(read().history.some(e=>e.roleId!==roleId),false);
  const query=()=>op({kind:'query',queryId:'query.work.q0',input:{}}).last.rows;
  const reply={roleId,column:'flag1',value:false};const preset=await preview('访客默认只看没签收的物品。',reply);await preset.adopt();
  assert.equal(query().length,2);const table=read().linkedRecords.tables[0];assert.equal(displayTable(table,read(),display()).rows.length,1);
  await assert.rejects(preview('访客只能查看未签收的物品。',{...reply,roleId:'role.unknown'}));
  const enforced=await preview('访客只能查看未签收的物品。',reply);assert.equal(query().length,2);await enforced.adopt();
  assert.deepEqual(query().map(r=>r.id),['a']);assert.equal(run('set0flag1',{id:'a'}).last.status,'denied');assert.equal(read().worldHash,hash);
  role(owner);assert.deepEqual(query().map(r=>[r.id,r.flag1]),[['a',false],['b',true]]);assert.equal(read().worldHash,hash);
});
test('legacy row guard requires an explicit identity and matching lookup/write. A bulk operation is left alone',()=>{
  const {draft}=compileWorkspace('逐一签收',marked());const {space}=compileDraft(draft);const model=space.base.model,action=model.actions.at(-1),candidate={model,queryModule:{queries:model.queries}};
  const input={'set0flag1.id':'a'},state={'field.work.rows0':[{id:'a'},{id:'a'}]};
  assert.equal(ambiguousRecordTarget(candidate,action,input,state),true);
  assert.equal(ambiguousRecordTarget(candidate,action,{'set0flag1.id':'x'},state),false);
  assert.equal(ambiguousRecordTarget(candidate,{...action,guard:{op:'literal',value:true}},input,state),false);
  assert.equal(ambiguousRecordTarget({...candidate,queryModule:{queries:[]}},action,input,state),false);
});

test('native collection output accepts an unambiguous adjacent CSV binding from the unified model',async()=>{
  const text='给陶艺工作室做个价目表，登记作品名和价格，能导出 CSV。';
  const collection={title:'陶艺工作室价目表',record:'作品',fields:[{label:'作品名',kind:'text',required:true},{label:'价格（元）',kind:'money',required:true,min:0.01}],states:[],edit:true,remove:true};
  const effects=[{kind:'download.csv',fields:['作品名','价格（元）']}];
  const {workflow}=mock({collection,effects});const result=await workflow.prepareIntake({text});assert.equal(result.receipt?.kind,'unified');
  const draft=await workflow.draft({text,sourceBundle:{userMessages:[text]}});
  assert.deepEqual(draft.meta.collection.effects.find(e=>e.kind==='download.csv').fieldIds,['f1','f2']);
  const ambiguous=mock({collection:{...collection,effects},effects});assert.equal((await ambiguous.workflow.prepareIntake({text})).fallback,true);
});
