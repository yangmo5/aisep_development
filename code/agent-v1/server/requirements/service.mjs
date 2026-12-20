// Generic requirements lifecycle. Model proposals never supply human authority.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {hash,hashBytes} from '../dsl/hash.mjs';
import {expressionSchema} from '../dsl/schema.mjs';
import {createRevisionStore,ProjectError} from '../dsl/project/revision-store.mjs';
import {createRequirementModel,compileRequirementModel,applyRequirementModelPatch,collectRequirementObjects,modelSchema,requirementModelLanguageSchema,migrateRequirementModelV2} from './model.mjs';
import {simulateRequirementModel,executeRequirementAction} from './simulator.mjs';
import {assessRequirementTemplates} from './templates.mjs';
import {localEditPatchSchema,localEditLimits,requirementObjectHash,requirementObjectPathHashes} from './local-edit.mjs';
import {questionResolutionPatchSchema,createSourceResolution,evaluateQuestionDispositions,assertReviewedDispositions} from './question-dispositions.mjs';
import {proposeSourceObligations,evaluateSourceObligations,createObligationReview,amendSourceObligations,migrateSourceObligationsToV2,ASSESSMENT_VERSION,SOURCE_OBLIGATIONS_SCHEMA_V2,assessmentVersionFor,sourceSetHash} from './source-obligations.mjs';
import {auditRuleEvidence} from './rule-audit.mjs';
import {assessTemplateManifest,isTemplatePinsCurrent} from './template-manifest.mjs';
import {buildRequirementsPackageV3,computeRequirementsPackagePins,verifyRequirementsPackageV3} from './package-v3.mjs';
import {buildRequirementsPackageV4,computeRequirementsPackagePinsV4,verifyRequirementsPackageV4} from './package-v4.mjs';
import {writeRequirementsPackageFileExclusive} from './package-evidence.mjs';
import {compileRequirementSpecification} from './specification.mjs';
import {compileQualityMeasurements,qualityMeasurementGaps,computeQualityMeasurementIdentity,PENDING_IMPLEMENTATION_VALIDATION} from './quality-measurement.mjs';
import {appendMeasurementRecord,emptyMeasurementFeed,measurementFeedSummary,operatorPassed} from './quality-measurement-feed.mjs';
import {SPECIFICATION_SCHEMA,PROVENANCE_SCHEMA,QUERY_MODULE_SCHEMA,canonicalHash} from './identity.mjs';
import {validateSemanticPlans} from './semantic-plan.mjs';
import {simulateRequirementSpecification,SCENARIO_EXECUTION_SCHEMA,SCENARIO_V2_SCHEMA} from './scenario-v2.mjs';
import {executeQuery,QUERY_RESULT_SCHEMA,QUERY_EXECUTION_IDENTITY_SCHEMA} from './query-executor.mjs';
import {routeFeedback,FEEDBACK_MODES,MAX_FEEDBACK_TEXT} from './feedback.mjs';
import {evaluateRequirementChange,migrateRequirementIds,requirementChangeIdentity,ID_MIGRATION_SCHEMA} from './change-transaction.mjs';
import {reconcileVerificationDebts,applyDebtDecision,debtBlockers,debtSummary,openDebts,VERIFICATION_DEBT_SCHEMA,DEBT_DECISIONS} from './verification-debt.mjs';
import {validatePresentationBindings,verifyPresentationOnlyChange} from './presentation-bindings.mjs';
// T10: interaction-trace / query-list rules live in the shared browser module (same seam as
// T08's ui/requirements-model.js re-exported by semantic-view.mjs). This file only wires the
// trusted service actions; it does not implement a second execution or expectation engine.
import {
  serializeTraceForSave,validateTraceActualOnly,traceStale,buildAcceptanceSuggestion,
  INTERACTION_TRACE_SCHEMA,INTERACTION_TRACE_LIMITS,INTERACTION_TRACE_MODES,
} from '../../ui/requirements-trace.js';
import {
  REVIEW_SCOPE_ALGORITHM,
  REVIEW_INHERITANCE_SCHEMA,
  SCOPE_IDENTITY_FIELDS,
  applyReviewScopeIdentity,
  inheritRequirementReviews,
  isScopedReviewRecord,
} from './review-scope.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const storeFor=dir=>createRevisionStore({directory:path.join(path.resolve(dir),'dsl','requirements-model')});
// Model-proposable actions never grant human authority: authorize/answer/approve/run/export
// remain trusted-user only. `migrate-specification` and `validate-candidate` are mechanical
// composition transitions; they create no source, scenario, approval or acceptance evidence.
const modelActions=new Set(['initialize','patch','migrate-specification','validate-candidate']);
const actionFields={initialize:['title','text'],'import-history':['title'],patch:['patches','mode','expectedIdentity','patchEvidence'],replace:['model'],migrate:['targetSchema'],'migrate-specification':[],'validate-candidate':['specHash','sourceSetHash','validationPolicy'],answer:['questionId','text'],feedback:['text','supersedesSourceId','conflictSourceIds','context','mode'],approve:['reviewText','coverage','reviewedDispositions','obligationReview'],'review-disposition':['proposalId','proposalHash','decision','reviewText'],'amend-obligations':['expectedLedgerHash','edits','reviewText'],'migrate-obligations':['expectedLedgerHash'],run:[],explore:['entityId','state','actionId','actorRoles','input'],'explore-query':['queryId','world','actorRoles','actorId','input'],'save-trace':['trace'],'create-acceptance-suggestion':['traceId','scenarioId','name','expected','basis','confirmed','sourceRefs','acceptanceIds'], 'sync-source':['reviewText','expectedSourceHash'],'review-verification-debt':['debtId','decision','reviewText','basisSourceIds','expectedIdentity'],'record-quality-measurement':['record'],'migrate-id':['mapping','mode'],export:[]};
// N01: the closed identity a caller must echo to prove which snapshot it wrote against.
// `expectedRevision` (the store CAS counter) and `expectedIdentity.revision` must agree;
// a stale specHash/sourceSetHash is rejected inside the mutate callback after comparing
// the exact current record, never by trusting the request.
const EXPECTED_IDENTITY_FIELDS=Object.freeze(['revision','specHash','sourceSetHash']);
// Stage/mode contract for the composed specification (§2.5). These constants are also the
// single source of truth for the HTTP closure check in server/index.mjs.
const COMPOSITION_SCHEMA='aisep-rdl-composition/1';
const COMPOSITION_VALIDATION_SCHEMA='aisep-rdl-composition-validation/1';
const COMPOSITION_MIGRATION_SCHEMA='aisep-rdl-specification-migration/1';
const APPROVED_BASELINE_SCHEMA='aisep-rdl-approved-baseline/1';
const COMPOSITION_STAGES=Object.freeze(['draft','validated','approved']);
const COMPOSITION_MODES=Object.freeze(['draft','validated']);
const COMPOSED_OP_FIELDS=Object.freeze({
 'upsert-query':['op','query','expectedObjectHash'],
 'remove-query':['op','id','expectedObjectHash'],
 'upsert-plan':['op','plan','expectedObjectHash'],
 'remove-plan':['op','id','expectedObjectHash'],
 'upsert-scenario-v2':['op','scenario','expectedObjectHash'],
 'remove-scenario-v2':['op','id','expectedObjectHash'],
 'set-bindings':['op','bindings','expectedBindingsHash'],
 'upsert-quality-measurement':['op','measurement','expectedObjectHash'],
 'remove-quality-measurement':['op','id','expectedObjectHash'],
});
const COMPOSED_OP_OPTIONAL_FIELDS=Object.freeze({'upsert-query':['moduleId'],'remove-query':['moduleId']});
const HASH_TEXT_RE=/^[a-f0-9]{64}$/;
/** Closed action/field contract exposed for the HTTP route and tool-schema parity checks. */
export function requirementsActionContract(){
 return Object.freeze({actions:Object.freeze([...Object.keys(actionFields)]),fields:Object.freeze(Object.fromEntries(Object.entries(actionFields).map(([action,fields])=>[action,Object.freeze([...fields])]))),modelActions:Object.freeze([...modelActions]),modes:COMPOSITION_MODES,stages:COMPOSITION_STAGES,composedPatchOps:Object.freeze(Object.keys(COMPOSED_OP_FIELDS)),expectedIdentityFields:EXPECTED_IDENTITY_FIELDS,compositionSchema:COMPOSITION_SCHEMA,validationSchema:COMPOSITION_VALIDATION_SCHEMA,migrationSchema:COMPOSITION_MIGRATION_SCHEMA,approvedBaselineSchema:APPROVED_BASELINE_SCHEMA,specificationSchema:SPECIFICATION_SCHEMA});}
