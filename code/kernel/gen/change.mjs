import { productDesign } from './design.mjs';
import { randomUUID } from 'node:crypto';
import { renameSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { compileContract } from '../runtime/contract.mjs';
import { loadExterns } from '../runtime/extern.mjs';
import { transferLayout } from '../runtime/layout.mjs';
import { openKernel } from '../runtime/runtime.mjs';
import { digest, openStorage, readRows, rebuildTrialTables } from '../runtime/storage.mjs';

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
  if (requested) return true;
  const changes=diffRules(previous,candidate);
  // Rules embedded as display text must follow edits even when the inputs stay identical.
  if (changes.length && /<[^>]*\sdata-aisep-rule(?=[\s=>/])/iu.test(previous.html ?? '')) return true;
  return changes.some(({ group, kind, before, after }) => {
    if (group === 'entities') return true;
    if (group !== 'commands' && group !== 'queries') return false;
    if (kind !== 'changed' || !isDeepStrictEqual(before.input ?? [], after.input ?? []) ||
        !isDeepStrictEqual(before.roles ?? [], after.roles ?? [])) return true;
    return group === 'commands' ? !isDeepStrictEqual(before.target, after.target)
      : !isDeepStrictEqual(before.fields, after.fields);
  });
}

function snapshot({ contract, extern = {}, html, presentation, stabilityReceipt, selection, verification, labels, aiDefaults, design:brief }) {
  if (contract.gaps.length) fail('GAPS');
  compileContract(contract);
  const design = productDesign(contract, brief);
  return structuredClone({
    contract, extern, html,
    ...(presentation && { presentation }),
    ...(stabilityReceipt && { stabilityReceipt }),
    ...(Array.isArray(aiDefaults) && { aiDefaults }),
    selection, verification,
    ...(labels && { labels }),
    ...(design && { design }),
  });
}

// Appearance edits are an overlay. Immutable business snapshots and their
// validation sources remain the ones the user originally adopted.
function hasViews(db) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='_appearances'").get();
}
function hasAppearancePresentationCol(db) {
  return db.prepare("PRAGMA table_info('_appearances')").all().some((c) => c.name === 'presentation');
}
function getVersion(db, number) {
  const row = number === undefined ? db.prepare('SELECT * FROM _versions ORDER BY number DESC LIMIT 1').get()
    : db.prepare('SELECT * FROM _versions WHERE number=?').get(number);
  if (!row) fail('VERSION_MISSING');
  const spec={ number: row.number, request: row.request, ...JSON.parse(row.spec) };
  if (spec.design) {
    const validated = productDesign(spec.contract, spec.design);
    if (validated) spec.design = validated;
    else delete spec.design;
  }
  if (hasViews(db)) {
    const views=db.prepare('SELECT request FROM _appearances WHERE version=? ORDER BY seq').all(row.number);
    if (views.length) {
      spec.appearances=views.map(v=>v.request);
      const hasPres = hasAppearancePresentationCol(db);
      const latest=db.prepare(hasPres ? 'SELECT html, presentation FROM _appearances WHERE request=?' : 'SELECT html FROM _appearances WHERE request=?').get(spec.appearances.at(-1));
      spec.html=latest.html;
      if (hasPres && latest.presentation) {
        try { spec.presentation = JSON.parse(latest.presentation); } catch {}
      }
    }
  }
  return spec;
}

export function version(filename, number) {
  using db = new DatabaseSync(filename, { readOnly: true, timeout: 5000 });
  return getVersion(db, number);
}

/**
 * Atomically rolls back the working trial database to an earlier adopted version
 * (and optional appearance overlay request id), rebuilding trial tables when schema changed.
 */
