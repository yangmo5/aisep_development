import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPreviewFiles } from '../../agent-v1/server/core/kernel-preview.mjs'
import { previewChange, startTrial, version } from '../../kernel/gen/change.mjs'
import { replay, testContract } from '../../kernel/runtime/replay.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'

const source = '提交报销并保存状态。本人看自己的报销，负责人只看待办。'
const scenarioActor = { id: 'member-1', roles: ['member'] }
const reviewActor = { id: 'manager-1', roles: ['manager'] }
const clock = '2026-12-23T09:00:00Z'

function expenseContract(limit, latest) {
  const sources = ['requirements']
  return {
    version: 'rdl-k/1', roles: ['member', 'manager'],
    sources: [{ id: 'requirements', text: source }], scenarios: [], gaps: [],
    entities: [
      { id: 'claim', fields: [
        { id: 'amount', type: 'integer', min: 1, required: true },
        { id: 'reason', type: 'text', required: true },
        { id: 'centre', type: 'ref(centre)' },
        { id: 'status', type: 'enum', values: ['approved', 'pending'], required: true },
      ] },
      { id: 'centre', fields: [{ id: 'title', type: 'text', required: true }] },
    ],
    commands: [{
      id: 'submitClaim', sources, roles: ['member'],
      input: [{ id: 'amount', type: 'integer', required: true }, { id: 'reason', type: 'text', required: true }],
      guard: ['gt', ['input', 'amount'], 0],
      effects: [{ op: 'insert', entity: 'claim', set: {
        amount: ['input', 'amount'], reason: ['input', 'reason'],
        status: ['if', ['lte', ['input', 'amount'], limit], 'approved', 'pending'],
      } }],
      modifies: ['claim.amount', 'claim.reason', 'claim.centre', 'claim.status'],
      ensures: [['eq', ['row', 'status'], ['if', ['lte', ['input', 'amount'], limit], 'approved', 'pending']]],
    }, {
      id: 'approveClaim', sources, roles: ['manager'], input: [{ id: 'id', type: 'ref(claim)', required: true }],
      target: { entity: 'claim', by: 'id' }, guard: ['eq', ['row', 'status'], 'pending'],
      effects: [{ op: 'update', entity: 'claim', set: { status: 'approved' } }],
      modifies: ['claim.status'], ensures: [['eq', ['row', 'status'], 'approved']],
    }],
    queries: [{ id: 'myClaims', sources, roles: ['member'], entity: 'claim',
      where: ['eq', ['row', '_createdBy'], ['actor.id']], fields: ['_id', 'amount', 'reason', 'status'] },
    { id: 'pendingReviews', sources, roles: ['manager'], entity: 'claim',
      where: ['eq', ['row', 'status'], 'pending'], fields: ['_id', 'amount', 'reason', 'status', ...(latest ? ['centre'] : [])] }],
    invariants: [{ id: 'positiveAmount', sources, check: ['not', ['exists', 'claim', ['lte', ['row', 'amount'], 0]]] }],
  }
}

const labels = {
  roles: { member: '同事', manager: '负责人' }, entities: { claim: '报销单', centre: '成本中心' },
  commands: { submitClaim: '提交报销', approveClaim: '审批报销' }, queries: { myClaims: '本人报销', pendingReviews: '负责人待办' },
  fields: { 'claim.amount': '金额', 'claim.reason': '事由', 'claim.status': '状态', 'claim.centre': '成本中心' },
  values: { 'claim.status.approved': '提交即通过', 'claim.status.pending': '进入负责人待办' },
  originals: { 'commands.submitClaim': 'Submit claim', 'commands.approveClaim': 'Approve claim',
    'entities.claim': 'Expense claim', 'entities.centre': 'Cost centre', 'fields.claim.status': 'Status',
    'values.claim.status.approved': 'Approved', 'values.claim.status.pending': 'Pending review' },
}

function expensePage(style) {
  return `<!doctype html><html><head><title>部门报销本</title><style>body{font:16px system-ui;margin:20px} h1{color:${style}}</style></head><body>
<h1>部门报销本</h1>
<section data-aisep-command="submitClaim"><label>金额 <input name="amount" type="number"></label>
<label>事由 <input name="reason"></label><button type="button">提交报销</button></section>
<section data-aisep-query="myClaims"><h2>本人报销</h2><ul></ul></section>
<!-- <section data-aisep-command="approveClaim"></section> -->
</body></html>`
}

