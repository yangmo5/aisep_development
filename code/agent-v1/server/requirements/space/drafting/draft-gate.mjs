import {withReplayValidationScope} from '../../replay-validation.mjs';
// space/drafting/draft-gate.mjs — LLM 草稿的确定性门禁（LLM-CONTRACT §4）。
//
// 顺序：validateSpace → buildCandidates(sat/valid>0) → 候选类型合法 → 共享轨迹冒烟
// （无 blocked）→ closure status==='ok' → stageContracts 引用义务存在 → 行为差异警告
// → behavior 阶段稳定性报告（不阻断安装）。所有失败都转成可回喂 LLM 的中文诊断。
import {isSafeSpaceId, validateSpace} from '../schema.mjs';
import {buildCandidates, resolveProposedAssignment, assignmentKey} from '../materialize.mjs';
import {deriveObligationClosure} from '../closure.mjs';
import {projectCandidate, runTrajectory} from '../projectors.mjs';
import {probeRuleBoundaries} from './rule-boundaries.mjs';
import {checkStageStability, summarizeStability} from '../stability.mjs';

export const DRAFT_GATE_SCHEMA = 'aisep-rdl-draft-gate/1';
const BEHAVIOR_OBSERVER_ID = 'observe.behavior.trajectory';
const MAX_COMPONENT_DIAGNOSTICS = 32;
const MAX_DIAGNOSTIC_TEXT = 2048;

const arrayOf = value => (Array.isArray(value) ? value : []);

function boundedComponentDiagnostics(issues) {
  if (!issues.length || !issues.every(issue => issue && isSafeSpaceId(issue.objectId)
    && [issue.code, issue.objectId, issue.path, issue.message].every(value =>
      typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_DIAGNOSTIC_TEXT))) return [];
  if (issues.length <= MAX_COMPONENT_DIAGNOSTICS) return issues;

  // Retain one exact native diagnostic per owner before sampling repeated errors.
  // This only bounds feedback; the failed candidate remains rejected.
  const byOwner = new Map();
  for (const issue of issues) {
    const owner = issue.queryId ?? issue.objectId;
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push(issue);
  }
  if (byOwner.size > MAX_COMPONENT_DIAGNOSTICS) return [];
  const selected = new Set([...byOwner.values()].map(ownerIssues => ownerIssues[0]));
  for (const issue of issues) {
    if (selected.size === MAX_COMPONENT_DIAGNOSTICS) break;
    selected.add(issue);
  }
  return issues.filter(issue => selected.has(issue));
}

function expressionNodes(value, op) {
  if (!value || typeof value !== 'object') return [];
  return [...(value.op === op ? [value] : []), ...Object.values(value).flatMap(child => expressionNodes(child, op))];
}
const rowVariable = (value, name) => value?.op === 'variable' && value.name === name;
function rowKeyPair(term, name, inputIds) {
  if (term?.op !== 'compare' || term.operator !== 'eq') return null;
  const [row, input] = term.right.op === 'get' ? [term.right, term.left] : [term.left, term.right];
  return row.op === 'get' && rowVariable(row.record, name) && input.op === 'field' && inputIds.has(input.id) ? [row.fieldId, input.id] : null;
}
function rowKey(expression, inputIds) {
  const terms = expression.condition?.op === 'all' ? expression.condition.args : [expression.condition];
  const pairs = terms.map(term => rowKeyPair(term, expression.as, inputIds));
  return pairs.length && pairs.every(Boolean) ? JSON.stringify(pairs.sort((left, right) => left[0].localeCompare(right[0]))) : null;
}
function keyedUpdates(action) {
  const inputs = new Set(action.inputFields.map(field => field.id));
  const found = [];
  for (const effect of action.effects) {
    for (const map of expressionNodes(effect.value, 'map')) {
      const value = map.value;
      if (map.collection?.op !== 'field' || map.collection.id !== effect.fieldId || value?.op !== 'if' || !rowVariable(value.else, map.as)) continue;
      const key = rowKey({as: map.as, condition: value.condition}, inputs);
      if (!key) continue;
      const reads = [...expressionNodes(action.guard, 'filter'), ...expressionNodes(effect.value, 'filter')];
      const checkedLookup = reads.some(filter => filter.collection?.op === 'field' && filter.collection.id === effect.fieldId &&
        rowKey({as: filter.as, condition: filter.predicate}, inputs) === key);
      const fields = Object.entries(value.then?.fields ?? {})
        .filter(([id, next]) => !(next?.op === 'get' && rowVariable(next.record, map.as) && next.fieldId === id)).map(([id]) => id);
      found.push({fieldId: effect.fieldId, fields, checkedLookup, key: JSON.parse(key)});
    }
  }
  return found;
}

