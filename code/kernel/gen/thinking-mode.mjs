import { LANES } from './coord-ledger.mjs';

export const THINKING_MODES = Object.freeze(['standard', 'grill-me', 'plan', 'boost']);
export const TOPOLOGIES = Object.freeze(['direct', 'focused', 'boost_goal', 'teamwork']);

const cleanText = (value, limit = 240) => {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value)) return '';
  const trimmed = value.replace(/\s+/gu, ' ').trim();
  return [...trimmed].length > limit ? [...trimmed].slice(0, limit).join('') : trimmed;
};

export function normalizeThinkingMode(mode) {
  if (mode === undefined || mode === null || mode === '') return 'standard';
  if (typeof mode === 'string' && THINKING_MODES.includes(mode)) return mode;
  throw Object.assign(new TypeError('THINKING_MODE_INVALID'), {
    code: 'THINKING_MODE_INVALID',
    diagnostic: { code: 'THINKING_MODE_INVALID', reason: `thinkingMode must be one of: ${THINKING_MODES.join(', ')}` },
  });
}

const proceedPhrase = /^(?:直接开始|直接生成|无需追问|跳过追问|确认继续|按推荐开始|按默认开始|开始生成|proceed|go\s+ahead|skip\s+questions)[！!。. ]*$/iu;

export function isProceedConfirmation(text, options = {}) {
  if (options.resume || options.confirmProceed === true) return true;
  if (Array.isArray(options.answers) && options.answers.length > 0) return true;
  return typeof text === 'string' && proceedPhrase.test(text.trim());
}

