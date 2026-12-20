// server/engine2/prompt.mjs：v2 系统提示装配（固定段 + 工具 guidance + 项目上下文 + 会话摘要）。
// 目标：把 23KB 的单块 prompt 拆成可维护的 sections，只注入当前可见工具的指导，总量约 8-10KB。
// 压缩能力（向后兼容）：
// - profile：`full`（旧行为：原 prompts/v2/*.md 五段全量）与 `concise`（默认：prompts/v2/concise/*.md 精简段）；
//   可用 env `AISEP_PROMPT_PROFILE=full` 回退；也可显式传 profile。签名/导出保持 loop.mjs 现有调用可用。
// - 阶段路由：按项目状态（clarify / implement / verify）只注入必要 sections；full profile 始终注入全部五段。
// - 动态项目上下文放在 system 末尾单个 segment，静态 sections + 工具 guidance 作为稳定前缀（利于缓存）。
// - `describePromptAssembly()` 纯函数返回装配统计（profile/sectionsUsed/chars/estimatedTokens/dynamicChars），
//   供 loop/UI/ledger 接线；不读写文件、不改入参。
import {installedPractices} from '../requirements/space/hci/installed-practices.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {readCurrentDevelopmentInput} from '../core/project-lifecycle.mjs';
import {nativeRuntimeDependencyGuidance} from './requirements-package-adapter.mjs';
import {effectInstructions} from './presentation-effects.mjs';

const SECTION_FILES = Object.freeze([
  ['identity', 'identity.md'],
  ['workflow', 'workflow.md'],
  ['workspace', 'workspace.md'],
  ['design', 'design.md'],
  ['delivery', 'delivery.md'],
]);

/** sections 固定顺序（full profile 与 UI/ledger 展示都以它为准）。 */
export const PROMPT_SECTION_ORDER = Object.freeze(SECTION_FILES.map(([key]) => key));

/** 支持的 prompt profile。 */
export const PROMPT_PROFILE_FULL = 'full';
export const PROMPT_PROFILE_CONCISE = 'concise';
export const PROMPT_PROFILES = Object.freeze([PROMPT_PROFILE_FULL, PROMPT_PROFILE_CONCISE]);

/** 默认 profile：concise（与 SPEC §3.2 P1「阶段化 prompt/tool 路由」一致；full 可用 env 回退）。 */
export const DEFAULT_PROMPT_PROFILE = PROMPT_PROFILE_CONCISE;

/** 支持的项目阶段。 */
export const PROMPT_PHASES = Object.freeze(['clarify', 'implement', 'verify']);

/**
 * 阶段 → 必要 sections 路由表（concise profile）。
 * - clarify（空工作区/无需求）：首版一次 run 覆盖澄清→IR→计划→实现→发布→验收，五段都必要。
 * - implement（已有需求/工作区文件，尚未发布）：需求管道仍在进行，五段都必要。
 * - verify（已有发布 revision：草稿或已 verified）：需求管道已完成，去掉 workflow，只留身份/文件/视觉/交付。
 * full profile 不走路由（保持旧行为：五段全量）。
 */
const PHASE_SECTIONS = Object.freeze({
  clarify: Object.freeze(['identity', 'workflow', 'workspace', 'design', 'delivery']),
  implement: Object.freeze(['identity', 'workflow', 'workspace', 'design', 'delivery']),
  verify: Object.freeze(['identity', 'workspace', 'design', 'delivery']),
});

/**
 * token 估算口径：按 SPEC.md 实测标定（prompts/v2 五段 16,509 字符≈7,580 tokens）。
 * 只用于装配统计/告警，不是计费口径。
 */
export const CHARS_PER_TOKEN = 2.18;

export function estimatePromptTokens(chars) {
  const value = Number(chars);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value / CHARS_PER_TOKEN);
}

