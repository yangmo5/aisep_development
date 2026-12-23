import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import { inspectKernel } from '../src/kernel-inspector.mjs'
import { evidenceFile } from './studio-evidence.mjs'

const hooks = registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.css'))
      return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, ctx)
    const source = transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      loader: 'jsx',
      format: 'esm',
    }).code
    return { format: 'module', source, shortCircuit: true }
  },
})
const { KernelInspector } = await import('../src/KernelInspector.jsx')
const { KernelConversation } = await import('../src/KernelConversation.jsx')
const { RequestEvidence } = await import('../src/RequestEvidence.jsx')
hooks.deregister()
const zh = (cn, en) => cn,
  en = (cn, english) => english
const render = (data, t = zh) =>
  renderToStaticMarkup(React.createElement(KernelInspector, { ...data, t }))
const renderEvidence = (props, t = zh) =>
  renderToStaticMarkup(React.createElement(RequestEvidence, { ...props, t }))
const renderConversation = ({ flight, ...model }, t = zh) =>
  renderToStaticMarkup(
    React.createElement(KernelConversation, {
      p: { drafts: {}, inFlight: flight },
      model,
      t,
      en: t(false, true),
    }),
  )
function example() {
  const contract = {
    version: 'rdl-k/1',
    roles: ['writer', 'reader'],
    entities: [{ id: 'entry', fields: [{ id: 'title', type: 'text', required: true }] }],
    sources: [
      { id: 'brief', text: '提交时写上标题。' },
      { id: 'read', text: '只读自己的记录。' },
    ],
    commands: [
      {
        id: 'add',
        roles: ['writer'],
        input: [{ id: 'title', type: 'text', required: true }],
        guard: true,
        effects: [{ op: 'insert', entity: 'entry', set: { title: ['input', 'title'] } }],
        modifies: ['entry.title'],
        ensures: [],
        sources: ['brief'],
      },
    ],
    queries: [
      {
        id: 'list',
        entity: 'entry',
        roles: ['writer', 'reader'],
        fields: ['_id', 'title'],
        input: [],
        where: ['eq', ['row', '_createdBy'], ['actor.id']],
        sources: ['read'],
      },
    ],
    invariants: [],
    scenarios: [{ id: 'own', steps: [] }],
    gaps: [],
  }
  const labels = {
    roles: { writer: '撰写人', reader: '阅读者' },
    commands: { add: '登记' },
    queries: { list: '查记录' },
    entities: { entry: '记录' },
  }
  const current = {
    number: 3,
    request: 'req2',
    contract,
    labels,
    changes: [],
    verification: {
      aligned: true,
      passed: 2,
      total: 2,
      disagreements: [],
      actions: [{ group: 'queries', role: 'reader', id: 'list', empty: 2, visible: 1, denied: 0 }],
    },
  }
  const actors = [
    { id: 'writer-1', roles: ['writer'] },
    { id: 'reader-1', roles: ['reader'] },
  ]
  const kernel = {
    current,
    actors,
    session: 'never-release-this-session',
    working: { revision: 3, hash: 'a'.repeat(64) },
    history: [],
  }
  const turns = [
    {
      requestId: 'req1',
      text: '做一本登记册。',
      result: { intake: { questions: [{ id: 'q0', text: '谁能查阅？' }] } },
    },
    {
      requestId: 'req2',
      intakeRequestId: 'req1',
      answers: [{ questionId: 'q0', text: '只读自己写的。' }],
      result: {
        trialWork: { mode: 'simulated', calls: 3, retries: 1, knownTokens: 2080, unknown: 1 },
      },
      workSteps: [
        { key: 'received', at: '2026-12-22T10:00:00Z' },
        { key: 'draft', at: '2026-12-22T10:00:02Z' },
      ],
      finishedAt: '2026-12-22T10:00:04Z',
    },
    { requestId: 'req3', status: 'answered', text: '无关追问，别当成需求', result: {} },
  ]
  return { kernel, turns, steps: [], actor: 'reader-1' }
}

test('request links follow confirmed answers, labels, identity and exact action evidence', () => {
  const data = example(),
    before = structuredClone(data),
    view = inspectKernel(data, zh)
  assert.equal(view.origin.text, '做一本登记册。')
  assert.equal(view.origin.answers[0].question, '谁能查阅？')
  assert.equal(view.roles[0].name, '阅读者')
  assert.equal(view.roles[0].rows[0].evidence.visible, 1)
  assert.equal(view.roles[1].rows.find((row) => row.group === 'queries').evidence, undefined)
  assert.equal(view.missing, 2)
  assert.deepEqual(view.roles[0].rows[0].quotes, ['只读自己的记录。'])
  const html = render(data)
  for (const word of ['V3', '2/2', '登记', '阅读者', '只读自己写的', '模拟', '2,080', '未知'])
    assert.ok(html.includes(word), word)
  assert.doesNotMatch(html, /无关追问|never-release/)
  assert.doesNotMatch(render(data, en), /阅读者|撰写人|查记录/)
  assert.deepEqual(data, before)
})
test('developer activity shows only the effort actually requested for each stage', () => {
  const data = example()
  assert.doesNotMatch(render(data), /推理档位/)
  data.turns[1].workSteps.push(
    { key: 'drawing', reasoningEffort: 'low' },
    { key: 'reviseView', reasoningEffort: 'high' },
    { key: 'install', reasoningEffort: 'invalid-option' },
  )
  const markup = render(data)
  assert.match(markup, /生成界面.*推理档位.*low/)
  assert.match(markup, /修正界面.*推理档位.*high/)
  assert.doesNotMatch(markup, /invalid-option/)
  assert.match(render(data, en), /Reasoning effort/)
})
test('the intake and follow-up costs stay separate, including an unknown intake request', () => {
  const data = example()
  data.turns[0].result.trialWork = {
    mode: 'live',
    calls: 2,
    retries: 0,
    knownTokens: 1186,
    unknown: 1,
  }
  const html = render(data)
  assert.match(html, /需求澄清/)
  assert.match(html, /1,186/)
  assert.match(html, /2,080/)
  assert.match(html, /1 次用量未知/)
  assert.doesNotMatch(html, /3,266/)
})
test('preview never borrows the adopted check, number or usage and omits foreign trial data', () => {
  const data = example(),
    { kernel } = data
  kernel.preview = {
    request: 'new',
    contract: kernel.current.contract,
    changes: [{ group: 'commands', id: 'add', kind: 'changed' }],
    layoutChanged: true,
    clearedRows: 4,
    visibility: [{ actor: 'writer-1', added: ['foreign-id'], removed: [] }],
  }
  data.turns.push({ requestId: 'new', text: '改变登记条件', result: {} })
  const view = inspectKernel(data, zh),
    html = render(data)
  assert.equal(view.origin.text, '改变登记条件')
  assert.equal(view.missing, null)
  assert.match(html, /预览/)
  assert.match(html, /未采用/)
  assert.match(html, /4 条/)
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /V4|2\/2|foreign-id|2,080|Vundefined/)
})
test('independent check disagreements, denial differences and unknown coverage stay distinct', () => {
  const data = example(),
    check = data.kernel.current.verification
  check.strictAligned = false
  check.denialDifferences = [
    {
      scenario: 'deny',
      step: 1,
      expected: { code: 'ROLE' },
      actual: { code: 'GUARD' },
      unchanged: true,
    },
  ]
  let html = render(data)
  assert.match(html, /拒绝原因/)
  assert.match(html, /ROLE/)
  assert.match(html, /GUARD/)
  assert.match(html, /数据未变/)
  assert.doesNotMatch(html, /完全一致|可见范围.*未采纳|权限泄漏/)
  assert.doesNotMatch(render(data, en), /Visibility scope|access leak/i)
  check.disagreements = [
    {
      scenario: 'different',
      step: 2,
      query: 'list',
      expected: { rows: [{ title: 'hidden-value' }] },
      actual: { rows: [] },
    },
  ]
  html = render(data)
  assert.match(html, /规则分歧/)
  assert.match(html, /different/)
  assert.doesNotMatch(html, /hidden-value/)
  delete data.kernel.current.verification
  assert.equal(inspectKernel(data, zh).missing, null)
  assert.match(render(data), /未记录/)
})

const frameReplay = new URL('./fixtures/frame-access-scope.json', import.meta.url)
function frameScopeExample() {
  const frame = JSON.parse(readFileSync(frameReplay, 'utf8'))
  frame.current.request = 'frame'
  return {
    kernel: { current: frame.current, history: [] },
    turns: [{ requestId: 'frame', status: 'prototype', text: frame.text, result: {} }],
  }
}
function checkMarkup(data, t = zh) {
  return render(data, t).split(/<h3>(?:独立检查|Independent checks)<\/h3>/u)[1]?.split('</section>')[0] ?? ''
}

