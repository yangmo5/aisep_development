import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as understanding from '../src/project-understanding-model.mjs'
import { purchasing } from './project-understanding-fixture.mjs'

function previousPurchasing() {
  const previous = structuredClone(purchasing)
  previous.number = 2
  previous.request = 'purchase-before'
  const approval = previous.contract.commands.find((command) => command.id === 'approve')
  approval.effects.push({ op: 'update', entity: 'item', id: ['row', 'item'],
    set: { stock: ['add', ['row', 'stock'], ['row', 'ordered', 1]] } })
  approval.modifies.push('item.stock')
  const receipt = previous.contract.commands.find((command) => command.id === 'receive')
  receipt.effects = receipt.effects.filter((effect) => effect.entity !== 'item')
  receipt.modifies = receipt.modifies.filter((field) => field !== 'item.stock')
  return previous
}

test('a shared field change compares its actual former and current action and amount', () => {
  const model = understanding.buildProjectUnderstanding({ spec: purchasing, previous: previousPurchasing() })
  assert.ok(Array.isArray(model.changeStories), 'the overview must expose evidence-based before/after changes')
  const stock = model.changeStories.find((story) => story.kind === 'effect' && story.entity === 'item' && story.field === 'stock')
  assert.ok(stock)
  assert.equal(stock.before.actionId, 'approve')
  assert.match(stock.before.text, /库存.*订购数量/u)
  assert.equal(stock.after.actionId, 'receive')
  assert.match(stock.after.text, /库存.*实收数量/u)
  assert.equal(model.changeStories.filter((story) => story.kind === 'effect' && story.entity === 'item' && story.field === 'stock').length, 1)
})

test('a changed input threshold and a removed action remain identifiable', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  changed.contract.commands.find((command) => command.id === 'receive').input.find((field) => field.id === 'received').min = 2
  changed.contract.commands = changed.contract.commands.filter((command) => command.id !== 'approve')
  const model = understanding.buildProjectUnderstanding({ spec: changed, previous })
  assert.ok(Array.isArray(model.changeStories))
  const threshold = model.changeStories.find((story) => story.kind === 'condition' && story.actionId === 'receive')
  assert.ok(threshold)
  assert.match(threshold.before.text, /至少\s*1/u)
  assert.match(threshold.after.text, /至少\s*2/u)
  assert.doesNotMatch(threshold.before.text, /目标记录可见/u, 'unchanged conditions should not be repeated in the change')
  const english = understanding.buildProjectUnderstanding({ spec: changed, previous, zh: false }).changeStories
    .find((story) => story.kind === 'condition' && story.actionId === 'receive')
  assert.match(english.after.text, /at least 2/u)
  assert.doesNotMatch(english.before.text, /record is visible/i, 'unchanged English clauses should not be repeated')
  assert.ok(model.changes.some((change) => change.kind === 'removed' && change.id === 'approve'))
  assert.ok(model.removedActions.some((action) => action.id === 'approve'))
  assert.ok(!model.changeStories.some((story) => story.kind === 'effect' && story.before?.actionId === 'approve' && !story.after),
    'removing the action should not duplicate its every former effect as another change')
  const moved = structuredClone(purchasing)
  moved.contract.commands = moved.contract.commands.filter((command) => command.id !== 'approve')
  const movedStock = understanding.buildProjectUnderstanding({ spec: moved, previous: previousPurchasing() }).changeStories
    .find((story) => story.kind === 'effect' && story.entity === 'item' && story.field === 'stock')
  assert.equal(movedStock?.before?.actionId, 'approve')
  assert.equal(movedStock?.after?.actionId, 'receive', 'a paired move remains useful even when the old action is removed')
})

test('only a required state with a matching setter creates an upstream relation', () => {
  const model = understanding.buildProjectUnderstanding({ spec: purchasing })
  assert.ok(Array.isArray(model.connections))
  assert.ok(model.connections.some((edge) => edge.from === 'createOrder' && edge.to === 'approve' && edge.field === 'status' && edge.value === 'pending'))
  assert.ok(model.connections.some((edge) => edge.from === 'approve' && edge.to === 'receive' && edge.field === 'status' && edge.value === 'approved'))
  assert.ok(!model.connections.some((edge) => edge.from === 'createItem' && edge.to === 'createOrder'),
    'a foreign key alone does not establish a prior business action')
  const optional = structuredClone(purchasing)
  optional.contract.commands.find((command) => command.id === 'receive').guard =
    ['or', ['eq', ['row', 'status'], 'approved'], ['gte', ['row', 'ordered'], 1]]
  assert.ok(!understanding.buildProjectUnderstanding({ spec: optional }).connections.some((edge) => edge.to === 'receive'))
})

