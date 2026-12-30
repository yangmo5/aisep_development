import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { beginKernelRun, readKernelRuns } from '../../server/core/kernel-orchestration.mjs'
import { ids, postJson, seedLibrary } from '../../kernel/test/kernel-library-fixture.mjs'

const output = process.env.AISEP_COLLAB_SCREENSHOTS
const archive = process.env.AISEP_COLLAB_ARCHIVE
const liveArchive = process.env.AISEP_COLLAB_LIVE_ARCHIVE
const chainArchive = process.env.AISEP_COLLAB_CHAIN_ARCHIVE
const baseline = process.env.AISEP_COLLAB_BASELINE
const studio = resolve(import.meta.dirname, '..')

async function setup(t, { chat, calls = 0 } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'aisep-collaboration-'))
  let browser, server, app
  t.after(async () => {
    await browser?.close()
    if (server?.listening) await new Promise((done) => server.close(done))
    await app?.close()
    await rm(root, { recursive: true, force: true })
  })
  const { outputFiles } = await build({
    absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets',
    platform: 'browser', write: false, loader: { '.woff2': 'dataurl' },
  })
  const assets = new Map(outputFiles.map((file) => ['/assets/' + basename(file.path), file.contents]))
  const doc = (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  const modelCalls = []
  const modelClient = {
    model: 'fixture-model',
    async chat(...args) {
      modelCalls.push('called')
      if (chat) return chat(...args)
      throw new Error('This test only reads collaboration records')
    },
  }
  if (baseline) {
    const { createApp } = await import(pathToFileURL(resolve(baseline, 'server/index.mjs')))
    // This opt-in path validates the client against C's real records even
    // when another team's in-progress pipeline cannot load. It reads the old
    // server implementation and uses the same disposable data root.
    const frozen = createApp({ dataRoot: root, newTrialBackend: 'kernel', loadEnv: false, modelClient })
    app = { close: frozen.close, handler(req, res, next) {
      const url = new URL(req.url, 'http://127.0.0.1')
      const project = url.pathname.match(/^\/api\/projects\/(p_\d{8}_[a-f0-9]{6})\/requirement-space\/conversation$/u)
      if (project && req.method === 'GET' && url.searchParams.get('orchestration') === '1') {
        const runs = readKernelRuns(join(root, 'projects', project[1]))
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ runs }))
      }
      if (url.pathname.startsWith('/api/')) return frozen.server.emit('request', req, res)
      return next()
    } }
  } else {
    const { studioKernel } = await import('../local/kernel-service.mjs')
    app = studioKernel({ dataRoot: root, orchestration: true, modelClient })
  }
  server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css')
      ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block', colorScheme: 'light',
  })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const posts = [], reads = [], errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.searchParams.has('orchestration')) reads.push(url.pathname)
    if (request.method() === 'POST') posts.push({ path: url.pathname, method: request.postDataJSON()?.method })
  })
  t.after(() => {
    assert.deepEqual(errors, [])
    assert.equal(modelCalls.length, calls)
    assert.deepEqual(posts.filter(({ method }) => !['caps', 'query', 'draftReceipts'].includes(method)), [])
  })
  async function project(title) {
    const response = await postJson(origin + '/api/projects', { title })
    assert.equal(response.status, 200)
    const { project } = await response.json()
    return {
      id: project.id,
      dir: join(root, 'projects', project.id),
      path: `/api/projects/${project.id}/requirement-space/conversation`,
      href: `${origin}/?project=${project.id}&view=collaboration`,
    }
  }
  async function runs(project) {
    const response = await fetch(origin + project.path + '?orchestration=1')
    assert.equal(response.status, 200)
    return (await response.json()).runs
  }
  async function screenshot(name) {
    if (!output) return
    await mkdir(output, { recursive: true })
    await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
  }
  return { page, browser, origin, project, runs, screenshot, posts, reads }
}

const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const node = (page, id) => page.locator(`[data-graph-node="${id}"]`)

async function setPerspective(page, role) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator(`[data-role-choice="${role}"]`).click()
  await settings.locator('.sm-close').click()
}

