// Extra trials are isolated branches from successful example states. Neither
// accepting nor denying a sampled value proves what a user intended.
import {isDeepStrictEqual} from 'node:util';
import {executeRequirementAction} from '../../simulator.mjs';
import {requirementSymbols} from '../../model.mjs';
import {evaluateExpressionV2} from '../../value-language-v2.mjs';
import {required} from '../hci/record-target.mjs';

const LIMIT = 24;
const day = n => n >= -719162 && n <= 2932896 ? new Date(n * 86400000).toISOString().slice(0, 10) : undefined;

// A new refusal is safe only if every successful path would evaluate this
// divisor. Never infer an action-wide guard from a branch, filter or update.
function unavoidable(node, id) {
  if (node.op === 'arithmetic' && ['divFloor','divCeil','mod'].includes(node.operator) &&
      node.right.op === 'field' && node.right.id === id) return true;
  if (node.op === 'arithmetic' || node.op === 'concat' || node.op === 'compare') return unavoidable(node.left,id) || unavoidable(node.right,id);
  if (node.op === 'list') return node.items.some(n => unavoidable(n,id));
  if (node.op === 'record') return Object.values(node.fields).some(n => unavoidable(n,id));
  return false;
}

function* numericThresholds(action) {
  const integer = node => node?.op === 'field' && action.inputFields.some(f => f.id === node.id && f.valueType.kind === 'integer');
  function* expressions(node) {
    if (!node || typeof node !== 'object') return;
    if (node.op === 'arithmetic' && ['divFloor', 'divCeil', 'mod'].includes(node.operator) && integer(node.right)) {
      yield {inputId: node.right.id, at: 0, divisor:true};
    }
    if (node.op === 'compare') {
      for (const [input, bound] of [[node.left,node.right],[node.right,node.left]]) {
        if (integer(input) && bound.op === 'literal' && Number.isSafeInteger(bound.value)) {
          yield {inputId: input.id, at: bound.value};
        }
      }
    }
    for (const child of Object.values(node)) yield* expressions(child);
  }
  yield* expressions(action.effects);
  yield* expressions(action.guard);
}

function* calendarThresholds(action, step, model) {
  // Only evaluate an unconditionally required, direct date comparison in the
  // successful example's scope. Never substitute a real clock or a project row.
  for (const term of required(action.guard)) {
    if (term.op !== 'compare' || term.left.op !== 'calendarDay' || term.right.op !== 'calendarDay') continue;
    for (const [input, bound] of [[term.left.arg,term.right],[term.right.arg,term.left]]) {
      if (input.op !== 'field' || !Object.hasOwn(step.input,input.id)) continue;
      const result = evaluateExpressionV2(bound,{
        symbols: requirementSymbols(model,action.entityId,action.inputFields),
        values: Object.fromEntries(Object.entries({...step.before,...step.input}).map(([k,value])=>[k,value===null?{kind:'null'}:{kind:'known',value}])),
        actor:{roles:step.actorRoles}, actorId:step.actorId,
      });
      if (result.value?.kind === 'known') yield {inputId:input.id,at:result.value.value,calendar:true};
    }
  }
}

// Try every distinct action before repeated setup steps. Reserve the first
// pass for zero divisors so a long fixture cannot hide an arithmetic error.
function* candidates(model, samples) {
  const operations = new Map(), first = [], rest = [];
  for (const step of samples) {
    if (!operations.has(step.actionId)) {
      const action = model.actions.find(a => a.id === step.actionId);
      operations.set(step.actionId,{action, numeric:[...numericThresholds(action)]});
      first.push(step);
    } else rest.push(step);
  }
  // Two successful runs of one action can take different conditional branches.
  // Try zero in each example state before spending the budget on neighbours.
  const ordered = first.concat(rest);
  for (const step of ordered) {
    const {action, numeric} = operations.get(step.actionId);
    for (const term of numeric) {
      if (term.divisor) yield {action,step,...term,n:0};
    }
  }
  for (const step of ordered) {
    const {action, numeric} = operations.get(step.actionId);
    for (const terms of [numeric,calendarThresholds(action, step, model)]) {
      for (const term of terms) {
        for (const n of [term.at,term.at-1,term.at+1]) yield {action,step,...term,n};
      }
    }
  }
}

export function probeRuleBoundaries(model, samples) {
  const probes = [], seen = new Set();
  for (const {action,step,inputId,calendar,n} of candidates(model,samples)) {
    if (!Number.isSafeInteger(n)) continue;
    const value = calendar ? day(n) : n;
    const key = JSON.stringify([step.id,inputId,value]);
    if (value === undefined || value === step.input[inputId] || seen.has(key)) continue;
    seen.add(key);
    const probe = {stepId:step.id,actionId:action.id,inputId,value};
    try {
      const observed = executeRequirementAction(model,{
        entityId:action.entityId, actionId:action.id, actorRoles:step.actorRoles,
        ...(step.actorId ? {actor:{id:step.actorId}} : {}),
        state:structuredClone(step.before), input:{...structuredClone(step.input),[inputId]:value},
      },{includeConstraintFailures:true});
      probe.status = observed.status;
      if (observed.status === 'blocked') {
        const code = observed.diagnostics.find(d => ['DIVISION_BY_ZERO','INTEGER_OVERFLOW'].includes(d.code))?.code;
        if (code) probe.failure = code;
        else probe.reason = observed.reasonCodes[0];
      }
      if (observed.status === 'denied' && !isDeepStrictEqual(observed.state,step.before)) probe.failure = 'DENIAL_CHANGED_STATE';
      if (value === 0 && probe.failure === 'DIVISION_BY_ZERO' &&
          (action.effects.some(e => unavoidable(e.value,inputId)) || required(action.guard).some(g => unavoidable(g,inputId)))) {
        probe.zeroDivisor = true;
      }
    } catch {
      probe.status = 'blocked'; probe.failure = 'ENGINE_EXCEPTION';
    }
    probes.push(probe);
    if (probes.length === LIMIT) return probes;
  }
  return probes;
}
