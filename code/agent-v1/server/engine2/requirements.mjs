// server/engine2/requirements.mjs：需求验收（acceptance）契约。
//
// 目标：把「需求本身的质量」变成可执行、可追溯、可阻断、可机器校验的数据：
// 1) requirements.md 里每个 active REQ 必须带「验收：」可执行断言 + 来源；
// 2) agent 用真实浏览器/脚本逐条独立走查后，用 record_acceptance 记录
//    原子用例（startState / steps / expected / observed / artifacts）；
// 3) 硬检查 requirement-acceptance 与交付确认都以这份数据为准，
//    「verified」= 硬检查通过 + 每个 REQ 原子验收通过 + 用户一次确认。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ACCEPTANCE_SCHEMA = 'aisep-acceptance/1';

const REQ_LINE_RE = /^\s*[-*]\s+(?:\[[ xX]\]\s*)?(REQ-\d{1,})\b(.*)$/;
const REQ_HEADING_RE = /^\s*#{2,6}\s+(?:\[[ xX]\]\s*)?(REQ-\d{1,})\b(.*)$/;
const REQ_TABLE_RE = /^\s*\|\s*(REQ-\d{1,})\s*\|(.*)$/;
const ACCEPTANCE_LINE_RE = /^\s*[-*]?\s*(?:验收|验收标准|接受标准|断言)[:：]\s*(.+)$/;
const SOURCE_LINE_RE = /^\s*[-*]?\s*来源[:：]\s*(.+)$/;
const OBLIGATION_LINE_RE = /^\s*[-*]?\s*(?:候选来源义务（待独立核对）|义务)[:：]\s*(.+)$/;
const RULES_HEADING_RE = /^\s*(?:规则|业务规则)[:：]\s*(.*)$/;
const RULE_BULLET_RE = /^\s*[-*]\s+(.+)$/;
const SOURCE_INLINE_RE = /(?:来源[:：]\s*([^）)；;，,\s]+)|\[派生\]|【派生】|\[待确认\]|【待确认】)/;
const USER_QUOTE_HEADING_RE = /^\s*#{1,6}\s*(用户原话|用户原始需求|原始需求|用户要求|用户诉求)/m;
const OUT_OF_SCOPE_RE = /(\[\s*不做\s*\]|【\s*不做\s*】|\[\s*暂缓\s*\]|【\s*暂缓\s*】|(?:^|\s)不做[:：]|(?:^|\s)暂缓[:：])/;
const ATOMIC_START_RE = /(重置|初始|种子|默认|刷新|首次|开始|打开页面|切到|切换)/;
const MIN_STEPS = 2;
const SUSPICIOUS_GAP_MS = 1500;

export function normalizeRequirementId(id) {
  return String(id || '').trim().toUpperCase().replace(/\s+/g, '');
}

function normalizeSteps(value) {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/\n|→|->/) : [];
  return raw.map((item) => String(item || '').trim()).filter(Boolean).slice(0, 20);
}

function normalizeAssertions(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') return null;
      const expected = typeof entry.expected === 'string' ? entry.expected.trim() : '';
      const actual = typeof entry.actual === 'string' ? entry.actual.trim() : '';
      if (!expected || !actual) return null;
      return {
        id: typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `A${index + 1}`,
        expected,
        actual,
        pass: entry.pass === true,
      };
    })
    .filter(Boolean)
    .slice(0, 20);
}

function normalizeArtifacts(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (typeof entry === 'string') return { path: entry };
      if (entry && typeof entry === 'object' && entry.path) {
        return { path: String(entry.path), sha256: String(entry.sha256 || ''), bytes: Number(entry.bytes) || 0 };
      }
      return null;
    })
    .filter(Boolean)
    .slice(0, 8);
}

/**
 * 解析 requirements.md：active REQ（列表/标题/表格三种写法）+ 验收断言 + 来源。
 * 返回 [{ id, text, acceptance, source, rules, obligationIds }]。
 */
