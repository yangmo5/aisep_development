import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import { diffRules } from '../../kernel/gen/change.mjs'
import { inspectKernel } from '../src/kernel-inspector.mjs'

const hooks = registerHooks({
  load(url, env, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, env)
    return { format: 'module', shortCircuit: true, source: transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      format: 'esm', loader: 'jsx',
    }).code }
  },
})
const { KernelInspector } = await import('../src/KernelInspector.jsx')
hooks.deregister()

const fixture = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const k6 = '../../../proposal/evidence/2026-12-21-K6/live-2/raw/'
const k9 = '../../../proposal/evidence/2026-12-21-K9/counterexample/'
const zh = (cn) => cn
const en = (_cn, english) => english
const markup = (data, t = zh) => renderToStaticMarkup(React.createElement(KernelInspector, { ...data, t, navigate() {} }))

function boardPreview() {
  const levels = fixture('../../kernel/ladder/board/levels.json')
  const { say } = fixture('../../kernel/ladder/board/L3.json')
  const [first, base, next] = ['04.txt', '06.txt', '08.txt'].map((file) => ({ contract: fixture(k6 + file), extern: {} }))
  const turns = [
    { requestId: 'history', text: levels[1].say, status: 'note', result: {} },
    { requestId: 'base', text: levels[2].say, status: 'note', result: {} },
    { requestId: 'preview', text: say, status: 'note', result: { preview: { steps: ['preview'] } } },
  ]
  return { kernel: {
    history: [{ ...first, number: 2, request: 'history', changes: [] }],
    current: { ...base, number: 3, request: 'base', changes: diffRules(first, base) },
    preview: { ...next, number: 4, request: 'preview', changes: diffRules(base, next) },
  }, turns }
}

test('K6 preview distinguishes newly posted, previously queued, and unchanged student posts', () => {
  const data = boardPreview()
  const view = inspectKernel(data, zh)
  assert.equal(view.version, 3)
  assert.equal(view.requestId, 'preview')
  const [teacher, queued, student] = view.impact
  assert.deepEqual(view.impact.map(({ kind, group, id }) => [kind, group, id]), [
    ['changed', 'commands', 'postMessage'], ['held', 'queries', 'messages'], ['held', 'commands', 'postMessage'],
  ])
  assert.equal(teacher.expectation.before, '学生查不到')
  assert.equal(teacher.expectation.after, '学生可见')
  assert.equal(queued.scope, '未通过')
  assert.equal(queued.subject, '老师已有的留言（未通过）')
  assert.equal(queued.after, '学生查不到')
  assert.equal(queued.expectation.cases[0].id, 'teacherPostsPending')
  assert.equal(student.expectation.before, '作者可见，另一名学生查不到，老师可见')
  assert.equal(student.expectation.after, student.expectation.before)
  const english = inspectKernel(data, en).impact
  assert.match(english[0].expectation.after, /Visible to student/)
  assert.match(english[1].subject, /Existing message from teacher \(approved · No\)/i)
  assert.match(english[2].expectation.after, /Visible to the author, Hidden from another student/)
  assert.doesNotMatch(JSON.stringify(view.impact), /老师通知|待审留言|临时停课/)
  assert.ok(view.impact.every((row) => !row.evidence))
  assert.match(markup(data, en), /Preview from V3.*Expected.*Unmeasured.*View DSL/s)
  data.kernel.preview.labels = { fields: { 'message.approved': '是否通过' } }
  assert.equal(inspectKernel(data, zh).impact[1].subject, '老师已有的留言（未通过）')
})

test('an existing record without a labelled state is described only as the record in its case', () => {
  const data = boardPreview()
  for (const version of [data.kernel.current, data.kernel.preview]) {
    version.contract.queries.find(({ id }) => id === 'messages').where = ['actor.hasRole', 'teacher']
  }
  const existing = (t) => inspectKernel(data, t).impact.find(({ key }) => key.startsWith('existing/'))
  assert.equal(existing(zh).subject, '场景中的既有记录')
  assert.equal(existing(en).subject, 'Existing record in this case')
  assert.equal(existing(zh).after, '学生查不到')
  assert.equal(existing(zh).evidence, undefined)
})

