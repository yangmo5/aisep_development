import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const clientScript = readFileSync(new URL('../../kernel/client/aisep-client.js', import.meta.url), 'utf8')
const captureModule = readFileSync(new URL('../src/proto-capture.mjs', import.meta.url), 'utf8')

test('DevTools picker overlay selects arbitrary UI and record elements and captures real PNG screenshots in sandboxed iframe', { timeout: 60000 }, async (t) => {
  const require = createRequire(import.meta.url)
  let chromium
  try {
    chromium = require('playwright').chromium
  } catch {
    return t.skip('Playwright is not on NODE_PATH.')
  }
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  try {
    const { access } = await import('node:fs/promises')
    await access(executablePath)
  } catch {
    return t.skip('Local desktop Chrome is unavailable.')
  }

  const frameHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; padding: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; background: #fef3c7; color: #92400e; font-size: 12px; }
  .card { background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; margin-top: 10px; }
  button.primary { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 6px 12px; }
</style><script>${clientScript}</script></head>
<body>
  <header>
    <h1 id="title">项目看板</h1>
    <button type="button" id="topBtn" class="primary">新建条目</button>
  </header>
  <input id="searchBox" type="text" placeholder="搜索关键词" value="初始值" />
  <input id="flagBox" type="checkbox" />
  <textarea id="noteBox">旧备注</textarea>
  <select id="modeSel"><option value="a">全部</option><option value="b">进行中</option></select>
  <article id="rec8" class="card" data-aisep-entity="Entry" data-aisep-id="8">
    <span id="recBadge" class="badge" data-aisep-field="state">待审核</span>
    <button type="button" id="recBtn">修订正文</button>
  </article>
  <script>
    window.__clicks = 0
    document.getElementById('topBtn').addEventListener('click', () => window.__clicks++)
    document.getElementById('recBtn').addEventListener('click', () => window.__clicks++)
    document.body.dataset.ready = 'true'
  </script>
</body></html>`

  const hostHtml = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"></head>
<body>
  <iframe id="sandbox" sandbox="allow-scripts" width="640" height="480" src="/frame"></iframe>
  <script type="module">
    import { renderCaptureToDataUrl } from '/proto-capture.mjs'
    window.__picked = []
    window.__hover = null
    window.__checks = []
    window.__captured = null
    window.__rendered = null
    const frame = document.getElementById('sandbox')
    window.addEventListener('message', async (ev) => {
      if (ev.source !== frame.contentWindow) return
      if (ev.data?.type === 'aisep:picked') window.__picked.push(ev.data)
      if (ev.data?.type === 'aisep:pick-hover') window.__hover = ev.data
      if (ev.data?.type === 'aisep:pick-check-result') window.__checks.push(ev.data)
      if (ev.data?.type === 'aisep:captured') {
        window.__captured = ev.data
        window.__rendered = await renderCaptureToDataUrl(ev.data, { scale: 1 })
      }
    })
    window.__setPick = (active) => frame.contentWindow.postMessage({ type: 'aisep:pick', active }, '*')
    window.__checkPick = (seq, token) => frame.contentWindow.postMessage({ type: 'aisep:pick-check', seq, token }, '*')
    window.__capture = (rect = null) => {
      window.__rendered = null
      frame.contentWindow.postMessage({ type: 'aisep:capture', seq: 1, rect }, '*')
    }
  </script>
</body></html>`

  const server = createServer((req, res) => {
    if (req.url === '/frame') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "sandbox allow-scripts; form-action 'none'",
      })
      res.end(frameHtml)
      return
    }
    if (req.url === '/proto-capture.mjs') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end(captureModule)
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(hostHtml)
  })
  const baseUrl = await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      t.after(() => server.close())
      resolve(`http://127.0.0.1:${server.address().port}`)
    })
  })

  const browser = await chromium.launch({ headless: true, executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 900, height: 640 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(baseUrl)
  const frame = page.frameLocator('iframe#sandbox')
  await frame.locator('body[data-ready="true"]').waitFor()
  const originalBodyText = await frame.locator('body').innerText()

  // 1. Hover & click standalone button outside any record
  await page.evaluate(() => window.__setPick(true))
  await frame.locator('#topBtn').hover()
  assert.equal(await frame.locator('body').innerText(), originalBodyText)
  await page.waitForFunction(() => window.__hover?.label?.includes('新建条目'))
  const hover = await page.evaluate(() => window.__hover)
  assert.match(hover.label, /button · 「新建条目」/)
  assert.equal(hover.hasRecord, false)
  assert.ok(hover.rect.width > 0 && hover.rect.height > 0)

  await frame.locator('#topBtn').click()
  await page.waitForFunction(() => window.__picked.length === 1)
  const firstPick = await page.evaluate(() => window.__picked[0])
  assert.equal(firstPick.entity, undefined)
  assert.equal(firstPick.uiElement.tag, 'button')
  assert.equal(firstPick.uiElement.label, '新建条目')
  assert.match(firstPick.uiElement.cssPath, /#topBtn/)
  assert.ok(firstPick.uiElement.pickToken)
  assert.equal(await frame.locator('#topBtn').evaluate(() => window.__clicks), 0)
  await page.evaluate(token => window.__checkPick(1, token), firstPick.uiElement.pickToken)
  await page.waitForFunction(() => window.__checks.some(result => result.seq === 1))
  assert.equal(await page.evaluate(() => window.__checks.find(result => result.seq === 1).valid), true)
  await frame.locator('#topBtn').evaluate(el => { const duplicate = el.cloneNode(); el.after(duplicate) })
  await page.evaluate(token => window.__checkPick(2, token), firstPick.uiElement.pickToken)
  await page.waitForFunction(() => window.__checks.some(result => result.seq === 2))
  assert.equal(await page.evaluate(() => window.__checks.find(result => result.seq === 2).valid), false)
  await frame.locator('#topBtn').last().evaluate(el => el.remove())

  // 2. Hover & click child button inside a record -> preserves entity/id + uiElement
  await page.evaluate(() => window.__setPick(true))
  await frame.locator('#recBtn').hover()
  await page.waitForFunction(() => window.__hover?.label?.includes('修订正文'))
  const recTip = await page.evaluate(() => window.__hover)
  assert.match(recTip.label, /button · 「修订正文」 \(#8\)/)
  assert.equal(recTip.hasRecord, true)
  assert.equal(await frame.locator('#rec8').getAttribute('data-aisep-pick-highlight'), '')

  await frame.locator('#recBtn').click()
  await page.waitForFunction(() => window.__picked.length === 2)
  const secondPick = await page.evaluate(() => window.__picked[1])
  assert.equal(secondPick.entity, 'Entry')
  assert.equal(secondPick.id, 8)
  assert.equal(secondPick.uiElement.tag, 'button')
  assert.equal(secondPick.uiElement.label, '修订正文')
  assert.ok(secondPick.uiElement.pickToken)
  assert.equal(await frame.locator('#recBtn').evaluate(() => window.__clicks), 0)

  // 3. Escape cancels cleanly and removes overlay
  await page.evaluate(() => window.__setPick(true))
  await frame.locator('#searchBox').hover()
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.__picked.length === 3)
  assert.deepEqual(await page.evaluate(() => window.__picked[2]), { type: 'aisep:picked' })
  await page.waitForFunction(() => window.__hover?.rect === null)

  // 4. Modify live form controls and capture full viewport screenshot -> PNG
  await frame.locator('#searchBox').fill('实时输入内容')
  await frame.locator('#flagBox').check()
  await frame.locator('#noteBox').fill('最新备注文字')
  await frame.locator('#modeSel').selectOption('b')
  await page.evaluate(() => window.__capture(null))
  await page.waitForFunction(() => Boolean(window.__rendered))
  const fullShot = await page.evaluate(() => ({ captured: window.__captured, rendered: window.__rendered }))
  assert.match(fullShot.captured.html, /实时输入内容/)
  assert.match(fullShot.captured.html, /最新备注文字/)
  assert.match(fullShot.captured.html, /checked/)
  assert.match(fullShot.captured.html, /selected/)
  assert.equal(fullShot.rendered.format, 'png')
  assert.ok(fullShot.rendered.dataUrl.startsWith('data:image/png;base64,'))
  assert.equal(fullShot.rendered.width, 640)
  assert.equal(fullShot.rendered.height, 480)

  // 5. Cropped element screenshot
  await page.evaluate((rect) => window.__capture(rect), firstPick.uiElement.rect)
  await page.waitForFunction(() => Boolean(window.__rendered))
  const cropShot = await page.evaluate(() => window.__rendered)
  assert.equal(cropShot.format, 'png')
  assert.equal(cropShot.cropped, true)
  assert.ok(cropShot.width < 300 && cropShot.height < 120)

  assert.deepEqual(errors, [])
})

test('ordinary HTTP selection keeps the record and a verifiable token without executing its action', { timeout:30000 }, async t => {
  const { chromium } = createRequire(import.meta.url)('playwright')
  const executablePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  const browser = await chromium.launch({ headless:true, executablePath })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const origin = 'http://selection.test'
  const host = `<iframe id="frame" sandbox="allow-scripts" src="/frame"></iframe><script>
    window.picks=[]; window.checks=[];
    addEventListener('message',e=>{if(e.source!==document.querySelector('#frame').contentWindow)return;
      if(e.data?.type==='aisep:picked') picks.push(e.data);
      if(e.data?.type==='aisep:pick-check-result') checks.push(e.data)});
    window.pick=()=>document.querySelector('#frame').contentWindow.postMessage({type:'aisep:pick',active:true},'*');
    window.check=(seq,token)=>document.querySelector('#frame').contentWindow.postMessage({type:'aisep:pick-check',seq,token},'*');
  </script>`
  const frameHtml = `<script>${clientScript}</script><article data-aisep-entity="item" data-aisep-id="1">
    <button id="action" type="button">Select</button></article><script>
    window.writes=0; document.querySelector('#action').onclick=()=>writes++;
  </script>`
  await page.route(`${origin}/**`, route => route.fulfill({ contentType:'text/html',
    body:new URL(route.request().url()).pathname === '/frame' ? frameHtml : host }))
  await page.goto(origin)
  const frame = page.frameLocator('#frame')
  await frame.locator('#action').waitFor()
  assert.deepEqual(await frame.locator('#action').evaluate(() => ({ secure:isSecureContext,
    randomUUID:typeof crypto.randomUUID, randomBytes:typeof crypto.getRandomValues })),
  { secure:false, randomUUID:'undefined', randomBytes:'function' })
  await page.evaluate(() => window.pick())
  await frame.locator('#action').click()
  await page.waitForFunction(() => window.picks.length === 1)
  const pick = await page.evaluate(() => window.picks[0])
  assert.equal(pick.entity,'item')
  assert.equal(pick.id,1)
  assert.equal(pick.uiElement.label,'Select')
  assert.match(pick.uiElement.cssPath,/#action/u)
  assert.ok(pick.uiElement.pickToken)
  assert.equal(await frame.locator('#action').evaluate(() => window.writes),0)
  await page.evaluate(token => window.check(1,token),pick.uiElement.pickToken)
  await page.waitForFunction(() => window.checks.some(item=>item.seq===1))
  assert.equal(await page.evaluate(() => window.checks.find(item=>item.seq===1).valid),true)
  await frame.locator('#action').evaluate(node => node.remove())
  await page.evaluate(token => window.check(2,token),pick.uiElement.pickToken)
  await page.waitForFunction(() => window.checks.some(item=>item.seq===2))
  assert.equal(await page.evaluate(() => window.checks.find(item=>item.seq===2).valid),false)
})