const collections=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
const sourceFiles={'requirements-ir':'requirements-ir.json','requirements-history':'requirements.json'};
const fail=(code,message,diagnostics)=>{throw new ProjectError(`REQUIREMENTS_${code}`,message,diagnostics?{diagnostics}:{});};
function compactSchema(schema){
 let expressions=false;
 const compact=value=>{
  if(Array.isArray(value))return value.map(compact);
  if(!value||typeof value!=='object')return value;
  if(value.$defs?.expression===expressionSchema){expressions=true;return {$ref:'#/$defs/expression'};}
  return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,compact(item)]));
 };
 const syntax=compact(schema);return expressions?{...syntax,$defs:{expression:expressionSchema}}:syntax;
}
function languageReference(collection,currentSchema='aisep-requirements-model/1'){
 if(currentSchema==='aisep-requirements-model/2'){
  const syntax=requirementModelLanguageSchema(currentSchema),schema=currentSchema;
  const expressions=['literal','field','hasRole','required','not','all','any','compare','in','arithmetic','if','list','record','get','variable','map','filter','every','some','concat','count','sum','only','text'];
  const notes='Finite explicit world state uses all declared entity field IDs; inputs use their declared IDs. All effects read pre-state, then all entity invariants pass before atomic publish. Safe integers only; add/subtract identical units; multiply requires one unit 1. Typed empty sum=0, every=true, some=false; only requires exactly one item. Lists <=256, record fields <=64, type depth <=8, evaluation steps <=20000. No real clock or external integration.';
  if(collections.includes(collection))return {schema,collection,syntax:{...syntax.properties[collection].items,$defs:syntax.$defs}};
  if(collection==='expressions')return {schema,collection,syntax:{$ref:'#/$defs/expression',$defs:syntax.$defs},notes};
  if(collection==='patches'){
   const reference=languageReference(collection);
   return {...reference,schema,localEditLimits,rules:[...reference.rules,{op:'edit',required:localEditPatchSchema.required,additionalProperties:false,syntax:localEditPatchSchema,description:'Edit a fully read current top-level object using its exact objectHash. Select exactly one precondition per path: expectedValue, expectedValueHash from object paths/pathHashes, or expectedMissing:true for a missing own object leaf. Paths are bounded JSON Pointers; root/id/reserved keys, missing parents, array additions and overlapping writes are forbidden. Hashes grant no read authority; all source, question and whole-candidate validation remains mandatory.'},{op:'propose-resolution',syntax:questionResolutionPatchSchema,description:'Preserve the unanswered question and propose a source interpretation in a separate ledger. Cite an exact UTF-16 range or a unique verbatim source quotation; stored evidence always retains canonical ranges. Provenance does not establish entailment. Pending interpretations require explicit human review; they never create an answer or approval.'}]};
  }
  if(collection!==undefined)fail('INPUT_INVALID','Unknown language collection; use a model collection, patches or expressions');
  return {schema,scope:notes,syntax,expressions,expressionNotes:notes,navigation:{view:'language',collections:[...collections,'patches','expressions']},workflow:'Read exact immutable sources; propose candidates; human-only migration, answers and approval; independent expectations precede replay; implementation verification remains pending.'};
 }
 const schema='aisep-requirements-model/1';
 if(collection!==undefined){
  if(collections.includes(collection))return {schema,collection,syntax:compactSchema(modelSchema.properties[collection].items)};
  if(collection==='expressions')return {schema,collection,syntax:{$ref:'#/$defs/expression',$defs:{expression:expressionSchema}},notes:'Use declared state/input field IDs; hasRole uses roleId. State/input values are raw scalars; effects assign simultaneously, then invariants check before publishing.'};
  if(collection==='patches')return {schema,collection,collections,limits:{minItems:1,maxItems:16,maxChars:48000},rules:[
   {op:'upsert',required:['op','collection','value'],additionalProperties:false,collection:'One listed collection',value:'Complete object matching read_requirements_model({view:"language",collection:<collection>}).syntax; replaces the object with the same value.id, or appends a new object. This is not a field merge.',example:{op:'upsert',collection:'goals',value:{id:'goal.example',text:'A sourced goal',sourceRefs:['source.initial']}}},
   {op:'remove',required:['op','collection','id'],additionalProperties:false,collection:'One listed collection',id:'Existing object ID in that collection; unknown IDs are rejected.',example:{op:'remove',collection:'goals',id:'goal.example'}},
   {op:'set-presentation',required:['op','value'],additionalProperties:false,value:'JSON object replacing the whole presentation object.',example:{op:'set-presentation',value:{heading:'Requirement review'}}}
  ],authority:'Sources and model metadata cannot be patched. Only human answers can create or change question answers. Unanswered blocking questions cannot be rewritten or removed; answered questions and their provenance are immutable. Proposals never authorize approval or execution.'};
  fail('INPUT_INVALID','Unknown language collection; use a model collection, patches or expressions');
 }
 return {schema,scope:'Finite single-entity state per scenario. Raw sources are immutable; proposals never authorize human decisions. External qualities are plans, not measured passes.',navigation:{view:'language',collections:[...collections,'patches','expressions'],usage:'Pass collection to read its exact item schema or focused reference.'},syntax:compactSchema(modelSchema),expressions:['literal','field','hasRole','required','not','all','any','compare','in'],expressionNotes:'Use declared state and input field IDs. Literal has valueType and value; compare has operator/left/right. Role lookup uses hasRole.roleId. Input/state hold raw scalars; effects assign simultaneously and invariants check before publishing.',patches:[{op:'upsert',collection:'goals',value:{id:'goal.example',text:'A sourced goal',sourceRefs:['source.initial']}},{op:'remove',collection:'goals',id:'goal.example'},{op:'set-presentation',value:{heading:'Requirement review'}}],workflow:'Read exact sources; propose model and clarification questions; human answers create immutable sources; propose sourced semantic edits; human reviews all source mappings and approves; independent authored scenarios execute; external verification remains pending.'};
}
function attachRepairDiagnostics(error){
 if(!Array.isArray(error.diagnostics)||!error.diagnostics.length)return error;
 const original=error.diagnostics,items=[];let shortened=false;
 for(const entry of original.slice(0,8)){
  const diagnostic=typeof entry==='string'?{code:'REQUIREMENTS_NOT_READY',message:entry}:entry;
  const item={code:String(diagnostic.code??'REQUIREMENTS_INVALID').slice(0,80),severity:diagnostic.severity??'error',objectId:String(diagnostic.objectId??'').slice(0,128),path:String(diagnostic.path??'').slice(0,1024),message:String(diagnostic.message??'Invalid requirement').slice(0,240)};
  if(String(diagnostic.path??'').length>1024){item.pathTruncated=true;shortened=true;}
  if(String(diagnostic.message??'').length>240)shortened=true;
  if(JSON.stringify([...items,item]).length>3000)break;
  items.push(item);
 }
 error.diagnostics=items;error.diagnosticCount=original.length;error.diagnosticsTruncated=shortened||items.length<original.length;
 error.message=`${String(error.message).slice(0,500)} ${JSON.stringify({diagnostics:items,diagnosticCount:original.length,diagnosticsTruncated:error.diagnosticsTruncated})}`;
 return error;
}
function text(value,label,max=20000){if(typeof value!=='string'||!value.trim()||value.length>max)fail('INPUT_INVALID',`${label} must be nonempty text (max ${max})`);return value;}
function exact(value,fields){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>fields.includes(key));}
function equal(a,b){return hash(a)===hash(b);}
function historySources(bytes){
 let document;try{document=JSON.parse(bytes.toString('utf8'));}catch{fail('SOURCE_MISSING','Original feedback history requires a valid requirements.json');}
 const entries=Array.isArray(document?.changes)?document.changes.filter(entry=>typeof entry?.feedback==='string'&&entry.feedback.trim()):[];
 if(!entries.length)fail('SOURCE_MISSING','No original nonempty changes[*].feedback records in requirements.json');
 return entries.map((entry,index)=>({id:`source.history.${index+1}`,kind:'imported',text:text(entry.feedback,'historical source',200000)}));
}
function sourceCurrent(dir,state){
 const file=sourceFiles[state.origin.kind];if(!file)return true;
 try{return hashBytes(fs.readFileSync(path.join(dir,file)))===state.origin.contentHash;}catch{return false;}
}
function historySyncPlan(state,sources){
 const feedbackHashes=sources.map(source=>hashBytes(source.text)),previousFeedbackHashes=Array.isArray(state.origin.feedbackHashes)?state.origin.feedbackHashes:null;
 const prefix=previousFeedbackHashes!==null&&previousFeedbackHashes.length<=feedbackHashes.length&&previousFeedbackHashes.every((value,index)=>value===feedbackHashes[index]);
 const pendingStart=prefix?previousFeedbackHashes.length:0;
 return {feedbackHashes,previousFeedbackHashes,pendingStart,historyMode:previousFeedbackHashes===null?'legacy-snapshot':prefix?(pendingStart<sources.length?'append':'metadata-only'):'snapshot'};
}
function sourceDriftPreview(dir,state,current){
 if(current||state.origin.kind!=='requirements-history')return null;
 try{
  const bytes=fs.readFileSync(path.join(dir,sourceFiles[state.origin.kind])),sources=historySources(bytes),plan=historySyncPlan(state,sources);
  return {kind:'requirements-history',valid:true,contentHash:hashBytes(bytes),historyMode:plan.historyMode,preservedSourceCount:state.model.sources.length,currentFeedbackCount:sources.length,addedSourceCount:sources.length-plan.pendingStart,
   feedbacks:sources.map((source,index)=>({index:index+1,text:source.text,pending:index>=plan.pendingStart}))};
 }catch{
  return {kind:'requirements-history',valid:false,error:{code:'REQUIREMENTS_SOURCE_PREVIEW_INVALID',message:'历史来源无效或无法读取：请修复原始反馈记录后刷新，已有来源仍保留。'}};
 }
}
function implementationHash(){
 const files=['requirements/model.mjs','requirements/local-edit.mjs','requirements/question-dispositions.mjs','requirements/source-obligations.mjs','requirements/semantic-plan.mjs','requirements/rule-audit.mjs','requirements/compilation-scheduler.mjs','requirements/compilation-agenda.mjs','requirements/semantic-view.mjs','requirements/template-manifest.mjs','requirements/package-v3.mjs','requirements/package-evidence.mjs','requirements/context-assembler.mjs','requirements/compiler.mjs','requirements/simulator.mjs','requirements/value-language-v2.mjs','requirements/templates.mjs','requirements/service.mjs','dsl/expressions.mjs','dsl/schema.mjs','dsl/hash.mjs','dsl/project/revision-store.mjs'];
 return hash(files.map(file=>({file,contentHash:hashBytes(fs.readFileSync(path.join(root,file)))})));
}
// T08 review scopes: which sources and semantic objects a decision actually covers.
function authoritySourceRelations(state){
 const legacy=Array.isArray(state.sourceRelations)?state.sourceRelations:[];
 const composed=state.specification&&Array.isArray(state.specification.provenance?.sourceRelations)?state.specification.provenance.sourceRelations:[];
 const source=legacy.length?legacy:composed;
 return source.filter(entry=>entry&&typeof entry==='object').map(entry=>({...entry}));
}
// Minimal composed-specification view for legacy states (no state.specification yet).
function specificationForEvaluation(state){
 if(state.specification)return state.specification;
 return {schema:SPECIFICATION_SCHEMA,model:state.model,queryModule:state.queryModule??null,
  semanticPlans:Array.isArray(state.semanticPlans)?state.semanticPlans:[],scenarios:[],presentationBindings:[],qualityMeasurements:[],
  provenance:{schema:PROVENANCE_SCHEMA,obligations:state.sourceObligations??null,interpretations:[],sourceRelations:[...(state.sourceRelations??[])]}};
}
// Template rules are part of a review scope (changing a rule invalidates the scope).
function templatePinsForReview(){
 try{return gateTemplateAssessment().pins??null;}catch{return null;}
}
function evaluate(model,ledger=[],options={}){
 const compiled=compileRequirementModel(model),templates=assessRequirementTemplates(model);
 const templateBlockers=[...(templates.gaps??[]).filter(g=>g.blocking),...(templates.diagnostics??[]).filter(d=>d.severity==='error')];
 const spec=compiled.readiness.specification;
 const original={...compiled,readiness:{...compiled.readiness,specification:{ready:spec.ready&&!templateBlockers.length,blockers:[...spec.blockers,...templateBlockers.map(g=>g.message??g.code)]}}};
 const questionDispositionEvaluation=evaluateQuestionDispositions(model,ledger,original,{sourceRelations:Array.isArray(options.sourceRelations)?options.sourceRelations:[]});
 const accepted=new Set(questionDispositionEvaluation.acceptedSourceResolutions.map(p=>p.questionId));
 const pending=new Set(questionDispositionEvaluation.pendingSourceResolutions.map(p=>p.questionId));
 const keep=d=>!(d&&typeof d==='object'&&d.code==='UNANSWERED_QUESTION'&&accepted.has(d.objectId));
 const specificationBlockers=questionDispositionEvaluation.specificationBlockers,simulationBlockers=original.readiness.simulation.blockers.filter(keep);
 const compilation={...original,diagnostics:original.diagnostics.filter(keep).map(d=>d.code==='UNANSWERED_QUESTION'&&pending.has(d.objectId)?{...d,code:'QUESTION_DISPOSITION_REVIEW_REQUIRED',message:'Source interpretation awaits explicit human specification review.'}:d),readiness:{...original.readiness,specification:{ready:original.valid&&!specificationBlockers.length,blockers:specificationBlockers},simulation:{ready:original.valid&&!simulationBlockers.length,blockers:simulationBlockers},review:{ready:questionDispositionEvaluation.readyForReview,blockers:questionDispositionEvaluation.reviewBlockers}}};
 return {compilation,templates,questionDispositionEvaluation};
}
function obligationEvaluationFor(state,review){
 const specification=specificationForEvaluation(state);
 return evaluateSourceObligations({model:authorityModel(state),ledger:authorityLedger(state),review,
  specification,templatePins:templatePinsForReview(),sourceRelations:authoritySourceRelations(state),
  semanticPlans:specification.semanticPlans??null,queryModule:specification.queryModule??null,
  qualityMeasurements:specification.qualityMeasurements??null,presentationBindings:specification.presentationBindings??null,
  scenarios:specification.scenarios??null});
}
function pinsFor(model,evaluation,sourceObligationEvaluation=null,templateAssessment=assessTemplateManifest()){
 const base={semanticHash:evaluation.compilation.semanticHash,templateHash:hash(evaluation.templates.selected),implementationHash:implementationHash(),dispositionSetHash:evaluation.questionDispositionEvaluation?.dispositionSetHash??evaluateQuestionDispositions(model).dispositionSetHash,templatePins:templateAssessment?.pins??null,templateManifestHash:hash(templateAssessment?.pins??null),templateManifestPinsHash:hash(templateAssessment?.pins??null)};
 if(model.schema!=='aisep-requirements-model/2')return base;
 // T08: the approval/run identity binds the complete current source set and the
 // exact review scope, so a locally inherited decision never becomes a new
 // whole-package approval on its own.
 return {...base,assessmentVersion:ASSESSMENT_VERSION,assessmentRuleVersion:sourceObligationEvaluation?.schema==='aisep-source-obligation-evaluation/2'?'requirements-assessment/3':assessmentVersionFor(null),ledgerHash:sourceObligationEvaluation?.ledgerHash??null,mappingEvidenceHash:sourceObligationEvaluation?.mappingEvidenceHash??null,observationCoverageHash:sourceObligationEvaluation?.observationCoverageHash??null,sourceSetHash:sourceSetHash(model),reviewScopeAlgorithm:REVIEW_SCOPE_ALGORITHM,reviewScopeHash:sourceObligationEvaluation?.reviewScope?.scopeHash??null,reviewScopeSourceSubsetHash:sourceObligationEvaluation?.reviewScope?.sourceSubsetHash??null,...(sourceObligationEvaluation?.review?{obligationReviewHash:hash(JSON.stringify(sourceObligationEvaluation.review))}:{})};
}
function isCurrent(entry,pins){return !!entry&&equal(entry.pins,pins);}
function changeBetween(before,after){
 const old=collectRequirementObjects(before),next=collectRequirementObjects(after),lookup=new Map(old.map(o=>[o.id,o]));
 const changed=next.filter(o=>!lookup.has(o.id)||!equal(findObject(before,o.id),findObject(after,o.id))).map(o=>o.id);
 const removed=old.filter(o=>!next.some(n=>n.id===o.id)).map(o=>o.id);
 const changedSet=new Set([...changed,...removed]);
 // Conservative: references in any semantic object expand the affected set.
 let grew=true;while(grew){grew=false;for(const o of next){if(changedSet.has(o.id))continue;const encoded=JSON.stringify(findObject(after,o.id));if([...changedSet].some(id=>encoded.includes(JSON.stringify(id)))){changedSet.add(o.id);grew=true;}}}
 const typeOf=(model,id)=>{for(const name of collections)for(const entry of model[name]??[]){if(entry.id===id)return name;for(const child of [...(entry.fields??[]),...(entry.inputFields??[]),...(entry.steps??[])])if(child.id===id)return name+'.'+name.slice(0,-1);}return 'unknown';};
 const byType=ids=>Object.fromEntries(ids.map(id=>[id,typeOf(after,id)]));
 return {changed,removed,affected:[...changedSet],changedByType:Object.fromEntries(changed.map(id=>[id,typeOf(after,id)])),removedByType:Object.fromEntries(removed.map(id=>[id,typeOf(before,id)])),affectedByType:byType([...changedSet]),policy:'conservative-reference-closure',semanticChanged:compileRequirementModel(before).semanticHash!==compileRequirementModel(after).semanticHash};
}
function findObject(model,id){
 for(const name of collections){for(const entry of model[name]??[]){if(entry.id===id)return entry;for(const f of [...(entry.fields??[]),...(entry.inputFields??[]),...(entry.steps??[])])if(f.id===id)return f;}}
 return null;
}
// ---------------------------------------------------------------------------
// T08 scoped review records: obligation reviews and question decisions bind their
// exact scope identity; an inherited decision keeps the original immutable payload.
// ---------------------------------------------------------------------------
const REVIEW_INHERITANCE_ACTIONS=Object.freeze(['patch','replace','migrate','answer','feedback','sync-source','amend-obligations','migrate-obligations','create-acceptance-suggestion']);
function annotateDispositionDecision(event,proposal){
 if(!proposal||proposal.scopeAlgorithm!==REVIEW_SCOPE_ALGORITHM)return event;
 if(!SCOPE_IDENTITY_FIELDS.every(field=>typeof proposal[field]==='string'&&HASH_TEXT_RE.test(proposal[field])))return event;
 try{
  return applyReviewScopeIdentity(event,{scopeHash:proposal.scopeHash,sourceSubsetHash:proposal.sourceSubsetHash,dependencyHash:proposal.dependencyHash,semanticHash:proposal.semanticHash,templateHash:proposal.templateHash??null,sourceIds:Array.isArray(proposal.sourceIds)?proposal.sourceIds:[],objectIds:Array.isArray(proposal.objectIds)?proposal.objectIds:[],obligationIds:[]});
 }catch{return event;}
}
function dispositionProposalById(state,id,proposalHash){
 const ledger=Array.isArray(state.questionDispositions)?state.questionDispositions:[];
 return ledger.find(item=>item?.kind==='resolve-from-source'&&item.id===id&&item.proposalHash===proposalHash)??null;
}
// Record why each prior local decision was (or was not) inherited after this write.
// The original decision records stay untouched in their own ledgers; this receipt is
// a derived view, never a second human event.
function recordReviewInheritance(state,beforeSpecification,revision){
 if(!beforeSpecification||!state.specification||!isScopedReviewRecord(state.sourceObligationReview)){state.reviewInheritance=null;return null;}
 try{
  const receipt=inheritRequirementReviews({before:beforeSpecification,after:state.specification,records:[state.sourceObligationReview],sourceRelations:authoritySourceRelations(state),templatePins:templatePinsForReview()});
  state.reviewInheritance={schema:REVIEW_INHERITANCE_SCHEMA,algorithm:REVIEW_SCOPE_ALGORITHM,revision,recordedAt:new Date().toISOString(),decision:receipt.decision,inherited:receipt.inherited,stale:receipt.stale,notInherited:receipt.notInherited,diagnostics:receipt.diagnostics,sourceClassification:{schema:receipt.sourceClassification.schema,newSourceIds:receipt.sourceClassification.newSourceIds,classifications:receipt.sourceClassification.classifications,complete:receipt.sourceClassification.complete},crossCheck:receipt.crossCheck,coverage:receipt.coverage};
  return state.reviewInheritance;
 }catch(error){
  state.reviewInheritance={schema:REVIEW_INHERITANCE_SCHEMA,algorithm:REVIEW_SCOPE_ALGORITHM,revision,recordedAt:new Date().toISOString(),error:{code:error?.code??'REVIEW_SCOPE_IDENTITY_FAILED',message:String(error?.message??error).slice(0,500)}};
  return state.reviewInheritance;
 }
}

// ---------------------------------------------------------------------------
// Composed specification integration (T06a / §2.5).
//
// `migrate-specification` moves authority from the legacy `state.model` to the
// single `state.specification` eight-field container. From that point on:
//   * `state.specification` is the only authoritative copy;
//   * `state.model`, `state.semanticPlans`, `state.sourceObligations` are a
//     read-only compatibility projection and are rewritten from the container on
//     every read/mutation (the legacy model/2 callers keep the old view);
//   * every composed write records a validation receipt and a `draft|validated`
//     stage; `validated` requires a full re-computation of structure, rule,
//     independent scenario replay and pending-review gates;
//   * `approvedBaselineRef` only points at an immutable historical approval and is
//     never reported as the current approval.
// ---------------------------------------------------------------------------
const APPROVAL_PENDING_CODES=Object.freeze(['SOURCE_OBLIGATION_REVIEW_REQUIRED','SOURCE_OBLIGATION_REVIEW_STALE']);
const isPlainObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const isComposedOp=op=>typeof op==='string'&&Object.hasOwn(COMPOSED_OP_FIELDS,op);
function requirementIssue(code,path,message,objectId=''){return {code:String(code).slice(0,80),severity:'error',objectId:String(objectId??'').slice(0,128),path:String(path??'').slice(0,512),message:String(message??'').slice(0,240)};}
function boundedIssueList(list,{max=8,maxMessage=200}={}){
 const source=Array.isArray(list)?list:[];const items=[];
 for(const entry of source.slice(0,max)){
  const item=typeof entry==='string'?{code:'REQUIREMENTS_NOT_READY',message:entry}:entry??{};
  items.push(requirementIssue(item.code??'REQUIREMENTS_INVALID',item.path??'',item.message??'Invalid requirement',item.objectId??''));
 }
 return {items,count:source.length,truncated:source.length>items.length};
}
function failDiagnostics(code,message,diagnostics){return fail(code,message,(diagnostics??[]).filter(item=>item&&item.severity!=='info').slice(0,16));}
// N01 §4: `expectedIdentity` is the caller's proof of which snapshot it acted on.
// Shape is validated before the transaction; the values are compared against the exact
// current record INSIDE the mutate callback. A pure-function hash check elsewhere can
// never substitute for this comparison.
function validateExpectedIdentityShape(identity,expectedRevision){
 if(!isPlainObject(identity))fail('INPUT_INVALID','expectedIdentity must be a JSON object with revision/specHash/sourceSetHash',[requirementIssue('REQUIREMENTS_INPUT_INVALID','/expectedIdentity','expectedIdentity must be a plain JSON object')]);
 for(const key of Object.keys(identity))if(!EXPECTED_IDENTITY_FIELDS.includes(key))fail('INPUT_INVALID',`expectedIdentity does not accept field ${key}`,[requirementIssue('REQUIREMENTS_INPUT_INVALID',`/expectedIdentity/${key}`,`expectedIdentity is closed and does not accept ${key}`)]);
 if(!Number.isSafeInteger(identity.revision)||identity.revision<0)fail('INPUT_INVALID','expectedIdentity.revision must be a nonnegative integer');
 if(expectedRevision!==undefined&&expectedRevision!==identity.revision)fail('INPUT_INVALID','expectedRevision and expectedIdentity.revision contradict each other; the caller must declare exactly one snapshot',[requirementIssue('REQUIREMENTS_INPUT_INVALID','/expectedIdentity/revision',`expectedRevision=${String(expectedRevision)} but expectedIdentity.revision=${identity.revision}`)]);
 for(const field of ['specHash','sourceSetHash'])if(!(field in identity)||(identity[field]!==null&&(typeof identity[field]!=='string'||!HASH_TEXT_RE.test(identity[field]))))fail('INPUT_INVALID',`expectedIdentity.${field} must be a lowercase SHA-256 digest or null`);
 return identity.revision;
}
function assertExpectedIdentity(state,identity,revision){
 if(!state.specification)fail('COMPOSITION_REQUIRED','expectedIdentity is only accepted on a composed specification; run action=migrate-specification first',[requirementIssue('REQUIREMENTS_COMPOSITION_REQUIRED','/expectedIdentity','A legacy model has no specHash to compare')]);
 const compiled=compileRequirementSpecification(state.specification);
 if(!compiled.valid)failDiagnostics('COMPOSITION_INVALID','The current composed candidate is not statically valid; expectedIdentity cannot be compared',compiled.diagnostics);
 const currentSpecHash=compiled.identity?.specHash??null,currentSourceSetHash=sourceSetHash(authorityModel(state));
 if(identity.specHash!==currentSpecHash)fail('COMPOSITION_STALE',`expectedIdentity.specHash does not match the current candidate head (revision ${revision}); refresh instead of writing against a stale snapshot`,[requirementIssue('REQUIREMENTS_COMPOSITION_STALE','/expectedIdentity/specHash',`expected ${String(currentSpecHash).slice(0,12)}… got ${String(identity.specHash).slice(0,12)}…`)]);
 if(identity.sourceSetHash!==currentSourceSetHash)fail('COMPOSITION_STALE',`expectedIdentity.sourceSetHash does not match the current source set (revision ${revision}); refresh instead of writing against a stale snapshot`,[requirementIssue('REQUIREMENTS_COMPOSITION_STALE','/expectedIdentity/sourceSetHash',`expected ${String(currentSourceSetHash).slice(0,12)}… got ${String(identity.sourceSetHash).slice(0,12)}…`)]);
 return {specHash:currentSpecHash,sourceSetHash:currentSourceSetHash};
}

