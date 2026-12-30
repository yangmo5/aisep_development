import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { desktop } from '../ladder/browser.mjs';
import { renderPresentationHtml } from '../render/index.mjs';
import { tempFile } from './database.mjs';
import { example, alice } from './example.mjs';

async function exercise(t, value, { wrongField = false, numericDisplay = false } = {}) {
  const contract = example();
  contract.entities[0].fields.find(field => field.id === 'qty').max = 2000;
  contract.invariants = [];
  if (wrongField) {
    contract.entities[0].fields.push({ id: 'other', type: 'integer', required: true, default: value });
    contract.commands[0].modifies.push('item.other');
    contract.queries[0].fields.push('other');
  }
  const presentation = { version: 'aisep-p/1', views: [{ id: 'work', title: 'Work', root: { id: 'root', type: 'stack', children: [
    { id: 'form', type: 'form', command: 'create', submitLabel: 'Save', fields: [
      { name: 'qty', label: 'Moment', widget: 'minute-of-day', required: true },
    ] },
    { id: 'table', type: 'table', query: 'own', columns: [{ field: wrongField ? 'other' : 'qty', label: 'Moment',
      kind: numericDisplay ? 'number' : 'minute-of-day' }] },
  ] } }] };
  const dir = dirname(tempFile(t)), uiFile = join(dir, 'index.html');
  writeFileSync(uiFile, renderPresentationHtml({ contract, presentation, lang: 'en' }));
  const level = { browser: { by: 'a', do: 'write', input: { Moment: value } } };
  const binding = { actors: { a: alice }, actions: { write: { id: 'create', entity: 'item', inputs: { Moment: 'qty' } } },
    button: 'Save', queries: [{ id: 'own', entity: 'item', fields: { Moment: 'qty' } }], compare: ['Moment'], outside: [] };
  return desktop({ dir, level, contract, uiFile, binding });
}

test('independent browser checks clock and boundary values against numeric writes and rendered fields', { timeout: 45000 }, async t => {
  for (const value of [0, 579, 1440, 1500]) assert.equal((await exercise(t, value)).passed, true, String(value));
  assert.equal((await exercise(t, 579, { numericDisplay: true })).passed, true);
});

test('a matching clock shown in a different field cannot pass the independent check', { timeout: 30000 }, async t => {
  await assert.rejects(exercise(t, 579, { wrongField: true }), /Visible record does not show Moment/u);
});
