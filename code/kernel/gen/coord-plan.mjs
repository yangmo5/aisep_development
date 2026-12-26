const activeRuns = new WeakMap();
const executors = ['kernel', 'tool', 'model'];
const name = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u;
const scope = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/u;
const validArtifact = value => value === undefined || (typeof value === 'string' && scope.test(value));

export function planError(code, detail = {}) {
  return Object.assign(new Error(code), { code, ...detail });
}

function names(value, pattern, field, task) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !pattern.test(item)))
    throw planError('PLAN_FIELD', { task, field });
  return [...new Set(value)];
}

const covers = (root, path) => path === root || path.startsWith(`${root}/`);
const overlaps = (left, right) => left.some(a => right.some(b => covers(a, b) || covers(b, a)));
const permits = (allowed, requested) => requested.every(path => allowed.some(root => covers(root, path)));

function registry(capabilities) {
  if (!Array.isArray(capabilities)) throw planError('PLAN_CAPABILITY');
  const entries = new Map();
  for (const capability of capabilities) {
    const { id, executor, run, validateInput, validateOutput, artifact } = capability ?? {};
    if (typeof id !== 'string' || !name.test(id) || entries.has(id) || !executors.includes(executor) ||
        typeof run !== 'function' || !validArtifact(artifact) ||
        [validateInput, validateOutput].some(fn => fn !== undefined && typeof fn !== 'function'))
      throw planError('PLAN_CAPABILITY');
    const stages = names(capability.stages, name, 'stages', id);
    if (!stages.length) throw planError('PLAN_CAPABILITY', { capability: id });
    entries.set(id, { id, executor, stages, run, validateInput, validateOutput, artifact,
      reads: names(capability.reads, scope, 'reads', id), writes: names(capability.writes, scope, 'writes', id) });
  }
  return [...entries.values()].sort((a, b) => executors.indexOf(a.executor) - executors.indexOf(b.executor));
}

function bindTask(input, available) {
  const { id, stage, executor, run, capability, artifact } = input ?? {};
  if (typeof id !== 'string' || !name.test(id) || typeof stage !== 'string' || !name.test(stage) ||
      (executor !== undefined && !executors.includes(executor)) ||
      (run !== undefined && typeof run !== 'function') ||
      (capability !== undefined && (typeof capability !== 'string' || !name.test(capability) || run)) ||
      !validArtifact(artifact))
    throw planError('PLAN_TASK', { task: id });
  const reads = names(input.reads, scope, 'reads', id), writes = names(input.writes, scope, 'writes', id);
  const task = { id, stage, artifact, reads, writes, dependsOn: new Set(names(input.dependsOn, name, 'dependsOn', id)) };
  if (run) return { ...task, executor: executor ?? 'kernel', run };

  const candidates = available.filter(entry => entry.stages.includes(stage) &&
    (capability === undefined || entry.id === capability) && (executor === undefined || entry.executor === executor));
  const bindings = candidates.filter(entry => permits(entry.reads, reads) && permits(entry.writes, writes));
  if (candidates.length && !bindings.length) throw planError('PLAN_CAPABILITY_SCOPE', { task: id });
  return { ...task, executor: executor ?? bindings[0]?.executor ?? 'kernel', bindings };
}

function orderTasks(tasks, retained) {
  const ordered = new Map(), visiting = new Set();
  function visit(id) {
    if (ordered.has(id)) return ordered.get(id);
    if (visiting.has(id)) throw planError('PLAN_CYCLE', { cycle: [...visiting, id] });
    visiting.add(id);
    const ancestors = new Set(tasks.get(id).dependsOn);
    for (const dep of tasks.get(id).dependsOn) for (const earlier of tasks.has(dep) ? visit(dep) : retained.get(dep).ancestors)
      ancestors.add(earlier);
    visiting.delete(id);
    ordered.set(id, ancestors);
    return ancestors;
  }
  for (const id of tasks.keys()) visit(id);
  return ordered;
}

