import {clientInputs} from '../../calendar.mjs';
// Engineering contract adoption binds to reviewed native semantics. It does not
// create business operations, semantic mappings, suite outcomes or release pins.
import {canonicalHash} from '../../identity.mjs';
import {buildCandidates} from '../materialize.mjs';
import {validateSpace} from '../schema.mjs';
import {readSpaceRecord} from '../space-store.mjs';
import {workingIdentity} from './governance.mjs';
import {chooseWorkingCandidate} from './projection.mjs';
import {readReviewedSpecification,readReviewedReleaseContract} from './release-workbench.mjs';
import {releaseSourceLedger} from '../requirements-release/contracts.mjs';
import {fieldsSchema} from './application-environment-authoring.mjs';
import {refreshBusinessEvidence} from './prototype-trials.mjs';
import {validateApplicationIoBasis} from './application-io-basis.mjs';
import {validateApplicationSourceContract,selectsApplicationProfile} from '../../../engine2/application-profile.mjs';
import {assertEvolution as assert,closed,same,currentEvolutionSpace,prepareEvolutionCandidate,readEvolutionCandidate,previewEvolutionCandidate,adoptEvolutionCandidate} from './evolution-candidate-store.mjs';

const identities=objects=>objects.map(object=>({id:object.id,objectHash:canonicalHash(object)}));
function selectedApplicationSource(space) {
  const selected=space.sources.filter(source=>space.scope.sourceIds.includes(source.id)&&selectsApplicationProfile(source.text));
  assert(selected.length<=1,'APPLICATION_ENVIRONMENT_CONTRACT_INVALID','Select exactly one application profile source before preparing its replacement.');
  return selected[0];
}
function sourceSnapshot(source) {
  let contract;
  try {contract=JSON.parse(source.text);}catch {assert(false,'APPLICATION_ENVIRONMENT_CONTRACT_INVALID','The selected engineering source is not valid JSON.');}
  return {sourceId:source.id,sourceHash:canonicalHash(source),contract};
}
function replacementSource(space,replaces) {
  const selected=selectedApplicationSource(space);
  if(replaces===undefined) {
    assert(!selected,'APPLICATION_ENVIRONMENT_SOURCE_EXISTS','An application profile is already selected; explicitly pin its source identifier and hash to propose a replacement.');
    return null;
  }
  assert(closed(replaces,['sourceId','sourceHash'])&&selected&&replaces.sourceId===selected.id&&replaces.sourceHash===canonicalHash(selected),
    'APPLICATION_ENVIRONMENT_REPLACEMENT_STALE','Pin exactly the currently selected application source identifier and source hash.');
  return selected;
}
function nativeBindings(projectDir,space) {
  const candidate=chooseWorkingCandidate(buildCandidates(space),space);
  assert(candidate,'APPLICATION_ENVIRONMENT_BINDING_STALE','The native current candidate must be materializable.');
  const spec=readReviewedSpecification(projectDir,workingIdentity(space),candidate);
  const semantics={operations:[...identities(spec.model.actions).map(object=>({...object,kind:'command'})),
    ...identities(spec.queryModule?.queries??[]).map(object=>({...object,kind:'query'}))],
    entities:identities(spec.model.entities),presentationBindings:(spec.presentationBindings??[]).map(object=>({id:object.id,objectHash:canonicalHash(object),targetObjectId:object.targetObjectId}))};
  assert(semantics.operations.length>0&&semantics.presentationBindings.length>0&&(spec.semanticPlans??[]).length>0,
    'APPLICATION_ENVIRONMENT_BINDING_STALE','Review the complete native presentation and source mappings before preparing the application environment.');
  return {candidate,specification:spec,semantics,bindings:{operations:semantics.operations,presentationBindings:identities(spec.presentationBindings??[]),
    sourceMappings:identities(spec.semanticPlans),sourceLedgerHash:canonicalHash(space.sourceLedger)}};
}
// The authoring input is server-owned and tied to the same closure used by the
// sealed candidate. Source text remains verbatim data, never model authority.
export function readApplicationEnvironmentAuthoringContext(projectDir,expectedWorking,replaces) {
  const space=currentEvolutionSpace(projectDir,expectedWorking);
  const previous=replacementSource(space,replaces);
  const {candidate,specification,semantics,bindings}=nativeBindings(projectDir,space);
  const reviewedRelease=readReviewedReleaseContract(projectDir,workingIdentity(space),candidate);
  assert(reviewedRelease?.handoff?.sourceReview,'APPLICATION_ENVIRONMENT_BINDING_STALE','Capture the exact current source and semantic review before application authoring.');
  const input={working:structuredClone(expectedWorking),specification,semantics,bindings,
    sources:space.sources.filter(source=>space.scope.sourceIds.includes(source.id)),sourceLedger:space.sourceLedger,
    reviewedRelease,reviewedSourceLedger:releaseSourceLedger(space,reviewedRelease.handoff).ledger,
    ...(previous?{replacement:sourceSnapshot(previous)}:{})};
  return structuredClone({...input,inputHash:canonicalHash(input)});
}
function build(projectDir,space,request) {
  assert(closed(request,['candidateId','expectedWorking','contract','bindings','provenance'],['ioBasis','replaces'])&&Buffer.byteLength(JSON.stringify(request))<=600*1024,
    'EVOLUTION_REQUEST_INVALID','Use the closed bounded environment request.');
  const previous=replacementSource(space,request.replaces);
  const {semantics,bindings}=nativeBindings(projectDir,space);
  assert(closed(request.bindings,['operations','presentationBindings','sourceMappings','sourceLedgerHash'])&&same(bindings,request.bindings),
    'APPLICATION_ENVIRONMENT_BINDING_STALE','Bind exactly the current native operation, presentation, source mapping and ledger identities.');
  const checked=validateApplicationSourceContract(request.contract,semantics);
  assert(checked.valid,'APPLICATION_ENVIRONMENT_CONTRACT_INVALID','The complete application contract differs from the adopted native scope.',{diagnostics:checked.issues});
  // Replacement must retain the separately reviewed source and business-access
  // closure even when the new contract needs no classification engineering IO.
  const reviewed=previous||request.ioBasis||request.contract.ioBindings?.some(binding=>binding.kind==='classification')?
    readApplicationEnvironmentAuthoringContext(projectDir,request.expectedWorking,request.replaces):null;
  if(request.ioBasis||request.contract.ioBindings?.some(binding=>binding.kind==='classification'))
    validateApplicationIoBasis(reviewed,request.contract,request.ioBasis);
  const provenance=request.provenance;
  assert(closed(provenance,['origin','basisType','rationale'])&&['ai-decided','user-stated'].includes(provenance.origin)
    &&provenance.basisType==='engineering-choice'&&typeof provenance.rationale==='string'&&provenance.rationale.trim().length>0&&provenance.rationale.length<=2000,
    'EVOLUTION_PROVENANCE_INVALID','The environment is an explicit engineering choice with retained origin and rationale.');
  const next=structuredClone(space),sourceId=`source.application-environment.${request.candidateId}`;
  assert(!next.sources.some(source=>source.id===sourceId),'APPLICATION_ENVIRONMENT_SOURCE_EXISTS','The candidate source identifier is already used.');
  const source={id:sourceId,kind:'environment',text:JSON.stringify(request.contract),clauseIds:[]};
  if(previous) {
    next.scope.sourceIds=next.scope.sourceIds.filter(id=>id!==previous.id);
    next.scope.environmentSourceIds=(next.scope.environmentSourceIds??[]).filter(id=>id!==previous.id);
  }
  next.sources.push(source);next.scope.sourceIds.push(sourceId);
  next.scope.environmentSourceIds=[...(next.scope.environmentSourceIds??[]),sourceId];
  const changes=[{id:'change.application-environment',kind:previous?'environment-source-replacement':'environment-source',objectId:sourceId,
    beforeHash:previous?canonicalHash(previous):null,afterHash:canonicalHash(source),bindingsHash:canonicalHash(bindings),provenance:structuredClone(provenance),
    ...(previous?{before:sourceSnapshot(previous),after:sourceSnapshot(source),reviewedInputHash:reviewed.inputHash}:{})}];
  if(request.ioBasis){
    const basisId=`source.application-io-basis.${request.candidateId}`;
    assert(!next.sources.some(source=>source.id===basisId),'APPLICATION_ENVIRONMENT_SOURCE_EXISTS','The IO engineering basis source identifier is already used.');
    const basisSource={id:basisId,kind:'environment',text:JSON.stringify(request.ioBasis),clauseIds:[]};
    next.sources.push(basisSource);next.scope.sourceIds.push(basisId);next.scope.environmentSourceIds.push(basisId);
    for(const choice of request.ioBasis.choices)changes.push({id:`change.application-io-basis.${choice.bindingId}`,kind:'application-io-engineering-choice',
      objectId:choice.bindingId,beforeHash:null,afterHash:canonicalHash(choice),bindingsHash:canonicalHash(bindings),sourceId:basisId,
      provenance:{origin:'ai-decided',basisType:'engineering-choice',rationale:choice.rationale}});
  }
  const valid=validateSpace(next);
  assert(valid.valid,'APPLICATION_ENVIRONMENT_CONTRACT_INVALID','The environment source must preserve native Space validity.',{diagnostics:valid.diagnostics});
  return {space:next,changes};
}
export function prepareApplicationEnvironmentContract(projectDir,request) {
  return prepareEvolutionCandidate(projectDir,'application-environment',request,(space,request)=>build(projectDir,space,request));
}
export function adoptApplicationEnvironmentContract(projectDir,body,options) {
  const result=adoptEvolutionCandidate(projectDir,'application-environment',body,options,(space,request)=>build(projectDir,space,request));
  // This advances the working revision even when only the engineering
  // contract changed. Execute for that exact revision, never copy a verdict.
  if(!result.replayed)refreshBusinessEvidence(projectDir);
  return result;
}

