import {canonicalHash} from '../../../../identity-core.mjs';
import {checkCanonicalNarrative, normalizeNarrativeGate, partitionCanonicalNarrativeDiagnostics, requiresCanonicalNarrative} from '../../../drafting/draft-language.mjs';
import {gateCandidate} from '../../../incremental-composition/gate.mjs';
import {checkFeedbackCandidate} from '../../../hci/feedback-scope.mjs';
import {buildInitialState, runTrajectory} from '../../../projectors.mjs';
import {workflowError} from '../contracts.mjs';
import {resolveValidationPolicy} from '../validation-policy.mjs';
import {validateWorkflowSpecification, workflowProposedCandidate} from '../validation.mjs';
import {buildClauseDirectory, flatExpressionNodes, indexSpecObjects, sliceSourceClauses} from './context-slices.mjs';
import {applyScopedDomainPatch} from './dsl-assembly.mjs';

export const FORMAL_VERIFICATION_RECEIPT_SCHEMA = 'aisep-requirements-formal-verification/1';

const ADMISSION_BUDGETS = Object.freeze({maxCandidates: 4096, maxMaterializations: 4096,
  maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536});
const KINDS = new Set(['trajectory', 'invariant', 'permission', 'closure', 'schema']);
const REPAIR_SECTIONS = ['actions', 'queries', 'invariants', 'scenarios'];
const list = value => Array.isArray(value) ? value : [];
const ids = values => [...new Set(values.filter(value => typeof value === 'string' && value.length))];
const json = value => JSON.parse(JSON.stringify(value));
const hash = value => value == null ? null : canonicalHash(value);
const issue = (code, message) => ({code, message, severity: 'error'});
const errorDiagnostics = error => list(error?.diagnostics).length ? error.diagnostics
  : [error?.composition?.diagnostic ?? issue(error?.code ?? 'WORKFLOW_FORMAL_CHECK_FAILED', String(error?.message ?? error))];

function makeTrace(details, owners) {
  const {kind, violatedObjectId = null, steps = [], expected = null, actual = null, diagnostics = []} = details;
  const touchedActionIds = ids(list(details.touchedActionIds));
  const violatedConstraintIds = ids(list(details.violatedConstraintIds));
  const owner = owners.get(violatedObjectId);
  const behaviorOwners = details.blockedByInitialConstraint ? [] : [
    ...list(details.culpritUnitIds), ...touchedActionIds.map(id => owners.get(id)?.unitId),
    ...(touchedActionIds.length && owner?.kind === 'step' ? [] : [owner?.unitId]),
  ];
  const culpritUnitIds = ids([...violatedConstraintIds.map(id => owners.get(id)?.unitId), ...behaviorOwners]);
  const body = json({kind, culpritUnitIds, touchedActionIds, violatedObjectId, steps, expected, actual, diagnostics,
    ...(violatedConstraintIds.length ? {violatedConstraintIds} : {}),
    ...(details.trajectoryId ? {trajectoryId: details.trajectoryId} : {}),
    ...(details.initialState !== undefined ? {initialState: details.initialState} : {})});
  return {id: `trace.${canonicalHash(body).slice(0, 24)}`, ...body};
}

function diagnosticKind(diagnostic) {
  const codes = [diagnostic.code, diagnostic.innerCode, ...list(diagnostic.reasonCodes)].join(' ');
  if (/PERMISSION|ROLE_DENIED/.test(codes)) return 'permission';
  if (/INVARIANT|CONSTRAINT_VIOLATION|SHARED_POLICY/.test(codes)) return 'invariant';
  if (/CLOSURE|OBLIGATION_UNRESOLVED/.test(codes)) return 'closure';
  return /TRAJECTORY|SMOKE|SCENARIO/.test(codes) ? 'trajectory' : 'schema';
}

