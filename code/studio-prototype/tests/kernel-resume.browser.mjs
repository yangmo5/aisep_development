// Isolated Chrome, bundled in memory. No Studio server, real projects or model.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'

const studio = resolve(import.meta.dirname, '..')
const origin = 'https://studio.invalid'
let browser, output
const assets = new Map()
before(async () => {
  const { outputFiles } = await build({
    absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets',
    platform: 'browser', write: false, minify: true, loader: { '.woff2': 'dataurl' },
  })
  for (const { path, contents } of outputFiles) assets.set('/assets/' + basename(path), {
    contentType: path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(contents),
  })
  assets.set('/', {
    contentType: 'text/html; charset=utf-8',
    body: (await readFile(join(studio, 'index.html'), 'utf8'))
      .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
      .replace('/src/main.jsx', '/assets/main.js'),
  })
  if (process.env.INSPECTOR_SHOTS === '1') {
    output = process.env.INSPECTOR_SHOTS_DIR || await mkdtemp(join(tmpdir(), 'aisep-inspector-offline-'))
    console.log('Offline Chrome captures', output)
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND',
  ] })
})
after(async () => {
  await browser?.close()
  if (output && !process.env.INSPECTOR_SHOTS_DIR) {
    await rm(output, { recursive: true, force: true })
  }
})

