// Isolated Chrome verification: pure Kernel sidebar (0 fake demos), Thinking Modes,
// KernelPlanCard, KernelModuleGraph, real blocked revokeDefault, 2-tab Collaboration,
// Perspective Matrix, AND light+dark colorScheme at 1280x800 and 1440x900.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const studio = resolve(import.meta.dirname, '..')
let browser, clientScript
const assets = new Map()

before(async () => {
  const [entry, bundled, client] = await Promise.all([
    readFile(join(studio, 'index.html'), 'utf8'),
    build({
      absWorkingDir: studio,
      entryPoints: ['src/main.jsx'],
      outdir: 'assets',
      format: 'esm',
      splitting: true,
      bundle: true,
      write: false,
      jsx: 'automatic',
      loader: { '.woff2': 'dataurl' },
    }),
    readFile(join(studio, '../kernel/client/aisep-client.js'), 'utf8'),
  ])
  clientScript = client
  for (const { path, contents } of bundled.outputFiles) {
    assets.set('/assets/' + basename(path), {
      type: path.endsWith('.css') ? 'text/css' : 'application/javascript',
      contents,
    })
  }
  assets.set('/', {
    type: 'text/html; charset=utf-8',
    contents: entry
      .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
      .replace('/src/main.jsx', '/assets/main.js'),
  })
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  })
})

after(async () => browser?.close())

