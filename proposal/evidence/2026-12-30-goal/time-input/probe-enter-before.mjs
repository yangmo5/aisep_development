// Diagnostic replay: existing sample contract, native renderer, real Chrome.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { renderPresentationHtml } from '../../../../code/kernel/render/index.mjs';
import { createKernelHttp } from '../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { example, alice } from '../../../../code/kernel/test/example.mjs';

const root = join(import.meta.dirname, '../../../../tmp/goal-20261230/time-input/enter-probe');
const tag = process.argv.includes('--after') ? 'after' : 'before';
mkdirSync(root, { recursive: true });
const contract = example();
contract.queries.push({ ...structuredClone(contract.queries[0]), id: 'shared', roles: ['member', 'viewer'], where: true });
const actor = { id: 'viewer-1', roles: ['viewer'] };
const presentation = { version: 'aisep-p/1', navigation: 'single', views: [{ id: 'work', title: 'Work', roles: ['viewer'], root: {
  id: 'root', type: 'stack', children: [
    { id: 'metrics', type: 'grid', children: [
      { id: 'm1', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: true }, label: 'Active' },
      { id: 'm2', type: 'metric', query: 'shared', aggregate: 'count', filter: { field: 'active', value: false }, label: 'Inactive' },
    ] },
    { id: 'flow', type: 'workflow', query: 'shared', entity: 'item', field: 'active', states: [{ id: true, label: 'Active' }, { id: false, label: 'Inactive' }] },
  ],
} }] };
const filename = join(root, 'data.sqlite'), uiFile = join(root, 'index.html');
const kernel = openKernel(contract, { filename });
if (!kernel.query('shared', actor, {}).rows?.length) kernel.command('create', alice, { qty: 3 });
kernel.close();
writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
const app = createKernelHttp({ contract, filename, uiFile, actors: { viewer: actor } });
const { chromium } = createRequire(import.meta.url)('../../../../code/node_modules/playwright');
let browser;
const results = [];
try {
  await app.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--disable-sync'] });
  for (let i = 0; i < 12; i++) {
    const viewport = i % 2 ? { width: 1280, height: 800 } : { width: 1440, height: 900 };
    const context = await browser.newContext({ viewport });
    await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actor).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    await page.goto(app.url());
    const frame = page.frameLocator('iframe');
    const details = frame.locator('.dsl-summary-disclosure');
    await details.waitFor();
    const child = page.frames().find(f => f !== page.mainFrame());
    await child.evaluate(() => {
      window.__g7trace = [];
      const initial = document.querySelector('.dsl-summary-disclosure');
      const state = () => ({ connected: initial.isConnected, oldOpen: initial.open,
        currentOpen: document.querySelector('.dsl-summary-disclosure')?.open,
        same: initial === document.querySelector('.dsl-summary-disclosure') });
      for (const kind of ['keydown', 'keyup', 'click', 'toggle', 'focus', 'blur']) {
        document.addEventListener(kind, event => {
          if (kind === 'toggle' || event.target.closest?.('.dsl-summary-disclosure')) {
            window.__g7trace.push({ event: kind, key: event.key, ...state() });
          }
        }, true);
      }
      new MutationObserver(() => {
        if (!initial.isConnected) window.__g7trace.push({ event: 'replaced', ...state() });
      }).observe(document.querySelector('#app') || document.body, { childList: true, subtree: true });
    });
    await details.locator('summary').press('Enter');
    const immediate = await details.evaluate(el => el.open);
    await page.waitForTimeout(120);
    const after = await details.evaluate(el => el.open);
    const trace = await child.evaluate(() => window.__g7trace);
    results.push({ iteration: i + 1, viewport, immediate, after, trace });
    await context.close();
  }
} finally {
  await browser?.close();
  await app.close();
  writeFileSync(join(import.meta.dirname, `enter-${tag}-trace.json`), JSON.stringify(results, null, 2) + '\n');
}
console.log(JSON.stringify({ count: results.length, immediateFalse: results.filter(r => !r.immediate).length,
  afterFalse: results.filter(r => !r.after).length, replaced: results.filter(r => r.trace.some(e => e.event === 'replaced')).length }));