function project(id = 'points') {
  return { id, title: id, trialBackend: 'kernel', turns: [], kernel: { session: id, history: [] } }
}
function working(p) {
  const request = 'first'
  p.turns.push({ requestId: request, status: 'prototype', text: '登记积分', result: {} })
  Object.assign(p.kernel, {
    actors: [1, 2].map((n) => ({ id: 'member-' + n, roles: ['member'] })),
    working: { revision: 1, hash: 'v1' },
    current: {
      number: 1, request, changes: [],
      labels: { roles: { member: '成员' }, entities: { item: '积分' }, queries: { list: '查看积分' } },
      design: { goal: '让每位成员了解自己的积分。',
        tasks: [{ role: 'member', task: '查看积分', commands: [], queries: ['list'] }],
        flow: [{ role: 'member', query: 'list', step: '查看自己的积分和每次入账的明细' }] },
      contract: {
        version: 'rdl-k/1', roles: ['member'], commands: [], invariants: [], scenarios: [], gaps: [],
        entities: [{ id: 'item', fields: [{ id: 'title', type: 'text', required: true }] }],
        sources: [{ id: 'read', text: '查看自己的积分' }],
        queries: [{ id: 'list', roles: ['member'], entity: 'item', fields: ['_id', 'title'],
          input: [], where: ['eq', ['row', '_createdBy'], ['actor.id']], sources: ['read'] }],
      },
    },
  })
}
function ask(p) {
  const requestId = 'card'
  const questions = ['积分何时入账？', '每天最多能获得多少分？'].map((text, i) => ({
    id: 'q' + i, text, options: (i ? ['无上限', '每天 10 分'] : ['当天入账', '次日入账'])
      .map((text, n) => ({ id: 'o' + n, text })),
  }))
  const result = p.kernel.current
    ? { clarification: { requestId, questions, questionnaireHash: 'later', working: p.kernel.working, revision: 1 } }
    : { intake: { requestId, questions, hash: 'first' } }
  p.turns.push({ requestId, status: 'clarification', text: '为每位成员登记积分。', result })
}
function interrupt(p, { requestId, resumeView, ...body }) {
  const text = body.text ?? p.turns.at(-1).text
  Object.assign(p.kernel, {
    canResumeView: true, resumeInput: { intent: 'requirements', ...body, text },
    viewError: { code: 'UI_INVALID', attempts: 2, cause: 'UI_RECORD_QUERY' },
  })
  return { status: 409, json: { error: 'UI_INVALID' } }
}
async function open(t, projects, post, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({
    viewport, locale: 'zh-CN', offline: true, serviceWorkers: 'block',
  })
  const errors = [], sent = [], reads = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  await context.routeWebSocket('**/*', () => errors.push('unexpected websocket'))
  await context.route('**/*', async (route) => {
    const req = route.request()
    const { origin: source, pathname, searchParams } = new URL(req.url())
    const [, id, action] = pathname.match(/^\/api\/projects\/([^/]+)\/requirement-space\/([^/]+)$/u) ?? []
    const p = projects.find((row) => row.id === id)
    if (source === origin && req.method() === 'GET') {
      if (pathname.startsWith('/api/')) reads.push(pathname)
      if (assets.has(pathname)) return route.fulfill(assets.get(pathname))
      if (pathname === '/favicon.ico') return route.fulfill({ status: 204 })
      if (pathname === '/api/projects') return route.fulfill({ json: {
        projects: projects.map(({ id, title, trialBackend }) => ({ id, title, trialBackend })),
      } })
      if (pathname === '/api/providers') return route.fulfill({ json: { models: [], harnesses: [] } })
      if (p && action === 'workbench') return route.fulfill({ json: { kernel: p.kernel } })
      if (p && action === 'delivery') return route.fulfill({ json: { running: {} } })
      if (p && action === 'kernel' && searchParams.get('view') === 'sources')
        return route.fulfill({ json: { releases: [], runningReleases: {} } })
      if (p && action === 'conversation') {
        if (searchParams.has('requestStatus')) return route.fulfill({ json: p.pendingRequest
          ? { status: 'running' } : p.kernel.canResumeView
            ? { status: 'failed', error: p.kernel.viewError?.code || 'INTERRUPTED' } : { status: 'unknown' } })
        return route.fulfill({ json: searchParams.has('progress')
          ? { running: false } : { turns: p.turns, prototypeTitle: p.title } })
      }
      if (p && action === 'kernel-frame') return route.fulfill({ contentType: 'text/html',
        body: `<body>Offline trial<script>parent.postMessage({type:'aisep:form-ready'}, '*')</script>` })
    }
    if (source === origin && p && action === 'conversation' && req.method() === 'POST' && post) {
      const body = req.postDataJSON()
      sent.push(body)
      return route.fulfill(await post(p, body, sent.length))
    }
    errors.push(`${req.method()} ${pathname}`)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.goto(origin)
  await page.locator('.sidebar .projects button').filter({ hasText: projects[0].title }).first().waitFor()
  return { page, sent, reads }
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
async function view(page, name) {
  const developer = name === '开发者版' || name === 'Developer'
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator(`[data-role-choice="${developer ? 'developer' : 'user'}"]`).click()
  await settings.locator('.sm-close').click()
  if (!developer) return
  const inspector = page.getByRole('region', { name: name === 'Developer' ? 'Requirement understanding' : '需求理解', exact: true })
  if (await inspector.isVisible()) return
  await page.getByRole('tab', { name: name === 'Developer' ? 'Specification' : '规格', exact: true }).click()
  await page.getByRole('button', { name: name === 'Developer' ? /^Review this request/ : /^查看本轮理解/ }).click()
}
async function disclose(page, label) {
  const summary = page.locator('.kernel-inspector details.ki-impact-disclosure > summary').filter({ hasText: label })
  if (!(await summary.evaluate((element) => element.parentElement.open))) await summary.click()
}
async function language(page, label) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-section="appearance"]').click()
  await click(settings, label)
  await settings.locator('.sm-close').click()
}
async function switchActor(page, n) {
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').nth(n - 1).click()
}
async function checkLayout(page, name) {
  await page.mouse.move(1, 1)
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return [...document.querySelectorAll('html,.k-thread,.k-questions,.ki-journey,.ki-choice-status,.k-page-notice')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
  })
  if (output) await page.screenshot({ path: join(output, `${name}.png`) })
  assert.deepEqual(overflow, [])
}
async function answer(page) {
  await click(page, '次日入账')
  await click(page, '下一题')
  await click(page, '自己填写')
  await page.locator('.k-questions textarea').fill('每天 20 分')
  await click(page, '提交回答')
  await button(page, '只续画原型').waitFor()
}

