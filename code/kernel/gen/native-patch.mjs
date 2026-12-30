import { applyPresentationPatch } from '../dsl/presentation.mjs';

// A style-only revision must not erase an existing semantic anchor merely
// because the latest model response omitted it.
export function applyNativePatch(previous, patch, options = {}) {
  const result = applyPresentationPatch(previous, patch, options);
  for (const update of patch?.styleOverrides || []) {
    if (!update || typeof update !== 'object') continue;
    if (update.semanticAnchor || options.selectedTarget?.semanticAnchor) continue;
    const old = previous?.overrides?.find(item => item.target === update.target);
    const next = result.presentation.overrides?.find(item => item.target === update.target);
    if (old?.semanticAnchor && next) next.semanticAnchor = structuredClone(old.semanticAnchor);
  }
  return result;
}
