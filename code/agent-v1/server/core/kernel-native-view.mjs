// Shared Native Presentation (P) & SQLite trial history helpers for kernel-trial.
// Eliminates duplicated _appearances DDL and SQLite history-scope scanning.

import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { deriveFallbackPresentation } from '../../../kernel/dsl/index.mjs';
import { renderPresentationHtml } from '../../../kernel/render/index.mjs';

const SAFE_SQL_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/u;

export function computeHistoryScope(current, activeSpec, filename) {
  if (!current || !activeSpec?.contract?.entities?.length) {
    return {
      workingVersion: 'none',
      workingRevision: 0,
      existingRecords: 0,
      totalRecords: 0,
      entityCounts: {},
      enumCounts: {},
      source: 'none',
    };
  }
  try {
    using db = new DatabaseSync(filename, { readOnly: true, timeout: 5000 });
    const entityCounts = {};
    const enumCounts = {};
    let totalRecords = 0;
    for (const entity of activeSpec.contract.entities) {
      if (!SAFE_SQL_IDENT.test(entity.id)) continue;
      const row = db.prepare(`SELECT COUNT(*) AS count FROM "${entity.id}"`).get();
      const count = Number.isSafeInteger(row?.count) ? row.count : 0;
      entityCounts[entity.id] = count;
      totalRecords += count;
      const enumFields = (entity.fields ?? []).filter((f) => f.type === 'enum' && SAFE_SQL_IDENT.test(f.id));
      if (enumFields.length && count > 0) {
        enumCounts[entity.id] = {};
        for (const field of enumFields) {
          const grouped = db.prepare(`SELECT "${field.id}" AS value, COUNT(*) AS count FROM "${entity.id}" GROUP BY "${field.id}"`).all();
          enumCounts[entity.id][field.id] = Object.fromEntries(grouped.map((g) => [String(g.value), Number(g.count)]));
        }
      }
    }
    return {
      workingVersion: 'available',
      workingRevision: current.number,
      existingRecords: totalRecords,
      totalRecords,
      entityCounts,
      enumCounts,
      source: 'sqlite',
    };
  } catch {
    return {
      workingVersion: 'available',
      workingRevision: current.number,
      existingRecords: 'unknown',
      totalRecords: null,
      entityCounts: {},
      enumCounts: {},
      source: 'unknown',
    };
  }
}

export function persistAppearancePresentation(filename, versionNumber, prefix, html, presentation) {
  const reqId = `${prefix}-${randomUUID().slice(0, 8)}`;
  using db = new DatabaseSync(filename);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('CREATE TABLE IF NOT EXISTS _appearances(seq INTEGER PRIMARY KEY, version INTEGER NOT NULL, request TEXT NOT NULL UNIQUE, html TEXT NOT NULL, presentation TEXT) STRICT');
    if (!db.prepare("PRAGMA table_info('_appearances')").all().some((c) => c.name === 'presentation')) {
      db.exec('ALTER TABLE _appearances ADD COLUMN presentation TEXT');
    }
    db.prepare('INSERT INTO _appearances(version,request,html,presentation) VALUES(?,?,?,?)')
      .run(versionNumber, reqId, html, JSON.stringify(presentation));
    db.exec('COMMIT');
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
  }
  return reqId;
}

export function applyNativeUpgrade(filename, current) {
  const presentation = current.presentation || deriveFallbackPresentation(current.contract, current.labels, current.design);
  const html = renderPresentationHtml({ contract: current.contract, presentation, labels: current.labels });
  persistAppearancePresentation(filename, current.number, 'native-upgrade', html, presentation);
  return presentation;
}

export function applyStyleOverrideRemoval(filename, current, { target, clearAll = false } = {}) {
  const nextP = structuredClone(current.presentation);
  nextP.overrides = clearAll
    ? []
    : (nextP.overrides || []).filter((item) => item?.target !== target);
  const html = renderPresentationHtml({ contract: current.contract, presentation: nextP, labels: current.labels });
  persistAppearancePresentation(filename, current.number, 'style-override-del', html, nextP);
  return nextP;
}
