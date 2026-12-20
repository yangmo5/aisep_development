// Source-linked interpretations are proposals. They never create human answers.
import {hash} from '../dsl/hash.mjs';
import {ID_PATTERN,inspectJSON,validateStructure} from '../dsl/schema.mjs';
import {compileRequirementModel} from './model.mjs';
import {
  REVIEW_SCOPE_ALGORITHM,
  SCOPE_IDENTITY_FIELDS,
  applyReviewScopeIdentity,
  classifyNewSources,
  computeReviewScopeIdentity,
  reviewDecisionHash,
} from './review-scope.mjs';

const schemaName='aisep-requirements-question-disposition/1';
const identifier={type:'string',pattern:ID_PATTERN};
const digest={type:'string',pattern:'^[a-f0-9]{64}$'};
const nonempty=maxLength=>({type:'string',minLength:1,maxLength,pattern:'\\S'});
const closed=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const canonicalEvidenceSchema=closed({sourceId:identifier,start:{type:'integer',minimum:0},end:{type:'integer',minimum:1},text:nonempty(3000)});
const evidenceSchema={oneOf:[canonicalEvidenceSchema,closed({sourceId:identifier,text:nonempty(3000)})]};
export const questionResolutionPatchSchema=closed({op:{enum:['propose-resolution']},questionId:identifier,questionHash:digest,sourceEvidence:{type:'array',minItems:1,maxItems:8,items:evidenceSchema},rationale:nonempty(2000)});
const canonicalPatchSchema={...questionResolutionPatchSchema,properties:{...questionResolutionPatchSchema.properties,sourceEvidence:{...questionResolutionPatchSchema.properties.sourceEvidence,items:canonicalEvidenceSchema}}};
const copy=value=>structuredClone(value);
const fail=(code,message)=>{const error=new Error(message);error.code=`REQUIREMENTS_DISPOSITION_${code}`;throw error;};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>keys.includes(key));
const isHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const pair=proposal=>({id:proposal.id,proposalHash:proposal.proposalHash});
const sorted=values=>[...values].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);

export const questionResolutionQuestionHash=question=>hash(question);
export const questionResolutionSourcesHash=model=>hash(model.sources);

function validatePatch(patch,canonicalEvidence=false) {
  const jsonIssues=inspectJSON(patch);
  if(jsonIssues.length||validateStructure(patch,canonicalEvidence?canonicalPatchSchema:questionResolutionPatchSchema).length||JSON.stringify(patch).length>12000)fail('INPUT_INVALID','Use a bounded propose-resolution patch with exact source ranges or unique exact source quotations and a rationale.');
  // validateStructure implements the shared DSL schema subset; enforce these
  // transport bounds explicitly even for callers that do not use JSON Schema.
  if(!patch.rationale.trim()||patch.rationale.length>2000||patch.sourceEvidence.length<1||patch.sourceEvidence.length>8||patch.sourceEvidence.some(evidence=>!evidence.text.trim()||evidence.text.length>3000))fail('INPUT_INVALID','Use one to eight source quotations (at most 3000 characters each) and a rationale of at most 2000 characters.');
  for(const evidence of patch.sourceEvidence)if(Object.hasOwn(evidence,'start')&&(evidence.start>=evidence.end||evidence.end-evidence.start!==evidence.text.length))fail('EVIDENCE_INVALID','Source evidence must use a nonempty exact UTF-16 range.');
  if(canonicalEvidence&&new Set(patch.sourceEvidence.map(evidence=>JSON.stringify([evidence.sourceId,evidence.start,evidence.end,evidence.text]))).size!==patch.sourceEvidence.length)fail('EVIDENCE_INVALID','Repeated source evidence is not permitted.');
}

function normalizeEvidence(model,evidenceItems) {
  return evidenceItems.map(evidence=>{
    const source=model.sources.find(item=>item.id===evidence.sourceId);
    if(!source)fail('EVIDENCE_INVALID','The cited source must exist in the preserved source set.');
    let {start,end}=evidence;
    if(!Object.hasOwn(evidence,'start')){
      start=source.text.indexOf(evidence.text);
      // Advance one UTF-16 code unit so overlapping occurrences also make a
      // quotation ambiguous. Exact ranges remain available for repeated text.
      if(start<0||source.text.indexOf(evidence.text,start+1)!==-1)fail('EVIDENCE_INVALID','A quote-only citation must match exactly once in its source; otherwise supply its exact UTF-16 range.');
      end=start+evidence.text.length;
    }
    if(end>source.text.length||source.text.slice(start,end)!==evidence.text)fail('EVIDENCE_INVALID','The cited text must exactly match its preserved source range.');
    return {sourceId:evidence.sourceId,start,end,text:evidence.text};
  });
}

