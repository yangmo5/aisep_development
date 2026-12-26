import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createKernelHttp } from '../../../../../code/kernel/http.mjs';

const cases = {
  expense: { request: '97b82c3a-bf2c-469c-b4ff-b006c5e6f815', firstBrowser: 'expense/first-1440/browser.json' },
  tools: { request: '55382544-ee04-42ae-b36b-ad9fc19a448a', firstBrowser: 'tools/first-1440/browser.json' },
  shipment: { request: 'cca7f8a6-3a45-4e05-82be-c083abea5a3d', firstBrowser: 'shipment/first-1440/browser.json' },
};
const directory = fileURLToPath(new URL('./', import.meta.url));
const wantBrowser = process.argv[2] === '--browser';
assert.ok(process.argv.length === 2 || (wantBrowser && process.argv.length === 3), 'Usage: node run.mjs [--browser]');
const output = mkdtempSync(join(directory, wantBrowser ? 'chrome-' : 'api-'));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const asJson = file => JSON.parse(readFileSync(file, 'utf8'));
const sortRows = rows => [...rows].sort((a, b) => a._id - b._id);
const apiQuery = operation => `/api/q/${operation}`;
const apiCommand = operation => `/api/cmd/${operation}`;
const dbFiles = filename => ['', '-journal', '-wal', '-shm'].map(suffix => filename + suffix).filter(file => existsSync(file));

function sourceFor(name) {
  const { request, firstBrowser } = cases[name];
  const project = new URL(`../../studio/${name}/`, import.meta.url);
  const archive = new URL(`requests/${request}/`, project);
  const receipt = new URL('receipt.json', project);
  const contract = new URL('snapshot/contract.json', archive);
  const ui = new URL('generation/ui/index.html', archive);
  const generation = new URL('generation/contract.json', archive);
  const files = [receipt, contract, generation, ui, new URL('turn.json', archive),
    new URL('../first-pass.md', import.meta.url), new URL(`../${firstBrowser}`, import.meta.url)];
  const fingerprints = () => Object.fromEntries(files.map(file => [relative(directory, fileURLToPath(file)).replaceAll('\\', '/'), hash(file)]));
  const original = asJson(receipt);
  const turn = asJson(new URL('turn.json', archive));
  assert.equal(original.status, 'prototype');
  assert.equal(original.currentVersion, 1);
  assert.equal(turn.requestId, request);
  assert.equal(turn.status, 'prototype');
  assert.equal(hash(contract), hash(generation), `${name} installed snapshot differs from final contract`);
  return { contract: asJson(contract), uiFile: fileURLToPath(ui), original, request, fingerprints };
}

