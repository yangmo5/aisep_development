import {validSurface} from './surface.mjs';
// space/schema.mjs — 需求空间数据契约（`aisep-rdl-space/1`）。
//
// 权威契约：docs/requirements-compilation/rdl-space-2026-11-17/CONTRACT.md §3。
// 本模块只做“闭合结构 + 唯一性 + 引用可解析 + 域一致性”校验，不做候选级类型检查：
// 候选的深度类型检查由 materialize.mjs 复用 validateRequirementModel /
// compileQueryModule / compileRequirementSpecification 完成（§5）。
//
// 身份：全部 hash 复用 server/requirements/identity.mjs 的 canonicalHash（UTF-16
// 键序 + 数组保序 + UTF-8 SHA-256），不实现第二套规范化，避免两处漂移。
import {createHash} from 'node:crypto';
import {diagnostic, ID_PATTERN, inspectJSON, inspectNativeDocumentJSON} from '../../dsl/schema.mjs';
import {canonicalHash} from '../identity.mjs';
import {validateExpressionV2} from '../value-language-v2.mjs';
import {validEffects} from './presentation-effects.mjs';
import {validActivity} from './activity.mjs';
import {MAX_CLAUSE_INTERPRETATION_LENGTH} from './drafting/draft-language.mjs';

export const SPACE_SCHEMA = 'aisep-rdl-space/1';
export const SPACE_PROJECTION_IDENTITY_SCHEMA = 'aisep-rdl-projection-identity/1';
export const PROJECTOR_VERSION = 'aisep-rdl-projector/1';
export const MAX_CANDIDATES = 4096;
export const MAX_REVISIONS = 200;
export const MAX_TRAJECTORY_OBSERVATIONS = 128;

// Project totals accumulate across drafts. Draft-local and finite-execution budgets are separate.
export const SPACE_PROJECT_COLLECTION_LIMITS = Object.freeze({
  '/sourceLedger/clauses': 512,
  '/sourceLedger/obligations': 1024,
  '/universe/productions': 512,
});

// §3 kernel：语言版本固定；空间层不改变 v2 表达式/模型/查询模块语义。
export const SPACE_KERNEL = Object.freeze({
  modelSchema: 'aisep-requirements-model/2',
  queryModuleSchema: 'aisep-rdl-query-module/1',
  specificationSchema: 'aisep-rdl-specification/1',
  expressionVersion: 'aisep-rdl-query-expressions/1',
});

// §3 sources.kind 是空间层来源类别；映射到 v2 source.kind 见 §5.1。
export const SPACE_SOURCE_KINDS = Object.freeze([
  'user_stated', 'user_answer', 'feedback', 'imported',
  'illustrative_policy', 'environment', 'knowledge', 'transcript_archive',
]);
export const MODEL_SOURCE_KIND_MAP = Object.freeze({
  user_stated: 'user_stated',
  user_answer: 'user_answer',
  feedback: 'feedback',
  imported: 'imported',
  illustrative_policy: 'imported',
  environment: 'imported',
  knowledge: 'imported',
});

export const SOURCE_CLAUSE_KINDS = Object.freeze(['behavior', 'policy', 'observation', 'quality', 'exception', 'scope', 'goal', 'example', 'interaction_request', 'unknown']);

export const HOLE_KINDS = Object.freeze(['fragment', 'value', 'applicability']);
export const HOLE_STATUSES = Object.freeze(['open', 'undecided', 'resolved', 'deferred', 'conflicted', 'out_of_scope']);
export const OBLIGATION_KINDS = Object.freeze(['decision', 'structure', 'observation', 'behavior', 'validation', 'required-capability']);
export const OBSERVER_KINDS = Object.freeze(['interface-shape', 'trajectory', 'system-validation']);
export const STABILITY_EVIDENCE_POLICIES = Object.freeze([
  'nonempty-plus-shared-semantic-slice-plus-source-review',
  'nonempty-plus-complete-domain-projection-check-plus-source-review',
  'independent-executed-evidence-with-command-observed-output-and-bound-model-identity',
]);
export const VALIDATION_CHECKS = Object.freeze(['persistence-readback', 'role-refusals']);

// ---------------------------------------------------------------------------
// 共享工具
// ---------------------------------------------------------------------------
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const ID_RE = new RegExp(ID_PATTERN);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const escapePointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
/** 与 identity.mjs 一致的 UTF-16 码元序（不用 localeCompare，避免区域设置漂移）。 */
export const compareSpaceIds = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const sortIds = values => [...values].sort(compareSpaceIds);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
const arrayOf = value => (Array.isArray(value) ? value : []);

/** 与既有模型一致的安全 ID：`^[A-Za-z][A-Za-z0-9._:-]*$` 且禁止保留名/危险点段。 */
export function isSafeSpaceId(value) {
  return typeof value === 'string' && ID_RE.test(value) && !value.split(/[.:-]/).some(part => FORBIDDEN.has(part));
}

// Formatting can only refer to fields of the declared, permission-bound query.
// A presentation hint supplies neither data access nor a state transition.
export function validRecordForm(form,model) {
  if(!isPlainObject(form)||!Object.keys(form).every(k=>['queryId','dates','money','monthly'].includes(k))||!isSafeSpaceId(form.queryId))return false;
  const query=Array.isArray(model?.queries)&&model.queries.find(q=>q?.id===form.queryId);
  if(!query || !Array.isArray(model.entities))return false;
  const table=model.entities.flatMap(e=>Array.isArray(e?.fields)?e.fields:[]).find(f=>f?.id===(query.sourceFieldId??query.source?.id));
  const columns=table?.element?.fields??table?.valueType?.elementType?.fields;
  if(!Array.isArray(columns))return false;
  const has=(id,type)=>isSafeSpaceId(id)&&columns.some(c=>c?.id===id&&(c.type??c.valueType?.kind)===type);
  const group=(ids,type)=>Array.isArray(ids)&&ids.length<=16&&new Set(ids).size===ids.length&&ids.every(k=>has(k,type));
  if(!group(form.dates,'text')||!group(form.money,'integer'))return false;
  const m=form.monthly;
  return m===undefined || (isPlainObject(m)&&Object.keys(m).length===3&&form.dates.includes(m.date)&&has(m.measure,'integer')&&
    typeof m.completed==='string'&&m.completed.trim().length>0&&m.completed.length<=48);
}

