import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildDecisionTrace, deliveryFacts, deliveryTaskReason, executionFacts,
  findAvailableRelease, incompleteDeliveryTasks, observedDeliveryTasks,
} from '../src/kernel-developer-evidence.mjs'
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

test('missing-artifact delivery tasks are surfaced as incomplete rather than silently completed', () => {
  const evidence = {
    acceptance: { status: 'passed', basis: 'traceable_expectations', executions: 1 },
    tasks: [
      { taskId: 'TASK-REQ-001', status: 'completed', artifacts: [{ path: 'handoff/spec.json', sha256: 'a'.repeat(64), bytes: 10 }] },
      { taskId: 'TASK-BE-001', status: 'completed', acceptanceStatus: 'missing', reason: { code: 'TASK_ARTIFACT_MISSING', outputs: ['app.mjs'] } },
      { taskId: 'TASK-ASM-001', status: 'blocked', missingArtifacts: ['dist/app.mjs'] },
    ],
  }
  const incomplete = incompleteDeliveryTasks(evidence)
  assert.deepEqual(incomplete.map(item => item.taskId), ['TASK-BE-001', 'TASK-ASM-001'])
  assert.deepEqual(incomplete[0].missingArtifacts, ['app.mjs'])
  assert.deepEqual(incomplete[1].missingArtifacts, ['dist/app.mjs'])
  assert.deepEqual(incompleteDeliveryTasks(null), [])
})

test('decision traceability links a concrete rule across spec, prototype, execution and delivery while exposing unknown provenance honestly', () => {
  const spec = {
    number: 2,
    request: 'req-2',
    contract: {
      sources: [{ id: 's1', text: '只允许修改头像，不允许本人改名' }],
      entities: [{ id: 'profile', fields: [{ id: 'avatar', type: 'text' }] }],
      commands: [{ id: 'updateAvatar', roles: ['member'], sources: ['s1'] }],
      queries: [{ id: 'profiles', roles: ['member'], entity: 'profile', sources: ['s1'] }],
    },
    presentation: {
      views: [{
        id: 'view_profile',
        root: {
          id: 'root', type: 'stack', children: [
            { id: 'form_avatar', type: 'form', label: '修改头像', command: 'updateAvatar' },
            { id: 'tbl_profiles', type: 'table', label: '成员列表', query: 'profiles' },
          ],
        },
      }],
    },
  }
  const traced = buildDecisionTrace({
    decision: { id: 'avatar-only', label: '只允许改头像', summary: '保留改头像命令', ruleRefs: ['commands.updateAvatar', 'commands.missingRule'] },
    spec,
    revision: { number: 2, hash: 'spec-2', pageHash: 'page-2', state: 'current' },
    runs: [{ id: 'run-1', requestId: 'req-2', status: 'completed', deliveryEvidence: { tasks: [{ taskId: 'TASK-BE', status: 'completed', acceptanceStatus: 'missing' }] } }],
    releases: [{ id: 'rel-1', number: 2, hash: 'spec-2', pageHash: 'page-2', matches: true, integrity: 'verified', checks: { acceptance: { passed: true } } }],
    turns: [{ requestId: 'req-2', text: '只允许修改头像，不允许本人改名' }],
  })
  assert.equal(traced.provenance.status, 'traced')
  assert.ok(traced.provenance.quotes.includes('只允许修改头像，不允许本人改名'))
  assert.deepEqual(traced.specRefs.map(r => [r.ref, r.present]), [['commands.updateAvatar', true], ['commands.missingRule', false]])
  assert.deepEqual(traced.prototypeBindings.map(b => b.nodeId), ['form_avatar'])
  assert.equal(traced.execution.status, 'incomplete')
  assert.equal(traced.execution.incompleteCount, 1)
  assert.equal(traced.delivery.status, 'exported')
  assert.equal(traced.delivery.releaseId, 'rel-1')

  // Reverse case: historical unlinked decision with unknown attribution shows provenance.status === 'unknown'
  // and must NEVER borrow an unrelated delivery run or unmatched package.
  const unlinked = buildDecisionTrace({
    decision: { id: 'legacy-unknown', label: '旧版未关联项', attribution: 'unknown', ruleRefs: ['commands.ghost'] },
    spec: { number: 1, contract: { sources: [], entities: [], commands: [], queries: [] } },
    runs: [{ id: 'unrelated-delivery', kind: 'delivery', status: 'completed' }],
    releases: [{ id: 'rel-unrelated', number: 1, hash: 'other', pageHash: 'other', matches: false, integrity: 'verified' }],
    turns: [],
  })
  assert.equal(unlinked.provenance.status, 'unknown')
  assert.deepEqual(unlinked.provenance.quotes, [])
  assert.deepEqual(unlinked.prototypeBindings, [])
  assert.equal(unlinked.execution.status, 'unrecorded')
  assert.equal(unlinked.delivery.status, 'not_exported')
})

