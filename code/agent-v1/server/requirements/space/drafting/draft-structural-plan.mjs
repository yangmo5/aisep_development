// space/drafting/draft-structural-plan.mjs — P9-1（task-85）结构性语义计划。
//
// 设计目标：不依赖 p4-public 派生词表/逐 case 同义字串，从需求的**结构**抽取 semantic plan：
//   1) 角色：Odoo/roleCatalog 的角色名（HUMAN_ROLE_NAMES/ROLE_ID_ALIASES/ROLE_CATALOG）+
//      结构形态（词干 + 角色后缀：员/人员/代表/专员/管理员/经理/负责人/客户...），长词优先；
//   2) 动作：从 Odoo 证据（L2-L4 流程）定义的**应用能力域**识别（sales/inventory/account/
//      project/survey/hr/contacts/import/multi_company），动作族是该域的证据能力，不按说法字串；
//   3) 配置：profile CONFIG_AXES（Odoo 证据配置维度）标签的结构匹配；
//   4) 实体/模型：profile pinned manifest 事实；plan hash 只覆盖 semantic core（不含说法原文）。
// 未知不猜；不读 held-out/p4-public case；plan 是语义规格，不缓存 draft。
import {createHash} from 'node:crypto';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {HUMAN_ROLE_NAMES} from './draft-role-canon.mjs';
import {CONFIG_AXES, ROLE_CATALOG, profileManifestFacts, resolveProfile} from '../templates/odoo-profiles.mjs';

export const STRUCTURAL_PLAN_VERSION = 'aisep-structural-plan/1';
const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest('hex');
const asArray = value => (Array.isArray(value) ? value : []);
const norm = value => String(value ?? '').toLowerCase().replace(/[\s\u3000\p{P}\p{S}]+/gu, '');

// Odoo 证据（L2-L4）中的业务能力域 → 该域已证据化的动作族。动作族是证据流程的抽象，
// 不是从复述文本抽同义字（不同说法共享同一域时 plan 动作一致）。
const APP_DOMAINS = Object.freeze([
  {domain: 'multi_company', patterns: ['多公司', '多个公司', '多法人', '跨公司', '公司范围', '公司2', '记录规则按公司', 'multicompany', 'multi-company']},
  {domain: 'import', patterns: ['导入', '导出', 'csv', 'import', 'export', '试运行', '报表导出']},
  {domain: 'survey', patterns: ['问卷', '调查', '答卷', '答复', 'survey']},
  {domain: 'hr', patterns: ['员工', '人事', '入职', '部门', '岗位', 'hr', '讨论频道']},
  {domain: 'project', patterns: ['项目', '任务', 'project', 'task_in_project']},
  {domain: 'account', patterns: ['会计', '发票', '开票', '税额', '含税', '收款', '付款', '收款核销', '付款核销', 'invoice', 'tax']},
  {domain: 'contacts', patterns: ['联系人', '门户', '客户联系', 'contact', 'portal', 'partner']},
  {domain: 'inventory', patterns: ['库存', '仓库', '交货', '收货', '批次', '批号', '发货', '调拨', '移库', '盘点', '可用量', '预留', '欠单', 'stock', 'inventory']},
  {domain: 'sales', patterns: ['销售', '订单', '报价', '客户', 'sale', 'order', 'quotation']},
]);
const DOMAIN_ACTIONS = Object.freeze({
  sales: ['create', 'read', 'confirm', 'deliver', 'cancel'],
  inventory: ['create', 'read', 'receive', 'deliver', 'move', 'adjust'],
  account: ['create', 'read', 'invoice', 'pay'],
  project: ['create', 'read', 'update'],
  survey: ['create', 'read', 'publish', 'submit'],
  hr: ['create', 'read', 'update'],
  contacts: ['create', 'read', 'update'],
  import: ['create', 'read', 'import', 'export'],
  multi_company: ['create', 'read', 'update'],
});

