import { broadenRemoval, exampleExpectations } from './expectation-simulation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../server/index.mjs';
import { aimAt } from '../ladder/browser.mjs';
import { tempFile } from './database.mjs';
import { trialPeople } from '../../studio-prototype/src/trial-people.mjs';

// A small independent view for exercising the sandbox bridge, including capture before a row action.
const sample = `<html><head><title>团队留言墙</title></head><body><section data-aisep-command="post"><input name="body" data-aisep-input="body" autocomplete="off"><button id="save">发布</button></section>
<section data-aisep-command="filter"><input name="body" id="filter"></section>
<div data-aisep-command="post"><input data-aisep-input="pin" id="secure" autocomplete="off"><input data-aisep-input="notes" id="notes" autocomplete="off" data-aisep-private></div>
<input id="ordinary-unbound" autocomplete="off"><input type="password" id="password"><input type="text" autocomplete="one-time-code" id="otp"><ul></ul><script>
const field=document.querySelector('input');
async function render(){
 const {rows}=await aisep.query('feed');
 const list=document.querySelector('ul');list.replaceChildren();
 for (const r of rows){const li=document.createElement('li'); li.dataset.aisepId=r._id;li.dataset.aisepEntity='message';
 const button=document.createElement('button');button.textContent=r.body;
 button.onclick=()=>aisep.command('post',{body:'不应执行'});li.append(button);list.append(li);}
}
document.querySelector('#save').onclick=async()=>{await aisep.command('post',{body:field.value});field.value='';};
aisep.onChange(render);render();</script></body></html>`;

const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const studioDir = new URL('../../studio-prototype/', import.meta.url);
let studioAssetsPromise;
async function getStudioAssets() {
  if (!studioAssetsPromise) {
    studioAssetsPromise = (async () => {
      const { build } = createRequire(new URL('package.json', studioDir))('esbuild');
      const { outputFiles } = await build({
        absWorkingDir: fileURLToPath(studioDir),
        entryPoints: ['src/main.jsx'],
        bundle: true,
        platform: 'browser',
        write: false,
        outdir: 'assets',
        loader: { '.woff2': 'dataurl' },
      });
      const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), {
        contentType: file.path.endsWith('.css') ? 'text/css' : 'application/javascript',
        body: Buffer.from(file.contents),
      }]));
      assets.set('/', {
        contentType: 'text/html; charset=utf-8',
        body: readFileSync(new URL('index.html', studioDir), 'utf8')
          .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
          .replace('/src/main.jsx', '/assets/main.js'),
      });
      return assets;
    })();
  }
  return studioAssetsPromise;
}

async function openStudioPage(browser, baseUrl, viewport = { width: 1280, height: 800 }) {
  const assets = await getStudioAssets();
  const context = await browser.newContext({ viewport, locale: 'zh-CN', serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    return route.continue();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return { context, page };
}

// A restored draft arrives through a cross-frame message after the field is mounted.
async function restored(field, expected) {
  const deadline = performance.now() + 5000;
  while (performance.now() < deadline) {
    if (await field.inputValue() === expected) return;
    await field.evaluate(el => new Promise(resolve => el.ownerDocument.defaultView.requestAnimationFrame(() => resolve())));
  }
  assert.equal(await field.inputValue(), expected);
}

async function workbenchOf(baseUrl, projectId) {
  const res = await fetch(`${baseUrl}/api/projects/${projectId}/requirement-space/workbench`);
  return (await res.json()).kernel;
}

async function currentProjectId(baseUrl) {
  const res = await fetch(`${baseUrl}/api/projects`);
  const { projects } = await res.json();
  return projects[0]?.id;
}

async function pickActor(page, baseUrl, projectId, actorId, zh = true) {
  const kernel = await workbenchOf(baseUrl, projectId);
  const person = trialPeople(kernel, zh).find(item => item.id === actorId);
  assert.ok(person, `missing actor ${actorId}`);
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText: person.name }).first().click();
  await page.waitForFunction(expected => document.querySelector('[data-testid="kernel-actor"]')?.value === expected, actorId);
  await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' }).catch(() => {});
}

async function setLanguage(page, lang) {
  await page.getByTestId('open-settings').click();
  const modal = page.getByTestId('settings-modal');
  await modal.waitFor();
  await modal.locator('[data-section="appearance"]').click();
  await modal.locator(`button[lang="${lang}"]`).click();
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });
  await page.locator(`html[lang="${lang}"]`).waitFor();
}

async function setDeveloperMode(page, developer) {
  await page.getByTestId('open-settings').click();
  const modal = page.getByTestId('settings-modal');
  await modal.waitFor();
  await modal.locator('[data-section="profile"]').click();
  await modal.locator(`[data-role-choice="${developer ? 'developer' : 'user'}"]`).click();
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });
}

const composer = page => page.getByRole('textbox', { name: /^(对话|Chat)$/u });
const sendButton = page => page.getByRole('button', { name: /^(发送|Send)$/u });
const intakeRegion = page => page.getByRole('region', { name: /^(确认需求|Clarification)$/u });
const exportButton = page => page.getByRole('button', { name: /^(生成应用|Generate app|已生成|重新生成|Generate again)/u });

