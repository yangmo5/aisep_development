import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createKernelTrial } from '../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-trial.mjs';
import { readKernelRuns } from '../../../../tmp/swarm-work/code/agent-v1/server/core/kernel-orchestration.mjs';
import { collaborationEdges, recordedNodes } from '../../../../tmp/swarm-work/code/studio-prototype/src/kernel-collaboration.mjs';
import { seedProject } from '../../../../tmp/swarm-work/run-inputs.mjs';

const archive = new URL('../serve/live-run-BS81Za/', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(name, archive), 'utf8'));
const observation = read('observation-2026-12-23T10-04-20-462Z.json');
const { payload } = read('round-01-request.json');
const { fixture, baseline } = read('preflight.json');
const original = observation.feed.runs.find(run => run.requestId === payload.requestId);
const stages = ['verify', 'render'];
assert.deepEqual(original.nodes.filter(node => stages.includes(node.stage)).map(node => node.dependsOn), [[], []]);

const responses = new Map(read('round-01-usage.json').usage.map(row => {
  const ledger = join(fixture.target, 'kernel', row.ledger);
  const name = `${String(row.call).padStart(2, '0')}.txt`;
  return [row.stage, { model:row.model, content:readFileSync(join(dirname(ledger), 'raw', name), 'utf8'),
    finishReason:row.finish, usage:{ total_tokens:row.tokens } }];
}));
assert.equal(responses.size, 3);

using temp = mkdtempDisposableSync(join(realpathSync.native(tmpdir()), 'aisep-c-4388-'));
const { target } = seedProject(temp.path, 'v1');
const bothStarted = Promise.withResolvers(), releaseBranches = Promise.withResolvers();
const used = new Set();
const trial = createKernelTrial(target, { orchestration:true, inspect:async () => ({controls:[]}),
  modelClient:{ model:responses.get('contract').model, async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    const stage = data.sources ? 'expectation' : data.direction ? 'ui' : 'contract';
    assert.ok(!used.has(stage), `Unexpected extra ${stage} request`);
    used.add(stage);
    if (used.has('expectation') && used.has('ui')) bothStarted.resolve();
    if (stage !== 'contract') await releaseBranches.promise;
    return responses.get(stage);
  } },
});

const [run] = readKernelRuns(target);
assert.equal(run, undefined);
const { working } = trial.view().kernel;
assert.deepEqual(working, baseline.working);
const submitted = trial.submit({ ...payload, working });
try {
  let verify, render, source, author;
  let cutoff;
  try {
    await Promise.race([bothStarted.promise, submitted.then(() => assert.fail('Archived branches did not overlap')),
      wait(8000, null, { ref:false }).then(() => assert.fail('Timed out before both archived branches started'))]);
    const [active] = readKernelRuns(target);
    assert.equal(active.mode, 'simulated');
    assert.equal(active.source, 'kernel');
    verify = active.nodes.find(node => node.stage === 'verify');
    render = active.nodes.find(node => node.stage === 'render');
    source = active.nodes.find(node => node.stage === 'contract' && node.executor === 'kernel');
    author = active.nodes.find(node => node.stage === 'contract' && node.executor === 'model');
    assert.ok(source, 'A did not publish an accepted contract artifact');
    assert.equal(source.artifact, 'contract.json');
    assert.deepEqual(source.dependsOn, [author.id]);
    for (const branch of [verify, render]) {
      assert.equal(branch.status, 'running');
      assert.deepEqual(branch.dependsOn, [source.id]);
    }
    cutoff = Date.now();
    await wait(5);
  } finally { releaseBranches.resolve(); }
  const turn = await submitted;
  assert.equal(turn.status, 'note');
  const [done] = readKernelRuns(target);
  assert.equal(done.status, 'completed');
  const frame = recordedNodes(done, cutoff);
  const frameIds = Object.fromEntries(frame.map(node => [node.id, node]));
  assert.equal(frameIds[verify.id].status, 'running');
  assert.equal(frameIds[render.id].status, 'running');
  const links = collaborationEdges(frame).filter(edge => edge.kind === 'dependency');
  assert.deepEqual(links.map(({from,to}) => [from,to]), [[author.id,source.id],[source.id,verify.id],[source.id,render.id]]);
  const page = done.nodes.find(node => node.stage === 'preview');
  const preservation = done.nodes.find(node => node.stage === 'preserve');
  assert.deepEqual(page.dependsOn, [preservation.id,render.id]);
  console.log(JSON.stringify({ kind:'archive replay', externalModelCalls:0, archiveModelReplies:used.size,
    originalBranchDependencies:[[],[]], replayBranchDependencies:['contract.json','contract.json'],
    replayFrame:[{stage:verify.stage,status:frameIds[verify.id].status},{stage:render.stage,status:frameIds[render.id].status}],
    previewDependencies:[preservation.stage,render.stage], tokens:done.nodes.filter(node => node.executor === 'model').map(node => node.tokens),
    status:done.status }, null, 2));
} finally {
  await submitted.catch(() => {});
  trial.close();
}
