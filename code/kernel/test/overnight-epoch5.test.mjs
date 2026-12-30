import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createHarnessRegistry } from '../adapters/harness-adapter.mjs';
import { deriveFallbackPresentation } from '../dsl/index.mjs';
import { exportApplication, HANDOFF_STRATEGIES, resealReleaseManifest } from '../export/index.mjs';
import { fileHash, inspectRelease, readReleaseChecks } from '../export/release-record.mjs';
import { COMPONENT_CATALOG, compileDeliveryWorkflowSync } from '../orchestration/index.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { startTrial } from '../gen/change.mjs';
import { createKernelTrial } from '../../server/core/kernel-trial.mjs';
import { readKernelRuns } from '../../server/core/kernel-orchestration.mjs';
import { simulatedEvidence } from './harness-evidence-fixture.mjs';

function makeTrackBSpec() {
  const contract = {
    version: 'rdl-k/1',
    roles: ['admin', 'member'],
    entities: [
      {
        id: 'asset',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
          { id: 'state', type: 'enum', values: ['active', 'archived'], required: true, default: 'active' },
        ],
      },
    ],
    commands: [
      {
        id: 'addAsset',
        sources: ['s1'],
        roles: ['admin'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'asset', set: { code: ['input', 'code'], qty: ['input', 'qty'], state: 'active' } }],
        modifies: ['asset.code', 'asset.qty', 'asset.state'],
        ensures: [],
      },
      {
        id: 'archiveAsset',
        sources: ['s1'],
        roles: ['admin'],
        target: { entity: 'asset', by: 'id' },
        input: [{ id: 'id', type: 'ref(asset)', required: true }],
        guard: ['eq', ['row', 'state'], 'active'],
        effects: [{ op: 'update', entity: 'asset', set: { state: 'archived' } }],
        modifies: ['asset.state'],
        ensures: [],
      },
    ],
    queries: [
      {
        id: 'listAssets',
        sources: ['s1'],
        roles: ['admin', 'member'],
        entity: 'asset',
        where: true,
        fields: ['_id', 'code', 'qty', 'state'],
      },
    ],
    invariants: [
      { id: 'qtyNonNeg', sources: ['s1'], check: ['not', ['exists', 'asset', ['lt', ['row', 'qty'], 0]]] },
    ],
    qualityContracts: [
      { id: 'apiP95Fast', label: 'API P95 <= 500ms', sources: ['s1'], metric: 'http_p95_ms', operator: 'lte', target: 500, unit: 'ms' },
      { id: 'zeroErrRate', label: '0% 5xx error rate', sources: ['s1'], metric: 'http_error_rate_pct', operator: 'eq', target: 0, unit: 'pct' },
      { id: 'authFullIso', label: '100% auth isolation', sources: ['s1'], metric: 'auth_isolation_pass_rate', operator: 'eq', target: 100, unit: 'pct' },
    ],
    scenarios: [
      {
        id: 'assetFlow',
        sources: ['s1'],
        qualityRefs: ['apiP95Fast', 'zeroErrRate', 'authFullIso'],
        steps: [
          { actor: { id: 'a1', roles: ['admin'] }, command: 'addAsset', input: { code: 'A1', qty: 5 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'm1', roles: ['member'] }, command: 'addAsset', input: { code: 'A2', qty: 1 }, expect: { status: 'denied', code: 'ROLE', ruleId: 'addAsset' } },
          { actor: { id: 'm1', roles: ['member'] }, query: 'listAssets', expect: { status: 'ok', rows: [{ _id: 1, code: 'A1', qty: 5, state: 'active' }] } },
        ],
      },
    ],
    gaps: [],
    sources: [{ id: 's1', text: 'Admin registers and archives assets; members inspect the asset list.' }],
  };
  const presentation = deriveFallbackPresentation(contract, {}, {});
  const html = renderPresentationHtml({ contract, presentation, labels: {} });
  return { number: 1, contract, presentation, html, labels: {} };
}

