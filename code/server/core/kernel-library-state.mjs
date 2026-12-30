import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { ownedFile } from '../../kernel/export/release-record.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';
import { previewBasis } from './kernel-preview.mjs';

export const items = value => Array.isArray(value) ? value : [];

export function libraryError(status, code) {
  return Object.assign(new Error(code), { status, code });
}

// Read snapshot metadata in one transaction. Trial tables and the private read/selection
// context never participate in this view. The initial request predates _versions.request.
export function libraryState(directory) {
  const journal = ownedFile(directory, 'kernel', 'conversation.json');
  const data = journal ? JSON.parse(readFileSync(journal, 'utf8')) : {};
  const { turns = [], preview: recipes, interruptedView, authoring = 'rdl', resetId, decisions, pendingRead } = data;
  const file = ownedFile(directory, 'kernel', 'working.sqlite');
  const snapshots = [];
  if (file) {
    using db = new DatabaseSync(file, { readOnly: true, timeout: 1000 });
    db.exec('BEGIN');
    const hasViews = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='_appearances'").get();
    const hasPresentation = hasViews && db.prepare("PRAGMA table_info('_appearances')").all().some(column => column.name === 'presentation');
    const views = hasViews ? db.prepare(`SELECT request, html${hasPresentation ? ', presentation' : ''} FROM _appearances WHERE version=? ORDER BY seq`) : null;
    for (const { number, request, spec } of db.prepare('SELECT number, request, spec FROM _versions ORDER BY number').iterate()) {
      const { contract, html, extern, verification, presentation, labels } = JSON.parse(spec);
      const businessRequestId = request ?? (number === 1 ? turns.find(t => t.initial)?.requestId : undefined);
      const original = { number, request, requestId: businessRequestId, businessRequestId, contract, html, extern, verification, presentation, labels };
      snapshots.push(original);
      for (const appearance of views?.all(number) ?? []) {
        let rendered = presentation;
        if (appearance.presentation) {
          try { rendered = JSON.parse(appearance.presentation); } catch { /* Same fallback as the trial version reader. */ }
        }
        snapshots.push({ ...original, requestId: appearance.request, html: appearance.html,
          presentation: rendered,
          appearances: [appearance.request], presentationOnly: true });
      }
    }
    db.exec('COMMIT');
  }
  const current = snapshots.at(-1);
  const base = previewBasis(current);
  // A discarded candidate may be cached for an explicit re-preview. Only the
  // active journal chain belongs to this view, and SQLite wins if adoption completed.
  const previews = current ? items(recipes).flatMap(candidate => {
    if (candidate.base !== current.number || (candidate.baseKey && candidate.baseKey !== base) ||
      !candidate.spec || !candidate.requestId || snapshots.some(s => s.requestId === candidate.requestId)) return [];
    const { contract, html, extern, verification, presentation, labels } = candidate.spec;
    const presentationOnly = candidate.presentationOnly === true;
    const requestId = candidate.requestId;
    return [{ number: current.number + Number(!presentationOnly), requestId,
      businessRequestId: presentationOnly ? current.businessRequestId : requestId,
      parentRequestId: candidate.parentRequestId, contract, html, extern, verification, presentation, labels, presentationOnly }];
  }) : [];
  let interrupted;
  if (interruptedView) {
    const { key, ...point } = interruptedView;
    const last = turns.findLast(t => t.status !== 'answered');
    const expectedKey = key && digest({
      mode: authoring,
      base: current && { revision: current.number, hash: digest(current.contract) },
      preview: previews.at(-1)?.requestId,
      appearance: current?.appearances?.at(-1),
      reset: resetId,
      last: last?.requestId,
      card: decisions && last,
      decisions,
      read: pendingRead,
      point,
    });
    if (!key || key === expectedKey) interrupted = interruptedView.failures?.at(-1)?.requestId;
  }
  return { turns, snapshots, current, previews, interrupted };
}