async function setLanguage(page, language) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-section="appearance"]').click()
  await button(settings, language).click()
  await settings.locator('.sm-close').click()
}

async function narrow(page) {
  await page.setViewportSize({ width: 1280, height: 800 })
  // Each keyboard step reads the current grid width; do not sample it midway
  // through the resize transition when exercising a sequence of steps.
  await page.addStyleTag({ content: '.shell { transition: none !important; }' })
  const resizer = page.getByRole('separator', { name: '调整对话宽度' })
  for (let step = 0; step < 30; step++) {
    if (await page.locator('.k-stage').evaluate((element) => element.clientWidth) <= 480) break
    await resizer.press('ArrowRight')
  }
  const width = await page.locator('.k-stage').evaluate((element) => element.clientWidth)
  assert.ok(width <= 480, `Expected a 480px stage, got ${width}px`)
  assert.ok(await page.locator('.kw-view:not([hidden])').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  return width
}

async function checkWires(page, run, checkCrossings = false) {
  const actual = await page.locator('.collab-canvas').evaluate((canvas, checkCrossings) => {
    const cards = [...canvas.querySelectorAll('button[data-graph-node]')].map((card) => ({
      x: card.offsetLeft, y: card.offsetTop, w: card.offsetWidth, h: card.offsetHeight, id: card.dataset.graphNode,
    }))
    const paths = [...canvas.querySelectorAll('path[data-edge]')].map((path) => {
      const edge = path.dataset
      const length = path.getTotalLength()
      const blocked = cards.filter(({ id }) => id !== edge.from && id !== edge.to).find(({ x, y, w, h }) => {
        for (let distance = 0; distance < length; distance += 2) {
          const point = path.getPointAtLength(distance)
          if (point.x > x + 1 && point.x < x + w - 1 && point.y > y + 1 && point.y < y + h - 1) return true
        }
        return false
      })
      const points = checkCrossings && Array.from({ length: Math.ceil(length / 3) + 1 },
        (_, index) => path.getPointAtLength(Math.min(index * 3, length)))
      return { edge: [edge.from, edge.to, edge.edge], blocked: blocked?.id, points, length }
    })
    // Proper crossings exclude endpoints and tangencies.
    const side = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    const intersects = (a, b, c, d) => side(a, b, c) * side(a, b, d) < -0.001 &&
      side(c, d, a) * side(c, d, b) < -0.001
    const crossings = []
    if (checkCrossings) {
      paths.forEach(({ points, edge }, index) => {
        for (const other of paths.slice(index + 1)) {
          if (points.some((a, i) => i && other.points.some((b, j) =>
            j && intersects(points[i - 1], a, other.points[j - 1], b),
          ))) crossings.push([edge, other.edge])
        }
      })
    }
    return {
      paths: paths.map(({ edge, blocked, length }) => ({ edge, blocked, length })), crossings,
      minWidth: Math.min(...cards.map((card) => card.w)), minHeight: Math.min(...cards.map((card) => card.h)),
    }
  }, checkCrossings)
  const expected = run.nodes.flatMap(({ id, dependsOn, parentId }) => [
    ...dependsOn.map((from) => [from, id, 'dependency']),
    ...(parentId && !dependsOn.includes(parentId) ? [[parentId, id, 'call']] : []),
  ])
  assert.deepEqual(actual.paths.map(({ edge }) => edge).sort(), expected.sort())
  assert.deepEqual(actual.paths.filter(({ blocked }) => blocked), [])
  assert.deepEqual(actual.crossings, [])
  assert.ok(actual.minWidth >= 24 && actual.minHeight >= 24)
  return {
    edges: expected.length, minWidth: actual.minWidth, minHeight: actual.minHeight,
    ...(checkCrossings && {
      crossings: actual.crossings.length,
      longestWire: Math.round(Math.max(...actual.paths.map(({ length }) => length))),
      joinWires: actual.paths.filter(({ edge }) => edge[1] === run.nodes.find(({ stage }) => stage === 'install')?.id)
        .map(({ length }) => Math.round(length)),
    }),
  }
}

test('Chrome opens the real Kernel feed, observes active nodes and replays supersession', { timeout: 90_000 }, async (t) => {
  const f = await setup(t)
  const { page } = f
  const project = await f.project('用品登记 · 执行验收')
  seedLibrary(project.dir)
  const old = await f.project('工作台历史归档')
  let original
  if (archive) {
    original = await readFile(join(archive, 'conversation.json'))
    await cp(archive, join(old.dir, 'kernel'), { recursive: true, errorOnExist: true })
  } else seedLibrary(old.dir)
  assert.deepEqual(await f.runs(old), [])

  const { api, finish } = beginKernelRun(project.dir, { requestId: ids.adopted, kind: 'turn', mode: 'simulated' })
  t.after(() => finish('failed', 'RUN_INTERRUPTED'))
  api.decide({ route: 'graph', method: 'explore', reason: 'PARALLEL_CHECK', source: 'model', targets: ['verification', 'view'] })
  const contract = api.start({ stage: 'contract', executor: 'model', model: 'fixture-model', effort: 'high' })
  await delay(20)
  api.end(contract, { status: 'completed', artifact: 'contract.json', tokens: 831, ms: 20 })
  await delay(20)
  const check = api.start({ stage: 'verify', executor: 'kernel', dependsOn: [contract], artifact: 'replay.json' })
  const render = api.start({ stage: 'render', executor: 'kernel', dependsOn: [contract] })
  const call = api.start({ stage: 'ui', executor: 'model', model: 'fixture-model', effort: 'low', parentId: render })
  const install = api.start({ stage: 'install', executor: 'kernel', dependsOn: [check, render], status: 'pending' })
  const [active] = await f.runs(project)
  assert.equal(active.mode, 'simulated')
  assert.equal(active.status, 'running')
  assert.deepEqual(active.nodes.map(({ id, dependsOn }) => [id, dependsOn]), [
    [contract, []], [check, [contract]], [render, [contract]], [call, []], [install, [check, render]],
  ])

  await page.goto(project.href)
  await node(page, check).waitFor()
  assert.equal(await tab(page, '执行').getAttribute('aria-selected'), 'true')
  assert.equal(await page.locator('.collab-canvas [data-edge="dependency"]').count(), 4)
  assert.equal(await page.locator('.collab-canvas [data-edge="call"]').count(), 1)
  assert.deepEqual(f.posts, [])
  // Capture the clipboard write inside the disposable page.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => {
      window.copiedCollaborationLink = text
    } } })
  })
  await button(page, '复制协作链接').click()
  await page.getByText('已复制协作链接', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.copiedCollaborationLink), project.href + '&run=' + active.id)
  const details = page.getByRole('complementary', { name: '节点详情' })
  await node(page, check).click()
  assert.match(await details.innerText(), /同时执行/u)
  assert.match(await details.innerText(), /Kernel 程序/u)
  assert.match(await details.innerText(), /生成试用页面/u)
  await details.getByText('生成中', { exact: true }).waitFor()
  assert.equal(await details.getByText('replay.json', { exact: true }).count(), 0)
  assert.equal(await details.getByText('用量', { exact: true }).count(), 0)
  const elapsed = details.locator('.collab-elapsed')
  const firstElapsed = await elapsed.textContent()
  await page.waitForFunction((last) => document.querySelector('.collab-elapsed')?.textContent !== last, firstElapsed)
  assert.match(await elapsed.textContent(), /秒/u)
  await page.locator('.collab-run-meta').getByText('模型建议', { exact: true }).waitFor()
  await f.screenshot('01-live-graph-1440')

  const stageWidth = await narrow(page)
  await checkWires(page, active)
  await node(page, contract).click()
  await details.getByText('831 tokens', { exact: true }).waitFor()
  await details.getByText('contract.json', { exact: true }).waitFor()
  await f.screenshot('02-narrow-graph-1280')

  await node(page, call).click()
  await details.getByText('fixture-model', { exact: true }).waitFor()
  await details.getByRole('button', { name: '生成试用页面', exact: true }).click()
  assert.equal(await node(page, render).getAttribute('aria-pressed'), 'true')
  await details.getByRole('button', { name: '定位节点动态', exact: true }).click()
  const activity = page.locator('.collab-events')
  await activity.getByText('开始执行', { exact: true }).waitFor()
  assert.equal(await activity.locator('li').count(), 1)
  await button(page, '查看全部动态').click()
  await activity.getByText('本轮开始', { exact: true }).waitFor()
  await page.locator('.collab-disclosure > summary').filter({ hasText: '执行类型' }).click()
  await page.locator('.collab-members').getByRole('heading', { name: 'Kernel 程序' }).waitFor()
  assert.equal(await page.locator('.collab-members').getByRole('heading', { name: '工具', exact: true }).count(), 0)
  await page.locator('.collab-disclosure > summary').filter({ hasText: '任务看板' }).click()
  await page.locator('.collab-lane').filter({ has: page.getByRole('heading', { name: /^进行中/u }) })
    .getByRole('button', { name: /核验业务结果/u }).waitFor()

  api.end(check, { status: 'completed', artifact: 'replay.json' })
  api.end(call, { status: 'completed', tokens: 204 })
  api.end(render, { status: 'completed', artifact: 'ui/index.html' })
  await delay(24)
  api.end(render, { status: 'superseded' })
  api.end(install, { status: 'blocked', code: 'PLAN_DEPENDENCY_FAILED' })
  api.decide({ route: 'graph', reason: 'VIEW_REVISED' })
  const replacement = api.start({ stage: 'reviseView', executor: 'tool', dependsOn: [check] })
  await delay(20)
  api.end(replacement, { status: 'completed', artifact: 'ui/index.html' })
  finish('completed')
  await page.locator(`[data-graph-node="${render}"][data-status="superseded"]`).waitFor()
  const [record] = await f.runs(project)
  const times = [...new Set(record.events.map((event) => event.at))].sort()
  const end = record.events.find((event) => event.type === 'node-end' && event.nodeId === render)
  const target = times.indexOf(end.at)
  const slider = page.getByRole('slider', { name: '回放时间' })
  await slider.press('Home')
  for (let step = 0; step < target; step++) await slider.press('ArrowRight')
  assert.equal(await node(page, render).getAttribute('data-status'), 'completed')
  assert.equal(await node(page, replacement).count(), 0)
  await page.locator('.collab-run-meta').getByText('模型建议', { exact: true }).waitFor()
  await page.locator('.collab-run-details summary').click()
  await page.locator('.collab-run-details').getByText('独立检查与制页可同时开展', { exact: true }).waitFor()
  await page.locator('.collab-run-details summary').click()
  await node(page, render).click()
  await details.getByText('ui/index.html', { exact: true }).waitFor()
  await f.screenshot('03-replay-before-supersession-1280')
  await button(page, '展开工作区').click()
  await page.locator('.shell.expanded').waitFor()
  assert.equal(await node(page, render).getAttribute('data-status'), 'completed')
  await f.screenshot('04-replay-expanded-1280')
  await button(page, '退出全屏').click()
  await slider.press('End')
  assert.equal(await node(page, render).getAttribute('data-status'), 'superseded')
  await page.locator('.collab-run-meta').getByText('默认安排', { exact: true }).waitFor()

  // Once the final run has been refreshed, pane and locale changes must reuse
  // that idle result rather than issuing another collaboration request.
  const pendingRefresh = page.waitForResponse((response) =>
    new URL(response.url()).searchParams.has('orchestration') && response.ok())
  await button(page, '刷新协作记录').click()
  await pendingRefresh
  await page.locator(`[data-graph-node="${install}"][data-status="blocked"]`).waitFor()
  const stableReads = f.reads.length
  const editor = page.locator('.composer textarea')
  await editor.fill('未发送的对话草稿')
  await tab(page, '原型').click()
  const quantity = page.frameLocator('iframe[data-kernel-frame]').getByLabel('数量')
  await quantity.fill('7')
  await tab(page, '执行').click()
  await setLanguage(page, 'English')
  await tab(page, 'Execution').waitFor()
  await page.getByRole('complementary', { name: 'Task details' }).waitFor()
  assert.equal(await node(page, render).getAttribute('aria-pressed'), 'true')
  await tab(page, 'Prototype').click()
  await setPerspective(page, 'user')
  assert.equal(await tab(page, 'Execution').count(), 0)
  assert.equal(await quantity.inputValue(), '7')
  assert.equal(await editor.inputValue(), '未发送的对话草稿')
  assert.equal(f.reads.length, stableReads)

  // Go to the archived project using the normal project selector, then open its
  // collaboration tab manually. The linked perspective does not persist.
  await page.locator('.sidebar .projects button').filter({ hasText: '工作台历史归档' }).click()
  await setPerspective(page, 'developer')
  assert.equal(await tab(page, 'Prototype').getAttribute('aria-selected'), 'true')
  await tab(page, 'Execution').click()
  await page.getByRole('heading', { name: 'Archived stages' }).waitFor()
  assert.equal(await page.locator('svg [data-edge]').count(), 0)
  assert.equal(await editor.inputValue(), '')
  assert.equal(await page.locator('.collab-events li').count(), original ? 6 : 1)
  if (original) assert.deepEqual(await readFile(join(archive, 'conversation.json')), original)
  await f.screenshot('05-archive-1280')
  t.diagnostic(`Chrome ${f.browser.version()}; narrow stage ${stageWidth}px; ${f.reads.length} collaboration GETs; archive ${original ? '4387 snapshot' : 'bundled fixture'}; ${baseline ? 'independent recorder adapter' : 'Studio collaboration API'}`)
})

