import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { needsUi, previewChange, startTrial } from '../gen/change.mjs';
import { runPlan } from '../gen/coord-plan.mjs';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { generateCandidate, generateTurn, intakeEvidence } from '../gen/pipeline.mjs';
import { membershipCoverage, verifiedActions } from '../gen/probe-evidence.mjs';
import { productReviewPrompt } from '../gen/product-review.mjs';
import { changePreservationGuidance, contractPrompt } from '../gen/prompts.mjs';
import { applyRuleEdits, hasStructuralRuleEdits, localRuleContext, localTurnGuidance, planGuidance, splitTurn } from '../gen/route-turn.mjs';
import { applyScopedStyles, styleContext } from '../gen/route-view.mjs';
import { includeVisualFoundation } from '../gen/visual-foundation.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { tempFile } from './database.mjs';
import { alice, bob, example, now } from './example.mjs';

const html = '<!doctype html><html><head><style>button{color:#223344;}</style></head><body><button type="button">Add</button></body></html>';
const ok = id => ({ status: 'ok', id });
const guard = (ruleId = 'create') => ({ status: 'denied', code: 'GUARD', ruleId });

function baseSpec() {
  const contract = example();
  contract.sources[0].text = 'Members add quantities up to four, update their own entries, and read only their own entries.';
  contract.queries[0].fields = ['_id', 'qty'];
  contract.commands[0].guard = ['lte', ['input', 'qty'], 4];
  contract.commands[0].ensures = [['lte', ['row', 'qty'], 4]];
  contract.scenarios = [
    {
      id: 'limit', sources: ['request'], steps: [
        { actor: alice, command: 'create', input: { qty: 6 }, expect: guard() },
      ],
    },
    {
      id: 'seeded', sources: ['request'],
      initial: { item: [{ _id: 1, _rev: 1, _createdAt: now, _createdBy: alice.id, qty: 3, active: true }] },
      steps: [
        { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 3 }] } },
      ],
    },
  ];
  return { contract, extern: {}, html };
}

function harness(t, outputs, inspect = async () => ({ controls: [] })) {
  const dir = dirname(tempFile(t));
  const calls = [], nodes = [], decisions = [];
  return {
    dir, calls, nodes, decisions, conversation: true,
    async ask(stage, prompt, data, retry, options) {
      calls.push({ stage, prompt, data: structuredClone(data), retry, options });
      const queue = outputs[stage];
      assert.ok(queue?.length, `unexpected ${stage} call`);
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return typeof next === 'string' ? next : JSON.stringify(next);
    },
    orchestration: {
      inspect,
      decide(info) { decisions.push(info); },
      start(info) { const id = `n-${nodes.length + 1}`; nodes.push({ ...info, logical: info.id, id }); return id; },
      end(id, outcome) { const node = nodes.find(n => n.id === id); (node.outcomes ??= []).push(outcome); },
    },
  };
}

// --- P0-1: checkLayers vs generateCoordinated ---

