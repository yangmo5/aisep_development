import assert from 'node:assert/strict';
import { tempFile, rowHashes } from './database.mjs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { example, alice, bob, now } from './example.mjs';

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

test('caps checks access and guard only, while submit still enforces postconditions', t => {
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
  assert.equal(caps.commands[0].availability, 'needs-input');
  assert.deepEqual(caps.commands.find(x => x.id === 'change').ids, [1, 4]);
  assert.deepEqual(k.caps(alice, { ids: [4, 4, 3, 2, 99] }).commands[1].ids, [4]);
  assert.deepEqual(k.caps(alice, { ids: [] }).commands[1].ids, []);
  assert.equal(k.command('change', alice, { id: 4 }).code, 'ENSURES');
  assert.deepEqual(caps.queries.map(q => q.id), ['own']);
  assert.deepEqual(caps.commands[0].input, c.commands[0].input);
  caps.commands[0].input[0].type = 'text';
  assert.deepEqual(rowHashes(filename), before);
  assert.equal(k.command('create', alice, { qty: 1 }).id, 5);
});

test('an indirect SQL update outside modifies rolls back even when the direct effect is valid', t => {
  const filename = tempFile(t), c = twoTables();
  c.commands[1].effects.shift();
  c.commands[1].modifies = ['item.qty'];
  using k = openKernel(c, { filename, now });
  k.command('create', alice, { qty: 1 });
  using other = new DatabaseSync(filename);
  other.exec('CREATE TRIGGER extra AFTER UPDATE OF qty ON item BEGIN UPDATE history SET value=99; END');
  const before = rowHashes(filename);
  assert.deepEqual(k.command('change', alice, change), { status: 'denied', code: 'MODIFIES', ruleId: 'change' });
  assert.deepEqual(rowHashes(filename), before);
});

test('the SQL write boundary precedes range checks and validation checks all resulting rows', t => {
  const filename = tempFile(t), c = example();
  c.commands[1].modifies = [];
  using k = openKernel(c, { filename, now });
  k.command('create', alice, { qty: 1 });
  const before = rowHashes(filename);
  assert.equal(k.command('change', alice, { id: 1, delta: 20 }).code, 'MODIFIES');
  assert.deepEqual(rowHashes(filename), before);
});

test('references are checked on writes and preventing a dangling reference also undoes a delete', () => {
  const c = example();
  c.entities.push({ id: 'link', fields: [{ id: 'parent', type: 'ref(item)', required: true }] });
  c.commands.push({ ...c.commands[0], id: 'link', modifies: ['link.parent'],
    effects: [{ op: 'insert', entity: 'link', set: { parent: ['input', 'qty'] } }] });
  c.commands.push({ ...c.commands[1], id: 'drop', modifies: ['item.qty', 'item.active'],
    effects: [{ op: 'delete', entity: 'item' }], ensures: [] });
  using k = openKernel(c, { now });
  assert.equal(k.command('link', alice, { qty: 1 }).code, 'TYPE');
  assert.equal(k.command('create', alice, { qty: 1 }).id, 1);
  assert.equal(k.command('link', alice, { qty: 1 }).id, 1);
  assert.equal(k.command('drop', alice, change).code, 'TYPE');
  assert.equal(k.query('own', alice).rows.length, 1);
});

test('an evaluation error cannot leave an earlier effect behind or fall back to another implementation', t => {
  const filename = tempFile(t), c = twoTables();
  c.commands[1].effects[1].set.qty = ['div', 1, 0];
  c.queries.push({ ...c.queries[0], id: 'external', impl: { extern: 'later' } });
  using k = openKernel(c, { filename, now });
  k.command('create', alice, { qty: 1 });
  const before = rowHashes(filename);
  assert.deepEqual(k.command('change', alice, change), { status: 'error', code: 'EXPRESSION', ruleId: 'change' });
  assert.equal(k.query('external', alice).code, 'EXTERN');
  assert.deepEqual(rowHashes(filename), before);
});

test('incompatible stored layouts stop without replacing or emptying the original tables', t => {
  const filename = tempFile(t), c = example();
  {
    using k = openKernel(c, { filename, now });
    k.command('create', alice, { qty: 1 });
  }
  const before = rowHashes(filename);
  c.entities[0].fields.push({ id: 'other', type: 'integer' });
  assert.throws(() => openKernel(c, { filename }), /Migration/);
  assert.deepEqual(rowHashes(filename), before);
});

