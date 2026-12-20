// server/engine2/requirement-ir.mjs：结构化需求 IR（稳定性 + 可冻结 + 确定性渲染）。
//
// 目标（S88 Q2）：
// - 需求分析不再直接写自由格式 markdown，而是先产出结构化 IR：
//   { requirements:[{id,title,sourceRefs,rules,acceptance,derived,status}], assumptions, outOfScope, dataFacts }
// - IR 校验：REQ 唯一、来源映射、每条 REQ 有规则/验收、原话点数覆盖；
// - 提供确定性 markdown 渲染（同一 IR 永远得到同一 requirements.md）；
// - freeze：记录 IR 内容哈希；冻结后被修改会产生告警（需用户确认）。
import crypto from 'node:crypto';

export const REQUIREMENT_IR_SCHEMA = 'aisep-requirement-ir/1';
export const REQUIREMENT_HASH_LEGACY = 'aisep-requirement-ir-hash/1';
export const REQUIREMENT_HASH_SEMANTIC = 'aisep-requirement-ir-hash/2';

function hash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

/** 规范化 IR：校验 + 补默认值；返回 { ir, issues }。 */
export function normalizeRequirementIR(input) {
  const issues = [];
  const raw = input && typeof input === 'object' ? input : {};
  const sourceRounds = Array.isArray(raw.sourceRounds) ? raw.sourceRounds : [];
  const normalizedRounds = sourceRounds.map((round, index) => ({
    round: Number(round.round) || index + 1,
    points: (Array.isArray(round.points) ? round.points : []).map((item) => String(item).trim()).filter(Boolean),
  })).filter((round) => round.points.length);
  if (!normalizedRounds.length) issues.push('sourceRounds 不能为空：请按轮次录入用户原话（逐点编号）');
  const seenIds = new Set();
  const rawRequirements = Array.isArray(raw.requirements) ? raw.requirements : [];
  const requirements = [];
  for (const item of rawRequirements) {
    if (!item || typeof item !== 'object') { issues.push('存在非对象 REQ'); continue; }
    const id = String(item.id || '').trim().toUpperCase();
    if (!/^REQ-\d+$/.test(id)) { issues.push(`REQ id 非法：${item.id || '(空)'}`); continue; }
    if (seenIds.has(id)) { issues.push(`REQ id 重复：${id}`); continue; }
    seenIds.add(id);
    const title = String(item.title || '').trim();
    if (!title) issues.push(`${id} 缺 title`);
    const sourceRefs = (Array.isArray(item.sourceRefs) ? item.sourceRefs : []).map((ref) => String(ref).trim()).filter(Boolean);
    const primaryRef = String(item.primaryRef || item.primary_ref || sourceRefs[0] || '').trim();
    if (primaryRef && !sourceRefs.includes(primaryRef)) issues.push(`${id} primaryRef 必须在 sourceRefs 中：${primaryRef}`);
    const derived = Boolean(item.derived);
    if (!sourceRefs.length && !derived) issues.push(`${id} 缺 sourceRefs（或用 derived=true 标注派生）`);
    if (derived && !primaryRef && !sourceRefs.length) issues.push(`${id} 是派生 REQ 但缺 primaryRef/sourceRefs（必须能追溯到一个原话点）`);
    const rules = (Array.isArray(item.rules) ? item.rules : []).map((rule) => String(rule).trim()).filter(Boolean);
    if (!rules.length) issues.push(`${id} 缺 rules（至少 2 条可判定规则）`);
    else if (rules.length < 2) issues.push(`${id} 至少需要 2 条可判定规则（输入/边界/异常/空态），便于验收`);
    let acceptance = String(item.acceptance || '').trim();
    acceptance = acceptance.replace(/^(?:验收|重置\/前置|前置\/重置)[:：]\s*/, '').trim();
    if (!acceptance) issues.push(`${id} 缺 acceptance（验收：重置→操作→预期）`);
    else {
      if (!/(->|→|验收|预期|则)/.test(acceptance)) issues.push(`${id} acceptance 需写成「前置→操作→预期」`);
      if (/(体验良好|符合预期|工作正常|正常使用|界面美观|可用即可|无异常)/.test(acceptance)) issues.push(`${id} acceptance 含不可判定的模糊表述，请写可观察的数值/文案/状态`);
      const signals = (acceptance.match(/→|->|\d|重置|出现|显示|变为|禁止|提示|打开|点击|可借|已借/g) || []).length;
      if (signals < 2) issues.push(`${id} acceptance 过于笼统：至少包含重置/操作/预期中的两种可观察信号`);
    }
    const status = item.status === 'obsolete' ? 'obsolete' : 'active';
    const normalized = { id, title, sourceRefs, primaryRef, rules, acceptance, derived, status };
    if (Object.hasOwn(item, 'ruleAst')) normalized.ruleAst = structuredClone(item.ruleAst);
    requirements.push(normalized);
  }
  if (!requirements.some((item) => item.status === 'active')) issues.push('至少需要 1 条 active REQ');
  const primaryOwners = new Map();
  for (const req of requirements.filter((item) => !item.derived && item.status === 'active')) {
    if (!req.primaryRef) continue;
    if (!primaryOwners.has(req.primaryRef)) primaryOwners.set(req.primaryRef, []);
    primaryOwners.get(req.primaryRef).push(req.id);
  }
  for (const [point, ids] of primaryOwners.entries()) {
    if (ids.length > 1 && !(Array.isArray(raw.sourceObligations) && raw.sourceObligations.length)) issues.push(`primaryRef 重复：原话点 ${point} 被 ${ids.join('、')} 同时作为主 REQ（每个点只能一条主 REQ）`);
  }
  // 原话覆盖：每条用户原话点应被至少一个 REQ 引用（格式：round.point，如 "1.2"）
  const pointKeys = new Set();
  for (const round of normalizedRounds) {
    round.points.forEach((_, index) => pointKeys.add(`${round.round}.${index + 1}`));
  }
  const referenced = new Set(requirements.flatMap((item) => item.sourceRefs));
  const missingPoints = [...pointKeys].filter((key) => !referenced.has(key));
  if (missingPoints.length) issues.push(`用户原话未被 REQ 覆盖：${missingPoints.join('、')}`);
  // 主映射精确覆盖：每个原话点必须恰好一条非派生主 REQ（保证拆分稳定）。
  for (const point of pointKeys) {
    const owners = primaryOwners.get(point) || [];
    if (!owners.length) issues.push(`原话点 ${point} 没有非派生主 REQ（每个点必须恰好一条主 REQ）`);
  }
  const assumptions = (Array.isArray(raw.assumptions) ? raw.assumptions : []).map((item) => ({
    text: String(item.text || '').trim(),
    basis: String(item.basis || '').trim(),
    pending: Boolean(item.pending),
  })).filter((item) => item.text);
  const outOfScope = (Array.isArray(raw.outOfScope) ? raw.outOfScope : []).map((item) => String(item).trim()).filter(Boolean);
  if (outOfScope.length < 2) issues.push('outOfScope（不做范围）至少 2 条：明确这次不做什么，避免范围失控');
  const qualityBaseline = (Array.isArray(raw.qualityBaseline) ? raw.qualityBaseline : []).map((item) => String(item).trim()).filter(Boolean);
  if (qualityBaseline.length < 3) issues.push('qualityBaseline（交付质量底线）至少 3 条');
  const baselineText = qualityBaseline.join(' ');
  for (const [label, regex] of [['响应式断点', /响应式|1440|1280|900|640/], ['可访问性', /可访问|键盘|对比度|aria/i], ['离线/无外部资源', /离线|外部资源|CDN|联网/], ['console/运行无报错', /console|报错|异常/]]) {
    if (!regex.test(baselineText)) issues.push(`qualityBaseline 缺少「${label}」`);
  }
  const dataFacts = (Array.isArray(raw.dataFacts) ? raw.dataFacts : []).map((item) => ({
    name: String(item.name || '').trim(),
    value: String(item.value || '').trim(),
    note: String(item.note || '').trim(),
  })).filter((item) => item.name);
  if (dataFacts.length < 2) issues.push('dataFacts（数据口径）至少 2 条：写清初始状态/记录数/日期等可核对数据');
  const sourceObligations = (Array.isArray(raw.sourceObligations) ? raw.sourceObligations : []).map((item) => ({
    id: String(item?.id || '').trim(),
    statement: String(item?.statement || '').trim(),
    status: 'candidate',
    sourceRefs: (Array.isArray(item?.sourceRefs) ? item.sourceRefs : []).map((ref) => String(ref).trim()).filter(Boolean),
    requirementIds: (Array.isArray(item?.requirementIds) ? item.requirementIds : []).map((id) => String(id).trim().toUpperCase()).filter(Boolean),
  }));
  const obligationIds = new Set();
  for (const obligation of sourceObligations) {
    if (!obligation.id || obligationIds.has(obligation.id)) issues.push(`来源义务 id 缺失或重复：${obligation.id || '(空)'}`);
    obligationIds.add(obligation.id);
    if (!obligation.statement || !obligation.sourceRefs.length || !obligation.requirementIds.length) issues.push(`来源义务 ${obligation.id} 缺 statement/sourceRefs/requirementIds`);
    for (const ref of obligation.sourceRefs) if (!pointKeys.has(ref)) issues.push(`来源义务 ${obligation.id} 引用了不存在的原话点：${ref}`);
    for (const id of obligation.requirementIds) {
      const req = requirements.find((entry) => entry.id === id && entry.status === 'active');
      if (!req) issues.push(`来源义务 ${obligation.id} 引用了不存在或已废弃的 REQ：${id}`);
      else if (!req.sourceRefs.some((ref) => obligation.sourceRefs.includes(ref))) issues.push(`来源义务 ${obligation.id} 与 ${id} 没有共同原话来源`);
    }
  }
  if (sourceObligations.length) {
    for (const point of pointKeys) if (!sourceObligations.some((obligation) => obligation.sourceRefs.includes(point))) issues.push(`原话点 ${point} 没有来源义务映射`);
    for (const req of requirements.filter((item) => item.status === 'active')) {
      if (!sourceObligations.some((obligation) => obligation.requirementIds.includes(req.id))) issues.push(`${req.id} 没有来源义务映射`);
    }
  }
  const ir = {
    schema: REQUIREMENT_IR_SCHEMA,
    version: String(raw.version || '1.0').trim(),
    status: ['draft', 'frozen', 'changed'].includes(raw.status) ? raw.status : 'draft',
    updatedAt: new Date().toISOString(),
    originalText: String(raw.originalText || '').trim(),
    sourceRounds: normalizedRounds,
    requirements: requirements.sort((a, b) => Number(a.id.split('-')[1]) - Number(b.id.split('-')[1])),
    assumptions,
    outOfScope,
    dataFacts,
    qualityBaseline,
    frozenHash: raw.frozenHash || null,
    frozenAt: raw.frozenAt || null,
  };
  if (raw.hashVersion) ir.hashVersion = String(raw.hashVersion);
  if (Object.hasOwn(raw, 'sourceObligations')) ir.sourceObligations = sourceObligations;
  if (Object.hasOwn(raw, 'adoptionBoundary')) ir.adoptionBoundary = structuredClone(raw.adoptionBoundary);
  return { ir, issues };
}

