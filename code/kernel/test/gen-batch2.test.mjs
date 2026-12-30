import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { AGENTS, KINDS, LANES, classifyLane, createCoordLedger } from '../gen/coord-ledger.mjs';
import { findSelfContradictoryCreatorDisagreements, verifyExpectations } from '../gen/expectation.mjs';
import { generateCandidate, generateTurn, generateUi } from '../gen/pipeline.mjs';
import { normalizeAiDefaults } from '../gen/product-review.mjs';
import { uiCompositionGuidance } from '../gen/prompts.mjs';
import { splitTurn } from '../gen/route-turn.mjs';
import { createMeter } from '../gen/usage.mjs';
import { viewRevisionGuidance } from '../gen/view-revision.mjs';
import { THEME_PRESETS, includeVisualFoundation } from '../gen/visual-foundation.mjs';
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
        { actor: alice, command: 'create', input: { qty: 7 }, expect: guard() },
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

function harness(t, outputs, { inspect = async () => ({ controls: [] }), preserve } = {}) {
  const dir = dirname(tempFile(t));
  const calls = [], nodes = [], decisions = [], streamed = [];
  return {
    dir, calls, nodes, decisions, streamed, conversation: true,
    onLedgerEvent: event => streamed.push(event),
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
      ...(preserve && { preserve }),
      decide(info) { decisions.push(info); },
      start(info) { const id = `n-${nodes.length + 1}`; nodes.push({ ...info, logical: info.id, id }); return id; },
      end(id, outcome) { const node = nodes.find(n => n.id === id); (node.outcomes ??= []).push(outcome); },
    },
  };
}

// --- Objective 1: 5-Lane Smart Router + Structured Coord Ledger + Auto-Escalation + Peer Self-Heal ---