const DIRECTIVE_MUTATION_CUE = /(?:(?:请把|帮我把|帮我|把.{0,12}(?:改|调|设|换|删|去|移|加))|改成|改为|新增|增加|添加|加上|删除|删掉|去掉|移除|开启|关闭|停用|启用|引入|拆分|合并|迁移|重构|重写|扩大|缩小|只让|不让|禁止|允许|设为|调整为|换个色|改色|\b(?:please\s+(?:add|change|modify|update|remove|delete|enable|disable|refactor|migrate)|add\s+(?:a|an|the)|change\s+the|set\s+the|update\s+the|remove\s+the|delete\s+the|introduce|refactor|migrate|split|merge)\b)/iu;
const QUESTION_CUE = /(?:请问|怎么|如何|为什么|为何|能不能|可不可以|是不是|是否|有哪些|是什么|什么意思|查看当前|查询当前|说明一下|解释一下|告诉我|哪里看|谁能|谁可以|谁看|[？?]\s*$|\b(?:how|what|why|who\s+(?:can|sees)|can\s+i|is\s+it|does\s+it|explain|show\s+current|list\s+current)\b)/iu;
const COLOR_TERM_ZH = '(?:(?:深|浅|暗|亮|淡|暖|冷|纯)?(?:墨|藏|天|海|湖|宝|靛|翠|松|薄荷|橄榄|米|炭|酒|玫|桃|琥珀|深|浅|暗|亮|淡|暖|冷|纯)(?:红|橙|黄|绿|青|蓝|紫|粉|棕|褐|黑|白|灰)|(?:红|橙|黄|绿|青|蓝|紫|粉|棕|褐|黑|白|灰|金|银)色|主色|强调色|主题色|背景色|文字色|字体色|边框色|底色|色调|色系|色值|变色|调色|上色)';
const STYLE_CUE = new RegExp(
  `(?:颜色|配色|主题|字体|字号|字重|行高|行距|字距|加粗|粗体|细体|斜体|居中|左对齐|右对齐|对齐|间距|留白|边距|圆角|阴影|背景|外观|样式|排版|紧凑|宽松|视觉|按钮样式|卡片样式|边框|高亮|暗色|亮色|浅色|深色|暗黑模式|深色模式|浅色模式|夜间模式|换个色|改色|文案|${COLOR_TERM_ZH}|(?:字|文字|字体|字号|标题|按钮|图标|卡片)[^，。；！？,.!?;]{0,4}(?:大一点|小一点|调大|调小|变大|变小|放大|缩小|加粗|变粗|变细|居中|调宽|调窄|宽一点|窄一点|拉宽|变宽|变窄)|#[0-9a-f]{3,8}\\b|\\b(?:color|colour|theme|font|bold|italic|weight|line-?height|letter-?spacing|spacing|padding|margin|radius|shadow|background|style|styling|layout|visual|css|align(?:ment)?|center(?:ed)?|border|compact|appearance|palette|dark\\s+mode|light\\s+mode|rgb|rgba|hsl|hsla)\\b)`,
  'iu',
);
const RULE_CHANGE_CUE = /(?:权限|角色|可见|不可见|隐藏|私有|公开|共享|共用|审批|审核|流程|状态|流转|驳回|通过|撤销|重开|终态|限额|上限|下限|数量|校验|字段|必填|唯一|默认值|实体|关联|迁移|追溯|旧记录|历史记录|在途|存量|规则|条件|限制|并发|冲突|重复|(?<![-\w])(?:role|permission|access|visibility|visible|hidden|private|public|shared|approval|workflow|status|state|transition|reject|approve|revoke|reopen|limit|quota|cap|quantity|max(?:imum)?|min(?:imum)?|field|required|unique|default\s+value|entity|schema|relation|migration|rule|constraint|guard|conflict|duplicate)(?![-\w]))/iu;
const PICKED_BUSINESS_CUE = /(?:作者|仅本人|只有.{0,8}才|只让|不让|不能(?:删|改|提交|操作|查看|点|超过|重叠)|不可(?:删|改|操作)|最少.{0,8}(?:才|提交|输入)|至少.{0,8}(?:才|提交|输入)|非空|不能为空|分批|超收|不重复|(?<![-\w])(?:author|owner\s+only|only\s+\w+\s+can|cannot\s+(?:delete|edit|submit))(?![-\w]))/iu;
const STRUCTURAL_STYLE_MUTATION = /(?:新增|增加|添加|删除|移除|改为|改成).{0,6}(?:角色|字段|功能|状态|审批|流程|规则|权限|实体|记录)/u;
const STRUCTURAL_CUE = /(?:(?:新增|增加|引入|加入|拆分|合并).{0,10}(?:实体|表|模块|角色|流程|审批|审核|状态机|阶段|子表|明细)|(?:多模块|多个模块|多角色|状态机|状态流转|审批流|二级审批|会签|权限隔离|迁移|重构|改结构|结构调整|新流程)|\b(?:new\s+entity|new\s+role|new\s+module|new\s+workflow|approval\s+flow|state\s+machine|multi[- ]module|multi[- ]role|refactor|migrate|schema\s+change|split\s+entity|permission\s+isolation)\b)/iu;
const MULTI_ROLE_TEXT_CUE = /(?:审批|审核|复核|签字|主管|经理|管理员|审核员|提交人|发起人|处理人|经办人|访客|成员|非成员|不同角色|多角色|互不可见|分权|隔离|\b(?:approver|reviewer|manager|admin|operator|owner|member|guest|viewer|non[- ]member|multi[- ]role|role\s+isolation|approval|workflow)\b)/iu;

