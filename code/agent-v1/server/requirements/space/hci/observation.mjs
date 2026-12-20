// space/hci/observation.mjs — 独立业务观察契约（HCI-ITERATION-2 §2，批次 A）。
//
// 纯确定性：只读 space / 既有 space view / working candidate；用真实执行器跑冻结案例，
// 不写盘、不联网。期望来自用户要求 + 有效政策 + 独立案例清单（本模块内置冻结案例），
// 不从候选现状反推；名称相似只用于推荐绑定，是否通过由结构 + 执行结果决定。
import {canonicalHash} from '../../identity.mjs';
import {candidateDefaults} from '../materialize.mjs';
import {candidateSpecification, runTrajectory} from '../projectors.mjs';
import {executeRequirementAction} from '../../simulator.mjs';
import {executeQuery} from '../../query-executor.mjs';
import {spaceIdentity} from '../schema.mjs';
import {
  READBACK_SYNONYMS,
  analyzePersistReadback,
  expressionFieldIds,
  isPersistReadbackRequirement,
  isReadbackObligationKind,
  labelTokens,
  recordExpressions,
} from './readback.mjs';

export const OBSERVATION_SCHEMA = 'aisep-hci-observation-contract/1';

export const OBSERVATION_CODES = Object.freeze({
  BINDING_MISSING: 'OBSERVATION_BINDING_MISSING',
  BINDING_AMBIGUOUS: 'OBSERVATION_BINDING_AMBIGUOUS',
  DATAFLOW_MISSING: 'OBSERVATION_DATAFLOW_MISSING',
  OPERATION_DENIED: 'OBSERVATION_OPERATION_DENIED',
  QUERY_FAILED: 'OBSERVATION_QUERY_FAILED',
  IDENTITY_DUPLICATE: 'OBSERVATION_IDENTITY_DUPLICATE',
  IDENTITY_MISSING: 'OBSERVATION_IDENTITY_MISSING',
  IDENTITY_UNSTABLE: 'OBSERVATION_IDENTITY_UNSTABLE',
  FACT_MISSING: 'OBSERVATION_FACT_MISSING',
  FACT_WRONG: 'OBSERVATION_FACT_WRONG',
  FACT_TIME_CHANGED: 'OBSERVATION_FACT_TIME_CHANGED',
  ROW_COUNT_MISMATCH: 'OBSERVATION_ROW_COUNT_MISMATCH',
  AUDIENCE_DENIED: 'OBSERVATION_AUDIENCE_DENIED',
  TARGET_ROW_MISMATCH: 'OBSERVATION_TARGET_ROW_MISMATCH',
});

const IDENTITY_TERMS = new Set([...READBACK_SYNONYMS.identity, 'seq', 'no', 'number', '序号', '编号', '标识']);
const FACT_TERMS = new Set([...READBACK_SYNONYMS.oversold, 'marker', 'oversold', 'flag', '超卖', '标记']);
const STOCK_TERMS = new Set(['stock', 'onhand', 'available', 'inventory', '库存', '实物库存', '可承诺量', '在库']);
const QUANTITY_TERMS = new Set(['quantity', 'qty', 'amount', '数量', '件数', '接单数量']);
const CHECK_IDS = Object.freeze([
  'structure.binding',
  'dataflow.write',
  'identity.distinct',
  'identity.stable',
  'fact.saved',
  'fact.time',
  'cardinality',
  'audience',
]);

const arrayOf = value => (Array.isArray(value) ? value : []);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const intersects = (left, right) => {
  const rightSet = right instanceof Set ? right : new Set(right ?? []);
  for (const token of left ?? []) if (rightSet.has(token)) return true;
  return false;
};
const tailSlug = id => String(id ?? '').split('.').at(-1)?.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';

function valueTypeRecordFields(field) {
  if (field?.valueType?.kind === 'list' && field.valueType.elementType?.kind === 'record') return arrayOf(field.valueType.elementType.fields);
  return [];
}

function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) {
    for (const field of arrayOf(entity.fields)) index.set(field.id, {...field, entityId: entity.id, entityName: entity.name ?? entity.id});
  }
  return index;
}

function modelFieldTokens(field) {
  return new Set([...labelTokens({id: field.id, name: field.name})]);
}

function matchesAny(tokens, terms) {
  return [...tokens].some(token => terms.has(token));
}

function deepEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function diagnostic(code, message, path = null) {
  return {code, message, path};
}

function checkResult({id, kind, expected, actual = null, status, diagnostics = []} = {}) {
  return {id, kind, status, expected, actual, diagnostics};
}

