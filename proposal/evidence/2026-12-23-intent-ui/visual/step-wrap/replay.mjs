import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const evidence = dirname(fileURLToPath(import.meta.url))
const repo = resolve(evidence, '../../../../..')
const studio = join(repo, 'code/studio-prototype')
const requireStudio = createRequire(join(studio, 'package.json'))
const { build } = requireStudio('esbuild')
const { chromium } = requireStudio('playwright')
const { createApp } = await import(pathToFileURL(join(repo, 'code/agent-v1/server/index.mjs')))
const { openKernel } = await import(pathToFileURL(join(repo, 'code/kernel/runtime/runtime.mjs')))
const { startTrial } = await import(pathToFileURL(join(repo, 'code/kernel/gen/change.mjs')))

const phase = process.argv[2]
assert.match(phase ?? '', /^(before|after)$/)
const output = join(evidence, phase)
await mkdir(output)

const archive = resolve(evidence, '../../studio/expense/requests/97b82c3a-bf2c-469c-b4ff-b006c5e6f815')
const archived = async name => JSON.parse(await readFile(join(archive, name), 'utf8'))
const summary = await archived('snapshot/verification.json')
const scenarios = Array.from({ length: summary.total }, (_, index) => ({
  id: summary.disagreements?.[index]?.scenario ?? `archived-scenario-${index + 1}`,
  initial: {}, steps: [],
}))
const expense = {
  contract: await archived('generation/contract.json'),
  design: await archived('generation/design.json'),
  labels: await archived('snapshot/labels.json'),
  verification: { ...summary, scenarios, passedIds: scenarios.slice(0, summary.passed).map(s => s.id) },
  html: await readFile(join(archive, 'generation/ui/index.html'), 'utf8'),
}
const english = structuredClone(expense)
const englishSteps = [
  'Enter the reason and amount. Claims over 200 require manager approval.',
  'Check EXPENSEAPPROVALREFERENCEWITHOUTINTERNALBREAKPOINTS20261223.',
  'The first approval changes the claim and removes it from the queue.',
  'Open My claims to see that this reimbursement has changed to approved.',
]
assert.equal(english.design.flow.length, englishSteps.length)
english.design.flow.forEach((step, index) => { step.step = englishSteps[index] })

const { outputFiles } = await build({
  absWorkingDir: studio, entryPoints: ['src/main.jsx'], outdir: 'assets', bundle: true,
  platform: 'browser', write: false, minify: true, loader: { '.woff2': 'dataurl' },
})
const files = new Map(outputFiles.map(file => [`/assets/${basename(file.path)}`, {
  body: Buffer.from(file.contents), type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript',
}]))
files.set('/', { type: 'text/html; charset=utf-8', body: (await readFile(join(studio, 'index.html'), 'utf8'))
  .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
  .replace('/src/main.jsx', '/assets/main.js') })

const parent = await realpath(tmpdir())
assert.match(relative(repo, parent), /^(?:\.\.|[a-z]:)/i, 'Workspace data must use a temp directory outside the repository')
const dataRoot = await mkdtemp(join(parent, 'aisep-step-wrap-'))
const result = { phase, dataRoot, modelCalls: 0, outsideRequests: [], errors: [], cases: [] }
const app = createApp({
  dataRoot, loadEnv: false, localWorkspaceConfig: false, newTrialBackend: 'kernel', engine: 'v2',
  enableTitleGeneration: false,
  modelClient: { async chat() { result.modelCalls++; throw new Error('Unexpected model call') } },
})
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1')
  if (pathname.startsWith('/api/')) {
    Promise.resolve(app.handle(req, res)).catch(error => {
      result.errors.push(error.message)
      if (res.headersSent) res.destroy(error)
      else res.writeHead(error.status || 500).end()
    })
    return
  }
  const asset = files.get(pathname)
  if (asset) res.writeHead(200, { 'content-type': asset.type }).end(asset.body)
  else if (pathname === '/favicon.ico') res.writeHead(204).end()
  else res.writeHead(404).end()
})

async function createProject(base, title, spec) {
  const response = await fetch(`${base}/api/projects`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title, titleSource: 'user' }),
  })
  assert.equal(response.status, 200)
  const { project } = await response.json()
  assert.equal(project.trialBackend, 'kernel')
  const folder = join(app.store.projectDir(project.id), 'kernel')
  await mkdir(folder, { recursive: true })
  const filename = join(folder, 'working.sqlite')
  { using kernel = openKernel(spec.contract, { filename }) }
  startTrial(filename, spec)
  return project
}

