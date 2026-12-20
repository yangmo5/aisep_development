// server/tools.mjs：agent 工具定义与执行器。
// 工具白名单：ask_user / read_file / write_file / list_files / compile_prototype / run_check / publish_preview
//   + 闭环工具 get_project_status / run_gate / run_verification。
// 闭环工具依赖服务端注入的 statusBuilder / gateRunner / verificationRunner：
//   - 缺省时不会出现在模型工具列表（保持旧行为），直接执行返回「该能力未配置」；
//   - 注入后才对模型可见，因此既有 loop/server 测试的 tools.length 不变。
// 文件操作只允许 requirements.md 与 prototype/**（见 safety.mjs）；编译直接 import ../rilc/build.mjs。

import crypto from 'node:crypto';
import os from 'node:os';
import {localEditPatchSchema} from './requirements/local-edit.mjs';
import {questionResolutionPatchSchema} from './requirements/question-dispositions.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { compileFromInputs } from '../rilc/build.mjs';
import {
  computeRequirementAcceptance,
  mergeAcceptanceRecord,
  normalizeRequirementId,
  parseRequirementsMarkdown,
  readAcceptanceFile,
} from './engine2/requirements.mjs';
import {
  MODULES_SCHEMA,
  captureEvidenceScope,
  normalizeModules,
  readModulesFile,
  requirementsMissingFromModules,
  verifyEvidenceScope,
} from './engine2/modules.mjs';
import { createChangeScope, readScopeFile } from './engine2/scope.mjs';
import { saveProjectDomainCandidate, projectFrozenRequirementCandidate, readProjectionProfileConfig } from './dsl/project/bridge.mjs';
import { createProjectWorkspace } from './dsl/project/workspace.mjs';
import { readDomainCandidate, saveDomainCandidate } from './dsl/candidate-store.mjs';
import { readInteraction, performInteractionAction } from './dsl/interaction/service.mjs';
import { readRequirementsContext, performRequirementsAction } from './requirements/service.mjs';
import {
  buildDevelopmentInput,
  isRdlProject,
  projectReleaseDevelopmentSpecification,
  readDevelopmentInput,
  writeDevelopmentInput,
  RDL_CHECKS_RELATIVE_PATH,
} from './engine2/requirements-package-adapter.mjs';
import { verifyRdlDeliveryFreshness, describeFreshnessFailure } from './engine2/rdl-delivery-evidence.mjs';
import { getCurrentRequirementsPins, readRequirementsPackageDownload } from './requirements/package-consumer-service.mjs';
import { consumeRequirementsPackageV4, verifyRequirementsPackageV4 } from './requirements/package-v4.mjs';
import {readAdoptedSpaceDevelopmentSource} from './requirements/space/development-handoff.mjs';
import { setProjectRdlMode } from './core/run-service.mjs';
import { readCurrentDevelopmentInput } from './core/project-lifecycle.mjs';
import {buildDevelopmentTaskPlan, readDevelopmentTaskPlan, selectDevelopmentTasks} from './engine2/development-task-plan.mjs';
import { compileRequirements } from './dsl/compile.mjs';
import { hash as dslHash } from './dsl/hash.mjs';
import { readRequirementsReview, requirementsReviewClean } from './engine2/requirements-review.mjs';
import { paletteToTokens } from './engine2/palette.mjs';
import { readSkill } from './engine2/skills.mjs';
import { readPlan, validatePlanMarkdown, verifyPlanGate, writePlan, buildRdlPlanMarkdown } from './engine2/plan.mjs';
import { PROTOTYPE_REVIEW_FILES, prototypeReviewHash, writePrototypeReview } from './engine2/prototype-review.mjs';
import {
  REQUIREMENT_HASH_LEGACY,
  REQUIREMENT_HASH_SEMANTIC,
  freezeRequirementIR,
  normalizeRequirementIR,
  renderRequirementsMarkdown,
  requirementHashVersion,
  requirementIRHash,
} from './engine2/requirement-ir.mjs';
import {
  MAX_FILE_BYTES,
  PathGuardError,
  checkModuleSyntax,
  isValidModuleId,
  moduleIdFromPath,
  resolveProjectPath,
  scanModuleSource,
} from './safety.mjs';

function fnTool(name, description, parameters) {
  return { type: 'function', function: { name, description, parameters } };
}

const OBJECT = { type: 'object', properties: {}, required: [] };
const INTERACTION_MODEL_ACTIONS = Object.freeze(['initialize', 'bind-quotation', 'propose', 'add-example', 'add-question', 'export', 'propose-interpretation']);
const INTERACTION_QUESTION = {
  type: 'object',
  properties: {
    id: { type: 'string' }, text: { type: 'string' }, required: { type: 'boolean' },
    category: { type: 'string', enum: ['business', 'permission', 'data', 'presentation'] },
    options: { type: 'array', maxItems: 20, items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' } }, required: ['id', 'label'], additionalProperties: false } },
  },
  required: ['id', 'text'], additionalProperties: false,
};

export const TOOL_DEFINITIONS = Object.freeze([
  fnTool(
    'ask_user',
    "Ask the user one clarification question with 2–4 options. Each clarification round (initial/feedback) allows at most 5 questions; calling after the budget is exhausted or clarification is closed returns a tool error.",
    {
      type: 'object',
      properties: {
        question: { type: 'string', description: "The question to ask the user (one question at a time)" },
        options: {
          type: 'array',
          items: { type: 'string' },
          minItems: 2,
          maxItems: 4,
          description: "2–4 options",
        },
        allowFreeText: { type: 'boolean', description: "Whether to allow free text; defaults to true" },
        why: { type: 'string', description: "A short user-facing reason for asking this question" },
      },
      required: ['question'],
      additionalProperties: false,
    },
  ),
  fnTool(
    'read_file',
    "Read a project file. Only requirements.md and prototype/** are allowed.",
    {
      type: 'object',
      properties: { path: { type: 'string', description: "For example, requirements.md or prototype/spec.ril" } },
      required: ['path'],
      additionalProperties: false,
    },
  ),
  fnTool(
    'write_file',
    "Write a project file atomically. Only requirements.md and prototype/** are allowed; modules must be self-contained AisepModules.define(...) files.",
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: "For example, prototype/spec.ril" },
        content: { type: 'string', description: "Complete file content (overwrites the file)" },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  ),
  fnTool(
    'write_requirements_ir',
    "Submit structured Requirement IR as a JSON string. The system validates it deterministically and renders requirements.md and requirements-structure.json after validation passes. Prefer this tool during requirements work rather than hand-writing requirements.md.",
    {
      type: 'object',
      properties: {
        content: { type: 'string', description: "Complete Requirement IR JSON string, schema=aisep-requirement-ir/1" },
      },
      required: ['content'],
      additionalProperties: false,
    },
  ),
  fnTool(
    'save_image_asset',
    "Save a screenshot/image uploaded by the user this turn as a prototype asset (prototype/assets/<name>.<ext>). Reference it in a ui.custom module with background-image: var(--aisep-asset-<name>); crop screenshot regions with background-position/background-size.",
    {
      type: 'object',
      properties: {
        name: { type: 'string', description: "Asset id: starts with a lowercase letter, contains only a-z0-9_-, for example mine-icon" },
        source: { type: 'string', description: "Optional attachment filename/url/name or zero-based index; defaults to the last uploaded image" },
      },
      required: ['name'],
      additionalProperties: false,
    },
  ),
  fnTool(
    'write_ui_reference',
    "Persist a blueprint for recreating the uploaded screenshot in ui-reference.json: layout regions, component-to-RIL mappings, interactions, visual tokens, screenshot assets used, and unimplemented differences. Supports the entire page or selected UI/features.",
    {
      type: 'object',
      properties: {
        content: { type: 'string', description: "UI reference JSON string; schema=aisep-ui-reference/1, with summary and at least one of layout/components/interactions" },
      },
      required: ['content'],
      additionalProperties: false,
    },
  ),
  fnTool('read_ui_reference', "Read ui-reference.json for the current project.", { ...OBJECT }),
  fnTool('list_files', "List project files (requirements.md and prototype/**).", { ...OBJECT }),
  fnTool(
    'compile_prototype',
    "Compile prototype/{spec.ril,data.json,modules/*.js}; return actual diagnostics, coverage, and buildHash. Publishing is blocked while errors remain.",
    { ...OBJECT },
  ),
  fnTool(
    'publish_preview',
    "Publish the latest successful compilation as an immutable revision. Requires the latest compilation to be ok and the working draft to be unchanged.",
    { ...OBJECT },
  ),
  fnTool(
    'run_check',
    "Run static checks and node --check syntax validation on prototype/modules/*.js. Compilation also performs these checks; this tool detects module errors earlier.",
    { ...OBJECT },
  ),
  fnTool(
    'get_project_status',
    "Read a concise view of the project closed-loop status from the single status source: current revision, release status, blockers with fixHint/refs, advisories, nextActions, and pending assumptions. Call before and after prototype changes or publication, and use blockers to choose the next step. Advisories do not block but require informed user acceptance; AI cannot accept them for the user.",
    { ...OBJECT },
  ),
  fnTool(
    'run_gate',
    "Run the deterministic requirements gate without model calls or clarification-budget use, and save the review. Return gate status and blocker/advisory summaries. If the gate fails, fix requirements/IR using blocker fixHints, then rerun.",
    { ...OBJECT },
  ),
  fnTool(
    'run_verification',
    "Run headless acceptance on the current previewRevision (runtime cases, acceptance coverage, and NFR evidence). Return failed runtime cases, acceptance coverage, and NFR summaries. This may take time; do not repeat immediately in the same round. Fix failed cases first, then compile_prototype / publish_preview again.",
    { ...OBJECT },
  ),
]);

export const TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((tool) => tool.function.name));

// ---------------------------------------------------------------------------
// Composed specification patch operations (T06a).
//
// The service accepts these operations in the same `patches` batch only after the
// explicit `migrate-specification` transition. Every operation keeps the outer
// expectedRevision, the target object hash and CAS semantics of the legacy patch
// operations; the composed container is validated (structure/query/plan/scenario)
// before a new head is committed.
// ---------------------------------------------------------------------------
const composedHashTextSchema = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const composedNullableHashSchema = { anyOf: [composedHashTextSchema, { type: 'null' }] };
const composedIdSchema = { type: 'string', minLength: 1, maxLength: 128 };
export const COMPOSED_PATCH_SCHEMAS = Object.freeze([
  { type: 'object', properties: { op: { enum: ['upsert-query'] }, query: { type: 'object' }, moduleId: composedIdSchema, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'query', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['remove-query'] }, id: composedIdSchema, moduleId: composedIdSchema, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'id', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['upsert-plan'] }, plan: { type: 'object' }, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'plan', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['remove-plan'] }, id: composedIdSchema, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'id', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['upsert-scenario-v2'] }, scenario: { type: 'object' }, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'scenario', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['remove-scenario-v2'] }, id: composedIdSchema, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'id', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['set-bindings'] }, bindings: { type: 'array', maxItems: 64, items: { type: 'object' } }, expectedBindingsHash: composedNullableHashSchema }, required: ['op', 'bindings', 'expectedBindingsHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['upsert-quality-measurement'] }, measurement: { type: 'object' }, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'measurement', 'expectedObjectHash'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['remove-quality-measurement'] }, id: composedIdSchema, expectedObjectHash: composedNullableHashSchema }, required: ['op', 'id', 'expectedObjectHash'], additionalProperties: false },
]);
const requirementPatchOneOf = Object.freeze([
  localEditPatchSchema,
  questionResolutionPatchSchema,
  { type: 'object', properties: { op: { enum: ['upsert'] }, collection: { enum: ['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios'] }, value: { type: 'object' } }, required: ['op', 'collection', 'value'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['remove'] }, collection: { enum: ['goals', 'terms', 'roles', 'entities', 'actions', 'constraints', 'qualities', 'questions', 'acceptance', 'scenarios'] }, id: { type: 'string' } }, required: ['op', 'collection', 'id'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['set-presentation'] }, value: { type: 'object' } }, required: ['op', 'value'], additionalProperties: false },
  { type: 'object', properties: { op: { enum: ['propose-obligations'] }, obligations: { type: 'array', minItems: 1, maxItems: 256, items: { type: 'object' } } }, required: ['op', 'obligations'], additionalProperties: false },
  ...COMPOSED_PATCH_SCHEMAS,
]);
export const REQUIREMENTS_MODEL_TOOL_ACTIONS = Object.freeze(['initialize', 'patch', 'migrate-specification', 'validate-candidate']);
export const REQUIREMENTS_MODEL_TOOL_MODES = Object.freeze(['draft', 'validated']);

