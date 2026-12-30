// Archived candidate and verifier output, checked by the current preservation
// implementation. No model call and no mutation of the source project.
import fs from 'node:fs';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const previous=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const candidate=read(`${root}/live-verification-2/result.json`);
const sources=read(`${root}/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
let result;
try {
  const preserved=preserveBusiness(previous,candidate,{originals,trialReaders});
  result={kind:'archived live verification replayed through current production preservation',passed:true,
    preservation:preserved.preservation};
} catch(error) {
  result={kind:'archived live verification replayed through current production preservation',passed:false,
    error:{code:error.code??'ERROR',diagnostic:error.diagnostic}};
}
fs.writeFileSync(`${evidence}/current-preservation-replay.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
if(!result.passed) process.exitCode=1;