test('coord-ledger records structured #seq events, streams via onEvent, formats refs, and never throws on observer errors', () => {
  assert.deepEqual(LANES, ['lane-0-qa', 'lane-1-presentation', 'lane-2-clarify', 'lane-3-local-rule', 'lane-4-structural']);
  assert.equal(AGENTS.includes('expectation-verifier'), true);
  assert.equal(KINDS.includes('peer-fix'), true);

  const seen = [];
  const ledger = createCoordLedger({
    onEvent(ev) {
      seen.push(ev);
      if (seen.length === 1) throw new Error('observer boom');
    },
  });
  const handle = ledger.begin({ lane: 'lane-3-local-rule', agent: 'contract-author', kind: 'draft', refs: ['commands.create'], summary: 'Start draft' });
  assert.equal(handle.seq, 1);
  assert.equal(seen[0].status, 'running');
  const finished = handle.finish({ status: 'completed', tokens: 321, summary: 'Done draft' });
  assert.equal(finished.status, 'completed');
  assert.equal(finished.tokens, 321);
  assert.ok(finished.durationMs >= 0);

  const ce = ledger.record({
    lane: 'lane-3-local-rule',
    agent: 'expectation-verifier',
    kind: 'counterexample',
    status: 'failed',
    refs: ['commands.create'],
    mismatch: { expected: { status: 'ok', id: 1 }, actual: { status: 'denied', code: 'GUARD' }, ruleRef: 'commands.create' },
    summary: 'Cap rejected valid value.',
  });
  assert.equal(ce.seq, 2);
  assert.match(ledger.formatRefs([2]), /#2 \[expectation-verifier:counterexample\] rule=commands\.create/u);
  assert.equal(ledger.snapshot().length, 2);
  assert.equal(ledger.latestLane(), 'lane-3-local-rule');

  assert.equal(classifyLane({ initial: { reply: 'hi' } }), 'lane-0-qa');
  assert.equal(classifyLane({ initial: { presentationOnly: true } }), 'lane-1-presentation');
  assert.equal(classifyLane({ initial: { decisions: [{}] } }), 'lane-2-clarify');
  assert.equal(classifyLane({ initial: { contract: {} }, localRuleEdit: true }), 'lane-3-local-rule');
  assert.equal(classifyLane({ initial: { contract: {} }, localRuleEdit: true, escalated: true }), 'lane-4-structural');
});

test('5-lane routing emits lane, streams ledger events, and applies dynamic UI effort (low on revisions, medium on fresh UI)', async t => {
  const base = baseSpec();

  // Lane 0: Q&A
  const qa = harness(t, { contract: [{ turn: { reply: 'You see your own entries.' } }] });
  const r0 = await generateTurn({ ...qa, text: 'Who sees my entries?', previous: base });
  assert.equal(r0.lane, 'lane-0-qa');
  assert.ok(qa.streamed.some(ev => ev.lane === 'lane-0-qa' && ev.kind === 'answer'));

  // Lane 1: presentation redraw on previousHtml defaults to low effort
  const pres = harness(t, {
    contract: [{ turn: { plan: { tasks: [{ use: 'inspectView', after: [] }] } } }],
    ui: [html.replace('Add', 'Save')],
  });
  const r1 = await generateTurn({ ...pres, text: 'Polish spacing.', previous: base });
  assert.equal(r1.lane, 'lane-1-presentation');
  assert.equal(pres.calls[1].options.effort, 'low');
  assert.ok(r1.ledger.some(ev => ev.kind === 'ui' && ev.agent === 'ui-builder' && ev.status === 'completed'));

  // Lane 2: clarify
  const clar = harness(t, {
    contract: [{ decisions: [{ text: 'Keep old rows?', options: ['Keep', 'Update'], reason: 'Preserves history.' }] }],
  });
  const r2 = await generateTurn({ ...clar, text: 'Change approval.', previous: base });
  assert.equal(r2.lane, 'lane-2-clarify');
  assert.ok(r2.ledger.some(ev => ev.kind === 'clarify'));

  // Lane 4: cold initial UI defaults to low effort (live DeepSeek probe showed medium burned all completion tokens in reasoning); meter still accepts medium
  const fresh = example();
  fresh.queries[0].fields = ['_id', 'qty'];
  fresh.scenarios = [{ id: 'first', sources: ['request'], steps: [{ actor: alice, command: 'create', input: { qty: 2 }, expect: ok(1) }] }];
  const cold = harness(t, {
    intake: [{ contract: fresh }],
    expectation: [{
      actors: { a: { roles: ['member'] } },
      scenarios: [{
        id: 'ok', sources: ['s1'], actor: 'a', steps: [
          { command: 'create', input: { qty: 2 }, expect: { id: 1 } },
          { command: 'create', input: { qty: 'bad' }, expect: { reject: 'TYPE' } },
          { query: 'own', expect: { rows: [{ _id: 1, qty: 2 }] } },
        ],
      }],
    }],
    ui: [html],
  });
  const r4 = await generateTurn({ ...cold, text: fresh.sources[0].text });
  assert.equal(r4.lane, 'lane-4-structural');
  assert.equal(cold.calls.find(c => c.stage === 'ui').options.effort, 'low');

  // Meter supports explicit 'medium' effort and splitTurn accepts 'medium'
  assert.deepEqual(splitTurn({ turn: { plan: { tasks: [{ use: 'render', effort: 'medium' }] } } }).route.plan.tasks, [{ use: 'render', effort: 'medium' }]);
  let observedEffort;
  const meter = createMeter(dirname(tempFile(t)), {
    chat(_t, _tools, opts) {
      observedEffort = opts.reasoningEffort;
      return { content: html, finishReason: 'stop', usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } };
    },
  });
  await meter.forLevel('L0')('ui', 'p', {}, 0, { effort: 'medium' });
  assert.equal(observedEffort, 'medium');
});