/** v2 引擎（真实 workspace 代码 + 浏览器自检 + 交付）的工具定义。 */
export const TOOL_DEFINITIONS_V2 = Object.freeze([
  fnTool('read_requirements_model', "Read the business-independent general requirements DSL. Defaults to a bounded summary. view=language accepts collection=patches/expressions or a target collection for precise local grammar; view=collection lists objects; view=source/object retrieves verbatim source or an object using id/offset/limit, with nextOffset=null meaning complete. A v2 top-level object can request paths to obtain pathHashes for existing values; this does not replace reading the complete object. Read the original text before interpreting it; structural validity does not prove semantic correctness.", {type:'object',properties:{view:{type:'string',enum:['summary','language','collection','source','object']},collection:{type:'string'},id:{type:'string'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:3000},paths:{type:'array',minItems:1,maxItems:8,uniqueItems:true,items:{type:'string',minLength:1,maxLength:512}}},additionalProperties:false}),
  fnTool('patch_requirements_model', "Submit a general requirements candidate and return a bounded summary. initialize only imports existing IR. An upsert patch must contain only op/collection/value (id belongs inside value); remove contains only op/collection/id; set-presentation contains only op/value. v2 also supports edit (read the full current object first, then replace using baseObjectHash and expectedValue at an existing path), propose-resolution (verbatim source references, proposing an interpretation for human review while preserving the original question), and propose-obligations (proposed source obligations for exact-digest human review, granting no approval). Prefer batches of 1–4 objects. Never fabricate sources, user answers, approval, or acceptance results. Include the current revision; raise a blocking question for unknown meaning and read the collection language for exact value grammar.", {type:'object',properties:{action:{type:'string',enum:['initialize','patch']},expectedRevision:{type:'integer',minimum:0},patches:{type:'array',minItems:1,maxItems:16,items:{oneOf:[localEditPatchSchema,questionResolutionPatchSchema,{type:'object',properties:{op:{enum:['upsert']},collection:{enum:['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios']},value:{type:'object'}},required:['op','collection','value'],additionalProperties:false},{type:'object',properties:{op:{enum:['remove']},collection:{enum:['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios']},id:{type:'string'}},required:['op','collection','id'],additionalProperties:false},{type:'object',properties:{op:{enum:['set-presentation']},value:{type:'object'}},required:['op','value'],additionalProperties:false},{type:'object',properties:{op:{enum:['propose-obligations']},obligations:{type:'array',minItems:1,maxItems:256,items:{type:'object'}}},required:['op','obligations'],additionalProperties:false}]}}},required:['action','expectedRevision'],additionalProperties:false}),
  fnTool('read_requirement_interaction', "Read the current project interaction requirements DSL, node originals/questions/assumptions/proposals, readiness, and controlled-prototype status; return {interaction,previews,rebase}. When sourceCurrent=false, a user must review source changes in requirements exploration and explicitly apply them; the model cannot merge for the user. The user selects fixed sales-inventory bindings; customer acceptance and inventory actions are separate synthetic runtime facts, so the model cannot bind-sales-inventory or sales-command. Does not freeze the primary IR; use the returned interaction.revision as the next expectedRevision.", { type: 'object', properties: {}, additionalProperties: false }),
  fnTool('patch_requirement_interaction', "Submit a candidate interpretation for interactive requirements; return {interaction,previews,result}. Supports initialize, bind-quotation, propose, add-example, add-question, export, and propose-interpretation; include the current expectedRevision. Questions/examples require real sourceRefs. propose interprets real feedback; propose-interpretation references the latest free-text answer sourceId for an open question and supplies exact options and a reason for human confirmation. Do not answer for the user, confirm interpretations, fabricate feedback, apply proposals, or execute the prototype. export does not freeze the primary IR or adopt policy.", {
    type: 'object',
    properties: {
      action: { type: 'string', enum: INTERACTION_MODEL_ACTIONS },
      expectedRevision: { type: 'integer', minimum: 0 }, nodeId: { type: 'string' },
      sourceId: { type: 'string' }, sourceRefs: { type: 'array', minItems: 1, items: { type: 'string' } },
      route: { type: 'string', enum: ['presentation', 'business', 'clarification', 'unsupported'] },
      change: { type: 'object', properties: { convertLabel: { type: 'string' }, operationLabels: { type:'object',properties:Object.fromEntries(['accept','revoke','confirm','cancel-quote','reserve','release','cancel-order'].map(key=>[key,{type:'string',minLength:1,maxLength:120}])),additionalProperties:false }, policy: { type: 'string', enum: ['accepted-only', 'accepted-or-pending'] }, question: INTERACTION_QUESTION, description: { type: 'string' } }, additionalProperties: false },
      reason: { type: 'string' }, question: INTERACTION_QUESTION, questionId: { type: 'string' },
      options: { type: 'array', minItems: 1, maxItems: 4, items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' } }, required: ['id','label'], additionalProperties: false } },
      example: { type: 'object', properties: { id: { type: 'string' }, given: { type: 'string' }, when: { type: 'string' }, then: { type: 'string' } }, required: ['id', 'given', 'when', 'then'], additionalProperties: false },
    },
    required: ['action', 'expectedRevision'], additionalProperties: false,
  }),
  fnTool('write_domain_candidate', "Save a raw candidate for the new Domain/Acceptance/DesignBinding/Bundle and compile deterministically. Preserve invalid originals and diagnostics too. Saving, freezing, adopting, and executing are separate operations; the new AST does not use the legacy IR normalizer.", {type:'object',properties:{content:{type:'string',description:"Complete original candidate JSON with top-level domain/acceptance/bindings/bundle, constructed by the agent; the user need not write JSON"}},required:['content'],additionalProperties:false}),
  fnTool('project_requirement_domain', "Deterministically project frozen Requirement IR into an AISEP Domain IR shadow candidate with zero model code generation. Save original IR bytes and projection provenance; return candidate revision, readiness, coverage summary, and explicit gaps. Optional profile is quotation (default) or inventory. Requires frozen IR; does not initialize a workspace, adopt, or execute.", {type:'object',properties:{profile:{type:'string',enum:['quotation','inventory'],description:"Projection profile: quotation (default) or inventory (second domain)"}},additionalProperties:false}),
  fnTool('patch_domain_candidate', "Submit a restricted semantic patch for a quotation projection candidate, including mountBusinessGuard, setAcceptanceAssertions, and addAcceptanceScenario. CAS-check baseCandidateHash, validate and reseal deterministically, then save a new shadow candidate revision; do not adopt or execute. An initialized fixture projection may save a new candidate and independently review/adopt/compile it; assembly grants no execution authority.", {type:'object',properties:{candidateRevision:{type:'string',description:"Exact candidate revision returned by project_requirement_domain"},baseCandidateHash:{type:'string',description:"Current candidate semantic hash (sha256 hex), preventing patches against stale candidates"},patches:{type:'array',minItems:1,maxItems:32,items:{type:'object',properties:{op:{type:'string',enum:['addRule','setRuleCondition','bindAcceptanceGap','mountBusinessGuard','setAcceptanceAssertions','addAcceptanceScenario','recordFixtureFeedback']},target:{type:'string',description:"Optional target (ruleId / specId etc., interpreted by op)"},value:{description:"Value for op: addRule {commandId,condition,denyReasonCode,requirementId,ruleIndex,id?}; setRuleCondition {ruleId,condition}; mountBusinessGuard {slotId:\"quotation.customer-acceptance/1\",ruleId} (accepted / accepted+pending only; protects role/ownership/read/effect); setAcceptanceAssertions {specId,assertions}; addAcceptanceScenario {scenario,specs}; recordFixtureFeedback {id:\"source.fixture-feedback.*\",version,text} (synthetic, non-user sources only); bindAcceptanceGap {requirementId,specId,gapKind:\"acceptance\"}"},reason:{type:'string'},sourceRefs:{type:'array',items:{type:'string'}}},required:['op','value','reason'],additionalProperties:false}},note:{type:'string'}},required:['candidateRevision','baseCandidateHash','patches'],additionalProperties:false}),
  fnTool('read_file', "Read a text file in the workspace.", {
    type: 'object',
    properties: { path: { type: 'string', description: "For example, index.html, styles.css, requirements.md" } },
    required: ['path'],
    additionalProperties: false,
  }),
  fnTool('write_file', "Write a workspace file, replacing the full content and creating directories automatically.", {
    type: 'object',
    properties: {
      path: { type: 'string', description: "Relative path, for example index.html, app.js, assets/logo.svg" },
      content: { type: 'string', description: "Complete file content" },
    },
    required: ['path', 'content'],
    additionalProperties: false,
  }),
  fnTool('write_files', "Write multiple workspace files in one call. For the first version, write index.html/styles.css/app.js together to reduce round trips.", {
    type: 'object',
    properties: {
      files: {
        type: 'array',
        items: {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
        },
      },
    },
    required: ['files'],
    additionalProperties: false,
  }),
  fnTool('edit_file', "Replace part of an existing file; oldText must match verbatim.", {
    type: 'object',
    properties: {
      path: { type: 'string' },
      oldText: { type: 'string', description: "Original text to replace (verbatim match; include context lines where useful)" },
      newText: { type: 'string', description: "Replacement text; an empty string deletes it" },
    },
    required: ['path', 'oldText', 'newText'],
    additionalProperties: false,
  }),
  fnTool('edit_files', "Replace multiple regions in existing files in one call, reducing round trips. Each oldText must match verbatim.", {
    type: 'object',
    properties: {
      edits: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            oldText: { type: 'string', description: "Original text to replace (verbatim match)" },
            newText: { type: 'string', description: "Replacement text; an empty string deletes it" },
          },
          required: ['path', 'oldText', 'newText'],
        },
      },
    },
    required: ['edits'],
    additionalProperties: false,
  }),
  fnTool('list_files', "List all files in the workspace.", { ...OBJECT }),
  fnTool('run_command', "Run a shell command in the workspace, for node --check or local self-check scripts. Do not access the network.", {
    type: 'object',
    properties: {
      command: { type: 'string', description: "Command to execute" },
      timeoutMs: { type: 'number', description: "Timeout in milliseconds; default 120000, maximum 300000" },
    },
    required: ['command'],
    additionalProperties: false,
  }),
  fnTool('browser_open', "Open the live preview page for the current project.", {
    type: 'object',
    properties: { url: { type: 'string', description: "Optional; defaults to the current project live preview" } },
    additionalProperties: false,
  }),
  fnTool('browser_screenshot', "Capture the current page; the screenshot is returned as an image for visual inspection.", {
    type: 'object',
    properties: {
      fullPage: { type: 'boolean', description: "Whether to capture the full page; defaults to false" },
      width: { type: 'number', description: "Optional viewport width" },
      height: { type: 'number', description: "Optional viewport height" },
      label: { type: 'string', description: "Optional screenshot label, for example home-1440" },
    },
    additionalProperties: false,
  }),
  fnTool('browser_set_viewport', "Set the browser viewport size for responsive checks.", {
    type: 'object',
    properties: { width: { type: 'number' }, height: { type: 'number' } },
    required: ['width', 'height'],
    additionalProperties: false,
  }),
  fnTool('browser_click', "Actually click an element on the page (CSS selector or [data-guide=\"x\"]).", {
    type: 'object',
    properties: { selector: { type: 'string' } },
    required: ['selector'],
    additionalProperties: false,
  }),
  fnTool('browser_fill', "Fill an input on the page and trigger input/change.", {
    type: 'object',
    properties: { selector: { type: 'string' }, value: { type: 'string' } },
    required: ['selector', 'value'],
    additionalProperties: false,
  }),
  fnTool('browser_eval', "Evaluate an expression in the page context and return its result, primarily for read-only state inspection.", {
    type: 'object',
    properties: { expression: { type: 'string' } },
    required: ['expression'],
    additionalProperties: false,
  }),
  fnTool('browser_console', "Drain console errors and uncaught exceptions from the current page.", { ...OBJECT }),
  fnTool('browser_batch', "Run a browser-action sequence (open/viewport/click/fill/evaluate/screenshot/wait/console) in one call to reduce round trips. Any failed step stops the sequence and returns that step.", {
    type: 'object',
    properties: {
      steps: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['open', 'set_viewport', 'click', 'fill', 'eval', 'screenshot', 'wait', 'console'] },
            url: { type: 'string' },
            width: { type: 'number' },
            height: { type: 'number' },
            selector: { type: 'string' },
            value: { type: 'string' },
            expression: { type: 'string' },
            label: { type: 'string' },
            fullPage: { type: 'boolean' },
            ms: { type: 'number' },
          },
          required: ['action'],
        },
      },
    },
    required: ['steps'],
    additionalProperties: false,
  }),
  fnTool('publish_preview', "Snapshot the current workspace as an immutable revision and automatically run hard checks. For a confirmed requirements release, finish the implementation plan, generated contract and required application files first. Repair blocked checks before retrying. Other projects can publish early drafts.", { ...OBJECT }),
  fnTool('present', "Declare the final delivery files and a one-sentence description (delivery card).", {
    type: 'object',
    properties: {
      summary: { type: 'string', description: "One sentence describing what was delivered" },
      files: { type: 'array', items: { type: 'string' }, description: "List of delivered file paths relative to the workspace" },
    },
    required: ['summary'],
    additionalProperties: false,
  }),
  fnTool('todo_write', "Write or replace the plan for this round (complete list).", {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
          },
          required: ['text', 'status'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  }),
  fnTool('ask_user', "Ask the user a clarification question, at most 5 per round. Ordinary questions have 2–4 options. An interaction DSL question must include interaction pointing to a real open question; the server derives the original question and 0–4 options and writes real answers into the DSL without asking the user to answer twice. Free text remains pending interpretation.", {
    type: 'object',
    properties: {
      question: { type: 'string' },
      options: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 4 },
      allowFreeText: { type: 'boolean' },
      why: { type: 'string' },
      interaction: { type: 'object', properties: { nodeId: { type: 'string' }, questionId: { type: 'string' }, expectedRevision: { type: 'integer', minimum: 0 } }, required: ['nodeId','questionId','expectedRevision'], additionalProperties: false },
    },
    required: ['question'],
    additionalProperties: false,
  }),
  fnTool('write_requirements', "Maintain workspace/requirements.md with REQ identifiers, acceptance assertions for every REQ, user requirements, AI assumptions, and excluded scope.", {
    type: 'object',
    properties: { markdown: { type: 'string' } },
    required: ['markdown'],
    additionalProperties: false,
  }),
  fnTool('record_acceptance', "Record independent atomic acceptance for one REQ. First reset/return to the initial state, then actually walk through it in the browser; include startState/steps/expected/observed/artifacts. Delivery confirmation requires a pass record for every active REQ.", {
    type: 'object',
    properties: {
      reqId: { type: 'string', description: "REQ identifier, for example REQ-1 / REQ-001" },
      status: { type: 'string', enum: ['pass', 'fail'], description: "Actual walkthrough result" },
      startState: { type: 'string', description: "Independent starting point (must include reset/initial/refresh), for example \"After resetting demo data, employee view, Alex\"" },
      steps: { type: 'array', items: { type: 'string' }, minItems: 2, description: "Action steps (at least 2), for example [\"Click the third date tab\",\"Observe the matrix update\"]" },
      expected: { type: 'string', description: "Expected observable result, including values/copy" },
      observed: { type: 'string', description: "Actually observed result, including values/copy" },
      assertions: {
        type: 'array',
        minItems: 1,
        description: "Machine-checkable assertions (at least 1), each {expected, actual, pass}",
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            expected: { type: 'string' },
            actual: { type: 'string' },
            pass: { type: 'boolean' },
          },
          required: ['expected', 'actual', 'pass'],
        },
      },
      method: { type: 'string', description: "Verification method: browser / script / manual (browser recommended)" },
      artifacts: { type: 'array', items: { type: 'string' }, description: "Evidence files (at least 1 required for pass), for example checks/agent-03-conflict.png; the tool checks existence and records sha256" },
      notes: { type: 'string', description: "Optional failure reason or remaining fix" },
    },
    required: ['reqId', 'status', 'startState', 'steps', 'expected', 'observed', 'assertions'],
    additionalProperties: false,
  }),
  fnTool('record_acceptance_batch', "Record independent atomic acceptance for multiple REQs in one batch to reduce round trips. Each still requires an independent starting point, steps, assertions, and evidence; the delivery gate is unchanged. A failed record returns that item and stops the batch.", {
    type: 'object',
    properties: {
      records: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            reqId: { type: 'string' },
            status: { type: 'string', enum: ['pass', 'fail'] },
            startState: { type: 'string' },
            steps: { type: 'array', items: { type: 'string' } },
            expected: { type: 'string' },
            observed: { type: 'string' },
            assertions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  expected: { type: 'string' },
                  actual: { type: 'string' },
                  pass: { type: 'boolean' },
                },
                required: ['expected', 'actual', 'pass'],
              },
            },
            method: { type: 'string' },
            artifacts: { type: 'array', items: { type: 'string' } },
            notes: { type: 'string' },
          },
          required: ['reqId', 'status', 'startState', 'steps', 'expected', 'observed', 'assertions'],
        },
      },
    },
    required: ['records'],
    additionalProperties: false,
  }),
  fnTool('declare_modules', "Declare functional modules (requirement groups), binding each to REQs, workspace files, data entities, and dependsOn dependencies. Users may lock modules; changing a locked module fails hard checks and blocks delivery. For coordinated changes, first ask_user and have the user unlock it.", {
    type: 'object',
    properties: {
      modules: {
        type: 'array',
        minItems: 1,
        description: "Functional modules, each binding REQs, files, and dependencies",
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: "Lowercase module id, for example records / budget / filters / admin" },
            name: { type: 'string' },
            description: { type: 'string' },
            reqIds: { type: 'array', items: { type: 'string' }, description: "REQ identifiers owned by this module" },
            files: { type: 'array', items: { type: 'string' }, description: "Workspace-relative paths or globs, for example index.html, app.js, checks/*.js" },
            dataEntities: { type: 'array', items: { type: 'string' }, description: "Data entities involved, for example expense / cart / booking" },
            dependsOn: { type: 'array', items: { type: 'string' }, description: "Dependency module ids for coordinated impact analysis" },
          },
          required: ['id', 'name', 'reqIds', 'files'],
        },
      },
    },
    required: ['modules'],
    additionalProperties: false,
  }),
  fnTool('write_requirements_ir', "First write structured requirements IR (required workflow): record original user text by round and give every REQ sourceRefs/rules/acceptance/derived markers. After validation, the tool renders requirements.md deterministically. Later requirement changes must update the IR and rerender; do not hand-edit requirements.md.", {
    type: 'object',
    properties: {
      version: { type: 'string' },
      originalText: { type: 'string' },
      sourceRounds: { type: 'array', items: { type: 'object', properties: { round: { type: 'number' }, points: { type: 'array', items: { type: 'string' } } }, required: ['points'] } },
      requirements: { type: 'array', items: { type: 'object', properties: {
        id: { type: 'string' }, title: { type: 'string' }, sourceRefs: { type: 'array', items: { type: 'string' } },
        primaryRef: { type: 'string', description: "Original user-text point for the primary mapping (for example 1.2); each point maps to exactly one primary REQ" },
        derived: { type: 'boolean' }, rules: { type: 'array', items: { type: 'string' } },
        acceptance: { type: 'string' }, status: { type: 'string', enum: ['active', 'obsolete'] },
      }, required: ['id', 'title', 'rules', 'acceptance'] } },
      assumptions: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, basis: { type: 'string' }, pending: { type: 'boolean' } } } },
      outOfScope: { type: 'array', items: { type: 'string' } },
      dataFacts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' }, note: { type: 'string' } } } },
      qualityBaseline: { type: 'array', items: { type: 'string' }, description: "At least 3 delivery quality baselines covering responsiveness/accessibility/offline/console" },
    },
    required: ['sourceRounds', 'requirements'],
    additionalProperties: false,
  }),
  fnTool('write_plan', "Before implementation, write PLAN.md with Goals/Acceptance/Scope/Steps/Risks, then call review_plan for independent review and implement after user approval.", { type: 'object', properties: { content: { type: 'string', description: "Complete PLAN.md Markdown with Goals/Acceptance/Scope/Steps/Risks sections" } }, required: ['content'], additionalProperties: false }),
  fnTool('skill', "Load skill instructions on demand, for example requirements quality or frontend design. The system prompt lists only the skill catalog; call this tool for detailed workflows.", { type: 'object', properties: { name: { type: 'string', description: "Skill name, for example requirements / frontend-design" } }, required: ['name'], additionalProperties: false }),
  fnTool('review_prototype', "Run parallel independent prototype reviews for requirements coverage and frontend quality/accessibility/responsiveness/empty/error states. P0 issues block delivery. Call before integration/delivery.", { type: 'object', properties: {}, additionalProperties: false }),
  fnTool('review_plan', "Independently review PLAN.md for coverage of all active REQs, acceptance mapping, scope, dependencies, and risks. P0 issues block delivery.", { type: 'object', properties: {}, additionalProperties: false }),
  fnTool('review_requirements', "Use an independent review model to check requirements.md for semantic consistency: original-text coverage, role viewpoints, fixtures, counts, cross-REQ conflicts, and vague wording. Return blocking issues; a clean review is required before freeze_requirements_ir. Rerun review after requirements change.", { type: 'object', properties: {}, additionalProperties: false }),
  fnTool('freeze_requirements_ir', "Freeze requirements IR after user confirmation and record its hash. Later IR changes produce a \"changed after freeze\" warning requiring user confirmation.", { type: 'object', properties: {}, additionalProperties: false }),
  fnTool('declare_change_scope', "Before a destructive change, declare the scope contract: target REQs, frozen REQs, allowed code files, and allowed new UI markers. The declaration records baseline hashes for machine validation before delivery: frozen REQ changes or files outside the allowlist fail; new UI outside the allowlist warns.", {
    type: 'object',
    properties: {
      reason: { type: 'string', description: "Summary of the user request for this change" },
      targetReqIds: { type: 'array', items: { type: 'string' }, description: "REQ identifiers allowed to change in this round" },
      frozenReqIds: { type: 'array', items: { type: 'string' }, description: "REQs that must stay unchanged; defaults to all active REQs except the targets" },
      allowedFiles: { type: 'array', items: { type: 'string' }, description: "Workspace code files allowed to change (exact paths or globs), for example modules/cart.js" },
      allowedNewUi: { type: 'array', items: { type: 'string' }, description: "Allowed new UI markers (data-guide values or recognizable substrings)" },
    },
    required: ['reason', 'targetReqIds', 'allowedFiles'],
    additionalProperties: false,
  }),
  fnTool('extract_reference_palette', "Extract the primary palette from a reference PNG already in assets/ and write assets/tokens.json (dominant/accent/palette). Use the extracted color variables in CSS instead of guessing visually. PNG only.", {
    type: 'object',
    properties: {
      asset: { type: 'string', description: "Asset name or path in the manifest; defaults to the last asset" },
      maxColors: { type: 'number', description: "Maximum colors to return (default 6)" },
    },
    additionalProperties: false,
  }),
  fnTool('ingest_reference_assets', "Import the uploaded reference image/material into the prototype asset pipeline: copy to workspace/assets/, record role/description/sha256/bytes in assets/manifest.json, and return reference instructions. Record reference-to-design-decision mappings in design.md and use relative asset paths in the prototype.", {
    type: 'object',
    properties: {
      name: { type: 'string', description: "Asset name (starts with a lowercase letter; a-z0-9_-)" },
      role: { type: 'string', enum: ['style', 'logo', 'content', 'layout', 'other'], description: "Asset purpose" },
      note: { type: 'string', description: "What this asset should express or reference (design decision)" },
      source: { type: 'string', description: "Attachment index/filename/URL; defaults to the last image this turn" },
    },
    required: ['name', 'role'],
    additionalProperties: false,
  }),
  fnTool('save_image_asset', "Save a screenshot uploaded this turn as a local asset under workspace/assets.", {
    type: 'object',
    properties: {
      name: { type: 'string', description: "Asset id: starts with a lowercase letter and contains only a-z0-9_-" },
      source: { type: 'string', description: "Optional attachment name/url or index" },
    },
    required: ['name'],
    additionalProperties: false,
  }),
]);

export const V2_TOOL_NAMES = new Set(TOOL_DEFINITIONS_V2.map((tool) => tool.function.name));

/**
 * T14 integration seam: rdl 模式专属工具集。
 *
 * 与基础 `TOOL_DEFINITIONS_V2` 分开导出：冻结的 v1/v2 请求工具集与请求字节预算不因
 * rdl 能力增长；只有显式 rdl 项目模式的项目才会在 `availableToolDefinitions()` 里
 * 看到这三个工具（legacy/未启用模式的项目工具列表逐项不变）。
 */
export const RDL_TOOL_NAMES = Object.freeze(['consume_requirements_package', 'read_rdl_development_input', 'read_rdl_package_semantics', 'read_rdl_task_plan', 'read_rdl_task', 'run_rdl_hard_checks']);
export const RDL_READ_PAGE_MAX_CHARS = 20000;
// Stay below the historical 60k per-message prune cap, including JSON escaping
// and metadata. Page size is enforced here; cumulative generic budgets must not
// remove bytes from an authoritative JSON fragment after it has been returned.
export const RDL_READ_RESULT_MAX_CHARS = 58000;
const RDL_INPUT_PAGE_SECTIONS = Object.freeze([
  'document', 'packageIdentity', 'authority', 'tasks', 'contractBindings',
  'acceptanceBindings', 'qualityContracts', 'gaps', 'claims',
]);

function boundedRdlReadResult(summary, data) {
  const result = { ok: true, summary, data: { ...data, __rdlLosslessRead: true } };
  if (JSON.stringify({ ok: true, summary, detail: result.data }).length <= RDL_READ_RESULT_MAX_CHARS) return result;
  return {
    ok: false,
    summary: 'The RDL read envelope exceeds its fixed size limit. Read a smaller page or the development-input identity section.',
    data: { error: 'RDL_READ_RESULT_TOO_LARGE', maxChars: RDL_READ_RESULT_MAX_CHARS },
  };
}

export const RDL_TOOL_DEFINITIONS = Object.freeze([
  fnTool('read_rdl_task_plan', 'Read the current adopted DSL-derived task DAG. Start with summary, then page the complete graph if needed. Logical tasks, predecessors, successors, source objects and artifact ownership are planning data; this read never schedules execution or declares completion.', {
    type: 'object', properties: {view: {type: 'string', enum: ['summary', 'page']}, offset: {type: 'integer', minimum: 0}, limit: {type: 'integer', minimum: 1, maximum: 8000}}, additionalProperties: false,
  }),
  fnTool('read_rdl_task', 'Read one exact task and a topological selection of its prerequisites from the current adopted source. Implement the prescribed bindings; only the shared assembly task owns the generated service file. This read executes nothing.', {
    type: 'object', properties: {taskId: {type: 'string', minLength: 1}, includeDependencies: {type: 'boolean'}}, required: ['taskId'], additionalProperties: false,
  }),
  fnTool('consume_requirements_package', "For rdl projects: recompute trusted current pins on the server, independently reverify package bytes, and consume read-only to generate/refresh development input (tasks, contract bindings, acceptance bindings, quality contract, gaps) and the project rdl package identity marker. A package that is not current or ready returns a blocker; bypassing is forbidden.", {
    type: 'object',
    properties: {},
    additionalProperties: false,
  }),
  fnTool('read_rdl_development_input', 'Read the adopted RDL development input without editing it. Start with view="summary", then use view="page", section and offset/limit for exact JSON fragments. Concatenate pages until nextOffset=null. Identity, bindings and tasks are available as separate sections. Empty arguments retain the legacy full-read response.', {
    type: 'object',
    properties: {
      view: { type: 'string', enum: ['summary', 'page'] },
      section: { type: 'string', enum: RDL_INPUT_PAGE_SECTIONS },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: RDL_READ_PAGE_MAX_CHARS },
    },
    additionalProperties: false,
  }),
  // N08: the restricted consumer projection does not carry query roles/visibility/projection
  // expressions or command guards/effects. This versioned read tool exposes the EXACT
  // declarations from the independently re-verified package bytes, bound to the current
  // trusted pins, so an implementer never has to guess or read unverified project files.
  fnTool('read_rdl_package_semantics', 'Read exact adopted RDL declarations after independently verifying current source bytes and trusted identity. Actions include guards/effects/notices/inputFields/allowedRoles; queries include roles/visibility/predicate/projection/orderBy/window/resultType; entities include field types. Returns bounded JSON fragments: follow nextOffset until null and concatenate json exactly. Reading does not approve or accept anything.', {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['action', 'query', 'entity', 'scenario', 'bindings', 'role', 'acceptance', 'goal'] },
      id: { type: 'string' },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: RDL_READ_PAGE_MAX_CHARS },
    },
    required: ['kind'],
    additionalProperties: false,
  }),
  fnTool('run_rdl_hard_checks', "For rdl projects: actually execute the command/query entry points declared by the generated application and compare complete results field by field with independently validated package expectations. Write evidence to rdl/checks/rdl-checks.json; present requires a passing report bound to the current package.", {
    type: 'object',
    properties: {},
    additionalProperties: false,
  }),
]);
export const RDL_TOOL_NAME_SET = new Set(RDL_TOOL_NAMES);


/**
 * T06a integration seam: the composed-specification patch contract.
 *
 * The frozen v1/v2 request tool set (and the compiler's byte-budget tests) must not
 * grow for ordinary candidates. The composed operations, the `draft|validated` mode
 * and the mechanical `migrate-specification`/`validate-candidate` actions are
 * therefore registered in this closed extension, which the T06b request builder can
 * offer only after `readRequirementsModel().composition` exists. The service and the
 * HTTP route accept exactly the same closed shapes (see requirementsActionContract).
 */
export function buildComposedRequirementsPatchTool(){
  const base=TOOL_DEFINITIONS_V2.find(tool=>tool.function.name==='patch_requirements_model');
  if(!base)throw new Error('patch_requirements_model tool definition is missing');
  const tool=structuredClone(base),parameters=tool.function.parameters;
  tool.function.description="Submit a general requirements candidate, including composed specifications. initialize only imports existing IR. v2 supports upsert/remove/set-presentation/edit/propose-resolution/propose-obligations and, after explicit action=migrate-specification, composed operations upsert-query/remove-query/upsert-plan/remove-plan/upsert-scenario-v2/remove-scenario-v2/set-bindings. Each composed operation requires the exact target-object hash (or complete presentation bindings hash) for CAS; invalid structure/references or a hash mismatch produces no new head. mode=draft (default) may save a structurally valid candidate that has not passed scenario/coverage gates (validation.publishable=false; cannot approve/run/consume). mode=validated recomputes structure/rules/independent scenario coverage/affected replays/pending-review gates. action=validate-candidate recomputes all gates for a migrated candidate and promotes it to a validated head without granting approval. Never fabricate sources, user answers, approval, or passing acceptance.";
  parameters.properties.action={type:'string',enum:[...REQUIREMENTS_MODEL_TOOL_ACTIONS]};
  parameters.properties.mode={type:'string',enum:[...REQUIREMENTS_MODEL_TOOL_MODES]};
  parameters.properties.specHash=composedHashTextSchema;
  parameters.properties.sourceSetHash=composedHashTextSchema;
  // N01: the caller's proof of the exact snapshot it wrote against. When supplied, the
  // service compares it inside the mutate callback against the record being changed and
  // rejects a stale specHash/sourceSetHash before any state change.
  parameters.properties.expectedIdentity={type:'object',properties:{
    revision:{type:'integer',minimum:0},
    specHash:{...composedHashTextSchema},
    sourceSetHash:{...composedHashTextSchema},
  },required:['revision','specHash','sourceSetHash'],additionalProperties:false};
  parameters.properties.patches.items.oneOf=[...requirementPatchOneOf];
  return tool;
}

