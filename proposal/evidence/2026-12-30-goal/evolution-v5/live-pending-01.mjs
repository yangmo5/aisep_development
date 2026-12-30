// Independent diagnostic only: replay two exact archived replies, then ask one
// blind question about the next historical query. No candidate is installed.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/kernel/gen/usage.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/kernel/gen/change.mjs';
import {supplementPreservationOutcomes} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/kernel/gen/expectation.mjs';
import {supplementOperationBridge} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/kernel/gen/expectation-operation-bridge.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-02/code/server/core/kernel-preservation.mjs';
const work='E:/AISEP_New/tmp/goal-20261230/evolution-v5',old='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const ev='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v5',dir=`${work}/live-pending-01`;
if(fs.existsSync(dir)) throw Error('Live review already attempted');
fs.mkdirSync(dir,{recursive:true}); process.env.TMP=`${work}/tests`; process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const files=[`${work}/archive-02/working.sqlite`,`${work}/archive-02/candidate.json`],before=files.map(file=>hash(fs.readFileSync(file)));
const previous=version(files[0]),base=read(files[1]),sources=read(`${work}/archive-02/sources.json`).sources;
const originals=[sources.at(-1).text],trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
const failure=value=>{try{preserve(value); throw Error('Unexpectedly passed');}catch(error){if(error.code!=='BUSINESS_REGRESSION') throw error;return error.diagnostic;}};
const archived=[
  {input:read(`${old}/live-anchor-01/preservation-outcome-input.json`),answer:read(`${old}/live-anchor-01/preservation-outcome-response.json`),
    call:read(`${ev}/../evolution-v4/live-anchor-01-calls.jsonl`)},
  {input:read(`${work}/live-operation-02/preservation-operation-input.json`),answer:read(`${work}/live-operation-02/preservation-operation-response.json`),
    call:read(`${ev}/live-operation-02-calls.jsonl`)},
];
let replayed=0,realCalls=0;
const meter=createMeter(dir),live=meter.forLevel('Q7-pending-01');
const ask=async(stage,instruction,input,retry,options)=>{
  const blind=value=>{if(!value || typeof value!=='object') return; for(const [key,child] of Object.entries(value)) {
    if(['actual','expected','expect','guard','effects'].includes(key)) throw Error('Outcome leaked to verifier'); blind(child);
  }}; blind(input);
  if(replayed<archived.length) {
    const recorded=archived[replayed++];
    if(stage!=='expectation' || hash(instruction)!==recorded.call.instructionHash || !isDeepStrictEqual(input,recorded.input)) {
      throw Object.assign(new Error('ARCHIVED_REQUEST_MISMATCH'),{code:'ARCHIVED_REQUEST_MISMATCH'});
    }
    return JSON.stringify(recorded.answer);
  }
  if(realCalls>=1) throw Object.assign(new Error('Q7_TARGETED_CALL_LIMIT'),{code:'Q7_TARGETED_CALL_LIMIT'});
  realCalls++;
  fs.appendFileSync(`${ev}/live-pending-01-calls.jsonl`,JSON.stringify({stage,instructionHash:hash(instruction),
    inputHash:hash(JSON.stringify(input)),at:new Date().toISOString()})+'\n');
  return live(stage,instruction,input,retry,options);
};
const started=Date.now();let receipt;
try {
  const first=failure(base);
  const one=await supplementPreservationOutcomes({ask,dir,candidate:base,previous,sources,gap:first});
  const second=failure(one);
  const two=await supplementOperationBridge({ask,dir,candidate:one,previous,sources,gap:second});
  const third=failure(two);
  if(third.rule!=='accumulatePerMaterial' || third.step!==2) throw Error('Unexpected next focus');
  let reviewed,reviewError,next;
  try {reviewed=await supplementPreservationOutcomes({ask,dir,candidate:two,previous,sources,gap:third});}
  catch(error) {reviewError=error.code??'ERROR';}
  if(reviewed) next=failure(reviewed);
  receipt={kind:'one independent review; archived replies exact-matched; diagnostic only',replayed,realCalls,
    wallMs:Date.now()-started,usage:meter.summary(),third,reviewError,next};
}catch(error){receipt={kind:'diagnostic failed',replayed,realCalls,wallMs:Date.now()-started,usage:meter.summary(),error:error.code??'ERROR'};}
receipt.hashesUnchanged=files.every((file,i)=>hash(fs.readFileSync(file))===before[i]);
fs.writeFileSync(`${ev}/live-pending-01.json`,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
