// feedback.mjs — T09 structured feedback contract (`aisep-rdl-feedback/1`).
//
// Plan §2.5/T09 and DESIGN §8.2: user feedback is saved as an immutable source and
// bound to the object/version/observation the user was looking at. This module owns
// the pure contract between the UI and the revision store:
//
//   * a request is `{action:'feedback', expectedRevision, text, context,
//     supersedesSourceId?, conflictSourceIds?}`;
//   * `context` is closed to
//     `{specHash, objectId, objectHash, path, worldHash, inputHash, queryId, actionId}`;
//     a non-applicable field is an explicit `null`, a missing field is an error and an
//     unknown field is a diagnostic — no silent defaults;
//   * `rawText` (the exact user wording) and `context` are stored separately; the
//     legacy UI locator prefix is never part of `rawText` on the new path;
//   * revision/spec/objectHash/path are verified against the current head. A stale
//     capture returns the HTTP-409 semantics, the conflicting object and
//     `preservedRawText` (the frontend's not-yet-submitted wording), and writes
//     nothing;
//   * historical feedback must opt in explicitly (`mode:'historical'`); it is stored
//     as a historical reference and is never silently re-bound to the current object;
//   * legacy records without structured identity are marked `legacy_context_unparsed`
//     and remain readable. `parseLegacyFeedbackText` deliberately does NOT parse the
//     locator prefix back into trusted fields (no regex guessing);
//   * the change category comes from the actual candidate diff (T07 dependency graph
//     plus the T01 presentation/semantic identity partitions). A model-declared
//     "presentation_only" flag is recorded as an untrusted declaration and never
//     becomes the category;
//   * routing feedback only produces the source record / classification and a review
//     requirement. It never appends the source, edits rules or approves anything.
import {hashBytes} from '../dsl/hash.mjs';
import {diagnostic, validateStructure, ID_PATTERN} from '../dsl/schema.mjs';
import {requirementObjectHash} from './local-edit.mjs';
import {analyzeRequirementChange, isPresentationOnlyChange} from './change-transaction.mjs';
import {classifySpecificationChange} from './presentation-bindings.mjs';

export const FEEDBACK_REQUEST_SCHEMA = 'aisep-rdl-feedback-request/1';
export const FEEDBACK_CONTEXT_SCHEMA = 'aisep-rdl-feedback-context/1';
export const FEEDBACK_RECORD_SCHEMA = 'aisep-rdl-feedback-record/1';
export const FEEDBACK_LEGACY_SCHEMA = 'aisep-rdl-feedback-legacy/1';
export const FEEDBACK_CLASSIFICATION_SCHEMA = 'aisep-rdl-feedback-classification/1';
export const FEEDBACK_ROUTE_SCHEMA = 'aisep-rdl-feedback-route/1';
// Fixed closed context field set (plan §2.5/T09). Order is part of the contract.
export const FEEDBACK_CONTEXT_FIELDS = Object.freeze([
  'specHash', 'objectId', 'objectHash', 'path', 'worldHash', 'inputHash', 'queryId', 'actionId',
]);
export const FEEDBACK_REQUEST_FIELDS = Object.freeze([
  'action', 'expectedRevision', 'text', 'context', 'supersedesSourceId', 'conflictSourceIds',
]);
export const FEEDBACK_LEGACY_REQUEST_FIELDS = Object.freeze([
  'action', 'expectedRevision', 'text', 'supersedesSourceId', 'conflictSourceIds',
]);
export const FEEDBACK_MODES = Object.freeze(['current', 'historical']);
export const FEEDBACK_ROUTE_STATUSES = Object.freeze(['routed', 'stale', 'invalid']);
export const FEEDBACK_CATEGORIES = Object.freeze(['presentation_only', 'semantic_change', 'no_change']);
export const MAX_FEEDBACK_TEXT = 20000;
export const MAX_CONFLICT_SOURCES = 16;
export const MAX_CONTEXT_POINTER = 512;
export const FEEDBACK_DIAGNOSTIC_CODES = Object.freeze([
  'FEEDBACK_REQUEST_INVALID', 'FEEDBACK_REQUEST_UNKNOWN_FIELD', 'FEEDBACK_ACTION_INVALID',
  'FEEDBACK_TEXT_REQUIRED', 'FEEDBACK_TEXT_LIMIT', 'FEEDBACK_REVISION_REQUIRED',
  'FEEDBACK_REVISION_STALE', 'FEEDBACK_SPEC_HASH_STALE', 'FEEDBACK_OBJECT_UNKNOWN',
  'FEEDBACK_OBJECT_HASH_STALE', 'FEEDBACK_PATH_INVALID', 'FEEDBACK_PATH_TARGET_MISMATCH',
  'FEEDBACK_QUERY_UNKNOWN', 'FEEDBACK_ACTION_UNKNOWN', 'FEEDBACK_WORLD_HASH_STALE',
  'FEEDBACK_INPUT_HASH_STALE', 'FEEDBACK_SOURCE_UNKNOWN', 'FEEDBACK_CONTEXT_REQUIRED',
  'FEEDBACK_CONTEXT_FIELD_MISSING', 'FEEDBACK_CONTEXT_UNKNOWN_FIELD',
  'FEEDBACK_CONTEXT_INCONSISTENT', 'FEEDBACK_CONTEXT_INCOMPLETE',
  'FEEDBACK_LEGACY_CONTEXT_UNPARSED', 'FEEDBACK_DECLARATION_MISMATCH',
  'FEEDBACK_DECLARED_PRESENTATION_SCOPE_VIOLATION', 'FEEDBACK_CLASSIFICATION_FAILED',
]);

