import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transformSync } from 'esbuild'
import { resolveVisualModel } from '../src/kernel-visual-model.mjs'
import { resolveTurnUnderstandingEntries } from '../src/project-understanding-model.mjs'
import { buildVisualModel } from '../../server/core/kernel-visual-model.mjs'
import { buildSwimlane, normalizeBlackboard } from '../src/kernel-swimlane.mjs'
import { diffPerspectives, fetchPerspective } from '../src/kernel-perspective.mjs'

const hooks = registerHooks({
  load(url, env, next) {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true }
    if (!url.endsWith('.jsx')) return next(url, env)
    return {
      format: 'module',
      shortCircuit: true,
      source: transformSync(readFileSync(fileURLToPath(url), 'utf8'), { format: 'esm', loader: 'jsx' }).code,
    }
  },
})
const { KernelRuleMatrix } = await import('../src/KernelRuleMatrix.jsx')
const { KernelModuleGraph } = await import('../src/KernelModuleGraph.jsx')
const { KernelPlanCard } = await import('../src/KernelPlanCard.jsx')
const { KernelStateDiagram } = await import('../src/KernelStateDiagram.jsx')
const { KernelSwimlane } = await import('../src/KernelSwimlane.jsx')
const { KernelPerspectiveMatrix } = await import('../src/KernelPerspectiveMatrix.jsx')
const { KernelConversation } = await import('../src/KernelConversation.jsx')
hooks.deregister()
const { finishSubmission } = await import('../src/kernel-client.mjs')

const zh = (cn) => cn
const en = (_, english) => english

function sampleSpecs() {
  const prevContract = {
    version: 'rdl-k/1',
    roles: ['member', 'reviewer'],
    entities: [{ id: 'item', fields: [{ id: 'title', type: 'text', required: true }, { id: 'status', type: 'enum', values: ['pending', 'published'] }] }],
    sources: [{ id: 's1', text: '成员提交后需审核' }],
    commands: [
      { id: 'create', roles: ['member', 'reviewer'], guard: true, effects: [{ op: 'insert', entity: 'item', set: { status: 'pending' } }], sources: ['s1'] },
      { id: 'approve', roles: ['reviewer'], target: { entity: 'item' }, guard: ['eq', ['row', 'status'], 'pending'], effects: [{ op: 'update', entity: 'item', set: { status: 'published' } }], sources: ['s1'] },
    ],
    queries: [
      { id: 'list', entity: 'item', roles: ['member', 'reviewer'], fields: ['_id', 'title', 'status'], where: ['or', ['eq', ['row', 'status'], 'published'], ['eq', ['row', '_createdBy'], ['actor.id']]], sources: ['s1'] },
    ],
    invariants: [],
    scenarios: [],
    gaps: [],
  }
  const nextContract = structuredClone(prevContract)
  nextContract.commands[0].effects[0].set.status = ['if', ['actor.hasRole', 'reviewer'], 'published', 'pending']
  nextContract.commands.push({
    id: 'remove', roles: ['member'], target: { entity: 'item' },
    guard: ['eq', ['row', '_createdBy'], ['actor.id']],
    effects: [{ op: 'delete', entity: 'item' }],
    sources: ['s2'],
  })
  nextContract.sources.push({ id: 's2', text: '作者可删除自己的记录' })

  const labels = {
    roles: { member: '成员', reviewer: '审核员' },
    entities: { item: '记录' },
    commands: { create: '提交', approve: '通过', remove: '删除' },
    queries: { list: '查看列表' },
    fields: { 'item.status': '状态' },
    values: { 'item.status.pending': '待审', 'item.status.published': '已公开' },
  }
  return {
    previous: { number: 1, contract: prevContract, labels },
    spec: {
      number: 2,
      contract: nextContract,
      labels,
      aiDefaults: [{ id: 'def-reviewer', label: '审核员直接公开', summary: '审核员提交后直接公开', ruleRefs: ['commands.create'], reversible: true, active: true, ruleOriginVerified: true }],
      verification: {
        aligned: true, passed: 2, total: 2, disagreements: [],
        actions: [{ group: 'commands', id: 'create', role: 'reviewer', success: 1 }],
      },
    },
  }
}

