import {createHash} from 'node:crypto';
import {canonicalHash} from '../identity.mjs';
import {queryModuleSchema} from '../query-module.mjs';
import {isSafeSpaceId, MAX_CANDIDATES, SPACE_PROJECT_COLLECTION_LIMITS} from './schema.mjs';
import {splitInputClauses} from './drafting/draft-schema.mjs';
import {workingIdentity} from './hci/governance.mjs';
import {indexed, list, modelCollections, modelObjects, same, stop, union, validateBindings} from './incremental-composition/bindings.mjs';
import {rewriteSlice} from './incremental-composition/rewrite.mjs';
import {gateCandidate, validateSpaceShape} from './incremental-composition/gate.mjs';

const defaults = {maxCandidates: MAX_CANDIDATES, maxMaterializations: MAX_CANDIDATES,
  maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536};
const stageLists = ['requiredStageIds', 'observerIds', 'mandatoryObligationIds', 'deferrableObligationIds'];

const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');

function inputFor(space, provided, side) {
  const ledger = space.sourceLedger;
  if (!ledger) return null;
  const original = provided ?? space.sources.find(source => sha(source.text) === ledger.inputTextHash)?.text;
  if (typeof original !== 'string' || sha(original) !== ledger.inputTextHash) {
    stop('invalid', 'SLICE_SOURCE_TRANSCRIPT_UNBOUND', 'The full original submission must match its source ledger hash.', {side});
  }
  const spans = ledger.clauses.map(({text, start, end}) => ({text, start, end}));
  if (!same(splitInputClauses(original), spans)) {
    stop('invalid', 'SLICE_SOURCE_SPAN_MISMATCH', 'The source ledger does not match the spans of its original submission.', {side});
  }
  return original;
}

function mergeSourceLedger(candidate, slice, raw, diff, transcriptId) {
  const previous = candidate.sourceLedger;
  const incoming = slice.sourceLedger;
  if (!incoming) return;
  const text = raw.base === null ? raw.slice : `${raw.base}\n${raw.slice}`;
  const offset = raw.base === null ? 0 : raw.base.length + 1;
  const added = incoming.clauses.map(clause => ({...clause, start: clause.start + offset, end: clause.end + offset}));
  const clauses = [...list(previous?.clauses), ...added];
  const obligations = [...list(previous?.obligations), ...incoming.obligations];
  const inputTextHash = sha(text);
  const uncoveredClauseIds = clauses.filter(clause => !clause.sourceIds.length).map(clause => clause.id);
  if (!candidate.sources.some(source => source.text === text)) {
    candidate.sources.push({id: transcriptId, kind: 'transcript_archive', text, clauseIds: []});
  }
  diff.sourceLedger = {previousInputTextHash: previous?.inputTextHash ?? null, sliceInputTextHash: incoming.inputTextHash,
    sliceCoverageHash: incoming.coverageHash, inputTextHash, clauseIds: added.map(clause => clause.id), offset,
    transcriptSourceId: candidate.sources.find(source => source.text === text).id};
  candidate.sourceLedger = {schema: incoming.schema, inputTextHash, clauses, obligations,
    coverage: {totalClauses: clauses.length, coveredClauses: clauses.length - uncoveredClauseIds.length, uncoveredClauseIds},
    coverageHash: canonicalHash({inputTextHash, clauses, obligations})};
}

function checkBoundedArrays(space, slice) {
  for (const [path, left, right] of [
    ['/sourceLedger/clauses', space.sourceLedger?.clauses, slice.sourceLedger?.clauses],
    ['/sourceLedger/obligations', space.sourceLedger?.obligations, slice.sourceLedger?.obligations],
    ['/universe/productions', space.universe.productions, slice.universe.productions],
  ]) {
    const limit = SPACE_PROJECT_COLLECTION_LIMITS[path];
    const requested = list(left).length + list(right).length;
    if (requested > limit) stop('unknown', 'SLICE_SPACE_SCHEMA_BUDGET_EXCEEDED', 'Combined Space exceeds a compiled Space schema limit.',
      {path, requested, limit, owner: 'agent-v1/server/requirements/space/schema.mjs'});
  }
  const queryLimit = queryModuleSchema.properties.queries.maxItems;
  const queries = list(space.base.model.queries).length + list(slice.base.model.queries).length;
  if (queries > queryLimit) stop('unknown', 'SLICE_QUERY_MODULE_BUDGET_EXCEEDED', 'Combined base queries exceed the RDL query-module limit.',
    {path: '/queryModule/queries', requested: queries, limit: queryLimit, owner: 'agent-v1/server/requirements/query-module.mjs'});
}

