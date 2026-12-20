import {randomUUID} from 'node:crypto';
import {canonicalHash} from '../../requirements/identity.mjs';
import {compileRequirementSpecification} from '../../requirements/specification.mjs';
import {PRESENTATION_BINDING_SCHEMA, CONTROL_TYPE_BY_VALUE_KIND} from '../../requirements/presentation-bindings.mjs';
import {SEMANTIC_PLAN_SCHEMA} from '../../requirements/semantic-plan.mjs';
import {presentationReference} from '../../requirements/space/hci/release-workbench.mjs';
import {chooseWorkingCandidate} from '../../requirements/space/hci/projection.mjs';
import {buildCandidates} from '../../requirements/space/materialize.mjs';
import {validateSpace, spaceIdentity} from '../../requirements/space/schema.mjs';
import {REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA, requirementsQueryAccessPolicyBasis} from '../../requirements/space/requirements-release/access-policy.mjs';
import {captureRequirementsReleaseEvidence, prepareRequirementsRelease, requirementsReleaseReadbackGrants, requirementsReleaseSourceReviewBasis} from '../../requirements/space/requirements-release.mjs';
import {createSpaceKnowledgeCatalog, evaluateSpaceKnowledge, planSpaceKnowledgeMigration, SPACE_KNOWLEDGE_PINS} from '../../requirements/space/knowledge-bridge.mjs';
import {CASES, scenariosFor} from './scenarios.mjs';
import {IDS, SOURCE, STAGE, sourceTranscript} from './model.mjs';

const queryScope = {'clause.contact.2': [IDS.shipmentsQuery, IDS.receivableQuery], 'clause.contact.3': [IDS.ordersQuery]};
const approvalsFor = {[IDS.ordersQuery]: 'obligation.contact.3', [IDS.shipmentsQuery]: 'obligation.contact.2', [IDS.receivableQuery]: 'obligation.contact.2'};
const knowledgeBindingId = 'binding.demo.shipment';
const future = [
  ['production-persistence', '进程重启后重读已保存批次', '重启后授权查询仍能读取相同历史批次及联系人'],
  ['concurrent-load', '并发提交相同及不同载荷的请求', '无重复扣库、应收和发货，各请求结果可核对'],
  ['deployment-performance', '以约定数据量和并发负载测量真实响应时间', '准备性能契约和记录实测分位数'],
  ['external-integration', '在实际系统阶段检查经另行确认的会计边界', '原型应收与正式入账隔离并依据相应集成契约验收'],
];
const catalog = createSpaceKnowledgeCatalog();
export const READBACK_PIN = SPACE_KNOWLEDGE_PINS.k1;
export const READBACK_RULE = catalog.resolve(READBACK_PIN).rules.find(rule => rule.id === 'authorized-readback');

export function compileSalesDemo(space, supplied = null, scenarios = scenariosFor(space)) {
  let candidate = supplied;
  if (!candidate) {
    const check = validateSpace(space);
    if (!check.valid) return {valid: false, diagnostics: check.diagnostics};
    const results = buildCandidates(space);
    candidate = chooseWorkingCandidate(results, space);
    if (!candidate) return {valid: false, diagnostics: results.invalidCandidates.flatMap(result => result.diagnostics ?? [])};
  }
  const declarations = specificationExtensions(space, candidate, scenarios);
  const specification = {...candidate.specification, ...declarations};
  const compiled = compileRequirementSpecification(specification, {implementationHash: candidate.specIdentity.implementationHash});
  return {valid: compiled.valid, specIdentity: compiled.identity, specification, candidate, diagnostics: compiled.diagnostics};
}

function presentationFor(candidate) {
  function binding(op, query) {
    const controlId = `control.${op.id}`;
    const columns = query ? op.resultType.elementType.fields : [];
    return {schema: PRESENTATION_BINDING_SCHEMA, id: `binding.${op.id}`, kind: query ? 'query-list' : 'command-form', controlId,
      label: op.name, targetObjectId: op.id, queryId: query ? op.id : null, actionId: query ? null : op.id,
      inputFields: op.inputFields.map(field => ({controlId: `${controlId}.${field.id}`, inputFieldId: field.id, control: CONTROL_TYPE_BY_VALUE_KIND[field.valueType.kind]})),
      resultFields: columns.map(field => ({controlId: `${controlId}.column.${field.id}`, fieldId: field.id, control: CONTROL_TYPE_BY_VALUE_KIND[field.valueType.kind]})),
      columnFieldIds: columns.map(field => field.id), messageEntries: []};
  }
  return [...candidate.model.actions.map(action => binding(action, false)), ...candidate.queryModule.queries.map(query => binding(query, true))];
}

