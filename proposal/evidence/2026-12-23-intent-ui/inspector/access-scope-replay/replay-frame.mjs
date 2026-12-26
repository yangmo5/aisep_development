import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createKernelTrial } from '../../../../../code/agent-v1/server/core/kernel-trial.mjs'
import { startTrial, version } from '../../../../../code/kernel/gen/change.mjs'
import { verifyExpectations, verificationSummary } from '../../../../../code/kernel/gen/expectation.mjs'
import { materialize } from '../../../../../code/kernel/gen/pipeline.mjs'
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs'

const repo = fileURLToPath(new URL('../../../../../', import.meta.url))
const ev = join(repo, 'proposal/evidence/2026-12-23-intent-ui')
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const report = json(join(ev, 'expectation-access/report.json'))
const archive = join(ev, 'studio/frame/requests/ad77edf9-acdc-4a92-b61b-ed6b609f24ed')
const raw = join(archive, 'model/808accbd-2f7f-4327-a7ea-d879040792e7/raw')
const before = json(join(raw, '03.txt'))
const revised = json(join(raw, '06.txt'))
const text = report.archivedFrame.source
assert.deepEqual(before.contract, json(join(archive, 'generation/contract-before-alignment.json')))
assert.deepEqual(revised.contract, json(join(archive, 'snapshot/contract.json')))

const scratchBase = join(repo, 'tmp')
mkdirSync(scratchBase, { recursive: true })
const scratch = mkdtempSync(join(scratchBase, 'frame-access-replay-'))
try {
  const checks = join(scratch, 'checks')
  const externDir = materialize(checks, before.contract, before.extern)
  const revisedExtern = materialize(join(scratch, 'proposed'), revised.contract, revised.extern)
  const result = await verifyExpectations({
    dir: checks,
    candidate: { contract: before.contract, externDir },
    sources: [{ text }],
    ask: async (stage, _prompt, _input, retry) => {
      assert.equal(stage, 'expectation')
      assert.equal(retry, 0)
      return readFileSync(join(raw, '04.txt'), 'utf8')
    },
    revise: async ({ code }) => {
      assert.equal(code, 'EXPECTATION_MISMATCH')
      return { contract: revised.contract, externDir: revisedExtern }
    },
  })
  const { verification } = result
  assert.deepEqual(result.contract, before.contract)
  const expected = verificationSummary(verification)
  assert.equal(expected.revisionError, 'ACCESS_SCOPE_UNPROVEN')
  assert.equal(expected.passed, 2)
  assert.equal(expected.total, 3)
  assert.deepEqual(expected.accessScope.disagreement.actual.rows, [])
  assert.equal(json(join(checks, 'comparison-rejected.json')).passedIds.length, 3)

  // Prove that storing and reading the working version preserves the complete summary.
  // This directory contains only replay data. No Studio HTTP route or trial action runs.
  const project = join(scratch, 'project')
  const file = join(project, 'kernel', 'working.sqlite')
  mkdirSync(dirname(file), { recursive: true })
  openKernel(result.contract, { filename: file, externDir }).close()
  startTrial(file, { ...before, contract: result.contract, verification })
  assert.deepEqual(version(file).verification.accessScope, expected.accessScope)
  const trial = createKernelTrial(project, { modelClient: null })
  const { current } = trial.view().kernel
  trial.close()
  assert.deepEqual(current.verification, expected)
  const archivedVerification = json(join(archive, 'snapshot/verification.json'))
  assert.equal(archivedVerification.passed, 3)
  assert.equal(archivedVerification.total, 3)
  const fixture = { text, current, archivedVerification, archivedWhere: report.archivedFrame.historicalAlignedWhere }
  if (process.argv.includes('--emit')) console.log(JSON.stringify(fixture, null, 2))
  else {
    const target = join(repo, 'code/studio-prototype/tests/fixtures/frame-access-scope.json')
    assert.deepEqual(JSON.parse(JSON.stringify(fixture)), json(target))
    console.log(JSON.stringify({ passed: expected.passed, total: expected.total, accessScope: expected.accessScope,
      archived: '3/3', persisted: true, workbenchProjection: true, modelCalls: 0, listeners: 0 }, null, 2))
  }
} finally {
  assert.equal(dirname(scratch), scratchBase)
  rmSync(scratch, { recursive: true, force: true })
}
