import assert from 'node:assert/strict'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { studioKernel } from '../local/kernel-service.mjs'
import { trialPeople } from '../src/trial-people.mjs'
import { startTrial } from '../../kernel/gen/change.mjs'
import { verifyExpectations } from '../../kernel/gen/expectation.mjs'
import { aimAt } from '../../kernel/ladder/browser.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { expenseChecks as checks, expenseDesign as design, expenseLabels as labels, expenseTurns } from './fixtures/record-replay/expense.mjs'

const studio = resolve(import.meta.dirname, '..')
const expense = new URL('../../kernel/test/fixtures/preview-replay/expense/', import.meta.url)
const output = process.env.AISEP_NAVIGATION_EVIDENCE
const noteArchive = process.env.AISEP_CONVERSATION_ARCHIVE
let browser, fixture
const assets = new Map()

before(async () => {
  const entry = await readFile(join(studio, 'index.html'), 'utf8')
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'],
    outdir: 'assets', bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } })
  for (const file of outputFiles) assets.set('/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', source: file.contents,
  })
  assets.set('/', { type: 'text/html; charset=utf-8', source: entry
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  const [contractJson, html] = await Promise.all([
    readFile(new URL('contract.json', expense), 'utf8'),
    readFile(new URL('index.html', expense), 'utf8'),
  ])
  const contract = JSON.parse(contractJson)
  assert.equal(checks.scenarios.length, 5)
  const [intake, installed] = expenseTurns
  const sources = [{ text: intake.text }, ...intake.result.intake.questions.flatMap((question) => [
    { text: question.text, options: question.options.map((option) => option.text) },
    { text: installed.answers.find((answer) => answer.questionId === question.id).text },
  ])]
  const verifyDir = await mkdtemp(join(tmpdir(), 'aisep-nav-checks-'))
  try {
    const { verification } = await verifyExpectations({ dir: verifyDir, candidate: { contract }, sources,
      ask: async (_kind, _prompt, _input, retry) => {
        assert.equal(retry, 0)
        return JSON.stringify(checks)
      },
      revise: (failure) => assert.fail(JSON.stringify(failure.disagreements)),
    })
    assert.equal(verification.aligned, true)
    assert.deepEqual(verification.passedIds, [
      'threshold_200', 'min_and_zero', 'type_validation', 'role_permissions', 'multi_manager_flow',
    ])
    fixture = { contract, labels, design, verification, html, checks }
  } finally {
    await rm(verifyDir, { recursive: true, force: true })
  }
  if (output) await mkdir(output, { recursive: true })
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
})
after(async () => browser?.close())

