import {guardChecks} from './denial-messages.mjs';
import {validRoleStates} from './role-audience.mjs';
import {validSurface} from '../surface.mjs';

// Shared with the rule compiler. Keep the legacy trajectory contract separate.
export const RULE_SCENARIO_STEPS = 16;
// space/drafting/draft-schema.mjs — 真实 LLM 领域草稿的闭合 schema（按 LLM-CONTRACT §2）。
//
// 草稿是“LLM 提议”的受限 JSON：只描述领域对象、表达式 DSL、洞与共享轨迹；类型合法性、
// 候选合法性与义务闭包全部由确定性引擎判定（编译器 + draft-gate）。本模块只做草稿级
// 闭合检查与 DSL → 表达式 AST 的静态类型检查，绝不生成空间对象。
import {droppedQuantities, MAX_CLAUSE_INTERPRETATION_LENGTH} from './draft-language.mjs';
import {ID_PATTERN, inspectJSON} from '../../../dsl/schema.mjs';
import {validEffects} from '../presentation-effects.mjs';
import {validActivity} from '../activity.mjs';
import {isSafeSpaceId, validRecordForm} from '../schema.mjs';
import {canonicalHash} from '../../identity.mjs';
import {multipliedIntegerUnit, dividedIntegerUnit} from '../../value-language-v2.mjs';
import {
  CONFIG_AXIS_IDS,
  INVARIANT_KINDS,
  INVARIANT_VIOLATION_POLICIES,
  normalizeConfigConditions,
} from './draft-config.mjs';
import {
  DSL_SEMANTICS_VERSION,
  DSL_SEMANTICS_VERSIONS,
  DRAFT_GENERATION_SCHEMA,
  GENERATION_BINDING_POLICIES,
  GENERATION_BINDING_SOURCES,
  GENERATION_EVIDENCE_VALUES,
} from './draft-contract.mjs';
import {
  ODOO_XMLID_PATTERN,
  PINNED_ODOO_MANIFEST,
  groupImpliedClosure,
  groupsImpliedClosure,
  menuEffectiveGroups,
  reportFormatForType,
  reportIsBound,
  resolveMenuAction,
  resolveOdooManifest,
} from './odoo-binding-manifest.mjs';

export const DRAFT_SCHEMA = 'aisep-rdl-space-draft/1';

export const DRAFT_SOURCE_KINDS = Object.freeze([
  'user_stated', 'user_answer', 'feedback', 'imported', 'illustrative_policy', 'environment', 'knowledge',
]);
export const DRAFT_FIELD_TYPES = Object.freeze(['integer', 'bool', 'text', 'list']);
export const DRAFT_CAPABILITY_KINDS = Object.freeze([
  'commitment.accept', 'resource.consume', 'fact.observe', 'fact.persist',
  'fact.promised-later-observation', 'quantity.conserve', 'external.effect',
]);
export const DRAFT_KNOWLEDGE_MODULES = Object.freeze(['module.marker.readback', 'module.resource.commitment']);
export const DRAFT_TARGET_STAGE_IDS = Object.freeze({
  interaction: 'stage.interaction-shape',
  behavior: 'stage.behavior',
  system: 'stage.system-validation',
});
export const DRAFT_HOLE_NO_OVERLAY = 'DRAFT_HOLE_NO_OVERLAY';

// v4（oracle: docs/requirements-compilation/v4-role-presentation-oracle.md）：Role 扩展与
// Presentation 元数据全部为可选字段；缺省时旧草稿的校验/编译结果逐字节不变。
export const DRAFT_ROLE_USER_TYPES = Object.freeze(['internal', 'portal', 'public']);
export const DRAFT_ACCESS_OPERATIONS = Object.freeze(['read', 'create', 'update', 'delete']);
export const DRAFT_RECORD_SCOPE_KINDS = Object.freeze(['all', 'own', 'partner', 'allOf']);
export const DRAFT_PRESENTATION_VIEW_TYPES = Object.freeze(['list', 'form']);
export const DRAFT_PRESENTATION_REPORT_FORMATS = Object.freeze(['pdf', 'html', 'text']);
export const DRAFT_PRESENTATION_ACTION_MODES = Object.freeze(['list', 'form', 'kanban']);
export const DRAFT_ROLE_EXTENSION_KEYS = Object.freeze(['odooGroups', 'userType', 'privilege', 'recordRules']);
export const DRAFT_PRESENTATION_ODOO_KEYS = Object.freeze(['menus', 'actions', 'views', 'reports']);
const USER_TYPE_MARKERS = Object.freeze({internal: 'base.group_user', portal: 'base.group_portal', public: 'base.group_public'});
const OPERATION_ORDER = new Map(DRAFT_ACCESS_OPERATIONS.map((operation, index) => [operation, index]));
const compareIds = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const sortOperations = operations => [...new Set(operations)].sort((left, right) => OPERATION_ORDER.get(left) - OPERATION_ORDER.get(right));

/** Odoo xmlid 语法检查（<module>.<name>；不允许显示名/数据库整数 id 引用）。 */
export const isOdooXmlid = value => typeof value === 'string' && ODOO_XMLID_PATTERN.test(value);

// P0-2：提示词 v2 可引用的能力元数据（analysis 写 prompt 时使用）。
export const DRAFT_P0_FEATURES = Object.freeze({
  fieldTypes: DRAFT_FIELD_TYPES,
  capabilityKinds: DRAFT_CAPABILITY_KINDS,
  knowledgeModules: DRAFT_KNOWLEDGE_MODULES,
  expressionOps: Object.freeze(['field', 'input', 'actorId', 'hasRole', 'literal', 'add', 'sub', 'mul', 'divFloor', 'divCeil', 'mod', 'min', 'max', 'compare', 'and', 'or', 'not', 'if', 'appendRecord', 'var', 'get', 'update', 'some', 'every', 'filter', 'map', 'only', 'count', 'sum']),
  appendRecord: true,
  queries: true,
  scenarios: true,
  overlayNewActions: true,
});

// P0-1（P0-CONTRACT §2.1）：来源分句 kind 与终止符集合。
export const DRAFT_CLAUSE_KINDS = Object.freeze(['behavior', 'policy', 'observation', 'quality', 'exception', 'scope', 'goal', 'example', 'interaction_request', 'unknown']);
export const CLAUSE_TERMINATORS = Object.freeze(['。', '！', '？', '!', '?', '；', ';', '\n']);

/**
 * Deterministic clause split for the user's verbatim input (P0-CONTRACT §2.1).
 * Terminators stay at the end of the preceding clause; whitespace is trimmed; clauses
 * can be a single letter or digit (e.g. a unit, a role, or a quantity). A bare
 * delimiter is not an answer. `start`/`end` are UTF-16 offsets into `inputText`.
 * @param {string} inputText
 * @returns {{text:string,start:number,end:number}[]}
 */
export function splitInputClauses(inputText) {
  if (typeof inputText !== 'string' || !inputText.length) return [];
  const terminators = new Set(CLAUSE_TERMINATORS);
  const clauses = [];
  const emit = (rawStart, rawEnd) => {
    const raw = inputText.slice(rawStart, rawEnd);
    const text = raw.trim();
    if (text.length < 2 && !/[\p{L}\p{N}]/u.test(text)) return;
    const leading = raw.length - raw.trimStart().length;
    const start = rawStart + leading;
    clauses.push({text, start, end: start + text.length});
  };
  let segmentStart = 0;
  for (let index = 0; index < inputText.length; index += 1) {
    if (!terminators.has(inputText[index])) continue;
    emit(segmentStart, index + 1);
    segmentStart = index + 1;
  }
  if (segmentStart < inputText.length) emit(segmentStart, inputText.length);
  return clauses;
}

/** Source ids that verbatim-contain a clause (deterministic declaration order). */
export function clauseSourceIds(sources, clauseText) {
  return arrayOf(sources).filter(source => typeof source?.text === 'string' && source.text.includes(clauseText)).map(source => source.id);
}

export const DEFAULT_DRAFT_HOLE_TARGET_STAGE = 'behavior';

/** Default target stage for a clause kind that omits `targetStage`. */
export function defaultClauseTargetStage(kind) {
  if (kind === 'scope' || kind === 'goal') return 'interaction';
  return 'behavior';
}


const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const escapePointer = key => String(key).replaceAll('~', '~0').replaceAll('/', '~1');
const textLength = value => (typeof value === 'string' ? [...value].length : -1);