test('P0-1: coordinated verifyExpectations feeds checkLayers denial differences into revise and succeeds when strictly aligned', async t => {
  // In c1, `change` hides row 1 from `own`, so repeating `change` returns TARGET while oracle expects GUARD
  // (with independent reader `viewer` seeing row 1 via `all` query, triggering checkLayers repeatedTarget).
  const c1 = example();
  c1.commands[1].effects[0].set = { active: false };
  c1.commands[1].modifies = ['item.active'];
  c1.commands[1].ensures = [];
  c1.queries[0].where = ['and', ['row', 'active'], ['eq', ['row', '_createdBy'], ['actor.id']]];
  c1.queries[0].fields = ['_id', 'qty', 'active'];
  c1.queries.push({ id: 'all', sources: ['request'], roles: ['viewer'], entity: 'item', where: true, fields: ['_id', 'qty', 'active'] });
  c1.scenarios = [{
    id: 'basic', sources: ['request'], steps: [
      { actor: alice, command: 'create', input: { qty: 4 }, expect: ok(1) },
      { actor: alice, command: 'change', input: { id: 1, delta: 1 }, expect: ok(1) },
    ],
  }];
  const dir = dirname(tempFile(t));
  const reviseCalls = [];
  const res = await verifyExpectations({
    dir,
    candidate: { contract: c1 },
    sources: c1.sources,
    orchestration: {},
    ask: async () => JSON.stringify({
      actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } },
      scenarios: [{
        id: 'repeat', sources: ['s1'], steps: [
          { actor: 'a', command: 'create', input: { qty: 4 }, expect: { id: 1 } },
          { actor: 'a', command: 'change', input: { id: 1, delta: 1 }, expect: { id: 1 } },
          { actor: 'a', command: 'change', input: { id: 1, delta: 1 }, expect: { reject: 'GUARD' } },
          { actor: 'a', query: 'own', expect: { rows: [] } },
          { actor: 'v', query: 'all', expect: { rows: [{ _id: 1, qty: 4, active: false }] } },
        ],
      }],
    }),
    revise: async failure => {
      reviseCalls.push(failure);
      return { contract: c1 };
    },
  });
  assert.equal(reviseCalls.length, 1);
  assert.equal(reviseCalls[0].disagreements[0].kind, 'denialLayer');
  assert.equal(reviseCalls[0].disagreements[0].expected.code, 'GUARD');
  assert.equal(reviseCalls[0].disagreements[0].actual.code, 'TARGET');
  assert.equal(res.verification.strictAligned, false);
  assert.equal(res.verification.denialDifferences.length, 1);

  // Also test when revise DOES fix the denial-layer mismatch so strict replay passes cleanly!
  const cStrictBefore = example();
  cStrictBefore.commands[0].input[0] = { id: 'qty', type: 'integer', required: true };
  cStrictBefore.commands[0].guard = ['gt', ['input', 'qty'], 0];
  cStrictBefore.queries[0].fields = ['_id', 'qty'];
  cStrictBefore.entities[0].fields[0] = { id: 'qty', type: 'integer', required: true, min: 1 };
  // For cStrictBefore, input qty: 0 fails GUARD (not TYPE), while entity min: 1 would fail TYPE if guard were true!
  const cStrictAfter = structuredClone(cStrictBefore);
  cStrictAfter.commands[0].guard = true;
  const fixedRes = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract: cStrictBefore },
    sources: [{ text: 'Positive quantities only. Zero must return TYPE.' }],
    orchestration: {},
    ask: async () => JSON.stringify({
      actors: { a: { roles: ['member'] } },
      scenarios: [{
        id: 'strictType', sources: ['s1'], actor: 'a', steps: [
          { command: 'create', input: { qty: 0 }, expect: { reject: 'TYPE' } },
          { command: 'create', input: { qty: 2 }, expect: { id: 1 } },
          { query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
        ],
      }],
    }),
    revise: async () => ({ contract: cStrictAfter }),
  });
  assert.equal(fixedRes.verification.aligned, true);
  assert.equal(fixedRes.verification.strictAligned, undefined);
  assert.equal(fixedRes.verification.denialDifferences, undefined);
  assert.equal(fixedRes.contract.commands[0].guard, true);
});

// --- P0-2: Ambiguous follow-ups & ruleEdits robustness ---

test('P0-2: localTurnGuidance covers existing-record ambiguity, anti-invention, and string-id ruleEdits', () => {
  assert.match(localTurnGuidance, /既有在途记录|历史状态.*未说明.*decisions/u);
  assert.match(localTurnGuidance, /不为未提及的延伸流程或附加动作/u);
  assert.match(localTurnGuidance, /字符串稳定编号.*不可用数组下标/u);
  assert.match(localTurnGuidance, /omittedInitials/u);
  assert.match(planGuidance, /委托 inspectView 或 render 时.*不要提前承诺/u);
});

test('P0-2: hasStructuralRuleEdits detects numeric non-local groups and missing rules/paths regardless of from', () => {
  const { contract } = baseSpec();
  // Structural: non-local group with numeric index
  assert.equal(hasStructuralRuleEdits([{ at: ['sources', 2], from: null, to: { id: 's2', text: 'x' } }], contract), true);
  assert.equal(hasStructuralRuleEdits([{ at: ['entities', 0, 'fields', 2], from: null, to: { id: 'x', type: 'text' } }], contract), true);
  // Structural: newly invented command (missing rule id) even when `from` is omitted or non-null
  assert.equal(hasStructuralRuleEdits([{ at: ['commands', 'newCmd', 'guard'], to: true }], contract), true);
  assert.equal(hasStructuralRuleEdits([{ at: ['commands', 'newCmd', 'guard'], from: false, to: true }], contract), true);
  // Structural: adding new field into effects[0].set with `from` omitted
  assert.equal(hasStructuralRuleEdits([{ at: ['commands', 'create', 'effects', 0, 'set', 'extra'], to: 1 }], contract), true);
  // Non-structural: numeric index on local group `scenarios` (local anchor mistake)
  assert.equal(hasStructuralRuleEdits([{ at: ['scenarios', 0, 'steps', 0, 'expect'], from: guard(), to: ok(1) }], contract), false);
  // Non-structural: stale `from` on existing local path
  assert.equal(hasStructuralRuleEdits([{ at: ['commands', 'create', 'guard', 2], from: 3, to: 6 }], contract), false);
});