const RECORD_MODIFIER_ZH = '(?:(?!规则|权限|角色|字段|逻辑|模块|结构|流程|状态|审批|审核|页面|视图|界面|样式|布局|按钮|表|库)[\u4e00-\u9fa5A-Za-z0-9_-]){0,6}';
const EXISTING_RECORD_SUBJECT_ZH = `(?:(?:已有|既有|现有|原有|当前|之前|以前|先前|历史|存量|在途|旧|老)(?:的)?(?:${RECORD_MODIFIER_ZH}[、与和及])?${RECORD_MODIFIER_ZH}(?:记录|数据(?!结构|模型|表|字段|库|源|流)|单据|条目|订单|申请|台账|档案|明细)|存量|在途|旧单|老单)`;
const DISPOSITION_PREDICATE_ZH = '(?:都|均|全部|一律|先|仍|继续|默认)?(?:保持(?:原样不动|原样|不变|原状态|不动|原状)?|维持(?:原样不动|原样|不变|原状态|不动|原状)?|保留(?:原样不动|原样|原状态|不变|不动|原状)?|不变|原样(?:不动|保留)?|不动|不受影响|不影响|不改(?:动|变)?|不修改|不调整|不处理|不限制|不校验|不追溯|沿用(?:旧|原)|按(?:旧|原|新)(?:规则|标准|流程)?|一并(?:按新|追溯|迁移|重算|更新|处理|调整|生效|校验)|统一(?:按新|追溯|迁移|重算|更新|处理)|全部追溯|追溯|迁移|重算|设为|默认(?:为|设为|按|通过|保留|保持|有效|不变|填充|补齐|留空|跳过|放行))';
const DISPOSITION_VERB_BEFORE_ZH = '(?:保留|保持|维持|沿用|不动|不改(?:动|变)?|不修改|不调整|不影响|不涉及|不触碰|不追溯|跳过|忽略|追溯|迁移|重算|同步更新|统一更新|一并更新|一并处理)(?:全部|所有|任何|当前)?';
const FORWARD_ONLY_ZH = '(?:(?:仅|只)(?:限|对|影响|针对|适用(?:于)?)(?:新(?:单|建|增|记录|数据|提交|录入|申请|条目|起|的)|未来|后续|以后)|(?:新单|新建|新增|后续|以后)(?:起)?生效|不追溯)';
const EXPLICIT_DISPOSITION_EN = '\\b(?:new\\s+only|future\\s+only|only\\s+(?:affect|apply\\s+to|for)\\s+(?:new|future|subsequent)|for\\s+new\\s+(?:records?|entries|orders?|items?|submissions?)\\s+only|non-?retroactive|not\\s+retroactive|no\\s+retroactive|(?:keep|preserve|retain|leave)\\s+(?:all\\s+|any\\s+)?(?:existing|current|old|prior|previous|trial|historical|in-flight)(?:\\s+(?:trial|historical|in-flight)?\\s*(?:records?|data(?!\\s+(?:model|schema|structure|table))|entries|orders?|items?|rows?)|\\b(?!\\s+(?:rules?|permissions?|roles?|fields?|logic|modules?|views?|layout|ui|styles?|behavior|structure|workflows?|schema|entities)))|(?:do\\s+not|don\'t|without)\\s+(?:modify|change|alter|touch|affect)(?:ing)?\\s+(?:all\\s+|any\\s+)?(?:existing|current|old|prior|previous|trial|historical|in-flight)\\s+(?:trial\\s+)?(?:records?|data(?!\\s+(?:model|schema|structure|table))|entries|orders?|items?|rows?)|(?:existing|current|old|prior|previous|trial|historical|in-flight)\\s+(?:trial\\s+)?(?:records?|data(?!\\s+(?:model|schema|structure|table))|entries|orders?|items?|rows?)\\s+(?:remain|stay|kept|left)?\\s*(?:unchanged|untouched|as\\s+is|intact|unaffected)|retroactive|migrate\\s+existing|apply\\s+to\\s+all)\\b';

const EXPLICIT_DISPOSITION_CUE = new RegExp(
  `(?:${FORWARD_ONLY_ZH}|保留原状态|历史保持|全部追溯|按新规则重算|统一按新规则|迁移现有|${EXISTING_RECORD_SUBJECT_ZH}(?:[、与和及][^，。；！？,.!?;]{1,12}){0,2}${DISPOSITION_PREDICATE_ZH}|${DISPOSITION_VERB_BEFORE_ZH}${EXISTING_RECORD_SUBJECT_ZH}|${EXPLICIT_DISPOSITION_EN})`,
  'iu',
);

