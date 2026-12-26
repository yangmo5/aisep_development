import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'

const [phase, buildDir, outputParent, modules] = process.argv.slice(2)
assert.ok(['before', 'after'].includes(phase) && buildDir && outputParent,
  'Usage: node capture-expense.mjs before|after <built dist/client> <existing output directory> [studio-prototype directory with Playwright]')
const repo = resolve(import.meta.dirname, '../../../../..')
const studio = modules ? resolve(modules) : join(repo, 'code/studio-prototype')
const { chromium } = createRequire(join(studio, 'package.json'))('playwright')
const { digest } = await import('../../../../../code/kernel/runtime/storage.mjs')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const evidence = resolve(import.meta.dirname, '../..')
const pending = await json(join(evidence, 'inspector/before-answer/expense-A1Pmx7/report.json'))
const archive = await json(join(evidence, 'studio/expense/receipt.json'))
const answer = archive.requests.find((request) => request.kind === 'answer')
assert.ok(archive.caseId === 'expense' && archive.trialOnly && archive.projectId === pending.projectId)
assert.ok(answer?.simulatedAnswer, 'Expected the synthetic answer archive')
const generation = join(evidence, 'studio/expense/requests', answer.requestId, 'generation')
const archivedContract = await json(join(generation, 'contract.json'))
const archivedDesign = await json(join(generation, 'design.json'))
const hash = '1697c8055301ffa125a6286c5b6d0b3c5c359a84975eb76f3493291577e04fef'
assert.equal(digest(archivedContract), hash)
const assetRoot = resolve(buildDir)
const html = await readFile(join(assetRoot, 'index.html'), 'utf8')
const local = new Map([['/', { contentType: 'text/html; charset=utf-8', body: html }]])
const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:css|js))"/gu)].map((match) => match[1])
assert.equal(assets.length, 2, 'Expected a production Vite build')
const assetHashes = {}
const asset = async (pathname) => {
  const body = await readFile(join(assetRoot, pathname.slice(1)))
  assetHashes[pathname] = createHash('sha256').update(body).digest('hex')
  return {
    body,
    contentType: pathname.endsWith('.css') ? 'text/css' :
      pathname.endsWith('.woff2') ? 'font/woff2' : 'application/javascript',
  }
}
for (const pathname of assets) {
  const file = await asset(pathname)
  local.set(pathname, file)
  if (pathname.endsWith('.css')) {
    for (const match of file.body.toString().matchAll(/\/assets\/[\w.-]+\.woff2/gu)) {
      if (!local.has(match[0])) local.set(match[0], await asset(match[0]))
    }
  }
}
assetHashes['/'] = createHash('sha256').update(html).digest('hex')

