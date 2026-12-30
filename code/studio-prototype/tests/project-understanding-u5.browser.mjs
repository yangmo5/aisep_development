import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { postJson } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const sources = {
  board: resolve(studio, '../../tmp/goal-20261230/board-round3/studio/projects/p_20261229_758d69'),
  qa: resolve(studio, '../../tmp/goal-20261230/qa-round2/studio/projects/p_20261229_77bed7'),
}
const evidence = process.env.AISEP_U5_EVIDENCE
const phase = process.env.AISEP_U5_PHASE || 'after'
const hashes = (root, dir = root) => readdirSync(dir, { withFileTypes: true }).flatMap(item => {
  const file = join(dir, item.name)
  return item.isDirectory() ? hashes(root, file) : [[relative(root, file), createHash('sha256').update(readFileSync(file)).digest('hex')]]
}).sort(([a], [b]) => a.localeCompare(b))

test('archived understanding and failed execution remain readable without changing their sources', { timeout: 120_000 }, async t => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u5-overview-'))
  if (evidence) mkdirSync(evidence, { recursive: true })
  const before = Object.fromEntries(Object.entries(sources).map(([key, source]) => [key, hashes(source)]))
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const html = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let modelCalls = 0, titleCalls = 0
  const app = studioKernel({ options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {},
    newTrialBackend: 'kernel', orchestration: true,
    titleModelClient: { async chat() { titleCalls++; throw Error('Unexpected title generation') } } },
    modelClient: { async chat() { modelCalls++; throw Error('Unexpected model request') } } })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  let browser
  t.after(async () => { await browser?.close(); await app.close(); await new Promise(done => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`
  assert.notEqual(server.address().port, 4761)
  async function copyProject(key) {
    const source = sources[key]
    const { project } = await postJson(origin + '/api/projects', { title: `U5 isolated ${key}` }).then(response => response.json())
    const target = join(temp.path, 'projects', project.id)
    cpSync(source, target, { recursive: true, filter: file => file === source ||
      (basename(file) !== 'project.json' && !/\.sqlite(?:-wal|-shm)?$/u.test(file)) })
    for (const [name] of before[key].filter(([name]) => name.endsWith('.sqlite'))) {
      const destination = join(target, name); mkdirSync(dirname(destination), { recursive: true })
      const db = new DatabaseSync(join(source, name), { readOnly: true })
      try { await backup(db, destination) } finally { db.close() }
      const copy = new DatabaseSync(destination, { readOnly: true })
      try { assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check, 'ok') } finally { copy.close() }
    }
    const sourceProject = JSON.parse(readFileSync(join(source, 'project.json'), 'utf8'))
    writeFileSync(join(target, 'project.json'), JSON.stringify({ ...sourceProject, id: project.id }, null, 2))
    return project.id
  }
  const board = await copyProject('board'), qa = await copyProject('qa')
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = [], screenshots = [], bodies = {}
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15_000)
  async function shot(name) {
    if (evidence) await page.screenshot({ path: join(evidence, `${phase}-${name}.png`) })
    screenshots.push(`${phase}-${name}.png`)
  }
  await page.goto(`${origin}/?project=${board}`)
  const currentPill = page.getByTestId('understanding-pill-current').locator('button.kup-bar')
  await currentPill.waitFor()
  // This archive has an unfinished clarification card. Preserve an actual
  // unsent answer instead of assuming that the composer is visible.
  const answer = page.locator('.k-questions button.answer').first()
  await answer.click()
  assert.equal(await answer.getAttribute('aria-pressed'), 'true')
  const actor = await page.getByTestId('kernel-actor').inputValue()
  await currentPill.click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.getByRole('heading', { name: '轻量留言板' }).waitFor()
  bodies.board = await overview.innerText()
  if (phase !== 'before') {
    const query = overview.locator('[data-query-id="listMessages"]')
    assert.equal(await query.count(), 1, 'the current query and its role-specific scope are visible')
    assert.match(await query.innerText(), /班级成员[\s\S]*全部记录/u)
    assert.match(await query.innerText(), /非班级成员[\s\S]*未获[^\n]*权限/u)
    assert.match(await overview.locator('[data-action-id="deleteMessage"]').innerText(), /本人创建的记录/u)
    assert.match(await overview.getByLabel('版本变化').innerText(), /查看留言/u)
    await query.locator('summary').click()
    await query.getByText('我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。').waitFor()
    await query.locator('summary').click()
    await overview.getByRole('button', { name: '非班级成员', exact: true }).click()
    assert.match(await query.innerText(), /非班级成员[\s\S]*未获[^\n]*权限/u)
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
    await overview.locator('[data-action-id="deleteMessage"]').click()
    const deletion = overview.getByRole('region', { name: '删除留言详情' })
    assert.match(await deletion.innerText(), /本人创建/u)
    await deletion.locator('.ku-facts summary').click()
    await deletion.getByText('我们班用的，只有班里的人能进。作者可以删自己的留言，不能删别人的。').waitFor()
    await overview.locator('[data-action-id="deleteMessage"]').click()
    await overview.getByRole('button', { name: '全部', exact: true }).click()
  }
  await shot('board-1440')
  await page.setViewportSize({ width: 1280, height: 800 })
  await shot('board-1280')
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  assert.equal(await answer.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
  if (phase !== 'before') {
    const history = page.getByTestId('understanding-pill-v1').locator('button.kup-bar')
    if (await history.count()) {
      await history.click()
      assert.match(await overview.innerText(), /历史版本 V1 · 只读/u)
      assert.equal(await overview.getByRole('region', { name: '本次试用读回' }).count(), 0)
      await overview.getByRole('button', { name: '返回试用工作台' }).click()
      assert.equal(await answer.getAttribute('aria-pressed'), 'true')
    }
  }
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  const qaEndpoint = `${origin}/api/projects/${qa}/requirement-space`
  const runs = (await (await fetch(qaEndpoint + '/conversation?orchestration=1')).json()).runs
  const failure = runs.find(run => run.status === 'failed' && run.events.some(event => event.code === 'CONTRACT_INVALID'))
  assert.ok(failure)
  await page.goto(`${origin}/?project=${qa}&view=collaboration&run=${failure.id}`)
  await page.getByText('CONTRACT_INVALID').first().waitFor()
  bodies.qaExecution = await page.locator('body').innerText()
  if (phase !== 'before' && phase !== 'interim') {
    assert.match(bodies.qaExecution, /3 次模型调用已返回/u)
    assert.match(bodies.qaExecution, /执行记录未关联重试次数/u)
    assert.match(bodies.qaExecution, /契约候选未通过校验/u)
    assert.match(bodies.qaExecution, /调用 1/u)
    assert.match(bodies.qaExecution, /调用 2/u)
    assert.match(bodies.qaExecution, /调用 3/u)
  }
  await shot('execution-1280')
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot('execution-1440')
  assert.equal(modelCalls, 0); assert.equal(titleCalls, 0); assert.deepEqual(errors, [])
  for (const [key, source] of Object.entries(sources)) assert.deepEqual(hashes(source), before[key], `${key} source archive changed`)
  if (evidence) writeFileSync(join(evidence, `${phase}-browser-facts.json`), JSON.stringify({
    source: 'read-only SQLite backups of synthetic projects originally produced with real model calls',
    chrome: browser.version(), port: server.address().port, modelCalls, titleCalls, errors,
    boardVersion: 2, qaFailure: failure.id, screenshots, bodies,
  }, null, 2))
})

function checkReading(before, after) {
  assert.equal(after.trialSession, before.trialSession)
  assert.equal(after.draft, before.draft)
  assert.ok(Math.abs(after.rightWidth - before.rightWidth) <= 1, `rightWidth shifted: ${after.rightWidth} vs ${before.rightWidth}`)
  assert.ok(Math.abs(after.rightLeft - before.rightLeft) <= 1, `rightLeft shifted: ${after.rightLeft} vs ${before.rightLeft}`)
  assert.equal(after.modelCalls, before.modelCalls)
  assert.equal(after.builds, before.builds)
  assert.equal(after.composers, 1)
}

test('middle-column understanding handles pre-V1 clarification, same-V2 turns, live updates, recent drawer, 2-step Escape, reload and project switch', { timeout: 120_000 }, async t => {
  const { startTrial, previewChange } = await import('../../kernel/gen/change.mjs')
  const { openKernel } = await import('../../kernel/runtime/runtime.mjs')
  const { example } = await import('../../kernel/test/example.mjs')
  const { deriveFallbackPresentation } = await import('../../kernel/dsl/presentation.mjs')
  const { renderPresentationHtml } = await import('../../kernel/render/index.mjs')

  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-b1-middle-'))
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const html = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')

  let modelCalls = 0, builds = 0
  const modelClient = {
    async chat(messages) {
      modelCalls += 1
      const prompt = String(messages[1]?.content || '')
      if (prompt.includes('我想做一个轻量的留言板软件')) {
        return {
          content: JSON.stringify({
            intent: 'clarify',
            title: '轻量留言板',
            reply: '先确认一下谁能看到留言以及删除权限。',
            questions: [
              {
                id: 'q_scope',
                text: '这个留言板主要是谁来使用和查看？',
                options: [
                  { id: 'class_only', text: '仅本班师生：班内可见，班外不可进入' },
                  { id: 'public_read', text: '所有人可读：公开展示' },
                ],
                recommendation: { optionId: 'class_only', kind: 'ai', reason: '班级场景通常默认仅限班内成员访问。' },
              },
            ],
          }),
          usage: { total_tokens: 40 },
        }
      }
      if (prompt.includes('只审核学生')) {
        return { content: JSON.stringify({ feedback: 'answer', reply: '明白，老师发布的新留言直接可见，只审核学生的新留言，旧留言保持原样。' }), usage: { total_tokens: 24 } }
      }
      if (prompt.includes('都要审核')) {
        return { content: JSON.stringify({ feedback: 'answer', reply: '已记录讨论：师生新留言都需审核，待审期间仅作者与老师可见。' }), usage: { total_tokens: 22 } }
      }
      return { content: JSON.stringify({ feedback: 'answer', reply: '已结合当前工作版记录你的说明。' }), usage: { total_tokens: 18 } }
    },
  }
  const app = studioKernel({
    options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {}, newTrialBackend: 'kernel', orchestration: true,
      titleModelClient: { async chat() { return { content: '轻量留言板' } } } },
    modelClient,
  })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  let browser
  t.after(async () => { await browser?.close(); await app.close(); await new Promise(done => server.close(done)) })
  const origin = `http://127.0.0.1:${server.address().port}`

  // 1) Project A: Pre-V1 clarification (seeded via real API turn from single opening sentence)
  const { project: clarifyProject } = await postJson(origin + '/api/projects', { title: '留言板首次澄清' }).then(r => r.json())
  const clarifyDir = join(temp.path, 'projects', clarifyProject.id, 'kernel')
  mkdirSync(clarifyDir, { recursive: true })
  writeFileSync(join(clarifyDir, 'conversation.json'), JSON.stringify({
    authoring: 'rdl',
    turns: [{
      requestId: 'r-clarify-1',
      initial: true,
      intent: 'requirements',
      status: 'clarification',
      text: '我想做一个轻量的留言板软件',
      result: {
        message: '先确认一下谁能看到留言。',
        intake: {
          requestId: 'r-clarify-1',
          hash: 'h-clarify-1',
          questions: [{
            id: 'q_scope',
            text: '这个留言板主要是谁来使用和查看？',
            options: [{ id: 'class_only', text: '仅本班师生：班内可见' }],
          }],
        },
      },
      understanding: {
        requestId: 'r-clarify-1',
        baseVersion: null,
        version: null,
        phase: 'discussion',
        topic: '轻量的留言板软件',
        summary: '先确认一下谁能看到留言。',
        facts: ['我想做一个轻量的留言板软件'],
        openQuestions: [{ id: 'q_scope', text: '这个留言板主要是谁来使用和查看？' }],
        proposedChanges: [],
        hasSpec: false,
      },
    }],
  }, null, 2))

  // 2) Project B: V1 -> V2 with real Kernel + real trial iframe so we test same-V2 multiple turns, live updates, checkReading & live prototype writes
  const { project: boardProject } = await postJson(origin + '/api/projects', { title: '班级留言板演进' }).then(r => r.json())
  const boardDir = join(temp.path, 'projects', boardProject.id, 'kernel')
  mkdirSync(boardDir, { recursive: true })
  const boardFile = join(boardDir, 'working.sqlite')
  const c1 = example()
  const p1 = deriveFallbackPresentation(c1, {})
  const spec1 = { contract: c1, presentation: p1, html: renderPresentationHtml({ contract: c1, presentation: p1 }) }
  openKernel(c1, { filename: boardFile }).close()
  startTrial(boardFile, spec1)
  const c2 = structuredClone(c1)
  c2.commands.find(c => c.id === 'create').input.find(f => f.id === 'qty').min = 2
  const p2 = deriveFallbackPresentation(c2, {})
  const spec2 = { contract: c2, presentation: p2, html: renderPresentationHtml({ contract: c2, presentation: p2 }) }
  const actors = { 'member-1': { id: 'member-1', roles: ['member'] }, 'member-2': { id: 'member-2', roles: ['member'] } }
  assert.equal(previewChange({ filename: boardFile, candidate: spec2, actors }).adopt('turn-v2').number, 2)
  writeFileSync(join(boardDir, 'conversation.json'), JSON.stringify({
    authoring: 'rdl',
    turns: [
      { requestId: 'turn-v1', initial: true, intent: 'requirements', status: 'prototype', text: '建立轻量留言与数量记录', result: { title: '首版' },
        understanding: { requestId: 'turn-v1', version: 1, baseVersion: null, phase: 'adopted', topic: '首版基础规则', summary: '已建立 V1。', facts: ['建立轻量留言与数量记录'], hasSpec: true, specRevision: 1 } },
      { requestId: 'turn-v2', intent: 'feedback', status: 'prototype', text: '最低数量改为 2', result: { title: 'V2 调整下限' },
        understanding: { requestId: 'turn-v2', version: 2, baseVersion: 1, phase: 'adopted', topic: '下限调至 2', summary: 'V2 已生效。', facts: ['最低数量改为 2'], hasSpec: true, specRevision: 2 } },
      { requestId: 'turn-v2-disc1', intent: 'feedback', status: 'answered', text: '师生发的新留言都要审核吗？', result: { message: '已记录讨论：师生新留言都需审核。' },
        understanding: { requestId: 'turn-v2-disc1', version: 2, baseVersion: 2, phase: 'discussion', topic: '师生都要审核讨论', summary: '已记录讨论：师生新留言都需审核。', facts: ['师生发的新留言都要审核吗？'], hasSpec: true, specRevision: 2 } },
    ],
  }, null, 2))

  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(15_000)

  // Step 1: Pre-V1 clarification project shows discussion understanding inside middle column with 0 model calls
  await page.goto(`${origin}/?project=${clarifyProject.id}`)
  const clarifyPill = page.getByTestId('understanding-pill-current').locator('button.kup-bar')
  await clarifyPill.waitFor()
  assert.match(await clarifyPill.innerText(), /讨论中/u)
  const stageBeforeClarify = await page.locator('.stage').boundingBox()
  await clarifyPill.click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.waitFor()
  const stageAfterClarify = await page.locator('.stage').boundingBox()
  assert.ok(Math.abs(stageAfterClarify.width - stageBeforeClarify.width) <= 1)
  assert.ok(Math.abs(stageAfterClarify.x - stageBeforeClarify.x) <= 1)
  assert.match(await overview.innerText(), /我想做一个轻量的留言板软件/u)
  assert.match(await overview.innerText(), /这个留言板主要是谁来使用和查看/u)
  assert.equal(modelCalls, 0)
  // Open recent chat drawer on clarification project to verify question card is accessible
  await page.getByTestId('recent-chat-toggle').click()
  await page.getByTestId('recent-chat-log').locator('.k-questions').waitFor()
  // Escape #1 collapses drawer; Escape #2 returns to full chat
  await page.keyboard.press('Escape')
  assert.equal(await page.getByTestId('recent-chat-log').count(), 0)
  await overview.waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-testid="project-understanding-view"]'))

  // Step 2: Switch to Project B (V1 + V2 + V2 discussion turn) and test same-V2 separation, checkReading, live prototype write, live in-place update & drawer drag
  await page.goto(`${origin}/?project=${boardProject.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.locator('input, button').first().waitFor()
  const iframeEl = page.locator('iframe[data-kernel-frame]')
  await iframeEl.evaluate(el => { el.dataset.b1Live = 'same-instance' })

  // Verify 1 pill per turn and exactly 1 current pill
  assert.equal(await page.getByTestId('understanding-pill-current').count(), 1)
  assert.equal(await page.getByTestId('understanding-pill-v1').count(), 1)
  assert.equal(await page.getByTestId('understanding-pill-v2').count(), 1)

  const composer = page.getByRole('textbox', { name: '对话', exact: true })
  await composer.fill('准备验证的草稿内容')
  const wbBefore = await (await fetch(`${origin}/api/projects/${boardProject.id}/requirement-space/workbench`)).json()
  const stageBefore = await page.locator('.stage').boundingBox()
  const beforeSnap = {
    trialSession: wbBefore.kernel.session,
    draft: await composer.inputValue(),
    rightWidth: stageBefore.width,
    rightLeft: stageBefore.x,
    modelCalls,
    builds,
    composers: await page.locator('.composer textarea').count(),
  }

  // Open current turn (V2 discussion #1)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.waitFor()
  assert.match(await overview.innerText(), /师生都要审核讨论/u)
  const stageAfter1440 = await page.locator('.stage').boundingBox()
  const wbAfter = await (await fetch(`${origin}/api/projects/${boardProject.id}/requirement-space/workbench`)).json()
  checkReading(beforeSnap, {
    trialSession: wbAfter.kernel.session,
    draft: await composer.inputValue(),
    rightWidth: stageAfter1440.width,
    rightLeft: stageAfter1440.x,
    modelCalls,
    builds,
    composers: await page.locator('.composer textarea').count(),
  })
  // Verify right prototype stays live and operable while Project Understanding is open!
  assert.equal(await iframeEl.getAttribute('data-b1-live'), 'same-instance')
  const qtyInput = frame.locator('input[type="number"], input[name="qty"]').first()
  await qtyInput.fill('5')
  await frame.locator('button[type="submit"], button').filter({ hasText: /创建|新增|提交|Create/i }).first().click()
  await frame.getByText('5', { exact: false }).first().waitFor()
  assert.equal(await overview.isVisible(), true)

  // Check 1280x800 geometry & no horizontal overflow
  await page.setViewportSize({ width: 1280, height: 800 })
  const stage1280Open = await page.locator('.stage').boundingBox()
  assert.ok(await overview.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  assert.equal(await page.locator('.composer textarea').count(), 1)
  await page.setViewportSize({ width: 1440, height: 900 })

  // Step 3: Send a new message from the SINGLE persistent composer while Project Understanding is open!
  // Reading must stay open, update in place to Turn 4 (still V2, different conclusion), and show `有新回复` badge on collapsed recent drawer.
  await composer.fill('老师发的不用审核，只审核学生的，旧留言保持可见。')
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.waitForFunction(() => {
    const view = document.querySelector('[data-testid="project-understanding-view"]')
    return view && /只审核学生/u.test(view.innerText)
  })
  assert.equal(await iframeEl.getAttribute('data-b1-live'), 'same-instance')
  await page.getByTestId('recent-chat-unread').waitFor()
  assert.equal(await page.locator('.composer textarea').count(), 1)

  // Step 4: Expand Recent Chat drawer, verify unread badge clears, drag handle up, then verify 2-step Escape
  const grab = page.getByTestId('recent-chat-toggle')
  await grab.click()
  const recentLog = page.getByTestId('recent-chat-log')
  await recentLog.waitFor()
  assert.equal(await page.getByTestId('recent-chat-unread').count(), 0)
  assert.match(await recentLog.innerText(), /只审核学生/u)
  assert.equal(await page.locator('.composer textarea').count(), 1)
  const hBeforeDrag = (await recentLog.boundingBox()).height
  const grabBox = await grab.boundingBox()
  await page.mouse.move(grabBox.x + grabBox.width / 2, grabBox.y + grabBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(grabBox.x + grabBox.width / 2, grabBox.y + grabBox.height / 2 - 90, { steps: 6 })
  await page.mouse.up()
  const hAfterDrag = (await recentLog.boundingBox()).height
  assert.ok(hAfterDrag > hBeforeDrag + 20, `dragging recent handle up should grow drawer (${hBeforeDrag} -> ${hAfterDrag})`)

  // Switch back to earlier V2 turn inside recent drawer -> shows distinct Turn 3 understanding while still V2
  await recentLog.getByTestId('recent-pill-turn-v2-disc1').click()
  assert.match(await overview.innerText(), /师生都要审核讨论/u)
  assert.match(await overview.innerText(), /历史 V2/u)
  await page.getByTestId('compose-history-hint').waitFor()
  // Jump back to latest
  await overview.getByTestId('ku-back-to-latest').click()
  assert.match(await overview.innerText(), /只审核学生/u)

  // Two-step Escape: #1 collapses recent drawer + focuses grab, #2 returns to full chat + restores focus
  await page.keyboard.press('Escape')
  assert.equal(await page.getByTestId('recent-chat-log').count(), 0)
  assert.equal(await overview.isVisible(), true)
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'recent-chat-toggle')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[data-testid="project-understanding-view"]'))

  // Step 5: Reload persists all 3 distinct V2 turns (turn-v2, turn-v2-disc1, and the new turn 4)
  await page.reload()
  await page.getByTestId('understanding-pill-current').waitFor()
  assert.equal(await page.getByTestId('understanding-pill-v1').count(), 1)
  assert.equal(await page.getByTestId('understanding-pill-v2').count(), 1)
  assert.equal(await page.getByTestId('understanding-pill-turn-turn-v2-disc1').count(), 1)
  await page.getByTestId('understanding-pill-turn-turn-v2-disc1').locator('button.kup-bar').click()
  assert.match(await overview.innerText(), /师生都要审核讨论/u)
  // Switch to Project A -> closes understanding cleanly with zero leakage
  await page.locator(`button.project-item-btn[data-project-id="${clarifyProject.id}"]`).click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="project-understanding-view"]'))
  assert.match(await page.getByTestId('understanding-pill-current').innerText(), /讨论中/u)
  assert.deepEqual(errors, [])
  t.diagnostic(`Chrome ${browser.version()} · Batch 1 full middle-column understanding verified · modelCalls=${modelCalls}`)
})

test('multi-stage turn updates Project Understanding mid-turn while UI generation is paused, without breaking composer, actor, or live iframe', { timeout: 120_000 }, async t => {
  const { openKernel } = await import('../../kernel/runtime/runtime.mjs')
  const { startTrial } = await import('../../kernel/gen/change.mjs')
  const { example } = await import('../../kernel/test/example.mjs')
  const { deriveFallbackPresentation } = await import('../../kernel/dsl/presentation.mjs')
  const { renderPresentationHtml } = await import('../../kernel/render/index.mjs')

  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u5-midturn-'))
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const html = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')

  let releaseUi
  const uiPaused = new Promise(resolve => { releaseUi = resolve })
  let uiEnteredResolve
  const uiEntered = new Promise(resolve => { uiEnteredResolve = resolve })
  let modelCalls = 0
  const c1 = example()
  c1.queries[0].fields = ['_id', 'qty']
  c1.scenarios = [{
    id: 'baseline', sources: ['request'],
    steps: [
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
      { actor: { id: 'a', roles: ['member'] }, query: 'own', expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    ],
  }]
  const c2 = structuredClone(c1)
  c2.invariants[0].check[1][2][2] = 12
  c2.sources.push({ id: 's_mid', text: '把数量上限改为 12，只审核学生的新留言。' })
  c2.invariants[0].sources.push('s_mid')
  c2.scenarios.push({
    id: 'allow_11', sources: ['s_mid'],
    steps: [
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 11 }, expect: { status: 'ok', id: 1 } },
      { actor: { id: 'a', roles: ['member'] }, command: 'create', input: { qty: 13 }, expect: { status: 'denied', code: 'INVARIANT', ruleId: 'bound' } },
    ],
  })
  const p2 = deriveFallbackPresentation(c2, {})
  const seenCalls = []
  const modelClient = {
    async chat(messages) {
      modelCalls += 1
      const sys = String(messages[0]?.content || '')
      const data = JSON.parse(messages.at(-1).content)
      seenCalls.push({ n: modelCalls, keys: Object.keys(data), failure: data.failure, sysHead: sys.slice(0, 60) })
      if (data.sources) {
        return {
          content: JSON.stringify({
            actors: { a: { roles: ['member'] } },
            scenarios: [{
              id: 'check_limit_12',
              sources: [data.sources.at(-1).id],
              steps: [
                { actor: 'a', command: 'create', input: { qty: 11 }, expect: { id: 1 } },
                { actor: 'a', command: 'create', input: { qty: -1 }, expect: { reject: 'TYPE' } },
                { actor: 'a', query: 'own', expect: { rows: [{ _id: 1, qty: 11 }] } },
              ],
            }],
          }),
          usage: { total_tokens: 20 },
        }
      }
      if (/Presentation|aisep-p\/1|界面 DSL|previousPresentation|<!doctype html>/iu.test(sys) || data.previousPresentation || data.direction || (data.contract && !data.previous)) {
        uiEnteredResolve?.()
        await uiPaused
        return { content: JSON.stringify(p2), usage: { total_tokens: 20 } }
      }
      if (/triage|分诊/iu.test(sys)) {
        return { content: JSON.stringify({ route: 'local', needClarification: false, needPlan: false }), usage: { total_tokens: 10 } }
      }
      return {
        content: JSON.stringify({
          turn: { reply: '明白，老师发的直接公开，只审核学生的新留言并放宽上限至 12。', view: true },
          contract: c2,
        }),
        usage: { total_tokens: 30 },
      }
    },
  }

  const app = studioKernel({
    options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {}, newTrialBackend: 'kernel', orchestration: true,
      enableTitleGeneration: false },
    modelClient,
  })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  let browser
  t.after(async () => { releaseUi?.(); await browser?.close(); await app.close(); await new Promise(done => server.close(done)); temp.remove() })
  const origin = `http://127.0.0.1:${server.address().port}`

  const { project: boardProject } = await postJson(origin + '/api/projects', { title: '多阶段中段理解验收' }).then(r => r.json())
  const { project: otherProject } = await postJson(origin + '/api/projects', { title: '对照项目C' }).then(r => r.json())
  const boardDir = join(temp.path, 'projects', boardProject.id, 'kernel')
  mkdirSync(boardDir, { recursive: true })
  const boardFile = join(boardDir, 'working.sqlite')
  const p1 = deriveFallbackPresentation(c1, {})
  openKernel(c1, { filename: boardFile }).close()
  startTrial(boardFile, { contract: c1, presentation: p1, html: renderPresentationHtml({ contract: c1, presentation: p1 }) })
  writeFileSync(join(boardDir, 'conversation.json'), JSON.stringify({
    authoring: 'rdl',
    turns: [{
      requestId: 'turn-v1', initial: true, intent: 'requirements', status: 'prototype',
      text: '建立基础记录', result: { title: '首版' },
      understanding: { requestId: 'turn-v1', version: 1, baseVersion: null, phase: 'adopted', topic: '首版基础规则', summary: '已建立 V1。', facts: ['建立基础记录'], hasSpec: true, specRevision: 1 },
    }],
  }, null, 2))

  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(15_000)

  await page.goto(`${origin}/?project=${boardProject.id}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.locator('input, button').first().waitFor()
  const iframeEl = page.locator('iframe[data-kernel-frame]')
  await iframeEl.evaluate(el => { el.dataset.b1Live = 'same-instance' })
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.waitFor()

  const actor = await page.getByTestId('kernel-actor').inputValue()
  const composer = page.getByRole('textbox', { name: '对话', exact: true })
  await composer.fill('把数量上限改为 12，只审核学生的新留言。')
  const convDone = page.waitForResponse(res => res.request().method() === 'POST' && res.url().includes('/requirement-space/conversation'), { timeout: 30_000 })
  await page.getByRole('button', { name: '发送', exact: true }).click()

  try {
    await Promise.race([
      uiEntered,
      convDone.then(async r => { throw new Error(`conv finished early with ${r.status()}: ${await r.text()} · seen=${JSON.stringify(seenCalls)}`) }),
    ])
    await overview.getByText(/只审核学生/u).first().waitFor({ state: 'visible', timeout: 10_000 })
    assert.equal(await page.locator('.composer textarea').count(), 1)
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), actor)
    assert.equal(await iframeEl.getAttribute('data-b1-live'), 'same-instance')
  } finally {
    releaseUi()
  }
  const convRes = await convDone
  assert.equal(convRes.status(), 200, `${await convRes.text()} · seen=${JSON.stringify(seenCalls)}`)
  // After completion, interim banner clears cleanly and official snapshot converges
  await page.waitForFunction(() => !document.querySelector('[data-testid="ku-interim-understanding"]'))
  assert.equal(await overview.isVisible(), true)
  assert.equal(await page.locator('.composer textarea').count(), 1)
  // Switch to another project -> zero leakage
  await page.locator(`button.project-item-btn[data-project-id="${otherProject.id}"]`).click()
  await page.waitForFunction(() => !document.querySelector('[data-testid="project-understanding-view"]'))
  assert.equal(await page.getByTestId('ku-interim-understanding').count(), 0)
  assert.deepEqual(errors, [])
  t.diagnostic(`Chrome ${browser.version()} · mid-turn progressive understanding verified (${modelCalls} stubbed calls, 0 extra progress calls)`)
})
