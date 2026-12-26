import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const evidence = dirname(fileURLToPath(import.meta.url))
const repo = resolve(evidence, '../../../../..')
const output = evidence
const client = join(repo, 'code/studio-prototype/dist/client')
const requireCode = createRequire(join(repo, 'code/package.json'))
const { chromium } = requireCode('playwright')
const { createApp } = await import(new URL('../../../../../code/agent-v1/server/index.mjs', import.meta.url))
const { createKernelTrial } = await import(new URL('../../../../../code/agent-v1/server/core/kernel-trial.mjs', import.meta.url))
const { openKernel } = await import(new URL('../../../../../code/kernel/runtime/runtime.mjs', import.meta.url))
const { startTrial } = await import(new URL('../../../../../code/kernel/gen/change.mjs', import.meta.url))

const archived = async (root, file) => JSON.parse(await readFile(join(root, file), 'utf8'))
const expenseRoot = resolve(evidence, '../../studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815')
const labRoot = resolve(evidence, '../../studio/lab/requests/dc724071-1afe-46ef-8255-6f29aa9f531b')
const foodRoot = resolve(evidence, '../../visual/live-second-tmsabS/food')

async function loadSpec(kind) {
  if (kind === 'food') {
    return {
      contract: await archived(foodRoot, 'contract.json'),
      html: await readFile(join(foodRoot, 'C/ui/index.html'), 'utf8'),
      labels: {
        roles: { volunteer: '志愿者', resident: '居民' },
        entities: { Food: '食品' },
        commands: { registerFood: '登记食品', claimFood: '认领食品' },
        queries: { listFoods: '食品列表' },
        fields: { 'Food.name': '食品名称', 'Food.claimed': '认领状态' },
      },
    }
  }
  const root = kind === 'expense' ? expenseRoot : labRoot
  const verificationSummary = await archived(root, 'snapshot/verification.json')
  const scenarios = Array.from({ length: verificationSummary.total }, (_, index) => ({
    id: verificationSummary.disagreements?.[index]?.scenario ?? `archived-scenario-${index + 1}`,
    initial: {}, steps: [],
  }))
  return {
    contract: await archived(root, 'generation/contract.json'),
    design: await archived(root, 'generation/design.json'),
    labels: await archived(root, 'snapshot/labels.json'),
    verification: {
      ...verificationSummary,
      scenarios,
      passedIds: scenarios.slice(0, verificationSummary.passed).map(scenario => scenario.id),
    },
    html: await readFile(join(root, 'generation/ui/index.html'), 'utf8'),
  }
}

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.woff2', 'font/woff2'],
])
const files = new Map()
for (const name of ['index.html', ...(await readdir(join(client, 'assets'))).map(name => `assets/${name}`)]) {
  files.set(`/${name}`, await readFile(join(client, name)))
}

async function openIsolatedWorkspace() {
  const parent = await realpath(tmpdir())
  const dataRoot = await mkdtemp(join(parent, 'aisep-review-clarity-'))
  const calls = []
  const misses = []
  const errors = []
  let modelCalls = 0
  const app = createApp({
    dataRoot,
    engine: 'v2',
    loadEnv: false,
    localWorkspaceConfig: false,
    newTrialBackend: 'kernel',
    modelClient: { async chat() { modelCalls++; throw new Error('Unexpected model call') } },
  })
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://127.0.0.1')
    if (pathname.startsWith('/api/')) {
      if (req.method === 'POST' && pathname.endsWith('/kernel')) {
        const chunks = []
        req.on('data', chunk => chunks.push(chunk))
        req.on('end', () => {
          try { calls.push(JSON.parse(Buffer.concat(chunks)).method) } catch { errors.push('invalid kernel request') }
        })
      }
      Promise.resolve(app.handle(req, res)).catch(error => {
        errors.push(error.message)
        if (res.headersSent) res.destroy(error)
        else res.writeHead(error.status || 500).end()
      })
      return
    }
    const assetPath = pathname === '/' ? '/index.html' : pathname
    if (files.has(assetPath)) {
      res.writeHead(200, { 'content-type': types.get(extname(assetPath)) || 'application/octet-stream' })
      res.end(files.get(assetPath))
      return
    }
    misses.push(pathname)
    res.writeHead(404).end()
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  assert.notEqual(port, 4383)
  assert.notEqual(port, 4385)
  const base = `http://127.0.0.1:${port}`
  return {
    base, store: app.store, calls, misses, errors,
    get modelCalls() { return modelCalls },
    async close() {
      await app.close()
      await new Promise((done, reject) => server.close(error => error ? reject(error) : done()))
      assert.match(relative(parent, await realpath(dataRoot)), /^aisep-review-clarity-[a-z0-9]+$/i)
      await rm(dataRoot, { recursive: true })
    },
  }
}