function compile(inputs, previous, capabilities, invalidates = []) {
  if (!Array.isArray(inputs)) throw planError('PLAN_TASKS');
  const tasks = new Map(), available = registry(capabilities);
  for (const input of inputs) {
    const task = bindTask(input, available);
    if (tasks.has(task.id)) throw planError('PLAN_DUPLICATE', { task: task.id });
    tasks.set(task.id, task);
  }

  // Resubmitting a logical ID replaces that task. Its old descendants cannot
  // provide input to the new plan. Independent results still keep their IDs.
  const invalid = new Set([...tasks.keys(), ...names(invalidates, name, 'invalidate')]);
  const retained = new Map(), superseded = [];
  for (const [id, record] of previous) {
    if (invalid.has(id) || [...record.task.dependsOn].some(dep => invalid.has(dep))) {
      invalid.add(id);
      superseded.push(record);
    } else retained.set(id, record);
  }
  for (const task of tasks.values()) {
    for (const dep of task.dependsOn) {
      if (!tasks.has(dep) && !retained.has(dep))
        throw planError(invalid.has(dep) ? 'PLAN_STALE_INPUT' : 'PLAN_UNKNOWN_DEPENDENCY', { task: task.id, dependency: dep });
    }
    for (const record of retained.values()) {
      if (overlaps(record.task.writes, task.reads)) task.dependsOn.add(record.task.id);
    }
  }

  const explicit = orderTasks(tasks, retained);
  const batch = [...tasks.values()];
  const conflict = [];
  for (const [i, left] of batch.entries()) for (const right of batch.slice(i + 1)) {
    if (explicit.get(left.id).has(right.id) || explicit.get(right.id).has(left.id)) continue;
    if (overlaps(left.writes, right.reads)) right.dependsOn.add(left.id);
    if (overlaps(right.writes, left.reads)) left.dependsOn.add(right.id);
    if (overlaps(left.writes, right.writes)) conflict.push([left.id, right.id]);
  }
  const ordered = orderTasks(tasks, retained);
  for (const [left, right] of conflict) {
    if (!ordered.get(left).has(right) && !ordered.get(right).has(left))
      throw planError('PLAN_WRITE_CONFLICT', { tasks: [left, right] });
  }
  for (const task of tasks.values()) for (const record of retained.values()) {
    if ((overlaps(record.task.writes, task.writes) || overlaps(record.task.reads, task.writes)) &&
        !ordered.get(task.id).has(record.task.id))
      throw planError('PLAN_WRITE_CONFLICT', { tasks: [record.task.id, task.id] });
  }
  return { tasks: [...ordered.keys()].map(id => tasks.get(id)), records: retained, superseded };
}

function checkRecorder(orchestration) {
  if (orchestration == null) return;
  if (typeof orchestration !== 'object' ||
      ((orchestration.start !== undefined || orchestration.end !== undefined) &&
        (typeof orchestration.start !== 'function' || typeof orchestration.end !== 'function')))
    throw planError('PLAN_RECORDER');
}

function openTask(record, orchestration, actualIds) {
  const { task, dependencies, drains } = record;
  const blocked = dependencies.filter(dep => dep.result.status !== 'fulfilled');
  const results = Object.freeze(Object.fromEntries(dependencies.map(({ task, result }) => [task.id, result])));
  let refusal, binding = task;
  if (record.superseded) refusal = supersededResult(task);
  else if (blocked.length) refusal = { status: 'blocked', reason: planError('PLAN_DEPENDENCY_FAILED',
    { dependencies: blocked.map(dep => dep.task.id) }) };
  else if (task.bindings) {
    try {
      binding = task.bindings.find(entry => !entry.validateInput || entry.validateInput(results) === true);
      if (!binding) throw planError(task.bindings.length ? 'PLAN_INPUT' : 'PLAN_CAPABILITY_UNAVAILABLE', { task: task.id });
    } catch (reason) { refusal = { status: 'rejected', reason }; }
  }
  const dependsOn = [...new Set([...dependencies, ...drains.filter(dep => dep.executed)].map(dep => dep.actualId).filter(Boolean))];
  const actualId = orchestration?.start ? orchestration.start({ id: task.id, stage: task.stage,
    executor: binding?.executor ?? task.executor, dependsOn,
    ...(!refusal && task.artifact && { artifact: task.artifact }),
    ...(refusal && { status: 'pending' }),
  }) : task.id;
  if (orchestration?.start) {
    if (typeof actualId !== 'string' || !actualId.trim() || actualIds.has(actualId))
      throw planError('PLAN_ACTUAL_ID', { task: task.id });
    actualIds.add(actualId);
  }
  record.actualId = actualId;
  return { results, refusal, binding };
}