async function archivedFrame() {
  const archive = JSON.parse(await readFile(new URL('./fixtures/frame-access-scope.json', import.meta.url), 'utf8'))
  const p = project('frame-access-scope')
  p.title = '画框用料'
  const { current, text } = archive
  p.kernel.current = { ...current, request: 'frame' }
  p.kernel.actors = [{ id: 'maker-1', roles: ['maker'] }, { id: 'maker-2', roles: ['maker'] }]
  p.turns.push({ requestId: 'frame', status: 'prototype', text, result: { verification: current.verification } })
  return { p, archive }
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
  const size = `${viewport.width}x${viewport.height}`
  test(`archived frame visibility uncertainty uses the original difference area at ${size}`, async (t) => {
    const { p } = await archivedFrame()
    const { page, sent } = await open(t, [p], undefined, viewport)
    const trial = page.locator('iframe[data-kernel-frame]')
    await trial.waitFor()
    const session = await trial.getAttribute('data-kernel-frame')
    const messages = {}
    for (const [locale, languageName, mode, disclosure, title] of [
      ['zh', '简体中文', '开发者版', '检查记录', '独立检查'],
      ['en', 'English', 'Developer', 'Check records', 'Independent checks'],
    ]) {
      if (locale === 'en') await language(page, languageName)
      const reply = page.locator('.k-turns .reply').first()
      messages[`${locale}User`] = await reply.innerText()
      await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
      const overview = page.getByTestId('project-understanding-view')
      await overview.locator('.ku-text-rules > summary').click()
      const card = overview.locator('[data-kernel-disagreements]')
      await card.waitFor()
      assert.match(await card.innerText(), /2\/3/u)
      assert.match(await card.locator('..').innerText(), locale === 'zh' ? /同角色的另一人.*待确认/u : /another person in the same role.*unconfirmed/i)
      await checkLayout(page, `${size}-frame-${locale}-user`)
      await overview.getByRole('button', { name: locale === 'zh' ? '返回试用工作台' : 'Return to trial workspace' }).click()
      await view(page, mode)
      await disclose(page, disclosure)
      const checks = page.locator('.ki-block').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
      await checks.scrollIntoViewIfNeeded()
      messages[`${locale}Developer`] = await checks.innerText()
      await checkLayout(page, `${size}-frame-${locale}-developer`)
      await view(page, locale === 'zh' ? '用户版' : 'User')
    }
    assert.match(messages.zhUser, /2\/3.*查看最新结果.*同角色的另一人.*待确认/s)
    assert.match(messages.enUser, /2\/3.*查看最新结果.*another person in the same role.*unconfirmed/s)
    assert.doesNotMatch(messages.zhUser + messages.enUser, /latestResult|m2|ACCESS_SCOPE|泄漏|leak/i)
    assert.match(messages.zhDeveloper, /2\/3.*latestResult.*实测查询者 m2.*独立预期.*观察结果/s)
    assert.match(messages.enDeveloper, /2\/3.*latestResult.*Observed reader m2.*Independent expectation.*Observed result/s)
    assert.doesNotMatch(messages.zhDeveloper + messages.enDeveloper, /相关问题|Related question|泄漏|leak/i)
    assert.equal(await trial.getAttribute('data-kernel-frame'), session)
    assert.deepEqual(sent, [])
  })
}

