// Exercise the real archived candidate up to the next verifier request.
// The request is intentionally refused locally: no fabricated scene or model
// response is inserted, and no Studio preservation gate is bypassed.
import fs from 'node:fs';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2';
const output='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2/current-recovery-replay.json';
process.env.TMP=`${root}/tests`; process.env.TEMP=process.env.TMP;
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const previous=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const candidate=read(`${root}/live-verification-2/result.json`);
const sources=read(`${root}/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
let error;
try { preserveBusiness(previous,candidate,{originals,trialReaders}); } catch(caught) { error=caught; }
if(!error) throw Error('Expected retained archive to reach its existing evidence gap');
const initialDiagnostic=structuredClone(error.diagnostic);
const preservation={status:'rejected',reason:error}, requests=[];
const dir=`${root}/current-recovery-replay`;
if(fs.existsSync(dir)) throw Error('Recovery replay already exists');
fs.mkdirSync(dir,{recursive:true});
const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-4-structural',
  totalPeerFixes:0,maxFixRounds:1,checked:candidate,initial:candidate,previous,sources,dir,
  revise:async()=>{throw Error('Contract rewrite forbidden in archive replay');},
  execution:{ask:()=>async(stage,_instruction,input)=>{
    requests.push({stage,focus:input.focus,controlIds:input.previousControls?.map(item=>item.id),
      containsAnswers:/"(?:actual|expected|guard|effects)"/u.test(JSON.stringify(input))});
    throw Object.assign(new Error('LOCAL_MODEL_REQUEST_DISABLED'),{code:'LOCAL_MODEL_REQUEST_DISABLED'});
  }},
  orchestration:{preserve:value=>preserveBusiness(previous,value,{originals,trialReaders})},
});
const receipt={kind:'archive recovery replay; model request refused locally',initialDiagnostic,requests,
  healed:result.healed,finalDiagnostic:preservation.reason.diagnostic};
fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