test('desktop Studio uses the real shell, trial bridge, keyboard selection, switching, reload and reset without model calls', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const dataRoot = dirname(tempFile(t));
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  const mismatch = exampleExpectations(contract);
  mismatch.scenarios[0].sources = ['s3'];
  mismatch.scenarios[0].steps[1].expect.rows[0].body = '分歧样本';
  const responses = [
    JSON.stringify({ decisions: [{ text: '谁能发？', options: ['任何人都能发，所有人立即可见。', '仅成员'], reason: '公开交流' }] }),
    JSON.stringify(contract),
    JSON.stringify(mismatch),
    JSON.stringify(contract),
    sample,
  ];
  let count = 0;
  const independent = Promise.withResolvers();
  const app = createApp({
    dataRoot, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false, env: { AISEP_TITLE_MODE: 'local' },
    modelClient: {
      chat: async () => {
        if (count === 2) await independent.promise;
        return { content: responses[count++], usage: { total_tokens: 10 } };
      },
    },
  });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1280, height: 800 });
  t.after(() => context.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(app.baseUrl + '/');
    await composer(page).waitFor();
    assert.equal((await page.locator('.sidebar .wordmark').innerText()).trim(), 'AISEP');
    await composer(page).fill('我想做一个轻量的留言板软件。');
    await sendButton(page).click();
    const card = intakeRegion(page);
    await card.waitFor();
    assert.equal(await exportButton(page).count(), 0);
    await card.locator('button.answer').first().click();
    await card.getByRole('button', { name: '提交回答', exact: true }).press('Enter');
    try {
      const live = page.locator('.k-running');
      await live.getByText('正在根据原话设计独立检查').waitFor();
    } finally { independent.resolve(); }
    const iframe = page.frameLocator('iframe[data-kernel-frame]');
    const editor = iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]');
    await editor.waitFor();
    await editor.fill('未提交草稿');
    await page.getByTestId('understanding-pill-current').waitFor();
    await page.getByTestId('kernel-frame-loading').waitFor({ state: 'detached' }).catch(() => {});
    assert.match(await page.locator('.k-turns').innerText(), /有些规则的实测结果和预期不同/);
    const projectId = await currentProjectId(app.baseUrl);
    assert.ok(projectId);
    assert.equal(app.store.readProject(projectId).titleSource, 'prototype');
    assert.equal(app.store.readProject(projectId).title, '团队留言墙');
    await page.locator('.sidebar').getByText('团队留言墙', { exact: true }).first().waitFor();
    assert.match(await page.locator('.k-turns').innerText(), /我想做一个轻量的留言板软件/);

    await iframe.locator('#filter').fill('保留另一组同名字段');
    await iframe.locator('#password').fill('sample-private');
    await iframe.locator('#otp').fill('sample-otp');
    for (const id of ['secure', 'notes', 'ordinary-unbound']) await iframe.locator('#' + id).fill('do-not-save');
    await pickActor(page, app.baseUrl, projectId, 'guest-2');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    assert.equal(await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').inputValue(), '');
    await pickActor(page, app.baseUrl, projectId, 'guest-1');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await restored(editor, '未提交草稿');
    await page.reload();
    const reloadedIframe = page.frameLocator('iframe[data-kernel-frame]');
    await restored(reloadedIframe.locator('#filter'), '保留另一组同名字段');
    assert.equal(await reloadedIframe.locator('#password').inputValue(), '');
    assert.equal(await reloadedIframe.locator('#otp').inputValue(), '');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(sessionStorage)), /sample-private|sample-otp|do-not-save/);
    await reloadedIframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await restored(editor, '未提交草稿');
    await reloadedIframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').fill('试填一笔');
    await reloadedIframe.locator('#save').click();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(count, 5);

    await page.getByTestId('kernel-select').click();
    await iframe.getByText('试填一笔').press('Enter');
    await page.getByTestId('record-reference').getByText(/试填一笔/).waitFor();
    await pickActor(page, app.baseUrl, projectId, 'guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(), '');
    await pickActor(page, app.baseUrl, projectId, 'guest-1');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await editor.inputValue(), '');
    assert.equal(await iframe.locator('#filter').inputValue(), '保留另一组同名字段');
    await pickActor(page, app.baseUrl, projectId, 'guest-2');
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await page.getByTestId('record-reference').count(), 0);

    await page.reload();
    await iframe.getByText('试填一笔').waitFor();
    assert.equal(await iframe.locator('li').count(), 1);
    await setDeveloperMode(page, true);
    const review = exportButton(page);
    assert.ok(await review.isEnabled(), 'an adopted working version can be reviewed');
    const dialog = page.getByTestId('kernel-export-review');
    const path = app.store.projectDir(projectId) + '/exports';
    await review.click();
    const scopeDetails = dialog.locator('.ke-business').first();
    await scopeDetails.locator('> summary').click();
    const business = dialog.getByRole('region', { name: '项目理解 · V1' });
    const engineering = dialog.locator('.kernel-export-engineering');
    await business.getByRole('heading', { name: '项目理解 · V1' }).waitFor();
    assert.equal(await engineering.evaluate(details => details.open), false);
    assert.equal(await engineering.locator('code').isVisible(), false);
    assert.match(await dialog.innerText(), /V1/);
    assert.match(await dialog.innerText(), /部分规则尚未对齐/);
    const disagreement = business.locator('[data-kernel-disagreements]');
    await disagreement.waitFor();
    await disagreement.locator('summary').click();
    assert.match(await disagreement.innerText(), /分歧样本/);
    assert.match(await disagreement.innerText(), /第 2 步/);
    const exportWarning = dialog.locator('#kernel-export-warning');
    assert.equal(await dialog.getAttribute('aria-describedby'), 'kernel-export-warning');
    assert.ok(await exportWarning.isVisible());
    assert.ok(await exportWarning.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineStart) >= 12));
    await engineering.locator('summary').press('Enter');
    await engineering.locator('code').waitFor();
    assert.match(await dialog.innerText(), /[a-f0-9]{64}/);
    assert.ok(!existsSync(path));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await review.evaluate(el => el.ownerDocument.activeElement === el));
    assert.ok(!existsSync(path));
    assert.equal(count, 5);
    await iframe.getByText('试填一笔').waitFor();

    await review.press('Enter');
    await page.getByTestId('kernel-export-confirm').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-testid="kernel-export-confirm"]')?.disabled);
    await page.getByTestId('kernel-export-confirm').click();
    await dialog.getByText(/当前版本仍有未对齐的独立检查分歧/).waitFor();
    assert.ok(await exportWarning.isVisible());
    assert.ok(!existsSync(path) || readdirSync(path).length === 0);
    await dialog.getByRole('button', { name: '返回原型' }).click();
    await iframe.getByText('试填一笔').waitFor();

    await page.getByRole('button', { name: '更多试用操作', exact: true }).click();
    await page.getByRole('button', { name: '重置试用数据', exact: true }).click();
    await page.getByTestId('kernel-confirm-reset').press('Enter');
    await iframe.locator('[data-aisep-command=post] input[data-aisep-input=body]').waitFor();
    await iframe.getByText('试填一笔').waitFor({ state: 'hidden' });
    await pickActor(page, app.baseUrl, projectId, 'guest-1');
    await editor.waitFor();
    assert.equal(await iframe.locator('#filter').inputValue(), '');
    assert.equal(count, 5);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-700));
    throw e;
  }
});

