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
import { getTemplateCatalogSummary, selectRelevantTemplates } from './template-index.mjs';
import { getUiPatternCatalog, selectUiPattern } from './ui-pattern-library.mjs';
import { GUIDANCE_PROJECTION_REVISION } from '../../kernel/gen/guidance-prompt.mjs';

export const GUIDANCE_PACK_SCHEMA = 'aisep-guidance-pack/1';
export const GUIDANCE_PRECEDENCE = Object.freeze([
  'user:scoped_decisions_in_time_order',
  'inference:uniquely_derived_from_confirmed_decisions',
  'guidance:conditional_engineering_reference',
  'default:reversible_unconfirmed_assumption',
]);

const list = (v) => (Array.isArray(v) ? v : []);
const sha256 = (value) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

const engineeringMethods = JSON.parse(fs.readFileSync(
  new URL('../../software_engineering_templates/practices/engineering-methods.json', import.meta.url), 'utf8',
));
if (!engineeringMethods?.version || !engineeringMethods?.methods || Array.isArray(engineeringMethods.methods)) {
  throw new Error('Invalid engineering methods library.');
}
const engineeringMethodsHash = sha256(engineeringMethods);


const guidancePackFile = (projectDir) => path.join(path.resolve(projectDir), 'kernel', 'guidance-pack.json');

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
    // Cutting a conditional instruction can remove its qualification or exception.
    if (text.length > remaining) continue;
    seen.add(dedupeKey);
    out.push({ ...item, text });
    totalChars += text.length;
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

function buildIntakeChecks({ text = '' }) {
  if (!String(text ?? '').trim()) return [];
  return [{
    sourceId: 'business-evidence-intake',
    kind: 'evidence-method',
    text: '以原话和实答判断已确定的决定；后续明确改口只替代其适用范围。低影响、可撤销的假设可暂定试用并标明影响，不是实答。权限、资金、审批、数据归属及不可逆操作有重大未决分歧时先澄清；不能仅因原话未提及就默认开放或把该分歧标成已排除，明确排除的额外功能除外。只问影响结果且尚未解决的业务选择，允许零至四题。',
  }];
}

function displayPart(value, language) {
  if (Array.isArray(value)) return value[language] ?? value[0] ?? '';
  return typeof value === 'string' ? value : '';
}

function buildContractRules({ text = '', matchedPracticeIds }) {
  if (!String(text ?? '').trim()) return [];
  const language = /\p{Script=Han}/u.test(String(text)) ? 0 : 1;
  const candidates = [{
    sourceId: 'engineering:business-evidence',
    kind: 'engineering-method',
    text: '保留已确定的条件、例外和作用范围；按业务对象的稳定标识执行单件操作。对有依据的拒绝路径保留原数据，并分别检查相关和未改动记录。',
    provenance: {
      id: 'business-evidence',
      version: engineeringMethods.version,
      hash: engineeringMethodsHash,
      scope: 'Declared operations and their affected records.',
      exceptions: 'Project decisions determine applicable behavior.',
      basis: 'AISEP engineering method.',
    },
  }];
  for (const practice of currentPractices) {
    if (!matchedPracticeIds.has(practice.id)) continue;
    const method = engineeringMethods.methods[practice.id];
    if (typeof method !== 'string' || !method.trim()) continue;
    const display = practiceDisplay(practice);
    candidates.push({
      sourceId: `practice:${practice.id}`,
      kind: 'engineering-method',
      text: method,
      provenance: {
        id: practice.id,
        version: practice.version,
        hash: practice.hash,
        scope: displayPart(display.scope, language),
        exceptions: displayPart(display.exceptions, language),
        basis: displayPart(display.basis, language),
        methodVersion: engineeringMethods.version,
        methodHash: engineeringMethodsHash,
      },
    });
  }
  return takeWithinBudget(candidates, { maxItems: 6, maxChars: 900 });
}

function buildVerificationChecks({ text = '' }) {
  if (!String(text ?? '').trim()) return [];
  return [{
    sourceId: 'verification:business-evidence',
    kind: 'evidence-method',
    text: '从原话和真实实答独立确定预期及适用范围；推荐、暂定项和生成结果不是用户决定。对有依据的成功、拒绝与变更读回实际结果，保留未受影响的对照。',
  }];
}

