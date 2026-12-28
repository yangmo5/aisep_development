import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { actionAvailabilityGuidance, backendActionGuidance, uiActionGuidance } from '../gen/action-availability.mjs';
import { createCoordLedger } from '../gen/coord-ledger.mjs';
import { runPlan } from '../gen/coordinator.mjs';
import { publicInput, verifyExpectations } from '../gen/expectation.mjs';
import { generateCandidate, generatePlanProposal, generateTurn } from '../gen/pipeline.mjs';
import { productReviewPrompt } from '../gen/product-review.mjs';
import { buildContractPrompt, changePreservationGuidance, contractPrompt, uiCompositionGuidance, uiPrompt } from '../gen/prompts.mjs';
import { turnExecution } from '../gen/route-plan.mjs';
import { applyScopedStyles } from '../gen/route-view.mjs';
import { THINKING_MODES, approvedPlanGuidance, normalizeThinkingMode } from '../gen/thinking-mode.mjs';
import { includeVisualFoundation } from '../gen/visual-foundation.mjs';
import { tempFile } from './database.mjs';
import { alice, example } from './example.mjs';

function makeValidContract(qtyMin = 1, sourceText = 'Only change your own quantity, up to ten.') {
  const spec = example();
  spec.sources = [{ id: 'request', text: sourceText }];
  spec.commands[0].guard = ['gte', ['input', 'qty'], qtyMin];
  spec.queries[0].fields = ['_id', 'qty'];
  spec.scenarios = [{
    id: 'basic',
    sources: ['request'],
    steps: [
      { actor: alice, command: 'create', input: { qty: Math.max(2, qtyMin) }, expect: { status: 'ok', id: 1 } },
      { actor: alice, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: Math.max(2, qtyMin) }] } },
    ],
  }];
  return spec;
}

test('prompt slimming: productDraft is lean JSON, backend omits DOM jargon, UI uses unified tokens', async t => {
  const calls = [];
  const contract = makeValidContract(1);
  const text = contract.sources[0].text;
  await generateCandidate({
    text,
    dir: dirname(tempFile(t)),
    designReview: true,
    orchestration: {},
    async ask(stage, instruction, data, _retry, options) {
      calls.push({ stage, instruction, data, options });
      if (stage === 'productDraft') return JSON.stringify({ designDraft: 'Simple entry flow.\n@ entry | list' });
      if (stage === 'productReview') return JSON.stringify({ brief: 'Track entries.', decisions: [], choices: [] });
      return JSON.stringify({ contract });
    },
  });

  const draftCall = calls.find(c => c.stage === 'productDraft');
  assert.ok(draftCall, 'productDraft should be called');
  const draftBytes = Buffer.byteLength(draftCall.instruction, 'utf8');
  assert.ok(draftBytes < 2048, `Expected productDraft prompt < 2 KB, got ${draftBytes} bytes`);
  assert.equal(draftCall.options?.responseFormat, 'json_object');
  assert.deepEqual(Object.keys(draftCall.data), ['text']);

  const contractCall = calls.find(c => c.stage === 'contract');
  assert.ok(contractCall, 'contract should be called');
  assert.doesNotMatch(contractCall.instruction, /turn\.view\.html/u);
  assert.doesNotMatch(contractCall.instruction, /recordFromDom|DOM dataset|actionRows/u);
  assert.doesNotMatch(contractCall.instruction, /已有回答或正在修正契约则不再提问/u);

  const backend = backendActionGuidance();
  assert.doesNotMatch(backend, /recordFromDom|DOM dataset|actionRows|select values|hidden inputs/u);
  assert.ok(contractPrompt.includes(backend));
  assert.ok(buildContractPrompt({ includeClarification: false }).length < contractPrompt.length);

  const uiAct = uiActionGuidance();
  assert.match(uiAct, /aisep\.recordFromDom/u);
  assert.match(uiAct, /aisep\.actionRows/u);
  assert.ok(uiPrompt.includes(uiAct));
  assert.match(uiCompositionGuidance, /状态徽章统一使用 \.aisep-pill/u);
  assert.match(uiCompositionGuidance, /操作反馈统一使用 \.aisep-banner/u);
  assert.doesNotMatch(uiCompositionGuidance, /\.aisep-toast/u);
  assert.doesNotMatch(uiPrompt, /\.aisep-feedback/u);
  assert.doesNotMatch(uiPrompt, /用 \.tag、\.notice/u);

  assert.ok(actionAvailabilityGuidance().includes('Separate page filters from authorization'));
  assert.match(changePreservationGuidance, /^仅当原话已明确只对未来生效时/u);
  assert.match(productReviewPrompt, /新列表默认按 _id 升序/u);
  assert.doesNotMatch(productReviewPrompt, /合理默认展示顺序/u);
});