test('resolveVisualModel derives permission matrix, state machine and AI defaults cleanly in zh and en', () => {
  const { previous, spec } = sampleSpecs()
  const entry = { owner: { text: '作者可删除自己的记录' }, turn: { text: '作者可删除自己的记录' } }
  const zhVm = resolveVisualModel({ kernel: { current: spec }, spec, previous, entry, zh: true })
  assert.equal(zhVm.permissionMatrix.roles.length, 2)
  assert.equal(zhVm.permissionMatrix.columns.length, 4)

  const memberRemove = zhVm.permissionMatrix.cells.find((c) => c.roleId === 'member' && c.opId === 'remove')
  assert.equal(memberRemove.access, 'owner')
  assert.equal(memberRemove.diff, 'added')
  assert.equal(memberRemove.decisionAxis, 'wording')

  const reviewerCreate = zhVm.permissionMatrix.cells.find((c) => c.roleId === 'reviewer' && c.opId === 'create')
  assert.equal(reviewerCreate.access, 'allow')
  assert.equal(reviewerCreate.diff, 'changed')
  assert.equal(reviewerCreate.decisionAxis, 'ai_default')
  assert.equal(reviewerCreate.verificationAxis, 'verified')

  const memberApprove = zhVm.permissionMatrix.cells.find((c) => c.roleId === 'member' && c.opId === 'approve')
  assert.equal(memberApprove.access, 'deny')

  assert.equal(zhVm.stateMachines.length, 1)
  const sm = zhVm.stateMachines[0]
  assert.deepEqual(sm.states.map((s) => s.id), ['pending', 'published'])
  assert.ok(sm.transitions.some((tr) => tr.command === 'approve' && tr.from === 'pending' && tr.to === 'published'))

  const matrixZh = renderToStaticMarkup(React.createElement(KernelRuleMatrix, { matrix: zhVm.permissionMatrix, t: zh }))
  assert.match(matrixZh, /权限与可见性矩阵.*限本人.*允许.*无权/s)
  const stateZh = renderToStaticMarkup(React.createElement(KernelStateDiagram, { machines: zhVm.stateMachines, t: zh }))
  assert.match(stateZh, /状态机视图.*待审.*已公开/s)

  const enVm = resolveVisualModel({ kernel: { current: spec }, spec, previous, zh: false })
  const matrixEn = renderToStaticMarkup(React.createElement(KernelRuleMatrix, { matrix: enVm.permissionMatrix, t: en }))
  assert.match(matrixEn, /Permission &amp; visibility matrix.*Owner.*Allow.*Deny/s)
  assert.doesNotMatch(matrixEn, /成员|审核员|提交|查看列表/)
})

test('visual-model fallback attributes only supported user wording, answers and verified active defaults', () => {
  const { previous, spec } = sampleSpecs()
  const cell = (working, entry, operation = 'create') =>
    resolveVisualModel({ kernel: { current: working }, spec: working, previous, entry, zh: true })
      .permissionMatrix.cells.find((item) => item.roleId === 'reviewer' && item.opId === operation)
  const unverified = structuredClone(spec)
  delete unverified.aiDefaults[0].ruleOriginVerified

  // An operation reference alone does not establish that a suggestion caused it.
  assert.equal(cell(unverified).decisionAxis, 'inferred')
  assert.deepEqual(cell(unverified).sourceQuotes, ['成员提交后需审核'])
  assert.equal(cell(unverified, { owner: { text: '成员提交后需审核' } }).decisionAxis, 'wording')
  assert.equal(cell(unverified, { owner: { status: 'blocked', text: '成员提交后需审核' } }).decisionAxis, 'inferred')
  assert.equal(cell(unverified, { turn: { answers: [{ text: '成员提交后需审核' }] } }).decisionAxis, 'answer')
  assert.equal(cell(spec).decisionAxis, 'ai_default')

  const inactive = structuredClone(spec)
  inactive.aiDefaults[0].active = false
  assert.equal(cell(inactive).decisionAxis, 'inferred')
  const bareReference = structuredClone(spec)
  bareReference.aiDefaults[0].ruleRefs = ['create']
  assert.equal(cell(bareReference).decisionAxis, 'inferred')
  const pending = structuredClone(unverified)
  pending.contract.gaps = [{ sources: ['s1'] }]
  assert.equal(cell(pending).decisionAxis, 'pending')

  for (const [working, entry] of [
    [unverified, undefined],
    [unverified, { owner: { text: '成员提交后需审核' } }],
    [unverified, { owner: { status: 'blocked', text: '成员提交后需审核' } }],
    [unverified, { turn: { answers: [{ text: '成员提交后需审核' }] } }],
    [spec, undefined], [inactive, undefined], [bareReference, undefined], [pending, undefined],
  ]) {
    const server = buildVisualModel({ spec: working, previous, turns: [entry?.owner, entry?.turn].filter(Boolean), aiDefaults: working.aiDefaults })
      .permissionMatrix.cells.find((item) => item.roleId === 'reviewer' && item.columnId === 'create')
    assert.equal(cell(working, entry).decisionAxis, server.decisionAxis)
  }
})

