import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { createApp } from '../../../../code/agent-v1/server/index.mjs';
import { startTrial, version } from '../../../../code/kernel/gen/change.mjs';
import { replay } from '../../../../code/kernel/runtime/replay.mjs';
import { openKernel } from '../../../../code/kernel/runtime/runtime.mjs';
import { trialPeople } from '../../../../code/studio-prototype/src/trial-people.mjs';
import { feedback, feedbackReplies, fixedTime, lab, labEdit, labPage, tool, toolReplies } from './cases.mjs';

const studio = resolve(import.meta.dirname, '../../../../code/studio-prototype');
const require = createRequire(join(studio, 'package.json'));
const hash = value => createHash('sha256').update(value).digest('hex');

async function serve(dataRoot, port) {
  const { build } = require('esbuild');
  const { outputFiles } = await build({ absWorkingDir: studio, entryPoints: ['src/main.jsx'],
    outdir: 'assets', bundle: true, write: false, jsx: 'automatic', loader: { '.woff2': 'dataurl' } });
  const assets = new Map(outputFiles.map(file => ['/assets/' + basename(file.path), {
    type: file.path.endsWith('.css') ? 'text/css' : 'application/javascript', body: file.contents,
  }]));
  assets.set('/', { type: 'text/html; charset=utf-8', body: (await readFile(join(studio, 'index.html'), 'utf8'))
    .replace('</head>', '<link rel="stylesheet" href="/assets/main.css"></head>').replace('/src/main.jsx', '/assets/main.js') });
  const waiting = new Map();
  const app = createApp({ dataRoot, loadEnv: false, newTrialBackend: 'kernel', kernelAuthoring: 'rdl',
    modelName: 'fixed-continuity', enableTitleGeneration: false, localWorkspaceConfig: false,
    harnessConfig: { enabled: false }, modelClient: {
      async chat(messages) {
        const id = randomUUID();
        const response = Promise.withResolvers();
        waiting.set(id, response);
        process.send({ type: 'model', id, input: JSON.parse(messages.at(-1).content) });
        return response.promise;
      },
    } });
  const [handle] = app.server.listeners('request');
  app.server.removeListener('request', handle);
  app.server.on('request', (req, res) => {
    const asset = assets.get(new URL(req.url, 'http://127.0.0.1').pathname);
    if (!asset) return handle(req, res);
    res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
    res.end(asset.body);
  });
  process.on('message', async ({ type, id, reply, error }) => {
    if (type === 'stop') {
      await app.close();
      process.disconnect();
      return;
    }
    const pending = waiting.get(id);
    if (error) pending.reject(new Error(error));
    else pending.resolve({ content: typeof reply === 'string' ? reply : JSON.stringify(reply), usage: { total_tokens: 10 } });
    waiting.delete(id);
  });
  const boundPort = await app.listen({ host: '127.0.0.1', port });
  process.send({ type: 'ready', port: boundPort });
}

const frame = page => page.frameLocator('iframe[data-kernel-frame]');
const row = (page, entity, id) => frame(page).locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const editor = page => page.locator('.composer textarea');
const appearance = page => [['contract', { feedback: 'appearance' }], ['ui', page]];
const business = ([contract, proof, page]) => [['contract', contract], ['expectation', proof], ['ui', page]];
const css = (page, rule) => page.replace('<style>', `<style>\n${rule}`);
const waitValue = (locator, expected) => locator.evaluate((el, expected) => new Promise((ok, reject) => {
  const end = performance.now() + 2300;
  const poll = () => el.value === expected ? ok(el.value) : performance.now() < end
    ? requestAnimationFrame(poll) : reject(new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(el.value)}`));
  poll();
}), expected);

async function isolate(browser, log) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'aisep-continuity-'));
  // Give the server only the platform variables needed for Node, Chrome and esbuild.
  const platform = /^(SystemRoot|windir|SystemDrive|Path|TEMP|TMP|LOCALAPPDATA|USERPROFILE|CHROME_PATH)$/iu;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => platform.test(key)));
  const contexts = [], queue = [];
  let worker, port, origin;
  async function start() {
    const process = worker = fork(import.meta.filename, ['--serve', dataRoot, String(port ?? 0)], { env, silent: true });
    await new Promise((ready, reject) => {
      process.on('error', reject);
      process.on('exit', code => reject(new Error(`Fixture server exited (${code})`)));
      process.on('message', async message => {
        if (message.type === 'fatal') return reject(new Error(message.error));
        if (message.type === 'ready') {
          port = message.port;
          origin = `http://127.0.0.1:${port}`;
          log.processes.push(process.pid);
          ready();
          return;
        }
        const { id, input } = message;
        const stage = input.sources ? 'expectation' : input.contract ? 'ui' : 'contract';
        const { previousHtml, request, text, failure } = input;
        const call = { stage, text: text ?? request, previousHtmlHash: previousHtml && hash(previousHtml),
          previousKeptLayout: previousHtml?.includes('#bookBtn{min-height:54px}'), failure: failure?.code };
        log.calls.push(call);
        try {
          const [next, response] = queue.shift() ?? [];
          assert.equal(stage, next, `Unexpected fixed response request for ${stage}`);
          const reply = typeof response === 'function' ? response(input) : response;
          process.send({ type: 'model-reply', id, reply });
        } catch (error) {
          call.error = error.message;
          process.send({ type: 'model-reply', id, error: error.message });
        }
      });
    });
  }
  async function stop() {
    if (!worker || worker.exitCode !== null) return;
    const exit = once(worker, 'exit');
    worker.send({ type: 'stop' });
    await exit;
  }
  async function cleanup() {
    for (const context of contexts) await context.close();
    await stop();
    await rm(dataRoot, { recursive: true, force: true });
  }
  try { await start(); }
  catch (error) { await cleanup(); throw error; }
  async function http(path, body) {
    const response = await fetch(origin + path, body && { method: 'POST',
      headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  }
  async function project(title) {
    const result = await http('/api/projects', { title });
    assert.equal(result.status, 200);
    const { id, trialBackend } = result.body.project;
    assert.equal(trialBackend, 'kernel');
    return { id, path: `/api/projects/${id}/requirement-space`, url: `${origin}/?project=${id}`,
      kernel: join(dataRoot, 'projects', id, 'kernel') };
  }
  async function open(project) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN',
      timezoneId: 'UTC', serviceWorkers: 'block' });
    contexts.push(context);
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(9000);
    page.on('pageerror', error => log.pageErrors.push(error.message));
    assert.equal((await page.goto(project.url)).status(), 200);
    await editor(page).waitFor();
    return page;
  }
  return { log, queue, project, open, http, async restart(whileStopped) { await stop(); await whileStopped?.(); await start(); }, cleanup };
}