async function isolate(t, pageOptions) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aisep-nav-'))
  const queue = [], calls = [], posts = [], errors = [], responses = [], fixtureErrors = []
  const kernel = studioKernel({ dataRoot, modelClient: {
    async chat(messages) {
      const input = JSON.parse(messages.at(-1).content)
      calls.push(input)
      assert.ok(queue.length, 'Unexpected call to the fixed response queue')
      const item = queue.shift()
      let reply
      try {
        reply = typeof item === 'function' ? await item(input) : item
      } catch (error) {
        fixtureErrors.push(error.message)
        throw error
      }
      if (reply instanceof Error) throw reply
      return { content: typeof reply === 'string' ? reply : JSON.stringify(reply), usage: { total_tokens: 10 } }
    },
  } })
  const server = createServer((req, res) => kernel.handler(req, res, () => {
    const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname)
    res.writeHead(asset ? 200 : 204, asset && { 'content-type': asset.type })
    res.end(asset?.source)
  }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light',
    locale: 'zh-CN', serviceWorkers: 'block', ...pageOptions })
  t.after(async () => {
    await context.close()
    await kernel.close()
    await new Promise((done) => server.close(done))
    await rm(dataRoot, { recursive: true, force: true })
    assert.deepEqual(fixtureErrors, [])
    assert.deepEqual(errors, [])
  })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort())
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (response.status() >= 400 || url.pathname.startsWith('/api/')) {
      responses.push([url.pathname, response.status()])
    }
  })
  page.on('request', (req) => {
    if (req.method() === 'POST') posts.push({ endpoint: new URL(req.url()).pathname.split('/').at(-1), ...req.postDataJSON() })
  })
  async function request(path, body, status = 200) {
    const response = await fetch(`${origin}${path}`, body && { method: 'POST',
      headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    const data = await response.json()
    assert.equal(response.status, status, data.error)
    return data
  }
  async function newProject(title) {
    const { project: { id } } = await request('/api/projects', { title })
    return { id, path: `/api/projects/${id}/requirement-space`, url: `${origin}/?project=${id}` }
  }
  async function project(title, archive) {
    const view = await newProject(title)
    const root = join(dataRoot, 'projects', view.id, 'kernel')
    await mkdir(root, { recursive: true })
    if (archive) {
      await Promise.all(['conversation.json', 'working.sqlite', 'previews'].map((name) =>
        cp(join(archive, name), join(root, name), { recursive: true }),
      ))
      return view
    }
    const file = join(root, 'working.sqlite')
    openKernel(fixture.contract, { filename: file }).close()
    startTrial(file, fixture)
    await writeFile(join(root, 'conversation.json'), JSON.stringify({ turns: expenseTurns, authoring: 'rdl' }))
    return view
  }
  async function visit(project) {
    const current = (await request(project.path + '/workbench')).kernel
    assert.equal(current.current.number, 1)
    assert.equal((await page.goto(project.url)).status(), 200)
    try {
      await form(page).locator('#reason').waitFor()
    } catch (error) {
      throw new Error(`${await page.locator('body').innerText()}\n${JSON.stringify({ responses, errors })}`, { cause: error })
    }
  }
  return { page, newProject, project, visit, request, posts, calls, queue }
}

const tab = (page, name) => page.getByRole('tab', { name, exact: true })
const button = (page, name) => page.getByRole('button', { name, exact: true })
const inspector = (page) => page.getByRole('region', { name: '需求理解', exact: true })
async function switchPerspective(page, role) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator(`[data-role-choice="${role}"]`).click()
  await settings.locator('.sm-close').click()
}
async function openInspector(page) {
  if (await inspector(page).isVisible()) return
  await tab(page, '规格').click()
  await page.getByRole('button', { name: /^查看本轮理解/ }).click()
  await inspector(page).waitFor()
}
async function openRuleView(page, name) {
  await openInspector(page)
  await button(inspector(page), name).click()
}
const form = (page) => page.frameLocator('iframe[data-kernel-frame]')
const editor = (page) => page.locator('.composer textarea')
const state = async (f, p) => (await f.request(p.path + '/workbench')).kernel
const conversations = (f) => f.posts.filter(({ endpoint }) => endpoint === 'conversation')
async function previewSteps(f, p, count) {
  try {
    await f.page.locator('.kw-preview-steps').filter({ hasText: new RegExp(`^${count} 步$`, 'u') }).waitFor({ timeout: 25000 })
  } catch (error) {
    const { preview, previewError } = await state(f, p)
    const messages = await f.page.locator('.k-error, .kw-trial-error, .k-running').allTextContents()
    throw new Error(JSON.stringify({ messages, preview: preview?.stepCount, previewError, fixedCalls: f.calls.length }), { cause: error })
  }
}
async function send(page, text) {
  await editor(page).fill(text)
  await button(page, '发送').click()
}
async function language(page, value) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-section="appearance"]').click()
  await button(settings, value).click()
  await settings.locator('.sm-close').click()
}
async function identity(page, kernel, id) {
  const { name } = trialPeople(kernel, true).find((person) => person.id === id)
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').filter({ hasText: name }).click()
  await hasValue(page.getByTestId('kernel-actor'), id)
}
async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  if (output) await page.screenshot({ path: join(output, name + '.png'), animations: 'disabled' })
}
async function hasValue(locator, expected) {
  await locator.evaluate((element, value) => new Promise((resolve, reject) => {
    const deadline = performance.now() + 5000
    const check = () => {
      if (element.value === value) resolve()
      else if (performance.now() > deadline) reject(new Error(`Value ${element.value} did not become ${value}`))
      else requestAnimationFrame(check)
    }
    check()
  }), expected)
}
async function submitClaim(page, reason, amount) {
  const frame = page.frameLocator('.k-frame-host[aria-busy="false"] iframe[data-kernel-frame]')
  const list = frame.locator('#myList')
  const submit = frame.locator('#submitBtn:enabled')
  const reasonInput = frame.locator('#reason')
  const amountInput = frame.locator('#amount')
  try {
    await list.locator('li').first().waitFor()
    await submit.waitFor()
    await reasonInput.fill(reason)
    await amountInput.fill(String(amount))
    // The first read can finish before Chrome delivers pointer events inside the sandbox.
    await aimAt(submit)
    assert.equal(await reasonInput.inputValue(), reason)
    assert.equal(await amountInput.inputValue(), String(amount))
    const [response] = await Promise.all([
      page.waitForResponse((item) => {
        const request = item.request()
        if (request.method() !== 'POST' || !new URL(item.url()).pathname.endsWith('/kernel')) return false
        const command = request.postDataJSON()
        return command?.method === 'command' && command.id === 'submitClaim'
      }),
      submit.click(),
    ])
    const { input } = response.request().postDataJSON()
    assert.equal(input.reason, reason)
    assert.equal(input.amount, amount)
    assert.equal(response.status(), 200)
    assert.equal((await response.json()).status, 'ok')
    const claim = list.getByText(reason, { exact: true }).locator('xpath=..')
    await claim.getByText(String(amount), { exact: true }).waitFor()
  } catch (error) {
    throw new Error('The single submitClaim click did not complete: ' +
      (await form(page).locator('main').allTextContents()).join('\n'), { cause: error })
  }
}

