// Run separately from the suites. Only the returned data is asserted, never latency.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { openStorage } from '../runtime/storage.mjs';
import { rowHashes } from './database.mjs';
import { now } from './example.mjs';

const fixture = new URL('./fixtures/board/', import.meta.url);
const contract = JSON.parse(readFileSync(new URL('L2.json', fixture), 'utf8'));
const actors = [{ id: 'b', roles: ['student'] }, { id: 't', roles: ['teacher'] }];
const dir = mkdtempSync(join(tmpdir(), 'rdl-k-observe-'));
const filename = join(dir, 'l2.sqlite');

function seed() {
  const store = openStorage(contract, filename);
  try {
    store.transaction(() => {
      for (let id = 1; id <= 1000; id++) {
        const published = id <= 800;
        store.write('insert', 'message', undefined, {
          _id: id, _rev: published ? 2 : 1, _createdBy: 'a', _createdAt: now,
          body: `留言 ${id}`, status: published ? 'published' : 'pending',
        });
      }
    }, { write: true });
  } finally { store.close(); }
}

async function observe(scope, actor, caps, feed) {
  const start = performance.now();
  const capabilities = await caps();
  const queried = performance.now();
  const result = await feed();
  const end = performance.now();
  const ids = capabilities.commands.find(c => c.id === 'approve')?.ids ?? [];
  assert.deepEqual(ids, actor.id === 't' ? Array.from({ length: 200 }, (_, i) => i + 801) : []);
  assert.deepEqual(capabilities.commands.find(c => c.id === 'remove').ids, []);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows.map(r => r._id), Array.from({ length: actor.id === 't' ? 1000 : 800 }, (_, i) => i + 1));
  console.log(JSON.stringify({ scope, actor: actor.id, rows: result.rows.length, approvable: ids.length,
    capsMs: +(queried - start).toFixed(3), feedMs: +(end - queried).toFixed(3) }));
}

try {
  seed();
  const before = rowHashes(filename);
  assert.equal(before.message.length, 1000);
  {
    using k = openKernel(contract, { filename, now });
    for (let i = 0; i < 3; i++) {
      for (const a of actors) await observe('kernel', a, () => k.caps(a), () => k.query('feed', a));
    }
  }
  const app = createKernelHttp({ contract, filename, now, actors, uiFile: new URL('ui/index.html', fixture) });
  try {
    await app.listen();
    for (const a of actors) {
      const headers = { Cookie: app.sessionCookie(a) };
      const get = async path => (await fetch(app.url() + path, { headers })).json();
      await observe('http', a, () => get('/api/caps'), () => get('/api/q/feed'));
    }
  } finally { await app.close(); }
  assert.deepEqual(rowHashes(filename), before);
  console.log('All 1000 row hashes unchanged.');
} finally { rmSync(dir, { recursive: true, force: true }); }
