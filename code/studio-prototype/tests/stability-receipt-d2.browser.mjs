import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'

// Synthetic receipts exercise the real three Studio components; there is no
// model, Kernel mutation, network dependency, or human approval in this test.
test('all three receipt surfaces agree on verdict, audited counts and locale', async (t) => {
  const studio = resolve(import.meta.dirname, '..')
  const bundle = await build({ absWorkingDir: studio, bundle: true, write: false,
    outdir: 'assets', loader: { '.woff2': 'dataurl' },
    stdin: { resolveDir: studio, sourcefile: 'scope-fixture.jsx', loader: 'jsx', contents: `
      import React, { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { KernelUnderstandingPill } from './src/KernelUnderstandingPill.jsx';
      import { KernelDsl } from './src/KernelRules.jsx';
      import { KernelTuple8View } from './src/KernelTuple8View.jsx';
      import { purchasing } from './tests/project-understanding-fixture.mjs';
      import './src/tokens.css';

      const frozenReport = [{ intact: true }, { intact: true }];
      const exact = { status: 'SURVIVED_EXACT' };
      const removed = { status: 'REMOVED_IN_SCOPE' };
      const cases = {
        pass: { verdict: 'PASS', passed: true, frozenReport, frozenScope: { count: 99 },
          overrideAudit: [exact, removed] },
        unknown: { verdict: 'UNKNOWN_SCOPE', passed: false, frozenReport,
          actualChanges: [{ detail: 'PRIVATE_TECHNICAL_DIFF' }],
          overrideAudit: [exact, removed, { status: 'ANCHOR_UNVERIFIED' },
            { status: 'TARGET_UNVERIFIED' }, { status: 'ORPHANED_UNRESOLVED' }] },
        blocked: { verdict: 'BLOCKED_SCOPE_VIOLATION', passed: false, frozenReport,
          overrideAudit: [exact, { status: 'ORPHANED_BLOCKED' }] },
        missing: { passed: true, frozenReport },
      };
      function Fixture() {
        const [kind, setKind] = useState('unknown');
        const [english, setEnglish] = useState(false);
        const [history, setHistory] = useState(false);
        const t = (zh, en) => english ? en : zh;
        const spec = { ...purchasing, presentation: { views: [], overrides: [] }, stabilityReceipt: cases[kind] };
        const kernel = { session: 'synthetic-scope', actors: [], current: spec, history: [] };
        const model = { kernel, turns: [] };
        const context = { t, revision: { spec }, kernel, model };
        window.setReceipt = setKind;
        window.setLanguage = setEnglish;
        window.setHistory = setHistory;
        return <main style={{ padding: 20, display: 'grid', gap: 24 }}>
          <div data-testid="pill-holder"><KernelUnderstandingPill kernel={kernel} spec={spec} t={t} en={english} isHistory={history}/></div>
          <div data-testid="rules-holder"><KernelDsl model={model} t={t} navigate={() => {}}/></div>
          <div data-testid="tuple-holder"><KernelTuple8View context={context}/></div>
        </main>;
      }
      createRoot(document.getElementById('root')).render(<Fixture/>);
    ` },
  })
  const assets = new Map(bundle.outputFiles.map((file) => [file.path.endsWith('.css') ? '/assets/main.css' : '/assets/main.js', {
    type: file.path.endsWith('.css') ? 'text/css' : 'text/javascript', source: file.contents,
  }]))
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname
    if (path === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return res.end('<!doctype html><html data-theme="light"><head><link rel="stylesheet" href="/assets/main.css"></head><body><div id="root"></div><script type="module" src="/assets/main.js"></script></body></html>')
    }
    const asset = assets.get(path)
    res.writeHead(asset ? 200 : 404, asset ? { 'content-type': asset.type } : undefined)
    res.end(asset?.source)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const errors = [], unexpected = []
  page.on('pageerror', error => errors.push(error.message))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) { unexpected.push(url.origin); return route.abort() }
    return route.continue()
  })
  t.after(async () => {
    await context.close()
    await browser.close()
    await new Promise(done => server.close(done))
    assert.deepEqual(errors, [])
    assert.deepEqual(unexpected, [])
  })
  await page.goto(origin)
  const pill = page.getByTestId('pill-holder')
  const rules = page.getByTestId('rules-holder')
  const tuple = page.getByTestId('tuple-holder')
  await pill.locator('.kup-bar').click()
  await rules.locator('.kr-technical > summary').click()
  await rules.getByRole('button', { name: '界面 DSL (P) & 样式记忆' }).click()
  await tuple.getByTestId('tuple8-card-P').click()
  const surfaces = [pill.getByTestId('kup-stability-receipt'),
    rules.getByTestId('presentation-stability-receipt'), tuple.getByTestId('tuple8-stability-receipt')]
  for (const surface of surfaces) {
    assert.match(await surface.innerText(), /变更范围待核实/u)
    assert.match(await surface.innerText(), /样式记忆精确保留 1\/5 条/u)
    assert.doesNotMatch(await surface.innerText(), /范围外核验|越界|失败|PRIVATE_TECHNICAL_DIFF/u)
    assert.equal(await surface.getAttribute('data-verdict'), 'UNKNOWN_SCOPE')
  }
  const evidence = process.env.AISEP_D2_SCOPE_EVIDENCE
  if (evidence) {
    await mkdir(evidence, { recursive: true })
    await rules.getByTestId('presentation-stability-receipt').screenshot({ path: join(evidence, 'synthetic-unknown-1440.png') })
  }
  await page.evaluate(() => window.setReceipt('pass'))
  for (const surface of surfaces) {
    assert.match(await surface.innerText(), /变更范围核验通过/u)
    assert.match(await surface.innerText(), /范围外核验完好 2\/2 项/u)
    assert.match(await surface.innerText(), /样式记忆精确保留 1\/2 条/u)
    assert.doesNotMatch(await surface.innerText(), /99|PRIVATE_TECHNICAL_DIFF/u)
  }
  await page.evaluate(() => window.setReceipt('blocked'))
  for (const surface of surfaces) {
    assert.match(await surface.innerText(), /发现已知越界或校验问题/u)
    assert.doesNotMatch(await surface.innerText(), /范围外核验|核验通过/u)
  }
  await page.evaluate(() => { window.setReceipt('missing'); window.setHistory(true) })
  for (const surface of surfaces) {
    assert.match(await surface.innerText(), /稳定性结果未记录/u)
    assert.doesNotMatch(await surface.innerText(), /核验通过|范围外核验|越界/u)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark'
    window.setReceipt('unknown')
    window.setLanguage(true)
  })
  for (const surface of surfaces) {
    assert.match(await surface.innerText(), /Change scope needs review/u)
    assert.match(await surface.innerText(), /Style overrides exactly preserved 1\/5/u)
    assert.doesNotMatch(await surface.innerText(), /verified|violation|Frozen artifacts/u)
    const colors = await surface.evaluate(element => ({
      color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor,
    }))
    assert.notEqual(colors.color, colors.background)
  }
  if (evidence) await tuple.getByTestId('tuple8-stability-receipt').screenshot({ path: join(evidence, 'synthetic-unknown-1280-en-dark.png') })
})
