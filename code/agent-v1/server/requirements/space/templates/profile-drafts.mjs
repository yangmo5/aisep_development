// space/templates/profile-drafts.mjs — P4 通用 profile 草稿工厂（task-31；P7S-03 语义修复 task-75）。
//
// 从 Odoo profile registry（./odoo-profiles.mjs）确定性生成两类草稿：
// 1. buildProfileExampleDraft(profileId)：提示词用最小可验证示例（无待决洞）；
// 2. buildProfileSeedDraft(profileId)：种子空间的业务基线草稿（全部实体/角色，无待决洞，
//    不擅自替用户决定业务政策），由 ./profile-space.mjs 经既有 compileDraft 管线实例化为
//    aisep-rdl-space/1 种子。
//
// P7S-03（task-75）语义修复：
// - 删除旧通用形状：主实体列表元素固定 {recordId:text, done:bool} + action.<app>.register /
//   action.<app>.complete（“登记/完成”）。该形状把“模板示例”当成“真实 Odoo 映射”，
//   在已绑定 Odoo 模型的主实体上没有 Odoo 依据（模型名只经 pinned manifest 注入），且绕过了
//   drafting/draft-hardgate.mjs（只识别 order.complete/done 字面量）。
// - 改为按 profile 的业务语义（唯一数据源：./odoo-profiles.mjs#PROFILE_DRAFT_SEMANTICS）：
//   字段取 entityTemplates 的 keyFields 语义；动作使用真实 Odoo 状态机
//   （订单 state/invoice_status、picking state/button_validate 等真实状态机）或标准 CRUD
//   （create/write）与业务写入（部门/负责人/问卷发布）；未绑定 profile 只做
//   业务近似并显式声明不绑定。
// - 生成时 fail-closed 调用 templates/profile-draft-gate.mjs：绑定实体出现布尔 done/
//   完成字段、complete/register 动作或库存非负写死即拒绝返回（PROFILE_DRAFT_GATE_FAILED）。
//
// 约束（P4 协议 §3.5 / task-31 验收 + P7S-03）：
// - 本文件不出现任何硬编码 xmlid/模型名：模型/组/菜单/动作/视图/报表只经
//   odoo-profiles.mjs 从 pinned manifest 过滤后的 facts 注入；业务语义（字段/动作/状态）
//   只经 PROFILE_DRAFT_SEMANTICS 注入。profile 声明了但 manifest 未收录的引用不写入草稿，
//   改为 notes/gap 明示（不得编造）。
// - 输出确定性：同 profile 同参数逐字节稳定；示例经 validateDraft→compileDraft→
//   validateCompiledSpace（V0/V1/V2），不声称 V3/V4。
// - 状态/动作是**需求空间语义声明**：真实 Odoo 状态/动作命名不等于 live Odoo 执行证据；
//   V3 NOT EXECUTED / V4 未运行。
// - 不读封存 held-out 数据，不含 held-out caseId 或场景文本。
import {
  CONFIG_AXES,
  GENERAL_PROFILE_ID,
  PROFILE_DRAFT_SEMANTICS,
  PROFILE_VERSION,
  isKnownProfileId,
  pinnedManifestIndex,
  profileHonestyClaims,
  profileManifestFacts,
  resolveProfile,
} from './odoo-profiles.mjs';
import {checkProfileDraftSemantics} from './profile-draft-gate.mjs';

export const PROFILE_DRAFT_SCHEMA_ID = 'aisep-rdl-space-draft/1';

const CLAUSE_TERMINATORS = new Set(['。', '！', '？', '!', '?', '；', ';']);
const ID_TOKEN_PATTERN = /^[A-Za-z][A-Za-z0-9._:-]*$/;
const AXIS_BY_ID = new Map(CONFIG_AXES.map(axis => [axis.axisId, axis]));

