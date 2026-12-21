// Run separately from the suites. Only the returned data is asserted, never latency.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKernelHttp } from '../http.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { actors, contract, fixture, seed } from './l2-data.mjs';
import { rowHashes } from './database.mjs';
import { now } from './example.mjs';

const count = Number(process.argv[2] ?? 1000);
assert.ok(Number.isSafeInteger(count) && count > 0 && count % 5 === 0, 'Expected a positive multiple of five');
const published = count * 0.8;
const dir = mkdtempSync(join(tmpdir(), 'rdl-k-observe-'));
const filename = join(dir, 'l2.sqlite');

async function observe(scope, actor, caps, feed) {
  const start = performance.now();
  const capabilities = await caps();
  const queried = performance.now();
  const result = await feed();
  const end = performance.now();
  const ids = capabilities.commands.find(c => c.id === 'approve')?.ids ?? [];
  assert.deepEqual(ids, actor.id === 't' ? Array.from({ length: count - published }, (_, i) => i + published + 1) : []);
  assert.deepEqual(capabilities.commands.find(c => c.id === 'remove').ids, []);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.rows.map(r => r._id), Array.from({ length: actor.id === 't' ? count : published }, (_, i) => i + 1));
  console.log(JSON.stringify({ scope, actor: actor.id, rows: result.rows.length, approvable: ids.length,
    capsMs: +(queried - start).toFixed(3), feedMs: +(end - queried).toFixed(3) }));
}

try {
  seed(filename, count);
  const before = rowHashes(filename);
  assert.equal(before.message.length, count);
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
  console.log(`All ${count} row hashes unchanged.`);
} finally { rmSync(dir, { recursive: true, force: true }); }
