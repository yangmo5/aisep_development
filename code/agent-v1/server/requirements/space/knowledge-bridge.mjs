import {canonicalHash} from '../identity.mjs';
import {deriveObligationClosure} from './closure.mjs';
import {buildCandidates, collectCandidateFacts} from './materialize.mjs';
import {isSafeSpaceId, validateSpace} from './schema.mjs';
import {currentDecision} from './stage.mjs';
import {createSpaceKnowledgeCatalog, SPACE_KNOWLEDGE_PINS, CONTRIBUTIONS, REQUIREMENTS} from './knowledge-bridge/catalog.mjs';
import {validCollectionReadback} from './knowledge-bridge/collection-readback.mjs';
import {bindingKey, checkReadbackScenarios, knowledgeSource, obligationIdFor, projectContributions} from './knowledge-bridge/projections.mjs';

export {createSpaceKnowledgeCatalog, SPACE_KNOWLEDGE_PINS};

const same = (left, right) => canonicalHash(left) === canonicalHash(right);
const pinOf = ({id, version, hash}) => ({id, version, hash});
const unique = values => [...new Set(values)].sort();
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fieldOf = (model, {entityId, fieldId}) => model.entities.find(entity => entity.id === entityId)?.fields.find(field => field.id === fieldId);
const diagnostic = (code, objectId, message) => ({code, objectId, message});

function bindingProblems(space, bindings, options, branches) {
  const ids = new Set();
  const tuples = new Set();
  const audiences = new Map();
  const sourceIds = new Set(space.sources.map(source => source.id));
  const diagnostics = [];
  const allCapabilities = [...space.base.capabilities, ...space.fragments.flatMap(fragment => fragment.capabilities),
    ...space.holes.filter(hole => hole.kind === 'applicability').flatMap(hole => Object.values(hole.facts).flatMap(facts => facts.capabilities))];
  const capabilityIds = new Set(allCapabilities.map(capability => capability.id));
  for (const [id, scope] of Object.entries(options.capabilityScopes)) {
    if (!capabilityIds.has(id) || !isSafeSpaceId(scope)) diagnostics.push(diagnostic('CAPABILITY_SCOPE_INVALID', id, 'Scope must bind a declared capability id'));
  }
  for (const binding of bindings) {
    const {id, scopeId, entityId, fieldId, valueType, audienceId, roleIds = []} = binding;
    if (!isSafeSpaceId(id) || ids.has(id) || scopeId !== space.scope.id || !isSafeSpaceId(entityId) || !isSafeSpaceId(fieldId)) {
      diagnostics.push(diagnostic('BINDING_ID_OR_SCOPE_INVALID', id, 'Binding id must be unique and typed ids must use the current space scope'));
      continue;
    }
    ids.add(id);
    const field = fieldOf(space.base.model, binding);
    if (Object.hasOwn(binding, 'referenceOnly') && typeof binding.referenceOnly !== 'boolean') {
      diagnostics.push(diagnostic('BINDING_INPUT_INVALID', id, 'referenceOnly must be Boolean'));
    }
    const tuple = canonicalHash(bindingKey(binding, 'authorized-query'));
    if (tuples.has(tuple)) diagnostics.push(diagnostic('DUPLICATE_KNOWLEDGE_BINDING', id, 'Typed binding tuple must be unique'));
    tuples.add(tuple);
    if (!field || !valueType || !same(field.valueType, valueType) || branches.some(({candidate}) => {
      const boundField = fieldOf(candidate.model, binding);
      return !boundField || !same(boundField.valueType, valueType) || boundField.nullable !== field.nullable;
    })) diagnostics.push(diagnostic('BINDING_TYPE_MISMATCH', id, 'Entity, field type and unit must agree across candidates'));
    if ((audienceId != null && !isSafeSpaceId(audienceId)) || (audienceId == null && roleIds.length)
      || !Array.isArray(roleIds) || unique(roleIds).length !== roleIds.length
      || roleIds.some(role => !branches.every(({candidate}) => candidate.model.roles.some(item => item.id === role)))) {
      diagnostics.push(diagnostic('BINDING_AUDIENCE_INVALID', id, 'Roles must be declared and belong to a named audience binding'));
    }
    if (audienceId) {
      const previous = audiences.get(audienceId);
      if (previous && !same(previous, unique(roleIds))) diagnostics.push(diagnostic('BINDING_AUDIENCE_CONFLICT', id, 'A scoped audience must bind the same roles throughout the project evaluation'));
      audiences.set(audienceId, unique(roleIds));
    }
    if (binding.collectionReadback != null && (binding.referenceOnly || !validCollectionReadback(binding.collectionReadback, binding))) {
      diagnostics.push(diagnostic('READBACK_EXPECTATION_INVALID', id, 'Collection readback requires typed write/read and independent permission expectations'));
    }
    for (const [name, minimum] of [['historyChecks', 2], ['relatedChecks', 1]]) {
      const check = binding[name];
      if (check == null) continue;
      if (!Array.isArray(check.basis) || !check.basis.length || !check.basis.every(sourceId => sourceIds.has(sourceId))
        || !Array.isArray(check.queries) || check.queries.length < minimum || check.queries.length > 64
        || new Set(check.queries.map(item => item?.stepId)).size !== check.queries.length
        || check.queries.some(item => !isSafeSpaceId(item?.stepId) || !Array.isArray(item.rows) || !item.rows.length)) {
        diagnostics.push(diagnostic('READBACK_EXPECTATION_INVALID', id, `${name} requires source basis and ${minimum} distinct nonempty query expectations`));
      }
    }
  }
  for (const [id, facts] of Object.entries(options.applicabilityFacts)) {
    if (!ids.has(id) || !isRecord(facts)) {
      diagnostics.push(diagnostic('APPLICABILITY_BINDING_UNKNOWN', id, 'Applicability facts must refer to a project binding'));
      continue;
    }
    for (const [kind, fact] of Object.entries(facts)) {
      if (!REQUIREMENTS.includes(kind) || typeof fact?.value !== 'boolean' || !Array.isArray(fact.basis) || !fact.basis.length
        || !fact.basis.every(sourceId => sourceIds.has(sourceId))) {
        diagnostics.push(diagnostic('APPLICABILITY_BASIS_REQUIRED', id, `${kind} requires a Boolean and existing project source ids`));
      }
    }
  }
  return diagnostics;
}