test('auto-escalation safety valve upgrades repeated lane-3-local-rule failures in-flight to lane-4-structural', async t => {
  const base = baseSpec();
  // Use single-role base so low-risk local edit enters lane-3-local-rule (multi-role triggers boost dynamic-dag directly)
  base.contract.roles = ['member'];
  const text = 'Raise the cap to six.';
  const badPatch1 = { ruleEdits: [{ at: ['scenarios', 0, 'steps', 0, 'expect'], from: guard(), to: ok(1) }] };
  const badPatch2 = { ruleEdits: [{ at: ['commands', 'create', 'guard', 2], from: 999, to: 6 }] };
  const full = structuredClone(base.contract);
  full.sources.push({ id: 's2', text });
  full.commands[0].guard[2] = 6;
  full.commands[0].ensures[0][2] = 6;
  full.scenarios[0].steps[0].expect = ok(1);

  const h = harness(t, {
    contract: [badPatch1, badPatch2, { contract: full }],
    expectation: [{
      actors: { a: { roles: ['member'] } },
      scenarios: [{
        id: 'cap6', sources: ['s2'], actor: 'a', steps: [
          { command: 'create', input: { qty: 6 }, expect: { id: 1 } },
          { command: 'create', input: { qty: 7 }, expect: { reject: 'GUARD' } },
          { query: 'own', expect: { rows: [{ _id: 1, qty: 6 }] } },
        ],
      }],
    }],
  });
  const res = await generateTurn({ ...h, text, previous: base, sources: base.contract.sources });
  assert.equal(res.lane, 'lane-4-structural');
  assert.equal(res.contract.commands[0].guard[2], 6);
  assert.equal(res.verification.aligned, true);
  const esc = res.ledger.find(ev => ev.kind === 'escalation');
  assert.ok(esc);
  assert.equal(esc.escalatedFrom, 'lane-3-local-rule');
  assert.equal(esc.lane, 'lane-4-structural');
  // Escalated call received fullContext (including `initial` on seeded scenario)
  assert.ok(h.calls[2].data.previous.contract.scenarios.find(s => s.id === 'seeded').initial);
});

