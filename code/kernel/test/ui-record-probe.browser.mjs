import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { generateUi } from '../gen/pipeline.mjs';
import { viewDirection } from '../gen/view-design.mjs';
import { tempFile } from './database.mjs';
import { validateUi } from '../ui-check.mjs';
import { example } from './example.mjs';

// The same user-facing value can occur on multiple records. Only the query's
// system key is suitable for selection and the row-specific command input.
function view(render) {
  return `<!doctype html><html><head></head><body><main></main><script>
    (async () => {
      const caps = await aisep.caps();
      const {rows:[row]} = await aisep.query('own', {});
      const main = document.querySelector('main');
      function show(item, entity = 'item', id = item._id) {
        const record = document.createElement('article');
        record.dataset.aisepEntity = entity;
        record.dataset.aisepId = id;
        record.textContent = item.qty;
        main.append(record);
        return record;
      }
      ${render}
    })();
  </script></body></html>`;
}

function projectionOnly() {
  const contract = example();
  contract.queries[0].fields = ['qty', 'active'];
  contract.commands[1].target.by = 'qty';
  contract.commands[1].input[0].id = 'qty';
  return contract;
}

test('the probe distinguishes an absent query key from a broken page and never adds a synthetic column', async () => {
  const contract = projectionOnly();
  const html = view(`if ('_id' in row) throw new Error('undeclared column');
    if (row._id != null) show(row);`);
  await assert.rejects(validateUi(contract, html), error => {
    assert.equal(error.code, 'UI_RECORD_PROJECTION');
    assert.equal(error.diagnostic.code, error.code);
    assert.match(error.diagnostic.reason, /own.*item.*fields.*_id/);
    return true;
  });
  assert.deepEqual(contract.queries[0].fields, ['qty', 'active']);
  contract.queries[0].fields.push('_id');
  const fixed = await validateUi(contract, view(`if (row._id != null) show(row);`));
  assert.equal(fixed.records, 1);
  assert.deepEqual(fixed.commands, []);
});

test('business keys and even advertised target ids cannot stand in for an unprojected row key', async () => {
  const contract = projectionOnly();
  const html = view(`const command = caps.commands.find(c => c.id === 'change');
    show(row, 'item', row.qty);
    show(row, 'item', command.ids[0]);`);
  await assert.rejects(validateUi(contract, html, { sampleTargets: true }), { code: 'UI_RECORD_PROJECTION' });
});

test('an uncalled detail query cannot supply the key of a summary, but a delayed authorized read can', async () => {
  const contract = projectionOnly();
  contract.queries.push({ ...contract.queries[0], id: 'detail', fields: ['_id', 'qty'] });
  await assert.rejects(validateUi(contract, view(`show(row, 'item', row.qty);`)), { code: 'UI_RECORD_QUERY' });
  const actual = await validateUi(contract, view(`
    if ('_id' in row || !('qty' in row)) throw new Error('wrong projection');
    const placeholder = show(row);
    setTimeout(async () => {
      const {rows:[detail]} = await aisep.query('detail', {});
      placeholder.remove();
      if (caps.commands.find(c => c.id === 'change').ids.includes(detail._id)) show(detail);
    }, 300);`), { sampleTargets: true });
  assert.deepEqual(actual.queries, ['own', 'detail']);
  assert.equal(actual.records, 1);
});

test('visible markers must match a returned entity and key, even alongside a correct row', async () => {
  for (const source of [
    `show(row, 'other');`,
    `show(row, 'item', 'undefined');`,
    `show(row, 'item', row.qty);`,
    `show(row); show(row, 'item', row._id + 1);`,
  ]) await assert.rejects(validateUi(example(), view(source)), { code: 'UI_RECORD_BINDING' }, source);
});

test('hidden records are insufficient, while visible descendants in a layout-only record are usable', async () => {
  await assert.rejects(validateUi(example(), view(`
    show(row).hidden = true;
    show(row).style.opacity = 0;
    show(row).style.visibility = 'hidden';`)), { code: 'UI_RECORD_BINDING' });
  const result = await validateUi(example(), view(`
    const container = show(row);
    container.style.display = 'contents';
    const field = document.createElement('span'); field.textContent = row.qty;
    container.replaceChildren(field);`));
  assert.equal(result.records, 1);
});

