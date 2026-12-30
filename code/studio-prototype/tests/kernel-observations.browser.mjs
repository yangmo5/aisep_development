import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { startTrial } from '../../kernel/gen/change.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { studioKernel } from '../local/kernel-service.mjs'
import { trialPeople } from '../src/trial-people.mjs'

const studio = resolve(import.meta.dirname, '..')
const board = new URL('../../kernel/test/fixtures/board/', import.meta.url)
const author = 'student-1', peer = 'student-2', reviewer = 'teacher-1', outside = 'outside-1'
const message = '合成核对 · 待审正文'
let browser, fixture
const assets = new Map()

before(async () => {
  const [contract, html, entry] = await Promise.all([
    readFile(new URL('L2.json', board), 'utf8'),
    readFile(new URL('ui/index.html', board), 'utf8'),
    readFile(join(studio, 'index.html'), 'utf8'),
  ])
  fixture = { contract: JSON.parse(contract), html, extern: {} }
  const { outputFiles } = await build({
    absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets',
    bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' },
  })
  for (const { path, contents } of outputFiles) assets.set('/assets/' + basename(path), {
    type: path.endsWith('.css') ? 'text/css' : 'application/javascript', contents,
  })
  assets.set('/', { type: 'text/html; charset=utf-8', contents: entry
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
})

after(async () => browser?.close())

async function isolate(t, viewport) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aisep-observation-chrome-'))
  const service = studioKernel({ modelClient: null, options: {
    dataRoot, loadEnv: false, newTrialBackend: 'kernel', localWorkspaceConfig: false,
  } })
  const server = createServer((req, res) => service.handler(req, res, () => {
    const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname)
    res.writeHead(asset ? 200 : 404, asset && { 'content-type': asset.type })
    res.end(asset?.contents)
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const context = await browser.newContext({ viewport, serviceWorkers: 'block', colorScheme: 'light' })
  const posts = [], errors = []
  t.after(async () => {
    await context.close()
    await new Promise(done => server.close(done))
    await service.close()
    await rm(dataRoot, { recursive: true, force: true })
    assert.deepEqual(errors, [])
    assert.ok(posts.every(({ path }) => !path.endsWith('/conversation')), 'No model entry point was called')
  })
  await context.route('**/*', route => {
    const req = route.request(), { origin: host, pathname } = new URL(req.url())
    if (host !== origin) return route.abort()
    if (req.method() === 'POST') posts.push({ path: pathname, body: req.postDataJSON() })
    return route.continue()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))

  async function request(path, body) {
    const response = await fetch(origin + path, body && { method: 'POST',
      headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
    })
    assert.equal(response.status, 200)
    return response.json()
  }

  async function project(title, { withCandidate = false, text = message } = {}) {
    const { project: { id } } = await request('/api/projects', { title })
    const root = join(dataRoot, 'projects', id, 'kernel')
    const filename = join(root, 'working.sqlite')
    const path = `/api/projects/${id}/requirement-space`
    await mkdir(root, { recursive: true })
    openKernel(fixture.contract, { filename }).close()
    startTrial(filename, fixture)
    const turns = [{ requestId: 'initial', initial: true, status: 'prototype',
      text: '合成用例，先在审核前后核对同一条记录。', result: {} }]
    const journal = { turns }
    if (withCandidate) {
      const contract = structuredClone(fixture.contract)
      contract.queries[0].limit = 20
      journal.candidate = { base: 1, requestId: 'preview-limit', spec: { ...fixture, contract } }
      turns.push({ requestId: 'preview-limit', status: 'note', text: '每页最多显示 20 条。', result: {} })
    }
    await writeFile(join(root, 'conversation.json'), JSON.stringify(journal))
    const state = async () => (await request(path + '/workbench')).kernel
    const { session } = await state()
    const action = (actor, method, id, input) => request(path + '/kernel', { actor, method, id, input, session })
    const add = async body => {
      const result = await action(author, 'command', 'post', { body })
      assert.equal(result.status, 'ok')
      return result.id
    }
    const target = await add(text), visible = await add('合成核对 · 已公开对照'), untouched = await add('合成核对 · 未处理对照')
    assert.equal((await action(reviewer, 'command', 'approve', { id: visible })).status, 'ok')
    return { id, path, state, target, visible, untouched, url: `${origin}/?project=${id}` }
  }
  return { page, project, posts }
}

const button = (owner, name) => owner.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const panel = page => page.locator('.ko-panel')
const recordNumber = page => panel(page).locator('summary .ko-record')
const frame = page => page.frameLocator('iframe[data-kernel-frame]')
const textarea = page => frame(page).locator('#body')
const draft = page => page.locator('.composer textarea')
const card = (page, id) => frame(page).locator(`[data-aisep-entity="message"][data-aisep-id="${id}"]`)
const pickable = (page, id) => frame(page).locator(`[data-aisep-entity="message"][data-aisep-id="${id}"][tabindex="0"]`)
const reads = posts => posts.filter(({ body }) => body.method === 'query' &&
  Number.isSafeInteger(body.input?._id) && body.requestId === undefined)
const changes = posts => posts.filter(({ body }) => !['caps', 'query', 'select', 'draftReceipts'].includes(body.method))

async function disclose(page) {
  const el = panel(page)
  await el.waitFor()
  if (!await el.evaluate(node => node.open)) await el.locator('summary').press('Enter')
}

async function switchDeveloper(page) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-role-choice="developer"]').click()
  await settings.locator('.sm-close').click()
}

async function openInspector(page) {
  await tab(page, '规格').click()
  await button(page, '查看本轮理解 ↗').click()
}

async function expectRecordNumber(page, id, description) {
  await recordNumber(page).waitFor()
  assert.equal((await recordNumber(page).innerText()).trim(), `· #${id}`)
  const summary = panel(page).locator('summary')
  assert.doesNotMatch(await summary.ariaSnapshot(), /#\d/u)
  assert.equal(await summary.evaluate(node =>
    node.ownerDocument.getElementById(node.getAttribute('aria-describedby'))?.textContent), description)
}

async function forValue(el, value) {
  await el.evaluate((node, value) => new Promise(done => {
    const verify = () => node.value === value ? done() : requestAnimationFrame(verify)
    verify()
  }), value)
}

async function asIdentity(page, kernel, id) {
  const person = trialPeople(kernel, true).find(person => person.id === id)
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').filter({ hasText: person.name }).click()
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), id)
}