const nullableId = {type: ['string', 'null'], pattern: ID_PATTERN};
const nullableHash = {type: ['string', 'null'], pattern: '^[0-9a-f]{64}$'};
const nullablePointer = {type: ['string', 'null'], minLength: 1, maxLength: MAX_CONTEXT_POINTER, pattern: '^/'};
const closed = (properties, optional = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter(key => !optional.includes(key)),
  additionalProperties: false,
});

/** Closed feedback context. Every non-applicable field must be present as `null`. */
export const feedbackContextSchema = closed(
  Object.fromEntries(FEEDBACK_CONTEXT_FIELDS.map(field => [field, field === 'objectId' || field === 'queryId' || field === 'actionId'
    ? nullableId
    : field === 'path' ? nullablePointer : nullableHash])),
);

/** Closed new-path feedback request. `context` is mandatory on the structured path. */
export const feedbackRequestSchema = closed({
  action: {enum: ['feedback']},
  expectedRevision: {type: 'integer', minimum: 0},
  text: {type: 'string', minLength: 1, maxLength: MAX_FEEDBACK_TEXT},
  context: feedbackContextSchema,
  supersedesSourceId: idSchema(),
  conflictSourceIds: {type: 'array', items: idSchema(), uniqueItems: true, maxItems: MAX_CONFLICT_SOURCES},
}, ['supersedesSourceId', 'conflictSourceIds']);

function idSchema() {
  return {type: 'string', pattern: ID_PATTERN};
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const clone = value => structuredClone(value);
const array = value => (Array.isArray(value) ? value : []);
const issue = (code, objectId, path, message, severity = 'error', details = {}) => ({
  ...diagnostic(code, objectId, path, message),
  severity,
  ...details,
});
const errorDiagnostics = diagnostics => diagnostics.filter(item => item.severity !== 'info' && item.severity !== 'warning');
function dedupe(diagnostics) {
  const seen = new Set();
  const out = [];
  for (const item of diagnostics) {
    if (!plain(item)) continue;
    const key = JSON.stringify([item.code, item.objectId ?? '', item.path ?? '', item.message ?? '', item.severity ?? '']);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Byte-derived world/input observation hashes (same serialization family as
 * `local-edit.requirementObjectHash`). They let the context name the exact state
 * the user observed without storing a second world copy.
 */
export const feedbackWorldHash = world => hashBytes(JSON.stringify(world));
export const feedbackInputHash = input => hashBytes(JSON.stringify(input));
export const feedbackObjectHash = requirementObjectHash;

// ---------------------------------------------------------------------------
// Object identity index + pointer resolution.
// The `objectId` is authoritative; `path` is an integrity check that must resolve
// back to the same object. Model-relative paths (old UI: `/actions/0`) are accepted
// as a compatibility alias of `/model/actions/0`.
// ---------------------------------------------------------------------------
const MODEL_COLLECTIONS = Object.freeze([
  ['sources', 'source'], ['goals', 'goal'], ['terms', 'term'], ['roles', 'role'],
  ['entities', 'entity'], ['actions', 'action'], ['constraints', 'constraint'],
  ['qualities', 'quality'], ['questions', 'question'], ['acceptance', 'acceptance'],
  ['scenarios', 'model-scenario'],
]);

function buildObjectIndex(specification) {
  const byId = new Map();
  const byPath = new Map();
  const add = (object, kind, module, path, aliases = []) => {
    if (!plain(object) || typeof object.id !== 'string') return;
    let entry = byId.get(object.id);
    if (!entry) {
      entry = {id: object.id, kind, module, path, object};
      byId.set(object.id, entry);
    }
    for (const candidatePath of [path, ...aliases]) if (!byPath.has(candidatePath)) byPath.set(candidatePath, entry);
  };
  const model = specification?.model;
  if (plain(model)) {
    add(model, 'model', 'model', '/model');
    for (const [collection, kind] of MODEL_COLLECTIONS) {
      const list = array(model[collection]);
      list.forEach((entryObject, index) => {
        const base = `/model/${collection}/${index}`;
        add(entryObject, kind, 'model', base, [`/${collection}/${index}`]);
        for (const nested of ['fields', 'inputFields', 'steps']) {
          if (!Array.isArray(entryObject?.[nested])) continue;
          entryObject[nested].forEach((child, childIndex) => add(child, `${kind}.${nested}`, 'model', `${base}/${nested}/${childIndex}`));
        }
      });
    }
  }
  const queryModule = specification?.queryModule;
  if (plain(queryModule)) {
    add(queryModule, 'query-module', 'queryModule', '/queryModule');
    array(queryModule.queries).forEach((query, index) => {
      const base = `/queryModule/queries/${index}`;
      add(query, 'query', 'queryModule', base);
      array(query?.inputFields).forEach((field, fieldIndex) => add(field, 'query-input-field', 'queryModule', `${base}/inputFields/${fieldIndex}`));
    });
  }
  const moduleLists = [
    ['semanticPlans', 'semantic-plan'], ['scenarios', 'scenario'],
    ['presentationBindings', 'presentation-binding'], ['qualityMeasurements', 'quality-measurement'],
  ];
  for (const [field, kind] of moduleLists) {
    array(specification?.[field]).forEach((entryObject, index) => {
      const base = `/${field}/${index}`;
      add(entryObject, kind, field, base);
      if (field === 'scenarios') {
        array(entryObject?.steps).forEach((step, stepIndex) => add(step, 'scenario-step', field, `${base}/steps/${stepIndex}`));
      }
    });
  }
  const provenance = specification?.provenance;
  if (plain(provenance)) {
    const ledger = provenance.obligations;
    if (plain(ledger)) {
      add(ledger, 'obligation-ledger', 'provenance', '/provenance/obligations');
      for (const key of ['items', 'obligations']) {
        array(ledger[key]).forEach((item, index) => add(item, 'obligation', 'provenance', `/provenance/obligations/${key}/${index}`));
      }
    }
    array(provenance.interpretations).forEach((item, index) => add(item, 'interpretation', 'provenance', `/provenance/interpretations/${index}`));
    array(provenance.sourceRelations).forEach((item, index) => add(item, 'source-relation', 'provenance', `/provenance/sourceRelations/${index}`));
  }
  return {byId, byPath};
}

function resolveJsonPointer(root, pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return {found: false, reason: 'A context path must be an absolute JSON Pointer'};
  }
  if (/~(?:[^01]|$)/.test(pointer)) return {found: false, reason: 'A context path must use valid ~0/~1 JSON Pointer escapes'};
  const parts = pointer.slice(1).split('/').map(part => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  let current = root;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return {found: false, reason: `Path ${pointer} does not resolve to a value`};
    if (Array.isArray(current)) {
      if (!/^(?:0|[1-9][0-9]*)$/.test(part) || Number(part) >= current.length) return {found: false, reason: `Path ${pointer} uses an invalid array index`};
      current = current[Number(part)];
      continue;
    }
    if (!Object.hasOwn(current, part)) return {found: false, reason: `Path ${pointer} does not resolve to an own property`};
    current = current[part];
  }
  return {found: true, value: current};
}

// ---------------------------------------------------------------------------
// Request / context validation (shape only; no currentness checks).
// ---------------------------------------------------------------------------
function rejectUnknownFields(diagnostics, value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) diagnostics.push(issue('FEEDBACK_REQUEST_UNKNOWN_FIELD', '', `${path}/${key}`, `Unknown feedback field ${key}; only the closed request/context fields may be sent`));
  }
}