function nativeObjectId(space, draft, diagnostic) {
  if (diagnostic.obligationId || diagnostic.constraintId || diagnostic.queryId || diagnostic.objectId || diagnostic.stageId) {
    return diagnostic.obligationId ?? diagnostic.constraintId ?? diagnostic.queryId ?? diagnostic.objectId ?? diagnostic.stageId;
  }
  const parts = String(diagnostic.path ?? '').split('/').slice(1);
  let node = /^(actions|queries|invariants|scenarios)$/.test(parts[0]) ? draft : space;
  let objectId = null;
  for (const part of parts) {
    const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
    node = Array.isArray(node) && !/^\d+$/.test(key) ? node.find(item => item?.id === key) : node?.[key];
    objectId = node?.id ?? objectId;
  }
  return objectId;
}

function traceStep(step) {
  return {id: step.id, actionId: step.actionId, queryId: step.queryId,
    ...(Object.hasOwn(step, 'actorId') ? {actorId: step.actorId} : {}), actorRoles: step.actorRoles,
    input: step.input, status: step.status, reasonCodes: step.reasonCodes, diagnostics: step.diagnostics};
}

function defaultTrajectoryEvidence(space, candidate, trajectoryCheck) {
  const nativeDefaultState = buildInitialState(space, candidate);
  const runs = new Map(list(trajectoryCheck?.evidence?.trajectories).filter(run => run.applicable)
    .map(run => [run.trajectoryId, run]));
  const positiveTrajectories = list(space.trajectories).flatMap(trajectory => {
    const run = runs.get(trajectory.id);
    const steps = list(trajectory.steps);
    if (!run || !steps.every(step => step.expect?.status === 'allowed')
      || !steps.some(step => (step.kind ?? 'action') === 'action' && Object.keys(step.expect?.state ?? {}).length)) return [];
    const initialState = buildInitialState(space, candidate, trajectory);
    const seededFieldIds = ids([...Object.keys(nativeDefaultState), ...Object.keys(initialState)])
      .filter(id => hash(nativeDefaultState[id]) !== hash(initialState[id])).sort();
    return [{trajectoryId: trajectory.id, initialStateHash: canonicalHash(initialState), seededFieldIds,
      expectationStatus: run.expectations?.status ?? null}];
  });
  return {nativeDefaultStateHash: canonicalHash(nativeDefaultState), positiveTrajectories};
}