async function settle(page) {
  // Let Chromium commit layout/compositor shifts (e.g. .kernel-notice appearing above the iframe)
  // before dispatching a click into the sandboxed null-origin iframe.
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
}

async function select(page, id, entry = page.getByTestId('kernel-select')) {
  // Sandboxed null-origin iframes handle host postMessage asynchronously. Wait until
  // aisep-client.js finishes handling aisep:pick (which sets tabindex="0" on records)
  // and the .kernel-notice layout shift settles before clicking the record text.
  await card(page, id).locator('p').waitFor()
  await entry.click()
  await pickable(page, id).waitFor()
  await settle(page)
  await card(page, id).locator('p').click()
  await button(panel(page), '记录对照起点').waitFor()
}

function cell(page, kernel, actor, column, zh = true) {
  const { name } = trialPeople(kernel, zh).find(person => person.id === actor)
  const matrix = panel(page).getByRole('table')
  return matrix.getByRole('row').filter({ has: page.getByRole('rowheader', { name: new RegExp(name, 'u') }) })
    .getByRole('cell').nth(column).locator('[data-status]')
}

async function checked(page, trigger) {
  await button(panel(page), trigger).click()
  await panel(page).getByText('此次读取已结束。', { exact: true }).waitFor()
}

async function expectResult(page, kernel, actor, column, kind) {
  assert.equal(await cell(page, kernel, actor, column).getAttribute('data-status'), kind)
}

async function layout(page) {
  await page.evaluate(() => document.fonts.ready)
  const content = await panel(page).locator('.ko-content').evaluate(node => ({
    width: node.clientWidth, scroll: node.scrollWidth, height: node.getBoundingClientRect().height,
  }))
  const trial = await page.locator('iframe[data-kernel-frame]').boundingBox()
  assert.ok(content.width > 270 && content.scroll <= content.width + 1, JSON.stringify(content))
  assert.ok(content.height <= 280 && trial?.height > 225, JSON.stringify({ content, trial }))
  return Math.round(content.width)
}

