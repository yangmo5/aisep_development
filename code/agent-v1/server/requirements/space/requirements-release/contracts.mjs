import {createHash} from 'node:crypto';
import {canonicalHash} from '../../identity.mjs';
import {splitInputClauses} from '../drafting/draft-schema.mjs';
import {buildRequirementDependencyIndex, forwardDependencyClosure} from '../../dependency-index.mjs';
import {buildSemanticTargets, resolveRelativePointer, validateSemanticPlans} from '../../semantic-plan.mjs';
import {compileQualityMeasurements, isMeasurementPreparationComplete} from '../../quality-measurement.mjs';
import {collectCandidateFacts} from '../materialize.mjs';
import {isSafeSpaceId, spaceIdentity} from '../schema.mjs';
import {referenceReviewLedger, checkReferenceDecisionTables} from './reference-review.mjs';

export const FUTURE_STAGE = 'actual-system-validation';
export const list = value => Array.isArray(value) ? value : [];
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const text = value => typeof value === 'string' && value.trim().length > 0;
export const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const same = (left, right) => canonicalHash(left) === canonicalHash(right);
export const iso = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
export const ids = values => Array.isArray(values) && values.every(text) && new Set(values).size === values.length;
export const sorted = values => [...new Set(values)].sort();
export const indexById = entries => new Map(entries.map(entry => [entry.id, entry]));
export const own = (object, key) => Object.hasOwn(object, key);
export const closed = (value, required, optional = []) => record(value) && required.every(key => own(value, key))
  && Object.keys(value).every(key => required.includes(key) || optional.includes(key));