test('swimlane compiles dynamic variant workflows without fixed 5-stage SDLC slots', () => {
  const run = {
    id: 'run-1',
    kind: 'turn',
    lane: 'lane-4-structural',
    status: 'completed',
    startedAt: '2026-12-24T00:00:00.000Z',
    finishedAt: '2026-12-24T00:00:10.000Z',
    ledger: [
      { seq: 1, lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'route', status: 'completed', startedAt: '2026-12-24T00:00:00.000Z', finishedAt: '2026-12-24T00:00:01.000Z', durationMs: 1000, summary: '先尝试局部规则' },
      { seq: 2, lane: 'lane-4-structural', agent: 'coordinator', kind: 'escalation', status: 'completed', escalatedFrom: 'lane-3-local-rule', edgeType: 'replan', replanInserted: true, startedAt: '2026-12-24T00:00:01.000Z', finishedAt: '2026-12-24T00:00:02.000Z', durationMs: 1000, summary: '自动升级为结构变更' },
      { seq: 3, lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'counterexample', status: 'failed', startedAt: '2026-12-24T00:00:03.000Z', finishedAt: '2026-12-24T00:00:05.000Z', durationMs: 2000, summary: '作者未读到待审改稿', mismatch: { expected: '1 row', actual: '0 rows', ruleRef: 'queries.myPending' } },
      { seq: 4, lane: 'lane-4-structural', agent: 'contract-author', kind: 'peer-fix', status: 'completed', edgeType: 'replan', replanInserted: true, refs: ['#3'], startedAt: '2026-12-24T00:00:05.000Z', finishedAt: '2026-12-24T00:00:09.000Z', durationMs: 4000, tokens: 1250, summary: '补充作者查询条件' },
    ],
    nodes: [],
    events: [],
  }
  const model = buildSwimlane(run, null, zh)
  assert.equal(model.lane, 'lane-4-structural')
  assert.equal(model.escalatedFrom, 'lane-3-local-rule')
  assert.equal(model.counterexamples.length, 1)
  assert.equal(model.rows.length, 3)
  assert.equal(model.rows[0].agent, 'coordinator')
  assert.equal(model.sdlcPhases, undefined)
  assert.equal(model.compiledWorkflow.shape, 'dynamic-dag')
  assert.equal(model.compiledWorkflow.steps.length, 4)
  assert.ok(model.compiledWorkflow.activeStrategies.includes('boost'))
  assert.equal(model.compiledWorkflow.replans.length, 2)
  assert.equal(model.compiledWorkflow.steps[3].replanInserted, true)
  assert.equal(model.compiledWorkflow.steps[3].edgeType, 'replan')

  const html = renderToStaticMarkup(React.createElement(KernelSwimlane, { run, t: zh }))
  assert.match(html, /协调者编译决策.*动态并行 DAG.*自动启用 Boost.*自动升级.*运行中改图.*反例交锋.*运行中动态插入.*中途改图.*步骤 1.*queries\.myPending.*1,250 tokens/s)
  assert.doesNotMatch(html, /SDLC 五阶段/)

  const enHtml = renderToStaticMarkup(React.createElement(KernelSwimlane, { run, t: en }))
  assert.match(enHtml, /Coordinator compiled decision.*Dynamic parallel DAG.*Auto Boost.*Inserted mid-run.*Step 1/s)
  assert.doesNotMatch(enHtml, /协调者编译决策|运行中动态插入|步骤 1|SDLC/)

  // Direct Q&A run compiles to EXACTLY 1 node with reused artifacts, zero gray skipped slots.
  const qaModel = buildSwimlane({
    id: 'qa',
    route: 'direct',
    status: 'completed',
    nodes: [{ id: 'q1', stage: 'coordinate', status: 'completed' }],
    events: [],
  }, null, zh)
  assert.equal(qaModel.compiledWorkflow.shape, 'direct')
  assert.equal(qaModel.compiledWorkflow.steps.length, 1)
  assert.deepEqual(qaModel.compiledWorkflow.reusedArtifacts, ['contract.json', 'ui/index.html'])
  assert.deepEqual(qaModel.compiledWorkflow.activeStrategies, [])
  const qaHtml = renderToStaticMarkup(React.createElement(KernelSwimlane, {
    run: { id: 'qa', route: 'direct', status: 'completed', nodes: [{ id: 'q1', stage: 'coordinate', status: 'completed' }], events: [] },
    t: zh,
  }))
  assert.match(qaHtml, /直达 · 1 节点.*本轮复用产物.*contract\.json/s)

  // Single-hop UI update compiles to 2 nodes with artifact edge.
  const uiRun = {
    id: 'ui',
    route: 'delegate',
    status: 'completed',
    ledger: [
      { seq: 1, lane: 'lane-1-presentation', agent: 'coordinator', kind: 'route', status: 'completed', summary: '识别纯样式调整' },
      { seq: 2, lane: 'lane-1-presentation', agent: 'ui-builder', kind: 'ui', status: 'completed', edgeType: 'artifact', summary: '更新视觉布局' },
    ],
    nodes: [],
    events: [],
  }
  const uiModel = buildSwimlane(uiRun, null, zh)
  assert.equal(uiModel.compiledWorkflow.shape, 'single-hop')
  assert.equal(uiModel.compiledWorkflow.steps.length, 2)
  assert.deepEqual(uiModel.compiledWorkflow.reusedArtifacts, ['contract.json', 'tests/expectations.json'])
  assert.equal(uiModel.compiledWorkflow.steps[1].edgeType, 'artifact')

  // Clarify gate pauses at 2 nodes with auto Grill-Me strategy.
  const clarifyRun = {
    id: 'cl',
    route: 'clarify',
    status: 'completed',
    ledger: [
      { seq: 1, lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'analysis', status: 'completed', summary: '识别待定边界' },
      { seq: 2, lane: 'lane-2-clarify', agent: 'product-analyst', kind: 'clarify', status: 'waiting', edgeType: 'ambiguity', summary: '等待用户澄清' },
    ],
    nodes: [],
    events: [],
  }
  const clarifyModel = buildSwimlane(clarifyRun, null, zh)
  assert.equal(clarifyModel.compiledWorkflow.shape, 'clarify-gate')
  assert.equal(clarifyModel.compiledWorkflow.steps.length, 2)
  assert.deepEqual(clarifyModel.compiledWorkflow.activeStrategies, ['grill-me'])
  assert.equal(clarifyModel.compiledWorkflow.steps[1].edgeType, 'ambiguity')

  // Backend-supplied compiledWorkflow is preserved verbatim.
  const backendRun = {
    ...run,
    compiledWorkflow: {
      shape: 'plan-gate',
      activeStrategies: ['plan', 'boost'],
      strategyReasons: ['已有 5 条在途记录且涉及多角色权限变更'],
      reusedArtifacts: ['tests/baseline.json'],
      replans: [{ seq: 2, kind: 'peer-fix', summary: '动态插入', insertedNodes: ['s2'] }],
      steps: [
        { id: 's1', seq: 1, stepOrder: 1, agent: 'coordinator', kind: 'route', status: 'completed', label: '方案评估', summary: '评估影响范围', edgeType: 'dependency', replanInserted: false },
        { id: 's2', seq: 2, stepOrder: 2, agent: 'coordinator', kind: 'plan', status: 'waiting', label: '方案确认闸门', summary: '等待用户确认', edgeType: 'gate', replanInserted: true },
      ],
    },
  }
  const backendModel = buildSwimlane(backendRun, null, zh)
  assert.equal(backendModel.compiledWorkflow.shape, 'plan-gate')
  assert.deepEqual(backendModel.compiledWorkflow.activeStrategies, ['plan', 'boost'])
  assert.deepEqual(backendModel.compiledWorkflow.strategyReasons, ['已有 5 条在途记录且涉及多角色权限变更'])
  assert.deepEqual(backendModel.compiledWorkflow.reusedArtifacts, ['tests/baseline.json'])
  assert.equal(backendModel.compiledWorkflow.steps.length, 2)
  assert.equal(backendModel.compiledWorkflow.steps[1].edgeType, 'gate')
  assert.equal(backendModel.compiledWorkflow.steps[1].replanInserted, true)

  // Legacy run without ledger synthesizes cleanly without fabricating counterexamples.
  const legacy = normalizeBlackboard({
    id: 'old',
    route: 'direct',
    nodes: [{ id: 'n1', stage: 'coordinate', status: 'completed', startedAt: '2026-12-24T00:00:00.000Z', finishedAt: '2026-12-24T00:00:01.000Z' }],
    events: [],
  }, zh)
  assert.equal(legacy.length, 1)
  assert.equal(legacy[0].synthesized, true)
  assert.equal(legacy[0].mismatch, null)
})

