// space/projectors.mjs — 观察投影（CONTRACT §7）。
//
// 设计约束（全部来自冻结契约）：
// * 投影只复用既有引擎：`executeRequirementAction`（状态转换）与 `executeQuery`
//   （只读观察）。本模块不实现第二套求值语义。
// * 投影值是“规范化 JSON”，比较使用 `identity.mjs` 的 canonicalHash（键排序、
//   数组保序、UTF-8 SHA-256），因此投影值必须是纯 JSON；本模块绝不把缺省值
//   （`undefined`）写进投影值。
// * 缺失字段/被拒绝步骤的字段观察返回 `{missing:true,status,reason}`，绝不抛异常；
//   只有引擎抛异常（模型非法、输入结构非法等）才把整份候选投影标记为 error，
//   由 stability 计入 `unknown`。
// * `specification`/`specIdentity` 复用候选（§5.4）。候选由 space-core 物化；若候选
//   没有附带 specification，则按 §5.4 的固定形状重建并编译一次，按候选对象缓存。
import {canonicalHash} from '../identity.mjs';
import {executeRequirementAction} from '../simulator.mjs';
import {executeQuery} from '../query-executor.mjs';
import {compileRequirementSpecification} from '../specification.mjs';

export const PROJECTOR_VERSION = 'aisep-rdl-projector/1';
export const TRAJECTORY_RUN_SCHEMA = 'aisep-rdl-trajectory-run/1';
export const OBSERVER_PROJECTION_SCHEMA = 'aisep-rdl-observer-projection/1';

export const SPECIFICATION_SCHEMA = 'aisep-rdl-specification/1';
export const PROVENANCE_SCHEMA = 'aisep-rdl-provenance/1';
export const OBSERVER_KINDS = Object.freeze(['interface-shape', 'trajectory', 'system-validation']);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const arrayOf = value => (Array.isArray(value) ? value : []);
const compareUnits = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const clone = value => structuredClone(value);
export const missingValue = (status, reason = 'MISSING_FIELD') => ({
  missing: true,
  status: status ?? null,
  reason,
});

const fail = (code, message, extra = {}) => {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
};

// ---------------------------------------------------------------------------
// 候选 → specification / specIdentity（§5.4 固定形状），按候选对象缓存。
// ---------------------------------------------------------------------------
const candidateSpecCache = new WeakMap();

function fixedSpecification(candidate) {
  return {
    schema: SPECIFICATION_SCHEMA,
    model: candidate.model,
    queryModule: candidate.queryModule ?? null,
    semanticPlans: [],
    scenarios: [],
    presentationBindings: [],
    qualityMeasurements: [],
    provenance: {schema: PROVENANCE_SCHEMA, obligations: null, interpretations: [], sourceRelations: []},
  };
}

/**
 * Return `{specification, specIdentity, compiled}` for a materialized candidate.
 * Candidates may carry their own specification/specIdentity (§5.4); otherwise the
 * fixed §5.4 shape is rebuilt and compiled exactly once per candidate object.
 */
export function candidateSpecification(candidate) {
  if (!candidate || typeof candidate !== 'object' || !candidate.model) {
    throw fail('SPACE_CANDIDATE_INVALID', 'A candidate projection requires a materialized candidate with a model');
  }
  const cached = candidateSpecCache.get(candidate);
  if (cached) return cached;
  const specification = candidate.specification ?? candidate.spec ?? fixedSpecification(candidate);
  let specIdentity = candidate.specIdentity ?? null;
  let compiled = null;
  if (!specIdentity) {
    compiled = compileRequirementSpecification(specification);
    specIdentity = compiled.identity;
  }
  const entry = {specification, specIdentity, compiled};
  candidateSpecCache.set(candidate, entry);
  return entry;
}

export function candidateSpecIdentity(candidate) {
  return candidateSpecification(candidate).specIdentity;
}

// ---------------------------------------------------------------------------
// 模型字段索引 / 初态装配。
// ---------------------------------------------------------------------------
export function modelFieldIndex(model) {
  const index = new Map();
  for (const entity of model?.entities ?? []) {
    for (const field of entity.fields ?? []) index.set(field.id, {...field, entityId: entity.id});
  }
  return index;
}

