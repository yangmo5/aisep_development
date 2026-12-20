import {canonicalHash} from '../../identity.mjs';
import {executeQuery} from '../../query-executor.mjs';
import {simulateRequirementSpecification} from '../../scenario-v2.mjs';

const same = (a, b) => canonicalHash(a) === canonicalHash(b);
const safeList = value => Array.isArray(value) && value.length > 0;

export function validCollectionReadback(contract, binding) {
  if (!contract || binding.valueType?.kind !== 'list' || contract.queryId !== binding.readbackQueryId ||
    !/^[a-f0-9]{64}$/u.test(contract.queryHash ?? '') || !safeList(contract.cases) || contract.cases.length > 64 ||
    new Set(contract.cases.map(item => item?.scenario?.id)).size !== contract.cases.length) return false;
  let sawSavedRows = false;
  let sawDenial = false;
  const checksValid = contract.cases.every(item => {
    const {scenario, checks} = item ?? {};
    if (!safeList(scenario?.steps) || !safeList(checks) || checks.length > scenario.steps.length ||
      new Set(checks.map(check => check?.queryStepId)).size !== checks.length) return false;
    return checks.every(check => {
      const index = scenario.steps.findIndex(step => step?.id === check?.queryStepId);
      const read = scenario.steps[index];
      if (read?.kind !== 'query' || read.queryId !== contract.queryId || read.expect?.worldUnchanged !== true ||
        !Array.isArray(read.actorRoles)) return false;
      if (check.writeStepId === null) {
        const denies = read.expect.status === 'denied' && read.expect.rows === null &&
          Array.isArray(read.expect.reasonCodes) && read.expect.reasonCodes.includes('ROLE_DENIED');
        sawDenial ||= denies;
        return denies;
      }
      const writer = scenario.steps.slice(0, index).find(step => step?.id === check.writeStepId);
      const reads = writer?.kind === 'command' && writer.expect?.status === 'allowed' && read.expect.status === 'allowed' &&
        Array.isArray(read.expect.rows) && read.actorRoles.length > 0 && read.actorRoles.every(role => binding.roleIds?.includes(role));
      sawSavedRows ||= reads && read.expect.rows.length > 0;
      return reads;
    });
  });
  return checksValid && sawSavedRows && sawDenial;
}

export function verifyCollectionReadback(candidate, entry) {
  const {queryId, queryHash, cases} = entry.collectionReadback;
  const query = candidate.queryModule.queries.find(item => item.id === queryId);
  if (!query || canonicalHash(query) !== queryHash || !cases.length) return false;
  const specification = {...candidate.specification, scenarios: cases.map(item => item.scenario)};
  const run = simulateRequirementSpecification(specification);
  let observedWrite = false;
  const matched = run.passed && cases.every(({scenario, checks}) => {
    const observations = run.scenarios.find(item => item.id === scenario.id).steps;
    return checks.every(({queryStepId, writeStepId}) => {
      const readIndex = observations.findIndex(step => step.id === queryStepId);
      const read = observations[readIndex];
      if (read?.kind !== 'query' || read.queryId !== queryId) return false;
      if (!writeStepId) return read.status === 'denied' && read.reasonCodes.includes('ROLE_DENIED');
      const writeIndex = observations.findIndex(step => step.id === writeStepId);
      const write = observations[writeIndex];
      const action = candidate.model.actions.find(action => action.id === write?.actionId);
      const observesSavedField = read.status === 'allowed' && writeIndex >= 0 && readIndex > writeIndex && write.status === 'allowed' &&
        action?.entityId === entry.entityId && action.effects.some(effect => effect.fieldId === entry.fieldId) &&
        Object.hasOwn(write.before ?? {}, entry.fieldId) && Object.hasOwn(write.after ?? {}, entry.fieldId) &&
        !same(write.before[entry.fieldId], write.after[entry.fieldId]) && same(write.after[entry.fieldId], read.before[entry.fieldId]);
      if (observesSavedField && !observedWrite && read.rows.length) {
        // Run the same authorized query and input with just the bound field reverted to before the write.
        const {actorId, actorRoles, input} = scenario.steps[readIndex];
        const baseline = executeQuery(queryId, {specification, specIdentity: run.identity.specification,
          world: {...read.before, [entry.fieldId]: write.before[entry.fieldId]}, actorId, actorRoles, input});
        observedWrite = baseline.status === 'allowed' && !same(baseline.rows, read.rows);
      }
      return observesSavedField;
    });
  });
  return matched && observedWrite;
}
