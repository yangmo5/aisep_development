// A group driver: AISEP One-Agent end-to-end in the native five-stage order
//
//   A1a  requirements draft + native intake + prototype trials           (working = r1)
//   A1b  first Release Review for r1 (suggest→acceptance→summary→
//        access→capture: NO confirm)                          (working = r1')
//   A1c  Prepare application + adopt the environment candidate           (working = r2)
//   A1d  second Release Review for r2 + confirm + adopt release          (working = r2')
//   A2   native Build / Checks / Deploy
//
// Hard rules honored here:
//   * requirementsWorkflow: false (single-author path only, 0 coordinator/sub-agent calls)
//   * reasoningEffort 'low' for every A1 model request (enforced by the model client)
//   * per-stage caps: A1a 6 calls/100k/3min, A1b 6/120k/4min, A1c 6/120k/4min,
//     A1d 6/120k/4min, A1 chain 20 calls/350k/12min, A2 10min + AISEP_DSH_MAX_REPAIRS=1
//   * 0 manual retries: a cap or a native blocker stops the chain and keeps last state
//   * the latest workingIdentity is re-read between every stage (see runA1Chain)
//   * production sources are never modified; all state lives under the isolated data root
import fs from 'node:fs';
import path from 'node:path';

import {startServer} from '../../agent-v1/server/index.mjs';
import {loadModelProviders, createModelRouter} from '../../agent-v1/server/model-providers.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {readSpaceRecord} from '../../agent-v1/server/requirements/space/space-store.mjs';
import {buildCandidates} from '../../agent-v1/server/requirements/space/materialize.mjs';
import {workingIdentity} from '../../agent-v1/server/requirements/space/hci/governance.mjs';
import {chooseWorkingCandidate} from '../../agent-v1/server/requirements/space/hci/projection.mjs';
import {readReviewedReleaseContract, readReviewedSpecification} from '../../agent-v1/server/requirements/space/hci/release-workbench.mjs';
import {readApplicationEnvironmentAuthoringContext} from '../../agent-v1/server/requirements/space/hci/application-environment-contract.mjs';
import {verifyFormalCandidate} from '../../agent-v1/server/requirements/space/agents/workflow/v2/verifier.mjs';
import {initialValidationPolicy} from '../../agent-v1/server/requirements/space/agents/workflow/validation-policy.mjs';
import {readPrototypeTrial, savePrototypeComparison, updatePrototypeTrial} from '../../agent-v1/server/requirements/space/hci/prototype-trials.mjs';

import {StageBudget, BudgetEnvelope, BudgetError} from './lib/budget.mjs';
import {createBudgetedModelClient} from './lib/model.mjs';
import {AISEP_DATA, CODE_ROOT, assert, ensureDir, httpJson, loadDotEnv, nowIso, portFree, readJson} from './lib/util.mjs';
import {runDslChecks} from './dsl-checks.mjs';

export const DEVELOPMENT_PROMPT = 'Generate the web system from the current adopted requirements release and its bound development input. Read the exact adopted semantics, create and review the bound implementation plan, implement only that scope, run the required checks, and publish a version for review.\n\nByte-exact delivery requirement: the adopted application package declares an exact immutable file closure. Write every declared file, and for each declared SQL migration write the exact UTF-8 bytes of that migration\'s `sql` value (LF line endings, no BOM, no carriage returns, no added trailing newline). The delivery verifier compares each migration file\'s bytes and SHA-256 against the adopted SQL exactly, so a Windows text writer that normalises line endings or appends a newline fails verification.';

/** Hard caps from 2026-12-12-tier0-group-a-full-bill-plan.md §2. Never extended at runtime. */
export const STAGE_LIMITS = {
  A1: {wallMs: 12 * 60_000, maxCalls: 20, maxTokens: 350_000},
  A1a: {wallMs: 3 * 60_000, maxCalls: 6, maxTokens: 100_000},
  A1b: {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000},
  A1c: {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000},
  A1d: {wallMs: 4 * 60_000, maxCalls: 6, maxTokens: 120_000},
  // Slim pipeline: the deterministic direct release is 0 LLM calls / 0 tokens.
  // The wall bound covers the native replay/verification work only (target < 15 s).
  S2: {wallMs: 3 * 60_000, maxCalls: 0, maxTokens: 0},
  // The A2 cap is a safety ceiling, not the model budget: a route that finishes the
  // engineering work inside it can still need a few more minutes for independent delivery
  // verification plus B-01..B-04. TIER0_A2_WALL_MS raises only that ceiling.
  A2: {wallMs: Number(process.env.TIER0_A2_WALL_MS ?? 10 * 60_000), maxCalls: Infinity, maxTokens: Infinity},
};

export const STAGE_LABELS = {
  A1: 'A1 requirements → release review → environment → release',
  A1a: 'A1a single-author draft + prototype trials',
  A1b: 'A1b Release Review for r1 (no confirm)',
  A1c: 'A1c Prepare & adopt application environment (→ r2)',
  A1d: 'A1d Release Review for r2 + confirm + adopt release',
  S2: 'S2 deterministic direct release (fast-confirm, 0 LLM)',
  A2: 'A2 native Build / Checks / Deploy',
};

  const A2_WALL_MS = STAGE_LIMITS.A2.wallMs;
  const TERMINAL_RUN = new Set(['completed', 'failed', 'stopped', 'finished']);
  // The native lifecycle view is large (~150-190 KiB) and takes seconds to build.
  // Polling it every 3 s kept the isolated server permanently busy, so the wall-clock
  // accounting uses a 5 s cadence instead; elapsed time is measured around the stage.
  const A2_POLL_MS = 5000;
// B1: the natural-language narrative gate runs as advisory in this rerun; every
// structural, compile, invariant and finite-scenario check stays hard-blocking.
export const NARRATIVE_GATE = 'advisory';

/** A native blocker: recorded as the stage's first blocking code and never retried. */
export class StageBlocked extends Error {
  constructor(stage, code, message, detail = {}) {
    super(message);
    this.name = 'StageBlocked';
    this.stage = stage;
    this.code = code;
    this.detail = detail;
  }
}

function pickRoleId(space) {
  const roles = space?.base?.model?.roles ?? [];
  const moderator = roles.find(role => /moder|版主|管理/iu.test(String(role.name ?? ''))) ?? roles[1] ?? roles[0];
  const member = roles.find(role => /member|成员|用户|reader/iu.test(String(role.name ?? '')) && role.id !== moderator?.id) ?? roles[0];
  return {moderator: moderator?.id ?? null, member: member?.id ?? null, roles};
}

function pickCommand(space, pattern) {
  const actions = space?.base?.model?.actions ?? [];
  return actions.find(action => pattern.test(String(action.name ?? '')) || pattern.test(String(action.id ?? ''))) ?? null;
}

/** The installed draft of the last conversation turn, for a real narrative-gate check. */
function readInstalledDraft(projectDir) {
  const conversation = readJson(path.join(projectDir, 'dsl', 'requirement-space', 'conversation.json'), null);
  const turn = [...(conversation?.turns ?? [])].reverse().find(entry => entry?.installation?.draft) ?? null;
  return turn?.installation?.draft ?? null;
}

function trialInputFor(command) {
  const input = {};
  for (const field of command?.inputFields ?? []) {
    const kind = field?.valueType?.kind;
    if (kind === 'bool') input[field.id] = false;
    else if (kind === 'integer') input[field.id] = 1;
    else if (kind === 'text') input[field.id] = 'Tier0 trial';
    else if (kind === 'entityRef') input[field.id] = 't-1';
  }
  return input;
}

const workingOf = space => (space ? workingIdentity(space) : null);
const workingCell = identity => (identity ? {revision: identity.revision, hash: identity.hash} : null);
// Native working identity objects may carry extra fields (spaceId, updatedAt); the
// evolution/contract seams accept exactly {revision, hash}, so normalise at the boundary.
const normalizeIdentity = identity => (identity && Number.isSafeInteger(identity.revision) && typeof identity.hash === 'string'
  ? {revision: identity.revision, hash: identity.hash} : null);
const blockerDetail = value => JSON.stringify(value ?? null).slice(0, 6000);

/**
 * Run the four A1 segments in the fixed native order, each with its own hard cap,
 * under one aggregate A1 cap. The latest workingIdentity is re-read from the
 * isolated project between every stage (including after a blocked stage) and the
 * identity a stage actually worked on is recorded next to the identity read after it.
 */
