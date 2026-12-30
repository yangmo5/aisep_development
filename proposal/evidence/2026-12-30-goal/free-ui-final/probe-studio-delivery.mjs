// Real P3 archived work in a separate Studio data root; no model, external harness or deployment.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd(), evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui-final');
const source = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui/live-after');
const project = 'p_20261229_ac3730', phase = process.argv[2] || 'first';
const dataRoot = join(evidence, `delivery-copy-${phase}`);
const projectDir = join(dataRoot, 'projects', project), sourceDir = join(source, 'projects', project);
const fileHash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
mkdirSync(join(dataRoot, 'projects'), { recursive: true });
if (!existsSync(projectDir)) cpSync(sourceDir, projectDir, { recursive: true, errorOnExist: true });
const originalDb = join(sourceDir, 'kernel/working.sqlite');
const report = { phase, project, realP3WorkingVersion: true, modelCalls: 0, approval: 'automated test only',
  externalHarness: false, deployment: false, sourceDatabaseHashBefore: fileHash(originalDb), step: 'boot', actions: [] };
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild'), { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
let app, browser, page;
const save = () => writeFileSync(join(evidence, `delivery-${phase}.json`), JSON.stringify(report, null, 2));
const commandResponse = (page, method) => page.waitForResponse(response => {
  const request = response.request();
  return request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel') && request.postDataJSON()?.method === method;
}, { timeout: 9000 });
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  app = createApp({ dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel',
    modelClient: { async chat() { report.modelCalls++; throw new Error('Unexpected model call'); } }, titleModelClient: null });
  await app.listen(); report.studioPort = Number(new URL(app.baseUrl).port);
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (!['127.0.0.1', 'localhost'].includes(url.hostname)) return route.abort();
    if (url.origin === app.baseUrl && assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    return route.continue();
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON();
      if (['command', 'export'].includes(body?.method)) report.actions.push({ method: body.method, id: body.id,
        ...(body.method === 'export' && { reviewOnly: body.reviewOnly === true, confirmed: body.confirmed === true }) });
    }
  });
  const initialRead = commandResponse(page, 'query');
  await page.goto(`${app.baseUrl}/?project=${project}`);
  const initialQueryResponse = await initialRead;
  const initial = await initialQueryResponse.json();
  const initialActor = initialQueryResponse.request().postDataJSON().actor;
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const saveButton = frame.locator('#saveBtn'), rows = frame.locator('[data-aisep-entity="foldRecord"]');
  await saveButton.waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('.k-frame-host')?.getAttribute('aria-busy') === 'false');
  await frame.locator('#count').getByText(`${initial.rows.length} 条记录`, { exact: true }).waitFor();
  assert.equal(await rows.count(), initial.rows.length);
  if (initial.rows.length) {
    const last = initial.rows.at(-1);
    assert.equal(await frame.locator('#latestTriple').textContent(), String(last.triple));
    assert.equal(await frame.locator('#latestScale').textContent(), String(last.scale));
  }
  report.initialRead = { actor: initialActor, query: initialQueryResponse.request().postDataJSON().id,
    rows: initial.rows.map(({ _id, scale, triple }) => ({ _id, scale, triple })), summaryMatchesRead: true };
  report.step = 'expand';
  let popups = 0;
  page.on('popup', () => popups++);
  await page.getByRole('button', { name: '展开工作区' }).click();
  assert.ok(await page.locator('.shell.expanded').count());
  assert.equal(popups, 0);
  await page.getByRole('button', { name: '退出全屏' }).click();
  report.expand = { sameStudioPage: true, newWindow: false };
  report.step = 'trial-window';
  await page.getByRole('button', { name: '更多试用操作' }).click();
  const trialPopupPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: '在新窗口试用原型' }).click();
  const trialPopup = await trialPopupPromise;
  trialPopup.setDefaultTimeout(15000);
  const trialFrame = trialPopup.frameLocator('iframe[data-kernel-frame]');
  await trialFrame.locator('#count').getByText(`${initial.rows.length} 条记录`, { exact: true }).waitFor();
  assert.ok(new URL(trialPopup.url()).searchParams.get('trialWindow'));
  assert.ok(await trialPopup.locator('.shell.expanded').count());
  const remoteActor = await trialPopup.getByTestId('kernel-actor').inputValue();
  assert.equal(remoteActor, initialActor);
  assert.equal(await trialFrame.locator('#latestTriple').textContent(), await frame.locator('#latestTriple').textContent());
  await trialPopup.close();
  report.trialWindow = { newWindow: true, sameProject: true, sameActor: true,
    sameReadback: true, shellInitiallyExpanded: true };
  report.step = 'denied-first-click';
  const deniedPromise = commandResponse(page, 'command');
  await saveButton.click();
  const denied = await deniedPromise, deniedResult = await denied.json();
  report.denied = { httpStatus: denied.status(), response: deniedResult, input: denied.request().postDataJSON().input };
  assert.notEqual(deniedResult.status, 'ok');
  await frame.locator('#banner').getByText(/1 到 9|输入格式/u).waitFor();
  assert.equal(await frame.locator('#scale').inputValue(), '0');
  assert.equal(await rows.count(), initial.rows.length);
  report.step = 'save-and-read';
  await frame.locator('#scale').focus();
  for (let i = 0; i < 4; i++) await frame.locator('#scale').press('ArrowRight');
  assert.equal(await frame.locator('#scale').inputValue(), '4');
  const savedPromise = commandResponse(page, 'command');
  const readPromise = commandResponse(page, 'query');
  await saveButton.click();
  const saved = await savedPromise, savedResult = await saved.json();
  const actualReadResponse = await readPromise, actualRead = await actualReadResponse.json();
  assert.equal(savedResult.status, 'ok');
  assert.deepEqual(saved.request().postDataJSON().input, { scale: 4 });
  const actual = actualRead.rows.find(row => row._id === savedResult.id);
  assert.ok(actual); assert.equal(actual.scale, 4); assert.equal(actual.triple, 12);
  await rows.locator('[data-aisep-field="triple"]').getByText('12', { exact: true }).last().waitFor();
  await page.waitForFunction(() => document.querySelector('.k-frame-host')?.getAttribute('aria-busy') === 'false');
  assert.equal(await frame.locator('#latestTriple').textContent(), '12');
  assert.equal(await frame.locator('#latestScale').textContent(), '4');
  report.saved = { actor: actualReadResponse.request().postDataJSON().actor, commandStatus: savedResult.status,
    read: { query: actualReadResponse.request().postDataJSON().id, _id: actual._id, scale: actual.scale, triple: actual.triple },
    summaryMatchesRead: true };
  report.step = 'trial-window-write';
  await page.getByRole('button', { name: '更多试用操作' }).click();
  const writerPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: '在新窗口试用原型' }).click();
  const writer = await writerPromise;
  const writerFrame = writer.frameLocator('iframe[data-kernel-frame]');
  await writerFrame.locator('#latestTriple').getByText('12', { exact: true }).waitFor();
  await writer.locator('.k-frame-host[aria-busy="false"]').waitFor();
  await writerFrame.locator('#scale').focus();
  await writerFrame.locator('#scale').press('ArrowRight');
  await writerFrame.locator('#scale').press('ArrowRight');
  const [windowWrite, windowRead] = await Promise.all([commandResponse(writer, 'command'), commandResponse(writer, 'query'),
    writerFrame.locator('#saveBtn').click()]);
  const windowWriteResult = await windowWrite.json(), windowReadResult = await windowRead.json();
  assert.equal(windowWriteResult.status, 'ok');
  assert.equal(windowWrite.request().postDataJSON().actor, initialActor);
  assert.ok(windowReadResult.rows.some(row => row._id === windowWriteResult.id && row.scale === 2 && row.triple === 6));
  await writerFrame.locator('#latestTriple').getByText('6', { exact: true }).waitFor();
  await writer.close();
  report.trialWindow.writeReadback = { actor: initialActor, scale: 2, triple: 6, id: windowWriteResult.id };
  report.step = 'refresh-and-identity';
  await page.reload();
  await frame.locator('#latestTriple').getByText('6', { exact: true }).waitFor();
  report.refreshedRecordVisible = true;
  const actorSelect = page.getByTestId('kernel-actor');
  const options = await actorSelect.locator('option').evaluateAll(nodes => nodes.map(node => ({ id: node.value, text: node.textContent })));
  const other = options.find(option => option.id !== initialActor);
  assert.ok(other);
  await page.getByRole('button', { name: /切换试用身份/ }).click();
  const [otherResponse] = await Promise.all([commandResponse(page, 'query'),
    page.getByRole('group', { name: '切换试用身份' }).getByRole('button').nth(options.findIndex(option => option.id === other.id)).click()]);
  const otherResult = await otherResponse.json();
  await frame.locator('#count').getByText(`${otherResult.rows.length} 条记录`, { exact: true }).waitFor();
  assert.equal(otherResponse.request().postDataJSON().actor, other.id);
  assert.ok(!otherResult.rows.some(row => row._id === actual._id));
  assert.ok(!otherResult.rows.some(row => row._id === windowWriteResult.id));
  assert.equal(await rows.count(), otherResult.rows.length);
  report.otherIdentity = { actor: other.id, query: otherResponse.request().postDataJSON().id,
    rowCount: otherResult.rows.length, cannotSeeSavedId: true };
  await page.getByRole('button', { name: '更多试用操作' }).click();
  const secondWindowPromise = page.waitForEvent('popup');
  await page.getByRole('button', { name: '在新窗口试用原型' }).click();
  const secondWindow = await secondWindowPromise;
  await secondWindow.frameLocator('iframe[data-kernel-frame]').locator('#count')
    .getByText(`${otherResult.rows.length} 条记录`, { exact: true }).waitFor();
  assert.equal(await secondWindow.getByTestId('kernel-actor').inputValue(), other.id);
  assert.equal(await secondWindow.frameLocator('iframe[data-kernel-frame]').locator('[data-aisep-entity="foldRecord"]').count(), otherResult.rows.length);
  await secondWindow.close();
  report.otherIdentity.newWindowPreservedIdentityAndRows = true;
  await page.getByRole('button', { name: /切换试用身份/ }).click();
  await page.getByRole('group', { name: '切换试用身份' }).getByRole('button').nth(options.findIndex(option => option.id === initialActor)).click();
  await frame.locator('#latestTriple').getByText('6', { exact: true }).waitFor();
  report.step = 'delivery-review';
  const reviewPromise = commandResponse(page, 'export');
  await page.getByRole('button', { name: '生成应用', exact: true }).click();
  const reviewResponse = await reviewPromise, reviewData = await reviewResponse.json();
  assert.equal(reviewResponse.status(), 200);
  assert.equal(reviewResponse.request().postDataJSON().reviewOnly, true);
  report.deliveryReview = { status: reviewResponse.status(), version: reviewData.deliveryReview?.version,
    provisionalCount: reviewData.deliveryReview?.items?.length, sourceChecksDisabled: false };
  const dialog = page.getByTestId('kernel-export-review');
  await dialog.waitFor();
  await page.screenshot({ path: join(evidence, `delivery-${phase}-review.png`) });
  const consent = dialog.getByTestId('kernel-export-defaults-approval');
  if (await consent.count()) {
    assert.equal(await consent.isChecked(), false);
    await consent.check();
  }
  report.step = 'simulated-confirmation';
  const exportPromise = page.waitForResponse(response => {
    const request = response.request();
    if (request.method() !== 'POST' || !request.url().endsWith('/requirement-space/kernel')) return false;
    const body = request.postDataJSON(); return body?.method === 'export' && body.reviewOnly !== true;
  }, { timeout: 180000 });
  await dialog.getByTestId('kernel-export-confirm').click();
  const exported = await exportPromise, delivery = await exported.json();
  report.deliveryResponse = { status: exported.status(), result: delivery, request: {
    confirmed: exported.request().postDataJSON().confirmed, runAcceptance: exported.request().postDataJSON().runAcceptance,
    defaultsApproval: exported.request().postDataJSON().defaultsApproval } };
  save();
  assert.equal(exported.status(), 200, JSON.stringify(delivery));
  const release = delivery.directory;
  assert.ok(release?.startsWith(projectDir));
  assert.equal(existsSync(join(release, 'data/app.sqlite')), false);
  report.emptyFormalDatabaseBeforeAccount = true;
  report.step = 'formal-accounts';
  await dialog.getByRole('heading', { name: /应用已生成/ }).waitFor();
  await dialog.getByText('首次使用 · 创建本地账号').click();
  const password = randomBytes(18).toString('hex');
  for (const id of ['local-a', 'local-b']) {
    await dialog.getByLabel('账号名', { exact: true }).fill(id);
    await dialog.getByLabel('密码（至少 4 位）').fill(password);
    await dialog.getByRole('button', { name: '创建账号', exact: true }).click();
    await dialog.getByText(`账号 ${id} 已创建。`, { exact: true }).waitFor();
  }
  report.step = 'formal-independent-app';
  const popupPromise = page.waitForEvent('popup');
  await dialog.getByTestId('kernel-export-start-app').click();
  const popup = await popupPromise; popup.setDefaultTimeout(15000);
  await popup.getByLabel('账号', { exact: true }).fill('local-a');
  await popup.getByLabel('密码', { exact: true }).fill(password);
  await popup.getByRole('button', { name: '登录系统' }).click();
  await popup.getByRole('heading', { name: '折叠标记计算工具' }).waitFor();
  report.formalPort = Number(new URL(popup.url()).port);
  const formalRows = popup.locator('[data-aisep-entity="foldRecord"]');
  await popup.locator('#count').getByText('0 条记录', { exact: true }).waitFor();
  assert.equal(await formalRows.count(), 0);
  const deniedApp = popup.waitForResponse(response => new URL(response.url()).pathname === '/api/cmd/saveFold');
  await popup.locator('#saveBtn').click();
  const deniedAppResponse = await deniedApp;
  assert.ok(deniedAppResponse.status() >= 400);
  await popup.locator('#banner').getByText(/1 到 9|输入格式/u).waitFor();
  assert.equal(await formalRows.count(), 0);
  await popup.locator('#scale').focus();
  for (let i = 0; i < 3; i++) await popup.locator('#scale').press('ArrowRight');
  const appCommand = popup.waitForResponse(response => new URL(response.url()).pathname === '/api/cmd/saveFold');
  const appRead = popup.waitForResponse(response => new URL(response.url()).pathname === '/api/q/myFoldHistory');
  await popup.locator('#saveBtn').click();
  assert.equal((await appCommand).status(), 200);
  const appReadResponse = await appRead, appRows = (await appReadResponse.json()).rows;
  assert.equal(appRows.length, 1); assert.equal(appRows[0].scale, 3); assert.equal(appRows[0].triple, 9);
  await popup.locator('#latestTriple').getByText('9', { exact: true }).waitFor();
  await popup.reload();
  await popup.locator('#latestTriple').getByText('9', { exact: true }).waitFor();
  report.formalApplication = { newWindow: true, emptyFirst: true, deniedHttp: deniedAppResponse.status(),
    savedRead: { scale: appRows[0].scale, triple: appRows[0].triple }, refreshVisible: true };
  const otherContext = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await otherContext.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  const otherPage = await otherContext.newPage(); otherPage.setDefaultTimeout(15000);
  await otherPage.goto(popup.url());
  await otherPage.getByLabel('账号', { exact: true }).fill('local-b');
  await otherPage.getByLabel('密码', { exact: true }).fill(password);
  await otherPage.getByRole('button', { name: '登录系统' }).click();
  await otherPage.locator('#count').getByText('0 条记录', { exact: true }).waitFor();
  assert.equal(await otherPage.locator('[data-aisep-entity="foldRecord"]').count(), 0);
  report.formalApplication.otherIdentitySeesNoARecords = true;
  await popup.screenshot({ path: join(evidence, `delivery-${phase}-formal.png`) });
  await otherContext.close();
  report.step = 'done';
  assert.equal(report.modelCalls, 0);
} catch (error) {
  report.error = { name: error.name, message: error.message, stack: error.stack };
  await page?.screenshot({ path: join(evidence, `delivery-${phase}-failure.png`) }).catch(() => {});
  process.exitCode = 1;
} finally {
  report.sourceDatabaseHashAfter = fileHash(originalDb);
  report.finishedAt = new Date().toISOString(); save();
  await browser?.close(); await app?.close();
}
console.log(JSON.stringify({ phase, step: report.step, error: report.error?.message, modelCalls: report.modelCalls,
  studioPort: report.studioPort, formalPort: report.formalPort }));
