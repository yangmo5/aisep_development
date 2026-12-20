import {canonicalHash} from '../../identity.mjs';

const hashId = value => canonicalHash(value).slice(0, 24);
const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const rolesKey = roles => [...roles].sort().join('\0');
const valueOptions = [
  {value: 'recorded-value', label: '回看事件发生时保存的值'},
  {value: 'current-value', label: '回看当前保存的值'},
];
const residuals = {
  READBACK_RELEASE_REVIEW_REQUIRED: '请在本期规格中确认查询访问和原话映射，并完成独立验收采证。',
  READBACK_SOURCE_MAPPING_REQUIRED: '原命令及查询需要绑定到已确认的业务分句和同一验收条目。',
  READBACK_EXPECTATION_REQUIRED: '需要已审的集合写后读预期及查询权限拒绝场景。',
  READBACK_VALUE_SEMANTICS_REQUIRED: '请选择回看事件时的值还是当前值。',
  READBACK_STAGE_BINDING_REQUIRED: '当前工作版缺少可绑定的业务行为或系统验证阶段。',
  RELATED_AUDIENCE_PERMISSION_MISMATCH: '主回看和关联查询的读者范围不相容，当前关系需要同一批角色可读取两端。',
};
export const readbackResidual = code => ({code, message: residuals[code]});

function mappedObligations(contract, objectId, acceptanceIds) {
  return contract.plans.flatMap(plan => plan.obligationIds.every(id => contract.confirmed.includes(id)) &&
    plan.mappings.some(mapping => mapping.objectId === objectId &&
    mapping.acceptanceIds?.some(id => acceptanceIds.includes(id))) ? plan.obligationIds : []);
}

export function captureReadbackContract({working, handoff, sourceReview, approvals}) {
  if (!handoff.specification.scenarios?.length || !approvals.length || sourceReview.workingRevision !== working.revision ||
    sourceReview.workingHash !== working.hash) return null;
  return structuredClone({working, reviewId: sourceReview.id,
    confirmed: sourceReview.reviewed.filter(item => item.disposition === 'confirmed').map(item => item.obligationId),
    approvals: approvals.map(({readbackBindingIds: omitted, ...approval}) => approval),
    plans: handoff.specification.semanticPlans ?? [], scenarios: handoff.specification.scenarios});
}

function projectCases({contract, query, entityId, field, candidate, approval, obligations}) {
  const fieldId = field.id;
  const {allowedRoleIds, deniedActorRoles = []} = approval;
  const denials = new Set(deniedActorRoles.map(rolesKey));
  const coveredDenials = new Set();
  const proofCases = [];
  const sourceIds = new Set([approval.obligationId]);
  let sawWriteRead = false;
  let mappedWriteRead = false;
  let nonempty = false;
  function acceptancesFor(scenario, operation, basis) {
    return mappedObligations(contract, operation, scenario.acceptanceIds).filter(id =>
      obligations.get(id)?.basis.some(sourceId => basis.includes(sourceId) && scenario.sourceRefs.includes(sourceId)));
  }
  for (const scenario of contract.scenarios) {
    const checks = [];
    let writer = null;
    for (const step of scenario.steps) {
      if (step.kind === 'command') {
        const action = candidate.model.actions.find(action => action.id === step.actionId && action.entityId === entityId &&
          action.effects.some(effect => effect.fieldId === fieldId));
        if (action && step.expect.status === 'allowed') writer = {step, action};
        continue;
      }
      if (step.queryId !== query.id || step.expect.worldUnchanged !== true) continue;
      if (step.expect.status === 'denied' && step.expect.rows === null && step.expect.reasonCodes.includes('ROLE_DENIED') &&
        denials.has(rolesKey(step.actorRoles)) && scenario.acceptanceIds.includes(approval.acceptanceId)) {
        coveredDenials.add(rolesKey(step.actorRoles));
        checks.push({queryStepId: step.id, writeStepId: null});
      }
      if (step.expect.status !== 'allowed' || !writer || !Array.isArray(step.expect.rows) ||
        !step.actorRoles.length || !step.actorRoles.every(role => allowedRoleIds.includes(role))) continue;
      sawWriteRead = true;
      const reads = acceptancesFor(scenario, query.id, query.sourceRefs);
      // A structural revision can add source provenance to the written field without changing its command's sourceRefs.
      const writes = acceptancesFor(scenario, writer.action.id, [...(writer.action.sourceRefs ?? []), ...(field.sourceRefs ?? [])]);
      if (!reads.length || !writes.length) continue;
      mappedWriteRead = true;
      for (const id of [...reads, ...writes]) sourceIds.add(id);
      checks.push({queryStepId: step.id, writeStepId: writer.step.id});
      nonempty ||= step.expect.rows.length > 0;
    }
    if (checks.length) proofCases.push({scenario, checks});
  }
  if (!nonempty || !denials.size || coveredDenials.size !== denials.size) {
    return {code: sawWriteRead && !mappedWriteRead ? 'READBACK_SOURCE_MAPPING_REQUIRED' : 'READBACK_EXPECTATION_REQUIRED'};
  }
  return {proofCases, obligationIds: [...sourceIds].sort()};
}

