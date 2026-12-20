// Pure selection and clause instantiation. Source text is evidence, never executable code.
import { hash } from './hash.mjs';
const diagnostic = (code, id, message, clauseRef) => ({ code, severity: 'error', category: 'unresolved', objectId: id, path: '', sourceRefs: clauseRef ? [clauseRef.sourceRef] : [], relatedIds: [], message });
const samePin = (a, b) => a && b && a.id === b.id && a.version === b.version && a.bundleHash === b.bundleHash;
const exactPin = pin => pin && typeof pin.id === 'string' && /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(pin.version || '') && /^[a-f0-9]{64}$/.test(pin.bundleHash || '');
const refsMatch = (a, b) => a.id === b.id && a.version === b.version && a.implementationHash === b.implementationHash;
const matches = (set, value) => set.includes('*') || set.includes(value);

export function selectTemplatePacks(profile, registry, lock) {
  const selected = []; const excluded = []; const diagnostics = [];
  const pins = lock?.packs;
  if (lock?.schema !== 'aisep-template-lock/1' || !Array.isArray(pins)) return { selected, excluded, diagnostics: [diagnostic('TEMPLATE_PIN_REQUIRED', 'lock', 'An explicit template lock is required')] };
  const byId = new Map();
  for (const pin of pins) {
    if (!exactPin(pin)) { diagnostics.push(diagnostic('TEMPLATE_PIN_REQUIRED', pin?.id || 'lock', 'Exact id/version/bundleHash required; no latest resolution')); continue; }
    if (byId.has(pin.id)) { diagnostics.push(diagnostic('TEMPLATE_LOCK_DUPLICATE', pin.id, 'A pack may appear only once in a lock')); continue; }
    byId.set(pin.id, pin);
  }
  for (const [id, pin] of byId) {
    const release = (registry.releases || []).find(x => samePin(x, pin));
    if (!release?.pack) { diagnostics.push(diagnostic('TEMPLATE_RELEASE_MISSING', id, 'Exact pinned release unavailable; no version fallback')); continue; }
    const pack = release.pack; const app = pack.applicability;
    let reason = '';
    if ((profile.excludedPackIds || []).includes(id)) reason = 'Explicitly excluded by compilation profile';
    else if (!matches(app.profiles, profile.id)) reason = `Profile ${profile.id} is outside declared applicability`;
    else if (!matches(app.phases, profile.phase)) reason = `Phase ${profile.phase} is outside declared applicability`;
    else if (!matches(app.deliveryShapes, profile.deliveryShape)) reason = `Delivery shape ${profile.deliveryShape} is outside declared applicability`;
    else if (app.excludes.includes(profile.id) || app.excludes.includes(profile.deliveryShape)) reason = 'Excluded by pack applicability';
    if (reason) { excluded.push({ id, version: pin.version, reason, pin }); continue; }
    selected.push({ ...release, reason: `${id}@${pin.version} is pinned for ${profile.id}/${profile.phase}/${profile.deliveryShape}`, pin });
    for (const dependency of pack.requires) if (!samePin(dependency, byId.get(dependency.id))) diagnostics.push(diagnostic('TEMPLATE_DEPENDENCY_MISSING', id, `Exact dependency pin required: ${dependency.id}`));
    for (const clause of pack.clauses) {
      const ref = clause.checkerRef;
      if (ref && (!(registry.checkers || []).some(x => refsMatch(x, ref)) || !(release.checkers || []).some(x => refsMatch(x, ref)))) diagnostics.push(diagnostic('TEMPLATE_CHECKER_UNREGISTERED', id, `Checker ${ref.id}@${ref.version} is not registered at its pinned hash`));
      if (ref && !(pin.checkerRefs || []).some(x => refsMatch(x, ref))) diagnostics.push(diagnostic('TEMPLATE_CHECKER_PIN_REQUIRED', id, `Lock does not pin checker ${ref.id}@${ref.version}`));
    }
    const lockedDependencies = Array.isArray(pin.requires) ? pin.requires : [];
    if (pack.requires.length !== lockedDependencies.length || new Set(lockedDependencies.map(x => x.id)).size !== lockedDependencies.length || !pack.requires.every(dependency => lockedDependencies.some(locked => samePin(dependency, locked)))) diagnostics.push(diagnostic('TEMPLATE_DEPENDENCY_PIN_REQUIRED', id, 'Project lock must record all exact dependency pins'));
  }
  const selectedIds = new Set(selected.map(x => x.id));
  for (const item of selected) {
    for (const dep of item.pack.requires) if (!selectedIds.has(dep.id)) diagnostics.push(diagnostic('TEMPLATE_DEPENDENCY_MISSING', item.id, `Applicable dependency was excluded: ${dep.id}`));
    for (const conflict of item.pack.conflicts) if (selectedIds.has(conflict)) diagnostics.push(diagnostic('TEMPLATE_CONFLICT', item.id, `Selected pack conflicts with ${conflict}`));
  }
  const state = new Map();
  const visit = id => {
    if (state.get(id) === 1) { diagnostics.push(diagnostic('TEMPLATE_DEPENDENCY_CYCLE', id, 'Template dependency graph contains a cycle')); return; }
    if (state.get(id) === 2) return;
    state.set(id, 1);
    for (const dep of selected.find(x => x.id === id)?.pack.requires || []) if (selectedIds.has(dep.id)) visit(dep.id);
    state.set(id, 2);
  };
  for (const id of selectedIds) visit(id);
  // Invalid lock sets are not eligible for consumption as a complete multi-pack set.
  return { selected: diagnostics.length ? [] : selected, excluded, diagnostics };
}

