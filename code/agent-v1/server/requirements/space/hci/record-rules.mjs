// space/hci/record-rules.mjs — P5-2：Role.recordRules 的 V3 查询执行 + V4 Odoo 域映射。
//
// 边界（不得伪造 ACL）：
// - V3：本模块只把「已声明的 recordRules」当作数据层记录范围，在显式 world + 显式 actor
//   身份上做确定性过滤；它不连接身份系统，不是 Odoo ACL。动作侧执行在
//   server/requirements/simulator.mjs（executeRequirementAction 的 recordRules/actor 可选输入）。
// - V4：本模块只生成 Odoo 20 ir.access 候选（generated domain），并与**只读录得的**
//   live ir.access 事实做静态语义核对（true subset/equal 判定）；不创建/修改 ir.access、
//   不登录 Odoo 用户、不安装任何规则。V4 执行一律标注 NOT EXECUTED。
// - 不支持的 scope/字段/组/模型 => fail-closed（NOT_EXECUTED + ACL_MAPPING_UNSUPPORTED），
//   不猜测 Odoo 字段名，不把 raw domain 塞回 DSL。
//
// live 事实来源（2026-11-21，Odoo 20.0.1.3 / database=aisep）：
//   undefined/temp/aisep-v4-oracle/rules-probe.json（task-1 只读导出）
//   本任务复核：只读 Odoo registry probe（--no-http，cursor rollback），sale.order 9 行
//   ir.access 与归档一致（Personal Orders / Portal Personal Quotations-Sales Orders /
//   Stock User Orders / Sales Order multi-company）。
import {canonicalHash} from '../../identity.mjs';
import {executeQuery} from '../../query-executor.mjs';
import {PINNED_ODOO_MANIFEST, resolveOdooManifest} from '../drafting/odoo-binding-manifest.mjs';
import {
  actionRecordOperations,
  actorIdentityInfo,
  normalizeRecordRules,
  recordScopeAllOfDecision,
  recordScopeRuleDecision,
} from '../../simulator.mjs';

export const RECORD_SCOPE_EVIDENCE_SCHEMA = 'aisep-record-scope-evidence/1';
export const ACL_MAPPING_SCHEMA = 'aisep-odoo-record-rule-mapping/1';
export const ACL_MAPPING_CODES = Object.freeze({
  MANIFEST_INVALID: 'ACL_MANIFEST_INVALID',
  UNSUPPORTED: 'ACL_MAPPING_UNSUPPORTED',
  MODEL_UNKNOWN: 'ACL_MAPPING_MODEL_UNKNOWN',
  GROUP_UNKNOWN: 'ACL_MAPPING_GROUP_UNKNOWN',
  GROUP_MISMATCH: 'ACL_MAPPING_GROUP_MISMATCH',
  OPERATION_UNCOVERED: 'ACL_MAPPING_OPERATION_UNCOVERED',
  FIELD_UNMAPPED: 'ACL_MAPPING_FIELD_UNMAPPED',
  DOMAIN_UNSOUND: 'ACL_MAPPING_DOMAIN_UNSOUND',
  LIVE_DIVERGENCE: 'ACL_MAPPING_LIVE_DIVERGENCE',
});
export const RECORD_SCOPE_QUERY_CODES = Object.freeze({
  NOT_DECLARED: 'RECORD_SCOPE_NOT_DECLARED',
  FILTERED: 'RECORD_SCOPE_FILTERED',
  UNDECIDABLE: 'RECORD_SCOPE_UNDECIDABLE',
  ENTITY_UNRESOLVED: 'RECORD_SCOPE_ENTITY_UNRESOLVED',
});

const arrayOf = value => (Array.isArray(value) ? value : []);
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const diagnostic = (code, message, objectId = '') => ({code, message, objectId});
const scopeDiagnostic = (code, message, field = null) => ({code, message, objectId: field});

/** 实体字段索引：fieldId -> {entityId, field}。 */
export function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) for (const field of arrayOf(entity.fields)) index.set(field.id, {entityId: entity.id, field});
  return index;
}

/**
 * 从候选的 roleBindings（materialize.mjs 保留的 v4 扩展）取 recordRules 并规范化。
 * 返回 {ok, rules, diagnostics}；非法声明不静默忽略。
 */
