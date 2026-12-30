import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { example } from '../../kernel/test/example.mjs'

const studio = resolve(import.meta.dirname, '..')
const origin = 'https://studio.invalid'
const evidence = process.env.AISEP_RECOVERY_EVIDENCE
const assets = new Map()
let browser

before(async () => {
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true, platform:'browser',
    outdir:'assets', write:false, minify:true, loader:{ '.woff2':'dataurl' } })
  for (const { path, contents } of outputFiles) assets.set('/assets/' + basename(path), {
    contentType:path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(contents),
  })
  assets.set('/', { contentType:'text/html; charset=utf-8', body:(await readFile(join(studio,'index.html'),'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') })
  if (evidence) await mkdir(evidence,{recursive:true})
  browser = await chromium.launch({ channel:'chrome', headless:true, args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND',
  ] })
})
after(async () => browser?.close())

const original = '做一个用品登记工具，保留已有记录。'
const customText = '已保存的登记照旧，以后的记录次日生效。'
const project = (id, title) => ({ id, title, trialBackend:'kernel', turns:[], kernel:{ session:'same-session', history:[] } })

function setWorking(p) {
  const contract = example()
  p.kernel.working = { revision:1, hash:'existing-rules' }
  p.kernel.current = { number:1, request:'adopted', changes:[], contract }
  p.kernel.actors = [{ id:'member-a', roles:['member'] }, { id:'member-b', roles:['member'] }]
  p.turns.push({ requestId:'adopted', status:'prototype', text:'登记个人用品。', result:{} })
}

function openCard(p, requestId) {
  const questions = [
    { id:'timing', text:'什么时候生效？', options:[{ id:'same-day', text:'当天生效' }, { id:'following-day', text:'次日生效' }] },
    { id:'history', text:'原有记录如何处理？', options:[{ id:'keep', text:'全部保留' }, { id:'start-new', text:'从头开始' }] },
  ]
  const result = p.kernel.current
    ? { clarification:{ requestId, questionnaireHash:'follow-up', revision:1, working:p.kernel.working, questions } }
    : { intake:{ requestId, hash:'opening', questions } }
  const turn = { requestId, status:'clarification', text:original, result }
  p.turns.push(turn)
  return turn
}

async function open(t, p, handle, viewport) {
  const context = await browser.newContext({ locale:'zh-CN', viewport, offline:true, serviceWorkers:'block' })
  const sent = [], errors = []
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors,[])
  })
  await context.routeWebSocket('**/*', () => errors.push('unexpected websocket'))
  await context.route('**/*', async (route) => {
    const req = route.request()
    const { origin:source, pathname, searchParams } = new URL(req.url())
    if (source !== origin) {
      errors.push('unexpected external request')
      return route.abort()
    }
    const resource = pathname.replace(`/api/projects/${p.id}/requirement-space/`, '')
    if (req.method() === 'GET') {
      if (assets.has(pathname)) return route.fulfill(assets.get(pathname))
      if (pathname === '/favicon.ico') return route.fulfill({ status:204 })
      if (pathname === '/api/projects') {
        const { id, title, trialBackend } = p
        return route.fulfill({json:{projects:[{ id, title, trialBackend }]}})
      }
      if (pathname === '/api/providers') return route.fulfill({json:{models:[],harnesses:[]}})
      if (resource === 'workbench') return route.fulfill({json:{kernel:p.kernel}})
      if (resource === 'delivery') return route.fulfill({json:{running:{}}})
      if (resource === 'kernel' && searchParams.get('view') === 'sources')
        return route.fulfill({json:{releases:[],runningReleases:{}}})
      if (resource === 'conversation') {
        const requestId = searchParams.get('requestStatus')
        if (requestId) return route.fulfill({json:{status:p.turns.some(turn => turn.requestId === requestId) ? 'failed' : 'unknown'}})
        return route.fulfill({json:searchParams.has('progress')
          ? { running:false } : { turns:p.turns, prototypeTitle:p.title } })
      }
      if (resource === 'kernel-frame') return route.fulfill({ contentType:'text/html',
        body:`<body><h1>Existing trial data</h1><script>parent.postMessage({type:'aisep:form-ready'}, '*')</script>` })
    }
    if (resource === 'conversation' && req.method() === 'POST') {
      const body = req.postDataJSON()
      sent.push(body)
      const reply = handle(body,sent.length)
      if (!reply) return route.abort('failed')
      return route.fulfill(reply)
    }
    errors.push(`${req.method()} ${pathname}`)
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8_000)
  await page.goto(origin + '/?project=' + p.id)
  return { page, sent }
}

