// AISEP ProjectGuidancePack (T_p^(r)) Assembler, Read-Only Loader & Atomic Persister
// Bridges L^(v) shared library (59 templates + 18 practices + 4 UI practices + 5 UI patterns + 13 skills),
// L2 turn-scoped retrieval, L3 project-local adaptation, and L4 curated evolution
// into a pure JSON, budget-controlled guidance pack consumed across Module A and Module B/C.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { currentPractices, practiceDisplay, selectPractices } from './practices.mjs';
import { retrieveForProductReview } from './product-review-retrieval.mjs';
import { readCuratedLibraryState, readProjectAdaptations } from './practice-adaptation.mjs';
import { getTemplateById, getTemplateCatalogSummary, selectRelevantTemplates } from './template-index.mjs';
import { getUiPatternCatalog, selectUiPattern } from './ui-pattern-library.mjs';

export const GUIDANCE_PACK_SCHEMA = 'aisep-guidance-pack/1';
export const GUIDANCE_PRECEDENCE = Object.freeze([
  'L1:user_text',
  'L2:user_answers',
  'L3:guidance_pack_Tp',
  'L4:reversible_model_defaults',
]);

const list = (v) => (Array.isArray(v) ? v : []);
const sha256 = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

const guidancePackFile = (projectDir) => path.join(path.resolve(projectDir), 'kernel', 'guidance-pack.json');

function truncate(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/gu, ' ').trim();
  if (!s) return '';
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function takeWithinBudget(items, { maxItems, maxChars }) {
  const out = [];
  const seen = new Set();
  let totalChars = 0;
  for (const item of items) {
    if (!item || typeof item.text !== 'string') continue;
    const text = item.text.replace(/\s+/gu, ' ').trim();
    if (!text) continue;
    const dedupeKey = `${item.sourceId ?? ''}::${text.slice(0, 48)}`;
    if (seen.has(dedupeKey)) continue;
    const remaining = maxChars - totalChars;
    if (remaining < 24 || out.length >= maxItems) break;
    const fitted = text.length <= remaining ? text : truncate(text, remaining);
    if (!fitted) continue;
    seen.add(dedupeKey);
    out.push({ ...item, text: fitted });
    totalChars += fitted.length;
  }
  return out;
}

const UI_PRACTICE_DEFS = [
  { id: 'role-handoff', title: '角色交接 / Role Handoff', revision: 'docs-ui-generated-app' },
  { id: 'first-entry', title: '首笔录入 / First Entry', revision: 'docs-ui-generated-app' },
  { id: 'state-feedback', title: '状态反馈 / State Feedback', revision: 'docs-ui-generated-app' },
  { id: 'record-action', title: '记录旁操作 / Record Action', revision: 'docs-ui-generated-app' },
];

function matchUiPractices({ text, contract, uiSelection }) {
  const roles = list(contract?.roles);
  const entities = list(contract?.entities);
  const commands = list(contract?.commands);
  const enumFields = entities.reduce(
    (acc, e) => acc + list(e?.fields).filter((f) => f?.type === 'enum').length,
    0,
  );
  const hasTargetCmd = commands.some((c) => Boolean(c?.target));
  const hasCreateCmd = commands.some((c) => !c?.target);
  const metrics = uiSelection?.metrics ?? {};

  const out = [];
  if (roles.length >= 2 || metrics.roles >= 2 || metrics.hasReviewWorkflow) {
    out.push({ ...UI_PRACTICE_DEFS[0], reason: 'multi-role-handoff-or-review' });
  }
  if (hasCreateCmd || entities.length > 0 || String(text ?? '').trim().length > 0) {
    out.push({ ...UI_PRACTICE_DEFS[1], reason: 'empty-state-first-entry' });
  }
  if (enumFields >= 1 || metrics.enumFields >= 1 || metrics.hasReviewWorkflow) {
    out.push({ ...UI_PRACTICE_DEFS[2], reason: 'enum-lifecycle-state-feedback' });
  }
  if (hasTargetCmd || entities.length > 0 || metrics.multiRoleWorkflow) {
    out.push({ ...UI_PRACTICE_DEFS[3], reason: 'record-scoped-row-actions' });
  }
  return out;
}

const COMPACT_PROMPT_MAX_CHARS = 140;
const TEAM_OR_SHARED_CUE_RE = /团队|大家|多人|成员|员工|部门|同事|协作|共享|会议室|预约|工单|报修|客服|\b(?:team|shared|collaborat\w*|members?|employees?|colleagues?|bookings?|tickets?)\b/iu;

