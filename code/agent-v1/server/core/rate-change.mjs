// A derived projection is a versioned working decision. The original rows stay unchanged.
import {parseRate,rateValue} from '../../ui/shared/rate-column.js';
import {canonicalHash} from '../requirements/identity.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';
import {appendSource,validateStructuralEvolutionSpace} from '../requirements/space/hci/structural-evolution.mjs';
import {assertEvolution as check,adoptEvolutionCandidate,prepareEvolutionCandidate,previewEvolutionCandidate,currentEvolutionSpace,same} from '../requirements/space/hci/evolution-candidate-store.mjs';
import {collectionSnapshot,readPrototypeTrial,continueWorkingPrototypeTrial} from '../requirements/space/hci/prototype-trials.mjs';
import {collectionPresentation} from './collection-presentation.mjs';
import {chooseWorkingCandidate} from '../requirements/space/hci/projection.mjs';
import {buildCandidates} from '../requirements/space/materialize.mjs';
import {readSpaceRecord} from '../requirements/space/space-store.mjs';
const type='structural', queryId='query.collection.list';
function propose(base,{text,rate,candidateId}){
  const next=structuredClone(base);
  const interpretations=splitInputClauses(text).map(()=>({kind:'behavior',objectRefs:[queryId],text:`${rate.label} = ${rate.fieldId} × ${rate.percent}/100. Fractional cents: ${rate.rounding}. Include in CSV: ${rate.exported}.`}));
  appendSource(next,{text,interpretations},candidateId);
  const sourceId=`source.evolution.${candidateId}`;
  // Attach the feedback to the same released query whose projection changed.
  const query=next.base.model.queries.find(q=>q.id===queryId);
  query.sourceRefs=[...new Set([...(query.sourceRefs??[]),sourceId])];
  const binding={id:'effect.derive.rate',kind:'derive.rate',version:1,sourceId,quote:text,fieldIds:[rate.fieldId],queryId,rate};
  next.presentation.effects=[...(base.presentation.effects??[]).filter(e=>e.kind!==binding.kind),binding];
  const valid=validateStructuralEvolutionSpace(next,{baselineSpace:base});
  check(valid.valid&&!valid.warnings?.length,'EVOLUTION_VALIDATION_FAILED','The new column did not pass review.',{diagnostics:valid.diagnostics});
  return {space:next,changes:[{id:'change.derive.rate',kind:'query',objectId:queryId,beforeHash:canonicalHash(base.presentation),afterHash:canonicalHash(next.presentation),provenance:{origin:'user-stated',sourceId}}],
    impact:{queryId,fieldId:rate.fieldId,exported:rate.exported,storedRowsChanged:false}};
}
export function changeRate(directory,body){
  const {mode,text,working,receipt,requestId}=body??{};
  check(['preview','adopt'].includes(mode)&&typeof text==='string'&&text.length<=140,'EVOLUTION_REQUEST_INVALID','Provide one derived price column.');
  const adopt=()=>{const result=adoptEvolutionCandidate(directory,type,{candidateId:receipt.candidateId,proposalHash:receipt.proposalHash,expectedWorking:working,requestId,reviewedChanges:['change.derive.rate']},{trustedUser:true},propose);
    return {revision:result.revision,proposalHash:result.proposalHash,replayed:result.replayed};};
  if(mode==='adopt'&&receipt&&requestId&&readSpaceRecord(directory)?.space?.events.some(e=>e.kind==='space-evolution-adopted'&&e.requestId===requestId&&e.candidateId===receipt.candidateId&&e.candidateId.startsWith('rate-column-')))return adopt();
  const space=currentEvolutionSpace(directory,working);
  const plan=collectionPresentation(directory,space,chooseWorkingCandidate(buildCandidates(space),space));const rate=parseRate(text,plan);
  check(rate,'EVOLUTION_REQUEST_INVALID','The amount or pricing rule needs clarification.');
  const {worldHash}=readPrototypeTrial(directory);const rows=collectionSnapshot(directory,worldHash)['field.collection.rows'];
  const candidateId='rate-column-'+canonicalHash({working,text,worldHash}).slice(0,24);
  const request={candidateId,expectedWorking:working,text,rate,worldHash};
  const values=rows.map(r=>({rowId:r.rowId,original:r[rate.fieldId],computed:rateValue(rate,r[rate.fieldId])}));
  const unresolved=values.filter(v=>v.computed===null);
  if(mode==='preview'&&unresolved.length)return {rate,unresolved:unresolved.length,values:unresolved.slice(0,3)};
  check(!unresolved.length,'EVOLUTION_WORK_STALE','Rounding requires a decision.');
  if(mode==='adopt')check(receipt?.candidateId===candidateId,'EVOLUTION_WORK_STALE','Records changed. Review again.');
  const {proposalHash}=mode==='preview'?prepareEvolutionCandidate(directory,type,request,propose):receipt;
  const preview=previewEvolutionCandidate(directory,type,{candidateId,proposalHash,expectedWorking:working},propose);
  check(same(request,preview.request),'EVOLUTION_CANDIDATE_INVALID','The reviewed terms changed.');
  continueWorkingPrototypeTrial(directory,preview.space);
  return mode==='adopt'?adopt():{receipt:{candidateId,proposalHash},count:values.length,values:values.slice(0,5),rate};
}
