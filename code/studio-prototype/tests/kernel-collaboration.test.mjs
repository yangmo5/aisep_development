import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collaborationEdges, collaborationHistory, collaborationLayout, collaborationRequestId, collaborationResponse,
  findCollaborationEntry, overlappingTasks, recordedDecision, recordedNodes, replayTimes, resolveCollaborationRequestIds,
} from '../src/kernel-collaboration.mjs'

const at = (ms) => new Date(Date.UTC(2026, 11, 23, 8) + ms).toISOString()
const time = (ms) => Date.parse(at(ms))
const node = (id, options) => ({
  id, stage: 'verify', executor: 'kernel', status: 'completed', dependsOn: [], ...options,
})
const event = (type, nodeId, ms, options = {}) => ({ type, nodeId, at: at(ms), ...options })

test('old stages keep their source and cannot supply dependencies', () => {
  assert.equal(collaborationResponse({ turns: [] }), null)
  assert.throws(() => collaborationResponse({}), /INVALID_COLLABORATION_RESPONSE/u)
  const archive = { requestId: 'old', createdAt: at(0), status: 'note',
    workSteps: [{ key: 'independent', at: at(10) }, { key: 'drawing', at: at(10) }] }
  const newer = { requestId: 'new', createdAt: at(30), status: 'note', workSteps: [{ key: 'preview' }] }
  const runs = collaborationResponse({ runs: [
    { id: 'delivery', kind: 'delivery', requestId: 'old', startedAt: at(60), nodes: [], events: [] },
    { id: 'turn', kind: 'turn', requestId: 'new', startedAt: at(30), nodes: [], events: [] },
  ] })
  const history = collaborationHistory(runs, [archive, newer])
  assert.deepEqual(history.map((entry) => entry.key), ['run:delivery', 'run:turn', 'archive:old'])
  assert.strictEqual(history.at(-1).turn, archive)
  assert.deepEqual(history.map(collaborationRequestId), [undefined, 'new', 'old'])
})

test('graph only adds edges between recorded nodes and distinguishes parent calls', () => {
  const nodes = [node('b', { dependsOn: ['a', 'a', 'b', 'missing'] }), node('a'),
    node('c', { parentId: 'b' }), node('d')]
  const edges = collaborationEdges(nodes)
  assert.deepEqual(edges, [
    { from: 'a', to: 'b', kind: 'dependency' }, { from: 'b', to: 'c', kind: 'call' },
  ])
  const { positions } = collaborationLayout(nodes, edges, 440)
  assert.ok(positions.get('c').y > positions.get('b').y)
  assert.ok(positions.get('b').y > positions.get('a').y)
  assert.equal(positions.get('a').y, positions.get('d').y)
})

test('parallel branches keep their calls underneath and converge below both branches', () => {
  const nodes = [
    node('draft'), node('contract', { dependsOn: ['draft'] }),
    node('verify', { dependsOn: ['contract'] }), node('expect', { parentId: 'verify' }),
    node('render', { dependsOn: ['contract'] }), node('ui1', { parentId: 'render' }),
    node('ui2', { parentId: 'render' }), node('inspect', { parentId: 'render' }),
    node('install', { dependsOn: ['verify', 'render'] }),
  ]
  const edges = collaborationEdges(nodes)
  const before = structuredClone({ nodes, edges })
  const narrow = collaborationLayout(nodes, edges, 440)
  assert.equal(narrow.positions.get('verify').row, narrow.positions.get('render').row)
  for (const [parent, children] of [['verify', ['expect']], ['render', ['ui1', 'ui2', 'inspect']]]) {
    const origin = narrow.positions.get(parent)
    for (const [step, child] of children.entries()) {
      assert.equal(narrow.positions.get(child).x, origin.x, child)
      assert.equal(narrow.positions.get(child).row, origin.row + step + 1, child)
    }
  }
  for (const width of [440, 840]) {
    const { positions, paths } = collaborationLayout(nodes, edges, width)
    assert.equal(positions.get('install').row, Math.max(...nodes.slice(0, -1).map(({ id }) => positions.get(id).row)) + 1)
    assert.deepEqual(paths.map(({ from, to, kind }) => ({ from, to, kind })).sort(byEdge), [...edges].sort(byEdge))
  }
  assert.deepEqual({ nodes, edges }, before)
})

function byEdge(a, b) {
  return a.from.localeCompare(b.from) || a.to.localeCompare(b.to)
}

test('branch placement cannot pull a call ahead of a recorded prerequisite', () => {
  const nodes = [
    node('parent'), node('gate', { dependsOn: ['parent'] }),
    node('call', { parentId: 'parent', dependsOn: ['gate'] }),
  ]
  const edges = collaborationEdges(nodes)
  const { positions, paths } = collaborationLayout(nodes, edges, 440)
  assert.ok(positions.get('parent').row < positions.get('gate').row)
  assert.ok(positions.get('gate').row < positions.get('call').row)
  assert.deepEqual(paths.map(({ from, to, kind }) => ({ from, to, kind })).sort(byEdge), [...edges].sort(byEdge))
})

