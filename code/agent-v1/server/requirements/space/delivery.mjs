// space/delivery.mjs — P0-4 交付包（P0-CONTRACT §5.1）。
//
// 从已放行阶段产物生成 `aisep-space-delivery/1` 交付包：确认唯一有效候选、来源台账
// 全部审阅、阶段 Ready，然后用候选已编译的 `specification` 调既有
// `buildRequirementsPackageV4` 并用 `verifyRequirementsPackageV4` 独立校验。
// 本模块是纯函数：不写文件；文件落盘与事件由 service 负责。
import {canonicalHash} from '../identity.mjs';
import {buildRequirementsPackageV4, verifyRequirementsPackageV4} from '../package-v4.mjs';
import {buildCandidateSpecification, buildCandidates} from './materialize.mjs';
import {deriveObligationClosure} from './closure.mjs';
import {spaceIdentity} from './schema.mjs';
import {checkStageStability} from './stability.mjs';
import {
  buildStageContract,
  checkReady,
  effectiveHoleStatus,
  holeById,
  orderedStages,
  resolvedValue,
  stageById,
} from './stage.mjs';

export const DELIVERY_SCHEMA = 'aisep-space-delivery/1';
export const DELIVERY_FILE_SCHEMA = 'aisep-space-delivery-file/1';

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const blocker = (code, message, extra = {}) => ({code, message, ...extra});

function sourceLedgerSummary(space) {
  const ledger = space?.sourceLedger;
  if (!isPlainObject(ledger)) return null;
  return {
    schema: typeof ledger.schema === 'string' ? ledger.schema : 'aisep-rdl-source-ledger/1',
    inputTextHash: ledger.inputTextHash ?? null,
    coverage: clone(ledger.coverage ?? null),
    coverageHash: ledger.coverageHash ?? null,
    clauses: (ledger.clauses ?? []).map(clause => ({
      id: clause.id,
      text: clause.text,
      start: clause.start ?? null,
      end: clause.end ?? null,
      sourceIds: [...(clause.sourceIds ?? [])],
      obligationIds: [...(clause.obligationIds ?? [])],
    })),
    obligations: (ledger.obligations ?? []).map(obligation => ({
      id: obligation.id,
      clauseId: obligation.clauseId ?? null,
      kind: obligation.kind ?? null,
      text: obligation.text ?? '',
      targetStageId: obligation.targetStageId ?? null,
      basis: [...(obligation.basis ?? [])],
      status: obligation.status ?? 'pending_review',
      reviewedAt: obligation.reviewedAt ?? null,
      reviewer: obligation.reviewer ?? null,
      note: obligation.note ?? '',
    })),
  };
}

function sourceCovered(space) {
  const ledger = space?.sourceLedger;
  if (!isPlainObject(ledger)) return {covered: true, legacy: true, blockers: []};
  const obligations = Array.isArray(ledger.obligations) ? ledger.obligations : [];
  const uncovered = Array.isArray(ledger.coverage?.uncoveredClauseIds) ? ledger.coverage.uncoveredClauseIds : [];
  const blockers = [];
  for (const clauseId of uncovered) {
    blockers.push(blocker('DELIVERY_SOURCE_REVIEW_PENDING', `Source coverage is incomplete: clause ${clauseId} is not covered by any source text.`, {clauseId}));
  }
  for (const obligation of obligations) {
    if (obligation?.status === 'confirmed') continue;
    blockers.push(blocker('DELIVERY_SOURCE_REVIEW_PENDING', `Source obligation ${obligation?.id} is not confirmed by the user (current: ${String(obligation?.status)})`, {obligationId: obligation?.id ?? null}));
  }
  return {covered: blockers.length === 0, legacy: false, blockers};
}

function activeHoles(space) {
  const values = new Map();
  for (const hole of space?.holes ?? []) {
    const value = resolvedValue(space, hole);
    if (value !== undefined) values.set(hole.id, value);
  }
  return (space?.holes ?? []).filter(hole => {
    if (hole.status === 'out_of_scope') return false;
    if (!hole.activeWhen) return true;
    if (!values.has(hole.activeWhen.holeId)) return true; // potentially active until proven otherwise
    return JSON.stringify(values.get(hole.activeWhen.holeId)) === JSON.stringify(hole.activeWhen.equals);
  });
}

