import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createApp } from '../../server/index.mjs';
import { RUNTIME_POLICY_PATH } from '../../server/policy.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { tempFile } from './database.mjs';

test('the dispatched call retains its own retry value through failure and reload', async t => {
  const projectDir = dirname(tempFile(t));
  let calls = 0;
  const trial = createKernelTrial(projectDir, {
    orchestration: true, designReview: false, runtimePolicy: { routing: { enablePreTriage: false, enablePlanGate: false } },
    modelClient: { model: 'deepseek-flash', async chat() {
      calls++;
      return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 1, completion_tokens: calls, total_tokens: calls + 1 } };
    } },
  });
  t.after(() => trial.close());
  await assert.rejects(trial.submit({ requestId: 'retry-case', text: '仅本人能创建记录，必须填写文字，保存后本人可以查看已有记录。' }), { code: 'CONTRACT_INVALID' });
  assert.equal(calls, 3);
  const [run] = readKernelRuns(projectDir);
  assert.equal(run.requestId, 'retry-case');
  assert.equal(run.status, 'failed');
  const nodes = run.nodes.filter(node => node.executor === 'model');
  assert.equal(nodes.length, 3);
  assert.deepEqual(nodes.map(node => node.retry), [0, 1, 2]);
  for (const node of nodes) {
    assert.equal(run.events.filter(event => event.type === 'node-start' && event.nodeId === node.id).length, 1);
    assert.equal(run.events.filter(event => event.type === 'node-end' && event.nodeId === node.id).length, 1);
    assert.equal(node.status, 'completed'); // the response arrived; candidate validation failed later
  }
  const root = join(projectDir, 'kernel');
  const ledgerFiles = readdirSync(root, { recursive: true }).filter(path => path.endsWith('usage.jsonl'));
  assert.equal(ledgerFiles.length, 1);
  const ledger = readFileSync(join(root, ledgerFiles[0]), 'utf8').trim().split('\n').map(JSON.parse).filter(row => row.event === 'call');
  assert.deepEqual(ledger.map(row => row.retry), nodes.map(node => node.retry));
  assert.deepEqual(ledger.map(row => row.tokens), nodes.map(node => node.tokens));
  trial.close();
  const [reloaded] = readKernelRuns(projectDir);
  assert.deepEqual(reloaded.nodes.filter(node => node.executor === 'model').map(node => node.retry), [0, 1, 2]);
});

test('retry metadata belongs only to explicitly recorded turn model nodes', t => {
  const projectDir = dirname(tempFile(t));
  const turn = beginKernelRun(projectDir, { requestId: 'r1', kind: 'turn', mode: 'simulated' });
  const first = turn.api.start({ stage: 'contract', executor: 'model', retry: 0 });
  const next = turn.api.start({ stage: 'contract', executor: 'model', retry: 2 });
  const legacy = turn.api.start({ stage: 'contract', executor: 'model' });
  const invalid = turn.api.start({ stage: 'contract', executor: 'model', retry: -1 });
  const pending = turn.api.start({ stage: 'contract', executor: 'model', retry: 1, status: 'pending' });
  const kernel = turn.api.start({ stage: 'contract', executor: 'kernel', retry: 2 });
  for (const id of [first, next, legacy, invalid, pending, kernel]) turn.api.end(id, { status: 'completed' });
  turn.finish('failed', 'CONTRACT_INVALID');
  const delivery = beginKernelRun(projectDir, { requestId: 'r2', kind: 'delivery', mode: 'local' });
  const deliveryId = delivery.api.start({ stage: 'contract', executor: 'model', retry: 3 });
  delivery.api.end(deliveryId, { status: 'completed' });
  delivery.finish('completed');
  const runs = readKernelRuns(projectDir), run = runs.find(item => item.requestId === 'r1');
  const node = id => run.nodes.find(item => item.id === id);
  assert.equal(node(first).retry, 0);
  assert.equal(node(next).retry, 2);
  assert.equal(node(legacy).retry, undefined);
  assert.equal(node(invalid).retry, undefined);
  assert.equal(node(pending).retry, undefined);
  assert.equal(node(kernel).retry, undefined);
  assert.equal(runs.find(item => item.requestId === 'r2').nodes[0].retry, undefined);
});

test('HTTP submit and collaboration read preserve in-flight and reloaded retry nodes', { timeout: 15000 }, async t => {
  const dataRoot = dirname(tempFile(t));
  const exists = fs.existsSync.bind(fs), read = fs.readFileSync.bind(fs);
  let policyReads = 0;
  // The HTTP path normally loads machine policy. Substitute an explicit test
  // policy at that exact path without opening the real local configuration.
  t.mock.method(fs, 'existsSync', (path, ...args) => path === RUNTIME_POLICY_PATH ? true : exists(path, ...args));
  t.mock.method(fs, 'readFileSync', (path, ...args) => path === RUNTIME_POLICY_PATH
    ? (policyReads++, JSON.stringify({ routing: { enablePreTriage: false, enablePlanGate: false } })) : read(path, ...args));
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let calls = 0;
  const appOptions = { dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', orchestration: true,
    titleModelClient: null, env: { AISEP_TITLE_MODE: 'local' }, modelClient: { model: 'deepseek-flash', async chat() {
      calls++;
      if (calls === 2) { started.resolve(); await release.promise; }
      return { content: '{}', finishReason: 'stop', usage: { prompt_tokens: 1, completion_tokens: calls, total_tokens: calls + 1 } };
    } } };
  let app = createApp(appOptions);
  t.after(async () => { release.resolve(); await app?.close(); });
  await app.listen();
  const created = await fetch(`${app.baseUrl}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '重试事件隔离测试' }),
  });
  assert.equal(created.status, 200);
  const { project } = await created.json();
  const endpoint = `${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`;
  const submission = fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'http-retry', text: '仅本人能创建记录，必须填写文字，保存后本人可以查看已有记录。' }) })
    .then(async response => ({ status: response.status, body: await response.json() }));
  await Promise.race([started.promise, submission.then(() => assert.fail('second model call did not start'))]);
  async function readRun() {
    const response = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation?orchestration=1`);
    assert.equal(response.status, 200);
    const { runs } = await response.json();
    return runs.find(run => run.requestId === 'http-retry');
  }
  const active = await readRun();
  assert.equal(active.status, 'running');
  const activeCalls = active.nodes.filter(node => node.executor === 'model');
  assert.deepEqual(activeCalls.map(node => node.retry), [0, 1]);
  assert.equal(activeCalls[1].status, 'running');
  assert.ok(active.events.some(event => event.type === 'node-start' && event.nodeId === activeCalls[1].id));
  release.resolve();
  const failed = await submission;
  assert.equal(failed.status, 409);
  assert.equal(failed.body.error, 'CONTRACT_INVALID');
  const finished = await readRun();
  assert.equal(finished.status, 'failed');
  const finishedCalls = finished.nodes.filter(node => node.executor === 'model');
  assert.deepEqual(finishedCalls.map(node => node.retry), [0, 1, 2]);
  assert.equal(calls, 3);
  assert.ok(policyReads > 0);
  await app.close();
  app = createApp(appOptions);
  await app.listen();
  const reloaded = await readRun();
  assert.deepEqual(reloaded.nodes.filter(node => node.executor === 'model').map(({ id, retry }) => ({ id, retry })),
    finishedCalls.map(({ id, retry }) => ({ id, retry })));
  assert.equal(calls, 3); // A read or restart did not dispatch another call.
  t.diagnostic('HTTP submit and read; test-only policy; 3 simulated calls; restart read; 0 real model requests');
});
