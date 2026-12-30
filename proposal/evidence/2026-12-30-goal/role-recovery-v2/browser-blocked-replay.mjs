// Real local Studio and Chrome, with archived model responses injected as a
// model stub. All answers are simulated and no acceptance/adoption is sent.
// Read probes use the browser bridge. A script-only write must be rejected by
// the interaction gate; direct Kernel ROLE checks are separate diagnostics.
// Copies the verified L1 database; the original and failed candidate stay put.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../../../code/server/index.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const source = read(join(evidence, '../role-recovery/copy-inspection.json')).copy;
const liveProbe = 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-b0a280ce-20b1-4776-a767-731ef7a98db8';
const liveReview = 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-23415121-a958-4e19-bc5f-8e56d3417c17';
const oldMeter = join(source, 'kernel', '0a8d1f35-9179-4a07-b392-b5a745ddffff', 'raw');
const runId = randomUUID();
const root = resolve('tmp/goal-20261230/role-recovery-v2', `browser-replay-${runId}`);
const projectId = 'p_20261229_758d69';
const dataRoot = join(root, 'data');
const destination = join(dataRoot, 'projects', projectId);
mkdirSync(join(dataRoot, 'projects'), { recursive:true });
cpSync(source, destination, { recursive:true, filter: path => {
  if (lstatSync(path).isSymbolicLink()) throw Error('A project copy must not contain symlinks');
  return !/^\.env(?:\.|$)/iu.test(basename(path)) && !/\.sqlite-(?:wal|shm)$/iu.test(path);
} });

const calls = [], events = [];
const saved = (dir, name) => readFileSync(join(dir, name), 'utf8');
const responses = {
  contract:saved(oldMeter, '01.txt'), expectation:saved(oldMeter, '02.txt'),
  ui:saved(oldMeter, '03.txt'), roleEvidence:saved(join(liveProbe, 'raw'), '01.txt'),
  sourceReview:saved(join(liveReview, 'raw'), '01.txt'),
};
const modelClient = { model:'archived-replay-stub', async chat(turns) {
  const input = JSON.parse(turns.at(-1).content), prompt = turns[0].content;
  const stage = input.kind === 'role-batch-source-review' || input.kind === 'role-command-source-review' ? 'sourceReview'
    : prompt.includes('【保持检查的证据缺口】') ? 'roleEvidence'
    : Array.isArray(input.queries) && Array.isArray(input.sources) ? 'expectation'
    : input.contract ? 'ui' : 'contract';
  const content = responses[stage];
  calls.push({ stage, responseSha256:createHash('sha256').update(content).digest('hex') });
  return { content, finishReason:'stop', usage:{ prompt_tokens:1, completion_tokens:1, total_tokens:2 } };
} };