test('the retained frame comparison identifies the query and the two scenario identities without implying a real trial disclosure', () => {
  const data = frameScopeExample()
  const before = structuredClone(data)
  const html = checkMarkup(data)
  assert.match(html, /2\/3/)
  assert.match(html, /查看最新结果.*latestResult.*scenario_2.*第 2 步/s)
  assert.match(html, /记录 #1.*场景创建者 m1.*实测查询者 m2/s)
  assert.match(html, /独立预期.*1 条记录.*观察结果.*0 条记录/s)
  assert.match(html, /依据不足.*修正未采纳/s)
  assert.doesNotMatch(html, /相关问题|权限泄漏|越权|totalMeters|1\.32/)
  const translated = checkMarkup(data, en)
  assert.match(translated, /2\/3.*latestResult.*Step 2/s)
  assert.match(translated, /Record #1.*Scenario creator m1.*Observed reader m2/s)
  assert.match(translated, /Independent expectation.*1 row.*Observed result.*0 rows/s)
  assert.match(translated, /does not establish.*revision was rejected/s)
  assert.doesNotMatch(translated, /leak|Related question/i)
  assert.deepEqual(data, before)
})

test('a visibility conflict preserves the observation and names only a question linked by its actual cited answer', () => {
  const data = frameScopeExample()
  const { contract, verification } = data.kernel.current
  const { accessScope } = verification
  const difference = accessScope.disagreement
  const answer = '同一组的人都可以读取同一条记录。'
  contract.queries[0].where = true
  Object.assign(accessScope, { code: 'ACCESS_SCOPE_CONFLICT', status: 'conflict', direction: 'narrowed', evidence: 'shared' })
  Object.assign(difference, { expected: difference.actual, actual: difference.expected, sources: [answer] })
  verification.revisionError = accessScope.code
  verification.disagreements[0] = difference
  data.turns.unshift({
    requestId: 'frame-card', status: 'clarification', text: '登记计算结果。',
    result: { intake: { questions: [
      { id: 'scope', text: '其他师傅可以查吗？' },
      { id: 'unrelated', text: '要保存多久？', options: [{ text: answer }] },
    ] } },
  })
  Object.assign(data.turns[1], { intakeRequestId: 'frame-card', answers: [
    { questionId: 'scope', text: answer }, { questionId: 'unrelated', text: '保留一周。' },
  ] })
  const html = checkMarkup(data)
  assert.match(html, /2\/3.*相关问题.*其他师傅可以查吗？/s)
  assert.match(html, /拟缩小可见范围.*已有业务依据冲突.*修正未采纳/s)
  assert.match(html, /独立预期.*0 条记录.*观察结果.*1 条记录/s)
  assert.doesNotMatch(html, /要保存多久|泄漏|越权/)
  assert.match(checkMarkup(data, en), /conflicts with the recorded requirements.*revision was rejected/s)
})

test('a lone scope marker explains missing proof without inventing coverage, subjects or results', () => {
  const data = frameScopeExample()
  data.kernel.current.verification = { revisionError: 'ACCESS_SCOPE_UNPROVEN' }
  const html = checkMarkup(data, en)
  assert.match(html, /revision was rejected/)
  assert.doesNotMatch(html, /\d+\/\d+|Record #|m1|m2|latestResult|Observed result|Scenarios matched/)
  delete data.kernel.current.verification
  assert.match(checkMarkup(data, en), /No complete result/)
  assert.doesNotMatch(checkMarkup(data, en), /revision was rejected/)
})

test('scope evidence in a selected old version neither borrows nor overwrites the working version check', () => {
  const data = frameScopeExample()
  const frame = JSON.parse(readFileSync(frameReplay, 'utf8'))
  const old = data.kernel.current
  data.kernel.history = [old]
  data.kernel.current = { ...structuredClone(old), number: 2, request: 'later', verification: frame.archivedVerification }
  data.kernel.current.contract.queries[0].where = frame.archivedWhere
  data.turns.push({ requestId: 'later', status: 'note', result: { verification: frame.archivedVerification } })
  delete old.verification.revisionError // Some transports only carry accessScope.code.
  const current = checkMarkup(data, en)
  assert.match(current, /3\/3.*Scenarios matched/s)
  assert.doesNotMatch(current, /revision was rejected|Observed reader m2/)
  const historic = inspectKernel({ ...data, round: 0 }, en)
  assert.equal(historic.version, 1)
  assert.equal(historic.check.count, '2/3')
  assert.equal(historic.check.accessScope?.code, 'ACCESS_SCOPE_UNPROVEN')
  assert.equal(inspectKernel({ ...data, round: 1 }, en).check.count, '3/3')
})
test('empty and active states show recorded stages only, never a session, raw failure or fake usage', () => {
  assert.match(render({ kernel: null }), /暂无/)
  const html = render({
    kernel: { session: 'opaque-secret' },
    turns: [],
    steps: [
      { key: 'independent', at: '2026-12-22T10:00:00Z', apiKey: 'api-private' },
      { key: 'unknown-token', message: 'sensitive text' },
    ],
  })
  assert.match(html, /独立/)
  assert.doesNotMatch(
    html,
    /opaque-secret|api-private|unknown-token|sensitive text|tokens|NaN|undefined/,
  )
})
test('only the public contract can be inspected, with secrets removed even from quotations', () => {
  const data = example(),
    spec = data.kernel.current
  spec.contract.apiKey = 'hidden-config'
  spec.contract.session = 'private-session'
  spec.extern = { a: 'source-secret' }
  spec.contract.sources[1].text = '原文 apiKey=do-not-show 此处敏感'
  data.turns[0].text = 'Authorization: Bearer dont-render-this'
  data.turns[1].reference = { quote: 'hidden-row' }
  const exposed = JSON.stringify(inspectKernel(data, zh)) + render(data)
  assert.doesNotMatch(
    exposed,
    /never-release|do-not-show|dont-render-this|hidden-config|private-session|source-secret|hidden-row/,
  )
})
test('a submitted card no longer asks for answers during processing', () => {
  const turns = [{ requestId: 'q', status: 'clarification', result: { intake: { questions: [] } } }]
  assert.equal(inspectKernel({ turns, submitting: true }, zh).waiting, false)
  assert.equal(
    inspectKernel({ turns, steps: [{ key: 'independent', at: '2026-12-22T10:00:00Z' }] }, zh)
      .waiting,
    false,
  )
})
test('an unanswered clarification does not create a working version or claim a complete generation', () => {
  const html = render({
    turns: [
      {
        requestId: 'r',
        status: 'clarification',
        text: '我有一个要求',
        createdAt: '2026-12-22T10:00:00Z',
        finishedAt: '2026-12-22T10:00:02Z',
        result: {
          trialWork: { mode: 'live', calls: 1, retries: 0, knownTokens: 493, unknown: 0 },
          intake: { questions: [] },
        },
      },
    ],
  })
  assert.match(html, /等待澄清/)
  assert.match(html, /2.0 秒/)
  assert.match(html, /暂无工作版/)
  assert.doesNotMatch(html, /生成这一版|场景符合预期/)
})
test('appearance preview and blocked followup remain distinct, rejection only does not establish success', () => {
  const data = example(),
    { kernel, turns } = data
  kernel.preview = {
    ...kernel.current,
    request: 'appearance',
    presentationOnly: true,
    changes: [],
    verification: {
      aligned: true,
      total: 1,
      passed: 1,
      actions: [
        { role: 'writer', group: 'commands', id: 'add', denied: 1, unchanged: 1, success: 0 },
      ],
    },
  }
  turns.push({
    requestId: 'appearance',
    status: 'note',
    text: '加大字号',
    result: { presentationOnly: true },
  })
  const html = render(data)
  assert.match(html, /界面预览/)
  assert.match(html, /仅有拒绝/)
  assert.match(html, /加大字号/)
  assert.doesNotMatch(html, /2,080/)
  delete kernel.preview
  turns.push(
    { requestId: 'gap', status: 'blocked', result: { unimplemented: { quotes: ['未能落实'] } } },
    { requestId: 'chat', status: 'answered', text: '有几项？' },
  )
  assert.match(render(data), /未落实/)
})
test('missing and mismatched workspace hashes and missing timestamps stay unknown', () => {
  const data = example()
  data.kernel.working.revision = 2
  delete data.turns[1].result.trialWork
  const html = render(data)
  assert.doesNotMatch(html, /aaaaaaaa|0 次调用|NaN|Vundefined/)
  assert.match(html, /用量未知/)
})
test('the schema and constraint sections list only declared fields, references and rule sources', () => {
  const data = example(),
    spec = data.kernel.current
  spec.contract.invariants.push({
    id: 'limit',
    check: ['lte', ['count', 'entry', true], 8],
    sources: ['brief'],
  })
  spec.labels.fields = { 'entry.title': '标题' }
  spec.contract.entities[0].fields.push({ id: 'format', type: 'enum', values: ['long', 'short'] })
  const html = render(data).split('<pre')[0]
  assert.match(html, /标题/)
  assert.match(html, /long/)
  assert.match(html, /short/)
  assert.match(html, /limit/)
  assert.match(html, /lte/)
  assert.doesNotMatch(html, /未提供全局约束/)
})
test('matching the same row count must still show a field disagreement without printing row values', () => {
  const data = example(),
    check = data.kernel.current.verification
  check.aligned = false
  check.passed = 1
  check.disagreements = [
    {
      scenario: 'wrong',
      step: 2,
      query: 'list',
      expected: { rows: [{ title: 'never-expose-1' }] },
      actual: { rows: [{ title: 'never-expose-2' }] },
    },
  ]
  const html = render(data)
  assert.match(html, /字段值|字段内容/)
  assert.doesNotMatch(html, /never-expose/)
})

function roundsExample() {
  const data = example(),
    { kernel, turns } = data
  turns.pop()
  const first = kernel.current
  first.number = 1
  first.design = { goal: '记录每次登记的标题。' }
  first.contract.sources[1].text = turns[1].answers[0].text
  turns[0].status = 'clarification'
  Object.assign(turns[0].result.intake, { requestId: 'req1', confirmedByRequestId: 'req2' })
  Object.assign(turns[0].result.intake.questions[0], {
    options: [
      { id: 'a', text: '所有人可查。' },
      { id: 'b', text: '只读自己写的。' },
    ],
    recommendation: { kind: 'ai', optionId: 'a', reason: '希望方便共享。' },
  })
  turns[1].status = 'prototype'
  turns[1].initial = true
  turns[1].result.stageSummary = {
    uiAttempts: 2,
    alignment: {
      passed: 1,
      total: 2,
      disputed: [{ group: 'queries', id: 'list' }],
      changed: [{ group: 'queries', id: 'list' }],
    },
  }
  turns[1].workSteps.push(
    { key: 'independent' },
    { key: 'reviseRules' },
    { key: 'drawing' },
    { key: 'reviseView' },
    { key: 'inspectView' },
    { key: 'install' },
  )
  kernel.working.revision = 1
  const preview = structuredClone(first)
  delete preview.number
  preview.request = 'four'
  preview.design.goal = '共享所有登记。'
  preview.contract.sources.push({ id: 'new', text: '跨人都可以查。' })
  preview.contract.queries[0].where = true
  preview.contract.queries[0].sources = ['read', 'new']
  preview.changes = [{ group: 'queries', id: 'list', kind: 'changed' }]
  preview.verification = { passed: 1, total: 1, aligned: true, actions: [] }
  kernel.preview = preview
  turns.push(
    {
      requestId: 'three',
      status: 'clarification',
      text: '改一下查阅范围。',
      result: {
        clarification: {
          requestId: 'three',
          questions: [
            { id: 'q0', text: '改为哪些人能查？', options: [{ id: 'opt', text: '限本人。' }] },
          ],
        },
      },
    },
    {
      requestId: 'four',
      feedbackRequestId: 'three',
      status: 'note',
      answers: [{ questionId: 'q0', text: '跨人都可以查。' }],
      workSteps: [
        { key: 'feedback' },
        { key: 'independent' },
        { key: 'inspectView' },
        { key: 'preview' },
      ],
      result: { stageSummary: { uiAttempts: 0 } },
    },
  )
  return data
}

test('the journey puts the actual choice, linked role rules, correction and view result above the technical detail', () => {
  const data = roundsExample()
  delete data.kernel.preview
  data.turns.length = 2
  const view = inspectKernel(data, zh),
    html = render(data)
  assert.equal(view.journey.state, 'current')
  assert.equal(view.journey.questions[0].match, 2)
  assert.equal(view.journey.questions[0].recommended, 1)
  assert.equal(view.journey.questions[0].answer, '只读自己写的。')
  assert.deepEqual(
    view.journey.impacts.map((r) => r.answers),
    [[1], [1], []],
  )
  assert.match(
    html,
    /需求澄清.*谁能查阅.*只读自己写的.*提交回答后.*查记录.*本人.*1\/2.*2\/2.*修正.*界面/s,
  )
  assert.doesNotMatch(html, /确认了推荐|真人批准|内部推理/)
  assert.match(render(data, en), /Clarification.*After answers.*1\/2.*2\/2/s)
})

test('feedback preview, adoption and history select the right request and version even with repeated question ids', () => {
  const data = roundsExample(),
    before = structuredClone(data)
  const current = inspectKernel(data, zh),
    first = inspectKernel({ ...data, round: 0 }, zh)
  assert.equal(current.livePage, true)
  assert.equal(first.livePage, false)
  assert.equal(current.rounds.length, 2)
  assert.equal(current.round, 1)
  assert.equal(current.journey.state, 'preview')
  assert.equal(current.journey.questions[0].match, 0)
  assert.equal(current.journey.questions[0].answer, '跨人都可以查。')
  assert.deepEqual(
    current.journey.impacts.map((r) => r.action),
    ['查记录', '查记录'],
  )
  assert.match(current.journey.impacts[0].summary, /全部|所有/)
  assert.equal(current.journey.page, 'reuse')
  assert.equal(first.journey.state, 'current')
  assert.equal(first.origin.text, '做一本登记册。')
  assert.equal(first.preview, false)
  assert.equal(first.check.count, '2/2')
  assert.equal(first.hash, 'a'.repeat(64))
  const html = render(data)
  assert.match(html, /<select[^>]*aria-label="查看需求轮次"/)
  assert.match(html, /改为哪些人.*跨人都可以查.*查记录.*复用/s)
  assert.doesNotMatch(html, /2,080|2\/2|希望方便共享/)
  assert.deepEqual(data, before)
  const { kernel } = data
  kernel.history = [kernel.current]
  kernel.current = { ...kernel.preview, number: 2 }
  delete kernel.preview
  kernel.working = { revision: 2, hash: 'b'.repeat(64) }
  const adopted = inspectKernel(data, zh),
    old = inspectKernel({ ...data, round: 0 }, zh)
  assert.equal(adopted.journey.state, 'current')
  assert.equal(old.journey.state, 'history')
  assert.equal(old.version, 1)
  assert.equal(old.hash, null)
  assert.ok(old.roles.every((r) => !r.selected))
  assert.equal(old.journey.questions[0].text, '谁能查阅？')
  assert.equal(inspectKernel({ ...data, round: 99 }, zh).round, 1)
})

test('pending, rejected, edited and detached replies have no invented version, answer, impact or successful check', () => {
  const data = roundsExample(),
    { turns, kernel } = data
  delete kernel.preview
  const reply = turns.pop()
  let view = inspectKernel(data, zh)
  assert.equal(view.journey.state, 'pending')
  assert.equal(view.livePage, false)
  assert.equal(view.journey.questions[0].answer, '')
  assert.deepEqual(view.journey.impacts, [])
  assert.equal(view.contract, undefined)
  assert.match(render(data), /待回答|尚未提交/)
  assert.doesNotMatch(render(data), /场景符合预期|2,080|暂无工作版/)
  view = inspectKernel({ ...data, submitting: true }, zh)
  assert.equal(view.journey.state, 'processing')
  turns.push({
    ...reply,
    requestId: 'failed',
    status: 'blocked',
    result: { unimplemented: { quotes: ['跨人都可以查。'] } },
  })
  view = inspectKernel(data, zh)
  assert.equal(view.journey.state, 'blocked')
  assert.equal(view.waiting, true)
  assert.equal(view.journey.questions[0].answer, '跨人都可以查。')
  assert.deepEqual(view.journey.impacts, [])
  turns.push({ ...reply, answers: [{ questionId: 'q0', text: '重新提交。' }] })
  view = inspectKernel(data, zh)
  assert.equal(view.rounds.length, 3)
  assert.equal(view.journey.state, 'inactive')
  assert.equal(view.journey.questions[0].answer, '重新提交。')
  assert.equal(inspectKernel({ ...data, round: 1 }, zh).journey.state, 'blocked')
  assert.equal(view.contract, undefined)
  assert.equal(view.journey.impacts.length, 0)
  assert.doesNotMatch(render(data), /场景符合预期|2,080/)
})

test('unlinked answers, ambiguous source fragments, discarded and cosmetic changes never gain unsupported causal claims', () => {
  const data = roundsExample(),
    { kernel, turns } = data
  kernel.preview.contract.sources.at(-1).text = '补充，跨人都可以查。'
  let view = inspectKernel(data, zh)
  assert.ok(view.journey.impacts.every((r) => !r.answers.length))
  assert.match(render(data), /未能逐题对应|未逐题关联/)
  kernel.preview.presentationOnly = true
  turns.at(-1).result.presentationOnly = true
  view = inspectKernel(data, zh)
  assert.deepEqual(view.journey.impacts, [])
  assert.match(render(data), /沿用.*业务规则/)
  kernel.current.appearances = ['four']
  delete kernel.preview
  assert.equal(inspectKernel(data, zh).journey.state, 'appearance')
  delete kernel.current.appearances
  turns.at(-1).feedbackRequestId = 'missing'
  assert.doesNotMatch(render(data), /改为哪些人能查/)
})

test('resumption and unknown historical facts are distinct and the developer trace never serializes private fields', () => {
  const data = roundsExample(),
    last = data.turns.at(-1)
  last.result.resumedView = true
  last.workSteps = [{ key: 'resumeView' }, { key: 'drawing' }, { key: 'inspectView' }]
  last.result.stageSummary = { uiAttempts: 1, raw: 'never-copy', internalReasoning: 'never-print' }
  const q = data.turns[2].result.clarification.questions[0]
  q.recommendation = { optionId: 'opt', reason: 'secret=scrub-this' }
  q.options.push({ id: 'other', text: 'password=hidden-value' })
  last.reference = { quote: 'other-record' }
  const html = render(data),
    raw = JSON.stringify(inspectKernel(data, zh))
  assert.match(html, /沿用已检查的规则/)
  assert.doesNotMatch(
    html + raw,
    /never-copy|never-print|scrub-this|hidden-value|other-record|never-release-this-session/,
  )
  delete last.result.stageSummary
  delete last.result.resumedView
  delete last.workSteps
  assert.equal(inspectKernel(data, zh).journey.page, 'unknown')
  assert.match(render(data), /未记录页面/)
  assert.doesNotMatch(render(data), /初始化检查通过|页面检查通过|修正前/)
})

test('combined answers remain one citation and reused text from an older version is never attributed individually', () => {
  const data = roundsExample(),
    question = data.turns.at(-2).result.clarification.questions
  question.push({ id: 'q1', text: '原有记录怎么办？', options: [{ id: 'n', text: '全部保留。' }] })
  data.turns.at(-1).answers.push({ questionId: 'q1', text: '全部保留。' })
  const source = data.kernel.preview.contract.sources.at(-1)
  source.text = '跨人都可以查。\n全部保留。'
  const trace = inspectKernel(data, zh).journey
  assert.equal(trace.questions.length, 2)
  assert.ok(trace.impacts.every((r) => r.combined && !r.answers.length))
  assert.match(render(data), /合并回答/)
  source.text = data.turns.at(-1).answers[1].text = data.kernel.current.contract.sources[1].text
  assert.ok(inspectKernel(data, zh).journey.impacts.every((r) => !r.combined && !r.answers.length))
})

test('the first discrepancy reveals only the role and expected vs observed counts, not the private rows', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const evidence = data.turns[1].result.stageSummary.alignment.disputed[0]
  Object.assign(evidence, {
    role: 'reader',
    expected: { rows: 0 },
    actual: { rows: 1 },
    input: 'private-payload',
  })
  const html = render(data)
  assert.match(html, /首次分歧.*阅读者.*查记录.*预期 0 条.*实测 1 条/s)
  assert.doesNotMatch(html + JSON.stringify(inspectKernel(data, zh)), /private-payload/)
  data.kernel.current.verification.revisionError = 'INTERFACE_CHANGED'
  assert.match(render(data), /修正未被采纳/)
})

test('an explicit change removing an operation names the affected role, while a resumed prior project carries no invented attempts', () => {
  const data = roundsExample()
  data.kernel.preview.contract.queries[0].roles = ['writer']
  const view = inspectKernel(data, zh)
  assert.ok(view.journey.impacts.some((r) => r.role === '阅读者' && r.kind === 'removed'))
  data.turns.pop()
  delete data.kernel.preview
  data.kernel.canResumeView = true
  assert.match(render(data), /页面生成中断/)
  assert.doesNotMatch(render(data), /尚未提交|初始化检查通过|页面检查通过|生成已完成/)
})

test('native Kernel turns, reload and the inspector agree on the same real snapshots with simulated responses', async (t) => {
  const { dirname } = await import('node:path')
  const { createKernelTrial } = await import('../../agent-v1/server/core/kernel-trial.mjs')
  const { example, alice, bob } = await import('../../kernel/test/example.mjs')
  const { tempFile } = await import('../../kernel/test/database.mjs')
  const root = dirname(tempFile(t)),
    first = example(),
    text = '帮我记录每次耗用的数量。',
    answer = '每人只能查看自己的记录。'
  first.sources = [
    { id: 'request', text },
    { id: 'answer', text: answer },
  ]
  first.queries[0].sources = ['answer']
  first.scenarios = [
    {
      id: 'add',
      sources: ['request'],
      steps: [
        { actor: alice, command: 'create', input: { qty: 4 }, expect: { status: 'ok', id: 1 } },
      ],
    },
  ]
  const next = structuredClone(first),
    feedback = '每次登记不超过九件。'
  next.sources.push({ id: 'change', text: feedback })
  next.commands[0].guard = ['lte', ['input', 'qty'], 9]
  next.commands[0].sources.push('change')
  const checks = {
    scenarios: [
      {
        id: 'ownRead',
        sources: ['s1'],
        steps: [
          { actor: alice, command: 'create', input: { qty: 3 }, expect: { status: 'ok', id: 1 } },
          { actor: bob, query: 'own', expect: { status: 'ok', rows: [] } },
        ],
      },
    ],
  }
  const replies = [
    {
      decisions: [
        { text: '其他人能看到吗？', options: ['所有人都能查看。', answer], reason: '便于共享。' },
      ],
    },
    first,
    checks,
    '<html><body>private page</body></html>',
    next,
    checks,
  ]
  let calls = 0
  const open = () =>
    createKernelTrial(root, {
      inspect: async () => ({ controls: [] }),
      modelClient: {
        async chat() {
          calls++
          const v = replies.shift()
          assert.ok(v)
          return {
            content: typeof v === 'string' ? v : JSON.stringify(v),
            usage: { total_tokens: 10 },
          }
        },
      },
    })
  let trial = open()
  const model = () => ({ kernel: trial.view().kernel, turns: trial.turns() })
  const view = (round) => inspectKernel({ ...model(), round }, zh)
  const act = (method) => trial.action({ method, session: model().kernel.session })
  try {
    const {
      result: { intake },
    } = await trial.submit({ requestId: 'ask', text })
    assert.equal(view().journey.state, 'pending')
    assert.equal(view().journey.questions[0].answer, '')
    await trial.submit({
      requestId: 'answer',
      intent: 'confirm-intake',
      intakeRequestId: 'ask',
      intakeHash: intake.hash,
      answers: [{ questionId: 'q0', text: answer }],
    })
    assert.equal(view().journey.questions[0].match, 2)
    assert.equal(view().journey.impacts.filter((row) => row.answers.length).length, 1)
    assert.match(
      render(model()),
      /其他人能看到吗.*每人只能查看自己的记录.*引用回答.*1\/1.*初始化检查通过/s,
    )
    await trial.submit({ requestId: 'change', text: feedback })
    assert.equal(view().journey.state, 'preview')
    assert.equal(view().journey.page, 'reuse')
    assert.equal(view().journey.impacts.length, 1)
    assert.match(view().journey.impacts[0].summary, /9/)
    act('discard')
    assert.equal(view().journey.state, 'inactive')
    act('preview')
    act('adopt')
    trial.close()
    trial = open()
    assert.equal(view(0).journey.state, 'history')
    assert.equal(view(0).origin.text, text)
    assert.equal(view().version, 2)
    assert.equal(view().origin.text, feedback)
    assert.doesNotMatch(render(model()), /private page|2,080/)
    assert.equal(calls, 6)
  } finally {
    trial.close()
  }
})

test('a change limited to a shared constraint remains visible even when no command or query changed', () => {
  const data = roundsExample(),
    { kernel } = data
  kernel.preview.contract = structuredClone(kernel.current.contract)
  kernel.preview.contract.sources.push({ id: 'new', text: '每人合计不超过八条。' })
  kernel.preview.contract.invariants = [
    { id: 'perPerson', check: ['lte', ['count', 'entry', true], 8], sources: ['new'] },
  ]
  kernel.preview.changes = [{ group: 'invariants', id: 'perPerson', kind: 'added' }]
  kernel.preview.design = undefined
  const journey = inspectKernel(data, zh).journey
  assert.equal(journey.impacts.length, 1)
  assert.equal(journey.impacts[0].kind, 'added')
  assert.match(journey.impacts[0].summary, /每人合计不超过八条/)
  assert.match(render(data).split('ki-metrics')[0], /整体限制.*每人合计不超过八条/s)
})

test('while generating, only submitted answers for this exact open card are shown, without a premature result', () => {
  const data = roundsExample()
  delete data.kernel.preview
  const submitted = data.turns.pop()
  data.submitting = true
  data.flight = {
    requestId: submitted.requestId,
    feedbackRequestId: 'three',
    answers: submitted.answers,
  }
  data.steps = [{ key: 'received' }, { key: 'independent' }]
  const view = inspectKernel(data, zh)
  assert.equal(view.journey.state, 'processing')
  assert.equal(view.journey.questions[0].answer, '跨人都可以查。')
  assert.equal(view.contract, undefined)
  assert.deepEqual(view.journey.impacts, [])
  assert.match(render(data), /已提交.*独立预期/s)
  assert.doesNotMatch(render(data), /初始化检查通过|页面检查通过|场景符合预期/)
  data.flight.feedbackRequestId = 'req1'
  assert.equal(inspectKernel(data, zh).journey.questions[0].answer, '')
  data.flight.feedbackRequestId = 'three'
  data.flight.answers = [{ questionId: 'different', text: 'wrong' }]
  assert.equal(inspectKernel(data, zh).journey.questions[0].answer, '')
  assert.doesNotMatch(render(data), /wrong/)
})

test('only explicitly cited answers can filter related operations, and the old combined source is shown once', () => {
  const data = roundsExample()
  const questions = data.turns.at(-2).result.clarification.questions
  questions.push({ id: 'q1', text: '还有哪些要求？', options: [] })
  data.turns.at(-1).answers.push({ questionId: 'q1', text: '保留其他设置。' })
  const html = render(data)
  assert.match(html, /aria-label="查看引用回答 1 的 2 项规则"/)
  assert.doesNotMatch(html, /aria-label="查看引用回答 2/)
  data.kernel.preview.contract.sources.at(-1).text = '跨人都可以查。\n保留其他设置。'
  const old = render(data)
  assert.equal(old.match(/合并回答/g)?.length, 1)
  assert.doesNotMatch(old, /aria-label="查看引用回答/)
})

test('an answer filter includes initial shared limits and only the checked role receives operation evidence', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  data.kernel.current.contract.invariants.push({
    id: 'bound',
    sources: ['read'],
    check: ['lte', ['count', 'entry', true], 8],
  })
  const view = inspectKernel(data, zh).journey
  const effects = view.impacts.filter((r) => r.answers.includes(1))
  assert.equal(effects.length, 3)
  assert.equal(effects.find((r) => r.role === '阅读者').evidence.visible, 1)
  assert.equal(effects.find((r) => r.role === '撰写人').evidence, undefined)
  assert.match(effects.find((r) => r.role === '整体限制').summary, /不超过.*8/)
  assert.match(render(data), /查看引用回答 1 的 3 项规则/)
})

test('a legacy version with no request id cannot open an unrelated trial', () => {
  const { kernel } = roundsExample()
  delete kernel.preview
  delete kernel.current.request
  const view = inspectKernel({ kernel, turns: [] }, zh)
  assert.equal(view.livePage, false)
})

test('empty-store reachability stays separate from the number of passing checks', () => {
  const data = roundsExample()
  delete data.kernel.preview
  data.turns.length = 2
  data.kernel.current.startEvidence = { unreachable: ['entry'], seeded: 2, emptyWrites: 0 }
  const html = render(data)
  assert.match(html, /空库.*无法创建/)
  assert.match(html, /预置数据 2.*空库写入 0/)
  assert.match(html, /2\/2/)
  assert.doesNotMatch(render(data, en), /空库|预置数据/)
})

test('practice versions are distinct from actual answers, even when the person chooses another option', () => {
  const data=roundsExample()
  delete data.kernel.preview
  data.turns.length=2
  const rec=data.turns[0].result.intake.questions[0].recommendation
  Object.assign(rec, {kind:'practice',practice:{id:'knowledge.practice.scoped-visibility',version:'2.1.0',hash:'0'.repeat(64)}})
  assert.match(render(data),/scoped-visibility.*2.1.0/s)
  assert.match(render(data),/选择了其他方案/)
  assert.doesNotMatch(render(data),/000000000000/)
  rec.practice.id='unrecognized'
  assert.doesNotMatch(render(data),/unrecognized/)
})

test('developer view links the initial proposal to its request, distinct from answers, citations and tests', () => {
  const data = example()
  data.turns[0].result.brief = '直接记录，不要求先建档。\n查看时按身份筛选。'
  data.turns[1].result.brief = '这句不应覆盖前一轮的原始草案。'
  data.turns[2].result.brief = '无关回复'
  const view = inspectKernel(data, zh)
  assert.equal(view.journey.brief, data.turns[0].result.brief)
  assert.ok(!JSON.stringify(view.contract).includes('直接记录'))
  assert.ok(!JSON.stringify(view.journey.impacts).includes('直接记录'))
  const html = render(data)
  assert.match(html, /原始需求.*做一本登记册.*首轮理解.*AI 草案.*直接记录.*按身份筛选.*需求澄清.*只读自己写的.*提交回答后/s)
  assert.doesNotMatch(html, /无关回复|覆盖前一轮/)
  assert.match(render(data, en), /Initial understanding.*AI draft/s)
})

test('a draft is available before an answer and on a direct start without fabricating a choice', () => {
  const data = example()
  const first = data.turns[0]
  first.status = 'clarification'
  first.result.brief = '每件有独立编号。\n根据编号领取。'
  const waiting = render({ turns: [first] })
  assert.match(waiting, /首轮理解.*每件有独立编号.*需求澄清/s)
  assert.doesNotMatch(waiting, /提交回答后|场景符合预期/)
  first.status = 'prototype'
  delete first.result.intake
  data.turns = [first]
  data.kernel.current.request = first.requestId
  assert.match(render(data), /首轮理解.*根据编号领取/s)
  assert.doesNotMatch(render(data), /需求澄清|提交回答后/)
  first.result.brief = 'never-release-this-session <b>只显示文本</b>'
  const safe = render(data)
  assert.doesNotMatch(safe, /never-release-this-session|<b>只显示文本/)
  assert.match(safe, /&lt;b&gt;只显示文本/)
  delete first.result.brief
  assert.doesNotMatch(render(data), /首轮理解|AI 草案/)
})

test('the answer round shows the originating design and review once, with that version’s rules and checks', () => {
  const data = roundsExample()
  const { preview } = data.kernel
  const later = data.turns.splice(2)
  delete data.kernel.preview
  Object.assign(data.turns[0].result, {
    productDraft: '建一本可共享的登记册。',
    brief: '保留标题和登记时间。',
    removed: ['自动公开每笔登记。'],
  })
  Object.assign(data.turns[1].result, {
    productDraft: '不能使用回答轮的新草案。',
    brief: '不能使用回答轮的复核。',
    removed: ['不能使用回答轮的删减。'],
  })
  const html = render(data)
  assert.match(
    html,
    /自由产品草案.*未经确认.*建一本可共享.*产品设计复核.*保留的设计建议.*保留标题.*未采用的想法.*自动公开.*需求澄清.*只读自己写的.*本版规则.*查记录.*独立检查.*2\/2/s,
  )
  assert.equal(html.split('建一本可共享的登记册。').length, 2)
  assert.doesNotMatch(html, /不能使用回答轮/)
  assert.match(
    render(data, en),
    /Free-form product draft.*Unconfirmed.*Design review.*Excluded ideas.*Clarification.*Rules for this version.*Independent checks/s,
  )

  data.turns.push(...later)
  data.kernel.preview = preview
  assert.doesNotMatch(render(data), /建一本可共享|自动公开|不能使用回答轮/)
  const historical = inspectKernel({ ...data, round: 0 }, zh)
  assert.equal(historical.rounds.length, 2)
  assert.equal(historical.version, 1)
  assert.equal(historical.journey.productDraft, '建一本可共享的登记册。')
  assert.equal(historical.journey.questions[0].answer, '只读自己写的。')
  assert.doesNotMatch(JSON.stringify(historical.contract), /建一本可共享|自动公开/)
})

test('the pending questions stay outside the folded model text, which renders readable safe Markdown', () => {
  const data = roundsExample()
  const first = data.turns[0]
  delete first.result.intake.confirmedByRequestId
  Object.assign(first.result, {
    productDraft: [
      '## 领取流程',
      '- **登记**后用 `编号` 领取。',
      '',
      '3. 使用编号查找。',
      '4. 标记已领取。',
      '',
      '```html',
      '<b>只显示文本</b>',
      '```',
      '![示意](/draft-sketch.png) never-release-this-session',
    ].join('\n'),
    brief: '**支持查询** secret=omit-from-review',
    removed: ['共享名单 apiKey=omit-from-removals', ' ', false],
  })
  const pending = { kernel: { session: data.kernel.session }, turns: [first], steps: [] }
  const html = render(pending)
  const disclosures = [...html.matchAll(/<details([^>]*)>(.*?)<\/details>/gs)]
  const draft = disclosures.find(([, , body]) => body.includes('自由产品草案'))
  const review = disclosures.find(([, , body]) => body.includes('产品设计复核'))
  assert.ok(draft && review)
  assert.doesNotMatch(draft[1] + review[1], /\bopen\b/)
  assert.doesNotMatch(draft[2] + review[2], /谁能查阅/)
  assert.match(
    draft[2],
    /<h[1-6]>领取流程<\/h[1-6]>.*<ul><li><strong>登记<\/strong>后用 <code>编号<\/code> 领取。<\/li><\/ul>/s,
  )
  assert.match(draft[2], /<ol start="3"><li>使用编号查找。<\/li><li>标记已领取。<\/li><\/ol>/)
  assert.match(draft[2], /<pre><code>&lt;b&gt;只显示文本&lt;\/b&gt;<\/code><\/pre>/)
  assert.match(review[2], /<strong>支持查询<\/strong>.*未采用的想法.*<li>共享名单 …<\/li>/s)
  assert.match(html, /需求澄清.*谁能查阅/s)
  assert.doesNotMatch(html, /<img|never-release-this-session|omit-from-|场景符合预期/)

  const conversation = renderConversation(pending)
  assert.match(conversation, /谁能查阅/)
  assert.doesNotMatch(conversation, /领取流程|支持查询|共享名单|自由产品草案/)
})

test('a direct start with an unchanged reviewed draft shows the text once and omits absent removals', () => {
  const data = example()
  data.turns = [
    {
      requestId: data.kernel.current.request,
      text: '记录标题。',
      status: 'prototype',
      result: { productDraft: '只填写标题就能登记。', brief: '只填写标题就能登记。' },
    },
  ]
  const html = render(data)
  assert.match(html, /自由产品草案.*只填写标题就能登记.*产品设计复核.*保留原草案.*本版规则/s)
  assert.equal(html.split('只填写标题就能登记。').length, 2)
  assert.doesNotMatch(html, /未采用的想法|需求澄清|提交回答后/)
})

test('the pending card exposes structured evidence in both languages without turning practices into recommendations', () => {
  const { kernel, turns: [owner] } = roundsExample()
  delete owner.result.intake.confirmedByRequestId
  owner.result.understanding = {
    facts: [owner.text, '每次登记需要标题。'],
    inferences: ['记录属于登记人。'],
    concepts: ['登记记录'],
    choices: [
      { text: '查阅范围', disposition: 'asked', question: 1, reason: '会影响可见记录。' },
      { text: '填写标题', disposition: 'given' },
      { text: '表单位置', disposition: 'design' },
      { text: '外部提醒', disposition: 'outside' },
      { text: '保留期限', disposition: 'deferred', question: 0 },
      { text: '删除权限', disposition: 'unresolved', question: 2 },
    ],
  }
  owner.result.knowledge = [
    { id: 'access-scope', version: '2.2.0', title: '按身份查看', purpose: 'recommend', status: 'provided' },
    { id: 'public-index', title: '公开索引', purpose: 'check', status: 'excluded', reason: '此处涉及私人记录。' },
  ]
  const data = { kernel: { session: kernel.session }, turns: [owner] }
  const cn = render(data)
  assert.match(cn, /<blockquote>做一本登记册。<\/blockquote>.*?<details class="ki-evidence"><summary>.*?理解依据.*?已明确的事实.*?每次登记需要标题.*?直接推导.*?记录属于登记人.*?业务概念.*?登记记录/s)
  assert.match(cn, /业务选择与去向.*1 项待定.*待回答.*会影响可见记录.*AI 据原话推断.*交由设计.*超出范围.*暂缓.*待定/s)
  assert.match(cn, /检索实践.*实际推荐以题卡为准。.*题卡首项 · 供复核参考.*access-scope · 2\.2\.0.*用于复核.*已排除.*此处涉及私人记录/s)
  assert.match(cn, /定位第 1 题.*data-ki-question="1".*谁能查阅/s)
  assert.equal(cn.split(owner.text).length, 2)
  assert.doesNotMatch(cn, /定位第 [02] 题|桌面尺寸实测|场景符合预期|<details[^>]*\bopen\b/)

  const english = render(data, en)
  assert.match(english, /Original request.*做一本登记册.*Interpretation evidence.*Explicit facts.*Direct inferences.*Business concepts/s)
  assert.match(english, /Choices and status.*Go to question 1.*AI inference from wording.*For design.*Out of scope.*Deferred.*Unresolved/s)
  assert.match(english, /Retrieved practices.*See the question card.*First option · Provided for review.*Review context.*Excluded.*Clarification/s)
  assert.doesNotMatch(english, />Recommended<|Layout measurements/)
  const userView = renderConversation(data)
  assert.match(userView, /谁能查阅/)
  assert.doesNotMatch(userView, /理解依据|记录属于登记人|删除权限|按身份查看/)
})

test('source wording, AI inference and a submitted card answer remain distinct', () => {
  const intake = JSON.parse(readFileSync(evidenceFile('2026-12-23-intent-ui/outcome-review/live/19/intake.json'), 'utf8'))
  const original = JSON.parse(readFileSync(evidenceFile('2026-12-23-intent-ui/outcome-review/live/19/input-1.json'), 'utf8')).data.text
  const given = intake.understanding.choices.find((item) => item.disposition === 'given')
  const asked = intake.understanding.choices.find((item) => item.disposition === 'asked')
  const props = {
    text: original,
    understanding: {
      facts: [],
      inferences: [],
      concepts: [],
      choices: [
        given,
        { ...asked, question: 2, status: 'answered' },
      ],
    },
    knowledge: [],
    onQuestion: () => {},
  }
  const cn = renderEvidence(props)
  assert.match(cn, /AI 据原话推断/)
  assert.doesNotMatch(cn, /用户已给出/)
  assert.match(cn, /可核对原文.*<blockquote aria-label="原话依据">学员要排队预约烧作品<\/blockquote>/s)
  assert.match(cn, /题卡实答.*Q2/s)
  assert.match(cn, new RegExp(original.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

  const english = renderEvidence(props, en)
  assert.match(english, /AI inference from wording/)
  assert.doesNotMatch(english, /User provided/)
  assert.match(english, /Verifiable wording.*<blockquote aria-label="Source quote">学员要排队预约烧作品<\/blockquote>/s)
  assert.match(english, /Submitted card answer.*Q2/s)
})

test('a choice shows answered only for a stored response to its own question in the selected round', () => {
  const data = roundsExample()
  const [firstCard, , changeCard, reply] = data.turns
  for (const [card, text] of [[firstCard, '首轮查阅范围'], [changeCard, '新一轮查阅范围']]) {
    card.result.understanding = { choices: [{ text, disposition: 'asked', question: 1 }] }
  }
  const status = (model, t = zh) => render(model, t)
    .match(/data-ki-choice="asked">.*?<div class="ki-choice-status"><small>(.*?)<\/small>/s)?.[1]
  const firstStatus = () => inspectKernel({ ...data, round: 0 }, zh)
    .journey.understanding.choices[0].status
  assert.equal(status(data), '题卡实答')
  assert.equal(status(data, en), 'Submitted card answer')

  data.turns.pop()
  delete data.kernel.preview
  assert.equal(status(data), '待回答')
  assert.equal(firstStatus(), 'answered')
  const flight = { ...reply, status: undefined }
  assert.equal(status({ ...data, submitting: true, flight }), '回答处理中')
  assert.equal(status({ ...data, resume: flight }), '回答未落实')

  data.turns.push({ ...reply, answers: [{ questionId: 'unlinked', text: '只读自己写的。' }] })
  assert.equal(status(data), '当时已提问')
  assert.equal(firstStatus(), 'answered')
  delete changeCard.result.clarification.questions[0].id
  delete data.turns.at(-1).answers[0].questionId
  assert.equal(status(data), '当时已提问')
  changeCard.result.understanding.choices[0].question = 2
  assert.equal(status(data), '提问未关联')
})

test('an answer with only visual review keeps the originating evidence and lists measurement separately from design', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const [owner, answer] = data.turns
  owner.result.understanding = {
    facts: ['按身份登记。'],
    suggestions: ['把登记和查询放在相邻区域。'],
    choices: [{ text: '谁能查看', disposition: 'asked', question: 1 }],
  }
  owner.result.knowledge = [{ id: 'audience', title: '身份可见性', purpose: 'check', status: 'provided' }]
  answer.result.visualReview = {
    focus: '首先看当日登记。',
    action: '一键打开登记表。',
    feedback: '提交后说明谁能看到。',
    mood: '低干扰。',
    practices: ['键盘焦点跟随错误字段。'],
    sizes: [
      { width: 1440, height: 900, issues: [] },
      { width: 1280, height: 800, issues: ['标题换行时挤压身份菜单。'] },
      { width: 1600, height: 900 },
    ],
  }
  const before = structuredClone(data)
  const { journey } = inspectKernel(data, zh)
  assert.deepEqual(journey.understanding.facts, ['按身份登记。'])
  assert.equal(journey.knowledge[0].title, '身份可见性')
  assert.equal(journey.questions[0].answer, '只读自己写的。')
  assert.equal(journey.check.count, '2/2')
  assert.deepEqual(journey.visualReview.sizes[2].issues, null)
  const cn = render(data)
  assert.match(cn, /设计建议.*相邻区域.*页面重心.*当日登记.*主要操作.*打开登记表.*操作反馈.*谁能看到.*视觉调性.*低干扰.*界面实践.*键盘焦点/s)
  assert.match(cn, /选择了其他方案.*本版规则.*查记录.*独立检查.*2\/2.*桌面尺寸实测.*3 个尺寸 · 1 项问题/s)
  assert.match(cn, /1440 × 900 px.*未记录到界面问题.*1280 × 800 px.*标题换行时挤压身份菜单.*1600 × 900 px.*问题明细未记录/s)
  assert.match(render(data, en), /Design suggestions.*Primary focus.*Primary action.*Feedback.*Visual tone.*UI practices.*Layout measurements.*3 sizes · 1 issue/s)
  assert.deepEqual(data, before)
})

test('only the selected request and version supply evidence during preview, adoption, and later processing', () => {
  const data = roundsExample()
  const [firstCard, firstAnswer, changeCard, changeAnswer] = data.turns
  firstCard.result.understanding = { facts: ['首轮仅本人。'] }
  firstAnswer.result.visualReview = { sizes: [{ width: 1440, height: 900, issues: ['首轮截断。'] }] }
  changeCard.result.understanding = { choices: [{ text: '改谁能查', disposition: 'asked', question: 1 }] }
  changeAnswer.result.visualReview = { sizes: [{ width: 1280, height: 800, issues: ['预览拥挤。'] }] }

  const preview = inspectKernel(data, zh)
  assert.equal(preview.journey.state, 'preview')
  assert.equal(preview.journey.check.count, '1/1')
  assert.equal(preview.journey.questions[0].text, '改为哪些人能查？')
  assert.equal(preview.journey.understanding.choices[0].question, 1)
  assert.doesNotMatch(render(data), /首轮仅本人|首轮截断|1440 × 900|2\/2/)
  assert.match(render(data), /改谁能查.*改为哪些人能查.*1\/1.*1280 × 800.*预览拥挤/s)

  data.kernel.history = [data.kernel.current]
  data.kernel.current = { ...data.kernel.preview, number: 2 }
  delete data.kernel.preview
  const running = {
    ...data,
    flight: { requestId: 'next', text: '改第三次。' },
    submitting: true,
    steps: [{ key: 'independent' }],
  }
  const history = inspectKernel({ ...running, round: 0 }, zh)
  assert.equal(history.journey.state, 'history')
  assert.equal(history.livePage, false)
  assert.equal(history.journey.check.count, '2/2')
  assert.deepEqual(history.journey.understanding.facts, ['首轮仅本人。'])
  assert.deepEqual(history.journey.visualReview.sizes.map((size) => size.width), [1440])
  assert.deepEqual(history.active, [])
  const working = inspectKernel({ ...running, round: 1 }, zh)
  assert.equal(working.version, 2)
  assert.equal(working.journey.check.count, '1/1')
  assert.deepEqual(working.journey.visualReview.sizes.map((size) => size.width), [1280])
  const latest = inspectKernel(running, zh)
  assert.equal(latest.journey.state, 'processing')
  assert.equal(latest.stage, 'independent')
  assert.equal(latest.journey.visualReview, null)
})

test('same-round updates deduplicate evidence and ignore private and malformed fields', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const [owner, answer] = data.turns
  Object.assign(owner.result, {
    understanding: {
      facts: [' 登记需要标题。 ', '登记需要标题。', { raw: 'private-fact' }],
      choices: [{ text: '查阅范围', disposition: 'asked', question: 1, reason: '原提问依据。' }],
      internalReasoning: 'private-reasoning',
    },
    knowledge: [{ id: 'scope', title: '范围核对', purpose: 'check', status: 'provided' }],
    visualReview: {
      focus: '较早重心',
      action: '保留主动作',
      practices: ['错误就地提示'],
      sizes: [{ width: 1280, height: 800, issues: ['旧的尺寸结果'] }],
    },
  })
  Object.assign(answer.result, {
    understanding: {
      facts: ['登记需要标题。', '<script>仅文本</script>', 'secret=hidden-value'],
      choices: [
        { text: '查阅范围', disposition: 'given', question: 1, raw: 'private-choice' },
        { text: '另一项选择' },
      ],
    },
    knowledge: [
      { id: 'scope', purpose: 'check', status: 'excluded', reason: '用户给出了例外。', trace: 'private-trace' },
      { title: '只有标题的实践' },
    ],
    visualReview: {
      focus: '当前重心',
      practices: ['错误就地提示', '保存后保留焦点'],
      sizes: [
        { width: 1280, height: 800, issues: [], trace: 'private-layout' },
        { width: 1111, height: 0, issues: ['invalid-size'] },
      ],
      reasoning: 'private-design',
    },
  })
  const { journey } = inspectKernel(data, zh)
  assert.deepEqual(journey.understanding.facts, ['登记需要标题。', '<script>仅文本</script>', '…'])
  assert.equal(journey.understanding.choices[0].disposition, 'given')
  assert.equal(journey.knowledge[0].status, 'excluded')
  assert.equal(journey.visualReview.action, '保留主动作')
  assert.deepEqual(journey.visualReview.practices, ['错误就地提示', '保存后保留焦点'])
  assert.deepEqual(journey.visualReview.sizes, [{ width: 1280, height: 800, issues: [] }])
  const html = render(data)
  assert.match(html, /&lt;script&gt;仅文本&lt;\/script&gt;/)
  assert.match(html, /另一项选择.*去向未记录.*已排除.*范围核对.*状态未记录.*只有标题的实践.*当前重心/s)
  assert.doesNotMatch(html + JSON.stringify(journey), /private-|hidden-value|旧的尺寸结果|invalid-size|原提问依据|较早重心/)
  assert.doesNotMatch(html, /<script>/)
})

test('verified quotes stay complete next to their own given choice and never move to another status or round', async () => {
  const { draftNotes, traceReview } = await import('../../kernel/gen/product-review.mjs')
  const data = roundsExample()
  const [owner, answer] = data.turns
  const quote = '仅限工作日，每人每天不能超过 2 小时。'
  owner.text = `做一本登记册。${quote}联系 team@example.org。`
  const draft = '登记时写下标题。\n? 谁能查看？\n- ？ 每天有上限吗？\n@ 登记 | 时长'
  owner.result.productDraft = draft
  owner.result.brief = '保留标题。\n? 谁能查看？\n+ ＠ 登记 | 时长'
  owner.result.understanding = traceReview({
    text: owner.text,
    notes: draftNotes(draft),
    value: { choices: [{ n: 1, question: 1 }, { n: 2, disposition: 'given', quote, reason: quote }] },
    decisions: owner.result.intake.questions,
    evidence: (text, quotes) => quotes.filter((value) => text.includes(value)),
  })
  answer.result.understanding = { choices: [
    { text: '每天有上限吗？', disposition: 'given' },
    { text: '谁能查看？', disposition: 'asked', question: 1, quote: '私有错误引用' },
  ] }
  assert.equal(inspectKernel({ ...data, round: 0 }, zh).journey.understanding.choices[1].quote, quote)
  assert.doesNotMatch(render(data), /工作日|私有错误引用/)
  data.turns.length = 2
  delete data.kernel.preview
  const cn = render(data)
  const given = cn.match(/<li data-ki-choice="given">(.*?)<\/li>/s)[1]
  assert.match(given, /每天有上限吗？.*AI 据原话推断.*可核对原文.*<blockquote aria-label="原话依据">仅限工作日，每人每天不能超过 2 小时。<\/blockquote>/s)
  assert.equal(given.split(quote).length, 2)
  assert.match(cn, /team@example\.org/)
  assert.match(cn, /自由产品草案.*\? 谁能查看？.*@ 登记 \| 时长/s)
  const outsideDraft = cn.replace(/<details><summary>(?:(?!<\/summary>).)*自由产品草案.*?<\/details>/su, '')
  assert.doesNotMatch(outsideDraft, /[?？@＠] (?:谁能查看|每天有上限|登记 \|)|私有错误引用/)
  assert.match(render(data, en), /AI inference from wording.*Verifiable wording.*<blockquote aria-label="Source quote">仅限工作日，每人每天不能超过 2 小时。/s)
  assert.doesNotMatch(renderConversation(data), /原话依据|@ 登记 \||每天有上限吗？/)
  answer.result.understanding.choices[0].disposition = 'deferred'
  assert.equal(inspectKernel(data, zh).journey.understanding.choices[1].quote, undefined)
  assert.doesNotMatch(render(data), /aria-label="原话依据"/)
})

test('one round groups repeated knowledge reasons, design statements and explicit evidence without losing versions', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const [owner, answer] = data.turns
  const reason = '用户原话涉及这项参考的适用场景。'
  owner.result.knowledge = ['a', 'b'].map((id) => ({
    id, title: `实践 ${id}`, version: '1.3.0', status: 'provided', purpose: 'check', reason,
  }))
  owner.result.understanding = {
    facts: [owner.text, '按人登记。'], inferences: ['按人登记。'],
    suggestions: [owner.text, '按人登记。', '输入时显示剩余时长。', '标题必填。'],
  }
  answer.result.visualReview = {
    focus: '输入时显示剩余时长。', feedback: '输入时显示剩余时长。', practices: ['标题必填。'],
  }
  const html = render(data)
  for (const value of [reason, '按人登记。', '输入时显示剩余时长。', '标题必填。', '供复核参考']) {
    assert.equal(html.split(value).length, 2, value)
  }
  assert.match(html, /实践 a.*a · 1\.3\.0.*实践 b.*b · 1\.3\.0.*页面重心 \/ 操作反馈/s)
  assert.doesNotMatch(html, /已采纳|用于复核 · 供复核参考/)
  assert.match(html, /初始化检查通过.*本轮未记录布局测量。/s)
  const english = render(data, en)
  assert.match(english, /The user’s request covers this reference’s scope.*Startup checks passed.*No layout measurements recorded for this round/s)
  assert.doesNotMatch(english, /用户原话涉及这项参考|1 rules|1 Entities|1 Commands|1 Queries/)
})

test('layout results distinguish actual findings, unavailable sizes and inspection limits in both languages', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const [owner, answer] = data.turns
  const limit = '760×720 达到检查数量上限，结果仅包含部分元素或问题。'
  owner.result.visualReview = { limitations: [limit, { secret: 'hidden-limit' }] }
  answer.result.visualReview = {
    sizes: [
      { width: 1440, height: 900, issues: [] },
      { width: 480, height: 720, issues: ['control-clipped · 让控件随宽度换行。'] },
      { width: 760, height: 720, issues: ['control-small-target · 扩大控件实际可点击的区域。'] },
    ],
    limitations: [limit, '1280×800 未能完成布局测量。', '保留这条自定义说明。'],
  }
  assert.equal(inspectKernel(data, zh).journey.visualReview.limitations.length, 3)
  const cn = render(data)
  assert.match(cn, /桌面尺寸实测.*3 个尺寸 · 2 项问题 · 含限制说明.*1440 × 900 px.*未记录到界面问题.*480 × 720 px.*控件被裁切.*760 × 720 px.*测量受限.*点击区域过小.*测量范围与限制.*1280×800 未能完成布局测量。/s)
  assert.equal(cn.split(limit).length, 2)
  assert.doesNotMatch(cn, /1280 × 800 px|hidden-limit|本轮未记录布局测量/)
  const english = render(data, en)
  assert.match(english, /3 sizes · 2 issues · With limitations.*Clipped control.*Limited measurement.*Increase the clickable area.*Scope and limitations.*760×720 The inspection limit.*1280×800 Layout measurement could not be completed.*保留这条自定义说明。/s)
  assert.doesNotMatch(english, /达到检查数量上限|未能完成布局测量|扩大控件/)
})

test('limits without sizes remain visible and malformed or partial results never imply a clean layout', () => {
  const data = roundsExample()
  const answer = data.turns.at(-1)
  delete data.kernel.preview.verification
  data.turns[1].result.visualReview = { limitations: ['上一次的限制'] }
  answer.result.visualReview = { limitations: ['未提供完整的桌面测量。'] }
  assert.match(render(data), /检查 · 无完整结果.*桌面布局测量.*无尺寸结果.*未提供完整的桌面测量。/s)
  assert.match(render(data, en), /Checks · Incomplete.*No size results.*Complete desktop measurements were unavailable/s)
  assert.doesNotMatch(render(data), /上一次的限制|未记录到界面问题|0 个尺寸|桌面尺寸实测|\d 个尺寸实测/)
  answer.result.visualReview = {
    sizes: [{ width: 1440, height: 900, issues: [null] }, { width: 760, height: 720, issues: [] }],
    limitations: ['760×720 在等待上限内未稳定，以下是当时的布局快照。'],
  }
  assert.match(render(data), /1440 × 900 px.*问题明细未记录.*760 × 720 px.*测量受限/s)
  assert.doesNotMatch(render(data), /未记录到界面问题|\d 个尺寸实测/)
})

test('shared layout findings list both sizes once, separate from the rule check count', () => {
  const data = roundsExample()
  data.turns.at(-1).result.visualReview = {
    sizes: [480, 760].map((width) => ({ width, height: 720, issues: ['control-obscured'] })),
  }
  const cn = render(data)
  assert.match(cn, /检查 · 1 项界面问题.*独立检查 1\/1.*2 个尺寸 · 1 项问题.*480 × 720 px、760 × 720 px.*控件被遮挡/s)
  assert.equal(cn.split('控件被遮挡').length, 2)
  assert.match(render(data, en), /Checks · 1 UI issue.*2 sizes · 1 issue.*480 × 720 px, 760 × 720 px.*Obscured control/s)
})

test('legacy briefs never surface reviewer markers or strip ordinary addresses and punctuation', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const brief = 'Contact us at team@example.org. Need a copy?\n- ? Should it be public?\n@ visibility | account'
  data.turns[0].result.brief = brief
  data.kernel.current.design.goal = brief
  const html = render(data, en)
  assert.match(html, /Contact us at team@example\.org\. Need a copy\?/)
  assert.doesNotMatch(html, /Should it be public|visibility \| account/)
})

