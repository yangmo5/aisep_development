import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { deriveFallbackPresentation } from '../dsl/index.mjs';
import {
  exportApplication,
  HANDOFF_FORMAT,
  HANDOFF_STRATEGIES,
  readHandoffManifest,
  writeHandoffBundle,
} from '../export/index.mjs';
import { inspectRelease } from '../export/release-record.mjs';
import {
  characterizeProject,
  compileDeliveryWorkflow,
  compileDeliveryWorkflowSync,
  compileProcessPlan,
  decomposeTasks,
  resolveDependencies,
  selectMethodology,
} from '../orchestration/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

function makeCompactSpec() {
  const contract = {
    version: 'rdl-k/1',
    roles: ['owner'],
    entities: [{ id: 'item', fields: [{ id: 'name', type: 'text', required: true }] }],
    commands: [{
      id: 'addItem',
      sources: ['s1'],
      roles: ['owner'],
      input: [{ id: 'name', type: 'text', required: true }],
      guard: true,
      effects: [{ op: 'insert', entity: 'item', set: { name: ['input', 'name'] } }],
      modifies: ['item.name'],
      ensures: [],
    }],
    queries: [{ id: 'listItems', sources: ['s1'], roles: ['owner'], entity: 'item', where: true, fields: ['_id', 'name'] }],
    invariants: [],
    qualityContracts: [],
    scenarios: [{
      id: 'basicAdd',
      sources: ['s1'],
      steps: [{ actor: { id: 'u1', roles: ['owner'] }, command: 'addItem', input: { name: 'Alpha' }, expect: { status: 'ok', id: 1 } }],
    }],
    gaps: [],
    sources: [{ id: 's1', text: 'Track personal items.' }],
  };
  const presentation = deriveFallbackPresentation(contract, {}, {});
  const html = renderPresentationHtml({ contract, presentation, labels: {} });
  return { number: 1, contract, presentation, html, labels: {} };
}

function makeMultiRoleSpec() {
  const contract = {
    version: 'rdl-k/1',
    roles: ['admin', 'reviewer', 'requester'],
    entities: [
      { id: 'department', fields: [{ id: 'code', type: 'text', required: true }] },
      {
        id: 'request',
        fields: [
          { id: 'dept_id', type: 'ref(department)', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['pending', 'approved', 'rejected'], required: true, default: 'pending' },
        ],
      },
    ],
    commands: [
      {
        id: 'addDept',
        sources: ['s1'],
        roles: ['admin'],
        input: [{ id: 'code', type: 'text', required: true }],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'department', set: { code: ['input', 'code'] } }],
        modifies: ['department.code'],
        ensures: [],
      },
      {
        id: 'submitRequest',
        sources: ['s1'],
        roles: ['requester'],
        input: [
          { id: 'dept_id', type: 'ref(department)', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
        guard: ['exists', 'department', ['eq', ['row', '_id'], ['input', 'dept_id']]],
        effects: [{ op: 'insert', entity: 'request', set: { dept_id: ['input', 'dept_id'], amount: ['input', 'amount'], status: 'pending' } }],
        modifies: ['request.dept_id', 'request.amount', 'request.status'],
        ensures: [],
      },
      {
        id: 'approveRequest',
        sources: ['s1'],
        roles: ['reviewer'],
        target: { entity: 'request', by: 'id' },
        input: [{ id: 'id', type: 'ref(request)', required: true }],
        guard: ['eq', ['row', 'status'], 'pending'],
        effects: [{ op: 'update', entity: 'request', set: { status: 'approved' } }],
        modifies: ['request.status'],
        ensures: [],
      },
    ],
    queries: [
      { id: 'listDepts', sources: ['s1'], roles: ['admin', 'reviewer', 'requester'], entity: 'department', where: true, fields: ['_id', 'code'] },
      { id: 'listRequests', sources: ['s1'], roles: ['admin', 'reviewer', 'requester'], entity: 'request', where: true, fields: ['_id', 'dept_id', 'amount', 'status'] },
    ],
    invariants: [
      { id: 'amountPos', sources: ['s1'], check: ['not', ['exists', 'request', ['lte', ['row', 'amount'], 0]]] },
    ],
    qualityContracts: [
      { id: 'apiP95Fast', label: 'API P95 <= 500ms', sources: ['s1'], metric: 'http_p95_ms', operator: 'lte', target: 500, unit: 'ms' },
      { id: 'authIso', label: 'Auth isolation 100%', sources: ['s1'], metric: 'auth_isolation_pass_rate', operator: 'eq', target: 100, unit: 'pct' },
    ],
    scenarios: [{
      id: 'approvalFlow',
      sources: ['s1'],
      qualityRefs: ['apiP95Fast', 'authIso'],
      steps: [
        { actor: { id: 'a1', roles: ['admin'] }, command: 'addDept', input: { code: 'D1' }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'r1', roles: ['requester'] }, command: 'submitRequest', input: { dept_id: 1, amount: 100 }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'v1', roles: ['reviewer'] }, command: 'approveRequest', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
      ],
    }],
    gaps: [],
    sources: [{ id: 's1', text: 'Requesters submit department requests for reviewer approval.' }],
  };
  const presentation = deriveFallbackPresentation(contract, {}, {});
  const html = renderPresentationHtml({ contract, presentation, labels: {} });
  return { number: 2, contract, presentation, html, labels: {} };
}

