// Explicit engineering attachments reuse the sealed authority without inference.
import {isSafeSpaceId} from '../schema.mjs';
import {hash} from '../requirements-release/contracts.mjs';
import {canonicalHash} from '../../identity.mjs';
import {workingIdentity} from './governance.mjs';
import {assertEvolution as assert,closed,same,requireEvolutionWorking,currentEvolutionSpace} from './evolution-candidate-store.mjs';
import {readApplicationEnvironmentAuthoringContext,prepareApplicationEnvironmentFromWorking,readPreparedApplicationEnvironmentContract,previewApplicationEnvironmentContract,adoptApplicationEnvironmentContract} from './application-environment-contract.mjs';
import {validateWorkflowSpecification} from '../agents/workflow/validation.mjs';
import {authorApplicationEnvironmentFromWorking} from './application-environment-authoring.mjs';

export const applicationEnvironmentIntent='application-environment';
const candidateIdFor=requestId=>'environment-'+canonicalHash(requestId).slice(0,24);
export function parseConversationEnvironment(body) {
  if(body.intent!==applicationEnvironmentIntent) {
    assert(!Object.hasOwn(body,'environmentContract'),'CONVERSATION_REQUEST_INVALID','Attach an engineering contract only to its explicit environment action.',{status:400});
    return null;
  }
  const replacement=body.environmentContract?.replaces;
  assert(closed(body,['requestId','intent','environmentContract'],['text','topic'])
    &&(closed(body.environmentContract,['expectedWorking'],['replaces'])||
      (closed(body.environmentContract,['expectedWorking','fromPrototype'],['replaces'])&&body.environmentContract.fromPrototype===true)||closed(body.environmentContract,['expectedWorking','contract','provenance'],['ioBasis','replaces']))
    &&(!Object.hasOwn(body.environmentContract,'replaces')||(closed(replacement,['sourceId','sourceHash'])&&isSafeSpaceId(replacement.sourceId)&&hash(replacement.sourceHash)))
    &&Buffer.byteLength(JSON.stringify(body.environmentContract))<=600*1024,
    'CONVERSATION_REQUEST_INVALID','Request an engineering proposal with the exact working identity, or attach one complete bounded engineering contract.',{status:400});
  return structuredClone(body.environmentContract);
}
// Engineering sources are checked by the native application contract validator.
// They are not new natural-language requirements. Prove the delta is exactly the
// sealed attachment, then validate the complete reviewed business specification.
export function verifyProcessAttachment(before,after,proposal,specification) {
  const expected=structuredClone(before);
  if(proposal.replaces){
    const {sourceId,sourceHash}=proposal.replaces;
    const source=before.sources.find(item=>item.id===sourceId);
    assert(source?.kind==='environment'&&canonicalHash(source)===sourceHash&&before.scope.environmentSourceIds?.includes(sourceId),
      'APPLICATION_ENVIRONMENT_REPLACEMENT_STALE','Review the selected application proposal again.');
    expected.scope.sourceIds=expected.scope.sourceIds.filter(id=>id!==sourceId);
    expected.scope.environmentSourceIds=expected.scope.environmentSourceIds.filter(id=>id!==sourceId);
  }
  const append=(id,document)=>{
    expected.sources.push({id,kind:'environment',text:JSON.stringify(document),clauseIds:[]});
    expected.scope.sourceIds.push(id);
    (expected.scope.environmentSourceIds??=[]).push(id);
  };
  append(`source.application-environment.${proposal.candidateId}`,proposal.contract);
  if(proposal.ioBasis)append(`source.application-io-basis.${proposal.candidateId}`,proposal.ioBasis);
  assert(same(expected,after),'APPLICATION_ENVIRONMENT_DELTA_INVALID','A local application proposal may only attach its verified engineering sources.');
  // This is an already reviewed release. Replay its sealed scenarios, including query results,
  // instead of demanding a second set of full-state expectations from the intake examples.
  // Materialization also lists historical engineering sources in model.sources.
  // Exclude only exact, hash-pinned application attachments from the business
  // replay. Keep every user source, including technical constraints, intact.
  const business=structuredClone(before), spec=structuredClone(specification);
  if(proposal.replaces){
    const pins=new Map(before.events.filter(event=>event.evolutionType==='application-environment')
      .flatMap(event=>event.changes??[]).filter(item=>['environment-source','environment-source-replacement'].includes(item.kind))
      .map(item=>[item.objectId,item.afterHash]));
    const attachments=new Set(before.sources.filter(source=>source.kind==='environment'&&pins.get(source.id)===canonicalHash(source)).map(source=>source.id));
    business.sources=business.sources.filter(item=>!attachments.has(item.id));
    business.scope.sourceIds=business.scope.sourceIds.filter(id=>!attachments.has(id));
    business.scope.environmentSourceIds=business.scope.environmentSourceIds.filter(id=>!attachments.has(id));
    spec.model.sources=spec.model.sources.filter(item=>!attachments.has(item.id));
  }
  const validation=validateWorkflowSpecification({space:business,specification:spec,
    requiredChecks:['space','admission','specification','semantic-plans','presentation-bindings','scenarios']});
  assert(validation.ok,'APPLICATION_ENVIRONMENT_WORKFLOW_INVALID','Review the failing business checks before preparing the application.',{diagnostics:validation.diagnostics});
  return {business:validation.identity,attachmentHash:canonicalHash(after),checks:validation.checks.map(({name,status})=>({name,status}))};
}

