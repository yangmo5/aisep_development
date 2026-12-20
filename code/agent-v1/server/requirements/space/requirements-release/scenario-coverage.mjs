import {indexById,list,same} from './contracts.mjs';

const operation = step => step.actionId ?? step.queryId;
const hasExpectation = step => step.kind === 'query' || Object.keys(step.expect.state).length > 0;
const coversState = (current, history) => Object.keys(history.expect.state).every(key => Object.hasOwn(current.expect.state,key));
const inputKeys = input => Object.keys(input).sort();
const conjuncts = expression => expression?.op === 'all' ? expression.args.flatMap(conjuncts) : [expression];
const fieldReference = (expression,id) => expression?.op === 'field' && expression.id === id;

function rowComparison(expression, alias) {
  if (expression?.op !== 'compare' || expression.operator !== 'eq') return null;
  const [left,right] = [expression.left,expression.right];
  const [column,input] = left.op === 'get' ? [left,right] : [right,left];
  return column.op === 'get' && column.record?.op === 'variable' && column.record.name === alias && input.op === 'field'
    ? {column:column.fieldId,input:input.id} : null;
}

function requestContract(action) {
  if (!action) return null;
  const inputs = new Set(action.inputFields.map(field => field.id));
  const contracts = new Map();
  for (const term of conjuncts(action.guard)) {
    const lookup = term?.op === 'not' ? term.arg : null;
    if (lookup?.op !== 'some' || lookup.collection.op !== 'field') continue;
    const key = rowComparison(lookup.predicate,lookup.as);
    const field = lookup.collection.id;
    const append = action.effects.find(effect => effect.fieldId === field)?.value;
    const [record] = list(append?.right?.items);
    if (!key || !inputs.has(key.input) || append?.op !== 'concat' || !fieldReference(append.left,field)
      || append.right.op !== 'list' || append.right.items.length !== 1 || record?.op !== 'record'
      || !fieldReference(record.fields[key.column],key.input)) continue;
    const payload = Object.entries(record.fields).flatMap(([column,expression]) => column !== key.column
      && expression.op === 'field' && inputs.has(expression.id) ? [{column,input:expression.id}] : []);
    if (!payload.length) continue;
    const fullMatch = lookup => lookup?.op === 'some' && fieldReference(lookup.collection,field)
      && conjuncts(lookup.predicate).length === payload.length + 1
      && [key,...payload].every(pair => conjuncts(lookup.predicate).some(expression => {
        const match = rowComparison(expression,lookup.as);
        return match && same(pair,match);
      }));
    const exactNotices = kind => list(action.notices).flatMap(notice => {
      const terms = conjuncts(notice.condition);
      const matchesKey = terms.some(term => term?.op === 'some' && fieldReference(term.collection,field)
        && same(rowComparison(term.predicate,term.as),key));
      const matchesPayload = terms.some(term => fullMatch(kind === 'conflict' && term?.op === 'not' ? term.arg
        : kind === 'retry' ? term : null));
      return notice.status === 'denied' && notice.message?.op === 'literal' && typeof notice.message.value === 'string'
        && matchesKey && matchesPayload ? [notice.message.value] : [];
    });
    contracts.set(`${field}/${key.column}/${key.input}`,{field,key,payload,
      retryNotices:exactNotices('retry'),conflictNotices:exactNotices('conflict')});
  }
  return contracts.size === 1 ? contracts.values().next().value : null;
}

const valueMatches = (left,right,key) => Object.hasOwn(left,key) && Object.hasOwn(right,key) && same(left[key],right[key]);
const rolesMatch = (left,right) => (left.actorId ?? null) === (right.actorId ?? null)
  && same([...left.actorRoles].sort(),[...right.actorRoles].sort());
const conflictPair = ({prior,step}, {key,payload}) => valueMatches(prior.input,step.input,key.input)
  && payload.some(({input}) => !valueMatches(prior.input,step.input,input));
const includesNotices = (step, notices) => notices.every(notice => step.expect.notices?.includes(notice));

function freshControl(scenario, pair, {key}) {
  return scenario.steps.slice(pair.index + 1).filter(step => step.actionId === pair.step.actionId && step.expect.status === 'allowed'
    && hasExpectation(step) && rolesMatch(step,pair.step) && !valueMatches(step.input,pair.step.input,key.input)
    && same(inputKeys(step.input),inputKeys(pair.step.input))
    && inputKeys(step.input).filter(input => input !== key.input).every(input => valueMatches(step.input,pair.step.input,input)));
}


function repeatedOperations(scenario, operationId) {
  return scenario.steps.flatMap((step,index) => {
    if (step.actionId !== operationId || !hasExpectation(step)) return [];
    return scenario.steps.slice(0,index).filter(prior => prior.actionId === operationId && prior.expect.status === 'allowed'
      && rolesMatch(prior,step) && same(inputKeys(prior.input),inputKeys(step.input)))
      .map(prior => ({prior,step,index,identical:same(prior.input,step.input),
        preserves:same(prior.expect.state,step.expect.state)}));
  });
}