function memoCandidate(text, answer, html) {
  const contract = structuredClone(fixture.contract)
  const sources = ['memoRequest', 'memoAnswer']
  contract.sources.push({ id: sources[0], text }, { id: sources[1], text: answer })
  const [submit] = contract.commands
  contract.entities[0].fields.push({ id: 'memo', type: 'text' })
  submit.input.push({ id: 'memo', type: 'text' })
  submit.effects[0].set.memo = ['input', 'memo']
  submit.modifies.push('claim.memo')
  submit.sources.push(...sources)
  for (const query of contract.queries) {
    query.fields.push('memo')
    query.sources.push(...sources)
  }
  const colleague = { id: 'memo-author', roles: ['colleague'] }
  const manager = { id: 'memo-reviewer', roles: ['manager'] }
  const check = {
    id: 'optionalMemo', sources, steps: [
      { actor: colleague, command: 'submitClaim', input: { reason: '带备注的单', amount: 240, memo: '已核对' },
        expect: { status: 'ok', id: 1 } },
      { actor: colleague, query: 'myClaims', expect: { status: 'ok', rows: [
        { _id: 1, reason: '带备注的单', amount: 240, status: 'pending', memo: '已核对' },
      ] } },
      { actor: manager, command: 'submitClaim', input: { reason: '他人代填', amount: 240, memo: '代填' },
        expect: { status: 'denied', code: 'ROLE', ruleId: 'submitClaim' } },
    ],
  }
  const withNullableField = (scenarios) => scenarios.map((scenario) => ({ ...scenario,
    ...(scenario.initial && { initial: { claim: (Array.isArray(scenario.initial) ? scenario.initial : scenario.initial.claim)
      .map((row) => ({ ...row, memo: null })) } }),
    steps: scenario.steps.map((step) => step.expect?.rows ? { ...step,
      expect: { ...step.expect, rows: step.expect.rows.map((row) => ({ ...row, memo: null })) },
    } : step),
  }))
  contract.scenarios = [...withNullableField(contract.scenarios), check]
  const proof = (data) => {
    const sourceId = data.sources.find((source) => source.text === answer)?.id
    assert.ok(sourceId)
    const steps = check.steps.map(({ actor, expect, ...step }) => ({ ...step, actor: actor.id,
      expect: expect.code ? { reject: expect.code } : step.query ? { rows: expect.rows } : { id: expect.id },
    }))
    return {
      actors: { ...fixture.checks.actors, [colleague.id]: { roles: colleague.roles }, [manager.id]: { roles: manager.roles } },
      scenarios: [...withNullableField(fixture.checks.scenarios), { id: check.id, sources: [sourceId], steps }],
    }
  }
  const page = html.replace('<button id="submitBtn"',
    '<div class="field"><label for="memo">备注（选填）</label><input id="memo" name="memo" data-aisep-input="memo"></div><button id="submitBtn"')
    .replace('reason:reason,amount:amount', 'reason:reason,amount:amount,memo:$(\'memo\').value||null')
    .replaceAll("li.appendChild(r);", "li.appendChild(r);if(row.memo){li.appendChild(mk('span',null,row.memo));}")
  return [contract, proof, page]
}

test('first clarification opens understanding, preserves an explicit view, and shows the answered version', async (t) => {
  const f = await isolate(t)
  const p = await f.newProject('报销本 · 首轮澄清')
  const { page } = f
  const [intake, installed] = expenseTurns
  const decisions = intake.result.intake.questions.map(({ text, options }) => ({
    text, options: options.map((option) => option.text), reason: '明确不同试用身份可以执行的操作。',
  }))
  await page.goto(p.url)
  f.queue.push({ decisions })
  await send(page, intake.text)
  const questions = page.getByRole('region', { name: '确认需求' })
  await questions.getByRole('heading', { name: decisions[0].text }).waitFor()
  await switchPerspective(page, 'developer')
  await inspector(page).getByRole('heading', { name: '待回答', exact: true }).waitFor()
  assert.equal(await tab(page, '规格').getAttribute('aria-selected'), 'true')
  await shot(page, '00-first-clarification-1440')

  await tab(page, '原型').click()
  await switchPerspective(page, 'user')
  await switchPerspective(page, 'developer')
  assert.equal(await tab(page, '原型').getAttribute('aria-selected'), 'true')
  await tab(page, '规格').click()
  await inspector(page).getByRole('heading', { name: '待回答', exact: true }).waitFor()
  for (const [index, { text }] of installed.answers.entries()) {
    await questions.getByRole('button').filter({ hasText: text }).click()
    if (index < installed.answers.length - 1) await button(questions, '下一题').click()
  }
  f.queue.push(fixture.contract, fixture.checks, fixture.html)
  await button(questions, '提交回答').click()
  try {
    await page.getByTestId('understanding-pill-current').getByText('V1 已生效', { exact: true }).waitFor()
  } catch (error) {
    const result = await state(f, p)
    t.diagnostic(JSON.stringify({ calls: f.calls.length, remaining: f.queue.length,
      visible: (await page.locator('body').innerText()).slice(-3500), version: result?.current?.number }))
    throw error
  }
  await inspector(page).getByText(installed.answers[0].text, { exact: true }).first().waitFor()
  assert.deepEqual(conversations(f).at(-1).answers.map(({ text }) => text), installed.answers.map(({ text }) => text))
  assert.equal((await state(f, p)).current.number, 1)
  await tab(page, '原型').click()
  await form(page).locator('#reason').waitFor()
  assert.equal(f.calls.length, 4)
  assert.deepEqual(f.queue, [])
})