async function withCase(name, exercise, browser) {
  const receipt = { case: name, checks: [], exchanges: [], browser: { pages: [], requests: [], messages: [], observations: [] } };
  const contexts = [];
  const views = new Map();
  const filename = join(output, `${name}.sqlite`);
  let source;
  let server;
  try {
    source = sourceFor(name);
    receipt.source = { project: source.original.projectId, version: source.original.currentVersion,
      request: source.request, before: source.fingerprints() };
    const actors = Object.fromEntries(source.contract.roles.flatMap(role => [1, 2].map(index => {
      const id = `${role}-${index}`;
      return [id, { id, roles: [role] }];
    })));
    server = createKernelHttp({ contract: source.contract, uiFile: source.uiFile, filename, actors });
    await server.listen(0);
    const origin = server.url();
    assert.ok(!['4383', '4385'].includes(new URL(origin).port));
    receipt.fixture = { origin, actors: Object.keys(actors), database: 'new on-disk SQLite' };
    const queries = id => source.contract.queries.filter(rule => rule.roles.includes(actors[id].roles[0])).map(rule => rule.id);

    async function call(id, route, input) {
      const command = input !== undefined;
      const method = command ? 'POST' : 'GET';
      const response = await fetch(origin + route, {
        method, redirect: 'error', signal: AbortSignal.timeout(6000),
        headers: { Cookie: server.sessionCookie(actors[id]), ...(command && { 'Content-Type': 'application/json' }) },
        body: command ? JSON.stringify(input) : undefined,
      });
      const value = await response.json();
      const exchange = { actor: id, method, route, input, http: response.status, value };
      receipt.exchanges.push(exchange);
      return exchange;
    }

    async function read(id, operation) {
      const response = await call(id, apiQuery(operation));
      assert.equal(response.http, 200);
      assert.equal(response.value.status, 'ok');
      return sortRows(response.value.rows);
    }

    async function equalRows(id, operation, expected) {
      const rows = await read(id, operation);
      assert.deepEqual(rows, expected, `${id} ${operation}`);
      return rows;
    }

    async function caps(id, operation, expectedIds) {
      const response = await call(id, '/api/caps');
      assert.equal(response.http, 200);
      const action = response.value.commands.find(command => command.id === operation);
      assert.deepEqual(action?.ids, expectedIds);
      return response.value;
    }

    async function readActor(id) {
      const state = {};
      for (const operation of queries(id)) state[operation] = await read(id, operation);
      return state;
    }

    async function state(ids) {
      const view = {};
      for (const id of ids) view[id] = await readActor(id);
      const files = Object.fromEntries(dbFiles(filename).map(file => [relative(output, file), hash(file)]));
      return { view, files };
    }

    async function deny(label, id, operation, input, expectedCode, witnesses) {
      const check = { label, actor: id, operation, input, mode: 'public HTTP', before: await state(witnesses) };
      receipt.checks.push(check);
      const result = await call(id, apiCommand(operation), input);
      check.reply = result;
      check.after = await state(witnesses);
      assert.deepEqual(check.after, check.before, `${label} changed readback or persisted data`);
      assert.equal(result.http, 403, label);
      assert.equal(result.value.status, 'denied', label);
      assert.equal(result.value.code, expectedCode, label);
      check.passed = true;
    }

    function nextResponse(view, route, method = 'GET') {
      return view.page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === origin && url.pathname === route && response.request().method() === method;
      }, { timeout: 7500 });
    }

    async function browserReply(response) {
      const request = response.request();
      return { route: new URL(response.url()).pathname, method: request.method(),
        input: request.method() === 'POST' ? request.postDataJSON() : undefined,
        http: response.status(), value: await response.json() };
    }

    async function open(id) {
      if (!browser) return;
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
      contexts.push(context);
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await context.addCookies([{ name: 'aisep_session', value: server.sessionCookie(actors[id]).slice('aisep_session='.length),
        url: origin, httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      page.setDefaultTimeout(6000);
      const view = { page, frame: page.frameLocator('iframe'), posts: [] };
      views.set(id, view);
      page.on('request', request => {
        const url = new URL(request.url());
        if (url.origin !== origin || !url.pathname.startsWith('/api/')) return;
        const sent = { actor: id, method: request.method(), route: url.pathname };
        receipt.browser.requests.push(sent);
        if (sent.method === 'POST') view.posts.push(sent);
      });
      page.on('pageerror', error => receipt.browser.messages.push({ actor: id, kind: 'pageerror', text: error.message }));
      page.on('console', message => {
        if (['error', 'warning'].includes(message.type())) receipt.browser.messages.push({ actor: id, kind: message.type(), text: message.text() });
      });
      const replies = Promise.all(queries(id).map(query => nextResponse(view, apiQuery(query)).then(browserReply)));
      await page.goto(origin);
      assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
      const initial = await replies;
      assert.ok(initial.every(query => query.http === 200 && query.value.status === 'ok'));
      receipt.browser.pages.push({ actor: id, initial });
      return view;
    }

    async function apply(label, id, operation, input, click) {
      const view = views.get(id);
      const check = { label, actor: id, operation, input, mode: view ? 'archived HTML in Chrome' : 'public HTTP' };
      receipt.checks.push(check);
      if (view) {
        const [reply, reads] = await Promise.all([
          nextResponse(view, apiCommand(operation), 'POST').then(browserReply),
          Promise.all(queries(id).map(query => nextResponse(view, apiQuery(query)).then(browserReply))),
          click(view.frame),
        ]);
        check.reply = reply;
        check.pageReadback = reads;
        assert.deepEqual(reply.input, input);
      } else {
        check.reply = await call(id, apiCommand(operation), input);
      }
      assert.equal(check.reply.http, 200, label);
      assert.equal(check.reply.value.status, 'ok', label);
      assert.ok(Number.isInteger(check.reply.value.id), `${label} omitted record number`);
      check.readback = await readActor(id);
      for (const pageRead of check.pageReadback ?? []) {
        assert.equal(pageRead.http, 200);
        assert.equal(pageRead.value.status, 'ok');
        assert.deepEqual(sortRows(pageRead.value.rows), check.readback[pageRead.route.slice('/api/q/'.length)]);
      }
      check.passed = true;
      return check.reply.value.id;
    }

    async function shot(id, label) {
      const view = views.get(id);
      const file = `${name}-${label}.png`;
      if (view) await view.page.screenshot({ path: join(output, file) });
      return file;
    }

    function observe(label, data) {
      receipt.browser.observations.push({ label, ...data });
    }

    await exercise({ apply, caps, deny, equalRows, observe, open, shot, state });
    assert.deepEqual(receipt.browser.messages.filter(message => message.kind === 'pageerror'), []);
    const browserCommands = receipt.checks.filter(check => check.mode === 'archived HTML in Chrome');
    assert.equal(receipt.browser.requests.filter(sent => sent.method === 'POST').length, browserCommands.length);
    receipt.outcome = 'passed';
  } catch (error) {
    receipt.outcome = 'failed';
    receipt.error = { name: error.name, message: error.message, stack: error.stack };
    process.exitCode = 1;
  } finally {
    for (const context of contexts) await context.close();
    if (server) await server.close();
    receipt.finalDatabaseFiles = Object.fromEntries(dbFiles(filename).map(file => [relative(output, file), hash(file)]));
    for (const file of dbFiles(filename)) unlinkSync(file);
    if (source) {
      receipt.source.after = source.fingerprints();
      receipt.source.unchanged = JSON.stringify(receipt.source.before) === JSON.stringify(receipt.source.after);
      if (!receipt.source.unchanged) {
        receipt.outcome = 'failed';
        process.exitCode = 1;
      }
    }
    receipt.finishedAt = new Date().toISOString();
    writeFileSync(join(output, `${name}.json`), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
    console.log(name, receipt.outcome, receipt.error?.message ?? '');
  }
  return { case: name, outcome: receipt.outcome, steps: receipt.checks.length, sourceUnchanged: receipt.source?.unchanged };
}

const record = (frame, entity, id) => frame.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]`);

async function expense(test) {
  const { apply, caps, deny, equalRows, open, shot } = test;
  const a = 'colleague-1', b = 'colleague-2', manager = 'manager-1';
  const witnesses = [a, b, manager];
  await equalRows(a, 'myClaims', []);
  await equalRows(b, 'myClaims', []);
  await equalRows(manager, 'pendingApprovals', []);
  const aView = await open(a);

  async function submit(actor, reason, amount) {
    const id = await apply(`submit ${amount}`, actor, 'submitClaim', { reason, amount }, async frame => {
      await frame.getByLabel('事由').fill(reason);
      await frame.getByLabel('金额（元）').fill(String(amount));
      await frame.getByRole('button', { name: '提交报销' }).click();
    });
    return { _id: id, reason, amount, status: amount <= 200 ? 'approved' : 'pending' };
  }

  const automatic = await submit(a, '试用资料 200', 200);
  await equalRows(a, 'myClaims', [automatic]);
  await equalRows(manager, 'pendingApprovals', []);
  const pending = await submit(a, '试用培训 201', 201);
  await equalRows(a, 'myClaims', [automatic, pending]);
  await equalRows(manager, 'pendingApprovals', [{ ...pending, _createdBy: a }]);
  await equalRows(b, 'myClaims', []);
  await open(b);
  const control = await submit(b, '试用耗材 241', 241);
  await equalRows(b, 'myClaims', [control]);
  await equalRows(a, 'myClaims', [automatic, pending]);
  await equalRows(manager, 'pendingApprovals', [{ ...pending, _createdBy: a }, { ...control, _createdBy: b }]);
  await caps(manager, 'approveClaim', [pending._id, control._id]);
  const managerView = await open(manager);
  if (managerView) {
    await record(managerView.frame, 'claim', pending._id).waitFor();
    assert.equal(await managerView.frame.getByRole('button', { name: '提交报销' }).count(), 0);
    assert.equal(await aView.frame.getByRole('button', { name: '点头通过' }).count(), 0);
    await shot(manager, 'pending-201-and-control');
  }

  await deny('submitter cannot approve own pending claim', a, 'approveClaim', { claimId: pending._id }, 'ROLE', witnesses);
  await deny('manager cannot submit a claim', manager, 'submitClaim', { reason: '拒绝样本', amount: 201 }, 'ROLE', witnesses);

  const approvedId = await apply('manager approves 201', manager, 'approveClaim', { claimId: pending._id },
    frame => record(frame, 'claim', pending._id).getByRole('button', { name: '点头通过' }).click());
  assert.equal(approvedId, pending._id);
  await equalRows(a, 'myClaims', [automatic, { ...pending, status: 'approved' }]);
  await equalRows(b, 'myClaims', [control]);
  await equalRows(manager, 'pendingApprovals', [{ ...control, _createdBy: b }]);
  if (aView) {
    await aView.page.reload();
    await record(aView.frame, 'claim', pending._id).getByText('已通过', { exact: true }).waitFor();
    assert.equal(await record(aView.frame, 'claim', control._id).count(), 0);
    await shot(a, 'owner-approved-201');
  }
}

async function toolsCase(test) {
  const { apply, caps, deny, equalRows, open, shot } = test;
  const admin = 'admin-1', a = 'member-1', b = 'member-2';
  await equalRows(admin, 'listTools', []);
  await open(admin);
  const add = async toolNo => {
    const id = await apply(`register ${toolNo}`, admin, 'addTool', { toolNo }, async frame => {
      await frame.getByLabel('编号', { exact: true }).fill(toolNo);
      await frame.getByRole('button', { name: '放入工具' }).click();
    });
    return { _id: id, toolNo, status: 'free' };
  };
  const first = await add('A-01');
  await equalRows(admin, 'listTools', [first]);
  const other = await add('A-02');
  await equalRows(a, 'listTools', [first, other]);
  const aView = await open(a);
  const borrow = (id, tool) => apply(`${id} borrows ${tool.toolNo}`, id, 'borrowTool', { toolId: tool._id },
    frame => frame.locator('#toolList').locator(`[data-aisep-id="${tool._id}"]`).getByRole('button', { name: '借用' }).click());
  assert.equal(await borrow(a, first), first._id);
  const heldFirst = { ...first, status: 'borrowed' };
  await equalRows(a, 'myBorrowed', [heldFirst]);
  await equalRows(b, 'listTools', [heldFirst, other]);
  await equalRows(b, 'myBorrowed', []);
  const bView = await open(b);
  assert.equal(await borrow(b, other), other._id);
  const heldOther = { ...other, status: 'borrowed' };
  await equalRows(b, 'myBorrowed', [heldOther]);
  await equalRows(b, 'listTools', [heldFirst, heldOther]);
  await caps(b, 'returnTool', [other._id]);
  if (bView) {
    await bView.frame.locator('#mineList').getByRole('button', { name: '归还' }).waitFor();
    assert.equal(await bView.frame.locator(`#mineList [data-aisep-id="${first._id}"]`).count(), 0);
  }
  await deny('non-borrower cannot return A-01', b, 'returnTool', { toolId: first._id }, 'GUARD', [admin, a, b]);
  const returned = await apply('borrower returns A-01', a, 'returnTool', { toolId: first._id },
    frame => frame.locator(`#mineList [data-aisep-id="${first._id}"]`).getByRole('button', { name: '归还' }).click());
  assert.equal(returned, first._id);
  await equalRows(a, 'myBorrowed', []);
  await equalRows(b, 'myBorrowed', [heldOther]);
  await equalRows(b, 'listTools', [first, heldOther]);
  if (aView) {
    await aView.frame.locator(`#toolList [data-aisep-id="${first._id}"]`).getByText('空闲', { exact: true }).waitFor();
    await aView.frame.locator(`#toolList [data-aisep-id="${other._id}"]`).getByText('借出', { exact: true }).waitFor();
    await shot(a, 'owner-returned-other-still-borrowed');
  }
}