const origin = 'http://127.0.0.1:4385'
const base = '/api/projects/' + pending.projectId + '/requirement-space/'
const actor = 'colleague-1'
const output = await mkdtemp(join(resolve(outputParent), phase + '-'))
const report = {
  startedAt: new Date().toISOString(), phase, origin, project: pending.projectId,
  card: pending.cardId, cardHash: pending.hash, answer: answer.requestId,
  syntheticAnswer: true, workingVersion: 1, contractHash: hash,
  forwarded: {}, denied: {}, pageErrors: 0, assetHashes, checks: [], images: [],
}
console.log(output)
const count = (group, key) => { group[key] = (group[key] ?? 0) + 1 }
const options = { maxRedirects: 0, maxRetries: 0, timeout: 10000 }
async function snapshot(context, wait = false) {
  const read = async (endpoint, kind = endpoint) => {
    const response = await context.request.get(origin + base + endpoint, options)
    try {
      count(report.forwarded, 'GET ' + kind + ' ' + response.status())
      assert.ok(response.ok(), 'Read failed for ' + kind)
      return await response.json()
    } finally {
      await response.dispose()
    }
  }
  const deadline = Date.now() + 120000
  for (;;) {
    const [workbench, conversation] = await Promise.all([read('workbench'), read('conversation')])
    const { kernel } = workbench
    const original = conversation.turns.find((turn) => turn.requestId === pending.cardId)
    const card = original?.result?.intake
    const submitted = conversation.turns.find((turn) => turn.requestId === answer.requestId)
    if (submitted?.status === 'prototype' && kernel?.current) {
      assert.ok(card?.requestId === pending.cardId && card.hash === pending.hash &&
        card.questions.length === 3 && card.confirmedByRequestId === answer.requestId &&
        submitted.intakeRequestId === pending.cardId && submitted.answers.length === 3 &&
        card.questions.every((q) => submitted.answers.filter((a) => a.questionId === q.id && a.text.trim()).length === 1),
      'The answer turn did not confirm this exact card')
      const { current, working, session, actors, preview } = kernel
      assert.ok(current.number === 1 && current.request === answer.requestId &&
        !preview && working.revision === 1 && working.hash === hash && digest(current.contract) === hash &&
        typeof session === 'string' && session.length > 0 && actors?.[0]?.id === actor &&
        actors[0].roles.length === 1 && actors[0].roles[0] === 'colleague',
      'The working version, contract, or default identity is outside this replay')
      const { commands, queries } = current.contract
      const list = queries.find(({ id }) => id === 'myClaims')
      assert.ok([...commands, ...queries].every(({ impl }) => !impl) &&
        list.roles.length === 1 && list.roles[0] === 'colleague' && !(list.input?.length),
      'The capabilities or query could execute outside the audited contract')
      return { workbench, conversation, session, submitted }
    }
    assert.ok(wait && Date.now() < deadline && !submitted &&
      !kernel?.canResumeView && (await read('conversation?progress=' + answer.requestId, 'progress')).running,
    'The answered V1 is unavailable or stopped generating')
    await delay(5000)
  }
}

function readMethod(request, session) {
  const body = request.postDataJSON()
  const keys = Object.keys(body ?? {}).sort().join(',')
  if (body?.session !== session || body.actor !== actor ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/u.test(body.requestId)) return
  if (keys === 'actor,method,requestId,session' && body.method === 'caps') return 'caps'
  if (keys === 'actor,id,input,method,requestId,session' && body.method === 'query' &&
      body.id === 'myClaims' && body.input && !Array.isArray(body.input) &&
      typeof body.input === 'object' && !Object.keys(body.input).length) return 'query myClaims'
}

async function restrict(context, data) {
  await context.routeWebSocket('**/*', (socket) => {
    count(report.denied, 'websocket')
    socket.close()
  })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    let type
    if (url.origin === origin && method === 'GET') {
      if (!url.search) {
        if (local.has(url.pathname)) return route.fulfill(local.get(url.pathname))
        if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
        // Supply only the archived synthetic project metadata to the sidebar.
        if (url.pathname === '/api/projects') return route.fulfill({ json: { projects: [
          { id: pending.projectId, trialBackend: 'kernel', title: '报销本' },
        ] } })
        if (url.pathname === base + 'workbench') return route.fulfill({ json: data.workbench })
        if (url.pathname === base + 'conversation') return route.fulfill({ json: data.conversation })
      }
      if (url.pathname === base + 'kernel-frame' &&
          url.search === '?session=' + encodeURIComponent(data.session)) type = 'GET frame'
    }
    if (url.origin === origin && method === 'POST' && url.pathname === base + 'kernel' && !url.search) {
      const read = readMethod(request, data.session)
      if (read) type = 'POST ' + read
    }
    if (!type) {
      count(report.denied, url.origin === origin ? method + ' outside approved paths or payload' : 'outside 4385')
      return route.abort('blockedbyclient')
    }
    const response = await route.fetch(options)
    count(report.forwarded, type + ' ' + response.status())
    if (!response.ok()) return route.abort('blockedbyclient')
    if (type === 'POST query myClaims') {
      const json = await response.json()
      assert.ok(json.status === 'ok' && Array.isArray(json.rows), 'The real list query did not succeed')
    }
    return route.fulfill({ response })
  })
}