test('a state setter on a different row is not linked to an existing target', () => {
  const spec = structuredClone(purchasing)
  spec.contract.commands.find((command) => command.id === 'approve').effects[0].id = ['input', 'orderId']
  const model = understanding.buildProjectUnderstanding({ spec })
  assert.ok(!model.connections.some((edge) => edge.from === 'approve' && edge.to === 'receive'),
    'an explicitly addressed row is not assumed to be the target row')
  const valid = understanding.buildProjectUnderstanding({ spec: purchasing })
  assert.ok(valid.connections.some((edge) => edge.from === 'createOrder' && edge.to === 'approve'),
    'an inserted state and a later target condition can describe an evidenced possible continuation')
})

test('multiple possible setters are described as alternatives rather than a required sequence', () => {
  const spec = structuredClone(purchasing)
  const alternative = structuredClone(spec.contract.commands.find((command) => command.id === 'approve'))
  alternative.id = 'otherApproval'
  spec.contract.commands.push(alternative)
  const model = understanding.buildProjectUnderstanding({ spec })
  const edges = model.connections.filter((edge) => edge.to === 'receive')
  assert.equal(edges.length, 2)
  assert.ok(edges.every((edge) => edge.alternative))
  const lanes = understanding.buildEvidenceLanes(model.actions, model.connections)
  assert.ok(lanes.every((lane) => !lane.actions.includes('receive') || lane.actions[0] === 'receive'))
})

test('a conditional state setter is shown as a possible branch, not an unconditional transition', () => {
  const spec = structuredClone(purchasing)
  spec.contract.commands.find((command) => command.id === 'createOrder').effects[0].set.status =
    ['if', ['gt', ['input', 'ordered'], 10], 'pending', 'approved']
  const edge = understanding.buildProjectUnderstanding({ spec }).connections
    .find((item) => item.from === 'createOrder' && item.to === 'approve')
  assert.ok(edge)
  assert.equal(edge.value, 'pending')
  assert.equal(edge.conditional, true)
  assert.match(edge.branchCondition, /订购数量大于10/u)
})

test('references in target expressions do not turn values into state labels', () => {
  const spec = structuredClone(purchasing)
  const create = spec.contract.commands.find((command) => command.id === 'createOrder')
  create.effects[0].set.status = ['if', ['eq', ['input', 'ordered'], 'pending'], 'approved', 'approved']
  assert.ok(!understanding.buildProjectUnderstanding({ spec }).connections.some((edge) => edge.from === 'createOrder' && edge.to === 'approve'))
})

test('indirect or repeated state writes do not imply a unique transfer or dependency', () => {
  const indirect = structuredClone(purchasing)
  indirect.contract.commands.find((command) => command.id === 'approve').effects[0].id = ['input', 'orderId']
  assert.ok(!understanding.buildProjectUnderstanding({ spec: indirect }).connections.some((edge) => edge.from === 'approve' && edge.to === 'receive'))
  const overwritten = structuredClone(purchasing)
  overwritten.contract.commands.find((command) => command.id === 'approve').effects.push({ op: 'update', entity: 'order', set: { status: 'pending' } })
  assert.ok(!understanding.buildProjectUnderstanding({ spec: overwritten }).connections.some((edge) => edge.from === 'approve' && edge.to === 'receive'))
  const previous = previousPurchasing()
  const unchangedPeer = structuredClone(previous.contract.commands.find((command) => command.id === 'approve'))
  unchangedPeer.id = 'secondApproval'
  previous.contract.commands.push(unchangedPeer)
  const changed = structuredClone(purchasing)
  changed.contract.commands.push(structuredClone(unchangedPeer))
  const stories = understanding.buildProjectUnderstanding({ spec: changed, previous }).changeStories
  const stockChanges = stories.filter((story) => story.kind === 'effect' && story.entity === 'item' && story.field === 'stock')
  assert.equal(stockChanges.length, 2, 'ambiguous changes remain visible separately')
  assert.ok(stockChanges.every((story) => !story.before || !story.after),
    'a move is not unique when another command also writes the field')
})

test('a changed arithmetic threshold is described with both values', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  changed.contract.commands.find((command) => command.id === 'receive').guard =
    ['and', ['eq', ['row', 'status'], 'approved'], ['lte', ['input', 'received'], 5]]
  previous.contract.commands.find((command) => command.id === 'receive').guard =
    ['and', ['eq', ['row', 'status'], 'approved'], ['lte', ['input', 'received'], 10]]
  const story = understanding.buildProjectUnderstanding({ spec: changed, previous }).changeStories.find((item) => item.kind === 'condition')
  assert.ok(story)
  assert.match(story.before.text, /10/u)
  assert.match(story.after.text, /5/u)
  assert.doesNotMatch(story.before.text, /状态为已通过/u)
})

