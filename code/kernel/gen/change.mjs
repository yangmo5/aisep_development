import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { compileContract } from '../runtime/contract.mjs';
import { loadExterns } from '../runtime/extern.mjs';
import { transferLayout } from '../runtime/layout.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { digest, openStorage, rebuildTrialTables } from '../runtime/storage.mjs';

function fail(code) { throw Object.assign(new Error(code), { code }); }

// Stable ids match rules. Source citations and test rewrites alone do not change business behaviour.
export function diffRules(previous, candidate) {
  const changes = [];
  for (const group of ['roles', 'entities', 'commands', 'queries', 'invariants', 'extern']) {
    function rules(spec) {
      if (group === 'extern') return new Map(Object.entries(spec.extern ?? {}));
      if (group === 'roles') return new Map(spec.contract.roles.map(id => [id, true]));
      return new Map(spec.contract[group].map(({ id, sources, ...rule }) => [id, rule]));
    }
    const old = rules(previous), next = rules(candidate);
    for (const id of new Set([...old.keys(), ...next.keys()])) {
      const before = old.get(id), after = next.get(id);
      if (isDeepStrictEqual(before, after)) continue;
      const kind = !old.has(id) ? 'added' : !next.has(id) ? 'removed' : 'changed';
      changes.push({ group, id, kind, before, after });
    }
  }
  return changes;
}

export function needsUi(previous, candidate, requested = false) {
  return requested || diffRules(previous, candidate).some(({ group, kind, before, after }) => {
    if (group === 'entities') return true;
    if (group !== 'commands' && group !== 'queries') return false;
    if (kind !== 'changed' || !isDeepStrictEqual(before.input ?? [], after.input ?? [])) return true;
    return group === 'commands' ? !isDeepStrictEqual(before.target, after.target)
      : !isDeepStrictEqual(before.fields, after.fields);
  });
}

function snapshot({ contract, extern = {}, html, selection, verification, labels }) {
  if (contract.gaps.length) fail('GAPS');
  compileContract(contract);
  return structuredClone({ contract, extern, html, selection, verification, ...(labels && {labels}) });
}

// Appearance edits are an overlay. Immutable business snapshots and their
// validation sources remain the ones the user originally adopted.
function hasViews(db) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='_appearances'").get();
}
function getVersion(db, number) {
  const row = number === undefined ? db.prepare('SELECT * FROM _versions ORDER BY number DESC LIMIT 1').get()
    : db.prepare('SELECT * FROM _versions WHERE number=?').get(number);
  if (!row) fail('VERSION_MISSING');
  const spec={ number: row.number, request: row.request, ...JSON.parse(row.spec) };
  if (hasViews(db)) {
    const views=db.prepare('SELECT request FROM _appearances WHERE version=? ORDER BY seq').all(row.number);
    if (views.length) {
      spec.appearances=views.map(v=>v.request);
      spec.html=db.prepare('SELECT html FROM _appearances WHERE request=?').get(spec.appearances.at(-1)).html;
    }
  }
  return spec;
}

export function version(filename, number) {
  using db = new DatabaseSync(filename, { readOnly: true });
  return getVersion(db, number);
}

// Initialise history on an already playable trial. Never backfill earlier versions from a new spec.
export function startTrial(filename, initial) {
  const spec = snapshot(initial);
  using db = new DatabaseSync(filename);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT hash FROM _meta').get().hash !== digest(spec.contract)) fail('STALE_BASE');
    db.exec('CREATE TABLE _versions(number INTEGER PRIMARY KEY, request TEXT UNIQUE, spec TEXT NOT NULL) STRICT');
    db.prepare('INSERT INTO _versions VALUES(1, NULL, ?)').run(JSON.stringify(spec));
    db.exec('COMMIT');
  } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
}