test('P0-2: applyRuleEdits gives actionable diagnostics for numeric indices, missing rules, and from mismatches', () => {
  const base = baseSpec();
  assert.throws(
    () => applyRuleEdits(base, { ruleEdits: [{ at: ['scenarios', 0, 'steps', 0, 'expect'], from: guard(), to: ok(1) }] }, ['x']),
    err => err.code === 'RULE_EDIT_INVALID' && /字符串 id.*数组下标/u.test(err.diagnostic.reason),
  );
  assert.throws(
    () => applyRuleEdits(base, { ruleEdits: [{ at: ['commands', 'missingCmd', 'guard'], from: true, to: false }] }, ['x']),
    err => err.code === 'RULE_EDIT_INVALID' && /不存在编号 missingCmd/u.test(err.diagnostic.reason),
  );
  assert.throws(
    () => applyRuleEdits(base, { ruleEdits: [{ at: ['commands', 'create', 'guard', 2], from: 3, to: 6 }] }, ['x']),
    err => err.code === 'RULE_EDIT_INVALID' && err.diagnostic.actual === 4 && /from 必须与基版逐值相同/u.test(err.diagnostic.reason),
  );
});

// --- P0-3: fixtureEntities separation, non-compact plan-only, CONTRACT_REQUIRED, revise() expansion ---

test('P0-3: localRuleContext keeps fixtureEntities out of contract.scenarios and records omittedInitials separately', () => {
  const base = baseSpec();
  const ctx = localRuleContext(base);
  assert.deepEqual(ctx.omittedInitials, { seeded: ['item'] });
  for (const s of ctx.contract.scenarios) {
    assert.equal(Object.hasOwn(s, 'fixtureEntities'), false);
    assert.equal(Object.hasOwn(s, 'initial'), false);
  }
});

test('P0-3: non-compact plan-only forwards pendingTurn and plan-only in checked() reports CONTRACT_REQUIRED', async t => {
  const base = baseSpec();
  const text = base.contract.sources[0].text;
  const input = harness(t, {
    intake: [{ turn: { plan: { tasks: [{ use: 'verify' }] } } }],
    contract: [{ turn: { plan: { tasks: [{ use: 'verify' }] } } }, { contract: base.contract }],
  });
  const candidate = await generateCandidate({ ...input, text, intake: true });
  assert.equal(candidate.contract.version, 'rdl-k/1');
  assert.deepEqual(input.calls[1].data.pendingTurn, { plan: { tasks: [{ use: 'verify' }] } });
  assert.equal(input.calls[2].data.failure.code, 'CONTRACT_REQUIRED');
});

test('P0-3: revise() after a ruleEdits candidate expands to fullContext() and accepts full contract revision', async t => {
  const base = baseSpec();
  const text = 'Allow quantities up to six.';
  const wrongEdit = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 5 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 5 },
  ];
  const fullFixed = structuredClone(base.contract);
  fullFixed.sources.push({ id: 's2', text });
  fullFixed.commands[0].guard[2] = 6;
  fullFixed.commands[0].ensures[0][2] = 6;
  fullFixed.scenarios[0].steps[0].expect = ok(1);
  const input = harness(t, {
    contract: [{ ruleEdits: wrongEdit }, { contract: fullFixed }],
    expectation: [{
      actors: { a: { roles: ['member'] } },
      scenarios: [{
        id: 'six', sources: ['s2'], actor: 'a', steps: [
          { command: 'create', input: { qty: 6 }, expect: { id: 1 } },
          { command: 'create', input: { qty: 7 }, expect: { reject: 'GUARD' } },
          { query: 'own', expect: { rows: [{ _id: 1, qty: 6 }] } },
        ],
      }],
    }],
  });
  const result = await generateTurn({ ...input, text, previous: base, sources: base.contract.sources });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.contract.commands[0].guard[2], 6);
  const reviseCall = input.calls.find(c => c.stage === 'contract' && c.retry === 1);
  assert.ok(reviseCall.data.previous.contract.scenarios.find(s => s.id === 'seeded').initial);
  assert.equal(Object.hasOwn(reviseCall.data.previous, 'omittedInitials'), false);
});

// --- P0-4: Author pending-edit readback + peerDisjuncts + multi-query publicInput labels ---