/** 每个工具 1-3 行行为契约；只在工具对模型可见时注入。 */
export const TOOL_GUIDANCE = Object.freeze({
  read_requirements_model: "Use this DSL first for general requirements: read summary, then page through collection/source/object for exact originals, models, and open questions. Summary omissions do not remove source constraints. Valid models do not prove understanding; limited simulation does not establish production acceptance.",
  patch_requirements_model: "Define project roles/entities/actions/constraints/acceptance in the general requirements DSL; sales/inventory binding is optional. Patches return summaries; read exact objects as needed. The model interprets language; code validates types/references. Raise sourced blocking questions for ambiguity, revise with answer sourceId, then await user coverage review/approval. Never approve for users or invent sources. Page through the manual with read_requirements_model view=language.",
  // T14 rdl 模式专属工具（仅在显式 rdl 项目模式且能力可用时注入；legacy 项目提示不变）。
  consume_requirements_package: "For rdl projects: the server verifies trusted current identity and complete readiness of the approved package, then consumes it read-only to generate development input (tasks, bindings, acceptance, quality contract, gaps). Do not manually generate, modify, or copy development input. If package identity is not current or ready, report gaps and stop implementation/delivery claims.",
  read_rdl_development_input: "For rdl projects: read development input as a read-only derivation, not editable authority. Verified package inputs/expectations govern plans and hard checks, including query roles/visibility/projections and scenario expectations. Report unexposed projection content as gaps; never invent it or copy actual results into implementation.",
  read_rdl_task_plan: "Read source-bound planning data with {view:'summary'}, then bounded {view:'page',offset:0,limit:4000} fragments as needed. Follow nextOffset=null and concatenate json exactly. This read never schedules execution or declares completion; the owning run and verified checks determine execution state.",
  read_rdl_task: "Read {taskId,includeDependencies:true} to inspect exact prerequisites, source object IDs and artifact contracts. Then read_rdl_package_semantics with {kind:'action',id}, {kind:'query',id} and {kind:'entity',id} for the referenced definitions; follow each needed page until nextOffset=null. Only the shared assembly task owns the generated service file. Task selection grants no execution authority and pending planning data proves no completion.",
  run_rdl_hard_checks: "For rdl projects: execute generated command/query entry points and compare full state/notifications/query rows/projections field by field with independently validated package expectations. Fix failures in the application; rerunning the DSL simulator, changing data-req tags, or hand-writing evidence cannot replace verification.",
  read_file: "Verify paths; read large files with offset/limit. Read before editing.",
  write_file: "Overwrite the full file. Start pages at index.html; no external resources.",
  edit_file: "Local edit: oldText must match verbatim. Verify with read_file first.",
  list_files: "Inspect the current workspace. Follow the applicable requirements and plan gates before implementation.",
  run_command: "Run in fixed workspace cwd without network dependencies. Check [exit code]; investigate every failure.",
  browser_open: "Open the project live preview; return title and URL.",
  browser_screenshot: "Inspect returned screenshot images for hierarchy, whitespace, truncation, and overflow at 1440×900 and 1280×800.",
  browser_set_viewport: "Check the desktop browser at 1440×900 and 1280×800 for overflow and clipping.",
  browser_click: "Click CSS selectors or [data-guide=\"name\"]; screenshot to confirm state changes.",
  browser_fill: "Fill inputs and trigger input/change; verify forms/validation.",
  browser_eval: "Evaluate page state/counts/copy, primarily read-only.",
  browser_console: "Drain console errors/page exceptions; both must be empty before publishing.",
  publish_preview: "Snapshot and run hard checks. Apply fixHint, then republish; never bypass.",
  present: "Declare delivery files and a one-sentence delivery-card description.",
  todo_write: "Replace the full round plan, making it visible/replayable.",
  ask_user: "Check existing answers first. Ask only about an unresolved business decision or required approval, one at a time, at most 5. For an open interaction DSL question, include interaction:{nodeId,questionId,expectedRevision}; the server derives the original question and 0–4 options and records real answers into the DSL without requiring a duplicate requirements-page answer. Free text remains pending interpretation. Ordinary questions have 2–4 options.",
  write_requirements: "Maintain requirements.md with a verbatim-user-text section. Give each REQ a source reference or derived/pending-confirmation marker, plus an acceptance line specifying reset/preconditions, action, and expected result. Use the structured IR tool to render recognized Markdown grammar.",
  write_requirements_ir: "Requirements analysis must first write structured IR: sourceRounds records original user text with numbered points, and each REQ supplies sourceRefs/rules/acceptance. The tool validates and renders requirements.md deterministically. Do not bypass IR and hand-edit requirements.md; the requirement-ir hard check will fail.",
  read_requirement_interaction: "Read interactive requirements first: {interaction,previews,rebase}. If initialized=true, explore node questions, temporary assumptions, and readiness. Handoff uses requirementsAssessment; node requirementsWorkflow needs independent acceptance, coverage, human approval, and current results. The model cannot approve/run acceptance/decide feedback/release-development. Open questions permit early controlled prototypes. If sourceCurrent=false, users review/apply source differences; recover missing old bytes via rebase.blockedReason. Answers use user entry points or ask_user. Users choose sales-inventory and confirm its profile. Acceptance/inventory actions are synthetic runtime facts, separate from policy; models cannot bind-sales-inventory or sales-command.",
  patch_requirement_interaction: "Use initialize / bind-quotation / propose / add-example / add-question / export / propose-interpretation with the latest interaction.revision. propose interprets real feedback. propose-interpretation references the latest free-text answer sourceId and questionId of the current open question, supplies 1–4 exact {id,label} options and a reason, then awaits user confirmation. Preserve exact existing option IDs and labels. Do not answer, confirm interpretations, fabricate feedback, apply proposals, or run the prototype. export retains template locks and unresolved obligations; it does not overwrite/freeze the primary IR or adopt policy.",
  freeze_requirements_ir: "Freeze IR after user confirmation and record its hash. Later changes produce a warning and require user confirmation before refreezing.",
  declare_modules: "After requirements are written, declare functional modules, each binding REQs, workspace files, data entities, and dependsOn dependencies. Users may lock modules; changes to locked modules block delivery. For coordinated changes, first ask_user and have the user unlock them.",
  record_acceptance: "Record independent atomic acceptance for every REQ: reset/return to the initial state, perform the actual walkthrough, and record startState/steps(at least 2)/expected/observed/assertions[{expected,actual,pass}]/artifacts. Delivery confirmation requires a pass record for every REQ with every assertion passing.",
  write_domain_candidate: "New DSL side path: submit Domain/Acceptance/DesignBinding/Bundle as content. Save originals before compilation, including invalid candidates. Deterministic errors stay blocked. Saving/freezing is not independent adoption; clean model review cannot override hard diagnostics. No legacy IR normalizer.",
  project_requirement_domain: "After IR freezing, the system deterministically projects a DSL shadow candidate with zero model calls. Only frozen IR is accepted; do not handwrite the complete Domain IR. Return candidate revision, readiness/coverage, and explicit gaps. Projection does not imply adoption/execution; gaps do not count as pass. Reproject after IR changes.",
  patch_domain_candidate: "Quotation patches require candidateRevision + baseCandidateHash; at most 32 closed ops: addRule / setRuleCondition / bindAcceptanceGap / mountBusinessGuard / setAcceptanceAssertions / addAcceptanceScenario / recordFixtureFeedback. Registered customer-acceptance slots alone support accepted-only / accepted-or-pending. recordFixtureFeedback is synthetic non-user data; never fake user feedback. Never directly alter sources/decisions/bundle/scope/observers/effects/pins; closed ops control source appends/resealing. Protect role/ownership/read/effect, use closed DSL rule operators, and keep uncertain meanings as gaps. Each patch saves a shadow candidate without adoption/acceptance. initProjection fixture projections may save, then independently review/adopt/compile; assembly grants no execution authority.",
  save_image_asset: "Save an uploaded screenshot as a local asset under workspace/assets for offline use.",
  read_image_asset: "Read image information under workspace/assets.",
});