test('frame history and an unmeasured version retain only their own visibility evidence', async (t) => {
  const { p, archive } = await archivedFrame()
  const initial = p.kernel.current
  const historical = structuredClone(initial)
  historical.contract.queries[0].where = archive.archivedWhere
  historical.verification = archive.archivedVerification
  p.kernel.history = [historical]
  p.turns.push(
    { requestId: 'replayed-frame', status: 'note', result: {} },
    { requestId: 'unmeasured', status: 'note', result: {} },
  )
  p.kernel.history.push({ ...initial, number: 2, request: 'replayed-frame' })
  p.kernel.current = { ...initial, number: 3, request: 'unmeasured', verification: undefined }
  const { page, sent } = await open(t, [p])
  const replayed = page.getByTestId('understanding-pill-v2').locator('button.kup-bar')
  await replayed.focus()
  await page.keyboard.press('Enter')
  const overview = page.getByTestId('project-understanding-view')
  await overview.locator('.ku-text-rules > summary').click()
  await overview.locator('[data-kernel-disagreements]').waitFor()
  assert.match(await overview.locator('.ku-text-rules').innerText(), /2\/3.*同角色的另一人.*待确认/s)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.locator('.ku-text-rules > summary').click()
  await overview.locator('.ku-text-rules .kernel-summary').waitFor()
  assert.doesNotMatch(await overview.locator('.ku-text-rules').innerText(), /2\/3|3\/3|待确认/)
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await view(page, '开发者版')
  const rounds = page.getByRole('combobox', { name: '查看需求轮次' })
  const checks = page.locator('.ki-block').filter({ has: page.getByRole('heading', { name: '独立检查', exact: true }) })
  await rounds.selectOption('0')
  await disclose(page, '检查记录')
  assert.match(await checks.innerText(), /3\/3/)
  assert.doesNotMatch(await checks.innerText(), /2\/3|实测查询者|修正未采纳/)
  await rounds.selectOption('1')
  await disclose(page, '检查记录')
  assert.match(await checks.innerText(), /2\/3.*实测查询者 m2.*修正未采纳/s)
  await rounds.selectOption('2')
  await disclose(page, '检查记录')
  assert.match(await checks.innerText(), /未记录完整结论/)
  assert.doesNotMatch(await checks.innerText(), /2\/3|3\/3|实测查询者|修正未采纳/)
  assert.deepEqual(sent, [])
})

test('changing the interface language keeps the complete business steps, version and unsent input', async (t) => {
  const p = project()
  working(p)
  const { design, labels } = p.kernel.current
  labels.queries.list = 'listInternalPoints'
  design.tasks[0].task = '只看自己获得的积分和每次入账的明细。'
  design.flow[0].step = '先查本人的记录；单日超过 10 分时，下一个工作日才入账。'
  const { page, sent } = await open(t, [p])
  const overview = page.getByTestId('project-understanding-view')
  const openSummary = async () => {
    await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
    await overview.locator('.ku-text-rules > summary').click()
    return overview.locator('.kernel-design')
  }
  const input = page.locator('.composer textarea')
  const draft = '未发送：保留“星期三”和 12 分。'
  await input.fill(draft)
  const frame = page.locator('iframe[data-kernel-frame]')
  const session = await frame.getAttribute('data-kernel-frame')
  await language(page, 'English')
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.equal(await input.inputValue(), draft)
  assert.equal(await page.locator('.k-rev').innerText(), 'V1')
  assert.equal(await frame.getAttribute('data-kernel-frame'), session)
  let summary = await openSummary()
  assert.match(await summary.innerText(), /Key steps/)
  for (const text of [design.goal, design.tasks[0].task, design.flow[0].step]) {
    assert.ok((await summary.innerText()).includes(text), `Missing business text: ${text}`)
  }
  assert.doesNotMatch(await summary.innerText(), /listInternalPoints/)
  await summary.locator('.kernel-step').click()
  assert.equal(await overview.locator('.kernel-rule > button[aria-expanded=true]:focus').count(), 1)
  await overview.getByRole('button', { name: 'Return to trial workspace' }).click()
  await language(page, '简体中文')
  summary = await openSummary()
  assert.match(await summary.innerText(), /主要流程.*下一个工作日才入账/s)
  assert.equal(await page.locator('.k-rev').innerText(), 'V1')
  assert.equal(await frame.getAttribute('data-kernel-frame'), session)
  assert.equal(await input.inputValue(), draft)
  assert.deepEqual(sent, [])
  await checkLayout(page, '1280-language-flow')
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
})

function answeredPoints() {
  const p = project()
  working(p)
  const installed = p.turns.pop()
  ask(p)
  const card = p.turns[0]
  installed.feedbackRequestId = card.requestId
  installed.answers = [{ questionId: 'q0', text: '当天入账' }, { questionId: 'q1', text: '每天 10 分' }]
  const { sources, queries } = p.kernel.current.contract
  for (const { questionId, text } of installed.answers) {
    sources.push({ id: questionId, text })
    queries[0].sources.push(questionId)
  }
  p.turns.push(installed)
  return p
}

async function tabTo(page, target, key = 'Tab') {
  await target.waitFor()
  for (let i = 0; i < 50; i++) {
    if (await target.evaluate((element) => document.activeElement === element)) return
    await page.keyboard.press(key)
  }
  assert.fail(`${key} could not reach ${await target.innerText()}`)
}