export function recordRulesFromCandidate(candidate) {
  if (!candidate || !Object.hasOwn(candidate, 'roleBindings')) return normalizeRecordRules([]);
  const invalid = (path, message) => ({ok: false, rules: [], diagnostics: [diagnostic('INPUT_INVALID', message, path)]});
  if (!Array.isArray(candidate.roleBindings)) return invalid('/roleBindings', 'Candidate roleBindings must be an array');
  const entries = [];
  const rulePaths = [];
  for (const [index, binding] of candidate.roleBindings.entries()) {
    const path = `/roleBindings/${index}`;
    if (!isPlainObject(binding)) return invalid(path, 'Candidate role binding must be an object');
    if (!Object.hasOwn(binding, 'recordRules')) continue;
    if (typeof binding.id !== 'string' || !binding.id.length ||
        (Array.isArray(candidate.model?.roles) && !candidate.model.roles.some(role => role?.id === binding.id))) {
      return invalid(`${path}/id`, 'Candidate record rules require a declared role binding');
    }
    if (!Array.isArray(binding.recordRules)) return invalid(`${path}/recordRules`, 'Declared recordRules must be an array');
    for (const [ruleIndex, rule] of binding.recordRules.entries()) {
      if (!isPlainObject(rule)) return invalid(`${path}/recordRules/${ruleIndex}`, 'Candidate record rule must be an object');
      entries.push({roleId: binding.id, entityId: rule.entityId, operations: rule.operations, scope: rule.scope});
      rulePaths.push(`${path}/recordRules/${ruleIndex}`);
    }
  }
  const normalized = normalizeRecordRules(entries);
  if (!normalized.ok || !normalized.rules.length) return normalized;
  const entities = new Set(arrayOf(candidate.model?.entities).map(entity => entity.id));
  const fields = modelFieldIndex(candidate.model);
  for (const [index, rule] of normalized.rules.entries()) {
    const path = rulePaths[index];
    if (!entities.has(rule.entityId)) return invalid(`${path}/entityId`, 'Candidate record rule requires a declared entity');
    if (rule.scope.kind === 'all') continue;
    const combined = rule.scope.kind === 'allOf';
    const clauses = combined ? rule.scope.clauses : [rule.scope];
    for (const [clauseIndex, clause] of clauses.entries()) {
      const scopePath = combined ? `${path}/scope/clauses/${clauseIndex}` : `${path}/scope`;
      const field = fields.get(clause.fieldId);
      if (field?.entityId !== rule.entityId || field.field.valueType?.kind !== 'text') {
        return invalid(`${scopePath}/fieldId`, 'Candidate record scope field must be a text field of the same entity');
      }
      if (!clause.rowField) continue;
      const container = fields.get(clause.rowField.containerFieldId);
      const type = container?.field.valueType;
      if (container?.entityId !== rule.entityId || type?.kind !== 'list' || type.elementType?.kind !== 'record') {
        return invalid(`${scopePath}/rowField/containerFieldId`, 'Candidate rowField container must be a list(record) field of the same entity');
      }
      if (!arrayOf(type.elementType.fields).some(column => column.id === clause.rowField.elementFieldId && column.valueType?.kind === 'text')) {
        return invalid(`${scopePath}/rowField/elementFieldId`, 'Candidate rowField element must be a declared text column');
      }
    }
  }
  return normalized;
}

/** 查询触达的实体：source 必须是显式字段（op=field），否则实体无法解析。 */
export function queryRecordEntity(model, queryModule, queryId) {
  const query = arrayOf(queryModule?.queries).find(entry => entry?.id === queryId) ?? null;
  if (!query) return {query: null, entityId: null, fieldId: null, sourceField: null};
  const fieldId = query.source?.op === 'field' ? query.source.id : null;
  const field = fieldId ? modelFieldIndex(model).get(fieldId) : null;
  return {query, entityId: field?.entityId ?? null, fieldId, sourceField: field?.field ?? null};
}

function scopeOwnerValue({rule, row, world, allowWorldFallback = true}) {
  const fieldId = rule.scope.fieldId ?? null;
  if (fieldId === null) return {kind: 'all', decidable: true, owner: null};
  const leaf = fieldId.split('.').at(-1);
  if (isPlainObject(row)) {
    if (Object.hasOwn(row, leaf)) return {kind: 'row', decidable: true, owner: row[leaf], fieldId, source: 'row-leaf'};
    if (Object.hasOwn(row, fieldId)) return {kind: 'row', decidable: true, owner: row[fieldId], fieldId, source: 'row-field'};
  }
  if (allowWorldFallback && isPlainObject(world) && Object.hasOwn(world, fieldId)) return {kind: 'entity', decidable: true, owner: world[fieldId], fieldId, source: 'world'};
  return {kind: 'missing', decidable: false, owner: undefined, fieldId, source: 'missing'};
}

function mappedQueryClause({clause, row, query, sourceField}) {
  const {containerFieldId, elementFieldId} = clause.rowField;
  const field = {containerFieldId, elementFieldId};
  if (containerFieldId !== sourceField?.id) return {...field, source: 'row-field-container-mismatch'};
  if (sourceField.valueType?.kind !== 'list' || sourceField.valueType.elementType?.kind !== 'record' ||
      !sourceField.valueType.elementType.fields.some(column => column.id === elementFieldId && column.valueType.kind === 'text')) {
    return {...field, source: 'row-field-undeclared'};
  }
  // A projected column must still come directly from the mapped source row.
  const projection = query.projection;
  const directColumn = projection.op === 'record' && Object.hasOwn(projection.fields, elementFieldId)
    ? projection.fields[elementFieldId] : null;
  const isRow = expression => expression?.op === 'variable' && expression.name === query.rowVariable;
  if (!isRow(projection) && !(directColumn?.op === 'get' && directColumn.fieldId === elementFieldId && isRow(directColumn.record))) {
    return {...field, source: 'row-field-not-projected-directly'};
  }
  const value = isPlainObject(row) && Object.hasOwn(row, elementFieldId) ? row[elementFieldId] : undefined;
  if (typeof value !== 'string') return {...field, source: 'row-field-missing'};
  return {...field, value, source: 'row-field-mapping'};
}