test('desktop follows chat locations, questions and appearance edits without a business version or extra writes', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  const visual = sample.replace('<body>', '<body><h1>调整后的标题</h1>');
  const queue = [
    JSON.stringify(contract),
    JSON.stringify(exampleExpectations({ ...contract, sources: [{ id: 's1' }] })),
    sample,
    JSON.stringify({ feedback: 'answer', reply: '按现行规则可以直接发布。' }),
    JSON.stringify({ feedback: 'appearance' }),
    visual,
  ];
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false, env: { AISEP_TITLE_MODE: 'local' },
    modelClient: { async chat() { assert.ok(queue.length); return { content: queue.shift(), usage: { total_tokens: 10 } }; } },
  });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1440, height: 900 });
  t.after(() => context.close());
  const errors = [], commands = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().endsWith('/kernel') && r.method() === 'POST' && r.postDataJSON().method === 'command') commands.push(r.postDataJSON().id); });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const editor = frame.locator('[data-aisep-command=post] input[data-aisep-input=body]');
  const send = async text => { await composer(page).fill(text); await composer(page).press('Enter'); };
  async function saveAndRead(body) {
    await editor.fill(body);
    const save = await aimAt(frame.locator('#save'));
    const payload = response => {
      const req = response.request();
      return req.method() === 'POST' && req.url().endsWith('/kernel') ? req.postDataJSON() : {};
    };
    const [posted] = await Promise.all([
      page.waitForResponse(r => {
        const { method, input } = payload(r);
        return method === 'command' && input?.body === body;
      }),
      page.waitForResponse(async r => {
        const { method, id } = payload(r);
        if (method !== 'query' || id !== 'feed') return false;
        const value = await r.json();
        return value.status === 'ok' && value.rows.some(row => row.body === body);
      }),
      save.click(),
      frame.locator('li').getByText(body, { exact: true }).waitFor(),
    ]);
    assert.equal((await posted.json()).status, 'ok');
    assert.equal(await page.evaluate(value => JSON.stringify(sessionStorage).includes(value), body), false);
  }
  const draft = async text => {
    await editor.fill(text);
    await page.waitForFunction(value => JSON.stringify(sessionStorage).includes(value), text);
  };
  try {
    await page.goto(app.baseUrl + '/');
    await send(contract.sources[0].text);
    await editor.waitFor();
    await editor.fill('草稿');

    // Locate commands.post from Developer Mode's understanding pill -> raw rules without writing or losing draft.
    await setDeveloperMode(page, true);
    await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click();
    await page.locator('.kup-raw-details summary').click();
    const roleTable = page.locator('.kup-raw-details .kernel-roles > details > summary');
    if (await roleTable.count()) await roleTable.click();
    await page.locator('[data-kernel-locate="commands.post"]').first().press('Enter');
    await page.locator('.kernel-notice').filter({ hasText: '已标出' }).waitFor();
    assert.equal(await editor.inputValue(), '草稿');
    assert.deepEqual(commands, []);
    const highlighted = () => editor.evaluate(el => el.closest('[data-aisep-command]').getAnimations().length);
    assert.equal(await highlighted(), 1);
    await page.getByTestId('kernel-select').click();
    await editor.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.equal(await highlighted(), 0);
    await page.getByTestId('kernel-select').click();

    await saveAndRead('已登记');
    assert.deepEqual(commands, ['post']);
    await draft('暂存');
    await send('现在是谁能发布？');
    await page.getByText('按现行规则可以直接发布。', { exact: true }).first().waitFor();
    assert.equal(await editor.inputValue(), '暂存');
    assert.equal(await page.getByTestId('kernel-adopt').count(), 0);

    await send('把标题放大');
    await frame.locator('h1').waitFor();
    await page.locator('.kernel-impact').filter({ hasText: '界面预览' }).waitFor();
    assert.equal(await page.locator('.kernel-impact [data-impact]').count(), 0);
    assert.equal(await editor.inputValue(), '');
    await draft('放弃的预览输入');
    await page.getByTestId('kernel-discard').click();
    await page.getByTestId('kernel-adopt').waitFor({ state: 'detached' });
    await restored(editor, '暂存');
    assert.equal(await frame.locator('h1').count(), 0);

    await page.getByRole('button', { name: '更多试用操作', exact: true }).click();
    await page.getByRole('button', { name: '重新预览', exact: true }).click();
    await frame.locator('h1').waitFor();
    assert.equal(await editor.inputValue(), '');
    await saveAndRead('只写入预览的记录');
    await draft('只留在预览的输入');
    await page.getByTestId('kernel-adopt').click();
    await page.getByText('界面已更新，业务仍为 V1。', { exact: true }).first().waitFor();
    await page.reload();
    await frame.locator('h1').waitFor();
    await restored(editor, '暂存');
    await frame.getByText('已登记', { exact: true }).waitFor();
    assert.deepEqual(await frame.locator('li').allTextContents(), ['已登记']);
    const pid = await currentProjectId(app.baseUrl);
    const wb = await workbenchOf(app.baseUrl, pid);
    assert.equal(wb.current.number, 1);
    assert.equal(wb.history.length, 0);
    assert.equal(queue.length, 0);
    assert.deepEqual(commands, ['post', 'post']);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-550));
    throw e;
  }
});