function matchRequirement(kind, binding, branch, {applicabilityFacts, capabilityScopes}) {
  const fact = Object.hasOwn(applicabilityFacts, binding.id) ? applicabilityFacts[binding.id][kind] : undefined;
  if (kind === 'continuityRequired') {
    return {kind, value: fact?.value ?? null, alternatives: fact ? [{basis: fact.basis}] : []};
  }
  const scoped = branch.byCapability.get(kind)?.get(binding.fieldId) ?? [];
  const matches = scoped.filter(capability => (Object.hasOwn(capabilityScopes, capability.id) ? capabilityScopes[capability.id] : branch.scopeId) === binding.scopeId
    && (kind === 'fact.persist' || (binding.audienceId && capability.audience === binding.audienceId)));
  const alternatives = matches.map(({id, basis, from}) => ({capabilityId: id, basis, from}));
  if (matches.length) {
    return {kind, value: fact?.value === false ? null : true, alternatives,
      ...(fact?.value === false ? {counterevidence: fact.basis} : {})};
  }
  // A positive fact does not supply a native capability binding, even with a source.
  return {kind, value: fact?.value === false ? false : null, alternatives, ...(fact ? {counterevidence: fact.basis} : {})};
}

function indexBranch(space, candidate) {
  const byCapability = new Map();
  for (const capability of collectCandidateFacts(space, candidate.assignment).capabilities) {
    if (!REQUIREMENTS.includes(capability.kind)) continue;
    if (!byCapability.has(capability.kind)) byCapability.set(capability.kind, new Map());
    const byField = byCapability.get(capability.kind);
    if (!byField.has(capability.fact)) byField.set(capability.fact, []);
    byField.get(capability.fact).push(capability);
  }
  return {candidate, scopeId: space.scope.id, byCapability};
}

function applicabilityFor(rule, binding, branches, options) {
  const grouped = new Map();
  for (const branch of branches) {
    const premises = rule.requires.map(kind => matchRequirement(kind, binding, branch, options));
    const signature = canonicalHash(premises);
    if (!grouped.has(signature)) grouped.set(signature, {premises, candidateIds: []});
    grouped.get(signature).candidateIds.push(branch.candidate.id);
  }
  const cases = [...grouped.values()].map(group => ({...group, status: group.premises.some(item => item.value === false)
    ? 'not-applicable' : group.premises.some(item => item.value === null) ? 'unknown' : 'applicable'}));
  const status = cases.every(group => group.status === cases[0].status) ? cases[0].status : 'unknown';
  return {status, missing: unique(cases.flatMap(group => group.premises.filter(item => item.value === null).map(item => item.kind))), cases};
}

