// Resume the actual earlier independent supplement, not a hand-authored plan.
// The archived first response is used only if the full instruction and input
// hashes still match. An optional single real blind audit may then run through
// the current production recovery; no contract generation is permitted.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {loadEnvFile} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-04/code/server/model.mjs';
import {createMeter} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-04/code/kernel/gen/usage.mjs';
import {version} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-04/code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-04/code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../tmp/goal-20261230/evolution-v3/snapshot-04/code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v3';
const live=process.argv.includes('--live-audit');
const name=live?'archive-supplement-02-live-audit':'archive-supplement-02-replay-check';
const dir=`${root}/${name}`;
if(fs.existsSync(dir)) throw Error('This replay already exists');
fs.mkdirSync(dir,{recursive:true});
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
const hash=value=>createHash('sha256').update(value).digest('hex');
const read=path=>JSON.parse(fs.readFileSync(path,'utf8'));
const expectedCall=read(`${evidence}/live-preservation-02-calls.jsonl`);
const archivedRaw=fs.readFileSync(`${root}/live-preservation-02/raw/01.txt`,'utf8');
const contractPath=`${root}/archive/candidate/contract.json`;
const candidateHash=hash(fs.readFileSync(contractPath));
const previous=version(`${root}/archive/baseline/kernel/working.sqlite`);
const checked=read(`${root}/live-independent-01/result.json`);
const sources=read(`${root}/archive/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let first; try {preserve(checked);} catch(error) {first=error;}
if(first?.diagnostic?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('The retained first gap changed');
const preservation={status:'rejected',reason:first};
const events=[];
const ledger={record:item=>{events.push({kind:'record',...item});return {seq:events.length};},
  begin:item=>{events.push({kind:'begin',...item});return {finish:status=>events.push({kind:'finish',...status})};},
  formatRefs:()=>''};
let meter,send;
if(live) {
  loadEnvFile('E:/AISEP_New/code/.env',process.env);
  meter=createMeter(dir); send=meter.forLevel('Q5-archived-supplement-blind-audit');
}
let calls=0,archivedCalls=0,actualCalls=0;
const ask=async(stage,instruction,data,retry,options)=>{
  calls++;
  const item={call:calls,stage,retry,instructionHash:hash(instruction),inputHash:hash(JSON.stringify(data)),
    inputKinds:Object.keys(data).sort()};
  if(calls===1) {
    if(stage!==expectedCall.stage || retry!==expectedCall.retry || item.instructionHash!==expectedCall.instructionHash ||
        item.inputHash!==expectedCall.inputHash) throw Object.assign(new Error('ARCHIVE_REQUEST_MISMATCH'),{code:'ARCHIVE_REQUEST_MISMATCH'});
    archivedCalls++; item.source='exact archived model response';
    fs.appendFileSync(`${evidence}/${name}-calls.jsonl`,JSON.stringify(item)+'\n');
    return archivedRaw;
  }
  if(calls!==2 || stage!=='expectation' || !Array.isArray(data.disagreements) ||
      /"(?:actual|expected)"/u.test(JSON.stringify(data.disagreements)) ||
      data.commands.some(op=>Object.hasOwn(op,'roles')) || data.queries.some(op=>Object.hasOwn(op,'roles')))
    throw Object.assign(new Error('AUDIT_BOUNDARY_MISMATCH'),{code:'AUDIT_BOUNDARY_MISMATCH'});
  item.source=live?'real blind audit':'not sent; offline boundary check';
  fs.appendFileSync(`${evidence}/${name}-calls.jsonl`,JSON.stringify(item)+'\n');
  if(!live) throw Object.assign(new Error('OFFLINE_AUDIT_NOT_SENT'),{code:'OFFLINE_AUDIT_NOT_SENT'});
  actualCalls++;
  return send(stage,instruction,data,retry,options);
};
const started=Date.now();
let receipt;
try {
  const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',totalPeerFixes:0,maxFixRounds:1,
    checked,initial:checked,previous,sources,dir,revise:async()=>{throw Error('ARCHIVE_CONTRACT_REWRITE_DISABLED');},
    execution:{ask:()=>ask},orchestration:{preserve}});
  fs.writeFileSync(`${dir}/result.json`,JSON.stringify(result,null,2)+'\n');
  receipt={kind:live?'exact archived independent supplement plus one real blind audit':'exact archive replay; audit not sent',
    healed:result.healed,wallMs:Date.now()-started,calls,archivedCalls,actualCalls,usage:meter?.summary(),
    diagnostic:preservation.reason?.diagnostic,preservation:result.preservation?.value?.preservation,events};
} catch(error) {
  receipt={kind:'archive recovery failed',wallMs:Date.now()-started,calls,archivedCalls,actualCalls,usage:meter?.summary(),
    error:{code:error.code??'ERROR'},events};
  process.exitCode=1;
}
receipt.candidateUnchanged=candidateHash===hash(fs.readFileSync(contractPath));
fs.writeFileSync(`${evidence}/${name}.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({kind:receipt.kind,healed:receipt.healed,calls,archivedCalls,actualCalls,usage:receipt.usage,
  diagnostic:receipt.diagnostic,error:receipt.error,preservation:receipt.preservation,candidateUnchanged:receipt.candidateUnchanged}));
