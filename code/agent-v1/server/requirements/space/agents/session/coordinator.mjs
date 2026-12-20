import {createHash} from 'node:crypto';
import {canonicalHash, canonicalize} from '../../../identity-core.mjs';
import {isSafeSpaceId} from '../../schema.mjs';
import {isCanonicalEnglish} from '../../drafting/draft-language.mjs';
import {splitInputClauses} from '../../drafting/draft-schema.mjs';
import {createSession, validateSession, sessionContract, applyFeedbackPatch,
  validateFeedbackScope, validateKnowledgeRecords, validateKnowledgeSelection} from './contracts.mjs';

export const REQUIREMENTS_SESSION_RUN_SCHEMA = 'aisep-requirements-session-run/1';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const hashText = value => createHash('sha256').update(value).digest('hex');
function immutable(value) {
  const copy = clone(value);
  const freeze = item => {
    if (item && typeof item === 'object') {Object.values(item).forEach(freeze); Object.freeze(item);}
    return item;
  };
  return freeze(copy);
}
function fail(code, message, diagnostics = []) {
  throw Object.assign(new Error(message), {code, diagnostics: diagnostics.length ? diagnostics : [{code, message}]});
}
function diagnosticsOf(error) {
  if (Array.isArray(error?.diagnostics) && error.diagnostics.length) return clone(error.diagnostics);
  return [{code: typeof error?.code === 'string' ? error.code : 'SESSION_OPERATION_FAILED',
    message: typeof error?.code === 'string' ? String(error.message) : 'The requirements operation failed.'}];
}
function normalizeLimits(limits) {
  if (!plain(limits)) fail('SESSION_LIMIT_INVALID', 'Session limits must be a plain object.');
  const values = {maxCalls: 5, timeoutMs: 600000, maxPacketChars: 160000, maxResponseChars: 160000};
  for (const key of Object.keys(values)) {
    if (limits[key] !== undefined) values[key] = limits[key];
    if (!Number.isSafeInteger(values[key]) || values[key] < 1) fail('SESSION_LIMIT_INVALID', `${key} must be a positive safe integer.`);
  }
  values.maxCorrections = limits.maxCorrections ?? 1;
  if (![0, 1].includes(values.maxCorrections)) fail('SESSION_LIMIT_INVALID', 'A turn allows zero or one explicit correction.');
  return values;
}
function validateModelEnvelope(value, text, validation) {
  const keys = validation ? ['draft', 'decisions', 'bindings'] : ['draft', 'decisions'];
  if (!plain(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))
    || !plain(value.draft) || !Array.isArray(value.decisions)) {
    fail('SESSION_MODEL_RESPONSE_INVALID', `An initial model result contains exactly ${keys.join(', ')}.`);
  }
  if (value.draft.inputText !== text) fail('SESSION_SOURCE_AUTHORITY_INVALID', 'The initial draft must retain the exact original user input.');
  return value;
}
function checkContextRequest(value, packet) {
  if (!plain(value) || !Object.hasOwn(value, 'status')) return;
  if (Object.keys(value).length !== 3 || value.status !== 'needs-context' || !Array.isArray(value.objectIds)
    || value.objectIds.length > 64 || new Set(value.objectIds).size !== value.objectIds.length
    || value.objectIds.some(id => !isSafeSpaceId(id)) || !nonempty(value.reason) || value.reason.length > 4000
    || !isCanonicalEnglish(value.reason)) fail('SESSION_MODEL_RESPONSE_INVALID', 'A context request must name only missing object IDs and an English reason.');
  if (packet.phase === 'feedback') {
    const known = new Set([...packet.contract.declarations.map(item => item.id), ...packet.scope.additions.map(item => item.id)]);
    if (!value.objectIds.length || value.objectIds.some(id => !known.has(id))) fail('SESSION_DEPENDENCY_REQUIRED', 'The worker requested an unavailable or unscoped dependency.',
      [{code: 'SESSION_DEPENDENCY_REQUIRED', message: value.reason, objectIds: clone(value.objectIds)}]);
  }
  fail('SESSION_DEPENDENCY_REQUIRED', 'The worker requires additional semantic context; edit authority was not expanded.',
    [{code: 'SESSION_DEPENDENCY_REQUIRED', message: value.reason, objectIds: clone(value.objectIds)}]);
}
function validateReview(value, candidate, strict = false) {
  const invalid = () => fail('SESSION_REVIEW_INVALID', 'Review requires consistent findings and suggestions with valid exact source and object references.');
  if (!plain(value) || Object.keys(value).some(key => !['ok', 'findings', 'suggestions'].includes(key))
    || typeof value.ok !== 'boolean' || !Array.isArray(value.findings)
    || value.findings.length > 64 || value.ok !== (value.findings.length === 0)
    || value.suggestions !== undefined && (!Array.isArray(value.suggestions) || value.suggestions.length > 64)) invalid();
  const known = declaredIds(candidate.draft);
  const clauses = splitInputClauses(candidate.draft.inputText), clauseCount = clauses.length;
  for (const [item, blocking] of [...value.findings.map(item => [item, true]), ...(value.suggestions ?? []).map(item => [item, false])]) {
    if (!plain(item) || Object.keys(item).some(key => !['code', 'message', 'objectIds', 'sourceClauseIndexes', 'sourceQuote'].includes(key))
      || !nonempty(item.code) || item.code.length > 100 || !nonempty(item.message) || item.message.length > 4000
      || !isCanonicalEnglish(item.message)) invalid();
    if (item.objectIds !== undefined && (!Array.isArray(item.objectIds) || !item.objectIds.length || item.objectIds.length > 64
      || new Set(item.objectIds).size !== item.objectIds.length || item.objectIds.some(id => !known.has(id)))) invalid();
    if (item.sourceClauseIndexes !== undefined && (!Array.isArray(item.sourceClauseIndexes) || !item.sourceClauseIndexes.length
      || item.sourceClauseIndexes.length > 64 || new Set(item.sourceClauseIndexes).size !== item.sourceClauseIndexes.length
      || item.sourceClauseIndexes.some(index => !Number.isSafeInteger(index) || index < 0 || index >= clauseCount))) invalid();
    if ((strict && blocking || item.sourceQuote !== undefined)
      && (!nonempty(item.sourceQuote) || !/[\p{L}\p{N}]/u.test(item.sourceQuote) || item.sourceQuote.length > 4000 || !item.sourceClauseIndexes?.length
        || !item.sourceClauseIndexes.some(index => clauses[index].text.includes(item.sourceQuote)))) invalid();
  }
  return clone(value);
}
function boundedJson(value, code) {
  const inspectArrays = item => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item) && (Object.keys(item).length !== item.length
      || Array.from({length: item.length}, (_, index) => index).some(index => !Object.hasOwn(item, index)))) {
      fail(code, 'Validation arrays must have every own index and no extra properties.');
    }
    for (const child of Object.values(item)) inspectArrays(child);
  };
  let serialized;
  try {serialized = canonicalize(value);} catch {fail(code, 'Validation data must contain only complete plain JSON.');}
  inspectArrays(value);
  if (serialized.length > 160000) fail(code, 'Validation data exceeds the 160000 character budget.');
  return clone(value);
}
function validateContext(value) {
  const context = boundedJson(value, 'SESSION_VALIDATION_CONTEXT_INVALID');
  if (!plain(context) || !Array.isArray(context.bindingNames) || context.bindingNames.length > 64
    || new Set(context.bindingNames).size !== context.bindingNames.length
    || context.bindingNames.some(name => !isSafeSpaceId(name))) fail('SESSION_VALIDATION_CONTEXT_INVALID', 'Validation requires unique safe bindingNames within the explicit budget.');
  return context;
}
function declaredIds(draft) {
  const ids = new Set();
  for (const [key, values] of Object.entries(draft ?? {})) {
    if (key === 'sources' || key === 'clauses' || !Array.isArray(values)) continue;
    for (const item of values) {
      if (isSafeSpaceId(item?.id)) ids.add(item.id);
      for (const field of key === 'entities' ? item.fields ?? [] : key === 'actions' ? item.inputFields ?? [] : []) ids.add(field.id);
      if (key === 'holes') for (const option of item.options ?? []) ids.add(option.id);
    }
  }
  return ids;
}
function validateBindings(value, context, draft) {
  const ids = declaredIds(draft);
  if (!plain(value) || Object.keys(value).length !== context.bindingNames.length
    || context.bindingNames.some(name => !Object.hasOwn(value, name) || !isSafeSpaceId(value[name]) || !ids.has(value[name]))) {
    fail('SESSION_MODEL_RESPONSE_BINDINGS_INVALID', 'Every requested instrumentation name must bind to one declared native ID, without extra bindings.');
  }
  return clone(value);
}
function correctionEligible(error, phase) {
  // Concrete schema/type/codec errors can receive the same-input correction.
  // Source authority, scope, decision conflicts, stale versions and reviews cannot.
  const diagnostics = diagnosticsOf(error);
  const codes = [error?.code, ...diagnostics.map(item => item.code)].filter(value => typeof value === 'string');
  // New initial AI annotations can have an incomplete reciprocal source link.
  // This exact diagnostic neither grants authority nor changes a prior choice.
  if (phase === 'initial' && error?.code === 'SESSION_DECISION_REFERENCE_INVALID'
    && diagnostics.every(item => item?.code === 'SESSION_DECISION_REFERENCE_INVALID')) return true;
  if (phase === 'initial' && ['SESSION_CHOICE_REQUIRED', 'SESSION_CHOICE_REFERENCE_INVALID', 'SESSION_CHOICE_DUPLICATE'].includes(error?.code)
    && diagnostics.every(item => ['SESSION_CHOICE_REQUIRED', 'SESSION_CHOICE_REFERENCE_INVALID', 'SESSION_CHOICE_DUPLICATE'].includes(item?.code))) return true;
  if (error?.code === 'SESSION_NATIVE_BEHAVIOR_FAILED' && diagnostics.every(item => item?.code === 'SESSION_NATIVE_BEHAVIOR_FAILED')) return true;
  if (codes.some(code => /AUTHORITY|SOURCE|SCOPE|STALE|DECISION|KNOWLEDGE|BUDGET|CANCEL|DEADLINE|TELEMETRY|SELECTION/.test(code))) return false;
  return codes.some(code => /^(DRAFT_|SPACE_|SESSION_WORKER_JSON_|SESSION_JSON_|SESSION_MODEL_RESPONSE_|SESSION_NATIVE_|SESSION_DRAFT_)/.test(code));
}
function changedIds(before, after) {
  if (!before) return sessionContract(after).declarations.map(entry => entry.id);
  const previous = new Map(sessionContract(before).declarations.map(entry => [`${entry.section}:${entry.parentId ?? ''}:${entry.id}`, entry]));
  return [...new Set(sessionContract(after).declarations.filter(entry => {
    const old = previous.get(`${entry.section}:${entry.parentId ?? ''}:${entry.id}`);
    return !old || canonicalHash(old.value) !== canonicalHash(entry.value);
  }).map(entry => entry.id))];
}