const button = (root, name) => root.getByRole('button',{name,exact:true})
const click = (root, name) => button(root,name).click()
const sentBody = ({requestId, ...body}) => body
const notice = (page) => page.locator('.k-error')
const askRegion = (page) => page.locator('.k-questions')
const input = (page) => page.locator('.composer textarea')
const answer = (page) => askRegion(page).locator('textarea')
async function english(page) {
  await page.getByTestId('open-profile-settings').click()
  const settings = page.getByRole('dialog')
  await settings.locator('[data-section="appearance"]').click()
  await click(settings,'English')
  await settings.locator('.sm-close').click()
}
async function capture(page,name) {
  if (!evidence) return
  await notice(page).scrollIntoViewIfNeeded()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path:join(evidence,name), animations:'disabled' })
}
async function answerCard(page) {
  await click(page,'次日生效')
  await click(page,'下一题')
  await click(page,'自己填写')
  await answer(page).fill(customText)
  await click(page,'提交回答')
}

test('verification failure retains the adopted view and exact answers without a reload action', {timeout:60_000}, async (t) => {
  const p = project('p_delivery-feedback','用品登记')
  setWorking(p)
  openCard(p,'feedback-card')
  const { page, sent } = await open(t,p,(body,count) => {
    const unresolved = { code:'UNVERIFIED_CHANGE', requestId:body.requestId, revision:1, quotes:[original] }
    p.turns.push({ requestId:body.requestId, status:'blocked', text:'', result:{ unimplemented:unresolved } })
    p.kernel.unimplemented = [unresolved]
    return count === 1 ? {status:409,json:{error:'UNVERIFIED_CHANGE'}} : null
  },{width:1440,height:900})
  const view = page.frameLocator('iframe[data-kernel-frame]').getByRole('heading',{name:'Existing trial data'})
  await view.waitFor()
  await answerCard(page)
  await notice(page).filter({hasText:'独立核对'}).waitFor({timeout:3_000})
  assert.match(await notice(page).innerText(),/V1.*保持原样/u)
  assert.doesNotMatch(await notice(page).innerText(),/UNVERIFIED_CHANGE|重新载入/u)
  assert.equal(await button(notice(page),'重新载入').count(),0)
  assert.equal(await answer(page).inputValue(),customText)
  assert.equal(await button(page,'提交回答').isEnabled(),true)
  assert.equal(await button(page,'只续画原型').count(),0)
  assert.equal(await view.isVisible(),true)
  await capture(page,'unverified-card-1440-zh.png')
  const more = notice(page).locator('summary')
  await more.press('Enter')
  assert.equal(await notice(page).locator('code').innerText(),'UNVERIFIED_CHANGE')
  await more.press('Enter')
  await page.evaluate((id) => {
    const key = 'aisep.studio.design.4'
    const saved = JSON.parse(localStorage.getItem(key))
    delete saved.projects.find((item) => item.remoteId === id).drafts['member-a'].answers
    localStorage.setItem(key,JSON.stringify(saved))
  },p.id)
  await page.reload()
  await notice(page).waitFor()
  assert.equal(await answer(page).inputValue(),customText)
  const changeActor = async (index) => {
    await page.locator('.k-people > button').click()
    await page.locator('.k-people .dropdown button').nth(index).click()
  }
  await changeActor(1)
  await askRegion(page).getByRole('heading',{name:'什么时候生效？',exact:true}).waitFor()
  assert.equal(await notice(page).count(),0)
  assert.equal(await askRegion(page).locator('[aria-pressed=true]').count(),0)
  await changeActor(0)
  assert.equal(await answer(page).inputValue(),customText)
  assert.equal(sent.length,1)
  await english(page)
  await page.setViewportSize({width:1280,height:800})
  assert.match(await notice(page).innerText(),/independent check.*expected.*V1.*unchanged/sui)
  await capture(page,'unverified-card-1280-en.png')
  await click(page,'Back')
  assert.equal(await button(page,'次日生效').getAttribute('aria-pressed'),'true')
  await click(page,'Next')
  await click(page,'Submit answers')
  await notice(page).filter({hasText:'independent check'}).waitFor()
  assert.equal(sent.length,2)
  assert.deepEqual(sentBody(sent[0]),sentBody(sent[1]))
  assert.notEqual(sent[0].requestId,sent[1].requestId)
  assert.equal(sent[1].resumeView,undefined)
  assert.equal(await answer(page).inputValue(),customText)
  assert.equal(await view.isVisible(),true)
  t.diagnostic(`Chrome ${browser.version()} · bilingual retained answers, failed-response reconciliation, 2 explicit submissions`)
})