async function shipment(test) {
  const { apply, deny, equalRows, observe, open, shot, state } = test;
  const orderTaker = 'order_taker-1', shipper = 'shipper-1', member = 'member-1';
  const witnesses = [orderTaker, shipper, member];
  await equalRows(orderTaker, 'orderList', []);
  await open(orderTaker);
  const order = async total => {
    const id = await apply(`create order of ${total}`, orderTaker, 'createOrder', { total_qty: total }, async frame => {
      await frame.locator('input[name="total_qty"]').fill(String(total));
      await frame.getByRole('button', { name: '登记订单', exact: true }).click();
    });
    return { _id: id, total_qty: total, shipped_qty: 0, remaining_qty: total };
  };
  const first = await order(17);
  await equalRows(orderTaker, 'orderList', [first]);
  const control = await order(13);
  await equalRows(shipper, 'orderList', [first, control]);
  const view = await open(shipper);
  const submit = async (frame, qty) => {
    if (!await frame.locator('input[name="qty"]').isVisible()) {
      await record(frame, 'order', first._id).getByRole('button', { name: '登记发货', exact: true }).click();
    }
    await frame.locator('input[name="qty"]').fill(String(qty));
    await frame.getByRole('button', { name: '登记本次发货' }).click();
  };
  const ship = async (qty, shipped) => {
    const id = await apply(`dispatch ${qty}`, shipper, 'registerShipment', { order_id: first._id, qty },
      frame => submit(frame, qty));
    assert.equal(id, first._id);
    const expected = { ...first, shipped_qty: shipped, remaining_qty: 17 - shipped };
    await equalRows(member, 'orderList', [expected, control]);
    return expected;
  };
  await ship(5, 5);
  await ship(4, 9);
  if (view) {
    const row = record(view.frame, 'order', first._id);
    await row.locator('[data-aisep-field="remaining_qty"]').filter({ hasText: /^8$/u }).waitFor();
    await shot(shipper, 'remaining-8');
    const before = await state(witnesses);
    const postCount = view.posts.length;
    await row.getByRole('button', { name: '登记发货', exact: true }).click();
    await view.frame.locator('input[name="qty"]').fill('9');
    const button = view.frame.getByRole('button', { name: '登记本次发货' });
    const disabled = await button.isDisabled();
    assert.equal(disabled, true);
    const hint = view.frame.getByText('已超过当前欠数，本次最多可录 8 件。', { exact: true });
    await hint.waitFor();
    const box = await button.boundingBox();
    assert.ok(box);
    await view.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await view.page.waitForTimeout(300);
    const after = await state(witnesses);
    observe('overship button', { disabled, hint: await hint.innerText(), commandCount: view.posts.length - postCount,
      before, after, screenshot: await shot(shipper, 'overship-blocked') });
    assert.equal(view.posts.length, postCount);
    assert.deepEqual(after, before);
  }
  await deny('9 exceeds the remaining 8', shipper, 'registerShipment', { order_id: first._id, qty: 9 }, 'GUARD', witnesses);
  const completed = await ship(8, 17);
  await deny('completed order refuses another unit', shipper, 'registerShipment', { order_id: first._id, qty: 1 }, 'GUARD', witnesses);
  await equalRows(shipper, 'orderList', [completed, control]);
  if (view) {
    const row = record(view.frame, 'order', first._id);
    const second = record(view.frame, 'order', control._id);
    await view.page.reload();
    await row.getByText('已发完', { exact: true }).waitFor();
    const shown = {
      shipped: await row.locator('[data-aisep-field="shipped_qty"]').innerText(),
      remaining: await row.locator('[data-aisep-field="remaining_qty"]').innerText(),
      disabled: await row.getByRole('button', { name: '登记发货', exact: true }).isDisabled(),
      otherShipped: await second.locator('[data-aisep-field="shipped_qty"]').innerText(),
      otherRemaining: await second.locator('[data-aisep-field="remaining_qty"]').innerText(),
      otherEnabled: await second.getByRole('button', { name: '登记发货', exact: true }).isEnabled(),
    };
    observe('completed order after reload', { ...shown, screenshot: await shot(shipper, 'completed-and-control-after-reload') });
    assert.deepEqual(shown, { shipped: '17', remaining: '0', disabled: true, otherShipped: '0', otherRemaining: '13', otherEnabled: true });
  }
}

let browser;
const summary = { startedAt: new Date().toISOString(), mode: wantBrowser ? 'Chrome and public HTTP' : 'public HTTP', liveModelCalls: 0, cases: [] };
try {
  if (wantBrowser) {
    const require = createRequire(new URL('../../../../../code/package.json', import.meta.url));
    const { chromium } = require('playwright');
    const executablePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
    browser = await chromium.launch({ executablePath, headless: true });
    summary.chrome = browser.version();
  }
  for (const [name, exercise] of Object.entries({ expense, tools: toolsCase, shipment })) {
    summary.cases.push(await withCase(name, exercise, browser));
  }
} catch (error) {
  summary.error = { message: error.message, stack: error.stack };
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  summary.finishedAt = new Date().toISOString();
  writeFileSync(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  console.log(relative(directory, output));
}
