// Resume the recorded candidate through the real coordinator with exactly the
// two recorded live verifier responses. All other model calls remain unavailable.
// The actual preservation guard is used and no gate or project state is changed.
import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import { generateCoordinated } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-staged/code/kernel/gen/route-coordinated.mjs';
import { version } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-staged/code/kernel/gen/change.mjs';
import { preserveBusiness } from '../../../../tmp/goal-20261230/evolution-v2/snapshot-staged/code/server/core/kernel-preservation.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v2',evidence='E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v2';
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const dir=`${root}/coordinated-replay`;
if(fs.existsSync(dir)) throw Error('Coordinated replay already exists');
fs.mkdirSync(dir,{recursive:true});
const candidateDir=`${root}/candidate`,live=`${root}/live-verification-2`;
const input=read(`${live}/expectation-input.json`), sources=input.sources;
const previous=version(`${root}/baseline/projects/p_20261229_77bed7/kernel/working.sqlite`);
const guidancePack=read(`${root}/baseline/projects/p_20261229_77bed7/kernel/guidance-pack.json`);
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const events=[], raw1=fs.readFileSync(`${live}/raw/01.txt`,'utf8'),raw2=fs.readFileSync(`${live}/raw/02.txt`,'utf8');
const ask=async(stage,_prompt,data)=>{
  if(stage==='expectation' && isDeepStrictEqual(data,{sources})) {events.push('replayed-source-outcomes');return raw1;}
  if(stage==='expectation' && isDeepStrictEqual(data,input)) {events.push('replayed-independent-scenarios');return raw2;}
  events.push(`unavailable-model-call:${stage}`);
  throw Object.assign(new Error('RECORDED_CALL_UNAVAILABLE'),{code:'RECORDED_CALL_UNAVAILABLE'});
};
const originals=[sources.at(-1).text];
const orchestration={
  preserve: value=>{
    events.push('production-preserve');
    return preserveBusiness(previous,value,{originals,trialReaders});
  },
};
let receipt;
try {
  const result=await generateCoordinated({contract:read(`${candidateDir}/contract.json`),extern:{},
    design:read(`${candidateDir}/design.json`),sources,route:{},
    revise:async()=>({error:'ARCHIVE_NO_CONTRACT_REWRITE'})},
    {ask,dir,previous,orchestration,guidancePack,native:true,text:originals[0],maxFixRounds:1});
  receipt={kind:'coordinator replay using exact live verifier outputs; no other model calls',events,
    verification:result.verification && {aligned:result.verification.aligned,passedIds:result.verification.passedIds},
    page:!!result.page,pageError:result.pageError?.code,preservation:result.preservation?.preservation};
} catch(error) {
  receipt={kind:'coordinator replay using exact live verifier outputs; no other model calls',events,
    error:{code:error.code??'ERROR',diagnostic:error.diagnostic}};
}
fs.writeFileSync(`${evidence}/coordinated-replay.json`,JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
if(receipt.error || !receipt.page) process.exitCode=1;