// Confirmed releases already own requirements authority. Keep their generation
// route independent from the legacy clarification / frozen-IR prototype route.
const CONFIRMED_RDL_SECTIONS = Object.freeze({
  identity: '# AISEP implementation agent\nImplement the current confirmed and explicitly adopted requirements release. Use the user’s language for conversation. Use English for code, identifiers, documentation and generated artifacts. Preserve original user evidence verbatim. The adopted source is authoritative; passing validation or finite scenarios does not prove production acceptance.',
  workflow: '# Generation workflow\n1. Read the current development-input summary, then bounded pages for packageIdentity, tasks, contractBindings, acceptanceBindings and qualityContracts. Read versioned package semantics for the exact operations, roles, visibility, projection, expressions and scenarios you implement.\n2. Call write_plan({fromDevelopmentInput:true}) for the input-bound implementation plan. The requirements are already confirmed; implement their contract bindings without starting another requirements discussion.\n3. Implement real command/query entry points at the prescribed workspace paths before connecting the Web UI. Cover allowed, denied, boundary and unknown outcomes according to the source. Do not embed scenario answers or import an undeclared DSL interpreter. Follow the exact selected runtime dependency guidance in the current adopted source context.\n4. Write the generated contract with exact packageIdentity, binding IDs, implemented file hashes and honest unimplemented gaps. Execute run_rdl_hard_checks; fix implementation failures and rerun.\n5. Test the actual Web interactions and browser usability, publish the current files, recheck changed artifacts and present only evidence-bound delivery. Semantic changes require the explicit requirements review and adoption flow.',
  workspace: '# Workspace contract\nInspect existing files before editing. Keep generated implementation and tests in the workspace; development/development-input.json is a read-only derived input outside it. Emit rdl/generated/generated-contract.json with schema aisep-rdl-generated-contract/1, packageIdentity, bindings, files [{path,sha256,bytes}] and unimplemented. Copy exact entry-point, argument and binding contracts from contractBindings; do not guess file paths or protocol fields. Hash the final bytes of every declared implementation file. Never fabricate checker output, confirmations or evidence.',
  design: '# Web experience\nBuild an English enterprise Web application around the implemented behavior. Target a desktop browser with mouse and keyboard. AISEP branding belongs only to the generation workbench. Business prototypes and delivered applications must use the adopted business application\'s identity in visible headers, browser titles, favicons and accessible names. Do not add AISEP logos, generator navigation or "Powered by AISEP" attribution inside the business application. Design the shell for its actual business and users. Keep hierarchy, typography, spacing and controls consistent with the project design contract. Include meaningful loading, empty, error, disabled and review-pending states. Verify keyboard access, names, contrast, console errors and overflow at the required browser sizes. Preserve every human review requirement and every unknown outcome; a generated agent judgment never supplies a human approval.',
  delivery: '# Delivery contract\nThe current adopted release replaces legacy IR, Markdown REQ acceptance and prototype-review prerequisites. Real RDL generated-contract/scenario checks, current source and manifest identities, the input-bound plan, browser checks and explicit delivery remain required. Legacy review tools cannot approve the adopted release or certify this implementation. Keep unsupported capabilities as explicit gaps. Publish current artifacts and inspect all failures before present; never claim deployment, external acceptance or device review that did not occur.',
});

