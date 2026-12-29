// Read-Only Startup Index & Deterministic Retriever over all 59 SE Templates
// NEVER modifies any *_template.md, catalog.json, or registry.json byte.
// Hard-excludes `mobile_app` (manual scope review only) from automatic selection.

import fs from 'node:fs';
import { operationClauses } from './operation-topics.mjs';

const TEMPLATE_EDITION = '2026-12-16';
const root = new URL('../../software_engineering_templates/', import.meta.url);
const readText = (rel) => fs.readFileSync(new URL(rel, root), 'utf8');
const readJson = (rel) => JSON.parse(readText(rel));

const STANDARD_SECTIONS = new Set([
  'Applies When',
  'Decision rules',
  'Ambiguities / Gap Checks',
  'Worked example',
  'Boundary check',
  'Change review',
  'Required Inputs / Expected Fields',
  'Delivery evidence',
  'The standard',
]);

// Blueprint §1.3 exact module ownership partition (25 Module A + 33 Module B/C + 1 Scope-Review Only = 59)
const MODULE_A_IDS = new Set([
  // E. Domain-Specific Enterprise (10)
  'compliance_evidence', 'contract_review', 'crm_workflow', 'expense_reimbursement',
  'financial_reporting', 'hr_onboarding', 'internal_knowledge_base', 'inventory_management',
  'procurement_approval', 'ticket_service_desk',
  // B. Desktop Business / Application (7)
  'crud_admin_system', 'enterprise_workflow_app', 'data_dashboard', 'data_pipeline',
  'web_application', 'integration_project', 'legacy_migration',
  // C. Requirement / Modeling / UI (5)
  'requirement_engineering', 'domain_modeling', 'data_model', 'ui_ux_flow', 'stakeholder_analysis',
  // D. Auth / Compliance / Privacy (3)
  'security_review', 'compliance_gate', 'privacy_data_protection',
]);

const SCOPE_REVIEW_ONLY_IDS = new Set(['mobile_app']);

