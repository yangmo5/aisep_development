import {amountLabel,lineValues} from '../ui/shared/line-values.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {compileSummary} from '../server/core/group-summary.mjs';
import {withUnifiedIntake} from '../server/core/unified-intake.mjs';
import {compileDraft} from '../server/requirements/space/drafting/draft-compiler.mjs';
import {validateDraft} from '../server/requirements/space/drafting/draft-schema.mjs';
import {createSpaceRecord} from '../server/requirements/space/space-store.mjs';
import {readPrototypeTrial,updatePrototypeTrial} from '../server/requirements/space/hci/prototype-trials.mjs';
import {createTempDir,removeTempDir} from './helpers.mjs';

const words='各门店提交的损耗单，其他门店在稽核前只能看总额，看不到明细。稽核后其他门店仍然只能看总额。北店、西店，稽核员统一稽核。';
const text=words+'逐项填写明细，自动加总。';
const plan={record:'损耗单',group:'门店',groups:['北店','西店'],reviewer:'稽核员',summary:'总额',detail:'明细',kind:'amount',entry:'sum',after:'private'};
function prepare(t,mode='sum'){
  const input=mode==='sum'?text:words+'手填总额，保留两位小数，另写明细。';
  const {draft}=compileSummary(input,{...plan,entry:mode});
  const validated=validateDraft(draft,{inputText:input});assert.ok(validated.valid,JSON.stringify(validated.diagnostics.slice(0,3)));
  const {space,diagnostics}=compileDraft(draft);assert.ok(space,JSON.stringify(diagnostics?.slice(0,2)));
  const dir=createTempDir('line-rollup-');t.after(()=>removeTempDir(dir));createSpaceRecord(dir,space);
  const read=()=>readPrototypeTrial(dir);
  const op=body=>{const {version,revision}=read();return updatePrototypeTrial(dir,{}, {version,expectedRevision:revision,requestId:randomUUID(),...body})};
  const run=(name,values)=>op({kind:'command',actionId:'action.work.'+name,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v]))});
  const role=name=>op({kind:'role',roleId:read().roles.find(r=>r.name===name).id});
  const query=()=>op({kind:'query',queryId:'query.work.q0',input:{}}).last.rows;
  return {draft,space,read,role,run,query};
}
test('line amounts are typed, not parsed from arbitrary prose. No independent total input exists',t=>{
 const {read,role,run,query,draft}=prepare(t);
 assert.deepEqual(draft.actions[0].inputFields.map(f=>f.id),['add0.id','add0.f2']);
 assert.equal(read().businessCheck?.status,'passed',JSON.stringify(read().businessCheck));
 const lines=[{name:'玻璃瓶',amount:10},{name:'纸箱',amount:20}];
 role('北店');assert.equal(run('add0',{id:'one',f2:lines}).last.status,'allowed');
 assert.equal(query()[0].f1,30);assert.deepEqual(query()[0].f2,lines);
 const hash=read().worldHash;
 for(const bad of [[],[{name:'',amount:18}],[{name:'面包',amount:-10}]]){
  assert.equal(run('add0',{id:'bad',f2:bad}).last.status,'denied');assert.equal(read().worldHash,hash);
 }
 role('西店');assert.deepEqual(query()[0],{id:'one',f1:30,f2:[],group:'',flag1:false});assert.ok(!JSON.stringify(read()).includes('玻璃瓶'));
 role('稽核员');assert.deepEqual(query()[0].f2,lines);assert.equal(run('set0flag1',{id:'one'}).last.status,'allowed');
 role('西店');assert.deepEqual(query()[0].f2,[]);role('北店');assert.equal(query()[0].flag1,true);
});
test('manually entered decimals preserve the hundredths unit and keep a plain description',t=>{
 const {read,role,run,query}=prepare(t,'manual');role('北店');
 assert.equal(read().commands[0].inputs.find(f=>f.id==='add0.f1').unit,'hundredths');
 assert.equal(run('add0',{id:'only',f1:12345,f2:'明细文字'}).last.status,'allowed');
 role('西店');assert.equal(query()[0].f1,12345);assert.equal(query()[0].f2,'');
});
test('a fully specified multi-line amount can pass the real compilation and native replay gates',async()=>{
 const w=withUnifiedIntake({modelClient:{chat:async()=>({content:JSON.stringify({sharedSummary:plan})})},prepareIntake:async packet=>({fallback:true,...packet})},{});
 const result=await w.prepareIntake({text});assert.equal(result.fallback,undefined,JSON.stringify(result.shortcut));assert.deepEqual(result.questions,[]);
 const prepared=await w.draft({text,sourceBundle:{userMessages:[text]}});assert.equal(prepared.validation.ok,true);
});

test('a total beyond the exact integer range is rejected without adding a line or a record',t=>{
 const {read,role,run,query}=prepare(t);role('北店');const hash=read().worldHash;
 const result=run('add0',{id:'overflow',f2:[{name:'一',amount:Number.MAX_SAFE_INTEGER},{name:'二',amount:1}]});
 assert.notEqual(result.last.status,'allowed');assert.equal(read().worldHash,hash);assert.deepEqual(query(),[]);
});

test('unsupported decimal precision or signed amounts never default to nonnegative hundredths',()=>{
 for(const extra of ['单价保留三位小数。','允许负数扣减。','金额精确到0.001。','Use 4 decimal places.','Signed amounts may be negative.']){
  assert.throws(()=>compileSummary(text+extra,plan),extra);
 }
 assert.throws(()=>compileSummary(text+'总额必须是整数。',plan));
 assert.doesNotThrow(()=>compileSummary(text+'总额两位小数。',plan));
});
test('copied amounts accept surrounding spaces and retain exact hundredths',()=>{
 assert.equal(lineValues([{name:' A ',amount:' 10 '}],'1').total,10);
 assert.equal(lineValues([{name:' A ',amount:' 0.10 '}],'hundredths').total,10);
 assert.equal(amountLabel(0,'hundredths'),'0.00');
 assert.equal(amountLabel(Number.MAX_SAFE_INTEGER,'hundredths'),'90071992547409.91');
});
