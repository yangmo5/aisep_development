import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { purchasing } from './project-understanding-fixture.mjs'

test('user exclusions follow the visible version and each historical turn', { timeout: 60000 }, async (t) => {
  const studio = resolve(import.meta.dirname, '..')
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets', bundle: true,
    write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } })
  const assets = new Map(bundle.outputFiles.map(file => ['/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', source: file.contents,
  }]))
  const html = await readFile(join(studio, 'index.html'), 'utf8')
  assets.set('/', { type: 'text/html; charset=utf-8', source: html
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  const projectId = 'p_20261230_udecisions'
  const reject = { id: 'user-reminder', origin: 'user', label: '提醒功能', summary: '暂时不要提醒功能。',
    active: false, decisionStatus: 'rejected', attribution: 'recorded', sourceRef: 'reject/turn' }
  const restore = { ...reject, active: true, decisionStatus: 'accepted' }
  const suggestion = { id: 'default-qty', label: '数量不能为负', summary: '数量至少为零', active: true }
  const spec = { ...purchasing, number: 1, request: 'first', aiDefaults: [suggestion], userDecisions: [reject] }
  let mode = 'current'
  const turns = [
    { requestId: 'first', initial: true, status: 'prototype', text: '记录库存', result: { message: '已准备试用。' },
      understanding: { version: 1, phase: 'adopted', userDecisions: [] } },
    { requestId: 'reject', status: 'answered', text: reject.summary, result: { message: '已记下。' },
      understanding: { version: 1, phase: 'discussion', userDecisions: [reject] } },
    { requestId: 'legacy', status: 'answered', text: '旧归档', result: { message: '继续。' },
      understanding: { version: 1, phase: 'discussion' } },
    { requestId: 'uncertain', status: 'answered', text: '存档缺少依据', result: { message: '继续。' },
      understanding: { version: 1, phase: 'discussion', userDecisions: [{ ...reject, attribution: 'unknown' }] } },
    { requestId: 'paraphrase', status: 'answered', text: '继续整理', result: { message: '继续。' },
      understanding: { version: 1, phase: 'discussion', userDecisions: [{ ...reject, summary: '摘要不是用户原话' }] } },
    { requestId: 'future', status: 'answered', text: '之前的讨论', result: { message: '继续。' },
      understanding: { version: 1, phase: 'discussion', userDecisions: [{ ...reject, sourceRef: 'restore/turn', summary: '恢复提醒功能。' }] } },
    { requestId: 'restore', status: 'note', text: '恢复提醒功能。', result: { message: '请核对。' },
      understanding: { version: 1, phase: 'preview', userDecisions: [restore] } },
  ]
  const kernel = () => ({ session: 'understanding-user-decisions', actors: [{ id: 'keeper-1', roles: ['keeper'] }], history: [],
    current: { ...spec, userDecisions: mode === 'adopted' ? [restore] : [reject] },
    ...(mode === 'preview' && { preview: { ...spec, request: 'restore', userDecisions: [restore],
      visibility: [], actionImpact: [], stepCount: 1 } }),
  })
  const unexpectedPosts = [], errors = []
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = data => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    let body = {}
    if (req.method === 'POST') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk)
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    }
    if (url.pathname === '/api/projects') return json({ projects: [{ id: projectId, title: '库存登记', trialBackend: 'kernel' }] })
    const base = `/api/projects/${projectId}/requirement-space`
    if (url.pathname === `${base}/workbench`) return json({ kernel: kernel() })
    if (url.pathname === `${base}/conversation` && req.method === 'GET') return json(url.searchParams.has('progress') ? { running: false, steps: [] } : { turns })
    if (url.pathname === `${base}/kernel-frame`) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end('<title>试用</title><p>原型</p><script>parent.postMessage({type:"aisep:form-ready"},"*")</script>')
    if (url.pathname === `${base}/kernel` && req.method === 'POST' && ['discard', 'adopt'].includes(body.method)) {
      mode = body.method === 'discard' ? 'current' : 'adopted'
      return json({ kernel: kernel() })
    }
    if (req.method === 'POST') unexpectedPosts.push({ path: url.pathname, body })
    const asset = assets.get(url.pathname)
    res.writeHead(asset ? 200 : 404, asset && { 'content-type': asset.type }); res.end(asset?.source)
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  t.after(async () => { await context.close(); await browser.close(); await new Promise(done => server.close(done));
    assert.deepEqual(errors, []); assert.deepEqual(unexpectedPosts, []) })
  await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage(); page.setDefaultTimeout(7000)
  const shotDir = process.env.AISEP_UNDERSTANDING_SHOTS
  const shot = async (name) => {
    if (!shotDir) return
    await mkdir(shotDir, { recursive: true })
    await page.frameLocator('iframe').locator('body').waitFor({ state: 'visible' })
    await page.waitForTimeout(1000)
    await page.screenshot({ path: join(shotDir, `${name}.png`) })
  }
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${origin}/?project=${projectId}`)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  const overview = page.getByTestId('project-understanding-view')
  const exclusions = overview.getByTestId('ku-user-decisions')
  await exclusions.getByText('提醒功能', { exact: true }).waitFor()
  assert.match(await exclusions.innerText(), /已排除[\s\S]*暂时不要提醒功能。/u)
  assert.doesNotMatch(await exclusions.innerText(), /建议|已删除/u)
  assert.doesNotMatch(await overview.locator('.ku-defaults').innerText(), /提醒功能/u)
  await shot('simulated-current-1440')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot('simulated-current-1280')
  await page.setViewportSize({ width: 1440, height: 900 })
  const select = overview.getByLabel('按对话轮次查看项目理解')
  await select.selectOption('first')
  assert.equal(await exclusions.count(), 0)
  await select.selectOption('reject')
  assert.match(await exclusions.innerText(), /暂时不要提醒功能。/u)
  await select.selectOption('legacy')
  assert.equal(await exclusions.count(), 0)
  assert.doesNotMatch(await overview.innerText(), /已排除项的完整依据|来源待核对/u)
  await shot('simulated-legacy-1440')
  await select.selectOption('uncertain')
  assert.equal(await exclusions.count(), 0)
  assert.match(await overview.innerText(), /提醒功能：\s*这项选择的来源待核对/u)
  await select.selectOption('paraphrase')
  assert.match(await exclusions.innerText(), /原话暂未核对/u)
  assert.doesNotMatch(await exclusions.innerText(), /你的原话|摘要不是用户原话/u)
  await select.selectOption('future')
  assert.match(await exclusions.innerText(), /原话暂未核对/u)
  assert.doesNotMatch(await exclusions.innerText(), /你的原话|恢复提醒功能/u)
  await overview.getByTestId('ku-back-to-latest').click()
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  mode = 'preview'; await page.reload()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  assert.equal(await exclusions.count(), 0, 'a proposed reacceptance must not appear as an active exclusion')
  await shot('simulated-preview-1440')
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('kernel-discard').click()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  assert.match(await exclusions.innerText(), /暂时不要提醒功能。/u)
  await shot('simulated-discard-1440')
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  mode = 'preview'; await page.reload()
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  assert.equal(await exclusions.count(), 0)
  await shot('simulated-adopt-1440')
  await page.reload()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  assert.equal(await exclusions.count(), 0)
  await shot('simulated-refresh-1440')
})
