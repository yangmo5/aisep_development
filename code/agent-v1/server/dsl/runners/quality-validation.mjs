import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {hash} from '../hash.mjs';
import {recordEvidence,BUSINESS_STATE_KEYS} from '../evidence.mjs';
import {RUNTIME_VALIDATION_CASES} from './runtime-validation-specs.mjs';
import {deriveRuntimeFacts} from './runtime-validation-runner.mjs';

/** Recompute every fixed oracle assertion from raw traces; never trust report passed flags. */
export function evaluateQualityValidation(report){
 const cases=Array.isArray(report?.cases)?report.cases:[];
 const exact=report?.sourceIntegrity?.unchanged===true&&cases.length===RUNTIME_VALIDATION_CASES.length&&new Set(cases.map(c=>c.caseId)).size===cases.length&&RUNTIME_VALIDATION_CASES.every(s=>cases.some(c=>c.caseId===s.caseId));
 const checked=RUNTIME_VALIDATION_CASES.map(spec=>{
  const c=cases.find(c=>c.caseId===spec.caseId);
  if(!c||c.execution!=='completed'||!c.rawObservation)return {caseId:spec.caseId,matrixIds:spec.matrixIds,passed:false,atomic:false};
  let observation;
  try{if(c.versions?.setupHash!==hash(c.setup))throw new Error('Setup changed');observation={...c.rawObservation,facts:deriveRuntimeFacts(c.rawObservation,c.setup,null)};}catch{return {caseId:spec.caseId,matrixIds:spec.matrixIds,passed:false,atomic:false};}
  const evidence=recordEvidence({id:'quality.recheck.'+spec.caseId,automation:'automatic',coverageRefs:spec.matrixIds,oracle:{sourceRefs:['source.fixture.runtime-oracle'],decisionRefs:['decision.fixture.runtime-oracle'],expectedHash:hash(spec.assertions)},assertions:spec.assertions},observation,c.versions??{});
  const {before,after,response}=c.rawObservation;
  const refused=['denied','blocked','failed'].includes(response?.status)||spec.assertions.some(a=>a.comparator==='unchanged');
  const complete=before&&after&&BUSINESS_STATE_KEYS.every(k=>Object.hasOwn(before,k)&&Object.hasOwn(after,k));
  return {caseId:spec.caseId,matrixIds:spec.matrixIds,passed:evidence.outcome==='passed',atomic:!refused||!!complete&&isDeepStrictEqual(before,after),rawHash:hash(c.rawObservation),outcome:evidence.outcome};
 });
 const repeat=checked.filter(c=>c.matrixIds.some(id=>/^Q07|^Q08/.test(id)));
 return {runId:'quality.'+randomUUID(),execution:'completed',runtimeValidationHash:hash(report??{}),quality:{atomic:{passed:exact&&checked.every(c=>c.passed&&c.atomic),total:checked.length,passedCases:checked.filter(c=>c.passed&&c.atomic).length},repeat:{passed:exact&&repeat.length>0&&repeat.every(c=>c.passed),total:repeat.length,passedCases:repeat.filter(c=>c.passed).length}},completeCatalog:exact,cases:checked};
}