/** 确定性渲染 requirements.md（同一 IR 输出完全一致）。 */
export function renderRequirementsMarkdown(ir) {
  const rows = [];
  rows.push('# 需求文档');
  rows.push('');
  rows.push(`| 版本 | ${ir.version} |`);
  rows.push('| --- | --- |');
  rows.push(`| 日期 | ${String(ir.frozenAt || ir.updatedAt || '').slice(0, 10) || '未记录'} |`);
  rows.push(`| 状态 | ${ir.status === 'frozen' ? '已冻结（变更需用户确认）' : ir.status === 'changed' ? '有变更待确认' : '草稿'} |`);
  rows.push('');
  for (const round of ir.sourceRounds) {
    rows.push(`## 用户原话（第 ${round.round} 轮）`);
    rows.push('');
    round.points.forEach((point, index) => {
      rows.push(`${index + 1}. ${point}`);
    });
    rows.push('');
  }
  rows.push('## 需求清单（REQ）');
  rows.push('');
  for (const req of ir.requirements) {
    if (req.status === 'obsolete') continue;
    rows.push(`### ${req.id} ${req.title}`);
    const source = req.derived
      ? `来源：[派生] 由原话 ${req.primaryRef || req.sourceRefs.join('、') || '未标注'} 推导，依据见规则`
      : `来源：用户原话 ${req.primaryRef || req.sourceRefs.join('、')}`;
    rows.push(source);
    const obligations = (ir.sourceObligations || []).filter((obligation) => obligation.requirementIds.includes(req.id)).map((obligation) => obligation.id);
    if (obligations.length) rows.push(`候选来源义务（待独立核对）：${obligations.join('、')}`);
    rows.push('规则：');
    for (const rule of req.rules) rows.push(`- ${rule}`);
    rows.push(`验收：${req.acceptance}`);
    rows.push('');
  }
  if (ir.qualityBaseline.length) {
    rows.push('## 交付质量底线');
    rows.push('');
    for (const item of ir.qualityBaseline) rows.push(`- ${item}`);
    rows.push('');
  }
  if (ir.dataFacts.length) {
    rows.push('## 数据口径');
    rows.push('');
    rows.push('| 名称 | 值 | 说明 |');
    rows.push('| --- | --- | --- |');
    for (const fact of ir.dataFacts) rows.push(`| ${fact.name} | ${fact.value} | ${fact.note} |`);
    rows.push('');
  }
  rows.push('## AI 假设');
  rows.push('');
  if (ir.assumptions.length) {
    ir.assumptions.forEach((assumption) => {
      rows.push(`- ${assumption.text}${assumption.basis ? `（依据：${assumption.basis}）` : ''}${assumption.pending ? ' [待确认]' : ''}`);
    });
  } else {
    rows.push('- 暂无');
  }
  rows.push('');
  rows.push('## 不做范围');
  rows.push('');
  if (ir.outOfScope.length) ir.outOfScope.forEach((item) => rows.push(`- ${item}`));
  else rows.push('- 暂无');
  rows.push('');
  return rows.join('\n');
}

