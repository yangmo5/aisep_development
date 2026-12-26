import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { chromium } from '../../../../../../code/node_modules/playwright/index.mjs'
import { classifyStudioRequest } from '../../../trial-browser.mjs'
import { dataRoot, liveStudio, origin, promptFingerprints, root, saveJson, studioFingerprints } from '../../../studio-launch.mjs'

const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const evidence = join(import.meta.dirname, '../../..')
const scratch = join(root, 'tmp/intent-ui/live-4385/answered-journey')
const viewport = { width: 1440, height: 900 }
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const cases = {
  'points-r5': { project: 'p_20261222_163582', opening: 'f8e496ad-b6c4-4286-b6ea-9e543e069aa2',
    answer: '28772d21-5002-42e1-93c4-8e5c8b9ab832', answerArchive: 'points-r5-live', actor: 'scorer-1', query: 'currentGame' },
  expense: { project: 'p_20261222_760775', opening: '2ff8f1c8-e473-4167-ae26-920b97c27c4c',
    answer: '97b82c3a-bf2c-469c-b4ff-b006c5e6f815', answerArchive: 'expense', actor: 'colleague-1', query: 'myClaims' },
}
const frontFiles = new Set([
  'KernelConversation.jsx', 'KernelInspector.jsx', 'KernelWorkspace.jsx', 'RequestEvidence.jsx',
  'kernel-inspector.mjs', 'kernel-export.js', 'kernel-understanding.js',
])

const empty = instance => [instance.writesInFlight, instance.disconnectedWritesInFlight, instance.releaseJobsInFlight, instance.closing]
const idle = [0, 0, 0, false]
const instance = await liveStudio()
assert.equal(instance.dataRoot, dataRoot)
assert.deepEqual(empty(instance), idle)
const at = new Date().toISOString()
const label = at.replace(/[^0-9]/g, '').slice(0, 17)
const proof = join(evidence, 'visual/live-trials/answered-journey', label)
mkdirSync(proof, { recursive: true })
mkdirSync(scratch, { recursive: true })

function sourceTree() {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true })
  const paths = ['code/studio-config.mjs', 'code/package.json', 'code/package-lock.json', 'code/studio-prototype/index.html',
    'code/studio-prototype/vite.config.mjs', 'code/studio-prototype/package*.json', 'code/studio-prototype/src',
    'code/studio-prototype/local', 'code/agent-v1/server', 'code/agent-v1/ui', 'code/kernel', 'code/lib',
    'code/software_engineering_templates']
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...paths)
    .split('\0').filter(name => name && !/(?:^|\/)(?:\.[^/]+|node_modules|test)(?:\/|$)/u.test(name))
  const hash = createHash('sha256')
  for (const file of [...new Set(files)].sort()) {
    const target = join(root, file)
    if (existsSync(target)) hash.update(file + '\0' + sha(readFileSync(target)) + '\n')
  }
  return { head: git('rev-parse', 'HEAD').trim(), sha256: hash.digest('hex'), filesConsidered: files.length }
}

function fileDiff(saved, local) {
  return Object.fromEntries([...new Set([...Object.keys(saved), ...Object.keys(local)])]
    .filter(name => saved[name] !== local[name]).map(name => [name, { launch: saved[name], local: local[name] }]))
}

function projectFiles(id) {
  const path = join(dataRoot, 'projects', id, 'kernel')
  return { entries: readdirSync(path).sort(), ...Object.fromEntries(['conversation.json', 'working.sqlite']
    .map(name => [name, sha(readFileSync(join(path, name)))])) }
}

async function apiRead(base, name) {
  const response = await fetch(origin + base + '/' + name, { redirect: 'error', signal: AbortSignal.timeout(8000), cache: 'no-store' })
  assert.equal(response.status, 200, name)
  return response.json()
}

function archiveTurn(key, request) {
  return read(join(evidence, 'studio', key, 'requests', request, 'turn.json'))
}

function bindings(contract, answers, roles, labels) {
  const quotes = new Map(contract.sources.map(source => [source.id, source.text]))
  return answers.map(answer => ['commands', 'queries', 'invariants'].flatMap(group => (contract[group] ?? []).flatMap(rule => {
    if (!rule.sources?.some(id => quotes.get(id) === answer.text)) return []
    if (group === 'invariants') return [{ group, id: rule.id, label: '整体限制', title: rule.id }]
    const title = labels[group][rule.id]
    return roles.filter(role => rule.roles.includes(role)).map(role => ({ group, id: rule.id, title, label: labels.roles[role] + ' · ' + title }))
  })))
}