test('a selected request opens its own run or archive and never substitutes a newer run', async (t) => {
  const f = await setup(t)
  const { page } = f
  const project = await f.project('用品登记 · 按轮查看记录')
  const fixture = seedLibrary(project.dir)
  const archived = 'archived-only'
  const missing = 'missing-run'
  fixture.turns.push(
    { requestId: archived, status: 'note', text: '旧版页面排版。', workSteps: [{ key: 'drawing', at: '2026-12-23T09:22:00Z' }] },
    { requestId: missing, status: 'note', text: '重新调整列表标题。' },
  )
  await writeFile(fixture.journal, JSON.stringify({ turns: fixture.turns }))

  function completedRun(requestId, kind, stage) {
    const { api, finish } = beginKernelRun(project.dir, { requestId, kind, mode: 'simulated' })
    const id = api.start({ stage, executor: 'kernel' })
    api.end(id, { status: 'completed' })
    finish('completed')
    return id
  }
  const olderNode = completedRun(ids.adopted, 'turn', 'verify')
  await delay(12)
  const newerNode = completedRun(ids.adopted, 'turn', 'render')
  const deliveryNode = completedRun(missing, 'delivery', 'package')
  const runs = await f.runs(project)
  const oldRun = runs.find(({ nodes }) => nodes.some(({ id }) => id === olderNode))
  const newRun = runs.find(({ nodes }) => nodes.some(({ id }) => id === newerNode))
  const deliveryRun = runs.find(({ requestId }) => requestId === missing)
  const history = page.getByRole('combobox', { name: '运行记录' })

  await page.goto(project.href + '&run=' + deliveryRun.id)
  await node(page, deliveryNode).waitFor()
  assert.equal(await history.inputValue(), 'run:' + deliveryRun.id)
  async function openRound(n) {
    const archivedRequest = button(page, '查看同轮原话')
    if (await archivedRequest.isVisible()) await archivedRequest.click()
    else {
      await tab(page, '规格').click()
      await page.getByRole('button', { name: /^查看本轮理解/u }).click()
    }
    const selected = page.getByRole('combobox', { name: '查看需求轮次' })
    await selected.selectOption({ label: await selected.getByRole('option', { name: new RegExp(`^第 ${n} 轮`) }).textContent() })
    await tab(page, '执行').click()
  }

  await openRound(1)
  await node(page, newerNode).waitFor()
  assert.equal(await history.inputValue(), 'run:' + newRun.id)
  await page.goto(project.href + '&run=' + oldRun.id)
  await node(page, olderNode).waitFor()
  assert.equal(await history.inputValue(), 'run:' + oldRun.id)
  await page.locator('.collab-run-details summary').click()
  await button(page, '查看同轮原话').click()
  await tab(page, '执行').click()
  await node(page, olderNode).waitFor()
  assert.equal(await history.inputValue(), 'run:' + oldRun.id)
  await f.screenshot('06-run-by-request-1440')
  await history.selectOption('run:' + deliveryRun.id)
  await tab(page, '原型').click()
  await tab(page, '执行').click()
  await node(page, deliveryNode).waitFor()
  assert.equal(await history.inputValue(), 'run:' + deliveryRun.id)

  await openRound(2)
  await page.getByRole('heading', { name: '历史阶段' }).waitFor()
  assert.equal(await history.inputValue(), 'archive:' + archived)
  await openRound(3)
  const records = page.getByRole('region', { name: '协作记录' })
  await records.getByRole('status').filter({ hasText: '这一轮暂无运行记录' }).waitFor()
  assert.equal(await records.locator('[data-graph-node]').count(), 0)
  assert.ok(await records.getByRole('button', { name: '复制协作链接' }).isDisabled())
  await f.screenshot('07-run-missing-1440')
  await history.selectOption('run:' + oldRun.id)
  await node(page, olderNode).waitFor()
})