function artifactSummary(artifact) {
  if (!isPlainObject(artifact)) return null;
  return {
    id: artifact.id,
    stageId: artifact.stageId,
    status: artifact.status,
    deliveryTask: artifact.deliveryTask ?? '',
    spaceHash: artifact.spaceHash ?? null,
    universeHash: artifact.universeHash ?? null,
    stageContractHash: artifact.stageContractHash ?? null,
    projectionHash: artifact.projectionHash ?? null,
    sourceLedgerHash: artifact.sourceLedgerHash ?? null,
    sourceCoverage: clone(artifact.sourceCoverage ?? null),
    evidenceIds: [...(artifact.evidenceIds ?? [])],
    decisionIds: [...(artifact.decisionIds ?? [])],
    residualHoleIds: [...(artifact.residualHoleIds ?? [])],
    residualObligationIds: [...(artifact.residualObligationIds ?? [])],
    finalChecklist: clone(artifact.finalChecklist ?? null),
    contracts: clone(artifact.contracts ?? null),
    emittedAt: artifact.emittedAt ?? null,
    revision: artifact.revision ?? null,
  };
}

/**
 * 构建交付包（§5.1）。纯函数，不写文件。
 * @param {{space:object, stageId?:string|null, now?:string, computation?:object, stabilityByStage?:object}} options
 * @returns {{ok:boolean, bundle:object|null, blockers:Array}}
 */