export function discoverReadbackReviews({space, candidate, working, bindings, contract}) {
  const proposals = [];
  const residual = [];
  if (!contract || !same(working, contract.working) || !candidate) {
    return {proposals, residual: bindings.some(binding => !binding.referenceOnly) ? [] : [readbackResidual('READBACK_RELEASE_REVIEW_REQUIRED')]};
  }
  const confirmed = new Set(contract.confirmed);
  const obligations = new Map((space.sourceLedger?.obligations ?? []).filter(item => confirmed.has(item.id)).map(item => [item.id, item]));
  const clauses = new Map((space.sourceLedger?.clauses ?? []).map(item => [item.id, item]));
  for (const approval of contract.approvals) {
    const query = candidate.queryModule.queries.find(item => item.id === approval.operationId);
    if (!query || query.source.op !== 'field' || canonicalHash(query) !== approval.queryPolicyHash ||
      !approval.allowedRoleIds?.length || rolesKey(approval.allowedRoleIds) !== rolesKey(query.allowedRoles)) continue;
    const fieldId = query.source.id;
    const entity = space.base.model.entities.find(item => item.fields.some(field => field.id === fieldId));
    const field = entity?.fields.find(item => item.id === fieldId);
    if (field?.valueType.kind !== 'list' || bindings.some(item => !item.referenceOnly && item.fieldId === fieldId)) continue;
    const fieldResidual = code => residual.push({code, entityId: entity.id, fieldId, fieldName: field.name, queryId: query.id,
      queryName: query.name, message: `「${query.name}」${residuals[code]}`});
    const proof = projectCases({contract, query, entityId: entity.id, field, candidate, approval, obligations});
    if (proof.code) {
      fieldResidual(proof.code);
      continue;
    }
    const sourceObligations = proof.obligationIds.map(id => obligations.get(id));
    if (sourceObligations.some(item => !item || !clauses.has(item.clauseId))) {
      fieldResidual('READBACK_SOURCE_MAPPING_REQUIRED');
      continue;
    }
    const basis = [...new Set(sourceObligations.flatMap(item => item.basis))].sort();
    const queryHash = canonicalHash(query);
    const collectionReadback = {queryHash, queryId: query.id, cases: proof.proofCases};
    const id = `proposal.readback.${hashId({working, entityId: entity.id, fieldId, valueType: field.valueType, collectionReadback,
      approval, obligationIds: proof.obligationIds, reviewId: contract.reviewId})}`;
    const roles = new Set([...approval.allowedRoleIds, ...approval.deniedActorRoles.flat()]);
    const roleNames = Object.fromEntries(candidate.model.roles.filter(role => roles.has(role.id)).map(role => [role.id, role.name]));
    const projection = {id, entityId: entity.id, fieldId, fieldName: field.name, queryId: query.id, queryName: query.name, roleNames,
      sources: sourceObligations.map(({id: obligationId, clauseId}) => ({obligationId, clauseId, text: clauses.get(clauseId).text})),
      allowedRoleIds: [...approval.allowedRoleIds].sort(), deniedActorRoles: approval.deniedActorRoles,
      scenarios: proof.proofCases.map(({scenario: {id, name}}) => ({id, name})), valueOptions};
    proposals.push({projection, basis, valueType: field.valueType, approval, collectionReadback});
  }
  return {proposals, residual};
}

export function summarizeReadbackReview(proposal, valueSemantics) {
  const option = valueOptions.find(item => item.value === valueSemantics);
  if (!option || !proposal) return null;
  const checks = proposal.collectionReadback.cases.flatMap(({scenario, checks}) => checks.map(({queryStepId, writeStepId}) => {
    const {actorId, actorRoles, input, expect} = scenario.steps.find(item => item.id === queryStepId);
    const actionId = scenario.steps.find(item => item.id === writeStepId)?.actionId ?? null;
    return {scenarioId: scenario.id, writeStepId, actionId, queryStepId, actorId, actorRoles, input, expected: expect};
  }));
  return {...proposal.projection, valueSemantics, valueLabel: option.label, valueType: proposal.valueType,
    queryHash: proposal.collectionReadback.queryHash, checks};
}

export function relationPermissionBlocks(candidate, bindings) {
  return bindings.filter(item => item.collectionReadback).flatMap(binding => candidate.queryModule.queries.filter(query =>
    query.source.op === 'field' && query.source.id !== binding.fieldId && query.allowedRoles.length &&
    binding.roleIds.some(role => !query.allowedRoles.includes(role))).map(query => ({bindingId: binding.id, queryId: query.id,
      queryName: query.name, ...readbackResidual('RELATED_AUDIENCE_PERMISSION_MISMATCH')})));
}
