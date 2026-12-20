// B1 narrative gate: advisory downgrade, numeric identifier hardening and
// repairSections envelope compatibility. All checks are offline and deterministic.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  NARRATIVE_GATE_MODES, checkCanonicalNarrative, droppedQuantities, normalizeNarrativeGate,
  partitionCanonicalNarrativeDiagnostics,
} from '../server/requirements/space/drafting/draft-language.mjs';
import {runDrafting} from '../server/requirements/space/drafting/draft-runner.mjs';
import {DRAFT_EXAMPLE} from '../server/requirements/space/drafting/draft-prompt.mjs';
import {libraryConversationDraft} from './fixtures/space/library-conversation-draft.mjs';

const USAGE = {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15};

function scriptedClient(...payloads) {
  let index = 0;
  const calls = [];
  return {
    calls,
    async chat(messages, tools, options) {
      calls.push({messages, tools, options});
      const payload = typeof payloads[Math.min(index, payloads.length - 1)] === 'function'
        ? payloads[Math.min(index, payloads.length - 1)]()
        : payloads[Math.min(index, payloads.length - 1)];
      index += 1;
      return {content: JSON.stringify(payload), usage: USAGE};
    },
  };
}

function draft(configure = () => {}) {
  const value = libraryConversationDraft();
  configure(value);
  return value;
}

const draftBaseline = () => runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: scriptedClient(libraryConversationDraft()),
  requireProposedAssignment: true, canonicalNarrative: true, maxAttempts: 1});

const codesOf = diagnostics => (diagnostics ?? []).map(item => item.code);

// ---------------------------------------------------------------------------
// 1. isIdentifierNumber: Markdown list markers and requirement/case IDs.
// ---------------------------------------------------------------------------

test('requirement IDs and ordered-list markers are not extracted as business quantities', () => {
  assert.deepEqual(droppedQuantities('1. topics\n2. replies', 'topics\nreplies'), []);
  assert.deepEqual(droppedQuantities('### Data Rules\n1. `topics`: unique `topicId`\n2. `replies`: body 1–500 chars',
    '`topics`: unique `topicId`; `replies`: body 1–500 chars').filter(item => item === 'quantity 1' || item === 'quantity 2'), []);
  const spec = [
    '### Functional Rules',
    '- T0-01 Start a topic: Both `member` and `moderator` can create a topic.',
    '- T0-02 List topics: ordered by `topicId` ascending.',
    '- T0-03 Post a reply: reject an unknown `topicId`.',
    '- T0-04 Hide a reply: only `moderator` can hide an existing visible reply.',
    '- T0-05 Persistence: state survives a restart.',
    '- B-01 List topics returns every topic.',
    '- V2_1 is a versioned case identifier.',
  ].join('\n');
  const meaning = 'Both roles can create a topic, list topics by `topicId`, post a reply, hide a reply and persist state.';
  assert.deepEqual(droppedQuantities(spec, meaning), []);
});

test('decimal values, ranges, explicit quantities and percentile metrics are still extracted', () => {
  assert.deepEqual(droppedQuantities('the body holds 1.5 chars', 'content'), ['quantity 1.5']);
  const range = droppedQuantities('a title of 1–100 chars', 'a title');
  assert.ok(range.includes('quantity 1'), JSON.stringify(range));
  assert.ok(range.includes('quantity 100'), JSON.stringify(range));
  assert.ok(droppedQuantities('keep 500 items', 'keep items').includes('quantity 500'));
  assert.ok(droppedQuantities('P95 latency stays low', 'latency stays low').includes('quantity 95'));
  assert.ok(droppedQuantities('5 business days', 'days').includes('quantity 5'));
});

// ---------------------------------------------------------------------------
// 2. Gate normalization and diagnostic partitioning.
// ---------------------------------------------------------------------------

const ADVISORY = [
  'DRAFT_CLAUSE_MEANING_INCOMPLETE', 'DRAFT_CLAUSE_INTERPRETATION_REQUIRED',
  'DRAFT_CLAUSE_OBJECT_REF_REQUIRED', 'DRAFT_NARRATIVE_ENGLISH_REQUIRED',
];
const diagnostics = [...ADVISORY, 'DRAFT_EXPRESSION_INVALID'].map((code, index) => ({code, path: `/p/${index}`, message: code}));