test('four workspace groups keep all views, keyboard navigation and the same trial state', async (t) => {
  const f = await isolate(t)
  const p = await f.project('报销本 · 导航验收')
  const other = await f.project('另一个隔离项目')
  const { page } = f
  await f.visit(p)
  await submitClaim(page, '原有待批单', 300)
  await form(page).locator('#reason').fill('尚未填写完的事由')
  await editor(page).fill('稍后再发送的草稿')
  await page.getByTestId('kernel-select').click()
  await form(page).locator('[data-aisep-entity][data-aisep-id][tabindex="0"]').first().waitFor()
  await form(page).getByText('原有待批单', { exact: true }).click()
  await page.locator('.reference').getByText(/原有待批单/u).waitFor()
  const current = await state(f, p)
  await shot(page, '01-prototype-user-1440')
  await switchPerspective(page, 'developer')
  const topTabs = page.getByRole('tablist', { name: '开发者工作区' }).getByRole('tab')
  assert.deepEqual(await topTabs.allTextContents(), ['原型', '规格', '执行', '交付'])
  assert.deepEqual(await topTabs.evaluateAll((tabs) => tabs.map((tab) => {
    const panel = document.getElementById(tab.getAttribute('aria-controls'))
    return [tab.tabIndex, panel?.getAttribute('role'), panel?.getAttribute('aria-labelledby') === tab.id]
  })), [[0, 'tabpanel', true], [-1, 'tabpanel', true], [-1, 'tabpanel', true], [-1, 'tabpanel', true]])

  await tab(page, '原型').press('ArrowRight')
  const understanding = tab(page, '规格')
  const workflow = page.getByRole('tabpanel', { name: '规格' })
  const reviewRound = workflow.getByRole('button', { name: /^查看本轮理解/u })
  assert.equal(await understanding.evaluate((el) => el === document.activeElement), true)
  await reviewRound.press('Enter')
  const allRules = button(inspector(page), '全部规则')
  const back = button(workflow, '返回可执行契约')
  await inspector(page).waitFor()
  await allRules.press('Space')
  await workflow.getByRole('heading', { name: '本轮规格与依据' }).waitFor()
  await reviewRound.press('Enter')
  await inspector(page).waitFor()
  await back.press('Enter')
  assert.equal(await reviewRound.evaluate((el) => el === document.activeElement), true)
  await page.keyboard.press('Enter')
  await inspector(page).waitFor()
  assert.equal(await workflow.getByRole('heading', { name: '本轮规格与依据' }).count(), 0)
  await inspector(page).getByText(expenseTurns[0].text, { exact: true }).first().waitFor()
  await inspector(page).getByText(expenseTurns[1].answers[0].text, { exact: true }).first().waitFor()
  await inspector(page).getByRole('heading', { name: '本轮核对' }).scrollIntoViewIfNeeded()
  await shot(page, '02-understanding-1440')
  assert.equal(await understanding.getAttribute('aria-selected'), 'true')
  const submitRule = inspector(page).getByRole('region', { name: '业务影响' })
    .locator('details[data-impact-rule="submitClaim"]').first()
  await submitRule.locator('summary').press('Enter')
  const inspectDsl = button(submitRule, '查看 DSL')
  await inspectDsl.press('Enter')
  await page.getByRole('heading', { name: '本轮规格与依据' }).waitFor()
  assert.equal(await workflow.getAttribute('id'), await understanding.getAttribute('aria-controls'))
  assert.equal(await page.getByRole('tabpanel').count(), 1)
  assert.match(await workflow.innerText(), /提交/u)
  const knowledgeLink = button(workflow.getByRole('region', { name: '本轮请求与依据' }), '知识与依据')
  const citedKnowledge = workflow.getByRole('region', { name: '知识库' })
  await knowledgeLink.press('Enter')
  await button(citedKnowledge, '实践全库').click()
  await button(workflow, '返回可执行契约').press('Enter')
  assert.equal(await knowledgeLink.evaluate((el) => el === document.activeElement), true)
  await page.keyboard.press('Enter')
  await citedKnowledge.locator('.kl-request-id').getByText(expenseTurns[1].requestId, { exact: true }).waitFor()
  assert.equal(await button(citedKnowledge, '项目时间线').getAttribute('aria-pressed'), 'true')
  await button(workflow, '返回可执行契约').press('Enter')
  await reviewRound.press('Enter')
  await inspector(page).waitFor()
  await submitRule.locator('summary').evaluate((element) => { if (!element.parentElement.open) element.click() })
  await inspectDsl.press('Enter')
  await shot(page, '03-dsl-1440')
  await workflow.getByText('依据与页面绑定', { exact: true }).click()
  const trialWrites = f.posts.filter(({ method }) => method === 'command').length
  await workflow.getByRole('button', { name: '在原型定位' }).click()
  await page.getByText(/已标出「提交报销」/u).waitFor()
  assert.equal(f.posts.filter(({ method }) => method === 'command').length, trialWrites)
  await openRuleView(page, '知识库')
  await button(page, '实践全库').click()
  await page.locator('.kl-result-count').waitFor()
  assert.match(await page.locator('.kl-result-count').innerText(), /[1-9]\d* 条实践/u)
  await shot(page, '04-knowledge-1440')
  await tab(page, '交付').click()
  await page.getByRole('tabpanel', { name: '交付' }).getByText('contract.json', { exact: true }).first().waitFor()
  await shot(page, '05-delivery-1440')
  await openRuleView(page, '变更对照')
  await page.getByRole('heading', { name: '变更对照' }).waitFor()
  await understanding.press('End')
  assert.equal(await tab(page, '交付').getAttribute('aria-selected'), 'true')
  await page.keyboard.press('ArrowLeft')
  await page.getByRole('heading', { name: '历史阶段' }).waitFor()
  assert.equal(await tab(page, '执行').getAttribute('aria-selected'), 'true')
  await page.keyboard.press('Home')
  assert.equal(await tab(page, '原型').getAttribute('aria-selected'), 'true')
  await hasValue(form(page).locator('#reason'), '尚未填写完的事由')
  assert.equal(await editor(page).inputValue(), '稍后再发送的草稿')
  assert.match(await page.locator('.reference').innerText(), /原有待批单/u)
  assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame'), current.session)
  await identity(page, current, 'manager-1')
  await form(page).getByText('原有待批单', { exact: true }).waitFor()
  assert.equal(await page.locator('.reference').count(), 0)
  await identity(page, current, 'colleague-1')
  await page.locator('.reference').getByText(/原有待批单/u).waitFor()
  await language(page, 'English')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await tab(page, 'Prototype').press('ArrowRight')
  await page.getByRole('button', { name: /^Review this request/u }).press('Enter')
  await page.getByRole('region', { name: 'Requirement understanding' }).waitFor()
  const englishTabs = page.getByRole('tablist', { name: 'Developer workspace' }).getByRole('tab')
  assert.deepEqual(await englishTabs.allTextContents(), ['Prototype', 'Specification', 'Execution', 'Delivery'])
  const resources = page.getByRole('navigation', { name: 'Browse further evidence' }).getByRole('button')
  assert.deepEqual(await resources.allTextContents(), ['All rules', 'Compare changes', 'Knowledge library'])
  const englishUnderstanding = tab(page, 'Specification')
  assert.equal(await englishUnderstanding.getAttribute('aria-selected'), 'true')
  const resizer = page.getByRole('separator', { name: 'Resize chat' })
  for (let step = 0; step < 12; step++) await resizer.press('ArrowRight')
  const tabs = page.locator('.kw-tabs')
  assert.ok(await tabs.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.clientWidth <= 480))
  assert.ok(await resources.first().locator('..').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.getByRole('tabpanel', { name: 'Specification' }).locator('.kw-view:visible')
    .evaluate((el) => { el.scrollTop = 0 })
  await shot(page, '06-understanding-en-dark-1280')
  await button(page, 'Generate app').click()
  await page.getByTestId('kernel-export-review').getByRole('heading', { name: /V1/u }).first().waitFor()
  await shot(page, '07-review-en-dark-1280')
  await page.keyboard.press('Escape')
  assert.equal(await englishUnderstanding.getAttribute('aria-selected'), 'true')
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === `${other.path}/workbench` && response.ok()),
    page.locator('.sidebar .projects button').filter({ hasText: '另一个隔离项目' }).first().click(),
  ])
  await form(page).locator('#reason').waitFor()
  assert.equal(await tab(page, 'Prototype').getAttribute('aria-selected'), 'true')
  assert.equal(await editor(page).inputValue(), '')
  assert.equal(await page.locator('.reference').count(), 0)
  assert.deepEqual(conversations(f), [])
  assert.deepEqual(f.posts.filter(({ method, reviewOnly }) => method === 'export' && reviewOnly !== true), [])
  assert.equal(f.calls.length, 0)
  t.diagnostic(`Chrome ${browser.version()}; fixed responses ${f.calls.length}; right column ${await page.locator('.k-stage').evaluate((el) => el.clientWidth)}px`)
})

