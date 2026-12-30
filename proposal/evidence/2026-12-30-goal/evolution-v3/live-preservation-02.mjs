// Invoke the same production recovery as the coordinator on the first
// preservation failure. The independent model sees only the function's
// source-only, no-answers payload; the contract cannot be revised here.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/usage.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-02/code/server/core/kernel-preservation.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v3';
const dir=`${root}/live-preservation-02`;
if(fs.existsSync(dir)) throw Error('Preservation recovery already attempted');
fs.mkdirSync(dir,{recursive:true});
process.env.TMP=`${root}/tests`;process.env.TEMP=process.env.TMP;
loadEnvFile('E:/AISEP_New/code/.env',process.env);
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const previous=version(`${root}/archive/baseline/kernel/working.sqlite`);
const checked=read(`${root}/live-independent-01/result.json`);
const sources=read(`${root}/archive/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let first;try {preserve(checked);} catch(error){first=error;}
if(first?.diagnostic?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('First preservation failure changed');
const preservation={status:'rejected',reason:first};
const meter=createMeter(dir),live=meter.forLevel('Q5-preservation-02');
const events=[];
const ledger={record:item=>{events.push({kind:'record',...item});return {seq:events.length};},
  begin:item=>{events.push({kind:'begin',...item});return {finish:status=>events.push({kind:'finish',...status})};},
  formatRefs:()=>''};
let calls=0;
const ask=(stage,instruction,data,retry,options)=>{
  if(stage!=='expectation'||calls>=2) throw Object.assign(new Error('Q5_TARGETED_CALL_LIMIT'),{code:'Q5_TARGETED_CALL_LIMIT'});
  calls++;
  fs.appendFileSync(`${evidence}/live-preservation-02-calls.jsonl`,JSON.stringify({call:calls,stage,retry,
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
  receipt={kind:'production preservation recovery with real independent model supplement',healed:result.healed,
    wallMs:Date.now()-started,calls,usage:meter.summary(),diagnostic:preservation.reason?.diagnostic,
    preservation:result.preservation?.value?.preservation,events};
} catch(error) {
  receipt={kind:'production preservation recovery with real independent model supplement',healed:false,
    wallMs:Date.now()-started,calls,usage:meter.summary(),error:{code:error.code??'ERROR'},events};
  process.exitCode=1;
}
fs.writeFileSync(`${evidence}/live-preservation-02.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({healed:receipt.healed,wallMs:receipt.wallMs,calls,usage:receipt.usage,
  diagnostic:receipt.diagnostic,error:receipt.error,preservation:receipt.preservation}));
