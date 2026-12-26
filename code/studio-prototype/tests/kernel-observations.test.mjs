import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createKernelTrial } from '../../agent-v1/server/core/kernel-trial.mjs'
import { startTrial } from '../../kernel/gen/change.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { observationScope, observationTarget, observeRecord, sameObservationTarget } from '../src/kernel-observations.mjs'

const fixture = new URL('../../kernel/test/fixtures/board/', import.meta.url)
const board = () => JSON.parse(readFileSync(new URL('L2.json', fixture), 'utf8'))
const author = 'student-1', peer = 'student-2', teacher = 'teacher-1', outside = 'outside-1'

function setup(t, contract = board()) {
  const directory = mkdtempDisposableSync(join(tmpdir(), 'aisep-observations-'))
  const folder = join(directory.path, 'kernel'), filename = join(folder, 'working.sqlite')
  mkdirSync(folder)
  openKernel(contract, { filename }).close()
  startTrial(filename, { contract, html: readFileSync(new URL('ui/index.html', fixture), 'utf8') })
  const trial = createKernelTrial(directory.path, { modelClient: null })
  t.after(() => { trial.close(); directory.remove() })
  const current = () => trial.view().kernel
  const action = (method, actor, data) => trial.action({ method, actor, ...data, session: current().session })
  const add = body => action('command', author, { id: 'post', input: { body } }).id
  const select = (id, read) => action('select', author, { entity: 'message', id, read })
  const query = (actor, id, input) => action('query', actor, { id, input })
  function capture(reference, override = query) {
    const kernel = current(), target = observationTarget(kernel, author, reference)
    assert.ok(target)
    return observeRecord({ kernel, target, read: reference.read, query: override })
  }
  return { current, action, add, select, query, capture, trial }
}

test('the real Kernel reads the same selected record across identities before and after an action', async t => {
  const f = setup(t)
  const secret = '合成正文，不应进入对照结果'
  const publicId = f.add(secret), targetId = f.add(secret), untouchedId = f.add(secret)
  assert.equal(f.action('command', teacher, { id: 'approve', input: { id: publicId } }).status, 'ok')
  const selected = f.select(targetId)
  const requests = []
  const before = await f.capture(selected, (actor, query, input) => {
    requests.push({ actor, query, input })
    return f.query(actor, query, input)
  })
  assert.deepEqual(requests, f.current().actors.map(({ id: actor }) => ({ actor, query: 'feed', input: { _id: targetId } })))
  assert.deepEqual([author, peer, teacher, outside].map(id => before.byActor[id]), [
    { kind: 'readable' }, { kind: 'not-returned' }, { kind: 'readable' }, { kind: 'refused' },
  ])
  assert.equal((await f.capture(f.select(publicId))).byActor[peer].kind, 'readable')

  assert.equal(f.action('command', teacher, { id: 'approve', input: { id: targetId } }).status, 'ok')
  const after = await f.capture(selected)
  assert.deepEqual(after.byActor[peer], { kind: 'readable' })
  assert.deepEqual(after.byActor[outside], { kind: 'refused' })
  assert.deepEqual((await f.capture(f.select(untouchedId))).byActor[peer], { kind: 'not-returned' })
  assert.doesNotMatch(JSON.stringify([before, after]), new RegExp(secret))
  assert.deepEqual(Object.keys(after).sort(), ['byActor', 'recordedAt'])
  assert.equal(f.query(author, 'feed', { _id: untouchedId }).rows[0].status, 'pending')
})

test('an exact filtered query may prove a positive result but cannot prove a missing record is forbidden', async t => {
  const contract = board()
  const [feed] = contract.queries
  feed.input = [{ id: 'state', type: 'enum', values: ['pending', 'published'], required: true }]
  feed.where = ['and', feed.where, ['eq', ['row', 'status'], ['input', 'state']]]
  // Existing acceptance scenarios are for the original unfiltered route.
  contract.scenarios = []
  const f = setup(t, contract), id = f.add('合成筛选记录')
  const selected = f.select(id, { query: 'feed', input: { state: 'pending' } })
  const requests = []
  const result = await f.capture(selected, (actor, query, input) => {
    requests.push(input)
    return f.query(actor, query, input)
  })
  assert.ok(requests.every(input => input.state === 'pending' && input._id === id))
  assert.deepEqual(result.byActor[author], { kind: 'readable' })
  assert.deepEqual(result.byActor[peer], { kind: 'unmeasured', reason: 'filter' })
  assert.deepEqual(result.byActor[outside], { kind: 'refused' })
  assert.doesNotMatch(JSON.stringify(result), /pending|合成筛选记录|"rows"/u)
})

