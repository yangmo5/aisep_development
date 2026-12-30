import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adaptPreservationInputs } from '../../server/core/kernel-preservation-inputs.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { replay, testContract } from '../runtime/replay.mjs';
import { example } from './example.mjs';

const words = 'The signed-in identity decides the recorded origin; the quantity is still supplied by the user.';
const oldActor = { id: 'old-fixture', roles: ['member'] };
const proofActor = { id: 'proof-fixture', roles: ['member'], attrs: { origin: 'verified-origin' } };
const outsider = { id: 'outside', roles: ['viewer'] };
const row = (owner, qty = 2) => ({ _id: 1, owner, origin: 'verified-origin', qty });

function fixture() {
  const before = example();
  before.entities[0].fields.push({ id: 'owner', type: 'actor', required: true },
    { id: 'origin', type: 'text', required: true });
  const create = before.commands[0];
  create.input.push({ id: 'origin', type: 'text', required: true });
  Object.assign(create.effects[0].set, { owner: ['actor.id'], origin: ['input', 'origin'] });
  create.modifies.push('item.owner', 'item.origin');
  before.queries[0].fields = ['_id', 'owner', 'origin', 'qty'];
  const prior = { id: 'prior', sources: ['request'], steps: [
    { command: 'create', actor: oldActor, input: { qty: 2, origin: 'verified-origin' }, expect: { status: 'ok', id: 1 } },
    { query: 'own', actor: oldActor, expect: { status: 'ok', rows: [row('old-fixture')] } },
    { command: 'change', actor: oldActor, input: { id: 1, delta: 1 }, expect: { status: 'ok', id: 1 } },
    { query: 'own', actor: oldActor, expect: { status: 'ok', rows: [row('old-fixture', 3)] } },
    { command: 'create', actor: outsider, input: { qty: 2, origin: 'outside' }, expect: { status: 'denied', code: 'ROLE', ruleId: 'create' } },
  ] };
  before.scenarios = [prior];
  const after = structuredClone(before);
  after.commands[0].input = after.commands[0].input.filter(field => field.id !== 'origin');
  after.commands[0].effects[0].set.origin = ['actor.attr', 'origin'];
  after.scenarios = [];
  const witness = { id: 'independent', sources: ['current'], steps: [
    { command: 'create', actor: proofActor, input: { qty: 4 }, expect: { status: 'ok', id: 1 } },
    { query: 'own', actor: proofActor, expect: { status: 'ok', rows: [row('proof-fixture', 4)] } },
  ] };
  const verification = { sources: [{ id: 'current', text: words }], scenarios: [witness], passedIds: ['independent'], now: '2026-12-21T00:00:00.000Z' };
  // Simulated source-only adjudication for this fixture, not a production
  // provenance provider. Its field-specific binding is checked by the gate.
  const review = { decision:'identity', operation:'create', roles:['member'],
    mappings:[{ field:'origin', entity:'item', column:'origin', value:['actor.attr', 'origin'] }],
    source:'current', quote:words };
  return structuredClone({ before, after, scenario: prior, sources: before.sources, verification, originals: [words], review });
}

const adapt = input => adaptPreservationInputs({ ...input, canRename: () => true,
  authorizeInputAuthority: () => input.review });

test('replays every old call with an independently evidenced identity and retained inputs', () => {
  const f = fixture();
  assert.equal(replay(f.before).passed, true);
  assert.equal(replay(testContract(f.after, f.verification)).passed, true);
  const result = adapt(f);
  assert.ok(result);
  assert.equal(result.scenario.steps.length, f.scenario.steps.length);
  assert.deepEqual(result.scenario.steps[0].input, { qty: 2 });
  assert.deepEqual(result.scenario.steps[0].actor, proofActor);
  assert.deepEqual(result.scenario.steps[2].input, { id: 1, delta: 1 });
  assert.deepEqual(result.scenario.steps[4].input, { qty: 2 });
  assert.equal(replay(testContract(f.after, { scenarios: [result.scenario], sources: f.sources }), undefined,
    { now: f.verification.now }).passed, true);
  assert.deepEqual(result.calls.map(call => call.step), [1, 5]);
});

