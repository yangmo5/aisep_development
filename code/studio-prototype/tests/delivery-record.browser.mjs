import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { exportCurrent, ids, journal, postJson, previewChain, seedLibrary, startPackage } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const evidence = process.env.AISEP_DELIVERY_EVIDENCE
const tempRoot = process.env.AISEP_DELIVERY_TEMP || tmpdir()

async function workspace(dataRoot) {
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true, minify:true,
    outdir:'assets', platform:'browser', write:false, loader:{ '.woff2':'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let calls = 0
  const app = studioKernel({ options:{ dataRoot, engine:'v2', loadEnv:false, env:{}, newTrialBackend:'kernel', port:0 },
    modelClient:{ async chat() { calls++; throw Error('Unexpected model request') } } })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type':'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type':path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { url:`http://127.0.0.1:${server.address().port}`, calls:() => calls, async [Symbol.asyncDispose]() {
    await app.close()
    await new Promise((done, fail) => server.close(error => error ? fail(error) : done()))
  } }
}

function run(directory, args, { status = 0, input } = {}) {
  const result = spawnSync(process.execPath, args, { cwd:directory, encoding:'utf8', timeout:30_000,
    windowsHide:true, input, env:{ ...process.env, NODE_PATH:'', NODE_OPTIONS:'--disable-warning=ExperimentalWarning' } })
  assert.ifError(result.error)
  assert.equal(result.status, status, result.stderr)
  return status ? result.stderr : result.stdout
}

async function formalSession(url, login, password) {
  assert.equal((await fetch(url + '/api/q/own')).status, 401)
  const response = await postJson(url + '/api/login', { login, password })
  assert.equal(response.status, 200)
  const headers = { cookie:response.headers.get('set-cookie').split(';')[0], 'content-type':'application/json' }
  return {
    async rows() {
      const response = await fetch(url + '/api/q/own', { headers })
      assert.equal(response.status, 200)
      return (await response.json()).rows.map(row => [row._id, row.qty])
    },
    async create(qty) {
      const response = await fetch(url + '/api/cmd/create', { method:'POST', headers, body:JSON.stringify({qty}) })
      assert.equal(response.status, 200)
    },
  }
}