async function state(f, p) {
  const { status, body } = await f.http(p.path + '/workbench');
  assert.equal(status, 200);
  return body.kernel;
}
function stamp(k) {
  return { working: k.working, current: k.current?.request, history: k.history.map(item => item.request),
    preview: k.preview?.request, parent: k.preview?.parentRequestId, steps: k.preview?.stepCount, session: k.session };
}
function observe(f, label, value) { f.log.observations.push({ label, ...value }); }
function issue(f, label, actual) { f.log.failures.push({ label, ...actual }); }

async function posted(f, p, page, endpoint, trigger, match = () => true) {
  const [response] = await Promise.all([page.waitForResponse(response => {
    const request = response.request();
    return new URL(request.url()).pathname === p.path + endpoint && request.method() === 'POST' && match(request.postDataJSON());
  }, { timeout: endpoint === '/kernel' ? 25000 : 150000 }), trigger()]);
  const request = response.request().postDataJSON();
  const body = await response.json();
  const result = { status: response.status(), request, body };
  f.log.posts.push({ endpoint, request, status: result.status, error: body.error ?? body.code,
    result: endpoint === '/conversation' && body.turn ? { status: body.turn.status, work: body.turn.result.trialWork,
      preservation: body.turn.result.preservation, preview: body.turn.result.preview } : body.id });
  return result;
}