/**
 * Normalize the closed context. Every one of the eight fields is required; unknown
 * fields are diagnostics; not-applicable fields are explicit `null`.
 */
export function normalizeFeedbackContext(context) {
  const diagnostics = [];
  if (!plain(context)) {
    diagnostics.push(issue('FEEDBACK_CONTEXT_REQUIRED', '', '/context', 'Structured feedback requires a context object; legacy text-only captures use the explicit legacy path'));
    return {valid: false, context: null, diagnostics};
  }
  const structure = validateStructure(context, feedbackContextSchema, '/context');
  diagnostics.push(...structure);
  const missing = FEEDBACK_CONTEXT_FIELDS.filter(field => !Object.hasOwn(context, field));
  for (const field of missing) diagnostics.push(issue('FEEDBACK_CONTEXT_FIELD_MISSING', '', `/context/${field}`, `Feedback context requires the fixed field ${field} (use null when it does not apply)`));
  for (const field of Object.keys(context)) {
    if (!FEEDBACK_CONTEXT_FIELDS.includes(field)) diagnostics.push(issue('FEEDBACK_CONTEXT_UNKNOWN_FIELD', '', `/context/${field}`, `Unknown feedback context field ${field}; context is closed to ${FEEDBACK_CONTEXT_FIELDS.join(', ')}`));
  }
  if (missing.length === 0 && structure.length === 0) {
    if (context.objectId === null) {
      if (context.objectHash !== null) diagnostics.push(issue('FEEDBACK_CONTEXT_INCONSISTENT', '', '/context/objectHash', 'objectHash must be null when no object is targeted'));
      if (context.path !== null) diagnostics.push(issue('FEEDBACK_CONTEXT_INCONSISTENT', '', '/context/path', 'path must be null when no object is targeted'));
    } else {
      if (context.objectHash === null) diagnostics.push(issue('FEEDBACK_CONTEXT_INCOMPLETE', context.objectId, '/context/objectHash', 'A targeted object requires its exact objectHash; omit the target instead of sending a partial locator'));
      if (context.path === null) diagnostics.push(issue('FEEDBACK_CONTEXT_INCOMPLETE', context.objectId, '/context/path', 'A targeted object requires its JSON Pointer path; omit the target instead of sending a partial locator'));
    }
  }
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {
    valid: errors.length === 0,
    context: errors.length === 0 ? clone(context) : null,
    contextHash: errors.length === 0 ? hashBytes(JSON.stringify(context)) : null,
    diagnostics: dedupe(diagnostics),
  };
}

