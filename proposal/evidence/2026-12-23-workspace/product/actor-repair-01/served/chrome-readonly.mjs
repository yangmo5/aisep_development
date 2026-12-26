import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

const out = import.meta.dirname
const archive = resolve(out, '..')
const snapshot = join(archive, 'snapshot-main-emphasis')
const repo = resolve(out, '../../../../../..')
const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright')
const read = (dir, file) => JSON.parse(readFileSync(join(dir, file), 'utf8'))
const hash = value => createHash('sha256').update(value).digest('hex')
const origin = 'http://127.0.0.1:4387'
const main = 'p_20261223_b010f7'
const oldLinks = {
  p_20261223_0dab3f: '500 元归档改口',
  p_20261223_26d7bf: '同稿工程审阅副本',
  p_20261223_d4d9c4: '选填备注',
  p_20261223_bfd2ef: '报销视觉候选',
  p_20261223_07a047: '计分视觉参考',
  p_20261223_70aca0: '预约视觉参考',
}
const first = 'ca4b309e-bcd4-4339-b7de-3171032aec88'
const last = '431d9c32-66c9-4f23-a6e3-7fd78fe43140'
const working = 'expense-live-remove'
const workingBusiness = read(snapshot, 'workbench.json').current.request
const quotes = [
  { requestId: first, text: '从现在起500元以内提交就过，只改新单', status: 'note' },
  { requestId: last, text: '让已通过的状态更醒目一点，其他都别动', status: 'note' },
]
const references = {
  [first]: { name: 'parent', version: 2, state: 'preview', threshold: 500 },
  [last]: { name: 'preview', version: 2, state: 'preview', threshold: 500 },
  [working]: { name: 'working', version: 1, state: 'current', threshold: 200 },
}
for (const ref of Object.values(references)) {
  ref.manifest = read(snapshot, ref.name + '-sources.json')
  ref.contract = read(snapshot, ref.name + '-contract.json')
  ref.page = readFileSync(join(snapshot, ref.name + '-page.html'), 'utf8')
}
const prior = read(archive, 'chrome-main-threshold.json')
const emphasis = read(archive, 'chrome-main-emphasis.json')
const oldReason = '基线｜300 元培训'
const otherReason = '基线｜乙的 422 元采购'
const newReason = amount => '本次实测｜新单 ' + amount + ' 元'
const applicant = [
  { id: '1', reason: '基线｜200 元耗材', amount: 200, status: 'approved' },
  { id: '2', reason: oldReason, amount: 300, status: 'pending' },
  { id: '4', reason: newReason(300), amount: 300, status: 'approved' },
  { id: '5', reason: newReason(500), amount: 500, status: 'approved' },
  { id: '6', reason: newReason(501), amount: 501, status: 'pending' },
]
const other = [{ id: '3', reason: otherReason, amount: 422, status: 'pending' }]
const pending = [...applicant.filter(row => row.status === 'pending'), ...other]
  .sort((a, b) => Number(a.id) - Number(b.id))
const screens = join(out, 'screens')
mkdirSync(screens, { recursive: true })
const run = process.argv[2] ?? 'chrome'
const options = new Set(process.argv.slice(3))
if (!/^[a-z0-9-]+$/u.test(run)) throw Error('Invalid evidence file name')
const record = { startedAt: new Date().toISOString(), origin, notes: 'Single system Chrome, one project or desktop at a time. Durable state is checked separately by per-file inventory.', links: [], desktop: [] }
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
record.chrome = browser.version()

function check(evidence, label, actual, expected = true) {
  const passed = isDeepStrictEqual(actual, expected)
  evidence.checks.push({ label, passed, actual: actual ?? null, expected })
  return passed
}
function selectTurn(turn) {
  return turn && { requestId: turn.requestId, text: turn.text, status: turn.status }
}
function revision(spec) {
  return spec && { version: spec.number, request: spec.request, parent: spec.parentRequestId, steps: spec.stepCount }
}
async function waitFor(probe, matches, label) {
  const end = Date.now() + 12_000
  let result
  while (Date.now() < end) {
    result = await probe()
    if (matches(result)) return result
    await delay(80)
  }
  throw Error(label + ' was not observed')
}
const tab = (ui, text) => ui.page.getByRole('tab', { name: text, exact: true })
const panel = (ui, text) => ui.page.getByRole('tabpanel', { name: text, exact: true })
const historyMessages = ui => ui.page.locator('.turn .bubble')
const summary = ui => ui.page.locator('[aria-label^="项目理解 ·"]:visible').last()
const submitButton = ui => ui.frame.locator('button[data-aisep-command=submitClaim]:visible, [data-aisep-command=submitClaim]:not(button) button:visible')

