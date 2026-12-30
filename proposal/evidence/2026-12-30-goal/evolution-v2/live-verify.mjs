// One bounded live independent verification of the archived candidate.
// Never revise the archived contract. Standard Studio meter records every model call.
import fs from 'node:fs';
import { loadEnvFile } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-fixed/code/server/model.mjs';
import { createMeter } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-fixed/code/kernel/gen/usage.mjs';
import { verifyExpectations } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-fixed/code/kernel/gen/expectation.mjs';
import { version } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-fixed/code/kernel/gen/change.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const dir=`${root}/live-verification-1`;
if(fs.existsSync(dir)) throw Error('Live verification already exists');
fs.mkdirSync(dir,{recursive:true});
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const meter=createMeter(dir), live=meter.forLevel('Q4-archived-candidate');
const rawSources=read(`${root}/candidate/expectation-input.json`).sources;
const previous=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const candidate={contract:read(`${root}/candidate/contract.json`),extern:{},
  design:read(`${root}/candidate/design.json`)};
const guidancePack=read(`${root}/baseline/projects/p_20261229_77bed7/kernel/guidance-pack.json`);
let calls=0;
const ask=(...args)=>{
  if(calls>=2) throw Object.assign(new Error('Q4_TARGETED_CALL_LIMIT'),{code:'Q4_TARGETED_CALL_LIMIT'});
  calls++; return live(...args);
};
const started=Date.now();
try {
  const result=await verifyExpectations({ask,dir,candidate,previous,sources:rawSources,orchestration:{},guidancePack,maxFixRounds:1,
    revise:async()=>({error:'ARCHIVE_NO_CONTRACT_REWRITE'})});
  fs.writeFileSync(`${dir}/result.json`,JSON.stringify(result,null,2)+'\n');
  const v=result.verification;
  const receipt={kind:'live independent verification against an archived candidate; no contract generation',
    wallMs:Date.now()-started,calls,usage:meter.summary(),aligned:v.aligned,strictAligned:v.strictAligned,
    denialDifferences:v.denialDifferences,passedIds:v.passedIds,
    disagreements:v.disagreements?.map(({scenario,step,command,query,expected,actual})=>({scenario,step,command,query,expected,actual})),
    revisionError:v.revisionError,verifierSelfAudit:v.verifierSelfAudit};
  fs.writeFileSync(`${evidence}/live-verification-1.json`,JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
} catch(error) {
  const receipt={kind:'live independent verification against an archived candidate; failed',wallMs:Date.now()-started,calls,
    usage:meter.summary(),error:{code:error.code??'ERROR',message:error.code??'ERROR'}};
  fs.writeFileSync(`${evidence}/live-verification-1.json`,JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt)); process.exitCode=1;
}
