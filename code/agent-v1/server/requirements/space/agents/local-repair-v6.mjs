import {canonicalHash} from '../../identity-core.mjs';
import {isSafeSpaceId} from '../schema.mjs';
import {validateDraft} from '../drafting/draft-schema.mjs';
import {checkCanonicalNarrative, isCanonicalEnglish} from '../drafting/draft-language.mjs';
import {compileDraft} from '../drafting/draft-compiler.mjs';
import {validateCompiledSpace} from '../drafting/draft-gate.mjs';
import {normalizeUsage} from '../drafting/draft-runner.mjs';
import {gateCandidate} from '../incremental-composition/gate.mjs';
import {validateStagedRepairInput, validateStagedRepairBoundary} from './staged-repair.mjs';
import {parseStagedRepairPatch} from './staged-repair-patch.mjs';
import {assembleStagedRepairFlatPatch} from './staged-repair-flat-patch.mjs';
import {validateLocalRepairPlan} from './local-repair-contracts.mjs';
import {buildLocalRepairPacketV2} from './local-repair-contracts-v2.mjs';
import {buildLocalRepairPlanMessagesV6, buildLocalRepairMessagesV6, buildLocalRepairCorrectionMessagesV6} from './local-repair-transport-contracts.mjs';
import {encodeLocalRepairContextTransport} from './local-repair-context-transport.mjs';

export const LOCAL_REQUIREMENTS_REPAIR_V6_SCHEMA = 'aisep-requirements-local-repair-run/6';
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const freeze = value => {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(freeze); return Object.freeze(value);
};
const immutable = value => freeze(clone(value));
const fail = (code, message, diagnostics = []) => {throw Object.assign(new Error(message), {code, diagnostics});};
const compositionBudgets = Object.freeze({maxCandidates: 4096, maxMaterializations: 4096,
  maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536});

