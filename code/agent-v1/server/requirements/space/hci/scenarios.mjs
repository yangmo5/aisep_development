// space/hci/scenarios.mjs — 三个独立沙盒、原型绑定与决策视图（HCI-CONTRACT §2.5/§2.9）。
//
// 全部确定性：沙盒 A/B 真实调用 runTrajectory/executeQuery；只读 space/candidate；
// 不写盘、不调用模型。沙盒 C 在 v1 明确不可用（结构修订任务），不伪造执行结果。
import {spaceIdentity} from '../schema.mjs';
import {candidateDefaults} from '../materialize.mjs';
import {checkStageStability} from '../stability.mjs';
import {candidateSpecification, runTrajectory} from '../projectors.mjs';
import {executeQuery} from '../../query-executor.mjs';
import {READBACK_CODES, READBACK_SYNONYMS, labelTokens} from './readback.mjs';

export const SCENARIO_SCHEMA = 'aisep-hci-scenario/1';
export const PROTOTYPE_SCHEMA = 'aisep-hci-prototype/1';
export const SCENARIO_CODES = Object.freeze({
  IDENTITY_NOT_UNIQUE: 'SCENARIO_IDENTITY_NOT_UNIQUE',
});

const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);

const SAVED_FACT_TERMS = new Set([...READBACK_SYNONYMS.oversold, ...READBACK_SYNONYMS.saved, ...READBACK_SYNONYMS.quantity]);

function candidateList(candidates) {
  if (Array.isArray(candidates)) return candidates.filter(candidate => candidate && candidate.valid !== false);
  return arrayOf(candidates?.candidates).filter(candidate => candidate && candidate.valid === true);
}

function allCandidates(candidates) {
  if (Array.isArray(candidates)) return candidates;
  return arrayOf(candidates?.candidates);
}

function fieldIndex(model) {
  const index = new Map();
  for (const entity of arrayOf(model?.entities)) {
    for (const field of arrayOf(entity.fields)) index.set(field.id, {...field, entityId: entity.id});
  }
  return index;
}

function modelFieldIds(model) {
  return new Set(fieldIndex(model).keys());
}

function mergeInitial(space, candidate, trajectory) {
  const fields = modelFieldIds(candidate.model);
  const values = {};
  for (const [fieldId, value] of Object.entries(candidateDefaults(space, candidate))) {
    if (fields.has(fieldId)) values[fieldId] = clone(value);
  }
  for (const [fieldId, value] of Object.entries(trajectory?.initial?.values ?? {})) {
    if (fields.has(fieldId)) values[fieldId] = clone(value);
  }
  return values;
}

function rowFactKeys(rows, fact = null) {
  const keys = new Set();
  const factTokens = fact ? labelTokens({id: fact.factFieldId, name: fact.factLabel}) : new Set();
  for (const row of rows) {
    if (!isPlainObject(row)) continue;
    for (const key of Object.keys(row)) {
      const tokens = labelTokens({id: key, name: key});
      if (factTokens.size ? [...tokens].some(token => factTokens.has(token)) : [...tokens].some(token => SAVED_FACT_TERMS.has(token))) keys.add(key);
    }
  }
  return [...keys];
}

function queryActorRoles(candidate, queryId) {
  const declaration = arrayOf(candidate?.queryModule?.queries).find(query => query.id === queryId);
  const allowed = [...(declaration?.allowedRoles ?? [])].sort(compareUnits);
  return allowed.length ? [allowed[0]] : [];
}

function roleChoices(candidate) {
  return arrayOf(candidate?.model?.roles).map(role => role.id).sort(compareUnits);
}

function executeTailQuery(candidate, queryId, world) {
  if (!queryId) return null;
  try {
    const {specification, specIdentity} = candidateSpecification(candidate);
    const result = executeQuery(queryId, {
      specification,
      world: clone(world),
      input: {},
      actorRoles: queryActorRoles(candidate, queryId),
      actorId: null,
      specIdentity,
    });
    return {status: result.status, rows: clone(result.rows ?? null), reasonCodes: clone(result.reasonCodes ?? [])};
  } catch (error) {
    return {status: 'blocked', rows: null, reasonCodes: ['QUERY_EXECUTION_FAILED'], error: {code: error?.code ?? 'QUERY_EXECUTION_FAILED', message: String(error?.message ?? error)}};
  }
}

