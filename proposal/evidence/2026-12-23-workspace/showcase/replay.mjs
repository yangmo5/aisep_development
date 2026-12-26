import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempDisposableSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from '../../../../code/agent-v1/server/index.mjs';
import { archive, evidence, hash, oldKernel, read, slot } from './paths.mjs';
import { modelReplay } from './model-replay.mjs';

const runs = {
  threshold: { key:'threshold', requestId:'expense-live-future' },
  'note-first': { key:'noteFirst', requestId:'expense-live-note' },
  note: { key:'note', requestId:'expense-live-correction' },
};

async function replay(name) {
  const { key, requestId } = runs[name];
  const fixture = archive(key);
  const { client, calls } = modelReplay(key, fixture);
  using directory = mkdtempDisposableSync(join(slot, 'replay-'));
  const app = createApp({ dataRoot:directory.path, loadEnv:false, env:{}, newTrialBackend:'kernel', modelClient:client });
  try {
    await app.listen();
    const api = async (route, body) => {
      const response = await fetch(app.baseUrl + route, body === undefined ? undefined : {
        method:'POST', headers:{ 'content-type':'application/json' }, body:JSON.stringify(body),
      });
      return { http:response.status, data:await response.json() };
    };
    const created = await api('/api/projects', { title:'隔离归档回放' });
    assert.equal(created.http, 200);
    const { id } = created.data.project;
    const destination = join(app.store.projectDir(id), 'kernel');
    mkdirSync(destination);
    const original = ['working.sqlite', 'conversation.json'].map(file => {
      const source = join(oldKernel, file);
      const digest = hash(source);
      if (file === 'working.sqlite') assert.ok(!existsSync(source + '-wal'));
      const copy = join(destination, file);
      copyFileSync(source, copy);
      assert.equal(hash(copy), digest);
      return { source, digest, copy };
    });
    const route = '/api/projects/' + id + '/requirement-space';
    const bench = async () => (await api(route + '/workbench')).data.kernel;
    const before = await bench();
    assert.equal(before.current.number, 1);
    assert.equal(before.preview, undefined);
    const priorTurns = read(original[1].copy).turns;
    const response = await api(route + '/conversation', {
      requestId, text:fixture.text, session:before.session, base:before.working,
    });
    const after = await bench();
    assert.deepEqual(after.working, before.working);
    assert.deepEqual(read(original[1].copy).turns.slice(0, priorTurns.length), priorTurns);
    for (const { source, digest } of original) assert.equal(hash(source), digest);
    assert.equal(hash(original[0].copy), original[0].digest);
    if (key === 'noteFirst') {
      assert.equal(response.http, 409);
      assert.equal(response.data.error, 'UNVERIFIED_CHANGE');
      assert.equal(after.preview, undefined);
      assert.ok(calls.includes('synthetic empty sample correction'));
      return { name, http:response.http, error:response.data.error, calls };
    }
    assert.equal(response.http, 200, response.data.error);
    assert.deepEqual(calls, ['archived first contract', 'archived independent expectations', 'archived page edits']);
    assert.equal(after.preview.request, requestId);
    assert.equal(after.preview.preservedRows, 3);
    const recorded = read(join(evidence, key + '-page.json'));
    assert.deepEqual(after.preview.contract, JSON.parse(fixture.contractOutput).contract);
    const { aligned, passed, total } = after.preview.verification;
    assert.equal(aligned, true);
    assert.deepEqual([passed, total], [recorded.combined.passed, recorded.combined.total]);
    const status = await api(route + '/kernel?' + new URLSearchParams({view:'sources', requestId}));
    assert.equal(status.http, 200, status.data.error);
    const { hash:contractHash, pageHash } = status.data.revision;
    assert.equal(contractHash, recorded.contractHash);
    assert.equal(pageHash, recorded.pageHash);
    return { name, http:response.http, contractHash, pageHash, passed, calls };
  } finally {
    await app.close();
  }
}

const selected = process.argv.slice(2);
for (const name of selected) assert.ok(Object.hasOwn(runs, name), 'Unknown offline replay: ' + name);
const results = [];
for (const name of selected.length ? selected : Object.keys(runs)) results.push(await replay(name));
console.log(JSON.stringify({ mode:'isolated archive replay', modelTransportCalls:0, results }, null, 2));
