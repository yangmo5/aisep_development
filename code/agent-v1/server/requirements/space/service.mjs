import {relocateExclusiveBound} from './hci/exclusive-guard-repair.mjs';
// space/service.mjs — 需求空间服务视图与动作（CONTRACT §11）。
//
// 职责边界：
// * `readSpaceView` 是前端唯一数据源：自包含纯 JSON、确定性、无副作用（只读 space.json /
//   events.jsonl），不写文件、不改空间。视图里的每个可跳转目标都带稳定 id 与 label。
// * `performSpaceAction` 是唯一写入口：所有写动作走 space-store 的 revision CAS 事务；
//   决策事件是事实来源，同时把 `hole.status`/`hole.resolution`/`deferredToStageId`
//   写回空间（materialize 依赖它枚举固定值）。
// * 计算（候选/闭包/稳定性/Ready）是 service 内部的纯函数调用；只为性能做进程内缓存，
//   缓存 key 含 spaceHash（decisions 参与，evidence/artifacts/events 不参与），绝不持久化
//   伪证据。
import fs from 'node:fs';
import path from 'node:path';

import {canonicalHash} from '../identity.mjs';
import {writeJsonAtomic} from '../../store.mjs';
import {checkCanonicalNarrative, isCanonicalEnglish, normalizeNarrativeGate, partitionCanonicalNarrativeDiagnostics, requiresCanonicalNarrative} from './drafting/draft-language.mjs';
import {saveDraftTranslations} from './hci/dsl-translations.mjs';
import {executeQuery} from '../query-executor.mjs';
import {buildCandidates, completeAssignment, isHoleActive, legalHoleValues} from './materialize.mjs';
import {deriveObligationClosure} from './closure.mjs';
import {spaceIdentity} from './schema.mjs';
import {
  createSpaceRecord,
  mutateSpaceRecord,
  readSpaceRecord,
  spaceDir,
} from './space-store.mjs';
import {buildSalesSpaceTemplate} from './templates/sales-space.mjs';
import {candidateSpecIdentity, runTrajectory} from './projectors.mjs';
import {checkStageStability, summarizeStability} from './stability.mjs';
import {explainHole, mapAnswer} from './drafting/ai-notes.mjs';
import {routeFeedback, validateFeedbackProposal} from './drafting/feedback-router.mjs';
import {compileDraft} from './drafting/draft-compiler.mjs';
import {validateCompiledSpace} from './drafting/draft-gate.mjs';
import {buildDeliveryBundle} from './delivery.mjs';
import {PROMPT_VERSION as DRAFT_PROMPT_VERSION} from './drafting/draft-prompt.mjs';
import {runDrafting} from './drafting/draft-runner.mjs';
import {validateDraft} from './drafting/draft-schema.mjs';
import {trustedSourceMap} from './hci/conversation-sources.mjs';
import {
  STABILITY_EVIDENCE_SCHEMA,
  VALIDATION_EVIDENCE_SCHEMA,
  analyzeReopen,
  buildStageContract,
  checkReady,
  currentDecision,
  deferredToStageId,
  effectiveHoleDecision,
  effectiveHoleStatus,
  emitStageArtifact,
  findValidationEvidence,
  holeById,
  obligationStatus,
  observerById,
  orderedStages,
  resolvedValue,
  stageById,
  targetLabelFor,
} from './stage.mjs';
import {runSystemValidation} from './evidence.mjs';
import {latestBaseline, readGovernance, workingIdentity} from './hci/governance.mjs';
import {assertFeedbackRoute, checkFeedbackCandidate, feedbackCandidateProof, readFeedbackProof, resolveFeedbackScope,
  saveFeedbackProof, verifyFeedbackCandidate} from './hci/feedback-scope.mjs';

export const SPACE_VIEW_SCHEMA = 'aisep-rdl-space-view/1';
export const SPACE_ACTION_SCHEMA = 'aisep-rdl-space-action/1';
export const SPACE_VIEW_ERROR_SCHEMA = 'aisep-rdl-space-view-error/1';
export const SPACE_TEMPLATE_ID = 'sales-space';

export const SPACE_ACTIONS = Object.freeze([
  'initialize', 'select', 'confirm', 'defer', 'retract', 'replace', 'probe',
  'check-stage', 'emit-stage', 'record-evidence', 'change-presentation', 'reset',
  'draft-space', 'install-draft', 'ai-assist',
  'review-source', 'feedback', 'apply-feedback', 'export-delivery',
  'prototype-execute', 'advance', 'accept-baseline', 'update-interpretation',
  'repair-readback', 'apply-repair',
]);
export const SPACE_EVENT_KINDS = Object.freeze([
  'space_probe', 'space_selection', 'space_decision',
  'space_stage_checked', 'space_evidence_recorded', 'space_stage_emitted',
  'space_presentation_changed', 'space_reset',
  'space_draft_installed', 'space_ai_assist',
  'space_source_reviewed', 'space_feedback_applied', 'space_delivery_exported',
  'space_prototype_trial', 'space_baseline_accepted', 'space_interpretation_updated',
  'space_structural_repair_applied', 'space_feedback_previewed',
]);
export const MAX_ARTIFACTS = 50;
export const MAX_VIEW_CANDIDATES = 256;

const TEMPLATES = Object.freeze([{
  id: SPACE_TEMPLATE_ID,
  title: '销售接单与履约：需求空间',
  description: '缺货仍可接单、订单历史可回看、角色权限待决的贯穿演示空间（DESIGN §11）；其中“库存非负”仅为 v2 demo 假设，不是现行业务政策（v5 FD-03 已修正），v4.1 语义见 templates/sales-space.mjs 的 opt-in seed（未接入 initialize）。',
}]);

const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => structuredClone(value);
const unique = list => [...new Set(list)];

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// 进程内缓存（不持久化任何结论；key 含 spaceHash / revision）。
// ---------------------------------------------------------------------------
const COMPUTATION_CACHE_LIMIT = 4;
const VIEW_CACHE_LIMIT = 8;
const computationCache = new Map();
const viewCache = new Map();

function prunePrefix(map, prefix, limit) {
  const keys = [...map.keys()].filter(key => key.startsWith(prefix));
  while (keys.length > limit) {
    const oldest = keys.shift();
    map.delete(oldest);
  }
}

function cacheKeyFor(projectDir) {
  return `${projectDir}::`;
}

// ---------------------------------------------------------------------------
// 候选 + 义务闭包（每个 spaceHash 只物化一次）。
// ---------------------------------------------------------------------------
function getComputation(projectDir, space) {
  const identity = spaceIdentity(space);
  const prefix = cacheKeyFor(projectDir);
  const key = `${prefix}${identity.spaceHash}`;
  const cached = computationCache.get(key);
  if (cached) {
    cached.lastUsedAt = Date.now();
    return cached;
  }
  const startedAt = Date.now();
  let candidates;
  let closure;
  try {
    const maxCandidates = space?.universe?.maxCandidates ?? 4096;
    candidates = buildCandidates(space, {maxCandidates, maxMaterializations: maxCandidates});
    closure = deriveObligationClosure(space, candidates);
  } catch (error) {
    if (error && typeof error.code === 'string') throw error;
    throw fail('SPACE_INTERNAL', `Candidate/closure computation failed: ${String(error?.message ?? error)}`);
  }
  const computation = {
    identity,
    candidates,
    closure,
    revision: space?.revision ?? null,
    wallMs: Date.now() - startedAt,
    lastUsedAt: Date.now(),
  };
  prunePrefix(computationCache, prefix, COMPUTATION_CACHE_LIMIT);
  computationCache.set(key, computation);
  return computation;
}