test('streamlined inspector exposes modular graph, check records, and calls/timing without legacy Journey dump', async (t) => {
  const { page, sent } = await open(t, [answeredPoints()])
  await view(page, '开发者版')
  await page.getByTestId('kernel-module-graph').waitFor()
  await disclose(page, '检查记录')
  await disclose(page, '调用与耗时记录')
  assert.equal(await page.locator('.ki-journey').count(), 0)
  assert.deepEqual(sent, [])
})

test('switching to Prototype and back to Understanding & rules preserves keyboard navigation', async (t) => {
  const { page, sent } = await open(t, [answeredPoints()])
  await language(page, 'English')
  await view(page, 'Developer')
  await page.getByTestId('kernel-module-graph').waitFor()
  await disclose(page, 'Check records')
  await disclose(page, 'Calls and timing')
  const trial = page.getByRole('tab', { name: 'Prototype', exact: true })
  await trial.click()
  await page.locator('iframe[data-kernel-frame]').waitFor()
  assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame'), 'points')
  await trial.focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.getByRole('tab', { name: 'Specification', exact: true })
    .evaluate((el) => el === document.activeElement && el.getAttribute('aria-selected') === 'true'), true)
  await page.getByRole('button', { name: /^Review this request/ }).click()
  await page.getByRole('region', { name: 'Requirement understanding' }).waitFor()
  assert.deepEqual(sent, [])
})

test('failed intake, reload, language, edits and a stale explicit retry never auto-submit', async (t) => {
  const p = project(), other = project('other')
  ask(p)
  ask(other)
  const { page, sent } = await open(t, [p, other], (p, body, count) => {
    if (count === 1) return interrupt(p, body)
    return { status: 409, json: { error: 'STALE_VIEW' } }
  })
  await answer(page)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].resumeView, undefined)
  assert.deepEqual(sent[0].answers.map((a) => a.text), ['次日入账', '每天 20 分'])
  await checkLayout(page, '1440-interrupted')
  await page.reload()
  const field = page.locator('.k-questions textarea')
  assert.equal(await field.inputValue(), '每天 20 分')
  await view(page, '开发者版')
  const submitted = page.getByRole('region', { name: '需求理解' }).getByRole('region', { name: '需求澄清' })
    .getByText('每天 20 分', { exact: true })
  await submitted.first().waitFor()
  await field.fill('每天 30 分')
  await button(page, '提交修改').waitFor()
  await page.reload()
  assert.equal(await field.inputValue(), '每天 30 分')
  await submitted.first().waitFor()
  await page.locator('.sidebar .projects button').filter({ hasText: 'other' }).click()
  await page.locator('.k-questions h3').filter({ hasText: '积分何时入账' }).waitFor()
  assert.equal(await page.locator('.k-questions [aria-pressed=true], .k-page-notice').count(), 0)
  assert.equal(await submitted.count(), 0)
  await page.locator('.sidebar .projects button').filter({ hasText: 'points' }).click()
  assert.equal(await field.inputValue(), '每天 30 分')
  await language(page, 'English')
  assert.equal(await field.inputValue(), '每天 30 分')
  await page.setViewportSize({ width: 1280, height: 800 })
  await checkLayout(page, '1280-edited-en')
  await field.fill('每天 20 分')
  await click(page, 'Back')
  assert.equal(await button(page, '次日入账').getAttribute('aria-pressed'), 'true')
  await click(page, 'Next')
  assert.equal(sent.length, 1)
  await click(page, 'Resume page only')
  await page.locator('.k-error').filter({ hasText: 'no longer be resumed' }).waitFor()
  assert.deepEqual(sent[1], { ...p.kernel.resumeInput, resumeView: true, requestId: sent[1].requestId })
  assert.notEqual(sent[0].requestId, sent[1].requestId)
  await page.reload()
  assert.equal(await field.inputValue(), '每天 20 分')
  assert.equal(await button(page, 'Resume page only').count(), 0)
  assert.equal(sent.length, 2)
})

