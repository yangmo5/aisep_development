import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { compileContract } from '../runtime/contract.mjs';
import { deriveBaselineQualityContracts, evaluateQualityContracts } from '../runtime/quality.mjs';
import {
  CAPABILITY_REGISTRY,
  compileDeliveryWorkflow,
  getNextDispatchableTasks,
  isDispatchable,
  resolveDependencies,
  routeSingleTask,
} from '../orchestration/index.mjs';

const skillsRoot = fileURLToPath(new URL('../../software_engineering_templates/', import.meta.url));

function compactSpec() {
  return {
    number: 1,
    contract: {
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
    },
    presentation: {
      version: 'aisep-p/1',
      views: [{ id: 'items', title: 'Items', roles: ['owner'], root: { id: 't1', type: 'table', query: 'listItems' } }],
    },
  };
}

function enterpriseSpec() {
  return {
    number: 2,
    contract: {
      version: 'rdl-k/1',
      roles: ['warehouse', 'buyer', 'finance', 'gm'],
      entities: [
        { id: 'material', fields: [{ id: 'sku', type: 'text', required: true }, { id: 'stock_qty', type: 'integer', required: true }] },
        { id: 'factory', fields: [{ id: 'code', type: 'text', required: true }] },
        { id: 'budget', fields: [{ id: 'factory_id', type: 'ref(factory)', required: true }, { id: 'limit_amt', type: 'integer', required: true }, { id: 'frozen', type: 'boolean', default: false }] },
        { id: 'order', fields: [{ id: 'budget_id', type: 'ref(budget)', required: false }, { id: 'amount', type: 'integer', required: true }, { id: 'status', type: 'enum', values: ['pending', 'approved', 'rejected'], default: 'pending' }] },
      ],
      commands: [
        { id: 'createMaterial', sources: ['s1'], roles: ['warehouse'], input: [{ id: 'sku', type: 'text', required: true }, { id: 'stock_qty', type: 'integer', required: true }], guard: true, effects: [{ op: 'insert', entity: 'material', set: { sku: ['input', 'sku'], stock_qty: ['input', 'stock_qty'] } }], modifies: ['material.sku', 'material.stock_qty'], ensures: [] },
        { id: 'createFactory', sources: ['s2'], roles: ['gm'], input: [{ id: 'code', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'factory', set: { code: ['input', 'code'] } }], modifies: ['factory.code'], ensures: [] },
        { id: 'createBudget', sources: ['s2'], roles: ['gm'], input: [{ id: 'factory_id', type: 'ref(factory)', required: true }, { id: 'limit_amt', type: 'integer', required: true }], guard: true, effects: [{ op: 'insert', entity: 'budget', set: { factory_id: ['input', 'factory_id'], limit_amt: ['input', 'limit_amt'], frozen: false } }], modifies: ['budget.factory_id', 'budget.limit_amt', 'budget.frozen'], ensures: [] },
        { id: 'submitOrder', sources: ['s2'], roles: ['buyer'], input: [{ id: 'budget_id', type: 'ref(budget)', required: false }, { id: 'amount', type: 'integer', required: true }], guard: ['exists', 'budget', ['and', ['eq', ['row', '_id'], ['input', 'budget_id']], ['not', ['row', 'frozen']], ['gte', ['row', 'limit_amt'], ['input', 'amount']]]], effects: [{ op: 'insert', entity: 'order', set: { budget_id: ['input', 'budget_id'], amount: ['input', 'amount'], status: 'pending' } }], modifies: ['order.budget_id', 'order.amount', 'order.status'], ensures: [] },
        { id: 'approveOrder', sources: ['s1'], roles: ['finance'], target: { entity: 'order', by: 'id' }, input: [{ id: 'id', type: 'integer', required: true }], guard: ['eq', ['row', 'status'], 'pending'], effects: [{ op: 'update', entity: 'order', set: { status: 'approved' } }], modifies: ['order.status'], ensures: [] },
      ],
      queries: [
        { id: 'listMaterials', sources: ['s1'], roles: ['warehouse', 'buyer', 'finance'], entity: 'material', where: true, fields: ['_id', 'sku', 'stock_qty'] },
        { id: 'listFactories', sources: ['s2'], roles: ['gm'], entity: 'factory', where: true, fields: ['_id', 'code'] },
        { id: 'listBudgets', sources: ['s2'], roles: ['gm', 'buyer', 'finance'], entity: 'budget', where: true, fields: ['_id', 'factory_id', 'limit_amt', 'frozen'] },
        { id: 'listOrders', sources: ['s1'], roles: ['warehouse', 'buyer', 'finance', 'gm'], entity: 'order', where: true, fields: ['_id', 'budget_id', 'amount', 'status'] },
      ],
      invariants: [
        { id: 'stockNonNeg', sources: ['s1'], check: ['not', ['exists', 'material', ['lt', ['row', 'stock_qty'], 0]]] },
        { id: 'budgetPos', sources: ['s2'], check: ['not', ['exists', 'budget', ['lte', ['row', 'limit_amt'], 0]]] },
        { id: 'orderPos', sources: ['s1'], check: ['not', ['exists', 'order', ['lte', ['row', 'amount'], 0]]] },
      ],
      qualityContracts: [
        { id: 'apiP95', label: 'API P95 <= 200ms', sources: ['s2'], metric: 'http_p95_ms', operator: 'lte', target: 200, unit: 'ms', conditions: { workload: 'acceptance' } },
        { id: 'authIso', label: 'Auth isolation 100%', sources: ['s2'], metric: 'auth_isolation_pass_rate', operator: 'eq', target: 100, unit: 'pct' },
      ],
      scenarios: [
        {
          id: 'orderFlow',
          sources: ['s2'],
          qualityRefs: ['apiP95', 'authIso'],
          steps: [{ actor: { id: 'g1', roles: ['gm'] }, command: 'createFactory', input: { code: 'F1' }, expect: { status: 'ok', id: 1 } }],
        },
      ],
      gaps: [],
      sources: [{ id: 's1', text: 'V1 core operations' }, { id: 's2', text: 'V2 parent multi-factory budget controls' }],
    },
    presentation: {
      version: 'aisep-p/1',
      subsystems: [{ id: 'supply', title: 'Supply Chain' }, { id: 'group', title: 'Group Platform' }],
      views: [
        { id: 'v_mat', group: 'supply', title: 'Materials', roles: ['warehouse', 'buyer'], root: { id: 't1', type: 'table', query: 'listMaterials' } },
        { id: 'v_ord', group: 'supply', title: 'Orders', roles: ['buyer', 'finance'], root: { id: 't2', type: 'table', query: 'listOrders' } },
        { id: 'v_fac', group: 'group', title: 'Factories', roles: ['gm'], root: { id: 't3', type: 'table', query: 'listFactories' } },
        { id: 'v_bud', group: 'group', title: 'Budgets', roles: ['gm'], root: { id: 't4', type: 'table', query: 'listBudgets' } },
      ],
    },
  };
}

