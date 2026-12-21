import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { compileExpression } from '../runtime/expression.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { alice, example } from './example.mjs';
import { tempFile, rowHashes } from './database.mjs';

const second = '2031-01-01T00:00:00Z', zero = '2031-01-01T00:00:00.000Z';
const before = '2030-12-31T23:59:59.999Z', after = '2031-01-01T00:00:00.001Z';
const fields = [{ id: 'at', type: 'time' }, { id: 'label', type: 'text' }];
const scope = { entities: [{ id: 'item', fields }], row: 'item', input: fields };
const state = { item: [{ at: before }, { at: second }, { at: zero }, { at: after }, { at: null }] };
const read = (expr, now = zero) => compileExpression(expr, scope).read({
  row: { _createdAt: second, at: zero, label: second }, input: { at: second, label: zero }, now, state,
});

const relations = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte'];
const equal = [true, false, false, true, false, true];
const less = [false, true, true, true, false, false];
const greater = [false, true, false, false, true, true];
function compareBoth(left, right, forward, reverse) {
  const compare = (a, b) => relations.map(op => read([op, a, b]));
  assert.deepEqual(compare(left, right), forward);
  assert.deepEqual(compare(right, left), reverse);
}

test('clock, time inputs, business and system times compare instants in both operand orders', () => {
  for (const reference of [['now'], ['row', 'at'], ['input', 'at'], ['row', '_createdAt']]) {
    compareBoth(reference, second, equal, equal);
    compareBoth(reference, zero, equal, equal);
    compareBoth(reference, before, greater, less);
    compareBoth(reference, after, less, greater);
  }
  compareBoth(['row', 'at'], ['input', 'at'], equal, equal);
  assert.equal(read(['in', second, after, ['now']]), true);
  assert.equal(read(['in', ['row', 'at'], before, second]), true);
});

test('ISO-looking text and literal pairs keep exact equality and lexical order', () => {
  compareBoth(second, zero, greater, less);
  compareBoth(['row', 'label'], ['input', 'label'], greater, less);
  compareBoth(['input', 'label'], second, less, greater);
  assert.equal(read(['in', ['row', 'label'], zero, after]), false);
  assert.equal(read(['eq', ['input', 'label'], ['row', '_createdAt']]), false);
  assert.equal(read(['eq', ['now'], '2031-01-01']), false);
});

test('only the selected if branch supplies time semantics, including nested and nullable choices', () => {
  const choose = flag => ['if', flag, ['if', true, ['now'], null], ['input', 'label']];
  assert.equal(read(['eq', choose(true), second]), true);
  assert.equal(read(['eq', choose(false), second]), false);
  assert.equal(read(['in', second, choose(false), choose(true), ['actor.attr', 'unused']]), true);
  assert.equal(read(['eq', ['row', 'at'], ['if', false, null, second]]), true);
  assert.equal(read(['if', true, ['input', 'at'], null]), second);
});

test('correlated filters compare times across rows and keep null distinct from every instant', () => {
  const match = ['eq', ['row', 'at'], ['row', 'at', 1]];
  assert.equal(read(['count', 'item', match]), 2);
  assert.equal(read(['exists', 'item', ['eq', ['row', 'at'], null]]), true);
  assert.equal(read(['exists', 'item', ['gt', ['row', 'at'], second]]), true);
  const due = ['and', ['ne', ['row', 'at'], null], ['lte', ['row', 'at'], second]];
  assert.equal(read(['sum', 'item', due, 2]), 6);
  assert.throws(() => read(['count', 'item', ['lt', ['row', 'at'], ['now']]]), { code: 'EXPRESSION' });
});

