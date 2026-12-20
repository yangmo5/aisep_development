// Deterministic native checks. Model review and implementation measurements
// remain separate evidence and never follow from a static compilation pass.
import {canonicalHash} from '../../../identity-core.mjs';
import {compileRequirementSpecification} from '../../../specification.mjs';
import {validateSemanticPlans} from '../../../semantic-plan.mjs';
import {validatePresentationBindings} from '../../../presentation-bindings.mjs';
import {compileQualityMeasurements} from '../../../quality-measurement.mjs';
import {simulateRequirementSpecification} from '../../../scenario-v2.mjs';
import {simulateRequirementModel} from '../../../simulator.mjs';
import {validateCompiledSpace} from '../../drafting/draft-gate.mjs';
import {gateCandidate} from '../../incremental-composition/gate.mjs';
import {materializeCandidate, resolveProposedAssignment} from '../../materialize.mjs';
import {checkWorkflowTrajectoryExpectations} from './trajectory-expectations.mjs';

export const WORKFLOW_VALIDATION_SCHEMA = 'aisep-requirements-workflow-validation/1';
const ADMISSION_BUDGETS = Object.freeze({maxCandidates: 4096, maxMaterializations: 4096,
  maxClosureChecks: 1_000_000, maxTrajectorySteps: 65_536});
const list = value => Array.isArray(value) ? value : [];
const issue = (code, message, extra = {}) => ({code, severity: 'error', message, ...extra});
const errorsOf = error => {
  const diagnostic = error.composition?.diagnostic;
  return list(error.diagnostics).length ? error.diagnostics : list(diagnostic?.diagnostics).length
    ? diagnostic.diagnostics : [diagnostic ?? issue(error.code ?? 'WORKFLOW_NATIVE_CHECK_FAILED', String(error.message ?? error))];
};

/** Resolve only the declared proposed assignment; never choose a domain member. */
export function workflowProposedCandidate(space) {
  if (!space?.proposedAssignment) throw Object.assign(new Error('A complete explicit proposed assignment is required.'),
    {code: 'WORKFLOW_PROPOSED_ASSIGNMENT_REQUIRED'});
  const assignment = resolveProposedAssignment(space);
  if (assignment === null) throw Object.assign(new Error('The explicit proposed assignment cannot be resolved.'),
    {code: 'WORKFLOW_PROPOSED_ASSIGNMENT_REQUIRED'});
  const candidate = materializeCandidate(space, assignment);
  if (!candidate.valid) throw Object.assign(new Error('The actual proposed candidate is invalid.'),
    {code: 'WORKFLOW_PROPOSED_CANDIDATE_INVALID', diagnostics: candidate.diagnostics});
  return candidate;
}

