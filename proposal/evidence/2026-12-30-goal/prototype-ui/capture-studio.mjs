// Run the real React Studio against a copy of the synthetic QA project, without models or .env.
import { mkdtemp, mkdir, cp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createServer as createHttpServer } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync, backup } from 'node:sqlite';
import assert from 'node:assert/strict';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const phase = process.argv[2] || 'after';
if (!['before', 'after'].includes(phase)) throw Error('invalid phase');
const project = 'p_20261229_71fab3';
const source = resolve(`tmp/goal-20261230/qa/studio/projects/${project}`);
const output = resolve('proposal/evidence/2026-12-30-goal/prototype-ui');
const dir = await mkdtemp(join(tmpdir(), 'aisep-g3-studio-'));
const dataRoot = join(dir, 'data');
const projectCopy = join(dataRoot, 'projects', project);
await mkdir(join(dataRoot, 'projects'), { recursive: true });
await cp(source, projectCopy, { recursive: true, filter: path => !/^\.env(?:\.|$)/iu.test(basename(path)) && !/^working\.sqlite(?:-wal|-shm)?$/u.test(basename(path)) });
const original = new DatabaseSync(join(source, 'kernel', 'working.sqlite'), { readOnly: true });
await backup(original, join(projectCopy, 'kernel', 'working.sqlite'));
original.close();
const contract = JSON.parse(await (await import('node:fs/promises')).readFile(join(projectCopy, 'kernel', 'db34ae85-afad-42a1-b4e8-2c8ec9ef9162', 'contract.json'), 'utf8'));
const kernel = openKernel(contract, { filename: join(projectCopy, 'kernel', 'working.sqlite') });
const seed = kernel.command('createOrder', { id: 'buyer-1', roles: ['buyer'] }, { materialName: '合成物料乙', spec: '标准规格', supplier: '合成供应商乙', qty: 12, unit: '件' });
kernel.close();
if (seed.status !== 'ok') throw Error(`seed failed: ${seed.code}`);

const studioRoot = phase === 'before'
  ? resolve('tmp/goal-20261230/qa/snapshot/code/studio-prototype')
  : resolve('code/studio-prototype');