export async function runA1Chain({readWorking, stages, recorder, limits = STAGE_LIMITS, labels = STAGE_LABELS,
  onStageStart = null}) {
  const envelope = new BudgetEnvelope({stage: 'A1', ...limits.A1, label: labels.A1, events: recorder});
  const ledger = {};
  const outputs = {};
  const order = ['A1a', 'A1b', 'A1c', 'A1d', 'S2'].filter(name => typeof stages[name] === 'function');
  let working = null;
  let error = null;
  let status = 'completed';
  for (const name of order) {
    const budget = new StageBudget({stage: name, ...limits[name], label: labels[name], events: recorder, envelope});
    onStageStart?.(budget);
    const before = normalizeIdentity(working ?? readWorking());
    const reads = [{at: nowIso(), reason: 'stage-start', revision: before?.revision ?? null, hash: before?.hash ?? null}];
    recorder.record('stage_start', {stage: name, label: labels[name], working: workingCell(before),
      limits: {wallMs: limits[name].wallMs, maxCalls: limits[name].maxCalls, maxTokens: limits[name].maxTokens}});
    let stageStatus = 'completed';
    let blocker = null;
    let stageError = null;
    try {
      outputs[name] = await stages[name]({working: before, budget, ledger});
    } catch (caught) {
      stageError = caught;
      if (caught instanceof BudgetError) {
        stageStatus = 'cut';
        blocker = {code: 'BUDGET_EXCEEDED', message: caught.message, budgetStage: caught.stage, reason: caught.reason,
          cut: caught.cut ?? null};
      } else if (caught instanceof StageBlocked) {
        stageStatus = 'blocked';
        blocker = {code: caught.code, message: caught.message, detail: caught.detail ?? null};
      } else {
        stageStatus = 'blocked';
        blocker = {code: caught?.code ?? 'STAGE_ERROR', message: String(caught?.message ?? caught)};
      }
      status = 'blocked';
    }
    // Always re-read the latest working identity between stages: the next stage must
    // never reuse a revision/hash captured before the previous stage mutated the space.
    let after = null;
    let readError = null;
    try { after = normalizeIdentity(readWorking()); } catch (caught) { readError = String(caught?.message ?? caught); }
    if (after) working = after;
    reads.push({at: nowIso(), reason: 'stage-end', revision: after?.revision ?? null, hash: after?.hash ?? null,
      ...(readError ? {error: readError} : {})});
    const reported = normalizeIdentity(outputs[name]?.working ?? null);
    const continuityOk = !reported || !after ? null
      : (reported.revision === after.revision && reported.hash === after.hash);
    if (continuityOk === false) {
      recorder.record('stage_working_mismatch', {stage: name, reported: workingCell(reported), reRead: workingCell(after)});
    }
    ledger[name] = {
      ...budget.finish(stageStatus),
      status: stageStatus,
      blocker,
      workingBefore: workingCell(before),
      workingAfter: workingCell(after),
      workingReads: reads,
      continuityOk,
      ...(outputs[name]?.stageSummary ? {stageSummary: outputs[name].stageSummary} : {}),
    };
    recorder.record('stage_end', {stage: name, status: stageStatus, code: blocker?.code ?? null,
      reason: blocker?.reason ?? null, elapsedMs: ledger[name].elapsedMs, calls: ledger[name].calls,
      httpCalls: ledger[name].httpCalls, tokens: ledger[name].settledTokens,
      inputTokens: ledger[name].inputTokens, outputTokens: ledger[name].outputTokens,
      workingBefore: ledger[name].workingBefore, workingAfter: ledger[name].workingAfter});
    if (stageError) { error = stageError; break; }
  }
  envelope.finish();
  recorder.record('a1_chain_finished', {status, analysis: {
    calls: envelope.calls, tokens: envelope.settledTokens, elapsedMs: envelope.elapsedMs,
    cut: envelope.cut, segments: Object.fromEntries(Object.entries(ledger).map(([name, item]) => [name, {
      status: item.status, code: item.blocker?.code ?? null, calls: item.calls,
      tokens: item.settledTokens, elapsedMs: item.elapsedMs}]))}});
  return {status, error, envelope, ledger, outputs, working};
}

/** Native read-only proof that the reviewed release carries sourceReview + bindings + plans. */
export function readReviewedReleaseSurface(projectDir) {
  const space = readSpaceRecord(projectDir)?.space ?? null;
  if (!space) return {present: false, reason: 'no-space'};
  const identity = workingIdentity(space);
  const candidate = chooseWorkingCandidate(buildCandidates(space), space);
  if (!candidate) return {present: false, reason: 'no-candidate', working: workingCell(identity)};
  const contract = readReviewedReleaseContract(projectDir, identity, candidate);
  const specification = readReviewedSpecification(projectDir, identity, candidate);
  return {
    present: Boolean(contract),
    working: workingCell(identity),
    contractHash: contract?.hash ?? null,
    hasSourceReview: Boolean(contract?.handoff?.sourceReview),
    sourceReviewId: contract?.handoff?.sourceReview?.id ?? null,
    reviewedObligations: contract?.handoff?.sourceReview?.reviewed?.length ?? 0,
    capabilityIds: contract?.handoff?.capabilityIds?.length ?? 0,
    presentationBindings: specification?.presentationBindings?.length ?? 0,
    semanticPlans: specification?.semanticPlans?.length ?? 0,
    scenarios: specification?.scenarios?.length ?? 0,
  };
}

/**
 * A1b/A1d shared body: the five native Release Review actions for the *current*
 * working version. `capture-review` seals `handoff.sourceReview` + the reviewed
 * `specification` (presentationBindings / semanticPlans) into the working contract.
 * `confirm` and the release adoption are intentionally NOT part of this helper.
 */