function planFor(space, candidate, cases, obligation) {
  if (obligation.kind === 'interaction_request') return [];
  const clause = space.sourceLedger.clauses.find(clause => clause.id === obligation.clauseId);
  const [sourceId] = clause.sourceIds;
  const source = space.sources.find(source => source.id === sourceId);
  const start = source.text.indexOf(clause.text);
  const span = {sourceId, start, end: start + clause.text.length, text: clause.text};
  const queryIds = queryScope[clause.id] ?? [];
  const targets = queryIds.length ? queryIds.map(id => candidate.queryModule.queries.find(query => query.id === id)) :
    candidate.model.actions.filter(action => action.id === (sourceId === SOURCE.start ? IDS.accept : IDS.ship));
  return targets.map(target => {
    const isQuery = queryIds.length > 0;
    const acceptanceIds = cases.filter(scenario => scenario.sourceRefs.includes(sourceId)
      && scenario.steps.some(step => (step.actionId ?? step.queryId) === target.id)).flatMap(scenario => scenario.acceptanceIds);
    const slot = isQuery ? 'observes' : 'allows';
    const item = {text: clause.text, sourceSpans: [span], interpretationIds: []};
    return {schema: SEMANTIC_PLAN_SCHEMA, id: `plan.${clause.id}.${target.id}`, obligationIds: [obligation.id], sourceSpans: [span],
      actorIds: target.allowedRoles, operationId: target.id, slots: {allows: [], writes: [], preserves: [], observes: [], exceptions: [], [slot]: [item]},
      mappings: [{slot, targetKind: isQuery ? 'query' : 'command', objectId: target.id, path: isQuery ? '/projection' : '/guard',
        acceptanceIds, observationIds: isQuery ? [target.id] : []}]};
  });
}

export function specificationExtensions(space, candidate, scenarios = scenariosFor(space)) {
  return {scenarios, presentationBindings: presentationFor(candidate), qualityMeasurements: [],
    semanticPlans: space.sourceLedger.obligations.flatMap(obligation => planFor(space, candidate, scenarios, obligation)),
    provenance: candidate.specification.provenance};
}

export function permissions(space, candidate) {
  return candidate.queryModule.queries.map(query => ({operationId: query.id, obligationId: approvalsFor[query.id],
    acceptanceId: CASES.access.acceptanceIds[0], allowedRoleIds: query.allowedRoles, access: 'restricted', queryPolicyHash: canonicalHash(query),
    deniedActorRoles: candidate.model.roles.filter(role => !query.allowedRoles.includes(role.id)).map(role => [role.id]),
    ...(query.id === IDS.shipmentsQuery ? {readbackBindingIds: [knowledgeBindingId]} : {})}));
}

function knowledgeInput(inputSpace, candidate) {
  const query = candidate.queryModule.queries.find(query => query.id === IDS.shipmentsQuery);
  const field = candidate.model.entities.find(item => item.id === 'entity.shipment').fields.find(item => item.id === IDS.shipments);
  const binding = {id: knowledgeBindingId, scopeId: inputSpace.scope.id, entityId: 'entity.shipment', fieldId: IDS.shipments,
    valueType: field.valueType, audienceId: 'audience.shipment', roleIds: query.allowedRoles, stages: {behavior: STAGE, validation: STAGE},
    readbackQueryId: query.id, choiceHoleId: IDS.contactHole, collectionReadback: {queryId: query.id, queryHash: canonicalHash(query),
      cases: [{scenario: CASES.history, checks: [{writeStepId: 'step.history.write', queryStepId: 'step.history.after-edit'}, {writeStepId: null, queryStepId: 'step.history.unauthorized'}]}]}};
  const bindings = [binding];
  const readbackGrants = requirementsReleaseReadbackGrants({inputSpace, bindings, permissionAcceptance: permissions(inputSpace, candidate), assignment: candidate.assignment});
  return {bindings, applicabilityFacts: {[binding.id]: {continuityRequired: {value: true, basis: [SOURCE.clarify, SOURCE.contact]}}}, capabilityScopes: {}, readbackGrants};
}
export function applyReadbackKnowledge(inputSpace) {
  const candidate = chooseWorkingCandidate(buildCandidates(inputSpace), inputSpace);
  const options = knowledgeInput(inputSpace, candidate);
  const result = evaluateSpaceKnowledge({space: inputSpace, pins: [READBACK_PIN], ...options, catalog});
  if (result.status !== 'ok' || result.residual.some(entry => !['SYSTEM_EVIDENCE_REQUIRED', 'RECORDED_VALUE_SEMANTICS_REVIEW'].includes(entry.code)) || !result.verification?.scenarioRuns) {
    throw Object.assign(new Error('固定知识的授权回看检查未通过。'), {diagnostics: [...result.diagnostics, ...result.residual]});
  }
  const {baseline, applicability, contributions, supports, policies, residual, verification, space} = result;
  return {space, knowledge: {inputSpace, ...options, releases: [catalog.resolve(READBACK_PIN)], baseline, applicability, contributions, supports, policies, residual, verification}};
}

