import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { previewChange, startTrial, version } from '../../kernel/gen/change.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { createPreviewFiles } from '../../server/core/kernel-preview.mjs'
import { expenseDesign as design, expenseLabels as labels, expenseTurns } from './fixtures/record-replay/expense.mjs'
import { purchasing } from './project-understanding-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const fixture = new URL('../../kernel/test/fixtures/preview-replay/expense/', import.meta.url)
const evidence = process.env.AISEP_UNDERSTANDING_EVIDENCE || await mkdtemp(join(tmpdir(), 'aisep-understanding-u-evidence-'))

async function assertActionTextFits(overview) {
  const failures = await overview.locator('.ku-action').evaluateAll((buttons) => buttons.flatMap((button) => {
    const bounds = button.getBoundingClientRect(), failures = []
    for (const child of button.querySelectorAll('.ku-action-role, strong, small')) {
      const range = document.createRange()
      range.selectNodeContents(child)
      for (const line of range.getClientRects()) {
        if (line.left < bounds.left - 1 || line.right > bounds.right + 1 || line.bottom > bounds.bottom + 1) {
          failures.push(`${button.dataset.actionId}: ${child.textContent}`)
        }
      }
    }
    if (button.scrollWidth > button.clientWidth + 1) failures.push(`${button.dataset.actionId}: horizontal overflow`)
    return failures
  }))
  assert.deepEqual(failures, [])
}