function observations(spec, filename, actors, externDir, now) {
  const { contract, extern } = spec;
  const loaded = loadExterns([...contract.commands, ...contract.queries], externDir);
  if (!isDeepStrictEqual(Object.fromEntries(loaded), extern)) fail('EXTERN_MISMATCH');
  using kernel = openKernel(contract, { filename, externDir, now, inspect:true });
  const reads = new Map(), actions = new Map();
  const targeted = contract.commands.filter(op => op.target);
  const targets = new Map(targeted.map(op => [op.id, op.target]));
  const targetRoles = new Set(targeted.flatMap(op => op.roles));
  for (const [actor, identity] of Object.entries(actors)) {
    for (const { id: query, entity } of contract.queries) {
      const read = kernel.readableIds(query, identity);
      if (read.status !== 'ok' && read.status !== 'unmeasured' && !(read.status === 'denied' && read.code === 'ROLE')) fail(read.code);
      const scope = read.status === 'unmeasured' ? { unmeasured:read.reason } : { ids:read.ids ?? [] };
      reads.set(JSON.stringify([actor, entity, query]), { actor, entity, query, ...scope });
    }
    // One guard projection for all target actions, independent of how many
    // lists show the same row. Never exercise an effect to estimate availability.
    if (!Array.isArray(identity?.roles) || !identity.roles.some(role => targetRoles.has(role))) continue;
    for (const { id: command, availability, ids, needsInputIds } of kernel.caps(identity).commands) {
      const target = targets.get(command);
      if (!target || !ids.length) continue;
      const { entity } = target;
      const pending = new Set(needsInputIds ?? (availability === 'needs-input' ? ids : []));
      actions.set(JSON.stringify([actor, entity, command]), { actor, entity, command, ids: new Set(ids), pending });
    }
  }
  return { reads, actions };
}

function actionImpactOf(old, next) {
  const changes = [];
  for (const key of new Set([...old.keys(), ...next.keys()])) {
    const before = old.get(key), after = next.get(key);
    const { actor, entity, command } = before ?? after;
    const previous = before?.ids ?? new Set(), current = after?.ids ?? new Set();
    const more = current.difference(previous), less = previous.difference(current);
    const added = more.size, removed = less.size;
    let required = 0, ready = 0;
    for (const id of current.intersection(previous)) {
      if (before.pending.has(id) === after.pending.has(id)) continue;
      if (after.pending.has(id)) required++;
      else ready++;
    }
    if (!added && !removed && !required && !ready) continue;
    // Preserve removed-only metadata for history. Never use it to describe new targets.
    const needsInput = added ? !more.isDisjointFrom(after.pending) : required > 0 || (removed > 0 && !less.isDisjointFrom(before.pending));
    changes.push({ actor, entity, command, added, removed, needsInput,
      ...((required || ready) && { inputChange: { required, ready } }) });
  }
  return changes;
}

function impactOf(old, next) {
  return [...new Set([...old.keys(), ...next.keys()])].map(key => {
    const { actor, entity, query } = old.get(key) ?? next.get(key);
    const unmeasured = next.get(key)?.unmeasured ?? old.get(key)?.unmeasured;
    if (unmeasured) return { actor, entity, query, unmeasured };
    const before = old.get(key)?.ids ?? [], after = next.get(key)?.ids ?? [];
    const had = new Set(before), has = new Set(after);
    return { actor, entity, query, before, after, added: after.filter(id => !had.has(id)), removed: before.filter(id => !has.has(id)) };
  });
}

// Changing which query returns an already-visible row is not a change in who can see it.
function visibilityOf(impact) {
  const groups = new Map();
  for (const { actor, entity, before, after, unmeasured } of impact) {
    const key = JSON.stringify([actor, entity]);
    if (!groups.has(key)) groups.set(key, { actor, entity, before: new Set(), after: new Set() });
    const group = groups.get(key);
    // An unobserved alternative read can expose the same records as a known
    // query. A difference in one list is then insufficient to prove a loss.
    if (unmeasured) { group.unmeasured ??= unmeasured; continue; }
    for (const id of before) group.before.add(id);
    for (const id of after) group.after.add(id);
  }
  return [...groups.values()].map(({ actor, entity, before, after, unmeasured }) => unmeasured
    ? { actor, entity, added:[], removed:[], unmeasured }
    : { actor, entity, added: [...after.difference(before)], removed: [...before.difference(after)] });
}

function migrateCopy(filename, contract, actors, now) {
  const { invariants } = compileContract(contract);
  const store = openStorage(contract, filename);
  try {
    const state = store.transaction(store.snapshot);
    for (const actor of Object.values(actors)) {
      for (const rule of invariants) if (!rule.check({ state, actor, now })) fail('INVARIANT');
    }
  } finally { store.close(); }
}

