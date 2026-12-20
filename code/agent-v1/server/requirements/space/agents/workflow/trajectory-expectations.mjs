import {canonicalHash} from '../../../identity-core.mjs';
import {buildInitialState,runTrajectory} from '../../projectors.mjs';

const issue=(code,message,extra={})=>({code,severity:'error',message,...extra});

export function hasSuccessfulActionExpectation(trajectory) {
  const steps = trajectory.steps ?? [];
  return steps.length > 0 && steps.every(step => step.expect?.status === 'allowed')
    && steps.some(step => (step.kind ?? 'action') === 'action' && Object.keys(step.expect?.state ?? {}).length > 0);
}

/** Finite model-authored assertions; this does not create independent acceptance authority. */
export function checkWorkflowTrajectoryExpectations(space,candidate) {
  const diagnostics=[],trajectories=[];
  const defaults=buildInitialState(space,candidate);
  let successfulDefaultPath=false;
  for(const [index,trajectory] of (space.trajectories??[]).entries()) {
    const path=`/trajectories/${index}`,run=runTrajectory(space,candidate,trajectory.id);
    const applicable=run.applicability?.status==='applicable';
    trajectories.push({trajectoryId:trajectory.id,trajectoryHash:canonicalHash(trajectory),
      applicable,expectations:run.expectations??null,executions:run.executions,error:run.error??null});
    if(run.error)diagnostics.push(issue('WORKFLOW_TRAJECTORY_EXECUTION_FAILED',
      'The proposed candidate trajectory could not execute.',{path,trajectoryId:trajectory.id}));
    for(const [stepIndex,step] of (trajectory.steps??[]).entries()) {
      const at=`${path}/steps/${stepIndex}/expect`,details={path:at,trajectoryId:trajectory.id,stepId:step.id};
      if(!['allowed','denied'].includes(step.expect?.status))diagnostics.push(issue('WORKFLOW_TRAJECTORY_EXPECTATION_REQUIRED',
        'Every generated trajectory step needs an explicit allowed or denied expected outcome.',details));
      if(step.expect?.status==='denied' && step.expect.worldUnchanged!==true)diagnostics.push(issue('WORKFLOW_TRAJECTORY_DENIAL_UNCHANGED_REQUIRED',
        'A negative trajectory step must explicitly expect the world to remain unchanged.',details));
    }
    if(!applicable && !run.error)continue;
    if(run.expectations?.status!=='passed')diagnostics.push(issue('WORKFLOW_TRAJECTORY_EXPECTATION_FAILED',
      'The proposed candidate must meet all declared finite expectations.',{path,trajectoryId:trajectory.id}));
    const fromDefaults=canonicalHash(buildInitialState(space,candidate,trajectory))===canonicalHash(defaults);
    if(applicable && !run.error && fromDefaults && hasSuccessfulActionExpectation(trajectory)
      && run.steps.every(step=>step.status==='allowed') && run.expectations?.status==='passed') {
      successfulDefaultPath=true;
    }
  }
  if(!successfulDefaultPath)diagnostics.push(issue('WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED',
    'Declare at least one successful action trajectory from native defaults with an explicit persistent-state expectation; all-denied or seeded-only examples are insufficient.',
    {path:'/trajectories'}));
  return {status:diagnostics.length?'failed':'passed',diagnostics,evidence:{
    kind:'model-authored-finite-trajectories',spaceHash:canonicalHash(space),
    nativeCandidateSpecificationHash:canonicalHash(candidate.specification),candidateId:candidate.id,
    candidateKey:candidate.key,assignment:structuredClone(candidate.assignment),trajectories,
  }};
}
