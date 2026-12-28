import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { bind } from '../ladder/bind.mjs';
import { verify } from '../ladder/checks.mjs';
import { levels } from './ladder-simulation.mjs';
import { tempFile } from './database.mjs';

// Replay the actual split visibility contract in a fresh database, never the evidence database.
const archive = new URL('../../../proposal/evidence/2026-12-21-U1/live/run-2/L2/', import.meta.url);
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const { query: main, ...original } = read(new URL('bindings.json', archive));
const queue = { id: 'pendingForReview', field: 'content' };
const contract = () => read(new URL('contract.json', archive));
async function run(t, spec, response, level = levels[2]) {
  const dir = dirname(tempFile(t));
  const binding = await bind({ level, contract: spec, decisions: [], controls: [original.button],
    ask: async () => JSON.stringify({ ...original, ...response }) });
  const result = verify({ dir, level, binding, contract: spec });
  return { ...result, checks: read(join(dir, 'checks.json')) };
}

test('U1 run 2 L2 only passes #8 with both reads, in either order, without changing the contract', async t => {
  const old = await run(t, contract(), { query: main });
  assert.equal(old.passed, 16);
  assert.equal(old.checks[7].passed, false);
  for (const queries of [[main, queue], [queue, main]]) {
    const result = await run(t, contract(), { queries });
    assert.equal(result.passed, 17);
    assert.deepEqual(result.checks[7].actual.map(row => row.id), [1, 2, 3]);
  }
});

test('lists and details de-duplicate overlapping rows, including a detail visible only in the second read', async t => {
  const extra = [{ by: 't', list: '留言', expect: ['public'] }, { by: 't', detail: 'public', visible: true }];
  const checks = [...levels[2].checks];
  checks.splice(1, 0, ...extra);
  checks.push({ by: 't', detail: 'field', visible: true });
  const result = await run(t, contract(), { queries: [main, queue] }, { ...levels[2], checks });
  assert.equal(result.passed, 20);
});

test('outside accepts ROLE and empty results only, and checks every query for leaked lists and details', async t => {
  const roles = { ...original.roles, x: 'visitor' };
  const checks = [...levels[2].checks, { by: 'x', list: '留言', expect: [], outside: true },
    { by: 'x', detail: 'field', visible: false, outside: true }];
  for (const where of [undefined, false, true]) {
    const spec = contract();
    const queries = [main, queue];
    if (where !== undefined) {
      spec.queries.push({ ...spec.queries[0], id: 'extra', roles: ['visitor'], where });
      queries.push({ ...main, id: 'extra' });
    }
    const result = await run(t, spec, { queries, roles }, { ...levels[2], actors: { ...levels[2].actors, x: '访客' }, checks });
    assert.deepEqual(result.checks.slice(-2).map(r => r.passed), [!where, !where]);
  }
});

test('binding requires a usable read for each insider and a projected id and text on the same entity', async t => {
  const spec = contract();
  spec.entities.push({ ...spec.entities[0], id: 'other' });
  spec.queries.push({ ...spec.queries[0], id: 'cross', entity: 'other' },
    { ...spec.queries[0], id: 'noId', fields: ['content'] }, { ...spec.queries[0], id: 'noText', fields: ['_id'] });
  for (const queries of [[], [queue], [main, null], [main, { ...queue, field: 'status' }],
    ...['unknown', 'noId', 'noText', 'cross'].map(id => [main, { ...main, id }])]) {
    await assert.rejects(run(t, spec, { queries }), { code: 'BINDING_INVALID' });
  }
});

test('a failing subquery other than ROLE cannot be hidden by a successful read', async t => {
  const spec = contract();
  spec.queries.push({ ...spec.queries[0], id: 'needsInput', input: [{ id: 'n', type: 'integer', required: true }] });
  const result = await run(t, spec, { queries: [main, queue, { ...main, id: 'needsInput' }] });
  assert.equal(result.checks[7].passed, false);
  assert.equal(result.checks[7].actual.code, 'TYPE');
});
