import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'

const studio = resolve(import.meta.dirname, '../../../../../code/studio-prototype')
const require = createRequire(import.meta.url)
const { build } = require(resolve(studio, 'node_modules/esbuild'))
const { chromium } = require(resolve(studio, '../node_modules/playwright'))
const output = import.meta.dirname
const screenshots = join(output, 'screenshots')
const origin = 'https://studio.invalid'
const targetId = 'p_20261223_target'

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
    id: localId,
    remoteId,
    backend: 'kernel',
    title,
    actor: 'b',
    versions: [{ rate: 15 }],
    turns: [{ requestId: 'answer-1', text: '保留答复记录' }],
    drafts: { start: { text: '保留原话' }, b: { text: '保留答复' } },
    preview: { id: 'preview-1', text: '保留模式' },
    rows: [],
    rules: {},
  }
}

function state(current) {
  return {
    kernelWorkspace: true,
    projects: [
      linked('local-target', targetId, '旧标题'),
      linked('local-other', 'p_20261223_other', '另一个旧标题'),
      sample('sample', '样例项目'),
      sample('other-sample', '另一个样例'),
    ],
    current,
    en: false,
    developer: false,
  }
}

async function pageHtml() {
  const html = await readFile(join(studio, 'index.html'), 'utf8')
  return html
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
}

async function makeAssets() {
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
  return new Map(
    outputFiles.map(({ path, contents }) => [
      '/assets/' + basename(path),
      {
        contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript',
        body: Buffer.from(contents),
      },
    ]),
  )
}

async function openScenario(browser, assets, html, { url, stored, viewport, delayList = 0 }) {
  const context = await browser.newContext({ viewport, locale: 'zh-CN', offline: true, serviceWorkers: 'block' })
  const errors = []
  await context.addInitScript(
    ({ value }) => localStorage.setItem('aisep.studio.design.4.qa', JSON.stringify(value)),
    { value: stored },
  )
  await context.route('**/*', async (route) => {
    const request = route.request()
    const requestUrl = new URL(request.url())
    if (requestUrl.origin !== origin || request.method() !== 'GET') {
      errors.push(`${request.method()} ${requestUrl.href}`)
      return route.abort()
    }
    if (requestUrl.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (assets.has(requestUrl.pathname)) return route.fulfill(assets.get(requestUrl.pathname))
    if (requestUrl.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
    if (requestUrl.pathname === '/api/projects') {
      if (delayList) await new Promise((resolve) => setTimeout(resolve, delayList))
      return route.fulfill({
        json: {
          projects: [
            { id: targetId, title: '同名运行结果', trialBackend: 'kernel' },
            { id: 'p_20261223_other', title: '同名运行结果', trialBackend: 'kernel' },
          ],
        },
      })
    }
    const match = requestUrl.pathname.match(
      /^\/api\/projects\/([^/]+)\/requirement-space\/(workbench|conversation)$/u,
    )
    if (match) {
      if (match[2] === 'workbench') return route.fulfill({ json: { kernel: { session: 's1' } } })
      return route.fulfill({ json: { turns: [], prototypeTitle: '同名运行结果' } })
    }
    errors.push(`${request.method()} ${requestUrl.pathname}`)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(6000)
  await page.goto(origin + url)
  return { context, page, errors }
}

async function run() {
  await mkdir(screenshots, { recursive: true })
  const assets = await makeAssets()
  const html = await pageHtml()
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  })
  const report = {
    generatedAt: new Date().toISOString(),
    origin,
    browser: 'Chrome channel via Playwright, offline context',
    api: 'GET only for page assets, /api/projects, workbench and conversation',
    scenarios: [],
  }
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
    ]) {
      const size = `${viewport.width}x${viewport.height}`
      const opened = await openScenario(browser, assets, html, {
        viewport,
        url: `/?qa&project=${targetId}`,
        stored: state('sample'),
      })
      await opened.page.waitForFunction(
        (id) => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')).current === id,
        'local-target',
      )
      const openShot = `link-open-${size}.png`
      await opened.page.screenshot({ path: join(screenshots, openShot) })
      const openedState = await opened.page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
      assert.equal(openedState.current, 'local-target')
      assert.equal(await opened.page.evaluate(() => location.search), `?qa&project=${targetId}`)
      assert.deepEqual(
        openedState.projects.find((project) => project.remoteId === targetId).drafts,
        { start: { text: '保留原话' }, b: { text: '保留答复' } },
      )
      report.scenarios.push({
        name: 'remoteId exact link',
        viewport,
        screenshot: `screenshots/${openShot}`,
        current: openedState.current,
        urlSearch: await opened.page.evaluate(() => location.search),
        errors: opened.errors,
      })
      await opened.context.close()

      const switched = await openScenario(browser, assets, html, {
        viewport,
        url: `/?qa&project=${targetId}`,
        stored: state('sample'),
        delayList: 350,
      })
      await switched.page.locator('.sidebar .projects button').filter({ hasText: '另一个样例' }).click()
      const switchedShot = `manual-switch-${size}.png`
      await switched.page.screenshot({ path: join(screenshots, switchedShot) })
      await switched.page.waitForTimeout(500)
      const switchedState = await switched.page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
      assert.equal(switchedState.current, 'other-sample')
      assert.equal(await switched.page.evaluate(() => location.search), '?qa')
      report.scenarios.push({
        name: 'late list after manual switch',
        viewport,
        screenshot: `screenshots/${switchedShot}`,
        current: switchedState.current,
        urlSearch: await switched.page.evaluate(() => location.search),
        errors: switched.errors,
      })
      await switched.context.close()
    }

    const unknown = await openScenario(browser, assets, html, {
      viewport: { width: 1280, height: 800 },
      url: '/?qa&project=p_20261223_missing',
      stored: state('sample'),
    })
    await unknown.page.getByRole('status').filter({ hasText: '未找到链接中的项目' }).waitFor()
    const unknownShot = 'unknown-link-1280x800.png'
    await unknown.page.screenshot({ path: join(screenshots, unknownShot) })
    const unknownState = await unknown.page.evaluate(() => JSON.parse(localStorage.getItem('aisep.studio.design.4.qa')))
    assert.equal(unknownState.current, 'sample')
    report.scenarios.push({
      name: 'unknown link',
      viewport: { width: 1280, height: 800 },
      screenshot: `screenshots/${unknownShot}`,
      current: unknownState.current,
      urlSearch: await unknown.page.evaluate(() => location.search),
      errors: unknown.errors,
    })
    await unknown.context.close()
  } finally {
    await browser.close()
  }
  assert.deepEqual(report.scenarios.flatMap((scenario) => scenario.errors), [])
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report, null, 2))
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