function buildIntakeChecks({ text = '', moduleA, matchedClauses, matchedPracticeIds = new Set(), uiSelection = null, localRules }) {
  const candidates = [];
  const effectiveText = String(text ?? '').trim();
  const isCompact = effectiveText.length > 0 && effectiveText.length <= COMPACT_PROMPT_MAX_CHARS;
  const clauseIds = new Set(matchedClauses.map((c) => c.clauseId));

  if (isCompact) {
    const isScoringRule = matchedPracticeIds.has('game-scoring-rules');
    const isPersonalUtility = !isScoringRule &&
      uiSelection?.patternId !== 'live-interactive-console' &&
      !TEAM_OR_SHARED_CUE_RE.test(effectiveText) &&
      (
        uiSelection?.patternId === 'single-user-utility' ||
        (clauseIds.has('financial_reporting:personal-ledger') && (uiSelection?.metrics?.roles ?? 1) <= 1)
      );

    if (isScoringRule) {
      candidates.push({
        sourceId: 'compact-intake-restraint',
        text: '简洁需求追问收敛：本轮仅保留1题聚焦单局结束与胜负判定规则，首选项须写明标准规则（先到11分且领先2分，10平后需领先2分，结束后锁定比分直到开新一局）；勿虚构额外角色、代理操作或空局边界题。',
      });
    } else if (isPersonalUtility) {
      candidates.push({
        sourceId: 'compact-intake-restraint',
        text: '简洁需求追问收敛：单人个人工具默认零追问（decisions=[]），直接采用可逆的常规约定落地首版；严禁虚构未提及的代办代理、外部访客、周期排程、管理员强改、多行批量子表、重复发票启发式或已结清反冲。',
      });
    } else {
      candidates.push({
        sourceId: 'compact-intake-restraint',
        text: '简洁需求追问收敛：本轮最多提0–2道真正改变核心结果的必答题；严禁虚构未提及的代办代理、外部非成员访客（除非访问范围确实开放）、周期排程、管理员强行覆盖、多行批量子表、重复发票启发式或已结清反冲。',
      });
    }
  }

  const hasIndependentReviews = clauseIds.has('security_review:independent-reviews');
  if (hasIndependentReviews) {
    candidates.push({
      sourceId: 'security_review:independent-reviews',
      text: '确认双盲/独立复核的揭晓时机、禁止重复提交规则、结论分歧路由以及终态锁定后证据不可修改边界。',
    });
  }
  const hasBookingIntervals = clauseIds.has('enterprise_workflow_app:booking-intervals') || matchedPracticeIds.has('interval-policy');
  if (hasBookingIntervals) {
    candidates.push({
      sourceId: 'enterprise_workflow_app:booking-intervals',
      text: '时段预约澄清限2题，优先覆盖（1）任意起止时间与相邻首尾相接口径（首项推荐允许首尾相接）、（2）取消与释放归属（首项推荐发起人本人可取消并立即释放时段）；会议室清单维护可默认新建入口，勿默认推荐固定死时段槽。',
    });
  }
  let ambiguityCount = 0;
  for (const hit of moduleA) {
    if (isCompact && ambiguityCount >= 1) break;
    const gap = hit.template?.sections?.ambiguities;
    if (gap) {
      candidates.push({
        sourceId: hit.id,
        text: truncate(gap, isCompact ? 115 : 140),
      });
      ambiguityCount += 1;
    }
  }
  for (const rule of localRules) {
    if (rule.verdict === 'missing' || rule.verdict === 'conflict') {
      candidates.push({
        sourceId: rule.id,
        text: truncate(rule.adaptedGuidance, 120),
      });
    }
  }
  return takeWithinBudget(candidates, { maxItems: 4, maxChars: 500 });
}