// ---------------------------------------------------------------------------
// N02 change transaction + persistent verification debt.
//
// Every composed write runs the pure T07 transaction against the exact pre-write
// head this transaction is mutating. The service — not the model — produces
// `expectedIdentity`, so a caller cannot pin a baseline it never read. The
// transaction's unsatisfied review changes are folded into a PERSISTED ledger, which
// is what makes "draft → unrelated patch → restart → validate" unable to erase an
// unreviewed expectation or an uncovered capability.
// ---------------------------------------------------------------------------
const CHANGE_TRANSACTION_ACTIONS=new Set(['patch','replace','migrate','answer','feedback','sync-source','create-acceptance-suggestion','amend-obligations','migrate-obligations']);
function transactionModeFor(body){
 if(body.mode!==undefined)return COMPOSITION_MODES.includes(body.mode)?body.mode:'draft';
 return body.action==='validate-candidate'?'validated':'draft';
}
/** Replay injector for debt revalidation: same executor as the composed run. */
function debtReplayFor(specification){
 return scenarioIds=>{
  try{
   const compiled=compileRequirementSpecification(specification);
   const run=simulateRequirementSpecification(specification,{scenarioIds:[...scenarioIds],specIdentity:compiled.identity??null});
   const failures=(run.failures??[]).slice(0,8);
   return {passed:run.passed===true&&(run.blockedSteps??0)===0&&failures.length===0,scenarioIds:[...scenarioIds],failures,identity:run.identity??compiled.identity??null};
  }catch(error){
   return {passed:false,scenarioIds:[...scenarioIds],failures:[{code:'REPLAY_INVALID',message:String(error?.message??error).slice(0,200)}]};
  }
 };
}
function reconcileStateDebts(state,{reviewChanges=[],revision=null,baseline=null,reason='write'}={}){
 if(!state.specification)return {open:[],summary:null,ledger:state.verificationObligations??null};
 const result=reconcileVerificationDebts(state.verificationObligations??null,{reviewChanges,specification:state.specification,revision,baseline,replay:debtReplayFor(state.specification),reason});
 state.verificationObligations=result.ledger;
 state.verificationDebtSummary=result.summary;
 return result;
}
function failOpenDebts(ledger,revision,where){
 const blockers=debtBlockers(ledger,{revision});
 if(!blockers.length)return;
 fail('VERIFICATION_DEBTS_OPEN',`${where} requires every persistent verification debt to be resolved; ${blockers.length} debt(s) are still open`,blockers);
}
function requestPatchEvidence(body,trustedUser){
 if(body.patchEvidence===undefined)return undefined;
 // A model proposal may never certify its own expectation review. Only the trusted
 // human entry can attach `expectationReview`/feedback evidence.
 if(!trustedUser)fail('FORBIDDEN','patchEvidence (including expectationReview) can only be supplied by the trusted human entry; a model proposal must not certify its own review');
 return body.patchEvidence;
}
function applyChangeTransactionAndDebts(state,body,before,{mode,revision,action}={}){
 if(!state.specification||!before)return null;
 const baseline=requirementChangeIdentity(before,{revision});
 const transaction=evaluateRequirementChange({before,candidate:state.specification,expectedIdentity:baseline.expectedIdentity,patchEvidence:body.patchEvidence,mode,implementationHash:baseline.implementationHash});
 if(!transaction.valid)failDiagnostics('CHANGE_TRANSACTION_REJECTED','The composed change transaction rejected this write; no state was committed',transaction.diagnostics);
 const receipt=transaction.receipt??null;
 state.changeReceipt={schema:'aisep-rdl-change-receipt-store/1',action:action??body.action,revision,mode,valid:transaction.valid,publishable:transaction.publishable,before:{specHash:baseline.identity.specHash,sourceSetHash:baseline.sourceSetHash},after:{specHash:receipt?.afterIdentity?.specHash??null},changedObjects:receipt?.impact?.direct??[],affectedScenarioIds:receipt?.impact?.affectedScenarios??[],impact:receipt?.impact??null,replay:receipt?.replay??null,reviewChanges:transaction.reviewChanges,reviewDebtIds:[],expectationsRewritten:false,feedbackSourceId:receipt?.feedbackSourceId??null,receipt,recordedAt:new Date().toISOString()};
 const debt=reconcileStateDebts(state,{reviewChanges:transaction.reviewChanges,revision,baseline:{specHash:baseline.identity.specHash,sourceSetHash:baseline.sourceSetHash},reason:action??body.action});
 state.changeReceipt.reviewDebtIds=debt.open.map(item=>item.debtId);
 state.changeReceiptHistory=[...(state.changeReceiptHistory??[]).slice(-7),state.changeReceipt];
 return {transaction,debt,baseline};
}
function requestedMode(body,action){
 if(body.mode===undefined)return 'draft';
 if(!COMPOSITION_MODES.includes(body.mode))throw Object.assign(new ProjectError('REQUIREMENTS_INPUT_INVALID','mode must be draft or validated'),{diagnostics:[requirementIssue('REQUIREMENTS_INPUT_INVALID','/mode','mode must be draft or validated')]});
 return body.mode;
}
// T10: query exploration / trace / acceptance-suggestion helpers. They only reuse the
// existing executeQuery + scenario contracts; no second executor and no auto-expect.
const isPlainObjectLike=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function requirePlainObject(value,label,maxChars=200000){
 if(!isPlainObjectLike(value))fail('INPUT_INVALID',`${label} must be a JSON object; provide the complete explicit value instead of omitting it`);
 let size=0;try{size=JSON.stringify(value).length;}catch{fail('INPUT_INVALID',`${label} must be acyclic JSON`);}
 if(size>maxChars)fail('INPUT_INVALID',`${label} exceeds the ${maxChars} character bound`);
 return value;
}
function currentComposedIdentity(state){
 const compiled=compiledSpecOrFail(state);
 return compiled;
}
function readOnlyObservationView(dir,record,result){
 // Exploration never commits: the returned view is the current candidate view plus the
 // actual observation. No revision bump, no approval/acceptance claim.
 return {...viewFrom(dir,record),result};
}
// Locate the authority record used by reads/pins: the composed container wins.
function authorityModel(state){return state.specification?state.specification.model:state.model;}
function authorityLedger(state){return state.specification?(state.specification.provenance?.obligations??null):(state.sourceObligations??null);}
function syncProjectionFromSpecification(state){
 if(!state.specification)return;
 state.model=state.specification.model;
 state.semanticPlans=state.specification.semanticPlans;
 state.sourceObligations=state.specification.provenance?.obligations??null;
}
function moduleCounts(specification){
 const model=specification?.model??{};
 return {sources:Array.isArray(model.sources)?model.sources.length:0,queries:specification?.queryModule?.queries?.length??0,semanticPlans:specification?.semanticPlans?.length??0,scenarios:specification?.scenarios?.length??0,presentationBindings:specification?.presentationBindings?.length??0,qualityMeasurements:specification?.qualityMeasurements?.length??0};
}
function compiledSpecOrFail(state){
 const compiled=compileRequirementSpecification(state.specification);
 if(!compiled.valid)failDiagnostics('COMPOSITION_INVALID','Composed specification is not statically valid',compiled.diagnostics);
 return compiled;
}
// ---------------------------------------------------------------------------
// N03 shared quality readiness.
//
// One no-side-effect evaluation of the *static* measurement contract, reused by the
// service gates and (through composition.validation.gates.quality) by the package and
// the consumer. A complete contract is publishable at `pending_implementation_validation`;
// a real measurement is separate evidence and is never self-asserted here.
// ---------------------------------------------------------------------------
function qualityReadinessFor(specification,qualityMeasurementFeed=null){
 const model=specification?.model??{};
 const declared=Array.isArray(model.qualities)?model.qualities.length:0;
 const measurements=Array.isArray(specification?.qualityMeasurements)?specification.qualityMeasurements:[];
 const required=declared>0||measurements.length>0;
 const empty={schema:'aisep-rdl-quality-readiness/1',required:false,valid:true,complete:true,contract:null,identity:null,statuses:[],gaps:[],diagnostics:[],blockers:[]};
 if(!required)return empty;
 let compiled;
 try{
  // N03: a trusted measurement feed (recorded only by the local runner through a trusted
  // action) is the only thing that can move a contract off pending_implementation_validation.
  const verifiedMeasurements=Array.isArray(qualityMeasurementFeed?.records)?qualityMeasurementFeed.records:[];
  compiled=compileQualityMeasurements(measurements,{model,verifiedMeasurements});
 }catch(error){
  return {...empty,required:true,valid:false,complete:false,blockers:[{code:'QUALITY_MEASUREMENT_CONTRACT_INVALID',severity:'error',path:'/qualityMeasurements',objectId:'',message:String(error?.message??error).slice(0,240)}]};
 }
 const gaps=qualityMeasurementGaps({model,measurements});
 const blockers=[];
 if(compiled.valid!==true||compiled.complete!==true){
  blockers.push({code:'QUALITY_MEASUREMENT_CONTRACT_NOT_READY',severity:'error',path:'/qualityMeasurements',objectId:'',message:'Declared quality asks require a complete static measurement contract (metric/operator/target/unit/workload/setup/procedure/sourceRefs). A complete contract may still publish as pending_implementation_validation; a real measurement is separate evidence and is never self-asserted.'});
 }
 for(const item of [...(compiled.diagnostics??[]),...(gaps.diagnostics??[])])if(item.severity!=='info'&&item.severity!=='warning')blockers.push(item);
 for(const gap of gaps.gaps??[])if(gap.blocking)blockers.push({code:gap.code,severity:'error',path:gap.path,objectId:gap.qualityId??'',message:gap.message});
 return {schema:'aisep-rdl-quality-readiness/1',required:true,valid:compiled.valid===true,complete:compiled.complete===true,contract:compiled.contract??null,identity:compiled.identity??null,statuses:(compiled.contract?.measurements??[]).map(measurement=>measurement?.status??null),gaps:gaps.gaps??[],diagnostics:compiled.diagnostics??[],blockers,publishingStatus:PENDING_IMPLEMENTATION_VALIDATION};
}
function gateTemplateAssessment(){
 try{return assessTemplateManifest();}
 catch(error){return {current:{templatesCurrent:false},diagnostics:[requirementIssue('TEMPLATE_MANIFEST_UNAVAILABLE','',`Template manifest assessment failed: ${String(error?.message??error)}`)]};}
}
// Recompute every validation gate. `publishable` is only ever true for an explicit
// validated transition; a draft write may satisfy all gates and still stays draft.
function composeValidation(state,specification,compiled,evaluation,obligationEvaluation,mode,revision,validationPolicy='validation/1'){
 const planValidation=validateSemanticPlans(specification);
 const ledger=specification.provenance?.obligations??null;
 const ruleAudit=auditRuleEvidence({model:specification.model,obligations:ledger});
 const templates=gateTemplateAssessment(),quality=qualityReadinessFor(specification,state.qualityMeasurementFeed??null);
 const simulation=compiled.readiness?.simulation??{ready:false,blockers:compiled.diagnostics??[]};
 const scenarios=Array.isArray(specification.scenarios)?specification.scenarios:[];
 const reviewBlockers=[...(evaluation?.questionDispositionEvaluation?.reviewBlockers??[])??[],...(templates.diagnostics??[]).filter(item=>item.severity!=='info')];
 const obligationBlockers=obligationEvaluation?.blockers??[];
 const pendingReviewCodes=new Set(APPROVAL_PENDING_CODES);
 const obligationErrors=obligationBlockers.filter(item=>!pendingReviewCodes.has(item.code));
 const gates={
  structure:{ok:compiled.valid===true,diagnostics:boundedIssueList(compiled.diagnostics)},
  semanticPlans:{ok:planValidation.valid===true,ready:planValidation.ready===true,diagnostics:boundedIssueList(planValidation.diagnostics)},
  rules:{ok:ruleAudit.ready===true,version:ruleAudit.ruleVersion??null,diagnostics:boundedIssueList(ruleAudit.diagnostics)},
  scenarios:{ok:simulation.ready===true,declared:scenarios.length,replay:{schema:'aisep-rdl-affected-replay/1',strategy:'declared-composed-scenarios',scenarioIds:scenarios.map(item=>item?.id??null),executed:scenarios.length>0,passed:simulation.ready===true},blockers:boundedIssueList(simulation.blockers)},
  obligations:{applicable:!!ledger,ok:!ledger||obligationErrors.length===0,pendingReview:!!ledger&&obligationBlockers.some(item=>item.code==='SOURCE_OBLIGATION_REVIEW_REQUIRED'),assessmentVersion:obligationEvaluation?.assessmentVersion??null,ledgerSchema:ledger?.schema??null,mappingEvidenceHash:obligationEvaluation?.mappingEvidenceHash??null,observationCoverageHash:obligationEvaluation?.observationCoverageHash??null,blockers:boundedIssueList(obligationBlockers)},
  review:{ok:(evaluation?.questionDispositionEvaluation?.readyForReview===true)&&(templates.current?.templatesCurrent===true),blockers:boundedIssueList(reviewBlockers)},
  // N03: the static quality contract gate. Declared qualities without a complete contract
  // block the new-policy requirement readiness; a complete contract stays publishable as
  // pending_implementation_validation and never claims a real measurement.
  quality:{required:quality.required,ok:!quality.required||(quality.valid===true&&quality.complete===true),valid:quality.valid,complete:quality.complete,contract:quality.contract,identity:quality.identity,statuses:quality.statuses,publishingStatus:quality.required?PENDING_IMPLEMENTATION_VALIDATION:null,gaps:(quality.gaps??[]).slice(0,8).map(gap=>({code:gap.code,qualityId:gap.qualityId??null,path:gap.path??'',message:String(gap.message??'').slice(0,200)})),blockers:boundedIssueList(quality.blockers)},
 };
 const failedGates=Object.entries(gates).filter(([,gate])=>gate.ok!==true).map(([name])=>name);
 const gatesPassed=compiled.valid===true&&failedGates.length===0;
 const publishable=mode==='validated'&&gatesPassed;
 const allDiagnostics=[...(compiled.diagnostics??[]),...(planValidation.diagnostics??[]),...(ruleAudit.diagnostics??[]),...(simulation.blockers??[]),...obligationBlockers,...reviewBlockers,...(quality.blockers??[])];
 // N03: the frozen v1 shape is byte-identical; validation/2 additionally records the persistent
 // verification-debt ledger INSIDE the validation receipt, so validationReceiptHash covers it.
 const baseValidation={schema:COMPOSITION_VALIDATION_SCHEMA,mode,stage:publishable?'validated':'draft',revision,validated:publishable,publishable,gatesPassed,failedGates,specHash:compiled.identity?.specHash??null,identity:compiled.identity??null,readiness:compiled.readiness??null,gates,diagnostics:boundedIssueList(allDiagnostics),scope:'Validated means structural/rule/independent-scenario/pending-review gates were recomputed for this exact specification identity. It is not an approval, acceptance record or natural-language proof.'};
 if(validationPolicy!=='validation/2')return baseValidation;
 const debtLedger=state.verificationObligations??null;
 return {...baseValidation,policy:'validation/2',verification:{schema:'aisep-rdl-validation-verification/2',debt:debtSummary(debtLedger),debtSchema:VERIFICATION_DEBT_SCHEMA,openDebtCount:openDebts(debtLedger).length,note:'A validation receipt is evidence readiness, not approval, acceptance or measured quality.'}};
}
// A composed scenario declaration is structural: unknown sources/acceptance links and
// malformed steps must never be committed even in draft mode (only independent
// expectation mismatches are allowed to stay as a draft).
function composedScenarioStructureDiagnostics(specification){
 const scenarios=Array.isArray(specification.scenarios)?specification.scenarios:[];
 if(!scenarios.length)return [];
 try{return simulateRequirementSpecification(specification).diagnostics??[];}
 catch(error){return [requirementIssue('SCENARIO_EXECUTION_INVALID','/scenarios',`Composed scenario structure could not be checked: ${String(error?.message??error)}`)];}
}
function failNotValidated(validation){ const items=[];
 for(const [name,gate] of Object.entries(validation.gates??{})){
  for(const item of [...(gate.diagnostics?.items??[]),...(gate.blockers?.items??[])])items.push({...item,code:item.code,path:item.path,message:`[${name}] ${item.message}`});
 }
 fail('COMPOSITION_NOT_VALIDATED',`mode=validated requires every gate to pass; failed gates: ${(validation.failedGates??[]).join(', ')||'(none reported)'}`,items.slice(0,16));
}
function composedPinsFrom(basePins,compiled){
 const identity=compiled?.identity??null;
 return {...basePins,compositionSchema:COMPOSITION_SCHEMA,specificationSchema:SPECIFICATION_SCHEMA,specIdentity:identity,specHash:identity?.specHash??null,modelSemanticHash:identity?.modelSemanticHash??null,queryModuleHash:identity?.queryModuleHash??null,implementationHash:identity?.implementationHash??basePins.implementationHash};
}
function approvedBaselineRef(compiled,revision,approval){
 return {schema:APPROVED_BASELINE_SCHEMA,revision:revision??null,specHash:compiled?.identity?.specHash??null,specIdentity:compiled?.identity??null,approval:{authority:approval?.authority??null,recordedAt:approval?.recordedAt??null,reviewTextHash:hash(approval?.reviewText??''),coverageHash:hash(approval?.coverage??[])},historical:true,note:'Immutable reference to a recorded approval revision; it is not the current approval unless approval.current is true.'};
}
function compositionAfterWrite(state,validation,revision){
 const previous=state.composition??{};
 const history=[...(previous.baselineHistory??[])];
 const baseline=previous.approvedBaselineRef??null;
 if(baseline&&validation.specHash&&baseline.specHash!==validation.specHash&&!history.some(item=>item.revision===baseline.revision&&item.specHash===baseline.specHash))history.push({...baseline,supersededAt:new Date().toISOString(),supersededRevision:revision});
 return {schema:COMPOSITION_SCHEMA,stage:validation.publishable?'validated':'draft',validation,validationPolicy:previous.validationPolicy??null,approvedBaselineRef:baseline,baselineHistory:history.slice(-16),migration:previous.migration??null,runValidation:previous.runValidation??null,approvedRevision:previous.approvedRevision??null,updatedRevision:revision,recordedAt:new Date().toISOString()};
}
// Recompile and demote a composed candidate to draft after any non-composed write.
function refreshComposedCandidate(state,revision){
 if(!state.specification)return null;
 const specification=state.specification;
 specification.model=state.model;
 specification.provenance={...specification.provenance,obligations:state.sourceObligations??null,sourceRelations:(Array.isArray(state.sourceRelations)?state.sourceRelations:[]).map((relation,index)=>({id:typeof relation?.id==='string'?relation.id:`relation.${index+1}`}))};
 const compiled=compiledSpecOrFail(state);
 const evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)});
 const obligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null);
 const validation=composeValidation(state,specification,compiled,evaluation,obligationEvaluation,'draft',revision,state.composition?.validationPolicy);
 state.composition=compositionAfterWrite(state,validation,revision);
 syncProjectionFromSpecification(state);
 return validation;
}
function migrationReceipt(state,specification,compiled,revision){
 return {schema:COMPOSITION_MIGRATION_SCHEMA,from:{authority:'state.model',modelSchema:state.model?.schema??null},to:{authority:'state.specification',schema:SPECIFICATION_SCHEMA},createdRevision:revision,modelHash:canonicalHash(specification.model),specHash:compiled.identity?.specHash??null,created:{sources:0,queries:0,semanticPlans:0,scenarios:0,presentationBindings:0,qualityMeasurements:0},counts:moduleCounts(specification),note:'Structural authority migration only; it creates no source, query, plan, scenario, observation, review or approval.'};
}
function specSummary(specification,compiled){
 const model=specification.model;
 return {schema:specification.schema,model:{schema:model.schema,id:model.id,title:model.title??null,semanticHash:compiled.identity?.modelSemanticHash??null},counts:moduleCounts(specification),identity:compiled.identity??null,hashes:compiled.manifest?.hashes??null,manifest:{schema:compiled.manifest?.schema??null,hashAlgorithm:compiled.manifest?.hashAlgorithm??null,implementationSchema:compiled.manifest?.implementation?.schema??null,implementationCount:compiled.manifest?.implementation?.count??null},readiness:compiled.readiness??null};
}

