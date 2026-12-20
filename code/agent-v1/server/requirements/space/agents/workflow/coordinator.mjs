import {deriveClaims,claimBasis} from '../../hci/business-claims.mjs';
import {selectGaps} from '../../hci/question-round.mjs';
import {createHash} from 'node:crypto';
import {canonicalHash} from '../../../identity-core.mjs';
import {compileDraft} from '../../drafting/draft-compiler.mjs';
import {runDrafting} from '../../drafting/draft-runner.mjs';
import {checkCancellation} from './model-policy.mjs';
import {createWorkflowWorkers} from './workers.mjs';
import {createWorkflowStore} from './store.mjs';
import {parseStrictWorkflowJson,workflowError,isWorkflowError} from './contracts.mjs';
import {createKnowledgeRetriever,prepareWorkflowKnowledgeInput} from './knowledge.mjs';
import {validateWorkflowSpecification} from './validation.mjs';
import {createWorkflowPresentation} from './presentation.mjs';
import {prepareWorkflowHandoff} from './handoff.mjs';
import {createInitialModelingTransport, INITIAL_MODELING_PROMPT_VERSION} from './modeling.mjs';
import {trustedSourceMap} from '../../hci/conversation-sources.mjs';
import {isSafeSpaceId} from '../../schema.mjs';
import {buildWorkflowEvidence,buildWorkflowKnowledgeContext,buildWorkflowRolePacket} from './packets.mjs';
import {initialValidationPolicy,legacyValidationPolicy,resolveValidationPolicy} from './validation-policy.mjs';
import {analysisCoverageSignals} from './analysis-audit.mjs';
import {createRequirementsWorkflowV2} from './v2/coordinator-v2.mjs';