function entrySupport(release, rule, examined) {
  const {premises, candidateIds} = examined;
  return {pin: pinOf(release), ruleId: rule.id, ruleHash: rule.hash, clauseIds: rule.sourceIds,
    sourcePins: release.sources.filter(source => rule.sourceIds.includes(source.id)).map(({id, template, clauseId, sourceHash, excerptHash, span, checkerRef}) =>
      ({id, template, clauseId, sourceHash, excerptHash, span, checkerRef})),
    checkPins: release.checks.filter(check => rule.checkIds.includes(check.id)).map(({id, hash}) => ({id, hash})),
    premises, candidateIds};
}

function applyRules(space, bindings, releases, branches, options, accessContext) {
  const applicability = [];
  const groups = new Map();
  const policyMap = new Map();
  const bindingById = new Map(bindings.map(binding => [binding.id, binding]));
  const residual = [];
  for (const binding of bindings) {
    if (binding.referenceOnly) continue;
    for (const release of releases) {
      for (const rule of release.rules) {
        const examined = applicabilityFor(rule, binding, branches, options);
        const entry = {bindingId: binding.id, scopeId: binding.scopeId, pin: pinOf(release), ruleId: rule.id, ...examined};
        applicability.push(entry);
        if (examined.status === 'unknown') {
          residual.push({id: `applicability:${binding.id}:${release.id}:${rule.id}`, code: 'APPLICABILITY_UNKNOWN', ...entry});
        }
        if (examined.status !== 'applicable') continue;
        const supports = examined.cases.map(group => entrySupport(release, rule, group));
        if (rule.policy) {
          const id = `${binding.id}/${rule.policy.id}`;
          const existing = policyMap.get(id);
          const allowedValues = rule.policy.allowedValues.filter(value => !existing || existing.allowedValues.includes(value));
          policyMap.set(id, {bindingId: binding.id, policyId: rule.policy.id, holeId: binding.choiceHoleId ?? null,
            allowedValues, supports: [...(existing?.supports ?? []), ...supports]});
        }
        if (!rule.emits.length) continue;
        const basis = release.sources.filter(source => rule.sourceIds.includes(source.id)).map(source => knowledgeSource(space, release, source));
        for (const kind of rule.emits) {
          const obligationId = obligationIdFor(binding, kind);
          if (!groups.has(obligationId)) groups.set(obligationId, {kind, obligationId, binding, basis: [], supports: []});
          const group = groups.get(obligationId);
          if (kind === 'save-path' && (!same(group.binding.writeScenario ?? null, binding.writeScenario ?? null)
            || group.binding.stages?.behavior !== binding.stages?.behavior)) {
            residual.push({id: `binding-conflict:${obligationId}`, obligationId, kind, code: 'SAVE_PATH_BINDING_CONFLICT',
              bindingIds: [group.binding.id, binding.id]});
          }
          group.basis = unique([...group.basis, ...basis]);
          group.supports.push(...supports);
        }
      }
    }
  }
  const policies = [...policyMap.values()];
  for (const policy of policies.filter(item => !item.allowedValues.length)) {
    residual.push({id: `policy-conflict:${policy.bindingId}:${policy.policyId}`, code: 'KNOWLEDGE_POLICY_CONFLICT', ...policy});
  }
  const ordered = [...groups.values()].sort((left, right) => CONTRIBUTIONS.indexOf(left.kind) - CONTRIBUTIONS.indexOf(right.kind));
  const supports = Object.fromEntries(ordered.map(group => [group.obligationId, group.supports]));
  // The project did not promise that an absent role topology, interface or link is impossible.
  const projectable = ordered.filter(group => !residual.some(item => item.code === 'SAVE_PATH_BINDING_CONFLICT' && item.obligationId === group.obligationId));
  const projected = projectContributions(space, projectable, branches.map(({candidate}) => candidate), bindingById, accessContext);
  for (const policy of policies) {
    policy.holeId = projected.contributions.find(item => item.bindingId === policy.bindingId && item.policyId === policy.policyId)?.holeId ?? policy.holeId;
  }
  return {policies, applicability, supports, ...projected, residual: [...residual, ...projected.residual]};
}

