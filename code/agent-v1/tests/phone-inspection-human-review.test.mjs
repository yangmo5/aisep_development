import assert from 'node:assert/strict';
import test from 'node:test';
import {createInspectionReview, recordAgentJudgment, applyHumanReview, invalidateEvidence, buildFinalReport}
  from '../server/cases/phone-inspection/human-review.mjs';

const FIXED_AT = '2026-11-23T13:00:00.000Z';
const human = {id: 'reviewer.synthetic-test', role: 'human'};
const create = (requiredCheckIds = ['mechanical']) => createInspectionReview({inspectionId: 'inspection.synthetic-test',
  deviceId: 'GAL-SYNTHETIC-001', requiredCheckIds, createdAt: FIXED_AT});
const agent = (state, overrides = {}) => recordAgentJudgment(state, {checkId: 'mechanical', standardId: 'ecoATM',
  standardVersion: 'supplied-2021-unversioned', ruleSetHash: 'a'.repeat(64), evidenceRefs: ['evidence.original'],
  judgmentId: 'judgment.original', judgment: {result: 'unknown', rationale: 'Image observation is uncertain.'},
  observations: {button_missing: 'unknown', image: {rawObservationRef: 'raw.original'}}, observationRefs: ['raw.original'],
  sourceRefs: ['ecoatm.mechanical.negative.p9'], recordedAt: FIXED_AT, ...overrides});
const review = (state, overrides = {}) => applyHumanReview(state, {checkId: 'mechanical', expectedJudgmentId: 'judgment.original',
  expectedRevision: state.revision, decision: 'confirm', reviewer: human, reason: 'Inspected the saved evidence.', reviewedAt: FIXED_AT, ...overrides});
const current = (state, checkId = 'mechanical') => state.checks[checkId].judgments.find(item => item.judgmentId === state.checks[checkId].currentJudgmentId);

test('every required check starts missing and an agent judgment remains pending until a human reviews it', () => {
  const initial = create(['mechanical', 'lcd']);
  const initialSnapshot = structuredClone(initial);
  assert.deepEqual(buildFinalReport(initial).missingCheckIds, ['mechanical', 'lcd']);
  const pending = agent(initial);
  assert.deepEqual(initial, initialSnapshot);
  assert.equal(pending.revision, 1);
  assert.equal(current(pending).status, 'pending');
  const report = buildFinalReport(pending);
  assert.equal(report.ok, false); assert.equal(report.status, 'blocked');
  assert.deepEqual(report.missingCheckIds, ['lcd']); assert.deepEqual(report.pendingCheckIds, ['mechanical']);
  assert.deepEqual(report.results, []);
  assert.throws(() => agent(initial, {checkId: 'unknown'}), {code: 'UNKNOWN_CHECK'});
  assert.throws(() => review(initial, {checkId: 'unknown'}), {code: 'UNKNOWN_CHECK'});
  assert.throws(() => create(['mechanical', 'mechanical']), {code: 'INVALID_REQUIRED_CHECKS'});
});

test('human confirmation preserves an unknown result and records identity, time, reason and exact judgment', () => {
  const pending = agent(create());
  const before = structuredClone(pending);
  const confirmed = review(pending);
  assert.deepEqual(pending, before);
  assert.equal(current(confirmed).status, 'confirmed');
  assert.deepEqual(current(confirmed).judgment, before.checks.mechanical.judgments[0].judgment);
  assert.deepEqual(current(confirmed).reviews[0].reviewer, human);
  assert.equal(current(confirmed).reviews[0].reviewedAt, FIXED_AT);
  assert.equal(current(confirmed).reviews[0].reason, 'Inspected the saved evidence.');
  const report = buildFinalReport(confirmed);
  assert.equal(report.ok, true); assert.equal(report.results[0].judgment.result, 'unknown');
  assert.equal(report.results[0].origin, 'human_review');
  assert.equal(report.results[0].reviewDecision, 'confirm');
  assert.equal(report.results[0].standardId, 'ecoATM');
});

