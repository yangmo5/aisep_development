// server/engine2/plan.mjs：实现前计划（PLAN.md）与独立计划评审产物。
//
// T14：显式 `rdl` 项目模式下，计划必须由已验证开发包的只读消费者投影确定性派生，
// 并携带当前开发输入的绑定注释；legacy 项目代码路径与语义保持不变。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {readAdoptedSpaceDevelopmentSource} from '../requirements/space/development-handoff.mjs';

import {
  DEVELOPMENT_INPUT_RELATIVE_PATH,
  LEGACY_PROJECT_MODE,
  RDL_PROJECT_MODE,
  isRdlProject,
  projectModeOf,
  readDevelopmentInput,
  renderRdlPlanMarkdown,
  validateDevelopmentInput,
  validateRdlPlanMarkdown,
} from './requirements-package-adapter.mjs';

export const PLAN_SCHEMA = 'aisep-plan/1';
export const PLAN_REVIEW_SCHEMA = 'aisep-plan-review/1';
export { renderRdlPlanMarkdown };

/** 读项目元数据（project.json）；失败返回 null（legacy 兼容：读不到按旧路径处理）。 */
function readProjectMeta(projectDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** rdl 计划门禁上下文：模式、开发输入文件、包身份。纯读，不改文件。 */
export function rdlPlanContext(projectDir, projectMeta = null) {
  const meta = projectMeta ?? readProjectMeta(projectDir);
  const mode = projectModeOf(meta);
  if (mode.mode !== RDL_PROJECT_MODE) {
    return { mode: LEGACY_PROJECT_MODE, required: false, valid: true, marker: mode.marker, developmentInput: null, record: null, issues: [] };
  }
  const record = readDevelopmentInput(projectDir);
  const issues = [];
  if (!record.input) {
    issues.push({ code: record.error || 'DEVELOPMENT_INPUT_MISSING', message: `The rdl project is missing ${DEVELOPMENT_INPUT_RELATIVE_PATH}; first consume the current verified package to generate development input` });
    return { mode: RDL_PROJECT_MODE, required: true, valid: false, marker: mode.marker, developmentInput: null, record, issues };
  }
  const validation = validateDevelopmentInput(record.input);
  if (!validation.valid) issues.push(...validation.issues);
  if (record.sha256 !== mode.marker.developmentInputHash) {
    issues.push({ code: 'DEVELOPMENT_INPUT_FILE_HASH_MISMATCH', message: "The development-input file bytes do not match the SHA-256 in the project rdl mode marker (the file was rewritten or the marker is stale)" });
  }
  if (record.input.packageIdentity?.specHash !== mode.marker.packageIdentity?.specHash) {
    issues.push({ code: 'DEVELOPMENT_INPUT_PACKAGE_STALE', message: "The development-input package identity does not match the project rdl mode marker (stale development input)" });
  }
  if (mode.marker.packageIdentity?.source === 'confirmed-space-release') {
    try {
      const source = readAdoptedSpaceDevelopmentSource(projectDir, mode.marker.packageIdentity);
      if (source.developmentInput.inputHash !== record.input.inputHash) {
        issues.push({code:'DEVELOPMENT_INPUT_RELEASE_MISMATCH', message:"The development input differs from the content derived from the confirmed requirements release"});
      }
    } catch (error) {
      issues.push({code:error.code ?? 'REQUIREMENTS_RELEASE_INVALID', message:error.message});
    }
  }
  return { mode: RDL_PROJECT_MODE, required: true, valid: issues.length === 0, marker: mode.marker, developmentInput: record.input, record, issues };
}

/** 从当前开发输入生成确定性 PLAN.md 文本；没有 rdl 模式或没有输入时抛错（不猜业务答案）。 */
export function buildRdlPlanMarkdown(projectDir, projectMeta = null) {
  const context = rdlPlanContext(projectDir, projectMeta);
  if (context.mode !== RDL_PROJECT_MODE) throw new Error("The current project is not in rdl mode: use the legacy write_plan(content) path");
  if (!context.valid) throw new Error(`The development input or adopted specification is no longer valid: ${context.issues.map(issue => issue.code).join(',')}`);
  if (!context.developmentInput) throw new Error(`The current project has no development input (${DEVELOPMENT_INPUT_RELATIVE_PATH}): first consume the verified development package`);
  return renderRdlPlanMarkdown(context.developmentInput);
}


export function planHash(markdown) {
  return crypto.createHash('sha256').update(String(markdown || '')).digest('hex');
}

export function readPlan(projectDir) {
  try { return fs.readFileSync(path.join(projectDir, 'workspace', 'PLAN.md'), 'utf8'); } catch { return ''; }
}

export function writePlan(projectDir, content) {
  const file = path.join(projectDir, 'workspace', 'PLAN.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

export function readPlanReview(projectDir) {
  try {
    const review = JSON.parse(fs.readFileSync(path.join(projectDir, 'plan-review.json'), 'utf8'));
    return review && typeof review === 'object' ? review : null;
  } catch { return null; }
}

export function writePlanReview(projectDir, { markdown, clean, blocking, raw }) {
  const review = {
    schema: PLAN_REVIEW_SCHEMA,
    hash: planHash(markdown),
    clean: Boolean(clean),
    blocking: Array.isArray(blocking) ? blocking : [],
    raw: typeof raw === 'string' ? raw.slice(0, 8000) : '',
    at: new Date().toISOString(),
  };
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'plan-review.json'), JSON.stringify(review, null, 2), 'utf8');
  return review;
}

const REQUIRED_HEADINGS = ['目标', '验收', '范围', '步骤', '风险'];
const ENGLISH_HEADINGS = ['Goals', 'Acceptance', 'Scope', 'Steps', 'Risks'];

/** 计划完整性校验：返回缺失项。 */
export function validatePlanMarkdown(markdown) {
  const text = String(markdown || '');
  const issues = [];
  for (const [index, heading] of REQUIRED_HEADINGS.entries()) {
    const english = ENGLISH_HEADINGS[index];
    const re = new RegExp(`^#{1,6}\\s*[^\\n]*(?:${heading}|\\b${english}\\b)`, 'mi');
    if (!re.test(text)) issues.push(`PLAN.md is missing the "${english}" section`);
  }
  if (text.trim().length < 200) issues.push("PLAN.md is too short (<200 characters) to guide implementation");
  return issues;
}

/** 计划门禁：新项目必须 plan + clean review；rdl 项目必须由当前开发输入派生并绑定包身份。 */
export function verifyPlanGate({ projectDir, required = false, projectMeta = null } = {}) {
  const meta = projectMeta ?? readProjectMeta(projectDir);
  const mode = projectModeOf(meta);
  if (mode.mode === RDL_PROJECT_MODE) {
    const context = rdlPlanContext(projectDir, meta);
    if (!context.valid) {
      return {
        ok: false,
        level: 'fail',
        message: `The rdl project development input is not ready: ${context.issues.map((issue) => issue.message || issue.code).slice(0, 3).join("; ")}`,
        suggestion: "Consume the current verified development package (development input) before writing the plan; do not infer separate business answers from Markdown.",
      };
    }
    const markdown = readPlan(projectDir);
    if (!markdown.trim()) {
      return {
        ok: false,
        level: 'fail',
        message: "The rdl project PLAN.md must be generated from the current development input (write_plan fromDevelopmentInput=true).",
        suggestion: "Call write_plan({fromDevelopmentInput:true}) to generate a deterministic plan bound to the current package, then implement it.",
      };
    }
    const issues = validateRdlPlanMarkdown(markdown, context.developmentInput);
    if (issues.length) {
      return {
        ok: false,
        level: 'fail',
        message: `The rdl plan is not bound to the current development package: ${issues.slice(0, 4).join("; ")}`,
        suggestion: "A specification-package or development-input change invalidates the old plan: regenerate it with write_plan({fromDevelopmentInput:true}); do not handwrite a separate business plan.",
      };
    }
    return {
      ok: true,
      level: 'info',
      message: `The plan is bound to the current verified development package (specHash=${String(context.developmentInput.packageIdentity.specHash).slice(0, 12)}..., inputHash=${String(context.developmentInput.inputHash).slice(0, 12)}...).`,
      suggestion: '',
    };
  }
  const markdown = readPlan(projectDir);
  if (!markdown.trim()) {
    return required
      ? { ok: false, level: 'fail', message: "New projects must write PLAN.md (the implementation plan) before delivery.", suggestion: "Call write_plan with Goals/Acceptance/Scope/Steps/Risks, then implement after review_plan passes." }
      : { ok: true, level: 'info', message: "PLAN.md is not used (legacy project compatibility).", suggestion: '' };
  }
  const issues = validatePlanMarkdown(markdown);
  if (issues.length) return { ok: false, level: 'fail', message: `PLAN.md is incomplete: ${issues.join("; ")}`, suggestion: "Complete the Goals/Acceptance/Scope/Steps/Risks sections." };
  const review = readPlanReview(projectDir);
  if (!review) {
    return required
      ? { ok: false, level: 'fail', message: "PLAN.md has not had an independent review (review_plan).", suggestion: "Call review_plan to complete the plan review." }
      : { ok: true, level: 'warn', message: "PLAN.md is missing an independent review.", suggestion: "Call review_plan." };
  }
  if (review.hash !== planHash(markdown)) {
    return { ok: false, level: 'fail', message: "PLAN.md changed after review; run review_plan again.", suggestion: "Run review_plan again after changing the plan." };
  }
  const p0 = (Array.isArray(review.blocking) ? review.blocking : []).filter((item) => item && String(item.severity || '').toUpperCase() === 'P0');
  if (p0.length) {
    return { ok: false, level: 'fail', message: `The plan review still has ${p0.length} P0 issues: ${p0.slice(0, 3).map((item) => item.issue).join("; ")}`, suggestion: "Apply the review fixes to the plan, then run review_plan again." };
  }
  return { ok: true, level: 'info', message: "The plan and independent review are ready.", suggestion: '' };
}