export function scopeFor({space, candidate, specification, handoff, add}) {
  const available = indexById(collectCandidateFacts(space, candidate.assignment).capabilities);
  const index = buildRequirementDependencyIndex(specification);
  const nodes = indexById(index.nodes);
  const roots = handoff.capabilityIds;
  if (!ids(roots) || !roots.length) {
    add('RELEASE_SCOPE_INVALID', "Select at least one root business capability for this release scope.");
    return null;
  }
  const declared = new Set(space.scope.deliveryCapabilityIds);
  const bindings = handoff.capabilityBindings ?? {};
  if (!record(bindings)) {
    add('RELEASE_SCOPE_INVALID', "capabilityBindings must map capabilities to lists of existing semantic objects.");
    return null;
  }
  for (const [id, refs] of Object.entries(bindings)) {
    if (!available.has(id) || !ids(refs) || !refs.length || refs.some(ref => !nodes.has(ref) || nodes.get(ref).kind === 'source')) {
      add('RELEASE_CAPABILITY_BINDING_INVALID', `Capability ${id} has an unresolved semantic binding.`, {objectId:id});
    }
  }
  const targetsFor = id => {
    const target = available.get(id)?.targetId;
    return sorted([...(target && nodes.has(target) ? [target] : []), ...list(bindings[id]).filter(ref => nodes.has(ref))]);
  };
  for (const id of roots) {
    if (!declared.has(id) || !available.has(id) || !targetsFor(id).length) {
      add('RELEASE_CAPABILITY_MISSING', `Release root capability ${id} is not bound to resolvable business semantics in the selected candidate.`, {objectId:id});
    }
  }
  const capabilities = new Set(roots);
  const objects = new Set(roots.flatMap(targetsFor));
  const {model} = specification;
  const queries = list(specification.queryModule?.queries);
  const observerById = indexById(space.observers);
  const readFieldsFor = new Map(queries.map(query => [query.id, new Set(
    forwardDependencyClosure(index, [query.id]).affected.filter(id => nodes.get(id)?.kind === 'field'))]));
  const expand = () => {
    let size = -1;
    while (size !== objects.size + capabilities.size) {
      size = objects.size + capabilities.size;
      for (const id of forwardDependencyClosure(index, [...objects]).affected) if (nodes.get(id)?.kind !== 'source') objects.add(id);
      for (const entity of model.entities) {
        if (entity.fields.some(field => objects.has(field.id))) objects.add(entity.id);
        if (objects.has(entity.id)) for (const field of entity.fields) if (nodes.has(field.id)) objects.add(field.id);
      }
      for (const invariant of model.constraints) if (objects.has(invariant.entityId)) objects.add(invariant.id);
      const readFields = new Set(queries.filter(query => objects.has(query.id)).flatMap(query => [...readFieldsFor.get(query.id)]));
      for (const edge of index.edges) if (edge.kind === 'writes' && readFields.has(edge.to) && nodes.get(edge.from)?.kind === 'action') objects.add(edge.from);
      for (const [id, capability] of available) {
        // An entity can host multiple independent operations. Follow the typed targets.
        if (targetsFor(id).some(target => objects.has(target) && nodes.get(target).kind !== 'entity')
          || objects.has(capability.fact)) capabilities.add(id);
        if (capabilities.has(id)) for (const target of targetsFor(id)) objects.add(target);
      }
      for (const instance of space.base.knowledgeModuleInstances) {
        const scopedBinding = Object.values(instance.bindings).some(value => nodes.get(value)?.kind === 'field' && objects.has(value));
        if (!scopedBinding) continue;
        for (const obligation of instance.rules.flatMap(rule => rule.produces)) {
          const projection = observerById.get(obligation.targetId)?.projection;
          for (const queryId of list(projection?.queries ?? projection?.queryIds)) if (nodes.has(queryId)) objects.add(queryId);
          for (const actionId of list(projection?.actions)) if (nodes.has(actionId)) objects.add(actionId);
        }
      }
      for (const contract of space.constraints) {
        const requirements = list(contract.requiresCapabilityIds);
        if (requirements.some(id => capabilities.has(id))) for (const id of requirements) capabilities.add(id);
      }
    }
  };
  expand();
  for (const id of capabilities) {
    if (!available.has(id)) add('RELEASE_CAPABILITY_MISSING', `Transitive dependency capability ${id} is not implemented.`, {objectId:id});
  }
  for (const contract of space.constraints) {
    if (model.constraints.some(invariant => invariant.id === contract.id && same(invariant.condition, contract.predicate ?? null))) continue;
    if (contract.predicate && (list(contract.requiresCapabilityIds).length === 0
      || contract.requiresCapabilityIds.some(id => capabilities.has(id)))) {
      add('RELEASE_SPACE_PREDICATE_UNSUPPORTED', `Space predicate ${contract.id} must be lowered to an executable RDL invariant or business guard.`, {objectId:contract.id});
    }
  }
  const operationIds = sorted([
    ...model.actions.filter(action => objects.has(action.id)).map(action => action.id),
    ...queries.filter(query => objects.has(query.id)).map(query => query.id),
  ]);
  if (!operationIds.length) add('RELEASE_SCOPE_NOT_EXECUTABLE', "The release scope has no executable command or query.");
  return {
    scope: {
      id: space.scope.id,
      rootCapabilityIds: [...roots].sort(),
      requiredCapabilityIds: sorted(capabilities),
      excludedCapabilityIds: sorted(space.scope.deliveryCapabilityIds.filter(id => !capabilities.has(id))),
      objectIds: sorted(objects),
      operationIds,
      dependencyIndexHash: canonicalHash(index),
    },
    index,
    nodes,
    objects,
    available,
  };
}

/** A development scenario must be replayable entirely within the confirmed operations. */
export function classifyReleaseScenarios(scenarios, operationIds) {
  const operations = new Set(operationIds);
  const current = [];
  const mixed = [];
  for (const scenario of scenarios) {
    const stepOperations = sorted(scenario.steps.map(step => step.actionId ?? step.queryId));
    if (!stepOperations.some(id => operations.has(id))) continue;
    const outsideOperationIds = stepOperations.filter(id => !operations.has(id));
    if (outsideOperationIds.length) mixed.push({id:scenario.id, outsideOperationIds});
    else current.push(scenario);
  }
  return {current, mixed};
}

function exactSpan(span, clause, exactOccurrence = false) {
  // Native semantic-plan validation separately proves these offsets against the actual source text.
  return clause.sourceIds.includes(span.sourceId) && span.text === clause.text
    && (!exactOccurrence || (span.start === clause.start && span.end === clause.end));
}

const kindAccepts = (kind, mapping) => {
  if (kind === 'quality') return mapping.targetKind === 'quality';
  if (kind === 'observation') return mapping.targetKind === 'query' || mapping.observationIds.length > 0;
  if (kind === 'behavior' || kind === 'policy' || kind === 'exception') return ['command', 'query', 'invariant'].includes(mapping.targetKind);
  return true;
};