const slugify = (heading) =>
  String(heading ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');

const fold = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
const STOP_WORDS = new Set((
  'a an and as at be by can for from in is of on or that the to when where which who will with each one other same two their then this into only before should must your ' +
  'template check relevant facts against project brief ask unresolved choice changes result ' +
  '的 可以 需要 使用 进行 相关 工具 系统 功能 记录 数据 信息 管理 支持 处理 操作'
).split(' '));

function tokenize(value) {
  const words = new Set();
  for (const { segment, isWordLike } of segmenter.segment(fold(value))) {
    if (!isWordLike || segment.length < 2 || /^\d+$/u.test(segment)) continue;
    const w = segment.replace(/^([a-z]{3,})ies$/u, '$1y').replace(/^([a-z]{3,}[^siu])s$/u, '$1');
    if (!STOP_WORDS.has(w)) words.add(w);
  }
  return words;
}

function parseMarkdownTemplate(meta, markdown, registryEntry) {
  const lines = markdown.split(/\r?\n/u);
  const categoryLine = lines.find((l) => /^- Category:\s*/iu.test(l)) ?? '';
  const categoryLabel = categoryLine.replace(/^- Category:\s*/iu, '').trim();
  const category = categoryLabel.match(/^([A-E])\./u)?.[1] ?? 'C';

  const sectionsMap = new Map();
  let currentHeading = null;
  let buffer = [];
  const flush = () => {
    if (currentHeading) {
      sectionsMap.set(currentHeading, buffer.join('\n').trim());
    }
  };
  for (const line of lines) {
    const h2 = line.match(/^##\s+(.+)$/u);
    if (h2) {
      flush();
      currentHeading = h2[1].trim();
      buffer = [];
    } else if (currentHeading) {
      buffer.push(line);
    }
  }
  flush();

  const rawRequired = sectionsMap.get('Required Inputs / Expected Fields') ?? '';
  const expectedFields = rawRequired
    .split(/\r?\n/u)
    .map((l) => l.match(/^\s*-\s+(.+)$/u)?.[1]?.trim())
    .filter(Boolean);

  const standardClauses = {};
  const rawStandard = sectionsMap.get('The standard') ?? '';
  if (rawStandard) {
    let clauseKey = null;
    let clauseBuf = [];
    const flushClause = () => {
      if (clauseKey) standardClauses[clauseKey] = clauseBuf.join('\n').trim();
    };
    for (const line of rawStandard.split(/\r?\n/u)) {
      const h3 = line.match(/^###\s+(R\d+)\b.*$/u);
      if (h3) {
        flushClause();
        clauseKey = h3[1];
        clauseBuf = [line.replace(/^###\s+/u, '').trim()];
      } else if (clauseKey) {
        clauseBuf.push(line);
      }
    }
    flushClause();
  }

  const extraClauses = [];
  for (const [heading, body] of sectionsMap.entries()) {
    if (STANDARD_SECTIONS.has(heading)) continue;
    const slug = slugify(heading);
    extraClauses.push(Object.freeze({
      clauseId: `${meta.id}:${slug}`,
      templateId: meta.id,
      slug,
      heading,
      text: body,
    }));
  }

  const layer = SCOPE_REVIEW_ONLY_IDS.has(meta.id)
    ? 'scope-review-only'
    : MODULE_A_IDS.has(meta.id)
      ? 'module-a'
      : 'module-bc';

  const appliesWhen = sectionsMap.get('Applies When') ?? '';
  const lexicalTokens = tokenize([
    meta.title,
    meta.id.replaceAll('_', ' '),
    appliesWhen,
    expectedFields.join(' '),
  ].join(' '));

  return Object.freeze({
    id: meta.id,
    title: meta.title,
    path: meta.path,
    category,
    categoryLabel,
    layer,
    consumption: meta.consumption,
    clauseIds: Object.freeze([...(meta.clauseIds ?? [])]),
    sourceHash: registryEntry?.sourceHash ?? null,
    scope: appliesWhen,
    sections: Object.freeze({
      appliesWhen,
      decisionRules: sectionsMap.get('Decision rules') ?? '',
      ambiguities: sectionsMap.get('Ambiguities / Gap Checks') ?? '',
      workedExample: sectionsMap.get('Worked example') ?? '',
      boundaryCheck: sectionsMap.get('Boundary check') ?? '',
      changeReview: sectionsMap.get('Change review') ?? '',
      requiredInputs: rawRequired,
      expectedFields: Object.freeze(expectedFields),
      deliveryEvidence: sectionsMap.get('Delivery evidence') ?? '',
      standardClauses: Object.freeze(standardClauses),
    }),
    sectionNames: Object.freeze([...sectionsMap.keys()]),
    extraClauses: Object.freeze(extraClauses),
    lexicalTokens,
  });
}

// Startup read-only load of all 59 templates
const catalogJson = readJson('catalog.json');
const registryJson = readJson('registry.json');
const registryById = new Map((registryJson.templates ?? []).map((t) => [t.id, t]));

const parsedTemplates = Object.freeze(
  (catalogJson.templates ?? []).map((meta) =>
    parseMarkdownTemplate(meta, readText(meta.path), registryById.get(meta.id))
  )
);
const templatesById = new Map(parsedTemplates.map((t) => [t.id, t]));
const extraClauseById = new Map();
for (const tpl of parsedTemplates) {
  for (const clause of tpl.extraClauses) {
    extraClauseById.set(clause.clauseId, clause);
  }
}

// Partition positive scope vs negated/excluded phrases (while keeping access-control denials positive!)
const CLAUSE_BREAK_RE = /[，,。；;！!？?\n]|\.\s+|但(?:是|要)?|\bbut\b|\s+(?=without\b)/iu;
const NEGATION_RE = /^无(?!权|论)|无[须需]|排除|禁止|不(?:判|计|限|会|做|涉及|需要|含|保留|提供|支持|使用|加|设|要|用|允许|能|得)|\b(?:without|exclude|do not|don't|never|nobody|not|cannot|can't|no(?! overlapping\b))\b/iu;
const OUT_OF_SCOPE_RE = /\bout of scope\b|\bleave .+ to\b|范围之外|范围外|另行处理|不做移动端|不支持移动端/iu;
const ACCESS_OR_LOCK_RULE_RE = /(?:无权|禁止|不能|不得|不可|不允许)(?:查?看|读|访问|修改|篡改|编辑|删除|重复提交|跨级|越权)|互不可见|互相不可见|提交前.{0,8}不可见|终态.{0,10}(?:锁|不可改|禁止修改)|\b(?:cannot|can't|not|never|no one (?:can|may)|forbid\w*)\s+(?:see|read|view|access|edit|modify|mutate|resubmit|duplicate)\b/iu;

function partitionText(text) {
  const positive = [];
  const negative = [];
  for (const raw of fold(text).split(CLAUSE_BREAK_RE)) {
    const clause = raw.trim();
    if (!clause) continue;
    if (OUT_OF_SCOPE_RE.test(clause)) {
      negative.push(clause);
      continue;
    }
    const negIdx = clause.search(NEGATION_RE);
    if (negIdx < 0 || ACCESS_OR_LOCK_RULE_RE.test(clause)) {
      positive.push(clause);
    } else {
      if (negIdx > 0) positive.push(clause.slice(0, negIdx).trim());
      negative.push(clause.slice(negIdx).trim());
    }
  }
  return {
    positive: positive.filter(Boolean).join('，'),
    negative: negative.filter(Boolean).join('，'),
  };
}

// Extended operational clause detectors (domain-neutral structural cues supplementing operation-topics.mjs)
const EXTENDED_CLAUSE_DETECTORS = [
  [
    /双盲|盲审|盲检|独立(?:录入|提交|质检|复核|评审|打分|评估|检定)|双人(?:独立|盲|复核|质检)|提交前.{0,8}(?:互不可见|不可见)|互不可见|互相不可见|分歧.{0,12}(?:仲裁|复核|主管)|\b(?:double[- ]?blind|blind\s+(?:review|inspection|grading|scoring)|independent\s+(?:reviews?|inspections?|submissions?)|hidden\s+until\s+(?:both|all)\s+submit)\b/iu,
    'security_review:independent-reviews',
  ],
  [
    /分歧.{0,12}(?:转|进入|升级|仲裁|复核)|终态.{0,10}(?:锁|不可改|禁止修改)|锁定后.{0,8}(?:不可|禁止)|(?:提交|审批|审核|质检|复核|仲裁).{0,14}(?:状态|流转|驳回|通过|退回)|状态(?:流转|机|守卫)|\b(?:state\s+transitions?|terminal\s+lock|escalation|arbitration|guarded\s+workflow|approval\s+routing)\b/iu,
    'enterprise_workflow_app:guarded-workflow',
  ],
  [
    /预占|锁库|冻结库存|可用库存|库存扣减|预留库存|\b(?:stock\s+reservation|available\s+stock|on[- ]?hand)\b/iu,
    'inventory_management:material-reservations',
  ],
];

// Bilingual operational signal descriptors for templates (zero domain-specific branching; pure SE operational patterns)
const TEMPLATE_SIGNALS = {
  // Module A: Business / Enterprise / Domain / Auth
  security_review: {
    strong: /双盲|盲审|盲检|独立(?:录入|复核|评审|质检|打分)|提交前.{0,8}(?:互不可见|不可见)|互不可见|权限隔离|角色权限|访问控制|仅(?:本人|自己|主管|管理员)可见|无权查看|防越权|防重复提交|终态锁|\b(?:blind\s+(?:review|inspection)|independent\s+reviews?|access\s+control|role[- ]?based|authorization|scoped\s+visibility|rbac|security\s+review)\b/iu,
    medium: /权限|角色|保密|隐私|隔离|审计|鉴权|\b(?:permissions?|roles?|confidential|isolation|audit|authz)\b/iu,
  },
  enterprise_workflow_app: {
    strong: /审批流|工作流|多角色.{0,8}(?:流转|协作|审批|复核|交接)|流转|驳回|退回|分歧.{0,10}(?:仲裁|复核|升级)|主管(?:复核|仲裁|审批)|质检.{0,8}(?:复核|仲裁|通过)|多级审批|\b(?:workflow|handoff|approval\s+(?:flow|routing|chain)|escalation|arbitration|guarded\s+transitions?|multi[- ]?actor)\b/iu,
    medium: /审批|审核|复核|状态流转|提交|通过|拒绝|终态|锁定|\b(?:approvals?|reviews?|transitions?|states?|terminal|locked)\b/iu,
  },
  compliance_evidence: {
    strong: /质检(?:证据|依据|记录|凭证|报告)|检测(?:证据|项|依据|凭证)|证据(?:锁定|留痕|保全|不可篡改|不可修改)|合规证据|复核依据|仲裁依据|审计留痕|溯源依据|凭证归档|\b(?:compliance\s+evidence|audit\s+evidence|inspection\s+evidence|evidence\s+(?:lock|provenance|retention)|supporting\s+records?)\b/iu,
    medium: /证据|凭证|留痕|审计日志|合规|依据|判级|分级|质检|\b(?:evidence|provenance|audit\s+log|compliance|criterion|inspection)\b/iu,
  },
  compliance_gate: {
    strong: /合规门禁|放行审批|准入检查|强制门禁|合规放行|\b(?:compliance\s+gate|release\s+gate|policy\s+gate|sign[- ]?off\s+gate)\b/iu,
    medium: /合规|门禁|准入|签批|\b(?:compliance|gate|sign[- ]?off|authority)\b/iu,
  },
  privacy_data_protection: {
    strong: /个人隐私|脱敏|敏感信息|个人信息保护|数据留存|匿名化|\b(?:pii|gdpr|privacy|data\s+protection|redaction|anonymiz\w*)\b/iu,
    medium: /隐私|脱敏|保密|\b(?:privacy|confidential|personal\s+data)\b/iu,
  },
  inventory_management: {
    strong: /库存|仓库|仓管|入库|出库|收货|调拨|盘点|安全库存|物料(?:目录|库存|台账|预占)|库位|批次追溯|货品库存|可用库存|\b(?:inventory|warehouses?|stock\s+(?:level|movement|transfer|count)|goods\s+receipt|inbound|outbound|lot\s+lineage|sku)\b/iu,
    medium: /物料|备件|耗材|借出|归还|台账|余量|\b(?:materials?|items?|stock|reservations?|loans?)\b/iu,
  },
  procurement_approval: {
    strong: /采购(?:申请|审批|订单|单|流程|预算)|供应商(?:主档|管理|准入|目录)|请购|询价|采购金额|审批门槛|预算(?:池|额度|校验|控制)|\b(?:procurement|purchase\s+(?:request|order|approval)|suppliers?|vendors?|budget\s+(?:pool|check|threshold)|approval\s+threshold)\b/iu,
    medium: /采购|供应商|预算|门槛|额度|\b(?:purchase|supplier|vendor|budget|threshold)\b/iu,
  },
  expense_reimbursement: {
    strong: /报销|费用报销|差旅报销|报销单|发票报销|\b(?:expense\s+reimbursement|reimbursements?|expense\s+(?:claims?|reports?))\b/iu,
    medium: /发票|垫付|打款|费用审批|\b(?:expenses?|invoices?|payouts?)\b/iu,
  },
  financial_reporting: {
    strong: /财务报表|总账|明细账|收支台账|账本|对账报表|费用分摊|成本分摊|损益表|\b(?:financial\s+reporting|general\s+ledger|income\s+statement|weighted\s+allocations?|personal\s+ledger)\b/iu,
    medium: /账务|会计|分摊|收支|对账|\b(?:ledger|accounting|reconcil\w*|allocations?)\b/iu,
  },
  contract_review: {
    strong: /合同(?:评审|审批|审核|法务|修订|签署)|\b(?:contract\s+review|agreement\s+review|legal\s+review|redlining)\b/iu,
    medium: /合同|协议|条款|修订版|\b(?:contracts?|agreements?|clauses?)\b/iu,
  },
  crm_workflow: {
    strong: /客户关系|商机|销售线索|跟进记录|客户管理|\b(?:crm|sales\s+pipeline|opportunities|leads?|contact\s+history)\b/iu,
    medium: /客户|联系人|跟进|报价|\b(?:customers?|contacts?|follow[- ]?ups?)\b/iu,
  },
  hr_onboarding: {
    strong: /入职|员工入职|新员工|人事入职|入职清单|\b(?:hr\s+onboarding|new\s+joiners?|employee\s+onboarding)\b/iu,
    medium: /入职|岗位|部门分配|工位|\b(?:onboarding|employees?|start\s+dates?)\b/iu,
  },
  internal_knowledge_base: {
    strong: /知识库|文档库|发布版本|修订历史|内部文档|操作手册|\b(?:knowledge\s+base|wiki|published\s+revisions?|internal\s+docs?)\b/iu,
    medium: /文档|版本历史|指南|条目|\b(?:documents?|revisions?|articles?)\b/iu,
  },
  ticket_service_desk: {
    strong: /工单|服务台|派单|响应时效|SLA|升级工单|故障单|报修单|Bug\s*(?:跟踪|追踪|管理)|缺陷(?:跟踪|追踪|管理)|\b(?:service\s+desk|helpdesk|tickets?|sla|escalation|assign\s+request|bug\s*track(?:er|ing))\b/iu,
    medium: /受理|分派|处理时效|转派|\b(?:triage|reassignment|response\s+time)\b/iu,
  },
  crud_admin_system: {
    strong: /增删改查|后台管理|信息管理|台账管理|名录管理|列表检索|记录管理|\b(?:crud|admin\s+(?:panel|system)|record\s+management|directory\s+management)\b/iu,
    medium: /新增|编辑|删除|查询|列表|台账|登记|管理|\b(?:create|search|edit|delete|list|records?)\b/iu,
  },
  data_dashboard: {
    strong: /数据看板|统计看板|指标看板|汇总报表|趋势图|每日统计|仪表盘|\b(?:data\s+dashboard|analytics\s+dashboard|kpi\s+dashboard|metrics\s+overview)\b/iu,
    medium: /统计|汇总|图表|指标|趋势|读数|同比|环比|\b(?:charts?|metrics?|aggregates?|readings?|daily\s+goals?)\b/iu,
  },
  data_pipeline: {
    strong: /数据导入|批量导入|CSV\s*导入|Excel\s*导入|双表对账|数据清洗|数据同步|\b(?:data\s+pipeline|etl|row\s+imports?|table\s+reconciliation|csv\s+import)\b/iu,
    medium: /导入|导出|对账|清洗|映射|\b(?:import|ingest|reconcile|transform)\b/iu,
  },
  web_application: {
    strong: /论坛|讨论区|发帖|回帖|网页应用|桌面浏览器|\b(?:web\s+application|forum|threaded\s+replies|posts\s+and\s+replies)\b/iu,
    medium: /浏览器|页面|导航|刷新保持|\b(?:browser|navigation|refresh)\b/iu,
  },
  integration_project: {
    strong: /系统集成|外部接口|第三方对接|跨系统同步|Webhook|\b(?:system\s+integration|third[- ]?party\s+sync|external\s+api|webhook)\b/iu,
    medium: /对接|接口同步|外部系统|\b(?:integration|external\s+system|exchange)\b/iu,
  },
  legacy_migration: {
    strong: /遗留系统迁移|历史数据迁移|旧系统升级|数据迁移|\b(?:legacy\s+migration|data\s+migration|cutover)\b/iu,
    medium: /迁移|旧版|兼容历史|\b(?:migration|legacy|cutover)\b/iu,
  },
  data_model: {
    strong: /主档|外键|关联关系|历史快照|多实体|数据模型|树形结构|层级关系|\b(?:data\s+model|foreign\s+keys?|master\s+data|snapshots?|relationships?|recursive)\b/iu,
    medium: /实体|关联|快照|名册|序号|唯一键|\b(?:entities|references|cardinality|identity)\b/iu,
  },
  domain_modeling: {
    strong: /领域模型|不变量|金额精度|舍入规则|配比换算|跨实体联动|\b(?:domain\s+model(?:ing)?|invariants?|rounding\s+policy|decimal\s+measures?)\b/iu,
    medium: /计算规则|换算|精度|金额|联动|\b(?:domain|rounding|quantities|derived)\b/iu,
  },
  ui_ux_flow: {
    strong: /交互流程|拖拽|标注|画布|打印排版|前后对比|翻卡|实时预览|\b(?:ui\/ux|annotations?|print\s+layout|visual\s+comparison|drag|live\s+preview)\b/iu,
    medium: /表单校验|草稿保留|交互|页面布局|\b(?:forms?|validation|draft|layout)\b/iu,
  },
  requirement_engineering: {
    strong: /需求分析|需求澄清|范围边界|验收标准|\b(?:requirement\s+engineering|ambiguity|scope\s+boundary)\b/iu,
    medium: /需求|边界|澄清|\b(?:requirements?|clarification)\b/iu,
  },
  stakeholder_analysis: {
    strong: /干系人|多方协作|多部门协作|职责分工|\b(?:stakeholders?|raci|organizational\s+roles?)\b/iu,
    medium: /多角色|部门|职责|\b(?:parties|departments|ownership)\b/iu,
  },

  // Module B/C: Process / Architecture / Verification / Delivery
  runnable_acceptance: {
    strong: /可运行验收|端到端验收|重启恢复|黑盒验收|角色权限验证|拒绝零写入|\b(?:runnable\s+acceptance|end[- ]?to[- ]?end|restart\s+continuity|black[- ]?box\s+verification)\b/iu,
    medium: /验收|验证|持久化|重启|双盲|审批|库存|采购|\b(?:acceptance|verification|durable|persisted)\b/iu,
  },
  traceability: {
    strong: /全链路追溯|可追溯|审计追溯|需求追踪|证据追踪|终态锁|合规留痕|\b(?:traceability|audit\s+trail|requirement\s+tracing|provenance)\b/iu,
    medium: /追溯|审计|留痕|依据|质检|复核|审批|\b(?:trace|audit|evidence|history)\b/iu,
  },
  test_plan: {
    strong: /测试计划|反例测试|边界测试|回归测试|双盲验证|越权测试|\b(?:test\s+plan|negative\s+test|boundary\s+test|regression\s+test)\b/iu,
    medium: /测试|校验|反例|边界|分歧|并发|重放|\b(?:test|verify|boundary|replay)\b/iu,
  },
  v_model: {
    strong: /严格验收|高风险|双盲|仲裁|合规|不可篡改|多级审批|预算管控|\b(?:v[- ]?model|high[- ]?risk|strict\s+verification|compliance|blind\s+review|arbitration)\b/iu,
    medium: /质检|复核|审批|权限隔离|审计|\b(?:review|audit|authorization|governance)\b/iu,
  },
  task_breakdown: {
    strong: /多子系统|多模块|ERP|进销存|6\s*个?实体|复杂业务|跨模块|\b(?:task\s+breakdown|multi[- ]?subsystem|erp|work\s+packages?|cross[- ]?module)\b/iu,
    medium: /子系统|采购|库存|预算|供应商|主档|\b(?:subsystems?|modules?|procurement|inventory)\b/iu,
  },
  architecture_design: {
    strong: /多子系统|系统架构|模块边界|企业平台|ERP|进销存|外键关联|\b(?:architecture\s+design|component\s+boundaries|multi[- ]?subsystem|enterprise\s+platform)\b/iu,
    medium: /架构|模块化|跨实体|集成|\b(?:architecture|modular|cross[- ]?entity)\b/iu,
  },
  incremental_delivery: {
    strong: /增量交付|分阶段|分期上线|演进升级|\b(?:incremental\s+delivery|phased\s+rollout|staged\s+delivery)\b/iu,
    medium: /迭代|升级|扩展|新增模块|\b(?:incremental|upgrade|extend)\b/iu,
  },
  iterative_development: {
    strong: /迭代开发|试运行|逐步完善|持续优化|\b(?:iterative\s+development|iterative\s+refinement)\b/iu,
    medium: /迭代|反馈|调整|\b(?:iterative|refine)\b/iu,
  },
  prototype_poc: {
    strong: /原型验证|概念验证|PoC|快速试跑|\b(?:prototype|proof\s+of\s+concept|poc|feasibility)\b/iu,
    medium: /轻量|简易|小工具|\b(?:lightweight|simple\s+tool)\b/iu,
  },
  quality_attribute: {
    strong: /性能指标|响应时间|吞吐量|并发|可靠性|质量契约|可用性|\b(?:quality\s+attribute|latency|throughput|reliability|sla|p95)\b/iu,
    medium: /质量|稳定性|一致性|并发|\b(?:quality|consistency|concurrency)\b/iu,
  },
  secure_sdlc: {
    strong: /安全开发|安全门禁|漏洞评审|供应链安全|\b(?:secure\s+sdlc|security\s+gate|supply\s+chain)\b/iu,
    medium: /安全|鉴权|权限|防篡改|\b(?:security|tamper|authz)\b/iu,
  },
  release_plan: {
    strong: /发布计划|部署上线|版本发布|回滚预案|\b(?:release\s+plan|deployment\s+plan|rollback)\b/iu,
    medium: /发布|部署|交付|\b(?:release|deploy)\b/iu,
  },
  implementation_plan: {
    strong: /实施计划|变更步骤|数据迁移步骤|\b(?:implementation\s+plan|change\s+steps)\b/iu,
    medium: /实施|步骤|落地|\b(?:implementation)\b/iu,
  },
  api_design: {
    strong: /API\s*设计|接口规范|OpenAPI|REST\s*接口|\b(?:api\s+design|openapi|rest\s+api|endpoint\s+contract)\b/iu,
    medium: /接口|契约|\b(?:api|endpoints?)\b/iu,
  },
  api_service: {
    strong: /后端服务|微服务|API\s*服务|\b(?:api\s+service|microservice|backend\s+service)\b/iu,
    medium: /服务接口|\b(?:service)\b/iu,
  },
  observability: {
    strong: /可观测性|链路追踪|监控告警|指标采集|\b(?:observability|telemetry|tracing|alerting)\b/iu,
    medium: /日志|监控|\b(?:logs?|monitoring)\b/iu,
  },
  performance_test: {
    strong: /压测|性能测试|负载测试|基准测试|\b(?:performance\s+test|load\s+test|benchmark|stress\s+test)\b/iu,
    medium: /吞吐|延迟|P95|\b(?:latency|throughput)\b/iu,
  },
  reliability_sre: {
    strong: /高可用|容灾|故障恢复|SRE|RPO|RTO|\b(?:reliability|sre|failover|disaster\s+recovery)\b/iu,
    medium: /恢复|容错|\b(?:recovery|resilience)\b/iu,
  },
  incident_response: {
    strong: /故障响应|应急响应|事故复盘|值班告警|\b(?:incident\s+response|on[- ]?call|postmortem)\b/iu,
    medium: /故障|事故|\b(?:incidents?|outages?)\b/iu,
  },
  ci_cd: {
    strong: /CI\/CD|持续集成|持续部署|构建流水线|\b(?:ci\/cd|continuous\s+(?:integration|delivery|deployment)|build\s+pipeline)\b/iu,
    medium: /流水线|自动构建|\b(?:pipeline)\b/iu,
  },
  evaluation_metrics: {
    strong: /评估指标|对比评测|效果评测|基线对比|\b(?:evaluation\s+metrics?|benchmark\s+comparison|ab\s+test)\b/iu,
    medium: /评测|准确率|指标|\b(?:evaluation|metrics?)\b/iu,
  },
  maintenance_evolution: {
    strong: /演进维护|向后兼容|存量数据兼容|冻结模块|\b(?:maintenance|backward\s+compatib\w*|existing\s+data)\b/iu,
    medium: /维护|兼容|升级|\b(?:evolution|upgrade)\b/iu,
  },
  operation_maintenance: {
    strong: /运维手册|日常运维|备份恢复|实例启停|\b(?:operation\s+and\s+maintenance|runbook|backup\s+and\s+restore)\b/iu,
    medium: /运维|备份|\b(?:operations?|backup)\b/iu,
  },
  agile_scrum: {
    strong: /敏捷|Scrum|迭代冲刺|Sprint|Backlog|\b(?:agile|scrum|sprint|backlog)\b/iu,
    medium: /看板冲刺|\b(?:definition\s+of\s+done)\b/iu,
  },
  waterfall_sequential: {
    strong: /瀑布模型|顺序阶段|里程碑评审|\b(?:waterfall|sequential\s+phases?|stage\s+gate)\b/iu,
    medium: /阶段门禁|\b(?:baseline)\b/iu,
  },
  acquisition_supplier: {
    strong: /外包验收|供应商交付|采购软件验收|\b(?:acquisition|supplier\s+handover|vendor\s+delivery)\b/iu,
    medium: /交付验收|\b(?:handover)\b/iu,
  },
  retirement: {
    strong: /系统下线|功能退市|归档停用|\b(?:retirement|decommission|sunset)\b/iu,
    medium: /下线|停用|\b(?:deprecat\w*)\b/iu,
  },
  cli_automation_script: {
    strong: /命令行脚本|CLI\s*工具|批处理脚本|\b(?:cli|command[- ]?line|automation\s+script|batch\s+script)\b/iu,
    medium: /脚本|批处理|\b(?:script)\b/iu,
  },
  infrastructure_devops: {
    strong: /基础设施|容器编排|Docker|Kubernetes|DevOps|\b(?:infrastructure|devops|docker|kubernetes|terraform)\b/iu,
    medium: /部署环境|\b(?:environment)\b/iu,
  },
  ml_ai_application: {
    strong: /机器学习|预测模型|推荐算法|打分模型|\b(?:machine\s+learning|ml\s+model|prediction\s+model|ranking\s+model)\b/iu,
    medium: /模型预测|\b(?:inference|ml)\b/iu,
  },
  ai_agent_tool: {
    strong: /智能体|AI\s*助手|工具调用|Agent|\b(?:ai\s+agent|tool\s+calling|assistant\s+tool)\b/iu,
    medium: /代理工具|\b(?:agent)\b/iu,
  },
  plugin_extension: {
    strong: /插件机制|扩展点|插件市场|\b(?:plugin|extension\s+point|add[- ]?on)\b/iu,
    medium: /插件|扩展|\b(?:extensions?)\b/iu,
  },
  refactoring: {
    strong: /代码重构|架构重构|清理技术债|\b(?:refactoring|technical\s+debt)\b/iu,
    medium: /重构|\b(?:refactor)\b/iu,
  },
};

const MOBILE_MENTION_RE = /手机|移动端|安卓|苹果|鸿蒙|\b(?:mobile|ios|android|phone|smartphone|tablet)\b/iu;

function countDistinctMatches(re, text) {
  if (!re || !text) return 0;
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const globalRe = new RegExp(re.source, flags);
  const hits = new Set();
  for (const m of text.matchAll(globalRe)) {
    const token = m[0]?.trim().toLowerCase();
    if (token) hits.add(token);
  }
  return hits.size;
}

function contractMetricsForScoring(contract) {
  if (!contract || typeof contract !== 'object') {
    return { roles: 0, entities: 0, commands: 0, enumFields: 0, refFields: 0, invariants: 0, qualityContracts: 0, scenarios: 0 };
  }
  const entities = Array.isArray(contract.entities) ? contract.entities : [];
  let enumFields = 0;
  let refFields = 0;
  for (const e of entities) {
    for (const f of Array.isArray(e?.fields) ? e.fields : []) {
      if (f?.type === 'enum') enumFields += 1;
      if (typeof f?.type === 'string' && f.type.startsWith('ref(')) refFields += 1;
    }
  }
  return {
    roles: Array.isArray(contract.roles) ? contract.roles.length : 0,
    entities: entities.length,
    commands: Array.isArray(contract.commands) ? contract.commands.length : 0,
    enumFields,
    refFields,
    invariants: Array.isArray(contract.invariants) ? contract.invariants.length : 0,
    qualityContracts: Array.isArray(contract.qualityContracts) ? contract.qualityContracts.length : 0,
    scenarios: Array.isArray(contract.scenarios) ? contract.scenarios.length : 0,
  };
}

export function getTemplateById(id) {
  return templatesById.get(id) ?? null;
}

export function getTemplateCatalogSummary() {
  const byCategory = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  for (const t of parsedTemplates) {
    if (Object.hasOwn(byCategory, t.category)) byCategory[t.category] += 1;
  }
  return {
    edition: TEMPLATE_EDITION,
    total: parsedTemplates.length,
    byCategory,
    entries: parsedTemplates.map((t) => ({
      id: t.id,
      title: t.title,
      category: t.category,
      categoryLabel: t.categoryLabel,
      layer: t.layer,
      consumption: t.consumption,
      scope: t.scope,
      sections: [...t.sectionNames],
      extraClauses: t.extraClauses.map((c) => ({ id: c.clauseId, slug: c.slug, heading: c.heading })),
      clauseIds: [...t.clauseIds],
    })),
  };
}

export function selectRelevantTemplates({ text = '', concepts = [], contract = null, excludedTerms = [] } = {}) {
  const rawText = String(text ?? '');
  const { positive, negative } = partitionText(rawText);
  const conceptList = Array.isArray(concepts)
    ? concepts.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())
    : [];
  const conceptPositive = conceptList.map((c) => partitionText(c).positive).filter(Boolean).join('，');
  const excludedPool = [
    negative,
    ...(Array.isArray(excludedTerms) ? excludedTerms.filter((t) => typeof t === 'string') : []),
  ].filter(Boolean).join('，');

  const positiveTokens = tokenize(positive);
  const conceptTokens = tokenize(conceptPositive);
  const cMetrics = contractMetricsForScoring(contract);

  // 1. Detect operational sub-clauses from positive text + concepts
  const detectedClauseIds = new Set(operationClauses(positive));
  for (const c of conceptList) {
    const p = partitionText(c).positive;
    if (p) for (const cid of operationClauses(p)) detectedClauseIds.add(cid);
  }
  const combinedPositive = [positive, conceptPositive].filter(Boolean).join('，');
  for (const [re, cid] of EXTENDED_CLAUSE_DETECTORS) {
    if (re.test(combinedPositive)) detectedClauseIds.add(cid);
  }

  const excluded = [];
  // Hard-block mobile_app (manual scope review only)
  if (MOBILE_MENTION_RE.test(rawText) || MOBILE_MENTION_RE.test(conceptPositive)) {
    excluded.push({ id: 'mobile_app', reason: 'manual-scope-review-only' });
  }

  const matchedClauses = [];
  const clausesByTemplate = new Map();
  for (const cid of detectedClauseIds) {
    const clause = extraClauseById.get(cid);
    if (!clause || SCOPE_REVIEW_ONLY_IDS.has(clause.templateId)) continue;
    matchedClauses.push(clause);
    if (!clausesByTemplate.has(clause.templateId)) clausesByTemplate.set(clause.templateId, []);
    clausesByTemplate.get(clause.templateId).push(clause);
  }

  // 2. Score all 58 eligible templates
  const scoredA = [];
  const scoredBC = [];

  for (const tpl of parsedTemplates) {
    if (tpl.layer === 'scope-review-only') continue;

    const sig = TEMPLATE_SIGNALS[tpl.id];
    const tplClauses = clausesByTemplate.get(tpl.id) ?? [];
    const matchedBy = [];
    const reasons = [];
    let score = 0;

    // Check explicit negation exclusion
    const strongHitCount = countDistinctMatches(sig?.strong, positive);
    const strongPos = strongHitCount > 0;
    const medPos = sig?.medium?.test(positive) ?? false;
    const strongNeg = sig?.strong?.test(excludedPool) ?? false;
    const strongConcept = sig?.strong?.test(conceptPositive) ?? false;
    const medConcept = sig?.medium?.test(conceptPositive) ?? false;

    if (strongNeg && !strongPos && !medPos && tplClauses.length === 0) {
      excluded.push({ id: tpl.id, reason: 'excluded-by-text' });
      continue;
    }

    if (tplClauses.length > 0) {
      score += 6 + Math.min(2, tplClauses.length - 1);
      matchedBy.push('clause');
      reasons.push(`clauses:${tplClauses.map((c) => c.slug).join(',')}`);
    }

    if (strongPos) {
      score += 5 + Math.min(3, strongHitCount - 1);
      if (!matchedBy.includes('text')) matchedBy.push('text');
      reasons.push(strongHitCount > 1 ? `strong-operational-cues:${strongHitCount}` : 'strong-operational-cue');
    } else if (medPos) {
      score += 2;
      if (!matchedBy.includes('text')) matchedBy.push('text');
      reasons.push('operational-cue');
    }

    if (strongConcept) {
      score += 3;
      if (!matchedBy.includes('concepts')) matchedBy.push('concepts');
      reasons.push('concept-cue');
    } else if (medConcept) {
      score += 1;
      if (!matchedBy.includes('concepts')) matchedBy.push('concepts');
    }

    // Lexical overlap with parsed template Applies When & Expected Fields
    let lexHits = 0;
    for (const tok of tpl.lexicalTokens) {
      if (positiveTokens.has(tok) || conceptTokens.has(tok)) lexHits += 1;
    }
    if (lexHits >= 2) {
      score += Math.min(3, lexHits);
      if (!matchedBy.length) matchedBy.push('text');
      reasons.push(`lexical-overlap:${lexHits}`);
    }

    // Formal contract structural boosts
    let contractBoost = 0;
    if (tpl.id === 'security_review' && cMetrics.roles >= 2) contractBoost += 2;
    if (tpl.id === 'enterprise_workflow_app' && cMetrics.roles >= 2 && cMetrics.enumFields >= 1) contractBoost += 3;
    if (tpl.id === 'data_model' && (cMetrics.entities >= 4 || cMetrics.refFields >= 2)) contractBoost += 1;
    if (tpl.id === 'domain_modeling' && cMetrics.invariants >= 2) contractBoost += 1;
    if (tpl.id === 'crud_admin_system' && cMetrics.entities >= 1 && cMetrics.roles <= 1 && cMetrics.enumFields === 0) contractBoost += 2;
    if (tpl.id === 'runnable_acceptance' && (cMetrics.scenarios >= 1 || cMetrics.roles >= 2 || cMetrics.entities >= 2)) contractBoost += 3;
    if (tpl.id === 'traceability' && (cMetrics.roles >= 2 || cMetrics.invariants >= 1)) contractBoost += 2;
    if (tpl.id === 'test_plan' && (cMetrics.scenarios >= 1 || cMetrics.enumFields >= 1)) contractBoost += 2;
    if (tpl.id === 'task_breakdown' && cMetrics.entities >= 4) contractBoost += 3;
    if (tpl.id === 'architecture_design' && (cMetrics.entities >= 5 || cMetrics.refFields >= 3)) contractBoost += 3;
    if (tpl.id === 'v_model' && cMetrics.roles >= 2 && (cMetrics.invariants >= 1 || cMetrics.qualityContracts >= 1)) contractBoost += 2;

    if (contractBoost > 0) {
      score += contractBoost;
      matchedBy.push('contract');
      reasons.push(`contract-structure:+${contractBoost}`);
    }

    // Require minimum evidence threshold so unrelated templates never leak in
    const minThreshold = tpl.layer === 'module-a' ? 3 : 3;
    if (score < minThreshold) continue;

    // Prioritize E/D/B specialized operational templates slightly over generic C wrappers when tied
    const categoryPriority = { E: 4, D: 3, B: 2, C: 1, A: 1 }[tpl.category] ?? 0;

    const record = {
      id: tpl.id,
      title: tpl.title,
      category: tpl.category,
      layer: tpl.layer,
      consumption: tpl.consumption,
      score,
      categoryPriority,
      matchedBy,
      clauses: tplClauses.map((c) => c.clauseId),
      reason: reasons.join('; '),
      template: tpl,
    };

    if (tpl.layer === 'module-a') scoredA.push(record);
    else scoredBC.push(record);
  }

  const rank = (a, b) =>
    b.score - a.score ||
    b.clauses.length - a.clauses.length ||
    b.categoryPriority - a.categoryPriority ||
    a.id.localeCompare(b.id);

  const moduleA = scoredA.sort(rank).slice(0, 3);
  const moduleBC = scoredBC.sort(rank).slice(0, 3);

  // Guarantee baseline Module B/C runnable_acceptance when a real business request or contract exists and < 1 process template matched
  if (moduleBC.length === 0 && (positive.length >= 6 || cMetrics.entities > 0)) {
    const fallbackTpl = templatesById.get('runnable_acceptance');
    if (fallbackTpl) {
      moduleBC.push({
        id: fallbackTpl.id,
        title: fallbackTpl.title,
        category: fallbackTpl.category,
        layer: fallbackTpl.layer,
        consumption: fallbackTpl.consumption,
        score: 2,
        categoryPriority: 1,
        matchedBy: ['baseline'],
        clauses: [],
        reason: 'default-acceptance-baseline',
        template: fallbackTpl,
      });
    }
  }

  return {
    moduleA,
    moduleBC,
    excluded,
    matchedClauses,
    activeText: positive,
    deniedText: excludedPool,
  };
}