function supersededResult(task) {
  return { status: 'blocked', reason: planError('PLAN_SUPERSEDED', { task: task.id }) };
}

function stageRole(stage) {
  switch (stage) {
    case 'verify': return { agent: 'expectation-verifier', kind: 'verify' };
    case 'preserve': return { agent: 'preservation-guard', kind: 'preserve' };
    case 'render': return { agent: 'ui-builder', kind: 'ui' };
    case 'inspectView': return { agent: 'visual-critic', kind: 'ui' };
    case 'contract': return { agent: 'contract-author', kind: 'draft' };
    default: return { agent: 'coordinator', kind: 'route' };
  }
}

function finishTask(record, result, orchestration, binding, { ledger, lane, usage } = {}) {
  const { task, actualId } = record;
  record.result = Object.freeze(record.superseded ? supersededResult(task) : result);
  const meter = usage ? { ...(usage.tokens !== null && Number.isSafeInteger(usage.tokens) && { tokens: usage.tokens }), ...(Number.isFinite(usage.durationMs) && { durationMs: usage.durationMs }) } : {};
  const recordTerminal = (status, summary, refs = []) => {
    if (record.ledgerEntry) {
      record.ledgerEntry.finish({ status, refs, summary, ...meter });
    } else if (ledger) {
      const { agent, kind } = stageRole(task.stage);
      ledger.record({
        lane: lane ?? ledger.latestLane() ?? 'lane-4-structural',
        agent,
        kind,
        status,
        refs: [task.id, ...(task.artifact ? [task.artifact] : []), ...refs],
        summary,
        ...meter,
      });
    }
  };
  if (record.superseded) {
    orchestration?.end?.(actualId, { status: 'superseded', code: 'PLAN_SUPERSEDED' });
    recordTerminal('superseded', `${task.stage} superseded`);
  } else if (result.status === 'fulfilled') {
    const artifact = binding?.artifact ?? task.artifact;
    orchestration?.end?.(actualId, { status: 'completed', ...(artifact && { artifact }) });
    recordTerminal('completed', `${task.stage} completed`, artifact ? [artifact] : []);
  } else {
    const code = result.reason?.code;
    const safeCode = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(code) ? code : 'PLAN_TASK_FAILED';
    const status = result.status === 'blocked' ? 'blocked' : 'failed';
    orchestration?.end?.(actualId, { status, code: safeCode });
    recordTerminal(status, `${task.stage} ${safeCode}`);
  }
}

function outputFor(task, binding, results, value) {
  if (binding.validateOutput && binding.validateOutput(value, results) !== true)
    throw planError('PLAN_OUTPUT', { task: task.id });
  return { status: 'fulfilled', value };
}

function complete(records) {
  return Object.fromEntries(records.map(record => [record.task.id, record.result]));
}

function makeRecords(tasks, retained, superseded) {
  const graph = new Map(retained);
  const added = tasks.map(task => {
    const dependencies = [...task.dependsOn].map(id => graph.get(id));
    const ancestors = new Set(dependencies.flatMap(dep => [dep.task.id, ...dep.ancestors]));
    const upstreamDrains = new Set(dependencies.flatMap(dep => [...dep.upstreamDrains]));
    // Drain all unsettled obsolete tasks before a replacement touches their scope.
    // Their result and failure can never become inputs to the replacement.
    const drains = superseded.filter(record => !record.result && !upstreamDrains.has(record) && (record.task.id === task.id ||
      overlaps(record.task.writes, [...task.reads, ...task.writes]) || overlaps(record.task.reads, task.writes)));
    const record = { task, dependencies, ancestors, drains, upstreamDrains: new Set([...upstreamDrains, ...drains]) };
    graph.set(task.id, record);
    return record;
  });
  return { graph, added };
}

