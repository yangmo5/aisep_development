import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildBlueprintModel } from '../src/kernel-blueprint-model.mjs'

const prevSpec = {
  number: 1,
  contract: {
    version: 'rdl-k/1',
    roles: ['warehouse', 'buyer'],
    entities: [
      { id: 'material', fields: [{ id: 'sku', type: 'text', required: true }] },
      { id: 'purchase_order', fields: [{ id: 'po_code', type: 'text', required: true }, { id: 'status', type: 'enum', values: ['pending', 'approved'], default: 'pending' }] },
    ],
    commands: [
      { id: 'createMaterial', sources: ['s1'], roles: ['warehouse'], input: [{ id: 'sku', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'material', set: { sku: ['input', 'sku'] } }], modifies: ['material.sku'], ensures: [] },
      { id: 'submitPO', sources: ['s1'], roles: ['buyer'], input: [{ id: 'po_code', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'purchase_order', set: { po_code: ['input', 'po_code'], status: 'pending' } }], modifies: ['purchase_order.po_code', 'purchase_order.status'], ensures: [] },
    ],
    queries: [
      { id: 'listMaterials', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'material', where: true, fields: ['_id', 'sku'] },
      { id: 'listPOs', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'purchase_order', where: true, fields: ['_id', 'po_code', 'status'] },
    ],
    invariants: [],
    scenarios: [],
    gaps: [],
    sources: [{ id: 's1', text: 'V1 supply chain' }],
  },
  labels: {
    roles: { warehouse: '仓管', buyer: '采购员' },
    entities: { material: '物料', purchase_order: '采购单' },
    commands: { createMaterial: '新建物料', submitPO: '提交采购单' },
  },
}

const nextSpec = {
  number: 2,
  contract: {
    ...prevSpec.contract,
    roles: ['warehouse', 'buyer', 'gm'],
    entities: [
      ...prevSpec.contract.entities.slice(0, 1),
      {
        id: 'purchase_order',
        fields: [
          { id: 'po_code', type: 'text', required: true },
          { id: 'status', type: 'enum', values: ['pending', 'approved'], default: 'pending' },
          { id: 'budget_id', type: 'ref(budget)', required: false },
        ],
      },
      { id: 'budget', fields: [{ id: 'name', type: 'text', required: true }, { id: 'limit', type: 'integer', required: true }, { id: 'frozen', type: 'boolean', default: false }] },
    ],
    commands: [
      prevSpec.contract.commands[0],
      {
        id: 'submitPO',
        sources: ['s2'],
        roles: ['buyer'],
        input: [{ id: 'po_code', type: 'text', required: true }, { id: 'budget_id', type: 'ref(budget)', required: false }],
        guard: ['exists', 'budget', ['and', ['eq', ['row', '_id'], ['input', 'budget_id']], ['not', ['row', 'frozen']], ['gte', ['row', 'limit'], ['sum', 'purchase_order', ['eq', ['row', 'budget_id'], ['row', '_id', 1]], 1]]]],
        effects: [{ op: 'insert', entity: 'purchase_order', set: { po_code: ['input', 'po_code'], status: 'pending', budget_id: ['input', 'budget_id'] } }],
        modifies: ['purchase_order.po_code', 'purchase_order.status', 'purchase_order.budget_id'],
        ensures: [],
      },
      { id: 'createBudget', sources: ['s2'], roles: ['gm'], input: [{ id: 'name', type: 'text', required: true }], guard: true, effects: [{ op: 'insert', entity: 'budget', set: { name: ['input', 'name'], limit: 100, frozen: false } }], modifies: ['budget.name', 'budget.limit', 'budget.frozen'], ensures: [] },
    ],
    queries: [
      ...prevSpec.contract.queries,
      { id: 'listBudgets', sources: ['s2'], roles: ['gm', 'buyer'], entity: 'budget', where: true, fields: ['_id', 'name', 'limit', 'frozen'] },
    ],
    invariants: [
      { id: 'budgetLimitPositive', sources: ['s2'], check: ['not', ['exists', 'budget', ['lte', ['row', 'limit'], 0]]] },
    ],
    sources: [...prevSpec.contract.sources, { id: 's2', text: 'V2 parent budget control' }],
  },
  presentation: {
    brandTitle: '集团经营平台',
    subsystems: [
      { id: 'supply', title: '供应链子系统' },
      { id: 'group', title: '集团经营平台' },
    ],
    views: [
      { id: 'v_mat', group: 'supply', root: { id: 't1', type: 'table', query: 'listMaterials', columns: [{ field: 'sku', label: '物料编码' }] } },
      { id: 'v_po', group: 'supply', root: { id: 't2', type: 'table', query: 'listPOs', columns: [{ field: 'po_code', label: '采购单号' }] } },
      { id: 'v_bud', group: 'group', root: { id: 't3', type: 'table', query: 'listBudgets', columns: [{ field: 'limit', label: '预算总额' }] } },
    ],
  },
  labels: {
    roles: { warehouse: '仓管', buyer: '采购员', gm: '总经理' },
    entities: { material: '物料', purchase_order: '采购单', budget: '年度预算' },
    fields: { budget_id: '关联预算' },
    commands: { createMaterial: '新建物料', submitPO: '提交采购单', createBudget: '下达预算' },
    values: { pending: '待审批', approved: '已通过' },
  },
}

test('buildBlueprintModel derives 4A x C4 subsystems, FK + cross-entity quota edges, diff status, and role swimlanes', () => {
  const model = buildBlueprintModel({ spec: nextSpec, previous: prevSpec, zh: true })
  assert.equal(model.subsystems.length, 2)
  assert.equal(model.entities.find((e) => e.id === 'material').diff, 'frozen')
  assert.equal(model.entities.find((e) => e.id === 'purchase_order').diff, 'changed')
  assert.equal(model.entities.find((e) => e.id === 'budget').diff, 'added')

  // Must detect BOTH structural FK ref(budget) AND cross-entity quota guard edge
  assert.ok(model.relations.some((r) => r.kind === 'ref' && r.from === 'purchase_order' && r.to === 'budget'))
  assert.ok(model.relations.some((r) => r.kind === 'rule' && r.from === 'purchase_order' && r.to === 'budget'))

  // Swimlane for purchase_order has buyer lane with quota guard chip + lifecycle states
  const poLaneData = model.swimlanesByEntity.purchase_order
  assert.equal(poLaneData.lifecycle.states.length, 2)
  const buyerLane = poLaneData.lanes.find((l) => l.id === 'buyer')
  assert.ok(buyerLane)
  assert.ok(buyerLane.actions[0].guards.some((g) => g.kind === 'quota'))

  // Presentation column labels & symbolic invariant descriptions are mined deterministically
  const poEnt = model.entities.find((e) => e.id === 'purchase_order')
  assert.equal(poEnt.fields.find((f) => f.id === 'po_code').label, '采购单号')
  const budEnt = model.entities.find((e) => e.id === 'budget')
  assert.equal(budEnt.invariants[0].label, '预算总额 > 0')
})