test('bounded peer self-heal resolves expectation counterexamples within 2 rounds and logs #seq refs on ledger', async t => {
  const c0 = example();
  c0.queries[0].fields = ['_id', 'qty'];
  c0.commands[0].guard = ['lte', ['input', 'qty'], 4];
  c0.commands[0].ensures = [];
  // Round 1 fixes cap to 6, Round 2 also fixes negative guard > 0
  const c1 = structuredClone(c0);
  c1.commands[0].guard = ['lte', ['input', 'qty'], 6];
  const c2 = structuredClone(c0);
  c2.commands[0].guard = ['and', ['gt', ['input', 'qty'], 0], ['lte', ['input', 'qty'], 6]];

  const ledger = createCoordLedger();
  const failures = [];
  const revisions = [c1, c2];
  const res = await verifyExpectations({
    dir: dirname(tempFile(t)),
    candidate: { contract: c0 },
    sources: [{ text: 'Quantities must be positive and at most six.' }],
    orchestration: {},
    ledger,
    lane: 'lane-4-structural',
    ask: async () => JSON.stringify({
      actors: { a: { roles: ['member'] } },
      scenarios: [
        {
          id: 'upper', sources: ['s1'], actor: 'a', steps: [
            { command: 'create', input: { qty: 6 }, expect: { id: 1 } },
            { command: 'create', input: { qty: 7 }, expect: { reject: 'GUARD' } },
            { query: 'own', expect: { rows: [{ _id: 1, qty: 6 }] } },
          ],
        },
        {
          id: 'lower', sources: ['s1'], actor: 'a', steps: [
            { command: 'create', input: { qty: 0 }, expect: { reject: 'GUARD' } },
            { query: 'own', expect: { rows: [] } },
          ],
        },
      ],
    }),
    revise: async failure => {
      failures.push(failure);
      return { contract: revisions.shift() };
    },
  });
  assert.equal(res.verification.aligned, true);
  assert.equal(res.peerFixes, 2);
  assert.equal(failures.length, 2);
  assert.equal(failures[1].fixRound, 2);
  assert.ok(failures[0].ledgerSeq && failures[1].ledgerSeq);
  assert.match(failures[1].ledgerSummary, /#\d+ \[expectation-verifier:counterexample\]/u);
  const events = ledger.snapshot();
  assert.equal(events.filter(e => e.kind === 'counterexample').length, 2);
  assert.equal(events.filter(e => e.kind === 'peer-fix').length, 2);
  assert.equal(events.filter(e => e.kind === 'peer-fix').at(-1).status, 'completed');
});

test('bounded peer self-heal recovers from preservation-guard BUSINESS_REGRESSION', async t => {
  const base = baseSpec();
  const text = 'Allow quantities up to six.';
  const bad = structuredClone(base.contract);
  bad.sources.push({ id: 's2', text });
  bad.commands[0].guard[2] = 6;
  bad.commands[0].ensures[0][2] = 6;
  bad.commands[1].guard = false; // Regression on old `change` command!
  bad.scenarios[0].steps[0].expect = ok(1);

  const fixed = structuredClone(bad);
  fixed.commands[1].guard = base.contract.commands[1].guard;

  const expectation = {
    actors: { a: { roles: ['member'] } },
    scenarios: [{
      id: 'six', sources: ['s2'], actor: 'a', steps: [
        { command: 'create', input: { qty: 6 }, expect: { id: 1 } },
        { command: 'create', input: { qty: 7 }, expect: { reject: 'GUARD' } },
        { query: 'own', expect: { rows: [{ _id: 1, qty: 6 }] } },
      ],
    }],
  };
  let preserveCalls = 0;
  const h = harness(t, {
    contract: [{ turn: { plan: { tasks: [{ use: 'verify' }] } } }, { contract: bad }, { contract: fixed }],
    expectation: [expectation, expectation],
  }, {
    preserve(spec) {
      preserveCalls++;
      if (spec.contract.commands[1].guard === false) {
        throw Object.assign(new Error('BUSINESS_REGRESSION'), {
          code: 'BUSINESS_REGRESSION',
          diagnostic: { rule: 'commands.change', expected: 'ok', actual: 'GUARD' },
        });
      }
      return { held: 4, replaced: [] };
    },
  });
  const res = await generateTurn({ ...h, text, previous: base, sources: base.contract.sources });
  assert.equal(preserveCalls, 2);
  assert.deepEqual(res.contract.commands[1].guard, base.contract.commands[1].guard);
  assert.equal(res.preservation.held, 4);
  assert.ok(res.ledger.some(ev => ev.agent === 'preservation-guard' && ev.kind === 'counterexample'));
  assert.ok(res.ledger.some(ev => ev.agent === 'contract-author' && ev.kind === 'peer-fix' && ev.status === 'completed'));
});

// --- Objective 2: Balanced Requirement Parsing (Lightweight Reversible AI Defaults + revokeDefault) ---

test('normalizeAiDefaults retains granular reversible items (capped at 12) and revokeDefault disables an AI default without touching user rules', async t => {
  const normalized = normalizeAiDefaults([
    { id: 'non_empty_note', label: 'Non-empty note', summary: 'Reject blank note submissions.', ruleRefs: ['commands.create.guard'] },
    { id: 'default_order', label: 'Stable order', summary: 'Sort entries by id ascending.', ruleRefs: ['queries.own'] },
    { id: 'third_kept', label: 'Granular third', summary: 'Retained without silent 2-item truncation.', ruleRefs: ['commands.create'] },
    { id: 'bad id!', label: 'Invalid', summary: 'Invalid id skipped.', ruleRefs: [] },
  ]);
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].reversible, true);
  assert.equal(normalized[0].active, true);
  const capped = normalizeAiDefaults(Array.from({ length: 15 }, (_, i) => ({
    id: `item_${i}`, label: `Item ${i}`, summary: `Summary ${i}`, ruleRefs: [],
  })));
  assert.equal(capped.length, 12);

  // First turn keeps aiDefaults separate from contract.sources
  const fresh = example();
  fresh.queries[0].fields = ['_id', 'qty'];
  fresh.scenarios = [{ id: 'first', sources: ['request'], steps: [{ actor: alice, command: 'create', input: { qty: 2 }, expect: ok(1) }] }];
  const firstCandidate = await generateCandidate({
    text: fresh.sources[0].text,
    dir: dirname(tempFile(t)),
    orchestration: {},
    ask: async () => JSON.stringify({
      contract: fresh,
      aiDefaults: [{ id: 'positive_qty', label: 'Positive quantity', summary: 'Require quantity above zero.', ruleRefs: ['commands.create.guard'] }],
    }),
  });
  assert.equal(firstCandidate.aiDefaults.length, 1);
  assert.equal(firstCandidate.aiDefaults[0].active, true);
  assert.equal(firstCandidate.contract.sources.some(s => s.text.includes('Positive quantity')), false);

  // Revoking an AI default works with omitted text, injects revokeDefault into model data, and marks it active:false
  const prev = { ...baseSpec(), aiDefaults: firstCandidate.aiDefaults };
  const revokeEdits = [
    { at: ['commands', 'create', 'guard', 2], from: 4, to: 10 },
    { at: ['commands', 'create', 'ensures', 0, 2], from: 4, to: 10 },
    { at: ['scenarios', 'limit', 'steps', 0, 'expect'], from: guard(), to: ok(1) },
    { at: ['scenarios', 'limit', 'steps', 1, 'expect'], from: guard(), to: ok(2) },
  ];
  const revCalls = [];
  const revoked = await generateCandidate({
    previous: prev,
    dir: dirname(tempFile(t)),
    orchestration: {},
    revokeDefault: { id: 'positive_qty', label: 'Positive quantity', ruleRefs: ['commands.create.guard'] },
    ask: async (_stage, prompt, data) => {
      revCalls.push({ prompt, data });
      return JSON.stringify({ ruleEdits: revokeEdits });
    },
  });
  assert.match(revCalls[0].prompt, /停用单个 AI 默认项/u);
  assert.equal(revCalls[0].data.revokeDefault.id, 'positive_qty');
  assert.equal(revoked.aiDefaults.find(d => d.id === 'positive_qty').active, false);
});

