// Replay the real independent Q5 verifier result against the frozen Q4
// candidate and real synthetic V1 baseline, using production preservation.
import fs from 'node:fs';
import {version} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/change.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/server/core/kernel-preservation.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v3';
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const previous=version(`${root}/archive/baseline/kernel/working.sqlite`);
const candidate=read(`${root}/live-independent-01/result.json`);
const sources=read(`${root}/archive/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
let result;
try {
  const preserved=preserveBusiness(previous,candidate,{originals,trialReaders});
  result={kind:'real independent verifier result replayed through frozen production preservation',passed:true,
    preservation:preserved.preservation};
} catch(error) {
  result={kind:'real independent verifier result replayed through frozen production preservation',passed:false,
    error:{code:error.code??'ERROR',diagnostic:error.diagnostic}};
}
fs.writeFileSync(`${evidence}/preservation-01.json`,JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result));
if(!result.passed) process.exitCode=1;
