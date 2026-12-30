// One real, independent missing-input review on the frozen archived candidate.
// The first focal reply is replayed only after an exact prompt/payload match.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-01/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-01/code/kernel/gen/usage.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-01/code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-01/code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v5/snapshot-01/code/server/core/kernel-preservation.mjs';
const work='E:/AISEP_New/tmp/goal-20261230/evolution-v5', old='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v5',dir=`${work}/live-operation-01`;
if(fs.existsSync(dir)) throw Error('Live review already attempted');
fs.mkdirSync(dir,{recursive:true}); process.env.TMP=`${work}/tests`; process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const files=[`${work}/archive-01/working.sqlite`,`${work}/archive-01/candidate.json`];
const before=files.map(file=>hash(fs.readFileSync(file)));
const previous=version(files[0]),candidate=read(files[1]),sources=read(`${work}/archive-01/sources.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let first; try {preserve(candidate);} catch(error){first=error;}
if(first?.diagnostic?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('Archived first gap changed');
const recordedInput=read(`${old}/live-anchor-01/preservation-outcome-input.json`);
const recordedAnswer=read(`${old}/live-anchor-01/preservation-outcome-response.json`);
const request=read(`${evidence}/../evolution-v4/live-anchor-01-calls.jsonl`);
const meter=createMeter(dir),live=meter.forLevel('Q7-operation-01');
const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
let archivedCalls=0,realCalls=0,matched=false;
const checkBlind=value=>{
  if(!value || typeof value!=='object') return;
  for(const [key,child] of Object.entries(value)) {
    if(['actual','expected','expect','guard','effects'].includes(key)) throw Error('Outcome leaked to verifier');
    checkBlind(child);
  }
};
const ask=async(stage,instruction,input,retry,options)=>{
  checkBlind(input);
  if(!archivedCalls) {
    archivedCalls++;
    matched=stage==='expectation' && hash(instruction)===request.instructionHash && isDeepStrictEqual(input,recordedInput);
    if(!matched) throw Object.assign(new Error('ARCHIVED_REQUEST_MISMATCH'),{code:'ARCHIVED_REQUEST_MISMATCH'});
    return JSON.stringify(recordedAnswer);
  }
  if(realCalls>=1 || stage!=='expectation' || !input.interface) throw Object.assign(new Error('Q7_TARGETED_CALL_LIMIT'),{code:'Q7_TARGETED_CALL_LIMIT'});
  realCalls++;
  fs.appendFileSync(`${evidence}/live-operation-01-calls.jsonl`,JSON.stringify({kind:'real-independent-review',stage,
    instructionHash:hash(instruction),inputHash:hash(JSON.stringify(input)),at:new Date().toISOString()})+'\n');
  return live(stage,instruction,input,retry,options);
};
const preservation={status:'rejected',reason:first},started=Date.now(); let receipt;
try {
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
    checked:candidate,initial:candidate,previous,sources,dir,revise:async()=>{throw Error('CONTRACT_REWRITE_DISABLED');},
    execution:{ask:()=>ask},orchestration:{preserve}});
  receipt={kind:'one real independent missing-input review and one exact archived reply',matched,archivedCalls,realCalls,
    healed:result.healed,wallMs:Date.now()-started,usage:meter.summary(),diagnostic:preservation.reason?.diagnostic,
    preservation:result.preservation?.value?.preservation};
} catch(error) {
  receipt={kind:'one real independent missing-input review and one exact archived reply',matched,archivedCalls,realCalls,
    healed:false,wallMs:Date.now()-started,usage:meter.summary(),error:{code:error.code??'ERROR'}};
}
receipt.hashesUnchanged=files.every((file,i)=>hash(fs.readFileSync(file))===before[i]);
fs.writeFileSync(`${evidence}/live-operation-01.json`,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(receipt));