export function evaluateSpaceKnowledge({space, pins = [], bindings = [], applicabilityFacts = {}, capabilityScopes = {}, readbackGrants = {}, budgets = {},
  catalog = createSpaceKnowledgeCatalog()} = {}) {
  const result = {status: 'invalid', baseline: null, space, applicability: [], contributions: [], supports: {}, policies: [], residual: [],
    candidates: null, closure: null, diagnostics: []};
  const validation = validateSpace(space);
  if (!validation.valid) return {...result, diagnostics: validation.diagnostics};
  let releases;
  try {
    if (!Array.isArray(pins) || new Set(pins.map(pin => pin?.id)).size !== pins.length) throw new TypeError('Choose at most one release per module id');
    releases = pins.map(pin => {
      const release = catalog.resolve(pin);
      if (release.status !== 'published' || !same(pinOf(release), pinOf(pin))) throw new TypeError('Exact published pin required');
      return release;
    });
  } catch (error) {
    return {...result, diagnostics: [diagnostic(error.code ?? 'SPACE_KNOWLEDGE_PIN_INVALID', space.id, error.message)]};
  }
  if (!Array.isArray(bindings) || bindings.some(binding => !isRecord(binding) || (binding.roleIds !== undefined && !Array.isArray(binding.roleIds)))
    || !isRecord(applicabilityFacts) || !isRecord(capabilityScopes) || !isRecord(readbackGrants)) {
    return {...result, diagnostics: [diagnostic('BINDING_INPUT_INVALID', space.id, 'Bindings must be objects and applicability, scope and grant maps must be keyed by id')]};
  }
  const options = {applicabilityFacts, capabilityScopes};
  const baseline = {spaceId: space.id, scopeId: space.scope.id, revision: space.revision, spaceHash: canonicalHash(space),
    pins: releases.map(pinOf), bindingHash: canonicalHash({bindings, ...options, readbackGrants})};
  result.baseline = baseline;
  const {maxBindings = 64, maxRuleEvaluations = 16_384, maxScenarioRuns = 1_024, maxCandidates, maxMaterializations} = budgets;
  if (![maxBindings, maxRuleEvaluations, maxScenarioRuns, maxCandidates ?? 1, maxMaterializations ?? 1].every(value => Number.isSafeInteger(value) && value > 0)) {
    return {...result, diagnostics: [diagnostic('SPACE_KNOWLEDGE_BUDGET_INVALID', space.id, 'Budgets must be positive safe integers')]};
  }
  const budgetExceeded = (boundary, detail) => ({...result, status: 'unknown',
    residual: [...result.residual, {id: `resource:${boundary}`, code: 'RESOURCE_LIMIT', boundary, detail}]});
  if (bindings.length > maxBindings) return budgetExceeded('bindings', {actual: bindings.length, max: maxBindings});
  const candidateOptions = {maxCandidates, maxMaterializations};
  const baseCandidates = buildCandidates(space, candidateOptions);
  if (baseCandidates.status === 'unknown') return budgetExceeded('base-candidates', baseCandidates.reason);
  if (baseCandidates.status !== 'sat') return {...result, status: 'unsat', candidates: baseCandidates, closure: deriveObligationClosure(space, baseCandidates)};
  const ruleCount = releases.reduce((count, release) => count + release.rules.length, 0);
  const evaluations = bindings.filter(binding => !binding.referenceOnly).length * ruleCount * baseCandidates.validCandidateIds.length;
  if (evaluations > maxRuleEvaluations) return budgetExceeded('rule-evaluations', {actual: evaluations, max: maxRuleEvaluations});
  const branches = baseCandidates.candidates.filter(candidate => candidate.valid).map(candidate => indexBranch(space, candidate));
  const bindingDiagnostics = bindingProblems(space, bindings, options, branches);
  if (bindingDiagnostics.length) return {...result, diagnostics: bindingDiagnostics};
  const projected = structuredClone(space);
  const accessContext = {readbackGrants, spaceHash: baseline.spaceHash, projectSourceIds: new Set(space.sources.map(source => source.id)),
    isPersisted: binding => branches.every(branch => matchRequirement('fact.persist', binding, branch, options).value === true)};
  const rules = applyRules(projected, bindings, releases, branches, options, accessContext);
  Object.assign(result, rules);
  const checked = validateSpace(projected);
  if (!checked.valid) return {...result, diagnostics: checked.diagnostics};
  const candidates = buildCandidates(projected, candidateOptions);
  if (candidates.status === 'unknown') return budgetExceeded('projected-candidates', candidates.reason);
  const closure = deriveObligationClosure(projected, candidates);
  if (candidates.status !== 'sat') return {...result, status: 'unsat', candidates, closure};
  const valid = candidates.candidates.filter(candidate => candidate.valid);
  const oldHoles = new Set(space.holes.map(hole => hole.id));
  const before = new Set(branches.map(({candidate}) => canonicalHash(candidate.assignment)));
  const after = new Set(valid.map(candidate => canonicalHash(Object.fromEntries(Object.entries(candidate.assignment).filter(([id]) => oldHoles.has(id))))));
  if ([...before].some(key => !after.has(key))) {
    return {...result, candidates, diagnostics: [diagnostic('KNOWLEDGE_CANDIDATE_LOSS', space.id, 'A valid project branch failed after knowledge projection')]};
  }
  const runCount = valid.length * rules.contributions.reduce((count, entry) => count + (entry.collectionReadback?.cases.length ??
    (entry.trajectoryId && (entry.kind === 'readback-scenario' || entry.projectCheck) ? 1 : 0)), 0);
  if (runCount > maxScenarioRuns) return budgetExceeded('scenario-runs', {actual: runCount, max: maxScenarioRuns});
  const diagnostics = checkReadbackScenarios(projected, valid, rules.contributions);
  if (diagnostics.length) return {...result, candidates, closure, diagnostics};
  const residual = [...rules.residual];
  for (const policy of rules.policies) {
    if (policy.allowedValues.includes('recorded-value')) residual.push({id: `policy-semantics:${policy.bindingId}:${policy.policyId}`,
      code: 'RECORDED_VALUE_SEMANTICS_REVIEW', bindingId: policy.bindingId, policyId: policy.policyId, holeId: policy.holeId});
  }
  const unresolved = residual.some(item => !['SYSTEM_EVIDENCE_REQUIRED', 'RECORDED_VALUE_SEMANTICS_REVIEW'].includes(item.code));
  return {...result, status: unresolved ? 'unknown' : 'ok', space: projected, candidates, closure, diagnostics, residual,
    verification: {scenarioRuns: runCount, projectedSpaceHash: canonicalHash(projected),
      contributionHash: canonicalHash(rules.contributions), supportHash: canonicalHash(rules.supports), residualHash: canonicalHash(residual)}};
}

