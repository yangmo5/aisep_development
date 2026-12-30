import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempDisposableSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { ids, journal, postJson, previewChain, seedLibrary } from '../../kernel/test/kernel-library-fixture.mjs'

test('delivery follows the active preview unless a revision was explicitly requested', { timeout: 90_000 }, async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'delivery-preview-'))
  t.after(async () => {
    await browser?.close()
    await app?.close()
    if (server?.listening) await new Promise(resolve => server.close(resolve))
    temp.remove()
  })
  let browser, app, server
  const studio = resolve(import.meta.dirname, '..')
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true,
    outdir:'assets', platform:'browser', write:false, loader:{ '.woff2':'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0
  app = studioKernel({ dataRoot:temp.path, modelClient:{ async chat() {
    modelCalls++
    throw new Error('Unexpected model call')
  } } })
  server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type':'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type':path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}`
  const { project } = await postJson(url + '/api/projects', { title:'修订选择验收' }).then(res => res.json())
  const fixture = seedLibrary(join(temp.path, 'projects', project.id))
  const preview = previewChain(fixture).map(recipe => ({ ...recipe, token:randomUUID(), preserveRows:true }))
  journal(fixture, { preview })

  browser = await chromium.launch({ channel:'chrome', headless:true })
  const context = await browser.newContext({ viewport:{ width:1280, height:800 }, locale:'zh-CN', serviceWorkers:'block' })
  await context.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const writes = [], reviews = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    const { pathname } = new URL(req.url())
    if (req.method() === 'POST' || pathname.startsWith('/__build')) {
      const body = pathname.endsWith('/kernel') ? req.postDataJSON() : null
      if (body?.method === 'export' && body.reviewOnly) { reviews.push(body); return }
      const action = body?.method ?? pathname
      if (!['caps', 'query', 'draftReceipts'].includes(action)) writes.push(action)
    }
  })
  const tab = name => page.getByRole('tab', { name, exact:true })
  const delivery = page.getByRole('region', { name:'代码与交付', exact:true })
  const selector = delivery.getByLabel('文件修订')
  const source = delivery.getByLabel('所选文件源码')
  const follow = delivery.getByRole('button', { name:'跟随当前稿', exact:true })
  const generate = page.getByRole('button', { name:'生成应用', exact:true })
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  async function showsRevision(requestId, label, limit) {
    await delivery.locator('.kl-revision').getByText(label, { exact:true }).waitFor()
    assert.equal(await selector.inputValue(), requestId)
    await source.waitFor()
    const lines = await source.locator('.kl-code-line').evaluateAll(rows => rows.map(row => row.lastChild.textContent))
    assert.equal(JSON.parse(lines.join('\n')).invariants[0].check[1][2][2], limit)
  }

  await page.goto(`${url}/?project=${project.id}`)
  await frame.getByRole('heading', { name:'两次预览', exact:true }).waitFor()
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name:'关闭设置' }).click()
  await tab('交付').click()
  await showsRevision(ids.lastPreview, '预览 · V2', 12)
  assert.ok(await generate.isDisabled())

  await selector.selectOption('')
  await showsRevision('', '已采用 · V1', 10)
  await tab('原型').click()
  await tab('交付').click()
  await showsRevision('', '已采用 · V1', 10)
  await follow.click()
  await showsRevision(ids.lastPreview, '预览 · V2', 12)

  await tab('规格').click()
  await page.getByRole('region', { name:'本轮请求与依据', exact:true })
    .getByRole('button', { name:'知识与依据', exact:true }).click()
  const knowledge = page.getByRole('region', { name:'知识库', exact:true })
  const adoptedRound = knowledge.locator('.kl-round').filter({ hasText:'已采用 · V1' })
  if (await adoptedRound.getAttribute('aria-expanded') === 'false') await adoptedRound.click()
  await knowledge.locator('.kl-rules > li').filter({ hasText:'invariants.bound' })
    .getByRole('button', { name:'源码', exact:true }).click()
  await showsRevision(ids.adopted, '已采用 · V1', 10)
  assert.ok(await source.locator('.kl-code-line[data-located]').count() > 2)
  await follow.click()
  await showsRevision(ids.lastPreview, '预览 · V2', 12)

  await tab('原型').click()
  await page.getByTestId('kernel-undo').click()
  await frame.getByRole('heading', { name:'一次预览', exact:true }).waitFor()
  await tab('交付').click()
  await showsRevision(ids.firstPreview, '预览 · V2', 11)
  await selector.selectOption('')
  await showsRevision('', '已采用 · V1', 10)
  await selector.selectOption(ids.firstPreview)
  await showsRevision(ids.firstPreview, '预览 · V2', 11)
  await tab('原型').click()
  await page.getByTestId('kernel-discard').click()
  await frame.getByRole('heading', { name:'用品登记', exact:true }).waitFor()
  await tab('交付').click()
  await delivery.getByText('此修订已不可用。', { exact:true }).waitFor()
  assert.equal(await source.count(), 0)
  await follow.click()
  await showsRevision('', '已采用 · V1', 10)

  await tab('原型').click()
  await page.getByRole('button', { name:'更多试用操作', exact:true }).click()
  await page.getByRole('button', { name:'重新预览', exact:true }).click()
  await frame.getByRole('heading', { name:'一次预览', exact:true }).waitFor()
  await tab('交付').click()
  await showsRevision(ids.firstPreview, '预览 · V2', 11)
  assert.ok(await generate.isDisabled())
  await tab('原型').click()
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state:'hidden' })
  await tab('交付').click()
  await showsRevision('', '已采用 · V2', 11)
  await selector.selectOption(ids.adopted)
  await showsRevision(ids.adopted, '历史 · V1', 10)
  await follow.click()
  await showsRevision('', '已采用 · V2', 11)
  await generate.click()
  const review = page.getByTestId('kernel-export-review')
  await review.getByRole('heading', { name:'生成应用 · V2' }).waitFor()
  await review.getByRole('button', { name:'返回原型', exact:true }).click()
  assert.ok(await review.isHidden())
  assert.deepEqual(writes, ['undo', 'discard', 'preview', 'adopt'])
  assert.equal(reviews.length, 1)
  assert.deepEqual(errors, [])
  assert.equal(modelCalls, 0)
  t.diagnostic('Chrome ' + browser.version() + ' · preview revisions, rule links and adopted-only review')
})
