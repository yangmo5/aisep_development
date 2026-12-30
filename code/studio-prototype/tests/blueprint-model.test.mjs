import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildBlueprintModel,
  buildDisplayedRelations,
  computeBlueprintEdgeLayout,
  detectOuterCorridorNeeds,
  inspectEdgeLayoutCollisions,
} from '../src/kernel-blueprint-model.mjs'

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

// Realistic 8-entity, 3-subsystem ERP topology reproducing p_20261228_796a40
const erp8Spec = {
  number: 2,
  contract: {
    version: 'rdl-k/1',
    roles: ['warehouse', 'buyer', 'sales', 'qa', 'finance'],
    entities: [
      { id: 'warehouse_zone', fields: [{ id: 'code', type: 'text', required: true }, { id: 'name', type: 'text', required: true }] },
      { id: 'supplier', fields: [{ id: 'code', type: 'text', required: true }, { id: 'name', type: 'text', required: true }, { id: 'status', type: 'enum', values: ['active', 'disabled'], default: 'active' }] },
      { id: 'customer', fields: [{ id: 'code', type: 'text', required: true }, { id: 'name', type: 'text', required: true }, { id: 'credit_limit', type: 'integer', required: true }] },
      { id: 'material', fields: [{ id: 'code', type: 'text', required: true }, { id: 'name', type: 'text', required: true }, { id: 'zone_id', type: 'ref(warehouse_zone)', required: true }, { id: 'stock_qty', type: 'integer', required: true }] },
      { id: 'purchase_order', fields: [{ id: 'supplier_id', type: 'ref(supplier)', required: true }, { id: 'material_id', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true }, { id: 'status', type: 'enum', values: ['open', 'received', 'cancelled'], default: 'open' }] },
      { id: 'sales_order', fields: [{ id: 'customer_id', type: 'ref(customer)', required: true }, { id: 'material_id', type: 'ref(material)', required: true }, { id: 'qty', type: 'integer', required: true }, { id: 'status', type: 'enum', values: ['open', 'shipped', 'cancelled'], default: 'open' }] },
      { id: 'quality_check', fields: [{ id: 'purchase_order_id', type: 'ref(purchase_order)', required: true }, { id: 'result', type: 'enum', values: ['passed', 'failed'], default: 'passed' }] },
      { id: 'payment_voucher', fields: [{ id: 'purchase_order_id', type: 'ref(purchase_order)', required: true }, { id: 'amount', type: 'integer', required: true }, { id: 'status', type: 'enum', values: ['pending', 'paid'], default: 'pending' }] },
    ],
    commands: [
      { id: 'create_material', sources: ['s1'], roles: ['warehouse'], input: [{ id: 'code', type: 'text', required: true }, { id: 'zone_id', type: 'ref(warehouse_zone)', required: true }], guard: ['exists', 'warehouse_zone', ['eq', ['row', '_id'], ['input', 'zone_id']]], effects: [{ op: 'insert', entity: 'material', set: { code: ['input', 'code'], zone_id: ['input', 'zone_id'], stock_qty: 0 } }], modifies: ['material.code'], ensures: [] },
      { id: 'create_purchase_order', sources: ['s1'], roles: ['buyer'], input: [{ id: 'supplier_id', type: 'ref(supplier)', required: true }, { id: 'material_id', type: 'ref(material)', required: true }], guard: ['exists', 'supplier', ['and', ['eq', ['row', '_id'], ['input', 'supplier_id']], ['eq', ['row', 'status'], 'active']]], effects: [{ op: 'insert', entity: 'purchase_order', set: { supplier_id: ['input', 'supplier_id'], material_id: ['input', 'material_id'], qty: 10, status: 'open' } }], modifies: ['purchase_order.status'], ensures: [] },
      { id: 'confirm_receipt', sources: ['s1'], roles: ['warehouse'], target: { entity: 'purchase_order' }, input: [], guard: ['eq', ['row', 'status'], 'open'], effects: [{ op: 'update', entity: 'purchase_order', set: { status: 'received' } }, { op: 'update', entity: 'material', where: ['eq', ['row', '_id'], ['target', 'material_id']], set: { stock_qty: ['add', ['row', 'stock_qty'], ['target', 'qty']] } }], modifies: ['purchase_order.status', 'material.stock_qty'], ensures: [] },
      { id: 'confirm_shipment', sources: ['s1'], roles: ['warehouse'], target: { entity: 'sales_order' }, input: [], guard: ['eq', ['row', 'status'], 'open'], effects: [{ op: 'update', entity: 'sales_order', set: { status: 'shipped' } }, { op: 'update', entity: 'material', where: ['eq', ['row', '_id'], ['target', 'material_id']], set: { stock_qty: ['sub', ['row', 'stock_qty'], ['target', 'qty']] } }], modifies: ['sales_order.status', 'material.stock_qty'], ensures: [] },
      { id: 'create_quality_check', sources: ['s2'], roles: ['qa'], input: [{ id: 'purchase_order_id', type: 'ref(purchase_order)', required: true }], guard: ['exists', 'purchase_order', ['and', ['eq', ['row', '_id'], ['input', 'purchase_order_id']], ['eq', ['row', 'status'], 'received']]], effects: [{ op: 'insert', entity: 'quality_check', set: { purchase_order_id: ['input', 'purchase_order_id'], result: 'passed' } }], modifies: ['quality_check.result'], ensures: [] },
      { id: 'create_payment_voucher', sources: ['s2'], roles: ['finance'], input: [{ id: 'purchase_order_id', type: 'ref(purchase_order)', required: true }], guard: ['exists', 'purchase_order', ['and', ['eq', ['row', '_id'], ['input', 'purchase_order_id']], ['eq', ['row', 'status'], 'received']]], effects: [{ op: 'insert', entity: 'payment_voucher', set: { purchase_order_id: ['input', 'purchase_order_id'], amount: 100, status: 'pending' } }], modifies: ['payment_voucher.amount'], ensures: [] },
    ],
    queries: [
      { id: 'list_warehouse_zones', sources: ['s1'], roles: ['warehouse'], entity: 'warehouse_zone', where: true, fields: ['_id', 'code', 'name'] },
      { id: 'list_suppliers', sources: ['s1'], roles: ['warehouse', 'buyer'], entity: 'supplier', where: true, fields: ['_id', 'code', 'name', 'status'] },
      { id: 'list_customers', sources: ['s1'], roles: ['sales'], entity: 'customer', where: true, fields: ['_id', 'code', 'name', 'credit_limit'] },
      { id: 'list_materials', sources: ['s1'], roles: ['warehouse', 'buyer', 'sales'], entity: 'material', where: true, fields: ['_id', 'code', 'name', 'zone_id', 'stock_qty'] },
      { id: 'list_purchase_orders', sources: ['s1'], roles: ['buyer', 'warehouse', 'qa', 'finance'], entity: 'purchase_order', where: true, fields: ['_id', 'supplier_id', 'material_id', 'qty', 'status'] },
      { id: 'list_sales_orders', sources: ['s1'], roles: ['sales', 'warehouse'], entity: 'sales_order', where: true, fields: ['_id', 'customer_id', 'material_id', 'qty', 'status'] },
      { id: 'list_quality_checks', sources: ['s2'], roles: ['qa'], entity: 'quality_check', where: true, fields: ['_id', 'purchase_order_id', 'result'] },
      { id: 'list_payment_vouchers', sources: ['s2'], roles: ['finance'], entity: 'payment_voucher', where: true, fields: ['_id', 'purchase_order_id', 'amount', 'status'] },
    ],
    invariants: [
      { id: 'inv_warehouse_zone_code_unique', sources: ['s1'], check: ['not', ['exists', 'warehouse_zone', ['gt', ['count', 'warehouse_zone', ['eq', ['row', 'code'], ['row', 'code', 1]]], 1]]] },
      { id: 'inv_supplier_code_unique', sources: ['s1'], check: ['not', ['exists', 'supplier', ['gt', ['count', 'supplier', ['eq', ['row', 'code'], ['row', 'code', 1]]], 1]]] },
      { id: 'inv_customer_code_unique', sources: ['s1'], check: ['not', ['exists', 'customer', ['gt', ['count', 'customer', ['eq', ['row', 'code'], ['row', 'code', 1]]], 1]]] },
      { id: 'inv_material_code_unique', sources: ['s1'], check: ['not', ['exists', 'material', ['gt', ['count', 'material', ['eq', ['row', 'code'], ['row', 'code', 1]]], 1]]] },
      { id: 'inv_material_stock_nonnegative', sources: ['s1'], check: ['not', ['exists', 'material', ['lt', ['row', 'stock_qty'], 0]]] },
      { id: 'inv_customer_credit_positive', sources: ['s1'], check: ['not', ['exists', 'customer', ['lt', ['row', 'credit_limit'], 1]]] },
      { id: 'inv_quality_check_purchase_received', sources: ['s2'], check: ['not', ['exists', 'quality_check', ['not', ['exists', 'purchase_order', ['and', ['eq', ['row', '_id'], ['row', 'purchase_order_id', 1]], ['eq', ['row', 'status'], 'received']]]]]] },
      { id: 'inv_payment_voucher_purchase_received', sources: ['s2'], check: ['not', ['exists', 'payment_voucher', ['not', ['exists', 'purchase_order', ['and', ['eq', ['row', '_id'], ['row', 'purchase_order_id', 1]], ['eq', ['row', 'status'], 'received']]]]]] },
    ],
    scenarios: [],
    gaps: [],
    sources: [{ id: 's1', text: '进销存主数据与库存联动' }, { id: 's2', text: '来料质检与财务应付结算' }],
  },
  presentation: {
    brandTitle: '进销存与质检财务协同平台',
    subsystems: [
      { id: 'master_data', title: '基础主数据' },
      { id: 'supply_chain', title: '供应链交易与库存联动' },
      { id: 'quality_finance', title: '质检与财务结算' },
    ],
    views: [
      { id: 'v1', group: 'master_data', root: { id: 't1', type: 'table', query: 'list_warehouse_zones', columns: [] } },
      { id: 'v2', group: 'master_data', root: { id: 't2', type: 'table', query: 'list_suppliers', columns: [] } },
      { id: 'v3', group: 'master_data', root: { id: 't3', type: 'table', query: 'list_customers', columns: [] } },
      { id: 'v4', group: 'master_data', root: { id: 't4', type: 'table', query: 'list_materials', columns: [] } },
      { id: 'v5', group: 'supply_chain', root: { id: 't5', type: 'table', query: 'list_purchase_orders', columns: [] } },
      { id: 'v6', group: 'supply_chain', root: { id: 't6', type: 'table', query: 'list_sales_orders', columns: [] } },
      { id: 'v7', group: 'quality_finance', root: { id: 't7', type: 'table', query: 'list_quality_checks', columns: [] } },
      { id: 'v8', group: 'quality_finance', root: { id: 't8', type: 'table', query: 'list_payment_vouchers', columns: [] } },
    ],
  },
  labels: {
    roles: { warehouse: '仓管员', buyer: '采购员', sales: '销售员', qa: '质检员', finance: '财务' },
    entities: {
      warehouse_zone: '仓区',
      supplier: '供应商',
      customer: '客户档案',
      material: '物料台账',
      purchase_order: '采购单',
      sales_order: '销售出库单',
      quality_check: '来料质检单',
      payment_voucher: '应付付款单',
    },
    fields: {
      'warehouse_zone.code': '编码',
      'supplier.code': '编码',
      'customer.code': '编码',
      'customer.credit_limit': '信用额度',
      'material.code': '编码',
      'material.zone_id': '所属仓区',
      'material.stock_qty': '当前库存量',
      'purchase_order.supplier_id': '关联供应商',
      'purchase_order.material_id': '关联物料',
      'purchase_order.status': '采购单状态',
      'sales_order.customer_id': '关联客户',
      'sales_order.material_id': '关联物料',
      'sales_order.status': '销售出库单状态',
      'quality_check.purchase_order_id': '关联采购单',
      'payment_voucher.purchase_order_id': '关联采购单',
    },
    commands: {
      create_material: '新建物料',
      create_purchase_order: '新建采购单',
      confirm_receipt: '确认收货入库',
      confirm_shipment: '确认出库',
      create_quality_check: '录入来料质检单',
      create_payment_voucher: '创建应付付款单',
    },
    values: {
      'purchase_order.status.open': '待收货（open）',
      'purchase_order.status.received': '已收货（received）',
      'purchase_order.status.cancelled': '已取消（cancelled）',
    },
  },
}