async function send(f, p, page, text, responses) {
  assert.equal(f.queue.length, 0);
  f.queue.push(...responses);
  await editor(page).fill(text);
  const result = await posted(f, p, page, '/conversation', () => button(page, '发送').click());
  // A denied candidate must stop before the provided rendering reply is used.
  if (result.status === 409 && result.body.error === 'BUSINESS_REGRESSION') {
    assert.deepEqual(f.queue.map(item => item[0]), ['ui']);
    f.queue.pop();
  }
  assert.equal(f.queue.length, 0, `Unconsumed fixed responses, ${result.status} ${result.body.error}`);
  return result;
}
async function step(f, p, page, text, responses, count) {
  const before = await state(f, p);
  const result = await send(f, p, page, text, responses);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.request.previewRequestId, before.preview?.request);
  if (count) await page.locator('.kw-preview-steps').getByText(`${count} 步`, { exact: true }).waitFor();
  const after = await state(f, p);
  if (count) {
    assert.equal(after.preview.stepCount, count);
    assert.equal(after.preview.canUndo, true);
    assert.equal(after.preview.parentRequestId, before.preview?.request);
    assert.equal(after.preview.request, result.request.requestId);
    assert.deepEqual(after.working, before.working);
  }
  observe(f, text, stamp(after));
  return after;
}
async function change(f, p, page, method, status = 200) {
  const result = await posted(f, p, page, '/kernel', () => page.getByTestId('kernel-' + method).click(), body => body.method === method);
  assert.equal(result.status, status, JSON.stringify(result.body));
  if (method === 'adopt' && status === 200) await page.getByTestId('kernel-adopt').waitFor({ state: 'hidden' });
  return result;
}
async function identity(f, p, page, id) {
  const kernel = await state(f, p);
  const { name } = trialPeople(kernel, true).find(person => person.id === id);
  if (await page.getByTestId('kernel-actor').inputValue() !== id) {
    await page.locator('.k-people > button').click();
    await page.locator('.k-people .dropdown button').filter({ hasText: name }).click();
    await waitValue(page.getByTestId('kernel-actor'), id);
  }
}
async function read(f, p, actor, id, input = {}) {
  const { session } = await state(f, p);
  const result = await f.http(p.path + '/kernel', { method: 'query', session, actor, id, input });
  assert.equal(result.status, 200);
  return result.body;
}
async function command(f, p, page, control, actor, id, expected, input = {}) {
  const trigger = typeof control==='function' ? control : () => control.click();
  const result = await posted(f, p, page, '/kernel', trigger, body => body.method === 'command');
  assert.equal(result.status, 200);
  assert.deepEqual([result.request.actor, result.request.id], [actor, id]);
  assert.equal(result.body.code ?? result.body.status, expected);
  for (const [field, value] of Object.entries(input)) assert.equal(result.request.input[field], value);
  return result.body;
}
async function dsl(f, p, page, id, important) {
  const before = await state(f, p);
  const calls = f.log.calls.length;
  if (!await page.getByRole('tab', { name: 'DSL', exact: true }).count()) await button(page, '开发者版').click();
  await page.getByRole('tab', { name: 'DSL', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: 'DSL' });
  await panel.getByRole('button', { name: '条件与结果', exact: true }).click();
  const rule = panel.getByRole('combobox', { name: '查看的规则' });
  const displayed = before.preview ?? before.current;
  const path = ['commands', 'queries', 'invariants'].map(group => `/${group}/${displayed.contract[group].findIndex(op => op.id === id)}`)
    .find(value => !value.endsWith('/-1'));
  await rule.selectOption(path);
  await panel.getByRole('button', { name: '定位源码', exact: true }).first().click();
  const source = panel.locator('.kr-source');
  await source.getByText(`"${id}"`, { exact: false }).first().waitFor();
  const showAll = panel.getByRole('button', { name: '查看完整源码' });
  if (await showAll.count()) await showAll.click();
  const lines = await source.locator('.kr-code-line[data-selected] code').allTextContents();
  assert.ok(lines.some(line => line.includes(important)), `Selected DSL rule missing ${important}`);
  await page.getByRole('tab', { name: '原型', exact: true }).click();
  assert.equal(f.log.calls.length, calls);
  assert.deepEqual(stamp(await state(f, p)), stamp(before));
  observe(f, '开发者 DSL 往返', { rule: id, important, request: displayed.request });
}

async function blocked(f, p, page, text, replies, verifyUnexpected) {
  const before = await state(f, p);
  const result = await send(f, p, page, text, replies);
  if (result.status === 200) {
    await page.locator('.kw-preview-steps').waitFor();
    const exposed = await verifyUnexpected();
    issue(f, '候选应当被业务保持门禁拒绝', { result: result.status, request: result.request.requestId, ...exposed });
    await change(f, p, page, before.preview ? 'undo' : 'discard');
    await page.getByTestId('kernel-undo').waitFor({ state: before.preview ? 'visible' : 'hidden' });
  } else {
    assert.deepEqual([result.status, result.body.error], [409, 'BUSINESS_REGRESSION']);
    assert.deepEqual(stamp(await state(f, p)), stamp(before));
    const diagnostics = await Promise.all((await readdir(p.kernel)).map(async name => {
      try { return JSON.parse(await readFile(join(p.kernel, name, 'preservation-failure.json'), 'utf8')); }
      catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return; throw error; }
    }));
    observe(f, '候选被拒且现稿保留', { request: result.request.requestId, error: result.body.error,
      diagnostic: diagnostics.filter(Boolean).at(-1), before: stamp(before) });
  }
  return result;
}

async function installReservations(p) {
  await mkdir(p.kernel, { recursive: true });
  const file = join(p.kernel, 'working.sqlite');
  openKernel(lab.contract, { filename: file }).close();
  startTrial(file, { contract:lab.contract, html:lab.html });
  await writeFile(join(p.kernel, 'conversation.json'), JSON.stringify({ authoring: 'rdl', turns: [{ initial: true,
    requestId: lab.request, intent: 'requirements', text: lab.contract.sources[0].text, status: 'prototype', result: {} }] }));
  return file;
}

async function lostRegistrationResponse(p,page,trigger,send) {
  const match = url => url.pathname === p.path + '/kernel';
  const dropped = Promise.withResolvers();
  const handler = async route => {
    const request = route.request().postDataJSON();
    if (request?.method!=='command' || request.id!=='registerInstrument') return route.fallback();
    try {
      const stored = send ? await (await route.fetch()).json() : undefined;
      await route.abort('connectionreset');
      dropped.resolve({request,stored});
    } catch (error) { dropped.reject(error); }
  };
  await page.route(match,handler);
  try {
    const [,,result] = await Promise.all([page.waitForEvent('requestfailed',{
      predicate:req=>match(new URL(req.url())) && req.postDataJSON()?.id==='registerInstrument',timeout:25000,
    }),trigger(),dropped.promise]);
    return result;
  } finally { await page.unroute(match,handler); }
}