test('the archived scoreboard shows both branches, every call and the final join without crossed wires',
  { timeout: 90_000, skip: !chainArchive }, async (t) => {
    const f = await setup(t)
    const { page } = f
    const project = await f.project('记分板')
    const original = await readFile(join(chainArchive, 'conversation.json'))
    await cp(chainArchive, join(project.dir, 'kernel'), { recursive: true, errorOnExist: true })
    const run = (await f.runs(project)).find(({ id }) => id === '07e3514f-50d3-423d-96b2-8b38c46949d8')
    assert.equal(run.status, 'completed')
    assert.equal(run.mode, 'live')
    assert.equal(run.nodes.length, 9)
    const install = run.nodes.find(({ stage }) => stage === 'install')
    const verify = run.nodes.find(({ stage }) => stage === 'verify')
    const render = run.nodes.find(({ stage }) => stage === 'render')
    const graph = page.getByRole('region', { name: '任务依赖图' })
    await page.goto(project.href + '&run=' + run.id)
    await node(page, install.id).waitFor()
    async function checkLayout(columns) {
      const { cards, width, height, content, scroll } = await graph.evaluate((element) => ({
        cards: Object.fromEntries([...element.querySelectorAll('[data-graph-node]')].map((card) =>
          [card.dataset.graphNode, { x: card.offsetLeft, y: card.offsetTop }])),
        width: element.clientWidth, height: element.clientHeight,
        content: element.scrollHeight,
        scroll: element.scrollTop,
      }))
      assert.equal(Object.keys(cards).length, run.nodes.length)
      assert.equal(cards[verify.id].y, cards[render.id].y)
      assert.equal(cards[install.id].y, Math.max(...Object.values(cards).map(({ y }) => y)))
      for (const call of run.nodes.filter((task) => task.parentId === verify.id || task.parentId === render.id)) {
        assert.ok(cards[call.id].y > cards[call.parentId].y, call.stage)
        assert.ok(cards[call.id].y < cards[install.id].y, call.stage)
        if (columns === 2) assert.equal(cards[call.id].x, cards[call.parentId].x, call.stage)
      }
      assert.equal(scroll, 0)
      assert.ok(content <= height + 1, `graph window ${height}px crops a ${content}px graph`)
      return { width, height, content, ...(await checkWires(page, run, true)) }
    }
    const desktop = await checkLayout(2)
    await f.screenshot('01-scoreboard-1440')
    await narrow(page)
    const narrowGraph = await checkLayout(2)
    await f.screenshot('02-scoreboard-1280')
    await button(page, '展开工作区').click()
    await page.locator('.shell.expanded').waitFor()
    const expanded = await checkLayout(4)
    await node(page, install.id).click()
    await page.getByRole('complementary', { name: '节点详情' }).getByText('前置', { exact: true }).waitFor()
    await f.screenshot('03-scoreboard-expanded-1280')
    assert.deepEqual(await readFile(join(chainArchive, 'conversation.json')), original)
    assert.deepEqual(f.posts, [])
    t.diagnostic(JSON.stringify({ chrome: f.browser.version(), run: run.id, desktop, narrowGraph, expanded }))
  })