async function performReleaseReview({http, projectId, projectDir, working, recorder, stage}) {
  const releaseRoute = `/api/projects/${projectId}/requirement-space/releases`;
  const review = {stage, requestedWorking: workingCell(working), suggestionHash: null, attempts: null,
    suggestionModel: null, reviewWorking: null, reviewSummaryBasisHash: null, accessConfirmed: false,
    captureHash: null, contract: null, reviewedRelease: null};
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  const step = async (label, body) => {
    const response = await http(releaseRoute, {method: 'POST', body, timeoutMs: undefined});
    const payload = response.json ?? {};
    recorder.record(`${stage}.${label}`, {status: response.status, ok: payload.ok ?? null,
      code: payload.error ?? payload.blockers?.[0]?.code ?? null,
      blockers: payload.blockers ? blockerDetail(payload.blockers.slice(0, 12)) : null,
      message: String(payload.message ?? '').slice(0, 600)});
    return {response, payload};
  };

  // 1) native acceptance/review suggestion (the only model-backed review call)
  let {response: suggestionResponse, payload: suggestion} = await step('suggest_review',
    {action: 'suggest-review', workingRevision: working.revision, workingHash: working.hash});
  recorder.record(`${stage}.suggest_review_detail`, {status: suggestionResponse.status, ok: suggestion.ok ?? null,
    suggestionHash: suggestion.suggestion?.hash ?? null, hasContract: Boolean(suggestion.contract),
    reviewRequired: suggestion.reviewRequired ?? null, reusedFrom: suggestion.reusedFrom ?? null,
    model: suggestion.suggestion?.model ?? null, attempts: (suggestion.attempts ?? []).map(attempt => ({
      attempt: attempt.attempt, model: attempt.model ?? null, reasoningEffort: attempt.reasoningEffort ?? null,
      maxTokens: attempt.maxTokens ?? null, usage: attempt.usage ?? null, finishReason: attempt.finishReason ?? null,
      codes: [...new Set((attempt.diagnostics ?? []).map(item => item.code))]}))});
  review.attempts = suggestion.attempts ?? null;
  review.suggestionModel = suggestion.suggestion?.model ?? null;
  review.suggestionHash = suggestion.suggestion?.hash ?? null;
  // Native deterministic continuation: a normalized (renamed) suggestion awaits one
  // re-read of the same stored suggestion; it performs no model call and is not a retry.
  if (!suggestion.ok && suggestion.suggestion?.evidence?.normalizationAwaitingSemanticReview === true) {
    const recheck = await step('suggest_review_recheck',
      {action: 'suggest-review', workingRevision: working.revision, workingHash: working.hash});
    suggestion = recheck.payload;
    recorder.record(`${stage}.suggest_review_recheck_result`, {ok: suggestion.ok ?? null,
      suggestionHash: suggestion.suggestion?.hash ?? null, hasContract: Boolean(suggestion.contract),
      codes: (suggestion.blockers ?? []).map(item => item.code)});
  }
  if (!suggestion.ok || !suggestion.contract) {
    const first = suggestion.blockers?.[0] ?? null;
    throw fail(first?.code ?? 'RELEASE_SUGGESTION_FAILED',
      first?.message ?? `suggest-review returned HTTP ${suggestionResponse.status} without a contract.`,
      {blockers: suggestion.blockers ?? null, suggestionHash: suggestion.suggestion?.hash ?? null,
        attempted: (review.attempts ?? []).length});
  }
  const contract = suggestion.contract;
  const suggestionHash = suggestion.suggestion?.hash ?? null;
  review.contract = {suggestionHash, capabilityIds: contract.capabilityIds ?? null,
    acceptance: contract.acceptance?.length ?? 0, specification: Boolean(contract.specification),
    presentationBindings: contract.specification?.presentationBindings?.length ?? null,
    semanticPlans: contract.specification?.semanticPlans?.length ?? null};
  if (suggestion.suggestion?.evidence?.pendingScenarioReview) {
    throw fail('CONDITIONAL_SCENARIO_REVIEW_REQUIRED',
      'The acceptance proposal entered the conditional-scenario review path, which requires a separate reviewed scenario declaration.',
      {suggestionHash});
  }

  // 2) independent acceptance review
  const base = {workingRevision: working.revision, workingHash: working.hash,
    ...(contract.capabilityIds ? {capabilityIds: contract.capabilityIds} : {}),
    // The reviewed capability→semantic bindings are part of the release scope closure;
    // dropping them makes the scope unreachable (RELEASE_SCOPE_NOT_EXECUTABLE).
    ...(contract.capabilityBindings ? {capabilityBindings: contract.capabilityBindings} : {}),
    ...(contract.specification ? {specification: contract.specification} : {}),
    ...(contract.sourceInputText ? {sourceInputText: contract.sourceInputText} : {}),
    ...(contract.qualityStages ? {qualityStages: contract.qualityStages} : {}),
    ...(contract.permissionAcceptance ? {permissionAcceptance: contract.permissionAcceptance} : {}),
    ...(suggestionHash ? {suggestionHash} : {})};
  const {payload: acceptance} = await step('set_acceptance', {action: 'set-acceptance',
    workingRevision: working.revision, workingHash: working.hash, ...(suggestionHash ? {suggestionHash} : {}),
    acceptance: contract.acceptance, reviewedAcceptance: true});
  if (acceptance.ok === false) {
    throw fail(acceptance.blockers?.[0]?.code ?? 'RELEASE_ACCEPTANCE_FAILED',
      acceptance.blockers?.[0]?.message ?? 'Acceptance review was rejected.', {blockers: acceptance.blockers ?? null});
  }
  let reviewWorking = acceptance.working ?? working;
  review.reviewWorking = workingCell(reviewWorking);

  // 3) source/mapping review summary
  let summary = (await step('review_summary', {action: 'review-summary',
    workingRevision: reviewWorking.revision, workingHash: reviewWorking.hash, ...base})).payload;
  if (!summary.ok) {
    throw fail(summary.blockers?.[0]?.code ?? 'RELEASE_SUMMARY_FAILED',
      summary.blockers?.[0]?.message ?? 'The release review summary was rejected.', {blockers: summary.blockers ?? null});
  }

  // 4) independent business access authorization, only when an entry is unconfirmed
  if ((summary.access?.entries ?? []).some(entry => entry.status !== 'confirmed')) {
    const {payload: access} = await step('confirm_query_access', {action: 'confirm-query-access',
      workingRevision: reviewWorking.revision, workingHash: reviewWorking.hash, ...base,
      confirmedAccess: true,
      policyReviewBasisHash: summary.access.basisHash,
      policyHistoryHash: summary.access.historyHash,
      policyDecisions: (summary.access.entries ?? []).map(entry => ({operationId: entry.basis.operationId,
        decision: 'confirm-source-policy', supersedes: null}))});
    if (!access.ok) {
      throw fail(access.blockers?.[0]?.code ?? 'RELEASE_ACCESS_FAILED',
        access.blockers?.[0]?.message ?? 'Query-access confirmation was rejected.', {blockers: access.blockers ?? null});
    }
    review.accessConfirmed = true;
    // Re-read the summary so the captured source-review basis is the confirmed one.
    const refreshed = (await step('review_summary_confirmed', {action: 'review-summary',
      workingRevision: reviewWorking.revision, workingHash: reviewWorking.hash, ...base})).payload;
    if (!refreshed.ok) {
      throw fail(refreshed.blockers?.[0]?.code ?? 'RELEASE_SUMMARY_FAILED',
        refreshed.blockers?.[0]?.message ?? 'The confirmed release review summary was rejected.',
        {blockers: refreshed.blockers ?? null});
    }
    summary = refreshed;
  }
  review.reviewSummaryBasisHash = summary.basisHash ?? null;

  // 5) capture the itemized source review and the reviewed specification
  const {payload: capture} = await step('capture_review', {action: 'capture-review',
    workingRevision: reviewWorking.revision, workingHash: reviewWorking.hash, ...base,
    sourceReviewBasisHash: summary.basisHash,
    reviewed: (summary.sources ?? []).map(item => ({obligationId: item.id, disposition: 'confirmed'}))});
  if (!capture.ok) {
    throw fail(capture.blockers?.[0]?.code ?? 'RELEASE_CAPTURE_FAILED',
      capture.blockers?.[0]?.message ?? 'The release review capture was rejected.', {blockers: capture.blockers ?? null});
  }
  review.captureHash = capture.hash ?? null;
  review.reviewedRelease = readReviewedReleaseSurface(projectDir);
  recorder.record(`${stage}.captured`, {captureHash: capture.hash ?? null,
    reviewedRelease: review.reviewedRelease,
    evidence: capture.evidence ? {scenarios: capture.evidence.scenarios?.length ?? null} : null});
  if (!review.reviewedRelease?.present) {
    throw fail('RELEASE_REVIEW_CONTRACT_NOT_STORED',
      'The captured release review is not readable for the current working version.');
  }
  const current = workingOf(readSpaceRecord(projectDir)?.space);
  return {working: current ?? reviewWorking, review, reviewWorking, contract, capture, summary};
}

/**
 * A1a — single-author requirements draft, native intake, native formal verification
 * and the disposable prototype trial. Budget segment: A1a.
 */