function decideRows({rules, rows, world, actor, query, sourceField}) {
  const checks = [];
  let filtered = 0;
  let undecidable = false;
  const kept = [];
  for (const [index, row] of rows.entries()) {
    let allowed = false;
    let rowUndecidable = false;
    for (const rule of rules) {
      const owner = scopeOwnerValue({rule, row, world});
      let decision;
      if (rule.scope.kind === 'all') {
        decision = {allowed: true, undecidable: false, reasonCode: null};
      } else if (rule.scope.kind === 'allOf') {
        decision = recordScopeAllOfDecision({rule, actor, readClause: clause => {
          if (clause.rowField) return mappedQueryClause({clause, row, query, sourceField});
          const owner = scopeOwnerValue({rule: {scope: clause}, row, world, allowWorldFallback: false});
          return {source: owner.source, value: owner.owner};
        }});
      } else if (rule.scope.rowField) {
        // 单一 own/partner scope 的显式行映射：用行内归属列判定，不再回退到共享实体级字段。
        const clause = {kind: rule.scope.kind, fieldId: rule.scope.fieldId, rowField: rule.scope.rowField};
        const mapped = mappedQueryClause({clause, row, query, sourceField});
        const single = recordScopeRuleDecision({rule: {scope: {kind: rule.scope.kind, fieldId: rule.scope.fieldId}},
          recordValue: mapped.value, actor});
        decision = {...single, clauseEvidence: [{
          kind: clause.kind, fieldId: clause.fieldId, source: mapped.source, elementFieldId: mapped.elementFieldId,
          value: mapped.value ?? null, decision: single.allowed ? 'allowed' : single.undecidable ? 'undecidable' : 'denied',
          reasonCode: single.reasonCode,
        }]};
      } else {
        const raw = owner.kind === 'missing' ? undefined : owner.owner;
        decision = recordScopeRuleDecision({rule, recordValue: raw, actor});
      }
      if (index === 0) checks.push({declared: true, roleId: rule.roleId, entityId: rule.entityId, operation: 'read',
        scopeKind: rule.scope.kind, fieldId: rule.scope.fieldId ?? null,
        ...(rule.scope.kind === 'allOf' ? {ownerRange: 'row', clauses: decision.clauseEvidence ?? []}
          : rule.scope.rowField ? {ownerRange: 'row', rowField: rule.scope.rowField, clauses: decision.clauseEvidence ?? []}
          : {ownerRange: owner.kind}),
        decision: decision.allowed ? 'allowed' : decision.undecidable ? 'undecidable' : 'denied', reasonCode: decision.reasonCode});
      if (decision.allowed) {allowed = true; break;}
      if (decision.undecidable) rowUndecidable = true;
    }
    if (allowed) {kept.push(row); continue;}
    if (rowUndecidable) {undecidable = true; continue;}
    filtered += 1;
  }
  return {kept, filtered, undecidable, checks};
}

/**
 * 在真实 executeQuery 结果上执行 V3 记录范围过滤（只读；不改 world/specification）。
 * 返回 {result, recordScope}：result 与 executeQuery 同形（status/rows/reasonCodes/diagnostics/identity），
 * recordScope 是追加的执行证据（declared/status/entityId/rules/keptRows/filteredRows/reasonCodes）。
 */
