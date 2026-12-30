// Synthetic counterexample: a correct marked row does not prove unmarked output.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { generateUi } from '../../../../code/kernel/gen/ui-pipeline.mjs';
import { example } from '../../../../code/kernel/test/example.mjs';

const evidence = resolve('proposal/evidence/2026-12-30-goal/free-ui');
const dir = join(evidence, 'provenance-gap');
mkdirSync(dir, { recursive: true });
const html = `<!doctype html><html><head><title>Personal tool</title></head><body>
<main><p id="invented">Result: 999</p></main><script>(async () => {
  await aisep.caps(); const { rows } = await aisep.query('own', {});
  for (const row of rows) {
    const record = document.createElement('article');
    record.dataset.aisepEntity = 'item'; record.dataset.aisepId = row._id;
    const value = document.createElement('span'); value.dataset.aisepField = 'qty';
    value.textContent = row.qty; record.append(value); document.querySelector('main').append(record);
  }
})()</script></body></html>`;
const result = { synthetic: true, modelCalls: 0, projectWrites: 0, accepted: false };
try {
  const page = await generateUi({ contract: example(), dir, authoredHtml: html });
  result.accepted = page.html.includes('Result: 999');
  result.provenance = JSON.parse(readFileSync(join(dir, 'ui-check.json'), 'utf8')).provenance;
} catch (error) { result.errorCode = error.code || error.name; }
writeFileSync(join(evidence, 'provenance-gap-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