/** The user transcript and original reference documents keep separate ownership. */
export function releaseSourceLedger(space, handoff = {}) {
  const reference = referenceReviewLedger({space, referenceReview:handoff.referenceReview});
  const original = space.sourceLedger;
  return {reference, ledger:original ? {...original,
    clauses:[...original.clauses, ...reference.clauses],
    obligations:[...original.obligations, ...reference.obligations],
  } : null};
}

export function releaseSemanticObligationIds(space, specification, handoff = {}) {
  const {reference} = releaseSourceLedger(space, handoff);
  const native = specification.provenance?.obligations?.items;
  return [...(native ? native.map(item => item.id) : list(space.sourceLedger?.obligations).map(item => item.id)),
    ...reference.obligations.map(item => item.id)];
}

export function requirementsReleaseSourceReviewBasis({space, candidate, handoff}) {
  const {sourceReview, ...reviewedHandoff} = handoff;
  return canonicalHash({workingRevision:space.revision, workingHash:spaceIdentity(space).spaceHash,
    candidate:{id:candidate.id, assignment:candidate.assignment, specHash:candidate.specHash}, handoff:reviewedHandoff});
}

function sourceReviewFor({space, candidate, handoff, ledger, add}) {
  const receipt = handoff.sourceReview;
  if (receipt === undefined) return new Map();
  if (!closed(receipt, ['id','acceptedBy','acceptedAt','workingRevision','workingHash','basisHash','reviewed'])
    || !isSafeSpaceId(receipt.id) || !text(receipt.acceptedBy) || !iso(receipt.acceptedAt)
    || receipt.workingRevision !== space.revision || receipt.workingHash !== spaceIdentity(space).spaceHash
    || receipt.basisHash !== requirementsReleaseSourceReviewBasis({space, candidate, handoff})
    || !Array.isArray(receipt.reviewed) || !receipt.reviewed.length) {
    add('RELEASE_SOURCE_BATCH_REVIEW_INVALID', "Batch source approval must bind the current working revision, candidate, declarations and approver.");
    return new Map();
  }
  const obligations = indexById(ledger.obligations);
  const reviewed = new Map();
  for (const item of receipt.reviewed) {
    if (!closed(item, ['obligationId','disposition'], ['note']) || reviewed.has(item.obligationId) || !obligations.has(item.obligationId)
      || !['confirmed','deferred'].includes(item.disposition) || (item.disposition === 'deferred' && !text(item.note))) {
      add('RELEASE_SOURCE_BATCH_REVIEW_INVALID', "Batch review must fix each listed obligation and its disposition; deferral requires a reason.");
      continue;
    }
    reviewed.set(item.obligationId, {id:receipt.id, ...item});
  }
  return reviewed;
}

function classifiedSources({handoff, clauses, declaredScenarios, add}) {
  const classification = handoff.sourceClassifications ?? {};
  const records = handoff.interactionRecords ?? [];
  const result = new Map();
  if (!record(classification) || !Array.isArray(records)) {
    add('RELEASE_SOURCE_CLASSIFICATION_INVALID', "Source classifications and interaction records must be structured declarations.");
    return result;
  }
  const interactions = new Map();
  for (const entry of records) {
    if (!closed(entry, ['id','kind','sourceIds','clauseIds','detail']) || !isSafeSpaceId(entry.id) || interactions.has(entry.id)
      || !['process-instruction', 'question-answer'].includes(entry.kind) || !ids(entry.sourceIds) || !entry.sourceIds.length
      || !ids(entry.clauseIds) || !entry.clauseIds.length || entry.clauseIds.some(id => !clauses.has(id)) || !text(entry.detail)) {
      add('RELEASE_SOURCE_INTERACTION_INVALID', "A fixed interaction record lacks a unique identity, category, original-source reference or interaction detail.");
      continue;
    }
    interactions.set(entry.id, entry);
  }
  const scenarios = indexById(declaredScenarios);
  for (const [clauseId, entry] of Object.entries(classification)) {
    const clause = clauses.get(clauseId);
    const kind = entry?.kind;
    const valid = closed(entry, ['kind','recordIds']) && ids(entry.recordIds) && clause;
    if (valid && kind === 'unclassified' && !entry.recordIds.length) {
      add('RELEASE_SOURCE_CLASSIFICATION_REQUIRED', `Source clause ${clauseId} awaits interpretation.`, {objectId:clauseId});
      result.set(clauseId, entry);
      continue;
    }
    const recordsMatch = valid && entry.recordIds.length && entry.recordIds.every(id => {
      if (kind === 'scenario-example') return scenarios.get(id)?.sourceRefs.some(sourceId => clause.sourceIds.includes(sourceId));
      const observed = interactions.get(id);
      return observed?.kind === kind && observed.clauseIds.includes(clauseId)
        && observed.sourceIds.some(sourceId => clause.sourceIds.includes(sourceId));
    });
    if (!recordsMatch || !['scenario-example','process-instruction','question-answer'].includes(kind)) {
      add('RELEASE_SOURCE_CLASSIFICATION_INVALID', `Source clause ${clauseId} has a mismatched category or fixed scenario/interaction reference.`, {objectId:clauseId});
      continue;
    }
    result.set(clauseId, entry);
  }
  return result;
}

