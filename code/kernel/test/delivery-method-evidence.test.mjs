import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileDeliveryWorkflow, compileDeliveryWorkflowSync } from '../orchestration/index.mjs';
import { createHarnessRegistry } from '../adapters/harness-adapter.mjs';
import { exportApplication } from '../export/index.mjs';
import { entryContract } from './coord-fixture.mjs';
import { simulatedEvidence } from './harness-evidence-fixture.mjs';
import { validateContract } from '../runtime/contract.mjs';
import { replay } from '../runtime/replay.mjs';

const vGuidance = { slices: { processHints: { methodologySignals: [
  { methodologyId: 'v_model', boost: 2, sourceId: 'synthetic-method-comparison' },
] } } };
const executable = workflow => workflow.bindings.map(({ task, constraints }) => ({ id: task.id,
  outputs: task.outputs, criteria: task.acceptanceCriteria, dependsOn: task.dependsOn,
  requiredGates: constraints.requiredGates }));

function specification(withScenario) {
  const contract = { ...entryContract(), roles: ['member', 'other'], qualityContracts: [{ id: 'quality',
    label: 'No HTTP errors', sources: ['request'], metric: 'http_error_rate_pct', operator: 'eq', target: 0, unit: 'pct' }] };
  contract.scenarios = withScenario ? [{ id: 'ownerDeletion', sources: ['request'], steps: [
    { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { alias: 'one' }, expect: { status: 'ok', id: 1 } },
    { actor: { id: 'b', roles: ['member'] }, command: 'remove', input: { id: 1 },
      expect: { status: 'denied', code: 'GUARD', ruleId: 'remove' } },
    { actor: { id: 'a', roles: ['member'] }, query: 'list', expect: { status: 'ok',
      rows: [{ _id: 1, _createdBy: 'a', alias: 'one', ownerKey: 'a' }] } },
  ] }] : [];
  return { number: 1, contract };
}

test('V model turns explicit scenarios into an early verification design consumed by implementation and QA', () => {
  const spec = specification(true);
  validateContract(spec.contract);
  assert.equal(replay(spec.contract).passed, true);
  const iterative = compileDeliveryWorkflowSync(spec);
  const vmodel = compileDeliveryWorkflowSync(spec, { guidancePack: vGuidance });
  assert.equal(iterative.processPlan.methodology.selectedId, 'iterative_incremental');
  assert.equal(vmodel.processPlan.methodology.selectedId, 'v_model');
  const design = vmodel.bindings.find(binding => binding.task.id === 'TASK-REQ-V-ACCEPTANCE')?.task;
  assert.ok(design);
  assert.deepEqual(design.outputs, ['verification_design.json']);
  assert.ok(design.requirementRefs.includes('A:ownerDeletion'));
  assert.ok(design.dependsOn.includes('TASK-REQ-001'));
  const implementation = vmodel.bindings.find(binding => binding.task.component === 'BE-ENGINE').task;
  const verification = vmodel.bindings.find(binding => binding.task.component === 'QA-SCENARIOS').task;
  assert.ok(implementation.dependsOn.includes(design.id));
  assert.ok(vmodel.bindings.find(binding => binding.task.component === 'BE-ENGINE').constraints.requiredGates.includes('verification_design_accepted'));
  assert.deepEqual(design.producesGates, ['verification_design_accepted']);
  const unrelated = vmodel.bindings.find(binding => binding.task.component === 'BE-STORAGE');
  assert.equal(unrelated.task.dependsOn.includes(design.id), false);
  assert.equal(unrelated.constraints.requiredGates.includes('verification_design_accepted'), false);
  assert.ok(verification.inputs.includes('verification_design.json'));
  assert.ok(verification.dependsOn.includes(design.id));
  assert.ok(vmodel.graph.edges.some(edge => edge.source === design.id && edge.target === verification.id && edge.rules.includes('artifact')));
  assert.ok(vmodel.bindings.find(binding => binding.task.stage === 'delivery').constraints.requiredGates.includes('acceptance_verified'));
  assert.equal(iterative.bindings.some(binding => binding.task.id === design.id), false);
  assert.notDeepEqual(executable(iterative), executable(vmodel));
});

test('method labels alone do not invent a verification design when no scenario is specified', () => {
  const spec = specification(false);
  validateContract(spec.contract);
  const iterative = compileDeliveryWorkflowSync(spec);
  const vmodel = compileDeliveryWorkflowSync(spec, { guidancePack: vGuidance });
  assert.equal(iterative.processPlan.methodology.selectedId, 'iterative_incremental');
  assert.equal(vmodel.processPlan.methodology.selectedId, 'v_model');
  assert.deepEqual(executable(iterative), executable(vmodel));
  assert.equal(vmodel.decomposition.methodAdaptation.reason, 'no_explicit_scenarios');
});