export async function runA1aDraft({http, projectId, projectDir, spec, recorder, stage = 'A1a'}) {
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  const startedAt = Date.now();
  const draftStarted = Date.now();

  // ---- A1a.1 single-author requirements draft ----
  const turnResponse = await http(`/api/projects/${projectId}/requirement-space/conversation`, {
    method: 'POST',
    body: {requestId: 'tier0.a1.requirements', intent: 'requirements', text: spec, useTemplateDefaults: false},
  });
  let turn = turnResponse.json?.turn ?? null;
  recorder.record('a1a_draft_turn', {status: turnResponse.status, turnStatus: turn?.status ?? null,
    elapsedMs: Date.now() - draftStarted, draftMeta: turn?.result?.meta ?? null,
    blockers: turn?.result?.blockers ?? null});
  if (!turn) {
    throw fail('DRAFT_HTTP_ERROR', `Requirements conversation returned ${turnResponse.status} without a turn.`,
      {responseText: turnResponse.text.slice(0, 800)});
  }
  const workflowAnalysis = Boolean(turn.workflowAnalysis);
  const workflowReview = Boolean(turn.workflowReview);

  // Native deterministic intake questionnaire (single-author legacy path). Each
  // answer reuses the server-offered option text verbatim; no new business scope
  // is authored by the experiment.
  const intakeRounds = [];
  let currentTurn = turn;
  for (let round = 1; round <= 3 && currentTurn?.status === 'intake-clarification'; round += 1) {
    const intake = currentTurn.result?.intake ?? null;
    const questions = Array.isArray(intake?.questions) ? intake.questions : [];
    if (!questions.length || typeof intake?.hash !== 'string') {
      throw fail('INTAKE_QUESTIONNAIRE_INVALID', 'The native intake questionnaire is missing its questions or hash.',
        {turnStatus: currentTurn.status});
    }
    const answers = questions.map(question => {
      const options = Array.isArray(question.options) ? question.options : [];
      const preferred = options.find(option => /full|complete|all|entire|whole|request/iu.test(`${option.id} ${option.label} ${option.text}`))
        ?? options[0] ?? null;
      const text = preferred?.text ?? preferred?.label
        ?? 'Cover the full workflow described in my request without adding unrelated work.';
      return {questionId: question.id, text};
    });
    intakeRounds.push({round, questions, answers});
    const confirmation = await http(`/api/projects/${projectId}/requirement-space/conversation`, {
      method: 'POST',
      body: {requestId: `tier0.a1.intake-confirm.${round}`, intent: 'confirm-intake',
        intakeRequestId: currentTurn.requestId, intakeHash: intake.hash, answers},
    });
    currentTurn = confirmation.json?.turn ?? null;
    recorder.record('a1a_intake_confirmation', {round, status: confirmation.status,
      turnStatus: currentTurn?.status ?? null, questionIds: questions.map(question => question.id),
      answeredOptionText: answers.map(answer => answer.text.slice(0, 200))});
    if (!currentTurn) {
      throw fail('INTAKE_CONFIRMATION_FAILED', `Intake confirmation returned HTTP ${confirmation.status} without a turn.`,
        {responseText: confirmation.text.slice(0, 800)});
    }
  }
  turn = currentTurn;
  if (turn.status !== 'prototype') {
    const blockerInfo = turn.result?.blockers ?? turn.result?.clarification ?? turn.result?.diagnostics ?? null;
    throw fail(turn.result?.code ?? `DRAFT_${String(turn.status).toUpperCase()}`,
      turn.result?.message ?? `Requirements draft ended with status ${turn.status}.`,
      {turnStatus: turn.status, blockers: blockerDetail(blockerInfo),
        attempts: JSON.stringify(turn.result?.attempts ?? []).slice(0, 8000)});
  }
  const installed = readSpaceRecord(projectDir);
  assert(installed?.space, 'The single-author draft did not install a working space.');
  const draftWorking = workingIdentity(installed.space);
  const draft = {modelCalls: turn.result?.meta?.calls ?? null, usage: turn.result?.meta?.usage ?? null,
    attempts: turn.result?.attempts?.length ?? null, draftHash: turn.result?.draftHash ?? null,
    validationOk: turn.result?.validation?.ok ?? null, sourceBundleHash: turn.result?.sourceBundleHash ?? null,
    narrativeWarnings: Array.isArray(turn.result?.narrativeWarnings) ? turn.result.narrativeWarnings.length : 0,
    narrativeWarningCodes: [...new Set((turn.result?.narrativeWarnings ?? []).map(item => item.code))],
    narrativeGate: NARRATIVE_GATE};

  // ---- A1a.2 native formal verification (zero-cost) ----
  let formal = null;
  try {
    const space = readSpaceRecord(projectDir)?.space;
    // A successful turn drops turn.installation, so the draft is usually not
    // persisted. Re-checking the narrative against a null draft would fabricate a
    // warning, so the draft gate is only re-run when the draft is actually available.
    const installedDraft = readInstalledDraft(projectDir);
    formal = verifyFormalCandidate({space, ...(installedDraft ? {draft: installedDraft} : {}), validationPolicy: initialValidationPolicy(),
      canonicalNarrative: Boolean(installedDraft), narrativeGate: NARRATIVE_GATE});
    formal = {ok: formal.ok, checks: formal.checks, diagnostics: formal.diagnostics,
      receiptHash: formal.receiptHash, checksCount: formal.checks.length,
      narrativeGate: NARRATIVE_GATE, narrativeCheck: installedDraft ? 're-run-on-persisted-draft' : 'not-rerun-draft-not-persisted',
      narrativeWarnings: Array.isArray(formal.narrativeWarnings) ? formal.narrativeWarnings.length : 0,
      failedChecks: formal.checks.filter(check => check.status === 'failed').map(check => check.name)};
    recorder.record('a1a_formal_verification', {...formal, checks: undefined, diagnostics: undefined,
      diagnosticsCount: (formal.diagnostics ?? []).length});
  } catch (error) {
    formal = {ok: false, error: String(error?.message ?? error)};
    recorder.record('a1a_formal_verification_error', {message: String(error?.message ?? error)});
  }

  // ---- A1a.3 prototype trial (native disposable trial) ----
  let prototypeTrial = null;
  try {
    const space = readSpaceRecord(projectDir)?.space;
    savePrototypeComparison(projectDir, 'tier0.a1.trial', space, space);
    const target = {comparison: 'tier0.a1.trial', side: 'new'};
    const trial = readPrototypeTrial(projectDir, target);
    const roleIds = pickRoleId(space);
    const steps = [];
    const runTrial = body => updatePrototypeTrial(projectDir, target, body);
    let state = trial;
    const memberRole = roleIds.member;
    if (memberRole) {
      state = runTrial({requestId: 'tier0.trial.role.member', kind: 'role', roleId: memberRole,
        version: state.version, expectedRevision: state.revision});
      steps.push({step: 'switch-role-member', roleId: memberRole, ok: true});
    }
    const hide = pickCommand(space, /hide|隐藏|moderat/iu);
    const createTopic = pickCommand(space, /create.*topic|topic.*create|start.*topic|新(建|增)话题|创建话题/iu);
    for (const [label, command] of [['create-topic', createTopic], ['hide-reply', hide]]) {
      if (!command) continue;
      try {
        state = runTrial({requestId: `tier0.trial.${label}`, kind: 'command', roleId: memberRole,
          actionId: command.id, input: trialInputFor(command), version: state.version, expectedRevision: state.revision});
        steps.push({step: label, actionId: command.id, ok: true, status: state.last?.status ?? null,
          reasonCodes: state.last?.reasonCodes ?? []});
      } catch (error) {
        steps.push({step: label, actionId: command.id, ok: false, code: error?.code ?? null,
          message: String(error?.message ?? error)});
      }
    }
    prototypeTrial = {ok: true, trialVersion: state.version, trialRevision: state.revision,
      mode: state.mode ?? (trial.mode ?? 'role'), roles: roleIds.roles.map(role => ({id: role.id, name: role.name})),
      commands: (space.base?.model?.actions ?? []).map(action => action.id).slice(0, 20), steps,
      history: (state.history ?? []).slice(-10)};
    recorder.record('a1a_prototype_trial', {ok: true, steps, mode: state.mode ?? null});
  } catch (error) {
    prototypeTrial = {ok: false, code: error?.code ?? null, message: String(error?.message ?? error)};
    recorder.record('a1a_prototype_trial_error', {code: error?.code ?? null, message: String(error?.message ?? error)});
  }

  return {working: workingOf(readSpaceRecord(projectDir)?.space) ?? draftWorking, turn, draft, formalVerification: formal,
    prototypeTrial, intakeRounds, workflowAnalysis, workflowReview,
    stageSummary: {turnStatus: turn.status, intakeRounds: intakeRounds.length, draftHash: draft.draftHash ?? null,
      formalOk: formal?.ok ?? null, formalFailedChecks: formal?.failedChecks ?? null,
      narrativeWarnings: draft.narrativeWarnings, trialSteps: prototypeTrial?.steps?.length ?? 0,
      elapsedMs: Date.now() - startedAt}};
}

/** A1b — first Release Review for r1. Capture only: no confirm, no release adoption. */
export async function runA1bReview({http, projectId, projectDir, working, recorder, stage = 'A1b'}) {
  const {working: after, review, contract} = await performReleaseReview({http, projectId, projectDir, working,
    recorder, stage});
  const reviewed = review.reviewedRelease ?? {};
  if (!reviewed.hasSourceReview) {
    throw new StageBlocked(stage, 'RELEASE_SOURCE_REVIEW_MISSING',
      'The captured release review does not seal handoff.sourceReview for the current working version.', {reviewed});
  }
  if (!(reviewed.presentationBindings > 0) || !(reviewed.semanticPlans > 0)) {
    throw new StageBlocked(stage, 'RELEASE_PRESENTATION_BINDING_REQUIRED',
      'The reviewed specification does not expose presentationBindings and semanticPlans; the application environment cannot bind them.',
      {reviewed});
  }
  return {working: after, contract, review, stageSummary: {
    suggestionHash: review.suggestionHash, captureHash: review.captureHash,
    reviewWorking: review.reviewWorking, accessConfirmed: review.accessConfirmed,
    presentationBindings: reviewed.presentationBindings, semanticPlans: reviewed.semanticPlans,
    sourceReviewId: reviewed.sourceReviewId ?? null, contractHash: reviewed.contractHash ?? null,
    confirmed: false}};
}

/** A1c — Prepare application (native authoring) then adopt the candidate → r2. */
export async function runA1cAppEnv({http, projectId, projectDir, working, recorder, stage = 'A1c'}) {
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  // Zero-cost native precondition read: the reviewed release must already seal
  // handoff.sourceReview, presentationBindings and semanticPlans for this working version.
  // A failure here is recorded and left to the native conversation action, which owns the
  // authoritative blocker code (the pre-read only makes the seam visible before spending).
  let authoringContext = null;
  try {
    const context = readApplicationEnvironmentAuthoringContext(projectDir, working);
    authoringContext = {inputHash: context.inputHash, operations: context.semantics.operations.length,
      presentationBindings: context.semantics.presentationBindings.length,
      sourceMappings: context.bindings.sourceMappings.length,
      reviewedRelease: Boolean(context.reviewedRelease?.handoff?.sourceReview)};
    recorder.record('a1c_authoring_context', authoringContext);
  } catch (error) {
    recorder.record('a1c_authoring_context_unavailable', {code: error?.code ?? null,
      message: String(error?.message ?? error).slice(0, 600)});
  }
  const prepared = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
    body: {requestId: 'tier0.a1.application-environment', intent: 'application-environment',
      environmentContract: {expectedWorking: {revision: working.revision, hash: working.hash}}}});
  const envTurn = prepared.json?.turn ?? null;
  recorder.record('a1c_application_environment', {status: prepared.status, turnStatus: envTurn?.status ?? null,
    code: envTurn?.result?.code ?? null, message: String(envTurn?.result?.message ?? '').slice(0, 600),
    authoring: envTurn?.result?.authoring ? {provider: envTurn.result.authoring.provider,
      model: envTurn.result.authoring.model, calls: envTurn.result.authoring.calls ?? null} : null});
  if (envTurn?.status !== 'candidate') {
    throw fail(envTurn?.result?.code ?? 'APPLICATION_ENVIRONMENT_NOT_PREPARED',
      envTurn?.result?.message ?? `Prepare application ended with status ${envTurn?.status ?? 'none'} (HTTP ${prepared.status}).`,
      {blockers: blockerDetail(envTurn?.result?.blockers ?? null)});
  }
  const authoring = envTurn.result?.authoring ?? null;
  const adopted = await http(`/api/projects/${projectId}/requirement-space/conversation`, {method: 'POST',
    body: {requestId: 'tier0.a1.application-environment-adopt', intent: 'adopt',
      candidateId: envTurn.requestId, text: 'Adopt this reviewed application environment.',
      preserveCurrentPolicy: false}});
  const adoptedTurn = adopted.json?.turn ?? null;
  recorder.record('a1c_application_environment_adopt', {status: adopted.status, turnStatus: adoptedTurn?.status ?? null,
    code: adoptedTurn?.result?.code ?? null, message: String(adoptedTurn?.result?.message ?? '').slice(0, 600)});
  if (adoptedTurn?.status !== 'adopted') {
    throw fail(adoptedTurn?.result?.code ?? 'APPLICATION_ENVIRONMENT_NOT_ADOPTED',
      adoptedTurn?.result?.message ?? 'The native application-environment candidate was not adopted.',
      {detail: blockerDetail(adoptedTurn ?? null)});
  }
  const after = workingOf(readSpaceRecord(projectDir)?.space);
  if (!after) throw fail('SPACE_NOT_FOUND', 'The adopted application environment did not leave a working Space.');
  if (after.revision <= working.revision) {
    throw fail('APPLICATION_ENVIRONMENT_NOT_ADOPTED',
      `Adoption did not advance the working revision (${working.revision} → ${after.revision}).`);
  }
  return {working: after, authoring, authoringContext, stageSummary: {
    authoringContextHash: authoringContext?.inputHash ?? null,
    authoringModel: authoring?.model ?? null, authoringProvider: authoring?.provider ?? null,
    authoringCalls: authoring?.calls ?? null,
    revisionBefore: working.revision, revisionAfter: after.revision, adopted: true}};
}