test('two entity queries keep distinct keys and their projected references agree', async () => {
  const contract = example();
  contract.entities.push({ id: 'parent', fields: [{ id: 'name', type: 'text' }] });
  contract.entities[0].fields.push({ id: 'owner', type: 'ref(parent)' });
  contract.queries[0].fields.push('owner');
  contract.queries.push({ ...contract.queries[0], id: 'parents', entity: 'parent', where: true, fields: ['_id', 'name'] });
  const result = await validateUi(contract, view(`
    const { rows:[parent] } = await aisep.query('parents', {});
    if (parent._id === row._id || row.owner !== parent._id) throw new Error('indistinguishable keys');
    show(row); show(parent, 'parent');`));
  assert.equal(result.records, 2);
  await assert.rejects(validateUi(contract, view(`
    const { rows:[parent] } = await aisep.query('parents', {});
    show(row, 'item', parent._id);`)), { code: 'UI_RECORD_BINDING' });
});

test('the default receipt stays readable without a banner and preserves authored states and errors', async () => {
  const html = view(`
    const status = document.createElement('p');
    status.className = 'notice'; status.setAttribute('role', 'status');
    status.dataset.tone = 'ok'; main.append(status);
    if (status.checkVisibility()) throw new Error('visible empty status');
    status.textContent = 'Saved';
    const style = getComputedStyle(status);
    if (!status.checkVisibility() || style.backgroundColor !== 'rgba(0, 0, 0, 0)' || style.borderLeftWidth !== '0px')
      throw new Error('success should stay visible without a panel');
    status.classList.add('custom');
    if (style.backgroundColor !== 'rgb(230, 246, 254)') throw new Error('authored color ignored');
    status.classList.remove('custom');
    for (const tone of ['warn', 'danger']) {
      status.dataset.tone = tone;
      if (!status.checkVisibility() || style.backgroundColor === 'rgba(0, 0, 0, 0)' || style.borderLeftWidth === '0px')
        throw new Error('error should stay prominent');
    }
    show(row);`).replace('</head>', '<style>.custom {background:#e6f6fe}</style></head>');
  assert.equal((await validateUi(example(), html)).records, 1);
});

test('an unrelated role or entity is not a substitute read path for the active query', async () => {
  const contract = projectionOnly();
  contract.entities.push({ id: 'other', fields: [{ id: 'note', type: 'text' }] });
  contract.queries.push({ ...contract.queries[0], id: 'elsewhere', entity: 'other', where: true, fields: ['_id', 'note'] },
    { ...contract.queries[0], id: 'restricted', roles: ['viewer'], fields: ['_id', 'qty'] });
  const html = view(`show(row, 'item', row.qty);`);
  await assert.rejects(validateUi(contract, html), error => {
    assert.equal(error.code, 'UI_RECORD_PROJECTION');
    assert.doesNotMatch(error.diagnostic.reason, /elsewhere|restricted/);
    return true;
  });
});

test('synthetic targets honor bounded key inputs and are consistent with the capability mode', async () => {
  const contract = example();
  Object.assign(contract.commands[1].input[0], { min: 7, max: 7 });
  const html = view(`
    const command = caps.commands.find(c => c.id === 'change');
    if (row._id !== 7 || !command.ids.includes(row._id) || command.availability !== 'needs-input')
      throw new Error('command cannot accept the sample target');
    show(row);`);
  assert.equal((await validateUi(contract, html, { sampleTargets: true })).records, 1);
});

test('generateUi passes the same direction through one real probe correction without exposing sample data', async t => {
  const contract = example(), dir = dirname(tempFile(t));
  const design = { direction: { focus: 'Current quantity', result: 'The new amount', tone: 'Quiet' } };
  const bad = view(`show(row, 'item', row.qty);`), fixed = view('show(row);');
  const calls = [];
  const result = await generateUi({ contract, dir, design, ask: async (stage, prompt, data, retry) => {
    assert.equal(stage, 'ui');
    calls.push(data);
    return retry ? fixed : bad;
  } });
  assert.equal(result.attempts, 2);
  assert.equal(result.html, fixed);
  assert.deepEqual(calls[0].direction, viewDirection({ contract, design }));
  assert.deepEqual(calls[0].direction.business, design.direction);
  assert.deepEqual(calls[1].direction, calls[0].direction);
  assert.equal(calls[1].previousOutput, bad);
  assert.equal(calls[1].failure.code, 'UI_RECORD_BINDING');
  assert.deepEqual(Object.keys(calls[1].failure).sort(), ['code', 'reason']);
  assert.equal(result.visualReview.feedback, design.direction.result);
  assert.equal(result.visualReview.mood, design.direction.tone);
});