async function measure(page) {
  return page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const bounds = node => {
      const rect = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return {
        name: node.className, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
        clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, whiteSpace: style.whiteSpace,
        overflowWrap: style.overflowWrap, overflowX: style.overflowX, minWidth: style.minWidth,
      }
    }
    const thread = document.querySelector('.k-thread')
    return {
      turns: thread.querySelector('.k-turns').childElementCount,
      thread: bounds(thread),
      steps: [...thread.querySelectorAll('[data-kernel-current] .kernel-step')].map(button => {
        const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
        const records = []
        while (walker.nextNode()) {
          const node = walker.currentNode
          if (!node.nodeValue.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          records.push({ text: node.nodeValue, style: bounds(node.parentElement),
            rects: [...range.getClientRects()].map(rect => rect.toJSON()) })
        }
        const ancestors = []
        for (let node = button; node && thread.contains(node); node = node.parentElement) {
          if (node === button || node.matches('.kernel-summary,.k-thread') || getComputedStyle(node).overflowX !== 'visible') {
            ancestors.push(bounds(node))
          }
        }
        const rects = records.flatMap(record => record.rects)
        const overflow = Math.max(0, ...rects.flatMap(rect => ancestors.flatMap(box => [box.left - rect.left, rect.right - box.right])))
        const buttonBounds = ancestors[0]
        const verticalOverflow = Math.max(0, ...rects.flatMap(rect => [buttonBounds.top - rect.top, rect.bottom - buttonBounds.bottom]))
        return { text: button.textContent, lines: new Set(rects.map(rect => rect.top)).size, overflow, verticalOverflow, ancestors, records }
      }),
    }
  })
}

let browser
try {
  await new Promise((done, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', done)
  })
  result.port = server.address().port
  assert.ok(![4383, 4385].includes(result.port))
  const base = `http://127.0.0.1:${result.port}`
  const zh = await createProject(base, '费用申请与报销', expense)
  const en = await createProject(base, 'Expense approvals', english)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  result.chrome = browser.version()
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
    for (const [lang, project, spec] of [['zh', zh, expense], ['en', en, english]]) {
      const context = await browser.newContext({ viewport, locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block' })
      try {
        await context.route('**/*', route => {
          const request = route.request()
          if (new URL(request.url()).origin === base) return route.continue()
          result.outsideRequests.push(new URL(request.url()).origin)
          return route.abort()
        })
        const page = await context.newPage()
        page.setDefaultTimeout(8000)
        page.on('pageerror', error => result.errors.push(error.message))
        page.on('response', response => {
          if (response.status() >= 400) result.errors.push(`${response.status()} ${new URL(response.url()).pathname}`)
        })
        await page.goto(`${base}/?project=${project.id}`)
        if (lang === 'en') {
          await page.locator('.sidebar button.language').click()
          await page.getByRole('button', { name: 'English', exact: true }).click()
          await page.locator('html:lang(en)').waitFor()
        }
        for (const view of ['user', 'developer']) {
          const mode = page.locator('.sidebar .k-perspective')
          if (view === 'developer') {
            await mode.getByRole('button', { name: lang === 'zh' ? '开发者版' : 'Developer', exact: true }).click()
            await page.locator('.kernel-inspector').waitFor()
          }
          await page.locator('.k-thread [data-kernel-current] .kernel-step').last().waitFor()
          const name = `${viewport.width}-${lang}-${view}`
          const measurement = await measure(page)
          result.cases.push({ name, ...measurement })
          await page.screenshot({ path: join(output, `${name}.png`), animations: 'disabled' })
          assert.equal(measurement.turns, 0, name)
          assert.equal(measurement.steps.length, spec.design.flow.length, name)
          for (const [index, step] of measurement.steps.entries()) {
            assert.ok(step.text.includes(spec.design.flow[index].step), `${name}: complete step ${index + 1}`)
            assert.ok(step.lines > 0, `${name}: visible text for step ${index + 1}`)
          }
        }
      } finally {
        await context.close()
      }
    }
  }
  assert.equal(result.modelCalls, 0)
  assert.deepEqual(result.outsideRequests, [])
  assert.deepEqual(result.errors, [])
  const clipped = result.cases.filter(item => item.thread.scrollWidth > item.thread.clientWidth + 1 ||
    item.steps.some(step => step.overflow > 1 || step.verticalOverflow > 1))
  console.log(JSON.stringify({ phase, chrome: result.chrome, port: result.port, clipped: clipped.map(item => item.name) }))
  assert.deepEqual(clipped.map(item => item.name), [], 'Each step must fit both its button and the conversation column')
} finally {
  try {
    await browser?.close()
    if (server.listening) await new Promise((done, reject) => server.close(error => error ? reject(error) : done()))
    await app.close()
    assert.match(relative(parent, await realpath(dataRoot)), /^aisep-step-wrap-[a-z0-9]+$/i)
    await rm(dataRoot, { recursive: true })
  } finally {
    await writeFile(join(output, 'measurements.json'), `${JSON.stringify(result, null, 2)}\n`)
  }
}
