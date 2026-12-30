import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { buildBlueprintModel } from '../src/kernel-blueprint-model.mjs'
import { buildProjectUnderstanding, pickObservedRow, selectTrialObservations } from '../src/project-understanding-model.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { purchasing } from './project-understanding-fixture.mjs'

// The expected facts below are fixed independently of the understanding renderer.
// In particular, approving reads the item but only receiving changes its stock.
test('each command retains its own actual reads and writes', () => {
  const model = buildProjectUnderstanding({ spec: purchasing })
  const approval = model.actions.find((action) => action.id === 'approve')
  const receipt = model.actions.find((action) => action.id === 'receive')
  assert.ok(approval.reads.some((read) => read.entity === 'item'))
  assert.ok(!approval.writes.some((write) => write.entity === 'item'))
  assert.ok(receipt.writes.some((write) => write.entity === 'item' && write.field === 'stock'))
  assert.match(receipt.writes.find((write) => write.field === 'stock').description, /库存.*实收数量/u)
  assert.deepEqual(approval.roleIds, ['manager'])
  assert.deepEqual(receipt.roleIds, ['keeper'])
  assert.ok(receipt.dependencies.some((dependency) => dependency.id === 'approve'))
  assert.deepEqual(model.actions.find((action) => action.id === 'createItem').reads, [],
    'postcondition on a newly inserted row must not be reported as a prior read')
  assert.ok(model.actions.find((action) => action.id === 'createOrder').reads.some((read) => read.entity === 'item'),
    'the Kernel checks a ref input against the referenced entity')
  assert.deepEqual(model.sequences, [])
})

test('the cross-object counterexample compiles and behaves as specified in the real Kernel', () => {
  const k = openKernel(purchasing.contract)
  try {
    const manager = { id: 'manager-1', roles: ['manager'] }, keeper = { id: 'keeper-1', roles: ['keeper'] }
    assert.equal(k.command('createItem', keeper, { name: '无线鼠标', stock: 20 }).status, 'ok')
    assert.equal(k.command('createOrder', manager, { item: 1, ordered: 10 }).status, 'ok')
    assert.equal(k.command('approve', manager, { orderId: 1 }).status, 'ok')
    assert.equal(k.query('items', keeper).rows[0].stock, 20)
    assert.equal(k.command('receive', keeper, { orderId: 1, received: 6 }).status, 'ok')
    assert.equal(k.query('items', keeper).rows[0].stock, 26)
    assert.equal(k.query('orders', keeper).rows[0].received, 6)
    assert.equal(k.command('receive', keeper, { orderId: 1, received: 5 }).code, 'GUARD')
    assert.equal(k.query('items', keeper).rows[0].stock, 26)
  } finally { k.close() }
})

test('old blueprint relations do not attribute another command’s write to an approval', () => {
  const model = buildBlueprintModel({ spec: purchasing })
  const approval = model.relations.find((relation) => relation.kind === 'rule' && relation.rules?.some((rule) => rule.id === 'approve'))
  const receipt = model.relations.find((relation) => relation.kind === 'rule' && relation.rules?.some((rule) => rule.id === 'receive'))
  assert.ok(approval && receipt)
  assert.equal(approval.isWrite, false)
  assert.equal(receipt.isWrite, true)
  assert.notEqual(approval.id, receipt.id)
  assert.doesNotMatch(approval.detail, /写入|读写|updates|inserts/u)
})

test('a reference and a shared target alone never imply an action sequence', () => {
  const model = buildProjectUnderstanding({ spec: purchasing })
  assert.ok(model.references.some((ref) => ref.from === 'order' && ref.to === 'item'))
  assert.deepEqual(model.sequences, [])
  assert.ok(model.groups.some((group) => group.actions.some((action) => action.id === 'approve')))
  const noStateRule = structuredClone(purchasing)
  noStateRule.contract.commands.find((command) => command.id === 'receive').guard = true
  assert.deepEqual(buildProjectUnderstanding({ spec: noStateRule }).actions.find((action) => action.id === 'receive').dependencies, [])
  const conditionalState = structuredClone(purchasing)
  const guarded = conditionalState.contract.commands.find((command) => command.id === 'receive')
  guarded.guard = ['or', ['eq', ['row', 'status'], 'approved'], ['gte', ['row', 'ordered'], 1]]
  assert.deepEqual(buildProjectUnderstanding({ spec: conditionalState }).actions.find((action) => action.id === 'receive').dependencies, [],
    'an optional state under OR is not presented as a requirement')
})