function check(contract, observed) {
  const sources = [{ id: 'trial', text: `合成验收记录：一笔 300 元的新单预期为 ${observed}。` }]
  const scenarios = [{ id: 'boundary', sources: ['trial'], steps: [
    { actor: scenarioActor, command: 'submitClaim', input: { amount: 300, reason: '合成交通费' }, expect: { status: 'ok', id: 1 } },
    { actor: scenarioActor, query: 'myClaims', expect: { status: 'ok', rows: [
      { _id: 1, amount: 300, reason: '合成交通费', status: observed },
    ] } },
    { actor: reviewActor, command: 'submitClaim', input: { amount: 200, reason: '合成办公费' },
      expect: { status: 'denied', code: 'ROLE', ruleId: 'submitClaim' } },
  ] }]
  const report = replay(testContract(contract, { sources, scenarios }), undefined, { now: () => clock })
  return { sources, scenarios, aligned: report.passed, passedIds: report.scenarios.filter((item) => item.passed).map((item) => item.id),
    disagreements: report.scenarios.flatMap((item) => item.steps.flatMap((step, n) => step.passed ? [] : [{
      query: scenarios[0].steps[n].query, expected: step.expected, actual: step.actual,
    }])) }
}

export function seedRulesDirectory(directory) {
  const root = join(directory, 'kernel')
  mkdirSync(root, { recursive: true })
  const filename = join(root, 'working.sqlite')
  const original = expenseContract(200, false)
  const v1 = { contract: original, labels, extern: {}, html: expensePage('#3556cf') }
  const currentContract = expenseContract(200, true)
  const currentCheck = check(currentContract, 'pending')
  assert.equal(currentCheck.aligned, true)
  const v2 = { ...v1, html: expensePage('#24654b'), contract: currentContract, verification: currentCheck }
  const candidateContract = expenseContract(500, true)
  const candidateCheck = check(candidateContract, 'approved')
  assert.equal(candidateCheck.aligned, true)
  const candidate = { ...v2, contract: candidateContract, verification: candidateCheck }
  const actors = (spec) => Object.fromEntries(spec.contract.roles.flatMap((role) => [1, 2].map((n) => {
    const id = `${role}-${n}`
    return [id, { id, roles: [role] }]
  })))
  const externDir = () => directory
  {
    using kernel = openKernel(original, { filename, now: () => clock })
    assert.equal(kernel.command('submitClaim', scenarioActor, { amount: 300, reason: '采用前的合成待批单' }).status, 'ok')
  }
  startTrial(filename, v1)
  const adopt = (request, spec, presentationOnly = false) => previewChange({ filename,
    candidate: { ...spec, externDir: directory }, externDir: directory, presentationOnly, actors: actors(spec), now: clock,
  }).adopt(request)
  adopt('page-v1', { ...v1, html: expensePage('#24654b') }, true)
  adopt('business-v2', v2)
  const current = version(filename)
  const previews = createPreviewFiles(root, filename, actors, externDir)
  const preview = previews.open(current, { base: 2, requestId: 'threshold-preview', spec: candidate, preserveRows: true, now: clock })
  preview.change.close()
  const failed = check(currentContract, 'approved')
  assert.equal(failed.aligned, false)
  const turns = [
    { requestId: 'initial-v1', status: 'prototype', initial: true, text: source, result: {} },
    { requestId: 'page-v1', status: 'note', text: '只调整报销页的颜色。', result: { presentationOnly: true } },
    { requestId: 'business-v2', status: 'note', text: '待办需要带上成本中心字段。', result: { verification: currentCheck } },
    { requestId: 'failed-change', status: 'blocked', text: '把 300 元旧单立即改为已通过。', result: {
      unimplemented: { quotes: ['把 300 元旧单立即改为已通过。'] },
      verification: { ...failed, total: 1, passed: 0 },
    } },
    { requestId: 'threshold-preview', status: 'note', text: '从现在起 500 元以内的新单直接通过，旧单保留。', result: {} },
  ]
  writeFileSync(join(root, 'conversation.json'), JSON.stringify({ turns, preview: [preview.entry] }))
  return { current, candidate, filename }
}
