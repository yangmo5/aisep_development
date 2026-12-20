// Pure, serializable case-level review state. The caller authenticates reviewer
// identity and persists returned snapshots; this module performs no I/O or model
// calls. Human classification corrections never rewrite physical observations.
const SCHEMA = 'phone-inspection-human-review/1';
const REPORT_SCHEMA = 'phone-inspection-reviewed-report/1';
const RESULTS = new Set(['Y', 'N', 'unknown']);
const DECISIONS = new Set(['confirm', 'amend', 'request_evidence']);
const RESERVED = new Set(['__proto__', 'prototype', 'constructor']);
const fail = (code, message, details = {}) => { throw Object.assign(new Error(message), {code, ...details}); };
const text = value => typeof value === 'string' && value.trim().length > 0;
const safeId = value => text(value) && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)
  && !value.split(/[.:-]/u).some(part => RESERVED.has(part));
const uniqueTexts = value => Array.isArray(value) && value.length > 0 && value.every(text) && new Set(value).size === value.length;

function cloneJson(value, code = 'INVALID_JSON_DATA') {
  const active = new Set();
  const inspect = item => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (typeof item !== 'object' || active.has(item)) fail(code, 'Expected finite, acyclic plain JSON data.');
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) fail(code, 'Expected plain JSON objects.');
    active.add(item);
    const descriptors = Object.getOwnPropertyDescriptors(item);
    if (Object.getOwnPropertySymbols(item).length) fail(code, 'JSON data cannot contain symbol properties.');
    if (Array.isArray(item)) {
      const keys = Object.keys(descriptors).filter(key => key !== 'length');
      if (keys.length !== item.length || keys.some((key, index) => key !== String(index))) fail(code, 'JSON arrays must be dense and have no extra properties.');
    }
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (Array.isArray(item) && key === 'length') continue;
      if (RESERVED.has(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) fail(code, 'JSON data contains an unsupported property.');
      inspect(descriptor.value);
    }
    active.delete(item);
  };
  inspect(value);
  return JSON.parse(JSON.stringify(value));
}

function timestamp(value) {
  const date = value === undefined ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime())) fail('INVALID_TIMESTAMP', 'A valid timestamp is required.');
  return date.toISOString();
}

function requireState(value) {
  const state = cloneJson(value, 'INVALID_REVIEW_STATE');
  if (state?.schema !== SCHEMA || !safeId(state.inspectionId) || !text(state.deviceId)
    || !Number.isSafeInteger(state.revision) || state.revision < 0 || !uniqueTexts(state.requiredCheckIds)
    || !state.requiredCheckIds.every(safeId) || !state.checks || Array.isArray(state.checks)
    || !Array.isArray(state.history) || !Array.isArray(state.invalidatedEvidenceRefs)
    || Object.keys(state.checks).length !== state.requiredCheckIds.length
    || state.requiredCheckIds.some(id => !Object.hasOwn(state.checks, id) || state.checks[id].checkId !== id || !Array.isArray(state.checks[id].judgments))) {
    fail('INVALID_REVIEW_STATE', 'Expected a complete inspection review state.');
  }
  return state;
}

function checkFor(state, checkId) {
  if (!safeId(checkId) || !state.requiredCheckIds.includes(checkId)) fail('UNKNOWN_CHECK', 'The check is not declared for this inspection.', {checkId});
  return state.checks[checkId];
}

function currentJudgment(check) {
  if (check.currentJudgmentId === null) return null;
  const current = check.judgments.find(item => item.judgmentId === check.currentJudgmentId);
  if (!current) fail('INVALID_REVIEW_STATE', 'The current judgment is missing from its history.');
  return current;
}

function judgmentData(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !RESULTS.has(value.result)
    || Object.keys(value).some(key => !['result', 'rationale'].includes(key))
    || (value.rationale !== undefined && !text(value.rationale))) {
    fail('INVALID_JUDGMENT', 'A judgment must contain result Y, N or unknown and an optional nonempty rationale only.');
  }
  return cloneJson(value, 'INVALID_JUDGMENT');
}

function optionalRefs(value, code) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every(text) || new Set(value).size !== value.length) fail(code, 'References must be unique nonempty strings.');
  return [...value];
}

function expectedRevision(state, supplied, required = false) {
  if ((required || supplied !== undefined) && supplied !== state.revision) fail('STALE_REVIEW_REVISION', 'The inspection changed; reload before applying this operation.', {expectedRevision: supplied, actualRevision: state.revision});
}

