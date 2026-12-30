import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { healPreservationRegression } from '../gen/plan-and-revise.mjs';
import { createMeter } from '../gen/usage.mjs';
import { preserveBusiness } from '../../server/core/kernel-preservation.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

const viewer = { id: 'v', roles: ['viewer'] };
const source = 'Members create items. Members and viewers can read each item and its quantity.';
const create = { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } };
const memberRead = { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } };
const viewerRead = { actor: viewer, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } };
const viewerDenied = { actor: viewer, command: 'create', input: { qty: 3 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'create' } };

function setup(text = source) {
  const before = example();
  before.queries[0].fields = ['_id', 'qty'];
  before.queries[0].where = true;
  before.scenarios = [];
  const after = structuredClone(before);
  after.queries[0].roles = ['member', 'viewer'];
  const verification = {
    now: '2026-01-01T00:00:00.000Z', sources: [{ id: 's1', text }],
    scenarios: [{ id: 'oldCheck', sources: ['s1'], steps: [create, memberRead, viewerDenied] }],
    passedIds: ['oldCheck'], aligned: true, disagreements: [],
  };
  const checked = { contract: after, verification, extern: {}, report: { passed: true } };
  let reason;
  try { preserveBusiness({ contract: before }, checked, { originals: [text] }); }
  catch (error) { reason = error; }
  assert.equal(reason?.diagnostic?.reason, 'UNVERIFIED_ROLE');
  return { before, checked, reason, text };
}

function reply(viewerOutcome = 'visible', quote = source) {
  const read = viewerOutcome === 'visible'
    ? { rows: [{ _id: 1, qty: 2 }] }
    : viewerOutcome === 'denied' ? { reject: 'ROLE' } : null;
  return {
    actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } },
    roleEvidence: read ? [{ role:'viewer', effect:viewerOutcome === 'visible' ? 'allow' : 'deny', source:'s1', quote }] : [],
    scenarios: [{ id: 'extra', sources: ['s1'], steps: [
      { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
      { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
      ...(read ? [{ actor: 'v', query: 'own', expect: read }] : []),
      { actor: 'v', command: 'create', input: { qty: 3 }, expect: { reject: 'ROLE' } },
      { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
    ] }],
  };
}

async function recover(t, data, output, options = {}) {
  const dir = dirname(tempFile(t));
  const calls = [];
  const preservation = { status: 'rejected', reason: data.reason };
  const ledger = createCoordLedger();
  const orchestration = { preserve: candidate => preserveBusiness(
    { contract: data.before }, candidate, { originals: [data.text] },
  ) };
  const result = await healPreservationRegression({
    preservation, ledger, lane: 'lane-3-local-rule', totalPeerFixes: options.totalPeerFixes ?? 0, maxFixRounds: options.maxFixRounds ?? 1,
    checked: data.checked, dir, initial: data.checked, sources: data.sources ?? [{ text: data.text }],
    previous: { contract: data.before }, orchestration,
    execution: { ask() { return async (stage, instruction, input, retry) => {
      calls.push({ stage, instruction, input, retry });
      return typeof output === 'string' ? output : JSON.stringify(output);
    }; } },
    async revise() { throw new Error('missing evidence must not revise the contract'); },
  });
  return { result, calls, preservation, dir };
}

test('a missing new-role check is replayed without changing the contract and held for source review', async t => {
  const data = setup();
  const { result, calls, preservation } = await recover(t, data, reply());
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_REVIEW_REQUIRED');
  assert.equal(result.preservation.status, 'fulfilled');
  assert.deepEqual(result.checked.contract, data.checked.contract);
  assert.ok(result.checked.verification.passedIds.includes('oldCheck'));
  assert.ok(result.checked.verification.scenarios.some(s => s.steps.some(step =>
    step.query === 'own' && step.actor.roles.includes('viewer') && step.expect.rows?.length)));
  assert.equal(calls.length, 2, JSON.stringify(preservation.reason?.diagnostic));
  assert.equal(calls[0].stage, 'expectation');
  assert.ok(calls[0].input.commands.every(op => !Object.hasOwn(op, 'roles')));
  assert.ok(calls[0].input.queries.every(op => !Object.hasOwn(op, 'roles')));
});

test('absence of a supported positive role check stays blocked with role and field location', async t => {
  const data = setup('Members can create and read items; viewer access is undecided.');
  const { result, calls, preservation } = await recover(t, data, reply('omitted'));
  assert.equal(result.healed, false);
  assert.equal(calls.length, 1, JSON.stringify(preservation.reason?.diagnostic));
  assert.equal(preservation.reason.diagnostic.reason, 'UNVERIFIED_ROLE');
  assert.deepEqual(preservation.reason.diagnostic.roles, ['viewer']);
  assert.deepEqual(preservation.reason.diagnostic.fields, ['_id', 'qty']);
});

test('an independently expected role denial exposes a conflict and is not rewritten into approval', async t => {
  const data = setup('Members can read items; viewers must not read them.');
  const { result, calls, preservation, dir } = await recover(t, data, reply('denied', data.text));
  assert.equal(result.healed, false);
  assert.equal(calls.length, 1);
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_CONFLICT');
  assert.equal(preservation.reason.diagnostic.rule, 'queries.own');
  assert.equal(preservation.reason.diagnostic.role, 'viewer');
  assert.equal(preservation.reason.diagnostic.expected.code, 'ROLE');
  assert.equal(preservation.reason.diagnostic.actual.status, 'ok');
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'preservation-failure.json'), 'utf8')), preservation.reason.diagnostic);
});

