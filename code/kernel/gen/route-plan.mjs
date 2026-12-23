import { runPlan } from './coordinator.mjs';

// Model request IDs belong to the host. The scheduler supplies graph IDs.
// Keep this recorder for all revisions of the same turn so B can reuse edges.
export function turnExecution({ orchestration, ask, checkCurrent }) {
  const ids = new Map();
  const recorder = orchestration.start ? {
    start(task) {
      const actual = orchestration.start(task);
      ids.set(task.id,actual);
      return actual;
    },
    end: (id,result) => orchestration.end(id,result),
  } : orchestration;
  return {
    decide: info => orchestration.decide?.(info),
    run: tasks => runPlan({ tasks, orchestration:recorder }),
    id: task => ids.get(task),
    nodeIds: tasks => Object.fromEntries(tasks.filter(task=>ids.has(task)).map(task=>[task,ids.get(task)])),
    supersede(id, code) {
      if (ids.has(id)) orchestration.end(ids.get(id),{status:'superseded',code});
    },
    ask(id, options) {
      return (stage, instruction, data, retry, context) => {
        checkCurrent?.();
        const parentId = ids.get(id);
        return ask(stage,instruction,data,retry,{ ...options, ...(retry && {effort:undefined}), ...context, ...(parentId && {parentId}) });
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