// ---- composed patch operations: closed shapes, object hashes and CAS ---------
function compositionPatchFail(code,path,message,objectId=''){fail(code,message,[requirementIssue(`REQUIREMENTS_${code}`,path,message,objectId)]);}
function composedPlain(value,path,label,objectId=''){
 if(!isPlainObject(value))compositionPatchFail('COMPOSED_PATCH_INVALID',path,`${label} must be a plain JSON object`,objectId);
 return value;
}
function composedId(value,path,label,objectId=''){
 if(typeof value!=='string'||!value.trim()||value.length>128)compositionPatchFail('COMPOSED_PATCH_INVALID',path,`${label} requires a nonempty string id (max 128)`,objectId);
 return value;
}
function composedHashOrNull(value,path,label,objectId=''){
 if(value!==null&&(typeof value!=='string'||!HASH_TEXT_RE.test(value)))compositionPatchFail('COMPOSED_PATCH_INVALID',path,`${label} must be a lowercase SHA-256 digest or null`,objectId);
 return value;
}
function composedCas(list,id,patch,basePath,label,{remove=false}={}){
 const index=list.findIndex(item=>item?.id===id),current=index>=0?list[index]:null;
 if(remove){
  if(!current)compositionPatchFail('COMPOSED_TARGET_UNKNOWN',`${basePath}/id`,`${label} ${id} does not exist in the current candidate`,id);
  if(patch.expectedObjectHash===null||requirementObjectHash(current)!==patch.expectedObjectHash)compositionPatchFail('COMPOSED_OBJECT_HASH_CONFLICT',`${basePath}/expectedObjectHash`,`${label} ${id} changed; refresh the exact current object hash before removing it`,id);
  return {index,current};
 }
 if(patch.expectedObjectHash===null){
  if(current)compositionPatchFail('COMPOSED_OBJECT_HASH_CONFLICT',`${basePath}/expectedObjectHash`,`${label} ${id} already exists; a create must declare expectedObjectHash:null against a missing object`,id);
  return {index,current:null};
 }
 if(!current)compositionPatchFail('COMPOSED_TARGET_UNKNOWN',`${basePath}/id`,`${label} ${id} does not exist in the current candidate`,id);
 if(requirementObjectHash(current)!==patch.expectedObjectHash)compositionPatchFail('COMPOSED_OBJECT_HASH_CONFLICT',`${basePath}/expectedObjectHash`,`${label} ${id} changed; refresh the exact current object hash before writing`,id);
 return {index,current};
}
function applyComposedPatch(specification,patch,index){
 const basePath=`/patches/${index}`,op=patch?.op;
 if(!isComposedOp(op))compositionPatchFail('COMPOSED_PATCH_INVALID',basePath,'Unknown composed patch operation');
 const allowed=[...(COMPOSED_OP_FIELDS[op]??[]),...(COMPOSED_OP_OPTIONAL_FIELDS[op]??[])];
 for(const key of Object.keys(patch??{}))if(!allowed.includes(key))compositionPatchFail('COMPOSED_PATCH_INVALID',`${basePath}/${key}`, `Composed op ${op} is closed and does not accept field ${key}`);
 for(const field of COMPOSED_OP_FIELDS[op]??[])if(!Object.hasOwn(patch,field))compositionPatchFail('COMPOSED_PATCH_INVALID',`${basePath}/${field}`,`Composed op ${op} requires field ${field}`);
 const moduleId=patch.moduleId;
 if(moduleId!==undefined)composedId(moduleId,`${basePath}/moduleId`,`${op} moduleId`);
 const currentModule=specification.queryModule??null;
 if(currentModule&&moduleId!==undefined&&currentModule.id!==moduleId)compositionPatchFail('COMPOSED_REFERENCE_INVALID',`${basePath}/moduleId`,`moduleId ${moduleId} does not match the current query module ${currentModule.id}`);
 if(op==='upsert-query'){
  composedPlain(patch.query,`${basePath}/query`,'query');
  composedId(patch.query.id,`${basePath}/query/id`,'query');
  composedHashOrNull(patch.expectedObjectHash,`${basePath}/expectedObjectHash`,'expectedObjectHash',patch.query.id);
  const module=currentModule?{...currentModule,queries:[...(currentModule.queries??[])]}:{schema:QUERY_MODULE_SCHEMA,id:typeof moduleId==='string'?moduleId:`query-module.${specification.model.id}`,imports:{modelId:specification.model.id,schema:specification.model.schema},queries:[]};
  const {index:at}=composedCas(module.queries,patch.query.id,patch,basePath,'query');
  const nextQuery=structuredClone(patch.query);
  if(at>=0)module.queries[at]=nextQuery;else module.queries.push(nextQuery);
  specification.queryModule=module;
  return;
 }
 if(op==='remove-query'){
  if(!currentModule)compositionPatchFail('COMPOSED_TARGET_UNKNOWN',basePath,'The candidate has no query module to remove a query from');
  composedId(patch.id,`${basePath}/id`,'query');
  composedHashOrNull(patch.expectedObjectHash,`${basePath}/expectedObjectHash`,'expectedObjectHash',patch.id);
  const {index:at}=composedCas(currentModule.queries??[],patch.id,patch,basePath,'query',{remove:true});
  specification.queryModule={...currentModule,queries:currentModule.queries.filter((_,position)=>position!==at)};
  return;
 }
 if(op==='upsert-plan'||op==='remove-plan'){
  composedId(op==='upsert-plan'?patch.plan?.id:patch.id,`${basePath}/${op==='upsert-plan'?'plan/id':'id'}`,op==='upsert-plan'?'semantic plan':'semantic plan');
  if(op==='upsert-plan')composedPlain(patch.plan,`${basePath}/plan`,'plan');
  composedHashOrNull(patch.expectedObjectHash,`${basePath}/expectedObjectHash`,'expectedObjectHash',op==='upsert-plan'?patch.plan.id:patch.id);
  const plans=Array.isArray(specification.semanticPlans)?[...specification.semanticPlans]:[];
  const {index:at}=composedCas(plans,op==='upsert-plan'?patch.plan.id:patch.id,patch,basePath,'semantic plan',{remove:op==='remove-plan'});
  if(op==='upsert-plan'){const nextPlan=structuredClone(patch.plan);if(at>=0)plans[at]=nextPlan;else plans.push(nextPlan);}
  else plans.splice(at,1);
  specification.semanticPlans=plans;
  return;
 }
 if(op==='upsert-scenario-v2'||op==='remove-scenario-v2'){
  composedId(op==='upsert-scenario-v2'?patch.scenario?.id:patch.id,`${basePath}/${op==='upsert-scenario-v2'?'scenario/id':'id'}`,'composed scenario');
  if(op==='upsert-scenario-v2')composedPlain(patch.scenario,`${basePath}/scenario`,'scenario');
  composedHashOrNull(patch.expectedObjectHash,`${basePath}/expectedObjectHash`,'expectedObjectHash',op==='upsert-scenario-v2'?patch.scenario.id:patch.id);
  const scenarios=Array.isArray(specification.scenarios)?[...specification.scenarios]:[];
  const {index:at}=composedCas(scenarios,op==='upsert-scenario-v2'?patch.scenario.id:patch.id,patch,basePath,'composed scenario',{remove:op==='remove-scenario-v2'});
  if(op==='upsert-scenario-v2'){const nextScenario=structuredClone(patch.scenario);if(at>=0)scenarios[at]=nextScenario;else scenarios.push(nextScenario);}
  else scenarios.splice(at,1);
  specification.scenarios=scenarios;
  return;
 }
  if(op==='upsert-quality-measurement'||op==='remove-quality-measurement'){
   const measurementId=op==='upsert-quality-measurement'?patch.measurement?.id:patch.id;
   composedId(measurementId,`${basePath}/${op==='upsert-quality-measurement'?'measurement/id':'id'}`,'quality measurement');
   if(op==='upsert-quality-measurement')composedPlain(patch.measurement,`${basePath}/measurement`,'quality measurement');
   composedHashOrNull(patch.expectedObjectHash,`${basePath}/expectedObjectHash`,'expectedObjectHash',measurementId);
   const measurements=Array.isArray(specification.qualityMeasurements)?[...specification.qualityMeasurements]:[];
   const {index:at}=composedCas(measurements,measurementId,patch,basePath,'quality measurement',{remove:op==='remove-quality-measurement'});
   if(op==='upsert-quality-measurement'){
    const next=structuredClone(patch.measurement);
    if(at>=0)measurements[at]=next;else measurements.push(next);
   }else measurements.splice(at,1);
   specification.qualityMeasurements=measurements;
   return;
  }
 if(op==='set-bindings'){
  if(!Array.isArray(patch.bindings)||patch.bindings.length>64)compositionPatchFail('COMPOSED_PATCH_INVALID',`${basePath}/bindings`,'set-bindings takes 0..64 presentation bindings');
  const seen=new Set();
  for(const [position,binding] of patch.bindings.entries()){
   composedPlain(binding,`${basePath}/bindings/${position}`,'presentation binding');
   composedId(binding.id,`${basePath}/bindings/${position}/id`,'presentation binding');
   if(seen.has(binding.id))compositionPatchFail('COMPOSED_PATCH_INVALID',`${basePath}/bindings/${position}/id`,`Duplicate presentation binding id ${binding.id}`);
   seen.add(binding.id);
  }
  composedHashOrNull(patch.expectedBindingsHash,`${basePath}/expectedBindingsHash`,'expectedBindingsHash');
  const current=Array.isArray(specification.presentationBindings)?specification.presentationBindings:[];
  if(patch.expectedBindingsHash===null){if(current.length)compositionPatchFail('COMPOSED_OBJECT_HASH_CONFLICT',`${basePath}/expectedBindingsHash`,'The candidate already has presentation bindings; use their exact hash');}
  else if(requirementObjectHash(current)!==patch.expectedBindingsHash)compositionPatchFail('COMPOSED_OBJECT_HASH_CONFLICT',`${basePath}/expectedBindingsHash`,'Presentation bindings changed; refresh the exact current hash before writing');
  specification.presentationBindings=structuredClone(patch.bindings);
  return;
 }
 compositionPatchFail('COMPOSED_PATCH_INVALID',basePath,`Unsupported composed patch operation ${String(op)}`);
}
function migrateSpecification(state,revision){
 if(state.specification)fail('ALREADY_COMPOSED','This candidate already stores a composed specification');
 if(state.model?.schema!=='aisep-requirements-model/2')failDiagnostics('MODEL_SCHEMA_UNSUPPORTED','migrate-specification requires an explicit aisep-requirements-model/2 candidate',[{code:'REQUIREMENTS_MODEL_SCHEMA_UNSUPPORTED',severity:'error',path:'/model/schema',message:'Run the explicit language migration (action=migrate) to aisep-requirements-model/2 first'}]);
 const specification={schema:SPECIFICATION_SCHEMA,model:structuredClone(state.model),queryModule:null,semanticPlans:[],scenarios:[],presentationBindings:[],qualityMeasurements:[],provenance:{schema:PROVENANCE_SCHEMA,obligations:state.sourceObligations?structuredClone(state.sourceObligations):null,interpretations:[],sourceRelations:(Array.isArray(state.sourceRelations)?state.sourceRelations:[]).map((relation,index)=>({id:typeof relation?.id==='string'?relation.id:`relation.${index+1}`}))}};
 const compiled=compileRequirementSpecification(specification);
 if(!compiled.valid)failDiagnostics('SPECIFICATION_INVALID','The migrated composed specification is not statically valid',compiled.diagnostics);
 state.specification=specification;
 syncProjectionFromSpecification(state);
 const evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)});
 const obligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null);
 const validation=composeValidation(state,specification,compiled,evaluation,obligationEvaluation,'draft',revision,state.composition?.validationPolicy);
 state.composition={schema:COMPOSITION_SCHEMA,stage:'draft',validation,approvedBaselineRef:null,baselineHistory:[],migration:migrationReceipt(state,specification,compiled,revision),runValidation:null,approvedRevision:null,updatedRevision:revision,recordedAt:new Date().toISOString()};
 return {compiled,validation};
}
function compositionView(state,record,compiled,pins){
 const specification=state.specification,composition=state.composition??{},stage=COMPOSITION_STAGES.includes(composition.stage)?composition.stage:'draft';
 const currentSpecHash=compiled.identity?.specHash??null;
 const validation=composition.validation??null,baseline=composition.approvedBaselineRef??null;
 return {schema:COMPOSITION_SCHEMA,stage,validationPolicy:composition.validationPolicy??null,validation:validation?{...validation,current:!!validation.specHash&&validation.specHash===currentSpecHash}:null,currentPins:{...pins,stage},approvedBaselineRef:baseline?{...baseline,stale:!!currentSpecHash&&baseline.specHash!==currentSpecHash}:null,baselineHistory:composition.baselineHistory??[],migration:composition.migration??null,runValidation:composition.runValidation??null,approvedRevision:composition.approvedRevision??null,updatedRevision:composition.updatedRevision??record.revision,projectionConsistent:equal(state.model,specification.model),specificationSummary:specSummary(specification,compiled),note:'stage is the latest candidate head; approvedBaselineRef is a read-only historical approval and never claims current approval.'};
}
function viewFrom(dir,record){
 if(!record.state)return {initialized:false,revision:record.revision,model:null,compilation:null,templates:null,approval:null,run:null,sourceCurrent:true,sourceDrift:null,summary:{stage:'uninitialized'},stage:'uninitialized',validation:null,approvedBaselineRef:null,specification:null,composition:null};
 const state=record.state,composed=!!state.specification,model=authorityModel(state),evaluation=evaluate(model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)}),{compilation,templates,questionDispositionEvaluation}=evaluation,sourceObligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null),ruleAudit=auditRuleEvidence({model,obligations:authorityLedger(state)}),templateAssessment=assessTemplateManifest({priorPins:{approval:state.approval?.pins?.templatePins??null,run:state.run?.pins?.templatePins??null,requirementsPackage:null}}),basePins=pinsFor(model,evaluation,sourceObligationEvaluation,templateAssessment),current=sourceCurrent(dir,state);
 if(state.run&&hash(state.run.report)!==state.run.reportHash)fail('REPORT_CORRUPT','Stored simulation report does not match its content hash');
 let currentPins=basePins,specification=null,composition=null;
 if(composed){
  try{
   const compiled=compileRequirementSpecification(state.specification);
   if(!compiled.valid)throw Object.assign(new Error('Composed specification is not statically valid'),{code:'REQUIREMENTS_COMPOSITION_INVALID',diagnostics:compiled.diagnostics});
   currentPins=composedPinsFrom(basePins,compiled);
   specification=specSummary(state.specification,compiled);
   composition=compositionView(state,record,compiled,currentPins);
  }catch(error){
   const previous=state.composition??{};
   composition={schema:COMPOSITION_SCHEMA,stage:COMPOSITION_STAGES.includes(previous.stage)?previous.stage:'draft',validation:previous.validation??null,currentPins:null,approvedBaselineRef:previous.approvedBaselineRef??null,baselineHistory:previous.baselineHistory??[],migration:previous.migration??null,runValidation:previous.runValidation??null,approvedRevision:previous.approvedRevision??null,updatedRevision:previous.updatedRevision??record.revision,projectionConsistent:false,error:{code:error.code??'REQUIREMENTS_COMPOSITION_INVALID',message:String(error?.message??error).slice(0,500),diagnostics:boundedIssueList(error.diagnostics??[])},note:'The composed specification could not be recompiled for this read; no identity or current-pin claim is made.'};
   specification={schema:state.specification?.schema??null,model:{schema:state.specification?.model?.schema??null,id:state.specification?.model?.id??null},counts:moduleCounts(state.specification),identity:null,hashes:null,manifest:null,readiness:null};
  }
 }
 const view={initialized:true,revision:record.revision,model,compilation,templates,questionDispositions:state.questionDispositions??[],questionDispositionEvaluation,reviewReadiness:compilation.readiness.review,
  sourceObligations:composed?(specification?authorityLedger(state):null):(state.sourceObligations??null),sourceObligationReview:state.sourceObligationReview??null,sourceObligationEvaluation,reviewScope:sourceObligationEvaluation.reviewScope??null,reviewInheritance:state.reviewInheritance??null,ruleAudit,templateManifest:{schema:templateAssessment.schema,pins:templateAssessment.pins,current:templateAssessment.current,verification:templateAssessment.verification,diagnostics:templateAssessment.diagnostics,needsReview:templateAssessment.needsReview,registry:templateAssessment.registry},assessment:{assessmentVersion:sourceObligationEvaluation.assessmentVersion,ledgerSchema:authorityLedger(state)?.schema??null,evaluationSchema:sourceObligationEvaluation.schema,ruleEvidenceVersion:ruleAudit.ruleVersion??null,ready:sourceObligationEvaluation.ready,needsReview:!sourceObligationEvaluation.ready,ledgerHash:sourceObligationEvaluation.ledgerHash,blockers:sourceObligationEvaluation.blockers,...(sourceObligationEvaluation.mappingEvidence?{mappingEvidence:sourceObligationEvaluation.mappingEvidence,observationCoverage:sourceObligationEvaluation.observationCoverage,mappingEvidenceHash:sourceObligationEvaluation.mappingEvidenceHash,observationCoverageHash:sourceObligationEvaluation.observationCoverageHash,missingMappingObligationIds:sourceObligationEvaluation.mappingEvidence.filter(item=>!item.hasBehaviorMapping&&['behavior','prohibition','exception'].includes(item.kind)&&item.representation==='mapped').map(item=>item.obligationId)}:{})},
  approval:state.approval?{...state.approval,current:current&&isCurrent(state.approval,currentPins)}:null,
  run:state.run?{...state.run,current:current&&isCurrent(state.run,currentPins)}:null,sourceCurrent:current,sourceDrift:sourceDriftPreview(dir,state,current),
  change:state.change??null,changeReceipt:state.changeReceipt??null,changeReceiptHistory:Array.isArray(state.changeReceiptHistory)?state.changeReceiptHistory:[],
  verificationDebts:state.verificationObligations??null,verificationDebtSummary:state.verificationDebtSummary??(state.verificationObligations?debtSummary(state.verificationObligations):null),idMigrations:state.idMigrations??[],runHistory:state.runHistory??[],sourceRelations:state.sourceRelations??[],summary:{stage:'requirements_specification',formalPolicyAdopted:false,implementationVerified:false}};
 // T10 additive view seams: the browser panel renders presentation-bound command forms and
 // query lists from these arrays instead of reading the world directly. They are read-only
 // projections; the authoritative copies remain state.specification.
 const t10View=composed?{
  queries:Array.isArray(state.specification?.queryModule?.queries)?structuredClone(state.specification.queryModule.queries):[],
  queryModuleId:state.specification?.queryModule?.id??null,
  presentationBindings:Array.isArray(state.specification?.presentationBindings)?structuredClone(state.specification.presentationBindings):[],
  feedbackRecords:Array.isArray(state.feedbackRecords)?structuredClone(state.feedbackRecords):[],
  interactionTraces:(Array.isArray(state.interactionTraces)?state.interactionTraces:[]).map(trace=>({
   id:trace.id,mode:trace.mode,baseRevision:trace.baseRevision,savedRevision:trace.savedRevision??null,specHash:trace.specHash??null,
   stepCount:Array.isArray(trace.steps)?trace.steps.length:0,actualOnly:trace.actualOnly===true,approves:false,
   initialWorld:trace.initialWorld??null,
   steps:(Array.isArray(trace.steps)?trace.steps:[]).map(step=>{
    const {world, ...rest}=step??{};
    return rest;
   }),
  })),
  acceptanceSuggestions:Array.isArray(state.acceptanceSuggestions)?structuredClone(state.acceptanceSuggestions):[],
 }:{queries:[],queryModuleId:null,presentationBindings:[],feedbackRecords:Array.isArray(state.feedbackRecords)?structuredClone(state.feedbackRecords):[],interactionTraces:[],acceptanceSuggestions:[]};
 return {...view,...t10View,interactionTraceSchema:INTERACTION_TRACE_SCHEMA,stage:composed?(composition?.stage??'draft'):'legacy',validation:composition?.validation??null,approvedBaselineRef:composition?.approvedBaselineRef??null,specification,composition,...(composed?{currentPins}:{})};
}
// ---------------------------------------------------------------------------
// N01 single-snapshot seam.
//
// Every consumer of the current candidate — the GET view, the composed
// specification read, the compiler's per-round decision/paging/assembly, the
// consumer's current pins and the write receipt — must derive from exactly ONE
// `store.read()` record. Two independent reads can straddle a concurrent write
// and combine revision A's specification with revision B's pins/view.
//
// `snapshotFromRecord` is the only place that maps a record to a snapshot, and
// `readRequirementsSnapshot` is the only public way to open one. A snapshot is
// never cached: each call parses a fresh record, so mutating a returned snapshot
// cannot influence any later read or any persisted state.
// ---------------------------------------------------------------------------
const SNAPSHOT_SCHEMA='aisep-requirements-snapshot/1';
function safeSourceSetHash(model){
 try{return sourceSetHash(model);}catch{return null;}
}
function snapshotFromRecord(projectDir,record){
 const view=viewFrom(projectDir,record);
 if(!view.initialized)return {schema:SNAPSHOT_SCHEMA,initialized:false,revision:record.revision,recordedAt:record.recordedAt??null,composed:false,stage:'uninitialized',specification:null,identity:null,pins:null,currentPinsHash:null,sourceCurrent:true,sourceSetHash:null,view};
 const composed=!!record.state.specification,pins=view.currentPins??null,model=authorityModel(record.state);
 return {schema:SNAPSHOT_SCHEMA,initialized:true,revision:record.revision,recordedAt:record.recordedAt??null,composed,stage:view.stage??(composed?'draft':'legacy'),specification:composed?structuredClone(record.state.specification):specificationForEvaluation(record.state),identity:pins?.specIdentity??null,pins:pins?structuredClone(pins):null,currentPinsHash:pins?hash(pins):null,sourceCurrent:view.sourceCurrent===true,sourceSetHash:pins?.sourceSetHash??safeSourceSetHash(model),view};
}
/** One atomic read: `view`, `specification`, `identity` and `pins` all belong to `revision`. */
export function readRequirementsSnapshot(projectDir){return snapshotFromRecord(projectDir,storeFor(projectDir).read());}
export function readRequirementsModel(projectDir){return readRequirementsSnapshot(projectDir).view;}
export async function proposeRequirementsObligations(projectDir,body){
 const store=storeFor(projectDir);
 const result=await store.transact(body.expectedRevision,'requirements.propose-obligations',state=>{
  if(!state)fail('NOT_INITIALIZED','Initialize requirements first');
  const model=authorityModel(state),previousLedger=authorityLedger(state);
  // T08: the composed candidate's query/quality/presentation modules are the current
  // typed-mapping targets; a legacy call without a composed specification keeps the
  // former inline-module behaviour.
  const composed=state.specification??null;
  const ledger=proposeSourceObligations({model,previousLedger,proposed:body.obligations,expectedRevision:body.expectedRevision+1,schema:body.ledgerVersion??body.schema,queryModule:body.queryModule??composed?.queryModule??null,qualityMeasurements:body.qualityMeasurements??composed?.qualityMeasurements??null,presentationBindings:body.presentationBindings??composed?.presentationBindings??null});
  state.sourceObligations=ledger;state.sourceObligationReview=null;
  if(state.specification){
   state.specification.provenance.obligations=ledger;
   const validation=refreshComposedCandidate(state,body.expectedRevision+1);
   return {state,result:{applied:true,ledgerHash:ledger.ledgerHash,schema:ledger.schema,assessmentVersion:ledger.assessmentVersion,counts:{total:ledger.items.length},stage:state.composition?.stage??'draft',validationPublishable:validation?.publishable??false}};
  }
  return {state,result:{applied:true,ledgerHash:ledger.ledgerHash,schema:ledger.schema,assessmentVersion:ledger.assessmentVersion,counts:{total:ledger.items.length}}};
 });
 return actionReceipt(projectDir,result);
}