// ---------------------------------------------------------------------------
// 绑定（§2.2）：只用语义角色，名称相似只用于推荐。
// ---------------------------------------------------------------------------
function bindRecordRelationship({model, queryModule}) {
  const fields = modelFieldIndex(model);
  const roles = new Set(arrayOf(model.roles).map(role => role.id));
  const queries = arrayOf(queryModule?.queries);
  const candidates = [];
  for (const entity of arrayOf(model.entities)) {
    for (const field of arrayOf(entity.fields)) {
      const elementFields = valueTypeRecordFields(field);
      if (!elementFields.length) continue;
      const identityElements = elementFields.filter(element => matchesAny(modelFieldTokens(element), IDENTITY_TERMS));
      const factElements = elementFields.filter(element => matchesAny(modelFieldTokens(element), FACT_TERMS));
      const writingActions = arrayOf(model.actions).filter(action => arrayOf(action.effects).some(effect => effect.fieldId === field.id));
      const listQueries = queries.filter(query => query.source?.op === 'field' && query.source.id === field.id);
      candidates.push({entity, listField: field, elementFields, identityElements, factElements, writingActions, listQueries});
    }
  }
  if (!candidates.length) {
    return {blocked: true, code: OBSERVATION_CODES.BINDING_MISSING, message: "The model has no list(record) field to bind object identity and saved facts", candidates: []};
  }
  let ambiguous = null;
  const valid = [];
  for (const candidate of candidates) {
    if (candidate.identityElements.length > 1 || candidate.factElements.length > 1) {
      ambiguous = candidate;
      continue;
    }
    if (!candidate.identityElements.length || !candidate.factElements.length) continue;
    if (!candidate.writingActions.length || !candidate.listQueries.length) continue;
    valid.push(candidate);
  }
  if (valid.length > 1) {
    const withStructuredWrite = valid.filter(candidate => candidate.writingActions.some(action => action.effects.some(effect => effect.fieldId === candidate.listField.id
      && recordExpressions(effect.value).some(record => record.fields[candidate.identityElements[0].id] && record.fields[candidate.factElements[0].id]))));
    if (withStructuredWrite.length === 1) return bindFromCandidate(withStructuredWrite[0], roles, {recommended: true});
    return {blocked: true, code: OBSERVATION_CODES.BINDING_AMBIGUOUS, message: "Multiple record fields, write actions or read queries are available; the contract cannot bind one object unambiguously", candidates: valid.map(candidate => candidate.listField.id)};
  }
  if (valid.length === 1) return bindFromCandidate(valid[0], roles);
  if (ambiguous) {
    return {blocked: true, code: OBSERVATION_CODES.BINDING_AMBIGUOUS, message: "The record element has multiple possible identity or fact fields; the contract cannot bind them unambiguously", candidates: []};
  }
  return {blocked: true, code: OBSERVATION_CODES.BINDING_MISSING, message: "An identity field, fact field, write action or read query is missing from the same record element binding", candidates: []};
}

function bindFromCandidate(candidate, roleIds, {recommended = false} = {}) {
  const identityElement = candidate.identityElements[0];
  const factElement = candidate.factElements[0];
  const writeCandidates = [];
  for (const action of candidate.writingActions) {
    for (const effect of arrayOf(action.effects)) {
      if (effect.fieldId !== candidate.listField.id) continue;
      for (const record of recordExpressions(effect.value)) {
        if (record.fields[identityElement.id] && record.fields[factElement.id]) writeCandidates.push({action, effect, record});
      }
    }
  }
  if (writeCandidates.length > 1) {
    // 同一记录元素被多个动作写入时，优先“创建型”动作（接单/创建/受理），避免发货等更新动作被误当写入触发。
    const creationScore = action => {
      const name = `${action.id} ${action.name ?? ''}`;
      return (/accept|create|submit|receive|接单|创建|受理|新增/i.test(name) ? 2 : 0)
        + (arrayOf(action.effects).some(effect => effect.fieldId !== candidate.listField.id && arrayOf(candidate.identityElements).length) ? 1 : 0);
    };
    const ranked = [...writeCandidates].sort((left, right) => creationScore(right.action) - creationScore(left.action));
    if (creationScore(ranked[0].action) > creationScore(ranked[1].action)) {
      writeCandidates.length = 0;
      writeCandidates.push(ranked[0]);
    } else {
      return {blocked: true, code: OBSERVATION_CODES.BINDING_AMBIGUOUS, message: "Multiple write actions save both the identity and fact for this record; the contract cannot bind one unambiguously", candidates: []};
    }
  }
  if (!writeCandidates.length) {
    return {blocked: true, code: OBSERVATION_CODES.BINDING_MISSING, message: `The write action does not bind both identity ${identityElement.id} and fact ${factElement.id} in the same record construction`, candidates: []};
  }
  if (candidate.listQueries.length > 1) {
    return {blocked: true, code: OBSERVATION_CODES.BINDING_AMBIGUOUS, message: "Multiple queries read this record; the contract cannot bind one read path unambiguously", candidates: []};
  }
  const query = candidate.listQueries[0];
  const audienceRoles = arrayOf(query.allowedRoles).filter(roleId => roleIds.has(roleId));
  if (!audienceRoles.length) {
    return {blocked: true, code: OBSERVATION_CODES.BINDING_MISSING, message: `Query ${query.id} declares no executable role, so its audience cannot be bound`, candidates: []};
  }
  const writeRecord = writeCandidates[0].record;
  const identityFieldIds = expressionFieldIds(writeRecord.fields[identityElement.id]);
  const aggregateIdentityFieldId = [...identityFieldIds].find(fieldId => candidate.writingActions.some(action => arrayOf(action.effects).some(effect => effect.fieldId === fieldId))) ?? null;
  const projectedFieldIds = projectionFieldIds(query);
  const queryProjectsBoth = projectedFieldIds.includes(identityElement.id) && projectedFieldIds.includes(factElement.id);
  return {
    blocked: false,
    bindingBasis: recommended ? 'recommended' : 'semantic-role',
    entity: candidate.entity,
    listField: candidate.listField,
    identityElement,
    factElement,
    write: {action: writeCandidates[0].action, record: writeRecord},
    aggregateIdentityFieldId,
    query,
    projectedFieldIds,
    audienceRoles,
    queryProjectsBoth,
    roles: roleIds,
  };
}

function projectionFieldIds(query) {
  const fromResult = valueTypeRecordFields({valueType: query?.resultType}).map(field => field.id);
  if (fromResult.length) return [...new Set(fromResult)];
  if (query?.projection?.op === 'record' && isPlainObject(query.projection.fields)) return Object.keys(query.projection.fields).sort(compareUnits);
  return [];
}