/**
 * Validate a feedback request. A request without `context` is accepted only as the
 * explicit legacy capture path (marked `legacy:true`); it is never upgraded into
 * structured fields.
 */
export function validateFeedbackRequest(request) {
  const diagnostics = [];
  if (!plain(request)) {
    return {valid: false, legacy: false, request: null, diagnostics: [issue('FEEDBACK_REQUEST_INVALID', '', '', 'A feedback request must be a plain JSON object')]};
  }
  const legacy = !Object.hasOwn(request, 'context');
  const allowed = legacy ? FEEDBACK_LEGACY_REQUEST_FIELDS : FEEDBACK_REQUEST_FIELDS;
  rejectUnknownFields(diagnostics, request, allowed, '');
  if (legacy) {
    const structure = validateStructure(request, closed({
      action: {enum: ['feedback']},
      expectedRevision: {type: 'integer', minimum: 0},
      text: {type: 'string', minLength: 1, maxLength: MAX_FEEDBACK_TEXT},
      supersedesSourceId: idSchema(),
      conflictSourceIds: {type: 'array', items: idSchema(), uniqueItems: true, maxItems: MAX_CONFLICT_SOURCES},
    }, ['supersedesSourceId', 'conflictSourceIds']), '');
    diagnostics.push(...structure);
    const errors = dedupe(errorDiagnostics(diagnostics));
    return {
      valid: errors.length === 0,
      legacy: true,
      request: errors.length === 0 ? clone(request) : null,
      context: null,
      diagnostics: dedupe(diagnostics),
    };
  }
  const structure = validateStructure(request, feedbackRequestSchema, '');
  diagnostics.push(...structure);
  let context = null;
  if (!structure.length) {
    const normalized = normalizeFeedbackContext(request.context);
    diagnostics.push(...normalized.diagnostics);
    context = normalized.context;
  }
  if (request.action !== 'feedback') diagnostics.push(issue('FEEDBACK_ACTION_INVALID', '', '/action', `Feedback requests must use action:'feedback'; got ${String(request.action)}`));
  if (typeof request.text === 'string') {
    if (!request.text.trim()) diagnostics.push(issue('FEEDBACK_TEXT_REQUIRED', '', '/text', 'User feedback wording cannot be empty or whitespace-only'));
    else if (request.text.length > MAX_FEEDBACK_TEXT) diagnostics.push(issue('FEEDBACK_TEXT_LIMIT', '', '/text', `User feedback wording exceeds ${MAX_FEEDBACK_TEXT} characters`));
  }
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {
    valid: errors.length === 0,
    legacy: false,
    request: errors.length === 0 ? clone(request) : null,
    context,
    contextHash: context === null ? null : hashBytes(JSON.stringify(context)),
    diagnostics: dedupe(diagnostics),
  };
}

// ---------------------------------------------------------------------------
// Currentness verification against the current head.
// ---------------------------------------------------------------------------
function sourceIdsOf(specification) {
  return new Set(array(specification?.model?.sources).filter(source => plain(source) && typeof source.id === 'string').map(source => source.id));
}

/**
 * Resolve the captured context against the current specification and return
 * stale conflicts separately from invalid references. No side effects.
 */