function nativeCounterexamples({space, draft, candidate, diagnostics, owners, trajectoryCheck}) {
  const groups = new Map(), replayed = new Map();
  const add = (key, details, diagnostic) => {
    if (!groups.has(key)) groups.set(key, {...details, diagnostics: []});
    groups.get(key).diagnostics.push(diagnostic);
  };
  for (const diagnostic of diagnostics) {
    if (diagnostic.severity === 'warning' || diagnostic.check === 'required-checks'
      || diagnostic.code === 'WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED'
      || diagnostic.code === 'WORKFLOW_SPECIFICATION_REQUIRED' && diagnostics.some(item => item.check === 'space')) continue;
    if (diagnostic.code === 'WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED' && diagnostic.check === 'trajectory-expectations' && candidate) {
      // Leave repair authority to concrete failing-action traces.
      add(`${diagnostic.path}/${diagnostic.code}`, {kind: 'trajectory',
        actual: defaultTrajectoryEvidence(space, candidate, trajectoryCheck)}, diagnostic);
      continue;
    }
    const kind = diagnosticKind(diagnostic);
    const trajectory = list(space?.trajectories).find(item => item?.id && item.id === diagnostic.trajectoryId);
    if (trajectory) {
      if (!replayed.has(trajectory.id)) replayed.set(trajectory.id, candidate
        ? runTrajectory(space, candidate, trajectory.id, {includeConstraintFailures: true}) : null);
      const run = replayed.get(trajectory.id);
      const findings = diagnostic.stepId ? [diagnostic.stepId] : ids([
        ...list(run?.expectations?.checks).filter(item => !item.passed).map(item => item.stepId),
        ...list(run?.steps).filter(item => item.status === 'blocked' || item.error).map(item => item.id),
      ]);
      if (findings.length) {
        for (const stepId of findings) {
          const index = list(trajectory.steps).findIndex(item => item.id === stepId);
          const declared = trajectory.steps[index];
          const observed = run?.steps.find(item => item.id === stepId);
          const assertion = run?.expectations?.checks.find(item => item.stepId === stepId) ?? diagnostic.expectation;
          const reasons = list(observed?.reasonCodes);
          // Initial-state validation names its violated invariants in diagnostics before the step body runs.
          const initialConstraintIds = reasons.includes('INITIAL_STATE_INVALID') ? list(observed?.diagnostics)
            .filter(({code, objectId}) => code === 'INITIAL_CONSTRAINT_VIOLATION' && owners.get(objectId)?.kind === 'invariant')
            .map(({objectId}) => objectId) : [];
          const violatedConstraintIds = ids([...initialConstraintIds, ...list(observed?.violatedConstraintIds)]);
          const classification = violatedConstraintIds.length ? 'invariant' : reasons.includes('ROLE_DENIED') ? 'permission' : kind;
          add(`${trajectory.id}/${stepId}`, {
            kind: classification, trajectoryId: trajectory.id, violatedObjectId: stepId, violatedConstraintIds,
            blockedByInitialConstraint: initialConstraintIds.length > 0,
            touchedActionIds: ids([declared?.actionId]), culpritUnitIds: ids([owners.get(declared?.queryId)?.unitId]),
            steps: index < 0 ? [] : list(run?.steps).slice(0, index + 1).map(traceStep),
            initialState: run?.steps[0]?.before ?? null,
            expected: declared?.expect ?? assertion?.expected ?? null,
            actual: observed || assertion ? {status: observed?.status ?? assertion?.actualStatus ?? null,
              before: observed?.before ?? null, after: observed?.after ?? null, rows: observed?.rows ?? null,
              reasonCodes: reasons, assertions: list(assertion?.assertions), matchedRow: assertion?.matchedRow ?? null,
              unchanged: assertion?.unchanged ?? null, matchedNotices: assertion?.matchedNotices ?? null} : null,
          }, diagnostic);
        }
        continue;
      }
    }
    const violatedObjectId = nativeObjectId(space, draft, diagnostic);
    const touchedActionIds = ids([diagnostic.actionId,
      owners.get(violatedObjectId)?.kind === 'action' ? violatedObjectId : null]);
    add(`${kind}/${violatedObjectId ?? diagnostic.path ?? ''}/${diagnostic.code}`,
      {kind, violatedObjectId, touchedActionIds, trajectoryId: trajectory?.id}, diagnostic);
  }
  return [...groups.values()].map(details => makeTrace(details, owners));
}

function checkScopedPatch(beforeSpace, space, scope) {
  const changes = (before, after) => {
    const prior = new Map(list(before).map(item => [item.id, canonicalHash(item)]));
    return list(after).filter(item => prior.get(item.id) !== canonicalHash(item));
  };
  const before = beforeSpace.base?.model, after = space.base?.model;
  const domainUpdates = {actions: changes(before?.actions, after?.actions), queries: changes(before?.queries, after?.queries)};
  const propertyUpdates = {invariants: changes(beforeSpace.constraints, space.constraints),
    modelConstraints: changes(before?.constraints, after?.constraints), scenarios: changes(beforeSpace.trajectories, space.trajectories)};
  const reconstructed = applyScopedDomainPatch({beforeSpace, scope, domainUpdates, propertyUpdates});
  if (canonicalHash(reconstructed) !== canonicalHash(space)) {
    throw workflowError('WORKFLOW_SCOPE_OUTSIDE', 'The candidate differs from the patch allowed by the writable scope.');
  }
  return {diffHash: canonicalHash({domainUpdates, propertyUpdates})};
}

function scopedAdmissionContext(input) {
  if (input == null) return null;
  return {budgets: {...ADMISSION_BUDGETS, ...input.budgets}, previousQueryIds: ids([...input.previousQueryIds]).sort(),
    previousConstraintIds: ids([...input.previousConstraintIds]).sort(), sharedFields: ids([...input.sharedFields]).sort()};
}