/**
 * Interface shape may reference entity fields, action input fields and query input
 * fields (§7.1 `fields:[fieldIds]`). Input fields have no owning entity, so their
 * `entityId` is null; entity fields keep their owning entity.
 */
export function interfaceFieldIndex(candidate) {
  const index = modelFieldIndex(candidate?.model);
  for (const action of candidate?.model?.actions ?? []) {
    for (const field of action.inputFields ?? []) {
      if (!index.has(field.id)) index.set(field.id, {...field, entityId: null});
    }
  }
  for (const query of candidate?.queryModule?.queries ?? []) {
    for (const field of query.inputFields ?? []) {
      if (!index.has(field.id)) index.set(field.id, {...field, entityId: null});
    }
  }
  return index;
}

/**
 * 初态 = space.base.defaults ∪ 选中 fragment overlay 的 defaults，再用轨迹
 * initial.values 覆盖；只保留候选模型里真实存在的字段（§12.5 的明确约定，
 * 否则 commitment-aware 才出现的 stock.outstanding 会让其它候选整条轨迹 blocked）。
 */
export function buildInitialState(space, candidate, trajectory = null) {
  const fields = modelFieldIndex(candidate?.model);
  const defaults = {...(space?.base?.defaults ?? {})};
  const mergeFragmentDefaults = fragmentId => {
    const fragment = (space?.fragments ?? []).find(entry => entry.id === fragmentId);
    if (fragment?.defaults) Object.assign(defaults, fragment.defaults);
  };
  for (const hole of space?.holes ?? []) {
    if (hole.kind === 'fragment') {
      const selected = candidate?.assignment?.[hole.id];
      if (selected === undefined) continue;
      const alternative = (hole.alternatives ?? []).find(entry => entry.id === selected);
      if (alternative) mergeFragmentDefaults(alternative.fragmentId);
      continue;
    }
    // Value holes may map a domain value to an overlay fragment (space-core extension
    // used by the seed template); its defaults still participate in the initial state.
    const selected = candidate?.assignment?.[hole.id];
    if (selected === undefined) continue;
    const entry = (hole.domain ?? []).find(item => item.value === selected);
    if (entry?.fragmentId) mergeFragmentDefaults(entry.fragmentId);
  }
  for (const [fieldId, value] of Object.entries(trajectory?.initial?.values ?? {})) defaults[fieldId] = value;
  const state = {};
  for (const fieldId of fields.keys()) {
    if (Object.hasOwn(defaults, fieldId)) state[fieldId] = clone(defaults[fieldId]);
  }
  return state;
}

function trajectoryById(space, trajectoryId) {
  return (space?.trajectories ?? []).find(trajectory => trajectory.id === trajectoryId) ?? null;
}

// ---------------------------------------------------------------------------
// 轨迹执行。
// ---------------------------------------------------------------------------
export function resolveActorRoles(step, model) {
  const auto = step?.actorRolesByAction === 'auto'
    || step?.actorRolesFrom === 'action'
    || step?.actorRoles === 'auto';
  if (!auto && Array.isArray(step?.actorRoles)) return [...step.actorRoles];
  const action = (model?.actions ?? []).find(entry => entry.id === step?.actionId);
  if (!action) return [];
  const allowed = [...(action.allowedRoles ?? [])].sort(compareUnits);
  return allowed.length ? [allowed[0]] : [];
}

function queryActorRoles(candidate, queryId) {
  const declaration = (candidate?.queryModule?.queries ?? []).find(query => query.id === queryId);
  const allowed = [...(declaration?.allowedRoles ?? [])].sort(compareUnits);
  return allowed.length ? [allowed[0]] : [];
}

export function stepInput(step, state) {
  const input = {...(step?.input ?? {})};
  for (const [fieldId, source] of Object.entries(step?.inputFrom ?? {})) {
    if (typeof source === 'string') {
      input[fieldId] = Object.hasOwn(state, source) ? clone(state[source]) : source;
      continue;
    }
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      if (Object.hasOwn(source, 'value')) input[fieldId] = clone(source.value);
      else if (typeof source.field === 'string' && Object.hasOwn(state, source.field)) input[fieldId] = clone(state[source.field]);
      else input[fieldId] = clone(source);
      continue;
    }
    input[fieldId] = clone(source);
  }
  return input;
}

