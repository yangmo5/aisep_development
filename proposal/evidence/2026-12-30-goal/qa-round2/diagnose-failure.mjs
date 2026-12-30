// Read-only diagnosis of the real synthetic archive; no model calls or writes.
import fs from 'node:fs';
import path from 'node:path';
const dir = process.argv[2];
if (!dir) throw Error('Pass the archived failed-run directory');
for (const file of fs.readdirSync(dir).filter(x => /^contract-failure-\d+\.json$/.test(x)).sort()) {
  const item = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const delta = JSON.parse(item.previousOutput).contractDelta;
  const fields = (delta.extendEntities ?? []).flatMap(e => (e.addFields ?? []).map(f => ({ entity: e.id, id: f.id, default: f.default })));
  const { scenario, step, expected, actual, path: failurePath, reason, conflicts } = item.failure;
  console.log(JSON.stringify({ file, failure: { scenario, step, path: failurePath, expected, actual, reason,
    conflicts: (conflicts ?? []).map(c => ({ key: c.key, origin: c.origin, path: c.path, call: c.call })) },
    fields, addedScenarioIds: (delta.addScenarios ?? []).map(s => s.id),
    replacedScenarioIds: (delta.replaceScenarios ?? []).map(s => s.id) }, null, 2));
}