// ---------------------------------------------------------------------------
// 冻结案例（§2）：独立期望，不来自候选现状。
// ---------------------------------------------------------------------------
function buildFrozenCases({space, binding, model}) {
  const fields = modelFieldIndex(model);
  const stockField = [...fields.values()].find(field => matchesAny(modelFieldTokens(field), STOCK_TERMS) && /onhand|实物|available/i.test(`${field.id} ${field.name ?? ''}`))
    ?? [...fields.values()].find(field => matchesAny(modelFieldTokens(field), STOCK_TERMS))
    ?? null;
  const quantityInput = arrayOf(binding.write.action.inputFields).find(field => field.valueType?.kind === 'integer' && matchesAny(modelFieldTokens(field), QUANTITY_TERMS))
    ?? arrayOf(binding.write.action.inputFields).find(field => field.valueType?.kind === 'integer')
    ?? null;
  const replenish = arrayOf(model.actions).find(action => action.id !== binding.write.action.id
    && /replenish|restock|补货|入库/i.test(`${action.id} ${action.name ?? ''}`))
    ?? arrayOf(model.actions).find(action => action.id !== binding.write.action.id
      && arrayOf(action.effects).some(effect => {
        const field = fields.get(effect.fieldId);
        return field && matchesAny(modelFieldTokens(field), STOCK_TERMS) && field.id !== binding.listField.id;
      }))
    ?? null;
  const replenishInput = arrayOf(replenish?.inputFields).find(field => field.valueType?.kind === 'integer') ?? null;
  const ship = arrayOf(model.actions).find(action => action.id !== binding.write.action.id
    && action.id !== replenish?.id
    && arrayOf(action.inputFields).some(field => field.valueType?.kind === 'integer'))
    ?? null;
  const shipInput = arrayOf(ship?.inputFields).find(field => field.valueType?.kind === 'integer') ?? null;
  const roleId = binding.audienceRoles[0] ?? arrayOf(model.roles)[0]?.id ?? null;
  const identityFieldId = binding.aggregateIdentityFieldId;
  const initial = {};
  if (stockField) initial[stockField.id] = 3;
  const operation = (index, quantity) => ({
    id: `op.${index + 1}`,
    label: `Create order ${index + 1}`,
    actionId: binding.write.action.id,
    input: quantityInput ? {[quantityInput.id]: quantity} : {},
  });
  const mainCase = {
    id: 'case.save-readback.v2',
    basis: 'user_requirement+policy+independent_expected',
    initial,
    roleId,
    operations: [2, 2, 2].map((quantity, index) => operation(index, quantity)),
    expected: {
      rowCount: 3,
      identities: "3 nonempty, distinct identities that remain stable across repeated reads",
      markers: [false, true, true],
      markerMeaning: "Use inventory at order acceptance; later replenishment or shipment must not change existing row markers",
    },
    preservation: {
      label: "Read existing rows after replenishment and partial shipment",
      operations: [
        ...(replenish && replenishInput ? [{kind: 'environment', actionId: replenish.id, input: {[replenishInput.id]: 5}}] : []),
        ...(ship && shipInput ? [{kind: 'environment', actionId: ship.id, input: {[shipInput.id]: 1}, adaptive: true}] : []),
        ...(quantityInput ? [{kind: 'action', actionId: binding.write.action.id, input: {[quantityInput.id]: 2}}] : []),
      ],
    },
  };
  const variant = {
    id: 'case.save-readback.r1',
    basis: 'user_requirement+policy+independent_expected',
    initial: stockField ? {[stockField.id]: 10} : {},
    roleId,
    operations: [1, 1, 1].map((quantity, index) => operation(index, quantity)),
    expected: {
      rowCount: 3,
      identities: "3 nonempty, distinct identities that remain stable across repeated reads",
      markers: [false, false, false],
      markerMeaning: "All three orders are not oversold when inventory is sufficient",
    },
  };
  return {
    mainCase,
    variants: [variant],
    binding,
    stockField,
    quantityInput,
    replenish,
    identityFieldId,
    factFieldId: binding.factElement.id,
  };
}

// ---------------------------------------------------------------------------
// 契约构建
// ---------------------------------------------------------------------------
function requirementDescriptors({space, readback}) {
  const descriptors = [];
  const ledger = isPlainObject(space?.sourceLedger) ? space.sourceLedger : null;
  if (ledger) {
    for (const obligation of arrayOf(ledger.obligations)) {
      const text = String(obligation.text ?? '');
      if (!isReadbackObligationKind(obligation.kind) || !isPersistReadbackRequirement(text)) continue;
      descriptors.push({
        requirementId: `requirement.${obligation.id}`,
        obligationId: obligation.id,
        sourceRefs: obligation.basis ?? [],
        text,
        targetStageId: obligation.targetStageId ?? null,
      });
    }
  }
  if (!ledger && !descriptors.length) {
    for (const source of arrayOf(space?.sources)) {
      if (!['user_stated', 'user_answer', 'feedback'].includes(source.kind)) continue;
      const text = String(source.text ?? '');
      if (!isPersistReadbackRequirement(text)) continue;
      descriptors.push({requirementId: `requirement.source.${tailSlug(source.id)}`, obligationId: null, text, sourceId: source.id, targetStageId: null});
    }
  }
  if (!ledger && !descriptors.length && arrayOf(readback?.facts).length) {
    descriptors.push({requirementId: 'requirement.readback', obligationId: null, text: "Save and read back recorded facts", targetStageId: null});
  }
  return descriptors;
}

function workingHashOf(space) {
  try { return spaceIdentity(space).spaceHash; } catch { return canonicalHash({id: space?.id ?? null, revision: space?.revision ?? null}); }
}

function stageScopeOf(space) {
  const stageIds = arrayOf(space?.stageContracts).map(contract => contract.id);
  const dueStageId = stageIds.includes('stage.behavior') ? 'stage.behavior' : (stageIds.find(id => /behavior|scenario|fulfillment/i.test(id)) ?? stageIds[0] ?? 'stage.behavior');
  const scopeStageIds = ['stage.behavior', 'stage.system-validation'].filter(id => stageIds.includes(id));
  return {dueStageId, scopeStageIds: scopeStageIds.length ? scopeStageIds : [dueStageId]};
}