function runAdapter(checker, index, context, names) {
  const fallback = `extra-checker.${index + 1}`;
  try {
    const checked = checker(structuredClone(context));
    if (checked instanceof Promise) checked.catch(() => {});
    canonicalHash(checked);
    if (typeof checked?.name !== 'string' || !checked.name.length || names.has(checked.name)
      || !['passed', 'failed'].includes(checked.status)
      || (checked.diagnostics ?? []).some(item => typeof item?.code !== 'string' || typeof item?.message !== 'string')
      || (checked.counterexamples ?? []).some(item => !KINDS.has(item?.kind))) {
      throw new Error('The adapter must return a unique name, a passed or failed status, and valid traces and diagnostics.');
    }
    const diagnostics = list(checked.diagnostics);
    const counterexamples = list(checked.counterexamples);
    const failed = checked.status === 'failed' || counterexamples.length || diagnostics.some(item => item.severity !== 'warning');
    return {name: checked.name, status: failed ? 'failed' : 'passed', diagnostics: failed && !diagnostics.length
      ? [issue('WORKFLOW_FORMAL_CHECKER_FAILED', `Verification adapter ${checked.name} reported a failure.`)] : diagnostics,
    counterexamples};
  } catch (error) {
    return {name: fallback, status: 'failed', diagnostics: [issue('WORKFLOW_FORMAL_CHECKER_ERROR', String(error?.message ?? error))],
      counterexamples: []};
  }
}