async function reservations(f) {
  const p = await f.project('共享仪器预约 · 连续修改');
  const file = await installReservations(p);
  assert.equal(replay(lab.contract, lab.contract.scenarios, { now: fixedTime }).passed, true);
  observe(f, '预约归档基准', { scenarios: lab.contract.scenarios.map(item => item.id), htmlHash: hash(lab.html),
    archivedIndependent: [lab.verification.passed, lab.verification.total] });

  const page = await f.open(p);
  const a = 'lab_member-1', b = 'lab_member-2';
  const el = selector => frame(page).locator(selector);
  const registerInput = async () => {
    await el('#registerBtn:enabled').waitFor();
    await el('#instName').press('Enter');
  };
  const startup = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (!path.startsWith(p.path)) return;
    const body = request.method() === 'POST' ? request.postDataJSON() : undefined;
    startup.push({ path, method:body?.method, action:body?.id, actor:body?.actor });
  });
  page.on('console', message => {
    if (message.type() === 'error') startup.push({ console:message.text() });
  });
  async function register(name) {
    await el('#instName').fill(name);
    await waitValue(el('#instName'), name);
    const saved = await command(f, p, page, registerInput, a, 'registerInstrument', 'ok');
    await row(page, 'instrument', saved.id).getByText(name, { exact: true }).waitFor();
    await el('#registerBtn:enabled').waitFor();
  }
  async function book(person, begin, end, expected) {
    await el('#selInstrument').selectOption('1');
    await el('#startTime').fill(`2026-12-24T${begin}`);
    await el('#endTime').fill(`2026-12-24T${end}`);
    return command(f, p, page, el('#bookBtn'), person, 'bookInstrument', expected, {
      instrument: 1, startTime: `2026-12-24T${begin}:00.000Z`, endTime: `2026-12-24T${end}:00.000Z`,
    });
  }
  const bookings = person => read(f, p, person, 'instrumentBookings', { instrument: 1 });
  try {
    await identity(f, p, page, a);
    await el('#instList').getByText('尚未登记共享仪器。请先登记第一台。', { exact: true }).waitFor();
    await el('#registerBtn:enabled').waitFor();
    await register('分光仪 A');
    await register('分光仪 B');
  } catch (error) {
    const iframe = await el('body').evaluate(body => ({
      input:body.querySelector('#instName')?.value, message:body.querySelector('#instMsg')?.textContent,
      list:body.querySelector('#instList')?.textContent, disabled:body.querySelector('#registerBtn')?.disabled,
      client:typeof window.aisep,
    }), undefined, { timeout: 1500 }).catch(() => null);
    observe(f, '预约登记前后浏览器读回', { iframe, traffic:startup.slice(-15) });
    throw error;
  }
  await book(a, '09:00', '10:00', 'ok');
  const first = (await bookings(a)).rows;
  assert.deepEqual(first.map(({ booker, startTime, endTime }) => [booker, startTime, endTime]),
    [[a, '2026-12-24T09:00:00.000Z', '2026-12-24T10:00:00.000Z']]);
  await identity(f, p, page, b);
  await el('#selInstrument').selectOption('1');
  await row(page, 'booking', 1).waitFor();
  await book(b, '09:30', '10:30', 'GUARD');
  assert.deepEqual((await bookings(b)).rows, first);
  observe(f, '不同人，同一台仪器同一时段拒绝且记录没变', { rows: first, dom: await row(page, 'booking', 1).innerText() });

  const style = await step(f, p, page, '把提交预约按钮加高，其他都保留。', appearance(labPage({ layout: true })), 1);
  const request = '每笔预约增加选填用途，旧预约无用途，冲突和读取规则照旧。';
  const redraw = labPage({ layout: true, purpose: true });
  await blocked(f, p, page, request, business([...labEdit(request, { weakened: true }), redraw]), async () => ({
    guard: (await state(f, p)).preview.contract.commands.find(item => item.id === 'bookInstrument').guard,
  }));
  await el('#instName').fill('仅甲乙独立的登记草稿');
  const revised = await step(f, p, page, request, business([...labEdit(request), redraw]), 2);
  const draw = f.log.calls.at(-1);
  assert.equal(draw.text, request);
  assert.equal(draw.previousKeptLayout, true);
  assert.equal(revised.preview.parentRequestId, style.preview.request);
  await waitValue(el('#instName'), '仅甲乙独立的登记草稿');
  const oldWithNull = first.map(item => ({ ...item, purpose: null }));
  assert.deepEqual((await bookings(b)).rows, oldWithNull);
  await book(b, '09:30', '10:30', 'GUARD');
  assert.deepEqual((await bookings(b)).rows, oldWithNull);
  await el('#purpose').fill('只在预览试填');
  await book(b, '10:00', '11:00', 'ok');
  await row(page, 'booking', 2).getByText('只在预览试填', { exact: true }).waitFor();

  const final = await step(f, p, page, '用途字段保留，页面上改叫预约说明，按钮的高度保持。',
    appearance(labPage({ layout: true, purpose: true, label: '预约说明' })), 3);
  await frame(page).getByLabel('预约说明（选填）').waitFor();
  assert.equal(await el('#bookBtn').evaluate(el => getComputedStyle(el).minHeight), '54px');
  await row(page, 'booking', 2).getByText('只在预览试填', { exact: true }).waitFor();
  await identity(f, p, page, a);
  await waitValue(el('#instName'), '');
  await identity(f, p, page, b);
  await waitValue(el('#instName'), '仅甲乙独立的登记草稿');
  await dsl(f, p, page, 'bookInstrument', 'purpose');
  await waitValue(el('#instName'), '仅甲乙独立的登记草稿');
  await editor(page).fill('重启前尚未发送的预约草稿');
  await page.waitForFunction(() => localStorage.getItem('aisep.studio.design.4')?.includes('重启前尚未发送的预约草稿'));
  await page.reload();
  await identity(f, p, page, b);
  await waitValue(el('#instName'), '仅甲乙独立的登记草稿');
  await waitValue(editor(page), '重启前尚未发送的预约草稿');
  observe(f, '同一服务进程内刷新，原型表单和对话草稿都恢复', stamp(await state(f, p)));
  await f.restart();
  await page.reload();
  const restarted = await state(f, p);
  assert.equal(restarted.preview.request, final.preview.request);
  assert.equal(restarted.preview.stepCount, 3);
  assert.deepEqual(restarted.working, final.working);
  assert.notEqual(restarted.session,final.session);
  assert.ok(restarted.formDraftScope);
  assert.equal(restarted.formDraftScope, final.formDraftScope);
  await identity(f, p, page, b);
  await row(page, 'booking', 2).getByText('只在预览试填', { exact: true }).waitFor();
  assert.equal(await waitValue(editor(page), '重启前尚未发送的预约草稿'), '重启前尚未发送的预约草稿');
  await waitValue(el('#instName'), '仅甲乙独立的登记草稿');
  assert.equal(await page.locator('.kw-trial-error').count(),0);
  await identity(f,p,page,a);
  await waitValue(el('#instName'),'');
  await identity(f,p,page,b);
  await waitValue(el('#instName'),'仅甲乙独立的登记草稿');
  observe(f, '重启更换会话，同一份预览的表单、对话草稿和 SQLite 试填都恢复；另一身份为空', stamp(restarted));

  await el('#selInstrument').selectOption('2');
  for (const [id,value] of [['#startTime','2026-12-24T13:00'],['#endTime','2026-12-24T14:00']]) {
    const editor = el(id);
    await editor.fill(value);
    // The datetime control's .fill emits synthetic events. Native arrow keys
    // exercise the trusted-input path without having to type locale segments.
    await editor.press('ArrowUp');
    await editor.press('ArrowDown');
    await waitValue(editor,value);
  }
  await el('#purpose').fill('只属于第二台仪器的预约草稿');
  await page.reload();
  await row(page,'booking',2).waitFor();
  await waitValue(el('#selInstrument'),'1');
  await waitValue(el('#startTime'),'');
  await waitValue(el('#purpose'),'');
  await el('#selInstrument').selectOption('2');
  await waitValue(el('#startTime'),'2026-12-24T13:00');
  await waitValue(el('#purpose'),'只属于第二台仪器的预约草稿');
  const booked = await command(f,p,page,el('#bookBtn'),b,'bookInstrument','ok',{
    instrument:2,startTime:'2026-12-24T13:00:00.000Z',endTime:'2026-12-24T14:00:00.000Z',
  });
  await row(page,'booking',booked.id).getByText('只属于第二台仪器的预约草稿',{exact:true}).waitFor();
  observe(f,'预约草稿只在重新选择第二台仪器后恢复，实际预约也写到第二台',{ instrument:2, booking:booked.id });

  const other = await f.project('另一预约项目 · 草稿隔离');
  await installReservations(other);
  await page.goto(other.url);
  await identity(f,other,page,b);
  await frame(page).getByText('尚未登记共享仪器。请先登记第一台。',{exact:true}).waitFor();
  await waitValue(el('#instName'),'');
  await page.goto(p.url);
  await identity(f,p,page,b);
  await waitValue(el('#instName'),'仅甲乙独立的登记草稿');
  observe(f,'同一 Chrome 页换成同契约的另一项目仍为空，切回恢复本项目草稿',{});

  const unsent = await lostRegistrationResponse(p,page,registerInput,false);
  const absent = await posted(f,p,page,'/kernel',()=>page.reload(),body=>body.method==='draftReceipts');
  assert.deepEqual(absent.request.input,[unsent.request.requestId]);
  assert.deepEqual(absent.body.committed,[]);
  await waitValue(el('#instName'),'仅甲乙独立的登记草稿');
  const sent = await lostRegistrationResponse(p,page,registerInput,true);
  assert.equal(sent.stored.status,'ok');
  await f.restart();
  const seen = await posted(f,p,page,'/kernel',()=>page.reload(),body=>body.method==='draftReceipts');
  assert.deepEqual(seen.request.input,[sent.request.requestId]);
  assert.deepEqual(seen.body.committed,[sent.request.requestId]);
  await row(page,'instrument',sent.stored.id).getByText('仅甲乙独立的登记草稿',{exact:true}).waitFor();
  await waitValue(el('#instName'),'');
  const receipt = {...seen.request};
  const wrongActor = await f.http(p.path+'/kernel',{...receipt,actor:a});
  assert.deepEqual(wrongActor.body.committed,[]);
  const otherView = await state(f,other);
  const wrongProject = await f.http(other.path+'/kernel',{
    ...receipt,session:otherView.session,formDraftScope:otherView.formDraftScope,
  });
  assert.deepEqual(wrongProject.body.committed,[]);
  observe(f,'请求没到服务器时保留表单；提交已入库但响应丢失时，重启读到回执且输入没有复活',{
    record:sent.stored.id,wrongActor:wrongActor.body.committed.length,wrongProject:wrongProject.body.committed.length,
  });
  await el('#instName').fill('本稿未提交，不应进入工作版');

  const stalePage = await f.open(p);
  await stalePage.locator('.kw-preview-steps').getByText('3 步', { exact: true }).waitFor();
  const adopted = await change(f, p, page, 'adopt');
  assert.equal(adopted.request.previewRequestId, final.preview.request);
  const late = await change(f, p, stalePage, 'adopt', 409);
  assert.equal(late.request.previewRequestId, final.preview.request);
  assert.equal(late.body.error, 'STALE_BASE');
  await stalePage.getByTestId('kernel-adopt').waitFor({ state: 'hidden' });
  const applied = await state(f, p);
  assert.equal(applied.current.number, 2);
  assert.equal(applied.history.length, 1);
  assert.equal(applied.current.request, final.preview.request);
  assert.deepEqual((await bookings(b)).rows, oldWithNull);
  assert.equal(await row(page, 'booking', 2).count(), 0);
  await waitValue(el('#instName'),'');
  await frame(page).getByLabel('预约说明（选填）').waitFor();
  await book(b, '09:30', '10:30', 'GUARD');
  assert.deepEqual((await bookings(b)).rows, oldWithNull);
  const carried = version(file).verification;
  assert.ok(carried.passedIds.includes('cross_person_conflict'));
  assert.ok(carried.passedIds.includes('bookingPurpose'));
  observe(f, '三句一次采用；旧窗拒绝，旧跨人验收与旧记录都在', {
    ...stamp(applied), oldWindow: late.request, heldChecks: carried.passedIds, rows: (await bookings(b)).rows,
  });

  await page.goto(other.url);
  await identity(f,other,page,b);
  await el('#instList').getByText('尚未登记共享仪器。请先登记第一台。',{exact:true}).waitFor();
  await el('#instName').fill('验证撤回的仪器');
  const installed = await command(f,other,page,registerInput,b,'registerInstrument','ok');
  await row(page,'instrument',installed.id).waitFor();
  const prior = await step(f,other,page,'只加高预约按钮。',appearance(labPage({layout:true})),1);
  await el('#instName').fill('此登记已在下一稿提交');
  await step(f,other,page,request,business([...labEdit(request),redraw]),2);
  await waitValue(el('#instName'),'此登记已在下一稿提交');
  const nextInstrument = await command(f,other,page,registerInput,b,'registerInstrument','ok');
  await row(page,'instrument',nextInstrument.id).waitFor();
  await el('#selInstrument').selectOption(String(installed.id));
  await el('#startTime').fill('2026-12-24T15:00');
  await el('#endTime').fill('2026-12-24T16:00');
  await el('#purpose').fill('撤回到旧结构不能保留的用途');
  const incompatible = await command(f,other,page,el('#bookBtn:enabled'),b,'bookInstrument','ok',{instrument:installed.id});
  await row(page,'booking',incompatible.id).getByText('撤回到旧结构不能保留的用途',{exact:true}).waitFor();
  await change(f,other,page,'undo');
  await page.locator('.kw-trial-error').getByText(/试填记录与这一稿不兼容/u).waitFor();
  const undone = await state(f,other);
  assert.ok(undone.preview.trialConflict);
  assert.equal(undone.formDraftScope,prior.formDraftScope);
  await row(page,'instrument',installed.id).waitFor();
  assert.equal(await row(page,'instrument',nextInstrument.id).count(),0);
  await waitValue(el('#instName'),'');
  observe(f,'不兼容撤回保留提示，回到原试用副本后没有复活在下一稿已提交的登记草稿',{
    trialConflict:undone.preview.trialConflict,
  });

  await el('#instName').fill('副本丢失之前的未提交草稿');
  await f.restart(async () => {
    const journal = JSON.parse(await readFile(join(other.kernel,'conversation.json'),'utf8'));
    const {token} = journal.preview.at(-1);
    assert.match(token,/^[\da-f-]{36}$/u);
    await rm(join(other.kernel,'previews',`${token}.sqlite`));
  });
  await page.reload();
  await page.locator('.kw-trial-error').getByText(/试填副本已缺失/u).waitFor();
  await waitValue(el('#instName'),'');
  const rebuilt = await state(f,other);
  assert.equal(rebuilt.preview.request,undone.preview.request);
  assert.equal(rebuilt.preview.trialConflict,'PREVIEW_DATA_MISSING');
  assert.notEqual(rebuilt.formDraftScope,undone.formDraftScope);
  await f.restart();
  await page.reload();
  await page.locator('.kw-trial-error').getByText(/试填副本已缺失/u).waitFor();
  await waitValue(el('#instName'),'');
  assert.equal((await state(f,other)).formDraftScope,rebuilt.formDraftScope);
  observe(f,'试用副本缺失时换用新的草稿归属、明确提示，连续重启也不恢复已缺失副本的输入',{});
}

