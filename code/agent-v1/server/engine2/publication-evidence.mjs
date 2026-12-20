// Publication consumes the contracts in the adopted graph. This is the only
// scheduling boundary enforced here. No other task is implicitly executed.
import {validateDevelopmentTaskPlan} from './development-task-plan.mjs';
import {verifiedEffectRows} from './presentation-effect-evidence.mjs';

const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
export function publicationInputs(plan) {
  const nodes = new Map(plan.nodes.map(node => [node.id,node]));
  const target = nodes.get('development.publication');
  if (!target?.inputs.length || target.predecessorIds.some(id => !target.inputs.some(input => input.sourceNodeId === id))) {
    throw Object.assign(new Error('Publication dependencies are incomplete.'),{code:'PUBLICATION_PLAN_INVALID'});
  }
  return target.inputs.map(({sourceNodeId, artifactId, type, contractHash}) => {
    const output = nodes.get(sourceNodeId)?.outputs.find(item => item.id === artifactId);
    if (!target.predecessorIds.includes(sourceNodeId) || !output?.path || output.type !== type || output.contractHash !== contractHash) {
      throw Object.assign(new Error('A publication input has no matching producer.'),{code:'PUBLICATION_PLAN_INVALID'});
    }
    return {sourceNodeId, artifactId, type, contractHash, path:output.path};
  });
}

export function decidePublication({plan, binding, accepted = [], currentHash, gates, policy, resources, verifiedEffectDispatch}) {
  const reasons = [];
  const reject = (code, message, artifactId) => reasons.push({code, message, ...(artifactId ? {artifactId} : {})});
  if (!plan?.current || !validateDevelopmentTaskPlan(plan).valid || plan.planHash !== binding?.planHash ||
      !binding.projectId || !binding.runId || !Number.isSafeInteger(binding.attempt) || binding.attempt < 1) {
    reject('PUBLICATION_PLAN_INVALID','The current adopted plan and attempt must match.');
    return {allowed:false, reasons, predecessors:[]};
  }
  if (policy !== true) reject('PUBLICATION_POLICY_DENIED','The active run no longer authorizes publication.');
  if (resources !== true) reject('PUBLICATION_RESOURCE_MISSING','The workspace or publication service is unavailable.');
  if (gates !== true) reject('PUBLICATION_CHECKS_FAILED','Required plan and implementation checks must pass.');
  if (plan.nodes.some(node=>node.unresolved?.length)) reject('PUBLICATION_UNRESOLVED','Resolve the blocking business decisions before publication.');
  const effectChecks=verifiedEffectRows(plan,binding,verifiedEffectDispatch,accepted);
  for(const task of plan.nodes.filter(n=>n.kind==='presentation-effect-check')) {
    if(!effectChecks.some(row=>row.taskId===task.id)) reject('PUBLICATION_EFFECT_EVIDENCE_REQUIRED',
      `${task.effect.id} (${task.effect.queryId}) needs a current independent observation. ${task.effect.acceptance}`,task.outputs[0].id);
  }
  const expected = publicationInputs(plan);
  if (accepted.length !== expected.length) reject('PUBLICATION_INPUT_COUNT','Each publication input needs exactly one acceptance record.');
  const predecessors = expected.map(item => {
    const matches = accepted.filter(row => row.artifactId === item.artifactId);
    const record = matches[0];
    const matchesContract = matches.length === 1 && Object.entries({...item,...binding}).every(([key,value]) => record[key] === value);
    const actual = currentHash(item);
    const ok = matchesContract && sha(record.sha256) && record.sha256 === actual;
    if (!ok) reject(matchesContract ? 'PUBLICATION_ARTIFACT_CHANGED' : 'PUBLICATION_ACCEPTANCE_MISSING',
      `Missing, stale or changed predecessor: ${item.path}`, item.artifactId);
    return {...item, accepted:ok, sha256:record?.sha256 ?? null, currentSha256:actual ?? null};
  });
  return {allowed:reasons.length === 0, reasons, predecessors,...(effectChecks.length?{effectChecks}:{})};
}