function buildContractRules({ text = '', moduleA, matchedClauses, matchedPracticeIds, uiSelection = null, localRules, matchedCurated }) {
  const candidates = [];
  const effectiveText = String(text ?? '').trim();
  const isCompact = effectiveText.length > 0 && effectiveText.length <= COMPACT_PROMPT_MAX_CHARS;
  const isMultiSubsystem = uiSelection?.patternId === 'multi-subsystem-platform';
  const clauseIds = new Set(matchedClauses.map((c) => c.clauseId));
  const templateIds = new Set(moduleA.map((t) => t.id));
  const handledClauses = new Set(['security_review:independent-reviews', 'enterprise_workflow_app:guarded-workflow']);

  // High-precision operational rules directly derived from matched clauses, practices & UI pattern
  if (clauseIds.has('security_review:independent-reviews')) {
    candidates.push({
      sourceId: 'security_review:independent-reviews',
      kind: 'rule',
      text: '独立复核防重与双盲隔离：提交记录绑定对象、轮次与操作人并禁止同人重复提交；提交/揭晓前严禁泄露他人结论或汇总；双方分歧转入复核/仲裁状态，终态锁定后禁止修改检测证据。',
    });
  }
  if (clauseIds.has('financial_reporting:personal-ledger')) {
    handledClauses.add('financial_reporting:personal-ledger');
    candidates.push({
      sourceId: 'financial_reporting:personal-ledger',
      kind: 'rule',
      text: '个人收支账本：仅单角色；记收入/支出必须为无target的insert（仅守卫amount>0，严禁绑定预算实体target，严禁未设预算或超预算时拦截支出）；独立预算实体支持设置/更新（amount>0）；必须包含按_id直接删除单笔记录命令，删除命令仅收目标_id一个入参，严禁要求额外month等筛选参数或在target.where附加业务字段过滤；主视图展示本月支出、本月收入与剩余预算KPI指标。',
    });
  }
  if (clauseIds.has('enterprise_workflow_app:booking-intervals') || matchedPracticeIds.has('interval-policy')) {
    handledClauses.add('enterprise_workflow_app:booking-intervals');
    candidates.push({
      sourceId: 'enterprise_workflow_app:booking-intervals',
      kind: 'rule',
      text: '时段预约防撞期：仅建会议室与预约两实体，必须含新建会议室命令(createRoom)、无target的insert新建预约命令(roomId用ref(Room)并带日期与显式start/end，禁固定时段枚举)及按_id取消命令(cancelBooking)；守卫校验end>start，防撞期exists谓词用["eq",["row","roomId"],["input","roomId"]]比对（严禁在exists内写["row","_id"]致误拦其他房间），限定同日、status==active与start<existing.end && end>existing.start，严格允许首尾相接；严禁now()/计时器/提前窗/30分钟取模；取消守卫校验["eq",["row","_createdBy"],["actor.id"]]（或管理员），取消后不阻塞重约。',
    });
  }
  if (uiSelection?.patternId === 'live-interactive-console' || matchedPracticeIds.has('game-scoring-rules')) {
    candidates.push({
      sourceId: uiSelection?.patternId === 'live-interactive-console' ? 'ui-pattern:live-interactive-console' : 'practice:game-scoring-rules',
      kind: 'rule',
      text: '实时交互计分台：除非原话要求多参与方，否则采用单角色与单状态实体；所有加分与开新局命令均零必填输入，选手名等字段设为可选或给默认值，空库首次直接加分即生效（无target插入或自动初始化默认局）；达终态后锁定加分；开新一局/重开命令在任意状态（进行中active或已结束finished）均须允许执行，并将双方比分归零0:0、恢复active状态且清空胜者（无论更新当前行或插入新行），确保重开后立即可以继续加分。',
    });
  }
  if (templateIds.has('expense_reimbursement')) {
    candidates.push({
      sourceId: 'expense_reimbursement',
      kind: 'rule',
      text: '费用报销三角色流转：仅建扁平三角色（employee/manager/finance）与单一报销单实体，严禁新增boss/guest/outsider/finance_lead、supervisorId、成员花名册前置或重复确认闸门；员工空库无target insert提交且仅见本人单据（["eq",["row","_createdBy"],["actor.id"]]）；主管审批立即可将待审单转为approved（或驳回）；财务立即对approved单据执行一次打款转为paid（不可逆终态，禁重复打款）。',
    });
  }
  if (templateIds.has('ticket_service_desk')) {
    candidates.push({
      sourceId: 'ticket_service_desk',
      kind: 'rule',
      text: '缺陷工单四阶段闭环：建模open→in_progress→pending_verify→closed清晰状态机；开发认领并提交修复至pending_verify（严禁开发直接关闭）；测试验证pending_verify通过后关闭并锁定终态（关闭后拒绝一切修改），或验证不通过/打回至in_progress以便开发再次提交修复。',
    });
  }
  if (matchedPracticeIds.has('scoped-visibility') || templateIds.has('security_review')) {
    candidates.push({
      sourceId: matchedPracticeIds.has('scoped-visibility') ? 'practice:scoped-visibility' : 'security_review',
      kind: 'rule',
      text: '作用域与读权限隔离：按角色与归属在查询层强制限制可见记录与字段，列表、详情及汇总保持一致，不得仅用可取消的前端筛选替代权限边界。',
    });
  }
  if (matchedPracticeIds.has('guarded-transitions') || clauseIds.has('enterprise_workflow_app:guarded-workflow') || templateIds.has('enterprise_workflow_app')) {
    candidates.push({
      sourceId: matchedPracticeIds.has('guarded-transitions') ? 'practice:guarded-transitions' : 'enterprise_workflow_app:guarded-workflow',
      kind: 'rule',
      text: '守卫式状态流转：每条变更命令显式校验角色、当前状态与前置条件，禁止跳步、重复审批及终态后修改，拒绝时保持原数据零写入。',
    });
  }
  if (templateIds.has('compliance_evidence')) {
    candidates.push({
      sourceId: 'compliance_evidence',
      kind: 'rule',
      text: '合规证据留痕：将原始观测证据、来源依据与复核结论分字段存储，记录操作人身份并保护已锁定证据不被覆写。',
    });
  }
  if (templateIds.has('inventory_management') || matchedPracticeIds.has('stock-consistency') || matchedPracticeIds.has('reserve-release')) {
    candidates.push({
      sourceId: 'inventory_management',
      kind: 'rule',
      text: '库存一致性与重放安全：区分在库、预占与可用数量并原子更新；按单据号防重复入库/出库过账，不足时拒绝且零写入。',
    });
    if (isCompact && !isMultiSubsystem) {
      candidates.push({
        sourceId: 'inventory_management:compact-single-item',
        kind: 'rule',
        text: '简洁库存建模：商品登记直接支持整数初始库存（>=0，严禁强制单独期初建账步骤或小数精度配置），登记后即可立即执行单品入库（+）与单品出库（-，原子守卫stock>=qty，不足时拒绝且零写入）；若声明多角色须落实真实写权限隔离（否则仅建1个统一角色，严禁声明两个写权限完全相同的无差异角色）；勿虚构多行批量明细子表。',
      });
    }
  }
  if (templateIds.has('procurement_approval')) {
    candidates.push({
      sourceId: 'procurement_approval',
      kind: 'rule',
      text: '采购门槛与预算守卫：按单据总额门槛路由审批，提交时校验预算池状态及累计已占用额度不超上限，修订金额后不可沿用旧批复。',
    });
  }

  // Fill remaining slots from other matched templates' Decision rules and extra clauses
  for (const clause of matchedClauses) {
    if (handledClauses.has(clause.clauseId)) continue;
    candidates.push({
      sourceId: clause.clauseId,
      kind: 'rule',
      text: truncate(`${clause.heading}: ${clause.text}`, 140),
    });
  }
  for (const hit of moduleA) {
    const rules = hit.template?.sections?.decisionRules;
    if (rules) {
      candidates.push({
        sourceId: hit.id,
        kind: 'rule',
        text: truncate(rules, 140),
      });
    }
  }
  for (const rule of localRules) {
    if (rule.verdict === 'missing' || rule.verdict === 'conflict') {
      candidates.push({
        sourceId: rule.id,
        kind: 'adaptation',
        text: truncate(rule.adaptedGuidance, 130),
      });
    }
  }
  for (const item of matchedCurated) {
    candidates.push({
      sourceId: item.id,
      kind: 'curated',
      text: truncate(`${item.title}: ${item.guidance}`, 140),
    });
  }

  return takeWithinBudget(candidates, { maxItems: 6, maxChars: 900 });
}