test('partial coverage, failed reads, and deletion cannot become negative permission evidence', async t => {
  const f = setup(t), id = f.add('合成删除对照'), selected = f.select(id)
  const { current, ...kernel } = f.current()
  current.contract.queries.push({ ...current.contract.queries[0], id: 'summary', fields: ['status'] })
  let hiddenRoute = false
  const query = (actor, rule, input) => {
    hiddenRoute ||= rule === 'summary'
    if (actor === teacher) throw new Error('synthetic connection failure')
    return f.query(actor, rule, input)
  }
  const evidence = await observeRecord({ kernel: { ...kernel, current }, target: observationTarget({ ...kernel, current }, author, selected), query })
  assert.equal(hiddenRoute, false)
  assert.deepEqual(evidence.byActor[author], { kind: 'readable' })
  assert.deepEqual(evidence.byActor[peer], { kind: 'unmeasured', reason: 'coverage' })
  assert.deepEqual(evidence.byActor[teacher], { kind: 'unmeasured', reason: 'unavailable' })

  assert.equal(f.action('command', author, { id: 'remove', input: { id } }).status, 'ok')
  const after = await f.capture(selected)
  assert.ok(Object.values(after.byActor).every(value => value.kind === 'unmeasured' && value.reason === 'no-record'))
})

test('project, preview, version, session, and selected identity pin the observations', t => {
  const f = setup(t), id = f.add('合成记录'), reference = f.select(id)
  const kernel = f.current(), target = observationTarget(kernel, author, reference)
  assert.deepEqual(target, { entity: 'message', id })
  assert.equal(observationTarget(kernel, peer, reference), null)
  assert.equal(observationTarget(kernel, author, { ...reference, id: '2' }), null)
  assert.equal(observationTarget(kernel, author, { ...reference, entity: 'other' }), null)
  assert.equal(observationTarget(kernel, author, { ...reference, binding: undefined }), null)
  assert.equal(sameObservationTarget(target, { ...target, entity: 'other' }), false)
  const scope = observationScope('project-one', kernel)
  const preview = { ...kernel, preview: { ...kernel.current, request: 'preview' } }
  assert.notEqual(observationScope('project-two', kernel), scope)
  assert.notEqual(observationScope('project-one', preview), scope)
  assert.notEqual(observationScope('project-one', { ...kernel, current: { ...kernel.current, number: 2 } }), scope)
  assert.equal(observationScope('project-one', { ...kernel, preview: { ...kernel.current, request: '' } }), null)
  f.action('reset', author, { confirmed: true })
  assert.notEqual(observationScope('project-one', f.current()), scope)
  assert.equal(observationTarget(f.current(), author, reference), null)
})

test('cancellation and a stale session invalidate the whole checkpoint', async t => {
  const f = setup(t), reference = f.select(f.add('合成记录')), kernel = f.current()
  const target = observationTarget(kernel, author, reference)
  const controller = new AbortController()
  const work = observeRecord({ kernel, target, signal: controller.signal,
    query: async () => { controller.abort(); return { status: 'ok', rows: [{ _id: target.id }] } },
  })
  await assert.rejects(work, { name: 'AbortError' })
  f.action('reset', author, { confirmed: true })
  await assert.rejects(observeRecord({ kernel, target,
    query: (actor, id, input) => f.trial.action({ method: 'query', session: kernel.session, actor, id, input }),
  }), { code: 'STALE_BASE' })
})

test('an unrelated role query without _id does not poison other actors as unmeasured coverage', async t => {
  const f = setup(t), id = f.add('合成角色查询对照'), selected = f.select(id)
  const { current, ...kernel } = f.current()
  // Teacher-only summary query lacks _id; student-2 cannot call it and must remain not-returned.
  current.contract.queries.push({
    ...current.contract.queries[0],
    id: 'teacherSummary',
    roles: ['teacher'],
    fields: ['status'],
  })
  const evidence = await observeRecord({
    kernel: { ...kernel, current },
    target: observationTarget({ ...kernel, current }, author, { ...selected, rev: 3 }),
    query: (actor, rule, input) => f.query(actor, rule, input),
  })
  assert.deepEqual(evidence.byActor[author], { kind: 'readable' })
  assert.deepEqual(evidence.byActor[peer], { kind: 'not-returned' })
  assert.deepEqual(evidence.byActor[teacher], { kind: 'readable' })
  assert.deepEqual(evidence.byActor[outside], { kind: 'refused' })
})