/** Checks native declarations and finite expectations without accepting a version. */
export function validateWorkflowSpecification({space = null, specification = null, requiredChecks = [],requireTrajectoryExpectations=false} = {}) {
  const checks = [], diagnostics = [], identity = {specificationHash: null};
  let candidate = null, composed = specification, compiled = null;
  const add = (name, status, details = {}) => {
    const entry = {name, status, ...details}; checks.push(entry);
    diagnostics.push(...list(details.diagnostics).map(diagnostic => ({...diagnostic, check: name})));
    return entry;
  };
  const run = (name, execute) => {
    try { return execute(); } catch (error) {
      return add(name, 'failed', {diagnostics: errorsOf(error)});
    }
  };
  if (space !== null) run('space', () => {
    identity.spaceHash = canonicalHash(space);
    // Require the proposed assignment before a compatibility gate can select its
    // historical first-candidate fallback.
    if (!space.proposedAssignment) {
      add('space', 'failed', {diagnostics: [issue('WORKFLOW_PROPOSED_ASSIGNMENT_REQUIRED', 'A complete explicit proposed assignment is required.')]});
      return;
    }
    const checked = validateCompiledSpace(space);
    add('space', checked.ok ? 'passed' : 'failed', {diagnostics: checked.diagnostics,
      evidence: {candidates: checked.candidates, warnings: checked.warnings ?? []}});
    if (!checked.ok) return;
    run('admission', () => {
      const evidence = gateCandidate(space, {budgets: ADMISSION_BUDGETS,
        previousQueryIds: new Set(), previousConstraintIds: new Set(), sharedFields: new Set()});
      candidate = workflowProposedCandidate(space);
      add('admission', 'passed', {evidence});
    });
  });
  if (space === null) add('space', 'not-applicable');
  if (!checks.some(check => check.name === 'admission')) add('admission', space === null ? 'not-applicable' : 'deferred');
  if(requireTrajectoryExpectations) {
    if(candidate)run('trajectory-expectations',()=>{
      const result=checkWorkflowTrajectoryExpectations(space,candidate);
      result.evidence.specificationHash=canonicalHash(specification??candidate.specification);
      add('trajectory-expectations',result.status,{diagnostics:result.diagnostics,evidence:result.evidence});
    });
    else add('trajectory-expectations','failed',{diagnostics:[issue('WORKFLOW_TRAJECTORY_CANDIDATE_REQUIRED',
      'Explicit trajectory expectations require a valid proposed native candidate.')]});
  }
  if (composed === null && candidate) composed = candidate.specification;
  if (composed !== null) run('specification', () => {
    identity.specificationHash = canonicalHash(composed);
    compiled = compileRequirementSpecification(composed);
    const mismatched = candidate && (canonicalHash(composed.model) !== canonicalHash(candidate.model)
      || canonicalHash(composed.queryModule) !== canonicalHash(candidate.queryModule));
    const nativeDiagnostics = [...compiled.diagnostics, ...list(compiled.readiness?.specification?.blockers)];
    if (mismatched) nativeDiagnostics.push(issue('WORKFLOW_SPECIFICATION_CANDIDATE_MISMATCH',
      'The supplied model and query module must match the actual proposed native candidate.'));
    add('specification', compiled.valid && compiled.readiness.specification.ready && !mismatched ? 'passed' : 'failed',
      {diagnostics: nativeDiagnostics, evidence: {nativeIdentity: compiled.identity, readiness: compiled.readiness.specification}});
  });
  else add('specification', 'failed', {diagnostics: [issue('WORKFLOW_SPECIFICATION_REQUIRED', 'A native specification or materializable proposed Space is required.')]});

  if (composed !== null) {
    run('semantic-plans', () => {
      const checked = validateSemanticPlans(composed, {
        ...(space?.sourceLedger ? {obligationIds: list(space.sourceLedger.obligations).map(item => item.id)} : {}),
      });
      add('semantic-plans', !checked.valid || !checked.ready ? 'failed'
        : list(composed.semanticPlans).length ? 'passed' : 'not-applicable', {diagnostics: checked.diagnostics});
    });
    run('presentation-bindings', () => {
      const checked = validatePresentationBindings(composed.presentationBindings, {specification: composed});
      add('presentation-bindings', checked.valid ? list(composed.presentationBindings).length ? 'passed' : 'not-applicable' : 'failed',
        {diagnostics: checked.diagnostics});
    });
    run('quality-contracts', () => {
      const checked = compileQualityMeasurements(composed.qualityMeasurements, {model: composed.model});
      const applicable = list(composed.model?.qualities).length > 0 || list(composed.qualityMeasurements).length > 0;
      add('quality-contracts', !checked.valid || applicable && !checked.complete ? 'failed' : applicable ? 'passed' : 'not-applicable',
        {diagnostics: [...checked.diagnostics, ...checked.gaps], evidence: checked.contract});
    });
    run('scenarios', () => {
      const mixed = list(composed.scenarios).length > 0, legacy = list(composed.model?.scenarios).length > 0;
      if (!mixed && !legacy) {
        add('scenarios', 'deferred', {diagnostics: [issue('WORKFLOW_INDEPENDENT_SCENARIOS_PENDING',
          'No independent native acceptance scenarios are declared; Space trajectories remain separate finite admission checks.', {severity: 'info'})]});
        return;
      }
      const evidence = mixed ? simulateRequirementSpecification(composed,
        compiled?.identity ? {specIdentity: compiled.identity} : {}) : simulateRequirementModel(composed.model);
      add('scenarios', evidence.passed ? 'passed' : 'failed', {evidence, diagnostics: [
        ...list(evidence.diagnostics), ...(!evidence.passed ? [issue('WORKFLOW_SCENARIO_FAILED',
          'Independent native scenario expectations did not pass.')] : []),
      ]});
    });
  }
  add('implementation-quality', list(composed?.model?.qualities).length ? 'deferred' : 'not-applicable',
    {evidence: 'No implementation measurement feed is consumed by this requirements adapter.'});
  if (!Array.isArray(requiredChecks) || requiredChecks.some(name => typeof name !== 'string')) {
    add('required-checks', 'failed', {diagnostics: [issue('WORKFLOW_REQUIRED_CHECKS_INVALID', 'requiredChecks must be an array of check names.')]});
  } else for (const name of [...new Set(requiredChecks)]) {
    if (!checks.some(check => check.name === name && check.status === 'passed')) {
      add('required-checks', 'failed', {diagnostics: [issue('WORKFLOW_REQUIRED_CHECK_UNSATISFIED',
        `Required check ${name} did not pass.`, {requiredCheck: name})]});
    }
  }
  return {schema: WORKFLOW_VALIDATION_SCHEMA, ok: checks.every(check => check.status !== 'failed'), identity,
    specification: identity.specificationHash === null ? null : structuredClone(composed),
    checks, diagnostics, qualityEvidence: 'pending-implementation'};
}