function stageComputations(projectDir, space, computation) {
  const identity = computation.identity;
  const prefix = cacheKeyFor(projectDir);
  const out = new Map();
  for (const stage of orderedStages(space)) {
    const contract = buildStageContract(space, stage.id, computation.closure);
    const stability = checkStageStability({
      space,
      candidates: computation.candidates,
      stageContract: contract,
      universeHash: identity.universeHash,
    });
    const readiness = checkReady({
      space,
      stageContract: contract,
      closure: computation.closure,
      stability,
      evidence: space.evidence,
      candidates: computation.candidates,
      identity,
    });
    const artifacts = (space.artifacts ?? []).filter(artifact => artifact?.stageId === stage.id);
    out.set(stage.id, {
      stage,
      contract,
      stability,
      readiness,
      artifact: artifacts.length ? artifacts[artifacts.length - 1] : null,
      artifacts,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// View helpers.
// ---------------------------------------------------------------------------
function sourceIndex(space) {
  return new Map((space.sources ?? []).map(source => [source.id, source]));
}

function expandBasis(space, basis) {
  const index = sourceIndex(space);
  const out = [];
  for (const entry of basis ?? []) {
    if (typeof entry === 'string') {
      const source = index.get(entry);
      out.push(source
        ? {id: source.id, kind: source.kind, text: source.text, clauseIds: [...(source.clauseIds ?? [])]}
        : {id: entry, kind: 'unknown', text: '', clauseIds: []});
      continue;
    }
    if (entry && typeof entry === 'object' && typeof entry.id === 'string') out.push(clone(entry));
  }
  return out;
}

function legalValues(hole) {
  return legalHoleValues(hole);
}

function sameJson(left, right) {
  try {
    return canonicalHash(left) === canonicalHash(right);
  } catch {
    return left === right;
  }
}

function lastEventOfKind(events, kind, predicate = null) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.kind !== kind) continue;
    if (predicate && !predicate(event)) continue;
    return event;
  }
  return null;
}

function selectionFor(events, holeId) {
  const event = lastEventOfKind(events, 'space_selection', entry => entry.holeId === holeId);
  if (!event) return null;
  return {
    value: event.value ?? null,
    eventId: event.id ?? null,
    recordedAt: event.recordedAt ?? event.at ?? null,
  };
}

function lastProbeFor(events) {
  const event = lastEventOfKind(events, 'space_probe');
  if (!event?.probe) return null;
  return {
    ...event.probe,
    recordedEventId: event.probe.recordedEventId ?? event.id ?? null,
  };
}

function resolutionFor(space, hole) {
  const decision = currentDecision(space, hole);
  if (!decision) return null;
  return {
    value: decision.value,
    decisionId: decision.id,
    recordedAt: decision.recordedAt ?? null,
  };
}

function effectiveStatusFor(space, hole) {
  const declared = hole?.status ?? 'undecided';
  if (declared === 'resolved') {
    // Keep the declared state authoritative only when a valid decision backs it.
    return currentDecision(space, hole) ? 'resolved' : effectiveHoleStatus(space, hole.id);
  }
  if (declared === 'deferred') return effectiveHoleStatus(space, hole.id) === 'deferred' ? 'deferred' : declared;
  return declared;
}

function obligationTargetLabel(space, obligation) {
  return targetLabelFor(space, obligation);
}

function candidateSummaries(candidates) {
  return (candidates.candidates ?? []).slice(0, MAX_VIEW_CANDIDATES).map(candidate => ({
    id: candidate.id,
    key: candidate.key ?? null,
    assignment: clone(candidate.assignment ?? {}),
    valid: candidate.valid !== false,
    modelHash: candidate.modelHash ?? null,
    diagnostics: clone(candidate.diagnostics ?? []),
  }));
}

function satisfiabilityRecovery(status, reason, invalidCount) {
  if (status === 'unsat') return [{kind: 'resolve-conflict', label: "Inspect conflicting candidate diagnostics, resolve the conflicting sources with the business owner, then confirm again."}];
  if (status === 'unknown') return [{kind: 'adjust-budget', label: "Adjust the candidate-enumeration budget (universe.maxCandidates) and retry."}];
  if (status === 'sat' && invalidCount > 0) return [{kind: 'inspect-diagnostics', label: "Some candidates failed type or execution validation. Inspect their diagnostics."}];
  return [];
}

function stageStatusOf(artifact, readiness) {
  if (artifact) return 'emitted';
  return readiness?.ready ? 'ready' : 'blocked';
}

function summarizeEvidence(entry) {
  if (entry?.schema === STABILITY_EVIDENCE_SCHEMA) {
    return {
      id: entry.id,
      schema: entry.schema,
      stageId: entry.stageId ?? null,
      status: entry.status ?? null,
      method: entry.method ?? null,
      observerIds: [...(entry.observerIds ?? [])],
      candidateCount: entry.candidateCount ?? null,
      validCandidateCount: entry.validCandidateCount ?? null,
      projectionHash: entry.projectionHash ?? null,
      universeHash: entry.universeHash ?? null,
      recordedAt: entry.recordedAt ?? null,
      revision: entry.revision ?? null,
      inheritedFrom: entry.inheritedFrom ?? null,
    };
  }
  if (entry?.schema === VALIDATION_EVIDENCE_SCHEMA) {
    return {
      id: entry.id,
      schema: entry.schema,
      stageId: entry.stageId ?? null,
      status: entry.ok === false ? 'failed' : 'passed',
      method: entry.method ?? null,
      observerIds: [...(entry.observerIds ?? [])],
      candidateId: entry.candidateId ?? null,
      modelHash: entry.modelHash ?? null,
      universeHash: entry.universeHash ?? null,
      checks: (entry.checks ?? []).map(check => ({
        id: check.id,
        label: check.label ?? check.id,
        ok: check.ok === true,
        method: check.method ?? null,
        scope: check.scope ?? null,
      })),
      recordedAt: entry.recordedAt ?? null,
      revision: entry.revision ?? null,
      inheritedFrom: entry.inheritedFrom ?? null,
    };
  }
  return {
    id: entry?.id ?? null,
    schema: entry?.schema ?? null,
    stageId: entry?.stageId ?? null,
    status: entry?.status ?? null,
    method: entry?.method ?? null,
    observerIds: [...(entry?.observerIds ?? [])],
    recordedAt: entry?.recordedAt ?? null,
    inheritedFrom: entry?.inheritedFrom ?? null,
  };
}

function summarizeArtifact(artifact) {
  return {
    ...clone(artifact),
    id: artifact.id,
    stageId: artifact.stageId,
    status: artifact.status,
    emittedAt: artifact.emittedAt,
    residualHoleIds: [...(artifact.residualHoleIds ?? [])],
    residualObligationIds: [...(artifact.residualObligationIds ?? [])],
    evidenceIds: [...(artifact.evidenceIds ?? [])],
    hashes: {
      spaceHash: artifact.spaceHash ?? null,
      sourceSetHash: artifact.sourceSetHash ?? null,
      scopeHash: artifact.scopeHash ?? null,
      universeHash: artifact.universeHash ?? null,
      knowledgeHash: artifact.knowledgeHash ?? null,
      stageContractHash: artifact.stageContractHash ?? null,
      projectionHash: artifact.projectionHash ?? null,
    },
  };
}

function obligationByIdMap(computation) {
  const map = new Map();
  for (const obligation of computation.closure?.obligations ?? []) map.set(obligation.id, obligation);
  return map;
}

// ---------------------------------------------------------------------------
// View assembly.
// ---------------------------------------------------------------------------
/**
 * AI 配置（LLM-CONTRACT §7）：供视图与无空间 GET 响应共用；不包含 API key。
 * 只由 route 注入的 selection 与 modelClient 计算，不发任何请求。
 */
export function spaceAiConfig({modelClient = null, selection = {}} = {}) {
  const normalizedSelection = selection && typeof selection === 'object' && !Array.isArray(selection) ? selection : {};
  const defaultSelection = modelClient && typeof modelClient === 'object' && modelClient.defaultSelection && typeof modelClient.defaultSelection === 'object'
    ? modelClient.defaultSelection
    : {};
  const configured = Boolean(modelClient && typeof modelClient.chat === 'function');
  const model = typeof normalizedSelection.model === 'string' && normalizedSelection.model
    ? normalizedSelection.model
    : typeof defaultSelection.model === 'string' && defaultSelection.model
      ? defaultSelection.model
      : typeof modelClient?.model === 'string' && modelClient.model ? modelClient.model : null;
  const provider = typeof normalizedSelection.provider === 'string' && normalizedSelection.provider
    ? normalizedSelection.provider
    : typeof defaultSelection.provider === 'string' && defaultSelection.provider
      ? defaultSelection.provider
      : typeof modelClient?.provider === 'string' && modelClient.provider ? modelClient.provider : null;
  return {configured, model, provider, draftPromptVersion: DRAFT_PROMPT_VERSION};
}

function buildView(projectDir, record, {stageId = null, ai = null} = {}) {
  const startedAt = Date.now();
  const {space, revision} = record;
  const computation = getComputation(projectDir, space);
  const stages = stageComputations(projectDir, space, computation);
  // Views read the mirrored event ledger inside space.json: it is written atomically with
  // the space itself, so a view never depends on partially written append-only files.
  // Events before the latest space_reset belong to the previous space generation.
  const allEvents = space.events ?? [];
  let generationStart = 0;
  for (let index = allEvents.length - 1; index >= 0; index -= 1) {
    if (allEvents[index]?.kind === 'space_reset') {
      generationStart = index;
      break;
    }
  }
  const events = allEvents.slice(generationStart);
  const obligations = computation.closure?.obligations ?? [];
  const obligationMap = obligationByIdMap(computation);
  const holeList = space.holes ?? [];
  const targetStageOfHole = new Map(holeList.map(hole => [hole.id, stageById(space, hole.targetStageId)]));

  const stageViews = [];
  for (const info of stages.values()) {
    stageViews.push({
      id: info.stage.id,
      title: info.stage.title ?? info.stage.id,
      order: info.stage.order ?? 0,
      deliveryTask: info.stage.deliveryTask ?? '',
      status: stageStatusOf(info.artifact, info.readiness),
      readiness: info.readiness,
      stability: summarizeStability(info.stability),
      artifact: info.artifact ? summarizeArtifact(info.artifact) : null,
      contract: {
        observerIds: [...(info.contract.observerIds ?? [])],
        obligationIds: [...(info.contract.obligationIds ?? [])],
        requiredStageIds: [...(info.contract.requiredStageIds ?? [])],
        evidencePolicy: info.contract.evidencePolicy ?? '',
        contractHash: info.contract.contractHash ?? null,
        decisionAuthorityRole: info.contract.decisionAuthorityRole ?? null,
      },
    });
  }
  const stageViewMap = new Map(stageViews.map(view => [view.id, view]));

  // Obligation coverage/status (uses the stability report of the obligation's target stage).
  const obligationViews = obligations.map(obligation => {
    const info = stages.get(obligation.targetStageId) ?? null;
    const stageReport = info?.stability ?? null;
    const stageMap = new Map();
    for (const [id, entry] of stages) stageMap.set(id, entry);
    let coverage;
    if (obligation.kind === 'observation' || obligation.kind === 'behavior') {
      // The observation's stability lives in the stage that consumes it, not necessarily
      // the obligation's targetStageId (seed obligations usually match, but be tolerant).
      const consumer = stageViews.find(view => {
        const report = stages.get(view.id)?.stability;
        return (report?.observerReports ?? []).some(entry => entry.observerId === obligation.targetId);
      });
      const report = consumer ? stages.get(consumer.id)?.stability : stageReport;
      coverage = obligationStatus(space, obligation, computation.closure, report);
    } else {
      coverage = obligationStatus(space, obligation, computation.closure, null);
    }
    const active = obligation.conditional ? (obligation.activeInCandidateIds ?? []).length > 0 : true;
    return {
      id: obligation.id,
      kind: obligation.kind,
      targetId: obligation.targetId,
      discharge: obligation.discharge ?? null,
      targetStageId: obligation.targetStageId ?? null,
      source: obligation.source ?? 'seed',
      conditional: obligation.conditional === true,
      active,
      status: coverage.status,
      activeInCandidateIds: [...(obligation.activeInCandidateIds ?? [])],
      inactiveInCandidateIds: [...(obligation.inactiveInCandidateIds ?? [])],
      basis: expandBasis(space, obligation.basis),
      derivation: obligation.derivation ? clone(obligation.derivation) : null,
      coverage: {ok: coverage.ok, code: coverage.code, message: coverage.message},
      targetLabel: obligationTargetLabel(space, obligation),
      requiresCapabilityIds: [...(obligation.requiresCapabilityIds ?? obligation.requiredCapabilityIds ?? [])],
      deactivatedByApplicability: obligation.deactivatedByApplicability === true,
    };
  });

  const holeViews = holeList.map(hole => {
    const status = effectiveStatusFor(space, hole);
    const targetStage = targetStageOfHole.get(hole.id) ?? null;
    const blockingStageIds = [];
    for (const stageView of stageViews) {
      const info = stages.get(stageView.id);
      const blockedByHole = (info?.readiness?.blockers ?? []).some(blocker => blocker?.action?.targetId === hole.id);
      const stageObligation = (info?.stage?.mandatoryObligationIds ?? []).some(obligationId => {
        const obligation = obligationMap.get(obligationId);
        return obligation?.targetId === hole.id;
      });
      if (blockedByHole || (stageObligation && !info.readiness.ready)) blockingStageIds.push(stageView.id);
    }
    const laterStages = orderedStages(space).filter(stage => !targetStage || (stage.order ?? 0) > (targetStage.order ?? 0));
    const deferReasons = [];
    if (status === 'resolved') deferReasons.push("The hole is resolved and needs no deferral.");
    if (!targetStage && (space.stageContracts ?? []).length) deferReasons.push("The hole has no target stage.");
    const currentOrEarlier = orderedStages(space).filter(stage => !targetStage || (stage.order ?? 0) <= (targetStage.order ?? 0));
    for (const stage of currentOrEarlier) {
      for (const obligationId of stage.mandatoryObligationIds ?? []) {
        const obligation = obligationMap.get(obligationId);
        if (obligation?.targetId !== hole.id) continue;
        if (!(stage.deferrableObligationIds ?? []).includes(obligationId)) {
          deferReasons.push(`Stage ${stage.id} has a required obligation ${obligationId} that cannot be deferred.`);
        }
      }
    }
    const allowed = deferReasons.length === 0 && laterStages.length > 0;
    const domain = hole.kind === 'fragment'
      ? (hole.alternatives ?? []).map(alternative => ({
        value: alternative.id,
        label: alternative.label,
        consequence: alternative.consequence,
        fragmentId: alternative.fragmentId ?? null,
      }))
      : clone(hole.domain ?? []);
    return {
      id: hole.id,
      kind: hole.kind,
      status,
      declaredStatus: hole.status,
      title: hole.title,
      question: hole.question,
      ...(hole.kind === 'fragment' ? {nonterminal: hole.nonterminal} : {}),
      ...(hole.kind === 'value' ? {valueType: hole.valueType} : {}),
      domain,
      basis: expandBasis(space, hole.basis),
      affects: [...(hole.affects ?? [])],
      targetStageId: hole.targetStageId ?? null,
      targetStageLabel: targetStage?.title ?? null,
      decisionRole: hole.decisionRole ?? null,
      note: hole.note ?? null,
      active: holeActiveForSpace(space, hole),
      activeWhen: hole.activeWhen ? clone(hole.activeWhen) : null,
      blockingStageIds,
      deferral: {
        allowed,
        targetStageIds: allowed ? laterStages.map(stage => stage.id) : [],
        reason: allowed
          ? "May be deferred to a later stage."
          : deferReasons[0] ?? "No later stage can receive this obligation.",
      },
      selection: selectionFor(events, hole.id),
      resolution: resolutionFor(space, hole),
      deferredToStageId: hole.status === 'deferred' ? deferredToStageId(space, hole) : null,
    };
  });

  const observerViews = (space.observers ?? []).map(observer => {
    const projection = observer.projection ?? {};
    let projectionSummary = null;
    if (observer.kind === 'interface-shape') {
      projectionSummary = {
        actions: (projection.actions ?? []).length,
        queries: (projection.queries ?? []).length,
        fields: (projection.fields ?? []).length,
        includeRoles: projection.includeRoles !== false,
        includeFieldTypes: projection.includeFieldTypes !== false,
      };
    } else if (observer.kind === 'trajectory') {
      projectionSummary = {
        trajectoryId: projection.trajectoryId ?? null,
        queryIds: [...(projection.queryIds ?? [])],
        observes: (projection.observes ?? []).length,
      };
    } else if (observer.kind === 'system-validation') {
      projectionSummary = {
        trajectoryId: projection.trajectoryId ?? null,
        checks: [...(projection.checks ?? [])],
      };
    }
    return {
      id: observer.id,
      kind: observer.kind,
      title: observer.title ?? observer.id,
      includeIn: [...(observer.includeIn ?? [])],
      conditional: observer.conditional ? clone(observer.conditional) : null,
      projectionSummary,
    };
  });

  const nextQuestions = holeViews
    .filter(hole => (hole.status === 'undecided' || hole.status === 'deferred') && hole.active)
    .map(hole => {
      const priority = Math.max(0, Math.min(100,
        20
        + hole.blockingStageIds.length * 25
        + (hole.affects?.length ?? 0) * 5
        + (hole.kind === 'applicability' ? 10 : 0)
        + (hole.domain.length <= 2 ? 5 : 0),
      ));
      const reasons = [];
      if (hole.blockingStageIds.length) reasons.push(`Blocking stages: ${hole.blockingStageIds.join(', ')}`);
      if (hole.affects?.length) reasons.push(`Affected observers: ${hole.affects.join(', ')}`);
      if (hole.selection) reasons.push("The exploratory choice is recorded and awaits formal confirmation.");
      return {
        holeId: hole.id,
        title: hole.title,
        priority,
        reasons,
        blockingStageIds: [...hole.blockingStageIds],
        optionCount: hole.domain.length,
      };
    })
    .sort((left, right) => right.priority - left.priority || compareUnits(left.holeId, right.holeId));

  const counts = {holes: {fragment: 0, value: 0, applicability: 0, resolved: 0, undecided: 0, deferred: 0}, obligations: {total: obligations.length, active: 0, covered: 0, blocked: 0, conditional: 0, deactivated: 0}, stages: {ready: 0, blocked: 0, emitted: 0}};
  for (const hole of holeViews) {
    counts.holes[hole.kind] = (counts.holes[hole.kind] ?? 0) + 1;
    if (['resolved', 'undecided', 'deferred'].includes(hole.status)) counts.holes[hole.status] += 1;
  }
  for (const obligation of obligationViews) {
    if (obligation.conditional) counts.obligations.conditional += 1;
    if (obligation.status === 'deactivated') counts.obligations.deactivated += 1;
    if (obligation.active) counts.obligations.active += 1;
    if (obligation.status === 'covered') counts.obligations.covered += 1;
    if (obligation.status === 'open') counts.obligations.blocked += 1;
  }
  for (const stage of stageViews) {
    if (stage.status === 'emitted') counts.stages.emitted += 1;
    else if (stage.status === 'ready') counts.stages.ready += 1;
    else counts.stages.blocked += 1;
  }
  // P0-1：来源义务台账计数（旧空间无 sourceLedger 时为 0）。
  const ledgerView = (() => {
    const ledger = space.sourceLedger;
    if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) {
      return {
        present: false,
        schema: null,
        inputTextHash: null,
        clauses: [],
        obligations: [],
        coverage: {totalClauses: 0, coveredClauses: 0, uncoveredClauseIds: []},
        coverageHash: null,
      };
    }
    const clauses = Array.isArray(ledger.clauses) ? clone(ledger.clauses) : [];
    const sourceObligations = Array.isArray(ledger.obligations) ? clone(ledger.obligations) : [];
    const coverage = ledger.coverage && typeof ledger.coverage === 'object' ? clone(ledger.coverage) : null;
    return {
      present: true,
      schema: typeof ledger.schema === 'string' ? ledger.schema : 'aisep-rdl-source-ledger/1',
      inputTextHash: ledger.inputTextHash ?? null,
      clauses,
      obligations: sourceObligations.map(obligation => ({
        ...obligation,
        status: obligation.status ?? 'pending_review',
        reviewedAt: obligation.reviewedAt ?? null,
        reviewer: obligation.reviewer ?? null,
      })),
      coverage: coverage ?? {
        totalClauses: clauses.length,
        coveredClauses: clauses.filter(clause => (clause.sourceIds ?? []).length > 0).length,
        uncoveredClauseIds: clauses.filter(clause => (clause.sourceIds ?? []).length === 0).map(clause => clause.id),
      },
      coverageHash: ledger.coverageHash ?? null,
    };
  })();
  const sourceObligations = ledgerView.obligations;
  counts.sourceObligations = {
    total: sourceObligations.length,
    confirmed: sourceObligations.filter(obligation => obligation.status === 'confirmed').length,
    pending: sourceObligations.filter(obligation => obligation.status !== 'confirmed' && obligation.status !== 'deferred').length,
    deferred: sourceObligations.filter(obligation => obligation.status === 'deferred').length,
    uncoveredClauses: (ledgerView.coverage?.uncoveredClauseIds ?? []).length,
  };

  const unresolvedActiveHoles = holeViews.filter(hole => hole.active && hole.status !== 'resolved' && hole.status !== 'out_of_scope');
  const checklist = space.finalDeliveryChecklist ?? {};
  const outstandingObligationIds = obligations
    .filter(obligation => {
      const view = obligationViews.find(entry => entry.id === obligation.id);
      return view && view.status !== 'covered' && view.status !== 'deactivated';
    })
    .map(obligation => obligation.id);
  const finalDeliveryChecklist = {
    requiredStageIds: [...(checklist.requiredStageIds ?? stageViews.map(stage => stage.id))],
    unconditionalObligationIds: [...(checklist.unconditionalObligationIds ?? obligations.map(obligation => obligation.id))],
    conditionalObligationIds: [...(checklist.conditionalObligationIds ?? obligations.filter(obligation => obligation.conditional).map(obligation => obligation.id))],
    outstandingHoleIds: unresolvedActiveHoles.map(hole => hole.id),
    outstandingObligationIds,
    coveragePolicy: checklist.coveragePolicy ?? '',
  };

  const uniqueCandidate = computation.candidates.validCandidateIds?.length === 1
    ? (computation.candidates.candidates ?? []).find(candidate => candidate.id === computation.candidates.validCandidateIds[0]) ?? null
    : null;
  const stabilityByStage = {};
  for (const [id, info] of stages) stabilityByStage[id] = info.stability;
  const reopenPlan = deriveReopenPlan(space, stages, {
    universeHash: computation.identity.universeHash,
    modelHash: uniqueCandidate?.modelHash ?? null,
  }, stabilityByStage);

  const resource = {actions: 0, queries: 0, projectedObservers: 0};
  for (const info of stages.values()) {
    resource.actions += info.stability?.resource?.actionExecutions ?? 0;
    resource.queries += info.stability?.resource?.queryExecutions ?? 0;
    resource.projectedObservers += (info.stability?.observerReports ?? []).length;
  }
  const invalidCandidates = computation.candidates.invalidCandidates ?? [];
  const cost = {
    wallMs: Math.max(Date.now() - startedAt, 0),
    candidatesMaterialized: computation.candidates.counts?.total ?? 0,
    actionExecutions: resource.actions,
    queryExecutions: resource.queries,
    validCandidates: computation.candidates.validCandidateIds?.length ?? 0,
    projectedObservers: resource.projectedObservers,
  };

  return {
    schema: SPACE_VIEW_SCHEMA,
    revision,
    spaceId: space.id ?? null,
    space: {
      title: space.title ?? '',
      scope: clone(space.scope ?? null),
      sources: clone(space.sources ?? []),
      presentation: clone(space.presentation ?? {}),
      updatedAt: space.updatedAt ?? null,
      kernel: clone(space.kernel ?? null),
    },
    satisfiability: {
      status: computation.candidates.status ?? 'unknown',
      reason: computation.candidates.reason ? clone(computation.candidates.reason) : null,
      candidateCount: computation.candidates.counts?.total ?? 0,
      validCandidateCount: computation.candidates.validCandidateIds?.length ?? 0,
      invalidCandidateCount: invalidCandidates.length,
      invalidCandidates: invalidCandidates.slice(0, 8).map(candidate => ({
        id: candidate.id,
        assignment: clone(candidate.assignment ?? {}),
        diagnostics: clone(candidate.diagnostics ?? []),
      })),
      universeHash: computation.candidates.universeHash ?? computation.identity.universeHash,
      recovery: satisfiabilityRecovery(computation.candidates.status, computation.candidates.reason, invalidCandidates.length),
    },
    counts,
    stages: stageViews.map(stage => {
      // `stageId` focus is used by the UI for next-question priority ordering only.
      void stageId;
      return stage;
    }),
    holes: holeViews,
    obligations: obligationViews,
    observers: observerViews,
    sourceLedger: ledgerView,
    nextQuestions,
    finalDeliveryChecklist,
    candidates: candidateSummaries(computation.candidates),
    decisions: (space.decisions ?? []).map(decision => clone(decision)),
    evidence: (space.evidence ?? []).map(summarizeEvidence),
    artifacts: (space.artifacts ?? []).map(summarizeArtifact),
    deliveries: events
      .filter(event => event?.kind === 'space_delivery_exported')
      .slice(-MAX_DELIVERIES)
      .map(event => ({
        file: event.file ?? null,
        downloadName: event.downloadName ?? null,
        createdAt: event.recordedAt ?? null,
        artifact: event.artifactId ?? null,
        stageId: event.stageId ?? null,
        checks: event.checks ? clone(event.checks) : null,
        hash: event.hash ?? null,
        specHash: event.specHash ?? null,
      })),
    reopenPlan,
    lastProbe: lastProbeFor(events),
    ai: ai ?? spaceAiConfig(),
    cost,
    limits: {
      maxCandidates: space?.universe?.maxCandidates ?? 4096,
      candidateBudgetExceeded: computation.candidates.status === 'unknown'
        && computation.candidates.reason?.code === 'CANDIDATE_BUDGET_EXCEEDED',
      maxCandidatesInView: MAX_VIEW_CANDIDATES,
      maxArtifacts: MAX_ARTIFACTS,
    },
  };
}