/** A1d — second Release Review for r2, then confirm and adopt the release. */
export async function runA1dReviewConfirm({http, projectId, projectDir, working, recorder, stage = 'A1d'}) {
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  const releaseRoute = `/api/projects/${projectId}/requirement-space/releases`;
  const {working: afterReview, review, contract, capture} = await performReleaseReview({http, projectId, projectDir,
    working, recorder, stage});
  const reviewed = review.reviewedRelease ?? {};
  const confirm = await http(releaseRoute, {method: 'POST',
    body: {action: 'confirm', requestId: 'tier0.a1.release', workingRevision: review.reviewWorking.revision,
      workingHash: review.reviewWorking.hash, confirmed: true,
      capabilityIds: contract.capabilityIds, contractHash: capture.hash}});
  const confirmed = confirm.json ?? {};
  recorder.record('a1d_release_confirm', {status: confirm.status, ok: confirmed.ok ?? null,
    code: confirmed.error ?? confirmed.blockers?.[0]?.code ?? null,
    baselineId: confirmed.confirmation?.id ?? null, releaseHash: confirmed.hash ?? null});
  if (!confirmed.ok || !confirmed.confirmation?.id) {
    throw fail(confirmed.error ?? confirmed.blockers?.[0]?.code ?? 'RELEASE_CONFIRM_FAILED',
      confirmed.message ?? confirmed.blockers?.[0]?.message ?? 'The requirements release confirmation was rejected.',
      {response: blockerDetail(confirmed)});
  }
  const baselineId = confirmed.confirmation.id;
  const releaseHash = confirmed.hash;
  const adopt = await http(`${releaseRoute}/${baselineId}/adopt`, {method: 'POST', timeoutMs: 120000, body: {
    workingRevision: review.reviewWorking.revision, workingHash: review.reviewWorking.hash,
    confirmed: true, releaseHash}});
  const adopted = adopt.json ?? {};
  recorder.record('a1d_release_adopt', {status: adopt.status, ok: adopted.ok ?? null,
    code: adopted.error ?? null, inputHash: adopted.inputHash ?? null, tasks: adopted.tasks ?? null});
  if (!adopted.ok) {
    throw fail(adopted.error ?? 'RELEASE_ADOPTION_FAILED', adopted.message ?? 'The release adoption failed.',
      {response: blockerDetail(adopted)});
  }
  const after = workingOf(readSpaceRecord(projectDir)?.space);
  return {working: after ?? afterReview,
    release: {baselineId, releaseHash, inputHash: adopted.inputHash ?? null, tasks: adopted.tasks ?? null,
      developmentInputHash: adopted.developmentInputHash ?? null},
    review, contract, stageSummary: {
      suggestionHash: review.suggestionHash, captureHash: review.captureHash,
      reviewWorking: review.reviewWorking, accessConfirmed: review.accessConfirmed,
      presentationBindings: reviewed.presentationBindings ?? null, semanticPlans: reviewed.semanticPlans ?? null,
      baselineId, releaseHash, inputHash: adopted.inputHash ?? null, tasks: adopted.tasks ?? null,
      confirmed: true, adoptedRelease: true}};
}

/**
 * S2 — deterministic direct release (fast-confirm): one 0-LLM server action closes
 * the r1 review, compiles and adopts the default Web+SQLite environment as r2,
 * re-closes r2, confirms the release and writes the development input.
 * Budget segment: S2 (0 model calls / 0 tokens).
 */
export async function runS2FastConfirm({http, projectId, projectDir, working, recorder, budget, stage = 'S2'}) {
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  const startedAt = Date.now();
  if (!working) throw fail('REQUIREMENTS_WORK_STALE', 'S2 requires the working version produced by A1a.');
  const releaseRoute = `/api/projects/${projectId}/requirement-space/releases`;
  const body = {action: 'fast-confirm', requestId: 'tier0.slim.fast-confirm', workingRevision: working.revision,
    workingHash: working.hash, confirmed: true, includeApplicationEnvironment: true};
  const response = await http(releaseRoute, {method: 'POST', body, timeoutMs: STAGE_LIMITS.S2.wallMs});
  const payload = response.json ?? {};
  const elapsedMs = Date.now() - startedAt;
  recorder.record('s2_fast_confirm', {status: response.status, ok: payload.ok ?? null,
    code: payload.error ?? payload.blockers?.[0]?.code ?? null, elapsedMs,
    baselineId: payload.baselineId ?? null, releaseHash: payload.releaseHash ?? null,
    inputHash: payload.inputHash ?? null, tasks: payload.tasks ?? null,
    developmentInputHash: payload.developmentInputHash ?? null,
    stages: payload.stages ?? null,
    applicationProfile: payload.applicationProfile ?? null,
    blockers: payload.blockers ? blockerDetail(payload.blockers.slice(0, 12)) : null,
    diagnostics: payload.diagnostics ? blockerDetail(payload.diagnostics.slice(0, 12)) : null,
    message: String(payload.message ?? '').slice(0, 800), modelCalls: 0});
  if (response.status !== 200 || !payload.ok) {
    throw fail(payload.error ?? payload.blockers?.[0]?.code ?? 'DIRECT_RELEASE_FAILED',
      payload.message ?? payload.blockers?.[0]?.message ?? `fast-confirm returned HTTP ${response.status}.`,
      {status: response.status, blockers: payload.blockers ?? null, diagnostics: payload.diagnostics ?? null});
  }
  const after = workingOf(readSpaceRecord(projectDir)?.space);
  if (!after) throw fail('SPACE_NOT_FOUND', 'The deterministic direct release left no working Space.');
  if (!payload.baselineId || !payload.releaseHash) throw fail('RELEASE_CONFIRM_FAILED', 'fast-confirm returned no confirmed release identity.');
  return {working: after, release: {baselineId: payload.baselineId, releaseHash: payload.releaseHash,
    inputHash: payload.inputHash ?? null, tasks: payload.tasks ?? null,
    developmentInputHash: payload.developmentInputHash ?? null},
    applicationProfile: payload.applicationProfile ?? null, fastConfirmStages: payload.stages ?? null,
    stageSummary: {baselineId: payload.baselineId, releaseHash: payload.releaseHash,
      inputHash: payload.inputHash ?? null, tasks: payload.tasks ?? null, modelCalls: 0, elapsedMs,
      developmentInputHash: payload.developmentInputHash ?? null,
      capabilityProjection: payload.stages?.capabilityProjection?.added?.length ?? null,
      reviewCaptures: [payload.stages?.review?.captureHash ?? null, payload.stages?.finalReview?.captureHash ?? null],
      applicationEnvironment: payload.stages?.applicationEnvironment ?? null,
      applicationProfile: payload.applicationProfile ?? null, confirmed: true}};
}

/**
 * A2 — native Build / Checks / Deploy with AISEP_DSH_MAX_REPAIRS=1 and a 10 minute wall cap.
 * Budget segment: A2 (harness sessions and provider-reported tokens are charged to it).
 */