export function buildDeliveryBundle({space, stageId = null, now = null, computation = null, stabilityByStage = null} = {}) {
  if (!isPlainObject(space) || space.schema !== 'aisep-rdl-space/1') {
    return {ok: false, bundle: null, blockers: [blocker('DELIVERY_NO_ARTIFACT', "A delivery bundle requires a requirements space that has passed Ready.")]};
  }
  const generatedAt = typeof now === 'string' && Number.isFinite(Date.parse(now)) ? now : new Date().toISOString();
  const artifacts = Array.isArray(space.artifacts) ? space.artifacts.filter(item => isPlainObject(item) && item.schema === 'aisep-rdl-stage-artifact/1') : [];
  const artifact = stageId
    ? [...artifacts].reverse().find(item => item.stageId === stageId) ?? null
    : artifacts.length ? artifacts[artifacts.length - 1] : null;
  if (!artifact) {
    return {ok: false, bundle: null, blockers: [blocker('DELIVERY_NO_ARTIFACT', stageId ? `Stage ${stageId} has no released stage artifact.` : "The space has no released stage artifacts.")]};
  }
  const identity = computation?.identity ?? spaceIdentity(space);
  let candidates = computation?.candidates ?? null;
  if (!candidates) {
    try {
      const maxCandidates = space?.universe?.maxCandidates ?? 4096;
      candidates = buildCandidates(space, {maxCandidates, maxMaterializations: maxCandidates});
    } catch (error) {
      return {ok: false, bundle: null, blockers: [blocker('DELIVERY_NEEDS_UNIQUE_CANDIDATE', `Candidate materialization failed: ${String(error?.message ?? error)}`)]};
    }
  }
  const closure = computation?.closure ?? deriveObligationClosure(space, candidates);
  const stage = stageById(space, artifact.stageId);
  const contract = buildStageContract(space, artifact.stageId, closure);
  const stability = stabilityByStage?.[artifact.stageId] ?? checkStageStability({
    space,
    candidates,
    stageContract: contract,
    universeHash: identity.universeHash,
  });
  const readiness = checkReady({
    space,
    stageContract: contract,
    closure,
    stability,
    evidence: space.evidence,
    candidates,
    identity,
  });
  const blockers = [];
  if (!readiness.ready) {
    blockers.push(blocker('DELIVERY_NOT_READY', `Stage ${artifact.stageId} does not currently satisfy Ready (${readiness.blockers.map(entry => entry.code).slice(0, 5).join(', ') || "unknown reason"})`, {readiness: clone(readiness)}));
  }
  const unresolved = activeHoles(space).filter(hole => effectiveHoleStatus(space, hole.id) !== 'resolved');
  const validIds = candidates.validCandidateIds ?? [];
  if (unresolved.length || validIds.length !== 1) {
    blockers.push(blocker(
      'DELIVERY_NEEDS_UNIQUE_CANDIDATE',
      unresolved.length
        ? `There are ${unresolved.length} unresolved active holes: ${unresolved.map(hole => hole.id).join(', ')}`
        : `A delivery bundle requires exactly one valid candidate; current count: ${validIds.length} candidates.`,
      {residualHoleIds: unresolved.map(hole => hole.id), validCandidateCount: validIds.length},
    ));
  }
  const coverage = sourceCovered(space);
  if (!coverage.covered) blockers.push(...coverage.blockers);
  if (blockers.length) return {ok: false, bundle: null, blockers};

  const candidate = (candidates.candidates ?? []).find(entry => entry.id === validIds[0]) ?? null;
  if (!candidate) return {ok: false, bundle: null, blockers: [blocker('DELIVERY_NEEDS_UNIQUE_CANDIDATE', `The sole valid candidate ${validIds[0]} is not in the candidate list.`)]};
  const specification = candidate.specification ?? buildCandidateSpecification(candidate);
  let packageV4 = null;
  let verified = null;
  try {
    packageV4 = buildRequirementsPackageV4(
      {revision: space.revision},
      {revision: space.revision, generatedAt, specification, stage: 'draft'},
    );
    verified = verifyRequirementsPackageV4(packageV4);
  } catch (error) {
    return {
      ok: false,
      bundle: null,
      blockers: [blocker('DELIVERY_PACKAGE_INVALID', `package-v4 construction/validation failed: ${String(error?.message ?? error)}`, {
        diagnostics: clone(Array.isArray(error?.diagnostics) ? error.diagnostics : []).slice(0, 20),
      })],
    };
  }
  const packageVerified = verified?.valid === true;
  if (!packageVerified) {
    return {
      ok: false,
      bundle: null,
      blockers: [blocker('DELIVERY_PACKAGE_INVALID', "package-v4 failed independent validation.", {
        diagnostics: clone((verified?.diagnostics ?? []).filter(item => item?.severity === 'error')).slice(0, 20),
      })],
    };
  }
  const queryModuleCompiled = candidate.queryModule ? candidate.queryModuleHash !== null : true;
  const bundle = {
    schema: DELIVERY_SCHEMA,
    generatedAt,
    space: {
      id: space.id,
      revision: space.revision,
      spaceHash: identity.spaceHash,
      universeHash: identity.universeHash,
      sourceSetHash: identity.sourceSetHash,
      scopeHash: identity.scopeHash,
      knowledgeHash: identity.knowledgeHash,
      stageContractHash: artifact.stageContractHash ?? contract.contractHash ?? null,
    },
    artifact: artifactSummary(artifact),
    sourceLedger: sourceLedgerSummary(space),
    candidate: {
      id: candidate.id,
      assignment: clone(candidate.assignment ?? {}),
      modelHash: candidate.modelHash ?? null,
      queryModuleHash: candidate.queryModuleHash ?? null,
      specHash: candidate.specHash ?? candidate.specIdentity?.specHash ?? null,
    },
    evidenceIds: [...(artifact.evidenceIds ?? [])],
    decisionIds: [...(artifact.decisionIds ?? [])],
    residualObligationIds: [...(artifact.residualObligationIds ?? [])],
    packageV4,
    checks: {
      packageVerified: true,
      sourceCovered: true,
      sourceCoverageLegacy: coverage.legacy === true,
      uniqueCandidate: true,
      queryModuleCompiled,
    },
  };
  bundle.hash = canonicalHash({schema: DELIVERY_SCHEMA, generatedAt: null, space: bundle.space, artifact: bundle.artifact, candidate: bundle.candidate, packagePins: packageV4.pins ?? null});
  return {ok: true, bundle, blockers: []};
}

export {clone as _clone};
