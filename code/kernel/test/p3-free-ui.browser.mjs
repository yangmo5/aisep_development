import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { generateUi } from '../gen/ui-pipeline.mjs';
import { tempFile } from './database.mjs';
import { example } from './example.mjs';

const html = (display, startup = '') => `<!doctype html><html><head><title>Personal tool</title></head><body>
<main></main><script>(async () => {
  await aisep.caps(); ${startup}
  const { rows } = await aisep.query('own', {});
  for (const row of rows) {
    const record = document.createElement('article');
    record.dataset.aisepEntity = 'item'; record.dataset.aisepId = row._id;
    const value = document.createElement('span'); value.dataset.aisepField = 'qty';
    value.textContent = ${display}; record.append(value); document.querySelector('main').append(record);
  }
})()</script></body></html>`;

test('a free page cannot issue a business command during initial rendering', { timeout: 30000 }, async t => {
  const source = html('row.qty', "await aisep.command('create', {qty: 4});");
  await assert.rejects(generateUi({ contract: example(), dir: dirname(tempFile(t)), authoredHtml: source }),
    error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_AUTO_COMMAND');
});

test('a free page cannot attach an invented value to an actual query record', { timeout: 30000 }, async t => {
  const source = html('999');
  await assert.rejects(generateUi({ contract: example(), dir: dirname(tempFile(t)), authoredHtml: source }),
    error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_RECORD_VALUE');
});

test('a free page cannot persist its own business records in browser storage', { timeout: 30000 }, async t => {
  const source = html('row.qty', "localStorage.setItem('rows', JSON.stringify([{qty: 4}]));");
  await assert.rejects(generateUi({ contract: example(), dir: dirname(tempFile(t)), authoredHtml: source }),
    error => error.code === 'UI_INVALID' && error.failure?.code === 'UI_LOCAL_STORAGE');
});

test('a free page may display the actual authorized query value', { timeout: 30000 }, async t => {
  const dir = dirname(tempFile(t));
  const result = await generateUi({ contract: example(), dir, authoredHtml: html('row.qty') });
  assert.ok(result.html.includes('value.textContent = row.qty'));
  const { provenance } = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8'));
  assert.equal(provenance.status, 'sampled-marked-fields');
  assert.deepEqual(provenance.checkedBindings, [{ entity: 'item', field: 'qty', queries: ['own'] }]);
  assert.match(provenance.limitation, /未标记|其他/u);
});

test('unsupported display types are not counted as checked provenance', { timeout: 30000 }, async t => {
  const dir = dirname(tempFile(t));
  const source = html('row.qty').replace('record.append(value);', `
    const actor = document.createElement('span'); actor.dataset.aisepField = '_createdBy';
    actor.textContent = row._createdBy; record.append(value, actor);`);
  await generateUi({ contract: example(), dir, authoredHtml: source });
  const { provenance } = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8'));
  assert.ok(provenance.checkedBindings.some(binding => binding.field === 'qty'));
  assert.ok(!provenance.checkedBindings.some(binding => binding.field === '_createdBy'));
});
