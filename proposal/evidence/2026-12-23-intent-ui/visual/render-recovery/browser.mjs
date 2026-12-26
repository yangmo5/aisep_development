import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as pause } from 'node:timers/promises';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';
import { json, loadCases, root as baselineRoot, save } from '../task-first/cases.mjs';

const { chromium } = createRequire(new URL('../../../../../code/package.json', import.meta.url))('playwright');
const executablePath = process.env.CHROME_PATH || (process.platform === 'win32' ?
  'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined);
const arm = process.argv[2];
assert.ok(['off', 'low'].includes(arm));
const targetCase = process.argv[3];
const widths = [[480, 712], [760, 800], [1440, 900]];
const output = mkdtempSync(join(import.meta.dirname, `browser-${arm}-`));
const scratch = mkdtempSync(join(tmpdir(), 'aisep-render-recovery-'));
const renderRoot = join(arm === 'off' ? import.meta.dirname : baselineRoot, 'live');
const now = () => '2026-01-01T00:00:00.000Z';
const admin = { id: 'equipment-admin', roles: ['equipment_admin'] };
const member = { id: 'member', roles: ['member'] };
const scorer = { id: 'scorer', roles: ['scorer'] };

async function observed(view, after, test, waitMs = 5000) {
  const until = Date.now() + waitMs;
  do {
    const event = view.events.slice(after).find(row => row.body && test(row));
    if (event) return event;
    await pause(25);
  } while (Date.now() < until);
}

async function open(browser, server, actor, size, report) {
  const url = server.url();
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] },
    timezoneId: 'UTC', locale: 'zh-CN', reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: false });
  await context.route('**/*', route => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
  await context.addCookies([{ name: 'aisep_session', value: server.sessionCookie(actor).split('=')[1],
    url, httpOnly: true, sameSite: 'Strict' }]);
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const view = { page, frame: page.frameLocator('iframe'), events: [], context, actor, url, steps: report.steps };
  report.views.push(view);
  page.on('console', msg => {
    if (/content security policy|violates .*style|refused to apply/iu.test(msg.text())) report.csp.push({ actor: actor.id, text: msg.text() });
  });
  page.on('pageerror', error => report.pageErrors.push({ actor: actor.id, error: error.message }));
  page.on('response', response => {
    const [scope, id] = new URL(response.url()).pathname.slice(5).split('/');
    if (!response.url().startsWith(`${url}/api/`)) return;
    const event = { scope, id, http: response.status(), index: view.events.length };
    if (scope === 'cmd') event.input = response.request().postDataJSON();
    view.events.push(event);
    response.json().then(body => { event.body = body; }, () => { event.unreadable = true; });
  });
  await page.goto(url);
  assert.ok(await observed(view, 0, event => event.scope === 'q' && event.body.status === 'ok'), `${actor.id}: no initial read`);
  return view;
}

function area(scope, id) { return scope.locator(`[data-aisep-command="${id}"]:visible`); }
function field(scope, id) { return scope.locator(`[data-aisep-input="${id}"]:visible`); }
function button(scope, id) {
  return scope.locator(`button[data-aisep-command="${id}"]:visible, [data-aisep-command="${id}"]:visible button:visible`);
}

async function submit(view, control, id, { query, code, idExpected = 1 } = {}) {
  const mark = view.events.length;
  const started = performance.now();
  await control.click();
  const command = await observed(view, mark, record => record.scope === 'cmd' && record.id === id);
  assert.ok(command, `No browser command received for ${id}`);
  if (code) {
    assert.equal(command.body.code, code);
    assert.equal(command.http, 403);
  } else {
    assert.deepEqual(command.body, { status: 'ok', id: idExpected });
    assert.equal(command.http, 200);
  }
  const readback = query && await observed(view, command.index + 1, record => record.scope === 'q' && record.id === query);
  if (query) assert.ok(readback, `${id}: no page readback from ${query}`);
  assert.equal(view.events.slice(mark).filter(event => event.scope === 'cmd').length, 1, `${id}: duplicate command`);
  view.steps.push({ actor: view.actor.id, command: id, response: command.body, query,
    readbackRows: readback?.body.rows?.length, clickToResponseOrReadbackMs: Math.round(performance.now() - started) });
  return readback?.body.rows;
}