export function executeQueryWithRecordRules(
  {candidate, queryId, specification, specIdentity, world, input = {}, actorRoles = [], actor = null},
  {previewActorId = null} = {},
) {
  const identity = actorIdentityInfo(actor) ?? {id: null, partnerId: null};
  const roleIds = [...new Set(arrayOf(actorRoles))].sort(compareUnits);
  const base = executeQuery(queryId, {specification, world: clone(world), input: clone(input), actorRoles: [...actorRoles],
    actorId: identity.id ?? previewActorId, specIdentity});
  if (base.status !== 'allowed') {
    return {result: base, recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: false, applicable: false, status: 'not-applicable', entityId: null, actor: identity}};
  }
  const {query, entityId, fieldId, sourceField} = queryRecordEntity(specification.model, specification.queryModule, queryId);
  const info = recordRulesFromCandidate(candidate);
  if (!info.ok) {
    return {result: {...base, status: 'blocked', rows: null, reasonCodes: [RECORD_SCOPE_QUERY_CODES.UNDECIDABLE], diagnostics: info.diagnostics, identity: null},
      recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: true, applicable: true, status: 'fail-closed', entityId, actor: identity, reasonCode: RECORD_SCOPE_QUERY_CODES.UNDECIDABLE}};
  }
  const rules = info.rules.filter(rule => roleIds.includes(rule.roleId) && rule.entityId === entityId && rule.operations.includes('read'));
  if (!rules.length) {
    const anyOwnPartner = info.rules.some(rule => roleIds.includes(rule.roleId) && (rule.scope.kind === 'own' || rule.scope.kind === 'partner' || rule.scope.kind === 'allOf'));
    const unresolved = fieldId === null && anyOwnPartner;
    if (unresolved) {
      return {result: {...base, status: 'blocked', rows: null, reasonCodes: [RECORD_SCOPE_QUERY_CODES.ENTITY_UNRESOLVED], identity: null,
        diagnostics: [scopeDiagnostic(RECORD_SCOPE_QUERY_CODES.ENTITY_UNRESOLVED, "The query source is not an explicit entity field; record scope cannot be determined (fail-closed)", queryId)]},
      recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: true, applicable: true, status: 'fail-closed', entityId, actor: identity, reasonCode: RECORD_SCOPE_QUERY_CODES.ENTITY_UNRESOLVED}};
    }
    return {result: base, recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: false, applicable: false, status: RECORD_SCOPE_QUERY_CODES.NOT_DECLARED, entityId, actor: identity, rules: 0}};
  }
  // 全部 all：显式声明“不限制”，保留原结果（仍属 V3 执行面）。
  if (rules.every(rule => rule.scope.kind === 'all')) {
    return {result: base, recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: true, applicable: true, status: 'allowed', entityId, actor: identity,
      rules: rules.map(rule => ({roleId: rule.roleId, entityId: rule.entityId, scopeKind: 'all'}))}};
  }
  const rows = arrayOf(base.rows);
  const decided = decideRows({rules, rows, world, actor: identity, query, sourceField});
  const keptRows = decided.kept;
  const filteredRows = decided.filtered;
  const status = decided.undecidable ? 'fail-closed' : (filteredRows > 0 || keptRows.length !== rows.length) ? 'filtered' : 'allowed';
  const result = decided.undecidable
    ? {...base, status: 'blocked', rows: null, reasonCodes: [RECORD_SCOPE_QUERY_CODES.UNDECIDABLE], identity: null,
      diagnostics: [scopeDiagnostic(RECORD_SCOPE_QUERY_CODES.UNDECIDABLE, "Record scope cannot be determined: actor identity or a record scope field value is missing (fail-closed)", queryId)]}
    : {...base, rows: keptRows,
      identity: base.identity ? {...base.identity, resultHash: canonicalHash({queryId, status: 'allowed', rows: keptRows})} : null};
  return {result, recordScope: {schema: RECORD_SCOPE_EVIDENCE_SCHEMA, declared: true, applicable: true, status, entityId,
    fieldId, actor: identity, rules: rules.map(rule => ({roleId: rule.roleId, entityId: rule.entityId, scopeKind: rule.scope.kind, fieldId: rule.scope.fieldId ?? null})),
    checks: decided.checks, keptRows: keptRows.length, filteredRows, rowsBefore: rows.length}};
}

// ---------------------------------------------------------------------------
// V4：Odoo 20 ir.access 域映射（生成候选 domain + 与只读 live 事实做语义核对）
// ---------------------------------------------------------------------------
export const ODOO_LIVE_RULE_FACTS = Object.freeze({
  recordedAt: '2026-11-21',
  odooVersion: '20.0.1.3',
  database: 'aisep',
  method: "Read-only Odoo registry probe (--no-http, cursor rollback; no ir.access created or modified), consistent with task-1 rules-probe.json",
  source: 'undefined/temp/aisep-v4-oracle/rules-probe.json + experiments/studio-2026-11-21/odoo-user-system-validation.json',
  saleOrder: Object.freeze([
    Object.freeze({xmlid: 'sale.sale_order_personal_rule', name: 'Personal Orders', kind: 'permission',
      group: 'sales_team.group_sale_salesman', operation: 'cru',
      domain: "['|',('user_id','=',user.id),('user_id','=',False)]",
      domainAst: Object.freeze({op: 'or', args: [
        Object.freeze({op: 'eq', field: 'user_id', value: Object.freeze({kind: 'userRef', path: 'id'})}),
        Object.freeze({op: 'eq', field: 'user_id', value: Object.freeze({kind: 'literal', value: false})}),
      ]})}),
    Object.freeze({xmlid: 'sale.sale_order_see_all', name: 'All Orders', kind: 'permission',
      group: 'sales_team.group_sale_salesman_all_leads', operation: 'cru', domain: null,
      domainAst: Object.freeze({op: 'and', args: Object.freeze([])})}),
    Object.freeze({xmlid: 'sale.sale_order_see_all_1', name: 'All Orders (manager)', kind: 'permission',
      group: 'sales_team.group_sale_manager', operation: 'crud', domain: null,
      domainAst: Object.freeze({op: 'and', args: Object.freeze([])})}),
    Object.freeze({xmlid: 'sale.sale_order_rule_portal', name: 'Portal Personal Quotations/Sales Orders', kind: 'permission',
      group: 'base.group_portal', operation: 'r',
      domain: "[('partner_id','child_of',[user.commercial_partner_id.id])]",
      domainAst: Object.freeze({op: 'child_of', field: 'partner_id', values: Object.freeze([Object.freeze({kind: 'userRef', path: 'commercial_partner_id.id'})])})}),
    Object.freeze({xmlid: 'sale_stock.sale_order_stock_rule', name: 'Stock User Orders', kind: 'permission',
      group: 'stock.group_stock_user', operation: 'ru', domain: null,
      domainAst: Object.freeze({op: 'and', args: Object.freeze([])})}),
    Object.freeze({xmlid: 'sale.sale_order_comp_rule', name: 'Sales Order multi-company', kind: 'restriction',
      group: null, operation: 'crud', domain: "[('company_id', 'in', company_ids)]",
      domainAst: Object.freeze({op: 'in', field: 'company_id', values: Object.freeze({kind: 'userRef', path: 'company_ids'})})}),
  ]),
});

