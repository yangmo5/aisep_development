import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { exampleExpectations } from '../../kernel/test/expectation-simulation.mjs'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { studioKernel } from '../local/kernel-service.mjs'
import { answerBody, assignOpeningDraft, blockedChange, kernelProject, mergeProjects } from '../src/kernel-client.mjs'

test('new browser projects are explicitly Kernel projects and remote records replace the blank placeholder', () => {
  const blank = { ...kernelProject(), welcome: true }
  const sample = {
    id: 'sample',
    kind: 'board',
    title: 'Sample',
    turns: [],
    versions: [],
    drafts: {},
  }
  const state = { projects: [blank, sample], current: blank.id, en: false }
  const next = mergeProjects(state, [
    { id: 'p_20261222_abcdef', title: 'Reading list', trialBackend: 'kernel' },
  ])
  assert.equal(next.current, 'p_20261222_abcdef')
  assert.equal(
    next.projects.some((p) => p.welcome),
    false,
  )
  assert.equal(next.projects.find((p) => p.remoteId === 'p_20261222_abcdef').backend, 'kernel')
  assert.equal(next.projects.find((p) => p.id === 'sample').kind, 'board')
})

test('a project link selects the exact Kernel remoteId and preserves the local working project', () => {
  const targetId = 'p_20261223_target'
  const updatedAt = '2026-12-23T01:23:45.000Z'
  const local = {
    ...kernelProject(),
    id: 'local-target',
    remoteId: targetId,
    title: 'Same title before sync',
    updatedAt: '2026-12-22T01:23:45.000Z',
    actor: 'b',
    drafts: { start: { text: '未发送原话' }, b: { text: '保留答复草稿' } },
    turns: [{ requestId: 'answer-1', text: '已保留的答复' }],
    preview: { id: 'preview-1', text: '保留模式' },
    inFlight: { requestId: 'pending-1' },
    versions: [{ rate: 15 }],
  }
  const state = {
    projects: [local, { ...kernelProject(), id: 'other-local', remoteId: 'p_20261223_other' }],
    current: 'other-local',
    en: false,
  }
  const next = mergeProjects(
    state,
    [
      { id: targetId, title: 'Same title', trialBackend: 'kernel', updatedAt },
      { id: 'p_20261223_other', title: 'Same title', trialBackend: 'kernel', updatedAt },
    ],
    { projectId: targetId },
  )
  const selected = next.projects.find((p) => p.remoteId === targetId)

  assert.equal(next.current, 'local-target')
  assert.equal(selected.title, 'Same title')
  assert.equal(selected.updatedAt, updatedAt)
  assert.equal(next.projects.filter((project) => project.title === 'Same title').length, 2)
  assert.equal(selected.actor, 'b')
  assert.deepEqual(selected.drafts, local.drafts)
  assert.deepEqual(selected.turns, local.turns)
  assert.deepEqual(selected.preview, local.preview)
  assert.deepEqual(selected.inFlight, local.inFlight)
  assert.deepEqual(selected.versions, local.versions)
})

test('an unknown project link disables welcome auto-selection and leaves the current project alone', () => {
  const blank = { ...kernelProject(), id: 'welcome', welcome: true }
  const sample = { id: 'sample', kind: 'board', title: 'Same title', turns: [], versions: [], drafts: {} }
  const state = { projects: [blank, sample], current: blank.id, en: false }
  const next = mergeProjects(
    state,
    [{ id: 'p_20261223_known', title: 'Same title', trialBackend: 'kernel' }],
    { projectId: 'p_20261223_missing' },
  )

  assert.equal(next.current, blank.id)
  assert.equal(next.projects.find((p) => p.remoteId === 'p_20261223_known').title, 'Same title')
  assert.equal(next.projects.some((p) => p.id === blank.id && p.welcome), false)
})

test('an absent project link keeps the existing welcome auto-selection rule', () => {
  const blank = { ...kernelProject(), id: 'welcome', welcome: true }
  const state = { projects: [blank], current: blank.id, en: false }
  const next = mergeProjects(
    state,
    [{ id: 'p_20261223_known', title: 'Known', trialBackend: 'kernel' }],
    { projectId: undefined },
  )

  assert.equal(next.current, 'p_20261223_known')
})

