/* T10：查询列表 / 命令表单的 presentation 绑定投影与查询结果行校验（纯 ESM，无 DOM）。
 *
 * 规则（DESIGN §8.1）：
 * - 表单字段绑定动作输入 ID，按钮绑定命令 ID，列表绑定查询与投影；
 * - 列表列序只能来自 presentation binding 的 `columnFieldIds`（必须是 resultFields 的置换）；
 * - 每一行只能来自查询执行结果（executeQuery 的 rows），行字段必须落在查询 `resultType`
 *   元素字段与投影可产出字段内；**不允许**从 world/entity 字段直接补列绕过 visibility；
 * - 只把声明允许的角色作为本次观察主体，不自动授权；
 * - 三态结果与来源义务定位由服务端 observation 与义务台账提供，这里只做投影/校验。
 *
 * 浏览器面板与 Node 测试共用本模块；Node 入口是 server/requirements/semantic-view.mjs。
 */
import {diffWorlds, traceSha256Hex, traceStableStringify, INTERACTION_TRACE_STATUSES} from './requirements-trace.js';

export const QUERY_LIST_VIEW_SCHEMA = 'aisep-rdl-query-list-view/1';
export const COMMAND_FORM_VIEW_SCHEMA = 'aisep-rdl-command-form-view/1';
export const QUERY_RESULT_VIEW_SCHEMA = 'aisep-rdl-query-result-view/1';
export const INTERACTION_DIAGNOSTIC_CODES = Object.freeze([
  'PRESENTATION_BINDING_MISSING', 'PRESENTATION_BINDING_KIND_MISMATCH', 'PRESENTATION_BINDING_TARGET_UNKNOWN',
  'PRESENTATION_BINDING_CONTROL_MISSING', 'PRESENTATION_COLUMNS_NOT_PERMUTATION', 'PRESENTATION_COLUMN_FIELD_UNKNOWN',
  'PRESENTATION_WORLD_FIELD_BYPASS', 'QUERY_RESULT_ROW_FIELD_UNKNOWN', 'QUERY_RESULT_NOT_LIST',
  'QUERY_RESULT_STATUS_INVALID', 'QUERY_RESULT_ROWS_NULL_VIOLATION', 'COMMAND_INPUT_FIELD_UNKNOWN',
  'COMMAND_FORM_UNBOUND', 'SUBJECT_ROLE_UNKNOWN',
]);
export const CONTROL_TYPE_BY_VALUE_KIND = Object.freeze({
  bool: 'switch', integer: 'number', text: 'text', enum: 'select', entityRef: 'reference', list: 'list',
});
const array = value => Array.isArray(value) ? value : [];
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const str = value => typeof value === 'string' ? value : '';
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const issue = (code, path, message, severity = 'error') => ({code, path, message, severity});

/* ---- 查询/命令元数据（来自服务端 view.queries / view.model.actions） ---- */
export function controlForValueType(valueType) {
  if (!plain(valueType)) return 'unsupported';
  return CONTROL_TYPE_BY_VALUE_KIND[str(valueType.kind)] || 'unsupported';
}
export function queryById(queries, queryId) {
  return array(queries).find(query => query?.id === queryId) || null;
}
export function actionById(actions, actionId) {
  return array(actions).find(action => action?.id === actionId) || null;
}
/** 查询结果记录字段：resultType 必须是 list(record)。 */
export function queryResultFields(query) {
  const elementType = query?.resultType?.elementType;
  if (query?.resultType?.kind !== 'list' || elementType?.kind !== 'record') return [];
  return array(elementType.fields).filter(field => plain(field) && typeof field.id === 'string').map(field => ({id: field.id, valueType: field.valueType ?? null, name: str(field.name) || field.id}));
}
export function queryResultFieldIds(query) {
  return queryResultFields(query).map(field => field.id);
}
/** 投影可产出的记录字段：variable(row) = resultType 声明字段；record 表达式 = 表达式字段键。 */
export function queryProjectionFieldIds(query) {
  const resultFields = queryResultFieldIds(query);
  const projection = query?.projection;
  if (!plain(projection)) return [];
  if (projection.op === 'variable') return resultFields;
  if (projection.op === 'record' && plain(projection.fields)) {
    const keys = Object.keys(projection.fields);
    return keys.filter(key => resultFields.includes(key));
  }
  return [];
}
function bindingFor(bindings, kind, idKey, id) {
  return array(bindings).find(binding => binding?.kind === kind && binding?.[idKey] === id) || null;
}