test('a later answer to the same card cannot inherit evidence from a rejected submission', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  const [owner, answer] = data.turns
  owner.result.understanding = { concepts: ['同一张题卡'] }
  const rejected = {
    ...answer,
    requestId: 'rejected-submission',
    status: 'blocked',
    answers: [{ questionId: 'q0', text: '拒绝的答复' }],
    result: { visualReview: { focus: '已拒请求的设计' } },
  }
  data.turns.splice(1, 0, rejected)
  const old = inspectKernel({ ...data, round: 0 }, zh)
  assert.equal(old.journey.state, 'blocked')
  assert.equal(old.livePage, false)
  assert.equal(old.journey.questions[0].answer, '拒绝的答复')
  assert.equal(old.journey.visualReview.focus, '已拒请求的设计')
  assert.match(render(data), /同一张题卡.*只读自己写的/s)
  assert.doesNotMatch(render(data), /已拒请求的设计|拒绝的答复|桌面尺寸实测/)
})

test('a presentation-only change keeps its own measurements on the same business version', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  data.turns[1].result.visualReview = { sizes: [{ width: 1440, height: 900, issues: ['早期报告'] }] }
  data.kernel.current.appearances = ['appearance']
  data.turns.push({
    requestId: 'appearance',
    status: 'note',
    text: '让输入框宽一点。',
    result: { visualReview: { sizes: [{ width: 1280, height: 800, issues: ['本次检查'] }] } },
  })
  const appearance = inspectKernel(data, zh)
  assert.equal(appearance.version, 1)
  assert.equal(appearance.journey.appearance, true)
  assert.equal(appearance.livePage, true)
  assert.deepEqual(appearance.journey.impacts, [])
  assert.match(render(data), /界面调整.*沿用已有业务规则.*桌面尺寸实测.*本次检查/s)
  assert.doesNotMatch(render(data), /早期报告/)
  const initial = inspectKernel({ ...data, round: 0 }, zh)
  assert.equal(initial.livePage, false)
  assert.deepEqual(initial.journey.visualReview.sizes[0].issues, ['早期报告'])
})

