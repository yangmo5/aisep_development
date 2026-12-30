// Compare the existing first-action checker on the same synthetic P bindings.
import { writeFileSync } from 'node:fs';
import { example } from '../../../../code/kernel/test/example.mjs';
import { renderPresentationHtml } from '../../../../code/kernel/render/index.mjs';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';

const contract = example();
contract.entities[0].fields.find(field => field.id === 'qty').max = 1440;
contract.invariants = [];
const page = widget => ({ version: 'aisep-p/1', views: [{ id: 'work', title: 'Work', root: { id: 'root', type: 'stack', children: [
  { id: 'form', type: 'form', command: 'create', submitLabel: 'Save', fields: [{ name: 'qty', label: 'Value', widget, required: true }] },
  { id: 'table', type: 'table', query: 'own', columns: [{ field: 'qty', label: 'Value', kind: widget === 'minute-of-day' ? widget : 'number' }] },
] } }] });
const results = {};
for (const widget of ['number', 'minute-of-day']) {
  try {
    const check = await validateUi(contract, renderPresentationHtml({ contract, presentation: page(widget), lang: 'en' }), { checkCreate: true });
    results[widget] = { queries: check.queries, records: check.records, entries: check.entries };
  } catch (error) { results[widget] = { error: error.code || error.name }; }
}
writeFileSync(new URL('./ui-check-comparison.json', import.meta.url), JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results));