async function contextFor(id, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(12_000)
  const url = origin + '/?project=' + id
  const endpoint = '/api/projects/' + id + '/requirement-space'
  const evidence = { id, url, width, height, checks: [], traffic: [], reads: [], errors: [], blocked: [], screenshots: [] }
  const tasks = new Set()
  const responseData = []
  await context.route('**/*', route => {
    const req = route.request()
    const dest = new URL(req.url())
    const method = req.method()
    if (dest.origin !== origin) {
      if (['about:', 'blob:', 'data:'].includes(dest.protocol)) return route.continue()
      evidence.blocked.push({ reason: 'not the 4387 origin', method, origin: dest.origin })
      return route.abort()
    }
    const path = dest.pathname
    const api = path.startsWith('/api/') || path.startsWith('/__build')
    if (!api && ['GET', 'HEAD'].includes(method)) return route.continue()
    let post
    if (method === 'POST' && path === endpoint + '/kernel') {
      try { post = req.postDataJSON() } catch {}
    }
    const safeGet = method === 'GET' && (path === '/api/projects' ||
      ['workbench', 'conversation', 'kernel-frame', 'kernel'].some(name => path === endpoint + '/' + name))
    const safeRead = path === endpoint + '/kernel' && ['caps', 'query', 'draftReceipts'].includes(post?.method)
    const entry = { method, path, ...(dest.search && path === endpoint + '/kernel' && { search: dest.search }),
      ...(post && { operation: post.method, operationId: post.id, actor: post.actor }) }
    if (!safeGet && !safeRead) {
      evidence.blocked.push({ reason: 'outside read allowlist', ...entry })
      return route.abort()
    }
    evidence.traffic.push(entry)
    return route.continue()
  })
  page.on('pageerror', error => evidence.errors.push(error.message))
  page.on('console', msg => {
    if (/content security policy|refused to apply|refused to execute/iu.test(msg.text())) evidence.errors.push(msg.text())
  })
  page.on('response', res => {
    const dest = new URL(res.url())
    if (dest.origin !== origin || !dest.pathname.startsWith(endpoint + '/')) return
    const request = res.request()
    let post
    if (request.method() === 'POST') {
      try { post = request.postDataJSON() } catch {}
    }
    const view = dest.searchParams.get('view')
    const path = dest.pathname.slice(endpoint.length + 1)
    if (!['conversation', 'workbench'].includes(path) && view !== 'sources' && !post) return
    const entry = { path, view, query: Object.fromEntries(dest.searchParams), op: post?.method, operationId: post?.id,
      actor: post?.actor, http: res.status(), frame: request.frame() !== page.mainFrame() }
    const task = res.json().then(data => {
      responseData.push({ ...entry, data })
      if (post) evidence.reads.push({ ...entry, data })
      if (view === 'sources') evidence.reads.push({ ...entry, revision: data.revision, file: data.path, sha256: data.hash })
    }).catch(error => {
      responseData.push({ ...entry, error: error.message })
    })
    tasks.add(task)
    void task.finally(() => tasks.delete(task))
  })
  const frame = page.frameLocator('iframe[data-kernel-frame]')
  const ui = { page, frame, context, url, evidence, responseData }
  ui.close = async () => {
    await Promise.allSettled([...tasks])
    check(evidence, 'no browser page or CSP errors', evidence.errors, [])
    check(evidence, 'no disallowed or external browser requests', evidence.blocked, [])
    await context.close()
  }
  return ui
}

async function shot(ui, name) {
  if (options.has('no-screens')) return
  const file = run + '-' + name + '-' + ui.evidence.width + '.png'
  await ui.page.evaluate(() => document.fonts.ready)
  const bytes = await ui.page.screenshot({ animations: 'disabled' })
  writeFileSync(join(screens, file), bytes, { flag: 'wx' })
  ui.evidence.screenshots.push('screens/' + file)
}

