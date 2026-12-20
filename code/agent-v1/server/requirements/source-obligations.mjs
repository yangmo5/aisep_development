// Per-clause source-obligation ledger. This is an audit index, not a second DSL:
// executable behavior still lives only in aisep-requirements-model/2 objects.
//
// Two ledger generations coexist by explicit version dispatch:
//
//   aisep-requirements-source-obligations/1  frozen legacy ledger
//     evaluator  aisep-requirements-source-obligations-evaluation/1
//     assessment requirements-assessment/2
//     `mapped` is only a status label; this generation stays byte-compatible
//     for historical v3 packages and old approvals (frozen 2026-11-16).
//
//   aisep-source-obligations/2               typed-mapping ledger (T03)
//     evaluator  aisep-source-obligation-evaluation/2
//     assessment requirements-assessment/3
//     `mapped` needs a resolvable command/query/invariant mapping plus an
//     executable acceptance/scenario/query observation; empty objectRefs or
//     goal/name-only references are no longer ready. Adds the `observation`
//     category. Old v1 ledgers can only move here through the explicit
//     `migrateSourceObligationsToV2` migration (no automatic new review).
import {hashBytes} from '../dsl/hash.mjs';
import {
  buildObservationTargets,
  buildSemanticTargets,
  hasObservationCoverage,
  hasTypedBehaviorMapping,
  resolveSemanticMappings,
} from './semantic-plan.mjs';
import {
  REVIEW_SCOPE_ALGORITHM,
  SCOPE_IDENTITY_FIELDS,
  applyReviewScopeIdentity,
  classifyNewSources,
  computeReviewScopeIdentity,
  isScopedReviewRecord,
  reviewDecisionHash,
} from './review-scope.mjs';

export const SOURCE_OBLIGATIONS_SCHEMA='aisep-requirements-source-obligations/1';
export const SOURCE_OBLIGATION_EVALUATION_SCHEMA='aisep-requirements-source-obligations-evaluation/1';
export const ASSESSMENT_VERSION='requirements-assessment/2';
// T03 typed-mapping generation.
export const SOURCE_OBLIGATIONS_SCHEMA_V2='aisep-source-obligations/2';
export const SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2='aisep-source-obligation-evaluation/2';
export const ASSESSMENT_VERSION_V3='requirements-assessment/3';
export const MAX_OBLIGATIONS=256;
export const MAX_OBJECT_REFS=16;
export const MAX_SPAN_CHARS=20000;
const kinds=new Set(['behavior','prohibition','exception','quality','delivery']);
const kindsV2=new Set([...kinds,'observation']);
const representations=new Set(['missing','partial','mapped','conflicting']);
const forms=new Set(['transition','precondition','invariant','derived','assumption']);
const fail=(code,message)=>{const error=new Error(message);error.code=code;throw error;};
const isObject=value=>value&&typeof value==='object'&&!Array.isArray(value);
const exact=(value,keys)=>isObject(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const closedKeys=(value,keys)=>isObject(value)&&Object.keys(value).every(key=>keys.includes(key))&&keys.filter(key=>!['objectHash'].includes(key)).every(key=>Object.hasOwn(value,key));

export function sourceSetHash(model){
 return hashBytes(JSON.stringify((model.sources??[]).map(source=>({id:source.id,kind:source.kind,hash:hashBytes(source.text)}))));
}
export function modelHash(model){return hashBytes(JSON.stringify(model));}
export function sourceHash(source){return hashBytes(source.text);}

/** Assessment rule version that applies to this ledger generation. */
export function assessmentVersionFor(ledger){
 return ledger?.schema===SOURCE_OBLIGATIONS_SCHEMA_V2?ASSESSMENT_VERSION_V3:ASSESSMENT_VERSION;
}
/** Evaluation schema that applies to this ledger generation. */
export function evaluationSchemaFor(ledger){
 return ledger?.schema===SOURCE_OBLIGATIONS_SCHEMA_V2?SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2:SOURCE_OBLIGATION_EVALUATION_SCHEMA;
}
/** Resolve the requested ledger generation. Default preserves the legacy /1 contract. */
function ledgerVersion(options={}){
 const requested=options.schema??options.ledgerVersion;
 if(requested===undefined||requested===null)return 'legacy';
 if(requested===SOURCE_OBLIGATIONS_SCHEMA||requested===1||requested==='1'||requested==='legacy'||requested==='v1')return 'legacy';
 if(requested===SOURCE_OBLIGATIONS_SCHEMA_V2||requested===2||requested==='2'||requested==='v2')return 'v2';
 fail('SOURCE_OBLIGATIONS_VERSION_UNSUPPORTED',`Unknown ledger version ${String(requested)}; expected ${SOURCE_OBLIGATIONS_SCHEMA} or ${SOURCE_OBLIGATIONS_SCHEMA_V2}`);
}

function objectLookup(model){
 const map=new Map();
 for(const [collection,items] of Object.entries(model))if(collection!=='sources'&&Array.isArray(items))for(const item of items){
  map.set(item.id,{id:item.id,collection,objectHash:hashBytes(JSON.stringify(item))});
  for(const key of ['fields','inputFields'])for(const child of Array.isArray(item[key])?item[key]:[])map.set(child.id,{id:child.id,collection,ownerId:item.id,objectHash:hashBytes(JSON.stringify(child))});
 }
 return map;
}

export function normalizeSpan(model,sourceId,start,end,text){
 const source=(model.sources??[]).find(item=>item.id===sourceId);
 if(!source)fail('SOURCE_OBLIGATION_SOURCE_UNKNOWN',`Unknown source ${sourceId}`);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>source.text.length)fail('SOURCE_OBLIGATION_SPAN_INVALID','Obligation span must be a nonempty UTF-16 range inside the source');
 if(end-start>MAX_SPAN_CHARS)fail('SOURCE_OBLIGATION_SPAN_TOO_LARGE',`Obligation span exceeds ${MAX_SPAN_CHARS} characters`);
 const exactText=source.text.slice(start,end);
 if(typeof text==='string'&&text!==exactText)fail('SOURCE_OBLIGATION_QUOTE_MISMATCH','Obligation quote must equal source.text.slice(start,end) exactly');
 return {sourceId,sourceHash:sourceHash(source),start,end,text:exactText};
}

