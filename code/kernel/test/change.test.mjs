import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

test('unmet invariant, gaps and unchanged rules leave no draft or version behind', t => {
  const opts = seed(t), data = readFileSync(opts.filename);
  for (const [mutate, error] of [
    [s => { s.invariants[0].check = ['not', ['exists', 'item', ['gt', ['row', 'qty'], 5]]]; }, /INVARIANT/],
    [s => { s.gaps.push({ text: 'unavailable', sources: ['request'] }); }, /GAPS/],
    [s => { s.queries[0].where = example().queries[0].where; }, /NO_BUSINESS_CHANGE/],
    [s => { s.queries[0].input = [{ id: 'n', type: 'integer', required: true, default: 'bad' }]; }, { code: 'CONTRACT' }],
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


function structural(t) {
  const opts = seed(t);
  opts.candidate.contract.entities[0].fields.push({ id: 'mode', type: 'enum', values: ['a','b'], default: 'a' });
  opts.candidate.contract.commands[0].modifies.push('item.mode');
  return opts;
}

test('new layout previews an empty trial, never assigns old rows and leaves the original bytes on discard', t => {
  const opts = structural(t), { filename, candidate } = opts;
  const data = readFileSync(filename);
  assert.throws(() => openKernel(candidate.contract, { filename }), /Migration required/);
  const draft = previewChange(opts);
  assert.equal(draft.layoutChanged, true);
  assert.equal(draft.clearedRows, 2);
  assert.deepEqual(draft.impact, []);
  assert.deepEqual(draft.visibility, []);
  assert.deepEqual(rowHashes(draft.filename), { item: [] });
  {
    using trial = openKernel(candidate.contract, { filename: draft.filename, now });
    assert.equal(trial.command('create', alice, { qty: 3 }).id, 1);
  }
  draft.discard();
  assert.deepEqual(readFileSync(filename), data);
  assert.equal(existsSync(draft.filename), false);
});

test('structural adoption clears every table, idempotency and preview data, retaining version history', t => {
  const opts = structural(t), { filename, candidate } = opts;
  const key = { idempotencyKey: 'previous' };
  {
    using kernel = openKernel(example(), { filename, now });
    assert.equal(kernel.command('create', alice, { qty: 4 }, key).id, 3);
  }
  const draft = previewChange(opts);
  assert.equal(draft.clearedRows, 3);
  {
    using trial = openKernel(candidate.contract, { filename: draft.filename, now });
    assert.equal(trial.command('create', alice, { qty: 3 }).id, 1);
  }
  assert.equal(draft.adopt('swap').number, 2);
  assert.equal(draft.adopt('swap').number, 2);
  assert.deepEqual(version(filename, 1).contract, example());
  assert.deepEqual(version(filename).contract, candidate.contract);
  assert.deepEqual(rowHashes(filename), { item: [] });
  assert.throws(() => openKernel(example(), { filename }), /Migration required/);
  {
    using kernel = openKernel(candidate.contract, { filename, now });
    assert.equal(kernel.command('create', alice, { qty: 8 }, key).id, 1);
  }
  const back = previewChange({ ...opts, candidate: before() });
  assert.equal(back.clearedRows, 1);
  assert.equal(back.adopt('swap-back').number, 3);
  assert.deepEqual(version(filename, 2).contract, candidate.contract);
});

test('a stale structural candidate cannot clear subsequent writes and failed history insertion rolls back DDL', t => {
  const opts = structural(t), { filename } = opts;
  using stale = previewChange(opts);
  {
    using kernel = openKernel(example(), { filename, now });
    kernel.command('create', alice, { qty: 2 });
  }
  assert.throws(() => stale.adopt('stale'), /STALE/);
  {
    using db = new DatabaseSync(filename);
    db.exec("CREATE TRIGGER stop BEFORE INSERT ON _versions BEGIN SELECT RAISE(ABORT,'rollback'); END");
  }
  const data = rowHashes(filename);
  using draft = previewChange(opts);
  assert.throws(() => draft.adopt('failed'), /rollback/);
  assert.deepEqual(rowHashes(filename), data);
  assert.equal(version(filename).number, 1);
  using kernel = openKernel(example(), { filename, now });
  assert.equal(kernel.query('own', alice).rows.length, 2);
});

test('same layout does not announce a reset, and changing an empty layout reports zero rows', t => {
  const opts = seed(t);
  using draft = previewChange(opts);
  assert.equal(draft.layoutChanged, false);
  assert.equal(draft.clearedRows, 0);
  const filename = tempFile(t);
  { using kernel = openKernel(example(), { filename, now }); }
  startTrial(filename, before());
  const empty = previewChange({ ...structural(t), filename });
  assert.equal(empty.clearedRows, 0);
  assert.equal(empty.layoutChanged, true);
  assert.equal(empty.adopt('empty').number, 2);
});


test('a layout swap counts and clears rows from every table including deferred references', t => {
  const contract = JSON.parse(readFileSync(new URL('./fixtures/signup/contract.json', import.meta.url)));
  const filename = tempFile(t);
  {
    using kernel = openKernel(contract, { filename, now });
    assert.equal(kernel.command('open', { id:'h', roles:['host'] }, {capacity:5}).id, 1);
    assert.equal(kernel.command('join', alice, { id:1, people:2 }).status, 'ok');
  }
  startTrial(filename, { contract });
  const draft = previewChange({ filename, actors, now, candidate: before() });
  assert.equal(draft.clearedRows, 2);
  assert.equal(draft.adopt('replace').number, 2);
  assert.deepEqual(rowHashes(filename), { item: [] });
});

test('appearance adoption is a separate revision of the same business version, isolated from trial writes',t=>{
  const opts=seed(t), original=version(opts.filename), saved=rowHashes(opts.filename);
  const look=html=>previewChange({...opts,presentationOnly:true,candidate:{...original,html}});
  assert.throws(()=>look(original.html),/NO_PRESENTATION_CHANGE/);
  assert.throws(()=>previewChange({...opts,presentationOnly:true}),/PRESENTATION_CONFLICT/);
  assert.throws(()=>previewChange({...opts,presentationOnly:true,candidate:{...original,html:'new',verification:{aligned:true}}}),/PRESENTATION_CONFLICT/);
  using first=look('<html>one</html>');
  assert.deepEqual(first.changes,[]);
  const k=openKernel(original.contract,{filename:first.filename});
  assert.equal(k.command('create',alice,{qty:1}).status,'ok');
  k.close();
  first.discard();assert.deepEqual(version(opts.filename),original);
  using a=look('<html>two</html>');using stale=look('<html>other</html>');
  const accepted=a.adopt('style2');assert.deepEqual(accepted,a.adopt('style2'));
  assert.throws(()=>stale.adopt('concurrent'),/STALE_BASE/);
  assert.equal(accepted.number,1);assert.equal(accepted.html,'<html>two</html>');
  assert.deepEqual(accepted.appearances,['style2']);
  assert.equal(accepted.request,original.request);
  assert.deepEqual(accepted.contract,original.contract);
  assert.deepEqual(rowHashes(opts.filename),saved);
  using b=look('<html>three</html>');assert.throws(()=>b.adopt('style2'),/REQUEST_CONFLICT/);
  assert.deepEqual(b.adopt('style3').appearances,['style2','style3']);
  using upgrade=previewChange(opts);
  assert.throws(()=>upgrade.adopt('style3'),/REQUEST_CONFLICT/);
  assert.equal(upgrade.adopt('biz').number,2);
  assert.equal(version(opts.filename,1).html,'<html>three</html>');
  assert.equal(version(opts.filename).html,opts.candidate.html);
  using db=new DatabaseSync(opts.filename,{readOnly:true});
  const row=db.prepare('SELECT spec FROM _versions WHERE number=1').get();
  assert.equal(JSON.parse(row.spec).html,original.html);
});

test('only real rule changes refresh a rule summary; unmarked guard-only views can still be reused',()=>{
  const old=before(), marked={...old,html:'<section data-aisep-rule="limit">Maximum 6</section>'};
  const revised=before();
  revised.contract.sources[0].text+=' Better wording';
  assert.equal(needsUi(marked,revised),false);
  revised.contract.commands[0].guard=false;
  assert.equal(needsUi(old,revised),false);
  assert.equal(needsUi(marked,revised),true);
  assert.equal(needsUi({...old,html:'<p data-aisep-rule>Rule</p>'},revised),true);
});