function storedColumns(query, column) {
  if (rowVariable(query.projection, query.rowVariable)) return column;
  if (query.projection.op === 'record') {
    const expr = query.projection.fields[column];
    if (expr?.op === 'get' && rowVariable(expr.record, query.rowVariable)) return expr.fieldId;
  }
  return null;
}

function emptyResult(space, status, diagnostics, warnings) {
  return {
    schema: DRAFT_GATE_SCHEMA,
    ok: false,
    space,
    candidates: {status, total: 0, valid: 0},
    obligations: {total: 0, ids: []},
    smoke: {ok: false, steps: []},
    stability: null,
    diagnostics,
    warnings,
  };
}

/**
 * Deterministic validation of a compiled space (LLM-CONTRACT §4).
 * @param {object} space
 * @param {{trajectoryId?: string|null, includeComponentDiagnostics?: boolean}} [options]
 * @returns {{ok:boolean, space:object, diagnostics:array, warnings:array,
 *   candidates:{status,total,valid}, obligations:{total,ids}, smoke:{ok,steps}, stability:object|null}}
 */
export function validateCompiledSpace(space, options){
  return withReplayValidationScope(()=>validateCompiledSpaceOnce(space, options));
}
function validateCompiledSpaceOnce(space, {trajectoryId = null, includeComponentDiagnostics = false} = {}) {
  const diagnostics = [];
  const warnings = [];
  const add = (code, path, message, extra = {}) => diagnostics.push({code, path: path || '', message, ...extra});
  const warn = (code, path, message) => warnings.push({code, path: path || '', message});

  // 1. 空间闭合 schema。
  const checked = validateSpace(space);
  if (!checked.valid) {
    for (const diagnostic of checked.diagnostics) {
      add('DRAFT_SPACE_INVALID', diagnostic.path, `${diagnostic.code}: ${diagnostic.message}`, {objectId: diagnostic.objectId, innerCode: diagnostic.code});
    }
    return emptyResult(space, 'invalid', diagnostics, warnings);
  }

  // 1b. P0-1 来源台账 / 逐字覆盖：安装前覆盖必须完整（旧草稿无台账时降级为 warning）。
  const ledger = space.sourceLedger ?? null;
  if (!ledger) {
    warn('DRAFT_SOURCE_LEDGER_MISSING', '/sourceLedger', "The space has no source ledger (legacy draft compatibility); P0 drafts should include inputText/clauses");
  } else {
    const coverage = ledger.coverage ?? {};
    for (const clauseId of arrayOf(coverage.uncoveredClauseIds)) {
      add('DRAFT_SOURCE_COVERAGE_INCOMPLETE', '/sourceLedger/coverage', `Source clause ${clauseId} is not covered by any source; complete coverage before installation`);
    }
    for (const clause of arrayOf(ledger.clauses)) {
      if (!arrayOf(clause.sourceIds).length) add('DRAFT_SOURCE_COVERAGE_INCOMPLETE', `/sourceLedger/clauses/${clause.id}`, `Source clause ${clause.id} has no source coverage; complete it before installation`);
      if (!arrayOf(clause.obligationIds).length) add('DRAFT_SOURCE_COVERAGE_INCOMPLETE', `/sourceLedger/clauses/${clause.id}`, `Source clause ${clause.id} has no source obligation; add one before installation`);
    }
    if (!arrayOf(ledger.obligations).length) add('DRAFT_SOURCE_COVERAGE_INCOMPLETE', '/sourceLedger/obligations', "The source ledger has no source obligations");
  }

  // 2. 完整有限候选域：必须是 sat 且存在有效候选。
  let candidates;
  try {
    candidates = buildCandidates(space, {maxCandidates: 4096});
  } catch (error) {
    add('DRAFT_COMPILE_FAILED', '', `Candidate instantiation failed: ${String(error?.message ?? error)}`, {innerCode: error?.code ?? null});
    return emptyResult(space, 'unknown', diagnostics, warnings);
  }
  const candidatesSummary = {
    status: candidates.status,
    total: candidates.counts.total,
    valid: candidates.counts.valid,
  };
  if (candidates.status === 'unknown') {
    add('DRAFT_BUDGET_EXCEEDED', '', `The candidate domain could not be completed within budget: ${candidates.reason?.code ?? 'UNKNOWN'} (${candidates.reason?.message ?? ''})`);
    return emptyResult(space, 'unknown', diagnostics, warnings);
  }
  if (candidates.status === 'unsat' || candidates.counts.valid === 0) {
    // Only a complete failure from one materialized assignment supports targeted repair.
    // An incomplete or unowned set must keep the generic diagnostic so repair revisits the whole plan.
    const failures = arrayOf(candidates.invalidCandidates);
    const issues = includeComponentDiagnostics && candidates.status === 'unsat' && candidates.counts.total === 1 && failures.length === 1
      ? boundedComponentDiagnostics(arrayOf(failures[0].diagnostics)) : [];
    if (issues.length) {
      for (const {code, path, message, objectId, queryId} of issues) {
        add(code, path, message, {objectId, ...(isSafeSpaceId(queryId) ? {queryId} : {})});
      }
      return emptyResult(space, 'unsat', diagnostics, warnings);
    }
    const first = arrayOf(candidates.reason?.diagnosticsByCandidate)[0];
    const detail = arrayOf(first?.diagnostics).slice(0, 3).map(diagnostic => `${diagnostic.code}: ${diagnostic.message}`).join("; ");
    add('DRAFT_CANDIDATES_UNSAT', '', `The complete candidate domain has no type-valid candidate (${candidates.counts.total} assignments). ${detail}`);
    return emptyResult(space, 'unsat', diagnostics, warnings);
  }

  // 3. 候选类型合法（materialize 已保证，门禁再核一次）。
  const validCandidates = candidates.candidates.filter(candidate => candidate.valid === true);
  const invalidValid = validCandidates.find(candidate => arrayOf(candidate.diagnostics).length > 0);
  if (invalidValid) {
    add('DRAFT_CANDIDATE_TYPE_INVALID', '', `Candidate ${invalidValid.id} is marked valid but still has diagnostics: ${arrayOf(invalidValid.diagnostics).map(item => item.code).join(',')}`);
    return emptyResult(space, candidates.status, diagnostics, warnings);
  }

  const proposed = resolveProposedAssignment(space);
  const working = space.proposedAssignment
    ? proposed && validCandidates.find(candidate => candidate.key === assignmentKey(space, proposed))
    : validCandidates[0];
  if (!working) {
    add('DRAFT_PROPOSED_ASSIGNMENT_INVALID', '/proposedAssignment', "The initial proposed assignment cannot be materialized as a valid specification; correct the options");
    return emptyResult(space, candidates.status, diagnostics, warnings);
  }

  const sourceText = space.sources.filter(source => source.kind === 'user_stated').map(source => source.text).join('\n');
  if (/(?:交错|O1[\s\S]*O2|多张可同时|多张可交错)/u.test(sourceText) && /(?:发货|履约)/u.test(sourceText)) {
    const commands = working.model.actions;
    const ship = commands.find(command => /发货|履约|(?:^|[.])ship(?:$|[.])/iu.test(`${command.name} ${command.id}`));
    const updates = ship ? keyedUpdates(ship) : [];
    if (!updates.some(update => update.checkedLookup && update.fields.length)) {
      add('DRAFT_ORDER_STATE_NOT_KEYED', '', "Query the target row by the same business key, update only the matching row and preserve all other rows verbatim. Use readByKey and updateByKey.",
        {actionId: ship?.id ?? null, checkedUpdates: updates});
    }
    if (/冲突/u.test(sourceText) && (!ship || !ship.notices?.some(notice => /冲突/u.test(notice.message?.value ?? '')) ||
        !ship.notices?.some(notice => /重试|重复|已处理|幂等/u.test(notice.message?.value ?? '')))) {
      add('DRAFT_REQUEST_OUTCOMES_MISSING', '', "Retries with the same request and payload and conflicting payloads require two separate notices that check the complete composite payload.");
    }
  }

  const mutable = working.model.actions.flatMap(keyedUpdates);
  for (const query of working.queryModule?.queries ?? []) {
    if (!query.businessKey || query.source.op !== 'field') continue;
    const changes = new Set(mutable.filter(update => update.fieldId === query.source.id).flatMap(update => update.fields));
    const unstable = query.businessKey.columns.filter(column => changes.has(storedColumns(query, column)));
    if (unstable.length) add('DRAFT_QUERY_KEY_MUTABLE', `/queries/${query.id}/businessKey`,
      `The business key must not include columns modified by the operation: ${unstable.join(", ")}. Use a stable document or line-item key from the original wording; otherwise leave it unresolved.`, {queryId: query.id, columns: unstable});
  }

  // Shared finite smoke rejects blocked steps and every declared outcome mismatch.
  // Legacy steps without expectations may still observe business denial.
  const trajectories = arrayOf(space.trajectories);
  const selectedTrajectories = trajectoryId
    ? trajectories.filter(trajectory => trajectory.id === trajectoryId)
    : trajectories;
  let smoke = {ok: false, steps: [], trajectories: []};
  if (!selectedTrajectories.length) {
    add('DRAFT_TRAJECTORY_UNKNOWN', '', `Shared trajectory ${String(trajectoryId ?? trajectories[0]?.id)} is not declared; the draft must provide trajectory/scenarios`);
  } else {
    const multi = selectedTrajectories.length > 1;
    const allSteps = [], samples = [];
    let allOk = true;
    for (const trajectory of selectedTrajectories) {
      let run = null;
      try {
        run = runTrajectory(space, working, trajectory.id);
      } catch (error) {
        allOk = false;
        add('DRAFT_SMOKE_ENGINE_ERROR', '', `Trajectory ${trajectory.id} threw an execution exception: ${String(error?.message ?? error)}`, {innerCode: error?.code ?? null, trajectoryId: trajectory.id});
        smoke.trajectories.push({trajectoryId: trajectory.id, ok: false, steps: []});
        continue;
      }
      const steps = run.steps.map(step => ({id: multi ? `${trajectory.id}:${step.id}` : step.id, status: step.status, trajectoryId: trajectory.id}));
      allSteps.push(...steps);
      const runOk = !run.error && run.steps.every(step => step.status !== 'blocked') && run.expectations?.status !== 'failed';
      allOk = allOk && runOk;
      if (runOk && space.id === 'space.llm.rules') samples.push(...run.steps.filter(s => s.actionId && s.status === 'allowed'));
      smoke.trajectories.push({trajectoryId: trajectory.id, ok: runOk,
        steps: steps.map(step => ({id: step.id, status: step.status})), expectations: run.expectations});
      for (const assertion of arrayOf(run.expectations?.checks).filter(check => !check.passed)) {
        const path = `/trajectories/${trajectories.indexOf(trajectory)}/steps/${trajectory.steps.findIndex(step => step.id === assertion.stepId)}/expect`;
        // A denied expectation bound through actorRolesByAction 'auto' runs with the action's own
        // allowedRoles, so it can never demonstrate role denial. Name that exact repair.
        const declaredStep = arrayOf(trajectory.steps).find(step => step.id === assertion.stepId);
        const autoRoleDenial = assertion.expected?.status === 'denied' && assertion.actualStatus === 'allowed'
          && declaredStep?.actorRolesByAction === 'auto' && !arrayOf(declaredStep?.actorRoles).length
          ? ` Step ${assertion.stepId} expects status 'denied' while using actorRolesByAction: 'auto', which executes with the action's allowedRoles; specify explicit unauthorized actorRoles to verify role denial.`
          : '';
        add('DRAFT_TRAJECTORY_EXPECTATION_FAILED', path, `Trajectory ${trajectory.id} step ${assertion.stepId} did not match its declared expected outcome${autoRoleDenial}`,
          {objectId: assertion.stepId, trajectoryId: trajectory.id, stepId: assertion.stepId, expectation: assertion});
      }
      if (run.error) {
        add('DRAFT_SMOKE_ENGINE_ERROR', '', `Trajectory ${trajectory.id} engine error: ${run.error.code ?? ''} ${run.error.message ?? ''}`.trim(), {innerCode: run.error.code ?? null, trajectoryId: trajectory.id});
      } else {
        for (const step of run.steps) {
          if (step.status !== 'blocked') continue;
          const reasons = arrayOf(step.reasonCodes).join(',');
          const diagnosticsText = arrayOf(step.diagnostics).slice(0, 2).map(item => item.code).join(',');
          add('DRAFT_SMOKE_BLOCKED', '', `Trajectory ${trajectory.id} step ${step.id} is blocked${reasons ? `, reasonCodes=${reasons}` : ''}${diagnosticsText ? `, diagnostics=${diagnosticsText}` : ''}; check initial values, inputs and guard types`, {trajectoryId: trajectory.id});
        }
      }
    }
    smoke = {ok: allOk, steps: allSteps, trajectories: smoke.trajectories};
    if (allOk && samples.length) {
      // These are engine checks only. Keep them out of declared steps,
      // expectation counts, user confirmations and business verification.
      smoke.boundaries = probeRuleBoundaries(working.model, samples);
      for (const probe of smoke.boundaries) {
        if (!probe.failure) continue;
        smoke.ok = false;
        const {actionId, inputId, value, failure, stepId} = probe;
        const repair = probe.zeroDivisor ? ` Only prepend a check for ${inputId.split('.').at(-1)} != 0 with an explanation.` : '';
        add('DRAFT_BOUNDARY_BLOCKED', `/actions/${working.model.actions.findIndex(a => a.id === actionId)}`,
          `Action ${actionId} with ${inputId} = ${value} on step ${stepId} fails: ${failure}. Preserve all existing checks, effects and examples.${repair}`,
          {actionId, inputId, value, stepId, innerCode: failure, zeroDivisor: Boolean(probe.zeroDivisor)});
      }
    }
  }

  // 5. 义务闭包 + 阶段契约引用。
  let closure = null;
  let obligations = {total: 0, ids: []};
  try {
    closure = deriveObligationClosure(space, candidates);
  } catch (error) {
    add('DRAFT_CLOSURE_FAILED', '', `Obligation closure calculation failed: ${String(error?.message ?? error)}`, {innerCode: error?.code ?? null});
  }
  if (closure) {
    obligations = {total: closure.obligations.length, ids: closure.obligations.map(obligation => obligation.id)};
    if (closure.status !== 'ok') {
      add('DRAFT_CLOSURE_NOT_OK', '', `Obligation closure status is ${closure.status}; it must be ok before installation`);
    } else {
      const known = new Set(obligations.ids);
      for (const contract of arrayOf(space.stageContracts)) {
        for (const obligationId of arrayOf(contract.mandatoryObligationIds)) {
          if (!known.has(obligationId)) add('DRAFT_OBLIGATION_UNRESOLVED', `/stageContracts/${contract.id}`, `Stage ${contract.id} references an obligation missing from the closure: ${obligationId}`);
        }
        for (const observerId of arrayOf(contract.observerIds)) {
          if (!arrayOf(space.observers).some(observer => observer.id === observerId)) add('DRAFT_OBSERVER_UNRESOLVED', `/stageContracts/${contract.id}`, `Stage ${contract.id} references an undeclared observer: ${observerId}`);
        }
      }
    }
  }

  // 6. 行为差异警告（不阻断；P0-2：任一场景任一 behavior 轨迹观察者出现差异即可）。
  const behaviorContract = arrayOf(space.stageContracts).find(contract => contract.id === 'stage.behavior') ?? null;
  const behaviorObserverIds = behaviorContract
    ? arrayOf(behaviorContract.observerIds).filter(observerId => {
      const observer = arrayOf(space.observers).find(entry => entry.id === observerId);
      return observer?.kind === 'trajectory';
    })
    : [];
  if (!behaviorObserverIds.length) {
    warn('DRAFT_NO_BEHAVIOR_OBSERVER', '', "The behavior stage has no trajectory observer; the effect of holes on business observations cannot be checked");
  } else {
    const differingObserverIds = [];
    let projectionError = false;
    for (const observerId of behaviorObserverIds) {
      const hashes = new Set();
      for (const candidate of validCandidates) {
        const projected = projectCandidate(space, candidate, {observerIds: [observerId]});
        const entry = projected?.[observerId];
        if (!entry || entry.error) { projectionError = true; continue; }
        hashes.add(entry.hash);
      }
      if (hashes.size > 1) differingObserverIds.push(observerId);
    }
    if (projectionError) warn('DRAFT_PROJECTION_ERROR', '', "Some candidate behavior projections failed; observation differences cannot be determined");
    if (!differingObserverIds.length && !projectionError) {
      warn('DRAFT_NO_OBSERVABLE_DIFFERENCE', '', "All candidates have identical behavior projections in every scenario: the holes do not change business observations; rejection of this draft is recommended");
    }
    if (differingObserverIds.length) smoke.differingObserverIds = differingObserverIds;
  }

  // 7. behavior 阶段稳定性（不阻断安装）：有差异时应给 unstable 或 witness。
  let stability = null;
  if (behaviorContract) {
    try {
      const report = checkStageStability({space, candidates, stageContract: behaviorContract});
      stability = summarizeStability(report);
      if (stability.status === 'unknown') warn('DRAFT_STABILITY_UNKNOWN', '', "Behavior stage stability is unknown; evidence collection can continue after installation");
      if (stability.status === 'stable' && warnings.every(warning => warning.code !== 'DRAFT_NO_OBSERVABLE_DIFFERENCE')) {
        warn('DRAFT_STABILITY_INCONSISTENT', '', "The behavior stage was classified stable, but the gate observed different candidate projections; check stability calculation inputs");
      }
    } catch (error) {
      warn('DRAFT_STABILITY_FAILED', '', `Behavior stage stability check failed: ${String(error?.message ?? error)}`);
    }
  } else {
    warn('DRAFT_NO_BEHAVIOR_STAGE', '', "No stage.behavior contract was found; behavior stage stability cannot be checked");
  }

  return {
    schema: DRAFT_GATE_SCHEMA,
    ok: diagnostics.length === 0,
    space,
    candidates: candidatesSummary,
    obligations,
    smoke,
    stability,
    diagnostics,
    warnings,
  };
}