/** Legacy frozen proposal path: aisep-requirements-source-obligations/1. */
function proposeSourceObligationsLegacy({model,previousLedger=null,proposed,expectedRevision}){
 const objects=objectLookup(model),items=[];
 for(const [index,raw] of proposed.entries()){
  if(!isObject(raw))fail('SOURCE_OBLIGATIONS_INPUT_INVALID','Each obligation must be an object');
  const allowed=new Set(['sourceId','start','end','text','kind','ordinal','objectRefs','questionIds','representation','ruleEvidence','note']);
  if(Object.keys(raw).some(key=>!allowed.has(key)))fail('SOURCE_OBLIGATIONS_SHAPE_INVALID','Obligation has unknown fields');
  if(!kinds.has(raw.kind))fail('SOURCE_OBLIGATIONS_KIND_INVALID',`Unknown obligation kind at index ${index}`);
  if(!representations.has(raw.representation))fail('SOURCE_OBLIGATIONS_REPRESENTATION_INVALID',`Unknown representation at index ${index}`);
  const span=normalizeSpan(model,raw.sourceId,raw.start,raw.end,raw.text);
  const ordinal=raw.ordinal===undefined?0:raw.ordinal;
  if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>999)fail('SOURCE_OBLIGATIONS_ORDINAL_INVALID','ordinal must be a small nonnegative integer');
  const objectRefs=Array.isArray(raw.objectRefs)?raw.objectRefs:[];
  if(objectRefs.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_OBJECT_LIMIT',`At most ${MAX_OBJECT_REFS} object refs per obligation`);
  const resolvedRefs=objectRefs.map(ref=>{
   const id=typeof ref==='string'?ref:ref?.id;
   const object=objects.get(id);
   if(!object)fail('SOURCE_OBLIGATION_OBJECT_UNKNOWN',`Unknown obligation object ${id}`);
   return {id:object.id,objectHash:object.objectHash,collection:object.collection,...(object.ownerId?{ownerId:object.ownerId}:{})};
  });
  const questionIds=Array.isArray(raw.questionIds)?raw.questionIds:[];
  if(questionIds.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_QUESTION_LIMIT','Too many question refs');
  for(const id of questionIds)if(!model.questions?.some(question=>question.id===id))fail('SOURCE_OBLIGATION_QUESTION_UNKNOWN',`Unknown question ${id}`);
  const ruleEvidence=Array.isArray(raw.ruleEvidence)?raw.ruleEvidence:[];
  if(ruleEvidence.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_RULE_LIMIT','Too many ruleEvidence entries');
  for(const evidence of ruleEvidence){
   if(!exact(evidence,['objectId','path','form','basis','assumptions']))fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence shape is closed');
   if(!objects.has(evidence.objectId))fail('SOURCE_OBLIGATION_RULE_OBJECT_UNKNOWN',`Unknown ruleEvidence object ${evidence.objectId}`);
   if(typeof evidence.path!=='string'||!evidence.path.trim())fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence path is required');
   if(!forms.has(evidence.form))fail('SOURCE_OBLIGATIONS_RULE_FORM_INVALID',`Unknown rule form ${evidence.form}`);
   if(!Array.isArray(evidence.basis)||!Array.isArray(evidence.assumptions))fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence basis/assumptions must be arrays');
   const enrichedBasis=[];for(const basis of evidence.basis){if(!exact(basis,['sourceId','start','end']))fail('SOURCE_OBLIGATIONS_RULE_INVALID','basis spans are closed');enrichedBasis.push(normalizeSpan(model,basis.sourceId,basis.start,basis.end));}
   if(evidence.assumptions.some(item=>typeof item!=='string'))fail('SOURCE_OBLIGATIONS_RULE_INVALID','assumptions must be strings');
   evidence.basis=enrichedBasis;
  }
  const identity=hashBytes(JSON.stringify({sourceId:span.sourceId,sourceHash:span.sourceHash,start:span.start,end:span.end,ordinal,kind:raw.kind}));
  items.push({schema:'aisep-source-obligation/1',id:`obligation.${identity.slice(0,32)}`,sourceSpan:span,kind:raw.kind,ordinal,objectRefs:resolvedRefs,questionIds:[...new Set(questionIds)],representation:raw.representation,ruleEvidence:ruleEvidence.map(evidence=>({...evidence,basis:evidence.__basis??evidence.basis.slice(),assumptions:evidence.assumptions.slice()})),...(typeof raw.note==='string'?{note:raw.note.slice(0,500)}:{})});
 }
 items.sort((a,b)=>a.sourceSpan.sourceId.localeCompare(b.sourceSpan.sourceId)||a.sourceSpan.start-b.sourceSpan.start||a.ordinal-b.ordinal||a.id.localeCompare(b.id));
 const previousItems=previousLedger?.items??[];
 if(previousLedger?.reviewConfirmedAt){const nextIds=new Set(items.map(item=>item.id)),missing=previousItems.filter(item=>!nextIds.has(item.id));if(missing.length)fail('SOURCE_OBLIGATION_DENOMINATOR_REDUCTION','Ordinary proposals cannot remove human-reviewed obligations; use trusted amend-obligations');}
 const core={schema:SOURCE_OBLIGATIONS_SCHEMA,assessmentVersion:ASSESSMENT_VERSION,revision:expectedRevision,sourceSetHash:sourceSetHash(model),modelHash:modelHash(model),items,...(Array.isArray(previousLedger?.history)?{history:structuredClone(previousLedger.history)}:{}),...(previousLedger?.reviewConfirmedAt?{reviewConfirmedAt:previousLedger.reviewConfirmedAt}:{})};
 return {...core,ledgerHash:ledgerContentHash(core),createdAt:new Date().toISOString(),authority:'model_proposal',note:"Model-proposed source decomposition does not prove natural-language completeness; exact-digest human review is required."};
}

/** Typed-mapping proposal path: aisep-source-obligations/2. */
function proposeSourceObligationsV2({model,previousLedger=null,proposed,expectedRevision,options={}}){
 const objects=objectLookup(model),items=[];
 const targets=buildSemanticTargets({model,queryModule:options.queryModule??null,qualityMeasurements:options.qualityMeasurements??null,presentationBindings:options.presentationBindings??null});
 const observations=buildObservationTargets({model,queryModule:options.queryModule??null});
 for(const [index,raw] of proposed.entries()){
  if(!isObject(raw))fail('SOURCE_OBLIGATIONS_INPUT_INVALID','Each obligation must be an object');
  const allowed=new Set(['sourceId','start','end','text','kind','ordinal','objectRefs','questionIds','representation','ruleEvidence','note','semanticPlanIds','mappings','acceptanceIds','observationIds']);
  if(Object.keys(raw).some(key=>!allowed.has(key)))fail('SOURCE_OBLIGATIONS_SHAPE_INVALID','Obligation has unknown fields');
  if(!kindsV2.has(raw.kind))fail('SOURCE_OBLIGATIONS_KIND_INVALID',`Unknown obligation kind at index ${index}`);
  if(!representations.has(raw.representation))fail('SOURCE_OBLIGATIONS_REPRESENTATION_INVALID',`Unknown representation at index ${index}`);
  const span=normalizeSpan(model,raw.sourceId,raw.start,raw.end,raw.text);
  const ordinal=raw.ordinal===undefined?0:raw.ordinal;
  if(!Number.isSafeInteger(ordinal)||ordinal<0||ordinal>999)fail('SOURCE_OBLIGATIONS_ORDINAL_INVALID','ordinal must be a small nonnegative integer');
  const objectRefs=Array.isArray(raw.objectRefs)?raw.objectRefs:[];
  if(objectRefs.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_OBJECT_LIMIT',`At most ${MAX_OBJECT_REFS} object refs per obligation`);
  const resolvedRefs=objectRefs.map(ref=>{
   const id=typeof ref==='string'?ref:ref?.id;
   const object=objects.get(id);
   if(!object)fail('SOURCE_OBLIGATION_OBJECT_UNKNOWN',`Unknown obligation object ${id}`);
   return {id:object.id,objectHash:object.objectHash,collection:object.collection,...(object.ownerId?{ownerId:object.ownerId}:{})};
  });
  const questionIds=Array.isArray(raw.questionIds)?raw.questionIds:[];
  if(questionIds.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_QUESTION_LIMIT','Too many question refs');
  for(const id of questionIds)if(!model.questions?.some(question=>question.id===id))fail('SOURCE_OBLIGATION_QUESTION_UNKNOWN',`Unknown question ${id}`);
  const semanticPlanIds=Array.isArray(raw.semanticPlanIds)?raw.semanticPlanIds:[];
  if(semanticPlanIds.some(id=>typeof id!=='string'||!id.trim()))fail('SOURCE_OBLIGATIONS_PLAN_INVALID','semanticPlanIds must be nonempty string ids');
  const mappings=Array.isArray(raw.mappings)?raw.mappings:[];
  const resolvedMappings=resolveSemanticMappings({mappings,targets,observations,model,objectIdPrefix:`obligation#${index}`,pathPrefix:'/mappings'});
  if(resolvedMappings.diagnostics.length)fail('SOURCE_OBLIGATIONS_MAPPING_INVALID',`Obligation ${index} has an invalid typed mapping: ${resolvedMappings.diagnostics.map(item=>item.message).join('; ')}`);
  const acceptanceIds=Array.isArray(raw.acceptanceIds)?[...new Set(raw.acceptanceIds)]:[];
  const observationIds=Array.isArray(raw.observationIds)?[...new Set(raw.observationIds)]:[];
  for(const acceptanceId of acceptanceIds)if(!observations.acceptance.has(acceptanceId))fail('SOURCE_OBLIGATION_ACCEPTANCE_UNKNOWN',`Unknown acceptance observation ${acceptanceId}`);
  for(const observationId of observationIds)if(!observations.steps.has(observationId)&&!observations.queries.has(observationId))fail('SOURCE_OBLIGATION_OBSERVATION_UNKNOWN',`Unknown scenario/query observation ${observationId}`);
  const ruleEvidence=Array.isArray(raw.ruleEvidence)?raw.ruleEvidence:[];
  if(ruleEvidence.length>MAX_OBJECT_REFS)fail('SOURCE_OBLIGATIONS_RULE_LIMIT','Too many ruleEvidence entries');
  for(const evidence of ruleEvidence){
   if(!closedKeys(evidence,['objectId','path','form','basis','assumptions','objectHash']))fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence shape is closed');
   const object=objects.get(evidence.objectId);
   if(!object)fail('SOURCE_OBLIGATION_RULE_OBJECT_UNKNOWN',`Unknown ruleEvidence object ${evidence.objectId}`);
   if(evidence.objectHash!==undefined&&evidence.objectHash!==object.objectHash)fail('SOURCE_OBLIGATION_RULE_OBJECT_STALE',`ruleEvidence objectHash for ${evidence.objectId} no longer matches the current object`);
   if(typeof evidence.path!=='string'||!evidence.path.trim())fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence path is required');
   if(!forms.has(evidence.form))fail('SOURCE_OBLIGATIONS_RULE_FORM_INVALID',`Unknown rule form ${evidence.form}`);
   if(!Array.isArray(evidence.basis)||!Array.isArray(evidence.assumptions))fail('SOURCE_OBLIGATIONS_RULE_INVALID','ruleEvidence basis/assumptions must be arrays');
   const enrichedBasis=[];for(const basis of evidence.basis){if(!exact(basis,['sourceId','start','end']))fail('SOURCE_OBLIGATIONS_RULE_INVALID','basis spans are closed');enrichedBasis.push(normalizeSpan(model,basis.sourceId,basis.start,basis.end));}
   if(evidence.assumptions.some(item=>typeof item!=='string'))fail('SOURCE_OBLIGATIONS_RULE_INVALID','assumptions must be strings');
   evidence.basis=enrichedBasis;
  }
  const identity=hashBytes(JSON.stringify({sourceId:span.sourceId,sourceHash:span.sourceHash,start:span.start,end:span.end,ordinal,kind:raw.kind}));
  items.push({schema:'aisep-source-obligation/2',id:`obligation.${identity.slice(0,32)}`,sourceSpan:span,kind:raw.kind,ordinal,objectRefs:resolvedRefs,questionIds:[...new Set(questionIds)],representation:raw.representation,ruleEvidence:ruleEvidence.map(evidence=>({...evidence,objectHash:evidence.objectHash??objects.get(evidence.objectId).objectHash,basis:evidence.basis.slice(),assumptions:evidence.assumptions.slice()})),semanticPlanIds:[...new Set(semanticPlanIds)],mappings:[...mappings],acceptanceIds,observationIds,...(typeof raw.note==='string'?{note:raw.note.slice(0,500)}:{})});
 }
 items.sort((a,b)=>a.sourceSpan.sourceId.localeCompare(b.sourceSpan.sourceId)||a.sourceSpan.start-b.sourceSpan.start||a.ordinal-b.ordinal||a.id.localeCompare(b.id));
 const previousItems=previousLedger?.items??[];
 if(previousLedger?.reviewConfirmedAt){const nextIds=new Set(items.map(item=>item.id)),missing=previousItems.filter(item=>!nextIds.has(item.id));if(missing.length)fail('SOURCE_OBLIGATION_DENOMINATOR_REDUCTION','Ordinary proposals cannot remove human-reviewed obligations; use trusted amend-obligations');}
 const core={schema:SOURCE_OBLIGATIONS_SCHEMA_V2,assessmentVersion:ASSESSMENT_VERSION_V3,revision:expectedRevision,sourceSetHash:sourceSetHash(model),modelHash:modelHash(model),items,sourceIds:(model.sources??[]).map(source=>source.id).filter(id=>typeof id==='string').sort(),...(Array.isArray(previousLedger?.history)?{history:structuredClone(previousLedger.history)}:{}),...(previousLedger?.reviewConfirmedAt?{reviewConfirmedAt:previousLedger.reviewConfirmedAt}:{})};
 return {...core,ledgerHash:ledgerContentHash(core),createdAt:new Date().toISOString(),authority:'model_proposal',note:"Model-proposed source decomposition and typed mappings do not prove natural-language completeness; exact-digest human review is required."};
}

export function proposeSourceObligations({model,previousLedger=null,proposed,expectedRevision,...options}){
 if(model?.schema!=='aisep-requirements-model/2')fail('SOURCE_OBLIGATIONS_MODEL_INVALID','Obligation ledger requires aisep-requirements-model/2');
 if(!Number.isSafeInteger(expectedRevision)||expectedRevision<0)fail('SOURCE_OBLIGATIONS_REVISION_INVALID','expectedRevision is required');
 if(!Array.isArray(proposed)||!proposed.length||proposed.length>MAX_OBLIGATIONS)fail('SOURCE_OBLIGATIONS_INPUT_INVALID',`Obligations must be 1..${MAX_OBLIGATIONS} items`);
 const version=ledgerVersion(options);
 const previousSchema=version==='v2'?SOURCE_OBLIGATIONS_SCHEMA_V2:SOURCE_OBLIGATIONS_SCHEMA;
 if(previousLedger&&previousLedger.schema!==previousSchema){
  if(version==='v2'&&previousLedger.schema===SOURCE_OBLIGATIONS_SCHEMA)fail('SOURCE_OBLIGATIONS_MIGRATION_REQUIRED','A legacy obligation ledger requires the explicit migrate-obligations path before typed-mapping proposals');
  fail('SOURCE_OBLIGATIONS_PREVIOUS_INVALID','Previous ledger schema is unknown');
 }
 return version==='v2'?proposeSourceObligationsV2({model,previousLedger,proposed,expectedRevision,options}):proposeSourceObligationsLegacy({model,previousLedger,proposed,expectedRevision});
}

function obligationCoreV2(item){
 return {id:item.id,sourceSpan:{sourceId:item.sourceSpan.sourceId,sourceHash:item.sourceSpan.sourceHash,start:item.sourceSpan.start,end:item.sourceSpan.end},kind:item.kind,ordinal:item.ordinal,objectRefs:item.objectRefs.map(ref=>({id:ref.id,objectHash:ref.objectHash})),questionIds:item.questionIds,representation:item.representation,ruleEvidence:item.ruleEvidence,semanticPlanIds:item.semanticPlanIds??[],mappings:item.mappings??[],acceptanceIds:item.acceptanceIds??[],observationIds:item.observationIds??[]};
}

export function ledgerContentHash(ledger){
 if(ledger?.schema===SOURCE_OBLIGATIONS_SCHEMA_V2)return hashBytes(JSON.stringify({schema:SOURCE_OBLIGATIONS_SCHEMA_V2,assessmentVersion:ASSESSMENT_VERSION_V3,sourceSetHash:ledger.sourceSetHash,modelHash:ledger.modelHash,items:(ledger.items??[]).map(obligationCoreV2)}));
 const core=(ledger?.items??[]).map(item=>({id:item.id,sourceSpan:{sourceId:item.sourceSpan.sourceId,sourceHash:item.sourceSpan.sourceHash,start:item.sourceSpan.start,end:item.sourceSpan.end},kind:item.kind,ordinal:item.ordinal,objectRefs:item.objectRefs.map(ref=>({id:ref.id,objectHash:ref.objectHash})),questionIds:item.questionIds,representation:item.representation,ruleEvidence:item.ruleEvidence}));
 return hashBytes(JSON.stringify({schema:SOURCE_OBLIGATIONS_SCHEMA,assessmentVersion:ASSESSMENT_VERSION,sourceSetHash:ledger.sourceSetHash,modelHash:ledger.modelHash,items:core}));
}

// ---------------------------------------------------------------------------
// Legacy evaluation (frozen): only ledger /1 (or a missing ledger) reaches here.
// ---------------------------------------------------------------------------
function evaluateSourceObligationsLegacy({model,ledger,review=null}){
 const blockers=[],currentModelHash=modelHash(model),currentSourceSetHash=sourceSetHash(model),objects=objectLookup(model),coverage=[];
 if(!ledger)blockers.push({code:'SOURCE_OBLIGATION_LEDGER_MISSING',message:'No source-obligation ledger exists for the current sources'});
 else{
  if(ledger.schema!==SOURCE_OBLIGATIONS_SCHEMA)blockers.push({code:'SOURCE_OBLIGATION_LEDGER_INVALID',message:'Unknown obligation ledger schema'});
  if(ledger.sourceSetHash!==currentSourceSetHash)blockers.push({code:'SOURCE_OBLIGATION_SOURCE_STALE',message:'Source set changed since the ledger was proposed'});
  if(ledger.modelHash!==currentModelHash)blockers.push({code:'SOURCE_OBLIGATION_MODEL_STALE',message:'Requirement model changed since the ledger was proposed'});
  const items=ledger.items??[];
  for(const item of items)for(const ref of item.objectRefs){
   const object=objects.get(ref.id);
   if(!object||object.objectHash!==ref.objectHash)blockers.push({code:'SOURCE_OBLIGATION_OBJECT_STALE',objectId:ref.id,message:'Obligation object no longer matches its bound object hash'});
  }
  for(const item of items)if(['behavior','prohibition','exception'].includes(item.kind)&&item.representation!=='mapped')blockers.push({code:'SOURCE_OBLIGATION_INCOMPLETE',objectId:item.id,message:'A core behavior/prohibition/exception is explicitly missing, partial or conflicting; review may preserve the fact but the specification is not ready.'});
  const ignorable=/^\s*[；;。、，,.]\s*$/;
  for(const source of model.sources??[]){
   const ranges=items.filter(item=>item.sourceSpan.sourceId===source.id).map(item=>[item.sourceSpan.start,item.sourceSpan.end]).sort((a,b)=>a[0]-b[0]);
   const merged=[];for(const range of ranges){if(merged.length&&range[0]<=merged.at(-1)[1])merged[merged.length-1][1]=Math.max(merged.at(-1)[1],range[1]);else merged.push([...range]);}
   const uncovered=[];let cursor=0;for(const [start,end] of merged){if(start>cursor)uncovered.push([cursor,start]);cursor=Math.max(cursor,end);}if(cursor<source.text.length)uncovered.push([cursor,source.text.length]);
   const meaningful=uncovered.filter(([start,end])=>!/^\s*[；;。、，,.]\s*$/.test(source.text.slice(start,end)));
   coverage.push({sourceId:source.id,length:source.text.length,coveredRanges:merged,uncoveredRanges:meaningful.map(([start,end])=>({start,end,text:source.text.slice(start,end).slice(0,200)}))});
   if(meaningful.length)blockers.push({code:'SOURCE_OBLIGATION_SPAN_UNCOVERED',objectId:source.id,message:'Source has non-ignorable text not covered by any obligation span'});
  }
 }
 if(!review)blockers.push({code:'SOURCE_OBLIGATION_REVIEW_REQUIRED',message:'Human review of the exact ledger digest is required'});
 else if(ledger&&(review.ledgerHash!==ledger.ledgerHash||review.sourceSetHash!==ledger.sourceSetHash||review.modelHash!==ledger.modelHash))blockers.push({code:'SOURCE_OBLIGATION_REVIEW_STALE',message:'Human obligation review does not match the current ledger/source/model digest'});
 const items=ledger?.items??[];
 const counts={total:items.length,byKind:Object.fromEntries([...kinds].map(kind=>[kind,items.filter(item=>item.kind===kind).length])),byRepresentation:Object.fromEntries([...representations].map(representation=>[representation,items.filter(item=>item.representation===representation).length])),mapped:items.filter(item=>item.representation==='mapped').length,missing:items.filter(item=>item.representation==='missing').length,conflicting:items.filter(item=>item.representation==='conflicting').length,partial:items.filter(item=>item.representation==='partial').length};
 return {schema:SOURCE_OBLIGATION_EVALUATION_SCHEMA,assessmentVersion:ASSESSMENT_VERSION,ledgerHash:ledger?.ledgerHash??null,sourceSetHash:currentSourceSetHash,modelHash:currentModelHash,items,counts,sourceCoverage:coverage,reviewCurrent:Boolean(review&&ledger&&ledger.modelHash===currentModelHash&&ledger.sourceSetHash===currentSourceSetHash&&review.ledgerHash===ledger.ledgerHash&&review.sourceSetHash===ledger.sourceSetHash&&review.modelHash===ledger.modelHash),review:review??null,unreviewedSourceIds:(model.sources??[]).filter(source=>!items.some(item=>item.sourceSpan.sourceId===source.id)).map(source=>source.id),blockers,ready:blockers.length===0,scope:'Clause decomposition and exact human digest review only; natural-language completeness is not proven by this ledger.'};
}

// ---------------------------------------------------------------------------
// Typed-mapping evaluation: assessment/3.
// ---------------------------------------------------------------------------
const NON_BEHAVIOR_COLLECTIONS=new Set(['goals','terms','roles','questions','acceptance','qualities']);
function observationTargetsFor({model,queryModule}){
 return buildObservationTargets({model,queryModule});
}
function collectItemObservations({item,observations}){
 const acceptanceObservations=[],scenarioObservations=[],queryObservations=[];
 for(const acceptanceId of item.acceptanceIds??[]){
  const criterion=observations.acceptance.get(acceptanceId);
  if(criterion)acceptanceObservations.push({id:criterion.id,scenarioIds:criterion.scenarioIds,executable:criterion.scenarioIds.length>0});
 }
 for(const observationId of item.observationIds??[]){
  const step=observations.steps.get(observationId);const query=observations.queries.get(observationId);
  if(step)scenarioObservations.push({id:step.id,scenarioId:step.scenarioId,actionId:step.actionId});
  else if(query)queryObservations.push({id:query.id});
 }
 return {acceptanceObservations,scenarioObservations,queryObservations};
}
const hasExecutableObservation=observations=>observations.acceptanceObservations.some(item=>item.executable)||observations.scenarioObservations.length>0||observations.queryObservations.length>0;

function ledgerScopeObjectIds(ledger){
 const ids=new Set();
 for(const item of ledger?.items??[]){
  for(const ref of item.objectRefs??[])if(typeof ref?.id==='string')ids.add(ref.id);
  for(const mapping of item.mappings??[])if(typeof mapping?.objectId==='string')ids.add(mapping.objectId);
  for(const evidence of item.ruleEvidence??[])if(typeof evidence?.objectId==='string')ids.add(evidence.objectId);
  for(const planId of item.semanticPlanIds??[])if(typeof planId==='string')ids.add(planId);
 }
 return [...ids].sort();
}
function specificationForScope({specification,model,ledger,semanticPlans,queryModule,qualityMeasurements,presentationBindings,scenarios}){
 if(specification)return specification;
 return {schema:'aisep-rdl-specification/1',model,queryModule:queryModule??null,
  semanticPlans:Array.isArray(semanticPlans)?semanticPlans:[],
  scenarios:Array.isArray(scenarios)?scenarios:[],
  presentationBindings:Array.isArray(presentationBindings)?presentationBindings:[],
  qualityMeasurements:Array.isArray(qualityMeasurements)?qualityMeasurements:[],
  provenance:{schema:'aisep-rdl-provenance/1',obligations:ledger??null,interpretations:[],sourceRelations:[]}};
}

function evaluateSourceObligationsV2({model,ledger,review=null,semanticPlans=null,queryModule=null,qualityMeasurements=null,presentationBindings=null,scenarios=null,specification=null,templatePins=null,sourceRelations=null}){
 const blockers=[],objects=objectLookup(model),coverage=[];
 const currentModelHash=modelHash(model),currentSourceSetHash=sourceSetHash(model);
 if(ledger.schema!==SOURCE_OBLIGATIONS_SCHEMA_V2)blockers.push({code:'SOURCE_OBLIGATION_LEDGER_INVALID',message:'Unknown obligation ledger schema'});
 const items=ledger.items??[];
 const scopeSpec=specificationForScope({specification,model,ledger,semanticPlans,queryModule,qualityMeasurements,presentationBindings,scenarios});
 let reviewScope=null,reviewScopeError=null;
 try{reviewScope=computeReviewScopeIdentity({specification:scopeSpec,obligationIds:items.map(item=>item.id),objectIds:ledgerScopeObjectIds(ledger),templatePins});}
 catch(error){reviewScopeError={code:'SOURCE_OBLIGATION_SCOPE_UNAVAILABLE',message:String(error?.message??error).slice(0,300)};}
 // T08 scoped reviews: a decision inherits when its *exact* scope identity and source
 // subset are unchanged. Only a review that carries the scope algorithm binds this
 // way; historical T03 reviews keep the frozen whole-digest behaviour below.
 const scoped=isScopedReviewRecord(review);
 let scopeStatus=null,reviewClassification=null;
 if(scoped){
  try{
   const currentScope=computeReviewScopeIdentity({specification:scopeSpec,obligationIds:review.obligationIds??[],objectIds:review.objectIds??[],sourceIds:review.sourceIds??[],templatePins});
   const changed=SCOPE_IDENTITY_FIELDS.filter(field=>review[field]!==currentScope[field]);
   if((review.templateHash??null)!==(currentScope.templateHash??null))changed.push('templateHash');
   const decisionTampered=typeof review.originalRecordHash==='string'&&review.originalRecordHash!==reviewDecisionHash(review);
   const ledgerDigestCurrent=review.ledgerHash===ledger.ledgerHash;
   let classification=null,sourceSnapshotKnown=true;
   if(Array.isArray(ledger.sourceIds))classification=classifyNewSources({beforeSourceIds:ledger.sourceIds,afterSources:model.sources??[],sourceRelations:Array.isArray(sourceRelations)?sourceRelations:[]});
   else if(ledger.sourceSetHash!==currentSourceSetHash)sourceSnapshotKnown=false;
   reviewClassification=classification;
   const scopeSourceIds=new Set(Array.isArray(review.sourceIds)?review.sourceIds:currentScope.sourceIds);
   const relatedBlocks=classification?classification.blocking.filter(item=>item.relatedSourceIds.some(id=>scopeSourceIds.has(id))):[];
   const unclassified=classification?classification.unclassified:[];
   const reasons=[];
   if(decisionTampered)reasons.push('decision-record-tampered');
   if(!ledgerDigestCurrent)reasons.push('ledger-changed');
   if(changed.length)reasons.push('scope-identity-changed');
   if(!sourceSnapshotKnown)reasons.push('source-snapshot-unknown');
   if(relatedBlocks.length)reasons.push(relatedBlocks.some(item=>item.kind==='conflict')?'source-conflict':'source-replaced');
   if(unclassified.length)reasons.push('unclassified-new-source');
   scopeStatus={schema:REVIEW_SCOPE_ALGORITHM,computed:true,current:reasons.length===0,changed:[...new Set(changed)],reasons,scopeHash:currentScope.scopeHash,sourceSubsetHash:currentScope.sourceSubsetHash,dependencyHash:currentScope.dependencyHash,semanticHash:currentScope.semanticHash,templateHash:currentScope.templateHash,sourceIds:currentScope.sourceIds,newSourceIds:classification?classification.newSourceIds:[],unclassifiedSourceIds:unclassified.map(item=>item.sourceId),relatedSourceIds:relatedBlocks.flatMap(item=>item.relatedSourceIds.filter(id=>scopeSourceIds.has(id))).sort()};
   if(!scopeStatus.current)blockers.push({code:'SOURCE_OBLIGATION_SCOPE_STALE',objectId:review.decisionId??'',reason:reasons[0],reasons,changed:scopeStatus.changed,message:'The human review scope identity is no longer current; re-review the changed obligations/objects/sources'});
  }catch(error){
   scopeStatus={schema:REVIEW_SCOPE_ALGORITHM,computed:false,current:false,changed:[],reasons:['scope-identity-failed'],error:String(error?.message??error).slice(0,300)};
   blockers.push({code:'SOURCE_OBLIGATION_SCOPE_STALE',reason:'scope-identity-failed',reasons:['scope-identity-failed'],changed:[],message:'The review scope identity could not be revalidated against the current specification'});
  }
 }
 if(!scoped||!scopeStatus?.computed){
  if(ledger.sourceSetHash!==currentSourceSetHash)blockers.push({code:'SOURCE_OBLIGATION_SOURCE_STALE',message:'Source set changed since the ledger was proposed'});
  if(ledger.modelHash!==currentModelHash)blockers.push({code:'SOURCE_OBLIGATION_MODEL_STALE',message:'Requirement model changed since the ledger was proposed'});
  for(const item of items)for(const ref of item.objectRefs){
   const object=objects.get(ref.id);
   if(!object||object.objectHash!==ref.objectHash)blockers.push({code:'SOURCE_OBLIGATION_OBJECT_STALE',objectId:ref.id,message:'Obligation object no longer matches its bound object hash'});
  }
  for(const item of items)for(const evidence of item.ruleEvidence??[]){
   const object=objects.get(evidence.objectId);
   if(!object)blockers.push({code:'OBLIGATION_RULE_EVIDENCE_OBJECT_UNKNOWN',objectId:item.id,relatedId:evidence.objectId,message:`Rule evidence cites unknown object ${String(evidence.objectId)}`});
   else if(evidence.objectHash&&evidence.objectHash!==object.objectHash)blockers.push({code:'OBLIGATION_RULE_EVIDENCE_OBJECT_STALE',objectId:item.id,relatedId:evidence.objectId,message:'Rule evidence target object changed since the obligation was proposed'});
  }
 }
 for(const item of items)if(['behavior','prohibition','exception'].includes(item.kind)&&item.representation!=='mapped')blockers.push({code:'SOURCE_OBLIGATION_INCOMPLETE',objectId:item.id,message:'A core behavior/prohibition/exception is explicitly missing, partial or conflicting; review may preserve the fact but the specification is not ready.'});
 const ignorable=/^\s*[；;。、，,.]\s*$/;
 for(const source of model.sources??[]){
  const ranges=items.filter(item=>item.sourceSpan.sourceId===source.id).map(item=>[item.sourceSpan.start,item.sourceSpan.end]).sort((a,b)=>a[0]-b[0]);
  const merged=[];for(const range of ranges){if(merged.length&&range[0]<=merged.at(-1)[1])merged[merged.length-1][1]=Math.max(merged.at(-1)[1],range[1]);else merged.push([...range]);}
  const uncovered=[];let cursor=0;for(const [start,end] of merged){if(start>cursor)uncovered.push([cursor,start]);cursor=Math.max(cursor,end);}if(cursor<source.text.length)uncovered.push([cursor,source.text.length]);
  const meaningful=uncovered.filter(([start,end])=>!/^\s*[；;。、，,.]\s*$/.test(source.text.slice(start,end)));
  coverage.push({sourceId:source.id,length:source.text.length,coveredRanges:merged,uncoveredRanges:meaningful.map(([start,end])=>({start,end,text:source.text.slice(start,end).slice(0,200)}))});
  if(meaningful.length)blockers.push({code:'SOURCE_OBLIGATION_SPAN_UNCOVERED',objectId:source.id,message:'Source has non-ignorable text not covered by any obligation span'});
 }
 const targets=buildSemanticTargets({model,queryModule,qualityMeasurements,presentationBindings});
 const observations=observationTargetsFor({model,queryModule});
 const plans=Array.isArray(semanticPlans)?semanticPlans:[];
 const planById=new Map(plans.filter(isObject).map(plan=>[plan.id,plan]));
 const mappingEvidence=[],observationCoverage=[];
 for(const item of items){
  const combined=[];
  for(const mapping of item.mappings??[])combined.push(mapping);
  for(const planId of item.semanticPlanIds??[]){
   if(semanticPlans===null||semanticPlans===undefined)blockers.push({code:'OBLIGATION_SEMANTIC_MAPPING_REQUIRED',objectId:item.id,reason:'semantic-plans-unavailable',message:'Obligation cites semantic plans but the current specification has no semanticPlans input'});
   else if(!planById.has(planId))blockers.push({code:'OBLIGATION_SEMANTIC_MAPPING_REQUIRED',objectId:item.id,reason:'semantic-plan-missing',message:`Obligation cites missing semantic plan ${planId}`});
  }
  for(const plan of plans)if(isObject(plan)&&Array.isArray(plan.obligationIds)&&plan.obligationIds.includes(item.id))for(const mapping of plan.mappings??[])combined.push({...mapping,planId:plan.id});
  const resolved=resolveSemanticMappings({mappings:combined,targets,observations,model,objectIdPrefix:item.id,pathPrefix:'/mappings'});
  for(const diagnostic of resolved.diagnostics)blockers.push({code:'OBLIGATION_SEMANTIC_MAPPING_REQUIRED',objectId:item.id,reason:'invalid-mapping',path:diagnostic.path,message:diagnostic.message});
  const itemObservations=collectItemObservations({item,observations});
  const mappingObservations=resolved.resolved.map(entry=>({acceptanceObservations:entry.acceptanceObservations,scenarioObservations:entry.scenarioObservations,queryObservations:entry.queryObservations}));
  const observation={obligationId:item.id,kind:item.kind,...itemObservations,covered:hasExecutableObservation(itemObservations)||mappingObservations.some(hasExecutableObservation),noticeOnly:resolved.resolved.length>0&&resolved.resolved.every(entry=>entry.commandNoticeOnly)};
  observationCoverage.push(observation);
  const emptyObjectRefs=(item.objectRefs??[]).length===0;
  const goalOnlyRefs=(item.objectRefs??[]).length>0&&(item.objectRefs??[]).every(ref=>NON_BEHAVIOR_COLLECTIONS.has(ref.collection)||ref.ownerId!==undefined&&NON_BEHAVIOR_COLLECTIONS.has(ref.collection));
  const typedMappings=resolved.resolved.map(entry=>({slot:entry.slot,targetKind:entry.targetKind,objectId:entry.objectId,objectHash:entry.objectHash,path:entry.path,resolvedPathHash:entry.resolvedPathHash,acceptanceIds:entry.acceptanceIds,observationIds:entry.observationIds,commandNoticeOnly:entry.commandNoticeOnly,...(entry.planId?{planId:entry.planId}:{})}));
  const hasBehavior=hasTypedBehaviorMapping(resolved.resolved);
  mappingEvidence.push({obligationId:item.id,kind:item.kind,representation:item.representation,emptyObjectRefs,goalOnlyRefs,hasBehaviorMapping:hasBehavior,typedMappings,semanticPlanIds:[...(item.semanticPlanIds??[])]});
  const isCoreMapped=['behavior','prohibition','exception'].includes(item.kind)&&item.representation==='mapped';
  if(isCoreMapped&&!hasBehavior)blockers.push({code:'OBLIGATION_SEMANTIC_MAPPING_REQUIRED',objectId:item.id,reason:emptyObjectRefs?'empty-objectRefs':goalOnlyRefs?'goal-only-objectRefs':'missing-typed-mapping',message:'A mapped behavior/prohibition/exception requires a resolvable command/query/invariant mapping with a path inside the target object; a goal/name reference or empty objectRefs is not an implementation'});
  if(isCoreMapped&&!observation.covered)blockers.push({code:'OBLIGATION_OBSERVATION_REQUIRED',objectId:item.id,reason:'no-executable-observation',message:'A mapped behavior needs an executable acceptance, scenario or query observation; intent alone is not acceptance'});
  if(item.kind==='observation'&&item.representation==='mapped'){
   const projection=resolved.resolved.some(entry=>entry.targetKind==='query'&&entry.path.startsWith('/projection'));
   const scenarioObservation=observation.scenarioObservations.length>0||resolved.resolved.some(entry=>entry.scenarioObservations.length>0);
   const queryObservation=observation.queryObservations.length>0||resolved.resolved.some(entry=>entry.queryObservations.length>0);
   if(!projection&&!scenarioObservation&&!queryObservation){
    if(observation.noticeOnly)blockers.push({code:'OBLIGATION_OBSERVATION_QUERY_REQUIRED',objectId:item.id,reason:'command-notice-not-persisted-query',message:'An observation obligation mapped only to a command notice does not satisfy a persisted field plus historical query; map a query projection or a scenario observation'});
    else blockers.push({code:'OBLIGATION_OBSERVATION_REQUIRED',objectId:item.id,reason:'observation-not-mapped',message:'An observation obligation must land on a query projection, a command notice plus persisted field, or a scenario observation'});
   }
  }
  if(item.kind==='quality'&&item.representation==='mapped'&&!resolved.resolved.some(entry=>entry.targetKind==='quality'))blockers.push({code:'OBLIGATION_SEMANTIC_MAPPING_REQUIRED',objectId:item.id,reason:'quality-mapping-missing',message:'A mapped quality obligation requires a quality target mapping (measurement contract), not a behavior label'});
  if(item.kind==='delivery'&&item.representation==='mapped'&&!observation.covered)blockers.push({code:'OBLIGATION_OBSERVATION_REQUIRED',objectId:item.id,reason:'delivery-observation-missing',message:'A mapped delivery obligation requires an acceptance/scenario observation'});
 }
 const mappingEvidenceHash=hashBytes(JSON.stringify(mappingEvidence));
 const observationCoverageHash=hashBytes(JSON.stringify(observationCoverage));
 let reviewCurrent=false,reviewStatus='required';
 if(!review){
  blockers.push({code:'SOURCE_OBLIGATION_REVIEW_REQUIRED',message:'Human review of the exact typed-mapping ledger digest is required'});
 }else if(scoped){
  reviewCurrent=Boolean(scopeStatus?.computed&&scopeStatus.current&&review.ledgerHash===ledger.ledgerHash);
  reviewStatus=reviewCurrent?'current':'scope-stale';
 }else{
  if(review.ledgerHash!==ledger.ledgerHash||review.sourceSetHash!==ledger.sourceSetHash||review.modelHash!==ledger.modelHash)blockers.push({code:'SOURCE_OBLIGATION_REVIEW_STALE',message:'Human obligation review does not match the current ledger/source/model digest'});
  else if(review.assessmentVersion!==ASSESSMENT_VERSION_V3)blockers.push({code:'SOURCE_OBLIGATION_REVIEW_STALE',message:`Human review binds ${String(review.assessmentVersion)} but the typed-mapping scheduler requires ${ASSESSMENT_VERSION_V3}`});
  else if(review.mappingEvidenceHash!==mappingEvidenceHash||review.observationCoverageHash!==observationCoverageHash)blockers.push({code:'SOURCE_OBLIGATION_REVIEW_STALE',message:'Human review must bind the current typed mapping evidence and observation coverage'});
  reviewCurrent=Boolean(review&&ledger.modelHash===currentModelHash&&ledger.sourceSetHash===currentSourceSetHash&&review.ledgerHash===ledger.ledgerHash&&review.sourceSetHash===ledger.sourceSetHash&&review.modelHash===ledger.modelHash&&review.assessmentVersion===ASSESSMENT_VERSION_V3&&review.mappingEvidenceHash===mappingEvidenceHash&&review.observationCoverageHash===observationCoverageHash);
  reviewStatus=reviewCurrent?'current':(blockers.some(item=>item.code==='SOURCE_OBLIGATION_REVIEW_STALE')?'stale':'required');
 }
 const counts={total:items.length,byKind:Object.fromEntries([...kindsV2].map(kind=>[kind,items.filter(item=>item.kind===kind).length])),byRepresentation:Object.fromEntries([...representations].map(representation=>[representation,items.filter(item=>item.representation===representation).length])),mapped:items.filter(item=>item.representation==='mapped').length,missing:items.filter(item=>item.representation==='missing').length,conflicting:items.filter(item=>item.representation==='conflicting').length,partial:items.filter(item=>item.representation==='partial').length};
 return {schema:SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2,assessmentVersion:ASSESSMENT_VERSION_V3,ledgerHash:ledger.ledgerHash??null,sourceSetHash:currentSourceSetHash,modelHash:currentModelHash,items,counts,sourceCoverage:coverage,mappingEvidence,observationCoverage,mappingEvidenceHash,observationCoverageHash,reviewCurrent,reviewStatus,reviewScope:reviewScope??null,reviewScopeError:reviewScopeError??null,reviewScopeStatus:scopeStatus,reviewClassification:reviewClassification?{schema:reviewClassification.schema,newSourceIds:reviewClassification.newSourceIds,classifications:reviewClassification.classifications,complete:reviewClassification.complete}:null,review:review??null,unreviewedSourceIds:(model.sources??[]).filter(source=>!items.some(item=>item.sourceSpan.sourceId===source.id)).map(source=>source.id),blockers,ready:blockers.length===0,scope:'Typed slot mappings and executable observation coverage plus exact human digest review; a scoped review inherits only when its exact scope identity and source subset are unchanged. Natural-language entailment is still not proven by this ledger.'};
}

export function evaluateSourceObligations({model,ledger,review=null,...options}){
 if(ledger?.schema===SOURCE_OBLIGATIONS_SCHEMA_V2)return evaluateSourceObligationsV2({model,ledger,review,...options});
 return evaluateSourceObligationsLegacy({model,ledger,review});
}

export function createObligationReview({evaluation,reviewText,authority='local_human_review',recordedAt=new Date().toISOString(),revision}){
 if(!evaluation||!evaluation.ledgerHash)fail('SOURCE_OBLIGATION_REVIEW_REQUIRED','A current ledger digest is required before review');
 if(typeof reviewText!=='string'||!reviewText.trim())fail('SOURCE_OBLIGATION_REVIEW_INVALID','reviewText is required');
 const typed=evaluation.schema===SOURCE_OBLIGATION_EVALUATION_SCHEMA_V2;
 const legacy={schema:'aisep-source-obligation-review/1',assessmentVersion:evaluation.assessmentVersion??ASSESSMENT_VERSION,ledgerHash:evaluation.ledgerHash,sourceSetHash:evaluation.sourceSetHash,modelHash:evaluation.modelHash,reviewText:reviewText.trim().slice(0,10000),authority,recordedAt,revision};
 if(!typed)return legacy;
 // T08: a typed review record binds the exact immutable decision payload plus the
 // scope identity it reviewed, so a later revision can inherit it by identity.
 const record={...legacy,schema:'aisep-source-obligation-review/2',subject:'source-obligations',decision:'accepted',mappingEvidenceHash:evaluation.mappingEvidenceHash,observationCoverageHash:evaluation.observationCoverageHash};
 if(evaluation.reviewScope){
  try{return applyReviewScopeIdentity(record,evaluation.reviewScope);}catch{/* fall back to the legacy whole-digest review below */}
 }
 return record;
}

function amendSourceObligationsV2({model,ledger,edits,reviewText,revision,options={}}){
 const versionSchema=SOURCE_OBLIGATIONS_SCHEMA_V2;
 const active=new Map((ledger.items??[]).map(item=>[item.id,item])),history=Array.isArray(ledger.history)?structuredClone(ledger.history):[],merged=[];
 for(const edit of edits){
  if(!exact(edit,['kind','oldIds','reason',...(edit.kind==='retire'?[]:['newProposals'])]))fail('SOURCE_OBLIGATION_AMEND_INVALID','Amend edit shape is closed');
  if(!['merge','retire','supersede'].includes(edit.kind))fail('SOURCE_OBLIGATION_AMEND_INVALID','Unknown amend kind');
  if(!Array.isArray(edit.oldIds)||!edit.oldIds.length||edit.oldIds.some(id=>!active.has(id)))fail('SOURCE_OBLIGATION_AMEND_INVALID','oldIds must be active obligation ids');
  if(typeof edit.reason!=='string'||!edit.reason.trim())fail('SOURCE_OBLIGATION_AMEND_INVALID','reason is required');
  history.push({kind:edit.kind,oldIds:edit.oldIds.map(id=>structuredClone(active.get(id))),reason:edit.reason.slice(0,1000),newIds:[],recordedAt:new Date().toISOString()});
  for(const id of edit.oldIds)active.delete(id);
  if(edit.kind!=='retire'){
   const proposed=Array.isArray(edit.newProposals)?edit.newProposals:[];
   if(!proposed.length)fail('SOURCE_OBLIGATION_AMEND_INVALID','merge/supersede needs newProposals');
   for(const proposal of proposed){
    const replacement=proposeSourceObligations({model,previousLedger:{...ledger,reviewConfirmedAt:undefined},proposed:[proposal],expectedRevision:revision,schema:versionSchema,...options});
    const item={...replacement.items[0],...{amendedFrom:edit.oldIds.slice()}};
    merged.push(item);history.at(-1).newIds.push(item.id);
   }
  }
 }
 const items=[...active.values(),...merged].sort((a,b)=>a.sourceSpan.sourceId.localeCompare(b.sourceSpan.sourceId)||a.sourceSpan.start-b.sourceSpan.start||a.ordinal-b.ordinal);
 if(new Set(items.map(item=>item.id)).size!==items.length)fail('SOURCE_OBLIGATION_AMEND_INVALID','Amend produced duplicate obligation ids; use distinct replacement proposals');
 const core={...ledger,items,history,revision};
 const result={...core,ledgerHash:ledgerContentHash(core),amendedAt:new Date().toISOString(),reviewText:reviewText?.trim().slice(0,10000)??''};
 return result;
}

export function amendSourceObligations({model,ledger,edits,reviewText,revision,...options}){
 if(!ledger)fail('SOURCE_OBLIGATION_LEDGER_MISSING','Cannot amend without a ledger');
 if(ledger.schema===SOURCE_OBLIGATIONS_SCHEMA_V2)return amendSourceObligationsV2({model,ledger,edits,reviewText,revision,options});
 if(!Array.isArray(edits)||!edits.length||edits.length>8)fail('SOURCE_OBLIGATION_AMEND_INVALID','Amend requires 1..8 edits');
 const active=new Map((ledger.items??[]).map(item=>[item.id,item])),history=Array.isArray(ledger.history)?structuredClone(ledger.history):[],merged=[];
 for(const edit of edits){
  if(!exact(edit,['kind','oldIds','reason',...(edit.kind==='retire'?[]:['newProposals'])]))fail('SOURCE_OBLIGATION_AMEND_INVALID','Amend edit shape is closed');
  if(!['merge','retire','supersede'].includes(edit.kind))fail('SOURCE_OBLIGATION_AMEND_INVALID','Unknown amend kind');
  if(!Array.isArray(edit.oldIds)||!edit.oldIds.length||edit.oldIds.some(id=>!active.has(id)))fail('SOURCE_OBLIGATION_AMEND_INVALID','oldIds must be active obligation ids');
  if(typeof edit.reason!=='string'||!edit.reason.trim())fail('SOURCE_OBLIGATION_AMEND_INVALID','reason is required');
  history.push({kind:edit.kind,oldIds:edit.oldIds.map(id=>structuredClone(active.get(id))),reason:edit.reason.slice(0,1000),newIds:[],recordedAt:new Date().toISOString()});
  for(const id of edit.oldIds)active.delete(id);
  if(edit.kind!=='retire'){
   const proposed=Array.isArray(edit.newProposals)?edit.newProposals:[];
   if(!proposed.length)fail('SOURCE_OBLIGATION_AMEND_INVALID','merge/supersede needs newProposals');
   for(const proposal of proposed){
    const replacement=proposeSourceObligations({model,previousLedger:{...ledger,reviewConfirmedAt:undefined},proposed:[proposal],expectedRevision:revision});
    const item={...replacement.items[0],...{amendedFrom:edit.oldIds.slice()}};
    merged.push(item);history.at(-1).newIds.push(item.id);
   }
  }
 }
 const items=[...active.values(),...merged].sort((a,b)=>a.sourceSpan.sourceId.localeCompare(b.sourceSpan.sourceId)||a.sourceSpan.start-b.sourceSpan.start||a.ordinal-b.ordinal);
 if(new Set(items.map(item=>item.id)).size!==items.length)fail('SOURCE_OBLIGATION_AMEND_INVALID','Amend produced duplicate obligation ids; use distinct replacement proposals');
 const core={...ledger,items,history,revision};
 const result={...core,ledgerHash:ledgerContentHash(core),amendedAt:new Date().toISOString(),reviewText:reviewText?.trim().slice(0,10000)??''};
 return result;
}

/**
 * Explicit migration of a frozen /1 ledger to the typed-mapping /2 generation.
 * The original items/identity/history are preserved, but no new human review is
 * granted: the returned ledger must be reviewed again under assessment/3. The
 * result lists every mapped obligation that still lacks a typed mapping so the
 * gap is explicit rather than silently dropped.
 */
export function migrateSourceObligationsToV2({model,ledger,revision,queryModule=null,qualityMeasurements=null,presentationBindings=null}){
 if(!ledger)fail('SOURCE_OBLIGATION_LEDGER_MISSING','Cannot migrate without a ledger');
 if(ledger.schema!==SOURCE_OBLIGATIONS_SCHEMA)fail('SOURCE_OBLIGATIONS_MIGRATION_INVALID',`Only ${SOURCE_OBLIGATIONS_SCHEMA} can be migrated to ${SOURCE_OBLIGATIONS_SCHEMA_V2}`);
 if(ledger.modelHash!==modelHash(model)||ledger.sourceSetHash!==sourceSetHash(model))fail('SOURCE_OBLIGATIONS_MIGRATION_INVALID','Migration requires the current model/source set to match the frozen ledger');
 const proposed=ledger.items.map(item=>({sourceId:item.sourceSpan.sourceId,start:item.sourceSpan.start,end:item.sourceSpan.end,text:item.sourceSpan.text,kind:item.kind,ordinal:item.ordinal,objectRefs:item.objectRefs.map(ref=>ref.id),questionIds:item.questionIds,representation:item.representation,ruleEvidence:item.ruleEvidence.map(evidence=>({objectId:evidence.objectId,path:evidence.path,form:evidence.form,basis:evidence.basis.map(basis=>({sourceId:basis.sourceId,start:basis.start,end:basis.end})),assumptions:evidence.assumptions,...(evidence.objectHash?{objectHash:evidence.objectHash}:{})})),...(item.note?{note:item.note}:{})}));
 const migrated=proposeSourceObligations({model,proposed,expectedRevision:revision,schema:SOURCE_OBLIGATIONS_SCHEMA_V2,queryModule,qualityMeasurements,presentationBindings});
 const missingMappings=migrated.items.filter(item=>item.representation==='mapped'&&['behavior','prohibition','exception','observation'].includes(item.kind)).map(item=>({obligationId:item.id,kind:item.kind,reason:'no-typed-mapping',requiredTargetKinds:['command','query','invariant'],requiredObservation:'acceptance/scenario/query'}));
 const result={...migrated,history:Array.isArray(ledger.history)?structuredClone(ledger.history):[],...(ledger.reviewConfirmedAt?{reviewConfirmedAt:ledger.reviewConfirmedAt}:{}),migratedFrom:{schema:ledger.schema,ledgerHash:ledger.ledgerHash,reviewed:Boolean(ledger.reviewConfirmedAt),reviewRequired:true},reviewRequired:true};
 result.ledgerHash=ledgerContentHash(result);
 return {ledger:result,missingMappings,reviewRequired:true};
}
