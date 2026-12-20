// space/hci/repair.mjs — 同项目最小结构修复（HCI-ITERATION-2 §3）。
//
// `buildReadbackRepairProposal({space, view, contract, policyChoice, now})`
//   针对 contract.kind=save-readback 的失败契约，生成“保存/回看”类型化局部修订：
//   订单身份计数器（created）、历史记录每行 orderSeq/marker、接单写入接单时事实与身份、
//   查询投影读取身份与事实；同时同步其它 append 该记录的 action（如 ship）保持 record 类型
//   可编译。只读 space/contract，不写盘。
//
// `applyReadbackRepair({space, contract, proposal, policyChoice, now})`
//   在内存克隆 space 上应用同一确定性修订，返回 {space: nextSpace, diff, contractAfter}；
//   由 workbench-service 再跑 validateSpace/buildCandidates/observation contracts 后落盘。
//
// 不变式：sources/sourceLedger/holes/decisions/stageContracts/fragments/observers 均不修改；
// 只改 base.model（实体字段/动作/查询）与 base.defaults。HCI 内不复制观察判定规则：
// contractAfter 由 space-core 的 observation 固定导出计算。
import {canonicalHash} from '../../identity.mjs';
import {spaceIdentity} from '../schema.mjs';
import {buildCandidates} from '../materialize.mjs';
import {analyzePersistReadback} from './readback.mjs';
import {buildObservationContracts, evaluateObservationContract, OBSERVATION_SCHEMA} from './observation.mjs';

export const REPAIR_SCHEMA = 'aisep-hci-local-repair/1';

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const unique = list => [...new Set(list)];
const nowIso = () => new Date().toISOString();
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const expression = {
  field: id => ({op: 'field', id}),
  literal: (valueType, value) => ({op: 'literal', valueType, value}),
  add: (left, right) => ({op: 'arithmetic', operator: 'add', left, right}),
  get: (rowVariable, fieldId) => ({op: 'get', record: {op: 'variable', name: rowVariable}, fieldId}),
};

const integerType = () => ({kind: 'integer', unit: 'item'});
const boolType = () => ({kind: 'bool'});
const textType = () => ({kind: 'text'});

function listQueries(space) {
  const model = space?.base?.model ?? {};
  const queries = [];
  for (const query of model.queries ?? []) queries.push({query, owner: 'model'});
  for (const query of space?.base?.queryModule?.queries ?? []) queries.push({query, owner: 'queryModule'});
  return queries;
}

function entityIndex(model) {
  const index = new Map();
  for (const entity of model?.entities ?? []) {
    for (const field of entity.fields ?? []) index.set(field.id, {entity, field});
  }
  return index;
}

function listFields(model) {
  const out = [];
  for (const entity of model?.entities ?? []) {
    for (const field of entity.fields ?? []) {
      if (field?.valueType?.kind === 'list' && field.valueType.elementType?.kind === 'record') out.push({entity, field});
    }
  }
  return out;
}

function queriesForList(space, listFieldId) {
  return listQueries(space).filter(({query}) => query?.source?.op === 'field' && query.source.id === listFieldId);
}

function actionAppenders(model, listFieldId) {
  return (model?.actions ?? []).filter(action => (action.effects ?? []).some(effect => effect?.fieldId === listFieldId));
}

function counterFieldIdFor(entity, listFieldId) {
  const prefix = listFieldId.includes('.') ? listFieldId.slice(0, listFieldId.lastIndexOf('.') + 1) : 'field.';
  return `${prefix}created`;
}

