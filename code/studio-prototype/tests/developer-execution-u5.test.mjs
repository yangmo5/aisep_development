import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as collaboration from '../src/kernel-collaboration.mjs'

const call = (id, start, end, extra = {}) => ({ id, stage: 'contract', executor: 'model', status: 'completed',
  startedAt: `2026-12-30T00:00:${start}.000Z`, finishedAt: `2026-12-30T00:00:${end}.000Z`, ...extra })

test('same-named calls without recorded attempt metadata are distinct returned calls, not invented retries', () => {
  const nodes = [call('a', '01', '05'), call('b', '06', '10'), call('c', '11', '15')]
  const facts = collaboration.recordedCallAttempts(nodes)
  assert.equal(facts.get('a').ordinal, 1)
  assert.equal(facts.get('b').ordinal, 2)
  assert.equal(facts.get('c').ordinal, 3)
  assert.ok([...facts.values()].every(item => item.retry === null))
  assert.equal(collaboration.overlappingTasks(nodes).size, 0)
})

test('recorded retry metadata is used only for the call that carries it', () => {
  const nodes = [call('a', '01', '05', { retry: 0 }), call('b', '06', '10', { retry: 1 }),
    call('c', '11', '15', { retry: 2 })]
  const facts = collaboration.recordedCallAttempts(nodes)
  assert.deepEqual([...facts.values()].map(item => item.retry), [0, 1, 2])
})

test('overlapping calls do not imply retries and are not numbered as a sequence', () => {
  const nodes = [call('a', '01', '10'), call('b', '05', '15')]
  const facts = collaboration.recordedCallAttempts(nodes)
  assert.ok([...facts.values()].every(item => item.ordinal === null && item.retry === null))
  assert.deepEqual(collaboration.overlappingTasks(nodes).get('a'), ['b'])
})

test('retry count uses the matching turn receipt or complete per-call metadata only', () => {
  const nodes = [call('a', '01', '05'), call('b', '06', '10'), call('c', '11', '15')]
  assert.equal(collaboration.recordedRetryCount(nodes), null)
  assert.equal(collaboration.recordedRetryCount(nodes, { calls: 3, retries: 2 }), 2)
  assert.equal(collaboration.recordedRetryCount(nodes, { calls: 3, retries: 4 }), null)
  assert.equal(collaboration.recordedRetryCount(nodes.map((node, retry) => ({ ...node, retry }))), 2)
  assert.equal(collaboration.recordedRetryCount([{ ...nodes[0], retry: 0 }, nodes[1]]), null)
})