// Public preparation never accepts client-authored native bindings or authority.
export function prepareApplicationEnvironmentFromWorking(projectDir,request) {
  assert(closed(request,['candidateId','expectedWorking','contract','provenance'],['ioBasis','replaces'])&&Buffer.byteLength(JSON.stringify(request))<=600*1024,
    'EVOLUTION_REQUEST_INVALID','Submit only the explicit engineering contract and original working identity.');
  const space=currentEvolutionSpace(projectDir,request.expectedWorking);
  replacementSource(space,request.replaces);
  const {bindings}=nativeBindings(projectDir,space);
  return prepareApplicationEnvironmentContract(projectDir,{...request,bindings});
}
export function previewApplicationEnvironmentContract(projectDir,body,options) {
  return previewEvolutionCandidate(projectDir,'application-environment',body,(space,request)=>build(projectDir,space,request),options);
}
export function readPreparedApplicationEnvironmentContract(projectDir,body) {
  return readEvolutionCandidate(projectDir,'application-environment',body);
}
// Only a locally compiled proposal may be rebuilt locally. Custom profiles
// keep their own transport, library and storage choices for explicit review.
export function isLocalApplicationSource(space,selected) {
  const change=space.events.flatMap(event=>event.changes??[]).find(entry=>entry.objectId===selected?.sourceId && entry.afterHash===selected.sourceHash);
  return change?.provenance?.origin==='ai-decided' && change.provenance.rationale?.startsWith('Deterministic direct compiler projection of the reviewed working revision ')===true;
}
export function applicationScopeUpdate(contract,{specification,semantics},local) {
  const operations=[...specification.model.actions,...(specification.queryModule?.queries??[])];
  const previous=[...(contract.http?.operations??[]),...(contract.native?.internalOperations??[])];
  const added=[],changed=[];
  for(const op of operations){
    const prior=previous.find(item=>item.operationId===op.id);
    if(!prior)added.push(op.name||op.label||op.id);
    else if(local&&!same(prior.requestSchema,fieldsSchema(clientInputs(op),specification.model)))changed.push(op.name||op.label||op.id);
  }
  const removed=previous.filter(item=>!operations.some(op=>op.id===item.operationId)).length;
  if(!added.length&&!removed&&!changed.length&&validateApplicationSourceContract(contract,semantics).valid)return;
  return {local,added,changed,removed};
}
export function readApplicationEnvironmentContract(projectDir,{previewApplicationMapping}={}) {
  const space=readSpaceRecord(projectDir)?.space;
  assert(space,'SPACE_NOT_FOUND','This project has no native requirement Space.');
  const source=selectedApplicationSource(space),{revision,hash}=workingIdentity(space);
  const selected=source?sourceSnapshot(source):null,working={revision,hash};
  if(!selected)return {working,selected};
  // Intake examples before review may lack presentation and query bindings.
  const candidate=chooseWorkingCandidate(buildCandidates(space),space);
  if(!candidate||!readReviewedReleaseContract(projectDir,working,candidate))return {working,selected};
  const bindings=nativeBindings(projectDir,space);
  const update=applicationScopeUpdate(selected.contract,bindings,isLocalApplicationSource(space,selected));
  const mapping=!update&&previewApplicationMapping?.({specification:bindings.specification,contract:selected.contract});
  return {working,selected,...(update?{update}:{}),...(mapping?{mapping}:{})};
}
export function actApplicationEnvironmentContract(projectDir,body,options) {
  assert(body&&typeof body==='object'&&!Array.isArray(body),'EVOLUTION_REQUEST_INVALID','Use one explicit environment candidate action.');
  const {action,...request}=body;
  if(action==='prepare')return prepareApplicationEnvironmentFromWorking(projectDir,request);
  if(action==='read') {
    const preview=previewApplicationEnvironmentContract(projectDir,request);
    return {...request,contract:preview.request.contract,provenance:preview.request.provenance,
      ...(preview.request.replaces?{replaces:preview.request.replaces}:{}),
      ...(preview.request.ioBasis?{ioBasis:preview.request.ioBasis}:{}),changes:preview.changes,afterHash:preview.afterHash};
  }
  if(action==='adopt') {
    const result=adoptApplicationEnvironmentContract(projectDir,request,options),{revision,hash}=workingIdentity(result.space);
    return {adopted:true,replayed:result.replayed,proposalHash:result.proposalHash,working:{revision,hash}};
  }
  assert(false,'EVOLUTION_REQUEST_INVALID','Use prepare, read or adopt for the explicit engineering candidate.');
}
