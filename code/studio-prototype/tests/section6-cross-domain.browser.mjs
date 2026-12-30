import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { createApp } from '../../server/index.mjs'
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs'
import { startTrial, previewChange, version } from '../../kernel/gen/change.mjs'
import { deriveFallbackPresentation } from '../../kernel/dsl/presentation.mjs'
import { renderPresentationHtml } from '../../kernel/render/index.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { selectPractices } from '../../server/knowledge/practices.mjs'
import { verifyChangeStability } from '../../kernel/dsl/stability-guard.mjs'
import { computeImpactScope } from '../../kernel/gen/contract-helpers.mjs'

const studio = resolve(import.meta.dirname, '..')

async function launchStudio(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-section6-'))
  const bundle = await build({
    absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' },
  })
  const assets = new Map(bundle.outputFiles.map(file => ['/assets/' + basename(file.path), {
    status: 200,
    contentType: file.path.endsWith('.css') ? 'text/css' : 'application/javascript',
    body: Buffer.from(file.contents),
  }]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  const app = createApp({ dataRoot: temp.path, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', orchestration: true })
  await app.listen()
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(async () => { await browser.close(); await app.close(); temp[Symbol.dispose]() })

  const openPage = async (projectId) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== app.baseUrl) return route.abort()
      if (url.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: doc })
      if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname))
      if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
      return route.continue()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12_000)
    const errors = []
    page.on('pageerror', err => errors.push(err.message))
    await page.goto(`${app.baseUrl}/?project=${projectId}`)
    const frame = page.frameLocator('iframe[data-kernel-frame]')
    return { context, page, frame, errors }
  }

  const seedProject = (title, spec, labels) => {
    const project = app.store.createProject(title)
    const dir = app.store.projectDir(project.id)
    configureTrialBackend(dir, 'kernel')
    const kernelDir = join(dir, 'kernel'), dbFile = join(kernelDir, 'working.sqlite')
    mkdirSync(kernelDir, { recursive: true })
    const presentation = spec.presentation ?? deriveFallbackPresentation(spec.contract, labels)
    const html = spec.html ?? renderPresentationHtml({ contract: spec.contract, presentation, labels })
    openKernel(spec.contract, { filename: dbFile }).close()
    startTrial(dbFile, { contract: spec.contract, presentation, labels, html })
    return { project, dbFile, presentation, labels }
  }

  return { app, openPage, seedProject }
}