export function trajectoryExpectations(trajectory, steps) {
  const checks = (trajectory.steps ?? []).flatMap((step, index) => {
    if (!step.expect) return [];
    const actualStep = steps[index];
    const assertions = Object.entries(step.expect.state ?? {}).map(([fieldId, expected]) => {
      const present = Boolean(actualStep?.after && Object.hasOwn(actualStep.after, fieldId));
      const actual = present ? actualStep.after[fieldId] : null;
      return {path: `/state/${String(fieldId).replaceAll('~', '~0').replaceAll('/', '~1')}`,
        expected: clone(expected), actual: clone(actual), present,
        passed: present && canonicalHash(expected) === canonicalHash(actual)};
    });
    const matchedState = assertions.length ? assertions.every(assertion => assertion.passed) : null;
    const expectedRow = step.expect.includesRow;
    const matchedRow = expectedRow ? (actualStep?.rows ?? []).some(row => Object.entries(expectedRow).every(([column, value]) =>
      Object.hasOwn(row, column) && canonicalHash(row[column]) === canonicalHash(value))) : null;
    const unchanged = step.expect.worldUnchanged ? Boolean(actualStep?.before && actualStep?.after && canonicalHash(actualStep.before) === canonicalHash(actualStep.after)) : null;
    const existingNotices = actualStep?.notices ?? [];
    const expectedNotices = step.expect.notices;
    const comparisonStep = step.expect.distinctNoticesFrom && steps.find(item => item.id === step.expect.distinctNoticesFrom);
    const matchedNotices = expectedNotices || comparisonStep ? (expectedNotices ?? []).every(notice => existingNotices.includes(notice)) &&
      (!comparisonStep || (existingNotices.length > 0 && canonicalHash(existingNotices) !== canonicalHash(comparisonStep.notices))) : null;
    return [{stepId: step.id, expected: clone(step.expect), actualStatus: actualStep?.status ?? null, matchedState, assertions, matchedRow, unchanged, matchedNotices,
      passed: actualStep?.status === step.expect.status && matchedState !== false && matchedRow !== false && unchanged !== false && matchedNotices !== false}];
  });
  const expectations = {status: checks.length ? checks.every(item => item.passed) ? 'passed' : 'failed' : 'not_asserted', checks};
  return expectations;
}

function engineError(error, fallbackCode) {
  return {
    code: error?.code ?? fallbackCode,
    message: String(error?.message ?? error),
    diagnostics: Array.isArray(error?.diagnostics) ? clone(error.diagnostics) : [],
  };
}

/**
 * 执行一条声明轨迹（§7.1）。初值来自 defaults 装配；每步 action 用
 * `executeRequirementAction`，query 步骤用 `executeQuery`。任何引擎异常都收敛到
 * `run.error`（投影侧计入 unknown），不会让调用方看到未捕获异常。
 *
 * Returned run shape (internal but serializable):
 *   {schema, trajectoryId, candidateId, steps[], queries[], finalState, error, executions, wallMs}
 * steps[] keeps action status/reasonCodes/notices/before/after/diagnostics（§7.1）。
 */
