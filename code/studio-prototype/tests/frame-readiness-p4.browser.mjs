import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { trialFormAgent } from '../../shared/studio/kernel-drafts.js'

// Synthetic host fixture: project data and generation are not involved here.
// The archived real page is exercised separately by the free-ui-final probe.
test('trial frame waits for its initial authorized read, including after switching identity', { timeout: 30000 }, async (t) => {
  const shared = resolve(import.meta.dirname, '../../shared/studio/kernel-trial.js').replaceAll('\\', '/')
  const { outputFiles } = await build({ bundle: true, write: false, platform: 'browser', format: 'iife',
    stdin: { contents: `import { mountKernelTrial } from ${JSON.stringify(shared)}; window.mountKernelTrial = mountKernelTrial;`,
      resolveDir: resolve(import.meta.dirname, '..'), loader: 'js' } })
  const browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const frameHtml = `<!doctype html><html><head><meta charset="utf-8"><script>(${trialFormAgent})([])</script></head><body><button id="save" disabled>保存</button><span id="value"></span><script>
    addEventListener('message', event => {
      if (event.data.type === 'aisep:response' && event.data.seq === 1) window.startupCommand = event.data.code;
      if (event.data.type === 'aisep:response' && event.data.seq === 4) window.delayedCommand = event.data.code;
      if (event.data.type !== 'aisep:response' || event.data.seq !== 2) return;
      document.querySelector('#value').textContent = event.data.value.rows[0].qty;
      document.querySelector('#save').disabled = false;
    });
    addEventListener('DOMContentLoaded', () => {
      parent.postMessage({type:'aisep:request',method:'query',id:'own',input:{},seq:2}, '*');
      parent.postMessage({type:'aisep:request',method:'command',id:'create',input:{qty:9},seq:1}, '*');
      setTimeout(() => parent.postMessage({type:'aisep:request',method:'command',id:'create',input:{qty:8},seq:4}, '*'), 1200);
      document.querySelector('#save').addEventListener('click', () =>
        parent.postMessage({type:'aisep:request',method:'command',id:'create',input:{qty:4},seq:3}, '*'));
    });
  </script></body></html>`
  await context.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/frame/kernel-frame') return route.fulfill({ status: 200, contentType: 'text/html', body: frameHtml })
    if (path === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><body><div id="root"></div><script>${outputFiles[0].text}</script></body>` })
    return route.abort()
  })
  await page.goto('http://127.0.0.1/')
  await page.evaluate(() => {
    window.reads = []
    window.commands = []
    window.states = []
    const kernel = { session: 'isolated', actors: [{ id: 'first', roles: ['user'] }, { id: 'second', roles: ['user'] }],
      current: { number: 1, labels: {}, contract: { roles: ['user'], entities: [{ id: 'item', fields: [] }],
        queries: [{ id: 'own', entity: 'item', fields: ['_id', 'qty'], input: [] }], commands: [{ id: 'create', input: [] }] } } }
    window.bridge = window.mountKernelTrial({ root: document.querySelector('#root'), kernel, base: '/frame', project: 'fixture',
      tr: (zh) => zh, onReference() {}, refresh() {}, onFrameState: (state) => window.states.push(state),
      api(_path, { body }) {
        if (body.method === 'query') return new Promise(resolve => window.reads.push({ actor: body.actor, resolve }))
        if (body.method === 'command') window.commands.push(body)
        return Promise.resolve({ status: 'ok' })
      } })
  })
  await page.waitForFunction(() => window.reads.length === 1, null, { timeout: 5000 })
  assert.equal(await page.getByTestId('kernel-frame-loading').isVisible(), true)
  assert.equal(await page.locator('iframe').getAttribute('aria-hidden'), 'true')
  await page.frameLocator('iframe').locator('body').waitFor()
  await page.waitForFunction(() => window.commands.length === 0)
  await page.evaluate(() => window.bridge.switchActor('second'))
  await page.waitForFunction(() => window.reads.length === 2, null, { timeout: 5000 })
  await page.evaluate(() => { window.reads[0].resolve({ status: 'ok', rows: [{ _id: 1, qty: 4 }] }) })
  assert.equal(await page.getByTestId('kernel-frame-loading').isVisible(), true)
  await page.evaluate(() => { window.reads[1].resolve({ status: 'ok', rows: [{ _id: 2, qty: 7 }] }) })
  await page.waitForFunction(() => window.states.at(-1) === 'ready', null, { timeout: 5000 })
  assert.equal(await page.locator('iframe').getAttribute('aria-hidden'), null)
  const frame = page.frameLocator('iframe')
  assert.equal(await frame.locator('#value').textContent(), '7')
  assert.equal(await frame.locator('body').evaluate(() => window.startupCommand), 'UI_NOT_READY')
  assert.equal(await page.evaluate(() => window.commands.length), 0)
  await frame.locator('body').evaluate(() => new Promise(resolve => {
    const timer = setInterval(() => { if (window.delayedCommand) { clearInterval(timer); resolve() } }, 20)
  }))
  assert.equal(await frame.locator('body').evaluate(() => window.delayedCommand), 'UI_INTERACTION_REQUIRED')
  assert.equal(await page.evaluate(() => window.commands.length), 0)
  await frame.getByRole('button', { name: '保存' }).click()
  await page.waitForFunction(() => window.commands.length === 1, null, { timeout: 5000 })
  assert.equal(await page.evaluate(() => window.commands[0].actor), 'second')
})
