// Reuse the exact two retained real model outputs with the current checker.
// No model call, source/policy modification, user approval, or project write.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const ev=dirname(fileURLToPath(import.meta.url)), read=file=>JSON.parse(readFileSync(file,'utf8'));
const copy=read(join(ev,'../role-recovery/copy-inspection.json')).copy;
const failed=join(copy,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const previous=version(join(copy,'kernel','working.sqlite'));
const plan=read(join(failed,'expectations.json'));
const candidate={contract:read(join(failed,'contract.json')),extern:{},report:read(join(failed,'replay.json')),
  verification:{...plan,...read(join(failed,'comparison.json'))}};
const sources=plan.sources.map(({text,kind})=>({text,...(kind && {kind})}));
const ids=read(join(failed,'preservation-expectation-input.json')).focus.currentSourceIds;
const originals=ids.map(id=>plan.sources.find(source=>source.id===id).text);
let error;
try { preserveBusiness(previous,candidate,{originals}); } catch (caught) { error=caught; }
assert.equal(error?.diagnostic?.reason,'UNVERIFIED_ROLE');
const original=structuredClone(error.diagnostic);
const probe='E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-b0a280ce-20b1-4776-a767-731ef7a98db8/raw/01.txt';
const review=process.argv.includes('--latest')
  ? 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-23415121-a958-4e19-bc5f-8e56d3417c17/raw/01.txt'
  : 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-a5528747-0352-4fd0-8f8e-7c6fb5b72fc0/raw/01.txt';
const run=join('E:/AISEP_New/tmp/goal-20261230/role-recovery-v2',`archived-${randomUUID()}`);
mkdirSync(run,{recursive:true});
const preservation={status:'rejected',reason:error}, calls=[];
const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-3-local-rule',
  totalPeerFixes:0,maxFixRounds:2,checked:candidate,initial:candidate,previous,sources,dir:run,
  orchestration:{preserve:checked=>preserveBusiness(previous,checked,{originals})},
  execution:{ask:()=>async (_stage,_prompt,input)=>{
    const file=input.kind==='role-batch-source-review'?review:probe;
    calls.push(file);return readFileSync(file,'utf8');}},
  async revise(){throw Error('Archived candidate must not be revised.');}});
assert.equal(result.healed,false);
assert.equal(result.checked?.verification?.preservationRoleReview?.status,'partial');
const outcomes=result.checked.verification.preservationRoleReview.outcomes;
assert.equal(outcomes.find(item=>item.rule==='commands.deleteMessage').status,'supported');
assert.notEqual(outcomes.find(item=>item.rule==='queries.listMessages').status,'supported');
if (process.argv.includes('--latest')) assert.equal(outcomes.find(item=>item.rule==='queries.listMyPending').status,'supported');
let next;
try { preserveBusiness(previous,result.checked,{originals}); } catch (caught) { next=caught; }
assert.equal(next?.diagnostic?.reason,'UNVERIFIED_ROLE');
assert.equal(next.diagnostic.rule,'queries.listMessages');
const summary={mode:'exact archived real model responses, current checker and real Kernel replay; no model call or user approval',
  runDirectory:run,probe,review,calls,original,diagnostic:preservation.reason.diagnostic,
  outcomes:outcomes.map(({rule,role,status,reason,field})=>({rule,role,status,reason,field})),
  nextGate:next.diagnostic,scopes:result.checked.verification.preservationSupplements,
  passedIds:result.checked.verification.passedIds};
const file=join(ev,`retained-${randomUUID()}.json`);
writeFileSync(file,JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({file,...summary},null,2));