function stepView(step) {
  return {
    id: step.id,
    label: step.label ?? step.id,
    actionId: step.actionId ?? null,
    ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
    status: step.status ?? 'unknown',
    reasonCodes: [...(step.reasonCodes ?? [])],
    state: clone(step.after ?? step.state ?? {}),
    notices: clone(step.notices ?? []),
    queries: {},
  };
}

/** Replay trajectory: two write steps so the readback list has at least two rows to compare. */
function readbackReplay(space, candidate, trajectory, readback) {
  const listQuery = arrayOf(readback?.queries).find(query => query.isListSource) ?? null;
  const sourceFieldId = listQuery?.sourceFieldId ?? null;
  const writeActionIds = new Set(arrayOf(readback?.writtenFields).filter(field => arrayOf(field.actionId).length || field.actionId).map(field => field.actionId));
  const listField = arrayOf(readback?.listFields).find(field => field.id === sourceFieldId);
  for (const actionId of arrayOf(listField?.writtenBy)) writeActionIds.add(actionId);
  const writeStep = arrayOf(trajectory?.steps).find(step => writeActionIds.has(step.actionId))
    ?? arrayOf(trajectory?.steps).find(step => /accept|create|add|submit/i.test(step.actionId ?? ''));
  if (!writeStep) return {trajectory, extended: false};
  const action = arrayOf(candidate?.model?.actions).find(entry => entry.id === writeStep.actionId);
  const integerInput = arrayOf(action?.inputFields).find(field => field.valueType?.kind === 'integer');
  const cloneStep = (id, quantity) => ({
    id,
    label: `${writeStep.label ?? "Write operation"} (sandbox replay ${quantity})`,
    kind: 'action',
    actionId: writeStep.actionId,
    entityId: writeStep.entityId ?? action?.entityId,
    actorRolesByAction: 'auto',
    ...(Object.hasOwn(writeStep, 'actorId') ? {actorId: writeStep.actorId} : {}),
    input: integerInput ? {...clone(writeStep.input ?? {}), [integerInput.id]: quantity} : clone(writeStep.input ?? {}),
  });
  const replaySteps = [
    cloneStep('replay.write-1', 2),
    cloneStep('replay.write-2', 3),
    ...(integerInput ? [] : []),
  ];
  return {
    trajectory: {
      id: `replay.readback.${trajectory.id}`,
      name: `Readback replay: ${trajectory.name ?? trajectory.id}`,
      description: "Deterministic replay in sandbox A: use the same initial state, perform two consecutive writes, then read the list.",
      initial: clone(trajectory.initial ?? {values: {}}),
      steps: replaySteps,
    },
    extended: true,
    writeActionId: writeStep.actionId,
  };
}