function contractBinding(space, contract) {
  const object = contract?.object ?? {};
  const model = space?.base?.model ?? {};
  const index = entityIndex(model);
  const listFieldId = object?.write?.recordFieldId ?? object?.read?.recordFieldId ?? null;
  const candidates = listFieldId ? [{field: index.get(listFieldId)?.field, entity: index.get(listFieldId)?.entity}] : listFields(model);
  const chosen = candidates.find(entry => entry?.field && queriesForList(space, entry.field.id).length > 0) ?? candidates[0] ?? null;
  const listField = chosen?.field ?? null;
  const entity = chosen?.entity ?? null;
  if (!listField) throw fail('REPAIR_BINDING_MISSING', '无法在工作候选模型中找到可保存/回看的记录列表字段', {contractId: contract?.id ?? null});
  const identity = object?.identity ?? {};
  const fact = object?.fact ?? {};
  const recordFieldIds = new Set((listField.valueType?.elementType?.fields ?? []).map(field => field.id));
  const queryEntry = (object?.read?.queryId ? listQueries(space).find(({query}) => query.id === object.read.queryId) : null)
    ?? queriesForList(space, listField.id)[0]
    ?? null;
  return {
    listField,
    entity,
    listFieldId: listField.id,
    identityRecordFieldId: identity.recordFieldId ?? 'orderSeq',
    factRecordFieldId: fact.recordFieldId ?? 'marker',
    counterFieldId: identity.fieldId ?? counterFieldIdFor(entity, listField.id),
    aggregateFactFieldId: fact.aggregateFieldId ?? null,
    writeActionId: object?.write?.actionId ?? null,
    query: queryEntry?.query ?? null,
    queryOwner: queryEntry?.owner ?? null,
    recordFieldIds,
    timeMeaning: fact.timeMeaning ?? 'accept-time',
  };
}

function ensureEntityField(entity, fieldId, valueType, name, sourceRefs) {
  if (!entity) return null;
  const existing = (entity.fields ?? []).find(field => field.id === fieldId);
  if (existing) return existing;
  const field = {
    id: fieldId,
    name,
    valueType,
    nullable: false,
    nonEmpty: false,
    sourceRefs: [...(sourceRefs ?? entity.sourceRefs ?? [])],
  };
  entity.fields = [...(entity.fields ?? []), field];
  return field;
}

function ensureRecordField(recordType, fieldId, valueType, name) {
  recordType.fields = recordType.fields ?? [];
  const existing = recordType.fields.find(field => field.id === fieldId);
  if (existing) return existing;
  const field = {id: fieldId, valueType, nullable: false, nonEmpty: false};
  recordType.fields.push(field);
  return field;
}

function syncRecordType(recordType, targetFields) {
  const byId = new Map(targetFields.map(field => [field.id, field]));
  recordType.fields = targetFields.map(field => clone(byId.get(field.id) ?? field));
}

function aggregateFactExpression(action, aggregateFactFieldId, fallback) {
  if (!aggregateFactFieldId) return fallback;
  const effect = (action?.effects ?? []).find(entry => entry.fieldId === aggregateFactFieldId);
  return effect ? clone(effect.value) : fallback;
}

function rebuildAppendEffect({effect, recordType, identityExpr, factExpr, identityFieldId, factFieldId}) {
  const targetFields = recordType.fields;
  const values = effect?.value;
  if (values?.op !== 'concat' || values.right?.op !== 'list' || !(values.right.items ?? []).length) {
    throw fail('REPAIR_BINDING_MISSING', '记录列表写入不是可识别的 append 表达式', {fieldId: effect?.fieldId ?? null});
  }
  const items = values.right.items.map(item => {
    if (item?.op !== 'record') return item;
    const next = clone(item);
    next.valueType = clone(item.valueType ?? {kind: 'record', fields: []});
    next.valueType.fields = targetFields.map(field => clone(field));
    const fields = clone(next.fields ?? {});
    for (const field of targetFields) {
      if (Object.hasOwn(fields, field.id)) continue;
      if (field.id === identityFieldId) fields[field.id] = clone(identityExpr);
      else if (field.id === factFieldId) fields[field.id] = clone(factExpr);
      else if (field.valueType?.kind === 'bool') fields[field.id] = expression.literal(boolType(), false);
      else if (field.valueType?.kind === 'integer') fields[field.id] = expression.literal(integerType(), 0);
      else if (field.valueType?.kind === 'text') fields[field.id] = expression.literal(textType(), '');
    }
    next.fields = fields;
    return next;
  });
  const right = clone(values.right);
  right.elementType = clone(recordType);
  right.items = items;
  return {...effect, value: {...values, right}};
}

