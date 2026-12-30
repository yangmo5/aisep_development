import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { purchasing } from './project-understanding-fixture.mjs'

// The revocation endpoint is deliberately simulated here. The real endpoint
// starts a model-backed turn; this test checks only the UI's request and result
// handling, including a rejected change, without making a model call.
test('overview default control preserves the draft and reports blocked and successful outcomes', async (t) => {
  const studio = resolve(import.meta.dirname, '..')
  const entry = await readFile(join(studio, 'index.html'), 'utf8')
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets',
    bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' },
    plugins: [{
      name: 'header-callback-probe',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/KernelNavigation\.jsx$/ }, () => ({ path: 'header-probe', namespace: 'header-probe' }))
        builder.onLoad({ filter: /.*/, namespace: 'header-probe' }, () => ({ resolveDir: studio, loader: 'jsx', contents: `
          import React from 'react';
          import { WorkspaceHeader as ActualHeader, WorkspaceRuleReturn } from './src/KernelNavigation.jsx';
          export { WorkspaceRuleReturn };
          export function WorkspaceHeader(props) {
            return <><ActualHeader {...props}/><button data-testid="header-blueprint-probe"
              onClick={() => props.onChangeRightMode('blueprint')}>Open overview through header callback</button></>;
          }
        ` }))
      },
    }],
  })
  const assets = new Map(bundle.outputFiles.map((file) => ['/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', source: file.contents,
  }]))
  assets.set('/', { type: 'text/html; charset=utf-8', source: entry
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })

  const projectId = 'p_20261230_uview1'
  const defaultRule = { id: 'positive-stock', label: '库存不能为负', summary: '库存数量至少为零', reversible: true, active: true }
  let active = true, block = true, removalRequested = false
  const revocations = [], unexpectedPosts = [], errors = []
  const kernel = () => ({
    session: 'understanding-default-test',
    actors: [{ id: 'keeper-1', roles: ['keeper'] }], history: [],
    current: { ...purchasing, contract: { ...purchasing.contract,
      gaps: [{ text: '退货申请由谁批准还没定。', sources: ['request'] }] },
      number: 1, request: 'default-v1', aiDefaults: active ? [defaultRule] : [] },
    ...(removalRequested && { preview: { ...purchasing, number: 1, request: 'remove-default-preview',
      visibility: [], actionImpact: [], stepCount: 1,
      aiDefaults: [{ ...defaultRule, revocationRequested: true }] } }),
  })
  const turns = [{ requestId: 'default-v1', initial: true, status: 'prototype', text: '记录库存', result: { message: '已准备试用。' } }]
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const json = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    let body = {}
    if (req.method === 'POST') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    }
    if (url.pathname === '/api/projects') return json({ projects: [{ id: projectId, title: '库存规则验收', trialBackend: 'kernel' }] })
    const base = `/api/projects/${projectId}/requirement-space`
    if (url.pathname === `${base}/workbench`) return json({ kernel: kernel() })
    if (url.pathname === `${base}/conversation` && req.method === 'GET') {
      return json(url.searchParams.has('progress') ? { running: false, steps: [] } : { turns })
    }
    if (url.pathname === `${base}/kernel-frame`) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end('<!doctype html><title>试用</title><input id="draft" value="保留收货草稿">')
    }
    if (url.pathname === `/api/kernel/${projectId}/revoke-default` && req.method === 'POST') {
      revocations.push(body)
      if (block) return json({ turn: { requestId: body.requestId, status: 'blocked', result: { unimplemented: { code: 'BUSINESS_REGRESSION' } } } })
      removalRequested = true
      return json({ kernel: kernel(), turn: { requestId: body.requestId, status: 'note', result: {} } })
    }
    if (req.method === 'POST') unexpectedPosts.push({ path: url.pathname, body })
    const asset = assets.get(url.pathname)
    res.writeHead(asset ? 200 : 404, asset && { 'content-type': asset.type })
    res.end(asset?.source)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', serviceWorkers: 'block' })
  t.after(async () => {
    await context.close()
    await browser.close()
    await new Promise((done) => server.close(done))
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpectedPosts, [])
  })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${origin}/?project=${projectId}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.locator('#draft').fill('尚未提交的收货草稿')
  const composer = page.locator('.composer textarea')
  await composer.fill('尚未发送的对话草稿')
  const current = page.getByTestId('understanding-pill-current').locator('button.kup-bar')
  const overview = page.getByTestId('project-understanding-view')
  const defaults = overview.locator('.ku-defaults')
  const headerProbe = page.getByTestId('header-blueprint-probe')
  await headerProbe.click()
  await overview.waitFor()
  assert.match(await overview.innerText(), /当前工作版 V1/u)
  assert.match(await overview.innerText(), /仍待决定[\s\S]*退货申请由谁批准还没定/u)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.waitForFunction(() => document.activeElement === document.querySelector('[data-testid="header-blueprint-probe"]'))
  assert.equal(await frame.locator('#draft').inputValue(), '尚未提交的收货草稿')
  await current.click()
  await defaults.locator('summary').click()
  await defaults.getByText('库存不能为负').waitFor()
  assert.equal(revocations.length, 0, 'opening the overview must not request a change')
  await defaults.getByRole('button', { name: '请求关闭', exact: true }).click()
  await overview.waitFor({ state: 'detached' })
  await page.locator('.k-error').waitFor()
  assert.equal(revocations[0].defaultId, defaultRule.id)
  assert.doesNotMatch(await page.locator('body').innerText(), /已关闭该默认规则/u)
  assert.equal(await composer.inputValue(), '尚未发送的对话草稿')
  assert.equal(await frame.locator('#draft').inputValue(), '尚未提交的收货草稿')

  await current.click()
  await defaults.locator('summary').click()
  await defaults.getByText('库存不能为负').waitFor()
  block = false
  await defaults.getByRole('button', { name: '请求关闭', exact: true }).click()
  await overview.waitFor({ state: 'detached' })
  await page.getByText('已提出关闭请求，请核对预览后决定是否采用。', { exact: true }).waitFor()
  assert.equal(revocations.length, 2)
  assert.equal(revocations[1].defaultId, defaultRule.id)
  assert.equal(await composer.inputValue(), '尚未发送的对话草稿')
  await current.click()
  await overview.waitFor()
  await overview.locator('.ku-defaults summary').click()
  await overview.getByText('已请求关闭，是否落实待核对', { exact: false }).waitFor()
  assert.equal(active, true, 'the adopted version remains active until an explicit adoption')
})