export function rollbackToVersion(filename, { versionNumber, appearanceRequest = null } = {}) {
  if (!Number.isSafeInteger(versionNumber) || versionNumber < 1) fail('VERSION_MISSING');
  using db = new DatabaseSync(filename, { timeout: 5000 });
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = getVersion(db);
    const targetRow = db.prepare('SELECT * FROM _versions WHERE number=?').get(versionNumber);
    if (!targetRow) fail('VERSION_MISSING');
    const targetSpec = JSON.parse(targetRow.spec);
    const layoutChanged = digest(current.contract.entities) !== digest(targetSpec.contract.entities);
    db.prepare('DELETE FROM _versions WHERE number > ?').run(versionNumber);
    if (hasViews(db)) {
      db.prepare('DELETE FROM _appearances WHERE version > ?').run(versionNumber);
      if (appearanceRequest) {
        const anchor = db.prepare('SELECT seq FROM _appearances WHERE version=? AND request=?').get(versionNumber, appearanceRequest);
        if (anchor) {
          db.prepare('DELETE FROM _appearances WHERE version=? AND seq > ?').run(versionNumber, anchor.seq);
        } else {
          db.prepare('DELETE FROM _appearances WHERE version=?').run(versionNumber);
        }
      } else {
        db.prepare('DELETE FROM _appearances WHERE version=?').run(versionNumber);
      }
    }
    if (layoutChanged) {
      rebuildTrialTables(db, current.contract, targetSpec.contract);
    } else {
      db.prepare('UPDATE _meta SET hash=?').run(digest(targetSpec.contract));
    }
    const restored = getVersion(db);
    db.exec('COMMIT');
    return structuredClone(restored);
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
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

function workingStamp(db, base) {
  return digest({ version: base.number, request: base.request, appearance: base.appearances?.at(-1),
    contract: digest(base.contract), rows: readRows(db, base.contract.entities),
    sequence: db.prepare('SELECT name, seq FROM sqlite_sequence ORDER BY name').all(),
    requests: db.prepare('SELECT * FROM _requests ORDER BY actor, op, key').all() });
}

const carryConflicts = new Set(['MAPPING', 'TYPE', 'EXPRESSION', 'INVARIANT', 'ROLE', 'VALUE', 'REFERENCE', 'INTEGRITY', 'FOREIGN_KEY']);

function carryTrial(from, to, spec, nextActors, now) {
  const scratch = `${to}.${randomUUID()}.sqlite`;
  try {
    {
      using old = new DatabaseSync(from.filename, { readOnly: true });
      old.prepare('VACUUM INTO ?').run(scratch);
    }
    if (digest(from.contract.entities) === digest(spec.contract.entities)) migrateCopy(scratch, spec.contract, nextActors, now);
    else {
      using isolated = new DatabaseSync(scratch);
      isolated.exec('BEGIN IMMEDIATE');
      transferLayout(isolated, from.contract, spec.contract, {}, {
        actors: Object.values(from.actors), nextActors: Object.values(nextActors), now, trial: true,
      });
      isolated.exec('COMMIT');
    }
    renameSync(scratch, to);
  } catch (error) {
    if (!carryConflicts.has(error.code)) throw error;
    return error.code;
  } finally { rmSync(scratch, { force: true }); }
}

// One SQLite snapshot isolates both observations from live edits. The candidate and clock are fixed at preview time.
export function previewChange({ filename, candidate, actors, nextActors = actors, externDir, preserveRows = false,
  presentationOnly = false, allowNoChange = false, now = new Date().toISOString(), expectedStamp,
  copy = `${filename}.${randomUUID()}.sqlite`, restore = false, from }) {
  const spec = snapshot(candidate);
  const measured = restore ? `${copy}.${randomUUID()}.sqlite` : copy;
  const db = new DatabaseSync(filename, { timeout: 5000 });
  const revision = () => db.prepare('PRAGMA data_version').get().data_version;
  let closed = false, accepted, acceptedRequest;
  function close() {
    if (closed) return;
    db.close();
    closed = true;
  }
  function discard() {
    close();
    rmSync(copy, { force: true });
  }
  try {
    const stamp = revision(), base = getVersion(db);
    const baseStamp = workingStamp(db, base);
    if (expectedStamp !== undefined && expectedStamp !== baseStamp) fail('STALE_BASE');
    const changes = diffRules(base, spec);
    const layoutChanged = digest(base.contract.entities) !== digest(spec.contract.entities);
    const noChange = presentationOnly && spec.html === base.html;
    if (presentationOnly) {
      const { selection: _specSel, presentation: _specPres, stabilityReceipt: _specStab, ...specBasis } = { ...spec, html: base.html };
      const { selection: _baseSel, presentation: _basePres, stabilityReceipt: _baseStab, ...baseBasis } = snapshot(base);
      if (!isDeepStrictEqual(specBasis, baseBasis)) fail('PRESENTATION_CONFLICT');
      if (typeof spec.html!=='string' || !spec.html.trim() || (noChange && !allowNoChange)) fail('NO_PRESENTATION_CHANGE');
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
      migrateCopy(measured, spec.contract, nextActors, now);
      const loaded = loadExterns([...spec.contract.commands, ...spec.contract.queries], candidate.externDir);
      if (!isDeepStrictEqual(Object.fromEntries(loaded), spec.extern)) fail('EXTERN_MISMATCH');
    } else {
      db.prepare('VACUUM INTO ?').run(measured);
      {
        using draft = new DatabaseSync(measured);
        draft.exec('DROP TABLE _versions; DROP TABLE IF EXISTS _appearances');
      }
      const before = presentationOnly ? undefined : observations(base, measured, actors, externDir, now);
      if (transfer) {
        using isolated = new DatabaseSync(measured);
        isolated.exec('BEGIN IMMEDIATE');
        try {
          const {rows} = migrateLayout(isolated);
          preservedRows = Object.values(rows).reduce((sum,n) => sum+n,0);
          isolated.exec('COMMIT');
        } finally { if (isolated.isTransaction) isolated.exec('ROLLBACK'); }
      } else migrateCopy(measured, spec.contract, nextActors, now);
      if (before) {
        const after = observations(spec, measured, nextActors, candidate.externDir, now);
        impact = impactOf(before.reads, after.reads);
        actionImpact = actionImpactOf(before.actions, after.actions);
      }
    }
    let carryConflict;
    if (restore) {
      using restored = new DatabaseSync(copy, { readOnly: true });
      const meta = restored.prepare('SELECT hash, layout FROM _meta').get();
      if (meta?.hash !== digest(spec.contract) || meta.layout !== digest(spec.contract.entities)) fail('STALE_BASE');
    } else if (from) carryConflict = carryTrial(from, copy, spec, nextActors, now);
    if (revision() !== stamp) fail('STALE_BASE');
    const isCurrent = () => !closed && revision() === stamp;
    function adopt(request) {
      if (accepted && request === acceptedRequest) return structuredClone(accepted);
      if (closed) fail('PREVIEW_CLOSED');
      if (typeof request !== 'string' || !request.trim()) fail('REQUEST_REQUIRED');
      db.exec('BEGIN IMMEDIATE');
      try {
        if (db.prepare('SELECT 1 FROM _versions WHERE request=?').get(request) ||
            (hasViews(db) && db.prepare('SELECT 1 FROM _appearances WHERE request=?').get(request))) fail('REQUEST_CONFLICT');
        if (!isCurrent() || getVersion(db).number !== base.number) fail('STALE_BASE');
        // Only the reviewed rules travel back. Preview commands must never enter the working data.
        // A chain that returned to its starting point needs no history row.
        if (presentationOnly && !noChange) {
          db.exec('CREATE TABLE IF NOT EXISTS _appearances(seq INTEGER PRIMARY KEY, version INTEGER NOT NULL, request TEXT NOT NULL UNIQUE, html TEXT NOT NULL, presentation TEXT) STRICT');
          if (!hasAppearancePresentationCol(db)) db.exec('ALTER TABLE _appearances ADD COLUMN presentation TEXT');
          db.prepare('INSERT INTO _appearances(version,request,html,presentation) VALUES(?,?,?,?)')
            .run(base.number, request, spec.html, spec.presentation ? JSON.stringify(spec.presentation) : null);
        } else if (!presentationOnly) {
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
      close();
      rmSync(copy, { force: true });
      return structuredClone(accepted);
    }
    return { filename: copy, base: base.number, baseStamp, changes, layoutChanged, clearedRows, preservedRows, noChange,
      impact, visibility: visibilityOf(impact), actionImpact, carryConflict, isCurrent, close, discard, adopt, [Symbol.dispose]: discard };
  } catch (error) {
    if (restore) close();
    else discard();
    throw error;
  } finally { if (restore) rmSync(measured, { force: true }); }
}