/* ---- 命令表单：绑定动作输入字段，只显示声明输入；不显示未声明字段 ---- */
export function buildCommandForm({actions = [], model = null, bindings = []} = {}) {
  const forms = [];
  const diagnostics = [];
  for (const action of array(actions)) {
    if (!plain(action) || typeof action.id !== 'string') continue;
    const inputFields = array(action.inputFields).filter(field => plain(field) && typeof field.id === 'string').map(field => ({
      inputFieldId: field.id, name: str(field.name) || field.id, control: controlForValueType(field.valueType), valueType: clone(field.valueType ?? null),
    }));
    const binding = bindingFor(bindings, 'command-form', 'actionId', action.id);
    if (!binding) diagnostics.push(issue('COMMAND_FORM_UNBOUND', '/model/actions', `命令 ${action.id} 没有 command-form presentation 绑定；表单不能凭空生成控件`, 'warning'));
    const knownInputIds = inputFields.map(field => field.inputFieldId);
    for (const [index, entry] of array(binding?.inputFields).entries()) {
      if (!plain(entry) || typeof entry.inputFieldId !== 'string') continue;
      if (!knownInputIds.includes(entry.inputFieldId)) diagnostics.push(issue('COMMAND_INPUT_FIELD_UNKNOWN', `/presentationBindings/${index}/inputFields`, `绑定输入字段 ${entry.inputFieldId} 不是命令 ${action.id} 的声明输入`));
    }
    const controlIds = Object.fromEntries(array(binding?.inputFields).filter(entry => plain(entry) && typeof entry.inputFieldId === 'string').map(entry => [entry.inputFieldId, str(entry.controlId) || entry.inputFieldId]));
    forms.push({
      schema: COMMAND_FORM_VIEW_SCHEMA, actionId: action.id, name: str(action.name) || action.id, entityId: action.entityId ?? null,
      allowedRoles: array(action.allowedRoles).filter(role => typeof role === 'string'),
      controlId: binding?.controlId ?? null, bindingId: binding?.id ?? null,
      inputFields: inputFields.map(field => ({...field, controlId: controlIds[field.inputFieldId] ?? null})),
      bound: Boolean(binding),
    });
  }
  return {schema: COMMAND_FORM_VIEW_SCHEMA, forms, diagnostics};
}