export function parseRequirementsMarkdown(markdown) {
  const text = String(markdown || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const requirements = [];
  const seen = new Set();
  let current = null;
  let inRules = false;
  const cleanCell = (value) => String(value || '').replace(/\s*\|\s*$/, '').trim();
  const pushRequirement = (idRaw, restRaw, line) => {
    const id = normalizeRequirementId(idRaw);
    if (!id) return;
    if (seen.has(id)) { current = null; return; }
    if (OUT_OF_SCOPE_RE.test(line)) { current = null; return; }
    const rest = cleanCell(restRaw);
    const inlineIndex = rest.search(/(?:验收|验收标准|接受标准|断言)[:：]/);
    let description = rest;
    let acceptance = '';
    if (inlineIndex >= 0) {
      description = rest.slice(0, inlineIndex).replace(/[｜|,，;；\s]+$/, '').trim();
      acceptance = rest.slice(inlineIndex).replace(/^[^:：]*[:：]\s*/, '').replace(/\s*\|\s*$/, '').trim();
    }
    const sourceMatch = SOURCE_INLINE_RE.exec(rest);
    seen.add(id);
    current = { id, text: description, acceptance, source: sourceMatch ? sourceMatch[0].replace(/^来源[:：]\s*/, '').trim() : '', rules: [], obligationIds: [] };
    inRules = false;
    requirements.push(current);
  };
  for (const line of lines) {
    const bullet = REQ_LINE_RE.exec(line);
    if (bullet) {
      pushRequirement(bullet[1], bullet[2], line);
      continue;
    }
    const heading = REQ_HEADING_RE.exec(line);
    if (heading) {
      pushRequirement(heading[1], heading[2], line);
      continue;
    }
    const table = REQ_TABLE_RE.exec(line);
    if (table) {
      pushRequirement(table[1], table[2], line);
      continue;
    }
    if (!current) continue;
    const obligationLine = OBLIGATION_LINE_RE.exec(line);
    if (obligationLine) {
      current.obligationIds = obligationLine[1].split(/[、,，\s]+/).map((id) => id.trim()).filter(Boolean);
      inRules = false;
      continue;
    }
    const sourceLine = SOURCE_LINE_RE.exec(line);
    if (sourceLine && !current.source) {
      current.source = sourceLine[1].trim().slice(0, 80);
      inRules = false;
      continue;
    }
    const rulesHeading = RULES_HEADING_RE.exec(line);
    if (rulesHeading) {
      inRules = true;
      if (rulesHeading[1]) current.rules.push(rulesHeading[1].trim());
      continue;
    }
    const acceptanceMatch = ACCEPTANCE_LINE_RE.exec(line);
    if (acceptanceMatch) {
      const value = acceptanceMatch[1].trim();
      current.acceptance = current.acceptance ? `${current.acceptance}；${value}` : value;
      inRules = false;
      continue;
    }
    const ruleBullet = inRules && RULE_BULLET_RE.exec(line);
    if (ruleBullet) {
      current.rules.push(ruleBullet[1].trim());
      continue;
    }
    if (/^\s*#{1,6}\s+/.test(line) || /^\s*\|/.test(line)) {
      current = null;
      inRules = false;
    }
  }
  return requirements;
}

/** 解析 acceptance.json；兼容直接传对象与旧字段（evidence 视作 observed）。 */
export function parseAcceptance(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { data = null; }
  }
  const records = {};
  if (data && typeof data === 'object' && data.records && typeof data.records === 'object') {
    for (const [rawId, record] of Object.entries(data.records)) {
      if (!record || typeof record !== 'object') continue;
      const id = normalizeRequirementId(rawId);
      if (!/^REQ-\d{1,}$/.test(id)) continue;
      const status = record.status === 'pass' || record.status === 'fail' ? record.status : 'unknown';
      records[id] = {
        status,
        method: typeof record.method === 'string' ? record.method : '',
        startState: typeof record.startState === 'string' ? record.startState : '',
        steps: normalizeSteps(record.steps),
        expected: typeof record.expected === 'string' ? record.expected : '',
        assertions: normalizeAssertions(record.assertions),
        seedDate: typeof record.seedDate === 'string' ? record.seedDate : '',
        buildHash: typeof record.buildHash === 'string' ? record.buildHash : '',
        runDate: typeof record.runDate === 'string' ? record.runDate : '',
        timezone: typeof record.timezone === 'string' ? record.timezone : '',
        observed: typeof record.observed === 'string'
          ? record.observed
          : (typeof record.evidence === 'string' ? record.evidence : ''),
        notes: typeof record.notes === 'string' ? record.notes : '',
        artifacts: normalizeArtifacts(record.artifacts),
        at: typeof record.at === 'string' ? record.at : '',
        revision: typeof record.revision === 'string' ? record.revision : '',
        evidenceScope: record.evidenceScope && typeof record.evidenceScope === 'object' ? record.evidenceScope : null,
      };
    }
  }
  return { records, updatedAt: data && typeof data.updatedAt === 'string' ? data.updatedAt : '' };
}

