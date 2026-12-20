import fs from 'node:fs';
import path from 'node:path';
import {nowIso, writeJsonAtomic} from '../../../store.mjs';
import {canonicalHash} from '../../identity.mjs';
import {evaluateSpaceKnowledge, planSpaceKnowledgeMigration, SPACE_KNOWLEDGE_PINS} from '../knowledge-bridge.mjs';
import {projectReadbackBinding, summarizeProjectReadbackBinding} from '../knowledge-bridge/workbench-bindings.mjs';
import {buildCandidates} from '../materialize.mjs';
import {prepareWorkbenchRelation, relationOptions} from '../knowledge-bridge/workbench-relation.mjs';
import {captureReadbackContract, discoverReadbackReviews, readbackResidual, relationPermissionBlocks,
  summarizeReadbackReview} from '../knowledge-bridge/workbench-readback.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {runSpaceKnowledgeMaintenanceChecks} from '../knowledge-bridge/maintenance-runner.mjs';
import {createSpaceKnowledgeMaintenance} from '../knowledge-maintenance.mjs';
import {mutateSpaceRecord, readSpaceRecord, readSpaceSnapshot, spaceDir} from '../space-store.mjs';
import {requirementsReleaseReadbackGrants} from '../requirements-release.mjs';
import {resolveScenarioApplicability} from '../requirements-release/scenario-applicability.mjs';
import {workingIdentity} from './governance.mjs';