test('a human can correct unknown to N with a reason without changing or inventing underlying physical observations', () => {
  const pending = agent(create());
  const original = structuredClone(current(pending));
  const amended = review(pending, {decision: 'amend', reason: 'The original photo clearly shows the missing side button.',
    amendedJudgment: {result: 'N', rationale: 'Human review identifies a missing button in the same saved photo.'}});
  const judgment = current(amended);
  assert.equal(judgment.status, 'amended');
  assert.deepEqual(judgment.judgment, original.judgment);
  assert.deepEqual(judgment.observations, original.observations);
  assert.deepEqual(judgment.observationRefs, original.observationRefs);
  assert.deepEqual(judgment.evidenceRefs, original.evidenceRefs);
  const report = buildFinalReport(amended);
  assert.equal(report.results[0].judgment.result, 'N');
  assert.deepEqual(report.results[0].originalJudgment, original.judgment);
  assert.equal(report.results[0].origin, 'human_review');
  assert.deepEqual(report.results[0].observations, original.observations);
  assert.throws(() => review(pending, {decision: 'amend', reason: '', amendedJudgment: {result: 'N'}}), {code: 'REVIEW_REASON_REQUIRED'});
  assert.throws(() => review(pending, {decision: 'amend', amendedJudgment: {result: 'N', observations: {button_missing: 'present'}}}), {code: 'INVALID_JUDGMENT'});
  assert.throws(() => review(pending, {decision: 'amend', observations: {button_missing: 'present'}, amendedJudgment: {result: 'N'}}), {code: 'PHYSICAL_FACT_MUTATION_DENIED'});
});

test('requesting more evidence blocks finalization and cannot be silently confirmed without a replacement judgment', () => {
  const requested = review(agent(create()), {decision: 'request_evidence', reason: 'The side button is occluded; supply another photo.'});
  assert.equal(current(requested).status, 'request_evidence');
  const report = buildFinalReport(requested);
  assert.equal(report.ok, false); assert.deepEqual(report.requestEvidenceCheckIds, ['mechanical']);
  assert.deepEqual(report.results, []);
  assert.throws(() => review(requested), {code: 'REVIEW_ALREADY_SETTLED'});
  const replacement = agent(requested, {judgmentId: 'judgment.replacement', evidenceRefs: ['evidence.new'], judgment: {result: 'N'}});
  assert.equal(current(replacement).status, 'pending');
  assert.equal(replacement.checks.mechanical.judgments[0].status, 'superseded');
});

test('model authority, malformed decisions, stale revisions, stale judgments and replayed reviews are rejected', () => {
  const pending = agent(create());
  for (const reviewer of [{id: 'model', role: 'agent'}, {id: 'model', role: 'model'}, {id: '', role: 'human'}, null]) {
    assert.throws(() => review(pending, {reviewer}), {code: 'HUMAN_REVIEWER_REQUIRED'});
  }
  assert.throws(() => review(pending, {decision: 'approve'}), {code: 'INVALID_REVIEW_DECISION'});
  assert.throws(() => review(pending, {expectedRevision: 0}), {code: 'STALE_REVIEW_REVISION'});
  assert.throws(() => review(pending, {expectedJudgmentId: 'judgment.older'}), {code: 'STALE_JUDGMENT'});
  const confirmed = review(pending);
  assert.throws(() => review(confirmed, {expectedRevision: pending.revision}), {code: 'STALE_REVIEW_REVISION'});
  assert.throws(() => review(confirmed), {code: 'REVIEW_ALREADY_SETTLED'});
  assert.throws(() => agent(pending), {code: 'JUDGMENT_ID_CONFLICT'});
  assert.throws(() => agent(create(), {judgment: {result: 'pass'}}), {code: 'INVALID_JUDGMENT'});
});

test('mixed standards require every declared check to receive its own current human review before reporting', () => {
  let state = agent(create(['mechanical', 'lcd', 'ctia']));
  state = agent(state, {checkId: 'lcd', judgmentId: 'judgment.lcd', evidenceRefs: ['evidence.lcd'], judgment: {result: 'Y'}});
  state = agent(state, {checkId: 'ctia', judgmentId: 'judgment.ctia', standardId: 'CTIA', standardVersion: 'test-only-2026', evidenceRefs: ['evidence.ctia'], judgment: {result: 'N'}});
  state = review(state);
  state = review(state, {checkId: 'lcd', expectedJudgmentId: 'judgment.lcd'});
  const partial = buildFinalReport(state);
  assert.equal(partial.ok, false); assert.deepEqual(partial.pendingCheckIds, ['ctia']); assert.deepEqual(partial.results, []);
  state = review(state, {checkId: 'ctia', expectedJudgmentId: 'judgment.ctia'});
  const final = buildFinalReport(state);
  assert.equal(final.ok, true); assert.equal(final.results.length, 3);
  assert.deepEqual(final.results.map(item => [item.checkId, item.standardId, item.judgment.result]),
    [['mechanical', 'ecoATM', 'unknown'], ['lcd', 'ecoATM', 'Y'], ['ctia', 'CTIA', 'N']]);
});