test('normalizeNarrativeGate accepts only the declared modes and falls back explicitly', () => {
  assert.deepEqual([...NARRATIVE_GATE_MODES], ['strict', 'advisory']);
  assert.equal(normalizeNarrativeGate(undefined), 'strict');
  assert.equal(normalizeNarrativeGate(null, 'advisory'), 'advisory');
  assert.equal(normalizeNarrativeGate(''), 'strict');
  assert.equal(normalizeNarrativeGate('', 'advisory'), 'advisory');
  assert.equal(normalizeNarrativeGate('advisory'), 'advisory');
  assert.equal(normalizeNarrativeGate(' STRICT '), 'strict');
  assert.throws(() => normalizeNarrativeGate('lenient'), error => {
    assert.equal(error.code, 'WORKFLOW_CONFIG_INVALID');
    assert.match(error.message, /narrativeGate must be one of strict, advisory/u);
    return true;
  });
});

test('partitionCanonicalNarrativeDiagnostics keeps strict blocking and only relaxes the four narrative codes', () => {
  const strict = partitionCanonicalNarrativeDiagnostics(diagnostics, {narrativeGate: 'strict'});
  assert.deepEqual(strict.blocking, diagnostics);
  assert.deepEqual(strict.warnings, []);
  assert.deepEqual(partitionCanonicalNarrativeDiagnostics(diagnostics).blocking, diagnostics);

  const advisory = partitionCanonicalNarrativeDiagnostics(diagnostics, {narrativeGate: 'advisory'});
  assert.deepEqual(advisory.warnings.map(item => item.code), ADVISORY);
  assert.deepEqual(advisory.blocking.map(item => item.code), ['DRAFT_EXPRESSION_INVALID']);
  assert.deepEqual(partitionCanonicalNarrativeDiagnostics(undefined, {narrativeGate: 'advisory'}),
    {mode: 'advisory', blocking: [], warnings: []});
});

// ---------------------------------------------------------------------------
// 3. runDrafting: advisory pass-through vs structural hard blocking.
// ---------------------------------------------------------------------------

test('a missing draft is checkable instead of throwing', () => {
  for (const value of [null, undefined]) {
    const diagnostics = checkCanonicalNarrative(value);
    assert.deepEqual(diagnostics.map(item => item.code), ['DRAFT_CLAUSE_INTERPRETATION_REQUIRED']);
    assert.deepEqual(partitionCanonicalNarrativeDiagnostics(diagnostics, {narrativeGate: 'advisory'}).blocking, []);
  }
});

test('runDrafting keeps strict as its default and rejects an incomplete interpretation', async () => {
  const incomplete = draft(value => {value.clauseKinds[0].interpretation = '';});
  const strict = await runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: scriptedClient(incomplete),
    requireProposedAssignment: true, canonicalNarrative: true, maxAttempts: 1});
  assert.equal(strict.ok, false);
  assert.equal(strict.blockers[0].code, 'DRAFT_SCHEMA_INVALID');
  assert.ok(codesOf(strict.validation.diagnostics).includes('DRAFT_CLAUSE_INTERPRETATION_REQUIRED'));
  assert.deepEqual(strict.narrativeWarnings ?? [], []);
});

test('advisory mode installs a structurally valid draft and reports narrative warnings', async () => {
  const incomplete = draft(value => {
    value.clauseKinds[0].interpretation = '';
    value.clauseKinds[1].interpretation = 'Book loans and returns are recorded for each title.';
  });
  const report = await runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: scriptedClient(incomplete),
    requireProposedAssignment: true, canonicalNarrative: true, narrativeGate: 'advisory', maxAttempts: 1});
  assert.equal(report.ok, true, JSON.stringify(report.validation?.diagnostics ?? report.blockers));
  assert.ok(Array.isArray(report.narrativeWarnings) && report.narrativeWarnings.length > 0);
  const codes = new Set(codesOf(report.narrativeWarnings));
  assert.ok(codes.has('DRAFT_CLAUSE_INTERPRETATION_REQUIRED'), JSON.stringify([...codes]));
  assert.ok(codes.has('DRAFT_CLAUSE_MEANING_INCOMPLETE'), JSON.stringify([...codes]));
  assert.ok(report.space, 'Advisory mode still compiles and returns the complete space');
  assert.ok(report.attempts.at(-1).narrativeWarnings.length > 0, 'The successful attempt carries its warnings');

  const clean = await draftBaseline();
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.narrativeWarnings, []);
});