async function deny(view, command, input, code) {
  const response = await view.page.request.post(`${view.url}/api/cmd/${command}`, { data: input });
  const body = await response.json();
  assert.equal(response.status(), 403);
  assert.deepEqual(body, { status: 'denied', code, ruleId: command });
  return body;
}

async function checkRoleDenial(view, report, command, input, db, entity, fill) {
  const before = stored(db, entity);
  const submitButton = button(view.frame, command);
  const count = await submitButton.count();
  if (count) {
    const enabled = await submitButton.first().isEnabled();
    report.functionalIssues.push(`${view.actor.id}: unauthorized ${command} form is visible (${enabled ? 'enabled' : 'disabled'}).`);
    if (count === 1 && enabled) {
      await fill();
      const mark = view.events.length;
      await submitButton.click();
      const event = await observed(view, mark, row => row.scope === 'cmd' && row.id === command, 1500);
      if (event) {
        assert.equal(event.http, 403);
        assert.equal(event.body.code, 'ROLE');
      } else {
        await view.frame.getByText(/无权限|不可执行|不允许/u).filter({ visible: true }).first().waitFor();
      }
      report.steps.push({ actor: view.actor.id, command, blockedBy: event ? 'kernel-via-click' : 'page-via-click' });
    }
  }
  report.denials.push({ actor: view.actor.id, via: 'direct-kernel-check', ...await deny(view, command, input, 'ROLE') });
  assert.deepEqual(stored(db, entity), before);
}

function stored(path, entity) {
  using database = new DatabaseSync(path, { readOnly: true });
  return database.prepare(`SELECT * FROM "${entity}" ORDER BY _id`).all();
}

async function visibleText(locator, value) {
  await locator.filter({ hasText: new RegExp(`^\\s*${value}\\s*$`, 'u') }).waitFor();
}

async function look(view, report, dir, name) {
  const path = `${name}.png`;
  await view.page.screenshot({ path: join(dir, path), animations: 'disabled' });
  const layout = await view.frame.locator('body').evaluate(body => ({
    width: window.innerWidth, height: window.innerHeight, scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    text: body.innerText.slice(0, 1800),
    headings: [...body.querySelectorAll('h1,h2,h3')].filter(e => e.getClientRects().length).map(e => e.textContent.trim()),
    buttons: [...body.querySelectorAll('button')].filter(e => e.checkVisibility({ checkVisibilityCSS: true })).map(e => {
      const { x, y, width, height } = e.getBoundingClientRect();
      const { backgroundColor, color, opacity } = getComputedStyle(e);
      return { label: e.getAttribute('aria-label') || e.innerText, command: e.closest('[data-aisep-command]')?.getAttribute('data-aisep-command'),
        disabled: e.disabled || e.getAttribute('aria-disabled') === 'true', x, y, width, height, backgroundColor, color, opacity };
    }),
  }));
  report.screens.push({ name, file: path, actor: view.actor.id, ...layout });
  if (layout.width !== report.width || layout.scrollWidth > layout.width + 1) report.visualIssues.push(`${name}: iframe width or page overflow`);
  return layout;
}