export function sourceFor({space, candidate, specification, declaredScenarios = specification.scenarios, scoped, handoff, add}) {
  const originalLedger = space.sourceLedger;
  if (!originalLedger || !originalLedger.clauses.length || !originalLedger.obligations.length) {
    add('RELEASE_SOURCE_LEDGER_REQUIRED', "A fixed specification requires nonempty source clauses and an obligation ledger.");
    return [];
  }
  const rawHash = value => typeof value === 'string' ? createHash('sha256').update(value, 'utf8').digest('hex') : null;
  const original = handoff.sourceInputText ?? space.sources.find(source => rawHash(source.text) === originalLedger.inputTextHash)?.text;
  const spans = splitInputClauses(original ?? '');
  if (rawHash(original) !== originalLedger.inputTextHash || !same(spans, originalLedger.clauses.map(({text,start,end}) => ({text,start,end})))) {
    add('RELEASE_SOURCE_INPUT_MISMATCH', "Original source input, clause offsets or content hash differ; pin the original input.");
  }
  const {ledger, reference} = releaseSourceLedger(space, handoff);
  for (const {code, message, ...details} of reference.diagnostics) add(code, message, details);
  if (reference.ok) checkReferenceDecisionTables({space, specification, referenceReview:handoff.referenceReview, scoped, add});
  const checked = validateSemanticPlans(specification, {obligationIds:releaseSemanticObligationIds(space, specification, handoff)});
  if (!checked.ready) add('RELEASE_SEMANTIC_PLAN_INVALID', "Semantic-plan sources, slots or typed mappings are incomplete.", {diagnostics:checked.diagnostics});
  if (!space.scope.sourceIds.length) add('RELEASE_SCOPE_SOURCE_REQUIRED', "The release project scope must reference existing sources.");
  const sources = indexById(space.sources);
  const clauses = indexById(ledger.clauses);
  const reviewed = [];
  const batch = sourceReviewFor({space, candidate, handoff, ledger, add});
  const classifications = classifiedSources({handoff, clauses, declaredScenarios, add});
  const mappings = specification.semanticPlans;
  const targets = buildSemanticTargets({model:specification.model, queryModule:specification.queryModule,
    qualityMeasurements:specification.qualityMeasurements, presentationBindings:specification.presentationBindings});
  const nativeItems = specification.provenance?.obligations?.items;
  for (const clause of clauses.values()) {
    if (!clause.sourceIds.length || !clause.obligationIds.length
      || clause.sourceIds.some(id => !sources.get(id)?.text.includes(clause.text))) {
      add('RELEASE_SOURCE_SPAN_INVALID', `Clause ${clause.id} lacks verifiable original text or an obligation mapping.`, {objectId:clause.id});
    }
  }
  for (const obligation of ledger.obligations) {
    const clause = clauses.get(obligation.clauseId);
    if (!clause || !obligation.basis.length || obligation.basis.some(id => !clause.sourceIds.includes(id))) {
      add('RELEASE_SOURCE_BINDING_INVALID', `Source obligation ${obligation.id} has a basis outside the actual clause sources.`, {objectId:obligation.id});
      continue;
    }
    const classification = classifications.get(clause.id);
    const receipt = batch.get(obligation.id);
    const reviewedStatus = receipt?.disposition ?? obligation.status;
    const hasReviewer = receipt || (obligation.reviewer === 'user' && iso(obligation.reviewedAt));
    if (obligation.referenceContext) {
      if (!receipt || reviewedStatus !== 'confirmed') add('RELEASE_SOURCE_REVIEW_REQUIRED',
        `Reference context ${obligation.id} requires explicit review of its exact source and classification.`, {objectId:obligation.id});
      reviewed.push({id:obligation.id, clauseId:clause.id, sourceIds:obligation.basis, targetIds:[],
        disposition:'reference-context', rationale:obligation.rationale, reviewId:receipt?.id ?? null});
      continue;
    }
    if (obligation.unresolved) {
      // Ambiguous original material cannot be mapped. The human may retain it outside
      // the released scope only with an explicit deferral and reason; it is never
      // silently dropped or turned into a rule by the model.
      const deferred = receipt?.disposition === 'deferred' && text(receipt?.note ?? obligation.note);
      if (!deferred) add('RELEASE_REFERENCE_UNRESOLVED_REVIEW_REQUIRED',
        `Unresolved original source material ${obligation.id} must be explicitly deferred out of scope with a reason before release.`, {objectId:obligation.id});
      reviewed.push({id:obligation.id, clauseId:clause.id, sourceIds:obligation.basis, targetIds:[],
        disposition:'deferred-outside-scope', rationale:obligation.rationale, reviewId:receipt?.id ?? null});
      continue;
    }
    if (obligation.reference && classification) {
      add('RELEASE_REFERENCE_CLASSIFICATION_INVALID', 'Original reference obligations cannot be reclassified by an acceptance proposal.', {objectId:obligation.id});
      continue;
    }
    if (classification) {
      if (classification.kind === 'unclassified') continue;
      if (['policy','quality','scope','goal','exception'].includes(obligation.kind)) {
        add('RELEASE_SOURCE_CLASSIFICATION_CONFLICT', `Business obligation ${obligation.id} requires an explicit source-interpretation correction before reclassification.`, {objectId:obligation.id});
        continue;
      }
      if (!receipt || reviewedStatus !== 'confirmed') {
        add('RELEASE_SOURCE_REVIEW_REQUIRED', `Source classification ${clause.id} requires explicit review for the same working version.`, {objectId:obligation.id});
      }
      reviewed.push({id:obligation.id, clauseId:clause.id, disposition:classification.kind, recordIds:classification.recordIds,
        reviewId:receipt?.id ?? null});
      continue;
    }
    const linkedIds = nativeItems && !obligation.reference ? nativeItems.filter(item => item.sourceSpan?.text === clause.text
      && obligation.basis.includes(item.sourceSpan?.sourceId)).map(item => item.id) : [obligation.id];
    const plans = mappings.filter(plan => plan.obligationIds.some(id => linkedIds.includes(id))
      && plan.sourceSpans.some(span => exactSpan(span, clause, obligation.reference) && obligation.basis.includes(span.sourceId)));
    const typed = plans.flatMap(plan => plan.mappings.filter(mapping => {
      const target = targets.get(mapping.objectId)?.find(target => target.kind === mapping.targetKind)?.object;
      if (!target || !kindAccepts(obligation.kind, mapping) || (target.sourceRefs && !target.sourceRefs.some(id => obligation.basis.includes(id)))) return false;
      const pointer = resolveRelativePointer(target, mapping.path);
      return pointer.found && pointer.value !== null && !(Array.isArray(pointer.value) && pointer.value.length === 0)
        && plan.slots[mapping.slot]?.some(item => item.sourceSpans.some(span => exactSpan(span, clause, obligation.reference) && obligation.basis.includes(span.sourceId)));
    }));
    if (!typed.length) {
      add('RELEASE_SOURCE_MAPPING_REQUIRED', `Source obligation ${obligation.id} lacks a semantic-slot mapping with the same original text and type.`, {objectId:obligation.id});
      continue;
    }
    const mappedIds = sorted(typed.map(mapping => mapping.objectId));
    const inScope = typed.some(mapping => scoped.objects.has(mapping.objectId)
      || mapping.targetKind === 'quality' || mapping.targetKind === 'presentation');
    const recognized = hasReviewer && (reviewedStatus === 'confirmed'
      || (!inScope && reviewedStatus === 'deferred' && text(receipt?.note ?? obligation.note)));
    if (!recognized) {
      add('RELEASE_SOURCE_REVIEW_REQUIRED', `Source obligation ${obligation.id} requires ${inScope ? "user confirmation" : "an explicit out-of-scope deferral and reason"}`, {objectId:obligation.id});
    }
    const acceptanceBindings = mappedIds.flatMap(operationId => {
      const acceptanceIds = sorted(typed.filter(mapping => mapping.objectId === operationId
        && ['command','query'].includes(mapping.targetKind)).flatMap(mapping => mapping.acceptanceIds));
      return acceptanceIds.length ? [{operationId, acceptanceIds}] : [];
    });
    reviewed.push({id:obligation.id, clauseId:clause.id, planIds:sorted(plans.map(plan => plan.id)),
      sourceIds:obligation.basis, targetIds:mappedIds, acceptanceBindings, disposition:inScope ? 'confirmed-in-scope' : `${reviewedStatus}-outside-scope`, reviewId:receipt?.id ?? null,
      ...(obligation.reference ? {sourceText:clause.text} : {})});
  }
  const ledgerSources = new Set(ledger.clauses.flatMap(clause => clause.sourceIds));
  const scopedRequirements = space.sources.filter(source => space.scope.sourceIds.includes(source.id)
    && ['user_stated', 'user_answer', 'feedback', 'imported'].includes(source.kind));
  for (const source of scopedRequirements) if (!ledgerSources.has(source.id)) {
    add('RELEASE_SOURCE_UNCOVERED', `Project requirement source ${source.id} is absent from the clause ledger.`, {objectId:source.id});
  }
  return reviewed;
}

