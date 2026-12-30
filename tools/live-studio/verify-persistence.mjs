import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { argument, requireRuntime } from './common.mjs';

const dirs = requireRuntime(argument('root', path.resolve(import.meta.dirname, '..')));
const mode = process.argv[2];
const out = path.join(dirs.run, 'persistence-check.json');
const cases = JSON.parse(readFileSync(path.join(dirs.run, 'verification-cases.json'), 'utf8')).projects;
const files = Object.fromEntries(cases.map((c) => {
  if (!/^p_\d{8}_[a-f0-9]{6}$/.test(c.id) || !/^[a-z-]+$/.test(c.label)) throw new Error('Invalid project case.');
  return [c.label, path.join(dirs.studio, 'projects', c.id, 'kernel', 'working.sqlite')];
}));
files.native = path.join(dirs.native, 'data', 'app.sqlite');
files.harness = path.join(dirs.harness, 'data', 'app.sqlite');
const result = {};
for (const [name, file] of Object.entries(files)) {
  const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,1) <> '_' AND name NOT LIKE 'sqlite_%'").all();
    const data = {};
    for (const row of tables) {
      const table = row.name;
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(table)) throw new Error('Unexpected table name.');
      data[table] = db.prepare('SELECT * FROM "' + table + '" ORDER BY _id').all();
    }
    const digest = createHash('sha256').update(JSON.stringify(data)).digest('hex');
    const accounts = ['native', 'harness'].includes(name) ? db.prepare('SELECT COUNT(*) AS n FROM _accounts').get().n : undefined;
    result[name] = { digest, counts: Object.fromEntries(Object.entries(data).map(([table, rows]) => [table, rows.length])),
      ...(accounts === undefined ? {} : { accounts }) };
  } finally { db.close(); }
}
if (mode === 'capture') {
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
  console.log('Captured 5 database fingerprints (business values omitted).');
} else if (mode === 'compare') {
  const previous = JSON.parse(readFileSync(out, 'utf8'));
  for (const name of Object.keys(files)) {
    if (JSON.stringify(previous[name]) !== JSON.stringify(result[name])) throw new Error(name + ' data differs after restart.');
    console.log(name + ': business rows and account count persist.');
  }
} else throw new Error('Use capture or compare.');
