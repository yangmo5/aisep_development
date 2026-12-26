import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { SourceMap } from 'node:module'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { build } from '../../../../code/studio-prototype/node_modules/esbuild/lib/main.js'
import { chromium } from '../../../../code/node_modules/playwright/index.mjs'
import { studioKernel } from '../../../../code/studio-prototype/local/kernel-service.mjs'
import { trialPeople } from '../../../../code/studio-prototype/src/trial-people.mjs'
import { aimAt } from '../../../../code/kernel/ladder/browser.mjs'

const repo = resolve(import.meta.dirname, '../../../..')
const scratch = join(repo, 'tmp', 'board-cycle-transfer')
await mkdir(scratch, { recursive: true })
const run = await mkdtemp(join(scratch, 'react-'))
const dataRoot = join(run, 'studio')
const studio = join(repo, 'code', 'studio-prototype')
const evidence = { run, browser: {}, realModelCalls: 0, cases: {} }
const files = new Map()
const archiveBase = join(repo, 'proposal', 'evidence', '2026-12-21-K5-check')
const readJson = async file => JSON.parse(await readFile(file, 'utf8'))
const save = async () => writeFile(join(run, 'report.json'), JSON.stringify(evidence, null, 2) + '\n')
const selected = process.argv.slice(2)
const suites = selected.length ? selected : ['repair', 'signup']
assert.ok(suites.every(name => ['repair', 'signup'].includes(name)))

const queues = new Map()
for (const suite of suites) {
  const archive = join(archiveBase, suite)
  const [initial, change, first, revised, html, rawUsage] = await Promise.all([
    readJson(join(archive, 'L0', 'request.json')),
    readJson(join(archive, 'L1', 'request.json')),
    readFile(join(archive, 'raw', '02.txt'), 'utf8'),
    readFile(join(archive, 'raw', '05.txt'), 'utf8'),
    readFile(join(archive, 'L0', 'ui', 'index.html'), 'utf8'),
    readFile(join(archive, 'usage.jsonl'), 'utf8'),
  ])
  const calls = rawUsage.trim().split('\n').map(JSON.parse)
  const oldUsage = Object.fromEntries(['L0', 'L1'].map(level => {
    const group = calls.filter(call => call.level === level && call.event === 'call')
    return [level, { model: group[0].model, calls: group.length,
      tokens: group.reduce((sum, call) => sum + call.tokens, 0),
      modelMilliseconds: group.reduce((sum, call) => sum + call.ms, 0) }]
  }))
  const result = evidence.cases[suite] = { archive, oldUsage, checks: [], replies: [], requests: [], screenshots: [] }
  const scenario = { suite, initial: initial.text, change: change.text, first, revised, html, result }
  queues.set(suite, scenario)
}

const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'],
  outdir: 'assets', bundle: true, write: false, sourcemap: 'external', jsx: 'automatic', loader: { '.woff2': 'dataurl' } })
const jsMap = new SourceMap(JSON.parse(outputFiles.find(file => basename(file.path) === 'main.js.map').text))
for (const file of outputFiles.filter(file => !file.path.endsWith('.map'))) files.set('/assets/' + basename(file.path), {
  type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', contents: file.contents,
})
files.set('/', { type: 'text/html; charset=utf-8', contents: (await readFile(join(studio, 'index.html'), 'utf8'))
  .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
  .replace('/src/main.jsx', '/assets/main.js') })