async function start(ui, reload = false) {
  const offset = ui.responseData.length
  const response = reload ? await ui.page.reload({ waitUntil: 'domcontentloaded' }) :
    await ui.page.goto(ui.url, { waitUntil: 'domcontentloaded' })
  check(ui.evidence, 'deep link document HTTP', response?.status(), 200)
  check(ui.evidence, 'deep link URL', ui.page.url(), ui.url)
  await ui.frame.locator('body').waitFor({ state: 'visible' })
  return waitFor(() => ui.responseData.slice(offset).find(item => item.path === 'workbench' && item.http === 200),
    Boolean, 'workbench from native page')
}

async function oldProject(id, label) {
  const ui = await contextFor(id, 1440, 900)
  record.links.push(ui.evidence)
  ui.evidence.label = label
  try {
    const workbench = (await start(ui)).data.kernel
    const initial = await waitFor(() => ui.responseData.find(item => item.op === 'query' && item.http === 200),
      Boolean, 'native trial request')
    check(ui.evidence, 'has adopted working version', Number.isSafeInteger(workbench.current?.number))
    const visible = await ui.frame.locator('body').innerText()
    check(ui.evidence, 'prototype has visible copy', Boolean(visible.trim()))
    ui.evidence.prototype = { current: revision(workbench.current), preview: revision(workbench.preview),
      firstRead: { operation: initial.op, actor: initial.actor, id: initial.operationId }, visible: visible.trim().slice(0, 600) }
    await shot(ui, id)
  } catch (error) {
    ui.evidence.checks.push({ label: 'deep link check', passed: false, error: error.stack })
    await shot(ui, id + '-failure').catch(() => {})
  } finally { await ui.close() }
}

const styleKeys = ['fontSize', 'fontWeight', 'color', 'backgroundColor', 'lineHeight', 'borderColor', 'borderWidth', 'padding']
const pickStyle = status => Object.fromEntries(styleKeys.map(key => [key, status?.[key]]))

async function visibleRows(ui) {
  return ui.frame.locator('[data-aisep-entity="claim"][data-aisep-id]:visible').evaluateAll((elements, keys) => elements.map(element => {
    const field = name => element.querySelector('[data-aisep-field="' + name + '"]')
    const text = name => field(name)?.checkVisibility() ? field(name).innerText.trim() : null
    const status = field('status')
    const css = status && getComputedStyle(status)
    return { id: element.dataset.aisepId, reason: text('reason'), amount: Number(text('amount')),
      status: text('status'), style: css ? Object.fromEntries(keys.map(key => [key, css[key]])) : null }
  }), styleKeys)
}

