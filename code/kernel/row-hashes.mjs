import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

// A different SQLite connection reads every business table, including hidden rows and system columns.
export function rowHashes(filename) {
  using db = new DatabaseSync(filename, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_*' AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
  return Object.fromEntries(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}" ORDER BY _id`).all()
    .map(row => [row._id, createHash('sha256').update(JSON.stringify(row)).digest('hex')])]));
}