test('desktop shows permission-only preview effects for the selected person in both languages', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const before = JSON.parse(readFileSync(new URL('fixtures/board/L1.json', import.meta.url)));
  const after = broadenRemoval(before), replies = [before, sample, after];
  function expectationsForL1(data) {
    const base = exampleExpectations(data);
    const srcId = data.sources.at(-1).id;
    const remove = data.commands.find(c => c.id === 'remove');
    const feed = data.queries.find(q => q.id === 'feed');
    const a1 = { id: 'a', roles: ['student'] }, a2 = { id: 'b', roles: ['student'] };
    const t1 = { id: 't', roles: ['teacher'] }, x = { id: 'x', roles: ['outside'] };
    if (data.sources.at(-1).text.includes('也可以删别人的留言')) {
      base.scenarios.push(
        { id: 'broadenedOwnership', sources: [srcId], steps: [
          { actor: a1, command: 'post', input: { body: '大家好' }, expect: { status: 'ok', id: 1 } },
          { actor: a2, command: 'post', input: { body: '另一条' }, expect: { status: 'ok', id: 2 } },
          { actor: a2, command: 'remove', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
          { actor: a2, query: 'feed', expect: { status: 'ok', rows: [{ _id: 2, body: '另一条' }] } },
          { actor: x, query: 'feed', expect: { status: 'denied', code: 'ROLE', ruleId: 'feed' } },
          { actor: x, query: 'feed', id: 1, expect: { status: 'denied', code: 'ROLE', ruleId: 'feed' } },
          { actor: x, command: 'post', input: { body: '测试' }, expect: { status: 'denied', code: 'ROLE', ruleId: 'post' } },
          { actor: a1, command: 'remove', input: { id: 1 }, expect: { status: 'denied', code: 'TARGET', ruleId: 'remove' } },
          { actor: a1, query: 'feed', expect: { status: 'ok', rows: [{ _id: 2, body: '另一条' }] } },
          { actor: a2, query: 'feed', id: 1, expect: { status: 'ok', rows: [] } },
        ] },
        { id: 'teacherRemovesOther', sources: [srcId], steps: [
          { actor: a1, command: 'post', input: { body: '大家好' }, expect: { status: 'ok', id: 1 } },
          { actor: t1, command: 'remove', input: { id: 1 }, expect: { status: 'ok', id: 1 } },
          { actor: a1, query: 'feed', expect: { status: 'ok', rows: [] } },
        ] },
      );
    } else if (remove?.input?.some(f => f.id === 'reason')) {
      base.scenarios.push({ id: 'removeWithReason', sources: [srcId], steps: [
        { actor: a1, command: 'post', input: { body: '大家好' }, expect: { status: 'ok', id: 1 } },
        { actor: a2, command: 'post', input: { body: '另一条' }, expect: { status: 'ok', id: 2 } },
        { actor: a2, command: 'remove', input: { id: 1, reason: '录错了' }, expect: { status: 'denied', code: 'GUARD', ruleId: 'remove' } },
        { actor: a2, query: 'feed', expect: { status: 'ok', rows: [{ _id: 1, body: '大家好' }, { _id: 2, body: '另一条' }] } },
        { actor: x, query: 'feed', expect: { status: 'denied', code: 'ROLE', ruleId: 'feed' } },
        { actor: x, query: 'feed', id: 1, expect: { status: 'denied', code: 'ROLE', ruleId: 'feed' } },
        { actor: x, command: 'post', input: { body: '测试' }, expect: { status: 'denied', code: 'ROLE', ruleId: 'post' } },
        { actor: a1, command: 'remove', input: { id: 1, reason: '录错了' }, expect: { status: 'ok', id: 1 } },
        { actor: a1, query: 'feed', expect: { status: 'ok', rows: [{ _id: 2, body: '另一条' }] } },
        { actor: a2, query: 'feed', id: 1, expect: { status: 'ok', rows: [] } },
      ] });
    } else if (feed?.input?.some(f => f.id === 'mine')) {
      base.scenarios.push({ id: 'filterMine', sources: [srcId], steps: [
        { actor: a1, command: 'post', input: { body: '一' }, expect: { status: 'ok', id: 1 } },
        { actor: a2, command: 'post', input: { body: '二' }, expect: { status: 'ok', id: 2 } },
        { actor: a1, query: 'feed', input: { mine: true }, expect: { status: 'ok', rows: [{ _id: 1, body: '一' }] } },
      ] });
    }
    return base;
  }
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false, env: { AISEP_TITLE_MODE: 'local' },
    modelClient: {
      async chat(turns) {
        const data = JSON.parse(turns.at(-1).content);
        const next = data.sources ? expectationsForL1(data) : replies.shift();
        assert.ok(next);
        return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 10 } };
      },
    },
  });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1280, height: 800 });
  t.after(() => context.close());
  const errors = [], writes = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().endsWith('/kernel') && r.method() === 'POST' && r.postDataJSON().method === 'command') writes.push(r.postDataJSON().id); });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const banner = page.locator('.kernel-impact'), primary = banner.locator('[data-impact=current]');
  const discardToWorkingVersion = async () => {
    await banner.getByTestId('kernel-discard').click();
    await banner.waitFor({ state: 'detached' });
    await frame.getByText('第二条', { exact: true }).waitFor();
    await frame.getByText('第一条', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'student-2');
  };
  try {
    await page.goto(app.baseUrl + '/');
    await composer(page).fill(before.sources.at(-1).text);
    await sendButton(page).click();
    for (const text of ['第一条', '第二条']) {
      await frame.locator('[data-aisep-command=post] input[data-aisep-input=body]').fill(text);
      await frame.locator('#save').click();
      await frame.getByText(text, { exact: true }).waitFor();
    }
    const projectId = await currentProjectId(app.baseUrl);
    await pickActor(page, app.baseUrl, projectId, 'student-2', true);
    await frame.getByText('第二条').waitFor();
    await composer(page).fill(after.sources.at(-1).text);
    await composer(page).press('Enter');
    await banner.waitFor();
    assert.match(await primary.innerText(), /学生乙.*删除.*2 条/s);
    assert.doesNotMatch(await banner.innerText(), /老师|不变|student|#1|第二条/);
    await banner.locator('summary').click();
    assert.match(await banner.innerText(), /老师甲.*删除.*2 条/s);
    await pickActor(page, app.baseUrl, projectId, 'teacher-2', true);
    assert.match(await primary.innerText(), /老师乙.*删除.*2 条/s);
    await pickActor(page, app.baseUrl, projectId, 'student-1', true);
    assert.equal(await primary.count(), 0);
    await pickActor(page, app.baseUrl, projectId, 'student-2', true);
    await setLanguage(page, 'en');
    assert.match(await primary.innerText(), /student 2.*remove.*2 (more|additional)/is);
    assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'student-2');
    assert.equal(await banner.evaluate(el => el.scrollWidth <= el.clientWidth), true);
    await discardToWorkingVersion();
    assert.equal(await banner.count(), 0);
    assert.deepEqual(writes, ['post', 'post']);
    assert.equal(replies.length, 0);
    assert.deepEqual(errors, []);

    const changed = structuredClone(before), note = '删除自己的留言前必须填写原因。';
    changed.sources.push({ id: 'reason', text: note });
    changed.commands[1].sources.push('reason');
    changed.commands[1].input.push({ id: 'reason', type: 'text', required: true });
    changed.scenarios[0].sources.push('reason');
    for (const step of changed.scenarios[0].steps) if (step.command === 'remove') step.input.reason = '录错了';
    replies.push(changed, sample);
    await pickActor(page, app.baseUrl, projectId, 'student-1', false);
    await composer(page).fill(note);
    await composer(page).press('Enter');
    await banner.waitFor();
    assert.match(await primary.innerText(), /remove.*2 .*require.*input/is);
    await setLanguage(page, 'zh-CN');
    assert.match(await primary.innerText(), /删除.*2 条.*补填/s);
    assert.doesNotMatch(await primary.innerText(), /增加|减少|第一条|第二条/);
    await pickActor(page, app.baseUrl, projectId, 'student-2', true);
    assert.equal(await primary.count(), 0);
    await discardToWorkingVersion();
    assert.deepEqual(writes, ['post', 'post']);
    assert.equal(replies.length, 0);
    assert.deepEqual(errors, []);

    const filter = structuredClone(before), request = '增加一个可选的筛选，只看我发的留言。';
    filter.sources.push({ id: 'filter', text: request });
    filter.queries[0].sources.push('filter');
    filter.queries[0].input = [{ id: 'mine', type: 'boolean', default: false }];
    filter.queries[0].where = ['or', ['not', ['input', 'mine']], ['eq', ['row', '_createdBy'], ['actor.id']]];
    filter.scenarios[0].sources.push('filter');
    replies.push(filter, sample);
    await composer(page).fill(request);
    await composer(page).press('Enter');
    await banner.waitFor();
    assert.match(await primary.innerText(), /筛选.*未比较/);
    assert.doesNotMatch(await primary.innerText(), /增加|减少|不变/);
    await setLanguage(page, 'en');
    assert.match(await primary.innerText(), /filters.*not compared/i);
    await discardToWorkingVersion();
    assert.deepEqual(writes, ['post', 'post']);
    assert.equal(replies.length, 0);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-640));
    throw e;
  }
});