const require = createRequire(join(studioRoot, 'package.json'));
const { chromium } = require('playwright');
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const { studioViteConfig } = await import(pathToFileURL(join(studioRoot, 'vite.config.mjs')).href);
const options = { dataRoot, demo: true, loadEnv: false, env: {}, modelClient: null, titleModelClient: null, engine: 'v2', newTrialBackend: 'kernel', studioInstanceId: 'g3-isolated' };
let vite, closeServices, browser;
const http = createHttpServer((req, res) => vite ? vite.middlewares(req, res) : res.writeHead(503).end());
const report = { phase, code: phase === 'before' ? 'archived QA code snapshot' : 'current workspace', project: 'isolated copy of synthetic QA project', seed: { status: seed.status, id: seed.id }, operations: [], errors: [] };
try {
  await once(http.listen(0, '127.0.0.1'), 'listening');
  const port = http.address().port;
  const config = studioViteConfig({ kernelOptions: options, registerClose: fn => { closeServices = fn; } });
  vite = await createServer({ ...config, configFile: false, envFile: false, root: studioRoot,
    server: { ...config.server, middlewareMode: true, hmr: false, watch: null } });
  browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  report.chrome = browser.version();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => report.errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
    await page.getByText('采购和库存', { exact: true }).first().click();
    await page.locator('iframe[data-kernel-frame]').waitFor();
    const frame = page.frameLocator('iframe[data-kernel-frame]');
    await page.getByRole('button', { name: /切换试用身份/u }).click();
    await page.getByRole('group', { name: '切换试用身份' }).getByRole('button', { name: /主管/u }).first().click();
    await frame.getByText('合成物料乙', { exact: true }).first().waitFor();
    await page.screenshot({ path: join(output, `${phase}-studio-manager-${viewport.width}.png`) });
    report.operations.push({ kind: 'manager-pending', viewport, frameWidth: await page.locator('iframe[data-kernel-frame]').evaluate(el => Math.round(el.getBoundingClientRect().width)) });
    await context.close();
  }
  if (phase === 'after') {
    const writes = [];
    async function openManager() {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.__g3Picks = [];
        window.addEventListener('message', event => {
          if (event.data?.type === 'aisep:picked' && event.data.entity) window.__g3Picks.push({ entity: event.data.entity, id: event.data.id });
        });
      });
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => report.errors.push(error.message));
      page.on('request', req => {
        if (req.method() !== 'POST' || !req.url().endsWith('/requirement-space/kernel')) return;
        try { const body = req.postDataJSON(); if (body.method === 'command') writes.push({ actor: body.actor, id: body.id }); } catch {}
      });
      await page.goto(`http://127.0.0.1:${port}/?project=${project}&lang=zh-CN`, { waitUntil: 'domcontentloaded' });
      await page.locator('iframe[data-kernel-frame]').waitFor();
      await switchRole(page, /主管/u);
      await page.frameLocator('iframe[data-kernel-frame]').getByText('合成物料乙', { exact: true }).first().waitFor();
      return { context, page, frame: page.frameLocator('iframe[data-kernel-frame]') };
    }
    async function switchRole(page, role) {
      await page.getByRole('button', { name: /切换试用身份/u }).click();
      await page.getByRole('group', { name: '切换试用身份' }).getByRole('button', { name: role }).first().click();
    }
    const first = await openManager(), second = await openManager();
    const item = f => f.locator(`[data-dsl-target="card_managerOrders"] [data-aisep-id="${seed.id}"]`);
    await first.page.getByTestId('kernel-select').click();
    await item(first.frame).getByRole('button', { name: '批准订单' }).press('Enter');
    await first.page.waitForFunction(() => window.__g3Picks.length > 0);
    const selection = await first.page.evaluate(() => window.__g3Picks.at(-1));
    assert.deepEqual(selection, { entity: 'purchaseOrder', id: seed.id });
    await first.page.screenshot({ path: join(output, 'after-studio-selection.png') });
    assert.deepEqual(writes, []);
    await item(first.frame).getByText('待审批').waitFor();
    report.operations.push({ kind: 'keyboard-pick', ...selection, noCommand: true, note: 'The copied QA question card occupies the composer, so the reference chip itself was not visible.' });

    await item(first.frame).getByRole('button', { name: '详情' }).click();
    await first.frame.locator('.dsl-detail-list').getByText('合成供应商乙', { exact: true }).waitFor();
    await first.page.screenshot({ path: join(output, 'after-studio-record-details.png') });
    await first.frame.getByRole('button', { name: '关闭详情' }).click();
    await item(first.frame).getByRole('button', { name: '驳回订单' }).click();
    const reason = first.frame.locator('[data-aisep-input="reason"]');
    await reason.fill('合成驳回原因');
    await item(second.frame).getByRole('button', { name: '批准订单' }).press('Enter');
    await item(second.frame).getByText('已批准').waitFor();
    await first.frame.locator('form[data-aisep-command="rejectOrder"] button[type="submit"]').click();
    await first.frame.getByText('此操作当前不可用，输入已保留；请关闭后重新选择记录。').waitFor();
    assert.equal(await reason.inputValue(), '合成驳回原因');
    assert.equal(await first.frame.locator('form[data-aisep-command="rejectOrder"] button[type="submit"]').isDisabled(), true);
    await first.page.screenshot({ path: join(output, 'after-studio-stale-rejection.png') });
    report.operations.push({ kind: 'stale-rejection', target: seed.id, draftRetained: true, retryDisabled: true, commands: [...writes] });
    await first.context.close();
    await second.page.screenshot({ path: join(output, 'after-studio-manager-cleared.png') });

    await switchRole(second.page, /仓库/u);
    const arrival = second.frame.locator(`[data-dsl-target="card_arrivalOrders"] [data-aisep-id="${seed.id}"]`);
    await arrival.getByText('已批准').waitFor();
    await arrival.getByRole('button', { name: '登记到货' }).click();
    await second.frame.locator('[data-aisep-input="arriveDate"]').fill('2026-12-30T10:00');
    await second.frame.locator('[data-aisep-input="arriveNote"]').fill('合成到货记录');
    await second.frame.locator('form[data-aisep-command="registerArrival"] button[type="submit"]').click();
    await arrival.getByText('已到货').waitFor();
    await second.page.screenshot({ path: join(output, 'after-studio-warehouse-readback.png') });
    report.operations.push({ kind: 'warehouse-readback', target: seed.id, observed: '已到货' });
    await switchRole(second.page, /采购/u);
    const own = second.frame.locator(`[data-dsl-target="card_myOrders"] [data-aisep-id="${seed.id}"]`);
    await own.getByText('已到货').waitFor();
    await second.page.screenshot({ path: join(output, 'after-studio-buyer-readback.png') });
    report.operations.push({ kind: 'buyer-readback', target: seed.id, observed: '已到货' });
    await second.page.reload();
    await own.getByText('已到货').waitFor();
    report.operations.push({ kind: 'refresh-readback', target: seed.id, observed: '已到货', commands: writes });
    await second.context.close();
  }
} catch (error) {
  report.failure = error.stack;
  throw error;
} finally {
  await writeFile(join(output, `${phase}-studio-observations.json`), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
  await vite?.close();
  await closeServices?.();
  if (http.listening) await new Promise(resolveClose => http.close(resolveClose));
  await rm(dir, { recursive: true, force: true });
}
