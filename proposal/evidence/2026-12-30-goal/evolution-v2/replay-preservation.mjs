// Reuse the actual staged live result with the production preservation guard.
// This is archived-result replay, not a fabricated verification or a Studio preview.
import fs from 'node:fs';
import { version } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-staged/code/kernel/gen/change.mjs';
import { preserveBusiness } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-staged/code/server/core/kernel-preservation.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const before=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const after=read(`${root}/live-verification-2/result.json`);
const sources=read(`${root}/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(before.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
let receipt;
try {
  const result=preserveBusiness(before,after,{originals,trialReaders});
  receipt={kind:'production preservation guard replay using actual live verification',passed:true,
    preservation:result.preservation,verification:result.verification};
} catch(error) {
  receipt={kind:'production preservation guard replay using actual live verification',passed:false,
    error:{code:error.code??'ERROR',diagnostic:error.diagnostic}};
}
fs.writeFileSync(`${evidence}/preservation-replay.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt.passed?{passed:true,preservation:receipt.preservation}:receipt));
if(!receipt.passed) process.exitCode=1;
