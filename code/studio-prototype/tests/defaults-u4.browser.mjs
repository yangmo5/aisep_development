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

test('same-name classmates keep avatar, draft and delete isolation, and excluding self-rename removes the command across reload', { timeout: 120_000 }, async t => {
  const { startTrial } = await import('../../kernel/gen/change.mjs')
  const { openKernel } = await import('../../kernel/runtime/runtime.mjs')

  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-b2-classmates-'))
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), file.contents]))
  const doc = readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')

  const avatarDefault = { id: 'profile.avatar', subject: 'profile.avatar', label: '更换预设头像', summary: '允许本人选择预设头像。', ruleRefs: ['commands.updateAvatar'], scope: { actor: 'owner' } }
  const renameDefault = { id: 'profile.selfRename', subject: 'profile.selfRename', label: '本人修改昵称', summary: '允许本人修改显示昵称。', ruleRefs: ['commands.renameSelf'], scope: { actor: 'owner' } }

  const makeContract = (allowRename) => ({
    version: 'rdl-k/1',
    roles: ['student'],
    entities: [
      { id: 'Profile', fields: [
        { id: 'displayName', type: 'text', default: '林夏' },
        { id: 'avatar', type: 'text', default: 'initial' },
      ] },
      { id: 'Post', fields: [{ id: 'body', type: 'text' }] },
    ],
    commands: [
      {
        id: 'initProfile', roles: ['student'],
        input: [{ id: 'displayName', type: 'text', required: true }, { id: 'avatar', type: 'text', required: true }],
        guard: ['not', ['exists', 'Profile', ['eq', ['row', '_createdBy'], ['actor.id']]]],
        effects: [{ op: 'insert', entity: 'Profile', set: { displayName: ['input', 'displayName'], avatar: ['input', 'avatar'] } }],
        modifies: ['Profile.displayName', 'Profile.avatar'], ensures: [], sources: ['src_board'],
      },
      {
        id: 'updateAvatar', roles: ['student'],
        input: [{ id: 'id', type: 'integer', required: true }, { id: 'avatar', type: 'text', required: true }],
        target: { entity: 'Profile', by: 'id' },
        guard: ['eq', ['row', '_createdBy'], ['actor.id']],
        effects: [{ op: 'update', entity: 'Profile', set: { avatar: ['input', 'avatar'] } }],
        modifies: ['Profile.avatar'], ensures: [], sources: ['src_board'],
      },
      ...(allowRename ? [{
        id: 'renameSelf', roles: ['student'],
        input: [{ id: 'id', type: 'integer', required: true }, { id: 'displayName', type: 'text', required: true }],
        target: { entity: 'Profile', by: 'id' },
        guard: ['eq', ['row', '_createdBy'], ['actor.id']],
        effects: [{ op: 'update', entity: 'Profile', set: { displayName: ['input', 'displayName'] } }],
        modifies: ['Profile.displayName'], ensures: [], sources: ['src_board'],
      }] : []),
      {
        id: 'postMessage', roles: ['student'],
        input: [{ id: 'body', type: 'text', required: true }],
        guard: ['gt', ['len', ['trim', ['input', 'body']]], 0],
        effects: [{ op: 'insert', entity: 'Post', set: { body: ['input', 'body'] } }],
        modifies: ['Post.body'], ensures: [], sources: ['src_board'],
      },
      {
        id: 'deleteMessage', roles: ['student'],
        input: [{ id: 'id', type: 'integer', required: true }],
        target: { entity: 'Post', by: 'id' },
        guard: ['eq', ['row', '_createdBy'], ['actor.id']],
        effects: [{ op: 'delete', entity: 'Post' }],
        modifies: ['Post.body'], ensures: [], sources: ['src_board'],
      },
    ],
    queries: [
      { id: 'profiles', roles: ['student'], entity: 'Profile', input: [], where: true, fields: ['_id', '_createdBy', 'displayName', 'avatar'], sources: ['src_board'] },
      { id: 'myProfile', roles: ['student'], entity: 'Profile', input: [], where: ['eq', ['row', '_createdBy'], ['actor.id']], fields: ['_id', '_createdBy', 'displayName', 'avatar'], sources: ['src_board'] },
      { id: 'posts', roles: ['student'], entity: 'Post', input: [], where: true, fields: ['_id', '_createdBy', 'body'], sources: ['src_board'] },
    ],
    invariants: [],
    gaps: [],
    sources: [{ id: 'src_board', text: '我想做一个轻量的留言板软件' }],
    scenarios: [{
      id: 'same_name_isolation', sources: ['src_board'],
      steps: [
        { actor: { id: 'student-1', roles: ['student'] }, command: 'initProfile', input: { displayName: '林夏', avatar: 'initial' }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'student-2', roles: ['student'] }, command: 'initProfile', input: { displayName: '林夏', avatar: 'initial' }, expect: { status: 'ok', id: 2 } },
        { actor: { id: 'student-1', roles: ['student'] }, command: 'postMessage', input: { body: '第一条' }, expect: { status: 'ok', id: 1 } },
        { actor: { id: 'student-2', roles: ['student'] }, command: 'deleteMessage', input: { id: 1 }, expect: { status: 'denied', code: 'GUARD', ruleId: 'deleteMessage' } },
      ],
    }],
  })

  const makePageHtml = (allowRename) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>班级留言板</title></head><body><main>
