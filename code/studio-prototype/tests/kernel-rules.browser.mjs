import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { seedRulesDirectory } from './kernel-rules.fixture.mjs'

const studio = resolve(import.meta.dirname, '..')
const evidence = process.env.AISEP_RULES_EVIDENCE
let browser, service, dataRoot, server, origin, projectId

before(async () => {
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true,
    outdir: 'assets', platform: 'browser', write: false, minify: true, loader: { '.woff2': 'dataurl' } })
  const assets = new Map(outputFiles.map(({ path, contents }) => ['/assets/' + basename(path), {
    type: path.endsWith('.css') ? 'text/css' : 'application/javascript', contents,
  }]))
  const index = (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js')
  dataRoot = await mkdtemp(join(tmpdir(), 'aisep-rules-chrome-'))
  service = studioKernel({ dataRoot, modelClient: null })
  server = createServer((req, res) => service.handler(req, res, () => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    const asset = assets.get(path)
    if (asset) { res.writeHead(200, { 'content-type': asset.type }); res.end(asset.contents); return }
    if (path === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(index); return }
    res.writeHead(204).end()
  }))
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  origin = `http://127.0.0.1:${server.address().port}`
  const response = await fetch(origin + '/api/projects', { method: 'POST',
    body: JSON.stringify({ title: '报销本 · 隔离验收' }), headers: { 'content-type': 'application/json' } })
  assert.equal(response.status, 200)
  projectId = (await response.json()).project.id
  seedRulesDirectory(join(dataRoot, 'projects', projectId))
  if (evidence) await mkdir(evidence, { recursive: true })
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-first-run',
  ] })
})

after(async () => {
  await browser?.close()
  await service?.close()
  if (server) await new Promise((done) => server.close(done))
  if (dataRoot) await rm(dataRoot, { recursive: true, force: true })
})