function makeGuidancePack(overrides = {}) {
  return {
    schema: 'aisep-guidance-pack/1',
    round: 2,
    specNumber: 2,
    packHash: 'hash-tp-r2-abcdef',
    assembledAt: '2026-12-29T00:00:00.000Z',
    sources: {
      templatesEdition: '2026-12-16',
      practicesEdition: '2.2.0',
      curatedEdition: 1,
      adaptationRound: 2,
    },
    layers: {
      L1: { totalTemplates: 59, totalPractices: 18, totalUiPractices: 4, totalSkills: 13 },
      L2: {
        matchedTemplates: [
          { id: 'security_review', title: 'Security Review', category: 'D', layer: 'module-a', score: 9 },
          { id: 'data_model', title: 'Data Model', category: 'C', layer: 'module-a', score: 8 },
          { id: 'v_model', title: 'V-Model', category: 'A', layer: 'module-bc', score: 7 },
        ],
        excludedTemplates: [],
        matchedPractices: [
          { id: 'role-visibility-check', version: '2.2.0', title: 'Role Visibility Check', purpose: 'check', status: 'provided' },
        ],
        matchedUiPractices: [
          { id: 'role-handoff', title: 'Role Handoff Cue', revision: '1' },
        ],
      },
      L3: {
        round: 2,
        summary: { covered: 2, missing: 0, conflict: 0 },
        localRules: [
          { id: 'local-audit-rule', originPracticeId: 'role-visibility-check', title: 'Audit Read Isolation', verdict: 'covered' },
        ],
      },
      L4: {
        libraryEdition: 1,
        matchedCurated: [],
      },
    },
    slices: {
      intakeChecks: [{ sourceId: 'security_review', text: 'Confirm reviewer cannot self-approve.' }],
      contractRules: [{ sourceId: 'data_model', kind: 'boundary', text: 'Foreign keys must reference active parent rows.' }],
      verificationChecks: [{ sourceId: 'security_review', kind: 'boundary', text: 'Verify unauthorized approval does not mutate status.' }],
      uiHints: {
        themePreset: 'clean-saas',
        density: 'comfortable',
        navigationHint: 'top-tabs',
        patterns: ['role-handoff'],
        layoutGuidelines: ['Display explicit status badges on pending rows.'],
      },
      processHints: {
        methodologySignals: [
          { methodologyId: 'v_model', boost: 1, sourceId: 'security_review', reason: 'Strict authorization checks' },
          { methodologyId: 'v_model', boost: 5, sourceId: 'v_model', reason: 'Capped to <= 2 total' },
        ],
        taskCriteriaByComponent: {
          'ARCH-SECURITY': [
            { sourceId: 'security_review', text: 'Document denial paths for every unauthorized role.' },
            { sourceId: 'security_review', text: 'Document denial paths for every unauthorized role.' }, // duplicate should be deduped
          ],
          'BE-ENGINE': [
            { sourceId: 'data_model', text: 'Validate referential integrity before mutating state.' },
          ],
        },
        templateEdges: [
          {
            sourceComponent: 'ARCH-SECURITY',
            targetComponent: 'QA-QUALITY',
            sourceId: 'security_review',
            reason: 'Security design gates quality isolation probes.',
          },
          {
            sourceComponent: 'ARCH-DOMAIN',
            targetComponent: 'QA-SCENARIOS',
            sourceId: 'data_model',
            reason: 'Domain schema invariants precede scenario verification.',
          },
          {
            sourceTaskId: 'TASK-REQ-001',
            targetTaskId: 'TASK-QA-001',
            sourceId: 'v_model',
            reason: 'V-Model links requirement baseline directly to acceptance verification.',
          },
        ],
        deliveryEvidence: [
          { sourceId: 'v_model', text: 'Evidence 1: Role isolation matrix verified.' },
          { sourceId: 'security_review', text: 'Evidence 2: Refusal non-mutation checks recorded.' },
          { sourceId: 'data_model', text: 'Evidence 3: Schema invariant coverage verified.' },
          { sourceId: 'v_model', text: 'Evidence 4: Should be truncated at max 3.' },
        ],
      },
    },
    ...overrides,
  };
}