/* ---- 查询列表：列序/列字段必须来自绑定 + projection，不能读 world 字段 ---- */
export function buildQueryList({queries = [], bindings = [], model = null, specIdentity = null} = {}) {
  const lists = [];
  const diagnostics = [];
  const worldFieldIds = new Set(array(model?.entities).flatMap(entity => array(entity?.fields).map(field => field?.id)).filter(id => typeof id === 'string'));
  for (const query of array(queries)) {
    if (!plain(query) || typeof query.id !== 'string') continue;
    const resultFields = queryResultFields(query);
    const resultFieldIds = resultFields.map(field => field.id);
    const projectionFieldIds = queryProjectionFieldIds(query);
    const allowedFieldIds = resultFieldIds.filter(id => projectionFieldIds.includes(id));
    const binding = bindingFor(bindings, 'query-list', 'queryId', query.id);
    if (!binding) {
      diagnostics.push(issue('PRESENTATION_BINDING_MISSING', '/presentationBindings', `查询 ${query.id} 没有 query-list 绑定；默认列只按 resultType 声明顺序显示`, 'warning'));
    }
    if (binding && binding.targetObjectId !== undefined && binding.targetObjectId !== query.id) diagnostics.push(issue('PRESENTATION_BINDING_TARGET_UNKNOWN', '/presentationBindings', `绑定目标 ${String(binding.targetObjectId)} 与查询 ${query.id} 不一致`));
    // resultFields 必须覆盖列（置换校验由服务端 T09 合同负责，这里再拒绝越界列）。
    const declared = array(binding?.resultFields).filter(field => plain(field) && typeof field.fieldId === 'string').map(field => ({fieldId: field.fieldId, controlId: str(field.controlId) || field.fieldId, control: str(field.control) || 'text'}));
    for (const [index, field] of declared.entries()) {
      if (!resultFieldIds.includes(field.fieldId)) diagnostics.push(issue('PRESENTATION_COLUMN_FIELD_UNKNOWN', `/presentationBindings/${index}/resultFields`, `绑定结果字段 ${field.fieldId} 不在查询 ${query.id} 的 resultType 中`));
      if (worldFieldIds.has(field.fieldId) && !resultFieldIds.includes(field.fieldId)) diagnostics.push(issue('PRESENTATION_WORLD_FIELD_BYPASS', `/presentationBindings/${index}/resultFields`, `绑定字段 ${field.fieldId} 是实体 world 字段，不能绕过查询 visibility 直接展示`));
    }
    const columnIds = array(binding?.columnFieldIds).filter(id => typeof id === 'string');
    const declaredIds = declared.map(field => field.fieldId);
    const columns = [];
    if (binding && columnIds.length) {
      const sortedDeclared = [...declaredIds].sort();
      const sortedColumns = [...columnIds].sort();
      if (traceStableStringify(sortedDeclared) !== traceStableStringify(sortedColumns)) diagnostics.push(issue('PRESENTATION_COLUMNS_NOT_PERMUTATION', '/presentationBindings/columnFieldIds', `列序 ${columnIds.join('、')} 必须是 resultFields ${declaredIds.join('、') || '（空）'} 的置换`));
      for (const [index, fieldId] of columnIds.entries()) {
        const declaredField = declared.find(field => field.fieldId === fieldId);
        if (!declaredField) { diagnostics.push(issue('PRESENTATION_COLUMN_FIELD_UNKNOWN', `/presentationBindings/columnFieldIds/${index}`, `列 ${fieldId} 未在 resultFields 中声明`)); continue; }
        if (!allowedFieldIds.includes(fieldId)) { diagnostics.push(issue('QUERY_RESULT_ROW_FIELD_UNKNOWN', `/presentationBindings/columnFieldIds/${index}`, `列 ${fieldId} 不能被查询投影产出（visibility/projection 边界）`)); continue; }
        columns.push({fieldId, controlId: declaredField.controlId, control: declaredField.control, label: str(resultFields.find(field => field.id === fieldId)?.name) || fieldId});
      }
    } else {
      for (const field of resultFields.filter(field => allowedFieldIds.includes(field.id))) columns.push({fieldId: field.id, controlId: null, control: controlForValueType(field.valueType), label: field.name});
    }
    lists.push({
      schema: QUERY_LIST_VIEW_SCHEMA, queryId: query.id, name: str(query.name) || query.id, queryIndex: array(queries).indexOf(query),
      allowedRoles: array(query.allowedRoles).filter(role => typeof role === 'string'),
      sourceRefs: array(query.sourceRefs).filter(ref => typeof ref === 'string'),
      bindingId: binding?.id ?? null, controlId: binding?.controlId ?? null, bound: Boolean(binding),
      columns, resultFieldIds, projectionFieldIds, resultFields: clone(resultFields),
    });
  }
  return {schema: QUERY_LIST_VIEW_SCHEMA, lists, diagnostics, specIdentity: plain(specIdentity) ? clone(specIdentity) : null};
}

/* ---- 查询结果投影：行字段只能来自 projection；多出来的 world 字段必须拒绝 ---- */
export function projectQueryRows(list, observation) {
  const diagnostics = [];
  const columns = array(list?.columns);
  const fieldIds = array(list?.resultFieldIds);
  if (!plain(observation)) return {schema: QUERY_RESULT_VIEW_SCHEMA, status: null, columns, rows: [], diagnostics: [issue('QUERY_RESULT_STATUS_INVALID', '/status', '缺少查询观察结果')]};
  if (!INTERACTION_TRACE_STATUSES.includes(observation.status)) diagnostics.push(issue('QUERY_RESULT_STATUS_INVALID', '/status', '查询状态必须是 allowed|denied|blocked'));
  const rows = [];
  if (observation.status === 'allowed') {
    if (!Array.isArray(observation.rows)) diagnostics.push(issue('QUERY_RESULT_NOT_LIST', '/rows', 'allowed 查询必须返回 rows 数组'));
    else {
      for (const [index, row] of observation.rows.entries()) {
        if (!plain(row)) { diagnostics.push(issue('QUERY_RESULT_ROW_FIELD_UNKNOWN', `/rows/${index}`, '查询行必须是记录对象')); continue; }
        for (const key of Object.keys(row)) if (!fieldIds.includes(key)) diagnostics.push(issue('QUERY_RESULT_ROW_FIELD_UNKNOWN', `/rows/${index}/${key}`, `行字段 ${key} 不在查询 resultType 中；不得从 world 字段直接补列`));
        const cells = columns.map(column => ({fieldId: column.fieldId, value: Object.hasOwn(row, column.fieldId) ? clone(row[column.fieldId]) : null, present: Object.hasOwn(row, column.fieldId)}));
        rows.push({index, cells, raw: Object.fromEntries(Object.entries(row).filter(([key]) => fieldIds.includes(key)).map(([key, value]) => [key, clone(value)]))});
      }
    }
  } else if (observation.rows !== null) diagnostics.push(issue('QUERY_RESULT_ROWS_NULL_VIOLATION', '/rows', 'denied/blocked 查询的 rows 必须为 null'));
  return {
    schema: QUERY_RESULT_VIEW_SCHEMA,
    status: observation.status ?? null,
    allowed: observation.status === 'allowed',
    columns,
    rows,
    rowCount: rows.length,
    reasonCodes: array(observation.reasonCodes).filter(code => typeof code === 'string'),
    diagnostics: [...diagnostics, ...array(observation.diagnostics).map(item => clone(item)).slice(0, 32)],
    identity: plain(observation.identity) ? clone(observation.identity) : null,
    worldUnchanged: observation.worldUnchanged === true,
  };
}