function positiveLimit(value, fallback, ceiling = Number.MAX_SAFE_INTEGER) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) fail('AGENTS_LOCAL_REPAIR_LIMIT_INVALID', 'Local repair limits must be positive safe integers.');
  return Math.min(value, ceiling);
}
function limitsFor(limits) {
  if (!plain(limits)) fail('AGENTS_LOCAL_REPAIR_LIMIT_INVALID', 'Local repair limits must be an object.');
  if (limits.maxCorrections !== undefined && ![0, 1].includes(limits.maxCorrections)) {
    fail('AGENTS_LOCAL_REPAIR_LIMIT_INVALID', 'The whole local run supports only zero or one explicit format correction.');
  }
  return {
    maxCorrections: limits.maxCorrections ?? 1,
    maxCalls: positiveLimit(limits.maxCalls ?? limits.maxWorkerCalls, 4, 4),
    maxJobs: positiveLimit(limits.maxJobs, 3, 3),
    timeoutMs: positiveLimit(limits.timeoutMs, 600000, 600000),
    maxRequestChars: positiveLimit(limits.maxRequestChars, 262144),
    maxContextChars: positiveLimit(limits.maxContextChars, 262144),
    plannerMaxTokens: positiveLimit(limits.plannerMaxTokens, 16384, 16384),
    repairMaxTokens: positiveLimit(limits.repairMaxTokens, 32768, 32768),
  };
}
function errorDiagnostics(error, jobId) {
  const items = error?.diagnostics?.length ? error.diagnostics
    : error?.composition?.diagnostic ? [error.composition.diagnostic]
      : [{code: typeof error?.code === 'string' ? error.code : 'AGENTS_LOCAL_REPAIR_FAILED',
        message: typeof error?.code === 'string' ? error.message : 'The isolated local repair could not complete.'}];
  return clone(items).map(item => ({...item, ...(jobId ? {jobId} : {})}));
}
function numericUsage(value) {
  if (!plain(value)) return null;
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => {
    if (typeof item === 'number' && Number.isFinite(item) && item >= 0) return [[key, item]];
    const nested = numericUsage(item);
    return nested && Object.keys(nested).length ? [[key, nested]] : [];
  }));
}
function totalUsage(calls) {
  const total = normalizeUsage(null);
  for (const {usage} of calls) for (const key of Object.keys(total)) {
    if (typeof usage[key] === 'number') total[key] = (total[key] ?? 0) + usage[key];
  }
  return total;
}
function strictPlan(content) {
  try {return parseStagedRepairPatch(content);} catch (error) {
    fail('AGENTS_LOCAL_REPAIR_PLAN_INVALID', 'The local plan must be one strict JSON object without duplicate keys.', error.diagnostics);
  }
}
function needsContext(value) {
  if (!Object.hasOwn(value, 'status')) return null;
  if (value.status === 'no-change') return null;
  if (Object.keys(value).length !== 3 || value.status !== 'needs-context' || !Array.isArray(value.objectIds)
    || value.objectIds.length < 1 || value.objectIds.length > 32 || new Set(value.objectIds).size !== value.objectIds.length
    || value.objectIds.some(id => !isSafeSpaceId(id)) || typeof value.reason !== 'string' || !value.reason.trim()
    || value.reason.length > 2000 || !isCanonicalEnglish(value.reason)) {
    fail('AGENTS_LOCAL_REPAIR_RESPONSE_INVALID', 'A needs-context response requires exactly status, unique objectIds and an English reason.');
  }
  return clone(value);
}
function noChange(value) {
  if (value.status !== 'no-change') return null;
  if (Object.keys(value).length !== 2 || !Object.hasOwn(value, 'reason') || typeof value.reason !== 'string'
    || !value.reason.trim() || value.reason.length > 2000 || !isCanonicalEnglish(value.reason)) {
    fail('AGENTS_LOCAL_REPAIR_RESPONSE_INVALID', 'A no-change response requires exactly status and a bounded nonempty English reason.');
  }
  return clone(value);
}
function assertPatchOwnership(patch, job) {
  const allowed = new Set(job.editableObjectIds), queries = new Set(job.allowedNewQueryIds);
  for (const [key, idKey] of [['actionUpdates', 'actionId'], ['entityFieldAdditions', 'entityId'], ['queryReplacements', 'id']]) {
    for (const operation of Array.isArray(patch[key]) ? patch[key] : []) {
      if (!allowed.has(operation?.[idKey])) fail('AGENTS_LOCAL_REPAIR_WRITE_OUTSIDE_JOB', 'The worker patch attempted a write outside its unique job ownership.');
    }
  }
  for (const query of Array.isArray(patch.newQueries) ? patch.newQueries : []) {
    if (!queries.has(query?.id)) fail('AGENTS_LOCAL_REPAIR_WRITE_OUTSIDE_JOB', 'The worker patch attempted a new query outside its unique job ownership.');
  }
}