const PRESERVED_NOUN_ZH = '(?:规则|权限|角色|字段|逻辑|配色|数据|记录|单据|行为|结构|流程|状态(?:流转)?|审批|审核|限额|上限|下限|校验|功能|模块|约束|限制|条件)';
const PRESERVED_ITEM_ZH = `(?:其他|其余|全部|所有|任何|既有|原有|已有|现有|当前|业务|历史|存量|在途)?(?:试用|业务)?${PRESERVED_NOUN_ZH}`;
const PRESERVATION_CLAUSE = new RegExp(
  `(?:不改(?:动|变)?|不修改|不调整|不影响|不动|不涉及|不触碰|不追溯)(?:全部|所有|任何|既有|原有|已有|现有|当前|用户已确认|其他|其余)?[^，。；！？,.!?;]{0,20}${PRESERVED_NOUN_ZH}|(?<![只仅])(?:保留|保持|维持|沿用)(?:(?:全部|所有|任何|既有|原有|已有|现有|当前|用户已确认|其他|其余|旧|老|原)[^，。；！？,.!?;]{0,18}${PRESERVED_NOUN_ZH}|[^，。；！？,.!?;]{0,12}${PRESERVED_NOUN_ZH}(?:原样|不变|不动|原状态|原状))|${PRESERVED_ITEM_ZH}(?:[、与和及]${PRESERVED_ITEM_ZH}){0,3}(?:都|均|全部|一律|仍|继续)?(?:(?:保持|维持|保留)(?:原样|不变|原状态|不动|原状)(?:不动)?|不变|原样(?:不动|保留)?|不动|不受影响|不影响|不改(?:动|变)?|不修改|不调整|不追溯)|\\b(?:keep|preserve|retain|without\\s+(?:changing|modifying|affecting)|do\\s+not\\s+(?:change|modify|affect|touch)|don't\\s+(?:change|modify|affect|touch))\\s+(?:all\\s+|any\\s+)?(?:existing|current|other|original|all|any)?\\s*(?:business\\s+)?(?:rules?|permissions?|roles?|fields?|logic|data|records?|behavior|structure|workflows?|states?|approvals?|limits?)\\b|\\b(?:other|existing|current|all|original)?\\s*(?:business\\s+)?(?:rules?|permissions?|roles?|fields?|logic|data|records?|behavior|structure|workflows?|states?)\\s+(?:remain|stay|kept|left)?\\s*(?:unchanged|untouched|as\\s+is|unaffected)\\b`,
  'giu',
);
const EXPLICIT_SCOPE_CUE = /(?:仅本人|只有本人|单人(?:使用|自用)?|个人自用|仅自己|各自|所有人|全部成员|仅成员|限内部|仅内部|非成员|公开|私有|不限|无限制|上限|下限|至少|最多|不超过|只能|只有|不得|不可(?:以)?|不能|禁止|不允许|必须|\b(?:only\s+(?:own|your\s+own|the\s+owner|members)|single[- ]user|personal\s+use|up\s+to|at\s+least|at\s+most|must|cannot|forbid|no\s+more\s+than)\b)/iu;
const NEGATED_FEATURE_CLAUSE = /(?:(?:无需|不需要|不用|不必|不要|不涉及|不做|不建|不设|无须|免去|省略)(?:区分|设置|设立|搭建|引入|增加|支持|拆成|划分|使用|配置)?(?:多角色|不同角色|多模块|多个模块|分权|权限隔离|审批流|审批|审核|二级审批|会签|状态机|管理员|审核员|访客)|\b(?:no\s+need\s+(?:for|to\s+have)|without|no)\s+(?:multi[- ]?roles?|multiple\s+roles?|role\s+isolation|permission\s+isolation|approval\s+(?:flow|workflow)|multi[- ]?modules?)\b)/giu;
const VAGUE_TEXT_CUE = /(?:帮我做个|做个系统|做一个.{0,8}(?:系统|工具|应用|平台)|搞个|建个|管一下|管理一下|协作系统|简单一点|看着办|差不多|先随便|常规处理|你来定|随便|大概|类似|\b(?:make\s+a\s+\w*\s*(?:system|app|tool)|build\s+a\s+\w*\s*(?:system|app|tool)|just\s+manage|up\s+to\s+you|whatever)\b)/iu;
const COMPLEXITY_TOKEN_RE = /(?:角色|模块|实体|审批|审核|流转|状态|权限|导出|统计|关联|子表|明细|通知|日志|配额|限额|多级|会签|驳回|复核|\b(?:role|module|entity|approval|workflow|status|state|permission|export|report|relation|detail|log|quota|multi-step|review)\b)/giu;