test('condition-only changes and removed definitions remain visible; appearance is not a business change', () => {
  const previous = structuredClone(purchasing)
  previous.number = 2
  previous.request = 'purchase-v2'
  previous.contract.commands.push({ id: 'cancel', roles: ['manager'], target: { entity: 'order' }, guard: true, effects: [] })
  const changed = structuredClone(purchasing)
  const changedApproval = changed.contract.commands.find((command) => command.id === 'approve')
  changedApproval.guard = ['and', changedApproval.guard, ['eq', ['row', 'received'], 0]]
  const model = buildProjectUnderstanding({ spec: changed, previous, isPreview: true })
  assert.ok(model.changes.some((change) => change.group === 'commands' && change.id === 'approve' && change.kind === 'changed' && change.parts.includes('guard')))
  assert.ok(model.changes.some((change) => change.group === 'commands' && change.id === 'cancel' && change.kind === 'removed'))
  assert.equal(model.removedActions.find((action) => action.id === 'cancel').label, 'cancel')
  assert.equal(model.actions.find((action) => action.id === 'approve').diff, 'changed')

  const appearance = { ...structuredClone(previous), request: 'color-only', presentationOnly: true }
  assert.deepEqual(buildProjectUnderstanding({ spec: appearance, previous, isPreview: true }).changes, [])
  const updatedChecks = structuredClone(previous)
  updatedChecks.contract.scenarios.push({ id: 'anotherExample', sources: ['request'], steps: [{ command: 'receive' }] })
  assert.deepEqual(buildProjectUnderstanding({ spec: updatedChecks, previous }).changes, [],
    'a new acceptance example alone is not an adopted business-rule change')
})

test('unknown domains and projects without roles are rendered from their own contract', () => {
  const spec = {
    number: 1, request: 'archive-v1',
    contract: {
      roles: [],
      entities: [{ id: 'specimen', fields: [{ id: 'shelf', type: 'text' }] }],
      commands: [{ id: 'shelve', roles: [], input: [], guard: true, effects: [{ op: 'update', entity: 'specimen', set: { shelf: 'A3' } }] }],
      queries: [{ id: 'catalogue', entity: 'specimen', roles: [], fields: ['shelf'], where: true }],
      invariants: [], scenarios: [], sources: [], gaps: [{ text: '谁可以调整馆藏位置尚未决定' }],
    },
    labels: { entities: { specimen: '馆藏标本' }, commands: { shelve: '调整陈列位置' }, fields: { 'specimen.shelf': '展柜' } },
  }
  const model = buildProjectUnderstanding({ spec })
  assert.equal(model.roles.length, 0)
  assert.equal(model.actions[0].label, '调整陈列位置')
  assert.ok(model.actions[0].rows.length > 0, 'role-free actions still expose their rule details')
  assert.ok(model.actions[0].writes.some((write) => write.description.includes('展柜')))
  assert.ok(model.gaps.some((gap) => gap.text.includes('尚未决定')))
  assert.ok(!JSON.stringify(model).includes('采购'))
})

test('custom implementations expose only their declared modification allowance', async () => {
  const contract = JSON.parse(await readFile(new URL('../../kernel/test/fixtures/expectation-frame/contract.json', import.meta.url), 'utf8'))
  const model = buildProjectUnderstanding({ spec: { contract } })
  const calculate = model.actions.find((action) => action.id === 'calculate')
  assert.ok(calculate.hasImplementation)
  assert.deepEqual(calculate.writes, [])
  assert.ok(calculate.allowedWrites.some((write) => write.entity === 'calc' && write.field === 'widthCm'))
  assert.ok(model.groups.some((group) => group.id === 'calc' && group.actions.includes(calculate)))
})

test('trial observations require the active identity and exact version scope and never enter history', () => {
  const observations = [
    { scope: 'scope-3', actor: 'keeper-1', query: 'items', rows: [{ _id: 5, name: '鼠标', stock: 26 }] },
    { scope: 'scope-3', actor: 'manager-1', query: 'orders', rows: [{ _id: 8, secret: '其他身份的数据' }] },
    { scope: 'scope-2', actor: 'keeper-1', query: 'items', rows: [{ _id: 5, stock: 20 }] },
  ]
  assert.deepEqual(selectTrialObservations({ observations, scope: 'scope-3', actor: 'keeper-1' }), [observations[0]])
  assert.deepEqual(selectTrialObservations({ observations, scope: 'scope-3', actor: 'keeper-1', isHistory: true }), [])
  assert.deepEqual(selectTrialObservations({ observations, scope: null, actor: 'keeper-1' }), [])
})

test('a missing selected record is not silently replaced by another query result', () => {
  const observation = { rows: [{ _id: 8, name: '另一条' }, { _id: 5, name: '选中条目' }] }
  assert.deepEqual(pickObservedRow(observation, 'item', { entity: 'item', id: 5 }), { row: observation.rows[1], kind: 'selected' })
  assert.deepEqual(pickObservedRow(observation, 'item', { entity: 'item', id: 9 }), { row: null, kind: 'selected-missing' })
  assert.deepEqual(pickObservedRow(observation, 'item', { entity: 'order', id: 9 }), { row: observation.rows[0], kind: 'first' })
  assert.deepEqual(pickObservedRow({ rows: [] }, 'item', null), { row: null, kind: 'empty' })
})
