import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createTestEnv} from '../agent-v1/tests/helpers.mjs';
import {writeJsonAtomic} from '../agent-v1/server/store.mjs';
import {changeRate} from '../agent-v1/server/core/rate-change.mjs';
import {rateValue} from '../agent-v1/ui/shared/rate-column.js';
import {compileCollection,normalizeCollection} from '../agent-v1/server/core/collection-draft.mjs';
import {collectionPresentation} from '../agent-v1/server/core/collection-presentation.mjs';
import {changeColumn} from '../agent-v1/server/core/column-change.mjs';
import {restoreOptionalColumns} from '../agent-v1/server/core/collection-columns.mjs';
import {textRuleChange} from '../agent-v1/server/core/text-rule-change.mjs';
import {collectionMatches,formatMoney,readCollectionValue} from '../agent-v1/ui/studio/collection-prototype.js';
import {performSpaceAction} from '../agent-v1/server/requirements/space/service.mjs';
import {readSpaceRecord,readSpaceSnapshot,spaceDir} from '../agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../agent-v1/server/requirements/space/materialize.mjs';
import {chooseWorkingCandidate} from '../agent-v1/server/requirements/space/hci/projection.mjs';
import {compileDraft} from '../agent-v1/server/requirements/space/drafting/draft-compiler.mjs';
import {collectionSnapshot,readPrototypeTrial,updatePrototypeTrial,continueWorkingPrototypeTrial} from '../agent-v1/server/requirements/space/hci/prototype-trials.mjs';