test('Chrome compares one real approval across trial identities without replacing the frame or submitting drafts',
  { timeout: 45000 }, async t => {
    const { page, project, posts } = await isolate(t, { width: 1440, height: 900 })
    const p = await project('合成观察项目'), current = await p.state()
    await page.goto(p.url)
    await textarea(page).waitFor()
    assert.equal(await panel(page).isVisible(), false)
    await switchDeveloper(page)
    await asIdentity(page, current, reviewer)
    await card(page, p.target).getByText(message, { exact: true }).waitFor()
    await disclose(page)
    assert.equal(reads(posts).length, 0)
    await select(page, p.target, button(panel(page), '选择记录'))
    await expectRecordNumber(page, p.target, `所选记录 #${p.target}`)
    await panel(page).getByRole('table', { name: '同一记录核对', exact: true }).waitFor()
    await asIdentity(page, current, peer)
    await recordNumber(page).waitFor({ state: 'detached' })
    await asIdentity(page, current, reviewer)
    await card(page, p.target).getByText(message, { exact: true }).waitFor()
    await expectRecordNumber(page, p.target, `所选记录 #${p.target}`)
    await expectResult(page, current, peer, 0, 'unmeasured')
    await textarea(page).fill('未提交的试用输入')
    await draft(page).fill('未提交的对话输入')
    const trial = await page.locator('iframe[data-kernel-frame]').elementHandle()
    const operations = changes(posts).length
    await checked(page, '记录对照起点')
    await expectResult(page, current, author, 0, 'readable')
    await expectResult(page, current, peer, 0, 'not-returned')
    await expectResult(page, current, reviewer, 0, 'readable')
    await expectResult(page, current, outside, 0, 'refused')
    assert.equal(changes(posts).length, operations)
    const width1440 = await layout(page)

    await button(card(page, p.target), '通过').click()
    await card(page, p.target).getByText('已公开', { exact: true }).waitFor()
    assert.equal(await recordNumber(page).count(), 0)
    await card(page, p.untouched).getByText('待老师审核', { exact: true }).waitFor()
    await card(page, p.visible).getByText('已公开', { exact: true }).waitFor()
    // This write marks the existing conversation reference stale. The already
    // authorized comparison can still read the exact record under each identity.
    await checked(page, '再次核对')
    await expectResult(page, current, peer, 0, 'not-returned')
    await expectResult(page, current, peer, 1, 'readable')
    await expectResult(page, current, outside, 1, 'refused')
    const exactReads = reads(posts)
    assert.equal(exactReads.length, current.actors.length * 2)
    for (const { path, body } of exactReads) {
      assert.equal(path, p.path + '/kernel')
      assert.equal(body.session, current.session)
      assert.equal(body.id, 'feed')
      assert.deepEqual(body.input, { _id: p.target })
    }
    assert.deepEqual(changes(posts).slice(operations).map(({ body }) => [body.method, body.id, body.input]),
      [['command', 'approve', { id: p.target }]])
    assert.equal(await trial.evaluate(el => el.isConnected), true)
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), reviewer)
    assert.equal(await textarea(page).inputValue(), '未提交的试用输入')
    assert.equal(await draft(page).inputValue(), '未提交的对话输入')

    await openInspector(page)
    await page.getByRole('combobox', { name: '查看需求轮次' }).waitFor()
    assert.equal(await panel(page).isVisible(), false)
    await tab(page, '原型').click()
    assert.equal(await cell(page, current, peer, 1).innerText(), '已读回')
    assert.equal(reads(posts).length, exactReads.length)
    assert.equal(await trial.evaluate(el => el.isConnected), true)

    await asIdentity(page, current, peer)
    await card(page, p.target).getByText(message, { exact: true }).waitFor()
    assert.equal(await card(page, p.untouched).count(), 0)
    assert.equal(await panel(page).getByRole('table').count(), 0)
    assert.equal(await recordNumber(page).count(), 0)
    assert.equal(await textarea(page).inputValue(), '')
    await asIdentity(page, current, reviewer)
    await forValue(textarea(page), '未提交的试用输入')
    assert.equal(await cell(page, current, peer, 1).innerText(), '已读回')

    await page.getByTestId('open-profile-settings').click()
    const settings = page.getByRole('dialog')
    await settings.locator('[data-section="appearance"]').click()
    await button(settings, 'English').click()
    await settings.locator('.sm-close').click()
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await panel(page).getByText('Same-record check', { exact: true }).waitFor()
    assert.equal(await cell(page, current, peer, 0, false).innerText(), 'No readback')
    assert.equal(await cell(page, current, peer, 1, false).innerText(), 'Read back')
    await forValue(textarea(page), '未提交的试用输入')
    assert.equal(await draft(page).inputValue(), '未提交的对话输入')
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), reviewer)
    assert.doesNotMatch(await panel(page).innerText(), /合成核对|未提交的|#\d/u)
    assert.equal(reads(posts).length, exactReads.length)
    const width1280 = await layout(page)

    await page.getByTestId('kernel-select').click()
    await pickable(page, p.target).waitFor()
    await settle(page)
    await card(page, p.target).locator('p').click()
    await expectRecordNumber(page, p.target, `Selected record #${p.target}`)
    await panel(page).getByRole('table', { name: 'Same-record check', exact: true }).waitFor()
    assert.doesNotMatch(await panel(page).innerText(), /合成核对|未提交的/u)
    await button(page, 'Remove reference').click()
    await recordNumber(page).waitFor({ state: 'detached' })
    assert.equal(await panel(page).getByRole('table').count(), 0)
    t.diagnostic(`Chrome ${browser.version()}, panel content ${width1440}px and ${width1280}px`)
  })

