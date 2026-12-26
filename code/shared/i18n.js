export const DEFAULT_LOCALE = 'en';
const CHINESE_LOCALE = 'zh-CN';
export const TRANSLATION_SCHEMA = 'aisep-dsl-display-translations/1';

const terms = {
  result: {allowed: '已执行', denied: '已拒绝', blocked: '无法执行', passed: '已通过', failed: '未通过', unknown: '待确认'},
  operation: {command: '业务动作', action: '业务动作', query: '台账查询'},
  unit: {dose:'剂','CNY/dose':'元/剂',min:'分钟',minute:'分钟',minutes:'分钟',hour:'小时',hours:'小时',day:'天',days:'天',item: '件', 'CNY/item': '元/件', CNY: '元', kg: '千克', '1': ''},
  boolean: {true: '是', false: '否'},
  type: {integer: '整数', int: '整数', bool: '布尔值', text: '文本', list: '列表', record: '记录', entityRef: '实体引用', enum: '枚举'},
  kind: {goal: '目标', term: '术语', role: '角色', entity: '实体', field: '字段', action: '命令', inputField: '输入字段',
    query: '查询', constraint: '约束', quality: '质量约束', acceptance: '验收', scenario: '场景', source: '来源',
    clause: '原文分句', obligation: '义务', hole: '待定项', decision: '决策', capability: '能力', knowledgeModule: '知识模块',
    step: '步骤', state: '状态', rule: '规则', sourceObligation: '来源义务', module: '模块', effect: '变化'},
  review: {pending_review: '待审阅', confirmed: '已确认', deferred: '已推迟', proposed: '暂定', resolved: '已决定', open: '待决定'},
  change: {added: '新增', removed: '移除', modified: '修改', changed: '修改'},
  source: {user_stated: '用户原话', imported: '用户材料', knowledge: '固定参考', inferred: '推断', derived: '派生'},
  reason: {GUARD_FALSE: '业务前提不成立', GUARD_DENIED: '业务前提不成立', ROLE_NOT_ALLOWED: '当前角色不具备操作权限', UNKNOWN_ROLE: '角色未登记',
    ACL_DENIED: '访问权限拒绝', RECORD_RULE_DENIED: '记录范围拒绝', ACL_MAPPING_MISSING: '授权映射缺失',
    ACL_PROJECTION_UNAVAILABLE: '授权投影不可用', INPUT_INVALID: '输入无效', INVARIANT_VIOLATION: '违反业务约束',
    DRAFT_NARRATIVE_ENGLISH_REQUIRED: '系统生成的 DSL 说明必须使用英文', DRAFT_CLAUSE_MEANING_INCOMPLETE: '英文解释缺少原话中的必要信息',
    DRAFT_CLAUSE_INTERPRETATION_REQUIRED: '该分句需要对应的英文说明', DRAFT_CLAUSE_OBJECT_REF_REQUIRED: '该分句需要关联实际 DSL 对象'},
};

const englishTerms = {
  result: {allowed:'Executed', denied:'Denied', blocked:'Blocked', passed:'Passed', failed:'Failed', unknown:'Unknown'},
  businessValue: {awaiting_photos:'Awaiting photos', ready_for_inspection:'Ready for inspection', analysis_requested:'Analysis requested',
    awaiting_review:'Awaiting review', awaiting_second_review:'Awaiting second review', awaiting_senior_adjudication:'Awaiting senior adjudication',
    awaiting_final_approval:'Awaiting final approval', approved:'Approved', delivered:'Delivered', partially_delivered:'Partially delivered', pending:'Pending',
    'no-visible-defect':'No visible defect', 'visible-defect':'Visible defect', 'not-provided':'Not provided', unknown:'Unknown'},
  operation: {command:'Action', action:'Action', query:'Query'},
  unit: {item:'items', 'CNY/item':'CNY/item', CNY:'CNY', kg:'kg', '1':''},
  boolean: {true:'Yes', false:'No'},
  type: {integer:'Integer', int:'Integer', bool:'Boolean', text:'Text', list:'List', record:'Record', entityRef:'Entity reference', enum:'Enum'},
  kind: {goal:'Goal', term:'Term', role:'Role', entity:'Entity', field:'Field', action:'Command', inputField:'Input field',
    query:'Query', constraint:'Constraint', quality:'Quality constraint', acceptance:'Acceptance', scenario:'Scenario', source:'Source',
    clause:'Source clause', obligation:'Obligation', hole:'Open item', decision:'Decision', capability:'Capability', knowledgeModule:'Knowledge module',
    step:'Step', state:'State', rule:'Rule', sourceObligation:'Source obligation', module:'Module', effect:'Change'},
  review: {pending_review:'Awaiting review', confirmed:'Confirmed', deferred:'Deferred', proposed:'Proposed', resolved:'Resolved', open:'Open'},
  change: {added:'Added', removed:'Removed', modified:'Modified', changed:'Modified'},
  source: {user_stated:'Original user input', imported:'Imported material', knowledge:'Reference', inferred:'Inferred', derived:'Derived'},
  reason: {GUARD_FALSE:'Business precondition is not met', GUARD_DENIED:'Business precondition is not met', ROLE_NOT_ALLOWED:'The current role cannot perform this action', UNKNOWN_ROLE:'Unknown role',
    ACL_DENIED:'Access denied', RECORD_RULE_DENIED:'Record access denied', ACL_MAPPING_MISSING:'Access mapping is missing',
    ACL_PROJECTION_UNAVAILABLE:'Access information is unavailable', INPUT_INVALID:'Invalid input', INVARIANT_VIOLATION:'Business constraint violated',
    DRAFT_NARRATIVE_ENGLISH_REQUIRED:'Generated DSL descriptions must be in English', DRAFT_CLAUSE_MEANING_INCOMPLETE:'The English interpretation is missing required source details',
    DRAFT_CLAUSE_INTERPRETATION_REQUIRED:'This source clause requires an English interpretation', DRAFT_CLAUSE_OBJECT_REF_REQUIRED:'This source clause must reference a DSL object'},
};

