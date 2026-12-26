import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '../../../../code/node_modules/playwright/index.mjs'
import { kernelProject } from '../../../../code/studio-prototype/src/kernel-client.mjs'
import { assertLocalPath, liveStudio, origin, readJson, saveJson } from '../studio-launch.mjs'
import { classifyStudioRequest } from '../trial-browser.mjs'

// Only an isolated browser's current project and question index are restored.
// Every option state is empty. The server supplies all card content over GET.
const id = process.argv[2]
assert.ok(['expense', 'tools', 'shipment', 'practice', 'lab'].includes(id))
const directory = assertLocalPath(join(import.meta.dirname, id))
const receipt = readJson(join(directory, 'receipt.json'))
const { projectId, card, title } = receipt
assert.equal(receipt.caseId, id)
assert.equal(receipt.status, 'clarification')
assert.equal(receipt.requests.length, 1)
assert.equal(card.requestId, receipt.requests[0].requestId)
assert.equal(receipt.requests[0].kind, 'opening')
assert.equal(readJson(join(directory, 'project.json')).projectId, projectId)
const source = readJson(join(directory, 'requests', card.requestId, 'intent.json')).studio
const instance = await liveStudio()
assert.equal(instance.id, source.id)
assert.equal(instance.closing, false)
const viewport = { width: 1440, height: 900 }
const report = { projectId, requestId: card.requestId, studioPid: instance.pid, viewport,
  at: new Date().toISOString(), browser: 'Chrome', navigation: 'isolated browser, local question index only, empty choices',
  allowedMethods: ['GET'], captures: [] }
const output = name => assertLocalPath(join(directory, name))
const sha = data => createHash('sha256').update(data).digest('hex')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [index, q] of card.questions.entries()) {
    const filename = `pending-q${index}.png`
    assert.equal(q.id, `q${index}`)
    const project = { ...kernelProject(), id: projectId, remoteId: projectId, title }
    if (index) project.drafts.start = { answers: { id: card.requestId, hash: card.hash, index, values: {}, custom: {} } }
    const state = { kernelWorkspace: true, projects: [project], current: projectId, en: false }
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', locale: 'zh-CN', acceptDownloads: false,
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'aisep.studio.design.4', value: JSON.stringify(state) }] }] } })
    let refusedWrites = 0
    const reads = new Set()
    await ctx.routeWebSocket('**/*', socket => socket.close())
    await ctx.route('**/*', route => {
      const req = route.request()
      const kind = classifyStudioRequest(projectId, { url: req.url(), method: req.method(), resource: req.resourceType() })
      if (req.method() !== 'GET') refusedWrites++
      if (req.method() !== 'GET' || !['navigation','working-read','shell'].includes(kind)) return route.abort()
      if (kind === 'working-read') reads.add(new URL(req.url()).pathname.split('/').at(-1))
      return route.continue()
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    const panel = page.locator('section.k-questions')
    await panel.waitFor({ state: 'visible' })
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await panel.locator('h3').textContent(), q.text)
    assert.equal(await panel.locator('button.answer').count(), q.options.length + 1)
    assert.equal(await panel.locator('button.answer[aria-pressed="false"]').count(), q.options.length + 1)
    assert.ok(await panel.locator('footer .primary').isDisabled())
    const seen = await panel.locator('button.answer').evaluateAll(buttons => buttons.slice(0, -1).map(button => {
      const caption = button.querySelector('.k-choice-title').firstChild.textContent
      const detail = button.querySelector('.k-choice-copy')?.textContent
      return [caption, detail ?? null]
    }))
    for (const [i, [caption, detail]] of seen.entries()) {
      assert.ok(detail ? [caption + '：' + detail, caption + ': ' + detail].includes(q.options[i]) : caption === q.options[i])
    }
    assert.ok(reads.has('conversation') && reads.has('workbench'))
    const box = await panel.boundingBox()
    if (box.height > 590) await page.setViewportSize({ width: viewport.width, height: Math.ceil(box.height + 400) })
    await panel.scrollIntoViewIfNeeded()
    const png = await panel.screenshot({ animations: 'disabled' })
    assert.equal(refusedWrites, 0)
    if (!existsSync(output(filename))) writeFileSync(output(filename), png, { flag: 'wx' })
    const digest = sha(readFileSync(output(filename)))
    report.captures.push({ id: q.id, index, filename, sha256: digest, options: q.options.length, selected: 0,
      primaryDisabled: true, viewport: page.viewportSize(), checkedAgainstReceipt: digest === sha(png), reads: [...reads].sort(), refusedWrites })
    await ctx.close()
  }
  if (!existsSync(output('pending.json'))) saveJson(output('pending.json'), report, { exclusive: true })
  console.log(JSON.stringify(report))
} finally { await browser.close() }