function buildContractShell({requirement, space, readback, workingCandidate, binding}) {
  const model = workingCandidate?.model;
  const version = workingHashOf(space);
  const scope = stageScopeOf(space);
  if (binding.blocked) {
    return {
      schema: OBSERVATION_SCHEMA,
      id: `contract.${requirement.requirementId}`,
      requirementId: requirement.requirementId,
      capabilityId: null,
      version,
      dueStageId: scope.dueStageId,
      scope: {stageIds: [...scope.scopeStageIds], capabilityIds: []},
      object: null,
      frozenCase: null,
      checks: [],
      status: 'blocked',
      blockers: [{
        code: binding.code,
        message: binding.message,
        checkId: 'structure.binding',
        requirementId: requirement.requirementId,
        targetStageId: scope.dueStageId,
      }],
      bindingBasis: 'unbound',
    };
  }
  const writtenFields = arrayOf(readback?.facts);
  const aggregateFactFieldId = writtenFields.find(fact => matchesAny(labelTokens({id: fact.id, name: fact.label}), FACT_TERMS))?.id ?? null;
  const frozen = buildFrozenCases({space, binding, model});
  return {
    schema: OBSERVATION_SCHEMA,
    id: `contract.${requirement.requirementId}`,
    requirementId: requirement.requirementId,
    capabilityId: null,
    version,
    dueStageId: scope.dueStageId,
    scope: {stageIds: [...scope.scopeStageIds], capabilityIds: []},
    object: {
      kind: tailSlug(binding.entity.id),
      label: binding.entity.name ?? binding.entity.id,
      identity: {
        role: 'orderIdentity',
        fieldId: frozen.identityFieldId ?? null,
        recordFieldId: binding.identityElement.id,
        type: binding.identityElement.valueType?.kind ?? 'unknown',
        uniqueness: 'one-per-created-order',
        stability: 'stable-across-reads',
      },
      cardinality: {rowsPerObject: 1, eventLog: false, rowCountPerOperation: 1},
      fact: {
        role: 'oversoldFact',
        label: binding.factElement.name ?? binding.factElement.id,
        recordFieldId: binding.factElement.id,
        aggregateFieldId: aggregateFactFieldId,
        timeMeaning: 'accept-time',
        timeMeaningBasis: aggregateFactFieldId ? 'knowledge_module' : 'user_policy',
        policyDecisionId: null,
      },
      write: {
        actionId: binding.write.action.id,
        trigger: `${binding.write.action.name ?? binding.write.action.id} succeeded`,
        recordFieldId: binding.listField.id,
        identityExprPresent: Boolean(binding.write.record.fields[binding.identityElement.id]),
        factExprPresent: Boolean(binding.write.record.fields[binding.factElement.id]),
      },
      read: {
        queryId: binding.query.id,
        columns: [...binding.projectedFieldIds],
        audienceRoles: [...binding.audienceRoles],
      },
    },
    frozenCase: {
      ...frozen.mainCase,
      variants: frozen.variants,
    },
    checks: [],
    status: 'unchecked',
    blockers: [],
    bindingBasis: binding.bindingBasis ?? 'semantic-role',
  };
}

// ---------------------------------------------------------------------------
// 真实执行（§2.3）
// ---------------------------------------------------------------------------
function queryRows({candidate, world, queryId, actorRoles}) {
  try {
    const {specification, specIdentity} = candidateSpecification(candidate);
    const result = executeQuery(queryId, {specification, world: clone(world), input: {}, actorRoles, actorId: null, specIdentity});
    return {status: result.status, rows: clone(result.rows ?? null), reasonCodes: clone(result.reasonCodes ?? []), diagnostics: clone(result.diagnostics ?? [])};
  } catch (error) {
    return {status: 'blocked', rows: null, reasonCodes: [error?.code ?? 'QUERY_EXECUTION_FAILED'], diagnostics: [{code: OBSERVATION_CODES.QUERY_FAILED, message: String(error?.message ?? error)}]};
  }
}

function executeOperation({model, world, operation, roleId}) {
  const action = arrayOf(model.actions).find(entry => entry.id === operation.actionId);
  if (!action) return {status: 'blocked', error: {code: OBSERVATION_CODES.OPERATION_DENIED, message: `Action not found: ${operation.actionId}`}, state: world};
  try {
    const result = executeRequirementAction(model, {
      entityId: action.entityId,
      state: clone(world),
      actionId: action.id,
      actorRoles: [roleId],
      input: clone(operation.input ?? {}),
    });
    if (result.status !== 'allowed') {
      return {status: result.status, state: result.state ?? world, error: {
        code: OBSERVATION_CODES.OPERATION_DENIED,
        message: `Frozen case operation ${operation.id} did not pass: ${(result.reasonCodes ?? []).join(',') || result.status}`,
        diagnostics: clone(result.diagnostics ?? []),
      }};
    }
    return {status: 'allowed', state: result.state};
  } catch (error) {
    return {status: 'blocked', state: world, error: {code: OBSERVATION_CODES.OPERATION_DENIED, message: String(error?.message ?? error)}};
  }
}

/** Preservation-only ship quantity: when the action guard binds an input to a field (e.g. remaining), use that field value. */
function adaptivePreservationInput({model, world, operation}) {
  const action = arrayOf(model.actions).find(entry => entry.id === operation.actionId) ?? null;
  const inputField = arrayOf(action?.inputFields).find(field => field.valueType?.kind === 'integer') ?? null;
  if (!inputField) return clone(operation.input ?? {});
  const guardFields = [...expressionFieldIds(action?.guard)].filter(fieldId => !arrayOf(action.inputFields).some(input => input.id === fieldId));
  const values = guardFields.map(fieldId => ({fieldId, value: world?.[fieldId]})).filter(entry => Number.isInteger(entry.value) && entry.value > 0);
  const preferred = values.find(entry => /remaining|pending|quantity|数量|未履约/i.test(entry.fieldId))
    ?? values.sort((left, right) => left.value - right.value)[0]
    ?? null;
  const quantity = preferred ? preferred.value : (clone(operation.input ?? {})[inputField.id] ?? 1);
  return {[inputField.id]: quantity};
}

