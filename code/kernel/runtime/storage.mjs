import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fieldType } from './expression.mjs';

export function digest(value) {
  const json = JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
  return createHash('sha256').update(json).digest('hex');
}

// All identifiers come from the validated schema. Only bound parameters carry data.
const quote = name => `"${name}"`;
const sqlValue = v => typeof v === 'boolean' ? Number(v) : v;
function column(f) {
  const ref = f.type.startsWith('ref(') ? ` REFERENCES ${quote(f.type.slice(4, -1))}(_id) DEFERRABLE INITIALLY DEFERRED` : '';
  return `${quote(f.id)} ${fieldType(f) === 'string' ? 'TEXT' : 'INTEGER'}${ref}`;
}

export function createTables(db, entities) {
  for (const e of entities) {
    db.exec(`CREATE TABLE ${quote(e.id)} (
      _id INTEGER PRIMARY KEY AUTOINCREMENT, _rev INTEGER NOT NULL, _createdAt TEXT NOT NULL, _createdBy TEXT NOT NULL,
      ${e.fields.map(column).join(', ')}
    ) STRICT`);
  }
}

// Called only inside the checked trial transaction. No implicit migration on open.
export function rebuildTrialTables(db, previous, next) {
  if (!db.isTransaction) throw new Error('Trial transaction required');
  const meta = db.prepare('SELECT * FROM _meta').get();
  if (meta.hash !== digest(previous) || meta.layout !== digest(previous.entities)) throw new Error('Stale contract');
  // Remove referencing rows before dropping tables, including mutually deferred references.
  for (const e of previous.entities) db.exec(`DELETE FROM ${quote(e.id)}`);
  for (const e of previous.entities) db.exec(`DROP TABLE ${quote(e.id)}`);
  createTables(db, next.entities);
  db.exec('DELETE FROM _requests');
  db.prepare('UPDATE _meta SET version=?,hash=?,layout=?').run(next.version, digest(next), digest(next.entities));
}

function migrate(db, { entities, version }, hash) {
  const layout = digest(entities);
  const revision = db.prepare('PRAGMA user_version').get().user_version;
  if (revision === 0) {
    db.exec(`CREATE TABLE _meta(version TEXT, hash TEXT, layout TEXT) STRICT;
      CREATE TABLE _requests(actor TEXT, op TEXT, key TEXT, input TEXT, result TEXT, PRIMARY KEY(actor,op,key)) STRICT;`);
    db.prepare('INSERT INTO _meta VALUES(?,?,?)').run(version, hash, layout);
    createTables(db, entities);
    db.exec('PRAGMA user_version = 1');
  } else {
    const meta = db.prepare('SELECT * FROM _meta').get();
    if (revision !== 1 || meta.version !== version || meta.layout !== layout) throw new Error('Migration required');
    if (meta.hash !== hash) {
      // A versioned trial switches its contract only in the adoption transaction.
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='_versions'").get()) throw new Error('Stale contract');
      db.prepare('UPDATE _meta SET hash=?').run(hash);
    }
  }
}

// Capture the SQL writes, including repeated updates and side effects on other core tables.
// The log lives on this connection only, in the same transaction as the business rows.
function installAudit(db, entities) {
  db.exec('CREATE TEMP TABLE _writes (field TEXT)');
  for (const { id, fields } of entities) {
    const note = f => `INSERT INTO _writes VALUES ('${id}.${f.id}');`;
    for (const event of ['INSERT', 'DELETE']) {
      db.exec(`CREATE TEMP TRIGGER "${id}.${event}" AFTER ${event} ON ${quote(id)} BEGIN ${fields.map(note).join(' ')} END`);
    }
    // Updates can advance the revision once. Identity, creation time and creator are immutable.
    db.exec(`CREATE TEMP TRIGGER "${id}.system" AFTER UPDATE ON ${quote(id)}
      WHEN NEW._id IS NOT OLD._id OR NEW._createdAt IS NOT OLD._createdAt
        OR NEW._createdBy IS NOT OLD._createdBy OR NEW._rev IS NOT OLD._rev + 1
      BEGIN INSERT INTO _writes VALUES ('${id}._system'); END`);
    for (const f of fields) {
      db.exec(`CREATE TEMP TRIGGER "${id}.set.${f.id}" AFTER UPDATE OF ${quote(f.id)} ON ${quote(id)} BEGIN ${note(f)} END`);
    }
  }
}