/** V4 支持范围：仅把已在 live Odoo 中存在的 (model, 记录范围业务字段, scope kind) 映射成候选 domain。 */
export const V4_RECORD_RULE_MAPPINGS = Object.freeze({
  'sale.order|field.order.salesperson|own': Object.freeze({
    odooModel: 'sale.order', odooField: 'user_id', group: 'sales_team.group_sale_salesman',
    liveXmlid: 'sale.sale_order_personal_rule', liveUser: 'sales',
    domainAst: Object.freeze({op: 'eq', field: 'user_id', value: Object.freeze({kind: 'userRef', path: 'id'})}),
    expectedRelation: 'subset',
    note: "DSL own semantics mean the record belongs to the actor. The recorded live Personal Orders rule also permits user_id=False (unassigned). The generated domain is a strict subset of the recorded live rule: no false allows, but stricter handling of unassigned records (false-deny risk; remains fail-closed).",
  }),
  'sale.order|field.order.partner|partner': Object.freeze({
    odooModel: 'sale.order', odooField: 'partner_id', group: 'base.group_portal',
    liveXmlid: 'sale.sale_order_rule_portal', liveUser: 'portal',
    domainAst: Object.freeze({op: 'child_of', field: 'partner_id', values: Object.freeze([Object.freeze({kind: 'userRef', path: 'commercial_partner_id.id'})])}),
    expectedRelation: 'equal',
    note: "DSL partner semantics mean the record belongs to actor.partnerId. The Odoo portal rule uses the commercial partner subtree (child_of). The generated domain is equivalent to the recorded live rule for each record.",
  }),
});

export const ODOO_OPERATION_CHARS = Object.freeze({read: 'r', create: 'c', update: 'u', delete: 'd'});

const DOMAIN_SAMPLES = Object.freeze({
  users: Object.freeze({
    sales: Object.freeze({id: 101, partnerId: 11, commercial_partner_id: Object.freeze({id: 11}), partnerTree: Object.freeze({11: Object.freeze([11])})}),
    portal: Object.freeze({id: 201, partnerId: 12, commercial_partner_id: Object.freeze({id: 10}), partnerTree: Object.freeze({10: Object.freeze([10, 11, 12])})}),
  }),
  records: Object.freeze({
    'sale.order': Object.freeze([
      Object.freeze({id: 'own-sales', user_id: 101, partner_id: 11}),
      Object.freeze({id: 'other-sales', user_id: 102, partner_id: 13}),
      Object.freeze({id: 'unassigned', user_id: false, partner_id: 13}),
      Object.freeze({id: 'portal-parent', user_id: 103, partner_id: 10}),
      Object.freeze({id: 'portal-child', user_id: 104, partner_id: 12}),
      Object.freeze({id: 'other-partner', user_id: 105, partner_id: 9}),
    ]),
  }),
});

function readPath(value, path) {
  let current = value;
  for (const segment of String(path).split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[segment];
  }
  return current;
}

function domainValue(spec, user) {
  if (spec?.kind === 'userRef') return readPath(user, spec.path);
  if (spec?.kind === 'literal') return spec.value;
  return undefined;
}

/** 极小的 Odoo domain AST 求值器（仅支持已声明的 eq/or/and/child_of/in 子集；不做通用 Python 解析）。 */
export function odooDomainMatches(ast, record, user) {
  if (!isPlainObject(ast)) return false;
  switch (ast.op) {
    case 'and': return arrayOf(ast.args).every(node => odooDomainMatches(node, record, user));
    case 'or': return arrayOf(ast.args).some(node => odooDomainMatches(node, record, user));
    case 'eq': return record?.[ast.field] === domainValue(ast.value, user);
    case 'in': {
      const wanted = ast.values?.kind === 'userRef' ? arrayOf(readPath(user, ast.values.path)) : arrayOf(ast.values);
      return wanted.includes(record?.[ast.field]);
    }
    case 'child_of': {
      const root = arrayOf(ast.values).map(spec => domainValue(spec, user)).find(value => value !== undefined && value !== null);
      const subtree = arrayOf(user?.partnerTree?.[root] ?? (root === undefined ? [] : [root]));
      return subtree.includes(record?.[ast.field]);
    }
    default: return false;
  }
}

