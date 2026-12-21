import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { actors, contract, seed } from './l2-data.mjs';

test('L2 caps takes less than 200 ms on 1,000 rows', t => {
  const filename = tempFile(t);
  seed(filename, 1000);
  using k = openKernel(contract, { filename });
  const start = performance.now();
  const results = k.caps(actors[1]);
  const ms = performance.now() - start;
  assert.deepEqual(results.commands.find(c => c.id === 'approve').ids, Array.from({ length: 200 }, (_, i) => i + 801));
  assert.ok(ms < 200, `caps took ${ms.toFixed(3)} ms`);
});