/** Opt-in local candidate service. All project persistence remains caller-owned. */
export async function runRequirementsSession({id, text, session = null, scope = null, knowledgeRequest = null,
  knowledgeRecords = [], workers, limits = {}, signal, onEvent, assertCurrent, now, validation = null} = {}) {
  const started = Date.now(), jobs = [], diagnostics = [];
  let config, timer, inputHash, baselineHash = null, baseline = null, activeSignalHandler;
  let workerCalls = 0, correctionCalls = 0, candidate = null, currentRole = null;
  let validationContext = null, bindings = null, verify = null, suggestions = [];
  const validationEvidence = [];
  const controller = new AbortController();
  let rejectStopped;
  const stopped = new Promise((resolve, reject) => {rejectStopped = reject;});
  stopped.catch(() => {});
  let interruption = null;
  const interrupt = (code, message) => {
    if (interruption) return;
    interruption = Object.assign(new Error(message), {code});
    controller.abort(); rejectStopped(interruption);
  };
  const liveInput = () => ({id, text, session, scope, knowledgeRequest, knowledgeRecords,
    validation: validation === null ? null : {context: validation.context, bindings: validation.bindings ?? null}});
  const check = () => {
    if (signal?.aborted) interrupt('SESSION_CANCELLED', 'The requirements turn was cancelled.');
    if (config && Date.now() - started >= config.timeoutMs) interrupt('SESSION_DEADLINE_EXCEEDED', 'The requirements turn exceeded its deadline.');
    if (interruption) throw interruption;
    if (inputHash && canonicalHash(liveInput()) !== inputHash) fail('SESSION_STALE_INPUT', 'The source, baseline or scope changed during the turn.');
    if (verify && validation.verify !== verify) fail('SESSION_STALE_INPUT', 'The pinned validation callback changed during the turn.');
  };
  const bounded = async operation => {
    check();
    const value = await Promise.race([Promise.resolve().then(() => {check(); return operation();}), stopped]);
    check(); return value;
  };
  const current = async () => {
    check();
    if (assertCurrent) {
      const valid = await bounded(() => assertCurrent(immutable({id, revision: baseline?.revision ?? 0, sessionHash: baselineHash, sourceHash: hashText(text)})));
      if (valid === false) fail('SESSION_STALE_INPUT', 'The caller no longer owns the pinned session version.');
    }
    check();
  };
  const emit = async event => {
    if (onEvent) await bounded(() => onEvent(immutable(event)));
    await current();
  };
  const call = async (role, packet) => {
    await current();
    if (workerCalls >= config.maxCalls) fail('SESSION_CALL_BUDGET_EXCEEDED', 'The shared worker-call allowance is exhausted.');
    if (JSON.stringify(packet).length > config.maxPacketChars) fail('SESSION_PACKET_BUDGET_EXCEEDED', 'The complete task packet exceeds its budget; no source was truncated.');
    currentRole = role;
    const job = {id: `job.${jobs.length + 1}`, role, phase: packet.phase ?? role, packetHash: canonicalHash(packet), ok: false, diagnostics: []};
    jobs.push(job); workerCalls++;
    const at = Date.now();
    try {
      await emit({type: 'worker-started', role, jobId: job.id});
      const value = await bounded(() => workers[role](immutable(packet), {signal: controller.signal}));
      const serialized = JSON.stringify(value);
      if (serialized?.length > config.maxResponseChars) {
        job.evidence = {response: {content: serialized.slice(0, config.maxResponseChars), originalChars: serialized.length, truncated: true}};
        fail('SESSION_RESPONSE_BUDGET_EXCEEDED', 'The worker response exceeds its budget.');
      }
      job.response = clone(value);
      job.ok = true;
      return {value, job};
    } catch (error) {
      job.diagnostics = diagnosticsOf(error);
      if (error?.evidence) job.evidence = clone(error.evidence);
      throw error;
    } finally {
      job.elapsedMs = Date.now() - at;
    }
  };
  const output = ok => ({schema: REQUIREMENTS_SESSION_RUN_SCHEMA, ok, status: ok ? 'candidate' : 'blocked',
    approvalGranted: false, candidateAccepted: false, ...(ok ? {session: clone(candidate)} : {}),
    ...(validationContext ? {validation: {context: clone(validationContext), bindings: clone(bindings), evidence: clone(validationEvidence)}} : {}),
    suggestions: clone(suggestions),
    diagnostics: clone(diagnostics), jobs: clone(jobs), stats: {workerCalls, correctionCalls, elapsedMs: Date.now() - started}});
  const validateJob = (job, operation) => {
    try {return operation();}
    catch (error) {job.ok = false; job.diagnostics = diagnosticsOf(error); throw error;}
  };
  try {
    config = normalizeLimits(limits);
    if (!isSafeSpaceId(id) || !nonempty(text) || text.length > 20000 || !splitInputClauses(text).length) fail('SESSION_INPUT_INVALID', 'Provide a safe session ID and nonempty exact source within the native input budget.');
    if (!plain(workers) || typeof workers.model !== 'function' || typeof workers.review !== 'function') fail('SESSION_WORKERS_INVALID', 'Modeler and independent reviewer workers are required.');
    if (onEvent !== undefined && typeof onEvent !== 'function' || assertCurrent !== undefined && typeof assertCurrent !== 'function') fail('SESSION_CALLBACK_INVALID', 'Session callbacks must be functions.');
    if (knowledgeRequest !== null && (!nonempty(knowledgeRequest) || knowledgeRequest.length > 4000 || typeof workers.advise !== 'function')) fail('SESSION_KNOWLEDGE_REQUEST_INVALID', 'A bounded knowledge question requires an advisor worker.');
    const required = 2 + (knowledgeRequest !== null ? 1 : 0);
    if (config.maxCalls < required) fail('SESSION_CALL_BUDGET_EXCEEDED', 'Reserve enough calls for the modeler, reviewer and any requested advisor before starting.');
    inputHash = canonicalHash(liveInput());
    if (session) {
      baseline = validateSession(session);
      if (baseline.id !== id) fail('SESSION_STALE_INPUT', 'The session ID does not match the supplied baseline.');
      baselineHash = canonicalHash(session);
      validateFeedbackScope(baseline, scope);
    } else if (scope !== null) fail('SESSION_SCOPE_INVALID', 'An initial draft has no editable baseline scope.');
    if (validation !== null) {
      if (!plain(validation) || Object.keys(validation).some(key => !['context', 'verify', 'bindings'].includes(key))
        || typeof validation.verify !== 'function') fail('SESSION_VALIDATION_INVALID', 'Validation requires context and a verifier, with pinned bindings on feedback.');
      validationContext = validateContext(validation.context); verify = validation.verify;
      if (baseline) bindings = validateBindings(validation.bindings, validationContext, baseline.draft);
      else if (validation.bindings !== undefined) fail('SESSION_VALIDATION_INVALID', 'Initial bindings must be generated, never caller-supplied.');
    }
    const records = validateKnowledgeRecords(knowledgeRecords);
    activeSignalHandler = () => interrupt('SESSION_CANCELLED', 'The requirements turn was cancelled.');
    signal?.addEventListener('abort', activeSignalHandler, {once: true});
    timer = setTimeout(() => interrupt('SESSION_DEADLINE_EXCEEDED', 'The requirements turn exceeded its deadline.'), Math.max(1, config.timeoutMs - (Date.now() - started)));
    await current();
    let selected = baseline ? clone(baseline.knowledge) : [];
    if (knowledgeRequest !== null) {
      const advised = await call('advise', {question: knowledgeRequest, records, source: {text, sessionId: id, revision: baseline?.revision ?? 0}});
      validateJob(advised.job, () => {
        const selection = validateKnowledgeSelection(advised.value, records);
        advised.job.selections = clone(selection.selections);
        for (const record of selection.records) {
          const old = selected.find(item => item.id === record.id);
          if (old && canonicalHash(old) !== canonicalHash(record)) fail('SESSION_KNOWLEDGE_VERSION_CONFLICT', 'A selected knowledge version cannot silently replace the project snapshot.');
          if (!old) selected.push(clone(record));
        }
      });
    }
    const packet = {id: `turn.${baseline ? baseline.revision + 1 : 1}`, phase: baseline ? 'feedback' : 'initial', text,
      sourceHash: hashText(text), contract: baseline ? sessionContract(baseline) : null,
      baselineDraft: baseline ? clone(baseline.draft) : null, scope: clone(scope), knowledge: selected,
      diagnostics: [], previousResponse: null,
      ...(validationContext ? {validation: {context: validationContext, bindings}} : {})};
    const frozenPacket = immutable(packet);
    let response;
    for (let attempt = 0; ; attempt++) {
      let job;
      try {
        const returned = await call('model', response === undefined ? frozenPacket : immutable({...frozenPacket, diagnostics: response.diagnostics, previousResponse: response.previousResponse}));
        job = returned.job;
        await current();
        checkContextRequest(returned.value, frozenPacket);
        if (baseline) candidate = applyFeedbackPatch({session: baseline, text, scope, patch: returned.value, knowledge: selected, now});
        else {
          const value = validateModelEnvelope(returned.value, text, validationContext);
          candidate = createSession({id, draft: value.draft, decisions: value.decisions, knowledge: selected, now});
          if (validationContext) bindings = validateBindings(value.bindings, validationContext, candidate.draft);
        }
        await current();
        if (verify) {
          let checked;
          try {
            checked = await bounded(() => verify(immutable({session: candidate, bindings, phase: packet.phase, text, scope})));
          } catch (error) {
            check();
            fail('SESSION_VALIDATION_CALLBACK_FAILED', 'The caller-owned native verification callback failed; no adapter exception text is exposed.');
          }
          await current();
          const result = boundedJson(checked, 'SESSION_VALIDATION_EVIDENCE_INVALID');
          if (!plain(result) || typeof result.ok !== 'boolean' || !Array.isArray(result.diagnostics)
            || result.ok !== (result.diagnostics.length === 0)
            || result.diagnostics.some(item => !plain(item) || item.code !== 'SESSION_NATIVE_BEHAVIOR_FAILED' || !nonempty(item.message))) {
            fail('SESSION_VALIDATION_EVIDENCE_INVALID', 'Native verification must report consistent success or explicit native behavior counterexamples.');
          }
          validationEvidence.push({phase: packet.phase, jobId: job.id, result});
          if (!result.ok) fail('SESSION_NATIVE_BEHAVIOR_FAILED', 'Native behavior checks found a concrete source obligation failure.', result.diagnostics);
        }
        await current();
        break;
      } catch (error) {
        const failedJob = job ?? (currentRole === 'model' ? jobs.at(-1) : null);
        if (failedJob) {failedJob.ok = false; failedJob.diagnostics = diagnosticsOf(error);}
        // Audit evidence retains reasoning and transport metadata separately.
        // A correction needs only the exact failed proposal, not those records.
        const raw = failedJob?.evidence?.response?.content;
        const previousResponse = failedJob?.response ?? (typeof raw === 'string' ? raw : null);
        if (attempt >= config.maxCorrections || workerCalls + 2 > config.maxCalls || previousResponse === null || !correctionEligible(error, frozenPacket.phase)) throw error;
        response = {diagnostics: diagnosticsOf(error), previousResponse}; correctionCalls++;
      }
    }
    await current();
    const change = {scope: clone(scope), changedObjectIds: changedIds(baseline, candidate)};
    const reviewPacket = {sourceMessages: clone(candidate.messages), candidateDraft: clone(candidate.draft),
      candidateSpace: clone(candidate.space), decisions: clone(candidate.decisions), knowledge: clone(candidate.knowledge),
      change, contract: sessionContract(candidate),
      // Earlier failed checks belong to a superseded proposal. Keep them in the
      // result audit, while reviewing only the current candidate's exact checks.
      ...(validationContext ? {validation: {context: validationContext, bindings, evidence: clone(validationEvidence.slice(-1))}} : {})};
    const reviewed = await call('review', reviewPacket);
    validateJob(reviewed.job, () => {
      const review = validateReview(reviewed.value, candidate, Boolean(validationContext));
      suggestions = review.suggestions ?? [];
      if (!review.ok) fail('SESSION_REVIEW_REJECTED', 'Independent semantic review found unresolved requirements.',
        [...review.findings, {code: 'SESSION_REVIEW_REJECTED', message: 'Independent semantic review found unresolved requirements.'}]);
    });
    await emit({type: 'candidate-ready', id, revision: candidate.revision, sessionHash: canonicalHash(candidate), approvalGranted: false});
    await current();
    return output(true);
  } catch (error) {
    diagnostics.push(...diagnosticsOf(error));
    candidate = null;
    return output(false);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', activeSignalHandler);
    controller.abort();
  }
}