async function readActor(ui, id, required, index) {
  const e = ui.evidence
  const offset = index === undefined ? 0 : ui.responseData.length
  if (index !== undefined) {
    await ui.page.getByRole('button', { name: /^切换试用身份 ·/u }).click()
    const people = ui.page.getByRole('group', { name: '切换试用身份', exact: true })
    const choice = people.getByRole('button').nth(index)
    const visiblePerson = await choice.innerText()
    e.people ??= {}
    e.people[id] = visiblePerson
    await choice.click()
  }
  const manager = id.startsWith('manager')
  const name = manager ? 'pendingApprovals' : 'myClaims'
  const identity = await waitFor(() => ui.page.getByTestId('kernel-actor').inputValue(), value => value === id, 'selected identity ' + id)
  check(e, 'selected identity ' + id, identity, id)
  const query = await waitFor(() => ui.responseData.slice(offset)
    .findLast(item => item.op === 'query' && item.actor === id && item.operationId === name), Boolean, name + ' by ' + id)
  const caps = await waitFor(() => ui.responseData.slice(offset)
    .findLast(item => item.op === 'caps' && item.actor === id), Boolean, 'capabilities for ' + id)
  check(e, 'native trial bridge query succeeded for ' + id, { http: query.http, status: query.data?.status },
    { http: 200, status: 'ok' })
  check(e, 'authorized query rows for ' + id,
    query.data?.rows?.map(row => ({ id: String(row._id), reason: row.reason, amount: row.amount, status: row.status ?? 'pending' })),
    required)
  check(e, 'role capability ' + id, caps.data?.commands?.map(command => command.id), [manager ? 'approveClaim' : 'submitClaim'])
  check(e, 'role query capability ' + id, caps.data?.queries?.map(item => item.id), [name])
  if (manager) check(e, 'approval target IDs ' + id, caps.data?.commands?.[0]?.ids, required.map(row => Number(row.id)))
  const rows = await waitFor(() => visibleRows(ui), items => items.length >= required.length, 'visible rows for ' + id)
  check(e, 'exact visible rows and rendered states ' + id, rows.map(({ style, ...row }) => row),
    required.map(row => ({ ...row, status: manager ? null : row.status === 'approved' ? '已通过' : '待负责人点头' })))
  const hints = await ui.frame.locator('[data-aisep-rule]:visible').allInnerTexts()
  check(e, '500 元 role cue ' + id, /500\s*元/u.test(hints.join(' ')) && !/\b200\b/u.test(hints.join(' ')))
  if (manager) {
    check(e, 'manager sees old pending and new above 500 ' + id, /此前尚未处理.*新提交.*超过 500/u.test(hints.join(' ')))
    for (const row of required) {
      const target = ui.frame.locator('[data-aisep-entity="claim"][data-aisep-id="' + row.id + '"]')
      check(e, 'enabled approval link ' + id + ' #' + row.id, await target.getByRole('button', { name: '点头通过' }).isEnabled())
    }
    check(e, 'manager has no claim submission button ' + id, await submitButton(ui).count(), 0)
  } else {
    check(e, 'only new claims get threshold cue ' + id, /新提交.*500\s*元以内.*仅适用于新单/u.test(hints.join(' ')))
    check(e, 'colleague cannot see approval action ' + id, await ui.frame.getByRole('button', { name: '点头通过' }).count(), 0)
  }
  e.roles ??= []
  e.roles.push({ id, rows, hints, capabilities: caps.data })
  return rows
}

async function inspectConversation(ui, offset = 0) {
  const e = ui.evidence
  const workbench = await waitFor(() => ui.responseData.slice(offset).find(item => item.path === 'workbench' && item.http === 200),
    Boolean, 'project egress workbench')
  const kernel = workbench.data.kernel
  check(e, 'adopted basis remains V1 with its most recent adopted appearance',
    { version: kernel.current?.number, businessRequest: kernel.current?.request, pageRequest: kernel.current?.appearances?.at(-1) },
    { version: 1, businessRequest: workingBusiness, pageRequest: working })
  check(e, 'V2 with two steps linked to native first turn', revision(kernel.preview),
    { version: 2, request: last, parent: first, steps: 2 })
  const { passed, total } = kernel.preview?.verification ?? {}
  check(e, 'preview verification counts', { passed, total }, { passed: 13, total: 13 })
  const conversation = await waitFor(() => ui.responseData.slice(offset).find(item => item.path === 'conversation' && item.http === 200),
    Boolean, 'native conversation response')
  check(e, 'both stored original turns with their IDs', conversation.data.turns.filter(turn => [first, last].includes(turn.requestId)).map(selectTurn), quotes)
  for (const quote of quotes) {
    const bubble = historyMessages(ui).filter({ hasText: quote.text })
    await bubble.waitFor()
    check(e, 'rendered original ' + quote.requestId, (await bubble.innerText()).trim(), quote.text)
  }
  await ui.page.getByText('2 步', { exact: true }).waitFor()
  check(e, 'two steps shown in the workbench', (await ui.page.getByText('2 步', { exact: true }).innerText()).trim(), '2 步')
  check(e, 'unadopted preview action visible', await ui.page.getByTestId('kernel-adopt').isVisible())
}

