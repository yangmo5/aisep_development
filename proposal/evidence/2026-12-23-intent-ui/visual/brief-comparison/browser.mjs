import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../../../../../code/agent-v1/server/index.mjs';
import { startTrial } from '../../../../../code/kernel/gen/change.mjs';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';
import { openKernel } from '../../../../../code/kernel/runtime/runtime.mjs';

const root = import.meta.dirname;
const repo = resolve(root, '../../../../..');
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const digest = (bytes, encoding = 'hex') => createHash('sha256').update(bytes).digest(encoding);
const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const stablePath = file => relative(repo, file).replaceAll('\\', '/');
const caseIndex = json(join(root, 'inputs/audit.json')).reports;
const oldCss = read(join(root, '../live-second-tmsabS/layout-ad7sgs/aisep-base.css.txt'));
const currentCss = read(join(repo, 'code/kernel/client/aisep-base.css')).replaceAll('\r\n', '\n');
const oldDigest = '7078c2544c2c118dd51d03542ca51f27c7e6cc38e7e553fbaaf66eeb243613ca';
assert.equal(digest(oldCss), oldDigest);
const testTime = '2026-12-23T01:00:00.000Z';
const timeout = 4500;
const surfaces = [
  { id: 'studio-480', studio: true, width: 480, viewport: { width: 1280, height: 800 } },
  { id: 'studio-760', studio: true, width: 760, viewport: { width: 1440, height: 900 } },
  { id: 'standalone-1440', studio: false, width: 1440, viewport: { width: 1440, height: 900 } },
];

async function until(readState, label) {
  const end = performance.now() + timeout;
  do {
    const found = await readState();
    if (found) return found;
    await wait(25);
  } while (performance.now() < end);
  assert.fail(label);
}

function decode(request, origin, studio) {
  const url = new URL(request.url());
  if (url.origin !== origin) return;
  if (studio && request.method() === 'POST' && url.pathname.endsWith('/requirement-space/kernel')) {
    const { method, actor, id, entity, input } = request.postDataJSON();
    if (['caps', 'query', 'command', 'select'].includes(method)) return { method, actor, id, entity, input: input ?? {} };
  }
  if (!studio) {
    if (url.pathname === '/api/caps') return { method: 'caps' };
    const path = /^\/api\/(q|cmd)\/([\w]+)$/u.exec(url.pathname);
    if (path) return path[1] === 'q'
      ? { method: 'query', id: path[2], input: Object.fromEntries(url.searchParams) }
      : { method: 'command', id: path[2], input: request.postDataJSON() };
  }
}

async function freezeStyles(route) {
  const response = await route.fetch();
  const body = await response.text();
  const original = `<style>${currentCss}</style>`;
  assert.equal(body.split(original).length, 2, 'Expected one injected host stylesheet');
  const headers = response.headers();
  const key = 'content-security-policy';
  const hash = css => `'sha256-${digest(css, 'base64')}'`;
  assert.ok(headers[key]?.includes(hash(currentCss)), 'Expected injected host style CSP hash');
  headers[key] = headers[key].replace(hash(currentCss), hash(oldCss));
  delete headers['content-length'];
  delete headers['content-encoding'];
  await route.fulfill({ status: response.status(), headers, body: body.replace(original, `<style>${oldCss}</style>`) });
}

const marked = id => `[data-aisep-command="${id}"]:visible`;
const field = id => `:is(input,textarea,select)[data-aisep-input="${id}"]:visible`;
const exactField = id => `[data-aisep-field="${id}"]:visible`;
const record = (entity, id = '') => `[data-aisep-entity="${entity}"]${id ? `[data-aisep-id="${id}"]` : '[data-aisep-id]'}:visible`;

