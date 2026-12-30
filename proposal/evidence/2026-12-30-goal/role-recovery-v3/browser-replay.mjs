// Real local Studio and Chrome, with archived model responses injected as a
// model stub. All answers are simulated and no acceptance/adoption is sent.
// Read probes use the browser bridge. A script-only write must be rejected by
// the interaction gate; direct Kernel ROLE checks are separate diagnostics.
// Copies the verified L1 database; the original and failed candidate stay put.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../../../../code/server/index.mjs';
import { version } from '../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';

const evidence = dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const source = read(join(evidence, '../role-recovery/copy-inspection.json')).copy;
const liveProbe = 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-b0a280ce-20b1-4776-a767-731ef7a98db8';
const liveReview = 'E:/AISEP_New/tmp/goal-20261230/role-recovery-v2/live-23415121-a958-4e19-bc5f-8e56d3417c17';
const oldMeter = join(source, 'kernel', '0a8d1f35-9179-4a07-b392-b5a745ddffff', 'raw');
const runId = randomUUID();
const root = resolve('tmp/goal-20261230/role-recovery-v3', `browser-replay-${runId}`);
const projectId = 'p_20261229_758d69';
const dataRoot = join(root, 'data');
const destination = join(dataRoot, 'projects', projectId);
mkdirSync(join(dataRoot, 'projects'), { recursive:true });
cpSync(source, destination, { recursive:true, filter: path => {
  if (lstatSync(path).isSymbolicLink()) throw Error('A project copy must not contain symlinks');
  return !/^\.env(?:\.|$)/iu.test(basename(path)) && !/\.sqlite-(?:wal|shm)$/iu.test(path);
} });
// A real SQLite snapshot includes any committed WAL data; the archived source
// remains read-only and the running Studio sees only this new data directory.
const dbCopy=join(destination,'kernel','working.sqlite');
rmSync(dbCopy,{force:true});
{
  using db=new DatabaseSync(join(source,'kernel','working.sqlite'),{readOnly:true,timeout:5000});
  db.prepare('VACUUM INTO ?').run(dbCopy);
}