test('an empty, unpassed, or already-authorized multi-role read does not prove the new role', () => {
  for (const kind of ['empty', 'unpassed', 'mixed']) {
    const data = setup();
    const step = structuredClone(viewerRead);
    if (kind === 'empty') step.expect.rows = [];
    if (kind === 'mixed') step.actor.roles = ['member', 'viewer'];
    data.checked.verification.scenarios.push({ id:'extra', sources:['s1'], steps:[step] });
    if (kind !== 'unpassed') data.checked.verification.passedIds.push('extra');
    assert.throws(() => preserveBusiness({ contract:data.before }, data.checked, { originals:[data.text] }),
      error => error.diagnostic?.reason === 'UNVERIFIED_ROLE' && error.diagnostic?.role === 'viewer');
  }
});

test('a successful assertion attributed only to an old unrelated source does not prove a current grant', async t => {
  const data = setup('Current change does not grant viewers access.');
  const old = 'An older unrelated note.';
  data.checked.verification.sources = [{ id:'s1', text:old }, { id:'s2', text:data.text }];
  data.sources = [{ text:old }, { text:data.text }];
  try { preserveBusiness({ contract:data.before }, data.checked, { originals:[data.text] }); }
  catch (error) { data.reason = error; }
  const { result, calls, preservation } = await recover(t, data, reply('visible', old));
  assert.equal(calls.length, 1);
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.reason, 'UNVERIFIED_ROLE');
  assert.equal(preservation.reason.diagnostic.role, 'viewer');
  assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_EVIDENCE_UNGROUNDED');
});

test('a stale passing plan stops before asking for new evidence', async t => {
  const data = setup();
  data.checked.contract.commands[0].guard = false;
  const { result, calls, preservation } = await recover(t, data, reply());
  assert.equal(result.healed, false);
  assert.equal(calls.length, 0);
  assert.equal(preservation.reason.diagnostic.recovery, 'PRESERVATION_PLAN_CHANGED');
});

test('a fabricated quotation or missing role evidence cannot turn the candidate role table into authorization', async t => {
  const text = 'Members can read items; viewers must not read them.';
  for (const makeReply of [() => reply('visible', 'Viewers may read all items.'), () => {
    const unsupported = reply('visible', text);
    unsupported.roleEvidence = [];
    return unsupported;
  }]) {
    const data = setup(text);
    const { result, calls, preservation } = await recover(t, data, makeReply());
    assert.equal(result.healed, false);
    assert.equal(calls.length, 1);
    assert.equal(preservation.reason.diagnostic.reason, 'UNVERIFIED_ROLE');
    assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_EVIDENCE_UNGROUNDED');
  }
});

test('a verbatim denial mislabeled as an allowance cannot be promoted by the supplemental verifier', async t => {
  const data = setup('Members can read items; viewers must not read them.');
  const { result, preservation } = await recover(t, data, reply('visible', data.text));
  assert.equal(result.healed, false);
  assert.equal(result.preservation.status, 'fulfilled');
  assert.equal(preservation.reason.diagnostic.reason, 'ROLE_EVIDENCE_REVIEW_REQUIRED');
  assert.equal(preservation.reason.diagnostic.rule, 'queries.own');
  assert.equal(preservation.reason.diagnostic.role, 'viewer');
});