/* ---- 三态 + 完整差异 + 来源义务定位（展示用纯投影） ---- */
export const STATUS_LABELS = Object.freeze({allowed: 'allowed（允许）', denied: 'denied（拒绝）', blocked: 'blocked（阻断）'});
export function describeInteractionObservation({observation = null, beforeWorld = {}, queryList = null} = {}) {
  if (!plain(observation)) return null;
  const status = observation.status ?? null;
  const command = queryList === null;
  const afterWorld = command && plain(observation.state) ? observation.state : beforeWorld;
  return {
    status,
    statusLabel: STATUS_LABELS[status] || '未返回状态',
    reasonCodes: array(observation.reasonCodes).filter(code => typeof code === 'string'),
    notices: array(observation.notices).filter(item => typeof item === 'string'),
    diagnostics: array(observation.diagnostics).map(item => clone(item)).slice(0, 32),
    changed: command ? diffWorlds(beforeWorld, afterWorld) : [],
    worldUnchanged: command ? traceStableStringify(beforeWorld) === traceStableStringify(afterWorld) : observation.worldUnchanged === true,
    rows: !command && status === 'allowed' ? array(observation.rows).map(row => clone(row)) : null,
    identity: plain(observation.identity) ? clone(observation.identity) : null,
  };
}

/** 来源义务定位：只按查询/命令 sourceRefs 与义务 sourceId/objectRefs 的交集定位，不制造新义务。 */
export function locateSourceObligations({sourceRefs = [], objectId = null, ledger = null} = {}) {
  const refs = new Set(array(sourceRefs).filter(ref => typeof ref === 'string'));
  const obligations = array(ledger?.items).filter(item => plain(item));
  const matches = obligations.filter(item => {
    const sourceId = str(item.sourceId);
    const objectRefs = array(item.objectRefs).filter(ref => typeof ref === 'string');
    if (sourceId && refs.has(sourceId)) return true;
    return Boolean(objectId) && objectRefs.includes(objectId);
  }).map(item => ({obligationId: item.id ?? item.obligationId ?? null, sourceId: item.sourceId ?? null, kind: item.kind ?? null, representation: item.representation ?? null, text: str(item.text).slice(0, 400)}));
  return {
    located: matches.length > 0,
    matches,
    diagnostics: matches.length ? [] : [issue('OBLIGATION_LOCATOR_MISSING', '/sourceObligations', '当前查询/命令的 sourceRefs 没有定位到来源义务；观察不等于义务已覆盖', 'warning')],
  };
}

/** 本次观察主体（角色/合成主体）：只记录，不授予权限。 */
export function interactionSubject({actorId = null, actorRoles = []} = {}) {
  return {
    actorId: typeof actorId === 'string' && actorId ? actorId : null,
    actorRoles: [...new Set(array(actorRoles).filter(role => typeof role === 'string' && role))],
    authorization: 'explicit_subject_not_granted',
  };
}
export function parseActorRoles(text) {
  return [...new Set(String(text || '').split(/[\s,，;；]+/).map(value => value.trim()).filter(Boolean))];
}
/** 角色切换后的可用动作提示：只提示模型声明的 allowedRoles，不做授权判断。 */
export function subjectRoleCompatibility(subject, declaredRoles) {
  const roles = array(subject?.actorRoles);
  const declared = array(declaredRoles).filter(role => typeof role === 'string');
  if (!declared.length) return {declared: [], compatible: true, note: '声明为公开动作（不限制角色）'};
  const compatible = roles.some(role => declared.includes(role));
  return {declared: [...declared], compatible, note: compatible ? '主体角色命中声明允许角色' : '主体角色不在声明允许角色内；执行器会拒绝'};
}
/** 查询结果 hash（与 executeQuery identity.worldHash/resultHash 相互独立、仅用于证据复算）。 */
export function queryRowsHash(rows) {
  try { return traceSha256Hex(JSON.stringify(rows)); } catch { return null; }
}
