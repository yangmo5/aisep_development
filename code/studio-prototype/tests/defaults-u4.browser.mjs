import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { createKernelTrial } from '../../server/core/kernel-trial.mjs'
import { alice, bob, example } from '../../kernel/test/example.mjs'
import { postJson } from '../../kernel/test/kernel-library-fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const evidence = process.env.AISEP_U4_EVIDENCE
const original = '记录每件物品数量并按使用者查看。'
const answer = '每人只看自己的记录。'
const firstDefault = { id: 'order', label: '列表按编号排列', summary: '新列表按 _id 升序展示。', ruleRefs: [] }
const secondDefault = { id: 'empty', label: '空值建议', summary: '空输入需要核对。', ruleRefs: ['commands.create'] }
const addedDefault = { id: 'discarded', label: '放弃的附加建议', summary: '该建议只存在于放弃的预览。', ruleRefs: ['invariants.bound'] }
const revisedDefault = { ...secondDefault, label: '改口后的空值建议', summary: '改口后的建议仍需核对。' }
const html = `<!doctype html><html lang="zh"><head><title>物品登记</title></head><body><main>
<h1>物品登记</h1><form data-aisep-command="create"><label>数量<input name="qty" data-aisep-input="qty" type="number"></label><button>保存</button></form>
<ul data-aisep-query="own"></ul><script>async function show(){const r=await aisep.query('own');document.querySelector('ul').replaceChildren(...(r.rows||[]).map(row=>{const li=document.createElement('li');li.dataset.aisepEntity='item';li.dataset.aisepId=row._id;li.textContent=row.qty;return li}))}document.querySelector('form').onsubmit=async e=>{e.preventDefault();await aisep.command('create',{qty:Number(e.target.qty.value)});await show()};show()</script>
</main></body></html>`
const sourceBoard = resolve(studio, '../../tmp/goal-20261230/board-round2/studio/projects/p_20261229_758d69')
function fileHashes(root, path = root) {
  return readdirSync(path, { withFileTypes: true }).flatMap(entry => {
    const name = join(path, entry.name)
    return entry.isDirectory() ? fileHashes(root, name) : [[relative(root, name), createHash('sha256').update(readFileSync(name)).digest('hex')]]
  }).sort(([a], [b]) => a.localeCompare(b))
}

function contract(limit = 10) {
  const value = example()
  value.sources = [{ id: 'request', text: original }, { id: 'answer', text: answer }]
  value.queries[0].fields = ['_id', 'qty']
  value.invariants[0].check[1][2][2] = limit
  value.scenarios = [{ id: 'baseline', sources: ['request'], steps: [
    { actor: alice, command: 'create', input: { qty: 2 }, expect: { status: 'ok', id: 1 } },
    { actor: alice, query: 'own', id: 1, expect: { status: 'ok', rows: [{ _id: 1, qty: 2 }] } },
    { actor: bob, query: 'own', expect: { status: 'ok', rows: [] } },
  ] }]
  return value
}

