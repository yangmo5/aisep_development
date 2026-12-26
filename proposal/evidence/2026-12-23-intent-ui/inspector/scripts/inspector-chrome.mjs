// Run from the repo root with `node tmp/intent-ui/inspector-chrome.mjs` (offline).
// Use --studio-4385 only after the isolated Studio has explicitly been authorized.
// The live branch never starts Studio, fabricates data, or falls back to another port.
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const live = args.length === 1
if (args.length && (!live || !['--advice-pending','--studio-4385','--advice'].includes(args[0]))) throw Error('Unknown capture mode')
const receipt = async (name) => JSON.parse(await readFile(new URL(
  `../../proposal/evidence/2026-12-23-intent-ui/studio/${name}/receipt.json`, import.meta.url), 'utf8'))
const batch = live ? await Promise.all((args[0] === '--studio-4385' ? ['advice','frame','points'] : ['advice']).map(receipt)) : []
const advice = args[0] === '--advice-pending' ? batch[0] : null
const ready = new Map(batch.filter((r) => r.trialOnly === true && (r === advice || r.status === 'prototype')).map((r) => [r.projectId, r.caseId]))
if (live && !ready.size) throw Error('No eligible Studio projects')
const origin = live ? 'http://127.0.0.1:4385' : 'https://inspector.invalid'
const studio = fileURLToPath(new URL('../../code/studio-prototype/', import.meta.url))
const { chromium } = createRequire(join(studio, 'package.json'))('playwright')
const mock = live ? null : await (await import('./inspector-fixtures.mjs')).fixtures(studio)
const mode = live ? 'studio-4385' : 'offline'
const output = await mkdtemp(join(import.meta.dirname, `inspector-${mode}-`))
const report = { mode, status: 'running', screens: [], runs: [], blocked: 0, pageErrors: 0, reads: {} }
let step = 'Open isolated Chrome'
function check(ok, message) {
  if (!ok) throw Error(message)
}
const projectPath = /^\/api\/projects\/(p_\d{8}_[a-f0-9]{6})\/requirement-space\/(workbench|conversation|kernel-frame|kernel)$/u
const assets = /^\/(?:$|favicon\.ico$|@vite\/(?:client|env)$|@react-refresh$|(?:src|assets|node_modules|@fs|@id)\/)/u
async function restrict(context) {
  // Do not connect Vite hot reload or other sockets during evidence capture.
  await context.routeWebSocket('**/*', () => {})
  await context.route('**/*', async (route) => {
    const request = route.request()
    const { origin: source, pathname: path } = new URL(request.url())
    const [, id, action] = path.match(projectPath) ?? []
    const get = request.method() === 'GET'
    let method
    if (request.method() === 'POST' && action === 'kernel') {
      try { method = request.postDataJSON()?.method } catch { /* denied below */ }
    }
    const allowed = get
      ? path === '/api/projects' || assets.test(path) || ['workbench', 'conversation', 'kernel-frame'].includes(action)
      : method === 'query' || method === 'caps'
    if (source !== origin || !allowed || (live && id && !ready.has(id)) || (advice && (!get || action === 'kernel-frame'))) {
      if (live) console.error('Blocked', request.method(), source === origin && !id ? path : 'outside scope')
      report.blocked++
      return route.abort('blockedbyclient')
    }
    const key = method || action || (path === '/api/projects' ? 'projects' : 'asset')
    report.reads[key] = (report.reads[key] ?? 0) + 1
    if (!live) return route.fulfill(mock(path, id, action, method))
    // Never follow redirects to a different origin, port or unreviewed action.
    const response = await route.fetch({ maxRedirects: 0, timeout: 30000 })
    if (response.status() >= 300 && response.status() < 400) {
      report.blocked++
      return route.abort('blockedbyclient')
    }
    await route.fulfill({ response })
  })
}
const projects = '.sidebar nav.projects > button:not(:has(.k-example))'
const panel = '.kernel-inspector'
const rounds = '.ki-journey .ki-round select'
const language = '.sidebar button.language'
const perspective = '.sidebar .k-perspective'
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}
async function capture(page, name) {
  await page.mouse.move(1, 1)
  await settle(page)
  const overflow = await page.evaluate(() => {
    // The panel owns a resize handle that intentionally extends 4px into the stage.
    const nodes = document.querySelectorAll('html, .shell, .k-thread, .k-stage, .kernel-inspector, .ki-journey, .ki-evidence[open]')
    return [...nodes].filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.className || el.tagName} +${el.scrollWidth - el.clientWidth}`)
  })
  if (!live && overflow.length) await page.screenshot({ path: join(output, 'overflow.png') })
  check(!overflow.length, `Horizontal overflow in Studio (${overflow.join(', ')})`)
  check(!report.blocked && !report.pageErrors, 'Unexpected request or page error')
  const file = `${name}.png`
  await page.screenshot({ path: join(output, file), animations: 'disabled', caret: 'hide' })
  report.screens.push(file)
}
async function loadProject(page, action, expected = null) {
  const read = (key) => page.waitForResponse((res) => {
    const path = new URL(res.url()).pathname
    return res.ok() && res.request().method() === 'GET' &&
      (key === 'projects' ? path === '/api/projects' : path.match(projectPath)?.[2] === key)
  })
  const [workbench, conversation, list] = await Promise.all([
    read('workbench'), read('conversation'), expected ? null : read('projects'), action(),
  ])
  const id = new URL(workbench.url()).pathname.match(projectPath)[1]
  check(new URL(conversation.url()).pathname.match(projectPath)[1] === id, 'Mismatched project responses')
  if (expected) check(id === expected, 'Studio opened a different project')
  const { kernel } = await workbench.json()
  const { turns } = await conversation.json()
  const ids = list && (await list.json()).projects.filter((p) => p.trialBackend === 'kernel').map((p) => p.id)
  await page.waitForFunction(({ session, current, count }) => {
    const summary = document.querySelector('[data-kernel-current]')
    return document.querySelectorAll('.k-turns > .turn').length === count &&
      (current ? summary?.dataset.kernelCurrent === session : !summary && !document.querySelector('.k-running'))
  }, { session: kernel.session, current: !!kernel.current, count: turns.length })
  await settle(page)
  check(!await page.locator('.k-error').count(), 'Project error')
  return { ids, id, kernel, turns }
}
async function setLanguage(page, lang) {
  const label = lang === 'zh' ? '简体中文' : 'English'
  const menu = page.locator(language)
  if ((await menu.innerText()).trim() !== label) {
    await menu.click()
    // Exact match deliberately excludes the separate paid translation button.
    await page.locator('.sidebar .side-bottom .dropdown').getByRole('button', { name: label, exact: true }).click()
  }
  await page.locator(`html[lang="${lang === 'zh' ? 'zh-CN' : 'en'}"]`).waitFor()
  await settle(page)
}
async function view(page, dev, lang, model) {
  const zh = lang === 'zh'
  const name = dev ? (zh ? '开发者版' : 'Developer') : (zh ? '用户版' : 'User')
  const button = page.locator(perspective).getByRole('button', { name, exact: true })
  if (await button.getAttribute('aria-pressed') !== 'true') await button.click()
  check(await button.getAttribute('aria-pressed') === 'true', 'Wrong perspective')
  if (dev) {
    const kernelTab = page.locator('.k-tabs').getByRole('button', { name: zh ? '内核' : 'Kernel', exact: true })
    if (await kernelTab.getAttribute('aria-pressed') !== 'true') await kernelTab.click()
    await page.locator(panel).waitFor()
    check(!await page.locator('.k-trial').isVisible(), 'Developer panel did not replace trial')
  } else {
    await page.locator('.k-trial').waitFor()
    check(!await page.locator(panel).count(), 'Inspector leaked into User view')
    if (model.kernel.current) {
      const iframe = page.locator('.k-frame-host[aria-busy="false"] iframe[data-kernel-frame]')
      await iframe.waitFor()
      check(await iframe.getAttribute('data-kernel-frame') === model.kernel.session, 'Wrong trial version')
      const body = iframe.contentFrame().locator('body')
      await body.waitFor({ state: 'visible' })
      await body.evaluate(async () => { await document.fonts.ready })
      check(!await page.locator('.k-frame-fallback').count(), 'Prototype did not load')
    } else await page.locator('.blank-stage').waitFor()
  }
  if (model.kernel.current) {
    const card = page.locator(`[data-kernel-current][lang="${lang}"]`)
    check(await card.getAttribute('data-kernel-current') === model.kernel.session, 'Project summary changed')
    if (!model.kernel.preview) check(await page.locator('.k-rev').innerText() === `V${model.kernel.current.number}`, 'Wrong current version')
  }
  await settle(page)
}
async function disclose(details, open) {
  if (await details.evaluate((element) => element.open) === open) return
  const summary = details.locator(':scope > summary')
  await summary.focus()
  await summary.press('Enter')
  check(await details.evaluate((element) => element.open) === open, 'Keyboard disclosure failed')
}
async function followQuestions(page, choices, lang) {
  const links = choices.locator('button.ki-qid')
  const visited = []
  for (let i = 0; i < await links.count(); i++) {
    await choices.locator(':scope > summary').focus()
    for (let j = 0; j <= i; j++) await page.keyboard.press('Tab')
    const link = links.nth(i)
    check(await link.evaluate((el) => el === document.activeElement), 'Tab missed a question link')
    const n = Number((await link.innerText()).slice(1))
    check(await link.getAttribute('aria-label') === (lang === 'zh' ? `定位第 ${n} 题` : `Go to question ${n}`), 'Question number or language mismatch')
    await page.keyboard.press('Enter')
    await settle(page)
    const focused = await page.evaluate((number) => {
      const node = document.activeElement
      const area = document.querySelector('.kernel-inspector').getBoundingClientRect()
      const box = node.getBoundingClientRect()
      return node.dataset.kiQuestion === String(number) && getComputedStyle(node).outlineStyle !== 'none' &&
        box.top >= area.top - 1 && box.top < area.bottom && box.left >= area.left && box.right <= area.right
    }, n)
    check(focused, 'Question link did not visibly focus its exact card')
    visited.push(n)
  }
  return visited
}
// Use the captured conversation response as the oracle when an origin and its
// submission can be identified uniquely. Never guess historical linkage by date.
function sources(model, text) {
  const owners = model.turns.filter((turn) => text && turn.text === text)
  if (owners.length !== 1) return null
  const owner = owners[0]
  const card = owner.result?.intake ?? owner.result?.clarification
  const replies = card ? model.turns.filter((turn) => turn.answers?.length &&
    (turn.intakeRequestId === owner.requestId || turn.feedbackRequestId === owner.requestId ||
      card.confirmedByRequestId === turn.requestId)) : []
  if (replies.length > 1) return null
  const results = [owner, ...replies].map((turn) => turn.result)
  return {
    choices: results.flatMap((result) => result?.understanding?.choices ?? []),
    questions: card?.questions ?? [],
    reviews: results.map((result) => result?.visualReview).filter(Boolean),
  }
}
async function inspectRound(page, name, model, lang, index) {
  const zh = lang === 'zh'
  const select = page.locator(rounds)
  await select.selectOption({ index })
  await settle(page)
  check(await select.evaluate((el) => el.selectedIndex) === index, 'Wrong request round')
  check(await select.getAttribute('aria-label') === (zh ? '查看需求轮次' : 'Inspect request round'), 'Wrong round label')
  const journey = page.locator('.ki-journey')
  const summary = journey.locator('.ki-evidence:has(.ki-quote)')
  const [request] = await journey.locator('.ki-quote').allTextContents()
  const source = sources(model, request)
  const choices = journey.locator('.ki-evidence:has([data-ki-choice])')
  const measurements = journey.locator('[data-ki-stage="checks"] .ki-evidence')
  const result = { ordinal: index + 1, paired: !!source, questions: [], quotes: 0, measurements: false }
  const title = await select.locator('option:checked').textContent()
  result.history = title.includes(zh ? '历史版' : 'History')
  if (result.history) {
    const label = await journey.locator('.ki-pipeline button:last-child').getAttribute('aria-label')
    check(!/打开试用| · Open$/u.test(label), 'History opens a different trial')
    check((await page.locator('.ki-title').innerText()).includes(zh ? '历史只读' : 'History · read only'), 'Missing read-only label')
    const version = Number(title.match(/V(\d+)/u)?.[1])
    const spec = model.kernel.history?.find((item) => item.number === version)
    check(!!spec, 'History does not belong to this project')
    const linked = model.turns.find((turn) => turn.requestId === spec.request)
    const cardId = linked?.intakeRequestId ?? linked?.feedbackRequestId
    const owner = cardId ? model.turns.find((turn) => turn.requestId === cardId) : linked
    if (owner?.text) check(request === owner.text, 'History shows another request')
  }
  const marker = /(?:^|\n)\s*(?:[-*+]\s+)?[?？@＠]\s+\S/u
  check(!await journey.locator('.ki-design details[open]').count(), 'Raw draft open by default')
  if (await choices.count()) await choices.locator(':scope > summary').click()
  if (source) {
    const quoted = source.choices.filter((item) => item.disposition === 'given' && item.quote)
    const rows = await journey.locator('[data-ki-choice="given"]').evaluateAll((elements) => elements.map((element) => ({
      text: element.querySelector('b').textContent, quote: element.querySelector('blockquote')?.textContent,
    })))
    check(quoted.every((choice) => rows.some((row) => row.text === choice.text && row.quote === choice.quote)), 'Given quote is missing or shortened')
    check(rows.every((row) => !row.quote || quoted.some((choice) => choice.text === row.text && choice.quote === row.quote)), 'Unrelated quote shown')
    check(!await journey.locator('[data-ki-choice]:not([data-ki-choice="given"]) blockquote').count(), 'Unverified quotation')
    result.quotes = rows.filter((row) => row.quote).length
  }
  await page.locator('.ki-title').scrollIntoViewIfNeeded()
  await capture(page, `${name}-developer`)
  if (await choices.count()) result.questions = await followQuestions(page, choices, lang)
  if (source) {
    for (const choice of source.choices) {
      const number = choice.question
      if (choice.disposition !== 'asked' || !source.questions[number - 1]) continue
      check(result.questions.includes(number), 'Missing asked link')
      const question = await journey.locator(`[data-ki-question="${number}"] .ki-qhead b`).textContent()
      check(question === source.questions[number - 1].text, 'Question came from a different round')
    }
  }
  if (result.questions.length) await capture(page, `${name}-keyboard`)
  if (await choices.count()) await disclose(choices, false)
  for (const evidence of await journey.locator('[data-ki-stage="request"] .ki-evidence').all()) {
    if (await evidence.locator('[data-ki-choice]').count()) continue
    await disclose(evidence, true)
    check(!marker.test(await evidence.innerText()), 'Draft marker outside raw draft')
    const label = await evidence.locator(':scope > summary strong').innerText()
    const key = new Map([
      [zh ? '原话与理解依据' : 'Request and evidence', 'request'],
      [zh ? '检索实践' : 'Retrieved practices', 'practices'],
      [zh ? '设计建议' : 'Design suggestions', 'design'],
    ]).get(label)
    check(key, 'Unexpected disclosure label')
    if (source?.choices.length) {
      await evidence.evaluate((element) => {
        const panel = element.closest('.kernel-inspector')
        panel.scrollTop = 0
        if (element.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom - 8) {
          element.scrollIntoView({ block: 'start' })
          panel.scrollTop -= 18
        }
      })
      await capture(page, `${name}-${key}`)
    }
    const review = evidence.locator('.ki-design details').filter({ hasText: zh ? '产品设计复核' : 'Design review' })
    if (await review.count() === 1) {
      await disclose(review, true)
      check(!marker.test(await review.innerText()), 'Draft marker in retained suggestions')
      await disclose(review, false)
    }
    await disclose(evidence, false)
  }
  if (source?.choices.length) check(await summary.count() === 1, 'Original request missing')
  if (await measurements.count()) {
    await measurements.locator(':scope > summary').click()
    const body = await measurements.innerText()
    check(zh ? /桌面尺寸实测|桌面布局测量/u.test(body) : body.includes('Layout measurements'), 'Wrong layout language')
    if (source) {
      const sizes = source.reviews.flatMap((review) => review.sizes ?? [])
      const limits = source.reviews.flatMap((review) => review.limitations ?? [])
      check(sizes.length || limits.length, 'Measurements from another request')
      for (const size of sizes) check(body.includes(`${size.width} × ${size.height} px`), 'Missing measured size')
      if (limits.length) {
        check(body.includes(zh ? '测量范围与限制' : 'Scope and limitations'), 'Measurement limits omitted')
        if (zh) check(limits.every((limit) => body.includes(limit)), 'A limitation was lost')
      }
      if (!sizes.length) check(body.includes(zh ? '无尺寸结果' : 'No size results'), 'Missing sizes misrepresented')
    }
    await measurements.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await capture(page, `${name}-measurements`)
    await disclose(measurements, false)
    result.measurements = true
  } else if (source) {
    check(!source.reviews.some((review) => review.sizes?.length || review.limitations?.length), 'Measurement disclosure missing')
  }
  return result
}
const identity = (page) => page.locator('[data-testid="kernel-actor"]').evaluateAll((els) => els[0]?.value)
async function restoredView(page, button, model, dev, lang) {
  const actor = await identity(page)
  const selector = dev ? '.ki-journey .ki-path' : '.k-turns > .turn .reply'
  const before = await page.locator(selector).allTextContents()
  const restored = await loadProject(page, () => page.reload({ waitUntil: 'domcontentloaded' }), model.id)
  check(restored.kernel.current?.number === model.kernel.current?.number, 'Working version changed on reload')
  check(await button.getAttribute('aria-current') === 'page', 'Project not restored')
  check(await page.locator('html').getAttribute('lang') === (lang === 'zh' ? 'zh-CN' : 'en'), 'Language not restored')
  check(await page.locator(`${perspective} button`).nth(dev ? 1 : 0).getAttribute('aria-pressed') === 'true', 'Perspective not restored')
  await view(page, dev, lang, restored)
  check(JSON.stringify(await page.locator(selector).allTextContents()) === JSON.stringify(before), 'Current round differs after reload')
  check(await identity(page) === actor, 'Trial identity not restored')
  return restored
}
async function navigation(id) {
  const { initial } = await import('../../code/studio-prototype/src/model.mjs')
  const state = { ...initial(), kernelWorkspace: true, current: id }
  return { cookies: [], origins: [{ origin, localStorage: [{ name: 'aisep.studio.design.4', value: JSON.stringify(state) }] }] }
}
async function run(browser, width, height) {
  const tag = `${width}x${height}`
  step = `${tag} setup`
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1,
    locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: false, offline: !live,
    storageState: live ? await navigation([...ready.keys()][0]) : undefined })
  await restrict(context)
  const page = await context.newPage()
  page.setDefaultTimeout(live ? 12000 : 7000)
  page.on('pageerror', (error) => {
    report.pageErrors++
    if (!live) console.error(error.message)
  })
  const run = { width, height, projects: [], restored: { user: 0, developer: 0 } }
  report.runs.push(run)
  try {
    step = `${tag} open`
    let model = await loadProject(page, () => page.goto(origin + '/', { waitUntil: 'domcontentloaded' }))
    const all = model.ids
    const ids = live ? [...ready.keys()].filter((id) => all.includes(id)) : all
    check(ids.length && model.id === ids[0], 'No active Kernel project or wrong initial project')
    check(await page.locator(projects).count() === all.length, 'Sample or missing project in navigation')
    for (let i = 0; i < ids.length; i++) {
      const button = page.locator(projects).nth(all.indexOf(ids[i]))
      step = `${tag} project ${i + 1}`
      if (i) model = await loadProject(page, () => button.click(), ids[i])
      check(await button.getAttribute('aria-current') === 'page', 'Project selection mismatch')
      const project = { position: i + 1, version: model.kernel.current?.number ?? null, locales: {} }
      run.projects.push(project)
      for (const lang of ['zh', 'en']) {
        const name = `${tag}-${ready.get(ids[i]) ?? `p${i + 1}`}-${lang}`
        step = `${name} user`
        await setLanguage(page, lang)
        await view(page, false, lang, model)
        const actor = await identity(page)
        await capture(page, `${name}-user`)
        step = `${name} reload user`
        model = await restoredView(page, button, model, false, lang)
        run.restored.user++
        step = `${name} developer`
        await view(page, true, lang, model)
        const count = await page.locator(`${rounds} option`).count()
        const records = project.locales[lang] = []
        // Always finish on the newest round, keeping history read-only.
        for (let r = 0; r < count; r++) {
          step = `${name} round ${r + 1}`
          records.push(await inspectRound(page, `${name}-r${r + 1}`, model, lang, r))
        }
        if (!count) await capture(page, `${name}-developer-empty`)
        check(await identity(page) === actor, 'Trial identity changed')
        check(!await page.locator('[data-kernel-history][open]').count(), 'Read-only history opened in chat')
        step = `${name} reload developer`
        model = await restoredView(page, button, model, true, lang)
        run.restored.developer++
        await view(page, false, lang, model)
      }
    }
    if (ids.length > 1) {
      step = `${tag} return to first project`
      const first = await loadProject(page, () => page.locator(projects).nth(all.indexOf(ids[0])).click(), ids[0])
      await view(page, true, 'en', first)
      check(first.kernel.current?.number === run.projects[0].version, 'Changed project after returning')
    }
    const records = run.projects.flatMap((p) => Object.values(p.locales).flat())
    run.coverage = { multipleProjects: ids.length > 1, workingVersion: run.projects.some((p) => p.version),
      question: records.some((r) => r.questions.length), givenQuote: records.some((r) => r.quotes),
      measurements: records.some((r) => r.measurements), history: records.some((r) => r.history) }
    if (!live) check(Object.values(run.coverage).every(Boolean), 'Incomplete fixture coverage')
  } finally { await context.close() }
}
async function pendingAdvice(browser) {
  step = 'Open pending advice'
  check(advice.status === 'clarification' && advice.card.questions.length === 2, 'Wrong receipt')

  const context = await browser.newContext({ viewport: {width: 1440, height: 900}, locale: 'zh-CN',
    deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false,
    storageState: await navigation(advice.projectId) })
  await restrict(context)
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', () => report.pageErrors++)
  try {
    const model = await loadProject(page, () => page.goto(origin + '/', { waitUntil: 'domcontentloaded' }), advice.projectId)
    const turn = model.turns.at(-1)
    const card = turn.result?.intake ?? turn.result?.clarification
    check(turn.status === 'clarification' && card && !card.confirmedByRequestId && card.requestId === advice.card.requestId &&
      card.questions.length === 2 && card.questions.every((q,i) => q.text === advice.card.questions[i].text), 'Pending card no longer matches receipt')
    const q = page.locator('.k-questions')
    await q.waitFor()
    check(await q.locator('h3').textContent() === card.questions[0].text && !await q.locator('[aria-pressed="true"]').count(), 'Wrong or filled question')
    for (const [width,height] of [[1440,900],[1280,800]]) {
      await page.setViewportSize({width,height})
      const run = { width, height, locales: {} }
      report.runs.push(run)
      for (const lang of ['zh','en']) {
        const name = `${width}x${height}-advice-pending-${lang}`
        step = `${name} user`
        await setLanguage(page, lang)
        await view(page, false, lang, model)
        await capture(page, `${name}-user`)
        step = `${name} developer`
        await view(page, true, lang, model)
        await capture(page, `${name}-overview`)
        console.log(output, name, 'user + overview saved')
        step = `${name} questions`
        const result = run.locales[lang] = await inspectRound(page, name, model, lang, 0)
        check(result.questions.includes(1) && result.questions.includes(2), 'Question navigation incomplete')
        check(await q.isVisible() && !await q.locator('[aria-pressed="true"]').count(), 'Question state changed')
      }
    }
  } finally { await context.close() }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
  '--disable-background-networking', '--disable-sync', '--disable-component-update',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
] })
try {
  report.chrome = browser.version()
  if (advice) await pendingAdvice(browser)
  else for (const [width, height] of [[1440, 900], [1280, 800]]) await run(browser, width, height)
  check(!report.blocked && !report.pageErrors, 'Blocked requests or page errors')
  report.status = advice || report.runs.every((r) => Object.values(r.coverage).every(Boolean)) ? 'passed' : 'partial'
} catch (error) {
  report.status = 'failed'
  report.failedAt = step
  report.reason = error.name === 'TimeoutError' ? 'Browser timeout' : error.message.split('\n')[0].replace(/https?:\/\/\S+/gu, '[url]')
  if (!live) console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log({ output, status: report.status, failedAt: report.failedAt, reason: report.reason,
    screens: report.screens.length, reads: report.reads, blocked: report.blocked, pageErrors: report.pageErrors })
}