async function directed(f) {
  const p = await f.project(feedback.title);
  const page = await f.open(p);
  await step(f, p, page, feedback.text, business(feedbackReplies({ initial: true })));
  const input = frame(page).locator('#body'), ready = frame(page).locator('#rows[data-ready="yes"]');
  await identity(f, p, page, feedback.writer);
  for (const [text, category] of [[feedback.private, 'private'], [feedback.shared, 'review']]) {
    await input.fill(text);
    await frame(page).locator('#category').selectOption(category);
    await command(f, p, page, frame(page).locator('#save'), feedback.writer, 'sendFeedback', 'ok');
  }
  const list = actor => read(f, p, actor, 'readFeedback');
  const get = (actor, id) => read(f, p, actor, 'readFeedback', { _id: id });
  await identity(f, p, page, feedback.primary);
  await row(page, 'feedback', 1).getByText(feedback.private, { exact: true }).waitFor();
  const old = (await list(feedback.primary)).rows;
  assert.deepEqual(old.map(row => row.body), [feedback.private, feedback.shared]);
  await identity(f, p, page, feedback.peer);
  await ready.waitFor({ state: 'attached' });
  assert.deepEqual((await get(feedback.peer, 1)).rows, []);
  assert.equal(await row(page, 'feedback', 1).count(), 0);
  observe(f, '同角色比较，旧私密意见指定接收人可读', { primary: old[0], peer: (await get(feedback.peer, 1)).rows });

  const loaded = await step(f, p, page, '让意见记录上方的标题更显眼。',
    appearance(css(feedbackReplies({ initial: true })[2], 'h1{font-size:24px}')), 1);
  const altered = feedbackReplies({ widened: true });
  altered[2] = css(altered[2], 'h1{font-size:24px}');
  await blocked(f, p, page, feedback.revision, business(altered), async () => {
    const unchecked = (await get(feedback.peer, 1)).rows;
    await row(page, 'feedback', 1).getByText(feedback.private, { exact: true }).waitFor();
    return { exposedRows: unchecked, dom: await row(page, 'feedback', 1).innerText() };
  });
  assert.equal((await state(f, p)).preview.request, loaded.preview.request);
  const permitted = feedbackReplies();
  permitted[2] = css(permitted[2], 'h1{font-size:24px}');
  const latest = await step(f, p, page, feedback.revision, business(permitted), 2);
  await row(page, 'feedback', 2).getByText(feedback.shared, { exact: true }).waitFor();
  assert.equal(await row(page, 'feedback', 1).count(), 0);
  assert.deepEqual((await get(feedback.peer, 1)).rows, []);
  assert.deepEqual((await get(feedback.peer, 2)).rows, [old[1]]);
  await dsl(f, p, page, 'readFeedback', 'category');
  await change(f, p, page, 'adopt');
  await page.reload();
  await identity(f, p, page, feedback.peer);
  await row(page, 'feedback', 2).getByText(feedback.shared, { exact: true }).waitFor();
  assert.equal(await row(page, 'feedback', 1).count(), 0);
  assert.equal((await list(feedback.writer)).code, 'ROLE');
  const applied = await state(f, p);
  assert.equal(applied.current.request, latest.preview.request);
  assert.equal(applied.current.number, 2);
  const beforeInspect = f.log.calls.length;
  await button(page, '生成应用').click();
  const review = page.getByTestId('kernel-export-review');
  await review.getByRole('heading', { name: /V2/u }).first().waitFor();
  await page.keyboard.press('Escape');
  assert.equal(f.log.calls.length, beforeInspect);
  observe(f, '采用并刷新后，乙只读协阅，提交人仍无读取权限', { ...stamp(applied),
    hidden: (await get(feedback.peer, 1)).rows, visible: (await get(feedback.peer, 2)).rows });
}