test('fetchPerspective uses /api/kernel/:pid/perspective when available, falls back cleanly, and diffs before/after', async () => {
  const { spec } = sampleSpecs()
  const kernel = {
    session: 's1',
    current: spec,
    actors: [{ id: 'member-1', roles: ['member'] }, { id: 'member-2', roles: ['member'] }, { id: 'reviewer-1', roles: ['reviewer'] }],
  }
  const serverSnap = await fetchPerspective({
    projectId: 'p_20261224_abc123',
    kernel,
    target: { entity: 'item', id: 8 },
    zh: true,
    base: (id) => `/api/projects/${id}/requirement-space`,
    api: async (url) => {
      assert.equal(url, '/api/kernel/p_20261224_abc123/perspective')
      return {
        entity: 'item', recordId: 8, rev: 2, version: 2, requestId: 'r2', capturedAt: '2026-12-24T00:01:00.000Z', basis: 'working',
        actors: [
          { id: 'member-1', label: 'Lin', roles: ['member'], visible: true, fields: { title: 'Hello' }, allowedActions: [{ command: 'remove', label: '删除' }], deniedActions: [] },
          { id: 'member-2', label: 'Chen', roles: ['member'], visible: false, fields: null, allowedActions: [], deniedActions: [{ command: 'approve', label: '通过', reason: 'ROLE', rulePath: 'commands.approve' }] },
          { id: '__outsider__', label: '未登记身份', roles: [], isOutsider: true, untested: true, visible: false, fields: null, allowedActions: [], deniedActions: [] },
        ],
      }
    },
  })
  assert.equal(serverSnap.source, 'server')
  assert.equal(serverSnap.rev, 2)
  assert.equal(serverSnap.actors.length, 3)

  const afterSnap = structuredClone(serverSnap)
  afterSnap.rev = 3
  afterSnap.capturedAt = '2026-12-24T00:02:00.000Z'
  afterSnap.actors[1].visible = true
  afterSnap.actors[1].status = 'readable'
  const deltas = diffPerspectives(serverSnap, afterSnap)
  assert.equal(deltas.get('member-2')?.visibilityChanged, true)

  const html = renderToStaticMarkup(React.createElement(KernelPerspectiveMatrix, {
    baseline: serverSnap, latest: afterSnap, onNavigateRule() {}, t: zh,
  }))
  assert.match(html, /记录 #8 多身份视角.*rev 3.*未读回.*可见.*契约未声明群体外角色/s)

  // Fallback when /perspective returns 404.
  const fallbackSnap = await fetchPerspective({
    projectId: 'p_20261224_abc123',
    kernel,
    target: { entity: 'item', id: 8 },
    zh: false,
    base: (id) => `/api/projects/${id}/requirement-space`,
    api: async (url, opts) => {
      if (url.includes('/perspective')) throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' })
      return { status: 'ok', rows: opts.body.actor === 'member-1' ? [{ _id: 8 }] : [] }
    },
  })
  assert.equal(fallbackSnap.source, 'fallback')
  assert.equal(fallbackSnap.actors.find((a) => a.id === 'member-1').visible, true)
  assert.equal(fallbackSnap.actors.some((a) => a.isOutsider && a.untested), true)
})

test('User Mode removes manual mode chips, shows optional strategy hint, and PlanCard defaults countdown off', () => {
  const { spec } = sampleSpecs()
  const baseProps = {
    p: { id: 'p1', drafts: {}, inFlight: { requestId: 'r1', owner: 'start', startedAt: Date.now(), text: '做一个工具',
      requestScope: { session:'s1', actor:'start', working:null, previewRequestId:null } } },
    model: { kernel: { current: spec }, turns: [], steps: [{ key: 'intake' }, { key: 'draft' }], revokeDefault: async () => ({ ok: true }), abortRequest: () => {} },
    t: zh,
    en: false,
  }
  const userHtml = renderToStaticMarkup(React.createElement(KernelConversation, { ...baseProps, developer: false }))
  assert.match(userHtml, /停止生成/)
  assert.match(userHtml, /查看进展（2 步）/)
  assert.doesNotMatch(userHtml, /阶段记录/)
  assert.doesNotMatch(userHtml, /k-thinking-modes|data-mode="grill-me"|data-mode="plan"|data-mode="boost"/)

  const devHtml = renderToStaticMarkup(React.createElement(KernelConversation, { ...baseProps, developer: true }))
  assert.match(devHtml, /阶段记录/)
  assert.match(devHtml, /停止生成/)
  const pendingPlanHtml = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps, p:{ ...baseProps.p, inFlight:{ ...baseProps.p.inFlight, actionKind:'approvePlan' } },
  }))
  assert.match(pendingPlanHtml, /暂停等待/)
  assert.doesNotMatch(pendingPlanHtml, /停止生成/)
  const pausedPlanHtml = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps, p:{ ...baseProps.p, inFlight:{ ...baseProps.p.inFlight, actionKind:'approvePlan', waitPaused:true } },
  }))
  assert.match(pausedPlanHtml, /服务器可能仍在处理，完成后会显示结果/)
  assert.doesNotMatch(pausedPlanHtml, /已停止本地等待/)

  // In User Mode, AI defaults fold into the collapsed understanding-pill capsule and internal strategy hints stay out of user chat.
  const idleTurns = [{
    requestId: 't1',
    status: 'note',
    text: '修改一下规则',
    result: {
      message: '已完成。',
      strategyDecision: { shape: 'dynamic-dag', activeStrategies: ['boost'], reasons: ['涉及多角色规则'] },
    },
  }]
  const idleUser = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    p: { id: 'p1', drafts: {} },
    model: {
      ...baseProps.model,
      turns: idleTurns,
    },
    understandingEntries: resolveTurnUnderstandingEntries({ kernel: baseProps.model.kernel, turns: idleTurns }),
    settings: { showStrategyHintInChat: true },
    developer: false,
  }))
  assert.match(idleUser, /understanding-pill-current.*查看理解/s)
  assert.doesNotMatch(idleUser, /chat-strategy-hint/)

  // In Developer Mode with showStrategyHintInChat enabled, strategy hint renders cleanly; when disabled it is omitted.
  const idleDevWithStrategy = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    p: { id: 'p1', drafts: {} },
    model: {
      ...baseProps.model,
      turns: [{
        requestId: 't1',
        status: 'note',
        text: '修改一下规则',
        result: {
          message: '已完成。',
          strategyDecision: { shape: 'dynamic-dag', activeStrategies: ['boost'], reasons: ['涉及多角色规则'] },
        },
      }],
    },
    settings: { showStrategyHintInChat: true },
    developer: true,
  }))
  assert.match(idleDevWithStrategy, /chat-strategy-hint.*动态编排.*自动启用 Boost.*涉及多角色规则/s)

  const idleClean = renderToStaticMarkup(React.createElement(KernelConversation, {
    ...baseProps,
    p: { id: 'p1', drafts: {} },
    model: {
      ...baseProps.model,
      turns: [{
        requestId: 't1',
        status: 'note',
        text: '修改一下规则',
        result: {
          message: '已完成。',
          strategyDecision: { shape: 'dynamic-dag', activeStrategies: ['boost'], reasons: ['涉及多角色规则'] },
        },
      }],
    },
    settings: { showStrategyHintInChat: false },
    developer: true,
  }))
  assert.doesNotMatch(idleClean, /chat-strategy-hint/)

  // Default PlanCard: NO countdown bar, shows strategyReasons & link to Settings.
  const planHtml = renderToStaticMarkup(React.createElement(KernelPlanCard, {
    pendingPlan: {
      planId: 'plan-1',
      activeStrategies: ['plan', 'boost'],
      strategyReasons: ['已有 5 条在途记录且涉及多角色规则变更'],
      proposal: {
        title: '新增审核流',
        lane: 'lane-4-structural',
        summary: '按角色分离提交与审核权限。',
        modules: [{ id: 'item', label: '记录模块', changes: ['新增审核动作'], preserved: ['保留作者删除权限'] }],
        risks: ['旧数据默认保持待审状态'],
        steps: ['更新契约', '执行独立验证'],
      },
    },
    busy: false,
    autoContinue: false,
    countdownSec: 5,
    onOpenSettings: () => {},
    onApprove: () => {},
    onDiscard: () => {},
    t: zh,
  }))
  assert.match(planHtml, /自动启用 Plan.*自动启用 Boost.*新增审核流.*已有 5 条在途记录且涉及多角色规则变更.*记录模块.*保留作者删除权限.*确认并执行.*放弃方案.*在设置中开启自动倒计时/s)
  assert.doesNotMatch(planHtml, /plan-countdown-bar/)

  // Enabled autoContinue shows countdown bar with Pause button.
  const autoPlanHtml = renderToStaticMarkup(React.createElement(KernelPlanCard, {
    pendingPlan: { planId: 'plan-2', proposal: { title: '结构变更' } },
    busy: false,
    autoContinue: true,
    countdownSec: 10,
    onApprove: () => {},
    onDiscard: () => {},
    t: zh,
  }))
  assert.match(autoPlanHtml, /plan-countdown-bar.*10 秒后自动继续执行.*暂停/s)
})