export function checkConditionalScenarioCoverage({projection, bindings, sourceMappings, specification, scoped, add}) {
  const checks = [];
  if (!projection) return checks;
  const sources = indexById(sourceMappings);
  const actions = indexById(specification.model.actions);
  const declarations = indexById([...projection.activeScenarios,...projection.retainedScenarios]);
  const entries = new Map(list(projection.entries).map(entry => [entry.scenarioId,entry]));
  const directlyMapped = (source,scenario) => list(source?.acceptanceBindings).filter(({operationId,acceptanceIds}) =>
    scenario.steps.some(step => step.actionId === operationId) && acceptanceIds.some(id => scenario.acceptanceIds.includes(id)));
  const directlyLinked = (source,scenario) => source?.disposition === 'scenario-example' && source.recordIds.includes(scenario.id)
    || directlyMapped(source,scenario).length > 0;
  for (const binding of bindings) {
    const scenario = declarations.get(binding.scenarioId);
    const hasDirectSource = binding.sourceObligationIds.some(id => directlyLinked(sources.get(id),scenario));
    const affected = list(entries.get(binding.scenarioId)?.affectedOperationIds);
    for (const id of binding.sourceObligationIds) {
      const source = sources.get(id);
      // A shared policy clause may be linked through the exact acceptance of another bound scenario for the same policy.
      const sharedPolicy = hasDirectSource && affected.length && bindings.some(peer => peer !== binding
        && peer.sourceObligationIds.includes(id) && same(peer.applicableAssignment,binding.applicableAssignment)
        && directlyMapped(source,declarations.get(peer.scenarioId)).some(({operationId}) => affected.includes(operationId)
          && list(entries.get(peer.scenarioId)?.affectedOperationIds).includes(operationId)));
      if (!directlyLinked(source,scenario) && !sharedPolicy) add('RELEASE_SCENARIO_SOURCE_UNRELATED',
        `Scenario ${scenario.id} must derive its condition from an original-source example, acceptance for the same command or an associated exact clause under the same policy.`,{objectId:scenario.id,obligationId:id});
    }
  }
  for (const source of sourceMappings.filter(item => item.disposition === 'confirmed-in-scope')) {
    for (const {operationId,acceptanceIds} of source.acceptanceBindings) {
      if (!scoped.scope.operationIds.includes(operationId)) continue;
      const linked = (scenarios, id) => scenarios.filter(scenario => scenario.acceptanceIds.includes(id)
        && scenario.sourceRefs.some(sourceId => source.sourceIds.includes(sourceId))
        && scenario.steps.some(step => operation(step) === operationId && hasExpectation(step)));
      for (const acceptanceId of acceptanceIds) {
        const historical = linked(projection.retainedScenarios,acceptanceId);
        if (!historical.length) continue;
        const active = linked(projection.activeScenarios,acceptanceId);
        const missing = behavior => add('RELEASE_SCENARIO_ACTIVE_ACCEPTANCE_REQUIRED',
          `Iteration obligation ${source.id} requires ${operationId} to have a current independent ${behavior}expectation.`,{objectId:operationId,obligationId:source.id,acceptanceId});
        if (!active.length) { missing("acceptance"); continue; }
        const history = historical.flatMap(scenario => repeatedOperations(scenario,operationId));
        const samePayload = history.filter(pair => pair.identical && pair.preserves);
        if (!samePayload.length) continue;
        const request = requestContract(actions.get(operationId));
        const current = active.flatMap(scenario => repeatedOperations(scenario,operationId).map(pair => ({...pair,scenario})));
        const retry = current.filter(pair => pair.identical && pair.step.expect.status !== 'blocked'
          && samePayload.some(pattern => coversState(pair.step,pattern.step))
          && (pair.step.expect.status === 'allowed' || includesNotices(pair.step,request?.retryNotices ?? [])));
        if (!retry.length) missing("retry of the original payload");
        else checks.push({operationId,acceptanceId,kind:'retry',witnesses:retry.map(pair => ({scenarioId:pair.scenario.id,stepId:pair.step.id}))});
        const changedPayload = history.filter(pair => !pair.identical && pair.step.expect.status === 'denied' && pair.preserves);
        if (!changedPayload.length) continue;
        if (!request) {
          add('RELEASE_SCENARIO_REQUEST_IDENTITY_REQUIRED',`Iteration operation ${operationId} requires a recomputable request identity and its historical persistence mapping.`,{objectId:operationId,acceptanceId});
          continue;
        }
        const conflict = changedPayload.filter(pair => conflictPair(pair,request));
        if (!conflict.length) continue;
        const witnesses = current.filter(pair => pair.step.expect.status === 'denied' && conflictPair(pair,request)
          && includesNotices(pair.step, request.conflictNotices) && conflict.some(pattern => coversState(pair.step,pattern.step)))
          .flatMap(pair => freshControl(pair.scenario,pair,request).map(control => ({scenarioId:pair.scenario.id,stepId:pair.step.id,
            controlStepId:control.id,field:request.field,column:request.key.column,requestId:pair.step.input[request.key.input],
            controlId:control.input[request.key.input]})));
        if (!witnesses.length) missing("denial for the same request with a changed payload and a successful new-request control");
        else checks.push({operationId,acceptanceId,kind:'conflict',witnesses});
      }
    }
  }
  return checks;
}

export function unmatchedConditionalReplays(checks, report) {
  const scenarios = indexById(report.scenarios);
  return checks.filter(check => !check.witnesses.some(witness => {
    const steps = scenarios.get(witness.scenarioId)?.steps ?? [];
    const step = steps.find(item => item.id === witness.stepId);
    if (!step || !same(step.before,step.after)) return false;
    if (check.kind === 'retry') return true;
    const control = steps.find(item => item.id === witness.controlStepId);
    if (step.status !== 'denied' || control?.status !== 'allowed' || !same(step.before,control.before)) return false;
    const hasKey = (world, key) => list(world[witness.field]).some(row => Object.hasOwn(row,witness.column) && same(row[witness.column],key));
    return hasKey(step.before,witness.requestId) && !hasKey(control.before,witness.controlId) && hasKey(control.after,witness.controlId);
  }));
}