const ui = {
  'intake.title': ['A few details to get started', '确认首轮需求'],
  'intake.submit': ['Submit answers', '提交回答'],
  'intake.prompt': ['A few answers will help shape the first version.', '请先回答这些问题，再生成初始草稿。'],
  'intake.answered': ['Your answers', '澄清答案已保存'],
  'intake.answer': ['Your answer', '请填写答案'],
  'intake.required': ['Choose an answer for each required question.', '请回答全部必答问题。'],
  'intake.ai': ['Ask AI to suggest', '让 AI 建议'],
  'intake.other': ['Write my own answer', '自己填写'],
  'intake.scope': ['Scope', '本期范围'],
  'intake.roles': ['Roles and access', '参与角色与访问边界'],
  'intake.rules': ['Rules and exceptions', '关键规则与例外'],
  'trace.title': ['Original and DSL interpretation', '原话与 DSL 解释'],
  'trace.original': ['Original source', '原话'],
  'trace.canonical': ['English DSL', '英文 DSL'],
  'trace.display': ['Chinese display translation', '中文展示译文'],
  'trace.objects': ['Related DSL objects', '关联 DSL 对象'],
  'conversation.submit': ['Send', '发送'],
  'reference.locate': ['Show in canvas', '定位引用对象'],
  'reference.remove': ['Remove reference', '移除引用'],
  'prototype.result': ['Result', '执行结果'],
  'prototype.query': ['Run query', '运行查询'],
};

