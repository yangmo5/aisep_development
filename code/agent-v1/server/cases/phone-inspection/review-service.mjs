// Local persistence boundary: callers choose the session directory and authenticate
// reviewer context. Model/action bodies never establish a reviewer identity.
// Immutable snapshots include the complete history; head replacement is atomic.
// A held/stale lock fails closed and requires operator recovery, never lock theft.
import {createHash, randomUUID} from 'node:crypto';
import {mkdir, open, readFile, rename, rm, access} from 'node:fs/promises';
import path from 'node:path';
import {applyHumanReview, invalidateEvidence, recordAgentJudgment, buildFinalReport} from './human-review.mjs';

const SCHEMA = 'phone-inspection-review-session/1';
const sha256 = value => createHash('sha256').update(value).digest('hex');
const fail = (code, message, details = {}) => { throw Object.assign(new Error(message), {code, ...details}); };
function rootOf(directory) {
  if (typeof directory !== 'string' || !directory.trim()) fail('REVIEW_DIRECTORY_REQUIRED', 'A session directory is required.');
  return path.resolve(directory);
}
async function exists(file) { try { await access(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
async function writeExclusive(file, bytes) {
  const handle = await open(file, 'wx');
  try { await handle.writeFile(bytes, 'utf8'); await handle.sync(); } finally { await handle.close(); }
}
async function locked(root, action) {
  await mkdir(root, {recursive: true});
  const lockFile = path.join(root, '.review-session.lock');
  let lock;
  try { lock = await open(lockFile, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') fail('REVIEW_SESSION_BUSY', 'Another operation holds the review session lock.'); throw error; }
  try {
    await lock.writeFile(JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()}));
    return await action();
  } finally { await lock.close(); await rm(lockFile); }
}
async function load(root) {
  let head;
  try { head = JSON.parse(await readFile(path.join(root, 'head.json'), 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') fail('REVIEW_SESSION_NOT_FOUND', 'The review session is not initialized.');
    fail('REVIEW_SESSION_CORRUPT', 'The saved session head is invalid.');
  }
  if (head?.schema !== SCHEMA || !Number.isSafeInteger(head.revision) || head.revision < 0
    || !/^snapshots\/revision-\d+-[a-f0-9-]+\.json$/u.test(head.snapshotFile ?? '')
    || !/^[a-f0-9]{64}$/u.test(head.snapshotSha256 ?? '')) fail('REVIEW_SESSION_CORRUPT', 'The session head metadata is invalid.');
  try {
    const bytes = await readFile(path.join(root, head.snapshotFile));
    if (sha256(bytes) !== head.snapshotSha256) fail('REVIEW_SESSION_CORRUPT', 'The current snapshot bytes do not match the saved hash.');
    const state = JSON.parse(bytes);
    buildFinalReport(state);
    if (state.revision !== head.revision) fail('REVIEW_SESSION_CORRUPT', 'Snapshot revision differs from the session head.');
    return state;
  } catch (error) {
    if (error.code === 'REVIEW_SESSION_CORRUPT') throw error;
    fail('REVIEW_SESSION_CORRUPT', 'The current session snapshot is missing or invalid.');
  }
}
async function commit(root, state) {
  buildFinalReport(state);
  await mkdir(path.join(root, 'snapshots'), {recursive: true});
  const bytes = JSON.stringify(state, null, 2) + '\n';
  const snapshotFile = `snapshots/revision-${state.revision}-${randomUUID()}.json`;
  await writeExclusive(path.join(root, snapshotFile), bytes);
  const head = {schema: SCHEMA, revision: state.revision, snapshotFile, snapshotSha256: sha256(bytes)};
  const temporary = path.join(root, `head-${randomUUID()}.tmp`);
  try {
    await writeExclusive(temporary, JSON.stringify(head, null, 2) + '\n');
    await rename(temporary, path.join(root, 'head.json'));
  } finally { await rm(temporary, {force: true}); }
  return JSON.parse(bytes);
}
function assertRevision(state, expectedRevision) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision !== state.revision) {
    fail('STALE_REVIEW_REVISION', 'Reload the session before applying this operation.', {expectedRevision, actualRevision: state.revision});
  }
}
async function update(directory, expectedRevision, operation) {
  const root = rootOf(directory);
  return locked(root, async () => {
    const state = await load(root); assertRevision(state, expectedRevision);
    return commit(root, operation(state));
  });
}

function unreviewedSeed(value) {
  buildFinalReport(value);
  const state = JSON.parse(JSON.stringify(value));
  const hasPriorDecision = state.invalidatedEvidenceRefs.length > 0
    || state.history.some(entry => entry?.type !== 'agent_judgment_recorded')
    || Object.values(state.checks).some(check =>
      ['reviews', 'effectiveJudgment', 'invalidations'].some(key => Object.hasOwn(check, key))
      || (check.currentJudgmentId === null && check.judgments.length > 0)
      || check.judgments.some(judgment => judgment.status !== (judgment.judgmentId === check.currentJudgmentId ? 'pending' : 'superseded')
        || !Array.isArray(judgment.reviews) || judgment.reviews.length > 0
        || Object.hasOwn(judgment, 'effectiveJudgment') || Object.hasOwn(judgment, 'invalidations')));
  if (hasPriorDecision) fail('UNREVIEWED_INITIAL_STATE_REQUIRED', 'Initialization accepts only new candidates without prior human reviews or evidence decisions.');
  return state;
}

export async function initializeReviewSession({directory, state} = {}) {
  const root = rootOf(directory);
  return locked(root, async () => {
    if (await exists(path.join(root, 'head.json'))) fail('REVIEW_SESSION_EXISTS', 'An initialized session cannot be replaced.');
    return commit(root, unreviewedSeed(state));
  });
}

export async function readReviewSession({directory} = {}) { return load(rootOf(directory)); }

export async function reviewJudgment(input = {}, context = {}) {
  const reviewer = context?.reviewer;
  if (!reviewer || typeof reviewer.id !== 'string' || !reviewer.id.trim() || reviewer.role !== 'human') {
    fail('HUMAN_REVIEWER_REQUIRED', 'Caller-authenticated human reviewer context is required.');
  }
  const {directory, expectedRevision, checkId, expectedJudgmentId, decision, reason, amendedJudgment} = input;
  return update(directory, expectedRevision, state => applyHumanReview(state,
    {expectedRevision, checkId, expectedJudgmentId, decision, reason, ...(amendedJudgment === undefined ? {} : {amendedJudgment}), reviewer}));
}

export async function invalidateReviewEvidence({directory, expectedRevision, evidenceRefs, reason} = {}) {
  return update(directory, expectedRevision, state => invalidateEvidence(state, {expectedRevision, evidenceRefs, reason}));
}

export async function recordReplacementJudgment({directory, expectedRevision, judgment} = {}) {
  return update(directory, expectedRevision, state => recordAgentJudgment(state, {...judgment, expectedRevision}));
}

export async function exportFinalReport({directory, expectedRevision} = {}) {
  const root = rootOf(directory);
  return locked(root, async () => {
    const state = await load(root); assertRevision(state, expectedRevision);
    const report = buildFinalReport(state);
    if (!report.ok) fail('FINAL_REPORT_BLOCKED', 'Every required current judgment needs human review before export.', {report});
    await mkdir(path.join(root, 'final-reports'), {recursive: true});
    const file = path.join(root, 'final-reports', `revision-${state.revision}-${randomUUID()}.json`);
    await writeExclusive(file, JSON.stringify(report, null, 2) + '\n');
    return {report, file};
  });
}
