// A domain-neutral contract for contract validation and transaction counterexamples.
export const alice = { id: 'a', roles: ['member'] };
export const bob = { id: 'b', roles: ['member'] };
export const now = '2026-12-21T00:00:00.000Z';
export function example() {
  const rule = { roles: ['member'], sources: ['request'] };
  return {
    version: 'rdl-k/1', roles: ['member', 'viewer'], sources: [{ id: 'request', text: 'Only change your own quantity, up to ten.' }],
    entities: [{ id: 'item', fields: [
      { id: 'qty', type: 'integer', required: true, min: 0, max: 20 },
      { id: 'active', type: 'boolean', default: true },
    ] }],
    commands: [
      { ...rule, id: 'create', input: [{ id: 'qty', type: 'integer', required: true }], guard: true,
        effects: [{ op: 'insert', entity: 'item', set: { qty: ['input', 'qty'] } }],
        modifies: ['item.qty', 'item.active'], ensures: [] },
      { ...rule, id: 'change', input: [{ id: 'id', type: 'integer', required: true }, { id: 'delta', type: 'integer', required: true }],
        target: { entity: 'item', by: 'id' }, guard: ['gt', ['input', 'delta'], 0],
        effects: [{ op: 'update', entity: 'item', set: { qty: ['add', ['row', 'qty'], ['input', 'delta']] } }],
        modifies: ['item.qty'], ensures: [['ne', ['row', 'qty'], 9]] },
    ],
    queries: [{ ...rule, id: 'own', entity: 'item', input: [], where: ['eq', ['row', '_createdBy'], ['actor.id']],
      fields: ['_id', '_rev', '_createdAt', '_createdBy', 'qty', 'active'], order: [{ field: '_id', direction: 'asc' }] }],
    invariants: [{ id: 'bound', sources: ['request'], check: ['not', ['exists', 'item', ['gt', ['row', 'qty'], 10]]] }],
    scenarios: [], gaps: [],
  };
}
