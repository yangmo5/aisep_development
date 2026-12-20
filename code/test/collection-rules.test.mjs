import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createTestEnv} from '../agent-v1/tests/helpers.mjs';
import {writeJsonAtomic} from '../agent-v1/server/store.mjs';
import {compileCollection} from '../agent-v1/server/core/collection-draft.mjs';
import {collectionPresentation} from '../agent-v1/server/core/collection-presentation.mjs';
import {collectionMatches} from '../agent-v1/ui/studio/collection-prototype.js';
import {performSpaceAction} from '../agent-v1/server/requirements/space/service.mjs';
import {readSpaceRecord,spaceDir} from '../agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../agent-v1/server/requirements/space/hci/projection.mjs';
import {collectionSnapshot,readPrototypeTrial,updatePrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';
import {changeCollectionRules} from '../agent-v1/server/core/collection-rules.mjs';
import {describeProcessApplication} from '../agent-v1/server/harness/process-application.mjs';
import {readCollectionValue,readCollectionRows} from '../agent-v1/ui/studio/collection-prototype.js';
import {recordExtensions} from '../agent-v1/server/core/record-extensions.mjs';
import {suggestProcessReview,sealDirectReleaseReview} from '../agent-v1/server/requirements/space/hci/direct-release-compiler.mjs';
const rowsId='field.collection.rows';
const original={title:'车间进度',record:'订单',fields:[
 {id:'f1',label:'名称',kind:'text',required:true},{id:'f2',label:'完工数',kind:'integer',required:true}],states:[],edit:true,remove:true};
const originalText='车间按订单名称记一下现在做了多少件。';
const candidateOf=space=>chooseWorkingCandidate(buildCandidates(space),space);
function install(t,plan=original,source=originalText){
  const env=createTestEnv({prefix:'collection-form-'});t.after(env.cleanup);
  const dir=env.store.projectDir(env.project.id);
  const draft=compileCollection(source,plan);
  const {result}=performSpaceAction(dir,{action:'install-draft',draft},{trustedUser:true});
  writeJsonAtomic(path.join(spaceDir(dir),'conversation.json'),{schema:'aisep-requirements-conversation/1',turns:[{
    status:'prototype',text:source,result:{draftHash:result.draftHash,meta:{promptVersion:'collection/4',collection:plan}}
  }]});
  const space=readSpaceRecord(dir).space;
  assert.deepEqual(collectionPresentation(dir,space,candidateOf(space)),plan);
  const read=()=>readPrototypeTrial(dir);
  const working=()=>{const {hash,revision}=read().working;return {hash,revision};};
  const send=(op,values={},expected='allowed')=>{
    const before=read();
    const command=op==='list'?{kind:'query',queryId:'query.collection.list',input:{}}:{kind:'command',actionId:`action.collection.${op}`,
      input:Object.fromEntries(Object.entries(values).map(([id,value])=>[`${op}.${id}`,value]))};
    const after=updatePrototypeTrial(dir,{}, {...command,requestId:`op-${before.revision}`,roleId:before.roleId,
      version:before.version,working:before.working,expectedRevision:before.revision});
    assert.equal(after.last.status,expected,JSON.stringify(after.last));
    if(expected!=='allowed')assert.equal(after.worldHash,before.worldHash);
    return after.last;
  };
  return {dir,read,working,send,rows:()=>collectionSnapshot(dir,read().worldHash)[rowsId]};
}

const request='新增计划数和备注，允许同名，完工数从0开始，不能超过计划数。允许返工后减少，保留已有记录。';
const update={add:[{label:'计划数',kind:'integer',min:1},{label:'备注',kind:'text',required:false}],rules:[{field:'f2',min:0,initial:0,atMost:'计划数'}]};
const hide='加一个归档开关，默认不显示归档的订单，也要能找回来。';
const filter={add:[{label:'归档',kind:'bool'}],rules:[],hideWhen:'归档'};
const mock=answer=>({async chat(messages,tools,options){assert.equal(options.responseFormat,'json_object');assert.match(messages[0].content,/json/i);return {content:JSON.stringify(answer)}}});
function preview(ctx,text=request,answer=update){return changeCollectionRules(ctx.dir,{text,mode:'preview',working:ctx.working()},{modelClient:mock(answer)});}
const adopt=(ctx,text,receipt)=>changeCollectionRules(ctx.dir,{text,mode:'adopt',working:ctx.working(),receipt,requestId:'apply.'+receipt.candidateId});
function readPlan(ctx){const {space}=readSpaceRecord(ctx.dir);return collectionPresentation(ctx.dir,space,candidateOf(space));}
test('a quantity ceiling is checked by native add and edit, unknown prior counts stay empty and default filters are reversible',async t=>{
 const ctx=install(t),{dir,read,send,rows}=ctx;
 send('add',{f1:'甲',f2:0});send('add',{f1:'甲',f2:7});
 const before=read(),prev=candidateOf(readSpaceRecord(dir).space).model;
 const proposal=await preview(ctx);assert.equal(proposal.count,2);assert.deepEqual(before,read());
 await assert.rejects(adopt(ctx,request+'。',proposal.receipt));assert.deepEqual(read(),before);
 await adopt(ctx,request,proposal.receipt);
 const plan=readPlan(ctx);assert.ok(collectionMatches(plan,read()));assert.equal(plan.fields[1].initial,0);assert.equal(plan.fields[1].atMost,'f3');
 assert.deepEqual(rows(),[{rowId:1,f1:'甲',f2:0,f3:null,f4:''},{rowId:2,f1:'甲',f2:7,f3:null,f4:''}]);
 const first={rowId:1,f1:'甲',f2:5,f3:5,f4:'东'},second={rowId:2,f1:'甲',f2:7,f3:12,f4:'西'};
 send('edit',first);send('edit',second);send('edit',{...second,f2:13},'denied');send('edit',{...second,f2:-1},'denied');
 send('add',{f1:'甲',f2:6,f3:5,f4:''},'denied');send('edit',{...second,f2:4});
 const toggle=await preview(ctx,hide,filter);await adopt(ctx,hide,toggle.receipt);
 assert.ok(collectionMatches(readPlan(ctx),read()));assert.equal(readPlan(ctx).hideWhen,'f5');
 send('edit',{...first,f5:true});assert.equal(rows().length,2);const list=send('list');assert.equal(list.status,'allowed');
 assert.deepEqual(rows(),[{...first,f5:true},{...second,f2:4,f5:false}]);send('edit',{...first,f5:false});
 const candidate=candidateOf(readSpaceRecord(dir).space),current=candidate.model;
 const examples=readSpaceRecord(dir).space.trajectories.flatMap(t=>t.steps);
 for(const op of ['add','edit']){
   const steps=examples.filter(s=>s.actionId==='action.collection.'+op&&s.input[op+'.f1']?.trim());
   assert.ok(steps.some(s=>s.expect.status==='allowed'&&s.input[op+'.f2']===s.input[op+'.f3']));
   assert.ok(steps.some(s=>s.expect.status==='denied'&&s.expect.worldUnchanged&&s.input[op+'.f2']===s.input[op+'.f3']+1),`missing ceiling refusal for ${op}`);
 }
 const {queryModule}=candidate;
 const operations=[...current.actions,...queryModule.queries].map(action=>({operationId:action.id,path:'/api/'+action.id,method:action.id.startsWith('query.')?'GET':'POST'}));
 const view=describeProcessApplication({model:current,queryModule,operations,title:'车间进度',effects:[]});
 assert.ok(view?.collection);assert.equal(view.form.hideWhen,'f5');
 const inputs=view.commands.find(op=>op.id.endsWith('.add')).fields;
 assert.equal(inputs.find(f=>f.column==='f2').initial,0);assert.equal(inputs.find(f=>f.column==='f2').atMost,'f3');
 assert.equal(inputs.find(f=>f.column==='f4').required,false);assert.equal(inputs.find(f=>f.column==='f5').type,'bool');
 assert.deepEqual(recordExtensions(prev,current)[0].defaults,{f3:null,f4:'',f5:false});
 const w=ctx.working();suggestProcessReview(dir,{workingHash:w.hash,workingRevision:w.revision});
 const reviewed=sealDirectReleaseReview(dir);assert.ok(reviewed.ok,JSON.stringify(reviewed.blockers));
 const criteria=reviewed.contract.acceptance.map(row=>row.text).join('\n');
 assert.match(criteria,/不能超过计划数/);assert.match(criteria,/预填 0/);assert.match(criteria,/隐藏已归档/);assert.doesNotMatch(criteria,/填写编号/);assert.match(criteria,/备注可留空/);
});
test('stale previews and unbound fields cannot change an existing collection',async t=>{
 const ctx=install(t),before=ctx.read();
 await assert.rejects(preview(ctx,request,{...update,rules:[{field:'f2',atMost:'unknown'}]}));
 await assert.rejects(preview(ctx,request,{...update,add:[{kind:'integer',label:'超过未提过的列'}]}));
 assert.deepEqual(ctx.read(),before);
 const {receipt}=await preview(ctx);ctx.send('add',{f1:'乙',f2:1});await assert.rejects(adopt(ctx,request,receipt));
 assert.equal(readPlan(ctx).fields.length,2);
});
test('bulk entry checks row bounds, blank notes and boolean switches before submitting any row',()=>{
 const fields=[...original.fields.map(f=>({...f})),{id:'f3',label:'上限',kind:'integer',required:true},{id:'f4',label:'备注',kind:'text',required:false},{id:'f5',label:'归档',kind:'bool',required:false}];
 fields[1].atMost='f3';assert.equal(readCollectionValue(fields.at(-1),false),false);
 assert.equal(readCollectionRows('甲\t3\t3\t\t是',fields,true)[0]['add.f5'],true);
 assert.throws(()=>readCollectionRows('甲\t3\t3\t\t是\n乙\t5\t4\t\t否',fields,true),/第 2 行.*不能超过上限/);
});
