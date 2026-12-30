import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { createApp } from '../../server/index.mjs'
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs'
import { startTrial } from '../../kernel/gen/change.mjs'
import { openKernel } from '../../kernel/runtime/runtime.mjs'
import { deriveFallbackPresentation } from '../../kernel/dsl/presentation.mjs'
import { renderPresentationHtml } from '../../kernel/render/index.mjs'
import { generateUi } from '../../kernel/gen/ui-pipeline.mjs'
import { assembleGuidancePack } from '../../server/knowledge/guidance-pack.mjs'

const studio = resolve(import.meta.dirname, '..')
const shotDir = process.env.AISEP_BATCH3_SHOTS ? resolve(process.env.AISEP_BATCH3_SHOTS) : ''

async function startIsolatedStudio(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'aisep-b3-'))
  t.after(() => temp[Symbol.dispose]())
  if (shotDir) mkdirSync(shotDir, { recursive: true })
  const { outputFiles } = await build({
    absWorkingDir: studio,
    entryPoints: ['src/main.jsx'],
    bundle: true,
    outdir: 'assets',
    platform: 'browser',
    write: false,
    minify: true,
    loader: { '.woff2': 'dataurl' },
  })
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript',
    body: Buffer.from(item.contents),
  }]))
  assets.set('/', {
    contentType: 'text/html; charset=utf-8',
    body: readFileSync(join(studio, 'index.html'), 'utf8')
      .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
      .replace('/src/main.jsx', '/assets/main.js'),
  })

  const app = createApp({
    dataRoot: join(temp.path, 'data'),
    engine: 'v2',
    loadEnv: false,
    newTrialBackend: 'kernel',
    modelClient: {
      async chat() {
        throw new Error('Unexpected live model call during Batch 3 real-browser verification')
      },
    },
  })
  await app.listen()
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
  })
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== app.baseUrl) return route.abort()
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname))
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 })
    return route.continue()
  })
  t.after(async () => {
    await context.close()
    await browser.close()
    await app.close()
  })
  return { temp, app, browser, context }
}

function seedProject(studioCtx, { title, contract, presentation, html, labels, seedCommands = [] }) {
  const project = studioCtx.app.store.createProject(title)
  const projectDir = studioCtx.app.store.projectDir(project.id)
  configureTrialBackend(projectDir, 'kernel')
  const kernelDir = join(projectDir, 'kernel')
  const dbFile = join(kernelDir, 'working.sqlite')
  mkdirSync(kernelDir, { recursive: true })
  const kernel = openKernel(contract, { filename: dbFile })
  try {
    for (const step of seedCommands) {
      const res = kernel.command(step.command, step.actor, step.input)
      assert.equal(res.status, 'ok', `Seed ${step.command} failed: ${JSON.stringify(res)}`)
    }
  } finally {
    kernel.close()
  }
  startTrial(dbFile, {
    contract,
    extern: {},
    html,
    ...(presentation ? { presentation } : {}),
    labels,
    verification: { aligned: true, scenarios: contract.scenarios || [], passedIds: (contract.scenarios || []).map(s => s.id), sources: contract.sources || [] },
  })
  writeFileSync(join(kernelDir, 'conversation.json'), JSON.stringify({
    authoring: 'rdl',
    turns: [{
      requestId: 'r1',
      initial: true,
      status: 'prototype',
      text: contract.sources?.[0]?.text || title,
      createdAt: '2026-12-30T10:00:00.000Z',
      finishedAt: '2026-12-30T10:00:02.000Z',
      result: { version: 1, brief: title, message: `已建立「${title}」试用原型。`, stageSummary: { uiAttempts: 1 } },
    }],
  }, null, 2))
  return { project, projectDir, dbFile }
}

