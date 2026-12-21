import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { diffRules, needsUi, startTrial, previewChange, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { rowHashes, tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const actors = { a: alice, b: bob, x: { id: 'x', roles: ['viewer'] } };
const before = () => ({ contract: example(), html: '<html>before</html>' });
function shared() {
  const spec = before();
  spec.contract.queries[0].where = true;
  return spec;
}
function seed(t) {
  const filename = tempFile(t);
  const initial = before();
  using kernel = openKernel(initial.contract, { filename, now });
  assert.equal(kernel.command('create', alice, { qty: 6 }).id, 1);
  assert.equal(kernel.command('create', bob, { qty: 7 }).id, 2);
  startTrial(filename, initial);
  return { filename, actors, now, candidate: shared() };
}

test('rule diff ignores evidence, tracks changes by id and detects added interfaces and changed implementations', () => {
  const old = before(), next = shared();
  next.contract.commands.reverse();
  next.contract.sources[0].text += ' New wording.';
  assert.deepEqual(diffRules(old, next).map(c => [c.group, c.id, c.kind]), [['queries', 'own', 'changed']]);
  assert.equal(needsUi(old, next), false);
  assert.equal(needsUi(old, next, true), true);
  next.contract.queries.push({ ...next.contract.queries[0], id: 'more' });
  assert.equal(needsUi(old, next), true);
  assert.equal(needsUi(next, old), true);
  const impl = { ...before(), extern: { sort: 'first' } };
  assert.ok(diffRules(impl, { ...impl, extern: { sort: 'second' } }).some(r => r.group === 'extern' && r.id === 'sort'));
});

for (const [part, mutate] of [
  ['entity', c => c.entities.push({ id: 'other', fields: [{ id: 'note', type: 'text' }] })],
  ['entity field', c => c.entities[0].fields.push({ id: 'note', type: 'text' })],
  ['field type', c => { c.entities[0].fields[1] = { id: 'active', type: 'text' }; }],
  ['enum values', c => c.entities[0].fields[2].values.push('later')],
  ['command', c => c.commands.pop()],
  ['command input', c => { c.commands[0].input[0].min = 1; }],
  ['command target', c => { c.commands[1].target.by = 'delta'; }],
  ['query fields', c => c.queries[0].fields.pop()],
  ['query input', c => c.queries[0].input.push({ id: 'term', type: 'text' })],
]) {
  test(`a change to ${part} requires new HTML in either direction`, () => {
    const initial = before();
    initial.contract.entities[0].fields.push({ id: 'when', type: 'enum', values: ['now', 'never'] });
    const next = structuredClone(initial);
    mutate(next.contract);
    assert.equal(needsUi(initial, next), true);
    assert.equal(needsUi(next, initial), true);
  });
}

test('rule changes with the same interface and omitted empty query input can reuse HTML', () => {
  const next = shared();
  delete next.contract.queries[0].input;
  next.contract.commands[0].guard = false;
  next.contract.commands[0].effects[0].set.qty = 1;
  assert.equal(needsUi(before(), next), false);
});

test('preview runs all queries per identity on the copy, discards test writes and keeps the V1 file byte-identical', t => {
  const options = seed(t), { filename, candidate } = options;
  candidate.contract.queries.push({ ...candidate.contract.queries[0], id: 'second', roles: ['viewer'] });
  const original = readFileSync(filename);
  const preview = previewChange(options);
  assert.notEqual(preview.filename, filename);
  assert.equal(preview.impact.length, 6);
  const row = (id, query) => preview.impact.find(r => r.actor === id && r.query === query);
  assert.deepEqual(row('a', 'own').added, [2]);
  assert.deepEqual(row('b', 'own').added, [1]);
  assert.deepEqual(row('x', 'own').after, []);
  assert.deepEqual(row('x', 'second').added, [1, 2]);
  assert.deepEqual(row('a', 'second').added, []);
  {
    using trial = openKernel(candidate.contract, { filename: preview.filename, now });
    assert.equal(trial.command('create', bob, { qty: 3 }).id, 3);
  }
  assert.deepEqual(readFileSync(filename), original);
  preview.discard();
  assert.equal(existsSync(preview.filename), false);
  assert.throws(() => preview.adopt('gone'), /CLOSED/);
  assert.equal(version(filename).number, 1);
  assert.deepEqual(readFileSync(filename), original);
});

test('adoption persists the reviewed rules once, protects V1 history and never imports preview-only data', t => {
  const opts = seed(t), { filename } = opts;
  const hashes = rowHashes(filename);
  const preview = previewChange(opts);
  const concurrent = previewChange(opts);
  {
    using trial = openKernel(opts.candidate.contract, { filename: preview.filename, now });
    trial.command('create', bob, { qty: 5 });
  }
  opts.candidate.contract.queries[0].where = false;
  assert.equal(preview.adopt('apply').number, 2);
  assert.equal(preview.adopt('apply').number, 2);
  assert.throws(() => concurrent.adopt('other'), /STALE/);
  concurrent.discard();
  assert.equal(existsSync(preview.filename), false);
  assert.deepEqual(rowHashes(filename), hashes);
  assert.deepEqual(version(filename, 1).contract, before().contract);
  assert.deepEqual(version(filename).contract, shared().contract);
  assert.equal(version(filename).number, 2);
  assert.throws(() => openKernel(before().contract, { filename }), /Stale/);
  using current = openKernel(version(filename).contract, { filename, now });
  assert.deepEqual(current.query('own', alice).rows.map(r => r._id), [1,2]);
  assert.equal(current.command('create', bob, { qty: 4 }).id, 3);
  const reverse = previewChange({ ...opts, candidate: before() });
  assert.deepEqual(reverse.impact.find(r => r.actor === 'a').removed, [2,3]);
  assert.throws(() => reverse.adopt('apply'), /REQUEST/);
  reverse.discard();
});

test('failed migration, unmet invariant, gaps and unchanged rules leave no draft or version behind', t => {
  const opts = seed(t), data = readFileSync(opts.filename);
  for (const [mutate, error] of [
    [s => { s.entities[0].fields[0].max = 30; }, /Migration required/],
    [s => { s.invariants[0].check = ['not', ['exists', 'item', ['gt', ['row', 'qty'], 5]]]; }, /INVARIANT/],
    [s => { s.gaps.push({ text: 'unavailable', sources: ['request'] }); }, /GAPS/],
    [s => { s.queries[0].where = example().queries[0].where; }, /NO_BUSINESS_CHANGE/],
    [s => { s.queries[0].input = [{ id: 'n', type: 'integer', required: true }]; }, /TYPE/],
  ]) {
    const candidate = shared();
    mutate(candidate.contract);
    assert.throws(() => previewChange({ ...opts, candidate }), error);
    assert.deepEqual(readFileSync(opts.filename), data);
    assert.deepEqual(readdirSync(dirname(opts.filename)), ['test.sqlite']);
  }
});

test('an intervening trial write blocks adoption even when the business version is unchanged', t => {
  const opts = seed(t), draft = previewChange(opts);
  using kernel = openKernel(example(), { filename: opts.filename, now });
  assert.equal(kernel.command('create', alice, { qty: 4 }).id, 3);
  assert.throws(() => draft.adopt('stale'), /STALE/);
  assert.equal(version(opts.filename).number, 1);
  assert.deepEqual(kernel.query('own', alice).rows.map(r => r._id), [1,3]);
  draft.discard();
});