test('an added or removed condition does not repeat the unchanged business requirements', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  const receipt = changed.contract.commands.find((command) => command.id === 'receive')
  receipt.guard = ['and', receipt.guard, ['gt', ['input', 'received'], 1]]
  const added = understanding.buildProjectUnderstanding({ spec: changed, previous }).changeStories
    .find((story) => story.kind === 'condition' && story.actionId === 'receive')
  assert.match(added.before.text, /未声明该条件/u)
  assert.match(added.after.text, /实收数量大于1/u)
  assert.doesNotMatch(added.after.text, /目标记录可见|状态为已通过/u)
  const removed = understanding.buildProjectUnderstanding({ spec: previous, previous: changed }).changeStories
    .find((story) => story.kind === 'condition' && story.actionId === 'receive')
  assert.match(removed.before.text, /实收数量大于1/u)
  assert.match(removed.after.text, /未声明该条件/u)
  assert.doesNotMatch(removed.before.text, /目标记录可见|状态为已通过/u)
  const english = understanding.buildProjectUnderstanding({ spec: changed, previous, zh: false }).changeStories
    .find((story) => story.kind === 'condition' && story.actionId === 'receive')
  assert.equal(english.before.text, 'Condition not declared')
})

test('a conditional result exposes its branch threshold instead of an opaque calculation', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  previous.contract.commands.find((command) => command.id === 'createOrder').effects[0].set.status =
    ['if', ['lte', ['input', 'ordered'], 10], 'approved', 'pending']
  changed.contract.commands.find((command) => command.id === 'createOrder').effects[0].set.status =
    ['if', ['lte', ['input', 'ordered'], 5], 'approved', 'pending']
  const story = understanding.buildProjectUnderstanding({ spec: changed, previous }).changeStories
    .find((item) => item.kind === 'effect' && item.field === 'status')
  assert.ok(story)
  assert.match(story.before.text, /10/u)
  assert.match(story.after.text, /5/u)
  assert.match(story.after.text, /已通过/u)
  assert.match(story.after.text, /待审批/u)
})

test('one changed condition with an unsupported expression is not silently hidden', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  previous.contract.commands.find((command) => command.id === 'receive').guard = ['custom_old', 1]
  changed.contract.commands.find((command) => command.id === 'receive').guard = ['custom_new', 2]
  const model = understanding.buildProjectUnderstanding({ spec: changed, previous })
  const story = model.changeStories.find((item) => item.kind === 'condition' && item.actionId === 'receive')
  assert.ok(story?.unavailable, 'the user needs to know the condition changed even if it cannot be rendered')
})

test('a changed result does not hide a simultaneous change of role or another rule', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  const receipt = changed.contract.commands.find((command) => command.id === 'receive')
  receipt.roles = ['manager']
  receipt.effects.find((effect) => effect.entity === 'item').set.stock = ['add', ['row', 'stock'], 2]
  receipt.ensures = [['gte', ['row', 'received'], 0]]
  const model = understanding.buildProjectUnderstanding({ spec: changed, previous })
  const role = model.changeStories.find((story) => story.kind === 'role' && story.actionId === 'receive')
  assert.ok(role, 'the role change must be presented independently of the changed result')
  assert.match(role.before.text, /仓管员/u)
  assert.match(role.after.text, /主管/u)
  assert.ok(model.changeStories.some((story) => story.kind === 'effect' && story.field === 'stock'))
  assert.equal(model.changes.find((change) => change.group === 'commands' && change.id === 'receive').unrepresented, true,
    'the additional postcondition change must remain visible')
})