function mockProject({ blockRevoke = false, includePlan = false } = {}) {
  const pid = 'p_20261224_batch2'
  const contract = {
    version: 'rdl-k/1',
    roles: ['member', 'reviewer'],
    entities: [{ id: 'item', fields: [{ id: 'title', type: 'text', required: true }, { id: 'status', type: 'enum', values: ['pending', 'published'] }] }],
    sources: [{ id: 's1', text: '成员提交后审核通过才能公开' }],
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
  const labels = {
    roles: { member: '成员', reviewer: '审核员' },
    entities: { item: '记录' },
    commands: { create: '提交', approve: '通过' },
    queries: { list: '列表' },
    fields: { 'item.status': '状态' },
    values: { 'item.status.pending': '待审', 'item.status.published': '已公开' },
  }
  let revocationRequested = false
  let pendingPlan = includePlan
    ? {
        planId: 'plan-b2',
        proposal: {
          title: '增加审核拒绝说明',
          lane: 'lane-4-structural',
          summary: '允许审核员填写退回原因，成员可查看并重新提交。',
          modules: [{ id: 'item', label: '记录模块', changes: ['新增退回原因字段'], preserved: ['保留公开列表可见性规则'] }],
          risks: ['旧退回记录默认无原因说明'],
          steps: ['更新契约', '运行独立验证'],
        },
      }
    : null
  const revoked = []
  const planActions = []
  const perspectiveCalls = []
  const conversations = []
  const kernel = () => ({
    session: 'sess-b2',
    working: { revision: 1, hash: 'a'.repeat(64) },
    actors: [{ id: 'member-1', roles: ['member'] }, { id: 'member-2', roles: ['member'] }, { id: 'reviewer-1', roles: ['reviewer'] }],
    history: [],
    pendingPlan,
    current: {
      number: 1,
      request: 'req-1',
      contract,
      labels,
      changes: [],
      aiDefaults: [{ id: 'def-nonempty', label: '禁止空标题', summary: '提交时自动校验标题非空', ruleRefs: ['commands.create'], reversible: true, active: true }],
      verification: { aligned: true, passed: 2, total: 2, disagreements: [], actions: [{ group: 'commands', id: 'create', role: 'member', success: 1 }] },
    },
    ...(revocationRequested && { preview: {
      number: 1, request: 'remove-default-preview', contract, labels, changes: [], visibility: [], actionImpact: [], stepCount: 1,
      aiDefaults: [{ id: 'def-nonempty', label: '禁止空标题', summary: '提交时自动校验标题非空',
        ruleRefs: ['commands.create'], reversible: true, active: true, revocationRequested: true }],
    } }),
  })
  const turns = [{ requestId: 'req-1', initial: true, status: 'prototype', text: '做一个审核流', result: { message: '已准备第一版。' } }]
  const runs = [{
    id: 'run-b2',
    kind: 'turn',
    requestId: 'req-1',
    lane: 'lane-4-structural',
    status: 'completed',
    startedAt: '2026-12-24T00:00:00.000Z',
    finishedAt: '2026-12-24T00:00:08.000Z',
    ledger: [
      { seq: 1, lane: 'lane-3-local-rule', agent: 'coordinator', kind: 'route', status: 'completed', startedAt: '2026-12-24T00:00:00.000Z', finishedAt: '2026-12-24T00:00:01.000Z', durationMs: 1000, summary: '尝试局部更新' },
      { seq: 2, lane: 'lane-4-structural', agent: 'coordinator', kind: 'escalation', status: 'completed', escalatedFrom: 'lane-3-local-rule', startedAt: '2026-12-24T00:00:01.000Z', finishedAt: '2026-12-24T00:00:02.000Z', durationMs: 1000, summary: '自动升级为结构变更' },
      { seq: 3, lane: 'lane-4-structural', agent: 'expectation-verifier', kind: 'counterexample', status: 'failed', startedAt: '2026-12-24T00:00:02.000Z', finishedAt: '2026-12-24T00:00:04.000Z', durationMs: 2000, summary: '审核前同角色可见性不符', mismatch: { expected: '0 rows', actual: '1 row', ruleRef: 'queries.list' } },
      { seq: 4, lane: 'lane-4-structural', agent: 'contract-author', kind: 'peer-fix', status: 'completed', refs: ['#3'], startedAt: '2026-12-24T00:00:04.000Z', finishedAt: '2026-12-24T00:00:08.000Z', durationMs: 4000, tokens: 940, summary: '收紧查询条件后复验通过' },
    ],
    nodes: [
      { id: 'n1', stage: 'coordinate', executor: 'kernel', status: 'completed', startedAt: '2026-12-24T00:00:00.000Z', finishedAt: '2026-12-24T00:00:01.000Z' },
      { id: 'n2', stage: 'verify', executor: 'kernel', status: 'completed', dependsOn: ['n1'], startedAt: '2026-12-24T00:00:02.000Z', finishedAt: '2026-12-24T00:00:04.000Z' },
    ],
    events: [
      { type: 'node-start', nodeId: 'n1', at: '2026-12-24T00:00:00.000Z' },
      { type: 'node-end', nodeId: 'n1', status: 'completed', at: '2026-12-24T00:00:01.000Z' },
      { type: 'node-start', nodeId: 'n2', at: '2026-12-24T00:00:02.000Z' },
      { type: 'node-end', nodeId: 'n2', status: 'completed', at: '2026-12-24T00:00:04.000Z' },
    ],
  }]
  const frameHtml = `<!doctype html><html><body><div id="record-8" data-aisep-entity="item" data-aisep-id="8"><p>测试条目 #8</p></div>
    <script>${clientScript}</script><script>window.parent.postMessage({type:'aisep:form-ready'},'*')</script></body></html>`
  return {
    pid,
    revoked,
    planActions,
    perspectiveCalls,
    conversations,
    revokeDefault(body) {
      revoked.push(body.defaultId)
      if (blockRevoke) {
        return {
          turn: {
            requestId: body.requestId,
            status: 'blocked',
            result: { unimplemented: { code: 'BUSINESS_REGRESSION' } },
          },
        }
      }
      revocationRequested = true
      turns.push({ requestId: 'remove-default-preview', status: 'note', text: '请求关闭默认项', result: {} })
      return { kernel: kernel(), turn: { requestId: body.requestId, status: 'note', result: {} } }
    },
    handlePlan(body) {
      planActions.push(body)
      pendingPlan = null
      return { kernel: kernel(), turn: { requestId: body.requestId, status: 'prototype', result: {} } }
    },
    kernel,
    turns,
    runs,
    frameHtml,
  }
}

async function startServer(mock) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    let body = {}
    if (req.method === 'POST') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    }
    if (url.pathname === '/api/projects') {
      return json({ projects: [{ id: mock.pid, title: 'Batch 2 演示', trialBackend: 'kernel', updatedAt: '2026-12-24T00:00:00.000Z' }] })
    }
    if (url.pathname === `/api/projects/${mock.pid}/requirement-space/workbench`) return json({ kernel: mock.kernel() })
    if (url.pathname === `/api/projects/${mock.pid}/requirement-space/conversation`) {
      if (url.searchParams.get('orchestration') === '1') return json({ runs: mock.runs })
      if (url.searchParams.get('progress')) return json({ running: false, steps: [] })
      if (req.method === 'POST') {
        mock.conversations.push(body)
        return json({ turn: { requestId: body.requestId, status: 'prototype', result: { message: '已收到。' } } })
      }
      return json({ turns: mock.turns })
    }
    if (url.pathname === `/api/projects/${mock.pid}/requirement-space/kernel-frame`) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(mock.frameHtml)
      return
    }
    if (url.pathname === `/api/kernel/${mock.pid}/revoke-default` && req.method === 'POST') {
      return json(mock.revokeDefault(body))
    }
    if (url.pathname === `/api/kernel/${mock.pid}/plan` && req.method === 'POST') {
      return json(mock.handlePlan(body))
    }
    if (url.pathname === `/api/kernel/${mock.pid}/perspective` && req.method === 'POST') {
      mock.perspectiveCalls.push(body)
      return json({
        entity: body.entity, recordId: body.recordId, rev: 1, version: 1, requestId: 'req-1',
        capturedAt: '2026-12-24T00:05:00.000Z', basis: body.basis,
        actors: [
          { id: 'member-1', label: '林夏', roles: ['member'], visible: true, fields: { title: '测试条目 #8', status: 'pending' }, allowedActions: [], deniedActions: [{ command: 'approve', label: '通过', reason: 'ROLE', rulePath: 'commands.approve' }] },
          { id: 'member-2', label: '陈晨', roles: ['member'], visible: false, fields: null, allowedActions: [], deniedActions: [{ command: 'approve', label: '通过', reason: 'ROLE', rulePath: 'commands.approve' }] },
          { id: 'reviewer-1', label: '周宁', roles: ['reviewer'], visible: true, fields: { title: '测试条目 #8', status: 'pending' }, allowedActions: [{ command: 'approve', label: '通过' }], deniedActions: [] },
          { id: '__outsider__', label: '群体外身份', roles: [], isOutsider: true, untested: true, visible: false, fields: null, allowedActions: [], deniedActions: [] },
        ],
      })
    }
    if (url.pathname === `/api/projects/${mock.pid}/requirement-space/kernel` && req.method === 'POST') {
      if (body.method === 'select') {
        return json({ actor: body.actor, session: body.session, revision: 1, entity: body.entity, id: body.id, rev: 1, binding: 'b-8', quote: '记录 #8' })
      }
      return json({ status: 'ok', rows: [] })
    }
    const asset = assets.get(url.pathname)
    res.writeHead(asset ? 200 : 404, asset && { 'content-type': asset.type })
    res.end(asset?.contents)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { server, origin: `http://127.0.0.1:${server.address().port}` }
}

