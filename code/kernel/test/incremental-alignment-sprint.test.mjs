import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateCandidate, generateTurn } from '../gen/pipeline.mjs';
import { alice, example, now } from './example.mjs';
import { tempFile } from './database.mjs';

const ok = id => ({ status: 'ok', id });
const denied = { status: 'denied', code: 'GUARD', ruleId: 'create' };

function limited(max = 4) {
  const contract = example();
  contract.sources[0].text = 'Members can add up to four items and read their own entries.';
  contract.commands[0].guard = ['lte', ['input', 'qty'], max];
  contract.commands[0].ensures = [['lte', ['row', 'qty'], max]];
  contract.queries[0].fields = ['_id', 'qty'];
  contract.scenarios = [{ id: 'existing', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 6 }, expect: max >= 6 ? ok(1) : denied },
  ] }];
  return contract;
}

function independent(limit) {
  return { actors: { a: { roles: ['member'] } }, scenarios: [{
    id: 'boundary', sources: ['s1'], actor: 'a', steps: [
      { command: 'create', input: { qty: limit }, expect: { id: 1 } },
      { command: 'create', input: { qty: limit + 1 }, expect: { reject: 'GUARD' } },
      { query: 'own', expect: { rows: [{ _id: 1, qty: limit }] } },
    ],
  }] };
}

test('single-entity revision repairs the current candidate without losing its original patch', async t => {
  const previous = { contract: limited(), extern: {}, html: '<!doctype html><html><body></body></html>' };
  previous.contract.scenarios.push({ id: 'seeded', sources: ['request'],
    initial: { item: [{ _id: 1, _rev: 1, _createdAt: now, _createdBy: 'a', qty: 3, active: true }] },
    steps: [{ actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } }] });
  const original = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
    { at: ['commands', 'change', 'guard', 2], from: 0, to: 2 },
  ];
  const repair = [
    { at: ['commands', 'create', 'guard', 2], from: 5, to: 6 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 5, to: 6 },
    { at: ['scenarios', 'existing', 'steps', 0, 'expect'], from: denied, to: ok(1) },
  ];
  const calls = [];
  let contractCalls = 0, expectationCalls = 0;
  let node = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const result = await generateTurn({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow up to six items.', sources: previous.contract.sources,
    async ask(stage, prompt, data, retry, options) {
      calls.push({ stage, prompt, data: structuredClone(data), retry, options });
      if (stage === 'contract') return JSON.stringify({ ruleEdits: ++contractCalls === 1 ? original : repair });
      if (stage === 'expectation') {
        if (++expectationCalls > 1) return JSON.stringify({ verdict: 'unresolved' });
        const doc = independent(6);
        doc.scenarios[0].sources = ['s2'];
        return JSON.stringify(doc);
      }
      throw new Error(`unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.commands[0].guard[2], 6);
  assert.equal(result.contract.commands[0].ensures[0][2], 6);
  assert.equal(result.contract.commands[1].guard[2], 2);
  assert.deepEqual(result.contract.scenarios.find(s => s.id === 'seeded'), previous.contract.scenarios[1]);
  const revision = calls.filter(c => c.stage === 'contract')[1];
  assert.equal(revision.data.previous.contract.commands[0].guard[2], 5);
  assert.equal(contractCalls, 2);
});

test('a stale patch value is diagnosed against the current candidate and retried without losing it', async t => {
  const previous = { contract: limited(), extern: {}, html: '<!doctype html><html><body></body></html>' };
  const first = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
  ];
  const repair = [
    { at: ['commands', 'create', 'guard', 2], from: 5, to: 6 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 5, to: 6 },
    { at: ['scenarios', 'existing', 'steps', 0, 'expect'], from: denied, to: ok(1) },
  ];
  const calls = [];
  let node = 0, contractCalls = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const result = await generateTurn({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow up to six items.', sources: previous.contract.sources,
    async ask(stage, prompt, data) {
      calls.push({ stage, data: structuredClone(data) });
      if (stage === 'contract') {
        contractCalls++;
        if (contractCalls === 1) return JSON.stringify({ ruleEdits: first });
        if (contractCalls === 2) return JSON.stringify({ ruleEdits: [{ ...repair[0], from: 4 }, ...repair.slice(1)] });
        return JSON.stringify({ ruleEdits: repair });
      }
      if (stage === 'expectation') {
        const doc = independent(6);
        doc.scenarios[0].sources = ['s2'];
        return JSON.stringify(doc);
      }
      throw new Error(`unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.commands[0].guard[2], 6);
  assert.equal(contractCalls, 3);
  const retry = calls.filter(c => c.stage === 'contract')[2].data;
  assert.equal(retry.previous.contract.commands[0].guard[2], 5);
  assert.equal(retry.failure.patchError.actual, 5);
  assert.equal(retry.failure.patchError.path, 'ruleEdits[0]');
  assert.equal(JSON.parse(retry.failure.previousPatch).ruleEdits[0].from, 4);
});

test('exhausted patch retries return the exact path and expected base value', async t => {
  const previous = { contract: limited(), extern: {}, html: '<!doctype html><html><body></body></html>' };
  const original = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
  ];
  let node = 0, contractCalls = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const candidate = await generateCandidate({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow up to six items.', sources: previous.contract.sources,
    async ask(stage) {
      assert.equal(stage, 'contract');
      return JSON.stringify({ ruleEdits: ++contractCalls === 1 ? original : [
        { at: ['commands', 'create', 'guard', 2], from: 4, to: 6 },
      ] });
    },
  });
  const result = await candidate.revise({ code: 'EXPECTATION_MISMATCH', disagreements: [{
    scenario: 'boundary', step: 1, command: 'create', sources: ['Allow up to six items.'],
  }] });
  assert.equal(result.error, 'RULE_EDIT_INVALID');
  assert.equal(result.diagnostic.path, 'ruleEdits[0]');
  assert.equal(result.diagnostic.actual, 5);
  assert.equal(contractCalls, 3);
});

