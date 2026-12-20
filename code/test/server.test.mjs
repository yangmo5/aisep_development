import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createServer } from '../server.mjs';
import { SAMPLES } from '../lib/deciders.mjs';

async function setup(t, options = {}) {
  const ownedData = !options.dataDir;
  const dataDir = options.dataDir ?? await mkdtemp(join(tmpdir(), 'aisep-new-test-'));
  const server = await createServer({ env: {}, ...options, dataDir });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  async function close() {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  t.after(async () => {
    await close();
    if (ownedData) await rm(dataDir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  async function api(path, body) {
    const response = await fetch(base + path, body === undefined ? undefined : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, json: await response.json() };
  }
  async function waitForTerminal(id) {
    const expires = Date.now() + 8000;
    do {
      const { status, json } = await api(`/api/runs/${id}`);
      assert.equal(status, 200);
      if (json.status !== 'running') return json;
      await delay(20);
    } while (Date.now() < expires);
    assert.fail('Run did not reach a terminal state');
  }
  return { api, base, close, dataDir, server, waitForTerminal };
}

test('the simple example persists a candidate, records one idempotent confirmation, and reopens', async t => {
  const server = await setup(t);
  const config = await server.api('/api/config');
  assert.equal(config.status, 200);
  assert.deepEqual(config.json.samples, SAMPLES);
  assert.equal(config.json.modes.find(mode => mode.id === 'live').available, false);
  const start = await server.api('/api/runs', { mode: 'demo', prompt: SAMPLES[0].prompt });
  assert.equal(start.status, 202);
  assert.equal(start.json.status, 'running');
  const run = await server.waitForTerminal(start.json.id);
  assert.equal(run.status, 'candidate');
  assert.equal(run.prompt, SAMPLES[0].prompt);
  assert.equal(run.events.filter(event => event.type === 'agent.started').length, 1);
  assert.ok(run.events.some(event => event.type === 'candidate.validated' && event.data.ok));
  const candidateOnDisk = JSON.parse(await readFile(join(server.dataDir, `${run.id}.json`), 'utf8'));
  assert.equal(candidateOnDisk.candidateHash, run.candidateHash);
  assert.match(run.candidateHash, /^[a-f0-9]{64}$/);
  assert.equal((await server.api(`/api/runs/${run.id}/confirm`, {})).status, 400);
  const stale = await server.api(`/api/runs/${run.id}/confirm`, { candidateHash: '0'.repeat(64) });
  assert.equal(stale.status, 409);
  const confirmations = await Promise.all([1, 2].map(() => server.api(`/api/runs/${run.id}/confirm`, { candidateHash: run.candidateHash })));
  for (const { status, json } of confirmations) {
    assert.equal(status, 200);
    assert.equal(json.status, 'confirmed');
    assert.equal(json.events.filter(event => event.type === 'candidate.confirmed').length, 1);
  }
  assert.deepEqual(confirmations[0].json.confirmation, confirmations[1].json.confirmation);
  await server.close();

  const reopened = await setup(t, { dataDir: server.dataDir });
  try {
    const saved = await reopened.api(`/api/runs/${run.id}`);
    assert.equal(saved.json.status, 'confirmed');
    assert.equal(saved.json.candidateHash, run.candidateHash);
    const history = await reopened.api('/api/runs');
    assert.equal(history.json.runs[0].id, run.id);
    assert.equal(history.json.runs[0].status, 'confirmed');
  } finally {
    await reopened.close();
  }
});

test('the compound example records overlapping workers, task depth, compact and exact restore decisions', async t => {
  const server = await setup(t);
  const start = await server.api('/api/runs', { mode: 'demo', prompt: SAMPLES[1].prompt });
  assert.equal(start.status, 202);
  const run = await server.waitForTerminal(start.json.id);
  assert.equal(run.status, 'candidate', run.message);
  assert.ok(run.events.some(event => event.type === 'agent.started' && event.depth >= 2));
  const firstLevelStarts = run.events.filter(event => event.type === 'agent.started' && event.depth === 1);
  assert.ok(firstLevelStarts.length >= 2);
  const firstTerminal = run.events.find(event => event.type === 'agent.finished' && event.depth === 1);
  assert.ok(firstLevelStarts[1].seq < firstTerminal.seq);
  const compact = run.events.find(event => event.type === 'context.compacted' && event.data.trigger === 'model');
  assert.ok(compact.data.afterChars < compact.data.beforeChars);
  const restored = run.events.find(event => event.type === 'context.restored');
  assert.ok(restored.seq > compact.seq);
  assert.ok(restored.data.ids.every(id => compact.data.ids.includes(id)));
  assert.deepEqual(run.events.map(event => event.seq), run.events.map((_, index) => index + 1));
  assert.ok(run.events.every((event, index) => index === 0 || event.elapsedMs >= run.events[index - 1].elapsedMs));
  assert.equal(run.events.at(-1).type, 'run.finished');
  assert.ok(run.candidate.requirements.every(requirement => run.prompt.includes(requirement.quote)));
  const simultaneous = await server.api('/api/runs');
  assert.equal(simultaneous.json.runs[0].id, run.id);
});

test('API rejects unknown demo input, missing live configuration and invalid requests', async t => {
  const server = await setup(t);
  assert.equal((await server.api('/api/runs', { mode: 'demo', prompt: '自定义需求' })).status, 400);
  assert.equal((await server.api('/api/runs', { mode: 'live', prompt: '自定义需求' })).status, 503);
  assert.equal((await server.api('/api/runs', { mode: 'demo', prompt: '' })).status, 400);
  assert.equal((await server.api('/api/runs', { mode: 'other', prompt: SAMPLES[0].prompt })).status, 400);
  assert.equal((await server.api('/api/runs/invalid-id')).status, 404);
  const badOrigin = await fetch(`${server.base}/api/runs`, {
    method: 'POST', headers: { origin: 'http://unrelated.local', 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'demo', prompt: SAMPLES[0].prompt }),
  });
  assert.equal(badOrigin.status, 403);
  const malformed = await fetch(`${server.base}/api/runs`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await server.api('/api/runs')).json.runs.length, 0);
});

test('startup turns an unfinished run into an interrupted historical record', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'aisep-new-reopen-'));
  const id = 'ce8cc498-326f-4d7d-95b8-fea72f884cbc';
  const startedAt = '2026-12-08T10:00:00.000Z';
  const events = [
    { seq: 1, at: startedAt, type: 'run.started', elapsedMs: 0, data: {} },
    { seq: 2, at: startedAt, type: 'agent.started', agentId: 'agent-1', elapsedMs: 0, data: {} },
  ];
  await writeFile(join(dataDir, `${id}.json`), JSON.stringify({
    id, mode: 'demo', model: 'scenario', prompt: '原始需求', status: 'running', startedAt,
    events,
  }));
  const server = await setup(t, { dataDir });
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { json } = await server.api(`/api/runs/${id}`);
  assert.equal(json.status, 'interrupted');
  assert.deepEqual(json.events.slice(0, -1), events);
  assert.equal(json.events.at(-1).type, 'run.finished');
  assert.equal(json.events.at(-1).data.status, 'interrupted');
  assert.equal(json.events.at(-1).seq, 3);
});

