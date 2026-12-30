// Independent, synthetic message-board replay of the old and new fallback layouts.
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { createKernelHttp } from '../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const phase = process.argv[2] || 'after';
if (!['before', 'after'].includes(phase)) throw Error('invalid phase');
const root = phase === 'before' ? resolve('tmp/goal-20261230/qa/snapshot/code/kernel') : resolve('code/kernel');
const { deriveFallbackPresentation } = await import(pathToFileURL(join(root, 'dsl/presentation.mjs')).href);
const { renderPresentationHtml } = await import(pathToFileURL(join(root, 'render/index.mjs')).href);
const contract = JSON.parse(await readFile('code/kernel/test/fixtures/board/L0.json', 'utf8'));
const labels = { entities: { message: '留言板' }, commands: { post: '发表留言' }, queries: { feed: '全部留言' }, fields: { 'message.body': '留言内容' } };
const presentation = deriveFallbackPresentation(contract, labels);
const dir = await mkdtemp(join(tmpdir(), 'aisep-g3-board-'));
const filename = join(dir, 'data.sqlite'), uiFile = join(dir, 'index.html');
const actors = { one: { id: 'guest-1', roles: ['guest'] }, two: { id: 'guest-2', roles: ['guest'] } };
const kernel = openKernel(contract, { filename });
for (const body of ['第一次留言：欢迎来交流。', '第二次留言：记得带资料。']) {
  assert.equal(kernel.command('post', actors.one, { body }).status, 'ok');
}
kernel.close();
await writeFile(uiFile, renderPresentationHtml({ contract, presentation, labels }));
const app = createKernelHttp({ contract, filename, uiFile, actors });
const { chromium } = createRequire(resolve('code/package.json'))('playwright');
const output = resolve('proposal/evidence/2026-12-30-goal/prototype-ui');
const report = { phase, layout: 'deriveFallbackPresentation', source: 'synthetic board L0 fixture', errors: [], operations: [] };
let browser;
try {
  await app.listen();
  browser = await chromium.launch({ headless: true, executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  report.chrome = browser.version();
  const context = await browser.newContext({ viewport: { width: 700, height: 800 } });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => report.errors.push(error.message));
  await context.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actors.one).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
  await page.goto(app.url());
  const frame = page.frameLocator('iframe');
  await frame.getByText('第一次留言：欢迎来交流。', { exact: true }).waitFor();
  await page.screenshot({ path: join(output, `${phase}-board-700.png`) });
  if (phase === 'after') {
    await frame.getByLabel('留言内容').fill('第三次留言：这是隔离试用。');
    const command = page.waitForResponse(r => r.url().endsWith('/api/cmd/post'));
    await frame.getByRole('button', { name: '发表留言', exact: true }).press('Enter');
    assert.equal((await command).status(), 200);
    await frame.getByText('第三次留言：这是隔离试用。', { exact: true }).waitFor();
    const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const viewer = await other.newPage();
    await other.addCookies([{ name: 'aisep_session', value: app.sessionCookie(actors.two).split('=')[1], url: app.url(), httpOnly: true, sameSite: 'Strict' }]);
    await viewer.goto(app.url());
    await viewer.frameLocator('iframe').getByText('第三次留言：这是隔离试用。', { exact: true }).waitFor();
    await viewer.screenshot({ path: join(output, 'after-board-second-person-1440.png') });
    report.operations.push({ kind: 'post-and-readback', actor: 'guest-1', reader: 'guest-2', records: 3 });
    await other.close();
  }
  await context.close();
} catch (error) { report.failure = error.stack; throw error; }
finally {
  await writeFile(join(output, `${phase}-board-observations.json`), JSON.stringify(report, null, 2) + '\n');
  await browser?.close();
  await app.close();
  await rm(dir, { recursive: true, force: true });
}
