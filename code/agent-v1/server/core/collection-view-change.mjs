import {canonicalHash} from '../requirements/identity.mjs';
import {viewChange} from '../../ui/shared/collection-view.js';
import {makeCollectionView} from './collection-view.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {appendSource,validateStructuralEvolutionSpace} from '../requirements/space/hci/structural-evolution.mjs';
import {assertEvolution as check,adoptEvolutionCandidate,prepareEvolutionCandidate,readEvolutionCandidate,currentEvolutionSpace} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {continueWorkingPrototypeTrial,readPrototypeTrial} from '../requirements/space/hci/prototype-trials.mjs';
import {collectionPresentation} from './collection-presentation.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';

const type='structural',queryId='query.collection.list',changeId='change.collection.visual';
function propose(base,{text,trialView,candidateId}){
  const next=structuredClone(base),sourceId=`source.evolution.${candidateId}`;
  const query=next.base.model.queries.find(q=>q.id===queryId);
  check(query&&trialView?.ok&&viewChange(text),'EVOLUTION_REQUEST_INVALID','Only a read-only view of the current list can be changed here.');
  const beforeHash=canonicalHash(query);
  const interpretations=splitInputClauses(text).map(()=>({kind:'behavior',objectRefs:[queryId],text:'Update the visual presentation of visible records. Record data, access rules and commands are unchanged.'}));
  appendSource(next,{text,interpretations},candidateId);
  query.sourceRefs=[...new Set([...(query.sourceRefs??[]),sourceId])];
  const valid=validateStructuralEvolutionSpace(next,{baselineSpace:base});
  check(valid.valid&&!valid.warnings?.length,'EVOLUTION_VALIDATION_FAILED','The change could not be verified against the current list.');
  return {space:next,changes:[{id:changeId,kind:'query',objectId:queryId,beforeHash,afterHash:canonicalHash(query),provenance:{origin:'user-stated',sourceId}}],
    impact:{queryId,viewHash:trialView.fragment.sourceHash,storedRowsChanged:false}};
}
export async function changeCollectionView(directory,body,{projectId,modelClient,signal}){
  const {mode,working,text,receipt,requestId}=body??{};
  check(['preview','adopt'].includes(mode)&&viewChange(text),'EVOLUTION_REQUEST_INVALID','Provide a separate request to change how the list looks.');
  if(mode==='adopt'){
    check(receipt?.candidateId?.startsWith('collection-view-'),'EVOLUTION_REQUEST_INVALID','Review the new view first.');
    const identity={candidateId:receipt.candidateId,proposalHash:receipt.proposalHash,expectedWorking:working};
    const {request}=readEvolutionCandidate(directory,type,identity);
    check(request.text===text&&request.trialView?.declaration?.scope?.projectId===projectId,'EVOLUTION_CANDIDATE_INVALID','The reviewed view changed.');
    const result=adoptEvolutionCandidate(directory,type,{...identity,requestId,reviewedChanges:[changeId]},{trustedUser:true},propose);
    return {revision:result.revision,replayed:result.replayed};
  }
  const space=currentEvolutionSpace(directory,working);
  const plan=collectionPresentation(directory,space,chooseWorkingCandidate(buildCandidates(space),space));
  check(plan&&readPrototypeTrial(directory).roleId==='role.owner','EVOLUTION_REQUEST_INVALID','Open a current personal list before changing its presentation.');
  const original=space.sources.filter(s=>s.kind==='user_stated'||s.kind==='feedback').map(s=>s.text);
  const trialView=await makeCollectionView({projectId,basis:working,plan,request:[...original,text].join('\n'),modelClient,signal,
    assertCurrent:()=>currentEvolutionSpace(directory,working)});
  if(!trialView.ok)return {trialView};
  const candidateId='collection-view-'+canonicalHash({working,text,trialView}).slice(0,24);
  const request={candidateId,expectedWorking:working,text,trialView};
  continueWorkingPrototypeTrial(directory,propose(space,request).space);
  const {proposalHash}=prepareEvolutionCandidate(directory,type,request,propose);
  return {receipt:{candidateId,proposalHash},trialView};
}