export const REQUIREMENTS_WORKFLOW_SCHEMA='aisep-requirements-workflow/1';
const list=value=>Array.isArray(value)?value:[];
const sha=text=>createHash('sha256').update(text,'utf8').digest('hex');
const fail=(code,message,extra={})=>Object.assign(workflowError(code,message,extra.diagnostics),{status:code.includes('STALE')?409:422,...extra});
const clean=value=>value===undefined?null:value;
// Scope objects belong to existing authority services and can contain Maps.
// Serialize their exact data rather than silently losing their entries.
function packetJson(value,active=new Set()) {
  if(value===undefined)return null;
  if(value===null||['string','boolean','number'].includes(typeof value))return value;
  if(typeof value!=='object'||active.has(value))throw fail('WORKFLOW_CONTEXT_INVALID','Workflow context must be acyclic data.');
  active.add(value);
  let result;
  if(value instanceof Map)result=[...value.entries()].map(([key,item])=>[packetJson(key,active),packetJson(item,active)]);
  else if(value instanceof Set)result=[...value].map(item=>packetJson(item,active));
  else if(Array.isArray(value))result=value.map(item=>packetJson(item,active));
  else result=Object.fromEntries(Object.entries(value).map(([key,item])=>[key,packetJson(item,active)]));
  active.delete(value);return result;
}
function evidenceOf({text='',sourceBundle=null,materials=[],space=null,draft=null,scope=null,before=null,id='request'}={}) {
  if(sourceBundle)return buildWorkflowEvidence({sourceBundle,materials});
  if((scope||before)&&text.trim()) {
    const sourceIds=new Set(list(scope?.workset?.sources).map(item=>item.sourceId??item.id));
    const sources=list((before??space)?.sources).filter(item=>['user_stated','user_answer','feedback','imported'].includes(item.kind)
      && (!sourceIds.size||sourceIds.has(item.id)||item.kind==='user_answer'||/^source\.user\.intakeAnswers(?:\.|$)/u.test(item.id)));
    const currentSource={id:'source.feedback.'+sha(id).slice(0,24),kind:'feedback',text};
    return buildWorkflowEvidence({sourceMessages:[...sources,...(sources.some(item=>item.text===text)?[]:[currentSource])],materials});
  }
  return buildWorkflowEvidence({text,space,draft,materials});
}
function scopeView(scope) {
  if(!scope)return null;
  if(!scope.workset)return packetJson(scope);
  return packetJson({target:scope.workset.target,writable:scope.workset.writable,
    working:scope.catalog?.working??null,policies:scope.policies??[],chains:scope.chains??[],
    ...(scope.structuralTargets?{structuralTargets:scope.structuralTargets}:{})});
}
function mergePins(...sets) {
  const result=new Map();
  for(const item of sets.flatMap(list)) {
    const previous=result.get(item.id);
    if(previous&&canonicalHash(previous)!==canonicalHash(item))
      throw fail('WORKFLOW_KNOWLEDGE_PIN_CONFLICT','Two frozen Knowledge entries with the same ID require explicit reconciliation.');
    result.set(item.id,item);
  }
  return [...result.values()];
}
function objectsOf(space) {
  const result=[],seen=new Set();
  function visit(value,key='space') {
    if(!value||typeof value!=='object')return;
    if(isSafeSpaceId(value.id)&&!seen.has(value.id)) {seen.add(value.id);result.push({id:value.id,kind:key,name:value.name??value.title??value.label??value.id});}
    for(const [name,item] of Object.entries(value))if(name!=='sources'&&name!=='events'&&name!=='sourceLedger') {
      if(Array.isArray(item))item.forEach(child=>visit(child,name));
      else if(item&&typeof item==='object')visit(item,name);
    }
  }
  visit(space);return result;
}
function compactValidation(validation) {
  return {schema:validation.schema,ok:validation.ok,identity:validation.identity,
    checks:validation.checks.map(({name,status})=>({name,status})),diagnostics:validation.diagnostics,
    qualityEvidence:validation.qualityEvidence};
}
function blockedDraft(text,code,message,questions=[],extra={}) {
  const receipt={schema:REQUIREMENTS_WORKFLOW_SCHEMA,stage:'clarification',sourceHash:sha(text),approvalGranted:false,...extra};
  return {schema:'aisep-rdl-space-draft-run/1',ok:false,textHash:sha(text),draft:null,
    attempts:[],meta:{calls:0},validation:{ok:false,diagnostics:[{code,message,path:''}]},
    blockers:[{code,message}],workflow:{schema:REQUIREMENTS_WORKFLOW_SCHEMA,questions,receipt,approvalGranted:false,...extra}};
}

/** One request-owned commander. Specialists propose; native owners retain authority. */
export function createRequirementsWorkflow({mode='classic',...options}={}) {
  if(mode==='coordinator-v2'||mode==='workflow-v3')return createRequirementsWorkflowV2({...options,orchestration:mode==='workflow-v3'});
  if(mode!=='classic')throw fail('WORKFLOW_MODE_INVALID','Use the classic, coordinator-v2 or workflow-v3 requirements workflow mode.');
  return createClassicRequirementsWorkflow(options);
}

