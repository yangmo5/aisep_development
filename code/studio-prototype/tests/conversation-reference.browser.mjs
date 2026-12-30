import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../../kernel/gen/change.mjs';
import { deriveFallbackPresentation } from '../../kernel/dsl/presentation.mjs';
import { renderPresentationHtml } from '../../kernel/render/index.mjs';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { example } from '../../kernel/test/example.mjs';

test('Chrome keeps citations separate across requests, identities, failure and project switches', { timeout:60000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aisep-reference-chrome-'));
  const calls = [];
  let failNext = false;
  const app = createApp({ dataRoot:join(directory, 'data'), engine:'v2', loadEnv:false, newTrialBackend:'kernel',
    ...(process.env.AISEP_TEST_LOCAL_APP && { env:{ LOCALAPPDATA:process.env.AISEP_TEST_LOCAL_APP,
      USERPROFILE:process.env.AISEP_TEST_HOME, APPDATA:join(process.env.AISEP_TEST_HOME, 'Roaming') } }),
    modelClient:{ async chat(messages) {
      calls.push(JSON.parse(messages[1].content));
      if (failNext) { failNext = false; throw new Error('simulated failure'); }
      return { content:JSON.stringify({ feedback:'answer', reply:'已按当前工作版说明。' }), usage:{ total_tokens:12 } };
    } },
  });
  let browser, context;
  t.after(async () => {
    await context?.close(); await browser?.close(); await app.close();
    const target = await realpath(directory), parent = await realpath(tmpdir());
    assert.equal(dirname(target).toLowerCase(), parent.toLowerCase());
    assert.ok(basename(target).startsWith('aisep-reference-chrome-'));
    await rm(target, { recursive:true, force:true });
  });
  const projects = [];
  for (const title of ['引用项目甲', '引用项目乙']) {
    const project = app.store.createProject(title), projectDir = app.store.projectDir(project.id);
    projects.push(project);
    configureTrialBackend(projectDir, 'kernel');
    const root = join(projectDir, 'kernel'), file = join(root, 'working.sqlite');
    await mkdir(root, { recursive:true });
    const contract = example(), presentation = deriveFallbackPresentation(contract, {});
    const db = openKernel(contract, { filename:file });
    assert.equal(db.command('create', { id:'member-1', roles:['member'] }, { qty:3 }).status, 'ok');
    db.close();
    startTrial(file, { contract, presentation, html:renderPresentationHtml({ contract, presentation }) });
    await writeFile(join(root, 'conversation.json'), JSON.stringify({ authoring:'rdl', turns:[{
      requestId:'initial', initial:true, status:'prototype', text:'建立数量管理。', result:{ message:'已建立试用。' },
    }] }));
  }
  await app.listen();
  const studio = resolve(import.meta.dirname, '..');
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true, platform:'browser',
    outdir:'assets', write:false, minify:true, loader:{ '.woff2':'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType:item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType:'text/html; charset=utf-8', body:(await readFile(join(studio,'index.html'),'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>')
    .replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel:'chrome', headless:true, args:['--disable-background-networking','--disable-sync'] });
  context = await browser.newContext({ locale:'zh-CN', viewport:{ width:1440, height:900 }, serviceWorkers:'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
    return route.continue();
  });
  const page = await context.newPage(), posts = [];
  page.setDefaultTimeout(7000);
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/conversation')) posts.push(request.postDataJSON());
  });
  await page.goto(`${app.baseUrl}/?project=${projects[0].id}`);
  const editor = page.getByRole('textbox', { name:'对话', exact:true });
  const evidence = process.env.AISEP_REFERENCE_EVIDENCE;
  async function citeAction() {
    await page.getByTestId('understanding-pill-current').locator('button.kup-bar').click();
    const overview = page.getByTestId('project-understanding-view');
    await overview.locator('[data-action-id="change"]').click();
    await overview.getByRole('button', { name:'引用到对话' }).click();
    await page.getByTestId('blueprint-reference').waitFor();
  }
  await citeAction();
  await editor.fill('为什么这样算？');
  if (evidence) await page.screenshot({ path:join(evidence, '01-current-citation.png') });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.getByText('已按当前工作版说明。', { exact:false }).first().waitFor();
  assert.equal(posts[0].text, '为什么这样算？');
  assert.equal(posts[0].contextReference.kind, 'blueprint');
  assert.equal(posts[0].contextReference.target.id, 'change');
  assert.equal(calls[0].text, '为什么这样算？');
  assert.equal(calls[0].referenceContext.current.status, 'same-id');
  await page.reload();
  await page.locator('.turn').filter({ hasText:'为什么这样算？' }).waitFor();
  assert.equal(await page.locator('.turn').filter({ hasText:'为什么这样算？' }).count(), 1);
  assert.match(await page.locator('.bubble-ref').last().innerText(), /V1/u);

  await citeAction();
  await editor.fill('请继续解释这个动作。');
  failNext = true;
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.locator('.k-error').waitFor();
  assert.equal(await editor.inputValue(), '请继续解释这个动作。');
  await page.getByTestId('blueprint-reference').waitFor();
  if (evidence) await page.screenshot({ path:join(evidence, '02-failure-preserved.png') });

  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText:'陈晨' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'member-2');
  assert.equal(await page.getByTestId('blueprint-reference').count(), 0);
  await page.locator('.k-people > button').click();
  await page.locator('.k-people .dropdown button').filter({ hasText:'林夏' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="kernel-actor"]')?.value === 'member-1');
  await page.getByTestId('blueprint-reference').waitFor();
  await page.locator(`button.project-item-btn[data-project-id="${projects[1].id}"]`).click();
  assert.equal(await page.getByTestId('blueprint-reference').count(), 0);
  await page.locator(`button.project-item-btn[data-project-id="${projects[0].id}"]`).click();
  assert.equal(await page.getByTestId('blueprint-reference').count(), 0);
  assert.equal(await editor.inputValue(), '请继续解释这个动作。');

  const frame = page.frameLocator('iframe[data-kernel-frame]');
  await page.getByTestId('kernel-select').click();
  await frame.locator('[data-aisep-entity="item"][data-aisep-id="1"][tabindex="0"]').waitFor();
  await frame.locator('[data-dsl-target="card_own::title"]').click();
  await page.getByTestId('ui-element-reference').waitFor();
  await editor.fill('这个标题为什么在这里？');
  if (evidence) await page.screenshot({ path:join(evidence, '03-element-citation.png') });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.locator('.turn').filter({ hasText:'这个标题为什么在这里？' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-testid="ui-element-reference"]'));
  const uiPost = posts.at(-1), uiCall = calls.at(-1);
  assert.equal(uiPost.text, '这个标题为什么在这里？');
  assert.equal(uiPost.contextReference.target.id, 'dsl:card_own::title');
  assert.equal(uiCall.selectedTarget.target, 'card_own::title');
  assert.equal(uiCall.referenceContext.target.id, 'dsl:card_own::title');
  assert.doesNotMatch(JSON.stringify(uiCall.referenceContext), /textSnippet|styles/u);

  await page.getByTestId('kernel-select').click();
  const record = frame.locator('[data-aisep-entity="item"][data-aisep-id="1"][tabindex="0"]');
  await record.waitFor();
  await record.locator('[data-dsl-target="tbl_own::col.qty"]').click();
  await page.getByTestId('record-reference').waitFor();
  await editor.fill('这条记录为什么是这样？');
  if (evidence) await page.screenshot({ path:join(evidence, '04-record-citation.png') });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.locator('.turn').filter({ hasText:'这条记录为什么是这样？' }).waitFor();
  const recordPost = posts.at(-1), recordCall = calls.at(-1);
  assert.equal(recordPost.text, '这条记录为什么是这样？');
  assert.ok(recordPost.reference.binding);
  assert.equal(recordPost.reference.actor, 'member-1');
  assert.equal(recordPost.contextReference.target.id, 'dsl:tbl_own::col.qty');
  assert.equal(recordCall.selection.id, 1);
  assert.doesNotMatch(JSON.stringify(recordCall.referenceContext), /textSnippet|quote|qty.*3/u);

  // The version might change after selecting a reference but before submission.
  // Tamper only with this request to exercise the server's stale-version guard
  // through the real composer, retaining the user's original draft.
  await citeAction();
  await editor.fill('把这个规则改成两件。');
  const callCount = calls.length;
  await page.route('**/requirement-space/conversation', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    body.contextReference.scope.working.revision += 1;
    await route.continue({ postData:JSON.stringify(body) });
  }, { times:1 });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.locator('.k-error').waitFor();
  assert.equal(await editor.inputValue(), '把这个规则改成两件。');
  await page.getByTestId('blueprint-reference').waitFor();
  assert.equal(calls.length, callCount);
  if (evidence) await page.screenshot({ path:join(evidence, '05-stale-version-preserved.png') });
  t.diagnostic(`Chrome ${browser.version()} · isolated HTTP service · ${calls.length} simulated model calls`);
});
