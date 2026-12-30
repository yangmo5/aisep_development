// Deterministic model responses through the real isolated Studio and Kernel.
// The saved project and all clicks below are synthetic, not user approval.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const evidence = resolve(root, 'proposal/evidence/2026-12-30-goal/free-ui');
const dataRoot = join(evidence, 'synthetic-studio');
mkdirSync(dataRoot, { recursive: true });
const archived = JSON.parse(readFileSync(join(evidence, 'live-before/projects/p_20261229_51f530/kernel/fa7e059e-1c57-41fd-af04-c9712cf29637/contract.json'), 'utf8'));
const studio = join(root, 'code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
const { createApp } = await import(pathToFileURL(join(root, 'code/server/index.mjs')));
const { configureTrialBackend } = await import(pathToFileURL(join(root, 'code/server/core/trial-backend-storage.mjs')));
const { deriveFallbackPresentation } = await import(pathToFileURL(join(root, 'code/kernel/dsl/presentation.mjs')));
const { renderPresentationHtml } = await import(pathToFileURL(join(root, 'code/kernel/render/index.mjs')));
const { openKernel } = await import(pathToFileURL(join(root, 'code/kernel/runtime/runtime.mjs')));
const { startTrial } = await import(pathToFileURL(join(root, 'code/kernel/gen/change.mjs')));

const freeText = archived.sources[0].text;
const nativeText = freeText.replace('首屏用可拖动滑尺设定重叠，显示滑尺当前数值，', '');
const changes = '把页面改成纵向布局，保留原有操作和历史。';
const expected = { actors: { alice: { roles: ['user'] }, bob: { roles: ['user'] } }, scenarios: [
  { id: 'actualAndRejected', sources: ['s1'], steps: [
    { actor: 'alice', command: 'calculate', input: { lenA: 10, lenB: 8, overlap: 3 }, expect: { id: 1 } },
    { actor: 'alice', query: 'myHistory', expect: { rows: [{ _id: 1, lenA: 10, lenB: 8, overlap: 3, net: 15 }] } },
    { actor: 'bob', query: 'myHistory', expect: { rows: [] } },
    { actor: 'alice', command: 'calculate', input: { lenA: 1, lenB: 8, overlap: 3 }, expect: { reject: 'GUARD' } },
    { actor: 'alice', query: 'myHistory', expect: { rows: [{ _id: 1, lenA: 10, lenB: 8, overlap: 3, net: 15 }] } },
  ] },
] };
const freeHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>纸带拼接</title><style>
body{font:16px sans-serif;margin:24px}.work{display:grid;grid-template-columns:1fr 1fr;gap:24px}label{display:block;margin:12px 0}button{padding:8px}article{padding:8px;border-bottom:1px solid #bbb}
</style></head><body><h1 id="focus">纸带拼接工作台</h1><main class="work"><section data-aisep-command="calculate">
<label>第一段 <input name="lenA" data-aisep-input="lenA" type="number" value="10"></label>
<label>第二段 <input name="lenB" data-aisep-input="lenB" type="number" value="8"></label>
<label>重叠 <input name="overlap" data-aisep-input="overlap" type="range" min="0" max="20" value="3"><output id="current">3</output></label>
<button type="button" id="calculate">保存计算</button><p role="status" id="feedback"></p></section>
<section><h2>实际历史</h2><div id="history"></div></section></main><script>
const one=s=>document.querySelector(s);const range=one('[name=overlap]');
range.addEventListener('input',()=>one('#current').textContent=range.value);
async function refresh(){const caps=await aisep.caps();one('#calculate').disabled=!caps.commands.some(c=>c.id==='calculate');
const result=await aisep.query('myHistory',{});const history=one('#history');history.replaceChildren();
for(const row of result.rows){const article=document.createElement('article');article.dataset.aisepEntity='TapeSplice';article.dataset.aisepId=row._id;
for(const key of ['lenA','lenB','overlap','net']){const span=document.createElement('span');span.dataset.aisepField=key;span.textContent=String(row[key]);article.append(span,document.createTextNode(' '));}history.append(article);}}
one('#calculate').addEventListener('click',async()=>{const values={lenA:Number(one('[name=lenA]').value),lenB:Number(one('[name=lenB]').value),overlap:Number(range.value)};
try{await aisep.command('calculate',values);await refresh();one('#feedback').textContent='已保存并读取';}catch(error){one('#feedback').textContent='被拒绝：'+error.code;}});
refresh();</script></body></html>`;
const revisedHtml = freeHtml.replace('grid-template-columns:1fr 1fr', 'grid-template-columns:1fr')
  .replace('纸带拼接工作台', '纵向纸带拼接工作台');
const report = { synthetic: true, calls: [], projects: {}, startedAt: new Date().toISOString() };
const save = () => writeFileSync(join(evidence, 'synthetic-studio-result.json'), JSON.stringify(report, null, 2));
let app, browser, page;
try {
  const bundle = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'], bundle: true, outdir: 'assets', write: false,
    minify: true, loader: { '.woff2': 'dataurl' } });
  const assets = new Map(bundle.outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType: item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType: 'text/html; charset=utf-8', body: readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  const modelClient = { async chat(turns) {
    const prompt = turns[0].content;
    const data = JSON.parse(turns.at(-1).content);
    let stage, content;
    if (prompt.includes('判断本轮需求应怎样继续')) { stage = 'triage'; content = { route: 'direct', plan: false, boost: false, reason: 'local' }; }
    else if (data.previousHtml) { stage = 'html-revision'; content = revisedHtml; }
    else if (data.currentPresentation) { stage = 'native-patch'; content = { appPatch: { brandTitle: '纵向工作台' } }; }
    else if (data.basePresentation) { stage = 'native-page'; content = data.previousPresentation
      ? structuredClone(data.previousPresentation) : deriveFallbackPresentation(archived, {});
      if (data.previousPresentation) content.views[0].root.children.reverse(); }
    else if (data.direction && data.contract) { stage = 'html-page'; content = freeHtml; }
    else if (data.sources && data.entities && data.commands && data.queries) { stage = 'expectation'; content = expected; }
    else if (data.previous || data.historyScope?.workingVersion === 'available') { stage = 'change-route'; content = { turn: { view: true } }; }
    else {
      stage = 'cold-contract';
      const text = data.text || freeText;
      const contract = structuredClone(archived);
      contract.sources[0].text = text;
      content = { contract, ...(text.includes('首屏用可拖动滑尺设定重叠') &&
        { uiIntent: { mode: 'html', quote: '首屏用可拖动滑尺设定重叠' } }) };
    }
    report.calls.push({ stage }); save();
    return { content: typeof content === 'string' ? content : JSON.stringify(content), usage: { total_tokens: 1 } };
  } };
  app = createApp({ dataRoot, engine: 'v2', loadEnv: false, newTrialBackend: 'kernel', orchestration: true, modelClient, titleModelClient: null });
  const projects = {};
  for (const mode of ['free', 'native']) {
    const project = app.store.createProject({ title: `隔离纸带 ${mode}` });
    configureTrialBackend(app.store.projectDir(project.id), 'kernel');
    projects[mode] = project.id;
    report.projects[mode] = { id: project.id };
    if (mode === 'native') {
      // createApp intentionally disables the native default for injected
      // clients. Seed the comparison with the same archived contract instead.
      const contract = structuredClone(archived); contract.sources[0].text = nativeText;
      const presentation = deriveFallbackPresentation(contract, {});
      const projectRoot = join(app.store.projectDir(project.id), 'kernel');
      mkdirSync(projectRoot, { recursive: true });
      const filename = join(projectRoot, 'working.sqlite');
      openKernel(contract, { filename }).close();
      startTrial(filename, { contract, extern: {}, presentation,
        html: renderPresentationHtml({ contract, presentation }),
        verification: { aligned: true, sources: contract.sources, scenarios: contract.scenarios,
          passedIds: contract.scenarios.map(scenario => scenario.id), disagreements: [] } });
    }
  }
  await app.listen(); report.port = Number(new URL(app.baseUrl).port); save();
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'] });
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status: 204 });
    return route.continue();
  });
  page = await context.newPage(); page.setDefaultTimeout(15000);
  const writes = [];
  context.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/requirement-space/kernel')) {
      const body = request.postDataJSON(); if (body?.method === 'command') writes.push({ id: body.id, input: body.input });
    }
  });
  async function submit(text) {
    await page.getByRole('textbox', { name: '对话', exact: true }).fill(text);
    const pending = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/requirement-space/conversation'), { timeout: 120000 });
    await page.getByRole('button', { name: '发送', exact: true }).click();
    const response = await pending, body = await response.json();
    return { status: response.status(), code: body.error?.code || body.code || null, turn: body.turn?.status || null };
  }
  async function workbench(id) { return (await (await fetch(`${app.baseUrl}/api/projects/${id}/requirement-space/workbench`)).json()).kernel; }
  for (const mode of ['free', 'native']) {
    const item = report.projects[mode], id = projects[mode];
    await page.goto(`${app.baseUrl}/?project=${id}`);
    item.initial = mode === 'free' ? await submit(freeText) : { seededComparison: true }; save();
    if (mode === 'free') assert.equal(item.initial.status, 200, `initial ${mode}: ${JSON.stringify(item.initial)}`);
    let kernel = await workbench(id);
    assert.ok(kernel.current, `no current ${mode}`);
    item.hasPresentation = Boolean(kernel.current.presentation);
    assert.equal(item.hasPresentation, mode === 'native');
    const frame = page.frameLocator('iframe[data-kernel-frame]');
    if (mode === 'free') {
      await frame.getByRole('heading', { name: '纸带拼接工作台' }).waitFor();
      await frame.locator('input[name=lenA]').fill('10');
      await frame.locator('input[name=lenB]').fill('8');
      await frame.locator('input[name=overlap]').evaluate(el => { el.value = '3'; el.dispatchEvent(new Event('input', { bubbles: true })); });
      await frame.getByRole('button', { name: '保存计算' }).click();
      await frame.getByText('已保存并读取').waitFor();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      const identity = page.getByRole('button', { name: /切换试用身份/ });
      await identity.click();
      await page.getByRole('group', { name: '切换试用身份' }).locator('button[aria-pressed="false"]').first().click();
      await frame.locator('[data-aisep-entity="TapeSplice"]').waitFor({ state: 'hidden' });
      await identity.click();
      await page.getByRole('group', { name: '切换试用身份' }).locator('button[aria-pressed="false"]').first().click();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      item.identityIsolation = true;
      await frame.locator('input[name=lenA]').fill('1');
      await frame.getByRole('button', { name: '保存计算' }).click();
      await frame.getByText('被拒绝：GUARD').waitFor();
      assert.equal(await frame.locator('input[name=lenA]').inputValue(), '1');
      assert.equal(await frame.locator('[data-aisep-entity="TapeSplice"]').count(), 1);
      item.successAndReject = true;
      await page.reload();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      item.refresh = true;
      await page.getByTestId('kernel-select').click();
      await frame.locator('#focus').click();
      const before = writes.length;
      item.pickedChange = await submit('把这个标题改成蓝色。');
      item.pickDidNotWrite = before === writes.length;
      await page.screenshot({ path: join(evidence, 'synthetic-picked.png'), animations: 'disabled' });
      await page.reload();
      await frame.getByRole('heading', { name: '纸带拼接工作台' }).waitFor();
      const writesBeforeLayout = writes.length;
      item.firstLayout = await submit(changes); save();
      assert.equal(item.firstLayout.status, 200);
      await page.getByTestId('kernel-discard').waitFor();
      await frame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      await page.getByText(/以下候选变化的范围尚未核实/).waitFor();
      kernel = await workbench(id);
      assert.equal(kernel.preview.stabilityReceipt.verdict, 'UNKNOWN_SCOPE');
      assert.ok(kernel.preview.stabilityReceipt.actualChanges.some(change => change.key === 'html:markup'));
      await page.reload();
      await page.getByTestId('kernel-discard').waitFor();
      await frame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      item.previewAfterRefresh = true;
      const second = await context.newPage(); second.setDefaultTimeout(15000);
      await second.goto(`${app.baseUrl}/?project=${id}`);
      const otherFrame = second.frameLocator('iframe[data-kernel-frame]');
      await otherFrame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      item.secondStudioPagePreview = true;
      await page.getByTestId('kernel-discard').click();
      await frame.getByRole('heading', { name: '纸带拼接工作台', exact: true }).waitFor();
      await second.reload();
      await otherFrame.getByRole('heading', { name: '纸带拼接工作台', exact: true }).waitFor();
      item.discard = true;
      item.secondLayout = await submit(changes); save();
      assert.equal(item.secondLayout.status, 200);
      await page.getByTestId('kernel-adopt').click();
      await frame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      kernel = await workbench(id);
      assert.equal(kernel.current.stabilityReceipt?.verdict, 'UNKNOWN_SCOPE');
      await page.reload();
      await frame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      kernel = await workbench(id);
      assert.equal(kernel.current.stabilityReceipt?.verdict, 'UNKNOWN_SCOPE');
      item.adoptedReceiptAfterRefresh = kernel.current.stabilityReceipt.verdict;
      await second.reload();
      await otherFrame.getByRole('heading', { name: '纵向纸带拼接工作台' }).waitFor();
      await otherFrame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      await second.close();
      assert.equal(writes.length, writesBeforeLayout);
      item.adoptAndRefresh = true;
      item.noWritesDuringLayoutReview = true;
    } else {
      const form = frame.locator('form[data-aisep-command="calculate"]');
      await form.waitFor();
      await form.locator('[name=lenA]').fill('10');
      await form.locator('[name=lenB]').fill('8');
      await form.locator('[name=overlap]').fill('3');
      await form.locator('button[type=submit]').click();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      await form.locator('[name=lenA]').fill('1');
      await form.locator('[name=lenB]').fill('8');
      await form.locator('[name=overlap]').fill('3');
      await form.locator('button[type=submit]').click();
      await frame.getByRole('status').filter({ hasText: /拒绝|不符合|无法/ }).first().waitFor();
      assert.equal(await form.locator('[name=lenA]').inputValue(), '1');
      assert.equal(await frame.locator('[data-aisep-entity="TapeSplice"]').count(), 1);
      await page.reload();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      item.successRejectAndRefresh = true;
      item.firstLayout = await submit(changes); save();
      await page.getByTestId('kernel-discard').waitFor();
      kernel = await workbench(id);
      assert.ok(kernel.preview?.presentation);
      await page.getByTestId('kernel-discard').click();
      await page.getByTestId('kernel-discard').waitFor({ state: 'hidden' });
      item.discard = true;
      item.secondLayout = await submit(changes); save();
      await page.getByTestId('kernel-adopt').click();
      await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' });
      await page.reload();
      await frame.locator('[data-aisep-entity="TapeSplice"] [data-aisep-field="net"]').getByText('15', { exact: true }).waitFor();
      item.adoptAndRefresh = true;
      item.nativeRendered = true;
    }
    await page.screenshot({ path: join(evidence, `synthetic-${mode}.png`), animations: 'disabled' });
    item.writes = writes.length; save();
  }
  report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify(report));
} catch (error) {
  report.error = { name: error.name, message: error.message, stack: error.stack }; report.finishedAt = new Date().toISOString();
  await page?.screenshot({ path: join(evidence, 'synthetic-failure.png'), animations: 'disabled' }).catch(() => {});
  save(); console.log(JSON.stringify(report)); process.exitCode = 1;
} finally { await browser?.close(); await app?.close(); }