function verifyDomainAgainstLive({mapping, model, sampleUserKey, records, liveFact}) {
  const user = DOMAIN_SAMPLES.users[sampleUserKey];
  const generated = arrayOf(records).filter(record => odooDomainMatches(mapping.domainAst, record, user)).map(record => record.id);
  const live = arrayOf(records).filter(record => odooDomainMatches(liveFact.domainAst, record, user)).map(record => record.id);
  const falseAllow = generated.filter(id => !live.includes(id));
  const falseDeny = live.filter(id => !generated.includes(id));
  const relation = falseAllow.length ? 'unsound' : falseDeny.length ? 'subset' : 'equal';
  return {
    ok: relation !== 'unsound' && generated.length > 0,
    relation,
    sound: relation !== 'unsound',
    falseAllow,
    falseDeny,
    generatedMatches: generated,
    liveMatches: live,
    sampleSize: arrayOf(records).length,
    sampleUser: sampleUserKey,
    model,
    liveDomain: liveFact.domain,
    generatedDomain: JSON.stringify(mapping.domainAst),
  };
}

function entityOdooModels(space) {
  const map = new Map();
  for (const entity of arrayOf(space?.base?.model?.entities)) if (typeof entity?.odooModel === 'string' && entity.odooModel.length) map.set(entity.id, entity.odooModel);
  return map;
}

const ODOO_OP_NAMES = Object.freeze({r: 'read', c: 'create', u: 'update', d: 'delete'});

/** live ir.access 事实按 model 索引；目前只完整导出了 sale.order（9 行，含 permission/restriction）。 */
export function liveRuleFactsForModel(odooModel) {
  return odooModel === 'sale.order' ? arrayOf(ODOO_LIVE_RULE_FACTS.saleOrder) : [];
}

/** 空 domain（null 或 and[]）= 该 permission 不限制记录范围。 */
export function domainIsUnrestricted(fact) {
  if (!fact || fact.domain === null || fact.domain === undefined || fact.domain === '') return true;
  const ast = fact.domainAst;
  return isPlainObject(ast) && ast.op === 'and' && arrayOf(ast.args).length === 0;
}

/**
 * scope=all 的 V4 核对：声明“无限制”只有在 live 组确有覆盖全部请求操作的无限制 permission 时
 * 才算与 live 一致；否则 live 更窄（LIVE_DIVERGENCE）或根本没有该操作/组（OPERATION_UNCOVERED），
 * 一律 fail-closed，不把 scope=all 当成“无需核对”。
 */
function projectAllScopeRule({rule, binding, odooModel, index}) {
  const base = {roleId: rule.roleId, entityId: rule.entityId, operations: [...rule.operations], scope: {kind: 'all'}, execution: 'NOT EXECUTED'};
  if (!odooModel) return {...base, ok: true, status: 'NO_RESTRICTION_REQUIRED', reasonCode: null, message: "The entity has no entity.odooModel binding; scope=all requires no domain (not projected in V4)"};
  if (!index.models.has(odooModel)) return unsupported(rule, ACL_MAPPING_CODES.MODEL_UNKNOWN, 'Odoo model ' + odooModel + " is absent from pinned manifest.models", {odooModel});
  const groups = arrayOf(binding.odooGroups);
  const facts = liveRuleFactsForModel(odooModel);
  if (!facts.length) return {...base, ok: true, status: 'NO_RESTRICTION_REQUIRED', reasonCode: null, message: 'model ' + odooModel + " has no recorded live ir.access facts; scope=all requires no domain (not checked against live facts)"};
  const permissions = facts.filter(fact => fact.kind === 'permission' && groups.includes(fact.group));
  const requestedOps = rule.operations.map(operation => ODOO_OPERATION_CHARS[operation]).join('');
  const uncovered = [...requestedOps].filter(character => !permissions.some(fact => fact.operation.includes(character)));
  if (uncovered.length) return unsupported(rule, ACL_MAPPING_CODES.OPERATION_UNCOVERED,
    "scope=all requested operations " + uncovered.join('') + " are not covered by the recorded live facts (groups " + (groups.join('+') || "none") + "); unrestricted access must not be claimed", {odooModel, requestedOps});
  const divergent = [...requestedOps].filter(character => {
    const covering = permissions.filter(fact => fact.operation.includes(character));
    return covering.length > 0 && !covering.some(domainIsUnrestricted);
  });
  if (divergent.length) return unsupported(rule, ACL_MAPPING_CODES.LIVE_DIVERGENCE,
    "scope=all declares unrestricted access, but the recorded live group rules have nonempty domains (operations " + divergent.join('') + "); projection would widen visibility, so it fails closed", {odooModel, requestedOps});
  const evidence = permissions.filter(fact => domainIsUnrestricted(fact)).map(fact => ({xmlid: fact.xmlid, group: fact.group, operation: fact.operation}));
  return {...base, ok: true, status: 'NO_RESTRICTION_REQUIRED', reasonCode: null, odooModel,
    liveUnrestricted: evidence,
    message: "scope=all matches the recorded live unrestricted permission (" + evidence.map(item => item.xmlid).join(',') + "); no domain generation is required"};
}

