import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { diffRules, previewChange } from '../../kernel/gen/change.mjs';
import { productDesign } from '../../kernel/gen/design.mjs';
import { canPreserveLayout } from '../../kernel/runtime/layout.mjs';
import { digest } from '../../kernel/runtime/storage.mjs';

export const previewBasis = spec => spec && digest({ number:spec.number, request:spec.request,
  contract:spec.contract, appearance:spec.appearances?.at(-1), html:spec.html, extern:spec.extern });

// Presentation-only is the net result against the adopted version. Rule
// evidence and intermediate fields must not change a business snapshot.
export function netPreview(base, proposed) {
  const presentationOnly = diffRules(base, proposed).length === 0;
  const { number, request, appearances, ...business } = presentationOnly ? base : proposed;
  return {
    presentationOnly,
    spec: {
      ...business,
      html: proposed.html,
      ...(proposed.presentation && { presentation: proposed.presentation }),
      ...(proposed.stabilityReceipt && { stabilityReceipt: proposed.stabilityReceipt }),
    },
  };
}

export function createPreviewFiles(root, filename, actors, externDir) {
  const directory = join(root, 'previews');
  function pathOf(token) {
    if (!/^[\da-f-]{36}$/u.test(token ?? '')) throw Object.assign(new Error('STALE_BASE'), { code:'STALE_BASE' });
    return join(directory, `${token}.sqlite`);
  }
  function open(current, recipe, { predecessor, restore = false, allowNoChange = true } = {}) {
    if (recipe.base !== current.number || (recipe.baseKey !== undefined && recipe.baseKey !== previewBasis(current))) {
      throw Object.assign(new Error('STALE_BASE'), { code:'STALE_BASE' });
    }
    // Old journals may predate the display schema.
    const { design:brief, ...spec } = recipe.spec;
    const design = productDesign(spec.contract, brief);
    if (design) spec.design = design;
    const missing = restore && !existsSync(pathOf(recipe.token));
    const token = restore && !missing ? recipe.token : randomUUID();
    const copy = pathOf(token);
    const from = predecessor && {filename:predecessor.change.filename,
      contract:predecessor.spec.contract, actors:actors(predecessor.spec)};
    const now = recipe.now ?? new Date().toISOString();
    mkdirSync(directory, { recursive:true });
    const change = previewChange({ filename, copy, restore:restore && !missing, from, now,
      candidate:{ ...spec, externDir:externDir(spec) }, externDir:externDir(current), actors:actors(current), nextActors:actors(spec),
      preserveRows:recipe.preserveRows ?? canPreserveLayout(current.contract, spec.contract, filename),
      presentationOnly:recipe.presentationOnly === true, allowNoChange, expectedStamp:recipe.baseStamp });
    const trialConflict = missing ? 'PREVIEW_DATA_MISSING' : change.carryConflict ?? (restore ? recipe.trialConflict : undefined);
    const entry = { ...recipe, baseKey:previewBasis(current), token, now, baseStamp:change.baseStamp, trialConflict };
    return { spec:{ ...spec, number:current.number + Number(!recipe.presentationOnly) }, change, entry };
  }
  function remove(entry) { if (entry.token) rmSync(pathOf(entry.token), { force:true }); }
  return { open, remove };
}