test('Section 6 cross-domain: anonymous suggestion box excludes identity practices, hides author across roles & color restyle; holdout domain runs end-to-end with reload persistence', { timeout: 90_000 }, async t => {
  const { openPage, seedProject } = await launchStudio(t)

  // --- Scenario A: Anonymous Suggestion Box ---
  // 1. Practice retrieval MUST exclude identity-profile & author-display for anonymous requests
  const retrieved = selectPractices('我们内部想要个匿名意见箱，浏览时不能看到提交者身份。')
  assert.equal(retrieved.some(p => ['identity-profile', 'author-display'].includes(p.id)), false)

  const anonContract = {
    version: 'rdl-k/1',
    roles: ['staff', 'coordinator'],
    sources: [{ id: 's1', text: '我们内部想要个匿名意见箱，浏览时不能看到提交者身份。' }],
    entities: [{ id: 'suggestion', fields: [
      { id: 'topic', type: 'text', required: true },
      { id: 'detail', type: 'text', required: true },
      { id: 'status', type: 'enum', values: ['open', 'noted'], required: true, default: 'open' },
    ] }],
    commands: [
      { id: 'submitSuggestion', roles: ['staff', 'coordinator'], sources: ['s1'],
        input: [{ id: 'topic', type: 'text', required: true }, { id: 'detail', type: 'text', required: true }],
        guard: ['and', ['gt', ['len', ['trim', ['input', 'topic']]], 0], ['gt', ['len', ['trim', ['input', 'detail']]], 0]],
        effects: [{ op: 'insert', entity: 'suggestion', set: { topic: ['input', 'topic'], detail: ['input', 'detail'], status: 'open' } }],
        modifies: ['suggestion.topic', 'suggestion.detail', 'suggestion.status'], ensures: [] },
      { id: 'markNoted', roles: ['coordinator'], sources: ['s1'],
        target: { entity: 'suggestion', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'status'], 'open'],
        effects: [{ op: 'update', entity: 'suggestion', set: { status: 'noted' } }],
        modifies: ['suggestion.status'], ensures: [] },
    ],
    // Critically: query projection MUST NOT include _createdBy
    queries: [{ id: 'suggestions', roles: ['staff', 'coordinator'], sources: ['s1'], entity: 'suggestion', input: [],
      where: true, fields: ['_id', 'topic', 'detail', 'status'], order: [{ field: '_id', direction: 'asc' }] }],
    invariants: [], qualityContracts: [], gaps: [], scenarios: [],
  }
  const anonLabels = {
    entities: { suggestion: '匿名意见' },
    fields: { 'suggestion.topic': '主题', 'suggestion.detail': '内容', 'suggestion.status': '状态' },
    commands: { submitSuggestion: '提交意见', markNoted: '标记已阅' },
    queries: { suggestions: '意见墙' },
    roles: { staff: '员工', coordinator: '协调员' },
  }
  const anonSeed = seedProject('匿名意见箱', { contract: anonContract }, anonLabels)

  // Verify color restyle keeps anonymity query projection strictly frozen
  const restyledPres = structuredClone(anonSeed.presentation)
  restyledPres.theme = { ...(restyledPres.theme || {}), primaryColor: 'emerald' }
  const restyleScope = computeImpactScope({
    text: '整页重设风格，换成翠绿色主题',
    previous: { contract: anonContract, presentation: anonSeed.presentation },
    cosmetic: true,
  })
  assert.equal(restyleScope.allowShellChange, true)
  const restyleReceipt = verifyChangeStability({
    beforeContract: anonContract, afterContract: anonContract,
    beforePresentation: anonSeed.presentation, afterPresentation: restyledPres,
    scopeConfig: restyleScope, replayControls: false,
  })
  assert.equal(restyleReceipt.verdict, 'PASS')
  // Adopt color restyle into working SQLite without bumping business version number
  const restyleHtml = renderPresentationHtml({ contract: anonContract, presentation: restyledPres, labels: anonLabels })
  const pv = previewChange({ filename: anonSeed.dbFile, candidate: { contract: anonContract, presentation: restyledPres, labels: anonLabels, html: restyleHtml }, actors: [], presentationOnly: true })
  try { pv.adopt('restyle-emerald') } finally { pv.close() }
  assert.equal(version(anonSeed.dbFile).number, 1)

  const anonPage = await openPage(anonSeed.project.id)
  try {
    const topicInput = anonPage.frame.locator('[data-aisep-input="topic"]')
    if (!(await topicInput.isVisible())) {
      await anonPage.frame.getByRole('button', { name: '提交意见' }).first().click()
    }
    await topicInput.fill('空调温度')
    await anonPage.frame.locator('[data-aisep-input="detail"]').fill('会议室下午偏冷')
    await anonPage.frame.locator('button[type="submit"]').first().click()
    await anonPage.frame.getByText('会议室下午偏冷').waitFor()
    // Switch to coordinator and verify zero _createdBy / staff-1 leakage in both query response and DOM
    await anonPage.page.locator('.k-people > button').click()
    await anonPage.page.locator('.k-people .dropdown button').filter({ hasText: /协调员/u }).first().click()
    await anonPage.frame.getByText('会议室下午偏冷').waitFor()
    const domText = await anonPage.frame.locator('body').innerText()
    assert.doesNotMatch(domText, /staff-1|_createdBy/u)
    // Verify via Kernel directly that coordinator's query result has no _createdBy property
    using kAnon = openKernel(anonContract, { filename: anonSeed.dbFile })
    const rows = kAnon.query('suggestions', { id: 'coordinator-1', roles: ['coordinator'] }).rows
    assert.equal(rows.length, 1)
    assert.equal(Object.hasOwn(rows[0], '_createdBy'), false)
    assert.deepEqual(anonPage.errors, [])
  } finally {
    await anonPage.context.close()
  }

  // --- Scenario B: Holdout Domain (Theater Prop Checkout, Conflict Refusal & Damage Lock) ---
  const holdoutContract = {
    version: 'rdl-k/1',
    roles: ['stagehand', 'curator'],
    sources: [{ id: 's1', text: '剧场道具借还台账：策展员建档，场务借出与归还，损坏锁定后禁止再借出。' }],
    entities: [{ id: 'propItem', fields: [
      { id: 'code', type: 'text', required: true },
      { id: 'state', type: 'enum', values: ['available', 'checked_out', 'damaged'], required: true, default: 'available' },
      { id: 'damageFee', type: 'integer', required: true, default: 0, min: 0 },
    ] }],
    commands: [
      { id: 'registerProp', roles: ['curator'], sources: ['s1'],
        input: [{ id: 'code', type: 'text', required: true }],
        guard: ['and', ['gt', ['len', ['trim', ['input', 'code']]], 0], ['not', ['exists', 'propItem', ['eq', ['row', 'code'], ['input', 'code']]]]],
        effects: [{ op: 'insert', entity: 'propItem', set: { code: ['input', 'code'], state: 'available', damageFee: 0 } }],
        modifies: ['propItem.code', 'propItem.state', 'propItem.damageFee'], ensures: [] },
      { id: 'checkoutProp', roles: ['stagehand'], sources: ['s1'],
        target: { entity: 'propItem', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }],
        guard: ['eq', ['row', 'state'], 'available'],
        effects: [{ op: 'update', entity: 'propItem', set: { state: 'checked_out' } }],
        modifies: ['propItem.state'], ensures: [] },
      { id: 'returnDamaged', roles: ['curator'], sources: ['s1'],
        target: { entity: 'propItem', by: 'id' },
        input: [{ id: 'id', type: 'integer', required: true }, { id: 'fee', type: 'integer', required: true }],
        guard: ['and', ['eq', ['row', 'state'], 'checked_out'], ['gt', ['input', 'fee'], 0]],
        effects: [{ op: 'update', entity: 'propItem', set: { state: 'damaged', damageFee: ['input', 'fee'] } }],
        modifies: ['propItem.state', 'propItem.damageFee'], ensures: [] },
    ],
    queries: [{ id: 'props', roles: ['stagehand', 'curator'], sources: ['s1'], entity: 'propItem', input: [],
      where: true, fields: ['_id', 'code', 'state', 'damageFee'], order: [{ field: '_id', direction: 'asc' }] }],
    invariants: [], qualityContracts: [], gaps: [], scenarios: [],
  }
  const holdoutLabels = {
    entities: { propItem: '剧场道具' },
    fields: { 'propItem.code': '编号', 'propItem.state': '状态', 'propItem.damageFee': '赔付金额' },
    commands: { registerProp: '登记道具', checkoutProp: '借出道具', returnDamaged: '登记损坏' },
    queries: { props: '道具台账' },
    roles: { stagehand: '场务', curator: '策展员' },
  }
  const holdoutSeed = seedProject('剧场道具借还台账（留出域）', { contract: holdoutContract }, holdoutLabels)

  const holdoutPage = await openPage(holdoutSeed.project.id)
  try {
    // Switch to curator -> register prop PROP-07
    await holdoutPage.page.locator('.k-people > button').click()
    await holdoutPage.page.locator('.k-people .dropdown button').filter({ hasText: /策展员/u }).first().click()
    const codeInput = holdoutPage.frame.locator('[data-aisep-input="code"]')
    if (!(await codeInput.isVisible())) {
      await holdoutPage.frame.getByRole('button', { name: '登记道具' }).first().click()
    }
    await codeInput.fill('PROP-07')
    await holdoutPage.frame.locator('button[type="submit"]').first().click()
    await holdoutPage.frame.getByText('PROP-07').waitFor()

    // Switch to stagehand -> checkout PROP-07 -> state becomes checked_out
    await holdoutPage.page.locator('.k-people > button').click()
    await holdoutPage.page.locator('.k-people .dropdown button').filter({ hasText: /场务/u }).first().click()
    const checkoutResp = holdoutPage.page.waitForResponse(r => r.url().endsWith('/kernel') && r.request().postDataJSON()?.id === 'checkoutProp')
    await holdoutPage.frame.getByRole('button', { name: '借出道具' }).click()
    assert.equal((await (await checkoutResp).json()).status, 'ok')

    // Verify conflict refusal, curator damage lock, post-damage checkout refusal, and SQLite reload persistence
    using kHoldout = openKernel(holdoutContract, { filename: holdoutSeed.dbFile })
    assert.equal(kHoldout.command('checkoutProp', { id: 'stagehand-1', roles: ['stagehand'] }, { id: 1 }).code, 'GUARD')
    assert.equal(kHoldout.command('registerProp', { id: 'stagehand-1', roles: ['stagehand'] }, { code: 'ILLEGAL' }).code, 'ROLE')
    assert.equal(kHoldout.command('returnDamaged', { id: 'curator-1', roles: ['curator'] }, { id: 1, fee: 180 }).status, 'ok')
    assert.equal(kHoldout.command('checkoutProp', { id: 'stagehand-1', roles: ['stagehand'] }, { id: 1 }).code, 'GUARD')
    assert.deepEqual(kHoldout.query('props', { id: 'curator-1', roles: ['curator'] }).rows, [
      { _id: 1, code: 'PROP-07', state: 'damaged', damageFee: 180 },
    ])

    // Reload Chrome page and confirm PROP-07 & fee 180 persist visibly
    await holdoutPage.page.reload()
    await holdoutPage.frame.getByText('PROP-07').waitFor()
    await holdoutPage.frame.getByText('180').waitFor()
    assert.deepEqual(holdoutPage.errors, [])
  } finally {
    await holdoutPage.context.close()
  }
})