/** 计算 IR 内容哈希（排除 updatedAt/frozenHash/frozenAt 等易变字段）。 */
export function requirementHashVersion(ir) {
  return ir?.hashVersion || (ir?.frozenHash ? REQUIREMENT_HASH_LEGACY : REQUIREMENT_HASH_SEMANTIC);
}

export function requirementIRHash(ir) {
  if (requirementHashVersion(ir) === REQUIREMENT_HASH_SEMANTIC) {
    const stable = {
      hashVersion: REQUIREMENT_HASH_SEMANTIC,
      version: ir.version,
      sourceRounds: ir.sourceRounds,
      requirements: (ir.requirements || []).map((req) => ({
        id: req.id, sourceRefs: req.sourceRefs, primaryRef: req.primaryRef, rules: req.rules,
        ...(Object.hasOwn(req, 'ruleAst') ? { ruleAst: req.ruleAst } : {}),
        acceptance: req.acceptance, derived: req.derived, status: req.status,
      })),
      assumptions: ir.assumptions,
      outOfScope: ir.outOfScope,
      dataFacts: ir.dataFacts,
      qualityBaseline: ir.qualityBaseline,
      sourceObligations: ir.sourceObligations || [],
      adoptionBoundary: ir.adoptionBoundary || null,
    };
    return hash(JSON.stringify(stable));
  }
  if (requirementHashVersion(ir) !== REQUIREMENT_HASH_LEGACY) throw new Error(`Unsupported requirement hash version: ${ir.hashVersion}`);
  const stable = {
    version: ir.version,
    originalText: ir.originalText,
    sourceRounds: ir.sourceRounds,
    requirements: ir.requirements,
    assumptions: ir.assumptions,
    outOfScope: ir.outOfScope,
    dataFacts: ir.dataFacts,
  };
  return hash(JSON.stringify(stable));
}

/** A versioned reference for new provenance records; old 64-hex pins stay readable. */
export function requirementSemanticRef(ir) {
  return { hashVersion: requirementHashVersion(ir), hash: requirementIRHash(ir) };
}

export function verifyFrozenRequirementIR(ir) {
  const reference = requirementSemanticRef(ir);
  return { ...reference, legacy: reference.hashVersion === REQUIREMENT_HASH_LEGACY, ok: Boolean(ir?.frozenHash && ir.frozenHash === reference.hash) };
}

/** 冻结 IR：写入 frozenHash/frozenAt/status=frozen。 */
export function freezeRequirementIR(ir) {
  // An explicit freeze is a new semantic commitment. Legacy hashes remain
  // verifiable on read, but never become the algorithm for a new freeze.
  const frozen = { ...ir, hashVersion: REQUIREMENT_HASH_SEMANTIC, status: 'frozen', frozenAt: new Date().toISOString() };
  frozen.frozenHash = requirementIRHash(frozen);
  return frozen;
}