export function runTrajectory(space, candidate, trajectoryId, {includeConstraintFailures = false} = {}) {
  const startedAt = Date.now();
  const trajectory = trajectoryById(space, trajectoryId);
  const base = {
    schema: TRAJECTORY_RUN_SCHEMA,
    trajectoryId: trajectoryId ?? null,
    candidateId: candidate?.id ?? null,
    steps: [],
    queries: [],
    finalState: null,
    error: null,
    executions: {actions: 0, queries: 0},
    wallMs: 0,
  };
  if (!trajectory) {
    return {
      ...base,
      error: {code: 'TRAJECTORY_UNKNOWN', message: `Trajectory ${String(trajectoryId)} is not declared by the space`, diagnostics: []},
      wallMs: Date.now() - startedAt,
    };
  }
  const model = candidate?.model;
  if (!model || typeof model !== 'object') {
    return {
      ...base,
      error: {code: 'SPACE_CANDIDATE_INVALID', message: 'Trajectory execution requires a materialized candidate model', diagnostics: []},
      wallMs: Date.now() - startedAt,
    };
  }
  const required = trajectory.applicableAssignment ?? {};
  const actual = candidate.assignment ?? {};
  const differing = Object.entries(required).filter(([id, value]) => !Object.hasOwn(actual, id) || canonicalHash(value) !== canonicalHash(actual[id]))
    .map(([holeId, expected]) => ({holeId, expected, actual: actual[holeId] ?? null}));
  const applicability = {status: differing.length ? 'not_applicable' : 'applicable', assignment: clone(required), differing};
  if (differing.length) return {...base, applicability, expectations: {status: 'not_applicable', checks: []}, wallMs: Date.now() - startedAt};
  let state;
  try {
    state = buildInitialState(space, candidate, trajectory);
  } catch (error) {
    return {...base, error: engineError(error, 'INITIAL_STATE_BUILD_FAILED'), wallMs: Date.now() - startedAt};
  }
  const steps = [];
  const queries = [];
  let actionExecutions = 0;
  let queryExecutions = 0;
  let failure = null;

  for (const step of trajectory.steps ?? []) {
    const kind = step.kind ?? 'action';
    const record = {
      id: step.id,
      label: step.label ?? step.id,
      kind,
      actionId: step.actionId ?? null,
      queryId: step.queryId ?? null,
      entityId: null,
      actorRoles: [],
      ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}),
      input: {},
      status: null,
      reasonCodes: [],
      notices: [],
      diagnostics: [],
      before: null,
      after: null,
      rows: null,
    };
    try {
      if (kind === 'query') {
        const explicitRoles = !(step.actorRoles === 'auto' || step.actorRolesByAction === 'auto' || step.actorRolesFrom === 'action')
          && Array.isArray(step.actorRoles);
        const actorRoles = explicitRoles ? [...step.actorRoles] : queryActorRoles(candidate, step.queryId);
        const {specification, specIdentity} = candidateSpecification(candidate);
        record.input = stepInput(step, state);
        const result = executeQuery(step.queryId, {
          specification,
          world: clone(state),
          input: record.input,
          actorRoles,
          actorId: step.actorId ?? null,
          specIdentity,
        });
        queryExecutions += 1;
        record.entityId = null;
        record.actorRoles = actorRoles;
        record.status = result.status;
        record.reasonCodes = [...result.reasonCodes];
        record.rows = result.rows;
        record.before = clone(state);
        record.after = clone(state);
        record.diagnostics = clone(result.diagnostics);
        queries.push({queryId: step.queryId, stepId: step.id, status: result.status, rows: result.rows, reasonCodes: [...result.reasonCodes]});
      } else {
        const action = (model.actions ?? []).find(entry => entry.id === step.actionId);
        const entityId = step.entityId ?? action?.entityId ?? '';
        const actorRoles = resolveActorRoles(step, model);
        const input = stepInput(step, state);
        const observation = executeRequirementAction(model, {
          entityId,
          state,
          actionId: step.actionId,
          actorRoles,
          ...(Object.hasOwn(step, 'actorId') ? {actor: {id: step.actorId}} : {}),
          input,
        }, {includeConstraintFailures});
        actionExecutions += 1;
        state = observation.state;
        record.entityId = entityId;
        record.actorRoles = actorRoles;
        record.input = input;
        record.status = observation.status;
        record.reasonCodes = [...observation.reasonCodes];
        if (observation.violatedConstraintIds) record.violatedConstraintIds = [...observation.violatedConstraintIds];
        record.notices = [...(observation.notices ?? [])];
        record.diagnostics = clone(observation.diagnostics);
        record.before = clone(observation.before);
        record.after = clone(state);
      }
    } catch (error) {
      const projected = engineError(error, 'TRAJECTORY_STEP_EXCEPTION');
      record.error = projected;
      failure = failure ?? projected;
      steps.push(record);
      break;
    }
    steps.push(record);
  }

  const expectations = trajectoryExpectations(trajectory, steps);
  return {
    ...base,
    applicability,
    expectations,
    steps,
    queries,
    finalState: state,
    error: failure,
    executions: {actions: actionExecutions, queries: queryExecutions},
    wallMs: Date.now() - startedAt,
  };
}