export async function runA2BuildDeploy({http, projectId, projectDir, recorder, budget, stage = 'A2'}) {
  const fail = (code, message, detail = {}) => new StageBlocked(stage, code, message, detail);
  const a2Started = Date.now();
  const out = {generation: null, harness: null, deployment: null, app: null};

  const lifecycle = await http(`/api/projects/${projectId}/lifecycle`);
  const dev = lifecycle.json?.development;
  if (!dev?.current || !dev?.inputHash) {
    throw fail('DEVELOPMENT_INPUT_NOT_ADOPTED', 'The adopted development input is not current after release adoption.',
      {development: blockerDetail(dev ?? null)});
  }
  const inputHash = dev.inputHash;
  out.generation = {startedAt: nowIso(), inputHash};
  recorder.record('a2_start', {inputHash, permittedStart: lifecycle.json?.permittedActions?.start ?? null});
  const startResponse = await http(`/api/projects/${projectId}/messages`, {method: 'POST', timeoutMs: 120000,
    body: {text: `${DEVELOPMENT_PROMPT}\nDevelopment input: ${inputHash}`, expectedDevelopmentInputHash: inputHash}});
  recorder.record('a2_start_response', {status: startResponse.status, body: startResponse.text.slice(0, 800)});
  // The native route answers 202 {accepted, runId} for an asynchronously started run
  // and 200 for a synchronously settled one; both mean the run was dispatched.
  if (![200, 202].includes(startResponse.status)) {
    throw fail(startResponse.json?.error ?? 'GENERATION_START_FAILED',
      startResponse.json?.message ?? `Generation start returned HTTP ${startResponse.status}.`,
      {response: startResponse.text.slice(0, 4000)});
  }
  const runId = startResponse.json?.runId ?? null;
  out.generation.runId = runId;
  let runState = 'running';
  let pendingAnswered = 0;
  while (Date.now() - a2Started < A2_WALL_MS) {
    await new Promise(resolve => setTimeout(resolve, A2_POLL_MS));
    const view = await http(`/api/projects/${projectId}/lifecycle`, {timeoutMs: 60000});
    const execution = view.json?.execution ?? {};
    const latest = execution.latestRun ?? execution.activeRun ?? null;
    out.generation.lastRunStatus = latest?.status ?? null;
    if (execution.pendingQuestion) {
      const question = execution.pendingQuestion;
      const qid = question.questionId ?? question.id;
      const options = Array.isArray(question.options) ? question.options : [];
      let body;
      if (options.length) {
        const affirmative = options.find(option => /approve|allow|yes|continue|proceed|confirm|accept/iu.test(String(option.label ?? ''))) ?? options[0];
        body = {mode: 'option', value: affirmative.id};
      } else {
        body = {mode: 'text', value: 'Proceed with the adopted requirements release and complete the build.'};
      }
      const answered = await http(`/api/projects/${projectId}/questions/${encodeURIComponent(qid)}/answer`,
        {method: 'POST', timeoutMs: 60000, body});
      pendingAnswered += 1;
      recorder.record('a2_question_answered', {questionId: qid, mode: body.mode, value: body.value,
        status: answered.status});
      continue;
    }
    if (!execution.activeRun && latest && TERMINAL_RUN.has(latest.status)) {
      runState = latest.status;
      out.generation.finalRun = latest;
      break;
    }
  }
  if (runState === 'running') {
    runState = 'timeout';
    await http(`/api/projects/${projectId}/stop`, {method: 'POST', timeoutMs: 30000});
    recorder.record('a2_wall_timeout', {elapsedMs: Date.now() - a2Started, pendingAnswered});
  }
  out.generation.runState = runState;
  out.generation.pendingAnswered = pendingAnswered;
  out.generation.elapsedMs = Date.now() - a2Started;

  // Native harness usage: provider-events.jsonl is written by the AISEP executor per attempt.
  const harness = {attempts: [], usage: {input: 0, output: 0, total: 0, messages: 0, cacheHit: 0}};
  try {
    const runDir = runId ? path.join(projectDir, 'runs', runId, 'harness') : null;
    const attemptDirs = runDir && fs.existsSync(runDir) ? fs.readdirSync(runDir).filter(name => /^attempt-\d+$/u.test(name)) : [];
    for (const attemptDir of attemptDirs) {
      const root = path.join(runDir, attemptDir);
      const receipt = readJson(path.join(root, 'attempt.json'), null);
      harness.attempts.push({dir: attemptDir, receipt: receipt ? {attempt: receipt.attempt, model: receipt.model,
        reasoningEffort: receipt.reasoningEffort, status: receipt.status, verified: receipt.verified,
        finishReason: receipt.finishReason, error: receipt.error ?? null, published: receipt.published ?? null,
        revision: receipt.revision ?? null, checks: receipt.checks ?? null} : null});
      budget.noteHarnessSession({detail: attemptDir});
      const eventsFile = path.join(root, 'provider-events.jsonl');
      if (fs.existsSync(eventsFile)) {
        for (const line of fs.readFileSync(eventsFile, 'utf8').split(/\r?\n/u)) {
          if (!line.trim()) continue;
          let notification;
          try { notification = JSON.parse(line); } catch { continue; }
          const event = notification?.params?.event;
          if (event?.type !== 'assistant/message' || !event.data?.usage) continue;
          const usage = event.data.usage;
          harness.usage.messages += 1;
          const pick = (...values) => {
            for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value;
            return 0;
          };
          harness.usage.input += pick(usage.prompt_tokens, usage.input_tokens, usage.inputTokens);
          harness.usage.output += pick(usage.completion_tokens, usage.output_tokens, usage.outputTokens);
          harness.usage.total += pick(usage.total_tokens, usage.totalTokens);
          harness.usage.cacheHit = (harness.usage.cacheHit ?? 0) + pick(usage.cacheReadTokens, usage.prompt_cache_hit_tokens);
        }
      }
    }
    if (!harness.usage.total) harness.usage.total = harness.usage.input + harness.usage.output;
    budget.noteExternalUsage({usage: {prompt_tokens: harness.usage.input, completion_tokens: harness.usage.output,
      prompt_cache_hit_tokens: harness.usage.cacheHit, total_tokens: harness.usage.total},
      source: {model: harness.attempts[0]?.receipt?.model ?? null, provider: 'deepseek-official',
        reasoningEffort: harness.attempts[0]?.receipt?.reasoningEffort ?? null}});
  } catch (error) {
    harness.error = String(error?.message ?? error);
  }
  out.harness = harness;
  out.generation.model = harness.attempts[0]?.receipt?.model ?? null;
  out.generation.reasoningEffort = harness.attempts[0]?.receipt?.reasoningEffort ?? null;

  if (runState !== 'completed') {
    throw fail('BUILD_RUN_' + String(runState).toUpperCase(), `The native generation run ended as ${runState}.`,
      {attempts: harness.attempts, elapsedMs: out.generation.elapsedMs});
  }

  // The executor already ran the same semantic and delivery checks before it reported a
  // completed run. Re-post /hard-checks only when that evidence is not already recorded.
  const deploymentStatus = await http(`/api/projects/${projectId}/deployment`, {timeoutMs: 60000});
  const current = deploymentStatus.json ?? {};
  const checksAlreadyRecorded = current.status === 'ready';
  if (checksAlreadyRecorded) {
    out.generation.checks = {status: 200, ok: true, reused: true,
      summary: JSON.stringify({schema: 'aisep-deployment-readiness/1', status: current.status,
        revision: current.revision ?? null, buildHash: current.buildHash ?? null}).slice(0, 6000)};
    recorder.record('a2_hard_checks', {status: 200, ok: true, reused: true,
      deploymentStatus: current.status, failed: []});
  } else {
    const checks = await http(`/api/projects/${projectId}/hard-checks`, {method: 'POST', timeoutMs: 240000});
    out.generation.checks = {status: checks.status, ok: checks.json?.ok ?? null,
      summary: JSON.stringify(checks.json ?? null).slice(0, 6000)};
    recorder.record('a2_hard_checks', {status: checks.status, ok: checks.json?.ok ?? null,
      failed: (checks.json?.checks ?? []).filter(check => check?.level === 'fail').map(check => check.id)});
    if (checks.status !== 200 || checks.json?.ok === false) {
      throw fail(checks.json?.error ?? 'CHECKS_FAILED', checks.json?.message ?? 'Native checks failed.',
        {checks: out.generation.checks.summary});
    }
  }
  const preview = (await http(`/api/projects/${projectId}/lifecycle`, {timeoutMs: 60000})).json?.preview ?? {};
  const deployBody = {
    expectedInputHash: current.inputHash ?? inputHash,
    expectedRevision: current.revision ?? preview.revision,
    expectedBuildHash: current.buildHash ?? preview.buildHash,
  };
  const deploy = await http(`/api/projects/${projectId}/deployment`, {method: 'POST', timeoutMs: 300000, body: deployBody});
  out.deployment = {request: deployBody, status: deploy.status, response: deploy.json ?? null};
  recorder.record('a2_deploy', {status: deploy.status, code: deploy.json?.error ?? null,
    message: String(deploy.json?.message ?? '').slice(0, 600)});
  let running = deploy.json ?? null;
  if (deploy.status !== 200) {
    throw fail(deploy.json?.error ?? 'DEPLOYMENT_FAILED', deploy.json?.message ?? 'Native deployment failed.',
      {response: blockerDetail(deploy.json ?? null)});
  }
  for (let attempt = 0; attempt < 40 && running?.status !== 'running'; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 1500));
    budget.assertCanContinue({what: 'deployment-poll'});
    const status = await http(`/api/projects/${projectId}/deployment`, {timeoutMs: 60000});
    running = status.json ?? running;
    if (running?.status === 'failed') break;
  }
  out.deployment.final = running;
  out.deployment.elapsedMs = Date.now() - a2Started;
  if (running?.status !== 'running' || !running?.url) {
    throw fail('DEPLOYMENT_NOT_RUNNING', `Deployment ended as ${running?.status ?? 'unknown'}.`,
      {deployment: blockerDetail(running ?? null)});
  }
  out.app = await locateAisepApp({projectDir, deployment: running, recorder});
  return out;
}

