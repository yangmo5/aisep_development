// Readable semantic plans and typed object/AST mappings (`aisep-rdl-semantic-plan/1`).
//
// A plan is the reviewable bridge between a source-obligation clause and the
// executable requirement model: five closed readable slots (allows/writes/
// preserves/observes/exceptions) and typed mappings from a slot to a command,
// query, invariant (constraint), quality, or presentation target. Every mapping
// resolves its target by stable object ID and then requires `path` to resolve
// inside that target object; array positions are only current navigation aids,
// never the stable identity.
//
// `valid` means the plan is structurally closed and every reference/path
// resolves. Completeness (each readable slot has at least one mapping, and every
// mapped behavioral obligation is covered) is a separate readiness result; this
// module never claims natural-language entailment, which still requires review.
import {diagnostic, inspectJSON, validateStructure, ID_PATTERN} from '../dsl/schema.mjs';
import {hashBytes} from '../dsl/hash.mjs';

export const SEMANTIC_PLAN_SCHEMA = 'aisep-rdl-semantic-plan/1';
export const SLOT_NAMES = Object.freeze(['allows', 'writes', 'preserves', 'observes', 'exceptions']);
export const TARGET_KINDS = Object.freeze(['command', 'query', 'invariant', 'quality', 'presentation']);
export const MAX_SEMANTIC_PLANS = 64;
export const MAX_SLOT_ITEMS = 32;
export const MAX_PLAN_MAPPINGS = 64;
export const MAX_PLAN_SPANS = 16;
export const MAX_SPAN_CHARS = 20000;

const string = {type: 'string', minLength: 1, pattern: '\\S'};
const id = {type: 'string', pattern: ID_PATTERN};
const array = items => ({type: 'array', items});
const ids = {type: 'array', items: id, uniqueItems: true};
const closed = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)),
  additionalProperties: false,
});