async function newTool(f) {
  const p = await f.project(tool.title);
  const page = await f.open(p);
  const input = key => frame(page).locator('#' + key);
  const mine = who => read(f, p, who, 'myBatches');
  const submit = async (pieces, expected) => {
    await input('pieces').fill(String(pieces));
    await input('length').fill('40');
    return command(f, p, page, input('save'), tool.actor, 'cutBatch', expected);
  };
  const totals = async expected => {
    const rows = (await mine(tool.actor)).rows;
    assert.deepEqual(rows.map(item => item.total), expected);
    for (const item of rows) await row(page, 'batch', item._id).locator('[data-aisep-field="total"]').getByText(String(item.total), { exact: true }).waitFor();
    return rows;
  };
  await step(f, p, page, tool.text, business(toolReplies(5)));
  await identity(f, p, page, tool.actor);
  await submit(3, 'ok');
  await totals([125]);
  await step(f, p, page, tool.increase, business(toolReplies(8)), 1);
  await submit(3, 'ok');
  await totals([125, 128]);
  await change(f, p, page, 'adopt');
  await totals([125]);
  await submit(3, 'ok');
  await totals([125, 128]);
  const [proposed, check] = toolReplies(6);
  const disagree = input => {
    const plan = check(input);
    plan.scenarios[0].steps[1].expect.rows[0].total = 127;
    return plan;
  };
  const failed = await send(f, p, page, tool.again, [['contract', proposed], ['expectation', disagree], ['contract', proposed]]);
  assert.deepEqual([failed.status, failed.body.error], [409, 'UNVERIFIED_CHANGE']);
  const outstanding = page.getByRole('region', { name: '未落实的要求' });
  await outstanding.getByText(tool.again, { exact: true }).waitFor();
  const rejected = (await f.http(p.path + '/conversation')).body.turns.find(turn => turn.requestId === failed.request.requestId);
  assert.deepEqual([rejected.status, rejected.text], ['blocked', tool.again]);
  await step(f, p, page, '只调整批次标题下面的间距。', appearance(css(toolReplies(8)[2], 'h1{margin-bottom:18px}')), 1);
  await change(f, p, page, 'adopt');
  await page.reload();
  await outstanding.getByText(tool.again, { exact: true }).waitFor();
  const locked = await state(f, p);
  assert.deepEqual(locked.unimplemented.map(item => item.requestId), [failed.request.requestId]);
  assert.equal(locked.current.number, 2);
  await button(page, '生成应用').click();
  const review = page.getByTestId('kernel-export-review');
  await review.locator('.kw-review-blocker').getByText(tool.again, { exact: true }).waitFor();
  assert.equal(await review.getByTestId('kernel-export-confirm').isDisabled(), true);
  await page.keyboard.press('Escape');
  observe(f, '独立验收拒绝后，无关样式采用并刷新仍拦住交付', { ...stamp(locked), requestId: failed.request.requestId });

  await step(f, p, page, tool.again, business(toolReplies(6)), 1);
  assert.deepEqual((await state(f, p)).unimplemented.map(item => item.requestId), [failed.request.requestId]);
  await dsl(f, p, page, 'cutBatch', '6');
  await change(f, p, page, 'adopt');
  await outstanding.waitFor({ state: 'hidden' });
  await button(page, '生成应用').click();
  assert.equal(await review.getByTestId('kernel-export-confirm').isEnabled(), true);
  await page.keyboard.press('Escape');
  await submit(3, 'ok');
  const rows = await totals([125, 128, 126]);
  await submit(0, 'GUARD');
  assert.deepEqual((await mine(tool.actor)).rows, rows);
  await identity(f, p, page, tool.peer);
  await frame(page).locator('#rows[data-ready="yes"]').waitFor({ state: 'attached' });
  assert.deepEqual((await mine(tool.peer)).rows, []);
  assert.equal(await frame(page).locator('[data-aisep-entity="batch"]').count(), 0);
  await page.reload();
  await identity(f, p, page, tool.actor);
  await totals([125, 128, 126]);
  const after = await state(f, p);
  assert.equal(after.current.number, 3);
  assert.equal(after.history.length, 2);
  observe(f, '空库起版，采用后再改，两次采用且旧计算不重算', { ...stamp(after), rows });
}

