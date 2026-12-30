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
const source = resolve(studio, '../../tmp/goal-20261230/board-round3/studio/projects/p_20261229_758d69')
const evidence = process.env.AISEP_U4_EVIDENCE
const hashFiles = (root, dir = root) => readdirSync(dir, { withFileTypes: true }).flatMap(item => {
  const file = join(dir, item.name)
  return item.isDirectory() ? hashFiles(root, file)
    : [[relative(root, file), createHash('sha256').update(readFileSync(file)).digest('hex')]]
}).sort(([a], [b]) => a.localeCompare(b))

test('archived failed round keeps the adopted title and exposes a working-version link', { timeout: 120_000 }, async t => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u4-version-'))
  if (evidence) mkdirSync(evidence, { recursive: true })
  const sourceHashes = hashFiles(source)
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
  const { project } = await postJson(origin + '/api/projects', { title: 'U4 isolated copy' }).then(response => response.json())
  const target = join(temp.path, 'projects', project.id)
  cpSync(source, target, { recursive: true, filter: file => file === source ||
    (basename(file) !== 'project.json' && !/\.sqlite(?:-wal|-shm)?$/u.test(file)) })
  const databases = sourceHashes.map(([name]) => name).filter(name => name.endsWith('.sqlite'))
  for (const name of databases) {
    const destination = join(target, name); mkdirSync(dirname(destination), { recursive: true })
    const db = new DatabaseSync(join(source, name), { readOnly: true })
    try { await backup(db, destination) } finally { db.close() }
    const copy = new DatabaseSync(destination, { readOnly: true })
    try { assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check, 'ok') } finally { copy.close() }
  }
  const sourceProject = JSON.parse(readFileSync(join(source, 'project.json'), 'utf8'))
  writeFileSync(join(target, 'project.json'), JSON.stringify({ ...sourceProject, id: project.id }, null, 2))
  const endpoint = `${origin}/api/projects/${project.id}/requirement-space`
  const workbench = (await (await fetch(endpoint + '/workbench')).json()).kernel
  const conversation = await (await fetch(endpoint + '/conversation')).json()
  const listed = (await (await fetch(origin + '/api/projects')).json()).projects.find(item => item.id === project.id)
  assert.equal(workbench.current.number, 2)
  assert.equal(conversation.projectTitle, '轻量留言板')
  assert.equal(listed.title, conversation.projectTitle)
  assert.equal(sourceProject.title, '班级留言板与老师审核')
  const runs = (await (await fetch(endpoint + '/conversation?orchestration=1')).json()).runs
  const failure = runs.find(run => run.status === 'failed' && run.baseRevision === 2)
  assert.ok(failure)
  assert.equal(failure.baseHash, workbench.working.hash)
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15_000)
  await page.goto(`${origin}/?project=${project.id}`)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.getByRole('heading', { name: '轻量留言板' }).waitFor()
  assert.match(await overview.innerText(), /当前工作版 V2/u)
  assert.doesNotMatch(await overview.innerText(), /班级留言板与老师审核/u)
  if (evidence) await page.screenshot({ path: join(evidence, '10-board-round3-current-1440.png') })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`${origin}/?project=${project.id}&view=collaboration&run=${failure.id}`)
  await page.getByText('BUSINESS_REGRESSION').first().waitFor()
  await page.getByRole('tab', { name: '规格', exact: true }).click()
  await page.getByText('这次请求没有生成规格，工作版保留在 V2。').waitFor()
  if (evidence) await page.screenshot({ path: join(evidence, '11-board-round3-failed-1280.png') })
  await page.getByRole('button', { name: '查看当前工作版 V2' }).click()
  await page.getByRole('region', { name: '本轮请求与依据' }).waitFor()
  assert.match(await page.getByLabel('查看的版本').inputValue(), /97ac013f/u)
  if (evidence) await page.screenshot({ path: join(evidence, '12-board-round3-returned-1280.png') })
  await page.reload()
  await page.getByRole('tab', { name: '规格', exact: true }).click()
  const afterReload = await (await fetch(endpoint + '/conversation')).json()
  assert.equal(afterReload.projectTitle, '轻量留言板')
  assert.equal((await (await fetch(endpoint + '/workbench')).json()).kernel.current.number, 2)
  assert.equal(modelCalls, 0); assert.equal(titleCalls, 0); assert.deepEqual(errors, [])
  assert.deepEqual(hashFiles(source), sourceHashes, 'source archive must remain unchanged')
  if (evidence) writeFileSync(join(evidence, 'board-round3-version-facts.json'), JSON.stringify({
    originalTitle: sourceProject.title, displayedTitle: conversation.projectTitle, current: workbench.current.number,
    failedRun: failure.id, baseRevision: failure.baseRevision, baseHash: failure.baseHash,
    sqliteBackups: databases, sourceHashes, modelCalls, titleCalls, errors,
  }, null, 2))
})