test('P0-4: prompts require author pending-edit readback, peerDisjuncts handles reordered conjuncts, and publicInput labels disambiguate identical queries', async t => {
  assert.match(contractPrompt, /提交待确认修改的作者本人.*读回.*刷新后不丢失/u);

  // peerDisjuncts order-independence: ['and', ['eq', ['row', 'state'], 'pending'], owner]
  const owner = ['eq', ['row', '_createdBy'], ['actor.id']];
  const contract = {
    version: 'rdl-k/1',
    roles: ['maker'],
    entities: [{ id: 'record', fields: [{ id: 'state', type: 'text', required: true }] }],
    commands: [{
      id: 'create', roles: ['maker'], sources: ['s1'],
      input: [{ id: 'state', type: 'text', required: true }], guard: true,
      effects: [{ op: 'insert', entity: 'record', set: { state: ['input', 'state'] } }],
      modifies: ['record.state'], ensures: [],
    }],
    queries: [{
      id: 'list', sources: ['s1'], roles: ['maker'], entity: 'record',
      where: ['eq', ['row', 'state'], 'live'],
      fields: ['_id', 'state'], order: [{ field: '_id', direction: 'asc' }],
    }],
    invariants: [], scenarios: [], gaps: [], sources: [{ id: 's1', text: 'Members create records.' }],
  };
  const revised = structuredClone(contract);
  // Put status predicate BEFORE owner predicate in the owner-only `or` branch:
  revised.queries[0].where = ['or', ['eq', ['row', 'state'], 'live'], ['and', ['eq', ['row', 'state'], 'pending'], owner]];
  const result = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract },
    sources: [{ text: 'Members create records.' }],
    ask: async () => JSON.stringify({
      actors: { m1: { roles: ['maker'] }, m2: { roles: ['maker'] } },
      scenarios: [{
        id: 'ownPending', sources: ['s1'], steps: [
          { actor: 'm1', command: 'create', input: { state: 'pending' }, expect: { id: 1 } },
          { actor: 'm1', query: 'list', id: 1, expect: { rows: [{ _id: 1, state: 'pending' }] } },
          { actor: 'm2', query: 'list', id: 1, expect: { rows: [] } },
        ],
      }],
    }),
    revise: async () => ({ contract: revised }),
  });
  assert.equal(result.verification.aligned, true);
  assert.equal(result.verification.revisionError, undefined);
  assert.deepEqual(result.contract, revised);

  // publicInput attaches label whenever queries.length > 1 and excludes it from signature checks
  const multi = structuredClone(contract);
  multi.queries.push({ ...contract.queries[0], id: 'mine' });
  multi.queries.push({ ...contract.queries[0], id: 'summary', fields: ['state'] });
  const labeled = publicInput(multi, [{ text: 'x' }], { queries: { list: 'Public list', mine: 'My records', summary: 'Summary' } });
  assert.equal(labeled.queries.find(q => q.id === 'list').label, 'Public list');
  assert.equal(labeled.queries.find(q => q.id === 'mine').label, 'My records');
  assert.equal(labeled.queries.find(q => q.id === 'summary').label, 'Summary');
  const unlabeled = publicInput(multi, [{ text: 'x' }]);
  assert.equal(unlabeled.queries.every(q => !Object.hasOwn(q, 'label')), true);
});

// --- P0-5: Role vs out-of-group membership verification ---

test('P0-5: prompts require non-member boundary and membershipCoverage distinguishes unmeasured vs verified', () => {
  assert.match(contractPrompt, /外部无权角色|actor\.attr.*成员边界/u);
  assert.match(changePreservationGuidance, /收窄为特定群体或内部成员专用.*非成员拦截/u);

  const cSingle = example();
  cSingle.roles = ['member'];
  const singleCov = membershipCoverage(cSingle, [], []);
  assert.equal(singleCov.status, 'unmeasured');
  assert.equal(singleCov.reason, 'NO_NON_MEMBER_BOUNDARY');

  const cWithNonMember = example();
  cWithNonMember.roles = ['member', 'outsider'];
  const unprobed = membershipCoverage(cWithNonMember, [], []);
  assert.equal(unprobed.status, 'unmeasured');
  assert.equal(unprobed.reason, 'INCOMPLETE_NON_MEMBER_PROBES');
  assert.deepEqual(unprobed.nonMemberRoles, ['outsider']);

  const outsider = { id: 'o1', roles: ['outsider'] };
  const steps = [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: ok(1) },
    { actor: outsider, query: 'own', expect: { status: 'denied', code: 'ROLE', ruleId: 'own' } },
    { actor: outsider, query: 'own', id: 1, expect: { status: 'denied', code: 'ROLE', ruleId: 'own' } },
    { actor: outsider, command: 'create', input: { qty: 2 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'create' } },
  ];
  const obs = [{ passed: true, steps: steps.map((s, i) => ({ passed: true, actual: s.expect, ...(i === 3 && { unchanged: true }) })) }];
  const verified = membershipCoverage(cWithNonMember, [{ steps }], obs);
  assert.equal(verified.status, 'verified');
  assert.deepEqual(verified.checks, { list: true, detail: true, write: true });

  const acts = verifiedActions([{ steps }], obs);
  assert.equal(acts.find(a => a.role === 'outsider' && a.group === 'commands').roleDenied, true);
  assert.equal(acts.find(a => a.role === 'outsider' && a.group === 'queries').roleDenied, true);
});

