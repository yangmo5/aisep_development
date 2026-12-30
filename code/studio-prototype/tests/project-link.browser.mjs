import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { basename, join, resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { kernelProject } from '../src/kernel-client.mjs'

const studio = resolve(import.meta.dirname, '..')
const origin = 'https://studio.invalid'
const targetId = 'p_20261223_target'
let browser
let assets

before(async () => {
  const { outputFiles } = await build({
    absWorkingDir: studio,
    entryPoints: ['src/main.jsx'],
    bundle: true,
    outdir: 'assets',
    platform: 'browser',
    write: false,
    minify: true,
    loader: { '.woff2': 'dataurl' },
  })
  assets = new Map(
    outputFiles.map(({ path, contents }) => [
      '/assets/' + basename(path),
      {
        contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript',
        body: Buffer.from(contents),
      },
    ]),
  )
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  })
})

after(async () => browser?.close())

function sample(id, title) {
  return {
    id,
    kind: 'board',
    title,
    actor: 'a',
    versions: [],
    turns: [],
    drafts: {},
    rows: [],
    rules: { review: true },
  }
}

function linked(localId, remoteId, title) {
  return {
    ...kernelProject(),
    id: localId,
    remoteId,
    title,
    actor: 'b',
    drafts: { start: { text: '保留原话' }, b: { text: '保留答复' } },
    turns: [{ requestId: 'answer-1', text: '保留答复记录' }],
    preview: { id: 'preview-1', text: '保留模式' },
    versions: [{ rate: 15 }],
  }
}

function state(current) {
  return {
    kernelWorkspace: true,
    projects: [
      linked('local-target', targetId, '旧标题'),
      linked('local-other', 'p_20261223_other', '另一个项目'),
      { ...kernelProject(), id: 'local-third', remoteId: 'p_20261223_third', title: '第三个项目' },
    ],
    current,
    en: false,
    developer: false,
  }
}

function pageHtml() {
  return readFile(join(studio, 'index.html'), 'utf8').then((html) =>
    html.replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace(
      '/src/main.jsx',
      '/assets/main.js',
    ),
  )
}

async function open(t, url, stored, { delayList = 0 } = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'zh-CN',
    offline: true,
    serviceWorkers: 'block',
  })
  const errors = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  await context.addInitScript(
    ({ value }) => localStorage.setItem('aisep.studio.design.4.qa', JSON.stringify(value)),
    { value: stored },
  )
  const html = await pageHtml()
  await context.route('**/*', async (route) => {
    const request = route.request()
    const requestUrl = new URL(request.url())
    if (requestUrl.origin !== origin) {
      errors.push(`${request.method()} ${requestUrl.href}`)
      return route.abort()
    }
    if (request.method() !== 'GET') {
      errors.push(`${request.method()} ${requestUrl.pathname}`)
      return route.abort()
    }
    if (requestUrl.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (assets.has(requestUrl.pathname)) return route.fulfill(assets.get(requestUrl.pathname))
    if (requestUrl.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
    if (requestUrl.pathname === '/api/providers') return route.fulfill({ json: { models: [], harnesses: [] } })
    if (requestUrl.pathname === '/api/projects') {
      if (delayList) await new Promise((resolve) => setTimeout(resolve, delayList))
      return route.fulfill({
        json: {
          projects: [
            { id: targetId, title: '同名运行结果', trialBackend: 'kernel' },
            { id: 'p_20261223_other', title: '同名运行结果', trialBackend: 'kernel' },
            { id: 'p_20261223_third', title: '第三个项目', trialBackend: 'kernel' },
          ],
        },
      })
    }
    const match = requestUrl.pathname.match(
      /^\/api\/projects\/([^/]+)\/requirement-space\/(workbench|conversation|delivery)$/u,
    )
    if (match) {
      if (match[2] === 'workbench') return route.fulfill({ json: { kernel: { session: 's1' } } })
      if (match[2] === 'delivery') return route.fulfill({ json: { running: {} } })
      return route.fulfill({ json: { turns: [], prototypeTitle: '同名运行结果' } })
    }
    errors.push(`${request.method()} ${requestUrl.pathname}`)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(6000)
  await page.goto(origin + url)
  return { page }
}

test('a project link resolves the exact remoteId and keeps the local project state', async (t) => {
  const { page } = await open(t, `/?qa&project=${targetId}`, state('local-third'))
  await page.waitForFunction(
    (id) => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')).current === id,
    'local-target',
  )
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
  const selected = saved.projects.find((project) => project.remoteId === 'p_20261223_target')
  assert.equal(selected.id, 'local-target')
  assert.equal(saved.current, 'local-target')
  assert.equal(selected.actor, 'b')
  assert.deepEqual(selected.drafts, { start: { text: '保留原话' }, b: { text: '保留答复' } })
  assert.deepEqual(selected.turns, [{ requestId: 'answer-1', text: '保留答复记录' }])
  assert.deepEqual(selected.preview, { id: 'preview-1', text: '保留模式' })
  assert.equal(await page.evaluate(() => location.search), `?qa&project=${targetId}`)
  assert.equal(await page.evaluate(() => location.hash), '')
  assert.equal(await page.evaluate(() => location.href.includes('保留')), false)
})

test('a late project list cannot undo a manual switch and clearing the link keeps QA mode', async (t) => {
  const { page } = await open(t, `/?qa&project=${targetId}`, state('local-third'), { delayList: 350 })
  await page.locator('.sidebar .projects button').filter({ hasText: '第三个项目' }).click()
  assert.equal(await page.evaluate(() => location.search), '?qa')
  await page.waitForTimeout(500)
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
  assert.equal(saved.current, 'local-third')
  assert.notEqual(saved.current, 'local-target')
})

test('an unknown project link reports no switch and does not select the first returned project', async (t) => {
  const { page } = await open(t, '/?qa&project=p_20261223_missing', state('local-third'))
  await page.getByRole('status').filter({ hasText: '未找到链接中的项目' }).waitFor()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
  assert.equal(saved.current, 'local-third')
  assert.notEqual(saved.current, 'p_20261223_target')
  assert.equal(await page.evaluate(() => location.search), '?qa&project=p_20261223_missing')
})