const fail = (code, message, extra = {}) => {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const MISSING = Symbol('missing');

// ---------------------------------------------------------------------------
// 身份（§3）：spaceHash / universeHash / sourceSetHash / scopeHash / knowledgeHash
// ---------------------------------------------------------------------------
const UNIVERSE_HOLE_KEYS = Object.freeze(['id', 'kind', 'nonterminal', 'valueType', 'domain', 'alternatives', 'facts', 'activeWhen']);

/** 宇宙身份只覆盖“域”，不覆盖洞的解态/展示文案：确认一个选择不应使已建立证据失效。 */
export function spaceIdentity(space) {
  if (!isPlainObject(space)) throw fail('SPACE_INVALID', 'spaceIdentity requires a space object');
  const base = space.base ?? {};
  const kernel = space.kernel ?? {};
  const holes = arrayOf(space.holes).map(hole => pick(hole, UNIVERSE_HOLE_KEYS));
  const universe = {
    kernel,
    universe: pick(space.universe ?? {}, ['id', 'grammarVersion', 'maxCandidates', 'productions']),
    base: {
      model: base.model ?? null,
      defaults: base.defaults ?? {},
      slots: base.slots ?? {},
      capabilities: arrayOf(base.capabilities),
      policyFacts: arrayOf(base.policyFacts),
      knowledgeModuleInstances: arrayOf(base.knowledgeModuleInstances),
    },
    fragments: arrayOf(space.fragments),
    holes,
    constraints: arrayOf(space.constraints),
  };
  const semantic = {
    schema: space.schema ?? null,
    id: space.id ?? null,
    scope: space.scope ?? null,
    sources: arrayOf(space.sources),
    universe: space.universe ?? null,
    base: space.base ?? null,
    fragments: arrayOf(space.fragments),
    holes: arrayOf(space.holes),
    constraints: arrayOf(space.constraints),
    seeds: space.seeds ?? null,
    observers: arrayOf(space.observers),
    trajectories: arrayOf(space.trajectories),
    stageContracts: arrayOf(space.stageContracts),
    finalDeliveryChecklist: space.finalDeliveryChecklist ?? null,
    presentation: space.presentation ?? null,
    sourceLedger: space.sourceLedger ?? null,
    ...(space.proposedAssignment ? {proposedAssignment: space.proposedAssignment} : {}),
    decisions: arrayOf(space.decisions),
  };
  const sourceSet = arrayOf(space.sources).map(source => pick(source, ['id', 'text', 'kind']));
  const knownObservers = new Map(arrayOf(space.observers).map(observer => [observer.id, observer]));
  return {
    spaceHash: canonicalHash(semantic),
    universeHash: canonicalHash(universe),
    sourceSetHash: canonicalHash(sourceSet),
    scopeHash: canonicalHash(space.scope ?? null),
    knowledgeHash: canonicalHash({schema: SPACE_SCHEMA, knowledgeModuleInstances: arrayOf(base.knowledgeModuleInstances)}),
    /** §8.1：观察者定义（含投影）+ 轨迹定义 + 内核版本 + projector 版本。 */
    projectionHashFor(observerIds) {
      if (!Array.isArray(observerIds) || observerIds.some(id => typeof id !== 'string')) {
        throw fail('PROJECTION_INPUT_INVALID', 'projectionHashFor requires an array of observer ids');
      }
      const requested = sortIds([...new Set(observerIds)]);
      const observers = requested.map(id => {
        const observer = knownObservers.get(id);
        if (!observer) throw fail('PROJECTION_OBSERVER_UNKNOWN', `Universe has no observer ${id}`, {observerId: id});
        return observer;
      });
      return canonicalHash({
        schema: SPACE_PROJECTION_IDENTITY_SCHEMA,
        projectorVersion: PROJECTOR_VERSION,
        kernel,
        observerIds: requested,
        observers,
        trajectories: arrayOf(space.trajectories),
      });
    },
  };
}

// ---------------------------------------------------------------------------
// validateSpace（§3）：闭合结构校验
// ---------------------------------------------------------------------------
const BASE_MODEL_KEYS = Object.freeze(['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios', 'queries', 'access']);
const OVERLAY_MODEL_KEYS = Object.freeze(['entities', 'roles', 'actions', 'constraints', 'queries', 'goals', 'terms']);
const QUERY_KEYS = Object.freeze(['name', 'sourceRefs', 'inputFields', 'allowedRoles', 'source', 'rowVariable', 'visibility', 'predicate', 'projection', 'resultType', 'orderBy', 'window', 'businessKey']);
const TOP_LEVEL_REQUIRED = Object.freeze([
  'schema', 'id', 'revision', 'title', 'createdAt', 'updatedAt', 'kernel', 'scope', 'sources',
  'universe', 'base', 'fragments', 'holes', 'constraints', 'seeds', 'observers', 'trajectories',
  'stageContracts', 'finalDeliveryChecklist', 'presentation', 'decisions', 'evidence', 'artifacts', 'events',
]);

export function validateSpace(space) {
  const diagnostics = [];
  const add = (code, objectId, path, message) => {
    diagnostics.push(diagnostic(code, objectId || '', path || '', message));
  };
  const jsonDiagnostics = space?.schema === SPACE_SCHEMA ? inspectNativeDocumentJSON(space) : inspectJSON(space);
  if (jsonDiagnostics.length) return {valid: false, diagnostics: jsonDiagnostics};
  if (!isPlainObject(space)) {
    add('SCHEMA_INVALID', '', '', 'A requirement space must be a plain JSON object');
    return {valid: false, diagnostics};
  }

  const projectCollections = {
    '/sourceLedger/clauses': space.sourceLedger?.clauses,
    '/sourceLedger/obligations': space.sourceLedger?.obligations,
    '/universe/productions': space.universe?.productions,
  };
  for (const [path, collection] of Object.entries(projectCollections)) {
    const limit = SPACE_PROJECT_COLLECTION_LIMITS[path];
    if (!Array.isArray(collection) || collection.length <= limit) continue;
    const requested = collection.length;
    const issue = diagnostic('SPACE_PROJECT_COLLECTION_BUDGET_EXCEEDED', space.id, path,
      `Collection has ${requested} entries, above the project limit ${limit}`, 'resource');
    diagnostics.push({...issue, requested, limit});
  }
  if (diagnostics.length) return {valid: false, diagnostics};

  // ---- 基础类型检查 ---------------------------------------------------------
  const closed = (value, path, objectId, required, optional = []) => {
    if (!isPlainObject(value)) { add('SCHEMA_INVALID', objectId, path, 'Expected a JSON object'); return false; }
    for (const key of Object.keys(value)) {
      if (!required.includes(key) && !optional.includes(key)) add('SCHEMA_INVALID', objectId, `${path}/${escapePointer(key)}`, `Unknown field ${key}`);
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key)) add('SCHEMA_INVALID', objectId, `${path}/${escapePointer(key)}`, `Required field ${key} is missing`);
    }
    return true;
  };
  const str = (value, path, objectId, label, {values = null, minLength = 1} = {}) => {
    if (typeof value !== 'string') { add('SCHEMA_INVALID', objectId, path, `${label} must be a string`); return false; }
    if (value.length < minLength) { add('SCHEMA_INVALID', objectId, path, `${label} must not be empty`); return false; }
    if (values && !values.includes(value)) { add('SCHEMA_INVALID', objectId, path, `${label} must be one of ${values.join(' | ')}`); return false; }
    return true;
  };
  const integer = (value, path, objectId, label, {min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER} = {}) => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || Object.is(value, -0)) {
      add('SCHEMA_INVALID', objectId, path, `${label} must be a safe integer`); return false;
    }
    if (value < min || value > max) { add('SCHEMA_INVALID', objectId, path, `${label} must be within ${min}..${max}`); return false; }
    return true;
  };
  const boolean = (value, path, objectId, label) => {
    if (typeof value !== 'boolean') { add('SCHEMA_INVALID', objectId, path, `${label} must be a boolean`); return false; }
    return true;
  };
  const array = (value, path, objectId, label, {minItems = 0, maxItems = Number.MAX_SAFE_INTEGER} = {}) => {
    if (!Array.isArray(value)) { add('SCHEMA_INVALID', objectId, path, `${label} must be an array`); return false; }
    if (value.length < minItems || value.length > maxItems) {
      add('SCHEMA_INVALID', objectId, path, `${label} must have ${minItems}..${maxItems} items`); return false;
    }
    return true;
  };
  const safeId = (value, path, objectId, label) => {
    if (!isSafeSpaceId(value)) { add('UNSAFE_IDENTIFIER', objectId, path, `${label} must be a safe stable ID`); return false; }
    return true;
  };
  const jsonValue = (value, path, objectId, label) => {
    const issues = inspectJSON(value);
    for (const issue of issues) add(issue.code, objectId, `${path}${issue.path}`, `${label}: ${issue.message}`);
    return issues.length === 0;
  };
  const exprNode = (value, path, objectId, label, {nullable = false} = {}) => {
    if (value === null) { if (!nullable) add('SCHEMA_INVALID', objectId, path, `${label} must be an expression object`); return; }
    if (!isPlainObject(value) || typeof value.op !== 'string') {
      add('SCHEMA_INVALID', objectId, path, `${label} must be an expression object with a string op`); return;
    }
    if (value.op === 'slot' && typeof value.name !== 'string') add('SCHEMA_INVALID', objectId, `${path}/name`, 'A slot reference requires a string name');
  };
  const fieldDeclaration = (field, path, objectId) => {
    if (!closed(field, path, objectId, ['id', 'name', 'valueType', 'nullable', 'nonEmpty', 'sourceRefs'])) return false;
    safeId(field.id, `${path}/id`, objectId, 'field id');
    str(field.name, `${path}/name`, objectId, 'field name');
    boolean(field.nullable, `${path}/nullable`, objectId, 'field nullable');
    boolean(field.nonEmpty, `${path}/nonEmpty`, objectId, 'field nonEmpty');
    array(field.sourceRefs, `${path}/sourceRefs`, objectId, 'field sourceRefs');
    if (!isPlainObject(field.valueType) || typeof field.valueType.kind !== 'string') add('SCHEMA_INVALID', objectId, `${path}/valueType`, 'field valueType must declare a kind');
    return true;
  };
  // v4 Role 扩展（可选）：odooGroups / userType / privilege / recordRules。
  const roleUserTypes = ['internal', 'portal', 'public'];
  const accessOperations = ['read', 'create', 'update', 'delete'];
  const roleDeclaration = (role, path, objectId) => {
    if (!closed(role, path, objectId, ['id', 'name', 'sourceRefs'], ['odooGroups', 'userType', 'privilege', 'recordRules'])) return false;
    safeId(role.id, `${path}/id`, objectId, 'role id');
    str(role.name, `${path}/name`, objectId, 'role name');
    array(role.sourceRefs, `${path}/sourceRefs`, objectId, 'role sourceRefs');
    if (Object.hasOwn(role, 'odooGroups')) {
      if (array(role.odooGroups, `${path}/odooGroups`, objectId, 'role odooGroups', {maxItems: 4, minItems: 1})) {
        const seen = new Set();
        role.odooGroups.forEach((xmlid, index) => {
          if (typeof xmlid !== 'string' || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(xmlid)) add('SCHEMA_INVALID', role.id, `${path}/odooGroups/${index}`, 'role odooGroups entries must be Odoo xmlids');
          else if (seen.has(xmlid)) add('SCHEMA_INVALID', role.id, `${path}/odooGroups/${index}`, `duplicate odoo group ${xmlid}`);
          seen.add(xmlid);
        });
      }
    }
    if (Object.hasOwn(role, 'userType') && (typeof role.userType !== 'string' || !roleUserTypes.includes(role.userType))) add('SCHEMA_INVALID', role.id, `${path}/userType`, `role userType must be ${roleUserTypes.join('|')}`);
    if (Object.hasOwn(role, 'privilege') && (typeof role.privilege !== 'string' || !role.privilege.length)) add('SCHEMA_INVALID', role.id, `${path}/privilege`, 'role privilege must be a display string');
    if (Object.hasOwn(role, 'recordRules')) {
      if (array(role.recordRules, `${path}/recordRules`, objectId, 'role recordRules', {maxItems: 8})) {
        role.recordRules.forEach((rule, index) => {
          const rulePath = `${path}/recordRules/${index}`;
          if (!closed(rule, rulePath, role.id, ['entityId', 'operations', 'scope'])) return;
          if (typeof rule.entityId !== 'string') add('SCHEMA_INVALID', role.id, `${rulePath}/entityId`, 'record rule entityId must be a string');
          if (array(rule.operations, `${rulePath}/operations`, role.id, 'record rule operations', {minItems: 1, maxItems: 4})) {
            const seenOps = new Set();
            rule.operations.forEach((operation, operationIndex) => {
              if (!accessOperations.includes(operation)) add('SCHEMA_INVALID', role.id, `${rulePath}/operations/${operationIndex}`, 'record rule operation must be read|create|update|delete');
              else if (seenOps.has(operation)) add('SCHEMA_INVALID', role.id, `${rulePath}/operations/${operationIndex}`, `duplicate record rule operation ${operation}`);
              seenOps.add(operation);
            });
          }
          if (isPlainObject(rule.scope)) {
            const scopeKindValid = str(rule.scope.kind, `${rulePath}/scope/kind`, role.id, 'record scope kind', {values: ['all', 'own', 'partner', 'allOf']});
            const scopeKind = scopeKindValid ? rule.scope.kind : null;
            if (scopeKind === 'all') {
              closed(rule.scope, `${rulePath}/scope`, role.id, ['kind']);
            } else if (scopeKind === 'allOf') {
              if (!closed(rule.scope, `${rulePath}/scope`, role.id, ['kind', 'clauses'])) return;
              if (!array(rule.scope.clauses, `${rulePath}/scope/clauses`, role.id, 'allOf clauses', {minItems: 2})) return;
              rule.scope.clauses.forEach((clause, clauseIndex) => {
                const clausePath = `${rulePath}/scope/clauses/${clauseIndex}`;
                if (!closed(clause, clausePath, role.id, ['kind', 'fieldId'], ['rowField'])) return;
                str(clause.kind, `${clausePath}/kind`, role.id, 'allOf clause kind', {values: ['company', 'own', 'partner']});
                str(clause.fieldId, `${clausePath}/fieldId`, role.id, 'allOf clause fieldId');
                if (!Object.hasOwn(clause, 'rowField')) return;
                if (!closed(clause.rowField, `${clausePath}/rowField`, role.id, ['containerFieldId', 'elementFieldId'])) return;
                str(clause.rowField.containerFieldId, `${clausePath}/rowField/containerFieldId`, role.id, 'rowField containerFieldId');
                str(clause.rowField.elementFieldId, `${clausePath}/rowField/elementFieldId`, role.id, 'rowField elementFieldId');
              });
            } else if (scopeKind) {
              if (!closed(rule.scope, `${rulePath}/scope`, role.id, ['kind', 'fieldId'], ['rowField'])) return;
              if (typeof rule.scope.fieldId !== 'string') add('SCHEMA_INVALID', role.id, `${rulePath}/scope/fieldId`, 'own/partner/company scope requires a fieldId');
              // 单一 own/partner scope 可选择行映射：用行内文本列而非实体级字段判定记录归属。
              if (Object.hasOwn(rule.scope, 'rowField')) {
                if (!closed(rule.scope.rowField, `${rulePath}/scope/rowField`, role.id, ['containerFieldId', 'elementFieldId'])) return;
                str(rule.scope.rowField.containerFieldId, `${rulePath}/scope/rowField/containerFieldId`, role.id, 'rowField containerFieldId');
                str(rule.scope.rowField.elementFieldId, `${rulePath}/scope/rowField/elementFieldId`, role.id, 'rowField elementFieldId');
              }
            }
          } else {
            add('SCHEMA_INVALID', role.id, `${rulePath}/scope`, 'record scope must be an object');
          }
        });
      }
    }
    return true;
  };
  const queryDeclaration = (query, path, objectId) => {
    if (!closed(query, path, objectId, ['id'], QUERY_KEYS)) return false;
    safeId(query.id, `${path}/id`, objectId, 'query id');
    if (Object.hasOwn(query, 'sourceRefs')) array(query.sourceRefs, `${path}/sourceRefs`, objectId, 'query sourceRefs');
    if (Object.hasOwn(query, 'allowedRoles')) array(query.allowedRoles, `${path}/allowedRoles`, objectId, 'query allowedRoles');
    if (Object.hasOwn(query, 'inputFields')) {
      if (array(query.inputFields, `${path}/inputFields`, objectId, 'query inputFields')) {
        query.inputFields.forEach((field, index) => fieldDeclaration(field, `${path}/inputFields/${index}`, objectId));
      }
    }
    if (Object.hasOwn(query, 'source')) exprNode(query.source, `${path}/source`, objectId, 'query source');
    if (Object.hasOwn(query, 'visibility')) exprNode(query.visibility, `${path}/visibility`, objectId, 'query visibility');
    if (Object.hasOwn(query, 'predicate')) exprNode(query.predicate, `${path}/predicate`, objectId, 'query predicate');
    if (Object.hasOwn(query, 'projection')) exprNode(query.projection, `${path}/projection`, objectId, 'query projection');
    return true;
  };
  const goalDeclaration = (goal, path, objectId) => {
    if (!closed(goal, path, objectId, ['id', 'text', 'sourceRefs'])) return false;
    safeId(goal.id, `${path}/id`, objectId, 'goal id');
    str(goal.text, `${path}/text`, objectId, 'goal text');
    array(goal.sourceRefs, `${path}/sourceRefs`, objectId, 'goal sourceRefs');
    return true;
  };
  const termDeclaration = (term, path, objectId) => {
    if (!closed(term, path, objectId, ['id', 'text', 'sourceRefs'], ['members'])) return false;
    safeId(term.id, `${path}/id`, objectId, 'term id');
    str(term.text, `${path}/text`, objectId, 'term text');
    array(term.sourceRefs, `${path}/sourceRefs`, objectId, 'term sourceRefs');
    if (Object.hasOwn(term, 'members')) array(term.members, `${path}/members`, objectId, 'term members', {minItems: 1});
    return true;
  };
  const inputFieldsDeclaration = (fields, path, objectId) => {
    if (!array(fields, path, objectId, 'inputFields')) return;
    const seen = new Set();
    fields.forEach((field, index) => {
      if (!fieldDeclaration(field, `${path}/${index}`, objectId)) return;
      if (seen.has(field.id)) add('DUPLICATE_ID', objectId, `${path}/${index}/id`, `Duplicate input field ${field.id}`);
      seen.add(field.id);
    });
  };
  const effectsDeclaration = (effects, path, objectId) => {
    if (!array(effects, path, objectId, 'effects')) return;
    const seen = new Set();
    effects.forEach((effect, index) => {
      if (!closed(effect, `${path}/${index}`, objectId, ['fieldId', 'value'])) return;
      if (typeof effect.fieldId !== 'string') add('SCHEMA_INVALID', objectId, `${path}/${index}/fieldId`, 'effect fieldId must be a string');
      if (seen.has(effect.fieldId)) add('DUPLICATE_ID', objectId, `${path}/${index}/fieldId`, `An action can assign each field only once: ${effect.fieldId}`);
      seen.add(effect.fieldId);
      exprNode(effect.value, `${path}/${index}/value`, objectId, 'effect value');
    });
  };
  const noticesDeclaration = (notices, path, objectId) => {
    if (!array(notices, path, objectId, 'notices', {maxItems: 8})) return;
    notices.forEach((notice, index) => {
      if (!closed(notice, `${path}/${index}`, objectId, ['status', 'condition', 'message'])) return;
      str(notice.status, `${path}/${index}/status`, objectId, 'notice status', {values: ['allowed', 'denied']});
      exprNode(notice.condition, `${path}/${index}/condition`, objectId, 'notice condition', {nullable: true});
      exprNode(notice.message, `${path}/${index}/message`, objectId, 'notice message');
    });
  };
  const constraintDeclaration = (constraint, path, objectId) => {
    if (!closed(constraint, path, objectId, ['id', 'text', 'entityId', 'condition', 'sourceRefs'])) return false;
    safeId(constraint.id, `${path}/id`, objectId, 'constraint id');
    str(constraint.text, `${path}/text`, objectId, 'constraint text');
    if (typeof constraint.entityId !== 'string') add('SCHEMA_INVALID', objectId, `${path}/entityId`, 'constraint entityId must be a string');
    exprNode(constraint.condition, `${path}/condition`, objectId, 'constraint condition', {nullable: true});
    array(constraint.sourceRefs, `${path}/sourceRefs`, objectId, 'constraint sourceRefs');
    return true;
  };
  const capabilityDeclaration = (capability, path, objectId) => {
    if (!closed(capability, path, objectId, ['id', 'kind', 'basis'], ['targetId', 'fact', 'audience'])) return false;
    safeId(capability.id, `${path}/id`, objectId, 'capability id');
    str(capability.kind, `${path}/kind`, objectId, 'capability kind');
    array(capability.basis, `${path}/basis`, objectId, 'capability basis');
    for (const key of ['targetId', 'fact', 'audience']) {
      if (Object.hasOwn(capability, key) && typeof capability[key] !== 'string') add('SCHEMA_INVALID', objectId, `${path}/${key}`, `capability ${key} must be a string`);
    }
    return true;
  };
  const policyFactDeclaration = (fact, path, objectId, {requireSource = false} = {}) => {
    if (!closed(fact, path, objectId, requireSource ? ['name', 'value', 'sourceId'] : ['name', 'value'], ['sourceId', 'basis', 'axisId'])) return false;
    str(fact.name, `${path}/name`, objectId, 'policy fact name');
    // §11 LLM-CONTRACT 草案允许 bool|number|string；知识闭包只做相等比较（模板仍用 bool）。
    const valueOk = typeof fact.value === 'boolean'
      || (typeof fact.value === 'number' && Number.isSafeInteger(fact.value) && !Object.is(fact.value, -0))
      || (typeof fact.value === 'string' && fact.value.length > 0);
    if (!valueOk) add('SCHEMA_INVALID', objectId, `${path}/value`, 'policy fact value must be a boolean, a safe integer or a non-empty string');
    if (requireSource && typeof fact.sourceId !== 'string') add('SCHEMA_INVALID', objectId, `${path}/sourceId`, 'policy fact sourceId must be a string');
    if (Object.hasOwn(fact, 'sourceId') && typeof fact.sourceId !== 'string') add('SCHEMA_INVALID', objectId, `${path}/sourceId`, 'policy fact sourceId must be a string');
    if (Object.hasOwn(fact, 'basis')) array(fact.basis, `${path}/basis`, objectId, 'policy fact basis');
    if (Object.hasOwn(fact, 'axisId') && (typeof fact.axisId !== 'string' || !/^cfg\.[a-z0-9_]+$/.test(fact.axisId))) add('SCHEMA_INVALID', objectId, `${path}/axisId`, 'policy fact axisId must be a cfg.* config axis id');
    return true;
  };

  // ---- 顶层 ----------------------------------------------------------------
  closed(space, '', space.id, TOP_LEVEL_REQUIRED, ['sourceLedger', 'proposedAssignment', 'dslVersion', 'configConditions']);
  str(space.schema, '/schema', space.id, 'schema', {values: [SPACE_SCHEMA]});
  // DSL-2：可选语义版本（drafting/draft-contract.mjs 定义枚举；空间层只做形状校验，旧空间无此键）。
  if (Object.hasOwn(space, 'dslVersion')) {
    if (typeof space.dslVersion !== 'string' || !/^aisep-dsl\/[0-9]+$/.test(space.dslVersion)) add('SCHEMA_INVALID', space.id, '/dslVersion', 'dslVersion must be a semantic DSL version like aisep-dsl/2');
  }
  safeId(space.id, '/id', space.id, 'space id');
  integer(space.revision, '/revision', space.id, 'revision', {min: 1});
  str(space.title, '/title', space.id, 'title');
  str(space.createdAt, '/createdAt', space.id, 'createdAt');
  str(space.updatedAt, '/updatedAt', space.id, 'updatedAt');

  // ---- kernel --------------------------------------------------------------
  if (closed(space.kernel, '/kernel', space.id, ['modelSchema', 'queryModuleSchema', 'specificationSchema', 'expressionVersion'])) {
    for (const [key, expected] of Object.entries(SPACE_KERNEL)) {
      str(space.kernel[key], `/kernel/${key}`, space.id, `kernel ${key}`, {values: [expected]});
    }
  }

  // ---- sources -------------------------------------------------------------
  const sourceIds = new Set(), allSourceIds = new Set();
  const sources = arrayOf(space.sources);
  if (array(space.sources, '/sources', space.id, 'sources', {minItems: 1})) {
    space.sources.forEach((source, index) => {
      const path = `/sources/${index}`;
      if (!closed(source, path, source?.id, ['id', 'kind', 'text', 'clauseIds'])) return;
      safeId(source.id, `${path}/id`, source.id, 'source id');
      str(source.kind, `${path}/kind`, source.id, 'source kind', {values: SPACE_SOURCE_KINDS});
      str(source.text, `${path}/text`, source.id, 'source text');
      if (array(source.clauseIds, `${path}/clauseIds`, source.id, 'source clauseIds')) {
        source.clauseIds.forEach((clause, clauseIndex) => {
          if (typeof clause !== 'string' || !clause.length) add('SCHEMA_INVALID', source.id, `${path}/clauseIds/${clauseIndex}`, 'clause id must be a non-empty string');
        });
      }
      if (allSourceIds.has(source.id)) add('DUPLICATE_ID', source.id, `${path}/id`, `Duplicate source ${source.id}`);
      allSourceIds.add(source.id);
      // Archives retain exact transcript bytes, never independent source authority.
      if (source.kind === 'transcript_archive') {
        if (arrayOf(source.clauseIds).length) add('SCHEMA_INVALID', source.id, `${path}/clauseIds`, 'Transcript archives cannot own clauses');
      } else sourceIds.add(source.id);
    });
  }
  const archives = sources.filter(source => source.kind === 'transcript_archive');
  if (archives.length) {
    const rawHash = text => typeof text === 'string' ? createHash('sha256').update(text, 'utf8').digest('hex') : null;
    const transcript = sources.find(source => rawHash(source.text) === space.sourceLedger?.inputTextHash)?.text;
    for (const archive of archives) {
      let bound = false;
      if (typeof transcript === 'string' && typeof archive.text === 'string' && archive.text.length) {
        for (let start = transcript.indexOf(archive.text); start >= 0; start = transcript.indexOf(archive.text, start + 1)) {
          const end = start + archive.text.length;
          if ((start > 0 && transcript[start - 1] !== '\n') || (end < transcript.length && transcript[end] !== '\n')) continue;
          const clauses = arrayOf(space.sourceLedger?.clauses).filter(clause => clause.start < end && clause.end > start);
          if (clauses.length && clauses.every(clause => clause.start >= start && clause.end <= end
            && archive.text.slice(clause.start - start, clause.end - start) === clause.text)) {bound = true; break;}
        }
      }
      if (!bound) {
        add('SCHEMA_INVALID', archive.id, `/sources/${sources.indexOf(archive)}/text`, 'Transcript archives must preserve an exact clause-aligned segment of the bound ledger transcript');
      }
    }
  }

  // ---- scope ---------------------------------------------------------------
  if (closed(space.scope, '/scope', space.id, ['id', 'description', 'sourceIds', 'deliveryCapabilityIds', 'environmentSourceIds'])) {
    safeId(space.scope.id, '/scope/id', space.id, 'scope id');
    str(space.scope.description, '/scope/description', space.id, 'scope description');
    for (const key of ['sourceIds', 'deliveryCapabilityIds', 'environmentSourceIds']) array(space.scope[key], `/scope/${key}`, space.id, `scope ${key}`);
  }

  // ---- universe ------------------------------------------------------------
  const productionIds = new Set();
  const productionByFragment = new Map();
  if (closed(space.universe, '/universe', space.id, ['id', 'grammarVersion', 'maxCandidates', 'productions'])) {
    safeId(space.universe.id, '/universe/id', space.id, 'universe id');
    str(space.universe.grammarVersion, '/universe/grammarVersion', space.id, 'grammarVersion');
    integer(space.universe.maxCandidates, '/universe/maxCandidates', space.id, 'maxCandidates', {min: 1, max: MAX_CANDIDATES});
    if (array(space.universe.productions, '/universe/productions', space.id, 'productions')) {
      space.universe.productions.forEach((production, index) => {
        const path = `/universe/productions/${index}`;
        if (!closed(production, path, production?.id, ['id', 'nonterminal', 'fragmentId'])) return;
        // production id 不在 §3 的全局安全 ID 清单内（示例使用 `xxx/1` 语法），只要求非空唯一字符串。
        str(production.id, `${path}/id`, production.id, 'production id');
        str(production.nonterminal, `${path}/nonterminal`, production.id, 'production nonterminal');
        if (typeof production.fragmentId !== 'string') add('SCHEMA_INVALID', production.id, `${path}/fragmentId`, 'production fragmentId must be a string');
        if (productionIds.has(production.id)) add('DUPLICATE_ID', production.id, `${path}/id`, `Duplicate production ${production.id}`);
        productionIds.add(production.id);
        if (productionByFragment.has(production.fragmentId)) add('DUPLICATE_ID', production.id, `${path}/fragmentId`, `Fragment ${production.fragmentId} is produced twice`);
        productionByFragment.set(production.fragmentId, production);
      });
    }
  }

  // 知识模块实例：只做闭合结构校验；绑定/产物引用在完整性段落统一检查。
  const checkModuleInstance = (instance, path) => {
    if (!closed(instance, path, instance?.id, ['id', 'moduleId', 'title', 'version', 'sourceRefs', 'bindings', 'requires', 'rules'])) return false;
    safeId(instance.id, `${path}/id`, instance.id, 'module instance id');
    safeId(instance.moduleId, `${path}/moduleId`, instance.id, 'module id');
    str(instance.title, `${path}/title`, instance.id, 'module title');
    str(instance.version, `${path}/version`, instance.id, 'module version');
    array(instance.sourceRefs, `${path}/sourceRefs`, instance.id, 'module sourceRefs');
    if (!isPlainObject(instance.bindings)) add('SCHEMA_INVALID', instance.id, `${path}/bindings`, 'module bindings must be an object');
    else for (const [name, value] of Object.entries(instance.bindings)) {
      if (!isSafeSpaceId(name)) add('UNSAFE_IDENTIFIER', instance.id, `${path}/bindings/${escapePointer(name)}`, 'binding names must be safe identifiers');
      if (typeof value !== 'string' || !value.length) add('SCHEMA_INVALID', instance.id, `${path}/bindings/${escapePointer(name)}`, 'binding values must be non-empty strings');
    }
    array(instance.requires, `${path}/requires`, instance.id, 'module requires');
    array(instance.rules, `${path}/rules`, instance.id, 'module rules');
    return true;
  };

  // ---- base ----------------------------------------------------------------
  const baseCapabilities = [];
  const basePolicyFacts = [];
  const moduleInstances = [];
  if (closed(space.base, '/base', space.id, ['model', 'defaults', 'slots', 'capabilities', 'policyFacts', 'knowledgeModuleInstances'])) {
    const base = space.base;
    // base.model：部分 v2 模型；不允许自带 schema/id/title/sources/presentation（由 §5.1 固定生成）。
    if (isPlainObject(base.model)) {
      if (closed(base.model, '/base/model', space.id, [], BASE_MODEL_KEYS)) {
        for (const key of BASE_MODEL_KEYS) {
          if (Object.hasOwn(base.model, key) && !Array.isArray(base.model[key])) add('SCHEMA_INVALID', space.id, `/base/model/${key}`, `base.model.${key} must be an array`);
        }
      }
    } else {
      add('SCHEMA_INVALID', space.id, '/base/model', 'base.model must be a partial model object');
    }
    if (!isPlainObject(base.defaults)) add('SCHEMA_INVALID', space.id, '/base/defaults', 'base.defaults must be an object');
    else {
      for (const [fieldId, value] of Object.entries(base.defaults)) {
        if (!fieldId.length) add('SCHEMA_INVALID', space.id, '/base/defaults', 'default keys must be non-empty field ids');
        jsonValue(value, `/base/defaults/${escapePointer(fieldId)}`, space.id, 'default value');
      }
    }
    if (!isPlainObject(base.slots)) add('SCHEMA_INVALID', space.id, '/base/slots', 'base.slots must be an object');
    else for (const [name, expr] of Object.entries(base.slots)) exprNode(expr, `/base/slots/${escapePointer(name)}`, space.id, 'slot expression');
    if (array(base.capabilities, '/base/capabilities', space.id, 'base.capabilities')) {
      base.capabilities.forEach((capability, index) => {
        if (capabilityDeclaration(capability, `/base/capabilities/${index}`, space.id)) baseCapabilities.push(capability);
      });
    }
    if (array(base.policyFacts, '/base/policyFacts', space.id, 'base.policyFacts')) {
      base.policyFacts.forEach((fact, index) => {
        if (policyFactDeclaration(fact, `/base/policyFacts/${index}`, space.id, {requireSource: true})) basePolicyFacts.push(fact);
      });
    }
    if (array(base.knowledgeModuleInstances, '/base/knowledgeModuleInstances', space.id, 'knowledgeModuleInstances')) {
      base.knowledgeModuleInstances.forEach((instance, index) => {
        if (checkModuleInstance(instance, `/base/knowledgeModuleInstances/${index}`)) moduleInstances.push({instance, path: `/base/knowledgeModuleInstances/${index}`});
      });
    }
  }

  // ---- base.model / fragment overlay 结构 ----------------------------------
  // union 收集跨 base/fragment 的声明集合用于引用解析；重复 ID 只在同一作用域内
  // 报告（同一洞的不同备选互斥，允许各自声明同名覆盖对象；跨备选冲突由 materialize
  // 的按候选合并检测，见 CONTRACT §5.1）。
  const union = {
    entityIds: new Set(), fieldIds: new Set(), actionIds: new Set(), inputFieldIds: new Set(),
    roleIds: new Set(), goalIds: new Set(), termIds: new Set(), constraintIds: new Set(),
    queryIds: new Set(), modelObjectIds: new Set(),
  };
  const newScope = () => ({
    entityIds: new Set(), fieldIds: new Set(), actionIds: new Set(), inputFieldIds: new Set(),
    roleIds: new Set(), goalIds: new Set(), termIds: new Set(), constraintIds: new Set(), queryIds: new Set(),
  });
  const duplicate = (scope, key, id, path, objectId, label) => {
    if (scope[key].has(id)) add('DUPLICATE_ID', objectId, path, `Duplicate ${label} ${id}`);
    scope[key].add(id);
  };
  const baseEntityIndex = new Map();
  const persistentFields = new Map();
  const baseActionIds = new Set();
  const checkModelEntities = (entities, path, objectId, {overlay, scope}) => {
    if (entities === undefined) return;
    if (!array(entities, path, objectId, 'entities')) return;
    entities.forEach((entity, index) => {
      const entityPath = `${path}/${index}`;
      if (overlay) {
        if (!closed(entity, entityPath, entity?.id, ['id'], ['name', 'sourceRefs', 'fields'])) return;
      } else {
        if (!closed(entity, entityPath, entity?.id, ['id', 'name', 'sourceRefs', 'fields'], ['odooModel'])) return;
        str(entity.name, `${entityPath}/name`, entity.id, 'entity name');
        array(entity.sourceRefs, `${entityPath}/sourceRefs`, entity.id, 'entity sourceRefs');
        if (Object.hasOwn(entity, 'odooModel')) {
          if (typeof entity.odooModel !== 'string' || !/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(entity.odooModel)) add('SCHEMA_INVALID', entity.id, `${entityPath}/odooModel`, 'entity.odooModel must be an Odoo model name');
        }
      }
      safeId(entity.id, `${entityPath}/id`, entity.id, 'entity id');
      duplicate(scope, 'entityIds', entity.id, `${entityPath}/id`, entity.id, 'entity');
      union.entityIds.add(entity.id);
      union.modelObjectIds.add(entity.id);
      if (!Object.hasOwn(entity, 'fields')) return;
      if (!array(entity.fields, `${entityPath}/fields`, entity.id, 'entity fields')) return;
      entity.fields.forEach((field, fieldIndex) => {
        const fieldPath = `${entityPath}/fields/${fieldIndex}`;
        if (!fieldDeclaration(field, fieldPath, entity.id)) return;
        duplicate(scope, 'fieldIds', field.id, `${fieldPath}/id`, field.id, 'field');
        union.fieldIds.add(field.id);
        union.modelObjectIds.add(field.id);
        if (!persistentFields.has(field.id)) persistentFields.set(field.id, []);
        persistentFields.get(field.id).push(field);
      });
      if (!overlay) baseEntityIndex.set(entity.id, entity);
    });
  };
  const checkModelActions = (actions, path, objectId, {overlay, scope}) => {
    if (actions === undefined) return;
    if (!array(actions, path, objectId, 'actions')) return;
    actions.forEach((action, index) => {
      const actionPath = `${path}/${index}`;
      if (overlay) {
        // P0-2：overlay 可 patch 已有 action，也可新增完整 action（不得同名 patch 部分字段）。
        const existing = baseActionIds.has(action?.id);
        const required = existing ? ['id'] : ['id', 'entityId', 'inputFields', 'effects'];
        const optional = ['inputFields', 'allowedRoles', 'guard', 'guardMode', 'effects', 'notices', 'name', 'entityId', 'sourceRefs'];
        if (!closed(action, actionPath, action?.id, required, optional)) return;
        safeId(action.id, `${actionPath}/id`, action.id, 'action id');
        if (existing) {
          for (const key of ['name', 'entityId', 'sourceRefs']) {
            if (Object.hasOwn(action, key)) add('SCHEMA_INVALID', action.id, `${actionPath}/${key}`, `An overlay may only patch an existing action ${action.id}; it cannot redeclare ${key}`);
          }
        } else {
          if (typeof action.entityId !== 'string') add('SCHEMA_INVALID', action.id, `${actionPath}/entityId`, 'new overlay action requires entityId');
          if (Object.hasOwn(action, 'name')) str(action.name, `${actionPath}/name`, action.id, 'new action name');
          if (Object.hasOwn(action, 'sourceRefs')) array(action.sourceRefs, `${actionPath}/sourceRefs`, action.id, 'new action sourceRefs');
        }
        if (Object.hasOwn(action, 'guardMode')) str(action.guardMode, `${actionPath}/guardMode`, action.id, 'guardMode', {values: ['replace']});
      } else {
        if (!closed(action, actionPath, action?.id, ['id', 'name', 'entityId', 'sourceRefs', 'inputFields', 'allowedRoles', 'guard', 'effects'], ['notices'])) return;
        safeId(action.id, `${actionPath}/id`, action.id, 'action id');
        str(action.name, `${actionPath}/name`, action.id, 'action name');
        if (typeof action.entityId !== 'string') add('SCHEMA_INVALID', action.id, `${actionPath}/entityId`, 'action entityId must be a string');
        array(action.sourceRefs, `${actionPath}/sourceRefs`, action.id, 'action sourceRefs');
        baseActionIds.add(action.id);
      }
      duplicate(scope, 'actionIds', action.id, `${actionPath}/id`, action.id, 'action');
      union.actionIds.add(action.id);
      union.modelObjectIds.add(action.id);
      if (Object.hasOwn(action, 'inputFields')) {
        inputFieldsDeclaration(action.inputFields, `${actionPath}/inputFields`, action.id);
        for (const field of arrayOf(action.inputFields)) {
          if (!isPlainObject(field) || typeof field.id !== 'string') continue;
          duplicate(scope, 'inputFieldIds', field.id, `${actionPath}/inputFields`, field.id, 'input field');
          union.inputFieldIds.add(field.id);
        }
      }
      if (Object.hasOwn(action, 'allowedRoles')) array(action.allowedRoles, `${actionPath}/allowedRoles`, action.id, 'action allowedRoles');
      if (Object.hasOwn(action, 'guard')) exprNode(action.guard, `${actionPath}/guard`, action.id, 'action guard', {nullable: true});
      if (Object.hasOwn(action, 'effects')) effectsDeclaration(action.effects, `${actionPath}/effects`, action.id);
      if (Object.hasOwn(action, 'notices')) noticesDeclaration(action.notices, `${actionPath}/notices`, action.id);
    });
  };
  const checkModelRoles = (roles, path, objectId, scope) => {
    if (roles === undefined) return;
    if (!array(roles, path, objectId, 'roles')) return;
    roles.forEach((role, index) => {
      if (!roleDeclaration(role, `${path}/${index}`, objectId)) return;
      duplicate(scope, 'roleIds', role.id, `${path}/${index}/id`, role.id, 'role');
      union.roleIds.add(role.id);
      union.modelObjectIds.add(role.id);
    });
  };
  const checkModelConstraints = (constraints, path, objectId, scope) => {
    if (constraints === undefined) return;
    if (!array(constraints, path, objectId, 'constraints')) return;
    constraints.forEach((constraint, index) => {
      if (!constraintDeclaration(constraint, `${path}/${index}`, objectId)) return;
      duplicate(scope, 'constraintIds', constraint.id, `${path}/${index}/id`, constraint.id, 'constraint');
      union.constraintIds.add(constraint.id);
      union.modelObjectIds.add(constraint.id);
    });
  };
  const checkModelQueries = (queries, path, objectId, scope) => {
    if (queries === undefined) return;
    if (!array(queries, path, objectId, 'queries')) return;
    queries.forEach((query, index) => {
      if (!queryDeclaration(query, `${path}/${index}`, objectId)) return;
      duplicate(scope, 'queryIds', query.id, `${path}/${index}/id`, query.id, 'query declaration');
      union.queryIds.add(query.id);
      union.modelObjectIds.add(query.id);
    });
  };
  const checkModelGoals = (goals, path, objectId, scope) => {
    if (goals === undefined) return;
    if (!array(goals, path, objectId, 'goals')) return;
    goals.forEach((goal, index) => {
      if (!goalDeclaration(goal, `${path}/${index}`, objectId)) return;
      duplicate(scope, 'goalIds', goal.id, `${path}/${index}/id`, goal.id, 'goal');
      union.goalIds.add(goal.id); union.modelObjectIds.add(goal.id);
    });
  };
  const checkModelTerms = (terms, path, objectId, scope) => {
    if (terms === undefined) return;
    if (!array(terms, path, objectId, 'terms')) return;
    terms.forEach((term, index) => {
      if (!termDeclaration(term, `${path}/${index}`, objectId)) return;
      duplicate(scope, 'termIds', term.id, `${path}/${index}/id`, term.id, 'term');
      union.termIds.add(term.id); union.modelObjectIds.add(term.id);
    });
  };
  const recordRuleEntityIndex = entities => {
    const fieldsByEntity = new Map();
    for (const entity of arrayOf(entities)) {
      if (!isPlainObject(entity)) continue;
      if (!fieldsByEntity.has(entity.id)) fieldsByEntity.set(entity.id, new Map());
      const fields = fieldsByEntity.get(entity.id);
      for (const field of arrayOf(entity.fields)) {
        if (!isPlainObject(field)) continue;
        if (!fields.has(field.id)) fields.set(field.id, []);
        fields.get(field.id).push(field.valueType);
      }
    }
    return fieldsByEntity;
  };
  const checkRecordRuleReferences = (roles, path, fieldsByEntity, entityScope, overlayFields) => {
    for (const [roleIndex, role] of arrayOf(roles).entries()) {
      for (const [ruleIndex, rule] of arrayOf(role?.recordRules).entries()) {
        const rulePath = `${path}/${roleIndex}/recordRules/${ruleIndex}`;
        const fields = fieldsByEntity.get(rule?.entityId);
        const localFields = overlayFields?.get(rule?.entityId);
        const fieldTypes = fieldId => localFields?.get(fieldId) ?? fields?.get(fieldId) ?? [];
        if (!fields) add('REFERENCE_UNKNOWN', role.id, `${rulePath}/entityId`, `record rule entityId ${String(rule?.entityId)} is missing from the ${entityScope} model`);
        if (isPlainObject(rule?.scope) && rule.scope.kind === 'allOf') {
          for (const [clauseIndex, clause] of arrayOf(rule.scope.clauses).entries()) {
            const clausePath = `${rulePath}/scope/clauses/${clauseIndex}`;
            if (!fieldTypes(clause?.fieldId).some(type => type?.kind === 'text')) add('SCHEMA_INVALID', role.id, `${clausePath}/fieldId`, 'allOf clause requires a text field of the same entity');
            if (isPlainObject(clause?.rowField)) {
              const containers = fieldTypes(clause.rowField.containerFieldId).filter(type => type?.kind === 'list' && type.elementType?.kind === 'record');
              if (!containers.length) {
                add('SCHEMA_INVALID', role.id, `${clausePath}/rowField/containerFieldId`, 'rowField container must be a list(record) field of the same entity');
              } else if (!containers.some(type => arrayOf(type.elementType.fields).some(column => column?.id === clause.rowField.elementFieldId && column.valueType?.kind === 'text'))) {
                add('SCHEMA_INVALID', role.id, `${clausePath}/rowField/elementFieldId`, 'rowField element must be a declared text column of the container');
              }
            }
          }
        } else if (isPlainObject(rule?.scope) && rule.scope.kind !== 'all') {
          if (!fieldTypes(rule.scope.fieldId).some(type => type?.kind === 'text')) add('SCHEMA_INVALID', role.id, `${rulePath}/scope/fieldId`, 'own/partner/company record rule requires a text field of the same entity');
        }
      }
    }
  };
  const checkBaseModel = () => {
    const model = isPlainObject(space.base?.model) ? space.base.model : null;
    if (!model) return;
    const scope = newScope();
    checkModelGoals(model.goals, '/base/model/goals', space.id, scope);
    checkModelTerms(model.terms, '/base/model/terms', space.id, scope);
    checkModelRoles(model.roles, '/base/model/roles', space.id, scope);
    checkModelEntities(model.entities, '/base/model/entities', space.id, {overlay: false, scope});
    // v4: role rule references and the base access matrix.
    const baseRoleIds = new Set(arrayOf(model.roles).map(role => role?.id));
    checkRecordRuleReferences(model.roles, '/base/model/roles', recordRuleEntityIndex(model.entities), 'base');
    if (Object.hasOwn(model, 'access')) {
      if (array(model.access, '/base/model/access', space.id, 'base.model.access')) {
        const seenAccess = new Set();
        model.access.forEach((entry, index) => {
          const accessPath = `/base/model/access/${index}`;
          if (!closed(entry, accessPath, space.id, ['entityId', 'roleId', 'operations'])) return;
          if (!baseEntityIndex.has(entry.entityId)) add('REFERENCE_UNKNOWN', entry.roleId ?? space.id, `${accessPath}/entityId`, `access entityId ${String(entry.entityId)} is not a base entity`);
          if (!baseRoleIds.has(entry.roleId)) add('REFERENCE_UNKNOWN', entry.roleId ?? space.id, `${accessPath}/roleId`, `access roleId ${String(entry.roleId)} is not a base role`);
          if (array(entry.operations, `${accessPath}/operations`, space.id, 'access operations', {minItems: 1, maxItems: 4})) {
            const seenOperations = new Set();
            entry.operations.forEach((operation, operationIndex) => {
              if (!accessOperations.includes(operation)) add('SCHEMA_INVALID', entry.roleId, `${accessPath}/operations/${operationIndex}`, 'access operation must be read|create|update|delete');
              else if (seenOperations.has(operation)) add('SCHEMA_INVALID', entry.roleId, `${accessPath}/operations/${operationIndex}`, `duplicate access operation ${operation}`);
              seenOperations.add(operation);
            });
          }
          const key = `${entry.entityId}|${entry.roleId}`;
          if (seenAccess.has(key)) add('SCHEMA_INVALID', entry.roleId, accessPath, 'access matrix entries must be unique per (entityId, roleId)');
          seenAccess.add(key);
        });
      }
    }
    checkModelActions(model.actions, '/base/model/actions', space.id, {overlay: false, scope});
    checkModelConstraints(model.constraints, '/base/model/constraints', space.id, scope);
    checkModelQueries(model.queries, '/base/model/queries', space.id, scope);
    for (const key of ['qualities', 'questions', 'acceptance', 'scenarios']) {
      if (Object.hasOwn(model, key)) {
        array(model[key], `/base/model/${key}`, space.id, `base.model.${key}`);
        for (const entry of arrayOf(model[key])) {
          if (!isPlainObject(entry) || !isSafeSpaceId(entry.id)) add('SCHEMA_INVALID', space.id, `/base/model/${key}`, `base.model.${key} entries require a safe id`);
        }
      }
    }
  };
  checkBaseModel();

  // ---- fragments -----------------------------------------------------------
  const fragments = arrayOf(space.fragments);
  const fragmentMap = new Map();
  let recordRuleEntities;
  if (array(space.fragments, '/fragments', space.id, 'fragments')) {
    space.fragments.forEach((fragment, index) => {
      const path = `/fragments/${index}`;
      if (!closed(fragment, path, fragment?.id, ['id', 'nonterminal', 'productionId', 'label', 'consequence', 'introducedObjectIds', 'model', 'defaults', 'slots', 'capabilities', 'policyFacts'])) return;
      safeId(fragment.id, `${path}/id`, fragment.id, 'fragment id');
      str(fragment.nonterminal, `${path}/nonterminal`, fragment.id, 'fragment nonterminal');
      str(fragment.productionId, `${path}/productionId`, fragment.id, 'fragment productionId');
      str(fragment.label, `${path}/label`, fragment.id, 'fragment label');
      str(fragment.consequence, `${path}/consequence`, fragment.id, 'fragment consequence');
      array(fragment.introducedObjectIds, `${path}/introducedObjectIds`, fragment.id, 'fragment introducedObjectIds');
      for (const objectId of arrayOf(fragment.introducedObjectIds)) {
        if (!isSafeSpaceId(objectId)) add('UNSAFE_IDENTIFIER', fragment.id, `${path}/introducedObjectIds`, `Unsafe introduced object id ${String(objectId)}`);
      }
      if (!isPlainObject(fragment.model)) add('SCHEMA_INVALID', fragment.id, `${path}/model`, 'fragment model overlay must be an object');
      else if (closed(fragment.model, `${path}/model`, fragment.id, [], OVERLAY_MODEL_KEYS)) {
        const overlayScope = newScope();
        checkModelEntities(fragment.model.entities, `${path}/model/entities`, fragment.id, {overlay: true, scope: overlayScope});
        checkModelRoles(fragment.model.roles, `${path}/model/roles`, fragment.id, overlayScope);
        if (arrayOf(fragment.model.roles).some(role => arrayOf(role?.recordRules).length)) {
          // Any co-selected fragment may supply a declaration. The selected candidate checks the final types.
          recordRuleEntities ??= recordRuleEntityIndex([
            ...arrayOf(space.base?.model?.entities),
            ...fragments.flatMap(other => arrayOf(other?.model?.entities)),
          ]);
          const overlayFields = recordRuleEntityIndex(fragment.model.entities);
          checkRecordRuleReferences(fragment.model.roles, `${path}/model/roles`, recordRuleEntities, 'base or fragment', overlayFields);
        }
        checkModelActions(fragment.model.actions, `${path}/model/actions`, fragment.id, {overlay: true, scope: overlayScope});
        checkModelConstraints(fragment.model.constraints, `${path}/model/constraints`, fragment.id, overlayScope);
        checkModelQueries(fragment.model.queries, `${path}/model/queries`, fragment.id, overlayScope);
        checkModelGoals(fragment.model.goals, `${path}/model/goals`, fragment.id, overlayScope);
        checkModelTerms(fragment.model.terms, `${path}/model/terms`, fragment.id, overlayScope);
      }
      if (!isPlainObject(fragment.defaults)) add('SCHEMA_INVALID', fragment.id, `${path}/defaults`, 'fragment defaults must be an object');
      else for (const [fieldId, value] of Object.entries(fragment.defaults)) jsonValue(value, `${path}/defaults/${escapePointer(fieldId)}`, fragment.id, 'fragment default value');
      if (!isPlainObject(fragment.slots)) add('SCHEMA_INVALID', fragment.id, `${path}/slots`, 'fragment slots must be an object');
      else for (const [name, expr] of Object.entries(fragment.slots)) exprNode(expr, `${path}/slots/${escapePointer(name)}`, fragment.id, 'fragment slot expression');
      array(fragment.capabilities, `${path}/capabilities`, fragment.id, 'fragment capabilities');
      array(fragment.policyFacts, `${path}/policyFacts`, fragment.id, 'fragment policyFacts');
      arrayOf(fragment.capabilities).forEach((capability, capIndex) => capabilityDeclaration(capability, `${path}/capabilities/${capIndex}`, fragment.id));
      arrayOf(fragment.policyFacts).forEach((fact, factIndex) => policyFactDeclaration(fact, `${path}/policyFacts/${factIndex}`, fragment.id));
      if (fragmentMap.has(fragment.id)) add('DUPLICATE_ID', fragment.id, `${path}/id`, `Duplicate fragment ${fragment.id}`);
      fragmentMap.set(fragment.id, {fragment, path});
    });
  }

  // ---- holes ---------------------------------------------------------------
  const holes = arrayOf(space.holes);
  const holeMap = new Map();
  const holeIndexById = new Map();
  const domainValues = new Map();
  if (array(space.holes, '/holes', space.id, 'holes')) {
    space.holes.forEach((hole, index) => {
      const path = `/holes/${index}`;
      if (!isPlainObject(hole)) { add('SCHEMA_INVALID', '', path, 'hole must be an object'); return; }
      safeId(hole.id, `${path}/id`, hole.id, 'hole id');
      if (!HOLE_KINDS.includes(hole.kind)) { add('SCHEMA_INVALID', hole.id, `${path}/kind`, `Unknown hole kind ${String(hole.kind)}`); return; }
      const common = ['id', 'kind', 'title', 'question', 'status', 'basis', 'affects', 'decisionRole', 'targetStageId'];
      const optional = ['note', 'activeWhen', 'resolution', 'deferredToStageId', 'provisionalAlternativeId'];
      const specific = hole.kind === 'fragment'
        ? ['nonterminal', 'alternatives']
        : hole.kind === 'value' ? ['valueType', 'domain'] : ['domain', 'facts'];
      if (!closed(hole, path, hole.id, [...common, ...specific], optional)) return;
      str(hole.title, `${path}/title`, hole.id, 'hole title');
      str(hole.question, `${path}/question`, hole.id, 'hole question');
      str(hole.status, `${path}/status`, hole.id, 'hole status', {values: HOLE_STATUSES});
      array(hole.basis, `${path}/basis`, hole.id, 'hole basis');
      array(hole.affects, `${path}/affects`, hole.id, 'hole affects');
      str(hole.decisionRole, `${path}/decisionRole`, hole.id, 'hole decisionRole');
      if (typeof hole.targetStageId !== 'string') add('SCHEMA_INVALID', hole.id, `${path}/targetStageId`, 'hole targetStageId must be a string');
      if (Object.hasOwn(hole, 'note')) str(hole.note, `${path}/note`, hole.id, 'hole note');
      if (Object.hasOwn(hole, 'activeWhen')) {
        if (!closed(hole.activeWhen, `${path}/activeWhen`, hole.id, ['holeId', 'equals'])) return;
        if (typeof hole.activeWhen.holeId !== 'string') add('SCHEMA_INVALID', hole.id, `${path}/activeWhen/holeId`, 'activeWhen.holeId must be a string');
        if (!Object.hasOwn(hole.activeWhen, 'equals')) add('SCHEMA_INVALID', hole.id, `${path}/activeWhen/equals`, 'activeWhen.equals is required');
      }
      const values = [];
      if (hole.kind === 'fragment') {
        str(hole.nonterminal, `${path}/nonterminal`, hole.id, 'hole nonterminal');
        if (array(hole.alternatives, `${path}/alternatives`, hole.id, 'hole alternatives', {minItems: 1, maxItems: 64})) {
          const seen = new Set();
          hole.alternatives.forEach((alternative, alternativeIndex) => {
            const alternativePath = `${path}/alternatives/${alternativeIndex}`;
            if (!closed(alternative, alternativePath, alternative?.id, ['id', 'fragmentId', 'label', 'consequence'])) return;
            safeId(alternative.id, `${alternativePath}/id`, alternative.id, 'alternative id');
            if (typeof alternative.fragmentId !== 'string') add('SCHEMA_INVALID', alternative.id, `${alternativePath}/fragmentId`, 'alternative fragmentId must be a string');
            str(alternative.label, `${alternativePath}/label`, alternative.id, 'alternative label');
            str(alternative.consequence, `${alternativePath}/consequence`, alternative.id, 'alternative consequence');
            if (seen.has(alternative.id)) add('DUPLICATE_ID', alternative.id, `${alternativePath}/id`, `Duplicate alternative ${alternative.id}`);
            seen.add(alternative.id);
            values.push(alternative.id);
          });
        }
      } else if (hole.kind === 'value') {
        if (!['enum', 'integer', 'bool', 'text'].includes(hole.valueType)) add('SCHEMA_INVALID', hole.id, `${path}/valueType`, 'value hole valueType must be enum | integer | bool | text');
        if (array(hole.domain, `${path}/domain`, hole.id, 'hole domain', {minItems: 1, maxItems: 64})) {
          const seen = [];
          hole.domain.forEach((entry, entryIndex) => {
            const entryPath = `${path}/domain/${entryIndex}`;
            if (!closed(entry, entryPath, hole.id, ['value', 'label', 'consequence'], ['fragmentId'])) return;
            str(entry.label, `${entryPath}/label`, hole.id, 'domain label');
            str(entry.consequence, `${entryPath}/consequence`, hole.id, 'domain consequence');
            if (hole.valueType === 'enum' || hole.valueType === 'text') {
              if (typeof entry.value !== 'string' || !entry.value.length) add('SCHEMA_INVALID', hole.id, `${entryPath}/value`, `domain value must be a non-empty ${String(hole.valueType)}`);
            } else if (hole.valueType === 'integer') {
              integer(entry.value, `${entryPath}/value`, hole.id, 'domain value');
            } else if (typeof entry.value !== 'boolean') add('SCHEMA_INVALID', hole.id, `${entryPath}/value`, 'domain value must be a boolean');
            if (Object.hasOwn(entry, 'fragmentId') && typeof entry.fragmentId !== 'string') add('SCHEMA_INVALID', hole.id, `${entryPath}/fragmentId`, 'domain fragmentId must be a string');
            const canonical = JSON.stringify(entry.value);
            if (seen.includes(canonical)) add('DUPLICATE_ID', hole.id, `${entryPath}/value`, `Duplicate domain value ${canonical}`);
            seen.push(canonical);
            values.push(entry.value);
          });
        }
      } else {
        if (array(hole.domain, `${path}/domain`, hole.id, 'hole domain', {minItems: 2, maxItems: 2})) {
          const hasFalse = hole.domain.some(entry => isPlainObject(entry) && entry.value === false);
          const hasTrue = hole.domain.some(entry => isPlainObject(entry) && entry.value === true);
          if (!hasFalse || !hasTrue) add('SCHEMA_INVALID', hole.id, `${path}/domain`, 'applicability domain must declare exactly false and true');
          hole.domain.forEach((entry, entryIndex) => {
            const entryPath = `${path}/domain/${entryIndex}`;
            if (!closed(entry, entryPath, hole.id, ['value', 'label', 'consequence'])) return;
            boolean(entry.value, `${entryPath}/value`, hole.id, 'applicability value');
            str(entry.label, `${entryPath}/label`, hole.id, 'domain label');
            str(entry.consequence, `${entryPath}/consequence`, hole.id, 'domain consequence');
            values.push(entry.value);
          });
        }
        if (closed(hole.facts, `${path}/facts`, hole.id, ['true', 'false'])) {
          for (const branch of ['true', 'false']) {
            const branchPath = `${path}/facts/${branch}`;
            if (!closed(hole.facts[branch], branchPath, hole.id, ['capabilities', 'policyFacts'])) continue;
            array(hole.facts[branch].capabilities, `${branchPath}/capabilities`, hole.id, 'applicability facts capabilities');
            arrayOf(hole.facts[branch].capabilities).forEach((capability, capIndex) => capabilityDeclaration(capability, `${branchPath}/capabilities/${capIndex}`, hole.id));
            array(hole.facts[branch].policyFacts, `${branchPath}/policyFacts`, hole.id, 'applicability facts policyFacts');
            arrayOf(hole.facts[branch].policyFacts).forEach((fact, factIndex) => policyFactDeclaration(fact, `${branchPath}/policyFacts/${factIndex}`, hole.id));
          }
        }
      }
      if (Object.hasOwn(hole, 'provisionalAlternativeId') && (hole.kind !== 'fragment' || !values.includes(hole.provisionalAlternativeId))) {
        add('REFERENCE_UNKNOWN', hole.id, `${path}/provisionalAlternativeId`, 'Provisional alternative must be a declared fragment choice');
      }
      // §9.2：resolved 洞必须带 resolution{value,decisionId,recordedAt}；deferred 洞带目标阶段。
      if (hole.status === 'resolved') {
        if (!isPlainObject(hole.resolution)) {
          add('SCHEMA_INVALID', hole.id, `${path}/resolution`, 'A resolved hole requires resolution {value, decisionId, recordedAt}');
        } else if (closed(hole.resolution, `${path}/resolution`, hole.id, ['value', 'decisionId', 'recordedAt'])) {
          if (!values.some(value => JSON.stringify(value) === JSON.stringify(hole.resolution.value))) {
            add('SCHEMA_INVALID', hole.id, `${path}/resolution/value`, 'resolved value must be one of the declared hole domain values');
          }
          if (typeof hole.resolution.decisionId !== 'string' || !hole.resolution.decisionId.length) add('SCHEMA_INVALID', hole.id, `${path}/resolution/decisionId`, 'resolution decisionId must be a non-empty string');
          if (typeof hole.resolution.recordedAt !== 'string' || !hole.resolution.recordedAt.length) add('SCHEMA_INVALID', hole.id, `${path}/resolution/recordedAt`, 'resolution recordedAt must be a non-empty string');
        }
      } else if (Object.hasOwn(hole, 'resolution')) {
        add('SCHEMA_INVALID', hole.id, `${path}/resolution`, 'Only resolved holes may carry a resolution; clear it when a decision is retracted');
      }
      if (hole.status === 'deferred') {
        if (typeof hole.deferredToStageId !== 'string' || !hole.deferredToStageId.length) add('SCHEMA_INVALID', hole.id, `${path}/deferredToStageId`, 'A deferred hole requires deferredToStageId');
      } else if (Object.hasOwn(hole, 'deferredToStageId')) {
        add('SCHEMA_INVALID', hole.id, `${path}/deferredToStageId`, 'Only deferred holes may carry deferredToStageId');
      }
      if (holeMap.has(hole.id)) add('DUPLICATE_ID', hole.id, `${path}/id`, `Duplicate hole ${hole.id}`);
      holeMap.set(hole.id, hole);
      holeIndexById.set(hole.id, index);
      domainValues.set(hole.id, values);
    });
  }

  // ---- constraints（space 级） ----------------------------------------------
  const spaceConstraintIds = new Set();
  if (array(space.constraints, '/constraints', space.id, 'constraints')) {
    space.constraints.forEach((constraint, index) => {
      const path = `/constraints/${index}`;
      if (!closed(constraint, path, constraint?.id, ['id', 'kind', 'authority', 'basis'], ['predicate', 'requiresCapabilityIds', 'invariantKind', 'axisId', 'configConditionId', 'violationPolicy', 'invariantSourceIds'])) return;
      safeId(constraint.id, `${path}/id`, constraint.id, 'constraint id');
      str(constraint.kind, `${path}/kind`, constraint.id, 'constraint kind');
      str(constraint.authority, `${path}/authority`, constraint.id, 'constraint authority');
      array(constraint.basis, `${path}/basis`, constraint.id, 'constraint basis');
      if (Object.hasOwn(constraint, 'predicate')) exprNode(constraint.predicate, `${path}/predicate`, constraint.id, 'constraint predicate');
      if (Object.hasOwn(constraint, 'requiresCapabilityIds')) array(constraint.requiresCapabilityIds, `${path}/requiresCapabilityIds`, constraint.id, 'constraint requiresCapabilityIds');
      // DSL-P0（P0-2）：结构化 invariant 元数据（可选；仅声明时出现）。
      if (Object.hasOwn(constraint, 'invariantKind') && (typeof constraint.invariantKind !== 'string' || !/^[a-z][a-z0-9-]*$/.test(constraint.invariantKind))) add('SCHEMA_INVALID', constraint.id, `${path}/invariantKind`, 'constraint invariantKind must be a lowercase kebab-case label');
      if (Object.hasOwn(constraint, 'axisId') && (typeof constraint.axisId !== 'string' || !/^cfg\.[a-z0-9_]+$/.test(constraint.axisId))) add('SCHEMA_INVALID', constraint.id, `${path}/axisId`, 'constraint axisId must be a cfg.* config axis id');
      if (Object.hasOwn(constraint, 'configConditionId') && typeof constraint.configConditionId !== 'string') add('SCHEMA_INVALID', constraint.id, `${path}/configConditionId`, 'constraint configConditionId must be a string');
      if (Object.hasOwn(constraint, 'violationPolicy') && !['reject', 'warn', 'report'].includes(constraint.violationPolicy)) add('SCHEMA_INVALID', constraint.id, `${path}/violationPolicy`, 'constraint violationPolicy must be reject|warn|report');
      if (Object.hasOwn(constraint, 'invariantSourceIds') && array(constraint.invariantSourceIds, `${path}/invariantSourceIds`, constraint.id, 'constraint invariantSourceIds')) {
        for (const sourceId of arrayOf(constraint.invariantSourceIds)) if (!sourceIds.has(sourceId)) add('REFERENCE_UNKNOWN', constraint.id, `${path}/invariantSourceIds`, `unknown source ${String(sourceId)}`);
      }
      if (spaceConstraintIds.has(constraint.id)) add('DUPLICATE_ID', constraint.id, `${path}/id`, `Duplicate space constraint ${constraint.id}`);
      spaceConstraintIds.add(constraint.id);
    });
  }

  // ---- configConditions（DSL-P0 P0-2：结构化配置轴；可选，旧空间无此键） ----
  const configConditionIds = new Set();
  if (Object.hasOwn(space, 'configConditions') && array(space.configConditions, '/configConditions', space.id, 'configConditions', {maxItems: 16})) {
    const seenAxes = new Set();
    space.configConditions.forEach((condition, conditionIndex) => {
      const path = `/configConditions/${conditionIndex}`;
      if (!closed(condition, path, condition?.id, ['id', 'axisId', 'enabled'], ['sourceIds', 'invariantIds', 'actionIds', 'entityIds', 'fieldIds', 'note'])) return;
      safeId(condition.id, `${path}/id`, condition.id, 'config condition id');
      if (typeof condition.axisId !== 'string' || !/^cfg\.[a-z0-9_]+$/.test(condition.axisId)) add('SCHEMA_INVALID', condition.id, `${path}/axisId`, 'config condition axisId must be a cfg.* config axis id');
      else if (seenAxes.has(condition.axisId)) add('SCHEMA_INVALID', condition.id, `${path}/axisId`, `duplicate config axis ${condition.axisId}`);
      else seenAxes.add(condition.axisId);
      boolean(condition.enabled, `${path}/enabled`, condition.id, 'config condition enabled');
      if (Object.hasOwn(condition, 'note') && (typeof condition.note !== 'string' || condition.note.length > 300)) add('SCHEMA_INVALID', condition.id, `${path}/note`, 'config condition note must be a string of at most 300 chars');
      if (Object.hasOwn(condition, 'sourceIds') && array(condition.sourceIds, `${path}/sourceIds`, condition.id, 'config condition sourceIds')) {
        for (const sourceId of arrayOf(condition.sourceIds)) if (!sourceIds.has(sourceId)) add('REFERENCE_UNKNOWN', condition.id, `${path}/sourceIds`, `unknown source ${String(sourceId)}`);
      }
      const refTables = [
        ['invariantIds', spaceConstraintIds],
        ['actionIds', union.actionIds],
        ['entityIds', union.entityIds],
        ['fieldIds', union.fieldIds],
      ];
      for (const [key, table] of refTables) {
        if (!Object.hasOwn(condition, key)) continue;
        if (!array(condition[key], `${path}/${key}`, condition.id, `config condition ${key}`)) continue;
        for (const refId of arrayOf(condition[key])) if (!table.has(refId)) add('REFERENCE_UNKNOWN', condition.id, `${path}/${key}`, `config condition ${key} references unknown id ${String(refId)}`);
      }
      if (configConditionIds.has(condition.id)) add('DUPLICATE_ID', condition.id, `${path}/id`, `Duplicate config condition ${condition.id}`);
      configConditionIds.add(condition.id);
    });
    // invariant.configConditionId 交叉引用（P0-2）。
    for (const [constraintIndex, constraint] of arrayOf(space.constraints).entries()) {
      if (typeof constraint?.configConditionId !== 'string') continue;
      if (!configConditionIds.has(constraint.configConditionId)) add('REFERENCE_UNKNOWN', constraint.id, `/constraints/${constraintIndex}/configConditionId`, `unknown config condition ${constraint.configConditionId}`);
    }
  }

  // ---- seeds.obligations ---------------------------------------------------
  const seedObligations = [];
  const obligationIds = new Set();
  if (closed(space.seeds, '/seeds', space.id, ['obligations'])) {
    if (array(space.seeds.obligations, '/seeds/obligations', space.id, 'seeds obligations')) {
      space.seeds.obligations.forEach((obligation, index) => {
        const path = `/seeds/obligations/${index}`;
        if (!closed(obligation, path, obligation?.id, ['id', 'kind', 'targetId', 'discharge', 'targetStageId', 'basis'], ['source', 'conditional', 'activeInCandidateIds', 'inactiveInCandidateIds', 'deferredToStageId'])) {
          add('SCHEMA_INVALID', '', `${path}/derivation`, 'Seed obligations never carry a derivation; derivation is produced by the knowledge closure');
          return;
        }
        safeId(obligation.id, `${path}/id`, obligation.id, 'obligation id');
        str(obligation.kind, `${path}/kind`, obligation.id, 'obligation kind', {values: OBLIGATION_KINDS});
        if (typeof obligation.targetId !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/targetId`, 'obligation targetId must be a string');
        str(obligation.discharge, `${path}/discharge`, obligation.id, 'obligation discharge');
        if (typeof obligation.targetStageId !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/targetStageId`, 'obligation targetStageId must be a string');
        array(obligation.basis, `${path}/basis`, obligation.id, 'obligation basis');
        if (Object.hasOwn(obligation, 'conditional')) boolean(obligation.conditional, `${path}/conditional`, obligation.id, 'obligation conditional');
        if (Object.hasOwn(obligation, 'source') && obligation.source !== 'seed') add('SCHEMA_INVALID', obligation.id, `${path}/source`, 'Seed obligations declare source seed');
        if (obligationIds.has(obligation.id)) add('DUPLICATE_ID', obligation.id, `${path}/id`, `Duplicate obligation ${obligation.id}`);
        obligationIds.add(obligation.id);
        seedObligations.push(obligation);
      });
    }
  }

  // ---- trajectories --------------------------------------------------------
  const trajectoryMap = new Map();
  if (array(space.trajectories, '/trajectories', space.id, 'trajectories')) {
    space.trajectories.forEach((trajectory, index) => {
      const path = `/trajectories/${index}`;
      if (!closed(trajectory, path, trajectory?.id, ['id', 'name', 'description', 'initial', 'steps'], ['sourceRefs', 'applicableAssignment'])) return;
      safeId(trajectory.id, `${path}/id`, trajectory.id, 'trajectory id');
      str(trajectory.name, `${path}/name`, trajectory.id, 'trajectory name');
      str(trajectory.description, `${path}/description`, trajectory.id, 'trajectory description');
      if (Object.hasOwn(trajectory, 'sourceRefs') && array(trajectory.sourceRefs, `${path}/sourceRefs`, trajectory.id, 'scenario source refs', {minItems: 1})) {
        for (const id of trajectory.sourceRefs) if (!sourceIds.has(id)) add('REFERENCE_UNKNOWN', trajectory.id, `${path}/sourceRefs`, `Unknown source ${id}`);
      }
      if (Object.hasOwn(trajectory, 'applicableAssignment')) {
        const assignment = trajectory.applicableAssignment;
        const assignmentPath = `${path}/applicableAssignment`;
        if (!isPlainObject(assignment) || !Object.keys(assignment).length) {
          add('SCHEMA_INVALID', trajectory.id, assignmentPath, 'Scenario applicability needs a non-empty policy assignment');
        } else for (const [holeId, value] of Object.entries(assignment)) {
          if (!(domainValues.get(holeId) ?? []).some(option => canonicalHash(option) === canonicalHash(value))) {
            add('REFERENCE_UNKNOWN', trajectory.id, `${assignmentPath}/${escapePointer(holeId)}`, 'Scenario policy must belong to the declared hole domain');
          }
        }
      }
      if (closed(trajectory.initial, `${path}/initial`, trajectory.id, ['values'])) {
        if (isPlainObject(trajectory.initial.values)) {
          for (const [fieldId, value] of Object.entries(trajectory.initial.values)) jsonValue(value, `${path}/initial/values/${escapePointer(fieldId)}`, trajectory.id, 'initial value');
        } else add('SCHEMA_INVALID', trajectory.id, `${path}/initial/values`, 'trajectory initial values must be an object');
      }
      if (array(trajectory.steps, `${path}/steps`, trajectory.id, 'trajectory steps', {minItems: 1, maxItems: 64})) {
        const stepIds = new Set();
        trajectory.steps.forEach((step, stepIndex) => {
          const stepPath = `${path}/steps/${stepIndex}`;
          if (!closed(step, stepPath, step?.id, ['id', 'label', 'kind', 'input'], ['actionId', 'entityId', 'actorRoles', 'actorRolesByAction', 'actorId', 'queryId', 'inputFrom', 'expect'])) return;
          safeId(step.id, `${stepPath}/id`, step.id, 'trajectory step id');
          str(step.label, `${stepPath}/label`, step.id, 'trajectory step label');
          str(step.kind, `${stepPath}/kind`, step.id, 'trajectory step kind', {values: ['action', 'query']});
          if (step.kind === 'action' && typeof step.actionId !== 'string') add('SCHEMA_INVALID', step.id, `${stepPath}/actionId`, 'action steps require actionId');
          if (step.kind === 'query' && typeof step.queryId !== 'string') add('SCHEMA_INVALID', step.id, `${stepPath}/queryId`, 'query steps require queryId');
          if (Object.hasOwn(step, 'actorRolesByAction')) str(step.actorRolesByAction, `${stepPath}/actorRolesByAction`, step.id, 'actorRolesByAction', {values: ['auto']});
          if (Object.hasOwn(step, 'actorRoles')) array(step.actorRoles, `${stepPath}/actorRoles`, step.id, 'step actorRoles');
          if (Object.hasOwn(step, 'actorId')) str(step.actorId, `${stepPath}/actorId`, step.id, 'step actorId');
          if (!Object.hasOwn(step, 'actorRoles') && !Object.hasOwn(step, 'actorRolesByAction')) add('SCHEMA_INVALID', step.id, `${stepPath}/actorRoles`, 'trajectory steps require actorRoles or actorRolesByAction');
          if (!isPlainObject(step.input)) add('SCHEMA_INVALID', step.id, `${stepPath}/input`, 'trajectory step input must be an object');
          else for (const [fieldId, value] of Object.entries(step.input)) jsonValue(value, `${stepPath}/input/${escapePointer(fieldId)}`, step.id, 'input value');
          if (Object.hasOwn(step, 'expect') && closed(step.expect, `${stepPath}/expect`, step.id, ['status'], ['state', 'includesRow', 'worldUnchanged', 'notices', 'distinctNoticesFrom'])) {
            str(step.expect.status, `${stepPath}/expect/status`, step.id, 'expected status', {values: ['allowed', 'denied', 'blocked']});
            if (Object.hasOwn(step.expect, 'state')) {
              if (!isPlainObject(step.expect.state)) add('SCHEMA_INVALID', step.id, `${stepPath}/expect/state`, 'Expected state must map persistent field IDs to explicit values');
              else for (const [fieldId, value] of Object.entries(step.expect.state)) jsonValue(value, `${stepPath}/expect/state/${escapePointer(fieldId)}`, step.id, 'expected state value');
            }
            if (Object.hasOwn(step.expect, 'worldUnchanged') && step.expect.worldUnchanged !== true) {
              add('SCHEMA_INVALID', step.id, `${stepPath}/expect/worldUnchanged`, 'Only explicit unchanged-world assertions are supported');
            }
            if (Object.hasOwn(step.expect, 'notices') && array(step.expect.notices, `${stepPath}/expect/notices`, step.id, 'expected notices')) {
              step.expect.notices.forEach((value, offset) => str(value, `${stepPath}/expect/notices/${offset}`, step.id, 'expected notice'));
            }
            if (Object.hasOwn(step.expect, 'distinctNoticesFrom') && !stepIds.has(step.expect.distinctNoticesFrom)) {
              add('REFERENCE_UNKNOWN', step.id, `${stepPath}/expect/distinctNoticesFrom`, 'Referenced notice assertion must name an earlier step');
            }
            if (Object.hasOwn(step.expect, 'includesRow')) {
              if (step.kind !== 'query' || step.expect.status !== 'allowed' || !isPlainObject(step.expect.includesRow) || !Object.keys(step.expect.includesRow).length) {
                add('SCHEMA_INVALID', step.id, `${stepPath}/expect/includesRow`, 'Expected row fields require an allowed query step');
              } else jsonValue(step.expect.includesRow, `${stepPath}/expect/includesRow`, step.id, 'expected row fields');
            }
          }
          if (stepIds.has(step.id)) add('DUPLICATE_ID', step.id, `${stepPath}/id`, `Duplicate trajectory step ${step.id}`);
          stepIds.add(step.id);
        });
      }
      if (trajectoryMap.has(trajectory.id)) add('DUPLICATE_ID', trajectory.id, `${path}/id`, `Duplicate trajectory ${trajectory.id}`);
      trajectoryMap.set(trajectory.id, {trajectory, path});
    });
  }

  // ---- observers -----------------------------------------------------------
  const observerIds = new Set();
  if (array(space.observers, '/observers', space.id, 'observers')) {
    space.observers.forEach((observer, index) => {
      const path = `/observers/${index}`;
      if (!closed(observer, path, observer?.id, ['id', 'kind', 'title', 'includeIn', 'projection'], ['conditional'])) return;
      safeId(observer.id, `${path}/id`, observer.id, 'observer id');
      str(observer.kind, `${path}/kind`, observer.id, 'observer kind', {values: OBSERVER_KINDS});
      str(observer.title, `${path}/title`, observer.id, 'observer title');
      array(observer.includeIn, `${path}/includeIn`, observer.id, 'observer includeIn');
      if (Object.hasOwn(observer, 'conditional')) {
        if (closed(observer.conditional, `${path}/conditional`, observer.id, ['holeId', 'equals'])) {
          if (typeof observer.conditional.holeId !== 'string') add('SCHEMA_INVALID', observer.id, `${path}/conditional/holeId`, 'observer conditional holeId must be a string');
          if (!Object.hasOwn(observer.conditional, 'equals')) add('SCHEMA_INVALID', observer.id, `${path}/conditional/equals`, 'observer conditional equals is required');
        }
      }
      const projectionPath = `${path}/projection`;
      if (observer.kind === 'interface-shape') {
        if (closed(observer.projection, projectionPath, observer.id, ['kind', 'actions', 'queries', 'fields', 'includeRoles', 'includeFieldTypes'])) {
          str(observer.projection.kind, `${projectionPath}/kind`, observer.id, 'projection kind', {values: ['interface']});
          for (const key of ['actions', 'queries', 'fields']) array(observer.projection[key], `${projectionPath}/${key}`, observer.id, `projection ${key}`);
          boolean(observer.projection.includeRoles, `${projectionPath}/includeRoles`, observer.id, 'projection includeRoles');
          boolean(observer.projection.includeFieldTypes, `${projectionPath}/includeFieldTypes`, observer.id, 'projection includeFieldTypes');
        }
      } else if (observer.kind === 'trajectory') {
        if (closed(observer.projection, projectionPath, observer.id, ['kind', 'trajectoryId', 'observes'], ['queryIds'])) {
          str(observer.projection.kind, `${projectionPath}/kind`, observer.id, 'projection kind', {values: ['trajectory']});
          if (typeof observer.projection.trajectoryId !== 'string') add('SCHEMA_INVALID', observer.id, `${projectionPath}/trajectoryId`, 'projection trajectoryId must be a string');
          if (Object.hasOwn(observer.projection, 'queryIds')) array(observer.projection.queryIds, `${projectionPath}/queryIds`, observer.id, 'projection queryIds');
          // v4.1 边界决策：行为观察者 observes 预算 64 -> 128，使主业务草稿可以容纳 own/partner
          // recordRules 所需的顶层 text 字段（v3.2 场景 8 步 × 7 字段 + 2 = 72，原 64 上限会拒绝）；
          // 语义与投影项来源不变，旧草稿（≤64）的编译输出/哈希不变。
          if (array(observer.projection.observes, `${projectionPath}/observes`, observer.id, 'projection observes', {maxItems: MAX_TRAJECTORY_OBSERVATIONS})) {
            observer.projection.observes.forEach((entry, entryIndex) => {
              const entryPath = `${projectionPath}/observes/${entryIndex}`;
              if (!closed(entry, entryPath, observer.id, ['stepId', 'source', 'as'], ['fieldId'])) return;
              if (typeof entry.stepId !== 'string') add('SCHEMA_INVALID', observer.id, `${entryPath}/stepId`, 'observe stepId must be a string');
              str(entry.source, `${entryPath}/source`, observer.id, 'observe source', {values: ['status', 'reasonCodes', 'field', 'notices']});
              if (!isSafeSpaceId(entry.as)) add('UNSAFE_IDENTIFIER', observer.id, `${entryPath}/as`, 'observe alias must be a safe identifier');
              if (entry.source === 'field' && typeof entry.fieldId !== 'string') add('SCHEMA_INVALID', observer.id, `${entryPath}/fieldId`, 'field observations require fieldId');
            });
          }
        }
      } else {
        if (closed(observer.projection, projectionPath, observer.id, ['kind', 'trajectoryId', 'checks'])) {
          str(observer.projection.kind, `${projectionPath}/kind`, observer.id, 'projection kind', {values: ['system-validation']});
          if (typeof observer.projection.trajectoryId !== 'string') add('SCHEMA_INVALID', observer.id, `${projectionPath}/trajectoryId`, 'projection trajectoryId must be a string');
          if (array(observer.projection.checks, `${projectionPath}/checks`, observer.id, 'projection checks', {minItems: 1})) {
            observer.projection.checks.forEach((check, checkIndex) => str(check, `${projectionPath}/checks/${checkIndex}`, observer.id, 'validation check', {values: VALIDATION_CHECKS}));
          }
        }
      }
      if (observerIds.has(observer.id)) add('DUPLICATE_ID', observer.id, `${path}/id`, `Duplicate observer ${observer.id}`);
      observerIds.add(observer.id);
    });
  }

  // ---- stageContracts ------------------------------------------------------
  const stageIds = new Set();
  const stageOrders = new Set();
  if (array(space.stageContracts, '/stageContracts', space.id, 'stageContracts')) {
    space.stageContracts.forEach((contract, index) => {
      const path = `/stageContracts/${index}`;
      if (!closed(contract, path, contract?.id, ['id', 'title', 'order', 'deliveryTask', 'scopeId', 'requiredStageIds', 'observerIds', 'mandatoryObligationIds', 'deferrableObligationIds', 'evidencePolicy', 'decisionAuthorityRole', 'deliveryOutputs'])) return;
      safeId(contract.id, `${path}/id`, contract.id, 'stage id');
      str(contract.title, `${path}/title`, contract.id, 'stage title');
      integer(contract.order, `${path}/order`, contract.id, 'stage order', {min: 1, max: 999});
      str(contract.deliveryTask, `${path}/deliveryTask`, contract.id, 'stage deliveryTask');
      if (typeof contract.scopeId !== 'string') add('SCHEMA_INVALID', contract.id, `${path}/scopeId`, 'stage scopeId must be a string');
      for (const key of ['requiredStageIds', 'observerIds', 'mandatoryObligationIds', 'deferrableObligationIds']) array(contract[key], `${path}/${key}`, contract.id, `stage ${key}`);
      str(contract.evidencePolicy, `${path}/evidencePolicy`, contract.id, 'stage evidencePolicy', {values: STABILITY_EVIDENCE_POLICIES});
      str(contract.decisionAuthorityRole, `${path}/decisionAuthorityRole`, contract.id, 'stage decisionAuthorityRole');
      array(contract.deliveryOutputs, `${path}/deliveryOutputs`, contract.id, 'stage deliveryOutputs');
      for (const output of arrayOf(contract.deliveryOutputs)) {
        if (typeof output !== 'string' || !output.length) add('SCHEMA_INVALID', contract.id, `${path}/deliveryOutputs`, 'deliveryOutputs entries must be non-empty strings');
      }
      if (stageIds.has(contract.id)) add('DUPLICATE_ID', contract.id, `${path}/id`, `Duplicate stage ${contract.id}`);
      stageIds.add(contract.id);
      if (stageOrders.has(contract.order)) add('DUPLICATE_ID', contract.id, `${path}/order`, `Duplicate stage order ${contract.order}`);
      stageOrders.add(contract.order);
    });
  }

  // ---- finalDeliveryChecklist ---------------------------------------------
  if (closed(space.finalDeliveryChecklist, '/finalDeliveryChecklist', space.id, ['scopeId', 'requiredStageIds', 'unconditionalObligationIds', 'conditionalObligationIds', 'coveragePolicy'])) {
    const checklist = space.finalDeliveryChecklist;
    if (typeof checklist.scopeId !== 'string') add('SCHEMA_INVALID', space.id, '/finalDeliveryChecklist/scopeId', 'checklist scopeId must be a string');
    for (const key of ['requiredStageIds', 'unconditionalObligationIds', 'conditionalObligationIds']) array(checklist[key], `/finalDeliveryChecklist/${key}`, space.id, `checklist ${key}`);
    str(checklist.coveragePolicy, '/finalDeliveryChecklist/coveragePolicy', space.id, 'checklist coveragePolicy');
    const unconditional = new Set(arrayOf(checklist.unconditionalObligationIds));
    for (const id of arrayOf(checklist.conditionalObligationIds)) {
      if (unconditional.has(id)) add('SCHEMA_INVALID', id, '/finalDeliveryChecklist/conditionalObligationIds', 'An obligation cannot be both unconditional and conditional in the final checklist');
    }
  }

  // ---- presentation --------------------------------------------------------
  if (closed(space.presentation, '/presentation', space.id, ['historyColumns'], ['queryLabels', 'odoo', 'approvalThreshold', 'recordForm', 'collectionForm', 'activity', 'effects', 'surface'])) {
    if (array(space.presentation.historyColumns, '/presentation/historyColumns', space.id, 'historyColumns', {maxItems: 64})) {
      space.presentation.historyColumns.forEach((column, index) => {
        if (typeof column !== 'string' || !column.length) add('SCHEMA_INVALID', space.id, `/presentation/historyColumns/${index}`, 'history column must be a non-empty string');
      });
    }
  }

  if (Object.hasOwn(space.presentation ?? {}, 'effects') && !validEffects(space.presentation.effects,space.base?.model,space.sources)) {
    add('SCHEMA_INVALID',space.id,'/presentation/effects','Expected grounded presentation effects with declared query fields.');
  }
  if (Object.hasOwn(space.presentation ?? {},'surface') && !validSurface(space.presentation.surface,space.base?.model,space.id==='space.llm.interaction'?'interaction':space.id==='space.llm.allocation'?'allocation':'')) {
    add('SCHEMA_INVALID',space.id,'/presentation/surface','Invalid operation bindings.');
  }
  if (Object.hasOwn(space.presentation ?? {}, 'activity') && (space.id!=='space.llm.activity' || !validActivity(space.presentation.activity,space.base?.model))) {
    add('SCHEMA_INVALID',space.id,'/presentation/activity','Invalid daily measure or interval bindings.');
  }
  if (Object.hasOwn(space.presentation ?? {}, 'collectionForm')) {
    const form=space.presentation.collectionForm,at='/presentation/collectionForm';
    const model=space.base?.model,input=model?.actions?.find(a=>a.id==='action.collection.add')?.inputFields??[];
    const kind=id=>/^f[1-8]$/u.test(id)&&input.find(i=>i.id==='add.'+id)?.valueType?.kind;
    if(closed(form,at,space.id,['added','rules'],['hideWhen'])){
      if(space.id!=='space.llm.collection'||!Array.isArray(form.added)||new Set(form.added).size!==form.added.length||
        !form.added.every(id=>['integer','text','bool'].includes(kind(id)))||!isPlainObject(form.rules)||
        (form.hideWhen!==undefined&&kind(form.hideWhen)!=='bool')||Object.entries(form.rules??{}).some(([id,rule])=>
          kind(id)!=='integer'||!isPlainObject(rule)||Object.entries(rule).some(([key,v])=>key==='atMost'?kind(v)!=='integer'||v===id:
            !['initial','min','max'].includes(key)||!Number.isSafeInteger(v))))
        add('SCHEMA_INVALID',space.id,at,'Bind a personal list form to declared scalar inputs.');
    }
  }
  if (Object.hasOwn(space.presentation ?? {}, 'recordForm') && !validRecordForm(space.presentation.recordForm,space.base?.model)) {
    add('SCHEMA_INVALID', space.id, '/presentation/recordForm', 'Select typed columns on a declared record query.');
  }

  // Opt-in business meaning only. The value and comparison live in the native action.
  if (Object.hasOwn(space.presentation ?? {}, 'approvalThreshold')) {
    const rule = space.presentation.approvalThreshold;
    const path = '/presentation/approvalThreshold';
    if (closed(rule, path, space.id, ['submitId', 'approveId', 'quantityId', 'unit']) &&
        (!['cent','piece'].includes(rule.unit) || ![rule.submitId, rule.approveId, rule.quantityId].every(id => isSafeSpaceId(id)) ||
         !space.base?.model?.actions?.some?.(a => a?.id === rule.submitId && a.inputFields?.some?.(f => f?.id === rule.quantityId && f.valueType?.kind === 'integer')) ||
         !space.base?.model?.actions?.some?.(a => a?.id === rule.approveId && a.id !== rule.submitId))) {
      add('SCHEMA_INVALID', space.id, path, 'Select a quantity input on the submission and a separate approval action.');
    }
  }

  if (Object.hasOwn(space.presentation ?? {}, 'queryLabels')) {
    if (!isPlainObject(space.presentation.queryLabels) || Object.values(space.presentation.queryLabels).some(labels =>
        !isPlainObject(labels) || Object.values(labels).some(label => typeof label !== 'string' || !label.trim() || label.length > 80))) {
      add('SCHEMA_INVALID', space.id, '/presentation/queryLabels', 'Query column labels must be nonempty business labels');
    }
  }

  // v4 Presentation 绑定（可选）：menus/actions/views/reports 只带稳定 xmlid/实体/角色/格式引用。
  if (Object.hasOwn(space.presentation ?? {}, 'odoo')) {
    const odoo = space.presentation.odoo;
    const odooKeys = ['menus', 'actions', 'views', 'reports'];
    if (!isPlainObject(odoo)) add('SCHEMA_INVALID', space.id, '/presentation/odoo', 'presentation.odoo must be an object');
    else if (closed(odoo, '/presentation/odoo', space.id, [], odooKeys)) {
      const bindingIds = new Set();
      const bindingRefs = new Set();
      const bindingId = (entry, path) => {
        if (!isPlainObject(entry) || !isSafeSpaceId(entry.id)) { add('SCHEMA_INVALID', space.id, `${path}/id`, 'presentation binding requires a safe id'); return false; }
        if (bindingIds.has(entry.id)) add('DUPLICATE_ID', entry.id, `${path}/id`, `duplicate presentation binding ${entry.id}`);
        bindingIds.add(entry.id);
        if (typeof entry.ref !== 'string' || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(entry.ref)) add('SCHEMA_INVALID', entry.id, `${path}/ref`, 'presentation ref must be an Odoo xmlid');
        return true;
      };
      const bindingRef = (kind, entry) => {
        if (typeof entry?.ref !== 'string') return;
        const key = `${kind}:${entry.ref}`;
        if (bindingRefs.has(key)) add('DUPLICATE_ID', entry.id, '/presentation/odoo', `duplicate presentation ${kind} ref ${entry.ref}`);
        bindingRefs.add(key);
      };
      const bindingRoles = (entry, path) => {
        if (!Object.hasOwn(entry, 'roles')) return;
        if (!Array.isArray(entry.roles) || !entry.roles.length) { add('SCHEMA_INVALID', entry.id, `${path}/roles`, 'presentation roles must be a non-empty array'); return; }
        entry.roles.forEach((roleId, index) => { if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', entry.id, `${path}/roles/${index}`, `unknown role ${String(roleId)}`); });
      };
      const bindingEntity = (entry, path, required = true) => {
        if (!Object.hasOwn(entry, 'entityId')) { if (required) add('SCHEMA_INVALID', entry.id, `${path}/entityId`, 'presentation binding requires entityId'); return; }
        if (!union.entityIds.has(entry.entityId)) add('REFERENCE_UNKNOWN', entry.id, `${path}/entityId`, `unknown entity ${String(entry.entityId)}`);
      };
      const eachBinding = (kind, callback) => {
        if (!Object.hasOwn(odoo, kind)) return;
        if (!array(odoo[kind], `/presentation/odoo/${kind}`, space.id, `presentation.${kind}`)) return;
        odoo[kind].forEach((entry, index) => callback(entry, `/presentation/odoo/${kind}/${index}`));
      };
      eachBinding('menus', (menu, path) => {
        if (!closed(menu, path, menu?.id, ['id', 'ref'], ['entityId', 'roles', 'actionRef'])) return;
        if (!bindingId(menu, path)) return;
        bindingRef('menus', menu);
        bindingEntity(menu, path, false);
        bindingRoles(menu, path);
        if (Object.hasOwn(menu, 'actionRef') && (typeof menu.actionRef !== 'string' || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(menu.actionRef))) add('SCHEMA_INVALID', menu.id, `${path}/actionRef`, 'menu actionRef must be an Odoo xmlid');
      });
      eachBinding('actions', (action, path) => {
        if (!closed(action, path, action?.id, ['id', 'ref', 'entityId'], ['variant', 'mode', 'roles', 'queryId'])) return;
        if (!bindingId(action, path)) return;
        bindingRef('actions', action);
        bindingEntity(action, path);
        bindingRoles(action, path);
        if (Object.hasOwn(action, 'variant') && (typeof action.variant !== 'string' || !action.variant.length || action.variant.length > 40)) add('SCHEMA_INVALID', action.id, `${path}/variant`, 'action variant must be a 1..40 chars business label');
        if (Object.hasOwn(action, 'queryId') && !union.queryIds.has(action.queryId)) add('REFERENCE_UNKNOWN', action.id, `${path}/queryId`, `unknown query ${String(action.queryId)}`);
      });
      eachBinding('views', (view, path) => {
        if (!closed(view, path, view?.id, ['id', 'ref', 'entityId', 'type', 'primary'])) return;
        if (!bindingId(view, path)) return;
        bindingRef('views', view);
        bindingEntity(view, path);
        str(view.type, `${path}/type`, view.id, 'view type', {values: ['list', 'form']});
        boolean(view.primary, `${path}/primary`, view.id, 'view primary');
        if (view.primary !== true) add('SCHEMA_INVALID', view.id, `${path}/primary`, 'only primary views may be bound');
      });
      eachBinding('reports', (report, path) => {
        if (!closed(report, path, report?.id, ['id', 'ref', 'entityId', 'format'], ['roles'])) return;
        if (!bindingId(report, path)) return;
        bindingRef('reports', report);
        bindingEntity(report, path);
        bindingRoles(report, path);
        str(report.format, `${path}/format`, report.id, 'report format', {values: ['pdf', 'html', 'text']});
      });
    }
  }

  if (Object.hasOwn(space, 'proposedAssignment')) {
    const proposal = space.proposedAssignment;
    const path = '/proposedAssignment';
    if (closed(proposal, path, space.id, ['values', 'basis'])) {
      const {values, basis} = proposal;
      if (!isPlainObject(values) || !isPlainObject(basis)) {
        add('SCHEMA_INVALID', space.id, path, 'Proposed assignment needs values and source bases');
      } else {
        for (const id of new Set([...Object.keys(values), ...Object.keys(basis)])) {
          const hole = holeMap.get(id);
          if (!hole || !Object.hasOwn(values, id) || !(domainValues.get(id) ?? []).some(value => canonicalHash(value) === canonicalHash(values[id]))) {
            add('REFERENCE_UNKNOWN', id, `${path}/values/${id}`, 'Proposed value must be in the hole domain');
          }
          const item = basis[id];
          const itemPath = `${path}/basis/${id}`;
          if (!closed(item, itemPath, id, ['kind', 'sourceRefs', 'rationale'], ['quote'])) continue;
          str(item.kind, `${itemPath}/kind`, id, 'proposal basis kind', {values: ['explicit_source', 'model_assumption']});
          str(item.rationale, `${itemPath}/rationale`, id, 'proposal rationale');
          if (!array(item.sourceRefs, `${itemPath}/sourceRefs`, id, 'proposal sources', {minItems: 1}) || item.sourceRefs.some(ref => !sourceIds.has(ref))) {
            add('REFERENCE_UNKNOWN', id, `${itemPath}/sourceRefs`, 'Proposal sources must exist');
          }
          if (item.kind === 'explicit_source' && (typeof item.quote !== 'string' || !item.quote.trim() ||
              !arrayOf(space.sources).some(source => source.kind === 'user_stated' && arrayOf(item.sourceRefs).includes(source.id) && source.text?.includes(item.quote)))) {
            add('SCHEMA_INVALID', id, `${itemPath}/quote`, 'Proposal quote must match its user source');
          }
        }
      }
    }
  }

  // ---- sourceLedger（P0-1 可选；LLM 草稿安装必须有） ------------------------
  if (Object.hasOwn(space, 'sourceLedger')) {
    const ledger = space.sourceLedger;
    if (!isPlainObject(ledger)) {
      add('SCHEMA_INVALID', space.id, '/sourceLedger', 'sourceLedger must be an object');
    } else if (closed(ledger, '/sourceLedger', '', ['schema', 'inputTextHash', 'clauses', 'obligations', 'coverage', 'coverageHash'])) {
      const isHex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
      str(ledger.schema, '/sourceLedger/schema', '', 'sourceLedger.schema', {values: ['aisep-rdl-source-ledger/1']});
      if (!isHex(ledger.inputTextHash)) add('SCHEMA_INVALID', '', '/sourceLedger/inputTextHash', 'inputTextHash must be a lowercase SHA-256 digest');
      if (!isHex(ledger.coverageHash)) add('SCHEMA_INVALID', '', '/sourceLedger/coverageHash', 'coverageHash must be a lowercase SHA-256 digest');
      const ledgerClauses = new Map();
      const ledgerObligations = new Map();
      if (array(ledger.clauses, '/sourceLedger/clauses', '', 'sourceLedger.clauses', {minItems: 1})) {
        ledger.clauses.forEach((clause, index) => {
          const path = `/sourceLedger/clauses/${index}`;
          if (!closed(clause, path, clause?.id, ['id', 'text', 'start', 'end', 'sourceIds', 'obligationIds'])) return;
          safeId(clause.id, `${path}/id`, clause.id, 'source ledger clause id');
          str(clause.text, `${path}/text`, clause.id, 'source ledger clause text', {minLength: typeof clause.text==='string'&&/^[\p{L}\p{N}]$/u.test(clause.text)?1:2});
          integer(clause.start, `${path}/start`, clause.id, 'clause start', {min: 0});
          integer(clause.end, `${path}/end`, clause.id, 'clause end', {min: 0});
          if (Number.isSafeInteger(clause.start) && Number.isSafeInteger(clause.end)) {
            if (clause.end < clause.start) add('SCHEMA_INVALID', clause.id, `${path}/end`, 'clause end must not precede start');
            else if (clause.end - clause.start !== String(clause.text ?? '').length) add('SCHEMA_INVALID', clause.id, `${path}/end`, 'clause end-start must equal the UTF-16 length of clause text');
          }
          if (array(clause.sourceIds, `${path}/sourceIds`, clause.id, 'clause sourceIds')) {
            for (const sourceId of arrayOf(clause.sourceIds)) {
              if (typeof sourceId !== 'string' || !sourceIds.has(sourceId)) add('REFERENCE_UNKNOWN', clause.id, `${path}/sourceIds`, `clause references unknown source ${String(sourceId)}`);
            }
          }
          if (array(clause.obligationIds, `${path}/obligationIds`, clause.id, 'clause obligationIds', {minItems: 1})) {
            for (const obligationId of arrayOf(clause.obligationIds)) {
              if (typeof obligationId !== 'string' || !obligationId.length) add('SCHEMA_INVALID', clause.id, `${path}/obligationIds`, 'clause obligation ids must be non-empty strings');
            }
          }
          if (ledgerClauses.has(clause.id)) add('DUPLICATE_ID', clause.id, `${path}/id`, `Duplicate source ledger clause ${clause.id}`);
          ledgerClauses.set(clause.id, clause);
        });
      }
      if (array(ledger.obligations, '/sourceLedger/obligations', '', 'sourceLedger.obligations', {minItems: 1})) {
        ledger.obligations.forEach((obligation, index) => {
          const path = `/sourceLedger/obligations/${index}`;
          if (!closed(obligation, path, obligation?.id, ['id', 'clauseId', 'kind', 'text', 'targetStageId', 'basis', 'status', 'reviewedAt', 'reviewer', 'note'], ['objectRefs'])) return;
          safeId(obligation.id, `${path}/id`, obligation.id, 'source obligation id');
          if (typeof obligation.clauseId !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/clauseId`, 'source obligation clauseId must be a string');
          str(obligation.kind, `${path}/kind`, obligation.id, 'source obligation kind', {values: SOURCE_CLAUSE_KINDS});
          if (str(obligation.text, `${path}/text`, obligation.id, 'source obligation text')) {
            if ([...obligation.text].length > MAX_CLAUSE_INTERPRETATION_LENGTH) add('SCHEMA_INVALID', obligation.id, `${path}/text`, `source obligation text must not exceed ${MAX_CLAUSE_INTERPRETATION_LENGTH} characters`);
          }
          if (typeof obligation.targetStageId !== 'string' || !stageIds.has(obligation.targetStageId)) add('REFERENCE_UNKNOWN', obligation.id, `${path}/targetStageId`, `source obligation references unknown stage ${String(obligation.targetStageId)}`);
          if (array(obligation.basis, `${path}/basis`, obligation.id, 'source obligation basis')) {
            for (const sourceId of arrayOf(obligation.basis)) {
              if (typeof sourceId !== 'string' || !sourceIds.has(sourceId)) add('REFERENCE_UNKNOWN', obligation.id, `${path}/basis`, `source obligation basis references unknown source ${String(sourceId)}`);
            }
          }
          if (Object.hasOwn(obligation, 'objectRefs') && array(obligation.objectRefs, `${path}/objectRefs`, obligation.id, 'source obligation object references', {minItems: 1, maxItems: 16})) {
            obligation.objectRefs.forEach((id, refIndex) => safeId(id, `${path}/objectRefs/${refIndex}`, obligation.id, 'source obligation object reference'));
          }
          str(obligation.status, `${path}/status`, obligation.id, 'source obligation status', {values: ['pending_review', 'confirmed', 'deferred']});
          if (obligation.reviewedAt !== null && typeof obligation.reviewedAt !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/reviewedAt`, 'reviewedAt must be null or an ISO timestamp string');
          if (obligation.reviewer !== null && typeof obligation.reviewer !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/reviewer`, 'reviewer must be null or a string');
          if (typeof obligation.note !== 'string') add('SCHEMA_INVALID', obligation.id, `${path}/note`, 'note must be a string');
          if (ledgerObligations.has(obligation.id)) add('DUPLICATE_ID', obligation.id, `${path}/id`, `Duplicate source obligation ${obligation.id}`);
          ledgerObligations.set(obligation.id, obligation);
        });
      }
      // 引用一致性：clause.obligationIds ↔ obligation.clauseId。
      for (const [clauseId, clause] of ledgerClauses) {
        for (const obligationId of arrayOf(clause.obligationIds)) {
          const obligation = ledgerObligations.get(obligationId);
          if (!obligation) {
            add('REFERENCE_UNKNOWN', clauseId, '/sourceLedger/clauses', `clause ${clauseId} references unknown source obligation ${obligationId}`);
            continue;
          }
          if (obligation.clauseId !== clauseId) add('SCHEMA_INVALID', obligationId, '/sourceLedger/obligations', `source obligation ${obligationId} is listed by ${clauseId} but declares clauseId ${String(obligation.clauseId)}`);
        }
      }
      for (const [obligationId, obligation] of ledgerObligations) {
        if (!ledgerClauses.has(obligation.clauseId)) {
          add('REFERENCE_UNKNOWN', obligationId, '/sourceLedger/obligations', `source obligation ${obligationId} references unknown clause ${String(obligation.clauseId)}`);
          continue;
        }
        if (!arrayOf(ledgerClauses.get(obligation.clauseId).obligationIds).includes(obligationId)) {
          add('SCHEMA_INVALID', obligationId, '/sourceLedger/obligations', `source obligation ${obligationId} is not listed by its clause's obligationIds`);
        }
      }
      if (closed(ledger.coverage, '/sourceLedger/coverage', '', ['totalClauses', 'coveredClauses', 'uncoveredClauseIds'])) {
        const coverage = ledger.coverage;
        integer(coverage.totalClauses, '/sourceLedger/coverage/totalClauses', '', 'coverage totalClauses', {min: 0});
        integer(coverage.coveredClauses, '/sourceLedger/coverage/coveredClauses', '', 'coverage coveredClauses', {min: 0});
        if (array(coverage.uncoveredClauseIds, '/sourceLedger/coverage/uncoveredClauseIds', '', 'coverage uncoveredClauseIds')) {
          for (const clauseId of arrayOf(coverage.uncoveredClauseIds)) {
            if (typeof clauseId !== 'string' || !ledgerClauses.has(clauseId)) add('REFERENCE_UNKNOWN', '', '/sourceLedger/coverage/uncoveredClauseIds', `coverage references unknown clause ${String(clauseId)}`);
          }
        }
        const expectedUncovered = [...ledgerClauses.values()].filter(clause => arrayOf(clause.sourceIds).length === 0).map(clause => clause.id);
        const expectedCovered = ledgerClauses.size - expectedUncovered.length;
        if (Number.isSafeInteger(coverage.totalClauses) && coverage.totalClauses !== ledgerClauses.size) add('SCHEMA_INVALID', '', '/sourceLedger/coverage/totalClauses', 'coverage.totalClauses must equal the number of ledger clauses');
        if (Number.isSafeInteger(coverage.coveredClauses) && coverage.coveredClauses !== expectedCovered) add('SCHEMA_INVALID', '', '/sourceLedger/coverage/coveredClauses', 'coverage.coveredClauses must be recomputed from clause.sourceIds');
        if (Array.isArray(coverage.uncoveredClauseIds) && JSON.stringify(coverage.uncoveredClauseIds) !== JSON.stringify(expectedUncovered)) add('SCHEMA_INVALID', '', '/sourceLedger/coverage/uncoveredClauseIds', 'coverage.uncoveredClauseIds must be recomputed from clause.sourceIds');
      }
    }
  }

  // ---- decisions -----------------------------------------------------------
  const decisionIds = new Set();
  if (array(space.decisions, '/decisions', space.id, 'decisions', {maxItems: 4096})) {
    space.decisions.forEach((decision, index) => {
      const path = `/decisions/${index}`;
      if (!closed(decision, path, decision?.id, ['id', 'op', 'authority', 'basisSourceIds', 'note', 'atRevision', 'recordedAt'], ['holeId', 'value', 'targetStageId', 'retractedDecisionId', 'origin'])) return;
      if (Object.hasOwn(decision, 'origin')) str(decision.origin, `${path}/origin`, decision.id, 'decision origin', {values:['ai-decided','user-stated']});
      safeId(decision.id, `${path}/id`, decision.id, 'decision id');
      str(decision.op, `${path}/op`, decision.id, 'decision op', {values: ['confirm', 'defer', 'retract', 'replace', 'scopeChange']});
      if (decision.op !== 'scopeChange' && typeof decision.holeId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/holeId`, 'decision holeId is required');
      if (Object.hasOwn(decision, 'holeId') && typeof decision.holeId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/holeId`, 'decision holeId must be a string');
      if (['confirm', 'replace'].includes(decision.op) && !Object.hasOwn(decision, 'value')) add('SCHEMA_INVALID', decision.id, `${path}/value`, `${decision.op} decisions require value`);
      if (decision.op === 'defer' && typeof decision.targetStageId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/targetStageId`, 'defer decisions require targetStageId');
      if (decision.op === 'retract' && typeof decision.retractedDecisionId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/retractedDecisionId`, 'retract decisions require retractedDecisionId');
      for (const key of ['value', 'targetStageId', 'retractedDecisionId']) {
        if (Object.hasOwn(decision, key) && typeof decision[key] !== 'string' && typeof decision[key] !== 'boolean' && !Number.isSafeInteger(decision[key])) {
          add('SCHEMA_INVALID', decision.id, `${path}/${key}`, `${key} must be a JSON scalar`);
        }
      }
      if (closed(decision.authority, `${path}/authority`, decision.id, ['source', 'role', 'scopeId'])) {
        str(decision.authority.source, `${path}/authority/source`, decision.id, 'authority source');
        str(decision.authority.role, `${path}/authority/role`, decision.id, 'authority role');
        if (typeof decision.authority.scopeId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/authority/scopeId`, 'authority scopeId must be a string');
      }
      if (array(decision.basisSourceIds, `${path}/basisSourceIds`, decision.id, 'decision basisSourceIds')) {
        for (const sourceId of arrayOf(decision.basisSourceIds)) if (typeof sourceId !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/basisSourceIds`, 'basis source ids must be strings');
      }
      if (typeof decision.note !== 'string') add('SCHEMA_INVALID', decision.id, `${path}/note`, 'decision note must be a string');
      integer(decision.atRevision, `${path}/atRevision`, decision.id, 'decision atRevision', {min: 0});
      str(decision.recordedAt, `${path}/recordedAt`, decision.id, 'decision recordedAt');
      if (decisionIds.has(decision.id)) add('DUPLICATE_ID', decision.id, `${path}/id`, `Duplicate decision ${decision.id}`);
      decisionIds.add(decision.id);
    });
  }
  for (const collection of ['evidence', 'artifacts', 'events']) {
    if (!array(space[collection], `/${collection}`, space.id, collection)) continue;
    const seen = new Set();
    space[collection].forEach((entry, index) => {
      const path = `/${collection}/${index}`;
      if (!isPlainObject(entry)) { add('SCHEMA_INVALID', '', path, `${collection} entries must be plain objects`); return; }
      if (typeof entry.id !== 'string' || !entry.id.length) { add('SCHEMA_INVALID', '', `${path}/id`, `${collection} entries require an id`); return; }
      if (seen.has(entry.id)) add('DUPLICATE_ID', entry.id, `${path}/id`, `Duplicate ${collection} id ${entry.id}`);
      seen.add(entry.id);
      if (collection !== 'events' && typeof entry.schema !== 'string') add('SCHEMA_INVALID', entry.id, `${path}/schema`, `${collection} entries require a schema string`);
    });
  }

  // ---- 完整性：唯一性 / 引用 / 域一致性 ------------------------------------
  const claimIds = [];
  const claim = (id, path, kind) => claimIds.push({id, path, kind});
  sources.forEach((source, index) => claim(source.id, `/sources/${index}/id`, 'source'));
  fragments.forEach((fragment, index) => claim(fragment.id, `/fragments/${index}/id`, 'fragment'));
  holes.forEach((hole, index) => {
    claim(hole.id, `/holes/${index}/id`, 'hole');
    for (const alternative of arrayOf(hole.alternatives)) claim(alternative.id, `/holes/${index}/alternatives`, 'alternative');
  });
  space.observers?.forEach?.((observer, index) => claim(observer.id, `/observers/${index}/id`, 'observer'));
  space.trajectories?.forEach?.((trajectory, index) => claim(trajectory.id, `/trajectories/${index}/id`, 'trajectory'));
  space.stageContracts?.forEach?.((contract, index) => claim(contract.id, `/stageContracts/${index}/id`, 'stage'));
  arrayOf(space.universe?.productions).forEach((production, index) => claim(production.id, `/universe/productions/${index}/id`, 'production'));
  arrayOf(space.constraints).forEach((constraint, index) => claim(constraint.id, `/constraints/${index}/id`, 'constraint'));
  const claimed = new Map();
  for (const {id, path, kind} of claimIds) {
    if (typeof id !== 'string') continue;
    if (claimed.has(id)) add('DUPLICATE_ID', id, path, `Space identity ${id} is used by both ${claimed.get(id)} and ${kind}`);
    else claimed.set(id, kind);
  }
  // 能力 / 政策事实 / 模块 / 义务 ID 全局唯一。
  const capabilityIds = new Set();
  const policyFactNames = new Set();
  const capabilityCollect = (list, path) => arrayOf(list).forEach((capability, index) => {
    if (!isPlainObject(capability) || typeof capability.id !== 'string') return;
    if (capabilityIds.has(capability.id)) add('DUPLICATE_ID', capability.id, `${path}/${index}/id`, `Duplicate capability ${capability.id}`);
    capabilityIds.add(capability.id);
  });
  capabilityCollect(baseCapabilities, '/base/capabilities');
  fragments.forEach((fragment, index) => capabilityCollect(fragment.capabilities, `/fragments/${index}/capabilities`));
  holes.forEach((hole, index) => {
    for (const branch of ['true', 'false']) capabilityCollect(hole.facts?.[branch]?.capabilities, `/holes/${index}/facts/${branch}/capabilities`);
  });
  const policyCollect = (list, path) => arrayOf(list).forEach((fact, index) => {
    if (!isPlainObject(fact) || typeof fact.name !== 'string') return;
    if (policyFactNames.has(fact.name)) add('DUPLICATE_ID', fact.name, `${path}/${index}/name`, `Duplicate policy fact name ${fact.name}`);
    policyFactNames.add(fact.name);
  });
  policyCollect(basePolicyFacts, '/base/policyFacts');
  fragments.forEach((fragment, index) => policyCollect(fragment.policyFacts, `/fragments/${index}/policyFacts`));
  holes.forEach((hole, index) => {
    for (const branch of ['true', 'false']) policyCollect(hole.facts?.[branch]?.policyFacts, `/holes/${index}/facts/${branch}/policyFacts`);
  });
  const sourceRef = (id, path, objectId, label) => { if (typeof id === 'string' && !sourceIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown source ${id}`); };
  const stageRef = (id, path, objectId, label) => { if (typeof id === 'string' && !stageIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown stage ${id}`); };
  const observerRef = (id, path, objectId, label) => { if (typeof id === 'string' && !observerIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown observer ${id}`); };
  const capabilityRef = (id, path, objectId, label) => { if (typeof id === 'string' && !capabilityIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown capability ${id}`); };
  const obligationRef = (id, path, objectId, label) => { if (typeof id === 'string' && !obligationIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown obligation ${id}`); };
  const modelObjectRef = (id, path, objectId, label) => { if (typeof id === 'string' && !union.modelObjectIds.has(id)) add('REFERENCE_UNKNOWN', objectId, path, `${label} references unknown model object ${id}`); };

  if (isPlainObject(space.scope)) {
    arrayOf(space.scope.sourceIds).forEach((id, index) => sourceRef(id, `/scope/sourceIds/${index}`, space.id, 'scope'));
    arrayOf(space.scope.deliveryCapabilityIds).forEach((id, index) => capabilityRef(id, `/scope/deliveryCapabilityIds/${index}`, space.id, 'scope'));
    arrayOf(space.scope.environmentSourceIds).forEach((id, index) => sourceRef(id, `/scope/environmentSourceIds/${index}`, space.id, 'scope'));
  }
  arrayOf(space.universe?.productions).forEach((production, index) => {
    const path = `/universe/productions/${index}`;
    const fragment = fragmentMap.get(production.fragmentId);
    if (!fragment) { add('REFERENCE_UNKNOWN', production.id, `${path}/fragmentId`, `Unknown fragment ${String(production.fragmentId)}`); return; }
    if (production.nonterminal !== fragment.fragment.nonterminal) add('SCHEMA_INVALID', production.id, `${path}/nonterminal`, 'Production nonterminal must match its fragment nonterminal');
    if (fragment.fragment.productionId !== production.id) add('SCHEMA_INVALID', production.id, `${path}/id`, `Fragment ${fragment.fragment.id} declares production ${fragment.fragment.productionId}`);
  });
  fragments.forEach((fragment, index) => {
    const path = `/fragments/${index}`;

    arrayOf(fragment.introducedObjectIds).forEach((id, objectIndex) => modelObjectRef(id, `${path}/introducedObjectIds/${objectIndex}`, fragment.id, 'fragment'));
    arrayOf(fragment.capabilities).forEach((capability, capIndex) => arrayOf(capability.basis).forEach((id, basisIndex) => sourceRef(id, `${path}/capabilities/${capIndex}/basis/${basisIndex}`, capability.id, 'capability')));
    arrayOf(fragment.policyFacts).forEach((fact, factIndex) => {
      if (Object.hasOwn(fact, 'sourceId')) sourceRef(fact.sourceId, `${path}/policyFacts/${factIndex}/sourceId`, fact.name, 'policy fact');
      arrayOf(fact.basis).forEach((id, basisIndex) => sourceRef(id, `${path}/policyFacts/${factIndex}/basis/${basisIndex}`, fact.name, 'policy fact'));
    });
  });
  arrayOf(space.base?.capabilities).forEach((capability, index) => {
    if (typeof capability.targetId === 'string' && !union.entityIds.has(capability.targetId)) add('REFERENCE_UNKNOWN', capability.id, `/base/capabilities/${index}/targetId`, `Unknown target entity ${capability.targetId}`);
    arrayOf(capability.basis).forEach((id, basisIndex) => sourceRef(id, `/base/capabilities/${index}/basis/${basisIndex}`, capability.id, 'capability'));
  });
  arrayOf(space.base?.policyFacts).forEach((fact, index) => {
    if (Object.hasOwn(fact, 'sourceId')) sourceRef(fact.sourceId, `/base/policyFacts/${index}/sourceId`, fact.name, 'policy fact');
    arrayOf(fact.basis).forEach((id, basisIndex) => sourceRef(id, `/base/policyFacts/${index}/basis/${basisIndex}`, fact.name, 'policy fact'));
  });
  // base.model 引用：实体字段/动作实体/角色/效果目标/约束实体。
  const model = isPlainObject(space.base?.model) ? space.base.model : {};
  const simpleModelSources = (owner, path) => {
    for (const key of ['goals', 'terms', 'qualities', 'questions', 'acceptance', 'scenarios']) {
      arrayOf(owner?.[key]).forEach((item, index) => arrayOf(item?.sourceRefs).forEach((id, sourceIndex) =>
        sourceRef(id, `${path}/${key}/${index}/sourceRefs/${sourceIndex}`, item.id, key)));
    }
  };
  simpleModelSources(model, '/base/model');
  arrayOf(model.entities).forEach((entity, index) => {
    if (!isPlainObject(entity)) return;
    arrayOf(entity.sourceRefs).forEach((id, sourceIndex) => sourceRef(id, `/base/model/entities/${index}/sourceRefs/${sourceIndex}`, entity.id, 'entity'));
    arrayOf(entity.fields).forEach((field, fieldIndex) => arrayOf(field.sourceRefs).forEach((id, sourceIndex) => sourceRef(id, `/base/model/entities/${index}/fields/${fieldIndex}/sourceRefs/${sourceIndex}`, field.id, 'field')));
  });
  arrayOf(model.actions).forEach((action, index) => {
    if (!isPlainObject(action)) return;
    if (!union.entityIds.has(action.entityId)) add('REFERENCE_UNKNOWN', action.id, `/base/model/actions/${index}/entityId`, `Unknown action entity ${String(action.entityId)}`);
    arrayOf(action.sourceRefs).forEach((id, sourceIndex) => sourceRef(id, `/base/model/actions/${index}/sourceRefs/${sourceIndex}`, action.id, 'action'));
    arrayOf(action.allowedRoles).forEach((roleId, roleIndex) => {
      if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', action.id, `/base/model/actions/${index}/allowedRoles/${roleIndex}`, `Unknown action role ${roleId}`);
    });
    arrayOf(action.effects).forEach((effect, effectIndex) => {
      if (typeof effect.fieldId === 'string' && !union.fieldIds.has(effect.fieldId)) add('REFERENCE_UNKNOWN', action.id, `/base/model/actions/${index}/effects/${effectIndex}/fieldId`, `Unknown effect target field ${effect.fieldId}`);
    });
  });
  arrayOf(model.constraints).forEach((constraint, index) => {
    if (!isPlainObject(constraint)) return;
    if (!union.entityIds.has(constraint.entityId)) add('REFERENCE_UNKNOWN', constraint.id, `/base/model/constraints/${index}/entityId`, `Unknown constraint entity ${String(constraint.entityId)}`);
    arrayOf(constraint.sourceRefs).forEach((id, sourceIndex) => sourceRef(id, `/base/model/constraints/${index}/sourceRefs/${sourceIndex}`, constraint.id, 'constraint'));
  });
  arrayOf(model.roles).forEach((role, index) => arrayOf(role.sourceRefs).forEach((id, sourceIndex) => sourceRef(id, `/base/model/roles/${index}/sourceRefs/${sourceIndex}`, role.id, 'role')));
  // fragments：覆盖动作必须是 base 动作（§5.1 未知对象报错）。
  fragments.forEach((fragment, index) => {
    simpleModelSources(fragment.model, `/fragments/${index}/model`);
    arrayOf(fragment.model.actions).forEach((action, actionIndex) => {
      if (isPlainObject(action)) {
        if (!baseActionIds.has(action.id)) {
          // P0-2：新的 overlay action 必须完整（entityId/inputFields/effects 已由结构校验要求）。
          if (typeof action.entityId !== 'string' || !union.entityIds.has(action.entityId)) add('REFERENCE_UNKNOWN', action.id, `/fragments/${index}/model/actions/${actionIndex}/entityId`, `New overlay action ${action.id} references unknown entity ${String(action.entityId)}`);
          if (!arrayOf(action.effects).length) add('SCHEMA_INVALID', action.id, `/fragments/${index}/model/actions/${actionIndex}/effects`, `New overlay action ${action.id} requires at least one effect`);
        }
        arrayOf(action.allowedRoles).forEach((roleId) => { if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', action.id, `/fragments/${index}/model/actions/${actionIndex}/allowedRoles`, `Unknown overlay action role ${roleId}`); });
        arrayOf(action.effects).forEach((effect) => { if (typeof effect.fieldId === 'string' && !union.fieldIds.has(effect.fieldId)) add('REFERENCE_UNKNOWN', action.id, `/fragments/${index}/model/actions/${actionIndex}/effects`, `Unknown overlay effect field ${effect.fieldId}`); });
        arrayOf(action.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/actions/${actionIndex}/sourceRefs`, action.id, 'action'));
      }
    });
    arrayOf(fragment.model.roles).forEach((role) => arrayOf(role.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/roles`, role.id, 'role')));
    arrayOf(fragment.model.entities).forEach((entity) => {
      if (!isPlainObject(entity)) return;
      arrayOf(entity.fields).forEach((field) => arrayOf(field.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/entities/${entity.id}/fields`, field.id, 'field')));
      arrayOf(entity.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/entities/${entity.id}/sourceRefs`, entity.id, 'entity'));
      if (!baseEntityIndex.has(entity.id)) {
        if (typeof entity.name !== 'string' || !Object.hasOwn(entity, 'fields')) add('SCHEMA_INVALID', entity.id, `/fragments/${index}/model/entities`, 'A new overlay entity requires name and fields');
      }
    });
    arrayOf(fragment.model.constraints).forEach((constraint, constraintIndex) => {
      if (!isPlainObject(constraint)) return;
      arrayOf(constraint.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/constraints/${constraintIndex}/sourceRefs`, constraint.id, 'constraint'));
    });
    arrayOf(fragment.model.queries).forEach((query, queryIndex) => {
      if (!isPlainObject(query)) return;
      arrayOf(query.sourceRefs).forEach((id) => sourceRef(id, `/fragments/${index}/model/queries/${queryIndex}/sourceRefs`, query.id, 'query'));
      arrayOf(query.allowedRoles).forEach((roleId) => { if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', query.id, `/fragments/${index}/model/queries/${queryIndex}/allowedRoles`, `Unknown query role ${roleId}`); });
    });
  });
  arrayOf(model.queries).forEach((query, index) => {
    if (!isPlainObject(query)) return;
    arrayOf(query.sourceRefs).forEach((id) => sourceRef(id, `/base/model/queries/${index}/sourceRefs`, query.id, 'query'));
    arrayOf(query.allowedRoles).forEach((roleId) => { if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', query.id, `/base/model/queries/${index}/allowedRoles`, `Unknown query role ${roleId}`); });
  });

  // 洞：域一致性、activeWhen 顺序/取值、引用。
  holes.forEach((hole, index) => {
    const path = `/holes/${index}`;
    arrayOf(hole.basis).forEach((id, basisIndex) => sourceRef(id, `${path}/basis/${basisIndex}`, hole.id, 'hole'));
    arrayOf(hole.affects).forEach((id, affectIndex) => observerRef(id, `${path}/affects/${affectIndex}`, hole.id, 'hole'));
    stageRef(hole.targetStageId, `${path}/targetStageId`, hole.id, 'hole');
    if (typeof hole.deferredToStageId === 'string') stageRef(hole.deferredToStageId, `${path}/deferredToStageId`, hole.id, 'hole');
    if (hole.kind === 'fragment' && isPlainObject(hole)) {
      arrayOf(hole.alternatives).forEach((alternative, alternativeIndex) => {
        const alternativePath = `${path}/alternatives/${alternativeIndex}`;
        const fragmentEntry = fragmentMap.get(alternative.fragmentId);
        if (!fragmentEntry) { add('REFERENCE_UNKNOWN', alternative.id, `${alternativePath}/fragmentId`, `Unknown fragment ${String(alternative.fragmentId)}`); return; }
        if (fragmentEntry.fragment.nonterminal !== hole.nonterminal) add('SCHEMA_INVALID', alternative.id, `${alternativePath}/fragmentId`, `Alternative fragment nonterminal must be ${String(hole.nonterminal)}`);
        const production = productionByFragment.get(alternative.fragmentId);
        if (!production) add('REFERENCE_UNKNOWN', alternative.id, `${alternativePath}/fragmentId`, `Fragment ${alternative.fragmentId} has no declared production`);
        else if (production.nonterminal !== hole.nonterminal) add('SCHEMA_INVALID', alternative.id, `${alternativePath}/fragmentId`, `Production nonterminal must be ${String(hole.nonterminal)}`);
      });
    }
    if (hole.kind === 'value' && isPlainObject(hole)) {
      arrayOf(hole.domain).forEach((entry, entryIndex) => {
        if (!isPlainObject(entry) || !Object.hasOwn(entry, 'fragmentId')) return;
        if (!fragmentMap.has(entry.fragmentId)) add('REFERENCE_UNKNOWN', hole.id, `${path}/domain/${entryIndex}/fragmentId`, `Unknown domain fragment ${String(entry.fragmentId)}`);
      });
    }
    if (isPlainObject(hole.activeWhen)) {
      const referentIndex = holeIndexById.get(hole.activeWhen.holeId);
      if (referentIndex === undefined) add('REFERENCE_UNKNOWN', hole.id, `${path}/activeWhen/holeId`, `activeWhen references unknown hole ${String(hole.activeWhen.holeId)}`);
      else if (referentIndex >= index) add('SCHEMA_INVALID', hole.id, `${path}/activeWhen/holeId`, 'activeWhen must reference an earlier declared hole');
      else if (Object.hasOwn(hole.activeWhen, 'equals')) {
        const values = domainValues.get(hole.activeWhen.holeId) ?? [];
        if (!values.some(value => JSON.stringify(value) === JSON.stringify(hole.activeWhen.equals))) add('SCHEMA_INVALID', hole.id, `${path}/activeWhen/equals`, 'activeWhen.equals must be one of the referenced hole domain values');
      }
    }
  });
  // 片段引用次数：必须恰好一次（结构洞备选或取值洞域）。
  const referenceCount = new Map();
  holes.forEach(hole => {
    if (hole.kind === 'fragment') for (const alternative of arrayOf(hole.alternatives)) {
      const fragmentId = alternative.fragmentId;
      referenceCount.set(fragmentId, (referenceCount.get(fragmentId) ?? 0) + 1);
    }
    if (hole.kind === 'value') for (const entry of arrayOf(hole.domain)) if (Object.hasOwn(entry, 'fragmentId')) referenceCount.set(entry.fragmentId, (referenceCount.get(entry.fragmentId) ?? 0) + 1);
  });
  for (const [fragmentId, count] of referenceCount) {
    if (count > 1) add('DUPLICATE_ID', fragmentId, '/fragments', `Fragment ${fragmentId} is referenced ${count} times`);
  }
  // 只有结构洞引用的 fragment 才需要 universe 产生式（取值洞的 overlay 片段是作者标注的行内产生式）。
  const structureFragments = new Set();
  holes.forEach(hole => {
    if (hole.kind === 'fragment') for (const alternative of arrayOf(hole.alternatives)) structureFragments.add(alternative.fragmentId);
  });
  fragments.forEach((fragment, index) => {
    if (structureFragments.has(fragment.id) && !productionIds.has(fragment.productionId)) add('REFERENCE_UNKNOWN', fragment.id, `/fragments/${index}/productionId`, `Unknown production ${fragment.productionId}`);
  });
  for (const fragmentId of fragmentMap.keys()) {
    if (!referenceCount.has(fragmentId)) add('REFERENCE_UNKNOWN', fragmentId, '/fragments', `Fragment ${fragmentId} is not referenced by any hole`);
  }

  // space 级 constraints 引用
  arrayOf(space.constraints).forEach((constraint, index) => {
    if (!isPlainObject(constraint)) return;
    arrayOf(constraint.basis).forEach((id, basisIndex) => sourceRef(id, `/constraints/${index}/basis/${basisIndex}`, constraint.id, 'constraint'));
    arrayOf(constraint.requiresCapabilityIds).forEach((id, capabilityIndex) => capabilityRef(id, `/constraints/${index}/requiresCapabilityIds/${capabilityIndex}`, constraint.id, 'constraint'));
  });

  // 模块实例：绑定、前提、产物引用。
  moduleInstances.forEach(({instance, path}) => {
    if (!isPlainObject(instance)) return;
    const bindingNames = new Set(Object.keys(instance.bindings ?? {}));
    Object.entries(instance.bindings ?? {}).forEach(([name, value]) => {
      if (typeof value !== 'string' || !value.length) add('SCHEMA_INVALID', instance.id, `${path}/bindings/${escapePointer(name)}`, 'module binding values must be non-empty strings');
    });
    arrayOf(instance.sourceRefs).forEach((id, index) => sourceRef(id, `${path}/sourceRefs/${index}`, instance.id, 'module'));
    arrayOf(instance.requires).forEach((requirement, index) => {
      const requirementPath = `${path}/requires/${index}`;
      if (!isPlainObject(requirement) || !['capability', 'policy', 'fact'].includes(requirement.kind)) {
        add('SCHEMA_INVALID', instance.id, requirementPath, 'module requirement kind must be capability | policy | fact'); return;
      }
      if (requirement.kind === 'capability') {
        if (typeof requirement.capabilityKind !== 'string' || !requirement.capabilityKind.length) add('SCHEMA_INVALID', instance.id, `${requirementPath}/capabilityKind`, 'capability requirement requires capabilityKind');
        for (const key of ['factBinding', 'audienceBinding', 'targetBinding']) {
          if (Object.hasOwn(requirement, key) && !bindingNames.has(requirement[key])) add('REFERENCE_UNKNOWN', instance.id, `${requirementPath}/${key}`, `Unknown module binding ${String(requirement[key])}`);
        }
      } else {
        if (typeof requirement.name !== 'string' || !requirement.name.length) add('SCHEMA_INVALID', instance.id, `${requirementPath}/name`, 'policy/fact requirement requires name');
        if (typeof requirement.value !== 'boolean') add('SCHEMA_INVALID', instance.id, `${requirementPath}/value`, 'policy/fact requirement requires boolean value');
      }
    });
    arrayOf(instance.rules).forEach((rule, ruleIndex) => {
      const rulePath = `${path}/rules/${ruleIndex}`;
      if (!isPlainObject(rule)) { add('SCHEMA_INVALID', instance.id, rulePath, 'module rule must be an object'); return; }
      if (!isSafeSpaceId(rule.id)) add('UNSAFE_IDENTIFIER', instance.id, `${rulePath}/id`, 'module rule requires a safe rule id');
      if (typeof rule.title !== 'string' || !rule.title.length) add('SCHEMA_INVALID', instance.id, `${rulePath}/title`, 'module rule requires a title');
      arrayOf(rule.when).forEach((condition, conditionIndex) => {
        if (!isPlainObject(condition) || !['policy', 'fact'].includes(condition.kind)) add('SCHEMA_INVALID', instance.id, `${rulePath}/when/${conditionIndex}`, 'rule.when entries must be policy or fact conditions');
        else {
          if (typeof condition.name !== 'string' || !condition.name.length) add('SCHEMA_INVALID', instance.id, `${rulePath}/when/${conditionIndex}/name`, 'rule.when requires a name');
          if (typeof condition.value !== 'boolean') add('SCHEMA_INVALID', instance.id, `${rulePath}/when/${conditionIndex}/value`, 'rule.when requires a boolean value');
        }
      });
      if (Object.hasOwn(rule, 'conditionalOn')) {
        if (closed(rule.conditionalOn, `${rulePath}/conditionalOn`, instance.id, ['holeId', 'equals'])) {
          if (!holeMap.has(rule.conditionalOn.holeId)) add('REFERENCE_UNKNOWN', instance.id, `${rulePath}/conditionalOn/holeId`, `conditionalOn references unknown hole ${String(rule.conditionalOn.holeId)}`);
          else {
            const values = domainValues.get(rule.conditionalOn.holeId) ?? [];
            if (!values.some(value => JSON.stringify(value) === JSON.stringify(rule.conditionalOn.equals))) add('SCHEMA_INVALID', instance.id, `${rulePath}/conditionalOn/equals`, 'conditionalOn.equals must be one of the referenced hole domain values');
          }
        }
      }
      if (!Array.isArray(rule.produces) || !rule.produces.length) { add('SCHEMA_INVALID', instance.id, `${rulePath}/produces`, 'module rule must produce at least one obligation'); return; }
      rule.produces.forEach((produce, produceIndex) => {
        const producePath = `${rulePath}/produces/${produceIndex}`;
        if (!closed(produce, producePath, produce?.id, ['kind', 'id', 'targetId', 'discharge', 'targetStageId'])) return;
        if (!OBLIGATION_KINDS.includes(produce.kind)) add('SCHEMA_INVALID', produce.id, `${producePath}/kind`, 'produce kind must be a declared obligation kind');
        if (!isSafeSpaceId(produce.id)) add('UNSAFE_IDENTIFIER', produce.id, `${producePath}/id`, 'produce requires a safe obligation id');
        if (typeof produce.targetId !== 'string') add('SCHEMA_INVALID', produce.id, `${producePath}/targetId`, 'produce targetId must be a string');
        else if (!observerIds.has(produce.targetId) && !holeMap.has(produce.targetId) && !fragmentMap.has(produce.targetId)) add('REFERENCE_UNKNOWN', produce.id, `${producePath}/targetId`, `Unknown obligation target ${produce.targetId}`);
        if (typeof produce.discharge !== 'string' || !produce.discharge.length) add('SCHEMA_INVALID', produce.id, `${producePath}/discharge`, 'produce requires a discharge description');
        stageRef(produce.targetStageId, `${producePath}/targetStageId`, produce.id, 'obligation');
        if (obligationIds.has(produce.id)) add('DUPLICATE_ID', produce.id, `${producePath}/id`, `Duplicate obligation ${produce.id}`);
        obligationIds.add(produce.id);
      });
    });
  });

  // 种子义务引用
  arrayOf(space.seeds?.obligations).forEach((obligation, index) => {
    if (!isPlainObject(obligation)) return;
    const path = `/seeds/obligations/${index}`;
    arrayOf(obligation.basis).forEach((id, basisIndex) => sourceRef(id, `${path}/basis/${basisIndex}`, obligation.id, 'obligation'));
    stageRef(obligation.targetStageId, `${path}/targetStageId`, obligation.id, 'obligation');
    if (typeof obligation.targetId === 'string' && !observerIds.has(obligation.targetId) && !holeMap.has(obligation.targetId) && !fragmentMap.has(obligation.targetId)) {
      add('REFERENCE_UNKNOWN', obligation.id, `${path}/targetId`, `Unknown obligation target ${obligation.targetId}`);
    }
  });

  // 观察者引用与条件
  arrayOf(space.observers).forEach((observer, index) => {
    if (!isPlainObject(observer)) return;
    const path = `/observers/${index}`;
    arrayOf(observer.includeIn).forEach((id, includeIndex) => stageRef(id, `${path}/includeIn/${includeIndex}`, observer.id, 'observer'));
    if (isPlainObject(observer.conditional)) arrayOf([observer.conditional.holeId]).forEach((id) => {
      if (!holeMap.has(id)) return add('REFERENCE_UNKNOWN', observer.id, `${path}/conditional/holeId`, `conditional references unknown hole ${id}`);
      const values = domainValues.get(id) ?? [];
      if (!values.some(value => JSON.stringify(value) === JSON.stringify(observer.conditional.equals))) add('SCHEMA_INVALID', observer.id, `${path}/conditional/equals`, 'conditional.equals must be one of the referenced hole domain values');
    });
    if (observer.projection?.kind === 'interface') {
      for (const key of ['actions', 'queries', 'fields']) {
        arrayOf(observer.projection[key]).forEach((id, refIndex) => {
          const set = key === 'actions' ? union.actionIds : key === 'queries' ? union.queryIds : null;
          const known = key === 'fields' ? (union.fieldIds.has(id) || union.inputFieldIds.has(id)) : set.has(id);
          if (typeof id !== 'string' || !known) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/${key}/${refIndex}`, `Unknown model object ${String(id)}`);
        });
      }
    } else if (observer.projection?.kind === 'trajectory') {
      const entry = trajectoryMap.get(observer.projection.trajectoryId);
      if (!entry) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/trajectoryId`, `Unknown trajectory ${String(observer.projection.trajectoryId)}`);
      const stepIds = new Set(arrayOf(entry?.trajectory?.steps).map(step => step.id));
      arrayOf(observer.projection.queryIds).forEach((id, refIndex) => { if (!union.queryIds.has(id)) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/queryIds/${refIndex}`, `Unknown query ${id}`); });
      arrayOf(observer.projection.observes).forEach((observe, observeIndex) => {
        if (!stepIds.has(observe?.stepId)) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/observes/${observeIndex}/stepId`, `Unknown trajectory step ${String(observe?.stepId)}`);
        if (observe?.source === 'field' && typeof observe.fieldId === 'string' && !union.fieldIds.has(observe.fieldId)) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/observes/${observeIndex}/fieldId`, `Unknown field ${observe.fieldId}`);
      });
    } else if (observer.projection?.kind === 'system-validation') {
      const entry = trajectoryMap.get(observer.projection.trajectoryId);
      if (!entry) add('REFERENCE_UNKNOWN', observer.id, `${path}/projection/trajectoryId`, `Unknown trajectory ${String(observer.projection.trajectoryId)}`);
    }
  });

  // 轨迹引用
  arrayOf(space.trajectories).forEach((trajectory, index) => {
    if (!isPlainObject(trajectory)) return;
    const path = `/trajectories/${index}`;
    for (const [fieldId] of Object.entries(trajectory.initial?.values ?? {})) {
      if (!union.fieldIds.has(fieldId)) add('REFERENCE_UNKNOWN', trajectory.id, `${path}/initial/values`, `Unknown initial state field ${fieldId}`);
    }
    arrayOf(trajectory.steps).forEach((step, stepIndex) => {
      if (!isPlainObject(step)) return;
      const stepPath = `${path}/steps/${stepIndex}`;
      if (step.kind === 'action' && typeof step.actionId === 'string' && !union.actionIds.has(step.actionId)) add('REFERENCE_UNKNOWN', step.id, `${stepPath}/actionId`, `Unknown action ${step.actionId}`);
      if (step.kind === 'query' && typeof step.queryId === 'string' && !union.queryIds.has(step.queryId)) add('REFERENCE_UNKNOWN', step.id, `${stepPath}/queryId`, `Unknown query ${step.queryId}`);
      if (typeof step.entityId === 'string' && !union.entityIds.has(step.entityId)) add('REFERENCE_UNKNOWN', step.id, `${stepPath}/entityId`, `Unknown entity ${step.entityId}`);
      arrayOf(step.actorRoles).forEach((roleId, roleIndex) => { if (!union.roleIds.has(roleId)) add('REFERENCE_UNKNOWN', step.id, `${stepPath}/actorRoles/${roleIndex}`, `Unknown role ${roleId}`); });
      for (const [fieldId] of Object.entries(step.input ?? {})) {
        const action = arrayOf(model.actions).find(entry => entry.id === step.actionId);
        const allowed = new Set([...union.inputFieldIds, ...arrayOf(action?.inputFields).map(field => field.id)]);
        if (!allowed.has(fieldId)) add('REFERENCE_UNKNOWN', step.id, `${stepPath}/input`, `Unknown input field ${fieldId}`);
      }
      if (isPlainObject(step.expect?.state)) for (const [fieldId, value] of Object.entries(step.expect.state)) {
        const statePath = `${stepPath}/expect/state/${escapePointer(fieldId)}`;
        const declarations = persistentFields.get(fieldId);
        if (!declarations) {
          add('REFERENCE_UNKNOWN', step.id, statePath, `Unknown expected persistent field ${fieldId}`);
          continue;
        }
        const symbols = [
          ...[...union.entityIds].map(id => ({id, kind: 'entity'})),
          ...[model, ...arrayOf(space.fragments).map(fragment => fragment.model)].flatMap(part => arrayOf(part?.terms))
            .filter(term => Array.isArray(term.members)).map(term => ({id: term.id, kind: 'enum', members: term.members})),
        ];
        const valid = declarations.some(field => value === null ? field.nullable === true
          : !(field.nonEmpty && value === '') && validateExpressionV2({op: 'literal', valueType: field.valueType, value}, {symbols}).diagnostics.length === 0);
        if (!valid) add('TYPE_MISMATCH', step.id, statePath, 'Expected state value violates its declared persistent field type');
      }
    });
  });

  // 阶段契约引用
  arrayOf(space.stageContracts).forEach((contract, index) => {
    if (!isPlainObject(contract)) return;
    const path = `/stageContracts/${index}`;
    if (typeof contract.scopeId === 'string' && contract.scopeId !== space.scope?.id) add('REFERENCE_UNKNOWN', contract.id, `${path}/scopeId`, `Stage scope ${contract.scopeId} is not the space scope`);
    arrayOf(contract.requiredStageIds).forEach((id, refIndex) => {
      if (id === contract.id) return add('SCHEMA_INVALID', contract.id, `${path}/requiredStageIds/${refIndex}`, 'A stage cannot depend on itself');
      stageRef(id, `${path}/requiredStageIds/${refIndex}`, contract.id, 'stage');
    });
    arrayOf(contract.observerIds).forEach((id, refIndex) => observerRef(id, `${path}/observerIds/${refIndex}`, contract.id, 'stage'));
    arrayOf(contract.mandatoryObligationIds).forEach((id, refIndex) => obligationRef(id, `${path}/mandatoryObligationIds/${refIndex}`, contract.id, 'stage'));
    arrayOf(contract.deferrableObligationIds).forEach((id, refIndex) => obligationRef(id, `${path}/deferrableObligationIds/${refIndex}`, contract.id, 'stage'));
  });
  // 阶段依赖必须无环且只指向已声明阶段（requiredStageIds 可指向更早/更晚，但环禁止）。
  const stageById = new Map(arrayOf(space.stageContracts).filter(isPlainObject).map(contract => [contract.id, contract]));
  const visiting = new Set();
  const visited = new Set();
  const visitStage = (stageId, trail) => {
    if (visited.has(stageId)) return;
    if (visiting.has(stageId)) { add('SCHEMA_INVALID', stageId, '/stageContracts', `Stage dependency cycle: ${[...trail, stageId].join(' -> ')}`); return; }
    const stage = stageById.get(stageId);
    if (!stage) return;
    visiting.add(stageId);
    for (const dependency of arrayOf(stage.requiredStageIds)) visitStage(dependency, [...trail, stageId]);
    visiting.delete(stageId);
    visited.add(stageId);
  };
  for (const stageId of stageById.keys()) visitStage(stageId, []);

  // 最终清单引用
  const checklist = space.finalDeliveryChecklist;
  if (isPlainObject(checklist)) {
    if (typeof checklist.scopeId === 'string' && checklist.scopeId !== space.scope?.id) add('REFERENCE_UNKNOWN', space.id, '/finalDeliveryChecklist/scopeId', 'Checklist scope is not the space scope');
    arrayOf(checklist.requiredStageIds).forEach((id, refIndex) => stageRef(id, `/finalDeliveryChecklist/requiredStageIds/${refIndex}`, space.id, 'checklist'));
    arrayOf(checklist.unconditionalObligationIds).forEach((id, refIndex) => obligationRef(id, `/finalDeliveryChecklist/unconditionalObligationIds/${refIndex}`, space.id, 'checklist'));
    arrayOf(checklist.conditionalObligationIds).forEach((id, refIndex) => obligationRef(id, `/finalDeliveryChecklist/conditionalObligationIds/${refIndex}`, space.id, 'checklist'));
  }

  // 决策引用
  arrayOf(space.decisions).forEach((decision, index) => {
    if (!isPlainObject(decision)) return;
    const path = `/decisions/${index}`;
    if (typeof decision.holeId === 'string') {
      const hole = holeMap.get(decision.holeId);
      if (!hole) add('REFERENCE_UNKNOWN', decision.id, `${path}/holeId`, `Unknown decision hole ${decision.holeId}`);
      else if (['confirm', 'replace'].includes(decision.op) && Object.hasOwn(decision, 'value')) {
        const values = domainValues.get(decision.holeId) ?? [];
        if (!values.some(value => JSON.stringify(value) === JSON.stringify(decision.value))) add('SCHEMA_INVALID', decision.id, `${path}/value`, 'Decision value is outside the hole domain');
      }
      if (hole && decision.op === 'defer' && typeof decision.targetStageId === 'string') {
        const targetIndex = arrayOf(space.stageContracts).findIndex(contract => contract.id === decision.targetStageId);
        const ownIndex = arrayOf(space.stageContracts).findIndex(contract => contract.id === hole.targetStageId);
        if (targetIndex >= 0 && ownIndex >= 0 && targetIndex <= ownIndex) add('SCHEMA_INVALID', decision.id, `${path}/targetStageId`, 'Deferral target stage must be later than the hole target stage');
      }
    }
    if (typeof decision.targetStageId === 'string') stageRef(decision.targetStageId, `${path}/targetStageId`, decision.id, 'decision');
    arrayOf(decision.basisSourceIds).forEach((id, refIndex) => sourceRef(id, `${path}/basisSourceIds/${refIndex}`, decision.id, 'decision'));
    if (isPlainObject(decision.authority) && typeof decision.authority.scopeId === 'string' && decision.authority.scopeId !== space.scope?.id) {
      add('REFERENCE_UNKNOWN', decision.id, `${path}/authority/scopeId`, 'Decision authority scope must be the space scope');
    }
    if (typeof decision.retractedDecisionId === 'string' && !decisionIds.has(decision.retractedDecisionId)) {
      add('REFERENCE_UNKNOWN', decision.id, `${path}/retractedDecisionId`, `Unknown retracted decision ${decision.retractedDecisionId}`);
    }
  });
  // 已决洞的 resolution 必须指向同一次事务写入的 decision（§9.2 confirm 同时写两者）。
  arrayOf(space.holes).forEach((hole, index) => {
    if (!isPlainObject(hole) || !isPlainObject(hole.resolution)) return;
    if (typeof hole.resolution.decisionId === 'string' && !decisionIds.has(hole.resolution.decisionId)) {
      add('REFERENCE_UNKNOWN', hole.id, `/holes/${index}/resolution/decisionId`, `Unknown resolution decision ${hole.resolution.decisionId}`);
    }
  });

  return {valid: diagnostics.length === 0, diagnostics};
}