function shortHash(hash) {
  return typeof hash === 'string' && hash.length >= 12 ? hash.slice(0, 12) : String(hash || '');
}

function countErrors(diagnostics) {
  return (diagnostics || []).filter((item) => item && item.level === 'error').length;
}

// ---------- 闭环状态工具的结果精简（阻止大对象直接进模型上下文） ----------

const STATUS_LIST_LIMIT = 20;

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function truncateText(value, maxLength = 800) {
  const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

function compactBlocker(item, index) {
  const fallbackId = `blocker-${index + 1}`;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { id: fallbackId, scope: 'unknown', message: truncateText(item, 500) };
  }
  return {
    id: item.id === undefined || item.id === null ? fallbackId : String(item.id),
    scope: item.scope === undefined || item.scope === null ? 'unknown' : String(item.scope),
    message: truncateText(item.message, 600),
    ...(item.evidence ? { evidence: truncateText(item.evidence, 800) } : {}),
    ...(item.fixHint ? { fixHint: truncateText(item.fixHint, 500) } : {}),
    ...(asArray(item.refs).length ? { refs: asArray(item.refs).slice(0, 10).map((ref) => String(ref)) } : {}),
  };
}

function compactAdvisory(item, index) {
  const fallbackId = `advisory-${index + 1}`;
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { id: fallbackId, scope: 'unknown', kind: 'advisory', message: truncateText(item, 500) };
  }
  return {
    id: item.id === undefined || item.id === null ? fallbackId : String(item.id),
    scope: item.scope === undefined || item.scope === null ? 'unknown' : String(item.scope),
    kind: item.kind === undefined || item.kind === null ? 'advisory' : String(item.kind),
    message: truncateText(item.message, 600),
    ...(item.evidence ? { evidence: truncateText(item.evidence, 800) } : {}),
    ...(item.fixHint ? { fixHint: truncateText(item.fixHint, 500) } : {}),
    ...(asArray(item.refs).length ? { refs: asArray(item.refs).slice(0, 10).map((ref) => String(ref)) } : {}),
  };
}

function compactAction(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { id: `action-${index + 1}`, label: truncateText(item, 300), kind: 'agent' };
  }
  return {
    id: item.id === undefined || item.id === null ? `action-${index + 1}` : String(item.id),
    label: truncateText(item.label || item.reason || item.id, 300),
    kind: item.kind === 'user' ? 'user' : 'agent',
    ...(item.reason ? { reason: truncateText(item.reason, 500) } : {}),
  };
}

function compactAssumption(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { id: `assumption-${index + 1}`, statement: truncateText(item, 500), status: 'declared' };
  }
  return {
    id: item.id === undefined || item.id === null ? `assumption-${index + 1}` : String(item.id),
    statement: truncateText(item.statement, 500),
    status: item.status === undefined || item.status === null ? 'declared' : String(item.status),
  };
}

function compactAcceptance(acceptance) {
  if (!acceptance || typeof acceptance !== 'object' || Array.isArray(acceptance)) return null;
  return {
    present: Boolean(acceptance.present),
    mapped: acceptance.mapped === undefined ? null : acceptance.mapped,
    heuristic: acceptance.heuristic === undefined ? null : acceptance.heuristic,
    weak: acceptance.weak === undefined ? null : acceptance.weak,
    missing: acceptance.missing === undefined ? null : acceptance.missing,
    total: acceptance.total === undefined ? null : acceptance.total,
    coverageRate: acceptance.coverageRate === undefined ? null : acceptance.coverageRate,
    gaps: asArray(acceptance.gaps).slice(0, 10),
  };
}

function compactNfr(nfr) {
  if (!nfr || typeof nfr !== 'object' || Array.isArray(nfr)) return null;
  return {
    present: Boolean(nfr.present),
    targetMet: nfr.targetMet === undefined ? null : nfr.targetMet,
    targetFailed: nfr.targetFailed === undefined ? null : nfr.targetFailed,
    targetUnknown: nfr.targetUnknown === undefined ? null : nfr.targetUnknown,
    items: asArray(nfr.items).slice(0, 10),
  };
}

function compactFailedCase(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { useCaseId: `case-${index + 1}`, reason: truncateText(item, 500) };
  }
  return {
    useCaseId: item.useCaseId || item.ucId || item.id || item.useCase || null,
    name: item.name || item.title || null,
    step: item.step === undefined ? (item.stepIndex === undefined ? null : item.stepIndex) : item.step,
    expected: item.expected === undefined ? null : item.expected,
    actual: item.actual === undefined ? null : item.actual,
    reason: item.reason || item.message ? truncateText(item.reason || item.message, 500) : null,
    evidence: item.evidence ? truncateText(item.evidence, 500) : null,
    ...(asArray(item.refs).length ? { refs: asArray(item.refs).slice(0, 10).map((ref) => String(ref)) } : {}),
    ...(asArray(item.steps).length ? { steps: item.steps.slice(0, 20) } : {}),
  };
}

/** Compact DSL projection diagnostics/gaps for model-facing tool results (bounded payloads). */
function compactDslDiagnostics(list, limit = 40) {
  return (Array.isArray(list) ? list : []).slice(0, limit).map((item) => ({
    code: String((item && item.code) || ''),
    severity: String((item && item.severity) || ''),
    objectId: String((item && item.objectId) || ''),
    path: String((item && item.path) || ''),
    message: String((item && item.message) || '').slice(0, 300),
  }));
}

function compactDslGaps(list, limit = 64) {
  return (Array.isArray(list) ? list : []).slice(0, limit).map((item) => ({
    id: String((item && item.id) || ''),
    kind: String((item && item.kind) || ''),
    requirementId: String((item && item.requirementId) || ''),
    reasonCode: String((item && item.reasonCode) || ''),
    rawText: String((item && item.rawText) || '').slice(0, 200),
  }));
}

/**
 * 工具执行器：与 loop 共享项目/运行上下文，不直接处理 ask_user（由 loop 拦截）。
 * 闭环工具依赖注入：
 *   - statusBuilder：async () => ProjectStatus（schema aisep-project-status/1）
 *   - gateRunner：async () => ({ ok, status, blockers, advisories })
 *   - verificationRunner：async () => ({ ok, revision, blockers, failedCases, acceptance, nfr })
 * 缺省时对应工具不出现在 availableToolDefinitions() 中，execute() 直接返回「该能力未配置」。
 */
export class ToolRunner {
  constructor({
    store,
    events,
    projectId,
    runId,
    run = null,
    modelName = 'unknown',
    releaseService = null,
    requirementsService = null,
    statusBuilder = null,
    gateRunner = null,
    verificationRunner = null,
    engine = 'v1',
    workspace = null,
    browser = null,
    publishRunner = null,
    hardCheckRunner = null,
    rdlCheckRunner = null,
    semanticReviewRequired = false,
    planGateRequired = false,
    frozenRequirementLock = false,
    toolBudgets = null,
  }) {
    this.store = store;
    this.events = events;
    this.projectId = projectId;
    this.runId = runId;
    this.run = run;
    this.modelName = modelName;
    this.releaseService = releaseService;
    this.requirementsService = requirementsService;
    this.statusBuilder = typeof statusBuilder === 'function' ? statusBuilder : null;
    this.gateRunner = typeof gateRunner === 'function' ? gateRunner : null;
    this.verificationRunner = typeof verificationRunner === 'function' ? verificationRunner : null;
    // v2：真实 workspace + 浏览器 + 发布/硬检查注入（缺省时对应工具不可见）。
    this.engine = engine === 'v2' && workspace ? 'v2' : 'v1';
    this.workspace = workspace || null;
    this.browser = browser || null;
    this.publishRunner = typeof publishRunner === 'function' ? publishRunner : null;
    this.hardCheckRunner = typeof hardCheckRunner === 'function' ? hardCheckRunner : null;
    // 可选：把正式的 runRdlDevelopmentChecks 放到异步子进程里跑（Demo 长检查不阻塞 HTTP）。
    this.rdlCheckRunner = typeof rdlCheckRunner === 'function' ? rdlCheckRunner : null;
    this.semanticReviewRequired = Boolean(semanticReviewRequired);
    this.planGateRequired = Boolean(planGateRequired);
    this.frozenRequirementLock = Boolean(frozenRequirementLock);
    // P1e：fast 模式工具预算（确定性压缩非必要模型往返；可用 AISEP_FAST_TOOL_BUDGETS=off 关闭）。
    const deliveryMode = (() => {
      try {
        const project = this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null;
        return project && project.deliveryMode;
      } catch { return null; }
    })();
    const budgetsEnabled = String(process.env.AISEP_FAST_TOOL_BUDGETS || '').toLowerCase() === 'on';
    this.toolBudgets = toolBudgets !== null
      ? toolBudgets
      : (this.engine === 'v2' && deliveryMode === 'fast' && budgetsEnabled
        ? { run_command: 70, browser_batch: 70, browser_eval: 25, read_file: 40, publish_preview: 3, freeze_requirements_ir: 2 }
        : null);
    this.toolUsage = {};
    this.deliveryLocked = false;
  }

  /** 当前上下文可用的工具定义：未注入依赖的闭环工具不会暴露给模型。 */
  availableToolDefinitions() {
    if (this.engine === 'v2') {
      const base = TOOL_DEFINITIONS_V2.filter((tool) => {
        const name = tool.function.name;
        if (name.startsWith('browser_')) return Boolean(this.browser);
        if (name === 'publish_preview') return Boolean(this.publishRunner);
        return true;
      });
      // T14：rdl 专属工具只在显式 rdl 项目模式可见；legacy 项目列表与顺序不变。
      if (isRdlProject(this.#project())) return [...base, ...RDL_TOOL_DEFINITIONS];
      return base;
    }
    return TOOL_DEFINITIONS.filter((tool) => {
      switch (tool.function.name) {
        case 'get_project_status':
          return Boolean(this.statusBuilder);
        case 'run_gate':
          return Boolean(this.gateRunner);
        case 'run_verification':
          return Boolean(this.verificationRunner);
        default:
          return true;
      }
    });
  }

  #project() {
    try {
      return this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null;
    } catch {
      return null;
    }
  }

  #error(summary) {
    return { ok: false, summary, data: { error: summary } };
  }