function buildVerificationChecks({ text = '', moduleA, moduleBC, matchedClauses, matchedPracticeIds, uiSelection = null }) {
  const candidates = [];
  const effectiveText = String(text ?? '').trim();
  const isCompact = effectiveText.length > 0 && effectiveText.length <= COMPACT_PROMPT_MAX_CHARS;
  const isMultiSubsystem = uiSelection?.patternId === 'multi-subsystem-platform';
  const clauseIds = new Set(matchedClauses.map((c) => c.clauseId));
  const templateIds = new Set([...moduleA, ...moduleBC].map((t) => t.id));

  if (clauseIds.has('security_review:independent-reviews')) {
    candidates.push({
      sourceId: 'security_review:independent-reviews',
      kind: 'boundary',
      text: '双盲与防重黑盒验证：提交前及单方提交后交叉读回确认对方不可见；同人重复提交须被拒；分歧须自动转复核/仲裁状态；终态锁后修改证据须被拒且读回不变。',
    });
  }
  if (clauseIds.has('financial_reporting:personal-ledger')) {
    candidates.push({
      sourceId: 'financial_reporting:personal-ledger',
      kind: 'boundary',
      text: '个人账本核验：仅守卫amount>0，未设预算及超预算均须允许录入支出；预算可独立设置/更新；按_id单笔删除仅收目标_id一个入参且不被额外筛选或target.where条件拦截，删除后列表与本月支出/收入/剩余预算KPI即时同步。',
    });
  }
  if (clauseIds.has('enterprise_workflow_app:booking-intervals') || matchedPracticeIds.has('interval-policy')) {
    candidates.push({
      sourceId: 'enterprise_workflow_app:booking-intervals',
      kind: 'boundary',
      text: '时段预约核验：同资源同日真重叠被拒且零写入；首尾相接（end==start）及不同资源同日期同时段均须允许；时间倒挂被拒；其他普通成员取消他人预约须被拒且零写入，仅创建者（["eq",["row","_createdBy"],["actor.id"]]）或管理员可取消，取消后不得阻塞同槽位立即重约。',
    });
  }
  if (uiSelection?.patternId === 'live-interactive-console' || matchedPracticeIds.has('game-scoring-rules')) {
    candidates.push({
      sourceId: uiSelection?.patternId === 'live-interactive-console' ? 'ui-pattern:live-interactive-console' : 'practice:game-scoring-rules',
      kind: 'boundary',
      text: '实时计分台核验：所有加分与开新局命令零必填输入，空库首次直接加分即生效；达到胜局终态（含10平后领先2分）后锁定比分，继续加分须被拒且读回不变；进行中或已结束任意状态执行开新一局均须恢复0:0、active状态并清空胜者，随后立即可继续加分。',
    });
  }
  if (templateIds.has('expense_reimbursement')) {
    candidates.push({
      sourceId: 'expense_reimbursement',
      kind: 'boundary',
      text: '报销流转核验：扁平三角色（employee/manager/finance）无多余角色或二次确认闸门；员工空库提交且互不可见他人单据；主管审批立即转approved；财务立即对approved单打款转paid终态，终态拒绝再审/修改/重复打款且零写入。',
    });
  }
  if (templateIds.has('ticket_service_desk')) {
    candidates.push({
      sourceId: 'ticket_service_desk',
      kind: 'boundary',
      text: '缺陷工单闭环核验：开发认领并提交修复至pending_verify，开发直接关闭须被拒；测试验证通过后关闭且关闭终态拒绝任何编辑；测试驳回/打回至in_progress后开发须能再次提交修复。',
    });
  }
  if (matchedPracticeIds.has('scoped-visibility') || templateIds.has('security_review')) {
    candidates.push({
      sourceId: matchedPracticeIds.has('scoped-visibility') ? 'practice:scoped-visibility' : 'security_review',
      kind: 'boundary',
      text: '跨身份可见性核验：用不同角色读取同一条记录的列表与详情，确认无权角色无法读取受保护内容且拒绝路径无副作用。',
    });
  }
  if (matchedPracticeIds.has('guarded-transitions') || clauseIds.has('enterprise_workflow_app:guarded-workflow') || templateIds.has('enterprise_workflow_app')) {
    candidates.push({
      sourceId: 'enterprise_workflow_app:guarded-workflow',
      kind: 'boundary',
      text: '状态守卫反例验证：覆盖越权角色、跳步流转、重复决策及终态修改四类非法操作，均须拒绝并读回目标记录与无关对照记录确认零写入。',
    });
  }
  if (templateIds.has('compliance_evidence')) {
    candidates.push({
      sourceId: 'compliance_evidence',
      kind: 'boundary',
      text: '证据留痕核验：核对未完成证据不误标通过、锁定后改证据被拒且保留原始依据与复核人记录。',
    });
  }
  if (templateIds.has('inventory_management') || matchedPracticeIds.has('stock-consistency')) {
    candidates.push({
      sourceId: 'inventory_management',
      kind: 'boundary',
      text: '库存与重放核验：重放相同收货/调拨单号不得二次变动库存；库存不足须拒绝且相邻仓库余额不变。',
    });
    if (isCompact && !isMultiSubsystem) {
      candidates.push({
        sourceId: 'inventory_management:compact-single-item',
        kind: 'boundary',
        text: '单品出入库核验：登记商品（直接含整数初始库存>=0）后立即可入库累加、出库扣减；超库存出库须被拒且库存读回零写入；多角色须有真实写权限差异。',
      });
    }
  }
  if (templateIds.has('procurement_approval')) {
    candidates.push({
      sourceId: 'procurement_approval',
      kind: 'boundary',
      text: '预算与门槛核验：构造累计超额请求须拒绝且零写入；修改待审单金额后须重算审批资格。',
    });
  }

  for (const hit of moduleA) {
    const boundary = hit.template?.sections?.boundaryCheck;
    if (boundary) {
      candidates.push({
        sourceId: hit.id,
        kind: 'boundary',
        text: truncate(boundary, 140),
      });
    }
    const change = hit.template?.sections?.changeReview;
    if (change) {
      candidates.push({
        sourceId: `${hit.id}:change`,
        kind: 'change',
        text: truncate(change, 130),
      });
    }
  }
  if (templateIds.has('runnable_acceptance')) {
    const ra = getTemplateById('runnable_acceptance');
    const r5 = ra?.sections?.standardClauses?.R5;
    if (r5) {
      candidates.push({
        sourceId: 'runnable_acceptance:R5',
        kind: 'acceptance',
        text: truncate(r5, 140),
      });
    }
  }

  return takeWithinBudget(candidates, { maxItems: 6, maxChars: 900 });
}

