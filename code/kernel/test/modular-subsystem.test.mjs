import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyPresentationPatch,
  compileContractDelta,
  deriveFallbackPresentation,
  validatePresentation,
} from '../dsl/index.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { replay } from '../runtime/replay.mjs';
import { renderPresentationHtml } from '../render/index.mjs';

function baseSubsystemContract() {
  return {
    version: 'rdl-k/1',
    roles: ['operator', 'approver'],
    entities: [
      {
        id: 'catalog_item',
        fields: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
      },
      {
        id: 'work_order',
        fields: [
          { id: 'ref_code', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
          { id: 'status', type: 'enum', values: ['pending', 'approved'], required: true, default: 'pending' },
        ],
      },
    ],
    commands: [
      {
        id: 'addCatalogItem',
        sources: ['s1'],
        roles: ['operator'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'qty', type: 'integer', required: true, min: 0 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'catalog_item', set: { code: ['input', 'code'], qty: ['input', 'qty'] } }],
        modifies: ['catalog_item.code', 'catalog_item.qty'],
        ensures: [['eq', ['row', 'code'], ['input', 'code']]],
      },
      {
        id: 'createWorkOrder',
        sources: ['s1'],
        roles: ['operator'],
        input: [
          { id: 'ref_code', type: 'text', required: true },
          { id: 'amount', type: 'integer', required: true, min: 1 },
        ],
        guard: ['gt', ['len', ['input', 'ref_code']], 0],
        effects: [{ op: 'insert', entity: 'work_order', set: { ref_code: ['input', 'ref_code'], amount: ['input', 'amount'], status: 'pending' } }],
        modifies: ['work_order.ref_code', 'work_order.amount', 'work_order.status'],
        ensures: [['eq', ['row', 'status'], 'pending']],
      },
    ],
    queries: [
      { id: 'listCatalogItems', sources: ['s1'], roles: ['operator', 'approver'], entity: 'catalog_item', where: true, fields: ['_id', 'code', 'qty'] },
      { id: 'listWorkOrders', sources: ['s1'], roles: ['operator', 'approver'], entity: 'work_order', where: true, fields: ['_id', 'ref_code', 'amount', 'status'] },
    ],
    invariants: [
      { id: 'qtyNonNeg', sources: ['s1'], check: ['not', ['exists', 'catalog_item', ['lt', ['row', 'qty'], 0]]] },
    ],
    gaps: [],
    sources: [{ id: 's1', text: 'Track catalog items and work orders.' }],
    scenarios: [
      {
        id: 'base_flow',
        sources: ['s1'],
        initial: {
          work_order: [
            { _id: 1, _rev: 1, _createdAt: '2026-01-01T00:00:00Z', _createdBy: 'u1', ref_code: 'WO-001', amount: 100, status: 'pending' },
          ],
        },
        steps: [
          { actor: { id: 'u1', roles: ['operator'] }, command: 'addCatalogItem', input: { code: 'SKU-1', qty: 10 }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'u1', roles: ['operator'] }, query: 'listWorkOrders', input: {}, expect: { status: 'ok', rows: [{ _id: 1, ref_code: 'WO-001', amount: 100, status: 'pending' }] } },
        ],
      },
    ],
  };
}

