// space/drafting/draft-semantic-plan.mjs — P0-1R2（task-76）确定性语义计划。
//
// 从需求原话确定性抽取 semantic atoms（entities/actions/roles/guards/effects/queries/config/
// presentation），形成跨说法一致的 plan；每个说法独立生成时共享该 plan（不共享 draft/cache）。
// 只使用公开事实：profile registry/pinned manifest（由 finalize 注入绑定）+ 原话关键词词表；
// 未知不猜、不读 held-out。plan 是语义规格，不是 draft，也不缓存任何 draft。
import {createHash} from 'node:crypto';
import {buildCanonicalRequirement} from './draft-canonical-requirement.mjs';
import {ROLE_ID_ALIASES} from './draft-binding-injector.mjs';
import {CONFIG_AXES, profileManifestFacts, resolveProfile} from '../templates/odoo-profiles.mjs';

export const SEMANTIC_PLAN_VERSION = 'aisep-semantic-plan/1';
const sha256 = value => createHash('sha256').update(String(value), 'utf8').digest('hex');
const asArray = value => (Array.isArray(value) ? value : []);

// P8-1（task-80）plan 跨说法稳定：动词/角色/配置轴词表在 P0-1R2 基础上做**同义词扩展**，
// 并用“长词优先、区间不重叠”的确定性匹配（避免“销售经理”同时命中“销售”）。词表只做业务同义，
// 不引入 held-out 数据、不引入 Odoo 事实；未知不猜。
const VERB_FAMILIES = Object.freeze([
  ['create', ['创建', '新建', '登记', '录入', '导入', '添加', '发起', '建立', '新增', 'create', 'add', 'import', 'register', 'initiate']],
  ['confirm', ['确认', '审核', '审批', '核准', '批准', '通过', '确认审核', 'confirm', 'approve']],
  ['deliver', ['交货', '发货', '出库', '交付', '发运', '配送', 'deliver', 'ship', 'dispatch']],
  ['receive', ['收货', '入库', '验收', '接收', 'receive', 'goods receipt']],
  ['complete', ['完成', '办结', '关闭', '结案', 'complete', 'close']],
  ['cancel', ['取消', '作废', '撤销', 'cancel', 'void']],
  ['reject', ['拒绝', '驳回', '退回', 'reject']],
  ['pay', ['收款', '付款', '支付', '结算', 'pay', 'settle']],
  ['invoice', ['开票', '发票', '开单', 'invoice']],
  ['return', ['退货', '退回', '返厂', 'return']],
  ['restock', ['补货', '上架', '补充库存', 'restock', 'replenish']],
  ['adjust', ['调整', '盘点', '校正', 'adjust', 'reconcile']],
  ['move', ['移库', '调拨', '移仓', 'move', 'transfer']],
  ['assign', ['分配', '指派', '授权归属', 'assign']],
  ['update', ['修改', '更新', '编辑', '变更', 'update', 'edit', 'modify']],
  ['submit', ['提交', '送审', 'submit']],
]);
const STATUS_BY_VERB = Object.freeze({
  create: 'draft', confirm: 'confirmed', deliver: 'delivered', receive: 'received',
  complete: 'done', cancel: 'cancelled', reject: 'rejected', pay: 'paid', invoice: 'invoiced',
  return: 'returned', restock: 'restocked', adjust: 'adjusted', move: 'moved', assign: 'assigned', update: 'updated',
});

const ACTION_VERBS = draft => {
  const scenario = draft?.canonical?.scenario ?? '';
  const found = [];
  for (const [verb, aliases] of VERB_FAMILIES) {
    if (aliases.some(alias => scenario.toLowerCase().includes(String(alias).toLowerCase()))) found.push(verb);
  }
  return found.length ? found : ['create', 'update'];
};

const ROLE_NAME = Object.freeze({
  'role.sales_user': '销售员', 'role.stock_user': '仓库管理员', 'role.no_group_internal': '没有业务组的内部用户',
  'role.system_admin': '系统管理员', 'role.portal_customer': '门户客户', 'role.project_user': '项目用户',
  'role.survey_user': '调查用户', 'role.hr_officer': '人事专员', 'role.account_user': '会计用户', 'role.sales_manager': '销售经理',
});