test('scoped style editing allows --aisep-accent and theme presets do not clobber :root --primary', () => {
  const html = '<!doctype html><html data-aisep-theme="clean-slate"><head><style>:root { --aisep-accent: #2563eb; --primary: #e11d48; }</style></head><body><main class="aisep-surface"></main></body></html>';
  const updated = applyScopedStyles(html, [{ find: '--aisep-accent: #2563eb;', replace: '--aisep-accent: #0f766e;' }]);
  assert.match(updated, /--aisep-accent: #0f766e;/u);

  const themed = includeVisualFoundation('<!doctype html><html><head></head><body><main data-aisep-theme="clean-slate" class="aisep-surface"></main></body></html>');
  assert.match(themed, /:where\(:root\[data-aisep-theme="clean-slate"\],\s*:root:has\(\[data-aisep-theme="clean-slate"\]\)\)\s*\{[\s\S]*?--aisep-accent:\s*#2563eb;[\s\S]*?--primary:\s*var\(--aisep-accent\);/u);
});

test('publicInput always exposes query labels when queries.length > 1 and active aiDefaults, keeping interface signature clean', () => {
  const multi = makeValidContract(1);
  multi.queries.push({
    ...multi.queries[0],
    id: 'summary',
    fields: ['qty'],
  });
  const labels = { queries: { own: 'My items', summary: 'Summary view' } };
  const defaults = [
    { id: 'sort_asc', label: 'Default order', summary: 'Order by _id asc', active: true },
    { id: 'disabled_one', label: 'Off', summary: 'Should omit', active: false },
  ];
  const enriched = publicInput(multi, [{ text: 'Track items.' }], labels, defaults);
  assert.equal(enriched.queries.find(q => q.id === 'own').label, 'My items');
  assert.equal(enriched.queries.find(q => q.id === 'summary').label, 'Summary view');
  assert.deepEqual(enriched.aiDefaults, [{ id: 'sort_asc', label: 'Default order', summary: 'Order by _id asc', reversible: true }]);

  const sigOnly = publicInput(multi, [{ text: 'Track items.' }]);
  assert.equal(sigOnly.queries.every(q => !Object.hasOwn(q, 'label')), true);
  assert.equal(Object.hasOwn(sigOnly, 'aiDefaults'), false);
});

test('stale revise() closure fix: round 2 peer-fix sees round 1 contract and BUSINESS_REGRESSION replays existing plan', async t => {
  const round0 = makeValidContract(1);
  const round1 = makeValidContract(5);
  const round2 = makeValidContract(10);
  const seenPrev = [];
  const dir = dirname(tempFile(t));

  const verified = await verifyExpectations({
    dir,
    candidate: { contract: round0, extern: {} },
    sources: [{ text: 'At least 10.' }],
    orchestration: true,
    maxFixRounds: 2,
    async ask() {
      return JSON.stringify({
        actors: { a: { roles: ['member'] } },
        scenarios: [{
          id: 's1',
          sources: ['s1'],
          steps: [
            { actor: 'a', command: 'create', input: { qty: 3 }, expect: { reject: 'GUARD' } },
            { actor: 'a', command: 'create', input: { qty: 7 }, expect: { reject: 'GUARD' } },
            { actor: 'a', command: 'create', input: { qty: 10 }, expect: { id: 1 } },
            { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 10 }] } },
          ],
        }],
      });
    },
    async revise(failure, current) {
      seenPrev.push(current.contract.commands[0].guard[2]);
      return { contract: seenPrev.length === 1 ? round1 : round2, extern: {} };
    },
  });
  assert.deepEqual(seenPrev, [1, 5]);
  assert.equal(verified.contract.commands[0].guard[2], 10);
  assert.equal(verified.verification.aligned, true);

  let expectationCalls = 0;
  const replayed = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract: round2, extern: {} },
    sources: [{ text: 'At least 10.' }],
    orchestration: true,
    existingPlan: verified.verification,
    async ask() {
      expectationCalls++;
      throw new Error('Should not regenerate expectations when existingPlan passes cleanly');
    },
    async revise() {
      throw new Error('Should not revise');
    },
  });
  assert.equal(expectationCalls, 0);
  assert.equal(replayed.verification.aligned, true);
});