  #append(type, payload) {
    return this.events.append(this.projectId, this.runId, type, payload);
  }

  #capabilityError(capability, tool) {
    const hints = {
      statusBuilder: "The server must inject ProjectStatusService.statusBuilder (RunLoop/ToolRunner dependency injection)",
      gateRunner: "The server must inject gateRunner (deterministic gate review)",
      verificationRunner: "The server must inject verificationRunner (runtime acceptance)",
    };
    return {
      ok: false,
      summary: "This capability is not configured",
      data: {
        error: 'capability-not-configured',
        capability,
        tool,
        hint: hints[capability] || '',
      },
    };
  }

  saveImageAsset(args = {}) {
    if (this.engine === 'v2') this.#assertNotDeliveryLocked();
    const pid = this.projectId;
    const rawName = String(args.name || '').trim().toLowerCase();
    const name = rawName;
    if (!/^[a-z][a-z0-9_-]{0,40}$/.test(name)) return this.#error("Invalid image asset name: start with a lowercase letter, use only a-z0-9_-, maximum 41 characters");
    const attachments = Array.isArray(this.run && this.run.attachments) ? this.run.attachments : [];
    if (!attachments.length) return this.#error("No image was uploaded this turn; upload a screenshot in the input box before calling save_image_asset");
    const source = args.source === undefined || args.source === null ? '' : String(args.source).trim();
    let attachment = null;
    if (!source) attachment = attachments[attachments.length - 1];
    else if (/^\d+$/.test(source)) attachment = attachments[Number(source)];
    else attachment = attachments.find((item) => item && (item.id === source || item.name === source || item.url === source || (item.url && item.url.endsWith(source))));
    if (!attachment) return this.#error(`Attachment not found: ${source || "(defaults to the last image)"}`);
    const filename = decodeURIComponent(String(attachment.url || '').split('/').pop() || '');
    if (!/^[A-Za-z0-9_.-]+$/.test(filename)) return this.#error("Invalid attachment filename");
    const sourcePath = path.join(this.store.projectDir(pid), 'attachments', filename);
    if (!fs.existsSync(sourcePath)) return this.#error("The attachment file does not exist; upload it again");
    const mime = String(attachment.mime || '');
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : '';
    if (!ext) return this.#error(`Unsupported image type: ${mime || 'unknown'}`);
    const buffer = fs.readFileSync(sourcePath);
    if (buffer.length > 8 * 1024 * 1024) return this.#error("The image exceeds 8MB and cannot be used as an asset");
    const isV2 = this.engine === 'v2' && this.workspace;
    const dir = isV2
      ? path.join(this.workspace.dir(pid), 'assets')
      : path.join(this.store.projectDir(pid), 'prototype', 'assets');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.${ext}`), buffer);
    const relative = isV2 ? `assets/${name}.${ext}` : `prototype/assets/${name}.${ext}`;
    return {
      ok: true,
      summary: `Saved image asset ${relative}`,
      data: {
        name,
        path: relative,
        mime,
        bytes: buffer.length,
        ...(isV2
          ? { usage: `Reference it in HTML/CSS with the relative path assets/${name}.${ext} (offline; no external links).` }
          : { cssVar: `--aisep-asset-${name}`, usage: `In a ui.custom module use background-image: var(--aisep-asset-${name}); crop screenshot regions with background-position/background-size.` }),
      },
    };
  }

  writeUiReference(args = {}) {
    const raw = args && typeof args.content === 'string' ? args.content : '';
    if (!raw.trim()) return this.#error("write_ui_reference is missing the content JSON string");
    let parsed;
    try { parsed = JSON.parse(raw); } catch (err) { return this.#error(`UI reference JSON parsing failed: ${err && err.message ? err.message : err}`); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return this.#error("UI reference must be an object");
    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
    const hasParts = ['layout', 'components', 'interactions'].some((key) => Array.isArray(parsed[key]) && parsed[key].length > 0);
    if (!summary || !hasParts) return this.#error("UI reference requires summary and at least one of layout/components/interactions");
    const attachments = Array.isArray(this.run && this.run.attachments)
      ? this.run.attachments.map((item) => ({ id: item.id || null, name: item.name || null, url: item.url || null }))
      : [];
    const document = {
      schema: 'aisep-ui-reference/1',
      projectId: this.projectId,
      createdAt: new Date().toISOString(),
      sourceAttachments: attachments,
      summary: summary.slice(0, 2000),
      layout: Array.isArray(parsed.layout) ? parsed.layout.slice(0, 40) : [],
      components: Array.isArray(parsed.components) ? parsed.components.slice(0, 80) : [],
      interactions: Array.isArray(parsed.interactions) ? parsed.interactions.slice(0, 80) : [],
      visualTokens: parsed.visualTokens && typeof parsed.visualTokens === 'object' ? parsed.visualTokens : {},
      assets: Array.isArray(parsed.assets) ? parsed.assets.slice(0, 40) : [],
      copiedScope: Array.isArray(parsed.copiedScope) ? parsed.copiedScope.slice(0, 40) : [],
      deviations: Array.isArray(parsed.deviations) ? parsed.deviations.slice(0, 40) : [],
      functionalScope: Array.isArray(parsed.functionalScope) ? parsed.functionalScope.slice(0, 40) : [],
      notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, 2000) : '',
    };
    const json = JSON.stringify(document, null, 2);
    if (json.length > 120 * 1024) return this.#error("UI reference is too large (>120KB); simplify it");
    fs.writeFileSync(path.join(this.store.projectDir(this.projectId), 'ui-reference.json'), json, 'utf8');
    return { ok: true, summary: "Saved ui-reference.json", data: { path: 'ui-reference.json', schema: document.schema, summary: document.summary } };
  }

  readUiReference() {
    const filePath = path.join(this.store.projectDir(this.projectId), 'ui-reference.json');
    try { return { ok: true, summary: "Read ui-reference.json", data: { path: 'ui-reference.json', content: fs.readFileSync(filePath, 'utf8') } }; }
    catch { return this.#error("ui-reference.json does not exist yet"); }
  }

  /** 闭环状态精简版：blockers/advisories 各截断 20 条，带 fixHint；query 成功即 ok=true。 */
  async getProjectStatus() {
    if (!this.statusBuilder) return this.#capabilityError('statusBuilder', 'get_project_status');
    let status;
    try {
      status = await this.statusBuilder();
    } catch (err) {
      return this.#error(`Failed to read project status: ${err && err.message ? err.message : err}`);
    }
    if (!status || typeof status !== 'object' || Array.isArray(status)) {
      return this.#error("Failed to read project status: statusBuilder returned an empty result");
    }
    const blockers = asArray(status.blockers);
    const advisories = asArray(status.advisories);
    const nextActions = asArray(status.nextActions);
    const pendingAssumptions = asArray(status.pendingAssumptions);
    const release = status.release && typeof status.release === 'object' ? status.release : null;
    const stages = status.stages && typeof status.stages === 'object' ? status.stages : {};
    const gate = stages.gate && typeof stages.gate === 'object' ? stages.gate : null;
    const runtime = stages.runtime && typeof stages.runtime === 'object' ? stages.runtime : null;
    const acceptance = stages.acceptance && typeof stages.acceptance === 'object' ? stages.acceptance : null;
    const nfr = stages.nfr && typeof stages.nfr === 'object' ? stages.nfr : null;
    const copyWarnings = asArray(stages.copy && stages.copy.warnings);
    const revision = status.revision === undefined ? null : status.revision;
    const releaseStatus = release ? (release.status || (release.verified ? 'verified' : 'draft')) : null;

    const data = {
      schema: typeof status.schema === 'string' ? status.schema : 'aisep-project-status/1',
      projectId: status.projectId || this.projectId,
      revision,
      qualityMode: status.qualityMode === undefined ? null : status.qualityMode,
      release: release
        ? {
            status: releaseStatus,
            verified: Boolean(release.verified),
            reasons: asArray(release.reasons).slice(0, 5).map((reason) => truncateText(reason, 300)),
            advisoriesAccepted: Boolean(release.advisoriesAccepted),
          }
        : null,
      blockers: blockers.slice(0, STATUS_LIST_LIMIT).map(compactBlocker),
      blockersTotal: blockers.length,
      advisories: advisories.slice(0, STATUS_LIST_LIMIT).map(compactAdvisory),
      advisoriesTotal: advisories.length,
      nextActions: nextActions.slice(0, 10).map(compactAction),
      pendingAssumptions: pendingAssumptions.slice(0, STATUS_LIST_LIMIT).map(compactAssumption),
      stages: {
        gate: gate ? { status: gate.status === undefined ? null : gate.status, stale: Boolean(gate.stale), counts: gate.counts || null } : null,
        runtime: runtime
          ? {
              present: Boolean(runtime.present),
              ok: Boolean(runtime.ok),
              revision: runtime.revision === undefined ? null : runtime.revision,
              stale: Boolean(runtime.stale),
              failedCases: asArray(runtime.failedCases).length,
            }
          : null,
        acceptance: acceptance
          ? {
              present: Boolean(acceptance.present),
              mapped: acceptance.mapped === undefined ? null : acceptance.mapped,
              heuristic: acceptance.heuristic === undefined ? null : acceptance.heuristic,
              weak: acceptance.weak === undefined ? null : acceptance.weak,
              missing: acceptance.missing === undefined ? null : acceptance.missing,
              total: acceptance.total === undefined ? null : acceptance.total,
              coverageRate: acceptance.coverageRate === undefined ? null : acceptance.coverageRate,
            }
          : null,
        nfr: nfr
          ? {
              present: Boolean(nfr.present),
              targetMet: nfr.targetMet === undefined ? null : nfr.targetMet,
              targetFailed: nfr.targetFailed === undefined ? null : nfr.targetFailed,
              targetUnknown: nfr.targetUnknown === undefined ? null : nfr.targetUnknown,
            }
          : null,
        copyWarnings: copyWarnings.length,
      },
    };

    const bits = [`revision=${revision || "none"}`];
    if (releaseStatus) bits.push(`release status=${releaseStatus}`);
    bits.push(`blockers: ${blockers.length} items`);
    if (advisories.length) bits.push(`advisories: ${advisories.length} items`);
    if (copyWarnings.length) bits.push(`copy warnings: ${copyWarnings.length} items`);
    if (blockers.length) {
      const ids = blockers.slice(0, 5).map((blocker) => (blocker && blocker.id) || 'blocker').join(', ');
      return {
        ok: true,
        summary: `Project status: ${bits.join(", ")}; first apply fixHints from detail.blockers (${ids}${blockers.length > 5 ? '…' : ''})`,
        data,
      };
    }
    if (advisories.length) {
      bits.push("Advisories are nonblocking but require informed user acceptance; AI cannot accept them for the user");
    }
    if (nextActions.length) {
      bits.push(`Next action: ${nextActions.slice(0, 3).map((action) => (action && (action.label || action.reason || action.id)) || 'action').join("; ")}`);
    }
    return { ok: true, summary: `Project status: ${bits.join(", ")}`, data };
  }

  /** 运行确定性门禁（由注入的 gateRunner 完成 review 保存）；工具 ok = gate 是否通过。 */
  async runGate() {
    if (!this.gateRunner) return this.#capabilityError('gateRunner', 'run_gate');
    let result;
    try {
      result = await this.gateRunner();
    } catch (err) {
      return this.#error(`Gate execution failed: ${err && err.message ? err.message : err}`);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      return this.#error("Gate execution failed: gateRunner returned an empty result");
    }
    const blockers = asArray(result.blockers);
    const advisories = asArray(result.advisories);
    const status = typeof result.status === 'string'
      ? result.status
      : typeof result.gate === 'string'
        ? result.gate
        : null;
    const ok = result.ok === undefined ? status === 'pass' : Boolean(result.ok);
    const data = {
      ok,
      status,
      gate: typeof result.gate === 'string' ? result.gate : status,
      blockers: blockers.slice(0, STATUS_LIST_LIMIT).map(compactBlocker),
      blockersTotal: blockers.length,
      advisories: advisories.slice(0, STATUS_LIST_LIMIT).map(compactAdvisory),
      advisoriesTotal: advisories.length,
    };
    if (ok) {
      return {
        ok: true,
        summary: `Gate passed (${status || 'pass'})${advisories.length ? `; ${advisories.length} advisories (nonblocking; AI cannot accept them for the user)` : ''}`,
        data,
      };
    }
    return {
      ok: false,
      summary: `Gate failed (${status || 'fail'}): ${blockers.length} blockers; fix requirements/IR using fixHint, then rerun run_gate`,
      data,
    };
  }

  /** 对当前 previewRevision 运行验收（由注入的 verificationRunner 完成）；工具 ok = 验收是否通过。 */
  async runVerification() {
    if (!this.verificationRunner) return this.#capabilityError('verificationRunner', 'run_verification');
    let result;
    try {
      result = await this.verificationRunner();
    } catch (err) {
      return this.#error(`Acceptance execution failed: ${err && err.message ? err.message : err}`);
    }
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      return this.#error("Acceptance execution failed: verificationRunner returned an empty result");
    }
    const blockers = asArray(result.blockers);
    const failedCases = asArray(result.failedCases);
    const acceptance = compactAcceptance(result.acceptance);
    const nfr = compactNfr(result.nfr);
    const ok = Boolean(result.ok) && blockers.length === 0 && failedCases.length === 0;
    const revision = result.revision === undefined ? null : result.revision;
    const data = {
      ok,
      revision,
      blockers: blockers.slice(0, STATUS_LIST_LIMIT).map(compactBlocker),
      blockersTotal: blockers.length,
      failedCases: failedCases.slice(0, 10).map(compactFailedCase),
      failedCasesTotal: failedCases.length,
      acceptance,
      nfr,
    };
    if (ok) {
      const coverage = acceptance && acceptance.coverageRate !== null && acceptance.coverageRate !== undefined
        ? `, acceptance coverage ${acceptance.coverageRate}`
        : '';
      const nfrBits = nfr
        ? `; NFR ${nfr.targetMet === null || nfr.targetMet === undefined ? "not tested" : `${nfr.targetMet} met`}`
        : '';
      return { ok: true, summary: `Acceptance passed: revision=${revision || "current preview"}${coverage}${nfrBits}`, data };
    }
    const failedBits = failedCases.length ? `, ${failedCases.length} failed cases` : '';
    return {
      ok: false,
      summary: `Acceptance failed: ${blockers.length} blockers${failedBits} (revision=${revision || "current preview"}); fix failedCases/blockers, then rerun compile_prototype + publish_preview`,
      data,
    };
  }

  async execute(name, args = {}) {
    if (this.engine === 'v2') {
      const budgetError = this.#consumeToolBudget(String(name || ''));
      if (budgetError) return budgetError;
      return this.executeV2(name, args);
    }
    switch (name) {
      case 'ask_user':
        return this.#error("ask_user must be handled by the agent loop"); // loop 正常会拦截
      case 'read_file':
        return this.readFile(args);
      case 'write_file':
        return this.writeFile(args);
      case 'write_requirements_ir':
        return this.writeRequirementsIR(args);
      case 'save_image_asset':
        return this.saveImageAsset(args);
      case 'write_ui_reference':
        return this.writeUiReference(args);
      case 'read_ui_reference':
        return this.readUiReference();
      case 'list_files':
        return this.listFiles();
      case 'compile_prototype':
        return this.compilePrototype();
      case 'publish_preview':
        return this.publishPreview();
      case 'run_check':
        return this.runCheck();
      case 'get_project_status':
        return this.getProjectStatus();
      case 'run_gate':
        return this.runGate();
      case 'run_verification':
        return this.runVerification();
      default:
        return this.#error(`Unknown tool: ${name}`);
    }
  }

  readFile(args) {
    const requested = args && args.path;
    let resolved;
    try {
      resolved = resolveProjectPath(this.store.projectDir(this.projectId), requested, { mustExist: true });
    } catch (err) {
      if (err instanceof PathGuardError) return this.#error(err.message);
      throw err;
    }
    const content = this.store.readProjectFile(this.projectId, resolved.relative);
    if (content === null) return this.#error(`File does not exist: ${resolved.relative}`);
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_FILE_BYTES) {
      return this.#error(`File is too large (${(bytes / 1024).toFixed(1)} KB > ${MAX_FILE_BYTES / 1024} KB): ${resolved.relative}`);
    }
    const lines = content === '' ? 0 : content.split('\n').length;
    return {
      ok: true,
      summary: `Read ${resolved.relative} (${lines} lines)`,
      data: { path: resolved.relative, content, lines },
    };
  }

  #clarificationGuard(action) {
    const project = this.#project();
    if (!project || project.qualityMode !== 'strict') return null;
    // 「至少 3 问」只约束首次生成（还没有任何预览版本）。
    // 反馈阶段每轮会重置澄清预算（resetClarificationForFeedback），若这里继续硬拦，
    // 用户说「不要提问，直接改」的反馈就永远发布不了，publish 后的自动复验闭环也永远不会触发。
    if (project.previewRevision) return null;
    const clarification = project.clarification || {};
    if (clarification.closed) return null;
    const asked = Number(clarification.asked) || 0;
    if (asked >= 3) return null;
    return this.#error(
      `Strict projects require at least 3 clarification questions; only ${asked}/3 are complete; cannot ${action}. Continue calling ask_user, prioritizing roles/permissions, core entities/fields, and state/exception rules.`,
    );
  }

  writeRequirementsIR(args) {
    const guard = this.#clarificationGuard("write Requirement IR");
    if (guard) return guard;
    if (!this.requirementsService) return this.#error("The Requirement IR service is not configured");
    const content = args && args.content;
    if (typeof content !== 'string') return this.#error("write_requirements_ir is missing the content JSON string");
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      return this.#error(`Requirement IR JSON parsing failed: ${err && err.message ? err.message : err}`);
    }
    try {
      const result = this.requirementsService.saveIR(this.projectId, parsed);
      return {
        ok: true,
        summary: `Requirement IR validated and requirements.md rendered (REQs: ${result.validation.summary.requirements}, acceptance statements: ${result.validation.summary.acceptance})`,
        data: {
          validation: result.validation,
          requirements: result.validation.summary.requirements,
          acceptance: result.validation.summary.acceptance,
        },
      };
    } catch (err) {
      if (err && err.code === 'invalid-requirement-ir') {
        const issues = err.validation && Array.isArray(err.validation.issues) ? err.validation.issues : [];
        const first = issues.filter((item) => item.level === 'fail').slice(0, 5).map((item) => `${item.id}: ${item.message}`).join("; ");
        return this.#error(`Requirement IR validation failed: ${first || "Unknown error"}. Fix the IR and resubmit.`);
      }
      return this.#error(`Failed to save Requirement IR: ${err && err.message ? err.message : err}`);
    }
  }

  writeFile(args) {
    const requested = args && args.path;
    const content = args && args.content;
    if (typeof content !== 'string') return this.#error("write_file is missing content (must be a string)");
    let resolved;
    try {
      resolved = resolveProjectPath(this.store.projectDir(this.projectId), requested);
    } catch (err) {
      if (err instanceof PathGuardError) return this.#error(err.message);
      throw err;
    }
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > MAX_FILE_BYTES) {
      return this.#error(`File is too large (${(bytes / 1024).toFixed(1)} KB > ${MAX_FILE_BYTES / 1024} KB): ${resolved.relative}`);
    }
    const relative = resolved.relative;

    if (relative.endsWith('data.json')) {
      try {
        JSON.parse(content);
      } catch (err) {
        return this.#error(`data.json is not valid JSON: ${err.message}`);
      }
    }
    if (relative.startsWith('prototype/modules/')) {
      const moduleId = moduleIdFromPath(relative);
      if (!moduleId || !isValidModuleId(moduleId)) {
        return this.#error("Module paths must be prototype/modules/<id>.js, where id matches [A-Za-z_][A-Za-z0-9_-]*");
      }
      const problems = scanModuleSource(moduleId, content);
      if (problems.length > 0) {
        return this.#error(`Module static checks failed: ${problems.map((item) => `${item.code} ${item.msg}`).join("; ")}`);
      }
    }

    const previous = this.store.readProjectFile(this.projectId, relative);
    const action = previous === null ? 'created' : 'updated';
    this.store.writeProjectFile(this.projectId, relative, content);
    const lines = content === '' ? 0 : content.split('\n').length;
    const summary = `Wrote ${relative} (${action}, ${lines} lines, ${(bytes / 1024).toFixed(1)} KB)`;
    return { ok: true, summary, data: { path: relative, bytes, lines, action } };
  }

  listFiles() {
    const files = this.store.listProjectFiles(this.projectId);
    const summary = files.length === 0 ? "The project has no files yet" : `Total: ${files.length} files`;
    return { ok: true, summary, data: { files } };
  }

  compilePrototype() {
    const pid = this.projectId;
    const rid = this.runId;
    const inputs = this.store.readWorkingInputs(pid);
    const compiled = compileFromInputs({
      specText: inputs.specText || '',
      data: inputs.data,
      modules: inputs.modules || [],
      assets: inputs.assets || [],
      requirementsText: inputs.requirementsText || '',
      specError: inputs.specError || null,
      dataError: inputs.dataError || null,
    });
    const index = this.store.nextCompileIndex(pid, rid);
    const workingHash = this.store.workingHash(pid);
    this.store.writeCompileArtifact(pid, rid, {
      index,
      result: compiled.result,
      meta: compiled.meta,
      html: compiled.html,
      workingHash,
    });
    const coverage = compiled.result.coverage;
    const errors = countErrors(compiled.result.diagnostics);
    const payload = {
      ok: compiled.result.ok,
      diagnostics: compiled.result.diagnostics,
      coverage,
      copyWarnings: compiled.result.copyWarnings || [],
      buildHash: compiled.result.buildHash,
    };
    this.#append('compile_result', payload);
    const copyWarnings = compiled.result.copyWarnings || [];
    const summary = compiled.result.ok
      ? `Compilation passed: coverage ${coverage.coveredTotal}/${coverage.scopeTotal}, buildHash=${shortHash(compiled.result.buildHash)}${copyWarnings.length ? `; ${copyWarnings.length} prototype copy suggestions (remove unrelated explanations)` : ''}`
      : `Compilation failed: ${errors} errors; fix diagnostics and rerun compile_prototype`;
    return {
      ok: compiled.result.ok,
      summary,
      data: {
        ok: compiled.result.ok,
        diagnostics: compiled.result.diagnostics,
        coverage,
        copyWarnings,
        buildHash: compiled.result.buildHash,
        compileIndex: index,
      },
    };
  }

  publishPreview() {
    const guard = this.#clarificationGuard("publish the prototype");
    if (guard) return guard;
    if (this.releaseService) {
      return this.releaseService.publish({ projectId: this.projectId, runId: this.runId });
    }
    const pid = this.projectId;
    const rid = this.runId;
    const project = this.#project();
    if (!project) return this.#error("Project does not exist");
    const latest = this.store.findLatestCompile(pid);
    if (!latest) return this.#error("No compilation result exists; first call compile_prototype");
    if (!latest.record.ok) {
      return this.#error(
        `The latest compilation failed (${countErrors(latest.record.diagnostics)} errors), so publishing is blocked; fix them and rerun compile_prototype`,
      );
    }
    const copyWarnings = Array.isArray(latest.record.copyWarnings) ? latest.record.copyWarnings : [];
    if (copyWarnings.length) {
      return this.#error(`The prototype contains ${copyWarnings.length} unrelated explanations/metadata strings, so publishing is blocked; remove them and rerun compile_prototype`);
    }
    const currentHash = this.store.workingHash(pid);
    if (currentHash !== latest.record.workingHash) {
      return this.#error("The working draft changed after the latest compilation; stale output cannot be published. Call compile_prototype again");
    }
    const htmlBuffer = this.store.readCompileHtml(latest);
    if (!htmlBuffer) return this.#error("Compiled HTML is missing; call compile_prototype again");
    const inputs = this.store.readWorkingInputs(pid);
    const revision = this.store.createRevision(pid, {
      specText: inputs.specText || '',
      dataText: inputs.dataText || '',
      modules: (inputs.modules || []).map((module) => ({ id: module.id, source: module.source || '' })),
      html: htmlBuffer.toString('utf8'),
      meta: {
        buildHash: latest.record.buildHash,
        specHash: latest.record.specHash,
        dataHash: latest.record.dataHash,
        modulesHash: latest.record.modulesHash,
        versions: latest.record.versions,
        coverage: latest.record.coverage,
        diagnostics: latest.record.diagnostics,
      },
    });
    this.store.updateProject(pid, (current) => ({ ...current, previewRevision: revision.revision, stage: 'P1.4', stageName: "Solution design and prototype", stageStatus: 'in_progress', updatedAt: new Date().toISOString() }));
    const url = `/p/${pid}/${revision.revision}/index.html`;
    this.#append('preview_published', {
      revision: revision.revision,
      buildHash: latest.record.buildHash,
      url,
    });
    const summary = `Published immutable preview ${revision.revision} (buildHash=${shortHash(latest.record.buildHash)})`;
    return {
      ok: true,
      summary,
      data: { revision: revision.revision, buildHash: latest.record.buildHash, url },
    };
  }

  runCheck() {
    const modules = this.store.listModuleFiles(this.projectId);
    const results = modules.map((module) => {
      const problems = scanModuleSource(module.id, module.source);
      const syntax = checkModuleSyntax(module.path);
      return {
        id: module.id,
        name: module.name,
        ok: problems.length === 0 && syntax.ok,
        problems: problems.map((item) => `${item.code} ${item.msg}`),
        syntaxError: syntax.ok ? null : syntax.error,
      };
    });
    const failed = results.filter((item) => !item.ok);
    const ok = failed.length === 0;
    const summary =
      modules.length === 0
        ? "No modules under modules/"
        : ok
          ? `Module checks passed: ${results.length}/${results.length}`
          : `Module checks failed: ${failed.length}/${results.length} failed`;
    return { ok, summary, data: { results } };
  }

  // ---------- v2：真实 workspace + 浏览器自检 + 交付 ----------

  #v2Fail(tool, err) {
    const message = err && err.message ? err.message : String(err);
    const fixHint = err && err.fixHint ? `; ${err.fixHint}` : '';
    return this.#error(`[${tool}] ${message}${fixHint}`);
  }

  #v2Path(args) {
    const requested = String((args && args.path) || '').trim();
    if (!requested) throw Object.assign(new Error("Missing path"), { fixHint: "First list workspace files with list_files" });
    return requested;
  }

  #consumeToolBudget(name) {
    if (!this.toolBudgets || !Object.prototype.hasOwnProperty.call(this.toolBudgets, name)) return null;
    const limit = Number(this.toolBudgets[name]);
    if (!Number.isFinite(limit) || limit <= 0) return null;
    const used = this.toolUsage[name] || 0;
    if (used < limit) {
      this.toolUsage[name] = used + 1;
      return null;
    }
    return this.#error(`[Tool budget] Fast mode ${name} has been used ${used} times, reaching the limit (${limit}): stop repeated calls; combine work with write_files/edit_files/browser_batch, go directly to record_acceptance_batch + present, or end the round.`);
  }

  async executeV2(name, args = {}) {
    try {
      switch (name) {
        case 'read_file': return this.v2ReadFile(args);
        case 'write_file': return this.v2WriteFile(args);
        case 'edit_files': return this.v2EditFiles(args);
        case 'write_files': return this.v2WriteFiles(args);
        case 'edit_file': return this.v2EditFile(args);
        case 'list_files': return this.v2ListFiles();
        case 'run_command': return await this.v2RunCommand(args);
        case 'browser_open': return await this.v2BrowserOpen(args);
        case 'browser_screenshot': return await this.v2BrowserScreenshot(args);
        case 'browser_set_viewport': return await this.v2BrowserSetViewport(args);
        case 'browser_click': return await this.v2BrowserClick(args);
        case 'browser_fill': return await this.v2BrowserFill(args);
        case 'browser_eval': return await this.v2BrowserEval(args);
        case 'browser_console': return this.v2BrowserConsole();
        case 'browser_batch': return await this.v2BrowserBatch(args);
        case 'publish_preview': return await this.v2Publish();
        case 'present': return this.v2Present(args);
        case 'todo_write': return this.v2TodoWrite(args);
        case 'write_requirements': return this.v2WriteRequirements(args);
        case 'write_requirements_ir': return this.v2WriteRequirementsIR(args);
        case 'read_requirement_interaction': return this.v2ReadRequirementInteraction(args);
        case 'read_requirements_model': return this.v2ReadRequirementsModel(args);
        case 'patch_requirements_model': return await this.v2PatchRequirementsModel(args);
        case 'consume_requirements_package': return await this.v2ConsumeRequirementsPackage(args);
        case 'read_rdl_development_input': return this.v2ReadRdlDevelopmentInput(args);
        case 'read_rdl_package_semantics': return this.v2ReadRdlPackageSemantics(args);
        case 'read_rdl_task_plan': return this.v2ReadRdlTaskPlan(args);
        case 'read_rdl_task': return this.v2ReadRdlTask(args);
        case 'run_rdl_hard_checks': return await this.v2RunRdlHardChecks(args);
        case 'patch_requirement_interaction': return await this.v2PatchRequirementInteraction(args);
        case 'write_domain_candidate': return await this.v2WriteDomainCandidate(args);
        case 'project_requirement_domain': return await this.v2ProjectRequirementDomain(args);
        case 'patch_domain_candidate': return await this.v2PatchDomainCandidate(args);
        case 'freeze_requirements_ir': return await this.v2FreezeRequirementsIR(args);
        case 'declare_modules': return this.v2DeclareModules(args);
        case 'declare_change_scope': return this.v2DeclareChangeScope(args);
        case 'record_acceptance': return this.v2RecordAcceptance(args);
        case 'record_acceptance_batch': return this.v2RecordAcceptanceBatch(args);
        case 'skill': return this.v2Skill(args);
        case 'write_plan': return this.v2WritePlan(args);
        case 'save_image_asset': return this.saveImageAsset(args);
        case 'ingest_reference_assets': return this.v2IngestReferenceAssets(args);
        case 'extract_reference_palette': return this.v2ExtractReferencePalette(args);
        case 'read_ui_reference':
        case 'write_ui_reference':
        case 'read_file_legacy':
          return this.#error(`[${name}] The v2 engine does not support this tool`);
        default:
          return this.#error(`Unknown tool: ${name}`);
      }
    } catch (err) {
      return this.#v2Fail(name, err);
    }
  }

  v2ReadFile(args = {}) {
    const relative = this.#v2Path(args);
    const content = this.workspace.readFile(this.projectId, relative);
    if (content === null) {
      throw Object.assign(new Error(`File does not exist: ${relative}`), { fixHint: "First list workspace files with list_files" });
    }
    const lines = content === '' ? 0 : content.split('\n').length;
    return { ok: true, summary: `Read ${relative} (${lines} lines)`, data: { path: relative, content, lines } };
  }

  #assertNotDeliveryLocked() {
    if (this.deliveryLocked) {
      throw new Error("Delivery hard checks passed and the workspace is locked. Only present delivery or ending is allowed now. For modifications, ask the user for an explicit change request; a new run unlocks the workspace.");
    }
  }

  #assertPlanReady() {
    if (!this.planGateRequired) return;
    let project = null;
    try { project = this.store.readProject(this.projectId); } catch { project = null; }
    const rdl = isRdlProject(project);
    if (!project || (!project.irRequired && !rdl)) return;
    const gate = verifyPlanGate({ projectDir: this.#v2ProjectDir(), projectMeta: project, required: true });
    if (!gate.ok) throw new Error(`The implementation plan is not ready: ${gate.message} ${gate.suggestion || ''}`.trim());
  }

  v2WriteFile(args = {}) {
    this.#assertNotDeliveryLocked();
    this.#assertPlanReady();
    const relative = this.#v2Path(args);
    if (typeof args.content !== 'string') throw new Error("content must be a string");
    let previous = null;
    try { previous = this.workspace.readFile(this.projectId, relative); } catch { previous = null; }
    this.workspace.writeFile(this.projectId, relative, args.content);
    const bytes = Buffer.byteLength(args.content, 'utf8');
    const lines = args.content === '' ? 0 : args.content.split('\n').length;
    const action = previous === null ? 'created' : 'updated';
    return {
      ok: true,
      summary: `Wrote ${relative} (${action}, ${lines} lines, ${(bytes / 1024).toFixed(1)} KB)`,
      data: { path: relative, bytes, lines, action },
    };
  }

  v2WriteFiles(args = {}) {
    this.#assertNotDeliveryLocked();
    this.#assertPlanReady();
    const files = Array.isArray(args.files) ? args.files : null;
    if (!files || !files.length) return this.#error("files must be a nonempty array");
    if (files.length > 10) return this.#error("At most 10 files may be written at once");
    const written = [];
    for (const file of files) {
      if (!file || typeof file !== 'object') return this.#error("Each files element must be {path, content}");
      const relative = this.#v2Path({ path: file.path });
      if (typeof file.content !== 'string') return this.#error(`${relative} content must be a string`);
      let previous = null;
      try { previous = this.workspace.readFile(this.projectId, relative); } catch { previous = null; }
      this.workspace.writeFile(this.projectId, relative, file.content);
      written.push({ path: relative, bytes: Buffer.byteLength(file.content, 'utf8'), action: previous === null ? 'created' : 'updated' });
    }
    return {
      ok: true,
      summary: `Wrote a batch of ${written.length} files: ${written.map((item) => item.path).join(", ")}`,
      data: { files: written },
    };
  }

  v2EditFiles(args = {}) {
    this.#assertNotDeliveryLocked();
    this.#assertPlanReady();
    const edits = Array.isArray(args.edits) ? args.edits : null;
    if (!edits || !edits.length) return this.#error("edits must be a nonempty array");
    if (edits.length > 30) return this.#error("At most 30 edits are allowed at once");
    const results = [];
    for (const edit of edits) {
      if (!edit || typeof edit !== 'object') return this.#error("Each edits element must be {path, oldText, newText}");
      const result = this.v2EditFile(edit);
      results.push({ path: edit.path, ok: Boolean(result.ok), summary: result.summary });
      if (!result.ok) return { ok: false, summary: `Batch editing failed at edit ${results.length}: ${result.summary}`, data: { results } };
    }
    return { ok: true, summary: `Completed a batch of ${results.length} edits`, data: { results } };
  }

  v2EditFile(args = {}) {
    this.#assertNotDeliveryLocked();
    const relative = this.#v2Path(args);
    const oldText = typeof args.oldText === 'string' ? args.oldText : '';
    const newText = typeof args.newText === 'string' ? args.newText : '';
    if (!oldText) throw new Error("oldText must not be empty");
    const content = this.workspace.readFile(this.projectId, relative);
    if (content === null) throw Object.assign(new Error(`File does not exist: ${relative}`), { fixHint: "First call list_files/read_file" });
    const count = content.split(oldText).length - 1;
    if (count === 0) {
      throw Object.assign(new Error(`oldText was not found in ${relative}`), {
        fixHint: "First use read_file to verify the original text, including indentation/newlines, then edit_file",
      });
    }
    const next = content.replace(oldText, newText);
    this.workspace.writeFile(this.projectId, relative, next);
    return {
      ok: true,
      summary: `Modified ${relative} (replaced 1 occurrence${count > 1 ? `, with ${count - 1} other identical occurrences left unchanged` : ''})`,
      data: { path: relative, replaced: 1, remaining: count - 1 },
    };
  }

  v2ListFiles() {
    const files = this.workspace.listFiles(this.projectId);
    const summary = files.length === 0 ? "The workspace is empty" : `Total: ${files.length} files`;
    return { ok: true, summary, data: { files: files.map((item) => ({ path: item.path, bytes: item.bytes })) } };
  }

  v2RunCommand(args = {}) {
    this.#assertNotDeliveryLocked();
    const command = String(args.command || '').trim();
    if (!command) throw new Error("command must not be empty");
    const timeoutMsRaw = Number(args.timeoutMs);
    const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0
      ? Math.min(Math.max(Math.floor(timeoutMsRaw), 1000), 300000)
      : 120000;
    const cwd = this.workspace.dir(this.projectId);
    const MAX_CHARS = 20000;
    const truncate = (value) => {
      const textValue = String(value || '');
      return textValue.length > MAX_CHARS
        ? { text: `${textValue.slice(0, MAX_CHARS)}\n...(output truncated; total ${textValue.length} characters)`, truncated: true }
        : { text: textValue, truncated: false };
    };
    return new Promise((resolve) => {
      let settled = false;
      // 受限沙箱禁止管道 capture（spawn stdio:'pipe' → EPERM）：把 stdout/stderr 重定向到
      // 临时文件句柄再读回。语义与旧实现一致（同 cwd/shell/超时/截断/退出码）。
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aisep-run-command-'));
      const stdoutPath = path.join(scratch, 'stdout.log');
      const stderrPath = path.join(scratch, 'stderr.log');
      let outFd;
      let errFd;
      try {
        outFd = fs.openSync(stdoutPath, 'w');
        errFd = fs.openSync(stderrPath, 'w');
      } catch (error) {
        try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* ignore */ }
        resolve({
          ok: false,
          summary: `Command-output redirection failed: ${String((error && error.message) || error).slice(0, 300)}`,
          data: { command, cwd, exitCode: null, stdout: '', stderr: '', truncated: false, timedOut: false, error: String((error && error.message) || error) },
        });
        return;
      }
      let timedOut = false;
      const finish = (exitCode, error = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        let stdout = '';
        let stderr = '';
        try { stdout = fs.readFileSync(stdoutPath, 'utf8'); } catch { stdout = ''; }
        try { stderr = fs.readFileSync(stderrPath, 'utf8'); } catch { stderr = ''; }
        try { fs.closeSync(outFd); } catch { /* ignore */ }
        try { fs.closeSync(errFd); } catch { /* ignore */ }
        try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* ignore */ }
        const out = truncate(stdout);
        const err = truncate(stderr);
        const ok = !error && !timedOut && exitCode === 0;
        const summaryParts = [];
        summaryParts.push(timedOut ? `Command timed out (${timeoutMs}ms)` : `exit ${exitCode === null ? '?' : exitCode}`);
        if (err.text) summaryParts.push(`stderr: ${err.text.slice(0, 400)}`);
        if (out.text) summaryParts.push(`stdout: ${out.text.slice(0, 400)}`);
        resolve({
          ok,
          summary: summaryParts.join("; "),
          data: {
            command,
            cwd,
            exitCode: exitCode === null ? null : exitCode,
            stdout: out.text,
            stderr: err.text,
            truncated: out.truncated || err.truncated,
            timedOut,
            ...(error ? { error: error.message } : {}),
          },
        });
      };
      let child;
      try {
        child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['ignore', outFd, errFd] });
      } catch (error) {
        finish(null, error);
        return;
      }
      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
      }, timeoutMs);
      child.on('error', (error) => finish(null, error));
      child.on('close', (code) => finish(code));
    });
  }

  #v2Browser() {
    if (!this.browser) {
      throw Object.assign(new Error("Browser tools are unavailable"), { fixHint: "No browser is injected in the current environment; check the server engine configuration" });
    }
    return this.browser;
  }

  async v2BrowserBatch(args = {}) {
    const steps = Array.isArray(args.steps) ? args.steps : null;
    if (!steps || !steps.length) return this.#error("steps must be a nonempty array");
    if (steps.length > 40) return this.#error("At most 40 browser steps are allowed at once");
    const results = [];
    let lastImage = null;
    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index] && typeof steps[index] === 'object' ? steps[index] : {};
      const action = String(step.action || '');
      let result;
      try {
        if (action === 'open') {
          if (!step.url) throw new Error("An open step requires url");
          result = await this.v2BrowserOpen({ url: step.url });
        } else if (action === 'set_viewport') {
          result = await this.v2BrowserSetViewport({ width: step.width, height: step.height });
        } else if (action === 'click') {
          result = await this.v2BrowserClick({ selector: step.selector });
        } else if (action === 'fill') {
          result = await this.v2BrowserFill({ selector: step.selector, value: step.value });
        } else if (action === 'eval') {
          result = await this.v2BrowserEval({ expression: step.expression });
        } else if (action === 'screenshot') {
          result = await this.v2BrowserScreenshot({ label: step.label, fullPage: step.fullPage });
          if (result && result.data && result.data.__imageDataUrl) lastImage = result.data.__imageDataUrl;
        } else if (action === 'wait') {
          const ms = Math.max(0, Math.min(5000, Number(step.ms) || 500));
          await new Promise((resolve) => setTimeout(resolve, ms));
          result = { ok: true, summary: `Wait ${ms}ms`, data: { ms } };
        } else if (action === 'console') {
          result = this.v2BrowserConsole();
        } else {
          throw new Error(`Unknown action: ${action}`);
        }
      } catch (error) {
        result = { ok: false, summary: `Step ${index + 1} (${action}) failed: ${(error && error.message) || error}`, data: {} };
      }
      const item = { index: index + 1, action, ok: Boolean(result.ok), summary: result.summary };
      if (result.data && result.data.path) item.path = result.data.path;
      results.push(item);
      if (!result.ok) return { ok: false, summary: `The browser batch failed at step ${index + 1}: ${result.summary}`, data: { steps: results } };
    }
    return {
      ok: true,
      summary: `Executed a batch of ${results.length} browser steps: ${results.map((item) => item.action).join(' → ')}`,
      data: { steps: results, ...(lastImage ? { __imageDataUrl: lastImage } : {}) },
    };
  }

  async v2BrowserOpen(args = {}) {
    const browser = this.#v2Browser();
    const result = await browser.open(args.url);
    return {
      ok: true,
      summary: `Opened ${result && result.url ? result.url : "preview page"}${result && result.title ? ` (title: ${result.title})` : ''}`,
      data: { url: result && result.url, title: result && result.title },
    };
  }

  #screenshotView(shot) {
    const pid = this.projectId;
    let relative = shot && shot.path ? String(shot.path) : '';
    let absolute = relative;
    try {
      if (path.isAbsolute(absolute)) {
        relative = path.relative(this.store.projectDir(pid), absolute).split(path.sep).join('/');
      } else {
        absolute = path.join(this.store.projectDir(pid), relative);
      }
    } catch { /* ignore */ }
    let imageDataUrl = null;
    let bytes = shot && typeof shot.bytes === 'number' ? shot.bytes : null;
    const safeDimension = Number(shot && shot.width) <= 4096 && Number(shot && shot.height) <= 4096
      && (Number(shot && shot.width) * Number(shot && shot.height)) <= 12_000_000;
    try {
      const buffer = fs.readFileSync(absolute);
      bytes = buffer.length;
      if (safeDimension && buffer.length <= 6 * 1024 * 1024) imageDataUrl = `data:image/png;base64,${buffer.toString('base64')}`;
    } catch { /* 截图文件读不到时仍返回路径 */ }
    const fileName = relative.split('/').pop() || 'shot.png';
    const url = relative.startsWith('checks/')
      ? `/api/projects/${encodeURIComponent(pid)}/checks/${encodeURIComponent(fileName)}`
      : `/api/projects/${encodeURIComponent(pid)}/attachments/${encodeURIComponent(fileName)}`;
    return { path: relative, url, width: shot && shot.width, height: shot && shot.height, bytes, imageDataUrl };
  }

  async v2BrowserScreenshot(args = {}) {
    const browser = this.#v2Browser();
    const shot = await browser.screenshot({
      fullPage: Boolean(args.fullPage),
      width: Number.isFinite(Number(args.width)) ? Number(args.width) : undefined,
      height: Number.isFinite(Number(args.height)) ? Number(args.height) : undefined,
      label: typeof args.label === 'string' ? args.label : '',
    });
    const view = this.#screenshotView(shot);
    return {
      ok: true,
      summary: shot && shot.limited
        ? `Captured screenshot ${view.width || '?'}×${view.height || '?'} (${view.path}); the original fullPage image exceeded the model image-size limit, so a viewport screenshot was returned instead`
        : `Captured screenshot ${view.width || '?'}×${view.height || '?'} (${view.path}); the screenshot will be returned to you as an image`,
      data: {
        path: view.path,
        url: view.url,
        width: view.width,
        height: view.height,
        bytes: view.bytes,
        ...(view.imageDataUrl ? { __imageDataUrl: view.imageDataUrl } : {}),
      },
    };
  }

  async v2BrowserSetViewport(args = {}) {
    const browser = this.#v2Browser();
    const width = Number(args.width);
    const height = Number(args.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 240 || height < 240) {
      throw new Error("width/height must be valid pixel values (>=240)");
    }
    await browser.setViewport({ width: Math.floor(width), height: Math.floor(height) });
    return { ok: true, summary: `Viewport changed to ${Math.floor(width)}×${Math.floor(height)}`, data: { width: Math.floor(width), height: Math.floor(height) } };
  }

  async v2BrowserClick(args = {}) {
    const browser = this.#v2Browser();
    const selector = String(args.selector || '').trim();
    if (!selector) throw new Error("selector must not be empty");
    const result = await browser.click(selector);
    return {
      ok: Boolean(result && result.ok !== false),
      summary: result && result.ok === false ? `No clickable element found: ${selector}` : `Clicked ${selector}`,
      data: { selector, matched: result && result.matched, ok: Boolean(result && result.ok !== false) },
    };
  }

  async v2BrowserFill(args = {}) {
    const browser = this.#v2Browser();
    const selector = String(args.selector || '').trim();
    if (!selector) throw new Error("selector must not be empty");
    const value = args.value === undefined || args.value === null ? '' : String(args.value);
    const result = await browser.fill(selector, value);
    return {
      ok: Boolean(result && result.ok !== false),
      summary: result && result.ok === false ? `No input element found: ${selector}` : `Filled ${selector} = ${value}`,
      data: { selector, value, ok: Boolean(result && result.ok !== false) },
    };
  }

  async v2BrowserEval(args = {}) {
    const browser = this.#v2Browser();
    const expression = String(args.expression || '').trim();
    if (!expression) throw new Error("expression must not be empty");
    const value = await browser.eval(expression);
    const preview = typeof value === 'string' ? value.slice(0, 2000) : JSON.stringify(value === undefined ? null : value)?.slice(0, 2000);
    return { ok: true, summary: `Evaluation result: ${preview || 'null'}`, data: { expression, result: value === undefined ? null : value } };
  }

  v2BrowserConsole() {
    const browser = this.#v2Browser();
    const errors = typeof browser.consoleErrors === 'function' ? browser.consoleErrors() : [];
    const list = Array.isArray(errors) ? errors : [];
    const summary = list.length === 0 ? "No console errors or page exceptions" : `There are ${list.length} console errors/page exceptions`;
    return { ok: list.length === 0, summary, data: { errors: list.slice(0, 20), count: list.length } };
  }

  async v2Publish() {
    if (!this.publishRunner) {
      throw Object.assign(new Error("Publishing is not configured"), { fixHint: "publishRunner is not injected" });
    }
    const result = await this.publishRunner();
    if (result?.blocked) return {ok:false, summary:`Publication blocked before snapshot. Repair and retry: ${result.checks.slice(0,4).map(item => item.id + ' ' + item.message).join(' | ')}`, data:result};
    const checks = Array.isArray(result && result.checks) ? result.checks : [];
    const failed = checks.filter((item) => item && item.level === 'fail');
    const ok = Boolean(result && result.ok);
    if (ok && failed.length === 0) {
      this.deliveryLocked = true;
      if (!this.autoPresented) {
        this.autoPresented = true;
        this.v2Present({ summary: "The prototype is complete; hard checks passed and it was delivered automatically.", files: [] });
      }
    }
    return {
      ok,
      summary: ok
        ? `Published ${result.revision} (hard checks passed${result.buildHash ? `, buildHash=${String(result.buildHash).slice(0, 12)}` : ''}); present delivery ran automatically. End this round; do not modify or repeat acceptance`
        : `Published ${result && result.revision}, but hard checks have ${failed.length} failures: ${failed.slice(0, 4).map((item) => item.id).join(", ")}`,
      data: result,
    };
  }

  /** T14：rdl 项目交付前必须有当前包绑定的生成物合同检查通过证据。 */
  #assertRdlDeliveryReady(project) {
    if (!isRdlProject(project)) return;
    const reportFile = path.join(this.#v2ProjectDir(), ...RDL_CHECKS_RELATIVE_PATH.split('/'));
    let report = null;
    try { report = JSON.parse(fs.readFileSync(reportFile, 'utf8')); } catch { report = null; }
    if (!report) throw new Error("Run run_rdl_hard_checks before rdl delivery: evidence is missing at rdl/checks/rdl-checks.json (PLAN alone is insufficient).");
    if (report.ok !== true) throw new Error("The rdl generated-application checks failed. Fix the failing items and rerun run_rdl_hard_checks before present.");
    const expectedSpecHash = project.rdlMode && project.rdlMode.packageIdentity ? project.rdlMode.packageIdentity.specHash : null;
    const reportedSpecHash = report.metrics && report.metrics.developmentInput ? report.metrics.developmentInput.specHash : null;
    if (expectedSpecHash && reportedSpecHash !== expectedSpecHash) {
      throw new Error("rdl check evidence is bound to a different package identity (old package/application): consume_requirements_package again, regenerate affected tasks, then run_rdl_hard_checks.");
    }
    if (report.claims && report.claims.businessAcceptance === true) throw new Error("An rdl check report must not claim business acceptance: implementation checks do not establish business acceptance.");
    if (report.claims && report.claims.externalVerification === 'verified') throw new Error("An rdl check report must not claim external verification.");
    // N04: `ok === true` alone is not delivery evidence. Re-derive the exact binding the
    // report certified (package identity, development input, generated file manifest,
    // checker identity, preview identity) against the bytes that are on disk right now.
    const freshness = verifyRdlDeliveryFreshness({ projectDir: this.#v2ProjectDir(), project, report });
    if (!freshness.ok) {
      const summary = describeFreshnessFailure(freshness);
      throw new Error(`rdl delivery evidence is stale (${freshness.reasons.length} items): ${summary}. Fix the failures and rerun run_rdl_hard_checks; do not deliver using an old report.`);
    }
  }

  v2Present(args = {}) {
    const summary = typeof args.summary === 'string' ? args.summary.trim() : '';
    if (!summary) throw new Error("summary must not be empty");
    const files = Array.isArray(args.files) ? args.files.map((item) => String(item)).slice(0, 50) : [];
    const projectDir = this.#v2ProjectDir();
    // T14：rdl 项目必须先有当前包绑定的生成物合同检查通过证据。
    this.#assertRdlDeliveryReady(this.#project());
    // P1e 覆盖门禁：IR/模块项目在 runtime 报告缺 active REQ 时拒绝 present（gate-3 的 coverage 0.38 教训）。
    try {
      const project = this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null;
      const enforceCoverage = String(process.env.AISEP_COVERAGE_GATE || '') !== 'off'
        && (fs.existsSync(path.join(projectDir, 'modules.json')) || fs.existsSync(path.join(projectDir, 'requirements-ir.json')));
      if (enforceCoverage) {
        const report = JSON.parse(fs.readFileSync(path.join(projectDir, 'runtime-verification.json'), 'utf8'));
        const missing = report && report.coverage && Array.isArray(report.coverage.missing) ? report.coverage.missing : [];
        if (missing.length) {
          throw new Error(`Requirements coverage is incomplete (missing ${missing.length} REQs: ${missing.slice(0, 8).join(", ")}${missing.length > 8 ? ", etc." : ''}). Complete implementation and data-req markers, rerun publish_preview/hard checks, then present. Do not deliver with incomplete coverage.`);
        }
      }
    } catch (err) {
      if (err instanceof Error && /Requirements coverage is incomplete|需求覆盖不完整/.test(err.message)) throw err;
      /* 读不到 runtime 报告时不阻断（旧项目/未跑硬检查由后续门槛处理） */
    }
    // P1e 可靠性守卫：验收记录因后续 publish 失效时，present 必须失败并提示重录，
    // 否则会出现「模型已 present、deliver-confirm 却 409」的收尾失败（fix-1 的 204-call 失败模式）。
    const requirementsMarkdown = this.workspace.readFile(this.projectId, 'requirements.md') || '';
    const acceptanceFile = readAcceptanceFile(projectDir);
    if (acceptanceFile && acceptanceFile.records && Object.keys(acceptanceFile.records).length) {
      const project = this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null;
      const currentRevision = project && project.previewRevision ? project.previewRevision : '';
      const state = computeRequirementAcceptance({
        requirementsMarkdown,
        acceptance: acceptanceFile,
        currentRevision,
        evidenceVerifier: (reqId, record) => verifyEvidenceScope({projectDir, scope: record && record.evidenceScope, requirementsMarkdown}),
      });
      const stale = Array.isArray(state.staleRecords) ? state.staleRecords : [];
      // 残留缺口（cost-auditor §12）：modules 为空时 record 守卫会跳过；null scope 若刚好写在当前
      // revision 上，stale 检测发现不了。present 必须显式拒绝，避免无证据范围的验收被当作可交付。
      const nullScoped = Object.entries(acceptanceFile.records)
        .filter(([, record]) => record && record.status === 'pass' && (!record.evidenceScope || typeof record.evidenceScope !== 'object'))
        .map(([id]) => id);
      // 仅对启用模块/IR 体系的项目强制；存量无模块项目保持旧行为。
      const enforceScope = String(process.env.AISEP_NULL_SCOPE_GATE || '') !== 'off'
        && (fs.existsSync(path.join(projectDir, 'modules.json')) || fs.existsSync(path.join(projectDir, 'requirements-ir.json')));
      if (nullScoped.length && enforceScope) {
        throw new Error(`Acceptance evidence is missing evidenceScope (${nullScoped.slice(0, 6).join(", ")}${nullScoped.length > 6 ? ", etc." : ''}). First use declare_modules to bind the REQs to modules, then rerecord with record_acceptance_batch. present is rejected to prevent delivery of acceptance without an evidence scope.`);
      }
      if (state.total > 0 && (stale.length || !state.complete)) {
        const ids = [...stale, ...(state.missingEvidence || []), ...(state.missingArtifacts || []), ...(state.missingAtomic || []), ...(state.missingAssertions || []), ...(state.failed || [])].slice(0, 6);
        throw new Error(`Acceptance records are not ready (${ids.join(", ")}${ids.length ? ", etc." : ''}). Acceptance evidence became stale after publish or is incomplete. Before present, use record_acceptance_batch to rerecord acceptance for the current revision with existing checks/screenshots; do not call present directly.`);
      }
    }
    this.events.append(this.projectId, this.runId, 'delivery_presented', { summary, files });
    return { ok: true, summary: "Delivery declared", data: { summary, files } };
  }

  v2TodoWrite(args = {}) {
    const items = Array.isArray(args.items) ? args.items : [];
    const normalized = items.slice(0, 30).map((item) => ({
      text: String((item && item.text) || '').slice(0, 300),
      status: ['pending', 'in_progress', 'completed'].includes(item && item.status) ? item.status : 'pending',
    })).filter((item) => item.text);
    this.events.append(this.projectId, this.runId, 'todo_updated', { items: normalized });
    const done = normalized.filter((item) => item.status === 'completed').length;
    return { ok: true, summary: `Plan updated (${done}/${normalized.length} complete)`, data: { items: normalized } };
  }

  v2WriteRequirements(args = {}) {
    this.#assertNotDeliveryLocked();
    // 模型偶尔把参数名写成工具名或 requirements；容错取第一个字符串值。
    const markdown = typeof args.markdown === 'string'
      ? args.markdown
      : (typeof args.content === 'string'
        ? args.content
        : (typeof args.requirements === 'string'
          ? args.requirements
          : Object.values(args || {}).find((value) => typeof value === 'string')));
    if (typeof markdown !== 'string') throw new Error("markdown must be a string");
    this.workspace.writeFile(this.projectId, 'requirements.md', markdown);
    const acceptance = readAcceptanceFile(this.#v2ProjectDir());
    const parsed = computeRequirementAcceptance({ requirementsMarkdown: markdown, acceptance });
    const reqCount = parsed.total;
    const missingCriteria = parsed.missingCriteria;
    return {
      ok: true,
      summary: missingCriteria.length
        ? `Updated requirements.md (${reqCount} REQs, ${missingCriteria.length} missing acceptance assertions: ${missingCriteria.slice(0, 5).join(", ")})`
        : `Updated requirements.md (${reqCount} REQs, all acceptance criteria present)`,
      data: {
        path: 'requirements.md',
        requirements: reqCount,
        missingCriteria,
        bytes: Buffer.byteLength(markdown, 'utf8'),
      },
    };
  }

  #v2AcceptanceArtifacts(raw, projectDir) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const value of raw.slice(0, 8)) {
      if (typeof value !== 'string' || !value.trim()) continue;
      const relative = value.trim().replace(/\\/g, '/');
      if (relative.startsWith('/') || relative.includes('..')) {
        throw new Error(`artifacts paths must be project-relative (received ${relative})`);
      }
      const candidates = [path.join(projectDir, relative), path.join(projectDir, 'workspace', relative)];
      const absolute = candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile());
      if (!absolute) {
        throw new Error(`Artifact file does not exist: ${relative}; first use browser_screenshot or write verification evidence, then provide a relative path such as checks/agent-03-conflict.png`);
      }
      const buffer = fs.readFileSync(absolute);
      out.push({
        path: relative,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
        bytes: buffer.length,
      });
    }
    return out;
  }

  #v2ProjectDir() {
    return this.store && typeof this.store.projectDir === 'function'
      ? this.store.projectDir(this.projectId)
      : this.workspace.dir(this.projectId);
  }

  v2IngestReferenceAssets(args = {}) {
    this.#assertNotDeliveryLocked();
    const pid = this.projectId;
    const name = String(args.name || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_-]{0,40}$/.test(name)) return this.#error("Invalid asset name: start with a lowercase letter and use only a-z0-9_-");
    const role = ['style', 'logo', 'content', 'layout', 'other'].includes(args.role) ? args.role : 'other';
    const attachments = Array.isArray(this.run && this.run.attachments) ? this.run.attachments : [];
    if (!attachments.length) return this.#error("No image was uploaded this turn; upload a reference image before calling ingest_reference_assets");
    const source = args.source === undefined || args.source === null ? '' : String(args.source).trim();
    let attachment = null;
    if (!source) attachment = attachments[attachments.length - 1];
    else if (/^\d+$/.test(source)) attachment = attachments[Number(source)];
    else attachment = attachments.find((item) => item && (item.id === source || item.name === source || item.url === source || (item.url && item.url.endsWith(source))));
    if (!attachment) return this.#error(`Attachment not found: ${source || "(defaults to the last image)"}`);
    const filename = decodeURIComponent(String(attachment.url || '').split('/').pop() || '');
    if (!/^[A-Za-z0-9_.-]+$/.test(filename)) return this.#error("Invalid attachment filename");
    const sourcePath = path.join(this.store.projectDir(pid), 'attachments', filename);
    if (!fs.existsSync(sourcePath)) return this.#error("The attachment file does not exist; upload it again");
    const mime = String(attachment.mime || '');
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : '';
    if (!ext) return this.#error(`Unsupported image type: ${mime || 'unknown'}`);
    const buffer = fs.readFileSync(sourcePath);
    if (buffer.length > 8 * 1024 * 1024) return this.#error("The image exceeds 8MB and cannot be used as an asset");
    const dir = path.join(this.workspace.dir(pid), 'assets');
    fs.mkdirSync(dir, { recursive: true });
    const relative = `assets/ref-${name}.${ext}`;
    fs.writeFileSync(path.join(this.workspace.dir(pid), relative), buffer);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    const manifestPath = path.join(this.workspace.dir(pid), 'assets', 'manifest.json');
    let manifest = { schema: 'aisep-assets/1', assets: [] };
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { manifest = { schema: 'aisep-assets/1', assets: [] }; }
    if (!Array.isArray(manifest.assets)) manifest.assets = [];
    const entry = { name, role, path: relative, mime, bytes: buffer.length, sha256, note: String(args.note || '').trim().slice(0, 300), source: 'user-upload', createdAt: new Date().toISOString() };
    const existingIndex = manifest.assets.findIndex((item) => item && item.name === name);
    if (existingIndex >= 0) manifest.assets[existingIndex] = entry; else manifest.assets.push(entry);
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
    return {
      ok: true,
      summary: `Imported reference asset ${relative} (role=${role}, ${Math.round(buffer.length / 1024)}KB)`,
      data: {
        path: relative,
        manifest: 'assets/manifest.json',
        role,
        sha256,
        usage: `Reference it in HTML/CSS with the relative path ${relative} (offline); record reference-to-design-decision mappings in design.md; do not use external links.`,
      },
    };
  }

  v2ExtractReferencePalette(args = {}) {
    this.#assertNotDeliveryLocked();
    const pid = this.projectId;
    const assetsDir = path.join(this.workspace.dir(pid), 'assets');
    const manifestPath = path.join(assetsDir, 'manifest.json');
    let manifest = null;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { manifest = null; }
    if (!manifest || !Array.isArray(manifest.assets) || !manifest.assets.length) {
      return this.#error("No reference assets exist yet; first import a reference image with ingest_reference_assets");
    }
    const key = String(args.asset || '').trim();
    const asset = key
      ? manifest.assets.find((item) => item && (item.name === key || item.path === key || item.path.endsWith(key)))
      : manifest.assets[manifest.assets.length - 1];
    if (!asset || !asset.path) return this.#error(`Asset not found: ${key || "(last asset)"}`);
    if (!/\.png$/i.test(asset.path)) return this.#error("Palette extraction currently supports PNG references only; upload a PNG or convert the image and retry");
    const absolute = path.join(this.workspace.dir(pid), asset.path);
    if (!fs.existsSync(absolute)) return this.#error(`Asset file does not exist: ${asset.path}`);
    const buffer = fs.readFileSync(absolute);
    let tokens;
    try { tokens = paletteToTokens(asset.path, buffer); } catch (error) { return this.#error(`Palette extraction failed: ${(error && error.message) || error}`); }
    const maxColors = Math.max(2, Math.min(12, Number(args.maxColors) || 6));
    tokens.palette = tokens.palette.slice(0, maxColors);
    const tokensPath = path.join(assetsDir, 'tokens.json');
    fs.writeFileSync(tokensPath, JSON.stringify(tokens, null, 2), 'utf8');
    const vars = tokens.palette.map((color, index) => `--brand-${index + 1}: ${color.hex};`).join(' ');
    return {
      ok: true,
      summary: `Extracted ${tokens.palette.length} primary colors (dominant ${tokens.dominant} / accent ${tokens.accent}), saved to assets/tokens.json`,
      data: {
        tokens: 'assets/tokens.json',
        dominant: tokens.dominant,
        accent: tokens.accent,
        brightness: tokens.brightness,
        palette: tokens.palette,
        cssVars: vars,
        usage: "Use the extracted color variables/hex values in styles.css to match the reference brand colors; do not add external images or fonts.",
      },
    };
  }

  v2WritePlan(args = {}) {
    this.#assertNotDeliveryLocked();
    const project = this.#project();
    // T14：rdl 项目的计划必须由当前开发输入确定性派生，不能从 Markdown 另推一套业务答案。
    if (isRdlProject(project)) {
      let markdown;
      try {
        markdown = buildRdlPlanMarkdown(this.#v2ProjectDir(), project);
      } catch (error) {
        return this.#error(`[write_plan] ${String((error && error.message) || error).slice(0, 400)}`);
      }
      writePlan(this.#v2ProjectDir(), markdown);
      return {
        ok: true,
        summary: "PLAN.md was generated deterministically from the current development input and bound to the package identity. rdl mode does not accept a separately handwritten business plan.",
        data: { path: 'PLAN.md', mode: 'rdl', source: 'development-input', bytes: Buffer.byteLength(markdown, 'utf8') },
      };
    }
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    if (!content) return this.#error("content must not be empty");
    const issues = validatePlanMarkdown(content);
    if (issues.length) return this.#error(`PLAN.md validation failed: ${issues.slice(0, 4).join("; ")}`);
    writePlan(this.#v2ProjectDir(), content + (content.endsWith('\n') ? '' : '\n'));
    return { ok: true, summary: "PLAN.md was written; next call review_plan for independent review, then ask_user for plan approval", data: { path: 'PLAN.md', bytes: Buffer.byteLength(content, 'utf8') } };
  }

  v2Skill(args = {}) {
    const name = String(args.name || '').trim().toLowerCase();
    const skill = readSkill({ workspaceDir: this.workspace.dir(this.projectId), name });
    if (!skill) return this.#error(`Skill not found: ${name || "(empty)"}; see the system-prompt catalog for available skills`);
    return { ok: true, summary: `Loaded skill ${skill.name} (${skill.body.length} characters)`, data: { name: skill.name, description: skill.description, content: skill.body } };
  }

  async v2WriteDomainCandidate(args = {}) {
    const saved = await saveProjectDomainCandidate(this.#v2ProjectDir(), args.content);
    return { ok: true, summary: `New-architecture candidate saved: ${saved.revision}; compilation ${saved.readiness}, ${saved.diagnostics.length} diagnostics; execution not_run`, data: saved };
  }

  v2ReadRequirementsModel(args = {}) {
    try { return {ok:true,summary:"Bounded context for the general requirements DSL",data:readRequirementsContext(this.#v2ProjectDir(),args)}; }
    catch(error){return {ok:false,summary:`[read_requirements_model] ${error.message}`.slice(0,500),data:{error:error.code??'REQUIREMENTS_ACTION_FAILED',diagnostics:error.diagnostics??[],diagnosticCount:error.diagnosticCount??0,diagnosticsTruncated:error.diagnosticsTruncated??false}};}
  }

  async v2PatchRequirementsModel(args = {}) {
    try {
      if(!REQUIREMENTS_MODEL_TOOL_ACTIONS.includes(args?.action))return this.#error("The general requirements model only allows candidate initialization, patching, composed-specification migration, or candidate validation");
      const result=await performRequirementsAction(this.#v2ProjectDir(),args,{trustedUser:false});
      try{this.#append('requirements_model',{revision:result.revision,action:args.action});}catch{}
      return {ok:true,summary:`General requirements candidate saved (revision ${result.revision}${result.result?.stage?`, stage ${result.result.stage}`:''}); awaiting human review`,data:readRequirementsContext(this.#v2ProjectDir())};
    } catch(error){return {ok:false,summary:`[patch_requirements_model] ${error.message}`.slice(0,500),data:{error:error.code??'REQUIREMENTS_ACTION_FAILED',diagnostics:error.diagnostics??[],diagnosticCount:error.diagnosticCount??0,diagnosticsTruncated:error.diagnosticsTruncated??false}};}
  }

  // -------------------------------------------------------------------------
  // T14：rdl 模式工具（消费已验证包 / 读开发输入 / 执行生成物合同硬检查）
  // -------------------------------------------------------------------------

  async v2ConsumeRequirementsPackage(args = {}) {
    const project = this.#project();
    if (!isRdlProject(project)) {
      return this.#error("consume_requirements_package requires explicit rdl project mode. First adopt the current specification identity and enable rdl mode through a trusted entry point; the model cannot enable it.");
    }
    if (args && typeof args === 'object' && Object.keys(args).length) return this.#error("consume_requirements_package does not accept arguments");
    const projectDir = this.#v2ProjectDir();
    if (project.rdlMode?.packageIdentity?.source === 'confirmed-space-release') {
      try {
        const {developmentInput} = readAdoptedSpaceDevelopmentSource(projectDir, project.rdlMode.packageIdentity);
        const written = writeDevelopmentInput(projectDir, developmentInput);
        setProjectRdlMode(this.store, this.projectId, {packageIdentity:developmentInput.packageIdentity, developmentInputHash:written.sha256});
        return {ok:true, summary:`Regenerated ${developmentInput.tasks.length} development tasks from the current adopted requirements release.`,
          data:{packageIdentity:developmentInput.packageIdentity, developmentInput:{path:written.relativePath, sha256:written.sha256, inputHash:developmentInput.inputHash},
            artifacts:[written.relativePath], tasks:developmentInput.tasks, gaps:developmentInput.gaps, claims:developmentInput.claims,
            next:"Generate the plan with write_plan({fromDevelopmentInput:true}); read exact contracts with read_rdl_package_semantics, implement, then run run_rdl_hard_checks."}};
      } catch (error) {
        return {ok:false, summary:`The adopted requirements release cannot be consumed: ${error.message}`, data:{error:error.code ?? 'REQUIREMENTS_RELEASE_INVALID'}};
      }
    }
    let current;
    try {
      current = getCurrentRequirementsPins(projectDir);
    } catch (error) {
      return this.#error(`Cannot compute trusted current pins: ${String((error && error.message) || error).slice(0, 300)}`);
    }
    if (!current || current.composed !== true) {
      return { ok: false, summary: `The current project has no consumable composed specification (stage=${current?.stage || 'legacy'}); development input cannot be generated.`, data: { error: 'REQUIREMENTS_COMPOSITION_REQUIRED', blockers: current?.developmentRelease?.blockers || [] } };
    }
    if (current.developmentRelease?.allowed !== true) {
      return {
        ok: false,
        summary: `The current package is not cleared for development: ${(current.developmentRelease?.blockers || []).map((item) => item.code).slice(0, 5).join(',') || "stage/approval/run/gates are not all satisfied"}; consumption is blocked.`,
        data: { error: 'REQUIREMENTS_NOT_RELEASABLE', stage: current.stage, blockers: current.developmentRelease?.blockers || [] },
      };
    }
    let consumer;
    let written;
    let developmentInput;
    try {
      const download = readRequirementsPackageDownload(projectDir);
      const bytes = fs.readFileSync(download.bundle.fileEvidence.filePath);
      const pkg = JSON.parse(bytes.toString('utf8'));
      consumer = consumeRequirementsPackageV4(pkg, { expectedPins: current.pins });
      if (consumer.ok !== true) {
        return { ok: false, summary: `Package consumer rejected: ${consumer.code}; development input cannot be generated.`, data: { error: consumer.code, blockers: consumer.blockers || [], diagnostics: consumer.diagnostics || [] } };
      }
      developmentInput = buildDevelopmentInput({ consumedPackage: consumer });
      written = writeDevelopmentInput(projectDir, developmentInput);
      setProjectRdlMode(this.store, this.projectId, {
        packageIdentity: developmentInput.packageIdentity,
        developmentInputPath: written.relativePath,
        developmentInputHash: written.sha256,
      });
    } catch (error) {
      return this.#error(`[consume_requirements_package] ${String((error && error.message) || error).slice(0, 400)}`);
    }
    try {
      this.#append('requirements_package_consumed', {
        packageId: developmentInput.packageIdentity.packageId,
        revision: developmentInput.packageIdentity.revision,
        specHash: developmentInput.packageIdentity.specHash,
        developmentInputPath: written.relativePath,
        developmentInputSha256: written.sha256,
        developmentInputHash: developmentInput.inputHash,
        tasks: developmentInput.tasks.length,
        contractBindings: developmentInput.contractBindings.length,
        acceptanceBindings: developmentInput.acceptanceBindings.length,
        gaps: developmentInput.gaps.map((gap) => gap.code),
        artifactPath: written.relativePath,
      });
    } catch { /* 状态已持久化，事件失败不否定消费 */ }
    return {
      ok: true,
      summary: `Consumed the current verified package read-only and generated development input: ${developmentInput.tasks.length} tasks, ${developmentInput.contractBindings.length} contract bindings, ${developmentInput.acceptanceBindings.length} independent acceptance bindings.`,
      data: {
        readOnly: true,
        packageIdentity: {
          packageId: developmentInput.packageIdentity.packageId,
          revision: developmentInput.packageIdentity.revision,
          stage: developmentInput.packageIdentity.stage,
          specHash: developmentInput.packageIdentity.specHash,
        },
        developmentInput: { path: written.relativePath, sha256: written.sha256, inputHash: developmentInput.inputHash },
        artifactPath: written.relativePath,
        artifacts: [written.relativePath],
        tasks: developmentInput.tasks.map((task) => ({ id: task.id, title: task.title, checkIds: task.checkIds.length })),
        contractBindings: developmentInput.contractBindings.map((binding) => ({ id: binding.id, requirementObjectId: binding.requirementObjectId, artifactPath: binding.artifactPath, entryPoint: binding.entryPoint, checkIds: binding.checkIds, bindingHash: binding.bindingHash })),
        acceptanceBindings: developmentInput.acceptanceBindings.map((binding) => ({ id: binding.id, scenarioId: binding.scenarioId, checkIds: binding.checkIds, bindingHash: binding.bindingHash })),
        gaps: developmentInput.gaps.map((gap) => ({ code: gap.code, message: gap.message })),
        claims: developmentInput.claims,
        next: "Generate the plan with write_plan({fromDevelopmentInput:true}); after implementation, write the generated-application contract under workspace/rdl/generated/, then run run_rdl_hard_checks.",
      },
    };
  }

  #v2CurrentTaskPlan() {
    const project = this.#project();
    if (!isRdlProject(project) || project.rdlMode?.packageIdentity?.source !== 'confirmed-space-release') {
      throw Object.assign(new Error('Confirm and adopt a current requirements release before reading semantic tasks.'), {code: 'TASK_PLAN_ADOPTION_REQUIRED'});
    }
    const {source, record} = readCurrentDevelopmentInput(this.#v2ProjectDir(), project);
    return buildDevelopmentTaskPlan({developmentInput: record.input, specification: source.package.specification, current: true});
  }

  v2ReadRdlTaskPlan(args = {}) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['view', 'offset', 'limit'].includes(key))) return this.#error('Task-plan reads accept only view, offset and limit.');
    const view = args.view ?? 'summary', offset = args.offset ?? 0, limit = args.limit ?? 4000;
    if (!['summary', 'page'].includes(view) || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 8000 || (view === 'summary' && ['offset', 'limit'].some(key => Object.hasOwn(args, key)))) return this.#error('Use summary without page bounds, or page with a nonnegative offset and limit 1..8000.');
    try {
      const plan = this.#v2CurrentTaskPlan();
      if (view === 'summary') {
        const index = readDevelopmentTaskPlan({plan});
        // Dense dependency arrays belong to exact task reads and lossless graph
        // pages. Keep every navigation row when the compact index fits.
        const data = {...index, schema: 'aisep-rdl-task-plan-read/1', executesNothing: true, view,
          tasks: index.tasks.map(({predecessorIds, successorIds, checkIds, ...entry}) => ({...entry,
            predecessorCount: predecessorIds.length, successorCount: successorIds.length, checkCount: checkIds.length})),
          taskIndexOmitted: false,
          details: {task: {tool: 'read_rdl_task', guidance: 'Use an exact taskId and includeDependencies:true for complete task declarations and neighbors.'},
            graph: {tool: 'read_rdl_task_plan', args: {view: 'page', offset: 0, limit: 4000}},
            guidance: 'Concatenate graph page json in order, following nextOffset until null. Pages preserve complete task rows and dependencies.'}};
        const result = boundedRdlReadResult('Read-only semantic task index for the exact adopted DSL.', data);
        if (result.ok) return result;
        return boundedRdlReadResult('Read-only task identity; the compact index requires lossless graph paging.', {...data,
          tasks: [], taskIndexOmitted: true,
          omissionReason: 'The complete compact task index exceeds the fixed read envelope. No partial index is returned; use details.graph and follow every page.'});
      }
      const encoded = JSON.stringify(plan);
      if (offset > encoded.length) return this.#error('offset exceeds the task-plan length.');
      const end = Math.min(encoded.length, offset + limit);
      return boundedRdlReadResult('Exact read-only task-plan JSON fragment.', {schema: 'aisep-rdl-task-plan-read/1', source: plan.source, planHash: plan.planHash, readOnly: true, executesNothing: true, view, encoding: 'json-fragment', offset, limit, nextOffset: end < encoded.length ? end : null, totalChars: encoded.length, json: encoded.slice(offset, end)});
    } catch (error) {return {ok: false, summary: error.message, data: {error: error.code ?? 'TASK_PLAN_UNAVAILABLE'}};}
  }

  v2ReadRdlTask(args = {}) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !['taskId', 'includeDependencies'].includes(key)) || typeof args.taskId !== 'string' || !args.taskId.trim() || (Object.hasOwn(args, 'includeDependencies') && typeof args.includeDependencies !== 'boolean')) return this.#error('Supply an exact taskId and optional includeDependencies boolean.');
    try {
      const plan = this.#v2CurrentTaskPlan();
      return boundedRdlReadResult('Exact read-only task and prerequisite selection.', {...readDevelopmentTaskPlan({plan, taskId: args.taskId}), executesNothing: true, selection: selectDevelopmentTasks({plan, taskIds: [args.taskId], includeDependencies: args.includeDependencies ?? true})});
    } catch (error) {return {ok: false, summary: error.message, data: {error: error.code ?? 'TASK_PLAN_UNAVAILABLE'}};}
  }

  v2ReadRdlPackageSemantics(args = {}) {
    const project = this.#project();
    if (!isRdlProject(project)) return this.#error("read_rdl_package_semantics requires explicit rdl project mode");
    const object = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const allowed = ['kind', 'id', 'offset', 'limit'];
    const unknown = Object.keys(object).filter((key) => !allowed.includes(key));
    if (unknown.length) return this.#error(`read_rdl_package_semantics does not accept field ${unknown[0]}`);
    const kinds = ['action', 'query', 'entity', 'scenario', 'bindings', 'role', 'acceptance', 'goal'];
    if (!kinds.includes(object.kind)) return this.#error(`kind must be ${kinds.join('|')}`);
    const offset = object.offset === undefined ? 0 : object.offset;
    const limit = object.limit === undefined ? 4000 : object.limit;
    if (!Number.isSafeInteger(offset) || offset < 0) return this.#error("offset must be a nonnegative safe integer");
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > RDL_READ_PAGE_MAX_CHARS) return this.#error(`limit must be 1..${RDL_READ_PAGE_MAX_CHARS}`);
    const projectDir = this.#v2ProjectDir();
    // Authoritative identity: current trusted pins, then an independent re-verification of the
    // exact package bytes. A stale or unapproved package never yields semantics.
    let pins;
    let pkg;
    let adoptedSpecification;
    if (project.rdlMode?.packageIdentity?.source === 'confirmed-space-release') {
      try {
        const source = readAdoptedSpaceDevelopmentSource(projectDir, project.rdlMode.packageIdentity);
        pkg = source.package;
        adoptedSpecification = projectReleaseDevelopmentSpecification(pkg.specification, source.bundle.scope);
      } catch (error) {
        return {ok:false, summary:`The adopted requirements release cannot be read: ${error.message}`, data:{error:error.code ?? 'REQUIREMENTS_RELEASE_INVALID'}};
      }
    } else {
    pins = getCurrentRequirementsPins(projectDir);
    if (pins.composed !== true) return { ok: false, summary: "The current project has no composed specification package", data: { error: 'COMPOSITION_REQUIRED' } };
    let bundle;
    try { bundle = readRequirementsPackageDownload(projectDir).bundle; } catch (error) { return { ok: false, summary: `Package-byte evidence inspection failed: ${error.code ?? error.message}`, data: { error: 'PACKAGE_EVIDENCE_UNAVAILABLE', code: error.code ?? null } }; }
    pkg = JSON.parse(fs.readFileSync(bundle.fileEvidence.filePath, 'utf8'));
    const verification = verifyRequirementsPackageV4(pkg, { expectedPins: pins.pins });
    if (verification.ready !== true) {
      return { ok: false, summary: `The current package cannot be used for development (${verification.status}); fix the blockers and export again`, data: { error: 'PACKAGE_NOT_READY', status: verification.status, blockers: (verification.blockers ?? []).map((item) => item.code).slice(0, 12) } };
    }
    }
    const specification = adoptedSpecification ?? pkg.specification ?? {};
    const model = specification.model ?? {};
    const source = object.kind === 'action' ? model.actions
      : object.kind === 'entity' ? model.entities
        : object.kind === 'role' ? model.roles
          : object.kind === 'acceptance' ? model.acceptance
            : object.kind === 'goal' ? model.goals
              : object.kind === 'query' ? (specification.queryModule?.queries ?? [])
                : object.kind === 'scenario' ? (specification.scenarios ?? [])
                  : (specification.presentationBindings ?? []);
    const entries = Array.isArray(source) ? source : [];
    const selected = typeof object.id === 'string' && object.id ? entries.filter((item) => item && item.id === object.id) : entries;
    if (!selected.length) return { ok: false, summary: `${object.kind} ${String(object.id ?? '')} is not in the verified package`, data: { error: 'OBJECT_UNKNOWN', kind: object.kind, id: object.id ?? null } };
    const encoded = JSON.stringify(selected);
    const end = Math.min(encoded.length, offset + limit);
    if (offset > encoded.length) return this.#error("offset exceeds the length of this semantic segment");
    return boundedRdlReadResult(
      `Verified package semantics: ${object.kind} ${selected.length} objects (read-only, pkg ${String(pkg.packageId)}).`,
      {
        schema: 'aisep-rdl-package-semantics/1',
        readOnly: true,
        approvesNothing: false,
        packageIdentity: project.rdlMode?.packageIdentity?.source === 'confirmed-space-release'
          ? project.rdlMode.packageIdentity : { packageId: pkg.packageId ?? null, specHash: pins.specHash, revision: pkg.revision ?? null },
        kind: object.kind,
        id: object.id ?? null,
        total: selected.length,
        encoding: 'json-fragment',
        offset,
        limit,
        nextOffset: end < encoded.length ? end : null,
        totalChars: encoded.length,
        json: encoded.slice(offset, end),
        note: 'Exact declarations from independently re-verified package bytes. Reading them is not an approval, an acceptance or an implementation check.',
      },
    );
  }

  v2ReadRdlDevelopmentInput(args = {}) {
    const project = this.#project();
    if (!isRdlProject(project)) return this.#error("read_rdl_development_input requires explicit rdl project mode");
    if (!args || typeof args !== 'object' || Array.isArray(args)) return this.#error('Arguments must be an object.');
    const unknown = Object.keys(args).filter(key => !['view', 'section', 'offset', 'limit'].includes(key));
    if (unknown.length) return this.#error(`read_rdl_development_input does not accept ${unknown[0]}`);
    const legacy = Object.keys(args).length === 0;
    if (!legacy && !['summary', 'page'].includes(args.view)) return this.#error('view must be summary or page.');
    if (args.view === 'summary' && ['section', 'offset', 'limit'].some(key => Object.hasOwn(args, key))) {
      return this.#error('section, offset and limit are only accepted with view="page".');
    }
    const section = args.section ?? 'document';
    const offset = args.offset ?? 0;
    const limit = args.limit ?? 4000;
    if (args.view === 'page') {
      if (!RDL_INPUT_PAGE_SECTIONS.includes(section)) return this.#error('Unknown development-input section.');
      if (!Number.isSafeInteger(offset) || offset < 0) return this.#error('offset must be a nonnegative safe integer.');
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > RDL_READ_PAGE_MAX_CHARS) return this.#error(`limit must be 1..${RDL_READ_PAGE_MAX_CHARS}`);
    }
    const projectDir = this.#v2ProjectDir();
    let record = readDevelopmentInput(projectDir);
    if (!record.input) {
      return { ok: false, summary: `The current project has no development input (${record.relativePath}, ${record.error}); first call consume_requirements_package.`, data: { error: record.error, path: record.relativePath } };
    }
    if (project.rdlMode.packageIdentity?.source === 'confirmed-space-release') {
      // Legacy callers keep their response shape, never a stale-source bypass.
      try { record = readCurrentDevelopmentInput(projectDir, project).record; }
      catch (error) { return { ok: false, summary: error.message, data: { error: error.code ?? 'DEVELOPMENT_INPUT_STALE' } }; }
    } else if (!legacy && record.sha256 !== project.rdlMode.developmentInputHash) {
      return { ok: false, summary: 'The development input bytes no longer match the adopted input.', data: { error: 'DEVELOPMENT_INPUT_STALE' } };
    }
    const input = record.input;
    const developmentInput = { path: record.relativePath, sha256: record.sha256, inputHash: input.inputHash };
    if (args.view === 'summary') {
      return boundedRdlReadResult('Read-only development-input index. Use section pages for exact declarations.', {
        schema: input.schema, readOnly: true, view: 'summary', developmentInput,
        packageIdentity: Object.fromEntries(['packageId', 'revision', 'specHash', 'source', 'releaseHash', 'baselineId']
          .filter(key => Object.hasOwn(input.packageIdentity, key)).map(key => [key, input.packageIdentity[key]])),
        counts: Object.fromEntries(['tasks', 'contractBindings', 'acceptanceBindings', 'qualityContracts', 'gaps']
          .map(key => [key, Array.isArray(input[key]) ? input[key].length : 0])),
        sections: RDL_INPUT_PAGE_SECTIONS,
        next: { tool: 'read_rdl_development_input', arguments: { view: 'page', section: 'packageIdentity', offset: 0, limit: 4000 } },
      });
    }
    if (args.view === 'page') {
      const encoded = JSON.stringify(section === 'document' ? input : input[section]);
      if (typeof encoded !== 'string') return this.#error('The requested development-input section is unavailable.');
      if (offset > encoded.length) return this.#error('offset exceeds the development-input section length.');
      const end = Math.min(encoded.length, offset + limit);
      return boundedRdlReadResult(`Read-only development-input section: ${section}.`, {
        schema: 'aisep-rdl-development-input-page/1', inputSchema: input.schema,
        readOnly: true, view: 'page', section, developmentInput,
        encoding: 'json-fragment', offset, limit, nextOffset: end < encoded.length ? end : null,
        totalChars: encoded.length, json: encoded.slice(offset, end),
      });
    }
    return {
      ok: true,
      summary: `Development input: ${input.tasks.length} tasks, ${input.contractBindings.length} contract bindings, ${input.acceptanceBindings.length} acceptance bindings (read-only derivation).`,
      data: {
        schema: input.schema,
        readOnly: true,
        authority: input.authority,
        packageIdentity: input.packageIdentity,
        developmentInput,
        tasks: input.tasks,
        contractBindings: input.contractBindings,
        acceptanceBindings: input.acceptanceBindings,
        qualityContracts: input.qualityContracts,
        gaps: input.gaps,
        claims: input.claims,
      },
    };
  }

  async v2RunRdlHardChecks(args = {}) {
    const project = this.#project();
    if (!isRdlProject(project)) return this.#error("run_rdl_hard_checks requires explicit rdl project mode");
    if (args && typeof args === 'object' && Object.keys(args).length) return this.#error("run_rdl_hard_checks does not accept arguments");
    const projectDir = this.#v2ProjectDir();
    const workspaceDir = this.workspace && typeof this.workspace.dir === 'function'
      ? this.workspace.dir(this.projectId)
      : path.join(projectDir, 'workspace');
    let report;
    try {
      if (this.rdlCheckRunner) {
        // 注入的 runner 只允许调用**同一个**正式检查器；报告与事件封装保持原样。
        // 用途：Demo 把检查放进异步子进程，长检查期间 HTTP 进程仍能响应 GET。
        report = await this.rdlCheckRunner({ projectDir, workspaceDir, projectMeta: project });
      } else {
        const checksModule = await import('./engine2/hard-checks.mjs');
        report = checksModule.runRdlDevelopmentChecks({ projectDir, workspaceDir, projectMeta: project });
      }
    } catch (error) {
      return this.#error(`[run_rdl_hard_checks] ${String((error && error.message) || error).slice(0, 500)}`);
    }
    try {
      this.#append('rdl_checks', {
        ok: report.ok === true,
        specHash: report.metrics?.developmentInput?.specHash ?? null,
        checks: report.checks.length,
        failed: report.checks.filter((check) => check.level === 'fail').length,
        artifactPath: report.evidencePath ?? RDL_CHECKS_RELATIVE_PATH,
        artifactSha256: report.evidenceSha256 ?? null,
        gaps: (report.gaps || []).map((gap) => gap.code),
      });
    } catch { /* 证据已落盘，事件失败不否定报告 */ }
    const failed = report.checks.filter((check) => check.level === 'fail');
    return {
      ok: report.ok === true,
      summary: report.ok === true
        ? `RDL generated-application checks passed (${report.metrics?.scenarios?.passed ?? 0} independent scenarios, ${report.metrics?.bindings?.verified ?? 0} bindings executed/verified through real entry points).`
        : `RDL generated-application checks failed: ${failed.length} failures (${failed.slice(0, 4).map((check) => check.id).join(',')}).`,
      data: {
        ok: report.ok === true,
        checks: report.checks,
        metrics: report.metrics,
        gaps: report.gaps,
        claims: report.claims,
        artifactPath: report.evidencePath ?? RDL_CHECKS_RELATIVE_PATH,
        artifactSha256: report.evidenceSha256 ?? null,
      },
    };
  }

  v2ReadRequirementInteraction(args = {}) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) {
      return this.#error("read_requirement_interaction does not accept arguments");
    }
    const data = readInteraction(this.#v2ProjectDir());
    return { ok: true, summary: data.interaction.initialized ? `Read interactive requirements (revision ${data.interaction.revision}, ${data.interaction.nodes.length} nodes)` : "Interactive requirements are not initialized; import the current requirements IR to begin exploration", data };
  }

  async v2PatchRequirementInteraction(args = {}) {
    if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args.action !== 'string') {
      return { ok: false, summary: "patch_requirement_interaction requires action and expectedRevision", data: { error: 'INTERACTION_INPUT_INVALID' } };
    }
    if (!INTERACTION_MODEL_ACTIONS.includes(args.action)) {
      return { ok: false, summary: "This operation requires a real user entry point; the model may only propose candidate interpretations, not record human decisions or execute the prototype", data: { error: 'INTERACTION_FORBIDDEN' } };
    }
    try {
      const data = await performInteractionAction(this.#v2ProjectDir(), args, { trustedUser: false });
      try { this.#append('requirement_interaction', { action: args.action, revision: data.interaction.revision, ...(args.nodeId ? { nodeId: args.nodeId } : {}) }); } catch { /* 状态已持久化，事件故障不否定操作 */ }
      return { ok: true, summary: `Interactive requirements ${args.action} saved (revision ${data.interaction.revision}); exploration and formal adoption remain separate`, data };
    } catch (error) {
      return { ok: false, summary: `[patch_requirement_interaction] ${error.message}`, data: { error: error.code || 'INTERACTION_FAILED' } };
    }
  }

  async v2ProjectRequirementDomain(args = {}) {
    const projectDir = this.#v2ProjectDir();
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some((key) => key !== 'profile')) {
      return this.#error("project_requirement_domain only accepts the profile argument");
    }
    const profile = args.profile === undefined ? 'quotation' : String(args.profile);
    if (!['quotation', 'inventory'].includes(profile)) return this.#error(`Unsupported projection profile: ${profile} (only quotation / inventory are supported)`);
    let raw;
    try { raw = fs.readFileSync(path.join(projectDir, 'requirements-ir.json')); } catch { return this.#error("requirements-ir.json does not exist; first write requirements IR with write_requirements_ir"); }
    let ir;
    try { ir = JSON.parse(raw.toString('utf8')); } catch { return this.#error("requirements-ir.json is not valid JSON; call write_requirements_ir again"); }
    const frozenHash = typeof ir.frozenHash === 'string' ? ir.frozenHash : '';
    if (!/^[a-f0-9]{64}$/.test(frozenHash)) return this.#error("Requirements IR is not frozen: project_requirement_domain only accepts frozen IR. First call freeze_requirements_ir or allow its automatic projection");
    let projected;
    try {
      projected = await projectFrozenRequirementCandidate(projectDir, { requirementIrRaw: raw, frozenHash, frozenAt: typeof ir.frozenAt === 'string' ? ir.frozenAt : null, generatedAt: new Date().toISOString(), profile });
    } catch (error) {
      return this.#error(`[project_requirement_domain] ${error && error.message ? error.message : String(error)}`);
    }
    const diagnostics = compactDslDiagnostics(projected.diagnostics);
    if (projected.status !== 'candidate_saved') {
      return { ok: false, summary: `DSL projection produced no candidate (${projected.status}); no candidate was fabricated`, data: { error: 'projection-blocked', requirementIrHash: frozenHash, profile, diagnostics } };
    }
    const payload = {
      candidateRevision: projected.candidateRevision,
      requirementIrHash: frozenHash,
      profile: projected.profile || profile,
      readiness: projected.readiness,
      readinessKind: 'technical_fixture_compilation',
      semanticDeliveryReady: false,
      businessGuardSlots: profile === 'quotation' ? [{id:'quotation.customer-acceptance/1',commandId:'quote.convert',policies:['accepted-only','accepted-or-pending']}] : [],
      coverageSummary: projected.coverageSummary ?? null,
      gaps: compactDslGaps(projected.gaps ?? (projected.projected && projected.projected.gaps)),
      diagnostics,
    };
    try { this.#append('dsl_projection', { ...payload, frozenHash }); } catch { /* 事件写入失败不影响候选 */ }
    return {
      ok: true,
      summary: `DSL projection candidate saved (${payload.profile}): ${projected.candidateRevision} (readiness ${projected.readiness}, coverage ${payload.coverageSummary && payload.coverageSummary.total != null ? payload.coverageSummary.total : '?'} REQs, explicit gaps: ${payload.gaps.length})`,
      data: payload,
    };
  }

  async v2PatchDomainCandidate(args = {}) {
    const projectDir = this.#v2ProjectDir();
    const allowed = ['candidateRevision', 'baseCandidateHash', 'patches', 'note'];
    if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some((key) => !allowed.includes(key))) {
      return this.#error("patch_domain_candidate only accepts candidateRevision/baseCandidateHash/patches/note");
    }
    const candidateRevision = String(args.candidateRevision || '');
    const baseCandidateHash = String(args.baseCandidateHash || '');
    if (!/^candidate-[a-f0-9-]{36}$/.test(candidateRevision)) return this.#error("Invalid candidateRevision: use the exact candidate revision returned by project_requirement_domain");
    if (!/^[a-f0-9]{64}$/.test(baseCandidateHash)) return this.#error("Invalid baseCandidateHash: provide the current candidate semantic hash (64 hex characters)");
    const patches = args.patches;
    if (!Array.isArray(patches) || patches.length < 1 || patches.length > 32) return this.#error("patches must be an array of 1–32 items");
    const workspace = createProjectWorkspace({ projectDir });
    if (workspace.view().initialized && (!workspace.view().projection || workspace.view().scope?.mode !== 'fixture')) {
      return this.#error("Patching only supports shadow or fixture projections; controlled projects require an independent adoption workflow.");
    }
    let record;
    try { record = readDomainCandidate(projectDir, candidateRevision); } catch (error) { return this.#error(`[patch_domain_candidate] Failed to read candidate: ${error.message}`); }
    let candidate;
    try { candidate = JSON.parse(record.raw); } catch { return this.#error("Candidate raw JSON cannot be parsed (original is corrupt); project again"); }
    const patchProfile = candidate?.domain?.annotations?.projection?.profile?.id;
    if (typeof patchProfile === 'string' && patchProfile !== 'quotation') return this.#error(`Restricted patches currently support only the quotation profile; ${patchProfile} second-domain patching is outside this round's scope`);
    const currentHash = dslHash(candidate);
    if (currentHash !== baseCandidateHash) {
      return { ok: false, summary: "baseCandidateHash does not match the current candidate: it is stale. Call project_requirement_domain again for the latest candidate", data: { error: 'PATCH_BASE_STALE', candidateRevision, currentHash } };
    }
    let raw;
    try { raw = fs.readFileSync(path.join(projectDir, 'requirements-ir.json')); } catch { return this.#error("requirements-ir.json is missing; patch sources cannot be validated"); }
    let ir;
    try { ir = JSON.parse(raw.toString('utf8')); } catch { return this.#error("requirements-ir.json cannot be parsed"); }
    const frozenHash = typeof ir.frozenHash === 'string' ? ir.frozenHash : '';
    if (!/^[a-f0-9]{64}$/.test(frozenHash)) return this.#error("Requirements IR is not frozen: patching requires deterministic validation against frozen IR");
    if (record.provenance && record.provenance.requirementIrHash !== frozenHash) {
      return { ok: false, summary: "Candidate provenance is not the current frozen IR; project again before patching", data: { error: 'PATCH_PROVENANCE_STALE', pinned: record.provenance.requirementIrHash || null, current: frozenHash } };
    }
    let applySemanticPatch;
    try { ({ applySemanticPatch } = await import('./dsl/projection/patch.mjs')); } catch (error) { return this.#error(`The restricted patch module is unavailable: ${error.message}`); }
    const profileConfig = readProjectionProfileConfig();
    let patched;
    try { patched = applySemanticPatch(candidate, patches, { frozenHash, requirementIrRaw: raw, profileConfig }); } catch (error) { return this.#error(`[patch_domain_candidate] ${error && error.message ? error.message : String(error)}`); }
    const diagnostics = compactDslDiagnostics([...(patched.diagnostics || []), ...(patched.rejected || [])]);
    if (!patched.candidate) {
      return { ok: false, summary: `The patch was deterministically rejected (${diagnostics.length} diagnostics); no new candidate was saved`, data: { error: 'PATCH_REJECTED', diagnostics } };
    }
    const sealed = patched.candidate;
    const provenance = { ...(record.provenance || {}), patchedFrom: candidateRevision, baseRawHash: record.rawHash, patchCount: patches.length, patchesHash: dslHash(patches) };
    let saved;
    try { saved = await saveProjectDomainCandidate(projectDir, JSON.stringify(sealed, null, 2), { provenance, profileConfig }); } catch (error) { return this.#error(`[patch_domain_candidate] Failed to save new candidate: ${error.message}`); }
    let readiness = 'blocked';
    let compileDiagnostics = [];
    try {
      let trust = patched.trust;
      if (!trust) {
        const { projectionFixtureTrust } = await import('./dsl/projection/requirement-domain.mjs');
        trust = projectionFixtureTrust(sealed, { requirementIrRaw: raw, frozenHash, profileConfig });
      }
      const decisions = trust.decisions instanceof Map ? [...trust.decisions.values()] : (Array.isArray(trust.decisions) ? trust.decisions : []);
      const capabilities = trust.capabilities instanceof Map ? [...trust.capabilities] : (Array.isArray(trust.capabilities) ? trust.capabilities : []);
      const compiled = compileRequirements(sealed, { scope: trust.scope, baseline: trust.baseline, decisionStore: new Map(decisions.map((item) => [item.id, item])), capabilities: new Map(capabilities), versions: trust.versions });
      compileDiagnostics = compactDslDiagnostics([...(compiled.documentDiagnostics || []), ...(compiled.slices || []).flatMap((slice) => slice.diagnostics || [])]);
      const slices = Array.isArray(compiled.slices) ? compiled.slices : [];
      readiness = slices.length > 0 && slices.every((slice) => slice.readiness === 'ready') && !compileDiagnostics.some((item) => item.severity === 'error') ? 'ready' : 'blocked';
    } catch (error) {
      compileDiagnostics = compactDslDiagnostics([{ code: 'PATCH_COMPILE_FAILED', severity: 'error', objectId: '', message: error && error.message ? error.message : String(error) }]);
      readiness = 'blocked';
    }
    const payload = {
      candidateRevision: saved.revision,
      rawHash: saved.rawHash,
      applied: Array.isArray(patched.applied) ? patched.applied : [],
      coveragePreview: patched.coveragePreview ?? null,
      readiness,
      readinessKind: 'technical_fixture_compilation',
      semanticDeliveryReady: false,
      commitment: sealed.domain.annotations?.projection?.commitment ?? null,
      diagnostics: [...diagnostics, ...compileDiagnostics],
    };
    try { this.#append('dsl_projection_patch', { ...payload, baseCandidateRevision: candidateRevision, patchCount: patches.length }); } catch { /* 事件写入失败不影响保存 */ }
    return { ok: true, summary: `Restricted patch saved as new candidate ${saved.revision} (${patches.length} patches, readiness ${readiness})`, data: payload };
  }

  v2WriteRequirementsIR(args = {}) {
    this.#assertNotDeliveryLocked();
    if (this.frozenRequirementLock) {
      const projectDir = this.#v2ProjectDir();
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(path.join(projectDir, 'requirements-ir.json'), 'utf8')); } catch { existing = null; }
      if (existing && existing.frozenHash) {
        const scopeFile = path.join(projectDir, 'scope.json');
        if (!fs.existsSync(scopeFile)) {
          return this.#error("Requirements IR is frozen: rewriting requirements during first delivery is forbidden. If requirements are incorrect, first ask_user for explicit confirmation and declare_change_scope before changing them; otherwise modify the implementation/plan.");
        }
      }
    }
    const projectDir = this.#v2ProjectDir();
    const { ir, issues } = normalizeRequirementIR(args);
    if (issues.length) throw new Error(`Requirements IR validation failed: ${issues.slice(0, 6).join("; ")}`);
    let existing = null;
    try { existing = JSON.parse(fs.readFileSync(path.join(projectDir, 'requirements-ir.json'), 'utf8')); } catch { existing = null; }
    let frozenWarning = '';
    if (existing && existing.frozenHash) {
      // A write normally receives fresh model arguments without hashVersion. Compare
      // under the frozen record's algorithm before retaining its old evidence pin.
      const frozenVersion = requirementHashVersion(existing);
      ir.hashVersion = frozenVersion;
      const historicalChange = requirementIRHash(ir) !== existing.frozenHash;
      const legacySemanticChange = frozenVersion === REQUIREMENT_HASH_LEGACY &&
        requirementIRHash({ ...ir, hashVersion: REQUIREMENT_HASH_SEMANTIC }) !==
        requirementIRHash({ ...normalizeRequirementIR(existing).ir, hashVersion: REQUIREMENT_HASH_SEMANTIC });
      if (historicalChange || legacySemanticChange) {
        ir.status = 'changed';
        frozenWarning = "; note: the IR changed after freezing; obtain user confirmation and freeze again";
      } else {
        ir.status = 'frozen';
      }
      ir.frozenHash = existing.frozenHash;
      ir.frozenAt = existing.frozenAt;
    } else {
      // New writes always start on the current semantic contract. Caller-provided
      // freeze fields or a legacy hash version cannot manufacture a frozen record.
      ir.hashVersion = REQUIREMENT_HASH_SEMANTIC;
      ir.status = 'draft';
      ir.frozenHash = null;
      ir.frozenAt = null;
    }
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'requirements-ir.json'), JSON.stringify(ir, null, 2), 'utf8');
    const markdown = renderRequirementsMarkdown(ir);
    this.workspace.writeFile(this.projectId, 'requirements.md', markdown);
    return {
      ok: true,
      summary: `Requirements IR written and requirements.md rendered: ${ir.requirements.filter((item) => item.status === 'active').length} active REQs (${ir.sourceRounds.reduce((sum, round) => sum + round.points.length, 0)} original-text points)${frozenWarning}`,
      data: { hash: requirementIRHash(ir), status: ir.status, renderedBytes: Buffer.byteLength(markdown, 'utf8') },
    };
  }

  async v2FreezeRequirementsIR(args = {}) {
    this.#assertNotDeliveryLocked();
    const projectDir = this.#v2ProjectDir();
    let existing = null;
    try { existing = JSON.parse(fs.readFileSync(path.join(projectDir, 'requirements-ir.json'), 'utf8')); } catch { existing = null; }
    if (!existing) throw new Error("requirements-ir.json does not exist; first call write_requirements_ir");
    if (this.semanticReviewRequired) {
      const markdown = this.workspace.readFile(this.projectId, 'requirements.md') || '';
      if (!requirementsReviewClean(projectDir, markdown)) {
        const review = readRequirementsReview(projectDir);
        const stale = review && review.hash !== undefined;
        throw new Error("Requirements semantic self-review failed or is stale. First call review_requirements, fix blocking issues, review again, then freeze" + (stale ? " (the review does not match the current requirements.md)" : ''));
      }
    }
    const { ir, issues } = normalizeRequirementIR(existing);
    if (issues.length) throw new Error(`Requirements IR validation failed: ${issues.slice(0, 6).join("; ")}`);
    const frozen = freezeRequirementIR(ir);
    fs.writeFileSync(path.join(projectDir, 'requirements-ir.json'), JSON.stringify(frozen, null, 2), 'utf8');
    this.workspace.writeFile(this.projectId, 'requirements.md', renderRequirementsMarkdown(frozen));
    // 确定性投影（开关默认关闭）：只保存 shadow 候选，不创建 workspace、不 review/adopt/compile。
    const dslProjection = await this.#projectFrozenRequirements(projectDir, frozen);
    if (dslProjection) {
      try { this.#append('dsl_projection', {...dslProjection, frozenHash: frozen.frozenHash}); } catch { /* 事件写入失败不否定 freeze */ }
    }
    const activeCount = frozen.requirements.filter((item) => item.status === 'active').length;
    const projectionNote = dslProjection
      ? dslProjection.status === 'candidate_saved'
        ? `; DSL candidate ${dslProjection.candidateRevision} saved (covers ${dslProjection.coverageSummary?.total ?? '?'} REQs)`
        : "; DSL projection blocked (see dslProjection.diagnostics)"
      : '';
    return { ok: true, summary: `Requirements IR frozen (${activeCount} active REQs)${projectionNote}`, data: { frozenHash: frozen.frozenHash, frozenAt: frozen.frozenAt, ...(dslProjection ? { dslProjection } : {}) } };
  }

  /** freeze 之后的确定性投影：Requirement IR 原字节 → 派生 trust → sealed shadow 候选。失败不否定 freeze。 */
  async #projectFrozenRequirements(projectDir, frozen) {
    let project = null;
    try { project = this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null; } catch { project = null; }
    const enabled = Boolean(project && project.dslRequired === true) || process.env.AISEP_DSL_REQUIRED === '1';
    if (!enabled) return null;
    try {
      const raw = fs.readFileSync(path.join(projectDir, 'requirements-ir.json'));
      const projected = await projectFrozenRequirementCandidate(projectDir, {requirementIrRaw: raw, frozenHash: frozen.frozenHash, frozenAt: frozen.frozenAt, generatedAt: new Date().toISOString()});
      const coverage = projected.coverageSummary && typeof projected.coverageSummary === 'object' ? projected.coverageSummary : null;
      return {
        status: projected.status,
        candidateRevision: projected.candidateRevision ?? null,
        readiness: projected.readiness ?? 'blocked',
        diagnostics: Array.isArray(projected.diagnostics) ? projected.diagnostics : [],
        coverageSummary: coverage,
      };
    } catch (error) {
      return {
        status: 'blocked',
        candidateRevision: null,
        readiness: 'blocked',
        diagnostics: [{ code: error && error.code ? String(error.code) : 'PROJECTION_FAILED', severity: 'error', category: 'invalid', objectId: '', path: '', sourceRefs: [], relatedIds: [], message: error && error.message ? error.message : String(error) }],
        coverageSummary: null,
      };
    }
  }

  v2DeclareChangeScope(args = {}) {
    const projectDir = this.#v2ProjectDir();
    const project = this.store && this.store.readProject ? this.store.readProject(this.projectId) : null;
    // 前置校验：workspace 必须与最新 revision 一致（禁止先改后补合同）
    if (project && project.previewRevision) {
      const revisionDir = path.join(projectDir, 'revisions', project.previewRevision);
      if (fs.existsSync(revisionDir)) {
        const changed = [];
        const walk = (dir, relBase = '') => {
          let entries = [];
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            const rel = (relBase ? relBase + '/' : '') + entry.name;
            const absolute = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(absolute, rel);
            else if (entry.isFile() && /\.(js|mjs|html|css)$/.test(rel)) {
              const workspaceFile = path.join(projectDir, 'workspace', rel);
              if (!fs.existsSync(workspaceFile)) { changed.push(rel); continue; }
              if (crypto.createHash('sha256').update(fs.readFileSync(workspaceFile)).digest('hex') !== crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')) changed.push(rel);
            }
          }
        };
        walk(revisionDir);
        if (changed.length) throw new Error(`The workspace changed before scope-contract declaration (${changed.slice(0, 4).join(", ")}); declare the contract before editing, or revert to the latest revision`);
      }
    }
    const nonce = crypto.randomUUID();
    const markdown = this.workspace.readFile(this.projectId, 'requirements.md') || '';
    const modulesFile = readModulesFile(projectDir);
    const lockedReqIds = [];
    if (modulesFile && Array.isArray(modulesFile.locked)) {
      for (const module of modulesFile.modules || []) {
        if (modulesFile.locked.includes(module.id)) lockedReqIds.push(...(module.reqIds || []));
      }
    }
    const targetReqIds = (args.targetReqIds || []).map((item) => String(item).trim().toUpperCase());
    const explicitFrozen = (args.frozenReqIds || []).map((item) => String(item).trim().toUpperCase());
    const frozenReqIds = [...new Set([...explicitFrozen, ...lockedReqIds.filter((id) => !targetReqIds.includes(id))])];
    const scope = createChangeScope(projectDir, markdown, {
      reason: args.reason,
      targetReqIds,
      frozenReqIds,
      allowedFiles: args.allowedFiles || [],
      allowedNewUi: args.allowedNewUi || [],
      declaredBy: 'agent-tool',
      nonce,
    });
    if (this.store && this.store.updateProject) this.store.updateProject(this.projectId, (current) => ({ ...current, scopeNonce: nonce }));
    return {
      ok: true,
      summary: `Scope contract declared: targets ${scope.targetReqIds.join(", ") || '—'}; frozen ${scope.frozenReqIds.length}; allowed files ${scope.allowedFiles.join(", ")}; allowed new UI ${scope.allowedNewUi.length} items`,
      data: {
        targetReqIds: scope.targetReqIds,
        frozenReqIds: scope.frozenReqIds,
        allowedFiles: scope.allowedFiles,
        allowedNewUi: scope.allowedNewUi,
      },
    };
  }

  v2DeclareModules(args = {}) {
    const projectDir = this.#v2ProjectDir();
    const existing = readModulesFile(projectDir) || {};
    const normalized = normalizeModules({ modules: args.modules || [] });
    if (!normalized.modules.length) throw new Error("modules must not be empty; declare at least 1 functional module");
    const locked = Array.isArray(existing.locked) ? existing.locked : [];
    // 锁定模块的 id/文件映射不允许被静默改写（否则锁定失效）
    const invalidated = [];
    for (const id of locked) {
      const before = (existing.modules || []).find((item) => item.id === id);
      const after = normalized.modules.find((item) => item.id === id);
      if (!after) invalidated.push(id);
      else if (JSON.stringify((before && before.files) || []) !== JSON.stringify(after.files || [])) invalidated.push(id);
    }
    if (invalidated.length) {
      throw new Error(`Locked module id/file mappings cannot be rewritten: ${invalidated.join(", ")}; have the user unlock them before adjusting`);
    }
    // 代码级隔离强制校验：index.html / styles.css 可作为共享装配文件，其余文件必须模块独占。
    const ALLOWED_SHARED = new Set(['index.html', 'styles.css', 'app.js']);
    const fileOwners = new Map();
    for (const module of normalized.modules) {
      for (const file of module.files || []) {
        if (file.includes('*')) continue;
        if (!fileOwners.has(file)) fileOwners.set(file, []);
        fileOwners.get(file).push(module.id);
      }
    }
    const sharedNonAssembly = [...fileOwners.entries()]
      .filter(([file, ids]) => new Set(ids).size > 1 && !['index.html', 'styles.css'].includes(file))
      .map(([file, ids]) => `${file}(shared: ${[...new Set(ids)].join(',')})`);
    if (sharedNonAssembly.length) {
      throw Object.assign(
        new Error(`Functional modules must own exclusive code files: ${sharedNonAssembly.join("; ")}. Split shared code into modules/<module>.js (index.html/styles.css may be shared for assembly/global styles), then call declare_modules again`),
        { fixHint: "Split module code into modules/<module>.js and use index.html only for assembly; then declare_modules again and rerun acceptance" },
      );
    }
    const missingExclusive = normalized.modules
      .filter((module) => {
        const literal = (module.files || []).filter((file) => !file.includes('*'));
        return !literal.some((file) => !['index.html', 'styles.css'].includes(file));
      })
      .map((module) => module.id);
    if (missingExclusive.length) {
      throw Object.assign(
        new Error(`Modules lack exclusive code files: ${missingExclusive.join(", ")}. Each module must own at least one file other than index.html/styles.css, such as modules/${missingExclusive[0]}.js)`),
        { fixHint: "Split module files before calling declare_modules again" },
      );
    }
    const markdown = this.workspace.readFile(this.projectId, 'requirements.md') || '';
    const reqIds = new Set(parseRequirementsMarkdown(markdown).map((item) => item.id));
    const unknownReq = [];
    for (const module of normalized.modules) {
      for (const reqId of module.reqIds) {
        if (reqIds.size && !reqIds.has(reqId)) unknownReq.push(`${module.id}:${reqId}`);
      }
    }
    const data = {
      schema: MODULES_SCHEMA,
      modules: normalized.modules,
      locked,
      lockHashes: existing.lockHashes && typeof existing.lockHashes === 'object' ? existing.lockHashes : {},
      locks: Array.isArray(existing.locks) ? existing.locks : [],
      unlocks: Array.isArray(existing.unlocks) ? existing.unlocks : [],
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'modules.json'), JSON.stringify(data, null, 2), 'utf8');
    const literalFiles = new Map();
    for (const module of normalized.modules) {
      for (const file of module.files || []) {
        if (file.includes('*')) continue;
        if (!literalFiles.has(file)) literalFiles.set(file, []);
        literalFiles.get(file).push(module.id);
      }
    }
    const sharedFiles = [...literalFiles.entries()].filter(([, ids]) => new Set(ids).size > 1).map(([file, ids]) => `${file}(shared:${[...new Set(ids)].join(',')})`);
    const sharedWarning = sharedFiles.length
      ? `; shared files: ${sharedFiles.slice(0, 6).join(", ")} (split into module-exclusive files where possible; otherwise locking is semantic only)`
      : '';
    const dependencyWarning = normalized.issues.length ? `; issues: ${normalized.issues.slice(0, 5).join("; ")}` : '';
    const unknownWarning = unknownReq.length ? `; unknown REQs: ${unknownReq.slice(0, 5).join(", ")}` : '';
    return {
      ok: true,
      summary: `Declared ${normalized.modules.length} functional modules (locked: ${locked.length})${dependencyWarning}${unknownWarning}${sharedWarning}`,
      data: {
        modules: normalized.modules.map((module) => ({ id: module.id, name: module.name, reqIds: module.reqIds, files: module.files, dependsOn: module.dependsOn })),
        issues: normalized.issues,
        sharedFiles,
        unknownReq,
        locked,
      },
    };
  }

  async v2RecordAcceptanceBatch(args = {}) {
    const records = Array.isArray(args.records) ? args.records : null;
    if (!records || !records.length) return this.#error("records must be a nonempty array");
    if (records.length > 20) return this.#error("At most 20 acceptance records are allowed at once");
    const results = [];
    for (const record of records) {
      if (!record || typeof record !== 'object') return this.#error("Each records element must be an acceptance object");
      const result = await this.v2RecordAcceptance(record);
      results.push({ reqId: record.reqId, ok: Boolean(result.ok), summary: result.summary });
      if (!result.ok) return { ok: false, summary: `Batch acceptance failed at record ${results.length} (${record.reqId || '?'}): ${result.summary}`, data: { results } };
    }
    return { ok: true, summary: `Recorded a batch of ${results.length} REQ acceptance records`, data: { results } };
  }

  v2RecordAcceptance(args = {}) {
    const reqId = normalizeRequirementId(args.reqId);
    if (!/^REQ-\d{1,}$/.test(reqId)) throw new Error("reqId must be REQ-<number>, for example REQ-1");
    const status = args.status;
    if (status !== 'pass' && status !== 'fail') throw new Error("status must be 'pass' or 'fail'");
    const observed = typeof args.observed === 'string' ? args.observed.trim() : (typeof args.evidence === 'string' ? args.evidence.trim() : '');
    if (!observed) throw new Error("observed is required; describe the actual result including values/copy");
    const markdown = this.workspace.readFile(this.projectId, 'requirements.md') || '';
    const requirements = parseRequirementsMarkdown(markdown);
    const item = requirements.find((entry) => entry.id === reqId);
    if (!item) throw new Error(`requirements.md does not contain ${reqId}; first write the requirements and acceptance criteria`);
    if (!item.acceptance) throw new Error(`${reqId} has no acceptance assertion; first add an acceptance-criteria line to requirements.md`);
    const projectDir = this.#v2ProjectDir();
    const existing = readAcceptanceFile(projectDir);
    const project = this.store && typeof this.store.readProject === 'function' ? this.store.readProject(this.projectId) : null;
    const localSeedDate = (() => {
      try { return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
      catch { return new Date().toISOString().slice(0, 10); }
    })();
    const releaseBuildHash = (() => {
      try {
        const release = JSON.parse(fs.readFileSync(path.join(projectDir, 'release.json'), 'utf8'));
        return typeof release.buildHash === 'string' ? release.buildHash : '';
      } catch { return ''; }
    })();
    const evidenceScope = (() => {
      try {
        return captureEvidenceScope({
          projectDir,
          reqId,
          revision: project && project.previewRevision ? project.previewRevision : '',
          buildHash: releaseBuildHash,
          requirementsMarkdown: markdown,
        });
      } catch { return null; }
    })();
    // 根因守卫（cost-auditor 复核 guard-1/early-5 的 stale 409）：已声明模块、但该 REQ 不在任何模块
    // reqIds 中时，captureEvidenceScope 返回 null，静默写入会污染后续 revision 继承。这里拒绝并给修复指引。
    // 未使用模块体系的项目（modules 为空）保持旧行为，避免阻断存量项目。
    if (!evidenceScope) {
      let modules = [];
      try { modules = normalizeModules(readModulesFile(projectDir)).modules; } catch { modules = []; }
      if (modules.length) {
        const uncovered = requirementsMissingFromModules({requirementsMarkdown: markdown, modules});
        const missing = uncovered.length ? uncovered : [reqId];
        throw new Error(`${reqId} cannot establish an acceptance evidence scope: no functional module covers this REQ (declare_modules reqIds must include it). First use declare_modules to bind ${missing.join(", ")} to a module, then record_acceptance again. This attempt wrote nothing, avoiding invalid inheritance across later revisions.`);
      }
    }
    const artifacts = this.#v2AcceptanceArtifacts(args.artifacts, projectDir);
    // 质量守卫 1：同一张证据不能跨 REQ 复用（防止批量补写/一图多用）。
    const usedByOther = new Map();
    for (const [otherId, otherRecord] of Object.entries((existing && existing.records) || {})) {
      if (otherId === reqId || !otherRecord) continue;
      for (const artifact of otherRecord.artifacts || []) {
        if (artifact && artifact.sha256) usedByOther.set(artifact.sha256, otherId);
      }
    }
    for (const artifact of artifacts) {
      if (usedByOther.has(artifact.sha256)) {
        throw new Error(`Evidence files match the acceptance evidence for ${usedByOther.get(artifact.sha256)} (${artifact.path}): every REQ requires independent evidence; one screenshot cannot serve multiple REQs`);
      }
    }
    // 质量守卫 2：新 revision 上直接套用上一轮旧截图 = 假重录；未变更 REQ 应依赖 evidenceScope 自动继承。
    const previous = existing && existing.records ? existing.records[reqId] : null;
    const currentRevision = project && project.previewRevision ? project.previewRevision : '';
    if (previous && previous.revision && currentRevision && previous.revision !== currentRevision && artifacts.length) {
      const previousShas = new Set((previous.artifacts || []).map((item) => item && item.sha256).filter(Boolean));
      if (previousShas.size && artifacts.every((item) => previousShas.has(item.sha256))) {
        throw new Error(`${reqId} reused an acceptance screenshot from the previous round in a new revision. For unchanged REQs, use automatic evidenceScope inheritance instead of rerecording; when retesting is necessary, create new evidence with browser_screenshot`);
      }
    }
    const next = mergeAcceptanceRecord(existing, {
      reqId,
      status,
      method: typeof args.method === 'string' ? args.method : 'browser',
      startState: typeof args.startState === 'string' ? args.startState : '',
      steps: args.steps,
      expected: typeof args.expected === 'string' ? args.expected : '',
      observed,
      assertions: args.assertions,
      seedDate: localSeedDate,
      runDate: localSeedDate,
      buildHash: releaseBuildHash,
      timezone: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })(),
      notes: typeof args.notes === 'string' ? args.notes : '',
      artifacts: this.#v2AcceptanceArtifacts(args.artifacts, projectDir),
      revision: project && project.previewRevision ? project.previewRevision : '',
      evidenceScope,
    });
    fs.mkdirSync(projectDir, { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'acceptance.json'), JSON.stringify(next, null, 2), 'utf8');
    const summary = computeRequirementAcceptance({ requirementsMarkdown: markdown, acceptance: next });
    return {
      ok: status === 'pass',
      summary: status === 'pass'
        ? `${reqId} acceptance passed (${summary.verifiedCount}/${summary.total} verified)`
        : `${reqId} acceptance recorded as fail (needs fixing; ${summary.verifiedCount}/${summary.total} verified)`,
      data: {
        acceptanceFile: 'acceptance.json',
        record: next.records[reqId],
        total: summary.total,
        verifiedCount: summary.verifiedCount,
        missingEvidence: summary.missingEvidence,
        missingArtifacts: summary.missingArtifacts,
        missingAtomic: summary.missingAtomic,
        missingAssertions: summary.missingAssertions,
        timing: summary.timing,
        failed: summary.failed,
        complete: summary.complete,
      },
    };
  }
}