function buildProcessHints({ moduleA, moduleBC, uiSelection }) {
  const allMatched = [...moduleA, ...moduleBC];
  const matchedIds = new Set(allMatched.map((t) => t.id));
  const metrics = uiSelection?.metrics ?? {};

  // 1. Controlled methodology signals (exact METHODOLOGY_CATALOG IDs from process-planner.mjs)
  const methodologySignals = [];
  const addMethodSignal = (methodologyId, sourceId, reason, boost = 1) => {
    if (methodologySignals.some((s) => s.methodologyId === methodologyId && s.sourceId === sourceId)) return;
    if (methodologySignals.length >= 3) return;
    methodologySignals.push({ methodologyId, boost, sourceId, reason });
  };

  if (matchedIds.has('v_model') || matchedIds.has('compliance_gate') || matchedIds.has('security_review')) {
    const src = matchedIds.has('v_model') ? 'v_model' : matchedIds.has('compliance_gate') ? 'compliance_gate' : 'security_review';
    if (metrics.entities >= 6 || metrics.subsystems >= 2) {
      addMethodSignal('hybrid_iterative_v_model', src, 'Multi-entity regulated platform benefits from paired V-Model gates.');
    } else {
      addMethodSignal('v_model', src, 'Strict authorization/compliance verification favors V-Model paired gates.');
    }
  }
  if (matchedIds.has('incremental_delivery') || matchedIds.has('iterative_development')) {
    const src = matchedIds.has('incremental_delivery') ? 'incremental_delivery' : 'iterative_development';
    addMethodSignal('iterative_incremental', src, 'Matched incremental/iterative process template.');
  }
  if (matchedIds.has('prototype_poc')) {
    addMethodSignal('prototype_first', 'prototype_poc', 'Matched prototype/PoC exploration template.');
  }

  // 2. Task acceptance criteria mapped to exact Module C COMPONENT_CATALOG IDs
  const taskCriteriaByComponent = {};
  const addTaskCriterion = (componentId, sourceId, text) => {
    const cleaned = truncate(text, 160);
    if (!cleaned) return;
    if (!taskCriteriaByComponent[componentId]) taskCriteriaByComponent[componentId] = [];
    const bucket = taskCriteriaByComponent[componentId];
    if (bucket.length >= 2 || bucket.some((c) => c.sourceId === sourceId && c.text === cleaned)) return;
    bucket.push({ sourceId, text: cleaned });
  };

  for (const hit of allMatched) {
    const evidence = hit.template?.sections?.deliveryEvidence;
    const boundary = hit.template?.sections?.boundaryCheck;
    const rules = hit.template?.sections?.decisionRules;
    if (hit.id === 'security_review' || hit.id === 'compliance_gate' || hit.id === 'privacy_data_protection') {
      if (rules) addTaskCriterion('ARCH-SECURITY', hit.id, rules);
      if (evidence) addTaskCriterion('BE-AUTHZ', hit.id, evidence);
      if (boundary) addTaskCriterion('QA-QUALITY', hit.id, boundary);
    } else if (hit.id === 'enterprise_workflow_app' || hit.id === 'procurement_approval' || hit.id === 'expense_reimbursement') {
      if (rules) addTaskCriterion('ARCH-WORKFLOW', hit.id, rules);
      if (evidence) addTaskCriterion('QA-SCENARIOS', hit.id, evidence);
    } else if (hit.id === 'inventory_management' || hit.id === 'data_model' || hit.id === 'domain_modeling' || hit.id === 'financial_reporting') {
      if (rules) addTaskCriterion('ARCH-DOMAIN', hit.id, rules);
      if (evidence) addTaskCriterion('BE-ENGINE', hit.id, evidence);
    } else if (hit.id === 'compliance_evidence' || hit.id === 'traceability') {
      if (evidence) addTaskCriterion('ASM-SYSTEM', hit.id, evidence);
      if (boundary) addTaskCriterion('QA-SCENARIOS', hit.id, boundary);
    } else if (hit.id === 'runnable_acceptance' || hit.id === 'test_plan') {
      if (evidence) addTaskCriterion('QA-SCENARIOS', hit.id, evidence);
      if (boundary) addTaskCriterion('ASM-SYSTEM', hit.id, boundary);
    } else if (hit.id === 'ui_ux_flow' || hit.id === 'crud_admin_system' || hit.id === 'web_application') {
      if (evidence) addTaskCriterion('UI-WORKSPACE', hit.id, evidence);
    } else if (hit.id === 'task_breakdown' || hit.id === 'architecture_design') {
      if (rules) addTaskCriterion('REQ-SPEC', hit.id, rules);
    }
  }

  // 3. Project-level E_template precedence edges (Blueprint §5.3, strictly acyclic forward DAG)
  const templateEdges = [];
  const edgeKeys = new Set();
  const addEdge = (sourceComponent, targetComponent, sourceId, reason) => {
    const key = `${sourceComponent}->${targetComponent}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    templateEdges.push({ sourceComponent, targetComponent, sourceId, reason });
  };

  for (const id of ['security_review', 'compliance_gate', 'privacy_data_protection']) {
    if (!matchedIds.has(id)) continue;
    addEdge('ARCH-SECURITY', 'QA-QUALITY', id, `Template ${id} requires security policy baseline before quality verification.`);
    addEdge('ARCH-SECURITY', 'BE-ENGINE', id, `Template ${id} requires authorization boundaries before rule engine execution.`);
  }
  for (const id of ['data_model', 'inventory_management', 'financial_reporting']) {
    if (!matchedIds.has(id)) continue;
    addEdge('ARCH-DOMAIN', 'BE-ENGINE', id, `Template ${id} requires domain balance/entity invariants before engine logic.`);
    addEdge('ARCH-DOMAIN', 'QA-SCENARIOS', id, `Template ${id} requires domain schema baseline before black-box scenario tests.`);
  }
  for (const id of ['enterprise_workflow_app', 'procurement_approval', 'expense_reimbursement']) {
    if (!matchedIds.has(id)) continue;
    addEdge('ARCH-WORKFLOW', 'QA-SCENARIOS', id, `Template ${id} requires workflow state transitions before scenario verification.`);
  }
  for (const id of ['traceability', 'v_model', 'runnable_acceptance']) {
    if (!matchedIds.has(id)) continue;
    addEdge('REQ-SPEC', 'QA-SCENARIOS', id, `Template ${id} binds requirement specification directly to acceptance scenarios.`);
    addEdge('REQ-SPEC', 'QA-QUALITY', id, `Template ${id} binds requirement specification directly to quality gates.`);
  }

  // 4. Consolidated delivery evidence checklist (max 5 items)
  const deliveryEvidence = [];
  for (const hit of allMatched) {
    const text = truncate(hit.template?.sections?.deliveryEvidence, 160);
    if (!text) continue;
    if (deliveryEvidence.some((d) => d.sourceId === hit.id)) continue;
    deliveryEvidence.push({ sourceId: hit.id, text });
    if (deliveryEvidence.length >= 5) break;
  }

  return {
    methodologySignals,
    taskCriteriaByComponent,
    templateEdges,
    deliveryEvidence,
  };
}

function extractTextFromTurnsOrSpec(turns = [], activeSpec = null) {
  const parts = [];
  for (const turn of list(turns)) {
    if (typeof turn?.text === 'string' && turn.text.trim()) parts.push(turn.text.trim());
    for (const ans of list(turn?.answers)) {
      if (typeof ans?.text === 'string' && ans.text.trim()) parts.push(ans.text.trim());
    }
  }
  if (!parts.length && Array.isArray(activeSpec?.contract?.sources)) {
    for (const src of activeSpec.contract.sources) {
      if (typeof src?.text === 'string' && src.text.trim()) parts.push(src.text.trim());
    }
  }
  return parts.join('\n');
}

/**
 * Assembles the full ProjectGuidancePack (T_p^(r)) deterministically with zero LLM calls and zero disk writes.
 */
export function assembleGuidancePack({
  text = '',
  concepts = [],
  previous = null,
  spec = null,
  projectDir = null,
  dataRoot = null,
  workflow = null,
  design = null,
} = {}) {
  const activeSpec = spec ?? previous ?? null;
  const contract = activeSpec?.contract ?? null;
  const effectiveDesign = design ?? activeSpec?.presentation ?? null;
  const effectiveText = String(text ?? '').trim() || extractTextFromTurnsOrSpec([], activeSpec);

  // L3 & L4 read-only inspection (never creates directories!)
  const adaptationState = projectDir ? readProjectAdaptations(projectDir) : { round: 0, current: null, revisions: [] };
  const curatedState = dataRoot ? readCuratedLibraryState(dataRoot) : { libraryEdition: 1, promoted: [], candidates: [] };
  const localRules = list(adaptationState.current?.localRules).map((r) => ({
    id: r.id,
    originPracticeId: r.originPracticeId,
    title: r.title,
    verdict: r.verdict,
    adaptedGuidance: r.adaptedGuidance,
  }));

  // L1 catalog metadata
  const templateSummary = getTemplateCatalogSummary();
  const uiCatalog = getUiPatternCatalog();

  // L2 deterministic retrieval across 59 templates, 18 practices (+ L4 curated), 4 UI practices, and 5 UI patterns
  const templateSelection = selectRelevantTemplates({
    text: effectiveText,
    concepts,
    contract,
  });
  const reviewRetrieval = retrieveForProductReview(effectiveText, concepts, null, {
    promotedPractices: curatedState.promoted,
    projectLocalRules: localRules,
  });
  const directPractices = selectPractices(effectiveText, contract ?? {});
  const uiSelection = selectUiPattern({
    text: effectiveText,
    contract,
    design: effectiveDesign,
  });
  const matchedUiPractices = matchUiPractices({
    text: effectiveText,
    contract,
    uiSelection,
  });

  // Merge matched practices (L2 published + L4 promoted) with clean provenance
  const practiceById = new Map();
  for (const p of directPractices) {
    const disp = practiceDisplay(p);
    practiceById.set(p.id, {
      id: p.id,
      version: p.version,
      hash: p.hash,
      title: Array.isArray(disp.title) ? disp.title[0] : disp.title,
      purpose: 'check',
      status: 'provided',
      reason: 'matched-text',
    });
  }
  for (const row of reviewRetrieval.selected) {
    const p = row.practice;
    const dispTitle = Array.isArray(row.title) ? row.title[0] : row.title;
    practiceById.set(p.id, {
      id: p.id,
      version: p.version,
      hash: p.hash,
      title: dispTitle,
      purpose: row.decisionBasis ? 'recommend' : 'check',
      status: 'provided',
      reason: row.detail?.reason ?? 'matched-text',
      ...(p.curated ? { curated: true } : {}),
    });
  }

  const matchedPractices = [...practiceById.values()];
  const matchedPracticeIds = new Set(matchedPractices.map((p) => p.id));
  const matchedCurated = reviewRetrieval.selected
    .filter((row) => row.practice?.curated)
    .map((row) => ({
      id: row.practice.id,
      version: row.practice.version,
      title: row.practice.title,
      scope: row.practice.scope,
      guidance: row.practice.guidance,
    }));

  const matchedTemplates = [...templateSelection.moduleA, ...templateSelection.moduleBC].map((t) => ({
    id: t.id,
    title: t.title,
    category: t.category,
    layer: t.layer,
    score: t.score,
    matchedBy: [...t.matchedBy],
    clauses: [...t.clauses],
    reason: t.reason,
  }));

  const matchedClauses = templateSelection.matchedClauses.map((c) => ({
    clauseId: c.clauseId,
    templateId: c.templateId,
    slug: c.slug,
    heading: c.heading,
  }));

  const matchedUiPattern = {
    patternId: uiSelection.patternId,
    version: uiSelection.version,
    title: uiSelection.title,
    titleEn: uiSelection.titleEn,
    navigation: uiSelection.navigation,
    themePreset: uiSelection.themePreset,
    accent: uiSelection.accent,
    density: uiSelection.density,
    radius: uiSelection.radius,
    createPlacement: uiSelection.createPlacement,
    rowActionPlacement: uiSelection.rowActionPlacement,
    lockShell: uiSelection.lockShell,
    subsystemPolicy: uiSelection.subsystemPolicy,
    explicitSubsystems: uiSelection.explicitSubsystems,
    userExplicitStyle: uiSelection.userExplicitStyle,
    explicitStyleSignals: uiSelection.explicitStyleSignals,
    reason: uiSelection.reason,
    metrics: uiSelection.metrics,
  };

  // Build 5 budget-controlled slices for downstream zero-domain consumption
  const slices = {
    intakeChecks: buildIntakeChecks({
      text: effectiveText,
      moduleA: templateSelection.moduleA,
      matchedClauses: templateSelection.matchedClauses,
      matchedPracticeIds,
      uiSelection,
      localRules,
    }),
    contractRules: buildContractRules({
      text: effectiveText,
      moduleA: templateSelection.moduleA,
      matchedClauses: templateSelection.matchedClauses,
      matchedPracticeIds,
      uiSelection,
      localRules,
      matchedCurated,
    }),
    verificationChecks: buildVerificationChecks({
      text: effectiveText,
      moduleA: templateSelection.moduleA,
      moduleBC: templateSelection.moduleBC,
      matchedClauses: templateSelection.matchedClauses,
      matchedPracticeIds,
      uiSelection,
    }),
    uiHints: {
      patternId: uiSelection.patternId,
      navigationHint: uiSelection.navigation,
      themePreset: uiSelection.themePreset,
      accent: uiSelection.accent,
      density: uiSelection.density,
      radius: uiSelection.radius,
      createPlacement: uiSelection.createPlacement,
      rowActionPlacement: uiSelection.rowActionPlacement,
      lockShell: uiSelection.lockShell,
      subsystemPolicy: uiSelection.subsystemPolicy,
      ...(uiSelection.lockShell ? { canonicalViews: true } : {}),
      patterns: matchedUiPractices.map((p) => p.id),
      layoutGuidelines: uiSelection.layoutGuidelines.slice(0, 4),
    },
    processHints: buildProcessHints({
      moduleA: templateSelection.moduleA,
      moduleBC: templateSelection.moduleBC,
      uiSelection,
    }),
  };

  const specNumber = Number.isInteger(activeSpec?.number) ? activeSpec.number : 0;
  const contractHash = contract ? sha256(contract) : null;
  const packHash = sha256({ slices, matchedTemplates: matchedTemplates.map((t) => t.id), patternId: uiSelection.patternId, lockShell: uiSelection.lockShell });

  const adaptationSummary = adaptationState.current?.diff?.summary
    ? {
        covered: adaptationState.current.diff.summary.covered ?? 0,
        missing: adaptationState.current.diff.summary.missing ?? 0,
        conflict: adaptationState.current.diff.summary.conflict ?? 0,
      }
    : { covered: 0, missing: 0, conflict: 0 };

  return {
    schema: GUIDANCE_PACK_SCHEMA,
    round: adaptationState.round,
    specNumber,
    packHash,
    assembledAt: new Date().toISOString(),
    precedence: [...GUIDANCE_PRECEDENCE],
    sources: {
      templatesEdition: templateSummary.edition,
      practicesEdition: currentPractices[0]?.version ?? '2.2.0',
      uiPatternsEdition: uiCatalog.current,
      curatedEdition: curatedState.libraryEdition,
      adaptationRound: adaptationState.round,
      contractHash,
      ...(workflow?.processPlan?.methodology?.selectedId ? { methodologyId: workflow.processPlan.methodology.selectedId } : {}),
    },
    layers: {
      L1: {
        totalTemplates: templateSummary.total,
        totalPractices: currentPractices.length,
        totalUiPractices: UI_PRACTICE_DEFS.length,
        totalUiPatterns: uiCatalog.patterns.length,
        totalSkills: 13,
      },
      L2: {
        matchedTemplates,
        excludedTemplates: templateSelection.excluded,
        matchedClauses,
        matchedPractices,
        matchedUiPractices,
        matchedUiPattern,
      },
      L3: {
        round: adaptationState.round,
        summary: adaptationSummary,
        localRules,
      },
      L4: {
        libraryEdition: curatedState.libraryEdition,
        matchedCurated,
      },
    },
    slices,
  };
}

/**
 * Read-only loader with deterministic in-memory fallback.
 * NEVER creates `<projectDir>/kernel/` or writes any file on disk!
 */
export function readOrAssembleGuidancePack(
  projectDir,
  { dataRoot = null, activeSpec = null, turns = [], workflow = null } = {},
) {
  const expectedSpecNumber = Number.isInteger(activeSpec?.number) ? activeSpec.number : 0;
  const expectedContractHash = activeSpec?.contract ? sha256(activeSpec.contract) : null;
  const adaptationState = projectDir ? readProjectAdaptations(projectDir) : { round: 0 };
  const curatedState = dataRoot ? readCuratedLibraryState(dataRoot) : { libraryEdition: 1 };

  if (projectDir) {
    const file = guidancePackFile(projectDir);
    if (fs.existsSync(file)) {
      try {
        const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
        const sameSchema = cached?.schema === GUIDANCE_PACK_SCHEMA;
        const sameSpec = cached?.specNumber === expectedSpecNumber;
        const sameAdapt = cached?.sources?.adaptationRound === adaptationState.round;
        const sameCurated = cached?.sources?.curatedEdition === curatedState.libraryEdition;
        const sameContract = !expectedContractHash || cached?.sources?.contractHash === expectedContractHash;
        if (sameSchema && sameSpec && sameAdapt && sameCurated && sameContract) {
          return cached;
        }
      } catch {
        // Fall through to deterministic in-memory re-assembly without writing to disk.
      }
    }
  }

  const text = extractTextFromTurnsOrSpec(turns, activeSpec);
  return assembleGuidancePack({
    text,
    spec: activeSpec,
    projectDir,
    dataRoot,
    workflow,
  });
}

/**
 * Atomically persists `<projectDir>/kernel/guidance-pack.json`.
 * Only call on explicit write flows (`submit` / `adapt`), NEVER from read-only GET handlers.
 */
export function persistGuidancePack(projectDir, pack) {
  if (!projectDir || !pack || pack.schema !== GUIDANCE_PACK_SCHEMA) {
    throw new Error('persistGuidancePack requires a valid projectDir and aisep-guidance-pack/1 object.');
  }
  const file = guidancePackFile(projectDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(pack, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
  return file;
}

/**
 * Compact summary for turn.result.guidanceSummary (safe to store in conversation.json).
 */
export function summarizeGuidancePack(pack) {
  if (!pack || pack.schema !== GUIDANCE_PACK_SCHEMA) return null;
  const slicesActive = [];
  if (pack.slices?.intakeChecks?.length) slicesActive.push('intakeChecks');
  if (pack.slices?.contractRules?.length) slicesActive.push('contractRules');
  if (pack.slices?.verificationChecks?.length) slicesActive.push('verificationChecks');
  if (pack.slices?.uiHints?.patternId) slicesActive.push('uiHints');
  if (pack.slices?.processHints?.templateEdges?.length || pack.slices?.processHints?.deliveryEvidence?.length) {
    slicesActive.push('processHints');
  }
  return {
    packHash: pack.packHash,
    round: pack.round,
    specNumber: pack.specNumber,
    patternId: pack.slices?.uiHints?.patternId ?? null,
    lockShell: pack.slices?.uiHints?.lockShell ?? true,
    matchedTemplates: list(pack.layers?.L2?.matchedTemplates).map((t) => t.id),
    matchedPractices: list(pack.layers?.L2?.matchedPractices).map((p) => p.id),
    slicesActive,
  };
}