test('advisory mode still fails hard on a broken expression AST or a missing declared entity field', async () => {
  for (const [label, broken] of [
    ['broken expression AST', draft(value => {value.actions[0].guard = {and: []};})],
    ['missing entity field', draft(value => {value.entities[0].fields.splice(0, 1);})],
  ]) {
    const report = await runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: scriptedClient(broken),
      requireProposedAssignment: true, canonicalNarrative: true, narrativeGate: 'advisory', maxAttempts: 1});
    assert.equal(report.ok, false, `${label} must stay blocking under advisory`);
    assert.equal(report.space, null);
    const codes = codesOf(report.validation.diagnostics);
    assert.ok(codes.some(code => !ADVISORY.includes(code)), `${label}: ${JSON.stringify(codes)}`);
  }
});

// ---------------------------------------------------------------------------
// 4. repairSections envelope compatibility and diagnostic precision.
// ---------------------------------------------------------------------------

test('a repair may carry schema and presentationTranslations wrappers and still merge', async () => {
  const base = libraryConversationDraft();
  const incomplete = draft(value => {value.clauseKinds[0].interpretation = '';});
  const client = scriptedClient(incomplete, {schema: 'aisep-rdl-space-draft/1', repairSections: {clauseKinds: base.clauseKinds}});
  const report = await runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: client,
    requireProposedAssignment: true, canonicalNarrative: true, narrativeGate: 'strict', maxAttempts: 2});
  assert.equal(report.ok, true, JSON.stringify(report.validation?.diagnostics ?? report.blockers));
  assert.equal(report.attempts.length, 2);
  assert.equal(report.attempts[0].ok, false);

  const withTranslations = scriptedClient(incomplete, {schema: 'aisep-rdl-space-draft/1',
    repairSections: {clauseKinds: base.clauseKinds},
    presentationTranslations: {locale: 'zh-CN', entries: []}});
  const merged = await runDrafting({text: DRAFT_EXAMPLE.inputText, modelClient: withTranslations,
    requireProposedAssignment: true, canonicalNarrative: true, narrativeGate: 'strict', maxAttempts: 2});
  assert.equal(merged.ok, true, JSON.stringify(merged.validation?.diagnostics ?? merged.blockers));
});

test('a genuinely invalid repair envelope is rejected with the offending key in the message', async () => {
  const base = libraryConversationDraft();
  const incomplete = draft(value => {value.clauseKinds[0].interpretation = '';});

  const extraTopLevel = await runDrafting({text: DRAFT_EXAMPLE.inputText, maxAttempts: 2, requireProposedAssignment: true,
    canonicalNarrative: true, narrativeGate: 'strict',
    modelClient: scriptedClient(incomplete, {schema: 'aisep-rdl-space-draft/1', repairSections: {clauseKinds: base.clauseKinds}, foo: 1})});
  assert.equal(extraTopLevel.ok, false);
  const topLevel = extraTopLevel.attempts.at(-1).diagnostics;
  assert.equal(topLevel[0].code, 'DRAFT_REPAIR_INVALID');
  assert.match(topLevel[0].message, /foo/u);
  assert.match(topLevel[0].message, /Unsupported top-level field/u);

  const invalidSection = await runDrafting({text: DRAFT_EXAMPLE.inputText, maxAttempts: 2, requireProposedAssignment: true,
    canonicalNarrative: true, narrativeGate: 'strict', modelClient: scriptedClient(incomplete, {repairSections: {bogusSection: []}})});
  assert.equal(invalidSection.ok, false);
  const section = invalidSection.attempts.at(-1).diagnostics;
  assert.equal(section[0].code, 'DRAFT_REPAIR_INVALID');
  assert.match(section[0].message, /bogusSection/u);
  assert.match(section[0].message, /Unsupported repairSections key/u);
});