const SCOPED_PROPOSAL_KEYS=Object.freeze(['scopeAlgorithm','scopeHash','sourceSubsetHash','dependencyHash','semanticHash','templateHash','sourceIds','objectIds','modelSourceIds']);
const SCOPED_DECISION_KEYS=Object.freeze(['scopeAlgorithm','scopeHash','sourceSubsetHash','dependencyHash','semanticHash','templateHash','sourceIds','objectIds','obligationIds','decisionId','originalRecordHash','inheritedFrom','inheritance']);
const isScoped=proposal=>proposal?.scopeAlgorithm===REVIEW_SCOPE_ALGORITHM;

function contentFrom(proposal, {includeScope=isScoped(proposal)}={}) {
  const content={kind:'resolve-from-source',questionId:proposal.questionId,questionHash:proposal.questionHash,sourcesHash:proposal.sourcesHash,sourceEvidence:copy(proposal.sourceEvidence),rationale:proposal.rationale};
  if(includeScope){
    for(const key of SCOPED_PROPOSAL_KEYS)if(Object.hasOwn(proposal,key))content[key]=copy(proposal[key]);
  }
  return content;
}

// A minimal composed-specification view for the model-only disposition module: the
// question node and its exact source subset are the whole review scope here.
function specificationForModel(model){
  return {schema:'aisep-rdl-specification/1',model,queryModule:null,semanticPlans:[],scenarios:[],presentationBindings:[],qualityMeasurements:[],
    provenance:{schema:'aisep-rdl-provenance/1',obligations:null,interpretations:[],sourceRelations:[]}};
}

/** Exact scoped identity for one question interpretation; null when unavailable. */
function dispositionScope(model, question, evidenceSources){
  try{
    const identity=computeReviewScopeIdentity({specification:specificationForModel(model),obligationIds:[],objectIds:[question.id],sourceIds:evidenceSources});
    return {scopeAlgorithm:identity.algorithm,scopeHash:identity.scopeHash,sourceSubsetHash:identity.sourceSubsetHash,dependencyHash:identity.dependencyHash,semanticHash:identity.semanticHash,templateHash:identity.templateHash,sourceIds:identity.sourceIds,objectIds:identity.objectIds,modelSourceIds:(model.sources??[]).map(source=>source.id).filter(id=>typeof id==='string').sort()};
  }catch{
    return null;
  }
}

/** Called by the service after the compiler has enforced source/object delivery. */
export function createSourceResolution(model,patch,{createdRevision,recordedAt}={}) {
  validatePatch(patch);
  const question=model.questions.find(item=>item.id===patch.questionId);
  if(!question)fail('QUESTION_UNKNOWN','The disposition must refer to an existing question.');
  if(question.answer)fail('QUESTION_ANSWERED','Preserved human answers cannot be relabeled as model interpretations.');
  if(questionResolutionQuestionHash(question)!==patch.questionHash)fail('QUESTION_CHANGED','The original question changed; retrieve the current question before proposing a disposition.');
  const canonicalPatch={...patch,sourceEvidence:normalizeEvidence(model,patch.sourceEvidence)};
  validatePatch(canonicalPatch,true);
  if(createdRevision!==undefined&&(!Number.isSafeInteger(createdRevision)||createdRevision<0))fail('INPUT_INVALID','createdRevision must be a nonnegative safe integer.');
  if(recordedAt!==undefined&&(typeof recordedAt!=='string'||!Number.isFinite(Date.parse(recordedAt))))fail('INPUT_INVALID','recordedAt must be a valid timestamp.');
  const scope=dispositionScope(model,question,[...new Set(canonicalPatch.sourceEvidence.map(evidence=>evidence.sourceId))]);
  // The scope identity is additive: a model whose dependency graph cannot be built
  // keeps the previous whole-source-set proposal behaviour rather than failing.
  const proposal={...canonicalPatch,...(scope?scope:{}),sourcesHash:questionResolutionSourcesHash(model)};
  const content=contentFrom(proposal),proposalHash=hash(content);
  return {schema:schemaName,id:`resolution.${proposalHash}`,authority:'model_proposal',...content,proposalHash,...(createdRevision!==undefined?{createdRevision}:{}),...(recordedAt!==undefined?{recordedAt}:{})};
}