function updateQueryProjection({space, query, identityFieldId, factFieldId}) {
  if (!query) return false;
  const rowVariable = query.rowVariable ?? 'row';
  const projection = query.projection;
  if (projection?.op === 'record') {
    projection.valueType = projection.valueType ?? {kind: 'record', fields: []};
    projection.valueType.fields = projection.valueType.fields ?? [];
    projection.fields = projection.fields ?? {};
    for (const fieldId of [identityFieldId, factFieldId]) {
      if (!projection.valueType.fields.some(field => field.id === fieldId)) {
        projection.valueType.fields.push({
          id: fieldId,
          valueType: fieldId === identityFieldId ? integerType() : boolType(),
          nullable: false,
          nonEmpty: false,
        });
      }
      projection.fields[fieldId] = expression.get(rowVariable, fieldId);
    }
  }
  const elementType = query.resultType?.elementType;
  if (elementType?.kind === 'record') {
    elementType.fields = elementType.fields ?? [];
    for (const fieldId of [identityFieldId, factFieldId]) {
      if (!elementType.fields.some(field => field.id === fieldId)) {
        elementType.fields.push({
          id: fieldId,
          valueType: fieldId === identityFieldId ? integerType() : boolType(),
          nullable: false,
          nonEmpty: false,
        });
      }
    }
  }
  const elementFieldIds = new Set((elementType?.fields ?? []).map(field => field.id));
  query.orderBy = (query.orderBy ?? []).map(entry => (elementFieldIds.has(entry.fieldId) ? entry : {...entry, fieldId: identityFieldId}));
  return true;
}