function buildSimulatedGridLayout(model, { colW = 280, collapsedIds = [] } = {}) {
  const collapsed = new Set(collapsedIds)
  const needs = detectOuterCorridorNeeds(model, collapsed)
  const padTop = 56
  const padLeft = needs.left ? 116 : 48
  const padRight = needs.right ? 116 : 48
  const padBottom = 48
  const colGap = 136
  const rowGap = 72
  const cols = model.subsystems.length >= 2 ? 2 : 1
  const nodeBoxes = new Map()
  const subsystemBoxes = new Map()
  const obstacles = []

  const subHeights = model.subsystems.map((sub) => (
    collapsed.has(sub.id)
      ? 118
      : 48 + 40 + sub.entities.length * 126 + Math.max(0, sub.entities.length - 1) * 46
  ))
  const rowHeights = []
  model.subsystems.forEach((_, idx) => {
    const r = Math.floor(idx / cols)
    rowHeights[r] = Math.max(rowHeights[r] || 0, subHeights[idx])
  })

  model.subsystems.forEach((sub, idx) => {
    const c = idx % cols
    const r = Math.floor(idx / cols)
    const x = padLeft + c * (colW + colGap)
    let y = padTop
    for (let rr = 0; rr < r; rr++) y += rowHeights[rr] + rowGap
    const subBox = { x, y, w: colW, h: subHeights[idx] }
    nodeBoxes.set(`sub:${sub.id}`, subBox)
    subsystemBoxes.set(sub.id, subBox)

    if (collapsed.has(sub.id)) {
      obstacles.push({ id: `sub:${sub.id}`, kind: 'subsystem', ...subBox })
    } else {
      obstacles.push({ id: `sub-head:${sub.id}`, kind: 'header', x, y, w: colW, h: 48 })
      sub.entities.forEach((ent, ei) => {
        const eBox = { x: x + 16, y: y + 68 + ei * 172, w: colW - 32, h: 126 }
        nodeBoxes.set(`ent:${ent.id}`, eBox)
        obstacles.push({ id: `ent:${ent.id}`, kind: 'entity', ...eBox })
      })
    }
  })

  const stageWidth = padLeft + cols * colW + Math.max(0, cols - 1) * colGap + padRight
  const gridBottom = padTop + rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowHeights.length - 1) * rowGap
  obstacles.push({ id: 'legend', kind: 'legend', x: padLeft, y: gridBottom + 28, w: stageWidth - padLeft - padRight, h: 38 })
  const stageHeight = gridBottom + 28 + 38 + padBottom

  const relations = buildDisplayedRelations(model, collapsed, true)
  const layout = computeBlueprintEdgeLayout({
    relations,
    nodeBoxes,
    subsystemBoxes,
    obstacles,
    stageWidth,
    stageHeight,
  })
  const audit = inspectEdgeLayoutCollisions(layout, obstacles)
  return { relations, layout, audit, nodeBoxes, subsystemBoxes, obstacles }
}