test('a delete or ambiguous repeated write is not hidden by another summarised effect', () => {
  const previous = structuredClone(purchasing)
  const changed = structuredClone(purchasing)
  const receipt = changed.contract.commands.find((command) => command.id === 'receive')
  receipt.effects.find((effect) => effect.entity === 'item').set.stock = ['add', ['row', 'stock'], 2]
  receipt.effects.push({ op: 'delete', entity: 'order' })
  const model = understanding.buildProjectUnderstanding({ spec: changed, previous })
  assert.ok(model.changeStories.some((story) => story.kind === 'effect' && story.field === 'stock'))
  assert.equal(model.changes.find((change) => change.group === 'commands' && change.id === 'receive').unrepresented, true)

  const repeated = structuredClone(previous)
  const repeatedReceipt = repeated.contract.commands.find((command) => command.id === 'receive')
  repeatedReceipt.effects.find((effect) => effect.entity === 'item').set.stock = ['add', ['row', 'stock'], 2]
  repeatedReceipt.effects.push({ op: 'update', entity: 'order', set: { received: 0 } })
  const repeatedModel = understanding.buildProjectUnderstanding({ spec: repeated, previous })
  assert.ok(repeatedModel.changeStories.some((story) => story.kind === 'effect' && story.field === 'stock'))
  assert.equal(repeatedModel.changes.find((change) => change.group === 'commands' && change.id === 'receive').unrepresented, true)

  const transfer = understanding.buildProjectUnderstanding({ spec: purchasing, previous: previousPurchasing() })
  assert.ok(transfer.changes.filter((change) => ['approve', 'receive'].includes(change.id)).every((change) => !change.unrepresented),
    'a fully described transfer should not add a redundant generic change')
})

test('a later local change reports only that revision and keeps the earlier result', () => {
  const later = structuredClone(purchasing)
  later.request = 'later-local-change'
  later.contract.commands.find((command) => command.id === 'createOrder').input.find((field) => field.id === 'ordered').min = 2
  const model = understanding.buildProjectUnderstanding({ spec: later, previous: purchasing })
  assert.ok(model.changeStories.some((story) => story.kind === 'condition' && story.actionId === 'createOrder'))
  assert.ok(!model.changeStories.some((story) => story.entity === 'item' && story.field === 'stock'))
  assert.ok(model.actions.find((action) => action.id === 'receive').writes.some((write) => write.entity === 'item' && write.field === 'stock'))
})

test('branches and cycles never create a false adjacent sequence or duplicate an action', () => {
  assert.equal(typeof understanding.buildEvidenceLanes, 'function')
  const actions = ['start', 'approve', 'ship', 'cancel', 'archive'].map((id) => ({ id }))
  const edges = [
    { from: 'start', to: 'approve' }, { from: 'approve', to: 'ship' },
    { from: 'approve', to: 'cancel' }, { from: 'ship', to: 'archive' },
  ]
  const lanes = understanding.buildEvidenceLanes(actions, edges)
  assert.deepEqual(lanes.flatMap((lane) => lane.actions).sort(), ['approve', 'archive', 'cancel', 'ship', 'start'])
  assert.ok(lanes.some((lane) => lane.actions.join(',') === 'start,approve'))
  assert.ok(lanes.some((lane) => lane.actions.join(',') === 'ship,archive'))
  assert.ok(!lanes.some((lane) => lane.actions.join(',').includes('approve,ship')))
  const cycle = understanding.buildEvidenceLanes([{ id: 'a' }, { id: 'b' }], [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }])
  assert.deepEqual(cycle.flatMap((lane) => lane.actions).sort(), ['a', 'b'])
  assert.ok(cycle.every((lane) => lane.actions.length === 1))
})

test('a long evidenced chain stays complete and in order without turning unrelated actions into steps', () => {
  const actions = Array.from({ length: 10 }, (_, index) => ({ id: `step${index}` })).concat({ id: 'independent' })
  const connections = actions.slice(0, 9).map((action, index) => ({ from: action.id, to: `step${index + 1}` }))
  const lanes = understanding.buildEvidenceLanes(actions, connections)
  assert.deepEqual(lanes.find((lane) => lane.actions.length === 10).actions, actions.slice(0, 10).map((action) => action.id))
  assert.ok(lanes.some((lane) => lane.actions.length === 1 && lane.actions[0] === 'independent'))
})

test('a shared upstream state is drawn as two distinct downstream branches', () => {
  assert.equal(typeof understanding.buildBusinessLayout, 'function')
  const actions = ['start', 'approve', 'ship', 'reject'].map((id) => ({ id }))
  const connections = [
    { from: 'start', to: 'approve', value: 'pending' },
    { from: 'start', to: 'reject', value: 'pending' },
    { from: 'approve', to: 'ship', value: 'approved' },
  ]
  const layout = understanding.buildBusinessLayout(actions, connections)
  const branch = layout.find((item) => item.kind === 'branch')
  assert.ok(branch)
  assert.deepEqual(branch.root.actions, ['start'])
  assert.deepEqual(branch.children.map((item) => [item.edge.to, item.lane.actions]), [
    ['approve', ['approve', 'ship']], ['reject', ['reject']],
  ])
  assert.deepEqual(layout.flatMap((item) => item.kind === 'branch'
    ? [...item.root.actions, ...item.children.flatMap((child) => child.lane.actions)] : item.lane.actions).sort(),
  ['approve', 'reject', 'ship', 'start'])
})