export function previewKnowledgeUpgrade(knowledge) {
  const {inputSpace, bindings, readbackGrants, applicabilityFacts, capabilityScopes} = knowledge;
  return planSpaceKnowledgeMigration({space: inputSpace, oldPins: [READBACK_PIN], newPins: [SPACE_KNOWLEDGE_PINS.k2],
    bindings, readbackGrants, applicabilityFacts, capabilityScopes, customizations: inputSpace.decisions, catalog});
}

export function releaseSalesDemo({space, candidate, knowledge, scenarios, at, acceptedAt}) {
  const permissionAcceptance = permissions(space, candidate);
  const queryById = new Map(candidate.queryModule.queries.map(query => [query.id, query]));
  const permissionPolicies = permissionAcceptance.map(({operationId, obligationId}, index) => ({schema: REQUIREMENTS_QUERY_ACCESS_POLICY_SCHEMA,
    id: `policy.demo.${index + 1}`, ...requirementsQueryAccessPolicyBasis({space, query: queryById.get(operationId), obligationId}),
    decision: 'confirm-source-policy', supersedes: null, authority: {source: 'user', role: 'business_owner', scopeId: space.scope.id},
    receipt: {id: `permission.demo.${index + 1}`, acceptedBy: 'user', acceptedAt}}));
  const interaction = space.sourceLedger.clauses.find(clause => clause.sourceIds.includes(SOURCE.scenarios));
  const handoff = {
    capabilityIds: space.scope.deliveryCapabilityIds,
    capabilityBindings: {'capability.order': [IDS.accept, IDS.update, IDS.ordersQuery], 'capability.stock': [IDS.replenish],
      'capability.shipment': [IDS.ship, IDS.shipmentsQuery], 'capability.receivable': [IDS.receivableQuery]},
    specification: specificationExtensions(space, candidate, scenarios), presentationReference: presentationReference(), qualityStages: {},
    sourceInputText: sourceTranscript(space), permissionAcceptance, permissionPolicies, knowledge,
    sourceClassifications: {[interaction.id]: {kind: 'process-instruction', recordIds: ['interaction.demo.scenarios']}},
    interactionRecords: [{id: 'interaction.demo.scenarios', kind: 'process-instruction', sourceIds: [SOURCE.scenarios], clauseIds: [interaction.id],
      detail: '用户要求先固定场景定义与预期，再执行验证。'}],
    futureValidation: future.map(([kind, method, criterion]) => ({id: `validation.demo.${kind}`, kind, targetIds: [IDS.ship, IDS.receivableQuery],
      sourceIds: [SOURCE.assumptions], environment: '未来实际系统环境', method, criterion})),
  };
  const workingHash = spaceIdentity(space).spaceHash;
  handoff.sourceReview = {id: 'review.demo.sources', acceptedBy: 'user', acceptedAt, workingRevision: space.revision,
    workingHash, basisHash: requirementsReleaseSourceReviewBasis({space, candidate, handoff}),
    reviewed: space.sourceLedger.obligations.map(({id}) => ({obligationId: id, disposition: 'confirmed'}))};
  const captured = captureRequirementsReleaseEvidence({space, candidate, handoff});
  if (!captured.ok) return captured;
  const confirmation = {id: `baseline.requirements.${randomUUID().replaceAll('-', '').slice(0, 24)}`,
    acceptedBy: 'user', confirmedAt: at, workingRevision: space.revision, workingHash};
  return prepareRequirementsRelease({space, candidate, handoff, evidence: captured.evidence, confirmation});
}