function valueAt(pointer, root) {
  if (pointer === '') return root;
  if (!pointer?.startsWith('/')) return undefined;
  let value = root;
  for (const part of pointer.slice(1).split('/')) value = value?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
  return value;
}
const isPresent = value => value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);
function requirement(ask, context) {
  if (ask.kind === 'symbol') return (context.domain.symbols || []).some(x => x.id === ask.id);
  if (ask.kind === 'parameter') return isPresent(valueAt(ask.path, context.parameters));
  if (ask.kind === 'domain') return isPresent(valueAt(ask.path, context.domain));
  if (ask.kind === 'deferred') return false;
  return false;
}

function applicability(clause, profile, parameters) {
  const shape = profile.deliveryShape;
  if (!clause.id.startsWith('R') || !/^R[1-8]$/.test(clause.id)) return { status: 'applicable', reason: 'Clause is in the selected profile and phase' };
  if (clause.id === 'R1') {
    if (shape === 'free_prototype') return { status: 'not_applicable', reason: 'Free browser prototype is a presentation artifact; this fixture makes no installed-service startup claim' };
    if (shape === 'external_integration') return { status: 'manual', reason: 'External runtime and service availability require integration-owner verification' };
    return { status: 'applicable', reason: 'Node fixture service declares a runtime and a single local start command; execution evidence is still required' };
  }
  if (clause.id === 'R3' && profile.mode === 'fixture') return { status: 'not_applicable', reason: 'Fixture explicitly uses private in-memory state and makes no persistence or restart-continuity claim' };
  if (clause.id === 'R8' && !parameters.domainFace) return { status: 'not_applicable', reason: 'Optional export/print surface is not requested by this fixture' };
  if (shape === 'external_integration') return { status: 'manual', reason: 'External integration boundary needs an independently authorized observer and owner evidence' };
  return { status: 'applicable', reason: 'Declared delivery shape supports this observation; no test has run during instantiation' };
}

export function instantiateTemplatePacks(selected, { profile, domain, parameters = {}, baseline } = {}) {
  const gaps = []; const suggestions = []; const bindings = []; const diagnostics = [];
  if (!profile || !domain) return { gaps, suggestions, bindings, diagnostics: [diagnostic('TEMPLATE_CONTEXT_REQUIRED', 'templates', 'Profile and explicit domain document required')] };
  const context = { profile, domain, parameters, baseline };
  for (const release of selected || []) {
    for (const clause of release.pack.clauses) {
      const clauseRef = { packId: release.id, version: release.version, bundleHash: release.bundleHash, clauseId: clause.id, sourceRef: release.pack.sourceRef, artifactRef: `software_engineering_templates/releases/${release.id}/${release.version}/source.md`, sourceHash: release.pack.sourceHash, span: structuredClone(clause.span), excerptHash: clause.excerptHash };
      const applies = release.id === 'runnable_acceptance' ? applicability(clause, profile, parameters) : { status: 'applicable', reason: 'Clause is in the selected profile and phase' };
      for (const ask of clause.asksFor) {
        if (ask.kind === 'deferred') gaps.push({ id: `${release.id}:${clause.id}:${ask.id}`, missing: ask.id, status: ask.status || 'deferred', reason: ask.reason, clauseRef });
        else if (applies.status !== 'not_applicable' && !requirement(ask, context)) gaps.push({ id: `${release.id}:${clause.id}:${ask.id}`, missing: ask.id, status: 'unresolved', reason: ask.question || `Provide explicit ${ask.id}; no business value is inferred`, clauseRef });
      }
      for (const candidate of clause.candidateBindings) {
        const id = `${release.id}:${clause.id}:${candidate.id}`;
        const adoptionRef = {
          objectId: id,
          // Template suggestion does not have the project's target semantic hash or trusted decision store.
          state: 'proposed',
          baselineRef: baseline ? { id: baseline.id, revision: baseline.revision, contentHash: hash(baseline) } : null,
          decisionRefs: [],
          reason: 'Template provenance is independent from adoption; submit the materialized semantic object to validateAdoption',
        };
        const suggestion = { id, kind: candidate.kind, statement: candidate.statement, clauseRef, adoptionRef, applicability: applies };
        suggestions.push(suggestion);
        const values = Object.fromEntries((candidate.parameterRefs || []).map(ref => [ref, valueAt(`/${ref}`, parameters)]).filter(([, value]) => value !== undefined));
        bindings.push({ id, kind: candidate.kind, clauseRef, adoptionRef: structuredClone(adoptionRef), applicability: applies, targetRefs: [...(candidate.targetRefs || [])], projection: { title: candidate.statement, content: values, status: candidate.status || 'candidate', reason: candidate.reason || 'Candidate projection awaiting explicit semantic binding and review', execution: 'not_run', outcome: null } });
      }
      if (clause.checkerRef && !['template-presence', 'runnable-applicability'].includes(clause.checkerRef.id)) diagnostics.push(diagnostic('TEMPLATE_CHECKER_UNREGISTERED', release.id, 'Only fixed template checkers may be instantiated', clauseRef));
    }
  }
  return { gaps, suggestions, bindings, diagnostics };
}