async function createWorkingProject(workspace, title, spec) {
  const response = await fetch(`${workspace.base}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, titleSource: 'user' }),
  })
  assert.equal(response.status, 200)
  const { project } = await response.json()
  assert.equal(project.trialBackend, 'kernel')
  const folder = join(workspace.store.projectDir(project.id), 'kernel')
  await mkdir(folder, { recursive: true })
  const filename = join(folder, 'working.sqlite')
  {
    using kernel = openKernel(spec.contract, { filename })
  }
  startTrial(filename, spec)
  return project
}

async function focusOf(locator) {
  return locator.evaluate(node => ({
    focused: node === document.activeElement,
    focusVisible: node.matches(':focus-visible'),
    outline: getComputedStyle(node).outline,
  }))
}

async function capture(page, name) {
  await page.screenshot({ path: join(output, name), animations: 'disabled' })
}

async function openExport(page) {
  const trigger = page.getByRole('button', { name: /^(生成应用|Generate app)$/ })
  assert.ok(await trigger.isEnabled())
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: /^(生成应用|Generate app) · V1$/ })
  try {
    await dialog.waitFor()
  } catch (error) {
    console.error('review-clarity dialog', JSON.stringify({
      dialogs: await page.locator('dialog').evaluateAll(nodes => nodes.map(node => ({
        text: node.innerText.slice(0, 500), name: node.getAttribute('aria-label'), labelledBy: node.getAttribute('aria-labelledby'),
        title: node.querySelector('h2')?.textContent,
      }))),
    }))
    throw error
  }
  return { dialog, trigger }
}

async function checkDesignedProject(page, project, size, spec, workspace) {
  const current = page.locator('[data-kernel-current]')
  try {
    await current.waitFor()
  } catch (error) {
    console.error('review-clarity bootstrap', JSON.stringify({
      url: page.url(), body: (await page.locator('body').innerText()).slice(0, 1600),
      errors: workspace.errors, calls: workspace.calls,
    }))
    throw error
  }
  assert.match(await current.innerText(), new RegExp(spec.design.goal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  const { dialog, trigger } = await openExport(page)
  const text = await dialog.innerText()
  assert.match(text, /首次启动是空库|starts with an empty database/)
  assert.match(text, /项目理解.*V1|Project understanding.*V1/)
  assert.match(text, new RegExp(spec.design.goal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(await dialog.locator('.kernel-export-engineering').evaluate(node => node.open), false)
  assert.equal(await dialog.locator('.kernel-export-engineering code').isVisible(), false)
  const flow = dialog.locator('.kernel-design .kernel-flow')
  const steps = flow.locator('.kernel-step')
  assert.equal(await steps.count(), spec.design.flow.length)
  const positions = await steps.evaluateAll(nodes => nodes.map(node => ({
    text: node.textContent,
    top: node.getBoundingClientRect().top,
  })))
  assert.ok(positions.every((step, index) => index === 0 || step.top > positions[index - 1].top))
  for (const step of spec.design.flow) assert.ok(positions.some(item => item.text.includes(step.step)))
  await capture(page, `expense-review-flow-${size}.png`)
  await steps.first().hover()
  assert.notEqual(await steps.first().evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
  await steps.first().click()
  assert.ok(await dialog.locator('.kernel-rule > button[aria-expanded="true"]').count())
  await capture(page, `expense-review-${size}.png`)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  const focus = await focusOf(trigger)
  assert.equal(focus.focused, true)
  assert.equal(focus.focusVisible, true)
  assert.match(focus.outline, /2px.*solid/)
  await page.getByRole('button', { name: '开发者版', exact: true }).click()
  await page.locator('.kernel-inspector').waitFor()
  await capture(page, `expense-developer-${size}.png`)
  await page.getByRole('button', { name: '用户版', exact: true }).click()
  return { project: project.id, designVisible: true, reviewBusinessFirst: true }
}

async function checkLegacyProject(page, project, size) {
  await page.locator(`button[data-project-id="${project.id}"]`).click()
  await page.locator('[data-kernel-current]').waitFor()
  assert.equal(await page.locator('.kernel-design').count(), 0)
  const { dialog } = await openExport(page)
  const text = await dialog.innerText()
  assert.match(text, /须满足|Requires/)
  assert.match(text, /操作结果|Outcome/)
  assert.doesNotMatch(text, /认领状态 是 · 认领状态 否/)
  await capture(page, `legacy-no-design-review-${size}.png`)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  return { project: project.id, noDesign: true, conditionAndOutcomeSeparated: true }
}

async function checkDisagreementProject(page, project, size, spec) {
  await page.locator(`button[data-project-id="${project.id}"]`).click()
  await page.locator('[data-kernel-current]').waitFor()
  const { dialog } = await openExport(page)
  assert.ok(await dialog.locator('#kernel-export-warning').isVisible())
  assert.match(await dialog.innerText(), /规则未对齐|Unresolved rules/)
  assert.match(await dialog.innerText(), new RegExp(spec.design.goal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  await capture(page, `disagreement-review-${size}.png`)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  return { project: project.id, disagreementVisible: true }
}

async function replay(size) {
  const viewport = { width: size, height: size === 1440 ? 900 : 800 }
  const workspace = await openIsolatedWorkspace()
  const expense = await loadSpec('expense')
  const food = await loadSpec('food')
  const lab = await loadSpec('lab')
  const expenseProject = await createWorkingProject(workspace, '费用申请与报销', expense)
  const foodProject = await createWorkingProject(workspace, '社区共享冰箱', food)
  const labProject = await createWorkingProject(workspace, '实验室设备借用', lab)
  try {
    createKernelTrial(workspace.store.projectDir(expenseProject.id), {
      modelClient: { async chat() { throw new Error('Unexpected model call') } },
    }).view()
  } catch (error) {
    console.error('review-clarity kernel view', error)
    throw error
  }
  const context = await browser.newContext({
    viewport, locale: 'zh-CN', reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const consoleErrors = []
  const badResponses = []
  page.on('pageerror', error => consoleErrors.push(error.message))
  page.on('console', message => {
    if (message.type() !== 'error') return
    const location = message.location().url
    if (!location || !location.endsWith('/favicon.ico')) consoleErrors.push(message.text())
  })
  page.on('response', response => { if (response.status() >= 400) badResponses.push({ path: new URL(response.url()).pathname, status: response.status() }) })
  try {
    await page.goto(`${workspace.base}/?project=${expenseProject.id}`)
    await page.locator(`button[data-project-id="${expenseProject.id}"][aria-current="page"]`).waitFor()
    const designed = await checkDesignedProject(page, expenseProject, size, expense, workspace)
    await page.locator(`button[data-project-id="${expenseProject.id}"]`).click()
    const locale = page.locator('.sidebar .language')
    await locale.click()
    await page.getByRole('button', { name: 'English', exact: true }).click()
    await page.locator('html:lang(en)').waitFor()
    const english = await openExport(page)
    assert.match(await english.dialog.innerText(), /Project understanding.*V1/)
    await capture(page, `expense-review-en-${size}.png`)
    await page.keyboard.press('Escape')
    await english.dialog.waitFor({ state: 'hidden' })
    await locale.click()
    await page.getByRole('button', { name: '简体中文', exact: true }).click()
    await page.locator('html:lang(zh-CN)').waitFor()
    const legacy = await checkLegacyProject(page, foodProject, size)
    const disagreement = await checkDisagreementProject(page, labProject, size, lab)
    assert.equal(workspace.modelCalls, 0)
    assert.deepEqual(workspace.errors, [])
    assert.deepEqual(badResponses.filter(response => response.path !== '/favicon.ico'), [])
    assert.deepEqual(consoleErrors, [])
    assert.deepEqual(workspace.misses.filter(path => path !== '/favicon.ico'), [])
    return {
      viewport, designed, legacy, disagreement, modelCalls: workspace.modelCalls, consoleErrors,
      badResponses, misses: workspace.misses,
      nonProduct404s: [...new Set(workspace.misses.filter(path => path === '/favicon.ico'))],
    }
  } finally {
    await context.close()
    await workspace.close()
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const result = { browser: `Chrome ${browser.version()}`, sizes: [] }
  for (const size of [1440, 1280]) result.sizes.push(await replay(size))
  await writeFile(join(output, 'review-clarity-replay.json'), `${JSON.stringify(result, null, 2)}\n`)
} finally {
  await browser.close()
}