// P8-1：业务角色同义扩展（只做业务称谓归一，不新增/修改 Odoo 组事实）。
const EXTRA_ROLE_ALIASES = Object.freeze({
  'role.sales_user': ['销售人员', '销售代表', '业务员', '业务人员', '销售员工', '销售专员'],
  'role.stock_user': ['库管员', '仓管员', '仓库人员', '仓库员工', '库存管理员', '库存人员', '仓储管理员'],
  'role.sales_manager': ['销售主管', '销售管理者', '业务经理', '销售部门经理', '销售负责人'],
  'role.system_admin': ['系统管理员', '管理员', '系统管理', '后台管理员', 'IT 管理员', 'it管理员'],
  'role.portal_customer': ['门户客户', '客户联系人', '门户用户', '外部客户', '客户用户'],
  'role.project_user': ['项目成员', '项目人员', '项目用户', '项目执行人', '项目工程师'],
  'role.survey_user': ['调查用户', '问卷管理员', '调查管理员', '调研用户', '问卷用户'],
  'role.hr_officer': ['人事专员', '人事管理员', 'HR', 'hr', '人事人员', '人力资源管理员'],
  'role.account_user': ['会计用户', '会计人员', '财务人员', '财务会计', '会计专员', '财务用户'],
  'role.no_group_internal': ['内部用户', '普通员工', '内部员工'],
});

const AXIS_KEYWORDS = Object.freeze({
  'cfg.multi_company': ['多公司', '多法人', '跨公司', '多个公司', 'multi-company', 'multi company'],
  'cfg.multi_warehouse': ['多仓', '多仓库', '多个仓库', '分仓', '多仓储', 'multi-warehouse', 'multi warehouse'],
  'cfg.tax': ['税', '含税', '税率', '税务', 'tax'],
  'cfg.negative_stock': ['负库存', '库存不足', '缺货', '负库存政策', '允许缺货', 'negative stock'],
  'cfg.invoice_policy': ['开票', '开票政策', '发票', '按订单开票', '按交货开票', 'invoice'],
  'cfg.lot_tracking': ['批次', '批号', '批次追踪', '批号追踪', '批次管理', 'lot tracking', 'lot'],
  'cfg.tool_import_export': ['导入', '导出', '报表', '导入导出', 'csv', 'import', 'export', 'report'],
  'cfg.acl_scope': ['权限', '记录范围', '角色权限', 'acl', '数据权限', '访问控制'],
});

const norm = value => String(value ?? '').toLowerCase().replace(/[\s\u3000\p{P}\p{S}]+/gu, '');

// 长词优先、区间不重叠匹配（同一段文字被长词命中后不再命中短词）。
function matchAliases(text, entries) {
  const haystack = norm(text);
  const taken = new Array(haystack.length).fill(false);
  const accepted = [];
  const sorted = [...entries].sort((left, right) => right.key.length - left.key.length || (left.key < right.key ? -1 : 1));
  for (const entry of sorted) {
    if (!entry.key) continue;
    let from = 0;
    while (from <= haystack.length - entry.key.length) {
      const at = haystack.indexOf(entry.key, from);
      if (at < 0) break;
      let overlap = false;
      for (let i = at; i < at + entry.key.length; i += 1) if (taken[i]) { overlap = true; break; }
      if (!overlap) {
        accepted.push(entry);
        for (let i = at; i < at + entry.key.length; i += 1) taken[i] = true;
      }
      from = at + 1;
    }
  }
  return accepted;
}

const ROLE_ALIAS_ENTRIES = (() => {
  const entries = [];
  for (const [roleId, aliases] of Object.entries(ROLE_ID_ALIASES)) {
    for (const alias of [...asArray(aliases), ROLE_NAME[roleId], ...(EXTRA_ROLE_ALIASES[roleId] ?? [])].filter(value => typeof value === 'string' && value.length)) {
      entries.push({roleId, key: norm(alias)});
    }
  }
  return entries;
})();
const AXIS_ALIAS_ENTRIES = (() => {
  const entries = [];
  for (const axis of CONFIG_AXES) {
    for (const alias of [axis.label, ...(AXIS_KEYWORDS[axis.axisId] ?? [])].filter(value => typeof value === 'string' && value.length)) {
      entries.push({axisId: axis.axisId, key: norm(alias)});
    }
  }
  return entries;
})();
const VERB_ENTRIES = VERB_FAMILIES.flatMap(([verb, aliases]) => aliases.map(alias => ({verb, key: norm(alias)})));

