import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const studio = resolve(import.meta.dirname, '..')
const screenshots = process.env.AISEP_D_SCREENSHOTS && resolve(process.env.AISEP_D_SCREENSHOTS)

test('developer follows a request through specification, actual recorded execution and delivery', { timeout: 120_000 }, async (t) => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-developer-d-'))
  const policyPath = join(temp.path, 'runtime-policy.json')
  const policyUrl = pathToFileURL(resolve(studio, '../server/policy.mjs')).href
  const originalDeclaration = "export const RUNTIME_POLICY_PATH = path.join(SERVER_DIR, 'runtime-policy.json');"
  let redirectedPolicy = false
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context)
      if (url !== policyUrl) return result
      const source = result.source.toString()
      assert.ok(source.includes(originalDeclaration), 'policy module layout changed; refuse to use the real policy')
      redirectedPolicy = true
      return { ...result, source: source.replace(originalDeclaration, `export const RUNTIME_POLICY_PATH = ${JSON.stringify(policyPath)};`) }
    },
  })
  t.after(() => hook.deregister())
  const [{ studioKernel }, { ids, original, answer, seedLibrary, postJson, journal }, { beginKernelRun }] = await Promise.all([
    import('../local/kernel-service.mjs'), import('../../kernel/test/kernel-library-fixture.mjs'),
    import('../../server/core/kernel-orchestration.mjs'),
  ])
  assert.ok(redirectedPolicy)
  writeFileSync(policyPath, JSON.stringify({ skills: [{ id: 'fixture-skill', name: '隔离测试技能',
    nameEn: 'Test fixture skill', kind: 'document', enabled: true, description: '仅用于隔离验收。' }] }))
  let modelCalls = 0
  const modelClient = { model: 'fixture-model', async chat() {
    modelCalls++
    return { content: JSON.stringify({ turn: { reply: '当前规则允许本人登记最多 10 件。' } }), usage: { total_tokens: 31 } }
  } }
  // Passing options explicitly avoids the launcher's .env reader. The real
  // policy route uses its normal implementation with a disposable policy path.
  const live = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', newTrialBackend: 'kernel',
    loadEnv: false, env: {}, orchestration: true }, modelClient, orchestration: true })
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(({ path, contents }) => ['/assets/' + basename(path), contents]))
  const document = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  const server = createServer((req, res) => live.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(document)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { await live.close(); await new Promise((done) => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const { project } = await postJson(origin + '/api/projects', { title: '开发者视图隔离验收' }).then((response) => response.json())
  const fixture = seedLibrary(join(temp.path, 'projects', project.id))
  fixture.turns.push(
    { requestId: 'archived-only', status: 'note', text: '旧版排版记录。', workSteps: [{ key: 'drawing' }] },
    { requestId: 'missing-run', status: 'note', text: '没有运行记录的请求。' },
  )
  journal(fixture)
  const { api, finish } = beginKernelRun(fixture.directory, { requestId: ids.adopted, kind: 'turn', mode: 'simulated',
    strategyDecision: { source: 'model', shape: 'direct', activeStrategies: [], reasons: ['测试记录的策略理由'] } })
  api.decide({ route: 'graph', source: 'model', reason: 'PARALLEL_CHECK', method: 'explore' })
  const first = api.start({ stage: 'contract', executor: 'model', model: 'fixture-model' })
  api.end(first, { status: 'completed', artifact: 'contract.json', tokens: 831 })
  const second = api.start({ stage: 'verify', executor: 'kernel', dependsOn: [first] })
  api.end(second, { status: 'completed', artifact: 'replay.json' })
  finish('completed')

  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN',
    colorScheme: 'light', serviceWorkers: 'block' })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors = [], writes = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() !== 'GET') writes.push({ method: request.method(), path: url.pathname,
      action: request.postDataJSON()?.method })
  })
  const shot = async (name) => {
    if (!screenshots) return
    mkdirSync(screenshots, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(screenshots, name), animations: 'disabled' })
  }
  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const switchRole = async (role) => {
    await page.getByTestId('open-profile-settings').click()
    await page.locator(`[data-role-choice="${role}"]`).click()
    await page.getByRole('button', { name: '关闭设置' }).click()
  }
  await page.goto(`${origin}/?qa&project=${project.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.getByRole('heading', { name: '用品登记' }).waitFor()
  assert.equal(await page.getByTestId('right-tab-blueprint').count(), 0)
  const field = frame.getByRole('spinbutton')
  await field.fill('7')
  const chatDraft = page.locator('.composer textarea')
  await chatDraft.fill('保留的对话草稿')
  await switchRole('developer')
  assert.deepEqual(await page.getByRole('tablist', { name: '开发者工作区' }).getByRole('tab').allTextContents(), ['原型', '规格', '执行', '交付'])
  await tab('规格').click()
  const request = page.getByRole('region', { name: '本轮请求与依据' })
  await request.getByText(original, { exact: true }).waitFor()
  await request.getByText(answer, { exact: true }).waitFor()
  await shot('01-specification-1440.png')
  await page.getByText('查看完整规约与规则').click()
  const tuple = page.getByTestId('tuple8-dsl-dashboard')
  await tuple.getByText('记录的诊断缺口 0 项').waitFor()
  assert.equal(await tuple.getByText(/编译通过|自动采集|可执行验证/u).count(), 0)
  await page.getByTestId('tuple8-card-K').click()
  await page.getByTestId('tuple8-detail-K').getByText('当前版本未记录质量契约。判断 K 是否达标需要在目标实现和运行条件下测量。').waitFor()
  await page.getByTestId('tuple8-card-A').click()
  await page.getByTestId('tuple8-detail-A').getByRole('heading', { name: /验收规范与场景/u }).waitFor()
  await page.getByTestId('tuple8-card-I').click()
  await page.getByTestId('tuple8-detail-I').getByRole('heading', { name: /全局不变量/u }).waitFor()
  await page.getByTestId('tuple8-card-C').click()
  await request.getByRole('button', { name: '知识与依据' }).click()
  const knowledge = page.getByRole('region', { name: '知识库', exact: true })
  await knowledge.getByText(answer, { exact: true }).first().waitFor()
  await knowledge.getByText('本轮无可核对的逐条引用。').count()
  await page.getByRole('button', { name: '返回可执行契约' }).click()
  await request.getByRole('button', { name: '变更对照' }).click()
  await page.getByRole('region', { name: '变更对照' }).waitFor()
  await page.getByRole('button', { name: '返回可执行契约' }).click()
  await request.getByRole('button', { name: '执行记录' }).click()
  await page.locator(`[data-graph-node="${second}"]`).waitFor()
  assert.equal(await page.locator('[data-edge="dependency"]').count(), 1)
  await page.getByText('模拟运行', { exact: true }).waitFor()
  await page.getByText('模型建议', { exact: true }).first().waitFor()
  await page.getByText('记录范围').click()
  await page.getByText('连线表示记录的依赖或调用，不代表消息交接或独立验收。').waitFor()
  await page.getByText('记录的策略选择').click()
  await page.getByText('测试记录的策略理由').waitFor()
  assert.equal(await page.getByTestId('swarm-animation-canvas').count(), 0)
  await page.locator(`[data-graph-node="${first}"]`).click()
  await page.getByRole('complementary', { name: '节点详情' }).getByText('831 tokens').waitFor()
  await shot('02-execution-1440.png')
  await page.getByRole('button', { name: '查看同轮原话' }).first().click()
  await page.getByRole('region', { name: '需求理解' }).waitFor()
  await tab('执行').click()
  await page.locator(`[data-graph-node="${first}"]`).waitFor()

  await page.getByLabel('开发者配置', { exact: true }).click()
  await page.getByRole('button', { name: '系统策略', exact: true }).click()
  const policy = page.getByRole('region', { name: '系统策略维护' })
  const triage = policy.getByRole('switch', { name: '前置分诊配置' })
  await triage.waitFor()
  assert.match(await policy.textContent(), /尚无使用这两项的证据/u)
  const before = await triage.getAttribute('aria-checked')
  await triage.click()
  await policy.getByRole('button', { name: '保存配置' }).click()
  await policy.getByRole('button', { name: '已同步' }).waitFor()
  assert.equal(JSON.parse(readFileSync(policyPath, 'utf8')).routing.enablePreTriage, before !== 'true')
  await policy.getByRole('button', { name: '刷新' }).click()
  assert.equal(await triage.getAttribute('aria-checked'), before === 'true' ? 'false' : 'true')
  await page.getByLabel('开发者配置', { exact: true }).click()
  await page.getByRole('button', { name: '知识与技能', exact: true }).click()
  await knowledge.getByRole('button', { name: '内置技能 (Skills)' }).click()
  const skill = knowledge.getByTestId('developer-skills-manager').getByRole('checkbox', { name: '启用' })
  await skill.waitFor()
  await page.route('**/api/system-policy', (route) => route.request().method() === 'PUT'
    ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"TEST_FAILURE"}' }) : route.fallback())
  await skill.uncheck()
  await knowledge.getByText('保存失败，请稍后重试。').waitFor()
  assert.equal(await skill.isChecked(), true)
  await page.unroute('**/api/system-policy')
  await skill.uncheck()
  await knowledge.getByText('技能状态已保存；实际调用请查看运行记录。').waitFor()
  assert.equal(JSON.parse(readFileSync(policyPath, 'utf8')).skills[0].enabled, false)
  await tab('交付').click()
  await page.getByRole('region', { name: '代码与交付' }).waitFor()
  const plan = page.getByTestId('module-bc-workflow-card')
  await plan.getByText('当前已采用版的交付计划预览').waitFor()
  assert.equal(await plan.locator('details').getAttribute('open'), null)
  await plan.getByText('当前已采用版的交付计划预览').click()
  await plan.getByText('按当前已采用规格即时编排，展示计划和候选方法；不能证明任务已执行或验收通过。实际运行请查看执行记录。').waitFor()
  await plan.getByText('当前已采用版的交付计划预览').click()
  await page.getByText('所选修订暂无匹配的本机导出包。').waitFor()
  await shot('03-delivery-1440.png')
  await page.setViewportSize({ width: 1280, height: 800 })
  await tab('规格').click()
  await request.getByText(original, { exact: true }).waitFor()
  await shot('04-specification-1280.png')
  await tab('规格').press('ArrowRight')
  assert.equal(await tab('执行').getAttribute('aria-selected'), 'true')
  await page.locator(`[data-graph-node="${first}"]`).waitFor()
  await shot('05-execution-1280.png')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  const configSummary = page.getByLabel('开发者配置', { exact: true })
  await configSummary.focus()
  await configSummary.press('Enter')
  assert.equal(await page.getByRole('button', { name: '系统策略', exact: true }).isVisible(), true)
  await configSummary.press('Escape')
  assert.equal(await page.getByRole('button', { name: '系统策略', exact: true }).isVisible(), false)
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name: '外观与语言' }).click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByRole('button', { name: 'Close settings' }).click()
  assert.deepEqual(await page.getByRole('tablist', { name: 'Developer workspace' }).getByRole('tab').allTextContents(),
    ['Prototype', 'Specification', 'Execution', 'Delivery'])
  await tab('Specification').click()
  await page.getByRole('region', { name: 'Request and evidence' }).getByText(original, { exact: true }).waitFor()
  await page.getByRole('region', { name: 'Request and evidence' }).getByText(answer, { exact: true }).waitFor()
  await shot('08-specification-1280-en.png')
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name: 'Appearance & Language' }).click()
  await page.getByRole('button', { name: '简体中文', exact: true }).click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  await tab('原型').click()
  assert.equal(await field.inputValue(), '7')
  assert.equal(await chatDraft.inputValue(), '保留的对话草稿')
  await switchRole('user')
  assert.equal(await page.getByRole('tablist', { name: '开发者工作区' }).count(), 0)
  assert.equal(await field.inputValue(), '7')
  assert.equal(modelCalls, 0)
  assert.deepEqual(errors, [])

  // A response for the adopted contract must not be attached to another
  // selected revision, even if the server returns a different compiled plan.
  await page.route('**/requirement-space/delivery', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.deliveryWorkflow.provenance.contractHash = 'different-contract'
    await route.fulfill({ response, json: body })
  })
  const responseArrived = page.waitForResponse('**/requirement-space/delivery', { timeout: 10_000 })
  await page.goto(`${origin}/?qa&project=${project.id}&view=delivery`)
  await responseArrived
  await page.getByText('实际导出包').waitFor()
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.getByTestId('module-bc-workflow-card').count(), 0)
  await page.unroute('**/requirement-space/delivery')

  await page.goto(`${origin}/?qa&project=${project.id}&view=knowledge`)
  await page.getByRole('region', { name: '知识库', exact: true }).waitFor()
  assert.equal(await tab('规格').getAttribute('aria-selected'), 'true')
  await page.goto(`${origin}/?qa&project=${project.id}&view=policy`)
  await page.getByRole('region', { name: '系统策略维护' }).waitFor()
  assert.equal(await tab('规格').getAttribute('aria-selected'), 'true')

  // A deep link to an old round must not invent a topology or borrow a newer run.
  await page.goto(`${origin}/?qa&project=${project.id}&view=collaboration&request=archived-only`)
  await page.getByRole('heading', { name: '历史阶段' }).waitFor()
  await page.getByText('归档只记录阶段，无法判断并行或依赖。').waitFor()
  assert.equal(await page.locator('[data-graph-node]').count(), 0)
  assert.equal(await page.getByTestId('swarm-animation-canvas').count(), 0)
  await shot('06-archive-1280.png')
  await page.goto(`${origin}/?qa&project=${project.id}&view=collaboration&request=missing-run`)
  await page.getByRole('region', { name: '协作记录' }).getByRole('status').filter({ hasText: '这一轮暂无运行记录' }).waitFor()
  assert.equal(await page.locator('[data-graph-node]').count(), 0)

  // Exercise a real Studio request and recorder with an explicitly stubbed model.
  const endpoint = `${origin}/api/projects/${project.id}/requirement-space/conversation`
  const response = await postJson(endpoint, { requestId: 'isolated-question', intent: 'question', text: '现在一笔最多能登记几件？' })
  assert.equal(response.status, 200)
  assert.equal(modelCalls, 1)
  await page.goto(`${origin}/?qa&project=${project.id}&view=collaboration&request=isolated-question`)
  await page.getByText('31 tokens', { exact: true }).first().waitFor()
  assert.equal(await page.getByTestId('swarm-animation-canvas').count(), 0)
  await shot('07-recorded-request-1280.png')

  // Delivery task results are registered after the Harness returned. The
  // recorder's timestamps are not execution intervals, even if they overlap.
  const delivery = beginKernelRun(fixture.directory, { requestId: 'delivery-result', kind: 'delivery', mode: 'simulated' })
  delivery.api.ledger({ agent: 'delivery-orchestrator', kind: 'workflow-wave', status: 'completed',
    summary: 'Module B 选型 原型先行，Module C 编译 2 任务 / 1 波次' })
  const taskOne = delivery.api.start({ stage: 'module-c-task', label: '任务结果一', executor: 'tool' })
  const taskTwo = delivery.api.start({ stage: 'module-c-task', label: '任务结果二', executor: 'tool' })
  delivery.api.end(taskOne, { status: 'completed' })
  delivery.api.end(taskTwo, { status: 'completed' })
  delivery.api.ledger({ agent: 'coding-harness', kind: 'workflow-wave', status: 'completed', nodeId: taskOne,
    durationMs: 1850, summary: 'Harness 返回的任务结果' })
  delivery.finish('completed')
  const deliveryRuns = await fetch(`${origin}/api/projects/${project.id}/requirement-space/conversation?orchestration=1`).then((r) => r.json())
  const deliveryRun = deliveryRuns.runs.find((run) => run.requestId === 'delivery-result')
  await page.goto(`${origin}/?qa&project=${project.id}&view=collaboration&run=${deliveryRun.id}`)
  await page.locator(`[data-graph-node="${taskOne}"]`).click()
  await page.getByText('记录范围').click()
  await page.getByText('部分交付任务只记录了结果登记时间，不能据此判断实际并行。').waitFor()
  await page.getByText('记录的交付计划').click()
  await page.getByText('Module B 选型 原型先行，Module C 编译 2 任务 / 1 波次').waitFor()
  await page.getByText('这是计划编制记录；实际任务及其结果请核对下方事件。').waitFor()
  const detail = page.getByRole('complementary', { name: '节点详情' })
  await detail.getByText('任务结果在 Harness 返回后登记；登记时刻不能代表实际起止时间。').waitFor()
  await detail.getByText('1.85 秒').waitFor()
  assert.equal(await detail.getByText('结束时间', { exact: true }).count(), 0)
  assert.equal(await page.getByText('同时执行', { exact: true }).count(), 0)
  await page.getByText('结果登记完成').first().waitFor()
  await shot('09-delivery-results-1280.png')
  assert.deepEqual(errors, [])
  t.diagnostic(JSON.stringify({ chrome: browser.version(), port: new URL(origin).port, modelCalls,
    mockModel: true, policyFile: policyPath, writes, screenshots }))
})

test('reverse verification: unlinked archive shows unknown, missing-artifact receipt shows incomplete, decision trace crosses tabs and clears on project switch', { timeout: 120_000 }, async (t) => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-developer-reverse-'))
  const [{ studioKernel }, { seedLibrary, postJson, journal }, { beginKernelRun }, { DatabaseSync }] = await Promise.all([
    import('../local/kernel-service.mjs'), import('../../kernel/test/kernel-library-fixture.mjs'),
    import('../../server/core/kernel-orchestration.mjs'), import('node:sqlite'),
  ])
  const live = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', newTrialBackend: 'kernel',
    loadEnv: false, env: {}, orchestration: true }, orchestration: true,
    modelClient: { async chat() { throw Error('unexpected model call') } } })
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(({ path, contents }) => ['/assets/' + basename(path), contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  const server = createServer((req, res) => live.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => { await live.close(); await new Promise((done) => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`

  // Project A: deliberately unlinked archive (no turns matching version) + provisional item with unknown attribution + missing-artifact execution receipt
  const { project: projA } = await postJson(origin + '/api/projects', { title: '反向验证-旧档缺产物' }).then((r) => r.json())
  const fixA = seedLibrary(join(temp.path, 'projects', projA.id))
  // Strip originating turns so V1 has no linked original request, and inject a provisional item with unknown attribution
  fixA.turns = []
  journal(fixA)
  {
    using db = new DatabaseSync(fixA.database)
    const spec = JSON.parse(db.prepare('SELECT spec FROM _versions WHERE number=1').get().spec)
    spec.request = 'orphan-legacy-request'
    spec.aiDefaults = [
      { id: 'only-avatar', label: '只允许改头像', summary: '不开放本人改名', attribution: 'unknown', ruleRefs: ['commands.register'] },
    ]
    db.prepare('UPDATE _versions SET spec=? WHERE number=1').run(JSON.stringify(spec))
  }
  // Record an execution receipt whose task is missing required artifacts
  const incRun = beginKernelRun(fixA.directory, { requestId: 'missing-artifact-delivery', kind: 'delivery', mode: 'simulated' })
  incRun.api.setDeliveryEvidence({
    acceptance: { status: 'not_checked', basis: 'unknown', executions: 0 },
    tasks: [
      { taskId: 'TASK-BE-001', status: 'completed', acceptanceStatus: 'missing', reason: { code: 'TASK_ARTIFACT_MISSING', outputs: ['dist/app.mjs'] } },
    ],
  })
  incRun.finish('completed')

  // Project B: clean separate project to verify zero cross-project residue
  const { project: projB } = await postJson(origin + '/api/projects', { title: '反向验证-对照项目B' }).then((r) => r.json())
  seedLibrary(join(temp.path, 'projects', projB.id))

  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))

  const tab = (name) => page.getByRole('tab', { name, exact: true })
  const switchRole = async (role) => {
    await page.getByTestId('open-profile-settings').click()
    await page.locator(`[data-role-choice="${role}"]`).click()
    await page.getByRole('button', { name: '关闭设置' }).click()
  }

  // Open Project A in User mode first, enter a draft in chat & prototype, then switch to Developer mode
  await page.goto(`${origin}/?qa&project=${projA.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.getByRole('heading', { name: '用品登记' }).waitFor()
  await frame.getByRole('spinbutton').fill('4')
  await page.locator('.composer textarea').fill('用户草稿保持原地')

  await switchRole('developer')
  await tab('规格').click()
  // Reverse check 1: unlinked legacy version MUST explicitly show 来源未知
  await page.getByTestId('developer-unknown-provenance').getByText(/来源未知/u).waitFor()
  const defaultsBox = page.getByTestId('developer-provisional-defaults')
  await defaultsBox.locator('summary').click()
  await defaultsBox.getByText('来源未知').waitFor()

  // Trace the concrete business decision across Spec -> Execution -> Delivery -> Prototype
  await page.getByTestId('trace-decision-only-avatar').click()
  const traceStrip = page.getByTestId('developer-decision-trace')
  await traceStrip.getByText('只允许改头像').waitFor()
  await traceStrip.getByText('来源未知').waitFor()

  // Follow into Execution -> missing-artifact delivery run MUST show 未完成
  await tab('执行').click()
  await traceStrip.getByText('只允许改头像').waitFor()
  await page.getByTestId('developer-delivery-evidence').getByText(/未完成/u).first().waitFor()
  await page.getByTestId('delivery-incomplete-notice').getByText(/TASK-BE-001/u).waitFor()
  await page.getByTestId('delivery-incomplete-notice').getByText(/dist\/app\.mjs/u).waitFor()
  // No fabricated swarm canvas
  assert.equal(await page.getByTestId('swarm-animation-canvas').count(), 0)

  // Follow into Delivery and back to Prototype -> trace stays intact
  await tab('交付').click()
  await traceStrip.getByText('只允许改头像').waitFor()
  await tab('原型').click()
  await traceStrip.getByText('只允许改头像').waitFor()
  assert.equal(await frame.getByRole('spinbutton').inputValue(), '4')

  // Switch back to User mode -> stays right in prototype with exact drafts intact and trace bar hidden
  await switchRole('user')
  assert.equal(await page.getByTestId('developer-decision-trace').count(), 0)
  assert.equal(await frame.getByRole('spinbutton').inputValue(), '4')
  assert.equal(await page.locator('.composer textarea').inputValue(), '用户草稿保持原地')

  // Switch back to Developer mode, trace again, then switch to Project B -> ZERO cross-project residue!
  await switchRole('developer')
  await tab('规格').click()
  await page.getByTestId('trace-decision-only-avatar').click()
  await traceStrip.getByText('只允许改头像').waitFor()
  await page.goto(`${origin}/?qa&project=${projB.id}`)
  await frame.getByRole('heading', { name: '用品登记' }).waitFor()
  assert.equal(await page.getByTestId('developer-decision-trace').count(), 0)
  await tab('规格').click()
  assert.equal(await page.getByText('只允许改头像').count(), 0)
  assert.equal(await page.getByTestId('delivery-incomplete-notice').count(), 0)

  assert.deepEqual(errors, [])
})