test('nested forks and rejoined states retain every action once without false adjacency', () => {
  const actions = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))
  const connections = [
    { from: 'a', to: 'b' }, { from: 'a', to: 'c' },
    { from: 'b', to: 'd' }, { from: 'b', to: 'e' },
  ]
  const layout = understanding.buildBusinessLayout(actions, connections)
  const visible = layout.flatMap((item) => item.kind === 'branch'
    ? [...item.root.actions, ...item.children.flatMap((child) => child.lane.actions)] : item.lane.actions)
  assert.deepEqual(visible.sort(), ['a', 'b', 'c', 'd', 'e'])
  const reversed = understanding.buildBusinessLayout([actions[1], actions[0], ...actions.slice(2)], connections)
  const reversedVisible = reversed.flatMap((item) => item.kind === 'branch'
    ? [...item.root.actions, ...item.children.flatMap((child) => child.lane.actions)] : item.lane.actions)
  assert.deepEqual(reversedVisible.sort(), ['a', 'b', 'c', 'd', 'e'])
  const rejoined = understanding.buildBusinessLayout(actions, [...connections, { from: 'c', to: 'd' }])
  const visibleAgain = rejoined.flatMap((item) => item.kind === 'branch'
    ? [...item.root.actions, ...item.children.flatMap((child) => child.lane.actions)] : item.lane.actions)
  assert.deepEqual(visibleAgain.sort(), ['a', 'b', 'c', 'd', 'e'])
})

test('trial readback joins only the selected row and an observed matching business reference', () => {
  assert.equal(typeof understanding.buildTrialReadback, 'function', 'the overview must not join unrelated first rows')
  const observations = [
    { query: 'orders', rows: [{ _id: 2, item: 9, ordered: 99 }, { _id: 1, item: 5, ordered: 10 }] },
    { query: 'items', rows: [{ _id: 9, name: '另一种物料', stock: 99 }, { _id: 5, name: '选中单据的物料', stock: 26 }] },
  ]
  const selected = understanding.buildTrialReadback({ observations, spec: purchasing, reference: { entity: 'order', id: 1 } })
  assert.equal(selected.kind, 'selected')
  assert.deepEqual(selected.entries.map((entry) => [entry.entity, entry.row._id]), [['order', 1], ['item', 5]])
  assert.equal(selected.entries[1].viaField, 'item')
  assert.deepEqual(understanding.buildTrialReadback({ observations, spec: purchasing, reference: null }).entries, [])
  const missing = understanding.buildTrialReadback({ observations, spec: purchasing, reference: { entity: 'order', id: 7 } })
  assert.equal(missing.kind, 'selected-missing')
  assert.ok(missing.entries.every((entry) => !entry.row))
  const unseen = structuredClone(observations)
  unseen[1].rows = [unseen[1].rows[0]]
  assert.deepEqual(understanding.buildTrialReadback({ observations: unseen, spec: purchasing,
    reference: { entity: 'order', id: 1 } }).entries.map((entry) => entry.entity), ['order'])
})

test('a query-only role is represented even when there are no actions or records', () => {
  const spec = {
    contract: { roles: ['auditor'], entities: [{ id: 'archive', fields: [{ id: 'name', type: 'text' }] }],
      commands: [], queries: [{ id: 'catalogue', entity: 'archive', roles: ['auditor'], fields: ['name'], where: true }],
      invariants: [], scenarios: [], sources: [], gaps: [] },
    labels: { roles: { auditor: '查看人' }, entities: { archive: '馆藏' }, queries: { catalogue: '馆藏目录' } },
  }
  const model = understanding.buildProjectUnderstanding({ spec })
  assert.deepEqual(model.roles[0].queryLabels, ['馆藏目录'])
  assert.deepEqual(model.roles[0].actionLabels, [])
})

test('a direct form input is described by the affected business field', () => {
  const spec = structuredClone(purchasing)
  const command = spec.contract.commands.find((item) => item.id === 'receive')
  command.effects = [{ op: 'update', entity: 'order', set: { received: ['input', 'untranslatedInputId'] } }]
  const write = understanding.buildProjectUnderstanding({ spec }).actions.find((item) => item.id === 'receive').writes[0]
  assert.match(write.result, /填写.*已收数量/u)
  assert.doesNotMatch(write.result, /untranslatedInputId/u)
})
