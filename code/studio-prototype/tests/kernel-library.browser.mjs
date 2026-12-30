import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempDisposableSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { exportApplication } from '../../kernel/export/index.mjs'
import { adoptAppearance, answer, ids, postJson, seedLibrary, startPackage } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const evidenceDir = process.env.AISEP_LIBRARY_EVIDENCE && resolve(process.env.AISEP_LIBRARY_EVIDENCE)

async function serveWorkspace(directory) {
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true,
    outdir:'assets', platform:'browser', write:false, minify:true, loader:{ '.woff2':'dataurl' } })
  const assets = new Map(outputFiles.map(({ path, contents }) => ['/assets/' + basename(path), contents]))
  const document = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0
  const live = studioKernel({ dataRoot:directory, modelClient:{ chat: async () => { modelCalls++; throw Error('Unexpected model call') } } })
  const server = createServer((req, res) => live.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    const data = assets.get(path)
    if (data) {
      res.setHeader('content-type', path.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8')
      return res.end(data)
    }
    if (path === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      return res.end(document)
    }
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = `http://127.0.0.1:${server.address().port}`
  return { url, modelCalls: () => modelCalls, async [Symbol.asyncDispose]() {
    await live.close()
    await new Promise(resolve => server.close(resolve))
  } }
}

async function capture(page, name, element) {
  if (!evidenceDir) return
  mkdirSync(evidenceDir, { recursive:true })
  await page.evaluate(() => document.fonts.ready)
  if (element) await element.screenshot({path:join(evidenceDir, name), animations:'disabled'})
  else await page.screenshot({path:join(evidenceDir, name), animations:'disabled'})
}

test('real React Studio browses bilingual knowledge, exact sources and two delivery packages without a model or build', { timeout: 120000 }, async t => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'kl-chrome-'))
  await using server = await serveWorkspace(temp.path)
  const { project } = await postJson(server.url + '/api/projects', { title:'用品登记' }).then(res => res.json())
  const fixture = seedLibrary(join(temp.path, 'projects', project.id))
  const directory = join(fixture.directory, 'exports')
  mkdirSync(directory)
  const first = exportApplication(fixture.first, join(directory, `V1-${randomUUID()}`))
  adoptAppearance(fixture)
  const second = exportApplication(fixture.second, join(directory, `V1-${randomUUID()}`))
  const acceptance = spawnSync(process.execPath, ['tests/acceptance.mjs'], { cwd:first.directory, encoding:'utf8',
    env:{ ...process.env, NODE_OPTIONS:'', NODE_PATH:'' }, timeout:30000, windowsHide:true })
  assert.equal(acceptance.status, 0, acceptance.stderr)
  const originalDatabase = statSync(fixture.database).mtimeMs
  const browser = await chromium.launch({ channel:'chrome', headless:true,
    args:['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport:{ width:1440, height:900 }, locale:'zh-CN', colorScheme:'light', serviceWorkers:'block' })
  await context.route('**/*', route => new URL(route.request().url()).origin === server.url ? route.continue() : route.abort())
  const page = await context.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__build'))
      requests.push({ method:request.method(), path:url.pathname, query:url.search,
        ...(request.method() === 'POST' && url.pathname.endsWith('/kernel') && { action:request.postDataJSON()?.method }) })
  })
  await page.goto(`${server.url}/?qa&project=${project.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.getByRole('heading', { name:'我的用品' }).waitFor()
  await page.waitForLoadState('networkidle')
  const before = requests.length
  const field = frame.getByRole('spinbutton')
  await field.fill('7')
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('dialog').locator('.sm-close').click()
  const openKnowledge = async () => {
    await page.getByLabel('开发者配置', { exact:true }).click()
    await page.getByRole('button', { name:'知识与技能', exact:true }).click()
  }
  await openKnowledge()
  const knowledge = page.getByRole('region', { name:'知识库', exact:true })
  await knowledge.getByRole('button', { name:/做一份个人用品登记/ }).first().waitFor()
  await knowledge.getByRole('button', { name:/做一份个人用品登记.*题卡/u }).click()
  await knowledge.getByText('原话限定读取人。').waitFor()
  assert.equal(await knowledge.getByText('发送无记录', { exact:true }).count(), 1)
  await capture(page, '01-knowledge-timeline-1440-zh-light.png')

  await knowledge.getByRole('button', { name:/做一份个人用品登记.*历史/u }).click()
  await knowledge.getByText(answer, { exact:true }).first().waitFor()
  const thirdQuestion = knowledge.locator('.kl-question').filter({ hasText:'数量格式错误后如何继续？' })
  await thirdQuestion.locator('summary').click()
  assert.ok(await thirdQuestion.getByText('首项有实践依据', { exact:true }).isVisible())
  assert.ok(await thirdQuestion.locator('li').filter({ hasText:'清空输入再重新录入。' }).getByText('与实答相同').isVisible())
  const source = knowledge.locator('.kl-rules > li').filter({ hasText:'invariants.bound' })
  await source.getByRole('button', { name:'源码', exact:true }).click()
  const delivery = page.getByRole('region', { name:'代码与交付', exact:true })
  await delivery.getByRole('button', { name:'invariants.bound', exact:true }).waitFor()
  assert.ok(await delivery.locator('.kl-code-line[data-located]').count() > 2)
  assert.equal(await delivery.getByLabel('文件修订').inputValue(), ids.adopted)
  await capture(page, '02-delivery-rule-source-1440-zh-light.png')

  await openKnowledge()
  await knowledge.getByRole('button', { name:'实践全库', exact:true }).click()
  await knowledge.getByRole('searchbox', { name:'搜索实践' }).fill('金额 精度')
  await knowledge.getByText('金额精度与门槛', { exact:true }).click()
  await knowledge.getByText('依据和理由', { exact:true }).waitFor()
  await capture(page, '03-knowledge-catalog-1440-zh-light.png')
  await knowledge.getByRole('combobox', { name:'实践版本' }).selectOption('1.0.0')
  await knowledge.getByRole('searchbox').fill('validation failure')
  await knowledge.getByText('表单错误定位', { exact:true }).waitFor()

  await page.setViewportSize({ width:1280, height:800 })
  const separator = page.getByRole('separator', { name:'调整对话宽度' })
  for (let i = 0; i < 16; i++) await separator.press('ArrowRight')
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-section="appearance"]').click()
  await settings.getByRole('button', { name:'English', exact:true }).click()
  await settings.locator('.sm-close').click()
  for (let i = 0; i < 12; i++) await page.getByRole('separator', { name:'Resize chat' }).press('ArrowRight')
  await page.getByRole('tab', { name:'Delivery', exact:true }).press('Enter')
  const english = page.getByRole('region', { name:'Code and delivery', exact:true })
  await english.getByLabel('Source revision').selectOption('')
  await english.getByRole('button', { name:'Page source', exact:true }).click()
  await english.getByLabel('Selected file source').getByText('我的用品', { exact:false }).first().waitFor()
  await english.getByRole('button', { name:'Compare previous revision', exact:true }).click()
  await english.getByLabel('Previous source').getByText('用品登记', { exact:false }).first().waitFor()
  assert.ok(await english.getByText('No check recorded for this page revision', { exact:true }).isVisible())
  assert.ok(await english.getByText('Reused from this business revision', { exact:true }).isVisible())
  await english.getByRole('button', { name:'Compare previous revision', exact:true }).click()
  const packages = english.locator('.kl-packages')
  const matching = packages.locator('.kl-rows > li > details').filter({ hasText: 'Matches review' })
  const otherExports = packages.locator('details.kl-other-releases').filter({ hasText: 'Other exports' })
  const old = otherExports.locator('.kl-rows > li > details').filter({ hasText:'Same business rules · Other page' })
  if (!await matching.evaluate(node => node.open)) await matching.locator('summary').click()
  assert.ok(await matching.getByText(second.releaseHash, { exact:true }).isVisible())
  assert.ok(await matching.getByText('No run recorded', { exact:true }).count() >= 2)
  await matching.locator('summary').click()
  await otherExports.locator('summary').first().click()
  await old.locator('summary').click()
  assert.ok(await old.getByText(first.releaseHash, { exact:true }).isVisible())
  assert.ok(await old.getByText('Passed', { exact:true }).isVisible())
  assert.ok(await old.getByText('1 additional scenarios · 2 steps; independence unknown', { exact:true }).isVisible())
  await page.emulateMedia({ colorScheme:'dark' })
  assert.match(await english.evaluate(el => getComputedStyle(el).backgroundColor), /^rgb\(21, 29, 44\)$/u)
  const desktop = await english.evaluate(el => ({ width:el.clientWidth, scrollWidth:el.scrollWidth,
    pageWidth:document.documentElement.clientWidth, pageScroll:document.documentElement.scrollWidth }))
  assert.equal(desktop.scrollWidth, desktop.width)
  assert.equal(desktop.pageScroll, desktop.pageWidth)
  // The current shell keeps this pane at 512px at 1280. Also exercise the
  // original <510px narrow-pane requirement in a slightly narrower desktop.
  await page.setViewportSize({ width:1268, height:800 })
  const narrow = await english.evaluate(el => ({ width:el.clientWidth, scrollWidth:el.scrollWidth,
    codeWidth:el.querySelector('.kl-code').clientWidth, codeScroll:el.querySelector('.kl-code').scrollWidth,
    pageWidth:document.documentElement.clientWidth, pageScroll:document.documentElement.scrollWidth }))
  assert.ok(narrow.width < 510, JSON.stringify(narrow))
  assert.equal(narrow.scrollWidth, narrow.width)
  assert.equal(narrow.pageScroll, narrow.pageWidth)
  await page.setViewportSize({ width:1280, height:800 })
  await old.locator('.kl-package-detail > div').filter({ hasText:'Packaged automated checks' }).scrollIntoViewIfNeeded()
  await capture(page, '04-delivery-checks-1280-en-dark.png')
  await old.locator('summary').click()
  await packages.getByRole('heading', { name:'Exported packages' }).scrollIntoViewIfNeeded()
  await capture(page, '05-delivery-packages-1280-en-dark.png')

  const viewRequests = requests.slice(before)
  await page.getByRole('tab', { name:'Prototype', exact:true }).click()
  assert.equal(await field.inputValue(), '7')
  assert.equal(statSync(fixture.database).mtimeMs, originalDatabase)
  const observed = requests.slice(before)
  const sourceReads = viewRequests.filter(r => r.query.includes('view=sources'))
  assert.ok(sourceReads.length >= 5)
  assert.ok(viewRequests.some(r => r.query.includes('view=knowledge')))
  assert.deepEqual(viewRequests.filter(r => r.path.startsWith('/__build') || r.method !== 'GET'), [])
  assert.deepEqual(observed.filter(r => r.path.startsWith('/__build') ||
    (r.method !== 'GET' && !['caps', 'query'].includes(r.action))), [])
  assert.equal(server.modelCalls(), 0)
  assert.deepEqual(errors, [])
  const standalone = []
  for (const [index, [release, title]] of [[first, '用品登记'], [second, '我的用品']].entries()) {
    const password = randomBytes(18).toString('hex')
    const created = spawnSync(process.execPath, ['app/cli.mjs', 'add', 'formal-member', 'member'], {
      cwd:release.directory, input:password + '\n', encoding:'utf8', timeout:30000, windowsHide:true,
    })
    assert.equal(created.status, 0, created.stderr)
    await using service = await startPackage(release.directory)
    const isolated = await browser.newContext({ viewport:{ width:1440, height:900 }, colorScheme:'light', serviceWorkers:'block' })
    try {
      const app = await isolated.newPage()
      const errors = []
      app.on('pageerror', error => errors.push(error.message))
      await app.goto(service.address)
      await app.getByLabel('账号').fill('formal-member')
      await app.getByLabel('密码').fill(password)
      await app.getByRole('button', { name:'登录系统', exact:true }).click()
      await app.getByRole('heading', { name:title, exact:true }).waitFor()
      await app.waitForLoadState('networkidle')
      assert.equal(await app.locator('#items li').count(), 0)
      await app.getByRole('spinbutton').fill(String(index + 2))
      await app.getByRole('button', { name:'保存', exact:true }).click()
      await app.locator('#items li').filter({ hasText:new RegExp(`^${index + 2}$`, 'u') }).waitFor()
      await app.reload()
      await app.locator('#items li').filter({ hasText:new RegExp(`^${index + 2}$`, 'u') }).waitFor()
      assert.deepEqual(errors, [])
      standalone.push({ pageHash:release.pageHash, releaseHash:release.releaseHash, title, savedAndReloaded:index + 2 })
      await capture(app, `0${index + 6}-standalone-v1-${index ? 'appearance' : 'original'}.png`)
    } finally { await isolated.close() }
  }
  if (evidenceDir) writeFileSync(join(evidenceDir, 'chrome-workspace.json'), JSON.stringify({
    browser:browser.version(), studioPort:new URL(server.url).port, viewportWidths:[1440,1280],
    sourceReads:sourceReads.length, knowledgeReads:viewRequests.filter(r => r.query.includes('view=knowledge')).length,
    viewWrites:0, returnToTrialReads:observed.slice(viewRequests.length).filter(r => r.action).map(r => r.action),
    modelCalls:server.modelCalls(), trialDatabaseUnchanged:true, draftAfterSwitch:'7', narrow,
    packages:[{ page:first.pageHash, release:first.releaseHash, acceptanceExecuted:true },
      { page:second.pageHash, release:second.releaseHash, acceptanceExecuted:false }], standalone, pageErrors:errors,
  }, null, 2) + '\n')
})