const CONFIRMED_RDL_TOOL_GUIDANCE = Object.freeze({
  consume_requirements_package: 'Reconsume only the exact human-adopted current release. Do not select or fabricate another authority; a stale source blocks generation until the explicit requirements confirmation/adoption flow completes.',
  read_rdl_development_input: "Start with read_rdl_development_input({view:'summary'}). Read only needed bounded pages with {view:'page',section:'packageIdentity'|'tasks'|'contractBindings'|'acceptanceBindings'|'qualityContracts',offset:0,limit:4000}; continue from the returned offset until the needed section is complete. The input is read-only; do not request or paste the entire authority/sourceMappings payload by default.",
  read_rdl_task_plan: "Read the exact adopted DSL task index with {view:'summary'}, then bounded {view:'page',offset:0,limit:4000} fragments when needed. Concatenate json until nextOffset=null and preserve source identity and planHash. Source-bound planning data never schedules execution or declares completion; execution stays with the owning run and source-bound check services.",
  read_rdl_task: "Read {taskId,includeDependencies:true} for exact predecessors, successors, source objects and artifact contracts. Use read_rdl_package_semantics with {kind:'action',id}, {kind:'query',id}, {kind:'entity',id} and referenced role/scenario pages before implementation; concatenate needed pages until nextOffset=null. The graph is navigation, not the complete business semantics. Only the shared assembly task owns the generated service file. A read or task selection grants no scheduling authority and proves no completion; implement within the current run and verify through the existing hard checks.",
  read_rdl_package_semantics: 'Read versioned semantic pages for exact command/query definitions, inputs, role guards, visibility, projections, state changes, expressions and acceptance expectations. Summaries are navigation only; an omitted detail is not permission to invent behavior. Continue needed pages until complete.',
  write_plan: 'Use write_plan({fromDevelopmentInput:true}) to derive the deterministic plan bound to the current input. Do not write a separate legacy requirements plan.',
  run_rdl_hard_checks: 'Actually execute the declared generated command/query entry points and compare their full results against independently reverified source scenarios. Inspect every failed check and fix implementation. Do not replace generated-artifact execution with data-req tags, fixture answers, standalone source replay or handwritten evidence. Reuse of an exact selected native-runtime dependency remains subject to the adopted dependency guidance.',
  read_file: 'Read workspace files before editing with {path}; this tool returns the whole file and has no offset/limit arguments. For large files, use run_command to inspect a bounded line range or relevant source fragment.',
  write_file: 'Write a complete workspace file. Implement prescribed contract entry points and then the Web UI. Use local assets and hash final declared file bytes.',
  write_files: 'Write related workspace files with their exact paths and full content. Keep generated-contract file hashes synchronized with final implementation bytes.',
  edit_file: 'Apply an exact oldText replacement after reading the current file; inspect failures before retrying.',
  edit_files: 'Apply exact, bounded file edits after reading current content; update declared file evidence after implementation changes.',
  list_files: 'Inspect existing workspace files and map them to the prescribed contract bindings before implementation.',
  run_command: 'Execute offline commands in the workspace. Check the exit code, stdout and stderr; investigate failures rather than claiming success.',
  browser_open: 'Open the current project preview and inspect its actual loaded state.',
  browser_screenshot: 'Inspect actual screenshots for hierarchy, clipping, overflow and state feedback at the required sizes (1440×900 and 1280×800).',
  browser_set_viewport: 'Set the viewport and verify usable layouts without horizontal overflow.',
  browser_click: 'Click real controls and verify the resulting behavior and review state.',
  browser_fill: 'Fill actual inputs and verify validation and persisted state through the application.',
  browser_eval: 'Read actual page state and assertions; do not inject success state as evidence.',
  browser_console: 'Inspect actual console errors and page exceptions and resolve failures before publication.',
  browser_batch: 'Run real browser interactions and assertions in order; record actual results and preserve failures.',
  publish_preview: 'Snapshot the implemented workspace and run the general browser and source-bound RDL gates. Fix reported failures; do not switch to a weaker delivery mode.',
  present: 'Present the current published implementation with evidence bound to the same adopted source, manifest and artifact revision. Keep missing capabilities and human review pending when applicable.',
  todo_write: 'Track implementation steps and actual status without manufacturing completion.',
  ask_user: 'Ask only about a genuine blocker or requested semantic change. Route requirements changes to the explicit review/adoption flow; do not reopen settled requirements for legacy document generation.',
  save_image_asset: 'Save uploaded images as local workspace assets while preserving their original evidence identity.',
  read_image_asset: 'Inspect the exact local asset and its metadata before referring to its contents.',
  write_requirements: 'The adopted source already owns requirements; do not create a competing Markdown authority to satisfy legacy gates.',
  write_requirements_ir: 'Do not manufacture a legacy IR for an already confirmed release. Semantic changes require the explicit requirements review/adoption flow.',
  freeze_requirements_ir: 'Do not manufacture a legacy IR freeze as approval of the adopted source or generated implementation.',
  record_acceptance: 'Legacy REQ records do not replace actual source-bound RDL checks or human review. Do not fabricate such records to satisfy legacy prerequisites.',
  record_acceptance_batch: 'Legacy REQ records do not certify adopted-source implementation. Use real RDL execution and actual browser evidence, preserving human review requirements.',
  review_prototype: 'Legacy prototype review is not a prerequisite for this confirmed-source route. Actual browser usability and accessibility checks still apply.',
  review_requirements: 'Requirements approval belongs to the explicit adopted-release workflow; legacy reviews cannot substitute for it.',
  review_plan: 'The current deterministic RDL input-bound plan owns this route; legacy plan reviews cannot replace input identity verification.',
});