test('a second independent mismatch applies its patch to the first repaired candidate', async t => {
  const previous = { contract: limited(), extern: {}, html: '<!doctype html><html><body></body></html>' };
  const drafts = [
    [
      { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
      { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
      { at: ['commands', 'change', 'guard', 2], from: 0, to: 2 },
    ],
    [
      { at: ['commands', 'create', 'guard', 2], from: 5, to: 6 },
      { at: ['commands', 'create', 'ensures', 0, 2], from: 5, to: 6 },
      { at: ['scenarios', 'existing', 'steps', 0, 'expect'], from: denied, to: ok(1) },
    ],
    [{ at: ['commands', 'change', 'guard', 2], from: 2, to: 0 }],
  ];
  const contractInputs = [];
  let node = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const result = await generateTurn({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow six items and allow increasing by one.', sources: previous.contract.sources,
    async ask(stage, prompt, data) {
      if (stage === 'contract') {
        contractInputs.push(structuredClone(data));
        const edits = drafts.shift();
        assert.ok(edits, 'unexpected contract revision');
        return JSON.stringify({ ruleEdits: edits });
      }
      if (stage === 'expectation') {
        const doc = independent(6);
        doc.scenarios[0].sources = ['s2'];
        doc.scenarios[0].steps.splice(2, 0, { command: 'change', input: { id: 1, delta: 1 }, expect: { id: 1 } });
        doc.scenarios[0].steps[3].expect.rows[0].qty = 7;
        return JSON.stringify(doc);
      }
      throw new Error(`unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.commands[0].guard[2], 6);
  assert.equal(result.contract.commands[1].guard[2], 0);
  assert.equal(contractInputs.length, 3);
  assert.equal(contractInputs[2].previous.contract.commands[0].guard[2], 6);
  assert.equal(contractInputs[2].previous.contract.commands[1].guard[2], 2);
});

test('repair cannot trade an already passing privacy check for a new boundary', async t => {
  const previous = { contract: limited(), extern: {}, html: '<!doctype html><html><body></body></html>' };
  const original = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
  ];
  const unsafeRepair = [
    { at: ['commands', 'create', 'guard', 2], from: 5, to: 6 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 5, to: 6 },
    { at: ['scenarios', 'existing', 'steps', 0, 'expect'], from: denied, to: ok(1) },
    { at: ['queries', 'own', 'where'], from: ['eq', ['row', '_createdBy'], ['actor.id']], to: true },
  ];
  let node = 0, contractCalls = 0, expectationCalls = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const result = await generateTurn({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow up to six items; each member still reads only their own.', sources: previous.contract.sources,
    async ask(stage) {
      if (stage === 'contract') return JSON.stringify({ ruleEdits: ++contractCalls === 1 ? original : unsafeRepair });
      if (stage === 'expectation') {
        if (++expectationCalls > 1) return JSON.stringify({ verdict: 'unresolved' });
        const doc = independent(6);
        doc.actors.b = { roles: ['member'] };
        doc.scenarios[0].sources = ['s2'];
        doc.scenarios.unshift({ id: 'privacy', sources: ['s2'], steps: [
          { actor: 'a', command: 'create', input: { qty: 3 }, expect: { id: 1 } },
          { actor: 'b', query: 'own', expect: { rows: [] } },
        ] });
        return JSON.stringify(doc);
      }
      throw new Error(`unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.verification.aligned, false);
  assert.equal(result.verification.revisionError, 'INDEPENDENT_REGRESSION');
  assert.deepEqual(result.contract.queries[0].where, ['eq', ['row', '_createdBy'], ['actor.id']]);
  assert.equal(result.contract.commands[0].guard[2], 5);
});

test('the same local repair works for a single booking duration boundary', async t => {
  const contract = example();
  contract.sources[0].text = 'Members can book up to twenty minutes and read their own bookings.';
  contract.entities[0].id = 'booking';
  contract.entities[0].fields[0] = { id: 'duration', type: 'integer', required: true, min: 0, max: 60 };
  contract.commands = [{ ...contract.commands[0],
    input: [{ id: 'duration', type: 'integer', required: true }],
    guard: ['lte', ['input', 'duration'], 20],
    effects: [{ op: 'insert', entity: 'booking', set: { duration: ['input', 'duration'] } }],
    modifies: ['booking.duration', 'booking.active'],
  }];
  contract.queries[0].entity = 'booking';
  contract.queries[0].fields = ['_id', 'duration'];
  contract.invariants = [];
  contract.scenarios = [{ id: 'long', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { duration: 31 }, expect: denied },
  ] }];
  const previous = { contract, extern: {}, html: '<!doctype html><html><body></body></html>' };
  const drafts = [
    [{ at: ['commands', 'create', 'guard', 2], from: 20, to: 29 }],
    [{ at: ['commands', 'create', 'guard', 2], from: 29, to: 30 }],
  ];
  let node = 0, contractCalls = 0;
  const orchestration = { inspect: async () => ({ controls: [] }), decide() {}, start() { return `node-${++node}`; }, end() {} };
  const result = await generateTurn({ dir: dirname(tempFile(t)), previous, orchestration, conversation: true,
    text: 'Allow bookings of at most thirty minutes.', sources: previous.contract.sources,
    async ask(stage) {
      if (stage === 'contract') { contractCalls++; return JSON.stringify({ ruleEdits: drafts.shift() }); }
      if (stage === 'expectation') return JSON.stringify({ actors: { a: { roles: ['member'] } }, scenarios: [{
        id: 'duration', sources: ['s2'], actor: 'a', steps: [
          { command: 'create', input: { duration: 30 }, expect: { id: 1 } },
          { command: 'create', input: { duration: 31 }, expect: { reject: 'GUARD' } },
          { query: 'own', expect: { rows: [{ _id: 1, duration: 30 }] } },
        ],
      }] });
      throw new Error(`unexpected stage: ${stage}`);
    },
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.commands[0].guard[2], 30);
  assert.equal(contractCalls, 2);
});