function stageMap(space, slice) {
  const previous = indexed(space.stageContracts);
  const orders = new Set(space.stageContracts.map(stage => stage.order));
  for (const contract of slice.stageContracts) {
    const original = previous.get(contract.id);
    if (!original && orders.has(contract.order)) {
      stop('conflict', 'SLICE_STAGE_ORDER_CONFLICT', 'The slice defines a different stage at an occupied order.', {stageId: contract.id, order: contract.order});
    }
    for (const field of ['order', 'evidencePolicy', 'decisionAuthorityRole']) {
      if (original && !same(original[field], contract[field])) {
        stop('conflict', 'SLICE_STAGE_POLICY_CONFLICT', 'A slice cannot replace a canonical stage requirement.', {stageId: contract.id, field});
      }
    }
  }
  return previous;
}

function mergeStages(candidate, slice, previousStages) {
  for (const original of slice.stageContracts) {
    const previous = previousStages.get(original.id);
    if (!previous) { candidate.stageContracts.push(original); continue; }
    const target = candidate.stageContracts.find(stage => stage.id === original.id);
    for (const key of [...stageLists, 'deliveryOutputs']) target[key] = union(previous[key], original[key]);
  }
  candidate.stageContracts.sort((left, right) => left.order - right.order);
}

function mergeModel(current, incoming, sharedEntities) {
  for (const collection of Object.keys(modelCollections)) {
    if (!Object.hasOwn(incoming, collection)) continue;
    current[collection] ??= [];
    for (const entry of incoming[collection]) {
      if (collection === 'entities' && sharedEntities.has(entry.id)) {
        const owner = current.entities.find(entity => entity.id === entry.id);
        owner.fields.push(...entry.fields);
      } else current[collection].push(entry);
    }
  }
}

function spaceParts(space) {
  return [space.base, ...space.fragments, ...space.holes.flatMap(hole => Object.values(hole.facts ?? {}))];
}

function validateSliceBoundary(space, slice, oldObjects, newObjects, bound) {
  for (const [id, kind] of newObjects) {
    if (oldObjects.has(id) && (!bound.has(id) || oldObjects.get(id) !== kind)
        && !(kind === 'goal' && id === 'goal.main' && oldObjects.get(id) === 'goal')
        && !['action-input', 'query-input', 'scenario-step'].includes(kind)) {
      stop('conflict', 'SLICE_CANONICAL_ID_COLLISION', 'The slice re-declares an existing canonical object without a compatible explicit binding.',
        {objectId: id, kind, baseKind: oldObjects.get(id)});
    }
  }
  const oldHoles = indexed(space.holes);
  for (const hole of slice.holes) {
    if (oldHoles.has(hole.id)) {
      const decisions = space.decisions.filter(decision => decision.holeId === hole.id);
      stop('conflict', 'SLICE_POLICY_ID_COLLISION', 'A slice cannot redefine a policy choice in the current project.',
        {holeId: hole.id, decisionIds: decisions.map(decision => decision.id)});
    }
  }
  const oldParts = spaceParts(space), newParts = spaceParts(slice);
  const existingCapabilities = indexed(oldParts.flatMap(part => part.capabilities));
  for (const capability of newParts.flatMap(part => part.capabilities)) {
    if (existingCapabilities.has(capability.id)) stop('conflict', 'SLICE_CAPABILITY_ID_COLLISION', 'The slice re-declares a current capability.',
      {capabilityId: capability.id});
  }
  const existingFacts = indexed(oldParts.flatMap(part => part.policyFacts), 'name');
  for (const fact of newParts.flatMap(part => part.policyFacts)) {
    if (existingFacts.has(fact.name)) stop('conflict', 'SLICE_POLICY_FACT_COLLISION', 'The slice re-declares a current policy fact.',
      {name: fact.name, baseValue: existingFacts.get(fact.name).value, sliceValue: fact.value});
  }
  const oldConstraints = indexed(space.constraints);
  for (const constraint of slice.constraints) {
    if (oldConstraints.has(constraint.id)) stop('conflict', 'SLICE_POLICY_CONSTRAINT_COLLISION', 'The slice re-declares a current Space constraint.', {constraintId: constraint.id});
  }
  if (slice.decisions.length || slice.evidence.length || slice.artifacts.length || slice.events.length
      || slice.holes.some(hole => hole.status === 'resolved' || hole.resolution)
      || list(slice.sourceLedger?.obligations).some(item => item.status !== 'pending_review')) {
    stop('invalid', 'SLICE_REVISION_STATE_PRESENT', 'The incoming slice must carry draft semantics and pending reviews without imported adoption or proof state.');
  }
}