async function open(t, { width = 1440, height = 900, colorScheme = 'light', read } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, colorScheme, serviceWorkers: 'block' })
  const errors = [], unexpected = [], api = []
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpected, [])
    assert.deepEqual(api.filter(({ method, body }) => method !== 'GET' && !['caps', 'query'].includes(body?.method)), [])
  })
  await context.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) { unexpected.push(url.origin); return route.abort() }
    if (url.pathname.startsWith('/api/')) api.push({ url, method: request.method(), body: request.postDataJSON() })
    if (read && await read(route, url)) return
    await route.continue()
  })
  await page.goto(`${origin}/?project=${projectId}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  await page.getByTestId('open-profile-settings').click()
  await page.locator('[data-role-choice="developer"]').click()
  await page.getByRole('button', { name: '关闭设置' }).click()
  return { page, api }
}

async function shown(locator) { await locator.waitFor({ state: 'visible' }) }
async function shot(page, name) {
  if (!evidence) return
  await page.mouse.move(0, 0)
  await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' })
}
async function openRuleView(page, name, locale = 'zh') {
  const group = locale === 'zh' ? '规格' : 'Specification'
  await page.getByRole('tab', { name: group, exact: true }).click()
  const panel = page.getByRole('tabpanel', { name: group, exact: true })
  if (name === '变更对照') {
    await panel.getByRole('button', { name: /查看变更对照/ }).click()
  } else {
    const technical = panel.locator('.kw-view:visible .kr-technical')
    if (await technical.getAttribute('open') === null) await technical.locator(':scope > summary').click()
    await technical.getByRole('button', { name: locale === 'zh' ? '条件与结果' : 'Flow', exact: true }).click()
  }
  return panel.locator('.kw-view:visible')
}

test('active preview branches link through the exact contract path to the real delivery file', async (t) => {
  const { page, api } = await open(t)
  const panel = await openRuleView(page, '全部规则')
  await shown(panel.getByRole('button', { name: /写入条件.*500/ }))
  await shown(panel.getByText('规则推演', { exact: true }))
  await page.getByRole('button', { name: '展开工作区' }).click()
  await shot(page, '01-dsl-expanded-1440-zh')
  await panel.getByRole('button', { name: /写入条件.*500/ }).click()
  await shown(panel.getByText('/commands/0/effects/0/set/status/1', { exact: true }))
  await shown(panel.getByRole('button', { name: '在代码与交付查看' }))
  const highlight = panel.locator('.kr-code-line[data-selected]')
  assert.match(await highlight.allTextContents().then((parts) => parts.join(' ')), /500/)
  assert.ok(api.some(({ url }) => url.searchParams.get('requestId') === 'threshold-preview' && url.searchParams.get('file') === 'contract.json'))
  await shot(page, '02-source-preview-1440-zh')
  await panel.getByRole('button', { name: '在代码与交付查看' }).click()
  await shown(page.getByRole('tabpanel', { name: '交付' }).getByText('contract.json', { exact: true }).first())
  await openRuleView(page, '全部规则')
  await panel.getByRole('combobox', { name: '查看的版本' }).selectOption('business-v2')
  await shown(panel.getByRole('button', { name: /写入条件.*200/ }))
  const currentSource = page.waitForResponse((response) => {
    const query = new URL(response.url()).searchParams
    return query.get('view') === 'sources' && query.get('file') === 'contract.json' && !query.has('requestId')
  })
  await panel.getByRole('button', { name: '契约源码' }).click()
  assert.equal((await currentSource).status(), 200)
  assert.ok(api.every(({ url }) => !url.searchParams.has('session') || url.pathname.endsWith('/kernel-frame')))
})

test('changes compare business, same-version page, and blocked real observations independently', async (t) => {
  const { page } = await open(t)
  const panel = await openRuleView(page, '变更对照')
  const versions = panel.getByRole('combobox', { name: '查看的版本' })
  await shown(panel.locator('.kr-comparison-heading').getByText('500', { exact: true }))
  await shown(panel.getByText(/通过\s+1\/1/))
  await panel.getByText('规则内容保持 · 8', { exact: true }).click()
  await shown(panel.getByRole('button', { name: '审批报销', exact: true }))
  await shot(page, '03-changes-preview-1440-zh')
  await versions.selectOption('page-v1')
  await shown(panel.getByText('同一业务版 · 页面'))
  await shown(panel.getByText('前后快照的业务规则保持一致。'))
  await panel.getByText('页面与源文件差异', { exact: true }).click()
  const file = panel.locator('.kr-files li').filter({ has: page.getByText('ui/index.html', { exact: true }) })
  await shown(file.getByText('已变动', { exact: true }))
  const contract = panel.locator('.kr-files li').filter({ has: page.getByText('contract.json', { exact: true }) })
  await shown(contract.getByText('保持', { exact: true }))
  await shown(panel.getByText('未测', { exact: true }))
  await shown(panel.getByText('未记录', { exact: true }))
  await shot(page, '04-page-revision-1440-zh')
  await versions.selectOption('failed-change')
  await shown(panel.getByText(/未通过\s+0\/1/))
  await shown(panel.getByText('本轮要求未落实，未生成可对照的工作版。'))
  await panel.getByText(/预期与实际不符/).click()
  await shown(panel.getByText(/预期 1 行 · 实际 1 行/))
  await shown(panel.getByText(/行数相同，仍有差异/))
  assert.doesNotMatch(await panel.innerText(), /合成交通费/)
  await shot(page, '05-change-failure-1440-zh')
})

test('data references and role eligibility work with keyboard navigation in the English dark narrow pane', async (t) => {
  const { page } = await open(t, { width: 1280, height: 800, colorScheme: 'dark' })
  await page.getByTestId('open-settings').click()
  await page.getByRole('tab', { name: '外观与语言' }).click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await page.getByRole('button', { name: 'Close settings' }).click()
  const panel = await openRuleView(page, 'All rules', 'en')
  const data = panel.getByRole('button', { name: 'Data', exact: true })
  await data.focus()
  await data.press('Enter')
  await shown(panel.getByRole('heading', { name: 'Expense claim' }))
  await shown(panel.getByText('ref(centre)', { exact: true }))
  await panel.getByRole('button', { name: /Cost centre centre/ }).click()
  await shown(panel.getByRole('heading', { name: 'Cost centre' }))
  await shot(page, '06-data-narrow-1280-en-dark')
  await panel.getByRole('button', { name: 'Permissions', exact: true }).click()
  const submit = panel.getByRole('row').filter({ has: page.getByRole('button', { name: 'Submit claim Commands' }) })
  await shown(submit.getByText('Eligible', { exact: true }))
  await shown(submit.getByText('Not granted', { exact: true }))
  const bounds = await panel.locator('.kernel-rules').evaluate((element) => ({
    width: element.clientWidth, scroll: element.scrollWidth, colors: getComputedStyle(element).colorScheme,
  }))
  assert.ok(bounds.width < 650, JSON.stringify(bounds))
  assert.equal(bounds.width, bounds.scroll)
  assert.match(bounds.colors, /dark/)
  await shot(page, '07-permissions-narrow-1280-en-dark')
  await page.setViewportSize({ width: 860, height: 800 })
  await panel.getByRole('button', { name: 'Flow', exact: true }).click()
  await panel.getByRole('combobox', { name: 'Rule to inspect' }).selectOption('/commands/0')
  const flow = panel.locator('.kr-flow')
  await shown(flow)
  const narrow = await flow.evaluate((element) => ({ width: element.getBoundingClientRect().width,
    areas: getComputedStyle(element).gridTemplateAreas, scroll: element.scrollWidth, client: element.clientWidth }))
  assert.ok(narrow.width <= 480, JSON.stringify(narrow))
  assert.match(narrow.areas, /pass \. other/)
  assert.equal(narrow.scroll, narrow.client)
  t.diagnostic(`Flow width ${Math.round(narrow.width)} CSS px at 860×800; no horizontal overflow`)
  await shot(page, '08-flow-narrow-860-en-dark')
})

test('missing preview files retain the preview contract and historical markers never locate the live prototype', async (t) => {
  const { page, api } = await open(t, { read: async (route, url) => {
    if (url.searchParams.get('view') !== 'sources' || url.searchParams.get('requestId') !== 'threshold-preview') return false
    await route.fulfill({ status: 404, json: { error: 'SOURCE_REVISION_UNAVAILABLE' } })
    return true
  } })
  const panel = await openRuleView(page, '全部规则')
  await panel.getByRole('button', { name: '契约源码' }).click()
  await shown(panel.getByText('文件不可用，显示工作版中保存的契约。'))
  await panel.getByRole('button', { name: '查看完整源码' }).click()
  await shown(panel.getByRole('code').filter({ hasText: /^\s*500\s*$/ }).first())
  await panel.getByRole('combobox', { name: '查看的版本' }).selectOption('page-v1')
  await panel.getByRole('button', { name: '条件与结果', exact: true }).click()
  await shown(panel.getByRole('button', { name: /写入条件.*200/ }))
  await panel.getByText('依据与页面绑定', { exact: true }).click()
  await shown(panel.getByText('data-aisep-command="submitClaim"', { exact: true }))
  assert.equal(await panel.getByRole('button', { name: '在原型定位' }).count(), 0)
  await panel.getByRole('combobox', { name: '查看的规则' }).selectOption('/commands/1')
  await shown(panel.getByText('源码中未找到这条规则的页面标记。'))
  assert.ok(api.some(({ url }) => url.searchParams.get('requestId') === 'page-v1' && url.searchParams.get('file') === 'ui/index.html'))
})
