import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { generateCandidate, generateUi } from '../../../../code/kernel/gen/pipeline.mjs'

const repo = resolve(import.meta.dirname, '../../../..')
const scratch = join(repo, 'tmp', 'board-cycle-transfer')
const input = resolve(process.argv[2] ?? join(repo, 'tmp', 'board-cycle-live', 'run-20261223-222804', 'studio',
  'projects', 'p_20261223_b7f6c5', 'kernel', '9d1a91df-e29e-430f-9af5-59ec48e618c6'))
const read = async name => JSON.parse(await readFile(join(input, name), 'utf8'))
const { text, decisions, answer, replies } = await read('request.json')
await mkdir(scratch, { recursive: true })
const run = await mkdtemp(join(scratch, 'live-l0-'))
const report = { input, run, realModelCalls:0, authoredReplies:[] }

function completeArchivedAssertions(raw) {
  const value = JSON.parse(raw)
  const cases = value.contract.scenarios.filter(scenario =>
    ['firstPostFromEmpty', 'everyoneSeesNewPost'].includes(scenario.id))
  assert.equal(cases.length, 2)
  for (const { steps:[write, read] } of cases) {
    assert.deepEqual(write.expect, { status:'ok' })
    const id = read.expect.rows.find(row => row.body === write.input.body && row.author === write.actor.id)?._id
    assert.ok(Number.isSafeInteger(id), 'The archive itself must predict the ID in the next read')
    write.expect.id = id
  }
  return JSON.stringify(value)
}

for (const attempt of [1, 2]) {
  const artifact = `contract-failure-${attempt}.json`
  const { previousOutput, failure } = await read(artifact)
  const row = { artifact, recordedFailure:failure, calls:[] }
  report.authoredReplies.push(row)
  const dir = join(run, String(attempt))
  await mkdir(dir)
  const ask = async (stage, _instruction, data, retry) => {
    row.calls.push(stage)
    assert.equal(stage, 'contract')
    if (row.calls.length === 1) return previousOutput
    assert.equal(retry, 1)
    assert.equal(row.calls.length, 2)
    row.replayFailure = data.failure
    assert.deepEqual(data.failure.expected, { status:'ok' })
    assert.deepEqual(data.failure.actual, { status:'ok', id:1 })
    row.correction = 'Synthetic comparison filling two write IDs from the following archived read assertions'
    return completeArchivedAssertions(previousOutput)
  }
  try {
    const candidate = await generateCandidate({ ask, text, resume:{ decisions, answer, replies }, dir,
      conversation:true, orchestration:{} })
    row.accepted = { tasks:candidate.route.plan.tasks, contractSelfTestPassed:candidate.report.passed }
    row.view = { hasEventAttribute:/\son[a-z]+\s*=/iu.test(candidate.route.view.html),
      hasScript:/<script\b/iu.test(candidate.route.view.html) }
    try {
      await generateUi({ ask, ...candidate, dir, authoredHtml:candidate.route.view.html })
      row.view.status = 'accepted'
    } catch (error) {
      row.view.status = 'failed'
      row.view.failure = error.failure ?? { code:error.code, detail:error.toString() }
    }
  } catch (error) {
    row.failure = error.failure ?? { code:error.code, detail:error.toString() }
  }
}

const path = join(run, 'report.json')
await writeFile(path, JSON.stringify(report, null, 2) + '\n')
console.log(path)
for (const row of report.authoredReplies) {
  assert.deepEqual(row.calls, ['contract', 'contract'])
  assert.equal(row.accepted?.contractSelfTestPassed, true, JSON.stringify(row))
  assert.equal(row.view.status, 'failed', JSON.stringify(row))
  assert.equal(row.view.hasScript, false)
  assert.match(row.view.failure.reason, /Expected at least one query during initialization/u)
}