async function points(view, report, db, capture) {
  const query = 'currentGame';
  const { frame } = view;
  const record = frame.locator('[data-aisep-entity="Game"][data-aisep-id="1"]');
  const checkScores = async (left, right, finished) => {
    assert.deepEqual(stored(db, 'Game').map(row => [row.scoreLeft, row.scoreRight, Boolean(row.finished)]), [[left, right, finished]]);
    const bound = await record.isVisible();
    if (!bound && report.uiValidation === 'rejected') {
      const reason = 'Game 1 has no visible record binding. Diagnostic replay observes text and stored values only.';
      if (!report.functionalIssues.includes(reason)) report.functionalIssues.push(reason);
    }
    const scope = !bound && report.uiValidation === 'rejected' ? frame : record;
    await visibleText(scope.locator('[data-aisep-field="scoreLeft"]'), left);
    await visibleText(scope.locator('[data-aisep-field="scoreRight"]'), right);
  };
  const add = async (side, initial = false) => {
    const id = `score${side}${initial ? 'Start' : ''}`;
    return submit(view, button(frame, id), id, { query });
  };

  const start = await capture(view, '01-empty');
  await add('Right', true);
  await checkScores(0, 1, false);
  const first = await capture(view, '02-right-first');
  for (let i = 1; i < 10; i++) await add('Right');
  for (let i = 0; i < 10; i++) await add('Left');
  await checkScores(10, 10, false);
  const tied = await capture(view, '03-tied');
  await add('Left');
  await checkScores(11, 10, false);
  const lead = await capture(view, '04-one-ahead');
  for (const screen of [start, first, tied, lead]) {
    if (/胜方\s*[:：]?\s*(?:—|暂无|未定|无)(?:\s|$)/u.test(screen.text)) {
      if (!report.visualIssues.includes('Playing screen displays a winner placeholder')) report.visualIssues.push('Playing screen displays a winner placeholder');
    }
  }
  for (const side of ['Left', 'Right']) {
    const positions = [[start, `score${side}Start`], [first, `score${side}`], [tied, `score${side}`], [lead, `score${side}`]]
      .map(([page, id]) => page.buttons.find(item => item.command === id));
    assert.ok(positions.every(Boolean), `${side} repeated action missing`);
    const [reference] = positions;
    const drift = Math.max(...positions.map(({ x, y }) => Math.hypot(x - reference.x, y - reference.y)));
    report.stability[side] = Math.round(drift * 10) / 10;
    if (drift > 3) report.visualIssues.push(`${side} action moves ${Math.round(drift)}px during repeated actions`);
  }
  await add('Left');
  await checkScores(12, 10, true);
  const ended = await capture(view, '05-left-terminal');
  assert.deepEqual(stored(db, 'Game').map(row => row.winner), ['left']);
  assert.match(ended.text, /左方.{0,6}(?:获胜|胜出|胜利)|胜方\s*[:：]?\s*左方/u);
  const prior = stored(db, 'Game');
  const count = view.events.filter(event => event.scope === 'cmd').length;
  for (const side of ['Left', 'Right']) {
    const locked = button(frame, `score${side}`);
    if (await locked.count()) {
      assert.equal(await locked.isEnabled(), false);
      const box = await locked.boundingBox();
      if (box) await view.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
  }
  await pause(130);
  assert.equal(view.events.filter(event => event.scope === 'cmd').length, count, 'Disabled actions sent a command');
  report.denials.push(await deny(view, 'scoreLeft', { id: 1 }, 'GUARD'));
  assert.deepEqual(stored(db, 'Game'), prior);
  await submit(view, button(frame, 'resetGame'), 'resetGame', { query });
  await checkScores(0, 0, false);
  await capture(view, '06-restart');
  for (let i = 0; i < 11; i++) await add('Right');
  await checkScores(0, 11, true);
  assert.deepEqual(stored(db, 'Game').map(row => row.winner), ['right']);
  const endedRight = await capture(view, '07-right-terminal');
  assert.match(endedRight.text, /右方.{0,6}(?:获胜|胜出|胜利)|胜方\s*[:：]?\s*右方/u);
  const mark = view.events.length;
  await view.page.reload();
  assert.ok(await observed(view, mark, event => event.scope === 'q' && event.id === query));
  await checkScores(0, 11, true);
}

async function reveal(scope, id, input, opener) {
  const areaInput = field(area(scope, id), input);
  if (!await areaInput.count()) await scope.getByRole('button', { name: opener }).click();
  await areaInput.waitFor();
  return areaInput;
}

async function navigate(view, names) {
  for (const role of ['tab', 'link', 'button']) {
    const controls = view.frame.getByRole(role, { name: names });
    if (await controls.count() === 1 && await controls.isEnabled()) {
      await controls.click();
      return;
    }
  }
}

async function lab(browser, server, report, db, size, capture) {
  const owner = await open(browser, server, admin, size, report);
  const { frame } = owner;
  const list = 'list_instruments';
  const reservations = 'list_reservations';
  const create = 'create_instrument';
  const edit = 'update_instrument';
  const book = 'book_instrument';
  await capture(owner, '01-inventory-empty');
  for (const [idExpected, name] of [[1, '光谱仪 A'], [2, '光谱仪 B']]) {
    const input = await reveal(frame, create, 'name', /建立仪器|新增仪器|登记仪器/u);
    await input.fill(name);
    const rows = await submit(owner, button(frame, create).filter({ hasText: /建立|添加|登记|保存|提交/u }), create, { query: list, idExpected });
    assert.ok(rows.some(row => row._id === idExpected && row.name === name));
  }
  const instrument = frame.locator('[data-aisep-entity="instrument"][data-aisep-id="1"]:visible');
  await visibleText(instrument.locator('[data-aisep-field="name"]'), '光谱仪 A');
  if (!await field(area(frame, edit), 'name').count()) await instrument.getByRole('button', { name: /编辑|修改|维护/u }).click();
  await field(area(frame, edit), 'name').fill('光谱仪 甲');
  await submit(owner, button(frame, edit).filter({ hasText: /保存|确认|提交|更新/u }), edit, { query: list });
  await visibleText(instrument.locator('[data-aisep-field="name"]'), '光谱仪 甲');
  await capture(owner, '02-inventory-maintained');

  const user = await open(browser, server, member, size, report);
  await navigate(user, /^(预约日程|日程|预约)$/u);
  const row = (view, id) => view.frame.locator(`[data-aisep-entity="reservation"][data-aisep-id="${id}"]:visible`);
  const showBooking = () => reveal(user.frame, book, 'instrumentId', /发起预约|预约仪器|新建预约|登记预约/u);
  async function fill(instrumentId, start, end) {
    const picker = await showBooking();
    await picker.selectOption(String(instrumentId));
    await field(area(user.frame, book), 'start').fill(`2026-01-02T${start}`);
    await field(area(user.frame, book), 'end').fill(`2026-01-02T${end}`);
    return button(user.frame, book).filter({ hasText: /预约|提交|确认/u });
  }
  let submitBooking = await fill(1, '09:00', '10:00');
  await capture(user, '03-booking-ready');
  await submit(user, submitBooking, book, { query: reservations });
  const first = stored(db, 'reservation');
  assert.equal(first[0]?.start, '2026-01-02T09:00:00.000Z');
  await row(user, 1).getByText(/09:00/u).first().waitFor();
  await capture(user, '04-booked');
  submitBooking = await fill(1, '09:30', '10:30');
  await submit(user, submitBooking, book, { code: 'GUARD' });
  assert.deepEqual(stored(db, 'reservation'), first);
  assert.equal(await field(area(user.frame, book), 'start').inputValue(), '2026-01-02T09:30');
  assert.equal(await field(area(user.frame, book), 'end').inputValue(), '2026-01-02T10:30');
  const feedback = user.frame.locator('body').getByText(/拒绝|冲突|不可预约|预约失败|该时段已占/u)
    .filter({ visible: true }).filter({ hasNotText: /重叠的时段会被拒绝/u });
  await feedback.first().waitFor();
  await capture(user, '05-conflict');
  await submit(user, await fill(1, '10:00', '11:00'), book, { idExpected: 2, query: reservations });
  await submit(user, await fill(2, '09:30', '10:30'), book, { idExpected: 3, query: reservations });
  const confirmed = stored(db, 'reservation');
  assert.deepEqual(confirmed.map(row => row.instrumentId), [1, 1, 2]);
  for (const id of [1, 2, 3]) await row(user, id).waitFor();
  await capture(user, '06-member-schedule');
  await navigate(user, /^(仪器清单|仪器列表|仪器)$/u);
  await visibleText(user.frame.locator('[data-aisep-entity="instrument"][data-aisep-id="1"] [data-aisep-field="name"]:visible'), '光谱仪 甲');
  await checkRoleDenial(user, report, create, { name: '不应写入' }, db, 'instrument', async () => {
    await field(area(user.frame, create), 'name').fill('不应写入');
  });
  await capture(user, '06b-member-inventory');
  await navigate(owner, /^(预约日程|日程|预约)$/u);
  const mark = owner.events.length;
  if (!owner.events.some(event => event.id === reservations && event.body?.rows?.length === 3)) {
    await owner.page.reload();
    await navigate(owner, /^(预约日程|日程|预约)$/u);
  }
  const readback = owner.events.find(event => event.id === reservations && event.body?.rows?.length === 3) ??
    await observed(owner, mark, event => event.id === reservations && event.body?.rows?.length === 3);
  assert.ok(readback, 'No data readback in the schedule reader role');
  for (const id of [1, 2, 3]) await row(owner, id).waitFor();
  await checkRoleDenial(owner, report, book, { instrumentId: 1, start: '2026-01-02T15:00:00.000Z', end: '2026-01-02T16:00:00.000Z' },
    db, 'reservation', async () => {
      await field(area(owner.frame, book), 'instrumentId').selectOption('1');
      await field(area(owner.frame, book), 'start').fill('2026-01-02T15:00');
      await field(area(owner.frame, book), 'end').fill('2026-01-02T16:00');
    });
  await capture(owner, '07-schedule-reader');
}

async function run(browser, item, size) {
  const [width] = size;
  const dir = join(output, item.id, String(width));
  mkdirSync(dir, { recursive: true });
  const location = join(renderRoot, item.id);
  const result = json(join(location, 'result.json'));
  const uiValidation = result.htmlSha256 ? 'accepted' : result.diagnosticPage ? 'rejected' : 'no-html';
  const uiFile = join(location, result.diagnosticPage ?? 'ui/index.html');
  const report = { id: item.id, arm, width, uiValidation, views: [], steps: [], screens: [], csp: [], pageErrors: [],
    visualIssues: [], functionalIssues: [], denials: [], stability: {} };
  let server;
  try {
    if (!existsSync(uiFile)) throw new Error('NO_COMPLETE_HTML');
    const isLab = item.id === 'lab-r2';
    const db = join(scratch, `${item.id}-${width}.sqlite`);
    server = createKernelHttp({ contract: item.contract, uiFile, filename: db, now,
      externDir: item.externDir, actors: isLab ? { admin, member } : { scorer } });
    await server.listen();
    const capture = (view, name) => look(view, report, dir, name);
    if (isLab) await lab(browser, server, report, db, size, capture);
    else await points(await open(browser, server, scorer, size, report), report, db, capture);
    report.observationsComplete = true;
    report.interaction = report.functionalIssues.length ? 'fail' : 'pass';
  } catch (error) {
    report.interaction = uiValidation === 'no-html' ? 'unavailable' : 'fail';
    report.error = error.message;
    for (const [index, view] of report.views.entries()) {
      await look(view, report, dir, `99-failure-${index + 1}`).catch(() => {});
    }
  } finally {
    report.requests = report.views.map(view => ({ actor: view.actor.id, events: view.events }));
    await Promise.allSettled(report.views.map(view => view.context.close()));
    if (server) await server.close();
    delete report.views;
    save(join(dir, 'browser.json'), report);
  }
  console.log(`${item.id} ${arm} ${width}: ${report.interaction}${report.error ? ` ${report.error.split('\n')[0]}` : ''}`);
  const { id, interaction, observationsComplete, error, csp, pageErrors, visualIssues, functionalIssues, stability } = report;
  return { id, width, uiValidation, interaction, observationsComplete, error, csp: csp.length, pageErrors: pageErrors.length,
    visualIssues, functionalIssues, stability };
}

const browser = await chromium.launch({ headless: true, executablePath });
try {
  const cases = loadCases().filter(item => !targetCase || item.id === targetCase);
  assert.ok(cases.length);
  const results = [];
  for (const item of cases) for (const size of widths) results.push(await run(browser, item, size));
  save(join(output, 'summary.json'), { arm, browser: browser.version(), modelCalls: 0, results });
  console.log(output);
  if (results.some(row => row.interaction !== 'pass' || row.csp || row.pageErrors || row.visualIssues.length)) process.exitCode = 1;
} finally { await browser.close(); }