const studio = resolve('code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const { build } = require('esbuild');
const { chromium } = require('playwright');
let app, browser, page;
const result = { mode:'isolated L1 copy, archived model responses injected, simulated answers; no approval',
  root, projectId, calls, events, started:new Date().toISOString() };
const capture = async name => {
  await page.screenshot({ path:join(evidence, `browser-${name}-${runId.slice(0,8)}.png`) });
  events.push({ name, at:new Date().toISOString() });
};
try {
  app = createApp({ dataRoot, engine:'v2', newTrialBackend:'kernel', loadEnv:false, env:{},
    modelClient, orchestration:true, titleModelClient:null });
  await app.listen({ port:0 });
  result.origin = app.baseUrl;
  const { outputFiles } = await build({ absWorkingDir:studio, entryPoints:['src/main.jsx'], bundle:true,
    platform:'browser', outdir:'assets', write:false, minify:true, loader:{ '.woff2':'dataurl' } });
  const assets = new Map(outputFiles.map(item => ['/assets/' + basename(item.path), {
    contentType:item.path.endsWith('.css') ? 'text/css' : 'application/javascript', body:Buffer.from(item.contents),
  }]));
  assets.set('/', { contentType:'text/html; charset=utf-8', body:readFileSync(join(studio, 'index.html'), 'utf8')
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  browser = await chromium.launch({ channel:'chrome', headless:true,
    args:['--disable-background-networking','--disable-sync'] });
  const context = await browser.newContext({ locale:'zh-CN', viewport:{ width:1440, height:900 }, serviceWorkers:'block' });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== app.baseUrl) return route.abort();
    if (assets.has(url.pathname)) return route.fulfill(assets.get(url.pathname));
    if (url.pathname === '/favicon.ico') return route.fulfill({ status:204 });
    return route.continue();
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('response', response => {
    if (response.url().startsWith(`${app.baseUrl}/api/`) && response.request().method() !== 'GET')
      events.push({ name:'response', path:new URL(response.url()).pathname, status:response.status() });
  });
  await page.goto(`${app.baseUrl}/?project=${projectId}`, { waitUntil:'domcontentloaded' });
  await page.getByRole('button', { name:/试用身份/ }).waitFor();
  const frame = () => page.frames().find(item => item.url().includes('/kernel-frame'));
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some(item => item.src.includes('/kernel-frame')));
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.initial = await frame().evaluate(() => aisep.query('listMessages'));
  assert.equal(result.initial.status, 'ok');
  assert.deepEqual(result.initial.rows.map(row => row._id), [1,2,3]);
  await capture('01-l1-three-records');

  await page.getByRole('button', { name:/试用身份/ }).click();
  await page.getByRole('button', { name:/周宁.*非班级成员/s }).click();
  await page.waitForTimeout(400);
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.outsider = await frame().evaluate(async () => {
    const call = async f => {
      for (let i=0;i<30;i++) {
        try { return await f(); } catch (error) {
          if (error.code!=='UI_NOT_READY' || i===29) return {code:error.code};
          await new Promise(resolve=>setTimeout(resolve,200));
        }
      }
    };
    return { list:await call(() => aisep.query('listMessages')),
      remove:await call(() => aisep.command('deleteMessage', { id:1 })) };
  });
  assert.equal(result.outsider.list.code, 'ROLE');
  assert.equal(result.outsider.remove.code, 'UI_INTERACTION_REQUIRED');
  await capture('02-outsider-denied');
  await page.getByRole('button', { name:/试用身份/ }).click();
  await page.getByRole('button', { name:/陈晨.*班级成员/s }).click();
  await page.waitForTimeout(400);
  await frame().waitForFunction(() => Boolean(window.aisep));
  const baseline = await frame().evaluate(() => aisep.query('listMessages'));
  assert.deepEqual(baseline.rows, result.initial.rows);

  await page.getByRole('button', { name:/只影响新留言，现有 3 条保持当前可见状态/ }).click();
  await page.getByRole('button', { name:'下一题', exact:true }).click();
  await page.getByRole('button', { name:/新增“老师”角色，现有“班级成员”视为学生/ }).click();
  await page.getByRole('button', { name:'下一题', exact:true }).click();
  await page.getByRole('button', { name:/也需要审核，老师可以审核自己的留言/ }).click();
  await capture('03-simulated-answers');
  await page.getByRole('button', { name:'提交回答', exact:true }).click();
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const body = await page.locator('body').innerText();
    if (body.includes('BUSINESS_REGRESSION') || body.includes('这次改稿影响了原有业务行为') ||
        body.includes('独立核对未能') || await page.getByTestId('kernel-adopt').count()) break;
    await page.waitForTimeout(250);
  }
  result.bodyTail = (await page.locator('body').innerText()).slice(-3500);
  result.previewOffered = Boolean(await page.getByTestId('kernel-adopt').count());
  result.after = await frame().evaluate(() => aisep.query('listMessages'));
  result.oldRowsPreserved = JSON.stringify(result.after.rows) === JSON.stringify(baseline.rows);
  await capture('04-result');
  assert.ok(result.bodyTail.includes('这次改稿影响了原有业务行为') || result.bodyTail.includes('独立核对未能'));
  assert.ok(events.some(event => event.path?.endsWith('/conversation') && event.status === 409));
  assert.equal(result.previewOffered, false, 'No candidate may be adopted by this replay');
  assert.equal(result.oldRowsPreserved, true);
  await page.getByRole('button', { name:/试用身份/ }).click();
  await page.getByRole('button', { name:/周宁.*非班级成员/s }).click();
  await page.waitForTimeout(400);
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.outsiderAfter = await frame().evaluate(async () => {
    const call = async f => {
      for (let i=0;i<30;i++) {
        try { return await f(); } catch (error) {
          if (error.code!=='UI_NOT_READY' || i===29) return {code:error.code};
          await new Promise(resolve=>setTimeout(resolve,200));
        }
      }
    };
    return { list:await call(() => aisep.query('listMessages')),
      remove:await call(() => aisep.command('deleteMessage', { id:1 })) };
  });
  assert.equal(result.outsiderAfter.list.code, 'ROLE');
  assert.equal(result.outsiderAfter.remove.code, 'UI_INTERACTION_REQUIRED');
  await capture('05-outsider-after');
  await page.getByRole('button', { name:/试用身份/ }).click();
  await page.getByRole('button', { name:/陈晨.*班级成员/s }).click();
  await page.waitForTimeout(400);
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.afterOutsider = await frame().evaluate(() => aisep.query('listMessages'));
  assert.deepEqual(result.afterOutsider.rows, baseline.rows);
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some(item => item.src.includes('/kernel-frame')));
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.afterRefresh = await frame().evaluate(() => aisep.query('listMessages'));
  assert.deepEqual(result.afterRefresh.rows,baseline.rows);
  await capture('06-refresh-old-records');
  result.completed = true;
} catch (error) {
  result.completed = false;
  result.error = { name:error.name, message:String(error.message).slice(0,1000) };
  if (page) { try { await capture('error'); } catch {} }
  process.exitCode = 1;
} finally {
  result.finished = new Date().toISOString();
  await browser?.close();
  await app?.close();
  writeFileSync(join(evidence, `browser-archived-replay-${runId.slice(0,8)}.json`), JSON.stringify(result, null, 2) + '\n', { flag:'wx' });
  console.log(JSON.stringify(result, null, 2));
}