// 角色后缀/形态（结构性、领域通用；不是逐 case 字串表）：
// stem 来自 roleCatalog 的规范显示名，suffix 表示角色类别；长词优先匹配。
const ROLE_STEMS = Object.freeze({
  'role.sales_user': {stems: ['销售', '业务'], suffixes: ['员', '人员', '代表', '专员', '员工']},
  'role.sales_manager': {stems: ['销售', '业务'], suffixes: ['经理', '主管', '负责人', '管理者']},
  'role.stock_user': {stems: ['仓库', '库存', '仓储', '仓管'], suffixes: ['管理员', '人员', '员', '员工', '专员']},
  'role.account_user': {stems: ['会计', '财务'], suffixes: ['用户', '人员', '专员', '会计']},
  'role.project_user': {stems: ['项目'], suffixes: ['用户', '成员', '人员', '工程师']},
  'role.survey_user': {stems: ['调查', '问卷', '调研'], suffixes: ['用户', '管理员', '人员', '专员']},
  'role.hr_officer': {stems: ['人事', '人力资源'], suffixes: ['专员', '管理员', '人员']},
  'role.system_admin': {stems: ['系统', '后台', 'it'], suffixes: ['管理员', '管理']},
  'role.portal_customer': {stems: ['门户', '客户'], suffixes: ['客户', '用户', '联系人', '外部客户']},
});
const ROLE_ENTRIES = (() => {
  const entries = new Map();
  const add = (roleId, alias) => {
    const key = norm(alias);
    if (!key) return;
    entries.set(key, {roleId, key});
  };
  for (const [roleId, name] of Object.entries(HUMAN_ROLE_NAMES)) add(roleId, name);
  for (const [roleId, aliases] of Object.entries(ROLE_ID_ALIASES)) for (const alias of asArray(aliases)) add(roleId, alias);
  for (const role of ROLE_CATALOG) {
    if (Array.isArray(role.aliases)) for (const alias of role.aliases) add(role.roleId, alias);
    if (role.name) add(role.roleId, role.name);
  }
  for (const [roleId, shape] of Object.entries(ROLE_STEMS)) {
    for (const stem of shape.stems) for (const suffix of shape.suffixes) add(roleId, stem + suffix);
  }
  // 通用“管理员”指系统管理员；长词优先保证仓库管理员/人事管理员等先匹配。
  add('role.system_admin', '管理员');
  // 结构性角色名最小长度 3：丢弃“销售/客户/用户/员工/人员”等裸短词，避免把普通业务名词
  // （客户、销售订单、员工档案）误当角色；角色别名仍保留“销售员/门户客户/管理员”等完整称谓。
  return [...entries.values()].filter(entry => entry.key.length >= 3)
    .sort((left, right) => right.key.length - left.key.length || (left.key < right.key ? -1 : 1));
})();

function matchRoleEntries(text) {
  const haystack = norm(text);
  const taken = new Array(haystack.length).fill(false);
  const roles = new Set();
  for (const entry of ROLE_ENTRIES) {
    if (!entry.key) continue;
    let from = 0;
    while (from <= haystack.length - entry.key.length) {
      const at = haystack.indexOf(entry.key, from);
      if (at < 0) break;
      let overlap = false;
      for (let i = at; i < at + entry.key.length; i += 1) if (taken[i]) { overlap = true; break; }
      if (!overlap) {
        roles.add(entry.roleId);
        for (let i = at; i < at + entry.key.length; i += 1) taken[i] = true;
      }
      from = at + 1;
    }
  }
  return [...roles].sort();
}