const fixedNarratives = new Map([
  ['What should the first version cover?', '首版需要覆盖哪些流程？'],
  ['Core workflow first', '先做核心流程'], ['Full requested workflow', '覆盖完整需求'],
  ['Start with the core workflow in my request and defer optional extensions.', '先试用核心流程，可选功能留到后续。'],
  ['Cover the full workflow described in my request without adding unrelated work.', '覆盖原话中的整个流程，不额外扩展。'],
  ['How should people share the work?', '工作由谁来完成？'],
  ['Separate responsibilities', '多人分工'], ['One operator role', '一个人办理'],
  ['Use separate roles for workflow responsibilities and restrict each role to the records and actions it needs.', '不同角色只能查看和操作各自所需的记录。'],
  ['Start with one operator role for the workflow described in my request.', '由同一个角色完成整个流程。'],
  ['How should unresolved exceptions be handled?', '遇到未解决的异常怎么办？'],
  ['Require human review', '人工复核'], ['Block until resolved', '修正后再继续'],
  ['Keep unresolved exceptions pending for human review before the workflow proceeds.', '先暂停，等待人工复核。'],
  ['Block the affected workflow step until its unresolved exception has been corrected.', '暂停受影响的步骤，直到修正异常。'],
  ['Describe the image details and circled areas that should become requirements. The images are saved but have not been visually interpreted; only your confirmed text will be used.', '图片已保存。请说明图片和圈选区域里需要实现的内容，系统以文字为准。'],
  ['What happens when a request equals the threshold exactly?', '刚好达到这个数值时，需要审批吗？'],
  ['Require approval at the threshold', '等于门槛时也要审批'],
  ['Skip approval at the threshold', '等于门槛时免审'],
  ['Requests exactly at the threshold require approval.', '等于门槛时也要审批。'],
  ['Requests exactly at the threshold take the lower route without approval.', '等于门槛时免审，按低于门槛的流程办理。'],
  ['The reviewed engineering environment has been adopted.', '已采用应用方案。请在更新后的工作版中核对验收条件和范围。'],
  ['Add the explicit application environment source.', '将当前应用方案加入工作版。'],
  ['The prototype is ready to try. Unresolved business rules and version scope can be discussed further.', '原型已就绪。试一遍流程，随时可以修改。'],
  ['Where does this workflow start and end, and what should the first version cover?', '这段流程从哪里开始、到哪里结束？第一版计划覆盖哪些内容？'],
  ['Who performs each key step, and who may read or change its records?', '每个关键步骤由谁执行？谁可以查看或修改这些记录？'],
  ['What rules must the workflow enforce, and what should happen in exceptions?', '流程必须遵守哪些规则？遇到例外时该怎样处理？'],
  ['Answer these questions to prepare the initial draft.', '请先回答这些问题，再生成初始草稿。'],
  ['Salesperson', '销售员'], ['Sales manager', '销售经理'], ['Warehouse administrator', '仓库管理员'],
  ['System administrator', '系统管理员'], ['Portal customer', '门户客户'], ['Internal user without a business group', '没有业务组的内部用户'],
  ['Accounting user', '会计用户'], ['Project user', '项目用户'], ['Survey user', '调查用户'], ['HR officer', '人事专员'],
  ['Interaction structure', '交互结构'], ['Business behavior', '业务行为'], ['System verification', '系统验证'],
  ['Persistence readback verification', '持久化回读验证'],
  ['Confirm the shared interaction structure defined by entities, fields, actions and roles.', '确认实体、字段、动作与角色形成的共享交互结构。'],
  ['Confirm the decisions that change business behavior or observable business results.', '确认会改变业务行为与业务观察的决策。'],
  ['Verify persistent readback and role-based denial in an isolated execution environment.', '在独立执行环境中验证持久化回读与角色拒绝。'],
  ['This release establishes interaction and business behavior. System execution and quality measurements are handed over as verification obligations.', '本期需求固定交互与业务行为。实际系统验证和质量测量作为后续验证义务交接。'],
  ['Derived from a profile configuration axis and matching source text. Odoo execution is unverified.', '由案例中适用的配置维度与来源原话推导。目前未验证 Odoo 执行。'],
]);

export function uiText(key, locale = DEFAULT_LOCALE) {
  return Object.hasOwn(ui, key) ? ui[key][locale === CHINESE_LOCALE ? 1 : 0] : key;
}

export function displayLocale(search = globalThis.location?.search ?? '') {
  return new URLSearchParams(search).get('lang') === CHINESE_LOCALE ? CHINESE_LOCALE : DEFAULT_LOCALE;
}

export function createTranslator(resource = null, locale = DEFAULT_LOCALE) {
  const translations = new Map(resource?.schema === TRANSLATION_SCHEMA && resource.locale === locale && Array.isArray(resource.entries)
    ? resource.entries.filter(item => typeof item?.text === 'string' && typeof item.translation === 'string' && item.translation)
        .map(({text, translation}) => [text, translation]) : []);
  function narrative(text) {
    if (locale !== CHINESE_LOCALE || typeof text !== 'string') return text;
    const translated = translations.get(text) ?? fixedNarratives.get(text);
    if (translated !== undefined) return translated;
    const prefixes = [['Shared scenario: ', '共享场景：'], ['Business behavior trace: ', '业务行为轨迹：'],
      ['Query observation: ', '查询观察：'], ['拒绝：', '拒绝：'], ['约束：', '约束：']];
    for (const [prefix, label] of prefixes) {
      if (text.startsWith(prefix)) {
        const name = text.slice(prefix.length);
        return label + (translations.get(name) ?? fixedNarratives.get(name) ?? name);
      }
    }
    return text;
  }
  return {
    locale, narrative,
    ui: key => uiText(key, locale),
    term(group, value) {
      const dictionary = locale === CHINESE_LOCALE ? terms : englishTerms;
      if (Object.hasOwn(dictionary, group) && Object.hasOwn(dictionary[group], value)) return dictionary[group][value];
      return value;
    },
  };
}

export function translateNarrative(value, resource, locale = DEFAULT_LOCALE) {
  return createTranslator(resource, locale).narrative(value);
}