const calls = [], events = [];
const saved = (dir, name) => readFileSync(join(dir, name), 'utf8');
const responses = {
  contract:saved(oldMeter, '01.txt'), expectation:saved(oldMeter, '02.txt'),
  ui:saved(oldMeter, '03.txt'), roleEvidence:saved(join(liveProbe, 'raw'), '01.txt'),
  sourceReview:process.argv.includes('--review-h7-2')
    ? readFileSync('E:/AISEP_New/tmp/goal-20261230/role-recovery-v3/replay-59746bd8-0e00-4c07-89e9-aced117e36c1/raw/01.txt','utf8')
    : saved(join(liveReview, 'raw'), '01.txt'),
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
  page.on('console', message => { if (message.type()==='error') events.push({name:'console-error',text:message.text().slice(0,300)}); });
  page.on('pageerror', error => events.push({name:'page-error',text:String(error.message).slice(0,300)}));
  page.on('response', response => {
    if (response.url().startsWith(`${app.baseUrl}/api/`) && response.request().method() !== 'GET')
      events.push({ name:'response', path:new URL(response.url()).pathname, status:response.status() });
  });
  await page.goto(`${app.baseUrl}/?project=${projectId}`, { waitUntil:'domcontentloaded' });
  await page.getByRole('button', { name:/试用身份/ }).waitFor();
  const frame = () => page.frames().find(item => item.url().includes('/kernel-frame'));
  const waitForFrame = async previous => {
    for (let attempt=0;attempt<100;attempt++) {
      const current=frame();
      if (current && current!==previous && !current.isDetached()) {
        try {
          await current.waitForFunction(() => Boolean(window.aisep),null,{timeout:1000});
          if (!current.isDetached() && frame()===current) return;
        } catch { /* The old frame can detach while the new identity loads. */ }
      }
      await page.waitForTimeout(100);
    }
    throw Error('The new trial frame did not finish attaching');
  };
  await page.waitForFunction(() => [...document.querySelectorAll('iframe')].some(item => item.src.includes('/kernel-frame')));
  await frame().waitForFunction(() => Boolean(window.aisep));
  result.initial = await frame().evaluate(() => aisep.query('listMessages'));
  assert.equal(result.initial.status, 'ok');
  assert.deepEqual(result.initial.rows.map(row => row._id), [1,2,3]);
  await frame().getByText('大家好', {exact:true}).waitFor({timeout:20000});
  try { await page.getByTestId('kernel-frame-loading').waitFor({state:'hidden',timeout:15000}); }
  catch { events.push({name:'frame-loading-timeout',at:new Date().toISOString()}); }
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
  await page.getByTestId('kernel-frame-loading').waitFor({state:'hidden',timeout:15000});
  await capture('06-refresh-old-records');
  if (process.argv.includes('--inspect-actions')) {
    await frame().getByRole('button',{name:'发布留言',exact:true}).click();
    await page.waitForTimeout(300);
    result.visibleForm=await frame().evaluate(()=>({
      fields:[...document.querySelectorAll('input,textarea,select')].filter(e=>e.getClientRects().length).map(e=>({
        tag:e.tagName,name:e.name,placeholder:e.placeholder,type:e.type,required:e.required})),
      buttons:[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length).map(e=>e.textContent.trim()),
    }));
    await capture('07-old-form');
    if (process.argv.includes('--exercise-l1')) {
      // Only the isolated L1 copy is mutated, through the actual rendered form.
      // The three original records are never edited or deleted.
      const sample = `H7 隔离浏览器复验 ${runId.slice(0,8)}`;
      await frame().locator('textarea[name="content"]').fill(sample);
      await frame().getByRole('button',{name:'发布留言',exact:true}).last().click();
      await frame().getByText(sample,{exact:true}).waitFor({timeout:15000});
      result.l1Created = await frame().evaluate(() => aisep.query('listMessages'));
      const created = result.l1Created.rows.filter(row=>row.content===sample);
      assert.equal(created.length,1);
      assert.deepEqual(result.l1Created.rows.filter(row=>row._id<=3),baseline.rows);
      result.l1CreatedId=created[0]._id;
      await capture('08-l1-created');
      await page.getByRole('button',{name:/试用身份/}).click();
      result.l1MemberChoices = await page.getByRole('button',{name:/班级成员/}).allTextContents();
      await capture('09-l1-identity-choices');
      const previousOtherFrame=frame();
      await page.getByRole('button',{name:/林夏.*班级成员/s}).click();
      await waitForFrame(previousOtherFrame);
      await frame().getByText(sample,{exact:true}).waitFor({timeout:15000});
      result.l1OtherRead = await frame().evaluate(() => aisep.query('listMessages'));
      assert.equal(result.l1OtherRead.rows.filter(row=>row.content===sample).length,1);
      assert.deepEqual(result.l1OtherRead.rows.filter(row=>row._id<=3),baseline.rows);
      await capture('10-l1-other-reads');
      result.l1OtherRow = await frame().getByText(sample,{exact:true}).evaluate(node=>({
        row:node.closest('tr')?.outerHTML?.slice(0,4000) ?? null,
        parent:node.parentElement?.outerHTML?.slice(0,4000) ?? null,
      }));
      const row = frame().getByRole('row').filter({hasText:sample});
      if (await row.count() && await row.getByRole('button',{name:'详情',exact:true}).count()) {
        await row.getByRole('button',{name:'详情',exact:true}).click();
        result.l1OtherDetailButtons = await frame().getByRole('button').allTextContents();
        result.l1OtherCanDeleteSample = await row.getByRole('button',{name:'删除留言',exact:true}).count() > 0;
        assert.equal(result.l1OtherCanDeleteSample,false);
        await capture('11-l1-other-detail');
      }
      // Separate backend diagnostic: the actual UI did not offer this action
      // to the other member. Test the guard on the same isolated copy without
      // pretending that a browser interaction dispatched the command.
      {
        const workingFile=join(destination,'kernel','working.sqlite');
        const current=version(workingFile);
        using kernel=openKernel(current.contract,{filename:workingFile});
        assert.ok(['member-1','member-2'].includes(created[0]._createdBy));
        const otherId=created[0]._createdBy==='member-1' ? 'member-2' : 'member-1';
        result.l1OtherDirectGuard=kernel.command('deleteMessage',
          {id:otherId,roles:['member']},{id:created[0]._id});
        assert.equal(result.l1OtherDirectGuard.code,'GUARD');
        const reread=kernel.query('listMessages',{id:otherId,roles:['member']},{});
        assert.equal(reread.rows.filter(item=>item._id===created[0]._id).length,1);
        result.l1OtherGuardReadback={status:reread.status,createdStillPresent:true,count:reread.rows.length};
      }
      await page.getByRole('button',{name:/试用身份/}).click();
      const previousOwnFrame=frame();
      await page.getByRole('button',{name:/陈晨.*班级成员/s}).click();
      await waitForFrame(previousOwnFrame);
      await frame().getByText(sample,{exact:true}).waitFor({timeout:15000});
      const ownRow=frame().getByRole('row').filter({hasText:sample});
      result.l1OwnRowButtons=await ownRow.getByRole('button').allTextContents();
      await capture('12-l1-own-row');
      const remove=ownRow.getByRole('button',{name:'删除留言',exact:true});
      if (await remove.count()===1) {
        page.once('dialog',dialog=>dialog.accept());
        await remove.click();
        await frame().getByText(sample,{exact:true}).waitFor({state:'hidden',timeout:15000});
        result.l1AfterOwnDelete=await frame().evaluate(() => aisep.query('listMessages'));
        assert.deepEqual(result.l1AfterOwnDelete.rows,baseline.rows);
        await capture('13-l1-own-delete');
      }
    }
  }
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