<h1>班级留言板</h1>
<form id="postForm" data-aisep-command="postMessage">
  <input id="postBody" name="body" data-aisep-input="body" placeholder="写一句留言">
  <button id="postSubmit" type="submit">发布</button>
</form>
<div id="avatarControls">
  <button id="avatarLeaf" type="button" data-avatar="leaf">换头像：新叶</button>
  <button id="avatarPlanet" type="button" data-avatar="planet">换头像：星环</button>
</div>
${allowRename ? '<form id="renameForm" data-aisep-command="renameSelf"><input id="newName" name="displayName"><button id="renameBtn" type="submit">改名</button></form>' : '<p id="renameDisabled">昵称由学校统一管理</p>'}
<p id="statusText"></p>
<ul id="feed" data-aisep-query="posts"></ul>
<script>
async function refresh() {
  const [profRes, postRes] = await Promise.all([aisep.query('profiles'), aisep.query('posts')]);
  const byActor = new Map((profRes.rows || []).map(p => [p._createdBy, p]));
  const ul = document.getElementById('feed');
  ul.replaceChildren(...(postRes.rows || []).map(row => {
    const p = byActor.get(row._createdBy) || { displayName: row._createdBy, avatar: 'initial' };
    const li = document.createElement('li');
    li.dataset.aisepEntity = 'Post';
    li.dataset.aisepId = String(row._id);
    li.dataset.author = row._createdBy;
    li.dataset.avatar = p.avatar;
    const txt = document.createElement('span');
    txt.textContent = p.displayName + '[' + p.avatar + ']: ' + row.body;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del-btn';
    del.textContent = '删除';
    del.onclick = async () => {
      try {
        await aisep.command('deleteMessage', { id: row._id });
        document.getElementById('statusText').textContent = 'DELETED';
        await refresh();
      } catch (err) {
        document.getElementById('statusText').textContent = err.code || 'DENIED';
      }
    };
    li.append(txt, del);
    return li;
  }));
}
async function ensureMyProfile() {
  const profRes = await aisep.query('myProfile');
  return (profRes.rows || [])[0] || null;
}
document.getElementById('postForm').onsubmit = async e => {
  e.preventDefault();
  const body = document.getElementById('postBody').value;
  await aisep.command('postMessage', { body });
  document.getElementById('postBody').value = '';
  document.getElementById('statusText').textContent = 'POSTED';
  await refresh();
};
for (const btn of document.querySelectorAll('#avatarControls button')) {
  btn.onclick = async () => {
    const mine = await ensureMyProfile();
    if (!mine) return;
    await aisep.command('updateAvatar', { id: mine._id, avatar: btn.dataset.avatar });
    document.getElementById('statusText').textContent = 'AVATAR:' + btn.dataset.avatar;
    await refresh();
  };
}
const rf = document.getElementById('renameForm');
if (rf) rf.onsubmit = async e => {
  e.preventDefault();
  const mine = await ensureMyProfile();
  if (!mine) return;
  await aisep.command('renameSelf', { id: mine._id, displayName: document.getElementById('newName').value });
  await refresh();
};
refresh();
</script></main></body></html>`

  const calls = []
  const modelClient = {
    async chat(messages) {
      const data = JSON.parse(messages.at(-1).content)
      calls.push({ keys: Object.keys(data), failure: data.failure })
      if (data.sources) {
        return {
          content: JSON.stringify({
            actors: { s1: { roles: ['student'] }, s2: { roles: ['student'] } },
            scenarios: [{
              id: 'same_name_isolation',
              sources: [data.sources[0].id],
              steps: [
                { actor: 's1', command: 'initProfile', input: { displayName: '林夏', avatar: 'initial' }, expect: { id: 1 } },
                { actor: 's2', command: 'initProfile', input: { displayName: '林夏', avatar: 'initial' }, expect: { id: 2 } },
                { actor: 's1', command: 'postMessage', input: { body: '第一条' }, expect: { id: 1 } },
                { actor: 's1', query: 'posts', expect: { rows: [{ _id: 1, _createdBy: 's1', body: '第一条' }] } },
                { actor: 's2', command: 'deleteMessage', input: { id: 1 }, expect: { reject: 'GUARD' } },
              ],
            }],
          }),
          usage: { total_tokens: 1 },
        }
      }
      if (data.direction || data.request || data.previousHtml || data.currentHtml || (data.contract && !data.previous && !data.brief)) {
        return { content: makePageHtml(false), usage: { total_tokens: 1 } }
      }
      const nextContract = makeContract(false)
      if (data.text) nextContract.sources.push({ id: 'src_revoke', text: data.text })
      return { content: JSON.stringify({ contract: nextContract, aiDefaults: [avatarDefault, { ...renameDefault, active: false }] }), usage: { total_tokens: 1 } }
    },
  }

  const app = studioKernel({
    options: { dataRoot: temp.path, engine: 'v2', loadEnv: false, env: {}, newTrialBackend: 'kernel', kernelAuthoring: 'rdl', enableTitleGeneration: false, port: 0 },
    modelClient,
  })
  const server = createServer((req, res) => app.handler(req, res, () => {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(doc)
    if (assets.has(path)) return res.writeHead(200, { 'content-type': path.endsWith('.css') ? 'text/css' : 'text/javascript' }).end(assets.get(path))
    res.writeHead(path === '/favicon.ico' ? 204 : 404).end()
  }))
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  let browser
  t.after(async () => { await browser?.close(); await app.close(); await new Promise(done => server.close(done)); temp.remove() })
  const origin = `http://127.0.0.1:${server.address().port}`

  const created = await postJson(origin + '/api/projects', { title: '同名同学资料与排除验收' }).then(r => r.json())
  const pid = created.project.id, endpoint = `${origin}/api/projects/${pid}/requirement-space`
  const kdir = join(temp.path, 'projects', pid, 'kernel'), kfile = join(kdir, 'working.sqlite')
  mkdirSync(kdir, { recursive: true })
  const v1Contract = makeContract(true)
  const db = openKernel(v1Contract, { filename: kfile })
  assert.equal(db.command('initProfile', { id: 'student-1', roles: ['student'] }, { displayName: '林夏', avatar: 'initial' }).status, 'ok')
  assert.equal(db.command('initProfile', { id: 'student-2', roles: ['student'] }, { displayName: '林夏', avatar: 'initial' }).status, 'ok')
  db.close()
  startTrial(kfile, { contract: v1Contract, html: makePageHtml(true), aiDefaults: [avatarDefault, renameDefault] })
  writeFileSync(join(kdir, 'conversation.json'), JSON.stringify({
    authoring: 'rdl',
    turns: [{
      requestId: 'r1-board', initial: true, intent: 'requirements', status: 'prototype',
      text: '我想做一个轻量的留言板软件',
      result: { title: '班级留言板', aiDefaults: [avatarDefault, renameDefault] },
    }],
  }, null, 2))

  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', serviceWorkers: 'block' })
  await context.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort())
  const page = await context.newPage(), errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(15_000)

  await page.goto(`${origin}/?project=${pid}`)
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  await frame.locator('#postBody').waitFor()
  const switchActor = async (actorId) => {
    const cur = await page.getByTestId('kernel-actor').inputValue()
    if (cur === actorId) return
    await page.locator('.k-people > button').click()
    const idx = actorId === 'student-1' ? 0 : 1
    await page.locator('.k-people .dropdown button').nth(idx).click()
    await page.waitForFunction(expected => document.querySelector('[data-testid="kernel-actor"]')?.value === expected, actorId)
  }

  // Student A posts M1
  await switchActor('student-1')
  await frame.locator('#postBody').fill('甲的旧留言')
  await frame.locator('#postSubmit').click()
  await frame.locator('#feed li').filter({ hasText: '甲的旧留言' }).waitFor()

  // Student B posts M2 and keeps an unsent draft
  await switchActor('student-2')
  await frame.locator('#postBody').fill('乙的留言')
  await frame.locator('#postSubmit').click()
  await frame.locator('#feed li').filter({ hasText: '乙的留言' }).waitFor()
  await frame.locator('#postBody').fill('乙未发送的草稿')

  // Student A changes avatar -> M1 reflects updated avatar; Student B's avatar, draft, and delete boundary stay intact
  await switchActor('student-1')
  await frame.locator('#avatarLeaf').click()
  await frame.locator('#feed li[data-author="student-1"][data-avatar="leaf"]').waitFor()
  assert.equal(await frame.locator('#feed li[data-author="student-2"]').getAttribute('data-avatar'), 'initial')

  await switchActor('student-2')
  assert.equal(await frame.locator('#postBody').inputValue(), '乙未发送的草稿')
  assert.equal(await frame.locator('#feed li[data-author="student-2"]').getAttribute('data-avatar'), 'initial')
  // Student B tries to delete Student A's post -> GUARD denied, post preserved!
  await frame.locator('#feed li[data-author="student-1"] button.del-btn').click()
  await frame.locator('#statusText').getByText('GUARD', { exact: true }).waitFor()
  assert.equal(await frame.locator('#feed li[data-author="student-1"]').count(), 1)
  // Student B deletes own post -> succeeds
  await frame.locator('#feed li[data-author="student-2"] button.del-btn').click()
  await frame.locator('#statusText').getByText('DELETED', { exact: true }).waitFor()
  assert.equal(await frame.locator('#feed li[data-author="student-2"]').count(), 0)

  // Open delivery review -> exclude ONLY `profile.selfRename` -> adopt real preview V2
  await page.getByRole('button', { name: '生成应用', exact: true }).click()
  const dialog = page.getByTestId('kernel-export-review')
  await dialog.getByText('本人修改昵称', { exact: true }).waitFor()
  assert.equal(await dialog.getByTestId('kernel-export-defaults-approval').isChecked(), false)
  await dialog.getByTestId('ke-exclude-default-profile.selfRename').click()
  await page.getByTestId('kernel-adopt').waitFor({ timeout: 20_000 })
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })

  // Verify V2: renameSelf is genuinely NOT callable in Kernel while updateAvatar STILL works!
  const wbV2 = (await (await fetch(endpoint + '/workbench')).json()).kernel
  assert.equal(wbV2.current.number, 2)
  assert.equal(wbV2.current.aiDefaults.find(i => i.id === 'profile.selfRename').implementationEvidence, 'removed_from_contract')
  assert.equal(wbV2.current.aiDefaults.find(i => i.id === 'profile.selfRename').decisionStatus, 'rejected')
  assert.equal(wbV2.current.aiDefaults.find(i => i.id === 'profile.avatar').implementationEvidence, 'declared_in_contract')
  const deniedRenameRes = await postJson(endpoint + '/kernel', {
    method: 'command', session: wbV2.session, actor: 'student-1', id: 'renameSelf', input: { id: 1, displayName: '非法改名' },
  })
  const deniedRename = await deniedRenameRes.json()
  assert.notEqual(deniedRename.status, 'ok', `excluded renameSelf command must not succeed in V2, got ${JSON.stringify(deniedRename)}`)
  assert.ok(deniedRename.code || deniedRename.error, 'Kernel must report explicit error code when calling excluded command')

  // Student A can STILL change avatar to planet!
  await switchActor('student-1')
  await frame.locator('#renameDisabled').waitFor()
  await frame.locator('#avatarPlanet').click()
  await frame.locator('#feed li[data-author="student-1"][data-avatar="planet"]').waitFor()

  // Reload and re-verify persisted avatar, isolation, and unavailability of renameSelf
  await page.reload()
  await frame.locator('#feed li[data-author="student-1"][data-avatar="planet"]').waitFor()
  assert.match(await frame.locator('#feed li[data-author="student-1"]').innerText(), /林夏\[planet\]: 甲的旧留言/u)
  await switchActor('student-2')
  await frame.locator('#feed li[data-author="student-1"] button.del-btn').click()
  await frame.locator('#statusText').getByText('GUARD', { exact: true }).waitFor()
  assert.equal(await frame.locator('#feed li[data-author="student-1"]').count(), 1)
  const wbReload = (await (await fetch(endpoint + '/workbench')).json()).kernel
  const deniedAfterReload = await postJson(endpoint + '/kernel', {
    method: 'command', session: wbReload.session, actor: 'student-1', id: 'renameSelf', input: { id: 1, displayName: '重载改名' },
  }).then(r => r.json())
  assert.notEqual(deniedAfterReload.status, 'ok', `excluded renameSelf command must stay unavailable after reload, got ${JSON.stringify(deniedAfterReload)}`)
  assert.deepEqual(errors, [])
  t.diagnostic(`Chrome ${browser.version()} · Batch 2 same-name classmate avatar/draft/delete/exclude/reload verified`)
})
