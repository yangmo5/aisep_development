import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { openKernel } from '../runtime/runtime.mjs';
import { replay } from '../runtime/replay.mjs';
import { tempFile, rowHashes } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';
import { ranking } from './fixtures/board/ranking.mjs';

const externDir = new URL('./fixtures/board/extern/', import.meta.url);
const reader = { id: 'b', roles: ['student'] };
const author = { id: 'a', roles: ['student'] };
const opts = t => {
  const filename = tempFile(t);
  return { filename, externDir: dirname(filename), now };
};
function install(options, name, body) {
  writeFileSync(join(options.externDir, `${name}.mjs`), `export default function (ctx) { ${body} }`);
}
function external(op, name) {
  delete op.effects;
  op.impl = { extern: name };
}

test('heat replay returns the complete visible permutation, pinned first, without exposing pending details', () => {
  const c = ranking();
  const report = replay(c, c.scenarios, { now, externDir });
  for (const step of report.scenarios[0].steps) assert.deepEqual(step.actual, step.expected);
  assert.equal(report.passed, true);
  using k = openKernel(c, { now, externDir, scenarioId: 'heat' });
  assert.deepEqual(k.query('feed', author).rows.map(r => r._id), [4, 2, 3, 1]);
  assert.equal(k.query('feed', { id: 'c', roles: ['outside'] }).code, 'ROLE');
});

test('a different algorithm can return projected rows or a subset, and detail cannot restore a filtered row', t => {
  const options = opts(t);
  install(options, 'heat', `return ctx.queries.feed.filter(r => r._id !== 3).sort((a,b) => b.pinned - a.pinned);`);
  using k = openKernel(ranking(), { externDir: options.externDir, now, scenarioId: 'heat' });
  assert.deepEqual(k.query('feed', reader).rows.map(r => r._id), [2, 1]);
  assert.deepEqual(k.query('feed', reader, {}, { id: 3 }).rows, []);
  assert.deepEqual(k.caps(reader).queries.map(q => q.id), ['feed']);
});

for (const [reason, body] of [
  ['hidden pending id', 'return [1, 2]'], ['duplicate', 'return [1, 1]'],
  ['extra field', 'return [{...ctx.queries.feed[0], _createdBy: "a"}]'],
  ['changed body', 'return [{...ctx.queries.feed[0], body: "altered"}]'],
  ['mixed rows and ids', 'return [1, ctx.queries.feed[0]]'],
  ['not a list', 'return {rows: []}'],
]) {
  test(`query rejects ${reason} and preserves public and pending row hashes`, t => {
    const options = opts(t), c = ranking();
    install(options, 'heat', `if (ctx.actor.id === 't') return ctx.queries.feed; ${body}`);
    using k = openKernel(c, options);
    const moderator = { id: 't', roles: ['teacher'] };
    assert.equal(k.command('post', author, { body: '周五班会' }).id, 1);
    assert.equal(k.command('approve', moderator, { id: 1 }).status, 'ok');
    assert.equal(k.command('post', author, { body: '操场见' }).id, 2);
    assert.equal(k.command('post', author, { body: '公开对照' }).id, 3);
    assert.equal(k.command('approve', moderator, { id: 3 }).status, 'ok');
    const before = rowHashes(options.filename);
    assert.equal(before.message.length, 3);
    assert.deepEqual(k.query('feed', reader), { status: 'denied', code: 'EXTERN_RESULT', ruleId: 'feed' });
    assert.deepEqual(rowHashes(options.filename), before);
    assert.equal(k.command('post', author, { body: '图书馆见' }).id, 4);
  });
}

test('declared order constrains the ranking without imposing an algorithm within ties', t => {
  const options = opts(t);
  install(options, 'heat', 'return [1, 2, 3]');
  using k = openKernel(ranking(), { now, externDir: options.externDir, scenarioId: 'heat' });
  assert.deepEqual(k.query('feed', reader), { status: 'denied', code: 'EXTERN_RESULT', ruleId: 'feed' });
});

const patch = set => `return {op:'update', entity:'item', id:ctx.input.id, set:${set}}`;
const change = { id: 1, delta: 2 };
for (const [reason, body, code, status = 'denied', ruleId = 'change'] of [
  ['undeclared field', patch('{active:false}'), 'MODIFIES'],
  ['timeout', 'while (true) {}', 'EXTERN_TIMEOUT', 'error'],
  ['exception', 'throw new Error("private detail")', 'EXTERN_THROW', 'error'],
  ['invalid patch structure', 'return [{op:"delete", entity:"item", id:1}]', 'EXTERN_RESULT'],
  ['wrong target', 'return {op:"update", entity:"item", id:2, set:{qty:1}}', 'EXTERN_RESULT'],
  ['system field', patch('{_createdBy:"b"}'), 'EXTERN_RESULT'],
  ['unknown column', patch('{missing:1}'), 'EXTERN_RESULT'],
  ['non-data value', patch('{qty:2, active:undefined}'), 'EXTERN_RESULT'],
  ['extra property', 'return {op:"delete", entity:"item", id:1, extra:true}', 'EXTERN_RESULT'],
  ['wrong type', patch('{qty:"6"}'), 'TYPE', 'invalid'],
  ['postcondition', patch('{qty:9}'), 'ENSURES'],
  ['invariant', patch('{qty:11}'), 'INVARIANT', 'denied', 'bound'],
]) {
  test(`command rejects ${reason}, rolls back every row and releases the transaction`, t => {
    const options = opts(t), c = example();
    external(c.commands[1], 'adjust');
    install(options, 'adjust', body);
    using k = openKernel(c, options);
    assert.equal(k.command('create', alice, { qty: 1 }).id, 1);
    assert.equal(k.command('create', bob, { qty: 3 }).id, 2);
    const before = rowHashes(options.filename);
    assert.deepEqual(k.command('change', alice, change), { status, code, ruleId });
    assert.deepEqual(rowHashes(options.filename), before);
    assert.equal(k.command('create', alice, { qty: 4 }).id, 3);
  });
}