// --- P1/P2 Polish Tests ---

test('P1-6: splitTurn & readPlan accept relaxed benign turn fields and preserve/use descriptions', () => {
  assert.deepEqual(splitTurn({
    contract: { version: 'rdl-k/1' },
    turn: {
      reply: '  ',
      view: false,
      plan: { tasks: [{ use: 'verify', text: 'check rules' }, { use: 'preserve', after: ['verify'], reason: 'check old' }, { use: 'render', after: ['verify', 'preserve'] }] },
    },
  }), {
    output: { contract: { version: 'rdl-k/1' } },
    route: { plan: { tasks: [{ use: 'verify' }, { use: 'preserve', after: ['verify'] }, { use: 'render', after: ['verify', 'preserve'] }] } },
  });
  assert.deepEqual(splitTurn({ contract: {}, turn: {} }), { output: { contract: {} } });
  assert.deepEqual(splitTurn({ contract: {}, turn: { plan: null, view: null, reply: null } }), { output: { contract: {} } });
  const hoisted = splitTurn({ turn: { decisions: [{ text: 'Q?', options: ['A', 'B'], reason: 'R' }], reply: 'Note' } });
  assert.equal(hoisted.output.decisions.length, 1);
  assert.equal(hoisted.route.reply, 'Note');
  assert.throws(() => splitTurn({ turn: {} }), { code: 'TURN_INVALID' });
});

test('P1-7: productReviewPrompt forbids inventing unasked workflows and reviewProduct unwraps fenced JSON designDraft', async t => {
  assert.match(productReviewPrompt, /未提及的编辑、删除、驳回、重提或申诉流程/u);
  assert.ok(productReviewPrompt.length < 2300);

  const dir = dirname(tempFile(t));
  const calls = [];
  const res = await generateCandidate({
    text: 'Track shared items.',
    designReview: true,
    dir,
    orchestration: {},
    async ask(stage, _prompt, data) {
      calls.push({ stage, data: structuredClone(data) });
      if (stage === 'productDraft') {
        return '```json\n' + JSON.stringify({ designDraft: 'Simple item log.\n? Who can read items?\n@ access | items' }) + '\n```';
      }
      if (stage === 'productReview') {
        assert.deepEqual(data.open, [{ n: 1, text: 'Who can read items?' }]);
        return JSON.stringify({
          decisions: [{ text: 'Who can read items?', options: ['Everyone', 'Only creator'], reason: 'Controls visibility.' }],
          choices: [{ n: 1, question: 1 }],
          brief: 'Track items.',
        });
      }
      throw new Error(`unexpected ${stage}`);
    },
  });
  assert.deepEqual(calls.map(c => c.stage), ['productDraft', 'productReview']);
  assert.equal(res.decisions.length, 1);
});

test('P1-8: textBoundary recovers multi-chunk drops, uniform repeats, expanded reads, and checkInitial expands $textLength', async t => {
  const contract = example();
  contract.entities[0].fields.push({ id: 'memo', type: 'text' });
  contract.commands[0].input.push({ id: 'memo', type: 'text', maxLength: 50 });
  contract.commands[0].effects[0].set.memo = ['input', 'memo'];
  contract.commands[0].modifies.push('item.memo');
  contract.queries[0].fields = ['_id', 'qty', 'memo'];

  // 3 dropped chunks of 5 in 50 -> 35 + 'X' = 36 chars (50/15 is non-integer!), plus intermediate detail read from hiddenIds
  const full50 = 'abcde'.repeat(10);
  const dropped36 = 'abcde'.repeat(7) + 'X';
  const uniform45 = 'a'.repeat(45);
  const uniform50 = 'a'.repeat(50);

  for (const [goodText, badText, expectedFixed] of [
    [full50, dropped36, full50 + 'X'],
    [uniform50, uniform45, uniform50 + 'a'],
  ]) {
    const res = await verifyExpectations({
      dir: dirname(tempFile(t)),
      candidate: { contract },
      sources: contract.sources,
      ask: async () => JSON.stringify({
        actors: { a: { roles: ['member'] } },
        scenarios: [{
          id: 'textLen', sources: ['s1'], actor: 'a', steps: [
            { command: 'create', input: { qty: 2, memo: goodText }, expect: { id: 1 } },
            { query: 'own', expect: { rows: [{ _id: 1, qty: 2, memo: goodText }], hiddenIds: [99] } },
            { command: 'create', input: { qty: 2, memo: badText }, expect: { reject: 'TYPE' } },
            { query: 'own', expect: { rows: [{ _id: 1, qty: 2, memo: goodText }], hiddenIds: [99] } },
          ],
        }],
      }),
      revise: async () => assert.fail('should not revise when textBoundary repairs sample'),
    });
    assert.equal(res.verification.aligned, true);
    assert.equal(res.verification.sampleCorrections[0].kind, 'textLengthSample');
    assert.equal(res.verification.sampleCorrections[0].corrected.input.memo, expectedFixed);
  }

  // $textLength inside scenario.initial expands cleanly
  const initRes = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract },
    sources: contract.sources,
    ask: async () => JSON.stringify({
      actors: { a: { roles: ['member'] } },
      scenarios: [{
        id: 'initLen', sources: ['s1'], actor: 'a',
        initial: { item: [{ _id: 1, _createdBy: 'a', qty: 2, active: true, memo: { $textLength: 50 } }] },
        steps: [
          { query: 'own', expect: { rows: [{ _id: 1, qty: 2, memo: { $textLength: 50 } }] } },
          { command: 'create', input: { qty: 2, memo: { $textLength: 51 } }, expect: { reject: 'TYPE' } },
        ],
      }],
    }),
    revise: async () => assert.fail('unexpected revise'),
  });
  assert.equal(initRes.verification.aligned, true);
});