function servedSource(url, bytes) {
  const { pathname } = new URL(url)
  const rel = pathname.startsWith('/@fs/')
    ? relative(root, decodeURIComponent(pathname.slice('/@fs/'.length)))
    : join('code/studio-prototype', decodeURIComponent(pathname.slice(1)))
  const file = rel.replaceAll('\\', '/')
  const sourceMap = bytes.toString('utf8').match(/sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)/u)
  const source = sourceMap && JSON.parse(Buffer.from(sourceMap[1], 'base64').toString('utf8')).sourcesContent?.[0]
  const local = file.startsWith('code/') && existsSync(join(root, file)) && readFileSync(join(root, file), 'utf8')
  const normalize = text => text.replaceAll('\r\n', '\n')
  return { file, url, transformedSha256: sha(bytes), sourceMapPresent: typeof source === 'string',
    ...(typeof local === 'string' && { localSha256: sha(local) }),
    ...(typeof source === 'string' && { servedSourceSha256: sha(source), sameSourceIgnoringLineEndings: typeof local === 'string' && normalize(source) === normalize(local) }) }
}

async function capture(caseId, config) {
  const { project, opening, answer, answerArchive, actor, query } = config
  const projectBase = '/api/projects/' + project + '/requirement-space'
  const url = origin + '/?project=' + project
  const dir = join(proof, caseId)
  mkdirSync(dir)
  const before = projectFiles(project)
  const [{ kernel }, conversation] = await Promise.all([apiRead(projectBase, 'workbench'), apiRead(projectBase, 'conversation')])
  const { working, current, session } = kernel
  const owner = conversation.turns.find(turn => turn.requestId === opening)
  const submitted = conversation.turns.find(turn => turn.requestId === answer)
  assert.equal(current.request, answer)
  assert.equal(current.number, 1)
  assert.equal(kernel.preview, undefined)
  assert.equal(owner.result.intake.confirmedByRequestId, answer)
  const archivedOwner = archiveTurn(caseId, opening)
  const archivedAnswer = archiveTurn(answerArchive, answer)
  const questions = owner.result.intake.questions
  assert.equal(owner.text, archivedOwner.text)
  assert.deepEqual(questions, archivedOwner.result.intake.questions)
  assert.deepEqual(owner.result.knowledge, archivedOwner.result.knowledge)
  assert.deepEqual(submitted.answers, archivedAnswer.answers)
  assert.deepEqual(current.contract, read(join(evidence, 'studio', answerArchive, 'requests', answer, 'snapshot/contract.json')))
  const expectedRules = bindings(current.contract, submitted.answers, current.contract.roles, current.labels)
  const result = { caseId, project, url, opening, answer, working, viewport, archiveMatches: true,
    original: owner.text, knowledge: owner.result.knowledge, verification: current.verification, startEvidence: current.startEvidence,
    browser: {}, questions: [], requests: [], blocked: [], console: [], errors: [], served: {}, checks: [], screenshots: [] }
  const profile = mkdtempSync(join(scratch, caseId + '-'))
  let ctx, page, phase = 'launch', index = 0
  const tasks = []
  const apiSeen = []
  function matches(name, actual, expected) {
    const match = JSON.stringify(actual) === JSON.stringify(expected)
    result.checks.push({ name, match, actual, expected })
    return match
  }
  try {
    ctx = await chromium.launchPersistentContext(profile, { executablePath: chromePath, headless: true, viewport, locale: 'zh-CN',
      serviceWorkers: 'block', acceptDownloads: false, artifactsDir: join(profile, 'artifacts') })
    result.browser = { executable: chromePath, version: ctx.browser()?.version(), freshProfile: true }
    await ctx.routeWebSocket('**/*', socket => socket.close())
    const accepted = new WeakMap()
    await ctx.route('**/*', route => {
      const request = route.request(), method = request.method()
      const parsed = new URL(request.url())
      const kind = classifyStudioRequest(project, { url: request.url(), method, resource: request.resourceType() })
      const get = method === 'GET' && ['working-read', 'navigation', 'shell'].includes(kind)
      let readOperation
      if (kind === 'kernel') {
        const body = request.postDataJSON()
        const fields = Object.keys(body).sort().join(',')
        if (body.actor === actor && body.session === session) {
          if (body.method === 'caps' && fields === 'actor,method,requestId,session') readOperation = 'caps'
          if (body.method === 'query' && body.id === query && fields === 'actor,id,input,method,requestId,session' &&
              body.input && typeof body.input === 'object' && !Array.isArray(body.input) && !Object.keys(body.input).length) readOperation = query
        }
      }
      if (!get && !readOperation) {
        result.blocked.push({ phase, url: parsed.origin + parsed.pathname, method, kind })
        return route.abort()
      }
      if (parsed.pathname.startsWith('/api/')) {
        const entry = { sequence: ++index, phase, url: parsed.origin + parsed.pathname, method, ...(readOperation && { readOperation, actor }) }
        result.requests.push(entry)
        accepted.set(request, entry)
      }
      return route.continue()
    })
    page = ctx.pages()[0] ?? await ctx.newPage()
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => result.errors.push({ phase, text: error.message }))
    page.on('console', msg => {
      if (['error', 'warning'].includes(msg.type())) result.console.push({ phase, level: msg.type(), text: msg.text() })
    })
    page.on('response', response => {
      const url = response.url(), path = new URL(url).pathname, entry = accepted.get(response.request())
      if (entry) {
        entry.status = response.status()
        if (path === projectBase + '/kernel-frame' || entry.readOperation || path === projectBase + '/workbench') {
          tasks.push(response.body().then(bytes => {
            if (path.endsWith('/kernel-frame')) entry.pageSha256 = sha(bytes)
            else {
              const body = JSON.parse(bytes.toString('utf8'))
              if (entry.readOperation) {
                const rows = Array.isArray(body.rows) ? body.rows : body.result?.rows
                Object.assign(entry, { statusField: body.status, ...(Array.isArray(rows) && { rowCount: rows.length, rowsSha256: sha(JSON.stringify(rows)) }) })
              } else apiSeen.push(body.kernel?.working)
            }
          }).catch(error => { entry.responseError = error.message }))
        }
      }
      if (frontFiles.has(path.split('/').at(-1)) && response.ok()) {
        tasks.push(response.body().then(bytes => { result.served[path] = servedSource(url, bytes) })
          .catch(error => { result.served[path] = { url, failure: error.message } }))
      }
    })
    const stage = page.locator('main.k-stage')
    const journey = page.getByRole('region', { name: '从需求到结果' })
    const modes = page.getByRole('group', { name: '工作区视图' })
    const user = modes.getByRole('button', { name: '用户版', exact: true })
    const dev = modes.getByRole('button', { name: '开发者版', exact: true })
    const frame = stage.locator('.k-frame-host iframe:visible')
    const checks = journey.locator('[data-ki-stage="checks"]')
    const rules = journey.locator('[data-ki-stage="rules"]')
    const shots = async (name, target = page) => {
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await target.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
      result.screenshots.push(relative(evidence, join(dir, name + '.png')).replaceAll('\\', '/'))
    }
    const version = async () => stage.locator('.k-rev').innerText()
    const switchMode = async (button, name) => {
      await button.click()
      matches(name + ' selected', await button.getAttribute('aria-pressed'), 'true')
      matches(name + ' version', await version(), 'V1')
    }
    const prototype = async () => {
      await stage.locator('.k-frame-host[aria-busy="false"] iframe:visible').waitFor({ state: 'visible' })
      const deadline = Date.now() + 8000
      while (!result.requests.some(request => request.readOperation === query && request.status === 200)) {
        assert.ok(Date.now() < deadline, 'No successful trial read of ' + query)
        await new Promise(resolve => setTimeout(resolve, 40))
      }
      const body = frame.contentFrame().locator('body')
      await body.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const fragment = await body.evaluate(el => ({ title: document.title, text: el.innerText, url: location.href,
        buttons: Array.from(el.querySelectorAll('button')).filter(button => button.checkVisibility())
          .map(button => ({ name: button.innerText, disabled: button.disabled })) }))
      return { ...fragment, version: await version() }
    }
    const review = async (mode, pane, screenshot) => {
      phase = 'generation-review-' + mode
      const trigger = stage.getByRole('button', { name: '生成应用', exact: true })
      const firstRequest = result.requests.length
      await trigger.click()
      const dialog = page.getByTestId('kernel-export-review')
      await dialog.waitFor({ state: 'visible' })
      const back = dialog.getByRole('button', { name: '返回原型', exact: true })
      const item = { mode, pane, title: await dialog.locator('h2').innerText(), hash: await dialog.locator('code').first().innerText(),
        back: await back.innerText(), confirmPresent: await dialog.getByRole('button', { name: '确认导出', exact: true }).isVisible() }
      matches(mode + ' review version', item.title, '生成应用 · V1')
      matches(mode + ' review contract hash', item.hash, working.hash)
      if (screenshot) await shots(mode + '-generation-review')
      await back.click()
      await dialog.waitFor({ state: 'detached' })
      item.focusRestored = await trigger.evaluate(button => button === document.activeElement)
      item.after = await journey.isVisible() ? 'inspector' : await frame.isVisible() ? 'prototype' : 'unknown'
      item.requests = result.requests.slice(firstRequest)
      return item
    }

    phase = 'initial-user'
    assert.equal((await page.goto(url, { waitUntil: 'domcontentloaded' })).status(), 200)
    assert.equal(page.url(), url)
    result.userBefore = await prototype()
    matches('initial user selected', await user.getAttribute('aria-pressed'), 'true')
    await shots('01-user-v1')
    phase = 'developer-inspector'
    await switchMode(dev, 'developer')
    await journey.waitFor({ state: 'visible' })
    result.round = await journey.locator('select option:checked').innerText()
    result.rail = await journey.locator('.ki-pipeline button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))
    await shots('02-developer-journey')
    const request = journey.locator('[data-ki-stage="request"]')
    const reveal = async (parent, name) => {
      const summary = page.getByText(name, { exact: true })
      const entry = parent.locator('details').filter({ has: summary }).first()
      if (!await entry.count()) return null
      if (await entry.getAttribute('open') === null) await entry.locator('summary').first().click()
      return entry
    }
    const original = await reveal(request, '原话与理解依据')
    result.developerOriginal = await request.locator('.ki-quote').innerText()
    matches('developer original wording', result.developerOriginal, owner.text)
    if (original) await shots('03-original-wording', original)
    const choices = await reveal(request, '业务选择与去向')
    result.choiceStatus = choices && await choices.locator('[data-ki-choice]').evaluateAll(items => items.map(item => ({
      disposition: item.getAttribute('data-ki-choice'), title: item.querySelector('b').innerText,
      status: item.querySelector('small')?.innerText, q: item.querySelector('button.ki-qid')?.innerText,
    })))
    const knowledge = await reveal(request, '检索实践')
    result.retrievalDisplay = knowledge && await knowledge.innerText()
    for (const item of owner.result.knowledge) {
      const matching = result.retrievalDisplay?.includes(item.title ?? item.id) && (!item.version || result.retrievalDisplay.includes(item.version))
      matches('knowledge ' + item.id, !!matching, true)
    }
    if (knowledge) await shots('04-knowledge', knowledge)
    result.checkText = await checks.innerText()
    result.pageText = await checks.locator('[data-ki-stage="prototype"]').innerText()
    matches('independent count', result.checkText.includes(current.verification.passed + '/' + current.verification.total), true)
    await shots('05-checks-and-page', checks)
    for (const [i, question] of questions.entries()) {
      const n = i + 1, panel = journey.locator('[data-ki-question="' + n + '"]')
      const recorded = submitted.answers.find(a => a.questionId === question.id)
      await panel.locator('summary').click()
      const actual = await panel.evaluate(el => {
        const response = el.querySelector('.ki-response')
        return { question: el.querySelector('.ki-qhead b').innerText,
          answer: [...response.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim(),
          answerBadge: response.querySelector('small')?.innerText,
          knowledgeReference: el.querySelector('.ki-reference')?.innerText ?? null,
          options: [...el.querySelectorAll('details ol li')].map(li => ({
            text: [...li.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim(),
            badge: li.querySelector('small')?.innerText ?? null,
          })),
        }
      })
      matches('Q' + n + ' question', actual.question, question.text)
      matches('Q' + n + ' answer', actual.answer, recorded.text)
      matches('Q' + n + ' original options', actual.options.map(o => o.text), question.options.map(o => o.text))
      const recommended = question.options.findIndex(option => option.id === question.recommendation?.optionId)
      const badge = question.recommendation?.kind === 'practice' ? '推荐' : 'AI 建议'
      matches('Q' + n + ' recommendation label', actual.options[recommended]?.badge?.includes(badge) ?? false, recommended >= 0)
      await shots('q' + n + '-question-and-answer', panel)
      const filter = panel.locator('.ki-trace')
      const expected = expectedRules[i]
      matches('Q' + n + ' has rule filter', await filter.count() > 0, expected.length > 0)
      let observed = []
      if (await filter.count()) {
        await filter.click()
        observed = await rules.locator('.ki-effect').evaluateAll(items => items.map(item => ({ label: item.querySelector('b').innerText,
          title: item.querySelector('b').getAttribute('title'), description: item.querySelector('span')?.innerText,
          citations: [...item.querySelectorAll('.ki-sources button')].map(button => button.innerText) })))
        const keys = rows => rows.map(row => row.label + (row.label === '整体限制' ? ' · ' + row.title : '')).sort()
        matches('Q' + n + ' rule source matches', keys(observed), keys(expected))
        matches('Q' + n + ' cited by every shown rule', observed.every(row => row.citations.includes('Q' + n)), true)
        await shots('q' + n + '-rule-filter', rules)
        const showAll = rules.getByRole('button', { name: '显示全部', exact: true })
        await showAll.click()
        matches('Q' + n + ' filter cleared', await filter.getAttribute('aria-pressed'), 'false')
      }
      result.questions.push({ n, id: question.id, recommendation: question.recommendation, ...actual, rules: observed, expectedRules: expected })
    }

    result.reviewDeveloper = await review('developer', 'inspector', true)
    if (result.reviewDeveloper.after !== 'prototype') await shots('06-return-from-developer-review')
    phase = 'open-prototype-from-journey'
    const open = journey.getByRole('button', { name: '原型 · 打开试用', exact: true })
    if (!await journey.isVisible()) await stage.getByRole('button', { name: '内核', exact: true }).click()
    await open.click()
    result.developerPrototype = await prototype()
    matches('developer prototype same rendered page', result.developerPrototype, result.userBefore)
    matches('journey prototype tab focused', await stage.getByRole('button', { name: '试用原型', exact: true })
      .evaluate(button => button === document.activeElement), true)
    phase = 'return-user'
    await switchMode(user, 'return to user')
    result.userAfter = await prototype()
    matches('return user same rendered page', result.userAfter, result.userBefore)
    result.reviewUser = await review('user', 'prototype', false)
    matches('return from user review', result.reviewUser.after, 'prototype')
    phase = 'return-developer'
    await switchMode(dev, 'return to developer')
    await journey.waitFor({ state: 'visible' })
    matches('return developer same round', await journey.locator('select option:checked').innerText(), result.round)
    phase = 'finish-user'
    await switchMode(user, 'final user')
    matches('final user same rendered page', await prototype(), result.userBefore)
  } catch (error) {
    result.failure = { phase, message: error.message }
    if (page) await page.screenshot({ path: join(dir, '99-interrupted.png'), animations: 'disabled', timeout: 4000 }).catch(() => {})
  } finally {
    await Promise.allSettled(tasks)
    await ctx?.close()
    result.activations = apiSeen
    result.state = { before, after: projectFiles(project) }
    const end = await apiRead(projectBase, 'workbench')
    matches('API working version unchanged', end.kernel.working, working)
    matches('Chrome workbench matches working version', apiSeen.length > 0 && apiSeen.every(seen => seen.hash === working.hash && seen.revision === working.revision), true)
    matches('kernel file hashes and directory entries unchanged', result.state.after, before)
    const studio = await liveStudio()
    matches('same idle Studio instance', [studio.id, studio.pid, ...empty(studio)], [instance.id, instance.pid, ...idle])
    result.screenshotDirectory = relative(evidence, dir).replaceAll('\\', '/')
    saveJson(join(import.meta.dirname, label + '-' + caseId + '.json'), result, { exclusive: true })
    return result
  }
}

const report = { at, studio: instance, localBefore: sourceTree(), fileDiff: fileDiff(instance.source.fingerprints.files, studioFingerprints()),
  promptDiff: fileDiff(instance.source.fingerprints.prompts, await promptFingerprints()), label, cases: {} }
for (const [caseId, config] of Object.entries(cases)) {
  try {
    const result = await capture(caseId, config)
    report.cases[caseId] = { report: label + '-' + caseId + '.json', failure: result.failure,
      unmatched: result.checks.filter(item => !item.match), review: [result.reviewDeveloper, result.reviewUser],
      screenshots: result.screenshots, blocked: result.blocked, errors: result.errors,
      questions: result.questions.map(q => ({ n: q.n, recommendation: q.options.map(o => o.badge), rules: q.rules.map(r => [r.label, r.title, r.citations]) })) }
  } catch (error) {
    report.cases[caseId] = { failure: { phase: 'before or after browser', message: error.message } }
  }
}
report.localAfter = sourceTree()
saveJson(join(import.meta.dirname, label + '-instance.json'), report, { exclusive: true })
console.log(JSON.stringify({ label, localBefore: report.localBefore, fileDiff: report.fileDiff, promptDiff: report.promptDiff, cases: report.cases }, null, 2))
if (Object.values(report.cases).some(entry => entry.failure || entry.unmatched?.length || entry.errors?.length)) process.exitCode = 1