const buttons = (root, name) => root.getByRole('button', { name, exact: true })
const hasFocus = (item) => item.evaluate((el) => el === document.activeElement)
const center = (item) => item.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
const frameSelector = 'iframe[data-kernel-frame]'
const textMatches = (value, text) => value.includes(text)
async function tabTo(page, item) {
  for (let key = 0; key < 64; key++) {
    if (await hasFocus(item)) return key
    await page.keyboard.press('Tab')
  }
  assert.fail('Tab did not reach the expected control')
}
async function picture(page, slice, name) {
  await page.mouse.move(4, 4)
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)))
    return [...document.querySelectorAll('html,.k-thread,.k-toolbar,.kernel-inspector,.ki-choice-status,.kernel-design')]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className || el.tagName)
  })
  assert.deepEqual(overflow, [], 'Horizontal clipping at ' + slice.size + ' ' + slice.locale)
  const filename = slice.size + '-' + slice.locale + '-' + name + '.png'
  const mask = [page.frameLocator(frameSelector).locator('[data-aisep-entity][data-aisep-id]')]
  await page.screenshot({ path: join(output, filename), animations: 'disabled', mask, maskColor: '#dde4ef' })
  report.images.push(filename)
}

async function trial(page, session) {
  const frame = page.locator(frameSelector)
  assert.equal(await frame.getAttribute('data-kernel-frame'), session)
  assert.equal(await page.locator('[data-testid="kernel-actor"]').inputValue(), actor)
  const app = page.frameLocator(frameSelector)
  await app.locator('#colleagueSec #reason').waitFor()
  await app.locator('#myList > li').first().waitFor()
  assert.equal(await app.locator('#managerSec').isVisible(), false)
  return { sameSession: true, defaultIdentity: true, recordContentsMasked: true }
}