const timeUnits = new Set(['ns', 'us', 'µs', 'ms', 's', 'sec', 'second', 'seconds', '毫秒', '秒']);
const timeMetric = /latency|response[\s_-]*time|duration|响应时间|延迟|耗时/i;
const conditionKey = value => typeof value === 'string' ? value.normalize('NFC').replace(/[\s，,；;]/gu, '') : '';
const methodKey = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s/gu, '') : '';
const validTarget = (measurement, quality) => quality?.target && quality.verification
  && measurement.metric === quality.target.metric && measurement.operator === quality.target.operator
  && measurement.target === quality.target.value && measurement.unit === quality.target.unit;

export function qualityFor({specification, qualityStages, add}) {
  const checked = compileQualityMeasurements(specification.qualityMeasurements, {model:specification.model});
  if (!checked.valid || (specification.model.qualities.length > 0 && !checked.complete)) add('RELEASE_QUALITY_INCOMPLETE', "Every declared quality requirement needs a static measurement contract.", {diagnostics:checked.diagnostics});
  const result = [];
  const qualities = indexById(specification.model.qualities);
  const measurements = indexById(specification.qualityMeasurements);
  for (const id of Object.keys(qualityStages)) if (!measurements.has(id)) {
    add('RELEASE_QUALITY_STAGE_INVALID', `The target-stage binding contains unknown measurement ${id}`, {objectId:id});
  }
  for (const measurement of measurements.values()) {
    const quality = qualities.get(measurement.qualityId);
    const nativeStage = quality?.validationStage;
    const targetStage = qualityStages[measurement.id] ?? (nativeStage === 'stage.system-validation' ? FUTURE_STAGE : null);
    if (targetStage !== FUTURE_STAGE || nativeStage === 'stage.behavior') {
      add('RELEASE_QUALITY_STAGE_INVALID', `Measurement ${measurement.id} requires an explicit, consistent actual-system validation stage; current behavioral measurements need independent verification.`, {objectId:measurement.id});
    }
    if (!isMeasurementPreparationComplete(measurement) || !validTarget(measurement, quality)
      || !measurement.sourceRefs.some(id => quality?.sourceRefs.includes(id))
      || (timeMetric.test(measurement.metric ?? '') && (!timeUnits.has(measurement.unit) || quality?.verification?.method !== 'measurement'))) {
      add('RELEASE_QUALITY_CONTRACT_INVALID', `Measurement ${measurement.id} has a metric, value, unit, setup, workload, method or source inconsistent with the quality requirement.`, {objectId:measurement.id});
    }
    const acceptedConditions = conditionKey(quality?.condition);
    const acceptedMethod = methodKey(quality?.verification?.procedure);
    if (!acceptedConditions || !acceptedMethod || acceptedConditions !== conditionKey(`${measurement.setup}，${measurement.workload}`)
      || acceptedMethod !== methodKey(measurement.procedure)) {
      add('RELEASE_QUALITY_CONDITIONS_MISMATCH', `Measurement ${measurement.id} must preserve the accepted environment, workload and verification method.`, {objectId:measurement.id});
    }
    if (measurement.status !== 'pending_implementation_validation'
      || measurement.environmentEvidence.some(entry => entry.kind === 'verification-record')) {
      add('RELEASE_QUALITY_RUNTIME_CLAIM_INVALID', `Measurement ${measurement.id} may hand off only validation obligations still awaiting actual execution.`, {objectId:measurement.id});
    }
    result.push({id:`release.quality.${measurement.id}`, kind:'quality-measurement', targetId:measurement.id,
      stage:targetStage, status:'pending_implementation_validation', contractHash:canonicalHash(measurement),
      sourceIds:measurement.sourceRefs, acceptedQualityHash:quality ? canonicalHash(quality) : null});
  }
  return result;
}