function runCase({space, candidate, contract, caseSpec, caseId, preservation = null}) {
  const {model} = candidate;
  const baseWorld = candidateDefaults(space, candidate);
  const initial = {...baseWorld, ...clone(caseSpec.initial ?? {})};
  const roleId = caseSpec.roleId ?? contract.object?.read?.audienceRoles?.[0] ?? null;
  const queryId = contract.object?.read?.queryId;
  const identityFieldId = contract.object?.identity?.recordFieldId;
  const factFieldId = contract.object?.fact?.recordFieldId;
  const expected = caseSpec.expected ?? {};
  const operations = arrayOf(caseSpec.operations);
  const rowCounts = [];
  let world = clone(initial);
  const failures = [];
  for (const [index, operation] of operations.entries()) {
    const result = executeOperation({model, world, operation, roleId});
    if (result.error) {
      failures.push({code: result.error.code, message: result.error.message, path: `/operations/${index}`, diagnostics: result.error.diagnostics ?? []});
      break;
    }
    world = result.state;
    const queried = queryRows({candidate, world, queryId, actorRoles: roleId ? [roleId] : []});
    if (queried.status !== 'allowed' || !Array.isArray(queried.rows)) {
      failures.push({code: OBSERVATION_CODES.QUERY_FAILED, message: `The query returned no actual rows after operation ${operation.id}`, path: `/queries/${queryId}`, diagnostics: queried.diagnostics});
      break;
    }
    rowCounts.push({operationId: operation.id, rowCount: queried.rows.length});
  }
  const finalQuery = queryRows({candidate, world, queryId, actorRoles: roleId ? [roleId] : []});
  const rows = Array.isArray(finalQuery.rows) ? finalQuery.rows : [];
  const repeated = queryRows({candidate, world, queryId, actorRoles: roleId ? [roleId] : []});
  const identityValues = rows.map(row => (isPlainObject(row) ? row[identityFieldId] : null));
  const factValues = rows.map(row => (isPlainObject(row) ? row[factFieldId] : undefined));
  const nonEmptyIdentity = identityValues.map(value => value !== null && value !== undefined && value !== '' && !Number.isNaN(value));
  const identitySet = new Set(identityValues.map(value => JSON.stringify(value ?? null)));
  const expectedMarkers = arrayOf(expected.markers);
  let preservationResult = null;
  if (preservation && arrayOf(preservation.operations).length) {
    let afterWorld = clone(world);
    let preservationError = null;
    for (const operation of preservation.operations) {
      const resolved = operation.adaptive ? {...operation, input: adaptivePreservationInput({model, world: afterWorld, operation, roleId})} : operation;
      const result = executeOperation({model, world: afterWorld, operation: {...resolved, id: operation.id ?? operation.actionId}, roleId});
      if (result.error) { preservationError = result.error; break; }
      afterWorld = result.state;
    }
    if (!preservationError) {
      const afterQuery = queryRows({candidate, world: afterWorld, queryId, actorRoles: roleId ? [roleId] : []});
      const afterRows = Array.isArray(afterQuery.rows) ? afterQuery.rows : [];
      const originalRows = rows.slice(0, operations.length);
      const prefix = afterRows.slice(0, operations.length);
      const identities = originalRows.map(row => JSON.stringify(row?.[identityFieldId] ?? null));
      const prefixIdentities = prefix.map(row => JSON.stringify(row?.[identityFieldId] ?? null));
      const quantities = originalRows.map(row => JSON.stringify(row?.[quantityRecordFieldId(candidate)] ?? null));
      const prefixQuantities = prefix.map(row => JSON.stringify(row?.[quantityRecordFieldId(candidate)] ?? null));
      const markers = originalRows.map(row => JSON.stringify(row?.[factFieldId] ?? null));
      const prefixMarkers = prefix.map(row => JSON.stringify(row?.[factFieldId] ?? null));
      preservationResult = {
        status: afterQuery.status,
        rowCount: afterRows.length,
        identitiesUnchanged: deepEqual(identities, prefixIdentities),
        quantitiesUnchanged: deepEqual(quantities, prefixQuantities),
        markersUnchanged: deepEqual(markers, prefixMarkers),
        prefix,
        afterRows,
      };
    } else {
      preservationResult = {status: 'blocked', error: preservationError};
    }
  }
  return {
    caseId,
    roleId,
    initial,
    rowCounts,
    rows,
    repeatedRows: Array.isArray(repeated.rows) ? repeated.rows : null,
    identityValues,
    nonEmptyIdentity,
    identityUnique: identitySet.size === identityValues.length,
    factValues,
    expectedMarkers,
    worldHash: canonicalHash(world),
    specHash: (() => { try { return candidateSpecification(candidate).specIdentity?.specHash ?? null; } catch { return null; } })(),
    failures,
    preservation: preservationResult,
    queryStatus: finalQuery.status,
  };
}

function quantityRecordFieldId(candidate) {
  return arrayOf(candidate?.model?.entities)
    .flatMap(entity => arrayOf(entity.fields))
    .filter(field => field.valueType?.kind === 'list')
    .flatMap(field => arrayOf(field.valueType?.elementType?.fields))
    .find(field => matchesAny(modelFieldTokens(field), QUANTITY_TERMS))?.id ?? null;
}