test('untrusted, missing, or unexecuted current evidence cannot narrow a historical input', () => {
  for (const alter of [
    f => { f.originals = ['different decision']; },
    f => { f.verification.sources[0].kind = 'question'; },
    f => { f.verification.passedIds = []; },
    f => { f.verification.scenarios[0].steps.pop(); },
    f => { f.verification.scenarios[0].steps[1].expect.rows[0].origin = 'forged'; },
    f => { f.verification.scenarios[0].steps[0].actor.attrs.origin = 'different'; },
    f => { f.after.commands[0].effects[0].set.origin = 'hardcoded'; },
    f => { f.before.commands[0].input.push({ id: 'unused', type: 'text' }); },
  ]) {
    const f = fixture();
    alter(f);
    assert.equal(adapt(f), undefined);
  }
});

test('does not hide broken other inputs, writes, denials, reads, identity collisions or old records', () => {
  for (const alter of [
    f => { f.after.commands[0].effects[0].set.qty = 1; },
    f => { f.after.commands[1].guard = false; },
    f => { f.after.queries[0].where = false; },
    f => { f.after.commands[0].roles.push('viewer'); },
    f => { f.scenario.steps[2].input.delta = 0; },
    f => { f.scenario.steps[4].actor.id = 'proof-fixture'; },
    f => { f.scenario.steps[2].actor = { ...oldActor, roles: ['member', 'viewer'] }; },
    f => { f.after.commands[1].input.push({ id: 'override', type: 'text' });
      f.after.commands[1].effects[0].set.origin = ['input', 'override']; },
    f => { f.after.entities[0].fields[0].max = 12; },
  ]) {
    const f = fixture();
    alter(f);
    assert.equal(adapt(f), undefined);
  }
  const unsafe = fixture();
  assert.equal(adaptPreservationInputs({ ...unsafe, canRename: () => false }), undefined);
});

test('existing hidden records and all columns survive an adapted new write', () => {
  const f = fixture();
  f.scenario.initial = { item: [{ _id: 1, _rev: 1, _createdAt: '2026-12-21T00:00:00.000Z',
    _createdBy: 'earlier-owner', qty: 4, active: true, owner: 'earlier-owner', origin: 'earlier-origin' }] };
  f.scenario.steps[0].expect.id = 2;
  f.scenario.steps[1].expect.rows[0]._id = 2;
  f.scenario.steps[2].input.id = 2;
  f.scenario.steps[2].expect.id = 2;
  f.scenario.steps[3].expect.rows[0]._id = 2;
  assert.equal(replay(f.before, undefined, { now: f.verification.now }).passed, true);
  const result = adapt(f);
  assert.ok(result);
  assert.deepEqual(result.scenario.initial, f.scenario.initial);
  assert.equal(replay(testContract(f.after, { scenarios: [result.scenario], sources: f.sources }), undefined,
    { now: f.verification.now }).passed, true);
});

test('only the newly inserted decided field may take a different independently witnessed identity value', () => {
  const f = fixture();
  for (const step of f.verification.scenarios[0].steps) step.actor.attrs.origin = 'identity-value';
  f.verification.scenarios[0].steps[1].expect.rows[0].origin = 'identity-value';
  const result = adapt(f);
  assert.ok(result);
  assert.equal(result.scenario.steps[1].expect.rows[0].origin, 'identity-value');
  assert.equal(result.scenario.steps[1].expect.rows[0].qty, 2);
  assert.equal(result.scenario.steps[3].expect.rows[0].qty, 3);
  assert.equal(replay(testContract(f.after, { scenarios: [result.scenario], sources: f.sources }), undefined,
    { now: f.verification.now }).passed, true);
});

test('production preservation rejects attribute changes without a separate authority review', () => {
  const f = fixture();
  assert.throws(() => preserveBusiness({ contract: f.before }, { contract: f.after, verification: f.verification },
    { originals: f.originals }), error => error.code === 'BUSINESS_REGRESSION');
});