/** Issue a receipt for the native finite checks and any trusted synchronous adapters. */
export function verifyFormalCandidate({space = null, draft = null, declarations = null, domainUnits = [], propertyUnits = [],
  validationPolicy, extraCheckers = [], specification = null, evidence = null, sourceBundleHash = null,
  workingHash = null, beforeSpace = null, scope = null, proposal = null, admissionContext = null, canonicalNarrative = false,
  narrativeGate = 'strict'} = {}) {
  const narrativeGateMode = normalizeNarrativeGate(narrativeGate);
  const policy = resolveValidationPolicy(validationPolicy);
  const validation = validateWorkflowSpecification({space, specification, ...policy});
  const checks = [...validation.checks];
  const diagnostics = json(validation.diagnostics);
  const add = (name, execute) => {
    try { checks.push({name, status: 'passed', evidence: execute()}); }
    catch (error) {
      const issues = json(errorDiagnostics(error));
      checks.push({name, status: 'failed', diagnostics: issues});
      diagnostics.push(...issues.map(item => ({...item, check: name})));
    }
  };
  let narrativeWarnings = [];
  if (requiresCanonicalNarrative(draft, canonicalNarrative)) {
    // Structural, schema, compile, invariant and finite-scenario checks below stay
    // fully blocking in both modes; only the natural-language narrative codes relax.
    const narrative = partitionCanonicalNarrativeDiagnostics(checkCanonicalNarrative(draft), {narrativeGate: narrativeGateMode});
    narrativeWarnings = narrative.warnings;
    if (narrative.blocking.length) add('draft-narrative', () => {
      throw workflowError('DRAFT_SCHEMA_INVALID', 'The generated draft failed its English narrative check.', narrative.blocking);
    });
    else checks.push({name: 'draft-narrative', status: 'passed',
      evidence: {clauseCount: list(draft?.clauses).length, narrativeWarnings: narrativeWarnings.length}});
  }
  let nativeAdmission = null, scopeDiffHash = null;
  if (space === null) add('candidate-space', () => {throw new Error('A native candidate Space is required.');});
  if (scope !== null || proposal !== null) add('scoped-feedback', () => {
    if (!beforeSpace || !space || !scope) throw new Error('Scoped verification requires the baseline, candidate and writable scope.');
    const result = proposal ? checkFeedbackCandidate(beforeSpace, space, scope, proposal) : checkScopedPatch(beforeSpace, space, scope);
    scopeDiffHash = result.diffHash;
    return result;
  });
  if (admissionContext !== null) add('scoped-admission', () => {
    nativeAdmission = scopedAdmissionContext(admissionContext);
    return gateCandidate(space, {budgets: nativeAdmission.budgets, previousQueryIds: new Set(nativeAdmission.previousQueryIds),
      previousConstraintIds: new Set(nativeAdmission.previousConstraintIds), sharedFields: new Set(nativeAdmission.sharedFields)});
  });
  const spacePassed = checks.some(check => check.name === 'space' && check.status === 'passed');
  let candidate = null;
  if (!validation.ok && space?.proposedAssignment && diagnostics.some(item => item.trajectoryId
    || item.code === 'WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED' && item.check === 'trajectory-expectations')) {
    // The native Space check can reject a declared trace before attaching replay evidence.
    try { candidate = workflowProposedCandidate(space); } catch { /* Native diagnostics retain the materialization failure. */ }
  }
  const spaceHash = validation.identity.spaceHash ?? null;
  const specificationHash = validation.identity.specificationHash ?? hash(candidate?.specification);
  const owners = indexSpecObjects({space: spacePassed ? space : null, draft, declarations,
    units: [...domainUnits, ...propertyUnits]});
  const failedChecks = new Set(checks.filter(check => check.status === 'failed').map(check => check.name));
  const failures = diagnostics.filter(item => failedChecks.has(item.check));
  const trajectoryCheck = checks.find(check => check.name === 'trajectory-expectations');
  const counterexamples = nativeCounterexamples({space, draft, candidate, diagnostics: failures, owners, trajectoryCheck});
  if (failedChecks.size && !counterexamples.length) {
    counterexamples.push(makeTrace({kind: 'schema', diagnostics: failures}, owners));
  }
  const names = new Set(checks.map(check => check.name));
  for (const [index, checker] of extraCheckers.entries()) {
    const checked = runAdapter(checker, index, {space, specification: validation.specification ?? candidate?.specification ?? null,
      validation, spaceHash, specificationHash}, names);
    const issues = checked.diagnostics.map(item => ({...item, check: checked.name}));
    checks.push({name: checked.name, status: checked.status, diagnostics: issues});
    diagnostics.push(...issues);
    names.add(checked.name);
    counterexamples.push(...checked.counterexamples.map(item => makeTrace(item, owners)));
    if (checked.status === 'failed' && !checked.counterexamples.length) {
      counterexamples.push(makeTrace({kind: 'schema', diagnostics: issues}, owners));
    }
  }
  const ok = validation.ok && checks.every(check => check.status !== 'failed');
  const receipt = {schema: FORMAL_VERIFICATION_RECEIPT_SCHEMA, ok, spaceHash, specificationHash,
    validationPolicyHash: canonicalHash(policy), draftHash: hash(draft), declarationsHash: hash(declarations),
    domainUnitsHash: canonicalHash(domainUnits), propertyUnitsHash: canonicalHash(propertyUnits),
    evidenceHash: hash(evidence), sourceBundleHash, workingHash, beforeSpaceHash: hash(beforeSpace), scopeDiffHash,
    scopeHash: hash(scope && json(scope.workset ?? scope.target ?? scope)), proposalHash: hash(proposal),
    admissionContextHash: hash(nativeAdmission), checks: checks.map(({name, status}) => ({name, status})),
    nativeChecksHash: canonicalHash(validation.checks), diagnosticsHash: canonicalHash(diagnostics), counterexamplesHash: canonicalHash(counterexamples)};
  return {ok, spaceHash, specificationHash, checks, diagnostics, counterexamples, validation, receipt,
    ...(narrativeWarnings.length ? {narrativeWarnings} : {}),
    receiptHash: canonicalHash(receipt)};
}

function selectObjects(record, selected, selectedSteps) {
  const out = {};
  for (const section of REPAIR_SECTIONS) {
    const entries = list(record?.[section]);
    out[section] = section === 'scenarios' ? entries.flatMap(scenario => {
      const steps = list(scenario.steps).filter(step => selectedSteps.has(step.id));
      return steps.length || selected.has(scenario.id) ? [{...scenario, steps}] : [];
    }) : entries.filter(object => selected.has(object.id));
  }
  return out;
}

function flatNodes(unit, objects) {
  const chosen = new Set([...objects.actions.flatMap(object => flatExpressionNodes({kind: 'action', object, unit})),
    ...objects.invariants.flatMap(object => flatExpressionNodes({kind: 'invariant', object, unit}))]);
  return list(unit.nodes).filter(node => chosen.has(node));
}