test('Every registered skill in CAPABILITY_REGISTRY points to an existing curated skill document on disk', () => {
  assert.equal(CAPABILITY_REGISTRY.length, 13);
  for (const skill of CAPABILITY_REGISTRY) {
    assert.ok(skill.skillPath, `${skill.id} missing skillPath`);
    assert.ok(existsSync(join(skillsRoot, skill.skillPath)), `Missing skill file: ${skill.skillPath}`);
  }
});

test('Quality Contracts (K) validate unit compatibility, link kappa: A -> 2^K, and evaluate Pass(k, D)', () => {
  const ent = enterpriseSpec();
  const compiled = compileContract(ent.contract);
  assert.equal(compiled.qualityContracts.length, 2);

  // Reject incompatible unit (ms metric with pct unit)
  const badUnit = structuredClone(ent.contract);
  badUnit.qualityContracts[0].unit = 'pct';
  assert.throws(() => compileContract(badUnit), /CONTRACT|Invalid contract/);

  // Reject dangling qualityRef on scenario A
  const badRef = structuredClone(ent.contract);
  badRef.scenarios[0].qualityRefs = ['nonexistentQuality'];
  assert.throws(() => compileContract(badRef), /CONTRACT|Invalid contract/);

  // Pass(k, D) passes when measured telemetry meets thresholds
  const passReport = evaluateQualityContracts(ent.contract.qualityContracts, {
    allLatenciesMs: [12, 24, 48, 85],
    totalRequests: 4,
    unexpected5xxCount: 0,
    authChecksTotal: 10,
    authChecksPassed: 10,
  }, ent.contract.scenarios);
  assert.equal(passReport.passed, true);
  assert.equal(passReport.passedCount, 2);
  assert.equal(passReport.scenarioQuality[0].status, 'passed');

  // Pass(k, D) fails honestly when latency exceeds threshold
  const failReport = evaluateQualityContracts(ent.contract.qualityContracts, {
    allLatenciesMs: [50, 120, 380],
    totalRequests: 3,
    unexpected5xxCount: 0,
    authChecksTotal: 10,
    authChecksPassed: 10,
  }, ent.contract.scenarios);
  assert.equal(failReport.passed, false);
  assert.equal(failReport.failedCount, 1);
  assert.equal(failReport.scenarioQuality[0].status, 'failed');

  // Derived baseline defaults synthesize cleanly
  const defaults = deriveBaselineQualityContracts(ent.contract);
  assert.equal(defaults.length, 4);
});

test('Module B + C compiles compact single-entity spec into a lean 6-node DAG with 100% Gamma coverage', async () => {
  const wf = await compileDeliveryWorkflow(compactSpec());
  assert.equal(wf.dispatchable, true);
  assert.equal(wf.processPlan.characterization.complexityTier, 'compact');
  assert.equal(wf.processPlan.methodology.selectedId, 'prototype_first');
  assert.equal(wf.graph.acyclic, true);
  assert.equal(wf.graph.tasks.length, 6);
  assert.equal(wf.decomposition.coverage.ratio, 1);
  assert.deepEqual(wf.decomposition.coverage.uncoveredObjects, []);
  assert.equal(wf.routing.ok, true);
});

