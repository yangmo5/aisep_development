import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { createApp } from '../../../../code/agent-v1/server/index.mjs';
import { startTrial, version } from '../../../../code/kernel/gen/change.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { archived, fieldRequest, layoutRequest, loadSnapshot, read, root, repo, save, sha } from './cases.mjs';
import { control, input } from './browser-cases.mjs';

const [run = 'candidate-design', source = run, client] = process.argv.slice(2);
assert.match(run, /^[a-z0-9-]+$/u);
assert.ok(['archive', 'design', 'models', 'candidate-design', 'candidate-model', 'continuity'].includes(source));
const archive = source === 'archive';
const continuity = source === 'continuity';
const out = join(root, 'studio', run);
mkdirSync(join(root, 'studio'), { recursive:true });
mkdirSync(out);
const dist = client ?? join(repo, 'code/studio-prototype/dist/client');
const contentTypes = { '.css':'text/css', '.html':'text/html', '.js':'text/javascript', '.woff2':'font/woff2', '.svg':'image/svg+xml' };
const assets = new Map(readdirSync(dist, { recursive:true, withFileTypes:true }).filter(item => item.isFile()).map(item => {
  const path = join(item.parentPath,item.name);
  return ['/' + relative(dist,path).replaceAll('\\','/'), { path, type:contentTypes[extname(path)] ?? 'application/octet-stream' }];
}));
const parent = realpathSync(tmpdir());
const dataRoot = mkdtempSync(join(parent, 'aisep-studio-visual-'));
const { chromium } = createRequire(join(repo, 'code/package.json'))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const responses = [];
const calls = [];
let requestedCalls = 0;
const fixedClient = { async chat(messages) {
  requestedCalls++;
  const reply = responses.shift();
  assert.ok(reply, 'Unexpected model call');
  const data = JSON.parse(messages.at(-1).content);
  assert.equal(data.text ?? data.request ?? data.sources.at(-1).text, reply.request);
  if (reply.base) assert.equal(sha(data.previousHtml), sha(reply.base));
  calls.push({ stage:reply.stage, request:reply.request, previousHtml:reply.base && sha(data.previousHtml) });
  const content = typeof reply.value === 'function' ? reply.value(data) : reply.value;
  return { content:typeof content === 'string' ? content : JSON.stringify(content),
    usage:{ prompt_tokens:1, completion_tokens:1, total_tokens:2 } };
} };
const app = createApp({ dataRoot, engine:'v2', loadEnv:false, localWorkspaceConfig:false, newTrialBackend:'kernel',
  modelClient:fixedClient });
const server = createServer((req,res) => {
  const { pathname } = new URL(req.url, 'http://127.0.0.1');
  if (pathname.startsWith('/api/')) {
    Promise.resolve(app.handle(req,res)).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    return;
  }
  const asset = assets.get(pathname === '/' ? '/index.html' : pathname);
  if (!asset) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type':asset.type });
  res.end(readFileSync(asset.path));
});

const config = {
  score:{ title:'乒乓球记分', role:'scorer', entity:'Game', key:1, query:'currentGame', action:'scoreLeft' },
  expense:{ title:'报销本', role:'colleague', entity:'claim', key:2, query:'myClaims', action:'submitClaim' },
  booking:{ title:'共享仪器预约', role:'lab_member', entity:'booking', key:2, query:'instrumentBookings', action:'bookInstrument' },
};

function seed(kernel, id, identity) {
  function write(name, values) { assert.equal(kernel.command(name,identity,values).status, 'ok'); }
  if (id === 'expense') {
    write('submitClaim', { reason:'统计培训', amount:300 });
  } else {
    write('registerInstrument', { name:'离心机 A' });
    write('registerInstrument', { name:'显微镜 B' });
    write('bookInstrument', { instrument:1, startTime:'2026-12-24T01:00:00.000Z',endTime:'2026-12-24T02:00:00.000Z' });
  }
}