test('Chrome keeps pending and completed evidence scoped to the live project, preview and adopted version',
  { timeout: 55000 }, async t => {
    const { page, project, posts } = await isolate(t, { width: 1280, height: 800 })
    const p = await project('合成预览核对项目', { withCandidate: true })
    const other = await project('合成独立核对项目', { text: '同编号，属于另一项目的合成记录' })
    assert.equal(other.target, p.target)
    const working = await p.state()
    await page.goto(p.url)
    await textarea(page).waitFor()
    await switchDeveloper(page)
    await asIdentity(page, working, reviewer)
    await disclose(page)
    await select(page, p.target)
    const intercepted = Promise.withResolvers(), finish = Promise.withResolvers(), settled = []
    await page.route('**/kernel', async route => {
      const input = route.request().postDataJSON()?.input
      if (input?._id !== p.target) return route.fallback()
      const reply = await route.fetch()
      intercepted.resolve()
      const work = finish.promise.then(() => route.fulfill({ response: reply }).catch(() => {}))
      settled.push(work)
      await work
    })
    try {
      await button(panel(page), '记录对照起点').click()
      await intercepted.promise
      await openInspector(page)
      assert.equal(await panel(page).isVisible(), false)
    } finally {
      finish.resolve()
      await page.unrouteAll({ behavior: 'wait' })
      await Promise.all(settled)
    }
    await tab(page, '原型').click()
    await expectResult(page, working, peer, 0, 'unmeasured')
    await checked(page, '记录对照起点')
    await expectResult(page, working, peer, 0, 'not-returned')

    const reopen = async () => {
      await button(page, '更多试用操作').click()
      const request = page.waitForResponse(response => response.url().endsWith(p.path + '/kernel') &&
        response.request().postDataJSON()?.method === 'preview')
      await button(page, '重新预览').click()
      const response = await request
      const data = await response.json()
      assert.equal(response.status(), 200, data.error)
      assert.equal(data.kernel.preview.number, 2)
      await panel(page).getByText('预览 V2 · 未采用', { exact: true }).waitFor()
      await card(page, p.target).getByText('待老师审核', { exact: true }).waitFor()
      const state = await p.state()
      assert.notEqual(state.session, working.session)
      assert.equal(state.preview.number, 2)
      await disclose(page)
      await panel(page).getByText('选择一条当前身份已读到的记录。', { exact: true }).waitFor()
      assert.equal(await recordNumber(page).count(), 0)
      return state
    }
    const first = await reopen()
    await select(page, p.target)
    await checked(page, '记录对照起点')
    await button(card(page, p.target), '通过').click()
    await card(page, p.target).getByText('已公开', { exact: true }).waitFor()
    await checked(page, '再次核对')
    await expectResult(page, first, peer, 1, 'readable')
    await page.getByTestId('kernel-discard').click()
    await panel(page).getByText('工作版 V1', { exact: true }).waitFor()
    await card(page, p.target).getByText('待老师审核', { exact: true }).waitFor()
    await disclose(page)
    await panel(page).getByText('选择一条当前身份已读到的记录。', { exact: true }).waitFor()
    assert.equal(await panel(page).getByRole('table').count(), 0)
    assert.equal(await recordNumber(page).count(), 0)
    await select(page, p.target)
    await checked(page, '记录对照起点')
    await expectResult(page, await p.state(), peer, 0, 'not-returned')

    await reopen()
    await select(page, p.target)
    await checked(page, '记录对照起点')
    await page.getByTestId('kernel-adopt').click()
    await panel(page).getByText('工作版 V2', { exact: true }).waitFor()
    await disclose(page)
    await panel(page).getByText('选择一条当前身份已读到的记录。', { exact: true }).waitFor()
    await select(page, p.target)
    const adopted = await p.state()
    await checked(page, '记录对照起点')
    await expectResult(page, adopted, peer, 0, 'not-returned')
    const observed = reads(posts).length
    await openInspector(page)
    await page.getByRole('combobox', { name: '查看需求轮次' }).selectOption('0')
    await page.getByText('历史只读 · V1', { exact: true }).waitFor()
    assert.equal(await panel(page).isVisible(), false)
    await tab(page, '原型').click()
    await expectResult(page, adopted, peer, 0, 'not-returned')
    assert.equal(reads(posts).length, observed)

    await page.locator('.sidebar .projects button').filter({ hasText: '合成独立核对项目' }).first().click()
    await card(page, other.target).getByText('同编号，属于另一项目的合成记录', { exact: true }).waitFor()
    await disclose(page)
    await panel(page).getByText('选择一条当前身份已读到的记录。', { exact: true }).waitFor()
    assert.equal(await panel(page).getByRole('table').count(), 0)
    assert.equal(await recordNumber(page).count(), 0)
    assert.ok(reads(posts).every(({ path }) => path === p.path + '/kernel'))
    assert.deepEqual(changes(posts).map(({ body }) => body.method),
      ['preview', 'command', 'discard', 'preview', 'adopt'])
  })