test('KernelModuleGraph renders per-module SVG sub-graphs with server preference and client fallback', () => {
  const { previous, spec } = sampleSpecs()
  const vm = resolveVisualModel({ kernel: { current: spec }, spec, previous, zh: true })
  assert.ok(vm.moduleGraphs?.modules?.length >= 1)
  const mod = vm.moduleGraphs.modules[0]
  assert.ok(mod.nodes.some((n) => n.kind === 'role'))
  assert.ok(mod.nodes.some((n) => n.kind === 'command'))
  assert.ok(mod.edges.length > 0)
  const graphHtml = renderToStaticMarkup(React.createElement(KernelModuleGraph, {
    moduleGraphs: vm.moduleGraphs,
    onToggleMatrix: () => {},
    matrixVisible: false,
    t: zh,
  }))
  assert.match(graphHtml, /模块关系图.*切换矩阵表格.*role="button"/s)

  const blocked = finishSubmission(
    { id: 'p1', drafts: { start: {} }, inFlight: { requestId: 'r1', owner: 'start', detached: true } },
    { requestId: 'r1', owner: 'start', detached: true },
    { requestId: 'r1', status: 'blocked', result: { unimplemented: { code: 'BUSINESS_REGRESSION' } } },
    null,
  )
  assert.equal(blocked.error, 'BUSINESS_REGRESSION')
  assert.equal(blocked.inFlight, null)
})