test('unimplemented clauses stay in the chat, drafts and card answers survive reload, and only an edited request advances', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const base = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  const intro = '我想做一个轻量的留言板软件。', external = '发布后发短信通知。', local = '任何人都能发，所有人立即可见。';
  const first = intro + external, changes = '自动识别设备。\n请把每条记录同步到远程服务。';
  function gap(text, phrases) {
    const c = structuredClone(base);
    c.sources.push({ id: 'wanted', text });
    c.gaps = phrases.map(phrase => ({ text: phrase, sources: ['wanted'] }));
    return c;
  }
  const blocked = gap(first, [external]);
  const question = { decisions: [{ text: '发布后怎么通知大家？', options: [external, local], reason: '大家能及时收到通知。' }] };
  const queue = [blocked, question, blocked, base, sample, gap(changes, changes.split('\n'))], calls = [];
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false, env: { AISEP_TITLE_MODE: 'local' },
    modelClient: {
      async chat(turns) {
        const data = JSON.parse(turns[1].content);
        calls.push(data);
        const next = data.sources ? exampleExpectations(data) : queue.shift();
        assert.ok(next, 'unexpected call');
        return { content: typeof next === 'string' ? next : JSON.stringify(next), usage: { total_tokens: 10 } };
      },
    },
  });
  await app.listen();
  t.after(() => app.close());
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1280, height: 800 });
  t.after(() => context.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const frame = page.frameLocator('iframe[data-kernel-frame]'), editor = frame.locator('[data-aisep-command=post] input[data-aisep-input=body]');
  try {
    await page.goto(app.baseUrl + '/');
    await composer(page).fill(first);
    await sendButton(page).click();
    await page.locator('.k-turns').getByText(/还有要求未落实/).waitFor();
    await sendButton(page).waitFor();
    assert.equal(await composer(page).inputValue(), first);
    assert.equal(await page.locator('iframe[data-kernel-frame]').count(), 0);
    await page.reload();
    await page.locator('.k-turns').getByText(/还有要求未落实/).waitFor();
    await restored(composer(page), first);
    assert.equal(calls.length, 1);

    await composer(page).fill(intro);
    await composer(page).press('Enter');
    const panel = intakeRegion(page);
    await panel.waitFor();
    await panel.locator('button.answer').first().click();
    await panel.getByRole('button', { name: '提交回答', exact: true }).click();
    await page.locator('.k-turns').getByText(/还有要求未落实/).nth(1).waitFor();
    assert.equal(await panel.locator('button.answer').first().getAttribute('aria-pressed'), 'true');
    await page.reload();
    await panel.waitFor();
    assert.equal(await panel.locator('button.answer').first().getAttribute('aria-pressed'), 'true');
    await setLanguage(page, 'en');
    assert.match(await page.locator('.k-turns').innerText(), /could not be implemented|not implemented|unimplemented/i);
    assert.equal(await panel.locator('button.answer').first().getAttribute('aria-pressed'), 'true');
    assert.equal(calls.length, 3);

    await panel.locator('button.answer').nth(1).click();
    await panel.getByRole('button', { name: 'Submit answers', exact: true }).press('Enter');
    await editor.waitFor();
    assert.equal(await panel.count(), 0);
    assert.equal(calls.length, 6);
    assert.equal(calls[3].answer, local);

    await editor.fill('继续保留');
    await frame.locator('#save').click();
    await frame.getByText('继续保留').waitFor();
    await setLanguage(page, 'zh-CN');
    await composer(page).fill(changes);
    await composer(page).press('Enter');
    const outstanding = page.locator('.kw-outstanding');
    await outstanding.waitFor();
    assert.equal(await composer(page).inputValue(), changes);
    await outstanding.locator('details summary').first().click();
    for (const line of changes.split('\n')) assert.ok((await outstanding.innerText()).includes(line));
    assert.equal(await page.getByTestId('kernel-adopt').count(), 0);
    await page.reload();
    await restored(composer(page), changes);
    await frame.getByText('继续保留').waitFor();
    assert.equal(calls.length, 7);
    assert.equal(queue.length, 0);
    assert.deepEqual(errors, []);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-650));
    throw e;
  }
});

