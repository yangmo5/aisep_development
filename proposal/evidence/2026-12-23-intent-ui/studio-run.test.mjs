import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { buildLaunchPlan, isolatedViteConfig, prepareDataRoot } from './studio-launch.mjs'
import { makeRunner, parseTasks } from './studio-run.mjs'

const tasks = parseTasks('| 代号 | 首轮原话 | 独立核对重点 |\r\n|---|---|---|\r\n| alpha |  原话 A  \\| B，保留标点。 | NEVER_SEND |')
const project = { id: 'p_20261223_000001', trialBackend: 'kernel' }
const card = { requestId: 'card-1', hash: 'hash-1', questions: [
  { id: 'x', text: 'Choose X', options: [{ text: 'the first suggestion' }] },
  { id: 'y', text: 'Choose Y', options: [{ text: 'another suggestion' }] },
] }
const rawId = '11111111-1111-4111-8111-111111111111'
const genId = '22222222-2222-4222-8222-222222222222'
const alignmentEvidence = {
  'expectation-input.json': { roles: ['member'] },
  'expectations.json': { scenarios: [{ id: 'independent' }] },
  'observations-1.json': [{ id: 'independent', passed: false }],
  'observations-2.json': [{ id: 'independent', passed: true }],
  'comparison-1.json': { aligned: false, disagreements: [{ step: 1, expected: { code: 'TARGET' }, actual: { code: 'GUARD' } }] },
  'comparison-rejected.json': { aligned: true, passedIds: ['independent'] },
  'comparison.json': { aligned: false, revisionError: 'INDEPENDENT_REGRESSION' },
}

