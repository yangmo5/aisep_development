// requirements-gate.mjs：需求质量门禁（确定性规则 + AI reviewer 输出合并）。
// 纯函数：不读写文件、不调用模型；由 server 负责持久化与模型调用。

import crypto from 'node:crypto';
import { checkRequirementsQuality } from './requirements-quality.mjs';

export const GATE_SCHEMA = 'aisep-requirements-gate/1';

const AMBIGUOUS = /(待定|可能|视情况|等等|大概|尽量|原则上|后续再|TBD|tbd|看情况|再说|可选方案|可选值|可选项)/g;
const TESTABLE = /(当|后|时|成功|失败|显示|状态|可以|不可|必须|不得|若|如果|提示|返回|生成|进入|变为|校验)/;

function sha256(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

function issue({ id, level, scope = 'requirement', reqId = null, message, evidence = '', suggestion = '', source = 'deterministic' }) {
  return { id, level, scope, reqId, message, evidence: String(evidence || '').slice(0, 500), suggestion, source };
}

function lineForRequirement(markdown, requirement) {
  const lineNo = Number(requirement && requirement.line);
  if (!Number.isInteger(lineNo) || lineNo <= 0) return '';
  const lines = String(markdown || '').split('\n');
  return String(lines[lineNo - 1] || '').trim().slice(0, 300);
}

function requirementIssues(requirement, markdown, structure) {
  const issues = [];
  const id = String(requirement.id || '');
  const text = String(requirement.text || '').trim();
  const evidence = lineForRequirement(markdown, requirement) || text;
  const item = structure && structure.items ? structure.items[id] : null;

  if (!item || !item.criteria || !String(item.criteria).trim()) {
    issues.push(issue({
      id: 'missing-acceptance',
      level: 'fail',
      reqId: id,
      message: `${id} 缺少验收标准（结构化字段 criteria 为空）`,
      evidence,
      suggestion: '为这条 REQ 写可测试的验收标准（条件 + 动作 + 预期）。',
    }));
  } else if (!TESTABLE.test(String(item.criteria))) {
    issues.push(issue({
      id: 'untestable-acceptance',
      level: 'warn',
      reqId: id,
      message: `${id} 的验收标准可能不可测试：缺少条件/结果描述`,
      evidence: String(item.criteria).slice(0, 300),
      suggestion: '改成“当…时，系统应…”或“提交后状态变为…”。',
    }));
  }

  if (text.replace(/REQ-\d{3}/g, '').trim().length < 12) {
    issues.push(issue({
      id: 'too-short',
      level: 'warn',
      reqId: id,
      message: `${id} 描述过短，可能无法据此实现/验收`,
      evidence: text,
      suggestion: '补充谁在什么场景下做什么、结果是什么。',
    }));
  }

  const matches = [...text.matchAll(AMBIGUOUS)];
  if (matches.length > 0) {
    issues.push(issue({
      id: 'ambiguous',
      level: 'warn',
      reqId: id,
      message: `${id} 含模糊措辞：${[...new Set(matches.map((m) => m[1]))].join('、')}`,
      evidence,
      suggestion: '把“可选/待定/可能”等改成明确条件；不确定的写入「待定」并给出决策问题。',
    }));
  }

  if (/(和|以及|同时|并且).*(和|以及|同时|并且)/.test(text) && text.length > 80) {
    issues.push(issue({
      id: 'possibly-non-atomic',
      level: 'warn',
      reqId: id,
      message: `${id} 可能包含多个可独立验收的需求`,
      evidence: text.slice(0, 300),
      suggestion: '考虑拆成多条 REQ，保证每条都能单独验收。',
    }));
  }

  return issues;
}

/**
 * 确定性门禁：结构化字段 + 需求文本 + 角色/权限 + 可选覆盖。
 * @returns {{schema, gate, summary, requirements, checks, quality, promptEvidence}}
 */
export function checkRequirementsGate({
  projectId = null,
  requirements = [],
  markdown = '',
  structure = null,
  coverage = null,
  now = new Date().toISOString(),
} = {}) {
  const list = Array.isArray(requirements) ? requirements : [];
  const checks = [];
  const byReq = [];

  for (const requirement of list) {
    const reqIssues = requirementIssues(requirement, markdown, structure);
    checks.push(...reqIssues);
    byReq.push({
      id: String(requirement.id || ''),
      text: String(requirement.text || ''),
      checks: reqIssues,
      gate: reqIssues.some((item) => item.level === 'fail') ? 'fail' : reqIssues.length ? 'warn' : 'pass',
    });
  }

  if (list.length === 0) {
    checks.push(issue({ id: 'no-requirements', level: 'fail', scope: 'package', message: '还没有 REQ 条目', suggestion: '先把用户要求整理成带 REQ-xxx 编号的条目。' }));
  }

  const roles = structure && Array.isArray(structure.roles) ? structure.roles : [];
  if (roles.length === 0) {
    checks.push(issue({
      id: 'no-roles',
      level: 'fail',
      scope: 'package',
      message: '没有角色/权限定义',
      suggestion: '补充「角色与权限」：谁使用、每个角色能做什么/不能做什么。',
    }));
  } else {
    for (const role of roles) {
      if (!Array.isArray(role.permissions) || role.permissions.length === 0) {
        checks.push(issue({
          id: 'role-no-permissions',
          level: 'warn',
          scope: 'package',
          message: `角色「${role.name || role.id}」没有权限清单`,
          evidence: role.description || '',
          suggestion: '列出该角色可执行/不可执行的操作。',
        }));
      }
    }
  }

  if (coverage && Array.isArray(coverage.missing) && coverage.missing.length > 0) {
    checks.push(issue({
      id: 'coverage-missing',
      level: 'warn',
      scope: 'package',
      message: `原型未标注 ${coverage.missing.length} 条 REQ：${coverage.missing.slice(0, 8).join('、')}`,
      suggestion: '在原型对应区块标注 REQ id，或在需求里标 [暂缓]/[不做]。',
    }));
  }

  const quality = checkRequirementsQuality({ markdown, requirements: list, acceptance: structure && structure.items ? structure.items : {} });
  for (const finding of quality.findings) {
    if (finding.level === 'missing' || finding.level === 'warning') {
      checks.push(issue({
        id: `quality-${finding.dimension}`,
        level: 'warn',
        scope: 'package',
        message: finding.message,
        suggestion: finding.hint || '',
        source: 'heuristic',
      }));
    }
  }

  const failCount = checks.filter((item) => item.level === 'fail').length;
  const warnCount = checks.filter((item) => item.level === 'warn').length;
  const gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
  return {
    schema: GATE_SCHEMA,
    projectId,
    generatedAt: now,
    gate,
    summary: { requirements: list.length, pass: byReq.filter((item) => item.gate === 'pass').length, warn: byReq.filter((item) => item.gate === 'warn').length, fail: byReq.filter((item) => item.gate === 'fail').length, issues: checks.length, failCount, warnCount },
    requirements: byReq,
    checks,
    quality: { score: quality.score, level: quality.level, dimensions: quality.dimensions },
    promptEvidence: {
      roles: roles.map((role) => ({ name: role.name, description: role.description, permissions: role.permissions })),
      acceptance: (structure && structure.items) || {},
    },
  };
}

/** 从模型输出中解析 review JSON（允许代码块包裹），并校验证据。 */
export function parseAiReview(text, requirements = []) {
  const known = new Set((Array.isArray(requirements) ? requirements : []).map((item) => String(item.id || '').trim()).filter(Boolean));
  let raw = String(text || '').trim();
  raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return { ok: false, error: '模型没有返回 JSON 对象' };
  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch (err) {
    return { ok: false, error: `JSON 解析失败：${err && err.message ? err.message : err}` };
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'review 不是对象' };
  if (!['pass', 'warn', 'fail'].includes(parsed.gate)) return { ok: false, error: 'gate 必须是 pass/warn/fail' };
  const issues = [];
  for (const item of Array.isArray(parsed.issues) ? parsed.issues.slice(0, 100) : []) {
    if (!item || typeof item !== 'object') continue;
    const level = ['warn', 'fail'].includes(item.level) ? item.level : null;
    if (!level) return { ok: false, error: 'AI issue.level 必须是 warn/fail' };
    const message = String(item.message || '').trim();
    const evidence = String(item.evidence || '').trim();
    if (!message) return { ok: false, error: 'AI issue 缺少 message' };
    if (!evidence) return { ok: false, error: `AI issue 缺少 evidence：${message.slice(0, 60)}` };
    const reqId = item.reqId ? String(item.reqId).trim() : null;
    if (reqId && !known.has(reqId)) return { ok: false, error: `AI issue 引用了不存在的 REQ：${reqId}` };
    issues.push({
      id: String(item.id || `ai-${issues.length + 1}`),
      level,
      scope: reqId ? 'requirement' : 'package',
      reqId,
      type: String(item.type || 'review').slice(0, 60),
      message: message.slice(0, 500),
      evidence: evidence.slice(0, 500),
      suggestion: String(item.suggestion || '').slice(0, 600),
      confidence: typeof item.confidence === 'number' ? Math.max(0, Math.min(1, item.confidence)) : null,
      source: 'ai',
    });
  }
  const questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .slice(0, 10);
  const computedGate = issues.some((item) => item.level === 'fail') ? 'fail' : issues.length ? 'warn' : 'pass';
  return {
    ok: true,
    review: {
      gate: parsed.gate === 'fail' || computedGate === 'fail' ? 'fail' : parsed.gate === 'warn' || computedGate === 'warn' ? 'warn' : 'pass',
      modelGate: parsed.gate,
      issues,
      questions,
      summary: String(parsed.summary || '').slice(0, 1000),
    },
  };
}

/** 合并确定性门禁 + AI review，生成最终 dossier。 */
export function mergeGate(deterministic, aiReview, meta = {}) {
  const issues = [...(deterministic.checks || [])];
  if (aiReview && Array.isArray(aiReview.issues)) {
    for (const item of aiReview.issues) {
      if (!issues.some((existing) => existing.source === 'ai' && existing.id === item.id && existing.reqId === item.reqId)) issues.push(item);
    }
  }
  const failCount = issues.filter((item) => item.level === 'fail').length;
  const warnCount = issues.filter((item) => item.level === 'warn').length;
  const gate = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
  const requirements = (deterministic.requirements || []).map((requirement) => {
    const reqIssues = issues.filter((item) => item.reqId === requirement.id);
    return {
      ...requirement,
      issues: reqIssues,
      gate: reqIssues.some((item) => item.level === 'fail') ? 'fail' : reqIssues.length ? 'warn' : 'pass',
    };
  });
  return {
    schema: GATE_SCHEMA,
    projectId: deterministic.projectId,
    generatedAt: meta.generatedAt || new Date().toISOString(),
    source: aiReview ? 'deterministic+ai' : 'deterministic',
    model: meta.model || null,
    usage: meta.usage || null,
    promptHash: meta.promptHash || null,
    gate,
    summary: {
      ...deterministic.summary,
      pass: requirements.filter((item) => item.gate === 'pass').length,
      warn: requirements.filter((item) => item.gate === 'warn').length,
      fail: requirements.filter((item) => item.gate === 'fail').length,
      issues: issues.length,
      failCount,
      warnCount,
      aiIssues: aiReview ? aiReview.issues.length : 0,
    },
    requirements,
    checks: issues,
    questions: aiReview ? aiReview.questions || [] : [],
    ai: aiReview ? { gate: aiReview.gate, modelGate: aiReview.modelGate, summary: aiReview.summary } : null,
    deterministic: { gate: deterministic.gate, checks: deterministic.checks, summary: deterministic.summary },
    quality: deterministic.quality,
  };
}

/** 独立 reviewer prompt：只评审/提问，不重写需求；每条 issue 必须引用原文。 */
export function buildRequirementsReviewPrompt({ project = {}, requirements = [], markdown = '', structure = null, deterministic = null } = {}) {
  const reqLines = (Array.isArray(requirements) ? requirements : [])
    .map((item) => `${item.id || ''} ${String(item.text || '').replace(/^\s*[-*]\s*/, '').trim()}`)
    .filter(Boolean)
    .join('\n');
  const roles = structure && Array.isArray(structure.roles)
    ? structure.roles.map((role) => `- ${role.name || role.id}：${role.description || ''}；权限：${(role.permissions || []).join('、') || '未定义'}`).join('\n')
    : '（无角色定义）';
  const acceptance = structure && structure.items
    ? Object.entries(structure.items).map(([id, item]) => `- ${id}：${item.criteria || '（无验收标准）'}（状态：${item.status || 'pending'}）`).join('\n')
    : '（无验收标准）';
  const deterministicText = deterministic && Array.isArray(deterministic.checks)
    ? deterministic.checks.map((item) => `- [${item.level}] ${item.reqId || 'package'} ${item.message}`).join('\n') || '（无）'
    : '（未运行）';
  const system = [
    '你是 AISEP 的需求质量评审员，不是需求撰写者。',
    '只评审、标注问题、提出澄清问题；不要改写需求，不要输出 Markdown 代码块以外的内容。',
    '只输出一个 JSON 对象，字段：',
    '{ "gate": "pass|warn|fail", "summary": "一句话结论", "issues": [ { "reqId": "REQ-001 或 null", "level": "warn|fail", "type": "ambiguity|incomplete|contradiction|untestable|permission|scope|other", "message": "问题", "evidence": "必须引用原文片段", "suggestion": "怎么改/怎么问", "confidence": 0.0-1.0 } ], "questions": ["最多 5 个澄清问题"] }',
    '规则：',
    '- 评审范围仅限 requirements.md 已声明的目标、范围、角色、流程、数据与验收标准。',
    '- 不得引入需求未声明的新功能、新安全/性能/可访问性/持久化要求；除非它与已声明内容直接矛盾。',
    '- 只有会导致实现分歧或验收无法判定的问题才报 issue；不要因为“还能补充更多细节”而报 warning。',
    '- 每条 issue 的 evidence 必须逐字引用 requirements.md / REQ / 角色 / 验收标准中的原文；没有原文证据就不要报。',
    '- 需求之间矛盾、角色权限与流程冲突、验收标准不可测试、已声明范围/异常缺失，都算问题。',
    '- 需求明确声明“不做/不需要”的内容，不要当作缺失项。',
    '- 不确定的写进 questions，不要编造结论；questions 不计入 gate 的 issue。',
    '- 没有 issue 时 gate=pass；只有 warning 时 gate=warn；存在必须修复的问题时 gate=fail。',
  ].join('\n');
  const user = [
    `项目：${project.title || '未命名项目'}`,
    '',
    '## REQ 条目',
    reqLines || '（无 REQ）',
    '',
    '## 角色与权限',
    roles,
    '',
    '## 验收标准',
    acceptance,
    '',
    '## 确定性预检（仅供参考，可以纠正/补充）',
    deterministicText,
    '',
    '## requirements.md 全文',
    String(markdown || '').slice(0, 12000) || '（空）',
    '',
    '请输出评审 JSON。',
  ].join('\n');
  return { system, user, promptHash: sha256(`${system}\n${user}`) };
}
