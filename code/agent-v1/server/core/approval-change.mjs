import {adaptProcessSamples} from './process-sample-change.mjs';
// Local, version-pinned change to one annotated, inclusive approval threshold.
import {parseApprovalRequest,sameUnit} from '../../ui/shared/approval-request.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {executeRequirementAction} from '../requirements/simulator.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';
import {buildInitialState} from '../requirements/space/projectors.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {approvalBinding} from '../requirements/space/hci/record-board.mjs';
import {recordRulesFromCandidate} from '../requirements/space/hci/record-rules.mjs';
import {continueWorkingPrototypeTrial,readPrototypeTrial} from '../requirements/space/hci/prototype-trials.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
import {assertEvolution as assert,closed,currentEvolutionSpace,same} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {prepareStructuralEvolution,previewStructuralEvolution,adoptStructuralEvolution} from '../requirements/space/hci/structural-evolution.mjs';

const candidateOf=space=>chooseWorkingCandidate(buildCandidates(space),space);
const check=condition=>assert(condition,'APPROVAL_UNAVAILABLE','Use a supported threshold in the unit declared by the current submission.');

function exampleRunner(space,candidate,binding) {
  const {submit,rowsId,keyId,statusId,rule}=binding;
  const scenario=space.trajectories[0], step=scenario?.steps[0];
  const rules=recordRulesFromCandidate(candidate);
  check(rules.ok && step?.kind==='action' && step.actionId===submit.id && step.expect?.status==='allowed' &&
    step.actorRolesByAction==='auto' && submit.allowedRoles.length===1);
  const role=submit.allowedRoles[0];
  return quantity=>{
    const state=buildInitialState(space,candidate,scenario);
    const input={...step.input,[rule.quantityId]:quantity};
    const count=state[rowsId].length;
    const result=executeRequirementAction(candidate.model,{entityId:submit.entityId,actionId:submit.id,
      state,input,actorRoles:[role],recordRules:rules.rules},{previewActorId:`trial.actor.${role}`});
    const rows=result.state[rowsId], status=rows.at(-1)?.[statusId];
    assert(result.status==='allowed' && rows.length===count+1 && rows.at(-1)[keyId]!=null &&
      status===(quantity>=rule.threshold?rule.pending:rule.approved),'APPROVAL_EXAMPLE_FAILED',
      `Cannot submit ${quantity} units in the initial scenario. Check the quantity and available stock.`);
    return status;
  };
}

export function approvalChange(directory,body) {
  const {mode,working,selection,receipt,requestId}=body??{};
  check(['preview','adopt'].includes(mode) && closed(selection,['threshold','request'],['previous','unit','unitLabel']) &&
    same(parseApprovalRequest(selection.request),selection));
  const candidateId='approval-'+canonicalHash({selection,working}).slice(0,24);
  const adopt=()=>{
    const result=adoptStructuralEvolution(directory,{...receipt,expectedWorking:working,requestId},{trustedUser:true});
    return {revision:result.revision,replayed:result.replayed,proposalHash:result.proposalHash};
  };
  if(mode==='adopt') {
    assert(receipt?.candidateId===candidateId && typeof requestId==='string','EVOLUTION_CANDIDATE_INVALID','Review this change first.');
    if(readSpaceRecord(directory)?.space.events.some(e=>e.kind==='space-evolution-adopted' && e.requestId===requestId))return adopt();
  }
  const space=currentEvolutionSpace(directory,working), before=candidateOf(space);
  const trial=readPrototypeTrial(directory,{});
  const binding=before && approvalBinding(space,before);
  check(binding && trial.recordBoard?.approval && same(binding.rule,trial.recordBoard.approval));
  const {submit,rule,statusId}=binding, next=selection.threshold, prior=rule.threshold;
  check(sameUnit(rule,selection));
  assert(selection.previous===undefined || selection.previous===prior,'APPROVAL_BASE_MISMATCH',`The current threshold is ${prior} units.`);
  check(prior!==next);
  const action=space.base.model.actions.find(a=>a.id===submit.id);
  check(action && same(action.effects,submit.effects));
  const value=structuredClone(action);
  value.effects[0].value.right.items[0].fields[statusId].condition.right.value=next;
  const text=selection.request;
  const unit=rule.unit==='cent'?'CNY cents':'units';
  const interpretations=splitInputClauses(text).map(()=>({kind:'policy',objectRefs:[action.id],
    text:`Replace the ${prior} ${unit} approval threshold for new submissions. From ${next} ${unit} inclusive approval is required. Below ${next} ${unit} approval is automatic. Existing requests retain their state.`}));
  const change={id:'change.approval.threshold',kind:'action',objectId:action.id,expectedObjectHash:canonicalHash(action),value,
    provenance:{origin:'user-stated',basisType:'user-fact',rationale:`Change the inclusive approval threshold from ${prior} to ${next} ${unit} for new submissions.`,
      clauseIndexes:interpretations.map((_,i)=>i)}};
  const request={candidateId,expectedWorking:working,targets:[{kind:'action',id:action.id}],
    source:{text,interpretations},changes:[change]};
  const sampleEdits=adaptProcessSamples(space,request,[{id:submit.id,field:rule.quantityId,prior,threshold:next}]);
  // Adoption may only replay a previously prepared proposal. It never creates one.
  const {proposalHash}=mode==='preview'?prepareStructuralEvolution(directory,request):receipt;
  const preview=previewStructuralEvolution(directory,{candidateId,proposalHash,expectedWorking:working});
  assert(same(preview.request,request),'EVOLUTION_CANDIDATE_INVALID','The reviewed request changed.');
  assert(!preview.warnings?.length,'APPROVAL_BASELINE_CONFLICT','Resolve the existing scenario failures first.');
  const after=candidateOf(preview.space), proposed=after && approvalBinding(preview.space,after);
  check(proposed && same(proposed.rule,{...rule,threshold:next}));
  const left=exampleRunner(space,before,binding), right=exampleRunner(preview.space,after,proposed);
  const middle=rule.unit==='cent'?[Math.floor((prior+next)/2)]:[];
  const checks=[...new Set([prior-1,prior,next-1,next,...middle])].filter(n=>n>0).sort((a,b)=>a-b)
    .map(quantity=>({quantity,before:left(quantity),after:right(quantity)}));
  check(checks.some(c=>c.before!==c.after));
  continueWorkingPrototypeTrial(directory,preview.space);
  const review={candidateId,proposalHash,reviewedChanges:request.changes.map(c=>c.id)};
  if(mode==='preview'){
    // Use only amounts visible in this trial. Compare the two submission rules,
    // never the later status of a record that may already be paid or rejected.
    const board=trial.recordBoard;
    let impact;
    if(space.id==='space.llm.process' && board.rows.length){
      const changed=board.rows.filter(row=>{
        const value=row[rule.amountColumn];
        return Number.isSafeInteger(value) && value>=Math.min(prior,next) && value<Math.max(prior,next);
      });
      const examples=changed.slice(0,3).map(row=>{
        const quantity=row[rule.amountColumn];
        return {id:row[board.idColumn],quantity,before:left(quantity),after:right(quantity)};
      });
      impact={visible:board.rows.length,different:changed.length,examples};
    }
    return {working,receipt:review,prior,next,checks,...(impact?{impact}:{}),...(sampleEdits.length?{sampleEdits}:{}),scenarioId:space.trajectories[0].id};
  }
  assert(same(receipt,review),'EVOLUTION_CANDIDATE_INVALID','The reviewed proposal changed.');
  return adopt();
}