/**
 * 需求验收汇总。
 * - missingCriteria：没有验收断言的 REQ；
 * - missingEvidence：没有 pass/fail 记录的 REQ；
 * - missingArtifacts：pass 记录没有证据文件的 REQ；
 * - missingAtomic：pass 记录缺原子用例字段（startState/steps≥2/expected）的 REQ；
 * - suspiciousTiming：相邻记录间隔 < 1.5s 的对数（提示可能批量补写，warn 不阻断）；
 * complete 要求 required 为空或以上前四类为空；suspiciousTiming 只提示。
 */
export function computeRequirementAcceptance({ requirementsMarkdown = '', acceptance = null, currentRevision = null, evidenceVerifier = null } = {}) {
  const requirements = parseRequirementsMarkdown(requirementsMarkdown);
  const { records } = parseAcceptance(acceptance);
  const activeIds = requirements.map((item) => item.id);
  const missingCriteria = requirements.filter((item) => !item.acceptance).map((item) => item.id);
  const missingEvidence = activeIds.filter((id) => !records[id] || records[id].status === 'unknown');
  const missingArtifacts = activeIds.filter((id) => records[id] && records[id].status === 'pass' && (!Array.isArray(records[id].artifacts) || records[id].artifacts.length === 0));
  const missingAtomic = activeIds.filter((id) => {
    const record = records[id];
    if (!record || record.status !== 'pass') return false;
    return !record.startState
      || !record.expected
      || !Array.isArray(record.steps)
      || record.steps.length < MIN_STEPS;
  });
  const missingAssertions = activeIds.filter((id) => {
    const record = records[id];
    if (!record || record.status !== 'pass') return false;
    return !Array.isArray(record.assertions) || record.assertions.length === 0 || record.assertions.some((item) => item.pass !== true);
  });
  const failed = activeIds.filter((id) => records[id] && records[id].status === 'fail');
  const staleCandidates = currentRevision
    ? activeIds.filter((id) => records[id] && records[id].status === 'pass' && records[id].revision && records[id].revision !== currentRevision)
    : [];
  const reusedRecords = [];
  const staleRecords = [];
  for (const id of staleCandidates) {
    let reused = false;
    if (typeof evidenceVerifier === 'function') {
      try { reused = evidenceVerifier(id, records[id]) === true; } catch { reused = false; }
    }
    if (reused) reusedRecords.push(id); else staleRecords.push(id);
  }
  const verified = activeIds.filter((id) => records[id] && records[id].status === 'pass');
  const hasUserQuote = USER_QUOTE_HEADING_RE.test(String(requirementsMarkdown || ''));
  const missingSource = requirements.filter((item) => !item.source).map((item) => item.id);
  // 时间戳合理性：相邻记录间隔过短 → 可能批量补写（只提示）
  const timed = Object.entries(records)
    .filter(([, record]) => record.at && !Number.isNaN(Date.parse(record.at)))
    .map(([id, record]) => ({ id, at: Date.parse(record.at) }))
    .sort((a, b) => a.at - b.at);
  let suspiciousTimingCount = 0;
  const suspiciousPairs = [];
  for (let index = 1; index < timed.length; index += 1) {
    const gap = timed[index].at - timed[index - 1].at;
    if (gap >= 0 && gap < SUSPICIOUS_GAP_MS) {
      suspiciousTimingCount += 1;
      if (suspiciousPairs.length < 5) suspiciousPairs.push(`${timed[index - 1].id}→${timed[index].id} ${gap}ms`);
    }
  }
  const missingAtomicRequired = missingCriteria.length + missingEvidence.length + missingArtifacts.length + missingAtomic.length + missingAssertions.length + failed.length;
  return {
    schema: ACCEPTANCE_SCHEMA,
    total: activeIds.length,
    verifiedCount: verified.length,
    verifiedIds: verified,
    required: requirements.map((item) => ({ id: item.id, text: item.text, acceptance: item.acceptance, source: item.source || '' })),
    traceability: { hasUserQuote, missingSource },
    records,
    missingCriteria,
    missingEvidence,
    missingArtifacts,
    missingAtomic,
    missingAssertions,
    failed,
    staleRecords,
    reusedRecords,
    timing: { suspiciousCount: suspiciousTimingCount, samples: suspiciousPairs },
    complete: activeIds.length === 0 || missingAtomicRequired === 0,
    coverageRate: activeIds.length === 0 ? 1 : Math.round((verified.length / activeIds.length) * 100) / 100,
  };
}