function resolveRecordCount(context) {
  if (context?.historyScope && Object.hasOwn(context.historyScope, 'existingRecords') &&
      typeof context.historyScope.existingRecords !== 'number') return null;
  const raw = context?.historyScope?.existingRecordCount
    ?? (typeof context?.historyScope?.existingRecords === 'number' ? context.historyScope.existingRecords : undefined)
    ?? context?.existingRecordCount
    ?? context?.previous?.existingRecordCount
    ?? context?.previous?.recordCount
    ?? null;
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : null;
}

function countComplexityHits(text) {
  if (!text) return 0;
  const hits = new Set();
  for (const match of text.matchAll(COMPLEXITY_TOKEN_RE)) {
    hits.add(match[0].toLowerCase());
  }
  return hits.size;
}

export function assessTurnStrategy(context = {}) {
  const rawText = typeof context.text === 'string' ? context.text.trim() : '';
  const previousContract = context.previous?.contract ?? (context.previous?.entities ? context.previous : null);
  const hasPreviousContract = Boolean(previousContract && (Array.isArray(previousContract.entities) || Array.isArray(previousContract.commands)));
  const isInitial = !hasPreviousContract;
  const existingRecordCount = resolveRecordCount(context);
  const roleCount = Array.isArray(previousContract?.roles) ? previousContract.roles.length : 0;
  const entityCount = Array.isArray(previousContract?.entities) ? previousContract.entities.length : 0;
  const commandCount = Array.isArray(previousContract?.commands) ? previousContract.commands.length : 0;
  const hasSelection = Boolean(context.selection && (typeof context.selection === 'object' ? Object.keys(context.selection).length > 0 : Boolean(context.selection)));
  const hasSelectedTarget = Boolean(context.selectedTarget && typeof context.selectedTarget.target === 'string' && context.selectedTarget.target.trim());
  const hasApprovedPlan = Boolean(context.approvedPlan && typeof context.approvedPlan === 'object');
  const hasPriorFailure = Boolean(context.priorFailure);
  const enablePlanGate = context.enablePlanGate === true;
  const teamworkMinModules = Number.isInteger(context.teamworkMinModules) && context.teamworkMinModules >= 2 ? context.teamworkMinModules : 2;
  const answeredOrProceed = isProceedConfirmation(rawText, {
    resume: context.resume,
    answers: context.answers,
    confirmProceed: context.confirmProceed,
  }) || (Array.isArray(context.answers) && context.answers.length > 0) || Boolean(context.resume);

  const changeText = rawText.replace(PRESERVATION_CLAUSE, ' ');
  const scopeText = isInitial ? changeText.replace(NEGATED_FEATURE_CLAUSE, ' ') : changeText;
  const isRevokeDefault = Boolean(context.revokeDefault);
  const hasDirectiveMutation = DIRECTIVE_MUTATION_CUE.test(rawText);
  const hasQuestion = QUESTION_CUE.test(rawText);
  const hasRuleChange = !isRevokeDefault && RULE_CHANGE_CUE.test(changeText);
  const hasStyle = STYLE_CUE.test(rawText);
  const hasStructural = !isRevokeDefault && STRUCTURAL_CUE.test(scopeText);
  const hasMultiRoleText = MULTI_ROLE_TEXT_CUE.test(scopeText);
  const hasExplicitDisposition = EXPLICIT_DISPOSITION_CUE.test(rawText);
  const hasExplicitScope = EXPLICIT_SCOPE_CUE.test(rawText);
  const isVague = VAGUE_TEXT_CUE.test(rawText);
  const complexityHits = countComplexityHits(scopeText);

  const hasPickedBusinessCue = !isRevokeDefault && PICKED_BUSINESS_CUE.test(changeText);
  const isPureQuestion = hasQuestion && !hasDirectiveMutation && !hasStyle;
  const isPickedStyleFastLane = Boolean(
    !isRevokeDefault
    // A selected target identifies the subject, not the requested effect.
    // Only an explicit semantic assessment may authorize the style shortcut.
    && context.semanticStyleOnly === true
    && hasPreviousContract
    && hasSelectedTarget
    && rawText.length > 0
    && hasStyle
    && !isPureQuestion
    && !hasRuleChange
    && !hasPickedBusinessCue
    && !hasStructural
    && !STRUCTURAL_STYLE_MUTATION.test(changeText),
  );
  const isQuestionLike = !isRevokeDefault && !isPickedStyleFastLane && hasPreviousContract && rawText.length > 0 && isPureQuestion;
  const isStyleLike = isPickedStyleFastLane || (!isRevokeDefault && hasPreviousContract && rawText.length > 0 && !isQuestionLike && hasStyle && !hasRuleChange && !hasPickedBusinessCue && !hasStructural && !STRUCTURAL_STYLE_MUTATION.test(changeText));

  const isAmbiguous = !isRevokeDefault && !isQuestionLike && !isStyleLike && !answeredOrProceed && !hasApprovedPlan && rawText.length > 0 && (
    (isInitial && !hasExplicitScope && isVague)
    || (hasPreviousContract && !hasExplicitScope && isVague)
  );

  const isMultiRoleOrStateUpgrade = hasPreviousContract
    ? ((roleCount >= 2 && hasRuleChange) || (entityCount >= 2 && (hasRuleChange || hasStructural)) || hasStructural)
    : ((hasMultiRoleText && (hasStructural || complexityHits >= 2)) || complexityHits >= 3);

  const isStructuralRisk = !isQuestionLike && !isStyleLike && (hasPriorFailure || isMultiRoleOrStateUpgrade);

  const isMultiModuleScale = !isQuestionLike && !isStyleLike && (
    (hasPreviousContract && entityCount >= teamworkMinModules && (hasStructural || hasRuleChange))
    || (isInitial && (hasStructural || complexityHits >= 4))
  );

  const highBlastRadius = !isRevokeDefault && !isQuestionLike && !isStyleLike && (
    (hasPreviousContract && hasStructural && (roleCount >= 2 || entityCount >= 2 || commandCount >= 3))
    || (isInitial && hasMultiRoleText && (hasStructural || complexityHits >= 3))
    || (isInitial && complexityHits >= 4)
  );

  const triggerGrillMe = isAmbiguous;
  // Answering a clarification or asking to proceed is not approval of a plan
  // that has not yet been presented.
  const triggerPlanGate = Boolean(enablePlanGate && !hasApprovedPlan && highBlastRadius);
  const triggerBoost = isStructuralRisk;

  const activeStrategies = [];
  if (triggerGrillMe) activeStrategies.push('grill-me');
  if (triggerPlanGate) activeStrategies.push('plan');
  if (triggerBoost) activeStrategies.push('boost');

  const reasons = [];
  if (isPickedStyleFastLane) {
    reasons.push('已精准点选页面元素且仅调整样式，走单跳原生外观直通路径');
  } else if (isQuestionLike) {
    reasons.push('仅询问当前规则或用法，未检测到修改意图，直接只读作答');
  } else if (isStyleLike) {
    reasons.push('在已有工作版上仅涉及外观或排版调整，走单跳视图路径');
  } else {
    if (triggerGrillMe) {
      reasons.push('需求描述宽泛且缺少权限或范围边界，优先启用追问对齐');
    }
    if (triggerPlanGate) {
      if (hasPreviousContract) {
        reasons.push('当前变更涉及多模块或多角色结构调整，启用方案确认闸门');
      } else {
        reasons.push('首轮需求包含多角色或复杂流程模块，启用方案确认闸门');
      }
    }
    if (triggerBoost) {
      if (hasPriorFailure) {
        reasons.push('检测到先前失败反例，开启深度核验与定向修复');
      } else if (roleCount >= 2 || hasMultiRoleText) {
        reasons.push('涉及多角色权限隔离或流转规则，开启深度核验与定向修复');
      } else {
        reasons.push('涉及多实体或结构升级风险，开启深度核验与定向修复');
      }
    }
    if (!reasons.length) {
      reasons.push(hasPreviousContract ? '局部低风险调整，直接执行单跳更新' : '范围明确的常规首轮需求，直接进入生成与验证');
    }
  }

  let shape = 'single-hop';
  if (isQuestionLike) shape = 'direct';
  else if (isStyleLike) shape = 'single-hop';
  else if (triggerGrillMe) shape = 'clarify-gate';
  else if (triggerPlanGate) shape = 'plan-gate';
  else if (triggerBoost) shape = 'dynamic-dag';

  let topology = 'focused';
  if (isQuestionLike || isStyleLike) topology = 'direct';
  else if (isMultiModuleScale) topology = 'teamwork';
  else if (triggerBoost) topology = 'boost_goal';

  const signals = {
    isInitial,
    hasPreviousContract,
    existingRecordCount,
    roleCount,
    entityCount,
    commandCount,
    hasSelection,
    hasSelectedTarget,
    isPickedStyleFastLane,
    isQuestionLike,
    isStyleLike,
    hasStructural,
    isStructuralRisk,
    isMultiModuleScale,
    hasExplicitDisposition,
    isAmbiguous,
    hasPriorFailure,
    hasApprovedPlan,
  };

  return {
    shape,
    topology,
    activeStrategies,
    reasons,
    signals,
    triggerGrillMe,
    triggerPlanGate,
    triggerBoost,
  };
}