test('Epoch5-TB-8: catalogs BE-ENGINE dependsHint references TASK-ARCH-002 cleanly without unknownHints', () => {
  const beEngine = COMPONENT_CATALOG.find((c) => c.id === 'BE-ENGINE');
  assert.ok(beEngine);
  assert.ok(beEngine.dependsHint.includes('TASK-ARCH-002'));
  assert.equal(beEngine.dependsHint.includes('TASK-ARCH-WORKFLOW'), false);

  const wf = compileDeliveryWorkflowSync(makeTrackBSpec());
  assert.equal(wf.dispatchable, true);
  assert.deepEqual(wf.graph.diagnostics.unknownHints, []);
  const engineTask = wf.graph.tasks.find((t) => t.component === 'BE-ENGINE');
  assert.ok(engineTask.dependencyHints.includes('TASK-ARCH-002'));
  assert.ok(engineTask.dependsOn.includes('TASK-ARCH-002'));
});

test('Epoch5-TB-4: workflow-compiler unifiedTasks retain routed owner skills instead of degrading to delivery-worker', () => {
  const wf = compileDeliveryWorkflowSync(makeTrackBSpec());
  assert.ok(wf.unifiedTasks.length >= 6);
  for (const node of wf.unifiedTasks) {
    const binding = wf.bindings.find((b) => b.task.id === node.id);
    assert.ok(binding?.routed?.owner, `expected routed.owner for ${node.id}`);
    assert.equal(node.agent, binding.routed.owner);
    assert.notEqual(node.agent, 'delivery-worker');
  }
  const agents = new Set(wf.unifiedTasks.map((n) => n.agent));
  assert.ok(agents.has('requirement_skill'));
  assert.ok(agents.has('backend_implementation_skill'));
  assert.ok(agents.has('frontend_implementation_skill'));
  assert.ok(agents.has('qa_verification_skill'));
  assert.ok(agents.has('system_assembly_skill'));
});