test('replay withholds a later invalidation, future tasks and unfinished usage', () => {
  const superseded = node('b', { status: 'superseded', startedAt: at(20), finishedAt: at(40),
    supersededAt: at(70), artifact: 'ui/index.html', tokens: 321 })
  const blocked = node('c', { status: 'blocked', finishedAt: at(76), dependsOn: ['b'] })
  const replacement = node('d', { startedAt: at(90), finishedAt: at(120), dependsOn: ['c'] })
  const run = { nodes: [superseded, blocked, replacement], events: [
    event('node-start', 'b', 20),
    event('node-pending', 'c', 25),
    event('node-end', 'b', 40, { status: 'completed' }),
    event('node-superseded', 'b', 70),
    event('node-end', 'c', 76, { status: 'blocked' }),
    event('node-start', 'd', 90),
    event('run-end', undefined, 120),
  ] }
  assert.deepEqual(replayTimes(run.events), [20, 25, 40, 70, 76, 90, 120].map(time))
  const open = recordedNodes(run, time(25))
  assert.deepEqual(open.map(({ status }) => status), ['running', 'pending'])
  assert.equal(open[0].tokens, undefined)
  assert.equal(open[0].artifact, undefined)
  const complete = recordedNodes(run, time(50))
  assert.deepEqual(complete.map(({ id, status }) => [id, status]), [['b', 'completed'], ['c', 'pending']])
  assert.equal(complete[0].tokens, 321)
  assert.equal(recordedNodes(run, time(72))[0].status, 'superseded')
  assert.equal(recordedNodes(run, time(120))[2].status, 'completed')
})

test('replay uses each decision’s recorded source and reason', () => {
  const first = event('decision', undefined, 15, { reason: 'PARALLEL_CHECK', source: 'model' })
  const revised = event('decision', undefined, 60, { reason: 'VIEW_REVISED', source: 'kernel' })
  const old = event('decision', undefined, 70, { message: 'graph / AFTER_CHECK' })
  const run = { reason: revised.reason, source: revised.source, events: [first, revised, old] }
  assert.strictEqual(recordedDecision(run, time(10)), undefined)
  assert.strictEqual(recordedDecision(run, time(20)), first)
  assert.strictEqual(recordedDecision(run, time(60)), revised)
  assert.strictEqual(recordedDecision(run, time(70)), old)
  assert.strictEqual(recordedDecision(run, null), run)
})

test('overlap requires recorded intervals or a snapshot with both nodes running', () => {
  const stack = [
    node('serial', { startedAt: at(10), finishedAt: at(20) }),
    node('a', { startedAt: at(20), finishedAt: at(50) }),
    node('b', { startedAt: at(41), finishedAt: at(73), parentId: 'a' }),
    node('c', { startedAt: at(52), status: 'running' }),
    node('d', { startedAt: at(75), status: 'running' }),
    node('planned', { status: 'pending' }),
  ]
  const overlap = overlappingTasks(stack, time(75))
  assert.deepEqual([...overlap], [['b', ['c']], ['c', ['b', 'd']], ['d', ['c']]])
})

test('requested revisionKey and answered clarification rounds resolve their linked runs accurately', () => {
  const kernel = {
    history: [{ number: 1, request: 'req-v1' }],
    current: { number: 2, request: 'req-v2' },
  }
  const turns = [
    { requestId: 'req-v1', initial: true, workSteps: [{ key: 'draft', at: at(0) }] },
    { requestId: 'card-v2', status: 'clarification', workSteps: [{ key: 'intake', at: at(10) }] },
    { requestId: 'req-v2', feedbackRequestId: 'card-v2', workSteps: [{ key: 'draft', at: at(20) }] },
  ]
  const runs = collaborationResponse({ runs: [
    { id: 'r1', kind: 'turn', requestId: 'req-v1', startedAt: at(0), nodes: [], events: [] },
    { id: 'r-card', kind: 'turn', requestId: 'card-v2', startedAt: at(10), nodes: [], events: [] },
  ] })
  const history = collaborationHistory(runs, turns)
  assert.deepEqual(resolveCollaborationRequestIds('version-1', kernel, turns), ['version-1', 'req-v1'])
  assert.equal(findCollaborationEntry(history, 'version-1', kernel, turns)?.key, 'run:r1')
  // Answered turn req-v2 has archive:req-v2 directly, and if absent falls back to its card-v2 run.
  assert.equal(findCollaborationEntry(history, 'req-v2', kernel, turns)?.key, 'archive:req-v2')
  const runsOnly = collaborationHistory(runs, turns.slice(0, 2))
  assert.equal(findCollaborationEntry(runsOnly, 'req-v2', kernel, turns)?.key, 'run:r-card')
})