/** 读取 acceptance.json（不存在返回 null）。 */
export function readAcceptanceFile(projectDir) {
  const file = path.join(projectDir, 'acceptance.json');
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** 计算文件 sha256（证据可核验）；文件不存在返回 null。 */
export function hashFile(projectDir, relative) {
  const candidates = [path.join(projectDir, relative), path.join(projectDir, 'workspace', relative)];
  const absolute = candidates.find((candidate) => {
    try { return fs.existsSync(candidate) && fs.statSync(candidate).isFile(); } catch { return false; }
  });
  if (!absolute) return null;
  const buffer = fs.readFileSync(absolute);
  return { path: String(relative).replace(/\\/g, '/'), sha256: crypto.createHash('sha256').update(buffer).digest('hex'), bytes: buffer.length };
}

/**
 * 写入/合并一条原子验收记录。
 * record: { reqId, status, startState, steps[], expected, observed, method, artifacts[], notes, at?, revision? }
 * 约束：startState 必须体现「重置/初始/刷新」等独立起点；steps ≥2；expected/observed 必填；pass 必须有 artifacts。
 */
export function mergeAcceptanceRecord(existing, record) {
  const id = normalizeRequirementId(record && record.reqId);
  if (!/^REQ-\d{1,}$/.test(id)) throw new Error('reqId 必须是 REQ-<数字>');
  const status = record && record.status;
  if (status !== 'pass' && status !== 'fail') throw new Error("status 必须是 'pass' 或 'fail'");
  const startState = typeof record.startState === 'string' ? record.startState.trim() : '';
  if (!startState) throw new Error('startState 必填：写清独立起点（必须先重置/回到初始状态），如「重置演示数据后，员工视角」');
  if (!ATOMIC_START_RE.test(startState)) throw new Error('startState 必须体现独立起点（包含「重置/初始/刷新/开始」等），保证用例可独立复跑');
  const steps = normalizeSteps(record.steps);
  if (steps.length < MIN_STEPS) throw new Error(`steps 至少 ${MIN_STEPS} 步（操作步骤数组），当前 ${steps.length} 步`);
  const expected = typeof record.expected === 'string' ? record.expected.trim() : '';
  if (!expected) throw new Error('expected 必填：写清可观察的预期结果');
  const observedRaw = typeof record.observed === 'string' ? record.observed : (typeof record.evidence === 'string' ? record.evidence : '');
  const observed = String(observedRaw || '').trim();
  if (!observed) throw new Error('observed 必填：写清实际观察结果（含数值/文案）');
  const artifacts = normalizeArtifacts(record.artifacts);
  if (status === 'pass' && artifacts.length === 0) {
    throw new Error('pass 记录必须至少附带 1 个 artifacts 证据文件（browser_screenshot 的 checks/xxx.png）');
  }
  const assertions = normalizeAssertions(record.assertions);
  if (!assertions.length) throw new Error('assertions 必填：至少 1 条 {expected, actual, pass} 断言（可机器校验）');
  if (status === 'pass' && assertions.some((item) => item.pass !== true)) {
    throw new Error('status=pass 时所有 assertions.pass 必须为 true；有失败断言请先修复或记为 fail');
  }
  const current = existing && typeof existing === 'object' && existing.records && typeof existing.records === 'object'
    ? existing
    : { schema: ACCEPTANCE_SCHEMA, records: {} };
  const at = typeof record.at === 'string' && record.at ? record.at : new Date().toISOString();
  const next = {
    schema: ACCEPTANCE_SCHEMA,
    updatedAt: at,
    records: {
      ...current.records,
      [id]: {
        status,
        method: typeof record.method === 'string' ? record.method : 'browser',
        startState,
        steps,
        expected,
        assertions,
        seedDate: typeof record.seedDate === 'string' ? record.seedDate : '',
        buildHash: typeof record.buildHash === 'string' ? record.buildHash : '',
        runDate: typeof record.runDate === 'string' ? record.runDate : '',
        timezone: typeof record.timezone === 'string' ? record.timezone : '',
        observed,
        notes: typeof record.notes === 'string' ? record.notes : '',
        artifacts,
        at,
        revision: typeof record.revision === 'string' ? record.revision : '',
        evidenceScope: record.evidenceScope && typeof record.evidenceScope === 'object' ? record.evidenceScope : null,
      },
    },
  };
  return next;
}
