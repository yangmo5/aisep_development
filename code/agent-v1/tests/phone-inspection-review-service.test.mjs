import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import test from 'node:test';
import {createInspectionReview, recordAgentJudgment, applyHumanReview, invalidateEvidence} from '../server/cases/phone-inspection/human-review.mjs';
import {initializeReviewSession, readReviewSession, reviewJudgment, invalidateReviewEvidence, recordReplacementJudgment, exportFinalReport}
  from '../server/cases/phone-inspection/review-service.mjs';

const SERVICE_URL = new URL('../server/cases/phone-inspection/review-service.mjs', import.meta.url).href;
const syntheticContext = {reviewer: {id: 'reviewer.synthetic-only', role: 'human'}};
async function fixture(t, ids = ['mechanical']) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aisep-review-service-test-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  let state = createInspectionReview({inspectionId: 'inspection.synthetic-service', deviceId: 'GAL-SYNTHETIC-SERVICE', requiredCheckIds: ids});
  for (const checkId of ids) state = recordAgentJudgment(state, {checkId, judgmentId: `judgment.${checkId}`, standardId: 'ecoATM',
    standardVersion: 'supplied-2021-unversioned', ruleSetHash: 'a'.repeat(64), evidenceRefs: [`evidence.${checkId}`],
    judgment: {result: 'unknown', rationale: 'Synthetic uncertain classification.'}, observations: {button_missing: 'unknown'},
    observationRefs: [`raw.${checkId}`]});
  return {directory, state};
}
const confirm = (directory, state, overrides = {}) => reviewJudgment({directory, expectedRevision: state.revision,
  checkId: 'mechanical', expectedJudgmentId: 'judgment.mechanical', decision: 'confirm', reason: 'Synthetic human reviewed saved evidence.', ...overrides}, syntheticContext);
const snapshot = async directory => ({head: await readFile(path.join(directory, 'head.json'), 'utf8'),
  snapshots: (await readdir(path.join(directory, 'snapshots'))).sort()});

