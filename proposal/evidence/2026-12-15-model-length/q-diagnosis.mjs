// Verify the response that did not take the Studio shortcut. Never change the archived answer.
import {withCollectionIntake} from '../../../code/agent-v1/server/core/collection-intake.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import path from 'node:path';
for(const [batch,arm] of [['studio','default'],['q3','control']]){
const source=n=>readFileSync(path.join(import.meta.dirname,batch,n),'utf8');
const raw=source(arm+'-Q-response.txt'),generation=JSON.parse(source(arm+'-Q.json'));
assert.equal(createHash('sha256').update(raw).digest('hex'),generation.contentHash);
const plan=JSON.parse(raw);
assert.equal(plan.fields[1].min,0.01);
async function replay(content,text){
  const test=withCollectionIntake({modelClient:{chat:async()=>({content})},prepareIntake:({shortcut})=>({next:'full',shortcut})});
  const result=await test.prepareIntake({text});
  if(result.next)return {route:result.next,reason:result.shortcut.reason};
  return {route:result.receipt.kind,hash:result.receipt.draftHash,questions:result.questions.length};
}
const original=await replay(raw,generation.input);
delete plan.fields[1].min;
const withoutBound=await replay(JSON.stringify(plan),generation.input);
const explicitBound=await replay(raw,generation.input+'价格最低 0.01 元。');
const report={kind:'offline replay',modelCalls:0,builds:0,original,withoutBound,explicitBound};
assert.equal(original.route,'full');assert.equal(withoutBound.route,'collection');assert.equal(explicitBound.route,'collection');
console.log(JSON.stringify(report));
const target=path.join(import.meta.dirname,batch==='studio'?'q-diagnosis.json':'q3/q-diagnosis.json');
if(process.argv[2]==='--save-q3'&&batch==='q3')writeFileSync(target,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
else assert.deepEqual(report,JSON.parse(readFileSync(target,'utf8')));
}
