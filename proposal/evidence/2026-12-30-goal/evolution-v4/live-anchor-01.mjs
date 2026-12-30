// One real source-only anchor review against the frozen Q5 candidate.
// The archived model reply is not regenerated; no contract can be revised.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v4/snapshot-01/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v4/snapshot-01/code/kernel/gen/usage.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v4/snapshot-01/code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../tmp/goal-20261230/evolution-v4/snapshot-01/code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v4/snapshot-01/code/server/core/kernel-preservation.mjs';

const work='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v4';
const dir=`${work}/live-anchor-01`;
if(fs.existsSync(dir)) throw Error('A real call has already been attempted');
fs.mkdirSync(dir,{recursive:true});
process.env.TMP=`${work}/tests`; process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const hash=b=>createHash('sha256').update(b).digest('hex');
const fileHash=file=>hash(fs.readFileSync(file));
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const baseline=`${work}/archive/working.sqlite`, candidate=`${work}/archive/candidate.json`;
const initialHashes={baseline:fileHash(baseline),candidate:fileHash(candidate)};
const previous=version(baseline),checked=read(candidate);
const sources=read(`${work}/archive/sources.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let first;try {preserve(checked);} catch(error){first=error;}
if(first?.diagnostic?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('Archived first gap changed');
const preservation={status:'rejected',reason:first};
const meter=createMeter(dir),live=meter.forLevel('Q6-anchor-01');
const events=[];
const ledger={record:item=>{events.push({kind:'record',...item});return {seq:events.length};},
  begin:item=>{events.push({kind:'begin',...item});return {finish:status=>events.push({kind:'finish',...status})};},
  formatRefs:()=>''};
let calls=0;
const checkBlind=value=>{
  if(!value || typeof value!=='object') return;
  for(const [key,child] of Object.entries(value)) {
    if(['actual','expected','expect','guard','effects'].includes(key)) throw Error('Private outcome entered verifier payload');
    checkBlind(child);
  }
};
const ask=(stage,instruction,data,retry,options)=>{
  if(stage!=='expectation'||calls>=1) throw Object.assign(new Error('Q6_TARGETED_CALL_LIMIT'),{code:'Q6_TARGETED_CALL_LIMIT'});
  checkBlind(data); calls++;
  fs.appendFileSync(`${evidence}/live-anchor-01-calls.jsonl`,JSON.stringify({call:calls,stage,retry,
    instructionHash:hash(instruction),inputHash:hash(JSON.stringify(data)),inputKinds:Object.keys(data).sort(),at:new Date().toISOString()})+'\n');
  return live(stage,instruction,data,retry,options);
};
const started=Date.now();
let receipt;
try {
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
    checked,initial:checked,previous,sources,dir,revise:async()=>{throw Error('ARCHIVE_CONTRACT_REWRITE_DISABLED');},
    execution:{ask:()=>ask},orchestration:{preserve}});
  fs.writeFileSync(`${dir}/result.json`,JSON.stringify(result,null,2)+'\n');
  receipt={kind:'one real independent focal review on frozen archived candidate',healed:result.healed,
    wallMs:Date.now()-started,calls,usage:meter.summary(),diagnostic:preservation.reason?.diagnostic,
    preservation:result.preservation?.value?.preservation,events};
} catch(error) {
  receipt={kind:'one real independent focal review on frozen archived candidate',healed:false,
    wallMs:Date.now()-started,calls,usage:meter.summary(),error:{code:error.code??'ERROR'},events};
  process.exitCode=1;
}
receipt.hashesUnchanged=initialHashes.baseline===fileHash(baseline) && initialHashes.candidate===fileHash(candidate);
fs.writeFileSync(`${evidence}/live-anchor-01.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({healed:receipt.healed,wallMs:receipt.wallMs,calls,usage:receipt.usage,
  diagnostic:receipt.diagnostic,error:receipt.error,hashesUnchanged:receipt.hashesUnchanged}));