function candidateRoleBindings({space, candidate}) {
  if (candidate && arrayOf(candidate.roleBindings).length) {
    return arrayOf(candidate.roleBindings).map(binding => ({id: binding.id, odooGroups: arrayOf(binding.odooGroups), userType: binding.userType ?? null,
      recordRules: arrayOf(binding.recordRules)}));
  }
  return arrayOf(space?.base?.model?.roles).filter(role => isPlainObject(role)).map(role => ({id: role.id, odooGroups: arrayOf(role.odooGroups),
    userType: role.userType ?? null, recordRules: arrayOf(role.recordRules)}));
}

function unsupported(rule, code, message, extra = {}) {
  return {roleId: rule.roleId, entityId: rule.entityId, operations: [...rule.operations], scope: clone(rule.scope), ok: false,
    status: 'NOT_EXECUTED', execution: 'NOT EXECUTED', reasonCode: code, message, ...extra};
}

/**
 * 把角色 recordRules 映射为 Odoo 20 ir.access 候选并核对 live 事实。
 *
 * 结果语义：
 * - 每条 own/partner 规则：MAPPED_VALIDATED（ok:true）或 NOT_EXECUTED（ok:false，fail-closed）；
 * - scope=all：NO_RESTRICTION_REQUIRED（不需要 Odoo 规则）；
 * - 顶层 ok=所有规则通过；failClosed=true 表示存在不支持的规则（不得对外声称整份 ACL 已投影）。
 * - execution 恒为 NOT EXECUTED：本函数不写 Odoo，只生成候选并与只读事实核对。
 */