function validateProposal(proposal) {
  const allowed=['schema','id','authority','kind','questionId','questionHash','sourcesHash','sourceEvidence','rationale','proposalHash','createdRevision','recordedAt',...(isScoped(proposal)?SCOPED_PROPOSAL_KEYS:[])];
  if(!exact(proposal,allowed)||proposal.schema!==schemaName||proposal.kind!=='resolve-from-source'||proposal.authority!=='model_proposal'||!isHash(proposal.sourcesHash)||!isHash(proposal.proposalHash))fail('LEDGER_INVALID','Stored disposition proposal has an invalid closed contract.');
  try{validatePatch({op:'propose-resolution',questionId:proposal.questionId,questionHash:proposal.questionHash,sourceEvidence:proposal.sourceEvidence,rationale:proposal.rationale},true);}catch{fail('LEDGER_INVALID','Stored disposition evidence must use canonical exact source ranges.');}
  if(hash(contentFrom(proposal))!==proposal.proposalHash||proposal.id!==`resolution.${proposal.proposalHash}`)fail('LEDGER_INVALID','Stored disposition does not match its immutable content hash.');
  if(isScoped(proposal)){
    if(SCOPE_IDENTITY_FIELDS.some(field=>!isHash(proposal[field]))||!Array.isArray(proposal.sourceIds)||!Array.isArray(proposal.objectIds)||!Array.isArray(proposal.modelSourceIds))fail('LEDGER_INVALID','Stored scoped disposition has an invalid scope identity.');
  }
  if(proposal.createdRevision!==undefined&&(!Number.isSafeInteger(proposal.createdRevision)||proposal.createdRevision<0))fail('LEDGER_INVALID','Stored disposition revision is invalid.');
  if(proposal.recordedAt!==undefined&&(typeof proposal.recordedAt!=='string'||!Number.isFinite(Date.parse(proposal.recordedAt))))fail('LEDGER_INVALID','Stored disposition timestamp is invalid.');
}

function validateDecision(event,proposals) {
  const scoped=event?.scopeAlgorithm===REVIEW_SCOPE_ALGORITHM;
  const allowed=['kind','proposalId','proposalHash','authority','decision','reviewText','recordedAt','revision','id',...(scoped?SCOPED_DECISION_KEYS:[])];
  if(!exact(event,allowed)||event.kind!=='review'||event.authority!=='local_human_review'||!['accepted','rejected','revoked'].includes(event.decision)||typeof event.reviewText!=='string'||!event.reviewText.trim()||event.reviewText.length>8000)fail('LEDGER_INVALID','Only an explicit preserved human review can decide a disposition.');
  const proposal=proposals.get(event.proposalId);
  if(!proposal||event.proposalHash!==proposal.proposalHash)fail('LEDGER_INVALID','The human review must bind an earlier exact proposal hash.');
  if(scoped){
    // A scoped decision records the original immutable decision payload and the
    // exact scope identity it decided; it may not claim a different scope than the
    // proposal it binds.
    if(SCOPE_IDENTITY_FIELDS.some(field=>!isHash(event[field]))||event.originalRecordHash!==reviewDecisionHash(event))fail('LEDGER_INVALID','A scoped human decision must preserve its immutable content hash.');
    if(proposal.scopeAlgorithm===REVIEW_SCOPE_ALGORITHM&&(event.scopeHash!==proposal.scopeHash||event.sourceSubsetHash!==proposal.sourceSubsetHash||event.semanticHash!==proposal.semanticHash||event.dependencyHash!==proposal.dependencyHash))fail('LEDGER_INVALID','A scoped human decision must bind the exact proposal scope identity.');
  }
  if(event.recordedAt!==undefined&&(typeof event.recordedAt!=='string'||!Number.isFinite(Date.parse(event.recordedAt))))fail('LEDGER_INVALID','Stored decision timestamp is invalid.');
  if(event.revision!==undefined&&(!Number.isSafeInteger(event.revision)||event.revision<0))fail('LEDGER_INVALID','Stored decision revision is invalid.');
}