function readbackScenario({space, candidate, readback, existingTrajectory}) {
  const listQuery = arrayOf(readback?.queries).find(query => query.isListSource) ?? null;
  const queryId = listQuery?.id ?? arrayOf(candidate?.queryModule?.queries)[0]?.id ?? null;
  const baseTrajectory = existingTrajectory ?? arrayOf(space.trajectories)[0] ?? null;
  if (!baseTrajectory) {
    return {
      id: 'sandbox.A.readback',
      sandbox: 'A',
      title: "Check readback continuity",
      subtitle: "Shared initial state and operation sequence: read each record after consecutive order creation",
      available: false,
      blockedReason: "The current space has no executable shared trajectory",
      initial: {},
      roleChoices: roleChoices(candidate),
      candidates: [],
      checkpoints: [],
      supportsDecisionId: null,
      sandboxNote: '',
    };
  }
  const replay = readbackReplay(space, candidate, baseTrajectory, readback);
  const executionSpace = replay.extended
    ? {...space, trajectories: [...arrayOf(space.trajectories), replay.trajectory]}
    : space;
  const trajectory = replay.trajectory;
  const initial = mergeInitial(space, candidate, trajectory);
  let run = null;
  try {
    run = runTrajectory(executionSpace, candidate, trajectory.id);
  } catch (error) {
    run = {steps: [], queries: [], finalState: initial, error: {code: error?.code ?? 'TRAJECTORY_EXECUTION_FAILED', message: String(error?.message ?? error)}};
  }
  const queryResult = executeTailQuery(candidate, queryId, run?.finalState ?? initial);
  const rows = arrayOf(queryResult?.rows);
  const relation = arrayOf(readback?.relations).find(entry => entry.queryId === queryId && entry.status === 'checked')
    ?? arrayOf(readback?.relations).find(entry => entry.queryId === queryId)
    ?? null;
  const requirements = {factFieldId: relation?.factFieldId ?? null, factLabel: relation?.factLabel ?? null};
  const businessKey = candidate.queryModule?.queries.find(query => query.id === queryId)?.businessKey;
  const identityKeys = arrayOf(businessKey?.columns);
  const factKeys = rowFactKeys(rows, requirements);
  const rowsHaveIdentity = rows.length > 0 && identityKeys.length > 0;
  const rowsHaveSavedFact = rows.length > 0 && factKeys.length > 0;
  const factValues = rows.flatMap(row => factKeys.map(key => JSON.stringify(row[key])));
  const identityValues = identityKeys.length ? rows.map(row => identityKeys.map(key => row?.[key] ?? null)) : [];
  const identityNonEmpty = identityKeys.length > 0 && rows.every(row => identityKeys.every(key => row?.[key] !== null && row?.[key] !== undefined && row?.[key] !== ''));
  const identityUnique = identityKeys.length && queryResult?.status === 'allowed' && rows.length >= 2
    ? identityNonEmpty && new Set(identityValues.map(tuple => JSON.stringify(tuple))).size === rows.length
    : null;
  const canDistinguish = rows.length >= 2
    && rowsHaveIdentity
    && rowsHaveSavedFact
    && identityUnique;
  const stepViews = arrayOf(run?.steps).map(step => {
    const view = stepView(step);
    if (step.queryId) {
      const tail = executeTailQuery(candidate, step.queryId, run?.finalState ?? initial);
      view.queries[step.queryId] = {status: tail?.status ?? 'unknown', rows: tail?.rows ?? null};
    }
    return view;
  });
  const checkpoints = [
    {
      id: 'checkpoint.A.rows',
      label: "The list returns actual records",
      expected: "The readback query returns at least one record produced by actual execution",
      actual: {rowCount: rows.length, status: queryResult?.status ?? 'unknown', columns: rows[0] ? Object.keys(rows[0]) : []},
      passed: rows.length > 0,
      requirementId: relation?.requirementId ?? null,
    },
    {
      id: 'checkpoint.A.identity',
      label: "Each row has a stable identity",
      expected: "Each row has a stable identity column that locates its order, such as orderId",
      actual: {identityColumns: identityKeys, rowCount: rows.length},
      passed: identityKeys.length ? identityNonEmpty : null,
      requirementId: relation?.requirementId ?? null,
    },
    {
      id: 'checkpoint.A.identity-unique',
      label: "Business record identities are unique",
      expected: "The business-key tuples explicitly bound by the query are nonempty and distinct",
      actual: {scope: businessKey?.scope ?? null, identityColumns: identityKeys, identityValues, rowCount: rows.length, nonEmpty: identityNonEmpty, unique: identityUnique},
      passed: identityUnique,
      requirementId: relation?.requirementId ?? null,
    },
    {
      id: 'checkpoint.A.saved-fact',
      label: "Each row includes its saved marker",
      expected: `Each row includes the required saved fact (${requirements.factLabel ?? "saved fact"})`,
      actual: {factColumns: factKeys, values: factValues, rowCount: rows.length},
      passed: rowsHaveSavedFact,
      requirementId: relation?.requirementId ?? null,
    },
    {
      id: 'checkpoint.A.distinguish',
      label: "Two records can be distinguished",
      expected: "With unique identities, two or more rows can be distinguished by order identity",
      actual: {rowCount: rows.length, identityValues, factValues, identityUnique},
      passed: identityUnique === null ? null : Boolean(canDistinguish),
      requirementId: relation?.requirementId ?? null,
    },
  ];
  const missingCodes = [];
  if (!rowsHaveSavedFact) missingCodes.push(READBACK_CODES.FACT_NOT_PROJECTED);
  if (!rowsHaveIdentity) missingCodes.push(READBACK_CODES.IDENTITY_MISSING);
  if (identityUnique === false) missingCodes.push(SCENARIO_CODES.IDENTITY_NOT_UNIQUE);
  return {
    id: 'sandbox.A.readback',
    sandbox: 'A',
    title: "Check readback continuity",
    subtitle: replay.extended ? "Perform two consecutive writes from the same initial state, then read each record; append a write when the shared trajectory produces fewer than two rows" : "Shared initial state and operation sequence: read each record after consecutive operations",
    available: true,
    blockedReason: null,
    initial,
    roleChoices: roleChoices(candidate),
    candidates: [{
      id: candidate.id,
      label: "Working candidate",
      assignment: clone(candidate.assignment ?? {}),
      steps: stepViews,
      summary: {
        finalState: clone(run?.finalState ?? {}),
        query: {id: queryId, status: queryResult?.status ?? 'unknown', rows: rows.slice(0, 8)},
        missingCodes,
        error: run?.error ?? null,
      },
    }],
    checkpoints,
    supportsDecisionId: null,
    sandboxNote: replay.extended ? "The shared trajectory covers one write; sandbox A adds one write in memory to produce two rows without changing the space." : '',
  };
}