export const grillMePrompt = `你现在处于「追问对齐（grill-me）」模式。只读 text 和现有上下文，聚焦高信号、会实质改变业务结果的关键边界问题。
重点逐项审查：
1. 角色分工：谁发起、谁处理、谁可终结或撤销，能否代办；
2. 非成员隔离：是否限内部成员或特定群体，非成员能否看列表、看详情或写入；
3. 状态流转：各动作的前置条件、终态、是否允许重开或重复操作；
4. 既有记录处理：规则变化后在途或历史记录是保留原状态还是按新规则处理；
5. 冲突与并发：同名对象、重复提交、边界值或数量超额时的处理策略。
提出 1 到 4 个最具业务后果的关键问题（确实全部已明确时可为空数组）。每题用普通人易懂的语言给出 2 到 4 个互斥选项，首项放推荐做法，reason 用一句话说清好处或影响，tradeoff 简述不同选择会改变什么实际结果。
只输出 JSON 对象：{"brief":"一句话概括已明确的业务主线","decisions":[{"text":"...","options":["...","..."],"reason":"...","tradeoff":"..."}]}。不输出代码块围栏或推理过程。`;

export const planProposalPrompt = `你现在处于「方案规划（plan）」模式。只读 text、已有工作版摘要（如有）和参考依据，产出一份轻量、可执行、零副作用的实施计划提案，不要生成完整契约、SQLite 数据或 HTML 页面。
只输出 JSON 对象：
{
  "title": "简短方案标题",
  "lane": "lane-0-qa | lane-1-presentation | lane-2-clarify | lane-3-local-rule | lane-4-structural",
  "summary": "2 句以内概述改动范围与预期结果",
  "modules": [{"name": "模块或规则名", "kind": "entity | command | query | rule | view | check", "detail": "变更点"}],
  "risks": ["需要关注的关键风险或边界"],
  "steps": [{"phase": 1, "label": "步骤名称", "agent": "product-analyst | coordinator | contract-author | expectation-verifier | preservation-guard | ui-builder", "detail": "产出与验收标准"}],
  "decisions": []
}
仅当存在真正阻断规划的业务歧义时，在 decisions 中放 1 到 4 题（含 text、options、reason、tradeoff）。不输出代码块围栏或推理过程。`;