test('Module B process-planner applies controlled methodology boost (<=2), boundPractices, and guidanceProvenance', () => {
  const spec = makeMultiRoleSpec();
  const baselinePlan = compileProcessPlan(spec);
  assert.equal(baselinePlan.boundPractices, undefined);
  assert.equal(baselinePlan.guidanceProvenance, undefined);

  const characterization = characterizeProject(spec);
  const baseMeth = selectMethodology(characterization);
  const pack = makeGuidancePack();
  const boostedMeth = selectMethodology(characterization, { guidancePack: pack });

  const baseVModel = baseMeth.ranking.find((r) => r.id === 'v_model');
  const boostedVModel = boostedMeth.ranking.find((r) => r.id === 'v_model');
  assert.equal(boostedVModel.score - baseVModel.score, 2, 'Total boost must be strictly capped at <= 2');
  assert.ok(boostedVModel.reasons.includes('template_guidance:security_review'));
  assert.ok(boostedVModel.reasons.includes('template_guidance:v_model'));

  const plan = compileProcessPlan(spec, { guidancePack: pack });
  assert.deepEqual(plan.guidanceProvenance, {
    packHash: 'hash-tp-r2-abcdef',
    round: 2,
    matchedTemplates: ['security_review', 'data_model', 'v_model'],
  });
  assert.ok(Array.isArray(plan.boundPractices));
  assert.equal(plan.boundPractices.length, plan.stages.length);

  const reqStage = plan.boundPractices.find((s) => s.stage === 'requirement');
  assert.ok(reqStage.templates.includes('security_review'));
  assert.ok(reqStage.practices.includes('role-visibility-check'));
  assert.ok(reqStage.practices.includes('local-audit-rule'));

  const implStage = plan.boundPractices.find((s) => s.stage === 'implementation');
  assert.ok(implStage.templates.includes('data_model'));
  assert.ok(implStage.practices.includes('role-handoff'));

  const verifyStage = plan.boundPractices.find((s) => s.stage === 'verification');
  assert.ok(verifyStage.templates.includes('v_model'));
  assert.ok(verifyStage.templates.includes('security_review'));
});

