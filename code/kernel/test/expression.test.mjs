import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileExpression } from '../runtime/expression.mjs';

const scope = {
  roles: ['editor'], row: 'item',
  entities: [{ id: 'item', fields: [{ id: 'value', type: 'integer' }, { id: 'title', type: 'text' }] }],
  input: [{ id: 'amount', type: 'integer' }],
};
const ctx = {
  actor: { id: 'a', roles: ['editor'], attrs: { group: 'R' } }, now: '2026-12-20T20:30:00Z',
  input: { amount: 2 }, row: { _id: 7, title: 'A🌱', value: 13 },
  state: { item: [{ value: 2 }, { value: 4 }, { value: 9 }] },
};
const read = expr => compileExpression(expr, scope).read(ctx);

test('expressions bind field, principal and clock references without evaluating strings as code', () => {
  assert.equal(read(['row', '_id']), 7);
  assert.equal(read(['actor.id']), 'a');
  assert.equal(read(['actor.attr', 'group']), 'R');
  assert.equal(read(['actor.hasRole', 'editor']), true);
  assert.equal(read(['now']), ctx.now);
  assert.equal(read(['len', ['row', 'title']]), 2);
  assert.equal(read('input.amount'), 'input.amount');
  assert.equal(read(['if', ['in', ['actor.id'], 'b', 'a'], ['input', 'amount'], 3]), 2);
  assert.equal(read(['and', ['gt', 2, 1], ['gte', 2, 2], ['ne', 1, 2], ['lt', 1, 2],
    ['lte', 1, 1], ['not', false], ['or', true, false]]), true);
});

test('arithmetic and aggregates keep the outer row and bind filters to each inner row', () => {
  const where = ['gt', ['row', 'value'], ['input', 'amount']];
  assert.equal(read(['count', 'item', where]), 2);
  assert.equal(read(['sum', 'item', where, ['row', 'value']]), 13);
  assert.equal(read(['exists', 'item', ['eq', ['row', 'value'], 3]]), false);
  assert.equal(read(['eq', ['sum', 'item', where, ['row', 'value']], ['row', 'value']]), true);
  assert.equal(read(['add', ['min', 3, 6], ['max', ['mul', 4, 2], 2]]), 11);
  assert.equal(read(['mod', ['sub', 15, 2], 4]), 1);
  assert.equal(read(['div', 5, 2]), 2.5);
  assert.equal(read(['if', false, ['div', 1, 0], 42]), 42);
  for (const op of ['div', 'mod']) assert.throws(() => read([op, 1, 0]));
  assert.throws(() => read(['add', Number.MAX_SAFE_INTEGER, 1]));
});

test('unknown nodes, references, arity and mismatched branches fail before evaluation', () => {
  for (const expr of [ ['call', 'f'], ['row', 'absent'], ['input', 'title'], ['actor.hasRole', 'missing'],
    ['not', 0], ['and', true, 'false'], ['eq', 1, '1'], ['if', true, 1, 'two'], ['add', 1],
    ['if', true, 1, ['len', 3]], ['count', 'missing', true], ['exists', 'item', 1],
    ['sum', 'item', true, ['row', 'title']], ['toString'], ['now', 1], { eval: 'x' } ]) {
    assert.throws(() => compileExpression(expr, scope), { code: 'EXPRESSION' }, JSON.stringify(expr));
  }
  assert.throws(() => read(['add', ['actor.attr', 'group'], 1]));
});
