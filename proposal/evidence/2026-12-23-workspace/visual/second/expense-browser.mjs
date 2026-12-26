import assert from 'node:assert/strict';
import { control, input, seen, write } from '../browser-cases.mjs';

const visibleRow = (view, key) => view.dom.locator(`[data-aisep-entity="claim"][data-aisep-id="${key}"]:visible`);
const statusOf = row => row.locator('[data-aisep-field="status"]');

export async function expenseJourney({ open, look, rows, stats }) {
  const employee = await open(0);
  const submit = control(employee.dom, 'submitClaim').first();
  const reason = input(employee.dom, 'reason');
  const amount = input(employee.dom, 'amount');
  await submit.waitFor();
  await look(employee, '01-entry');
  stats.entry = { amount:await amount.boundingBox(), submit:await submit.boundingBox() };
  assert.ok(stats.entry.amount.height >= 48);
  assert.ok(stats.entry.submit.x > stats.entry.amount.x);
  assert.ok(Math.abs(stats.entry.amount.y - stats.entry.submit.y) < 2);
  assert.ok(await amount.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));

  await reason.fill('保留的事由');
  await amount.fill('0');
  await submit.click();
  assert.equal(await reason.inputValue(), '保留的事由');
  assert.equal(await amount.inputValue(), '0');
  assert.ok(await amount.evaluate(node => !node.validity.valid));
  assert.equal(employee.events.filter(event => event.kind === 'cmd').length, 0);
  assert.deepEqual(rows('claim'), []);
  stats.invalidInputPreserved = true;

  for (const [index, title, value] of [[1,'实验材料',200], [2,'统计培训',300]]) {
    await reason.fill(title);
    await amount.fill(String(value));
    const from = employee.events.length;
    if (index === 1) await write(employee, 'submitClaim', submit, { key:index, query:'myClaims' });
    else {
      await amount.press('Enter');
      const posted = await seen(employee, from, event => event.kind === 'cmd' && event.id === 'submitClaim');
      assert.equal(posted?.response.id, index);
      stats.enterSubmitted = true;
    }
    assert.ok(await seen(employee, from, event => event.kind === 'q' && event.id === 'myClaims' &&
      event.response.rows?.some(row => row._id === index && row.amount === value)));
    await visibleRow(employee, index).waitFor();
    assert.equal(await statusOf(visibleRow(employee, index)).innerText(), index === 1 ? '已通过' : '待审批');
    assert.equal(employee.events.slice(from).filter(event => event.kind === 'cmd').length, 1);
  }
  assert.deepEqual(rows('claim').map(row => [row.amount, row.status]), [[200,'approved'],[300,'pending']]);
  await look(employee, '02-results');

  const other = await open(1);
  const privateRead = await seen(other, 0, event => event.kind === 'q' && event.id === 'myClaims');
  assert.deepEqual(privateRead.response.rows, []);
  assert.equal(await visibleRow(other, 2).count(), 0);
  await look(other, '03-other-colleague');

  const manager = await open(2);
  const stale = await open(3);
  const toApprove = view => control(visibleRow(view, 2), 'approveClaim').first();
  await toApprove(stale).waitFor();
  await toApprove(manager).waitFor();
  assert.equal(await visibleRow(manager, 1).count(), 0);
  await look(manager, '04-pending');
  await write(manager, 'approveClaim', toApprove(manager), { query:'pendingApprovals', key:2 });
  await visibleRow(manager, 2).waitFor({ state:'hidden' });
  await look(manager, '05-approved');
  const before = rows('claim');
  assert.equal(before[1].status, 'approved');

  const mark = stale.events.length;
  const refusal = await write(stale, 'approveClaim', toApprove(stale), { code:'TARGET', key:2 });
  assert.equal(refusal.input.claimId, 2);
  const readback = await seen(stale, mark, event => event.index > refusal.index && event.kind === 'q' && event.id === 'pendingApprovals');
  assert.ok(readback);
  assert.deepEqual(readback.response.rows, []);
  assert.deepEqual(rows('claim'), before);
  await visibleRow(stale, 2).waitFor({ state:'hidden' });
  await stale.dom.getByText('这笔报销已不可审批，待办列表已更新。', { exact:true }).waitFor();
  await look(stale, '06-stale-denied');

  const last = employee.events.length;
  await employee.page.reload();
  assert.ok(await seen(employee, last, event => event.kind === 'q' && event.id === 'myClaims' &&
    event.response.rows?.some(row => row._id === 2 && row.status === 'approved')));
  await visibleRow(employee, 2).waitFor();
  assert.equal(await statusOf(visibleRow(employee, 2)).innerText(), '已通过');
  await look(employee, '07-reloaded');
}
