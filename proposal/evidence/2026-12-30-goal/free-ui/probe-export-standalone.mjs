// Direct, isolated package test. It does not invoke Studio approval or an external harness.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { exportApplication } from '../../../../code/kernel/export/index.mjs';
import { version } from '../../../../code/kernel/gen/change.mjs';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const cases = JSON.parse(readFileSync(join(evidence, 'synthetic-studio-result.json'), 'utf8')).projects;
const output = join(evidence, 'synthetic-releases');
mkdirSync(output, { recursive: true });
const require = createRequire(join(root, 'code/studio-prototype/package.json'));
const { chromium } = require('playwright');
const report = { synthetic: true, directPackage: true, modelCalls: 0, cases: {}, startedAt: new Date().toISOString() };
const save = () => writeFileSync(join(evidence, 'standalone-result.json'), JSON.stringify(report, null, 2));
let browser, server;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  for (const mode of ['free', 'native']) {
    const projectId = cases[mode].id;
    const file = join(evidence, 'synthetic-studio/projects', projectId, 'kernel/working.sqlite');
    const spec = version(file);
    assert.equal(Boolean(spec.presentation), mode === 'native');
    const destination = join(output, `${mode}-${Date.now()}-${randomBytes(3).toString('hex')}`);
    const item = report.cases[mode] = { projectId, version: spec.number, destination };
    exportApplication(spec, destination);
    assert.equal(readFileSync(join(destination, 'ui/index.html'), 'utf8'), spec.html);
    item.packagedAdoptedPage = true;
    const local = await import(pathToFileURL(join(destination, 'app/local.mjs')));
    const accounts = await import(pathToFileURL(join(destination, 'app/accounts.mjs')));
    const standalone = await import(pathToFileURL(join(destination, 'app/server.mjs')));
    local.initialize(local.filename);
    const password = randomBytes(20).toString('hex');
    for (const id of ['case-alice', 'case-bob']) await accounts.addAccount(local.filename, id, password, { id, roles: ['user'] });
    server = await standalone.start({ port: 0 });
    item.port = Number(new URL(server.url).port); save();
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === server.url ? route.continue() : route.abort());
    async function login(page, id) {
      await page.goto(server.url);
      await page.locator('input[name=login]').fill(id);
      await page.locator('input[name=password]').fill(password);
      const query = page.waitForResponse(r => new URL(r.url()).pathname === '/api/q/myHistory' && r.status() === 200);
      await page.getByRole('button', { name: '登录系统' }).click();
      await query;
    }
    const page = await context.newPage(); page.setDefaultTimeout(15000);
    await login(page, 'case-alice');
    const rows = page.locator('[data-aisep-entity="TapeSplice"]');
    await page.waitForTimeout(200);
    assert.equal(await rows.count(), 0);
    item.emptyIndependentDatabase = true;
    const area = mode === 'free' ? page : page.locator('form[data-aisep-command="calculate"]');
    await area.locator('[name=lenA]').fill('10');
    await area.locator('[name=lenB]').fill('8');
    if (mode === 'free') {
      await area.locator('[name=overlap]').evaluate(el => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    } else await area.locator('[name=overlap]').fill('3');
    const button = mode === 'free' ? page.getByRole('button', { name: '保存计算' }) : area.locator('button[type=submit]');
    await button.click();
    await rows.locator('[data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
    assert.equal(await rows.count(), 1);
    await area.locator('[name=lenA]').fill('1');
    await area.locator('[name=lenB]').fill('8');
    if (mode === 'free') {
      await area.locator('[name=overlap]').evaluate(el => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    } else await area.locator('[name=overlap]').fill('3');
    const refused = page.waitForResponse(r => new URL(r.url()).pathname === '/api/cmd/calculate');
    await button.click();
    assert.ok((await refused).status() >= 400);
    if (mode === 'free') await page.getByText('被拒绝：GUARD').waitFor();
    else await page.getByRole('status').filter({ hasText: /拒绝|不符合|无法/ }).first().waitFor();
    assert.equal(await area.locator('[name=lenA]').inputValue(), '1');
    assert.equal(await rows.count(), 1);
    item.successAndRejection = true;
    await page.reload();
    await rows.locator('[data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
    item.refresh = true;
    const otherContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await otherContext.route('**/*', route => new URL(route.request().url()).origin === server.url ? route.continue() : route.abort());
    const other = await otherContext.newPage(); other.setDefaultTimeout(15000);
    await login(other, 'case-bob');
    await other.waitForTimeout(200);
    assert.equal(await other.locator('[data-aisep-entity="TapeSplice"]').count(), 0);
    item.otherIdentitySeesNoAliceRecords = true;
    await page.screenshot({ path: join(evidence, `standalone-${mode}.png`), animations: 'disabled' });
    await otherContext.close(); await context.close(); await server.close(); server = undefined;
    save();
  }
  report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify(report));
} catch (error) {
  report.error = { name: error.name, message: error.message, stack: error.stack };
  report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify(report)); process.exitCode = 1;
} finally { await server?.close(); await browser?.close(); }
