import { utcTimeArithmeticGuidance } from './contract-time.mjs';

// Single source of truth for cross-agent platform invariants shared across
// productDraft, productReview, contract, and expectation agents.
// Keeping these platform-level facts centralized prevents upstream/downstream
// prompt drift and implicit contract mismatches between isolated agents.

export const PLATFORM_INVARIANTS = Object.freeze({
  hostManagedAuth: Object.freeze({
    id: 'hostManagedAuth',
    agents: Object.freeze(['productDraft', 'productReview', 'contract']),
    rule: '宿主提供登录认证与角色指派；除非原话要求建账号/名录管理，否则不追问账号建立也不写入 gaps。此约束仅限宿主认证，不影响按业务设计资料、头像或署名（按稳定键关联，守匿名与名录边界）。',
    compact: '宿主已负责登录与角色指派，不追问账号如何建立；这不影响按业务相关性设计资料、头像或署名展示。',
  }),
  hostActorAttributes: Object.freeze({
    id: 'hostActorAttributes',
    agents: Object.freeze(['contract', 'expectation']),
    rule: '当前默认 Studio 试用身份与本机应用默认建号提供 id 和 roles，不保证任何 attrs。账号标识不自动等于姓名或其他业务值；只有原话或实答明确给出适用条件时才可使用账号标识回退。已有可信且实际可用的属性来源可继续使用；保留用户明确规定的来源、有值和缺失时的规则及旧数据。模拟 attrs 不证明宿主实际提供属性；来源未接通时须标明未落实，属性来源或业务取值缺乏依据时保留未决，不替用户决定、删除要求或以模型建议作为授权。原话或实答明确涉及属性有值及缺失时分别验证两种情况。读取 ["actor.attr",属性名] 时属性缺失会报 EXPRESSION，不能先读取缺失属性并与 null 比较来兜底。',
  }),
  defaultOrderById: Object.freeze({
    id: 'defaultOrderById',
    agents: Object.freeze(['productReview', 'contract', 'expectation']),
    rule: '原话未指定排序字段时，新列表默认按 _id 升序；严禁在 aiDefaults、契约或验收中按业务字段脑补排序。',
  }),
  singleQueryById: Object.freeze({
    id: 'singleQueryById',
    agents: Object.freeze(['contract', 'expectation']),
    rule: '列表与按编号读取共用同一条列表查询（运行时原生支持按顶层 id 查单条，严禁另建仅按 id 查单条的 getXxx/byId 查询）；若查询公开声明了必填 input，调用方必须放入 step.input，不可仅写顶层 id。',
  }),
  trimText: Object.freeze({
    id: 'trimText',
    agents: Object.freeze(['contract', 'expectation']),
    rule: 'rdl-k/1 支持 ["trim",字符串表达式]，返回去除两端 Unicode 空白的新值，不改变输入或已存文本。仅在原话、实答或明确暂定条件要求去空白后非空时使用；对应验收检查空串、普通及 Unicode 空白拒绝、无写入和有效文本两端空格原样保留。可选空值须先短路，不为已有文本自动增加限制。',
  }),
  timeArithmetic: Object.freeze({
    id: 'timeArithmetic',
    agents: Object.freeze(['contract']),
    rule: utcTimeArithmeticGuidance,
  }),
  verbatimSources: Object.freeze({
    id: 'verbatimSources',
    agents: Object.freeze(['contract']),
    rule: '本轮 text 与问答回答须逐字原文写入 sources，严禁将单句 text 拆成多条子句、改写或引用 brief。',
  }),
  guardVsTypeRef: Object.freeze({
    id: 'guardVsTypeRef',
    agents: Object.freeze(['contract', 'expectation']),
    rule: '唯一性约束同时写入命令 guard（["not",["exists",...]]）与全局不变量，优先由 GUARD 拦截；普通 integer 外键传入合法正整数但关联记录不存在时由 GUARD 拦截而非 TYPE。',
  }),
  inputBoundsVsGuard: Object.freeze({
    id: 'inputBoundsVsGuard',
    agents: Object.freeze(['contract', 'expectation']),
    rule: '命令 input 声明了 min/max/maxLength/values 或非 target 的 ref(...) 时，越界或缺失引用必先于 guard 返回 invalid/TYPE；若 command.input 未声明 min/max（仅声明 integer），业务数值范围应写入 guard 并由 GUARD 拦截（即使实体字段有 min/max 也不应预期 TYPE）；契约自测与独立验收均严格以 command.input 公开声明决定 TYPE 或 GUARD。',
  }),
});

export function sharedPlatformGuidance(agent) {
  if (agent === 'productDraft') {
    return PLATFORM_INVARIANTS.hostManagedAuth.compact;
  }
  const rules = Object.values(PLATFORM_INVARIANTS)
    .filter((item) => item.agents.includes(agent))
    .map((item) => item.rule);
  return rules.length ? `【平台共享不变量】${rules.join(' ')}` : '';
}
