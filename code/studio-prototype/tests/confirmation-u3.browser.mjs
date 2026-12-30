import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { journal, postJson, previewChain, seedLibrary } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const evidence = process.env.AISEP_U3_CONFIRMATION_EVIDENCE

test('isolated Chrome reviews version-bound defaults and generates a usable local app', { timeout: 180_000 }, async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u3-confirmation-'))
  if (evidence) mkdirSync(evidence, { recursive: true })
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0
  const app = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {}, newTrialBackend: 'kernel', port: 0 },
    modelClient: { async chat() { modelCalls++; throw Error('Unexpected model request') } } })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  assert.notEqual(server.address().port, 4761)
  const makeProject = async title => {
    const { project } = await postJson(origin + '/api/projects', { title }).then(r => r.json())
    return { project, fixture: seedLibrary(join(temp.path, 'projects', project.id)),
      endpoint: `${origin}/api/projects/${project.id}/requirement-space` }
  }
  const withDefaults = await makeProject('合成样本 · 暂定事项审阅')
  withDefaults.fixture.turns[1].result.aiDefaults = [
    { id: 'list-order', label: '用品按最近保存排序', summary: '新保存的用品先显示，之后可以调整。', ruleRefs: ['queries.own'] },
    { id: 'old-rule', label: '旧记录的展示方式', summary: '旧版记录不补充说明。', active: false, ruleRefs: ['queries.own'] },
  ]
  journal(withDefaults.fixture)
  const withoutDefaults = await makeProject('合成样本 · 本机交付')
  const approvedDefaults = await makeProject('合成样本 · 已勾选交付')
  approvedDefaults.fixture.turns[1].result.aiDefaults = [
    { id: 'list-order', label: '用品按最近保存排序', summary: '新保存的用品先显示。', ruleRefs: ['queries.own'] },
  ]
  journal(approvedDefaults.fixture)
  const optionsProject = await makeProject('合成样本 · 工程选项')
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(async () => {
    await browser.close()
    await app.close()
    await new Promise((done, fail) => server.close(error => error ? fail(error) : done()))
    temp.remove()
  })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const errors = [], exports = [], screenshots = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    if (req.method() === 'POST' && new URL(req.url()).pathname.endsWith('/kernel')) {
      const body = req.postDataJSON()
      if (body?.method === 'export') exports.push(body)
    }
  })
  async function shot(target, name) {
    if (!evidence) return
    await target.evaluate(() => document.fonts.ready)
    await target.screenshot({ path: join(evidence, name), animations: 'disabled' })
    screenshots.push(name)
  }
  async function dialogFits(target) {
    const dimensions = await target.getByTestId('kernel-export-review').evaluate(node => {
      const rect = node.getBoundingClientRect()
      const scroll = node.querySelector('.ke-body')
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight,
        horizontalOverflow: scroll.scrollWidth - scroll.clientWidth }
    })
    assert.ok(dimensions.x >= 0 && dimensions.y >= 0 && dimensions.right <= dimensions.width && dimensions.bottom <= dimensions.height)
    assert.ok(dimensions.horizontalOverflow <= 1)
  }
  await page.goto(`${origin}/?project=${withDefaults.project.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.getByRole('heading', { name: '用品登记' }).waitFor()
  const originalFrame = page.locator('iframe[data-kernel-frame]')
  await originalFrame.evaluate(node => { node.dataset.confirmationTest = 'same-frame' })
  await frame.locator('input[name="qty"]').fill('7')
  const composer = page.locator('.composer textarea')
  await composer.fill('合成的未发送对话草稿')
  const actor = await page.getByTestId('kernel-actor').inputValue()
  const generate = page.getByRole('button', { name: '生成应用', exact: true })
  const dialog = page.getByTestId('kernel-export-review')
  await generate.click()
  await dialog.getByText('用品按最近保存排序', { exact: true }).waitFor()
  assert.equal(await dialog.getByText('是否适用待核对', { exact: true }).count(), 2)
  const consent = dialog.getByTestId('kernel-export-defaults-approval')
  const submit = dialog.getByTestId('kernel-export-confirm')
  assert.equal(await consent.isChecked(), false)
  assert.equal(await submit.isDisabled(), true)
  assert.equal(existsSync(join(withDefaults.fixture.directory, 'exports')), false)
  assert.equal(exports.filter(body => !body.reviewOnly).length, 0)
  await dialogFits(page)
  await shot(page, '01-review-defaults-1440.png')
  await consent.check()
  assert.equal(await submit.isEnabled(), true)
  await dialog.getByRole('button', { name: '返回原型', exact: true }).click()
  assert.equal(await originalFrame.getAttribute('data-confirmation-test'), 'same-frame')
  assert.equal(await frame.locator('input[name="qty"]').inputValue(), '7')
  assert.equal(await composer.inputValue(), '合成的未发送对话草稿')
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
  assert.equal(exports.filter(body => !body.reviewOnly).length, 0)

  await generate.click()
  await consent.waitFor()
  assert.equal(await consent.isChecked(), false)
  await consent.check()
  withDefaults.fixture.turns[1].result.aiDefaults[0].summary = '改为按名称排序。'
  journal(withDefaults.fixture)
  await submit.click()
  await dialog.getByText(/审阅内容已变化/).waitFor()
  assert.equal(await submit.isDisabled(), true)
  assert.equal(exports.filter(body => !body.reviewOnly).length, 0)
  await dialog.getByRole('button', { name: '重新获取审阅' }).click()
  await dialog.getByText('改为按名称排序。', { exact: true }).waitFor()
  assert.equal(await consent.isChecked(), false)
  await consent.check()
  const savedDefaults = withDefaults.fixture.turns[1].result.aiDefaults
  delete withDefaults.fixture.turns[1].result.aiDefaults
  journal(withDefaults.fixture)
  await submit.click()
  await dialog.getByText(/审阅内容已变化/).waitFor()
  assert.equal(await submit.isDisabled(), true)
  assert.equal(exports.filter(body => !body.reviewOnly).length, 0)
  withDefaults.fixture.turns[1].result.aiDefaults = savedDefaults
  journal(withDefaults.fixture)
  await dialog.getByRole('button', { name: '重新获取审阅' }).click()
  await consent.waitFor()
  assert.equal(await consent.isChecked(), false)
  const snap = (await (await fetch(withDefaults.endpoint + '/workbench')).json()).kernel
  const rejected = await postJson(withDefaults.endpoint + '/kernel', { method: 'export', session: snap.session,
    number: snap.current.number, hash: snap.working.hash, confirmed: true, harnessId: 'kernel-native' })
  assert.equal(rejected.status, 409)
  assert.equal(existsSync(join(withDefaults.fixture.directory, 'exports')), false)
  await page.keyboard.press('Escape')
  assert.equal(await dialog.isHidden(), true)

  let failOnce = true
  const breakReview = async route => {
    const body = route.request().postDataJSON()
    if (body?.reviewOnly && failOnce) { failOnce = false; return route.abort('failed') }
    return route.continue()
  }
  await page.route('**/kernel', breakReview)
  await generate.click()
  await dialog.getByText(/无法读取审阅内容/).waitFor()
  assert.equal(await submit.isDisabled(), true)
  await dialog.getByRole('button', { name: '重新获取审阅' }).click()
  await dialog.getByText('改为按名称排序。', { exact: true }).waitFor()
  assert.equal(await consent.isChecked(), false)
  await page.unroute('**/kernel', breakReview)
  await dialog.getByRole('button', { name: '返回原型' }).click()

  await page.getByTestId('open-settings').click()
  const settings = page.getByTestId('settings-modal')
  await settings.getByRole('tab', { name: '外观与语言' }).click()
  await settings.getByRole('button', { name: 'English', exact: true }).click()
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Generate app', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Review the prototype and provisional decisions', exact: true }).waitFor()
  assert.equal(await consent.isChecked(), false)
  await dialogFits(page)
  await shot(page, '02-review-english-dark-1280.png')
  await consent.check()

  // A second tab creates and adopts a preview while the first tab retains an old review.
  const draft = previewChain(withDefaults.fixture)[0]
  journal(withDefaults.fixture, { preview: [{ ...draft, token: randomUUID(), preserveRows: true }] })
  const other = await context.newPage()
  other.setDefaultTimeout(12_000)
  await other.goto(`${origin}/?project=${withDefaults.project.id}`)
  await other.getByTestId('kernel-adopt').waitFor()
  assert.equal(await other.getByRole('button', { name: 'Generate app', exact: true }).isDisabled(), true)
  await other.getByTestId('kernel-adopt').click()
  await other.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })
  await submit.click()
  await dialog.getByText(/confirmation expired/i).waitFor()
  assert.equal(await submit.isDisabled(), true)
  await shot(page, '03-old-review-rejected-1280.png')
  await other.close()
  await dialog.getByRole('button', { name: 'Back to prototype' }).click()

  const freshContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', colorScheme: 'light', serviceWorkers: 'block' })
  await freshContext.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const fresh = await freshContext.newPage()
  fresh.setDefaultTimeout(15_000)
  fresh.on('pageerror', error => errors.push(error.message))
  await fresh.goto(`${origin}/?project=${approvedDefaults.project.id}`)
  await fresh.frameLocator('iframe[data-kernel-frame]').getByRole('heading', { name: '用品登记' }).waitFor()
  await fresh.getByRole('button', { name: '生成应用', exact: true }).click()
  const freshDialog = fresh.getByTestId('kernel-export-review')
  const freshConsent = freshDialog.getByTestId('kernel-export-defaults-approval')
  await freshConsent.waitFor()
  assert.equal(await freshConsent.isChecked(), false)
  await freshConsent.check()
  let finalFailure = true
  const failFinal = async route => {
    const body = route.request().postDataJSON()
    if (body?.method === 'export' && !body.reviewOnly && finalFailure) {
      finalFailure = false
      return route.abort('failed')
    }
    return route.continue()
  }
  await fresh.route('**/kernel', failFinal)
  await freshDialog.getByTestId('kernel-export-confirm').click()
  await freshDialog.getByText(/生成未完成，本次确认已失效/).waitFor()
  assert.equal(existsSync(join(approvedDefaults.fixture.directory, 'exports')), false)
  await fresh.unroute('**/kernel', failFinal)
  await freshDialog.getByRole('button', { name: '重新获取审阅' }).click()
  await freshConsent.waitFor()
  assert.equal(await freshConsent.isChecked(), false)
  await freshConsent.check()
  const defaultsPost = fresh.waitForResponse(res => res.request().method() === 'POST' &&
    res.request().url().endsWith('/kernel') && res.request().postDataJSON()?.method === 'export' && !res.request().postDataJSON()?.reviewOnly)
  await freshDialog.getByTestId('kernel-export-confirm').click()
  const defaultsResponse = await defaultsPost
  assert.equal(defaultsResponse.status(), 200, await defaultsResponse.text())
  const defaultsBody = defaultsResponse.request().postDataJSON()
  const defaultsResult = await defaultsResponse.json()
  assert.equal(defaultsBody.defaultsApproval.confirmed, true)
  assert.deepEqual(defaultsBody.defaultsApproval.reviewedIds, ['list-order'])
  assert.equal(typeof defaultsBody.defaultsApproval.reviewDigest, 'string')
  assert.equal(defaultsResult.deliveryEvidence.defaultsReview.status, 'confirmed')
  assert.equal(defaultsResult.deliveryEvidence.defaultsReview.count, 1)
  await freshDialog.getByRole('heading', { name: '应用已生成 · V1' }).waitFor()
  await freshDialog.getByRole('button', { name: '返回原型' }).click()
  await fresh.goto(`${origin}/?project=${withoutDefaults.project.id}`)
  await fresh.frameLocator('iframe[data-kernel-frame]').getByRole('heading', { name: '用品登记' }).waitFor()
  await fresh.getByRole('button', { name: '生成应用', exact: true }).click()
  await freshDialog.getByText('当前没有需要确认的暂定事项', { exact: true }).waitFor()
  assert.equal(await freshDialog.getByTestId('kernel-export-defaults-approval').count(), 0)
  await shot(fresh, '04-review-no-defaults-1440.png')
  const freshSnap = (await (await fetch(withoutDefaults.endpoint + '/workbench')).json()).kernel
  const refused = await postJson(withoutDefaults.endpoint + '/kernel', { method: 'export', session: freshSnap.session,
    number: freshSnap.current.number, hash: freshSnap.working.hash, confirmed: false })
  assert.equal(refused.status, 409)
  assert.equal(existsSync(join(withoutDefaults.fixture.directory, 'exports')), false)
  const captured = []
  await fresh.route('**/kernel', async route => {
    const body = route.request().postDataJSON()
    if (body?.method === 'export' && !body.reviewOnly) {
      captured.push(body)
      const response = await route.fetch()
      // Hold the real response briefly so the in-flight UI is inspectable.
      await new Promise(resolve => setTimeout(resolve, 1200))
      return route.fulfill({ response })
    }
    return route.continue()
  })
  const exported = fresh.waitForResponse(res => res.request().method() === 'POST' &&
    res.request().url().endsWith('/kernel') && res.request().postDataJSON()?.method === 'export' && !res.request().postDataJSON()?.reviewOnly)
  await freshDialog.getByTestId('kernel-export-confirm').click()
  await freshDialog.getByText(/正在生成交付包并运行检查/).waitFor()
  await shot(fresh, '05-generation-in-flight-1440.png')
  const response = await exported
  assert.equal(response.status(), 200, await response.text())
  const result = await response.json()
  assert.equal(captured.length, 1)
  assert.equal(captured[0].defaultsApproval.version, freshSnap.current.number)
  assert.equal(captured[0].defaultsApproval.hash, freshSnap.working.hash)
  assert.equal(typeof captured[0].defaultsApproval.reviewDigest, 'string')
  assert.deepEqual(captured[0].defaultsApproval.reviewedIds, [])
  await freshDialog.getByRole('heading', { name: '应用已生成 · V1' }).waitFor()
  assert.ok(await freshDialog.getByText(/本机生成的应用，部署无记录/).isVisible())
  assert.doesNotMatch(await freshDialog.innerText(), /独立验收通过|用户已验收/u)
  await dialogFits(fresh)
  await shot(fresh, '06-generation-result-1440.png')
  assert.equal(existsSync(join(result.directory, 'release-manifest.json')), true)
  assert.equal(existsSync(join(result.directory, 'data', 'app.sqlite')), false)
  await freshDialog.getByText('首次使用 · 创建本地账号').click()
  await freshDialog.getByLabel('账号名', { exact: true }).fill('synthetic-user')
  await freshDialog.getByLabel('密码（至少 4 位）').fill('synthetic-password')
  await freshDialog.getByRole('button', { name: '创建账号', exact: true }).click()
  await freshDialog.getByText('账号 synthetic-user 已创建。', { exact: true }).waitFor()
  const popupPromise = fresh.waitForEvent('popup')
  await freshDialog.getByTestId('kernel-export-start-app').click()
  const popup = await popupPromise
  await popup.getByLabel('账号', { exact: true }).fill('synthetic-user')
  await popup.getByLabel('密码', { exact: true }).fill('synthetic-password')
  await popup.getByRole('button', { name: '登录系统' }).click()
  await popup.getByRole('heading', { name: '用品登记' }).waitFor()
  assert.equal(await popup.locator('#items li').count(), 0)
  await popup.locator('input[name="qty"]').fill('11')
  const deniedCommand = popup.waitForResponse(res => res.request().method() === 'POST' && res.url().endsWith('/api/cmd/create'))
  await popup.getByRole('button', { name: '保存' }).click()
  const deniedResult = await deniedCommand
  assert.notEqual(deniedResult.status(), 200)
  const deniedBody = await deniedResult.json()
  assert.equal(deniedBody.error?.code ?? deniedBody.code, 'INVARIANT')
  assert.equal(await popup.locator('#items li').count(), 0)
  await popup.locator('input[name="qty"]').fill('4')
  await popup.getByRole('button', { name: '保存' }).click()
  await popup.locator('#feedback').getByText('已保存').waitFor()
  await popup.locator('#items li').getByText('4', { exact: true }).waitFor()
  await shot(popup, '07-generated-app-synthetic-data.png')
  const settingsContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await settingsContext.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const settingsPage = await settingsContext.newPage()
  await settingsPage.route('**/api/providers', async route => {
    const response = await route.fetch()
    const payload = await response.json()
    payload.harnesses = [{ id: 'deepseek-harness', label: 'Synthetic Harness', status: 'active' }]
    await route.fulfill({ response, json: payload })
  })
  await settingsPage.goto(`${origin}/?project=${optionsProject.project.id}`)
  await settingsPage.frameLocator('iframe[data-kernel-frame]').getByRole('heading', { name: '用品登记' }).waitFor()
  await settingsPage.getByRole('button', { name: '生成应用', exact: true }).click()
  const optionsDialog = settingsPage.getByTestId('kernel-export-review')
  await optionsDialog.getByText('当前没有需要确认的暂定事项').waitFor()
  assert.ok(await optionsDialog.getByText('工程生成 · 可能调用模型').isVisible())
  await optionsDialog.locator('summary').filter({ hasText: '生成方式和可选设置' }).click()
  await optionsDialog.getByLabel('工程生成策略').selectOption('kernel-backed')
  await optionsDialog.getByLabel('任务调度').selectOption('workflow-dag')
  await optionsDialog.getByLabel('补充要求').fill('合成的可选说明')
  await optionsDialog.locator('input[value="kernel-native"]').check()
  assert.equal(await optionsDialog.getByLabel('工程生成策略').isVisible(), false)
  await optionsDialog.locator('input[value="deepseek-harness"]').check()
  assert.equal(await optionsDialog.getByLabel('工程生成策略').inputValue(), 'kernel-backed')
  assert.equal(await optionsDialog.getByLabel('任务调度').inputValue(), 'workflow-dag')
  assert.equal(await optionsDialog.getByLabel('补充要求').inputValue(), '合成的可选说明')
  await shot(settingsPage, '08-synthetic-harness-settings-1280.png')
  await optionsDialog.getByRole('button', { name: '返回原型' }).click()
  assert.equal(existsSync(join(optionsProject.fixture.directory, 'exports')), false)
  await settingsContext.close()
  assert.equal(modelCalls, 0)
  assert.deepEqual(errors, [])
  if (evidence) writeFileSync(join(evidence, 'u3-browser-result.json'), JSON.stringify({
    fixture: 'synthetic local kernel fixture; model client stubbed to fail', approval: 'automated test clicks only',
    harnessSettings: 'provider status simulated for UI inspection; no harness or model executed',
    chrome: 'installed Chrome, headless', viewport: ['1440x900', '1280x800'], modelCalls,
    reviewOnlyRequests: exports.filter(body => body.reviewOnly).length,
    confirmedDefaultBypassHttp: rejected.status, unconfirmedHttp: refused.status,
    defaultsGeneratedHttp: defaultsResponse.status(), defaultsReviewedIds: defaultsBody.defaultsApproval.reviewedIds,
    generatedHttp: response.status(), acceptance: result.deliveryEvidence?.acceptance,
    responseDelayForProgressScreenshotMs: 1200, screenshots,
  }, null, 2))
  await freshContext.close()
})