/**
 * T08 scoped currency: a disposition is current while the question's exact scope
 * identity (question + cited source subset + dependency closure) is unchanged and no
 * unclassified/related new source has appeared. Unrelated classified supplements do
 * not stale the interpretation; the whole specification still needs new confirmation.
 */
function scopedDispositionStatus(model,proposal,sourceRelations){
  const question=model.questions.find(item=>item.id===proposal.questionId);
  if(!question||question.answer||questionResolutionQuestionHash(question)!==proposal.questionHash)return {current:false,reason:'question-changed',changed:['questionHash']};
  if(!Array.isArray(proposal.modelSourceIds))return {current:false,reason:'missing-source-snapshot',changed:['modelSourceIds']};
  let identity;
  try{identity=computeReviewScopeIdentity({specification:specificationForModel(model),obligationIds:proposal.obligationIds??[],objectIds:proposal.objectIds??[proposal.questionId],sourceIds:proposal.sourceIds??[]});}
  catch(error){return {current:false,reason:'scope-identity-failed',changed:[],error:String(error?.message??error).slice(0,300)};}
  const changed=SCOPE_IDENTITY_FIELDS.filter(field=>proposal[field]!==identity[field]);
  const scopeCurrent=changed.length===0;
  const classification=classifyNewSources({beforeSourceIds:proposal.modelSourceIds,afterSources:model.sources??[],sourceRelations});
  const scopeSourceIds=new Set(proposal.sourceIds??identity.sourceIds);
  const relatedBlocks=classification.blocking.filter(item=>item.relatedSourceIds.some(id=>scopeSourceIds.has(id)));
  const current=scopeCurrent&&classification.unclassified.length===0&&relatedBlocks.length===0;
  return {
    current,scopeCurrent,changed,
    reason:scopeCurrent?(relatedBlocks.length?'source-replaced':classification.unclassified.length?'unclassified-new-source':'scope-unchanged'):'scope-identity-changed',
    scopeIdentity:{scopeHash:identity.scopeHash,sourceSubsetHash:identity.sourceSubsetHash,dependencyHash:identity.dependencyHash,semanticHash:identity.semanticHash,sourceIds:identity.sourceIds},
    newSourceIds:classification.newSourceIds,
    unclassifiedSourceIds:classification.unclassified.map(item=>item.sourceId),
    relatedSourceIds:relatedBlocks.flatMap(item=>item.relatedSourceIds.filter(id=>scopeSourceIds.has(id))).sort(),
    classifications:classification.classifications,
  };
}