test('generation recovery keeps the original card and sends only when the user submits', async (t) => {
  const p = project()
  ask(p)
  const { page, sent, reads } = await open(t, [p], () => ({ status: 409, json: { error: 'CONTRACT_INVALID' } }))
  const alert = page.locator('.k-error')
  const custom = page.getByRole('textbox', { name: '自定义回答' })
  await click(page, '次日入账')
  await click(page, '下一题')
  await click(page, '自己填写')
  await custom.fill('每天 20 分')
  await click(page, '提交回答')
  await alert.filter({ hasText: '生成的业务规则未通过检查' }).waitFor()
  assert.match(await alert.innerText(), /回答还在题卡上/)
  assert.doesNotMatch(await alert.innerText(), /再提交|修改原话/)
  assert.doesNotMatch(await alert.innerText(), /CONTRACT_INVALID|请检查后重试/)
  assert.equal(await custom.inputValue(), '每天 20 分')
  assert.equal(await button(page, '提交回答').isEnabled(), true)
  assert.equal(await button(page, '只续画原型').count(), 0)

  await page.reload()
  await alert.waitFor()
  assert.equal(await custom.inputValue(), '每天 20 分')
  const readsBeforeEdits = reads.length
  await view(page, '开发者版')
  await alert.getByText('错误详情', { exact: true }).click()
  assert.equal(await alert.locator('code').innerText(), 'CONTRACT_INVALID')
  await alert.getByText('错误详情', { exact: true }).click()
  await view(page, '用户版')
  await language(page, 'English')
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.match(await alert.innerText(), /generated business rules didn’t pass checks.*answers are still on the card/i)
  assert.doesNotMatch(await alert.innerText(), /submit them again/i)
  const readsAfterModeChange = reads.length
  await checkLayout(page, '1280-en-generation-retry')
  await click(page, 'Back')
  assert.equal(await button(page, '次日入账').getAttribute('aria-pressed'), 'true')
  await click(page, 'Next')
  await page.getByRole('textbox', { name: 'Custom answer' }).fill('每天 30 分')
  assert.equal(sent.length, 1)
  assert.ok(readsAfterModeChange >= readsBeforeEdits)
  assert.equal(reads.length, readsAfterModeChange)

  await click(page, 'Submit answers')
  await alert.waitFor()
  assert.equal(sent.length, 2)
  const { requestId, ...initial } = sent[0]
  const { requestId: retry, ...edited } = sent[1]
  assert.notEqual(retry, requestId)
  assert.deepEqual(initial, {
    intent: 'confirm-intake', intakeRequestId: 'card', intakeHash: 'first',
    answers: [{ questionId: 'q0', text: '次日入账' }, { questionId: 'q1', text: '每天 20 分' }],
    session: 'points', actor: 'start',
    requestScope: { session: 'points', actor: 'start', working: null, previewRequestId: null },
  })
  assert.deepEqual(edited, { ...initial, answers: [initial.answers[0], { questionId: 'q1', text: '每天 30 分' }] })
})

test('generation recovery handles an open card without browser-saved answers', async (t) => {
  const p = project()
  ask(p)
  const { page, sent } = await open(t, [p], () => ({ status: 409, json: { error: 'EXPECTATION_INVALID' } }))
  const alert = page.locator('.k-error')
  await click(page, '当天入账')
  await click(page, '下一题')
  await click(page, '无上限')
  await click(page, '提交回答')
  await alert.filter({ hasText: '没能为独立检查生成可用的样例' }).waitFor()
  await page.evaluate((id) => {
    const key = 'aisep.studio.design.4'
    const state = JSON.parse(localStorage.getItem(key))
    const project = state.projects.find((item) => item.remoteId === id)
    delete project.drafts.start.answers
    delete project.failed.answers
    localStorage.setItem(key, JSON.stringify(state))
  }, p.id)
  await page.reload()
  await alert.filter({ hasText: '没有可恢复的回答' }).waitFor()
  assert.equal(await page.locator('.k-questions [aria-pressed=true]').count(), 0)
  assert.equal(await button(page, '下一题').isDisabled(), true)
  assert.doesNotMatch(await alert.innerText(), /已保留|回答还在/)
  await click(page, '当天入账')
  assert.match(await alert.innerText(), /题卡上还有部分回答/)
  await language(page, 'English')
  assert.match(await alert.innerText(), /couldn’t prepare valid examples for the independent check/i)
  assert.equal(sent.length, 1)
})

