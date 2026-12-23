import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { beginKernelRun, readKernelRuns } from '../../agent-v1/server/core/kernel-orchestration.mjs';
import { runPlan } from '../gen/coordinator.mjs';
import { tempFile } from './database.mjs';

test('the run ledger retains actual dependency IDs, prior outcomes and explicit invalidation after a failed rerender', async t => {
  const dir = dirname(tempFile(t));
  const run = beginKernelRun(dir, { requestId:'change',kind:'turn',mode:'simulated' });
  const orchestration = run.api;
  const privateText = 'PRIVATE account detail';
  orchestration.decide({ route:'graph',method:'contract',reason:'AFTER_CHECK',source:'model',
    targets:['commands.update','commands.private_name',privateText],preserve:['queries.own','E:/private/record.json'] });
  const draft = orchestration.start({ stage:'contract',executor:'model' });
  orchestration.acceptContract(draft);
  assert.equal(readKernelRuns(dir)[0].nodes.length,1);
  orchestration.end(draft,{status:'completed',tokens:7});
  orchestration.acceptContract(draft);
  orchestration.acceptContract(draft);
  await runPlan({ orchestration, tasks:[
    { id:'verify',stage:'verify',run:() => ({ pass:true }) },
    { id:'render',stage:'render',dependsOn:['verify'],artifact:'ui/index.html',run:() => 'page' },
  ] });
  const [before] = readKernelRuns(dir);
  const [,contract,verify,prior] = before.nodes;
  assert.equal(contract.artifact,'contract.json');
  assert.deepEqual(contract.dependsOn,[draft]);
  assert.deepEqual(verify.dependsOn,[contract.id]);
  assert.deepEqual(prior.dependsOn,[verify.id]);
  assert.deepEqual(before.targets,['commands']);
  assert.deepEqual(before.preserve,['queries']);
  assert.equal(before.source,'model');
  assert.equal(before.reason,'AFTER_CHECK');

  orchestration.decide({ route:'graph',method:'contract',reason:'VIEW_REVISED',
    targets:['view','commands.update','commands.private_name','queries.api_key',privateText],
    verifiedRuleRefs:['commands.update','commands.unused','queries.api_key',privateText] });
  assert.deepEqual(readKernelRuns(dir)[0].targets,['view','commands.update','commands','queries']);
  const retry = await runPlan({ orchestration, tasks:[
    { id:'render',stage:'render',dependsOn:['verify'],run:() => {
      throw Object.assign(new Error(privateText),{ code:'UI_INVALID' });
    } },
    { id:'preview',stage:'preview',dependsOn:['render'],run:() => assert.fail('blocked preview was executed') },
  ] });
  assert.equal(retry.render.status,'rejected');
  assert.equal(retry.preview.status,'blocked');
  run.finish('failed','UI_INVALID');
  const [after] = readKernelRuns(dir);
  const [,,,obsolete,failed,blocked] = after.nodes;
  assert.equal(obsolete.status,'superseded');
  assert.equal(obsolete.finishedAt,prior.finishedAt);
  assert.ok(obsolete.supersededAt >= obsolete.finishedAt);
  assert.ok(failed.id !== obsolete.id);
  assert.deepEqual(failed.dependsOn,[verify.id]);
  assert.deepEqual(blocked.dependsOn,[failed.id]);
  assert.equal(blocked.status,'blocked');
  assert.equal(blocked.startedAt,undefined);
  const priorTimeline = after.events.filter(event => event.nodeId === obsolete.id);
  assert.deepEqual(priorTimeline.map(event => event.type),['node-start','node-end','node-superseded']);
  assert.equal(priorTimeline[1].status,'completed');
  assert.equal(priorTimeline[2].at,obsolete.supersededAt);
  assert.equal(after.source,'kernel');
  assert.equal(after.preserve,undefined);
  assert.deepEqual(after.targets,['view','commands.update','commands','queries']);
  assert.deepEqual(after.events.filter(event => event.type === 'decision').map(({ at, type, ...decision }) => decision),[
    { source:'model',route:'graph',method:'contract',reason:'AFTER_CHECK',targets:['commands'],preserve:['queries'],
      message:'graph / contract / AFTER_CHECK' },
    { source:'kernel',route:'graph',method:'contract',reason:'VIEW_REVISED',targets:['view','commands.update','commands','queries'],
      message:'graph / contract / VIEW_REVISED' },
  ]);
  const saved = readFileSync(join(dir,'kernel','orchestration',`${after.id}.json`),'utf8');
  assert.deepEqual(JSON.parse(saved).verifiedRuleRefs,['commands.update']);
  assert.doesNotMatch(saved,/PRIVATE|private_name|commands\.unused|queries\.(own|api_key)|E:\//u);
});

test('older ledgers expose only scope groups without rewriting their archived decisions', t => {
  const dir = dirname(tempFile(t));
  const record = beginKernelRun(dir, { requestId:'archive',kind:'turn',mode:'simulated' });
  record.api.decide({ route:'graph',method:'contract',reason:'VERIFY_THEN_VIEW',targets:['commands'],preserve:['queries'] });
  record.finish('completed');
  const [run] = readKernelRuns(dir);
  const file = join(dir,'kernel','orchestration',`${run.id}.json`);
  const old = JSON.parse(readFileSync(file,'utf8'));
  const exactScopes = { targets:['commands.update','commands'],preserve:['queries.own'] };
  Object.assign(old.run, exactScopes);
  Object.assign(old.run.events.find(event => event.type === 'decision'), exactScopes);
  const archived = JSON.stringify(old);
  writeFileSync(file,archived);

  assert.deepEqual(readKernelRuns(dir),[run]);
  assert.equal(readFileSync(file,'utf8'),archived);
});

test('reading an abruptly interrupted run reports interruption while keeping the original snapshot and events', t => {
  const dir = dirname(tempFile(t));
  const module = new URL('../../agent-v1/server/core/kernel-orchestration.mjs',import.meta.url);
  const child = spawnSync(process.execPath, ['--input-type=module','--eval', `
    import { beginKernelRun } from ${JSON.stringify(module.href)};
    const run = beginKernelRun(process.argv[1], { requestId:'interrupted',kind:'turn',mode:'simulated' });
    run.api.start({ stage:'expectation',executor:'model',model:'deepseek-flash',effort:'low' });
  `, dir], { encoding:'utf8',windowsHide:true });
  assert.equal(child.status,0,child.stderr);
  const [run] = readKernelRuns(dir);
  const file = join(dir,'kernel','orchestration',`${run.id}.json`);
  const written = readFileSync(file,'utf8');
  assert.equal(JSON.parse(written).run.status,'running');
  assert.equal(run.status,'failed');
  assert.equal(run.finishedAt,undefined);
  assert.equal(run.nodes[0].status,'failed');
  assert.equal(run.nodes[0].code,'RUN_INTERRUPTED');
  assert.equal(run.nodes[0].tokens,undefined);
  assert.deepEqual(run.events.map(event => event.type),['run-start','node-start']);
  assert.deepEqual(readKernelRuns(dir),[run]);
  assert.equal(readFileSync(file,'utf8'),written);
});