test('Batch 3 real-browser scenarios: profile, booking, live scoring, and spatial warehouse shelf', { timeout: 120_000 }, async t => {
  const studioCtx = await startIsolatedStudio(t)
  const page = await studioCtx.context.newPage()
  page.setDefaultTimeout(10_000)

  // =========================================================================
  // 1. PROFILE / DIRECTORY (身份与资料: org-readonly name, editable preset avatar, same-name isolation)
  // =========================================================================
  const profilePrompt = '做一个公司内部通讯录，姓名取自组织名录不可本人改名，头像允许个人调整，支持按姓名搜索筛选。'
  const profileContract = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 's1', text: profilePrompt }],
    entities: [{
      id: 'memberProfile',
      fields: [
        { id: 'actorId', type: 'text', required: true },
        { id: 'displayName', type: 'text', required: true },
        { id: 'department', type: 'text', required: true },
        { id: 'avatar', type: 'enum', values: ['leaf', 'river', 'stone', 'amber'], required: true, default: 'leaf' },
      ],
    }],
    commands: [
      {
        id: 'registerMember',
        sources: ['s1'],
        roles: ['member'],
        input: [
          { id: 'actorId', type: 'text', required: true },
          { id: 'displayName', type: 'text', required: true },
          { id: 'department', type: 'text', required: true },
          { id: 'avatar', type: 'enum', values: ['leaf', 'river', 'stone', 'amber'], required: true },
        ],
        guard: ['gt', ['len', ['input', 'displayName']], 0],
        effects: [{ op: 'insert', entity: 'memberProfile', set: {
          actorId: ['input', 'actorId'],
          displayName: ['input', 'displayName'],
          department: ['input', 'department'],
          avatar: ['input', 'avatar'],
        } }],
        modifies: ['memberProfile.actorId', 'memberProfile.displayName', 'memberProfile.department', 'memberProfile.avatar'],
        ensures: [],
      },
      {
        id: 'updateAvatar',
        sources: ['s1'],
        roles: ['member'],
        target: { entity: 'memberProfile', by: 'profileId' },
        input: [
          { id: 'profileId', type: 'ref(memberProfile)', required: true },
          { id: 'avatar', type: 'enum', values: ['leaf', 'river', 'stone', 'amber'], required: true },
        ],
        guard: ['eq', ['row', 'actorId'], ['actor.id']],
        effects: [{ op: 'update', entity: 'memberProfile', set: { avatar: ['input', 'avatar'] } }],
        modifies: ['memberProfile.avatar'],
        ensures: [],
      },
    ],
    queries: [{
      id: 'listDirectory',
      sources: ['s1'],
      roles: ['member'],
      entity: 'memberProfile',
      where: true,
      fields: ['_id', 'actorId', 'displayName', 'department', 'avatar'],
    }],
    invariants: [],
    scenarios: [],
    gaps: [],
  }
  const profilePack = assembleGuidancePack({ text: profilePrompt, spec: { number: 1, contract: profileContract } })
  assert.equal(profilePack.slices.uiHints.lockShell, false)
  assert.equal(profilePack.slices.uiHints.layoutMode, 'suggested')
  assert.ok(profilePack.layers.L2.matchedPractices.some(p => p.id === 'identity-profile'))
  const profileLabels = {
    entities: { memberProfile: '公司通讯录' },
    fields: {
      'memberProfile.displayName': '姓名',
      'memberProfile.department': '部门',
      'memberProfile.avatar': '预设头像',
    },
    commands: { updateAvatar: '更换头像' },
    values: { leaf: '青叶', river: '溪蓝', stone: '灰石', amber: '暖琥珀' },
  }
  const profilePres = {
    version: 'aisep-p/1',
    brandTitle: '公司内部通讯录',
    navigation: 'single',
    theme: { preset: 'clean-saas', accent: 'blue', density: 'comfortable', radius: 'medium' },
    views: [{
      id: 'view_directory',
      title: '成员名录',
      roles: ['member'],
      root: {
        id: 'root_dir',
        type: 'stack',
        dir: 'v',
        gap: 'md',
        children: [{
          id: 'card_dir',
          type: 'card',
          title: '组织名录（姓名只读，头像本人可调）',
          children: [{
            id: 'tbl_dir',
            type: 'table',
            query: 'listDirectory',
            columns: [
              { field: 'displayName', label: '姓名' },
              { field: 'department', label: '部门' },
              { field: 'avatar', label: '预设头像', kind: 'badge', toneMap: { leaf: 'success', river: 'info', stone: 'neutral', amber: 'warning' } },
            ],
            rowActions: [{ id: 'btn_avatar', type: 'button', label: '更换头像', command: 'updateAvatar', variant: 'primary', size: 'sm' }],
          }],
        }],
      },
    }],
  }
  const empA = { id: 'member-1', roles: ['member'] }
  const empB = { id: 'member-2', roles: ['member'] }
  const profileHtml = renderPresentationHtml({ contract: profileContract, presentation: profilePres, labels: profileLabels, lang: 'zh-CN' })
  const profileProj = seedProject(studioCtx, {
    title: '公司通讯录',
    contract: profileContract,
    presentation: profilePres,
    html: profileHtml,
    labels: profileLabels,
    seedCommands: [
      { command: 'registerMember', actor: empA, input: { actorId: 'member-1', displayName: '林夏', department: '研发部', avatar: 'leaf' } },
      { command: 'registerMember', actor: empB, input: { actorId: 'member-2', displayName: '林夏', department: '设计部', avatar: 'stone' } },
    ],
  })

  await page.goto(`${studioCtx.app.baseUrl}/?project=${profileProj.project.id}`)
  const frame1 = page.frameLocator('iframe[data-kernel-frame]')
  await frame1.getByText('研发部').waitFor()
  await frame1.getByText('设计部').waitFor()
  // member-1 updates own avatar (row 0)
  await frame1.locator('tbody tr').nth(0).getByRole('button', { name: '更换头像' }).click()
  await frame1.locator('select').first().selectOption('river')
  await frame1.getByRole('button', { name: /提交|确定|更换头像/u }).last().click()
  await frame1.locator('tbody tr').nth(0).getByText('溪蓝').waitFor()
  // Native runtime hides unauthorized rowAction on member-2's row, AND backend Kernel enforces GUARD refusal with zero writes
  assert.equal(await frame1.locator('tbody tr').nth(1).getByRole('button', { name: '更换头像' }).count(), 0)
  const wb1 = await (await fetch(`${studioCtx.app.baseUrl}/api/projects/${profileProj.project.id}/requirement-space/workbench`)).json()
  const deniedPeer = await (await fetch(`${studioCtx.app.baseUrl}/api/projects/${profileProj.project.id}/requirement-space/kernel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'command', session: wb1.kernel.session, actor: 'member-1', id: 'updateAvatar', input: { profileId: 2, avatar: 'amber' } }),
  })).json()
  assert.equal(deniedPeer.status, 'denied')
  assert.equal(deniedPeer.code, 'GUARD')
  assert.equal(await frame1.locator('tbody tr').nth(1).getByText('灰石').isVisible(), true)
  // Pick-element reference mode: clicking card title adds reference chip WITHOUT mutating data
  await page.getByTestId('kernel-select').click()
  await frame1.locator('[data-dsl-target="card_dir::title"]').click()
  await page.getByTestId('ui-element-reference').waitFor()
  if (shotDir) await page.screenshot({ path: join(shotDir, '01-profile-1440x900.png'), animations: 'disabled' })
  // Switch actor to member-2 -> element reference clears, reload persists both rows
  await page.locator('.k-people > button').click()
  await page.locator('.k-people .dropdown button').nth(1).click()
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'member-2')
  assert.equal(await page.getByTestId('ui-element-reference').count(), 0)
  await page.reload()
  await frame1.locator('tbody tr').nth(0).getByText('溪蓝').waitFor()
  assert.equal(await frame1.locator('tbody tr').nth(1).getByText('灰石').isVisible(), true)

  // =========================================================================
  // 2. EQUIPMENT BOOKING (设备预约: 30min + 10min gap, conflict refusal, minute-of-day)
  // =========================================================================
  const bookingPrompt = '帮我做设备预约，每次 30 分钟，同一设备两次预约间隔至少 10 分钟，不能冲突。'
  const bookingContract = {
    version: 'rdl-k/1',
    roles: ['member'],
    sources: [{ id: 's1', text: bookingPrompt }],
    entities: [{
      id: 'booking',
      fields: [
        { id: 'device', type: 'enum', values: ['printerA', 'laserB'], required: true },
        { id: 'startMin', type: 'integer', required: true, min: 0, max: 1410 },
        { id: 'endMin', type: 'integer', required: true, min: 30, max: 1440 },
      ],
    }],
    commands: [{
      id: 'bookSlot',
      sources: ['s1'],
      roles: ['member'],
      input: [
        { id: 'device', type: 'enum', values: ['printerA', 'laserB'], required: true },
        { id: 'startMin', type: 'integer', required: true, min: 0, max: 1410 },
      ],
      guard: ['not', ['exists', 'booking', ['and',
        ['eq', ['row', 'device'], ['input', 'device']],
        ['lt', ['row', 'startMin'], ['add', ['input', 'startMin'], 40]],
        ['gt', ['add', ['row', 'endMin'], 10], ['input', 'startMin']],
      ]]],
      effects: [{ op: 'insert', entity: 'booking', set: {
        device: ['input', 'device'],
        startMin: ['input', 'startMin'],
        endMin: ['add', ['input', 'startMin'], 30],
      } }],
      modifies: ['booking.device', 'booking.startMin', 'booking.endMin'],
      ensures: [],
    }],
    queries: [{
      id: 'listBookings',
      sources: ['s1'],
      roles: ['member'],
      entity: 'booking',
      where: true,
      fields: ['_id', 'device', 'startMin', 'endMin'],
    }],
    invariants: [],
    scenarios: [],
    gaps: [],
  }
  const bookingPack = assembleGuidancePack({ text: bookingPrompt, spec: { number: 1, contract: bookingContract } })
  assert.equal(bookingPack.slices.uiHints.lockShell, false)
  assert.ok(bookingPack.layers.L2.matchedPractices.some(p => p.id === 'interval-policy'))
  const bookingLabels = {
    entities: { booking: '设备预约' },
    fields: { 'booking.device': '设备', 'booking.startMin': '开始时间', 'booking.endMin': '结束时间' },
    commands: { bookSlot: '预约 30 分钟' },
    values: { printerA: '3D 打印机 A', laserB: '激光切割机 B' },
  }
  const bookingPres = {
    version: 'aisep-p/1',
    brandTitle: '设备预约排期',
    navigation: 'single',
    theme: { preset: 'clean-saas', accent: 'blue', density: 'comfortable', radius: 'medium' },
    views: [{
      id: 'view_booking',
      title: '设备预约',
      roles: ['member'],
      root: {
        id: 'root_book',
        type: 'stack',
        dir: 'v',
        gap: 'md',
        children: [
          {
            id: 'card_book_form',
            type: 'card',
            title: '新建预约（30 分钟，同设备间隔 10 分钟）',
            children: [{
              id: 'form_book',
              type: 'form',
              command: 'bookSlot',
              submitLabel: '确认预约',
              layout: 'inline',
              fields: [
                { name: 'device', label: '设备', widget: 'select', required: true, options: [{ value: 'printerA', label: '3D 打印机 A' }, { value: 'laserB', label: '激光切割机 B' }] },
                { name: 'startMin', label: '开始时间', widget: 'minute-of-day', required: true },
              ],
            }],
          },
          {
            id: 'card_book_tbl',
            type: 'card',
            title: '已预约时段',
            children: [{
              id: 'tbl_book',
              type: 'table',
              query: 'listBookings',
              emptyText: '暂无预约记录',
              columns: [
                { field: 'device', label: '设备' },
                { field: 'startMin', label: '开始时间', kind: 'minute-of-day' },
                { field: 'endMin', label: '结束时间', kind: 'minute-of-day' },
              ],
            }],
          },
        ],
      },
    }],
  }
  const bookingHtml = renderPresentationHtml({ contract: bookingContract, presentation: bookingPres, labels: bookingLabels, lang: 'zh-CN' })
  const bookingProj = seedProject(studioCtx, {
    title: '设备预约',
    contract: bookingContract,
    presentation: bookingPres,
    html: bookingHtml,
    labels: bookingLabels,
  })

  await page.goto(`${studioCtx.app.baseUrl}/?project=${bookingProj.project.id}`)
  const frame2 = page.frameLocator('iframe[data-kernel-frame]')
  await frame2.getByText('暂无预约记录').waitFor()
  await frame2.locator('select').first().selectOption('printerA')
  await frame2.locator('input[type="time"]').fill('09:00')
  await frame2.getByRole('button', { name: '确认预约' }).click()
  await frame2.getByText('09:00').waitFor()
  await frame2.getByText('09:30').waitFor()
  // 09:39 violates 10-min gap -> GUARD refusal, input preserved, still 1 row
  await frame2.locator('input[type="time"]').fill('09:39')
  await frame2.getByRole('button', { name: '确认预约' }).click()
  await frame2.getByText(/拒绝/u).first().waitFor()
  assert.equal(await frame2.locator('input[type="time"]').inputValue(), '09:39')
  assert.equal(await frame2.locator('tbody tr').count(), 1)
  // 09:40 succeeds!
  await frame2.locator('input[type="time"]').fill('09:40')
  await frame2.getByRole('button', { name: '确认预约' }).click()
  await frame2.getByText('09:40').waitFor()
  // Other equipment at 09:15 unaffected!
  await frame2.locator('select').first().selectOption('laserB')
  await frame2.locator('input[type="time"]').fill('09:15')
  await frame2.getByRole('button', { name: '确认预约' }).click()
  await frame2.getByText('09:15').waitFor()
  assert.equal(await frame2.locator('tbody tr').count(), 3)
  if (shotDir) await page.screenshot({ path: join(shotDir, '02-booking-1440x900.png'), animations: 'disabled' })
  await page.reload()
  await frame2.getByText('09:40').waitFor()
  assert.equal(await frame2.locator('tbody tr').count(), 3)

  // =========================================================================
  // 3. LIVE SCORING (乒乓球计分器: live-interactive-console, 11-pt win by 2, deuce, lock & reset)
  // =========================================================================
  const scorePrompt = '做个乒乓球计分器，先到 11 分且 10 平后须领先 2 分获胜，结束后锁定比分，支持开新一局。'
  const scoreContract = {
    version: 'rdl-k/1',
    roles: ['scorer'],
    sources: [{ id: 's1', text: scorePrompt }],
    entities: [{
      id: 'match',
      fields: [
        { id: 'scoreA', type: 'integer', required: true, default: 0 },
        { id: 'scoreB', type: 'integer', required: true, default: 0 },
        { id: 'status', type: 'enum', values: ['playing', 'wonA', 'wonB'], required: true, default: 'playing' },
      ],
    }],
    commands: [
      {
        id: 'addA',
        sources: ['s1'],
        roles: ['scorer'],
        target: { entity: 'match', by: 'matchId' },
        input: [{ id: 'matchId', type: 'ref(match)', required: true }],
        guard: ['eq', ['row', 'status'], 'playing'],
        effects: [{
          op: 'update',
          entity: 'match',
          set: {
            scoreA: ['add', ['row', 'scoreA'], 1],
            status: ['if', ['and', ['gte', ['add', ['row', 'scoreA'], 1], 11], ['gte', ['sub', ['add', ['row', 'scoreA'], 1], ['row', 'scoreB']], 2]], 'wonA', 'playing'],
          },
        }],
        modifies: ['match.scoreA', 'match.status'],
        ensures: [],
      },
      {
        id: 'addB',
        sources: ['s1'],
        roles: ['scorer'],
        target: { entity: 'match', by: 'matchId' },
        input: [{ id: 'matchId', type: 'ref(match)', required: true }],
        guard: ['eq', ['row', 'status'], 'playing'],
        effects: [{
          op: 'update',
          entity: 'match',
          set: {
            scoreB: ['add', ['row', 'scoreB'], 1],
            status: ['if', ['and', ['gte', ['add', ['row', 'scoreB'], 1], 11], ['gte', ['sub', ['add', ['row', 'scoreB'], 1], ['row', 'scoreA']], 2]], 'wonB', 'playing'],
          },
        }],
        modifies: ['match.scoreB', 'match.status'],
        ensures: [],
      },
      {
        id: 'newGame',
        sources: ['s1'],
        roles: ['scorer'],
        input: [],
        guard: true,
        effects: [{ op: 'insert', entity: 'match', set: { scoreA: 0, scoreB: 0, status: 'playing' } }],
        modifies: ['match.scoreA', 'match.scoreB', 'match.status'],
        ensures: [],
      },
    ],
    queries: [{
      id: 'listMatches',
      sources: ['s1'],
      roles: ['scorer'],
      entity: 'match',
      where: true,
      fields: ['_id', 'scoreA', 'scoreB', 'status'],
    }],
    invariants: [],
    scenarios: [],
    gaps: [],
  }
  const scorePack = assembleGuidancePack({ text: scorePrompt, spec: { number: 1, contract: scoreContract } })
  assert.equal(scorePack.slices.uiHints.patternId, 'live-interactive-console')
  assert.equal(scorePack.slices.uiHints.createPlacement, 'inline-console')
  assert.equal(scorePack.slices.uiHints.lockShell, false)
  const scoreLabels = {
    entities: { match: '乒乓球计分器' },
    fields: { 'match.scoreA': '甲方得分', 'match.scoreB': '乙方得分', 'match.status': '状态' },
    commands: { addA: '甲方 +1', addB: '乙方 +1', newGame: '开新一局' },
    values: { playing: '进行中', wonA: '甲方胜', wonB: '乙方胜' },
  }
  const scorePres = deriveFallbackPresentation(scoreContract, scoreLabels, { title: '乒乓球计分器' }, scorePack.slices.uiHints)
  const scoreHtml = renderPresentationHtml({ contract: scoreContract, presentation: scorePres, labels: scoreLabels, lang: 'zh-CN' })
  const scorer = { id: 'scorer-1', roles: ['scorer'] }
  const scoreProj = seedProject(studioCtx, {
    title: '乒乓球计分器',
    contract: scoreContract,
    presentation: scorePres,
    html: scoreHtml,
    labels: scoreLabels,
    seedCommands: [{ command: 'newGame', actor: scorer, input: {} }],
  })

  await page.goto(`${studioCtx.app.baseUrl}/?project=${scoreProj.project.id}`)
  const frame3 = page.frameLocator('iframe[data-kernel-frame]')
  const btnA = frame3.getByRole('button', { name: '甲方 +1' }).first()
  const btnB = frame3.getByRole('button', { name: '乙方 +1' }).first()
  await btnA.waitFor()
  const clickScore = async (btn, cmdId) => {
    await Promise.all([
      page.waitForResponse(r => r.url().includes('/kernel') && r.request().postData()?.includes(`"${cmdId}"`)),
      btn.click(),
    ])
    await page.waitForResponse(r => r.url().includes('/kernel') && r.request().postData()?.includes('"listMatches"'))
  }
  for (let i = 0; i < 10; i++) {
    await clickScore(btnA, 'addA')
    await clickScore(btnB, 'addB')
  }
  // 11-10 via keyboard Enter -> still playing!
  await btnA.focus()
  await Promise.all([
    page.waitForResponse(r => r.url().includes('/kernel') && r.request().postData()?.includes('"addA"')),
    page.keyboard.press('Enter'),
  ])
  await page.waitForResponse(r => r.url().includes('/kernel') && r.request().postData()?.includes('"listMatches"'))
  await frame3.getByText('进行中').first().waitFor()
  // 12-10 -> wonA!
  await clickScore(btnA, 'addA')
  await frame3.getByText('甲方胜').first().waitFor()
  if (shotDir) await page.screenshot({ path: join(shotDir, '03-scoring-1440x900.png'), animations: 'disabled' })
  // Further click after lock is refused by GUARD (button may be disabled/hidden or return GUARD on Kernel)
  const wb3 = await (await fetch(`${studioCtx.app.baseUrl}/api/projects/${scoreProj.project.id}/requirement-space/workbench`)).json()
  const deniedScore = await (await fetch(`${studioCtx.app.baseUrl}/api/projects/${scoreProj.project.id}/requirement-space/kernel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method: 'command', session: wb3.kernel.session, actor: 'scorer-1', id: 'addA', input: { matchId: 1 } }),
  })).json()
  assert.equal(deniedScore.status, 'denied')
  assert.equal(deniedScore.code, 'GUARD')
  // Reset starts a new game (0-0 playing)
  await frame3.getByRole('button', { name: '开新一局' }).first().click()
  await frame3.getByText('进行中').first().waitFor()

  // =========================================================================
  // 4. SPATIAL WAREHOUSE SHELF (货架平面图拖拽: Free HTML on aisep bindings, non-overlap GUARD, color change, pick-element isolation, standalone trial window, 1280x800)
  // =========================================================================
  const shelfPrompt = '想把货架在仓库平面图上拖一拖，要求不能重叠，后续可改货架颜色且不改坐标。'
  const shelfContract = {
    version: 'rdl-k/1',
    roles: ['operator'],
    sources: [{ id: 's1', text: shelfPrompt }],
    entities: [{
      id: 'shelf',
      fields: [
        { id: 'code', type: 'text', required: true },
        { id: 'x', type: 'integer', required: true, min: 0, max: 100 },
        { id: 'y', type: 'integer', required: true, min: 0, max: 100 },
        { id: 'w', type: 'integer', required: true, min: 1, max: 50 },
        { id: 'h', type: 'integer', required: true, min: 1, max: 50 },
      ],
    }],
    commands: [
      {
        id: 'addShelf',
        sources: ['s1'],
        roles: ['operator'],
        input: [
          { id: 'code', type: 'text', required: true },
          { id: 'x', type: 'integer', required: true, min: 0, max: 100 },
          { id: 'y', type: 'integer', required: true, min: 0, max: 100 },
          { id: 'w', type: 'integer', required: true, min: 1, max: 50 },
          { id: 'h', type: 'integer', required: true, min: 1, max: 50 },
        ],
        guard: ['gt', ['len', ['input', 'code']], 0],
        effects: [{ op: 'insert', entity: 'shelf', set: {
          code: ['input', 'code'], x: ['input', 'x'], y: ['input', 'y'], w: ['input', 'w'], h: ['input', 'h'],
        } }],
        modifies: ['shelf.code', 'shelf.x', 'shelf.y', 'shelf.w', 'shelf.h'],
        ensures: [],
      },
      {
        id: 'moveShelf',
        sources: ['s1'],
        roles: ['operator'],
        target: { entity: 'shelf', by: 'shelfId' },
        input: [
          { id: 'shelfId', type: 'ref(shelf)', required: true },
          { id: 'x', type: 'integer', required: true, min: 0, max: 100 },
          { id: 'y', type: 'integer', required: true, min: 0, max: 100 },
        ],
        guard: ['not', ['exists', 'shelf', ['and',
          ['ne', ['row', '_id'], ['input', 'shelfId']],
          ['lt', ['input', 'x'], ['add', ['row', 'x'], ['row', 'w']]],
          ['gt', ['add', ['input', 'x'], ['row', 'w', 1]], ['row', 'x']],
          ['lt', ['input', 'y'], ['add', ['row', 'y'], ['row', 'h']]],
          ['gt', ['add', ['input', 'y'], ['row', 'h', 1]], ['row', 'y']],
        ]]],
        effects: [{ op: 'update', entity: 'shelf', set: { x: ['input', 'x'], y: ['input', 'y'] } }],
        modifies: ['shelf.x', 'shelf.y'],
        ensures: [],
      },
    ],
    queries: [{
      id: 'listShelves',
      sources: ['s1'],
      roles: ['operator'],
      entity: 'shelf',
      where: true,
      fields: ['_id', 'code', 'x', 'y', 'w', 'h'],
    }],
    invariants: [],
    scenarios: [],
    gaps: [],
  }
  const shelfPack = assembleGuidancePack({ text: shelfPrompt, spec: { number: 1, contract: shelfContract } })
  assert.equal(shelfPack.slices.uiHints.lockShell, false)
  assert.equal(shelfPack.slices.uiHints.taskArchetype, 'spatial-canvas')
  assert.ok(shelfPack.layers.L2.matchedPractices.some(p => p.id === 'coordinate-units'))

  const shelfHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>仓库货架平面图</title>