test('a presentation-only turn linked by a business version keeps the accumulated rules visible', () => {
  const data = roundsExample()
  data.turns.length = 2
  delete data.kernel.preview
  data.kernel.history = [{ ...structuredClone(data.kernel.current), number: 1, request: 'business-change' }]
  data.kernel.current = {
    ...data.kernel.current,
    number: 2,
    request: 'style-after-business',
    contract: {
      ...data.kernel.current.contract,
      queries: data.kernel.current.contract.queries.map((query) => ({ ...query, where: true })),
    },
    changes: [{ group: 'queries', id: 'list', kind: 'changed' }],
  }
  data.kernel.working.revision = 2
  data.turns[1] = {
    ...data.turns[1],
    requestId: 'style-after-business',
    status: 'note',
    result: { presentationOnly: true, message: '保存按钮改为绿色。' },
  }
  const view = inspectKernel(data, zh)
  assert.equal(view.journey.state, 'current')
  assert.equal(view.appearance, false)
  assert.equal(view.journey.stepPresentationOnly, true)
  assert.ok(view.journey.impacts.length > 0)
  assert.match(render(data), /最后一步是界面调整.*本轮累计的业务改动/u)
  assert.doesNotMatch(render(data), /沿用已有业务规则/u)
  assert.match(render(data, en), /The last step is a UI adjustment.*business changes accumulated/u)
})

