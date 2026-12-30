import { runPlan } from './coordinator.mjs';
import { createTaskNode, EXECUTION_MODES } from '../orchestration/execution-core.mjs';

// Model request IDs belong to the host. The scheduler supplies graph IDs.
// Keep this recorder for all revisions of the same turn so B can reuse edges.
export function turnExecution({ orchestration, ask, checkCurrent, ledger, lane, workspace }) {
  const ids = new Map();
  const usageByTask = new Map();
  let currentLane = lane;
  const recordUsage = (id, facts) => {
    if (!facts || typeof facts !== 'object') return;
    const prev = usageByTask.get(id) ?? { tokens: 0, unknown: false, seen: false, durationMs: 0, seenMs: false };
    if (facts.tokens === null) prev.unknown = true;
    else if (Number.isSafeInteger(facts.tokens) && facts.tokens >= 0) {
      prev.seen = true;
      prev.tokens += facts.tokens;
    }
    if (Number.isFinite(facts.ms) && facts.ms >= 0) {
      prev.seenMs = true;
      prev.durationMs += Math.round(facts.ms);
    }
    usageByTask.set(id, prev);
  };
  const getUsage = id => {
    const entry = usageByTask.get(id);
    if (!entry) return undefined;
    return {
      tokens: entry.seen && !entry.unknown ? entry.tokens : null,
      ...(entry.seenMs && { durationMs: entry.durationMs }),
    };
  };
  const recorder = orchestration.start ? {
    start(task) {
      const actual = orchestration.start(task);
      ids.set(task.id,actual);
      return actual;
    },
    end: (id,result) => orchestration.end(id,result),
  } : orchestration;
  return {
    workspace,
    setLane: next => { currentLane = next; },
    decide: info => orchestration.decide?.(info),
    run: (tasks, extra = {}) => {
      const normalized = Array.isArray(tasks)
        ? tasks.map((t) => {
            const node = createTaskNode({ ...t, mode: EXECUTION_MODES.DYNAMIC, lane: extra.lane ?? currentLane });
            return { ...t, dependsOn: node.dependsOn, reads: node.reads, writes: node.writes };
          })
        : tasks;
      return runPlan({ tasks: normalized, orchestration: recorder, ledger, lane: extra.lane ?? currentLane, getUsage });
    },
    id: task => ids.get(task),
    nodeIds: tasks => Object.fromEntries(tasks.filter(task=>ids.has(task)).map(task=>[task,ids.get(task)])),
    supersede(id, code) {
      if (ids.has(id)) orchestration.end(ids.get(id),{status:'superseded',code});
    },
    usage: getUsage,
    ask(id, options) {
      return (stage, instruction, data, retry, context) => {
        checkCurrent?.();
        const parentId = ids.get(id);
        const outerOnCallEnd = context?.onCallEnd ?? options?.onCallEnd;
        const onCallEnd = facts => {
          recordUsage(id, facts);
          outerOnCallEnd?.(facts);
        };
        // Preserve the verifier's choice and a high render task over a default
        // low native-page hint. Locked subtasks, style-off and retries keep theirs.
        const taskPreferred = id === 'verify' || id === 'render' && stage === 'ui' &&
          ['high', 'max'].includes(options?.effort) && context?.effort === 'low';
        const taskEffort = !taskPreferred || retry || context?.lockEffort === true ? undefined : options?.effort;
        const taskDecision = taskEffort && context?.effort && taskEffort !== context.effort
          ? { source:'task', reason:'task-choice', overriddenEffort:context.effort } : undefined;
        return ask(stage,instruction,data,retry,{ ...options, ...(retry && {effort:undefined}), ...context,
          ...(taskEffort && {effort:taskEffort}), ...(taskDecision && {effortDecision:taskDecision}),
          onCallEnd, ...(parentId && {parentId}) });
      };
    },
  };
}

export function generationPlan(plan, { canParallel, viewStage }) {
  const verify = plan?.tasks?.find(task => task.use === 'verify');
  const view = plan?.tasks?.find(task => task.use === viewStage);
  const preference = view?.after ? view.after.length === 0 : plan?.method && plan.method === 'explore';
  const parallel = canParallel && (preference ?? true);
  return { parallel, method:parallel ? 'explore' : 'contract', source:preference === parallel ? 'model' : 'kernel',
    verifyEffort:verify?.effort, renderEffort:view?.effort };
}