// The recorder object identifies one logical run across calls. Each invocation
// receives just its declared or inferred inputs and returns its submitted tasks.
export async function runPlan({ tasks: proposed, orchestration, capabilities = [], invalidate = [], ledger, lane, getUsage }) {
  checkRecorder(orchestration);
  const state = activeRuns.get(orchestration) ?? { records: new Map(), actualIds: new Set(), draining: new Set() };
  if (orchestration) activeRuns.set(orchestration, state);
  const { tasks, records, superseded } = compile(proposed, state.records, capabilities, invalidate);
  const { graph, added } = makeRecords(tasks, records, [...state.draining, ...superseded]);
  state.records = graph;
  for (const record of added) {
    const { task, dependencies, drains } = record;
    record.controller = new AbortController();
    const ready = Promise.all([Promise.all(dependencies.map(dep => dep.promise)),
      Promise.allSettled(drains.map(dep => dep.promise))]);
    record.promise = ready.then(async () => {
      let opened;
      try { opened = openTask(record, orchestration, state.actualIds); }
      catch (reason) {
        record.result = Object.freeze({ status: 'rejected', reason });
        throw reason;
      }
      const { results, refusal, binding } = opened;
      let result = record.superseded ? supersededResult(task) : refusal;
      if (ledger && !result) {
        const { agent, kind } = stageRole(task.stage);
        record.ledgerEntry = ledger.begin({
          lane: lane ?? ledger.latestLane() ?? 'lane-4-structural',
          agent,
          kind,
          refs: [task.id, ...(task.artifact ? [task.artifact] : [])],
          summary: `${task.stage} started`,
        });
      }
      if (!result) {
        record.executing = true;
        record.executed = true;
        try {
          const value = await binding.run(results, { id: record.actualId, signal: record.controller.signal });
          result = record.superseded ? supersededResult(task) : outputFor(task, binding, results, value);
        } catch (reason) { result = { status: 'rejected', reason }; }
        finally { record.executing = false; }
      }
      const usage = typeof getUsage === 'function' ? getUsage(task.id) : undefined;
      finishTask(record, result, orchestration, binding, { ledger, lane, usage });
    });
  }
  const completion = Promise.allSettled(added.map(record => record.promise));
  for (const record of superseded) {
    record.superseded = true;
    if (record.result) record.result = Object.freeze(supersededResult(record.task));
    else {
      state.draining.add(record);
      const remove = () => state.draining.delete(record);
      record.promise.then(remove, remove);
    }
  }
  for (const record of superseded) {
    if (record.result) orchestration?.end?.(record.actualId, { status: 'superseded', code: 'PLAN_SUPERSEDED' });
    else record.controller.abort(supersededResult(record.task).reason);
  }
  const settled = await completion;
  const recorderFailure = settled.find(result => result.status === 'rejected');
  if (recorderFailure) throw recorderFailure.reason;
  return complete(added);
}

export function runSyncPlan({ tasks: proposed, orchestration, capabilities = [] }) {
  checkRecorder(orchestration);
  const { tasks, records } = compile(proposed, new Map(), capabilities);
  const { added } = makeRecords(tasks, records, []);
  const actualIds = new Set();
  for (const record of added) {
    const { task } = record;
    const { results, refusal, binding } = openTask(record, orchestration, actualIds);
    let result = refusal;
    if (!result) {
      try {
        const value = binding.run(results, { id: record.actualId });
        if (typeof value?.then === 'function') {
          Promise.resolve(value).catch(() => {});
          throw planError('PLAN_ASYNC_CAPABILITY', { task: task.id });
        }
        result = outputFor(task, binding, results, value);
      } catch (reason) { result = { status: 'rejected', reason }; }
    }
    finishTask(record, result, orchestration, binding);
  }
  return complete(added);
}