const VALID_AGENTS = new Set([
  'coordinator',
  'product-analyst',
  'contract-author',
  'expectation-verifier',
  'preservation-guard',
  'ui-builder',
  'visual-critic',
]);

const VALID_STRATEGY_SET = new Set(['grill-me', 'plan', 'boost']);

export function normalizePlanProposal(raw, {
  fallbackTitle = '实施计划',
  fallbackLane = 'lane-4-structural',
  strategyReasons,
  signals,
  activeStrategies,
} = {}) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const title = cleanText(obj.title, 80) || cleanText(fallbackTitle, 80) || '实施计划';
  const lane = LANES.includes(obj.lane) ? obj.lane : (LANES.includes(fallbackLane) ? fallbackLane : 'lane-4-structural');
  const summary = cleanText(obj.summary, 400);
  const modules = Array.isArray(obj.modules)
    ? obj.modules.slice(0, 12).map(item => {
      if (typeof item === 'string') {
        const name = cleanText(item, 80);
        return name ? { name, kind: 'rule', detail: '' } : null;
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const name = cleanText(item.name ?? item.id, 80);
      if (!name) return null;
      const kind = cleanText(item.kind, 24) || 'rule';
      const detail = cleanText(item.detail ?? item.summary, 200);
      return { name, kind, detail };
    }).filter(Boolean)
    : [];
  const risks = Array.isArray(obj.risks)
    ? [...new Set(obj.risks.map(item => cleanText(item, 200)).filter(Boolean))].slice(0, 8)
    : [];
  const steps = Array.isArray(obj.steps)
    ? obj.steps.slice(0, 8).map((item, idx) => {
      if (typeof item === 'string') {
        const label = cleanText(item, 100);
        return label ? { phase: Math.min(5, idx + 1), label, agent: 'coordinator', detail: '' } : null;
      }
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const label = cleanText(item.label ?? item.title ?? item.name, 100);
      if (!label) return null;
      const phase = Number.isSafeInteger(item.phase) && item.phase >= 1 && item.phase <= 5
        ? item.phase : Math.min(5, idx + 1);
      const agent = typeof item.agent === 'string' && VALID_AGENTS.has(item.agent) ? item.agent : 'coordinator';
      const detail = cleanText(item.detail ?? item.summary, 200);
      return { phase, label, agent, detail };
    }).filter(Boolean)
    : [];
  const rawReasons = strategyReasons ?? obj.strategyReasons;
  const normalizedReasons = Array.isArray(rawReasons)
    ? [...new Set(rawReasons.map(item => cleanText(item, 160)).filter(Boolean))].slice(0, 8)
    : undefined;
  const rawSignals = signals ?? obj.signals;
  const normalizedSignals = rawSignals && typeof rawSignals === 'object' && !Array.isArray(rawSignals)
    ? structuredClone(rawSignals)
    : undefined;
  const rawStrategies = activeStrategies ?? obj.activeStrategies;
  const normalizedStrategies = Array.isArray(rawStrategies)
    ? [...new Set(rawStrategies.filter(item => typeof item === 'string' && VALID_STRATEGY_SET.has(item)))]
    : undefined;
  return {
    title,
    lane,
    summary,
    modules,
    risks,
    steps,
    ...(normalizedReasons?.length && { strategyReasons: normalizedReasons }),
    ...(normalizedSignals && { signals: normalizedSignals }),
    ...(normalizedStrategies && { activeStrategies: normalizedStrategies }),
  };
}