/** 确定性规划：返回 {nextSpace, diff, binding, writeAction, appenders}。 */
function planRepair({space, contract, policyChoice}) {
  if (!isPlainObject(space) || !isPlainObject(space.base?.model)) throw fail('REPAIR_RESULT_INVALID', '空间缺少 base.model，无法做结构修复');
  const binding = contractBinding(space, contract);
  const nextSpace = clone(space);
  const model = nextSpace.base.model;
  const index = entityIndex(model);
  const listEntry = index.get(binding.listFieldId);
  if (!listEntry) throw fail('REPAIR_BINDING_MISSING', `记录字段 ${binding.listFieldId} 不在模型中`);
  const {entity, field: listField} = listEntry;
  const recordType = listField.valueType.elementType;

  // 从实体布尔字段中推荐聚合事实字段（如 field.order.oversold）；契约未给出时按语义 token 推断。
  if (!binding.aggregateFactFieldId) {
    const factField = (entity.fields ?? []).find(field =>
      field?.id !== listField.id
      && field.valueType?.kind === 'bool'
      && /oversold|marker|超卖|标记|flag/i.test(String(field.id) + ' ' + String(field.name ?? '')));
    binding.aggregateFactFieldId = factField?.id ?? null;
  }

  // 1) 订单身份计数器（created）字段与初值。
  ensureEntityField(entity, binding.counterFieldId, integerType(), '订单创建计数器', listField.sourceRefs ?? entity.sourceRefs);
  nextSpace.base.defaults = {...(nextSpace.base.defaults ?? {})};
  if (!Object.hasOwn(nextSpace.base.defaults, binding.counterFieldId)) nextSpace.base.defaults[binding.counterFieldId] = 0;

  // 2) 记录元素新增身份/事实字段（同一条记录内）。
  ensureRecordField(recordType, binding.identityRecordFieldId, integerType(), '订单序号');
  ensureRecordField(recordType, binding.factRecordFieldId, boolType(), '保存标记');

  // 3) 写入动作（接单）写入身份（created+1）与接单时事实，并递增计数器。
  const appenders = actionAppenders(model, binding.listFieldId);
  const writeAction = (binding.writeActionId ? model.actions.find(action => action.id === binding.writeActionId) : null)
    ?? appenders[0]
    ?? null;
  if (!writeAction) throw fail('REPAIR_BINDING_MISSING', `没有动作写入记录字段 ${binding.listFieldId}`);
  const writeEffect = (writeAction.effects ?? []).find(effect => effect.fieldId === binding.listFieldId);
  const counterIncrement = expression.add(expression.field(binding.counterFieldId), expression.literal(integerType(), 1));
  const factExpr = aggregateFactExpression(writeAction, binding.aggregateFactFieldId, expression.literal(boolType(), false));
  for (const action of appenders) {
    const effect = (action.effects ?? []).find(entry => entry.fieldId === binding.listFieldId);
    const isWriteAction = action.id === writeAction.id;
    if (!isWriteAction) {
      // 核心观察契约要求“唯一写入动作在同一记录构造中同时绑定身份与事实”。发货等其它
      // append 若也写身份/事实会使绑定歧义，因此把非接单动作从该记录写入中移除（历史行
      // 只由接单产生）；这同时消除了 record 类型扩展后的编译不一致。
      action.effects = (action.effects ?? []).filter(entry => entry.fieldId !== binding.listFieldId);
      continue;
    }
    const rebuilt = rebuildAppendEffect({
      effect,
      recordType,
      identityExpr: counterIncrement,
      factExpr,
      identityFieldId: binding.identityRecordFieldId,
      factFieldId: binding.factRecordFieldId,
    });
    const withoutCounter = (action.effects ?? []).filter(entry => entry.fieldId !== binding.counterFieldId && entry.fieldId !== binding.listFieldId);
    const listIndex = (action.effects ?? []).findIndex(entry => entry.fieldId === binding.listFieldId);
    const counterEffect = {fieldId: binding.counterFieldId, value: counterIncrement};
    withoutCounter.splice(listIndex < 0 ? withoutCounter.length : Math.min(listIndex, withoutCounter.length), 0, counterEffect, rebuilt);
    action.effects = withoutCounter;
  }

  // 3.5) 观察契约的 fact.time 需要“补货/部分发货后再读取旧行”。原模型若没有
  // replenish/restock/补货 动作，契约会退回用 ship（guard 要求 ship.quantity<=stock，
  // 大数量补货场景会 GUARD_DENIED）。这里补一个环境补货动作，保持事实时间语义可执行。
  const stockField = (entity.fields ?? []).find(field =>
    field.valueType?.kind === 'integer'
    && /stock|onhand|available|库存|在库/i.test(String(field.id) + ' ' + String(field.name ?? '')));
  const existingReplenish = (model.actions ?? []).find(action => /replenish|restock|补货|入库/i.test(String(action.id) + ' ' + String(action.name ?? '')));
  let addedReplenish = null;
  if (stockField && !existingReplenish) {
    const actionId = 'action.order.replenish';
    const inputId = 'replenish.quantity';
    addedReplenish = {
      id: actionId,
      name: '补货',
      entityId: entity.id,
      sourceRefs: [...(listField.sourceRefs ?? entity.sourceRefs ?? [])],
      inputFields: [{
        id: inputId,
        name: '补货数量',
        valueType: integerType(),
        nullable: false,
        nonEmpty: false,
        sourceRefs: [...(listField.sourceRefs ?? entity.sourceRefs ?? [])],
      }],
      allowedRoles: [],
      guard: null,
      effects: [{
        fieldId: stockField.id,
        value: expression.add(expression.field(stockField.id), expression.field(inputId)),
      }],
    };
    model.actions = [...(model.actions ?? []), addedReplenish];
  }

  // 4) 查询投影读取同一记录的身份/事实列。
  const queries = listQueries(nextSpace);
  let queryUpdated = 0;
  for (const {query} of queries) {
    if (query?.source?.op !== 'field' || query.source.id !== binding.listFieldId) continue;
    if (updateQueryProjection({space: nextSpace, query, identityFieldId: binding.identityRecordFieldId, factFieldId: binding.factRecordFieldId})) queryUpdated += 1;
  }
  if (binding.query && !queries.some(({query}) => query.id === binding.query.id)) {
    throw fail('REPAIR_BINDING_MISSING', `查询 ${binding.query.id} 不在模型中`);
  }
  if (!queryUpdated) throw fail('REPAIR_BINDING_MISSING', `没有任何查询读取记录字段 ${binding.listFieldId}`);

  const policyChoiceValue = policyChoice?.marker?.timeMeaning ?? policyChoice?.['marker.timeMeaning'] ?? null;
  const diff = [
    {
      op: 'add-field',
      objectId: binding.counterFieldId,
      label: '订单创建计数器',
      before: null,
      after: {id: binding.counterFieldId, valueType: integerType(), defaultValue: 0},
      businessText: '新增逐单递增的创建序号，用于区分每一笔订单',
    },
    {
      op: 'add-record-field',
      objectId: `${binding.listFieldId}.${binding.identityRecordFieldId}`,
      label: '订单序号',
      before: null,
      after: {id: binding.identityRecordFieldId, valueType: integerType()},
      businessText: '订单历史每一行保存该订单自己的序号',
    },
    {
      op: 'add-record-field',
      objectId: `${binding.listFieldId}.${binding.factRecordFieldId}`,
      label: '保存标记',
      before: null,
      after: {id: binding.factRecordFieldId, valueType: boolType()},
      businessText: '订单历史每一行保存接单时确定的超卖标记',
    },
    ...(addedReplenish ? [{
      op: 'add-action',
      objectId: addedReplenish.id,
      label: '补货（环境输入）',
      before: null,
      after: {id: addedReplenish.id, name: addedReplenish.name, inputFields: [addedReplenish.inputFields[0].id], effects: [stockField.id]},
      businessText: '新增补货环境动作，用于验证补货后旧订单行身份/数量/保存标记不变',
    }] : []),
    {
      op: 'change-action',
      objectId: writeAction.id,
      label: writeAction.name ?? writeAction.id,
      businessText: '接单成功时写入该订单的序号与接单时保存标记',
    },
    ...appenders.filter(action => action.id !== writeAction.id).map(action => ({
      op: 'change-action',
      objectId: action.id,
      label: action.name ?? action.id,
      businessText: '不再把该动作追加到订单历史（历史行只由接单写入，保证每行身份/标记唯一对应一笔订单）',
    })),
    ...queries.filter(({query}) => query?.source?.op === 'field' && query.source.id === binding.listFieldId).map(({query}) => ({
      op: 'change-query',
      objectId: query.id,
      label: query.name ?? query.id,
      businessText: '列表读取每行订单序号与保存标记',
    })),
  ];
  const policyDependencies = [{
    id: 'marker.timeMeaning',
    label: '超卖标记的时间含义',
    selected: policyChoiceValue,
    required: true,
    options: [
      {value: 'accept-time', label: '按接单当时库存口径保存，旧行不被后续补货/发货改写', supported: true},
      {value: 'current-gap', label: '读取时按当前未履约缺口重算', supported: false, reason: '本轮只支持接单时保存；需后续政策版本能力'},
    ],
  }];
  const bindingSummary = {
    listFieldId: binding.listFieldId,
    writeActionId: writeAction.id,
    appenderActionIds: appenders.map(action => action.id),
    identityRecordFieldId: binding.identityRecordFieldId,
    factRecordFieldId: binding.factRecordFieldId,
    counterFieldId: binding.counterFieldId,
    queryIds: queries.filter(({query}) => query?.source?.op === 'field' && query.source.id === binding.listFieldId).map(({query}) => query.id),
    replenishActionId: addedReplenish?.id ?? existingReplenish?.id ?? null,
  };
  return {nextSpace, diff, policyDependencies, bindingSummary, writeAction, factExpr: clone(writeEffect ? factExpr : null)};
}