/** Structural provenance only: exact quotations do not establish entailment. */
export function evaluateQuestionDispositions(model,ledger=[],compilation=compileRequirementModel(model),options={}) {
  const sourceRelations=Array.isArray(options.sourceRelations)?options.sourceRelations:[];
  if(!Array.isArray(ledger)||ledger.length>1024||inspectJSON(ledger).length)fail('LEDGER_INVALID','Question disposition history must be a bounded JSON event array.');
  const proposals=new Map(),decisions=new Map(),latest=new Map();
  for(const event of ledger){
    if(event?.kind==='resolve-from-source'){
      validateProposal(event);
      if(proposals.has(event.id))fail('LEDGER_INVALID','A proposal identity may appear only once in immutable history.');
      proposals.set(event.id,event);latest.set(event.questionId,event.id);
    }else{validateDecision(event,proposals);decisions.set(event.proposalId,event);}
  }
  const pendingSourceResolutions=[],acceptedSourceResolutions=[],staleSourceResolutions=[],rejectedSourceResolutions=[],supersededSourceResolutions=[];
  const sourcesHash=questionResolutionSourcesHash(model);
  const scopedStatuses=new Map();
  for(const proposal of proposals.values()){
    const question=model.questions.find(item=>item.id===proposal.questionId),decision=decisions.get(proposal.id);
    const status=isScoped(proposal)
      ? scopedDispositionStatus(model,proposal,sourceRelations)
      : {current:!!question&&!question.answer&&questionResolutionQuestionHash(question)===proposal.questionHash&&proposal.sourcesHash===sourcesHash};
    if(isScoped(proposal))scopedStatuses.set(proposal.id,status);
    const current=status.current===true;
    const projected={...copy(proposal),...(decision?{decision:copy(decision)}:{}),...(isScoped(proposal)?{scopeStatus:{current,scopeCurrent:status.scopeCurrent===true,changed:[...(status.changed??[])],reason:status.reason??null,newSourceIds:status.newSourceIds??[],unclassifiedSourceIds:status.unclassifiedSourceIds??[]}}:{})};
    if(!current){staleSourceResolutions.push({...projected,status:'stale'});continue;}
    // Source text is still current. Validate the actual quotes again before
    // treating a persisted claim as a current pending/accepted interpretation.
    if(proposal.sourceEvidence.some(evidence=>{const source=model.sources.find(item=>item.id===evidence.sourceId);return !source||source.text.slice(evidence.start,evidence.end)!==evidence.text;}))fail('LEDGER_INVALID','Current disposition evidence no longer matches the exact source.');
    if(latest.get(proposal.questionId)!==proposal.id){supersededSourceResolutions.push({...projected,status:'superseded'});continue;}
    if(decision?.decision==='accepted')acceptedSourceResolutions.push({...projected,status:'accepted'});
    else if(decision)rejectedSourceResolutions.push({...projected,status:decision.decision});
    else pendingSourceResolutions.push({...projected,status:'pending_review'});
  }
  const proposedIds=new Set(pendingSourceResolutions.map(item=>item.questionId)),acceptedIds=new Set(acceptedSourceResolutions.map(item=>item.questionId));
  const questionOnly=blocker=>blocker&&typeof blocker==='object'&&blocker.code==='UNANSWERED_QUESTION';
  const originalBlockers=compilation?.readiness?.specification?.blockers??[];
  const reviewBlockers=originalBlockers.filter(blocker=>!questionOnly(blocker)||!proposedIds.has(blocker.objectId)&&!acceptedIds.has(blocker.objectId));
  const specificationBlockers=originalBlockers.filter(blocker=>!questionOnly(blocker)||!acceptedIds.has(blocker.objectId)).map(blocker=>questionOnly(blocker)&&proposedIds.has(blocker.objectId)?{...blocker,code:'QUESTION_DISPOSITION_REVIEW_REQUIRED',message:'An interpretation of preserved sources is pending explicit human specification review.'}:copy(blocker));
  for(const proposal of pendingSourceResolutions)if(!specificationBlockers.some(blocker=>blocker?.code==='QUESTION_DISPOSITION_REVIEW_REQUIRED'&&blocker.objectId===proposal.questionId))specificationBlockers.push({code:'QUESTION_DISPOSITION_REVIEW_REQUIRED',objectId:proposal.questionId,severity:'error',path:'',message:'An interpretation of preserved sources is pending explicit human specification review.'});
  const needsInformationQuestionIds=model.questions.filter(question=>question.blocking&&!question.answer&&!proposedIds.has(question.id)&&!acceptedIds.has(question.id)).map(question=>question.id);
  return {schema:'aisep-requirements-question-disposition-evaluation/1',pendingSourceResolutions,acceptedSourceResolutions,staleSourceResolutions,rejectedSourceResolutions,supersededSourceResolutions,needsInformationQuestionIds,
    pendingDispositionSetHash:hash(sorted(pendingSourceResolutions.map(pair))),
    dispositionSetHash:hash({pending:sorted(pendingSourceResolutions.map(pair)),accepted:sorted(acceptedSourceResolutions.map(pair))}),
    reviewBlockers:copy(reviewBlockers),specificationBlockers,readyForReview:compilation?.valid===true&&!reviewBlockers.length&&!needsInformationQuestionIds.length,
    scope:'Exact source provenance and review state only; natural-language entailment is not verified.'};
}

/** No omitted/empty/default-all review is accepted when pending items exist. */
export function assertReviewedDispositions(evaluation,reviewedDispositions) {
  const required=sorted(evaluation.pendingSourceResolutions.map(pair));
  if(reviewedDispositions===undefined&&!required.length)return [];
  if(!Array.isArray(reviewedDispositions)||reviewedDispositions.length!==required.length||reviewedDispositions.some(item=>!exact(item,['id','proposalHash'])||typeof item.id!=='string'||!isHash(item.proposalHash))||new Set(reviewedDispositions.map(item=>item.id)).size!==reviewedDispositions.length||hash(sorted(reviewedDispositions))!==hash(required))fail('REVIEW_REQUIRED','Explicitly review every current pending disposition ID and exact proposal hash.');
  return copy(required);
}
