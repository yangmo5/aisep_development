// Compare the unchanged eight-round synthetic archive with a separate,
// source-authored controlled witness. This is a mock response to the test's
// existing independent verifier, never a real model reply or user approval.
// No production file, original fixture, or real project is modified.
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';

const root='E:/AISEP_New';
const snap=`${root}/tmp/goal-20261230/evolution-v3/snapshot-06/code`;
const work=`${root}/tmp/goal-20261230/evolution-v3`;
const evidence=`${root}/proposal/evidence/2026-12-30-goal/evolution-v3`;
let content=fs.readFileSync(`${snap}/kernel/test/preview-chain.test.mjs`,'utf8');
const imports={
  '../../server/core/kernel-trial.mjs':`${snap}/server/core/kernel-trial.mjs`,
  '../gen/change.mjs':`${snap}/kernel/gen/change.mjs`,
  '../runtime/replay.mjs':`${snap}/kernel/runtime/replay.mjs`,
  '../runtime/runtime.mjs':`${snap}/kernel/runtime/runtime.mjs`,
  './database.mjs':`${snap}/kernel/test/database.mjs`,
  '../../studio-prototype/src/kernel-client.mjs':`${snap}/studio-prototype/src/kernel-client.mjs`,
  './fixtures/preview-replay/expense/':`${snap}/kernel/test/fixtures/preview-replay/expense/`,
};
for(const [rel,abs] of Object.entries(imports)) content=content.replaceAll(`'${rel}'`,`'file:///${abs}'`);
const needle="  queueBusiness(p,raised,words.larger,thresholdHtml(500));";
if(content.split(needle).length!==2) throw Error('Synthetic archived test anchor changed');
const addition=`${needle}
  // Independent controlled response derived from the source: the new 500
  // threshold applies to submissions created after the change. The two
  // people, exact amounts and calls match the existing visibility control.
  const originalProof=p.queue.at(-2);
  p.queue[p.queue.length-2]=data=>{
    const plan=originalProof(data);
    plan.scenarios.push({id:'separatelyAuthoredSameContext',
      sources:[data.sources.findLast(source=>source.text===words.larger).id],steps:[
        {actor:{id:'c1',roles:['colleague']},command:'submitClaim',input:{reason:'同事一',amount:50},expect:ok(1)},
        {actor:{id:'c2',roles:['colleague']},command:'submitClaim',input:{reason:'同事二',amount:300},expect:ok(2)},
        {actor:{id:'c1',roles:['colleague']},query:'myClaims',expect:rows({_id:1,reason:'同事一',amount:50,status:'approved',memo:null})},
        {actor:{id:'c2',roles:['colleague']},query:'myClaims',expect:rows({_id:2,reason:'同事二',amount:300,status:'approved',memo:null})},
        {actor:{id:'m1',roles:['manager']},query:'pendingApprovals',expect:rows()},
      ]});
    return plan;
  };`;
content=content.replace(needle,addition);
const reverse=process.argv.includes('--reverse-control');
if(reverse) {
  const reverseNeedle="  queueBusiness(p,{...manager,limit:200},words.smaller,thresholdHtml(200));";
  if(content.split(reverseNeedle).length!==2) throw Error('Reverse source anchor changed');
  content=content.replace(reverseNeedle,`${reverseNeedle}
  // A second independent mock control follows the later source, which applies
  // the lower threshold to new submissions while preserving real old rows.
  const reverseProof=p.queue.at(-2);
  p.queue[p.queue.length-2]=data=>{
    const plan=reverseProof(data);
    plan.scenarios.push({id:'separatelyAuthoredReverseContext',
      sources:[data.sources.findLast(source=>source.text===words.smaller).id],steps:[
        {actor:{id:'c1',roles:['colleague']},command:'submitClaim',input:{reason:'同事一',amount:50},expect:ok(1)},
        {actor:{id:'c2',roles:['colleague']},command:'submitClaim',input:{reason:'同事二',amount:300},expect:ok(2)},
        {actor:{id:'c1',roles:['colleague']},query:'myClaims',expect:rows({_id:1,reason:'同事一',amount:50,status:'approved',memo:null})},
        {actor:{id:'c2',roles:['colleague']},query:'myClaims',expect:rows({_id:2,reason:'同事二',amount:300,status:'pending',memo:null})},
        {actor:{id:'m1',roles:['manager']},query:'pendingApprovals',expect:rows({_id:2,_createdBy:'c2',reason:'同事二',amount:300,status:'pending',memo:null})},
      ]});
    return plan;
  };`);
}
const catchNeedle="...(view().preview && {previewRequestId:view().preview.request}),...more});";
if(!content.includes(catchNeedle)) throw Error('Synthetic test diagnostic anchor changed');
content=content.replace(catchNeedle,"...(view().preview && {previewRequestId:view().preview.request}),...more}).catch(error=>{console.error('FULL_DIAGNOSTIC '+JSON.stringify({requestId,diagnostic:error.diagnostic}));throw error;});");
const file=`${work}/expense-controlled${reverse?'-reverse':''}.test.mjs`;
fs.writeFileSync(file,content);
const result=spawnSync(process.execPath,['--test','--test-concurrency=1','--test-reporter=spec',
  '--test-name-pattern=eight-round expense replay',file],{encoding:'utf8',
  env:{...process.env,TMP:`${work}/tests`,TEMP:`${work}/tests`}});
fs.writeFileSync(`${evidence}/expense-independent-control${reverse?'-reverse':''}.txt`,`${result.stdout}${result.stderr}`);
console.log(`${result.stdout}${result.stderr}`);
if(result.status!==0) process.exitCode=result.status;
