import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { previewChange, startTrial, version } from '../gen/change.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { rowHashes, tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const owner = ['eq', ['row', '_createdBy'], ['actor.id']];
const actors = { first: alice, second: bob, observer: { id: 'x', roles: ['viewer'] } };
function mark(entity = 'item') {
  return { id: 'mark', roles: ['member'], sources: ['request'], target: { entity, by: 'key' },
    input: [{ id: 'key', type: `ref(${entity})`, required: true }], guard: owner,
    effects: [{ op: 'update', entity, set: { active: false } }], modifies: [`${entity}.active`], ensures: [] };
}
function shared() {
  const contract = example();
  contract.commands.push(mark());
  // The lists overlap at 2. Row 4 exists but neither query permits it, even by id.
  contract.queries[0].where = ['lt', ['row', 'qty'], 8];
  contract.queries.push({ ...contract.queries[0], id: 'more', where: ['and',
    ['gte', ['row', 'qty'], 7], ['lt', ['row', 'qty'], 10]] });
  return contract;
}
function trial(t, contract = shared()) {
  const filename = tempFile(t);
  {
    using db = openKernel(contract, { filename, now });
    for (const [by, qty] of [[alice, 6], [bob, 7], [bob, 8], [bob, 10]]) {
      assert.equal(db.command('create', by, { qty }).status, 'ok');
    }
  }
  startTrial(filename, { contract, html: '<html></html>' });
  const bytes = readFileSync(filename);
  return { filename, actors, now, candidate: { contract: structuredClone(contract), html: '<html></html>' },
    [Symbol.dispose]() { assert.deepEqual(readFileSync(filename), bytes); } };
}
const delta = (actor, added, removed, command = 'mark', needsInput = false, entity = 'item') =>
  ({ actor, entity, command, added, removed, needsInput });

test('guard-only changes count distinct authorized targets without changing visibility or executing effects', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  next.commands[2].guard = true;
  next.commands[2].ensures = [false]; // A successful guard cannot certify a successful commit.
  next.commands[0].guard = false; // Non-target commands have no per-row counts.
  const bytes = readFileSync(opts.filename), rows = rowHashes(opts.filename);
  const reads = t.mock.method(DatabaseSync.prototype, 'prepare');
  const statements = t.mock.method(DatabaseSync.prototype, 'exec');
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact, [delta('first', 2, 0), delta('second', 1, 0)]);
  assert.equal(draft.impact.length, 6);
  assert.ok(draft.impact.every(r => !r.added.length && !r.removed.length));
  assert.ok(draft.visibility.every(r => !r.added.length && !r.removed.length));
  // One migration snapshot, two observations, two eligible actors, two reads
  // and one caps per actor. Only the three storage opens need a write lock.
  const snapshots = reads.mock.calls.filter(c => c.arguments[0] === 'SELECT * FROM "item"');
  assert.ok(snapshots.length <= 1 + 2 * 2 * (2 + 1));
  assert.equal(statements.mock.calls.filter(c => c.arguments[0] === 'BEGIN IMMEDIATE').length, 3);
  assert.deepEqual(rowHashes(draft.filename), rows);
  assert.deepEqual(readFileSync(opts.filename), bytes);
  draft.discard();
  assert.throws(() => draft.adopt('discarded'), /PREVIEW_CLOSED/);
});

test('equal counts can hide one gained and one lost target, even with an unchanged intersection', t => {
  const contract = shared();
  contract.commands[2].guard = ['lte', ['row', 'qty'], 7];
  using opts = trial(t, contract);
  opts.candidate.contract.commands[2].guard = ['gte', ['row', 'qty'], 7];
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact, [delta('first', 1, 1), delta('second', 1, 1)]);
});

test('retired and new roles affect only their respective actors, even for the same command', t => {
  const contract = shared();
  contract.commands[2].roles = ['viewer'];
  contract.commands[2].guard = true;
  for (const query of contract.queries) query.roles = ['member', 'viewer'];
  using opts = trial(t, contract);
  const next = opts.candidate.contract;
  next.roles = ['member', 'operator'];
  next.commands[2].roles = ['operator'];
  for (const query of next.queries) query.roles = ['member', 'operator'];
  const nextActors = { first: alice, second: bob, incoming: { id: 'y', roles: ['operator'] } };
  using draft = previewChange({ ...opts, nextActors });
  assert.deepEqual(draft.actionImpact, [delta('observer', 0, 3), delta('incoming', 3, 0)]);
});

test('added and removed actions retain the input requirement of the affected side', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  const old = next.commands.splice(1, 1)[0];
  const added = { ...old, id: 'adjust' };
  added.input[1].default = 0; // The default fails the guard but a different value can satisfy it.
  next.commands.push(added);
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact, [delta('first', 0, 3, 'change', true), delta('second', 0, 3, 'change', true),
    delta('first', 3, 0, 'adjust', true), delta('second', 3, 0, 'adjust', true)]);
});

