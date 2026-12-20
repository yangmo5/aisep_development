import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateContract, validValue } from '../runtime/contract.mjs';
import { example, now } from './example.mjs';

test('schema accepts a complete contract and binds identifiers, rules and sources', () => {
  const raw = example();
  assert.deepEqual(validateContract(raw), raw);
  for (const change of [
    c => delete c.gaps, c => c.version = 'rdl/2', c => c.sql = 'x', c => c.roles.push('member'),
    c => c.queries[0].sources = [], c => c.invariants[0].sources = ['unbound'], c => c.commands[0].roles = ['missing'],
    c => c.commands.push(c.commands[0]), c => c.entities[0].id = 'bad.name', c => c.entities[0].fields[0].id = '_id',
    c => c.entities[0].fields[1].id = 'QTY', c => c.commands[0].input[0].type = 'float',
    c => c.entities[0].fields[0].default = -1, c => c.entities[0].fields[0].type = 'ref(absent)',
    c => c.entities[0].fields[1].type = 'enum', c => c.commands[1].target.by = 'unknown',
    c => c.commands[0].modifies = ['item.absent'], c => c.commands[1].effects[0].set._rev = 0,
    c => c.commands[0].effects[0].set.qty = '3', c => c.commands[0].guard = 1,
    c => c.commands[0].impl = { extern: 'x' }, c => delete c.commands[1].target,
    c => c.queries[0].where = ['row', 'qty'], c => c.queries[0].fields = ['missing'],
    c => c.queries[0].order[0].field = 'unknown', c => c.queries[0].limit = -1,
    c => c.invariants[0].check = ['input', 'qty'], c => c.scenarios.push({ id: 's', sources: ['request'], steps: [] }),
  ]) {
    const mutated = structuredClone(raw);
    change(mutated);
    assert.throws(() => validateContract(mutated), error => Boolean(error.path), String(change));
  }
});

test('values keep declared types, ranges, enum membership, reference keys and requiredness', () => {
  for (const [field, good, bad] of [
    [{ type: 'text', maxLength: 1 }, '🌱', 'AB'], [{ type: 'boolean' }, false, 0],
    [{ type: 'integer', min: 0, max: 3 }, 0, 4], [{ type: 'integer' }, 3, 3.5],
    [{ type: 'actor' }, 'alice', ''], [{ type: 'time' }, now, '2026-02-30T00:00:00Z'],
    [{ type: 'enum', values: ['a', 'b'] }, 'b', 'c'], [{ type: 'ref(item)' }, 1, 0],
  ]) {
    assert.equal(validValue(field, good), true);
    assert.equal(validValue(field, bad), false);
    assert.equal(validValue(field, null), true);
    assert.equal(validValue({ ...field, required: true }, null), false);
  }
});