/** Compose independently compiled requirement slices. Only the caller can persist a reviewed candidate. */
export function composeRequirementSlice({space, sliceSpace, sliceId, bindings = [], budgets = {}, baseInputText, sliceInputText} = {}) {
  let baseWorking = null;
  const diff = {sliceId: sliceId ?? null, identities: [], bindings: [], stages: []};
  let retained = {};
  try {
    if (!isSafeSpaceId(sliceId)) stop('invalid', 'SLICE_ID_INVALID', 'Choose a safe stable slice ID.');
    if (!budgets || Array.isArray(budgets) || typeof budgets !== 'object' || Object.entries(budgets).some(([key, value]) =>
      !Object.hasOwn(defaults, key) || !Number.isSafeInteger(value) || value <= 0)) {
      stop('invalid', 'SLICE_BUDGET_INVALID', 'Budget keys must be supported and values must be positive safe integers.');
    }
    validateSpaceShape(space, 'base');
    baseWorking = workingIdentity(space);
    retained = {
      objectIds: [...modelObjects(space).keys()], sourceIds: space.sources.map(item => item.id), decisionIds: space.decisions.map(item => item.id),
      clauseIds: list(space.sourceLedger?.clauses).map(item => item.id), sourceObligationIds: list(space.sourceLedger?.obligations).map(item => item.id),
      knowledgeModuleInstanceIds: space.base.knowledgeModuleInstances.map(item => item.id), stageIds: space.stageContracts.map(item => item.id),
      historical: Object.fromEntries(['events', 'artifacts', 'evidence'].map(key => [key, space[key].map(item => item.id)])),
    };
    validateSpaceShape(sliceSpace, 'slice');
    checkBoundedArrays(space, sliceSpace);
    const raw = {base: inputFor(space, baseInputText, 'base'), slice: inputFor(sliceSpace, sliceInputText, 'slice')};
    const oldObjects = modelObjects(space), newObjects = modelObjects(sliceSpace);
    const namespace = sliceId.length <= 48 ? `${sliceId.length}.${sliceId}` : `hash.${sha(sliceId).slice(0, 32)}`;
    const prefix = `slice.${namespace}.`;
    if (space.sources.some(source => source.id.startsWith(prefix))) {
      stop('conflict', 'SLICE_ID_ALREADY_COMPOSED', 'This slice namespace is already present in the project.', {sliceId});
    }
    const oldStages = stageMap(space, sliceSpace);
    const reservedKeys = new Set([...Object.keys(space.base.defaults), ...Object.keys(space.base.slots),
      ...Object.keys(space.presentation.queryLabels ?? {})]);
    const mapping = new Map(), bindingsById = new Map();
    const id = (kind, value) => {
      if (value == null) return value;
      const key = `${kind}\u0000${value}`;
      if (mapping.has(key)) return mapping.get(key);
      const shared = bindingsById.get(value);
      const qualified = `${prefix}${kind}.${value}`;
      const toId = shared?.kind === kind ? shared.toId : isSafeSpaceId(qualified)
        ? qualified : `${prefix}${kind}.hash.${sha(value).slice(0, 32)}`;
      if (shared?.kind !== kind && (oldObjects.has(toId) || reservedKeys.has(toId))) {
        stop('conflict', 'SLICE_NAMESPACED_ID_COLLISION', 'A generated slice ID is already occupied in the base Space.',
          {kind, fromId: value, toId});
      }
      mapping.set(key, toId);
      diff.identities.push({kind, fromId: value, toId, ...(shared?.kind === kind ? {shared: true} : {})});
      return toId;
    };
    diff.bindings = validateBindings(space, sliceSpace, bindings, id);
    for (const binding of diff.bindings) bindingsById.set(binding.fromId, binding);
    validateSliceBoundary(space, sliceSpace, oldObjects, newObjects, bindingsById);
    for (const binding of diff.bindings) id(binding.kind, binding.fromId);
    const optionalRef = (kind, value, known) => known.has(value) ? id(kind, value) : value;
    const fields = new Set([...newObjects].filter(([, kind]) => kind === 'field').map(([key]) => key));
    const roleIds = new Set([...newObjects].filter(([, kind]) => kind === 'role').map(([key]) => key));
    const entityIds = new Set([...newObjects].filter(([, kind]) => kind === 'entity').map(([key]) => key));
    const targets = new Map();
    for (const [kind, items] of [['observer', sliceSpace.observers], ['hole', sliceSpace.holes], ['fragment', sliceSpace.fragments]]) {
      for (const item of items) targets.set(item.id, kind);
    }
    const typedRef = (kind, value) => {
      if (kind === 'space-constraint' && newObjects.get(value) === 'model-constraint') return id('model-constraint', value);
      if (kind === 'business-key-scope') return newObjects.has(value) ? id(newObjects.get(value), value) : id(kind, value);
      if (kind === 'obligation-target') return targets.has(value) ? id(targets.get(value), value) : value;
      if (kind === 'field') return optionalRef(kind, value, fields);
      if (kind === 'role') return optionalRef(kind, value, roleIds);
      if (kind === 'entity') return optionalRef(kind, value, entityIds);
      return id(kind, value);
    };
    const bound = kind => new Set(diff.bindings.filter(item => item.kind === kind).map(item => item.fromId));
    const object = value => newObjects.has(value) ? id(newObjects.get(value), value) : value;
    const slice = rewriteSlice(sliceSpace, {id: typedRef, object, bound,
      stage: value => oldStages.has(value) ? value : id('stage', value), scopeId: space.scope.id});
    diff.scope = {fromId: sliceSpace.scope.id, toId: space.scope.id, description: sliceSpace.scope.description,
      deliveryCapabilityIds: slice.scope.deliveryCapabilityIds, sourceIds: slice.scope.sourceIds};
    diff.stages = slice.stageContracts.map((stage, index) => ({fromId: sliceSpace.stageContracts[index].id, toId: stage.id, extended: oldStages.has(stage.id)}));
    const candidate = structuredClone(space);
    for (const key of ['sources', 'fragments', 'holes', 'constraints', 'observers', 'trajectories']) candidate[key].push(...slice[key]);
    candidate.universe.productions.push(...slice.universe.productions);
    candidate.seeds.obligations.push(...slice.seeds.obligations);
    for (const key of ['capabilities', 'policyFacts', 'knowledgeModuleInstances']) candidate.base[key].push(...slice.base[key]);
    const sharedEntities = new Set(diff.bindings.filter(item => item.kind === 'entity').map(item => item.toId));
    const sharedFields = new Set(diff.bindings.filter(item => item.kind === 'field').map(item => item.toId));
    const sharedRoles = new Set(diff.bindings.filter(item => item.kind === 'role').map(item => item.toId));
    if (slice.fragments.some(fragment => list(fragment.model.roles).some(role => sharedRoles.has(role.id)))) {
      stop('conflict', 'SLICE_BINDING_ROLE_OVERLAY_CONFLICT', 'A conditional fragment cannot redefine a canonical role.', {});
    }
    slice.base.model.roles = list(slice.base.model.roles).filter(role => !sharedRoles.has(role.id));
    mergeModel(candidate.base.model, slice.base.model, sharedEntities);
    candidate.base.defaults = {...candidate.base.defaults, ...Object.fromEntries(Object.entries(slice.base.defaults)
      .filter(([fieldId]) => !sharedFields.has(fieldId)))};
    Object.assign(candidate.base.slots, slice.base.slots);
    for (const key of ['sourceIds', 'deliveryCapabilityIds', 'environmentSourceIds']) candidate.scope[key] = union(candidate.scope[key], slice.scope[key]);
    mergeSourceLedger(candidate, slice, raw, diff, `${prefix}transcript.raw`);
    mergeStages(candidate, slice, oldStages);
    for (const key of ['requiredStageIds', 'unconditionalObligationIds', 'conditionalObligationIds']) {
      candidate.finalDeliveryChecklist[key] = union(candidate.finalDeliveryChecklist[key], slice.finalDeliveryChecklist[key]);
    }
    candidate.presentation.historyColumns = union(candidate.presentation.historyColumns, slice.presentation.historyColumns);
    if (candidate.presentation.historyColumns.length > 64) {
      stop('unknown', 'SLICE_SPACE_SCHEMA_BUDGET_EXCEEDED', 'Combined presentation exceeds the Space history column limit.',
        {path: '/presentation/historyColumns', requested: candidate.presentation.historyColumns.length, limit: 64, owner: 'agent-v1/server/requirements/space/schema.mjs'});
    }
    if (slice.presentation.queryLabels) candidate.presentation.queryLabels = {...candidate.presentation.queryLabels, ...slice.presentation.queryLabels};
    candidate.proposedAssignment = {
      values: {...candidate.proposedAssignment?.values, ...slice.proposedAssignment?.values},
      basis: {...candidate.proposedAssignment?.basis, ...slice.proposedAssignment?.basis},
    };
    const previousQueryIds = new Set([...oldObjects].filter(([, kind]) => kind === 'query').map(([key]) => key));
    const previousConstraintIds = new Set([...oldObjects].filter(([, kind]) => kind === 'model-constraint').map(([key]) => key));
    diff.gate = gateCandidate(candidate, {budgets: {...defaults, ...budgets}, previousQueryIds, previousConstraintIds, sharedFields});
    return {status: 'review', baseWorking, candidateSpace: candidate, diff, retained, diagnostics: []};
  } catch (error) {
    const {status, diagnostic} = error.composition ?? {status: 'invalid', diagnostic: {
      code: error.code ?? 'SLICE_COMPOSITION_FAILED', message: error.message,
    }};
    return {status, baseWorking, diff, retained, diagnostics: [diagnostic]};
  }
}