test('Epoch5-TB-2 & TB-3: workflow-dag aggregates per-wave token usage and re-seals release-manifest after verified Track B edits', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'aisep-epoch5-tb23-'));
  try {
    const dest = join(scratch, 'V1-release');
    const spec = makeTrackBSpec();
    const exported = exportApplication(spec, dest, {
      includeHandoff: true,
      strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
    });
    const initialInspect = inspectRelease(dest);
    assert.equal(initialInspect.integrity, 'verified');
    const initialReleaseHash = initialInspect.manifest.releaseHash;

    const registry = createHarnessRegistry({ deepseekDetected: false });
    const uiPath = join(dest, 'ui', 'index.html');
    const simulation = simulatedEvidence(dest);
    const dagRun = await registry.execute('deepseek-harness', {
      releaseDir: dest,
      executionMode: 'workflow-dag',
      strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
    }, {
      taskRunner: async (req) => {
        if (req.component === 'UI-WORKSPACE') {
          const prevHtml = readFileSync(uiPath, 'utf8');
          writeFileSync(uiPath, prevHtml.replace('</head>', '<meta name="aisep-track-b" content="epoch5"></head>'));
          return {
            status: 'completed',
            summary: 'Enhanced commercial UI shell',
            model: 'deepseek-v4-flash',
            usage: { inputTokens: 1200, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 100 },
            artifacts: simulation.produce(req),
          };
        }
        if (req.stage === 'implementation') {
          return {
            status: 'completed',
            summary: `Verified ${req.taskId}`,
            model: 'deepseek-v4-flash',
            usage: { inputTokens: 500, outputTokens: 150, cacheReadTokens: 1000, cacheWriteTokens: 0 },
            artifacts: simulation.produce(req),
          };
        }
        return { status: 'completed', summary: `Simulated ${req.taskId}`, artifacts: simulation.produce(req) };
      },
      taskVerifier: simulation.verify,
    });

    assert.equal(dagRun.ok, true, `workflow-dag failed: ${JSON.stringify({ passed: dagRun.passed, acceptance: dagRun.acceptance, taskExecutions: dagRun.taskExecutions })}`);
    assert.equal(dagRun.passed, true);
    assert.equal(dagRun.acceptance.passed, true);

    // TB-2: aggregated usage is preserved on receipt, saved harness-receipt.json, and per-task executions
    const implRuns = dagRun.taskExecutions.filter((e) => e.stage === 'implementation');
    assert.ok(implRuns.length >= 2);
    const expectedInput = 1200 + (implRuns.length - 1) * 500;
    const expectedOutput = 300 + (implRuns.length - 1) * 150;
    const expectedCacheRead = 4000 + (implRuns.length - 1) * 1000;
    const expectedCacheWrite = 100;
    assert.deepEqual(dagRun.usage, {
      inputTokens: expectedInput,
      outputTokens: expectedOutput,
      cacheReadTokens: expectedCacheRead,
      cacheWriteTokens: expectedCacheWrite,
      totalTokens: expectedInput + expectedOutput + expectedCacheRead + expectedCacheWrite,
    });
    assert.ok(dagRun.taskExecutions.every((e) => e.ok === true && Number.isInteger(e.wave) && e.wave >= 1 && e.skill === e.skillId));
    const savedReceipt = JSON.parse(readFileSync(join(dest, 'handoff', 'harness-receipt.json'), 'utf8'));
    assert.deepEqual(savedReceipt.usage, dagRun.usage);

    // TB-3: release-manifest.json is re-sealed with real post-edit hashes and verified acceptance check
    assert.equal(dagRun.manifestResealed, true);
    assert.notEqual(dagRun.releaseHash, initialReleaseHash);
    const afterInspect = inspectRelease(dest);
    assert.equal(afterInspect.integrity, 'verified');
    assert.equal(afterInspect.manifest.releaseHash, dagRun.releaseHash);
    assert.equal(afterInspect.manifest.pageHash, fileHash(readFileSync(uiPath)));
    const checks = readReleaseChecks(dest, afterInspect.manifest);
    assert.equal(checks.acceptance?.passed, true);

    // Negative check for TB-3: unverified edit when task fails MUST NOT reseal manifest
    const failDest = join(scratch, 'V1-fail');
    exportApplication(spec, failDest, { includeHandoff: true, strategy: HANDOFF_STRATEGIES.KERNEL_BACKED });
    const failSimulation = simulatedEvidence(failDest);
    const failRun = await registry.execute('deepseek-harness', {
      releaseDir: failDest,
      executionMode: 'workflow-dag',
      strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
    }, {
      taskRunner: async (req) => {
        if (req.component === 'UI-WORKSPACE') {
          const p = join(failDest, 'ui', 'index.html');
          writeFileSync(p, readFileSync(p, 'utf8') + '\n<!-- unverified -->');
          return { status: 'failed', summary: 'Simulated Track B build failure' };
        }
        return { status: 'completed', summary: 'simulated', artifacts: failSimulation.produce(req) };
      },
      taskVerifier: failSimulation.verify,
    });
    assert.equal(failRun.ok, false);
    assert.equal(inspectRelease(failDest).integrity, 'changed');

    // Direct resealReleaseManifest utility works idempotently
    const sealed = resealReleaseManifest(failDest);
    assert.equal(sealed.resealed, true);
    assert.equal(inspectRelease(failDest).integrity, 'verified');
    const secondSeal = resealReleaseManifest(failDest);
    assert.equal(secondSeal.resealed, false);
    assert.equal(exported.number, 1);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('Epoch5-TB-1: Studio export ledger records dispatched workflow events as they occur', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'aisep-epoch5-tb1-'));
  try {
    const projectDir = join(scratch, 'proj');
    const kernelDir = join(projectDir, 'kernel');
    const dbFile = join(kernelDir, 'working.sqlite');
    const spec = makeTrackBSpec();
    const { mkdirSync } = await import('node:fs');
    mkdirSync(kernelDir, { recursive: true });
    openKernel(spec.contract, { filename: dbFile }).close();
    startTrial(dbFile, {
      contract: spec.contract,
      extern: {},
      html: spec.html,
      presentation: spec.presentation,
      labels: spec.labels,
      verification: { aligned: true, scenarios: spec.contract.scenarios, passedIds: ['assetFlow'], sources: spec.contract.sources },
    });

    const mockRegistry = {
      async execute(harnessId, payload, options) {
        assert.equal(harnessId, 'deepseek-harness');
        assert.equal(payload.executionMode, 'workflow-dag');
        const compiled = JSON.parse(readFileSync(join(payload.releaseDir, 'handoff', 'compiled-workflow.json'), 'utf8'));
        const taskExecutions = compiled.bindings.map((b) => ({
          taskId: b.task.id,
          component: b.task.component,
          stage: b.task.stage,
          skillId: b.routed?.owner,
          status: 'completed',
          durationMs: 12,
        }));
        for (const task of taskExecutions) {
          options.onEvent({ type: 'task/dispatch', taskId: task.taskId, skillId: task.skillId });
          options.onEvent({ type: 'task/end', taskId: task.taskId, status: task.status });
        }
        return {
          ok: true,
          track: 'B',
          executionMode: 'workflow-dag',
          model: 'deepseek-v4-flash',
          durationMs: 96,
          usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
          taskExecutions,
          acceptance: {
            passed: true,
            durationMs: 42,
            report: { passed: true, qualityContracts: { passedCount: 3, total: 3, telemetry: { httpP95Ms: 8 } } },
          },
        };
      },
    };

    const trial = createKernelTrial(projectDir, {
      modelClient: null,
      orchestration: true,
      harnessRegistry: mockRegistry,
    });
    try {
      const snap = trial.view().kernel;
      const exported = await trial.action({
        method: 'export',
        session: snap.session,
        confirmed: true,
        number: snap.working.revision,
        hash: snap.working.hash,
        requestId: 'tb1-export-dag',
        harnessId: 'deepseek-harness',
        strategy: HANDOFF_STRATEGIES.KERNEL_BACKED,
        executionMode: 'workflow-dag',
      });
      assert.equal(exported.harnessResult.ok, true);
      assert.deepEqual(exported.harnessResult.usage, { inputTokens: 100, outputTokens: 50, totalTokens: 150 });
      assert.ok(existsSync(join(exported.directory, 'handoff', 'compiled-workflow.json')));

      const runs = readKernelRuns(projectDir);
      const delivery = runs.find((r) => r.requestId === 'tb1-export-dag');
      assert.ok(delivery, 'expected delivery orchestration run');
      assert.equal(delivery.status, 'completed');

      const planNode = delivery.nodes.find((n) => n.stage === 'module-b-plan');
      assert.ok(planNode, 'module-b-plan node must be recorded from handoff.workflow');
      assert.equal(planNode.status, 'completed');

      const taskNodes = delivery.nodes.filter((n) => n.stage === 'module-c-task');
      assert.ok(taskNodes.length >= 6);
      assert.ok(taskNodes.every((n) => n.status === 'completed'), 'every completed workflow-dag task must be recorded as completed');

      const ledgerEntries = delivery.ledger || [];
      assert.ok(ledgerEntries.some((e) => e.agent === 'delivery-orchestrator' && e.status === 'completed'));
      const harnessEntries = ledgerEntries.filter((e) => e.agent === 'coding-harness');
      assert.equal(harnessEntries.length, taskNodes.length);
      assert.ok(harnessEntries.every((e) => e.status === 'completed'));
      assert.ok(harnessEntries.every((e) => /^Wave \d+ · TASK-/u.test(e.summary)), `expected numbered Wave summaries, got: ${harnessEntries.map((e) => e.summary).join('; ')}`);
      assert.ok(harnessEntries.every((e) => !e.summary.includes('(kernel)')), 'expected real skill names in ledger summaries');
    } finally {
      trial.close();
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