test('generation recovery for a cut-off response checks what is in the message box', async (t) => {
  const p = project()
  const { page, sent, reads } = await open(t, [p], () => ({ status: 409, json: { error: 'OUTPUT_TRUNCATED' } }))
  const alert = page.locator('.k-error')
  const input = page.locator('.composer textarea')
  const request = '记录每次收到的图书捐赠。'
  await input.fill(request)
  await click(page, '发送')
  await alert.filter({ hasText: '这次生成达到长度上限' }).waitFor()
  assert.match(await alert.innerText(), /文字还在输入框里/)
  assert.doesNotMatch(await alert.innerText(), /再发送/)
  await page.reload()
  await alert.waitFor()
  assert.equal(await input.inputValue(), request)
  const readsBeforeEdits = reads.length
  await language(page, 'English')
  assert.match(await alert.innerText(), /generated response hit its length limit.*text is still in the message box/i)
  const readsAfterLanguage = reads.length
  assert.equal(await button(page, 'Resume page only').count(), 0)
  await input.fill('')
  assert.match(await alert.innerText(), /restored from.*Previous submission/i)
  assert.equal(await button(page, 'Send').isDisabled(), true)
  await page.locator('.kw-failed-draft summary').click()
  await click(page, 'Add to draft')
  assert.equal(await input.inputValue(), request)
  assert.equal(await button(page, 'Send').isDisabled(), false)
  assert.equal(sent.length, 1)
  assert.ok(readsAfterLanguage >= readsBeforeEdits)
  assert.equal(reads.length, readsAfterLanguage)

  await click(page, 'Send')
  await alert.waitFor()
  assert.equal(sent.length, 2)
  assert.ok(sent.every((body) => body.text === request && body.resumeView === undefined))
})

test('feedback drafts and unpublished replies are private to the submitting actor, edits use the ordinary path', async (t) => {
  const p = project()
  working(p)
  ask(p)
  const { page, sent } = await open(t, [p], interrupt)
  await answer(page)
  await switchActor(page, 2)
  await page.locator('.k-questions h3').filter({ hasText: '积分何时入账' }).waitFor()
  assert.equal(await page.locator('.k-questions [aria-pressed=true],.k-page-notice,.k-error').count(), 0)
  await view(page, '开发者版')
  assert.doesNotMatch(await page.getByRole('region', { name: '需求理解' }).innerText(), /次日入账|每天 20 分/)
  await view(page, '用户版')
  await click(page, '当天入账')
  await switchActor(page, 1)
  await page.reload()
  await button(page, '只续画原型').waitFor()
  await page.locator('.k-questions textarea').fill('改成 25 分')
  await click(page, '提交修改')
  await button(page, '只续画原型').waitFor()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].intent, 'confirm-feedback')
  assert.equal(sent[1].answers[1].text, '改成 25 分')
  assert.equal(sent[1].resumeView, undefined)
  await switchActor(page, 2)
  assert.equal(await button(page, '当天入账').getAttribute('aria-pressed'), 'true')
})

test('fresh browser restores free text, Enter cannot resume and a successful click clears the failed input', async (t) => {
  const p = project()
  interrupt(p, { text: '记录每天的积分' })
  p.kernel.viewError = { code: 'VIEW_INTERRUPTED' }
  const { page, sent } = await open(t, [p], (p, body) => {
    working(p)
    const turn = p.turns[0]
    turn.requestId = p.kernel.current.request = body.requestId
    turn.text = body.text
    turn.result = { resumedView: true, viewFailures: [{ error: p.kernel.viewError }] }
    delete p.kernel.canResumeView
    delete p.kernel.resumeInput
    delete p.kernel.viewError
    return { json: { turn } }
  })
  await button(page, '只续画原型').waitFor()
  const input = page.locator('.composer textarea')
  assert.equal(await input.inputValue(), '记录每天的积分')
  await input.press('Enter')
  await page.reload()
  await button(page, '只续画原型').waitFor()
  assert.equal(sent.length, 0)
  await click(page, '只续画原型')
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').waitFor()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].resumeView, true)
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.locator('.k-page-notice').count(), 0)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').press('Enter')
  await page.getByTestId('project-understanding-view').getByRole('button', { name: '返回试用工作台' }).click()
  await view(page, '开发者版')
  await page.getByTestId('kernel-module-graph').waitFor()
  await disclose(page, '检查记录')
  await disclose(page, '调用与耗时记录')
  assert.equal(await page.locator('.ki-journey').count(), 0)
})