test('the actual Studio turn and confirmed local export both appear through the collaboration GET',
  { timeout: 90_000, skip: !!baseline }, async (t) => {
    const called = Promise.withResolvers()
    const release = Promise.withResolvers()
    t.after(() => release.resolve())
    const f = await setup(t, { calls: 1, async chat() {
      called.resolve()
      await release.promise
      return { content: JSON.stringify({ turn: { reply: '当前规则允许本人登记最多 10 件。' } }),
        usage: { total_tokens: 31 } }
    } })
    const { page, origin } = f
    const project = await f.project('用品登记 · 实际入口')
    seedLibrary(project.dir)
    const submitted = postJson(origin + project.path, {
      requestId: 'real-studio-question', intent: 'question', text: '现在一笔最多能登记几件？',
    })
    let taskId
    try {
      await Promise.race([called.promise, submitted.then(() => assert.fail('Expected an active model request'))])
      const runs = await f.runs(project)
      const active = runs.find((run) => run.requestId === 'real-studio-question')
      assert.equal(active.status, 'running')
      assert.equal(active.nodes.length, 1)
      taskId = active.nodes[0].id
      await page.goto(project.href)
      await page.locator(`[data-graph-node="${taskId}"][data-status="running"]`).waitFor()
      await page.getByText('已用时', { exact: true }).waitFor()
      assert.ok(await page.locator('.collab-graph-scroll').evaluate((element) => element.clientHeight <= 90))
      assert.equal(await page.getByText('未记录', { exact: true }).count(), 0)
      await f.screenshot('06-actual-turn-running-1440')
    } finally {
      release.resolve()
    }
    const response = await submitted
    assert.equal(response.status, 200)
    assert.equal((await response.json()).turn.status, 'answered')
    await page.locator('.collab-run .collab-status[data-status="completed"]').waitFor()
    // The dependency graph is now the execution view's primary content.
    await page.locator(`[data-graph-node="${taskId}"][data-status="completed"]`).waitFor()
    await page.getByRole('complementary', { name: '节点详情' }).getByText('31 tokens', { exact: true }).waitFor()

    const { kernel } = await fetch(origin + project.path.replace('/conversation', '/workbench')).then((result) => result.json())
    const exported = await postJson(origin + project.path.replace('/conversation', '/kernel'), {
      method: 'export', requestId: 'real-studio-export', confirmed: true,
      number: kernel.current.number, session: kernel.session, hash: kernel.working.hash,
    })
    assert.equal(exported.status, 200)
    const runs = await f.runs(project)
    const delivery = runs.find((run) => run.requestId === 'real-studio-export')
    assert.equal(delivery.status, 'completed')
    assert.equal(delivery.kind, 'delivery')
    assert.equal(delivery.mode, 'local')
    assert.ok(delivery.nodes.some((node) => node.dependsOn.length))
    await button(page, '刷新协作记录').click()
    const graph = page.getByRole('region', { name: '任务依赖图' })
    const packageCheck = delivery.nodes.find(({ stage }) => stage === 'checkPackage')
    await node(page, packageCheck.id).waitFor()
    await node(page, packageCheck.id).click()
    await checkWires(page, delivery)
    assert.ok(await graph.locator('path[data-edge="dependency"]').count() > 0)
    const inspector = page.getByRole('complementary', { name: '节点详情' })
    await inspector.getByText('Kernel 程序', { exact: true }).waitFor()
    assert.equal(await inspector.getByText('用量', { exact: true }).count(), 0)
    assert.equal(await inspector.locator('.collab-evidence button').count(), packageCheck.dependsOn.length)
    await page.locator('.collab-run-meta').getByText('默认安排', { exact: true }).waitFor()
    await f.screenshot('07-actual-delivery-graph-1440')
    const history = page.getByRole('combobox', { name: '运行记录' })
    const requestRun = runs.find((run) => run.requestId === 'real-studio-question')
    await history.selectOption('run:' + requestRun.id)
    if (requestRun.ledger?.some((e) => !e.synthesized)) {
      await page.locator('.collab-run-details summary').filter({ hasText: '本轮安排与依据' }).waitFor()
    }
    await node(page, taskId).waitFor()
    await page.locator('.collab-run-meta').getByText('模型建议', { exact: true }).waitFor()
    await page.locator('.collab-run-details summary').filter({ hasText: '本轮安排与依据' }).click()
    await page.getByText('当前资料已足够直接给出结果', { exact: true }).waitFor()
    t.diagnostic('One injected model response, local Kernel export, and no browser writes')
  })