test('continue, fail, undo, discard and adopt against the exact preview the user saw', async (t) => {
  const f = await isolate(t)
  const p = await f.project('报销本 · 连续预览验收')
  const { page } = f
  const reason = form(page).locator('#reason')
  await f.visit(p)
  await submitClaim(page, '工作版旧单', 300)
  await reason.fill('只在工作版暂存的事由')
  const original = await state(f, p)
  const style = (size) => fixture.html.replace('<style>', `<style>\n#amount{font-size:${size}px}`)
  const cosmetic = { feedback: 'appearance' }
  const firstIntent = '把金额输入框放大一些'
  f.queue.push(cosmetic, style(21))
  await send(page, firstIntent)
  await previewSteps(f, p, 1)
  const first = (await state(f, p)).preview
  await hasValue(reason, '')
  assert.equal(conversations(f)[0].session, original.session)
  assert.deepEqual(conversations(f)[0].working, original.working)
  assert.equal(conversations(f)[0].previewRequestId, undefined)
  await submitClaim(page, '只留在预览的记录', 201)
  await form(page).locator('#reason').fill('跨预览保留的事由')

  const release = Promise.withResolvers()
  t.after(() => release.resolve())
  f.queue.push(async () => {
    await release.promise
    return new Error('fixed transport failure')
  })
  const failedText = '把按钮的文字再缩短一点'
  const queuedDraft = '把金额字改成更大的字号'
  await send(page, failedText)
  try {
    await page.locator('.k-running').waitFor()
    await editor(page).fill(queuedDraft)
    assert.ok(await button(page, '发送').isDisabled())
    assert.ok(await page.getByTestId('kernel-undo').isDisabled())
    assert.deepEqual(conversations(f).map(({ text }) => text), [firstIntent, failedText])
    await shot(page, '08-generation-with-next-draft-1440')
  } finally { release.resolve() }
  await page.locator('.k-error').getByText(/模型请求中断/u).waitFor()
  assert.equal((await state(f, p)).preview.request, first.request)
  assert.equal(await editor(page).inputValue(), queuedDraft)
  assert.equal(await page.locator('.k-turns .turn').filter({ has: page.getByText(failedText, { exact: true }) }).count(), 0)
  await page.locator('.kw-failed-draft summary').click()
  assert.match(await page.locator('.kw-failed-draft').innerText(), new RegExp(failedText, 'u'))
  await hasValue(form(page).locator('#reason'), '跨预览保留的事由')
  await shot(page, '09-failed-preview-and-saved-input-1440')

  f.queue.push(cosmetic, style(24))
  await button(page, '发送').click()
  await previewSteps(f, p, 2)
  const secondState = await state(f, p)
  assert.equal(conversations(f).at(-1).previewRequestId, first.request)
  assert.equal(secondState.preview.parentRequestId, first.request)
  await hasValue(form(page).locator('#reason'), '跨预览保留的事由')
  await form(page).getByText('只留在预览的记录', { exact: true }).waitFor()

  f.queue.push({ decisions: [{ text: '备注由谁填写？', options: ['同事本人', '负责人代填'], reason: '要保留录入权限。' }] })
  const memoRequest = '报销增加选填备注，需要决定谁填写'
  await send(page, memoRequest)
  const questions = page.getByRole('region', { name: '确认需求' })
  await questions.getByRole('heading', { name: '备注由谁填写？' }).waitFor()
  assert.equal(conversations(f).at(-1).previewRequestId, secondState.preview.request)
  await questions.getByRole('button', { name: /同事本人/u }).click()
  assert.ok(await page.getByTestId('kernel-adopt').isDisabled())
  await switchPerspective(page, 'developer')
  await openInspector(page)
  await page.getByRole('combobox', { name: '查看需求轮次' }).waitFor()
  await tab(page, '原型').click()
  assert.equal(await questions.getByRole('button', { name: /同事本人/u }).getAttribute('aria-pressed'), 'true')
  f.queue.push(...memoCandidate(memoRequest, '同事本人', style(27)))
  await questions.getByRole('button', { name: '提交回答' }).click()
  await previewSteps(f, p, 3)
  const third = await state(f, p)
  assert.equal(conversations(f).at(-1).previewRequestId, secondState.preview.request)
  assert.equal(conversations(f).at(-1).answers[0].text, '同事本人')
  await hasValue(form(page).locator('#reason'), '跨预览保留的事由')
  await form(page).locator('#memo').fill('预览内的备注')
  await submitClaim(page, '第三稿的测试单', 140)
  await form(page).getByText('预览内的备注', { exact: true }).waitFor()
  await shot(page, '10-preview-3-steps-1440')
  await openRuleView(page, '变更对照')
  await page.getByRole('heading', { name: '变更对照' }).waitFor()
  await shot(page, '11-preview-changes-1440')
  await tab(page, '原型').click()

  await page.reload()
  await previewSteps(f, p, 3)
  assert.equal((await state(f, p)).preview.request, third.preview.request)
  const stale = { method: 'adopt', session: third.session, previewRequestId: third.preview.request }
  await page.getByTestId('kernel-undo').press('Enter')
  await previewSteps(f, p, 2)
  assert.equal((await state(f, p)).preview.request, secondState.preview.request)
  assert.equal(f.posts.findLast(({ method }) => method === 'undo').previewRequestId, third.preview.request)
  await form(page).getByText('只留在预览的记录', { exact: true }).waitFor()
  await hasValue(reason, '')
  assert.equal(await form(page).locator('#memo').count(), 0)
  assert.equal((await f.request(p.path + '/kernel', stale, 409)).error, 'STALE_BASE')
  await page.getByTestId('kernel-discard').click()
  await page.getByTestId('kernel-discard').waitFor({ state: 'hidden' })
  assert.equal(f.posts.findLast(({ method }) => method === 'discard').previewRequestId, secondState.preview.request)
  assert.equal((await state(f, p)).current.number, 1)
  await form(page).getByText('工作版旧单', { exact: true }).waitFor()
  assert.equal(await form(page).getByText('只留在预览的记录', { exact: true }).count(), 0)
  await hasValue(reason, '只在工作版暂存的事由')

  await button(page, '更多试用操作').click()
  await button(page, '重新预览').click()
  await previewSteps(f, p, 1)
  await page.getByTestId('kernel-undo').click()
  await page.getByTestId('kernel-undo').waitFor({ state: 'hidden' })
  assert.equal((await state(f, p)).preview, undefined)

  f.queue.push(cosmetic, style(30))
  await send(page, '最终采用大号金额字体')
  await previewSteps(f, p, 1)
  const last = (await state(f, p)).preview.request
  await hasValue(reason, '')
  await reason.fill('仅当前预览使用的事由')
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })
  assert.equal(f.posts.findLast(({ method }) => method === 'adopt').previewRequestId, last)
  const adopted = await state(f, p)
  assert.equal(adopted.current.number, 1)
  assert.deepEqual(adopted.current.appearances, [last])
  assert.equal(await form(page).locator('#amount').evaluate((el) => getComputedStyle(el).fontSize), '30px')
  await hasValue(reason, '只在工作版暂存的事由')
  await openInspector(page)
  const rounds = page.getByRole('combobox', { name: '查看需求轮次' })
  const historicalReturnLabels = []
  const historyRequest = adopted.current.request
  assert.ok(historyRequest && historyRequest !== last)
  await rounds.selectOption({ index: 0 })
  await inspector(page).getByText('历史只读 · V1', { exact: true }).waitFor()
  await shot(page, '13-history-understanding-1440')
  for (const name of ['全部规则', '变更对照', '知识库']) {
    const entry = button(inspector(page), name)
    await entry.press('Enter')
    if (name === '知识库') {
      await page.getByRole('region', { name: '知识库' }).locator('.kl-request-id')
        .getByText(historyRequest, { exact: true }).waitFor()
    } else {
      const version = page.getByRole('combobox', { name: '查看的版本' })
      await version.waitFor()
      assert.equal(await version.inputValue(), historyRequest)
    }
    if (name === '全部规则') {
      // The specification is now the top-level view. Reopen the same round
      // through its explicit link, then inspect keyboard focus in that view.
      await page.getByRole('button', { name: /^查看本轮理解/ }).press('Enter')
    } else {
      const back = page.getByRole('button', { name: /^返回(?:需求理解|原型)$/u })
      const label = await back.innerText()
      if (label !== '返回需求理解') {
        historicalReturnLabels.push({ from:name, label })
        await shot(page, `15-return-label-${name === '知识库' ? 'knowledge' : 'changes'}`)
      }
      await back.press('Enter')
    }
    await inspector(page).getByText('历史只读 · V1', { exact: true }).waitFor()
    if (name === '全部规则') {
      assert.equal(await button(page, '返回可执行契约').evaluate(node => node === document.activeElement), true)
    } else assert.equal(await entry.evaluate(node => node === document.activeElement), true)
  }
  assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame'), adopted.session)
  await rounds.selectOption({ index: await rounds.getByRole('option').count() - 1 })
  const writesBeforeOpen = f.posts.filter(({ method }) => method === 'command').length
  await tab(page, '原型').click()
  assert.equal(await tab(page, '原型').getAttribute('aria-selected'), 'true')
  assert.equal(await tab(page, '原型').evaluate(node => node === document.activeElement), true)
  await hasValue(reason, '只在工作版暂存的事由')
  assert.equal(await page.locator('iframe[data-kernel-frame]').getAttribute('data-kernel-frame'), adopted.session)
  assert.equal(f.posts.filter(({ method }) => method === 'command').length, writesBeforeOpen)
  await shot(page, '14-back-to-live-trial-1440')

  const missingText = '允许报销单导入附件，不改变已有规则。'
  const unsupported = structuredClone(fixture.contract)
  unsupported.sources.push({ id: 'attachments', text: missingText })
  unsupported.gaps = [{ text: '允许报销单导入附件', sources: ['attachments'] }]
  const outstanding = page.getByRole('region', { name: '未落实的要求' })
  assert.equal(await outstanding.count(), 0)
  f.queue.push(unsupported)
  await send(page, missingText)
  await outstanding.waitFor()
  const unresolved = (await state(f, p)).unimplemented[0]
  assert.equal(unresolved.requestId, conversations(f).at(-1).requestId)

  f.queue.push(cosmetic, style(32))
  await send(page, '把金额字体改成 32 像素')
  await previewSteps(f, p, 1)
  const restyledPreview = await state(f, p)
  await page.getByTestId('kernel-adopt').click()
  await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' })
  assert.equal(f.posts.findLast(({ method }) => method === 'adopt').previewRequestId, restyledPreview.preview.request)
  await page.reload()
  await outstanding.getByText('查看未落实内容', { exact: true }).click()
  await outstanding.getByText(missingText, { exact: true }).waitFor()
  assert.ok(await outstanding.evaluate((node) => {
    const { top, bottom } = node.getBoundingClientRect()
    return top >= 0 && bottom <= window.innerHeight
  }))
  const restyled = await state(f, p)
  assert.equal(restyled.current.number, 1)
  assert.equal(restyled.working.hash, adopted.working.hash)
  assert.ok(restyled.current.appearances.includes(restyledPreview.preview.request))
  assert.deepEqual(restyled.unimplemented, [unresolved])
  assert.equal(await form(page).locator('#amount').evaluate((el) => getComputedStyle(el).fontSize), '32px')
  await hasValue(reason, '只在工作版暂存的事由')

  await button(page, '生成应用').click()
  const review = page.getByTestId('kernel-export-review')
  await review.locator('.kw-review-blocker').getByText(missingText, { exact: true }).waitFor()
  assert.equal(await review.getByTestId('kernel-export-confirm').isDisabled(), true)
  await shot(page, '12-review-pending-change-1440')
  await page.keyboard.press('Escape')
  await outstanding.getByText('撤回这项要求', { exact: true }).click()
  assert.equal(f.posts.some(({ method }) => method === 'withdrawUnimplemented'), false)
  await shot(page, '13-pending-withdrawal-1440')
  await outstanding.getByRole('button', { name: '确认撤回' }).click()
  await outstanding.waitFor({ state: 'hidden' })
  const withdrawal = f.posts.findLast(({ method }) => method === 'withdrawUnimplemented')
  assert.equal(withdrawal.requestId, unresolved.requestId)
  assert.equal(withdrawal.session, restyled.session)
  assert.equal(withdrawal.confirmed, true)
  assert.deepEqual((await state(f, p)).unimplemented, [])
  assert.equal((await state(f, p)).working.hash, adopted.working.hash)
  await button(page, '生成应用').click()
  await review.getByTestId('kernel-export-confirm').waitFor()
  assert.equal(await review.locator('.kw-review-blocker').count(), 0)
  assert.equal(await review.getByTestId('kernel-export-confirm').isEnabled(), true)
  await page.keyboard.press('Escape')
  assert.ok(f.posts.some(({ method, reviewOnly }) => method === 'export' && reviewOnly === true))
  assert.deepEqual(f.posts.filter(({ method, reviewOnly }) => method === 'export' && reviewOnly !== true), [])
  assert.deepEqual(f.queue, [])
  assert.deepEqual(historicalReturnLabels, [], '返回按钮应准确说明返回需求理解')
  t.diagnostic(`Chrome ${browser.version()}; ${f.calls.length} fixed responses including one injected failure; model requests 0`)
})