// ---------------------------------------------------------------------------
// 投影计算。
// ---------------------------------------------------------------------------
export function observerKind(observer) {
  if (observer?.kind) return observer.kind;
  const kind = observer?.projection?.kind;
  if (kind === 'interface') return 'interface-shape';
  return kind ?? null;
}

function projectionFieldIds(projectionExpression) {
  if (!projectionExpression || typeof projectionExpression !== 'object') return [];
  if (projectionExpression.op === 'record' && projectionExpression.fields && typeof projectionExpression.fields === 'object') {
    return Object.keys(projectionExpression.fields).sort(compareUnits);
  }
  return [];
}

function fieldEntry(field, includeTypes) {
  const entry = {id: field.id, entityId: field.entityId ?? null, nullable: field.nullable === true};
  if (includeTypes) entry.valueType = clone(field.valueType);
  return entry;
}

export function projectInterfaceValue(candidate, projection = {}) {
  const includeTypes = projection.includeFieldTypes !== false;
  const includeRoles = projection.includeRoles !== false;
  const model = candidate?.model ?? {};
  const queryModule = candidate?.queryModule ?? {queries: []};
  const fieldIndex = interfaceFieldIndex(candidate);

  const actions = (projection.actions ?? []).map(actionId => {
    const action = (model.actions ?? []).find(entry => entry.id === actionId);
    if (!action) return {id: actionId, missing: true};
    return {
      id: action.id,
      inputFields: (action.inputFields ?? []).map(field => (includeTypes
        ? {id: field.id, valueType: clone(field.valueType)}
        : {id: field.id})),
      allowedRoles: [...(action.allowedRoles ?? [])].sort(compareUnits),
      hasGuard: Boolean(action.guard),
    };
  });
  const queries = (projection.queries ?? []).map(queryId => {
    const query = (queryModule.queries ?? []).find(entry => entry.id === queryId);
    if (!query) return {id: queryId, missing: true};
    return {
      id: query.id,
      inputFields: (query.inputFields ?? []).map(field => (includeTypes
        ? {id: field.id, valueType: clone(field.valueType)}
        : {id: field.id})),
      allowedRoles: [...(query.allowedRoles ?? [])].sort(compareUnits),
      resultType: clone(query.resultType),
      projectionFieldIds: projectionFieldIds(query.projection),
    };
  });
  const fields = (projection.fields ?? []).map(fieldId => {
    const field = fieldIndex.get(fieldId);
    return field ? fieldEntry(field, includeTypes) : {id: fieldId, missing: true};
  });

  const value = {kind: 'interface', actions, queries, fields};
  if (includeRoles) {
    const bindings = new Map(arrayOf(candidate?.roleBindings)
      .filter(binding => isPlainObject(binding) && typeof binding.id === 'string')
      .map(binding => [binding.id, binding]));
    value.roles = (model.roles ?? []).map(role => {
      const entry = {id: role.id};
      const binding = bindings.get(role.id);
      if (binding) {
        if (arrayOf(binding.odooGroups).length) entry.odooGroups = [...binding.odooGroups];
        if (typeof binding.userType === 'string') entry.userType = binding.userType;
        if (arrayOf(binding.recordRules).length) entry.recordRules = binding.recordRules.map(rule => ({entityId: rule.entityId, operations: [...arrayOf(rule.operations)], scopeKind: rule.scope?.kind ?? null}));
      }
      return entry;
    }).sort((left, right) => compareUnits(left.id, right.id));
    // O-R4：推导的访问矩阵也进入接口投影，便于实验按 (entityId, roleId) 稳定取证。
    if (arrayOf(candidate?.accessMatrix).length) value.access = clone(candidate.accessMatrix);
  }
  return value;
}

function observedState(step) {
  if (!step) return null;
  return step.after ?? null;
}

/**
 * 计算一份轨迹投影值（§7.1）。不使用投影之外的字段：`final.fields` 只包含被观察
 * 的字段，避免把无关结构差异误判为观察不稳定。
 */