test('Module C task-decomposer (Paper Eq. 16) injects deduped criteria, templateGuidanceRefs, deliveryEvidence (<=3), and keeps Gamma=1', () => {
  const spec = makeMultiRoleSpec();
  const pack = makeGuidancePack();
  const baseDecomp = decomposeTasks(spec);
  const baseSec = baseDecomp.tasks.find((t) => t.component === 'ARCH-SECURITY');
  assert.equal(baseSec.templateGuidanceRefs, undefined);

  const plan = compileProcessPlan(spec, { guidancePack: pack });
  const decomp = decomposeTasks(spec, plan, { guidancePack: pack });
  assert.equal(decomp.coverage.ratio, 1);
  assert.deepEqual(decomp.coverage.uncoveredObjects, []);

  const secTask = decomp.tasks.find((t) => t.component === 'ARCH-SECURITY');
  const injectedCount = secTask.acceptanceCriteria.filter((c) => c === 'Document denial paths for every unauthorized role.').length;
  assert.equal(injectedCount, 1, 'Duplicate criteria must be deduplicated');
  assert.deepEqual(secTask.templateGuidanceRefs, ['security_review']);

  const engineTask = decomp.tasks.find((t) => t.component === 'BE-ENGINE');
  assert.ok(engineTask.acceptanceCriteria.includes('Validate referential integrity before mutating state.'));
  assert.deepEqual(engineTask.templateGuidanceRefs, ['data_model']);

  const qaTask = decomp.tasks.find((t) => t.component === 'QA-SCENARIOS');
  const asmTask = decomp.tasks.find((t) => t.component === 'ASM-SYSTEM');
  for (const task of [qaTask, asmTask]) {
    assert.ok(task.acceptanceCriteria.includes('Evidence 1: Role isolation matrix verified.'));
    assert.ok(task.acceptanceCriteria.includes('Evidence 2: Refusal non-mutation checks recorded.'));
    assert.ok(task.acceptanceCriteria.includes('Evidence 3: Schema invariant coverage verified.'));
    assert.equal(task.acceptanceCriteria.includes('Evidence 4: Should be truncated at max 3.'), false);
    assert.ok(task.templateGuidanceRefs.includes('v_model'));
    assert.ok(task.templateGuidanceRefs.includes('security_review'));
    assert.ok(task.templateGuidanceRefs.includes('data_model'));
  }

  // Fallback via processPlan.guidancePack when 3rd arg is omitted
  const viaPlanDecomp = decomposeTasks(spec, { ...plan, guidancePack: pack });
  const viaPlanSec = viaPlanDecomp.tasks.find((t) => t.component === 'ARCH-SECURITY');
  assert.deepEqual(viaPlanSec.acceptanceCriteria, secTask.acceptanceCriteria);
  assert.deepEqual(viaPlanSec.templateGuidanceRefs, secTask.templateGuidanceRefs);
});