test('first-version contract failures keep both the message and later card answers on their normal controls', {timeout:60_000}, async (t) => {
  const p = project('p_first-version','新项目验收')
  const { page, sent } = await open(t,p,(body,count) => count === 2
    ? {json:{turn:openCard(p,body.requestId)}} : {status:409,json:{error:'CONTRACT_INVALID'}},
  {width:1280,height:800})
  await input(page).fill(original)
  await click(page,'发送')
  await notice(page).filter({hasText:'第一版还没有生成'}).waitFor({timeout:3_000})
  assert.equal(await button(notice(page),'重新载入').count(),0)
  assert.equal(await input(page).inputValue(),original)
  assert.equal(await notice(page).locator('code').isVisible(),false)
  assert.equal(await page.locator('iframe[data-kernel-frame]').count(),0)
  await capture(page,'first-version-input-1280-zh.png')
  await page.reload()
  await notice(page).waitFor()
  assert.equal(await input(page).inputValue(),original)
  assert.equal(sent.length,1)
  await input(page).fill('')
  assert.match(await notice(page).innerText(),/从「上次发送的文字」取回原话/u)
  await page.getByText('上次发送的文字',{exact:true}).click()
  await click(page,'加入草稿')
  assert.equal(await input(page).inputValue(),original)
  assert.equal(sent.length,1)
  await input(page).press('Enter')
  await answerCard(page)
  await notice(page).filter({hasText:'回答还在题卡上'}).waitFor()
  assert.equal(await button(notice(page),'重新载入').count(),0)
  assert.equal(await answer(page).inputValue(),customText)
  await english(page)
  assert.match(await notice(page).innerText(),/first version.*not.*answers are still on the card/sui)
  assert.doesNotMatch(await notice(page).innerText(),/submit them again|editing an answer/i)
  await capture(page,'first-version-card-1280-en.png')
  assert.equal(sent.length,3)
  await button(page,'Submit answers').press('Enter')
  await notice(page).waitFor()
  assert.equal(sent.length,4)
  assert.deepEqual(sentBody(sent[0]),sentBody(sent[1]))
  assert.deepEqual(sentBody(sent[2]),sentBody(sent[3]))
  assert.equal(sent[3].resumeView,undefined)
  t.diagnostic(`Chrome ${browser.version()} · original text and intake answers survive, 4 explicit submissions`)
})

test('an unverified edit reports one failure and keeps its exact request accessible without prompting a resend', {timeout:60_000}, async (t) => {
  const p = project('p_unverified-text','用品登记')
  setWorking(p)
  const { page, sent } = await open(t,p,(body) => {
    const unresolved = { code:'UNVERIFIED_CHANGE', requestId:body.requestId, revision:1, quotes:[original] }
    p.turns.push({ requestId:body.requestId, status:'blocked', text:body.text, result:{ unimplemented:unresolved } })
    p.kernel.unimplemented = [unresolved]
    return { status:409, json:{error:'UNVERIFIED_CHANGE'} }
  },{width:1440,height:900})
  await input(page).fill(original)
  await click(page,'发送')
  await notice(page).filter({hasText:'独立核对'}).waitFor()
  const outstanding = page.getByRole('region',{name:'未落实的要求'})
  await outstanding.waitFor()
  assert.match(await notice(page).innerText(),/V1.*保持原样.*文字还在输入框/u)
  assert.doesNotMatch(await notice(page).innerText(),/再发送|修改原话/u)
  assert.equal(await input(page).inputValue(),original)
  assert.equal(await outstanding.getByText(original,{exact:true}).isVisible(),false)
  await outstanding.getByText('查看未落实内容',{exact:true}).click()
  assert.equal(await outstanding.getByText(original,{exact:true}).isVisible(),true)
  await outstanding.getByText('查看未落实内容',{exact:true}).click()
  assert.equal(await page.locator('.k-turns .reply').filter({hasText:'这次改动未能通过核对'}).count(),0)
  await capture(page,'unverified-text-1440-zh.png')
  await page.reload()
  await notice(page).waitFor()
  assert.equal(await input(page).inputValue(),original)
  assert.equal(sent.length,1)
  await english(page)
  await page.setViewportSize({width:1280,height:800})
  assert.match(await notice(page).innerText(),/independent check.*V1.*unchanged.*text is still/sui)
  assert.doesNotMatch(await notice(page).innerText(),/send it again|edit your request/i)
  await capture(page,'unverified-text-1280-en.png')
  assert.equal(sent.length,1)
})
