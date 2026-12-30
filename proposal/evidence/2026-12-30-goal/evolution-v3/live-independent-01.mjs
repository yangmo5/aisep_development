// One bounded real independent verification of the frozen Q4 candidate.
// No contract-author call, invented answer, external harness, or private output.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/usage.mjs';
import {verifyExpectations} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/expectation.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/change.mjs';

const work='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v3';
const dir=`${work}/live-independent-01`;
if(fs.existsSync(dir)) throw Error('Independent verification already attempted');
fs.mkdirSync(dir,{recursive:true});
process.env.TMP=`${work}/tests`; process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const contractPath=`${work}/archive/candidate/contract.json`;
const before=hash(fs.readFileSync(contractPath));
const sources=read(`${work}/archive/candidate/expectation-input.json`).sources;
const previous=version(`${work}/archive/baseline/kernel/working.sqlite`);
const candidate={contract:read(contractPath),extern:{},design:read(`${work}/archive/candidate/design.json`)};
const guidancePack=read(`${work}/archive/baseline/kernel/guidance-pack.json`);
const meter=createMeter(dir), live=meter.forLevel('Q5-independent-01');
let calls=0;
const ask=(stage,instruction,data,retry,options)=>{
  if(stage!=='expectation'||calls>=3) throw Object.assign(new Error('Q5_TARGETED_CALL_LIMIT'),{code:'Q5_TARGETED_CALL_LIMIT'});
  calls++;
  fs.appendFileSync(`${evidence}/live-independent-01-calls.jsonl`,JSON.stringify({call:calls,stage,retry,
    instructionHash:hash(instruction),inputHash:hash(JSON.stringify(data)),
    inputKinds:Object.keys(data).sort(),at:new Date().toISOString()})+'\n');
  return live(stage,instruction,data,retry,options);
};
const started=Date.now();
let receipt;
try {
  const result=await verifyExpectations({ask,dir,candidate,previous,sources,orchestration:{},guidancePack,maxFixRounds:1,
    revise:async()=>({error:'ARCHIVE_CONTRACT_REWRITE_DISABLED'})});
  fs.writeFileSync(`${dir}/result.json`,JSON.stringify(result,null,2)+'\n');
  const v=result.verification;
  receipt={kind:'real independent verification using archived candidate and sources; no contract rewrite',
    wallMs:Date.now()-started,calls,usage:meter.summary(),aligned:v.aligned,strictAligned:v.strictAligned,
    passedIds:v.passedIds,disagreements:v.disagreements,denialDifferences:v.denialDifferences,
    revisionError:v.revisionError,verifierSelfAudit:v.verifierSelfAudit};
} catch(error) {
  receipt={kind:'real independent verification using archived candidate; failed',wallMs:Date.now()-started,
    calls,usage:meter.summary(),error:{code:error.code??'ERROR'}};
  process.exitCode=1;
}
receipt.candidateSha256Before=before;
receipt.candidateSha256After=hash(fs.readFileSync(contractPath));
fs.writeFileSync(`${evidence}/live-independent-01.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({kind:receipt.kind,wallMs:receipt.wallMs,calls,usage:receipt.usage,
  aligned:receipt.aligned,passedIds:receipt.passedIds,disagreements:receipt.disagreements?.length,
  revisionError:receipt.revisionError,error:receipt.error,candidateUnchanged:receipt.candidateSha256Before===receipt.candidateSha256After}));