<style>
  :root { --shelf-bg: #2563eb; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
  main { max-width: 820px; margin: 18px auto; padding: 16px; }
  .bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 8px; }
  .floor { position: relative; width: 600px; height: 320px; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; background-image: radial-gradient(#cbd5e1 1px, transparent 1px); background-size: 24px 24px; }
  .shelf { position: absolute; box-sizing: border-box; border-radius: 8px; background: var(--shelf-bg); color: #fff; padding: 6px 8px; font-size: 13px; cursor: grab; display: flex; flex-direction: column; justify-content: space-between; border: 2px solid rgba(15,23,42,.12); }
  .shelf:focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }
  .controls { display: flex; gap: 8px; margin-top: 12px; align-items: center; flex-wrap: wrap; }
  button { padding: 6px 12px; border-radius: 6px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font-size: 13px; }
  button.primary { background: #2563eb; color: #fff; border-color: #2563eb; }
  #status { margin-top: 10px; min-height: 20px; font-size: 13px; color: #334155; }
  #status.err { color: #b91c1c; font-weight: 600; }
</style></head>
<body><main>
  <div class="bar">
    <h1>仓库货架平面图</h1>
    <button type="button" id="tint-btn">货架换琥珀色</button>
  </div>
  <div id="floor" class="floor" data-aisep-query="listShelves"></div>
  <div class="controls">
    <button type="button" class="primary" id="move-ok">将 A1 移至空闲区 (10, 35)</button>
    <button type="button" id="move-overlap">试将 A1 移至 B1 重叠区 (50, 10)</button>
  </div>
  <p id="status" role="status"></p>
</main>
<script>
(async () => {
  const floor = document.getElementById('floor');
  const status = document.getElementById('status');
  const scaleX = 5, scaleY = 4;
  let rows = [];
  function render() {
    floor.replaceChildren();
    for (const row of rows) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'shelf';
      el.dataset.aisepEntity = 'shelf';
      el.dataset.aisepId = String(row._id);
      el.style.left = (row.x * scaleX) + 'px';
      el.style.top = (row.y * scaleY) + 'px';
      el.style.width = (row.w * scaleX) + 'px';
      el.style.height = (row.h * scaleY) + 'px';
      el.innerHTML = '<strong data-aisep-field="code"></strong><span>(<span data-aisep-field="x"></span>,<span data-aisep-field="y"></span>)</span>';
      el.querySelector('[data-aisep-field="code"]').textContent = row.code;
      el.querySelector('[data-aisep-field="x"]').textContent = String(row.x);
      el.querySelector('[data-aisep-field="y"]').textContent = String(row.y);
      floor.appendChild(el);
    }
  }
  async function load() {
    const res = await aisep.query('listShelves', {});
    rows = res.rows || [];
    render();
  }
  async function move(shelfId, x, y) {
    try {
      const res = await aisep.command('moveShelf', { shelfId, x, y });
      if (res && res.status === 'ok') {
        status.className = '';
        status.textContent = '已更新货架位置：(' + x + ', ' + y + ')';
      } else {
        status.className = 'err';
        status.textContent = '位置重叠已被拒绝（' + ((res && res.code) || 'GUARD') + '），已保持原位。';
      }
    } catch (err) {
      status.className = 'err';
      status.textContent = '位置重叠已被拒绝（' + ((err && err.code) || 'GUARD') + '），已保持原位。';
    }
    await load();
  }
  document.getElementById('move-ok').addEventListener('click', () => {
    const a1 = rows.find(r => r.code === 'A1');
    if (a1) move(a1._id, 10, 35);
  });
  document.getElementById('move-overlap').addEventListener('click', () => {
    const a1 = rows.find(r => r.code === 'A1');
    if (a1) move(a1._id, 50, 10);
  });
  document.getElementById('tint-btn').addEventListener('click', () => {
    document.documentElement.style.setProperty('--shelf-bg', '#d97706');
    status.className = '';
    status.textContent = '已更新货架显示颜色（坐标未变更）。';
  });
  await aisep.caps();
  await load();
})();
</script></body></html>`

  const uiDir = join(studioCtx.temp.path, 'shelf-ui-check')
  mkdirSync(uiDir, { recursive: true })
  const validatedFree = await generateUi({ contract: shelfContract, dir: uiDir, authoredHtml: shelfHtml })
  assert.ok(validatedFree.html.includes('moveShelf'))

  const operator = { id: 'operator-1', roles: ['operator'] }
  const shelfProj = seedProject(studioCtx, {
    title: '仓库货架平面图',
    contract: shelfContract,
    html: validatedFree.html,
    labels: { entities: { shelf: '货架' }, commands: { moveShelf: '移动货架' } },
    seedCommands: [
      { command: 'addShelf', actor: operator, input: { code: 'A1', x: 10, y: 10, w: 20, h: 12 } },
      { command: 'addShelf', actor: operator, input: { code: 'B1', x: 50, y: 10, w: 20, h: 12 } },
    ],
  })

  await page.goto(`${studioCtx.app.baseUrl}/?project=${shelfProj.project.id}`)
  const frame4 = page.frameLocator('iframe[data-kernel-frame]')
  await frame4.locator('.shelf', { hasText: 'A1' }).waitFor()
  assert.match(await frame4.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,10\)/)
  // Valid move to (10, 35)
  await frame4.getByRole('button', { name: /空闲区/u }).click()
  await frame4.getByText('已更新货架位置：(10, 35)').waitFor()
  assert.match(await frame4.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,35\)/)
  // Overlap move to (50, 10) -> GUARD refusal, stays (10, 35)
  await frame4.getByRole('button', { name: /重叠区/u }).click()
  await frame4.getByText(/位置重叠已被拒绝/u).waitFor()
  assert.match(await frame4.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,35\)/)
  // Color change does NOT alter coordinates
  await frame4.getByRole('button', { name: '货架换琥珀色' }).click()
  assert.match(await frame4.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,35\)/)
  // Pick-element on shelf A1 adds reference chip ONLY, issues ZERO moveShelf commands
  let moveCallsDuringPick = 0
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().includes('/kernel') && req.postData()?.includes('"moveShelf"')) moveCallsDuringPick++
  })
  await page.getByTestId('kernel-select').click()
  await frame4.locator('.shelf', { hasText: 'A1' }).click()
  await page.locator('[data-testid="record-reference"], [data-testid="ui-element-reference"]').first().waitFor()
  assert.equal(moveCallsDuringPick, 0, 'picking shelf element must not trigger moveShelf')
  // Standalone trial window opens same live trial data, closes cleanly back to Studio
  const trialPage = await studioCtx.context.newPage()
  await trialPage.goto(`${studioCtx.app.baseUrl}/?project=${shelfProj.project.id}&trialWindow=1`)
  const trialFrame = trialPage.frameLocator('iframe[data-kernel-frame]')
  await trialFrame.locator('.shelf', { hasText: 'A1' }).waitFor()
  assert.match(await trialFrame.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,35\)/)
  await trialPage.close()
  if (shotDir) {
    await page.screenshot({ path: join(shotDir, '04-shelf-1440x900.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.waitForTimeout(220)
    await page.screenshot({ path: join(shotDir, '04-shelf-1280x800.png'), animations: 'disabled' })
  }
  await page.reload()
  await frame4.locator('.shelf', { hasText: 'A1' }).waitFor()
  assert.match(await frame4.locator('.shelf', { hasText: 'A1' }).innerText(), /\(10,35\)/)
})
