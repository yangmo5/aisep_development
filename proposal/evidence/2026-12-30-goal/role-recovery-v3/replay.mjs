// Exact retained L2 inputs, an isolated consistent SQLite copy, and either the
// unchanged archived reviewer output or one blind review of the new protocol.
// No candidate, user answer, or approval is rewritten by this script.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { createCoordLedger } from '../../../../code/kernel/gen/coord-ledger.mjs';
import { healPreservationRegression } from '../../../../code/kernel/gen/plan-and-revise.mjs';
import { createMeter } from '../../../../code/kernel/gen/usage.mjs';
import { createPreviewFiles } from '../../../../code/server/core/kernel-preview.mjs';
import { probeRoleMigration } from '../../../../code/server/core/kernel-role-migration.mjs';
import { preserveBusiness } from '../../../../code/server/core/kernel-preservation.mjs';

const ev=dirname(fileURLToPath(import.meta.url));
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const old=read(join(ev,'../role-recovery/copy-inspection.json')).copy;
const failed=join(old,'kernel','5ff79a3b-e9fd-40b7-a504-32ff1e2caa3a');
const runId=randomUUID(), root=resolve('tmp/goal-20261230/role-recovery-v3',`replay-${runId}`);
mkdirSync(root,{recursive:true});
const file=join(root,'working.sqlite');
{
  using source=new DatabaseSync(join(old,'kernel','working.sqlite'),{readOnly:true,timeout:5000});
  source.prepare('VACUUM INTO ?').run(file);
}
const previous=version(file), plan=read(join(failed,'expectations.json'));
const candidate={contract:read(join(failed,'contract.json')),extern:{},report:read(join(failed,'replay.json')),
  verification:{...plan,...read(join(failed,'comparison.json'))}};
const sources=plan.sources.map(({text,kind})=>({text,...(kind && {kind})}));
const ids=read(join(failed,'preservation-expectation-input.json')).focus.currentSourceIds;
const originals=ids.map(id=>plan.sources.find(source=>source.id===id).text);
let error;
try { preserveBusiness(previous,candidate,{originals}); } catch (caught) { error=caught; }
assert.equal(error?.diagnostic?.reason,'UNVERIFIED_ROLE');
const original=structuredClone(error.diagnostic), actors=spec=>Object.fromEntries(spec.contract.roles.flatMap(role=>[1,2].map(i=>{
  const id=`${role}-${i}`;return [id,{id,roles:[role]}];
})));
const files=createPreviewFiles(root,file,actors,()=>undefined);
const retainedProbe='E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-b0a280ce-20b1-4776-a767-731ef7a98db8/raw/01.txt';
const retainedReview=process.argv.includes('--review-h7-2')
  ? 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v3/replay-59746bd8-0e00-4c07-89e9-aced117e36c1/raw/01.txt'
  : process.argv.includes('--review-h7')
  ? 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v3/replay-3757e214-890a-4f93-a9a3-dea40d262665/raw/01.txt'
  : 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-23415121-a958-4e19-bc5f-8e56d3417c17/raw/01.txt';
const live=process.argv.includes('--live');
const meter=live ? createMeter(root) : undefined, ask=meter?.forLevel('H7-L2-independent-source-review');
const calls=[], preservation={status:'rejected',reason:error}, started=Date.now();
let migration, output, failure;
try {
  const result=await healPreservationRegression({preservation,ledger:createCoordLedger(),lane:'lane-3-local-rule',
    totalPeerFixes:0,maxFixRounds:2,checked:candidate,initial:candidate,previous,sources,dir:root,
    orchestration:{preserve:checked=>{migration?.assertCurrent();return preserveBusiness(previous,checked,{originals});},
      roleMigrationEvidence:checked=>{
        migration=probeRoleMigration({current:previous,previous,candidate:checked,previewFiles:files,filename:file,
          actors,externDir:()=>undefined,preserveRows:true});
        return migration.facts;
      },checkRoleMigrationEvidence:()=>migration?.assertCurrent()},
    execution:{ask:()=>async (...args)=>{
      const kind=args[2]?.kind ?? 'supplemental-expectations';
      calls.push(kind);
      if (kind==='supplemental-expectations') return readFileSync(retainedProbe,'utf8');
      assert.equal(kind,'role-batch-source-review');
      return live ? ask(...args) : readFileSync(retainedReview,'utf8');
    }},
    async revise(){throw Error('Archived candidate must not be revised.');}});
  if (result.checked) writeFileSync(join(root,'checked.json'),JSON.stringify(result.checked,null,2)+'\n',{flag:'wx'});
  output={healed:result.healed,roleEvidenceAdvanced:result.roleEvidenceAdvanced===true,
    diagnostic:preservation.reason?.diagnostic,passedIds:result.checked?.verification?.passedIds ?? [],
    sourceReview:result.checked?.verification?.preservationRoleReview ?? null};
} catch (error) { failure={code:error.code ?? 'ERROR',message:String(error.message).slice(0,300)}; }
finally {
  const summary={mode:live ? 'one real independent source review with archived supplemental probe' : 'exact archived answers; no model call',
    runDirectory:root,calls,original,elapsedMs:Date.now()-started,usage:meter?.summary() ?? null,
    migration:migration && {facts:migration.facts,observations:migration.observations},...output,...(failure && {failure})};
  migration?.close();
  const receipt=join(ev,`replay-${live?'live':'archived'}-${runId.slice(0,8)}.json`);
  writeFileSync(receipt,JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({receipt,runDirectory:root,calls,elapsedMs:summary.elapsedMs,usage:summary.usage,
    healed:summary.healed,diagnostic:summary.diagnostic,failure},null,2));
  if (failure) process.exitCode=1;
}