function humanizeKeyPath(key) {
  const segments = String(key).split('/').filter(Boolean);
  const last = String(segments.at(-1) ?? key).toLowerCase();
  const labels = {
    marker: "Saved marker",
    oversold: "Oversold marker",
    onhand: "Physical inventory",
    available: "Available to promise",
    outstanding: "Outstanding committed quantity",
    remaining: "Quantity awaiting shipment",
    fulfilled: "Shipped quantity",
    quantity: "Quantity",
    status: "Operation result",
    reasoncodes: "Denial reasons",
    allowedroles: "Role permissions",
    roles: "Role permissions",
    orderid: "Order identity",
    id: "Identity",
    action: "Action",
  };
  const label = labels[last] ?? (labelTokens({id: last, name: last}).size ? [...labelTokens({id: last, name: last})][0] : last);
  const column = segments.find(segment => segment === 'rows') ? "List row · " : '';
  return `${column}${label}`;
}

function resolveWitnessValue(witnessTrajectory, candidateKey, key) {
  const steps = arrayOf(witnessTrajectory?.steps);
  const normalizedKey = String(key);
  if (normalizedKey.startsWith('/queries/')) {
    const parts = normalizedKey.split('/').filter(Boolean);
    const queryId = parts[1];
    const rest = parts.slice(2);
    const queryStep = [...steps].reverse().find(step => step.kind === 'query' && step.values?.[candidateKey]?.queryId === queryId) ?? null;
    if (!queryStep) return {label: humanizeKeyPath(normalizedKey), value: null};
    const base = queryStep.values[candidateKey] ?? {};
    return {label: humanizeKeyPath(normalizedKey), value: readPath(base, rest)};
  }
  for (const step of [...steps].reverse()) {
    if (!arrayOf(step.differingKeys).includes(normalizedKey)) continue;
    return {label: humanizeKeyPath(normalizedKey), value: readPath(step.values?.[candidateKey] ?? {}, normalizedKey.split('/').filter(Boolean))};
  }
  return {label: humanizeKeyPath(normalizedKey), value: null};
}

function readPath(value, segments) {
  let current = value;
  for (const segment of segments) {
    if (current === null || current === undefined) return null;
    if (/^\d+$/.test(segment)) {
      if (!Array.isArray(current)) return null;
      current = current[Number(segment)];
    } else {
      if (typeof current !== 'object') return null;
      current = current[segment];
    }
  }
  return current === undefined ? null : current;
}

function decisionStatusOf(space, hole) {
  if (!hole) return 'undecided';
  if (hole.status === 'resolved') return 'adopted';
  if (hole.status === 'deferred') return 'deferred';
  if (hole.status === 'out_of_scope') return 'replaced';
  return 'undecided';
}

