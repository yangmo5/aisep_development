// The concise review is a view of existing review records. Only a single,
// server-verified restriction may explain more than one replacement.
const sameWorking=(left,right)=>!!left&&left.revision===right?.revision&&left.hash===right.hash;
export function sourceBatch({summary,local,working,scope,get}){
  const access=summary?.access;
  if(!local||get('itemized')||get('contract')!==undefined||!summary?.ok||!sameWorking(working,summary.working)||!summary.basisHash||
     !access?.ok||access.blockers?.length||!access.entries?.length||!access.basisHash||!access.historyHash||
     !summary.sources?.length||!Array.isArray(summary.expectations?.rows)||summary.expectations.rows.some(row=>row.reviewable)||
     Object.keys(summary.sourceClassifications??{}).length)return null;
  const policies=[],sources=[];
  for(const item of summary.sources){
    const key=`source-disposition:${item.id}`;
    if(!item.id||!(item.source??item.text)?.trim()||item.unresolved||item.referenceContext||item.referenceTable||
      item.status!=='pending_review'||item.note||get(key)||get(`${key}:reason`)||!item.plans?.some(plan=>plan.mappings?.length))return null;
    sources.push({obligationId:item.id,disposition:'confirmed'});
  }
  const change=access.entries[0].removalChange;
  for(const entry of access.entries){
    const {basis,status}=entry;
    if(!basis?.operationId||basis.access!=='restricted'||!basis.roleIds?.length||entry.roleNames?.length!==basis.roleIds.length||
      !scope(entry)||entry.projectionChange)return null;
    if(change){
      if(status!=='requires_replacement'||!entry.prior?.id||entry.prior.access!=='restricted'||!change.parent||
          !change.reason?.trim()||change.reason.length>500||entry.source!==change.reason||
          entry.removalChange?.reason!==change.reason||entry.removalChange.parent!==change.parent||
          get(JSON.stringify(['access',basis,entry.prior.id]))||!summary.sources.some(s=>(s.source??s.text)===change.reason))return null;
      policies.push({operationId:basis.operationId,decision:'replace-policy',supersedes:entry.prior.id,reason:change.reason});
    }else if(entry.removalChange||!['confirmed','requires_confirmation'].includes(status))return null;
    if(status==='requires_confirmation')policies.push({operationId:basis.operationId,decision:'confirm-source-policy',supersedes:entry.prior?.id??null});
  }
  return {policies,sources};
}
// The server issues fresh history and review hashes when a policy is saved.
// All business content must survive that write, including hidden mappings.
function reviewedContent(summary){
  const {access,basisHash,...rest}=summary;
  const rules=access.entries.map(({prior,status,additionalFeedback,removalChange,...rule})=>rule);
  return JSON.stringify({rest,rules});
}
export function authorizationMatches(before,after){
  return Boolean(after?.ok&&after.basisHash&&after.access?.ok&&!after.access.blockers?.length&&
    after.access.entries?.every(e=>e.status==='confirmed')&&reviewedContent(before)===reviewedContent(after));
}
export function localBuildReady({environment,working,contract,captured,expected}){
  const mapping=environment?.mapping;
  return Boolean(sameWorking(working,environment?.working)&&environment.selected&&!environment.update&&
    (!expected||expected.sourceId===environment.selected.sourceId&&expected.sourceHash===environment.selected.sourceHash)&&
    mapping?.kind==='supported'&&!mapping.accounts&&!mapping.pending?.length&&captured?.ok&&captured.hash&&captured.hash===contract?.hash);
}