test('replaced evidence selectively invalidates dependent reviews and never changes unrelated checks', () => {
  let state = agent(create(['mechanical', 'lcd']));
  state = agent(state, {checkId: 'lcd', judgmentId: 'judgment.lcd', evidenceRefs: ['evidence.lcd'], judgment: {result: 'Y'}});
  state = review(state); state = review(state, {checkId: 'lcd', expectedJudgmentId: 'judgment.lcd'});
  const lcdBefore = structuredClone(state.checks.lcd);
  const invalidated = invalidateEvidence(state, {evidenceRefs: ['evidence.original'], reason: 'The source photograph was replaced.', invalidatedAt: FIXED_AT});
  assert.equal(current(invalidated).status, 'invalidated');
  assert.deepEqual(invalidated.checks.lcd, lcdBefore);
  const blocked = buildFinalReport(invalidated);
  assert.equal(blocked.ok, false); assert.deepEqual(blocked.invalidatedCheckIds, ['mechanical']);
  assert.throws(() => review(invalidated), {code: 'JUDGMENT_INVALIDATED'});
  assert.throws(() => agent(invalidated, {judgmentId: 'judgment.reuse'}), {code: 'EVIDENCE_INVALIDATED'});
  const fresh = agent(invalidated, {judgmentId: 'judgment.new', evidenceRefs: ['evidence.new'], judgment: {result: 'N'}});
  assert.equal(buildFinalReport(fresh).ok, false);
  const corrected = review(fresh, {expectedJudgmentId: 'judgment.new'});
  assert.equal(buildFinalReport(corrected).ok, true);
  assert.equal(corrected.checks.mechanical.judgments.length, 2);
});

test('a new judgment for the same check invalidates prior human approval even when evidence references are unchanged', () => {
  const confirmed = review(agent(create()));
  const changed = agent(confirmed, {judgmentId: 'judgment.changed', judgment: {result: 'Y'}});
  assert.equal(current(changed).status, 'pending'); assert.equal(buildFinalReport(changed).ok, false);
  assert.equal(changed.checks.mechanical.judgments[0].status, 'superseded');
  assert.equal(changed.checks.mechanical.judgments[0].reviews.length, 1);
  assert.throws(() => review(changed), {code: 'STALE_JUDGMENT'});
});

test('serialization and reopening preserve full review evidence and returned snapshots cannot mutate state', () => {
  const observations = {button_missing: 'unknown', nested: {measurements: [1, 2]}};
  const pending = agent(create(), {observations});
  observations.nested.measurements.push(3);
  assert.deepEqual(current(pending).observations.nested.measurements, [1, 2]);
  const confirmed = review(pending);
  const reopened = JSON.parse(JSON.stringify(confirmed));
  assert.deepEqual(buildFinalReport(reopened), buildFinalReport(confirmed));
  const report = buildFinalReport(reopened); report.results[0].observations.nested.measurements.push(4);
  assert.deepEqual(current(reopened).observations.nested.measurements, [1, 2]);
  assert.equal(reopened.history.length, 2);
});

test('shared replaced evidence invalidates every dependent standard while unrelated evidence invalidates none', () => {
  let state = agent(create(['mechanical', 'ctia']));
  state = agent(state, {checkId: 'ctia', judgmentId: 'judgment.ctia', standardId: 'CTIA'});
  state = review(state); state = review(state, {checkId: 'ctia', expectedJudgmentId: 'judgment.ctia'});
  const unchanged = invalidateEvidence(state, {evidenceRefs: ['evidence.unrelated'], reason: 'Another photograph was replaced.'});
  assert.deepEqual(unchanged.checks, state.checks); assert.equal(buildFinalReport(unchanged).ok, true);
  const shared = invalidateEvidence(unchanged, {evidenceRefs: ['evidence.original'], reason: 'The shared source photograph was replaced.'});
  assert.deepEqual(buildFinalReport(shared).invalidatedCheckIds, ['mechanical', 'ctia']);
  assert.deepEqual(shared.history.at(-1).affectedCheckIds, ['mechanical', 'ctia']);
});

test('observations must remain exact JSON and cannot silently drop accessors, sparse elements or extra array properties', () => {
  const extraArray = [1, 2]; extraArray.extra = 'would be lost by JSON serialization';
  const sparse = []; sparse.length = 2; sparse[0] = 1;
  const disguisedSparse = []; disguisedSparse.length = 2; disguisedSparse[0] = 1; disguisedSparse.extra = 'must not replace the missing JSON array element';
  const accessor = {}; Object.defineProperty(accessor, 'value', {enumerable: true, get() { throw new Error('Accessor must not run.'); }});
  for (const observations of [{measurements: extraArray}, {measurements: sparse}, {measurements: disguisedSparse}, accessor, {value: undefined}, {value: NaN}]) {
    assert.throws(() => agent(create(), {observations}), {code: 'INVALID_OBSERVATIONS'});
  }
});