export function resolveFeedbackContext(specification, context, {world, input} = {}) {
  const diagnostics = [];
  const conflicts = [];
  const evidence = {specHashVerified: null, objectHashVerified: null, pathVerified: null, worldHashVerified: null, inputHashVerified: null};
  if (!plain(specification)) {
    diagnostics.push(issue('FEEDBACK_SPEC_HASH_STALE', '', '/context/specHash', 'A composed specification is required to verify structured feedback context'));
    return {valid: false, diagnostics, conflicts, target: null, resolvedPath: null, evidence};
  }
  const index = buildObjectIndex(specification);
  let target = null;
  let resolvedPath = null;
  if (context.objectId !== null) {
    target = index.byId.get(context.objectId) ?? null;
    if (!target) {
      diagnostics.push(issue('FEEDBACK_OBJECT_UNKNOWN', context.objectId, '/context/objectId', `Feedback target object ${context.objectId} is not part of the current specification`));
    } else {
      let pointer = resolveJsonPointer(specification, context.path);
      if (!pointer.found) {
        const modelRelative = resolveJsonPointer(specification.model, context.path);
        if (modelRelative.found) pointer = {...modelRelative, modelRelative: true};
      }
      if (!pointer.found) {
        diagnostics.push(issue('FEEDBACK_PATH_INVALID', context.objectId, '/context/path', pointer.reason ?? 'Feedback context path does not resolve'));
      } else if (!plain(pointer.value) || pointer.value.id !== context.objectId) {
        diagnostics.push(issue('FEEDBACK_PATH_TARGET_MISMATCH', context.objectId, '/context/path', `Context path ${context.path} does not resolve to target object ${context.objectId}`));
      } else {
        resolvedPath = context.path;
        evidence.pathVerified = true;
      }
      const actualHash = requirementObjectHash(target.object);
      if (actualHash !== context.objectHash) {
        conflicts.push({
          kind: 'object-hash', objectId: context.objectId, path: target.path,
          expectedObjectHash: context.objectHash, currentObjectHash: actualHash,
        });
      } else evidence.objectHashVerified = true;
    }
  }
  if (context.actionId !== null) {
    const action = index.byId.get(context.actionId);
    if (!action || action.kind !== 'action') diagnostics.push(issue('FEEDBACK_ACTION_UNKNOWN', context.actionId, '/context/actionId', `Feedback action ${context.actionId} is not a declared command`));
  }
  if (context.queryId !== null) {
    const query = index.byId.get(context.queryId);
    if (!query || query.kind !== 'query') diagnostics.push(issue('FEEDBACK_QUERY_UNKNOWN', context.queryId, '/context/queryId', `Feedback query ${context.queryId} is not a declared query`));
  }
  if (context.worldHash !== null && world !== undefined) {
    const currentWorldHash = feedbackWorldHash(world);
    if (currentWorldHash !== context.worldHash) conflicts.push({kind: 'world-hash', expectedWorldHash: context.worldHash, currentWorldHash});
    else evidence.worldHashVerified = true;
  }
  if (context.inputHash !== null && input !== undefined) {
    const currentInputHash = feedbackInputHash(input);
    if (currentInputHash !== context.inputHash) conflicts.push({kind: 'input-hash', expectedInputHash: context.inputHash, currentInputHash});
    else evidence.inputHashVerified = true;
  }
  const errors = dedupe(errorDiagnostics(diagnostics));
  return {valid: errors.length === 0, diagnostics: dedupe(diagnostics), conflicts, target, resolvedPath, evidence};
}

// ---------------------------------------------------------------------------
// Legacy compatibility: readable, explicitly unparsed, never guessed.
// ---------------------------------------------------------------------------
/**
 * Read a legacy single-blob feedback text (the old UI prepended locator lines).
 * It is returned EXACTLY as stored, marked `legacy_context_unparsed`, with
 * `context:null`. The locator marker may be detected for display only; it is never
 * parsed into `specHash`/`objectId`/`objectHash`/`path`.
 */
export function parseLegacyFeedbackText(value, {sourceId = null, recordedAt = null} = {}) {
  const text = typeof value === 'string' ? value : '';
  const diagnostics = [];
  if (!text.trim()) diagnostics.push(issue('FEEDBACK_TEXT_REQUIRED', sourceId ?? '', '', 'Legacy feedback text is empty and cannot be read as a preserved source'));
  const locatorMarkerDetected = /^\[结构化语义反馈\]/m.test(text);
  diagnostics.push(issue('FEEDBACK_LEGACY_CONTEXT_UNPARSED', sourceId ?? '', '', 'Legacy feedback has no structured context; keep the original text readable and do not parse locator prefixes into trusted fields', 'info'));
  return {
    schema: FEEDBACK_LEGACY_SCHEMA,
    status: 'legacy_context_unparsed',
    sourceId,
    recordedAt,
    parsed: false,
    locatorMarkerDetected,
    // The whole legacy blob is what was preserved; it is a source, not a locator.
    rawText: text,
    readableText: text,
    context: null,
    userTextSeparated: false,
    authority: 'existing_human_feedback_action_only',
    appliesChanges: false,
    approves: false,
    diagnostics: dedupe(diagnostics),
  };
}

/**
 * Wrap legacy text into the same record envelope as structured feedback so the
 * reader/append path can stay uniform. The record is explicitly unparsed and has no
 * current-object binding.
 */
export function legacyFeedbackRecord(value, options = {}) {
  const legacy = parseLegacyFeedbackText(value, options);
  return {
    ok: legacy.diagnostics.every(item => item.severity !== 'error'),
    schema: FEEDBACK_RECORD_SCHEMA,
    record: {
      schema: FEEDBACK_RECORD_SCHEMA,
      id: options.sourceId ?? null,
      kind: 'feedback',
      mode: 'legacy',
      historical: true,
      boundToCurrent: false,
      legacyContextUnparsed: true,
      expectedRevision: null,
      rawText: legacy.rawText,
      text: legacy.rawText,
      context: null,
      contextHash: null,
      specHash: null,
      supersedesSourceId: null,
      conflictSourceIds: [],
      evidence: {specHashVerified: null, objectHashVerified: null, pathVerified: null, worldHashVerified: null, inputHashVerified: null},
      classification: null,
      authority: 'existing_human_feedback_action_only',
      appliesChanges: false,
      approves: false,
      recordedAt: options.recordedAt ?? null,
      legacy,
    },
    diagnostics: legacy.diagnostics,
    preservedRawText: legacy.rawText,
    appliesChanges: false,
    approves: false,
  };
}