test('Chrome inspects a larger archived live graph at 480px and in the expanded workspace',
  { timeout: 90_000, skip: !liveArchive }, async (t) => {
    const f = await setup(t)
    const { page } = f
    const project = await f.project('报销 · 实际运行归档')
    const original = await readFile(join(liveArchive, 'conversation.json'))
    await cp(liveArchive, join(project.dir, 'kernel'), { recursive: true, errorOnExist: true })
    const runs = await f.runs(project)
    const live = runs.find((run) => run.id === '094518b8-e6d6-4790-af6d-2889cb9f80f4')
      ?? runs.filter((run) => run.mode === 'live' && run.status === 'completed')
        .sort((a, b) => b.nodes.length - a.nodes.length)[0]
    assert.ok(live?.nodes.length >= 6)
    // A normal link picks the latest run. A missing run falls back to the same default.
    const history = page.getByRole('combobox', { name: '运行记录' })
    await page.goto(project.href + '&run=absent-from-this-project')
    await history.waitFor()
    const defaultNodes = await page.locator('[data-graph-node]').evaluateAll((nodes) => nodes.map((node) => node.dataset.graphNode))
    assert.ok(defaultNodes.length)
    assert.equal(await history.inputValue(), '')
    await page.goto(project.href + '&run=' + live.id)
    await history.waitFor()
    assert.equal(await history.inputValue(), 'run:' + live.id)
    assert.equal(await tab(page, '执行').getAttribute('aria-selected'), 'true')
    const primary = page.getByRole('region', { name: '任务依赖图' })
    await primary.waitFor()
    await f.screenshot('12-run-link-first-view-1440')
    const width = await narrow(page)
    const cards = primary.locator('[data-graph-node]')
    assert.equal(await cards.count(), live.nodes.length)
    await primary.focus()
    for (const card of await cards.all()) {
      await page.keyboard.press('Tab')
      assert.equal(await card.evaluate((element) => element === document.activeElement), true)
      await page.keyboard.press('Space')
      assert.equal(await card.getAttribute('aria-pressed'), 'true')
    }
    const check = live.nodes.find(({ stage }) => stage === 'verify')
    await node(page, check.id).click()
    await page.getByRole('complementary', { name: '节点详情' }).getByText('同时执行', { exact: true }).waitFor()
    const narrowGraph = await checkWires(page, live)
    await f.screenshot('08-archived-live-graph-1280')
    await button(page, '展开工作区').click()
    await page.locator('.shell.expanded').waitFor()
    const expandedGraph = await checkWires(page, live)
    await f.screenshot('09-archived-live-graph-expanded-1280')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => {
        window.copiedCollaborationLink = text
      } } })
    })
    await button(page, '复制协作链接').click()
    await page.getByText('已复制协作链接', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.copiedCollaborationLink), project.href + '&run=' + live.id)
    assert.deepEqual(await readFile(join(liveArchive, 'conversation.json')), original)
    assert.deepEqual(f.posts, [])
    assert.equal(f.reads.length, 2)
    t.diagnostic(`Chrome ${f.browser.version()}; linked run ${live.id}; ${width}px narrow stage; ${live.nodes.length} actual nodes; ${JSON.stringify({ narrowGraph, expandedGraph })}`)
  })