function decisionsViewFor(space, decisions, statuses, requirementIdsByHole = {}) {
  return arrayOf(space.holes).map(hole => {
    const resolution = isPlainObject(hole.resolution) ? hole.resolution : null;
    const decision = resolution ? arrayOf(decisions).find(entry => entry?.id === resolution.decisionId) ?? null : null;
    const status = decisionStatusOf(space, hole);
    const domain = hole.kind === 'fragment'
      ? arrayOf(hole.alternatives).map(alternative => ({value: alternative.id, label: alternative.label, consequence: alternative.consequence}))
      : arrayOf(hole.domain).map(entry => ({value: entry.value, label: entry.label, consequence: entry.consequence}));
    const currentValue = resolution?.value ?? null;
    const currentOption = currentValue === null ? null : domain.find(option => JSON.stringify(option.value) === JSON.stringify(currentValue)) ?? null;
    const entityUsage = new Map();
    for (const action of arrayOf(space.base?.model?.actions)) {
      const entityId = action.entityId;
      if (typeof entityId === 'string') entityUsage.set(entityId, (entityUsage.get(entityId) ?? 0) + 1);
    }
    const usedEntityId = [...entityUsage.entries()].sort((left, right) => right[1] - left[1] || compareUnits(left[0], right[0]))[0]?.[0] ?? null;
    const entityName = arrayOf(space.base?.model?.entities).find(entity => entity.id === usedEntityId)?.name
      ?? arrayOf(space.base?.model?.entities)[0]?.name ?? "objects";
    return {
      id: `decision.${hole.id}`,
      holeId: hole.id,
      title: hole.title ?? hole.id,
      question: hole.question ?? hole.title ?? '',
      status,
      current: status === 'adopted' && currentOption
        ? {
          value: currentOption.value,
          label: currentOption.label,
          consequence: currentOption.consequence,
          decisionId: decision?.id ?? resolution?.decisionId ?? null,
          scope: decision?.scope ?? 'all',
          adoptedAt: decision?.recordedAt ?? resolution?.recordedAt ?? null,
        }
        : null,
      options: domain,
      relatedRequirementIds: [...(requirementIdsByHole[hole.id] ?? [])],
      scopeOptions: [
        {value: 'all', label: `All ${entityName}`, supported: true},
        {value: 'new-only', label: `New only: ${entityName}`, supported: false, unsupportedReason: "The current specification does not model separate policies for existing and new objects; a structural revision task is required"},
      ],
      axes: {
        explanation: 'pending',
        decision: status,
        implementation: 'pending',
      },
      selection: statuses?.selection?.[hole.id] ?? null,
    };
  });
}

function prototypeFor({space, candidate, workingHash, requirementIdsFor, assumption}) {
  const model = candidate.model;
  const related = (kind, id) => (typeof requirementIdsFor === 'function' ? [...(requirementIdsFor(kind, id) ?? [])] : []);
  const actions = arrayOf(model.actions).map(action => ({
    bindingId: `bind.action.${action.id}`,
    actionId: action.id,
    label: action.name ?? action.id,
    entityId: action.entityId ?? null,
    inputs: arrayOf(action.inputFields).map(field => ({
      bindingId: `bind.input.${action.id}.${field.id}`,
      fieldId: field.id,
      label: field.name ?? field.id,
      type: field.valueType?.kind ?? 'unknown',
      unit: field.valueType?.unit ?? null,
    })),
    allowedRoles: [...arrayOf(action.allowedRoles)].sort(compareUnits),
    relatedRequirementIds: related('action', action.id),
  }));
  const lists = arrayOf(candidate.queryModule?.queries).map(query => {
    const elementFields = query.resultType?.kind === 'list' && query.resultType.elementType?.kind === 'record'
      ? arrayOf(query.resultType.elementType.fields)
      : [];
    return {
      bindingId: `bind.query.${query.id}`,
      queryId: query.id,
      label: query.name ?? query.id,
      columns: elementFields.map(field => ({
        bindingId: `bind.column.${query.id}.${field.id}`,
        columnId: field.id,
        label: field.name ?? field.id,
        fieldId: field.id,
        relatedRequirementIds: [...related('field', field.id), ...related('query', query.id)],
      })),
      relatedRequirementIds: related('query', query.id),
    };
  });
  const fields = arrayOf(model.entities).flatMap(entity => arrayOf(entity.fields).map(field => ({
    bindingId: `bind.field.${field.id}`,
    fieldId: field.id,
    label: field.name ?? field.id,
    type: field.valueType?.kind ?? 'unknown',
    entityId: entity.id,
    relatedRequirementIds: related('field', field.id),
  })));
  const trajectory = arrayOf(space.trajectories)[0] ?? null;
  return {
    schema: PROTOTYPE_SCHEMA,
    candidateId: candidate.id,
    workingHash: workingHash ?? null,
    assumption: assumption ?? null,
    initialWorld: mergeInitial(space, candidate, trajectory),
    actions,
    lists,
    fields,
    mode: 'working-draft',
  };
}

