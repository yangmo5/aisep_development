// An independently specified, executable cross-object counterexample. It is
// test data only; the product must work from arbitrary rdl-k/1 contracts.
const source = ['request']
export const purchasing = {
  number: 3, request: 'purchase-v3',
  contract: {
    version: 'rdl-k/1', roles: ['manager', 'keeper'],
    sources: [{ id: 'request', text: '审批不改变库存，仓库按实收数量入库，不能超收。' }],
    entities: [
      { id: 'order', fields: [
        { id: 'item', type: 'ref(item)', required: true },
        { id: 'ordered', type: 'integer', required: true, min: 1 },
        { id: 'received', type: 'integer', required: true, min: 0 },
        { id: 'status', type: 'enum', values: ['pending', 'approved'], required: true },
      ] },
      { id: 'item', fields: [
        { id: 'name', type: 'text', required: true },
        { id: 'stock', type: 'integer', required: true, min: 0 },
      ] },
    ],
    commands: [
      { id: 'createItem', sources: source, roles: ['keeper'], input: [
        { id: 'name', type: 'text', required: true }, { id: 'stock', type: 'integer', required: true, min: 0 },
      ], guard: true, effects: [{ op: 'insert', entity: 'item', set: {
        name: ['input', 'name'], stock: ['input', 'stock'],
      } }], modifies: ['item.name', 'item.stock'], ensures: [['gte', ['row', 'stock'], 0]] },
      { id: 'createOrder', sources: source, roles: ['manager'], input: [
        { id: 'item', type: 'ref(item)', required: true }, { id: 'ordered', type: 'integer', required: true, min: 1 },
      ], guard: true, effects: [{ op: 'insert', entity: 'order', set: {
        item: ['input', 'item'], ordered: ['input', 'ordered'], received: 0, status: 'pending',
      } }], modifies: ['order.item', 'order.ordered', 'order.received', 'order.status'], ensures: [] },
      { id: 'approve', sources: source, roles: ['manager'], input: [{ id: 'orderId', type: 'integer', required: true }],
        target: { entity: 'order', by: 'orderId' },
        guard: ['and', ['eq', ['row', 'status'], 'pending'],
          ['exists', 'item', ['eq', ['row', '_id'], ['row', 'item', 1]]]],
        effects: [{ op: 'update', entity: 'order', set: { status: 'approved' } }],
        modifies: ['order.status'], ensures: [] },
      { id: 'receive', sources: source, roles: ['keeper'], input: [
        { id: 'orderId', type: 'integer', required: true }, { id: 'received', type: 'integer', required: true, min: 1 },
      ], target: { entity: 'order', by: 'orderId' },
      guard: ['and', ['eq', ['row', 'status'], 'approved'],
        ['lte', ['input', 'received'], ['sub', ['row', 'ordered'], ['row', 'received']]]],
      effects: [
        { op: 'update', entity: 'order', set: { received: ['add', ['row', 'received'], ['input', 'received']] } },
        { op: 'update', entity: 'item', id: ['row', 'item'], set: { stock: ['add', ['row', 'stock'], ['input', 'received']] } },
      ], modifies: ['order.received', 'item.stock'], ensures: [] },
    ],
    queries: [
      { id: 'orders', sources: source, roles: ['manager', 'keeper'], entity: 'order', where: true,
        fields: ['_id', 'item', 'ordered', 'received', 'status'] },
      { id: 'items', sources: source, roles: ['manager', 'keeper'], entity: 'item', where: true,
        fields: ['_id', 'name', 'stock'] },
    ],
    invariants: [], scenarios: [], gaps: [],
  },
  labels: {
    entities: { order: '采购单', item: '物料台账' }, roles: { manager: '主管', keeper: '仓管员' },
    commands: { createItem: '登记物料', createOrder: '创建采购单', approve: '审批采购', receive: '确认实收' },
    queries: { orders: '采购单列表', items: '物料库存' },
    fields: { 'order.item': '物料', 'order.ordered': '订购数量', 'order.received': '已收数量',
      'order.status': '状态', 'item.name': '名称', 'item.stock': '库存' },
    inputs: { 'receive.received': '实收数量' },
    values: { 'order.status.pending': '待审批', 'order.status.approved': '已通过' },
  },
}