// ---------------------------------------------------------------------------
// 观察契约重算（只调用 space-core 固定导出）。
// ---------------------------------------------------------------------------
function readbackForCandidate(candidate) {
  const model = candidate?.model ?? {};
  const queryModule = candidate?.queryModule?.queries
    ? candidate.queryModule
    : {schema: 'aisep-rdl-query-module/1', queries: model.queries ?? []};
  return analyzePersistReadback({model, queryModule});
}

function workingCandidateFor(space) {
  const candidates = buildCandidates(space, {maxCandidates: 2048, maxMaterializations: 2048});
  const valid = (candidates?.candidates ?? []).filter(candidate => candidate?.valid !== false);
  if (!valid.length) return {candidates, candidate: null};
  const sorted = [...valid].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  return {candidates, candidate: sorted[0]};
}

function contractsFor(space, now = nowIso()) {
  const {candidate} = workingCandidateFor(space);
  if (!candidate) return {contracts: [], byRequirement: {}, candidate: null, evaluationError: null};
  try {
    const readback = readbackForCandidate(candidate);
    const result = buildObservationContracts({space, view: null, readback, workingCandidate: candidate, now});
    return {...result, candidate, evaluationError: null};
  } catch (error) {
    return {contracts: [], byRequirement: {}, candidate, evaluationError: {code: error?.code ?? 'OBSERVATION_CONTRACT_INVALID', message: String(error?.message ?? error)}};
  }
}