test('clarification answers retain the real card hash and feedback protocol', () => {
  const intake = { requestId: 'r1', hash: 'h1', questions: [{ id: 'q0' }, { id: 'q1' }] }
  assert.deepEqual(answerBody(intake, { q0: 'only me', q1: 'offline' }), {
    intent: 'confirm-intake',
    intakeRequestId: 'r1',
    intakeHash: 'h1',
    answers: [
      { questionId: 'q0', text: 'only me' },
      { questionId: 'q1', text: 'offline' },
    ],
  })
  const feedback = { requestId: 'r2', questionnaireHash: 'h2', questions: [{ id: 'q0' }] }
  assert.equal(answerBody(feedback, { q0: 'keep it' }).questionnaireHash, 'h2')
  assert.equal(answerBody(feedback, { q0: 'keep it' }).intent, 'confirm-feedback')
})

test('an unresolved blocked turn prevents generation until a later adopted request owns it', () => {
  const kernel = { current: { request: 'r1', appearances: ['r3'] } }
  const pending = [
    { requestId: 'r1' },
    { requestId: 'r2', status: 'blocked' },
    { requestId: 'r3', status: 'appearance' },
  ]
  assert.equal(
    blockedChange(kernel, pending),
    true,
    'an appearance change cannot satisfy a business request',
  )
  assert.equal(
    blockedChange(kernel, [{ requestId: 'r0', status: 'blocked' }, { requestId: 'r1' }]),
    false,
  )
  assert.equal(
    blockedChange(kernel, [{ requestId: 'r1' }, { requestId: 'r2', status: 'blocked' }]),
    true,
  )
})

test('the first trial identity receives the message drafted while the opening was generating', () => {
  const project = { drafts: { start: { text: '另外，确认一下可见范围' }, 'member-1': { text: '前一条草稿' }, 'member-2': { text: '独立草稿' } } }
  const next = assignOpeningDraft(project, 'member-1')
  assert.deepEqual(next.drafts, {
    start: {}, 'member-1': { text: '前一条草稿\n\n另外，确认一下可见范围' }, 'member-2': { text: '独立草稿' },
  })
  assert.equal(assignOpeningDraft(next, 'member-1'), next)
})

