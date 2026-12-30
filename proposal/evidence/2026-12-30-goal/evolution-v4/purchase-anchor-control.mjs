// Offline diagnostic: one hand-authored, source-derived verifier reply.
// This is not a model call or a user approval, and never changes the candidate.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {version} from '../../../../code/kernel/gen/change.mjs';
import {healPreservationRegression} from '../../../../code/kernel/gen/plan-and-revise.mjs';
import {preserveBusiness} from '../../../../code/server/core/kernel-preservation.mjs';

const root='E:/AISEP_New/tmp/goal-20261230/evolution-v3';
const dir='E:/AISEP_New/tmp/goal-20261230/evolution-v4/purchase-control';
const evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v4';
fs.mkdirSync(dir,{recursive:true});
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const baseline=`${root}/archive/baseline/kernel/working.sqlite`;
const candidate=`${root}/live-independent-01/result.json`;
const previous=version(baseline),checked=read(candidate);
const sources=read(`${root}/archive/candidate/expectation-input.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=value=>preserveBusiness(previous,value,{originals,trialReaders});
let error;try {preserve(checked);} catch(caught){error=caught;}
if(error?.diagnostic?.reason!=='OUTCOME_EVIDENCE_MISSING') throw Error('First archived failure changed');
const before={baseline:hash(baseline),candidate:hash(candidate)};
const preservation={status:'rejected',reason:error};
const ledger={record:()=>({seq:1}),begin:()=>({finish(){}}),formatRefs:()=>''};
const calls=[];
const result=await healPreservationRegression({preservation,ledger,lane:'lane-4-structural',
  totalPeerFixes:0,maxFixRounds:1,checked,initial:checked,previous,sources,dir,
  revise:async()=>{throw Error('archived candidate rewrite forbidden');},
  execution:{ask:()=>async(stage,instruction,input)=>{
    calls.push({stage,input});
    // Source says approval no longer adds stock. The old synthetic calls start
    // with an empty store, create one item, and approve without receipt.
    return JSON.stringify({changes:[{rowId:1,field:'stockOnHand',value:0,source:'s4',quote:'采购单批了先别加库存'}]});
  }},orchestration:{preserve}});
const receipt={kind:'offline synthetic verifier reply on archived candidate; no model call or user approval',
  initial:'mainFlow step 8, source-cited focal stock result',healed:result.healed,calls:calls.length,
  firstFailureAfterRecovery:preservation.reason?.diagnostic,
  preservation:result.preservation?.value?.preservation,
  hashesUnchanged:before.baseline===hash(baseline) && before.candidate===hash(candidate)};
fs.writeFileSync(`${evidence}/purchase-anchor-control.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