test('Module C dependency-resolver (Paper Eq. 18 E_template) injects active edges with sourceId, skips inactive endpoints, and strictly detects cycles', () => {
  // 1. Active edges on multi-role spec
  const entSpec = makeMultiRoleSpec();
  const pack = makeGuidancePack();
  const entDecomp = decomposeTasks(entSpec, null, { guidancePack: pack });
  const entGraph = resolveDependencies(entDecomp.tasks, { spec: entSpec, guidancePack: pack });
  assert.equal(entGraph.acyclic, true);
  assert.equal(entGraph.ok, true);
  assert.deepEqual(entGraph.diagnostics.skippedTemplateEdges, []);

  const secToQaEdge = entGraph.edges.find((e) => e.source === 'TASK-ARCH-003' && e.target === 'TASK-QA-002');
  assert.ok(secToQaEdge, 'Expected ARCH-SECURITY -> QA-QUALITY template edge');
  assert.ok(secToQaEdge.rules.includes('template'));
  assert.equal(secToQaEdge.sourceId, 'security_review');

  const domToQaEdge = entGraph.edges.find((e) => e.source === 'TASK-ARCH-001' && e.target === 'TASK-QA-001');
  assert.ok(domToQaEdge, 'Expected ARCH-DOMAIN -> QA-SCENARIOS template edge');
  assert.ok(domToQaEdge.rules.includes('template'));
  assert.equal(domToQaEdge.sourceId, 'data_model');

  const reqToQaEdge = entGraph.edges.find((e) => e.source === 'TASK-REQ-001' && e.target === 'TASK-QA-001');
  assert.ok(reqToQaEdge, 'Expected TASK-REQ-001 -> TASK-QA-001 template edge by task ID');
  assert.ok(reqToQaEdge.rules.includes('template'));
  assert.equal(reqToQaEdge.sourceId, 'v_model');

  // 2. Inactive endpoints on compact spec are skipped without error or fabricating tasks
  const compactSpec = makeCompactSpec();
  const compactDecomp = decomposeTasks(compactSpec, null, { guidancePack: pack });
  assert.equal(compactDecomp.tasks.length, 6);
  const compactGraph = resolveDependencies(compactDecomp.tasks, { spec: compactSpec, guidancePack: pack });
  assert.equal(compactGraph.acyclic, true);
  assert.equal(compactGraph.ok, true);
  assert.equal(compactGraph.tasks.length, 6, 'Must never fabricate inactive tasks');
  assert.equal(compactGraph.diagnostics.skippedTemplateEdges.length, 2);
  assert.ok(compactGraph.diagnostics.skippedTemplateEdges.some((s) => s.sourceComponent === 'ARCH-SECURITY' && s.reason === 'both_endpoints_inactive'));
  assert.ok(compactGraph.diagnostics.skippedTemplateEdges.some((s) => s.sourceComponent === 'ARCH-DOMAIN' && s.reason === 'source_inactive'));
  // Active taskId edge TASK-REQ-001 -> TASK-QA-001 still resolves on compact spec
  const compactReqToQa = compactGraph.edges.find((e) => e.source === 'TASK-REQ-001' && e.target === 'TASK-QA-001');
  assert.ok(compactReqToQa);
  assert.equal(compactReqToQa.sourceId, 'v_model');

  // 3. Cycle introduced by template edge is strictly reported (acyclic: false, never silently dropped)
  const cyclicPack = makeGuidancePack({
    slices: {
      processHints: {
        templateEdges: [
          {
            sourceComponent: 'QA-SCENARIOS',
            targetComponent: 'REQ-SPEC',
            sourceId: 'bad_cycle_template',
            reason: 'Injected backward edge to test strict cycle detection.',
          },
        ],
      },
    },
  });
  const cyclicGraph = resolveDependencies(compactDecomp.tasks, { spec: compactSpec, guidancePack: cyclicPack });
  assert.equal(cyclicGraph.acyclic, false);
  assert.equal(cyclicGraph.ok, false);
  assert.ok(cyclicGraph.edges.some((e) => e.source === 'TASK-QA-001' && e.target === 'TASK-REQ-001' && e.sourceId === 'bad_cycle_template'));
  assert.ok(cyclicGraph.cycleNodes.includes('TASK-QA-001'));
  assert.ok(cyclicGraph.cycleNodes.includes('TASK-REQ-001'));

  const cyclicWf = compileDeliveryWorkflowSync(compactSpec, { guidancePack: cyclicPack });
  assert.equal(cyclicWf.dispatchable, false);
  assert.ok(cyclicWf.blockingIssues.some((issue) => issue.code === 'CYCLE_DETECTED'));
});

test('workflow-compiler forwards guidancePack across sync/async facades and stays byte-clean when omitted', async () => {
  const spec = makeMultiRoleSpec();
  const baseSync = compileDeliveryWorkflowSync(spec);
  const baseAsync = await compileDeliveryWorkflow(spec);
  assert.equal(baseSync.provenance.guidancePackHash, undefined);
  assert.equal(baseSync.provenance.guidanceRound, undefined);
  assert.equal(baseSync.provenance.matchedTemplateIds, undefined);
  assert.equal(baseAsync.provenance.guidancePackHash, undefined);
  assert.equal(baseSync.graph.diagnostics.skippedTemplateEdges, undefined);

  const pack = makeGuidancePack();
  const withPackSync = compileDeliveryWorkflowSync(spec, { guidancePack: pack });
  const withPackAsync = await compileDeliveryWorkflow({ ...spec, guidancePack: pack });

  for (const wf of [withPackSync, withPackAsync]) {
    assert.equal(wf.dispatchable, true);
    assert.equal(wf.provenance.guidancePackHash, 'hash-tp-r2-abcdef');
    assert.equal(wf.provenance.guidanceRound, 2);
    assert.deepEqual(wf.provenance.matchedTemplateIds, ['security_review', 'data_model', 'v_model']);
    assert.ok(Array.isArray(wf.processPlan.boundPractices));
    assert.ok(wf.graph.edges.some((e) => e.source === 'TASK-ARCH-003' && e.target === 'TASK-QA-002' && e.sourceId === 'security_review'));
    assert.equal(wf.decomposition.coverage.ratio, 1);
  }
});