function validateScalar(add, value, path, objectId, label) {
  const ok = typeof value === 'boolean'
    || (typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0))
    || (typeof value === 'string' && value.length > 0);
  if (!ok) add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be a Boolean, safe integer or nonempty string scalar`);
  return ok;
}

function validateTextScalar(add, value, path, objectId, label) {
  const max = 2000;
  if (typeof value !== 'string') { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be a string`); return false; }
  if (textLength(value) > max) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must not exceed ${max} characters`); return false; }
  return true;
}

// Trajectory text values permit empty strings. List records use the exact declared columns.
export function validateDraftTrajectoryStateValue(field, value, {path, label, add, objectId = ''}) {
  if (field.type === 'text') return validateTextScalar(add, value, path, objectId, label);
  if (field.type === 'list') {
    if (!Array.isArray(value)) { add('DRAFT_TYPE_MISMATCH', objectId, path, `${label} must be an array`); return false; }
    const element = arrayOf(Array.isArray(field.element) ? field.element : field.element?.fields);
    const elementIds = element.map(elementField => elementField.id);
    for (const [entryIndex, entry] of value.entries()) {
      if (!isPlainObject(entry) || Object.keys(entry).length !== elementIds.length || elementIds.some(elementId => !Object.hasOwn(entry, elementId))) {
        add('DRAFT_RECORD_FIELDS_MISMATCH', objectId, `${path}/${entryIndex}`, `${label} records must cover the exact element fields`);
        return false;
      }
      for (const elementField of element) {
        const item = entry[elementField.id];
        if(elementField.type==='list')validateDraftTrajectoryStateValue(elementField,item,{path:`${path}/${entryIndex}/${elementField.id}`,label,add,objectId});
        if (elementField.type === 'integer' && !Number.isSafeInteger(item)) add('DRAFT_TYPE_MISMATCH', objectId, `${path}/${entryIndex}/${elementField.id}`, `${label} requires a safe integer`);
        if (elementField.type === 'bool' && typeof item !== 'boolean') add('DRAFT_TYPE_MISMATCH', objectId, `${path}/${entryIndex}/${elementField.id}`, `${label} requires a Boolean`);
        if (elementField.type === 'text' && typeof item !== 'string') add('DRAFT_TYPE_MISMATCH', objectId, `${path}/${entryIndex}/${elementField.id}`, `${label} requires a string`);
      }
    }
    return true;
  }
  if (!validateScalar(add, value, path, objectId, label)) return false;
  if (field.type === 'integer' && !Number.isSafeInteger(value)) add('DRAFT_TYPE_MISMATCH', objectId, path, `${label} must be a safe integer`);
  if (field.type === 'bool' && typeof value !== 'boolean') add('DRAFT_TYPE_MISMATCH', objectId, path, `${label} must be Boolean`);
  return true;
}

/** v2 valueType for a draft field type (`integer` 的 unit 缺省 `1`；list 需要 element 字段声明)。 */
export function fieldValueType(type, unit, element) {
  if (type === 'integer') return {kind: 'integer', unit: typeof unit === 'string' && unit.length ? unit : '1'};
  if (type === 'bool') return {kind: 'bool'};
  if (type === 'text') return {kind: 'text'};
  if (type === 'list') {
    const fields = arrayOf(element).map(field => ({
      id: field.id,
      valueType: fieldValueType(field.type, field.unit, field.element?.fields??field.element),
      nullable: false,
      nonEmpty: false,
    }));
    return {kind: 'list', elementType: {kind: 'record', fields}};
  }
  return null;
}

/** V2 valueType for a list(record) element declaration (`field.element.fields`). */
export function elementRecordType(element) {
  const fields = arrayOf(element).map(field => ({
    id: field.id,
    valueType: fieldValueType(field.type, field.unit, field.element?.fields??field.element),
    nullable: false,
    nonEmpty: false,
  }));
  return {kind: 'record', fields};
}

const typeSignature = type => {
  if (!type) return 'null';
  if (type.kind === 'record') {
    return `record(${arrayOf(type.fields).map(field => `${field.id}:${typeSignature(field.valueType)}:${field.nullable ? 'n' : 'r'}`).sort().join(',')})`;
  }
  if (type.kind === 'list') return `list(${typeSignature(type.elementType)})`;
  return `${type.kind}${type.kind === 'integer' ? `:${type.unit}` : ''}`;
};
const sameType = (left, right) => !!left && !!right && (!left.kind || !right.kind ? false : typeSignature(left) === typeSignature(right));

/** First field id referenced by a compiled/in-progress v2 AST (invariant entity derivation). */
export function firstFieldId(ast) {
  if (!isPlainObject(ast)) return null;
  if (ast.op === 'field') return ast.id;
  for (const value of Object.values(ast)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = firstFieldId(item);
        if (found) return found;
      }
    } else if (isPlainObject(value)) {
      const found = firstFieldId(value);
      if (found) return found;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 表达式 DSL（LLM-CONTRACT §2）：闭合节点 + v2 同规则类型检查，输出 v2 AST。
// ---------------------------------------------------------------------------
const EXPRESSION_LIMITS = Object.freeze({depth: 32, nodes: 2048});

function dslKeys(node) {
  return isPlainObject(node) ? Object.keys(node) : [];
}

const issue = (add, code, objectId, path, message) => add(code, objectId, path, message);

/**
 * Compile a draft expression DSL node into an `aisep-requirements-model/2` expression AST.
 * @param {object} node
 * @param {{fields?: Map, inputs?: Map, path?: string, objectId?: string, add?: Function,
 *   appendRecordTarget?: object|null, deferUnknownInputs?: boolean}} context
 * @returns {{ast: object|null, type: object|null, diagnostics: array}}
 */
export function compileExpression(node, {fields = new Map(), inputs = new Map(), path = '', objectId = '',
  add = null, appendRecordTarget = null, deferUnknownInputs = false, locals = new Map()} = {}) {
  const diagnostics = [];
  const emit = add ?? ((code, id, at, message) => diagnostics.push({code, objectId: id || '', path: at, message, severity: 'error'}));
  let nodes = 0;
  const block = (code, path2, message) => {
    issue(emit, code, objectId, path2, message);
    return null;
  };
  const walk = (current, currentPath, depth, locals = new Map()) => {
    nodes += 1;
    if (depth > EXPRESSION_LIMITS.depth || nodes > EXPRESSION_LIMITS.nodes) {
      return block('DRAFT_EXPRESSION_INVALID', currentPath, "Expression exceeds the depth or node budget (32 levels, 512 nodes maximum)");
    }
    if (!isPlainObject(current)) return block('DRAFT_EXPRESSION_INVALID', currentPath, "Expression must be a JSON object");
    const keys = dslKeys(current);
    if (keys.length !== 1) return block('DRAFT_EXPRESSION_INVALID', currentPath, "Each expression node must have exactly one operator key (field/input/actorId/literal/add/sub/mul/compare/and/or/not/if/appendRecord)");
    const key = keys[0];
    if (key === 'hasRole') {
      if (!isSafeSpaceId(current.hasRole)) return block('DRAFT_REFERENCE_UNKNOWN', currentPath, 'hasRole requires a role identifier');
      return {ast: {op:'hasRole', roleId:current.hasRole}, type: {kind:'bool'}};
    }
    if (key === 'actorId') {
      if (current.actorId !== true) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/actorId`, 'actorId requires literal true and reads only the trusted execution identity');
      return {ast: {op: 'actorId'}, type: {kind: 'text'}};
    }
    if (key === 'field' || key === 'input') {
      const id = current[key];
      const table = key === 'field' ? fields : inputs;
      const entry = typeof id === 'string' ? table.get(id) : null;
      if (!entry) {
        if (deferUnknownInputs && key === 'input' && isSafeSpaceId(id)) return null;
        issue(emit, 'DRAFT_REFERENCE_UNKNOWN', objectId, `${currentPath}/${key}`, `${key === 'field' ? "Field" : "Input field"} ${String(id)} is not declared`);
        return null;
      }
      return {ast: {op: 'field', id}, type: entry.valueType ?? {kind: entry.type, ...(entry.type === 'integer' ? {unit: entry.unit} : {})}};
    }
    const operands = current[key];
    const child = (value, name, bindings = locals) => walk(value, `${currentPath}/${key}/${name}`, depth + 1, bindings);
    const exactKeys = (value, expected) => isPlainObject(value) && Object.keys(value).length === expected.length
      && expected.every(name => Object.hasOwn(value, name));
    if (['hasKey', 'readByKey', 'updateByKey'].includes(key)) {
      const names = key === 'hasKey' ? ['from', 'key'] : key === 'readByKey' ? ['from', 'key', 'fieldId'] : ['from', 'key', 'fields'];
      if (!exactKeys(operands, names) || !isPlainObject(operands.key) || !Object.keys(operands.key).length) {
        return block('DRAFT_EXPRESSION_INVALID', currentPath, `${key} requires a from list, a business key and target fields`);
      }
      // P6（task-65）：hasKey/readByKey/updateByKey 的展开使用唯一集合绑定名（keyedRow、
      // keyedRow2…），避免嵌套展开共享 'keyedRow' 时在 value-language 类型检查中触发
      // SCOPE_SHADOWING → DRAFT_CANDIDATES_UNSAT（CFG-01 类失败）。非嵌套时仍为 keyedRow，旧输出不变。
      let bindingName = 'keyedRow';
      for (let suffix = 2; locals.has(bindingName); suffix += 1) bindingName = 'keyedRow' + suffix;
      const row = {var: bindingName};
      const get = fieldId => ({get: {record: row, fieldId}});
      const terms = Object.entries(operands.key).map(([fieldId, expr]) => ({compare: ['eq', get(fieldId), expr]}));
      const where = terms.length === 1 ? terms[0] : {and: terms};
      const binding = {from: operands.from, as: bindingName};
      if (key === 'hasKey') return child({some: {...binding, where}}, 'keyed');
      if (key === 'readByKey') return child({get: {record: {only: {filter: {...binding, where}}}, fieldId: operands.fieldId}}, 'keyed');
      return child({map: {...binding, value: {if: [where, {update: {record: row, fields: operands.fields}}, row]}}}, 'keyed');
    }
    if (key === 'var') {
      const type = locals.get(operands);
      if (!type) return block('DRAFT_REFERENCE_UNKNOWN', currentPath, `Collection variable ${String(operands)} is outside its scope`);
      return {ast: {op: 'variable', name: operands}, type};
    }
    if (key === 'get' || key === 'update') {
      const property = key === 'get' ? 'fieldId' : 'fields';
      if (!exactKeys(operands, ['record', property])) return block('DRAFT_EXPRESSION_INVALID', currentPath, `${key} requires record and ${property}`);
      const record = child(operands.record, 'record');
      if (!record) return null;
      if (record.type.kind !== 'record') return block('DRAFT_TYPE_MISMATCH', currentPath, `${key} requires a record`);
      const get = fieldId => ({op: 'get', record: record.ast, fieldId});
      if (key === 'get') {
        const field = record.type.fields.find(field => field.id === operands.fieldId);
        if (!field) return block('DRAFT_REFERENCE_UNKNOWN', currentPath, `Record has no field ${String(operands.fieldId)}`);
        return {ast: get(field.id), type: field.valueType};
      }
      const changes = operands.fields;
      if (!isPlainObject(changes) || !Object.keys(changes).length) return block('DRAFT_EXPRESSION_INVALID', currentPath, "update.fields requires at least one field");
      const fields = Object.fromEntries(record.type.fields.map(field => [field.id, get(field.id)]));
      for (const [id, expression] of Object.entries(changes)) {
        const field = record.type.fields.find(field => field.id === id);
        if (!field) return block('DRAFT_REFERENCE_UNKNOWN', currentPath, `Record has no field ${id}`);
        const value = child(expression, `fields/${id}`);
        if (!value) return null;
        if (!sameType(field.valueType, value.type)) return block('DRAFT_TYPE_MISMATCH', currentPath, `Field ${id} has a mismatched type or unit`);
        fields[id] = value.ast;
      }
      return {ast: {op: 'record', valueType: record.type, fields}, type: record.type};
    }
    if (['some', 'every', 'filter', 'map'].includes(key)) {
      const property = key === 'map' ? 'value' : 'where';
      if (!exactKeys(operands, ['from', 'as', property]) || !isSafeSpaceId(operands.as)) {
        return block('DRAFT_EXPRESSION_INVALID', currentPath, `${key} requires from, a valid as binding and ${property}`);
      }
      // P6（task-65）：显式集合绑定名不得遮蔽外层绑定（让 SCOPE_SHADOWING 提前为 schema 诊断，
      // 从而走确定性 repair，而不是等到候选类型检查才 GATE_UNSAT）。
      if (locals.has(operands.as)) {
        return block('DRAFT_EXPRESSION_INVALID', currentPath, `Collection binding ${operands.as} shadows an outer variable; use a unique variable name`);
      }
      const collection = child(operands.from, 'from');
      if (!collection) return null;
      if (collection.type.kind !== 'list') return block('DRAFT_TYPE_MISMATCH', currentPath, `${key} requires a list`);
      const scope = new Map(locals).set(operands.as, collection.type.elementType);
      const body = child(operands[property], property, scope);
      if (!body) return null;
      if (key === 'map') return {ast: {op: key, collection: collection.ast, as: operands.as, value: body.ast}, type: {kind: 'list', elementType: body.type}};
      if (body.type.kind !== 'bool') return block('DRAFT_TYPE_MISMATCH', currentPath, `${key} requires a Boolean where expression`);
      return {ast: {op: key, collection: collection.ast, as: operands.as, predicate: body.ast}, type: key === 'filter' ? collection.type : {kind: 'bool'}};
    }
    if (key === 'only' || key === 'count' || key === 'sum') {
      const collection = child(operands, 'collection');
      if (!collection) return null;
      if (collection.type.kind !== 'list') return block('DRAFT_TYPE_MISMATCH', currentPath, `${key} requires a list`);
      if (key === 'sum' && collection.type.elementType?.kind !== 'integer') return block('DRAFT_TYPE_MISMATCH', currentPath, 'sum requires a list of integers');
      return {ast: {op: key, collection: collection.ast}, type: key === 'count' ? {kind: 'integer', unit: '1'} : collection.type.elementType};
    }
    if (key === 'appendRecord') {
      // P0-2：仅用于 list(record) 字段的 effect；必须覆盖 element 全部字段。
      if (!appendRecordTarget || appendRecordTarget.elementType?.kind !== 'record') {
        return block('DRAFT_EXPRESSION_INVALID', currentPath, "appendRecord is allowed only as an effect on a declared list(record) field");
      }
      const record = current.appendRecord;
      if (!isPlainObject(record)) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/appendRecord`, "appendRecord must be an object mapping element field ids to expressions");
      const elementType = appendRecordTarget.elementType;
      const elementFieldIds = elementType.fields.map(field => field.id);
      const providedIds = Object.keys(record);
      const missing = elementFieldIds.filter(fieldId => !providedIds.includes(fieldId));
      const extra = providedIds.filter(fieldId => !elementFieldIds.includes(fieldId));
      if (missing.length || extra.length) {
        return block('DRAFT_RECORD_FIELDS_MISMATCH', `${currentPath}/appendRecord`, `appendRecord must cover the exact element fields${missing.length ? `; missing ${missing.join(',')}` : ''}${extra.length ? `; extra ${extra.join(',')}` : ''}`);
      }
      const compiledFields = {};
      for (const elementField of elementType.fields) {
        const value = walk(record[elementField.id], `${currentPath}/appendRecord/${elementField.id}`, depth + 1, locals);
        if (!value) return null;
        if (!effectTypeMatches(value.type, elementField.valueType)) {
          return block('DRAFT_TYPE_MISMATCH', `${currentPath}/appendRecord/${elementField.id}`, `appendRecord field ${elementField.id} must have the same expression type as its element field`);
        }
        compiledFields[elementField.id] = value.ast;
      }
      return {
        ast: {
          op: 'concat',
          left: {op: 'field', id: appendRecordTarget.fieldId},
          right: {op: 'list', elementType, items: [{op: 'record', valueType: elementType, fields: compiledFields}]},
        },
        type: {kind: 'list', elementType},
      };
    }
    if (key === 'literal') {
      const literal = current.literal;
      if (!isPlainObject(literal)) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/literal`, "literal must be a {type,unit?,value} object");
      const allowed = ['type', 'unit', 'value'];
      for (const literalKey of Object.keys(literal)) if (!allowed.includes(literalKey)) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/literal/${escapePointer(literalKey)}`, `literal does not support field ${literalKey}`);
      if (!DRAFT_FIELD_TYPES.includes(literal.type)) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/literal/type`, "literal.type must be integer|bool|text");
      const valueReturn = (() => {
        if (literal.type === 'integer') {
          if (!Number.isSafeInteger(literal.value) || Object.is(literal.value, -0)) return block('DRAFT_TYPE_MISMATCH', `${currentPath}/literal/value`, "An integer literal must be a safe integer");
          return {ast: {op: 'literal', valueType: fieldValueType('integer', literal.unit), value: literal.value}, type: {kind: 'integer', unit: fieldValueType('integer', literal.unit).unit}};
        }
        if (literal.type === 'bool') {
          if (typeof literal.value !== 'boolean') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/literal/value`, "A bool literal must be Boolean");
          return {ast: {op: 'literal', valueType: {kind: 'bool'}, value: literal.value}, type: {kind: 'bool'}};
        }
        if (typeof literal.value !== 'string') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/literal/value`, "A text literal must be a string");
        // text 字面量允许空字符串，但限制长度（§2 本轮更新）。
        if (textLength(literal.value) > 2000) return block('DRAFT_SCHEMA_INVALID', `${currentPath}/literal/value`, "A text literal must not exceed 2000 characters");
        return {ast: {op: 'literal', valueType: {kind: 'text'}, value: literal.value}, type: {kind: 'text'}};
      })();
      return valueReturn;
    }
    if (['add', 'sub', 'mul', 'divFloor', 'divCeil', 'mod', 'min', 'max'].includes(key)) {
      const args = current[key];
      if (!Array.isArray(args) || args.length !== 2) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/${key}`, `${key} requires exactly two arguments`);
      const left = walk(args[0], `${currentPath}/${key}/0`, depth + 1, locals);
      const right = walk(args[1], `${currentPath}/${key}/1`, depth + 1, locals);
      if (!left || !right) return null;
      if (left.type.kind !== 'integer' || right.type.kind !== 'integer') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/${key}`, `${key} accepts only integer expressions`);
      const operator = {add: 'add', sub: 'subtract', mul: 'multiply', divFloor: 'divFloor', divCeil: 'divCeil', mod: 'mod', min: 'min', max: 'max'}[key];
      const unit = key === 'mul'
        ? multipliedIntegerUnit(left.type.unit, right.type.unit)
        : (key === 'divFloor' || key === 'divCeil')
          ? dividedIntegerUnit(left.type.unit, right.type.unit)
          : left.type.unit === right.type.unit ? left.type.unit : null;
      if (unit === null) return block('DRAFT_TYPE_MISMATCH', `${currentPath}/${key}`, `${key} does not support these units (${left.type.unit} and ${right.type.unit})`);
      return {ast: {op: 'arithmetic', operator, left: left.ast, right: right.ast}, type: {kind: 'integer', unit}};
    }
    if (key === 'compare') {
      const args = current.compare;
      if (!Array.isArray(args) || args.length !== 3) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/compare`, "compare requires [op, left, right]");
      const operator = args[0];
      if (!['eq', 'ne', 'lt', 'lte', 'gt', 'gte'].includes(operator)) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/compare/0`, "compare operator must be eq|ne|lt|lte|gt|gte");
      const left = walk(args[1], `${currentPath}/compare/1`, depth + 1, locals);
      const right = walk(args[2], `${currentPath}/compare/2`, depth + 1, locals);
      if (!left || !right) return null;
      if (!sameType(left.type, right.type)) return block('DRAFT_TYPE_MISMATCH', `${currentPath}/compare`, "Both comparison operands must have the same structural type and unit");
      if (!['eq', 'ne'].includes(operator) && left.type.kind !== 'integer') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/compare`, "Ordered comparisons accept only integer expressions");
      return {ast: {op: 'compare', operator, left: left.ast, right: right.ast}, type: {kind: 'bool'}};
    }
    if (key === 'and' || key === 'or') {
      const args = current[key];
      if (!Array.isArray(args) || args.length < 1 || args.length > 16) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/${key}`, `${key} requires 1..16 arguments`);
      const compiled = [];
      for (let index = 0; index < args.length; index += 1) {
        const result = walk(args[index], `${currentPath}/${key}/${index}`, depth + 1, locals);
        if (!result) return null;
        if (result.type.kind !== 'bool') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/${key}/${index}`, `${key} accepts only bool expressions`);
        compiled.push(result.ast);
      }
      return {ast: {op: key === 'and' ? 'all' : 'any', args: compiled}, type: {kind: 'bool'}};
    }
    if (['nonBlank','textLength','isDate','calendarDay'].includes(key)) {
      const result = child(operands, 'arg');
      if (!result) return null;
      if (result.type.kind !== 'text') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/${key}`, `${key} accepts only text expressions`);
      return {ast: {op: key, arg: result.ast}, type: ['textLength','calendarDay'].includes(key) ? fieldValueType('integer') : {kind: 'bool'}};
    }
    if (key === 'not') {
      const result = walk(current.not, `${currentPath}/not`, depth + 1, locals);
      if (!result) return null;
      if (result.type.kind !== 'bool') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/not`, "not accepts only bool expressions");
      return {ast: {op: 'not', arg: result.ast}, type: {kind: 'bool'}};
    }
    if (key === 'if') {
      const args = current.if;
      if (!Array.isArray(args) || args.length !== 3) return block('DRAFT_EXPRESSION_INVALID', `${currentPath}/if`, "if requires [condition, then, else]");
      const condition = walk(args[0], `${currentPath}/if/0`, depth + 1, locals);
      const thenBranch = walk(args[1], `${currentPath}/if/1`, depth + 1, locals);
      const elseBranch = walk(args[2], `${currentPath}/if/2`, depth + 1, locals);
      if (!condition || !thenBranch || !elseBranch) return null;
      if (condition.type.kind !== 'bool') return block('DRAFT_TYPE_MISMATCH', `${currentPath}/if/0`, "An if condition must be a bool expression");
      if (!sameType(thenBranch.type, elseBranch.type)) return block('DRAFT_TYPE_MISMATCH', `${currentPath}/if`, "Both if branches must have the same type");
      return {ast: {op: 'if', condition: condition.ast, then: thenBranch.ast, else: elseBranch.ast}, type: thenBranch.type};
    }
    return block('DRAFT_EXPRESSION_INVALID', currentPath, `Unregistered expression operator ${key}`);
  };
  const result = walk(node, path, 0, locals);
  return {ast: result?.ast ?? null, type: result?.type ?? null, diagnostics};
}

const effectTypeMatches = (expressionType, fieldType) => sameType(expressionType, fieldType);


// ---------------------------------------------------------------------------
// v4 helpers：确定性访问矩阵 / recordRules / Presentation 引用校验（全部纯函数）。
// ---------------------------------------------------------------------------
const compareEntityRole = (left, right) => compareIds(left.entityId, right.entityId) || compareIds(left.roleId, right.roleId);

/**
 * O-R4：从草稿命令/查询**推导**访问矩阵，不手抄 ir.access 行。
 * 命令角色 -> read/create/update；查询角色 -> read；delete 无法从命令/查询推导（见 recordRules 校验）。
 * 输出按 (entityId, roleId) 确定性排序，operations 按固定业务顺序 read/create/update/delete。
 */
export function deriveDraftAccessMatrix({actions = [], queries = [], fields = new Map()} = {}) {
  const byKey = new Map();
  const bump = (entityId, roleId, operations) => {
    if (typeof entityId !== 'string' || !entityId.length || typeof roleId !== 'string' || !roleId.length) return;
    const key = entityId + '|' + roleId;
    if (!byKey.has(key)) byKey.set(key, {entityId, roleId, operations: new Set()});
    for (const operation of operations) byKey.get(key).operations.add(operation);
  };
  for (const action of arrayOf(actions)) for (const roleId of arrayOf(action.allowedRoles)) bump(action.entityId, roleId, ['read', 'create', 'update']);
  for (const query of arrayOf(queries)) {
    const source = fields.get?.(query.sourceFieldId);
    for (const roleId of arrayOf(query.allowedRoles)) bump(source?.entityId, roleId, ['read']);
  }
  return [...byKey.values()]
    .map(entry => ({entityId: entry.entityId, roleId: entry.roleId, operations: sortOperations(entry.operations)}))
    .sort(compareEntityRole);
}

const checkClosedObject = (add, value, path, objectId, required, optional = [], label = "This value") => {
  if (!isPlainObject(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, label + " must be a JSON object"); return false; }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) add('DRAFT_SCHEMA_INVALID', objectId, path + '/' + escapePointer(key), label + " does not allow field " + key);
  }
  for (const key of required) if (!Object.hasOwn(value, key)) add('DRAFT_SCHEMA_INVALID', objectId, path + '/' + escapePointer(key), label + " is missing required field " + key);
  return true;
};

/** role.recordRules 元素：{entityId, operations, scope:{kind:all}|{kind:own|partner, fieldId}}；拒绝 raw Odoo domain。 */
function checkRecordRule(rule, path, roleId, {add, entities, fields, seenScopes}) {
  if (!checkClosedObject(add, rule, path, roleId, ['entityId', 'operations', 'scope'], [], 'recordRule')) return null;
  if (!entities.has(rule.entityId)) add('DRAFT_REFERENCE_UNKNOWN', roleId, path + '/entityId', 'recordRule.entityId ' + String(rule.entityId) + " is not declared");
  const operations = [];
  if (!Array.isArray(rule.operations) || rule.operations.length < 1 || rule.operations.length > 4) {
    add('DRAFT_SCHEMA_INVALID', roleId, path + '/operations', "recordRule.operations requires 1..4 entries");
  } else {
    for (const [index, operation] of rule.operations.entries()) {
      if (!DRAFT_ACCESS_OPERATIONS.includes(operation)) add('DRAFT_ACCESS_OPERATION_INVALID', roleId, path + '/operations/' + index, "Operation " + String(operation) + " must be read|create|update|delete");
      else if (operations.includes(operation)) add('DRAFT_ACCESS_OPERATION_INVALID', roleId, path + '/operations/' + index, "Operation " + operation + " is duplicated");
      else operations.push(operation);
    }
  }
  const scope = rule.scope;
  let normalizedScope = null;
  if (!isPlainObject(scope)) {
    add('DRAFT_SCHEMA_INVALID', roleId, path + '/scope', "recordRule.scope must be a JSON object");
  } else if (!DRAFT_RECORD_SCOPE_KINDS.includes(scope.kind)) {
    add('DRAFT_ACCESS_SCOPE_INVALID', roleId, path + '/scope/kind', "scope.kind must be all|own|partner|allOf; raw Odoo domains are prohibited");
  } else if (scope.kind === 'all') {
    if (checkClosedObject(add, scope, path + '/scope', roleId, ['kind'], [], 'scope')) normalizedScope = {kind: 'all'};
  } else if (scope.kind === 'allOf') {
    if (checkClosedObject(add, scope, path + '/scope', roleId, ['kind', 'clauses'], [], 'scope')) {
      if (!Array.isArray(scope.clauses) || scope.clauses.length < 2) add('DRAFT_ACCESS_SCOPE_INVALID', roleId, path + '/scope/clauses', "allOf requires at least two clauses");
      else {
        const clauses = [];
        for (const [index, clause] of scope.clauses.entries()) {
          const clausePath = path + '/scope/clauses/' + index;
          if (!checkClosedObject(add, clause, clausePath, roleId, ['kind', 'fieldId'], ['rowField'], 'allOf clause')) continue;
          if (!['company', 'own', 'partner'].includes(clause.kind)) add('DRAFT_ACCESS_SCOPE_INVALID', roleId, clausePath + '/kind', "An allOf clause kind must be company|own|partner");
          const field = fields.get(clause.fieldId);
          if (!field) add('DRAFT_REFERENCE_UNKNOWN', roleId, clausePath + '/fieldId', 'scope.fieldId ' + String(clause.fieldId) + " is not declared");
          else if (field.entityId !== rule.entityId || field.type !== 'text') add('DRAFT_ACCESS_SCOPE_INVALID', roleId, clausePath + '/fieldId', "An allOf clause fieldId must be a text field on entity " + rule.entityId + "");
          else {
            let rowField;
            if (Object.hasOwn(clause, 'rowField')) {
              const mapping = clause.rowField;
              const rowPath = clausePath + '/rowField';
              if (checkClosedObject(add, mapping, rowPath, roleId, ['containerFieldId', 'elementFieldId'], [], 'rowField')) {
                const container = fields.get(mapping.containerFieldId);
                const element = container?.valueType?.elementType;
                if (typeof mapping.containerFieldId !== 'string' || container?.entityId !== rule.entityId || container.valueType?.kind !== 'list' || element?.kind !== 'record') {
                  add('DRAFT_ACCESS_SCOPE_INVALID', roleId, rowPath + '/containerFieldId', "rowField container must be a list(record) field on this entity");
                } else if (typeof mapping.elementFieldId !== 'string' || !element.fields.some(column => column.id === mapping.elementFieldId && column.valueType?.kind === 'text')) {
                  add('DRAFT_ACCESS_SCOPE_INVALID', roleId, rowPath + '/elementFieldId', "rowField element column must be a declared text field in the container");
                } else {
                  rowField = {containerFieldId: mapping.containerFieldId, elementFieldId: mapping.elementFieldId};
                }
              }
            }
            clauses.push({kind: clause.kind, fieldId: clause.fieldId, ...(rowField ? {rowField} : {})});
          }
        }
        if (clauses.length === scope.clauses.length) normalizedScope = {kind: 'allOf', clauses};
      }
    }
  } else {
    if (checkClosedObject(add, scope, path + '/scope', roleId, ['kind', 'fieldId'], ['rowField'], 'scope')) {
      const field = fields.get(scope.fieldId);
      if (!field) add('DRAFT_REFERENCE_UNKNOWN', roleId, path + '/scope/fieldId', 'scope.fieldId ' + String(scope.fieldId) + " is not declared");
      else if (field.entityId !== rule.entityId || field.type !== 'text') add('DRAFT_ACCESS_SCOPE_INVALID', roleId, path + '/scope/fieldId', "An own/partner/company fieldId must be a text field on entity " + rule.entityId + "");
      else {
        let rowField;
        if (Object.hasOwn(scope, 'rowField')) {
          const rowPath = path + '/scope/rowField';
          if (checkClosedObject(add, scope.rowField, rowPath, roleId, ['containerFieldId', 'elementFieldId'], [], 'rowField')) {
            const container = fields.get(scope.rowField.containerFieldId);
            const element = container?.valueType?.elementType;
            if (typeof scope.rowField.containerFieldId !== 'string' || container?.entityId !== rule.entityId || container.valueType?.kind !== 'list' || element?.kind !== 'record') {
              add('DRAFT_ACCESS_SCOPE_INVALID', roleId, rowPath + '/containerFieldId', "rowField container must be a list(record) field on this entity");
            } else if (typeof scope.rowField.elementFieldId !== 'string' || !element.fields.some(column => column.id === scope.rowField.elementFieldId && column.valueType?.kind === 'text')) {
              add('DRAFT_ACCESS_SCOPE_INVALID', roleId, rowPath + '/elementFieldId', "rowField element column must be a declared text field in the container");
            } else {
              rowField = {containerFieldId: scope.rowField.containerFieldId, elementFieldId: scope.rowField.elementFieldId};
            }
          }
        }
        normalizedScope = {kind: scope.kind, fieldId: scope.fieldId, ...(rowField ? {rowField} : {})};
      }
    }
  }
  if (typeof rule.entityId === 'string' && isPlainObject(scope) && typeof scope.kind === 'string') {
    const key = rule.entityId + '|' + scope.kind;
    if (seenScopes.has(key)) add('DRAFT_ACCESS_SCOPE_INVALID', roleId, path, "Only one recordRule is allowed per role, entity and kind (" + rule.entityId + '/' + scope.kind + ')');
    else seenScopes.add(key);
  }
  return normalizedScope && operations.length ? {entityId: rule.entityId, operations: sortOperations(operations), scope: normalizedScope} : null;
}

/** 角色授权面：命令/查询对象集合 + 访问操作集合（含 recordRules 声明的操作），用于 O-R3 单调性校验。 */
function roleAccessSurface({actions, queries, fields, roles}) {
  const surfaces = new Map([...roles.values()].map(role => [role.id, {objectIds: new Set(), accesses: new Set()}]));
  const touch = roleId => {
    if (!surfaces.has(roleId)) surfaces.set(roleId, {objectIds: new Set(), accesses: new Set()});
    return surfaces.get(roleId);
  };
  for (const action of actions) for (const roleId of arrayOf(action.allowedRoles)) touch(roleId).objectIds.add(action.id);
  for (const query of queries) for (const roleId of arrayOf(query.allowedRoles)) touch(roleId).objectIds.add(query.id);
  for (const entry of deriveDraftAccessMatrix({actions, queries, fields})) {
    for (const operation of entry.operations) touch(entry.roleId).accesses.add(entry.entityId + '|' + operation);
  }
  for (const role of roles.values()) for (const rule of arrayOf(role.recordRules)) for (const operation of arrayOf(rule.operations)) {
    touch(role.id).accesses.add(rule.entityId + '|' + operation);
  }
  return surfaces;
}

/**
 * Presentation.odoo 校验（O-R7/O-R8/O-R9/O-R10/O-R11）：ref 必须是 manifest 中存在的 xmlid 且
 * kind/model 匹配、菜单可见组沿祖先继承、报表格式与 report_type 一致、extension 视图拒绝。
 * 无固定 manifest 时 fail-closed（DRAFT_ODOO_MANIFEST_UNAVAILABLE），绝不 live 查询 Odoo。
 */
function validatePresentation(presentation, {add, entities, roles, queries, derivedAccess, manifestIndex, claim, draft}) {
  const fail = (code, objectId, path, message) => add(code, objectId || '', path || '', message);
  const requireGroups = role => {
    if (!arrayOf(role.odooGroups).length) {
      fail('DRAFT_PRESENTATION_ROLE_MISMATCH', role.id, role.path ?? '/roles', "Roles used in presentation must bind odooGroups to validate visibility");
      return [];
    }
    return arrayOf(role.odooGroups);
  };
  const checkRoleRefs = (entry, path, objectId) => {
    if (!Object.hasOwn(entry, 'roles')) return [];
    if (!Array.isArray(entry.roles) || !entry.roles.length || entry.roles.length > 16) {
      fail('DRAFT_SCHEMA_INVALID', objectId, path + '/roles', "roles must be an array of 1..16 declared role ids");
      return [];
    }
    const result = [];
    for (const [index, roleId] of entry.roles.entries()) {
      const role = roles.get(roleId);
      if (!role) { fail('DRAFT_REFERENCE_UNKNOWN', objectId, path + '/roles/' + index, "presentation references undeclared role " + String(roleId)); continue; }
      result.push(role);
    }
    return result;
  };
  const checkEntity = (entry, path, objectId, {required = true} = {}) => {
    if (!Object.hasOwn(entry, 'entityId')) {
      if (required) fail('DRAFT_SCHEMA_INVALID', objectId, path + '/entityId', "presentation binding is missing entityId");
      return null;
    }
    const entity = entities.get(entry.entityId);
    if (!entity) { fail('DRAFT_REFERENCE_UNKNOWN', objectId, path + '/entityId', 'entityId ' + String(entry.entityId) + " is not declared"); return null; }
    return entity;
  };
  const checkModel = (entity, model, objectId, path, detail) => {
    if (!entity || typeof entity.odooModel !== 'string' || typeof model !== 'string') return;
    if (model !== entity.odooModel) fail('DRAFT_ODOO_REF_MODEL_MISMATCH', objectId, path, detail + " model " + model + " does not match entity " + entity.id + '.odooModel ' + entity.odooModel + "");
  };
  const seenRefs = new Map();
  const claimRef = (kind, ref, path, objectId) => {
    const key = kind + ':' + ref;
    if (seenRefs.has(key)) fail('DRAFT_PRESENTATION_DUPLICATE_REF', objectId, path, 'presentation ' + kind + " reference " + ref + " duplicates " + seenRefs.get(key) + "");
    else seenRefs.set(key, path);
  };
  const lookup = (kind, ref, path, objectId) => {
    if (!isOdooXmlid(ref)) { fail('DRAFT_SCHEMA_INVALID', objectId, path, "ref must be an Odoo xmlid in <module>.<name> form; display names and integer ids are prohibited"); return null; }
    const entry = manifestIndex[kind].get(ref);
    if (entry) return entry;
    const other = DRAFT_PRESENTATION_ODOO_KEYS.find(kindName => kindName !== kind && manifestIndex[kindName].has(ref));
    fail(other ? 'DRAFT_ODOO_REF_KIND_MISMATCH' : 'DRAFT_ODOO_REF_UNKNOWN', objectId, path, other ? 'ref ' + ref + " is " + other + " instead of " + kind : "Manifest does not contain " + kind + " reference " + ref);
    return null;
  };
  if (!checkClosedObject(add, presentation, '/presentation', '', [], ['odoo','recordForm','approvalThreshold','activity','effects','surface'], 'presentation')) return;
  if (Object.hasOwn(presentation,'effects') && !validEffects(presentation.effects,draft,draft.sources)) {
    fail('DRAFT_SCHEMA_INVALID','','/presentation/effects','A requested interaction needs its original source and compatible query columns.');
  }
  if (Object.hasOwn(presentation,'surface') && !validSurface(presentation.surface,draft,draft.domain)) {
    fail('DRAFT_SCHEMA_INVALID','','/presentation/surface','Use a supported set of controls for the declared operations.');
  }
  if (Object.hasOwn(presentation,'activity') && (draft.domain!=='activity' || !validActivity(presentation.activity,draft))) {
    fail('DRAFT_SCHEMA_INVALID','','/presentation/activity','Invalid daily measure or interval bindings.');
  }
  if (Object.hasOwn(presentation,'recordForm') && !validRecordForm(presentation.recordForm,draft)) {
    fail('DRAFT_SCHEMA_INVALID','','/presentation/recordForm','Select typed columns on a declared record query.');
  }
  if (Object.hasOwn(presentation,'approvalThreshold')) {
    const rule=presentation.approvalThreshold;
    if(checkClosedObject(add,rule,'/presentation/approvalThreshold','',['submitId','approveId','quantityId','unit'],[],'approvalThreshold') &&
      (!['cent','piece'].includes(rule.unit) || rule.submitId===rule.approveId || ![rule.submitId,rule.approveId,rule.quantityId].every(isSafeSpaceId) ||
       !arrayOf(draft.actions).some(a=>a?.id===rule.submitId&&arrayOf(a.inputFields).some(f=>f?.id===rule.quantityId&&f.type==='integer')) ||
       !arrayOf(draft.actions).some(a=>a?.id===rule.approveId)))fail('DRAFT_REFERENCE_UNKNOWN','','/presentation/approvalThreshold','Select a numeric submission field and a separate approval action.');
  }
  if (!Object.hasOwn(presentation, 'odoo')) return;
  const odoo = presentation.odoo;
  if (!checkClosedObject(add, odoo, '/presentation/odoo', '', [], DRAFT_PRESENTATION_ODOO_KEYS, 'presentation.odoo')) return;
  let invalidShape = false;
  let total = 0;
  for (const key of DRAFT_PRESENTATION_ODOO_KEYS) {
    if (!Object.hasOwn(odoo, key)) continue;
    if (!Array.isArray(odoo[key])) { fail('DRAFT_SCHEMA_INVALID', '', '/presentation/odoo/' + key, "Bindings must be an array"); invalidShape = true; continue; }
    if (odoo[key].length > 16) fail('DRAFT_SCHEMA_INVALID', '', '/presentation/odoo/' + key, "Each presentation binding category allows at most 16 entries");
    total += odoo[key].length;
  }
  if (invalidShape) return;
  if (total === 0) { fail('DRAFT_SCHEMA_INVALID', '', '/presentation/odoo', "presentation.odoo must declare at least one of menus/actions/views/reports"); return; }
  if (total > 48) fail('DRAFT_SCHEMA_INVALID', '', '/presentation/odoo', "Total presentation bindings must not exceed 48");
  if (!manifestIndex) {
    fail('DRAFT_ODOO_MANIFEST_UNAVAILABLE', '', '/presentation/odoo', "The draft declares Odoo presentation references without an available pinned binding manifest; validation fails closed and does not query Odoo live");
    return;
  }
  const claimId = (entry, path) => {
    if (!isSafeSpaceId(entry.id)) fail('DRAFT_INVALID_ID', entry.id, path + '/id', "A presentation binding id must be a safe ID");
    else claim(entry.id, path + '/id', entry.id, 'presentation');
  };
  // ---- menus：菜单 -> action（可经 wrapper）-> 模型；可见性沿祖先菜单继承 ----
  for (const [index, menu] of (odoo.menus ?? []).entries()) {
    const path = '/presentation/odoo/menus/' + index;
    if (!checkClosedObject(add, menu, path, menu?.id, ['id', 'ref'], ['entityId', 'roles', 'actionRef'], 'menu')) continue;
    claimId(menu, path);
    const entry = lookup('menus', menu.ref, path + '/ref', menu.id);
    claimRef('menus', menu.ref, path + '/ref', menu.id);
    const entity = checkEntity(menu, path, menu.id, {required: false});
    if (Object.hasOwn(menu, 'actionRef')) {
      if (typeof menu.actionRef !== 'string' || !isOdooXmlid(menu.actionRef)) fail('DRAFT_SCHEMA_INVALID', menu.id, path + '/actionRef', "actionRef must be an Odoo xmlid");
      else if (entry?.action && entry.action.ref !== menu.actionRef) fail('DRAFT_PRESENTATION_MENU_ACTION_DANGLING', menu.id, path + '/actionRef', "Menu " + menu.ref + " binds to " + entry.action.ref + " in the manifest, which does not match declared actionRef " + menu.actionRef + "");
    }
    if (!entry) continue;
    const resolved = resolveMenuAction(manifestIndex, entry);
    if (!resolved.ok) fail(resolved.code, menu.id, path + '/ref', "Menu " + menu.ref + " action chain does not resolve to a window action");
    else checkModel(entity, resolved.resolved.model, menu.id, path + '/ref', "Menu " + menu.ref);
    const effective = menuEffectiveGroups(manifestIndex, menu.ref);
    for (const role of checkRoleRefs(menu, path, menu.id)) {
      const groups = requireGroups(role);
      if (!groups.length || !effective.size) continue;
      const closure = groupsImpliedClosure(manifestIndex, groups);
      if (![...closure].some(group => effective.has(group))) fail('DRAFT_PRESENTATION_ROLE_MISMATCH', role.id, path + '/roles', "Role " + role.id + " bound groups do not satisfy menu " + menu.ref + " effective visibility group closure");
    }
  }
  // ---- actions：同模型多动作是 presentation 变体；角色须有该实体的推导访问 ----
  const variants = new Map();
  for (const [index, action] of (odoo.actions ?? []).entries()) {
    const path = '/presentation/odoo/actions/' + index;
    if (!checkClosedObject(add, action, path, action?.id, ['id', 'ref', 'entityId'], ['variant', 'mode', 'roles', 'queryId'], 'action')) continue;
    claimId(action, path);
    const entry = lookup('actions', action.ref, path + '/ref', action.id);
    claimRef('actions', action.ref, path + '/ref', action.id);
    const entity = checkEntity(action, path, action.id);
    if (entry) {
      if (entry.kind !== 'window') fail('DRAFT_ODOO_REF_KIND_MISMATCH', action.id, path + '/ref', "presentation action permits only window actions; " + action.ref + " is " + entry.kind);
      else checkModel(entity, entry.model, action.id, path + '/ref', "Action " + action.ref);
    }
    if (Object.hasOwn(action, 'queryId') && !queries.has(action.queryId)) fail('DRAFT_REFERENCE_UNKNOWN', action.id, path + '/queryId', 'queryId ' + String(action.queryId) + " is not declared");
    if (Object.hasOwn(action, 'mode')) {
      if (typeof action.mode !== 'string' || !DRAFT_PRESENTATION_ACTION_MODES.includes(action.mode)) fail('DRAFT_SCHEMA_INVALID', action.id, path + '/mode', "mode must be " + DRAFT_PRESENTATION_ACTION_MODES.join('|'));
    }
    if (Object.hasOwn(action, 'variant')) {
      if (typeof action.variant !== 'string' || !action.variant.length || action.variant.length > 40) {
        fail('DRAFT_SCHEMA_INVALID', action.id, path + '/variant', "variant must be a business label of 1..40 characters");
      } else if (entity) {
        const key = entity.id + '|' + action.variant;
        if (variants.has(key)) fail('DRAFT_PRESENTATION_DUPLICATE_VARIANT', action.id, path + '/variant', "Only one declaration is allowed per entity and variant (" + entity.id + '/' + action.variant + ')');
        else variants.set(key, action.id);
      }
    }
    for (const role of checkRoleRefs(action, path, action.id)) {
      if (!entity) continue;
      if (!derivedAccess.has(entity.id + '|' + role.id)) fail('DRAFT_PRESENTATION_ROLE_MISMATCH', role.id, path + '/roles', "Role " + role.id + " has no derived access to entity " + entity.id + " and cannot declare this action visible");
    }
  }
  // ---- views：只允许 primary 视图；type/model 必须与 manifest 一致 ----
  for (const [index, view] of (odoo.views ?? []).entries()) {
    const path = '/presentation/odoo/views/' + index;
    if (!checkClosedObject(add, view, path, view?.id, ['id', 'ref', 'entityId', 'type', 'primary'], [], 'view')) continue;
    claimId(view, path);
    if (!DRAFT_PRESENTATION_VIEW_TYPES.includes(view.type)) fail('DRAFT_SCHEMA_INVALID', view.id, path + '/type', "view.type must be list|form");
    if (Object.hasOwn(view, 'primary')) {
      if (typeof view.primary !== 'boolean') fail('DRAFT_SCHEMA_INVALID', view.id, path + '/primary', "view.primary must be Boolean");
      else if (view.primary !== true) fail('DRAFT_PRESENTATION_VIEW_NOT_PRIMARY', view.id, path + '/primary', "Only primary views may be bound; extension views belong to the implementation layer");
    }
    const entry = lookup('views', view.ref, path + '/ref', view.id);
    claimRef('views', view.ref, path + '/ref', view.id);
    const entity = checkEntity(view, path, view.id);
    if (entry) {
      if (entry.mode !== 'primary') fail('DRAFT_PRESENTATION_VIEW_NOT_PRIMARY', view.id, path + '/ref', view.ref + " is an extension inherited view and cannot be bound");
      if (entry.type !== view.type) fail('DRAFT_ODOO_REF_KIND_MISMATCH', view.id, path + '/ref', "View " + view.ref + " has type " + entry.type + ", which does not match declared " + view.type + "");
      checkModel(entity, entry.model, view.id, path + '/ref', "View " + view.ref);
    }
  }
  // ---- reports：引用/实体/输出格式/角色可见性；模板细节留在工具层 ----
  for (const [index, report] of (odoo.reports ?? []).entries()) {
    const path = '/presentation/odoo/reports/' + index;
    if (!checkClosedObject(add, report, path, report?.id, ['id', 'ref', 'entityId', 'format'], ['roles'], 'report')) continue;
    claimId(report, path);
    if (!DRAFT_PRESENTATION_REPORT_FORMATS.includes(report.format)) fail('DRAFT_SCHEMA_INVALID', report.id, path + '/format', "report.format must be " + DRAFT_PRESENTATION_REPORT_FORMATS.join('|'));
    const entry = lookup('reports', report.ref, path + '/ref', report.id);
    claimRef('reports', report.ref, path + '/ref', report.id);
    const entity = checkEntity(report, path, report.id);
    if (entry) {
      // fail-closed：report action 必须带 Print 绑定（bindingModel 非空），否则 live Odoo 不会出现在模型 Print 菜单。
      if (!reportIsBound(entry)) fail('DRAFT_PRESENTATION_REPORT_UNBOUND', report.id, path + '/ref', "Report action " + report.ref + " has no Print binding in the pinned manifest (bindingModel=null); validation fails closed. Reference a bound report action for the same model and report content (non-null bindingModel)");
      checkModel(entity, entry.model, report.id, path + '/ref', "Report " + report.ref);
      const expectedFormat = reportFormatForType(entry.reportType);
      if (DRAFT_PRESENTATION_REPORT_FORMATS.includes(report.format) && report.format !== expectedFormat) {
        fail('DRAFT_PRESENTATION_FORMAT_INVALID', report.id, path + '/format', 'report_type ' + entry.reportType + " has format " + expectedFormat + ", which does not match declared " + report.format + "");
      }
      const reportGroups = new Set(arrayOf(entry.groups));
      for (const role of checkRoleRefs(report, path, report.id)) {
        const groups = requireGroups(role);
        if (!groups.length || !reportGroups.size) continue;
        const closure = groupsImpliedClosure(manifestIndex, groups);
        if (![...closure].some(group => reportGroups.has(group))) fail('DRAFT_PRESENTATION_ROLE_MISMATCH', role.id, path + '/roles', "Role " + role.id + " bound groups are outside report " + report.ref + " visibility group closure");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// validateDraft
// ---------------------------------------------------------------------------
function sourcesOf(draft) {
  return Array.isArray(draft?.sources) ? draft.sources : [];
}

/** Deterministic source-id assignment (missing ids become source.1, source.2, …). */
export function assignDraftSourceIds(sources) {
  const used = new Set(arrayOf(sources).map(source => source?.id).filter(id => typeof id === 'string' && id.length));
  let next = 1;
  return arrayOf(sources).map(source => {
    if (typeof source?.id === 'string' && source.id.length) return {id: source.id, kind: source.kind, text: source.text};
    let candidate = `source.${next}`;
    while (used.has(candidate)) { next += 1; candidate = `source.${next}`; }
    next += 1;
    used.add(candidate);
    return {id: candidate, kind: source?.kind, text: source?.text};
  });
}

/**
 * Validate a draft (P0-CONTRACT §2 + §2.1).
 * @param {object} draft
 * @param {{inputText?: string|null, requireProposedAssignment?: boolean, odooManifest?: object|null,
 *   trustedSources?: Map<string,{kind:string,text:string}>|null}} [options]
 *   提供 inputText 时强制“草稿 inputText 与 runner 输入逐字一致”。
 *   trustedSources 是**服务端来源包**的受信快照：仅 knowledge / imported 类来源允许非逐字正文，
 *   且正文必须与快照完全一致；用户类来源的逐字约束不放宽。
 */
export function validateDraft(draft, options = {}) {
  return validateDraftSchema(draft, options);
}

/** Native source metadata and optional overlay checks before behavior generation. */
export function validateDraftSourceMetadata(draft, {plannedActionIds = null, checkRoleBindings = false, checkBaseDeclarations = false, ...options} = {}) {
  return validateDraftSchema(draft, options, {sourceMetadataOnly: true, plannedActionIds, checkRoleBindings, checkBaseDeclarations});
}

function validateDraftSchema(draft, {inputText = null, requireProposedAssignment = false, odooManifest = PINNED_ODOO_MANIFEST, trustedSources = null} = {},
  {sourceMetadataOnly = false, plannedActionIds = null, checkRoleBindings = false, checkBaseDeclarations = false} = {}) {
  const trustedIndex = trustedSources instanceof Map ? trustedSources : null;
  const diagnostics = [];
  const add = (code, objectId, path, message) => diagnostics.push({code, objectId: objectId || '', path: path || '', message, severity: 'error'});
  // v4：固定 binding manifest 作为确定性输入（默认 repo fixture；显式 null = manifest 不可用，带引用时 fail-closed）。
  let manifestIndex = null;
  let manifestProblem = null;
  if (odooManifest === null) manifestProblem = "No pinned Odoo binding manifest was provided";
  else {
    const resolvedManifest = resolveOdooManifest(odooManifest);
    if (resolvedManifest.ok) manifestIndex = resolvedManifest.index;
    else manifestProblem = resolvedManifest.reason;
  }
  const jsonDiagnostics = inspectJSON(draft);
  if (jsonDiagnostics.length) {
    for (const item of jsonDiagnostics) add('DRAFT_SCHEMA_INVALID', item.objectId, item.path, item.message);
    return {valid: false, diagnostics};
  }
  if (!isPlainObject(draft)) {
    add('DRAFT_SCHEMA_INVALID', '', '', "Draft must be a JSON object");
    return {valid: false, diagnostics};
  }

  // ---- 通用闭合/标量检查 ---------------------------------------------------
  const closed = (value, path, objectId, required, optional = []) => {
    if (!isPlainObject(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, "This value must be a JSON object"); return false; }
    for (const key of Object.keys(value)) {
      if (!required.includes(key) && !optional.includes(key)) add('DRAFT_SCHEMA_INVALID', objectId, `${path}/${escapePointer(key)}`, `Draft does not allow field ${key}`);
    }
    for (const key of required) if (!Object.hasOwn(value, key)) add('DRAFT_SCHEMA_INVALID', objectId, `${path}/${escapePointer(key)}`, `Missing required field ${key}`);
    return true;
  };
  const str = (value, path, objectId, label, {max = 4000, min = 1, values = null, pattern = null} = {}) => {
    if (typeof value !== 'string') { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be a string`); return false; }
    if (textLength(value) < min) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must not be empty`); return false; }
    if (textLength(value) > max) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must not exceed ${max} characters`); return false; }
    if (values && !values.includes(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be one of ${values.join(' | ')}`); return false; }
    if (pattern && !pattern.test(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} has an invalid format`); return false; }
    return true;
  };
  const integer = (value, path, objectId, label) => {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be a safe integer`); return false; }
    return true;
  };
  const list = (value, path, objectId, label, {min = 0, max = 99} = {}) => {
    if (!Array.isArray(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be an array`); return false; }
    if (value.length < min || value.length > max) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} requires ${min}..${max} entries`); return false; }
    return true;
  };
  const safeId = (value, path, objectId, label) => {
    if (!isSafeSpaceId(value)) { add('DRAFT_INVALID_ID', objectId, path, `${label} must be a safe ID starting with a letter and containing only letters, digits and . - : _`); return false; }
    return true;
  };

  // ____ 顶层 ____
  closed(draft, '', draft.title || '', ['schema', 'title', 'sources', 'entities', 'actions', 'holes'],
    ['summary', 'domain', 'scope', 'roles', 'policyFacts', 'capabilities', 'invariants', 'knowledge', 'notes', 'inputText', 'clauses', 'queries', 'scenarios', 'trajectory', 'qualities', 'presentation', 'dslVersion', 'generation', 'configConditions']);
  str(draft.schema, '/schema', '', 'schema', {max: 80, values: [DRAFT_SCHEMA]});
  str(draft.title, '/title', '', 'title', {max: 120});
  if (Object.hasOwn(draft, 'summary')) str(draft.summary, '/summary', '', 'summary', {max: 400, min: 0});
  if (Object.hasOwn(draft, 'domain')) str(draft.domain, '/domain', '', 'domain', {max: 40, min: 0});
  if (Object.hasOwn(draft, 'inputText') && !str(draft.inputText, '/inputText', '', 'inputText', {max: 20000})) {
    // 已在 str 中报告。
  }
  if (Object.hasOwn(draft, 'clauses')) {
    if (list(draft.clauses, '/clauses', '', 'clauses', {min: 1, max: 64})) {
      draft.clauses.forEach((clause, index) => {
        const path = `/clauses/${index}`;
        if (!closed(clause, path, '', ['text', 'kind'], ['targetStage', 'interpretation', 'objectRefs'])) return;
        str(clause.text, `${path}/text`, '', 'clause.text', {max: 2000});
        str(clause.kind, `${path}/kind`, '', 'clause.kind', {max: 20, values: DRAFT_CLAUSE_KINDS});
        if (Object.hasOwn(clause, 'targetStage')) str(clause.targetStage, `${path}/targetStage`, '', 'clause.targetStage', {max: 20, values: ['interaction', 'behavior', 'system']});
        if (Object.hasOwn(clause, 'interpretation')) str(clause.interpretation, `${path}/interpretation`, '', 'clause.interpretation', {max: MAX_CLAUSE_INTERPRETATION_LENGTH, min: 0});
        if (Object.hasOwn(clause, 'objectRefs') && list(clause.objectRefs, `${path}/objectRefs`, '', 'clause.objectRefs', {min: 1, max: 16})) {
          clause.objectRefs.forEach((id, refIndex) => safeId(id, `${path}/objectRefs/${refIndex}`, '', 'clause object reference'));
        }
      });
    }
  }
  if (Object.hasOwn(draft, 'notes')) {
    if (list(draft.notes, '/notes', '', 'notes', {max: 8})) {
      draft.notes.forEach((note, index) => str(note, `/notes/${index}`, '', 'note', {max: 500}));
    }
  }
  if (Object.hasOwn(draft, 'scope')) {
    if (closed(draft.scope, '/scope', '', ['description'], ['deliveryCapabilities'])) {
      str(draft.scope.description, '/scope/description', '', 'scope.description', {max: 500});
      if (Object.hasOwn(draft.scope, 'deliveryCapabilities')) {
        if (list(draft.scope.deliveryCapabilities, '/scope/deliveryCapabilities', '', 'deliveryCapabilities', {max: 16})) {
          draft.scope.deliveryCapabilities.forEach((capability, index) => str(capability, `/scope/deliveryCapabilities/${index}`, '', 'deliveryCapability', {max: 80}));
        }
      }
    }
  }

  // ---- DSL-2（task-48）：语义版本 + generated 绑定契约声明 ----
  // 结构 schema 仍是 'aisep-rdl-space-draft/1'（旧 draft 兼容）；语义版本单独演进。
  if (Object.hasOwn(draft, 'dslVersion')) {
    str(draft.dslVersion, '/dslVersion', '', 'dslVersion', {max: 40, values: DSL_SEMANTICS_VERSIONS});
  }
  if (Object.hasOwn(draft, 'generation')) {
    const generation = draft.generation;
    if (!isPlainObject(generation)) {
      add('DRAFT_SCHEMA_INVALID', '', '/generation', "generation must be a JSON object");
    } else if (closed(generation, '/generation', '', ['schema', 'profileId', 'bindingPolicy'], ['bindingSource', 'evidence', 'bindingNotApplicableReason'])) {
      str(generation.schema, '/generation/schema', '', 'generation.schema', {max: 80, values: [DRAFT_GENERATION_SCHEMA]});
      str(generation.profileId, '/generation/profileId', '', 'generation.profileId', {max: 120});
      str(generation.bindingPolicy, '/generation/bindingPolicy', '', 'generation.bindingPolicy', {max: 20, values: GENERATION_BINDING_POLICIES});
      if (Object.hasOwn(generation, 'bindingSource')) {
        str(generation.bindingSource, '/generation/bindingSource', '', 'generation.bindingSource', {max: 20, values: GENERATION_BINDING_SOURCES});
      }
      if (Object.hasOwn(generation, 'bindingNotApplicableReason')) {
        str(generation.bindingNotApplicableReason, '/generation/bindingNotApplicableReason', '', 'generation.bindingNotApplicableReason', {max: 400});
      }
      if (Object.hasOwn(generation, 'evidence')) {
        if (closed(generation.evidence, '/generation/evidence', '', [], ['v3', 'v4'])) {
          for (const key of ['v3', 'v4']) {
            if (Object.hasOwn(generation.evidence, key)) str(generation.evidence[key], `/generation/evidence/${key}`, '', `generation.evidence.${key}`, {max: 20, values: GENERATION_EVIDENCE_VALUES});
          }
        }
      }
      // 生成契约要求语义版本 v2；handler/manual 草稿不声明 generation 时保持 legacy。
      if (draft.dslVersion !== DSL_SEMANTICS_VERSION) {
        add('DRAFT_SCHEMA_INVALID', '', '/dslVersion', "A draft with a generation contract must also declare dslVersion=" + DSL_SEMANTICS_VERSION + "; legacy drafts do not carry generation");
      }
    }
  }

  // ---- 全局 ID 登记 --------------------------------------------------------
  const claimed = new Map();
  const claim = (id, path, objectId, label, code = 'DRAFT_DUPLICATE_ID') => {
    if (typeof id !== 'string') return;
    if (claimed.has(id)) {
      add(code, objectId, path, `${label} ID ${id} duplicates ${claimed.get(id)}; every draft ID must be globally unique`);
      return;
    }
    claimed.set(id, label);
  };

  // ---- sources ----
  const sourceEntries = assignDraftSourceIds(sourcesOf(draft));
  if (list(draft.sources, '/sources', '', 'sources', {min: 1, max: 8})) {
    draft.sources.forEach((source, index) => {
      const path = `/sources/${index}`;
      if (!closed(source, path, source?.id, ['kind', 'text'], ['id'])) return;
      if (Object.hasOwn(source, 'id')) safeId(source.id, `${path}/id`, source.id, 'source id');
      str(source.kind, `${path}/kind`, source.id, 'source.kind', {max: 40, values: DRAFT_SOURCE_KINDS});
      str(source.text, `${path}/text`, source.id, 'source.text', {max: 20000});
      claim(sourceEntries[index].id, `${path}/id`, sourceEntries[index].id, 'source');
    });
    const texts = new Map();
    draft.sources.forEach((source, index) => {
      if (typeof source?.text !== 'string') return;
      if (texts.has(source.text)) add('DRAFT_SOURCE_DUPLICATE', source.id, `/sources/${index}/text`, `Original source text exactly duplicates /sources/${texts.get(source.text)}`);
      else texts.set(source.text, index);
    });
  }
  const sourceIds = new Set(sourceEntries.map(source => source.id));
  const allSourceIds = sourceEntries.map(source => source.id);
  const refSourceArray = (value, path, objectId, label) => {
    if (!Array.isArray(value)) { add('DRAFT_SCHEMA_INVALID', objectId, path, `${label} must be an array`); return; }
    value.forEach((id, index) => {
      if (!sourceIds.has(id)) add('DRAFT_REFERENCE_UNKNOWN', objectId, `${path}/${index}`, `${label} references undeclared source ${String(id)}`);
    });
  };
  const defaultBasis = () => [...allSourceIds];
  // Shared source checks run before behavior generation and in full validation.
  // Exact attribution is necessary but does not establish semantic entailment.
  const validateHoleDefaultBasis = (hole, index) => {
    if (!isPlainObject(hole)) return;
    const path = `/holes/${index}`;
    if (Object.hasOwn(hole, 'defaultOptionId') && !arrayOf(hole.options).some(option => option?.id === hole.defaultOptionId)) {
      add('DRAFT_REFERENCE_UNKNOWN', hole.id, `${path}/defaultOptionId`, 'The proposed default must reference an option in this hole');
    }
    const basis = hole.defaultOptionBasis, basisPath = `${path}/defaultOptionBasis`;
    if (requireProposedAssignment && (!hole.defaultOptionId || !basis)) {
      add('DRAFT_PROPOSED_ASSIGNMENT_MISSING', hole.id, path, 'Choose an explicit first-version option for every design choice and state its original-source or model-assumption basis');
    }
    if (basis !== undefined && closed(basis, basisPath, hole.id, ['kind', 'sourceRefs', 'rationale'], ['quote'])) {
      if (!hole.defaultOptionId) add('DRAFT_PROPOSED_ASSIGNMENT_MISSING', hole.id, path, 'A proposed default basis requires a specific option');
      str(basis.kind, `${basisPath}/kind`, hole.id, 'Basis kind', {values: ['explicit_source', 'model_assumption']});
      str(basis.rationale, `${basisPath}/rationale`, hole.id, 'Proposed default basis', {max: 300});
      if (list(basis.sourceRefs, `${basisPath}/sourceRefs`, hole.id, 'Related sources', {min: 1, max: 8})) {
        refSourceArray(basis.sourceRefs, `${basisPath}/sourceRefs`, hole.id, 'Related sources');
      }
      if (basis.kind === 'explicit_source' && (typeof basis.quote !== 'string' || !basis.quote.trim()
          || !sourceEntries.some(source => source.kind === 'user_stated' && arrayOf(basis.sourceRefs).includes(source.id)
            && source.text?.includes(basis.quote))
          || typeof inputText === 'string' && !inputText.includes(basis.quote))) {
        add('DRAFT_PROPOSED_SOURCE_MISMATCH', hole.id, `${basisPath}/quote`, 'A quote must occur verbatim in the referenced original user wording');
      }
    }
  };
  if (Object.hasOwn(draft, 'qualities') && list(draft.qualities, '/qualities', '', 'qualities', {max: 32})) {
    draft.qualities.forEach((quality, index) => {
      const path = `/qualities/${index}`;
      const id = quality?.id;
      if (!closed(quality, path, id, ['id', 'text', 'target', 'condition', 'verification', 'validationStage', 'sourceIds'])) return;
      safeId(id, `${path}/id`, id, 'quality id');
      claim(id, `${path}/id`, id, 'quality');
      str(quality.text, `${path}/text`, id, 'quality.text', {max: 800});
      str(quality.condition, `${path}/condition`, id, "Verification conditions, environment and workload", {max: 2000});
      str(quality.validationStage, `${path}/validationStage`, id, "Verification stage", {max: 40, values: ['stage.system-validation', 'stage.behavior']});
      if (list(quality.sourceIds, `${path}/sourceIds`, id, 'quality.sourceIds', {min: 1, max: 8})) refSourceArray(quality.sourceIds, `${path}/sourceIds`, id, 'quality.sourceIds');
      if (closed(quality.target, `${path}/target`, id, ['metric', 'operator', 'value', 'unit'])) {
        str(quality.target.metric, `${path}/target/metric`, id, "Metric", {max: 100});
        str(quality.target.operator, `${path}/target/operator`, id, "Comparison operator", {max: 4, values: ['eq', 'lt', 'lte', 'gt', 'gte']});
        integer(quality.target.value, `${path}/target/value`, id, "Target value");
        str(quality.target.unit, `${path}/target/unit`, id, "Unit", {max: 40});
      }
      if (closed(quality.verification, `${path}/verification`, id, ['method', 'procedure'])) {
        str(quality.verification.method, `${path}/verification/method`, id, "Verification method", {max: 24, values: ['measurement', 'test', 'inspection']});
        str(quality.verification.procedure, `${path}/verification/procedure`, id, "Verification steps and evidence to retain", {max: 2000});
      }
    });
  }
  for (const clause of arrayOf(draft.clauses).filter(clause => clause?.kind === 'quality')) {
    const matchingSources = clauseSourceIds(sourceEntries, clause.text);
    const canonical = Array.isArray(clause.objectRefs);
    const allQualities = arrayOf(draft.qualities);
    const refQualities = canonical ? allQualities.filter(quality => clause.objectRefs.includes(quality?.id)) : [];
    const related = refQualities.length
      ? refQualities
      : allQualities.filter(quality => arrayOf(quality?.sourceIds).some(id => matchingSources.includes(id)));
    const mapped = related.length > 0;
    const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[,，\s]/gu, '').replace(/(\d+)万/gu, (_, amount) => String(Number(amount) * 10000));
    const source = normalize(clause.text);
    const quantities = [...source.matchAll(/([0-9]+)(?:个)?(核|gib|gb|条|并发)/gu)].map(([, amount, unit]) => [amount, unit]);
    const procedureTerms = [['数据集', /data[- ]?sets?/iu], ['脚本', /scripts?/iu], ['报告', /reports?/iu]];
    if (canonical && mapped) {
      const combinedCoverage = related
        .map(quality => `${quality.text ?? ''} ${quality.condition ?? ''} ${quality.target?.value ?? ''} ${quality.target?.unit ?? ''}`)
        .join(' ');
      if (droppedQuantities(clause.text, combinedCoverage).length > 0) {
        add('DRAFT_QUALITY_CONDITION_UNGROUNDED', related[0].id, '/qualities/condition', `Quality verification conditions must retain the original quantities, units and workload: ${clause.text}`);
      }
      const combinedProcedure = related.map(quality => quality.verification?.procedure ?? '').join(' ');
      const termsMissing = procedureTerms.some(([term, english]) => source.includes(term) && !english.test(combinedProcedure));
      if (termsMissing) {
        add('DRAFT_QUALITY_PROCEDURE_UNGROUNDED', related[0].id, '/qualities/verification/procedure', `Quality verification method must retain the original measurement steps and evidence: ${clause.text}`);
      }
      for (const quality of related) {
        const procedure = normalize(quality.verification?.procedure);
        if (/^(?:适当|后续|稍后|待定|待补充)/u.test(procedure) || /^(?:later|to be determined|tbd)\b/iu.test(quality.verification?.procedure)) {
          add('DRAFT_QUALITY_PROCEDURE_UNGROUNDED', quality.id, '/qualities/verification/procedure', `Quality verification method must retain the original measurement steps and evidence: ${clause.text}`);
        }
      }
    } else {
      for (const quality of related) {
        const condition = normalize(quality.condition);
        const quantitiesMissing = quantities.length && !quantities.every(([amount, unit]) => new RegExp(`${amount}(?:个)?${unit === '条' ? '(?:条|项|行|记录)' : unit}`, 'u').test(condition));
        if (quantitiesMissing) {
          add('DRAFT_QUALITY_CONDITION_UNGROUNDED', quality.id, '/qualities/condition', `Quality verification conditions must retain the original quantities, units and workload: ${clause.text}`);
        }
        const procedure = normalize(quality.verification?.procedure);
        const termsMissing = procedureTerms.some(([term, english]) => source.includes(term) && !procedure.includes(term));
        if (termsMissing || /^(?:适当|后续|稍后|待定|待补充)/u.test(procedure) || canonical && /^(?:later|to be determined|tbd)\b/iu.test(quality.verification?.procedure)) {
          add('DRAFT_QUALITY_PROCEDURE_UNGROUNDED', quality.id, '/qualities/verification/procedure', `Quality verification method must retain the original measurement steps and evidence: ${clause.text}`);
        }
      }
    }
    if (!mapped) add('DRAFT_QUALITY_CONTRACT_MISSING', '', '/qualities', `A quality clause requires measurable metrics and verification conditions: ${clause.text}`);
  }

  // ---- P0-1：逐字来源 / 分句 / 覆盖（P0-CONTRACT §2.1） -------------------
  {
    const expectedInput = typeof inputText === 'string' ? inputText : null;
    const hasDraftInput = Object.hasOwn(draft, 'inputText');
    const hasDraftClauses = Object.hasOwn(draft, 'clauses');
    if (expectedInput !== null && !hasDraftInput) {
      add('DRAFT_INPUT_TEXT_MISMATCH', '', '/inputText', "Draft is missing inputText: a P0 draft must preserve the user's current wording verbatim");
    }
    if (hasDraftInput && expectedInput !== null && draft.inputText !== expectedInput) {
      add('DRAFT_INPUT_TEXT_MISMATCH', '', '/inputText', "Draft inputText does not exactly match this runner's input text");
    }
    if (hasDraftClauses && !hasDraftInput) {
      add('DRAFT_SCHEMA_INVALID', '', '/clauses', "clauses requires inputText for deterministic clause validation");
    }
    const verbatimInput = typeof draft.inputText === 'string' ? draft.inputText : expectedInput;
    if (typeof verbatimInput === 'string' && verbatimInput.length) {
      // 1) 每个 source.text 必须是 inputText 的逐字子串；受信来源包中的 knowledge / imported
      //    来源只允许与本次服务端快照的固定正文完全一致（不逐字放宽，也不凭空接受）。
      arrayOf(draft.sources).forEach((source, index) => {
        if (typeof source?.text !== 'string' || !source.text.length) return;
        if (verbatimInput.includes(source.text)) return;
        const trusted = trustedIndex?.get(source.id) ?? null;
        const trustedNonVerbatim = trusted && (trusted.kind === 'knowledge' || trusted.kind === 'imported');
        if (trustedNonVerbatim && trusted.text === source.text && (source.kind === 'knowledge' || source.kind === 'imported')) return;
        if (trustedNonVerbatim && trusted.text !== source.text) {
          add('DRAFT_SOURCE_REWRITTEN', source.id, `/sources/${index}/text`, `Source ${source.id} body differs from the current server source bundle; pinned reference text cannot be rewritten`);
          return;
        }
        add('DRAFT_SOURCE_NOT_VERBATIM', source.id, `/sources/${index}/text`, `Source ${source.id} text is not a verbatim excerpt of the user's original wording`);
      });
      // 2) clauses 必须与确定性切分完全一致（数量、顺序、逐字文本）。
      const split = splitInputClauses(verbatimInput);
      if (hasDraftInput && !hasDraftClauses) add('DRAFT_SCHEMA_INVALID', '', '/clauses', "A P0 draft must provide clauses carrying each clause's source obligations");
      if (hasDraftClauses && Array.isArray(draft.clauses)) {
        if (split.length === 0) add('DRAFT_SCHEMA_INVALID', '', '/inputText', "inputText contains no valid deterministic clauses; a delimiter alone is not a clause");
        const limit = Math.max(split.length, draft.clauses.length);
        for (let index = 0; index < limit; index += 1) {
          const expected = split[index];
          const clause = draft.clauses[index];
          if (!expected) {
            add('DRAFT_SOURCE_CLAUSES_MISMATCH', '', `/clauses/${index}`, `clauses has an extra clause at position ${index + 1}`);
            continue;
          }
          if (!isPlainObject(clause) || clause.text !== expected.text) {
            add('DRAFT_SOURCE_CLAUSES_MISMATCH', '', `/clauses/${index}/text`, `Clause ${index + 1} must exactly match the deterministic split; expected ${JSON.stringify(expected.text)}, received ${JSON.stringify(clause?.text)}`);
          }
        }
        // 3) 每个分句必须被至少一个 source 逐字覆盖。
        split.forEach((clause, index) => {
          const covering = clauseSourceIds(sourceEntries, clause.text);
          if (!covering.length) add('DRAFT_SOURCE_COVERAGE_INCOMPLETE', '', `/clauses/${index}`, `Clause ${JSON.stringify(clause.text)} has no source coverage; source.text must contain the exact clause`);
        });
      }
    }
  }

  const validateBaseDeclarations = !sourceMetadataOnly || checkBaseDeclarations;

  // ---- entities / fields ----
  const entities = new Map();
  const fields = new Map();
  const checkField = (field, path, {allowMinimum = true, allowDefault = true, allowSourceIds = true, objectId = '', allowList = true, allowLines = true} = {}) => {
    const required = ['id', 'type'];
    const optional = ['name', 'unit', 'default', 'minimum', 'sourceIds', 'element'];
    if (!closed(field, path, objectId || field?.id, required, optional)) return null;
    safeId(field.id, `${path}/id`, field.id, "Field id");
    if (Object.hasOwn(field, 'name')) str(field.name, `${path}/name`, field.id, "Field name", {max: 80});
    if (!DRAFT_FIELD_TYPES.includes(field.type)) { add('DRAFT_SCHEMA_INVALID', field.id, `${path}/type`, "field.type must be integer|bool|text|list"); return null; }
    if (field.type === 'list' && !allowList) { add('DRAFT_SCHEMA_INVALID', field.id, `${path}/type`, "list(record) fields are not allowed here"); return null; }
    let element;
    if (field.type === 'list') {
      if (!Object.hasOwn(field, 'element')) { add('DRAFT_SCHEMA_INVALID', field.id, `${path}/element`, "A list field must declare element.fields"); return null; }
      if (!closed(field.element, `${path}/element`, field.id, ['fields'])) return null;
      if (list(field.element.fields, `${path}/element/fields`, field.id, "List element fields", {minItems: 1, maxItems: 12})) {
        const seen = new Set();
        element = [];
        field.element.fields.forEach((elementField, elementIndex) => {
          const elementPath = `${path}/element/fields/${elementIndex}`;
          // A record can contain one layer of typed line items. The same
          // field contract is used for the command and its stored result.
          if(allowLines&&elementField?.type==='list'){
            const nested=checkField(elementField,elementPath,{allowMinimum:false,allowDefault:false,allowSourceIds:false,allowLines:false,objectId:field.id});
            if(!nested)return;
            if(seen.has(nested.id))add('DRAFT_DUPLICATE_ID',field.id,elementPath,'Duplicate list field');
            seen.add(nested.id);element.push({id:nested.id,name:nested.name,type:nested.type,element:nested.element});return;
          }
          if (!closed(elementField, elementPath, field.id, ['id', 'type'], ['name', 'unit'])) return;
          safeId(elementField.id, `${elementPath}/id`, field.id, 'element field id');
          if (seen.has(elementField.id)) add('DRAFT_DUPLICATE_ID', field.id, `${elementPath}/id`, `List element field ${elementField.id} is duplicated`);
          seen.add(elementField.id);
          if (!['integer', 'bool', 'text'].includes(elementField.type)) { add('DRAFT_SCHEMA_INVALID', field.id, `${elementPath}/type`, "Element field type must be integer|bool|text"); return; }
          if (Object.hasOwn(elementField, 'name')) str(elementField.name, `${elementPath}/name`, field.id, 'element field name', {max: 80});
          if (Object.hasOwn(elementField, 'unit')) {
            if (elementField.type !== 'integer') add('DRAFT_SCHEMA_INVALID', field.id, `${elementPath}/unit`, "Only integer element fields may declare unit");
            else str(elementField.unit, `${elementPath}/unit`, field.id, 'element unit', {max: 40});
          }
          element.push({id: elementField.id, name: elementField.name, type: elementField.type, unit: elementField.type === 'integer' ? (elementField.unit ?? '1') : undefined});
        });
      }
    } else if (Object.hasOwn(field, 'element')) {
      add('DRAFT_SCHEMA_INVALID', field.id, `${path}/element`, "Only list fields may declare element");
    }
    if (Object.hasOwn(field, 'unit')) {
      if (field.type !== 'integer') add('DRAFT_SCHEMA_INVALID', field.id, `${path}/unit`, "Only integer fields may declare unit");
      else str(field.unit, `${path}/unit`, field.id, "Field unit", {max: 40});
    }
    if (Object.hasOwn(field, 'default')) {
      if (!allowDefault) add('DRAFT_SCHEMA_INVALID', field.id, `${path}/default`, "Field defaults are not allowed here");
      else if (field.type === 'text') validateTextScalar(add, field.default, `${path}/default`, field.id, "Default value");
      else if (field.type === 'list') {
        if (!Array.isArray(field.default)) add('DRAFT_TYPE_MISMATCH', field.id, `${path}/default`, "A list field default must be an array");
        else {
          const elementIds = (element ?? []).map(entry => entry.id);
          field.default.forEach((entry, entryIndex) => {
            if (!isPlainObject(entry)) { add('DRAFT_TYPE_MISMATCH', field.id, `${path}/default/${entryIndex}`, "A list default record must be an object"); return; }
            const provided = Object.keys(entry);
            if (provided.length !== elementIds.length || elementIds.some(elementId => !provided.includes(elementId))) add('DRAFT_RECORD_FIELDS_MISMATCH', field.id, `${path}/default/${entryIndex}`, "A list default record must cover the exact element fields");
          });
        }
      } else validateScalar(add, field.default, `${path}/default`, field.id, "Default value");
      if (field.type === 'integer' && !Number.isSafeInteger(field.default)) add('DRAFT_TYPE_MISMATCH', field.id, `${path}/default`, "An integer field default must be a safe integer");
      if (field.type === 'bool' && typeof field.default !== 'boolean') add('DRAFT_TYPE_MISMATCH', field.id, `${path}/default`, "A bool field default must be Boolean");
    }
    if (Object.hasOwn(field, 'minimum')) {
      if (!allowMinimum) add('DRAFT_SCHEMA_INVALID', field.id, `${path}/minimum`, "Field minimum is not allowed here");
      else if (field.type !== 'integer') add('DRAFT_SCHEMA_INVALID', field.id, `${path}/minimum`, "Only integer fields may declare minimum");
      else integer(field.minimum, `${path}/minimum`, field.id, "Field minimum");
    }
    if (Object.hasOwn(field, 'sourceIds')) {
      if (!allowSourceIds) add('DRAFT_SCHEMA_INVALID', field.id, `${path}/sourceIds`, "sourceIds is not allowed here");
      else refSourceArray(field.sourceIds, `${path}/sourceIds`, field.id, "Field sourceIds");
    }
    const normalizedUnit = Object.hasOwn(field, 'unit') ? field.unit : (field.type === 'integer' ? '1' : undefined);
    return {
      id: field.id,
      name: Object.hasOwn(field, 'name') ? field.name : undefined,
      type: field.type,
      unit: normalizedUnit,
      element,
      valueType: fieldValueType(field.type, normalizedUnit, element),
      default: Object.hasOwn(field, 'default') ? field.default : undefined,
      minimum: Object.hasOwn(field, 'minimum') ? field.minimum : undefined,
      sourceIds: Array.isArray(field.sourceIds) ? [...field.sourceIds] : undefined,
    };
  };
  const registerField = (fieldMeta, entityId, path) => {
    if (!fieldMeta) return;
    claim(fieldMeta.id, `${path}/id`, fieldMeta.id, 'field');
    if (fields.has(fieldMeta.id)) return;
    fields.set(fieldMeta.id, {...fieldMeta, entityId});
  };
  if (validateBaseDeclarations && list(draft.entities, '/entities', '', 'entities', {min: 1, max: 12})) {
    draft.entities.forEach((entity, index) => {
      const path = `/entities/${index}`;
      if (!closed(entity, path, entity?.id, ['id', 'fields'], ['name', 'odooModel'])) return;
      safeId(entity.id, `${path}/id`, entity.id, "Entity id");
      claim(entity.id, `${path}/id`, entity.id, 'entity');
      if (Object.hasOwn(entity, 'name')) str(entity.name, `${path}/name`, entity.id, "Entity name", {max: 80});
      let odooModel;
      if (Object.hasOwn(entity, 'odooModel')) {
        if (typeof entity.odooModel !== 'string' || !/^[a-z0-9_]+(\.[a-z0-9_]+)*$/.test(entity.odooModel) || entity.odooModel.length > 80) {
          add('DRAFT_SCHEMA_INVALID', entity.id, `${path}/odooModel`, "entity.odooModel must be an Odoo model name, such as sale.order");
        } else if (!manifestIndex) {
          add('DRAFT_ODOO_MANIFEST_UNAVAILABLE', entity.id, `${path}/odooModel`, "entity.odooModel references an Odoo model without an available pinned binding manifest; validation fails closed and does not query Odoo live");
        } else if (!manifestIndex.models.has(entity.odooModel)) {
          add('DRAFT_ODOO_REF_UNKNOWN', entity.id, `${path}/odooModel`, `Manifest does not contain model ${entity.odooModel}`);
        } else odooModel = entity.odooModel;
      }
      if (list(entity.fields, `${path}/fields`, entity.id, "Entity fields", {min: 1, max: 12})) {
        entity.fields.forEach((field, fieldIndex) => {
          registerField(checkField(field, `${path}/fields/${fieldIndex}`, {objectId: entity.id}), entity.id, `${path}/fields/${fieldIndex}`);
        });
      }
      entities.set(entity.id, {id: entity.id, name: Object.hasOwn(entity, 'name') ? entity.name : undefined, ...(odooModel ? {odooModel} : {})});
    });
  }

  // ---- roles（v4：可选 Odoo 组绑定 / 用户类型 / recordRules；旧草稿仍只有 id/name） ----
  const roles = validateBaseDeclarations ? checkRoles({entities, fields}) : null;
  if (sourceMetadataOnly) {
    if (checkRoleBindings && !validateBaseDeclarations) checkRoles();
    arrayOf(draft.holes).forEach(validateHoleDefaultBasis);
    if (diagnostics.length === 0 && plannedActionIds) checkDeclarationActionOverlays();
    return {valid: diagnostics.length === 0, diagnostics};
  }

  function checkRoles(recordRuleContext) {
    const roles = new Map();
    const boundGroups = new Map();
    if (Object.hasOwn(draft, 'roles')) {
      if (list(draft.roles, '/roles', '', 'roles', {max: 8})) {
        draft.roles.forEach((role, index) => {
          const path = `/roles/${index}`;
          if (!closed(role, path, role?.id, ['id'], ['name', ...DRAFT_ROLE_EXTENSION_KEYS])) return;
          safeId(role.id, `${path}/id`, role.id, "Role id");
          claim(role.id, `${path}/id`, role.id, 'role');
          if (Object.hasOwn(role, 'name')) str(role.name, `${path}/name`, role.id, "Role name", {max: 80});
          const meta = {id: role.id, name: Object.hasOwn(role, 'name') ? role.name : undefined, path};
          if (Object.hasOwn(role, 'odooGroups')) {
            const groups = [];
            if (list(role.odooGroups, `${path}/odooGroups`, role.id, 'role.odooGroups', {min: 1, max: 4})) {
              role.odooGroups.forEach((xmlid, groupIndex) => {
                const groupPath = `${path}/odooGroups/${groupIndex}`;
                if (typeof xmlid !== 'string' || !isOdooXmlid(xmlid)) {
                  add('DRAFT_SCHEMA_INVALID', role.id, groupPath, "Odoo groups require xmlids (<module>.<name>); display names and database ids are prohibited");
                  return;
                }
                if (!manifestIndex) add('DRAFT_ODOO_MANIFEST_UNAVAILABLE', role.id, groupPath, "role.odooGroups references Odoo groups without an available pinned binding manifest; validation fails closed and does not query Odoo live");
                else if (!manifestIndex.groups.has(xmlid)) add('DRAFT_ODOO_REF_UNKNOWN', role.id, groupPath, `Manifest does not contain group ${xmlid}`);
                else if (groups.includes(xmlid)) add('DRAFT_ROLE_GROUP_DUPLICATE', role.id, groupPath, `Role ${role.id} repeats group binding ${xmlid}`);
                else groups.push(xmlid);
              });
            }
            if (groups.length) meta.odooGroups = groups;
          }
          if (Object.hasOwn(role, 'userType')) {
            if (str(role.userType, `${path}/userType`, role.id, 'role.userType', {max: 20, values: DRAFT_ROLE_USER_TYPES})) meta.userType = role.userType;
            if (!manifestIndex) add('DRAFT_ODOO_MANIFEST_UNAVAILABLE', role.id, `${path}/userType`, "role.userType requires a pinned binding manifest to validate group implications; validation fails closed");
          }
          if (Object.hasOwn(role, 'privilege')) {
            if (str(role.privilege, `${path}/privilege`, role.id, 'role.privilege', {max: 80})) meta.privilege = role.privilege;
          }
          if (recordRuleContext && Object.hasOwn(role, 'recordRules')) {
            const rules = [];
            if (list(role.recordRules, `${path}/recordRules`, role.id, 'role.recordRules', {max: 8})) {
              const seenScopes = new Set();
              role.recordRules.forEach((rule, ruleIndex) => {
                const normalized = checkRecordRule(rule, `${path}/recordRules/${ruleIndex}`, role.id, {add, ...recordRuleContext, seenScopes});
                if (normalized) rules.push(normalized);
              });
            }
            if (rules.length) meta.recordRules = rules;
          }
          roles.set(role.id, meta);
        });
      }
    }
    // O-R1：v4.0 一个 Odoo 组最多绑定一个 AISEP 角色。
    for (const role of roles.values()) {
      for (const xmlid of arrayOf(role.odooGroups)) {
        if (boundGroups.has(xmlid) && boundGroups.get(xmlid) !== role.id) {
          add('DRAFT_ROLE_GROUP_DUPLICATE', role.id, `${role.path}/odooGroups`, `Odoo group ${xmlid} is already bound to role ${boundGroups.get(xmlid)}; v4.0 permits at most one AISEP role per group`);
        } else boundGroups.set(xmlid, role.id);
      }
    }
    // O-R2：userType（缺省 internal）必须与绑定组的传递蕴含一致。
    for (const role of roles.values()) {
      const userType = role.userType ?? 'internal';
      const marker = USER_TYPE_MARKERS[userType];
      const groups = arrayOf(role.odooGroups);
      if (!marker) continue;
      if (Object.hasOwn(role, 'userType') && !groups.length) { add('DRAFT_ROLE_USER_TYPE_MISMATCH', role.id, `${role.path}/userType`, "A role declaring userType must bind odooGroups so its user type can be validated"); continue; }
      if (!manifestIndex || !groups.length) continue;
      const closure = groupsImpliedClosure(manifestIndex, groups);
      if (!closure.has(marker)) add('DRAFT_ROLE_USER_TYPE_MISMATCH', role.id, role.path, `Role ${role.id} has userType=${userType}, but its bound group closure does not imply ${marker}`);
    }
    return roles;
  }

  // ---- actions ----
  const actions = new Map();
  const inputFieldIndex = new Map();
  if (list(draft.actions, '/actions', '', 'actions', {min: 1, max: 24})) {
    draft.actions.forEach((action, index) => {
      const path = `/actions/${index}`;
      if (!closed(action, path, action?.id, ['id', 'entityId', 'inputFields', 'effects'], ['name', 'allowedRoles', 'guard', 'notices', 'denialMessages'])) return;
      safeId(action.id, `${path}/id`, action.id, 'action id');
      claim(action.id, `${path}/id`, action.id, 'action');
      if (Object.hasOwn(action, 'name')) str(action.name, `${path}/name`, action.id, 'action name', {max: 80});
      if (!entities.has(action.entityId)) add('DRAFT_REFERENCE_UNKNOWN', action.id, `${path}/entityId`, `action.entityId ${String(action.entityId)} is not declared`);
      const inputs = new Map();
      if (list(action.inputFields, `${path}/inputFields`, action.id, 'action inputFields', {max: 16})) {
        action.inputFields.forEach((field, fieldIndex) => {
          const fieldPath = `${path}/inputFields/${fieldIndex}`;
          const meta = checkField(field, fieldPath, {allowMinimum: true, allowDefault: false, allowSourceIds: false, allowLines: false, objectId: action.id});
          if (!meta) return;
          claim(meta.id, `${fieldPath}/id`, meta.id, 'inputField', 'DRAFT_DUPLICATE_INPUT_ID');
          if (inputFieldIndex.has(meta.id)) add('DRAFT_DUPLICATE_INPUT_ID', meta.id, `${fieldPath}/id`, `Input field ID ${meta.id} is duplicated in the draft; action input field ids must be globally unique`);
          inputFieldIndex.set(meta.id, {...meta, actionId: action.id});
          if (inputs.has(meta.id)) add('DRAFT_DUPLICATE_INPUT_ID', meta.id, `${fieldPath}/id`, `Action ${action.id} repeats input field ${meta.id}`);
          inputs.set(meta.id, {...meta, actionId: action.id});
        });
      }
      const allowedRoles = [];
      if (Object.hasOwn(action, 'allowedRoles')) {
        if (list(action.allowedRoles, `${path}/allowedRoles`, action.id, 'action allowedRoles', {max: 16})) {
          action.allowedRoles.forEach((roleId, roleIndex) => {
            if (!roles.has(roleId)) add('DRAFT_REFERENCE_UNKNOWN', action.id, `${path}/allowedRoles/${roleIndex}`, `action.allowedRoles references undeclared role ${String(roleId)}`);
            else allowedRoles.push(roleId);
          });
        }
      }
      if (Object.hasOwn(action, 'notices') && list(action.notices, `${path}/notices`, action.id, "Command result notices", {max: 8})) {
        action.notices.forEach((notice, index) => {
          const noticePath = `${path}/notices/${index}`;
          if (!closed(notice, noticePath, action.id, ['status', 'condition', 'message'])) return;
          str(notice.status, `${noticePath}/status`, action.id, "Result status", {max: 8, values: ['allowed', 'denied']});
          str(notice.message, `${noticePath}/message`, action.id, "Business notice", {max: 300});
          if (notice.condition !== null) {
            const compiled = compileExpression(notice.condition, {fields, inputs, path: `${noticePath}/condition`, objectId: action.id, add});
            if (compiled.ast && compiled.type.kind !== 'bool') add('DRAFT_TYPE_MISMATCH', action.id, `${noticePath}/condition`, "A notice condition must be Boolean");
          }
        });
      }
      let guard = null;
      if (Object.hasOwn(action, 'guard') && action.guard !== null) {
        const compiled = compileExpression(action.guard, {fields, inputs, path: `${path}/guard`, objectId: action.id, add});
        if (compiled.ast) {
          if (compiled.type?.kind !== 'bool') add('DRAFT_TYPE_MISMATCH', action.id, `${path}/guard`, "action.guard must be a bool expression");
          else guard = compiled.ast;
        }
      }
      if(Object.hasOwn(action,'denialMessages')){
        const key=`${path}/denialMessages`,labels=action.denialMessages;
        if(list(labels,key,action.id,'Ordered denial labels',{min:9,max:33})){
          if(Object.hasOwn(action,'notices')||!guardChecks(guard,labels.length)||labels.filter(Boolean).length<9)
            add('DRAFT_SCHEMA_INVALID',action.id,key,'Use only ordered labels for the corresponding lazy guard, not additional notices');
          labels.forEach((text,i)=>{if(text!==null)str(text,`${key}/${i}`,action.id,'Business notice',{max:300});});
        }
      }
      const effects = [];
      if (list(action.effects, `${path}/effects`, action.id, 'action effects', {min: 1, max: 12})) {
        const seen = new Set();
        action.effects.forEach((effect, effectIndex) => {
          const effectPath = `${path}/effects/${effectIndex}`;
          if (!closed(effect, effectPath, action.id, ['fieldId', 'expr'])) return;
          const target = fields.get(effect.fieldId);
          if (!target) { add('DRAFT_REFERENCE_UNKNOWN', action.id, `${effectPath}/fieldId`, `Effect target field ${String(effect.fieldId)} is not declared`); return; }
          if (seen.has(effect.fieldId)) add('DRAFT_SCHEMA_INVALID', action.id, `${effectPath}/fieldId`, `The same action cannot assign field ${effect.fieldId} more than once`);
          seen.add(effect.fieldId);
          const targetValueType = target.valueType ?? fieldValueType(target.type, target.unit, target.element);
          const appendRecordTarget = targetValueType?.kind === 'list' && targetValueType.elementType?.kind === 'record'
            ? {fieldId: effect.fieldId, elementType: targetValueType.elementType}
            : null;
          const compiled = compileExpression(effect.expr, {fields, inputs, path: `${effectPath}/expr`, objectId: action.id, add, appendRecordTarget});
          if (!compiled.ast) return;
          if (!effectTypeMatches(compiled.type, targetValueType)) {
            add('DRAFT_TYPE_MISMATCH', action.id, `${effectPath}/expr`, `Effect expression type must equal the type of target field ${effect.fieldId}`);
            return;
          }
          effects.push({fieldId: effect.fieldId, ast: compiled.ast});
        });
      }
      actions.set(action.id, {
        id: action.id,
        name: Object.hasOwn(action, 'name') ? action.name : undefined,
        entityId: action.entityId,
        inputFields: [...inputs.values()],
        allowedRoles,
        guard,
        effects,
      });
    });
    // 每个动作至少一个 effect（§2 硬性规则）。
    for (const action of actions.values()) {
      if (!action.effects.length) add('DRAFT_ACTION_NO_EFFECT', action.id, '/actions', `Action ${action.id} has no effects; read-only queries must not be declared as actions`);
    }
  }

  // 新增输入字段全局索引：不同选项可声明同名但类型必须一致（§2 本轮能力边界）。
  const overlayInputIndex = new Map();

  // ---- capabilities / policyFacts ----
  const capabilities = new Map();
  const checkCapability = (capability, path, objectId, knownFields) => {
    if (!closed(capability, path, objectId || capability?.id, ['id', 'kind'], ['targetId', 'fact', 'audience'])) return null;
    safeId(capability.id, `${path}/id`, capability.id, 'capability id');
    if (!DRAFT_CAPABILITY_KINDS.includes(capability.kind)) add('DRAFT_SCHEMA_INVALID', capability.id, `${path}/kind`, "capability.kind is outside the allowed set");
    if (Object.hasOwn(capability, 'targetId') && typeof capability.targetId === 'string') {
      const targetOk = entities.has(capability.targetId) || knownFields.has(capability.targetId);
      if (!targetOk) add('DRAFT_REFERENCE_UNKNOWN', capability.id, `${path}/targetId`, `capability.targetId ${capability.targetId} is not a declared entity or field`);
    } else if (Object.hasOwn(capability, 'targetId')) add('DRAFT_SCHEMA_INVALID', capability.id, `${path}/targetId`, "capability.targetId must be a string");
    if (Object.hasOwn(capability, 'fact')) {
      if (typeof capability.fact !== 'string' || !knownFields.has(capability.fact)) add('DRAFT_REFERENCE_UNKNOWN', capability.id, `${path}/fact`, `capability.fact ${String(capability.fact)} is not declared`);
    }
    if (Object.hasOwn(capability, 'audience')) str(capability.audience, `${path}/audience`, capability.id, 'capability.audience', {max: 120});
    return {id: capability.id, kind: capability.kind, targetId: capability.targetId, fact: capability.fact, audience: capability.audience};
  };
  const checkPolicyFact = (fact, path, objectId, {knownSourceIds = true} = {}) => {
    if (!closed(fact, path, objectId || fact?.name, ['name', 'value'], ['sourceId', 'axisId'])) return null;
    str(fact.name, `${path}/name`, objectId || fact?.name, 'policyFact.name', {max: 80, pattern: /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/});
    validateScalar(add, fact.value, `${path}/value`, objectId || fact?.name, 'policyFact.value');
    if (Object.hasOwn(fact, 'sourceId') && knownSourceIds && !sourceIds.has(fact.sourceId)) add('DRAFT_REFERENCE_UNKNOWN', objectId || fact?.name, `${path}/sourceId`, `policyFact.sourceId ${String(fact.sourceId)} is not declared`);
    if (Object.hasOwn(fact, 'axisId') && (typeof fact.axisId !== 'string' || !CONFIG_AXIS_IDS.includes(fact.axisId))) add('DRAFT_CONFIG_AXIS_UNKNOWN', objectId || fact?.name, `${path}/axisId`, `policyFact.axisId ${String(fact.axisId)} is not a registered configuration axis (${CONFIG_AXIS_IDS.join('|')})`);
    return {name: fact.name, value: fact.value, sourceId: fact.sourceId, axisId: Object.hasOwn(fact, 'axisId') ? fact.axisId : undefined};
  };
  if (Object.hasOwn(draft, 'capabilities')) {
    if (list(draft.capabilities, '/capabilities', '', 'capabilities', {max: 12})) {
      draft.capabilities.forEach((capability, index) => {
        const path = `/capabilities/${index}`;
        const meta = checkCapability(capability, path, '', fields);
        if (!meta) return;
        claim(meta.id, `${path}/id`, meta.id, 'capability');
        if (capabilities.has(meta.id)) return;
        capabilities.set(meta.id, meta);
      });
    }
  }
  const policyFacts = new Map();
  if (Object.hasOwn(draft, 'policyFacts')) {
    if (list(draft.policyFacts, '/policyFacts', '', 'policyFacts', {max: 16})) {
      draft.policyFacts.forEach((fact, index) => {
        const path = `/policyFacts/${index}`;
        const meta = checkPolicyFact(fact, path, '');
        if (!meta) return;
        claim(meta.name, `${path}/name`, meta.name, 'policyFact', 'DRAFT_DUPLICATE_ID');
        if (policyFacts.has(meta.name)) add('DRAFT_DUPLICATE_ID', meta.name, `${path}/name`, `policyFact name ${meta.name} is duplicated`);
        policyFacts.set(meta.name, meta);
      });
    }
  }

  // ---- configConditions（P0-2：结构化配置轴；可选，旧 draft 不产生新键） ----
  const configConditions = [];
  const configConditionIds = new Set();
  if (Object.hasOwn(draft, 'configConditions')) {
    if (list(draft.configConditions, '/configConditions', '', 'configConditions', {max: 16})) {
      const seenAxes = new Set();
      draft.configConditions.forEach((condition, index) => {
        const path = `/configConditions/${index}`;
        const id = condition?.id;
        if (!closed(condition, path, id, ['id', 'axisId', 'enabled'], ['sourceIds', 'invariantIds', 'actionIds', 'entityIds', 'fieldIds', 'note'])) return;
        safeId(id, `${path}/id`, id, 'configCondition id');
        claim(id, `${path}/id`, id, 'configCondition');
        configConditionIds.add(id);
        if (typeof condition.axisId !== 'string' || !CONFIG_AXIS_IDS.includes(condition.axisId)) {
          add('DRAFT_CONFIG_AXIS_UNKNOWN', id, `${path}/axisId`, `configCondition.axisId ${String(condition.axisId)} is not a registered configuration axis (${CONFIG_AXIS_IDS.join('|')}); configuration dimensions cannot be invented`);
        } else if (seenAxes.has(condition.axisId)) {
          add('DRAFT_SCHEMA_INVALID', id, `${path}/axisId`, `Configuration axis ${condition.axisId} is duplicated; declare only one configCondition per axis`);
        } else seenAxes.add(condition.axisId);
        if (typeof condition.enabled !== 'boolean') add('DRAFT_SCHEMA_INVALID', id, `${path}/enabled`, "configCondition.enabled must be Boolean");
        if (Object.hasOwn(condition, 'sourceIds')) refSourceArray(condition.sourceIds, `${path}/sourceIds`, id, 'configCondition.sourceIds');
        if (Object.hasOwn(condition, 'note')) str(condition.note, `${path}/note`, id, 'configCondition.note', {max: 300, min: 0});
        for (const [key, table, label] of [['actionIds', actions, 'action'], ['entityIds', entities, 'entity'], ['fieldIds', fields, 'field']]) {
          if (!Object.hasOwn(condition, key)) continue;
          if (!Array.isArray(condition[key])) { add('DRAFT_SCHEMA_INVALID', id, `${path}/${key}`, `configCondition.${key} must be an array`); continue; }
          condition[key].forEach((refId, refIndex) => {
            if (typeof refId !== 'string' || !table.has(refId)) add('DRAFT_REFERENCE_UNKNOWN', id, `${path}/${key}/${refIndex}`, `configCondition.${key} references undeclared ${label} ${String(refId)}`);
          });
        }
        if (Object.hasOwn(condition, 'invariantIds') && !Array.isArray(condition.invariantIds)) add('DRAFT_SCHEMA_INVALID', id, `${path}/invariantIds`, "configCondition.invariantIds must be an array");
        configConditions.push(condition);
      });
    }
  }

  // ---- invariants ----
  const invariants = [];
  if (Object.hasOwn(draft, 'invariants')) {
    if (list(draft.invariants, '/invariants', '', 'invariants', {max: 8})) {
      draft.invariants.forEach((invariant, index) => {
        const path = `/invariants/${index}`;
        if (!closed(invariant, path, invariant?.id, ['id', 'condition'], ['text', 'kind', 'axisId', 'configConditionId', 'violationPolicy', 'sourceIds'])) return;
        safeId(invariant.id, `${path}/id`, invariant.id, 'invariant id');
        claim(invariant.id, `${path}/id`, invariant.id, 'invariant');
        if (Object.hasOwn(invariant, 'text')) str(invariant.text, `${path}/text`, invariant.id, 'invariant.text', {max: 300, min: 0});
        // P0-2：结构化 invariant 元数据（可选；缺省 = legacy 业务不变量，不产生新键）。
        if (Object.hasOwn(invariant, 'kind')) str(invariant.kind, `${path}/kind`, invariant.id, 'invariant.kind', {max: 30, values: INVARIANT_KINDS});
        if (Object.hasOwn(invariant, 'axisId') && (typeof invariant.axisId !== 'string' || !CONFIG_AXIS_IDS.includes(invariant.axisId))) add('DRAFT_CONFIG_AXIS_UNKNOWN', invariant.id, `${path}/axisId`, `invariant.axisId ${String(invariant.axisId)} is not a registered configuration axis (${CONFIG_AXIS_IDS.join('|')})`);
        if (Object.hasOwn(invariant, 'configConditionId') && (typeof invariant.configConditionId !== 'string' || !configConditionIds.has(invariant.configConditionId))) add('DRAFT_REFERENCE_UNKNOWN', invariant.id, `${path}/configConditionId`, `invariant.configConditionId ${String(invariant.configConditionId)} is not declared in configConditions`);
        if (Object.hasOwn(invariant, 'violationPolicy')) str(invariant.violationPolicy, `${path}/violationPolicy`, invariant.id, 'invariant.violationPolicy', {max: 20, values: INVARIANT_VIOLATION_POLICIES});
        if (Object.hasOwn(invariant, 'sourceIds')) refSourceArray(invariant.sourceIds, `${path}/sourceIds`, invariant.id, 'invariant.sourceIds');
        const compiled = compileExpression(invariant.condition, {fields, inputs: new Map(), path: `${path}/condition`, objectId: invariant.id, add});
        if (!compiled.ast) return;
        if (compiled.type?.kind !== 'bool') add('DRAFT_TYPE_MISMATCH', invariant.id, `${path}/condition`, "invariant.condition must be a bool expression");
        const fieldId = firstFieldId(compiled.ast);
        if (!fieldId) { add('DRAFT_INVARIANT_FIELD_REQUIRED', invariant.id, `${path}/condition`, "An invariant must reference at least one field so its owning entity can be derived"); return; }
        invariants.push({id: invariant.id, text: Object.hasOwn(invariant, 'text') ? invariant.text : undefined, ast: compiled.ast, fieldId, entityId: fields.get(fieldId)?.entityId, ...(Object.hasOwn(invariant, 'kind') ? {kind: invariant.kind} : {}), ...(Object.hasOwn(invariant, 'axisId') ? {axisId: invariant.axisId} : {}), ...(Object.hasOwn(invariant, 'configConditionId') ? {configConditionId: invariant.configConditionId} : {}), ...(Object.hasOwn(invariant, 'violationPolicy') ? {violationPolicy: invariant.violationPolicy} : {}), ...(Object.hasOwn(invariant, 'sourceIds') ? {sourceIds: [...invariant.sourceIds]} : {})});
      });
    }
  }

  // P0-2：configCondition.invariantIds 必须引用已声明 invariant（跨块引用，在 invariants 解析后校验）。
  for (const [conditionIndex, condition] of configConditions.entries()) {
    for (const [refIndex, invariantId] of arrayOf(condition.invariantIds).entries()) {
      if (!invariants.some(invariant => invariant.id === invariantId)) add('DRAFT_REFERENCE_UNKNOWN', condition.id, `/configConditions/${conditionIndex}/invariantIds/${refIndex}`, `configCondition.invariantIds references undeclared invariant ${String(invariantId)}`);
    }
  }

  const wholeShipment = /整单齐备|整单发货|整单履约|整批发货|整单一次性/u;
  const partialShipment = /分批(?:发货|交付|履约)|部分(?:发货|交付|履约)/u;
  const wholeFirst = /(?:首版|首个方案|现行|暂按|暂定|先按|先做|优先)[^。；，\n]{0,20}(?:整单齐备|整单发货|整单履约|整批发货)|(?:按)?(?:整单齐备|整单发货|整单履约|整批发货)[^。；，\n]{0,16}(?:首个方案|首版)/u;
  // ---- holes / options / overlays ----
  const overlayActionIndex = new Map();
  const holes = [];
  const overlayClaimsByHole = new Map();
  if (list(draft.holes, '/holes', '', 'holes', {max: 8})) {
    draft.holes.forEach((hole, index) => {
      const path = `/holes/${index}`;
      if (!closed(hole, path, hole?.id, ['id', 'kind', 'title', 'question', 'options'], ['sourceIds', 'targetStage', 'defaultOptionId', 'defaultOptionBasis'])) return;
      validateHoleDefaultBasis(hole, index);
      const basis = hole.defaultOptionBasis;
      const basisPath = `${path}/defaultOptionBasis`;
      if (requireProposedAssignment && typeof inputText === 'string') {
        const anchor = inputText.match(wholeFirst)?.[0];
        const options = arrayOf(hole.options);
        const describe = option => [option?.label, option?.consequence].join(' ');
        const selected = options.find(option => option?.id === hole.defaultOptionId);
        if (anchor && options.some(option => wholeShipment.test(describe(option))) && options.some(option => partialShipment.test(describe(option))) &&
            (!wholeShipment.test(describe(selected)) || basis?.kind !== 'explicit_source' || !wholeShipment.test(basis.quote ?? ''))) {
          add('DRAFT_PROPOSED_SOURCE_MISMATCH', hole.id, basisPath, `The original wording selects whole-order fulfillment for the first version (${anchor}); select the corresponding option and quote that wording`);
        }
      }
      safeId(hole.id, `${path}/id`, hole.id, 'hole id');
      claim(hole.id, `${path}/id`, hole.id, 'hole');
      str(hole.kind, `${path}/kind`, hole.id, 'hole.kind', {max: 20, values: ['fragment']});
      str(hole.title, `${path}/title`, hole.id, 'hole.title', {max: 80});
      str(hole.question, `${path}/question`, hole.id, 'hole.question', {max: 200});
      if (Object.hasOwn(hole, 'sourceIds')) refSourceArray(hole.sourceIds, `${path}/sourceIds`, hole.id, 'hole.sourceIds');
      if (Object.hasOwn(hole, 'targetStage')) str(hole.targetStage, `${path}/targetStage`, hole.id, 'hole.targetStage', {max: 20, values: ['interaction', 'behavior', 'system']});
      const holeClaims = new Set();
      const holePolicyValues = new Map();
      const holeCapabilities = new Map();
      const optionSignatures = [];
      if (list(hole.options, `${path}/options`, hole.id, 'hole.options', {min: 2, max: 4})) {
        hole.options.forEach((option, optionIndex) => {
          const optionPath = `${path}/options/${optionIndex}`;
          if (!closed(option, optionPath, option?.id, ['id', 'label', 'consequence', 'overlay'])) return;
          safeId(option.id, `${optionPath}/id`, option.id, 'option id');
          claim(option.id, `${optionPath}/id`, option.id, 'option');
          str(option.label, `${optionPath}/label`, option.id, 'option.label', {max: 60});
          str(option.consequence, `${optionPath}/consequence`, option.id, 'option.consequence', {max: 300});
          const signature = checkOverlay(option.overlay, `${optionPath}/overlay`, hole, option, {claims: holeClaims, policyValues: holePolicyValues, capabilities: holeCapabilities});
          optionSignatures.push({optionId: option.id, signature});
        });
        // 每个 option 的 overlay 都必须与其它 options 有结构差异（§2 硬性规则）。
        const seenSignatures = new Map();
        for (const entry of optionSignatures) {
          const empty = entry.signature === '';
          if (empty) { add(DRAFT_HOLE_NO_OVERLAY, entry.optionId, '/holes', `Option ${entry.optionId} has an empty overlay; every option must change at least one actual model structure`); continue; }
          if (seenSignatures.has(entry.signature)) {
            add(DRAFT_HOLE_NO_OVERLAY, entry.optionId, '/holes', `Option ${entry.optionId} has the same overlay as ${seenSignatures.get(entry.signature)}; holes must provide actual structural alternatives`);
          } else seenSignatures.set(entry.signature, entry.optionId);
        }
      }
      holes.push({
        id: hole.id,
        title: hole.title,
        question: hole.question,
        sourceIds: Object.hasOwn(hole, 'sourceIds') ? [...hole.sourceIds] : undefined,
        targetStage: Object.hasOwn(hole, 'targetStage') ? hole.targetStage : DEFAULT_DRAFT_HOLE_TARGET_STAGE,
        options: arrayOf(hole.options).map(option => ({id: option.id, label: option.label, consequence: option.consequence, overlay: option.overlay})),
      });
      overlayClaimsByHole.set(hole.id, {claims: holeClaims, policyValues: holePolicyValues, capabilities: holeCapabilities});
    });
  }

  // 跨洞 overlay 冲突：不同洞的选项会在同一候选中同时生效，若覆盖同一对象/键即作者错误。
  const holeIds = [...overlayClaimsByHole.keys()];
  for (let leftIndex = 0; leftIndex < holeIds.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < holeIds.length; rightIndex += 1) {
      const left = overlayClaimsByHole.get(holeIds[leftIndex]);
      const right = overlayClaimsByHole.get(holeIds[rightIndex]);
      for (const key of left.claims) {
        if (right.claims.has(key)) add('DRAFT_OVERLAY_CONFLICT', holeIds[leftIndex], '/holes', `Holes ${holeIds[leftIndex]} and ${holeIds[rightIndex]} both overwrite ${key}; overwriting the same object and key across holes is an authoring error`);
      }
      for (const [name, value] of left.policyValues) {
        if (right.policyValues.has(name) && right.policyValues.get(name) !== value) {
          add('DRAFT_OVERLAY_CONFLICT', holeIds[leftIndex], '/holes', `Holes ${holeIds[leftIndex]} and ${holeIds[rightIndex]} declare different values for policyFact ${name}`);
        }
      }
      for (const [id, content] of left.capabilities) {
        if (right.capabilities.has(id) && right.capabilities.get(id) !== content) add('DRAFT_OVERLAY_CONFLICT', holeIds[leftIndex], '/holes', `Holes ${holeIds[leftIndex]} and ${holeIds[rightIndex]} declare different content for capability ${id}`);
      }
    }
  }

  // ---- knowledge（P0-2：marker.readback + resource.commitment） -------------
  const knowledge = [];
  if (Object.hasOwn(draft, 'knowledge')) {
    if (list(draft.knowledge, '/knowledge', '', 'knowledge', {max: 3})) {
      const seenFacts = new Set();
      draft.knowledge.forEach((entry, index) => {
        const path = `/knowledge/${index}`;
        if (!isPlainObject(entry) || !DRAFT_KNOWLEDGE_MODULES.includes(entry.module)) {
          if (isPlainObject(entry)) add('DRAFT_SCHEMA_INVALID', '', `${path}/module`, "knowledge.module must be a registered knowledge module");
          return;
        }
        if (entry.module === 'module.marker.readback') {
          if (!closed(entry, path, '', ['module', 'factField'], ['audience'])) return;
          str(entry.module, `${path}/module`, '', 'knowledge.module', {max: 80, values: DRAFT_KNOWLEDGE_MODULES});
          if (!fields.has(entry.factField)) add('DRAFT_REFERENCE_UNKNOWN', '', `${path}/factField`, `knowledge.factField ${String(entry.factField)} is not declared`);
          if (Object.hasOwn(entry, 'audience')) str(entry.audience, `${path}/audience`, '', 'knowledge.audience', {max: 120});
          if (seenFacts.has(entry.factField)) add('DRAFT_KNOWLEDGE_DUPLICATE_FACT', '', `${path}/factField`, `knowledge repeats field ${entry.factField}`);
          seenFacts.add(entry.factField);
          knowledge.push({module: entry.module, factField: entry.factField, audience: Object.hasOwn(entry, 'audience') ? entry.audience : undefined});
        } else {
          // module.resource.commitment：holeId 必须指向 behavior 阶段的 frame 洞；能力必须存在且类型匹配。
          if (!closed(entry, path, '', ['module', 'holeId', 'commitmentCapabilityId', 'resourceCapabilityId'])) return;
          str(entry.module, `${path}/module`, '', 'knowledge.module', {max: 80, values: DRAFT_KNOWLEDGE_MODULES});
          const hole = holes.find(candidate => candidate.id === entry.holeId);
          if (!hole) add('DRAFT_REFERENCE_UNKNOWN', '', `${path}/holeId`, `module.resource.commitment references undeclared hole ${String(entry.holeId)}`);
          else if (hole.targetStage !== 'behavior') add('DRAFT_SCHEMA_INVALID', '', `${path}/holeId`, "module.resource.commitment may bind only holes with targetStage=behavior");
          for (const [key, expectedKind] of [['commitmentCapabilityId', 'commitment.accept'], ['resourceCapabilityId', 'resource.consume']]) {
            const capability = capabilities.get(entry[key]);
            if (!capability) add('DRAFT_REFERENCE_UNKNOWN', '', `${path}/${key}`, `module.resource.commitment references undeclared capability ${String(entry[key])}`);
            else if (capability.kind !== expectedKind) add('DRAFT_SCHEMA_INVALID', '', `${path}/${key}`, `module.resource.commitment requires capability kind ${expectedKind}; ${entry[key]} has kind ${capability.kind}`);
          }
          knowledge.push({
            module: entry.module,
            holeId: entry.holeId,
            commitmentCapabilityId: entry.commitmentCapabilityId,
            resourceCapabilityId: entry.resourceCapabilityId,
          });
        }
      });
    }
  }

  // ---- queries（P0-2：list(record) 字段只读查询） --------------------------
  const queries = new Map();
  if (Object.hasOwn(draft, 'queries')) {
    if (list(draft.queries, '/queries', '', 'queries', {max: 8})) {
      draft.queries.forEach((query, index) => {
        const path = `/queries/${index}`;
        if (!closed(query, path, query?.id, ['id', 'sourceFieldId'], ['name', 'allowedRoles', 'orderByFieldId', 'businessKey', 'filters', 'audience', 'summaryAccess'])) return;
        safeId(query.id, `${path}/id`, query.id, 'query id');
        claim(query.id, `${path}/id`, query.id, 'query');
        if (Object.hasOwn(query, 'name')) str(query.name, `${path}/name`, query.id, 'query.name', {max: 80});
        const source = fields.get(query.sourceFieldId);
        if (!source) add('DRAFT_REFERENCE_UNKNOWN', query.id, `${path}/sourceFieldId`, `query.sourceFieldId ${String(query.sourceFieldId)} is not declared`);
        else if (source.type !== 'list' || source.valueType?.elementType?.kind !== 'record') add('DRAFT_SCHEMA_INVALID', query.id, `${path}/sourceFieldId`, "A query source must be a declared list(record) field");
        if (Object.hasOwn(query, 'allowedRoles') && list(query.allowedRoles, `${path}/allowedRoles`, query.id, 'query allowedRoles', {max: 16})) {
          query.allowedRoles.forEach((roleId, roleIndex) => {
            if (!roles.has(roleId)) add('DRAFT_REFERENCE_UNKNOWN', query.id, `${path}/allowedRoles/${roleIndex}`, `query.allowedRoles references undeclared role ${String(roleId)}`);
          });
        }
        if (Object.hasOwn(query, 'summaryAccess') && closed(query.summaryAccess, `${path}/summaryAccess`, query.id,
          ['groupField','summaryField'], ['reviewerRole','reviewerGroups','releaseOn'])) {
          const {groupField,summaryField,reviewerRole,reviewerGroups,releaseOn}=query.summaryAccess;
          const columns=arrayOf(source?.element),readers=arrayOf(query.allowedRoles),keys=arrayOf(query.businessKey?.columns);
          const column=id=>columns.find(c=>c.id===id);
          const pairs=arrayOf(reviewerGroups);
          const coverage=pairs.flatMap(p=>[p?.group,p?.reviewer]);
          const assignment=reviewerGroups===undefined?readers.includes(reviewerRole):
            reviewerRole===undefined&&pairs.length>=2&&pairs.length<=4&&pairs.every(p=>isPlainObject(p)&&Object.keys(p).length===2)&&
            coverage.length===readers.length&&new Set(coverage).size===coverage.length&&coverage.every(id=>readers.includes(id));
          // Other than the opaque row key and the summary, only the current
          // group and the reviewer can read values. No hidden-field sorting.
          if(keys.length!==1||column(keys[0])?.type!=='text'||column(groupField)?.type!=='text'||
             !['integer','text'].includes(column(summaryField)?.type)||new Set([...keys,groupField,summaryField]).size!==3||
             columns.some(c=>c.id!==summaryField&&!['text','bool','list'].includes(c.type))||
             readers.length<3||!assignment||new Set(readers).size!==readers.length||
             (Object.hasOwn(query.summaryAccess,'releaseOn')&&column(releaseOn)?.type!=='bool')||
             query.filters||query.orderByFieldId||query.audience)
            add('DRAFT_SCHEMA_INVALID',query.id,`${path}/summaryAccess`,'Use distinct group, summary and key columns, a declared reviewer and optional approval flag on an unfiltered shared list.');
        }
        if (Object.hasOwn(query, 'audience') && closed(query.audience, `${path}/audience`, query.id, ['actorFields'], ['wholeRoles','whenTrue','roleWhen'])) {
          const {actorFields,wholeRoles=[]}=query.audience;
          if(Object.hasOwn(query.audience,'whenTrue')&&!arrayOf(source?.element).some(field=>field.id===query.audience.whenTrue&&field.type==='bool'))
            add('DRAFT_REFERENCE_UNKNOWN',query.id,`${path}/audience/whenTrue`,'The audience condition must name a Boolean column on this record.');
          if(list(actorFields,`${path}/audience/actorFields`,query.id,'Participant columns',{min:query.audience.roleWhen?0:1,max:8})) {
            actorFields.forEach((key,i)=>{
              if(!arrayOf(source?.element).some(field=>field.id===key && field.type==='text'))
                add('DRAFT_REFERENCE_UNKNOWN',query.id,`${path}/audience/actorFields/${i}`,'Participant identity requires a declared text column');
            });
          }
          if(Object.hasOwn(query.audience,'roleWhen')){
            const at=`${path}/audience/roleWhen`,groups=query.audience.roleWhen;
            const invalid=(where,message)=>add('DRAFT_SCHEMA_INVALID',query.id,where,message);
            if(Object.hasOwn(query.audience,'whenTrue'))invalid(at,'A public release cannot also be a conditional role inbox.');
            if(list(groups,at,query.id,'Conditional role inboxes',{min:1,max:6}))groups.forEach((group,i)=>{
              const loc=`${at}/${i}`;
              if(!closed(group,loc,query.id,['roles','field','values']))return;
              const type=arrayOf(source?.element).find(f=>f.id===group.field)?.type;
              if(arrayOf(actorFields).includes(group.field)||!['text','bool'].includes(type))invalid(loc+'/field','Use an existing text or Boolean status column.');
              if(list(group.values,loc+'/values',query.id,'Allowed statuses',{min:1,max:8})&&
                !validRoleStates(type, group.values))
                invalid(loc+'/values','Statuses must be literal values matching the column type.');
              if(list(group.roles,loc+'/roles',query.id,'Conditional readers',{min:1,max:8})){
                for(const id of group.roles)if(!roles.has(id)||!arrayOf(query.allowedRoles).includes(id)||arrayOf(wholeRoles).includes(id))
                  invalid(loc+'/roles','A conditional reader must be an allowed role without unconditional access.');
              }
            });
          }
          if(list(wholeRoles,`${path}/audience/wholeRoles`,query.id,'Shared role inboxes',{min:0,max:16})) {
            wholeRoles.forEach((role,i)=>{
              if(!roles.has(role)||!arrayOf(query.allowedRoles).includes(role))
                add('DRAFT_REFERENCE_UNKNOWN',query.id,`${path}/audience/wholeRoles/${i}`,'A shared inbox must belong to an allowed role');
            });
          }
        }
        if (Object.hasOwn(query, 'orderByFieldId')) {
          const elementIds = arrayOf(source?.element).map(elementField => elementField.id);
          if (!elementIds.includes(query.orderByFieldId)) add('DRAFT_REFERENCE_UNKNOWN', query.id, `${path}/orderByFieldId`, `query.orderByFieldId ${String(query.orderByFieldId)} is not an element field`);
        }
        if (Object.hasOwn(query, 'filters') && list(query.filters, `${path}/filters`, query.id, 'Query filters', {min: 1, max: 8})) {
          query.filters.forEach((filter, filterIndex) => {
            const filterPath = `${path}/filters/${filterIndex}`;
            if (!closed(filter, filterPath, query.id, ['fieldId'], ['inputFieldId', 'equals'])) return;
            const takesInput = Object.hasOwn(filter, 'inputFieldId');
            if (takesInput === Object.hasOwn(filter, 'equals')) {
              add('DRAFT_SCHEMA_INVALID', query.id, filterPath, 'A query filter requires exactly one of inputFieldId or equals');
              return;
            }
            const element = arrayOf(source?.element).find(field => field.id === filter.fieldId);
            if (!element || !['text', 'integer', 'bool'].includes(element.type)) {
              add('DRAFT_REFERENCE_UNKNOWN', query.id, `${filterPath}/fieldId`, 'A query filter must reference a scalar element field');
              return;
            }
            if (takesInput) {
              if (safeId(filter.inputFieldId, `${filterPath}/inputFieldId`, query.id, 'Query input ID')) {
                claim(filter.inputFieldId, `${filterPath}/inputFieldId`, query.id, 'query input');
              }
            } else {
              validateDraftTrajectoryStateValue(element, filter.equals, {path: `${filterPath}/equals`, objectId: query.id, label: 'Query filter value', add});
            }
          });
        }
        if (Object.hasOwn(query, 'businessKey')) {
          const key = query.businessKey;
          const keyPath = `${path}/businessKey`;
          if (closed(key, keyPath, query.id, ['scope', 'columns'])) {
            safeId(key.scope, `${keyPath}/scope`, query.id, "Business identity scope");
            if (list(key.columns, `${keyPath}/columns`, query.id, "Business key columns", {min: 1, max: 8})) {
              const elements = arrayOf(source?.element);
              if (new Set(key.columns).size !== key.columns.length || key.columns.some(id => !elements.some(field => field.id === id && ['text', 'integer'].includes(field.type)))) {
                add('DRAFT_REFERENCE_UNKNOWN', query.id, `${keyPath}/columns`, "Business keys must bind distinct text or integer result columns");
              }
            }
          }
        }
        queries.set(query.id, {
          id: query.id,
          name: Object.hasOwn(query, 'name') ? query.name : undefined,
          sourceFieldId: query.sourceFieldId,
          allowedRoles: arrayOf(query.allowedRoles),
          orderByFieldId: Object.hasOwn(query, 'orderByFieldId') ? query.orderByFieldId : undefined,
        });
      });
    }
  }

  // ---- trajectories / scenarios（P0-2：scenarios 提供时优先） --------------
  const actionInputSpec = actionDef => {
    if (!actionDef) return new Map();
    if (actionDef instanceof Map) return actionDef;
    const entries = Array.isArray(actionDef) ? actionDef : arrayOf(actionDef.inputFields);
    const map = new Map();
    for (const entry of entries) {
      if (typeof entry === 'string') {
        const meta = inputFieldIndex.get(entry);
        if (meta) map.set(entry, {...meta});
      } else if (isPlainObject(entry) && typeof entry.id === 'string') {
        map.set(entry.id, {...entry, unit: entry.type === 'integer' ? (entry.unit ?? '1') : undefined});
      }
    }
    return map;
  };
  const checkTrajectory = (trajectory, basePath, label, fallbackId) => {
    if (!closed(trajectory, basePath, '', ['name', 'steps'], ['id', 'initial'])) return null;
    const id = Object.hasOwn(trajectory, 'id') ? trajectory.id : fallbackId;
    if (Object.hasOwn(trajectory, 'id')) safeId(trajectory.id, `${basePath}/id`, trajectory.id, `${label} id`);
    claim(id, `${basePath}/id`, id, label);
    str(trajectory.name, `${basePath}/name`, '', `${label}.name`, {max: 80});
    const initial = {};
    if (Object.hasOwn(trajectory, 'initial')) {
      if (!isPlainObject(trajectory.initial)) add('DRAFT_SCHEMA_INVALID', '', `${basePath}/initial`, `${label}.initial must be an object mapping field ids to values`);
      else {
        for (const [fieldId, value] of Object.entries(trajectory.initial)) {
          const field = fields.get(fieldId);
          if (!field) { add('DRAFT_REFERENCE_UNKNOWN', '', `${basePath}/initial`, `${label}.initial references undeclared field ${fieldId}`); continue; }
          if (validateDraftTrajectoryStateValue(field, value, {path: `${basePath}/initial/${escapePointer(fieldId)}`, label: `${label}.initial value`, add})) initial[fieldId] = value;
        }
      }
    }
    const steps = [];
    const maxSteps = draft.domain === 'rules' && label === 'scenario' ? RULE_SCENARIO_STEPS : 8;
    if (list(trajectory.steps, `${basePath}/steps`, '', `${label}.steps`, {min: 1, max: maxSteps})) {
      trajectory.steps.forEach((step, index) => {
        const path = `${basePath}/steps/${index}`;
        if (!closed(step, path, step?.id, ['id', 'actionId', 'input'], ['label', 'actorId', 'actorRoles', 'expect'])) return;
        safeId(step.id, `${path}/id`, step.id, 'step id');
        claim(step.id, `${path}/id`, step.id, 'step');
        if (Object.hasOwn(step, 'label')) str(step.label, `${path}/label`, step.id, 'step.label', {max: 80});
        if (Object.hasOwn(step, 'actorId')) str(step.actorId, `${path}/actorId`, step.id, 'step.actorId');
        if (Object.hasOwn(step, 'actorRoles') && list(step.actorRoles, `${path}/actorRoles`, step.id, 'step.actorRoles', {max: 8})) {
          const seen = new Set();
          step.actorRoles.forEach((roleId, roleIndex) => {
            const rolePath = `${path}/actorRoles/${roleIndex}`;
            if (!safeId(roleId, rolePath, step.id, 'Scenario actor role ID')) return;
            if (!roles.has(roleId)) add('DRAFT_REFERENCE_UNKNOWN', step.id, rolePath, `Scenario actor role ${roleId} is not declared`);
            else if (seen.has(roleId)) add('DRAFT_SCHEMA_INVALID', step.id, rolePath, `Scenario actor role ${roleId} is duplicated`);
            seen.add(roleId);
          });
        }
        const baseAction = actions.get(step.actionId);
        const overlayAction = overlayActionIndex.get(step.actionId);
        if (!baseAction && !overlayAction) { add('DRAFT_REFERENCE_UNKNOWN', step.id, `${path}/actionId`, `${label} step references undeclared action ${String(step.actionId)}`); return; }
        if (!isPlainObject(step.input)) { add('DRAFT_SCHEMA_INVALID', step.id, `${path}/input`, `${label} step input must be an object`); return; }
        const spec = baseAction ? actionInputSpec(baseAction.inputFields) : actionInputSpec(overlayAction);
        for (const [fieldId, value] of Object.entries(step.input)) {
          if (!spec.has(fieldId)) { add('DRAFT_TRAJECTORY_INPUT_INVALID', step.id, `${path}/input/${escapePointer(fieldId)}`, `Action ${step.actionId} does not declare input field ${fieldId}`); continue; }
          const field = spec.get(fieldId);
          if(field.type==='list'){
            validateDraftTrajectoryStateValue(field,value,{path:`${path}/input/${escapePointer(fieldId)}`,label:'Step input value',add,objectId:step.id});continue;
          }
          if (field.type === 'text' ? !validateTextScalar(add, value, `${path}/input/${escapePointer(fieldId)}`, step.id, "Step input value") : !validateScalar(add, value, `${path}/input/${escapePointer(fieldId)}`, step.id, "Step input value")) continue;
          if (field.type === 'integer' && !Number.isSafeInteger(value)) add('DRAFT_TYPE_MISMATCH', step.id, `${path}/input/${escapePointer(fieldId)}`, "An integer input must be a safe integer");
          if (field.type === 'bool' && typeof value !== 'boolean') add('DRAFT_TYPE_MISMATCH', step.id, `${path}/input/${escapePointer(fieldId)}`, "A bool input must be Boolean");
        }
        for (const fieldId of spec.keys()) {
          if (!Object.hasOwn(step.input, fieldId)) add('DRAFT_TRAJECTORY_INPUT_MISSING', step.id, `${path}/input`, `Action ${step.actionId} input field ${fieldId} is missing a value; trajectory smoke replay will be blocked`);
        }
        if (Object.hasOwn(step, 'expect') && closed(step.expect, `${path}/expect`, step.id, ['status'], ['state', 'worldUnchanged', 'notices', 'distinctNoticesFrom'])) {
          str(step.expect.status, `${path}/expect/status`, step.id, 'Expected status', {values: ['allowed', 'denied']});
          if (Object.hasOwn(step.expect, 'state')) {
            if (!isPlainObject(step.expect.state)) add('DRAFT_SCHEMA_INVALID', step.id, `${path}/expect/state`, 'Expected state must map persistent field IDs to explicit values');
            else for (const [fieldId, value] of Object.entries(step.expect.state)) {
              const field = fields.get(fieldId);
              const statePath = `${path}/expect/state/${escapePointer(fieldId)}`;
              if (!field) add('DRAFT_REFERENCE_UNKNOWN', step.id, statePath, `Expected state references undeclared persistent field ${fieldId}`);
              else validateDraftTrajectoryStateValue(field, value, {path: statePath, label: 'Expected state value', add});
            }
          }
          if (Object.hasOwn(step.expect, 'worldUnchanged') && step.expect.worldUnchanged !== true) add('DRAFT_SCHEMA_INVALID', step.id, `${path}/expect/worldUnchanged`, 'Only explicit unchanged-world assertions are supported');
          if (Object.hasOwn(step.expect, 'notices') && list(step.expect.notices, `${path}/expect/notices`, step.id, 'Expected notices', {max: 8})) {
            step.expect.notices.forEach((notice, offset) => str(notice, `${path}/expect/notices/${offset}`, step.id, 'Expected notice'));
          }
          if (Object.hasOwn(step.expect, 'distinctNoticesFrom') && !steps.some(previous => previous.id === step.expect.distinctNoticesFrom)) add('DRAFT_REFERENCE_UNKNOWN', step.id, `${path}/expect/distinctNoticesFrom`, 'Referenced notice assertion must name an earlier step');
        }
        steps.push({id: step.id, label: Object.hasOwn(step, 'label') ? step.label : undefined, actionId: step.actionId,
          ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
          ...(Object.hasOwn(step, 'actorRoles') ? {actorRoles: [...arrayOf(step.actorRoles)]} : {}), input: {...step.input},
          ...(Object.hasOwn(step, 'expect') ? {expect: structuredClone(step.expect)} : {})});
      });
    }
    return {id, name: trajectory.name, initial, steps};
  };
  const scenarios = [];
  if (Object.hasOwn(draft, 'scenarios')) {
    if (list(draft.scenarios, '/scenarios', '', 'scenarios', {min: 1, max: 5})) {
      draft.scenarios.forEach((scenario, index) => {
        const checked = checkTrajectory(scenario, `/scenarios/${index}`, 'scenario', `scenario.${index + 1}`);
        if (checked) scenarios.push(checked);
      });
    }
  }
  let trajectory = null;
  if (Object.hasOwn(draft, 'trajectory')) trajectory = checkTrajectory(draft.trajectory, '/trajectory', 'trajectory', 'trajectory.main');
  if (!trajectory && !scenarios.length) add('DRAFT_SCHEMA_INVALID', '', '/trajectory', "A draft must provide at least one trajectory (single path) or scenarios (multiple cases)");



  // ---- v4：Role 层级单调性 / 访问推导 / Presentation 引用（全部可选；旧草稿无这些输入） ----
  const v4Actions = [...actions.values()];
  const v4Queries = [...queries.values()];
  const derivedAccessMatrix = deriveDraftAccessMatrix({actions: v4Actions, queries: v4Queries, fields});
  const derivedAccess = new Set(derivedAccessMatrix.map(entry => entry.entityId + '|' + entry.roleId));
  const accessOperations = new Map(derivedAccessMatrix.map(entry => [entry.entityId + '|' + entry.roleId, new Set(entry.operations)]));
  // O-R5：recordRules 声明的操作必须能由命令/查询推导覆盖（v4.0 不推导 delete）。
  for (const role of roles.values()) {
    for (const [ruleIndex, rule] of arrayOf(role.recordRules).entries()) {
      const backing = accessOperations.get(rule.entityId + '|' + role.id) ?? new Set();
      const missing = rule.operations.filter(operation => !backing.has(operation));
      if (missing.length) add('DRAFT_ACCESS_DERIVATION_FAILED', role.id, `${role.path}/recordRules/${ruleIndex}`, `recordRules operations ${missing.join(',')} cannot be derived from this role's commands or queries; only read/create/update are derived. v4.1 fails closed: no explicit accessOverrides; delete requires a future actor/ACL design`);
    }
  }
  // O-R3：组层级（manifest all_implied）只做单调性校验，不在 DSL 重声明。
  if (manifestIndex) {
    const surfaces = roleAccessSurface({actions: v4Actions, queries: v4Queries, fields, roles});
    for (const superior of roles.values()) {
      for (const superiorGroup of arrayOf(superior.odooGroups)) {
        const implied = groupImpliedClosure(manifestIndex, superiorGroup);
        for (const inferior of roles.values()) {
          if (inferior.id === superior.id) continue;
          if (!arrayOf(inferior.odooGroups).some(group => implied.has(group))) continue;
          const upper = surfaces.get(superior.id) ?? {objectIds: new Set(), accesses: new Set()};
          const lower = surfaces.get(inferior.id) ?? {objectIds: new Set(), accesses: new Set()};
          const missingObjects = [...lower.objectIds].filter(id => !upper.objectIds.has(id));
          const missingAccesses = [...lower.accesses].filter(key => !upper.accesses.has(key));
          if (missingObjects.length || missingAccesses.length) {
            add('DRAFT_ROLE_HIERARCHY_CONFLICT', superior.id, superior.path, `Role ${superior.id} (group ${superiorGroup} implies ${inferior.id} bound groups) must cover all authorization of ${inferior.id}; missing objects ${missingObjects.join(',') || "none"}, access ${missingAccesses.map(item => item.replace('|', ':')).join(',') || "none"}`);
          }
        }
      }
    }
  }
  // O-R7..O-R11：Presentation 引用只做静态 manifest 校验（无 manifest 时 fail-closed）。
  if (Object.hasOwn(draft, 'presentation')) {
    validatePresentation(draft.presentation, {add, entities, roles, queries, derivedAccess, manifestIndex, claim, draft});
  }

  return {valid: diagnostics.length === 0, diagnostics};

  // ---- overlay 检查（闭包，使用上方上下文） -------------------------------
  function checkExistingOverlayAction(action, path, optionId, actionIndex) {
    for (const key of ['name', 'entityId', 'sourceRefs']) {
      if (Object.hasOwn(action, key)) add('DRAFT_SCHEMA_INVALID', action.id, `${path}/${key}`, `An overlay may patch existing action ${action.id} but cannot redeclare ${key}`);
    }
    const touched = ['guard', 'effects', 'allowedRoles', 'inputFields'].some(key => Object.hasOwn(action, key));
    if (!touched) add(DRAFT_HOLE_NO_OVERLAY, optionId, path, `overlay.actions[${actionIndex}] declares no changes`);
    return touched;
  }

  function checkOverlayExpression(expression, {fields, inputs, objectId, path, target, deferUnknownInputs = false}) {
    const targetValueType = target ? (target.valueType ?? fieldValueType(target.type, target.unit, target.element)) : {kind: 'bool'};
    const appendRecordTarget = targetValueType?.kind === 'list' && targetValueType.elementType?.kind === 'record'
      ? {fieldId: target.id, elementType: targetValueType.elementType}
      : null;
    const compiled = compileExpression(expression, {fields, inputs, objectId, path, add, appendRecordTarget, deferUnknownInputs});
    if (!compiled.ast) return false;
    if (!effectTypeMatches(compiled.type, targetValueType)) {
      add('DRAFT_TYPE_MISMATCH', objectId, path, target
        ? `Overlay effect expression type must equal the type of target field ${target.id}`
        : 'overlay.guard must be a bool expression');
    }
    return true;
  }

  function checkDeclarationActionOverlays() {
    const baseFields = new Map();
    const indexFields = (entities, index, overwrite) => {
      for (const entity of arrayOf(entities)) {
        for (const field of arrayOf(entity?.fields)) {
          if (!isPlainObject(field) || !isSafeSpaceId(field.id) || (!overwrite && index.has(field.id))) continue;
          const element = arrayOf(field.element?.fields).filter(isPlainObject);
          const valueType = fieldValueType(field.type, field.unit, element);
          if (valueType) index.set(field.id, {id: field.id, valueType});
        }
      }
    };
    indexFields(draft.entities, baseFields, false);
    arrayOf(draft.holes).forEach((hole, holeIndex) => {
      arrayOf(hole?.options).forEach((option, optionIndex) => {
        const actions = arrayOf(option?.overlay?.actions);
        if (!actions.length) return;
        const fields = new Map(baseFields);
        indexFields(option.overlay.entities, fields, true);
        actions.forEach((action, actionIndex) => {
          if (!isPlainObject(action)) return;
          const path = `/holes/${holeIndex}/options/${optionIndex}/overlay/actions/${actionIndex}`;
          if (plannedActionIds.has(action.id) && !checkExistingOverlayAction(action, path, option.id, actionIndex)) return;
          // Real action signatures may supply more inputs. Explicit option declarations already have types.
          const inputs = new Map();
          for (const field of arrayOf(action.inputFields)) {
            if (!isPlainObject(field) || !isSafeSpaceId(field.id) || !['bool', 'text', 'integer'].includes(field.type)) continue;
            inputs.set(field.id, {valueType: fieldValueType(field.type, field.unit)});
          }
          const context = {fields, inputs, objectId: action.id, deferUnknownInputs: true};
          if (action.guard !== undefined && action.guard !== null) {
            checkOverlayExpression(action.guard, {...context, path: `${path}/guard`});
          }
          arrayOf(action.effects).forEach((effect, effectIndex) => {
            const target = fields.get(effect?.fieldId);
            if (target && Object.hasOwn(effect, 'expr')) {
              checkOverlayExpression(effect.expr, {...context, path: `${path}/effects/${effectIndex}/expr`, target});
            }
          });
        });
      });
    });
  }

  function checkOverlay(overlay, path, hole, option, holeContext) {
    if (!closed(overlay, path, '', [], ['actions', 'entities', 'roles', 'capabilities', 'policyFacts'])) return null;
    if (!isPlainObject(overlay)) return null;
    const overlaySignatures = [];
    const claims = holeContext.claims;
    // The overlay may introduce entities/fields visible to actions/effects in the same option.
    const overlayFields = new Map(fields);
    const overlayEntities = new Map(entities);
    for (const key of Object.keys(overlay)) {
      const value = overlay[key];
      if (value !== undefined && !Array.isArray(value)) { add('DRAFT_SCHEMA_INVALID', option.id, `${path}/${key}`, `overlay.${key} must be an array`); }
    }
    if (Object.hasOwn(overlay, 'entities')) {
      if (list(overlay.entities, `${path}/entities`, option.id, 'overlay.entities', {max: 4})) {
        overlay.entities.forEach((entity, index) => {
          const entityPath = `${path}/entities/${index}`;
          const knownEntity = overlayEntities.has(entity?.id);
          if (!closed(entity, entityPath, entity?.id, knownEntity ? ['id'] : ['id', 'fields'], ['name', 'fields'])) return;
          safeId(entity.id, `${entityPath}/id`, entity.id, "Overlay entity id");
          if (Object.hasOwn(entity, 'name')) str(entity.name, `${entityPath}/name`, entity.id, "Overlay entity name", {max: 80});
          if (Object.hasOwn(entity, 'fields')) {
            if (list(entity.fields, `${entityPath}/fields`, entity.id, "Overlay entity fields", {max: 12})) {
              entity.fields.forEach((field, fieldIndex) => {
                const fieldPath = `${entityPath}/fields/${fieldIndex}`;
                const meta = checkField(field, fieldPath, {allowMinimum: true, allowDefault: true, allowSourceIds: false, objectId: entity.id});
                if (!meta) return;
                const existing = overlayFields.get(meta.id);
                if (existing && existing.entityId !== entity.id) add('DRAFT_OVERLAY_CONFLICT', entity.id, `${fieldPath}/id`, `Field ${meta.id} already belongs to entity ${existing.entityId}`);
                overlayFields.set(meta.id, {...meta, entityId: entity.id});
                claims.add(`entity:${entity.id}:field:${meta.id}`);
                overlaySignatures.push(`entity:${entity.id}:field:${meta.id}`);
              });
            }
          }
          if (!knownEntity) {
            overlayEntities.set(entity.id, {id: entity.id, name: entity.name});
            claims.add(`entity:${entity.id}`);
            overlaySignatures.push(`entity:${entity.id}`);
          }
        });
      }
    }
    if (Object.hasOwn(overlay, 'roles')) {
      if (list(overlay.roles, `${path}/roles`, option.id, 'overlay.roles', {max: 8})) {
        overlay.roles.forEach((role, index) => {
          const rolePath = `${path}/roles/${index}`;
          if (!closed(role, rolePath, role?.id, ['id'], ['name'])) return;
          safeId(role.id, `${rolePath}/id`, role.id, "Overlay role id");
          if (Object.hasOwn(role, 'name')) str(role.name, `${rolePath}/name`, role.id, "Overlay role name", {max: 80});
          claims.add(`role:${role.id}`);
          overlaySignatures.push(`role:${role.id}`);
        });
      }
    }
    const overlayCapabilities = new Map();
    if (Object.hasOwn(overlay, 'capabilities')) {
      if (list(overlay.capabilities, `${path}/capabilities`, option.id, 'overlay.capabilities', {max: 12})) {
        overlay.capabilities.forEach((capability, index) => {
          const capabilityPath = `${path}/capabilities/${index}`;
          const meta = checkCapability(capability, capabilityPath, option.id, overlayFields);
          if (!meta) return;
          overlayCapabilities.set(meta.id, JSON.stringify(meta));
          claims.add(`capability:${meta.id}`);
          overlaySignatures.push(`capability:${meta.id}`);
        });
      }
    }
    for (const [id, content] of overlayCapabilities) holeContext.capabilities.set(id, content);
    if (Object.hasOwn(overlay, 'policyFacts')) {
      if (list(overlay.policyFacts, `${path}/policyFacts`, option.id, 'overlay.policyFacts', {max: 16})) {
        overlay.policyFacts.forEach((fact, index) => {
          const factPath = `${path}/policyFacts/${index}`;
          const meta = checkPolicyFact(fact, factPath, option.id);
          if (!meta) return;
          claims.add(`policyFact:${meta.name}`);
          overlaySignatures.push(`policyFact:${meta.name}`);
          if (policyFacts.has(meta.name) && policyFacts.get(meta.name).value !== meta.value) {
            add('DRAFT_OVERLAY_CONFLICT', option.id, `${factPath}/name`, `policyFact ${meta.name} conflicts with the draft base value (${JSON.stringify(policyFacts.get(meta.name).value)} vs ${JSON.stringify(meta.value)})`);
          }
          holeContext.policyValues.set(meta.name, meta.value);
        });
      }
    }
    if (Object.hasOwn(overlay, 'actions')) {
      if (list(overlay.actions, `${path}/actions`, option.id, 'overlay.actions', {max: 8})) {
        overlay.actions.forEach((actionOverlay, index) => {
          const actionPath = `${path}/actions/${index}`;
          if (!closed(actionOverlay, actionPath, actionOverlay?.id, ['id'], ['name', 'entityId', 'guard', 'effects', 'allowedRoles', 'inputFields', 'sourceRefs'])) return;
          const baseAction = actions.get(actionOverlay.id);
          const isNewAction = !baseAction;
          if (isNewAction) {
            // P0-2：overlay 可以新增完整 action（不能只给未知 id 加 effect）。
            if (typeof actionOverlay.entityId !== 'string' || !overlayEntities.has(actionOverlay.entityId)) add('DRAFT_REFERENCE_UNKNOWN', actionOverlay.id, `${actionPath}/entityId`, `New action entityId ${String(actionOverlay.entityId)} is not declared`);
            if (!arrayOf(actionOverlay.effects).length) add('DRAFT_SCHEMA_INVALID', actionOverlay.id, `${actionPath}/effects`, "A new action requires at least one effect");
            if (!Array.isArray(actionOverlay.inputFields)) add('DRAFT_SCHEMA_INVALID', actionOverlay.id, `${actionPath}/inputFields`, "A new action must declare an inputFields array, which may be empty");
            if (Object.hasOwn(actionOverlay, 'name')) str(actionOverlay.name, `${actionPath}/name`, actionOverlay.id, 'new action name', {max: 80});
            if (Object.hasOwn(actionOverlay, 'sourceRefs')) refSourceArray(actionOverlay.sourceRefs, `${actionPath}/sourceRefs`, actionOverlay.id, 'new action sourceRefs');
            claims.add(`action:${actionOverlay.id}`);
            overlaySignatures.push(`action:${actionOverlay.id}`);
            overlayActionIndex.set(actionOverlay.id, actionOverlay);
          } else if (!checkExistingOverlayAction(actionOverlay, actionPath, option.id, index)) {
            return;
          }
          const inputs = new Map(isNewAction ? [] : baseAction.inputFields.map(field => [field.id, {...field}]));
          if (Object.hasOwn(actionOverlay, 'allowedRoles')) {
            if (list(actionOverlay.allowedRoles, `${actionPath}/allowedRoles`, actionOverlay.id, 'overlay allowedRoles', {max: 16})) {
              actionOverlay.allowedRoles.forEach((roleId, roleIndex) => {
                if (!roles.has(roleId)) add('DRAFT_REFERENCE_UNKNOWN', actionOverlay.id, `${actionPath}/allowedRoles/${roleIndex}`, `Overlay allowedRoles references undeclared role ${String(roleId)}`);
              });
            }
            claims.add(`action:${actionOverlay.id}:allowedRoles`);
            overlaySignatures.push(`action:${actionOverlay.id}:allowedRoles`);
          }
          if (Object.hasOwn(actionOverlay, 'inputFields')) {
            if (list(actionOverlay.inputFields, `${actionPath}/inputFields`, actionOverlay.id, 'overlay inputFields', {max: 16})) {
              const seenInOption = new Set();
              actionOverlay.inputFields.forEach((entry, fieldIndex) => {
                const entryPath = `${actionPath}/inputFields/${fieldIndex}`;
                let meta = null;
                if (typeof entry === 'string') {
                  const existing = inputFieldIndex.get(entry);
                  if (!existing) {
                    add('DRAFT_REFERENCE_UNKNOWN', actionOverlay.id, entryPath, `overlay.inputFields references input field ${entry} not declared in draft actions[]; declare a new input fully as {id,type,unit?,minimum?}`);
                    return;
                  }
                  meta = {...existing};
                } else if (isPlainObject(entry)) {
                  const declared = checkField(entry, entryPath, {allowMinimum: true, allowDefault: false, allowSourceIds: false, allowList: false, objectId: actionOverlay.id});
                  if (!declared) return;
                  if (overlayFields.has(declared.id)) {
                    add('DRAFT_DUPLICATE_INPUT_ID', declared.id, `${entryPath}/id`, `New input field ${declared.id} duplicates a model state field id and would duplicate a v2 symbol`);
                    return;
                  }
                  const signature = JSON.stringify([declared.type, declared.unit ?? null, declared.minimum ?? null]);
                  const existing = inputFieldIndex.get(declared.id);
                  if (existing) {
                    const existingSignature = JSON.stringify([existing.type, existing.unit ?? null, existing.minimum ?? null]);
                    if (existingSignature !== signature) {
                      add('DRAFT_DUPLICATE_INPUT_ID', declared.id, `${entryPath}/id`, `Input field ${declared.id} has a type inconsistent with its actions[] declaration`);
                      return;
                    }
                    meta = {...existing};
                  } else {
                    if (overlayInputIndex.has(declared.id) && overlayInputIndex.get(declared.id) !== signature) {
                      add('DRAFT_DUPLICATE_INPUT_ID', declared.id, `${entryPath}/id`, `Different options declare inconsistent types for new input field ${declared.id}`);
                    } else overlayInputIndex.set(declared.id, signature);
                    meta = {id: declared.id, name: declared.name, type: declared.type, unit: declared.unit, minimum: declared.minimum};
                  }
                } else {
                  add('DRAFT_SCHEMA_INVALID', actionOverlay.id, entryPath, "overlay.inputFields entries must be declared input field ids or full new declarations {id,type,unit?,minimum?}");
                  return;
                }
                if (seenInOption.has(meta.id)) {
                  add('DRAFT_DUPLICATE_INPUT_ID', meta.id, entryPath, `The same overlay repeats input field ${meta.id}`);
                  return;
                }
                seenInOption.add(meta.id);
                inputs.set(meta.id, {...meta, actionId: actionOverlay.id});
                claims.add(`action:${actionOverlay.id}:input:${meta.id}`);
                overlaySignatures.push(`action:${actionOverlay.id}:input:${meta.id}`);
              });
            }
          }
          if (Object.hasOwn(actionOverlay, 'guard') && actionOverlay.guard !== null) {
            checkOverlayExpression(actionOverlay.guard, {fields: overlayFields, inputs, path: `${actionPath}/guard`, objectId: actionOverlay.id});
            claims.add(`action:${actionOverlay.id}:guard`);
            overlaySignatures.push(`action:${actionOverlay.id}:guard`);
          }
          if (Object.hasOwn(actionOverlay, 'effects')) {
            if (list(actionOverlay.effects, `${actionPath}/effects`, actionOverlay.id, 'overlay effects', {min: 1, max: 12})) {
              const seen = new Set();
              actionOverlay.effects.forEach((effect, effectIndex) => {
                const effectPath = `${actionPath}/effects/${effectIndex}`;
                if (!closed(effect, effectPath, actionOverlay.id, ['fieldId', 'expr'])) return;
                const target = overlayFields.get(effect.fieldId);
                if (!target) { add('DRAFT_REFERENCE_UNKNOWN', actionOverlay.id, `${effectPath}/fieldId`, `Overlay effect target field ${String(effect.fieldId)} is not declared`); return; }
                if (seen.has(effect.fieldId)) add('DRAFT_SCHEMA_INVALID', actionOverlay.id, `${effectPath}/fieldId`, `The same overlay cannot assign field ${effect.fieldId} more than once`);
                seen.add(effect.fieldId);
                if (!checkOverlayExpression(effect.expr, {fields: overlayFields, inputs, path: `${effectPath}/expr`, objectId: actionOverlay.id, target})) return;
                claims.add(`action:${actionOverlay.id}:effect:${effect.fieldId}`);
                overlaySignatures.push(`action:${actionOverlay.id}:effect:${effect.fieldId}`);
              });
            }
          }
        });
      }
    }
    // 结构差异签名：没有任何实际改动 → ''；否则用 overlay 内容规范化哈希（区分同一动作的不同 guard/effect）。
    if (!overlaySignatures.length) return '';
    return canonicalHash(overlay);
  }
}