test('Chrome shows the same-record trial readback only on the matching understanding round',
  { timeout: 60000 }, async t => {
    const { page, project, posts } = await isolate(t, { width: 1280, height: 800 })
    const p = await project('合成跨页核对项目')
    const candidate = await project('跨页核对预览项目', { withCandidate: true, text: '另一项目中的同编号记录' })
    assert.equal(candidate.target, p.target)
    const working = await p.state()
    const peerName = trialPeople(working, true).find(person => person.id === peer).name
    const inspector = page.getByRole('region', { name: '需求理解', exact: true })
    const receipt = inspector.locator('.ko-readback')
    const summary = receipt.locator('summary')
    const openUnderstanding = async (round) => {
      await openInspector(page)
      await inspector.waitFor()
      if (round !== undefined) await inspector.getByRole('combobox', { name: '查看需求轮次' }).selectOption(round)
    }
    const openTrial = () => tab(page, '原型').click()
    const absent = () => receipt.waitFor({ state: 'detached' })
    const shows = (id, outcome) => summary.getByText(`本次试用 · #${id} · ${outcome}`, { exact: true }).waitFor()

    await page.goto(p.url)
    await textarea(page).waitFor()
    await switchDeveloper(page)
    await asIdentity(page, working, reviewer)
    await disclose(page)
    await select(page, p.target)
    await openUnderstanding()
    await absent()
    await openTrial()
    await checked(page, '记录对照起点')
    await button(card(page, p.target), '通过').click()
    await card(page, p.target).getByText('已公开', { exact: true }).waitFor()
    await checked(page, '再次核对')
    const timings = await panel(page).locator('thead time').evaluateAll(elements => elements.map(el => el.dateTime))
    const exactReads = reads(posts).length
    const changed = `${peerName} 未读回 → 已读回`

    await openUnderstanding()
    await shows(p.target, changed)
    assert.doesNotMatch(await receipt.textContent(), /待审正文|已公开对照|未处理对照/u)
    await inspector.locator('[data-impact-rule]').getByText('未测', { exact: true }).first().waitFor()
    await summary.press('Enter')
    await receipt.locator('time').first().waitFor()
    assert.equal(timings.length, 2)
    assert.deepEqual(await receipt.locator('time').evaluateAll(elements => elements.map(el => el.dateTime)), timings)
    assert.equal(reads(posts).length, exactReads)
    const evidence = process.env.AISEP_TRIAL_READBACK_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.screenshot({ path: join(evidence, 'understanding-readback-1440-expanded.png') })
      await summary.click()
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.screenshot({ path: join(evidence, 'understanding-readback-1280.png') })
    }

    await openTrial()
    await expectResult(page, working, peer, 1, 'readable')
    await asIdentity(page, working, peer)
    await card(page, p.target).getByText('已公开', { exact: true }).waitFor()
    await select(page, p.target)
    await openUnderstanding()
    await absent()
    await openTrial()
    await asIdentity(page, working, reviewer)
    await openUnderstanding()
    await shows(p.target, changed)
    assert.equal(reads(posts).length, exactReads)

    await openTrial()
    await button(panel(page), '清除对照').click()
    await openUnderstanding()
    await absent()
    await openTrial()
    await select(page, p.target)
    await checked(page, '记录对照起点')
    const reviewerName = trialPeople(working, true).find(person => person.id === reviewer).name
    await openUnderstanding()
    await shows(p.target, `${reviewerName} 已读回`)
    await openTrial()
    await select(page, p.visible)
    await openUnderstanding()
    await absent()
    await openTrial()
    await checked(page, '记录对照起点')
    await openUnderstanding()
    await shows(p.visible, `${reviewerName} 已读回`)
    await button(page, '取消引用').click()
    await absent()

    await openTrial()
    await page.locator('.sidebar .projects button').filter({ hasText: '跨页核对预览项目' }).first().click()
    await page.getByTitle('跨页核对预览项目 · 重命名项目', { exact: true }).waitFor()
    await textarea(page).waitFor()
    await asIdentity(page, await candidate.state(), reviewer)
    await card(page, candidate.target).getByText('另一项目中的同编号记录', { exact: true }).waitFor()
    await disclose(page)
    await select(page, candidate.target)
    await openUnderstanding('0')
    await absent()

    const preview = async () => {
      await openTrial()
      await button(page, '更多试用操作').click()
      await button(page, '重新预览').click()
      await panel(page).getByText('预览 V2 · 未采用', { exact: true }).waitFor()
      await card(page, candidate.target).getByText('待老师审核', { exact: true }).waitFor()
      await disclose(page)
      await select(page, candidate.target)
      await checked(page, '记录对照起点')
      await openUnderstanding('1')
      await shows(candidate.target, `${reviewerName} 已读回`)
      await inspector.getByRole('combobox', { name: '查看需求轮次' }).selectOption('0')
      await absent()
      await openTrial()
    }
    await preview()
    await page.getByTestId('kernel-discard').click()
    await panel(page).getByText('工作版 V1', { exact: true }).waitFor()
    await openUnderstanding('0')
    await absent()
    await preview()
    await page.getByTestId('kernel-adopt').click()
    await panel(page).getByText('工作版 V2', { exact: true }).waitFor()
    await openUnderstanding('1')
    await absent()
    assert.deepEqual(changes(posts).map(({ body }) => body.method), ['command', 'preview', 'discard', 'preview', 'adopt'])
    t.diagnostic(`Chrome ${browser.version()}, exact record #${p.target}, ${changed}, checkpoints ${timings.join(' / ')}`)
  })
