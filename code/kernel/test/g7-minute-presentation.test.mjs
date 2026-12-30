import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatePresentation, walkPresentationNode } from '../dsl/presentation.mjs';
import { generateNativePresentation } from '../gen/presentation-gen.mjs';
import { archiveAvailable, archivedFixture, syntheticClockPatch } from './g7-time-fixture.mjs';

test('an explicit minute-of-day presentation hint binds only to integers', { skip: !archiveAvailable }, () => {
  const { contract, presentation } = archivedFixture();
  const marked = syntheticClockPatch(presentation);
  assert.equal(validatePresentation(contract, marked).ok, true);
  let form, table;
  for (const view of marked.views) walkPresentationNode(view.root, node => {
    if (node.id === 'form_cCreateBooking') form = node;
    if (node.id === 'tbl_qBookings') table = node;
  });
  form.fields.find(field => field.name === 'equipment').widget = 'minute-of-day';
  table.columns.find(column => column.field === 'date').kind = 'minute-of-day';
  const errors = validatePresentation(contract, marked).errors.filter(error => error.code === 'INVALID_TIME_BINDING');
  assert.equal(errors.length, 2);
  assert.match(errors[0].path + ' ' + errors[1].path, /equipment/u);
  assert.match(errors[0].path + ' ' + errors[1].path, /date/u);
});

test('the archived page remains explicitly numeric until a format is chosen', { skip: !archiveAvailable }, () => {
  const { presentation } = archivedFixture();
  let form;
  for (const view of presentation.views) walkPresentationNode(view.root, node => {
    if (node.id === 'form_cCreateBooking') form = node;
  });
  assert.equal(form.fields.find(field => field.name === 'startMin').widget, 'number');
  assert.equal(form.fields.find(field => field.name === 'date').widget, 'text');
});

test('a synthetic local P patch receives format guidance and preserves business bindings', { skip: !archiveAvailable }, async () => {
  const { contract, presentation, labels } = archivedFixture();
  const marked = syntheticClockPatch(presentation);
  const nodes = new Map();
  for (const view of marked.views) walkPresentationNode(view.root, node => nodes.set(node.id, node));
  let calls = 0, guide = '';
  const out = await generateNativePresentation({ contract, labels: structuredClone(labels), previous: { contract, presentation, labels },
    cosmetic: true, request: '开始和结束的整数是从当天零点起的分钟，请用时分选择并显示，保留其他内容。',
    ask: async (_stage, instruction) => {
      calls++;
      guide = instruction;
      return JSON.stringify({ summary: 'synthetic format patch', ops: [
        { op: 'update', id: 'form_cCreateBooking', set: { fields: nodes.get('form_cCreateBooking').fields } },
        { op: 'update', id: 'tbl_qBookings', set: { columns: nodes.get('tbl_qBookings').columns } },
      ] });
    },
  });
  assert.equal(calls, 1);
  assert.match(guide, /minute-of-day/u);
  assert.equal(out.mode, 'patch');
  assert.deepEqual(out.presentation.views, marked.views);
  assert.equal(validatePresentation(contract, out.presentation).ok, true);
});
