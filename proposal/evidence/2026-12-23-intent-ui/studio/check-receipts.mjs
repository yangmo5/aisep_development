// Offline audit of the five openings. Reads only the sanitized evidence tree.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readJson } from '../studio-launch.mjs'
import { parseTasks } from '../studio-run.mjs'

const base = import.meta.dirname
const run = readJson(join(base, 'logs/studio-openings-210504.json'))
const tasks = parseTasks(readFileSync(join(base, '../studio-tasks.md'), 'utf8'))
const sha = value => createHash('sha256').update(value).digest('hex')
const lines = path => readFileSync(path, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
const sum = (rows, key) => rows.reduce((value, row) => value + (row[key] ?? 0), 0)
const normalized = value => value.replaceAll('\\', '/')
const choices = { shipment: [3, 2], practice: [1], lab: [1, 1], expense: [2, 1, 1] }
const events = []
const callsSeen = new Set()
const projects = []
const include = new Set(process.argv.slice(2))
for (const key of include) assert.ok(run.cases.some(row => row.id === key))
for (const { id, projectId, requestId, textSha256 } of run.cases) {
  if (include.size && !include.has(id)) continue
  const dir = join(base, id)
  const receipt = readJson(join(dir, 'receipt.json'))
  assert.equal(receipt.projectId, projectId)
  const log = lines(join(base, 'logs/studio-progress-' + id + '.jsonl'))
  const sent = log.filter(e => e.event === 'sending')
  assert.equal(sent.filter(e => e.kind === 'create').length, 1)
  assert.equal(sent.filter(e => e.kind === 'opening').length, 1)
  assert.equal(sent.filter(e => e.kind === 'answer').length, choices[id] ? 1 : 0)
  assert.equal(receipt.requests.length + 1, sent.length)
  assert.equal(readdirSync(join(dir, 'requests')).length, receipt.requests.length)
  const rows = []
  for (const record of receipt.requests) {
    const target = join(dir, 'requests', record.requestId)
    const load = file => readJson(join(target, file))
    const intent = load('intent.json'), result = load('result.json'), turn = load('turn.json')
    assert.ok(result && record.status !== 'running')
    assert.equal(intent.projectId, projectId)
    assert.equal(intent.studio.id, run.id)
    assert.equal(intent.kind, record.kind)
    assert.equal(sent.filter(e => e.requestId === record.requestId && e.kind === record.kind).length, 1)
    assert.equal(intent.body.requestId, record.requestId)
    if (intent.kind === 'opening') {
      assert.equal(record.requestId, requestId)
      assert.deepEqual(intent.body, { requestId, text: tasks.get(id) })
      assert.equal(sha(intent.body.text), textSha256)
      if (turn) assert.equal(turn.text, tasks.get(id))
    } else {
      const prior = readJson(join(dir, 'pending-get.json'))
      assert.equal(prior.requestId, requestId)
      assert.equal(prior.status, 'clarification')
      assert.equal(prior.http, 200)
      assert.equal(prior.questions.length, choices[id].length)
      for (const { filename, sha256 } of prior.captures) assert.equal(sha(readFileSync(join(dir, filename))), sha256)
      const answers = prior.questions.map((q, index) => ({ questionId: q.id, text: q.options[choices[id][index] - 1].text }))
      assert.deepEqual(intent.body, { requestId: record.requestId, intent: 'confirm-intake', intakeRequestId: requestId, intakeHash: prior.hash, answers })
      if (turn) assert.deepEqual(turn.answers, answers)
    }
    const calls = []
    for (const session of readdirSync(join(target, 'model'))) {
      const model = join(target, 'model', session)
      for (const call of lines(join(model, 'usage.jsonl')).filter(row => row.event === 'call')) {
        const key = `${projectId}/${session}/${call.call}`
        assert.ok(!callsSeen.has(key))
        callsSeen.add(key)
        assert.equal(call.level, record.requestId)
        assert.equal(call.mode, 'live')
        assert.equal(call.model, 'deepseek-flash')
        if (call.output) assert.ok(existsSync(join(model, call.output)))
        calls.push(call)
      }
    }
    const tokens = sum(calls, 'tokens'), retries = sum(calls, 'retry')
    assert.equal(record.meter.calls, calls.length)
    assert.equal(record.meter.knownTokens ?? 0, tokens)
    if (turn) {
      assert.equal(turn.requestId, record.requestId)
      assert.equal(turn.status, record.status)
      assert.equal(turn.result.trialWork.knownTokens, tokens)
      assert.equal(turn.result.trialWork.calls, calls.length)
      assert.equal(turn.result.trialWork.retries, retries)
    }
    const start = Date.parse(intent.at), end = Math.max(Date.parse(result.at), Date.parse(turn?.finishedAt ?? result.at))
    events.push([start, 1], [end, -1])
    const evidence = readdirSync(target, { recursive: true }).map(normalized)
    const failures = evidence.filter(path => /failure.*\.json$/.test(path)).map(path => ({ path, detail: load(path) }))
    const display = load('generation/ui-check.json')?.display?.viewports?.map(v => ({ width: v.width, height: v.height, issues: v.issues?.length }))
    const verify = load('snapshot/verification.json')
    const files = ['generation/contract.json','snapshot/contract.json','snapshot/labels.json','snapshot/design.json','generation/ui/index.html','generation/ui-check.json']
    rows.push({ kind: record.kind, requestId: record.requestId, status: record.status, clientState: result.state,
      clientFailure: result.failure, calls: calls.length, retries, tokens, unknownCalls: record.meter.unknownCalls,
      promptTokens: sum(calls, 'promptTokens'), completionTokens: sum(calls, 'completionTokens'),
      rawFiles: calls.filter(c => c.output).length, elapsedMs: end - start, at: intent.at, finishedAt: turn?.finishedAt,
      files: files.filter(file => evidence.includes(file)), failures, notes: record.notes, display,
      checks: verify && { passed: verify.passed, total: verify.total, aligned: verify.aligned } })
  }
  projects.push({ id, projectId, status: receipt.status, version: receipt.currentVersion, choices: choices[id],
    calls: sum(rows, 'calls'), retries: sum(rows, 'retries'), knownTokens: sum(rows, 'tokens'), unknownCalls: sum(rows, 'unknownCalls'), rows })
}
let concurrent = 0, peak = 0
for (const [, delta] of events.sort((a,b) => a[0] - b[0] || a[1] - b[1])) peak = Math.max(peak, concurrent += delta)
assert.ok(peak <= 2 && concurrent === 0)
const all = projects.flatMap(project => project.rows)
const stats = rows => ({ requests: rows.length, calls: sum(rows,'calls'), internalRetries: sum(rows,'retries'),
  knownTokens: sum(rows,'tokens'), unknownCalls: sum(rows,'unknownCalls'), rawFiles: sum(rows,'rawFiles'),
  promptTokens: sum(rows,'promptTokens'), completionTokens: sum(rows,'completionTokens') })
console.log(JSON.stringify({ studioPid: run.pid, instance: run.id, peak, openings: stats(all.filter(r => r.kind === 'opening')),
  simulatedAnswers: stats(all.filter(r => r.kind === 'answer')), total: stats(all), projects }, null, 2))