// The frozen codecs deliberately share broad rejection codes. Match only named
// response-format failures here; a code alone must never authorize a correction.
const parseFormatMessages = new Set([
  'Return exactly one complete JSON repair patch without fences or other text.',
  'The repair patch must be a JSON object.',
  'Duplicate JSON object keys are not allowed in a repair patch.',
]);
const flatFormatRules = [
  [/^$/, 'A flat repair patch requires the exact schema, nodes and all four operation arrays without extra keys.'],
  [/^\/nodes\/\d+$/, 'A node must use a registered operator and its exact shallow operand keys.'],
  [/^\/nodes\/\d+\/id$/, 'Node IDs must be unique within the patch.'],
  [/^\/(?:nodes|actionUpdates)\//, 'An expression reference must be a safe string node ID.'],
  [/^\/(?:nodes|actionUpdates)\//, 'The expression reference names an undeclared node ID.'],
  [/^\/nodes\/\d+$/, 'Every declared node must be used by an action guard or effect; unused nodes are rejected.'],
];
function formatCorrectionAllowed(error, stage, content, expectedBaseDraftHash) {
  // Control responses never receive a format retry, including duplicate-key
  // no-change/needs-context JSON rejected before their strict shape validation.
  let value;
  try {value = JSON.parse(content);} catch {}
  if (plain(value) && Object.hasOwn(value, 'status')) return false;
  if (plain(value) && Object.hasOwn(value, 'baseDraftHash') && value.baseDraftHash !== expectedBaseDraftHash) return false;
  // Lexical control-key detection also covers escaped keys in malformed JSON.
  // It grants no decoding or salvage authority to an invalid response.
  for (const [token] of String(content).matchAll(/"(?:[^"\\]|\\.)*"\s*:/g)) {
    try {if (JSON.parse(token.replace(/\s*:$/, '')) === 'status') return false;} catch {}
  }
  const diagnostic = error?.diagnostics?.[0];
  if (stage === 'parse') return error?.code === 'AGENTS_REPAIR_PATCH_INVALID'
    && diagnostic?.code === error.code && diagnostic.path === '' && parseFormatMessages.has(diagnostic.message);
  return stage === 'assembly' && plain(value) && value.schema === 'aisep-requirements-repair-flat-patch/1'
    && !['originalDraft', 'draft', 'inputText', 'sources'].some(key => Object.hasOwn(value, key))
    && error?.code === 'AGENTS_REPAIR_FLAT_PATCH_INVALID'
    && diagnostic?.code === error.code && flatFormatRules.some(([path, message]) => path.test(diagnostic.path) && message === diagnostic.message);
}

// All native checks consume the complete staged draft, never a worker projection.
function validateNativeDraft(draft, input, now) {
  const checked = validateDraft(draft, {inputText: input.packet.text, requireProposedAssignment: true});
  const language = checkCanonicalNarrative(draft);
  if (!checked.valid || language.length) fail('AGENTS_LOCAL_REPAIR_NATIVE_INVALID', 'The assembled draft failed native schema or English narrative validation.',
    [...checked.diagnostics, ...language]);
  const compiled = compileDraft(draft, {now});
  if (!plain(compiled.space) || compiled.diagnostics?.length) fail('AGENTS_LOCAL_REPAIR_COMPILE_INVALID', 'The assembled draft failed deterministic native compilation.', compiled.diagnostics ?? []);
  const native = validateCompiledSpace(compiled.space);
  if (!native.ok) fail('AGENTS_LOCAL_REPAIR_NATIVE_INVALID', 'The complete assembled Space failed its native gates.', native.diagnostics);
  if (compiled.space.decisions?.length) fail('AGENTS_REPAIR_AUTHORITY_INVALID', 'A local repair proposal cannot contain accepted decisions.');
  const admission = gateCandidate(compiled.space, {budgets: compositionBudgets,
    previousQueryIds: new Set(), previousConstraintIds: new Set(), sharedFields: new Set()});
  return {space: compiled.space, validation: {ok: true, diagnostics: [], warnings: [...(compiled.warnings ?? []), ...(native.warnings ?? [])],
    admission, candidates: native.candidates, obligations: native.obligations}};
}

/**
 * Version 6 encodes the original v2 worker packet after exact V5 guidance.
 * Packets, eligibility, budgets and gates stay unchanged. The trusted manifest
 * remains local, and corrections keep the exact encoded initial prompt prefix.
 * Failed attempts never change the staged draft or create peer handoffs.
 * Nothing here accepts, persists, approves or completes application generation.
 */
export async function runLocalRequirementsRepairV6({text, packet, draft, findings, editableObjectIds, allowedNewQueryIds = [],
  workers, limits = {}, signal, onEvent} = {}) {
  const started = Date.now(), jobs = [], diagnostics = [], modelCalls = [];
  const liveInput = {text, packet, draft, findings, editableObjectIds, allowedNewQueryIds};
  let config, input, inputHash, plan = null, validation = null, boundary = null, activeJob = null;
  let calls = 0, correctionCalls = 0, timer, abortHandler, stopReason, pendingTransport = null, telemetryComplete = true;
  const controller = new AbortController();
  let rejectStopped;
  const stopped = new Promise((resolve, reject) => {rejectStopped = reject;});
  stopped.catch(() => {});
  const stop = (code, message) => {
    if (stopReason) return;
    stopReason = Object.assign(new Error(message), {code});
    controller.abort(); rejectStopped(stopReason);
  };
  const check = () => {
    if (signal?.aborted) stop('AGENTS_ABORTED', 'Local requirements repair was cancelled.');
    if (config && Date.now() - started >= config.timeoutMs) stop('AGENTS_DEADLINE_EXCEEDED', 'The whole local repair deadline elapsed.');
    if (stopReason) throw stopReason;
    if (inputHash) {
      let current;
      try {current = canonicalHash(liveInput);} catch {}
      if (current !== inputHash) fail('AGENTS_LOCAL_REPAIR_STALE_INPUT', 'The caller changed the pinned source, draft, findings or edit scope.');
    }
  };
  const bounded = async operation => {
    check();
    const result = await Promise.race([Promise.resolve().then(() => {check(); return operation();}), stopped]);
    check(); return result;
  };
  const emit = async event => {
    check();
    if (onEvent) await bounded(() => onEvent(immutable(event)));
    check();
  };
  const result = (ok, candidateDraft = null, candidateSpace = null) => ({
    schema: LOCAL_REQUIREMENTS_REPAIR_V6_SCHEMA, status: ok ? 'candidate' : 'blocked', ok,
    approvalGranted: false, candidateAccepted: false, completeGeneration: false, findingResolution: 'not-evaluated',
    sourceHash: input?.packet.source.textHash ?? null, originalDraftHash: input?.draftHash ?? null,
    plan: clone(plan), jobs: clone(jobs), diagnostics: clone(diagnostics), validation: clone(validation), boundary: clone(boundary),
    draft: ok ? clone(candidateDraft) : null, space: ok ? clone(candidateSpace) : null,
    stats: {workerCalls: calls, correctionCalls, elapsedMs: Date.now() - started},
    meta: {usage: totalUsage(modelCalls), modelCalls: clone(modelCalls), telemetryComplete},
  });
  const captureAttempt = (job, attempt) => {
    const evidence = attempt.modelCallIndex ? modelCalls[attempt.modelCallIndex - 1] : null;
    if (!evidence) return;
    attempt.response = clone(evidence.response); attempt.usage = clone(evidence.usage); attempt.rawUsage = clone(evidence.rawUsage);
    job.response = clone(evidence.response); job.usage = clone(evidence.usage); job.rawUsage = clone(evidence.rawUsage);
  };
  const call = async (phase, messages, jobId = null, attempt = null) => {
    check();
    const maxTokens = phase === 'planner' ? config.plannerMaxTokens : config.repairMaxTokens;
    // Native transport independently budgets the complete request, including its
    // exact provider selection. This coordinator also rejects before dispatch.
    const request = {messages: clone(messages), tools: [], options: {temperature: 0.1, responseFormat: 'json_object', maxTokens}};
    const requestChars = JSON.stringify(request).length;
    if (requestChars > config.maxRequestChars) fail('AGENTS_LOCAL_REPAIR_CONTEXT_BUDGET_EXCEEDED', 'The complete local request exceeds its explicit budget; no context was truncated.');
    if (calls >= config.maxCalls) fail('AGENTS_CALL_BUDGET_EXCEEDED', 'The whole local repair model-call budget is exhausted.');
    await emit({type: 'local-worker-started', phase, jobId, requestChars});
    const evidence = {phase, jobId, ...(attempt ? {attemptIndex: attempt.attemptIndex, kind: attempt.kind} : {}),
      request, requestChars, response: null, usage: normalizeUsage(null), rawUsage: null, error: null};
    calls += 1; modelCalls.push(evidence);
    if (attempt) {attempt.dispatched = true; attempt.modelCallIndex = calls;}
    if (attempt?.kind === 'correction') correctionCalls += 1;
    try {
      pendingTransport = Promise.resolve().then(() => {
        check(); return workers.localRepairChat({phase, jobId, messages: immutable(messages), maxTokens, signal: controller.signal});
      }).then(response => {
        evidence.response = {content: typeof response?.content === 'string' ? response.content : null,
          reasoningContent: typeof response?.reasoningContent === 'string' ? response.reasoningContent : null,
          requestId: typeof response?.requestId === 'string' ? response.requestId : null,
          finishReason: typeof response?.finishReason === 'string' ? response.finishReason : null};
        evidence.usage = normalizeUsage(response?.usage); evidence.rawUsage = numericUsage(response?.usage);
        return response;
      }, error => {
        if (error?.localRepairEvidence) {
          const raw = error.localRepairEvidence;
          evidence.response = clone(raw.response); evidence.usage = clone(raw.usage); evidence.rawUsage = clone(raw.rawUsage);
          if (raw.telemetryComplete === false) telemetryComplete = false;
        }
        throw error;
      });
      pendingTransport.catch(() => {});
      const response = await Promise.race([pendingTransport, stopped]);
      pendingTransport = null;
      check();
      if (typeof response?.content !== 'string') fail('AGENTS_LOCAL_REPAIR_RESPONSE_INVALID', 'A local worker must return model response content.');
      return evidence;
    } catch (error) {
      evidence.error = errorDiagnostics(error)[0]; throw error;
    }
  };

  try {
    config = limitsFor(limits);
    if (!workers || typeof workers.localRepairChat !== 'function') fail('AGENTS_WORKERS_INVALID', 'Local repair needs its narrowly scoped localRepairChat worker transport.');
    if (onEvent !== undefined && typeof onEvent !== 'function') fail('AGENTS_LOCAL_REPAIR_EVENT_INVALID', 'onEvent must be an awaited event function.');
    abortHandler = () => stop('AGENTS_ABORTED', 'Local requirements repair was cancelled.');
    signal?.addEventListener('abort', abortHandler, {once: true});
    timer = setTimeout(() => stop('AGENTS_DEADLINE_EXCEEDED', 'The whole local repair deadline elapsed.'), config.timeoutMs);
    check();
    // Keep one authoritative immutable whole-source input. Contract builders
    // defensively recheck it; staged drafts never become independent sources.
    input = validateStagedRepairInput(liveInput);
    inputHash = canonicalHash(liveInput);
    const planner = await call('planner', buildLocalRepairPlanMessagesV6({input, maxJobs: config.maxJobs}));
    plan = validateLocalRepairPlan({input, plan: strictPlan(planner.response.content), maxJobs: config.maxJobs});
    jobs.push(...plan.jobs.map(job => ({...clone(job), status: 'pending', findingResolution: 'not-evaluated', diagnostics: [], attempts: []})));
    if (calls + jobs.length > config.maxCalls) fail('AGENTS_CALL_BUDGET_EXCEEDED', 'The complete plan cannot fit in the remaining whole-run call allowance.');
    let staged = clone(input.draft), candidateSpace = null;
    const now = new Date(started).toISOString(), completed = new Set(), completedJobs = [];
    for (const job of jobs) {
      activeJob = job;
      check();
      if (!job.dependsOn.every(id => completed.has(id))) fail('AGENTS_LOCAL_REPAIR_DEPENDENCY_BLOCKED', 'The local repair dependency order is not satisfied.');
      job.status = 'running'; job.baseDraftHash = canonicalHash(staged);
      const localPacket = buildLocalRepairPacketV2({input, plan, job: plan.jobs.find(item => item.id === job.id), stagedDraft: staged,
        completedJobs, maxContextChars: config.maxContextChars});
      job.packet = clone(localPacket);
      const before = clone(staged);
      const transport = encodeLocalRepairContextTransport({packet: localPacket});
      const transportBinding = {packet: localPacket, wire: transport.wire, manifest: transport.manifest};
      const initialMessages = buildLocalRepairMessagesV6(transportBinding);
      job.contextTransport = {...clone(transport), initialMessagesHash: canonicalHash(initialMessages)};
      let messages = initialMessages, unchanged, assembled, checked;
      for (let attemptIndex = 1; ; attemptIndex += 1) {
        const attempt = {attemptIndex, kind: attemptIndex === 1 ? 'initial' : 'correction', status: 'running',
          baseDraftHash: job.baseDraftHash, dispatched: false, modelCallIndex: null, response: null,
          usage: normalizeUsage(null), rawUsage: null, diagnostics: []};
        job.attempts.push(attempt);
        let stage = 'transport';
        try {
          const evidence = await call('repair', messages, job.id, attempt);
          captureAttempt(job, attempt);
          stage = 'parse';
          const patch = parseStagedRepairPatch(evidence.response.content);
          stage = 'response';
          const request = needsContext(patch);
          if (request) {
            job.needsContext = request;
            fail('AGENTS_LOCAL_REPAIR_NEEDS_CONTEXT', 'The worker requested missing context; the run is blocked without expanding scope.');
          }
          unchanged = noChange(patch);
          if (unchanged) {
            job.noChange = unchanged;
            job.modelOutput = {kind: 'worker-produced-no-change', response: unchanged, responseHash: canonicalHash(unchanged)};
            assembled = {draft: clone(staged), assembledDraftHash: canonicalHash(staged), operationCount: 0, nodeCount: 0, expandedNodeCount: 0};
            job.assembly = {kind: 'program-validated-unchanged-draft', baseDraftHash: job.baseDraftHash,
              assembledDraftHash: assembled.assembledDraftHash, operationCount: 0, nodeCount: 0, expandedNodeCount: 0};
          } else {
            job.modelOutput = {kind: 'worker-produced-flat-patch', patch: clone(patch), patchHash: canonicalHash(patch)};
            stage = 'ownership';
            assertPatchOwnership(patch, job);
            stage = 'assembly';
            // Query-only owners retain the frozen v2 codec precondition bridge;
            // the ownership check above still forbids all existing-object edits.
            assembled = assembleStagedRepairFlatPatch({input: {...input, draft: staged,
              editableObjectIds: job.editableObjectIds.length ? job.editableObjectIds : input.editableObjectIds,
              allowedNewQueryIds: job.allowedNewQueryIds}, patch});
            job.assembly = {kind: 'program-assembled-full-draft', baseDraftHash: job.baseDraftHash,
              assembledDraftHash: assembled.assembledDraftHash, operationCount: assembled.operationCount,
              nodeCount: assembled.nodeCount, expandedNodeCount: assembled.expandedNodeCount};
          }
          attempt.modelOutput = clone(job.modelOutput); attempt.assembly = clone(job.assembly);
          stage = 'native';
          checked = validateNativeDraft(assembled.draft, input, now);
          const stagedBoundary = validateStagedRepairBoundary({originalDraft: input.draft, repairedDraft: assembled.draft,
            editableObjectIds: input.editableObjectIds, allowedNewQueryIds: input.allowedNewQueryIds});
          if (!stagedBoundary.ok) fail('AGENTS_REPAIR_BOUNDARY_EXCEEDED', 'The assembled staged draft crossed the original full edit boundary.', stagedBoundary.diagnostics);
          check();
          attempt.status = unchanged ? 'no-change' : 'repaired'; attempt.validation = clone(checked.validation);
          break;
        } catch (error) {
          captureAttempt(job, attempt);
          attempt.status = 'failed'; attempt.failureStage = stage;
          attempt.diagnostics = errorDiagnostics(error, job.id);
          if (job.modelOutput) attempt.modelOutput = clone(job.modelOutput);
          if (job.assembly) attempt.assembly = clone(job.assembly);
          job.diagnostics.push(...clone(attempt.diagnostics));
          const remainingJobs = jobs.length - jobs.indexOf(job) - 1;
          const eligible = formatCorrectionAllowed(error, stage, attempt.response?.content, localPacket.baseDraftHash);
          attempt.correctionEligible = eligible;
          if (attempt.kind !== 'initial' || correctionCalls >= config.maxCorrections || !eligible || calls + 1 + remainingJobs > config.maxCalls) throw error;
          check();
          messages = buildLocalRepairCorrectionMessagesV6({...transportBinding, failedContent: attempt.response.content, diagnostics: attempt.diagnostics});
          if (JSON.stringify(messages.slice(0, 2)) !== JSON.stringify(initialMessages)) {
            fail('AGENTS_LOCAL_REPAIR_TRANSPORT_INVALID', 'The transport correction differs from the actual encoded initial prompt prefix.');
          }
          await emit({type: 'local-format-correction-requested', jobId: job.id, baseDraftHash: job.baseDraftHash,
            failedAttemptIndex: attempt.attemptIndex, diagnostics: clone(attempt.diagnostics), findingResolution: 'not-evaluated'});
          // The next response is a full replacement. Never reuse an assembled
          // partial result or hand failed model operations to a dependent owner.
          delete job.modelOutput; delete job.assembly; delete job.noChange;
        }
      }
      check();
      staged = assembled.draft; candidateSpace = checked.space; validation = checked.validation;
      job.validation = checked.validation; job.status = unchanged ? 'no-change' : 'repaired'; completed.add(job.id);
      // Full transition drafts are internal verification material. Only actual
      // schema/query additions derived by the packet builder reach consumers.
      completedJobs.push({jobId: job.id, status: job.status, baseDraft: before, outputDraft: clone(staged)});
      await emit({type: unchanged ? 'local-job-no-change' : 'local-job-repaired', jobId: job.id, baseDraftHash: job.baseDraftHash,
        assembledDraftHash: assembled.assembledDraftHash, findingResolution: 'not-evaluated', approvalGranted: false});
      activeJob = null;
    }
    check();
    const final = validateNativeDraft(staged, input, now);
    validation = final.validation; candidateSpace = final.space;
    boundary = validateStagedRepairBoundary({originalDraft: input.draft, repairedDraft: staged,
      editableObjectIds: input.editableObjectIds, allowedNewQueryIds: input.allowedNewQueryIds});
    if (!boundary.ok) fail('AGENTS_REPAIR_BOUNDARY_EXCEEDED', 'The final proposal crossed the original full edit boundary.', boundary.diagnostics);
    await emit({type: 'local-candidate-ready', draftHash: canonicalHash(staged), approvalGranted: false,
      candidateAccepted: false, completeGeneration: false});
    check();
    return result(true, staged, candidateSpace);
  } catch (error) {
    if (pendingTransport) {
      // Transport cancellation is bounded independently, so every dispatched
      // native call gets its <=5s evidence flush before this run is finalized.
      let flushTimer;
      const finished = await Promise.race([pendingTransport.then(() => true, () => true), new Promise(resolve => {
        flushTimer = setTimeout(() => resolve(false), 5000);
      })]);
      clearTimeout(flushTimer);
      if (!finished) {
        telemetryComplete = false;
        diagnostics.push({code: 'AGENTS_LOCAL_REPAIR_TELEMETRY_INCOMPLETE', message: 'Dispatched local worker evidence did not finish within the cleanup allowance.'});
      }
    }
    const failure = errorDiagnostics(error, activeJob?.id);
    diagnostics.push(...failure);
    if (activeJob) {
      const attempt = activeJob.attempts.at(-1);
      if (attempt) {
        captureAttempt(activeJob, attempt);
        if (attempt.status === 'running') {attempt.status = 'failed'; attempt.diagnostics = clone(failure);}
      }
      activeJob.status = 'blocked';
      if (!activeJob.diagnostics.length || canonicalHash(activeJob.diagnostics.slice(-failure.length)) !== canonicalHash(failure)) activeJob.diagnostics.push(...failure);
    }
    for (const job of jobs) if (job.status === 'pending') job.status = 'skipped';
    validation = {ok: false, diagnostics: clone(diagnostics)};
    return result(false);
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abortHandler); controller.abort();
  }
}