test('8-entity 3-subsystem blueprint achieves 0 pill collisions, 0 card overlaps, 0 clipping in expanded and collapsed modes (D3)', () => {
  const model = buildBlueprintModel({ spec: erp8Spec, zh: true })
  assert.equal(model.subsystems.length, 3)
  assert.equal(model.entities.length, 8)
  assert.equal(model.relations.length, 13)

  // Expanded mode across desktop widths (1280x800 & 1440x900)
  for (const colW of [220, 280, 340]) {
    const exp = buildSimulatedGridLayout(model, { colW, collapsedIds: [] })
    assert.equal(exp.layout.paths.length, 13)
    assert.equal(exp.audit.pillPillCollisions, 0, `expanded pill-pill collisions at colW=${colW}`)
    assert.equal(exp.audit.pillObstacleCollisions, 0, `expanded pill-card/header collisions at colW=${colW}`)
    assert.equal(exp.audit.clippedCount, 0, `expanded clipping at colW=${colW}`)
    assert.equal(exp.layout.requiredPadTop, 0)
    assert.equal(exp.layout.requiredPadLeft, 0)
    for (const p of exp.layout.paths) {
      assert.ok(p.pillRect.x >= 0 && p.pillRect.y >= 0, `non-negative pill coords for ${p.rel.id}`)
    }

    // Same-column skip edge (material -> warehouse_zone) must route via left outer corridor, not through supplier/customer
    const masterBox = exp.subsystemBoxes.get('master_data')
    const skipEdge = exp.layout.paths.find((p) => p.rel.from === 'material' && p.rel.to === 'warehouse_zone' && p.rel.kind === 'ref')
    assert.ok(skipEdge)
    assert.ok(skipEdge.pillRect.x + skipEdge.pillRect.w <= masterBox.x, 'skip edge pill stays cleanly outside left border')
  }

  // Collapsed overview mode: aggregates parallel cross-subsystem edges cleanly into <= 2 tracks per pair
  const allSubs = model.subsystems.map((s) => s.id)
  for (const colW of [220, 280, 340]) {
    const col = buildSimulatedGridLayout(model, { colW, collapsedIds: allSubs })
    assert.equal(col.relations.length, 4)
    assert.ok(col.relations.some((r) => r.label === '关联 · 4'))
    assert.ok(col.relations.some((r) => r.label === '业务关系 · 3' &&
      r.aggregatedItems.some((item) => item.isWrite) && r.aggregatedItems.some((item) => !item.isWrite)))
    assert.ok(col.relations.some((r) => r.label === '关联 · 2'))
    assert.ok(col.relations.some((r) => r.label === '规则校验 · 2'))
    assert.equal(col.audit.pillPillCollisions, 0, `collapsed pill-pill collisions at colW=${colW}`)
    assert.equal(col.audit.pillObstacleCollisions, 0, `collapsed pill-subsystem collisions at colW=${colW}`)
    assert.equal(col.audit.clippedCount, 0, `collapsed clipping at colW=${colW}`)
    for (const p of col.layout.paths) {
      assert.ok(p.pillRect.y >= 10, `no top-edge clipping for collapsed pill ${p.rel.label}`)
    }
  }

  // Partial collapse combinations also achieve 0 collisions & 0 clipping
  for (const partial of [['master_data'], ['supply_chain'], ['quality_finance']]) {
    const res = buildSimulatedGridLayout(model, { colW: 260, collapsedIds: partial })
    assert.equal(res.audit.pillPillCollisions, 0)
    assert.equal(res.audit.pillObstacleCollisions, 0)
    assert.equal(res.audit.clippedCount, 0)
  }
})