test('BUSINESS_REGRESSION passes latest checked contract and dedicated hint into revise()', async t => {
  const prev = makeValidContract(0, 'Require positive values.');
  const next = makeValidContract(2, 'Require positive values.');
  const fixed = makeValidContract(1, 'Require positive values.');

  const calls = [];
  let expectationCalls = 0;
  const dir = dirname(tempFile(t));
  let preserveCount = 0;
  const result = await generateTurn({
    text: 'Require positive values.',
    previous: { contract: prev, extern: {}, html: '<!doctype html><html><head><title>App</title></head><body><main>ok</main></body></html>' },
    sources: prev.sources,
    dir,
    orchestration: {
      inspect: async () => ({ queries: ['own'], commands: [], records: true, controls: [], display: { viewports: [] } }),
      preserve: async () => {
        preserveCount++;
        if (preserveCount === 1) {
          throw Object.assign(new Error('BUSINESS_REGRESSION'), { code: 'BUSINESS_REGRESSION', diagnostic: { rule: 'commands.create.guard', reason: 'Changed unexpectedly' } });
        }
        return { preserved: true };
      },
    },
    async ask(stage, prompt, data) {
      calls.push({ stage, prompt, data });
      if (stage === 'contract' && calls.length === 1) return JSON.stringify({ contract: next });
      if (stage === 'expectation') {
        expectationCalls++;
        return JSON.stringify({
          actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } },
          scenarios: [{
            id: 'ok',
            sources: ['s1'],
            steps: [
              { actor: 'v', command: 'create', input: { qty: 2 }, expect: { reject: 'ROLE' } },
              { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
              { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
            ],
          }],
        });
      }
      if (stage === 'contract') {
        assert.equal(data.failure?.code, 'BUSINESS_REGRESSION');
        assert.match(prompt, /BUSINESS_REGRESSION/u);
        assert.equal(JSON.parse(data.previousOutput).contract.commands[0].guard[2], 2);
        return JSON.stringify({ contract: fixed });
      }
      return '<!doctype html><html><head><title>App</title></head><body><main>ok</main></body></html>';
    },
  });
  assert.equal(preserveCount, 2);
  assert.equal(expectationCalls, 1, 'should replay existing expectation plan before regenerating');
  assert.equal(result.contract.commands[0].guard[2], 1);
  assert.deepEqual(result.preservation, { preserved: true });
});

test('lane-3 auto-escalation retries escalated full contracts, closes ledger on bad card, and resets aiDefaults', async t => {
  const prev = makeValidContract(1, 'Raise minimum to 3.');
  const escalated = makeValidContract(3, 'Raise minimum to 3.');
  // Keep single-role contract so local patch enters lane-3-local-rule (multi-role auto-enables boost)
  prev.roles = ['member'];
  escalated.roles = ['member'];
  const ledger = createCoordLedger();
  const dir = dirname(tempFile(t));
  let step = 0;

  const result = await generateCandidate({
    text: 'Raise minimum to 3.',
    previous: { contract: prev, extern: {}, html: '<!doctype html><html><head></head><body></body></html>' },
    orchestration: {},
    ledger,
    dir,
    async ask(stage) {
      step++;
      assert.equal(stage, 'contract');
      // 1 & 2: lane-3 ruleEdits fail RULE_EDIT_INVALID (invalid path)
      if (step <= 2) {
        return JSON.stringify({
          ruleEdits: [{ at: ['commands', 'create', 'guard', 99], from: 1, to: 3 }],
          aiDefaults: [{ id: 'stale_default', label: 'Stale', summary: 'Should not leak', ruleRefs: [] }],
        });
      }
      // 3: escalated attempt 1 fails validation (empty scenarios) with a stale aiDefault
      if (step === 3) {
        return JSON.stringify({
          contract: { ...escalated, scenarios: [] },
          aiDefaults: [{ id: 'leaked_default', label: 'Leaked', summary: 'Must reset on retry', ruleRefs: [] }],
        });
      }
      // 4: escalated attempt 2 succeeds without aiDefaults
      return JSON.stringify({ contract: escalated });
    },
  });
  assert.equal(step, 4);
  assert.equal(result.escalatedFrom, 'lane-3-local-rule');
  assert.equal(result.contract.commands[0].guard[2], 3);
  assert.equal(result.aiDefaults, undefined, 'rejected attempts must not leak aiDefaults');
  assert.ok(ledger.snapshot().every(e => e.status !== 'running'), 'all ledger entries must be closed');

  // Bad escalation card must throw CONTRACT_INVALID and close escHandle cleanly.
  const badLedger = createCoordLedger();
  let badStep = 0;
  await assert.rejects(generateCandidate({
    text: 'Raise minimum to 4.',
    previous: { contract: prev, extern: {}, html: '<!doctype html><html><head></head><body></body></html>' },
    orchestration: {},
    ledger: badLedger,
    dir: dirname(tempFile(t)),
    async ask() {
      badStep++;
      if (badStep <= 2) return JSON.stringify({ ruleEdits: [{ at: ['commands', 'create', 'guard', 99], from: 1, to: 4 }] });
      return '{"decisions": [invalid json';
    },
  }), { code: 'CONTRACT_INVALID' });
  assert.ok(badLedger.snapshot().every(e => e.status !== 'running'), 'escHandle must close on malformed card');
});