// ---------------------------------------------------------------------------
// Change classification: actual candidate diff, never a self-declaration.
// ---------------------------------------------------------------------------
function declarationCategory(declaration) {
  if (!plain(declaration)) return null;
  if (typeof declaration.category === 'string') return declaration.category;
  if (declaration.presentationOnly === true) return 'presentation_only';
  if (declaration.presentationOnly === false) return 'semantic_change';
  return null;
}

/**
 * Classify the feedback against the actual candidate diff. The T07 transaction
 * provides the full dependency impact (`affected`/`reasons`/`via`); the T01 identity
 * partitions decide the presentation/semantic category (DESIGN §8.2). A model or UI
 * declaration is recorded but is never trusted as the category.
 */
export function classifyFeedbackCandidate({before, after, declaration = null, implementationHash} = {}) {
  const change = classifySpecificationChange({before, after});
  const diagnostics = [...change.diagnostics];
  let analysis = null;
  let t07PresentationOnly = null;
  let t07Error = null;
  try {
    analysis = analyzeRequirementChange(before, after, implementationHash ? {implementationHash} : {});
    t07PresentationOnly = isPresentationOnlyChange(analysis);
  } catch (error) {
    t07Error = String(error?.message ?? error);
    diagnostics.push(issue('FEEDBACK_CLASSIFICATION_FAILED', '', '/', `Explicit dependency impact analysis failed: ${t07Error}`, 'warning'));
  }
  const declaredCategory = declarationCategory(declaration);
  const declarationMismatch = declaredCategory !== null && declaredCategory !== change.category;
  if (declarationMismatch) {
    diagnostics.push(issue('FEEDBACK_DECLARATION_MISMATCH', '', '/declaration', `The declared category ${declaredCategory} does not match the actual candidate diff category ${change.category}; the actual diff decides`, 'warning', {declaredCategory, actualCategory: change.category}));
  }
  const presentationScopeViolation = declaredCategory === 'presentation_only' && change.guardEffectChanges.length > 0;
  if (presentationScopeViolation) {
    for (const difference of change.guardEffectChanges) {
      diagnostics.push(issue('FEEDBACK_DECLARED_PRESENTATION_SCOPE_VIOLATION', difference.objectId, difference.path, `The candidate was declared presentation-only but changed ${difference.slot}; presentation adjustments may not modify guards/effects`, 'error', {slot: difference.slot}));
    }
  }
  const category = change.category;
  return {
    schema: FEEDBACK_CLASSIFICATION_SCHEMA,
    category,
    declaredCategory,
    declarationTrusted: false,
    declarationMismatch,
    presentationScopeViolation,
    requiresReview: category === 'semantic_change' || category === 'invalid',
    finalSpecConfirmationRequired: true,
    partitions: change.partitions,
    guardEffectChanges: change.guardEffectChanges,
    changeAnalysis: analysis === null ? null : {
      changed: analysis.changed ?? [],
      added: analysis.added ?? [],
      removed: analysis.removed ?? [],
      affected: analysis.affected ?? [],
      affectedScenarios: analysis.affectedScenarios ?? [],
      reasons: analysis.reasons ?? [],
    },
    // The T07 node-level classifier is reported as a cross-check. It partitions by
    // `stripDisplay`, which does not treat presentationBindings as presentation
    // identity; the authoritative category is the T01 partition above.
    t07Classification: {
      presentationOnly: t07PresentationOnly,
      error: t07Error,
      agreement: t07PresentationOnly === null ? null : t07PresentationOnly === (category === 'presentation_only'),
    },
    diagnostics: dedupe(diagnostics),
  };
}

// ---------------------------------------------------------------------------
// Record construction + routing.
// ---------------------------------------------------------------------------
function staleResult({conflict, preservedRawText, diagnostics, httpStatus = 409}) {
  return {
    schema: FEEDBACK_ROUTE_SCHEMA,
    ok: false,
    status: 'stale',
    httpStatus,
    record: null,
    classification: null,
    requiresReview: true,
    finalSpecConfirmationRequired: true,
    appliesChanges: false,
    approves: false,
    preservedRawText,
    conflict: conflict ?? null,
    diagnostics: dedupe(diagnostics),
  };
}
function invalidResult({preservedRawText = null, diagnostics, httpStatus = 400}) {
  return {
    schema: FEEDBACK_ROUTE_SCHEMA,
    ok: false,
    status: 'invalid',
    httpStatus,
    record: null,
    classification: null,
    requiresReview: true,
    finalSpecConfirmationRequired: true,
    appliesChanges: false,
    approves: false,
    preservedRawText,
    conflict: null,
    diagnostics: dedupe(diagnostics),
  };
}

/**
 * Build the structured feedback record without writing anything.
 *
 * Options (all supplied by the service, which owns the revision store):
 *   - revision: current committed revision (required for the current mode)
 *   - specHash: pinned current specification hash (optional; enables verification)
 *   - world/input: the observed state/input for hash verification (optional)
 *   - mode: 'current' (default) | 'historical'
 *   - sourceId/targetRevision/recordedAt: metadata assigned by the service
 */