function linkedEvidence(evidence, obligationLedger, selected, plannedClauseIds) {
  const entries = Array.isArray(obligationLedger) ? obligationLedger : list(obligationLedger?.obligations);
  const objectLinks = item => ids([item.targetId, ...list(item.linkedIds), ...list(item.objectIds),
    ...list(item.objectRefs).map(ref => ref?.objectId ?? ref?.id ?? ref)]);
  const directlyLinked = item => selected.has(item.id) || selected.has(item.obligationId)
    || objectLinks(item).some(id => selected.has(id));
  const linkedClauses = new Set(entries.filter(directlyLinked).flatMap(item => list(item.clauseIds)));
  const unrelatedClauses = new Set(entries.filter(item => objectLinks(item).length && !directlyLinked(item))
    .flatMap(item => list(item.clauseIds)).filter(id => !linkedClauses.has(id)));
  const obligations = entries.filter(item => {
    if (directlyLinked(item)) return true;
    return !objectLinks(item).length && list(item.clauseIds).some(id => plannedClauseIds.has(id) && !unrelatedClauses.has(id));
  });
  const clauseIds = new Set(obligations.flatMap(item => list(item.clauseIds)).filter(id => !unrelatedClauses.has(id)));
  if (!obligations.some(directlyLinked)) {
    for (const id of plannedClauseIds) if (!unrelatedClauses.has(id)) clauseIds.add(id);
  }
  const quotes = obligations.map(item => item.sourceQuote).filter(quote => quote && typeof quote === 'object');
  const directQuotes = obligations.filter(directlyLinked).map(item => item.sourceQuote)
    .filter(quote => quote && typeof quote === 'object');
  if (!evidence) return {obligations, evidence: {sources: [], clauses: [], interactionContext: []}};
  const directory = buildClauseDirectory(evidence);
  const quoteMatches = (quote, clause) => quote.sourceId === clause.sourceId && quote.start >= clause.start && quote.end <= clause.end;
  const selectedClauses = directory.filter(clause => clauseIds.has(clause.clauseId)
    || directQuotes.some(quote => quoteMatches(quote, clause))
    || !unrelatedClauses.has(clause.clauseId) && quotes.some(quote => quoteMatches(quote, clause)));
  return {obligations, evidence: sliceSourceClauses(evidence, selectedClauses.map(clause => clause.clauseId))};
}

/** Project the failed trace and its exact behavior objects, preserving original expression and source identities. */
export function sliceCounterexample({counterexample, draft = null, declarations = null, domainUnits = [], propertyUnits = [],
  obligationLedger = [], evidence = null} = {}) {
  const selected = new Set(ids([counterexample.violatedObjectId, ...counterexample.touchedActionIds,
    ...list(counterexample.violatedConstraintIds)]));
  const terminalStep = list(counterexample.steps).find(step => step.id === counterexample.violatedObjectId);
  if (terminalStep?.queryId) selected.add(terminalStep.queryId);
  const selectedSteps = new Set(ids([counterexample.violatedObjectId]));
  const units = [...domainUnits, ...propertyUnits].flatMap(unit => {
    if (!counterexample.culpritUnitIds.includes(unit.unitId)) return [];
    const objects = selectObjects(unit, selected, selectedSteps);
    return [{unitId: unit.unitId, schema: unit.schema ?? null, declarationsHash: unit.declarationsHash ?? null,
      ...objects, nodes: flatNodes(unit, objects)}];
  });
  const baseline = draft ?? declarations?.draft;
  const objects = selectObjects(baseline, selected, selectedSteps);
  if (baseline?.trajectory) objects.scenarios.push(...selectObjects({scenarios: [baseline.trajectory]}, selected, selectedSteps).scenarios);
  const plans = [...list(declarations?.units), ...list(declarations?.propertyUnits)];
  const plannedClauseIds = new Set(plans.filter(plan => counterexample.culpritUnitIds.includes(plan.id))
    .flatMap(plan => list(plan.clauseIds)));
  return structuredClone({counterexample, units, ...objects, ...linkedEvidence(evidence, obligationLedger, selected, plannedClauseIds)});
}