async function check(page, width, height, locale, data) {
  const en = locale === 'en', choose = (zh, english) => en ? english : zh
  const slice = { size: width + 'x' + height, locale }
  report.checks.push(slice)
  const language = page.locator('.sidebar button.language')
  if ((await language.innerText()).trim() !== choose('简体中文', 'English')) {
    await language.focus()
    await page.keyboard.press('Enter')
    const option = buttons(page.locator('.sidebar .side-bottom .dropdown'), choose('简体中文', 'English'))
    await option.focus()
    await page.keyboard.press('Enter')
  }
  await page.locator('html[lang="' + choose('zh-CN', 'en') + '"]').waitFor()
  const perspective = page.locator('.sidebar .k-perspective')
  await buttons(perspective, choose('用户版', 'User')).click()
  await page.locator('.k-rev').filter({ hasText: 'V1' }).waitFor()
  slice.trialBefore = await trial(page, data.session)
  const summary = page.locator('[data-kernel-current] .kernel-design')
  await center(summary)
  const visible = await summary.innerText()
  slice.originalWording = visible.includes(archivedDesign.goal)
  slice.tasksPresent = archivedDesign.tasks.filter(({ task }) => textMatches(visible, task)).length
  slice.stepsPresent = archivedDesign.flow.filter(({ step }) => textMatches(visible, step)).length
  const complete = phase === 'after' || !en
  assert.equal(slice.originalWording, complete)
  assert.equal(slice.tasksPresent, complete ? archivedDesign.tasks.length : 0)
  assert.equal(slice.stepsPresent, complete ? archivedDesign.flow.length : 0)
  await picture(page, slice, 'flow')

  await buttons(perspective, choose('开发者版', 'Developer')).click()
  const panel = page.locator('.kernel-inspector')
  const rounds = panel.getByRole('combobox')
  const card = (n) => panel.locator('[data-ki-question="' + n + '"]')
  const disclosure = panel.locator('details.ki-evidence:has(li[data-ki-choice])')
  await disclosure.locator('summary').click()
  slice.choiceBadges = await disclosure.locator('li[data-ki-choice="asked"] small').allInnerTexts()
  assert.deepEqual(slice.choiceBadges, Array(3).fill(phase === 'after'
    ? choose('已回答', 'Answered') : choose('已提问', 'Asked')))
  assert.ok(data.submitted.answers.every(({ text }) => text.trim()))
  for (let n = 1; n <= 3; n++) {
    const stored = data.conversation.turns.find((turn) => turn.requestId === pending.cardId).result.intake.questions[n - 1]
    const actual = data.submitted.answers.find((reply) => reply.questionId === stored.id)
    assert.ok((await card(n).locator('.ki-response').innerText()).includes(actual.text), 'Wrong answer text on Q' + n)
  }
  await center(disclosure)
  await picture(page, slice, 'choices')

  const filter = (n) => card(n).locator('button.ki-trace')
  slice.relatedRules = []
  for (let n = 1; n <= 3; n++) {
    await filter(n).click()
    slice.relatedRules.push(await panel.locator('[data-ki-stage="rules"] .ki-effect').count())
  }
  assert.deepEqual(slice.relatedRules, [2, 2, 3])
  if (width === 1440 && !en) await picture(page, slice, 'q3-rules')
  const citation = panel.locator('.ki-sources button').filter({ hasText: /^Q3$/u }).first()
  slice.tabsToCitation = await tabTo(page, citation)
  await page.keyboard.press('Enter')
  slice.citationFocusedCard = await hasFocus(card(3))
  slice.citationKeptFilter = await filter(3).getAttribute('aria-pressed') === 'true'
  assert.equal(slice.citationFocusedCard, phase === 'after')
  assert.equal(slice.citationKeptFilter, phase === 'after')
  if (phase === 'after') {
    if (width === 1440 && !en || width === 1280 && en) await picture(page, slice, 'q3-focus')
    await page.keyboard.press('Tab')
    assert.ok(await hasFocus(filter(3)), 'Tab did not continue from the cited card')
  } else {
    await filter(3).click()
  }
  const clear = buttons(panel, choose('显示全部', 'Show all'))
  slice.tabsToClear = await tabTo(page, clear)
  await page.keyboard.press('Enter')
  slice.clearFocusedFilter = await hasFocus(filter(3))
  assert.equal(slice.clearFocusedFilter, phase === 'after')
  assert.equal(await filter(3).getAttribute('aria-pressed'), 'false')

  await rounds.focus()
  const open = buttons(panel, choose('原型 · 打开试用', 'Prototype · Open'))
  slice.tabsToOpen = await tabTo(page, open)
  await page.keyboard.press('Enter')
  const trialTab = buttons(page.locator('.k-tabs'), choose('试用原型', 'Prototype'))
  slice.openFocusedTrialTab = await hasFocus(trialTab)
  assert.equal(slice.openFocusedTrialTab, phase === 'after')
  assert.equal(await trialTab.getAttribute('aria-pressed'), 'true')
  slice.trialAfter = await trial(page, data.session)
  if (phase === 'after') {
    if (width === 1440 && !en || width === 1280 && en) await picture(page, slice, 'trial-focus')
    await page.keyboard.press('Tab')
    assert.ok(await hasFocus(buttons(page.locator('.k-tabs'), choose('内核', 'Kernel'))))
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--host-resolver-rules=MAP * ~NOTFOUND',
] })
report.chrome = browser.version()
try {
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, locale: 'zh-CN', serviceWorkers: 'block',
      acceptDownloads: false,
    })
    try {
      const data = await snapshot(context, true)
      await restrict(context, data)
      const page = await context.newPage()
      page.setDefaultTimeout(7000)
      page.on('pageerror', () => { report.pageErrors++ })
      await page.goto(origin)
      await page.locator('[data-kernel-current]').waitFor()
      for (const locale of ['zh', 'en']) await check(page, width, height, locale, data)
      const end = await snapshot(context)
      assert.equal(end.session, data.session, 'The server session changed during capture')
    } finally {
      await context.close()
    }
  }
  assert.deepEqual(report.denied, {})
  assert.equal(report.pageErrors, 0)
  assert.ok(report.forwarded['POST caps 200'] >= 4 && report.forwarded['POST query myClaims 200'] >= 4)
  report.passed = true
} finally {
  report.finishedAt = new Date().toISOString()
  await browser.close()
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
}
