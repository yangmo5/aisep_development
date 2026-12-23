import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../client/aisep-client.js', import.meta.url), 'utf8');

test('DOM tokens select typed query rows without widening the capability or parent filter', () => {
  const window = { addEventListener() {} };
  runInNewContext(source, { window });
  const a = { _id: 1, group: 11, label: '同名' };
  const b = { _id: 2, group: 12, label: '同名' };
  const c = { _id: 3, group: 12, label: '同名' };
  const rows = [a, b, c];
  const cap = { ids: [1, 2, 9], availability: 'select-record' };
  const { actionRows, recordFromDom } = window.aisep;
  assert.equal(recordFromDom(rows, '2'), b);
  for (const token of ['02', ' 2', '2e0', '2.0', '同名', '9', 0, null, undefined]) {
    assert.equal(recordFromDom(rows, token), undefined, String(token));
  }
  assert.equal(recordFromDom([{ _id: '2' }], '2'), undefined);
  assert.deepEqual(actionRows(cap, rows, { field: 'group', id: 12 }), [b]);
  assert.deepEqual(actionRows(cap, rows, { field: 'group', id: 11 }), [a]);
  assert.deepEqual(actionRows(cap, rows, { field: 'group', id: '12' }), []);
  assert.deepEqual(actionRows(cap, rows), [a, b]);
  assert.equal(actionRows({ ...cap, availability: 'unavailable' }, rows).length, 0);
  assert.deepEqual(cap.ids, [1, 2, 9]);
});

test('the command transport types declared references and preserves numeric-looking account and text values', async () => {
  const window = { addEventListener() {} };
  window.parent = window;
  const sent = [];
  const caps = { commands: [{ id: 'record', input: [
    { id: 'parent', type: 'ref(Group)' }, { id: 'child', type: 'ref(Item)' },
    { id: 'assignee', type: 'actor' }, { id: 'label', type: 'text' },
  ] }], queries: [] };
  runInNewContext(source, { window, async fetch(path, options) {
    if (path === '/api/caps') return { ok: true, async json() { return caps; } };
    sent.push(JSON.parse(options.body));
    return { ok: true, async json() { return { status: 'ok' }; } };
  } });
  await window.aisep.caps();
  await window.aisep.command('record', { parent: '12', child: '2', assignee: '001', label: '002' });
  assert.deepEqual(sent, [{ parent: 12, child: 2, assignee: '001', label: '002' }]);
});