async function listen(t, modelClient = null) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aisep-kernel-service-'))
  const service = studioKernel({ dataRoot, modelClient })
  const server = createServer((req, res) =>
    service.handler(req, res, () => {
      res.writeHead(404)
      res.end()
    }),
  )
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(async () => {
    await service.close()
    await new Promise((resolve) => server.close(resolve))
    await rm(dataRoot, { recursive: true, force: true })
  })
  const base = `http://127.0.0.1:${server.address().port}`
  return { base, dataRoot }
}
test('the prototype service creates and lists real Kernel projects through the same Studio API', async (t) => {
  const { base } = await listen(t)
  let response = await fetch(`${base}/api/projects`)
  assert.equal(response.status, 200)
  assert.deepEqual((await response.json()).projects, [])
  response = await fetch(`${base}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Reading list', titleSource: 'opening' }),
  })
  assert.equal(response.status, 200)
  const created = (await response.json()).project
  assert.equal(created.trialBackend, 'kernel')
  response = await fetch(`${base}/api/projects`)
  assert.deepEqual(
    (await response.json()).projects.map((p) => p.id),
    [created.id],
  )
  response = await fetch(`${base}/api/projects/${created.id}/requirement-space/workbench`)
  assert.equal(response.status, 200)
  const workbench = await response.json()
  assert.equal(workbench.kernel.current, undefined)
  assert.equal(workbench.workingDraft, null)
})

test('real Studio HTTP routes preserve trial data across previews and require explicit export', async (t) => {
  const spec = (n) =>
    JSON.parse(
      readFileSync(new URL(`../../kernel/test/fixtures/board/L${n}.json`, import.meta.url)),
    )
  const sample = `<html><head><title>留言</title></head><body><section data-aisep-command="post"><input name="body"><button id="post">写留言</button></section><ul></ul><script>
  document.querySelector('#post').onclick=()=>aisep.command('post',{body:document.querySelector('input').value});
  async function render(){const {rows}=await aisep.query('feed');document.querySelector('ul').replaceChildren(...rows.map(r=>{
    const li=document.createElement('li');li.dataset.aisepEntity='message';li.dataset.aisepId=r._id;li.textContent=r.body;return li
  }))}
  aisep.onChange(render);render();</script></body></html>`
  const outputs = [spec(0), sample, spec(1), sample]
  let calls = 0
  const { base, dataRoot } = await listen(t, {
    async chat(turns) {
      calls++
      const input = JSON.parse(turns.at(-1).content)
      const next = input.sources ? exampleExpectations(input) : outputs.shift()
      return {
        content: typeof next === 'string' ? next : JSON.stringify(next),
        usage: { total_tokens: 15 },
      }
    },
  })
  async function request(path, body, status = 200) {
    const res = await fetch(
      base + path,
      body
        ? {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: base },
            body: JSON.stringify(body),
          }
        : {},
    )
    const data = await res.json()
    assert.equal(res.status, status, data.error)
    return data
  }
  const { project } = await request('/api/projects', { title: 'Trial' })
  const path = `/api/projects/${project.id}/requirement-space`
  const submit = (n) =>
    request(path + '/conversation', { requestId: 'step.' + n, text: spec(n).sources.at(-1).text })
  const load = async () => (await request(path + '/workbench')).kernel
  const run = (state, method, extra = {}, expected) =>
    request(path + '/kernel', { session: state.session, method, ...extra }, expected)
  await submit(0)
  const original = await load()
  const frame = await fetch(base + path + '/kernel-frame?session=' + original.session)
  assert.equal(frame.status, 200)
  assert.ok(frame.headers.has('content-security-policy'))
  assert.match(await frame.text(), /写留言/)
  const count = calls
  assert.equal(
    (
      await run(original, 'command', {
        actor: 'guest-1',
        id: 'post',
        input: { body: '仅在试用库' },
      })
    ).status,
    'ok',
  )
  const read = (state, actor) => run(state, 'query', { actor, id: 'feed' })
  assert.equal((await read(original, 'guest-2')).rows[0].body, '仅在试用库')
  assert.equal(calls, count)
  await submit(1)
  const draft = await load()
  assert.equal(draft.preview.request, 'step.1')
  assert.equal((await read(draft, 'student-1')).rows.length, 1)
  const after = calls
  const { kernel: restored } = await run(draft, 'discard')
  assert.equal(restored.current.number, 1)
  const { kernel: again } = await run(restored, 'preview')
  const { kernel: adopted } = await run(again, 'adopt')
  assert.equal(adopted.current.number, 2)
  assert.equal((await read(adopted, 'student-1')).rows[0].body, '仅在试用库')
  const denied = await run(adopted, 'export', { number: 2, hash: adopted.working.hash }, 409)
  assert.equal(denied.error, 'EXPORT_CONFIRMATION')
  assert.equal(existsSync(join(dataRoot, 'projects', project.id, 'exports')), false)
  // A synthetic confirmation stays within this disposable fixture project.
  const delivery = await run(adopted, 'export', {
    number: 2,
    hash: adopted.working.hash,
    confirmed: true,
  })
  assert.equal(delivery.hash, adopted.working.hash)
  assert.deepEqual(
    JSON.parse(readFileSync(join(delivery.directory, 'contract.json'), 'utf8')),
    spec(1),
  )
  assert.equal(existsSync(join(delivery.directory, 'data')), false)
  const report = JSON.parse(
    execFileSync(process.execPath, ['tests/acceptance.mjs'], {
      cwd: delivery.directory,
      encoding: 'utf8',
    }),
  )
  assert.equal(report.passed, true)
  assert.equal(calls, after)
})