// One SQLite snapshot isolates both observations from live edits. The candidate and clock are fixed at preview time.
export function previewChange({ filename, candidate, actors, nextActors = actors, externDir, preserveRows = false, presentationOnly = false, now = new Date().toISOString() }) {
  const spec = snapshot(candidate);
  const copy = `${filename}.${randomUUID()}.sqlite`;
  const db = new DatabaseSync(filename, { timeout: 5000 });
  const revision = () => db.prepare('PRAGMA data_version').get().data_version;
  let closed = false, accepted, acceptedRequest;
  function discard() {
    if (closed) return;
    db.close();
    closed = true;
    rmSync(copy, { force: true });
  }
  try {
    const stamp = revision(), base = getVersion(db);
    const changes = diffRules(base, spec);
    const layoutChanged = digest(base.contract.entities) !== digest(spec.contract.entities);
    if (presentationOnly) {
      if (!isDeepStrictEqual({...spec,html:base.html},snapshot(base))) fail('PRESENTATION_CONFLICT');
      if (typeof spec.html!=='string' || !spec.html.trim() || spec.html===base.html) fail('NO_PRESENTATION_CHANGE');
    } else if (!layoutChanged && !changes.length) fail('NO_BUSINESS_CHANGE');
    const transfer = layoutChanged && preserveRows;
    const migrateLayout = conn => transferLayout(conn,base.contract,spec.contract,{}, {
      actors:Object.values(actors), nextActors:Object.values(nextActors), now, trial:true,
    });
    let clearedRows = 0, preservedRows, impact = [], actionImpact = [];
    if (layoutChanged && !transfer) {
      for (const { id } of base.contract.entities) {
        clearedRows += db.prepare(`SELECT count(*) AS n FROM "${id}"`).get().n;
      }
      // The candidate starts clean. No interpretation of historical values or fabricated removals.
      migrateCopy(copy, spec.contract, nextActors, now);
      const loaded = loadExterns([...spec.contract.commands, ...spec.contract.queries], candidate.externDir);
      if (!isDeepStrictEqual(Object.fromEntries(loaded), spec.extern)) fail('EXTERN_MISMATCH');
    } else {
      db.prepare('VACUUM INTO ?').run(copy);
      {
        using draft = new DatabaseSync(copy);
        draft.exec('DROP TABLE _versions; DROP TABLE IF EXISTS _appearances');
      }
      const before = presentationOnly ? undefined : observations(base, copy, actors, externDir, now);
      if (transfer) {
        using isolated = new DatabaseSync(copy);
        isolated.exec('BEGIN IMMEDIATE');
        try {
          const {rows} = migrateLayout(isolated);
          preservedRows = Object.values(rows).reduce((sum,n) => sum+n,0);
          isolated.exec('COMMIT');
        } finally { if (isolated.isTransaction) isolated.exec('ROLLBACK'); }
      } else migrateCopy(copy, spec.contract, nextActors, now);
      if (before) {
        const after = observations(spec, copy, nextActors, candidate.externDir, now);
        impact = impactOf(before.reads, after.reads);
        actionImpact = actionImpactOf(before.actions, after.actions);
      }
    }
    if (revision() !== stamp) fail('STALE_BASE');
    function adopt(request) {
      if (accepted && request === acceptedRequest) return structuredClone(accepted);
      if (closed) fail('PREVIEW_CLOSED');
      if (typeof request !== 'string' || !request.trim()) fail('REQUEST_REQUIRED');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (db.prepare('SELECT 1 FROM _versions WHERE request=?').get(request) ||
            (hasViews(db) && db.prepare('SELECT 1 FROM _appearances WHERE request=?').get(request))) fail('REQUEST_CONFLICT');
        if (revision() !== stamp || getVersion(db).number !== base.number) fail('STALE_BASE');
        // Only the reviewed rules travel back. Preview commands must never enter the working data.
        if (presentationOnly) {
          db.exec('CREATE TABLE IF NOT EXISTS _appearances(seq INTEGER PRIMARY KEY, version INTEGER NOT NULL, request TEXT NOT NULL UNIQUE, html TEXT NOT NULL) STRICT');
          db.prepare('INSERT INTO _appearances(version,request,html) VALUES(?,?,?)').run(base.number,request,spec.html);
        } else {
          if (transfer) migrateLayout(db);
          else if (layoutChanged) rebuildTrialTables(db, base.contract, spec.contract);
          else {
            const updated = db.prepare('UPDATE _meta SET hash=? WHERE hash=?').run(digest(spec.contract), digest(base.contract));
            if (updated.changes !== 1) fail('STALE_BASE');
          }
          db.prepare('INSERT INTO _versions VALUES(?,?,?)').run(base.number + 1, request, JSON.stringify(spec));
        }
        const result = getVersion(db);
        db.exec('COMMIT');
        accepted = result;
        acceptedRequest = request;
      } finally { if (db.isTransaction) db.exec('ROLLBACK'); }
      discard();
      return structuredClone(accepted);
    }
    return { filename: copy, base: base.number, changes, layoutChanged, clearedRows, preservedRows,
      impact, visibility: visibilityOf(impact), actionImpact, discard, adopt, [Symbol.dispose]: discard };
  } catch (error) { discard(); throw error; }
}