test('wide understanding uses real isolated Kernel versions and preserves the live trial', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aisep-understanding-u-'))
  const errors = [], posts = [], modelCalls = []
  const assets = new Map()
  const entry = await readFile(join(studio, 'index.html'), 'utf8')
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets',
    bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } })
  for (const file of bundle.outputFiles) assets.set('/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', source: file.contents,
  })
  assets.set('/', { type: 'text/html; charset=utf-8', source: entry
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  const kernel = studioKernel({ dataRoot: root, modelClient: { async chat() {
    modelCalls.push('unexpected model call')
    throw new Error('Opening project understanding must not call a model')
  } } })
  const server = createServer((req, res) => kernel.handler(req, res, () => {
    const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname)
    res.writeHead(asset ? 200 : 204, asset && { 'content-type': asset.type })
    res.end(asset?.source)
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  t.after(async () => {
    await context.close()
    await browser.close()
    await kernel.close()
    await new Promise((done) => server.close(done))
    await rm(root, { recursive: true, force: true })
    assert.deepEqual(errors, [])
    assert.deepEqual(modelCalls, [])
  })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => { if (request.method() === 'POST') posts.push(request.postDataJSON()) })
  async function request(path, body) {
    const response = await fetch(origin + path, body && { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    const data = await response.json()
    assert.equal(response.status, 200, JSON.stringify(data))
    return data
  }
  const { project } = await request('/api/projects', { title: '部门报销本 · 理解验收' })
  const path = `/api/projects/${project.id}/requirement-space`
  const dir = join(root, 'projects', project.id, 'kernel')
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'working.sqlite')
  const contract = JSON.parse(await readFile(new URL('contract.json', fixture), 'utf8'))
  const html = await readFile(new URL('index.html', fixture), 'utf8')
  const original = { contract, html, labels, design }
  openKernel(contract, { filename: file }).close()
  startTrial(file, original)
  const revised = structuredClone(original)
  revised.contract.commands.find((command) => command.id === 'submitClaim').input.find((input) => input.id === 'amount').min = 2
  const identities = Object.fromEntries(contract.roles.flatMap((role) => [1, 2].map((number) => {
    const id = `${role}-${number}`
    return [id, { id, roles: [role] }]
  })))
  const preview = previewChange({ filename: file, candidate: revised, actors: identities })
  assert.equal(preview.adopt('expense-v2').number, 2)
  await writeFile(join(dir, 'conversation.json'), JSON.stringify({ turns: [...expenseTurns, {
    requestId: 'expense-v2', intent: 'feedback', status: 'prototype', text: '调整金额下限',
    result: { title: '金额下限已调整' },
  }], authoring: 'rdl' }))
  await mkdir(evidence, { recursive: true })
  await page.goto(`${origin}/?project=${project.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.locator('#reason').waitFor()
  const originalFrame = page.locator('iframe[data-kernel-frame]')
  await originalFrame.evaluate((element) => { element.dataset.understandingTest = 'original' })
  await frame.locator('#reason').fill('车站交通')
  await frame.locator('#amount').fill('250')
  await frame.locator('#submitBtn').click()
  await frame.getByText('车站交通', { exact: true }).waitFor()
  await frame.locator('#reason').fill('尚未提交的事由')
  await frame.locator('#amount').fill('33')
  const composer = page.locator('.composer textarea')
  await composer.fill('稍后补充的对话草稿')
  await page.getByTestId('kernel-select').click()
  await frame.getByText('车站交通', { exact: true }).click()
  await page.locator('.reference').getByText(/车站交通/u).waitFor()
  const actor = await page.getByTestId('kernel-actor').inputValue()
  const liveWrites = () => posts.filter((post) => post?.method === 'command').length
  const writesBefore = liveWrites()
  const stageBefore1440 = await page.locator('.stage').boundingBox()
  const chatBefore1440 = await page.locator('.chat-panel').boundingBox()
  const current = page.getByTestId('understanding-pill-current').locator('button.kup-bar')
  await current.click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.waitFor()
  const bounds1440 = await overview.boundingBox()
  const stageAfter1440 = await page.locator('.stage').boundingBox()
  assert.ok(bounds1440.x >= chatBefore1440.x - 1 && bounds1440.x + bounds1440.width <= chatBefore1440.x + chatBefore1440.width + 1,
    `overview must stay inside the middle column, got ${JSON.stringify(bounds1440)} vs ${JSON.stringify(chatBefore1440)}`)
  assert.ok(Math.abs(stageAfter1440.width - stageBefore1440.width) <= 1, `right stage width must not shift, got ${stageAfter1440.width} vs ${stageBefore1440.width}`)
  assert.ok(Math.abs(stageAfter1440.x - stageBefore1440.x) <= 1, `right stage left must not shift, got ${stageAfter1440.x} vs ${stageBefore1440.x}`)
  assert.equal(await page.locator('.composer textarea').count(), 1)
  assert.equal(await page.locator('.chat-panel').getAttribute('inert'), null)
  assert.equal(await page.locator('.stage').getAttribute('inert'), null)
  assert.match(await overview.innerText(), /当前工作版 V2/u)
  assert.equal(await originalFrame.getAttribute('data-understanding-test'), 'original')
  const readback = overview.getByRole('region', { name: '本次试用读回' })
  await readback.getByText('车站交通', { exact: true }).waitFor()
  assert.match(await readback.innerText(), /250/u)
  assert.match(await overview.locator('.ku-link').first().innerText(), /金额.*200/u)
  await assertActionTextFits(overview)
  await overview.getByRole('button', { name: '同事', exact: true }).click()
  const action = overview.locator('[data-action-id="submitClaim"]')
  await action.click()
  await overview.getByRole('region', { name: '提交报销详情' }).waitFor()
  await page.screenshot({ path: join(evidence, 'overview-role-1440.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.waitForFunction(() => document.activeElement ===
    document.querySelector('[data-testid="understanding-pill-current"] button.kup-bar'))
  assert.equal(await originalFrame.getAttribute('data-understanding-test'), 'original')
  assert.equal(await frame.locator('#reason').inputValue(), '尚未提交的事由')
  assert.equal(await frame.locator('#amount').inputValue(), '33')
  assert.equal(await composer.inputValue(), '稍后补充的对话草稿')
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
  assert.match(await page.locator('.reference').innerText(), /车站交通/u)
  assert.equal(liveWrites(), writesBefore)
  await current.click()
  await overview.waitFor()
  await page.screenshot({ path: join(evidence, 'overview-current-1440.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(240)
  const { chat1280, bounds1280 } = await page.evaluate(() => {
    const c = document.querySelector('.chat-panel').getBoundingClientRect()
    const o = document.querySelector('[data-testid="project-understanding-view"]').getBoundingClientRect()
    return { chat1280: { x: c.x, width: c.width }, bounds1280: { x: o.x, width: o.width, height: o.height } }
  })
  assert.ok(bounds1280.x >= chat1280.x - 1 && bounds1280.x + bounds1280.width <= chat1280.x + chat1280.width + 1,
    `overview at 1280 must stay inside middle column, got ${JSON.stringify(bounds1280)} vs ${JSON.stringify(chat1280)}`)
  assert.ok(bounds1280.height >= 400, `overview at 1280 must remain readable above the composer, got ${bounds1280.height}px`)
  await page.screenshot({ path: join(evidence, 'overview-current-1280.png'), animations: 'disabled' })
  assert.ok(await overview.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await assertActionTextFits(overview)
  await page.keyboard.press('Escape')
  const history = page.getByTestId('understanding-pill-v1').locator('button.kup-bar')
  await history.click()
  await overview.waitFor()
  assert.match(await overview.innerText(), /历史版本 V1 · 只读/u)
  assert.equal(await overview.getByRole('region', { name: '本次试用读回' }).count(), 0)
  assert.doesNotMatch(await overview.innerText(), /车站交通/u)
  await page.screenshot({ path: join(evidence, 'overview-history-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  assert.equal(await frame.locator('#reason').inputValue(), '尚未提交的事由')
  assert.equal(await composer.inputValue(), '稍后补充的对话草稿')
  assert.match(await page.locator('.reference').innerText(), /车站交通/u)
  // A second identity may not inherit the first person's observation, draft or reference.
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').filter({ hasText: '陈晨' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'colleague-2')
  assert.equal(await composer.inputValue(), '')
  assert.equal(await page.locator('.reference').count(), 0)
  await composer.fill('另一人的草稿')
  await current.click()
  await overview.waitFor()
  assert.doesNotMatch(await overview.innerText(), /车站交通/u)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').filter({ hasText: '林夏' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'colleague-1')
  assert.equal(await composer.inputValue(), '稍后补充的对话草稿')
  assert.match(await page.locator('.reference').innerText(), /车站交通/u)
  assert.equal(await frame.locator('#reason').inputValue(), '尚未提交的事由')
  await page.getByTestId('open-settings').click()
  const settings = page.getByTestId('settings-modal')
  await settings.getByRole('tab', { name: '外观与语言' }).click()
  await settings.getByRole('button', { name: 'English', exact: true }).click()
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await current.click()
  await overview.getByText('Working version V2', { exact: true }).waitFor()
  const englishChanges = overview.getByRole('region', { name: 'Version changes' })
  assert.match(await englishChanges.innerText(), /amount[\s\S]*at least 2/iu)
  assert.doesNotMatch(await englishChanges.innerText(), /reason|record is visible/iu)
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-english-dark-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: 'Return to trial workspace' }).click()
  assert.equal(await composer.inputValue(), '稍后补充的对话草稿')
  await page.getByTestId('open-settings').click()
  await settings.getByRole('tab', { name: 'Appearance & Language' }).click()
  await settings.getByRole('button', { name: '简体中文', exact: true }).click()
  await settings.getByRole('button', { name: '浅色', exact: true }).click()
  await settings.getByRole('button', { name: '关闭设置' }).click()
  await current.click()
  await overview.locator('[data-action-id="submitClaim"]').click()
  await overview.getByRole('button', { name: /引用到对话/u }).click()
  await page.getByTestId('blueprint-reference').getByText(/V2.*提交报销/u).waitFor()
  assert.equal(await composer.inputValue(), '稍后补充的对话草稿')
  assert.equal(await frame.locator('#reason').inputValue(), '尚未提交的事由')
  assert.equal(liveWrites(), writesBefore)
  // A second isolated project exercises two actual Kernel entities and distinct
  // approval/receipt effects. The page below only calls the real trial bridge.
  const { project: purchaseProject } = await request('/api/projects', { title: '采购与库存 · 跨对象验收' })
  const purchaseDir = join(root, 'projects', purchaseProject.id, 'kernel')
  await mkdir(purchaseDir, { recursive: true })
  const purchaseFile = join(purchaseDir, 'working.sqlite')
  const purchaseHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>采购与库存</title>
    <body><h1>采购与库存</h1><p id="order" data-aisep-entity="order" data-aisep-id="1"></p><p id="stock"></p>
    <button id="approve">审批</button><label>实收 <input id="amount" value="6"></label><button id="receive">确认实收</button><p id="result"></p>
    <script>
      async function refresh() {
        const orders = await aisep.query('orders', {}), items = await aisep.query('items', {});
        document.getElementById('order').textContent = JSON.stringify(orders.rows);
        document.getElementById('stock').textContent = JSON.stringify(items.rows);
      }
      document.getElementById('approve').onclick = async () => {
        try { await aisep.command('approve', {orderId: 1}); await refresh(); }
        catch (error) { document.getElementById('result').textContent = error.code; }
      };
      document.getElementById('receive').onclick = async () => {
        try { await aisep.command('receive', {orderId: 1, received: Number(document.getElementById('amount').value)}); await refresh(); }
        catch (error) { document.getElementById('result').textContent = error.code; }
      };
      refresh();
    </script></body></html>`
  const v2 = { contract: structuredClone(purchasing.contract), labels: purchasing.labels, html: purchaseHtml }
  const v1 = structuredClone(v2)
  const oldApproval = v1.contract.commands.find((command) => command.id === 'approve')
  oldApproval.effects.push({ op: 'update', entity: 'item', id: ['row', 'item'],
    set: { stock: ['add', ['row', 'stock'], ['row', 'ordered', 1]] } })
  oldApproval.modifies.push('item.stock')
  const oldReceipt = v1.contract.commands.find((command) => command.id === 'receive')
  oldReceipt.effects = oldReceipt.effects.filter((effect) => effect.entity !== 'item')
  oldReceipt.modifies = oldReceipt.modifies.filter((field) => field !== 'item.stock')
  openKernel(v1.contract, { filename: purchaseFile }).close()
  startTrial(purchaseFile, v1)
  const purchaseActors = Object.fromEntries(v2.contract.roles.flatMap((role) => [1, 2].map((number) => {
    const id = `${role}-${number}`
    return [id, { id, roles: [role] }]
  })))
  assert.equal(previewChange({ filename: purchaseFile, candidate: v2, actors: purchaseActors }).adopt('purchase-v2').number, 2)
  const purchaseKernel = openKernel(v2.contract, { filename: purchaseFile })
  assert.equal(purchaseKernel.command('createItem', purchaseActors['keeper-1'], { name: '无线鼠标', stock: 20 }).status, 'ok')
  assert.equal(purchaseKernel.command('createOrder', purchaseActors['manager-1'], { item: 1, ordered: 10 }).status, 'ok')
  purchaseKernel.close()
  await writeFile(join(purchaseDir, 'conversation.json'), JSON.stringify({ authoring: 'rdl', turns: [
    { requestId: 'purchase-v1', initial: true, intent: 'requirements', status: 'prototype', text: '管理采购与库存', result: { title: '采购与库存' } },
    { requestId: 'purchase-v2', intent: 'feedback', status: 'prototype', text: '审批不加库存，实收多少入多少', result: { title: '调整入库时点' } },
  ] }))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}/?project=${purchaseProject.id}`)
  const purchaseFrame = page.frameLocator('iframe[data-kernel-frame]')
  await purchaseFrame.locator('#stock').getByText(/"stock":20/u).waitFor()
  if (await page.getByTestId('kernel-actor').inputValue() !== 'manager-1') {
    await page.locator('.k-people > button').click()
    await page.locator('.k-people .dropdown button').filter({ hasText: '林夏' }).click()
  }
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'manager-1')
  await purchaseFrame.locator('#approve').click()
  try {
    await purchaseFrame.locator('#order').getByText(/"status":"approved"/u).waitFor()
  } catch (error) {
    throw new Error(`Approval did not update the isolated order; actor=${await page.getByTestId('kernel-actor').inputValue()}, ` +
      `order=${await purchaseFrame.locator('#order').innerText()}, result=${await purchaseFrame.locator('#result').innerText()}`, { cause: error })
  }
  assert.match(await purchaseFrame.locator('#stock').innerText(), /"stock":20/u)
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').filter({ hasText: '周宁' }).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'keeper-1')
  await purchaseFrame.locator('#receive').click()
  await purchaseFrame.locator('#stock').getByText(/"stock":26/u).waitFor()
  assert.match(await purchaseFrame.locator('#order').innerText(), /"received":6/u)
  await purchaseFrame.locator('#amount').fill('5')
  await purchaseFrame.locator('#receive').click()
  await purchaseFrame.locator('#result').getByText('GUARD', { exact: true }).waitFor()
  assert.match(await purchaseFrame.locator('#stock').innerText(), /"stock":26/u)
  assert.match(await purchaseFrame.locator('#order').innerText(), /"received":6/u)
  await purchaseFrame.locator('#amount').fill('4')
  const writesBeforeUnselectedOverview = liveWrites()
  await current.click()
  await overview.waitFor()
  const unselectedReadback = overview.getByRole('region', { name: '本次试用读回' })
  assert.match(await unselectedReadback.innerText(), /尚未选中记录/u)
  assert.equal(await unselectedReadback.locator('.ku-trial-entry').count(), 0,
    'two independently observed first rows must not be presented as one business record')
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  assert.equal(await purchaseFrame.locator('#amount').inputValue(), '4')
  assert.equal(liveWrites(), writesBeforeUnselectedOverview)
  await page.getByTestId('kernel-select').click()
  await purchaseFrame.locator('#order').click()
  await page.locator('.reference').waitFor()
  const beforePurchaseOverview = liveWrites()
  await current.click()
  await overview.waitFor()
  const purchaseChanges = overview.locator('[aria-label="版本变化"]')
  assert.match(await purchaseChanges.innerText(), /之前[\s\S]*审批采购[\s\S]*订购数量/u)
  assert.match(await purchaseChanges.innerText(), /现在[\s\S]*确认实收[\s\S]*实收数量/u)
  const purchaseReadback = overview.getByRole('region', { name: '本次试用读回' })
  assert.match(await purchaseReadback.innerText(), /采购单列表/u)
  assert.match(await purchaseReadback.innerText(), /物料库存/u)
  assert.match(await purchaseReadback.innerText(), /无线鼠标/u)
  assert.match(await purchaseReadback.innerText(), /26/u)
  const approveLine = overview.locator('[data-action-id="approve"]').locator('..')
  assert.doesNotMatch(await approveLine.innerText(), /物料台账/u)
  const receiptLine = overview.locator('[data-action-id="receive"]').locator('..')
  assert.match(await receiptLine.innerText(), /库存.*实收数量/u)
  assert.match(await receiptLine.locator('.ku-shared-result').innerText(), /物料台账/u)
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-purchase-all-1440.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.ok(await overview.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-purchase-all-1280.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await overview.getByRole('button', { name: '主管', exact: true }).click()
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'keeper-1')
  const receiptWrap = overview.locator('[data-action-id="receive"]').locator('..')
  assert.equal(await receiptWrap.getAttribute('data-dim'), 'true')
  await overview.locator('[data-action-id="receive"]').click()
  assert.equal(await receiptWrap.getAttribute('data-dim'), null)
  await overview.getByRole('region', { name: '确认实收详情' }).waitFor()
  await overview.locator('[data-action-id="receive"]').click()
  await overview.getByRole('button', { name: '仓管员', exact: true }).click()
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-purchase-role-1440.png'), animations: 'disabled' })
  await overview.locator('[data-action-id="receive"]').click()
  assert.match(await overview.getByRole('region', { name: '确认实收详情' }).innerText(), /状态为已通过/u)
  await overview.locator('[data-action-id="approve"]').click()
  const approvalDetail = overview.getByRole('region', { name: '审批采购详情' })
  await approvalDetail.waitFor()
  await approvalDetail.locator('.ku-facts summary').click()
  assert.match(await approvalDetail.innerText(), /涉及信息[\s\S]*物料台账/u)
  assert.doesNotMatch(await approvalDetail.locator('.ku-facts > p').filter({ hasText: /^修改内容/u }).innerText(), /物料台账/u)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  assert.equal(await purchaseFrame.locator('#amount').inputValue(), '4')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByTestId('understanding-pill-v1').locator('button.kup-bar').click()
  assert.match(await overview.innerText(), /历史版本 V1 · 只读/u)
  assert.equal(await overview.getByRole('region', { name: '本次试用读回' }).count(), 0)
  const oldApprovalLine = overview.locator('[data-action-id="approve"]').locator('..')
  assert.match(await oldApprovalLine.locator('.ku-shared-result').innerText(), /物料台账[\s\S]*库存[\s\S]*订购数量/u)
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-purchase-history-1280.png'), animations: 'disabled' })
  await overview.locator('[data-action-id="approve"]').click()
  const historyApproval = overview.getByRole('region', { name: '历史与当前动作对比' })
  await historyApproval.locator('summary').click()
  assert.match(await historyApproval.innerText(), /当前工作版 V2/u)
  assert.match(await historyApproval.innerText(), /库存.*不再/u)
  assert.doesNotMatch(await historyApproval.innerText(), /目标记录可见/u)
  await page.screenshot({ path: join(evidence, 'overview-purchase-history-comparison-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  assert.equal(await purchaseFrame.locator('#amount').inputValue(), '4')
  assert.equal(liveWrites(), beforePurchaseOverview)
  // Hold a genuine old read until after the remaining four items are received.
  // It must not replace the newer observation once the write has succeeded.
  let releaseOldRead, markOldRead
  const oldReadCaptured = new Promise((resolve) => { markOldRead = resolve })
  const oldReadGate = new Promise((resolve) => { releaseOldRead = resolve })
  let held = false
  const trialRoute = `**/api/projects/${purchaseProject.id}/requirement-space/kernel`
  await page.route(trialRoute, async (route) => {
    const request = route.request()
    const body = request.method() === 'POST' ? request.postDataJSON() : null
    if (!held && body?.method === 'query' && body.id === 'items') {
      held = true
      const response = await route.fetch()
      markOldRead()
      await oldReadGate
      return route.fulfill({ response })
    }
    return route.continue()
  })
  try {
    await purchaseFrame.locator('body').evaluate(() => { window.__understandingOldRead = aisep.query('items', {}) })
    await Promise.race([oldReadCaptured, new Promise((_, reject) => {
      setTimeout(() => reject(new Error('old trial read was not captured')), 10000).unref()
    })])
    await purchaseFrame.locator('#receive').click()
    await purchaseFrame.locator('#stock').getByText(/"stock":30/u).waitFor()
    await page.getByTestId('kernel-select').click()
    await purchaseFrame.locator('#order').click()
    await page.locator('.reference').waitFor()
    releaseOldRead()
    const oldRead = await purchaseFrame.locator('body').evaluate(() => window.__understandingOldRead)
    assert.equal(oldRead.rows[0].stock, 26)
    await current.click()
    const newestReadback = overview.getByRole('region', { name: '本次试用读回' })
    assert.match(await newestReadback.innerText(), /库存\s*30/u)
    assert.doesNotMatch(await newestReadback.innerText(), /库存\s*26/u)
    await overview.getByRole('button', { name: '返回试用工作台' }).click()
  } finally {
    releaseOldRead()
    await page.unroute(trialRoute)
  }
  // Restore authentic saved previews through the server without a model call.
  async function createPreviewProject(title, appearanceOnly) {
    const { project: created } = await request('/api/projects', { title })
    const dir = join(root, 'projects', created.id, 'kernel')
    await mkdir(dir, { recursive: true })
    const file = join(dir, 'working.sqlite')
    openKernel(v2.contract, { filename: file }).close()
    startTrial(file, v2)
    const base = version(file)
    const { number, request: oldRequest, appearances, ...candidate } = structuredClone(base)
    if (appearanceOnly) candidate.html = candidate.html.replace('<body>', '<body style="background:#f2f5f7">')
    else {
      candidate.contract.commands = candidate.contract.commands.filter((command) => command.id !== 'approve')
      const receive = candidate.contract.commands.find((command) => command.id === 'receive')
      receive.guard = ['and', receive.guard, ['gt', ['input', 'received'], 1]]
      receive.roles = ['keeper', 'manager']
      receive.ensures.push(['gte', ['row', 'received'], 0])
    }
    const requestId = appearanceOnly ? 'appearance-preview' : 'business-preview'
    const previews = createPreviewFiles(dir, file, () => purchaseActors, () => undefined)
    const opened = previews.open(base, { base: number, requestId, spec: candidate, presentationOnly: appearanceOnly })
    opened.change.close()
    await writeFile(join(dir, 'conversation.json'), JSON.stringify({ authoring: 'rdl', preview: [opened.entry], turns: [
      { requestId: 'preview-base', initial: true, intent: 'requirements', status: 'prototype', text: '管理采购与库存', result: { title: '采购与库存' } },
      { requestId, intent: 'feedback', status: 'prototype', text: appearanceOnly ? '调整界面外观' : '调整收货条件并移除审批', result: { title: '预览变更' } },
    ] }))
    return created
  }
  const businessProject = await createPreviewProject('采购 · 业务预览验收', false)
  await page.goto(`${origin}/?project=${businessProject.id}`)
  await page.getByTestId('kernel-discard').waitFor()
  await current.click()
  assert.match(await overview.innerText(), /业务预览 · 基于 V1/u)
  assert.match(await overview.innerText(), /确认实收[\s\S]*实收数量/u)
  const previewChanges = overview.getByRole('region', { name: '版本变化' })
  assert.match(await previewChanges.innerText(), /仓管员[\s\S]*仓管员、主管/u)
  assert.match(await previewChanges.innerText(), /其他调整\s*确认实收.*查看文字细则/u)
  const changedCondition = previewChanges.locator('.ku-story').filter({ hasText: '确认实收 · 条件' })
  assert.match(await changedCondition.innerText(), /未声明该条件[\s\S]*实收数量大于1/u)
  assert.doesNotMatch(await changedCondition.innerText(), /目标记录可见|状态为已通过/u)
  await page.screenshot({ path: join(evidence, 'overview-business-preview-summary-1280.png'), animations: 'disabled' })
  const removedApproval = overview.getByRole('button', { name: /移除\s*审批采购/u })
  await removedApproval.click()
  assert.match(await overview.getByRole('region', { name: '审批采购详情' }).innerText(), /结果[\s\S]*状态/u)
  await overview.locator('[data-action-id="receive"]').click()
  await overview.getByRole('region', { name: '确认实收详情' }).getByRole('button', { name: /引用到对话/u }).click()
  assert.match(await page.getByTestId('blueprint-reference').innerText(), /业务预览 · 基于 V1.*确认实收/u)
  await current.click()
  await page.screenshot({ path: join(evidence, 'overview-business-preview-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('understanding-pill-v1').locator('button.kup-bar').click()
  await overview.getByRole('button', { name: /移除\s*审批采购/u }).click()
  await overview.getByRole('region', { name: '审批采购详情' }).getByRole('button', { name: /引用到对话/u }).click()
  assert.match(await page.getByTestId('blueprint-reference').innerText(), /历史 V1.*审批采购/u,
    'a removed action cited from a historical comparison belongs to that historical version')
  await page.getByTestId('understanding-pill-v1').locator('button.kup-bar').click()
  await overview.locator('[data-action-id="receive"]').click()
  const previewComparison = overview.getByRole('region', { name: '历史与当前动作对比' })
  await previewComparison.locator('summary').click()
  assert.match(await previewComparison.innerText(), /当前预览[\s\S]*实收数量大于1/u)
  await overview.locator('[data-action-id="approve"]').click()
  await overview.getByRole('region', { name: '历史与当前动作对比' }).locator('summary').click()
  assert.match(await overview.getByRole('region', { name: '历史与当前动作对比' }).innerText(), /当前预览[\s\S]*此动作已移除/u)
  assert.equal(await overview.getByRole('region', { name: '本次试用读回' }).count(), 0)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.reload()
  await current.click()
  assert.match(await overview.innerText(), /业务预览 · 基于 V1/u)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('kernel-discard').click()
  await page.getByTestId('kernel-discard').waitFor({ state: 'hidden' })
  await current.click()
  assert.match(await overview.innerText(), /当前工作版 V1/u)
  assert.equal(await overview.locator('[data-action-id="approve"]').count(), 1)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByRole('button', { name: '更多试用操作' }).click()
  await page.getByRole('button', { name: '重新预览' }).click()
  await page.getByTestId('kernel-adopt').waitFor()
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })
  await current.click()
  assert.match(await overview.innerText(), /当前工作版 V2/u)
  assert.equal(await overview.locator('[data-action-id="approve"]').count(), 0)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  const appearanceProject = await createPreviewProject('采购 · 外观预览验收', true)
  await page.goto(`${origin}/?project=${appearanceProject.id}`)
  await page.getByTestId('kernel-adopt').waitFor()
  await current.click()
  assert.match(await overview.innerText(), /外观预览 · 基于 V1/u)
  assert.match(await overview.innerText(), /业务规则与当前工作版相同/u)
  assert.equal(await overview.getByRole('region', { name: '版本变化' }).count(), 0)
  await page.screenshot({ path: join(evidence, 'overview-appearance-preview-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })
  await current.click()
  assert.match(await overview.innerText(), /当前工作版 V1/u)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()

  // A long evidenced chain should stack inside the available width; a separate
  // action remains separate rather than becoming a fabricated extra step.
  const { project: longProject } = await request('/api/projects', { title: '长流程 · 布局验收' })
  const longDir = join(root, 'projects', longProject.id, 'kernel')
  await mkdir(longDir, { recursive: true })
  const longFile = join(longDir, 'working.sqlite')
  const longSpec = structuredClone(v2)
  longSpec.contract.commands = longSpec.contract.commands.filter((command) => command.id !== 'receive')
  longSpec.contract.sources.push({ id: 'longChain', text: '已通过后依次办理六个阶段。' })
  const orderStatus = longSpec.contract.entities.find((entity) => entity.id === 'order').fields.find((field) => field.id === 'status')
  for (let index = 1; index <= 6; index += 1) {
    const state = `phase${index}`
    const prior = index === 1 ? 'approved' : `phase${index - 1}`
    orderStatus.values.push(state)
    longSpec.labels.values[`order.status.${state}`] = `阶段${index}`
    longSpec.labels.commands[`stage${index}`] = `办理阶段${index}`
    longSpec.contract.commands.push({ id: `stage${index}`, sources: ['longChain'], roles: ['manager'], input: [{ id: 'orderId', type: 'integer', required: true }],
      target: { entity: 'order', by: 'orderId' }, guard: ['eq', ['row', 'status'], prior],
      effects: [{ op: 'update', entity: 'order', set: { status: state } }], modifies: ['order.status'], ensures: [] })
  }
  openKernel(longSpec.contract, { filename: longFile }).close()
  startTrial(longFile, longSpec)
  await writeFile(join(longDir, 'conversation.json'), JSON.stringify({ authoring: 'rdl', turns: [
    { requestId: 'long-chain', initial: true, intent: 'requirements', status: 'prototype', text: '多个阶段', result: { title: '长流程' } },
  ] }))
  await page.goto(`${origin}/?project=${longProject.id}`)
  await current.click()
  const longLane = overview.locator('.ku-lane.is-long')
  assert.equal(await longLane.count(), 1)
  assert.equal(await longLane.locator('[data-action-id]').count(), 8)
  assert.equal(await longLane.evaluate((element) => getComputedStyle(element).flexDirection), 'column')
  assert.ok(await overview.locator('.ku-scroll').evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'overview-long-chain-1280.png'), animations: 'disabled' })
  await overview.locator('[data-action-id="stage6"]').click()
  await overview.getByRole('region', { name: '办理阶段6详情' }).waitFor()
  assert.ok(await overview.locator('[data-action-id="createItem"]').count())
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  t.diagnostic(`Chrome ${browser.version()}; real Kernel v1/v2; model calls ${modelCalls.length}; screenshots ${evidence}`)
})

test('archived QA project opens from an isolated copy without changing its original data', async (t) => {
  const qaProject = process.env.AISEP_UNDERSTANDING_QA_PROJECT
  if (!qaProject) return t.skip('set AISEP_UNDERSTANDING_QA_PROJECT to an archived QA project')
  const projectId = basename(qaProject)
  const qaKernel = join(qaProject, 'kernel')
  const beforeDb = await readFile(join(qaKernel, 'working.sqlite'))
  const beforeConversation = await readFile(join(qaKernel, 'conversation.json'))
  const root = await mkdtemp(join(tmpdir(), 'aisep-understanding-u2-qa-'))
  const target = join(root, 'projects', projectId)
  await mkdir(join(root, 'projects'), { recursive: true })
  await cp(qaProject, target, { recursive: true, filter: (source) => !/working\.sqlite-(?:wal|shm)$/u.test(source) })
  const entry = await readFile(join(studio, 'index.html'), 'utf8')
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets',
    bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } })
  const assets = new Map(bundle.outputFiles.map((file) => ['/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', source: file.contents,
  }]))
  assets.set('/', { type: 'text/html; charset=utf-8', source: entry
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  const modelCalls = [], errors = [], commands = []
  const kernel = studioKernel({ dataRoot: root, modelClient: { async chat() {
    modelCalls.push('unexpected model call')
    throw new Error('Reviewing an archived project must not call a model')
  } } })
  const server = createServer((req, res) => kernel.handler(req, res, () => {
    const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname)
    res.writeHead(asset ? 200 : 204, asset && { 'content-type': asset.type })
    res.end(asset?.source)
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  t.after(async () => {
    await context.close()
    await browser.close()
    await kernel.close()
    await new Promise((done) => server.close(done))
    await rm(root, { recursive: true, force: true })
    assert.deepEqual(await readFile(join(qaKernel, 'working.sqlite')), beforeDb)
    assert.deepEqual(await readFile(join(qaKernel, 'conversation.json')), beforeConversation)
    assert.deepEqual(errors, [])
    assert.deepEqual(modelCalls, [])
    assert.deepEqual(commands, [])
  })
  await mkdir(evidence, { recursive: true })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => {
    if (request.method() !== 'POST') return
    const body = request.postDataJSON()
    if (body?.method === 'command') commands.push(body.id)
  })
  await page.goto(`${origin}/?project=${projectId}`)
  const pill = page.getByTestId('understanding-pill-current').locator('button.kup-bar')
  await pill.click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.waitFor()
  assert.match(await overview.innerText(), /采购和库存/u)
  const claimedGoal = overview.getByText('用小公司也能上手的一张采购订单，贯通采购员下单、主管批准后按订购量入库、仓库登记到货，避免重复录入和重复入库。', { exact: true })
  assert.equal(await claimedGoal.isVisible(), false, 'a generated goal is not proof of an implemented stock ledger')
  await overview.getByText('查看项目设想', { exact: true }).click()
  assert.equal(await claimedGoal.isVisible(), true)
  await overview.getByText('查看项目设想', { exact: true }).click()
  await overview.getByRole('button', { name: '仓库', exact: true }).click()
  assert.match(await overview.locator('.ku-role-description').innerText(), /登记到货/u)
  await overview.getByRole('button', { name: '全部', exact: true }).click()
  assert.ok(await overview.getByRole('region', { name: '业务关系图' }).count())
  assert.ok(await overview.locator('[data-action-id]').count() > 0)
  assert.ok(await overview.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'qa-model-generated-overview-1440.png'), animations: 'disabled' })
  await overview.locator('[data-action-id]').first().click()
  assert.ok(await overview.locator('.ku-detail').count())
  await page.setViewportSize({ width: 1280, height: 800 })
  await assertActionTextFits(overview)
  await page.screenshot({ path: join(evidence, 'qa-model-generated-detail-1280.png'), animations: 'disabled' })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await pill.waitFor()
  t.diagnostic(`Chrome ${browser.version()}; archived model-generated QA project; copied data; ephemeral port ${server.address().port}; commands 0; model calls 0`)
})
