// Single source of truth for cross-agent platform invariants shared across
// productDraft, productReview, contract, and expectation agents.
// Keeping these platform-level facts centralized prevents upstream/downstream
// prompt drift and implicit contract mismatches between isolated agents.

export const PLATFORM_INVARIANTS = Object.freeze({
  hostManagedAuth: Object.freeze({
    id: 'hostManagedAuth',
    agents: Object.freeze(['productDraft', 'productReview', 'contract']),
    rule: '宿主已统一提供登录认证、会话切换与角色指派；除非原话明确要求建设账号或人员名录管理，否则不讨论、不追问账号注册或登录如何建立，也不将账号维护写入 gaps。注意：这仅指宿主认证，不限制按业务相关性设计个人资料、头像或作者署名展示（按稳定主体键关联，遵守匿名与名录限制）。',
    compact: '宿主已负责登录与角色指派，不追问账号如何建立；这不影响按业务相关性设计资料、头像或署名展示。',
  }),
  defaultOrderById: Object.freeze({
    id: 'defaultOrderById',
    agents: Object.freeze(['productReview', 'contract', 'expectation']),
    rule: '原话未明确指定排序字段时，新列表默认按 _id 升序排列；严禁在 aiDefaults、契约或独立验收中自行按编号、名称、时间等业务字段脑补排序。',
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