function rgbLum(cssColor) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cssColor || '')
  if (!m) return null
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])]
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

for (const colorScheme of ['light', 'dark']) {
  test(`Chrome (${colorScheme}) verifies the current plan, defaults, module graph, execution and observations at both desktop sizes`, { timeout: 60000 }, async (t) => {
    const mock = mockProject({ includePlan: true })
    const { server, origin } = await startServer(mock)
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme, serviceWorkers: 'block' })
    const errors = []
    t.after(async () => {
      await context.close()
      await new Promise((done) => server.close(done))
      assert.deepEqual(errors, [])
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('pageerror', (err) => errors.push(err.stack || err.message))

    await page.goto(`${origin}/?project=${mock.pid}`)

    // 1. Pure Kernel sidebar: ZERO fake 样例 projects!
    await page.locator('.sidebar .projects button').first().waitFor()
    assert.equal(await page.locator('.sidebar .k-example').count(), 0)
    assert.equal(await page.getByText(/琴房预约|折扣计算器|班级留言板/).count(), 0)

    // 2. Clean composer (no manual thinking mode chips or slash overrides)
    assert.equal(await page.locator('.k-thinking-modes').count(), 0)
    const composer = page.getByRole('textbox', { name: '对话', exact: true })
    await composer.fill('增加审批备注')
    await page.getByRole('button', { name: '发送', exact: true }).click()
    await page.waitForFunction(() => true)
    assert.equal(mock.conversations.at(-1)?.thinkingMode, undefined)

    // 3. PlanConfirmCard: default NO countdown, settings link opens execution settings, note expand, approve with note
    const planCard = page.getByTestId('kernel-plan-card')
    await planCard.waitFor()
    assert.equal(await page.getByTestId('plan-countdown-bar').count(), 0)
    await page.getByTestId('plan-open-settings').click()
    await page.getByTestId('settings-modal').waitFor()
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await page.getByTestId('settings-modal').waitFor({ state: 'detached' })
    await page.getByTestId('plan-note-toggle').click()
    await planCard.locator('textarea').fill('保留原有作者删除权限')
    await page.getByTestId('plan-approve').click()
    await planCard.waitFor({ state: 'detached' })
    assert.equal(mock.planActions[0].action, 'approve')
    assert.equal(mock.planActions[0].planId, 'plan-b2')
    assert.equal(mock.planActions[0].note, '保留原有作者删除权限')

    // 4. A close request opens a preview; it does not change the adopted rule.
    await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
    const overview = page.getByTestId('project-understanding-view')
    const defaults = overview.locator('.ku-defaults')
    await defaults.locator('summary').click()
    await defaults.getByText('禁止空标题').waitFor()
    await defaults.getByRole('button', { name: '请求关闭', exact: true }).click()
    await overview.waitFor({ state: 'detached' })
    try {
      await page.getByText('已提出关闭请求，请核对预览后决定是否采用。', { exact: true }).waitFor()
    } catch (error) {
      t.diagnostic(JSON.stringify({ revoked: mock.revoked, preview: Boolean(mock.kernel().preview), errors,
        url: page.url(), html: (await page.locator('body').innerHTML()).slice(0, 1000),
        visible: (await page.locator('body').innerText()).slice(-2500) }))
      throw error
    }
    assert.deepEqual(mock.revoked, ['def-nonempty'])
    assert.equal(mock.kernel().current.aiDefaults[0].active, true)
    assert.equal(mock.kernel().preview.aiDefaults[0].revocationRequested, true)

    // 5. Developer specification: modular graph, matrix and state transitions.
    await page.getByTestId('open-profile-settings').click()
    await page.locator('[data-role-choice="developer"]').click()
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await page.getByRole('tab', { name: '规格', exact: true }).click()
    await page.getByRole('button', { name: /^查看本轮理解/u }).click()
    // The recorded execution belongs to the first round, not the new preview.
    await page.getByRole('combobox', { name: '查看需求轮次' }).selectOption({ index: 0 })
    const modGraph = page.getByTestId('kernel-module-graph')
    await modGraph.waitFor()
    assert.equal(await page.getByRole('region', { name: '角色与权限矩阵', exact: true }).count(), 0)
    await modGraph.locator('.kmg-node').first().click()
    await modGraph.locator('.kvr-drawer').waitFor()
    await page.getByTestId('toggle-rule-matrix').click()
    const matrix = page.getByRole('region', { name: '角色与权限矩阵', exact: true })
    await matrix.waitFor()
    await page.getByRole('region', { name: '对象状态流转', exact: true }).locator('.ksd-svg').waitFor()
    const rulesOverflow = await page.locator('.kw-view:not([hidden])').evaluate((el) => el.scrollWidth - el.clientWidth)
    assert.ok(rulesOverflow <= 1, `Visual rules overflowed (${colorScheme}) by ${rulesOverflow}px`)

    // 6. Actual execution dependency graph, node details and three disclosures.
    await page.getByRole('tab', { name: '执行', exact: true }).click()
    const topology = page.getByRole('region', { name: '任务依赖图', exact: true })
    await topology.waitFor()
    assert.equal(await topology.locator('[data-graph-node]').count(), 2)
    assert.equal(await topology.locator('[data-edge="dependency"]').count(), 1)
    if (colorScheme === 'dark') {
      const bg = await topology.locator('.collab-node').first().evaluate((el) => getComputedStyle(el).backgroundColor)
      const lum = rgbLum(bg)
      assert.ok(lum !== null && lum < 0.35, `Dark mode workflow node card background too bright: ${bg} (lum=${lum})`)
    }
    const assertNoCardOverflow = async (label) => {
      const viewOverflow = await page.locator('.kw-view:not([hidden])').evaluate((el) => el.scrollWidth - el.clientWidth)
      assert.ok(viewOverflow <= 1, `Swimlane view overflowed (${colorScheme}) at ${label} by ${viewOverflow}px`)
    }
    await assertNoCardOverflow('1280x800')
    await page.setViewportSize({ width: 1440, height: 900 })
    await assertNoCardOverflow('1440x900')
    await page.setViewportSize({ width: 1280, height: 800 })

    await topology.locator('[data-graph-node="n2"]').click()
    await page.locator('.collab-inspector').waitFor()
    assert.equal(await page.locator('.collab-disclosure').count(), 3)

    // 7. Developer View 3 — Unified Observation Table + Perspective Matrix
    await page.getByRole('tab', { name: '原型', exact: true }).click()
    const obsPanel = page.locator('.ko-panel')
    await obsPanel.locator('summary').click()
    await obsPanel.getByRole('button', { name: '选择记录', exact: true }).click()
    const record = page.frameLocator('iframe[data-kernel-frame]').locator('[data-aisep-id="8"][tabindex="0"]')
    await record.waitFor()
    await record.locator('p').click()
    await obsPanel.getByRole('button', { name: '视角矩阵', exact: true }).click()
    await obsPanel.getByRole('region', { name: '多身份视角矩阵', exact: true }).waitFor()
    // Unified store means baseline button updated immediately even when Perspectives clicked first!
    assert.match(await obsPanel.locator('.ko-check').innerText(), /再次核对/)
    assert.equal(mock.perspectiveCalls.length, 1)
  })
}

test('blocked revokeDefault goes through inFlight and NEVER toasts success', { timeout: 30000 }, async (t) => {
  const mock = mockProject({ blockRevoke: true })
  const { server, origin } = await startServer(mock)
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const errors = []
  t.after(async () => {
    await context.close()
    await new Promise((done) => server.close(done))
    assert.deepEqual(errors, [])
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(`${origin}/?project=${mock.pid}`)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  const defaults = page.getByTestId('project-understanding-view').locator('.ku-defaults')
  await defaults.locator('summary').click()
  await defaults.getByRole('button', { name: '请求关闭', exact: true }).click()
  await page.locator('.k-error').waitFor()
  const body = await page.locator('body').innerText()
  assert.doesNotMatch(body, /已关闭该 AI 默认项/)
  assert.match(body, /未能关闭该默认规则|未通过保持检查/)
  assert.deepEqual(mock.revoked, ['def-nonempty'])
  assert.equal(mock.kernel().current.aiDefaults[0].active, true)
})