test('a side effect cannot transfer ownership while only a quantity change is authorized', t => {
  const filename = tempFile(t);
  using k = openKernel(example(), { filename, now });
  k.command('create', alice, { qty: 1 });
  using other = new DatabaseSync(filename);
  other.exec("CREATE TRIGGER extra AFTER UPDATE OF qty ON item BEGIN UPDATE item SET _createdBy='b' WHERE _id=NEW._id; END");
  const before = rowHashes(filename);
  assert.deepEqual(k.command('change', alice, change), { status: 'denied', code: 'MODIFIES', ruleId: 'change' });
  assert.deepEqual(rowHashes(filename), before);
  assert.equal(k.query('own', alice).rows[0].qty, 1);
  assert.deepEqual(k.query('own', bob).rows, []);
});

test('caps reads one snapshot in one read transaction and uses a single clock for every rule', t => {
  let ticks = 0;
  const c = example();
  c.queries[0].limit = 1;
  c.commands[0].input[0].default = 11;
  c.commands[1].input[1].default = 1;
  using k = openKernel(c, { now: () => { ticks++; return now; } });
  for (const qty of [1, 2, 3]) k.command('create', alice, { qty });
  ticks = 0;
  const reads = t.mock.method(DatabaseSync.prototype, 'prepare');
  const transactions = t.mock.method(DatabaseSync.prototype, 'exec');
  const caps = k.caps(alice);
  assert.equal(reads.mock.calls.filter(c => c.arguments[0].includes('SELECT * FROM "item"')).length, 1);
  assert.deepEqual(transactions.mock.calls.map(c => c.arguments[0]), ['BEGIN', 'COMMIT']);
  assert.equal(ticks, 1);
  assert.equal(caps.commands[0].availability, 'available');
  assert.deepEqual(caps.commands[1].ids, [1, 2, 3]);
  assert.equal(k.command('create', alice).code, 'INVARIANT');
});

test('readOnly openKernel reads without BEGIN IMMEDIATE write lock and rejects writes', t => {
  const filename = tempFile(t), c = example();
  {
    using writer = openKernel(c, { filename, now });
    assert.equal(writer.command('create', alice, { qty: 3 }).status, 'ok');
  }
  const execs = t.mock.method(DatabaseSync.prototype, 'exec');
  using reader = openKernel(c, { filename, now, readOnly: true });
  assert.equal(execs.mock.calls.some(call => String(call.arguments[0]).includes('BEGIN IMMEDIATE')), false);
  assert.equal(execs.mock.calls.some(call => String(call.arguments[0]).includes('CREATE TEMP')), false);
  assert.equal(reader.query('own', alice).rows[0].qty, 3);
  assert.equal(reader.caps(alice).queries[0].id, 'own');
  assert.equal(reader.command('create', alice, { qty: 1 }).status, 'error');
});

test('compileContract rejects case-insensitive duplicate roles and row access in delete ensures', () => {
  const dup = example();
  dup.roles.push('Member');
  assert.throws(() => openKernel(dup, { now }), { code: 'CONTRACT', path: 'roles' });

  const del = example();
  del.commands.push({
    ...del.commands[1], id: 'remove', modifies: ['item.qty', 'item.active'],
    effects: [{ op: 'delete', entity: 'item' }],
    ensures: [['eq', ['row', 'qty'], 1]],
  });
  assert.throws(() => openKernel(del, { now }), { code: 'EXPRESSION', path: 'remove.ensures[0]' });
});

test('visibleTarget isolates per-query EXPRESSION errors when another authorized query matches', () => {
  const c = example();
  c.queries.unshift({
    ...c.queries[0], id: 'byAttr',
    where: ['eq', ['row', 'qty'], ['actor.attr', 'quota']],
  });
  using k = openKernel(c, { now });
  assert.equal(k.command('create', alice, { qty: 2 }).status, 'ok');
  // alice has no attrs.quota (byAttr throws EXPRESSION), but own query authorizes row 1
  assert.equal(k.command('change', alice, { id: 1, delta: 1 }).status, 'ok');
  assert.deepEqual(k.caps(alice).commands.find(cmd => cmd.id === 'change').ids, [1]);
  // bob is not authorized by own either, so byAttr's EXPRESSION error still surfaces
  assert.equal(k.command('change', bob, { id: 1, delta: 1 }).code, 'EXPRESSION');
});
