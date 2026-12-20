// space/drafting/draft-plan-materialize.mjs — 把确定性 semantic plan 物化为 AISEP draft（task-76）。
// 只做 plan → draft 的确定性投影：不读/缓存任何既有 draft，不跨说法复用 draft；每个说法用自身
// inputText 独立物化 envelope（inputText/clauses/sources），语义部分完全来自共享 plan。
import {splitInputClauses} from './draft-schema.mjs';

export const PLAN_MATERIALIZER_VERSION = 'draft-plan-materialize/1';
const asArray = value => (Array.isArray(value) ? value : []);
const ROLE_NAMES = Object.freeze({
  'role.sales_user': '销售员', 'role.stock_user': '仓库管理员', 'role.no_group_internal': '没有业务组的内部用户',
  'role.system_admin': '系统管理员', 'role.portal_customer': '门户客户', 'role.project_user': '项目用户',
  'role.survey_user': '调查用户', 'role.hr_officer': '人事专员', 'role.account_user': '会计用户', 'role.sales_manager': '销售经理',
});
const CLAUSE_KIND_CYCLE = ['scope', 'behavior', 'policy', 'goal', 'observation', 'interaction_request', 'example', 'exception', 'unknown'];
const clauseStage = kind => (kind === 'scope' || kind === 'goal' ? 'interaction' : kind === 'policy' ? 'system' : 'behavior');

const fieldToDraft = field => ({
  id: field.id, name: field.name, type: field.type,
  ...(field.unit ? {unit: field.unit} : {}),
  ...(field.minimum !== undefined ? {minimum: field.minimum} : {}),
});

export function materializePlanDraft(plan, {inputText} = {}) {
  const text = String(inputText ?? '');
  const split = splitInputClauses(text);
  if (!split.length) return {ok: false, reason: 'no-clauses'};
  const clauses = split.map((clause, index) => {
    const kind = CLAUSE_KIND_CYCLE[index % CLAUSE_KIND_CYCLE.length];
    return {text: clause.text, kind, targetStage: clauseStage(kind)};
  });
  const sources = [{id: 'source.user.1', kind: 'user_stated', text}];
  const roles = asArray(plan.roles).length ? asArray(plan.roles) : ['role.no_group_internal'];
  const roleEntries = roles.map(roleId => ({id: roleId, name: ROLE_NAMES[roleId] ?? roleId}));
  const entities = asArray(plan.entities).map(entity => ({
    id: entity.id,
    name: entity.name,
    ...(entity.odooModel ? {odooModel: entity.odooModel} : {}),
    fields: [{
      id: entity.rowFieldId ?? 'field.record.rows',
      name: '业务记录',
      type: 'list',
      default: [],
      element: {fields: asArray(entity.rowFields).map(fieldToDraft)},
    }],
  }));
  const actions = asArray(plan.actions).map(action => ({
    id: action.id, name: action.verb + ' 记录', entityId: action.entityId,
    inputFields: asArray(action.inputFields).map(fieldToDraft),
    allowedRoles: asArray(action.allowedRoles).length ? asArray(action.allowedRoles) : roles,
    guard: action.guard ?? null,
    effects: asArray(action.effects),
  }));
  const queries = asArray(plan.queries).map(query => ({
    id: query.id, name: '业务历史', sourceFieldId: query.sourceFieldId,
    allowedRoles: asArray(query.allowedRoles).length ? asArray(query.allowedRoles) : roles,
    orderByFieldId: query.orderByFieldId, businessKey: query.businessKey,
  }));
  const rowFieldId = entities[0]?.fields?.[0]?.id;
  const trajectory = {
    id: plan.trajectory?.id ?? 'trajectory.record.main',
    name: plan.trajectory?.name ?? '主路径',
    initial: {[rowFieldId]: []},
    steps: asArray(plan.trajectory?.steps).map((step, index) => {
      // 编译器 observer alias 需 safe identifier：步骤 id 必须以字母开头（step.<verb>）。
      const verb = String(step.actionId ?? 'action').split('.').at(-1).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'action';
      return {id: 'step.' + verb + (index > 0 && asArray(plan.trajectory.steps).filter(item => item.actionId === step.actionId).length > 1 ? '_' + index : ''), label: '步骤 ' + (index + 1), actionId: step.actionId, input: step.input};
    }),
  };
  const draft = {
    schema: 'aisep-rdl-space-draft/1',
    title: '确定性语义计划生成',
    summary: '由 deterministic semantic plan 物化：场景 ' + (plan.scenario ?? '（未抽取）') + '；角色 ' + roles.join('、') + '；动作 ' + asArray(plan.actions).map(action => action.verb).join('、') + '。',
    domain: plan.profileId ?? '业务',
    inputText: text,
    clauses,
    sources,
    entities,
    roles: roleEntries,
    actions,
    queries,
    trajectory,
    holes: [],
    invariants: [],
    ...(asArray(plan.configConditions).length ? {configConditions: asArray(plan.configConditions)} : {}),
    notes: ['plan=' + plan.schema + '; planHash=' + plan.hash, '确定性 plan 物化；每个说法独立使用自身 inputText；未读 held-out；V3/V4 未执行'],
  };
  return {ok: true, draft};
}
