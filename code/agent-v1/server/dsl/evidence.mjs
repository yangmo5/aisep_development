import {isDeepStrictEqual} from 'node:util';
import {hash} from './hash.mjs';

export const BUSINESS_STATE_KEYS=['revision','quotes','orders','quoteOrderLinks','sequence','businessEvents','requestLedger'];
export function pointer(value,path){
 if(path==='')return {found:true,value};if(typeof path!=='string'||!path.startsWith('/'))return {found:false};
 for(const part of path.slice(1).split('/').map(x=>x.replace(/~1/g,'/').replace(/~0/g,'~'))){if(value===null||typeof value!=='object'||!Object.hasOwn(value,part))return {found:false};value=value[part];}
 return {found:true,value};
}
export function recordEvidence(spec,observation,versionSet){
 const reviewer=observation?.reviewer;
 const isId=value=>typeof value==='string'&&/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value);
 const validReviewer=reviewer&&isId(reviewer.id)&&typeof reviewer.reviewEventRef==='string'&&reviewer.reviewEventRef.length>0&&Array.isArray(reviewer.claimRefs)&&reviewer.claimRefs.length>0&&reviewer.claimRefs.every(isId)&&(spec.coverageRefs??[]).every(id=>reviewer.claimRefs.includes(id));
 const canRun=spec.automation==='automatic'||spec.automation==='manual'&&validReviewer;
 const execution=!canRun||!observation||observation.execution==='not_run'?'not_run':observation.execution==='failed_to_run'?'failed_to_run':!observation.execution||observation.execution==='completed'?'completed':'failed_to_run';
 const computedAssertions=[];let outcome=execution==='not_run'?null:execution==='failed_to_run'?'inconclusive':'passed';
 const oracleValid=spec.oracle?.sourceRefs?.length>0&&spec.oracle?.decisionRefs?.length>0&&spec.oracle.expectedHash===hash(spec.assertions??[]);
 if(execution==='completed'){
  if(!oracleValid||!spec.assertions?.length||!observation.runId)outcome='inconclusive';
  else for(const assertion of spec.assertions){
   const actual=pointer(observation,assertion.actualPath);let result='inconclusive';
   if(assertion.comparator==='unchanged'){
    const before=observation.before,after=observation.after;
    if(actual.found&&isDeepStrictEqual(actual.value,after)&&before&&after&&BUSINESS_STATE_KEYS.every(key=>Object.hasOwn(before,key)&&Object.hasOwn(after,key)))result=isDeepStrictEqual(before,after)?'passed':'failed';
   }else if(actual.found&&['eq','deepEqual'].includes(assertion.comparator))result=isDeepStrictEqual(actual.value,assertion.expected)?'passed':'failed';
   computedAssertions.push({id:assertion.id,result,actual:actual.found?actual.value:null,expected:assertion.expected});
  }
  if(computedAssertions.some(x=>x.result==='failed'))outcome='failed';
  else if(!computedAssertions.length||computedAssertions.some(x=>x.result==='inconclusive'))outcome='inconclusive';
 }
 const runId=observation?.runId??'not-run';
 return {id:'evidence.'+hash({specId:spec.id,runId,versionSet,execution,computedAssertions}).slice(0,24),runId,specRef:{id:spec.id,expectedHash:spec.oracle?.expectedHash??null},claimRefs:[...(spec.coverageRefs??[])],versionSet:structuredClone(versionSet),execution,outcome,freshness:'current',invalidationReasons:[],...(observation?{rawObservationRef:{runId,contentHash:hash(observation)}}:{}),computedAssertions,recordedAt:new Date().toISOString(),...(observation?.reviewer?{reviewer:structuredClone(observation.reviewer)}:{})};
}
export function assessEvidenceCurrency(evidence,currentVersions){
 const keys=new Set([...Object.keys(evidence.versionSet),...Object.keys(currentVersions)]);
 const invalidationReasons=[...keys].filter(key=>!isDeepStrictEqual(evidence.versionSet[key],currentVersions[key])).sort().map(key=>`VERSION_CHANGED:${key}`);
 return {freshness:invalidationReasons.length?'stale':'current',invalidationReasons};
}
