import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const studio = resolve(import.meta.dirname, '..')
const source = process.env.AISEP_D2_ARCHIVE_ROOT
const evidence = process.env.AISEP_D2_EVIDENCE

test('developer reads real-model archives and a synthetic local delivery in isolated Chrome', { timeout: 180_000 }, async t => {
  if (!source || !existsSync(join(source, 'projects', 'p_20261229_77bed7'))) return t.skip('isolated archive source not supplied')
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-d2-browser-'))
  const policyPath = join(temp.path, 'runtime-policy.json')
  const policyUrl = pathToFileURL(resolve(studio, '../server/policy.mjs')).href
  const declaration = "export const RUNTIME_POLICY_PATH = path.join(SERVER_DIR, 'runtime-policy.json');"
  let policyRedirected = false
  const hook = registerHooks({ load(url, context, next) {
    const result = next(url, context)
    if (url !== policyUrl) return result
    const content = result.source.toString()
    assert.ok(content.includes(declaration), 'refuse to use the real policy file')
    policyRedirected = true
    return { ...result, source: content.replace(declaration, `export const RUNTIME_POLICY_PATH = ${JSON.stringify(policyPath)};`) }
  } })
  t.after(() => hook.deregister())
  const [{ studioKernel }, { seedLibrary, postJson }, { beginKernelRun }, { createDeliveryEventSink }] = await Promise.all([
    import('../local/kernel-service.mjs'), import('../../kernel/test/kernel-library-fixture.mjs'),
    import('../../server/core/kernel-orchestration.mjs'), import('../../server/core/kernel-delivery-evidence.mjs'),
  ])
  assert.ok(policyRedirected)
  writeFileSync(policyPath, '{}')
  for (const id of ['p_20261229_77bed7', 'p_20261229_f0e090'])
    cpSync(join(source, 'projects', id), join(temp.path, 'projects', id), { recursive: true })
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0
  const app = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', newTrialBackend: 'kernel',
    loadEnv: false, env: {}, orchestration: true }, orchestration: true,
    modelClient: { async chat() { modelCalls++; throw Error('Unexpected model request') } } })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  assert.notEqual(server.address().port, 4761)
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(async () => { await browser.close(); await app.close(); await new Promise(done => server.close(done)) })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const errors = [], writes = [], screenshots = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const body = request.method() === 'POST' && request.url().endsWith('/kernel') ? request.postDataJSON() : null
    if (body && !['caps', 'query', 'draftReceipts'].includes(body.method)) writes.push(body)
  })
  const shot = async name => {
    if (!evidence) return
    mkdirSync(evidence, { recursive: true })
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: join(evidence, name), animations: 'disabled' })
    screenshots.push(name)
  }
  const tab = name => page.getByRole('tab', { name, exact: true })
  const role = async () => {
    await page.getByTestId('open-profile-settings').click()
    await page.locator('[data-role-choice="developer"]').click()
    await page.getByRole('button', { name: '关闭设置' }).click()
  }
  const getRuns = async id => (await (await fetch(`${origin}/api/projects/${id}/requirement-space/conversation?orchestration=1`)).json()).runs
  const qa = 'p_20261229_77bed7', board = 'p_20261229_f0e090'
  await page.goto(`${origin}/?project=${qa}`)
  await page.locator('iframe[data-kernel-frame]').waitFor()
  await role()
  await tab('规格').click()
  const request = page.getByRole('region', { name: '本轮请求与依据' })
  await request.getByText('用户提出与实答').waitFor()
  await request.getByText('模型解释').waitFor()
  assert.equal(await page.getByTestId('tuple8-dsl-dashboard').isVisible(), false)
  await shot('after-qa-specification-1440.png')
  await page.getByText('查看完整规约与规则').click()
  await page.getByTestId('tuple8-dsl-dashboard').waitFor()
  await page.getByText('查看完整规约与规则').click()
  const qaRuns = await getRuns(qa)
  const qaFailed = qaRuns.find(run => run.status === 'failed')
  assert.ok(qaFailed?.events.some(event => event.type === 'run-end' && event.code === 'CONTRACT_INVALID'))
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${origin}/?project=${qa}&view=collaboration&run=${qaFailed.id}`)
  await page.getByText('契约候选未通过校验').waitFor()
  await page.getByText('同轮对话未归档，可查看本页任务和事件。').waitFor()
  assert.equal(await page.getByRole('button', { name: '本轮知识' }).count(), 0)
  assert.ok(await page.locator('[data-graph-node]').count() >= 1)
  await shot('after-qa-failed-execution-1280.png')
  await tab('规格').click()
  await page.getByText(/这次请求没有(?:生成规格|可查看的规格快照)/).waitFor()
  await tab('执行').click()
  const qaCompleted = qaRuns.find(run => run.status === 'completed')
  await page.getByLabel('运行记录').selectOption(`run:${qaCompleted.id}`)
  await page.locator(`[data-graph-node="${qaCompleted.nodes[0].id}"]`).waitFor()
  await tab('规格').click()
  await page.getByRole('region', { name: '本轮请求与依据' }).getByText('用户提出与实答').waitFor()
  const boardRuns = await getRuns(board)
  const boardFailed = boardRuns.find(run => run.status === 'failed')
  assert.ok(boardFailed)
  await page.goto(`${origin}/?project=${board}&view=collaboration&run=${boardFailed.id}`)
  await page.getByText('契约候选未通过校验').waitFor()
  await page.getByText('CONTRACT_INVALID').first().waitFor()
  await shot('after-board-failed-execution-1280.png')
  assert.equal(writes.length, 0, 'archived projects were only read')

  const { project } = await postJson(origin + '/api/projects', { title: 'D2 合成交付回执' }).then(response => response.json())
  const fixture = seedLibrary(join(temp.path, 'projects', project.id))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}/?project=${project.id}`)
  await page.frameLocator('iframe[data-kernel-frame]').getByRole('heading', { name: '用品登记' }).waitFor()
  await page.getByRole('button', { name: '生成应用', exact: true }).click()
  const dialog = page.getByTestId('kernel-export-review')
  await dialog.getByText('当前没有需要确认的暂定事项').waitFor()
  const finished = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/kernel') &&
    response.request().postDataJSON()?.method === 'export' && !response.request().postDataJSON()?.reviewOnly)
  await dialog.getByTestId('kernel-export-confirm').click()
  const response = await finished
  assert.equal(response.status(), 200, await response.text())
  const result = await response.json()
  assert.equal(result.deliveryEvidence.acceptance.independence, 'unknown')
  await dialog.getByRole('heading', { name: '应用已生成 · V1' }).waitFor()
  await dialog.getByRole('button', { name: '返回原型' }).click()
  await tab('交付').click()
  const receipt = page.getByTestId('developer-delivery-evidence')
  await receipt.getByText('未建立独立性').waitFor()
  await receipt.getByText('本回执无记录').waitFor()
  assert.doesNotMatch(await receipt.innerText(), /独立验收已通过|已部署|用户已批准/u)
  await shot('after-synthetic-delivery-1440.png')
  const deliveryRuns = await getRuns(project.id)
  const deliveryRun = deliveryRuns.find(run => run.kind === 'delivery')
  assert.ok(deliveryRun?.deliveryEvidence)
  await page.goto(`${origin}/?project=${project.id}&view=collaboration&run=${deliveryRun.id}`)
  await page.getByTestId('developer-delivery-evidence').getByText('未建立独立性').waitFor()
  await shot('after-synthetic-execution-1440.png')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name: '外观与语言' }).click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByRole('button', { name: 'Dark', exact: true }).click()
  await page.getByRole('button', { name: 'Close settings' }).click()
  await page.getByTestId('developer-delivery-evidence').getByText('Independence not established').waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await shot('after-synthetic-execution-dark-en-1280.png')
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name: 'Appearance & Language' }).click()
  await page.getByRole('button', { name: '简体中文', exact: true }).click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  // Drive the same H3 event sink with a synthetic dispatch, failure and block.
  // This checks event wiring; it is not a real Harness or acceptance run.
  const recorded = beginKernelRun(fixture.directory, { requestId: 'synthetic-d2-events', kind: 'delivery', mode: 'simulated' })
  const workflow = { bindings: [{ task: { id: 'task-a', dependsOn: [] } }, { task: { id: 'task-b', dependsOn: [] } },
    { task: { id: 'task-c', dependsOn: ['task-a'] } }], graph: { waves: [['task-a', 'task-b'], ['task-c']] } }
  const sink = createDeliveryEventSink(recorded.api, workflow)
  sink.onEvent({ type: 'task/dispatch', taskId: 'task-a' })
  sink.onEvent({ type: 'task/dispatch', taskId: 'task-b' })
  await new Promise(resolve => setTimeout(resolve, 15))
  sink.onEvent({ type: 'task/end', taskId: 'task-a', status: 'failed', reason: { code: 'CHECK_FAILED' } })
  sink.onEvent({ type: 'task/end', taskId: 'task-b', status: 'completed' })
  sink.onEvent({ type: 'task/blocked', taskId: 'task-c', reason: { code: 'DEPENDENCY_FAILED', dependencies: ['task-a'] } })
  recorded.api.setDeliveryEvidence({ acceptance: { status: 'not_checked', basis: 'unknown', executions: 0 }, tasks: [
    { taskId: 'task-a', status: 'failed', reason: { code: 'CHECK_FAILED' } },
    { taskId: 'task-b', status: 'completed' },
    { taskId: 'task-c', status: 'blocked', reason: { code: 'DEPENDENCY_FAILED', dependencies: ['task-a'] } },
  ] })
  recorded.finish('blocked', 'PLAN_DEPENDENCY_FAILED')
  const eventRuns = await getRuns(project.id)
  const simulatedRun = eventRuns.find(run => run.requestId === 'synthetic-d2-events')
  assert.ok(simulatedRun.events.some(event => event.type === 'task/dispatch'))
  await page.goto(`${origin}/?project=${project.id}&view=collaboration&run=${simulatedRun.id}`)
  const taskA = simulatedRun.nodes.find(node => node.taskId === 'task-a')
  const taskC = simulatedRun.nodes.find(node => node.taskId === 'task-c')
  await page.locator(`[data-graph-node="${taskA.id}"]`).click()
  const detail = page.getByRole('complementary', { name: '节点详情' })
  await detail.getByText('CHECK_FAILED').waitFor()
  await detail.getByText('同时执行').waitFor()
  await page.locator(`[data-graph-node="${taskC.id}"]`).click()
  await detail.getByText('DEPENDENCY_FAILED').waitFor()
  await detail.getByText('task-a', { exact: true }).waitFor()
  await detail.getByText('受阻记录', { exact: true }).waitFor()
  assert.equal(await detail.getByText('结束时间', { exact: true }).count(), 0)
  assert.equal(await detail.getByText('任务结果在 Harness 返回后登记；登记时刻不能代表实际起止时间。').count(), 0)
  await shot('after-synthetic-failure-events-1280.png')
  await page.getByLabel('回放时间').fill('0')
  assert.equal(await page.getByTestId('developer-delivery-evidence').count(), 0)
  assert.doesNotMatch(await page.locator('.collab-summary').innerText(), /失败或受阻|CHECK_FAILED/)
  assert.equal(await page.getByText('CHECK_FAILED', { exact: true }).count(), 0)
  assert.equal(modelCalls, 0)
  assert.deepEqual(errors, [])
  const receiptData = { source: 'qa-round2 and board are read-only copies of real DeepSeek-generated synthetic projects',
    delivery: 'new synthetic fixture, kernel-native; automated test confirmation is not human approval',
    eventSink: 'synthetic H3 dispatch/failure/block events; not a real Harness run',
    chrome: browser.version(), port: server.address().port, modelCalls, archiveWrites: 0,
    qaFailure: qaFailed.events.find(event => event.type === 'run-end')?.code,
    boardFailure: boardFailed.events.find(event => event.type === 'run-end')?.code,
    acceptance: result.deliveryEvidence.acceptance, screenshots }
  if (evidence) writeFileSync(join(evidence, 'browser-result.json'), JSON.stringify(receiptData, null, 2) + '\n')
  t.diagnostic(JSON.stringify(receiptData))
})