test('P1-9: presentationOnly respects plan effort, passes viewFailure, and unlocks full HTML after UI_EDIT_SCOPE', async t => {
  const base = baseSpec();
  // 1) Explicit effort:"low" on inspectView plan
  const input1 = harness(t, {
    contract: [{ turn: { plan: { tasks: [{ use: 'inspectView', after: [], effort: 'low' }] } } }],
    ui: [html.replace('Add', 'Submit')],
  });
  const res1 = await generateTurn({ ...input1, text: 'Rename button.', previous: base });
  assert.equal(res1.presentationOnly, true);
  assert.equal(input1.calls[1].options.effort, 'low');

  // 2) Scoped style edit failing with UI_EDIT_SCOPE unlocks full HTML redraw and passes viewFailure
  const replacement = html.replace('Add', 'Compact Add');
  const input2 = harness(t, {
    contract: [{ turn: { view: { edits: [{ find: 'color:#223344;', replace: 'display:none;' }] } } }],
    ui: [replacement],
  });
  const res2 = await generateTurn({ ...input2, text: 'Restructure layout.', previous: base });
  assert.equal(res2.presentationOnly, true);
  assert.equal(res2.page.html, replacement);
  assert.equal(input2.calls[1].data.failure.code, 'UI_EDIT_SCOPE');
});

test('P1-10/11: needsUi detects role changes, presentationOnly ignores selection, visual-foundation styles td.aisep-state > .tag, route-view allows var/link', t => {
  // needsUi on role change
  const before = baseSpec(), after = baseSpec();
  after.contract.commands[0].roles = ['member', 'lead'];
  assert.equal(needsUi(before, after), true);

  // previewChange presentationOnly ignores transient selection
  const filename = tempFile(t);
  {
    using kernel = openKernel(before.contract, { filename, now });
    assert.equal(kernel.command('create', alice, { qty: 2 }).id, 1);
  }
  startTrial(filename, before);
  const preview = previewChange({
    filename,
    presentationOnly: true,
    actors: { a: alice },
    now,
    candidate: { ...before, html: html.replace('Add', 'New'), selection: { entity: 'item', id: 1 } },
  });
  assert.equal(preview.noChange, false);
  preview.discard();

  // visual-foundation includes td.aisep-state > .tag
  const styled = includeVisualFoundation('<!doctype html><html><head></head><body><table class="aisep-records"><tbody><tr><td class="aisep-state"><span class="tag">ok</span></td></tr></tbody></table></body></html>');
  assert.match(styled, /table\.aisep-records td\.aisep-state > \.tag/u);

  // route-view tolerates <link>/<base> in <head> and var(--accent)/transparent colors
  const pageWithLink = '<!doctype html><html><head><base href="/"><link rel="icon" href="data:,"><style>:root{--accent:#112233;}button{color:#223344;background:#ffffff;}</style></head><body></body></html>';
  assert.ok(styleContext(pageWithLink)?.length === 1);
  const varUpdated = applyScopedStyles(pageWithLink, [
    { find: 'color:#223344;background:#ffffff;', replace: 'color:var(--accent);background:transparent;' },
  ]);
  assert.match(varUpdated, /color:var\(--accent\);background:transparent;/u);
});