test('the ordinary conversation renders the recorded business reply for the real green-button preview',
  { skip: !noteArchive }, async (t) => {
    const f = await isolate(t)
    const original = await readFile(join(noteArchive, 'conversation.json'))
    const p = await f.project('今天完成了什么', noteArchive)
    const { page } = f
    await page.goto(p.url)
    const save = form(page).locator('#saveBtn')
    await save.waitFor()
    const { turns } = await f.request(p.path + '/conversation')
    const current = await state(f, p)
    const turn = turns.find(({ requestId }) => requestId === current.preview.request)
    const business = '保存按钮改为绿色；查看范围仍只显示自己写的内容。'
    const footer = '改动已生成，可在右侧试用并决定是否采用。'
    assert.equal(turn.status, 'note')
    assert.equal(turn.result.message, [business, footer].join('\n\n'))
    assert.equal(current.current.number, 1)
    assert.equal(current.current.appearances, undefined)

    const reply = page.locator('.k-turns .turn').filter({ has: page.locator('#turn-' + turn.requestId) }).locator('.reply')
    const originalReply = page.locator('.k-turns .reply').first()
    const chinese = await reply.textContent()
    assert.equal(chinese, business + '\n\n可在右侧试用，之后可采用或放弃。')
    assert.ok((await originalReply.textContent()).startsWith('做好了：写下今天完成的一件事'))
    const green = await save.evaluate((element) => getComputedStyle(element).backgroundColor)
    assert.equal(green, 'rgb(47, 125, 79)')
    await page.getByTestId('kernel-adopt').waitFor()
    assert.equal(await tab(page, '运行').count(), 0)
    await shot(page, '11-chat-business-reply-1440')

    await editor(page).fill('仅保留在输入框的草稿')
    await language(page, 'English')
    await reply.filter({ hasText: /Try the change on the right/u }).waitFor()
    const english = await reply.textContent()
    assert.equal(english, business + '\n\nTry the change on the right, then adopt or discard it.')
    assert.equal(await editor(page).inputValue(), '仅保留在输入框的草稿')
    await page.reload()
    await save.waitFor()
    assert.equal(await reply.textContent(), english)
    assert.equal((await state(f, p)).preview.request, turn.requestId)
    assert.deepEqual(f.posts.filter(({ method }) => !['caps', 'query', 'draftReceipts'].includes(method)), [])

    await page.getByTestId('kernel-discard').click()
    await page.getByTestId('kernel-discard').waitFor({ state: 'hidden' })
    const discarded = await reply.textContent()
    assert.equal(discarded, business + '\n\nThe design change was not applied.')
    const after = await state(f, p)
    assert.equal(after.preview, undefined)
    assert.deepEqual(after.working, current.working)
    assert.deepEqual(f.posts.filter(({ method }) => !['caps', 'query', 'draftReceipts'].includes(method)).map(({ method }) => method), ['discard'])
    assert.deepEqual(f.calls, [])
    assert.deepEqual(await readFile(join(noteArchive, 'conversation.json')), original)
    t.diagnostic(JSON.stringify({
      chrome: browser.version(), requestId: turn.requestId, status: turn.status, saved: turn.result.message,
      chinese, english, discarded, green, modelCalls: f.calls.length,
    }))
  })