export function createInspectionReview({inspectionId, deviceId, requiredCheckIds, createdAt} = {}) {
  if (!safeId(inspectionId) || !text(deviceId)) fail('INVALID_INSPECTION_IDENTITY', 'A valid inspection identifier and device identifier are required.');
  if (!uniqueTexts(requiredCheckIds) || !requiredCheckIds.every(safeId)) fail('INVALID_REQUIRED_CHECKS', 'Required check identifiers must be nonempty, safe and unique.');
  return {schema: SCHEMA, inspectionId, deviceId, createdAt: timestamp(createdAt), revision: 0,
    requiredCheckIds: [...requiredCheckIds], checks: Object.fromEntries(requiredCheckIds.map(checkId => [checkId,
      {checkId, currentJudgmentId: null, judgments: []}])), invalidatedEvidenceRefs: [], history: []};
}

export function recordAgentJudgment(value, input = {}) {
  const state = requireState(value), check = checkFor(state, input.checkId);
  expectedRevision(state, input.expectedRevision);
  if (!safeId(input.judgmentId)) fail('INVALID_JUDGMENT_ID', 'A stable judgment identifier is required.');
  if (Object.values(state.checks).some(item => item.judgments.some(judgment => judgment.judgmentId === input.judgmentId))) fail('JUDGMENT_ID_CONFLICT', 'A judgment identifier cannot be reused.');
  if (!text(input.standardId) || !text(input.standardVersion) || !/^[a-f0-9]{64}$/u.test(input.ruleSetHash ?? '')) {
    fail('INVALID_STANDARD_REFERENCE', 'Standard identifier, version and exact ruleset SHA-256 are required.');
  }
  if (!uniqueTexts(input.evidenceRefs)) fail('INVALID_EVIDENCE_REFS', 'Each judgment must reference its saved evidence.');
  if (input.evidenceRefs.some(ref => state.invalidatedEvidenceRefs.includes(ref))) fail('EVIDENCE_INVALIDATED', 'A new judgment cannot depend on replaced evidence.');
  const judgment = judgmentData(input.judgment);
  const observations = cloneJson(input.observations, 'INVALID_OBSERVATIONS');
  if (observations === null || typeof observations !== 'object' || Array.isArray(observations)) fail('INVALID_OBSERVATIONS', 'Structured original observations are required.');
  const observationRefs = optionalRefs(input.observationRefs, 'INVALID_OBSERVATION_REFS');
  const sourceRefs = optionalRefs(input.sourceRefs, 'INVALID_SOURCE_REFS');
  const recordedAt = timestamp(input.recordedAt);
  const previous = currentJudgment(check);
  if (previous) previous.status = 'superseded';
  check.judgments.push({judgmentId: input.judgmentId, checkId: input.checkId, standardId: input.standardId,
    standardVersion: input.standardVersion, ruleSetHash: input.ruleSetHash, evidenceRefs: [...input.evidenceRefs],
    judgment, observations, observationRefs, sourceRefs, recordedAt, status: 'pending', reviews: []});
  check.currentJudgmentId = input.judgmentId;
  state.revision++;
  state.history.push({type: 'agent_judgment_recorded', revision: state.revision, checkId: input.checkId,
    judgmentId: input.judgmentId, previousJudgmentId: previous?.judgmentId ?? null, at: recordedAt});
  return state;
}

export function applyHumanReview(value, input = {}) {
  const state = requireState(value), check = checkFor(state, input.checkId);
  expectedRevision(state, input.expectedRevision, true);
  const current = currentJudgment(check);
  if (!current || current.judgmentId !== input.expectedJudgmentId) fail('STALE_JUDGMENT', 'The referenced judgment is no longer current.');
  if (current.status === 'invalidated') fail('JUDGMENT_INVALIDATED', 'Replaced evidence requires a new agent judgment and human review.');
  if (current.status !== 'pending') fail('REVIEW_ALREADY_SETTLED', 'The current judgment already has a review decision.');
  if (!DECISIONS.has(input.decision)) fail('INVALID_REVIEW_DECISION', 'The review decision must be confirm, amend or request_evidence.');
  if (!input.reviewer || !text(input.reviewer.id) || input.reviewer.role !== 'human') fail('HUMAN_REVIEWER_REQUIRED', 'An authenticated human reviewer is required.');
  if (!text(input.reason)) fail('REVIEW_REASON_REQUIRED', 'A human review reason is required.');
  if (['observations', 'observationRefs', 'evidenceRefs', 'standardId', 'standardVersion', 'ruleSetHash'].some(key => input[key] !== undefined)) {
    fail('PHYSICAL_FACT_MUTATION_DENIED', 'Human review cannot rewrite recorded observations, evidence or standard provenance.');
  }
  if (input.decision !== 'amend' && input.amendedJudgment !== undefined) fail('INVALID_REVIEW_DECISION', 'Only an amendment may supply a replacement classification.');
  const amendedJudgment = input.decision === 'amend' ? judgmentData(input.amendedJudgment) : null;
  const reviewer = cloneJson(input.reviewer, 'HUMAN_REVIEWER_REQUIRED');
  const reviewedAt = timestamp(input.reviewedAt);
  const entry = {decision: input.decision, reviewer, reason: input.reason, reviewedAt, judgmentId: current.judgmentId,
    basedOnRevision: state.revision, ...(amendedJudgment ? {amendedJudgment} : {})};
  current.reviews.push(entry);
  current.status = input.decision === 'confirm' ? 'confirmed' : input.decision === 'amend' ? 'amended' : 'request_evidence';
  if (input.decision !== 'request_evidence') current.effectiveJudgment = cloneJson(amendedJudgment ?? current.judgment);
  state.revision++;
  state.history.push({type: 'human_review_applied', revision: state.revision, checkId: input.checkId,
    judgmentId: current.judgmentId, at: reviewedAt, review: cloneJson(entry)});
  return state;
}