async function run(output, selected) {
  const cases = { reservations, directed, newTool };
  const names = selected.length ? selected : Object.keys(cases);
  for (const name of names) assert.ok(Object.hasOwn(cases, name), `Unknown case: ${name}`);
  await writeFile(output, '{}\n', { flag: 'wx' });
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] });
  const report = { chrome: browser.version(), fixedResponses: true, externalModelRequests: 0, cases: {} };
  try {
    for (const name of names) {
      const log = report.cases[name] = { processes: [], calls: [], posts: [], observations: [], failures: [], pageErrors: [] };
      let f;
      try {
        f = await isolate(browser, log);
        await cases[name](f);
        assert.deepEqual(log.pageErrors, []);
        assert.ok(log.calls.every(call => !call.error));
      } catch (error) {
        issue({ log }, '流程中止', { error: error.stack });
      } finally { await f?.cleanup(); }
      if (log.failures.length) process.exitCode = 1;
      console.log(`${name}: ${log.failures.length ? 'FAIL' : 'PASS'}, fixed calls ${log.calls.length}, POST observations ${log.posts.length}`);
      for (const fail of log.failures) console.log(JSON.stringify(fail));
      await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    }
  } finally { await browser.close(); }
}

if (process.argv[2] === '--serve') {
  try { await serve(process.argv[3], Number(process.argv[4])); }
  catch (error) { process.send({ type: 'fatal', error: error.stack }); process.exitCode = 1; process.disconnect(); }
} else {
  assert.ok(process.argv[2], 'Usage: node run.mjs <new receipt.json> [reservations directed newTool]');
  await run(resolve(process.argv[2]), process.argv.slice(3));
}