test('the recorded product stages appear under the request and use only real event times', () => {
  const events = [
    { key: 'productDraft', at: '2026-12-22T10:00:00.000Z' },
    { key: 'productReview', at: '2026-12-22T10:00:02.000Z' },
    { key: 'independent', at: '2026-12-22T10:00:05.000Z' },
    { key: 'drawing', at: '2026-12-22T10:00:06.000Z' },
  ]
  const flight = { requestId: 'active-request', text: '记录标题。', startedAt: Date.now() }
  const running = { kernel: null, turns: [], flight, submitting: true }
  const drafting = render({ ...running, steps: events.slice(0, 1) })
  const reviewing = render({ ...running, steps: events.slice(0, 2) })
  assert.match(drafting, /aria-label="需求 · 处理中".*data-ki-stage="working".*自由起草/s)
  assert.doesNotMatch(drafting, /复核设计|无提问/)
  assert.match(reviewing, /aria-label="需求 · 处理中".*data-ki-stage="working".*复核设计/s)

  const overlap = render({ ...running, steps: events }, en)
  assert.match(overlap, /<time datetime="2026-12-22T10:00:02.000Z">[^<]+<\/time>Review design/i)
  assert.match(overlap, /<time datetime="2026-12-22T10:00:05.000Z">[^<]+<\/time>Independent checks/i)
  assert.match(overlap, /<time datetime="2026-12-22T10:00:06.000Z">[^<]+<\/time>Create UI/i)
  assert.match(overlap, /aria-label="Checks · Recorded"/)
  assert.doesNotMatch(overlap, /\b[1236]\.0s\b|Total elapsed|Checks passed/)
  const persisted = example()
  Object.assign(persisted.turns[1], {
    createdAt: '2026-12-22T10:00:00.000Z',
    finishedAt: '2026-12-22T10:00:09.000Z',
    workSteps: events,
  })
  assert.match(render(persisted, en), /Total elapsed 9\.0s.*Draft product.*Review design/s)
})

test('ordinary progress maps product events and does not mark an earlier started check complete', () => {
  const steps = [
    { key: 'productDraft' },
    { key: 'productReview' },
    { key: 'independent' },
    { key: 'drawing' },
  ]
  const data = { turns: [], flight: { text: '记录标题。', startedAt: Date.now() } }
  const reviewing = renderConversation({ ...data, steps: steps.slice(0, 2) })
  assert.match(reviewing, /role="status">正在核对建议的适用条件/)
  assert.match(reviewing, /阶段记录.*梳理需求/s)
  const overlapping = renderConversation({ ...data, steps }, en)
  assert.match(overlapping, /Designing your custom view.*Recorded steps.*Designing independent checks/s)
  assert.doesNotMatch(overlapping, /Completed steps|Message received/)

  const persisted = roundsExample()
  persisted.turns = persisted.turns.slice(0, 2)
  persisted.turns[0].workSteps = steps.slice(0, 2)
  const activity = renderConversation(persisted, en)
  assert.match(activity, /Reviewing the request and open questions.*Checking when each recommendation applies/s)
  assert.doesNotMatch(activity, /Message received/)
})
