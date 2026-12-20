import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createTestEnv,removeTempDir} from './helpers.mjs';

test('only a separate operator inspection bound to the exact failed run can retire its unresolved writer claim',t=>{
  const {root,store,project}=createTestEnv(); t.after(()=>removeTempDir(root));
  const pid=project.id,run=store.createRun(pid,{prompt:'stopped'}),rid=run.id;
  const base=store.runDir(pid,rid),file=path.join(base,'run.json');
  store.updateRun(pid,rid,{executor:'deepseek',status:'failed',endedAt:new Date().toISOString(),terminationConfirmed:false});
  const bytes=fs.readFileSync(file),proof={schema:'aisep-external-exit-inspection/1',projectId:pid,runId:rid,
    observedAt:new Date(Date.now()+10).toISOString(),method:'windows-process-inventory',runSha256:createHash('sha256').update(bytes).digest('hex'),
    samples:2,remaining:0,inventorySha256:'a'.repeat(64)};
  const save=partial=>fs.writeFileSync(path.join(base,'external-exit-inspection.json'),JSON.stringify({...proof,...partial}));
  assert.ok(store.markInterruptedRuns()[0].unresolvedHarness);
  for(const invalid of [{runId:'other'},{projectId:'other'},{runSha256:'0'.repeat(64)},{observedAt:run.startedAt},{remaining:1},{samples:1}]){
    save(invalid); assert.ok(store.markInterruptedRuns()[0].unresolvedHarness);
  }
  save({});assert.deepEqual(store.markInterruptedRuns(),[]);assert.equal(store.readProject(pid).activeRunId,null);
  assert.deepEqual(fs.readFileSync(file),bytes);
  store.updateRun(pid,rid,{status:'running'});assert.ok(store.markInterruptedRuns()[0].unresolvedHarness);
});