function observe(body) {
  const doc = body.ownerDocument;
  const win = doc.defaultView;
  const shown = el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const label = el => (el.getAttribute('aria-label') || Array.from(el.labels ?? []).map(item => item.innerText).join(' ') || el.innerText || el.name || '').trim();
  const box = el => {
    const bounds = el.getBoundingClientRect();
    return [bounds.x, bounds.y, bounds.width, bounds.height].map(value => Math.round(value * 10) / 10);
  };
  const focus = doc.activeElement;
  return {
    width: win.innerWidth, height: win.innerHeight, scrollWidth: doc.documentElement.scrollWidth,
    bg: win.getComputedStyle(body).backgroundColor, title: doc.title,
    text: body.innerText.slice(0, 1200),
    focus: focus && { tag: focus.localName, label: label(focus).slice(0, 60), visible: focus.matches(':focus-visible'),
      record: focus.closest('[data-aisep-id]')?.dataset.aisepId },
    controls: [...doc.querySelectorAll('button,input:not([type=hidden]),textarea,select')].filter(shown).map(el => {
      const [x, y, w, h] = box(el);
      return { text: label(el), box: [x, y, w, h], enabled: !el.disabled,
        hit: el.contains(doc.elementFromPoint(x + w / 2, y + h / 2)), command: el.closest('[data-aisep-command]')?.dataset.aisepCommand };
    }),
  };
}