let active
const service = studioKernel({ dataRoot, orchestration: true, modelClient: {
  model: 'archive-replay',
  async chat(messages) {
    const data = JSON.parse(messages.at(-1).content)
    const current = active
    if (!current) throw new Error('No active replay; live transport is disabled')
    const { scenario, level, calls } = current
    const text = level === 'L0' ? scenario.initial : scenario.change
    let kind, payload, provenance
    if (data.sources) {
      kind = 'expectation'
      assert.ok(data.sources.some(source => source.text === text), 'Independent expectations lost the request')
      if (level === 'L1') assert.ok(data.sources.some(source => source.text === scenario.initial), 'Prior request lost')
      payload = JSON.stringify(expectations(scenario.suite, level, data.sources.map(source => source.id)))
      provenance = 'synthetic checks based on the frozen utterances and expected behavior'
    } else if (data.contract && !data.text) {
      kind = 'ui'
      payload = scenario.html
      provenance = 'K5 L0 saved HTML'
    } else if (data.text === text) {
      kind = 'contract'
      payload = level === 'L0' ? scenario.first : scenario.revised
      provenance = level === 'L0' ? 'K5 accepted raw/02.txt' : 'K5 raw/05.txt'
    } else {
      throw new Error(`Unplanned replay input keys: ${Object.keys(data).join(', ')}`)
    }
    const repeat = calls.includes(kind)
    calls.push(kind)
    const request = { level, kind, provenance, repeat, keys: Object.keys(data),
      ...(data.failure && { failure: data.failure }),
      ...(data.selection && { selection: data.selection }) }
    scenario.result.replies.push(request)
    await save()
    if (repeat) throw new Error(`No archived or synthetic correction configured for ${level} ${kind}`)
    return { content: payload, finishReason: 'stop', usage: { total_tokens: 0 } }
  },
}, options: { dataRoot, newTrialBackend: 'kernel', kernelAuthoring: 'rdl', loadEnv: false,
  localWorkspaceConfig: false, enableTitleGeneration: false, enableClosedLoop: false,
  env: { AISEP_TITLE_MODE: 'local' }, canonicalNarrative: true, narrativeGate: 'advisory' } })

const server = createServer((req, res) => service.handler(req, res, () => {
  const asset = files.get(new URL(req.url, 'http://127.0.0.1').pathname)
  res.writeHead(asset ? 200 : 204, asset ? { 'content-type': asset.type } : {})
  res.end(asset?.contents)
}))
let origin
async function replay() {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = `http://127.0.0.1:${server.address().port}`
  evidence.origin = origin
  let browser
  try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const width = Number(process.env.AISEP_TRANSFER_WIDTH || 1440)
  const height = width === 1280 ? 800 : 900
  evidence.browser = { version: browser.version(), width, height }
  for (const scenario of queues.values()) {
    const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN', serviceWorkers: 'block' })
    const page = await context.newPage()
    page.setDefaultTimeout(9000)
    const errors = []
    page.on('pageerror', error => errors.push(error.stack?.replace(/\/assets\/main\.js:(\d+):(\d+)/g, (_, line, column) => {
      const entry = jsMap.findEntry(Number(line) - 1, Number(column) - 1)
      return entry.originalSource ? `${entry.originalSource}:${entry.originalLine + 1}:${entry.originalColumn + 1}` : `main.js:${line}:${column}`
    }) ?? error.message))
    await context.route('**/*', route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort())
    try {
      await runCase(page, scenario)
      assert.deepEqual(errors, [])
      scenario.result.ok = true
    } catch (error) {
      scenario.result.ok = false
      scenario.result.failure = error.stack
      scenario.result.pageErrors = errors
      const frame = page.frames().find(item => item !== page.mainFrame())
      scenario.result.visibleText = await page.locator('body').innerText({ timeout: 1500 }).catch(() => null)
      scenario.result.frameText = await frame?.locator('body').innerText({ timeout: 1500 }).catch(() => null)
      await capture(page, scenario, 'failure').catch(() => {})
      console.error(scenario.suite, error.message)
      process.exitCode = 1
    } finally {
      active = undefined
      await context.close()
      await save()
    }
  }
  } finally {
    await browser?.close()
    await service.close()
    await new Promise(done => server.close(done))
    console.log(run)
  }
}