const AXIS_ENTRIES = (() => {
  const entries = [];
  for (const axis of CONFIG_AXES) {
    const labels = [axis.label, axis.axisId ? axis.axisId.replace(/^cfg\./, '') : null].filter(value => typeof value === 'string' && value.length);
    for (const label of labels) entries.push({axisId: axis.axisId, key: norm(label)});
  }
  const extra = {
    'cfg.multi_company': ['多公司', '多法人', '跨公司', '公司范围', '多公司可见性'],
    'cfg.multi_warehouse': ['多仓', '多仓库', '多个仓库', '分仓', 'warehouse'],
    'cfg.tax': ['税', '含税', '税额', '税务'],
    'cfg.negative_stock': ['负库存', '库存不足', '缺货'],
    'cfg.invoice_policy': ['开票政策', '按订单开票', '按交货开票', '发票政策'],
    'cfg.lot_tracking': ['批次', '批号', '批次追踪', '批次管理'],
    'cfg.tool_import_export': ['导入', '导出', '报表', '导入导出'],
    'cfg.acl_scope': ['acl', '记录范围', '记录权限', '数据范围', '角色权限', '数据权限'],
  };
  for (const [axisId, aliases] of Object.entries(extra)) for (const alias of aliases) entries.push({axisId, key: norm(alias)});
  return entries.sort((left, right) => right.key.length - left.key.length || (left.key < right.key ? -1 : 1));
})();

function matchAxisEntries(text) {
  const haystack = norm(text);
  const taken = new Array(haystack.length).fill(false);
  const axes = new Set();
  for (const entry of AXIS_ENTRIES) {
    let from = 0;
    while (from <= haystack.length - entry.key.length) {
      const at = haystack.indexOf(entry.key, from);
      if (at < 0) break;
      let overlap = false;
      for (let i = at; i < at + entry.key.length; i += 1) if (taken[i]) { overlap = true; break; }
      if (!overlap) {
        axes.add(entry.axisId);
        for (let i = at; i < at + entry.key.length; i += 1) taken[i] = true;
      }
      from = at + 1;
    }
  }
  return [...axes].sort();
}

export function detectAppDomain(text) {
  const haystack = norm(text);
  for (const domain of APP_DOMAINS) {
    if (domain.patterns.some(pattern => haystack.includes(norm(pattern)))) return domain.domain;
  }
  return null;
}

const SCENARIO_PATTERNS = [
  /业务场景(?:[：:＝=]|是|为)?\s*([^。\n]+)/,
  /场景(?:[：:＝=]|是|为)?\s*([^。\n]+)/,
  /(?:这次|本次)?(?:要做的|要做|需要做的|需要实现|要实现|要支持|需要支持)(?:事情|内容|业务|场景)?(?:是|为)[：:]?\s*([^。\n]+)/,
];
function extractScenario(text) {
  const source = String(text ?? '');
  for (const pattern of SCENARIO_PATTERNS) {
    const match = pattern.exec(source);
    if (match && match[1] && match[1].trim()) return match[1].trim();
  }
  return null;
}