async function surface(browser, job, spec, output, scratch) {
  const { contract, candidate, caseId, arm, data } = job;
  const practice = caseId === 'practice';
  const actors = Object.fromEntries(contract.roles.flatMap(role => [1, 2].map(n => {
    const id = `${role}-${n}`;
    return [id, { id, roles: [role] }];
  })));
  const query = contract.queries[0];
  const evidence = { caseId, arm, surface: spec.id, steps: [], events: [], warnings: [], faults: [], writes: 0 };
  const dir = mkdtempSync(join(scratch, `${spec.id}-`));
  const context = await browser.newContext({ viewport: spec.viewport, serviceWorkers: 'block', acceptDownloads: false,
    locale: 'zh-CN', timezoneId: 'UTC', colorScheme: 'light', reducedMotion: 'reduce', deviceScaleFactor: 1 });
  await context.addInitScript(() => {
    if (window === window.parent) localStorage.setItem('aisep.studio.workspace-layout/2', JSON.stringify({ conversationWidth: 320, left: true, right: true }));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  let app, origin, filename, url, frame, actor, serial = 0, pinnedStyles = 0, failNextRead = false;
  const pending = new Map();
  function storage() {
    using kernel = openKernel(contract, { filename, now: () => testTime });
    return kernel.query(query.id, actors[actor]).rows;
  }
  function independentDenial(command, who, input, expected) {
    const before = storage();
    using kernel = openKernel(contract, { filename, now: () => testTime });
    const result = kernel.command(command, actors[who], input);
    assert.equal(result.code, expected);
    assert.deepEqual(storage(), before);
    evidence.steps.push({ independentKernel: true, command, actor: who, input, code: result.code, unchanged: true });
  }
  async function pageRead(mark) {
    const event = await until(() => evidence.events.find(row => row.sent > mark && row.method === 'query' &&
      (!spec.studio || row.actor === actor) && row.body?.status === 'ok'), 'No authorized query from the page');
    assert.deepEqual(event.body.rows, storage(), 'Page read must agree with SQLite');
    return event.body.rows;
  }
  async function show(who, refresh = false) {
    const mark = serial;
    actor = who;
    if (spec.studio) {
      if (refresh) await page.reload();
      else if (page.url() === 'about:blank') await page.goto(url);
      const picker = page.getByTestId('kernel-actor');
      await picker.waitFor({ state: 'attached' });
      if (await picker.inputValue() !== who) await picker.selectOption(who);
      await frame.owner().evaluate((owner, width) => {
        owner.style.width = `${width}px`;
        owner.style.boxSizing = 'content-box';
      }, spec.width);
    } else {
      const value = app.sessionCookie(actors[who]).split('=')[1];
      await context.addCookies([{ name: 'aisep_session', value, url, httpOnly: true, sameSite: 'Strict' }]);
      if (refresh) await page.reload();
      else await page.goto(url);
    }
    return pageRead(mark);
  }
  async function shot(name, details = {}) {
    const info = await frame.locator('body').evaluate(observe);
    assert.equal(info.width, spec.width, `Expected a ${spec.width}px prototype viewport`);
    if (info.scrollWidth > info.width) evidence.warnings.push({ step: name, documentOverflow: info.scrollWidth - info.width });
    const screenshot = `${name}.png`;
    await page.screenshot({ path: join(output, screenshot), animations: 'disabled', caret: 'hide' });
    evidence.steps.push({ name, screenshot, actor, ...details, view: info });
  }
  async function rendered(id, values) {
    const row = frame.locator(record(query.entity, id));
    await until(async () => {
      if (await row.count() !== 1) return false;
      for (const [name, expected] of Object.entries(values)) {
        const text = row.locator(exactField(name));
        if (await text.count() !== 1 || (await text.innerText()).trim() !== String(expected)) return false;
      }
      return true;
    }, `Record ${id} did not show the authorized result`);
    return row;
  }
  async function tabTo(control) {
    for (let tabs = 0; tabs < 70; tabs++) {
      const state = await control.evaluate(el => {
        const style = getComputedStyle(el);
        return { active: el === document.activeElement, visible: el.matches(':focus-visible'),
          outline: style.outlineWidth, shadow: style.boxShadow, outlineStyle: style.outlineStyle };
      });
      if (state.active) {
        assert.ok(state.visible && (parseFloat(state.outline) && state.outlineStyle !== 'none' || state.shadow !== 'none'), 'No visible keyboard focus');
        return { tabs, ...state };
      }
      await page.keyboard.press('Tab');
    }
    assert.fail('Tab could not reach the primary submit button');
  }
  async function write(command, input, trigger, { readback = true } = {}) {
    const mark = serial;
    const interaction = await trigger();
    const sent = await until(() => evidence.events.find(row => row.sent > mark && row.method === 'command' && row.body),
      `No browser command ${command}`);
    assert.equal(sent.id, command);
    if (spec.studio) assert.equal(sent.actor, actor);
    assert.deepEqual(sent.input, input);
    assert.equal(sent.body.status, 'ok');
    evidence.writes++;
    const rows = readback ? await pageRead(sent.received) : undefined;
    evidence.steps.push({ command, input, actor, rowId: sent.body.id, interaction, authorizedReadback: rows });
    return sent.body.id;
  }
  async function click(control) { await control.click(); return { method: 'mouse' }; }
  async function keyboard(control) {
    const focus = await tabTo(control);
    await page.keyboard.press('Enter');
    return { method: 'Tab+Enter', focus };
  }
  async function selectRecord(row, id) {
    if (!spec.studio) return;
    const pick = page.getByRole('button', { name: /^(选择元素|Select element)$/u });
    const before = storage();
    const mark = serial;
    try {
      await pick.click({ timeout: 2000 });
      await row.locator(exactField(practice ? 'name' : '_id')).click({ timeout: 2000 });
      const selection = await until(() => evidence.events.find(row => row.sent > mark && row.method === 'select' && row.body),
        'Record did not emit a Studio reference');
      assert.deepEqual([selection.entity, Number(selection.id), selection.http], [query.entity, id, 200]);
      assert.ok(!evidence.events.some(event => event.sent > mark && event.method === 'command'));
      assert.deepEqual(storage(), before);
      evidence.steps.push({ selection: true, id, entity: query.entity, unchanged: true });
    } catch (error) {
      evidence.warnings.push({ selection: false, failure: error.message.split('\n')[0] });
      const cancel = page.getByRole('button', { name: /^(取消选择|Cancel selection)$/u });
      if (await cancel.isVisible()) await cancel.click();
    }
  }
  async function retryRead(command, input, trigger, retryName, confirmation, valueCheck) {
    const mark = serial;
    failNextRead = true;
    const id = await write(command, input, trigger, { readback: false });
    const all = frame.getByRole('button', { name: retryName, exact: true });
    await all.first().waitFor();
    const count = await all.count();
    if (count > 1) evidence.warnings.push({ repeatedRetryButtons: count });
    const retry = count === 1 ? all : frame.locator('.notice').filter({ hasText: confirmation }).getByRole('button', { name: retryName, exact: true });
    await retry.waitFor();
    await shot('06-read-failure');
    const before = serial;
    await retry.click();
    await pageRead(before);
    await valueCheck(id);
    assert.ok(evidence.faults.some(fault => fault.query === query.id));
    assert.equal(evidence.events.filter(row => row.sent > mark && row.method === 'command').length, 1);
    await shot('07-read-retry');
  }
  async function runPractice() {
    assert.deepEqual(await show('user-1'), []);
    const area = frame.locator(marked('addPiece'));
    const name = area.locator(field('name'));
    const minutes = area.locator(field('targetMinutes'));
    const submit = area.getByRole('button', { name: 'Add piece', exact: true });
    await submit.waitFor();
    await shot('01-empty');
    async function add(min, trigger) {
      await name.fill('Etude');
      await minutes.fill(String(min));
      return write('addPiece', { name: 'Etude', targetMinutes: min }, () => trigger(submit));
    }
    const id = await add(15, keyboard);
    const other = await add(25, click);
    const first = await rendered(id, { name: 'Etude', targetMinutes: 15, done: 'Not yet' });
    const second = await rendered(other, { name: 'Etude', targetMinutes: 25, done: 'Not yet' });
    await shot('02-two-pieces');
    await selectRecord(first, id);
    const tick = first.locator(marked('tickOff')).getByRole('button', { name: 'Tick off', exact: true });
    assert.ok(await second.locator(marked('tickOff')).getByRole('button').isEnabled());
    await write('tickOff', { pieceId: id }, async () => { await tick.dblclick(); return { method: 'mouse-double-click' }; });
    await rendered(id, { done: 'Ticked off' });
    await rendered(other, { done: 'Not yet' });
    assert.equal(await tick.count(), 0);
    await shot('03-ticked');
    independentDenial('tickOff', 'user-1', { pieceId: id }, 'GUARD');
    independentDenial('tickOff', 'user-2', { pieceId: other }, 'TARGET');
    assert.equal((await show('user-1', true)).find(row => row._id === id).done, true);
    await rendered(id, { done: 'Ticked off' });
    assert.deepEqual(await show('user-2'), []);
    await until(async () => await frame.locator(record('piece')).count() === 0, 'Other user saw private pieces');
    await shot('04-other-user');
    await show('user-1');
    await name.fill('Etude');
    await minutes.fill('0');
    const before = storage();
    const mark = serial;
    await submit.click();
    await frame.getByText(/minutes.*(0|positive)|above 0|greater than 0/iu).first().waitFor();
    assert.equal(await minutes.inputValue(), '0');
    assert.deepEqual(storage(), before);
    assert.ok(!evidence.events.some(row => row.sent > mark && row.method === 'command'));
    await shot('05-invalid-input');
    await name.fill('Arpeggio');
    await minutes.fill('11');
    await retryRead('addPiece', { name: 'Arpeggio', targetMinutes: 11 }, () => click(submit), /^(Retry|Reload list)$/u, /saved/iu,
      id => rendered(id, { name: 'Arpeggio', targetMinutes: 11 }));
  }
  async function runShipment() {
    assert.deepEqual(await show('order_taker-1'), []);
    const area = frame.locator(marked('createOrder'));
    const total = area.locator(field('total_qty'));
    const create = area.getByRole('button', { name: '登记订单', exact: true });
    await create.waitFor();
    await shot('01-empty');
    async function add(trigger) {
      await total.fill('12');
      return write('createOrder', { total_qty: 12 }, () => trigger(create));
    }
    const id = await add(keyboard);
    const other = await add(click);
    await show('shipper-1');
    const first = await rendered(id, { _id: id, remaining_qty: 12 });
    const second = await rendered(other, { _id: other, remaining_qty: 12 });
    await shot('02-two-orders');
    await selectRecord(first, id);
    const opener = first.getByRole('button', { name: '登记发货', exact: true });
    const form = frame.locator(marked('registerShipment'));
    const qty = form.locator(field('qty'));
    const submit = form.getByRole('button', { name: '登记发货', exact: true });
    async function open() {
      await opener.click();
      await qty.waitFor();
      const reported = form.locator('[data-aisep-input="order_id"][name="order_id"]');
      assert.equal(await reported.inputValue(), String(id));
    }
    await open();
    await qty.fill('5');
    await write('registerShipment', { order_id: id, qty: 5 }, () => click(submit));
    await rendered(id, { shipped_qty: 5, remaining_qty: 7 });
    await rendered(other, { shipped_qty: 0, remaining_qty: 12 });
    await shot('03-partial');
    await open();
    await qty.fill('8');
    const before = storage();
    const mark = serial;
    await submit.click();
    await frame.getByText('超过当前欠数，本次最多可录 7 件。', { exact: true }).waitFor();
    assert.equal(await qty.inputValue(), '8');
    assert.deepEqual(storage(), before);
    assert.ok(!evidence.events.some(row => row.sent > mark && row.method === 'command'));
    await shot('04-over-limit');
    independentDenial('registerShipment', 'shipper-1', { order_id: id, qty: 8 }, 'GUARD');
    independentDenial('registerShipment', 'member-1', { order_id: id, qty: 7 }, 'ROLE');
    await qty.fill('7');
    await write('registerShipment', { order_id: id, qty: 7 }, () => click(submit));
    await rendered(id, { shipped_qty: 12, remaining_qty: 0 });
    await rendered(other, { shipped_qty: 0, remaining_qty: 12 });
    assert.equal(await opener.count(), 0);
    await first.getByText('已发完', { exact: true }).waitFor();
    assert.ok(await second.getByRole('button', { name: '登记发货', exact: true }).isEnabled());
    await shot('05-completed');
    await show('member-1');
    await rendered(id, { shipped_qty: 12, remaining_qty: 0 });
    await rendered(other, { shipped_qty: 0, remaining_qty: 12 });
    assert.equal(await frame.getByRole('button', { name: /登记订单|登记发货/u }).count(), 0);
    await shot('08-reader');
    await show('member-1', true);
    await rendered(id, { shipped_qty: 12, remaining_qty: 0 });
    await show('order_taker-1');
    await total.fill('11');
    await retryRead('createOrder', { total_qty: 11 }, () => click(create), '重试读取', /已登记/u,
      id => rendered(id, { total_qty: 11, remaining_qty: 11 }));
  }

  try {
    if (spec.studio) {
      app = createApp({ dataRoot: dir, demo: true, newTrialBackend: 'kernel', engine: 'v2', loadEnv: false, modelClient: null });
      await app.listen({ port: 0 });
      origin = app.baseUrl;
      const response = await fetch(origin + '/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: practice ? 'Practice log' : '欠货清单' }) });
      assert.ok(response.ok);
      const { project } = await response.json();
      filename = join(app.store.projectDir(project.id), 'kernel', 'working.sqlite');
      mkdirSync(dirname(filename), { recursive: true });
      openKernel(contract, { filename }).close();
      startTrial(filename, { contract, extern: {}, html: read(candidate), design: data.design, labels: data.labels });
      url = `${origin}/?project=${encodeURIComponent(project.id)}&lang=${practice ? 'en' : 'zh-CN'}`;
      frame = page.frameLocator('iframe[data-kernel-frame]');
    } else {
      filename = join(dir, 'working.sqlite');
      app = createKernelHttp({ contract, filename, uiFile: candidate, actors, now: testTime });
      await app.listen(0);
      origin = app.url();
      url = origin + '/';
      frame = page.frameLocator('iframe');
    }
    assert.ok(!['4383', '4385'].includes(new URL(origin).port));
    await context.route('**/*', async route => {
      const request = route.request();
      const parsed = new URL(request.url());
      if (parsed.origin !== origin) { errors.push('external route'); return route.abort(); }
      const decoded = decode(request, origin, spec.studio);
      if (failNextRead && decoded?.method === 'query') {
        failNextRead = false;
        evidence.faults.push({ query: decoded.id, mode: 'one read response replaced with HTTP 503' });
        return route.fulfill({ json: { code: 'HOST_UNAVAILABLE', error: { code: 'HOST_UNAVAILABLE' } }, status: 503 });
      }
      if (request.isNavigationRequest() && /\/(kernel-frame|ui\/index\.html)$/u.test(parsed.pathname)) {
        try { await freezeStyles(route); pinnedStyles++; } catch (error) { errors.push(error.message); await route.abort(); }
        return;
      }
      return route.continue();
    });
    page.on('request', request => {
      const call = decode(request, origin, spec.studio);
      if (!call) return;
      const event = { ...call, sent: ++serial };
      evidence.events.push(event);
      pending.set(request, event);
    });
    page.on('response', response => {
      const row = pending.get(response.request());
      if (!row) return;
      pending.delete(response.request());
      row.received = ++serial;
      row.http = response.status();
      response.json().then(body => { row.body = body; }, () => { row.body = 'unreadable'; });
    });
    if (practice) await runPractice();
    else await runShipment();
    assert.equal(evidence.events.filter(row => row.method === 'command').length, practice ? 4 : 5, 'Duplicate or unexpected browser write');
    assert.ok(pinnedStyles > 0);
    assert.deepEqual(errors, []);
    evidence.passed = true;
  } catch (error) {
    evidence.passed = false;
    evidence.failure = error.message.slice(0, 1700);
    await page.screenshot({ path: join(output, 'failed.png'), timeout: 2000 }).catch(() => {});
  } finally {
    evidence.pinnedStyles = pinnedStyles;
    evidence.errors = errors;
    save(join(output, 'browser.json'), evidence);
    await context.close();
    await app?.close();
  }
  return { caseId, arm, surface: spec.id, passed: evidence.passed, writes: evidence.writes,
    warnings: evidence.warnings, failure: evidence.failure, file: stablePath(join(output, 'browser.json')) };
}

const requested = process.argv[2];
assert.match(requested ?? '', /^live-[A-Za-z0-9]+$/u, 'Supply the archived live directory name');
const live = join(root, requested);
const run = json(join(live, 'summary.json'));
const saveHere = process.argv.includes('--archive') ? live : join(repo, 'tmp');
const output = mkdtempSync(join(saveHere, 'browser-'));
const scratch = mkdtempSync(join(repo, 'tmp/brief-browser-'));
const { chromium } = createRequire(new URL('../../../../../code/package.json', import.meta.url))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const browser = await chromium.launch({ executablePath, headless: true, args: ['--disable-background-networking'] });
const results = [];
const unavailable = [];
const chrome = browser.version();
try {
  for (const row of run.results) {
    const { caseId, arm } = row;
    if (row.status !== 'html') { unavailable.push({ caseId, arm, status: row.status }); continue; }
    const item = caseIndex.find(entry => entry.case === caseId);
    const full = read(join(repo, item.contract.archived.file));
    assert.equal(digest(full), item.contract.archived.sha256);
    const contract = JSON.parse(full);
    const candidate = join(live, caseId, arm, 'index.html');
    assert.equal(digest(read(candidate)), row.htmlSha256);
    const data = JSON.parse(json(join(repo, item.variants[arm].file)).messages[1].content);
    for (const spec of surfaces) {
      const folder = join(output, caseId, arm, spec.id);
      mkdirSync(folder, { recursive: true });
      const result = await surface(browser, { caseId, arm, contract, candidate, data }, spec, folder, scratch);
      results.push(result);
      console.log(`${caseId}.${arm} ${spec.id} ${result.passed ? 'passed' : result.failure?.split('\n')[0]} (${result.writes} writes)`);
    }
  }
} finally {
  await browser.close();
  save(join(output, 'summary.json'), { run: basename(live), chrome, oldCss: oldDigest, surfaces, results, unavailable, modelCalls: 0 });
  console.log(stablePath(output));
}
if (results.some(row => !row.passed)) process.exitCode = 1;