function confirmedRdlPromptState(input) {
  if (input.project?.rdlMode?.packageIdentity?.source !== 'confirmed-space-release') return null;
  if (typeof input.projectDir !== 'string' || !input.projectDir.trim()) {
    return {blocked: 'DEVELOPMENT_PROJECT_DIRECTORY_MISSING'};
  }
  try {
    return {verified: readCurrentDevelopmentInput(input.projectDir, input.project)};
  } catch (error) {
    return {blocked: error?.code || 'DEVELOPMENT_SOURCE_UNVERIFIED'};
  }
}

function formatConfirmedRdlContext(input, state) {
  const project = asObject(input.project);
  if (!state.verified) {
    return ['# Generation blocked', `- Project: ${project.id || '(unknown)'}`,
      `- Source verification blocker: ${state.blocked}`,
      '- Do not implement, publish or claim delivery. The current adopted requirements source and exact persisted development input must first pass independent verification.',
      '- Report the blocker and use the explicit requirements confirmation/adoption flow when the source is missing or stale. Never create legacy IR or forged evidence to bypass it.'].join('\n');
  }
  const {record, source} = state.verified;
  const identity = record.input.packageIdentity;
  const extras = asObject(input.extras);
  const lines = ['# Current adopted requirements source', `- Project: ${project.id}`,
    `- Title: ${project.title || 'Untitled'}`, `- Package identity: ${JSON.stringify(identity)}`,
    `- Canonical inputHash: ${record.input.inputHash}`, `- Persisted development input SHA-256: ${record.sha256}`,
    `- Confirmed release hash: ${source.bundle.hash}`,
    `- Development input: ${record.relativePath} (read-only, bounded tool pages)`,
    `- Runtime implementation: ${nativeRuntimeDependencyGuidance(record.input)}`];
  lines.push(...effectInstructions(record.input.presentationEffects));
  const practices=installedPractices(input.projectDir,source.bundle.space,{projectId:project.id});
  const english=value=>Array.isArray(value)?value[1]:value;
  if(practices.length)lines.push('Engineering guidance from the original intake. The adopted contract and explicit user choices always win. Never add unconfirmed business rules.',
    ...practices.map(p=>`- ${p.id}@${p.version} · ${english(p.guidance)} ${english(p.exceptions)??''} Suggested check with illustrative values only: ${english(p.check)}`));
  const files = Array.isArray(extras.files) ? extras.files : [];
  lines.push(`- Workspace files (${files.length}): ${files.length ? files.slice(0, 40).map(item => item.path).join(', ') : '(empty; start from prescribed contract entry points)'}`);
  if (Array.isArray(extras.lastChecks?.checks)) {
    const failed = extras.lastChecks.checks.filter(check => check?.level === 'fail');
    lines.push(`- Last check failures: ${failed.length ? failed.slice(0, 8).map(check => check.id).join(', ') : '(none reported; current verification is still required)'}`);
  }
  if (extras.delivery?.revision) lines.push(`- Latest published revision: ${extras.delivery.revision} (${extras.delivery.status || 'draft'})`);
  if (extras.sessionSummary) lines.push('', '# Earlier session context (not requirements authority)', String(extras.sessionSummary).slice(0, 6000));
  return lines.join('\n');
}

function byteLength(text) {
  return Buffer.byteLength(String(text), 'utf8');
}

