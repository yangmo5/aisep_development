import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';

export const actor = (id, role) => ({ id, roles:[role] });
export const identities = {
  score: [actor('scorer', 'scorer')],
  expense: [actor('colleague-a', 'colleague'), actor('colleague-b', 'colleague'), actor('manager-a', 'manager'), actor('manager-b', 'manager')],
  booking: [actor('member-a', 'lab_member'), actor('member-b', 'lab_member')],
  practice: [actor('user-a', 'user'), actor('user-b', 'user')],
  shipment: [actor('orders', 'order_taker'), actor('shipments', 'shipper'), actor('reader', 'member')],
  tools: [actor('inventory', 'admin'), actor('borrower-a', 'member'), actor('borrower-b', 'member')],
};

const marker = id => `[data-aisep-command="${id}"]`;
export const control = (dom, id) => dom.locator(`:is(button, input[type="checkbox"], [role="button"])${marker(id)}:visible, ${marker(id)} :is(button, input[type="checkbox"], [role="button"]):visible`);
export const input = (dom, key) => dom.locator(`[data-aisep-input="${key}"]:visible`).first();
const namedButton = (dom, name) => dom.getByRole('button', { name });
const record = (view, entity, id) => view.dom.locator(`[data-aisep-entity="${entity}"][data-aisep-id="${id}"]:visible`);
const field = (record, id) => record.locator(`[data-aisep-field="${id}"]:visible`).first();
const scalar = value => value === '' || Number.isNaN(Number(value)) ? value : Number(value);

export async function seen(view, from, predicate) {
  const deadline = Date.now() + 4500;
  do {
    const event = view.events.slice(from).find(event => event.response && predicate(event));
    if (event) return event;
    await pause(20);
  } while (Date.now() < deadline);
}

async function tabTo(view, el) {
  for (let tries = 0; tries < 35; tries++) {
    await view.page.keyboard.press('Tab');
    if (await el.evaluate(node => node === node.ownerDocument.activeElement)) return;
  }
  assert.fail('Keyboard focus did not reach the selected control');
}

export async function write(view, id, el, { query, key = 1, code, keyboard = false } = {}) {
  const mark = view.events.length;
  if (keyboard) {
    await tabTo(view, el);
    view.stats.focus = await el.evaluate(node => {
      const style = getComputedStyle(node);
      return { visible:node.matches(':focus-visible'), outline:style.outline, shadow:style.boxShadow };
    });
    await view.page.keyboard.press('Space');
  } else await el.click();
  const event = await seen(view, mark, event => event.kind === 'cmd' && event.id === id);
  assert.ok(event, `${id}: clicking did not reach the command endpoint`);
  assert.equal(event.status, code ? 403 : 200, `${id}: ${JSON.stringify(event.response)}`);
  if (code) assert.equal(event.response.code, code);
  else assert.equal(event.response.id, key);
  if (query && !code) assert.ok(await seen(view, mark, row => row.index > event.index && row.kind === 'q' && row.id === query), `${id}: no ${query} readback`);
  assert.equal(view.events.slice(mark).filter(event => event.kind === 'cmd').length, 1, `${id}: duplicate write`);
  return event;
}

async function directDenial(view, id, values, code) {
  const response = await view.page.request.post(`${view.url}/api/cmd/${id}`, { data:values });
  assert.equal(response.status(), 403);
  assert.equal((await response.json()).code, code);
  view.stats.directDenials.push({ actor:view.id, id, code });
}

async function readRows(view, id) {
  const response = await view.page.request.get(`${view.url}/api/q/${id}`);
  assert.equal(response.status(), 200);
  return (await response.json()).rows;
}

async function select(locator, key) {
  if (await locator.evaluate(el => el instanceof HTMLSelectElement)) await locator.selectOption(String(key));
  else await locator.fill(String(key));
}