export function readRows(db, entities) {
  return Object.fromEntries(entities.map(({ id, fields }) => {
    const rows = db.prepare(`SELECT * FROM ${quote(id)} ORDER BY _id`).all();
    for (const row of rows) {
      for (const f of fields) {
        if (f.type === 'boolean' && [0, 1].includes(row[f.id])) row[f.id] = Boolean(row[f.id]);
      }
    }
    return [id, rows];
  }));
}

export function openStorage(contract, filename, { readOnly = false } = {}) {
  const hash = digest(contract);
  const ro = readOnly && filename !== ':memory:';
  const db = new DatabaseSync(filename, { ...(ro && { readOnly: true }), timeout: 5000 });
  function transaction(fn, { write = false } = {}) {
    if (write && ro) throw new Error('Read-only storage');
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  try {
    if (ro) {
      transaction(() => {
        const revision = db.prepare('PRAGMA user_version').get().user_version;
        const meta = db.prepare('SELECT * FROM _meta').get();
        if (revision !== 1 || meta?.version !== contract.version || meta?.layout !== digest(contract.entities)) {
          throw new Error('Migration required');
        }
        if (meta.hash !== hash) throw new Error('Stale contract');
      });
    } else {
      transaction(() => {
        migrate(db, contract, hash);
        installAudit(db, contract.entities);
      }, { write: true });
    }
  } catch (error) {
    db.close();
    throw error;
  }
  const writable = () => { if (ro) throw new Error('Read-only storage'); };
  function snapshot() {
    if (db.prepare('SELECT hash FROM _meta').get().hash !== hash) throw new Error('Stale contract');
    return readRows(db, contract.entities);
  }
  function write(op, entity, id, values) {
    writable();
    const table = quote(entity), keys = Object.keys(values).map(quote), args = Object.values(values).map(sqlValue);
    if (op === 'insert') {
      const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
      return db.prepare(sql).run(...args).lastInsertRowid;
    }
    const sql = op === 'delete' ? `DELETE FROM ${table} WHERE _id=?`
      : `UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')}, _rev=_rev+1 WHERE _id=?`;
    const { changes } = db.prepare(sql).run(...args, id);
    if (changes !== 1) throw new Error('Expected one row');
    return id;
  }
  return {
    transaction, snapshot, write, close: () => db.close(),
    // Include hidden rows, system columns, counters and idempotency. Exclude
    // connection-local tracing tables which do not belong to application state.
    stateDigest: () => transaction(() => digest({
      rows:snapshot(), meta:db.prepare('SELECT * FROM _meta').all(),
      sequence:db.prepare('SELECT name,seq FROM sqlite_sequence ORDER BY name').all(),
      requests:db.prepare('SELECT * FROM _requests ORDER BY actor,op,key').all(),
    })),
    clearWrites: () => { writable(); db.exec('DELETE FROM _writes'); },
    writes: () => { writable(); return db.prepare('SELECT DISTINCT field FROM _writes').all().map(r => r.field); },
    validRefs: () => !db.prepare('PRAGMA foreign_key_check').get(),
    lookup(actor, op, key) {
      return db.prepare('SELECT input, result FROM _requests WHERE actor=? AND op=? AND key=?').get(actor, op, key);
    },
    remember(actor, op, key, input, result) {
      writable();
      db.prepare('INSERT INTO _requests VALUES(?,?,?,?,?)').run(actor, op, key, JSON.stringify(input), JSON.stringify(result));
    },
  };
}