test('an inclusive deadline accepts the exact instant and blocks every later millisecond in caps and commits', t => {
  const c = example(), filename = tempFile(t);
  c.commands[0].guard = ['lte', ['now'], second];
  c.commands[1].guard = ['gte', second, ['now']];
  let instant = before;
  using k = openKernel(c, { filename, now: () => instant });
  for (instant of [before, second, zero]) assert.equal(k.command('create', alice, { qty: 1 }).status, 'ok');
  assert.deepEqual(k.caps(alice).commands[1].ids, [1, 2, 3]);
  const original = rowHashes(filename);
  for (instant of [after, '2031-01-01T00:00:00.999Z', '2031-01-01T00:00:01Z']) {
    const caps = k.caps(alice).commands;
    assert.equal(caps[0].availability, 'unavailable');
    assert.deepEqual(caps[1].ids, []);
    for (const [ruleId, input] of [['create', { qty: 2 }], ['change', { id: 1, delta: 1 }]]) {
      assert.deepEqual(k.command(ruleId, alice, input), { status: 'denied', code: 'GUARD', ruleId });
    }
    assert.deepEqual(rowHashes(filename), original);
  }
});

function timedItems() {
  const c = example(), create = c.commands[0];
  c.entities[0].fields.push(...fields);
  create.input.push(...fields);
  for (const { id } of fields) {
    create.modifies.push(`item.${id}`);
    create.effects[0].set[id] = ['input', id];
  }
  const query = c.queries[0];
  query.fields = ['_id', 'at', 'label', '_createdAt'];
  query.order = [{ field: 'at', direction: 'asc' }];
  return c;
}

test('time sorting handles nulls, ties, other sort keys and limits without rewriting stored values', () => {
  const c = timedItems(), query = c.queries[0];
  const ordered = (id, field, direction, options) => c.queries.push({ ...query, id, order: [{ field, direction }], ...options });
  ordered('recent', '_createdAt', 'desc');
  ordered('latest', 'at', 'desc', { limit: 2 });
  ordered('byText', 'label', 'asc');
  c.queries.push({ ...query, id: 'secondary', order: [...query.order, { field: 'qty', direction: 'desc' }] });
  c.queries.push({ ...query, id: 'exact', input: [fields[0]], where: ['eq', ['row', 'at'], ['input', 'at']] });
  let instant;
  using k = openKernel(c, { now: () => instant });
  for (const [i, at] of [second, after, zero, before, null].entries()) {
    instant = at ?? '2031-01-02T00:00:00Z';
    assert.deepEqual(k.command('create', alice, { at, label: at, qty: i + 1 }), { status: 'ok', id: i + 1 });
  }
  const ids = (name, input) => k.query(name, alice, input).rows.map(row => row._id);
  assert.deepEqual(ids('own'), [5, 4, 1, 3, 2]);
  assert.deepEqual(ids('recent'), [5, 2, 1, 3, 4]);
  assert.deepEqual(ids('latest'), [2, 1]);
  assert.deepEqual(ids('byText'), [5, 4, 3, 2, 1]);
  assert.deepEqual(ids('secondary'), [5, 4, 3, 1, 2]);
  assert.deepEqual(ids('exact', { at: null }), [5]);
  assert.deepEqual(ids('exact', { at: second }), [1, 3]);
  assert.deepEqual(k.query('exact', alice, { at: zero }).rows.map(r => [r.at, r._createdAt]), [[second, second], [zero, zero]]);
});

test('extern query order is checked by instant and forbids changing the original projection', t => {
  const c = timedItems(), externDir = dirname(tempFile(t));
  const results = {
    valid: '[3,1,2]', inverted: '[2,1]',
    changed: `[{...ctx.queries.changed[0], at: "${zero}"}]`,
  };
  for (const [id, result] of Object.entries(results)) {
    writeFileSync(join(externDir, `${id}.mjs`), `export default ctx => ${result}`);
    c.queries.push({ ...c.queries[0], id, impl: { extern: id } });
  }
  using k = openKernel(c, { externDir, now: zero });
  for (const at of [second, after, zero]) assert.equal(k.command('create', alice, { at, qty: 1 }).status, 'ok');
  const valid = k.query('valid', alice);
  assert.equal(valid.status, 'ok');
  assert.deepEqual(valid.rows.map(r => r._id), [3, 1, 2]);
  for (const ruleId of ['inverted', 'changed']) {
    assert.deepEqual(k.query(ruleId, alice), { status: 'denied', code: 'EXTERN_RESULT', ruleId });
  }
});