export async function proposeConversationEnvironment(projectDir,input,context={}) {
  const {fromPrototype,...environment}=input.environmentContract;
  const generated=fromPrototype===true ? await (await import('./direct-release-compiler.mjs')).proposeProcessEnvironment(projectDir,environment.expectedWorking,environment.replaces) :
    Object.hasOwn(environment,'contract')?null:await authorApplicationEnvironmentFromWorking(projectDir,environment,context);
  const request={candidateId:candidateIdFor(input.requestId),...environment,
    ...(generated?{contract:generated.contract,provenance:generated.provenance,...(generated.ioBasis?{ioBasis:generated.ioBasis}:{})}:{})};
  const prepared=prepareApplicationEnvironmentFromWorking(projectDir,request);
  const preview=previewApplicationEnvironmentContract(projectDir,{candidateId:request.candidateId,proposalHash:prepared.proposalHash,expectedWorking:request.expectedWorking});
  if(fromPrototype){
    const basis=readApplicationEnvironmentAuthoringContext(projectDir,request.expectedWorking,request.replaces);
    assert(basis.inputHash===generated.authoring.inputHash,'APPLICATION_ENVIRONMENT_BINDING_STALE','The reviewed scope changed during preparation.');
    generated.authoring.verification=verifyProcessAttachment(currentEvolutionSpace(projectDir,request.expectedWorking),preview.space,request,basis.specification);
  }
  return {space:preview.space,result:{proposal:{operation:applicationEnvironmentIntent,...request},proposalHash:prepared.proposalHash,
    expectedWorking:request.expectedWorking,changes:prepared.changes,
    generation:{workingRevision:request.expectedWorking.revision,workingHash:request.expectedWorking.hash},
    ...(generated?{authoring:generated.authoring}:{}),
    message:fromPrototype?'Review the local Web and SQLite proposal derived from the approved workflow.':generated?'The AI-decided complete application environment is ready for comparison and exact review.':'The explicit engineering contract is ready for comparison and exact review.',
    preview:{applyable:true,diff:[{summary:request.replaces?
      `Replace the explicitly pinned application environment source ${request.replaces.sourceId}; retain its original bytes in history.`:
      'Add the explicit application environment source.',changeId:'change.application-environment'},...(request.ioBasis?.choices??[]).map(choice=>({
      summary:`${choice.bindingId}: separately reviewed engineering choice. ${choice.rationale}`,
      changeId:`change.application-io-basis.${choice.bindingId}`}))]}}};
}
export function adoptConversationEnvironment(projectDir,{target,comparison,current,input,context}) {
  assert(context?.trustedUser===true,'EVOLUTION_HUMAN_REQUIRED','A trusted human adoption action is required.');
  const {proposal,proposalHash}=target.result;
  assert(proposal?.operation===applicationEnvironmentIntent&&comparison,'EVOLUTION_CANDIDATE_INVALID','The engineering comparison is missing.');
  const {operation,...request}=proposal;
  assert(request.candidateId===candidateIdFor(target.requestId),'EVOLUTION_CANDIDATE_INVALID','The candidate does not belong to this conversation turn.');
  const prior=current?.events.find(event=>event.kind==='space-evolution-adopted'&&event.requestId===input.requestId);
  if(!prior)requireEvolutionWorking(current,request.expectedWorking);
  const identity={candidateId:request.candidateId,proposalHash,expectedWorking:request.expectedWorking};
  const preview=prior?readPreparedApplicationEnvironmentContract(projectDir,identity):previewApplicationEnvironmentContract(projectDir,identity,{space:comparison.old});
  const {bindings,...publicRequest}=preview.request;
  assert(same(request,publicRequest)&&(prior?workingIdentity(comparison.new).hash===preview.afterHash:same(preview.space,comparison.new))
    &&same(target.result.changes,preview.changes)
    &&same(target.result.expectedWorking,request.expectedWorking),'EVOLUTION_CANDIDATE_INVALID','The engineering proposal or comparison differs from its sealed candidate.');
  requireEvolutionWorking(comparison.old,request.expectedWorking);
  if(!prior)assert(same(current,comparison.old),'EVOLUTION_CANDIDATE_INVALID','The comparison source differs from the working Space.');
  const result=adoptApplicationEnvironmentContract(projectDir,{candidateId:request.candidateId,proposalHash,expectedWorking:request.expectedWorking,
    reviewedChanges:input.reviewedChanges??[],requestId:input.requestId},{trustedUser:context.trustedUser});
  return {applied:true,working:workingIdentity(result.space),candidateId:target.requestId,replayed:result.replayed};
}