// --- Objective 3: Commercial-Grade Visual Foundation & Negative Aesthetic Guardrails ---

test('visual-foundation provides all 4 cross-domain theme presets and commercial SaaS primitives while remaining opt-in', () => {
  assert.deepEqual(THEME_PRESETS, ['clean-slate', 'warm-editorial', 'compact-workbench', 'crisp-utility']);

  const plain = '<!doctype html><html><head></head><body><main><h1>Plain</h1></main></body></html>';
  assert.equal(includeVisualFoundation(plain), plain);

  for (const preset of THEME_PRESETS) {
    const themed = includeVisualFoundation(`<!doctype html><html data-aisep-theme="${preset}"><head></head><body><main class="aisep-surface"><span class="aisep-pill" data-tone="ok">Active</span><div class="aisep-empty">None</div><div class="aisep-toast" data-tone="info">Saved</div></main></body></html>`);
    assert.match(themed, new RegExp(`data-aisep-theme="${preset}"`, 'u'));
    assert.match(themed, /--aisep-accent:/u);
    assert.match(themed, /\.aisep-pill\[data-tone="ok"\]/u);
    assert.match(themed, /\.aisep-empty/u);
    assert.match(themed, /\.aisep-toast, \.aisep-banner/u);
    assert.match(themed, /\.aisep-surface \.aisep-surface \{\s*border: 0;/u);
  }

  // Negative aesthetic guardrails in prompts & view-revision
  for (const text of [uiCompositionGuidance, viewRevisionGuidance]) {
    assert.match(text, /装饰性面包屑/u);
    assert.match(text, /空 KPI 统计卡/u);
    assert.match(text, /全宽按钮/u);
    assert.match(text, /乐观成功文案/u);
  }
  assert.match(uiCompositionGuidance, /data-aisep-theme="clean-slate \| warm-editorial \| compact-workbench \| crisp-utility"/u);
});

test('expectation skips wasted peer-fix when verifier contradicts its own _createdBy creator', async t => {
  const contract = example();
  contract.queries[0].where = true;
  contract.queries[0].fields = ['_id', '_createdBy', 'qty'];
  const dir = dirname(tempFile(t));
  const ledger = createCoordLedger();
  let reviseCalls = 0;

  const result = await verifyExpectations({
    dir,
    candidate: { contract, extern: {} },
    sources: contract.sources,
    orchestration: true,
    ledger,
    lane: 'lane-4-structural',
    async revise() {
      reviseCalls++;
      return { error: 'SHOULD_NOT_BE_CALLED' };
    },
    async ask() {
      return JSON.stringify({
        actors: { a: { roles: ['member'] }, b: { roles: ['member'] } },
        scenarios: [{
          id: 's1',
          sources: ['s1'],
          steps: [
            { actor: 'a', command: 'create', input: { qty: 2 }, expect: { id: 1 } },
            { actor: 'b', query: 'own', id: 1, expect: { rows: [{ _id: 1, _createdBy: 'b', qty: 2 }] } },
            { actor: 'b', command: 'create', input: { qty: 'bad' }, expect: { reject: 'TYPE' } },
          ],
        }],
      });
    },
  });

  assert.equal(reviseCalls, 0);
  assert.equal(result.verification.aligned, false);
  assert.equal(result.verification.revisionError, 'EXPECTATION_SELF_CONTRADICTION');
  assert.equal(result.verification.selfContradictions[0].actualCreator, 'a');
  assert.equal(result.verification.selfContradictions[0].expectedCreator, 'b');
  assert.equal(ledger.snapshot().some(ev => ev.kind === 'peer-fix'), false);
  assert.equal(ledger.snapshot().some(ev => ev.kind === 'counterexample' && /_createdBy/u.test(ev.summary)), true);

  // Guard helper returns [] when another field also differs (genuine contract bug)
  const mixed = [{
    query: 'own',
    scenario: 's1',
    step: 2,
    expected: { status: 'ok', rows: [{ _id: 1, _createdBy: 'b', qty: 99 }] },
    actual: { status: 'ok', rows: [{ _id: 1, _createdBy: 'a', qty: 2 }] },
  }];
  assert.deepEqual(findSelfContradictoryCreatorDisagreements(contract, result.verification, mixed), []);
});

test('generateUi passes structured OUTPUT_TRUNCATED diagnostic on retry so usage.mjs can lower effort', async t => {
  const dir = dirname(tempFile(t));
  const seen = [];
  const contract = example();
  contract.queries[0].fields = ['_id', 'qty'];
  let calls = 0;

  await generateUi({
    dir,
    contract,
    inspect: async () => ({ controls: [], display: { viewports: [] } }),
    async ask(stage, _prompt, data, retry) {
      seen.push({ stage, retry, failure: data?.failure });
      calls++;
      if (calls === 1) {
        throw Object.assign(new Error('OUTPUT_TRUNCATED'), { code: 'OUTPUT_TRUNCATED', previousOutput: '' });
      }
      return html;
    },
  });

  assert.equal(seen.length, 2);
  assert.equal(seen[1].retry, 1);
  assert.equal(seen[1].failure?.code, 'OUTPUT_TRUNCATED');
  assert.match(seen[1].failure?.reason ?? '', /截断/u);
});
