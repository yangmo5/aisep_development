import { boundaryConflict } from './execution-boundary.mjs';

const covers = (root, path) => path === root || path.startsWith(`${root}/`);
const overlaps = (left = [], right = []) => left.some(a => right.some(b => covers(a, b) || covers(b, a)));
const permits = (allowed = [], requested = []) => requested.every(path => allowed.some(root => covers(root, path)));

function error(code, detail = {}) { return Object.assign(new Error(code), { code, ...detail }); }
function safeCode(reason) {
  return typeof reason?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/u.test(reason.code)
    ? reason.code : 'PLAN_TASK_FAILED';
}

// The caller supplies the same task/capability contracts as the synchronous
// delivery path. Boundaries come only from explicitly injected local checks;
// they are declarations, not an operating-system sandbox.
export async function runLocalDeliveryPlan({ tasks, capabilities, orchestration, maxConcurrency }) {
  const registry = new Map(capabilities.map(capability => [capability.id, capability]));
  const records = new Map();
  const queuedAt = new Date().toISOString();
  for (const task of tasks) {
    if (!task?.id || records.has(task.id)) throw error('PLAN_DUPLICATE', { task: task?.id });
    const binding = task.run ? task : registry.get(task.capability);
    if (!binding || typeof binding.run !== 'function' ||
        (binding.stages && !binding.stages.includes(task.stage))) throw error('PLAN_CAPABILITY_UNAVAILABLE', { task: task.id });
    if (!task.run && (!permits(binding.reads, task.reads) || !permits(binding.writes, task.writes)))
      throw error('PLAN_CAPABILITY_SCOPE', { task: task.id });
    records.set(task.id, { task, binding, dependencies: new Set(task.dependsOn ?? []),
      status: 'waiting', queuedAt, waitReasons: [] });
  }
  for (const record of records.values()) {
    for (const predecessor of records.values()) {
      if (predecessor !== record && overlaps(predecessor.task.writes, record.task.reads))
        record.dependencies.add(predecessor.task.id);
    }
    for (const id of record.dependencies) if (!records.has(id))
      throw error('PLAN_UNKNOWN_DEPENDENCY', { task: record.task.id, dependency: id });
  }
  const visiting = new Set(), visited = new Set();
  function visit(id) {
    if (visiting.has(id)) throw error('PLAN_CYCLE', { task: id });
    if (visited.has(id)) return;
    visiting.add(id);
    for (const dep of records.get(id).dependencies) visit(dep);
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of records.keys()) visit(id);

  const active = new Map();
  function noteWait(record, reason) {
    if (!record.waitReasons.some(item => JSON.stringify(item) === JSON.stringify(reason))) {
      record.waitReasons.push(reason);
      orchestration?.deliveryEvent?.({ type: 'task/wait', taskId: record.task.id, reason });
    }
  }
  function start(record, pending = false) {
    const task = record.task;
    const dependsOn = [...record.dependencies].map(id => records.get(id).actualId).filter(Boolean);
    record.actualId = orchestration?.start?.({ id: task.id, stage: task.stage,
      executor: record.binding.executor ?? task.executor ?? 'kernel', dependsOn,
      ...(pending && { status: 'pending' }), ...(!pending && task.artifact && { artifact: task.artifact }) }) ?? task.id;
  }
  function block(record, reason) {
    start(record, true);
    record.status = 'blocked';
    record.reason = reason;
    record.startedAt = null;
    record.endedAt = new Date().toISOString();
    orchestration?.end?.(record.actualId, { status: 'blocked', code: reason.code, reason });
  }
  async function execute(record) {
    start(record);
    record.startedAt = new Date().toISOString();
    record.status = 'running';
    const inputs = Object.fromEntries([...record.dependencies].map(id => [id, records.get(id).result]));
    try {
      if (record.binding.validateInput && record.binding.validateInput(inputs) !== true)
        throw error('PLAN_INPUT', { task: record.task.id });
      const value = await record.binding.run(Object.freeze(inputs), { id: record.actualId });
      if (record.binding.validateOutput && record.binding.validateOutput(value, inputs) !== true)
        throw error('PLAN_OUTPUT', { task: record.task.id });
      record.status = 'completed';
      record.result = { status: 'fulfilled', value };
      orchestration?.end?.(record.actualId, { status: 'completed',
        ...(record.binding.artifact || record.task.artifact ? { artifact: record.binding.artifact ?? record.task.artifact } : {}) });
    } catch (reason) {
      const blocked = reason?.deliveryStatus === 'blocked';
      record.status = blocked ? 'blocked' : 'failed';
      record.reason = { code: safeCode(reason) };
      record.result = { status: 'rejected', reason };
      orchestration?.end?.(record.actualId, { status: record.status, code: record.reason.code, reason: record.reason });
    }
    record.endedAt = new Date().toISOString();
  }

  while ([...records.values()].some(record => record.status === 'waiting' || record.status === 'running')) {
    for (const record of records.values()) {
      if (record.status !== 'waiting') continue;
      const failed = [...record.dependencies].filter(id => ['failed', 'blocked'].includes(records.get(id).status));
      if (failed.length) block(record, { code: 'PLAN_DEPENDENCY_FAILED', dependencies: failed });
    }
    for (const record of records.values()) {
      if (record.status !== 'waiting') continue;
      const waiting = [...record.dependencies].filter(id => records.get(id).status !== 'completed');
      if (waiting.length) { noteWait(record, { code: 'TASK_DEPENDENCIES_PENDING', dependencies: waiting }); continue; }
      if (active.size >= maxConcurrency) { noteWait(record, { code: 'TASK_CONCURRENCY_LIMIT', limit: maxConcurrency }); continue; }
      const conflict = [...active.values()].map(other => ({ id: other.task.id,
        code: boundaryConflict(record.task.boundary, other.task.boundary) })).find(item => item.code);
      if (conflict) { noteWait(record, { code: conflict.code, taskId: conflict.id }); continue; }
      const promise = execute(record).finally(() => active.delete(record.task.id));
      active.set(record.task.id, { ...record, promise });
    }
    if (active.size) { await Promise.race([...active.values()].map(item => item.promise)); continue; }
    for (const record of records.values()) if (record.status === 'waiting')
      block(record, { code: 'PLAN_NOT_DISPATCHABLE', dependencies: [...record.dependencies] });
  }
  const results = Object.fromEntries([...records].map(([id, record]) => [id, record.result ?? {
    status: 'blocked', reason: error(record.reason?.code ?? 'PLAN_DEPENDENCY_FAILED', record.reason),
  }]));
  const evidence = [...records.values()].map(record => ({
    taskId: record.task.id, stage: record.task.stage, status: record.status,
    queuedAt: record.queuedAt, startedAt: record.startedAt ?? null, endedAt: record.endedAt,
    dependencies: [...record.dependencies], waitReasons: record.waitReasons,
    boundary: record.task.boundary ?? null, ...(record.reason && { reason: record.reason }),
  }));
  return { results, evidence };
}
