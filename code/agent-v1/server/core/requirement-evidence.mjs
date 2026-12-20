import {readReleasedExpectations} from '../requirements/space/hci/release-workbench.mjs';
import {compareExpectation, observationSummary} from '../requirements/space/hci/expectation-evidence.mjs';
import {canonicalHash} from '../requirements/identity.mjs';

const list = value => Array.isArray(value) ? value : [];
const verdict = (status, reason) => ({status, reasons:[reason]});
const stale = () => verdict('stale', 'VERSION_CHANGED');
const inactive = () => verdict('not_applicable', 'CONDITION_FALSE');

// Only a trusted external runner may supply this receipt. No release or model request accepts one.
export function externalVerdict({basis, binding, receipt, current, applicable}) {
  if (!current) return stale();
  if (!applicable) return inactive();
  if (!receipt) return verdict('missing', 'EXTERNAL_TEST_MISSING');
  for (const key of ['projectId','runId','attempt','baselineId','releaseHash','inputHash','planHash','revision','buildHash','scenarioId','stepId','basisHash']) {
    if (!binding[key] || !receipt.binding?.[key]) return verdict('missing', 'BINDING_MISSING');
    if (receipt.binding[key] !== binding[key]) return stale();
  }
  if (!receipt.caseHash) return compareExpectation({basis, observation:receipt.observation, current, applicable});
  // A separately frozen assertion can support this step only when its operation,
  // actors and declared business expectation agree. Preserve the review origin.
  if (receipt.operationId !== basis.operationId || canonicalHash(receipt.actorRoles) !== canonicalHash(basis.actorRoles ?? null) ||
      canonicalHash(receipt.expected) !== canonicalHash(basis.expected ?? null)) return verdict('failed','EXTERNAL_CASE_MISMATCH');
  const compared = compareExpectation({basis:{...basis,origin:'external_frozen'},observation:receipt.observation,current,applicable});
  return {...compared,observation:observationSummary(receipt.observation),httpStatus:receipt.httpStatus,
    origin:'external_frozen',caseHash:receipt.caseHash,reportHash:receipt.reportHash,recordedAt:receipt.recordedAt};
}

function specificationReplay({row, report, checks, current}) {
  if (!current || (report && !checks)) return stale();
  if (!row.applicable) return inactive();
  const checkId = `rdl-scenario:${row.scenarioId}`;
  const entries = list(report?.stepObservations).filter(item => item.scenarioId === row.scenarioId &&
    item.stepId === row.stepId && item.checkId === checkId);
  const check = list(checks?.checks).find(item => item.id === checkId);
  if (entries.length !== 1 || !check) return verdict('missing', 'STEP_OBSERVATION_MISSING');
  const [item] = entries;
  const observation = observationSummary(item);
  const reasons = [...list(item.reasons)];
  if (item.operationId !== row.basis.operationId || canonicalHash(item.actorRoles ?? null) !== canonicalHash(row.replayRoles)) reasons.push('STEP_IDENTITY_MISMATCH');
  const complete = item.compared && item.beforeHash && item.afterHash && item.status && Array.isArray(item.actorRoles);
  if (!reasons.length && !complete) return verdict('missing','COMPARISON_INCOMPLETE');
  return {status:reasons.length ? 'failed' : 'passed', reasons, observation, checkId, reportHash:checks.reportHash};
}

export function projectRequirementEvidence({directory, bundle, plan, execution, report, projectId = null, published = null, external = null}) {
  if (!bundle || bundle.hash !== plan.source.releaseHash || bundle.confirmation.id !== plan.source.baselineId) return [];
  let metadata, reason = 'REVIEW_MISSING';
  try { metadata = readReleasedExpectations(directory, bundle); }
  catch { reason = 'REVIEW_UNVERIFIED'; }
  const current = plan.current;
  const fallback = () => list(bundle.handoff.specification.scenarios).flatMap(scenario => scenario.steps.map(step => ({
    scenarioId:scenario.id, stepId:step.id, applicable:true, reviewable:false, replayRoles:step.actorRoles ?? null,
    basis:{origin:'unknown', operationId:step.actionId ?? step.queryId, links:[], expected:null}, prototype:verdict('missing',reason)})));
  return (metadata?.review.rows ?? fallback()).map(row => {
    const tasks = plan.nodes.filter(node => node.requirementObjectIds.includes(row.basis.operationId) ||
      node.checkIds.includes(`rdl-scenario:${row.scenarioId}`) || node.id === 'development.publication')
      .map(node => ({id:node.id, kind:node.kind, status:node.status, artifactIds:node.outputs.map(output => output.id)}));
    const linked = published && published.revision === execution.publication?.revision && published.buildHash === execution.publication?.buildHash;
    const binding = {...plan.source, projectId, runId:linked ? published.runId : null, attempt:linked ? published.attempt : null, workingHash:bundle.confirmation.workingHash, planHash:plan.planHash,
      stepId:row.stepId, scenarioId:row.scenarioId, basisHash:metadata?.review.basisHash ?? null,
      contractHash:metadata?.contractHash ?? null, reviewHash:metadata?.hash ?? null,
      revision:execution.publication?.revision ?? null, buildHash:execution.publication?.buildHash ?? null};
    const prototype = current ? row.prototype : {...stale(), previousStatus:row.prototype.status, observation:row.prototype.observation};
    const receipts = list(external?.rows).filter(item=>item.binding.stepId === row.stepId && item.binding.scenarioId === row.scenarioId);
    return {...row, binding, tasks, prototype,
      generated:specificationReplay({row, report, checks:execution.checks, current}),
      external:externalVerdict({basis:row.basis, binding, current, applicable:row.applicable,receipt:receipts.length === 1 ? receipts[0] : null})};
  });
}