function temp(t) {
  const directory = mkdtempSync(join(realpathSync.native(tmpdir()), 'aisep-studio-offline-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

test('keeps the second cell verbatim and never returns the independent checks', () => {
  assert.deepEqual([...tasks], [['alpha', '原话 A  | B，保留标点。']])
  assert.throws(() => parseTasks('| alpha | multiple | separators | here |'), /TASK_ROW_INVALID/)
  assert.throws(() => parseTasks('| alpha | a | check |\n| alpha | b | check |'), /TASK_ROW_INVALID/)
})

test('loads the deployed launcher modules and checks the current Studio sources without listening', async () => {
  const { loadStudioModules, studioFingerprints } = await import('./studio-launch.mjs')
  const { createServer, original, studioKernel, releaseService } = await loadStudioModules(buildLaunchPlan())
  assert.equal(typeof createServer, 'function')
  assert.equal(typeof studioKernel, 'function')
  assert.equal(typeof releaseService, 'function')
  assert.ok(original.plugins.some(p => p.name === 'local-studio'))
  const hashes = studioFingerprints()
  const { createHash } = await import('node:crypto')
  for (const filename of ['code/kernel/gen/prompts.mjs', 'code/kernel/gen/view-design.mjs',
    'code/kernel/gen/pipeline.mjs', 'code/studio-prototype/src/kernel-resume.mjs']) {
    const bytes = readFileSync(join(import.meta.dirname, '../../..', filename))
    assert.equal(hashes[filename], createHash('sha256').update(bytes).digest('hex'))
  }
})

test('resolves the real Vite configuration offline with strict isolated settings', async (t) => {
  const plan = buildLaunchPlan()
  const vite = await import(pathToFileURL(join(plan.cwd, 'node_modules/vite/dist/node/index.js')).href)
  const original = (await import(pathToFileURL(join(plan.cwd, 'vite.config.mjs')).href)).default
  const plugin = { name: 'isolated-test', configureServer() { assert.fail('Offline tests must never create a server') } }
  const resolved = await vite.resolveConfig(isolatedViteConfig(original, plan, plugin), 'serve')
  assert.equal(resolved.server.host, '127.0.0.1')
  assert.equal(resolved.server.port, 4385)
  assert.equal(resolved.server.strictPort, true)
  assert.equal(resolved.cacheDir.replaceAll('\\', '/'), plan.dataRoot + '/vite-cache')
  assert.ok(resolved.plugins.some(({name}) => name === 'isolated-test'))
  assert.ok(!resolved.plugins.some(({name}) => name === 'local-studio'))
  assert.deepEqual(plan.environment, {
    AISEP_STUDIO_DATA_DIR: 'E:/AISEP_New/tmp/intent-ui/studio',
    AISEP_STUDIO_TRIAL_BACKEND: 'kernel',
    AISEP_STUDIO_PORT: '4385',
  })
  assert.equal(plan.windowsHide, true)
  assert.equal(plan.detached, true)
  const { readStudioConfig } = await import('../../../code/studio-config.mjs')
  const { summary } = readStudioConfig({ root: temp(t), env: plan.environment })
  assert.equal(summary.dataRoot.replaceAll('\\', '/'), plan.dataRoot)
  assert.equal(summary.newTrialBackend, 'kernel')
})

test('rejects existing unlabelled stores and junctions', (t) => {
  const root = temp(t)
  const unowned = join(root, 'unowned')
  mkdirSync(join(unowned, 'projects'), { recursive: true })
  assert.throws(() => prepareDataRoot(unowned), /DATA_ROOT_UNOWNED/)
  const safe = join(root, 'fresh')
  prepareDataRoot(safe)
  prepareDataRoot(safe)
  const linked = join(root, 'linked')
  symlinkSync(unowned, linked, 'junction')
  assert.throws(() => prepareDataRoot(linked), /PATH_REDIRECTED/)
})

function fixture(t, { loseCreate = false, loseTurn = false, failTurn = false, pending = false } = {}) {
  const root = temp(t)
  const archiveRoot = join(root, 'studio')
  const dataRoot = join(root, 'data')
  const progressRoot = join(root, 'logs')
  const projectRoot = join(dataRoot, 'projects', project.id, 'kernel')
  const calls = []
  const turns = []
  let html = false
  let currentCard = card
  let created = false
  const api = async (path, { body } = {}) => {
    calls.push({ path, body })
    if (path === '/api/projects') {
      if (body) {
        created = true
        mkdirSync(projectRoot, { recursive: true })
        if (loseCreate) throw Error('connection lost')
        return { project }
      }
      return { projects: created ? [project] : [] }
    }
    if (path.includes('progress=')) return { running: pending, steps: [{ key: 'writing' }] }
    if (path.endsWith('workbench')) return {
      kernel: { session: 'private-session', current: html ? {
        number: 1, request: turns.at(-1).requestId, contract: { schema: 'rdl-k/1' }, labels: { title: 'demo' }, design: { title: 'demo' },
      } : undefined },
    }
    if (path.endsWith('conversation') && !body) return { turns }
    assert.ok(path.endsWith('conversation'))
    if (body.text) {
      const gen = join(projectRoot, genId)
      const meter = join(projectRoot, rawId)
      mkdirSync(join(meter, 'raw'), { recursive: true })
      mkdirSync(gen)
      writeFileSync(join(gen, 'product-draft.md'), 'opening draft')
      const raw = '文字内容\n'.repeat(3000)
      writeFileSync(join(meter, 'raw', '01.txt'), raw)
      writeFileSync(join(meter, 'raw', '02.txt'), 'Other request. Must never be archived.')
      writeFileSync(join(meter, 'usage.jsonl'), [
        { mode: 'live', level: body.requestId, event: 'call', stage: 'intake', tokens: failTurn ? null : 99, output: 'raw/01.txt', prompt: 'private prompt' },
        { mode: 'live', level: 'unrelated-request', event: 'call', output: 'raw/02.txt' },
      ].map(row => JSON.stringify(row)).join('\n') + '\n')
      if (failTurn) {
        writeFileSync(join(gen, 'contract-failure-1.json'), JSON.stringify({ failure: 'fixture error', previousOutput: 'omitted' }))
        throw Object.assign(Error('fixture error'), { code: 'KERNEL_ERROR', status: 409 })
      }
    } else {
      assert.equal(body.intakeRequestId, card.requestId)
      assert.equal(body.intakeHash, card.hash)
      html = true
      const gen = join(projectRoot, '33333333-3333-4333-8333-333333333333')
      mkdirSync(join(gen, 'ui'), { recursive: true })
      writeFileSync(join(gen, 'ui', 'index.html'), '<!doctype html><html>demo</html>')
      for (const [name, value] of Object.entries(alignmentEvidence)) writeFileSync(join(gen, name), JSON.stringify(value))
    }
    const turn = { requestId: body.requestId, text: body.text ?? '', status: body.text ? 'clarification' : 'prototype',
      payload: 'private payload', result: { intake: body.text ? currentCard : undefined, reasoning_content: 'private chain' } }
    turns.push(turn)
    if (loseTurn && body.text) throw Error('connection lost')
    return { turn }
  }
  const runner = makeRunner({ api, tasks, archiveRoot, dataRoot, progressRoot })
  const evidence = (name) => join(archiveRoot, 'alpha', name)
  return { runner, calls, evidence, projectRoot, setCard(value) { currentCard = value }, turns }
}

const posts = calls => calls.filter(call => call.body)
const json = filename => JSON.parse(readFileSync(filename, 'utf8'))

test('logs both IDs, sends the exact opening once, and archives only matching text/usage', async (t) => {
  const { runner, calls, evidence } = fixture(t)
  const result = await runner.newCase('alpha')
  await runner.newCase('alpha')
  assert.equal(result.projectId, project.id)
  assert.equal(result.card.requestId, card.requestId)
  const [create, opening] = posts(calls)
  assert.equal(posts(calls).length, 2)
  assert.ok(!JSON.stringify(posts(calls)).includes('NEVER_SEND'))
  assert.deepEqual(opening.body, { requestId: opening.body.requestId, text: tasks.get('alpha') })
  assert.equal(create.body.titleSource, 'opening')
  const folder = evidence('requests/' + opening.body.requestId)
  assert.equal(json(join(folder, 'turn.json')).text, tasks.get('alpha'))
  assert.ok(!JSON.stringify(json(join(folder, 'turn.json'))).includes('private'))
  assert.equal(readFileSync(join(folder, 'model', rawId, 'raw/01.txt'), 'utf8'), '文字内容\n'.repeat(3000))
  assert.throws(() => readFileSync(join(folder, 'model', rawId, 'raw/02.txt')), { code: 'ENOENT' })
  const usage = readFileSync(join(folder, 'model', rawId, 'usage.jsonl'), 'utf8')
  assert.ok(usage.includes('"tokens":99'))
  assert.ok(!usage.includes('private prompt'))
})

test('keeps the first failure and reconciles a lost response using GET only', async (t) => {
  const lost = fixture(t, { loseTurn: true })
  assert.equal((await lost.runner.newCase('alpha')).status, 'clarification')
  assert.equal((await lost.runner.newCase('alpha')).status, 'clarification')
  assert.equal(posts(lost.calls).length, 2)
  const failed = fixture(t, { failTurn: true })
  const result = await failed.runner.newCase('alpha')
  assert.equal(result.status, 'failed')
  await failed.runner.newCase('alpha')
  assert.equal(posts(failed.calls).length, 2)
  const folder = failed.evidence('requests/' + posts(failed.calls)[1].body.requestId)
  assert.equal(json(join(folder, 'result.json')).failure.code, 'KERNEL_ERROR')
  assert.deepEqual(json(join(folder, 'generation/contract-failure-1.json')), { failure: 'fixture error' })
})

test('does not repeat a lost creation or automatically claim an unidentified project', async (t) => {
  const { runner, calls } = fixture(t, { loseCreate: true })
  assert.equal((await runner.newCase('alpha')).status, 'creation-unconfirmed')
  assert.deepEqual((await runner.newCase('alpha')).candidateProjectIds, [project.id])
  assert.equal(posts(calls).length, 1)
})

test('requires explicit complete answers bound to the card and never repeats a submitted answer', async (t) => {
  const { runner, calls, evidence } = fixture(t)
  await runner.newCase('alpha')
  await assert.rejects(runner.answerCase('alpha', 'wrong-card', ['A', 'B']), /STALE_CARD/)
  await assert.rejects(runner.answerCase('alpha', card.requestId, ['A']), /ANSWER_COUNT/)
  await assert.rejects(runner.answerCase('alpha', card.requestId, ['A', 'B', 'C']), /ANSWER_COUNT/)
  await assert.rejects(runner.answerCase('alpha', card.requestId, ['first', 'B']), /EXPLICIT_ANSWER_REQUIRED/)
  assert.equal(posts(calls).length, 2)
  const result = await runner.answerCase('alpha', card.requestId, { y: 'B', x: ' A  ' })
  assert.equal(result.status, 'prototype')
  assert.deepEqual(result.requests[0].notes, [])
  await runner.answerCase('alpha', card.requestId, [' A  ', 'B'])
  assert.equal(posts(calls).length, 3)
  assert.deepEqual(posts(calls)[2].body.answers, [{ questionId: 'x', text: ' A  ' }, { questionId: 'y', text: 'B' }])
  const folder = evidence('requests/' + posts(calls)[2].body.requestId)
  assert.equal(readFileSync(join(evidence('requests/' + posts(calls)[1].body.requestId), 'generation/product-draft.md'), 'utf8'), 'opening draft')
  assert.equal(readFileSync(join(folder, 'generation/ui/index.html'), 'utf8'), '<!doctype html><html>demo</html>')
  assert.deepEqual(json(join(folder, 'snapshot/labels.json')), { title: 'demo' })
  assert.deepEqual(json(join(folder, 'snapshot/design.json')), { title: 'demo' })
})

test('archives both independent validation rounds and the rejected comparison without rewriting the evidence', async (t) => {
  const { runner, calls, evidence } = fixture(t)
  await runner.newCase('alpha')
  await runner.answerCase('alpha', card.requestId, ['A', 'B'])
  const generation = evidence('requests/' + posts(calls)[2].body.requestId + '/generation')
  for (const [name, value] of Object.entries(alignmentEvidence)) {
    assert.deepEqual(json(join(generation, name)), value, name)
  }
})

test('uses a single long-lived POST for slow local generation and preserves the exact UTF-8 body', async () => {
  const { localPost } = await import('./studio-run.mjs')
  const { EventEmitter } = await import('node:events')
  const { Readable } = await import('node:stream')
  let sends = 0
  const target = '/api/projects/p_20261223_000001/requirement-space/conversation'
  const body = { requestId: 'test', answers: [{ questionId: 'q0', text: ' 原文！ ' }] }
  const send = (url, settings, callback) => {
    assert.equal(url, 'http://127.0.0.1:4385' + target)
    assert.equal(settings.method, 'POST')
    assert.equal(settings.agent, false)
    assert.equal(settings.headers['content-type'], 'application/json')
    assert.ok(settings.signal instanceof AbortSignal)
    const outgoing = new EventEmitter()
    outgoing.end = data => {
      sends++
      assert.deepEqual(JSON.parse(data.toString()), body)
      const response = Readable.from([Buffer.from('{"error":"UI_INVALID"}')])
      callback(Object.assign(response, { statusCode: 409, headers: { 'content-type': 'application/json' } }))
    }
    return outgoing
  }
  const res = await localPost(target, body, send)
  assert.equal(res.status, 409)
  assert.deepEqual(await res.json(), { error: 'UI_INVALID' })
  await assert.rejects(localPost(target, body, (url, settings, callback) => {
    const outgoing = new EventEmitter()
    outgoing.end = () => { sends++; outgoing.emit('error', new Error('connection lost')) }
    return outgoing
  }), /connection lost/)
  assert.equal(sends, 2)
})