function contractForRequirement(built, contract, space, now = nowIso()) {
  const requirementId = contract?.requirementId;
  const fromIndex = requirementId ? built.byRequirement?.[requirementId] : null;
  const matched = (Array.isArray(fromIndex) ? fromIndex : fromIndex ? [fromIndex] : []).find(entry => entry?.id === contract?.id)
    ?? built.contracts.find(entry => entry?.requirementId === requirementId && (!contract?.id || entry.id === contract.id))
    ?? built.contracts.find(entry => entry?.requirementId === requirementId)
    ?? null;
  if (matched) return matched;
  if (contract && built.candidate) {
    try {
      return evaluateObservationContract({contract, space, workingCandidate: built.candidate});
    } catch {
      return null;
    }
  }
  return null;
}

function contractStatusSummary(contract) {
  if (!contract) return null;
  return {
    id: contract.id ?? null,
    requirementId: contract.requirementId ?? null,
    version: contract.version ?? null,
    status: contract.status ?? 'blocked',
    checks: (contract.checks ?? []).map(check => ({id: check.id, status: check.status, diagnostics: (check.diagnostics ?? []).map(item => item.code ?? null)})),
    blockers: clone(contract.blockers ?? []),
  };
}

function checksHash(contract) {
  return canonicalHash((contract?.checks ?? []).map(check => ({id: check.id, status: check.status, diagnostics: (check.diagnostics ?? []).map(item => item.code ?? null)})));
}

// ---------------------------------------------------------------------------
// Proposal
// ---------------------------------------------------------------------------
export function buildReadbackRepairProposal({space, view = null, contract = null, policyChoice = null, now = nowIso()}) {
  void view;
  if (!isPlainObject(space)) throw fail('REPAIR_RESULT_INVALID', '缺少空间对象');
  if (!isPlainObject(contract)) throw fail('REPAIR_BINDING_MISSING', '缺少观察契约，无法生成结构修复提案');
  const requirementId = contract.requirementId ?? null;
  let plan = null;
  const blockers = [];
  let notStructural = false;
  if (contract.status === 'passed') {
    notStructural = true;
    blockers.push({code: 'REPAIR_NOT_STRUCTURAL', message: '该要求已通过观察契约，无需结构修复；仅展示修复建议'});
  } else if (contract.kind && contract.kind !== 'save-readback') {
    notStructural = true;
    blockers.push({code: 'REPAIR_NOT_STRUCTURAL', message: `契约类型 ${contract.kind} 不在本轮类型化修复范围`});
  }
  try {
    plan = planRepair({space, contract, policyChoice});
  } catch (error) {
    blockers.push({code: error?.code ?? 'REPAIR_BINDING_MISSING', message: String(error?.message ?? error)});
  }
  const policy = plan?.policyDependencies?.[0] ?? null;
  const selected = policy?.selected ?? null;
  const selectedOption = policy?.options?.find(option => option.value === selected) ?? null;
  if (plan && !selected) blockers.push({code: 'POLICY_CHOICE_REQUIRED', message: '“超卖标记的时间含义”必须由用户选择后才能应用修复'});
  if (plan && selected && !selectedOption?.supported) blockers.push({code: 'POLICY_UNSUPPORTED', message: selectedOption?.reason ?? `策略 ${selected} 本轮不支持`});
  let expectedAfter = null;
  if (plan) {
    const built = contractsFor(plan.nextSpace, now);
    const after = contractForRequirement(built, contract, plan.nextSpace, now);
    expectedAfter = after
      ? {contractStatus: after.status ?? 'blocked', checks: contractStatusSummary(after).checks, note: '同一冻结案例重放（内存 nextSpace 计算）'}
      : {contractStatus: built.evaluationError ? 'blocked' : 'unknown', checks: [], note: built.evaluationError ? '观察契约模块不可用' : '无法在内存空间重算契约'};
  }
  const generation = {
    workingRevision: Number.isSafeInteger(space.revision) ? space.revision : null,
    workingHash: spaceIdentityHash(space),
    baselineId: null,
  };
  const proposal = {
    schema: REPAIR_SCHEMA,
    id: `repair.${requirementId ?? 'requirement'}.${String(generation.workingHash ?? '').slice(0, 8)}`,
    kind: 'save-readback',
    requirementId,
    contractId: contract.id ?? null,
    capabilityId: contract.capabilityId ?? null,
    generation,
    policyDependencies: plan?.policyDependencies ?? [{
      id: 'marker.timeMeaning',
      label: '超卖标记的时间含义',
      selected,
      required: true,
      options: [
        {value: 'accept-time', label: '按接单当时库存口径保存，旧行不被后续补货/发货改写', supported: true},
        {value: 'current-gap', label: '读取时按当前未履约缺口重算', supported: false, reason: '本轮只支持接单时保存；需后续政策版本能力'},
      ],
    }],
    diff: plan?.diff ?? [],
    binding: plan?.bindingSummary ?? null,
    affected: {
      requirementIds: requirementId ? [requirementId] : [],
      capabilityIds: contract.capabilityId ? [contract.capabilityId] : [],
      stageIds: unique([...(contract.scope?.stageIds ?? []), contract.dueStageId].filter(Boolean)),
      evidenceIds: [],
    },
    expectedAfter,
    applyable: Boolean(plan) && !notStructural && blockers.length === 0 && expectedAfter?.contractStatus === 'passed',
    blockers,
  };
  proposal.diffHash = canonicalHash(proposal.diff);
  proposal.proposalHash = canonicalHash(proposal);
  return proposal;
}