test('referredOptions ignores negated option references', async t => {
  const text = 'Track items.';
  const contract = makeValidContract(1, text);
  let captured;
  await generateCandidate({
    text,
    dir: dirname(tempFile(t)),
    orchestration: {},
    resume: {
      decisions: [{ source: text, text: 'Which rule?', options: ['Option A', 'Option B', 'Option C'], reason: 'Matters.' }],
      answer: '不要选第一个，选第二个',
      replies: ['不要选第一个，选第二个'],
    },
    async ask(_stage, _prompt, data) {
      captured = data.decisions;
      return JSON.stringify({ contract: { ...contract, sources: [{ id: 'request', text }, { id: 's2', text: '不要选第一个，选第二个' }] } });
    },
  });
  assert.deepEqual(captured[0].options, ['', 'Option B', '']);
});

test('coord-ledger records real token/ms metering and coord-plan skips fake started entry for blocked tasks', async () => {
  const ledger = createCoordLedger();
  const execution = turnExecution({
    orchestration: {},
    ledger,
    lane: 'lane-4-structural',
    async ask(_stage, _prompt, _data, _retry, options) {
      options?.onCallEnd?.({ tokens: 1234, ms: 45, status: 'completed' });
      return 'ok';
    },
  });
  await execution.run([{
    id: 'verify',
    stage: 'verify',
    run: () => execution.ask('verify')('expectation', 'p', {}, 0),
  }]);
  const completed = ledger.snapshot().find(e => e.kind === 'verify' && e.status === 'completed');
  assert.equal(completed?.tokens, 1234);
  assert.equal(completed?.durationMs, 45);

  const blockedLedger = createCoordLedger();
  const events = [];
  const subLedger = createCoordLedger({ onEvent: e => events.push(e) });
  await runPlan({
    ledger: subLedger,
    lane: 'lane-4-structural',
    tasks: [
      { id: 'first', stage: 'verify', run: () => { throw Object.assign(new Error('fail'), { code: 'BOOM' }); } },
      { id: 'second', stage: 'render', dependsOn: ['first'], run: () => 'never' },
    ],
  });
  const secondEvents = events.filter(e => e.refs.includes('second'));
  assert.equal(secondEvents.some(e => e.status === 'running' || /started/u.test(e.summary)), false);
  assert.equal(secondEvents.at(-1)?.status, 'blocked');
  assert.equal(blockedLedger.snapshot().length, 0);
});