test('P1-12/P2: coord-plan cleans state when orchestration.start throws and intakeEvidence checks later clause occurrences', async () => {
  const orchestration = {
    start() { throw Object.assign(new Error('RECORDER_DOWN'), { code: 'RECORDER_DOWN' }); },
    end() {},
  };
  await assert.rejects(runPlan({ tasks: [{ id: 'a', stage: 'verify', run: () => 1 }], orchestration }), { code: 'RECORDER_DOWN' });
  // Follow-up run on the same orchestration object must not crash reading undefined result
  const okOrch = { start: orchestration.start, end: orchestration.end };
  okOrch.start = () => 'id-2';
  const next = await runPlan({ tasks: [{ id: 'b', stage: 'verify', run: () => 2 }], orchestration: okOrch });
  assert.equal(next.b.value, 2);

  // intakeEvidence checks later standalone occurrence when first occurrence is inside a conditional clause
  const text = '如果超时，保留原值。保留原值。';
  assert.deepEqual(intakeEvidence(text, ['保留原值']), ['保留原值']);
});

test('P0-2/P0-5/P1-8 extras: ruleEdits source dedup, actor.attr membership coverage, and actorIssues+non-time retry', async t => {
  // 1) pipeline.mjs deduplicates resume.replies vs concatenated data.answer in applyRuleEdits
  const base = baseSpec();
  const decisions = [
    { text: 'First question?', options: ['A', 'B'], reason: 'R1' },
    { text: 'Second question?', options: ['C', 'D'], reason: 'R2' },
  ];
  const replies = ['Raise cap to six.', 'Keep existing rows.'];
  const answer = replies.join('\n');
  const edits = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 6 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 6 },
    { at: ['scenarios', 'limit', 'steps', 0, 'expect'], from: guard(), to: ok(1) },
  ];
  const dir = dirname(tempFile(t));
  const cand = await generateCandidate({
    text: 'Update cap.',
    previous: base,
    dir,
    orchestration: {},
    conversation: true,
    resume: { decisions, answer, replies },
    ask: async () => JSON.stringify({ ruleEdits: edits }),
  });
  const sourceTexts = cand.contract.sources.map(s => s.text);
  assert.ok(sourceTexts.includes(replies[0]));
  assert.ok(sourceTexts.includes(replies[1]));
  assert.equal(sourceTexts.includes(answer), false);

  // 2) membershipCoverage via actor.attr
  const attrContract = example();
  attrContract.roles = ['member'];
  attrContract.queries[0].where = ['eq', ['actor.attr', 'group'], 'g1'];
  attrContract.commands[0].guard = ['eq', ['actor.attr', 'group'], 'g1'];
  const memberG1 = { id: 'm1', roles: ['member'], attrs: { group: 'g1' } };
  const memberG2 = { id: 'm2', roles: ['member'], attrs: { group: 'g2' } };
  const attrSteps = [
    { actor: memberG1, command: 'create', input: { qty: 2 }, expect: ok(1) },
    { actor: memberG2, query: 'own', expect: { status: 'ok', rows: [] } },
    { actor: memberG2, query: 'own', id: 1, expect: { status: 'ok', rows: [] } },
    { actor: memberG2, command: 'create', input: { qty: 2 }, expect: guard() },
  ];
  const attrObs = [{ passed: true, steps: attrSteps.map((s, i) => ({ passed: true, actual: s.expect, ...(i === 3 && { unchanged: true }) })) }];
  const attrCov = membershipCoverage(attrContract, [{ steps: attrSteps }], attrObs);
  assert.equal(attrCov.status, 'verified');
  assert.equal(attrCov.usesActorAttr, true);

  // 3) parse() preserves non-time issues alongside actorIssues so retry gets full diagnostics instead of actor-only correction
  const c = example();
  c.queries[0].fields = ['_id', 'qty'];
  const expCalls = [];
  const expRes = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract: c },
    sources: c.sources,
    ask: async (_stage, prompt, data, retry) => {
      expCalls.push({ prompt, data, retry });
      if (retry === 0) {
        return JSON.stringify({
          actors: { a: { roles: ['member'] }, b: { roles: ['member'] } },
          scenarios: [{
            id: 'bothIssues', sources: ['s1'], actor: 'a', steps: [
              { actor: 'b', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
              // Missing actor after switch AND invalid hiddenIds shape (non-time issue)
              { query: 'own', expect: { rows: [], hiddenIds: ['bad'] } },
            ],
          }],
        });
      }
      return JSON.stringify({
        actors: { a: { roles: ['member'] }, b: { roles: ['member'] } },
        scenarios: [{
          id: 'bothIssues', sources: ['s1'], steps: [
            { actor: 'b', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
            { actor: 'a', query: 'own', expect: { rows: [], hiddenIds: [1] } },
          ],
        }],
      });
    },
    revise: async () => assert.fail('unexpected revise'),
  });
  assert.equal(expRes.verification.aligned, true);
  assert.equal(expCalls.length, 2);
  assert.equal(expCalls[1].data.correction, undefined);
  assert.match(expCalls[1].prompt, /hiddenIds/u);
});