const fail = (status, code, message) => Object.assign(new Error(message), {status, code});
const pinOf = ({id, version, hash}) => ({id, version, hash});
const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const readbackFile = (projectDir, working) => path.join(spaceDir(projectDir), 'requirements-release', 'readback-reviews', `${working.revision}.${working.hash}.json`);
function readReview(projectDir, working) {
  try { return JSON.parse(fs.readFileSync(readbackFile(projectDir, working), 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
const reads = (source, fieldId) => (source?.op === 'field' && source.id === fieldId) ||
  (source?.op === 'list' && source.items.length === 1 && source.items[0].op === 'record' &&
    Object.keys(source.items[0].fields).length === 1 && source.items[0].fields.value?.op === 'field' && source.items[0].fields.value.id === fieldId);

function confirmedSources(raw, authorization) {
  const reviews = [...(authorization?.sourceReviews ?? []), ...(authorization?.sourceReview ? [authorization.sourceReview] : [])];
  const confirmed = new Set(reviews.flatMap(review => review.reviewed.filter(item => item.disposition === 'confirmed').map(item => item.obligationId)));
  return new Set((raw?.sourceLedger?.obligations ?? []).filter(item => confirmed.has(item.id)).flatMap(item => item.basis));
}

function grantsFor(raw, authorization, bindings) {
  if (!raw || !authorization?.permissionAcceptance?.length) return {};
  return requirementsReleaseReadbackGrants({inputSpace: raw, bindings, permissionAcceptance: authorization.permissionAcceptance,
    assignment: authorization.assignment});
}

export function createRequirementsKnowledgeWorkbench({dataRoot, sourceCatalog}) {
  const maintenance = createSpaceKnowledgeMaintenance({dataRoot, sourceCatalog, runChecks: runSpaceKnowledgeMaintenanceChecks});
  function projectState(projectDir) {
    const space = readSpaceRecord(projectDir)?.space;
    if (!space) return {space: null, pins: [], raw: null, baseline: null, lastReceipt: null};
    // Adoption is recorded in the same Space transaction as the projected work version.
    const adopted = space.events.findLast(event => ['space_knowledge_adopted', 'space_knowledge_reprojected'].includes(event.kind));
    const restored = space.events.findLast(event => event.kind === 'space_work_restored');
    const restoreSnapshot = restored && (!adopted || space.events.indexOf(restored) > space.events.indexOf(adopted))
      ? readSpaceSnapshot(projectDir, restored.sourceRevision)?.space : null;
    const latest = restoreSnapshot ? restoreSnapshot.events.findLast(event => ['space_knowledge_adopted', 'space_knowledge_reprojected'].includes(event.kind)) : adopted;
    const receipt = latest?.receipt ?? null;
    const working = workingIdentity(space);
    const matches = !latest || latest.projectedSemantic === working.hash;
    const raw = latest ? matches ? latest.inputSpace : null : space;
    const pins = receipt?.newPins ?? [];
    const authorization = readReview(projectDir, working) ?? latest?.authorization ?? null;
    const bindings = authorization?.bindings ?? latest?.bindings ?? trustedBindings(raw);
    const applicabilityFacts = latest?.applicabilityFacts ?? {};
    const readbackGrants = grantsFor(raw, authorization, bindings);
    const contract = authorization?.readbackContract;
    const readbackContract = contract && same(working, contract.working) ? contract : null;
    return {space, pins, raw, bindings, applicabilityFacts, readbackGrants, authorization, readbackContract, lastReceipt: receipt,
      baseline: {...working, pins, bindingHash: canonicalHash({bindings, readbackGrants, applicabilityFacts,
        readbackContract, confirmedSources: [...confirmedSources(raw, authorization)].sort()})}};
  }
  function projectRead(projectDir) {
    const catalog = maintenance.catalog();
    const {space, pins, raw, bindings, applicabilityFacts, readbackGrants, baseline, lastReceipt, authorization, readbackContract} = projectState(projectDir);
    const evaluation = raw && pins.length ? evaluateSpaceKnowledge({space: raw, pins, bindings, applicabilityFacts, readbackGrants, catalog}) : null;
    const blocked = space && !raw ? [{code: 'KNOWLEDGE_REBIND_REQUIRED', message: '工作版已变化，需要重新核对项目绑定。'}] : [];
    const candidate = raw && chooseWorkingCandidate(buildCandidates(raw), raw);
    const relations = raw && relationOptions(raw, candidate, bindings, confirmedSources(raw, authorization));
    const readback = raw && discoverReadbackReviews({space: raw, candidate, working: workingIdentity(space), bindings, contract: readbackContract});
    return {baseline, pins, availableUpgrades: catalog.list().releases.filter(item => !pins.some(pin => pin.hash === item.hash)).map(item => ({...pinOf(item), title: item.title})),
      retainedDecisions: space?.decisions ?? [], residual: [...(evaluation?.residual ?? []), ...blocked], lastReceipt,
      bindingSummaries: raw ? bindings.filter(binding => !binding.referenceOnly).map(binding => summarizeProjectReadbackBinding(raw, binding)) : [],
      readbackReview: {proposals: readback ? readback.proposals.map(item => item.projection) : [], residual: readback?.residual ?? blocked},
      relationOptions: relations ? {...relations, permissionBlocks: candidate ? relationPermissionBlocks(candidate, bindings) : []} : null,
      participation: evaluation?.verification ? {contributions: evaluation.contributions.filter(item => item.targetId).length,
        supportCount: Object.keys(evaluation.supports).length, scenarioRuns: evaluation.verification.scenarioRuns} : null};
  }
  function readbackWrite(projectDir, state, body, context, catalog) {
    const allowedKeys = new Set(['action', 'expectedBaseline', 'proposalId', 'valueSemantics',
      ...(body.action === 'confirm-readback-review' ? ['reviewHash'] : [])]);
    if (Object.keys(body).some(key => !allowedKeys.has(key))) {
      throw fail(400, 'KNOWLEDGE_READBACK_REQUEST_INVALID', '回看审阅以本期规格已采证的原查询、字段和独立预期为准。');
    }
    const {space, raw, bindings, baseline, readbackContract, applicabilityFacts, pins} = state;
    const candidate = chooseWorkingCandidate(buildCandidates(raw), raw);
    const reviews = discoverReadbackReviews({space: raw, candidate, working: workingIdentity(space), bindings, contract: readbackContract});
    const proposal = reviews.proposals.find(item => item.projection.id === body.proposalId);
    const summary = summarizeReadbackReview(proposal, body.valueSemantics);
    const stages = readbackStages(raw);
    const residual = !proposal ? (reviews.residual.length ? reviews.residual : [readbackResidual('READBACK_EXPECTATION_REQUIRED')])
      : !summary ? [readbackResidual('READBACK_VALUE_SEMANTICS_REQUIRED')]
      : !stages.behavior || !stages.validation ? [readbackResidual('READBACK_STAGE_BINDING_REQUIRED')] : [];
    const reviewHash = residual.length ? null : canonicalHash({baseline, summary});
    if (body.action === 'prepare-readback-review') return reviewHash ? {status: 'ready', baseline, reviewHash, summary}
      : {status: 'unknown', baseline, residual};
    if (context.trustedUser !== true) throw fail(403, 'KNOWLEDGE_READBACK_WRITE_FORBIDDEN', '需要业务负责人明确确认。');
    if (!reviewHash || reviewHash !== body.reviewHash) throw fail(409, 'KNOWLEDGE_READBACK_REVIEW_STALE', '请重新审阅当前版本的回看摘要。');

    const {entityId, fieldId, queryId, allowedRoleIds, sources} = summary;
    const {basis, valueType, approval, collectionReadback} = proposal;
    const scopeId = raw.scope.id;
    const suffix = canonicalHash([scopeId, entityId, fieldId, queryId]).slice(0, 24);
    const audienceId = `audience.readback.${canonicalHash(allowedRoleIds).slice(0, 24)}`;
    const choiceHoleId = `hole.project.readback.${suffix}`;
    const decisionRole = raw.stageContracts.find(stage => stage.id === stages.behavior).decisionAuthorityRole;
    const recordedAt = nowIso();
    const decision = {id: `decision.project.readback.${suffix}`, op: 'confirm', holeId: choiceHoleId, value: summary.valueSemantics,
      atRevision: space.revision, basisSourceIds: basis, authority: {source: 'user', role: decisionRole, scopeId},
      note: '业务负责人确认原查询、回看内容和独立验收预期。', recordedAt};
    const hole = {id: choiceHoleId, kind: 'value', valueType: 'enum', title: `${summary.fieldName}的回看取值`,
      question: '回看事件时保存的值还是当前值？', status: 'resolved', basis, affects: [], decisionRole, targetStageId: stages.behavior,
      domain: summary.valueOptions.map(option => ({...option, consequence: option.label})),
      resolution: {decisionId: decision.id, value: decision.value, recordedAt}};
    const binding = {id: `project.readback.${suffix}`, scopeId, entityId, fieldId, valueType, audienceId, stages,
      roleIds: allowedRoleIds, readbackQueryId: queryId, choiceHoleId, collectionReadback,
      sourceObligationIds: sources.map(item => item.obligationId)};
    const nextBindings = [...bindings, binding];
    const capabilities = [...raw.base.capabilities];
    if (!capabilities.some(item => item.kind === 'fact.persist' && item.fact === fieldId)) {
      capabilities.push({id: `capability.readback.persist.${suffix}`, kind: 'fact.persist', fact: fieldId, basis});
    }
    capabilities.push({id: `capability.readback.promise.${suffix}`, kind: 'fact.promised-later-observation', fact: fieldId, audience: audienceId, basis});
    const nextRaw = {...raw, revision: space.revision + 1, updatedAt: recordedAt, base: {...raw.base, capabilities},
      holes: [...raw.holes, hole], decisions: [...raw.decisions, decision]};
    const nextCandidate = chooseWorkingCandidate(buildCandidates(nextRaw), nextRaw);
    if (!nextCandidate) throw fail(422, 'KNOWLEDGE_READBACK_UNMATERIALIZABLE', '审阅后的工作版没有可验证方案。');
    const authorization = carryAuthorization(state.authorization, nextRaw, nextBindings, nextCandidate.assignment);
    delete authorization.readbackContract;
    const priorApproval = authorization.permissionAcceptance.find(item => item.operationId === queryId);
    const authorized = {...approval, readbackBindingIds: [...(priorApproval?.readbackBindingIds ?? []), binding.id]};
    authorization.permissionAcceptance = [...authorization.permissionAcceptance.filter(item => item !== priorApproval), authorized];
    const readbackGrants = grantsFor(nextRaw, authorization, nextBindings);
    // Prove the new binding independently before saving it. The user's pins are changed only by migration.
    const verified = evaluateSpaceKnowledge({space: nextRaw, pins: [SPACE_KNOWLEDGE_PINS.k1], bindings: nextBindings, applicabilityFacts, readbackGrants, catalog});
    if (!verified.verification || !verified.contributions.some(item => item.kind === 'readback-scenario' && item.bindingId === binding.id && item.targetId)) {
      throw fail(422, 'KNOWLEDGE_READBACK_PROOF_FAILED', '独立验收场景无法证明原查询和写入路径，请返回本期规格核对。');
    }
    const projected = pins.length ? evaluateSpaceKnowledge({space: nextRaw, pins, bindings: nextBindings, applicabilityFacts, readbackGrants, catalog}) : null;
    if (projected && !projected.verification) throw fail(422, 'KNOWLEDGE_READBACK_PROJECTION_BLOCKED', '回看审阅无法保留当前知识投影。');
    const next = projected?.space ?? nextRaw;
    mutateSpaceRecord(projectDir, {expectedRevision: space.revision}, current => ({...next, events: [...current.events, {
      id: `event.knowledge.readback.${nextRaw.revision}`, kind: 'space_knowledge_reprojected', receipt: state.lastReceipt,
      inputSpace: nextRaw, bindings: nextBindings, authorization, applicabilityFacts, projectedSemantic: workingIdentity(next).hash,
      readbackReviewHash: reviewHash, basisReviewId: readbackContract.reviewId, decisionId: decision.id, recordedAt,
    }]}));
    return {decision, project: projectRead(projectDir)};
  }
  function relationWrite(projectDir, state, body, context, catalog) {
    const raw = {...state.raw, revision: state.space.revision};
    const candidate = chooseWorkingCandidate(buildCandidates(raw), raw);
    const prepared = prepareWorkbenchRelation({space: raw, candidate, bindings: state.bindings, selection: body.selection,
      confirmedSources: confirmedSources(raw, state.authorization)});
    const permissionBlock = candidate && relationPermissionBlocks(candidate, state.bindings).find(item =>
      item.bindingId === body.selection?.bindingId && item.queryId === body.selection?.relatedQueryId);
    if (permissionBlock && body.action === 'prepare-relation-review') return {status: 'unknown', baseline: state.baseline, residual: [permissionBlock]};
    if (permissionBlock) throw fail(422, permissionBlock.code, permissionBlock.message);
    const {status, summary} = prepared;
    const reviewHash = summary ? canonicalHash({baseline: state.baseline, summary}) : null;
    if (body.action === 'prepare-relation-review') return {status, baseline: state.baseline, reviewHash,
      ...(summary ? {summary} : {residual: prepared.residual})};
    if (context.trustedUser !== true) throw fail(403, 'KNOWLEDGE_RELATION_WRITE_FORBIDDEN', '需要业务负责人明确确认。');
    if (!reviewHash || body.reviewHash !== reviewHash) throw fail(409, 'KNOWLEDGE_RELATION_REVIEW_STALE', '请重新审阅当前版本的关系摘要。');
    const {proposal, bindings, bindingId} = prepared;
    const {hole, decision: planned} = proposal.patch;
    const recordedAt = nowIso();
    const decision = {id: `decision.knowledge.relation.${reviewHash.slice(0, 24)}`, op: planned.op, holeId: planned.holeId, value: planned.value,
      atRevision: state.space.revision, basisSourceIds: planned.basisSourceIds, authority: {source: 'user', role: planned.requiredRole, scopeId: raw.scope.id},
      note: '业务负责人确认本版的业务关联与独立回看预期。', recordedAt};
    const resolved = {...hole.value, status: 'resolved', resolution: {decisionId: decision.id, value: decision.value, recordedAt}};
    const holes = hole.op === 'add' ? [...raw.holes, resolved] : raw.holes.map(item => item.id === resolved.id ? resolved : item);
    const nextRaw = {...raw, revision: proposal.target.revision, updatedAt: recordedAt, holes, decisions: [...raw.decisions, decision]};
    const nextCandidate = chooseWorkingCandidate(buildCandidates(nextRaw), nextRaw);
    if (!nextCandidate) throw fail(422, 'KNOWLEDGE_RELATION_UNMATERIALIZABLE', '审阅后的工作版没有可验证方案。');
    const authorization = carryAuthorization(state.authorization, nextRaw, bindings, nextCandidate.assignment);
    const readbackGrants = grantsFor(nextRaw, authorization, bindings);
    const applicabilityFacts = {...state.applicabilityFacts, [bindingId]: {...state.applicabilityFacts[bindingId], ...prepared.applicability}};
    const evaluated = evaluateSpaceKnowledge({space: nextRaw, pins: state.pins, bindings, applicabilityFacts, readbackGrants, catalog});
    if (!evaluated.verification) throw fail(422, 'KNOWLEDGE_RELATION_PROJECTION_BLOCKED', '审阅后的关系无法保留当前项目知识投影。');
    const next = evaluated.space;
    const receipt = state.lastReceipt;
    mutateSpaceRecord(projectDir, {expectedRevision: state.space.revision}, current => ({...next, events: [...current.events, {
      id: `event.knowledge.relation.${proposal.target.revision}`, kind: 'space_knowledge_reprojected', receipt,
      inputSpace: nextRaw, bindings, authorization, applicabilityFacts, projectedSemantic: workingIdentity(next).hash, relationReviewHash: reviewHash,
      decisionId: decision.id, recordedAt,
    }]}));
    return {decision, project: projectRead(projectDir)};
  }
  function projectWrite(projectDir, body, context = {}) {
    const catalog = maintenance.catalog();
    const state = projectState(projectDir);
    if (!state.raw || !state.baseline || !body.expectedBaseline || !same(state.baseline, body.expectedBaseline)) {
      throw fail(409, 'STALE_BASELINE', '工作版本、知识固定版本或项目绑定已变化。');
    }
    if (['prepare-readback-review', 'confirm-readback-review'].includes(body.action)) return readbackWrite(projectDir, state, body, context, catalog);
    if (['prepare-relation-review', 'confirm-relation-review'].includes(body.action)) return relationWrite(projectDir, state, body, context, catalog);
    if (state.lastReceipt?.id && body.action === 'adopt-migration' && state.lastReceipt.id === body.candidateId) {
      return {receipt: state.lastReceipt, project: projectRead(projectDir)};
    }
    const release = catalog.resolve(body.targetPin);
    const target = pinOf(release);
    const newPins = [...state.pins.filter(pin => pin.id !== target.id), target];
    const plan = planSpaceKnowledgeMigration({space: state.raw, oldPins: state.pins, newPins, bindings: state.bindings, applicabilityFacts: state.applicabilityFacts, readbackGrants: state.readbackGrants, catalog});
    const candidateId = `knowledge-migration.${canonicalHash({base: state.baseline, target, internal: plan.candidate.id}).slice(0, 24)}`;
    const actual = plan.newEvaluation.contributions.filter(item => item.targetId &&
      plan.newEvaluation.supports[item.obligationId]?.some(support => support.pin.hash === target.hash));
    const blockers = [];
    if (!actual.length) blockers.push({code: 'KNOWLEDGE_BINDING_REQUIRED', message: '当前版本没有已绑定且受支持的知识贡献。'});
    if (release.rules.some(rule => rule.emits?.includes('related-readback')) && !actual.some(item => item.kind === 'related-readback')) {
      const workingCandidate = chooseWorkingCandidate(buildCandidates(state.raw), state.raw);
      if (workingCandidate) blockers.push(...relationPermissionBlocks(workingCandidate, state.bindings));
    }
    const candidate = {id: candidateId, pins: plan.candidate.pins,
      eligibleForReview: !blockers.length && plan.candidate.eligibleForReview && Boolean(plan.newEvaluation.verification)};
    const preview = {status: blockers.length && !plan.conflicts.length ? 'unknown' : plan.status, baseline: state.baseline, candidate, impact: plan.impact, conflicts: plan.conflicts,
      retainedDecisions: plan.retainedDecisions, effectiveDecisions: plan.effectiveDecisions, residual: [...plan.residual, ...blockers], scope: state.space.scope};
    if (body.action === 'preview-migration') return preview;
    if (body.action !== 'adopt-migration' || body.candidateId !== candidateId || !candidate.eligibleForReview || plan.conflicts.length) {
      throw fail(422, 'KNOWLEDGE_MIGRATION_BLOCKED', '候选仍有冲突、缺少证据，或未完成影响检查。');
    }
    const next = plan.candidate.space;
    const working = workingIdentity(next);
    const receipt = {id: candidateId, oldPins: state.pins, newPins: candidate.pins, revision: state.space.revision + 1,
      scope: state.space.scope.id, adoptedAt: nowIso(), retainedDecisions: plan.effectiveDecisions, residual: plan.residual};
    mutateSpaceRecord(projectDir, {expectedRevision: state.space.revision}, current => ({...next, events: [...current.events, {
      id: `event.knowledge.${receipt.revision}`, kind: 'space_knowledge_adopted', receipt, inputSpace: state.raw, bindings: state.bindings, authorization: state.authorization, applicabilityFacts: state.applicabilityFacts, projectedSemantic: working.hash,
      recordedAt: receipt.adoptedAt,
    }]}));
    return {receipt, project: projectRead(projectDir)};
  }
  function sliceBase(projectDir, space) {
    const state = projectState(projectDir);
    if (!state.pins.length) return {raw: space};
    if (!state.raw) throw fail(409, 'KNOWLEDGE_REBIND_REQUIRED', '请核对现有知识固定版本后继续加入业务切片。');
    return {raw: state.raw, reproject(proposed) {
      const raw = {...proposed, events: []};
      const bindings = trustedBindings(raw);
      const result = evaluateSpaceKnowledge({space: raw, pins: state.pins, bindings, catalog: maintenance.catalog()});
      if (!result.verification) return {status: 'unknown', diagnostics: [...result.diagnostics, ...result.residual], retryable: true};
      return {status: 'review', candidateSpace: result.space, projection: {inputSpace: raw, bindings, receipt: state.lastReceipt,
        authorization: null, projectedSemantic: workingIdentity(result.space).hash}};
    }};
  }
  function prepareReview(projectDir, {space, candidate, handoff, permissionPolicies}) {
    let readbackHandoff = handoff;
    if (handoff.scenarioApplicabilityBindings?.length) {
      const projection = resolveScenarioApplicability({space, candidate, scenarios: handoff.specification.scenarios, bindings: handoff.scenarioApplicabilityBindings});
      if (!projection.ok) throw fail(409, 'KNOWLEDGE_SCENARIO_BINDINGS_STALE', '回看证据需要当前工作版已审且适用的场景。');
      readbackHandoff = {...handoff, specification: {...handoff.specification, scenarios: projection.activeScenarios}};
    }
    const state = projectState(projectDir);
    if (!state.raw) {
      if (state.pins.length) throw fail(409, 'KNOWLEDGE_REBIND_REQUIRED', '请重新核对工作版知识绑定。');
      return null;
    }
    const bindings = structuredClone(state.bindings);
    const permissionAcceptance = [];
    const reviewedApprovals = [];
    const used = new Set();
    for (const approval of handoff.permissionAcceptance ?? []) {
      const policy = permissionPolicies.find(item => item.operationId === approval.operationId && item.obligationId === approval.obligationId);
      const query = candidate.queryModule?.queries.find(item => item.id === approval.operationId);
      const obligation = state.raw.sourceLedger?.obligations.find(item => item.id === approval.obligationId);
      if (!policy || !query || !approval.allowedRoleIds?.length || !same([...query.allowedRoles].sort(), [...approval.allowedRoleIds].sort()) ||
          !obligation?.basis.some(id => query.sourceRefs.includes(id))) continue;
      reviewedApprovals.push(approval);
      const eligible = bindings.filter(binding => reads(query.source, binding.fieldId) && !used.has(binding.id) &&
        (!binding.readbackQueryId || binding.readbackQueryId === query.id) &&
        (!binding.roleIds?.length || binding.roleIds.every(id => query.allowedRoles.includes(id))));
      if (!eligible.length) continue;
      approval.readbackBindingIds = eligible.map(binding => binding.id);
      for (const binding of eligible) {
        binding.roleIds ??= [...query.allowedRoles].sort();
        used.add(binding.id);
      }
      policy.readbackBindings = eligible.map(binding => summarizeProjectReadbackBinding(state.raw, binding));
      permissionAcceptance.push(approval);
    }
    const authorization = {bindings, permissionAcceptance, assignment: candidate.assignment};
    const proposedGrants = grantsFor(state.raw, authorization, bindings);
    if (state.pins.length) {
      const catalog = maintenance.catalog();
      const evaluated = evaluateSpaceKnowledge({space: state.raw, pins: state.pins, bindings, applicabilityFacts: state.applicabilityFacts, readbackGrants: proposedGrants, catalog});
      const {baseline, applicability, contributions, supports, policies, residual} = evaluated;
      handoff.knowledge = {inputSpace: state.raw, bindings, readbackGrants: proposedGrants, applicabilityFacts: state.applicabilityFacts, capabilityScopes: {},
        releases: state.pins.map(pin => catalog.resolve(pin)), baseline, applicability, contributions, supports, policies, residual};
    }
    return sourceReview => {
      const accepted = new Set(sourceReview.reviewed.filter(item => item.disposition === 'confirmed').map(item => item.obligationId));
      const proposalPlans = handoff.specification.semanticPlans ?? [];
      const reviewed = reviewedApprovals.filter(approval => accepted.has(approval.obligationId) && proposalPlans.some(plan =>
        plan.obligationIds?.includes(approval.obligationId) && plan.mappings?.some(mapping => mapping.objectId === approval.operationId &&
          mapping.acceptanceIds?.includes(approval.acceptanceId))));
      const authorized = permissionAcceptance.filter(approval => reviewed.includes(approval));
      // Only the reviewed subset can affect interactive project migrations.
      if (authorized.length || accepted.size) {
        const working = workingIdentity(space);
        const prior = carryAuthorization(state.authorization, state.raw, bindings, authorization.assignment);
        const replaced = new Set(authorized.flatMap(item => item.readbackBindingIds));
        const retained = (prior?.permissionAcceptance ?? []).filter(item => item.readbackBindingIds.every(id => !replaced.has(id)));
        const sourceReviews = [...(prior?.sourceReviews ?? []), ...(prior?.sourceReview ? [prior.sourceReview] : [])];
        const reviewById = new Map(sourceReviews.filter(item => item.id !== sourceReview.id).map(item => [item.id, item]));
        const readbackContract = captureReadbackContract({working, handoff: readbackHandoff, sourceReview, approvals: reviewed});
        writeJsonAtomic(readbackFile(projectDir, working), {...authorization, permissionAcceptance: [...retained, ...authorized],
          sourceReview, sourceReviews: [...reviewById.values()], readbackContract});
      }
    };
  }
  return {globalRead: maintenance.read, globalWrite: maintenance.action, projectRead, projectWrite, prepareReview, sliceBase};
}

function carryAuthorization(previous, raw, bindings, assignment) {
  if (!previous) return null;
  const byId = new Map(bindings.map(binding => [binding.id, binding]));
  const permissionAcceptance = (previous.permissionAcceptance ?? []).flatMap(item => {
    const readbackBindingIds = item.readbackBindingIds.filter(id => {
      const binding = byId.get(id);
      return binding && (!binding.readbackQueryId || binding.readbackQueryId === item.operationId);
    });
    if (!readbackBindingIds.length) return [];
    const approval = {...item, readbackBindingIds};
    try { grantsFor(raw, {permissionAcceptance: [approval], assignment}, bindings); }
    catch { return []; }
    return [approval];
  });
  return {...previous, permissionAcceptance, assignment, bindings};
}

function readbackStages(space) {
  return {behavior: space.stageContracts.find(stage => stage.evidencePolicy === 'nonempty-plus-complete-domain-projection-check-plus-source-review')?.id,
    validation: space.stageContracts.find(stage => stage.evidencePolicy === 'independent-executed-evidence-with-command-observed-output-and-bound-model-identity')?.id};
}

function trustedBindings(space) {
  if (!space) return [];
  const candidates = buildCandidates(space).candidates.filter(candidate => candidate.valid);
  if (!candidates.length) return [];
  const stages = readbackStages(space);
  if (!stages.behavior || !stages.validation) return [];
  return space.base.capabilities.filter(capability => capability.kind === 'fact.promised-later-observation' && capability.fact && capability.audience)
    .flatMap(capability => space.base.model.entities.flatMap(entity => entity.fields.filter(field => field.id === capability.fact).map(field => projectReadbackBinding(space, candidates, {
      id: `project.${canonicalHash(capability.id).slice(0, 16)}`, scopeId: space.scope.id, entityId: entity.id, fieldId: field.id,
      valueType: field.valueType, audienceId: capability.audience, stages,
    }, [...capability.basis, ...(field.sourceRefs ?? [])]))));
}
