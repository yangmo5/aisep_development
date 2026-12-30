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