/** 把 profile 显式值 / env 归一为非空 profile；未知值回退默认（concise）。 */
export function resolvePromptProfile(explicit) {
  const raw = explicit === undefined || explicit === null ? process.env.AISEP_PROMPT_PROFILE : explicit;
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (normalized === PROMPT_PROFILE_FULL) return PROMPT_PROFILE_FULL;
  if (normalized === PROMPT_PROFILE_CONCISE) return PROMPT_PROFILE_CONCISE;
  return DEFAULT_PROMPT_PROFILE;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * sections 允许两种形式：已加载的对象，或惰性工厂函数（返回 sections 对象）。
 * 工厂形式让 loop/UI 可以先传 provider 再按需求值；也避免调用方漏写 IIFE 的 `()` 时静默注入空段。
 */
function resolveSectionsSource(value) {
  if (typeof value === 'function') {
    try {
      return asObject(value());
    } catch {
      return {};
    }
  }
  return asObject(value);
}

/**
 * 由项目状态判定阶段（纯函数）：
 * - verify：已有发布 revision（project.previewRevision / release.json.revision / runtime-verification.revision）；
 * - implement：已有 requirements.md 或工作区文件（需求管道/实现进行中）；
 * - clarify：空项目（首版从澄清开始）。
 * 显式传入合法 phase 时优先使用（供 loop/UI 指定 A/B 阶段）。
 */
export function resolvePromptPhase(input = {}) {
  const explicit = typeof input.phase === 'string' ? input.phase.trim().toLowerCase() : '';
  if (PROMPT_PHASES.includes(explicit)) return explicit;
  const project = asObject(input.project);
  const extras = asObject(input.extras);
  const delivery = asObject(extras.delivery);
  const lastChecks = asObject(extras.lastChecks);
  const published = Boolean(project.previewRevision)
    || Boolean(delivery.revision)
    || Boolean(lastChecks.revision);
  if (published) return 'verify';
  const files = Array.isArray(extras.files) ? extras.files : [];
  const requirementsText = typeof extras.requirementsText === 'string' ? extras.requirementsText.trim() : '';
  const hasWorkspace = files.length > 0
    || requirementsText.length > 0
    || Boolean(extras.moduleView)
    || Boolean(extras.scopeView);
  return hasWorkspace ? 'implement' : 'clarify';
}

function resolveSectionsUsed(profile, phase) {
  if (profile === PROMPT_PROFILE_FULL) return [...PROMPT_SECTION_ORDER];
  const route = PHASE_SECTIONS[phase] || PHASE_SECTIONS.clarify;
  return [...route];
}

function attachPromptMeta(sections, meta) {
  Object.defineProperty(sections, '__promptMeta', {
    value: Object.freeze(meta),
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return sections;
}

function loadSectionsFromDir(promptsDir) {
  const sections = {};
  for (const [key, file] of SECTION_FILES) {
    try {
      sections[key] = fs.readFileSync(path.join(promptsDir, file), 'utf8').trim();
    } catch {
      sections[key] = '';
    }
  }
  return sections;
}

/**
 * 读取 prompt sections（向后兼容：loop.mjs 仍以 loadPromptSections(promptsDir) 调用）。
 * @param {string} promptsDir prompts/v2 目录（默认 profile 的 full 文件所在目录）
 * @param {{profile?: string}|string} [options] 显式 profile（也可传字符串）；缺省用 env AISEP_PROMPT_PROFILE
 * @returns {object} {identity, workflow, workspace, design, delivery}；non-enumerable `__promptMeta` 记录 profile/来源
 */
export function loadPromptSections(promptsDir, options = {}) {
  const opts = typeof options === 'string' ? { profile: options } : asObject(options);
  const profile = resolvePromptProfile(opts.profile);
  if (profile === PROMPT_PROFILE_FULL) {
    return attachPromptMeta(loadSectionsFromDir(promptsDir), {
      profile: PROMPT_PROFILE_FULL,
      dir: promptsDir,
      source: 'full',
      fallbackKeys: [],
    });
  }
  const fullSections = loadSectionsFromDir(promptsDir);
  const conciseDir = path.join(promptsDir, 'concise');
  let conciseExists = true;
  try {
    conciseExists = fs.statSync(conciseDir).isDirectory();
  } catch {
    conciseExists = false;
  }
  if (!conciseExists) {
    // 精简目录缺失：安全回退 full（行为等价旧版），而不是注入空段。
    return attachPromptMeta(fullSections, {
      profile: PROMPT_PROFILE_FULL,
      dir: promptsDir,
      source: 'full-fallback',
      fallbackKeys: [],
    });
  }
  const conciseSections = loadSectionsFromDir(conciseDir);
  const sections = {};
  const fallbackKeys = [];
  for (const [key] of SECTION_FILES) {
    if (conciseSections[key]) {
      sections[key] = conciseSections[key];
    } else if (fullSections[key]) {
      sections[key] = fullSections[key];
      fallbackKeys.push(key);
    } else {
      sections[key] = '';
    }
  }
  return attachPromptMeta(sections, {
    profile: PROMPT_PROFILE_CONCISE,
    dir: promptsDir,
    conciseDir,
    source: 'concise',
    fallbackKeys,
  });
}

/** T14：显式 rdl 项目模式的动态上下文（legacy/无模式项目返回空字符串，旧提示逐字节不变）。 */
export function formatRdlProjectContext(project) {
  const marker = project && typeof project === 'object' ? project.rdlMode : null;
  if (!marker || typeof marker !== 'object' || marker.schema !== 'aisep-rdl-project-mode/1' || marker.mode !== 'rdl') return '';
  const identity = marker.packageIdentity && typeof marker.packageIdentity === 'object' ? marker.packageIdentity : {};
  const lines = ["# RDL development mode (consume the verified specification package)"];
  lines.push("- This project explicitly enables rdl mode. Business inputs and expectations come from the verified development package; do not infer a separate business specification from requirements.md/Markdown.");
  lines.push(`- Current package: packageId=${identity.packageId || '—'} revision=${identity.revision ?? '—'} stage=${identity.stage || '—'} specHash=${String(identity.specHash || '').slice(0, 16)}…`);
  lines.push(`- Development input: ${marker.developmentInputPath || 'development/development-input.json'} (read with read_rdl_development_input; it is not editable business authority).`);
  lines.push("- Plan: generate deterministically from current development input with write_plan({fromDevelopmentInput:true}). Package changes invalidate old plans, applications, and evidence; consume again and rerun checks.");
  lines.push("- Implementation: produce the real files/entry points specified by contractBindings and write the generated-application contract. Leave unimplemented capabilities as gaps and block related claims.");
  lines.push("- Checks: run_rdl_hard_checks actually executes generated command/query entry points and compares complete results; data-req tags or another DSL simulation are insufficient. present requires evidence bound to the current package.");
  lines.push("- Queries must follow declared roles/visibility/projections. Report gaps for declarations not exposed by the projection; do not invent content or treat fixtures as new user obligations.");
  return lines.join('\n');
}

function formatProjectContext(project, extras = {}) {
  const lines = ["# Current project context (system supplied)", `- Project id: ${project.id}`, `- Project title: ${project.title || "Untitled"}`];
  const files = Array.isArray(extras.files) ? extras.files : [];
  if (files.length === 0) {
    lines.push("- Workspace: empty (first version)");
  } else {
    lines.push(`- Workspace files (${files.length}): ${files.slice(0, 40).map((item) => item.path).join(", ")}${files.length > 40 ? ' …' : ''}`);
  }
  if (extras.requirementsText) {
    const reqLines = String(extras.requirementsText)
      .split('\n')
      .filter((line) => /^- REQ-\d+/.test(line.trim()))
      .slice(0, 20);
    if (reqLines.length) lines.push(`- Existing requirements: ${reqLines.join(' ').slice(0, 1200)}`);
  }
  if (extras.moduleView) {
    lines.push('', String(extras.moduleView));
  }
  if (extras.scopeView) {
    lines.push('', String(extras.scopeView));
  }
  if (extras.lastChecks && Array.isArray(extras.lastChecks.checks)) {
    const failed = extras.lastChecks.checks.filter((item) => item && item.level === 'fail');
    lines.push(`- Last hard checks: ${failed.length === 0 ? "all passed" : `${failed.length} failures: ${failed.slice(0, 4).map((item) => item.id).join(", ")}`}`);
  }
  if (extras.delivery && extras.delivery.revision) {
    lines.push(`- Latest publication: ${extras.delivery.revision} (${extras.delivery.status || 'draft'})`);
  }
  if (extras.sessionSummary) {
    lines.push('', "# Earlier conversation summary (system compressed)", String(extras.sessionSummary).slice(0, 6000));
  }
  return lines.join('\n');
}

/** 决定本次装配 profile：显式 > loadPromptSections 元数据 > 旧调用（无 meta 的 sections 视为 full 旧行为）> env。 */
function resolveAssemblyProfile(input, sections = null) {
  if (input.profile !== undefined && input.profile !== null && input.profile !== '') {
    return resolvePromptProfile(input.profile);
  }
  const resolvedSections = sections || resolveSectionsSource(input.sections);
  const meta = resolvedSections.__promptMeta;
  if (meta && meta.profile) return resolvePromptProfile(meta.profile);
  if (PROMPT_SECTION_ORDER.some((key) => typeof resolvedSections[key] === 'string' && resolvedSections[key].length > 0)) {
    // 兼容旧调用：直接传 sections 的调用方保持「全量注入」的旧行为。
    return PROMPT_PROFILE_FULL;
  }
  return resolvePromptProfile();
}

/** 装配核心：返回 { prompt, profile, phase, sectionsUsed, sectionStats, ... }（纯函数，不改入参）。 */
function assemblePromptV2(input = {}) {
  const sourceState = confirmedRdlPromptState(input);
  const originalSections = resolveSectionsSource(input.sections);
  const sections = sourceState?.blocked ? {
    identity: '# AISEP source verification\nThe requested confirmed-source generation route is blocked. Operate read-only until the current adopted source and exact persisted input can be independently verified.',
    delivery: '# Blocked generation\nDo not implement, publish or claim delivery while source verification is blocked. Report the verification code and recover through the explicit requirements confirmation/adoption flow.',
  } : sourceState ? CONFIRMED_RDL_SECTIONS : originalSections;
  const profile = resolveAssemblyProfile(input, originalSections);
  const resolvedPhase = resolvePromptPhase(input);
  const phase = sourceState?.verified && resolvedPhase === 'clarify' ? 'implement' : resolvedPhase;
  const wantedKeys = resolveSectionsUsed(profile, phase);
  const sectionStats = [];
  const staticParts = [];
  for (const key of wantedKeys) {
    const text = typeof sections[key] === 'string' ? sections[key] : '';
    if (!text) continue;
    staticParts.push(text);
    sectionStats.push({ key, chars: text.length, bytes: byteLength(text) });
  }
  const visibleTools = Array.isArray(input.visibleTools) ? input.visibleTools : [];
  const guidanceMap = sourceState ? CONFIRMED_RDL_TOOL_GUIDANCE : TOOL_GUIDANCE;
  const guidance = sourceState?.blocked ? [] : visibleTools
    .map(name => guidanceMap[name] ? (sourceState ? `${name}: ${guidanceMap[name]}` : guidanceMap[name]) : '')
    .filter(Boolean);
  const toolGuidance = guidance.length ? `${sourceState ? '# Tool contracts' : "# Tool usage contract"}\n${guidance.map((line) => `- ${line}`).join('\n')}` : '';
  if (toolGuidance) staticParts.push(toolGuidance);
  const baseContext = sourceState ? formatConfirmedRdlContext(input, sourceState) : formatProjectContext(asObject(input.project), asObject(input.extras));
  // T14：rdl 模式在动态上下文尾部追加包身份与消费规则（legacy 项目为空 → 旧提示逐字节不变）。
  const rdlContext = sourceState ? '' : formatRdlProjectContext(asObject(input.project));
  const contextText = [baseContext, rdlContext].filter(Boolean).join('\n\n');
  const parts = [...staticParts, contextText].filter(Boolean);
  const prompt = parts.join('\n\n---\n\n');
  const staticChars = sectionStats.reduce((sum, item) => sum + item.chars, 0);
  return {
    prompt,
    profile,
    phase,
    sectionsUsed: sectionStats.map((item) => item.key),
    sectionStats,
    staticChars,
    toolGuidanceChars: toolGuidance.length,
    dynamicChars: contextText.length,
    visibleTools: [...visibleTools],
  };
}

/**
 * 装配 v2 system prompt（向后兼容旧签名）。
 * @param {object} input
 * @param {object|Function} input.sections loadPromptSections() 结果；也接受返回 sections 的工厂函数
 * @param {string[]} [input.visibleTools] 当前对模型可见的工具名
 * @param {object} input.project
 * @param {object} [input.extras] {files, requirementsText, lastChecks, delivery, sessionSummary, moduleView, scopeView}
 * @param {string} [input.profile] 'full' | 'concise'（缺省按 sections 元数据/env）
 * @param {string} [input.phase] 'clarify' | 'implement' | 'verify'（缺省由项目状态推导）
 */
export function buildSystemPromptV2(input = {}) {
  return assemblePromptV2(input).prompt;
}

/**
 * 纯函数：返回本次装配统计，供 loop/UI/ledger 引用（不读写文件、不改入参）。
 * 稳定字段：profile、phase、sectionsUsed、chars、estimatedTokens、dynamicChars；
 * 为 ledger 直接引用另提供别名：promptProfile（=profile）、systemChars（=chars）。
 * 附加字段：sectionStats、bytes、staticChars、toolGuidanceChars、visibleTools。
 * 注意：调用方应把 loadPromptSections() 的结果作为 input.sections 传入（loop 的 this.promptSections），
 * 否则静态 sections 字符/路由结果不完整。
 * @param {object} input 同 buildSystemPromptV2
 * @returns {{profile:string, promptProfile:string, phase:string, sectionsUsed:string[], sectionStats:Array<{key:string,chars:number,bytes:number}>, chars:number, systemChars:number, bytes:number, estimatedTokens:number, staticChars:number, toolGuidanceChars:number, dynamicChars:number, visibleTools:string[]}}
 */
export function describePromptAssembly(input = {}) {
  const assembled = assemblePromptV2(input);
  const result = {
    profile: assembled.profile,
    promptProfile: assembled.profile,
    phase: assembled.phase,
    sectionsUsed: assembled.sectionsUsed,
    sectionStats: assembled.sectionStats,
    chars: assembled.prompt.length,
    systemChars: assembled.prompt.length,
    bytes: byteLength(assembled.prompt),
    estimatedTokens: estimatePromptTokens(assembled.prompt.length),
    staticChars: assembled.staticChars,
    toolGuidanceChars: assembled.toolGuidanceChars,
    dynamicChars: assembled.dynamicChars,
    visibleTools: assembled.visibleTools,
  };
  return Object.freeze(result);
}

/** 会话里较早消息的确定性摘要（由 SessionStore 提供 summary，这里只负责注入位置）。 */
export function summarizeForPrompt(session, { maxChars = 6000 } = {}) {
  const summary = session && typeof session.summary === 'string' ? session.summary.trim() : '';
  return summary ? summary.slice(0, maxChars) : '';
}