function holeActiveForSpace(space, hole) {
  if (!hole.activeWhen) return true;
  const reference = holeById(space, hole.activeWhen.holeId);
  const value = reference ? resolvedValue(space, reference) : undefined;
  if (value === undefined) return true; // potentially active until proven otherwise
  return sameJson(value, hole.activeWhen.equals);
}

function deriveReopenPlan(space, stages, identity, stabilityByStage) {
  const decisions = space.decisions ?? [];
  let trigger = null;
  let triggerIndex = -1;
  for (let index = decisions.length - 1; index >= 0; index -= 1) {
    const decision = decisions[index];
    if (['retract', 'replace', 'scopeChange'].includes(decision.op)) {
      trigger = decision;
      triggerIndex = index;
      break;
    }
  }
  // P0-3：apply-feedback 产生的 decision/defer 也要能推导出 reopenPlan。
  const feedbackEvent = [...(space.events ?? [])].reverse().find(event => event?.kind === 'space_feedback_applied' && typeof event.decisionId === 'string');
  if (feedbackEvent) {
    const index = decisions.findIndex(decision => decision?.id === feedbackEvent.decisionId);
    if (index > triggerIndex) {
      trigger = decisions[index];
      triggerIndex = index;
    }
  }
  if (!trigger) return null;
  try {
    return analyzeReopen({
      space,
      change: {
        kind: trigger.op === 'scopeChange'
          ? 'scopeChange'
          : (['confirm', 'replace'].includes(trigger.op) ? 'decision' : (trigger.op === 'defer' ? 'defer' : trigger.op)),
        holeId: trigger.holeId ?? null,
        decisionId: trigger.id,
      },
      artifactsBefore: space.artifacts ?? [],
      evidenceBefore: space.evidence ?? [],
      identity,
      stabilityByStage,
    });
  } catch (error) {
    return {
      schema: 'aisep-rdl-reopen-plan/1',
      trigger: {kind: trigger.op, holeId: trigger.holeId ?? null, decisionId: trigger.id},
      error: {code: error?.code ?? 'REOPEN_PLAN_FAILED', message: String(error?.message ?? error)},
      reopenedStageIds: [],
      preservedStageIds: [...stages.keys()],
      invalidatedArtifactIds: [],
      invalidatedEvidenceIds: [],
      preservedEvidenceIds: [],
      inheritedEvidenceIds: [],
      reopenedObligationIds: [],
      residualObligationIds: [],
      affectedHoleIds: [],
      notes: [],
    };
  }
}

// ---------------------------------------------------------------------------
// Public read API.
// ---------------------------------------------------------------------------
export function listSpaceTemplates() {
  return TEMPLATES.map(template => ({...template}));
}

export function readSpaceView(projectDir, {stageId = null, selection = {}, modelClient = null} = {}) {
  let record;
  try {
    record = readSpaceRecord(projectDir);
  } catch (error) {
    return {schema: SPACE_VIEW_ERROR_SCHEMA, error: {code: error?.code ?? 'SPACE_READ_FAILED', message: String(error?.message ?? error)}};
  }
  if (!record) return null;
  const ai = spaceAiConfig({modelClient, selection});
  const aiKey = `${ai.configured ? 1 : 0}:${ai.provider ?? ''}:${ai.model ?? ''}`;
  const key = `${projectDir}::${record.revision}::${stageId ?? ''}::${aiKey}`;
  const cached = viewCache.get(key);
  if (cached) return clone(cached);
  let view;
  try {
    view = buildView(projectDir, record, {stageId, ai});
  } catch (error) {
    return {
      schema: SPACE_VIEW_ERROR_SCHEMA,
      error: {
        code: error?.code ?? 'SPACE_INTERNAL',
        message: String(error?.message ?? error),
        ...(Array.isArray(error?.diagnostics) ? {diagnostics: clone(error.diagnostics)} : {}),
      },
    };
  }
  prunePrefix(viewCache, cacheKeyFor(projectDir), VIEW_CACHE_LIMIT);
  viewCache.set(key, view);
  return clone(view);
}

// ---------------------------------------------------------------------------
// Action helpers.
// ---------------------------------------------------------------------------
function resetViewCache(projectDir) {
  for (const key of [...viewCache.keys()]) if (key.startsWith(cacheKeyFor(projectDir))) viewCache.delete(key);
}

function pushSpaceEvent(space, event) {
  const revision = space.revision ?? 1;
  const id = event.id ?? `event.${revision + 1}.${(space.events ?? []).length + 1}`;
  const entry = {id, kind: event.kind, atRevision: event.atRevision ?? revision, recordedAt: event.recordedAt ?? nowIso(), ...event, id};
  space.events = [...(space.events ?? []), entry];
  return entry;
}

function buildAuthority(space, hole) {
  return {
    source: 'user',
    role: hole?.decisionRole ?? 'business_owner',
    scopeId: space.scope?.id ?? null,
  };
}

function requireHole(space, holeId) {
  if (typeof holeId !== 'string' || !holeId.length) throw fail('SPACE_ACTION_INVALID', 'This action requires a holeId');
  const hole = holeById(space, holeId);
  if (!hole) throw fail('SPACE_HOLE_UNKNOWN', `Hole ${holeId} is not declared by the space`, {holeId});
  return hole;
}

function requireStage(space, stageId) {
  if (typeof stageId !== 'string' || !stageId.length) throw fail('SPACE_ACTION_INVALID', 'This action requires a stageId');
  const stage = stageById(space, stageId);
  if (!stage) throw fail('SPACE_STAGE_UNKNOWN', `Stage ${stageId} is not declared by the space`, {stageId});
  return stage;
}

function validateHoleValue(hole, value) {
  const values = legalValues(hole);
  if (!values.some(candidate => sameJson(candidate, value))) {
    throw fail('SPACE_VALUE_INVALID', `Value ${String(value)} is outside the domain of ${hole.id}`, {holeId: hole.id, value});
  }
}

function sourceIdsFor(space, basis) {
  const known = new Set((space.sources ?? []).map(source => source.id));
  return (basis ?? []).filter(entry => typeof entry === 'string' && known.has(entry));
}

function noteOf(body) {
  return typeof body.note === 'string' ? body.note : '';
}

function expectedRevisionOf(body) {
  if (!Object.hasOwn(body, 'expectedRevision') || body.expectedRevision === undefined || body.expectedRevision === null) return null;
  if (!Number.isSafeInteger(body.expectedRevision)) throw fail('SPACE_ACTION_INVALID', 'expectedRevision must be a safe integer');
  return body.expectedRevision;
}

function writeTransaction(projectDir, body, mutator) {
  return mutateSpaceRecord(projectDir, {expectedRevision: expectedRevisionOf(body)}, space => mutator(space));
}

function decisionIdFor(space) {
  return `decision.${(space.decisions ?? []).length + 1}`;
}

function evidenceIdFor(space, stageId) {
  const count = (space.evidence ?? []).filter(entry => entry?.stageId === stageId).length;
  return `evidence.${stageId}.${count + 1}`;
}

function selectionValueFromSpace(space, holeId) {
  const event = lastEventOfKind(space.events ?? [], 'space_selection', entry => entry.holeId === holeId);
  return event ? {value: event.value, eventId: event.id ?? null, recordedAt: event.recordedAt ?? null} : null;
}

function syncHoleFromHistory(space, hole) {
  const effective = effectiveHoleDecision(space, hole.id);
  if (effective && ['confirm', 'replace'].includes(effective.op)) {
    hole.status = 'resolved';
    hole.resolution = {value: effective.value, decisionId: effective.id, recordedAt: effective.recordedAt ?? nowIso()};
    delete hole.deferredToStageId;
    return;
  }
  if (effective && effective.op === 'defer') {
    hole.status = 'deferred';
    delete hole.resolution;
    hole.deferredToStageId = effective.targetStageId;
    return;
  }
  hole.status = 'undecided';
  delete hole.resolution;
  delete hole.deferredToStageId;
}

// ---------------------------------------------------------------------------
// Actions (each returns `result`; the public wrapper appends the fresh view).
// ---------------------------------------------------------------------------
function actionInitialize(projectDir, body) {
  const templateId = body.templateId ?? SPACE_TEMPLATE_ID;
  if (templateId !== SPACE_TEMPLATE_ID) throw fail('SPACE_TEMPLATE_UNKNOWN', `Unknown space template ${String(templateId)}`, {templateId});
  const existing = readSpaceRecord(projectDir);
  if (existing) throw fail('SPACE_EXISTS', 'This project already has a requirement space');
  const template = buildSalesSpaceTemplate({now: nowIso()});
  const record = createSpaceRecord(projectDir, template, {now: nowIso()});
  resetViewCache(projectDir);
  return {
    action: 'initialize',
    templateId,
    spaceId: record.space.id,
    revision: record.revision,
    view: SPACE_VIEW_SCHEMA,
  };
}