export function projectTrajectoryValue(space, candidate, projection, run, counters = null) {
  if (run?.error) throw fail('TRAJECTORY_RUN_FAILED', run.error.message, {diagnostics: run.error.diagnostics, engineCode: run.error.code});
  const value = {
    kind: 'trajectory',
    trajectoryId: projection.trajectoryId ?? run.trajectoryId,
    steps: {},
    queries: {},
    final: {fields: {}},
  };
  const observedFieldIds = new Set();
  for (const observe of projection.observes ?? []) {
    const step = run.steps.find(entry => entry.id === observe.stepId) ?? null;
    if (!value.steps[observe.stepId]) value.steps[observe.stepId] = {};
    const slot = value.steps[observe.stepId];
    const as = observe.as ?? observe.source ?? 'value';
    if (!step) {
      slot[as] = missingValue(null, 'MISSING_STEP');
      continue;
    }
    switch (observe.source) {
      case 'status':
        slot[as] = step.status;
        break;
      case 'reasonCodes':
        slot[as] = [...(step.reasonCodes ?? [])];
        break;
      case 'notices':
        slot[as] = [...(step.notices ?? [])];
        break;
      case 'field': {
        const fieldId = observe.fieldId;
        observedFieldIds.add(fieldId);
        const state = observedState(step);
        const present = Boolean(state) && Object.hasOwn(state, fieldId) && step.status !== 'blocked';
        slot[as] = present
          ? clone(state[fieldId])
          : missingValue(step.status, step.status === 'blocked' ? 'STEP_NOT_COMPLETED' : 'MISSING_FIELD');
        break;
      }
      default:
        slot[as] = missingValue(step.status, 'UNSUPPORTED_OBSERVATION_SOURCE');
        break;
    }
  }

  const executed = new Map();
  for (const query of run.queries) executed.set(query.queryId, query);
  const tailQueryIds = [...new Set(projection.queryIds ?? [])];
  for (const queryId of tailQueryIds) {
    if (executed.has(queryId)) {
      const query = executed.get(queryId);
      value.queries[queryId] = {status: query.status, rows: query.rows};
      continue;
    }
    if (!run.finalState) {
      value.queries[queryId] = {status: 'blocked', rows: null, reasonCodes: ['WORLD_UNAVAILABLE']};
      continue;
    }
    const {specification, specIdentity} = candidateSpecification(candidate);
    const actorRoles = queryActorRoles(candidate, queryId);
    const result = executeQuery(queryId, {
      specification,
      world: clone(run.finalState),
      input: {},
      actorRoles,
      actorId: null,
      specIdentity,
    });
    if (counters) counters.queryExecutions += 1;
    value.queries[queryId] = {status: result.status, rows: result.rows};
  }
  for (const query of run.queries) {
    if (!Object.hasOwn(value.queries, query.queryId)) value.queries[query.queryId] = {status: query.status, rows: query.rows};
  }

  for (const fieldId of [...observedFieldIds].sort(compareUnits)) {
    value.final.fields[fieldId] = Object.hasOwn(run.finalState ?? {}, fieldId)
      ? clone(run.finalState[fieldId])
      : missingValue(null, 'MISSING_FINAL_FIELD');
  }
  return value;
}

/**
 * Project one observer for one candidate.
 * Returns `{observerId, kind, value, hash, details, error?, skipped?}`.
 */
