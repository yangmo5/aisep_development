// Archived synthetic project produced by the real model. The explicit marker
// below is a separately labelled synthetic P patch, not a model response.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyPresentationPatch, walkPresentationNode } from '../dsl/presentation.mjs';

export const archivePath = fileURLToPath(new URL('../../../proposal/evidence/2026-12-30-goal/routing-effort/studio/workbench.json', import.meta.url));
export const archiveAvailable = existsSync(archivePath);

export function archivedFixture() {
  const archive = JSON.parse(readFileSync(archivePath, 'utf8'));
  const current = archive.kernel.current;
  return { contract: current.contract, presentation: current.presentation, labels: current.labels || {}, actors: archive.kernel.actors };
}

export function syntheticClockPatch(presentation) {
  let form, table;
  for (const view of presentation.views) walkPresentationNode(view.root, node => {
    if (node.id === 'form_cCreateBooking') form = node;
    if (node.id === 'tbl_qBookings') table = node;
  });
  if (!form || !table) throw new Error('Archived bindings are missing');
  const selected = new Set(['startMin', 'endMin']);
  const patch = { ops: [
    { op: 'update', id: form.id, set: { fields: form.fields.map(field => selected.has(field.name) ? { ...field, widget: 'minute-of-day' } : field) } },
    { op: 'update', id: table.id, set: { columns: table.columns.map(column => selected.has(column.field) ? { ...column, kind: 'minute-of-day' } : column) } },
  ] };
  return applyPresentationPatch(presentation, patch, { userPrompt: 'synthetic format-only comparison' }).presentation;
}