const detectRolesStable = text => [...new Set(matchAliases(text, ROLE_ALIAS_ENTRIES).map(entry => entry.roleId))].sort();
const detectAxesStable = text => [...new Set(matchAliases(text, AXIS_ALIAS_ENTRIES).map(entry => entry.axisId))].sort();
const detectVerbsStable = text => [...new Set(matchAliases(text, VERB_ENTRIES).map(entry => entry.verb))].sort();

// 场景抽取：常见陈述句式 + 失败时用“包含场景关键词的句子”；抽不到显式 null（不编造）。
const SCENARIO_PATTERNS = [
  /业务场景(?:[：:＝=]|是|为)?\s*([^。\n]+)/,
  /场景(?:[：:＝=]|是|为)?\s*([^。\n]+)/,
  /(?:这次|本次)?(?:要做的|要做|需要做的|需要实现|要实现|要支持|需要支持)(?:事情|内容|业务|场景)?(?:是|为)[：:]?\s*([^。\n]+)/,
  /(?:业务内容|工作内容|需求内容|需求场景)[：:＝=]?\s*([^。\n]+)/,
  /流程[：:＝=]?\s*([^。\n]+)/,
];

// 兜底：没有可抽取场景句时，先剔除需求模板/包装句中的通用词，避免把“交付要求/输出/执行/查询”
// 等包装词误识别为业务动作（例如“交付要求”误命中 deliver）。
const BOILERPLATE_FRAGMENTS = Object.freeze([
  '业务领域', '参与角色', '相关角色', '配置前提', '配置要求', '相关配置', '系统配置', '交付要求',
  '可执行的需求空间', '需求空间', '业务单据', '按角色执行操作', '按角色操作', '查询相关结果', '查询结果',
  '相关同事', '业务场景', '输出', '领域', '场景', '角色', '配置', '执行', '查询', '记录', '操作', '结果',
]);
function stripBoilerplate(text) {
  let out = String(text ?? '');
  for (const fragment of BOILERPLATE_FRAGMENTS) out = out.split(fragment).join(' ');
  return out;
}
function extractScenarioStable(text) {
  const source = String(text ?? '');
  for (const pattern of SCENARIO_PATTERNS) {
    const match = pattern.exec(source);
    if (match && match[1] && match[1].trim()) return match[1].trim();
  }
  const sentence = source.split(/[。\n]/).map(item => item.trim()).find(item => item.includes('场景'));
  return sentence ? sentence.replace(/^[^：:]*[：:]\s*/, '') : null;
}

/**
 * 从需求原话 + profile 生成确定性语义计划（纯函数、确定性、不读任何 draft）。
 * @param {string} text
 * @param {{profileId?:string}} options
 */