function actorIdFixture() {
  const f = fixture();
  f.after.commands[0].effects[0].set.origin = ['actor.id'];
  f.review.mappings[0].value = ['actor.id'];
  for (const step of f.verification.scenarios[0].steps) step.actor = { id: 'proof-fixture', roles: ['member'] };
  f.verification.scenarios[0].steps[1].expect.rows[0].origin = 'proof-fixture';
  return f;
}

test('preserves an old input replaced directly by the authenticated actor id without extra attributes', () => {
  const f = actorIdFixture();
  const result = adapt(f);
  assert.ok(result);
  assert.deepEqual(result.scenario.steps[0].actor, { id: 'proof-fixture', roles: ['member'] });
  assert.deepEqual(result.scenario.steps[0].input, { qty: 2 });
  assert.deepEqual(result.scenario.steps[1].expect.rows, [{ _id: 1, owner: 'proof-fixture', origin: 'proof-fixture', qty: 2 }]);
  assert.deepEqual(result.scenario.steps[4].expect, { status: 'denied', code: 'ROLE', ruleId: 'create' });
  assert.equal(replay(testContract(f.after, { scenarios: [result.scenario], sources: f.sources }), undefined,
    { now: f.verification.now }).passed, true);
});

test('actor-id adaptation keeps hidden old rows and rejects unrelated changes or missing evidence', () => {
  const f = actorIdFixture();
  f.scenario.initial = { item: [{ _id: 1, _rev: 1, _createdAt: '2026-12-21T00:00:00.000Z',
    _createdBy: 'earlier-owner', qty: 4, active: true, owner: 'earlier-owner', origin: 'earlier-origin' }] };
  f.scenario.steps[0].expect.id = 2;
  f.scenario.steps[1].expect.rows[0]._id = 2;
  f.scenario.steps[2].input.id = 2;
  f.scenario.steps[2].expect.id = 2;
  f.scenario.steps[3].expect.rows[0]._id = 2;
  assert.ok(adapt(f));
  for (const alter of [
    x => { x.originals = ['unrelated source']; },
    x => { x.verification.passedIds = []; },
    x => { x.after.commands[0].effects[0].set.qty = 1; },
    x => { x.after.commands[0].roles.push('viewer'); },
    x => { x.after.commands[1].effects[0].set.origin = ['input', 'delta']; },
    x => { x.scenario.initial.item[0].owner = 'proof-fixture'; },
  ]) {
    const changed = structuredClone(f);
    alter(changed);
    assert.equal(adapt(changed), undefined);
  }
});

test('a current source and a passing witness alone cannot authorize removed input authority', () => {
  const f = actorIdFixture();
  const unrelated = 'Please make the page header blue.';
  f.verification.sources[0].text = unrelated;
  f.originals = [unrelated];
  assert.equal(adapt(f), undefined);
});

test('review bindings cannot be borrowed from another operation, field, role, identity or source', () => {
  for (const alter of [
    f => { f.review.operation = 'change'; },
    f => { f.review.roles = ['viewer']; },
    f => { f.review.mappings[0].field = 'qty'; },
    f => { f.review.mappings[0].entity = 'other'; },
    f => { f.review.mappings[0].column = 'qty'; },
    f => { f.review.mappings[0].value = ['actor.attr', 'origin']; },
    f => { f.review.source = 'missing'; },
    f => { f.review.quote = 'not in source'; },
    f => { f.review.decision = 'unknown'; },
  ]) {
    const f = actorIdFixture();
    alter(f);
    assert.equal(adapt(f), undefined);
  }
});

test('production preservation rejects changed input authority without an independent review', () => {
  const f = actorIdFixture();
  assert.throws(() => preserveBusiness({ contract: f.before }, { contract: f.after, verification: f.verification },
    { originals: f.originals }), error => error.code === 'BUSINESS_REGRESSION');
});
