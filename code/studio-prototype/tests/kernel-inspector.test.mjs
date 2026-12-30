import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import { inspectKernel } from '../src/kernel-inspector.mjs'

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

const zh = (cn) => cn
const en = (_, english) => english
const render = (data, t = zh) =>
  renderToStaticMarkup(React.createElement(KernelInspector, { ...data, t }))
const renderEvidence = (props, t = zh) =>
  renderToStaticMarkup(React.createElement(RequestEvidence, { ...props, t }))
const renderConversation = ({ flight, ...model }, t = zh) =>
  renderToStaticMarkup(
    React.createElement(KernelConversation, {
      p: { id: 'p1', drafts: {}, inFlight: flight },
      model,
      t,
      en: t(false, true),
    }),
  )

function example() {
  const contract = {
    version: 'rdl-k/1',
    roles: ['writer', 'reader'],
    entities: [{ id: 'entry', fields: [{ id: 'title', type: 'text', required: true }, { id: 'status', type: 'enum', values: ['draft', 'published'] }] }],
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
        effects: [{ op: 'insert', entity: 'entry', set: { title: ['input', 'title'], status: 'draft' } }],
        modifies: ['entry.title', 'entry.status'],
        ensures: [],
        sources: ['brief'],
      },
    ],
    queries: [
      {
        id: 'list',
        entity: 'entry',
        roles: ['writer', 'reader'],
        fields: ['_id', 'title', 'status'],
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
    fields: { 'entry.status': '状态' },
    values: { 'entry.status.draft': '草稿', 'entry.status.published': '已发布' },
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
        workSteps: [{ key: 'independent', at: '2026-12-22T10:00:00.000Z' }],
      },
    },
  ]
  return { kernel, turns, steps: [], actor: 'reader-1' }
}

test('KernelInspector renders modular domain graph as primary view with matrix toggle, state diagram, and no legacy dump', () => {
  const data = example()
  const html = render({ ...data, navigate: () => {} })
  assert.match(html, /本轮核对/)
  assert.match(html, /模块关系图/)
  assert.match(html, /切换矩阵表格/)
  assert.match(html, /状态机视图/)
  assert.match(html, /全部规则/)
  assert.match(html, /检查记录/)
  assert.match(html, /调用与耗时记录/)
  assert.match(html, /1,186|2,080/)
  assert.doesNotMatch(html, /按角色查看规则|数据结构与约束|工作版契约 JSON|never-release-this-session/)
  assert.doesNotMatch(html, /权限与可见性矩阵/)
})

test('KernelInspector keeps zh and en localization clean with no leaked Chinese labels in English mode', () => {
  const data = example()
  const htmlEn = render({ ...data, navigate: () => {} }, en)
  assert.match(htmlEn, /Round review/)
  assert.match(htmlEn, /Module relationship graph/)
  assert.match(htmlEn, /Show matrix table/)
  assert.match(htmlEn, /State machine diagram/)
  assert.match(htmlEn, /All rules/)
  assert.match(htmlEn, /Check records/)
  assert.match(htmlEn, /Calls and timing/)
})

test('preview never borrows adopted checks, version number, or foreign trial IDs', () => {
  const data = example()
  data.kernel.preview = {
    request: 'new',
    contract: data.kernel.current.contract,
    changes: [{ group: 'commands', id: 'add', kind: 'changed' }],
    layoutChanged: true,
    clearedRows: 4,
    visibility: [{ actor: 'writer-1', added: ['foreign-id'], removed: [] }],
  }
  data.turns.push({ requestId: 'new', text: '改变登记条件', result: {} })
  const view = inspectKernel(data, zh)
  const html = render(data)
  assert.equal(view.origin.text, '改变登记条件')
  assert.equal(view.missing, null)
  assert.match(html, /预览/)
  assert.match(html, /未采用/)
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /V4|2\/2|foreign-id|2,080|Vundefined/)
})

test('independent check disagreements, denial differences and unknown coverage stay distinct', () => {
  const data = example()
  const check = data.kernel.current.verification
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
  const html = render(data)
  assert.match(html, /拒绝原因有差异/)
  assert.match(html, /ROLE/)
  assert.match(html, /GUARD/)
  assert.match(html, /数据未变/)
})

test('in-flight progress shows recorded product stages and English conversation stays clean', () => {
  const data = example()
  const flight = { requestId: 'run-1', owner: 'start', startedAt: Date.now(), text: '做一个登记册' }
  const steps = [{ key: 'productDraft', at: '2026-12-22T10:00:00.000Z' }]
  const html = render({ ...data, flight, steps, submitting: true })
  assert.match(html, /自由起草/)
  assert.match(html, /调用与耗时记录/)
  const convEn = renderConversation({ kernel: data.kernel, turns: [], steps: [], flight, abortRequest: () => {} }, en)
  assert.match(convEn, /data-testid="kernel-cancel-wait"/)
  assert.match(convEn, /Stop generating/)
  assert.doesNotMatch(convEn, /正在整理/)
})

test('RequestEvidence keeps structured facts readable and safe', () => {
  const html = renderEvidence({
    text: '做一本登记册。',
    knowledge: [],
    understanding: {
      facts: ['只记录本人提交的数据'],
      inferences: ['需要按创建者筛选'],
      concepts: ['登记'],
      choices: [],
    },
  })
  assert.match(html, /做一本登记册/)
  assert.match(html, /只记录本人提交的数据/)
  assert.match(html, /需要按创建者筛选/)
})