function actionSelect(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const hole = requireHole(space, body.holeId);
  const status = effectiveStatusFor(space, hole);
  if (status === 'resolved') throw fail('HOLE_ALREADY_RESOLVED', `Hole ${hole.id} is already resolved; use replace to change it`, {holeId: hole.id});
  if (status === 'out_of_scope') throw fail('HOLE_OUT_OF_SCOPE', `Hole ${hole.id} is out of scope`, {holeId: hole.id});
  if (!Object.hasOwn(body, 'value')) throw fail('SPACE_ACTION_INVALID', 'select requires a value');
  validateHoleValue(hole, body.value);
  let event = null;
  writeTransaction(projectDir, body, mutable => {
    const mutableHole = requireHole(mutable, hole.id);
    event = pushSpaceEvent(mutable, {
      kind: 'space_selection',
      holeId: mutableHole.id,
      value: body.value,
      note: noteOf(body),
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  return {
    action: 'select',
    holeId: hole.id,
    value: body.value,
    selection: {value: body.value, eventId: event?.id ?? null, recordedAt: event?.recordedAt ?? null},
    note: "select records an explicit choice without changing the hole resolution state. Use confirm to establish a formal decision.",
  };
}

function actionConfirm(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const hole = requireHole(space, body.holeId);
  const status = effectiveStatusFor(space, hole);
  if (status === 'resolved') throw fail('HOLE_ALREADY_RESOLVED', `Hole ${hole.id} is already resolved; use replace to change it`, {holeId: hole.id});
  if (status === 'out_of_scope') throw fail('HOLE_OUT_OF_SCOPE', `Hole ${hole.id} is out of scope`, {holeId: hole.id});
  const selection = Object.hasOwn(body, 'value') ? null : selectionValueFromSpace(space, hole.id);
  const value = Object.hasOwn(body, 'value') ? body.value : selection?.value;
  if (value === undefined) throw fail('CONFIRM_VALUE_REQUIRED', `Hole ${hole.id} has no recorded selection; provide a value to confirm`, {holeId: hole.id});
  validateHoleValue(hole, value);
  let decision = null;
  writeTransaction(projectDir, body, mutable => {
    const mutableHole = requireHole(mutable, hole.id);
    const recordedAt = nowIso();
    decision = {
      id: decisionIdFor(mutable),
      op: 'confirm',
      holeId: mutableHole.id,
      value,
      authority: buildAuthority(mutable, mutableHole),
      basisSourceIds: sourceIdsFor(mutable, mutableHole.basis),
      note: noteOf(body),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), decision];
    syncHoleFromHistory(mutable, mutableHole);
    pushSpaceEvent(mutable, {
      kind: 'space_decision',
      op: 'confirm',
      decisionId: decision.id,
      holeId: mutableHole.id,
      value,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'confirm', decision: clone(decision ?? null), holeId: hole.id, value};
}

function actionReplace(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const hole = requireHole(space, body.holeId);
  const status = effectiveStatusFor(space, hole);
  if (status !== 'resolved') throw fail('HOLE_NOT_RESOLVED', `Hole ${hole.id} is not resolved; use confirm instead`, {holeId: hole.id});
  if (!Object.hasOwn(body, 'value')) throw fail('SPACE_ACTION_INVALID', 'replace requires a value');
  validateHoleValue(hole, body.value);
  if (sameJson(resolvedValue(space, hole), body.value)) {
    throw fail('SPACE_VALUE_UNCHANGED', `Hole ${hole.id} already has value ${String(body.value)}`, {holeId: hole.id});
  }
  let decision = null;
  writeTransaction(projectDir, body, mutable => {
    const mutableHole = requireHole(mutable, hole.id);
    const recordedAt = nowIso();
    decision = {
      id: decisionIdFor(mutable),
      op: 'replace',
      holeId: mutableHole.id,
      value: body.value,
      authority: buildAuthority(mutable, mutableHole),
      basisSourceIds: sourceIdsFor(mutable, mutableHole.basis),
      note: noteOf(body),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), decision];
    syncHoleFromHistory(mutable, mutableHole);
    pushSpaceEvent(mutable, {
      kind: 'space_decision',
      op: 'replace',
      decisionId: decision.id,
      holeId: mutableHole.id,
      value: body.value,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'replace', decision: clone(decision ?? null), holeId: hole.id, value: body.value};
}

function actionDefer(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const hole = requireHole(space, body.holeId);
  const status = effectiveStatusFor(space, hole);
  if (status === 'resolved') throw fail('HOLE_ALREADY_RESOLVED', `Hole ${hole.id} is already resolved`, {holeId: hole.id});
  const targetStage = requireStage(space, body.targetStageId);
  const currentStage = stageById(space, hole.targetStageId);
  if (currentStage && (targetStage.order ?? 0) <= (currentStage.order ?? 0)) {
    throw fail('DEFERRAL_NOT_ALLOWED', `Deferral target ${targetStage.id} must be later than ${currentStage.id}`, {holeId: hole.id, targetStageId: targetStage.id});
  }
  const computation = getComputation(projectDir, space);
  const obligationMap = obligationByIdMap(computation);
  const reasons = [];
  for (const stage of orderedStages(space)) {
    if (currentStage && (stage.order ?? 0) > (currentStage.order ?? 0)) continue;
    for (const obligationId of stage.mandatoryObligationIds ?? []) {
      const obligation = obligationMap.get(obligationId);
      if (obligation?.targetId !== hole.id) continue;
      if (!(stage.deferrableObligationIds ?? []).includes(obligationId)) {
        reasons.push({stageId: stage.id, obligationId});
      }
    }
  }
  if (reasons.length) {
    throw fail('DEFERRAL_NOT_ALLOWED', `Hole ${hole.id} is required by a mandatory obligation of the current or an earlier stage`, {holeId: hole.id, blockingObligations: reasons});
  }
  let decision = null;
  writeTransaction(projectDir, body, mutable => {
    const mutableHole = requireHole(mutable, hole.id);
    const recordedAt = nowIso();
    decision = {
      id: decisionIdFor(mutable),
      op: 'defer',
      holeId: mutableHole.id,
      targetStageId: targetStage.id,
      authority: buildAuthority(mutable, mutableHole),
      basisSourceIds: sourceIdsFor(mutable, mutableHole.basis),
      note: noteOf(body),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), decision];
    syncHoleFromHistory(mutable, mutableHole);
    pushSpaceEvent(mutable, {
      kind: 'space_decision',
      op: 'defer',
      decisionId: decision.id,
      holeId: mutableHole.id,
      targetStageId: targetStage.id,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'defer', decision: clone(decision ?? null), holeId: hole.id, targetStageId: targetStage.id};
}

function actionRetract(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const decisionId = body.decisionId;
  if (typeof decisionId !== 'string' || !decisionId.length) throw fail('SPACE_ACTION_INVALID', 'retract requires a decisionId');
  const decision = (space.decisions ?? []).find(entry => entry.id === decisionId);
  if (!decision) throw fail('SPACE_DECISION_UNKNOWN', `Decision ${decisionId} is not recorded in this space`, {decisionId});
  if (decision.op === 'retract') throw fail('SPACE_DECISION_INVALID', 'A retract decision cannot be retracted');
  if (!['confirm', 'replace', 'defer'].includes(decision.op)) {
    throw fail('SPACE_DECISION_INVALID', `Only confirm/replace/defer decisions can be retracted, got ${decision.op}`, {decisionId});
  }
  const hole = holeById(space, decision.holeId);
  if (!hole) throw fail('SPACE_DECISION_UNKNOWN', `Decision ${decisionId} does not reference a declared hole`, {decisionId});
  const already = (space.decisions ?? []).some(entry => entry.op === 'retract' && entry.retractedDecisionId === decisionId);
  if (already) throw fail('SPACE_DECISION_ALREADY_RETRACTED', `Decision ${decisionId} was already retracted`, {decisionId});
  let retractDecision = null;
  writeTransaction(projectDir, body, mutable => {
    const mutableHole = requireHole(mutable, hole.id);
    const recordedAt = nowIso();
    retractDecision = {
      id: decisionIdFor(mutable),
      op: 'retract',
      holeId: mutableHole.id,
      retractedDecisionId: decisionId,
      authority: buildAuthority(mutable, mutableHole),
      basisSourceIds: [],
      note: noteOf(body),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), retractDecision];
    syncHoleFromHistory(mutable, mutableHole);
    pushSpaceEvent(mutable, {
      kind: 'space_decision',
      op: 'retract',
      decisionId: retractDecision.id,
      holeId: mutableHole.id,
      retractedDecisionId: decisionId,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'retract', decision: clone(retractDecision ?? null), holeId: hole.id, retractedDecisionId: decisionId};
}

function probeTrajectory(projectDir, space, body) {
  const computation = getComputation(projectDir, space);
  if (computation.candidates.status !== 'sat') {
    throw fail('SPACE_CANDIDATES_UNAVAILABLE', `Candidate domain is ${computation.candidates.status}; probe cannot be materialized`, {status: computation.candidates.status});
  }
  const partial = body.assignment ?? {};
  if (partial !== null && (typeof partial !== 'object' || Array.isArray(partial))) {
    throw fail('SPACE_ASSIGNMENT_INVALID', 'probe.assignment must be an object');
  }
  let completed;
  try {
    completed = completeAssignment(space, partial);
  } catch (error) {
    if (error?.code) throw error;
    throw fail('SPACE_ASSIGNMENT_INVALID', String(error?.message ?? error));
  }
  const key = Object.entries(completed)
    .map(([holeId, value]) => {
      const hole = holeById(space, holeId);
      return `${hole?.id ?? holeId}=${String(value)}`;
    })
    .join('|');
  const candidate = (computation.candidates.candidates ?? []).find(entry => entry.key === key)
    ?? (computation.candidates.candidates ?? []).find(entry => {
      const keys = Object.keys(entry.assignment ?? {});
      const wanted = Object.keys(completed);
      return keys.length === wanted.length && wanted.every(holeId => sameJson(entry.assignment[holeId], completed[holeId]));
    });
  if (!candidate) throw fail('SPACE_CANDIDATE_UNKNOWN', 'The completed probe assignment does not match any declared candidate');
  if (candidate.valid === false) {
    throw fail('SPACE_CANDIDATE_INVALID', 'The probe candidate does not pass model/query/specification validation', {candidateId: candidate.id, diagnostics: clone(candidate.diagnostics ?? [])});
  }
  const trajectoryId = body.trajectoryId ?? space.trajectories?.[0]?.id ?? null;
  const trajectory = (space.trajectories ?? []).find(entry => entry.id === trajectoryId);
  if (!trajectory) throw fail('SPACE_TRAJECTORY_UNKNOWN', `Trajectory ${String(trajectoryId)} is not declared by the space`, {trajectoryId});
  const run = runTrajectory(space, candidate, trajectory.id);
  const queryResults = run.queries.map(query => ({queryId: query.queryId, status: query.status, rows: query.rows, reasonCodes: query.reasonCodes}));
  // Observer-declared tail queries not already executed by a trajectory step.
  const tailQueryIds = unique((space.observers ?? [])
    .filter(observer => observer.kind === 'trajectory' && observer.projection?.trajectoryId === trajectory.id)
    .flatMap(observer => observer.projection?.queryIds ?? []));
  const executed = new Set(queryResults.map(entry => entry.queryId));
  const specIdentity = candidateSpecIdentity(candidate);
  for (const queryId of tailQueryIds) {
    if (executed.has(queryId) || !run.finalState) continue;
    const declaration = (candidate.queryModule?.queries ?? []).find(query => query.id === queryId);
    const actorRoles = [...(declaration?.allowedRoles ?? [])].sort(compareUnits);
    const result = executeQuery(queryId, {
      specification: candidate.specification,
      world: clone(run.finalState),
      input: {},
      actorRoles: actorRoles.length ? [actorRoles[0]] : [],
      actorId: null,
      specIdentity,
    });
    queryResults.push({queryId, status: result.status, rows: result.rows, reasonCodes: result.reasonCodes});
  }
  return {
    candidateKey: candidate.key,
    candidateId: candidate.id,
    assignment: clone(candidate.assignment ?? {}),
    completedAssignment: clone(completed),
    trajectoryId: trajectory.id,
    steps: run.steps.map(step => ({
      id: step.id,
      stepId: step.id,
      label: step.label,
      kind: step.kind,
      actionId: step.actionId ?? null,
      queryId: step.queryId ?? null,
      actorRoles: [...(step.actorRoles ?? [])],
      ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
      status: step.status,
      reasonCodes: [...(step.reasonCodes ?? [])],
      notices: [...(step.notices ?? [])],
      state: step.after ? clone(step.after) : null,
      diagnostics: clone(step.diagnostics ?? []),
    })),
    queryResults,
    applicability: clone(run.applicability ?? null),
    expectations: clone(run.expectations ?? null),
    finalState: clone(run.finalState),
    ...(run.error ? {error: clone(run.error)} : {}),
  };
}

function actionProbe(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const probe = probeTrajectory(projectDir, space, body);
  let event = null;
  writeTransaction(projectDir, body, mutable => {
    event = pushSpaceEvent(mutable, {
      kind: 'space_probe',
      trajectoryId: probe.trajectoryId,
      candidateKey: probe.candidateKey,
      candidateId: probe.candidateId,
      assignment: clone(probe.assignment),
      probe,
      note: "probe records exploratory results without changing space state; hole status and decisions remain unchanged.",
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  return {action: 'probe', probe, recordedEventId: event?.id ?? null};
}

function actionCheckStage(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const stage = requireStage(space, body.stageId);
  const computation = getComputation(projectDir, space);
  const contract = buildStageContract(space, stage.id, computation.closure);
  const stability = checkStageStability({
    space,
    candidates: computation.candidates,
    stageContract: contract,
    universeHash: computation.identity.universeHash,
  });
  // 证据继承（§8.2）：新记录引用最近一条同 universeHash+projectionHash+观察者覆盖的稳定证据。
  const prior = [...(space.evidence ?? [])].reverse().find(entry => entry?.schema === STABILITY_EVIDENCE_SCHEMA
    && entry.stageId === stage.id
    && entry.status === 'stable'
    && entry.universeHash === stability.universeHash
    && entry.projectionHash === stability.projectionHash
    && (contract.observerIds ?? []).every(observerId => (entry.observerIds ?? []).includes(observerId)));
  const inheritedFrom = prior ? prior.id : null;
  let evidenceId = null;
  if (stability.status === 'stable') {
    writeTransaction(projectDir, body, mutable => {
      const recordedAt = nowIso();
      const evidence = {
        id: evidenceIdFor(mutable, stage.id),
        schema: STABILITY_EVIDENCE_SCHEMA,
        stageId: stage.id,
        observerIds: [...(contract.observerIds ?? [])],
        method: stability.method,
        universeHash: stability.universeHash,
        projectionHash: stability.projectionHash,
        spaceHash: computation.identity.spaceHash,
        candidateCount: stability.domain?.candidateCount ?? 0,
        validCandidateCount: computation.candidates.validCandidateIds?.length ?? 0,
        environment: clone(stability.environment),
        domain: clone(stability.domain),
        status: 'stable',
        resource: clone(stability.resource),
        recordedAt,
        revision: mutable.revision + 1,
        ...(inheritedFrom ? {inheritedFrom} : {}),
      };
      evidenceId = evidence.id;
      mutable.evidence = [...(mutable.evidence ?? []), evidence];
      pushSpaceEvent(mutable, {
        kind: 'space_stage_checked',
        stageId: stage.id,
        status: stability.status,
        evidenceId: evidence.id,
        inheritedFrom,
        atRevision: mutable.revision,
        recordedAt,
      });
      pushSpaceEvent(mutable, {
        kind: 'space_evidence_recorded',
        stageId: stage.id,
        evidenceId: evidence.id,
        schema: evidence.schema,
        observerIds: [...evidence.observerIds],
        inheritedFrom,
        atRevision: mutable.revision,
        recordedAt,
      });
    });
    resetViewCache(projectDir);
  } else {
    writeTransaction(projectDir, body, mutable => {
      pushSpaceEvent(mutable, {
        kind: 'space_stage_checked',
        stageId: stage.id,
        status: stability.status,
        atRevision: mutable.revision,
      });
    });
    resetViewCache(projectDir);
  }
  return {
    action: 'check-stage',
    stageId: stage.id,
    stability: {
      status: stability.status,
      stable: stability.stable,
      method: stability.method,
      universeHash: stability.universeHash,
      projectionHash: stability.projectionHash,
      domain: clone(stability.domain),
      unstableObserverIds: (stability.observerReports ?? []).filter(report => report.status === 'unstable').map(report => report.observerId),
      unknownObserverIds: (stability.observerReports ?? []).filter(report => report.status === 'unknown').map(report => report.observerId),
      ...(stability.witness ? {witness: clone(stability.witness)} : {}),
    },
    evidenceId,
    inheritedFrom,
  };
}

function actionEmitStage(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const stage = requireStage(space, body.stageId);
  const computation = getComputation(projectDir, space);
  const contract = buildStageContract(space, stage.id, computation.closure);
  const stability = checkStageStability({
    space,
    candidates: computation.candidates,
    stageContract: contract,
    universeHash: computation.identity.universeHash,
  });
  const readiness = checkReady({
    space,
    stageContract: contract,
    closure: computation.closure,
    stability,
    evidence: space.evidence,
    candidates: computation.candidates,
    identity: computation.identity,
  });
  if (!readiness.ready) {
    return {
      action: 'emit-stage',
      stageId: stage.id,
      emitted: false,
      blockers: clone(readiness.blockers),
      readiness: clone(readiness),
    };
  }
  const artifact = emitStageArtifact({
    space,
    stageContract: contract,
    readiness,
    stability,
    closure: computation.closure,
    candidates: computation.candidates,
    identity: computation.identity,
  });
  let stored = null;
  writeTransaction(projectDir, body, mutable => {
    const recordedAt = nowIso();
    stored = {...artifact, emittedAt: recordedAt, revision: mutable.revision + 1};
    mutable.artifacts = [...(mutable.artifacts ?? []), stored].slice(-MAX_ARTIFACTS);
    pushSpaceEvent(mutable, {
      kind: 'space_stage_emitted',
      stageId: stage.id,
      artifactId: stored.id,
      status: stored.status,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'emit-stage', stageId: stage.id, emitted: true, artifact: clone(stored)};
}

function actionRecordEvidence(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const stage = requireStage(space, body.stageId);
  const values = new Map();
  for (const hole of space.holes ?? []) {
    const value = resolvedValue(space, hole);
    if (value !== undefined) values.set(hole.id, value);
  }
  const activeHoles = (space.holes ?? []).filter(hole => {
    if (!hole.activeWhen) return true;
    if (values.has(hole.activeWhen.holeId)) return isHoleActive(hole, Object.fromEntries(values));
    return true;
  });
  const unresolved = activeHoles.filter(hole => hole.status !== 'resolved').map(hole => hole.id);
  if (unresolved.length) {
    throw fail('SPACE_ACTIVE_HOLES_UNRESOLVED', 'All active holes must be resolved before running system validation', {holeIds: unresolved});
  }
  const computation = getComputation(projectDir, space);
  if (computation.candidates.status !== 'sat') {
    throw fail('SPACE_CANDIDATES_NOT_SAT', `Candidate domain is ${computation.candidates.status}`, {status: computation.candidates.status, reason: clone(computation.candidates.reason)});
  }
  const validIds = computation.candidates.validCandidateIds ?? [];
  if (validIds.length !== 1) {
    throw fail('SPACE_CANDIDATE_NOT_UNIQUE', `System validation requires exactly one valid candidate, found ${validIds.length}`, {validCandidateIds: [...validIds]});
  }
  const candidate = (computation.candidates.candidates ?? []).find(entry => entry.id === validIds[0]);
  if (!candidate) throw fail('SPACE_CANDIDATE_UNKNOWN', `Valid candidate ${validIds[0]} is missing from the candidate list`);
  const observers = (stage.observerIds ?? [])
    .map(observerId => observerById(space, observerId))
    .filter(observer => observer?.kind === 'system-validation');
  if (!observers.length) throw fail('SPACE_NO_VALIDATION_OBSERVER', `Stage ${stage.id} declares no system-validation observer`, {stageId: stage.id});
  const requestedChecks = Array.isArray(body.checks) ? body.checks : null;
  const validationReports = observers.map(observer => {
    const projection = observer.projection ?? {};
    const trajectory = (space.trajectories ?? []).find(entry => entry.id === projection.trajectoryId) ?? null;
    const checks = requestedChecks ?? [...(projection.checks ?? [])];
    const report = runSystemValidation({
      space,
      candidate,
      trajectory,
      checks,
      universeHash: computation.identity.universeHash,
    });
    const obligationIds = (computation.closure?.obligations ?? [])
      .filter(obligation => obligation.targetId === observer.id)
      .map(obligation => obligation.id);
    return {observer, report, obligationIds};
  });
  const evidenceRecords = [];
  const recordedAt = nowIso();
  writeTransaction(projectDir, body, mutable => {
    for (const {observer, report, obligationIds} of validationReports) {
      const evidence = {
        id: evidenceIdFor(mutable, stage.id),
        schema: VALIDATION_EVIDENCE_SCHEMA,
        stageId: stage.id,
        observerIds: [observer.id],
        obligationIds,
        candidateId: candidate.id,
        modelHash: report.modelHash,
        universeHash: report.universeHash,
        ok: report.ok === true,
        method: report.checks?.[0]?.method ?? null,
        checks: clone(report.checks ?? []),
        executedAt: report.executedAt,
        recordedAt,
        revision: mutable.revision + 1,
      };
      mutable.evidence = [...(mutable.evidence ?? []), evidence];
      evidenceRecords.push(evidence);
      pushSpaceEvent(mutable, {
        kind: 'space_evidence_recorded',
        stageId: stage.id,
        evidenceId: evidence.id,
        schema: evidence.schema,
        observerId: observer.id,
        ok: evidence.ok,
        atRevision: mutable.revision,
        recordedAt,
      });
    }
  });
  resetViewCache(projectDir);
  return {
    action: 'record-evidence',
    stageId: stage.id,
    evidenceIds: evidenceRecords.map(evidence => evidence.id),
    ok: evidenceRecords.every(evidence => evidence.ok),
    checks: evidenceRecords.map(evidence => ({
      evidenceId: evidence.id,
      observerIds: evidence.observerIds,
      obligationIds: evidence.obligationIds,
      ok: evidence.ok,
    })),
  };
}

function actionChangePresentation(projectDir, body) {
  const presentation = body.presentation;
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) {
    throw fail('SPACE_ACTION_INVALID', 'change-presentation requires a presentation object');
  }
  const columns = presentation.historyColumns;
  if (!Array.isArray(columns) || columns.length > 64 || columns.some(column => typeof column !== 'string' || !column.length)) {
    throw fail('SPACE_ACTION_INVALID', 'presentation.historyColumns must be an array of non-empty strings (max 64)');
  }
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  writeTransaction(projectDir, body, mutable => {
    const recordedAt = nowIso();
    mutable.presentation = {historyColumns: [...columns]};
    const decision = {
      id: decisionIdFor(mutable),
      op: 'scopeChange',
      authority: {source: 'user', role: 'business_owner', scopeId: mutable.scope?.id ?? null},
      basisSourceIds: [],
      note: noteOf(body),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), decision];
    pushSpaceEvent(mutable, {
      kind: 'space_presentation_changed',
      decisionId: decision.id,
      presentation: clone(mutable.presentation),
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {action: 'change-presentation', presentation: {historyColumns: [...columns]}};
}

function actionReset(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const current = record.space;
  const createdAt = current.createdAt ?? null;
  writeTransaction(projectDir, body, mutable => {
    const template = buildSalesSpaceTemplate({now: nowIso()});
    const history = [...(mutable.events ?? [])];
    for (const key of Object.keys(mutable)) delete mutable[key];
    Object.assign(mutable, template);
    if (createdAt) mutable.createdAt = createdAt;
    mutable.decisions = [];
    mutable.evidence = [];
    mutable.artifacts = [];
    // Keep the append-only event history and append the reset event (store mirrors it).
    mutable.events = history;
    pushSpaceEvent(mutable, {
      kind: 'space_reset',
      templateId: SPACE_TEMPLATE_ID,
      note: "The space was reset to its initial seed template. The revision continues increasing and historical events are preserved.",
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  for (const key of [...computationCache.keys()]) if (key.startsWith(cacheKeyFor(projectDir))) computationCache.delete(key);
  return {action: 'reset', reset: true, note: "The space was reset to its initial seed template; the revision continues increasing."};
}

// ---------------------------------------------------------------------------
// P0-1：来源义务审阅（review-source）。
// ---------------------------------------------------------------------------
function sourceLedgerOf(space) {
  const ledger = space?.sourceLedger;
  if (!ledger || typeof ledger !== 'object' || Array.isArray(ledger)) return null;
  return ledger;
}

function refreshSourceLedgerCoverage(space) {
  const ledger = sourceLedgerOf(space);
  if (!ledger) return null;
  ledger.coverageHash = canonicalHash({
    inputTextHash: ledger.inputTextHash ?? null,
    clauses: Array.isArray(ledger.clauses) ? ledger.clauses : [],
    obligations: Array.isArray(ledger.obligations) ? ledger.obligations : [],
  });
  return ledger;
}

function actionReviewSource(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const decision = body.decision;
  if (decision !== 'confirmed' && decision !== 'deferred') {
    throw fail('SPACE_ACTION_INVALID', "review-source.decision must be 'confirmed' or 'deferred'");
  }
  const ledger = sourceLedgerOf(space);
  if (!ledger) throw fail('SPACE_SOURCE_OBLIGATION_UNKNOWN', "The current space has no sourceLedger, so source obligations cannot be reviewed.");
  const obligationId = body.obligationId;
  if (typeof obligationId !== 'string' || !obligationId) {
    throw fail('SPACE_ACTION_INVALID', 'review-source requires obligationId');
  }
  const obligations = Array.isArray(ledger.obligations) ? ledger.obligations : [];
  const obligation = obligations.find(entry => entry?.id === obligationId);
  if (!obligation) {
    throw fail('SPACE_SOURCE_OBLIGATION_UNKNOWN', `Source obligation ${obligationId} does not exist in the current source ledger.`, {obligationId});
  }
  const currentStatus = obligation.status ?? 'pending_review';
  if (currentStatus === decision) {
    // 幂等：相同审阅结果重复提交不写空间、不递增 revision。
    return {
      action: 'review-source',
      idempotent: true,
      obligationId,
      decision,
      status: currentStatus,
      clauseId: obligation.clauseId ?? null,
    };
  }
  if (currentStatus !== 'pending_review') {
    throw fail('SPACE_SOURCE_REVIEW_INVALID', `Source obligation ${obligationId} has current status ${currentStatus}; only pending_review obligations can be reviewed.`, {obligationId, status: currentStatus});
  }
  const recordedAt = nowIso();
  writeTransaction(projectDir, body, mutable => {
    const mutableLedger = sourceLedgerOf(mutable);
    const mutableObligation = (mutableLedger.obligations ?? []).find(entry => entry?.id === obligationId);
    if (!mutableObligation) throw fail('SPACE_SOURCE_OBLIGATION_UNKNOWN', `Source obligation ${obligationId} no longer exists in the transaction.`, {obligationId});
    mutableObligation.status = decision;
    mutableObligation.reviewer = 'user';
    mutableObligation.reviewedAt = recordedAt;
    if (typeof body.note === 'string' && body.note) mutableObligation.note = body.note.slice(0, 500);
    refreshSourceLedgerCoverage(mutable);
    pushSpaceEvent(mutable, {
      kind: 'space_source_reviewed',
      obligationId,
      clauseId: mutableObligation.clauseId ?? null,
      decision,
      reviewer: 'user',
      coverageHash: mutableLedger.coverageHash,
      atRevision: mutable.revision,
      recordedAt,
    });
  });
  resetViewCache(projectDir);
  return {
    action: 'review-source',
    review: {
      obligationId,
      clauseId: obligation.clauseId ?? null,
      decision,
      reviewer: 'user',
      reviewedAt: recordedAt,
    },
  };
}

// ---------------------------------------------------------------------------
// LLM actions（LLM-CONTRACT §7）：draft-space / install-draft / ai-assist。
// ---------------------------------------------------------------------------
function isPlainJsonObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

const DRAFT_META_LIMITS = Object.freeze({model: 200, provider: 120, promptVersion: 120, textHash: 64, sourceBundleHash: 64});
const DRAFT_META_ALLOWED = Object.freeze(['model', 'provider', 'usage', 'elapsedMs', 'calls', 'promptVersion', 'textHash', 'sourceBundleHash', 'maxAttempts', 'selection']);

/** 只接受白名单、限长的小字段，避免把任意请求体塞进空间事件。 */
export function sanitizeDraftMeta(meta) {
  if (!isPlainJsonObject(meta)) return {};
  const out = {};
  for (const key of DRAFT_META_ALLOWED) {
    if (!Object.hasOwn(meta, key)) continue;
    const value = meta[key];
    if (['model', 'provider', 'promptVersion', 'textHash', 'sourceBundleHash'].includes(key)) {
      if (typeof value === 'string' && value.length && value.length <= DRAFT_META_LIMITS[key]) out[key] = value;
      continue;
    }
    if (key === 'elapsedMs' || key === 'calls' || key === 'maxAttempts') {
      if (Number.isSafeInteger(value) && value >= 0) out[key] = value;
      continue;
    }
    if (key === 'usage') {
      if (!isPlainJsonObject(value)) continue;
      const usage = {};
      for (const name of ['promptTokens', 'completionTokens', 'totalTokens']) {
        if (Number.isSafeInteger(value[name]) && value[name] >= 0) usage[name] = value[name];
      }
      out.usage = usage;
      continue;
    }
    if (key === 'selection') {
      if (!isPlainJsonObject(value)) continue;
      const selection = {};
      for (const name of ['provider', 'model', 'reasoningEffort']) {
        if (typeof value[name] === 'string' && value[name].length <= 200) selection[name] = value[name];
      }
      out.selection = selection;
    }
  }
  return out;
}

function normalizeDiagnosticsForError(list) {
  const diagnostics = [];
  for (const item of Array.isArray(list) ? list : []) {
    if (!item) continue;
    diagnostics.push({
      code: typeof item.code === 'string' ? item.code : 'DRAFT_UNKNOWN',
      message: typeof item.message === 'string' ? item.message : String(item.message ?? ''),
      path: typeof item.path === 'string' ? item.path : '',
      ...(typeof item.objectId === 'string' && item.objectId ? {objectId: item.objectId} : {}),
    });
  }
  return diagnostics;
}

function validationSummaryFromGate(gate, compiled) {
  const candidates = isPlainJsonObject(gate?.candidates) ? {...gate.candidates} : {status: 'unknown', total: 0, valid: 0};
  const obligations = isPlainJsonObject(gate?.obligations)
    ? {total: gate.obligations.total ?? (gate.obligations.ids ?? []).length, ids: [...(gate.obligations.ids ?? [])]}
    : {total: 0, ids: []};
  const smoke = isPlainJsonObject(gate?.smoke)
    ? {ok: gate.smoke.ok === true, steps: (gate.smoke.steps ?? []).map(step => ({id: step.id, status: step.status}))}
    : {ok: false, steps: []};
  return {
    ok: gate?.ok === true,
    diagnostics: normalizeDiagnosticsForError(gate?.diagnostics),
    warnings: [
      ...normalizeDiagnosticsForError(compiled?.warnings),
      ...normalizeDiagnosticsForError(gate?.warnings),
    ],
    candidates,
    obligations,
    smoke,
  };
}

/**
 * draft-space：真实/注入 LLM 起草。**不写空间**；失败返回 ok:false 的报告
 * （无 space）。MODEL_NOT_CONFIGURED / 输入非法会抛错（route → 400）。
 */
async function actionDraftSpace(projectDir, body, {modelClient = null, selection = {}, draftRecovery = null, sourceBundle = null, canonicalNarrative = false, narrativeGate = 'strict', requirementsWorkflow = null, assertCurrent = null, requestId = null, workflowAttempt = 0, deferredQuestions} = {}) {
  if (typeof body.text !== 'string' || !body.text.trim()) {
    throw fail('DRAFT_INPUT_INVALID', 'draft-space requires non-empty business text');
  }
  if (!modelClient || typeof modelClient.chat !== 'function') {
    throw fail('MODEL_NOT_CONFIGURED', "No model is configured for AI drafting.");
  }
  const draft = typeof requirementsWorkflow?.draft === 'function' ? requirementsWorkflow.draft.bind(requirementsWorkflow) : runDrafting;
  const report = await draft({
    text: body.text,
    modelClient,
    selection,
    requireProposedAssignment: body.requireProposedAssignment === true,
    compactRecovery: body.compactRecovery === true,
    canonicalNarrative,
    narrativeGate: normalizeNarrativeGate(narrativeGate),
    ...(body.profileId === undefined ? {} : {profileId: body.profileId}),
    ...(sourceBundle ? {sourceBundle} : {}),
    ...(assertCurrent ? {assertCurrent} : {}),
    ...(requestId ? {requestId} : {}),
    workflowAttempt,
    ...(deferredQuestions?.length?{deferredQuestions}:{}),
    draftRecovery,
    ...(body.maxAttempts === undefined ? {} : {maxAttempts: body.maxAttempts}),
  });
  if (report.ok && report.presentationTranslations) saveDraftTranslations(projectDir, report.draft, report.presentationTranslations);
  return {...report, action: 'draft-space'};
}

/**
 * install-draft：对前端提交的草稿重新跑确定性校验（validateDraft → compileDraft →
 * validateCompiledSpace），通过后才 createSpaceRecord（已有空间 → SPACE_EXISTS），
 * 并把 space_draft_installed 事件写入空间事件台账。LLM 输出永远不被当成确认。
 */
function actionInstallDraft(projectDir, body, {sourceBundle = null, canonicalNarrative = false, narrativeGate = 'strict'} = {}) {
  let draft = body.draft;
  if (typeof draft === 'string') {
    try {
      draft = JSON.parse(draft);
    } catch (error) {
      throw fail('DRAFT_INPUT_INVALID', `The draft JSON could not be parsed: ${String(error?.message ?? error)}`);
    }
  }
  if (!isPlainJsonObject(draft)) throw fail('DRAFT_INPUT_INVALID', 'install-draft requires a draft JSON object');
  if (readSpaceRecord(projectDir)) throw fail('SPACE_EXISTS', 'This project already has a requirement space');
  const draftHash = canonicalHash(draft);
  if (body.expectedDraftHash !== undefined && body.expectedDraftHash !== null) {
    if (typeof body.expectedDraftHash !== 'string' || body.expectedDraftHash !== draftHash) {
      throw fail('DRAFT_INPUT_INVALID', "The request expectedDraftHash does not match the submitted draft content; the draft may have been modified.", {
        expectedDraftHash: body.expectedDraftHash ?? null,
        draftHash,
      });
    }
  }
  let narrativeWarnings = [];
  if (requiresCanonicalNarrative(draft, canonicalNarrative)) {
    // The narrative gate is the only seam that can be advisory; every structural and
    // formal gate below stays hard-blocking in both modes.
    const narrative = partitionCanonicalNarrativeDiagnostics(checkCanonicalNarrative(draft), {narrativeGate});
    narrativeWarnings = narrative.warnings;
    if (narrative.blocking.length) {
      throw fail('DRAFT_SCHEMA_INVALID', 'The generated draft failed its English narrative check.',
        {diagnostics: narrative.blocking, draftHash});
    }
  }
  const inputText = typeof draft.inputText === 'string' ? draft.inputText : null;
  // 来源包复验：安装时只接受**服务端读取的同一快照**，不能重新检索或接受客户端替换正文。
  const trustedSources = sourceBundle ? trustedSourceMap(sourceBundle) : null;
  const checked = validateDraft(draft, {...(inputText === null ? {} : {inputText}), ...(trustedSources ? {trustedSources} : {})});
  if (!checked || checked.valid !== true) {
    const diagnostics = normalizeDiagnosticsForError(checked?.diagnostics);
    throw fail('DRAFT_SCHEMA_INVALID', "The draft failed domain-draft schema validation and cannot be installed.", {diagnostics, draftHash});
  }
  // 二次确定性校验：重新编译，而不是相信前端/模型提交的任何“已校验”声明。
  let compiled = null;
  try {
    compiled = compileDraft(draft, {now: nowIso(), ...(trustedSources ? {trustedSources} : {})});
  } catch (error) {
    throw fail('DRAFT_COMPILE_FAILED', `The draft could not be compiled into a complete requirements space: ${String(error?.message ?? error)}`, {
      diagnostics: normalizeDiagnosticsForError(error?.diagnostics),
      draftHash,
    });
  }
  if (!compiled || !isPlainJsonObject(compiled.space)) {
    throw fail('DRAFT_COMPILE_FAILED', "The compilation result has no complete requirements-space object.", {diagnostics: normalizeDiagnosticsForError(compiled?.warnings), draftHash});
  }
  const trajectoryId = compiled.space.trajectories?.[0]?.id ?? null;
  let gate = null;
  try {
    gate = validateCompiledSpace(compiled.space, {trajectoryId});
  } catch (error) {
    throw fail('DRAFT_VALIDATION_FAILED', `Deterministic gate execution failed: ${String(error?.message ?? error)}`, {
      diagnostics: normalizeDiagnosticsForError(error?.diagnostics),
      draftHash,
    });
  }
  if (!gate || gate.ok !== true) {
    const diagnostics = normalizeDiagnosticsForError(gate?.diagnostics);
    const budgetExceeded = gate?.candidates?.status === 'unknown'
      && gate?.candidates?.reason?.code === 'CANDIDATE_BUDGET_EXCEEDED';
    throw fail(budgetExceeded ? 'DRAFT_BUDGET_EXCEEDED' : 'DRAFT_VALIDATION_FAILED', "The draft failed deterministic gates and installation was rejected.", {diagnostics, draftHash});
  }
  const validation = validationSummaryFromGate(gate, compiled);
  const space = gate.space ?? compiled.space;
  const created = createSpaceRecord(projectDir, space, {now: nowIso()});
  const meta = sanitizeDraftMeta(body.meta);
  const recordedAt = nowIso();
  mutateSpaceRecord(projectDir, {expectedRevision: null}, mutable => {
    pushSpaceEvent(mutable, {
      kind: 'space_draft_installed',
      draftHash,
      title: typeof draft.title === 'string' ? draft.title.slice(0, 200) : null,
      source: 'llm-draft',
      model: meta.model ?? null,
      provider: meta.provider ?? null,
      usage: meta.usage ?? null,
      calls: meta.calls ?? null,
      elapsedMs: meta.elapsedMs ?? null,
      promptVersion: meta.promptVersion ?? DRAFT_PROMPT_VERSION,
      textHash: meta.textHash ?? null,
      sourceBundleHash: meta.sourceBundleHash ?? (sourceBundle?.hash ?? null),
      validation: {
        ok: validation.ok,
        candidates: validation.candidates,
        obligations: {total: validation.obligations.total},
        smoke: validation.smoke,
        warnings: validation.warnings.length,
      },
      ...(space.sourceLedger && typeof space.sourceLedger === 'object' ? {
        sourceLedgerHash: canonicalHash(space.sourceLedger),
        sourceCoverage: {
          inputTextHash: space.sourceLedger.inputTextHash ?? null,
          coverageHash: space.sourceLedger.coverageHash ?? null,
          coverage: space.sourceLedger.coverage ?? null,
        },
      } : {}),
      recordedAt,
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  for (const cacheKey of [...computationCache.keys()]) if (cacheKey.startsWith(cacheKeyFor(projectDir))) computationCache.delete(cacheKey);
  return {
    action: 'install-draft',
    installed: true,
    spaceId: created.space.id,
    draftHash,
    title: draft.title ?? null,
    validation,
    narrativeWarnings,
  };
}

/**
 * ai-assist：explain-hole / map-answer。只记录 AI 建议与用量事件，**不修改洞状态与
 * 决议**（AI 建议不是确认）。
 */
async function actionAiAssist(projectDir, body, {modelClient = null, selection = {}} = {}) {
  const task = body.task;
  if (task !== 'explain-hole' && task !== 'map-answer') {
    throw fail('AI_TASK_INVALID', "ai-assist.task must be 'explain-hole' or 'map-answer'");
  }
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  if (!modelClient || typeof modelClient.chat !== 'function') {
    throw fail('MODEL_NOT_CONFIGURED', "No model is configured for the AI assistant.");
  }
  const space = record.space;
  const holeId = body.holeId;
  if (typeof holeId !== 'string' || !holeId) throw fail('AI_TASK_INVALID', 'ai-assist requires holeId');
  let result = null;
  if (task === 'explain-hole') {
    result = await explainHole({space, holeId, modelClient, selection});
  } else {
    if (typeof body.answerText !== 'string' || !body.answerText.trim()) {
      throw fail('AI_TASK_INVALID', 'map-answer requires non-empty answerText');
    }
    result = await mapAnswer({space, holeId, answerText: body.answerText, modelClient, selection});
  }
  const recordedAt = nowIso();
  const holesBefore = JSON.stringify((space.holes ?? []).map(item => ({id: item.id, status: item.status, resolution: item.resolution ?? null})));
  mutateSpaceRecord(projectDir, {expectedRevision: null}, mutable => {
    // 语义不变：只记录 AI 建议事件（模型/用量/耗时/hash），不改洞、不改决议。
    const holesAfter = JSON.stringify((mutable.holes ?? []).map(item => ({id: item.id, status: item.status, resolution: item.resolution ?? null})));
    if (holesAfter !== holesBefore) throw fail('AI_ASSIST_STATE_CHANGED', 'AI assist must not modify holes or decisions');
    pushSpaceEvent(mutable, {
      kind: 'space_ai_assist',
      task,
      holeId,
      ok: result.ok === true,
      model: result.meta?.model ?? null,
      provider: result.meta?.provider ?? null,
      usage: result.meta?.usage ?? null,
      calls: result.meta?.calls ?? null,
      elapsedMs: result.meta?.elapsedMs ?? null,
      promptVersion: result.meta?.promptVersion ?? null,
      ...(task === 'explain-hole'
        ? {
          textHash: result.meta?.textHash ?? null,
          textChars: typeof result.text === 'string' ? result.text.length : 0,
        }
        : {
          answerHash: result.meta?.answerHash ?? null,
          suggestedValue: result.ok === true ? (result.value ?? null) : null,
          confidence: result.ok === true ? (result.confidence ?? null) : null,
        }),
      blockers: normalizeDiagnosticsForError(result.blockers),
      note: "AI suggestion or explanation, not user confirmation; space semantics are unchanged.",
      recordedAt,
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  return {action: 'ai-assist', task, holeId, ...result};
}

// ---------------------------------------------------------------------------
// P0-3：自然语言反馈事务（feedback 提案 / apply-feedback 原子应用）。
// ---------------------------------------------------------------------------
function forecastReopenStageIds(space, holeId) {
  const stages = orderedStages(space);
  const affected = new Set();
  for (const stage of stages) {
    const touches = (stage.mandatoryObligationIds ?? []).some(obligationId => {
      const obligation = (space.seeds?.obligations ?? []).find(entry => entry?.id === obligationId);
      return obligation?.targetId === holeId;
    });
    const hole = holeById(space, holeId);
    const observerTouched = (stage.observerIds ?? []).some(observerId => (hole?.affects ?? []).includes(observerId));
    if (touches || observerTouched) affected.add(stage.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const stage of stages) {
      if (affected.has(stage.id)) continue;
      if ((stage.requiredStageIds ?? []).some(id => affected.has(id))) {
        affected.add(stage.id);
        changed = true;
      }
    }
  }
  return stages.filter(stage => affected.has(stage.id)).map(stage => stage.id);
}

function feedbackNoteOf(proposal, body, canonicalNarrative) {
  const rationale = typeof proposal?.rationale === 'string' ? proposal.rationale : '';
  if (canonicalNarrative) return rationale;
  const base = body.note ? `Feedback applied: ${rationale}(${String(body.note).slice(0, 200)})` : `Feedback applied: ${rationale}`;
  return base.slice(0, 500);
}

// ---------------------------------------------------------------------------
// HCI 修改预览（HCI-CONTRACT §5）：纯内存模拟，不写盘；feedback/apply-feedback 共用。
// ---------------------------------------------------------------------------
export const CHANGE_PREVIEW_SCHEMA = 'aisep-hci-change-preview/1';

function previewOptionLabel(hole, value) {
  if (hole?.kind === 'fragment') {
    const alternative = (hole.alternatives ?? []).find(entry => entry.id === value);
    return {label: alternative?.label ?? String(value), consequence: alternative?.consequence ?? ''};
  }
  const entry = (hole?.domain ?? []).find(candidate => JSON.stringify(candidate.value) === JSON.stringify(value));
  return {label: entry?.label ?? String(value), consequence: entry?.consequence ?? ''};
}

function previewAffectedForHole(space, hole) {
  const observers = (hole?.affects ?? []).filter(id => typeof id === 'string');
  const stages = orderedStages(space);
  const affectedStages = new Set();
  for (const stage of stages) {
    if ((stage.observerIds ?? []).some(observerId => observers.includes(observerId))) affectedStages.add(stage.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const stage of stages) {
      if (affectedStages.has(stage.id)) continue;
      if ((stage.requiredStageIds ?? []).some(id => affectedStages.has(id))) {
        affectedStages.add(stage.id);
        changed = true;
      }
    }
  }
  const stageIds = stages.filter(stage => affectedStages.has(stage.id)).map(stage => stage.id);
  const requirementIds = [];
  for (const obligation of space.sourceLedger?.obligations ?? []) {
    if (stageIds.includes(obligation?.targetStageId)) requirementIds.push('requirement.' + obligation.id);
  }
  const decisionIds = (space.decisions ?? [])
    .filter(decision => decision.holeId === hole?.id && ['confirm', 'replace', 'defer'].includes(decision.op))
    .map(decision => decision.id);
  return {requirementIds, capabilityIds: [], stageIds, decisionIds, observers};
}

function previewScope(feedbackText, context) {
  const scoped = typeof context?.scope === 'string' ? context.scope : null;
  const text = String(feedbackText ?? '');
  const newOnly = scoped === 'new-only' || /仅新订单|只对新订单|只改新订单|新订单才/.test(text);
  if (newOnly) {
    return {
      type: 'new-only',
      label: "New orders only",
      supported: false,
      unsupportedReason: "The current specification does not model separate policies for new and existing orders. Structural revision and a migration set are required; v1 does not apply this automatically.",
    };
  }
  return {type: 'all', label: "All orders", supported: true, unsupportedReason: null};
}

export function simulateFeedbackApply(space, proposal) {
  const simulated = clone(space);
  const recordedAt = nowIso();
  if (proposal.route === 'presentation') {
    simulated.presentation = {...simulated.presentation, historyColumns: [...proposal.presentation.historyColumns]};
    const decisionId = 'decision.preview.' + ((simulated.decisions ?? []).length + 1);
    simulated.decisions = [...(simulated.decisions ?? []), {id: decisionId, op: 'scopeChange'}];
    return {space: simulated, decisionId};
  }
  const hole = (simulated.holes ?? []).find(entry => entry.id === proposal.holeId);
  const decisionId = 'decision.preview.' + ((simulated.decisions ?? []).length + 1);
  if (proposal.route === 'decision') {
    if (hole) {
      hole.status = 'resolved';
      hole.resolution = {value: proposal.value, decisionId, recordedAt};
    }
    simulated.decisions = [...(simulated.decisions ?? []), {
      id: decisionId,
      op: 'confirm',
      holeId: proposal.holeId,
      value: proposal.value,
      ...(proposal.origin ? {origin:proposal.origin} : {}),
      authority: {source: 'user', role: hole?.decisionRole ?? 'business_owner', scopeId: simulated.scope?.id ?? null},
      basisSourceIds: [],
      note: 'preview simulation',
      atRevision: simulated.revision,
      recordedAt,
    }];
  } else if (proposal.route === 'defer') {
    if (hole) {
      hole.status = 'deferred';
      hole.deferredToStageId = proposal.targetStageId;
    }
    simulated.decisions = [...(simulated.decisions ?? []), {
      id: decisionId,
      op: 'defer',
      holeId: proposal.holeId,
      targetStageId: proposal.targetStageId,
      authority: {source: 'user', role: hole?.decisionRole ?? 'business_owner', scopeId: simulated.scope?.id ?? null},
      basisSourceIds: [],
      note: 'preview simulation',
      atRevision: simulated.revision,
      recordedAt,
    }];
  }
  return {space: simulated, decisionId};
}

function previewGeneration(projectDir, space) {
  const governance = readGovernance(projectDir);
  const baseline = latestBaseline(governance);
  const working = workingIdentity(space);
  return {workingRevision: working.revision, workingHash: working.hash, baselineId: baseline?.id ?? null};
}

/**
 * 生成修改预览（§5）：内存克隆模拟 apply 后 analyzeReopen（不写盘），返回 diff/scope/
 * affected/inheritable/reopened/generation/proposalHash/applyable/blockers。
 */
export function buildChangePreview({projectDir, space, proposal, validation = null, feedbackText = '', context = null, stabilityByStage = null, identity = null} = {}) {
  const route = typeof proposal?.route === 'string' ? proposal.route : 'unsupported';
  const identityValue = identity ?? {universeHash: spaceIdentity(space).universeHash};
  const target = (() => {
    if (route === 'presentation') return {kind: 'presentation', id: 'presentation.historyColumns', label: "Order-list column order"};
    if (typeof proposal?.holeId === 'string') {
      const hole = (space?.holes ?? []).find(entry => entry.id === proposal.holeId);
      return {kind: 'hole', id: proposal.holeId, label: hole?.title ?? proposal.holeId};
    }
    return {kind: 'hole', id: null, label: "Unlocated requirements object"};
  })();
  const diff = [];
  if (route === 'presentation') {
    diff.push({
      label: "Display column order",
      before: (space.presentation?.historyColumns ?? []).join(", "),
      after: (proposal.presentation?.historyColumns ?? []).join(", "),
    });
  } else if (route === 'decision') {
    const hole = (space?.holes ?? []).find(entry => entry.id === proposal.holeId);
    const current = currentDecision(space, hole);
    const before = current ? previewOptionLabel(hole, current.value) : {label: hole?.status === 'deferred' ? "Deferred" : "Undecided", consequence: ''};
    const after = previewOptionLabel(hole, proposal.value);
    diff.push({label: "Business choice", before: before.label, after: after.label});
    if (before.consequence || after.consequence) diff.push({label: "Business consequence", before: before.consequence, after: after.consequence});
  } else if (route === 'defer') {
    const hole = (space?.holes ?? []).find(entry => entry.id === proposal.holeId);
    const currentStage = stageById(space, hole?.targetStageId);
    const targetStage = stageById(space, proposal.targetStageId);
    diff.push({label: "Decision stage", before: currentStage?.title ?? "Current stage", after: targetStage?.title ?? String(proposal.targetStageId ?? "Later stage")});
  }
  const scope = previewScope(feedbackText, context);
  const affected = route === 'presentation'
    ? {requirementIds: [], capabilityIds: [], stageIds: [], decisionIds: []}
    : (() => {
      const hole = (space?.holes ?? []).find(entry => entry.id === proposal.holeId);
      return previewAffectedForHole(space, hole);
    })();
  let reopenedStageIds = [];
  let inheritableEvidenceIds = [];
  try {
    if (['decision', 'defer', 'presentation'].includes(route)) {
      const simulation = simulateFeedbackApply(space, proposal);
      const plan = analyzeReopen({
        space: simulation.space,
        change: route === 'presentation'
          ? {kind: 'scopeChange'}
          : {kind: route, holeId: proposal.holeId, decisionId: simulation.decisionId},
        artifactsBefore: space.artifacts ?? [],
        evidenceBefore: space.evidence ?? [],
        identity: identityValue,
        stabilityByStage,
      });
      reopenedStageIds = [...(plan.reopenedStageIds ?? [])];
      inheritableEvidenceIds = [...(plan.inheritedEvidenceIds ?? plan.preservedEvidenceIds ?? [])];
    }
  } catch {
    reopenedStageIds = [];
    inheritableEvidenceIds = [];
  }
  const unsupported = route === 'unsupported' || route === 'structure';
  const blockers = [];
  const unresolved = [];
  for (const diagnostic of validation?.diagnostics ?? []) {
    unresolved.push({code: diagnostic.code ?? 'FEEDBACK_PROPOSAL_INVALID', message: diagnostic.message ?? '', kind: 'business'});
    blockers.push({code: 'FEEDBACK_PROPOSAL_INVALID', message: diagnostic.message ?? "The proposal failed deterministic validation."});
  }
  if (unsupported) blockers.push({code: 'CHANGE_STRUCTURE_UNSUPPORTED', message: "This feedback requires structural or scope expansion. v1 retains the feedback and creates a follow-up task without applying it automatically."});
  if (!scope.supported) blockers.push({code: 'CHANGE_STRUCTURE_UNSUPPORTED', message: scope.unsupportedReason});
  const validationValid = validation === null ? true : validation.valid !== false;
  const applyable = validationValid && !unsupported && scope.supported && blockers.length === 0;
  return {
    schema: CHANGE_PREVIEW_SCHEMA,
    source: {text: String(feedbackText ?? ''), context: isPlainJsonObject(context) ? clone(context) : null},
    target,
    route: unsupported ? (route === 'structure' ? 'structure' : 'unsupported') : route,
    diff,
    scope,
    affected: {
      requirementIds: [...new Set(affected.requirementIds ?? [])],
      capabilityIds: [...new Set(affected.capabilityIds ?? [])],
      stageIds: [...new Set(affected.stageIds ?? [])],
      decisionIds: [...new Set(affected.decisionIds ?? [])],
    },
    inheritableEvidenceIds: [...new Set(inheritableEvidenceIds)],
    reopenedStageIds: [...new Set(reopenedStageIds)],
    unresolved,
    generation: projectDir ? previewGeneration(projectDir, space) : {
      workingRevision: Number.isSafeInteger(space?.revision) ? space.revision : null,
      workingHash: spaceIdentity(space).spaceHash,
      baselineId: null,
    },
    proposalHash: canonicalHash(proposal),
    applyable,
    blockers,
  };
}

async function actionFeedback(projectDir, body, {modelClient = null, selection = {}, feedbackScope = null, canonicalNarrative = false,routeAuthor=null} = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  if (typeof body.text !== 'string' || (!body.text.trim() && !feedbackScope?.workset?.materials?.length)) {
    throw fail('FEEDBACK_INPUT_INVALID', 'Feedback requires text or a material clause that references the target.');
  }
  if (typeof routeAuthor!=='function'&&(!modelClient || typeof modelClient.chat !== 'function')) throw fail('MODEL_NOT_CONFIGURED', "No model is configured to analyze natural-language feedback.");
  const contextView = isPlainJsonObject(body.context) ? body.context : null;
  const projectId = path.basename(path.resolve(projectDir));
  const legacyReferences = ['hole', 'artifact', 'stage', 'capability']
    .filter(kind => typeof contextView?.[kind + 'Id'] === 'string' && contextView[kind + 'Id']);
  const legacyKind = legacyReferences[0];
  const reference = typeof contextView?.objectId === 'string' ? contextView : legacyKind ? {
    objectId: contextView[legacyKind + 'Id'], objectKind: legacyKind,
    workingHash: contextView.workingHash ?? workingIdentity(record.space).hash,
    workingRevision: contextView.workingRevision ?? record.space.revision,
    ...(contextView.projectId ? {projectId: contextView.projectId} : {}),
  } : null;
  const scope = feedbackScope ?? resolveFeedbackScope(record.space, {text: body.text, projectId, reference});
  let routed;
  if (scope.clarification) {
    const proposal = {route: 'unsupported', rationale: scope.clarification.question, confidence: 'low'};
    routed = {ok: true, proposal, meta: null};
  } else {
    if (scope.catalog.working.hash !== workingIdentity(record.space).hash) {
      throw fail('CHANGE_WORKING_STALE', "The working version changed. Select the target again.");
    }
    routed = await routeFeedback({space: record.space, text: body.text, context: contextView, feedbackScope: scope, modelClient, selection, canonicalNarrative,routeAuthor,
      checkWorking:()=>{const current=readSpaceRecord(projectDir)?.space;if(!current||workingIdentity(current).hash!==scope.catalog.working.hash)throw fail('EVOLUTION_WORK_STALE','The working requirements changed during server-authored routing.');}});
    if (routed.ok !== true) return {action: 'feedback', ...routed, validation: null, preview: null};
    if (routed.questions) {
      const latest = readSpaceRecord(projectDir)?.space;
      if (!latest || workingIdentity(latest).hash !== scope.catalog.working.hash) {
        throw fail('CHANGE_WORKING_STALE', 'The working version changed while preparing clarification.');
      }
      return {action:'feedback', ...routed, validation:null, preview:null};
    }
    assertFeedbackRoute(scope, routed.proposal);
  }
  const computation = getComputation(projectDir, record.space);
  const validation = validateFeedbackProposal({space: record.space, proposal: routed.proposal, closure: computation.closure});
  if (canonicalNarrative && routed.proposal.route !== 'unsupported' && !isCanonicalEnglish(routed.proposal.rationale)) {
    validation.valid = false;
    validation.diagnostics.push({code: 'DRAFT_NARRATIVE_ENGLISH_REQUIRED', path: '/rationale', message: 'Write the proposed DSL decision explanation in English.'});
  }
  // HCI：提案身份绑定生成时工作版本；proposalHash 覆盖 generation/scope，供 apply 严格校验。
  const generation = previewGeneration(projectDir, record.space);
  const baseProposal = {...routed.proposal, generation, ...(canonicalNarrative ? {canonicalNarrative: true} : {}),
    ...(scope.target ? {targetBinding: {id: scope.target.id, kind: scope.target.kind,
      requestId: feedbackScope ? contextView?.requestId ?? null : null}} : {})};
  const prePreview = buildChangePreview({
    projectDir,
    space: record.space,
    proposal: baseProposal,
    validation,
    feedbackText: body.text,
    context: contextView,
  });
  // 把确定的适用范围写入提案，apply 时据此拒绝 new-only（v1 不支持）而不静默按 all 应用。
  const proposal = {...baseProposal, scope: clone(prePreview.scope)};
  const proposalHash = canonicalHash(proposal);
  const preview = buildChangePreview({
    projectDir,
    space: record.space,
    proposal,
    validation,
    feedbackText: body.text,
    context: contextView,
  });
  let impact = null;
  if (preview.applyable) {
    if (routed.rationaleTranslation) saveDraftTranslations(projectDir, {title: proposal.rationale},
      {locale: 'zh-CN', entries: [{text: proposal.rationale, translation: routed.rationaleTranslation}]});
    const current = readSpaceRecord(projectDir)?.space;
    if (!current || workingIdentity(current).hash !== generation.workingHash) {
      throw fail('CHANGE_WORKING_STALE', "The working version changed during candidate generation. Submit again against the current version.");
    }
    const checked = checkFeedbackCandidate(record.space, simulateFeedbackApply(record.space, proposal).space, scope, proposal);
    impact = checked.impact;
    if (!feedbackScope) saveFeedbackProof(projectDir, proposalHash, feedbackCandidateProof(scope, checked, proposal.route));
  }
  const blockers = preview.applyable
    ? []
    : (preview.blockers.length
      ? preview.blockers
      : [{code: 'FEEDBACK_PROPOSAL_INVALID', message: "The proposal failed deterministic validation and cannot be applied. Revise or analyze it again.", diagnostics: validation.diagnostics}]);
  return {
    action: 'feedback',
    ...routed,
    proposal,
    proposalHash,
    generation,
    preview,
    ok: routed.ok === true && validation.valid && !scope.clarification,
    validation: {ok: validation.valid, diagnostics: validation.diagnostics},
    ...(blockers.length ? {blockers} : {}),
  };
}

function actionApplyFeedback(projectDir, body, {guardRepair = null, feedbackCandidateId = null, canonicalNarrative = false} = {}) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const proposal = body.proposal;
  if (!isPlainJsonObject(proposal)) throw fail('FEEDBACK_PROPOSAL_INVALID', 'apply-feedback requires a proposal JSON object');
  if (typeof body.proposalHash !== 'string' || body.proposalHash !== canonicalHash(proposal)) {
    throw fail('FEEDBACK_PROPOSAL_INVALID', "The proposal hash does not match its content; the proposal may be modified or stale.", {
      expectedProposalHash: body.proposalHash ?? null,
      actualProposalHash: canonicalHash(proposal),
    });
  }
  // HCI：生成版本绑定校验——语义工作 hash 变化 → 409 CHANGE_WORKING_STALE（携带新 preview）。
  // 仅审计事件（prototype trial / ai-assist）会让 space.revision 前进但不改变 semantic hash，
  // 因此只用 hash 判断过期，不用 revision 单独判断。
  if (body.adoptionRequestId) {
    const receipt = space.events.find(event => event.kind === 'space_feedback_applied' && event.adoptionRequestId === body.adoptionRequestId);
    if (receipt) {
      if (receipt.proposalHash !== body.proposalHash) throw fail('FEEDBACK_PROPOSAL_INVALID', "The adoption request is already bound to another candidate.");
      return {action: 'apply-feedback', applied: true, route: receipt.route, decisionId: receipt.decisionId, impact: receipt.impact};
    }
  }
  const currentWorking = workingIdentity(space);
  const statedBaseHash = typeof body.baseWorkingHash === 'string' && body.baseWorkingHash
    ? body.baseWorkingHash
    : (isPlainJsonObject(proposal?.generation) && typeof proposal.generation.workingHash === 'string' ? proposal.generation.workingHash : null);
  if (statedBaseHash && statedBaseHash !== currentWorking.hash) {
    const preview = buildChangePreview({projectDir, space, proposal, validation: null, feedbackText: '', context: null});
    throw fail('CHANGE_WORKING_STALE', "The working draft changed and this change targets an older version. Review the preview again.", {
      expectedWorkingHash: statedBaseHash,
      currentWorkingHash: currentWorking.hash,
      currentWorkingRevision: currentWorking.revision,
      preview,
    });
  }
  const computation = getComputation(projectDir, space);
  const validation = validateFeedbackProposal({space, proposal, closure: computation.closure});
  if (!validation.valid) {
    throw fail('FEEDBACK_PROPOSAL_INVALID', "The feedback proposal failed deterministic validation. No changes were applied.", {diagnostics: validation.diagnostics, proposalHash: body.proposalHash});
  }
  const route = proposal.route;
  const englishDecision = canonicalNarrative || proposal.canonicalNarrative === true;
  if (englishDecision && route !== 'unsupported' && !isCanonicalEnglish(proposal.rationale)) {
    throw fail('DRAFT_NARRATIVE_ENGLISH_REQUIRED', 'The DSL decision explanation must be in English. Regenerate the proposal.');
  }
  if (route === 'unsupported') {
    throw fail('FEEDBACK_UNSUPPORTED', `The feedback could not be safely mapped to space changes: ${proposal.rationale || 'unsupported'}`, {proposalHash: body.proposalHash});
  }
  // HCI：v1 只支持 scope=all；“仅新订单”等范围扩展需要结构修订，不能静默应用。
  if (isPlainJsonObject(proposal.scope) && proposal.scope.supported === false) {
    throw fail('CHANGE_STRUCTURE_UNSUPPORTED', proposal.scope.unsupportedReason || "This change requires structural or scope expansion; v1 does not apply it automatically.", {
      proposalHash: body.proposalHash,
      scope: clone(proposal.scope),
      blockers: [{code: 'CHANGE_STRUCTURE_UNSUPPORTED', message: proposal.scope.unsupportedReason || "Structural or migration support is required."}],
    });
  }
  const proof = readFeedbackProof(projectDir, body.proposalHash);
  if ((proof.candidateId ?? null) !== feedbackCandidateId || proof.mode !== route ||
      (proof.guardRepair ?? null) !== (guardRepair ? canonicalHash(guardRepair) : null)) {
    throw fail('FEEDBACK_SCOPE_UNVERIFIED', "The adoption request is not bound to the current server-side candidate or guard.");
  }
  let impact = null;
  const recordedAt = nowIso();
  let result = null;
  const repair = guardRepair && route === 'decision'
    ? relocateExclusiveBound(space, simulateFeedbackApply(space, proposal).space, proposal) : null;
  if (guardRepair && (!repair || canonicalHash(repair.move) !== canonicalHash(guardRepair))) {
    throw fail('CHANGE_WORKING_STALE', "The alternative guard relocation could not be reverified.");
  }
  const expectedRevision = expectedRevisionOf(body) ?? currentWorking.revision;
  writeTransaction(projectDir, {...body, expectedRevision}, mutable => {
    const baseline = clone(mutable);
    const recheck = () => {
      const scopedProposal = repair ? {...proposal, repairActionId: repair.move.actionId} : proposal;
      impact = verifyFeedbackCandidate(baseline, mutable, proof, scopedProposal);
    };
    if (repair) {
      const repaired = repair.space.base.model.actions.find(action => action.id === repair.move.actionId);
      mutable.base.model.actions.find(action => action.id === repair.move.actionId).guard = clone(repaired.guard);
    }
    const reopenGuess = route === 'presentation' ? [] : forecastReopenStageIds(mutable, proposal.holeId);
    const feedbackEvent = (extra) => pushSpaceEvent(mutable, {
      kind: 'space_feedback_applied',
      ...(typeof body.adoptionRequestId === 'string' ? {adoptionRequestId: body.adoptionRequestId} : {}),
      route,
      ...(repair ? {guardRepair: repair.move} : {}),
      holeId: proposal.holeId ?? null,
      proposalHash: body.proposalHash,
      baseWorkingHash: currentWorking.hash,
      generation: isPlainJsonObject(proposal.generation) ? clone(proposal.generation) : null,
      rationaleHash: canonicalHash({rationale: proposal.rationale ?? '', confidence: proposal.confidence ?? null}),
      ...(englishDecision && proposal.targetBinding?.requestId ? {feedbackRequestId: proposal.targetBinding.requestId} : {}),
      ...(englishDecision && typeof body.note === 'string' ? {originalAdoptionNote: body.note} : {}),
      confidence: proposal.confidence ?? null,
      impact,
      reopenStageIds: reopenGuess,
      atRevision: mutable.revision,
      recordedAt,
      ...extra,
    });
    if (route === 'presentation') {
      const columns = proposal.presentation?.historyColumns ?? [];
      const currentColumns = mutable.presentation?.historyColumns ?? [];
      const normalized = [...columns];
      if (JSON.stringify([...normalized].sort()) !== JSON.stringify([...currentColumns].sort())) {
        throw fail('FEEDBACK_PROPOSAL_INVALID', "Display columns must be a permutation of the current columns, with the same set.", {currentColumns, proposedColumns: columns});
      }
      mutable.presentation = {...mutable.presentation, historyColumns: normalized.slice(0, 64)};
      const decision = {
        id: decisionIdFor(mutable),
        op: 'scopeChange',
        authority: {source: 'user', role: 'business_owner', scopeId: mutable.scope?.id ?? null},
        basisSourceIds: [],
        note: feedbackNoteOf(proposal, body, englishDecision),
        atRevision: mutable.revision,
        recordedAt,
      };
      mutable.decisions = [...(mutable.decisions ?? []), decision];
      pushSpaceEvent(mutable, {
        kind: 'space_presentation_changed',
        decisionId: decision.id,
        presentation: clone(mutable.presentation),
        atRevision: mutable.revision,
        recordedAt,
      });
      recheck();
      feedbackEvent({decisionId: decision.id, presentation: clone(mutable.presentation)});
      result = {applied: true, route, decisionId: decision.id, presentation: clone(mutable.presentation)};
      return;
    }
    const hole = requireHole(mutable, proposal.holeId);
    if (route === 'decision') {
      validateHoleValue(hole, proposal.value);
      const status = effectiveStatusFor(mutable, hole);
      const op = status === 'resolved' ? 'replace' : 'confirm';
      const decision = {
        id: decisionIdFor(mutable),
        op,
        holeId: hole.id,
        value: clone(proposal.value),
        authority: buildAuthority(mutable, hole),
        ...(proposal.origin ? {origin:proposal.origin} : {}),
        basisSourceIds: sourceIdsFor(mutable, hole.basis),
        note: feedbackNoteOf(proposal, body, englishDecision),
        atRevision: mutable.revision,
        recordedAt,
      };
      mutable.decisions = [...(mutable.decisions ?? []), decision];
      syncHoleFromHistory(mutable, hole);
      pushSpaceEvent(mutable, {
        kind: 'space_decision',
        op,
        decisionId: decision.id,
        holeId: hole.id,
        value: clone(proposal.value),
        source: 'feedback',
        atRevision: mutable.revision,
        recordedAt,
      });
      recheck();
      feedbackEvent({decisionId: decision.id, holeId: hole.id, value: clone(proposal.value), op});
      result = {applied: true, route, decision: clone(decision), holeId: hole.id, value: clone(proposal.value)};
      return;
    }
    // defer：复用既有延期规则（目标阶段更晚 + 当前/更早阶段必须义务未禁止延期）。
    const targetStage = requireStage(mutable, proposal.targetStageId);
    const currentStage = stageById(mutable, hole.targetStageId);
    if (currentStage && (targetStage.order ?? 0) <= (currentStage.order ?? 0)) {
      throw fail('FEEDBACK_PROPOSAL_INVALID', `Deferral target ${targetStage.id} must be later than ${currentStage.id}`, {targetStageId: targetStage.id});
    }
    const obligationMap = new Map();
    for (const obligation of mutable.seeds?.obligations ?? []) obligationMap.set(obligation.id, obligation);
    for (const obligation of computation.closure?.obligations ?? []) obligationMap.set(obligation.id, obligation);
    for (const stage of orderedStages(mutable)) {
      if (currentStage && (stage.order ?? 0) > (currentStage.order ?? 0)) continue;
      for (const obligationId of stage.mandatoryObligationIds ?? []) {
        const obligation = obligationMap.get(obligationId);
        if (obligation?.targetId !== hole.id) continue;
        if (!(stage.deferrableObligationIds ?? []).includes(obligationId)) {
          throw fail('FEEDBACK_PROPOSAL_INVALID', `Hole ${hole.id} is required by stage ${stage.id} through required obligation ${obligationId} and cannot be deferred.`, {holeId: hole.id});
        }
      }
    }
    const decision = {
      id: decisionIdFor(mutable),
      op: 'defer',
      holeId: hole.id,
      targetStageId: targetStage.id,
      authority: buildAuthority(mutable, hole),
      basisSourceIds: sourceIdsFor(mutable, hole.basis),
      note: feedbackNoteOf(proposal, body, englishDecision),
      atRevision: mutable.revision,
      recordedAt,
    };
    mutable.decisions = [...(mutable.decisions ?? []), decision];
    syncHoleFromHistory(mutable, hole);
    pushSpaceEvent(mutable, {
      kind: 'space_decision',
      op: 'defer',
      decisionId: decision.id,
      holeId: hole.id,
      targetStageId: targetStage.id,
      source: 'feedback',
      atRevision: mutable.revision,
      recordedAt,
    });
    recheck();
    feedbackEvent({decisionId: decision.id, holeId: hole.id, targetStageId: targetStage.id});
    result = {applied: true, route, decision: clone(decision), holeId: hole.id, targetStageId: targetStage.id};
  });
  resetViewCache(projectDir);
  return {action: 'apply-feedback', ...result, proposalHash: body.proposalHash, impact};
}

// ---------------------------------------------------------------------------
// P0-4：交付包导出（export-delivery）。
// ---------------------------------------------------------------------------
export const MAX_DELIVERIES = 20;

function deliveryDir(projectDir) {
  return path.join(spaceDir(projectDir), 'delivery');
}

function listDeliveryFiles(projectDir) {
  const dir = deliveryDir(projectDir);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(name => /^delivery-.+\.json$/.test(name))
    .map(name => ({name, absolute: path.join(dir, name)}))
    .map(entry => ({...entry, mtimeMs: fs.statSync(entry.absolute).mtimeMs}))
    .sort((left, right) => left.mtimeMs - right.mtimeMs);
}

function pruneDeliveries(projectDir) {
  const files = listDeliveryFiles(projectDir);
  const excess = files.length - MAX_DELIVERIES;
  for (let index = 0; index < excess; index += 1) {
    try {
      fs.rmSync(files[index].absolute, {force: true});
    } catch {
      // 审计文件清理是尽力而为；失败不阻塞导出。
    }
  }
}

function actionExportDelivery(projectDir, body) {
  const record = readSpaceRecord(projectDir);
  if (!record) throw fail('SPACE_NOT_FOUND', 'This project has no requirement space');
  const space = record.space;
  const computation = getComputation(projectDir, space);
  const built = buildDeliveryBundle({
    space,
    stageId: typeof body.stageId === 'string' && body.stageId ? body.stageId : null,
    now: nowIso(),
    computation,
  });
  if (!built.ok) {
    const first = built.blockers[0] ?? {code: 'DELIVERY_PACKAGE_INVALID', message: "The delivery package could not be generated."};
    throw fail(first.code, first.message, {blockers: built.blockers});
  }
  const bundle = built.bundle;
  const dir = deliveryDir(projectDir);
  fs.mkdirSync(dir, {recursive: true});
  const revision = space.revision ?? record.revision;
  let index = 1;
  let filePath = path.join(dir, `delivery-${revision}-${index}.json`);
  while (fs.existsSync(filePath)) {
    index += 1;
    filePath = path.join(dir, `delivery-${revision}-${index}.json`);
  }
  try {
    writeJsonAtomic(filePath, bundle);
  } catch (error) {
    throw fail('SPACE_INTERNAL', `The delivery package could not be written: ${String(error?.message ?? error)}`);
  }
  pruneDeliveries(projectDir);
  const downloadName = path.basename(filePath);
  const file = path.relative(projectDir, filePath).split(path.sep).join('/');
  const recordedAt = nowIso();
  writeTransaction(projectDir, body, mutable => {
    pushSpaceEvent(mutable, {
      kind: 'space_delivery_exported',
      file,
      downloadName,
      artifactId: bundle.artifact?.id ?? null,
      stageId: bundle.artifact?.stageId ?? null,
      spaceRevision: revision,
      packageRevision: bundle.packageV4?.revision ?? null,
      specHash: bundle.packageV4?.pins?.specHash ?? bundle.candidate?.specHash ?? null,
      checks: clone(bundle.checks),
      hash: bundle.hash ?? null,
      recordedAt,
      atRevision: mutable.revision,
    });
  });
  resetViewCache(projectDir);
  return {
    action: 'export-delivery',
    bundle,
    file,
    downloadName,
    checks: clone(bundle.checks),
    hash: bundle.hash ?? null,
  };
}

// ---------------------------------------------------------------------------
// Public write API.
// ---------------------------------------------------------------------------
const ASYNC_ACTIONS = Object.freeze(new Set(['draft-space', 'ai-assist', 'feedback', 'prototype-execute', 'advance', 'accept-baseline', 'update-interpretation', 'repair-readback', 'apply-repair']));
const HCI_ACTION_NAMES = Object.freeze(['prototype-execute', 'advance', 'accept-baseline', 'update-interpretation', 'repair-readback', 'apply-repair']);

/** HCI 动作按需加载 workbench-service（避免 core 未就绪时影响既有 space 模块加载）。 */
function dispatchHciAction(name, projectDir, body, context) {
  return import('./hci/workbench-service.mjs').then(module => {
    const handler = module?.hciActionHandlers?.[name];
    if (typeof handler !== 'function') throw fail('HCI_VIEW_FAILED', "HCI action " + name + " is unavailable.");
    return handler(projectDir, body, context ?? {});
  });
}

const ACTION_HANDLERS = {
  initialize: actionInitialize,
  select: actionSelect,
  confirm: actionConfirm,
  replace: actionReplace,
  defer: actionDefer,
  retract: actionRetract,
  probe: actionProbe,
  'check-stage': actionCheckStage,
  'emit-stage': actionEmitStage,
  'record-evidence': actionRecordEvidence,
  'change-presentation': actionChangePresentation,
  reset: actionReset,
  'review-source': actionReviewSource,
  'draft-space': actionDraftSpace,
  'install-draft': actionInstallDraft,
  'ai-assist': actionAiAssist,
  feedback: actionFeedback,
  'apply-feedback': actionApplyFeedback,
  'export-delivery': actionExportDelivery,
  ...Object.fromEntries(HCI_ACTION_NAMES.map(name => [name, (projectDir, body, context) => dispatchHciAction(name, projectDir, body, context)])),
};

/** 供 hci/workbench-service.mjs 复用的内部接缝（不对外承诺稳定，仅供 HCI 模块）。 */
export const spaceInternalApi = Object.freeze({
  readSpaceView,
  aiConfig: spaceAiConfig,
  computation: (projectDir, space) => getComputation(projectDir, space),
  stageComputations: (projectDir, space, computation) => stageComputations(projectDir, space, computation),
  writeTransaction: (projectDir, body, mutator) => writeTransaction(projectDir, body, mutator),
  pushEvent: (space, event) => pushSpaceEvent(space, event),
  resetViewCache: (projectDir) => resetViewCache(projectDir),
  runAction: (name, projectDir, body, context = {}) => ACTION_HANDLERS[name](projectDir, body, {trustedUser: true, modelClient: null, selection: {}, ...context}),
});

export const ACTION_BODY_FIELDS = Object.freeze({
  initialize: ['templateId'],
  select: ['holeId', 'value', 'note'],
  confirm: ['holeId', 'value', 'note'],
  replace: ['holeId', 'value', 'note'],
  defer: ['holeId', 'targetStageId', 'note'],
  retract: ['decisionId', 'note'],
  probe: ['trajectoryId', 'assignment', 'note'],
  'check-stage': ['stageId'],
  'emit-stage': ['stageId'],
  'record-evidence': ['stageId', 'checks'],
  'change-presentation': ['presentation', 'note'],
  reset: [],
  'draft-space': ['text', 'maxAttempts', 'requireProposedAssignment', 'compactRecovery', 'profileId'],
  'install-draft': ['draft', 'expectedDraftHash', 'meta'],
  'ai-assist': ['task', 'holeId', 'answerText'],
  'review-source': ['obligationId', 'decision', 'note'],
  feedback: ['text', 'context'],
  'apply-feedback': ['adoptionRequestId', 'proposal', 'proposalHash', 'note', 'baseWorkingRevision', 'baseWorkingHash'],
  'export-delivery': ['stageId'],
  'prototype-execute': ['operation', 'queryId', 'session'],
  advance: ['stageIds'],
  'accept-baseline': ['stageIds', 'capabilityIds', 'note', 'expectedWorkingHash', 'acceptedBy', 'expectedGovernanceRevision'],
  'update-interpretation': ['obligationId', 'text', 'note'],
  'repair-readback': ['requirementId', 'contractId', 'policyChoice'],
  'apply-repair': ['proposal', 'proposalHash', 'baseWorkingRevision', 'baseWorkingHash', 'policyChoice', 'note'],
});
const COMMON_BODY_FIELDS = Object.freeze(['action', 'expectedRevision']);

export function performSpaceAction(projectDir, body, {trustedUser = false, modelClient = null, selection = {}, draftRecovery = null, guardRepair = null, sourceBundle = null, feedbackScope = null, feedbackCandidateId = null, canonicalNarrative = false, narrativeGate = 'strict',routeAuthor=null,requirementsWorkflow=null,assertCurrent=null,requestId=null,workflowAttempt=0,deferredQuestions} = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw fail('SPACE_ACTION_INVALID', 'A space action body must be a plain JSON object');
  }
  const action = body.action;
  if (typeof action !== 'string' || !Object.hasOwn(ACTION_HANDLERS, action)) {
    throw fail('SPACE_ACTION_INVALID', `Unknown space action ${String(action)}; expected one of ${Object.keys(ACTION_HANDLERS).join(', ')}`, {action: action ?? null});
  }
  const allowedFields = new Set([...COMMON_BODY_FIELDS, ...(ACTION_BODY_FIELDS[action] ?? [])]);
  const unknownFields = Object.keys(body).filter(key => !allowedFields.has(key));
  if (unknownFields.length) {
    throw fail('SPACE_ACTION_INVALID', `Unknown field(s) for ${action}: ${unknownFields.join(', ')}`, {action, unknownFields});
  }
  if (!trustedUser) throw fail('SPACE_TRUSTED_ONLY', 'Space write actions require a trusted user session');
  const context = {trustedUser, modelClient, selection, draftRecovery, guardRepair, sourceBundle, feedbackScope, feedbackCandidateId, canonicalNarrative, narrativeGate: normalizeNarrativeGate(narrativeGate),routeAuthor,requirementsWorkflow,assertCurrent,requestId,workflowAttempt,deferredQuestions};
  const finish = dispatchedResult => {
    const result = dispatchedResult;
    const view = readSpaceView(projectDir, {selection, modelClient});
    if (view && view.schema === SPACE_VIEW_SCHEMA) {
      // Expose the freshly computed reopen plan on the result as well (§9.2/§9.3).
      if (['retract', 'replace', 'change-presentation', 'apply-feedback'].includes(action)) result.reopenPlan = clone(view.reopenPlan);
      // check-stage 返回的 readiness 必须包含本次持久化证据后的状态（§11.3）。
      if (action === 'check-stage') {
        result.readiness = clone((view.stages ?? []).find(entry => entry.id === result.stageId)?.readiness ?? null);
      }
      result.revision = view.revision;
      result.spaceId = view.spaceId;
      result.viewRevision = view.revision;
    }
    return {result, view};
  };
  if (ASYNC_ACTIONS.has(action)) {
    // 同步动作保持同步返回值（兼容既有调用方）；只有真正调用模型的动作用 Promise。
    return Promise.resolve(ACTION_HANDLERS[action](projectDir, body, context)).then(finish);
  }
  return finish(ACTION_HANDLERS[action](projectDir, body, context));
}

export {ACTION_HANDLERS as SPACE_ACTION_HANDLERS};