function createClassicRequirementsWorkflow({projectDir,projectId=null,requestId='request',modelClient,selection={},dataRoot,
  limits={},knowledgeEntries=[],pinnedKnowledgeEntries=[],projectKnowledgeIds=[],knowledgeRetriever=null,onCall=null}={}) {
  const store=createWorkflowStore(projectDir);
  const workers=createWorkflowWorkers({modelClient,selection,limits,
    initialCalls:store.readCalls().filter(record=>record.requestId===requestId),onCall:async record=>{
    await store.appendCall({...record,requestId,projectId});if(onCall)await onCall(record);
  }});
  const retriever=knowledgeRetriever??createKnowledgeRetriever({...(dataRoot?{dataRoot}: {})});
  const reviewedDrafts=new Map(),preparedContexts=new Map(),artifactPolicies=new Map(),retainedReviewContexts=new Map(),retainedDraftSpaces=new Map();
  const preparationKey=({id,evidence,before,scope})=>canonicalHash({requestId:id,evidence,
    beforeHash:before?canonicalHash(before):null,scope});
  const policyReference=policy=>({hash:store.putContent(policy),schema:'aisep-requirements-validation-policy/1'});
  const reviewContextKey=({spaceHash,evidence,scope,beforeHash,sourceBundleHash})=>canonicalHash({spaceHash,evidence,scope,beforeHash,sourceBundleHash});
  function rememberPolicy(spaceHash,ref) {
    if(!ref||Object.keys(ref).sort().join(',')!=='hash,schema'||!/^[a-f0-9]{64}$/.test(ref.hash)
      ||ref.schema!=='aisep-requirements-validation-policy/1')
      throw fail('WORKFLOW_VALIDATION_POLICY_INVALID','The retained policy reference must have the exact expected schema and content hash.');
    const previous=artifactPolicies.get(spaceHash);
    if(artifactPolicies.has(spaceHash)&&canonicalHash(previous)!==canonicalHash(ref))
      throw fail('WORKFLOW_VALIDATION_POLICY_INVALID','The same artifact has conflicting retained validation policies.');
    artifactPolicies.set(spaceHash,ref);
  }
  function recoverBindings() {for(const record of store.readCompletedOperations()) {
    const policyRecord=record.stage==='validation-policy';
    const draftRecord=record.stage.startsWith('draft.')&&record.output.ok===true&&record.output.space;
    const reviewRecord=record.stage.startsWith('review.')&&record.output.ok===true&&record.output.spaceHash;
    if(!policyRecord&&!draftRecord&&!reviewRecord)continue;
    if(policyRecord&&(Object.keys(record.input).sort().join(',')!=='spaceHash,validationPolicyRef'
      ||Object.keys(record.output).sort().join(',')!=='spaceHash,validationPolicyRef'
      ||!/^[a-f0-9]{64}$/.test(record.output.spaceHash)||record.input.spaceHash!==record.output.spaceHash
      ||record.requestId!=='artifact.'+record.output.spaceHash))
      throw fail('WORKFLOW_VALIDATION_POLICY_INVALID','The immutable artifact policy claim is malformed.');
    const ref=record.input.validationPolicyRef,receiptRef=draftRecord?record.output.workflow?.review?.validationPolicyRef:record.output.validationPolicyRef;
    // Historical /1 records predate policy-bearing task inputs and retain legacy compatibility.
    if(!Object.hasOwn(record.input,'validationPolicyRef'))continue;
    if(!ref||canonicalHash(ref)!==canonicalHash(receiptRef??null))
      throw fail('WORKFLOW_VALIDATION_POLICY_REQUIRED','The workflow artifact is missing its original task policy binding.');
    resolveValidationPolicy(store.readContent(ref.hash));
    rememberPolicy(draftRecord?canonicalHash(record.output.space):record.output.spaceHash,ref);
    if(draftRecord&&record.output.draft) {
      const draftHash=canonicalHash(record.output.draft),spaceHash=canonicalHash(record.output.space);
      if(!retainedDraftSpaces.has(draftHash))retainedDraftSpaces.set(draftHash,new Map());
      retainedDraftSpaces.get(draftHash).set(spaceHash,record.output.space);
    }
    if(reviewRecord) {
      const packet=record.input.packet;
      const key=reviewContextKey({spaceHash:record.output.spaceHash,evidence:packet.evidence,scope:packet.scope,
        beforeHash:packet.beforeHash,sourceBundleHash:packet.sourceBundleHash});
      const retained={knowledge:buildWorkflowKnowledgeContext(packet.knowledge),decisionProposals:packet.decisionProposals};
      if(!retainedReviewContexts.has(key))retainedReviewContexts.set(key,new Map());
      retainedReviewContexts.get(key).set(canonicalHash(retained),retained);
    }
  }}
  recoverBindings();
  function policyFor(space,requested) {
    // A different request-owned Coordinator may have accepted this artifact
    // since this instance was constructed.
    recoverBindings();
    const identity=canonicalHash(space);
    if(artifactPolicies.has(identity)) {
      const ref=artifactPolicies.get(identity);
      if(!ref||ref.schema!=='aisep-requirements-validation-policy/1')
        throw fail('WORKFLOW_VALIDATION_POLICY_REQUIRED','The known workflow artifact has no retained original validation policy.');
      const original=resolveValidationPolicy(store.readContent(ref.hash));
      if(requested!==undefined&&canonicalHash(resolveValidationPolicy(requested))!==canonicalHash(original))
        throw fail('WORKFLOW_VALIDATION_POLICY_INVALID','A recheck must retain the original server-owned validation policy.');
      return original;
    }
    return requested===undefined?legacyValidationPolicy():resolveValidationPolicy(requested);
  }
  const current=assertCurrent=>{if(assertCurrent)assertCurrent();};
  async function operation(id,stage,input,assertCurrent,execute) {
    current(assertCurrent);
    const result=await store.run(id??requestId,stage,packetJson(input),async()=>{
      const value=await execute();current(assertCurrent);return value;
    });
    current(assertCurrent);return result;
  }
  async function claimPolicy(space,policy,assertCurrent) {
    const spaceHash=canonicalHash(space),validationPolicyRef=policyReference(policy);
    try {
      const claim=await operation('artifact.'+spaceHash,'validation-policy',{spaceHash,validationPolicyRef},assertCurrent,
        ()=>({spaceHash,validationPolicyRef}));
      rememberPolicy(spaceHash,claim.validationPolicyRef);
    } catch(error) {
      if(error.code==='WORKFLOW_REQUEST_CONFLICT')
        throw fail('WORKFLOW_VALIDATION_POLICY_INVALID','Another originating policy already owns this artifact.');
      throw error;
    }
  }
  const call=async(role,packet,assertCurrent,control={})=>{
    current(assertCurrent);const result=await workers.call(role,buildWorkflowRolePacket(role,packetJson(packet)),{...control,assertCurrent});current(assertCurrent);return result;
  };
  async function auditAnalysis(base,analysis,assertCurrent,signal) {
    const signals=analysisCoverageSignals(base.evidence,analysis);
    if(!signals.gapIds.length&&!signals.unaccountedClauses.length)return {analysis,analysisAudit:null};
    const {previousAnalysis,...context}=base;
    const analysisAudit=await call('analysis.audit',{...context,inputAnalysis:analysis,
      evidenceHash:canonicalHash(base.evidence),analysisHash:canonicalHash(analysis),signals},assertCurrent,{signal,reserveCalls:1});
    // The artifact accounts for every source fragment. Do not recursively audit
    // context/unknown dispositions or silently discard unresolved source gaps.
    return {analysis:analysisAudit.correctedAnalysis,analysisAudit};
  }
  async function analyze(packet,assertCurrent,signal) {
    const base={evidence:packet.evidence,currentObjects:packet.currentObjects,currentWorkset:packet.currentWorkset,
      scope:packet.scope,knowledge:{records:[],provenance:[]},previousAnalysis:null,findings:(packet.deferredQuestions??[]).map(question=>({code:'RECHECK_UNANSWERED_QUESTION',question}))};
    let analysis=await call('analysis',base,assertCurrent,{signal});
    const questions=list(analysis.knowledgeQuestions);
    let knowledge={records:[],provenance:[],queries:questions,omitted:[],conflicts:[]};
    const knowledgeInput=prepareWorkflowKnowledgeInput({pinnedEntries:packet.pinnedKnowledgeEntries??[],
      suppliedEntries:packet.knowledgeEntries??[]});
    if(questions.length||knowledgeInput.suppliedRecords.length||knowledgeInput.pinnedRecords.length||list(packet.projectKnowledgeIds).length) {
      knowledge=await retriever.retrieve({questions,...knowledgeInput,projectKnowledgeIds:packet.projectKnowledgeIds??[],
        limits:{maxRecords:8,maxChars:20000}});
      current(assertCurrent);
      if(knowledge.records.length) {
        const advice=await call('knowledge',{evidence:packet.evidence,requirements:analysis.requirements,records:knowledge.records,questions},assertCurrent,{signal});
        const ids=new Set(advice.selections.map(item=>item.id));
        knowledge={...knowledge,records:knowledge.records.filter(item=>ids.has(item.id)),
          provenance:knowledge.provenance.map(item=>({...item,selected:ids.has(item.recordId),
            rationale:advice.selections.find(selection=>selection.id===item.recordId)?.rationale??null}))};
        analysis=await call('analysis',{...base,knowledge:buildWorkflowKnowledgeContext(knowledge),previousAnalysis:analysis},assertCurrent,{signal});
      }
    }
    const checked=await auditAnalysis({...base,knowledge:buildWorkflowKnowledgeContext(knowledge)},analysis,assertCurrent,signal);
    return {...checked,knowledge};
  }
  async function questionsFor(packet,analysis,assertCurrent,signal) {
    if(!analysis.gaps.length)return {questions:[]};
    const response=await call('clarification',{evidence:packet.evidence,gaps:selectGaps(analysis.gaps),decisions:analysis.decisions},assertCurrent,{signal});
    if(!response.questions.length)throw fail('WORKFLOW_CLARIFICATION_EMPTY','Unresolved consequential gaps require question cards.');
    return response;
  }
  async function prepare(kind,{text,space=null,scope=null,materials=[],deferredQuestions,knowledgeEntries:entries=knowledgeEntries,
    pinnedKnowledgeEntries:pins=pinnedKnowledgeEntries,projectKnowledgeIds:projects=projectKnowledgeIds,requestId:id=requestId,assertCurrent,signal}={}) {
    checkCancellation(signal);
    const evidence=evidenceOf({text,space,materials,scope,id});
    const packet={evidence,currentObjects:objectsOf(space),currentWorkset:packetJson(scope?.workset??null),scope:scopeView(scope),
      knowledgeEntries:entries,pinnedKnowledgeEntries:pins,projectKnowledgeIds:projects,...(deferredQuestions?{deferredQuestions}:{})};
    const prepared=await operation(id,'prepare.'+kind,packet,assertCurrent,async()=>{
      const basis=claimBasis(deriveClaims({messages:evidence.sources}));
      const {analysis,knowledge,analysisAudit}=await analyze(packet,assertCurrent,signal);
      const card=await questionsFor(packet,analysis,assertCurrent,signal);
      return {...card,receipt:{schema:REQUIREMENTS_WORKFLOW_SCHEMA,stage:kind,sourceHash:canonicalHash(packet),
        workingHash:space?canonicalHash(space):null,analysis,knowledge,analysisAudit,...(basis.length?{businessBasis:basis}:{}),approvalGranted:false}};
    });
    preparedContexts.set(preparationKey({id,evidence,before:space,scope:packet.scope}),
      {decisions:packetJson(prepared.receipt.analysis.decisions),knowledge:buildWorkflowKnowledgeContext(prepared.receipt.knowledge)});
    return prepared;
  }
  async function reviewInternal({before=null,space,draft=null,text,scope=null,sourceBundle=null,materials=[],assertCurrent,signal,
    requestId:id=requestId,specification=null,decisionProposals=null,knowledge=null,validationPolicy}) {
    const evidence=evidenceOf({text,sourceBundle,materials,space,draft,scope,before,id}),readOnlyScope=scopeView(scope);
    const policy=policyFor(space,validationPolicy),validationPolicyRef=policyReference(policy);
    const validation=validateWorkflowSpecification({space,specification,...policy});
    if(!validation.ok)throw fail('WORKFLOW_VALIDATION_REJECTED','The candidate failed native specification checks.',{diagnostics:validation.diagnostics});
    // Existing immutable operation ownership provides the atomic claim across
    // Coordinator instances and processes. This records provenance, never approval.
    await claimPolicy(space,policy,assertCurrent);
    const preparation=preparedContexts.get(preparationKey({id,evidence,before,scope:readOnlyScope}));
    const sourceBundleHash=sourceBundle?.hash??canonicalHash(evidence),beforeHash=before?canonicalHash(before):null;
    const contexts=retainedReviewContexts.get(reviewContextKey({spaceHash:validation.identity.spaceHash,evidence,
      scope:readOnlyScope,beforeHash,sourceBundleHash}));
    if(contexts?.size>1&&(!knowledge||!decisionProposals))
      throw fail('WORKFLOW_REVIEW_CONTEXT_REQUIRED','Several exact review contexts exist; supply the original selected Knowledge and decisions explicitly.');
    const retained=contexts?.size===1?[...contexts.values()][0]:null;
    const packet={evidence,currentObjects:objectsOf(space),candidateSpecification:validation.specification,
      candidateDraft:draft,validation:compactValidation(validation),scope:readOnlyScope,
      beforeHash,sourceBundleHash,
      knowledge:knowledge??preparation?.knowledge??retained?.knowledge??{records:[],provenance:[]},
      decisionProposals:packetJson(decisionProposals??preparation?.decisions??retained?.decisionProposals??[])};
    const key='review.'+canonicalHash({space:validation.identity.spaceHash,specification:validation.identity.specificationHash,
      candidateDraftHash:draft?canonicalHash(draft):null,evidence,scope:packet.scope,beforeHash:packet.beforeHash,sourceBundleHash:packet.sourceBundleHash,
      decisionProposals:packet.decisionProposals,knowledge:packet.knowledge,validationPolicyRef,validationHash:canonicalHash(validation)});
    const result=await operation(id,key,{packet,validationPolicyRef,validationHash:canonicalHash(validation)},assertCurrent,async()=>{
      const reviewed=await call('review',packet,assertCurrent,{signal});
      const review={...reviewed,...validation.identity};
      if(!review.ok)throw fail('WORKFLOW_REVIEW_REJECTED','Independent review found source-grounded mismatches.',{diagnostics:review.findings});
      const presentation=createWorkflowPresentation({space,specification:validation.specification,validation,review,projectId,validationPolicy:policy});
      // Reconcile policy bindings after the asynchronous specialist call and
      // before publishing this successful immutable operation.
      policyFor(space,policy);
      return {schema:REQUIREMENTS_WORKFLOW_SCHEMA,ok:true,...review,validation:compactValidation(validation),
        validationPolicy:policy,validationPolicyRef,presentationHash:presentation.presentationHash,approvalGranted:false,presentation};
    });
    rememberPolicy(validation.identity.spaceHash,result.validationPolicyRef);
    return result;
  }
  async function reviewCandidate(input={}) {
    checkCancellation(input.signal);
    const {draft,text='',sourceBundle=null,assertCurrent}=input;
    const draftKey=draft?canonicalHash({draft,text,sourceBundle:clean(sourceBundle)}):null;
    current(assertCurrent);
    recoverBindings();
    const cached=draftKey?reviewedDrafts.get(draftKey):null;
    const originalContext=!input.before&&!input.scope&&!list(input.materials).length&&!input.specification&&!input.decisionProposals
      && !input.knowledge && input.validationPolicy===undefined
      && (input.requestId===undefined||input.requestId===requestId);
    const original=cached&&originalContext&&(!input.space||canonicalHash(input.space)===cached.review.spaceHash)?cached:null;
    const retained=draft?retainedDraftSpaces.get(canonicalHash(draft)):null;
    if(!input.space&&!original&&retained?.size>1)
      throw fail('WORKFLOW_CANDIDATE_REQUIRED','This exact draft has several retained native versions; supply the actual originating Space.');
    const space=input.space??original?.space??(retained?.size===1?[...retained.values()][0]:draft?compileDraft(draft).space:null);
    if(!space)throw fail('WORKFLOW_CANDIDATE_REQUIRED','An actual native Space or draft is required for review.');
    // Replay native checks even for an exact in-process candidate. The durable
    // operation key also binds complete validation evidence and implementation identity.
    const reviewed=await reviewInternal({...input,space,...(original?{
      decisionProposals:original.decisionProposals,knowledge:original.knowledge}: {})});
    current(assertCurrent);
    // Conversation stores a bounded receipt; complete projections remain in the operation store.
    const {presentation,...receipt}=reviewed;return receipt;
  }
  async function draft(options={}) {
    const {text,sourceBundle=null,assertCurrent,signal,requestId:id=requestId}=options;
    checkCancellation(signal);
    const workflowAttempt=options.workflowAttempt??0;
    if(!Number.isSafeInteger(workflowAttempt)||workflowAttempt<0||workflowAttempt>2)
      throw fail('WORKFLOW_ATTEMPT_INVALID','Only the server-owned initial attempt and two explicit retries are allowed.');
    const evidence=evidenceOf({text,sourceBundle});
    const packet={evidence,currentObjects:[],currentWorkset:null,scope:null,
      knowledgeEntries,pinnedKnowledgeEntries:mergePins(pinnedKnowledgeEntries,sourceBundle?.knowledge),projectKnowledgeIds,...(options.deferredQuestions?{deferredQuestions:options.deferredQuestions}:{})};
    const validationPolicy=initialValidationPolicy(),validationPolicyRef=policyReference(validationPolicy);
    const input={...packet,validationPolicyRef,profileId:options.profileId??null,canonicalNarrative:options.canonicalNarrative===true,
      maxAttempts:options.maxAttempts??2,requireProposedAssignment:options.requireProposedAssignment===true,
      sourceBundleHash:sourceBundle?.hash??null,draftRecovery:options.draftRecovery??null,workflowAttempt};
    const report=await operation(id,'draft.'+workflowAttempt,input,assertCurrent,async()=>{
      let {analysis,knowledge,analysisAudit}=await analyze(packet,assertCurrent,signal);
      const analysisAudits=analysisAudit?[analysisAudit]:[];
      const {questions,questionTranslations}=await questionsFor(packet,analysis,assertCurrent,signal);
      if(questions.length)return blockedDraft(text,'WORKFLOW_CLARIFICATION_REQUIRED','Answer the remaining business questions before modeling.',questions,{analysis,knowledge,analysisAudits,...(questionTranslations?{questionTranslations}:{})});
      let recovery=options.draftRecovery??null,diagnostics=[];
      for(let repair=0;repair<=1;repair++) {
        const modeling=createInitialModelingTransport({workers,assertCurrent,modelingRound:repair,
          nativeOptions:{inputText:text,sourceBundle,profileId:options.profileId??null,requireProposedAssignment:options.requireProposedAssignment===true,
            canonicalNarrative:options.canonicalNarrative===true},
          ...(sourceBundle?{sourceIds:[...trustedSourceMap(sourceBundle).keys()]}:{}),
          context:{evidence,analysis,knowledge:buildWorkflowKnowledgeContext(knowledge),sourceBundleHash:sourceBundle?.hash??canonicalHash(evidence),repairFindings:diagnostics}});
        const adapter={promptVersion:INITIAL_MODELING_PROMPT_VERSION,buildMessages:({repair:nativeRepair})=>{
          // The adapter carries native diagnostics to the server transport only.
          // The transport builds a separate single-contract specialist prompt.
          // The runner's repair carries previousRaw, not a draft; bind only this native recovery.
          const recoveredDraft=nativeRepair && options.requireProposedAssignment===true && recovery?.draft?.inputText===text
            ?recovery.draft:null;
          return [{role:'system',content:JSON.stringify({nativeDiagnostics:nativeRepair?.diagnostics??[],nativeRecovery:recoveredDraft})}];
        },decode(content){const diagnostics=modeling.failureDiagnostics(content);if(diagnostics)return {ok:false,diagnostics};
          try{return {ok:true,value:parseStrictWorkflowJson(content)};}
          catch(error){return {ok:false,diagnostics:isWorkflowError(error)?error.diagnostics:[{code:'WORKFLOW_JSON_INVALID',message:'The complete model response could not be decoded as strict workflow JSON.',path:''}]};}}};
        const generated=await runDrafting({...options,modelClient:modeling,selection,
          maxAttempts:repair?1:Math.min(2,Math.max(1,options.maxAttempts??2)),draftRecovery:recovery,draftResponseAdapter:adapter,
          timeoutMs:Math.max(1,Date.parse(workers.snapshot().deadlineAt)-Date.now()),maxResponseChars:Math.min(limits.maxResponseChars??160000,160000)});
        current(assertCurrent);
        if(!generated.ok)return {...generated,workflow:{schema:REQUIREMENTS_WORKFLOW_SCHEMA,analysis,knowledge,analysisAudits,approvalGranted:false}};
        try {
          const reviewed=await reviewInternal({space:generated.space,draft:generated.draft,text,sourceBundle,requestId:id,assertCurrent,signal,
            decisionProposals:analysis.decisions,knowledge:buildWorkflowKnowledgeContext(knowledge),validationPolicy});
          return {...generated,workflow:{schema:REQUIREMENTS_WORKFLOW_SCHEMA,analysis,knowledge,analysisAudits,review:reviewed,
            presentation:reviewed.presentation,repairs:repair,approvalGranted:false}};
        } catch(error) {
          if(!['WORKFLOW_REVIEW_REJECTED','WORKFLOW_VALIDATION_REJECTED'].includes(error.code)||repair===1)throw error;
          diagnostics=error.diagnostics??[];
          const repairBase={evidence,currentObjects:[],currentWorkset:null,scope:null,
            knowledge:buildWorkflowKnowledgeContext(knowledge),previousAnalysis:analysis,findings:diagnostics};
          analysis=await call('analysis',repairBase,assertCurrent,{signal});
          ({analysis,analysisAudit}=await auditAnalysis(repairBase,analysis,assertCurrent,signal));
          if(analysisAudit)analysisAudits.push(analysisAudit);
          const repairQuestions=await questionsFor(packet,analysis,assertCurrent,signal);
          if(repairQuestions.length)return blockedDraft(text,'WORKFLOW_CLARIFICATION_REQUIRED','Clarify the remaining source issue before repair.',repairQuestions,{analysis,knowledge,analysisAudits});
          recovery={draft:generated.draft,diagnostics};
        }
      }
      throw fail('WORKFLOW_REPAIR_EXHAUSTED','The bounded repair allowance has been exhausted.');
    });
    if(report.ok) {
      reviewedDrafts.set(canonicalHash({draft:report.draft,text,sourceBundle:clean(sourceBundle)}),structuredClone({
        review:report.workflow.review,space:report.space,decisionProposals:report.workflow.analysis.decisions,
        knowledge:buildWorkflowKnowledgeContext(report.workflow.knowledge)}));
      rememberPolicy(canonicalHash(report.space),report.workflow.review.validationPolicyRef);
    }
    return report;
  }
  return {prepareIntake:input=>prepare('intake',input),prepareFeedback:input=>prepare('feedback',input),draft,reviewCandidate,
    modelClient:workers.transport('modeling',{reserveCalls:1}),snapshot:()=>workers.snapshot(),
    calls:()=>store.readCalls(),handoff:input=>prepareWorkflowHandoff({projectDir,...input})};
}