test('Module B + C compiles enterprise multi-subsystem spec into parallel DAG with 100% Gamma coverage & Eq. 24 dispatch waves', async () => {
  const wf = await compileDeliveryWorkflow(enterpriseSpec());
  assert.equal(wf.dispatchable, true);
  assert.equal(wf.processPlan.characterization.complexityTier, 'enterprise');
  assert.equal(wf.processPlan.methodology.selectedId, 'hybrid_iterative_v_model');
  assert.equal(wf.graph.acyclic, true);
  assert.ok(wf.graph.tasks.length >= 11, `Expected >=11 tasks, got ${wf.graph.tasks.length}`);
  assert.equal(wf.decomposition.coverage.ratio, 1);
  assert.ok(wf.graph.waves.some(w => w.length >= 2), 'Expected parallel execution waves');
  assert.ok(wf.graph.edgeFamilyCounts.artifact > 0);
  assert.ok(wf.graph.edgeFamilyCounts.gate > 0);
  assert.ok(wf.graph.edgeFamilyCounts.template > 0);

  // Verify Paper Eq. (24) Dispatchable wave progression
  const accepted = new Set();
  const satisfiedGates = new Set();
  let steps = 0;
  while (accepted.size < wf.bindings.length && steps < 20) {
    steps++;
    // Once verification tasks complete, delivery acceptance gate becomes satisfied
    const allQaDone = wf.bindings.filter(b => b.task.stage === 'verification').every(b => accepted.has(b.task.id));
    if (allQaDone) satisfiedGates.add('acceptance_verified');
    const ready = getNextDispatchableTasks(wf, { acceptedTasks: accepted, satisfiedGates });
    assert.ok(ready.length > 0, `Stalled before completion at step ${steps}`);
    for (const b of ready) {
      accepted.add(b.task.id);
      for (const gate of b.task.producesGates ?? []) satisfiedGates.add(gate);
    }
  }
  assert.equal(accepted.size, wf.bindings.length);

  // Delivery node is strictly blocked if acceptance_verified gate is NOT satisfied
  const asm = wf.bindings.find(b => b.task.stage === 'delivery');
  const allExceptAsm = new Set(wf.bindings.map(b => b.task.id).filter(id => id !== asm.task.id));
  const blocked = isDispatchable(wf, asm.task.id, { acceptedTasks: allExceptAsm, satisfiedGates: [] });
  assert.equal(blocked.dispatchable, false);
  assert.ok(blocked.reasons.some(r => r.includes('UNSATISFIED_GATES:acceptance_verified')));
});

test('Dependency Resolver detects cycles strictly without silently deleting edges', () => {
  const tasks = [
    { id: 'T1', stage: 'implementation', inputs: ['b.out'], outputs: ['a.out'], dependencyHints: [] },
    { id: 'T2', stage: 'implementation', inputs: ['a.out'], outputs: ['b.out'], dependencyHints: [] },
  ];
  const graph = resolveDependencies(tasks);
  assert.equal(graph.acyclic, false);
  assert.equal(graph.ok, false);
  assert.deepEqual(graph.cycleNodes.sort(), ['T1', 'T2']);
});

test('Capability Router emits bottom symbol (⊥) with feedback on miss and supports bounded reverse decomposition', async () => {
  const miss = await routeSingleTask({
    id: 'TASK-X-001',
    stage: 'operations',
    taskType: 'quantum_hardware_driver',
    title: 'Calibrate custom quantum device',
    outputs: ['quantum_firmware.bin'],
  });
  assert.equal(miss.status, 'unresolved');
  assert.equal(miss.symbol, '⊥');
  assert.equal(miss.feasibility, 'infeasible');
  assert.equal(miss.owner, null);

  // Reverse decomposition via judge hook splits multi-skill task without mutating original graph
  const split = await routeSingleTask(
    {
      id: 'TASK-COMBO-001',
      stage: 'implementation',
      taskType: 'backend',
      title: 'Implement backend API and frontend screen together',
      outputs: ['domain_service_api', 'web_application_ui'],
    },
    {
      judge: async (t, _cands, { round }) => {
        if (round === 0) {
          return {
            decision: 'multi',
            reason: 'Requires separate backend and frontend skills.',
            subTasks: [
              { taskType: 'backend', stage: 'implementation', outputs: ['domain_service_api'], ownerHint: 'backend_implementation_skill' },
              { taskType: 'frontend', stage: 'implementation', outputs: ['web_application_ui'], ownerHint: 'frontend_implementation_skill' },
            ],
          };
        }
        return null;
      },
    },
  );
  assert.equal(split.status, 'split');
  assert.equal(split.feasibility, 'split');
  assert.equal(split.subTasks.length, 2);
  assert.equal(split.subTasks[0].owner, 'backend_implementation_skill');
  assert.equal(split.subTasks[1].owner, 'frontend_implementation_skill');
});