async function install(base, id, viewport) {
  const info = config[id];
  const variant = { score:'score', expense:'expense-field', booking:'booking-redraw' }[id];
  const runSource = source === 'models' ? (id === 'score' ? 'first' : 'revision') : source;
  const item = archive || continuity ? archived(id) : source.startsWith('candidate-')
    ? loadSnapshot(join(root, 'candidates', `${id === 'expense' && source === 'candidate-model' ? 'expense-note' : id}-${source.slice(10)}`))
    : loadSnapshot(join(root, 'runs', runSource, variant, 'snapshot'));
  const response = await fetch(`${base}/api/projects`, { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({ title:info.title, titleSource:'user' }) });
  assert.equal(response.status, 200);
  const { project } = await response.json();
  assert.equal(project.trialBackend, 'kernel');
  const folder = join(app.store.projectDir(project.id), 'kernel');
  mkdirSync(folder, { recursive:true });
  const filename = join(folder, 'working.sqlite');
  const identity = { id:`${info.role}-1`, roles:[info.role] };
  {
    using kernel = openKernel(item.contract, { filename });
    if (id === 'score') {
      assert.equal(kernel.command('scoreLeftStart', identity, {}).status, 'ok');
      for (let value=1; value<=10; value++) {
        assert.equal(kernel.command('scoreRight', identity, { id:1 }).status, 'ok');
        assert.equal(kernel.command('scoreLeft', identity, { id:1 }).status, 'ok');
      }
    } else seed(kernel, id, identity);
  }
  startTrial(filename, item);
  return { item, info, filename, identity, project, viewport };
}

async function exercise(browser, base, id, viewport) {
  const entry = await install(base, id, viewport);
  const context = await browser.newContext({ viewport, locale:'zh-CN', timezoneId:'Asia/Shanghai', reducedMotion:'reduce' });
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [], writes = [], transport = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', line => {
    if (/content security policy/iu.test(line.text())) errors.push(line.text().replace(/'sha256-[^']+'/gu, "'sha256-…'"));
  });
  page.on('response', response => {
    const name = new URL(response.url()).pathname.split('/').pop();
    if (['workbench', 'conversation', 'kernel-frame'].includes(name)) transport.push([name, response.status()]);
  });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  try {
    await page.goto(`${base}/?project=${entry.project.id}`);
    await page.locator('iframe[data-kernel-frame]').waitFor();
    const action = control(frame, entry.info.action).first();
    await action.waitFor();
    if (id === 'expense') {
      await input(frame,'reason').fill('实验材料');
      await input(frame,'amount').fill('200');
      if (!archive) await input(frame,'note').fill('部门采购');
    } else if (id === 'booking') {
      await input(frame,'startTime').fill('2026-12-24T10:00');
      await input(frame,'endTime').fill('2026-12-24T11:00');
    }
    const response = page.waitForResponse(response => {
      if (!new URL(response.url()).pathname.endsWith('/kernel') || response.request().method() !== 'POST') return false;
      const data = response.request().postDataJSON();
      return data.method === 'command' && data.id === entry.info.action;
    });
    await action.click();
    const received = await response;
    writes.push(received.status());
    assert.equal(received.status(), 200);
    const row = frame.locator(`[data-aisep-entity="${entry.info.entity}"][data-aisep-id="${entry.info.key}"]:visible`);
    await row.waitFor();
    const expected = id === 'score' ? 12 : entry.info.key;
    if (id === 'score') await row.locator('[data-aisep-field="scoreLeft"]').filter({ hasText:'12' }).waitFor();
    using kernel = openKernel(entry.item.contract, { filename:entry.filename });
    const params = id === 'booking' ? { instrument:1 } : {};
    const saved = kernel.query(entry.info.query, entry.identity, params).rows;
    assert.equal(id === 'score' ? saved[0].scoreLeft : saved.at(-1)._id, expected);
    const image = `${id}-${viewport.width}.png`;
    const viewportWidth = await frame.locator('body').evaluate(() => innerWidth);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path:join(out,image), animations:'disabled' });
    return { id, viewport, viewportWidth, image, writes, errors, transport, saved, html:sha(entry.item.html) };
  } catch (error) {
    const image = `${id}-${viewport.width}-failed.png`;
    await page.screenshot({ path:join(out,image), animations:'disabled', timeout:2000 }).catch(() => {});
    return { id, viewport, error:error.message.replaceAll(dataRoot,'<scratch>'), errors, transport, image,
      text:await page.locator('body').innerText({ timeout:1000 }).then(text => text.slice(0, 800), () => '') };
  } finally { await context.close(); }
}