function expectations(suite, level, sources) {
  const onChange = level === 'L1'
  if (suite === 'repair') {
    const actors = { owner: { roles: ['employee'] }, peer: { roles: ['employee'] },
      closer: { roles: ['repairer'] }, other: { roles: ['repairer'] } }
    const title = '隔离核验：门扣松动'
    const open = { _id: 1, title, closed: false, closedBy: null, _createdBy: 'owner' }
    const closed = { ...open, closed: true, closedBy: 'closer' }
    const read = (actor, rows, id) => ({ actor, query: 'tickets', ...(id && { id }), expect: { rows } })
    const close = (actor, expect) => ({ actor, command: 'closeTicket', input: { ticketId: 1 }, expect })
    return { actors, scenarios: [{ id: 'closedRecordVisibility', sources, steps: [
      { actor: 'owner', command: 'createTicket', input: { title }, expect: { id: 1 } },
      read('other', [open]), read('peer', [], 1), close('closer', { id: 1 }),
      read('owner', [closed], 1), read('closer', [closed], 1),
      read('other', onChange ? [closed] : []), read('other', onChange ? [closed] : [], 1),
      close('closer', { reject: 'GUARD' }),
      close('other', { reject: onChange ? 'GUARD' : 'TARGET' }),
      read('closer', [closed], 1), read('peer', [], 1),
    ] }] }
  }
  const actors = { first: { roles: ['member'] }, second: { roles: ['member'] } }
  const names = ['隔离甲', '隔离乙', '隔离丙', '隔离丁']
  const write = (i, actor, expect = { id: i + 1 }) => ({ actor, command: 'register', input: { name: names[i] }, expect })
  const cap = onChange ? 3 : 2
  const rows = names.slice(0, cap).map((name, i) => ({ _id: i + 1, name }))
  return { actors, scenarios: [{ id: 'sharedCapacity', sources, steps: [
    { actor: 'first', query: 'registrations', expect: { rows: [] } },
    write(0, 'first'), write(1, 'second'), ...(onChange ? [write(2, 'first')] : []),
    { actor: 'second', query: 'registrations', expect: { rows } },
    write(cap, 'first', { reject: 'GUARD' }), { actor: 'second', query: 'registrations', expect: { rows } },
  ] }] }
}

const frameOf = page => page.frameLocator('.k-frame-host[aria-busy="false"] iframe[data-kernel-frame]')
const button = (root, name) => root.getByRole('button', { name, exact: true })
const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const readState = async path => {
  const response = await fetch(origin + path + '/workbench')
  assert.equal(response.status, 200)
  return (await response.json()).kernel
}
const assertVisible = async (locator) => locator.waitFor({ state: 'visible' })
const assertHidden = async (locator) => locator.waitFor({ state: 'hidden' })

async function frameDigest(page) {
  const src = await page.locator('.k-frame-host[aria-busy="false"] iframe[data-kernel-frame]').getAttribute('src')
  assert.ok(src)
  const url = new URL(src, origin)
  assert.equal(url.origin, origin)
  assert.ok(url.pathname.endsWith('/kernel-frame'))
  const response = await fetch(url)
  assert.equal(response.status, 200)
  return createHash('sha256').update(await response.text()).digest('hex')
}

async function capture(page, scenario, label) {
  await page.evaluate(() => document.fonts.ready)
  const file = `${scenario.suite}-${label}.png`
  await page.screenshot({ path: join(run, file), animations: 'disabled' })
  scenario.result.screenshots.push(file)
}

async function observeAction(page, scenario, locator, id, actor, status, input, code) {
  await aimAt(locator)
  const [response] = await Promise.all([page.waitForResponse(response => {
    if (response.request().method() !== 'POST' || !new URL(response.url()).pathname.endsWith('/kernel')) return false
    const body = response.request().postDataJSON()
    return body?.method === 'command' && body.id === id
  }), locator.click()])
  const request = response.request().postDataJSON()
  const result = await response.json()
  scenario.result.requests.push({ type: 'command', id, actor: request.actor, input: request.input,
    http: response.status(), status: result.status, code: result.code, resultId: result.id })
  assert.equal(response.status(), 200)
  assert.deepEqual(request.input, input)
  assert.equal(request.actor, actor)
  assert.equal(result.status, status)
  assert.equal(result.code, code)
  return result.id
}