function behaviorStage(space) {
  const contracts = arrayOf(space.stageContracts);
  const observerIndex = new Map(arrayOf(space.observers).map(observer => [observer.id, observer]));
  const trajectoryCount = contract => arrayOf(contract.observerIds).filter(id => observerIndex.get(id)?.kind === 'trajectory').length;
  const candidatesWithTrajectory = contracts.filter(contract => trajectoryCount(contract) > 0);
  if (candidatesWithTrajectory.length) return [...candidatesWithTrajectory].sort((left, right) => trajectoryCount(right) - trajectoryCount(left) || compareUnits(left.id, right.id))[0];
  return contracts.find(contract => /behavior|fulfillment|scenario/i.test(contract.id)) ?? contracts[0] ?? null;
}

function scenarioCandidateDifference({space, candidates, workingCandidate}) {
  const stageContract = behaviorStage(space);
  const base = {
    id: 'sandbox.B.candidate-difference',
    sandbox: 'B',
    title: "Compare fulfillment approaches",
    subtitle: "Compare actual business differences between candidate branches from a shared initial state",
    available: false,
    blockedReason: null,
    initial: {},
    roleChoices: roleChoices(workingCandidate),
    candidates: [],
    checkpoints: [],
    supportsDecisionId: null,
    sandboxNote: '',
  };
  if (!stageContract) return {...base, blockedReason: "The space has no behavior-stage contract to compare"};
  let report = null;
  try {
    report = checkStageStability({space, candidates, stageContract});
  } catch (error) {
    return {...base, blockedReason: `Stability analysis failed: ${String(error?.message ?? error)}`};
  }
  const witness = report?.witness ?? null;
  if (!witness || report.status !== 'unstable') {
    return {...base, blockedReason: "The current selection is unique; there are no candidate differences to compare"};
  }
  const candidateA = allCandidates(candidates).find(candidate => candidate.id === witness.candidateA?.id) ?? null;
  const candidateB = allCandidates(candidates).find(candidate => candidate.id === witness.candidateB?.id) ?? null;
  if (!candidateA || !candidateB) return {...base, blockedReason: "A witness candidate is outside the current candidate domain; the candidates may have changed"};
  const trajectoryId = witness.trajectory?.trajectoryId ?? null;
  const baseTrajectory = arrayOf(space.trajectories).find(trajectory => trajectory.id === trajectoryId) ?? null;
  const initialA = witness.trajectory?.initial?.candidateA ?? mergeInitial(space, candidateA, baseTrajectory);
  const initialB = witness.trajectory?.initial?.candidateB ?? mergeInitial(space, candidateB, baseTrajectory);
  const executionSpaceFor = initialValues => (baseTrajectory
    ? {...space, trajectories: arrayOf(space.trajectories).map(trajectory => (trajectory.id === trajectoryId ? {...trajectory, initial: {values: initialValues}} : trajectory))}
    : space);
  const runFor = (candidate, initialValues) => {
    if (!trajectoryId || !baseTrajectory) return null;
    try {
      return runTrajectory(executionSpaceFor(initialValues), candidate, trajectoryId);
    } catch (error) {
      return {error: {code: error?.code ?? 'TRAJECTORY_EXECUTION_FAILED', message: String(error?.message ?? error)}, steps: []};
    }
  };
  const runA = runFor(candidateA, initialA);
  const runB = runFor(candidateB, initialB);
  const checkpoints = arrayOf(witness.differingKeys).slice(0, 8).map((key, index) => {
    const left = resolveWitnessValue(witness.trajectory, 'candidateA', key);
    const right = resolveWitnessValue(witness.trajectory, 'candidateB', key);
    return {
      id: `checkpoint.B.${index + 1}`,
      label: left.label,
      expected: "Both candidates produce the same business result on the shared trajectory",
      actual: {candidateA: left.value, candidateB: right.value, differingKey: key},
      passed: JSON.stringify(left.value) === JSON.stringify(right.value) ? null : false,
      requirementId: null,
    };
  });
  const differingHole = arrayOf(space.holes).find(hole => JSON.stringify(candidateA.assignment?.[hole.id]) !== JSON.stringify(candidateB.assignment?.[hole.id])) ?? null;
  const stepViews = run => arrayOf(run?.steps).map(step => ({
    id: step.id, label: step.label ?? step.id, actionId: step.actionId ?? null,
    status: step.status ?? 'unknown', reasonCodes: [...(step.reasonCodes ?? [])],
    state: clone(step.after ?? {}), notices: clone(step.notices ?? []), queries: {},
  }));
  return {
    ...base,
    available: true,
    initial: {candidateA: initialA, candidateB: initialB},
    candidates: [{
      id: candidateA.id,
      label: "Candidate A (current assumption branch)",
      assignment: clone(candidateA.assignment ?? {}),
      steps: stepViews(runA),
      summary: {statuses: Object.fromEntries(arrayOf(runA?.steps).map(step => [step.id, step.status])), error: runA?.error ?? null},
    }, {
      id: candidateB.id,
      label: "Candidate B (alternative branch)",
      assignment: clone(candidateB.assignment ?? {}),
      steps: stepViews(runB),
      summary: {statuses: Object.fromEntries(arrayOf(runB?.steps).map(step => [step.id, step.status])), error: runB?.error ?? null},
    }],
    checkpoints,
    supportsDecisionId: differingHole ? `decision.${differingHole.id}` : null,
    sandboxNote: `Stability witness (${witness.observerId ?? 'behavior'}) shows ${checkpoints.length} business differences; both candidates use the same initial state and operation sequence.`,
  };
}

