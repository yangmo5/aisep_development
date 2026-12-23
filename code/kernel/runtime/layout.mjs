import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { compileContract, validValue } from './contract.mjs';
import { compileExpression, fieldType, systemFields } from './expression.mjs';
import { createTables, digest, readRows } from './storage.mjs';

function requireState(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const scalar = value => typeof value === 'boolean' ? Number(value) : value;
const quote = id => `"${id}"`;
const requests = db => db.prepare('SELECT * FROM _requests ORDER BY actor,op,key').all();

// A local, deterministic subset of existing expressions. No clock, caller, free SQL or database reads.
function deterministic(expr) {
  if (!Array.isArray(expr)) return;
  const [op,...args] = expr;
  requireState(!['now','input','actor.id','actor.hasRole','actor.attr','exists','count','sum'].includes(op), 'EXPRESSION');
  args.forEach(deterministic);
}

// Dynamic patches cannot prove that the new value will be supplied.
export function insertsSupply(contract,entity,field) {
  if (contract.commands.some(c => c.impl && c.modifies.some(key => key.startsWith(entity+'.')))) return false;
  const inserts = contract.commands.flatMap(c => c.effects ?? []).filter(e => e.op === 'insert' && e.entity === entity);
  return inserts.length > 0 && inserts.every(e => Object.hasOwn(e.set,field));
}

// Only identifiers taken from the two compiled contracts reach SQL. The optional map is data.
function mapping(before, after, spec, empty = () => false) {
  const used = new Set();
  const find = (items,id) => items.find(v => v.id === id);
  requireState(record(spec) && Object.keys(spec).every(id => find(after.entities,id)), 'MAPPING');
  const plans = after.entities.map(to => {
    const rule = Object.hasOwn(spec,to.id) ? spec[to.id] : {};
    requireState(record(rule) && Object.keys(rule).every(key => ['from','set'].includes(key)), 'MAPPING');
    const from = find(before.entities,Object.hasOwn(rule,'from') ? rule.from : to.id);
    const set = Object.hasOwn(rule,'set') ? rule.set : {};
    requireState(record(set) && Object.keys(set).every(id => find(to.fields,id)), 'MAPPING');
    if (!from) {
      requireState(!Object.keys(rule).length,'MAPPING');
      return {to};
    }
    requireState(!used.has(from.id) && from.fields.every(f => find(to.fields,f.id)?.type === f.type), 'MAPPING');
    used.add(from.id);
    const fields = to.fields.map(f => {
      if (find(from.fields,f.id)) {
        requireState(!Object.hasOwn(set,f.id), 'MAPPING');
        return ({row}) => row[f.id];
      }
      const expr = Object.hasOwn(set,f.id) ? set[f.id] : f.default ?? null;
      deterministic(expr);
      const part = compileExpression(expr, { entities:before.entities, row:from.id });
      // With no source rows there is nothing to backfill. Still validate any
      // explicit mapping, and require every new insert to supply the value.
      if (f.required && !Object.hasOwn(set,f.id) && !Object.hasOwn(f,'default') && empty(from.id)) {
        requireState(insertsSupply(after,to.id,f.id),'TYPE');
      } else requireState(part.type === fieldType(f) || (part.type === 'null' && !f.required), 'TYPE');
      return part.read;
    });
    return {from,to,fields};
  });
  requireState(used.size === before.entities.length,'MAPPING');
  return plans;
}

// This is a preview hint. The transfer rechecks emptiness on the verified
// snapshot, along with values, references and invariants, before writing.
export function canPreserveLayout(before,after,filename) {
  let db;
  const empty = id => {
    if (!filename) return false;
    db ??= new DatabaseSync(filename,{readOnly:true});
    return !db.prepare(`SELECT 1 FROM ${quote(id)} LIMIT 1`).get();
  };
  try { mapping(before,after,{},empty); return true; }
  catch (e) {
    if (e.code==='MAPPING' || e.code==='TYPE') return false;
    throw e;
  } finally { db?.close(); }
}

function checkSchema(db, contract, trial) {
  requireState(db.prepare('PRAGMA user_version').get().user_version === 1, 'VERSION');
  const meta = db.prepare('SELECT * FROM _meta').all();
  requireState(meta.length === 1 && meta[0].version === contract.version && meta[0].hash === digest(contract)
    && meta[0].layout === digest(contract.entities), 'VERSION');
  // Refuse unmodelled columns, tables, triggers and indexes before any table replacement.
  using expected = new DatabaseSync(':memory:');
  createTables(expected,contract.entities);
  const tables = conn => conn.prepare(`SELECT type,name,sql FROM sqlite_schema
    WHERE name NOT IN ('_meta','_requests') AND name NOT GLOB 'sqlite_*'
    AND NOT (CASE WHEN ? THEN tbl_name = '_versions' OR (name = '_appearances' AND type = 'table') ELSE name = '_accounts' END) ORDER BY name`).all(Number(trial));
  requireState(isDeepStrictEqual(tables(db),tables(expected)), 'SCHEMA');
  db.prepare('SELECT actor,op,key,input,result FROM _requests LIMIT 0').all();
}

export function inspectLayout(db, contract, { actors, now, trial = false }) {
  const {invariants} = compileContract(contract);
  checkSchema(db,contract,trial);
  requireState(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok','INTEGRITY');
  requireState(!db.prepare('PRAGMA foreign_key_check').get(), 'REFERENCE');
  const state = readRows(db,contract.entities);
  const seq = db.prepare('SELECT name,seq FROM sqlite_sequence').all();
  const sequences = Object.fromEntries(seq.map(r => [r.name,r.seq]));
  requireState(Object.keys(sequences).length === seq.length && seq.every(r => Object.hasOwn(state,r.name)), 'SEQUENCE');
  const rows = {};
  for (const {id,fields} of contract.entities) {
    rows[id] = state[id].length;
    if (!Object.hasOwn(sequences,id)) sequences[id] = 0;
    requireState(Number.isSafeInteger(sequences[id]) && sequences[id] >= (state[id].at(-1)?._id ?? 0), 'SEQUENCE');
    for (const row of state[id]) {
      requireState(row._id > 0 && row._rev > 0 && systemFields.every(f => row[f.id] !== null && validValue(f,row[f.id]))
        && fields.every(f => validValue(f,row[f.id])), 'TYPE');
    }
  }
  for (const actor of actors.length ? actors : [{id:'',roles:[]}]) {
    for (const rule of invariants) requireState(rule.check({state,actor,now}), 'INVARIANT');
  }
  const stats = { rows, sequences, invariants:invariants.length, integrity:'ok', foreignKeyErrors:0 };
  return {state,stats};
}

// Both application upgrades and trial adoption run this exact operation in their caller's transaction.
// No version, account, request or draft row is supplied by the generated program.
export function transferLayout(db, before, after, spec, {actors, nextActors = actors, now, trial = false}) {
  requireState(db.isTransaction, 'TRANSACTION');
  compileContract(after);
  const original = inspectLayout(db,before,{actors,now,trial}), history = requests(db);
  const plans = mapping(before,after,spec,id => original.state[id].length === 0);
  for (const e of before.entities) db.exec(`DELETE FROM ${quote(e.id)}`);
  for (const e of before.entities) db.exec(`DROP TABLE ${quote(e.id)}`);
  createTables(db,after.entities);
  const columns = systemFields.map(f => f.id);
  for (const {from,to,fields} of plans) {
    if (!from) continue;
    const names = [...columns, ...to.fields.map(f => f.id)];
    const insert = db.prepare(`INSERT INTO ${quote(to.id)} (${names.map(quote)}) VALUES (${names.map(()=>'?')})`);
    for (const row of original.state[from.id]) {
      const values = fields.map(read => read({row}));
      requireState(to.fields.every((f,i) => validValue(f,values[i])), 'TYPE');
      insert.run(...columns.map(key => row[key]), ...values.map(scalar));
    }
    const high = original.stats.sequences[from.id];
    db.prepare('DELETE FROM sqlite_sequence WHERE name=?').run(to.id);
    if (high) db.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(to.id,high);
  }
  db.prepare('UPDATE _meta SET version=?,hash=?,layout=?').run(after.version,digest(after),digest(after.entities));
  const result = inspectLayout(db,after,{actors:nextActors,now,trial});
  requireState(isDeepStrictEqual(requests(db),history), 'HISTORY');
  for (const {from,to} of plans) {
    const source = from ? original.state[from.id] : [];
    requireState(result.stats.sequences[to.id] === (from ? original.stats.sequences[from.id] : 0),'SEQUENCE');
    requireState(result.state[to.id].length === source.length && source.every((r,i) =>
      Object.keys(r).every(k => r[k] === result.state[to.id][i][k])), 'PRESERVATION');
  }
  return result.stats;
}