function contributionImpact(previous, next) {
  const before = new Map(previous.contributions.map(value => [value.obligationId, value]));
  const after = new Map(next.contributions.map(value => [value.obligationId, value]));
  const comparable = support => support.map(({ruleId, ruleHash, sourcePins, checkPins, premises}) => ({ruleId, ruleHash, sourcePins, checkPins, premises}));
  const complete = previous.status === 'ok' && next.status === 'ok';
  return {
    completeness: complete ? 'complete' : 'partial',
    added: [...after.values()].filter(value => !before.has(value.obligationId)),
    removed: complete ? [...before.values()].filter(value => !after.has(value.obligationId)) : [],
    uncertain: complete ? [] : [...before.values()].filter(value => !after.has(value.obligationId)),
    changed: [...after.values()].filter(value => before.has(value.obligationId) && (!same(before.get(value.obligationId), value)
      || !same(comparable(previous.supports[value.obligationId]), comparable(next.supports[value.obligationId])))),
    newlyPinned: (next.baseline?.pins ?? []).filter(pin => !previous.baseline?.pins.some(old => same(pin, old))),
  };
}

export function planSpaceKnowledgeMigration({space, oldPins, newPins, customizations = [], projectResidual = [], ...options} = {}) {
  const oldEvaluation = evaluateSpaceKnowledge({space, ...options, pins: oldPins});
  const newEvaluation = evaluateSpaceKnowledge({space, ...options, pins: newPins});
  const impact = contributionImpact(oldEvaluation, newEvaluation);
  const retainedDecisions = structuredClone(customizations);
  const effectiveDecisions = structuredClone((space?.holes ?? []).map(hole => currentDecision(space, hole)).filter(Boolean));
  const conflicts = [];
  for (const newPolicy of newEvaluation.policies) {
    const {bindingId, policyId, holeId, allowedValues} = newPolicy;
    const oldPolicy = oldEvaluation.policies.find(item => item.bindingId === bindingId && item.policyId === policyId) ?? null;
    const overrides = retainedDecisions.filter(item => item.bindingId === bindingId && item.policyId === policyId);
    const effective = effectiveDecisions.find(decision => decision.holeId === holeId);
    if (effective && !overrides.some(item => item.id === effective.id)) overrides.push(effective);
    for (const decision of overrides) {
      if (!allowedValues.some(value => same(value, decision.value))) conflicts.push({code: 'KNOWLEDGE_POLICY_DECISION_CONFLICT', bindingId, policyId,
        decisionId: decision.id, holeId, projectValue: decision.value, oldPolicy, newPolicy});
    }
  }
  const byResidual = new Map();
  const removed = new Set(impact.removed.map(item => item.obligationId));
  for (const item of oldEvaluation.residual.filter(item => !removed.has(item.obligationId))) byResidual.set(item.id, item);
  for (const item of [...newEvaluation.residual, ...projectResidual]) byResidual.set(item.id, item);
  const residual = [...byResidual.values()];
  const baseline = oldEvaluation.baseline && {...oldEvaluation.baseline, projectStateHash: canonicalHash({customizations, projectResidual})};
  const status = conflicts.length ? 'conflict' : [oldEvaluation.status, newEvaluation.status].some(value => ['invalid', 'unsat'].includes(value))
    ? 'invalid' : impact.completeness === 'partial' ? 'unknown' : 'review';
  const candidate = {id: `knowledge-migration.${canonicalHash({baseline, newBaseline: newEvaluation.baseline}).slice(0, 24)}`,
    baseline, pins: newEvaluation.baseline?.pins ?? [], space: newEvaluation.space, eligibleForReview: status === 'review'};
  return {status, baseline, impact, conflicts, retainedDecisions, effectiveDecisions, residual, candidate, oldEvaluation, newEvaluation};
}