export function buildFeedbackRecord(request, options = {}) {
  const checked = validateFeedbackRequest(request);
  if (!checked.valid) {
    return invalidResult({preservedRawText: plain(request) && typeof request.text === 'string' ? request.text : null, diagnostics: checked.diagnostics});
  }
  if (checked.legacy) return routeLegacy(request, options);
  const context = checked.context;
  const rawText = request.text;
  const supersedesSourceId = request.supersedesSourceId ?? null;
  const conflictSourceIds = array(request.conflictSourceIds);
  const mode = options.mode ?? 'current';
  if (!FEEDBACK_MODES.includes(mode)) {
    return invalidResult({preservedRawText: rawText, diagnostics: [issue('FEEDBACK_REQUEST_INVALID', '', '/mode', `Unsupported feedback mode ${String(mode)}; expected current|historical`)]});
  }
  const historical = mode === 'historical';
  const diagnostics = [];
  const diagnosticConflicts = [];

  // Source relations always resolve against the current source set; historical
  // feedback still cites immutable sources.
  if (plain(options.specification)) {
    const sources = sourceIdsOf(options.specification);
    if (supersedesSourceId !== null && !sources.has(supersedesSourceId)) diagnostics.push(issue('FEEDBACK_SOURCE_UNKNOWN', supersedesSourceId, '/supersedesSourceId', `supersedesSourceId ${supersedesSourceId} does not identify an existing immutable source`));
    for (const [index, sourceId] of conflictSourceIds.entries()) {
      if (!sources.has(sourceId)) diagnostics.push(issue('FEEDBACK_SOURCE_UNKNOWN', sourceId, `/conflictSourceIds/${index}`, `conflictSourceIds[${index}] ${sourceId} does not identify an existing immutable source`));
    }
  }

  const resolved = plain(options.specification)
    ? resolveFeedbackContext(options.specification, context, {world: options.world, input: options.input})
    : {valid: true, diagnostics: [], conflicts: [], target: null, resolvedPath: null, evidence: {specHashVerified: null, objectHashVerified: null, pathVerified: null, worldHashVerified: null, inputHashVerified: null}};
  diagnostics.push(...resolved.diagnostics);
  diagnosticConflicts.push(...resolved.conflicts);

  // Revision / spec-hash currentness.
  const currentRevision = Number.isSafeInteger(options.revision) ? options.revision : null;
  if (currentRevision === null && !historical) {
    diagnostics.push(issue('FEEDBACK_REVISION_REQUIRED', '', '/expectedRevision', 'The current revision must be supplied to verify a structured feedback capture'));
  } else if (currentRevision !== null && request.expectedRevision !== currentRevision) {
    diagnosticConflicts.push({kind: 'revision', expectedRevision: request.expectedRevision, currentRevision, objectId: resolved.target?.id ?? null, objectPath: resolved.target?.path ?? null});
  }
  let specHash = options.specHash ?? null;
  if (context.specHash !== null) {
    if (specHash !== null && specHash !== context.specHash) {
      diagnosticConflicts.push({kind: 'spec-hash', expectedSpecHash: context.specHash, currentSpecHash: specHash});
    } else if (specHash === null) {
      diagnostics.push(issue('FEEDBACK_SPEC_HASH_STALE', '', '/context/specHash', 'The current specification hash was not supplied, so the captured specHash cannot be verified; do not treat it as current', 'warning'));
    } else resolved.evidence.specHashVerified = true;
  }

  // Historical captures may reference objects/sources that no longer exist on the
  // current head. They are stored as historical references (never applied to the
  // current object), so those currentness diagnostics become explicit warnings
  // instead of a hard rejection. Closed-shape/JSON errors stay hard errors.
  const HISTORICAL_TOLERATED = new Set([
    'FEEDBACK_OBJECT_UNKNOWN', 'FEEDBACK_PATH_INVALID', 'FEEDBACK_PATH_TARGET_MISMATCH',
    'FEEDBACK_ACTION_UNKNOWN', 'FEEDBACK_QUERY_UNKNOWN', 'FEEDBACK_SOURCE_UNKNOWN',
  ]);
  if (historical) {
    for (const item of diagnostics) if (HISTORICAL_TOLERATED.has(item.code)) item.severity = 'warning';
  }

  const hardInvalid = errorDiagnostics(diagnostics).length > 0;
  if (hardInvalid) return invalidResult({preservedRawText: rawText, diagnostics});
  const unresolvedHistorical = historical ? diagnostics.filter(item => item.severity === 'warning' && HISTORICAL_TOLERATED.has(item.code)).map(item => item.code) : [];
  const stale = diagnosticConflicts.length > 0;
  if (stale && !historical) {
    return staleResult({
      preservedRawText: rawText,
      diagnostics: [...diagnostics, ...diagnosticConflicts.map(item => issue(
        item.kind === 'revision' ? 'FEEDBACK_REVISION_STALE'
          : item.kind === 'spec-hash' ? 'FEEDBACK_SPEC_HASH_STALE'
            : item.kind === 'object-hash' ? 'FEEDBACK_OBJECT_HASH_STALE'
              : item.kind === 'world-hash' ? 'FEEDBACK_WORLD_HASH_STALE' : 'FEEDBACK_INPUT_HASH_STALE',
        item.objectId ?? '', item.path ?? `/${item.kind}`, `Feedback was captured against a different version (${item.kind}); refresh and re-verify before saving, or store it explicitly as historical feedback`,
      ))],
      conflict: diagnosticConflicts.length === 1 ? diagnosticConflicts[0] : {kind: 'multiple', conflicts: diagnosticConflicts},
    });
  }
  const historicalReferences = [];
  if (diagnosticConflicts.length) historicalReferences.push(diagnosticConflicts.length === 1 ? diagnosticConflicts[0] : {kind: 'multiple', conflicts: diagnosticConflicts});
  if (unresolvedHistorical.length) historicalReferences.push({kind: 'unresolved-context', codes: unresolvedHistorical});
  const historicalReference = historical && historicalReferences.length
    ? (historicalReferences.length === 1 ? historicalReferences[0] : {kind: 'multiple', references: historicalReferences})
    : null;

  const record = {
    schema: FEEDBACK_RECORD_SCHEMA,
    id: options.sourceId ?? null,
    kind: 'feedback',
    mode,
    historical,
    boundToCurrent: !historical,
    appliedToCurrent: false,
    legacyContextUnparsed: false,
    expectedRevision: request.expectedRevision,
    targetRevision: Number.isSafeInteger(options.targetRevision) ? options.targetRevision : null,
    rawText,
    // Compatibility alias: the preserved source text is exactly the user wording on
    // the structured path; the locator lives in `context`, not in this string.
    text: rawText,
    context: clone(context),
    contextHash: checked.contextHash,
    specHash: specHash ?? context.specHash,
    supersedesSourceId,
    conflictSourceIds,
    relations: (supersedesSourceId !== null || conflictSourceIds.length)
      ? {sourceId: options.sourceId ?? null, supersedes: supersedesSourceId, conflictsWith: [...conflictSourceIds]}
      : null,
    evidence: resolved.evidence,
    // Historical captures keep the stale/unresolved reference as evidence instead of
    // applying it to the current object.
    historicalReference,
    historicalUnresolved: historical ? unresolvedHistorical : [],
    capturedObject: resolved.target === null ? null : {objectId: resolved.target.id, kind: resolved.target.kind, module: resolved.target.module, path: resolved.target.path, resolvedPath: resolved.resolvedPath},
    classification: null,
    authority: 'existing_human_feedback_action_only',
    appliesChanges: false,
    approves: false,
    recordedAt: options.recordedAt ?? null,
  };
  return {
    schema: FEEDBACK_ROUTE_SCHEMA,
    ok: true,
    status: 'routed',
    httpStatus: 200,
    record,
    classification: null,
    requiresReview: true,
    finalSpecConfirmationRequired: true,
    appliesChanges: false,
    approves: false,
    preservedRawText: rawText,
    conflict: null,
    diagnostics: dedupe(diagnostics),
  };
}

