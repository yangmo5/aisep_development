// space/hci/readback.mjs — 保存→回看确定性检查（HCI-CONTRACT §2.4）。
//
// 纯确定性：只读工作候选的 model/queryModule；不执行、不写盘。
// 匹配不使用字段 id 精确相等，而是用 label/name/id 尾段 + 业务同义词表：
// `oversold ↔ marker ↔ 超卖 ↔ 标记` 视为同一事实，否则模板“已修复”空间会被误报 broken。
// 反例（sales.delivery/sales.draft）历史行元素只有 action/quantity，即使同义匹配也没有
// oversold/marker，因此仍必须 broken；同时行缺少 orderId 类身份字段 → IDENTITY_MISSING。

export const READBACK_CODES = Object.freeze({
  FACT_NOT_SAVED: 'READBACK_FACT_NOT_SAVED',
  FACT_NOT_PROJECTED: 'READBACK_FACT_NOT_PROJECTED',
  IDENTITY_MISSING: 'READBACK_IDENTITY_MISSING',
  QUERY_MISSING: 'READBACK_QUERY_MISSING',
  FACT_WRITE_UNBOUND: 'READBACK_FACT_WRITE_UNBOUND',
  IDENTITY_WRITE_UNBOUND: 'READBACK_IDENTITY_WRITE_UNBOUND',
  READ_PATH_MISMATCH: 'READBACK_READ_PATH_MISMATCH',
  AUDIENCE_UNBOUND: 'READBACK_AUDIENCE_UNBOUND',
});

// 同义词组：组内任一词视为同一业务事实/对象。键为规范事实名。
export const READBACK_SYNONYMS = Object.freeze({
  oversold: Object.freeze(['oversold', 'oversoldataccept', 'oversold-before', 'marker', 'flag', '超卖', '超卖标记', '标记', '超卖状态']),
  identity: Object.freeze(['id', 'identity', 'orderid', 'order.id', 'seq', 'number', '订单号', '订单编号', '编号', '序号', '标识']),
  history: Object.freeze(['history', 'historyaction', '历史', '历史记录', '记录', '列表', '记录列表', '回看']),
  quantity: Object.freeze(['quantity', 'qty', 'amount', '数量', '件数']),
  action: Object.freeze(['action', '动作', '操作', '类型']),
  saved: Object.freeze(['save', 'saved', 'persist', 'record', '保存', '记录', '持久', '留痕', '回存']),
  readback: Object.freeze(['readback', 'read', 'query', 'list', 'view', '回看', '查询', '列表', '读取', '查看', '显示', '历史']),
});

// Use the named order identity for an order readback when present. A storage sequence
// can distinguish rows while masking duplicate business order numbers.
export function isOrderBusinessIdentity(field) {
  const values = [field?.id, field?.name].filter(value => typeof value === 'string');
  return values.some(value => /(?:^|[._:\s-])order[._:\s-]*(?:id|no|number|code)$/i.test(value) || /^(?:销售)?订单(?:号|编号|标识)$/.test(value));
}

const SAVE_WORDS = /保存|记录|标记|持久|回存|留痕|写入|\b(?:save[ds]?|saving|store[ds]?|storing|persist(?:s|ed|ing)?|record(?:s|ed|ing)?)\b/i;
const READBACK_WORDS = /回看|查询|列表|读取|查看|显示|历史|\b(?:read(?:s|ing)?(?:[\s-]?back)?|quer(?:y|ies|ied|ying)|lists?|view(?:s|ed|ing)?|show(?:s|n|ing|ed)?|display(?:s|ed|ing)?|history)\b/i;
const IDENTITY_TERMS = new Set(READBACK_SYNONYMS.identity);
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const safeString = value => (typeof value === 'string' ? value : '');

/** Split identifiers (`field.order.oversold`, `oversoldAtAccept`) into lowercase tokens. */
export function identifierTokens(value) {
  const text = safeString(value);
  if (!text.length) return [];
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z0-9\u4e00-\u9fff]+/)
    .flatMap(part => (part.length >= 1 ? [part.toLowerCase()] : []))
    .filter(token => token.length >= 2 || /[\u4e00-\u9fff]/.test(token))
    .filter(token => !FORBIDDEN.has(token));
}

