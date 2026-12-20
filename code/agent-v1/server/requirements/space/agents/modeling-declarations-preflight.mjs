import {assembleDraftInput} from '../drafting/draft-source-assembly.mjs';
import {validateDraftSourceMetadata} from '../drafting/draft-schema.mjs';
import {checkCanonicalNarrative} from '../drafting/draft-language.mjs';
import {trustedSourceMap} from '../hci/conversation-sources.mjs';

/**
 * Check a parsed declaration plan's exact native source/narrative view before behavior.
 * Diagnostics retain nativePath and map only model-owned hints back into the envelope.
 * Unresolved object existence waits for real action inputs; this grants no native validity.
 */
export function preflightModelingDeclarations(declarations, {inputText, requireProposedAssignment = false,
  sourceBundle = null, canonicalNarrative = false} = {}) {
  const compact = requireProposedAssignment && !Object.hasOwn(declarations.draft, 'inputText');
  const draft = assembleDraftInput(declarations.draft, {inputText, requireProposedAssignment, sourceBundle, canonicalNarrative});
  if (canonicalNarrative) delete draft.presentationTranslations;
  const checked = validateDraftSourceMetadata(draft, {inputText, requireProposedAssignment,
    trustedSources: sourceBundle ? trustedSourceMap(sourceBundle) : null});
  const plannedIds = (declarations.units ?? []).flatMap(unit => ['actionIds', 'queryIds', 'scenarioIds', 'invariantIds']
    .flatMap(key => unit[key] ?? []));
  const narrative = canonicalNarrative ? checkCanonicalNarrative(draft,
    {additionalObjectIds: plannedIds, deferUnknownObjectRefs: true}) : [];
  const diagnostics = [...narrative, ...checked.diagnostics].map(diagnostic => {
    const nativePath = diagnostic.path ?? '';
    const hintPath = /^\/clauses\/\d+\/(?:kind|targetStage|interpretation|objectRefs)(?:\/|$)/u.test(nativePath);
    const path = compact && hintPath
      ? nativePath.replace(/^\/clauses/u, '/draft/clauseKinds') : `/draft${nativePath}`;
    return {...diagnostic, path, nativePath};
  });
  return {valid: diagnostics.length === 0, diagnostics};
}