for (const edit of ['before-retry', 'while-waiting', 'unchanged']) test(`${edit} composer only resends an unchanged request and never erases a newer draft`, async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const original = '帮我做一个轻量记录工具。', revised = '改成只给我一个人看。';
  const received = [], entered = Promise.withResolvers(), finish = Promise.withResolvers();
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false, env: { AISEP_TITLE_MODE: 'local' },
    modelClient: {
      async chat(turns) {
        if (turns[0]?.content?.includes('判断本轮需求应怎样继续')) {
          return { content: JSON.stringify({ route: 'direct', plan: false, boost: false, reason: '直达' }), usage: { total_tokens: 1 } };
        }
        const input = JSON.parse(turns[1].content);
        if (!input.draft) received.push(input.text);
        if (received.length === 1 && edit !== 'while-waiting') throw Object.assign(new Error('offline'), { code: 'network' });
        entered.resolve();
        await finish.promise;
        return { content: JSON.stringify({ decisions: [{ text: '谁可以记录？', options: ['只限我', '所有人'], reason: '便于保护资料。' }] }), usage: { total_tokens: 4 } };
      },
    },
  });
  await app.listen();
  t.after(() => { finish.resolve(); return app.close(); });
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1440, height: 900 });
  t.after(() => context.close());
  const requests = [];
  page.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/conversation')) requests.push(r.postDataJSON()); });
  try {
    await page.goto(app.baseUrl + '/');
    await composer(page).fill(original);
    await sendButton(page).click();
    if (edit === 'while-waiting') {
      await page.locator('.k-running').waitFor();
      await entered.promise;
      await composer(page).fill(revised);
    } else {
      await page.locator('.k-error').waitFor();
      assert.equal(await composer(page).inputValue(), original);
      if (edit === 'before-retry') {
        await composer(page).fill(revised);
        assert.equal(received.length, 1);
        assert.equal(requests.length, 1);
      }
      await composer(page).press('Enter');
    }
    finish.resolve();
    await intakeRegion(page).waitFor();
    assert.deepEqual(received, edit === 'while-waiting' ? [original] : [original, edit === 'unchanged' ? original : revised]);
    if (requests.length === 2) assert.notEqual(requests[0].requestId, requests[1].requestId);
    const expectedDraft = edit === 'while-waiting' ? revised : '';
    if (expectedDraft) {
      await restored(composer(page), expectedDraft);
      await page.reload();
      await intakeRegion(page).waitFor();
      await restored(composer(page), expectedDraft);
    } else {
      assert.equal(await composer(page).count(), 0);
      await page.reload();
      await intakeRegion(page).waitFor();
    }
  } finally { finish.resolve(); }
});