async function readApplicantLook(ui, rows) {
  const e = ui.evidence
  const amount = ui.frame.locator('input[data-aisep-input=amount]:visible')
  const submit = submitButton(ui)
  const reason = ui.frame.locator('input[data-aisep-input=reason]:visible')
  const rect = loc => loc.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect()
    return { x, y, width, height }
  })
  const geometry = { amount: await rect(amount), submit: await rect(submit), reason: await rect(reason) }
  const earlier = prior.desktop.find(view => view.width === e.width).claimant
  const final = emphasis.desktop.find(view => view.width === e.width).claimant
  check(e, '172 px amount and 92 px submit on the same row', {
    amountWidth: geometry.amount.width, submitWidth: geometry.submit.width,
    after: geometry.submit.x > geometry.amount.x, sameRow: geometry.submit.y === geometry.amount.y,
  }, { amountWidth: 172, submitWidth: 92, after: true, sameRow: true })
  check(e, 'form geometry compared with native first step', geometry,
    Object.fromEntries(Object.entries(earlier.geometry).map(([key, value]) =>
      [key, Object.fromEntries(['x', 'y', 'width', 'height'].map(part => [part, value[part]]))])))
  for (const row of rows) {
    const archived = final.rows.find(item => item.id === row.id)
    const previous = earlier.rows.find(item => item.id === row.id)
    check(e, 'badge matches native second step for #' + row.id, row.style, pickStyle(archived?.status))
    check(e, 'badge change scoped to approved rows for #' + row.id, !isDeepStrictEqual(row.style, pickStyle(previous?.status)), row.status === '已通过')
  }
  const current = summary(ui)
  await current.waitFor()
  const text = await current.innerText()
  check(e, 'user understanding agrees with new-only 500 元 rule and old pending', /500\s*元/.test(text) && /已有旧单保持原状态/u.test(text) && /独立验收 13\/13/u.test(text))
  e.claimant = { geometry, summary: text, rows }
}

function commandGate(contract, amount) {
  const submit = contract.commands.find(item => item.id === 'submitClaim')
  return isDeepStrictEqual(submit?.effects.map(effect => [effect.op, effect.entity]), [['insert', 'claim']]) &&
    isDeepStrictEqual(submit.effects[0].set.status, ['if', ['lte', ['input', 'amount'], amount], 'approved', 'pending'])
}
function pairThresholds(contract, ref) {
  const approve = contract.commands.find(item => item.id === 'approveClaim')
  const query = contract.queries.find(item => item.id === 'pendingApprovals')
  const own = contract.queries.find(item => item.id === 'myClaims')
  return commandGate(contract, ref.threshold) && approve?.roles.includes('manager') &&
    query?.roles.includes('manager') && own?.roles.includes('colleague')
}

async function viewDelivery(ui, requestId) {
  const e = ui.evidence
  const ref = references[requestId]
  const view = panel(ui, '代码与交付')
  const chooser = view.getByLabel('文件修订', { exact: true })
  await chooser.waitFor()
  const selected = requestId === working ? '' : requestId
  const label = (ref.state === 'preview' ? '预览' : '已采用') + ' · V' + ref.version +
    (ref.manifest.revision.presentationOnly ? ' · 外观' : '')
  await waitFor(() => chooser.inputValue(), value => value === selected, 'delivery source choice ' + label)
  const current = view.locator('.kl-revision .kl-pill')
  await current.waitFor()
  check(e, 'delivery pill for ' + requestId, (await current.innerText()).trim(), label)
  const hashes = await view.locator('.kl-hashes code').evaluateAll(items => items.map(item => item.title))
  check(e, 'delivery contract and page hashes for ' + requestId, hashes.slice(0, 2), [ref.manifest.revision.hash, ref.manifest.revision.pageHash])
  return { view, chooser, ref, hashes }
}