export function approvedPlanGuidance(approvedPlan) {
  if (!approvedPlan || typeof approvedPlan !== 'object') return '';
  const plan = approvedPlan.planProposal ?? approvedPlan;
  const title = cleanText(plan.title, 80);
  const summary = cleanText(plan.summary, 400);
  const note = cleanText(approvedPlan.note ?? plan.note, 300);
  const steps = Array.isArray(plan.steps)
    ? plan.steps.slice(0, 8).map(step => typeof step === 'string' ? cleanText(step, 120) : cleanText(`${step?.label ?? ''}${step?.detail ? `：${step.detail}` : ''}`, 140)).filter(Boolean)
    : [];
  const modules = Array.isArray(plan.modules)
    ? plan.modules.slice(0, 10).map(mod => typeof mod === 'string' ? cleanText(mod, 80) : cleanText(`${mod?.name ?? ''}${mod?.detail ? `（${mod.detail}）` : ''}`, 120)).filter(Boolean)
    : [];
  const lines = ['\n已由用户批准的执行计划（仅指导实施范围与步骤，不得写入 sources 或覆盖用户原话）：'];
  if (title) lines.push(`计划标题：${title}`);
  if (summary) lines.push(`摘要：${summary}`);
  if (modules.length) lines.push(`涉及模块：${modules.join('；')}`);
  if (steps.length) lines.push(`执行步骤：${steps.join(' -> ')}`);
  if (note) lines.push(`用户补充说明：${note}`);
  return lines.length > 1 ? lines.join('\n') : '';
}