test('trace follows the selected page, regardless of release order', () => {
  const revision = { number: 2, hash: 'spec', pageHash: 'pageB', state: 'adopted' }
  const a = { ...revision, id: 'a', integrity: 'verified', matches: false, pageHash: 'pageA' }
  const b = { ...revision, id: 'b', integrity: 'verified', matches: true }
  for (const releases of [[a, b], [b, a]]) {
    const result = buildDecisionTrace({ decision: { id: 'd', requestId: 'q' },
      spec: { number: 2 }, revision, releases })
    assert.equal(result.delivery.releaseId, 'b')
  }
})

test('an unattributed decision without its own request never borrows the current revision delivery', () => {
  const revision = { number: 5, hash: 'spec-5', pageHash: 'page-5', state: 'current' }
  const release = { ...revision, id: 'release-5', integrity: 'verified', matches: true }
  const spec = { number: 5, request: 'current-turn', contract: { sources: [], commands: [] } }
  const trace = buildDecisionTrace({
    decision: { id: 'old-unknown', attribution: 'unknown', ruleRefs: ['commands.oldRule'] },
    spec, revision, releases: [release],
    runs: [{ id: 'current-run', requestId: 'current-turn', status: 'completed' }],
    runningReleases: { 'release-5': { running: true, url: 'http://127.0.0.1:4391' } },
  })
  assert.equal(trace.provenance.status, 'unknown')
  assert.equal(trace.execution.status, 'unrecorded')
  assert.equal(trace.delivery.status, 'not_exported')
  assert.equal(trace.delivery.runningUrl, null)

  const linked = buildDecisionTrace({
    decision: { id: 'older-linked', requestId: 'old-turn', attribution: 'unknown' },
    spec, revision, releases: [release],
    runs: [{ id: 'old-run', requestId: 'old-turn', status: 'completed' }],
  })
  assert.equal(linked.execution.runId, 'old-run')
  assert.equal(linked.delivery.releaseId, 'release-5')
})

test('a matching revision alone does not establish a delivery for an unlinked unknown decision', () => {
  const revision = { number: 5, hash: 'spec-5', pageHash: 'page-5', state: 'current' }
  const trace = buildDecisionTrace({
    decision: { id: 'legacy', attribution: 'unknown' }, spec: { number: 5 }, revision,
    releases: [{ ...revision, id: 'release-5', integrity: 'verified', matches: true }],
  })
  assert.equal(trace.provenance.status, 'unknown')
  assert.equal(trace.delivery.status, 'not_exported')
})