function scenarioChangeScope({space}) {
  return {
    id: 'sandbox.C.change-scope',
    sandbox: 'C',
    title: "Check change scope",
    subtitle: "Existing unfinished orders and new orders follow their applicable scope; v1 does not model this",
    available: false,
    blockedReason: "The current specification does not model separate policies for existing and new orders; a structural revision task is required",
    initial: {},
    roleChoices: [],
    candidates: [],
    checkpoints: [
      {
        id: 'checkpoint.C.old-order',
        label: "Existing orders retain the original policy",
        expected: "Orders that existed before the change continue to use the original shipment policy and saved markers",
        actual: null,
        passed: null,
        requirementId: null,
      },
      {
        id: 'checkpoint.C.new-order',
        label: "New orders use the new policy",
        expected: "Orders created after the change use the new policy",
        actual: null,
        passed: null,
        requirementId: null,
      },
      {
        id: 'checkpoint.C.history-preserved',
        label: "Historical facts remain readable",
        expected: "Shipment facts and saved markers remain readable after the change",
        actual: null,
        passed: null,
        requirementId: null,
      },
    ],
    supportsDecisionId: null,
    sandboxNote: "v1 does not support separate policies for new orders only or migration sets. This sandbox shows future verification checkpoints without fabricating execution results.",
  };
}

/**
 * Build HCI sandboxes, prototype bindings, decision views and observation checkpoint summaries.
 * @param {{space:object, candidates:object|array, workingCandidate:object, readback:object,
 *   decisions?:array, now?:string, requirementIdsFor?:Function, requirementIdsByHole?:object,
 *   workingHash?:string, assumption?:string}} options
 */
export function buildScenarios({space, candidates, workingCandidate, readback, decisions = [], now = null, requirementIdsFor = null, requirementIdsByHole = {}, workingHash = null, assumption = null} = {}) {
  void now;
  const valid = candidateList(candidates);
  const working = workingCandidate ?? valid[0] ?? null;
  if (!working) {
    return {schema: SCENARIO_SCHEMA, scenarios: [], prototype: null, decisionsView: [], observations: []};
  }
  const existingTrajectory = arrayOf(space.trajectories)[0] ?? null;
  const scenarioA = readbackScenario({space, candidate: working, readback, existingTrajectory});
  const scenarioB = scenarioCandidateDifference({space, candidates, workingCandidate: working});
  const scenarioC = scenarioChangeScope({space});
  const decisionsView = decisionsViewFor(space, decisions, null, requirementIdsByHole);
  const prototype = prototypeFor({
    space,
    candidate: working,
    workingHash: workingHash ?? (() => { try { return spaceIdentity(space).spaceHash; } catch { return null; } })(),
    requirementIdsFor,
    assumption,
  });
  const observations = [scenarioA, scenarioB, scenarioC].flatMap(scenario => arrayOf(scenario.checkpoints).map(checkpoint => ({
    scenarioId: scenario.id,
    sandbox: scenario.sandbox,
    checkId: checkpoint.id,
    label: checkpoint.label,
    status: checkpoint.passed === true ? 'passed' : (checkpoint.passed === false ? 'failed' : 'unknown'),
    expected: checkpoint.expected,
    actual: checkpoint.actual,
    requirementId: checkpoint.requirementId ?? null,
  })));
  return {
    schema: SCENARIO_SCHEMA,
    scenarios: [scenarioA, scenarioB, scenarioC],
    prototype,
    decisionsView,
    observations,
  };
}
