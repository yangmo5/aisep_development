import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { beginKernelRun, readKernelRuns } from '../../agent-v1/server/core/kernel-orchestration.mjs';
import { runPlan } from '../gen/coordinator.mjs';
import { tempFile } from './database.mjs';

test('replanning marks completed, failed and blocked nodes as superseded without altering their original history', async t => {
  const root = dirname(tempFile(t));
  const run = beginKernelRun(root, { requestId:'change', kind:'turn', mode:'simulated' });
  const verify = { id:'verify', stage:'verify', artifact:'comparison.json', run:() => true };
  const branch = await runPlan({ orchestration:run.api, tasks:[
    verify,
    { id:'render', stage:'render', dependsOn:['verify'], run() {
      throw Object.assign(new Error('invalid candidate'), { code:'UI_INVALID' });
    } },
    { id:'preview', stage:'preview', dependsOn:['render'], run:() => assert.fail('blocked work must not execute') },
    { id:'preserve', stage:'preserve', run:() => true },
  ] });
  assert.deepEqual([branch.verify.status, branch.render.status, branch.preview.status], ['fulfilled','rejected','blocked']);
  const [before] = readKernelRuns(root);
  const superseded = before.nodes.filter(node => node.stage !== 'preserve');
  assert.deepEqual(superseded.map(node => node.status).sort(), ['blocked','completed','failed']);
  await setTimeout(8);

  await runPlan({ orchestration:run.api, tasks:[verify] });
  // A direct invalidation can be followed by the coordinator replacing the same task.
  run.api.end(superseded[0].id, { status:'superseded', code:'PLAN_SUPERSEDED' });
  run.finish('completed');
  const [after] = readKernelRuns(root);
  for (const old of superseded) {
    const node = after.nodes.find(node => node.id === old.id);
    assert.equal(node.status, 'superseded', old.stage);
    assert.equal(node.finishedAt, old.finishedAt, old.stage);
    assert.equal(node.startedAt, old.startedAt, old.stage);
    assert.equal(node.code, old.code, old.stage);
    const events = after.events.filter(event => event.nodeId === old.id);
    const original = before.events.filter(event => event.nodeId === old.id);
    assert.deepEqual(events.slice(0, -1), original);
    assert.equal(events.at(-1).type, 'node-superseded');
    assert.equal(events.at(-1).code, 'PLAN_SUPERSEDED');
    assert.equal(node.supersededAt, events.at(-1).at);
    assert.ok(events.at(-1).at > old.finishedAt);
  }
  const replacement = after.nodes.filter(node => node.stage === 'verify').at(-1);
  assert.equal(replacement.status, 'completed');
  assert.notEqual(replacement.id, before.nodes.find(node => node.stage === 'verify').id);
  assert.deepEqual(after.nodes.find(node => node.stage === 'preserve'), before.nodes.find(node => node.stage === 'preserve'));
});

test('public replan reasons and artifact names are narrowly allowlisted', t => {
  const root = dirname(tempFile(t));
  const run = beginKernelRun(root, { requestId:'change', kind:'turn', mode:'simulated' });
  const reasons = ['VIEW_DELEGATED','STYLE_REPLAN','CONTRACT_REALIGNED','CONTRACT_GAPS','VIEW_REPLAN','VERIFY_THEN_VIEW','VERIFY_AND_VIEW',
    'PARALLEL_CHECK','AFTER_CHECK','VIEW_REVISED','STYLE_FALLBACK'];
  for (const reason of reasons) {
    run.api.decide({ route:'graph', reason, method:'contract', targets:['view','raw/01.txt','E:\\private.json'] });
    assert.equal(readKernelRuns(root)[0].reason, reason);
  }
  const before = run.api.start({ stage:'render', executor:'tool', artifact:'ui-before-alignment/ui/index.html' });
  run.api.end(before, { status:'completed' });
  run.api.end(before, { status:'superseded', code:'CONTRACT_REALIGNED' });
  const verify = run.api.start({ stage:'verify', executor:'kernel', artifact:'comparison.json' });
  run.api.end(verify, { status:'completed', artifact:'../private.json' });
  run.api.decide({ route:'direct', reason:'PRIVATE 演算', source:'E:/private.json', targets:['view'] });
  run.finish('completed');
  const [saved] = readKernelRuns(root);
  assert.equal(saved.reason,undefined);
  assert.equal(saved.method,undefined);
  assert.equal(saved.source,'kernel');
  assert.deepEqual(saved.targets, ['view']);
  assert.deepEqual(saved.nodes.map(node => node.artifact), ['ui-before-alignment/ui/index.html','comparison.json']);
  assert.ok(saved.events.some(event => event.nodeId === before && event.type === 'node-superseded'
    && event.code === 'CONTRACT_REALIGNED'));
  assert.doesNotMatch(JSON.stringify(saved), /raw\/|private\.json|PRIVATE/u);
});
