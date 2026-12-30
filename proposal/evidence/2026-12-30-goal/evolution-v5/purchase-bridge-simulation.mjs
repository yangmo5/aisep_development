// Diagnostic only: archived source-only answer plus a clearly simulated review.
// It never changes the archive, calls a model, or authorizes a preview.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {version} from '../../../../code/kernel/gen/change.mjs';
import {digest} from '../../../../code/kernel/runtime/storage.mjs';
import {makeOutcomeAnchor} from '../../../../code/kernel/gen/expectation-outcome-anchor.mjs';
import {preserveBusiness} from '../../../../code/server/core/kernel-preservation.mjs';
const root='E:/AISEP_New/tmp/goal-20261230/evolution-v4';
const files=[`${root}/archive/working.sqlite`,`${root}/archive/candidate.json`];
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const hashes=files.map(hash), read=file=>JSON.parse(readFileSync(file,'utf8'));
const previous=version(files[0]),candidate=read(files[1]);
const sources=read(`${root}/archive/sources.json`).sources;
const originals=[sources.at(-1).text];
const trialReaders=new Set(previous.contract.roles.flatMap(role=>[`${role}-1`,`${role}-2`]));
const preserve=()=>preserveBusiness(previous,candidate,{originals,trialReaders});
let first; try {preserve();} catch(error) {first=error.diagnostic;}
const archived=read(`${root}/live-anchor-01/preservation-outcome-response.json`);
const anchor=makeOutcomeAnchor(previous,first,archived.changes,candidate.verification.sources);
candidate.verification.preservationOutcomeAnchors=[anchor];
let second; try {preserve();} catch(error) {second=error.diagnostic;}
if (second?.reason!=='INTERFACE_INPUT_UNVERIFIED') throw Error('Unexpected archived failure');
const scenario=previous.contract.scenarios.find(item=>item.id===second.rule);
candidate.verification.preservationOperationReviews=[{scenario:second.rule,step:second.step,operation:second.operation,
  digest:digest(scenario),missingFields:second.missingFields,status:'denied',code:'GUARD',source:'s4',
  quote:'仓库实收多少才入多少'}];
let result,third; try {result=preserve();} catch(error) {third=error.diagnostic ?? {code:error.code};}
const receipt={kind:'diagnostic simulation; no user approval or model call',first,second,third,
  held:result?.preservation.held,adaptedCalls:result?.preservation.adaptedCalls,
  hashesUnchanged:files.every((file,i)=>hash(file)===hashes[i])};
writeFileSync('E:/AISEP_New/proposal/evidence/2026-12-30-goal/evolution-v5/purchase-bridge-simulation.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