const FUTURE_VALIDATION_KINDS = new Set(['production-persistence', 'external-integration', 'concurrent-load', 'deployment-performance']);

// Obligations expressed inside a business clause still require separate system evidence.
const EXPLICIT_SYSTEM_VALIDATION = /实际系统(?:验证)?阶段|系统验证阶段|预生产验证|production validation|system validation stage/iu;
const SYSTEM_VERIFICATION_SIGNALS = new Map([
  ['production-persistence', /(?:生产|预生产|进程|服务|应用|系统|数据库)重启|重启(?:后|前后).{0,30}(?:回看|回读|恢复|仍|保留)|(?:production|process|service|system|database)\s+restart|(?:survive|after)\s+(?:a\s+)?restart/iu],
  ['external-integration', /联调|(?:外部|第三方).{0,24}(?:联接|对接|集成|对账|总账)|(?:external|third[- ]party).{0,40}(?:integration|reconciliation|ledger)|(?:integration|reconciliation).{0,40}(?:external|third[- ]party)/iu],
  ['concurrent-load', /并发(?:负载|压力)(?:验证|测试)|concurrent[- ]load (?:test|validation)/iu],
  ['deployment-performance', /部署后.{0,20}(?:测量|验证).{0,12}性能|(?:post[- ]deployment|deployment) performance (?:test|validation|benchmark)/iu],
]);