test('Chrome follows a preview, export, rehearsal, refusal and successful cutover by exact bundle', { timeout:120_000 }, async t => {
  mkdirSync(tempRoot, { recursive:true })
  if (evidence) mkdirSync(evidence, { recursive:true })
  using temp = mkdtempDisposableSync(join(tempRoot, 'delivery-chrome-'))
  await using server = await workspace(temp.path)
  const { project } = await postJson(server.url + '/api/projects', { title:'用品登记 · 交付核对' }).then(res => res.json())
  const endpoints = `${server.url}/api/projects/${project.id}/requirement-space`
  const fixture = seedLibrary(join(temp.path, 'projects', project.id))
  const first = await exportCurrent(endpoints, postJson)
  const [draft] = previewChain(fixture)
  journal(fixture, { preview:[{ ...draft, token:randomUUID(), preserveRows:true }] })
  const login = 'test-formal-user'
  const password = randomBytes(16).toString('hex')
  run(first.directory, ['app/cli.mjs','add',login,'member'], {input:password + '\n'})
  const firstAcceptance = JSON.parse(run(first.directory, ['tests/acceptance.mjs']))
  {
    await using standalone = await startPackage(first.directory)
    const client = await formalSession(standalone.address, login, password)
    assert.deepEqual(await client.rows(), [])
    await client.create(2)
    assert.deepEqual(await client.rows(), [[1,2]])
  }

  const browser = await chromium.launch({ channel:'chrome', headless:true,
    args:['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport:{ width:1440, height:900 }, locale:'zh-CN', colorScheme:'light', serviceWorkers:'block' })
  await context.route('**/*', route => new URL(route.request().url()).origin === server.url ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const writes = [], reviews = [], errors = [], screenshots = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/__build') || (request.method() !== 'GET' && pathname.startsWith('/api/'))) {
      const body = pathname.endsWith('/kernel') ? request.postDataJSON() : null
      if (body?.method === 'export' && body.reviewOnly) { reviews.push(body); return }
      const method = body?.method ?? pathname
      if (!['caps','query','draftReceipts'].includes(method)) writes.push(method)
    }
  })
  async function shot(name) {
    if (!evidence) return
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path:join(evidence, name), animations:'disabled' })
    screenshots.push(name)
  }
  const tab = name => page.getByRole('tab', { name, exact:true })
  const delivery = page.getByRole('region', { name:'代码与交付', exact:true })
  const generate = page.getByRole('button', { name:'生成应用', exact:true })
  const revision = delivery.getByLabel('文件修订')
  const refresh = () => delivery.getByRole('button', { name:'刷新交付记录', exact:true }).click()
  const listing = async () => (await fetch(endpoints + '/kernel?view=sources')).json()
  const card = (panel, id) => panel.locator(`[data-release-id="${id}"]`)
  const cell = (packageCard, check) => packageCard.locator(`summary [data-check="${check}"]`)
  const oldFile = join(first.directory, 'data', 'app.sqlite')
  const oldId = basename(first.directory)

  await page.goto(`${server.url}/?qa&project=${project.id}`)
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name:'关闭设置' }).click()
  await tab('交付').press('Enter')
  await delivery.getByText('未采用的预览暂不能导出。', { exact:true }).waitFor()
  assert.equal(await revision.inputValue(), ids.firstPreview)
  assert.ok(await generate.isDisabled())
  assert.equal(await cell(card(delivery,oldId),'acceptance').count(), 0)
  await shot('01-preview-1440-zh.png')

  await tab('原型').click()
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state:'hidden' })
  await tab('交付').click()
  await delivery.getByText('所选修订暂无匹配的本机导出包。', { exact:true }).waitFor()
  await generate.click()
  let review = page.getByTestId('kernel-export-review')
  await review.getByRole('heading',{ name:'生成应用 · V2', exact:true }).waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await review.isHidden())
  assert.deepEqual(writes, ['adopt'])
  await generate.click()
  const posted = page.waitForResponse(res => res.request().method() === 'POST' && res.request().postDataJSON()?.method === 'export' && !res.request().postDataJSON()?.reviewOnly)
  await review.getByTestId('kernel-export-confirm').click()
  const exported = await posted
  assert.equal(exported.status(), 200)
  const next = await exported.json()
  const nextId = basename(next.directory)
  const nextFile = join(next.directory,'data','app.sqlite')
  await review.getByRole('heading',{ name:'应用已生成 · V2' }).waitFor()
  await review.getByRole('button',{ name:'返回原型', exact:true }).click()
  await refresh()
  await cell(card(delivery,nextId),'acceptance').waitFor()
  assert.equal(await cell(card(delivery,nextId),'acceptance').getAttribute('data-status'), 'passed')
  await card(delivery,nextId).getByTestId('developer-delivery-evidence').getByText('未建立独立性').waitFor()
  assert.equal(await cell(card(delivery,nextId),'startup').getAttribute('data-status'), 'unrecorded')
  assert.equal(existsSync(nextFile), false)
  assert.equal((await listing()).releases.find(item => item.id === nextId).matches, true)
  await shot('02-export-only-1440-zh.png')

  const nextAcceptance = JSON.parse(run(next.directory, ['tests/acceptance.mjs']))
  const preview = JSON.parse(run(next.directory, ['app/cli.mjs','preview',first.directory]))
  {
    await using standalone = await startPackage(first.directory)
    const client = await formalSession(standalone.address, login, password)
    await client.create(3)
  }
  const oldBytes = readFileSync(oldFile)
  const refused = JSON.parse(run(next.directory, ['app/cli.mjs','upgrade',first.directory,preview.proof], {status:1}))
  assert.equal(refused.code,'STALE')
  assert.deepEqual(readFileSync(oldFile),oldBytes)
  assert.equal(existsSync(nextFile),false)
  await refresh()
  const nextCard = card(delivery,nextId)
  await nextCard.locator('[data-check="migrationUpgrade"][data-status="failed"]').waitFor()
  if (await nextCard.locator(':scope > details').getAttribute('open') === null) await nextCard.locator(':scope > details > summary').click()
  await nextCard.getByText('1 条记录 · 1 个账号', { exact:true }).waitFor()
  assert.ok(await nextCard.getByText(`契约 ${nextAcceptance.scenarios} 案 · ${nextAcceptance.steps} 步`, { exact:true }).isVisible())
  assert.ok(await nextCard.getByText('附加预期 1 案 · 2 步，独立性未知', { exact:true }).isVisible())
  assert.ok(await nextCard.getByText('STALE', { exact:true }).isVisible())
  assert.ok(await nextCard.getByText('原库在核对期间发生变化。', { exact:true }).isVisible())
  await shot('03-rehearsal-and-refusal-1440-zh.png')

  const latest = JSON.parse(run(next.directory, ['app/cli.mjs','preview',first.directory]))
  const cutover = JSON.parse(run(next.directory, ['app/cli.mjs','upgrade',first.directory,latest.proof]))
  assert.equal(cutover.stats.accounts, 1)
  assert.deepEqual(cutover.stats.rows, {item:2})
  assert.deepEqual(readFileSync(oldFile),oldBytes)
  assert.deepEqual(readFileSync(join(next.directory,cutover.backup)),oldBytes)
  const beforeStart = (await listing()).releases.find(item => item.id === nextId)
  assert.equal(beforeStart.checks.startup,undefined)
  await using standalone = await startPackage(next.directory)
  const client = await formalSession(standalone.address,login,password)
  assert.deepEqual(await client.rows(),[[1,2],[2,3]])
  await page.setViewportSize({ width:1280, height:800 })
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name:'外观与语言' }).click()
  await page.getByRole('button', { name:'English', exact:true }).click()
  await page.getByRole('button', { name:'Close settings' }).click()
  const english = page.getByRole('region',{ name:'Code and delivery', exact:true })
  await english.getByRole('button',{ name:'Refresh delivery records', exact:true }).press('Enter')
  const switched = card(english,nextId)
  await switched.locator('[data-check="migrationUpgrade"][data-status="passed"]').waitFor()
  assert.equal(await cell(switched,'startup').getAttribute('data-status'),'passed')
  if (await switched.locator(':scope > details').getAttribute('open') === null) await switched.locator(':scope > details > summary').press('Enter')
  assert.ok(await switched.getByText('2 rows · 1 account',{exact:true}).last().isVisible())
  assert.ok(await switched.getByText('V1 → V2', {exact:true}).last().isVisible())
  await shot('04-cutover-1280-en.png')
  if (await switched.locator(':scope > details').getAttribute('open') !== null) await switched.locator(':scope > details > summary').press('Enter')
  await english.getByLabel('Source revision').selectOption(ids.adopted)
  await english.locator('.kl-revision').getByText('History · V1',{exact:true}).waitFor()
  assert.equal(await cell(card(english,oldId),'migrationUpgrade').getAttribute('data-status'),'unrecorded')
  assert.equal(await cell(card(english,nextId),'migrationUpgrade').count(),0)
  await shot('05-history-v1-1280-en.png')
  await english.getByRole('button',{ name:'Follow current workspace revision', exact:true }).click()
  await english.getByRole('button',{ name:'Compare previous revision', exact:true }).click()
  await english.getByLabel('Previous source').waitFor()
  const layout = await english.evaluate(el => ({ panel:el.clientWidth, panelScroll:el.scrollWidth,
    page:document.documentElement.clientWidth, pageScroll:document.documentElement.scrollWidth }))
  assert.equal(layout.panel,layout.panelScroll)
  assert.equal(layout.page,layout.pageScroll)
  assert.deepEqual(writes,['adopt','export'])
  assert.equal(reviews.length, 3)
  assert.deepEqual(errors,[])
  assert.equal(server.calls(),0)
  if (evidence) writeFileSync(join(evidence,'chrome-delivery.json'),JSON.stringify({ browser:browser.version(),
    automated:true, isolated:true, modelCalls:server.calls(), writes, errors, layout, screenshots,
    versions:[{ number:1, releaseHash:first.releaseHash, acceptance:firstAcceptance.passed },
      { number:2, releaseHash:next.releaseHash, acceptance:nextAcceptance.passed, rehearsalRows:2,
        refused:refused.code, cutoverRows:2, retainedAccounts:1, sourceAndBackupIdentical:true, startup:true }],
  }, null, 2) + '\n')
})