async function inspectFile(ui, delivery, requestId, file) {
  const e = ui.evidence
  const reader = delivery.view.getByRole('region', { name: '源码阅读', exact: true })
  const pre = reader.getByLabel('所选文件源码', { exact: true })
  await reader.getByRole('heading', { name: file, exact: true }).waitFor()
  await pre.waitFor()
  const lines = await pre.locator('.kl-code-line').evaluateAll(elements =>
    elements.map(el => [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('')))
  const source = lines.join('\n')
  const response = await waitFor(() => ui.responseData.findLast(item =>
    item.view === 'sources' && item.data?.path === file && item.data.revision?.requestId === requestId),
    Boolean, 'native source response for ' + requestId + ' ' + file)
  const ref = references[requestId]
  check(e, 'native source revision for ' + requestId + ' ' + file,
    [response.http, response.data.revision.number, response.data.revision.state],
    [200, ref.version, ref.state])
  if (file === 'contract.json') {
    const contract = JSON.parse(source)
    check(e, 'visible delivery contract equals archive for ' + requestId, isDeepStrictEqual(contract, ref.contract))
    check(e, 'visible delivery submit branch and roles for ' + requestId, pairThresholds(contract, ref))
  } else {
    const comparable = value => value.replace(/\r\n/gu, '\n').trimEnd().split('\n').map(line => line.trimEnd()).join('\n')
    check(e, 'visible archived page exact for ' + requestId, comparable(source) === comparable(ref.page))
    check(e, 'page-source response hash equals archived HTML ' + requestId, hash(response.data.text), hash(ref.page))
    const tracked = pre.locator('.kl-code-line').filter({ hasText: /\.tag\.ok/u }).first()
    if (await tracked.count()) await tracked.scrollIntoViewIfNeeded()
  }
  return response.data
}

async function exploreDelivery(ui) {
  const e = ui.evidence
  await tab(ui, '代码与交付').click()
  const current = await viewDelivery(ui, last)
  check(e, 'first visit follows current V2 without a revision selection', await current.view.getByRole('button', { name: '跟随当前稿', exact: true }).count(), 0)
  await inspectFile(ui, current, last, 'contract.json')
  await shot(ui, 'main-delivery-default')
  await current.view.getByRole('button', { name: '页面源码', exact: true }).click()
  const finalPage = await inspectFile(ui, current, last, 'ui/index.html')
  await shot(ui, 'main-delivery-page')
  await current.chooser.selectOption(first)
  const parent = await viewDelivery(ui, first)
  const firstPage = await inspectFile(ui, parent, first, 'ui/index.html')
  check(e, 'step 1 and step 2 retain identical contract and different page', {
    sameContract: firstPage.revision.hash === finalPage.revision.hash, differentPage: firstPage.hash !== finalPage.hash,
  }, { sameContract: true, differentPage: true })
  const outsideStyle = html => html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, '')
  check(e, 'both served preview pages have identical markup and scripts outside style', outsideStyle(firstPage.text) === outsideStyle(finalPage.text))
  await parent.chooser.selectOption('')
  const adopted = await viewDelivery(ui, working)
  await inspectFile(ui, adopted, working, 'ui/index.html')
  await adopted.view.getByRole('button', { name: '契约', exact: true }).click()
  await inspectFile(ui, adopted, working, 'contract.json')
  await shot(ui, 'main-delivery-v1')
  await adopted.view.getByRole('button', { name: '跟随当前稿', exact: true }).click()
  const returned = await viewDelivery(ui, last)
  await inspectFile(ui, returned, last, 'contract.json')
  check(e, 'follow control restored automatic V2', await returned.view.getByRole('button', { name: '跟随当前稿', exact: true }).count(), 0)
}

async function exploreDsl(ui) {
  const e = ui.evidence
  await tab(ui, '理解').click()
  const understanding = panel(ui, '理解')
  await understanding.getByText('沿用已有业务规则，只调整界面。', { exact: true }).waitFor()
  const rule = understanding.getByText(/金额（元）不超过500则为已通过/u).filter({ visible: true }).first()
  await rule.waitFor()
  const text = await understanding.innerText()
  check(e, 'developer understanding shows appearance round retained the V2 submit rule',
    text.includes(quotes[1].text) && /沿用已有业务规则，只调整界面/u.test(text) &&
    /新增报销单，状态为若金额（元）不超过500则为已通过/u.test(await rule.innerText()))
  e.developerUnderstanding = text
  await shot(ui, 'main-understanding')
  await tab(ui, 'DSL').click()
  const view = panel(ui, 'DSL')
  const select = view.getByLabel('查看的版本', { exact: true })
  await select.waitFor()
  check(e, 'DSL defaults to current V2 second step', await select.inputValue(), last)
  await view.getByRole('button', { name: '契约源码', exact: true }).click()
  const expand = view.getByRole('button', { name: '查看完整源码', exact: true })
  if (await expand.count()) await expand.click()
  const code = view.getByLabel('契约源文本', { exact: true })
  await code.waitFor()
  const raw = (await code.locator('.kr-code-line code').allTextContents()).join('\n')
  const parsed = JSON.parse(raw)
  check(e, 'visible DSL equals same V2 delivery contract', isDeepStrictEqual(parsed, references[last].contract))
  check(e, 'visible DSL inserts new claim with amount <= 500 and role checks', pairThresholds(parsed, references[last]))
  e.dsl = { requestId: await select.inputValue(), textHash: hash(raw), submitClaim: parsed.commands.find(item => item.id === 'submitClaim'),
    myClaims: parsed.queries.find(item => item.id === 'myClaims'), pendingApprovals: parsed.queries.find(item => item.id === 'pendingApprovals') }
  const match = code.locator('code').filter({ hasText: /\b500\b/u }).first()
  if (await match.count()) await match.scrollIntoViewIfNeeded()
  await shot(ui, 'main-dsl')
}