test('both compiler entry points carry the method-specific graph to the handoff consumer', async t => {
  const spec = { ...specification(true), guidancePack: vGuidance,
    html: '<!doctype html><html><body>local test</body></html>' };
  const sync = compileDeliveryWorkflowSync(spec);
  const asyncWorkflow = await compileDeliveryWorkflow(spec);
  assert.deepEqual(executable(sync), executable(asyncWorkflow));
  const root = mkdtempSync(join(tmpdir(), 'aisep-method-handoff-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'release');
  exportApplication(spec, directory, { includeHandoff: true });
  const simulation = simulatedEvidence(directory), requests = [];
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: directory, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    requests.push(request);
    if (request.taskId === 'TASK-REQ-V-ACCEPTANCE') return { status: 'completed' };
    return { status: 'completed', artifacts: simulation.produce(request) };
  }, taskVerifier: simulation.verify });
  const designRequest = requests.find(request => request.taskId === 'TASK-REQ-V-ACCEPTANCE');
  assert.deepEqual(designRequest.methodologyEvidence.scenarioIds, ['ownerDeletion']);
  assert.ok(designRequest.requirementRefs.includes('A:ownerDeletion'));
  assert.match(designRequest.prompt, /Verification design scenario IDs: ownerDeletion/);
  assert.equal(run.taskExecutions.find(item => item.taskId === designRequest.taskId).reason.code, 'TASK_ARTIFACT_MISSING');
  assert.equal(run.taskExecutions.find(item => item.component === 'BE-ENGINE').status, 'blocked');
  assert.equal(run.taskExecutions.find(item => item.component === 'QA-SCENARIOS').status, 'blocked');
  assert.equal(run.ok, false);
});

test('an injected method task produces a checked design before its gate opens; task checks remain simulated', { timeout: 15000 }, async t => {
  const spec = { ...specification(true), guidancePack: vGuidance,
    html: '<!doctype html><html><body>local test</body></html>' };
  const root = mkdtempSync(join(tmpdir(), 'aisep-method-positive-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'release');
  exportApplication(spec, directory, { includeHandoff: true });
  const simulated = simulatedEvidence(directory);
  const methodFolder = join(directory, 'handoff', 'method-test');
  const run = await createHarnessRegistry({ env: {} }).execute('deepseek-harness', {
    releaseDir: directory, executionMode: 'workflow-dag',
  }, { taskRunner: async request => {
    if (request.taskId !== 'TASK-REQ-V-ACCEPTANCE')
      return { status: 'completed', artifacts: simulated.produce(request) };
    mkdirSync(methodFolder, { recursive: true });
    const scenarios = spec.contract.scenarios.map(scenario => ({ id: scenario.id, sources: scenario.sources,
      checks: scenario.steps.map(step => ({ operation: step.command ?? step.query, expected: step.expect })) }));
    writeFileSync(join(methodFolder, 'design.json'), JSON.stringify({ specVersion: spec.number, scenarios, status: 'planned' }));
    return { status: 'completed', artifacts: [{ id: 'verification_design.json', path: 'handoff/method-test/design.json' }] };
  }, taskVerifier: async (request, context) => {
    if (request.taskId !== 'TASK-REQ-V-ACCEPTANCE') return simulated.verify(request, context);
    const actual = JSON.parse(readFileSync(join(methodFolder, 'design.json'), 'utf8'));
    assert.equal(actual.specVersion, 1);
    assert.equal(actual.status, 'planned');
    assert.deepEqual(actual.scenarios.map(s => [s.id, s.sources, s.checks.map(check => check.operation)]),
      [['ownerDeletion', ['request'], ['create', 'remove', 'list']]]);
    assert.deepEqual(actual.scenarios[0].checks[1].expected, { status: 'denied', code: 'GUARD', ruleId: 'remove' });
    writeFileSync(join(methodFolder, 'review.json'), JSON.stringify({ simulated: true, checked: 'scenario mapping' }));
    return { passed: true, checks: request.acceptanceCriteria.map(criterion => ({ criterion, passed: true,
      evidencePath: 'handoff/method-test/review.json' })) };
  } });
  assert.equal(run.ok, true);
  const design = run.taskExecutions.find(item => item.taskId === 'TASK-REQ-V-ACCEPTANCE');
  const implementation = run.taskExecutions.find(item => item.component === 'BE-ENGINE');
  assert.equal(design.verificationIndependence, 'unknown');
  assert.ok(Date.parse(design.endedAt) <= Date.parse(implementation.startedAt));
  assert.ok(run.trace.some(event => event.type === 'task/gate_satisfied' && event.gate === 'verification_design_accepted'));
  assert.equal(run.acceptance.report.independentScenarios, 0);
  assert.equal(run.acceptance.report.independentCoverage, 'untested');
});