test('an actual filtered read can be quoted by keyboard and pointer, without submitting the row action or leaking the filter', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const { openKernel } = await import('../runtime/runtime.mjs'), { startTrial } = await import('../gen/change.mjs');
  const calls = [];
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false,
    modelClient: {
      async chat(turns) {
        calls.push(JSON.parse(turns.at(-1).content));
        return { content: JSON.stringify({ feedback: 'answer', reply: '这是你选的那条记录。' }), usage: { total_tokens: 3 } };
      },
    },
  });
  await app.listen();
  t.after(() => app.close());
  const { project } = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '筛选后选择' }),
  }).then(r => r.json());
  const dir = join(app.store.projectDir(project.id), 'kernel');
  mkdirSync(dir, { recursive: true });
  const filename = join(dir, 'working.sqlite');
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  contract.scenarios = [];
  const [q] = contract.queries;
  q.input = [{ id: 'n', type: 'integer', required: true }, { id: 'category', type: 'text', required: true }];
  q.where = ['and', ['gte', ['row', '_id'], ['input', 'n']], ['eq', ['row', '_createdBy'], ['actor.id']]];
  {
    using db = openKernel(contract, { filename });
    for (const [role, body] of [[1, '首条'], [1, '同名记录'], [1, '同名记录'], [2, '另一人的结果']]) {
      assert.equal(db.command('post', { id: `guest-${role}`, roles: ['guest'] }, { body }).status, 'ok');
    }
  }
  const html = sample.replace("query('feed')", "query('feed',new URLSearchParams([['n','2'],['category','saved private term']]))");
  startTrial(filename, { contract, html });
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1440, height: 900 });
  t.after(() => context.close());
  const errors = [], writes = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.url().endsWith('/kernel') && r.method() === 'POST' && r.postDataJSON().method === 'command') writes.push(r.postDataJSON().id); });
  const frame = page.frameLocator('iframe[data-kernel-frame]'), pick = page.getByTestId('kernel-select');
  const chip = page.getByTestId('record-reference');
  const row = id => frame.locator(`[data-aisep-id="${id}"] button`);
  try {
    await page.goto(`${app.baseUrl}/?project=${project.id}`);
    await row(3).waitFor();
    assert.equal(await frame.locator('li').count(), 2);
    await pick.click();
    await row(3).press('Enter');
    await chip.getByText(/3.*同名记录/).waitFor();
    assert.equal(calls.length, 0);
    assert.deepEqual(writes, []);
    await pickActor(page, app.baseUrl, project.id, 'guest-2');
    await row(4).waitFor();
    assert.equal(await chip.count(), 0);
    assert.equal(await frame.locator('li').count(), 1);
    await pick.click();
    await row(4).click();
    await chip.getByText(/4.*另一人的结果/).waitFor();
    await page.reload();
    await row(4).waitFor();
    assert.equal(await chip.count(), 0);
    await pickActor(page, app.baseUrl, project.id, 'guest-1');
    await row(2).waitFor();
    await pick.click();
    await row(2).click();
    await chip.getByText(/2.*同名记录/).waitFor();
    await composer(page).fill('这条记录可以做什么？');
    await composer(page).press('Enter');
    await page.getByText('这是你选的那条记录。', { exact: true }).waitFor();
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].selection, { entity: 'message', id: 2 });
    const transcript = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`).then(r => r.json());
    assert.doesNotMatch(JSON.stringify([transcript, calls[0]]), /saved private term/);
    assert.equal(transcript.turns.at(-1).reference.id, 2);
  } catch (e) {
    t.diagnostic(JSON.stringify(errors));
    t.diagnostic((await page.locator('body').innerText()).slice(-720));
    throw e;
  }
});

test('the language menu translates only missing kernel display terms and keeps the live form, actor and original project', async t => {
  let chromium;
  try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { return t.skip('Playwright not on NODE_PATH'); }
  const { openKernel } = await import('../runtime/runtime.mjs'), { startTrial, version } = await import('../gen/change.mjs');
  const calls = [], messages = [];
  const app = createApp({
    dataRoot: dirname(tempFile(t)), newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, localWorkspaceConfig: false,
    nativePresentation: false,
    modelClient: {
      async chat(turns) {
        const terms = JSON.parse(turns.at(-1).content);
        messages.push(turns);
        calls.push(terms);
        const words = { 'Parcel dispatcher': '包裹调度员', 'Log sealed parcel': '登记密封包裹', 'Dispatch feed': '调度记录' };
        return { content: JSON.stringify({ entries: terms.map(({ id, text }) => ({ id, translation: words[text] })) }), usage: { total_tokens: 13 } };
      },
    },
  });
  await app.listen();
  t.after(() => app.close());
  const { project } = await fetch(app.baseUrl + '/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Manual name' }),
  }).then(r => r.json());
  const dir = join(app.store.projectDir(project.id), 'kernel');
  mkdirSync(dir, { recursive: true });
  const filename = join(dir, 'working.sqlite');
  const contract = JSON.parse(readFileSync(new URL('fixtures/board/L0.json', import.meta.url)));
  contract.sources[0].text = 'Original business instructions';
  { using db = openKernel(contract, { filename }); assert.equal(db.command('post', { id: 'guest-2', roles: ['guest'] }, { body: 'Private row' }).id, 1); }
  const labels = {
    roles: { guest: 'Parcel dispatcher' }, commands: { post: 'Log sealed parcel' }, queries: { feed: 'Dispatch feed' },
    fields: { 'message.body': '备注' }, entities: { message: '包裹记录' }, inputs: { 'post.body': '备注' },
  };
  startTrial(filename, { contract, html: sample, labels });
  const before = version(filename);
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const { context, page } = await openStudioPage(browser, app.baseUrl, { width: 1280, height: 800 });
  t.after(() => context.close());
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const frame = page.frameLocator('iframe[data-kernel-frame]'), field = frame.locator('input[name=body]').first();
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  await frame.getByText('Private row').waitFor();
  await pickActor(page, app.baseUrl, project.id, 'guest-2', true);
  await frame.getByText('Private row').waitFor();
  await field.fill('Unsent draft');
  const untouched = await field.elementHandle();
  assert.equal(calls.length, 0);

  await page.getByTestId('open-settings').click();
  const modal = page.getByTestId('settings-modal');
  await modal.waitFor();
  await modal.locator('[data-section="appearance"]').click();
  const translateBtn = modal.getByRole('button', { name: /翻译此项目为中文/ });
  await translateBtn.waitFor();
  await translateBtn.click();
  await modal.waitFor({ state: 'detached' });

  await page.waitForFunction(() => document.querySelector('.k-people')?.innerText?.includes('包裹调度员'));
  assert.equal(await page.getByTestId('kernel-actor').inputValue(), 'guest-2');
  assert.equal(await untouched.inputValue(), 'Unsent draft');
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].map(x => x.text).sort(), ['Dispatch feed', 'Log sealed parcel', 'Parcel dispatcher']);
  assert.doesNotMatch(JSON.stringify(messages), /Private row|Original business instructions|Unsent draft|Manual name|guest-2/);

  // Invoking translate-zh again reuses saved translations with no second model call.
  await page.getByTestId('open-settings').click();
  await modal.waitFor();
  await modal.locator('[data-section="appearance"]').click();
  await modal.getByRole('button', { name: /翻译此项目为中文/ }).click();
  await modal.waitFor({ state: 'detached' });
  await page.getByText(/已使用现有中文译词/).waitFor();
  assert.equal(calls.length, 1);

  await page.reload();
  await frame.getByText('Private row').waitFor();
  await restored(field, 'Unsent draft');
  assert.match(await page.locator('.k-people').innerText(), /包裹调度员/);
  assert.equal(app.store.readProject(project.id).title, 'Manual name');

  await setLanguage(page, 'en');
  await restored(field, 'Unsent draft');
  assert.match(await page.locator('.k-people').innerText(), /Parcel dispatcher/);
  await setLanguage(page, 'zh-CN');
  await restored(field, 'Unsent draft');
  assert.match(await page.locator('.k-people').innerText(), /包裹调度员/);

  assert.deepEqual(version(filename), before);
  assert.equal(calls.length, 1);
  assert.deepEqual(errors, []);
  const ledger = readdirSync(dir, { recursive: true }).filter(f => f.endsWith('usage.jsonl')).flatMap(f =>
    readFileSync(join(dir, f), 'utf8').trim().split('\n').map(JSON.parse));
  assert.deepEqual(ledger.map(({ stage, mode, tokens, retry }) => ({ stage, mode, tokens, retry })),
    [{ stage: 'translation', mode: 'simulated', tokens: 13, retry: 0 }]);
});