export function invalidateEvidence(value, {evidenceRefs, reason, invalidatedAt, expectedRevision: revision} = {}) {
  const state = requireState(value);
  expectedRevision(state, revision);
  if (!uniqueTexts(evidenceRefs)) fail('INVALID_EVIDENCE_REFS', 'Explicit replaced evidence references are required.');
  if (!text(reason)) fail('INVALIDATION_REASON_REQUIRED', 'An evidence replacement reason is required.');
  const at = timestamp(invalidatedAt), affectedCheckIds = [];
  for (const checkId of state.requiredCheckIds) {
    const current = currentJudgment(state.checks[checkId]);
    if (current && current.evidenceRefs.some(ref => evidenceRefs.includes(ref))) {
      current.status = 'invalidated';
      current.invalidations ??= [];
      current.invalidations.push({evidenceRefs: evidenceRefs.filter(ref => current.evidenceRefs.includes(ref)), reason, at});
      affectedCheckIds.push(checkId);
    }
  }
  state.invalidatedEvidenceRefs = [...new Set([...state.invalidatedEvidenceRefs, ...evidenceRefs])];
  state.revision++;
  state.history.push({type: 'evidence_invalidated', revision: state.revision, evidenceRefs: [...evidenceRefs], affectedCheckIds, reason, at});
  return state;
}

export function buildFinalReport(value) {
  const state = requireState(value);
  const missingCheckIds = [], pendingCheckIds = [], requestEvidenceCheckIds = [], invalidatedCheckIds = [], results = [];
  for (const checkId of state.requiredCheckIds) {
    const current = currentJudgment(state.checks[checkId]);
    if (!current) { missingCheckIds.push(checkId); continue; }
    if (current.status === 'pending') { pendingCheckIds.push(checkId); continue; }
    if (current.status === 'request_evidence') { requestEvidenceCheckIds.push(checkId); continue; }
    if (current.status === 'invalidated' || current.evidenceRefs.some(ref => state.invalidatedEvidenceRefs.includes(ref))) { invalidatedCheckIds.push(checkId); continue; }
    if (!['confirmed', 'amended'].includes(current.status) || current.reviews.length !== 1) fail('INVALID_REVIEW_STATE', 'Only a current human-reviewed judgment may enter a report.');
    const review = current.reviews[0];
    if (review.reviewer?.role !== 'human' || !text(review.reviewer.id) || !text(review.reason) || review.judgmentId !== current.judgmentId
      || review.decision !== (current.status === 'confirmed' ? 'confirm' : 'amend')) fail('INVALID_REVIEW_STATE', 'The current human review trail is incomplete.');
    const effective = judgmentData(review.decision === 'amend' ? review.amendedJudgment : current.judgment);
    results.push({checkId, judgmentId: current.judgmentId, standardId: current.standardId, standardVersion: current.standardVersion,
      ruleSetHash: current.ruleSetHash, evidenceRefs: current.evidenceRefs, observationRefs: current.observationRefs, sourceRefs: current.sourceRefs,
      judgment: effective, originalJudgment: current.judgment, observations: current.observations, origin: 'human_review',
      reviewDecision: review.decision, review, agentRecordedAt: current.recordedAt});
  }
  const ok = missingCheckIds.length + pendingCheckIds.length + requestEvidenceCheckIds.length + invalidatedCheckIds.length === 0;
  return cloneJson({schema: REPORT_SCHEMA, inspectionId: state.inspectionId, deviceId: state.deviceId, revision: state.revision,
    ok, status: ok ? 'ready' : 'blocked', missingCheckIds, pendingCheckIds, requestEvidenceCheckIds, invalidatedCheckIds,
    results: ok ? results : []});
}
