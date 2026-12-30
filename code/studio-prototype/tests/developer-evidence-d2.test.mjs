import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deliveryFacts, deliveryTaskReason, executionFacts, findAvailableRelease, observedDeliveryTasks } from '../src/kernel-developer-evidence.mjs'
import { overlappingTasks } from '../src/kernel-collaboration.mjs'

test('only observed dispatches can establish delivery-task execution intervals', () => {
  const run = { events: [{ type: 'task/dispatch', taskId: 'live-a' }, { type: 'task/dispatch', taskId: 'live-b' }], nodes: [
    { id: 'a', taskId: 'live-a', stage: 'module-c-task', startedAt: '2026-12-30T00:00:00Z', finishedAt: '2026-12-30T00:00:03Z', status: 'completed' },
    { id: 'b', taskId: 'live-b', stage: 'module-c-task', startedAt: '2026-12-30T00:00:01Z', finishedAt: '2026-12-30T00:00:02Z', status: 'completed' },
    { id: 'old', stage: 'module-c-task', startedAt: '2026-12-30T00:00:01Z', finishedAt: '2026-12-30T00:00:02Z', status: 'completed' },
  ] }
  const observed = observedDeliveryTasks(run)
  const timed = run.nodes.filter(node => observed.has(node.taskId))
  const overlap = overlappingTasks(timed)
  assert.deepEqual([...observed], ['live-a', 'live-b'])
  assert.deepEqual(overlap.get('a'), ['b'])
  assert.equal(overlap.has('old'), false)
  assert.deepEqual([...observedDeliveryTasks({ events: [] })], [])
})

test('failed and blocked reasons come from the matching recorded task', () => {
  const run = { events: [{ type: 'task/blocked', taskId: 'two', reason: { code: 'DEPENDENCY_FAILED', dependencies: ['one'] } }],
    deliveryEvidence: { tasks: [{ taskId: 'one', reason: { code: 'CHECK_FAILED' } }] } }
  assert.equal(deliveryTaskReason(run, { taskId: 'one' }).code, 'CHECK_FAILED')
  assert.deepEqual(deliveryTaskReason(run, { taskId: 'two' }), { code: 'DEPENDENCY_FAILED', dependencies: ['one'] })
  assert.equal(deliveryTaskReason(run, { taskId: 'three' }), null)
  assert.equal(deliveryTaskReason({ deliveryEvidence: { tasks: [{ taskId: 'waiting', waitReasons: [{ code: 'WAIT_GATE' }] }] } }, { taskId: 'waiting' }).code, 'WAIT_GATE')
})

test('usage and delivery evidence preserve unknowns instead of inventing independence', () => {
  const run = { nodes: [{ id: 'a', executor: 'model', startedAt: '2026-12-30T00:00:00Z', tokens: 321 },
    { id: 'b', executor: 'model', startedAt: '2026-12-30T00:00:01Z' }, { id: 'c', executor: 'model', status: 'pending' }],
    events: [{ type: 'decision', route: 'direct' }, { type: 'decision', route: 'graph' }] }
  const { calls, tokens, unreportedCalls, decisions } = executionFacts(run)
  assert.deepEqual({ calls, tokens, unreportedCalls, decisions: decisions.length }, { calls: 2, tokens: 321, unreportedCalls: 1, decisions: 2 })
  assert.equal(deliveryFacts(null), null)
  assert.deepEqual(deliveryFacts({ acceptance: { status: 'passed', basis: 'same_source', executions: 1,
    expectationScenarios: 2, expectationSteps: 4, independence: 'unknown' } }),
  { status: 'passed', basis: 'same_source', executions: 1, scenarios: 2, steps: 4,
    code: undefined, blockedReason: undefined, defaultsStatus: null, tasks: [] })
  const unknown = deliveryFacts({ acceptance: { status: 'made_up', basis: 'independent' } })
  assert.equal(unknown.status, 'not_checked')
  assert.equal(unknown.basis, 'unknown')
  assert.equal(unknown.executions, null)
})

test('header identifies an intact exact package even when checks were not run, never another page', () => {
  const revision = { state: 'current', number: 1, hash: 'contract', pageHash: 'page-a' }
  const exact = { number: 1, hash: 'contract', pageHash: 'page-a', integrity: 'verified', matches: true }
  const otherPage = { ...exact, pageHash: 'page-b' }
  assert.equal(findAvailableRelease([exact], revision, { number: 1 }, { hash: 'contract' }), exact)
  assert.equal(findAvailableRelease([otherPage], revision, { number: 1 }, { hash: 'contract' }), null)
  assert.equal(findAvailableRelease([{ ...exact, integrity: 'changed' }], revision, { number: 1 }, { hash: 'contract' }), null)
})
