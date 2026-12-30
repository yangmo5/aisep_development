import assert from 'node:assert/strict'
import { test } from 'node:test'
import { recordedCallAttempts, recordedNodes, recordedRetryCount } from '../src/kernel-collaboration.mjs'

test('a replay frame uses retry metadata recorded at this node start without leaking later calls', () => {
  const first = { id: 'run.1', stage: 'contract', executor: 'model', status: 'completed', retry: 0,
    startedAt: '2026-12-30T00:00:01Z', finishedAt: '2026-12-30T00:00:02Z' }
  const second = { id: 'run.2', stage: 'contract', executor: 'model', status: 'completed', retry: 1,
    startedAt: '2026-12-30T00:00:03Z', finishedAt: '2026-12-30T00:00:04Z' }
  const run = { nodes: [first, second], events: [
    { type: 'node-start', nodeId: first.id, at: first.startedAt },
    { type: 'node-end', nodeId: first.id, at: first.finishedAt },
    { type: 'node-start', nodeId: second.id, at: second.startedAt },
    { type: 'node-end', nodeId: second.id, at: second.finishedAt },
  ] }
  const before = recordedNodes(run, Date.parse('2026-12-30T00:00:00Z'))
  assert.deepEqual(before, [])
  const during = recordedNodes(run, Date.parse('2026-12-30T00:00:03.500Z'))
  assert.equal(during[1].status, 'running')
  assert.equal(during[1].retry, 1)
  assert.equal(recordedCallAttempts(during).get('run.2').retry, 1)
  assert.equal(recordedRetryCount(during), 1)
  const oldRun = { ...run, nodes: run.nodes.map(({ retry, ...node }) => node) }
  assert.equal(recordedRetryCount(recordedNodes(oldRun, null)), null)
})