const DEFERRED_VALIDATION_SUBJECTS = new Map([
  ['生产持久化', 'production-persistence'],
  ['外部集成', 'external-integration'],
  ['并发验证', 'concurrent-load'],
]);
const DEFERRED_VALIDATION_CLAUSE = /^(?<declined>(?:暂)?不承诺\s*)?(?<subjects>.+?)\s*(?<disposition>作为后续验证义务保留|不作为后续验证义务保留|仅供讨论|(?:列|作)?为备选|(?:均)?(?:暂)?不承诺)?[。！.!]?$/u;

function futureKindsFor(text) {
  const kinds = new Set();
  // An explicit exclusion applies only to its own enumerated subjects within this source clause.
  const remaining = text.split(/([，,])/u).map(part => {
    const match = DEFERRED_VALIDATION_CLAUSE.exec(part.trim());
    const subjects = match?.groups.subjects.split(/\s*[、和及与]\s*/u).map(name => DEFERRED_VALIDATION_SUBJECTS.get(name));
    if (!subjects?.every(Boolean)) return part;
    const {declined, disposition} = match.groups;
    if (declined || (disposition && disposition !== '作为后续验证义务保留')) return '\n';
    if (disposition) for (const kind of subjects) kinds.add(kind);
    return part;
  }).join('');
  const explicitlyDeferred = kinds.size > 0;
  const explicitSystemValidation = EXPLICIT_SYSTEM_VALIDATION.test(remaining);
  for (const [kind,signal] of SYSTEM_VERIFICATION_SIGNALS) if (signal.test(remaining)) kinds.add(kind);
  if (explicitSystemValidation) {
    if (/持久化(?:、|和|及|验证|测试)|(?:persistence|durability) (?:test|validation)/iu.test(remaining)) kinds.add('production-persistence');
    if (/实际系统集成|外部系统集成|(?:external|production) system integration/iu.test(remaining)) kinds.add('external-integration');
  }
  return {kinds:[...kinds],explicitSystemValidation:explicitlyDeferred || explicitSystemValidation};
}