test('Stage 4 handoff writes guidance-pack.json & HANDOFF.md section without altering release-manifest.json, and is byte-identical when omitted', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'aisep-guidance-handoff-'));
  try {
    const spec = makeMultiRoleSpec();

    // Case A: Without guidancePack (baseline byte-compatibility)
    const baseDir = join(scratch, 'V2-baseline');
    exportApplication(spec, baseDir, { includeHandoff: true, strategy: HANDOFF_STRATEGIES.KERNEL_BACKED });
    assert.equal(inspectRelease(baseDir).integrity, 'verified');
    assert.equal(existsSync(join(baseDir, 'handoff', 'guidance-pack.json')), false);
    const baseManifest = readHandoffManifest(baseDir);
    assert.equal(baseManifest.format, HANDOFF_FORMAT);
    assert.equal(baseManifest.guidance, undefined);
    assert.equal(baseManifest.files.some((f) => f.path === 'handoff/guidance-pack.json'), false);
    const baseMd = readFileSync(join(baseDir, 'handoff', 'HANDOFF.md'), 'utf8');
    assert.equal(baseMd.includes('Matched Engineering Templates & Project Guidance'), false);

    // Case B: With guidancePack (release-manifest.json remains untouched & verified)
    const guidedDir = join(scratch, 'V2-guided');
    const pack = makeGuidancePack();
    exportApplication(spec, guidedDir, { includeHandoff: false });
    const beforeManifestRaw = readFileSync(join(guidedDir, 'release-manifest.json'), 'utf8');
    const result = writeHandoffBundle(spec, guidedDir, {
      strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
      guidancePack: pack,
    });
    const afterManifestRaw = readFileSync(join(guidedDir, 'release-manifest.json'), 'utf8');
    assert.equal(afterManifestRaw, beforeManifestRaw, 'release-manifest.json MUST NOT be modified');
    assert.equal(inspectRelease(guidedDir).integrity, 'verified');

    const guidanceFile = join(guidedDir, 'handoff', 'guidance-pack.json');
    assert.ok(existsSync(guidanceFile));
    assert.deepEqual(JSON.parse(readFileSync(guidanceFile, 'utf8')), pack);

    const guidedManifest = readHandoffManifest(guidedDir);
    assert.deepEqual(guidedManifest.guidance, {
      packHash: 'hash-tp-r2-abcdef',
      round: 2,
      matchedTemplates: ['security_review', 'data_model', 'v_model'],
    });
    assert.ok(guidedManifest.files.some((f) => f.path === 'handoff/guidance-pack.json'));
    assert.equal(result.workflow.provenance.guidancePackHash, 'hash-tp-r2-abcdef');

    const guidedMd = readFileSync(join(guidedDir, 'handoff', 'HANDOFF.md'), 'utf8');
    assert.ok(guidedMd.includes('## 6.5 Matched Engineering Templates & Project Guidance (T_p^(r))'));
    assert.ok(guidedMd.includes('round `r=2`'));
    assert.ok(guidedMd.includes('`security_review`'));
    assert.ok(guidedMd.includes('`TASK-ARCH-003 -> TASK-QA-002`'));
    assert.ok(guidedMd.includes('Evidence 1: Role isolation matrix verified.'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