export function projectObserver(space, candidate, observer, {run = null, counters = null} = {}) {
  const observerId = observer?.id ?? null;
  const kind = observerKind(observer);
  const projection = observer?.projection ?? {};
  if (!observer || !observer.projection) {
    return {
      observerId,
      kind,
      value: null,
      hash: null,
      error: {code: 'OBSERVER_INVALID', message: `Observer ${String(observerId)} has no projection`, diagnostics: []},
      details: {},
    };
  }
  if (kind === 'system-validation') {
    return {
      observerId,
      kind,
      value: null,
      hash: null,
      details: {
        trajectoryId: projection.trajectoryId ?? null,
        checks: [...(projection.checks ?? [])],
        reason: 'SYSTEM_VALIDATION_NOT_PROJECTED',
      },
      skipped: true,
    };
  }
  try {
    if (kind === 'interface-shape') {
      const value = projectInterfaceValue(candidate, projection);
      return {
        observerId,
        kind,
        value,
        hash: canonicalHash(value),
        details: {
          actions: (projection.actions ?? []).length,
          queries: (projection.queries ?? []).length,
          fields: (projection.fields ?? []).length,
          executions: {actions: 0, queries: 0},
        },
      };
    }
    if (kind === 'trajectory') {
      const trajectoryId = projection.trajectoryId;
      const executed = run ?? runTrajectory(space, candidate, trajectoryId);
      if (executed.error) {
        return {
          observerId,
          kind,
          value: null,
          hash: null,
          error: executed.error,
          details: {trajectoryId, executions: executed.executions ?? {actions: 0, queries: 0}},
        };
      }
      const localCounters = counters ?? {queryExecutions: 0};
      const value = projectTrajectoryValue(space, candidate, projection, executed, localCounters);
      return {
        observerId,
        kind,
        value,
        hash: canonicalHash(value),
        details: {
          trajectoryId,
          observes: (projection.observes ?? []).length,
          queryIds: [...(projection.queryIds ?? [])],
          executions: {...executed.executions, queries: executed.executions.queries + (counters ? 0 : localCounters.queryExecutions)},
        },
      };
    }
    return {
      observerId,
      kind,
      value: null,
      hash: null,
      error: {code: 'OBSERVER_KIND_UNSUPPORTED', message: `Unsupported observer kind ${String(kind)}`, diagnostics: []},
      details: {},
    };
  } catch (error) {
    return {
      observerId,
      kind,
      value: null,
      hash: null,
      error: engineError(error, 'OBSERVER_PROJECTION_FAILED'),
      details: {trajectoryId: projection.trajectoryId ?? null},
    };
  }
}

/**
 * Project a set of observers for one candidate. Trajectory runs are shared across
 * observers of the same trajectory (a stage usually observes one trajectory from
 * several angles); each run executes exactly once per candidate.
 *
 * Returns `{<observerId>: projection}` per §7.1.
 */
export function projectCandidate(space, candidate, {observers = null, observerIds = null} = {}) {
  const selected = observers
    ?? (observerIds ? (space?.observers ?? []).filter(observer => observerIds.includes(observer.id)) : (space?.observers ?? []));
  const runs = new Map();
  const counted = new Set();
  const out = {};
  for (const observer of selected) {
    const kind = observerKind(observer);
    if (kind === 'trajectory') {
      const trajectoryId = observer.projection?.trajectoryId;
      if (!runs.has(trajectoryId)) runs.set(trajectoryId, runTrajectory(space, candidate, trajectoryId));
      const run = runs.get(trajectoryId);
      const counters = {queryExecutions: 0};
      const projected = projectObserver(space, candidate, observer, {run, counters});
      if (!projected.details) projected.details = {};
      if (projected.details.executions) projected.details.executions.queries += counters.queryExecutions;
      if (counted.has(trajectoryId)) {
        projected.details.sharedTrajectoryRun = true;
        if (projected.details.executions) projected.details.executions = {actions: 0, queries: counters.queryExecutions};
      } else {
        counted.add(trajectoryId);
      }
      out[observer.id] = projected;
    } else {
      out[observer.id] = projectObserver(space, candidate, observer);
    }
  }
  return out;
}

/** Canonical equality of two projection values (keys sorted, arrays ordered). */
export function projectionEqual(left, right) {
  if (left === right) return true;
  try {
    return canonicalHash(left) === canonicalHash(right);
  } catch {
    return false;
  }
}

/** Flatten leaf paths of a JSON value; used for differingKeys in witnesses. */
export function flattenValue(value, prefix = '', out = {}) {
  if (value === null || typeof value !== 'object') {
    out[prefix || '/'] = value;
    return out;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) out[prefix || '/'] = [];
    else value.forEach((item, index) => flattenValue(item, `${prefix}/${index}`, out));
    return out;
  }
  const keys = Object.keys(value);
  if (!keys.length) out[prefix || '/'] = {};
  for (const key of keys) flattenValue(value[key], `${prefix}/${key}`, out);
  return out;
}

/** Leaf-level paths whose canonical leaf value differs between two JSON values. */
export function differingKeysFor(left, right) {
  const a = flattenValue(left);
  const b = flattenValue(right);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort(compareUnits);
  return keys.filter(key => !Object.hasOwn(a, key) || !Object.hasOwn(b, key) || canonicalHash(a[key]) !== canonicalHash(b[key]));
}