function expenseChecks(source) {
  const colleague = { id:'colleague-1', roles:['colleague'] };
  const other = { id:'colleague-2', roles:['colleague'] };
  const manager = { id:'manager-1', roles:['manager'] };
  const record = { _id:1, reason:'待批测试单', amount:300, status:'pending', note:'只在授权范围内显示' };
  return { scenarios:[{ id:'optionalNote', sources:[source], steps:[
    { actor:colleague, command:'submitClaim', input:{ reason:record.reason, amount:record.amount, note:record.note }, expect:{ status:'ok', id:1 } },
    { actor:colleague, query:'myClaims', expect:{ status:'ok', rows:[record] } },
    { actor:other, query:'myClaims', id:1, expect:{ status:'ok', rows:[] } },
    { actor:manager, query:'pendingApprovals', expect:{ status:'ok', rows:[{ ...record, _createdBy:colleague.id }] } },
    { actor:manager, command:'approveClaim', input:{ claimId:1 }, expect:{ status:'ok', id:1 } },
    { actor:colleague, query:'myClaims', expect:{ status:'ok', rows:[{ ...record, status:'approved' }] } },
    { actor:manager, query:'pendingApprovals', expect:{ status:'ok', rows:[] } },
  ] }] };
}

async function exerciseContinuity(browser, base) {
  const viewport = {width:1440,height:900};
  const { project, filename, identity } = await install(base, 'expense', viewport);
  const projectRoot = app.store.projectDir(project.id);
  const layout = loadSnapshot(join(root, 'candidates', 'expense-layout-model'));
  const field = loadSnapshot(join(root, 'candidates', 'expense-note-model'));
  const patch = id => read(join(root, 'runs', 'revision', id, 'raw/01.txt'));
  responses.push(
    { stage:'contract', request:layoutRequest, value:{ feedback:'appearance' } },
    { stage:'ui', request:layoutRequest, base:archived('expense').html, value:patch('expense-layout') },
    { stage:'contract', request:fieldRequest, value:{ contract:field.contract, labels:field.labels, design:field.design } },
    { stage:'expectation', request:fieldRequest, value:data => expenseChecks(data.sources.find(s => s.text === fieldRequest).id) },
    { stage:'ui', request:fieldRequest, base:layout.html, value:patch('expense-field') },
  );
  const context = await browser.newContext({ viewport, locale:'zh-CN', timezoneId:'Asia/Shanghai', reducedMotion:'reduce' });
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', line => { if (/content security policy/iu.test(line.text())) errors.push('CSP'); });
  const frame = page.frameLocator('iframe[data-kernel-frame]');
  const action = control(frame, 'submitClaim').first();
  const endpoint = `${base}/api/projects/${project.id}/requirement-space`;
  const liveRow = id => frame.locator(`[data-aisep-entity="claim"][data-aisep-id="${id}"]:visible`);
  const workbench = () => fetch(endpoint + '/workbench').then(response => response.json());
  const shot = name => page.screenshot({ path:join(out,`${name}.png`), animations:'disabled' });
  const dimensions = async () => {
    const relativeBox = el => el.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
    return { amount:await relativeBox(input(frame,'amount')), submit:await relativeBox(action) };
  };
  function nextPost(path, kind) {
    return page.waitForResponse(response => response.url() === endpoint + path &&
      response.request().method() === 'POST' &&
      (kind === undefined || response.request().postDataJSON().method === kind),
    { timeout:path === '/conversation' ? 120000 : 12000 });
  }
  async function send(text) {
    const response = nextPost('/conversation');
    await page.getByRole('textbox', {name:'对话'}).fill(text);
    await page.getByRole('button', {name:'发送', exact:true}).click();
    const received = await response;
    const data = await received.json();
    assert.equal(received.status(), 200, JSON.stringify({ error:data.error, message:data.message, status:data.turn?.status }));
    assert.equal(data.turn?.status, 'note');
    return data.turn;
  }
  try {
    await page.goto(`${base}/?project=${project.id}`);
    await action.waitFor();
    await liveRow(1).waitFor();
    await shot('01-working');
    const current = (await workbench()).kernel;
    const first = await send(layoutRequest);
    const adopt = page.getByRole('button',{ name:'采用', exact:true });
    await adopt.waitFor();
    const before = await dimensions();
    assert.ok(before.amount.x < before.submit.x && before.amount.y === before.submit.y);
    await input(frame,'reason').fill('仅存在预览的试单');
    await input(frame,'amount').fill('120');
    const written = nextPost('/kernel','command');
    await action.click();
    assert.equal((await written).status(), 200);
    await liveRow(2).waitFor();
    await shot('02-layout-preview');
    const second = await send(fieldRequest);
    await input(frame,'note').waitFor();
    await liveRow(2).waitFor();
    assert.deepEqual(await dimensions(), before);
    const note = await input(frame,'note').evaluate(node => node.getBoundingClientRect().y);
    assert.ok(note > before.submit.y + before.submit.height);
    const pending = (await workbench()).kernel;
    assert.equal(pending.preview.stepCount, 2);
    assert.equal(pending.preview.parentRequestId, first.requestId);
    assert.equal(pending.current.number, current.current.number);
    await shot('03-field-preview');
    const accepted = nextPost('/kernel','adopt');
    await adopt.click();
    assert.equal((await accepted).status(), 200);
    await adopt.waitFor({ state:'hidden' });
    await input(frame,'note').waitFor();
    await liveRow(1).waitFor();
    assert.equal(await liveRow(2).count(),0);
    assert.deepEqual(await dimensions(), before);
    const stored = version(filename);
    const rows = (() => {
      using kernel = openKernel(stored.contract, { filename });
      return kernel.query('myClaims', identity).rows;
    })();
    assert.deepEqual(rows, [{ _id:1, reason:'统计培训', amount:300, status:'pending', note:null }]);
    assert.equal(stored.number, 2);
    assert.equal(stored.html, field.html);
    assert.equal(responses.length,0);
    assert.deepEqual(errors,[]);
    await shot('04-adopted');
    return { viewport, frameWidth:await frame.locator('body').evaluate(() => innerWidth), requests:[first.requestId,second.requestId],
      controls:before, noteY:note, adopted:stored.number, rows, html:sha(stored.html), errors };
  } catch (error) {
    await shot('failed').catch(() => {});
    const requests = join(projectRoot, 'kernel');
    const failures = (() => {
      try { return readdirSync(requests, { recursive:true }).filter(name => /(?:failure[^/\\]*|comparison-1)\.json$/u.test(name))
        .map(name => {
          const { failure, diagnostics, disagreements, rule, step } = JSON.parse(read(join(requests,name)));
          return { file:name.split(/[\\/]/u).at(-1), failure, diagnostics, disagreements, rule, step };
        }); }
      catch { return []; }
    })();
    return { viewport, error:error.message.replaceAll(dataRoot,'<scratch>'), errors, failures };
  } finally { await context.close(); }
}