test('compileContractDelta: adds parent platform subsystem while freezing base entity & backfilling initial rows', () => {
  const base = baseSubsystemContract();
  const delta = {
    subsystems: [
      { id: 'hq', label: 'Group HQ', entities: ['division', 'budget'] },
      { id: 'ops', label: 'Operations', entities: ['catalog_item', 'work_order'] },
    ],
    addRoles: ['director'],
    addSources: [{ id: 's2', text: 'Add parent division and budget control above work orders.' }],
    addEntities: [
      { id: 'division', fields: [{ id: 'name', type: 'text', required: true }] },
      {
        id: 'budget',
        fields: [
          { id: 'division_id', type: 'ref(division)', required: true },
          { id: 'limit_amount', type: 'integer', required: true, min: 1 },
        ],
      },
    ],
    extendEntities: [
      { id: 'work_order', addFields: [{ id: 'budget_id', type: 'ref(budget)', required: false }] },
    ],
    addCommands: [
      {
        id: 'createDivision',
        sources: ['s2'],
        roles: ['director'],
        input: [{ id: 'name', type: 'text', required: true }],
        guard: ['gt', ['len', ['input', 'name']], 0],
        effects: [{ op: 'insert', entity: 'division', set: { name: ['input', 'name'] } }],
        modifies: ['division.name'],
        ensures: [['eq', ['row', 'name'], ['input', 'name']]],
      },
      {
        id: 'createBudget',
        sources: ['s2'],
        roles: ['director'],
        input: [
          { id: 'division_id', type: 'ref(division)', required: true },
          { id: 'limit_amount', type: 'integer', required: true, min: 1 },
        ],
        // Even with an explicit exists(...) guard, runtime ref() check must fire TYPE before GUARD!
        guard: ['and', ['exists', 'division', ['eq', ['row', '_id'], ['input', 'division_id']]], ['gt', ['input', 'limit_amount'], 0]],
        effects: [{ op: 'insert', entity: 'budget', set: { division_id: ['input', 'division_id'], limit_amount: ['input', 'limit_amount'] } }],
        modifies: ['budget.division_id', 'budget.limit_amount'],
        ensures: [['gt', ['row', 'limit_amount'], 0]],
      },
    ],
    addQueries: [
      { id: 'listDivisions', sources: ['s2'], roles: ['director', 'operator'], entity: 'division', where: true, fields: ['_id', 'name'] },
      { id: 'listBudgets', sources: ['s2'], roles: ['director', 'operator'], entity: 'budget', where: true, fields: ['_id', 'division_id', 'limit_amount'] },
    ],
    addScenarios: [
      {
        id: 'hq_ref_integrity',
        sources: ['s2'],
        steps: [
          { actor: { id: 'd1', roles: ['director'] }, command: 'createDivision', input: { name: 'North Plant' }, expect: { status: 'ok', id: 1 } },
          { actor: { id: 'd1', roles: ['director'] }, command: 'createBudget', input: { division_id: 999, limit_amount: 5000 }, expect: { status: 'invalid', code: 'TYPE', ruleId: 'createBudget' } },
          { actor: { id: 'd1', roles: ['director'] }, command: 'createBudget', input: { division_id: 1, limit_amount: 5000 }, expect: { status: 'ok', id: 1 } },
        ],
      },
    ],
  };

  const compiled = compileContractDelta(base, delta, ['Add parent division and budget control above work orders.']);
  assert.equal(compiled.contract.entities.length, 4);
  assert.deepEqual(compiled.summary.frozenEntities, ['catalog_item']);
  assert.equal(compiled.subsystems.length, 2);
  // Preserved V1 scenario initial row got automatic null backfill for budget_id!
  assert.equal(compiled.contract.scenarios[0].initial.work_order[0].budget_id, null);

  // Replay BOTH preserved V1 scenario and new HQ ref integrity scenario!
  const report = replay(compiled.contract, compiled.contract.scenarios, { now: '2026-01-01T00:00:00Z' });
  assert.equal(report.passed, true, JSON.stringify(report.scenarios, null, 2));

  // Direct runtime verification: nonexistent ref(division)=999 returns invalid/TYPE even when guard also checks exists(...)!
  const k = openKernel(compiled.contract);
  const badRef = k.command('createBudget', { id: 'd1', roles: ['director'] }, { division_id: 999, limit_amount: 5000 });
  assert.equal(badRef.status, 'invalid');
  assert.equal(badRef.code, 'TYPE');
  k.close();
});

test('Presentation (P): validates and patches 2-level subsystems + renders top subsystem bar', () => {
  const base = baseSubsystemContract();
  const pres = deriveFallbackPresentation(base, {});
  const patched = applyPresentationPatch(pres, {
    appPatch: {
      brandTitle: 'Enterprise Platform',
      navigation: 'sidebar',
      subsystems: [
        { id: 'hq', title: 'Group HQ' },
        { id: 'ops', title: 'Operations' },
      ],
    },
    ops: [
      { op: 'setViewGroup', viewId: pres.views[0].id, group: 'ops' },
      {
        op: 'addView',
        view: {
          id: 'hq_overview',
          title: 'HQ Overview',
          group: 'hq',
          roles: ['operator', 'approver'],
          root: { id: 'hq_root', type: 'stack', dir: 'v', children: [{ id: 'hq_callout', type: 'callout', title: 'HQ', body: 'Top layer', tone: 'info' }] },
        },
      },
    ],
    styleOverrides: [
      { target: 'app::brand', style: { color: 'indigo', fontWeight: 'bold' } },
    ],
  });

  const check = validatePresentation(base, patched.presentation);
  assert.equal(check.ok, true, JSON.stringify(check.errors));
  assert.equal(patched.presentation.subsystems.length, 2);
  assert.equal(patched.presentation.overrides.length, 1);

  const html = renderPresentationHtml({ contract: base, presentation: patched.presentation });
  assert.match(html, /dsl-subsystem-bar/);
});