test('extern receives only projected related data and runs after input, role, target and guard checks', t => {
  const options = opts(t), c = example();
  c.queries[0].fields = ['_id', 'qty'];
  c.queries.push({ ...c.queries[0], id: 'restricted', roles: ['viewer'], where: true });
  external(c.commands[1], 'adjust');
  install(options, 'adjust', `
    const {input, actor, queries, now} = ctx;
    if (Object.keys(ctx).sort().join() !== 'actor,input,now,queries' || actor.id !== 'a' || now !== '${now}' ||
        Object.keys(queries).join() !== 'own' || queries.own.length !== 1 || Object.keys(queries.own[0]).sort().join() !== '_id,qty' ||
        typeof require !== 'undefined' || typeof process !== 'undefined' || typeof fetch !== 'undefined' ||
        typeof fs !== 'undefined' || typeof net !== 'undefined') throw Error();
    return {op:'update', entity:'item', id:input.id, set:{qty:queries.own[0].qty + input.delta * 2}};
  `);
  using k = openKernel(c, options);
  k.command('create', alice, { qty: 1 });
  k.command('create', bob, { qty: 3 });
  const before = rowHashes(options.filename);
  assert.equal(k.command('change', alice, {}).code, 'TYPE');
  assert.equal(k.command('change', { id: 'x', roles: ['viewer'] }, change).code, 'ROLE');
  assert.equal(k.command('change', bob, change).code, 'TARGET');
  assert.equal(k.command('change', alice, { id: 1, delta: 0 }).code, 'GUARD');
  assert.deepEqual(rowHashes(options.filename), before);
  const retry = { idempotencyKey: 'same' };
  for (let i = 0; i < 2; i++) assert.deepEqual(k.command('change', alice, change, retry), { status: 'ok', id: 1 });
  assert.deepEqual(k.query('own', alice).rows, [{ _id: 1, qty: 5 }]);
});

test('extern insert and delete preserve defaults, ownership and guard-level capabilities', t => {
  const options = opts(t), c = example();
  external(c.commands[0], 'create');
  install(options, 'create', `return {op:'insert', entity:'item', set:{qty:ctx.input.qty}}`);
  const drop = c.commands[1];
  external(drop, 'drop');
  Object.assign(drop, { input: drop.input.slice(0, 1), guard: true, modifies: c.commands[0].modifies, ensures: [] });
  install(options, 'drop', `return {op:'delete', entity:'item', id:ctx.input.id}`);
  using k = openKernel(c, options);
  assert.equal(k.command('create', alice, { qty: 1 }).id, 1);
  assert.equal(k.command('create', bob, { qty: 2 }).id, 2);
  assert.equal(k.query('own', alice).rows[0].active, true);
  const before = rowHashes(options.filename);
  assert.deepEqual(k.caps(alice).commands[1].ids, [1]);
  assert.deepEqual(rowHashes(options.filename), before);
  assert.deepEqual(k.command('change', alice, { id: 1 }), { status: 'ok', id: 1 });
  assert.deepEqual(k.query('own', alice).rows, []);
});

test('an insert patch must satisfy the same typed row postcondition as a native insert', t => {
  const options = opts(t), c = example();
  const create = c.commands[0];
  create.ensures = [['eq', ['row', 'qty'], ['input', 'qty']]];
  external(create, 'create');
  install(options, 'create', `return {op:'insert', entity:'item', set:{qty:2}}`);
  using k = openKernel(c, options);
  const before = rowHashes(options.filename);
  assert.deepEqual(k.command('create', alice, { qty: 1 }), { status: 'denied', code: 'ENSURES', ruleId: 'create' });
  assert.deepEqual(rowHashes(options.filename), before);
  assert.deepEqual(k.command('create', alice, { qty: 2 }), { status: 'ok', id: 1 });
});

test('an alternative tie order is valid and an extern filter also restricts command targets', t => {
  const options = opts(t);
  install(options, 'heat', `return ctx.queries.feed.filter(r => r._id !== 4).sort((a,b) => b.pinned - a.pinned || b.likes - a.likes)`);
  using k = openKernel(ranking(), { now, externDir: options.externDir, scenarioId: 'heat' });
  assert.deepEqual(k.query('feed', author).rows.map(r => r._id), [2, 1, 3]);
  assert.equal(k.command('remove', author, { id: 4 }).code, 'TARGET');
  assert.equal(k.command('remove', author, { id: 3 }).status, 'ok');
});

test('caps respects extern selection before the query limit and never executes a command patch', t => {
  const options = opts(t), c = example();
  c.commands[1].input[1].default = 1;
  external(c.commands[1], 'adjust');
  install(options, 'adjust', 'throw Error()');
  c.queries[0].impl = { extern: 'select' };
  c.queries[0].limit = 1;
  install(options, 'select', 'return [1, 3]');
  using k = openKernel(c, options);
  for (const qty of [1, 2, 3]) k.command('create', alice, { qty });
  assert.deepEqual(k.caps(alice).commands[1].ids, [1, 3]);
  assert.equal(k.command('change', alice, { id: 2 }).code, 'TARGET');
  assert.equal(k.command('change', alice, { id: 3 }).code, 'EXTERN_THROW');
});