function routeLegacy(request, options = {}) {
  const wrapped = legacyFeedbackRecord(request.text, {sourceId: options.sourceId ?? null, recordedAt: options.recordedAt ?? null});
  if (!wrapped.ok) return invalidResult({preservedRawText: request.text, diagnostics: wrapped.diagnostics});
  return {
    schema: FEEDBACK_ROUTE_SCHEMA,
    ok: true,
    status: 'routed',
    httpStatus: 200,
    record: wrapped.record,
    classification: null,
    requiresReview: true,
    finalSpecConfirmationRequired: true,
    legacyContextUnparsed: true,
    appliesChanges: false,
    approves: false,
    preservedRawText: request.text,
    conflict: null,
    diagnostics: dedupe(wrapped.diagnostics),
  };
}

/**
 * Route one feedback capture end-to-end (pure): validate + bind to the current head
 * + classify the actual candidate diff. Returns the source record and review
 * requirement only. `before` is the head the user was looking at, `after` is the
 * candidate diff the feedback proposes (both optional; without `after` no category
 * is computed and review stays required).
 */
export function routeFeedback(options = {}) {
  const built = buildFeedbackRecord(options.request, options);
  if (!built.ok) return built;
  // Legacy captures have no trusted locator/object binding; they stay readable but
  // are never classified as if they described a current candidate.
  if (built.legacyContextUnparsed) return built;
  if (options.after === undefined || options.after === null || options.before === undefined || options.before === null) return built;
  let classification;
  try {
    classification = classifyFeedbackCandidate({
      before: options.before,
      after: options.after,
      declaration: options.declaration ?? null,
      implementationHash: options.implementationHash,
    });
  } catch (error) {
    return {...built, requiresReview: true, diagnostics: dedupe([...built.diagnostics, issue('FEEDBACK_CLASSIFICATION_FAILED', '', '/', `Candidate classification failed: ${String(error?.message ?? error)}`, 'error')])};
  }
  return {
    ...built,
    record: {...built.record, classification},
    classification,
    requiresReview: classification.requiresReview,
  };
}

/**
 * Display helper: feedback wording is always plain text. HTML/script in the user's
 * wording stays literal characters; this function never builds markup.
 */
export function renderFeedbackText(record) {
  if (!plain(record)) return '';
  if (typeof record.rawText === 'string') return record.rawText;
  if (typeof record.text === 'string') return record.text;
  return '';
}