const fail = (code, message, extra = {}) => {
  const error = new Error(code + ': ' + message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

const toIdToken = value => {
  const token = String(value ?? '').replace(/[^A-Za-z0-9._:-]+/g, '_').replace(/^_+|_+$/g, '');
  return ID_TOKEN_PATTERN.test(token) ? token : null;
};

const humanRoleName = roleId => String(roleId).replace(/^role\./, '').replaceAll('_', ' ');

/** 确定性分句（与 draft-schema 的 inputText/clauses 校验规则一致）。 */
export function splitProfileText(text) {
  const source = String(text ?? '');
  const clauses = [];
  let buffer = '';
  const flush = () => {
    const trimmed = buffer.trim();
    if (trimmed.length >= 2) clauses.push(trimmed);
    buffer = '';
  };
  for (const char of source) {
    if (char === '\n') { flush(); continue; }
    buffer += char;
    if (CLAUSE_TERMINATORS.has(char)) flush();
  }
  flush();
  return clauses;
}

function assertProfile(profileId) {
  if (typeof profileId !== 'string' || !profileId.length) throw fail('PROFILE_UNKNOWN', 'a profile id is required', {profileId: String(profileId)});
  if (!isKnownProfileId(profileId)) throw fail('PROFILE_UNKNOWN', 'unknown Odoo profile ' + profileId, {profileId});
  if (profileId === GENERAL_PROFILE_ID) throw fail('PROFILE_EXAMPLE_UNAVAILABLE', 'profile.general cannot produce a domain draft example; ask a clarification question first', {profileId});
  return resolveProfile(profileId);
}

/** P7S-03：profile 业务语义（只由 registry 注入；缺失即 fail-closed）。 */
function profileDraftSemantics(profile) {
  const semantics = PROFILE_DRAFT_SEMANTICS[profile.profileId];
  if (!semantics) throw fail('PROFILE_DRAFT_SEMANTICS_MISSING', 'profile ' + profile.profileId + ' 没有业务语义定义（P7S-03 registry 缺失）', {profileId: profile.profileId});
  if (typeof semantics.recordKey?.id !== 'string' || !semantics.recordKey.id.length) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile ' + profile.profileId + ' 缺少 recordKey.id', {profileId: profile.profileId});
  if (typeof semantics.create?.id !== 'string' || !semantics.create.id.length) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile ' + profile.profileId + ' 缺少 create 动作定义', {profileId: profile.profileId});
  const seen = new Set([semantics.recordKey.id]);
  for (const field of semantics.fields ?? []) {
    if (typeof field.id !== 'string' || !field.id.length) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile ' + profile.profileId + ' 字段缺少 id', {profileId: profile.profileId});
    if (seen.has(field.id)) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile ' + profile.profileId + ' 字段 id 重复：' + field.id, {profileId: profile.profileId});
    if (!['text', 'integer', 'bool'].includes(field.type)) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile ' + profile.profileId + ' 字段 ' + field.id + ' 类型非法：' + String(field.type), {profileId: profile.profileId});
    seen.add(field.id);
  }
  return semantics;
}

/** P7S-03 模板 hard gate：不允许模板再生成绑定实体 done/complete/register 或库存非负形状。 */
function assertProfileDraftSemantics(draft, profileId) {
  const checked = checkProfileDraftSemantics(draft);
  if (checked.ok) return draft;
  const first = checked.violations[0];
  const error = fail('PROFILE_DRAFT_GATE_FAILED', 'profile ' + profileId + ' 草稿触发 P7S-03 hard gate：' + first.code + ' ' + first.path + '；' + first.message);
  error.violations = checked.violations;
  error.profileId = profileId;
  throw error;
}

function presentationMatches(presentation, model) {
  if (!model) return {menus: [], actions: [], views: [], reports: []};
  return {
    menus: presentation.menus.filter(entry => entry.model === null || entry.model === model),
    actions: presentation.actions.filter(entry => entry.model === model),
    views: presentation.views.filter(entry => entry.model === model),
    reports: presentation.reports.filter(entry => entry.model === model),
  };
}

function roleGroupClosure(index, role) {
  const closure = new Set();
  for (const xmlid of role.odooGroups ?? []) {
    for (const implied of index.groups.get(xmlid)?.allImplied ?? [xmlid]) closure.add(implied);
  }
  return closure;
}

function reportVisibleToRole(report, role, index) {
  if (!report.groups.length) return true;
  const closure = roleGroupClosure(index, role);
  return report.groups.some(group => closure.has(group));
}

function selectPrimaryEntity(profile, facts) {
  let best = null;
  for (const candidate of facts.boundModels) {
    const matches = presentationMatches(facts.presentation, candidate.odooModel);
    const score = matches.menus.length + matches.actions.length + matches.views.length + matches.reports.length;
    if (!best || score > best.score) best = {entityId: candidate.entityId, odooModel: candidate.odooModel, score, matches};
  }
  if (best && best.score > 0) return best;
  if (facts.boundModels.length) {
    const first = facts.boundModels[0];
    return {entityId: first.entityId, odooModel: first.odooModel, score: 0, matches: presentationMatches(facts.presentation, first.odooModel)};
  }
  const fallback = (profile.entityTemplates ?? [])[0];
  return {entityId: fallback?.entityId ?? profile.app.id, odooModel: null, score: 0, matches: {menus: [], actions: [], views: [], reports: []}};
}

function buildRoles(profile, facts, {includeAll}) {
  const boundById = new Map(facts.boundRoles.map(role => [role.roleId, role]));
  const roles = [];
  for (const binding of profile.roleBindings ?? []) {
    const bound = boundById.get(binding.roleId);
    if (!includeAll && roles.length > 0) break;
    const role = {id: binding.roleId, name: humanRoleName(binding.roleId)};
    if (bound) {
      role.odooGroups = [...bound.odooGroups];
      if (bound.userType) role.userType = bound.userType;
      if (bound.privilege) role.privilege = bound.privilege;
    }
    roles.push(role);
  }
  if (!roles.length) {
    const fallbackId = (profile.roleBindings ?? [])[0]?.roleId ?? 'role.' + profile.app.id + '.operator';
    roles.push({id: fallbackId, name: humanRoleName(fallbackId)});
  }
  return roles;
}

/** 主实体列表元素字段：业务键 + PROFILE_DRAFT_SEMANTICS 字段（真实 keyFields 语义）。 */
function buildElementFields(semantics) {
  const fields = [{id: semantics.recordKey.id, name: semantics.recordKey.label, type: 'text'}];
  for (const field of semantics.fields) {
    fields.push({
      id: field.id,
      name: field.label,
      type: field.type,
      ...(field.type === 'integer' ? {unit: field.unit ?? '1'} : {}),
    });
  }
  return fields;
}

function literalFor(field, value) {
  if (field.type === 'integer') {
    const safe = Number.isSafeInteger(value) ? value : 0;
    return {literal: {type: 'integer', value: safe, ...(field.unit ? {unit: field.unit} : {})}};
  }
  if (field.type === 'bool') return {literal: {type: 'bool', value: Boolean(value)}};
  return {literal: {type: 'text', value: String(value ?? '')}};
}

function defaultScalar(field) {
  if (field.type === 'integer') return 0;
  if (field.type === 'bool') return false;
  return '';
}

function createInputFields(semantics) {
  const prefix = semantics.create.id;
  const fields = [{id: prefix + '.' + semantics.recordKey.id, name: semantics.recordKey.label, type: 'text'}];
  for (const input of semantics.create.extraInputs ?? []) {
    fields.push({id: prefix + '.' + input.id, name: input.label, type: input.type, ...(input.type === 'integer' ? {unit: input.unit ?? '1'} : {})});
  }
  return fields;
}

function createValueExpression(field, semantics) {
  const prefix = semantics.create.id;
  if ((semantics.create.extraInputs ?? []).some(input => input.id === field.id)) return {input: prefix + '.' + field.id};
  const derived = semantics.create.derived?.[field.id];
  if (Array.isArray(derived) && derived.length === 2) {
    return {add: [{input: prefix + '.' + derived[0]}, {input: prefix + '.' + derived[1]}]};
  }
  const initial = semantics.create.initial ?? {};
  const value = Object.hasOwn(initial, field.id) ? initial[field.id] : defaultScalar(field);
  return literalFor(field, value);
}

function buildCreateAction(semantics, {appKey, primaryEntityId, rowsFieldId, elementFields, primaryRoleId}) {
  const recordKey = semantics.recordKey;
  const keyInputId = semantics.create.id + '.' + recordKey.id;
  const record = {};
  for (const field of elementFields) {
    record[field.id] = field.id === recordKey.id ? {input: keyInputId} : createValueExpression(field, semantics);
  }
  return {
    keyInputId,
    action: {
      id: 'action.' + appKey + '.' + semantics.create.id,
      name: semantics.create.label,
      entityId: primaryEntityId,
      inputFields: createInputFields(semantics),
      allowedRoles: [primaryRoleId],
      guard: {not: {hasKey: {from: {field: rowsFieldId}, key: {[recordKey.id]: {input: keyInputId}}}}},
      effects: [{fieldId: rowsFieldId, expr: {appendRecord: record}}],
    },
  };
}

function buildTransitionAction(semantics, {appKey, primaryEntityId, rowsFieldId, elementFields, primaryRoleId}) {
  const transition = semantics.transition;
  if (!transition) return null;
  const fieldMeta = elementFields.find(field => field.id === transition.fieldId);
  if (!fieldMeta) throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile 语义 transition.fieldId ' + String(transition.fieldId) + ' 不在主实体字段中');
  const recordKey = semantics.recordKey;
  const keyInputId = transition.id + '.' + recordKey.id;
  const keyExpr = {input: keyInputId};
  const keyRef = {from: {field: rowsFieldId}, key: {[recordKey.id]: keyExpr}};
  const hasKey = {hasKey: keyRef};
  const inputFields = [{id: keyInputId, name: recordKey.label, type: 'text'}];
  let guard = hasKey;
  let updateExpr;
  if (Object.hasOwn(transition, 'from')) {
    updateExpr = literalFor(fieldMeta, transition.to);
    const fromValues = Array.isArray(transition.from) ? transition.from : [];
    const compares = fromValues.map(value => ({compare: ['eq', {readByKey: {...keyRef, fieldId: transition.fieldId}}, literalFor(fieldMeta, value)]}));
    if (compares.length) guard = {and: [hasKey, compares.length === 1 ? compares[0] : {or: compares}]};
  } else if (transition.input) {
    const input = transition.input;
    inputFields.push({id: transition.id + '.' + input.id, name: input.label, type: input.type, ...(input.type === 'integer' ? {unit: input.unit ?? '1'} : {})});
    updateExpr = {input: transition.id + '.' + input.id};
  } else {
    throw fail('PROFILE_DRAFT_SEMANTICS_INVALID', 'profile 语义 transition 必须声明 from/to 或 input');
  }
  return {
    keyInputId,
    action: {
      id: 'action.' + appKey + '.' + transition.id,
      name: transition.label,
      entityId: primaryEntityId,
      inputFields,
      allowedRoles: [primaryRoleId],
      guard,
      effects: [{fieldId: rowsFieldId, expr: {updateByKey: {...keyRef, fields: {[transition.fieldId]: updateExpr}}}}],
    },
  };
}

function buildEntities(profile, facts, primary, semantics, {includeAll}) {
  const appKey = profile.app.id;
  const primaryEntityId = 'entity.' + appKey;
  const rowsFieldId = 'field.' + appKey + '.rows';
  const elementFields = buildElementFields(semantics);
  const entities = [{
    id: primaryEntityId,
    name: semantics.primaryLabel,
    ...(primary.odooModel ? {odooModel: primary.odooModel} : {}),
    fields: [{
      id: rowsFieldId,
      name: '记录',
      type: 'list',
      element: {fields: elementFields},
      default: [],
    }],
  }];
  if (includeAll) {
    for (const template of profile.entityTemplates ?? []) {
      if (template.entityId === primary.entityId) continue;
      const token = toIdToken(template.entityId) ?? 'record';
      const entityId = 'entity.' + appKey + '.' + token;
      if (entities.some(entity => entity.id === entityId)) continue;
      const bound = facts.boundModels.find(entry => entry.entityId === template.entityId);
      entities.push({
        id: entityId,
        name: String(template.entityId),
        ...(bound ? {odooModel: bound.odooModel} : {}),
        fields: [{id: 'field.' + appKey + '.' + token + '.summary', name: '摘要', type: 'text'}],
      });
    }
  }
  return {entities, primaryEntityId, rowsFieldId, elementFields};
}

function buildPresentation(profile, facts, primary, role, index) {
  const entityId = 'entity.' + profile.app.id;
  const matches = primary.matches;
  const hasBoundRole = Boolean(role?.odooGroups?.length);
  const roleIds = hasBoundRole ? [role.id] : [];
  const presentation = {};
  if (matches.menus.length) {
    presentation.menus = matches.menus.map((entry, position) => {
      const item = {id: 'presentation.menu.' + position, ref: entry.ref, entityId};
      if (roleIds.length && (entry.groups.length === 0 || entry.groups.some(group => roleGroupClosure(index, role).has(group)))) item.roles = roleIds;
      if (entry.boundActionRef && entry.boundActionRef === entry.windowActionRef) item.actionRef = entry.boundActionRef;
      return item;
    });
  }
  if (matches.actions.length) {
    presentation.actions = matches.actions.map((entry, position) => ({
      id: 'presentation.action.' + position,
      ref: entry.ref,
      entityId,
      ...(roleIds.length ? {roles: roleIds} : {}),
    }));
  }
  if (matches.views.length) {
    presentation.views = matches.views.map((entry, position) => ({
      id: 'presentation.view.' + position,
      ref: entry.ref,
      entityId,
      type: entry.type,
      primary: true,
    }));
  }
  const visibleReports = matches.reports.filter(report => !hasBoundRole || reportVisibleToRole(report, role, index));
  if (visibleReports.length) {
    presentation.reports = visibleReports.map((entry, position) => ({
      id: 'presentation.report.' + position,
      ref: entry.ref,
      entityId,
      format: entry.format,
      ...(roleIds.length ? {roles: roleIds} : {}),
    }));
  }
  return Object.keys(presentation).length ? presentation : null;
}

function buildPolicyFacts(profile) {
  const list = [];
  for (const axisId of profile.configAxes ?? []) {
    const name = String(axisId).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
    if (!name) continue;
    const axis = AXIS_BY_ID.get(axisId);
    list.push({name: 'profile-' + name, value: axis ? axis.evidenceStatus : 'declared-config-axis'});
  }
  return list;
}

function buildNotes(profile, honesty, semantics) {
  const notes = [
    'profile=' + profile.profileId + '（' + PROFILE_VERSION + '）；Odoo 引用只来自 pinned manifest',
    '边界：V1 静态一致性 + V2 编译/投影；recordRules/ACL/菜单/报表未在 live Odoo 执行',
    semantics.semanticsNote,
  ];
  for (const claim of honesty) {
    if (notes.length >= 8) break;
    const line = '不得声称：' + claim;
    notes.push(line.length > 500 ? line.slice(0, 499) + '…' : line);
  }
  return notes;
}

function buildTrajectory(semantics, {appKey, rowsFieldId, createAction, transitionAction}) {
  const example = semantics.example ?? {};
  const record = String(example.record ?? 'R-1');
  const transition = semantics.transition;
  const createInput = {[createAction.keyInputId]: record};
  for (const input of semantics.create.extraInputs ?? []) {
    createInput[semantics.create.id + '.' + input.id] = Object.hasOwn(example.createInputs ?? {}, input.id)
      ? example.createInputs[input.id]
      : defaultScalar(input);
  }
  const steps = [{
    id: 'step.' + semantics.create.id,
    label: semantics.create.label + ' ' + record,
    actionId: createAction.action.id,
    input: createInput,
  }];
  if (transitionAction && transition) {
    const transitionInput = {[transitionAction.keyInputId]: record};
    if (transition.input) {
      transitionInput[transition.id + '.' + transition.input.id] = Object.hasOwn(example.transitionInputs ?? {}, transition.input.id)
        ? example.transitionInputs[transition.input.id]
        : defaultScalar(transition.input);
    }
    steps.push({
      id: 'step.' + transition.id,
      label: transition.label + ' ' + record,
      actionId: transitionAction.action.id,
      input: transitionInput,
    });
  }
  return {
    id: 'trajectory.' + appKey + '.main',
    name: semantics.create.label + (transition ? '并' + transition.label : ''),
    initial: {[rowsFieldId]: []},
    steps,
  };
}

function commonDraft(profile, facts, {includeAll}) {
  const index = pinnedManifestIndex();
  const appKey = profile.app.id;
  const label = profile.app.label;
  const semantics = profileDraftSemantics(profile);
  const primary = selectPrimaryEntity(profile, facts);
  const roles = buildRoles(profile, facts, {includeAll});
  const primaryRole = roles[0];
  const {entities, primaryEntityId, rowsFieldId, elementFields} = buildEntities(profile, facts, primary, semantics, {includeAll});
  const presentation = buildPresentation(profile, facts, primary, primaryRole, index);
  const boundedOdoo = Boolean(primary.odooModel) || Boolean(primaryRole?.odooGroups?.length) || presentation !== null;
  const createAction = buildCreateAction(semantics, {appKey, primaryEntityId, rowsFieldId, elementFields, primaryRoleId: primaryRole.id});
  const transitionAction = buildTransitionAction(semantics, {appKey, primaryEntityId, rowsFieldId, elementFields, primaryRoleId: primaryRole.id});
  const transition = semantics.transition;
  const text = label + '业务：' + semantics.create.label + (transition ? '；' + transition.label : '') + '；历史可按' + semantics.recordKey.label + '查询' + (boundedOdoo && presentation ? '；按 Odoo 菜单维护并打印 PDF 报表' : '') + '。';
  const clauses = splitProfileText(text);
  const honesty = profileHonestyClaims(profile);
  const bindingLine = boundedOdoo
    ? 'Odoo 绑定只来自 pinned manifest（V1/V2，未执行 live Odoo）'
    : '本 profile 的 Odoo 绑定未收录于 pinned manifest，草稿不声明绑定';
  const capabilities = [semantics.create.label, transition?.label, '历史查询'].filter(Boolean);
  const draft = {
    schema: PROFILE_DRAFT_SCHEMA_ID,
    title: semantics.primaryLabel + '：' + semantics.create.label + (transition ? ' / ' + transition.label : ''),
    summary: '按 ' + profile.profileId + ' 生成：' + semantics.create.label + (transition ? '/' + transition.label : '') + '/历史查询；' + bindingLine + '。语义按真实 Odoo 状态/动作或标准 CRUD 声明（非 live Odoo 验证）。不得声称：' + honesty.slice(0, 2).join('；'),
    domain: appKey,
    inputText: text,
    clauses: clauses.map(clause => ({text: clause, kind: 'behavior', targetStage: 'behavior'})),
    sources: [{id: 'source.user.1', kind: 'user_stated', text}],
    scope: {
      description: [
        label + '业务：' + semantics.create.label + (transition ? '、' + transition.label : '') + '、历史查询。',
        boundedOdoo ? '含 pinned manifest 内的 Odoo 绑定声明（仅 V1/V2，未执行 live Odoo）。' : '不含 Odoo 绑定声明（profile 的模型/组未收录于 pinned manifest）。',
        '不得声称：' + honesty.slice(0, 2).join('；'),
      ].join('').slice(0, 500),
      deliveryCapabilities: capabilities.slice(0, 16),
    },
    entities,
    roles,
    policyFacts: buildPolicyFacts(profile),
    capabilities: [{id: 'capability.' + appKey + '.main', kind: 'commitment.accept', targetId: primaryEntityId}],
    actions: [createAction.action, ...(transitionAction ? [transitionAction.action] : [])],
    queries: [{
      id: 'query.' + appKey + '.history',
      name: semantics.queryLabel,
      sourceFieldId: rowsFieldId,
      allowedRoles: [primaryRole.id],
      businessKey: {scope: primaryEntityId, columns: [semantics.recordKey.id]},
    }],
    holes: [],
    trajectory: buildTrajectory(semantics, {appKey, rowsFieldId, createAction, transitionAction}),
    ...(presentation ? {presentation: {odoo: presentation}} : {}),
    notes: buildNotes(profile, honesty, semantics),
  };
  return assertProfileDraftSemantics(draft, profile.profileId);
}

/**
 * 提示词/测试用最小 profile 示例草稿（无待决洞；单主实体 + 主角色）。
 * @param {string} profileId
 */
export function buildProfileExampleDraft(profileId) {
  const profile = assertProfile(profileId);
  return commonDraft(profile, profileManifestFacts(profile), {includeAll: false});
}

/**
 * 种子空间用 profile 业务基线草稿（全部实体/角色；无待决洞，不擅自替用户决定政策）。
 * @param {string} profileId
 */
export function buildProfileSeedDraft(profileId) {
  const profile = assertProfile(profileId);
  return commonDraft(profile, profileManifestFacts(profile), {includeAll: true});
}
