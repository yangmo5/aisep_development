import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { createApp } from '../../server/index.mjs';
import { configureTrialBackend } from '../../server/core/trial-backend-storage.mjs';
import { startTrial } from '../../kernel/gen/change.mjs';
import { openKernel } from '../../kernel/runtime/runtime.mjs';
import { example } from '../../kernel/test/example.mjs';

test('Chrome stops an actual HTTP turn, keeps the next draft and ignores the late answer', { timeout: 45000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'aisep-interrupt-'));
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const secondStarted = Promise.withResolvers(), releaseSecond = Promise.withResolvers();
  const thirdStarted = Promise.withResolvers(), releaseThird = Promise.withResolvers();
  const fourthStarted = Promise.withResolvers(), releaseFourth = Promise.withResolvers();
  const fifthStarted = Promise.withResolvers(), releaseFifth = Promise.withResolvers();
  const uploadStarted = Promise.withResolvers(), releaseUpload = Promise.withResolvers();
  let calls = 0;
  const modelClient = { async chat() {
      const call = ++calls;
      if (call === 1) { started.resolve(); await release.promise; }
      if (call === 2) { secondStarted.resolve(); await releaseSecond.promise; }
      if (call === 3) { thirdStarted.resolve(); await releaseThird.promise; }
      if (call === 4) { fourthStarted.resolve(); await releaseFourth.promise; }
      if (call === 5) { fifthStarted.resolve(); await releaseFifth.promise; }
      const reply = ['迟到的旧答复','新的答复','已提交答复','重启前迟到的答复','恢复后的新答复'][call - 1];
      return { content:JSON.stringify({ feedback:'answer', reply }),
        usage:{ total_tokens:12 } };
    } };
  const options = { dataRoot:join(directory, 'data'), engine:'v2', loadEnv:false, newTrialBackend:'kernel', modelClient,
    ...(process.env.AISEP_TEST_LOCAL_APP && { env:{ LOCALAPPDATA:process.env.AISEP_TEST_LOCAL_APP,
      USERPROFILE:process.env.AISEP_TEST_HOME, APPDATA:join(process.env.AISEP_TEST_HOME, 'Roaming') } }) };
  const app = createApp(options);
  let restarted, browser, context;
  t.after(async () => {
    release.resolve(); releaseSecond.resolve(); releaseThird.resolve(); releaseFourth.resolve(); releaseFifth.resolve(); releaseUpload.resolve();
    await context?.close(); await browser?.close(); await restarted?.close(); await app.close();
    const target = await realpath(directory), parent = await realpath(tmpdir());
    assert.equal(dirname(target).toLowerCase(), parent.toLowerCase());
    assert.ok(basename(target).startsWith('aisep-interrupt-'));
    await rm(target, { recursive:true, force:true });
  });
  const project = app.store.createProject('中途纠正');
  const projectDir = app.store.projectDir(project.id);
  configureTrialBackend(projectDir, 'kernel');
  const root = join(projectDir, 'kernel'), filename = join(root, 'working.sqlite');
  await mkdir(root, { recursive:true });
  const contract = example();
  openKernel(contract, { filename }).close();
  startTrial(filename, { contract, html:'<!doctype html><html><body><main>原有试用</main></body></html>' });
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
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(`${app.baseUrl}/?project=${project.id}`);
  const editor = page.getByRole('textbox', { name:'对话', exact:true });
  await editor.fill('这个数量为什么这样算？');
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await started.promise;
  await editor.fill('请解释下一步的结果。');
  const evidence = process.env.AISEP_INTERRUPT_EVIDENCE;
  if (evidence) { await mkdir(evidence, { recursive:true }); await page.screenshot({ path:join(evidence,'01-running.png') }); }
  await page.reload();
  await page.getByRole('button', { name:'停止生成', exact:true }).waitFor();
  assert.equal(await editor.inputValue(), '请解释下一步的结果。');
  assert.equal(calls, 1);
  await page.setViewportSize({ width:1280, height:800 });
  await context.setOffline(true);
  await page.getByText('本轮状态尚未确认，正在核对', { exact:false }).waitFor();
  await page.getByRole('button', { name:'停止生成', exact:true }).click();
  await page.getByRole('button', { name:'重新请求停止', exact:true }).waitFor();
  assert.equal(await editor.inputValue(), '请解释下一步的结果。');
  if (evidence) await page.screenshot({ path:join(evidence,'01b-offline.png') });
  await context.setOffline(false);
  await page.getByText('已停止本轮处理', { exact:false }).waitFor();
  assert.equal(await editor.inputValue(), '请解释下一步的结果。');
  if (evidence) await page.screenshot({ path:join(evidence,'02-stopped-draft.png') });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await secondStarted.promise;
  await editor.fill('后面还要保留这段草稿。');
  release.resolve();
  await page.waitForTimeout(100);
  assert.equal(await editor.inputValue(), '后面还要保留这段草稿。');
  assert.equal(await page.getByRole('button', { name:'停止生成', exact:true }).isVisible(), true);
  releaseSecond.resolve();
  await page.getByText('新的答复', { exact:false }).waitFor();
  assert.equal(await editor.inputValue(), '后面还要保留这段草稿。');
  assert.equal(await page.getByText('迟到的旧答复', { exact:false }).count(), 0);
  assert.equal(await page.getByText('新的答复', { exact:false }).count(), 1);
  assert.equal(calls, 2);
  if (evidence) await page.screenshot({ path:join(evidence,'03-new-answer.png') });
  assert.equal((await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json()).kernel.current.number, 1);
  const secondHistory = await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`)).json();
  assert.deepEqual(secondHistory.turns.map(turn => turn.result.message), ['新的答复']);
  const { kernel:readback } = await (await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/workbench`)).json();
  const record = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel`, {
    method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify({ method:'command', session:readback.session, actor:'member-1', id:'create', input:{ qty:3 } }),
  });
  assert.equal((await record.json()).status, 'ok');
  const outbound = [];
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/requirement-space/conversation')) outbound.push(req.postDataJSON());
  });
  const lost = Promise.withResolvers();
  await page.route('**/requirement-space/conversation', async route => {
    const req = route.request();
    if (req.method() === 'POST' && req.postDataJSON()?.text === '后面还要保留这段草稿。') {
      await route.fetch();
      lost.resolve();
      return route.abort('failed');
    }
    return route.fallback();
  });
  await page.getByRole('button', { name:'发送', exact:true }).click();
  await thirdStarted.promise;
  await editor.fill('下一条仍在这里。');
  const third = outbound.find(item => item.text === '后面还要保留这段草稿。');
  assert.ok(third?.requestId && third?.requestScope);
  const stopBody = { method:'stop', requestId:third.requestId, requestScope:third.requestScope };
  const response = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation`, {
    method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify({ ...stopBody, requestScope:{ ...third.requestScope, actor:'viewer-1' } }),
  });
  assert.equal(response.status, 409);
  await page.getByRole('button', { name:'新建项目', exact:true }).first().click();
  await page.locator(`button.project-item-btn[data-project-id="${project.id}"]`).click();
  await page.getByRole('button', { name:'停止生成', exact:true }).waitFor();
  assert.equal(await editor.inputValue(), '下一条仍在这里。');
  assert.equal(calls, 3);
  await page.close();
  releaseThird.resolve();
  const statusUrl = `${app.baseUrl}/api/projects/${project.id}/requirement-space/conversation?requestStatus=${encodeURIComponent(third.requestId)}&scope=${encodeURIComponent(JSON.stringify(third.requestScope))}`;
  for (let i=0; i<100; i++) {
    if ((await (await fetch(statusUrl)).json()).status === 'committed') break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal((await (await fetch(statusUrl)).json()).status, 'committed');
  const reopened = await context.newPage();
  reopened.setDefaultTimeout(5000);
  await reopened.goto(`${app.baseUrl}/?project=${project.id}`);
  const resumedEditor = reopened.getByRole('textbox', { name:'对话', exact:true });
  await reopened.getByText('已提交答复', { exact:false }).waitFor();
  assert.equal(await resumedEditor.inputValue(), '下一条仍在这里。');
  assert.equal(calls, 3);
  const query = await fetch(`${app.baseUrl}/api/projects/${project.id}/requirement-space/kernel`, {
    method:'POST', headers:{ 'content-type':'application/json' },
    body:JSON.stringify({ method:'query', session:third.requestScope.session, actor:'member-1', id:'own' }),
  });
  assert.equal((await query.json()).rows[0].qty, 3);
  if (evidence) await reopened.screenshot({ path:join(evidence,'04-committed-recovered.png') });
  await reopened.route('**/attachments', async route => {
    uploadStarted.resolve();
    await releaseUpload.promise;
    try { await route.continue(); } catch { /* The browser may have cancelled this upload. */ }
  });
  await reopened.locator('input[type=file]').setInputFiles({ name:'example.txt', mimeType:'text/plain', buffer:Buffer.from('synthetic') });
  await reopened.getByText('example.txt', { exact:true }).waitFor();
  await reopened.getByRole('button', { name:'发送', exact:true }).click();
  await uploadStarted.promise;
  await resumedEditor.fill('停止前输入的下一条。');
  await reopened.getByRole('button', { name:'停止生成', exact:true }).click();
  await reopened.getByText('已停止本轮处理', { exact:false }).waitFor();
  assert.equal(await resumedEditor.inputValue(), '停止前输入的下一条。');
  await reopened.getByText('example.txt', { exact:true }).waitFor();
  releaseUpload.resolve();
  await reopened.waitForTimeout(100);
  assert.equal(calls, 3);
  await reopened.getByRole('button', { name:'移除附件', exact:true }).click();
  await resumedEditor.fill('服务重启前的请求。');
  await reopened.getByRole('button', { name:'发送', exact:true }).click();
  await fourthStarted.promise;
  await resumedEditor.fill('重启后下一条。');
  const port = app.state.port;
  await app.close();
  restarted = createApp(options);
  await restarted.listen({ port });
  await reopened.reload();
  await reopened.getByText('服务已结束本轮本地处理', { exact:false }).waitFor();
  assert.equal(await resumedEditor.inputValue(), '重启后下一条。');
  if (evidence) await reopened.screenshot({ path:join(evidence,'05-restart-unknown.png') });
  await reopened.getByRole('button', { name:'停止生成', exact:true }).click();
  await reopened.getByText('已停止本轮处理', { exact:false }).waitFor();
  assert.equal(await resumedEditor.inputValue(), '重启后下一条。');
  if (evidence) await reopened.screenshot({ path:join(evidence,'06-restart-stopped.png') });
  await reopened.getByRole('button', { name:'发送', exact:true }).click();
  await fifthStarted.promise;
  await resumedEditor.fill('新一轮仍在这里。');
  releaseFourth.resolve();
  await reopened.waitForTimeout(100);
  assert.equal(await reopened.getByRole('button', { name:'停止生成', exact:true }).isVisible(), true);
  assert.equal(await resumedEditor.inputValue(), '新一轮仍在这里。');
  releaseFifth.resolve();
  await reopened.getByText('恢复后的新答复', { exact:false }).waitFor();
  assert.equal(await reopened.getByText('重启前迟到的答复', { exact:false }).count(), 0);
  assert.equal(await resumedEditor.inputValue(), '新一轮仍在这里。');
  assert.equal(calls, 5);
  // Also verify opening Project Understanding in the middle column, expanding Recent Chat, and 2-step Escape preserve draft & composer
  await reopened.getByTestId('understanding-pill-current').locator('button.kup-bar').click();
  await reopened.getByTestId('project-understanding-view').waitFor();
  assert.equal(await reopened.locator('.composer textarea').count(), 1);
  assert.equal(await resumedEditor.inputValue(), '新一轮仍在这里。');
  await reopened.getByTestId('recent-chat-toggle').click();
  await reopened.getByTestId('recent-chat-log').waitFor();
  await reopened.keyboard.press('Escape');
  assert.equal(await reopened.getByTestId('recent-chat-log').count(), 0);
  await reopened.keyboard.press('Escape');
  await reopened.waitForFunction(() => !document.querySelector('[data-testid="project-understanding-view"]'));
  assert.equal(await resumedEditor.inputValue(), '新一轮仍在这里。');
  if (evidence) await reopened.screenshot({ path:join(evidence,'07-restart-new-answer.png') });
  t.diagnostic(`Chrome ${browser.version()} · actual HTTP server · five simulated model calls, no replay on reload`);
});