function validateCandidate(previous,next){
 if(!next||!equal(previous.sources,next.sources)||next.id!==previous.id)fail('SOURCE_IMMUTABLE','Candidate must preserve exact source snapshots and model identity');
 if(next.schema!==previous.schema)fail('SCHEMA_IMMUTABLE','Use explicit trusted migration to change the requirement language version');
 for(const q of previous.questions){const replacement=next.questions?.find(n=>n.id===q.id);if(q.answer&&(!replacement||!equal(q,replacement)))fail('ANSWER_IMMUTABLE','User answers and their original questions cannot be replaced by a proposal');
  if(q.blocking&&!q.answer&&(!replacement||!equal(q,replacement)))fail('QUESTION_UNRESOLVED','An unanswered blocking question cannot be silently rewritten or removed');}
 for(const q of next.questions??[]){const old=previous.questions.find(n=>n.id===q.id);if(q.answer&&!old?.answer)fail('ANSWER_IMMUTABLE','Only the user answer action can create an answer');}
 const compiled=compileRequirementModel(next);if(!compiled.valid)fail('MODEL_INVALID','Candidate model is invalid',compiled.diagnostics);
 return structuredClone(next);
}
function validateCoverage(model,entries){
 if(!Array.isArray(entries)||entries.length!==model.sources.length)fail('COVERAGE_INVALID','Review every current source exactly once');
 const objects=collectRequirementObjects(model),seen=new Set();
 for(const entry of entries){
  if(!exact(entry,['sourceId','objectIds','rationale'])||seen.has(entry.sourceId)||!model.sources.some(s=>s.id===entry.sourceId))fail('COVERAGE_INVALID','Unknown or repeated source');
  seen.add(entry.sourceId);text(entry.rationale,'coverage rationale',4000);
  if(!Array.isArray(entry.objectIds)||!entry.objectIds.length||new Set(entry.objectIds).size!==entry.objectIds.length)fail('COVERAGE_INVALID','Each source requires explicitly reviewed model objects');
  for(const id of entry.objectIds){const o=objects.find(o=>o.id===id);if(!o||!o.sourceRefs.includes(entry.sourceId))fail('COVERAGE_INVALID',`Object ${id} does not explicitly reference source ${entry.sourceId}`);}
 }
 return structuredClone(entries);
}
// ---------------------------------------------------------------------------
// T13 package v4 seams.
//
// `readComposedSpecification` is the official read seam for the full composed
// specification document (GET intentionally exposes only a summary). It reads one
// atomic revision-store snapshot and never writes.
// `exportRequirementsPackageV4` builds, self-verifies, exclusively writes the JSON
// package file plus its out-of-package `.sha256` sidecar, and returns the exact bytes
// evidence the HTTP download route serves.
// ---------------------------------------------------------------------------
export function readComposedSpecification(projectDir){
 // One store.read only: the specification, its identity/pins and the view are the same
 // revision by construction. Outputs are clones so a caller can never mutate the
 // object graph it was handed and expect it to be reused.
 const snapshot=readRequirementsSnapshot(projectDir);
 const view=snapshot.view?structuredClone(snapshot.view):null;
 return {schema:'aisep-requirements-composed-specification/1',snapshotSchema:SNAPSHOT_SCHEMA,initialized:snapshot.initialized,revision:snapshot.revision,recordedAt:snapshot.recordedAt,composed:snapshot.composed,stage:snapshot.stage,specification:snapshot.specification?structuredClone(snapshot.specification):null,identity:snapshot.identity?structuredClone(snapshot.identity):null,pins:snapshot.pins?structuredClone(snapshot.pins):null,sourceCurrent:snapshot.sourceCurrent,sourceSetHash:snapshot.sourceSetHash,view};
}
function exportRequirementsPackageV4FromRecord(projectDir,record,options={}){
 if(!record.state)fail('NOT_INITIALIZED','Initialize requirements first');
 if(!record.state.specification)fail('COMPOSITION_REQUIRED','A composed specification is required to export requirements package v4; run action=migrate-specification first');
 const view=options.view??viewFrom(projectDir,record);
 const specification=options.specification??record.state.specification;
 const generatedAt=options.generatedAt??record.recordedAt??new Date().toISOString();
 const shared={specification,revision:record.revision,generatedAt,sourceCurrent:view.sourceCurrent===true};
 const pkg=buildRequirementsPackageV4(view,shared);
 const pins=computeRequirementsPackagePinsV4(view,shared);
 const verification=verifyRequirementsPackageV4(pkg,{expectedPins:pins});
 const fileEvidence=writeRequirementsPackageFileExclusive(pkg,{directory:path.join(projectDir,'requirements-packages'),fileStem:'requirements-package-v4'});
 const relative=file=>`requirements-packages/${file}`;
 return {schema:'aisep-requirements-package-v4-export/1',package:pkg,pins,verification,fileEvidence,bytes:fileEvidence.bytes,sha256:fileEvidence.sha256,revision:record.revision,generatedAt,stage:view.stage??pkg.stage,specHash:pins.specHash,download:{schema:'aisep-requirements-package-download-summary/1',packageId:pkg.packageId,revision:pkg.revision,stage:pkg.stage,specHash:pins.specHash,generatedAt:pkg.generatedAt,bytes:fileEvidence.bytes,sha256:fileEvidence.sha256,fileName:fileEvidence.fileName,sidecarName:fileEvidence.sidecarName,relativePath:relative(fileEvidence.fileName),sidecarRelativePath:relative(fileEvidence.sidecarName),evaluatedBy:'getCurrentRequirementsPins(projectDir) at download time; a historical receipt is not today\'s state',note:'Download returns package id/revision/specHash plus the current evaluation time and re-checks currentExpectedPins; never trust the package booleans.'}};
}
export function exportRequirementsPackageV4(projectDir,options={}){
 const record=storeFor(projectDir).read();
 return exportRequirementsPackageV4FromRecord(projectDir,record,options);
}
function exportPackage(view){
 const requiresSimulation=view.model.actions.length>0||view.model.scenarios.length>0,validated=!!view.run?.current&&view.run.report.passed;
 const requiresDispositionLedger=view.questionDispositions.length>0;
  const composed=!!view.specification,compositionStage=view.composition?.stage??null;
  // N03: the legacy export`s ready flag must not contradict the composed quality gate.
  const qualityGate=view.composition?.validation?.gates?.quality??null,qualityReady=!qualityGate||qualityGate.ok===true;
 const compositionReady=!composed||(compositionStage==='approved'&&view.approval?.current===true);
 return {schema:requiresDispositionLedger?'aisep-requirements-package/2':'aisep-requirements-package/1',stage:'requirements_specification',revision:view.revision,
  ready:!!view.sourceCurrent&&(view.model.schema!=='aisep-requirements-model/2'||(view.assessment?.ready===true&&view.ruleAudit?.ready===true))&&view.compilation.readiness.specification.ready&&!!view.approval?.current&&compositionReady&&qualityReady&&(!requiresSimulation||(view.compilation.readiness.simulation.ready&&validated)),
  model:structuredClone(view.model),compilation:view.compilation,templates:view.templates,sourceObligations:view.sourceObligations?structuredClone(view.sourceObligations):null,sourceObligationReview:view.sourceObligationReview?structuredClone(view.sourceObligationReview):null,sourceObligationEvaluation:view.sourceObligationEvaluation,assessment:view.assessment,ruleAudit:view.ruleAudit,templateManifest:view.templateManifest,questionDispositions:structuredClone(view.questionDispositions),questionDispositionEvaluation:view.questionDispositionEvaluation,reviewReadiness:view.reviewReadiness,approval:view.approval,run:view.run,
  ...(composed?{quality:qualityGate,composition:{schema:COMPOSITION_SCHEMA,stage:compositionStage,publishable:view.composition?.validation?.publishable===true,validationSpecHash:view.composition?.validation?.specHash??null,currentSpecHash:view.currentPins?.specHash??null,approvedBaselineRef:view.approvedBaselineRef??null,ready:compositionReady,note:'A draft/validated composition candidate is not ready for consumption; only an approved current head is.'}}:{}),
  verification:{modelSimulation:requiresSimulation?(validated?'passed':view.run?.current?'failed':'pending'):'not_applicable',simulationBlockers:requiresSimulation?view.compilation.readiness.simulation.blockers:[],implementation:'not_verified',externalRequirements:view.model.qualities.map(q=>({id:q.id,status:'pending_implementation_validation',verification:q.verification}))},
  consumerContract:{requiresCurrentSourceAndPins:true,requiresImplementationVerification:true,codeGenerationConnected:false,...(requiresDispositionLedger?{requiresQuestionDispositionLedger:true,requiresAcceptedCurrentSourceResolutions:true,dispositionSetHash:view.questionDispositionEvaluation.dispositionSetHash}:{})},
  limitations:['规格审查与有限行为模拟不证明自然语言语义完全正确。','外部服务、生产身份和非功能质量未在此需求阶段被实测。']};
}