test('initialize and reopen a session across processes, persist human correction, then export only the reviewed result', async t => {
  const {directory, state} = await fixture(t);
  assert.deepEqual(await initializeReviewSession({directory, state}), state);
  const reopened = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {readReviewSession} from ${JSON.stringify(SERVICE_URL)}; console.log(JSON.stringify(await readReviewSession({directory:process.argv[1]})));`, directory], {encoding: 'utf8'});
  assert.equal(reopened.status, 0, reopened.stderr); assert.deepEqual(JSON.parse(reopened.stdout), state);
  await assert.rejects(exportFinalReport({directory, expectedRevision: state.revision}), {code: 'FINAL_REPORT_BLOCKED'});
  const reviewed = await confirm(directory, state, {decision: 'amend', reason: 'Human sees a missing button in the same photograph.',
    amendedJudgment: {result: 'N', rationale: 'Human classification correction from unchanged evidence.'}});
  assert.deepEqual(await readReviewSession({directory}), reviewed);
  const original = reviewed.checks.mechanical.judgments[0];
  assert.equal(original.judgment.result, 'unknown'); assert.equal(original.observations.button_missing, 'unknown');
  assert.equal(original.reviews[0].reviewer.id, syntheticContext.reviewer.id);
  const exported = await exportFinalReport({directory, expectedRevision: reviewed.revision});
  assert.equal(exported.report.ok, true); assert.equal(exported.report.results[0].judgment.result, 'N');
  assert.equal(exported.report.results[0].origin, 'human_review');
  assert.deepEqual(JSON.parse(await readFile(exported.file, 'utf8')), exported.report);
  assert.equal((await readdir(path.join(directory, 'snapshots'))).length, 2);
  assert.equal(reviewed.history.length, state.history.length + 1);
});

test('stale review, invalidation and export revisions leave the saved head and history unchanged', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const reviewed = await confirm(directory, state), before = await snapshot(directory);
  await assert.rejects(confirm(directory, state), {code: 'STALE_REVIEW_REVISION'});
  await assert.rejects(invalidateReviewEvidence({directory, expectedRevision: state.revision, evidenceRefs: ['evidence.mechanical'], reason: 'Replacement.'}), {code: 'STALE_REVIEW_REVISION'});
  await assert.rejects(exportFinalReport({directory, expectedRevision: state.revision}), {code: 'STALE_REVIEW_REVISION'});
  assert.deepEqual(await snapshot(directory), before); assert.deepEqual(await readReviewSession({directory}), reviewed);
});

test('a request for evidence and subsequent evidence invalidation remain blocking after reopening', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const requested = await confirm(directory, state, {decision: 'request_evidence', reason: 'A second view is required.'});
  await assert.rejects(exportFinalReport({directory, expectedRevision: requested.revision}), error => {
    assert.equal(error.code, 'FINAL_REPORT_BLOCKED'); assert.deepEqual(error.report.requestEvidenceCheckIds, ['mechanical']); return true;
  });
  const invalidated = await invalidateReviewEvidence({directory, expectedRevision: requested.revision,
    evidenceRefs: ['evidence.mechanical'], reason: 'The source photograph was replaced.'});
  assert.deepEqual(await readReviewSession({directory}), invalidated);
  await assert.rejects(exportFinalReport({directory, expectedRevision: invalidated.revision}), error => {
    assert.equal(error.code, 'FINAL_REPORT_BLOCKED'); assert.deepEqual(error.report.invalidatedCheckIds, ['mechanical']); return true;
  });
  assert.equal(invalidated.checks.mechanical.judgments[0].reviews.length, 1);
});

test('request evidence, replace it with a fresh agent judgment, reopen, and require another human review', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const requested = await confirm(directory, state, {decision: 'request_evidence', reason: 'Supply the missing side view.'});
  const replaced = await invalidateReviewEvidence({directory, expectedRevision: requested.revision,
    evidenceRefs: ['evidence.mechanical'], reason: 'Original photo replaced by complete views.'});
  const judgment = {checkId: 'mechanical', judgmentId: 'judgment.mechanical.new', standardId: 'ecoATM',
    standardVersion: 'supplied-2021-unversioned', ruleSetHash: 'a'.repeat(64), evidenceRefs: ['evidence.mechanical.new'],
    judgment: {result: 'N', rationale: 'New agent judgment from the replacement evidence.'}, observations: {button_missing: 'present'}, observationRefs: ['raw.new']};
  await assert.rejects(recordReplacementJudgment({directory, expectedRevision: state.revision, judgment}), {code: 'STALE_REVIEW_REVISION'});
  const pending = await recordReplacementJudgment({directory, expectedRevision: replaced.revision, judgment});
  assert.equal(pending.checks.mechanical.judgments.length, 2);
  assert.equal(pending.checks.mechanical.judgments[0].judgment.result, 'unknown');
  assert.equal(pending.checks.mechanical.judgments[1].status, 'pending');
  await assert.rejects(exportFinalReport({directory, expectedRevision: pending.revision}), {code: 'FINAL_REPORT_BLOCKED'});
  const reopened = await readReviewSession({directory});
  const reviewed = await confirm(directory, reopened, {expectedJudgmentId: judgment.judgmentId});
  assert.equal((await exportFinalReport({directory, expectedRevision: reviewed.revision})).report.results[0].judgment.result, 'N');
});

test('reviewer authority is accepted only through caller-authenticated context and model body identities cannot override it', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const input = {directory, expectedRevision: state.revision, checkId: 'mechanical', expectedJudgmentId: 'judgment.mechanical',
    decision: 'confirm', reason: 'Synthetic review.', reviewer: syntheticContext.reviewer};
  const before = await snapshot(directory);
  await assert.rejects(reviewJudgment(input), {code: 'HUMAN_REVIEWER_REQUIRED'});
  await assert.rejects(reviewJudgment(input, {reviewer: {id: 'model', role: 'model'}}), {code: 'HUMAN_REVIEWER_REQUIRED'});
  assert.deepEqual(await snapshot(directory), before);
  const reviewed = await reviewJudgment({...input, reviewer: {id: 'untrusted-body', role: 'model'}}, syntheticContext);
  assert.equal(reviewed.checks.mechanical.judgments[0].reviews[0].reviewer.id, syntheticContext.reviewer.id);
});

test('exclusive locking and revision checks prevent concurrent reviews from losing updates', async t => {
  const {directory, state} = await fixture(t, ['mechanical', 'lcd']); await initializeReviewSession({directory, state});
  const result = await Promise.allSettled([confirm(directory, state), confirm(directory, state, {checkId: 'lcd', expectedJudgmentId: 'judgment.lcd'})]);
  assert.equal(result.filter(item => item.status === 'fulfilled').length, 1);
  const failure = result.find(item => item.status === 'rejected').reason;
  assert.ok(['REVIEW_SESSION_BUSY', 'STALE_REVIEW_REVISION'].includes(failure.code), failure.code);
  const saved = await readReviewSession({directory}); assert.equal(saved.revision, state.revision + 1);
  assert.equal(saved.history.filter(item => item.type === 'human_review_applied').length, 1);
  const pendingId = saved.requiredCheckIds.find(id => saved.checks[id].judgments[0].status === 'pending');
  const complete = await confirm(directory, saved, {checkId: pendingId, expectedJudgmentId: `judgment.${pendingId}`});
  assert.equal((await exportFinalReport({directory, expectedRevision: complete.revision})).report.ok, true);
});

test('initialization cannot replace an existing session or bypass a held filesystem lock', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const before = await snapshot(directory);
  await assert.rejects(initializeReviewSession({directory, state}), {code: 'REVIEW_SESSION_EXISTS'});
  await writeFile(path.join(directory, '.review-session.lock'), 'held by synthetic competing process', {flag: 'wx'});
  await assert.rejects(confirm(directory, state), {code: 'REVIEW_SESSION_BUSY'});
  assert.deepEqual(await snapshot(directory), before);
  await rm(path.join(directory, '.review-session.lock'));
});

test('initialization rejects imported human reviews and evidence decisions before saving any session state', async t => {
  const {state} = await fixture(t);
  const review = decision => applyHumanReview(state, {checkId: 'mechanical', expectedJudgmentId: 'judgment.mechanical',
    expectedRevision: state.revision, decision, reason: 'Untrusted imported approval.', reviewer: {id: 'fabricated-import', role: 'human'},
    ...(decision === 'amend' ? {amendedJudgment: {result: 'N'}} : {})});
  const variants = [
    ['confirmed', review('confirm')], ['amended', review('amend')], ['request_evidence', review('request_evidence')],
    ['invalidated', invalidateEvidence(state, {evidenceRefs: ['evidence.mechanical'], reason: 'Imported evidence replacement.'})],
    ['review retained on a pending judgment', (() => { const value = review('confirm'); value.checks.mechanical.judgments[0].status = 'pending'; return value; })()],
    ['effective judgment without a review', (() => { const value = structuredClone(state); value.checks.mechanical.judgments[0].effectiveJudgment = {result: 'Y'}; return value; })()],
    ['human review history without a settled judgment', (() => { const value = structuredClone(state); value.history.push(review('confirm').history.at(-1)); return value; })()],
    ['evidence invalidation history without invalidated references', (() => { const value = structuredClone(state); value.history.push({type: 'evidence_invalidated', revision: value.revision}); return value; })()],
    ['invalidated evidence references on a pending judgment', (() => { const value = structuredClone(state); value.invalidatedEvidenceRefs = ['evidence.old']; return value; })()],
    ['a superseded judgment that retains an imported review', (() => { const value = structuredClone(state), judgment = value.checks.mechanical.judgments[0];
      return recordAgentJudgment(review('confirm'), {...judgment, judgmentId: 'judgment.mechanical.new'}); })()]
  ];
  for (const [name, seed] of variants) await t.test(name, async child => {
    const {directory} = await fixture(child);
    await assert.rejects(initializeReviewSession({directory, state: seed}), {code: 'UNREVIEWED_INITIAL_STATE_REQUIRED'});
    assert.deepEqual(await readdir(directory), []);
    await assert.rejects(readReviewSession({directory}), {code: 'REVIEW_SESSION_NOT_FOUND'});
  });
});

test('initialization accepts missing checks and superseded candidates that have never been reviewed', async t => {
  const {directory, state} = await fixture(t);
  const original = state.checks.mechanical.judgments[0];
  const candidate = recordAgentJudgment(state, {...original, judgmentId: 'judgment.mechanical.new'});
  assert.deepEqual(await initializeReviewSession({directory, state: candidate}), candidate);
  const missing = createInspectionReview({inspectionId: 'inspection.missing', deviceId: 'GAL-SYNTHETIC-MISSING', requiredCheckIds: ['mechanical']});
  const other = await fixture(t);
  assert.deepEqual(await initializeReviewSession({directory: other.directory, state: missing}), missing);
});

test('read verifies saved snapshot bytes and rejects a corrupt snapshot or escaping head path', async t => {
  const {directory, state} = await fixture(t); await initializeReviewSession({directory, state});
  const headFile = path.join(directory, 'head.json'), head = JSON.parse(await readFile(headFile, 'utf8'));
  await writeFile(path.join(directory, head.snapshotFile), '{}');
  await assert.rejects(readReviewSession({directory}), {code: 'REVIEW_SESSION_CORRUPT'});
  await writeFile(headFile, JSON.stringify({...head, snapshotFile: '../outside.json'}));
  await assert.rejects(readReviewSession({directory}), {code: 'REVIEW_SESSION_CORRUPT'});
});