async function showInput(dom, key, opener) {
  const el = input(dom, key);
  const visible = await el.waitFor({ timeout:700 }).then(() => true, () => false);
  if (!visible) await opener.first().click();
  await el.waitFor();
  return el;
}

async function checkedField(view, entity, id, name, expected) {
  const node = field(record(view, entity, id), name);
  await node.waitFor();
  assert.equal(scalar((await node.innerText()).trim()), expected, `${entity}.${name}`);
}

const frames = box => Object.fromEntries(Object.entries(box).map(([name, value]) => [name, Math.round(value * 10) / 10]));
async function bounds(el) {
  const box = await el.boundingBox();
  return box && frames(box);
}

async function score({ open, look, rows, stats }) {
  const view = await open(0);
  const query = 'currentGame';
  const point = (side, first) => control(view.dom, `score${side}${first ? 'Start' : ''}`).first();
  const add = (side, first = false, keyboard = false) => write(view, `score${side}${first ? 'Start' : ''}`, point(side, first), { query, keyboard });
  const check = async (left, right, finished) => {
    await checkedField(view, 'Game', 1, 'scoreLeft', left);
    await checkedField(view, 'Game', 1, 'scoreRight', right);
    assert.deepEqual(rows('Game').map(row => [row.scoreLeft, row.scoreRight, Boolean(row.finished)]), [[left, right, finished]]);
  };
  const locations = async first => Promise.all(['Left', 'Right'].map(side => bounds(point(side, first))));
  await look(view, '01-empty');
  const start = await locations(true);
  await add('Right', true, true);
  await check(0, 1, false);
  const first = await locations(false);
  await look(view, '02-first-point');
  for (let value = 1; value < 10; value++) await add('Right');
  for (let value = 0; value < 10; value++) await add('Left');
  await check(10, 10, false);
  const tie = await locations(false);
  await look(view, '03-deuce');
  await add('Left');
  await check(11, 10, false);
  stats.actionPositions = { start, first, tie, lead:await locations(false) };
  await add('Left');
  await check(12, 10, true);
  assert.equal(rows('Game')[0].winner, 'left');
  await look(view, '04-terminal');
  const startDenial = rows('Game');
  const num = view.events.filter(event => event.kind === 'cmd').length;
  const locked = point('Left', false);
  if (await locked.count()) {
    assert.ok(!await locked.isEnabled());
    const box = await locked.boundingBox();
    await view.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await pause(150);
  assert.equal(view.events.filter(event => event.kind === 'cmd').length, num);
  await directDenial(view, 'scoreLeft', { id:1 }, 'GUARD');
  assert.deepEqual(rows('Game'), startDenial);
  const mark = view.events.length;
  await view.page.reload();
  assert.ok(await seen(view, mark, row => row.kind === 'q' && row.id === query));
  await check(12, 10, true);
  await write(view, 'resetGame', control(view.dom, 'resetGame').first(), { query });
  await check(0, 0, false);
  await look(view, '05-restart');
}

async function expense({ open, look, rows, stats }) {
  const view = await open(0);
  const submit = control(view.dom, 'submitClaim').first();
  const amount = input(view.dom, 'amount');
  const note = input(view.dom, 'note');
  const hasNote = await note.count() > 0;
  await look(view, '01-entry');
  stats.entry = { amount:await bounds(amount), submit:await bounds(submit), note:hasNote ? await bounds(note) : undefined };
  const add = async (view, reason, amount, key, noteValue) => {
    await input(view.dom, 'reason').fill(reason);
    await input(view.dom, 'amount').fill(String(amount));
    if (noteValue) await input(view.dom, 'note').fill(noteValue);
    return write(view, 'submitClaim', control(view.dom, 'submitClaim').first(), { query:'myClaims', key });
  };
  if (hasNote) {
    const old = rows('claim').find(row => row._id === 1);
    if (old) assert.equal(old.note, null);
  }
  const offset = rows('claim').length;
  await add(view, '实验材料', 200, offset + 1);
  await add(view, '统计培训', 300, offset + 2, hasNote ? '附件另行整理' : undefined);
  const mine = await readRows(view, 'myClaims');
  assert.deepEqual(mine.slice(-2).map(row => [row.amount, row.status]), [[200,'approved'], [300,'pending']]);
  if (hasNote) assert.equal(mine.at(-1).note, '附件另行整理');
  await record(view, 'claim', offset + 2).waitFor();
  await look(view, '02-results');
  const other = await open(1);
  assert.deepEqual(await readRows(other, 'myClaims'), []);
  await look(other, '03-other-colleague');
  const manager = await open(2);
  const key = offset + 2;
  const target = record(manager, 'claim', key);
  await target.waitFor();
  const scoped = control(target, 'approveClaim');
  const approve = await scoped.count() ? scoped.first() : control(manager.dom, 'approveClaim').filter({ hasText:/通过|点头|同意|批准/u }).first();
  await look(manager, '04-pending');
  await write(manager, 'approveClaim', approve, { query:'pendingApprovals', key });
  assert.equal(rows('claim').find(row => row._id === key).status, 'approved');
  await target.waitFor({ state:'hidden' });
  await look(manager, '05-approved');
  const before = rows('claim');
  await directDenial(manager, 'approveClaim', { claimId:key }, 'TARGET');
  assert.deepEqual(rows('claim'), before);
  await view.page.reload();
  await record(view, 'claim', key).waitFor();
  assert.equal((await readRows(view, 'myClaims')).at(-1).status, 'approved');
  await look(view, '06-reloaded');
}

async function booking({ open, look, rows, stats }) {
  const view = await open(0);
  await look(view, '01-empty');
  const register = async (name, key) => {
    const openForm = view.dom.locator('summary:visible').filter({ hasText:/登记|新增|添加/u });
    const el = await showInput(view.dom, 'name', await openForm.count() ? openForm : namedButton(view.dom, /登记|新增|添加/u));
    await el.fill(name);
    await write(view, 'registerInstrument', control(view.dom, 'registerInstrument').first(), { query:'listInstruments', key });
  };
  await register('离心机 A', 1);
  await register('显微镜 B', 2);
  await look(view, '02-ready');
  async function choose(current, name, key) {
    const item = namedButton(current.dom, name);
    const fallback = input(current.dom, 'instrument');
    await item.or(fallback).first().waitFor();
    if (await item.count()) await item.first().click();
    else await select(fallback, key);
  }
  async function attempt(current, start, end, key, code) {
    const startValue = `2026-12-24T${start}`, endValue = `2026-12-24T${end}`;
    const from = input(current.dom, 'startTime'), to = input(current.dom, 'endTime');
    await from.fill(startValue);
    await to.fill(endValue);
    const button = control(current.dom, 'bookInstrument').first();
    const result = await write(current, 'bookInstrument', button, { query:'instrumentBookings', key, code });
    if (code) assert.deepEqual([await from.inputValue(),await to.inputValue()], [startValue,endValue]);
    else await record(current, 'booking', key).waitFor();
    return result;
  }
  const stale = await open(1);
  await choose(view, /离心机 A/u, 1);
  await choose(stale, /离心机 A/u, 1);
  await attempt(view, '09:00', '10:00', 1);
  await attempt(view, '10:00', '11:00', 2);
  await look(view, '03-occupied');
  const before = rows('booking');
  await attempt(stale, '09:30', '10:30', 3, 'GUARD');
  assert.deepEqual(rows('booking'), before);
  await look(stale, '04-conflict');
  await choose(view, /显微镜 B/u, 2);
  await attempt(view, '09:30', '10:30', 3);
  assert.equal(rows('booking')[2].instrument, 2);
  assert.equal(rows('booking')[0].startTime, '2026-12-24T01:00:00.000Z');
  assert.equal(await record(view, 'booking', 1).count(), 0);
  await look(view, '05-other-instrument');
  await view.page.reload();
  await choose(view, /离心机 A/u, 1);
  await record(view, 'booking', 1).waitFor();
  await record(view, 'booking', 2).waitFor();
  stats.recordCount = rows('booking').length;
  await look(view, '06-reloaded');
}

async function practice({ open, look, rows }) {
  const view = await open(0);
  await look(view, '01-empty');
  for (const [index, minutes] of [15, 25].entries()) {
    await input(view.dom, 'name').fill('The Swan');
    await input(view.dom, 'targetMinutes').fill(String(minutes));
    await write(view, 'addPiece', control(view.dom, 'addPiece').first(), { query:'listPieces', key:index + 1 });
  }
  await look(view, '02-same-title');
  const target = record(view, 'piece', 2);
  await write(view, 'tickOff', control(target, 'tickOff').first(), { query:'listPieces', key:2, keyboard:true });
  assert.deepEqual(rows('piece').map(row => Boolean(row.done)), [false,true]);
  await view.page.reload();
  await target.waitFor();
  await look(view, '03-completed');
  const other = await open(1);
  assert.deepEqual(await readRows(other, 'listPieces'), []);
  const before = rows('piece');
  await directDenial(other, 'tickOff', { pieceId:1 }, 'TARGET');
  assert.deepEqual(rows('piece'), before);
}

async function shipment({ open, look, rows }) {
  const view = await open(0);
  await look(view, '01-empty');
  for (const [index, qty] of [17, 13].entries()) {
    await input(view.dom, 'total_qty').fill(String(qty));
    await write(view, 'createOrder', control(view.dom, 'createOrder').first(), { query:'orderList', key:index + 1 });
  }
  const shipper = await open(1);
  const target = record(shipper, 'order', 1);
  for (const qty of [5, 4, 8]) {
    const amount = await showInput(shipper.dom, 'qty', control(target, 'registerShipment'));
    await amount.fill(String(qty));
    const submit = control(shipper.dom, 'registerShipment').filter({ hasText:/确认|登记|提交|保存/u }).last();
    await write(shipper, 'registerShipment', submit, { query:'orderList' });
    if (qty === 5) {
      await checkedField(shipper, 'order', 1, 'remaining_qty', 12);
      await look(shipper, '02-partial');
    }
  }
  assert.deepEqual(rows('order').map(row => row.remaining_qty), [0,13]);
  const before = rows('order');
  await directDenial(shipper, 'registerShipment', { order_id:1, qty:1 }, 'GUARD');
  assert.deepEqual(rows('order'), before);
  await shipper.page.reload();
  await checkedField(shipper, 'order', 1, 'remaining_qty', 0);
  await look(shipper, '03-completed');
}

async function tools({ open, look, rows }) {
  const admin = await open(0);
  await look(admin, '01-empty');
  for (const [index, name] of ['A-01', 'A-02'].entries()) {
    await input(admin.dom, 'toolNo').fill(name);
    await write(admin, 'addTool', control(admin.dom, 'addTool').first(), { query:'listTools', key:index + 1 });
  }
  const first = await open(1), second = await open(2);
  await write(first, 'borrowTool', control(record(first, 'tool', 1), 'borrowTool').first(), { query:'listTools' });
  await look(first, '02-borrowed');
  const before = rows('tool');
  await directDenial(second, 'returnTool', { toolId:1 }, 'GUARD');
  assert.deepEqual(rows('tool'), before);
  await write(second, 'borrowTool', control(record(second, 'tool', 2), 'borrowTool').first(), { query:'listTools', key:2 });
  await first.page.reload();
  const own = (await readRows(first, 'myBorrowed')).map(row => row._id);
  assert.deepEqual(own, [1]);
  await look(first, '03-reloaded');
  await write(first, 'returnTool', control(record(first, 'tool', 1), 'returnTool').first(), { query:'listTools' });
  assert.deepEqual(rows('tool').map(row => row.status), ['free','borrowed']);
}

export const journeys = { score, expense, booking, practice, shipment, tools };