test('thinking modes: validation, grill-me, plan proposal + approvedPlan injection, and boost', async t => {
  assert.deepEqual(THINKING_MODES, ['standard', 'grill-me', 'plan', 'boost']);
  assert.equal(normalizeThinkingMode(undefined), 'standard');
  assert.throws(() => normalizeThinkingMode('turbo'), { code: 'THINKING_MODE_INVALID' });

  const text = 'Track shared entries.';
  const grillCalls = [];
  const grilled = await generateTurn({
    text,
    thinkingMode: 'grill-me',
    dir: dirname(tempFile(t)),
    orchestration: {},
    async ask(stage, prompt, _data, _retry, options) {
      grillCalls.push({ stage, prompt, options });
      return JSON.stringify({
        brief: 'Shared entry tracking.',
        decisions: [{ text: 'Who can write?', options: ['Only owner', 'All members'], reason: 'Limits accidental edits.' }],
      });
    },
  });
  assert.equal(grillCalls.length, 1);
  assert.equal(grillCalls[0].options?.effort, 'high');
  assert.equal(grillCalls[0].options?.responseFormat, 'json_object');
  assert.equal(grilled.decisions.length, 1);
  assert.equal(grilled.contract, undefined);

  const planCalls = [];
  const proposed = await generatePlanProposal({
    text,
    dir: dirname(tempFile(t)),
    usage: { calls: 1, tokens: 321 },
    async ask(stage, _prompt, _data, _retry, options) {
      planCalls.push({ stage, options });
      options?.onCallEnd?.({ tokens: 321, ms: 20, status: 'completed' });
      return JSON.stringify({
        title: 'Entry Tracking Plan',
        lane: 'lane-4-structural',
        summary: 'Add entity and owner-scoped query.',
        modules: [{ name: 'entry', kind: 'entity', detail: 'Core record' }],
        risks: ['Non-member access'],
        steps: [{ phase: 3, label: 'Author contract', agent: 'contract-author', detail: 'Create schema' }],
      });
    },
  });
  assert.equal(planCalls.length, 1);
  assert.equal(proposed.planProposal.title, 'Entry Tracking Plan');
  assert.equal(proposed.planProposal.lane, 'lane-4-structural');
  assert.equal(proposed.ledger.at(-1)?.tokens, 321);
  assert.deepEqual(proposed.usage, { calls: 1, tokens: 321 });

  const planTurn = await generateTurn({
    text,
    thinkingMode: 'plan',
    dir: dirname(tempFile(t)),
    async ask() {
      return JSON.stringify({ title: 'Via turn', lane: 'lane-4-structural', summary: 'Quick plan', modules: [], risks: [], steps: [] });
    },
  });
  assert.equal(planTurn.planProposal.title, 'Via turn');
  assert.equal(planTurn.contract, undefined);

  assert.match(approvedPlanGuidance({ planProposal: proposed.planProposal, note: 'Keep it concise.' }), /Entry Tracking Plan/u);
  assert.match(approvedPlanGuidance({ planProposal: proposed.planProposal, note: 'Keep it concise.' }), /Keep it concise\./u);

  const contract = makeValidContract(1);
  const boostCalls = [];
  await generateTurn({
    text: contract.sources[0].text,
    thinkingMode: 'boost',
    approvedPlan: { planProposal: proposed.planProposal, note: 'Prefer minimal schema.' },
    dir: dirname(tempFile(t)),
    orchestration: {
      inspect: async () => ({ queries: ['own'], commands: [], records: true, controls: [], display: { viewports: [] } }),
    },
    async ask(stage, prompt, _data, _retry, options) {
      boostCalls.push({ stage, effort: options?.effort, hasPlan: prompt.includes('Prefer minimal schema.') });
      if (stage === 'contract') return JSON.stringify({ contract });
      if (stage === 'expectation') {
        return JSON.stringify({
          actors: { a: { roles: ['member'] }, v: { roles: ['viewer'] } },
          scenarios: [{
            id: 's1',
            sources: ['s1'],
            steps: [
              { actor: 'v', command: 'create', input: { qty: 2 }, expect: { reject: 'ROLE' } },
              { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
              { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
            ],
          }],
        });
      }
      return '<!doctype html><html><head><title>App</title></head><body><main>ok</main></body></html>';
    },
  });
  const contractCall = boostCalls.find(c => c.stage === 'contract');
  const expectCall = boostCalls.find(c => c.stage === 'expectation');
  const uiCall = boostCalls.find(c => c.stage === 'ui');
  // Epoch 2 keeps initial boost contract drafting at 'low' effort to avoid thinking-token truncation, reserving retries + 'high' expectation
  assert.equal(contractCall?.effort, 'low');
  assert.equal(contractCall?.hasPlan, true);
  assert.equal(expectCall?.effort, 'high');
  assert.equal(uiCall?.effort, 'low');
});
