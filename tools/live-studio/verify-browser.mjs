import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { argument, isolatedEnv, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const env = isolatedEnv(dirs.run);
const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if (!existsSync(chrome)) throw new Error('Chrome is unavailable.');
const require = createRequire(path.join(dirs.code, 'package.json'));
const { chromium } = require('playwright');
const cases = JSON.parse(readFileSync(path.join(dirs.run, 'verification-cases.json'), 'utf8')).projects;
const browser = await chromium.launch({ executablePath: chrome, headless: true, env,
  args: ['--disable-background-networking', '--disable-sync'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
let passed = 0;
try {
  for (const c of cases) {
    const page = await context.newPage();
    const errors = [];
    const blocked = [];
    page.on('pageerror', () => errors.push('page error'));
    const guard = (route) => {
      const request = route.request();
      if (!['GET', 'HEAD'].includes(request.method())) {
        const url = new URL(request.url());
        let operation = '';
        try { operation = JSON.parse(request.postData() || '{}').method || ''; } catch {}
        if (/^\/api\/projects\/p_\d{8}_[a-f0-9]{6}\/requirement-space\/kernel$/.test(url.pathname) &&
            ['caps', 'query'].includes(operation)) return route.continue();
        blocked.push(request.method() + ' ' + url.pathname.replace(/p_\d{8}_[a-f0-9]{6}/g, ':project') + ' ' + operation);
        return route.abort();
      }
      return route.continue();
    };
    await page.route('**/*', guard);
    const workbench = page.waitForResponse((response) =>
      response.url().includes('/api/projects/' + c.id + '/requirement-space/workbench') &&
      response.request().method() === 'GET' && response.ok(), { timeout: 30000 });
    await page.goto('http://127.0.0.1:4328/?project=' + c.id, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const data = await (await workbench).json();
    if (data.kernel?.current?.number !== c.version) throw new Error('Unexpected project version.');
    const actor = page.getByTestId('kernel-actor');
    await actor.waitFor({ state: 'attached', timeout: 30000 });
    const options = await actor.locator('option').evaluateAll((els) => els.map((el) => el.value));
    if (!options.includes(c.actor)) throw new Error('Expected trial identity is unavailable.');
    const selected = await actor.inputValue();
    if (selected !== c.actor) throw new Error(c.label + ': selected identity ' + selected + ' differs from expected ' + c.actor + '.');
    const frame = page.locator('iframe[data-kernel-frame]');
    await frame.waitFor({ state: 'visible', timeout: 30000 });
    const src = await frame.getAttribute('src');
    if (!src?.includes('/api/projects/' + c.id + '/')) throw new Error('Prototype frame points to another project.');
    const frameHandle = await frame.elementHandle();
    const content = await frameHandle.contentFrame();
    await content.locator('body').waitFor({ state: 'visible', timeout: 30000 });
    if (errors.length || blocked.length) throw new Error('Page errors: ' + errors.length + '; blocked requests: ' + blocked.join(', '));
    console.log(c.label + ': expected version, identity and prototype frame verified.');
    passed++;
    await page.unroute('**/*', guard);
    await page.close();
  }
  console.log('Browser project checks: ' + passed + '/' + cases.length + '.');
} finally {
  await context.close();
  await browser.close();
}