function synonymsForToken(token) {
  const normalized = token.toLowerCase();
  const matched = new Set([normalized]);
  for (const group of Object.values(READBACK_SYNONYMS)) {
    // 只在 token 与同义词精确相等，或中文/长词被包含时扩展（避免 order→orderid 之类误匹配）。
    const hit = group.some(term => {
      const value = term.toLowerCase();
      if (normalized === value) return true;
      if (value.length >= 4 && normalized.includes(value)) return true;
      if (/[\u4e00-\u9fff]/.test(value) && normalized.includes(value)) return true;
      return false;
    });
    if (hit) for (const term of group) matched.add(term.toLowerCase());
  }
  return matched;
}

/** Expanded label token set for a field/column (id 尾段 + name + 同义词)。 */
export function labelTokens({id, name, label, text} = {}) {
  const tokens = new Set();
  const segments = String(safeString(id)).split('.');
  const raw = [segments.at(-1), name, label, text];
  for (const value of raw) for (const token of identifierTokens(value)) for (const synonym of synonymsForToken(token)) tokens.add(synonym);
  return tokens;
}

const intersects = (left, right) => {
  const rightSet = right instanceof Set ? right : new Set(right ?? []);
  for (const token of left ?? []) if (rightSet.has(token)) return true;
  return false;
};

/** Requirement text looks like “保存…并回看…”。 */
const nonObservationKinds = new Set(['quality', 'scope', 'example', 'interaction_request', 'unknown']);
export const isReadbackObligationKind = kind => !nonObservationKinds.has(kind);

export function isPersistReadbackRequirement(text) {
  const value = safeString(text);
  return SAVE_WORDS.test(value) && READBACK_WORDS.test(value);
}

function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) {
    for (const field of arrayOf(entity.fields)) {
      index.set(field.id, {...field, entityId: entity.id, entityName: entity.name ?? entity.id});
    }
  }
  return index;
}

function actionLabel(action) {
  return action?.name ?? action?.id ?? '';
}

function fieldLabel(field) {
  return field?.name ?? field?.id ?? '';
}

function valueTypeRecordFields(field) {
  if (field?.valueType?.kind === 'list' && field.valueType.elementType?.kind === 'record') {
    return arrayOf(field.valueType.elementType.fields);
  }
  return [];
}

function querySourceFieldId(query) {
  return query?.source?.op === 'field' ? query.source.id : null;
}

function queryProjectedFieldIds(query) {
  const fromResult = valueTypeRecordFields({valueType: query?.resultType}).map(field => field.id);
  if (fromResult.length) return fromResult;
  const projection = query?.projection;
  if (projection?.op === 'record' && isPlainObject(projection.fields)) return Object.keys(projection.fields).sort(compareUnits);
  return [];
}

/** Collect every record-constructor expression inside an AST. */
export function recordExpressions(expression, out = []) {
  if (expression === null || expression === undefined || typeof expression !== 'object') return out;
  if (Array.isArray(expression)) {
    for (const item of expression) recordExpressions(item, out);
    return out;
  }
  if (expression.op === 'record' && isPlainObject(expression.fields)) out.push(expression);
  for (const value of Object.values(expression)) recordExpressions(value, out);
  return out;
}

/** Field ids referenced by an expression AST. */
export function expressionFieldIds(expression, out = new Set()) {
  if (expression === null || expression === undefined || typeof expression !== 'object') return out;
  if (Array.isArray(expression)) {
    for (const item of expression) expressionFieldIds(item, out);
    return out;
  }
  if (expression.op === 'field' && typeof expression.id === 'string') out.add(expression.id);
  for (const value of Object.values(expression)) expressionFieldIds(value, out);
  return out;
}

/** Find the write action whose record constructor binds both identity and fact record fields. */
export function findWriteRecord({model, listFieldId, identityFieldId, factFieldId} = {}) {
  for (const action of arrayOf(model?.actions)) {
    for (const effect of arrayOf(action.effects)) {
      if (effect.fieldId !== listFieldId) continue;
      for (const record of recordExpressions(effect.value)) {
        if (record.fields[identityFieldId] && record.fields[factFieldId]) return {action, effect, record};
      }
    }
  }
  return null;
}

