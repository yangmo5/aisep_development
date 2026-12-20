import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice, bob, now } from './example.mjs';

export function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rdl-k-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'test.sqlite');
}

// A different SQLite connection reads every business table, including hidden rows and system columns.
function rowHashes(filename) {
  using db = new DatabaseSync(filename, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_*' AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
  return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY _id`).all()
    .map(row => [row._id, createHash('sha256').update(JSON.stringify(row)).digest('hex')])]));
}

function twoTables() {
  const c = example();
  c.entities.push({ id: 'history', fields: [{ id: 'value', type: 'integer', required: true }] });
  const save = { op: 'insert', entity: 'history', set: { value: 1 } };
  for (const command of c.commands) {
    command.effects.unshift(save);
    command.modifies.push('history.value');
  }
  return c;
}
const viewer = { id: 'x', roles: ['viewer'] };
const change = { id: 1, delta: 2 };
for (const [code, actor, input, ruleId = 'change'] of [
  ['ROLE', viewer, change], ['TARGET', bob, change], ['GUARD', alice, { id: 1, delta: 0 }],
  ['MODIFIES', alice, change], ['INVARIANT', alice, { id: 1, delta: 10 }, 'bound'],
  ['ENSURES', alice, { id: 1, delta: 8 }], ['TYPE', alice, { id: 1, delta: 20 }],
]) {
  test(`${code} rejects the intended rule and preserves every row hash across two tables`, t => {
    const filename = tempFile(t), c = twoTables();
    if (code === 'MODIFIES') c.commands[1].modifies = ['history.value'];
    using k = openKernel(c, { filename, now });
    assert.deepEqual(k.command('create', alice, { qty: 1 }), { status: 'ok', id: 1 });
    assert.deepEqual(k.command('create', bob, { qty: 4 }), { status: 'ok', id: 2 });
    const before = rowHashes(filename);
    assert.deepEqual(Object.keys(before), ['history', 'item']);
    assert.equal(before.item.length, 2);
    assert.equal(before.history.length, 2);
    assert.deepEqual(k.command('change', actor, input), { status: code === 'TYPE' ? 'invalid' : 'denied', code, ruleId });
    assert.deepEqual(rowHashes(filename), before);
    assert.equal(k.command('create', alice, { qty: 3 }).id, 3);
    assert.equal(rowHashes(filename).history[2][0], 3);
  });
}

test('SQLite stores real typed rows, durable identity, revisions, metadata and actor-scoped idempotency', t => {
  const filename = tempFile(t), c = example();
  const retry = { idempotencyKey: 'one' };
  {
    using k = openKernel(c, { filename, now });
    assert.deepEqual(k.command('create', alice, { qty: 1 }, retry), { status: 'ok', id: 1 });
    assert.deepEqual(k.command('change', alice, change), { status: 'ok', id: 1 });
    assert.deepEqual(k.command('create', bob, { qty: 2 }, retry), { status: 'ok', id: 2 });
  }
  using k = openKernel(c, { filename, now });
  const before = rowHashes(filename);
  assert.deepEqual(k.command('create', alice, { qty: 1 }, retry), { status: 'ok', id: 1 });
  assert.equal(k.command('create', alice, { qty: 2 }, retry).code, 'IDEMPOTENCY');
  assert.deepEqual(k.query('own', alice), { status: 'ok', rows: [
    { _id: 1, _rev: 2, _createdAt: now, _createdBy: 'a', qty: 3, active: true },
  ] });
  assert.deepEqual(rowHashes(filename), before);
  using db = new DatabaseSync(filename, { readOnly: true });
  const meta = db.prepare('SELECT version, hash FROM _meta').get();
  assert.equal(meta.version, 'rdl-k/1');
  assert.match(meta.hash, /^[0-9a-f]{64}$/);
  assert.equal(db.prepare('SELECT SUM(qty) AS n FROM item').get().n, 5);
});

test('input precedes role and target checks, and a failed request never consumes the key', () => {
  using k = openKernel(example(), { now });
  const retry = { idempotencyKey: 'retry' };
  for (const input of [{}, { qty: '3' }, { qty: 2, _createdBy: 'other' }, null]) {
    assert.deepEqual(k.command('create', viewer, input), { status: 'invalid', code: 'TYPE', ruleId: 'create' });
  }
  assert.equal(k.command('create', alice, { qty: 12 }, retry).code, 'INVARIANT');
  assert.deepEqual(k.command('create', alice, { qty: 3 }, retry), { status: 'ok', id: 1 });
  assert.equal(k.command('change', alice, { id: 99, delta: 0 }).code, 'TARGET');
  assert.equal(k.query('own', viewer).code, 'ROLE');
  assert.equal(k.query('own', alice, { _id: 1 }).code, 'TYPE');
});

test('a detail adds the ID predicate before limit and still respects roles, filters and field projection', () => {
  const c = example();
  c.queries[0].fields = ['_id', 'qty'];
  c.queries[0].order = [{ field: 'qty', direction: 'desc' }];
  c.queries[0].limit = 1;
  c.queries[0].input = [{ id: 'lower', type: 'integer', default: 0 }];
  c.queries[0].where = ['and', c.queries[0].where, ['gte', ['row', 'qty'], ['input', 'lower']]];
  using k = openKernel(c, { now });
  for (const [a, qty] of [[alice, 1], [bob, 6], [alice, 4]]) assert.equal(k.command('create', a, { qty }).status, 'ok');
  assert.deepEqual(k.query('own', alice).rows, [{ _id: 3, qty: 4 }]);
  assert.deepEqual(k.query('own', alice, {}, { id: 1 }).rows, [{ _id: 1, qty: 1 }]);
  for (const id of [2, 88]) assert.deepEqual(k.query('own', alice, {}, { id }), { status: 'ok', rows: [] });
  assert.deepEqual(k.query('own', alice, { lower: 2 }, { id: 1 }).rows, []);
  assert.equal(k.query('own', alice, {}, { id: '1' }).code, 'TYPE');
});

test('caps omits unauthorized operations and computes allowed IDs without committing probes', t => {
  const c = example(), filename = tempFile(t);
  const op = c.commands[1];
  op.input.pop();
  op.guard = ['lt', ['row', 'qty'], 10];
  op.effects[0].set.qty = ['add', ['row', 'qty'], 1];
  using k = openKernel(c, { filename, now });
  for (const [a, qty] of [[alice, 1], [bob, 2], [alice, 10], [alice, 8]]) k.command('create', a, { qty });
  const before = rowHashes(filename);
  assert.deepEqual(k.caps(viewer), { commands: [], queries: [] });
  const caps = k.caps(alice);
  assert.deepEqual(caps.commands.find(x => x.id === 'change').ids, [1]);
  assert.deepEqual(caps.queries.map(q => q.id), ['own']);
  assert.deepEqual(caps.commands[0].input, c.commands[0].input);
  caps.commands[0].input[0].type = 'text';
  assert.deepEqual(rowHashes(filename), before);
  assert.equal(k.command('create', alice, { qty: 1 }).id, 5);
});