export async function runAGroup({spec, recorder, fastConfirm = false, dslOnly = false}) {
  const result = {
    group: 'A', label: 'AISEP One-Agent', startedAt: nowIso(), finishedAt: null, fastConfirm, dslOnly,
    stages: {}, ledger: {}, blocker: null, working: null, formalVerification: null, prototypeTrial: null,
    release: null, generation: null, deployment: null, usage: {}, harness: null, app: null,
    modelSelection: null, multiAgentCalls: 0, workflowAnalysis: false, workflowReview: false,
    notes: [],
  };
  // The setup (server boot, project creation, model selection) is not part of any A1
  // segment and is measured only so the http helper has a wall-clock owner.
  const setup = new StageBudget({stage: 'setup', wallMs: 120_000, label: 'server/project setup', events: recorder});
  let active = setup;
  const env = {...loadDotEnv(path.join(CODE_ROOT, '.env')), ...process.env,
    AISEP_GENERATION_EXECUTOR: 'deepseek', AISEP_DSH_MAX_REPAIRS: '1',
    // Stage A2 runs at the same reasoning tier as Stage A1a: the same-tier comparison.
    AISEP_DSH_EFFORT: 'low'};
  const registry = loadModelProviders(env);
  const config = {...resolveModelConfig(env), maxRetries: 0};
  const router = createModelRouter(registry, config);
  const modelClient = createBudgetedModelClient({router, budgetFor: () => active, events: recorder, requireEffort: 'low'});
  const selection = {provider: 'deepseek-official', model: 'deepseek-flash', reasoningEffort: 'low'};
  result.modelSelection = selection;
  let app = null;

  const blocked = (stage, code, message, extra = {}) => {
    if (!result.blocker) result.blocker = {stage, code, message, at: nowIso(), ...extra};
    result.stages[stage] = {...(result.stages[stage] ?? {}), status: 'blocked', code, message};
    recorder.record('stage_blocked', {stage, code, message, ...extra});
    return result.blocker;
  };
  const http = async (pathname, {method = 'GET', body, timeoutMs, headers = {}, record = true} = {}) => {
    const budget = active;
    const remaining = budget.remainingMs;
    if (remaining <= 1000) {
      const cut = budget.cutOff('wall_clock_limit', {limitMs: budget.wallMs, pathname});
      throw new BudgetError(budget.stage, 'wall_clock_limit', {cut});
    }
    budget.assertCanContinue({what: pathname});
    const effectiveTimeout = Math.max(1000, Math.min(timeoutMs ?? remaining, remaining));
    const response = await httpJson(`http://127.0.0.1:4332`, pathname, {method, body, timeoutMs: effectiveTimeout,
      headers: {'Origin': 'http://127.0.0.1:4332', ...headers}});
    const note = budget.noteHttp({method, pathname, status: response.status, elapsedMs: response.elapsedMs,
      action: body && typeof body === 'object' ? body.action ?? body.intent ?? null : null});
    if (record) recorder.record('http_exchange', {stage: budget.stage, method, pathname, status: response.status,
      elapsedMs: response.elapsedMs, responseBytes: response.text.length, httpCall: note.httpCalls,
      ...(body && typeof body === 'object' ? {bodyKeys: Object.keys(body).slice(0, 12), action: note.action} : {})});
    return response;
  };

  try {
    // ---------- server ----------
    const free = await portFree(4332);
    assert(free, 'TCP port 4332 is already in use; the isolated AISEP entry needs it.');
    ensureDir(AISEP_DATA);
    app = await startServer({host: '127.0.0.1', port: 4332, env, loadEnv: false, dataRoot: AISEP_DATA,
      engine: 'v2', canonicalNarrative: true, narrativeGate: NARRATIVE_GATE, requirementsWorkflow: false, enableTitleGeneration: false,
      modelClient});
    recorder.record('server_started', {url: app.baseUrl, dataRoot: AISEP_DATA, requirementsWorkflow: false,
      generationExecutor: 'deepseek', maxRepairs: 1, narrativeGate: app.narrativeGate ?? NARRATIVE_GATE});
    result.stages.server = {status: 'completed', url: app.baseUrl, dataRoot: AISEP_DATA,
      narrativeGate: app.narrativeGate ?? NARRATIVE_GATE};

    const created = await http('/api/projects', {method: 'POST', body: {title: 'Tier 0 One-Agent Forum'}});
    assert(created.status === 200, `Project creation failed: ${created.status} ${created.text.slice(0, 500)}`);
    const projectId = created.json.project.id;
    result.projectId = projectId;
    const projectDir = app.store.projectDir(projectId);
    result.projectDir = projectDir;
    const set = await http(`/api/projects/${projectId}/model-selection`, {method: 'PUT', body: selection});
    assert(set.status === 200 && set.json.selection?.reasoningEffort === 'low', `Model selection failed: ${set.status} ${set.text.slice(0, 300)}`);
    setup.finish('completed');
    result.usage.setup = setup.summary();

    // ---------- A1: fast-confirm (A1a → S2 → A2) or the legacy five-stage chain ----------
    const readWorking = () => workingOf(readSpaceRecord(projectDir)?.space);
    const legacyStages = {
      A1a: ({working: _working, budget}) => runA1aDraft({http, projectId, projectDir, spec, recorder,
        stage: 'A1a'}),
      A1b: ({working}) => runA1bReview({http, projectId, projectDir, working, recorder, stage: 'A1b'}),
      A1c: ({working}) => runA1cAppEnv({http, projectId, projectDir, working, recorder, stage: 'A1c'}),
      A1d: ({working}) => runA1dReviewConfirm({http, projectId, projectDir, working, recorder, stage: 'A1d'}),
    };
    const chain = await runA1Chain({
      readWorking,
      recorder,
      limits: STAGE_LIMITS,
      labels: STAGE_LABELS,
      onStageStart: budget => { active = budget; },
      stages: dslOnly ? {
        // Step 1 stops at the installed working space: no S2 release, no A2 Build/Deploy.
        A1a: legacyStages.A1a,
      } : fastConfirm ? {
        A1a: legacyStages.A1a,
        S2: ({working, budget}) => runS2FastConfirm({http, projectId, projectDir, working, recorder, budget, stage: 'S2'}),
      } : legacyStages,
    });
    result.usage.segments = chain.ledger;
    result.usage.a1 = chain.envelope.summary();
    result.ledger = {
      A1a: chain.ledger.A1a ?? null, A1b: chain.ledger.A1b ?? null,
      A1c: chain.ledger.A1c ?? null, A1d: chain.ledger.A1d ?? null, S2: chain.ledger.S2 ?? null,
    };
    result.a1Chain = {status: chain.status,
      stages: Object.fromEntries(Object.entries(chain.ledger).map(([name, item]) => [name, {
        status: item.status, code: item.blocker?.code ?? null, elapsedMs: item.elapsedMs, calls: item.calls,
        tokens: item.settledTokens, workingBefore: item.workingBefore, workingAfter: item.workingAfter}]))};
    const a1a = chain.outputs.A1a ?? null;
    if (a1a) {
      result.draft = a1a.draft;
      result.formalVerification = a1a.formalVerification;
      result.prototypeTrial = a1a.prototypeTrial;
      result.intakeRounds = a1a.intakeRounds;
      result.workflowAnalysis = Boolean(a1a.workflowAnalysis);
      result.workflowReview = Boolean(a1a.workflowReview);
      result.stages.a1Draft = {status: chain.ledger.A1a?.status ?? 'blocked', turnStatus: a1a.turn?.status ?? null,
        working: chain.ledger.A1a?.workingAfter ?? null, elapsedMs: chain.ledger.A1a?.elapsedMs ?? null,
        narrativeGate: NARRATIVE_GATE, narrativeWarnings: a1a.draft?.narrativeWarnings ?? 0};
      result.draftWorking = chain.ledger.A1a?.workingAfter ?? null;
    }
    if (chain.outputs.A1b) {
      result.stages.a1ReleaseReview = {status: chain.ledger.A1b?.status ?? null,
        reviewedRelease: chain.outputs.A1b.stageSummary, confirmed: false};
      result.releaseReview = {A1b: chain.outputs.A1b.stageSummary};
    }
    if (chain.outputs.A1c) {
      result.applicationEnvironment = {prepared: true, adopted: true, ...chain.outputs.A1c.stageSummary};
      result.stages.a1ApplicationEnvironment = {status: chain.ledger.A1c?.status ?? null,
        ...chain.outputs.A1c.stageSummary};
    }
    if (chain.outputs.A1d) {
      result.release = chain.outputs.A1d.release;
      result.releaseReview = {...(result.releaseReview ?? {}), A1d: chain.outputs.A1d.stageSummary};
      result.stages.a1Release = {status: chain.ledger.A1d?.status ?? null, baselineId: result.release.baselineId,
        inputHash: result.release.inputHash ?? null};
    }
    if (chain.outputs.S2) {
      result.release = chain.outputs.S2.release;
      result.applicationProfile = chain.outputs.S2.applicationProfile ?? null;
      result.slim = chain.outputs.S2.stageSummary;
      result.stages.s2FastConfirm = {status: chain.ledger.S2?.status ?? null, ...chain.outputs.S2.stageSummary};
      result.stages.a1Release = {status: chain.ledger.S2?.status ?? null, baselineId: result.release.baselineId,
        inputHash: result.release.inputHash ?? null};
    }
    result.working = chain.working ? workingCell(chain.working) : null;
    if (chain.status !== 'completed' || chain.error) {
      const failed = ['A1a', 'A1b', 'A1c', 'A1d', 'S2'].find(name => chain.ledger[name]?.status !== 'completed');
      const item = chain.ledger[failed ?? 'A1a'] ?? null;
      const code = item?.blocker?.code ?? chain.error?.code ?? 'A1_STAGE_BLOCKED';
      const message = item?.blocker?.message ?? String(chain.error?.message ?? chain.error ?? 'A1 chain stopped.');
      blocked(failed ?? 'A1', code, message, {segment: failed ?? null, detail: item?.blocker?.detail ?? null,
        budgetStage: item?.blocker?.budgetStage ?? null, reason: item?.blocker?.reason ?? null,
        cut: item?.blocker?.cut ?? chain.envelope?.cut ?? null});
      return result;
    }

    // ---------- DSL-only: zero-LLM D-01..D-04 on the installed working space ----------
    if (dslOnly) {
      const space = readSpaceRecord(projectDir)?.space ?? null;
      if (!space) {
        blocked('DSL', 'DSL_SPACE_MISSING', 'Stage A1a completed without an installed working space.');
        return result;
      }
      const dsl = runDslChecks({projectDir, space, recorder, formalVerification: result.formalVerification,
        scratchDir: path.join(AISEP_DATA, 'dsl-acceptance')});
      result.dslChecks = dsl;
      result.stages.dsl = {status: dsl.passedCount === dsl.total ? 'completed' : 'failed',
        passedCount: dsl.passedCount, total: dsl.total, passRate: dsl.passRate,
        replyQueryAst: dsl.queryAst.replyVisible ? {id: dsl.queryAst.replyVisible.id,
          predicateOp: dsl.queryAst.replyVisible.predicateOp,
          inputs: dsl.queryAst.replyVisible.inputFields.map(input => input.id),
          orderBy: dsl.queryAst.replyVisible.orderBy} : null};
      result.usage.dsl = {wallMs: dsl.elapsedMs, modelCalls: 0, tokens: 0, buildCalls: 0, deployCalls: 0};
      if (dsl.passedCount !== dsl.total) {
        blocked('DSL', 'DSL_ACCEPTANCE_FAILED', `D-01..D-04 passed ${dsl.passRate}`, {
          failures: dsl.cases.filter(entry => !entry.ok).map(entry => ({id: entry.id, failures: entry.failures}))});
      }
      return result;
    }

    // ---------- A2 native Build / Checks / Deploy ----------
    const a2 = new StageBudget({stage: 'A2', ...STAGE_LIMITS.A2, label: STAGE_LABELS.A2, events: recorder});
    active = a2;
    result.usage.a2 = null;
    let a2out = null;
    try {
      a2out = await runA2BuildDeploy({http, projectId, projectDir, recorder, budget: a2, stage: 'A2'});
    } catch (error) {
      const summary = a2.finish(error instanceof BudgetError ? 'cut' : 'blocked');
      result.usage.a2 = summary;
      result.ledger.A2 = {...summary, blocker: error instanceof BudgetError
        ? {code: 'BUDGET_EXCEEDED', message: error.message, reason: error.reason, cut: error.cut ?? null}
        : {code: error?.code ?? 'A2_ERROR', message: String(error?.message ?? error)}};
      if (error instanceof BudgetError) {
        blocked('A2', 'BUDGET_EXCEEDED', error.message, {cut: error.cut ?? null});
      } else {
        blocked('A2', error?.code ?? 'A2_ERROR', String(error?.message ?? error), {detail: error?.detail ?? null});
      }
      return result;
    }
    result.generation = a2out.generation;
    result.harness = a2out.harness;
    result.deployment = a2out.deployment;
    result.app = a2out.app;
    const a2Summary = a2.finish('completed');
    result.usage.a2 = a2Summary;
    result.ledger.A2 = {...a2Summary, blocker: null,
      stageSummary: {runState: result.generation?.runState ?? null, attempts: result.harness?.attempts?.length ?? 0,
        model: result.generation?.model ?? null, reasoningEffort: result.generation?.reasoningEffort ?? null,
        publishedRevision: result.generation?.finalRun?.revision ?? null,
        deploymentUrl: result.deployment?.final?.url ?? null}};
    result.stages.a2 = {status: 'completed', url: result.deployment.final.url,
      elapsedMs: result.deployment.elapsedMs, model: result.generation.model,
      reasoningEffort: result.generation.reasoningEffort};
    recorder.record('a2_finished', {url: result.deployment.final.url, budget: a2Summary, app: result.app ? {
      baseUrl: result.app.baseUrl, dbPath: result.app.dbPath} : null});
    return result;
  } catch (error) {
    const budgetError = error instanceof BudgetError;
    blocked(budgetError ? error.stage : (error?.stage ?? 'A'),
      budgetError ? 'BUDGET_EXCEEDED' : (error?.code ?? 'A_GROUP_ERROR'),
      String(error?.message ?? error), budgetError ? {cut: error.cut ?? null} : {});
    return result;
  } finally {
    if (!result.usage.setup) result.usage.setup = setup.finish(setup.status === 'running' ? 'completed' : setup.status);
    result.finishedAt = nowIso();
    result.multiAgentCalls = 0;
    // The isolated server (and its deployed application) stays alive until the caller
    // finishes the shared black-box acceptance or decides to stop the group.
    result.serverOpen = Boolean(app);
    Object.defineProperty(result, '__server', {value: app, enumerable: false, configurable: true});
  }
}