test('setup steps in a supplemental plan cannot authorize another new operation', async t => {
  const data = setup();
  data.checked.contract.queries.push({ ...structuredClone(data.checked.contract.queries[0]), id:'otherItems', roles:['viewer'] });
  const extra = reply();
  extra.scenarios[0].steps.push({ actor:'v', query:'otherItems', expect:{ rows:[{ _id:1, qty:2 }] } });
  const { result, preservation } = await recover(t, data, extra);
  assert.equal(result.healed, false);
  assert.equal(preservation.reason.diagnostic.rule, 'queries.own');
  assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_EVIDENCE_UNGROUNDED');
  assert.equal(preservation.reason.diagnostic.role, 'viewer');
});

test('a colliding supplemental scenario is renamed without replacing the existing case', async t => {
  const data = setup();
  const extra = reply();
  extra.scenarios[0].id = 'oldCheck';
  const { result } = await recover(t, data, extra);
  assert.equal(result.healed, false);
  assert.equal(result.preservation.status, 'fulfilled');
  assert.deepEqual(result.checked.verification.scenarios.map(s => s.id), ['oldCheck', 'additional_oldCheck']);
  assert.deepEqual(result.checked.verification.scenarios[0], data.checked.verification.scenarios[0]);
});

test('invalid independent output is bounded to one format retry; exhausted budget makes no calls', async t => {
  const data = setup();
  const invalid = await recover(t, data, '{');
  assert.equal(invalid.result.healed, false);
  assert.deepEqual(invalid.calls.map(call => call.retry), [0, 1]);
  assert.equal(invalid.preservation.reason.diagnostic.recovery, 'EXPECTATION_INVALID');
  const exhausted = await recover(t, setup(), reply(), { totalPeerFixes:1 });
  assert.equal(exhausted.result.healed, false);
  assert.equal(exhausted.calls.length, 0);
  assert.equal(exhausted.result.totalPeerFixes, 1);
});

test('legacy unlocalized role diagnostics are not sent to contract revision', async t => {
  const data = setup();
  delete data.reason.diagnostic.roles;
  const { result, calls, preservation } = await recover(t, data, reply());
  assert.equal(result.healed, false);
  assert.equal(calls.length, 0);
  assert.equal(preservation.reason.diagnostic.recovery, 'ROLE_DETAILS_UNAVAILABLE');
});

test('no current original or answer means no evidence request and no contract revision', async t => {
  const data = setup();
  data.reason.diagnostic.sourceIds = [];
  const { result, calls, preservation } = await recover(t, data, reply());
  assert.equal(result.healed, false);
  assert.equal(calls.length, 0);
  assert.equal(preservation.reason.diagnostic.recovery, 'CURRENT_SOURCE_UNAVAILABLE');
});

test('the verifier and source review calls are metered as simulated usage, including a denial and unchanged readback', async t => {
  const data = setup();
  const dir = dirname(tempFile(t));
  let simulatedCalls = 0;
  const meter = createMeter(dir, { async chat() {
    simulatedCalls++;
    return { content:JSON.stringify(reply()), usage:{ prompt_tokens:43, completion_tokens:17, total_tokens:60 } };
  } });
  const send = meter.forLevel('V');
  const result = await healPreservationRegression({
    preservation:{ status:'rejected', reason:data.reason }, ledger:createCoordLedger(), lane:'lane-3-local-rule',
    totalPeerFixes:0, maxFixRounds:1, checked:data.checked, initial:data.checked, dir,
    sources:[{ text:data.text }], previous:{ contract:data.before },
    execution:{ ask:() => send },
    orchestration:{ preserve:candidate => preserveBusiness({ contract:data.before }, candidate, { originals:[data.text] }) },
    async revise() { throw new Error('unexpected revision'); },
  });
  assert.equal(result.healed, false);
  assert.equal(result.preservation.status, 'fulfilled');
  assert.equal(simulatedCalls, 2);
  assert.equal(meter.summary().mode, 'simulated');
  assert.equal(meter.summary().calls, 2);
  assert.equal(meter.summary().tokens, 120);
  const action = result.checked.verification.actions.find(a => a.group === 'commands' && a.id === 'create' && a.role === 'viewer');
  assert.ok(action.denied >= 1 && action.unchanged >= 1);
});
