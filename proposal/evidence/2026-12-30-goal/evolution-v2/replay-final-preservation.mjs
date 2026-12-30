// Recheck the same real archived candidate and model output using the final
// frozen code snapshot. This is an offline replay and performs no model call.
import fs from 'node:fs';
import { version } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-final/code/kernel/gen/change.mjs';
import { preserveBusiness } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-final/code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const output='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2/final-preservation-replay.json';
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const previous=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const candidate=read(`${root}/live-verification-2/result.json`);
const sources=read(`${root}/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
let receipt;
try {
  const result=preserveBusiness(previous,candidate,{originals,trialReaders});
  receipt={kind:'final frozen source with archived real candidate and independent verification',passed:true,preservation:result.preservation};
} catch(error) {
  receipt={kind:'final frozen source with archived real candidate and independent verification',passed:false,
    error:{code:error.code??'ERROR',diagnostic:error.diagnostic}};
}
fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
if(!receipt.passed) process.exitCode=1;