test('swimlane hard invariants translate AST into clean Chinese without leaking raw inv_ IDs (D9a)', () => {
  const model = buildBlueprintModel({ spec: erp8Spec, zh: true })

  for (const ent of model.entities) {
    const lane = model.swimlanesByEntity[ent.id]
    for (const inv of lane.invariants) {
      assert.doesNotMatch(inv.label, /\binv[_\s]/iu, `invariant ${inv.id} leaked raw English ID: ${inv.label}`)
      assert.match(inv.label, /[\u4e00-\u9fff]/u, `invariant ${inv.id} must have Chinese description: ${inv.label}`)
    }
  }

  assert.equal(model.swimlanesByEntity.warehouse_zone.invariants[0].label, '仓区编码不可重复')
  assert.equal(model.swimlanesByEntity.supplier.invariants[0].label, '供应商编码不可重复')
  assert.ok(model.swimlanesByEntity.customer.invariants.some((i) => i.label === '客户档案编码不可重复'))
  assert.ok(model.swimlanesByEntity.customer.invariants.some((i) => i.label === '信用额度 ≥ 1'))
  assert.ok(model.swimlanesByEntity.material.invariants.some((i) => i.label === '物料台账编码不可重复'))
  assert.ok(model.swimlanesByEntity.material.invariants.some((i) => i.label === '当前库存量 ≥ 0'))
  assert.ok(model.swimlanesByEntity.purchase_order.invariants.some((i) => i.label.includes('来料质检单') && i.label.includes('已收货')))
  assert.ok(model.swimlanesByEntity.purchase_order.invariants.some((i) => i.label.includes('应付付款单') && i.label.includes('已收货')))

  // Qualified enum value labels in lifecycle strip redundant English suffixes
  const poLifecycle = model.swimlanesByEntity.purchase_order.lifecycle
  assert.deepEqual(poLifecycle.states.map((s) => s.label), ['待收货', '已收货', '已取消'])

  // Direct comparison AST & unknown AST fallback also never leak raw inv_ IDs
  const extraSpec = {
    ...erp8Spec,
    contract: {
      ...erp8Spec.contract,
      invariants: [
        { id: 'inv_direct_stock_gte', sources: ['s1'], check: ['gte', ['row', 'stock_qty'], 0] },
        { id: 'inv_mystery_rule_xyz', sources: ['s1'], check: ['not', ['exists', 'material', ['custom_pred', ['row', 'code']]]] },
      ],
    },
  }
  const extraModel = buildBlueprintModel({ spec: extraSpec, zh: true })
  const matInvs = extraModel.swimlanesByEntity.material.invariants
  assert.equal(matInvs.length, 2)
  assert.ok(matInvs.some((i) => i.id === 'inv_direct_stock_gte' && i.label === '当前库存量 ≥ 0'))
  assert.ok(matInvs.some((i) => i.id === 'inv_mystery_rule_xyz' && /[\u4e00-\u9fff]/u.test(i.label)))
  assert.ok(matInvs.every((i) => !/\binv[_\s]/iu.test(i.label)))
})
