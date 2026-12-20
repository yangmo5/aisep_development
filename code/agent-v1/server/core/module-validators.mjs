// server/core/module-validators.mjs：每个最小模块的确定性验证器。
// 纯函数：输入当前项目上下文，输出按 stage key 分组的 check。
// 目标：不只验“最终产物”，而是在每个模块边界验输入/输出/不变量。

import { validateRequirementIR } from './requirement-ir.mjs';

const PROJECT_ID_RE = /^p_\d{8}_[a-f0-9]{6}$/;
const BUILD_HASH_RE = /^[a-f0-9]{64}$/;

function check(id, level, message, evidence = '', suggestion = '') {
  return { id, level, message, evidence: String(evidence || ''), suggestion: String(suggestion || '') };
}

function info(id, message, evidence = '') {
  return check(id, 'info', message, evidence);
}

function warn(id, message, evidence = '', suggestion = '') {
  return check(id, 'warn', message, evidence, suggestion);
}

function fail(id, message, evidence = '', suggestion = '') {
  return check(id, 'fail', message, evidence, suggestion);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

/**
 * @param {object} context
 * @param {object} context.project
 * @param {object|null} context.ir
 * @param {object|null} context.review
 * @param {boolean} context.reviewStale
 * @param {object|null} context.compile
 * @param {object|null} context.runtime
 * @param {object|null} context.release
 * @param {object|null} context.workingInputs
 * @param {Array} context.feedback
 * @returns {Record<string, Array>}
 */
export function validateModules(context = {}) {
  const project = context.project || {};
  const projectId = typeof project.id === 'string' ? project.id : '';
  const review = context.review || null;
  const compile = context.compile || null;
  const runtime = context.runtime || null;
  const release = context.release || null;
  const inputs = context.workingInputs || null;
  const feedback = asArray(context.feedback);
  const result = {};

  // M1 Intake / Session
  const m1 = [];
  if (!PROJECT_ID_RE.test(projectId)) m1.push(fail('m1-project-id', '项目 ID 不符合 p_YYYYMMDD_xxxxxx。', projectId));
  if (!String(project.title || '').trim()) m1.push(fail('m1-project-title', '项目缺少标题。'));
  if (!String(project.previewRevision || '').trim()) m1.push(info('m1-no-preview', '项目还没有 previewRevision。'));
  if (project.activeRunId) m1.push(warn('m1-active-run', '项目仍有 activeRunId，快照可能不完整。', project.activeRunId));
  if (!m1.some((item) => item.level !== 'info')) m1.push(info('m1-ok', '项目/会话元数据有效。'));
  result.intake = m1;

  // M2 Clarifier
  const m2 = [];
  const clarification = project.clarification && typeof project.clarification === 'object' ? project.clarification : {};
  const asked = Number(clarification.asked || 0);
  const max = Number(clarification.max || 5);
  if (!Number.isInteger(asked) || asked < 0) m2.push(fail('m2-asked', '澄清问题计数非法。', String(clarification.asked)));
  if (!Number.isInteger(max) || max < 1 || max > 5) m2.push(fail('m2-max', '澄清问题预算必须是 1–5。', String(clarification.max)));
  if (asked > max) m2.push(fail('m2-budget', '澄清问题数超过预算。', `${asked}/${max}`));
  if (clarification.pendingQuestionId) m2.push(warn('m2-pending', '存在未回答的澄清问题。', clarification.pendingQuestionId));
  if (!m2.some((item) => item.level !== 'info')) m2.push(info('m2-ok', '澄清状态有效。', `asked=${asked}/${max}`));
  result.clarify = m2;

  // M3 Requirements / IR
  const m3 = [];
  if (context.ir) {
    const validation = validateRequirementIR(context.ir);
    for (const issue of validation.issues) {
      m3.push(check(`m3-${issue.id}`, issue.level, issue.message, issue.evidence, issue.suggestion));
    }
    if (!validation.issues.length) {
      m3.push(info('m3-ir-ok', 'Requirement IR 校验通过。', JSON.stringify(validation.summary)));
    }
  } else {
    const requirements = asArray(context.requirements);
    if (!requirements.length) m3.push(fail('m3-empty', '没有需求条目。'));
    else m3.push(info('m3-no-ir', '需求没有 Requirement IR，只验证了 Markdown 结构。', '', '将需求转为 requirement-ir.json。'));
  }
  result.requirements = m3;

  // M4 Gate
  const m4 = [];
  if (!review) {
    m4.push(info('m4-not-run', '尚未运行需求门禁。'));
  } else {
    if (!['pass', 'warn', 'fail'].includes(review.gate)) m4.push(fail('m4-gate', '门禁结果缺少合法 gate。', String(review.gate)));
    if (!review.inputsHash) m4.push(warn('m4-hash', '门禁结果缺少 inputsHash，无法判断 stale。'));
    const checks = asArray(review.checks);
    const actualFails = checks.filter((item) => item.level === 'fail').length;
    const actualWarns = checks.filter((item) => item.level === 'warn').length;
    if (review.summary && review.summary.failCount !== undefined && Number(review.summary.failCount) !== actualFails) {
      m4.push(fail('m4-summary-fail', '门禁 summary.failCount 与实际 checks 不一致。', `${review.summary.failCount} vs ${actualFails}`));
    }
    if (review.summary && review.summary.warnCount !== undefined && Number(review.summary.warnCount) !== actualWarns) {
      m4.push(fail('m4-summary-warn', '门禁 summary.warnCount 与实际 checks 不一致。', `${review.summary.warnCount} vs ${actualWarns}`));
    }
    if (review.gate === 'pass' && (actualFails > 0 || actualWarns > 0)) {
      m4.push(fail('m4-pass-with-issues', '门禁标记 pass 但仍有 fail/warn check。', `fail=${actualFails} warn=${actualWarns}`));
    }
    if (context.reviewStale) m4.push(warn('m4-stale', '门禁结果已过期。'));
    if (!m4.some((item) => item.level === 'fail' || item.level === 'warn')) m4.push(info('m4-ok', '门禁结果结构一致。'));
  }
  result.gate = m4;

  // M5 Prototype
  const m5 = [];
  if (!inputs) {
    m5.push(warn('m5-no-inputs', '没有读取到原型工作稿。'));
  } else {
    if (!String(inputs.specText || '').trim()) m5.push(fail('m5-spec', '缺少 prototype/spec.ril。'));
    if (inputs.specError) m5.push(fail('m5-spec-error', 'spec 读取失败。', inputs.specError));
    if (inputs.dataError) m5.push(fail('m5-data-error', 'data.json 读取失败。', inputs.dataError));
    if (!Array.isArray(inputs.modules)) m5.push(fail('m5-modules', '模块列表不是数组。'));
    if (!m5.some((item) => item.level !== 'info')) m5.push(info('m5-ok', '原型工作稿存在且可读。'));
  }
  result.prototype = m5;

  // M6 Compile
  const m6 = [];
  if (!compile) {
    m6.push(info('m6-not-run', '尚未编译。'));
  } else {
    if (typeof compile.ok !== 'boolean') m6.push(fail('m6-ok', '编译结果缺少 ok 布尔值。'));
    if (!Array.isArray(compile.diagnostics)) m6.push(fail('m6-diagnostics', '编译结果 diagnostics 不是数组。'));
    if (compile.ok && !BUILD_HASH_RE.test(String(compile.buildHash || ''))) m6.push(fail('m6-build-hash', '编译成功但 buildHash 不是 64 位 hex。', String(compile.buildHash)));
    if (!m6.some((item) => item.level !== 'info')) m6.push(info('m6-ok', '编译结果结构有效。', compile.buildHash || ''));
  }
  result.compile = m6;

  // M7 Runtime / UseCase
  const m7 = [];
  if (!runtime) {
    m7.push(info('m7-not-run', '尚未运行浏览器验收。'));
  } else {
    if (runtime.schema !== 'aisep-runtime-verification/1') m7.push(fail('m7-schema', '运行时报告 schema 非法。', String(runtime.schema)));
    if (runtime.revision && project.previewRevision && runtime.revision !== project.previewRevision) {
      m7.push(fail('m7-revision', '运行时报告 revision 与项目 previewRevision 不一致。', `${runtime.revision} vs ${project.previewRevision}`));
    }
    const checks = asArray(runtime.checks);
    if (runtime.ok === true && checks.some((item) => item.level === 'fail')) {
      m7.push(fail('m7-ok-conflict', '运行时报告 ok=true 但 checks 有 fail。'));
    }
    if (asArray(runtime.usecases).some((item) => item.ok !== true)) {
      m7.push(fail('m7-usecase', '运行时报告存在失败用例。'));
    }
    if (!m7.some((item) => item.level !== 'info')) m7.push(info('m7-ok', '运行时报告结构一致。', runtime.revision || ''));
  }
  result.verification = m7;

  // M8 Release
  const m8 = [];
  if (!release) {
    m8.push(info('m8-not-recorded', '没有 release.json。'));
  } else {
    if (release.schema !== 'aisep-release/1') m8.push(fail('m8-schema', 'release.json schema 非法。', String(release.schema)));
    if (project.previewRevision && release.revision !== project.previewRevision) {
      m8.push(fail('m8-revision', 'release.revision 与 previewRevision 不一致。', `${release.revision} vs ${project.previewRevision}`));
    }
    if (release.verified === true && release.status !== 'verified') m8.push(fail('m8-status', 'release verified=true 但 status 不是 verified。'));
    if (release.verified === true) {
      if (!review || review.gate !== 'pass' || context.reviewStale) m8.push(fail('m8-gate', 'release verified 但门禁不是 pass/当前。'));
      if (!runtime || runtime.ok !== true) m8.push(fail('m8-runtime', 'release verified 但运行时验收未通过。'));
    }
    if (!m8.some((item) => item.level !== 'info')) m8.push(info('m8-ok', '发布记录一致。', release.revision || ''));
  }
  result.release = m8;

  // M9 Feedback / Change
  const m9 = [];
  if (feedback.length === 0) {
    m9.push(info('m9-none', '还没有可验证的反馈事件。'));
  } else {
    for (const [index, item] of feedback.entries()) {
      const text = String(item && (item.text || item.content) || '').trim();
      const attachments = asArray(item && item.attachments);
      if (!text && attachments.length === 0) m9.push(fail(`m9-empty-${index + 1}`, '反馈既没有文本也没有附件。'));
      if (text.length > 20000) m9.push(warn(`m9-long-${index + 1}`, '反馈文本超过 20000 字符。', String(text.length)));
    }
    if (!m9.some((item) => item.level !== 'info')) m9.push(info('m9-ok', `反馈输入有效（${feedback.length} 条）。`));
  }
  result.feedback = m9;

  return result;
}

export function mergeModuleChecks(stage, checks) {
  if (!Array.isArray(checks) || checks.length === 0) return stage;
  const next = { ...stage, checks: [...(stage.checks || []), ...checks] };
  if (checks.some((item) => item.level === 'fail')) next.status = 'fail';
  else if (stage.status === 'pass' && checks.some((item) => item.level === 'warn')) next.status = 'warn';
  return next;
}