test('history rejects a changed candidate and preserves the original record file', async t => {
  const server = await setup(t);
  const start = await server.api('/api/runs', { mode: 'demo', prompt: SAMPLES[0].prompt });
  const candidate = await server.waitForTerminal(start.json.id);
  const { json: run } = await server.api(`/api/runs/${candidate.id}/confirm`, { candidateHash: candidate.candidateHash });
  assert.equal(run.status, 'confirmed');
  await server.close();
  run.candidate.title = '修改了保存的候选';
  const path = join(server.dataDir, `${run.id}.json`);
  const changed = JSON.stringify(run);
  await writeFile(path, changed);
  const reopened = await setup(t, { dataDir: server.dataDir });
  try {
    assert.equal((await reopened.api(`/api/runs/${run.id}`)).status, 404);
    assert.equal((await reopened.api('/api/runs')).json.runs.length, 0);
    assert.equal(await readFile(path, 'utf8'), changed);
  } finally {
    await reopened.close();
  }
});

test('a closed server cannot write after a new instance owns its data directory', async t => {
  const original = await setup(t);
  const server = original.server;
  await original.close();
  const current = await setup(t, { dataDir: original.dataDir });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/runs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'demo', prompt: SAMPLES[0].prompt }),
    });
    assert.equal(response.status, 503);
    assert.equal((await current.api('/api/runs')).json.runs.length, 0);
  } finally {
    await original.close();
    await current.close();
  }
});

test('visible running events are on disk and a second writer cannot interrupt the run', async t => {
  const gate = Promise.withResolvers();
  const server = await setup(t, {
    env: { DEEPSEEK_API_KEY: 'test-only' },
    fetchImpl: async () => {
      await gate.promise;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        action: 'clarify', reason: '待明确操作角色。', questions: ['谁发起流程？'],
      }) } }] });
    },
  });
  const start = await server.api('/api/runs', { mode: 'live', prompt: '优化调拨。' });
  const route = `/api/runs/${start.json.id}`;
  const path = join(server.dataDir, `${start.json.id}.json`);
  try {
    const deadline = Date.now() + 4000;
    let current;
    do {
      const { json } = await server.api(route);
      current = json;
      if (current.events.some(event => event.type === 'model.started')) break;
      await delay(20);
    } while (Date.now() < deadline);
    assert.equal(current.status, 'running');
    assert.equal(current.events.at(-1).type, 'model.started');
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).events, current.events);
    await assert.rejects(createServer({ env: {}, dataDir: server.dataDir }), { code: 'AISEP_DATA_DIR_BUSY' });
    assert.equal(JSON.parse(await readFile(path, 'utf8')).status, 'running');
  } finally {
    gate.resolve();
    await server.waitForTerminal(start.json.id);
  }
});

test('the live API runs decisions and clarifies without substituting demo results', async t => {
  const modelRequests = [];
  const server = await setup(t, {
    env: { DEEPSEEK_API_KEY: 'test-only', AISEP_MODEL: 'test-model' },
    fetchImpl: async (_url, request) => {
      modelRequests.push(JSON.parse(request.body));
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        action: 'clarify', reason: '未提供仓库角色。', questions: ['由谁发起调拨申请？'],
      }) } }] });
    },
  });
  const prompt = '优化调拨。\n  ';
  const config = await server.api('/api/config');
  assert.equal(config.json.modes.find(mode => mode.id === 'live').model, 'test-model');
  const start = await server.api('/api/runs', { mode: 'live', prompt });
  assert.equal(start.status, 202);
  const run = await server.waitForTerminal(start.json.id);
  assert.equal(run.status, 'needs_clarification', run.message);
  assert.equal(run.mode, 'live');
  assert.equal(run.candidateHash, undefined);
  assert.deepEqual(run.questions, ['由谁发起调拨申请？']);
  assert.equal(modelRequests.length, 1);
  assert.equal(JSON.parse(modelRequests[0].messages[1].content).prompt, prompt);
  assert.equal((await server.api(`/api/runs/${run.id}/confirm`, { candidateHash: '0'.repeat(64) })).status, 409);
});