export async function performRequirementsAction(projectDir,body,{trustedUser=false}={}){
 try{return await performAction(projectDir,body,{trustedUser});}catch(error){throw attachRepairDiagnostics(error);}
}
async function performAction(projectDir,body,{trustedUser=false}={}){
 if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(actionFields,body.action)){
  const path=body&&typeof body==='object'&&!Array.isArray(body)&&Object.hasOwn(body,'action')?'/action':'';
  fail('INPUT_INVALID','Unknown action or fields',[{code:'REQUIREMENTS_INPUT_INVALID',severity:'error',path,message:'The action must be one of the closed registered actions'}]);
 }
 const allowedFields=['action','expectedRevision',...actionFields[body.action]];
 const unknownFields=Object.keys(body).filter(key=>!allowedFields.includes(key));
 if(unknownFields.length)fail('INPUT_INVALID',`Unknown field ${unknownFields[0]} for action ${body.action}`,unknownFields.map(key=>({code:'REQUIREMENTS_INPUT_INVALID',severity:'error',path:`/${key}`,message:`Action ${body.action} does not accept field ${key}; the HTTP/tool/service closure must stay identical`})));
 if(!trustedUser&&!modelActions.has(body.action))fail('FORBIDDEN','Only the human entry can answer, approve, run or export');
 // N01: `expectedRevision` and `expectedIdentity.revision` name the same snapshot. Accept
 // either, reject a contradiction, and never let them silently disagree.
 if(body.expectedIdentity!==undefined){
  const identityRevision=validateExpectedIdentityShape(body.expectedIdentity,body.expectedRevision);
  if(body.expectedRevision===undefined)body={...body,expectedRevision:identityRevision};
 }
 requestPatchEvidence(body,trustedUser);
 const store=storeFor(projectDir);
 if(body.action==='explore'){
  const record=store.read();if(record.revision!==body.expectedRevision)throw new ProjectError('REVISION_CONFLICT','Refresh current requirements');
  if(!record.state)fail('NOT_INITIALIZED','Initialize requirements first');
  if(!sourceCurrent(projectDir,record.state))fail('SOURCE_STALE','Review changed source before exploration');
  const observation=executeRequirementAction(authorityModel(record.state),{entityId:body.entityId,state:body.state,actionId:body.actionId,actorRoles:body.actorRoles,input:body.input});
  return readOnlyObservationView(projectDir,record,{observation,mode:'synthetic_model_exploration',acceptanceEvidence:false});
 }
 if(body.action==='explore-query'){
  // Read-only query preview: same executeQuery semantics as composed scenarios. The world
  // must be supplied explicitly (synthetic prepared initial state); nothing is committed.
  const record=store.read();if(record.revision!==body.expectedRevision)throw new ProjectError('REVISION_CONFLICT','Refresh current requirements');
  if(!record.state)fail('NOT_INITIALIZED','Initialize requirements first');
  if(!record.state.specification)fail('COMPOSITION_REQUIRED','Query exploration requires a composed specification; run action=migrate-specification first',[requirementIssue('REQUIREMENTS_COMPOSITION_REQUIRED','/action','explore-query needs the composed query module')]);
  if(!sourceCurrent(projectDir,record.state))fail('SOURCE_STALE','Review changed source before exploration');
  if(typeof body.queryId!=='string'||!body.queryId)fail('INPUT_INVALID','explore-query requires a declared queryId');
  const world=requirePlainObject(body.world,'world');
  const input=body.input===undefined?{}:requirePlainObject(body.input,'input');
  if(!Array.isArray(body.actorRoles)||body.actorRoles.some(role=>typeof role!=='string'||!role))fail('INPUT_INVALID','actorRoles must be an array of nonempty role ids');
  if(body.actorId!==undefined&&body.actorId!==null&&typeof body.actorId!=='string')fail('INPUT_INVALID','actorId must be a string or null');
  const compiled=currentComposedIdentity(record.state);
  const worldBefore=structuredClone(world);
  const worldHashBefore=canonicalHash(worldBefore);
  let observation;
  try{
   observation=executeQuery(body.queryId,{specification:record.state.specification,world,input,actorRoles:body.actorRoles,actorId:body.actorId??null,specIdentity:compiled.identity});
  }catch(error){
   fail('QUERY_EXECUTION_FAILED',`Query execution failed: ${String(error?.message??error).slice(0,300)}`,[requirementIssue('REQUIREMENTS_QUERY_EXECUTION_FAILED','/queryId',String(error?.message??error).slice(0,240),body.queryId)]);
  }
  const worldUnchanged=equal(worldBefore,world);
  const result={
   observation:{
    schema:QUERY_RESULT_SCHEMA,
    mode:'synthetic_query_exploration',
    acceptanceEvidence:false,
    queryId:body.queryId,
    status:observation.status,
    rows:observation.rows,
    reasonCodes:observation.reasonCodes,
    diagnostics:observation.diagnostics,
    identity:observation.identity,
    identitySchema:QUERY_EXECUTION_IDENTITY_SCHEMA,
    worldHashBefore,
    worldHashAfter:canonicalHash(world),
    worldUnchanged,
    before:worldBefore,
    after:structuredClone(world),
    note:'Query exploration is a read-only observation on explicitly prepared synthetic state; it is not an acceptance result, does not modify the model and does not approve expectations.',
   },
   mode:'synthetic_query_exploration',
   acceptanceEvidence:false,
  };
  return readOnlyObservationView(projectDir,record,result);
 }
 if(body.action==='export'){
  const current=store.read();if(current.revision!==body.expectedRevision)throw new ProjectError('REVISION_CONFLICT','Refresh current requirements');
  if(!current.state)fail('NOT_INITIALIZED','Initialize requirements first');
  const view=viewFrom(projectDir,current),packageV3=buildRequirementsPackageV3(view,{revision:view.revision,generatedAt:new Date().toISOString()}),expectedPins=computeRequirementsPackagePins(view),packageV3Verification=verifyRequirementsPackageV3(packageV3,{expectedPins}),packageV3Bytes=Buffer.from(JSON.stringify(packageV3,null,2)+'\n','utf8'),packageFileEvidence={schema:'aisep-requirements-package-file-evidence/1',fileSha256:hashBytes(packageV3Bytes),bytes:packageV3Bytes.length,policy:'hash the exported file bytes outside the package; never self-reference inside the package'};
  // T13: the composed package v4 is exported from the same atomic snapshot with the
  // unified serialization + exclusive file write + out-of-package sidecar chain. A
  // non-composed / invalid composed state keeps the v3 result untouched and reports
  // an explicit unavailable reason instead of silently claiming a v4 package.
  let packageV4=null,packageV4Verification=null,packageV4FileEvidence=null,packageV4Download=null,packageV4Unavailable=null;
  if(current.state.specification){
   try{
    const exported=exportRequirementsPackageV4FromRecord(projectDir,current,{view,generatedAt:current.recordedAt??undefined});
    packageV4=exported.package;packageV4Verification=exported.verification;packageV4FileEvidence=exported.fileEvidence;packageV4Download=exported.download;
   }catch(error){
    packageV4Unavailable={code:error.code??'REQUIREMENTS_PACKAGE_V4_UNAVAILABLE',message:String(error.message??error).slice(0,500),diagnostics:boundedIssueList(error.diagnostics??[])};
   }
  }else packageV4Unavailable={code:'REQUIREMENTS_COMPOSITION_REQUIRED',message:'A composed specification is required; run action=migrate-specification first',diagnostics:[]};
  return {...view,result:{package:exportPackage(view),packageV3,packageV3Verification,packageFileEvidence,...(packageV4?{packageV4,packageV4Verification,packageV4FileEvidence,packageV4Download}:{packageV4:null,packageV4Unavailable})}};
 }
 const result=await store.transact(body.expectedRevision,`requirements.${body.action}`,async state=>{
  if(body.action==='import-history'){
   if(state)fail('ALREADY_INITIALIZED','Requirements are already initialized');
   let bytes;try{bytes=fs.readFileSync(path.join(projectDir,'requirements.json'));}catch{fail('SOURCE_MISSING','Original feedback history requirements.json is missing');}
   const sources=historySources(bytes),model=createRequirementModel({id:'project.requirements',title:body.title??'项目需求',sources});
   return {state:{model,origin:{kind:'requirements-history',contentHash:hashBytes(bytes),feedbackHashes:sources.map(source=>hashBytes(source.text))},approval:null,run:null,change:null},result:{initialized:true}};
  }
  if(body.action==='initialize'){
   if(state)fail('ALREADY_INITIALIZED','Requirements are already initialized');
   let raw,origin,kind;if(body.text!==undefined){if(!trustedUser)fail('FORBIDDEN','A model cannot invent an original user source');raw=text(body.text,'source',200000);origin={kind:'user_text'};kind='user_stated';}
   else {try{const bytes=fs.readFileSync(path.join(projectDir,'requirements-ir.json'));raw=text(bytes.toString('utf8'),'imported source',200000);origin={kind:'requirements-ir',contentHash:hashBytes(bytes)};kind='imported';}catch(error){if(error.code?.startsWith('REQUIREMENTS_'))throw error;fail('SOURCE_MISSING','Supply original user text or existing requirements-ir.json');}}
   const model=createRequirementModel({id:'project.requirements',title:body.title??'项目需求',sources:[{id:'source.initial',kind,text:raw}]});
   return {state:{model,origin,approval:null,run:null,change:null},result:{initialized:true}};
  }
  if(!state)fail('NOT_INITIALIZED','Initialize requirements first');
  // `state.specification` is the only authority once a candidate is composed; the
  // legacy `state.model`/`semanticPlans`/`sourceObligations` fields are a projection
  // rewritten here before any mutation so the two can never diverge.
  if(state.specification){
   state.model=structuredClone(state.specification.model);
   state.semanticPlans=structuredClone(state.specification.semanticPlans);
   state.sourceObligations=structuredClone(state.specification.provenance?.obligations??null);
  }
  // T08: freeze the pre-write specification so the review-inheritance receipt can
  // compare exact scope identities after the transaction applies its candidate.
  const beforeSpecification=state.specification?structuredClone(state.specification):null;
  if(!sourceCurrent(projectDir,state)&&body.action!=='sync-source')fail('SOURCE_STALE','Imported requirements changed; review and explicitly sync the new source before modifying it');
  const before=structuredClone(state.model);
  if(body.action==='sync-source'){
   const sourceFile=sourceFiles[state.origin.kind];if(!sourceFile)fail('INPUT_INVALID','Only imported IR or feedback history has a source file to sync');
   text(body.reviewText,'source review',8000);
   if(Object.hasOwn(body,'expectedSourceHash')&&(typeof body.expectedSourceHash!=='string'||!/^[a-f0-9]{64}$/.test(body.expectedSourceHash)))fail('INPUT_INVALID','expectedSourceHash must be a SHA-256 content hash');
   let bytes;try{bytes=fs.readFileSync(path.join(projectDir,sourceFile));}catch{fail('SOURCE_MISSING','Current source file is missing');}
   const digest=hashBytes(bytes);if(body.expectedSourceHash!==undefined&&body.expectedSourceHash!==digest)fail('SOURCE_CHANGED','Imported source changed after preview; refresh and review the current original feedback before syncing');
   if(digest===state.origin.contentHash)fail('SOURCE_UNCHANGED','Source bytes have not changed');
   let origin={kind:state.origin.kind,contentHash:digest},review={previousHash:state.origin.contentHash,nextHash:digest,reviewText:body.reviewText,authority:'local_human_review'};
   if(state.origin.kind==='requirements-history'){
    const sources=historySources(bytes),{feedbackHashes,previousFeedbackHashes,pendingStart,historyMode}=historySyncPlan(state,sources);
    const last=state.model.sources.reduce((max,source)=>Math.max(max,Number(/^source\.history\.(\d+)$/.exec(source.id)?.[1]??0)),0);
    const added=sources.slice(pendingStart).map((source,index)=>({...source,id:`source.history.${last+index+1}`}));
    state.model.sources.push(...added);origin={...origin,feedbackHashes};
    review={...review,historyMode,previousFeedbackHashes,nextFeedbackHashes:feedbackHashes,addedSourceIds:added.map(source=>source.id)};
   }else state.model.sources.push({id:'source.import.'+randomUUID(),kind:'imported',text:text(bytes.toString('utf8'),'imported source',200000)});
   state.sourceReviews=[...(state.sourceReviews??[]),review];state.origin=origin;
  }else if(body.action==='patch'){
   if(!Array.isArray(body.patches)||!body.patches.length||body.patches.length>16||JSON.stringify(body.patches).length>48000)fail('INPUT_INVALID','Use one to sixteen bounded candidate patches');
   const mode=requestedMode(body,'patch'),composedOpNames=body.patches.filter(patch=>isComposedOp(patch?.op)).map(patch=>patch.op);
   // N01: compare the declared snapshot against the exact record this transaction is about
   // to mutate. A stale specHash/sourceSetHash aborts before any state change.
   const identityCheck=body.expectedIdentity===undefined?null:assertExpectedIdentity(state,body.expectedIdentity,body.expectedRevision);
   if(state.specification){
    const specification=structuredClone(state.specification),resolutions=[],modelPatches=[],composedOps=[];
    for(const [index,patch] of body.patches.entries()){
     if(isComposedOp(patch?.op))composedOps.push([index,patch]);
     else if(patch?.op==='propose-resolution')resolutions.push([index,patch]);
     else modelPatches.push([index,patch]);
    }
    if(resolutions.length&&before.schema!=='aisep-requirements-model/2')fail('INPUT_INVALID','Source resolution proposals require explicit requirements language v2');
    specification.model=validateCandidate(before,modelPatches.length?applyRequirementModelPatch(before,modelPatches.map(([,patch])=>patch)):before);
    for(const [index,patch] of composedOps)applyComposedPatch(specification,patch,index);
    // T09/T10: every set-bindings write is validated against the exact candidate (targets,
    // controls, result fields, column permutation). When the request only changes bindings,
    // the T01 identity partition must classify it as presentation-only: a display edit can
    // never smuggle in guard/effect/semantic changes.
    //
    // Compatibility: T06a introduced set-bindings as an opaque whole-array CAS before the T09
    // binding schema existed. Arrays whose entries do not declare the T09 fields stay
    // "legacy_opaque" (CAS/identity still enforced, no invented strict validation); arrays of
    // full `aisep-rdl-presentation-binding/1` entries go through the T09 deep validator.
    const bindingsOps=composedOps.filter(([,patch])=>patch?.op==='set-bindings');
    let bindingValidationPolicy='not_applicable';
    if(bindingsOps.length){
     const bindings=Array.isArray(specification.presentationBindings)?specification.presentationBindings:[];
     const t09Shaped=bindings.length===0||bindings.every(binding=>isPlainObjectLike(binding)&&typeof binding.kind==='string'&&typeof binding.controlId==='string'&&typeof binding.targetObjectId==='string');
     const pureBindings=composedOps.length===1&&!modelPatches.length&&!resolutions.length;
     if(t09Shaped){
      bindingValidationPolicy='t09_validated';
      const bindingsCheck=validatePresentationBindings(bindings,{specification});
      if(!bindingsCheck.valid)failDiagnostics('COMPOSITION_INVALID','Presentation bindings are not valid against the current candidate',bindingsCheck.diagnostics);
     }else bindingValidationPolicy='legacy_opaque';
     if(pureBindings){
      const presentationCheck=verifyPresentationOnlyChange({before:beforeSpecification,after:specification});
      if(!presentationCheck.valid)failDiagnostics('PRESENTATION_CHANGE_FORBIDDEN','set-bindings may only change the presentation identity (T01 partitions); business semantics, guards, effects, queries and plans must not change through a display edit',presentationCheck.diagnostics);
     }
    }
    const compiled=compileRequirementSpecification(specification);
    if(!compiled.valid)failDiagnostics('COMPOSITION_INVALID','Composed specification is not statically valid after the patch',compiled.diagnostics);
    const planValidation=validateSemanticPlans(specification);
    if(!planValidation.valid)failDiagnostics('COMPOSITION_INVALID','Composed semantic plans are not structurally valid',planValidation.diagnostics);
    const scenarioIssues=composedScenarioStructureDiagnostics(specification);
    if(scenarioIssues.length)failDiagnostics('COMPOSITION_INVALID','Composed scenarios are not structurally valid',scenarioIssues);
    state.specification=specification;state.model=specification.model;state.semanticPlans=specification.semanticPlans;
    state.sourceObligations=specification.provenance?.obligations??null;
    if(resolutions.length){
     const dispositions=state.questionDispositions??=[];
     for(const [,patch] of resolutions){const proposal=createSourceResolution(state.model,patch,{createdRevision:body.expectedRevision+1,recordedAt:new Date().toISOString()});if(!dispositions.some(event=>event.id===proposal.id))dispositions.push(proposal);}
     evaluateQuestionDispositions(state.model,dispositions,{sourceRelations:authoritySourceRelations(state)});
    }
    const evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)});
    const obligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null);
    const validation=composeValidation(state,specification,compiled,evaluation,obligationEvaluation,mode,body.expectedRevision+1,state.composition?.validationPolicy);
    if(mode==='validated'&&!validation.publishable)failNotValidated(validation);
    state.composition=compositionAfterWrite(state,validation,body.expectedRevision+1);
    recordReviewInheritance(state,beforeSpecification,body.expectedRevision+1);
    // N02: the composed patch branch returns early, so the change transaction runs here; a
    // rejection throws and the whole mutation is discarded (nothing is persisted).
    const changeTransaction=applyChangeTransactionAndDebts(state,body,beforeSpecification,{mode,revision:body.expectedRevision+1,action:'patch'});
    return {state,result:{applied:true,mode,stage:state.composition.stage,changeReceipt:state.changeReceipt??null,changeTransaction:{valid:changeTransaction?.transaction?.valid??null,publishable:changeTransaction?.transaction?.publishable??null,affectedScenarioIds:state.changeReceipt?.affectedScenarioIds??[],replay:state.changeReceipt?.replay??null,reviewDebtIds:state.changeReceipt?.reviewDebtIds??[]},validation:state.composition.validation,bindingValidation:bindingValidationPolicy,expectedIdentity:identityCheck?{verified:true,before:identityCheck,revision:body.expectedRevision}:{verified:false,note:'No expectedIdentity was supplied; the revision CAS alone authorized this write.'},changed:{composed:composedOps.map(([index])=>body.patches[index]?.op??null),legacyPatches:modelPatches.length,resolutions:resolutions.length}}};
   }
   if(composedOpNames.length)fail('COMPOSITION_REQUIRED','Composed patch operations require state.specification; run action=migrate-specification first',composedOpNames.map((op,index)=>({code:'REQUIREMENTS_COMPOSITION_REQUIRED',severity:'error',path:`/patches/${index}`,message:`Composed operation ${op} requires a migrated composed specification`})));
   if(mode==='validated')fail('COMPOSITION_REQUIRED','mode=validated requires a composed specification; run action=migrate-specification first',[{code:'REQUIREMENTS_COMPOSITION_REQUIRED',severity:'error',path:'/mode',message:'draft|validated stages only apply after the explicit composition migration'}]); 
   const resolutions=body.patches.filter(p=>p?.op==='propose-resolution'),modelPatches=body.patches.filter(p=>p?.op!=='propose-resolution');
   if(resolutions.length&&before.schema!=='aisep-requirements-model/2')fail('INPUT_INVALID','Source resolution proposals require explicit requirements language v2');
   state.model=validateCandidate(before,modelPatches.length?applyRequirementModelPatch(before,modelPatches):before);
   if(resolutions.length){
    const ledger=state.questionDispositions??=[];
    for(const patch of resolutions){const proposal=createSourceResolution(state.model,patch,{createdRevision:body.expectedRevision+1,recordedAt:new Date().toISOString()});if(!ledger.some(event=>event.id===proposal.id))ledger.push(proposal);}
    evaluateQuestionDispositions(state.model,ledger,{sourceRelations:authoritySourceRelations(state)});
   }
  }else if(body.action==='migrate-specification'){
   migrateSpecification(state,body.expectedRevision+1);
  }else if(body.action==='replace')state.model=validateCandidate(before,body.model);
  else if(body.action==='migrate'){
   if(body.targetSchema!=='aisep-requirements-model/2')fail('INPUT_INVALID','Only explicit migration to aisep-requirements-model/2 is supported');
   state.model=migrateRequirementModelV2(before);
  }
  else if(body.action==='answer'){
   const question=state.model.questions.find(q=>q.id===body.questionId);if(!question)fail('QUESTION_UNKNOWN','Unknown question');
   if(question.answer)fail('ANSWER_IMMUTABLE','Existing answer is retained; add a new clarification question for a revision');
   const source={id:'source.answer.'+randomUUID(),kind:'user_answer',text:text(body.text,'answer')};state.model.sources.push(source);question.answer={sourceId:source.id,text:source.text};
   question.sourceRefs=[...new Set([...question.sourceRefs,source.id])];
  }else if(body.action==='feedback'){
   if(body.mode!==undefined&&!FEEDBACK_MODES.includes(body.mode))fail('INPUT_INVALID',`feedback mode must be one of ${FEEDBACK_MODES.join('|')}`);
   if(body.context===undefined){
    // Legacy path: old panels send only the composed text. It stays readable but is
    // explicitly marked legacy_context_unparsed; locator text is never upgraded to fields.
    const feedback={id:'source.feedback.'+randomUUID(),kind:'feedback',text:text(body.text,'feedback')};
    if(body.supersedesSourceId!==undefined&&(typeof body.supersedesSourceId!=='string'||!before.sources.some(source=>source.id===body.supersedesSourceId)))fail('INPUT_INVALID','supersedesSourceId must identify an existing source');
    if(body.conflictSourceIds!==undefined&&(!Array.isArray(body.conflictSourceIds)||!body.conflictSourceIds.length||body.conflictSourceIds.length>16||body.conflictSourceIds.some(id=>typeof id!=='string'||!before.sources.some(source=>source.id===id))))fail('INPUT_INVALID','conflictSourceIds must identify existing sources');
    state.model.sources.push(feedback);
    if(body.supersedesSourceId!==undefined||body.conflictSourceIds!==undefined)state.sourceRelations=[...(state.sourceRelations??[]),{sourceId:feedback.id,supersedes:body.supersedesSourceId??null,conflictsWith:[...new Set(body.conflictSourceIds??[])],recordedAt:new Date().toISOString(),revision:body.expectedRevision+1}];
    state.feedbackRecords=[...(Array.isArray(state.feedbackRecords)?state.feedbackRecords:[]),{schema:'aisep-rdl-feedback-record/1',id:feedback.id,sourceId:feedback.id,kind:'feedback',rawText:feedback.text,text:feedback.text,context:null,contextHash:null,specHash:null,legacyContextUnparsed:true,appliedToCurrent:false,approves:false,authority:'existing_human_feedback_action_only',revision:body.expectedRevision+1,recordedAt:new Date().toISOString()}].slice(-32);
   }else{
    // T09 structured capture: closed eight-field context resolved against the exact head,
    // stale rev/spec/object/world/input returns 409 + preservedRawText and writes nothing.
    const rawFeedback=text(body.text,'feedback',MAX_FEEDBACK_TEXT);
    if(!state.specification)fail('COMPOSITION_REQUIRED','Structured feedback requires a composed specification; text-only feedback remains the legacy path',[requirementIssue('REQUIREMENTS_COMPOSITION_REQUIRED','/context','Structured context can only be verified against a composed candidate head')]);
    const compiled=currentComposedIdentity(state);
    const recordId='source.feedback.'+randomUUID();
    const routed=routeFeedback({
     request:{action:'feedback',expectedRevision:body.expectedRevision,text:rawFeedback,context:body.context,...(body.supersedesSourceId!==undefined?{supersedesSourceId:body.supersedesSourceId}:{}),...(body.conflictSourceIds!==undefined?{conflictSourceIds:body.conflictSourceIds}:{})},
     before:state.specification,after:null,
     revision:body.expectedRevision,specHash:compiled.identity?.specHash??null,specification:state.specification,
     mode:body.mode??'current',implementationHash:compiled.identity?.implementationHash??null,
     sourceId:recordId,targetRevision:body.expectedRevision+1,recordedAt:new Date().toISOString(),
    });
    if(!routed.ok){
     const stale=routed.status==='stale';
     const error=new ProjectError(`REQUIREMENTS_${stale?'FEEDBACK_STALE':'FEEDBACK_INVALID'}`,String((routed.diagnostics??[]).map(item=>item.message).join('; ')||'Feedback was rejected'),{preservedRawText:routed.preservedRawText??null,conflict:routed.conflict??null,diagnostics:routed.diagnostics??[],httpStatus:routed.httpStatus??400});
     throw error;
    }
    const record=routed.record;
    // The source text is exactly the user's wording; the locator lives in record.context and
    // is never concatenated into the source. Nothing is applied or approved by this action.
    state.model.sources.push({id:record.id,kind:'feedback',text:record.rawText});
    state.feedbackRecords=[...(Array.isArray(state.feedbackRecords)?state.feedbackRecords:[]),{...record,sourceId:record.id,revision:body.expectedRevision+1}].slice(-32);
    if(record.supersedesSourceId!==null||(Array.isArray(record.conflictSourceIds)&&record.conflictSourceIds.length))state.sourceRelations=[...(state.sourceRelations??[]),{sourceId:record.id,supersedes:record.supersedesSourceId??null,conflictsWith:[...new Set(record.conflictSourceIds??[])],recordedAt:new Date().toISOString(),revision:body.expectedRevision+1}];
   }
  }
  else if(body.action==='save-trace'){
   // Observation trace persistence: ONLY actual observations are stored. A trace can never
   // contain expectations/approvals (validateTraceActualOnly rejects those keys), and saving
   // one records no acceptance, no scenario expect and no approval.
   if(!isPlainObjectLike(body.trace))fail('INPUT_INVALID','save-trace requires the complete trace object built from actual observations');
   if(!state.specification)fail('COMPOSITION_REQUIRED','Interaction traces require a composed specification (the trace binds a specIdentity); run action=migrate-specification first');
   const compiled=currentComposedIdentity(state);
   // Check the incoming document BEFORE the whitelist serialization so a trace that already
   // carries expect/approval fields is rejected instead of silently relying on the strip.
   const incomingActualOnly=validateTraceActualOnly(body.trace);
   if(!incomingActualOnly.valid)fail('TRACE_INVALID','A trace may only store actual observations; expectations and approvals are a separate confirmed action',incomingActualOnly.diagnostics);
   const trace=serializeTraceForSave(body.trace);
   const actualOnly=validateTraceActualOnly(trace);
   if(!actualOnly.valid)fail('TRACE_INVALID','A trace may only store actual observations; expectations and approvals are a separate confirmed action',actualOnly.diagnostics);
   if(trace.schema!==INTERACTION_TRACE_SCHEMA)fail('INPUT_INVALID',`trace.schema must be ${INTERACTION_TRACE_SCHEMA}`);
   if(!INTERACTION_TRACE_MODES.includes(trace.mode))fail('INPUT_INVALID',`trace.mode must be one of ${INTERACTION_TRACE_MODES.join('|')}`);
   if(!Array.isArray(trace.steps)||!trace.steps.length)fail('TRACE_EMPTY','A saved trace requires at least one observed step');
   if(trace.steps.length>INTERACTION_TRACE_LIMITS.steps)fail('TRACE_TOO_LARGE',`A saved trace holds at most ${INTERACTION_TRACE_LIMITS.steps} steps`);
   const stale=traceStale(trace,{revision:body.expectedRevision,specHash:compiled.identity?.specHash??null});
   if(stale.stale)fail('TRACE_STALE',`Trace is not bound to the current candidate head (${stale.reasons.join(', ')}); refresh and explicitly rebuild the observation instead of silently rebasing it`,[requirementIssue('REQUIREMENTS_TRACE_STALE','/trace',`Trace baseRevision ${String(trace.baseRevision)} / specHash ${String(trace.specHash).slice(0,12)}… is stale`)]);
   if(!trace.specIdentity||trace.specIdentity.specHash!==compiled.identity?.specHash)fail('TRACE_SPEC_IDENTITY_MISMATCH','Trace specIdentity must equal the exact current compiled specification identity');
   const traces=Array.isArray(state.interactionTraces)?state.interactionTraces:[];
   if(traces.some(item=>item?.id===trace.id))fail('TRACE_ALREADY_SAVED',`Trace ${trace.id} is already saved; start a new observation instead of overwriting saved actual evidence`);
   const saved={...trace,savedRevision:body.expectedRevision+1,savedAt:new Date().toISOString(),actualOnly:true,approves:false,appliesChanges:false};
   state.interactionTraces=[...traces,saved].slice(-INTERACTION_TRACE_LIMITS.traces);
   return {state,result:{applied:true,action:'save-trace',trace:{id:saved.id,mode:saved.mode,baseRevision:saved.baseRevision,savedRevision:saved.savedRevision,stepCount:saved.steps.length,counts:{allowed:saved.steps.filter(step=>step.status==='allowed').length,denied:saved.steps.filter(step=>step.status==='denied').length,blocked:saved.steps.filter(step=>step.status==='blocked').length},actualOnly:true,approves:false,appliesChanges:false},note:'Saved observation contains actual results only. It is not an acceptance expectation and approves nothing.'}};
  }
  else if(body.action==='create-acceptance-suggestion'){
   // Independent acceptance expectation is a separate, explicitly confirmed human action.
   // It writes a DRAFT scenario expectation plus a pending-review record; it never copies the
   // observed actual into expect, never approves and never makes validated/run/export ready.
   if(!state.specification)fail('COMPOSITION_REQUIRED','Acceptance suggestions require a composed specification');
   if(typeof body.traceId!=='string'||!body.traceId)fail('INPUT_INVALID','create-acceptance-suggestion requires a saved traceId');
   const traces=Array.isArray(state.interactionTraces)?state.interactionTraces:[];
   const trace=traces.find(item=>item?.id===body.traceId);
   if(!trace)fail('TRACE_UNKNOWN',`Trace ${body.traceId} is not saved in this project; save the observation first`);
   if(trace.savedRevision!==body.expectedRevision)fail('TRACE_STALE',`Saved trace was recorded at revision ${String(trace.savedRevision)} but the current revision is ${body.expectedRevision}; older traces are read-only — refresh and explicitly rebuild the observation`,[requirementIssue('REQUIREMENTS_TRACE_STALE','/traceId','The saved trace is no longer bound to the current head')]);
   const compiled=currentComposedIdentity(state);
   if(trace.specHash!==compiled.identity?.specHash)fail('TRACE_STALE','Saved trace specHash does not match the current candidate head');
   if(trace.mode==='real_request')fail('ACCEPTANCE_EVIDENCE_INVALID','A real-request trace on a synthetic world cannot be turned into acceptance evidence; rebuild it in synthetic mode or use a real verified implementation',[requirementIssue('REQUIREMENTS_ACCEPTANCE_EVIDENCE_INVALID','/traceId','real_request traces are not model-derived acceptance evidence')]);
   const suggestion=buildAcceptanceSuggestion({
    trace,
    expected:body.expected,
    basis:body.basis,
    confirmed:body.confirmed===true,
    scenarioId:body.scenarioId,
    name:body.name,
    sourceRefs:body.sourceRefs??[],
    acceptanceIds:body.acceptanceIds??[],
   });
   if(!suggestion.valid)failDiagnostics('ACCEPTANCE_SUGGESTION_INVALID','The acceptance suggestion is incomplete: it needs an independently entered expectation, its basis and an explicit human confirmation',suggestion.diagnostics);
   const probe={...structuredClone(state.specification),scenarios:[structuredClone(suggestion.scenario)]};
   const structureIssues=composedScenarioStructureDiagnostics(probe);
   if(structureIssues.length)failDiagnostics('ACCEPTANCE_SUGGESTION_INVALID','The suggested scenario is not structurally valid against the current specification',structureIssues);
   state.specification.scenarios=[...(Array.isArray(state.specification.scenarios)?state.specification.scenarios:[]),structuredClone(suggestion.scenario)];
   const record={...suggestion.record,savedRevision:body.expectedRevision+1,recordedAt:new Date().toISOString(),review:{status:'pending_human_review',requiredActions:['validate-candidate','approve'],reviewedBy:null,note:'Draft expectation written from a separately typed expected basis; it still needs explicit validation, review and approval.'}};
   state.acceptanceSuggestions=[...(Array.isArray(state.acceptanceSuggestions)?state.acceptanceSuggestions:[]),record].slice(-32);
   const validation=refreshComposedCandidate(state,body.expectedRevision+1);
   return {state,result:{applied:true,action:'create-acceptance-suggestion',scenarioId:suggestion.scenario.id,expectedHash:record.expectedHash,basis:record.basis,stage:state.composition?.stage??'draft',requiresHumanReview:true,autoApproved:false,publishable:validation?.publishable===true,note:'A draft scenario expectation plus a pending-review record were written. The observation actual was not reused as the expectation; approval, run and export gates are unchanged and still closed.'}};
  }
  else if(body.action==='review-disposition'){
   if(!['rejected','revoked'].includes(body.decision))fail('INPUT_INVALID','review-disposition only supports rejected or revoked; accepted stays in whole-spec approve');
   const ledger=Array.isArray(state.questionDispositions)?state.questionDispositions:[];
   const proposal=ledger.find(item=>item.kind==='resolve-from-source'&&item.id===body.proposalId&&item.proposalHash===body.proposalHash);
   if(!proposal)fail('DISPOSITION_REVIEW_REQUIRED','proposalId and exact proposalHash must identify a preserved source interpretation');
   state.questionDispositions??=[];state.questionDispositions.push(annotateDispositionDecision({kind:'review',proposalId:body.proposalId,proposalHash:body.proposalHash,authority:'local_human_review',decision:body.decision,reviewText:text(body.reviewText,'reviewText',8000),recordedAt:new Date().toISOString(),revision:body.expectedRevision+1,id:'review.'+randomUUID()},proposal));
  }
  else if(body.action==='amend-obligations'){
   const currentLedger=authorityLedger(state);
   if(!currentLedger)fail('SOURCE_OBLIGATION_LEDGER_MISSING','No obligation ledger exists to amend');
   if(body.expectedLedgerHash!==currentLedger.ledgerHash)fail('SOURCE_OBLIGATION_REVIEW_STALE','expectedLedgerHash does not match the current ledger');
   state.sourceObligations=amendSourceObligations({model:authorityModel(state),ledger:currentLedger,edits:body.edits,reviewText:body.reviewText,revision:body.expectedRevision+1});
   state.sourceObligationReview=null;
  }
  else if(body.action==='migrate-obligations'){
   const currentLedger=authorityLedger(state);
   if(!currentLedger)fail('SOURCE_OBLIGATION_LEDGER_MISSING','No obligation ledger exists to migrate');
   if(currentLedger.schema===SOURCE_OBLIGATIONS_SCHEMA_V2)fail('INPUT_INVALID',`Obligation ledger is already ${SOURCE_OBLIGATIONS_SCHEMA_V2}`);
   if(body.expectedLedgerHash!==currentLedger.ledgerHash)fail('SOURCE_OBLIGATION_REVIEW_STALE','expectedLedgerHash does not match the current ledger');
   const migrated=migrateSourceObligationsToV2({model:authorityModel(state),ledger:currentLedger,revision:body.expectedRevision+1,queryModule:state.specification?.queryModule??null,qualityMeasurements:state.specification?.qualityMeasurements??null,presentationBindings:state.specification?.presentationBindings??null});
   state.sourceObligations=migrated.ledger;state.sourceObligationReview=null;
   if(state.specification)state.specification.provenance.obligations=migrated.ledger;
   if(state.specification)refreshComposedCandidate(state,body.expectedRevision+1);
   return {state,result:{applied:true,migrated:true,reviewRequired:true,schema:migrated.ledger.schema,assessmentVersion:assessmentVersionFor(migrated.ledger),ledgerHash:migrated.ledger.ledgerHash,missingMappings:migrated.missingMappings,...(state.specification?{stage:state.composition?.stage??'draft'}:{})}};
  }
  else if(body.action==='validate-candidate'){
 if(body.validationPolicy!==undefined&&!['validation/1','validation/2'].includes(body.validationPolicy))fail('INPUT_INVALID','validationPolicy must be validation/1 or validation/2');
 const validationPolicy=body.validationPolicy??state.composition?.validationPolicy??'validation/1';
   if(!state.specification)fail('COMPOSITION_REQUIRED','validate-candidate requires a composed specification; run action=migrate-specification first');
   const compiled=compiledSpecOrFail(state);
   if(body.specHash!==undefined&&(typeof body.specHash!=='string'||!HASH_TEXT_RE.test(body.specHash)))fail('INPUT_INVALID','specHash must be a lowercase SHA-256 digest');
   if(body.sourceSetHash!==undefined&&(typeof body.sourceSetHash!=='string'||!HASH_TEXT_RE.test(body.sourceSetHash)))fail('INPUT_INVALID','sourceSetHash must be a lowercase SHA-256 digest');
   if(body.specHash!==undefined&&body.specHash!==compiled.identity.specHash)fail('COMPOSITION_STALE','specHash does not match the current candidate head',[{code:'REQUIREMENTS_COMPOSITION_STALE',severity:'error',path:'/specHash',message:'Refresh the current candidate head before validating it'}]);
   if(body.sourceSetHash!==undefined&&body.sourceSetHash!==sourceSetHash(authorityModel(state)))fail('COMPOSITION_STALE','sourceSetHash does not match the current source set',[{code:'REQUIREMENTS_COMPOSITION_STALE',severity:'error',path:'/sourceSetHash',message:'The source set changed; refresh the current candidate before validating it'}]);
   const evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)});
   const obligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null);
   const validation=composeValidation(state,state.specification,compiled,evaluation,obligationEvaluation,'validated',body.expectedRevision+1,validationPolicy);
   if(!validation.publishable)failNotValidated(validation);

   // N02: a validate click is not a review. Re-derive every open item against the exact current

   // head first (a covering scenario or a passing replay may genuinely close one), then refuse to

   // promote while anything is still open.

   reconcileStateDebts(state,{reviewChanges:[],revision:body.expectedRevision+1,reason:'validate-candidate'});

   failOpenDebts(state.verificationObligations,body.expectedRevision+1,'validate-candidate');
   const previous=state.composition??{};
   state.composition={schema:COMPOSITION_SCHEMA,stage:'validated',validation,approvedBaselineRef:previous.approvedBaselineRef??null,baselineHistory:previous.baselineHistory??[],migration:previous.migration??null,runValidation:previous.runValidation??null,approvedRevision:previous.approvedRevision??null,updatedRevision:body.expectedRevision+1,recordedAt:new Date().toISOString()};
  if(validationPolicy==='validation/2')state.composition.validationPolicy=validationPolicy;
   return {state,result:{applied:true,mode:'validated',stage:'validated',validation}};
  }

  else if(body.action==='review-verification-debt'){
   // Closing a reviewable debt is a TRUSTED human decision bound to the exact current target
   // hash and an explicit independent source basis. It records review evidence; it is never
   // an approval, a validation stage or an acceptance.
   if(!body.expectedIdentity)fail('INPUT_INVALID','review-verification-debt must pin expectedIdentity so the review is bound to one exact snapshot',[requirementIssue('REQUIREMENTS_INPUT_INVALID','/expectedIdentity','A debt review without a pinned snapshot could certify a different head')]);
   if(!state.specification)fail('COMPOSITION_REQUIRED','Verification debts only exist on a composed specification');
   const compiledHead=compiledSpecOrFail(state);
   const headSourceSetHash=requirementChangeIdentity(state.specification,{revision:body.expectedRevision}).sourceSetHash;
   if(body.expectedIdentity.specHash!==compiledHead.identity.specHash||body.expectedIdentity.sourceSetHash!==headSourceSetHash)
    fail('COMPOSITION_STALE','The pinned snapshot no longer matches the current candidate head; re-read the exact expectation before deciding',[requirementIssue('REQUIREMENTS_COMPOSITION_STALE','/expectedIdentity','A debt decision must bind the exact current specHash/sourceSetHash')]);
   const decided=applyDebtDecision(state.verificationObligations??null,{debtId:body.debtId,decision:body.decision,reviewText:text(body.reviewText,'reviewText',8000),basisSourceIds:body.basisSourceIds,revision:body.expectedRevision+1,specification:state.specification,authority:'local_human_review'});
   if(!decided.ok)fail(decided.code,decided.message,[requirementIssue('REQUIREMENTS_'+decided.code,typeof body.debtId==='string'?body.debtId:'',decided.message)]);
   state.verificationObligations=decided.ledger;
   state.verificationDebtSummary=decided.summary;
   return {state,result:{applied:true,action:'review-verification-debt',debtId:body.debtId,decision:body.decision,status:decided.item.status,authority:'local_human_review',approves:false,note:'A debt decision is review evidence for one exact target hash; it is not an approval, validation or acceptance.'}};
  }
  else if(body.action==='record-quality-measurement'){
   // N03: trusted measurement ingestion. The record comes from the controlled local runner;
   // the service only accepts it when it names a CURRENT contract, pins that contract's exact
   // semantic hash, is not synthetic and its derived pass/fail agrees with operator+observed.
   if(!state.specification)fail('COMPOSITION_REQUIRED','Quality measurement records require a composed specification');
   const record=body.record;
   if(!isPlainObject(record))fail('INPUT_INVALID','record must be a plain object; use the controlled local runner output');
   const measurements=Array.isArray(state.specification.qualityMeasurements)?state.specification.qualityMeasurements:[];
   const contract=measurements.find(item=>item?.id===record.measurementId);
   if(!contract)fail('QUALITY_MEASUREMENT_UNKNOWN',`measurementId ${String(record.measurementId)} is not a current measurement contract`);
   if(record.synthetic===true)fail('QUALITY_MEASUREMENT_SYNTHETIC_REJECTED','A synthetic measurement cannot certify implementation; keep the contract pending');
   const identity=computeQualityMeasurementIdentity(contract);
   if(record.semanticHash!==identity.semanticHash)fail('QUALITY_MEASUREMENT_HASH_MISMATCH','The record pins a different contract semantic hash; re-measure against the current contract',[{code:'REQUIREMENTS_QUALITY_MEASUREMENT_HASH_MISMATCH',severity:'error',path:'/record/semanticHash',message:'record.semanticHash does not match the current contract'}]);
   if(record.operator!==contract.operator||record.target!==contract.target||record.unit!==contract.unit)fail('QUALITY_MEASUREMENT_TARGET_MISMATCH','The record was measured against a different operator/target/unit; the contract must not be relaxed to fit the measurement');
   const derivedPass=operatorPassed(contract.operator,record.observed,contract.target);
   if(derivedPass===null||record.passed!==derivedPass)fail('QUALITY_MEASUREMENT_RESULT_INCONSISTENT','record.passed must equal the value derived from operator/observed/target');
   const appended=appendMeasurementRecord(state.qualityMeasurementFeed??emptyMeasurementFeed(),record);
   if(!appended.ok)failDiagnostics('QUALITY_MEASUREMENT_RECORD_REJECTED',appended.diagnostics?.[0]?.message??'record rejected',appended.diagnostics);
   state.qualityMeasurementFeed=appended.feed;
   // The specification KEEPS its static pending commitment: a measurement is separate
   // evidence, not a rewritable contract field. The service gate derives from the feed, and
   // the exported package still reports the specification's truthful pending status.
   const ownIdentity=computeQualityMeasurementIdentity(contract);
   const ownRecord=appended.feed.records.filter(candidate=>candidate.measurementId===contract.id&&candidate.synthetic!==true&&candidate.semanticHash===ownIdentity.semanticHash).at(-1)??null;
   const derivedStatus=ownRecord?(ownRecord.passed===true?'implementation_validated':'implementation_failed'):PENDING_IMPLEMENTATION_VALIDATION;
   const validation=refreshComposedCandidate(state,body.expectedRevision+1);
   return {state,result:{applied:true,action:'record-quality-measurement',appended:appended.appended,idempotent:appended.idempotent,measurementId:record.measurementId,verificationId:record.verificationId??null,derivedStatus,specificationStatus:contract.status??null,feed:measurementFeedSummary(state.qualityMeasurementFeed),stage:state.composition?.stage??'draft',publishable:validation?.publishable===true,note:'A trusted measurement record moved the contract status. It is evidence, not approval, acceptance or production SLA; a new approval is required because the verification identity changed.'}};
  }
  else if(body.action==='migrate-id'){
   if(!state.specification)fail('COMPOSITION_REQUIRED','migrate-id requires a composed specification; run action=migrate-specification first');
   const revision=body.expectedRevision+1,mode=body.mode===undefined?'draft':body.mode;
   if(!COMPOSITION_MODES.includes(mode))fail('INPUT_INVALID','mode must be draft or validated');
   const baseline=requirementChangeIdentity(beforeSpecification,{revision});
   const migrated=migrateRequirementIds({before:beforeSpecification,mapping:body.mapping,expectedIdentity:baseline.expectedIdentity,mode,implementationHash:baseline.implementationHash});
   if(!migrated.valid)failDiagnostics('ID_MIGRATION_REJECTED','The stable-ID migration was rejected; nothing was committed',migrated.diagnostics);
   state.specification=migrated.candidate;
   syncProjectionFromSpecification(state);
   state.idMigrations=[...(Array.isArray(state.idMigrations)?state.idMigrations:[]).slice(-15),{schema:ID_MIGRATION_SCHEMA,revision,mode,migration:migrated.migration,recordedAt:new Date().toISOString()}];
   const compiled=compiledSpecOrFail(state);
   const validation=composeValidation(state,state.specification,compiled,evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)}),obligationEvaluationFor(state,state.sourceObligationReview??null),mode,revision,state.composition?.validationPolicy);
   if(mode==='validated'&&!validation.publishable)failNotValidated(validation);
   state.composition=compositionAfterWrite(state,validation,revision);
   reconcileStateDebts(state,{reviewChanges:[],revision,baseline:{specHash:baseline.identity.specHash,sourceSetHash:baseline.sourceSetHash},reason:'migrate-id'});
   return {state,result:{applied:true,action:'migrate-id',mode,stage:state.composition.stage,mapping:migrated.migration?.mapping??null,entries:migrated.migration?.entries??[],beforeSpecHash:migrated.migration?.beforeSpecHash??null,afterSpecHash:migrated.migration?.afterSpecHash??null,history:migrated.migration?.history??null,stageValidation:state.composition.validation,note:'Old->new IDs were rewritten in one atomic transaction; historical packages/runs/approvals keep the old IDs and resolve through the recorded mapping.'}};
  }
  else if(body.action==='approve'){
   const composed=!!state.specification;
   if(composed){
    const composition=state.composition??null,stage=composition?.stage??'draft';
    if(stage!=='validated'||composition?.validation?.publishable!==true)fail('VALIDATION_REQUIRED','Approve requires a validated candidate head; run validate-candidate (or submit the write with mode=validated) first',[{code:'REQUIREMENTS_VALIDATION_REQUIRED',severity:'error',path:'/composition/stage',message:`Current composed stage is ${stage}; only a validated, publishable head can be approved`}]);
    const head=compiledSpecOrFail(state);
    if(composition.validation.specHash!==head.identity.specHash)fail('VALIDATION_REQUIRED','The validated receipt is not for the current candidate head',[{code:'REQUIREMENTS_VALIDATION_REQUIRED',severity:'error',path:'/composition/validation/specHash',message:'Re-run validate-candidate on the exact current head before approving'}]);
   }
   let evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)});
   const reviewedDispositions=assertReviewedDispositions(evaluation.questionDispositionEvaluation,body.reviewedDispositions);
   if(!evaluation.questionDispositionEvaluation.readyForReview)fail('NOT_READY','Specification requires further review',evaluation.questionDispositionEvaluation.reviewBlockers);
   const reviewText=text(body.reviewText,'reviewText',8000),coverage=validateCoverage(state.model,body.coverage),recordedAt=new Date().toISOString();
   if(reviewedDispositions.length){
    state.questionDispositions??=[];
    for(const proposal of reviewedDispositions)state.questionDispositions.push(annotateDispositionDecision({kind:'review',proposalId:proposal.id,proposalHash:proposal.proposalHash,authority:'local_human_review',decision:'accepted',reviewText,recordedAt,revision:body.expectedRevision+1},dispositionProposalById(state,proposal.id,proposal.proposalHash)));
    evaluation=evaluate(state.model,state.questionDispositions,{sourceRelations:authoritySourceRelations(state)});
   }
   if(!evaluation.compilation.readiness.specification.ready)fail('NOT_READY','Specification still has unresolved blockers',evaluation.compilation.readiness.specification.blockers);
   let sourceObligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null);
   if(state.model.schema==='aisep-requirements-model/2'&&!sourceObligationEvaluation.ready&&!state.sourceObligations)fail('SOURCE_OBLIGATION_REVIEW_REQUIRED',`Source-obligation ledger and human review are required by ${sourceObligationEvaluation.assessmentVersion}`,sourceObligationEvaluation.blockers);
   const templateAssessmentForApproval=assessTemplateManifest();
   if(!templateAssessmentForApproval.current?.templatesCurrent)fail('NOT_READY','Template manifest/source projection needs review before approval',templateAssessmentForApproval.diagnostics);
   const ruleAudit=auditRuleEvidence({model:authorityModel(state),obligations:authorityLedger(state)});
   if(state.model.schema==='aisep-requirements-model/2'&&!ruleAudit.ready)fail('NOT_READY','Rule-direction/evidence audit has unresolved errors',ruleAudit.diagnostics);
   if(authorityLedger(state)){
    // T08: a scoped review whose exact scope identity and source subset are still
    // current is inherited as-is; no second human digest event is fabricated. A new
    // digest input still records a new explicit human decision.
    const inheritCurrentReview=!body.obligationReview&&sourceObligationEvaluation.reviewCurrent===true&&isScopedReviewRecord(sourceObligationEvaluation.review);
    if(!inheritCurrentReview){
     const reviewFields=['ledgerHash','sourceSetHash','modelHash','reviewText'];
     if(!body.obligationReview)fail('SOURCE_OBLIGATION_REVIEW_REQUIRED','Review the exact current source-obligation ledger digest');
     if(!exact(body.obligationReview,reviewFields))fail('SOURCE_OBLIGATION_REVIEW_INVALID','obligationReview must bind exact ledger/source/model digests');
     if(body.obligationReview.ledgerHash!==sourceObligationEvaluation.ledgerHash||body.obligationReview.sourceSetHash!==sourceObligationEvaluation.sourceSetHash||body.obligationReview.modelHash!==sourceObligationEvaluation.modelHash)fail('SOURCE_OBLIGATION_REVIEW_STALE','obligationReview is not for the current ledger/source/model');
     state.sourceObligationReview=createObligationReview({evaluation:sourceObligationEvaluation,reviewText:body.obligationReview.reviewText,revision:body.expectedRevision+1});
     sourceObligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview);
    }
    if(!sourceObligationEvaluation.ready)fail('NOT_READY','Source-obligation review still has blockers',sourceObligationEvaluation.blockers);
    state.sourceObligations={...(state.sourceObligations??authorityLedger(state)),reviewConfirmedAt:new Date().toISOString()};
   }
   // N02: approval re-checks the persistent debts against the exact current head; an earlier

   // validate receipt or a replayed trajectory never substitutes for this.

   reconcileStateDebts(state,{reviewChanges:[],revision:body.expectedRevision+1,reason:'approve'});

   failOpenDebts(state.verificationObligations,body.expectedRevision+1,'approve');
   const basePins=pinsFor(state.model,evaluation,sourceObligationEvaluation);
   let approvalPins=basePins;
   if(composed){
    // The human review receipt is part of the composed provenance identity, so the
    // approval binds the identity recorded *after* this review, never a stale one.
    state.specification.provenance.obligations=state.sourceObligations??null;
    const compiled=compiledSpecOrFail(state);
    const refreshed=composeValidation(state,state.specification,compiled,evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)}),obligationEvaluationFor(state,state.sourceObligationReview??null),'validated',body.expectedRevision+1,state.composition?.validationPolicy);
    if(!refreshed.publishable)failNotValidated(refreshed);
    approvalPins=composedPinsFrom(basePins,compiled);
    const previous=state.composition??{},history=[...(previous.baselineHistory??[])];
    if(previous.approvedBaselineRef&&!history.some(item=>item.revision===previous.approvedBaselineRef.revision&&item.specHash===previous.approvedBaselineRef.specHash))history.push({...previous.approvedBaselineRef,supersededAt:recordedAt,supersededRevision:body.expectedRevision+1});
    state.approval={pins:approvalPins,reviewText,coverage,reviewedDispositions,authority:'local_human_review',recordedAt};
    state.composition={...previous,schema:COMPOSITION_SCHEMA,stage:'approved',validation:refreshed,approvedBaselineRef:approvedBaselineRef(compiled,body.expectedRevision+1,state.approval),baselineHistory:history.slice(-16),approvedRevision:body.expectedRevision+1,updatedRevision:body.expectedRevision+1,recordedAt};
   }else state.approval={pins:approvalPins,reviewText,coverage,reviewedDispositions,authority:'local_human_review',recordedAt};
  }else if(body.action==='run'){
   const evaluation=evaluate(state.model,state.questionDispositions??[],{sourceRelations:authoritySourceRelations(state)}),sourceObligationEvaluation=obligationEvaluationFor(state,state.sourceObligationReview??null),basePins=pinsFor(state.model,evaluation,sourceObligationEvaluation),composed=!!state.specification;
   let pins=basePins,report;
   if(composed){
    const composition=state.composition??null,stage=composition?.stage??'draft';
    if(stage!=='approved')fail('VALIDATION_REQUIRED','A composed formal run requires an approved current head',[{code:'REQUIREMENTS_VALIDATION_REQUIRED',severity:'error',path:'/composition/stage',message:`Current composed stage is ${stage}; run is only available on an approved head`}]);
    const compiled=compiledSpecOrFail(state);
    if(!sourceObligationEvaluation.ready)fail('NOT_READY',`Source-obligation ${sourceObligationEvaluation.assessmentVersion} is not ready`,sourceObligationEvaluation.blockers);
    pins=composedPinsFrom(basePins,compiled);
    if(!isCurrent(state.approval,pins))fail('APPROVAL_REQUIRED','Review the current source and candidate first');
    if(!Array.isArray(state.specification.scenarios)||!state.specification.scenarios.length)fail('SIMULATION_UNSUPPORTED','No declared composed scenarios to run');
    report=simulateRequirementSpecification(state.specification,{specIdentity:compiled.identity});
   }else{
    if(state.model.schema==='aisep-requirements-model/2'&&!sourceObligationEvaluation.ready)fail('NOT_READY',`Source-obligation ${sourceObligationEvaluation.assessmentVersion} is not ready`,sourceObligationEvaluation.blockers);
    if(!isCurrent(state.approval,pins))fail('APPROVAL_REQUIRED','Review the current source and candidate first');
    if(!evaluation.compilation.readiness.simulation.ready||!state.model.scenarios.length)fail('SIMULATION_UNSUPPORTED','No executable current independent scenarios');
    report=simulateRequirementModel(state.model);
   }
   state.run={pins,report,reportHash:hash(report),recordedAt:new Date().toISOString(),...(composed?{schema:SCENARIO_EXECUTION_SCHEMA}:{})};
   if(composed){
    const previous=state.composition??{};
    state.composition={...previous,runValidation:{schema:'aisep-rdl-composition-run-validation/1',revision:body.expectedRevision+1,reportHash:hash(report),passed:report.passed===true,expectationsMatched:report.expectationsMatched===true,blockedSteps:report.blockedSteps??0,failureCount:(report.failures??[]).length,scenarioIds:(report.scenarios??[]).map(scenario=>scenario.id),recordedAt:new Date().toISOString()},updatedRevision:body.expectedRevision+1};
   }
  }
  const checked=compileRequirementModel(state.model);if(!checked.valid)fail('MODEL_INVALID','Mutation exceeds the requirement model contract',checked.diagnostics);
  // `save-trace` writes only a sidecar observation record (no specification bytes), so it
  // must not demote an approved head to draft by re-running the draft validation here.
  if(state.specification&&!['approve','run','validate-candidate','migrate-specification','patch','save-trace'].includes(body.action))refreshComposedCandidate(state,body.expectedRevision+1);

  if(state.specification&&beforeSpecification&&CHANGE_TRANSACTION_ACTIONS.has(body.action))applyChangeTransactionAndDebts(state,body,beforeSpecification,{mode:transactionModeFor(body),revision:body.expectedRevision+1,action:body.action});

  if(['patch','replace','migrate','answer','feedback','sync-source'].includes(body.action)){state.change=changeBetween(before,state.model);if(state.change.semanticChanged&&state.run&&!(state.runHistory??[]).some(item=>item.reportHash===state.run.reportHash))state.runHistory=[...(state.runHistory??[]).slice(-7),{...structuredClone(state.run),archivedAt:new Date().toISOString(),archivedRevision:body.expectedRevision,current:false}];}
  if(REVIEW_INHERITANCE_ACTIONS.includes(body.action)&&state.specification&&beforeSpecification)recordReviewInheritance(state,beforeSpecification,body.expectedRevision+1);
  return {state,result:{applied:true,...(body.action==='sync-source'?{sourceSync:{historyMode:state.sourceReviews.at(-1).historyMode??'snapshot',preservedSourceCount:before.sources.length,addedSourceCount:state.model.sources.length-before.sources.length}}:{}),...(state.specification?{stage:state.composition?.stage??'draft',validation:state.composition?.validation??null}:{})}};
 });
  return actionReceipt(projectDir,result);
}