test('refresh during submission reads the failed result once and never replays the POST', async (t) => {
  const p = project()
  ask(p)
  const { promise, resolve } = Promise.withResolvers()
  const { page, sent } = await open(t, [p], async (p, body) => {
    p.pendingRequest = true
    const result = interrupt(p, body)
    await promise
    p.pendingRequest = false
    return result
  })
  t.after(resolve)
  await click(page, '当天入账')
  await click(page, '下一题')
  await click(page, '无上限')
  await click(page, '提交回答')
  await page.locator('.k-running').waitFor()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('aisep.studio.design.4'))
    .projects.some((p) => p.inFlight?.answers?.length === 2))
  assert.equal(sent.length, 1)
  await page.reload()
  resolve()
  await button(page, '只续画原型').waitFor()
  assert.equal(await button(page, '无上限').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.k-error').count(), 0)
  assert.match(await page.locator('.k-page-notice').innerText(), /2 次/)
  assert.equal(sent.length, 1)
})

test('a fresh browser recovers exact answers, rejects a changed hash, and never trusts the legacy flag alone', async (t) => {
  const p = project()
  ask(p)
  interrupt(p, { intent: 'confirm-intake', intakeRequestId: 'card', intakeHash: 'first', answers: [
    { questionId: 'q0', text: '次日入账' }, { questionId: 'q1', text: '每周最多 25 分' },
  ] })
  const { page } = await open(t, [p])
  await button(page, '只续画原型').waitFor()
  assert.equal(await page.locator('.k-questions textarea').inputValue(), '每周最多 25 分')
  await page.locator('.k-page-notice summary').click()
  assert.match(await page.locator('.k-page-notice details').innerText(), /次日入账/)
  await click(page, '上一题')
  assert.equal(await button(page, '次日入账').getAttribute('aria-pressed'), 'true')
  p.turns[0].result.intake.hash = 'new'
  for (const legacy of [false, true]) {
    if (legacy) delete p.kernel.resumeInput
    await page.reload()
    await button(page, '下一题').waitFor()
    assert.equal(await page.locator('.k-page-notice,.k-questions [aria-pressed=true]').count(), 0)
    assert.equal(await button(page, '只续画原型').count(), 0)
  }
})

test('a server-restored reference stays private and explicit removal survives refresh', async (t) => {
  const p = project()
  working(p)
  const reference = {
    actor: 'member-1', session: p.kernel.session, entity: 'item', id: 4, binding: 'saved',
    revision: 1, quote: '本次积分 16 分',
  }
  interrupt(p, { text: '修改这次积分', reference })
  const { page } = await open(t, [p])
  const input = page.locator('.composer textarea')
  await button(page, '只续画原型').waitFor()
  assert.equal(await input.inputValue(), '修改这次积分')
  assert.equal(await page.locator('.reference span').innerText(), reference.quote)
  await switchActor(page, 2)
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.locator('.reference,.k-page-notice').count(), 0)
  await view(page, '开发者版')
  assert.doesNotMatch(await page.locator('.kernel-inspector').innerText(), /修改这次积分|本次积分 16 分/)
  await view(page, '用户版')
  await switchActor(page, 1)
  await click(page, '取消引用')
  await page.reload()
  await button(page, '发送').waitFor()
  await page.locator('.k-page-notice').waitFor()
  assert.equal(await input.inputValue(), '修改这次积分')
  assert.equal(await page.locator('.reference,.k-resume').count(), 0)
  await input.fill('')
  await page.reload()
  await page.locator('.k-page-notice').waitFor()
  assert.equal(await input.inputValue(), '')
  assert.equal(await button(page, '发送').isDisabled(), true)
})