// ---------------------------------------------------------------------------
// 检查组装
// ---------------------------------------------------------------------------
function bindingChecks({contract, binding}) {
  const checks = [];
  const structureOk = Boolean(
    !binding.blocked
    && binding.identityElement && binding.factElement
    && binding.listField
    && binding.write?.record?.fields?.[binding.identityElement.id]
    && binding.write?.record?.fields?.[binding.factElement.id]
    && binding.queryProjectsBoth,
  );
  const structureDiagnostics = [];
  if (!structureOk) {
    if (!binding.identityElement) structureDiagnostics.push(diagnostic(OBSERVATION_CODES.BINDING_MISSING, "The record element has no identity field (id/seq or an equivalent recognized label)", '/object/identity'));
    if (!binding.factElement) structureDiagnostics.push(diagnostic(OBSERVATION_CODES.BINDING_MISSING, "The record element has no saved fact field (marker or an equivalent recognized label)", '/object/fact'));
    if (binding.identityElement && !binding.write?.record?.fields?.[binding.identityElement.id]) structureDiagnostics.push(diagnostic(OBSERVATION_CODES.DATAFLOW_MISSING, "The write expression does not bind the identity field", '/object/write/identityExprPresent'));
    if (binding.factElement && !binding.write?.record?.fields?.[binding.factElement.id]) structureDiagnostics.push(diagnostic(OBSERVATION_CODES.DATAFLOW_MISSING, "The write expression does not bind the fact field", '/object/write/factExprPresent'));
    if (!binding.queryProjectsBoth) structureDiagnostics.push(diagnostic(OBSERVATION_CODES.DATAFLOW_MISSING, "The read query does not project both identity and fact fields", '/object/read/columns'));
  }
  checks.push(checkResult({
    id: 'structure.binding',
    kind: 'structure',
    expected: "The written record, identity and fact in the same record element, read query and audience are all bound by semantic role",
    actual: binding.blocked ? {binding: false, code: binding.code, candidates: binding.candidates ?? []} : {
      listFieldId: binding.listField.id,
      identityRecordFieldId: binding.identityElement.id,
      factRecordFieldId: binding.factElement.id,
      queryId: binding.query.id,
      audienceRoles: binding.audienceRoles,
      sameRecordElement: true,
    },
    status: binding.blocked ? 'blocked' : (structureOk ? 'passed' : 'failed'),
    diagnostics: binding.blocked ? [diagnostic(binding.code, binding.message, '/object')] : structureDiagnostics,
  }));
  checks.push(checkResult({
    id: 'dataflow.write',
    kind: 'dataflow',
    expected: "The write expression includes identity and fact; the query source is the written record; the projection includes both",
    actual: binding.blocked ? {executed: false} : {
      actionId: binding.write.action.id,
      recordExprIdentity: Boolean(binding.write.record.fields[binding.identityElement.id]),
      recordExprFact: Boolean(binding.write.record.fields[binding.factElement.id]),
      querySourceFieldId: binding.query.source?.id ?? null,
      listFieldId: binding.listField.id,
      projectedFieldIds: binding.projectedFieldIds,
    },
    status: binding.blocked ? 'blocked' : (structureOk ? 'passed' : 'failed'),
    diagnostics: binding.blocked ? [diagnostic(binding.code, binding.message, '/object/write')] : structureDiagnostics,
  }));
  return checks;
}

function caseChecks({contract, binding, result, suffix = ''}) {
  const id = baseId => `${baseId}${suffix}`;
  const checks = [];
  const expectedMarkers = result.expectedMarkers;
  const expectedRowCount = contract.frozenCase?.expected?.rowCount ?? arrayOf(result.rows).length;
  const identityDiagnostics = [];
  if (result.failures.length) {
    for (const failure of result.failures) identityDiagnostics.push(diagnostic(failure.code, failure.message, failure.path));
  }
  if (result.queryStatus !== 'allowed') identityDiagnostics.push(diagnostic(OBSERVATION_CODES.QUERY_FAILED, "The read query did not return an allowed result"));
  const rowCountOk = result.rows.length === expectedRowCount;
  const nonEmptyOk = result.nonEmptyIdentity.every(Boolean);
  const uniqueOk = nonEmptyOk && result.identityUnique;
  if (!rowCountOk) identityDiagnostics.push(diagnostic(OBSERVATION_CODES.ROW_COUNT_MISMATCH, `Expected ${expectedRowCount} rows; received ${result.rows.length} rows`));
  if (!nonEmptyOk) identityDiagnostics.push(diagnostic(OBSERVATION_CODES.IDENTITY_MISSING, `Identity values include an empty value: ${JSON.stringify(result.identityValues)}`));
  if (!uniqueOk && nonEmptyOk) identityDiagnostics.push(diagnostic(OBSERVATION_CODES.IDENTITY_DUPLICATE, `Identity values must be distinct: ${JSON.stringify(result.identityValues)}`));
  const identityStatus = !result.failures.length && result.queryStatus === 'allowed' && rowCountOk && uniqueOk
    ? 'passed' : 'failed';
  checks.push(checkResult({
    id: id('identity.distinct'),
    kind: 'identity',
    expected: `Three row identities are nonempty and distinct (${contract.object?.identity?.recordFieldId ?? 'identity'})`,
    actual: {rowCount: result.rows.length, identityValues: result.identityValues, nonEmpty: result.nonEmptyIdentity, unique: uniqueOk, rowCounts: result.rowCounts, worldHash: result.worldHash, specHash: result.specHash},
    status: identityStatus,
    diagnostics: identityStatus === 'passed' ? [] : identityDiagnostics.filter(entry => [OBSERVATION_CODES.IDENTITY_MISSING, OBSERVATION_CODES.IDENTITY_DUPLICATE, OBSERVATION_CODES.ROW_COUNT_MISMATCH, OBSERVATION_CODES.QUERY_FAILED, OBSERVATION_CODES.OPERATION_DENIED].includes(entry.code)),
  }));
  const stable = deepEqual(result.rows, result.repeatedRows);
  checks.push(checkResult({
    id: id('identity.stable'),
    kind: 'identity',
    expected: "Two consecutive reads of the same world return identical rows and identity sets",
    actual: {stable, identities: result.identityValues, repeatedIdentities: arrayOf(result.repeatedRows).map(row => row?.[contract.object?.identity?.recordFieldId ?? ''])},
    status: stable ? 'passed' : 'failed',
    diagnostics: stable ? [] : [diagnostic(OBSERVATION_CODES.IDENTITY_UNSTABLE, "Two consecutive reads returned different rows or identity sets", '/checks/identity.stable')],
  }));
  const factMissing = result.factValues.some(value => value === undefined || value === null);
  const factWrongRows = expectedMarkers.map((expected, index) => ({index, expected, actual: result.factValues[index]})).filter(entry => !deepEqual(entry.expected, entry.actual));
  const factDiagnostics = [];
  if (factMissing) factDiagnostics.push(diagnostic(OBSERVATION_CODES.FACT_MISSING, "A returned row has no saved fact field"));
  if (factWrongRows.length) factDiagnostics.push(diagnostic(OBSERVATION_CODES.FACT_WRONG, `Saved facts differ from independent expectations: ${JSON.stringify(factWrongRows)}`));
  checks.push(checkResult({
    id: id('fact.saved'),
    kind: 'fact',
    expected: `Each row matches the corresponding independent saved-fact expectation: ${JSON.stringify(expectedMarkers)}`,
    actual: {markers: result.factValues, expectedMarkers, mismatches: factWrongRows, worldHash: result.worldHash},
    status: factMissing || factWrongRows.length || result.failures.length ? 'failed' : 'passed',
    diagnostics: result.failures.length ? identityDiagnostics : factDiagnostics,
  }));
  const preservation = result.preservation;
  const timeOk = Boolean(preservation && preservation.status === 'allowed' && preservation.identitiesUnchanged && preservation.quantitiesUnchanged && preservation.markersUnchanged);
  const timeDiagnostics = [];
  if (result.failures.length || !preservation) timeDiagnostics.push(diagnostic(OBSERVATION_CODES.FACT_TIME_CHANGED, "The frozen case did not complete, so fact timing cannot be verified"));
  else if (preservation.error) timeDiagnostics.push(diagnostic(OBSERVATION_CODES.OPERATION_DENIED, preservation.error.message));
  else if (!timeOk) timeDiagnostics.push(diagnostic(OBSERVATION_CODES.FACT_TIME_CHANGED, `Replenishment, shipment or later orders changed existing rows: ${JSON.stringify({identities: preservation.identitiesUnchanged, quantities: preservation.quantitiesUnchanged, markers: preservation.markersUnchanged})}`));
  checks.push(checkResult({
    id: id('fact.time'),
    kind: 'fact',
    expected: "Replenishment, partial shipment and a later order leave existing row identities, quantities and saved facts unchanged",
    actual: preservation ? {
      status: preservation.status,
      rowCount: preservation.rowCount,
      identitiesUnchanged: preservation.identitiesUnchanged,
      quantitiesUnchanged: preservation.quantitiesUnchanged,
      markersUnchanged: preservation.markersUnchanged,
    } : {executed: false},
    status: timeOk ? 'passed' : 'failed',
    diagnostics: timeOk ? [] : timeDiagnostics,
  }));
  const cardinalityOk = result.rowCounts.length === result.rows.length
    && result.rowCounts.every((entry, index) => entry.rowCount === index + 1)
    && result.rows.length === expectedRowCount;
  checks.push(checkResult({
    id: id('cardinality'),
    kind: 'cardinality',
    expected: "Each write operation creates exactly one row; the final row count matches the independent expectation",
    actual: {rowCounts: result.rowCounts, finalRowCount: result.rows.length, expectedRowCount},
    status: cardinalityOk ? 'passed' : 'failed',
    diagnostics: cardinalityOk ? [] : [diagnostic(OBSERVATION_CODES.ROW_COUNT_MISMATCH, `Each operation must add one row, with ${expectedRowCount} rows in total; received ${JSON.stringify(result.rowCounts)} / ${result.rows.length}`)],
  }));
  // audience 单独由 evaluate 主流程检查。
  return checks;
}