// N01: a write receipt carries the post-write view AND the snapshot it came from, so
// downstream consumers (compiler agenda, package export, consumer current pins) never
// need a second read that could straddle a newer revision.
function actionReceipt(projectDir,result){
 const snapshot=readRequirementsSnapshot(projectDir);
 return {...snapshot.view,result,
  receiptSnapshot:{schema:snapshot.schema,revision:snapshot.revision,recordedAt:snapshot.recordedAt,composed:snapshot.composed,stage:snapshot.stage,sourceCurrent:snapshot.sourceCurrent,sourceSetHash:snapshot.sourceSetHash,currentPinsHash:snapshot.currentPinsHash,identity:snapshot.identity,pins:snapshot.pins},
  receiptSpecification:snapshot.specification};
}

// Exact, bounded model navigation; UI uses the complete project view separately.
export function readRequirementsContext(projectDir,args={}){
 if(!exact(args,['view','collection','id','offset','limit','paths']))fail('INPUT_INVALID','Unknown context query fields');
 const view=readRequirementsModel(projectDir),mode=args.view??'summary';
 if(Object.hasOwn(args,'paths')&&(mode!=='object'||view.model?.schema!=='aisep-requirements-model/2'||!collections.some(name=>view.model[name].some(item=>item.id===args.id))))fail('INPUT_INVALID','Selected path hashes require a version-two top-level object');
 const offset=args.offset??0,limit=args.limit??(mode==='object'&&view.model?.schema==='aisep-requirements-model/2'?3000:2000);
 if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>3000)fail('INPUT_INVALID','Use a bounded nonnegative offset and limit 1..3000');
 if(mode==='language'){
  const reference=JSON.stringify(languageReference(args.collection,view.model?.schema));
  if(offset>reference.length)fail('INPUT_INVALID','Offset exceeds language reference');
  const end=Math.min(reference.length,offset+limit);return {encoding:'json-fragment',offset,text:reference.slice(offset,end),nextOffset:end<reference.length?end:null,totalChars:reference.length};
 }
 if(!view.initialized)return {initialized:false,revision:view.revision,next:'initialize from real user text via UI, or import existing requirements IR'};
 const base={initialized:true,revision:view.revision,sourceCurrent:view.sourceCurrent};
 if(mode==='source'||mode==='object'){
  const item=mode==='source'?view.model.sources.find(s=>s.id===args.id):findObject(view.model,args.id);
  if(!item)fail('OBJECT_UNKNOWN','Unknown source or model object');
  const encoded=mode==='source'?item.text:JSON.stringify(item),end=Math.min(encoded.length,offset+limit);
  if(offset>encoded.length)fail('INPUT_INVALID','Offset exceeds content length');
  return {...base,id:args.id,...(mode==='object'&&view.model.schema==='aisep-requirements-model/2'?{objectHash:requirementObjectHash(item),...(Object.hasOwn(args,'paths')?{pathHashes:requirementObjectPathHashes(item,args.paths)}:{})}:{}),encoding:mode==='source'?'plain-text':'json-fragment',offset,text:encoded.slice(offset,end),nextOffset:end<encoded.length?end:null,totalChars:encoded.length};
 }
 if(mode==='collection'){
  if(![...collections,'sources'].includes(args.collection))fail('INPUT_INVALID','Unknown collection');
  const entries=view.model[args.collection],count=Math.min(limit,10),items=[];
  if(offset>entries.length)fail('INPUT_INVALID','Offset exceeds collection length');
  const page={...base,collection:args.collection,offset,total:entries.length,nextOffset:null,items};
  for(const entry of entries.slice(offset,offset+count)){
   const refs=entry.sourceRefs??[],item={id:entry.id,text:(entry.name??entry.text??'').slice(0,120),sourceRefs:refs.slice(0,8),sourceRefCount:refs.length,sourceRefsOmitted:Math.max(0,refs.length-8)};
   if(items.length&&JSON.stringify({...page,items:[...items,item],nextOffset:offset+items.length+1}).length>3000)break;
   items.push(item);
  }
  const end=offset+items.length;page.nextOffset=end<entries.length?end:null;return page;
 }
 if(mode!=='summary')fail('INPUT_INVALID','Use summary, collection, source or object');
 return {...base,schema:view.model.schema,title:view.model.title.slice(0,160),counts:Object.fromEntries([...collections,'sources'].map(k=>[k,view.model[k].length])),
  ...(view.composition?{stage:view.composition.stage,publishable:view.composition.validation?.publishable===true,validationSpecHash:view.composition.validation?.specHash??null,approvedBaselineRef:view.approvedBaselineRef??null}:{}),
  readiness:{specification:{ready:view.compilation.readiness.specification.ready,blockers:view.compilation.readiness.specification.blockers.slice(0,6).map(b=>typeof b==='string'?b.slice(0,160):JSON.stringify(b).slice(0,160))},simulation:{ready:view.compilation.readiness.simulation.ready}},
  approvalCurrent:!!view.approval?.current,simulation:view.run?.current?(view.run.report.passed?'passed':'failed'):'not_current',
  sources:view.model.sources.slice(0,5).map(s=>({id:s.id,kind:s.kind,chars:s.text.length})),
  questions:view.model.questions.filter(q=>!q.answer&&!view.questionDispositionEvaluation.pendingSourceResolutions.some(p=>p.questionId===q.id)&&!view.questionDispositionEvaluation.acceptedSourceResolutions.some(p=>p.questionId===q.id)).slice(0,5).map(q=>({id:q.id,text:q.text.slice(0,180),blocking:q.blocking})),
  ...(view.questionDispositions.length?{pendingSourceResolutions:view.questionDispositionEvaluation.pendingSourceResolutions.slice(0,8).map(p=>({id:p.id,questionId:p.questionId,proposalHash:p.proposalHash})),pendingSourceResolutionCount:view.questionDispositionEvaluation.pendingSourceResolutions.length,reviewReadiness:view.reviewReadiness}:{}),
  navigation:{views:['language','collection','source','object'],collections:[...collections,'sources'],maxChars:3000,patchLimit:16,sourcePolicy:'immutable originals; human-only answers and approval'}};
}




