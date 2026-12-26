// Only after authorization for this isolated Studio batch. GET-only Chrome, fresh storage per viewport.
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import assert from 'node:assert/strict'

const evidence = resolve(import.meta.dirname, '../..')
const studio = resolve(evidence, '../../../code/studio-prototype')
const origin = 'http://127.0.0.1:4385'
const names = ['shipment', 'expense', 'tools', 'practice', 'lab']
const available = []
for (const name of names) {
  try {
    const row = JSON.parse(await readFile(join(evidence, 'studio', name, 'receipt.json'), 'utf8'))
    if (row.caseId === name && row.status === 'clarification' && row.trialOnly === true &&
        /^p_\d{8}_[a-f0-9]{6}$/u.test(row.projectId) && row.card?.questions?.length) available.push(row)
  } catch (e) { if (e.code !== 'ENOENT') throw e }
}
const receipt = process.argv[2] ? available.find((r) => process.argv[2] === `--capture=${r.caseId}`) : available[0]
if (!receipt) { console.log('No pending card'); process.exit(0) }
const { caseId, projectId, card } = receipt
console.log('Available', available.map(({ caseId }) => caseId), 'Selected', caseId, card.questions.length)
if (process.argv[2] !== `--capture=${caseId}`) process.exit(0)
const { chromium } = createRequire(join(studio, 'package.json'))('playwright')
const { initial } = await import(new URL('../../../../../code/studio-prototype/src/model.mjs', import.meta.url))
const output = await mkdtemp(join(evidence, 'inspector/before-answer', `${caseId}-`))
const record = { caseId, projectId, origin, cardId: card.requestId, hash: card.hash, questions: card.questions.length,
  startedAt: new Date().toISOString(), status: 'running', reads: {}, blocked: 0, pageErrors: 0, runs: [], images: [] }
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
  '--disable-background-networking', '--disable-sync', '--disable-component-update',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
] })
record.chrome = browser.version()
const button = (root, name) => root.getByRole('button', { name, exact: true })
const ready = async (page) => page.evaluate(async () => {
  await document.fonts.ready
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
})
async function run(width, height) {
  const tag = `${width}x${height}-${caseId}`
  const run = { width, height, steps: [], keyboard: {}, limitations: [] }
  record.runs.push(run)
  const state = { ...initial(), kernelWorkspace: true, current: projectId }
  const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN',
    deviceScaleFactor: 1, serviceWorkers: 'block', acceptDownloads: false,
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'aisep.studio.design.4', value: JSON.stringify(state) }] }] } })
  const root = `/api/projects/${projectId}/requirement-space/`
  await context.routeWebSocket('**/*', () => {})
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    const kind = path === '/api/projects' ? 'projects' : path === root + 'workbench' ? 'workbench'
      : path === root + 'conversation' ? 'conversation'
        : /^\/(?:$|favicon\.ico$|@vite\/(?:client|env)$|@react-refresh$|(?:src|assets|node_modules|@fs|@id)\/)/u.test(path) ? 'asset' : ''
    if (!kind || url.origin !== origin || req.method() !== 'GET' || (kind !== 'asset' && url.search)) {
      record.blocked++
      return route.abort('blockedbyclient')
    }
    const response = await route.fetch({ maxRedirects: 0, timeout: 15000 })
    if (response.status() >= 300 && response.status() < 400) { record.blocked++; return route.abort() }
    record.reads[kind] = 1 + (record.reads[kind] || 0)
    return route.fulfill({ response })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', () => record.pageErrors++)
  const q = page.locator('.k-questions')
  const perspective = page.locator('.sidebar .k-perspective')
  const input = q.locator('textarea')
  const draft = '仅用于验证草稿恢复，未提交。'
  async function load(action) {
    const [log, work] = await Promise.all(['conversation','workbench'].map((key) =>
      page.waitForResponse((r) => r.url() === origin + root + key && r.ok())).concat(action()))
    const { turns } = await log.json()
    const { kernel } = await work.json()
    const turn = turns.at(-1), current = turn?.result?.intake ?? turn?.result?.clarification
    assert.equal(turn?.status, 'clarification')
    assert.equal(current?.requestId, card.requestId)
    assert.equal(current.hash, card.hash)
    assert.ok(!current.confirmedByRequestId && !kernel.current && !kernel.canResumeView)
    assert.deepEqual(current.questions.map((item) => item.text), card.questions.map((item) => item.text))
    await q.waitFor()
    await ready(page)
    return turn
  }
  async function shot(name) {
    await page.mouse.move(1, 1)
    await ready(page)
    const overflow = await page.evaluate(() => [...document.querySelectorAll('html,.k-thread,.k-questions,.kernel-inspector,.ki-journey,.ki-choice-status')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className))
    if (overflow.length) run.limitations.push({ name, overflow })
    const file = `${tag}-${name}.png`
    await page.screenshot({ path: join(output, file), animations: 'disabled', caret: 'hide' })
    record.images.push(file)
  }

  try {
    const turn = await load(() => page.goto(origin + '/', { waitUntil: 'domcontentloaded' }))
    const questions = turn.result.intake.questions
    assert.equal(await q.locator('h3').innerText(), questions[0].text)
    assert.equal(await q.locator('[aria-pressed="true"]').count(), 0)
    run.steps.push('Original card matches receipt. No selection.')
    await shot('zh-user-original')
    for (const lang of ['zh', 'en']) {
      const zh = lang === 'zh'
      if (!zh) {
        await page.locator('.sidebar button.language').click()
        await button(page.locator('.sidebar .side-bottom .dropdown'), 'English').click()
        await page.locator('html[lang=en]').waitFor()
        await shot('en-user-original')
      }
      await button(perspective, zh ? '开发者版' : 'Developer').click()
      const panel = page.locator('.kernel-inspector')
      await panel.waitFor()
      assert.equal(await panel.locator('[data-ki-question]').count(), questions.length)
      assert.equal(await panel.locator('.ki-response').count(), 0)
      const choices = panel.locator('.ki-evidence:has([data-ki-choice])')
      if (await choices.count()) await choices.locator(':scope > summary').press('Enter')
      await shot(`${lang}-developer`)
      const visited = run.keyboard[lang] = []
      const links = choices.locator('.ki-qid')
      for (let i = 0; i < await links.count(); i++) {
        await choices.locator(':scope > summary').focus()
        for (let j = 0; j <= i; j++) await page.keyboard.press('Tab')
        const link = links.nth(i)
        assert.ok(await link.evaluate((el) => el === document.activeElement))
        const n = Number((await link.innerText()).slice(1))
        assert.equal(await link.getAttribute('aria-label'), zh ? `定位第 ${n} 题` : `Go to question ${n}`)
        await page.keyboard.press('Enter')
        const target = panel.locator(`[data-ki-question="${n}"]:focus`)
        assert.equal(await target.locator('.ki-qhead b').textContent(), questions[n - 1].text)
        await ready(page)
        assert.ok(await target.evaluate((el) => {
          const rect = el.getBoundingClientRect(), area = el.closest('.kernel-inspector').getBoundingClientRect()
          return rect.top >= area.top - 1 && rect.top < area.bottom && getComputedStyle(el).outlineStyle !== 'none'
        }))
        visited.push(n)
      }
      if (visited.length) await shot(`${lang}-keyboard`)
      if (new Set(visited).size !== questions.length) run.limitations.push(`Only ${visited.join(',')} keyboard links in ${lang}`)
      await button(perspective, zh ? '用户版' : 'User').click()
      await page.locator('.blank-stage').waitFor()
      run.steps.push(`${lang} user and developer, still unanswered`)
    }
    await page.locator('.sidebar button.language').click()
    await button(page.locator('.sidebar .side-bottom .dropdown'), '简体中文').click()
    await page.locator('html[lang=zh-CN]').waitFor()
    const option = q.locator('button.answer').first()
    for (let i = 0; i < questions.length; i++) {
      assert.equal(await q.locator('h3').innerText(), questions[i].text)
      assert.equal(await q.locator('button.answer').count(), questions[i].options.length + 1)
      await option.click()
      assert.equal(await option.getAttribute('aria-pressed'), 'true')
      await shot(`zh-q${i + 1}-choice`)
      if (i < questions.length - 1) await button(q, '下一题').click()
    }
    run.steps.push('Selected one option per question, went forward using Next only')
    await button(q, '自己填写').click()
    await input.fill(draft)
    await shot('zh-custom')
    if (questions.length > 1) {
      await button(q, '上一题').click()
      assert.equal(await option.getAttribute('aria-pressed'), 'true')
      await shot('zh-back')
      await button(q, '下一题').click()
      assert.equal(await input.inputValue(), draft)
      run.steps.push('Back retained previous selection. Next restored custom answer.')
    } else run.limitations.push('Single question, no Back or Next')
    await button(perspective, '开发者版').click()
    assert.equal(await page.locator('.ki-response').count(), 0)
    await load(() => page.reload({ waitUntil: 'domcontentloaded' }))
    assert.equal(await q.locator('h3').innerText(), questions.at(-1).text)
    assert.equal(await input.inputValue(), draft)
    assert.equal(await page.locator('.ki-response').count(), 0)
    await page.locator('.kernel-inspector').waitFor()
    await shot('zh-restored-developer')
    await button(perspective, '用户版').click()
    await shot('zh-restored-user')
    for (let i = questions.length - 2; i >= 0; i--) {
      await button(q, '上一题').click()
      assert.equal(await q.locator('h3').innerText(), questions[i].text)
      assert.equal(await option.getAttribute('aria-pressed'), 'true')
    }
    run.steps.push('Reload restored last question, custom draft, developer mode and earlier selections. No submitted answers.')
    console.log(tag, 'read-only flow complete')
  } finally { await context.close() }
}
try {
  for (const [width, height] of [[1440, 900], [1280, 800]]) await run(width, height)
  assert.equal(record.pageErrors, 0)
  assert.equal(record.blocked, 0)
  record.status = record.runs.some((r) => r.limitations.length) ? 'partial' : 'passed'
} catch (error) {
  record.status = 'failed'
  record.reason = error.message.split('\n')[0].slice(0, 180)
  console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  record.finishedAt = new Date().toISOString()
  await writeFile(join(output, 'report.json'), JSON.stringify(record, null, 2) + '\n')
  console.log(output, record.status, record.images.length, 'screens', record.reads, record.blocked, record.pageErrors)
}
