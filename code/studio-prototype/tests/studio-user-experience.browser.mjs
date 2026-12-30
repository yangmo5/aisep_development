import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempDisposableSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { journal, postJson, seedLibrary } from '../../kernel/test/kernel-library-fixture.mjs'

test('project context, discussion layout and package-check status stay distinct in the real Studio', { timeout: 90_000 }, async (t) => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-user-language-'))
  const studio = resolve(import.meta.dirname, '..')
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map((file) => ['/assets/' + basename(file.path), file.contents]))
  const html = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0
  const deny = { async chat() { modelCalls++; throw Error('Unexpected model request') } }
  const app = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {},
    newTrialBackend: 'kernel', titleModelClient: deny }, modelClient: deny })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  let browser
  t.after(async () => { await browser?.close(); await app.close(); await new Promise((done) => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  const create = async (body) => (await postJson(origin + '/api/projects', body).then((res) => res.json())).project
  const custom = await create({ title: '用品' })
  const automatic = await create({ title: '用品', titleSource: 'opening' })
  seedLibrary(join(temp.path, 'projects', custom.id))
  const fixture = seedLibrary(join(temp.path, 'projects', automatic.id))
  fixture.turns[1].result.aiDefaults = [{ id: 'legacy-unknown', label: '旧建议', attribution: 'unknown',
    ruleRefs: ['commands.create'] }]
  fixture.turns.push({ requestId: 'question-only', status: 'answered', text: '另一人能看到哪些记录？',
    result: { message: '根据当前规则：\n\n- **本人**：查看自己的记录。\n- **其他人**：不能查看本人的记录。' },
    understanding: { requestId: 'question-only', topic: '用品', phase: 'discussion', version: 1,
      summary: '根据当前规则：\n\n- **本人**：查看自己的记录。\n- **其他人**：不能查看本人的记录。' } })
  journal(fixture)

  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(15000)
  let checksPassed = true
  // The fake release exercises only UI status wording; it is not acceptance evidence.
  await page.route('**/kernel?view=sources*', async (route) => {
    const response = await route.fetch(), body = await response.json()
    body.releases = body.revision ? [{ id: 'synthetic-release', number: body.revision.number,
      hash: body.revision.hash, pageHash: body.revision.pageHash, matches: true, integrity: 'verified',
      checks: { acceptance: { passed: checksPassed, strictAligned: true } } }] : []
    body.runningReleases = {}
    await route.fulfill({ response, json: body })
  })
  await page.goto(`${origin}/?project=${custom.id}`)
  await page.getByTestId('reexport-app').waitFor()
  assert.equal(await page.getByTestId('reexport-app').innerText(), '随包检查通过 V1')
  assert.match(await page.getByTestId('reexport-app').getAttribute('title'), /独立验收和真人批准需另看证据/u)
  assert.equal(await page.locator('.title-btn').innerText(), '用品')
  const directory = page.getByRole('navigation', { name: '最近项目' })
  await directory.getByText('一份个人用品登记', { exact: true }).waitFor()
  await directory.getByText('一份个人用品登记', { exact: true }).click()
  await page.frameLocator('iframe[data-kernel-frame]').getByRole('heading', { name: '用品登记' }).waitFor()
  await page.getByTestId('understanding-pill-current').locator('.kup-bar').click()
  const overview = page.getByTestId('project-understanding-view')
  assert.equal(await overview.locator('.ku-turn-summary li').count(), 2)
  assert.doesNotMatch(await overview.locator('.ku-turn-summary').innerText(), /\*\*/u)
  assert.doesNotMatch(await overview.innerText(), /本轮变化/u)
  assert.match(await overview.innerText(), /讨论中/u)
  checksPassed = false
  await page.reload()
  await page.getByTestId('reexport-app').waitFor()
  assert.equal(await page.getByTestId('reexport-app').innerText(), '已打包 V1')
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  assert.match(await page.getByTestId('exported-view-delivery').innerText(), /已打包 V1/u)
  await page.getByRole('tab', { name: '规格', exact: true }).click()
  await page.getByTestId('developer-provisional-defaults').locator('summary').click()
  await page.getByTestId('trace-decision-legacy-unknown').click()
  const trace = page.getByTestId('developer-decision-trace')
  await trace.waitFor()
  assert.match(await trace.innerText(), /来源未知/u)
  assert.match(await trace.getByTestId('trace-delivery-status').innerText(), /尚未导出匹配包/u)
  checksPassed = true
  await page.reload()
  await page.getByTestId('exported-view-delivery').waitFor()
  assert.match(await page.getByTestId('exported-view-delivery').innerText(), /随包检查通过 V1 · 查看交付/u)
  assert.equal(modelCalls, 0)
  assert.deepEqual(errors, [])
  t.diagnostic(`Chrome ${browser.version()} · synthetic package status; no model requests`)
})