/** Locate the deployed AISEP application's URL, SQLite file and native HTTP contract. */
export async function locateAisepApp({projectDir, deployment, recorder}) {
  const info = {baseUrl: deployment.url ?? null, projectDir, dbPath: null, dataDirectory: null, profile: null};
  const developmentInput = readJson(path.join(projectDir, 'development', 'development-input.json'), null)
    ?? readJson(path.join(projectDir, 'development-input.json'), null);
  let input = developmentInput;
  if (input?.record?.input) input = input.record.input;
  if (input?.input) input = input.input;
  const profile = input?.applicationProfile ?? null;
  info.profile = profile ? {profileHash: profile.profileHash, contract: profile.contract} : null;
  const deployRoot = projectDir;
  const stateFile = path.join(deployRoot, 'deployment-application-state.json');
  const state = readJson(stateFile, null);
  const databaseFile = profile?.contract?.database?.file ?? 'application.sqlite';
  if (state?.dataDirectory) info.dataDirectory = state.dataDirectory;
  if (!info.dataDirectory && profile?.profileHash) {
    info.dataDirectory = path.join(deployRoot, 'deployment-application-data', profile.profileHash);
  }
  if (info.dataDirectory) {
    const candidate = path.join(info.dataDirectory, databaseFile);
    if (fs.existsSync(candidate)) info.dbPath = candidate;
    else if (fs.existsSync(info.dataDirectory)) {
      const found = fs.readdirSync(info.dataDirectory).find(name => name.endsWith('.sqlite'));
      if (found) info.dbPath = path.join(info.dataDirectory, found);
    }
  }
  recorder.record('aisep_app_located', {baseUrl: info.baseUrl, dataDirectory: info.dataDirectory, dbPath: info.dbPath,
    hasProfile: Boolean(info.profile), operations: profile?.contract?.http?.operations?.length ?? 0,
    transportRoutes: profile?.contract?.http?.transportRoutes?.length ?? 0});
  return info;
}