// ---------------------------------------------------------------------------
// Apply（纯函数）
// ---------------------------------------------------------------------------
export function applyReadbackRepair({space, contract = null, proposal = null, policyChoice = null, now = nowIso()}) {
  if (!isPlainObject(space)) throw fail('REPAIR_RESULT_INVALID', '缺少空间对象');
  if (!isPlainObject(proposal) || proposal.schema !== REPAIR_SCHEMA) throw fail('REPAIR_RESULT_INVALID', '缺少合法的修复提案');
  if (!isPlainObject(contract)) throw fail('REPAIR_RESULT_INVALID', '缺少观察契约');
  if (proposal.requirementId && contract.requirementId && proposal.requirementId !== contract.requirementId) {
    throw fail('REPAIR_RESULT_INVALID', '提案与观察契约的要求不一致', {proposalRequirementId: proposal.requirementId, contractRequirementId: contract.requirementId});
  }
  if (proposal.contractId && contract.id && proposal.contractId !== contract.id) {
    throw fail('REPAIR_RESULT_INVALID', '提案与观察契约 id 不一致', {proposalContractId: proposal.contractId, contractId: contract.id});
  }
  const chosen = policyChoice?.marker?.timeMeaning ?? policyChoice?.['marker.timeMeaning'] ?? null;
  if (chosen !== 'accept-time') {
    throw fail('REPAIR_POLICY_UNSUPPORTED', chosen ? `时间含义 ${chosen} 本轮不支持` : '必须选择“超卖标记的时间含义”政策后才能应用修复', {policyChoice: chosen});
  }
  const plan = planRepair({space, contract, policyChoice: {marker: {timeMeaning: chosen}}});
  const diffHash = canonicalHash(plan.diff);
  if (proposal.diffHash && proposal.diffHash !== diffHash) {
    throw fail('REPAIR_RESULT_INVALID', '提案内容与当前空间上的确定性修复不一致（可能过期或被篡改）', {expectedDiffHash: diffHash, actualDiffHash: proposal.diffHash});
  }
  const built = contractsFor(plan.nextSpace, now);
  const contractAfter = contractForRequirement(built, contract, plan.nextSpace, now);
  if (!contractAfter) {
    throw fail('REPAIR_RESULT_INVALID', '无法在内存修复结果上重算观察契约', {evaluationError: built.evaluationError});
  }
  return {space: plan.nextSpace, diff: plan.diff, contractAfter, binding: plan.bindingSummary, checksHash: checksHash(contractAfter)};
}

function spaceIdentityHash(space) {
  return spaceIdentity(space).spaceHash;
}

export {checksHash as _checksHash, contractStatusSummary as _contractStatusSummary, contractsFor as _contractsFor, planRepair as _planRepair, OBSERVATION_SCHEMA as _OBSERVATION_SCHEMA};