test('a command moved between entities does not conflate equal numeric ids', t => {
  const contract = shared(), create = contract.commands[0];
  contract.entities.push({ ...contract.entities[0], id: 'other' });
  create.effects.push({ ...create.effects[0], entity: 'other' });
  create.modifies.push('other.qty', 'other.active');
  contract.queries.push({ ...contract.queries[0], id: 'otherOwn', entity: 'other', where: ['lt', ['row', 'qty'], 10] });
  using opts = trial(t, contract);
  opts.candidate.contract.commands[2] = mark('other');
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact, [delta('first', 0, 1), delta('second', 0, 2),
    delta('first', 1, 0, 'mark', false, 'other'), delta('second', 2, 0, 'mark', false, 'other')]);
});

test('role, visibility and guard refusals cannot add targets, and a failed preview leaves no draft', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  next.commands[2].guard = false;
  next.queries[1].where = false;
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact, [delta('first', 0, 1, 'change', true), delta('first', 0, 1),
    delta('second', 0, 1, 'change', true), delta('second', 0, 2)]);
  draft.discard();
  const dir = dirname(opts.filename), files = readdirSync(dir);
  next.invariants[0].check = false;
  assert.throws(() => previewChange(opts), { code: 'INVARIANT' });
  assert.deepEqual(readdirSync(dir), files);
});

test('migration compares preserved ids, while reset and appearance previews invent no losses', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  next.entities[0].fields.push({ id: 'ready', type: 'boolean', required: true, default: true });
  next.commands[0].modifies.push('item.ready');
  next.commands[2].guard = ['row', 'ready'];
  using kept = previewChange({ ...opts, preserveRows: true });
  assert.equal(kept.preservedRows, 4);
  assert.deepEqual(kept.actionImpact, [delta('first', 2, 0), delta('second', 1, 0)]);
  using reset = previewChange(opts);
  assert.equal(reset.clearedRows, 4);
  assert.deepEqual(reset.actionImpact, []);
  const candidate = { ...version(opts.filename), html: '<html>wide</html>' };
  using style = previewChange({ ...opts, candidate, presentationOnly: true });
  assert.deepEqual(style.actionImpact, []);
});

test('equivalent additional reads and reordered actions do not create count changes', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  next.queries.push({ ...next.queries[0], id: 'duplicate' });
  next.commands.reverse();
  using draft = previewChange(opts);
  assert.ok(draft.impact.some(r => r.added.length));
  assert.ok(draft.visibility.every(r => !r.added.length && !r.removed.length));
  assert.deepEqual(draft.actionImpact, []);
});

test('an invalid role list stays denied by the projection, without affecting legitimate actors', t => {
  using opts = trial(t);
  opts.candidate.contract.commands[2].guard = true;
  const mixed = { ...actors, invalid: { id: 'invalid', roles: 'member' } };
  using draft = previewChange({ ...opts, actors: mixed });
  assert.deepEqual(draft.actionImpact, [delta('first', 2, 0), delta('second', 1, 0)]);
});

test('a retained target can start or stop requiring input without a membership change', t => {
  using opts = trial(t);
  const next = opts.candidate.contract;
  next.commands[2].input.push({id:'reason',type:'text',required:true});
  next.commands[1].input[1].default = 1;
  using draft = previewChange(opts);
  const effect = (actor,command,required,ready) => ({...delta(actor,0,0,command,Boolean(required)),inputChange:{required,ready}});
  assert.deepEqual(draft.actionImpact, [effect('first','change',0,3),effect('first','mark',1,0),
    effect('second','change',0,3),effect('second','mark',2,0)]);
  assert.ok(draft.visibility.every(v=>!v.added.length && !v.removed.length));
});

test('the new side determines extra input for additions even when other targets disappear', t => {
  const c = shared();
  c.commands[2].input.push({id:'reason',type:'text',required:true});
  using opts = trial(t,c);
  const next = opts.candidate.contract.commands[2];
  next.input.pop();next.guard=['not',owner];
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact,[delta('first',2,1),delta('second',1,2)]);
});

test('default-dependent input changes compare individual shared ids even when counts stay equal', t => {
  const c = shared(), cmd = c.commands[1];
  cmd.input[1].default = 7;
  cmd.guard = ['eq',['row','qty'],['input','delta']];
  using opts = trial(t,c);
  opts.candidate.contract.commands[1].input[1].default = 8;
  using draft = previewChange(opts);
  assert.deepEqual(draft.actionImpact,['first','second'].map(actor=>({
    ...delta(actor,0,0,'change',true),inputChange:{required:1,ready:1},
  })));
  using db = openKernel(opts.candidate.contract,{filename:draft.filename});
  const caps = db.caps(alice).commands[1];
  assert.deepEqual(caps.ids,[1,2,3]);
  assert.deepEqual(caps.needsInputIds,[1,2]);
  assert.equal(db.caps(alice,{ids:[3]}).commands[1].availability,'select-record');
  assert.equal(db.caps(alice,{ids:[1]}).commands[1].availability,'needs-input');
  assert.deepEqual(db.caps(alice,{ids:[4]}).commands[1].ids,[]);
});