/**
 * Deterministic persist→readback analysis for a candidate model + query module.
 * @returns {{relations:array, checks:object, writtenFields:array, queries:array, facts:array, listFields:array}}
 */
export function analyzePersistReadback({model, queryModule} = {}) {
  const fieldIndex = modelFieldIndex(model);
  const writtenFields = [];
  const writtenBy = new Map();
  for (const action of arrayOf(model?.actions)) {
    for (const effect of arrayOf(action.effects)) {
      const field = fieldIndex.get(effect.fieldId);
      if (!field) continue;
      if (!writtenBy.has(effect.fieldId)) writtenBy.set(effect.fieldId, []);
      writtenBy.get(effect.fieldId).push(action.id);
      if (!writtenFields.some(entry => entry.id === effect.fieldId)) {
        writtenFields.push({
          id: effect.fieldId,
          label: fieldLabel(field),
          actionId: action.id,
          entityId: field.entityId,
          valueType: field.valueType,
          tokens: [...labelTokens({id: field.id, name: field.name})],
        });
      }
    }
  }
  const listFields = [...fieldIndex.values()]
    .filter(field => Array.isArray(valueTypeRecordFields(field)) && valueTypeRecordFields(field).length)
    .map(field => ({
      id: field.id,
      label: fieldLabel(field),
      entityId: field.entityId,
      elementFieldIds: valueTypeRecordFields(field).map(element => element.id),
      writtenBy: writtenBy.get(field.id) ?? [],
      tokens: [...labelTokens({id: field.id, name: field.name})],
    }));
  const queries = arrayOf(queryModule?.queries).map(query => {
    const sourceFieldId = querySourceFieldId(query);
    const sourceField = sourceFieldId ? fieldIndex.get(sourceFieldId) : null;
    const elementFields = valueTypeRecordFields(sourceField);
    const projectedFieldIds = queryProjectedFieldIds(query);
    const projectedMeta = projectedFieldIds.map(id => {
      const element = elementFields.find(field => field.id === id);
      return {id, name: element?.name, tokens: [...labelTokens({id, name: element?.name ?? id})]};
    });
    return {
      id: query.id,
      label: query.name ?? query.id,
      sourceFieldId,
      sourceFieldLabel: sourceField ? fieldLabel(sourceField) : null,
      isListSource: Boolean(sourceField && elementFields.length),
      elementFieldIds: elementFields.map(field => field.id),
      elementFields: elementFields.map(field => ({
        id: field.id,
        tokens: [...labelTokens({id: field.id, name: field.name ?? field.id})],
      })),
      projectedFieldIds,
      projectedFields: projectedMeta,
      allowedRoles: [...arrayOf(query.allowedRoles)],
    };
  });
  const modelRoleIds = new Set(arrayOf(model?.roles).map(role => role.id));
  const facts = writtenFields.filter(entry => entry.valueType?.kind !== 'list' && entry.valueType?.kind !== 'record');
  const relations = [];
  const checks = {
    hasQueryModule: arrayOf(queryModule?.queries).length > 0,
    anyChecked: false,
    anyBroken: false,
    sameRecord: false,
    writeBindsFact: false,
    writeBindsIdentity: false,
    queryProjectsBoth: false,
    audienceAllowed: false,
  };
  for (const fact of facts) {
    for (const query of queries) {
      if (!query.isListSource) continue;
      const listField = listFields.find(entry => entry.id === query.sourceFieldId) ?? null;
      const elementFields = query.elementFields;
      const identityElement = elementFields.find(isOrderBusinessIdentity)
        ?? elementFields.find(element => intersects(element.tokens, IDENTITY_TERMS)) ?? null;
      const factElement = elementFields.find(element => intersects(element.tokens, fact.tokens)) ?? null;
      const projectedSet = new Set(query.projectedFieldIds);
      const factProjected = Boolean(factElement && projectedSet.has(factElement.id));
      const identity = Boolean(identityElement && projectedSet.has(identityElement.id));
      const write = (identityElement && factElement)
        ? findWriteRecord({model, listFieldId: query.sourceFieldId, identityFieldId: identityElement.id, factFieldId: factElement.id})
        : null;
      const writeBindsFact = Boolean(write && write.record.fields[factElement.id]);
      const writeBindsIdentity = Boolean(write && write.record.fields[identityElement.id]);
      const queryProjectsBoth = Boolean(identityElement && factElement && projectedSet.has(identityElement.id) && projectedSet.has(factElement.id));
      const sameRecord = Boolean(
        identityElement && factElement && listField
        && query.elementFieldIds.includes(identityElement.id)
        && query.elementFieldIds.includes(factElement.id)
        && query.sourceFieldId === listField.id,
      );
      const audienceAllowed = query.allowedRoles.length > 0
        && query.allowedRoles.every(roleId => modelRoleIds.has(roleId));
      const structural = sameRecord && writeBindsFact && writeBindsIdentity && queryProjectsBoth && audienceAllowed && factProjected && identity;
      const diagnostics = [];
      if (!factProjected) {
        diagnostics.push({code: READBACK_CODES.FACT_NOT_PROJECTED, message: `Saved fact ${fact.id} (${fact.label}) is absent from the projected columns of query ${query.id} (columns: ${query.projectedFieldIds.join(',') || "none"})`});
      }
      if (!identity) diagnostics.push({code: READBACK_CODES.IDENTITY_MISSING, message: `Query ${query.id} returns rows without a stable identity field, such as orderId; individual orders cannot be read back`});
      if (!writeBindsFact) {
        diagnostics.push({code: READBACK_CODES.FACT_WRITE_UNBOUND, message: `Write action ${write?.action?.id ?? "(not found)"} has no fact field in its record expression: ${factElement?.id ?? "(unbound)"}`});
      }
      if (!writeBindsIdentity) {
        diagnostics.push({code: READBACK_CODES.IDENTITY_WRITE_UNBOUND, message: `Write action ${write?.action?.id ?? "(not found)"} has no identity field in its record expression: ${identityElement?.id ?? "(unbound)"}`});
      }
      if (!sameRecord || !queryProjectsBoth) {
        diagnostics.push({code: READBACK_CODES.READ_PATH_MISMATCH, message: `Query ${query.id} reads a record or projection that differs from the written object; the same record element must include identity and fact fields`});
      }
      if (!audienceAllowed) {
        diagnostics.push({code: READBACK_CODES.AUDIENCE_UNBOUND, message: `Query ${query.id} has no audience roles, or its audience roles are undeclared in the model (${query.allowedRoles.join(',') || "none"})`});
      }
      const status = structural ? 'checked' : 'broken';
      if (status === 'checked') checks.anyChecked = true; else checks.anyBroken = true;
      checks.sameRecord = checks.sameRecord || sameRecord;
      checks.writeBindsFact = checks.writeBindsFact || writeBindsFact;
      checks.writeBindsIdentity = checks.writeBindsIdentity || writeBindsIdentity;
      checks.queryProjectsBoth = checks.queryProjectsBoth || queryProjectsBoth;
      checks.audienceAllowed = checks.audienceAllowed || audienceAllowed;
      relations.push({
        id: `rel.readback.${fact.id}.${query.id}`,
        type: 'persist-readback',
        factFieldId: fact.id,
        factLabel: fact.label,
        factActionIds: writtenBy.get(fact.id) ?? [],
        queryId: query.id,
        queryLabel: query.label,
        status,
        diagnostics,
        details: {
          writtenFields: writtenFields.filter(entry => entry.id === fact.id).map(entry => ({id: entry.id, label: entry.label, actionId: entry.actionId})),
          write: write ? {
            actionId: write.action.id,
            listFieldId: query.sourceFieldId,
            identityRecordFieldId: identityElement?.id ?? null,
            factRecordFieldId: factElement?.id ?? null,
          } : null,
          queries: [{
            id: query.id,
            label: query.label,
            projectedFieldIds: [...query.projectedFieldIds],
            elementFieldIds: [...query.elementFieldIds],
            rowsSample: null,
          }],
          checks: {factProjected, identity, sameRecord, writeBindsFact, writeBindsIdentity, queryProjectsBoth, audienceAllowed},
        },
      });
    }
  }
  checks.queryMissing = listFields.length > 0 && !checks.hasQueryModule;
  return {relations, checks, writtenFields, queries, facts, listFields};
}