function buildProcessHints({ moduleA, moduleBC, uiSelection, templateEdition }) {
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
  // Template sections are retrieval evidence, not project business decisions.
  // Project maintained component methods instead of copying domain prose into
  // downstream task acceptance criteria (and never cut off a qualification).
  const projectMethod = (hit, section, methodId) => {
    if (!String(hit.template?.sections?.[section] ?? '').trim()) return null;
    const text = engineeringMethods.processMethods?.[methodId];
    if (typeof text !== 'string' || !text.trim()) return null;
    return {
      sourceId: hit.id,
      kind: 'conditional-engineering-method',
      text: text.trim(),
      provenance: {
        templateId: hit.id,
        templateEdition,
        templateSourceHash: hit.template?.sourceHash ?? null,
        section,
        methodId,
        methodVersion: engineeringMethods.version,
        methodHash: engineeringMethodsHash,
      },
    };
  };
  const addTaskCriterion = (componentId, hit, section) => {
    const entry = projectMethod(hit, section, componentId);
    if (!entry) return;
    if (!taskCriteriaByComponent[componentId]) taskCriteriaByComponent[componentId] = [];
    const bucket = taskCriteriaByComponent[componentId];
    if (bucket.length >= 2 || bucket.some((c) => c.sourceId === entry.sourceId && c.text === entry.text)) return;
    bucket.push(entry);
  };

  for (const hit of allMatched) {
    const evidence = hit.template?.sections?.deliveryEvidence;
    const boundary = hit.template?.sections?.boundaryCheck;
    const rules = hit.template?.sections?.decisionRules;
    if (hit.id === 'security_review' || hit.id === 'compliance_gate' || hit.id === 'privacy_data_protection') {
      if (rules) addTaskCriterion('ARCH-SECURITY', hit, 'decisionRules');
      if (evidence) addTaskCriterion('BE-AUTHZ', hit, 'deliveryEvidence');
      if (boundary) addTaskCriterion('QA-QUALITY', hit, 'boundaryCheck');
    } else if (hit.id === 'enterprise_workflow_app' || hit.id === 'procurement_approval' || hit.id === 'expense_reimbursement') {
      if (rules) addTaskCriterion('ARCH-WORKFLOW', hit, 'decisionRules');
      if (evidence) addTaskCriterion('QA-SCENARIOS', hit, 'deliveryEvidence');
    } else if (hit.id === 'inventory_management' || hit.id === 'data_model' || hit.id === 'domain_modeling' || hit.id === 'financial_reporting') {
      if (rules) addTaskCriterion('ARCH-DOMAIN', hit, 'decisionRules');
      if (evidence) addTaskCriterion('BE-ENGINE', hit, 'deliveryEvidence');
    } else if (hit.id === 'compliance_evidence' || hit.id === 'traceability') {
      if (evidence) addTaskCriterion('ASM-SYSTEM', hit, 'deliveryEvidence');
      if (boundary) addTaskCriterion('QA-SCENARIOS', hit, 'boundaryCheck');
    } else if (hit.id === 'runnable_acceptance' || hit.id === 'test_plan') {
      if (evidence) addTaskCriterion('QA-SCENARIOS', hit, 'deliveryEvidence');
      if (boundary) addTaskCriterion('ASM-SYSTEM', hit, 'boundaryCheck');
    } else if (hit.id === 'ui_ux_flow' || hit.id === 'crud_admin_system' || hit.id === 'web_application') {
      if (evidence) addTaskCriterion('UI-WORKSPACE', hit, 'deliveryEvidence');
    } else if (hit.id === 'task_breakdown' || hit.id === 'architecture_design') {
      if (rules) addTaskCriterion('REQ-SPEC', hit, 'decisionRules');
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
    const entry = projectMethod(hit, 'deliveryEvidence', 'delivery-evidence');
    if (!entry) continue;
    if (deliveryEvidence.some((d) => d.sourceId === hit.id)) continue;
    deliveryEvidence.push(entry);
    if (deliveryEvidence.length >= 5) break;
  }

  return {
    methodologySignals,
    taskCriteriaByComponent,
    templateEdges,
    deliveryEvidence,
  };
}

function retrievalText(text = '', turns = [], activeSpec = null) {
  const parts = [];
  for (const turn of list(turns)) {
    if (typeof turn?.text === 'string' && turn.text.trim()) parts.push(turn.text.trim());
    for (const ans of list(turn?.answers)) {
      if (typeof ans?.text === 'string' && ans.text.trim()) parts.push(ans.text.trim());
    }
  }
  if (!parts.length) {
    // Recorded conversation sources are preferable when present. Contract
    // sources are a retrieval fallback, never evidence that a policy is true.
    const actual = list(activeSpec?.verification?.sources).filter(src => src?.kind !== 'question' &&
      typeof src?.text === 'string' && src.text.trim());
    const sources = actual.length ? actual : list(activeSpec?.contract?.sources);
    for (const src of sources) {
      if (src?.kind === 'question') continue;
      if (typeof src?.text === 'string' && src.text.trim()) parts.push(src.text.trim());
    }
  }
  const current = String(text ?? '').trim();
  if (current && !parts.includes(current) && current !== parts.join('\n')) parts.push(current);
  return parts.join('\n');
}

/**
 * Assembles the full ProjectGuidancePack (T_p^(r)) deterministically with zero LLM calls and zero disk writes.
 */
export function assembleGuidancePack({
  text = '',
  concepts = [],
  turns = [],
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
  const effectiveText = retrievalText(text, turns, activeSpec);
  // A prior style request must not override the latest local UI change.
  const viewText = String(text ?? '').trim() || effectiveText;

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
    text: viewText,
    contract,
    design: effectiveDesign,
  });
  const matchedUiPractices = matchUiPractices({
    text: viewText,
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
    taskArchetype: uiSelection.taskArchetype,
    navigation: uiSelection.navigation,
    themePreset: uiSelection.themePreset,
    accent: uiSelection.accent,
    density: uiSelection.density,
    radius: uiSelection.radius,
    createPlacement: uiSelection.createPlacement,
    rowActionPlacement: uiSelection.rowActionPlacement,
    layoutMode: uiSelection.layoutMode,
    suggestedLayout: uiSelection.suggestedLayout,
    ...(uiSelection.preservedLayout ? { preservedLayout: uiSelection.preservedLayout } : {}),
    lockShell: false,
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
      taskArchetype: uiSelection.taskArchetype,
      layoutMode: uiSelection.layoutMode,
      suggestedLayout: uiSelection.suggestedLayout,
      ...(uiSelection.preservedLayout ? { preservedLayout: uiSelection.preservedLayout } : {}),
      navigationHint: uiSelection.navigation,
      themePreset: uiSelection.themePreset,
      accent: uiSelection.accent,
      density: uiSelection.density,
      radius: uiSelection.radius,
      createPlacement: uiSelection.createPlacement,
      rowActionPlacement: uiSelection.rowActionPlacement,
      lockShell: false,
      subsystemPolicy: uiSelection.subsystemPolicy,
      patterns: matchedUiPractices.map((p) => p.id),
      layoutGuidelines: uiSelection.layoutGuidelines.slice(0, 4),
    },
    processHints: buildProcessHints({
      moduleA: templateSelection.moduleA,
      moduleBC: templateSelection.moduleBC,
      uiSelection,
      templateEdition: templateSummary.edition,
    }),
  };

  const specNumber = Number.isInteger(activeSpec?.number) ? activeSpec.number : 0;
  const contractHash = contract ? sha256(contract) : null;
  const packHash = sha256({
    slices,
    matchedTemplates: matchedTemplates.map((t) => t.id),
    patternId: uiSelection.patternId,
    layoutMode: uiSelection.layoutMode,
    preservedLayout: uiSelection.preservedLayout ?? null,
    lockShell: false,
  });

  const adaptationSummary = adaptationState.current?.diff?.summary
    ? {
        covered: adaptationState.current.diff.summary.covered ?? 0,
        missing: adaptationState.current.diff.summary.missing ?? 0,
        conflict: adaptationState.current.diff.summary.conflict ?? 0,
      }
    : { covered: 0, missing: 0, conflict: 0 };

  return {
    schema: GUIDANCE_PACK_SCHEMA,
    projectionRevision: GUIDANCE_PROJECTION_REVISION,
    round: adaptationState.round,
    specNumber,
    packHash,
    assembledAt: new Date().toISOString(),
    precedence: [...GUIDANCE_PRECEDENCE],
    sources: {
      templatesEdition: templateSummary.edition,
      practicesEdition: currentPractices[0]?.version ?? '2.3.0',
      engineeringMethodsVersion: engineeringMethods.version,
      engineeringMethodsHash,
      retrievalTextHash: sha256(effectiveText),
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
  const expectedRetrievalTextHash = sha256(retrievalText('', turns, activeSpec));
  const adaptationState = projectDir ? readProjectAdaptations(projectDir) : { round: 0 };
  const curatedState = dataRoot ? readCuratedLibraryState(dataRoot) : { libraryEdition: 1 };

  if (projectDir) {
    const file = guidancePackFile(projectDir);
    if (fs.existsSync(file)) {
      try {
        const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
        const sameSchema = cached?.schema === GUIDANCE_PACK_SCHEMA;
        const sameProjection = cached?.projectionRevision === GUIDANCE_PROJECTION_REVISION &&
          cached?.sources?.engineeringMethodsHash === engineeringMethodsHash;
        const sameRetrievalText = cached?.sources?.retrievalTextHash === expectedRetrievalTextHash;
        const sameSpec = cached?.specNumber === expectedSpecNumber;
        const sameAdapt = cached?.sources?.adaptationRound === adaptationState.round;
        const sameCurated = cached?.sources?.curatedEdition === curatedState.libraryEdition;
        const sameContract = !expectedContractHash || cached?.sources?.contractHash === expectedContractHash;
        if (sameSchema && sameProjection && sameRetrievalText && sameSpec && sameAdapt && sameCurated && sameContract) {
          return cached;
        }
      } catch {
        // Fall through to deterministic in-memory re-assembly without writing to disk.
      }
    }
  }

  return assembleGuidancePack({
    turns,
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
    layoutMode: pack.slices?.uiHints?.layoutMode ?? (pack.slices?.uiHints?.preservedLayout ? 'user-preserved' : 'suggested'),
    lockShell: pack.slices?.uiHints?.lockShell === true,
    matchedTemplates: list(pack.layers?.L2?.matchedTemplates).map((t) => t.id),
    matchedPractices: list(pack.layers?.L2?.matchedPractices).map((p) => p.id),
    slicesActive,
  };
}
