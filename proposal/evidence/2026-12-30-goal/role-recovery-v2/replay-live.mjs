// Frozen L2 candidate and read-only L1 SQLite backup. Uses the normal Studio
// meter for real independent requests; never changes the original project.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { collectRoleGaps } from '../../../../code/kernel/gen/expectation-role-evidence.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const ev=dirname(fileURLToPath(import.meta.url)), read=file=>JSON.parse(readFileSync(file,'utf8'));
const copy=read(join(ev,'../role-recovery/copy-inspection.json')).copy;
const failed=join(copy,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const previous=version(join(copy,'kernel','working.sqlite'));
const plan=read(join(failed,'expectations.json'));
const candidate={contract:read(join(failed,'contract.json')),extern:{},report:read(join(failed,'replay.json')),
  verification:{...plan,...read(join(failed,'comparison.json'))}};
const sources=plan.sources.map(({text,kind})=>({text,...(kind && {kind})}));
const currentIds=read(join(failed,'preservation-expectation-input.json')).focus.currentSourceIds;
const originals=currentIds.map(id=>plan.sources.find(source=>source.id===id).text);
let error;
try { preserveBusiness(previous,candidate,{originals}); } catch (caught) { error=caught; }
if (error?.diagnostic?.reason!=='UNVERIFIED_ROLE') throw Error(`Unexpected original failure: ${error?.code}`);
const original=structuredClone(error.diagnostic), gaps=collectRoleGaps(previous,candidate,original);
if (process.argv.includes('--inspect')) {
  console.log(JSON.stringify({mode:'read-only inspection; no model call',original,gaps},null,2));
  process.exit(0);
}
const run=join('E:/AISEP_New/tmp/goal-20261230/role-recovery-v2',`live-${randomUUID()}`);
mkdirSync(run,{recursive:true});
const meter=createMeter(run), ask=meter.forLevel('H6-L2-independent-role-recovery');
const probeArchive=process.argv.includes('--reuse-probe')
  ? 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-b0a280ce-20b1-4776-a767-731ef7a98db8/raw/01.txt' : null;
const calls=[], preservation={status:'rejected',reason:error}, started=Date.now();
const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-3-local-rule',
  totalPeerFixes:0,maxFixRounds:2,checked:candidate,initial:candidate,previous,sources,dir:run,
  orchestration:{preserve:checked=>preserveBusiness(previous,checked,{originals})},
  execution:{ask:()=>async (...args)=>{
    const kind=args[2]?.kind ?? 'supplemental-expectations';
    if (probeArchive && kind==='supplemental-expectations') {
      if (calls.length) throw Error('Archived probe cannot be retried or changed.');
      calls.push('archived-supplemental-expectations');
      return readFileSync(probeArchive,'utf8');
    }
    calls.push(kind);
    return ask(...args);
  }},
  async revise(){throw Error('Archived candidate must not be revised.');}});
if (result.checked) writeFileSync(join(run,'checked.json'),JSON.stringify(result.checked,null,2)+'\n',{flag:'wx'});
const summary={mode:'live model via standard Studio meter; archived L2 candidate and L1 backup; no user approval',
  copy,runDirectory:run,original,gaps,calls,probeArchive,elapsedMs:Date.now()-started,usage:meter.summary(),
  healed:result.healed,roleEvidenceAdvanced:result.roleEvidenceAdvanced===true,
  diagnostic:preservation.reason?.diagnostic,passedIds:result.checked?.verification?.passedIds ?? [],
  sourceReview:result.checked?.verification?.preservationRoleReview ?? null};
const file=join(ev,`live-${randomUUID()}.json`);
writeFileSync(file,JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({file,runDirectory:run,calls,elapsedMs:summary.elapsedMs,usage:summary.usage,
  healed:summary.healed,roleEvidenceAdvanced:summary.roleEvidenceAdvanced,diagnostic:summary.diagnostic},null,2));