function audienceCheck({contract, binding, space, candidate}) {
  const roleId = contract.frozenCase?.roleId ?? binding.audienceRoles[0] ?? null;
  const action = arrayOf(candidate.model.actions).find(entry => entry.id === binding.write.action.id);
  const actionRoles = arrayOf(action?.allowedRoles);
  const queryRoles = arrayOf(binding.query.allowedRoles);
  const roleAllowed = Boolean(roleId && actionRoles.includes(roleId) && queryRoles.includes(roleId));
  const otherRoles = arrayOf(candidate.model.roles).map(role => role.id).filter(role => role !== roleId);
  let denialProven = false;
  const diagnostics = [];
  if (!roleAllowed) {
    diagnostics.push(diagnostic(OBSERVATION_CODES.AUDIENCE_DENIED, `Frozen role ${roleId} is not allowed by the action or query (action=${actionRoles.join(',') || "none"}; query=${queryRoles.join(',') || "none"})`));
  } else if (otherRoles.length) {
    const unauthorized = otherRoles.find(role => !queryRoles.includes(role));
    if (unauthorized) {
      const result = queryRows({candidate, world: candidateDefaults(space, candidate), queryId: binding.query.id, actorRoles: [unauthorized]});
      denialProven = result.status === 'denied' || arrayOf(result.reasonCodes).includes('ROLE_DENIED');
      if (!denialProven) diagnostics.push(diagnostic(OBSERVATION_CODES.AUDIENCE_DENIED, `Unauthorized role ${unauthorized} can still execute the read query`));
    }
  }
  return checkResult({
    id: 'audience',
    kind: 'audience',
    expected: "The frozen role can write and read; unauthorized roles are denied",
    actual: {roleId, actionRoles, queryRoles, denialProven},
    status: roleAllowed && (denialProven || !otherRoles.length) ? 'passed' : 'failed',
    diagnostics,
  });
}