export function projectOdooRecordRules({space, candidate = null, manifest = PINNED_ODOO_MANIFEST} = {}) {
  const resolved = resolveOdooManifest(manifest);
  if (!resolved.ok) {
    return {schema: ACL_MAPPING_SCHEMA, ok: false, failClosed: true, execution: 'NOT EXECUTED', code: ACL_MAPPING_CODES.MANIFEST_INVALID,
      message: resolved.reason, rules: [], manifestHash: null};
  }
  const index = resolved.index;
  const models = entityOdooModels(space);
  const bindings = candidateRoleBindings({space, candidate});
  const rules = [];
  for (const binding of bindings) {
    for (const declared of arrayOf(binding.recordRules)) {
      if (!isPlainObject(declared) || typeof declared.entityId !== 'string' || !Array.isArray(declared.operations) || !isPlainObject(declared.scope)) continue;
      const rule = {roleId: binding.id, entityId: declared.entityId, operations: [...new Set(declared.operations)].sort(), scope: declared.scope};
      if (rule.scope.kind === 'all') {
        rules.push(projectAllScopeRule({rule, binding, odooModel: models.get(rule.entityId) ?? null, index}));
        continue;
      }
      if (rule.scope.kind === 'company') {
        rules.push(unsupported(rule, ACL_MAPPING_CODES.UNSUPPORTED,
          "scope=company cannot be expressed in the v4.1 draft schema (multi-company O-R6 is out of scope). V4 does not project it; see liveRestrictions for the recorded live global restriction"));
        continue;
      }
      const odooModel = models.get(rule.entityId) ?? null;
      if (!odooModel) {rules.push(unsupported(rule, ACL_MAPPING_CODES.UNSUPPORTED, "The entity has no entity.odooModel binding; an Odoo domain cannot be generated (NOT EXECUTED)")); continue;}
      if (!index.models.has(odooModel)) {rules.push(unsupported(rule, ACL_MAPPING_CODES.MODEL_UNKNOWN, 'Odoo model ' + odooModel + " is absent from pinned manifest.models")); continue;}
      const mappingKey = odooModel + '|' + String(rule.scope.fieldId ?? '') + '|' + rule.scope.kind;
      const mapping = V4_RECORD_RULE_MAPPINGS[mappingKey];
      if (!mapping) {
        rules.push(unsupported(rule, ACL_MAPPING_CODES.UNSUPPORTED,
          "V4 has no field/scope mapping for " + mappingKey + " (fail-closed: Odoo field names are not inferred)", {odooModel}));
        continue;
      }
      const groups = arrayOf(binding.odooGroups);
      if (!groups.length) {rules.push(unsupported(rule, ACL_MAPPING_CODES.UNSUPPORTED, "The role has no odooGroups and cannot be mapped to an Odoo group", {odooModel})); continue;}
      if (!groups.includes(mapping.group)) {rules.push(unsupported(rule, ACL_MAPPING_CODES.GROUP_MISMATCH,
        "Role groups " + groups.join('+') + " do not include the group carrying the recorded live rule: " + mapping.group, {odooModel, expectedGroup: mapping.group})); continue;}
      if (!index.groups.has(mapping.group)) {rules.push(unsupported(rule, ACL_MAPPING_CODES.GROUP_UNKNOWN, "The manifest is missing group " + mapping.group, {odooModel})); continue;}
      const liveFact = arrayOf(ODOO_LIVE_RULE_FACTS.saleOrder).find(fact => fact.xmlid === mapping.liveXmlid) ?? null;
      if (!liveFact) {rules.push(unsupported(rule, ACL_MAPPING_CODES.UNSUPPORTED, "Missing recorded live ir.access fact " + mapping.liveXmlid, {odooModel})); continue;}
      const requestedOps = rule.operations.map(operation => ODOO_OPERATION_CHARS[operation]).join('');
      if ([...requestedOps].some(character => !liveFact.operation.includes(character))) {
        rules.push(unsupported(rule, ACL_MAPPING_CODES.OPERATION_UNCOVERED,
          "Requested operations " + requestedOps + " are not covered by recorded live rule " + mapping.liveXmlid + " with operation=" + liveFact.operation + "", {odooModel, requestedOps}));
        continue;
      }
      const verification = verifyDomainAgainstLive({mapping, model: odooModel, sampleUserKey: mapping.liveUser,
        records: arrayOf(DOMAIN_SAMPLES.records[odooModel]), liveFact});
      const ok = verification.ok && verification.relation !== 'unsound';
      rules.push({roleId: rule.roleId, entityId: rule.entityId, operations: rule.operations, scope: clone(rule.scope),
        odooModel, odooField: mapping.odooField, group: mapping.group, manifestHash: index.hash,
        ok, status: ok ? 'MAPPED_VALIDATED' : 'NOT_EXECUTED', execution: 'NOT EXECUTED',
        reasonCode: ok ? null : ACL_MAPPING_CODES.DOMAIN_UNSOUND,
        message: ok ? mapping.note : "The generated domain introduces false allows relative to the recorded live rule and is rejected (fail-closed)",
        candidate: {kind: 'permission', model: odooModel, group: mapping.group, operation: requestedOps,
          domain: JSON.stringify(mapping.domainAst), liveXmlid: mapping.liveXmlid, liveDomain: liveFact.domain, installed: false},
        verification});
    }
  }
  const failClosed = rules.some(rule => !rule.ok);
  return {
    schema: ACL_MAPPING_SCHEMA,
    ok: !failClosed,
    failClosed,
    execution: 'NOT EXECUTED',
    executionNote: "No Odoo ir.access rows were created or modified, and no Odoo user was logged in. Only candidate ir.access domains were generated and statically checked against recorded read-only live ir.access facts.",
    verification: 'STATIC_AGAINST_LIVE_IR_ACCESS_FACTS',
    manifestHash: index.hash,
    odooVersion: index.odooVersion,
    database: index.database,
    liveFacts: {recordedAt: ODOO_LIVE_RULE_FACTS.recordedAt, method: ODOO_LIVE_RULE_FACTS.method, source: ODOO_LIVE_RULE_FACTS.source},
    counts: {total: rules.length, mapped: rules.filter(rule => rule.status === 'MAPPED_VALIDATED').length,
      noRestriction: rules.filter(rule => rule.status === 'NO_RESTRICTION_REQUIRED').length,
      notExecuted: rules.filter(rule => rule.status === 'NOT_EXECUTED').length},
    // P8-2（task-81）决策：company scope 明确 out-of-scope —— v4.1 draft schema 的 recordRule scope 只有
    // all|own|partner（加 company 需要 schema/派生设计，不在本任务写作用域），因此**不生成 company
    // recordRule、不用 all 冒充**；V3 actor.companyIds/company scope 只在原语层可用；V4 live 全局
    // company restriction 只列事实并标 NOT EXECUTED。
    companyScope: {
      supported: false,
      decision: 'out-of-scope',
      reason: "v4.1 DSL recordRule.scope supports only all|own|partner. Company scope requires a schema extension and derived role/global restriction design, which are outside this task; it is neither fabricated nor downgraded to all",
      v3Primitive: "simulator recordRules scope=company + actor.companyIds (primitive available; not expressible in the draft)",
      v4: "Recorded live global sale.sale_order_comp_rule (company_id in company_ids) is listed as a fact only; NOT EXECUTED",
    },
    // 全局 restriction（多公司）不在 v4.1 DSL 内：只列 live 事实，明确 NOT EXECUTED，不伪造投影。
    liveRestrictions: arrayOf(ODOO_LIVE_RULE_FACTS.saleOrder).filter(fact => fact.kind === 'restriction').map(fact => ({
      odooModel: 'sale.order', xmlid: fact.xmlid, kind: 'restriction', group: fact.group, operation: fact.operation,
      domain: fact.domain, status: 'NOT_EXECUTED',
      reason: "DSL v4.1 has no top-level restrictions (multi-company O-R6 is out of scope); not projected or executed",
    })),
    actorTypes: {id: 'res.users id', partnerId: 'res.partner id', companyIds: 'res.company id[]', userType: 'internal|portal|public'},
    rules,
  };
}

/** 便捷：从 candidate.roleBindings 汇总动作记录范围（供 simulator/HCI 调用方传参）。 */
export function actionRecordRules(candidate) {
  const info = recordRulesFromCandidate(candidate);
  if (!info.ok) {
    const error = new Error("The prototype candidate has invalid record scope rules");
    error.code = 'PROTOTYPE_TRIAL_INVALID';
    error.diagnostics = info.diagnostics;
    throw error;
  }
  return info.rules;
}

/** 便捷：查询执行面需要的动作实体/操作摘要（证据用）。 */
export function actionRecordOperationSummary(model, action) {
  return actionRecordOperations(model, action);
}