test('U4 HTTP and Chrome keep adopted, discarded, historic and review evidence apart', { timeout: 180_000 }, async t => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-u4-'))
  if (evidence) mkdirSync(evidence, { recursive: true })
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  let phase = 'first', calls = [], direct
  const modelClient = { async chat(messages) {
    const data = JSON.parse(messages.at(-1).content)
    let kind, value
    if (data.draft !== undefined) {
      kind = 'review'
      value = { brief: '记录物品数量，并查看允许的记录。', evidence: [original], removed: [],
        decisions: [{ text: '每个人可以看到谁的记录？', options: [answer, '所有人的记录。'], reason: '只显示本人记录便于区分。' }],
        aiDefaults: [firstDefault] }
    } else if (data.sources) {
      kind = 'expectation'
      value = { scenarios: contract().scenarios.map(s => ({ ...s, sources: [data.sources[0].id] })) }
    } else if (data.direction || data.request || (data.contract && !data.previous && !data.brief)) {
      kind = 'ui'; value = html
    } else if (phase === 'first') {
      kind = 'draft'; value = '# 物品登记\n记录数量。\n@ 物品'
    } else {
      kind = 'contract'
      const limit = phase === 'initial' ? 10 : phase === 'add' ? 11 : phase === 'revoke' ? 12 : 13
      const aiDefaults = phase === 'initial' ? [secondDefault] : phase === 'add' ? [addedDefault]
        : phase === 'revised' ? [revisedDefault] : []
      const candidate = data.previous?.contract ? structuredClone(data.previous.contract) : contract(limit)
      candidate.invariants[0].check[1][2][2] = limit
      if (data.previous?.contract && data.text) {
        const source = `change_${phase}`
        candidate.sources.push({ id: source, text: data.text })
        candidate.invariants[0].sources.push(source)
      }
      value = { contract: candidate, aiDefaults }
    }
    calls.push({ phase, kind, keys: Object.keys(data), ...(data.failure && { failure: data.failure }) })
    return { content: typeof value === 'string' ? value : JSON.stringify(value), usage: { total_tokens: 1 } }
  } }
  const appOptions = { options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {},
    newTrialBackend: 'kernel', kernelAuthoring: 'rdl', enableTitleGeneration: false, port: 0 }, modelClient }
  let app = studioKernel(appOptions)
  const server = createServer(async (req, res) => {
    if (req.url === '/__u4/initial' && req.method === 'POST') {
      let raw = ''; for await (const chunk of req) raw += chunk
      try {
        const body = JSON.parse(raw)
        const result = await direct.submit(body)
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result))
      } catch (error) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: error.code, message: error.message })) }
      return
    }
    app.handler(req, res, () => {
      const path = new URL(req.url, 'http://localhost').pathname
      if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
      if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
      res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
    })
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  assert.notEqual(server.address().port, 4761)
  const created = await postJson(origin + '/api/projects', { title: '合成暂定事项对照' }).then(r => r.json())
  const id = created.project.id, endpoint = `${origin}/api/projects/${id}/requirement-space`
  direct = createKernelTrial(join(temp.path, 'projects', id), { designReview: true, modelClient, inspect: async () => ({ controls: [] }) })
  const initialPost = async body => {
    const response = await postJson(origin + '/__u4/initial', body)
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  let browser
  t.after(async () => { direct?.close(); await browser?.close(); await app.close(); await new Promise(done => server.close(done));
    if (evidence) writeFileSync(join(evidence, 'stub-calls.json'), JSON.stringify(calls, null, 2));
    if (process.env.AISEP_U4_KEEP) process.stderr.write(`U4 isolated fixture: ${temp.path}\n`); else temp.remove() })
  const first = await initialPost({ requestId: 'first', text: original })
  assert.equal(first.status, 'clarification')
  assert.equal(first.result.aiDefaults[0].id, 'order')
  phase = 'initial'
  const card = first.result.intake
  const built = await initialPost({ requestId: 'answer', intent: 'confirm-intake', intakeRequestId: card.requestId,
    intakeHash: card.hash, answers: [{ questionId: card.questions[0].id, text: answer }] })
  assert.equal(built.status, 'prototype')
  assert.deepEqual(built.result.aiDefaults.map(item => item.id).sort(), ['empty', 'order'])
  direct.close(); direct = null

  const get = async () => (await (await fetch(endpoint + '/workbench')).json()).kernel
  const action = async (method, extra = {}) => {
    const snap = await get()
    const response = await postJson(endpoint + '/kernel', { method, session: snap.session,
      ...(snap.preview && { previewRequestId: snap.preview.request }), ...extra })
    assert.equal(response.status, 200, `${await response.clone().text()}\n${JSON.stringify(calls)}`)
    return response.json()
  }
  const change = async (requestId, text) => {
    const snap = await get()
    const response = await postJson(endpoint + '/conversation', { requestId, text, session: snap.session,
      ...(snap.preview && { previewRequestId: snap.preview.request }) })
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const ids = items => items.map(item => item.id).sort()
  assert.deepEqual(ids((await get()).current.aiDefaults), ['empty', 'order'])
  let state = await get()
  const firstReview = (await action('export', { reviewOnly: true, confirmed: true, number: state.current.number, hash: state.working.hash })).deliveryReview
  const staleApproval = { confirmed: true, version: firstReview.version, hash: firstReview.hash,
    reviewDigest: firstReview.digest, reviewedIds: ids(firstReview.items) }
  phase = 'add'; await change('discard-add', '把数量上限改为十一。')
  state = await get()
  assert.deepEqual(ids(state.preview.aiDefaults), ['discarded', 'empty', 'order'])
  await app.close(); app = studioKernel(appOptions)
  state = await get()
  assert.deepEqual(ids(state.preview.aiDefaults), ['discarded', 'empty', 'order'], 'the same preview is restored after a service restart')
  const whilePreview = await postJson(endpoint + '/kernel', { method: 'export', reviewOnly: true, confirmed: true,
    session: state.session, number: state.current.number, hash: state.working.hash })
  assert.equal(whilePreview.status, 409)
  assert.equal((await whilePreview.json()).error, 'PREVIEW_ACTIVE')
  await action('discard')
  assert.deepEqual(ids((await get()).current.aiDefaults), ['empty', 'order'])
  state = await get()
  assert.equal((await action('export', { reviewOnly: true, confirmed: true, number: state.current.number,
    hash: state.working.hash })).deliveryReview.digest, firstReview.digest, 'discarding a preview does not change the current review')
  phase = 'revoke'
  const revoke = await postJson(`${origin}/api/kernel/${id}/revoke-default`, { defaultId: 'empty' })
  assert.equal(revoke.status, 200, await revoke.clone().text())
  state = await get()
  assert.equal(state.preview.aiDefaults.find(item => item.id === 'empty').revocationRequested, true)
  await action('discard')
  state = await get()
  assert.equal(state.current.aiDefaults.find(item => item.id === 'empty').revocationRequested, undefined)
  phase = 'revised'; await change('adopt-revised', '把数量上限改为十三并修改建议。')
  await action('adopt')
  state = await get()
  assert.equal(state.current.number, 2)
  assert.equal(state.current.aiDefaults.find(item => item.id === 'empty').label, revisedDefault.label)
  assert.equal(state.history[0].aiDefaults.find(item => item.id === 'empty').label, secondDefault.label)
  assert.ok(state.current.aiDefaults.find(item => item.id === 'empty').previousSuggestions.length)
  const stale = await postJson(endpoint + '/kernel', { method: 'export', confirmed: true, defaultsApproval: staleApproval,
    session: state.session, number: state.current.number, hash: state.working.hash })
  assert.equal(stale.status, 409)
  assert.equal((await stale.json()).error, 'EXPORT_DEFAULT_REVIEW_REQUIRED')
  const review = await action('export', { reviewOnly: true, confirmed: true, number: state.current.number, hash: state.working.hash })
  assert.deepEqual(ids(review.deliveryReview.items), ['empty', 'order'])
  assert.ok(review.deliveryReview.items.every(item => item.applicability === 'unknown'))
  const beforeBrowserCalls = calls.length

  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(15000)
  await page.goto(`${origin}/?project=${id}`)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  const overview = page.getByTestId('project-understanding-view')
  await overview.locator('.ku-defaults summary').click()
  await overview.getByText(revisedDefault.label, { exact: true }).waitFor()
  assert.match(await overview.innerText(), /建议是否落实尚待核对/u)
  assert.doesNotMatch(await overview.innerText(), /放弃的附加建议/u)
  if (evidence) await page.screenshot({ path: join(evidence, '01-current-1440.png') })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByRole('button', { name: '生成应用', exact: true }).click()
  const dialog = page.getByTestId('kernel-export-review')
  await dialog.getByText(revisedDefault.label, { exact: true }).waitFor()
  assert.equal(await dialog.getByTestId('kernel-export-defaults-approval').isChecked(), false)
  assert.equal(await dialog.getByTestId('kernel-export-confirm').isDisabled(), true)
  assert.doesNotMatch(await dialog.innerText(), /放弃的附加建议/u)
  if (evidence) await page.screenshot({ path: join(evidence, '02-delivery-review-1440.png') })
  await dialog.getByRole('button', { name: '返回原型' }).click()
  await page.reload()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.locator('.ku-defaults summary').click()
  await overview.getByText(revisedDefault.label, { exact: true }).waitFor()
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByTestId('understanding-pill-v1').locator('button.kup-bar').click()
  await overview.locator('.ku-defaults summary').click()
  await overview.getByText(secondDefault.label, { exact: true }).waitFor()
  assert.doesNotMatch(await overview.innerText(), /改口后的空值建议|放弃的附加建议/u)
  assert.equal(await overview.getByRole('button', { name: '请求关闭' }).count(), 0)
  if (evidence) await page.screenshot({ path: join(evidence, '03-history-1280.png') })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  await page.getByRole('tab', { name: '规格', exact: true }).click()
  const developerDefaults = page.getByTestId('developer-provisional-defaults')
  await developerDefaults.locator('summary').click()
  await developerDefaults.getByText(revisedDefault.label, { exact: false }).waitFor()
  assert.doesNotMatch(await developerDefaults.innerText(), /放弃的附加建议/u)
  assert.match(await developerDefaults.innerText(), /是否落实待核对/u)
  if (evidence) await page.screenshot({ path: join(evidence, '04-developer-1280.png') })

  // Copy the real-model board archive into a fresh project. Database copies use
  // SQLite backup; the original is opened read-only and hashed before/after.
  assert.ok(existsSync(sourceBoard), 'the archived board source is required for this comparison')
  const sourceBefore = fileHashes(sourceBoard)
  const board = (await postJson(origin + '/api/projects', { title: '留言板存档隔离副本' }).then(r => r.json())).project
  const boardCopy = join(temp.path, 'projects', board.id)
  cpSync(sourceBoard, boardCopy, { recursive: true, filter: path => path === sourceBoard ||
    (basename(path) !== 'project.json' && !/\.sqlite(?:-wal|-shm)?$/u.test(path)) })
  const databases = sourceBefore.map(([path]) => path).filter(path => path.endsWith('.sqlite'))
  for (const path of databases) {
    const destination = join(boardCopy, path); mkdirSync(dirname(destination), { recursive: true })
    const source = new DatabaseSync(join(sourceBoard, path), { readOnly: true })
    try { await backup(source, destination) } finally { source.close() }
    const copy = new DatabaseSync(destination, { readOnly: true })
    try { assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check, 'ok') } finally { copy.close() }
  }
  const boardEndpoint = `${origin}/api/projects/${board.id}/requirement-space`
  const boardState = (await (await fetch(boardEndpoint + '/workbench')).json()).kernel
  assert.deepEqual(ids(boardState.current.aiDefaults), ['list-order', 'nonEmptyContent'])
  assert.ok(boardState.current.aiDefaults.every(item => item.verification === 'unverified'))
  const boardReview = await postJson(boardEndpoint + '/kernel', { method: 'export', reviewOnly: true, confirmed: true,
    session: boardState.session, number: boardState.current.number, hash: boardState.working.hash }).then(r => r.json())
  assert.deepEqual(ids(boardReview.deliveryReview.items), ['list-order', 'nonEmptyContent'])
  await page.goto(`${origin}/?project=${board.id}`)
  await page.getByRole('tab', { name: '规格', exact: true }).click()
  const boardDev = page.getByTestId('developer-provisional-defaults')
  await boardDev.locator('summary').click()
  await boardDev.getByText('空正文拦截', { exact: false }).waitFor()
  assert.match(await boardDev.innerText(), /建议未单独核验/u)
  if (evidence) await page.screenshot({ path: join(evidence, '05-board-developer-1280.png') })
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="user"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.locator('.ku-defaults summary').click()
  await overview.getByText('空正文拦截', { exact: true }).waitFor()
  await overview.getByText('留言列表默认顺序', { exact: true }).waitFor()
  assert.match(await overview.innerText(), /尚未针对这条建议验证/u)
  if (evidence) await page.screenshot({ path: join(evidence, '06-board-user-1280.png') })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByRole('button', { name: '生成应用', exact: true }).click()
  await dialog.getByText('空正文拦截', { exact: true }).waitFor()
  await dialog.getByText('留言列表默认顺序', { exact: true }).waitFor()
  assert.equal(await dialog.getByTestId('kernel-export-defaults-approval').isChecked(), false)
  if (evidence) await page.screenshot({ path: join(evidence, '07-board-review-1280.png') })
  assert.deepEqual(fileHashes(sourceBoard), sourceBefore, 'the archived source must remain unchanged')
  assert.equal(calls.length, beforeBrowserCalls, 'viewing, review and reload must not call the model')
  // Adopt a real generated change that requested revocation. Its model flag is
  // retained as a request, while this fixture deliberately does not prove that
  // the former behavior disappeared from the contract or page.
  phase = 'revoke'
  const adoptedRevoke = await postJson(`${origin}/api/kernel/${id}/revoke-default`, { defaultId: 'empty' })
  assert.equal(adoptedRevoke.status, 200, await adoptedRevoke.clone().text())
  state = await get()
  assert.equal(state.preview.aiDefaults.find(item => item.id === 'empty').revocationRequested, true)
  await action('adopt')
  state = await get()
  const revocationItem = state.current.aiDefaults.find(item => item.id === 'empty')
  assert.equal(revocationItem.revocationRequested, true)
  assert.equal(revocationItem.applicability, 'unknown')
  assert.equal(revocationItem.verification, 'unverified')
  const revokedReview = (await action('export', { reviewOnly: true, confirmed: true,
    number: state.current.number, hash: state.working.hash })).deliveryReview
  assert.equal(revokedReview.items.find(item => item.id === 'empty').revocationRequested, true)
  await page.goto(`${origin}/?project=${id}`)
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.locator('.ku-defaults summary').click()
  assert.match(await overview.innerText(), /已请求关闭，是否落实待核对/u)
  if (evidence) await page.screenshot({ path: join(evidence, '08-revocation-unconfirmed-1280.png') })
  await overview.getByRole('button', { name: '返回试用工作台' }).click()
  await page.getByTestId('open-settings').click()
  const settings = page.getByTestId('settings-modal')
  await settings.getByRole('tab', { name: '外观与语言' }).click()
  await settings.getByRole('button', { name: 'English', exact: true }).click()
  await settings.getByRole('button', { name: 'Dark', exact: true }).click()
  await settings.getByRole('button', { name: 'Close settings' }).click()
  await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click()
  await overview.locator('.ku-defaults summary').click()
  assert.match(await overview.innerText(), /Close requested; implementation unconfirmed/u)
  assert.equal(await overview.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true)
  if (evidence) await page.screenshot({ path: join(evidence, '09-revocation-en-dark-1280.png') })
  assert.deepEqual(errors, [])
  if (evidence) writeFileSync(join(evidence, 'browser-facts.json'), JSON.stringify({ calls, current: state.current.aiDefaults,
    history: state.history[0].aiDefaults, review: review.deliveryReview, boardDefaults: boardState.current.aiDefaults,
    boardSourceHashes: sourceBefore, boardSqliteBackups: databases, pageErrors: errors }, null, 2))
})