/** Trusted maintenance runner for declarative engine-backed cases. It keeps the draft inside an isolated evaluation. */
export function createSpaceKnowledgeScenarioRunner({checker, cases}) {
  const fixtures = structuredClone(cases);
  return interpretation => {
    const pin = {...pinOf(interpretation), hash: canonicalHash(interpretation)};
    const catalog = {resolve: () => ({...interpretation, ...pin, status: 'published'})};
    const results = interpretation.checks.map(contract => {
      const matching = fixtures.filter(item => item.checkId === contract.id);
      const observations = matching.map(({id, input, expect}) => {
        const evaluation = evaluateSpaceKnowledge({...input, pins: [pin], catalog});
        const activeIds = new Set(evaluation.closure?.obligations.filter(item => item.activeInCandidateIds.length).map(item => item.id) ?? []);
        const activeKinds = unique(evaluation.contributions.filter(item => activeIds.has(item.obligationId)).map(item => item.kind));
        const residualCodes = unique(evaluation.residual.map(item => item.code));
        const passed = evaluation.status === expect.status
          && (expect.activeKinds ?? []).every(kind => activeKinds.includes(kind))
          && (expect.absentKinds ?? []).every(kind => !activeKinds.includes(kind))
          && (expect.residualCodes ?? []).every(code => residualCodes.includes(code))
          && (expect.minimumScenarioRuns ?? 0) <= (evaluation.verification?.scenarioRuns ?? 0);
        return {id, passed, inputHash: canonicalHash(input), expectationHash: canonicalHash(expect),
          actual: {status: evaluation.status, activeKinds, residualCodes, scenarioRuns: evaluation.verification?.scenarioRuns ?? 0}};
      });
      return {id: contract.id, passed: observations.length > 0 && observations.every(item => item.passed), observations};
    });
    return {checker: structuredClone(checker), results};
  };
}

export {describeSpaceRelatedReadbackRelation} from './knowledge-bridge/relation-review.mjs';
export {prepareSpaceRelatedReadbackReview} from './knowledge-bridge/relation-preparation.mjs';