export function futureValidationFor({space, specification, scoped, sourceMappings, contracts, add}) {
  if (!Array.isArray(contracts)) {
    add('RELEASE_FUTURE_VALIDATION_INVALID', "Subsequent system-validation declarations must be a list of contracts.");
    return [];
  }
  const sourceIds = new Set(space.sources.filter(source => source.kind !== 'transcript_archive').map(source => source.id));
  const clauses = indexById(space.sourceLedger?.clauses ?? []);
  const dependencies = buildRequirementDependencyIndex(specification);
  const qualityIds = new Set(specification.model.qualities.map(quality => quality.id));
  const anchors = sourceMappings.filter(mapping => mapping.disposition === 'confirmed-in-scope').flatMap(mapping => {
    const clause = clauses.get(mapping.clauseId) ?? (typeof mapping.sourceText === 'string' ? {id:mapping.clauseId, text:mapping.sourceText} : null);
    if (!clause) { add('RELEASE_SOURCE_MAPPING_INVALID', 'A source mapping has no exact source clause.', {objectId:mapping.id}); return []; }
    const targetIds = new Set([...mapping.targetIds, ...forwardDependencyClosure(dependencies, mapping.targetIds).affected]);
    const quantifiedLoad = /\d+.{0,16}(?:并发|concurrent)|(?:P\d{2,3}|响应时间|response time)/iu.test(clause.text);
    const {kinds,explicitSystemValidation} = futureKindsFor(clause.text);
    if (mapping.targetIds.every(id => qualityIds.has(id)) && explicitSystemValidation && !quantifiedLoad) {
      for (const edge of dependencies.edges) if (edge.kind === 'sourceBasis' && scoped.objects.has(edge.from)
        && mapping.sourceIds.includes(edge.to)) targetIds.add(edge.from);
    }
    return kinds.flatMap(kind => {
      if ((kind === 'deployment-performance' || (kind === 'concurrent-load' && quantifiedLoad))
        && mapping.targetIds.some(id => qualityIds.has(id))) return [];
      return [{kind, obligationId:mapping.id, clauseId:clause.id, sourceText:clause.text, sourceIds:mapping.sourceIds, targetIds}];
    });
  });
  const seen = new Set();
  const covered = new Set();
  const result = [];
  for (const entry of contracts) {
    if (!closed(entry, ['id','kind','targetIds','sourceIds','environment','method','criterion'], ['sourceObligationIds'])
      || !isSafeSpaceId(entry.id) || seen.has(entry.id) || !FUTURE_VALIDATION_KINDS.has(entry.kind)
      || !ids(entry.targetIds) || !entry.targetIds.length || entry.targetIds.some(id => !scoped.objects.has(id))
      || !ids(entry.sourceIds) || !entry.sourceIds.length || entry.sourceIds.some(id => !sourceIds.has(id))
      || !text(entry.environment) || !text(entry.method) || !text(entry.criterion)
      || (entry.sourceObligationIds !== undefined && (!ids(entry.sourceObligationIds) || !entry.sourceObligationIds.length))) {
      add('RELEASE_FUTURE_VALIDATION_INVALID', "Subsequent system validation requires a unique ID, scoped semantic targets, sources, a validation environment, method and expected criterion.");
      continue;
    }
    seen.add(entry.id);
    const matches = anchors.filter(anchor => anchor.kind === entry.kind && entry.sourceIds.some(id => anchor.sourceIds.includes(id))
      && entry.targetIds.every(id => anchor.targetIds.has(id)));
    const selected = entry.sourceObligationIds === undefined ? matches : matches.filter(anchor => entry.sourceObligationIds.includes(anchor.obligationId));
    if ((entry.sourceObligationIds === undefined && matches.length > 1)
      || (entry.sourceObligationIds !== undefined && selected.length !== entry.sourceObligationIds.length)) {
      add('RELEASE_FUTURE_VALIDATION_ANCHOR_INVALID', `Validation contract ${entry.id} must explicitly select a matching source obligation.`, {objectId:entry.id});
      continue;
    }
    const sourceAnchors = selected.map(anchor => {
      covered.add(anchor);
      return {obligationId:anchor.obligationId, clauseId:anchor.clauseId, sourceText:anchor.sourceText};
    });
    result.push({id:`release.system.${entry.id}`, kind:entry.kind, targetIds:entry.targetIds, sourceIds:entry.sourceIds,
      environment:entry.environment, method:entry.method, criterion:entry.criterion, sourceAnchors,
      stage:FUTURE_STAGE, status:'pending_implementation_validation', contractHash:canonicalHash(entry)});
  }
  for (const anchor of anchors) if (!covered.has(anchor)) {
    add('RELEASE_FUTURE_VALIDATION_COVERAGE_REQUIRED', `Confirmed source ${anchor.clauseId} requires a ${anchor.kind} subsequent-validation contract linked to the release semantics.`,
      {objectId:anchor.obligationId, clauseId:anchor.clauseId, kind:anchor.kind});
  }
  return result;
}