test('missing attribution also stays unknown, while a recorded sourceRef follows its own older turn', () => {
  const revision = { number: 5, hash: 'spec-5', pageHash: 'page-5', state: 'current' }
  const spec = { number: 5, request: 'current', contract: { sources: [], commands: [] } }
  const releases = [{ ...revision, id: 'release-5', integrity: 'verified', matches: true }]
  const runs = [{ id: 'old-run', requestId: 'old-turn', status: 'completed' },
    { id: 'current-run', requestId: 'current', status: 'completed' }]
  const turns = [{ requestId: 'old-turn', text: '已记录的旧轮决定' },
    { requestId: 'current', text: '另一轮用户原话' }]
  const unknown = buildDecisionTrace({ decision: { id: 'legacy' }, spec, revision, releases, runs, turns })
  assert.equal(unknown.provenance.status, 'unknown')
  assert.equal(unknown.execution.status, 'unrecorded')
  assert.equal(unknown.delivery.status, 'not_exported')

  const linked = buildDecisionTrace({ decision: { id: 'older', attribution: 'recorded', sourceRef: 'old-turn/turn' },
    spec, revision, releases, runs, turns })
  assert.equal(linked.decision.requestId, 'old-turn')
  assert.deepEqual(linked.provenance.quotes, ['已记录的旧轮决定'])
  assert.equal(linked.execution.runId, 'old-run')
  assert.equal(linked.delivery.releaseId, 'release-5')
})

test('running app and package matching stay bound to exact releaseId and never fall back to another running page', async () => {
  const { matchCurrentDelivery } = await import('../src/kernel-developer-evidence.mjs')
  const revA = { number: 2, hash: 'spec2', pageHash: 'pageA', state: 'current' }
  const revB = { number: 2, hash: 'spec2', pageHash: 'pageB', state: 'current' }
  const relA = { id: 'rel-a', number: 2, hash: 'spec2', pageHash: 'pageA', integrity: 'verified', matches: true, checks: { acceptance: { passed: true } } }
  const relB1 = { id: 'rel-b1', number: 2, hash: 'spec2', pageHash: 'pageB', integrity: 'verified', matches: true, checks: { acceptance: { passed: false } } }
  const relB2 = { id: 'rel-b2', number: 2, hash: 'spec2', pageHash: 'pageB', integrity: 'verified', matches: true, checks: { acceptance: { passed: true } } }

  // 1) Old pageA is running, new pageB is packaged but NOT running -> MUST NOT return relA's URL!
  const unstartedB = matchCurrentDelivery([relA, relB1], revB, { 'rel-a': { running: true, url: 'http://127.0.0.1:4101' } })
  assert.equal(unstartedB.packaged?.id, 'rel-b1')
  assert.equal(unstartedB.running, null)
  assert.equal(unstartedB.accepted, false)

  // 2) Both relA and relB2 running; order reversed -> always matches relB2 for revB, relA for revA
  const bothRunning = {
    'rel-a': { running: true, url: 'http://127.0.0.1:4101' },
    'rel-b2': { running: true, url: 'http://127.0.0.1:4102' },
  }
  for (const list of [[relA, relB1, relB2], [relB2, relB1, relA]]) {
    const matchedB = matchCurrentDelivery(list, revB, bothRunning)
    assert.equal(matchedB.running?.releaseId, 'rel-b2')
    assert.equal(matchedB.running?.url, 'http://127.0.0.1:4102')
    assert.equal(matchedB.accepted, true)
    const matchedA = matchCurrentDelivery(list, revA, bothRunning)
    assert.equal(matchedA.running?.releaseId, 'rel-a')
    assert.equal(matchedA.running?.url, 'http://127.0.0.1:4101')
  }

  // 3) Preferred exact releaseId wins when multiple exact packages exist for the same page
  const bothBRunning = {
    'rel-b1': { running: true, url: 'http://127.0.0.1:4103' },
    'rel-b2': { running: true, url: 'http://127.0.0.1:4102' },
  }
  const preferred = matchCurrentDelivery([relB2, relB1], revB, bothBRunning, 'rel-b1')
  assert.equal(preferred.running?.releaseId, 'rel-b1')
  assert.equal(preferred.packaged?.id, 'rel-b1')
  assert.equal(preferred.accepted, false)

  // 4) Preview revision NEVER masquerades as delivered or running
  const preview = matchCurrentDelivery([relB2], { ...revB, state: 'preview' }, bothRunning)
  assert.equal(preview.packaged, null)
  assert.equal(preview.running, null)
  assert.equal(preview.accepted, false)
})