const spanSchema = closed({
  sourceId: id,
  start: {type: 'integer', minimum: 0},
  end: {type: 'integer', minimum: 0},
  text: string,
});
const slotItemSchema = closed({
  text: string,
  sourceSpans: {type: 'array', items: spanSchema, minItems: 1, maxItems: MAX_PLAN_SPANS},
  interpretationIds: ids,
});
const slotsSchema = closed(Object.fromEntries(SLOT_NAMES.map(name => [name, {type: 'array', items: slotItemSchema, maxItems: MAX_SLOT_ITEMS}])));
const mappingSchema = closed({
  slot: {enum: [...SLOT_NAMES]},
  targetKind: {enum: [...TARGET_KINDS]},
  objectId: id,
  path: {type: 'string', pattern: '^/(?:[^~/]|~[01])*(?:/(?:[^~/]|~[01])*)*$'},
  acceptanceIds: ids,
  observationIds: ids,
});
export const semanticPlanSchema = closed({
  schema: {enum: [SEMANTIC_PLAN_SCHEMA]},
  id,
  obligationIds: {type: 'array', items: id, minItems: 1, uniqueItems: true},
  sourceSpans: {type: 'array', items: spanSchema, maxItems: MAX_PLAN_SPANS},
  actorIds: ids,
  operationId: {type: ['string', 'null'], pattern: ID_PATTERN},
  slots: slotsSchema,
  mappings: {type: 'array', items: mappingSchema, maxItems: MAX_PLAN_MAPPINGS},
});
export const semanticPlansSchema = {type: 'array', items: semanticPlanSchema, maxItems: MAX_SEMANTIC_PLANS};

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const issue = (code, objectId, path, message, severity = 'error', category = 'invalid') => ({
  ...diagnostic(code, objectId, path, message),
  severity,
  category,
});
function dedupe(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = JSON.stringify([item.code, item.objectId ?? '', item.path ?? '', item.message ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
const objectHash = value => hashBytes(JSON.stringify(value));

// ---------------------------------------------------------------------------
// Stable target resolution (by object ID, never by collection position).
// ---------------------------------------------------------------------------
function targetMap() {
  return new Map();
}
function addTarget(map, object, kind, collection, path) {
  if (!isPlainObject(object) || typeof object.id !== 'string') return;
  const entry = {id: object.id, kind, collection, path, object, objectHash: objectHash(object)};
  const existing = map.get(object.id);
  if (existing) existing.push(entry);
  else map.set(object.id, [entry]);
}

/**
 * Index every mappable target by stable object ID. Query targets come from the
 * composed query module; quality targets may come from the model or from the
 * quality-measurement module (T11). The composed model itself is the only
 * presentation target root, addressed as `model.id` + `/presentation...`.
 */
export function buildSemanticTargets({model = null, queryModule = null, qualityMeasurements = null, presentationBindings = null} = {}) {
  const targets = targetMap();
  if (isPlainObject(model)) {
    (model.actions ?? []).forEach((action, index) => addTarget(targets, action, 'command', 'actions', `/model/actions/${index}`));
    (model.constraints ?? []).forEach((constraint, index) => addTarget(targets, constraint, 'invariant', 'constraints', `/model/constraints/${index}`));
    (model.qualities ?? []).forEach((quality, index) => addTarget(targets, quality, 'quality', 'qualities', `/model/qualities/${index}`));
    (model.entities ?? []).forEach((entity, index) => addTarget(targets, entity, 'presentation', 'entities', `/model/entities/${index}`));
    addTarget(targets, model, 'presentation', 'model', '/model');
  }
  if (isPlainObject(queryModule)) (queryModule.queries ?? []).forEach((query, index) => addTarget(targets, query, 'query', 'queries', `/queryModule/queries/${index}`));
  if (Array.isArray(qualityMeasurements)) qualityMeasurements.forEach((measurement, index) => addTarget(targets, measurement, 'quality', 'qualityMeasurements', `/qualityMeasurements/${index}`));
  if (Array.isArray(presentationBindings)) presentationBindings.forEach((binding, index) => addTarget(targets, binding, 'presentation', 'presentationBindings', `/presentationBindings/${index}`));
  return targets;
}

/** Stable observation sources: acceptance criteria, scenario steps, queries. */
export function buildObservationTargets({model = null, queryModule = null, scenarios = []} = {}) {
  const acceptance = new Map();
  const steps = new Map();
  const queries = new Map();
  if (isPlainObject(model)) {
    for (const criterion of model.acceptance ?? []) {
      if (isPlainObject(criterion) && typeof criterion.id === 'string') acceptance.set(criterion.id, {id: criterion.id, scenarioIds: Array.isArray(criterion.scenarioIds) ? [...criterion.scenarioIds] : []});
    }
    for (const scenario of model.scenarios ?? []) {
      for (const step of scenario?.steps ?? []) if (isPlainObject(step) && typeof step.id === 'string') steps.set(step.id, {id: step.id, scenarioId: scenario.id, actionId: step.actionId});
    }
  }
  if (Array.isArray(scenarios)) for (const scenario of scenarios) {
    if (scenario?.schema !== 'aisep-rdl-scenario/2' || !Array.isArray(scenario.steps)) continue;
    for (const step of scenario.steps) {
      if (!isPlainObject(step) || typeof step.id !== 'string' || steps.has(step.id)) continue;
      steps.set(step.id, {id: step.id, scenarioId: scenario.id, actionId: step.actionId ?? step.queryId});
    }
  }
  if (isPlainObject(queryModule)) for (const query of queryModule.queries ?? []) if (isPlainObject(query) && typeof query.id === 'string') queries.set(query.id, {id: query.id});
  return {acceptance, steps, queries};
}

const decode = part => part.replaceAll('~1', '/').replaceAll('~0', '~');
const arrayIndex = part => /^(0|[1-9][0-9]*)$/.test(part);
/** Resolve a JSON Pointer relative to the target object itself. */
export function resolveRelativePointer(root, path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return {found: false, reason: 'path must be a JSON Pointer relative to the target object'};
  const parts = path.split('/').slice(1).map(decode);
  let value = root;
  for (const part of parts) {
    if (Array.isArray(value)) {
      if (!arrayIndex(part) || Number(part) >= value.length) return {found: false, reason: `array index ${part} does not exist inside the target object`};
      value = value[Number(part)];
    } else if (isPlainObject(value)) {
      if (!Object.hasOwn(value, part)) return {found: false, reason: `path segment ${part} does not exist inside the target object`};
      value = value[part];
    } else {
      return {found: false, reason: `path continues past a scalar at ${part}`};
    }
  }
  return {found: true, value, hash: objectHash({path, value})};
}

// Slot -> allowed path anchors per target kind. This is the structural guard
// that rejects a `/name` pointer pretending to be a behavior mapping.
const COMMAND_ANCHORS = Object.freeze({allows: ['/guard'], writes: ['/effects'], preserves: ['/effects', '/guard'], observes: ['/notices'], exceptions: ['/guard']});
const INVARIANT_ANCHORS = Object.freeze(Object.fromEntries(SLOT_NAMES.map(slot => [slot, ['/condition']])));
const QUERY_ANCHORS = Object.freeze({allows: ['/visibility', '/predicate'], writes: [], preserves: [], observes: ['/projection'], exceptions: ['/predicate']});
const QUALITY_ANCHORS = Object.freeze(Object.fromEntries(SLOT_NAMES.map(slot => [slot, ['/target', '/verification', '/metric', '/operator', '/unit', '/workload', '/setup', '/procedure', '/environmentEvidence', '/status', '/criterion', '/evidence']])));
const anchorsFor = (targetKind, slot) => {
  if (targetKind === 'command') return COMMAND_ANCHORS[slot] ?? [];
  if (targetKind === 'invariant') return INVARIANT_ANCHORS[slot] ?? [];
  if (targetKind === 'query') return QUERY_ANCHORS[slot] ?? [];
  if (targetKind === 'quality') return QUALITY_ANCHORS[slot] ?? [];
  return null; // presentation: any path inside a binding, or /presentation under the model
};
const underAnchor = (path, anchor) => path === anchor || path.startsWith(`${anchor}/`);

function resolveTarget(targets, objectId, targetKind) {
  const candidates = targets.get(objectId);
  if (!candidates?.length) return null;
  return candidates.find(candidate => candidate.kind === targetKind) ?? null;
}

/**
 * Resolve a list of typed mappings. Returns resolved evidence plus diagnostics.
 * The returned `resolved` entries carry the stable target identity, its object
 * hash, the resolved path value hash, and resolved acceptance/observation IDs.
 */
export function resolveSemanticMappings({mappings, targets, observations = null, model = null, objectIdPrefix = '', pathPrefix = ''} = {}) {
  const resolved = [];
  const diagnostics = [];
  if (!Array.isArray(mappings)) return {resolved, diagnostics};
  for (const [index, mapping] of mappings.entries()) {
    const path = `${pathPrefix}/${index}`;
    if (!isPlainObject(mapping)) {
      diagnostics.push(issue('SEMANTIC_MAPPING_INVALID', objectIdPrefix, path, 'Each mapping must be a plain object'));
      continue;
    }
    const target = resolveTarget(targets, mapping.objectId, mapping.targetKind);
    if (!target) {
      diagnostics.push(issue('SEMANTIC_MAPPING_OBJECT_UNKNOWN', objectIdPrefix, `${path}/objectId`, `Unknown ${String(mapping.targetKind)} target ${String(mapping.objectId)}`));
      continue;
    }
    if (!SLOT_NAMES.includes(mapping.slot)) {
      diagnostics.push(issue('SEMANTIC_MAPPING_SLOT_INVALID', objectIdPrefix, `${path}/slot`, `Unknown semantic-plan slot ${String(mapping.slot)}`));
      continue;
    }
    const anchors = anchorsFor(mapping.targetKind, mapping.slot);
    const presentationAnchors = mapping.targetKind === 'presentation'
      ? target.collection === 'model' ? ['/presentation'] : target.collection === 'entities' ? ['/name'] : null
      : null;
    if (anchors && !anchors.some(anchor => underAnchor(mapping.path, anchor))) {
      diagnostics.push(issue('SEMANTIC_MAPPING_PATH_INVALID', objectIdPrefix, `${path}/path`, `A ${mapping.targetKind} ${mapping.slot} mapping must point inside ${anchors.join(' or ') || '(no writable anchor)'}; got ${String(mapping.path)}`));
      continue;
    }
    if (presentationAnchors && !presentationAnchors.some(anchor => underAnchor(mapping.path, anchor))) {
      diagnostics.push(issue('SEMANTIC_MAPPING_PATH_INVALID', objectIdPrefix, `${path}/path`, `A presentation mapping must point inside ${presentationAnchors.join(' or ')}; got ${String(mapping.path)}`));
      continue;
    }
    const pointer = resolveRelativePointer(target.object, mapping.path);
    if (!pointer.found) {
      diagnostics.push(issue('SEMANTIC_MAPPING_PATH_UNRESOLVED', objectIdPrefix, `${path}/path`, `Mapping path does not resolve inside ${mapping.objectId}: ${pointer.reason}`));
      continue;
    }
    const acceptanceIds = Array.isArray(mapping.acceptanceIds) ? [...new Set(mapping.acceptanceIds)] : [];
    const observationIds = Array.isArray(mapping.observationIds) ? [...new Set(mapping.observationIds)] : [];
    const acceptanceObservations = [];
    const scenarioObservations = [];
    const queryObservations = [];
    for (const acceptanceId of acceptanceIds) {
      const criterion = observations?.acceptance?.get(acceptanceId);
      if (!criterion) diagnostics.push(issue('SEMANTIC_MAPPING_ACCEPTANCE_UNKNOWN', objectIdPrefix, `${path}/acceptanceIds`, `Unknown acceptance criterion ${acceptanceId}`));
      else acceptanceObservations.push({id: criterion.id, scenarioIds: criterion.scenarioIds, executable: criterion.scenarioIds.length > 0});
    }
    for (const observationId of observationIds) {
      const step = observations?.steps?.get(observationId);
      const query = observations?.queries?.get(observationId);
      if (step) scenarioObservations.push({id: step.id, scenarioId: step.scenarioId, actionId: step.actionId});
      else if (query) queryObservations.push({id: query.id});
      else diagnostics.push(issue('SEMANTIC_MAPPING_OBSERVATION_UNKNOWN', objectIdPrefix, `${path}/observationIds`, `Unknown scenario step or query observation ${observationId}`));
    }
    resolved.push({
      obligationId: objectIdPrefix || null,
      ...(mapping.planId ? {planId: mapping.planId} : {}),
      slot: mapping.slot,
      targetKind: mapping.targetKind,
      objectId: target.id,
      collection: target.collection,
      objectHash: target.objectHash,
      path: mapping.path,
      resolvedPathHash: pointer.hash,
      acceptanceIds,
      observationIds,
      acceptanceObservations,
      scenarioObservations,
      queryObservations,
      commandNoticeOnly: mapping.targetKind === 'command' && underAnchor(mapping.path, '/notices'),
    });
  }
  return {resolved, diagnostics};
}

/** True when resolved mappings include an executable command/query/invariant target. */
export function hasTypedBehaviorMapping(entries) {
  return entries.some(entry => ['command', 'query', 'invariant'].includes(entry.targetKind));
}
/** True when at least one mapping carries an executable acceptance/scenario/query observation. */
export function hasObservationCoverage(entries) {
  return entries.some(entry => entry.acceptanceObservations.some(item => item.executable) || entry.scenarioObservations.length > 0 || entry.queryObservations.length > 0);
}

function normalizeSpans({spans, model, objectId, path, diagnostics}) {
  if (!Array.isArray(spans)) return [];
  const sources = new Map((model?.sources ?? []).map(source => [source.id, source]));
  const normalized = [];
  for (const [index, span] of spans.entries()) {
    const spanPath = `${path}/${index}`;
    const source = sources.get(span?.sourceId);
    if (!source) {
      diagnostics.push(issue('SEMANTIC_PLAN_SOURCE_UNKNOWN', objectId, `${spanPath}/sourceId`, `Unknown source ${String(span?.sourceId)}`));
      continue;
    }
    if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < 0 || span.end <= span.start || span.end > source.text.length) {
      diagnostics.push(issue('SEMANTIC_PLAN_SPAN_INVALID', objectId, spanPath, `Span must be a nonempty UTF-16 range inside ${source.id}`));
      continue;
    }
    if (span.end - span.start > MAX_SPAN_CHARS) {
      diagnostics.push(issue('SEMANTIC_PLAN_SPAN_TOO_LARGE', objectId, spanPath, `Span exceeds ${MAX_SPAN_CHARS} characters`));
      continue;
    }
    const exact = source.text.slice(span.start, span.end);
    if (typeof span.text !== 'string' || span.text !== exact) {
      diagnostics.push(issue('SEMANTIC_PLAN_SPAN_QUOTE_MISMATCH', objectId, `${spanPath}/text`, 'Span quote must equal source.text.slice(start,end) exactly'));
      continue;
    }
    normalized.push({sourceId: source.id, sourceHash: hashBytes(source.text), start: span.start, end: span.end, text: exact});
  }
  return normalized;
}

/**
 * Validate readable semantic plans.
 *
 * Accepts either a composed specification (`{semanticPlans, model, queryModule,
 * provenance, ...}`) or a bare plans array; `options` may override model,
 * queryModule, quality/presentation modules, obligation/interpretation identity
 * sets, and `requiredObligationIds` (obligations that must be covered).
 *
 * Returns `{valid, ready, diagnostics, mappings, plans}`:
 *   valid — closed structure plus every source span, actor, operation, target,
 *           path, acceptance and observation reference resolves;
 *   ready — valid and every readable slot has a typed mapping, plus every
 *           required behavioral obligation is covered by at least one plan.
 */
export function validateSemanticPlans(input, options = {}) {
  const specification = isPlainObject(input) && Array.isArray(input.semanticPlans) ? input : null;
  const plans = specification ? specification.semanticPlans : Array.isArray(input) ? input : null;
  const diagnostics = [];
  if (!plans) {
    diagnostics.push(issue('SEMANTIC_PLANS_INVALID', '', '/semanticPlans', 'Semantic plans must be an array or a composed specification with semanticPlans[]'));
    return {valid: false, ready: false, diagnostics, mappings: [], plans: []};
  }
  const json = inspectJSON(plans);
  if (json.length) return {valid: false, ready: false, diagnostics: json, mappings: [], plans: []};
  const model = options.model ?? specification?.model ?? null;
  const queryModule = options.queryModule ?? specification?.queryModule ?? null;
  const qualityMeasurements = options.qualityMeasurements ?? specification?.qualityMeasurements ?? null;
  const presentationBindings = options.presentationBindings ?? specification?.presentationBindings ?? null;
  const provenance = options.provenance ?? specification?.provenance ?? null;
  const obligationIds = options.obligationIds ?? (() => {
    const ledger = provenance?.obligations;
    if (!isPlainObject(ledger)) return null;
    const list = Array.isArray(ledger.items) ? ledger.items : Array.isArray(ledger.obligations) ? ledger.obligations : [];
    return list.filter(isPlainObject).map(item => item.id).filter(value => typeof value === 'string');
  })();
  const obligationIdSet = obligationIds === null ? null : obligationIds instanceof Set ? obligationIds : new Set(obligationIds);
  const interpretationIdSet = options.interpretationIds ?? (() => {
    if (!Array.isArray(provenance?.interpretations)) return null;
    return provenance.interpretations.filter(isPlainObject).map(item => item.id).filter(value => typeof value === 'string');
  })();
  const interpretationIdSetNormalized = interpretationIdSet === null ? null : interpretationIdSet instanceof Set ? interpretationIdSet : new Set(interpretationIdSet);
  const roleIds = new Set((model?.roles ?? []).filter(isPlainObject).map(role => role.id).filter(value => typeof value === 'string'));
  const targets = buildSemanticTargets({model, queryModule, qualityMeasurements, presentationBindings});
  const observations = buildObservationTargets({model, queryModule, scenarios: specification?.scenarios});
  const seenPlanIds = new Set();
  const output = [];
  const allMappings = [];
  for (const [index, plan] of plans.entries()) {
    const planPath = `/semanticPlans/${index}`;
    const objectId = isPlainObject(plan) && typeof plan.id === 'string' ? plan.id : '';
    const structure = validateStructure(plan, semanticPlanSchema, planPath, objectId);
    if (structure.length) {
      diagnostics.push(...structure);
      continue;
    }
    if (seenPlanIds.has(plan.id)) diagnostics.push(issue('DUPLICATE_ID', plan.id, `${planPath}/id`, `Semantic-plan identity ${plan.id} is not unique`));
    seenPlanIds.add(plan.id);
    const normalizedPlanSpans = normalizeSpans({spans: plan.sourceSpans, model, objectId: plan.id, path: `${planPath}/sourceSpans`, diagnostics});
    for (const actorId of plan.actorIds) if (!roleIds.has(actorId)) diagnostics.push(issue('SEMANTIC_PLAN_ACTOR_UNKNOWN', plan.id, `${planPath}/actorIds`, `Unknown actor/role ${actorId}`));
    if (obligationIdSet) for (const obligationId of plan.obligationIds) if (!obligationIdSet.has(obligationId)) diagnostics.push(issue('SEMANTIC_PLAN_OBLIGATION_UNKNOWN', plan.id, `${planPath}/obligationIds`, `Unknown obligation ${obligationId}`));
    if (plan.operationId !== null && plan.operationId !== undefined) {
      const operation = targets.get(plan.operationId)?.find(candidate => ['command', 'query', 'invariant', 'quality'].includes(candidate.kind));
      if (!operation) diagnostics.push(issue('SEMANTIC_PLAN_OPERATION_UNKNOWN', plan.id, `${planPath}/operationId`, `operationId ${plan.operationId} does not resolve to a command, query, invariant or quality target`));
    }
    const slotCounts = {};
    for (const slot of SLOT_NAMES) {
      const items = plan.slots[slot];
      slotCounts[slot] = items.length;
      for (const [itemIndex, item] of items.entries()) {
        normalizeSpans({spans: item.sourceSpans, model, objectId: plan.id, path: `${planPath}/slots/${slot}/${itemIndex}/sourceSpans`, diagnostics});
        if (interpretationIdSetNormalized) for (const interpretationId of item.interpretationIds) if (!interpretationIdSetNormalized.has(interpretationId)) diagnostics.push(issue('SEMANTIC_PLAN_INTERPRETATION_UNKNOWN', plan.id, `${planPath}/slots/${slot}/${itemIndex}/interpretationIds`, `Unknown interpretation ${interpretationId}`));
      }
    }
    const mapping = resolveSemanticMappings({mappings: plan.mappings, targets, observations, model, objectIdPrefix: plan.id, pathPrefix: `${planPath}/mappings`});
    diagnostics.push(...mapping.diagnostics);
    const coveredSlots = new Set(mapping.resolved.map(entry => entry.slot));
    for (const slot of SLOT_NAMES) {
      if (slotCounts[slot] > 0 && !coveredSlots.has(slot)) diagnostics.push(issue('SEMANTIC_MAPPING_REQUIRED', plan.id, `${planPath}/slots/${slot}`, `Readable slot "${slot}" has text but no typed mapping; a free-text summary cannot replace a structural plan`));
    }
    for (const entry of mapping.resolved) allMappings.push({...entry, planId: plan.id});
    output.push({id: plan.id, obligationIds: [...plan.obligationIds], operationId: plan.operationId ?? null, sourceSpans: normalizedPlanSpans, slotCounts, mappings: mapping.resolved.length});
  }
  const required = Array.isArray(options.requiredObligationIds) ? options.requiredObligationIds : [];
  const coveredObligationIds = new Set(output.flatMap(plan => plan.obligationIds));
  for (const obligationId of required) if (!coveredObligationIds.has(obligationId)) diagnostics.push(issue('SEMANTIC_PLAN_OBLIGATION_UNCOVERED', obligationId, '/semanticPlans', `Required obligation ${obligationId} has no readable semantic plan`));
  const deduped = dedupe(diagnostics);
  const errorCount = deduped.filter(item => item.severity === 'error').length;
  return {valid: errorCount === 0, ready: errorCount === 0, diagnostics: deduped, mappings: allMappings, plans: output};
}