const text='新增一列可选文本“观测说明”，旧行留空。';
const rowsId='field.collection.rows';
const original={title:'记录簿',record:'记录',fields:[
  {id:'f1',label:'站点',kind:'text',required:true,max:4},
  {id:'f2',label:'温度',kind:'decimal',scale:2,required:true},
  {id:'f3',label:'次数',kind:'integer',required:true,min:1}
],states:['草稿','完成'],edit:true,remove:true};
const candidateOf=space=>chooseWorkingCandidate(buildCandidates(space),space);
const originalText='记录站点（必填，最多4字）、温度（可为负数和小数）和次数（正整数）。可编辑删除，草稿可改成完成。';
function install(t,plan=original,source=originalText){
  const env=createTestEnv({prefix:'optional-column-'});t.after(env.cleanup);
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
const first={f1:'东',f2:-1234,f3:1};

test('preview is isolated, the exact adoption carries blank old rows and the real list and commands use the new shape',t=>{
  const {dir,read,working,send,rows}=install(t);
  send('add',{...first,f2:readCollectionValue(original.fields[1],'-12.34')});send('add',{f1:'西',f2:5,f3:9});
  const prior=readSpaceRecord(dir),trial=read(),before=rows();
  const body={mode:'preview',text,working:working()};
  const preview=changeColumn(dir,body);
  assert.equal(preview.label,'观测说明');assert.equal(preview.count,2);
  assert.match(preview.receipt.candidateId,/^optional-column-/u);
  assert.deepEqual(changeColumn(dir,body),preview);
  assert.deepEqual(readSpaceRecord(dir),prior);assert.deepEqual(read(),trial);assert.deepEqual(rows(),before);
  const request={...body,mode:'adopt',receipt:preview.receipt,requestId:'review-1'};
  const result=changeColumn(dir,request);
  assert.equal(result.revision,prior.revision+1);assert.equal(result.replayed,false);
  assert.equal(result.proposalHash,preview.receipt.proposalHash);
  assert.deepEqual(readSpaceSnapshot(dir,prior.revision).space,prior.space);
  assert.equal(changeColumn(dir,request).replayed,true);
  assert.equal(working().revision,result.revision);
  const {space}=readSpaceRecord(dir),candidate=candidateOf(space),plan=structuredClone(original);
  assert.equal(restoreOptionalColumns(plan,space,candidate),true);
  assert.deepEqual(plan.fields.at(-1),{id:'f4',label:'观测说明',kind:'text',required:false});
  assert.deepEqual(collectionPresentation(dir,space,candidate),plan);
  for(const op of ['add','edit']){
    const conflicting=structuredClone(candidate);
    const action=conflicting.model.actions.find(a=>a.id===`action.collection.${op}`);
    action.guard={op:'all',args:[action.guard,{op:'nonBlank',arg:{op:'field',id:`${op}.f4`}}]};
    assert.equal(collectionPresentation(dir,space,conflicting),null,'a required field cannot be restored as optional');
  }
  assert.ok(collectionMatches(plan,read()));
  assert.equal(read().queries[0].columns.find(c=>c.id==='f4').name,'观测说明');
  assert.equal(space.sources.find(s=>s.id===`source.evolution.${preview.receipt.candidateId}`).text,text);
  const old=[{rowId:1,...first,f4:'',status:'草稿'},{rowId:2,f1:'西',f2:5,f3:9,f4:'',status:'草稿'}];
  assert.deepEqual(rows(),old);assert.deepEqual(send('list').rows,old);
  assert.deepEqual(rows().map(r=>formatMoney(r.f2,2)),['-12.34','0.05']);
  send('add',{...first,f1:'北',f2:-1,f4:'背阴'});
  send('stage',{rowId:3,status:'完成'});
  send('edit',{rowId:1,f1:'南',f2:0,f3:3,f4:'向阳'});
  send('add',{...first,f4:''});
  assert.deepEqual(send('list').rows,[{rowId:1,f1:'南',f2:0,f3:3,f4:'向阳',status:'草稿'},old[1],
    {rowId:3,f1:'北',f2:-1,f3:1,f4:'背阴',status:'完成'},{rowId:4,...first,f4:'',status:'草稿'}]);
  send('remove',{rowId:2});assert.deepEqual(rows().map(r=>r.rowId),[1,3,4]);
});

test('existing nonblank, length, positive quantity and row-key guards still deny without writing',t=>{
  const {dir,send,working,rows}=install(t);
  const body={mode:'preview',working:working(),text};
  const {receipt,count}=changeColumn(dir,body);assert.equal(count,0);
  changeColumn(dir,{...body,mode:'adopt',receipt,requestId:'review-2'});
  const valid={...first,f4:'小雨'};
  send('add',valid);
  for(const bad of [{f1:'  '},{f1:'甲乙丙丁戊'},{f3:0},{f3:-2}]){
    send('add',{...valid,...bad},'denied');send('edit',{rowId:1,...valid,...bad},'denied');
  }
  send('edit',{rowId:999,...valid},'denied');send('stage',{rowId:1,status:'跳过'},'denied');
  assert.deepEqual(rows(),[{rowId:1,...valid,status:'草稿'}]);
});

test('missing review, changed terms, forged receipt, stale rows and duplicates cannot modify the working version',t=>{
  const {dir,send,working,rows}=install(t);
  const body={mode:'preview',working:working(),text};
  const {receipt}=changeColumn(dir,body),prior=readSpaceRecord(dir);
  const review={...body,mode:'adopt',receipt,requestId:'review-3'};
  for(const invalid of [{...review,receipt:null},{...review,requestId:null},{...review,receipt:{...receipt,proposalHash:'incorrect'}},
    {...review,text:'加一列可选文本“摘要”'},{...body,text:'加一列可选文本“站点”'},
    {...body,text:'加一列可选文本“意见”，只给主管看'},{...body,text:'加一列可选文本备注，旧行填无'}]){
    assert.throws(()=>changeColumn(dir,invalid),{code:/^EVOLUTION_/u});
  }
  send('add',first);
  assert.throws(()=>changeColumn(dir,review),{code:'EVOLUTION_WORK_STALE'});
  assert.deepEqual(readSpaceRecord(dir),prior);assert.deepEqual(rows(),[{rowId:1,...first,status:'草稿'}]);
  const fresh={...review,receipt:changeColumn(dir,body).receipt};
  changeColumn(dir,fresh);
  const adopted=readSpaceRecord(dir);
  assert.throws(()=>changeColumn(dir,{...body,working:working()}),{code:'EVOLUTION_REQUEST_INVALID'});
  assert.throws(()=>changeColumn(dir,{...fresh,text:'加一列可选文本“摘要”'}),{code:/^EVOLUTION_/u});
  assert.deepEqual(readSpaceRecord(dir),adopted);
});

test('successive adoptions restore only verified columns and preserve text-rule edits on both old and new inputs',t=>{
  const {dir,working,read,send,rows}=install(t);
  const apply=(change,terms,requestId)=>{
    const body={mode:'preview',working:working(),...terms};
    const {receipt}=change(dir,body);
    change(dir,{...body,mode:'adopt',receipt,requestId});
  };
  send('add',first);
  apply(textRuleChange,{selection:{field:'f1',max:2},locale:'zh-CN'},'limit-site');
  apply(changeColumn,{text:'再加一列备注，老记录的备注留空。'},'add-remarks');
  send('add',{...first,f4:'好'});
  apply(textRuleChange,{selection:{field:'f4',max:3},locale:'zh-CN'},'limit-remarks');
  apply(changeColumn,{text:'Add a short review column. Leave it blank for existing rows.'},'add-review');
  const {space}=readSpaceRecord(dir),candidate=candidateOf(space);
  const current=collectionPresentation(dir,space,candidate);
  assert.ok(collectionMatches(current,read()));
  assert.deepEqual(current.fields.map(f=>[f.label,f.max]),[['站点',2],['温度',undefined],['次数',undefined],['备注',3],['short review',undefined]]);
  assert.deepEqual(rows().map(r=>[r.f4,r.f5]),[['',''],['好','']]);
  send('add',{...first,f1:'站点三',f4:'',f5:'Fine'},'denied');
  send('edit',{rowId:2,...first,f4:'一二三四',f5:'Fine'},'denied');
  send('edit',{rowId:2,...first,f4:'一二三',f5:'Fine'});
  assert.deepEqual(send('list').rows[1],{rowId:2,...first,f4:'一二三',f5:'Fine',status:'草稿'});
  const invalid=structuredClone(space);
  invalid.sources.find(s=>s.text==='再加一列备注，老记录的备注留空。').text='加一列短评，旧行留空';
  const copy=structuredClone(original);
  assert.equal(restoreOptionalColumns(copy,invalid,candidate),false);assert.deepEqual(copy,original);
  assert.equal(collectionPresentation(dir,invalid,candidate),null);
});

test('a numeric-only list with no edit action keeps signed values and can store a free-text description',t=>{
  const numeric={title:'测量',record:'测量值',fields:[{id:'f1',label:'读数',kind:'decimal',scale:3,required:true}],states:[],edit:false,remove:false};
  const {dir,working,read,send}=install(t,numeric,'记录读数到三位小数，可以是负数。');
  send('add',{f1:readCollectionValue(numeric.fields[0],'-0.025')});
  const body={working:working(),text:'新增一列说明，已有记录的说明留空'};
  const {receipt}=changeColumn(dir,{...body,mode:'preview'});
  changeColumn(dir,{...body,mode:'adopt',requestId:'review-description',receipt});
  const {space}=readSpaceRecord(dir),plan=collectionPresentation(dir,space,candidateOf(space));
  assert.ok(collectionMatches(plan,read()));
  assert.deepEqual(read().commands.map(c=>c.id),['action.collection.add']);
  send('add',{f1:readCollectionValue(plan.fields[0],'1.375'),f2:'午后'});
  assert.deepEqual(send('list').rows,[{rowId:1,f1:-25,f2:''},{rowId:2,f1:1375,f2:'午后'}]);
});

test('an unrelated widened schema cannot silently grant a text default to existing trial records',t=>{
  const {dir,send,rows}=install(t);
  send('add',first);
  const plan={...original,fields:[...original.fields,{id:'f4',label:'补充信息',kind:'text',required:true}]};
  const {space}=compileDraft(compileCollection('另一个表，补充信息必填。',plan));
  assert.throws(()=>continueWorkingPrototypeTrial(dir,space),{code:'TRIAL_CONTINUATION_INCOMPATIBLE'});
  assert.deepEqual(rows(),[{rowId:1,...first,status:'草稿'}]);
});

test('an adopted rate, original prices and the existing CSV selection survive an optional note',t=>{
  const source='登记商品名称和售价，支持编辑，导出 CSV。';
  const plan=normalizeCollection({title:'商品清单',record:'商品',fields:[{label:'商品名称',kind:'text'},
    {label:'售价',kind:'money'}],states:[],edit:true,remove:false},source);
  const {dir,working,send,read}=install(t,plan,source);
  send('add',{f1:'纸张',f2:3650});
  const rate={working:working(),text:'再加一列会员价，按原价九折，导出也带上。'};
  const price=changeRate(dir,{...rate,mode:'preview'});
  assert.equal(price.values[0].computed,3285);
  changeRate(dir,{...rate,mode:'adopt',receipt:price.receipt,requestId:'price'});
  const before=readSpaceRecord(dir).space.presentation.effects;
  const addition={working:working(),text:'加一列短评，旧行留空'};
  const review=changeColumn(dir,{...addition,mode:'preview'});
  changeColumn(dir,{...addition,mode:'adopt',receipt:review.receipt,requestId:'review'});
  const {space}=readSpaceRecord(dir),current=collectionPresentation(dir,space,candidateOf(space));
  assert.ok(collectionMatches(current,read()));
  assert.deepEqual(current.effects,before);
  assert.deepEqual(current.effects.find(e=>e.kind==='download.csv').fieldIds,['f1','f2']);
  send('add',{f1:'铅笔',f2:130,f3:'硬芯'});
  const list=send('list').rows;
  assert.deepEqual(list,[{rowId:1,f1:'纸张',f2:3650,f3:''},{rowId:2,f1:'铅笔',f2:130,f3:'硬芯'}]);
  assert.deepEqual(list.map(row=>rateValue(current.effects.find(e=>e.kind==='derive.rate').rate,row.f2)),[3285,117]);
});