/** 结构性语义计划：只依赖需求文本结构 + profile/roleCatalog/Odoo 证据能力域。 */
export function buildStructuralPlan(text, {profileId} = {}) {
  const profile = profileId ? resolveProfile(profileId) : null;
  const facts = profile ? profileManifestFacts(profile) : null;
  const boundRoles = asArray(facts?.boundRoles).map(role => role.roleId);
  const detectedRoles = matchRoleEntries(text);
  const roleIds = [...new Set([...detectedRoles, ...boundRoles])].sort();
  const axes = matchAxisEntries(text);
  const appDomain = detectAppDomain(text);
  const appVerbs = appDomain ? DOMAIN_ACTIONS[appDomain] : null;
  const verbs = appVerbs ? [...new Set(['create', ...appVerbs.filter(verb => verb !== 'create')])].sort((a, b) => (a === 'create' ? -1 : b === 'create' ? 1 : a.localeCompare(b)))
    : ['create', 'read', 'update'];
  const primaryModel = asArray(facts?.boundModels)[0]?.odooModel ?? null;
  const entityId = 'entity.record';
  const rowFields = [
    {id: 'recordId', name: '业务键', type: 'text'},
    {id: 'quantity', name: '数量', type: 'integer', unit: 'item'},
    {id: 'status', name: '状态', type: 'text'},
    {id: 'confirmed', name: '已确认', type: 'bool'},
  ];
  const statusByVerb = {create: 'draft', read: 'read', update: 'updated', confirm: 'confirmed', deliver: 'delivered', receive: 'received', cancel: 'cancelled', complete: 'done', reject: 'rejected', pay: 'paid', invoice: 'invoiced', return: 'returned', adjust: 'adjusted', move: 'moved', assign: 'assigned', import: 'imported', export: 'exported', publish: 'published', submit: 'submitted'};
  const plan = {
    schema: STRUCTURAL_PLAN_VERSION,
    profileId: profile?.profileId ?? profileId ?? null,
    scenario: extractScenario(text),
    appDomain,
    roles: roleIds,
    configAxes: axes,
    entities: [{id: entityId, name: '业务记录', ...(primaryModel ? {odooModel: primaryModel} : {}),
      rowFieldId: 'field.record.rows', rowFields}],
    actions: verbs.map(verb => ({
      id: 'action.record.' + verb,
      verb,
      entityId,
      allowedRoles: roleIds,
      inputFields: verb === 'create'
        ? [{id: 'create.recordId', name: '业务键', type: 'text'}, {id: 'create.quantity', name: '数量', type: 'integer', unit: 'item', minimum: 1}]
        : [{id: verb + '.recordId', name: '业务键', type: 'text'}],
      guard: verb === 'create'
        ? {not: {hasKey: {from: {field: 'field.record.rows'}, key: {recordId: {input: 'create.recordId'}}}}}
        : {hasKey: {from: {field: 'field.record.rows'}, key: {recordId: {input: verb + '.recordId'}}}},
      effects: verb === 'create'
        ? [{fieldId: 'field.record.rows', expr: {appendRecord: {recordId: {input: 'create.recordId'}, quantity: {input: 'create.quantity'},
          status: {literal: {type: 'text', value: 'draft'}}, confirmed: {literal: {type: 'bool', value: false}}}}}]
        : [{fieldId: 'field.record.rows', expr: {updateByKey: {from: {field: 'field.record.rows'}, key: {recordId: {input: verb + '.recordId'}},
          fields: {status: {literal: {type: 'text', value: statusByVerb[verb] ?? 'updated'}}, ...(verb === 'confirm' ? {confirmed: {literal: {type: 'bool', value: true}}} : {})}}}}],
    })),
    queries: [{id: 'query.record.history', entityId, sourceFieldId: 'field.record.rows', allowedRoles: roleIds, orderByFieldId: 'recordId',
      businessKey: {scope: entityId, columns: ['recordId']}}],
    invariants: [],
    configConditions: axes.map(axisId => ({id: 'config.' + axisId.replace(/^cfg\./, ''), axisId, enabled: true})),
    presentation: {note: '由 deterministic finalize 按 profile/pinned manifest facts 注入；plan 不伪造 xmlid'},
    trajectory: {id: 'trajectory.record.main', name: '主路径', steps: verbs.map(verb => ({actionId: 'action.record.' + verb,
      input: verb === 'create' ? {'create.recordId': 'R-1', 'create.quantity': 1} : {[verb + '.recordId']: 'R-1'}}))},
  };
  plan.semanticCore = {profileId: plan.profileId, appDomain, roles: plan.roles, configAxes: plan.configAxes,
    verbs: [...verbs].sort(), model: primaryModel, queryKinds: ['history'], entityShape: 'record-v1'};
  plan.hash = sha256(JSON.stringify(plan.semanticCore));
  return plan;
}

export function formatStructuralPlan(plan) {
  return ['【结构性语义计划（P9-1）】', '应用能力域：' + (plan.appDomain ?? '（未识别）'),
    '角色：' + (plan.roles.length ? plan.roles.join('、') : '（无）'),
    '配置轴：' + (plan.configAxes.length ? plan.configAxes.join('、') : '（无）'),
    '动作族（来自该域 Odoo 证据能力）：' + plan.actions.map(action => action.verb).join('、'),
    'planHash=' + plan.hash].join('\n');
}