// ---------------------------------------------------------------------------
// 公开 API
// ---------------------------------------------------------------------------
/** Evaluate one observation contract by real execution. Pure: input contract is not mutated. */
export function evaluateObservationContract({contract, space, workingCandidate} = {}) {
  const source = clone(contract);
  if (!isPlainObject(source) || !isPlainObject(workingCandidate?.model)) {
    return {...(isPlainObject(source) ? source : {schema: OBSERVATION_SCHEMA, checks: [], status: 'blocked', blockers: []}), status: 'blocked', checks: arrayOf(source?.checks), blockers: [{code: OBSERVATION_CODES.BINDING_MISSING, message: "An executable working candidate model is missing", checkId: 'structure.binding', requirementId: source?.requirementId ?? null, targetStageId: source?.dueStageId ?? null}]};
  }
  const binding = bindRecordRelationship({model: workingCandidate.model, queryModule: workingCandidate.queryModule});
  const checks = bindingChecks({contract: source, binding});
  let status = checks.some(entry => entry.status === 'blocked') ? 'blocked' : (checks.some(entry => entry.status === 'failed') ? 'failed' : 'passed');
  if (status !== 'blocked' && isPlainObject(source.frozenCase)) {
    const cases = [source.frozenCase, ...arrayOf(source.frozenCase.variants)];
    for (const caseSpec of cases) {
      const isVariant = caseSpec !== source.frozenCase;
      const suffix = isVariant ? `@${caseSpec.id}` : '';
      const result = runCase({space, candidate: workingCandidate, contract: source, caseSpec, caseId: caseSpec.id, preservation: source.frozenCase.preservation});
      for (const check of caseChecks({contract: source, binding, result, suffix})) checks.push(check);
    }
    checks.push(audienceCheck({contract: source, binding, space, candidate: workingCandidate}));
    if (checks.some(entry => entry.status === 'blocked' && !entry.id.startsWith('structure') && !entry.id.startsWith('dataflow'))) status = 'failed';
    if (checks.some(entry => entry.status === 'failed')) status = 'failed';
  }
  const blockers = [];
  for (const check of checks) {
    if (check.status === 'passed') continue;
    const code = check.diagnostics?.[0]?.code ?? (check.status === 'blocked' ? OBSERVATION_CODES.BINDING_MISSING : 'OBSERVATION_CHECK_FAILED');
    blockers.push({
      code,
      message: check.diagnostics?.[0]?.message ?? `${check.id} ${check.status}`,
      checkId: check.id,
      requirementId: source.requirementId ?? null,
      targetStageId: source.dueStageId ?? null,
    });
  }
  if (status === 'blocked' && !blockers.length) {
    blockers.push({code: OBSERVATION_CODES.BINDING_MISSING, message: "The contract structure binding is unavailable", checkId: 'structure.binding', requirementId: source.requirementId ?? null, targetStageId: source.dueStageId ?? null});
  }
  return {...source, checks, status, blockers};
}

function explicitReadback({descriptor, shell, space, candidate}) {
  const sourceRefs = new Set(descriptor.sourceRefs);
  const trajectories = space.trajectories.filter(item => item.sourceRefs?.some(id => sourceRefs.has(id)));
  const checks = [];
  for (const trajectory of trajectories) {
    const readIndex = trajectory.steps.findIndex(step => step.kind === 'query' && step.expect?.includesRow);
    if (readIndex < 1) continue;
    const read = trajectory.steps[readIndex];
    const query = candidate.queryModule?.queries.find(operation => operation.id === read.queryId);
    const store = query?.source?.op === 'field' && query.source.id;
    const key = query?.businessKey;
    if (!store || !key?.columns?.length) continue;
    const writers = trajectory.steps.slice(0, readIndex).filter(step => step.kind === 'action' && step.expect?.status === 'allowed' &&
      candidate.model.actions.find(action => action.id === step.actionId)?.effects.some(effect => effect.fieldId === store));
    if (writers.length !== 1) continue;
    const run = runTrajectory(space, candidate, trajectory.id);
    const write = run.steps.find(step => step.id === writers[0].id);
    const returned = run.steps[readIndex];
    const distinctKeys = rows => rows.every(row => key.columns.every(column => row[column] != null)) &&
      new Set(rows.map(row => JSON.stringify(key.columns.map(column => row[column])))).size === rows.length;
    const matched = returned?.rows?.filter(row => Object.entries(read.expect.includesRow).every(([column, value]) => deepEqual(row[column], value))) ?? [];
    const allowed = !run.error && write?.status === 'allowed' && !deepEqual(write.before?.[store], write.after?.[store]) &&
      returned?.status === read.expect.status && matched.length === 1 && distinctKeys(returned.rows);
    checks.push(checkResult({id: trajectory.id, kind: 'typed-readback', expected: read.expect, status: allowed ? 'passed' : 'failed',
      ...(allowed ? {} : {diagnostics: [diagnostic(OBSERVATION_CODES.FACT_WRONG, "The source scenario write, business key or query expectation did not pass.")]})}));
  }
  if (!checks.length) return shell;
  const blocked = checks.filter(check => check.status !== 'passed');
  return {...shell, bindingBasis: 'source-scenario', checks, status: blocked.length ? 'failed' : 'passed',
    blockers: blocked.map(check => ({...check.diagnostics[0], checkId: check.id, requirementId: descriptor.requirementId, targetStageId: shell.dueStageId}))};
}

/** Build observation contracts for persist/readback requirements of the current working size. */
export function buildObservationContracts({space, view = null, readback = null, workingCandidate = null, now = null} = {}) {
  void view; void now;
  const descriptors = requirementDescriptors({space, readback: readback ?? analyzePersistReadback({model: workingCandidate?.model, queryModule: workingCandidate?.queryModule})});
  const contracts = [];
  const byRequirement = {};
  for (const descriptor of descriptors) {
    const usesLegacyOversoldCase = !space?.sourceLedger || /超卖|oversold/iu.test(descriptor.text);
    const binding = workingCandidate?.model && usesLegacyOversoldCase
      ? bindRecordRelationship({model: workingCandidate.model, queryModule: workingCandidate.queryModule})
      : {blocked: true, code: OBSERVATION_CODES.BINDING_MISSING, message: "Review the saved object, business key, write operation and readback query for this source obligation."};
    const shell = buildContractShell({requirement: descriptor, space, readback, workingCandidate, binding});
    const evaluated = usesLegacyOversoldCase ? evaluateObservationContract({contract: shell, space, workingCandidate}) :
      workingCandidate?.model ? explicitReadback({descriptor, shell, space, candidate: workingCandidate}) : shell;
    contracts.push(evaluated);
    byRequirement[descriptor.requirementId] = evaluated;
  }
  return {contracts, byRequirement};
}