/** Facts whose labels match the requirement text (labels via 同义词 + 文本关键词)。 */
export function factsForRequirement(analysis, requirementText) {
  const text = safeString(requirementText);
  const requirementTokens = labelTokens({text});
  return arrayOf(analysis?.facts).filter(fact => intersects(labelTokens({id: fact.id, name: fact.label}), requirementTokens));
}

/**
 * Requirement-level persist/readback evaluation (§2.4 判定“保存/回看要求”)。
 * Returns null when the requirement is not a persist/readback requirement.
 */
export function evaluateReadbackRequirement({analysis, requirementText, kind} = {}) {
  if (!isReadbackObligationKind(kind) || !isPersistReadbackRequirement(requirementText)) return null;
  const analysisResult = analysis ?? {relations: [], checks: {}, facts: [], queries: [], writtenFields: [], listFields: []};
  const matchedFacts = factsForRequirement(analysisResult, requirementText);
  const requirementTokens = labelTokens({text: requirementText});
  const fallbackFacts = arrayOf(analysisResult.facts).filter(fact => intersects(fact.tokens ?? labelTokens({id: fact.id, name: fact.label}), requirementTokens));
  const facts = matchedFacts.length ? matchedFacts : fallbackFacts;
  const checks = {...analysisResult.checks};
  if (!facts.length) {
    return {
      status: 'broken',
      factFieldId: null,
      queryId: arrayOf(analysisResult.queries)[0]?.id ?? null,
      diagnostics: [{
        code: READBACK_CODES.FACT_NOT_SAVED,
        message: "The requirement calls for saving and reading back facts, but no written scalar fact field matches it",
      }],
      details: {
        writtenFields: arrayOf(analysisResult.writtenFields).map(entry => ({id: entry.id, label: entry.label, actionId: entry.actionId})),
        queries: arrayOf(analysisResult.queries).map(query => ({id: query.id, label: query.label, projectedFieldIds: [...query.projectedFieldIds], elementFieldIds: [...query.elementFieldIds], rowsSample: null})),
        checks: {factProjected: false, identity: false},
      },
    };
  }
  if (!arrayOf(analysisResult.queries).length || checks.queryMissing) {
    return {
      status: 'broken',
      factFieldId: facts[0].id,
      queryId: null,
      diagnostics: [{
        code: READBACK_CODES.QUERY_MISSING,
        message: analysisResult.checks?.queryMissing
          ? "The model has a list field but no query module to read back saved facts"
          : "The model declares no query to read back saved facts",
      }],
      details: {
        writtenFields: facts.map(fact => ({id: fact.id, label: fact.label, actionId: fact.actionId})),
        queries: [],
        checks: {factProjected: false, identity: false},
      },
    };
  }
  const related = arrayOf(analysisResult.relations).filter(relation => facts.some(fact => fact.id === relation.factFieldId));
  const checked = related.find(relation => relation.status === 'checked') ?? null;
  const representative = checked ?? related[0] ?? null;
  if (!representative) {
    return {
      status: 'broken',
      factFieldId: facts[0].id,
      queryId: arrayOf(analysisResult.queries)[0]?.id ?? null,
      diagnostics: [{code: READBACK_CODES.FACT_NOT_PROJECTED, message: "No list query projection is available for saved facts"}],
      details: {writtenFields: [], queries: [], checks: {factProjected: false, identity: false}},
    };
  }
  const diagnostics = checked ? [] : related.flatMap(relation => relation.diagnostics);
  return {
    status: checked ? 'checked' : 'broken',
    factFieldId: representative.factFieldId,
    queryId: representative.queryId,
    diagnostics: diagnostics.slice(0, 4),
    details: {
      ...representative.details,
      writtenFields: facts.map(fact => ({id: fact.id, label: fact.label, actionId: fact.actionId})),
    },
  };
}

/** Human label for a requirement/rule match used by relation panels. */
export function readbackSummary(relation) {
  if (!relation) return '';
  if (relation.status === 'checked') return "Each record exposes its saved facts through a stable identity";
  return arrayOf(relation.diagnostics).map(diagnostic => diagnostic.message).join("; ");
}