async function mainProject(width, height) {
  const ui = await contextFor(main, width, height)
  const e = ui.evidence
  record.desktop.push(e)
  try {
    await start(ui)
    await inspectConversation(ui)
    const rows = await readActor(ui, 'colleague-1', applicant)
    await readApplicantLook(ui, rows)
    await shot(ui, 'main-claimant')
    await historyMessages(ui).filter({ hasText: quotes[0].text }).scrollIntoViewIfNeeded()
    await shot(ui, 'main-conversation')
    await summary(ui).scrollIntoViewIfNeeded()
    await readActor(ui, 'colleague-2', other, 1)
    await shot(ui, 'main-colleague-b')
    await readActor(ui, 'manager-1', pending, 2)
    await shot(ui, 'main-manager-a')
    await readActor(ui, 'manager-2', pending, 3)
    if (width === 1440) await shot(ui, 'main-manager-b')
    await readActor(ui, 'colleague-1', applicant, 0)
    await ui.page.getByRole('button', { name: '开发者版', exact: true }).click()
    await exploreDelivery(ui)
    await exploreDsl(ui)
    await tab(ui, '原型').click()
    await ui.frame.locator('body').waitFor({ state: 'visible' })
    check(e, 'returned to the current V2 prototype', (await visibleRows(ui)).map(row => [row.id, row.status]), rows.map(row => [row.id, row.status]))
    const offset = ui.responseData.length
    await start(ui, true)
    await inspectConversation(ui, offset)
    const finalRows = await waitFor(() => visibleRows(ui), items => items.length === rows.length, 'claimants after refresh')
    check(e, 'refresh preserves the same rendered rows and badge styles', finalRows, rows)
    const developer = ui.page.getByRole('button', { name: '开发者版', exact: true })
    if (await developer.isVisible() && !await tab(ui, '代码与交付').isVisible()) await developer.click()
    await tab(ui, '代码与交付').click()
    const afterReload = await viewDelivery(ui, last)
    await inspectFile(ui, afterReload, last, 'contract.json')
    check(e, 'refresh still defaults to following the current V2', await afterReload.view.getByRole('button', { name: '跟随当前稿', exact: true }).count(), 0)
    await shot(ui, 'main-delivery-refresh')
  } catch (error) {
    e.checks.push({ label: 'main Chrome run', passed: false, error: error.stack })
    e.failureText = (await ui.page.locator('body').innerText().catch(() => '')).slice(-4500)
    await shot(ui, 'main-failure').catch(() => {})
  } finally { await ui.close() }
}

try {
  if (!options.has('main-only')) {
    for (const [id, label] of Object.entries(oldLinks)) await oldProject(id, label)
  }
  for (const [width, height] of [[1440, 900], [1280, 800]]) await mainProject(width, height)
} finally {
  await browser.close()
  const checks = [...record.links, ...record.desktop].flatMap(ui => ui.checks)
  record.finishedAt = new Date().toISOString()
  record.totals = { passed: checks.filter(item => item.passed).length, total: checks.length,
    blocked: [...record.links, ...record.desktop].flatMap(ui => ui.blocked).length }
  writeFileSync(join(out, run + '.json'), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify({ chrome: record.chrome, totals: record.totals, links: record.links.map(({ id, prototype }) => ({ id, prototype })),
    failed: checks.filter(item => !item.passed).map(item => ({ ...item, actual: JSON.stringify(item.actual)?.slice(0, 350) })) }, null, 2))
  if (record.totals.passed !== record.totals.total) process.exitCode = 1
}