export function buildSemanticPlan(text, {profileId} = {}) {
  const canonical = buildCanonicalRequirement(text, {profileId});
  const profile = profileId ? resolveProfile(profileId) : null;
  const facts = profile ? profileManifestFacts(profile) : null;
  const boundRoles = asArray(facts?.boundRoles).map(role => role.roleId);
  // P8-1：plan 抽取用同义扩展词表 + 全文（不是只靠 scenario 句），提高复述说法稳定性。
  const scenario = extractScenarioStable(text) ?? canonical.scenario;
  const detectedRoleIds = detectRolesStable(text);
  const roleIds = [...new Set([...detectedRoleIds, ...boundRoles])].sort();
  const axes = [...new Set([...detectAxesStable(text), ...canonical.axisIds])].sort();
  // 动词抽取优先用抽取到的场景句；抽不到时先剥离包装词再用全文，避免包装句产生假动作。
  const verbSource = extractScenarioStable(text) ?? canonical.scenario ?? stripBoilerplate(text);
  const detectedVerbs = detectVerbsStable(verbSource).filter(verb => verb !== 'create');
  // 轨迹 smoke 需要先有记录再执行后续动作：create 恒为第一个动作；无其它动词时用 update。
  const verbs = ['create', ...(detectedVerbs.length ? [...new Set(detectedVerbs)] : ['update'])];
  const primaryModel = asArray(facts?.boundModels)[0]?.odooModel ?? null;
  const entityId = 'entity.record';
  const rowFields = [
    {id: 'recordId', name: '业务键', type: 'text'},
    {id: 'quantity', name: '数量', type: 'integer', unit: 'item'},
    {id: 'status', name: '状态', type: 'text'},
    {id: 'confirmed', name: '已确认', type: 'bool'},
  ];
  const plan = {
    schema: SEMANTIC_PLAN_VERSION,
    profileId: profile?.profileId ?? profileId ?? null,
    scenario,
    roles: roleIds,
    configAxes: axes,
    entities: [{
      id: entityId,
      name: '业务记录',
      ...(primaryModel ? {odooModel: primaryModel} : {}),
      rowFieldId: 'field.record.rows',
      rowFields,
    }],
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
        ? [{fieldId: 'field.record.rows', expr: {appendRecord: {
          recordId: {input: 'create.recordId'}, quantity: {input: 'create.quantity'},
          status: {literal: {type: 'text', value: 'draft'}},
          confirmed: {literal: {type: 'bool', value: false}},
        }}}]
        : [{fieldId: 'field.record.rows', expr: {updateByKey: {
          from: {field: 'field.record.rows'}, key: {recordId: {input: verb + '.recordId'}},
          fields: {
            status: {literal: {type: 'text', value: STATUS_BY_VERB[verb] ?? 'updated'}},
            ...(verb === 'confirm' ? {confirmed: {literal: {type: 'bool', value: true}}} : {}),
          },
        }}}],
    })),
    queries: [{
      id: 'query.record.history',
      entityId,
      sourceFieldId: 'field.record.rows',
      allowedRoles: roleIds,
      orderByFieldId: 'recordId',
      businessKey: {scope: entityId, columns: ['recordId']},
    }],
    invariants: [],
    configConditions: axes.map(axisId => ({id: 'config.' + axisId.replace(/^cfg\./, ''), axisId, enabled: true})),
    presentation: {note: '由 deterministic finalize 按 profile/pinned manifest facts 注入绑定与 presentation；plan 不伪造 xmlid'},
    trajectory: {
      id: 'trajectory.record.main', name: '主路径',
      steps: [{actionId: 'action.record.' + verbs[0], input: verbs[0] === 'create' ? {'create.recordId': 'R-1', 'create.quantity': 1} : {[verbs[0] + '.recordId']: 'R-1'}},
        ...verbs.slice(1).map(verb => ({actionId: 'action.record.' + verb, input: {[verb + '.recordId']: 'R-1'}}))],
    },
  };
  // P8-1：plan hash 只覆盖**语义原子**（profile/roles/configAxes/verbs/model/query kinds/entity shape），
  // 不覆盖说法原文 scenario 的措辞——同义/重排/格式差异不影响 plan hash（scenario 仍用于 prompt 上下文）。
  plan.semanticCore = {
    profileId: plan.profileId,
    roles: plan.roles,
    configAxes: plan.configAxes,
    verbs: [...verbs].sort(),
    model: primaryModel,
    queryKinds: plan.queries.map(query => 'history'),
    entityShape: 'record-v1',
  };
  plan.hash = sha256(JSON.stringify(plan.semanticCore));
  return plan;
}

/** 生成 prompt 中注入的 plan 文本（跨说法一致；不含 draft）。 */
export function formatSemanticPlan(plan) {
  const lines = [
    '【确定性语义计划（P0-1R2；跨说法一致，共享 plan 但不共享 draft）】',
    '场景：' + (plan.scenario ?? '（未抽取）'),
    '角色（canonical roleIds）：' + (plan.roles.length ? plan.roles.join('、') : '（无）'),
    '配置轴：' + (plan.configAxes.length ? plan.configAxes.join('、') : '（无）'),
    '实体：' + plan.entities.map(entity => entity.id + (entity.odooModel ? '(' + entity.odooModel + ')' : '') + '；行字段=' + entity.rowFields.map(field => field.id).join(',')).join('；'),
    '动作（必须且只按这些语义原子实现）：' + plan.actions.map(action => action.verb + '@' + action.entityId).join('、'),
    '查询：' + plan.queries.map(query => query.id + '(history)').join('、'),
    '要求：每个说法独立生成 draft；语义按本计划，inputText/clauses/sources 逐字使用本说法原话；不要增删计划中的实体/动作/角色/查询/配置。',
    'planHash=' + plan.hash,
  ];
  return lines.join('\n');
}