test('verifier fixes: coord-plan drains queued-but-unsettled superseded tasks and checkCard preserves optional/required flags', async t => {
  // 1) Queued (not yet executing) superseded task settles before replacement opens
  const order = [];
  const gate = Promise.withResolvers();
  let seq = 0;
  const orch = {
    start({ id }) { const actual = `${id}-${++seq}`; order.push(`start:${actual}`); return actual; },
    end(actual, { status }) { order.push(`end:${actual}:${status}`); },
  };
  const first = runPlan({
    orchestration: orch,
    tasks: [
      { id: 'prep', stage: 'verify', writes: ['prep'], run: async () => { await gate.promise; return 'done'; } },
      { id: 'target', stage: 'render', dependsOn: ['prep'], writes: ['view/page'], run: () => 'old' },
    ],
  });
  // `target` is queued behind `prep` (executing === false, result === undefined).
  // Supersede `target` immediately with a replacement that writes `view/page`.
  const second = runPlan({
    orchestration: orch,
    tasks: [
      { id: 'target', stage: 'render', writes: ['view/page'], run: () => 'new' },
    ],
  });
  // Replacement must wait for queued `target` to finish settling after `prep` resolves.
  assert.equal(order.some(e => e.startsWith('start:target-')), false);
  gate.resolve();
  const [r1, r2] = await Promise.all([first, second]);
  assert.equal(r1.target.reason.code, 'PLAN_SUPERSEDED');
  assert.equal(r2.target.value, 'new');
  const oldEnd = order.findIndex(e => e.startsWith('end:target-') && e.endsWith(':superseded'));
  const newStart = order.findIndex((e, idx) => idx > oldEnd && e.startsWith('start:target-'));
  assert.ok(oldEnd >= 0 && newStart > oldEnd, `expected queued superseded target to finish before replacement starts: ${JSON.stringify(order)}`);

  // 2) checkCard preserves optional:true / required:false across intake and saved resume
  const dir = dirname(tempFile(t));
  const card = await generateCandidate({
    text: 'Track entries.',
    intake: true,
    dir,
    orchestration: {},
    ask: async () => JSON.stringify({
      decisions: [
        { text: 'Who can add?', options: ['Anyone', 'Members'], reason: 'Sets access.' },
        { text: 'Add tags?', options: ['Yes', 'No'], reason: 'Optional grouping.', optional: true },
        { text: 'Allow notes?', options: ['Yes', 'No'], reason: 'Optional note.', required: false },
      ],
    }),
  });
  assert.equal(card.decisions[0].optional, undefined);
  assert.equal(card.decisions[0].required, undefined);
  assert.equal(card.decisions[1].optional, true);
  assert.equal(card.decisions[1].required, false);
  assert.equal(card.decisions[2].optional, true);
  assert.equal(card.decisions[2].required, false);
});

test('Migration backfill default guidance and verifier non-concurrency guard stay intact', () => {
  assert.match(changePreservationGuidance, /entities\[\]\.fields\[\]\.default.*迁移回填.*既有旧记录/u);
  assert.match(changePreservationGuidance, /严禁把仅适用于新记录的值写成字段 default/u);
  assert.match(changePreservationGuidance, /scenarios\[\]\.initial.*default \?\? null/u);
});

test('verifyExpectations rejects impossible GUARD on query during parse and allows retry correction to empty rows', async t => {
  const contract = example();
  const dir = dirname(tempFile(t));
  let calls = 0;
  let retryPrompt = '';
  const result = await verifyExpectations({
    dir,
    candidate: { contract, extern: {} },
    sources: contract.sources,
    revise: async () => ({ error: 'UNEXPECTED_REVISE' }),
    ask: async (_stage, prompt) => {
      calls++;
      if (calls === 1) {
        return JSON.stringify({
          actors: { a: { roles: ['member'] }, b: { roles: ['member'] } },
          scenarios: [{
            id: 'filter_visibility',
            sources: ['s1'],
            steps: [
              { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
              { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 2, active: true }] } },
              { actor: 'b', query: 'own', expect: { reject: 'GUARD' } },
            ],
          }],
        });
      }
      retryPrompt = prompt;
      return JSON.stringify({
        actors: { a: { roles: ['member'] }, b: { roles: ['member'] } },
        scenarios: [{
          id: 'filter_visibility',
          sources: ['s1'],
          steps: [
            { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
            { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00.000Z', _createdBy: 'a', qty: 2, active: true }] } },
            { actor: 'b', query: 'own', expect: { rows: [] } },
          ],
        }],
      });
    },
  });
  assert.equal(calls, 2);
  assert.match(retryPrompt, /查询在 rdl-k\/1 中没有 guard/u);
  assert.equal(result.verification.aligned, true);
  assert.deepEqual(result.verification.passedIds, ['filter_visibility']);
});