async function runCase(page, scenario) {
  const { suite, result } = scenario
  const response = await fetch(origin + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: suite === 'repair' ? '报修 · 隔离归档复验' : '活动报名 · 隔离归档复验' }) })
  assert.equal(response.status, 200)
  const { project: { id } } = await response.json()
  const path = `/api/projects/${id}/requirement-space`
  result.project = id
  result.path = `/?project=${id}`
  await page.goto(origin + result.path)

  async function send(level, text) {
    active = { scenario, level, calls: [] }
    const [posted] = await Promise.all([page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === path + '/conversation', { timeout: 90000 }),
    (async () => { await page.locator('.composer textarea').fill(text); await button(page, '发送').click() })()])
    const postedBody = posted.request().postDataJSON()
    const body = await posted.json()
    result.requests.push({ type: 'conversation', level, http: posted.status(), status: body.turn?.status ?? body.status,
      error: body.error, code: body.code, reference: postedBody.reference && {
        entity: postedBody.reference.entity, id: postedBody.reference.id, actor: postedBody.reference.actor } })
    assert.equal(postedBody.text, text)
    const http = posted.status()
    if (http === 200) await assertVisible(page.locator('.k-turns .bubble').filter({ hasText: text, visible: true }))
    return { http, body }
  }

  async function person(id) {
    const kernel = await readState(path)
    const { name } = trialPeople(kernel, true).find(current => current.id === id)
    await page.locator('.k-people > button').click()
    await page.locator('.k-people .dropdown button').filter({ hasText: name }).click()
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), id)
    await assertVisible(frameOf(page).locator('#list li').first())
  }

  const row = title => frameOf(page).locator('#list li').filter({ hasText: title })
  const input = field => frameOf(page).locator(`#${field}`)
  const create = async (actor, field, value, command, label, status = 'ok', code) => {
    const edited = input(field)
    await edited.fill(value)
    assert.equal(await edited.inputValue(), value)
    return observeAction(page, scenario, button(frameOf(page), label), command, actor, status, { [field]: value }, code)
  }
  const mark = text => result.checks.push(text)
  const first = await send('L0', scenario.initial)
  assert.equal(first.http, 200, JSON.stringify(first.body))
  await assertVisible(frameOf(page).locator('#list li').first())
  assert.equal((await readState(path)).current.number, 1)
  mark('L0 浏览器发送原话并收到 V1 原型')
  await button(page, '开发者版').click()
  await assertVisible(tab(page, '理解与规则'))
  await tab(page, '理解与规则').click()
  await assertVisible(page.getByRole('tabpanel', { name: '理解与规则' }))
  await capture(page, scenario, '01-understanding')
  await tab(page, '原型').click()
  const originalDigest = await frameDigest(page)
  result.frameDigests = { original:originalDigest }

  const subject = suite === 'repair' ? '隔离水阀渗漏' : '隔离报名乙'
  if (suite === 'repair') {
    await person('employee-1')
    const ticketId = await create('employee-1', 'title', subject, 'createTicket', '报修')
    await assertVisible(row(subject))
    await person('employee-2')
    await assertHidden(row(subject))
    await create('employee-2', 'title', '', 'createTicket', '报修', 'denied', 'GUARD')
    await assertVisible(frameOf(page).locator('#tip').filter({ hasText: /操作失败/ }))
    await assertHidden(row(subject))
    await capture(page, scenario, '02-rejected')
    await person('repairer-2')
    await assertVisible(row(subject))
    await person('repairer-1')
    await observeAction(page, scenario, button(row(subject), '结单'), 'closeTicket', 'repairer-1', 'ok', { ticketId })
    await assertVisible(row(subject).getByText('已结单', { exact: true }))
    const again = button(row(subject), '结单')
    if (await again.isVisible() && await again.isEnabled()) {
      await observeAction(page, scenario, again, 'closeTicket', 'repairer-1', 'denied', { ticketId }, 'GUARD')
      await assertVisible(frameOf(page).locator('#tip').filter({ hasText: /GUARD/ }))
      mark('归档页面对已结单仍提供结单入口，实际重复点击被 GUARD 拒绝')
    } else mark('结单后页面收起或禁用重复入口，独立夹具核对拒绝')
    await person('repairer-2')
    await assertHidden(row(subject))
    await page.reload()
    await tab(page, '原型').click()
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'repairer-2')
    await assertVisible(frameOf(page).getByText('暂无工单', { exact: true }))
    await person('repairer-1')
    await assertVisible(row(subject).getByText('已结单', { exact: true }))
    mark('同一编号已结工单仅报修人及结单人可回读，刷新维持当前试用身份')
  } else {
    await person('member-1')
    await create('member-1', 'name', '隔离报名甲', 'register', '报名')
    await assertVisible(row('隔离报名甲'))
    await person('member-2')
    await assertVisible(row('隔离报名甲'))
    await create('member-2', 'name', subject, 'register', '报名')
    await assertVisible(row(subject))
    await create('member-2', 'name', '隔离报名丙', 'register', '报名', 'denied', 'GUARD')
    await assertVisible(frameOf(page).locator('#tip').filter({ hasText: /报名未成功/ }))
    assert.equal(await input('name').inputValue(), '隔离报名丙')
    await assertHidden(row('隔离报名丙'))
    assert.equal(await frameOf(page).locator('#list li').count(), 2)
    await capture(page, scenario, '02-rejected')
    await page.reload()
    await tab(page, '原型').click()
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'member-2')
    await assertVisible(row(subject))
    assert.equal(await frameOf(page).locator('#list li').count(), 2)
    mark('两身份共用名额和两条名单，第三人业务拒绝，输入保留，刷新后名单不变')
  }

  await page.getByTestId('kernel-select').click()
  await row(subject).click()
  await assertVisible(page.locator('.reference').getByText(subject, { exact: false }).first())
  const changed = await send('L1', scenario.change)
  if (changed.http === 409 && changed.body.error === 'BUSINESS_REGRESSION') {
    const state = await readState(path)
    assert.equal(state.current.number, 1)
    assert.ok(!state.preview)
    await assertVisible(row(subject))
    result.frameDigests.afterRejection = await frameDigest(page)
    assert.equal(result.frameDigests.afterRejection, originalDigest)
    mark('改口被拒后，原工作版、同一条可见记录和实际 iframe HTML 保持不变')
  }
  assert.equal(changed.http, 200, JSON.stringify(changed.body))
  await assertVisible(page.getByTestId('kernel-discard'))
  const preview = await readState(path)
  assert.equal(preview.current.number, 1)
  assert.ok(preview.preview)
  assert.equal(result.requests.at(-1).reference?.id, suite === 'repair' ? 1 : 2)
  const beforeCalls = result.replies.length
  assert.ok(!result.replies.some(entry => entry.level === 'L1' && entry.kind === 'ui'), 'Unexpected redraw for unchanged interfaces')
  result.frameDigests.preview = await frameDigest(page)
  assert.equal(result.frameDigests.preview, originalDigest)

  if (suite === 'repair') {
    await person('repairer-2')
    await assertVisible(row(subject).getByText('已结单', { exact: true }))
    await person('employee-2')
    await assertHidden(row(subject))
    await person('repairer-2')
    await assertVisible(row(subject))
    mark('旧编号在未采用预览内向另一维修员可见，其他员工仍不可见')
  } else {
    await assertVisible(row(subject))
    await create('member-2', 'name', '隔离报名丙', 'register', '报名')
    await assertVisible(row('隔离报名丙'))
    await person('member-1')
    await assertVisible(row('隔离报名丙'))
    await create('member-1', 'name', '隔离报名丁', 'register', '报名', 'denied', 'GUARD')
    await assertVisible(frameOf(page).locator('#tip').filter({ hasText: /报名未成功/ }))
    await assertHidden(row('隔离报名丁'))
    mark('未采用预览保留前两条记录，真正增加一个共享名额，第四人业务拒绝')
  }
  await capture(page, scenario, '03-preview')
  await page.reload()
  await tab(page, '原型').click()
  await assertVisible(page.getByTestId('kernel-discard'))
  await assertVisible(row(suite === 'repair' ? subject : '隔离报名丙'))
  assert.equal((await readState(path)).current.number, 1)
  await page.getByTestId('kernel-discard').click()
  await assertHidden(page.getByTestId('kernel-discard'))
  await assertVisible(frameOf(page).locator('#list li').first())
  await assertHidden(row(suite === 'repair' ? subject : '隔离报名丙'))
  result.frameDigests.discarded = await frameDigest(page)
  assert.equal(result.frameDigests.discarded, originalDigest)
  if (suite === 'signup') assert.equal(await frameOf(page).locator('#list li').count(), 2)
  assert.equal(result.replies.length, beforeCalls)
  await capture(page, scenario, '04-after-discard')
  mark('刷新恢复同一预览，放弃后重新读到旧版数据和规则，以上操作零模型调用')
}

await replay()