test('a submitted record reference is shown in its own round without copying record content or claiming readback', () => {
  const data = boardPreview()
  const turn = data.turns.at(-1)
  turn.reference = { entity: 'message', id: 8, quote: 'private record content', binding: 'private binding' }
  data.kernel.preview.verification = { aligned: true, passed: 42, total: 42 }
  data.kernel.preview.contract.scenarios[0].initial = { message: [{ _id: 8, text: 'unrelated fixture' }] }

  assert.equal(inspectKernel(data, zh).referencedRecordId, 8)
  assert.match(markup(data), /本轮引用 #8<\/strong><span>原型可按身份核对该记录/)
  assert.match(markup(data, en), /Referenced this round #8<\/strong><span>Check visibility by identity in the prototype/)
  assert.match(markup({ ...data, trialReadback: '本次试用 · #8' }), /本轮引用 #8.*原型可按身份核对该记录.*本次试用 · #8/s)
  assert.doesNotMatch(markup(data), /private record content|private binding/)
  assert.doesNotMatch(JSON.stringify(inspectKernel(data, zh).impact), /unrelated fixture/)
  assert.doesNotMatch(markup({ ...data, focus: { requestId: 'base' } }), /本轮引用 #8/)

  turn.reference = { ...turn.reference, id: null }
  assert.equal(inspectKernel(data, zh).referencedRecordId, undefined)
})

test('the new record preview keeps readers appearing only in the updated scenario', () => {
  const data = boardPreview()
  const { kernel } = data
  const scenario = kernel.preview.contract.scenarios.find(({ id }) => id === 'teacherPostsImmediate')
  const index = scenario.steps.findIndex(({ command }) => command === 'postMessage')
  const created = scenario.steps[index]
  const expect = { status: 'ok', rows: [{ _id: created.expect.id }] }
  scenario.steps.splice(index + 1, 0,
    { query: 'messages', actor: created.actor, expect },
    { query: 'messages', actor: { id: 'second-teacher', roles: ['teacher'] }, expect },
  )

  const teacher = inspectKernel(data, zh).impact[0]
  assert.equal(teacher.expectation.before, '作者可见，学生查不到')
  assert.equal(teacher.expectation.after, '作者可见，另一名老师可见，学生可见')
  assert.match(markup(data, en), /Visible to the author, Visible to another teacher, Visible to student.*Expected.*Unmeasured/s)
})

test('no pass count flows into an unlinked action, branch, role or earlier snapshot', () => {
  const data = boardPreview()
  const { kernel } = data
  kernel.current.verification = { aligned: true, passed: 1, total: 1,
    actions: [{ group: 'commands', id: 'postMessage', role: 'teacher', success: 1 }] }
  kernel.preview.verification = { aligned: true, passed: 1, total: 1, disagreements: [],
    actions: [{ group: 'commands', id: 'postMessage', role: 'student', denied: 1, unchanged: 1 }] }
  const [teacher, queued, student] = inspectKernel(data, zh).impact
  assert.equal(teacher.evidence, undefined)
  assert.equal(queued.evidence, undefined)
  assert.equal(student.evidence.denied, 1)
  assert.equal(student.evidence.success, undefined)
  assert.match(markup(data), /场景预期.*未测.*该身份与操作的独立记录.*拒绝 1 次/s)
  const history = inspectKernel({ ...data, requestId: 'history' }, en)
  assert.equal(history.journey.state, 'history')
  assert.doesNotMatch(JSON.stringify(history.impact), /teacherPostsImmediate|Preview from V3|现在排队/)
})

function archivedMismatch() {
  const contract = fixture(k9 + 'contract-before-alignment.json')
  const comparison = fixture(k9 + 'comparison-1.json')
  const plan = fixture(k9 + 'expectations.json')
  const { text } = fixture(k9 + 'request.json')
  const { passedIds, ...rest } = comparison
  const verification = { ...rest, passed: passedIds.length, total: plan.scenarios.length }
  return {
    kernel: { current: { number: 1, request: 'counterexample', contract, verification, changes: [],
      labels: { queries: { feed: '查看留言' }, originals: { 'queries.feed': 'Read messages' } } } },
    turns: [{ requestId: 'counterexample', text, status: 'prototype', initial: true, result: {} }],
  }
}

test('K9 independent observations surface a real mismatch before rules and keep fixture values out of the row', () => {
  const data = archivedMismatch()
  const { text } = data.turns[0]
  const html = markup(data)
  assert.match(html, /优先核对.*学生 · 查看留言.*预期 <b>1 条记录.*实测 <b>0 条记录.*其余 5 处分歧.*本版业务规则/s)
  assert.match(markup(data, en), /Needs attention.*student · Read messages.*Expected <b>1 row.*Observed <b>0 rows/s)
  const { issues } = inspectKernel(data, zh).journey.check
  assert.equal(issues[0].scenario, 'student_pending_visibility_then_approval')
  assert.equal(issues[0].step, 2)
  assert.equal(issues[0].quotes.at(-1), text)
  assert.equal(issues[0].authorRead, undefined)
  assert.doesNotMatch(JSON.stringify(issues), /pending note|"body"|"notice"/)
})

test('K9 author wording needs the same linked case, successful create, reader, record and request', () => {
  const data = archivedMismatch()
  const check = data.kernel.current.verification
  Object.assign(check, fixture(k9 + 'expectations.json'), { observations: fixture(k9 + 'observations-1.json') })
  const issue = (value = data) => inspectKernel(value, zh).journey.check.issues[0]
  assert.deepEqual(issue().authorRead, {
    title: '作者本人查不到刚创建的留言（待审核）', actor: 'stu-a', record: 1, step: 1,
  })
  assert.match(markup(data), /作者本人查不到刚创建的留言（待审核）.*预期 <b>1 条记录.*实测 <b>0 条记录.*stu-a.*第 1 步创建/s)
  assert.match(markup(data, en), /The author cannot see the message they just created \(pending\).*Expected <b>1 row.*Observed <b>0 rows/s)
  assert.doesNotMatch(JSON.stringify(issue()), /notice|"body"/)

  const breakEvidence = [
    (check) => { check.observations[0].steps[0].actual.id = 17 },
    (check) => { check.observations[0].steps[0].actual.status = 'denied' },
    (check) => { check.scenarios[0].steps[0].actor.id = 'stu-b' },
    (check) => { check.scenarios[0].sources = ['s3'] },
    (check) => { check.observations[0].steps[1].actual.rows = [{ _id: 1 }] },
  ]
  for (const change of breakEvidence) {
    const insufficient = structuredClone(data)
    change(insufficient.kernel.current.verification)
    assert.equal(issue(insufficient).authorRead, undefined)
    assert.equal(issue(insufficient).actual, '0 条记录')
  }
})

function renamedBoardRole() {
  const request = '只有班级成员能进。作者可以删除自己的留言。'
  const base = { number: 1, request: 'open', changes: [], labels: { roles: { user: '任何人' } },
    contract: { version: 'rdl-k/1', roles: ['user'], entities: [{ id: 'message', fields: [] }],
      commands: [], queries: [{ id: 'listMessages', roles: ['user'], entity: 'message', where: true, fields: ['_id'] }],
      sources: [], scenarios: [], invariants: [], gaps: [] } }
  const current = structuredClone(base)
  Object.assign(current, { number: 2, request: 'edit', verification: { aligned: true, total: 14, passed: 14 },
    labels: { roles: { user: '班级成员' }, commands: { remove: '删除自己的留言' }, queries: { listMessages: '查看留言' } } })
  current.contract.sources = [{ id: 'edit', text: request }]
  current.contract.queries[0].sources = ['edit']
  current.contract.commands = [{ id: 'remove', roles: ['user'], input: [], guard: true,
    effects: [{ op: 'delete', entity: 'message' }], modifies: ['message'], ensures: [], sources: ['edit'] }]
  current.changes = diffRules(base, current)
  return { kernel: { history: [base], current }, turns: [
    { requestId: 'open', status: 'prototype', text: '做一个留言板。', initial: true, result: {} },
    { requestId: 'edit', status: 'note', text: request, result: {} },
  ] }
}

test('a same-ID display rename leaves the identical unfiltered read explicit and the admission request unverified', () => {
  const data = renamedBoardRole()
  const [role, removal] = inspectKernel(data, zh).impact
  assert.deepEqual([role.kind, role.group, role.id, role.before, role.after],
    ['renamed', 'roles', 'user', '任何人', '班级成员'])
  assert.equal(role.access.scope, '仍可读取全部留言')
  assert.deepEqual(role.access.reads.map(({ group, id }) => [group, id]), [['queries', 'listMessages']])
  assert.equal(role.evidence, undefined)
  assert.deepEqual([removal.kind, removal.id], ['added', 'remove'])
  assert.match(markup(data), /本轮要求.*只有班级成员能进.*data-impact-kind="renamed".*任何人.*班级成员.*仍可读取全部留言.*准入未证实.*删除自己的留言/s)
  assert.match(markup(data, en), /Role display name.*任何人.*班级成员.*All records still readable.*Admission unverified/s)
  assert.ok(inspectKernel({ ...data, requestId: 'open' }, zh).impact.every(({ kind }) => kind === 'rule'))
})

test('a role display rename does not claim retention for a changed reader filter or an unlinked role', () => {
  const data = renamedBoardRole(), { current } = data.kernel
  current.contract.queries[0].where = ['eq', ['row', '_createdBy'], ['actor.id']]
  current.changes = diffRules(data.kernel.history[0], current)
  const [role, ...rest] = inspectKernel(data, en).impact
  assert.deepEqual(role.access, { scope: '', reads: [] })
  assert.ok(rest.some(({ kind, id }) => kind === 'changed' && id === 'listMessages'))
  current.contract.roles = ['member']
  for (const rule of [...current.contract.queries, ...current.contract.commands]) rule.roles = ['member']
  current.labels.roles = { member: '班级成员' }
  current.changes = diffRules(data.kernel.history[0], current)
  assert.ok(inspectKernel(data, zh).impact.every(({ kind }) => kind !== 'renamed'))
})

test('two actual questions retain their links while an identical submitted answer is shown once on the overview', () => {
  const data = renamedBoardRole()
  const [initial] = data.turns
  const reply = '任何人都能发，所有人立即可见。'
  data.turns.unshift({ requestId: 'intake', status: 'clarification', text: initial.text,
    result: { intake: { confirmedByRequestId: initial.requestId, questions: [
      { id: 'q0', text: '谁可以发布和查看？' }, { id: 'q1', text: '能修改或删除吗？' },
    ] } } })
  Object.assign(initial, { intakeRequestId: 'intake', answers: [
    { questionId: 'q0', text: reply }, { questionId: 'q1', text: reply },
  ] })
  const selected = { ...data, requestId: 'open', focus: { requestId: 'open' } }
  const { journey, origin } = inspectKernel(selected, zh)
  assert.deepEqual(journey.questions.map(({ sameAnswerAs }) => sameAnswerAs), [undefined, 1])
  assert.deepEqual(origin.answers.map(({ answer }) => answer), [reply, reply])
  const section = (t) => markup(selected, t).match(/<section class="ki-impact-questions"[^>]*>.*?<\/section>/s)?.[0]
  for (const t of [zh, en]) assert.equal(section(t).split(reply).length - 1, 1)
  assert.match(section(zh), /谁可以发布和查看.*能修改或删除吗.*同第 1 题实答/s)
  assert.match(section(en), /Same answer as question 1/)
  initial.answers[1].text = '只允许作者删除。'
  assert.match(section(zh), /能修改或删除吗.*只允许作者删除/s)
  assert.doesNotMatch(section(en), /Same answer as question 1/)
})

test('a case with no exact retained-scope citation supplies no existing-record row', () => {
  const data = boardPreview()
  const { contract } = data.kernel.preview
  const same = contract.scenarios.find(({ id }) => id === 'teacherPostsPending')
  same.sources = same.sources.filter((id) => id !== 'teacherDirect')
  data.kernel.preview.verification = { aligned: true, passed: 8, total: 8, disagreements: [] }
  assert.equal(inspectKernel(data, zh).impact.some(({ key }) => key.startsWith('existing/')), false)
  const html = markup(data)
  assert.match(html, /核对.*场景预期.*未测/s)
  assert.match(html, /检查记录.*<h3>独立检查<\/h3><b>8\/8<\/b>/s)
})

test('only current business snapshots supply the impact table during answers, UI edits and unfinished work', () => {
  const data = boardPreview()
  const { kernel, turns } = data
  kernel.current.appearances = ['style']
  delete kernel.preview
  turns.pop()
  turns.push({ requestId: 'style', text: '样式更简洁。', status: 'note', result: { presentationOnly: true } })
  const style = inspectKernel(data, en)
  assert.equal(style.livePage, true)
  assert.deepEqual(style.impact, [])
  assert.match(markup(data, en), /updated the UI and kept the business rules/)
  const reopened = markup({ ...data, focus: { requestId: 'base' } }, en)
  assert.match(reopened, /History · read only.*V3/s)

  turns.push({ requestId: 'answer', text: '旧留言还在吗？', status: 'answered', result: { message: '旧留言仍在。' } })
  assert.equal(inspectKernel(data, en).journey.state, 'answer')
  assert.doesNotMatch(markup(data, en), /data-impact-kind=/)

  turns.push({ requestId: 'blocked', text: '保持每一条旧留言。', status: 'blocked', result: {
    unimplemented: { quotes: ['保持每一条旧留言。'], unlocated: 1 },
  } })
  const blocked = markup(data, en)
  assert.match(blocked, /Needs attention.*still open.*保持每一条旧留言。/s)
  assert.doesNotMatch(blocked, /data-impact-kind=/)
})

test('independent observations take precedence over scenario expectations and trial readback links strictly by version, request and record', () => {
  const data = boardPreview()
  const { kernel, turns } = data
  turns.at(-1).reference = { entity: 'message', id: 8, quote: 'ref #8', binding: 'b8' }
  kernel.preview.verification = {
    aligned: true, passed: 2, total: 2, disagreements: [],
    actions: [{ group: 'commands', id: 'postMessage', role: 'teacher', success: 2 }],
  }
  const htmlWithEvidence = markup(data, en)
  // Teacher row has both expectation and independent observation -> shows Operation logged, NOT Expected/Unmeasured.
  const teacherRow = htmlWithEvidence.match(/<details class="ki-impact-row"[^>]*data-impact-kind="changed"[^>]*>.*?<\/details>/s)?.[0]
  assert.ok(teacherRow)
  assert.match(teacherRow, /Operation logged/)
  assert.doesNotMatch(teacherRow, /<span class="ki-impact-result"[^>]*><span>Expected/)

  const matchingObs = {
    actor: 'teacher-1',
    target: { entity: 'message', id: 8 },
    version: 4,
    requestId: 'preview',
    staleAfterWrite: true,
    baseline: { recordedAt: '2026-12-23T10:00:00Z', byActor: { 'teacher-1': { kind: 'readable' } } },
  }
  const linkedHtml = markup({ ...data, trialObservation: matchingObs }, zh)
  assert.match(linkedHtml, /本轮引用 #8.*核对后有新写入，建议再次核对/)
  assert.match(linkedHtml, /本版试用已核对记录 #8 · 核对后有新操作，建议再次核对/)

  const otherObs = { ...matchingObs, target: { entity: 'message', id: 10 }, staleAfterWrite: false }
  const mismatchHtml = markup({ ...data, trialObservation: otherObs }, zh)
  assert.match(mismatchHtml, /下方试读为 #10，非本轮引用/)

  // Historical round must never inherit live trialObservation.
  const histHtml = markup({ ...data, focus: { requestId: 'base' }, trialObservation: matchingObs }, zh)
  assert.doesNotMatch(histHtml, /本版试用已核对记录 #8/)
})
