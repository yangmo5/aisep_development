import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateUi } from '../../../../code/kernel/ui-check.mjs';
import { archived, loadSnapshot, root, save, sha, snapshot } from './cases.mjs';

const frameEvidence = (id, report, standalone = report) => ({
  embed480:`browser/${report}/${id}/embed-480/result.json`,
  embed760:`browser/${report}/${id}/embed-760/result.json`,
  standalone:`browser/${standalone}/${id}/standalone-1440/result.json`,
});
const candidates = [
  ['score-model', 'score', 'first/score', 'model', frameEvidence('score','initial','corrected')],
  ['expense-layout-model', 'expense', 'revision/expense-layout', 'model', frameEvidence('expense-layout','visual')],
  ['expense-note-model', 'expense', 'revision/expense-field', 'model', frameEvidence('expense-field','visual')],
  ['booking-model', 'booking', 'revision/booking-redraw', 'model', frameEvidence('booking-redraw','corrected','final')],
  ['score-design', 'score', 'design/score', 'author', frameEvidence('score','design')],
  ['expense-design', 'expense', 'design/expense-field', 'author', frameEvidence('expense-field','design')],
  ['booking-design', 'booking', 'design/booking-redraw', 'author', frameEvidence('booking-redraw','design')],
];

const dir = join(root, 'candidates');
mkdirSync(dir);
const entries = [];
for (const [name, id, source, author, evidence] of candidates) {
  const item = loadSnapshot(join(root, 'runs', source, 'snapshot'));
  const archive = archived(id);
  const sameContract = sha(JSON.stringify(item.contract)) === sha(JSON.stringify(archive.contract));
  // The full archived scenario set can travel only with the identical contract.
  // A summary lacks the inputs Studio and export need, even if it says "aligned".
  const verification = sameContract ? archive.verification : undefined;
  if (verification) {
    assert.ok(Array.isArray(verification.scenarios));
    assert.ok(Array.isArray(verification.passedIds));
    assert.ok(Array.isArray(verification.sources));
  }
  const contract = sha(JSON.stringify(item.contract));
  const html = sha(item.html);
  const inspection = await validateUi(item.contract, item.html, { checkCreate:true, sampleTargets:true });
  snapshot(join(dir, name), { ...item, verification }, item.uiFile);
  save(join(dir, name, 'ui-check.json'), inspection);
  const src = Object.fromEntries(Object.entries(archive.inputs)
    .filter(([path]) => path.endsWith('/expectations.json') || path.endsWith('/comparison.json')));
  entries.push({
    name, project:id, author, source:`runs/${source}/snapshot`, path:`candidates/${name}`, evidence,
    contract, html,
    ...(verification && { archivedVerification:{ passed:verification.passedIds.length,
      total:verification.scenarios.length, aligned:verification.aligned, inputs:src } }),
  });
}
writeFileSync(join(dir, 'index.json'), JSON.stringify(entries, null, 2) + '\n', { flag:'wx' });
console.log(JSON.stringify(entries.map(({ name, html, archivedVerification }) => ({
  name, html, archivedChecks:archivedVerification && `${archivedVerification.passed}/${archivedVerification.total}`,
}))));