let browser;
const results = [];
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless:true, executablePath });
  if (continuity) {
    results.push(await exerciseContinuity(browser, base));
  } else {
    for (const [width, height] of [[1280,800],[1440,900]]) {
      for (const id of Object.keys(config)) {
        try { results.push(await exercise(browser,base,id,{ width,height })); }
        catch (error) { results.push({ id,width,error:error.message.replaceAll(dataRoot,'<scratch>') }); }
      }
    }
    assert.equal(requestedCalls,0);
  }
} finally {
  await browser?.close();
  await app.close();
  if (server.listening) await new Promise(done => server.close(done));
  assert.match(relative(parent,realpathSync(dataRoot)), /^aisep-studio-visual-[a-z0-9]+$/iu);
  rmSync(dataRoot, { recursive:true });
  save(join(out, 'result.json'), { mode:'isolated React Studio', source, modelCalls:0, fixedCalls:requestedCalls,
    ...(continuity && { replayCalls:calls }), results });
}
console.log(JSON.stringify(results.map(({ id,viewport,width,viewportWidth,frameWidth,adopted,image,error,errors }) => ({
  id, width:viewport?.width ?? width, viewportWidth:viewportWidth ?? frameWidth, adopted, image, error, errors,
}))));
if (results.some(result => result.error || result.errors.length)) process.exitCode = 1;
