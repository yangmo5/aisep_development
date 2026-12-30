import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../../kernel/gen/change.mjs';
import { openKernel } from '../../kernel/runtime/runtime.mjs';

test('Studio picks a free-page title, previews its style and rejects a stale page citation', { timeout:90000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'aisep-selection-final-'));
  const fixture = JSON.parse(await readFile(new URL('../../kernel/test/fixtures/selection-final-free.json', import.meta.url), 'utf8'));
  const html = fixture.html.replace('</style>', '#focus{color:red}</style>');
  const calls = [];
  const modelClient = { async chat(turns) {
    const data = JSON.parse(turns.at(-1).content);
    calls.push(data);
    const prompt = turns[0].content;
    const answer = prompt.includes('判断本轮需求应怎样继续') ? { route:'direct', plan:false, boost:false, reason:'样式' }
      : data.previousHtml ? data.previousHtml.replace('color:red', 'color:blue') : { turn:{ view:true } };
    return { content:typeof answer === 'string' ? answer : JSON.stringify(answer), usage:{ total_tokens:10 } };
  } };
  const app = createApp({ dataRoot:join(dir, 'data'), engine:'v2', loadEnv:false, newTrialBackend:'kernel',
    orchestration:true, env:{ AISEP_TITLE_MODE:'local' }, modelClient });
  const project = app.store.createProject({ title:'纸带试用', titleSource:'user' });
  const projectDir = app.store.projectDir(project.id), root = join(projectDir, 'kernel');
  configureTrialBackend(projectDir, 'kernel');
  await mkdir(root, { recursive:true });
  const file = join(root, 'working.sqlite');
  openKernel(fixture.contract, { filename:file }).close();
  startTrial(file, { ...fixture, html });
  await writeFile(join(root, 'conversation.json'), JSON.stringify({ authoring:'rdl', turns:[{
    requestId:'initial', initial:true, status:'prototype', text:'做一个纸带拼接工具。', result:{ message:'已建立试用。' },
  }] }));
  await app.listen();
  let browser, context;
  t.after(async () => { await context?.close(); await browser?.close(); await app.close(); await rm(dir, { recursive:true, force:true }); });
  const studio = resolve(import.meta.dirname, '..');
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true, platform:'browser',
    outdir:'assets', write:false, minify:true, loader:{ '.woff2':'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType:item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType:'text/html; charset=utf-8', body:(await readFile(join(studio,'index.html'),'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel:'chrome', headless:true, args:['--disable-background-networking','--disable-sync'] });
  context = await browser.newContext({ locale:'zh-CN', viewport:{ width:1440, height:900 }, serviceWorkers:'block' });
  await context.addInitScript(() => {
    window.addEventListener('message', event => {
      if (event.source !== window.parent || event.data?.type !== 'aisep:pick-check' || !window.__delayPickCheck) return;
      event.stopImmediatePropagation();
      window.__delayPickCheck = false;
      document.documentElement.dataset.pickCheckPending = 'true';
      window.__releasePickCheck = () => window.parent.postMessage({
        type:'aisep:pick-check-result', seq:event.data.seq, valid:true,
      }, '*');
    }, true);
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
    return route.continue();
  });
  const page = await context.newPage(), writes = [], posts = [];
  page.setDefaultTimeout(15000);
  page.on('request', request => {
    if (request.method() !== 'POST') return;
    if (request.url().endsWith('/requirement-space/conversation')) posts.push(request.postDataJSON());
    if (request.url().endsWith('/requirement-space/kernel') && request.postDataJSON()?.method === 'command') writes.push(request.postDataJSON());
  });
  const evidence = process.env.AISEP_SELECTION_EVIDENCE;
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const title = frame.locator('#focus');
  await title.waitFor();
  await page.getByTestId('kernel-select').click();
  await title.hover();
  const overlay = page.locator('.kernel-pick-overlay');
  await overlay.waitFor({ state:'visible' });
  assert.match(await overlay.innerText(), /h1/u);
  await title.click();
  await page.getByTestId('ui-element-reference').waitFor();
  assert.equal(calls.length, 0);
  assert.equal(writes.length, 0);
  const editor = page.getByRole('textbox', { name:'对话', exact:true });
  await editor.fill('把这个标题改成蓝色');
  // The server also checks the saved page; the host must not send a picked
  // element that the running page has since duplicated or replaced.
  await title.evaluate(node => { const other = node.cloneNode(true); other.dataset.testDuplicate = '1'; node.after(other); });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.getByText('页面元素已变化，请重新选择；输入已保留。').waitFor();
  assert.equal(posts.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(await editor.inputValue(), '把这个标题改成蓝色');
  await frame.locator('[data-test-duplicate]').evaluate(node => node.remove());
  await title.evaluate(node => node.replaceWith(node.cloneNode(true)));
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.waitForTimeout(200);
  assert.equal(posts.length, 0);
  await page.getByTestId('kernel-select').click();
  await title.click();
  await page.getByTestId('ui-element-reference').waitFor();
  // Hold the page's verification reply while the user edits the next draft.
  // The previously captured text must not be posted when that reply arrives.
  await title.evaluate(() => { window.__delayPickCheck = true; });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await frame.locator('html[data-pick-check-pending="true"]').waitFor();
  assert.equal(posts.length, 0, `before editing: ${JSON.stringify(posts)}`);
  await editor.fill('先保留这条新草稿');
  assert.equal(posts.length, 0, `before releasing validation: ${JSON.stringify(posts)}`);
  await title.evaluate(() => window.__releasePickCheck());
  await page.waitForTimeout(200);
  assert.equal(posts.length, 0, `after releasing validation: ${JSON.stringify(posts)}`);
  assert.equal(await editor.inputValue(), '先保留这条新草稿');
  await editor.fill('把这个标题改成蓝色');
  // Switching identity destroys the old frame while its check is pending.
  // Returning to the original identity keeps the draft but requires a new pick.
  await title.evaluate(() => {
    delete document.documentElement.dataset.pickCheckPending;
    window.__delayPickCheck = true;
  });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await frame.locator('html[data-pick-check-pending="true"]').waitFor();
  const identity = page.getByRole('button', { name:/切换试用身份/u });
  await identity.click();
  const identities = page.getByRole('group', { name:'切换试用身份' }).getByRole('button');
  assert.ok(await identities.count() >= 2);
  await identities.nth(1).click();
  await title.waitFor();
  assert.equal(posts.length, 0);
  assert.equal(calls.length, 0);
  await identity.click();
  await page.getByRole('group', { name:'切换试用身份' }).getByRole('button').nth(0).click();
  await title.waitFor();
  assert.equal(await editor.inputValue(), '把这个标题改成蓝色');
  await page.getByTestId('kernel-select').click();
  await title.click();
  await page.getByTestId('ui-element-reference').waitFor();
  if (evidence) await page.screenshot({ path:join(evidence, '01-picked-title.png') });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.getByTestId('kernel-adopt').waitFor({ timeout:60000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="ui-element-reference"]'));
  assert.equal(posts[0].text, '把这个标题改成蓝色');
  assert.equal(posts[0].contextReference.target.id, 'css:#focus');
  assert.match(posts[0].contextReference.source.pageHash, /^[a-f0-9]{64}$/u);
  assert.ok(calls.some(data => data.referenceContext?.targetStatus === 'page-location-verified'));
  assert.equal(await title.evaluate(node => getComputedStyle(node).color), 'rgb(0, 0, 255)');
  assert.deepEqual(writes, []);
  if (evidence) await page.screenshot({ path:join(evidence, '02-style-preview.png') });
  const count = calls.length;
  await page.reload();
  await page.getByTestId('kernel-adopt').waitFor();
  assert.equal(calls.length, count);
  assert.equal(await title.evaluate(node => getComputedStyle(node).color), 'rgb(0, 0, 255)');
  await page.getByTestId('kernel-select').click();
  await title.click();
  await page.getByTestId('ui-element-reference').waitFor();
  await editor.fill('再把这个标题改成绿色');
  await page.route('**/requirement-space/conversation', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    body.contextReference.source.pageHash = '0'.repeat(64);
    await route.continue({ postData:JSON.stringify(body) });
  }, { times:1 });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await page.locator('.k-error').waitFor();
  assert.equal(await editor.inputValue(), '再把这个标题改成绿色');
  await page.getByTestId('ui-element-reference').waitFor();
  assert.equal(calls.length, count);
  assert.deepEqual(writes, []);
  if (evidence) await page.screenshot({ path:join(evidence, '03-stale-preserved.png') });
  t.diagnostic(`Chrome ${browser.version()} · isolated service · ${calls.length} simulated calls · no business writes`);
});
