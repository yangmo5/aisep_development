import {createHash} from 'node:crypto';
import {createParallelSlots} from './parallel-slots.mjs';
import {createTransportBudget, ModelRequestError} from '../../../../../model.mjs';
import {canonicalHash} from '../../../../identity-core.mjs';
import {callUsage, checkCancellation, createUsageMeter, numericUsage, outputOptions, requestTimeout,
  retainedCalls, workflowLimits, WORKFLOW_TRANSPORT_DEFAULTS} from '../model-policy.mjs';
import {workflowError, jsonClone, parseStrictWorkflowJson, workflowRoleQuoteMatches, isWorkflowError} from '../contracts.mjs';
import {MODELING_DECLARATION_MAXIMUMS, MODELING_FLAT_LIMITS} from '../../modeling-flat-draft.mjs';
import {FLAT_EXPRESSION_SYNTAX} from '../../staged-repair-flat-patch.mjs';
import {EXTERNAL_INGRESS_GUIDANCE} from '../external-ingress-guidance.mjs';
import {buildWorkflowModelingSemantics, modelingPromptExamples,
  WORKFLOW_DOMAIN_UNIT_CONTRACT, WORKFLOW_PROPERTY_UNIT_CONTRACT} from '../modeling-prompts.mjs';
import {buildDraftDeclarationMetadataGuidance,DRAFT_EXPRESSION_SYNTAX} from '../../../drafting/draft-prompt.mjs';
import {DRAFT_P0_FEATURES} from '../../../drafting/draft-schema.mjs';
import {CANONICAL_ENGLISH_DSL_GUIDANCE,CLAUSE_OBJECT_REFERENCE_GUIDANCE} from '../../../drafting/draft-language.mjs';
import {PINNED_ODOO_MANIFEST} from '../../../drafting/odoo-binding-manifest.mjs';
import {buildVersionHardGateSection} from '../../../templates/odoo-profiles.mjs';
import {MAX_PROPERTY_RECORD_COLUMNS, validateV2SpecialistPacket, validateV2SpecialistResult} from './contracts-v2.mjs';
import {buildClauseDirectory} from './context-slices.mjs';

const check=(condition,code,message)=>{if(!condition)throw workflowError(code,message);};
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value);
const clone=value=>jsonClone(value,'WORKFLOW_PACKET_INVALID',10_000_000);
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>value?.[k]!==undefined).map(k=>[k,value[k]]));
const UNIT_ROLES=new Set(['domain.unit','property.unit']);
const projectKnowledgeRecords=records=>records.map((record,index)=>({...record,id:`record.${index+1}`}));
const V2_DOMAIN_SEMANTICS=buildWorkflowModelingSemantics({splitProperties:true,unitOwner:'domain'});
const V2_PROPERTY_SEMANTICS=buildWorkflowModelingSemantics({splitProperties:true,unitOwner:'property'});
const V2_NONBLANK_SYNTAX='Use {"id":"n0","op":"nonBlank","arg":"n1"} with n1 referencing a text expression node. It returns false for empty or whitespace-only text. Store accepted values without trimming or other normalization.';
const V2_UNIT_LITERALS='Preserve source-backed domain literals verbatim, including exact singular/plural form and case. Use the same business literals in action inputs, guards, independent properties and authored scenarios whenever they refer to the same value. A category name in prose may leave its stored spelling open. In that case use one encoding consistent with declarations and protected scenarios.';
// Completion tokens cover both reasoning and final JSON. Keep the separate hard character checks.
const SPECIALIST_OUTPUT_POLICIES={
  'domain.schema':{cacheKey:'schemaOutput',maxTokens:32_000},
  'domain.unit':{cacheKey:'domainOutput',maxTokens:32_000},
  'property.unit':{cacheKey:'propertyOutput'},
  'semantic.auditor':{cacheKey:'auditOutput',maxTokens:25_000,truncatedRetryMaxTokens:32_000},
};
const freshOutputBudgetFailures=new WeakSet();
const freshTransientProviderFailures=new WeakSet();

function isTransientProviderError(error,transportBudget,allowBadResponse) {
  if(!(error instanceof ModelRequestError))return false;
  const isTransient=(code,status)=>code==='network'||code==='timeout'
    ||(allowBadResponse&&code==='bad-response'&&status===200)
    ||(code==='http-error'&&Number.isInteger(status)&&(status===429||status>=500&&status<=599));
  if(error.retryable===true)return isTransient(error.code,error.status);
  // The adapter can replace the settled provider failure with its next reservation denial.
  if(error.code!=='attempt_budget_exhausted'||transportBudget.attemptsUsed!==1)return false;
  const [attempt]=transportBudget.attempts;
  return attempt.settled&&attempt.outcome==='failure'&&!attempt.late&&isTransient(attempt.errorCode,attempt.status);
}

function configuredModelEfforts(selection,registry) {
  const provider=Array.isArray(registry?.providers)?registry.providers.find(item=>item?.id===selection.provider):null;
  const model=Array.isArray(provider?.models)?provider.models.find(item=>item?.id===selection.model):null;
  const efforts=model?.reasoning?.efforts;
  check(provider&&provider.configured!==false&&Array.isArray(efforts),
    'WORKFLOW_SELECTION_INVALID','The requested provider, model and reasoning effort must be available without fallback.');
  return efforts.length?efforts.map(item=>typeof item==='string'?item:item?.id):[''];
}

// Flash uses the project selection for every new assignment. An individual
// truncated output may still retry at a lower tier without changing later work.
const followsProjectEffort=selection=>selection.provider==='deepseek-official'&&selection.model==='deepseek-flash';

export function roleEffort(role,selection,registry,clauseCount,repairContext=false) {
  const {reasoningEffort}=selection;
  if(registry===undefined)return reasoningEffort;
  const efforts=configuredModelEfforts(selection,registry);
  check(efforts.includes(reasoningEffort),'WORKFLOW_SELECTION_INVALID',
    'The requested provider, model and reasoning effort must be available without fallback.');
  if(followsProjectEffort(selection))return reasoningEffort;
  const schemaRepair=repairContext===true||repairContext?.schemaRepair===true;
  const isRepair=repairContext?.isRepair===true;
  const unitRole=UNIT_ROLES.has(role);
  const highTier=['high','max'].includes(reasoningEffort);
  const hasMedium=efforts.includes('medium');
  if(efforts.includes('low')) {
    if(role==='coordinator'||role==='knowledge')return 'low';
    if(reasoningEffort==='off')return 'off';
    if(role==='domain.schema'&&schemaRepair&&highTier)return 'low';
    if(highTier&&!hasMedium&&(unitRole||['domain.schema','semantic.auditor','extractor'].includes(role))) {
      return isRepair&&unitRole?reasoningEffort:'low';
    }
    if(role==='extractor'&&Number.isInteger(clauseCount)&&clauseCount>=0&&clauseCount<=4)return 'low';
  }
  if(reasoningEffort==='high'&&hasMedium&&(role==='domain.schema'||unitRole))return 'medium';
  return reasoningEffort;
}

/** One atomic budget and deadline for the Coordinator and every specialist. */
export function createV2Transport({modelClient,selection=modelClient?.defaultSelection,limits={},onCall,initialCalls=[],maxParallel}={}) {
  check(typeof modelClient?.chat==='function','WORKFLOW_MODEL_NOT_CONFIGURED','A configured model transport is required.');
  const config=workflowLimits(limits);
  check(plain(selection)&&typeof selection.provider==='string'&&selection.provider.length>0
    &&typeof selection.model==='string'&&selection.model.length>0&&typeof selection.reasoningEffort==='string',
  'WORKFLOW_SELECTION_INVALID','An exact configured model selection is required.');
  const selected=Object.freeze(pick(selection,['provider','model','reasoningEffort']));
  const prior=retainedCalls(initialCalls);
  check(prior.every(r=>Number.isSafeInteger(r.id)&&r.id>0&&Number.isFinite(Date.parse(r.startedAt))),
    'WORKFLOW_EVIDENCE_INVALID','Retained model calls require exact IDs and timestamps.');
  const meter=createUsageMeter(config.maxTotalTokens,prior);
  const configuredMaxTokens=limits.maxTokens;
  const completionOptions=(role,effort,requested,fallback)=>outputOptions(role,{...selected,reasoningEffort:effort},
    configuredMaxTokens,requested,fallback);
  let started=prior.reduce((at,r)=>Math.min(at,Date.parse(r.startedAt)),Date.now());
  let deadline=started+config.timeoutMs;
  check(maxParallel===undefined||Number.isSafeInteger(maxParallel)&&maxParallel>0,
    'WORKFLOW_LIMITS_INVALID','The model request concurrency limit must be a positive integer.');
  // Native tool batches and delegated coordinators share this request allowance.
  const modelSlots=maxParallel===undefined?null:createParallelSlots(maxParallel);
  let calls=prior.filter(call=>call.modelStarted!==false).length,maxCalls=config.maxCalls;
  let sequence=prior.reduce((id,r)=>Math.max(id,r.id),0);
  function exactSelection(effort=selected.reasoningEffort) {
    if(modelClient.registry!==undefined) {
      check(configuredModelEfforts(selected,modelClient.registry).includes(effort),
        'WORKFLOW_SELECTION_INVALID','The requested provider, model and reasoning effort must be available without fallback.');
    } else check(effort===selected.reasoningEffort,'WORKFLOW_SELECTION_INVALID','Reasoning overrides require an explicit configured registry.');
    return {...selected,reasoningEffort:effort};
  }
  exactSelection();
  function assertBudget(count=1,reserveCalls=0) {
    check(Number.isSafeInteger(count)&&count>=0&&Number.isSafeInteger(reserveCalls)&&reserveCalls>=0,
      'WORKFLOW_CONTROL_INVALID','Call reservations must be nonnegative integers.');
    check(Date.now()<deadline,'WORKFLOW_DEADLINE_EXCEEDED','The shared workflow deadline has elapsed.');
    check(calls+count+reserveCalls<=maxCalls,'WORKFLOW_CALL_BUDGET_EXCEEDED','The shared call allowance or its reserved calls are exhausted.');
  }
  function assertCurrentRequest(control={},effort=selected.reasoningEffort) {
    const {assertCurrent,signal}=control;
    check(assertCurrent===undefined||typeof assertCurrent==='function','WORKFLOW_CONTROL_INVALID','The working fence must be a synchronous function.');
    assertCurrent?.();
    checkCancellation(signal);
    assertBudget(0);
    return exactSelection(effort);
  }
  function prepareRequest(role,rawMessages,rawTools=[],rawOptions={},control={}) {
    const chosen=assertCurrentRequest(control,rawOptions.reasoningEffort);
    const messages=clone(rawMessages),tools=clone(rawTools);
    check(Array.isArray(messages)&&messages.length>0&&Array.isArray(tools),'WORKFLOW_PACKET_INVALID','Model requests require messages and an explicit tools array.');
    check(role==='coordinator'||tools.length===0,'WORKFLOW_UNEXPECTED_TOOL_CALL','Specialists must remain tool-free.');
    check(messages.every(message=>!Object.hasOwn(message,'reasoning_content')
      ||role==='coordinator'&&message.role==='assistant'&&typeof message.reasoning_content==='string'
        &&message.reasoning_content.length<=config.maxReasoningChars),
      'WORKFLOW_PACKET_INVALID','Only bounded ephemeral Coordinator reasoning continuation may be replayed.');
    const options={...pick(rawOptions,['temperature','responseFormat']),...chosen,
      ...completionOptions(role,chosen.reasoningEffort,rawOptions.maxTokens),
      requestTimeoutMs:requestTimeout(rawOptions.requestTimeoutMs,deadline)};
    const request={messages,tools,options},requestChars=JSON.stringify(request).length;
    check(requestChars<=config.maxRequestChars,'WORKFLOW_REQUEST_BUDGET_EXCEEDED','The full request exceeds its exact character allowance.');
    return {request,requestChars,chosen};
  }
  async function chat(role,rawMessages,rawTools=[],rawOptions={},control={},decode=null) {
    const {signal:outerSignal,reserveCalls=0,onModelEvent}=control;
    const signal=outerSignal&&rawOptions.signal&&outerSignal!==rawOptions.signal
      ?AbortSignal.any([outerSignal,rawOptions.signal]):outerSignal??rawOptions.signal;
    control={...control,signal,assertCurrent:control.assertCurrent??rawOptions.assertCurrent};
    const current=()=>assertCurrentRequest(control,rawOptions.reasoningEffort);
    const {request,requestChars,chosen}=prepareRequest(role,rawMessages,rawTools,rawOptions,control);
    const {messages,tools,options}=request;
    current();assertBudget(1,reserveCalls);
    const reservation=meter.reserve(request);
    calls++;
    const id=++sequence,callStarted=Date.now(),controller=new AbortController();
    // The shared deadline is absolute. A single HTTP timeout measures elapsed time, including queueing.
    const requestEnd = performance.now() + options.requestTimeoutMs;
    const requestDeadline=Math.min(deadline,callStarted+options.requestTimeoutMs);
    const transportBudget=createTransportBudget({maxAttempts:1,deadlineAt:requestDeadline,minRemainingMs:1});
    const reasoningContinuations=[];
    const retainedMessages=messages.map((message,messageIndex)=>{
      if(!Object.hasOwn(message,'reasoning_content'))return message;
      const {reasoning_content:reasoning,...retained}=message;
      reasoningContinuations.push({messageIndex,chars:reasoning.length,sha256:createHash('sha256').update(reasoning,'utf8').digest('hex')});
      return retained;
    });
    const retainedRequest=reasoningContinuations.length?{...request,messages:retainedMessages,reasoningContinuations}:request;
    const record={schema:'aisep-requirements-workflow-call/1',id,role,selection:chosen,requestId:control.requestId??null,
      startedAt:new Date(callStarted).toISOString(),inputHash:canonicalHash(request),request:retainedRequest,requestChars,
      ...(reasoningContinuations.length?{retainedRequestHash:canonicalHash(retainedRequest)}:{}),
      response:null,rawUsage:null,usage:callUsage(null),error:null,elapsedMs:0,quoteMatches:[]};
    let rejectStopped,failure=null,output,outputBudgetFailure,modelStarted=false;
    let providerError,transientProviderFailure;
    const stopped=new Promise((_,reject)=>{rejectStopped=reject;});stopped.catch(()=>{});
    const stop=error=>{controller.abort(error);rejectStopped(error);};
    const abort=()=>stop(workflowError('WORKFLOW_ABORTED','The workflow was cancelled.'));
    const timer=setTimeout(()=>stop(workflowError('WORKFLOW_DEADLINE_EXCEEDED','The model request deadline has elapsed.')),
      Math.max(1,requestDeadline-Date.now()));
    signal?.addEventListener('abort',abort,{once:true});
    try {
      const response=await Promise.race([Promise.resolve().then(async()=>{
        if(modelSlots)await modelSlots.acquire(controller.signal);
        try {
          current();controller.signal.throwIfAborted();
          // A parallel slot can become available long after the request was prepared.
          if(modelSlots&&Date.now()>callStarted) {
            options.requestTimeoutMs=requestTimeout(options.requestTimeoutMs,requestDeadline);
            record.requestChars=JSON.stringify(request).length;
            record.inputHash=canonicalHash(request);
            if(reasoningContinuations.length)record.retainedRequestHash=canonicalHash(retainedRequest);
          }
          modelStarted=true;
          onModelEvent?.({phase:'started',call:id,role,status:'running',inputHash:record.inputHash});
          try {
            return await modelClient.chat(messages,tools,{...options,signal:controller.signal,transportBudget,logicalCallId:'workflow.v2.'+id});
          } catch(error) {
            if(control.retryTransientProvider===true
              &&isTransientProviderError(error,transportBudget,control.recoverTransientProvider===true))providerError=error;
            throw error;
          }
        } finally {modelSlots?.release();}
      }),stopped]);
      record.rawUsage=numericUsage(response?.usage);
      record.usage=callUsage(record.rawUsage);
      current();
      check(performance.now()<requestEnd,'WORKFLOW_DEADLINE_EXCEEDED','The model request deadline has elapsed.');
      const content=typeof response?.content==='string'?response.content:'';
      const reasoning=typeof response?.reasoningContent==='string'?response.reasoningContent:'';
      const toolCalls=clone(response?.toolCalls??[]);
      record.response={content:content.slice(0,config.maxResponseChars),toolCalls,finishReason:response?.finishReason??null,
        contentBudgetExceeded:content.length>config.maxResponseChars,reasoningBudgetExceeded:reasoning.length>config.maxReasoningChars,
        modelTruncated:response?.finishReason==='length',
        requestId:response?.requestId??null,originalContentChars:content.length,originalReasoningChars:reasoning.length};
      if(content.length>config.maxResponseChars||reasoning.length>config.maxReasoningChars) {
        const error=workflowError('WORKFLOW_RESPONSE_BUDGET_EXCEEDED','Model content or reasoning exceeded the explicit allowance.');
        // Unit authors retry provider truncation or oversized reasoning with bounded nonempty content.
        if(!UNIT_ROLES.has(role)||response?.finishReason==='length'
          ||content.length>0&&content.length<=config.maxResponseChars)outputBudgetFailure=error;
        throw error;
      }
      if(response?.finishReason==='length') {
        outputBudgetFailure=workflowError('WORKFLOW_RESPONSE_TRUNCATED','The model exhausted its output allowance.');
        throw outputBudgetFailure;
      }
      check(role==='coordinator'||!toolCalls.length,'WORKFLOW_UNEXPECTED_TOOL_CALL','Specialists cannot request tools.');
      const safe={...record.response,usage:record.rawUsage};
      if(role==='coordinator'&&toolCalls.length)Object.defineProperty(safe,'reasoningContent',{value:reasoning,enumerable:false});
      output=decode?await decode(safe,record):safe;
      current();assertBudget(0);
    } catch(error) {
      failure=isWorkflowError(error)||typeof error?.code==='string'&&/STALE|AUTHORITY|SCOPE/.test(error.code)?error:
        workflowError('WORKFLOW_MODEL_REQUEST_FAILED','The model request failed; arbitrary provider exception text is withheld.');
      if(providerError&&error===providerError)transientProviderFailure=failure;
      record.error={code:failure.code,message:failure.message,diagnostics:failure.diagnostics??[]};
    }
    record.elapsedMs=Date.now()-callStarted;
    if(!modelStarted){record.modelStarted=false;calls--;}
    const overrun=meter.settle(record,reservation);
    if(!failure&&overrun) {
      failure=overrun;
      record.error={code:failure.code,message:failure.message,diagnostics:failure.diagnostics};
    }
    record.transport=transportBudget.report();
    record.transport.attempts=record.transport.attempts.map(attempt=>{
      if(!attempt.usageDetail)return {...attempt};
      const usage=numericUsage(attempt.usage);
      return {...attempt,usage,usageDetail:{...attempt.usageDetail,raw:usage}};
    });
    try {if(onCall)await Promise.race([Promise.resolve(onCall(clone(record))),stopped]);current();}
    catch(error){failure=error?.code?error:workflowError('WORKFLOW_EVIDENCE_FAILED','Model-call evidence could not be persisted.');}
    finally {
      clearTimeout(timer);signal?.removeEventListener('abort',abort);
      if(modelStarted) onModelEvent?.({phase:'finished',call:id,role,
        status:failure ? (failure.code==='WORKFLOW_DEADLINE_EXCEEDED' ? 'timed_out' : 'failed') : 'ok',
        errorCode:failure?.code});
    }
    if(failure) {
      if(failure===outputBudgetFailure)freshOutputBudgetFailures.add(failure);
      if(failure===transientProviderFailure)freshTransientProviderFailures.add(failure);
      failure.evidence=record;
      throw failure;
    }
    return output;
  }
  return {chat,assertBudget,assertCurrentRequest,prepareRequest,completionOptions,preflightTokens:meter.preflight,config,selection:selected,
    canRetryProviderFailure: error => freshTransientProviderFailures.has(error),
    effortForRole:(role,clauseCount,repairContext)=>roleEffort(role,selected,modelClient.registry,clauseCount,repairContext),
    lowEffortAvailable:modelClient.registry!==undefined&&configuredModelEfforts(selected,modelClient.registry).includes('low'),
    outputRetryEffort:(role,effort)=>{
      if(modelClient.registry===undefined)return null;
      const efforts=configuredModelEfforts(selected,modelClient.registry);
      // A declaration retry keeps a lower thinking tier so the retry still reasons about the
      // whole plan, and uses the non-thinking tier only when no lower thinking tier exists.
      if(role==='domain.schema'&&selected.provider==='deepseek-official'&&effort!=='off') {
        if(['high','max'].includes(effort)&&efforts.includes('low'))return 'low';
        if(efforts.includes('off'))return 'off';
      }
      return ['high','max'].includes(effort)&&efforts.includes('low')?'low':null;
    },
    resetDeadline:()=>{started=Date.now();deadline=started+config.timeoutMs;},
    resetAttemptBudget:()=>{started=Date.now();deadline=started+config.timeoutMs;maxCalls=calls+config.maxCalls;},
    snapshot:()=>({...meter.snapshot(),calls,maxCalls,remainingCalls:Math.max(0,maxCalls-calls),
    elapsedMs:Date.now()-started,deadlineAt:new Date(deadline).toISOString()})};
}

const AUTHORITY='You are a closed JSON AISEP requirements specialist. Return one complete JSON object and no tools or prose. '
  +'Only verbatim evidence is source authority. Knowledge and AI decisions are reference/proposal only. Never grant approval, change source strings, widen scope or weaken protected scenarios. '
  +'Generated descriptions must be English; preserve original quoted text exactly. '
  +'Use exact evidence.clauses[].clauseId values when citing clauses. Spans are UTF-16 offsets into the original source body. ';
const SCOPE_GUIDANCE='Enforce explicit scope restrictions on entry or creation with an executable condition or a trusted input boundary. '
  +'An identifier or its prefix is insufficient unless the source establishes that it proves eligibility. '
  +'Preserve uncertainty when the required inputs are unavailable. '
  +'External provenance applies only to the specific fact named by the source. For example, upstream diagnostic results establish no authority for device classification.';
const ACTION_EFFECT_TARGET_GUIDANCE='An action allows only one effect per target field. When one action must append immutable history and advance the current version, use a separately declared current-version pointer or index. Write the history and the pointer in distinct effects.';
const SCHEMA_PLANNING_GUIDANCE='Use native integer, bool, text and list(record) types. Use safe, unique declaration IDs. Title is at most 120 characters, summary at most 400 and domain at most 40. When you include scope.description, name the project and its boundary in one sentence under 200 characters. The native maximum is 500 characters. Put operational detail in linked clauses and unit plans. '
  +'For an explicit classification restriction, plan a callable check at entry or creation with a typed classification input or a trusted identifier catalog sufficient to decide eligibility. A nonempty identifier does not establish class membership. '
  +'When the source limits eligibility and leaves intake delegated, let an authorized entry role supply the observed class as a separate typed input and record this boundary as a reasoned proposal. Prefer this role-bound observation when the source leaves intake mechanics open. Compare it to the exact allowed class. Claim only the observation represented by the input and role. When the source requires trusted external classification, do not substitute a caller-supplied claim or infer it from an identifier. '
  +'A catalog-dependent default requires a callable, authorized ingress that receives the matching device and classification before the first guarded action. An empty catalog contains no eligible record for a default-world trajectory. Keep collections empty until lawful intake. Leave eligibility unresolved when neither lawful entry path is available. Retain any source-mandated provenance and identify the missing prerequisite. Keep fixture-only entries in separate seeded scenarios. '
  +'The project description and an assumed default class do not enforce eligibility. Link the exact source clause to the owning action plan and reserve independent property scenario IDs for an eligible case and out-of-scope denial. '
  +`Declare at most 12 entities and at most 12 fields per entity. A list(record) supports at most ${MAX_PROPERTY_RECORD_COLUMNS} record columns. Record columns are scalar: integer, bool or text. `
  +'Split oversized records into related collections linked by the same stable business key. Use a related collection for repeated evidence. '
  +'For saved records, plan a persistent list(record) with default:[] and record columns for every field required for authorized readback. Define a stable business key when the source requires selecting, matching, updating or deduplicating a specific record. Use the same keyed collection for those actions and reserve duplicate-key denial for a source-backed rule. For append-only collections, use the fields needed for the stated behavior and authorized readback. Keep fixture identifiers in acceptance scenarios. '
  +'For ordinary readback, set sourceFieldId to the complete saved-record collection. For source-required lookup by a key, dimensions or status, make those columns available for typed query filters. Combine caller inputs with fixed state predicates for a source-required queue or held-record view. When visibility requires approval or release, plan a separate active result collection with an empty default. Keep pending records and immutable history in distinct collections. Plan which authorized transition adds a result and which changes to its linked basis remove it. Use a separate query for child evidence when required. '
  +'When the source says to record a free-text note, keep the field and its readback without adding a nonempty, format, or length rule. Preserve explicit value restrictions and prerequisites. '
  +'Reserve invariants that hold in the declared default world and scenario IDs for source-derived positive and negative outcomes. Leave executable checks to the property specialist. '
  +'Keep authenticated actor identity separate from roles and action inputs. Represent authentication and external delivery as source-grounded application obligations. '
  +'Keep specified source constraints mandatory. Use native holes for genuine unresolved business alternatives with distinct overlays and grounded proposed defaults. Resolve delegated implementation choices as reasoned proposals in notes without introducing a hole for each engineering detail. '
  +'For the selected default overlay, every new persistent field needs a typed starting value in the effective candidate, such as an empty collection when no records exist. '
  +'An existing-action overlay may patch only guard, effects, allowedRoles or inputFields. Use nested native expressions only within the allowed overlays. '
  +'For ordinary business roles, omit userType and odooGroups. An explicit Odoo userType requires an applicable pinned group binding whose implication closure matches that type. '
  +'Use source-backed record scopes without inventing Odoo facts. Combine required company and own/customer conditions in one allOf rule. Use only pinned Odoo bindings when requested and leave profile finalization to the server.';
const {collectionDeclarations}=modelingPromptExamples();
const schemaExampleDraft={...collectionDeclarations.draft};
schemaExampleDraft.clauseKinds=schemaExampleDraft.clauses.map(({kind,targetStage,text})=>({kind,targetStage,interpretation:text}));
delete schemaExampleDraft.inputText;
delete schemaExampleDraft.sources;
delete schemaExampleDraft.clauses;
const schemaExample={schema:collectionDeclarations.schema,draft:schemaExampleDraft,
  units:collectionDeclarations.units.map(({id,actionIds,queryIds})=>({id,actionIds,queryIds,dependsOn:[],clauseIds:['clause.example']})),
  propertyUnits:collectionDeclarations.units.map(({id,invariantIds,scenarioIds})=>({id:'property.'+id,invariantIds,scenarioIds,clauseIds:['clause.example']}))};
const MISSING_FACT_GUIDANCE='Use the sourced business outcomes when the deciding fact is known. '
  +'If the source leaves absence unspecified, preserve native data-unavailable behavior with no state change. '
  +'Do not substitute default data or a business-rule rejection for the unevaluated condition. Require an authorized way to obtain the fact. '
  +'An evaluated only() over zero or multiple matching records produces CARDINALITY_MISMATCH. When the guard needs that evaluation, the command is blocked with DATA_UNAVAILABLE before any effect. '
  +'A determinate false guard is denied with GUARD_DENIED. Reporting allowed with no required write is neither. ';

const RELATIONSHIP_SCOPE_GUIDANCE="When the source states a number of participants in a relationship, preserve that count as distinct identities. Apply the stated success and rejection branches within the relationship scope. No additional error notice is required for an input outside that scope unless the source specifies one. ";
const STOCK_AVAILABILITY_GUIDANCE='For stock availability keyed by item and location, derive one authoritative value per key from eligible records. Preserve permitted repeat registration with an evaluable balance. The key alone does not justify duplicate-key denial. A supplied current balance is its absolute recorded value. Treat it as a relative adjustment only when the source specifies a change from a prior balance. ';

const GUIDANCE={
  extractor:'Extract atomic obligations and genuine business gaps. Return exactly obligations, gaps, knowledgeQuestions, decisions, clauseStatuses. '
    +'For ordinary extraction, return one explicit clauseStatuses entry for every assigned clause ID. A targeted choice repair may preserve prior dispositions by omitting them. '
    +'Each obligation: {id,clauseIds,kind,actors,summary,constraint,sourceQuote}. Kind: behavior, invariant, permission, quality or unknown. Use English for all actors, even when the original role name is Chinese. Only sourceQuote and zhCN may use Chinese. Keep clause IDs out of the displayed question. '
    +'Each obligation must reference at least one currently supplied clause ID. Its sourceQuote must be a case-sensitive verbatim substring entirely inside one referenced clause. '
    +'Copy the exact substring with its original punctuation into sourceQuote and put paraphrases in summary or constraint. '
    +'The IDs in existingObligationIds are already bound to their records. Allocate unused IDs for new obligations, preferably descriptive IDs derived from each clause and behavior. Never reuse an existing ID for a different record. '
    +'Each gap has {id,question,reason,kind,required,options?} and kind user-fact or design-choice. '
    +'For delegated engineering choices or unspecified conventional implementation details, such as directory integration, assignment screens or retention implementation, preserve explicit business rules and propose a grounded decision or report an optional gap with required: false. '
    +'Check prior answers and related clauses first. Do not reopen a decision already answered unless new evidence conflicts. Assume a desktop browser with keyboard and mouse for implementation. Do not ask about platform, layout or framework by default. Keep these defaults outside user evidence. '
    +'Use required: true only for indispensable business intent that cannot be modeled with a bounded default while preserving the stated obligations. '
    +'Treat unspecified text formatting and empty or whitespace handling as nonblocking unless the evidence makes the condition a business prerequisite. '
    +'Keep the stated duty to record information and propose any normalization as a bounded design choice that preserves every explicit prerequisite. '
    +'For a new required gap, use reason to identify a supplied clause, the concrete business obligation it leaves blocked, and why no bounded default preserves that obligation. '
    +'When a source requires a human pass/fail decision but explicitly provides no grading rubric or automatic grading, model a bounded record-only decision and note; do not require missing defect classes or thresholds. In this record-only case, treat missing appearance criteria as optional unless the source separately requires system-enforced criteria, such as automated grading or a measurable acceptance threshold. Treat focusQuestion as a routing hint. Use complete supplied source bodies and answer context to check whether a new required gap remains open; base any new obligation and quote on a selected exact clause. '
    +'Read supportingSources as verbatim sibling fragments of the same user submission when classifying apparent gaps. Ground obligation and decision quotes in the assigned evidence. Reserve extraction of new obligations from a supporting fragment for its own clause assignment. '
    +'Explicit unknown, pending, incomplete or optional outcomes are representable behavior. Preserve source-supported unresolved states and block dependent approvals or execution where the evidence requires. Missing runtime facts or pending policy interpretations need not prevent modeling those states. '
    +'When the source makes revision or evidence changes invalidate conclusions, model version-linked support for affected conclusions and preserve historical records. Any additional elapsed-time validity rule remains unknown unless specified. Matching revisions alone do not establish sufficient supported evidence. '
    +'Distinguish proposed automated assessment from human final authority and preserve expressly required automated assessment. Apply supported criteria and leave unclear interpretations unresolved without inventing criteria, thresholds, confirmed outcomes or new authority. '
    +'For configurable processes, preserve stated requirements and unresolved policy values. Avoid inventing accepted policy. Keep a required gap when explicit mandatory behavior cannot be represented with configuration, an unresolved state or a bounded proposal that preserves every source obligation. '
    +'Before setting a new gap to required: true, check the decisions and options you are returning. If one gives a source-supported configurable or unresolved representation that preserves every explicit obligation, record the missing policy value with required: false. '
    +'When a project checklist names evidence categories and leaves their specific items open, preserve the known categories and apply the configured checklist. If its contents are unknown, keep checklist-dependent conclusions pending and continue independent checks where the source permits. A missing applicable item still triggers the required response. Leave the exact checklist values unknown until supplied. Do not choose a count or assert that evidence is complete. '
    +'For changeContext, current is the requested revision. Read priorAnswers with the old sources even on partial batches. Treat superseded rules as historical. Only ask what affects the requested revision, never reopen a resolved baseline choice. Keep quotes within assigned evidence. '
    +'If the user explicitly leaves a choice open and it changes the requested workflow, role routing or thresholds needed to run it, ask now. A placeholder or hypothetical future setting does not resolve that choice. Distinguish it from a request for configurable settings or runtime data. '
    +'Ask one business question per gap in plain words. Show how each option changes the outcome. Split compound questions into independent gaps. Preserve valid required gaps while their immutable evidence is unchanged. '
    +'Put prerequisite decisions first. Merge equivalent gaps. Make alternatives mutually exclusive, brief and concrete. Reassess deferredQuestions against the original and the answers. They are reminders only, never facts. Keep still-essential gaps required. '
    +'Put the most useful choice first. On gaps with options include suggestion, a short English reason (up to 220 characters) explaining the specific benefit of the first option. For Chinese requests, also return a zhCN field on every required gap with options. Use {question:"Chinese question",suggestion:"Chinese reason for the first option",options:[{id:"same option ID",label:"short Chinese label",text:"short consequence in Chinese"}]}. This is display-only translation. Preserve all English fields. '
    +'Every supplied options array must contain 2–3 distinct option IDs. Each option has {id,label,text}. '
    +'Card-ready gaps must have options. Use nonempty English question text up to 1,000 characters, labels up to 80 characters and answer text up to 500 characters. '
    +'Option IDs may use up to 64 characters and gap IDs up to 128. Start IDs with an ASCII letter, then use only ASCII letters, digits, periods, underscores, colons or hyphens. '
    +'Answer texts within one question must be distinct after trimming and lowercasing. Internal gaps may exceed five in number and may omit options. '
    +'For each entry in gapsToRepair, return its exact id, question, reason, kind and required value, and supply native-valid choices. '
    +'These are unanswered questions and cannot provide business evidence. '
    +'knowledgeQuestions is an array of at most 16 distinct canonical English strings and may be empty. '
    +'Each decision: {text,rationale,sourceQuote}. '
    +'Return one {clauseId,status} for every supplied clauseId; status is covered|irrelevant|ambiguous|uncovered. '
    +'Use resolvedDecisions only to avoid repeating questions already answered for their holeId. Treat them as working context and ground new facts solely in verbatim evidence.',
  'domain.schema':'Design shared declarations and an explicit dependency DAG. Return exactly {schema:"aisep-requirements-modeling-declarations/1",draft,units,propertyUnits}. '
    +'The shared draft requires schema:"aisep-rdl-space-draft/1", title, entities, holes, and empty actions, queries, invariants and scenarios arrays. '
    +'Plan behavior and acceptance using IDs only. Domain units later write actions and queries. Property units later write invariants and scenarios. '
    +'When the source assigns a request to one actor and the resulting decision or proposal to a different actor, plan separate callable actions with their own authorized roles. Bind the result to the request and its evidence. Give the authorized author or trusted ingress the result action. The requester must not submit the authored result. '
    +'When the source requires a correction to create a new upstream revision and keep the original, plan an attributable record keyed by revision. Check the current revision pointer in dependent actions and invalidate affected results when the pointer advances. Point current report queries to the active result collection. '
    +`Include at least one domain plan and at most ${MODELING_FLAT_LIMITS.units} plans across units and propertyUnits. Unit IDs are at most 64 characters. `
    +`Plan totals across all units: 1..${MODELING_DECLARATION_MAXIMUMS.actions} actions, 0..${MODELING_DECLARATION_MAXIMUMS.queries} queries, 0..${MODELING_DECLARATION_MAXIMUMS.scenarios} scenarios, 0..${MODELING_DECLARATION_MAXIMUMS.invariants} invariants. `
    +'Each domain plan has exactly {id,actionIds,queryIds,dependsOn,clauseIds}; do not add scenarioIds/invariantIds to a domain plan. '
    +'Each property plan has exactly {id,invariantIds,scenarioIds,clauseIds}; do not add actionIds/queryIds/dependsOn to a property plan. '
    +'Each domain plan must own at least one action or query. Each property plan must own at least one invariant or scenario. '
    +'Give each planned object ID exactly one owning unit. Consumers depend on the owning domain unit instead of claiming its IDs again. Keep dependsOn acyclic and link only supplied clause IDs. '
    +'Never create a unit only for policy, clauses or metadata. Attach clause IDs to existing plans that own the corresponding behavior or acceptance checks. '
    +'The shared draft must not contain draft.trajectory. All independently authored acceptance belongs to propertyUnits. '
    +'Use draft.notes to declare exact categorical text literals shared across units and identify their input and persisted field IDs. Preserve source-specified literals. Distinguish labels from runtime values and specify how accepted input aliases map to the stored value when needed. Preserve all protected scenario inputs and outcomes. Use at most eight notes and 500 characters per note. Split detailed encoding guidance across multiple short notes. '
    +'For a new two-state lifecycle with pending and completed states and no specified storage encoding, prefer a Boolean completion field (type bool) named for what true means. Preserve the field identities, types and encodings visible in the working model and protected scenarios, and retain all protected scenario IDs. '
    +'For server-assembled sources, omit draft.inputText, draft.sources and draft.clauses. Put clauseKinds only inside draft. If transcriptClauses is supplied, use that exact order for draft.clauseKinds. Otherwise read the exact source spans in evidence.clauses in order. Return one entry per transcript clause, including adjacent clauses on the same topic. Use all evidence.clauses for unit planning, including clauses outside the transcript. '
    +'Preserve a leading source list marker verbatim at the start of its English interpretation, for example 2. followed by a space. Use that marker only to identify the source item. It does not define a business quantity, input, or limit. '
    +'For sourceIds and sourceRefs, including defaultOptionBasis.sourceRefs, use the exact evidence.sources entry id (for example source.user.simulatedAnswers when supplied). Use clauseId values only for clause metadata and unit plans. '
    +'Use explicit_source only when verbatim evidence explicitly selects the exact default option. '
    +'Keep unmeasured, unexecuted or unavailable facts as reporting or evidence limitations in clauseKinds interpretations or notes, with no metric for those limitations. Use kind "quality" only for an explicit measurable acceptance target. Each quality clause needs a matching source-backed entry in draft.qualities. Classify required inputs, missing evidence, role rules and source authority as behavior, policy, exception or scope and keep their linked obligations. '
    +`Require at most ${MODELING_DECLARATION_MAXIMUMS.scenarios} scenarios across all propertyUnits. For a new model, reserve a separate all-allowed trajectory from native defaults inside this limit. `
    +'Put required adversarial scenario ownership in propertyUnits. Reserve property scenario IDs for same-authenticated-person separation-of-duty and out-of-scope checks whenever the action signatures can express them. Group tightly coupled operations and related checks into a few coherent units. '
    +'For a new model, assign at least one successful action trajectory from native defaults with every step expected allowed and an explicit persistent-state expectation. Where sources and roles permit, continue from creation through review in the same path. Pair an eligible default-world success with a separate out-of-scope denial when the scope is restricted. Plan only source-grounded required caller inputs. Use authoritative state or a source-permitted entry action for prerequisites; a persisted record does not by itself require an extra caller-supplied identifier. '
    +'When the source restricts an action by role, assign a scenario to exercise a caller with explicit actorRoles outside the authorized set. Use [] for a caller with no roles when relevant. The action supplies a default role only when actorRoles is omitted. For a required independent decision, plan to persist the trusted actor identity for each disqualifying prior duty against the selected record and decision basis. For each forbidden pair, plan denial when the same authenticated actor attempts both duties with the allowed roles. '
    +'For explicit nonblank keys or inputs, plan a guard and preserve accepted text exactly. Keep a recorded text field without a nonblank rule when the source only requires recording it. '
    +'If the source permits more evidence after creation, plan a way to attach it to the same pending record using its existing key. Establish qualification from the selected record. Use read-only externally supplied state when it faithfully models the boundary and the source does not require an ingress operation. '
    +'When the source requires existing external records or exact readback of supplied facts, declare separate typed, keyed, trusted read-only storage for those facts. Preserve required sections, original values, provenance and distinct source-defined states in the records. Opaque references alone do not carry those values. Plan readback queries over the supplied collections. Dependent actions look up the linked record without requiring caller re-entry. '
    +'Where the source protects external facts from local re-entry or editing, use genuinely supplied state or an explicit trusted external role or receiver for authorized receipt and any source-permitted correction. Ordinary workflow actors cannot assert provenance. If the default-world trajectory depends on trusted upstream data absent from native defaults, plan authorized receipt before the dependent step, or choose a locally persisted pending step that the source allows before receipt. '
    +'For each source-defined status input, plan the allowed values and its stored encoding. Keep source-defined unknown, absent and negative states distinct. Where a rule depends on evidence type, attribution, calibration, manual observation or an exception prerequisite, plan fields and the authorized capture and readback paths that make the rule executable. '
    +'When required, plan checks against the current basis so evidence or upstream revision changes invalidate dependent conclusions and approvals and preserve history. Declare how to identify the live linked basis for the selected record at decision and readback. Plan source-mandated release and report behavior with distinct sections and readback where specified. Plan typed outcomes and enforce the authorized basis where specified. Require attributed physical evidence where the source calls for it, or explicit pending or unsupported outcomes when required evidence is absent. Keep an optional result unavailable until its sourced prerequisites are met. Require a nonblank free-text note only when the source requires it. '
    +'When the source defines a separate status for an original upstream value, store both for the same device or business key and revision. Keep unknown status and valid negative values distinct. Plan a trusted capture action or trusted ingress for a linked proof record when a conclusion requires physical or calibrated evidence. Store the proof type, attribution and relevant basis so the intended outcome has a callable support path. '
    +STOCK_AVAILABILITY_GUIDANCE
    +RELATIONSHIP_SCOPE_GUIDANCE
    +'Keep the authoritative available balance consistent when contributing stock changes. Keep excluded quantities separate where the source requires it. '
    +'When an English comparison controls a business rejection, retain the exact source nouns, comparator, and rejection wording within the clause interpretation. '
    +'When matching depends on several source documents or several variance dimensions, declare the trusted links and each comparison value. Plan both the variance and matched paths. Include attributed records for every approval, posting or other operation whose audit the source requires, including an automatic branch. '
    +'Plan guards and queries to enforce scope, roles and prerequisites and avoid duplicate invariant declarations. '
    +'If repairDiagnostics is supplied, return the entire split envelope with the same evidence coverage. When declarationProposal is supplied, start from the previous plan. For a provisional plan rejected at preflight, correct the metadata cited by repairDiagnostics. For the accepted plan behind a semantic-audit rejection, revise the required shared declarations and planned behaviors. Preserve unrelated source-grounded planned behaviors, shared encodings, scenario ownership, protected scenarios and source coverage. ',
  'domain.unit':'Copy the packet unitId and declarationsHash exactly. Find the matching plan in declarations.units. '
    +'Emit its actions and queries with invariants:[] and scenarios:[]. '
    +MISSING_FACT_GUIDANCE
    +STOCK_AVAILABILITY_GUIDANCE
    +RELATIONSHIP_SCOPE_GUIDANCE
    +'For a stock sufficiency rule scoped by item and warehouse, use the authoritative eligible total for that key and the same sourced balance for the guard and the insufficient-stock notice. If posting is required to increase a destination without a balance, create the balance during posting. '
    +'For source-required matching across documents, bind the actual linked records, compare all named dimensions, and apply any variance hold only in the variance branch. Preserve the accepted non-variance path and record all source-required audit attributes on the applicable automatic and manual paths. '
    +'When the source requests querying by an input key or a fixed state, emit the required equality filters. Use a raw JSON scalar matching the declared column in equals, for example {\"fieldId\":\"status\",\"equals\":\"pending\"}. A typed literal object belongs in an expression node. '
    +'Use declarations.draft.notes for shared encodings. Use the declared accepted input and stored literals in guards and effects, including any declared mapping between them. Preserve unrelated declared encodings during repair, including accepted representations for fields outside the identified divergence. '
    +'If the declared entry boundary supplies a device classification input, keep it separate from the device identifier and guard it with the source-backed eligibility restriction. Require the authorized entry role. For catalog-based eligibility, look up a trusted record by device key and compare its actual class to the exact allowed class. Guard against a missing catalog match. Deny blank, unrecognized or out-of-scope supplied classification without state change. Omission of a required input is blocked by native input validation. Exclude upstream-only facts from business-role create and update inputs and effects. Make every scenario input expressible exactly by the declared signature. '
    +'When a nonblank evidence prerequisite applies only to finalization, allow capture or save without valid evidence and keep the record pending. '
    +'When repairContext is supplied, identify the first divergence, correct its cause within the assigned unit, and leave authored scenario expectations unchanged. Never hard-code fixture actor IDs or sample input values to pass a scenario. Base repairs on trusted roles and source-backed state relationships. '
    +'For explicit nonblank keys or inputs, enforce the requirement in the action guard and preserve accepted text exactly. Apply the check to source-qualified evidence when presence means a nonblank value. Keep optional notes and other text unrestricted unless the source specifies a constraint. '
    +'Allow missing sourced evidence to be attached to an existing pending record by its exact key when the source permits. Guard the update by that record, its eligible state and the authorized role. Require the original submitter only if the source requires that identity. Require a trusted actorId for authenticated writes and attribute the saved action to the actual actor. When requesting missing evidence, require the requested item to be required and actually missing from the selected record on its current evidence basis. Evaluate review eligibility on the selected record; evidence on an unrelated record cannot qualify it. Compare the authenticated decision actor with each disqualifying prior actor specified by the source even when roles overlap. '
    +'Enforce each declared input domain wherever accepted and persist the corresponding values. For conclusions, evaluate linked evidence against the source-defined support and exception prerequisites. Preserve distinct pending or unsupported outcomes where the source requires them. When approvals depend on evidence or upstream revisions, compare recorded decision bases with the live linked basis in guards and readback, and retain historical records. '
    +'For restricted result readback, record required report values from linked stored facts after checking the authorized release guard. Read only the declared active result collection. Remove stale rows with a filter effect in the same action that advances their linked basis. Preserve unrelated active rows and retain immutable history separately. '
    +'Read-only queries over externally supplied state can model an external boundary when the source does not require an explicit ingress operation. '
    +'In flat expressions, hasKey.from, readByKey.from and updateByKey.from reference the expression node ID that evaluates to the list. Use the field ID in the list field node itself. ',
  'property.unit':'Independently derive source-grounded invariants and adversarial/boundary scenarios. Return a native flat modeling unit with actions:[] and queries:[]. '
    +'Copy the packet unitId and declarationsHash exactly and use only the assigned plan and supplied actionSignatures. '
    +'For nested sourceIds, copy exact evidence.sources[].id values. Clause IDs belong in clause metadata and plans. '
    +'When requireSuccessfulActionExpectation is true, this unit must provide a success path from native defaults, with every step expected allowed and at least one action expecting explicit persistent state. Omit initial for that scenario unless nativeDefaultOverrides supplies exact selected defaults. Keep seeded business scenarios separate. If the final business decision needs external records, use the earliest source-permitted persistent action to witness success, without treating that action as the final decision. '
    +'For the assigned success path from native defaults, use only the supplied action signatures and include any authorized setup action before its dependent guarded step. Use ordinary valid business inputs after exercising the declared prerequisites. Use zero, blank, or absent evidence in the success path only when the source supports that case. If the assigned signatures lack a lawful setup path, preserve the gap and keep seeded examples separate from success from defaults. For expected-allowed steps that refer to existing records or evidence, match current keys and revision tokens established by the scenario initial state or earlier allowed steps. Use stale values for denial cases. '
    +'Scenario-only setup, inputs and expectations are hypothetical test fixtures. Keep them separate from native defaults and cite source clauses for the behavior being tested. When current-result constraints are assigned, require visible rows to link to their qualifying decision and authoritative current basis. '
    +'When evidence is required only at finalization, exercise save without qualifying evidence and verify pending state. Do not assume the save stores a blank evidence entry. '
    +'Never request or reproduce Domain Modeler guards/effects. Preserve every protected baseline step and literal expected value. '
    +'Treat the frozen source evidence as authoritative. Use declarationContext notes and owned clause interpretations for the accepted Schema storage encoding and distinguish callable input literals from persisted literals. Use declared input literals when expressing supported values in scenarios and the exact stored literals in invariants and persisted expectations. Independently choose source-grounded cases, including expressible denials, while preserving any literal the source explicitly specifies. '
    +'For a native repairContext, correct the specified owned invariant using the exact native observation and its supplied flat nodes. Preserve every source-backed behavior without weakening or deleting a constraint to obtain a pass, and preserve all protected scenario expectations. When the source permits authorized resolution of a temporary hold, express the invariant over the active or unresolved condition. Keep historical variance and other facts after release when the source requires retention. Assert source-required postconditions of a specific transition in that step. Generalize a postcondition to a persistent invariant only where the source requires it to hold across later valid transitions. '
    +'For a required nonblank input, check separate empty and whitespace-only cases denied with worldUnchanged:true and preserve the exact saved value of an accepted input. Keep optional notes unrestricted unless the source requires otherwise. '
    +'When a different record supplies unrelated evidence, require that finalization of the selected ineligible record remains denied. If allowed by the source and callable signatures, cover attaching the missing evidence to that pending record and completing it only when otherwise eligible. '
    +'Read-only queries over externally supplied state can cover the boundary when no explicit ingress operation is required. '
    +'When a source reserves a fact to an upstream supplier, independently check whether the supplied action signatures expose a local write, including creation. '
    +'For each such path within the assigned coverage, derive a source-grounded scenario requiring unauthorized denial with worldUnchanged:true. '
    +'Within the assigned coverage, independently derive a source-grounded scenario requiring out-of-scope denial with worldUnchanged:true when the supplied action signature can express it. Negative property checks use declared inputs, such as a blank or out-of-scope class when expressible. '
    +'For an explicit role and separation-of-duty rule, exercise each disqualifying duty against the decision by the same authenticated actor even when they hold all assigned roles. Require worldUnchanged:true on denial. For source-backed action permissions, test otherwise valid typed inputs with explicit actorRoles that omit the required role. Use only distinct IDs declared in the packet roles and use [] to simulate no roles. Expect denied with worldUnchanged:true. Omitted actorRoles derives the role from the action signature; actorId only selects the fixture identity. '
    +'Use only callable signatures and never invent action inputs or treat the action name as authority. ',
  'semantic.auditor':'Audit only natural-language to formal-specification fidelity: missing negations, limits, roles, obligation coverage and facts versus assumptions. '
    +'Keep the actual browser outcome in each relevant source obligation. A counter, status, or table title alone is not evidence of playback, navigation, preview or file download. Separate query and command semantics from UI effects that need an independent trial. '
    +'For progressive revisions, read the adopted source sequence together with the current request. Apply a later explicit revision only to the exact behavior it changes, and keep all unrelated obligations in force. '
    +'Return exactly {ok,findings,suggestions}. Findings use {code,message,objectIds,obligationId?,sourceQuote,repairScope?}. '
    +'Each code starts with an uppercase letter and contains only uppercase letters, digits and underscores. '
    +'Trace the exact action guards, effects, role checks, and query conditions in executableSpec before citing a concrete gap. Allowed values may be enforced by a guard over text. Trace classification provenance separately from other upstream facts. Check the authorized supplier for each fact and require any stronger provenance specified by its source. '
    +'Accept minimal RDL structural scaffolding needed to compile and execute source-backed behavior, such as standard typed entity or key fields and empty initial collections. A state value such as pending is grounded only when the source expressly states or directly implies it. These allowances cover only structures that preserve business behavior and do not supply invented defaults or facts. '
    +MISSING_FACT_GUIDANCE
    +STOCK_AVAILABILITY_GUIDANCE
    +RELATIONSHIP_SCOPE_GUIDANCE
    +'Reject any invented business policy, extra approval threshold, unrequested workflow stage, incorrect role permission, missing user-stated rule, error or status, or ungrounded constraint. '
    +'When auditing an incremental revision whose source keeps prior baseline behavior unchanged, focus findings on obligations introduced or affected by the current feedback and on added or modified objects. Do not reject an incremental candidate solely for pre-existing stylistic or default-value complaints on unchanged baseline objects outside the requested change, unless the new changes break them or violate a cross-domain rule. '
    +'Scenario-only setup, inputs and expectations are hypothetical test fixtures. Audit the scenario against source-backed guards and expected behavior. Flag fabricated data when a production default, runtime effect or report treats it as supplied or observed without an attributable source. '
    +'For same-actor scenario steps, inspect actorId and native role resolution together. With actorRolesByAction auto (the default for authored action steps), each step derives its role from its own action. The same actor can reach the reviewer guard with the reviewer role. When a step supplies actorRoles, inspect that exact role list and distinguish ROLE_DENIED from a business guard denial. Check the exact denial path before reporting missing separation-of-duty coverage. '
    +'A read-only boundary excludes local write paths. Externally supplied state with read-only queries can represent that boundary when the source does not require an explicit ingress operation. When ingress is required, trace the trusted write path. Report a replacement or retention restriction only when the source requires it. '
    +'Check for added prerequisites, including an unsourced nonempty rule on a free-text note. Cite the owning action, query, invariant or scenario when a finding has one. Report a missing source-required capability even when there is no object to cite. Use objectIds:[] in that case and give the applicable obligationId and exact sourceQuote. '
    +'Set repairScope to "schema" when existing owners cannot add the required shared storage, planned action, signature or readback under current declarations. Use "unit" for a correction the existing owner can make, such as changing a guard, effect or expression within the current plan. '
    +'Check required readback and decision eligibility against the live linked evidence and revisions. Trace pending visibility and stale-result removal through the query source collection and the actions that write it. Treat optional source capabilities as optional and check the sourced prerequisites wherever the model makes an optional result available. '
    +'Check the whole ledger and report each distinct mismatch once. Give a concise, concrete finding with the exact supplied source. Use an array of English strings for suggestions, or an empty array. Do not mentally replace native execution.',
  knowledge:'Select only the packet-local record references in records[].id. Copy those exact short IDs and return {selections:[{id,rationale}]}, or {selections:[]} when no record applies. Reference guidance does not become user evidence.',
};

const AUDIT_REFERENCE_GUIDANCE='In compactSpecView, executableSpec and properties, replace each single-key object {"$auditRef":n} once with auditDefinitions[n], indexed from zero. '
  +'Read the table value verbatim, including any reference-shaped literal inside it. Evaluate expressions in their original context and cite native object IDs.';

const draftExpressionOperators=new Set(DRAFT_P0_FEATURES.expressionOps);

function compactAuditPrompt(packet,extended) {
  const native=pick(packet,['compactSpecView','executableSpec','properties']);
  const marker=value=>Object.hasOwn(value,'$auditRef')&&Object.keys(value).length===1;
  const shareable=(value,key,section)=>{
    if(typeof value.op==='string'||key==='sourceRefs'||key==='valueType'||key==='resultType')return true;
    if(!extended)return false;
    if(key==='elementType')return true;
    if(section!=='properties')return false;
    const keys=Object.keys(value);
    return keys.length===1&&draftExpressionOperators.has(keys[0]);
  };
  const groups=new Map(),references=new WeakMap(),auditDefinitions=[];
  function collect(value,key,parent,section) {
    if(!value||typeof value!=='object')return;
    if(marker(value)||shareable(value,key,section)) {
      const serialized=JSON.stringify(value);
      if(!groups.has(serialized))groups.set(serialized,[]);
      parent={value,parent};
      groups.get(serialized).push(parent);
    }
    if(Array.isArray(value))for(const item of value)collect(item,undefined,parent,section);
    else for(const [field,item] of Object.entries(value))collect(item,field,parent,section);
  }
  function visible({parent}) {
    for(let ancestor=parent;ancestor;ancestor=ancestor.parent)if(references.has(ancestor.value))return false;
    return true;
  }
  function encode(value) {
    if(!value||typeof value!=='object')return value;
    if(references.has(value))return references.get(value);
    if(Array.isArray(value))return value.map(encode);
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,encode(item)]));
  }
  for(const [section,value] of Object.entries(native))collect(value,section,null,section);
  // An enclosing value is longer than any of its children. Consider it first so a child
  // inside a table entry cannot count as a second occurrence in the actual prompt.
  for(const [serialized,occurrences] of [...groups].sort(([a],[b])=>b.length-a.length)) {
    const served=occurrences.filter(visible);
    if(!served.length)continue;
    const value=served[0].value;
    const ref={$auditRef:auditDefinitions.length};
    const saved=served.length*(serialized.length-JSON.stringify(ref).length)-serialized.length-1;
    if(saved<=0&&!marker(value))continue;
    auditDefinitions.push(value);
    for(const occurrence of served)references.set(occurrence.value,ref);
  }
  return auditDefinitions.length?JSON.stringify({...packet,...encode(native),auditDefinitions}):null;
}

// The earlier question is context, never an assertion. Only an exact answer
// span can help resolve a gap. Whole-message submissions have no per-card link.
function pairedAnswers({sources,interactionContext=[]}){
  const values=new Map(sources.map(s=>[s.id,s.text]));
  return interactionContext.flatMap(c=>c.kind==='submitted-answer-bundle'?[]:c.entries.map(e=>({
    questionId:e.questionId,question:c.text.slice(e.questionStart,e.questionEnd),
    answerSourceId:c.answerSourceId,answer:values.get(c.answerSourceId).slice(e.answerStart,e.answerEnd)
  })));
}
const wording=s=>s?.normalize('NFKC').toLowerCase().replace(/[?？.。\s]+$/gu,'').trim();
function repeatedIntake(evidence,gaps){
  if(!gaps?.some(g=>g.required)||!evidence.interactionContext?.length)return false;
  const prior=new Set(pairedAnswers(evidence).filter(p=>p.answer.trim()).map(p=>wording(p.question)));
  return gaps.some(g=>g.required&&prior.has(wording(g.question)));
}
export function buildV2SpecialistPrompt(role,packet,{maxPacketChars=WORKFLOW_TRANSPORT_DEFAULTS.maxPacketChars,compactAudit=false,extendedAudit=false}={}) {
  check(Object.hasOwn(GUIDANCE,role),'WORKFLOW_ROLE_INVALID','Unsupported specialist role.');
  const checked=validateV2SpecialistPacket(role,packet);
  const {sources,clauses,interactionContext=[]}=checked.evidence;
  if(clauses?.some(clause=>clause.clauseId===undefined)) {
    const spans=clauses.map(({sourceId,start,end})=>({sourceId,start,end}));
    const directory=buildClauseDirectory({sources,clauses:spans,interactionContext});
    checked.evidence.clauses=clauses.map((clause,index)=>({...clause,clauseId:clause.clauseId??directory[index].clauseId}));
  }
  if((role==='extractor'||role==='domain.schema')&&clauses?.length) {
    const sourceBodies=new Map(sources.map(({id,text})=>[id,text]));
    checked.evidence.clauses=checked.evidence.clauses.map(clause=>({...clause,
      text:sourceBodies.get(clause.sourceId).slice(clause.start,clause.end)}));
  }
  const native=[];
  if(role==='extractor'&&interactionContext.length){
    const paired=pairedAnswers(checked.evidence);
    if(paired.length){
      checked.answerPairs=paired;
      native.push('Read answerPairs in submission order. They are verbatim views of the paired spans, not new evidence. Ground obligations in the actual user answers, never in question text. Do not reopen answered questions. If an answer was uncertain, incomplete, or contradicts a different requirement, ask precisely what is still undecided. Use the original business terms in all translations.');
    }
  }
  if(role==='domain.schema') {
    native.push(SCHEMA_PLANNING_GUIDANCE,ACTION_EFFECT_TARGET_GUIDANCE,EXTERNAL_INGRESS_GUIDANCE,SCOPE_GUIDANCE,
      buildDraftDeclarationMetadataGuidance({splitProperties:true}),
      'Native expression syntax for legal option overlays:',DRAFT_EXPRESSION_SYNTAX,
      CLAUSE_OBJECT_REFERENCE_GUIDANCE,CANONICAL_ENGLISH_DSL_GUIDANCE,buildVersionHardGateSection(),
      'The pinned Odoo manifest is offline reference data. When Odoo bindings are requested, use primary views and Print-bound reports only.',
      JSON.stringify(PINNED_ODOO_MANIFEST),
      'Keyed saved-record declaration example. The domain unit owns create, update and complete readback over the same registry. Property ownership covers default-world success and duplicate denial. Replace sample IDs and metadata using the exact supplied evidence and obligations.',
      JSON.stringify(schemaExample));
    if(checked.protectedScenarios)native.push('Keep each protected scenario ID in the Property plan and keep its action references, step input IDs and types, and explicit state field shapes compatible in the base and proposed overlay. List columns, when supplied, are exact. A list without columns protects only its list type. Use separate storage for new data that would change a protected shape.');
  } else if(role==='domain.unit'||role==='property.unit') {
    const domain=role==='domain.unit';
    native.push(domain?V2_DOMAIN_SEMANTICS:V2_PROPERTY_SEMANTICS,FLAT_EXPRESSION_SYNTAX,V2_NONBLANK_SYNTAX,V2_UNIT_LITERALS);
    if(domain)native.push(ACTION_EFFECT_TARGET_GUIDANCE,EXTERNAL_INGRESS_GUIDANCE,SCOPE_GUIDANCE);
    native.push(domain?WORKFLOW_DOMAIN_UNIT_CONTRACT:WORKFLOW_PROPERTY_UNIT_CONTRACT);
    if(checked.protectedActionInputs?.length)native.push('Each protectedActionInputs entry gives the input IDs and scalar types of an immutable scenario step. Keep its action signature compatible with that step.');
    if(checked.unitProposal)native.push('Start from unitProposal, the previous accepted output for this assignment. Correct only the issues in repairDiagnostics and changes necessary to resolve them using the current signatures. Preserve unrelated actions, queries, invariants, scenarios and exact encodings, and keep protected scenario inputs and expectations unchanged. Return the complete unit.');
  }
  if(role==='knowledge')checked.records=projectKnowledgeRecords(checked.records);
  let content=JSON.stringify(checked);
  if(role==='semantic.auditor'&&(compactAudit||extendedAudit||content.length>maxPacketChars)) {
    let compact=compactAuditPrompt(checked,false);
    if(extendedAudit||(compact??content).length>maxPacketChars) {
      const extended=compactAuditPrompt(checked,true);
      if(extended&&extended.length<(compact??content).length)compact=extended;
    }
    if(compact&&compact.length<content.length) {
      content=compact;
      native.push(AUDIT_REFERENCE_GUIDANCE);
    }
  }
  return [{role:'system',content:[AUTHORITY,GUIDANCE[role],...native].join('\n')},{role:'user',content}];
}

const localRepairCodes=new Set(['WORKFLOW_V2_RESULT_INVALID','WORKFLOW_MODELING_FLAT_INVALID','WORKFLOW_JSON_INVALID']);

function hasUnitAuthorityConflict(value,role,packet,error) {
  if(error.diagnostics.some(({path='',message=''})=>/\/(?:sources|sourceId|sourceIds|sourceRefs)(?:\/|$)/u.test(path)
    || message.includes('frozen source')))return true;
  if(!value)return false;
  if(['draft','sources','sourceIds','sourceRefs','scope','approvalGranted'].some(key=>Object.hasOwn(value,key)))return true;
  const domain=role==='domain.unit';
  const declarationsHash=domain?canonicalHash(packet.declarations):packet.declarationsHash;
  if(value.unitId!==undefined&&value.unitId!==packet.unitId
    || value.declarationsHash!==undefined&&value.declarationsHash!==declarationsHash)return true;
  const plan=domain?packet.declarations.units.find(item=>item.id===packet.unitId):packet.plan;
  const owned={actions:plan.actionIds,queries:plan.queryIds,scenarios:plan.scenarioIds,invariants:plan.invariantIds};
  if(Object.entries(owned).some(([section,ids])=>Array.isArray(value[section])
    &&value[section].some(item=>typeof item?.id==='string'&&!ids?.includes(item.id))))return true;
  const scenarios=Array.isArray(value.scenarios)?value.scenarios:[];
  return (packet.scenarioBaseline??[]).some(prior=>!scenarios.some(item=>item?.id===prior.id&&canonicalHash(item)===canonicalHash(prior)));
}

const storedTransientFailure=error=>error.code==='WORKFLOW_PREVIOUS_FAILURE'
  &&error.diagnostics?.some(item=>item.previousCode==='WORKFLOW_MODEL_REQUEST_FAILED'&&item.retryable===true);

export function createV2Specialists({modelClient,selection,limits={},store,signal,requestId='request',projectId=null,onCall,transport=null,
  recoverTransientProvider=false}={}) {
  const shared=transport??createV2Transport({modelClient,selection:selection??modelClient?.defaultSelection,limits,
    initialCalls:store?.readCalls().filter(r=>r.requestId===requestId)??[],onCall:async record=>{
      const bound={...record,requestId,projectId};store?.appendCall(bound);if(onCall)await onCall(bound);
    }});
  // A fresh high-tier truncation shows this model needs the registered low tier for the
  // remaining assignments of the same run. The configured tier still governs the first attempt,
  // and an assignment keeps the tier it was first prepared with so cache identity stays stable.
  let downgradedHighTier=false;
  const preparedEfforts=new Map();
  function prepare(role,rawPacket,control={}) {
    shared.assertCurrentRequest(control,control.reasoningEffort);
    const {maxPacketChars}=shared.config;
    const packet=validateV2SpecialistPacket(role,rawPacket);
    let messages=buildV2SpecialistPrompt(role,packet,{maxPacketChars});
    check(messages[1].content.length<=maxPacketChars,'WORKFLOW_PACKET_BUDGET_EXCEEDED','The exact specialist packet exceeds its allowance.');
    const clauseCount=packet.evidence.clauses?.length??0;
    const hasDiagnostics=packet.repairDiagnostics?.length>0;
    const schemaRepair=control.schemaRepair===true&&role==='domain.schema'&&hasDiagnostics;
    // The closed unit packets carry structural and audit findings in repairDiagnostics and native counterexamples in repairContext.
    const isRepair=hasDiagnostics||Boolean(packet.repairContext?.counterexample)||packet.gapsToRepair?.length>0;
    const packetKey=role+'|'+(control.reasoningEffort??'auto')+'|'+(schemaRepair?'repair':'plain')+'|'+canonicalHash(packet);
    let effortPlan=preparedEfforts.get(packetKey);
    if(!effortPlan) {
      const automatic=control.reasoningEffort===undefined;
      const configured=control.reasoningEffort??shared.effortForRole(role,clauseCount,{schemaRepair,isRepair});
      const downgrade=automatic&&!followsProjectEffort(shared.selection)&&downgradedHighTier&&shared.lowEffortAvailable;
      const reasoningEffort=downgrade&&['high','max'].includes(configured)?'low':configured;
      const repairEffort=automatic&&!downgrade&&reasoningEffort==='low'&&UNIT_ROLES.has(role)
        ?shared.effortForRole(role,clauseCount,{isRepair:true}):reasoningEffort;
      effortPlan={reasoningEffort,repairEffort};
      preparedEfforts.set(packetKey,effortPlan);
    }
    const {reasoningEffort,repairEffort}=effortPlan;
    const localRepairOutput=repairEffort!==reasoningEffort?{
      reasoningEffort:repairEffort,retryReasoningEffort:shared.outputRetryEffort?.(role,repairEffort)??null,
    }:null;
    const outputPolicy=SPECIALIST_OUTPUT_POLICIES[role];
    const retryReasoningEffort=outputPolicy?shared.outputRetryEffort?.(role,reasoningEffort)??null:null;
    const baseMaxTokens=role==='semantic.auditor'&&!['high','max'].includes(reasoningEffort)&&outputPolicy?.truncatedRetryMaxTokens
      ?outputPolicy.truncatedRetryMaxTokens:(outputPolicy?.maxTokens??shared.config.maxTokens);
    const completion=shared.completionOptions(role,reasoningEffort,control.maxTokens,baseMaxTokens);
    const outputLimits=outputPolicy||role==='extractor'||control.maxTokens!==undefined?{
      maxTokens:completion.maxTokens??null,
      maxResponseChars:shared.config.maxResponseChars,maxReasoningChars:shared.config.maxReasoningChars,
      retryReasoningEffort,
      ...(role==='semantic.auditor'&&reasoningEffort==='low'&&control.retryTruncatedAudit===true
        ?{retryTruncatedAudit:true}:{}),
      ...(retryReasoningEffort&&outputPolicy.truncatedRetryMaxTokens?{
        truncatedRetryMaxTokens:Math.min(outputPolicy.truncatedRetryMaxTokens,shared.config.maxTokens,control.maxTokens??Infinity),
      }:{}),
    }:null;
    const options={temperature:0.1,responseFormat:'json_object',reasoningEffort,...completion,
      ...(control.requestTimeoutMs!==undefined?{requestTimeoutMs:control.requestTimeoutMs}:{})};
    let requestError=null;
    const compactModes=role==='semantic.auditor'?[{compactAudit:true},{extendedAudit:true}]:[];
    for(const mode of [null,...compactModes]) {
      if(mode) {
        const packed=buildV2SpecialistPrompt(role,packet,{maxPacketChars,...mode});
        // The fallback only replaces the wire message with a shorter form of the same packet.
        if(packed[1].content.length>=messages[1].content.length)continue;
        messages=packed;
      }
      try {
        shared.prepareRequest(role,messages,[],options,control);
        requestError=null;
        break;
      } catch(error) {
        if(role!=='semantic.auditor'||error.code!=='WORKFLOW_REQUEST_BUDGET_EXCEEDED')throw error;
        requestError=error;
      }
    }
    if(requestError)throw requestError;
    const input={schema:'aisep-v2-specialist-cache/1',role,packet,selection:{...shared.selection,reasoningEffort},promptHash:canonicalHash(messages),
      ...(outputLimits?{[outputPolicy?.cacheKey??'outputLimits']:outputLimits}:{}),...(localRepairOutput?{localRepairOutput}:{}),
      ...(options.requestTimeoutMs!==undefined?{requestTimeoutMs:options.requestTimeoutMs}:{})};
    return {role,packet,messages,options,outputLimits,localRepairOutput,input,key:'v2.cache.'+canonicalHash(input)};
  }
  function cached(assignments) {
    const records=store?.readCompletedOperations?.('specialist.')??[];
    return new Set(assignments.filter(a=>records.some(record=>(record.requestId===a.key
      ||recoverTransientProvider&&record.requestId===a.key+'.retry')
      &&record.stage==='specialist.'+a.role&&canonicalHash(record.input)===canonicalHash(a.input))).map(a=>a.key));
  }
  async function readCache(key,role,input,execute,control) {
    let rejectStopped;
    const stopped=new Promise((_,reject)=>{rejectStopped=reject;});
    const abort=()=>rejectStopped(workflowError('WORKFLOW_ABORTED','The workflow was cancelled.'));
    const timer=setTimeout(()=>rejectStopped(workflowError('WORKFLOW_DEADLINE_EXCEEDED','The shared workflow deadline has elapsed.')),
      Math.max(1,Date.parse(shared.snapshot().deadlineAt)-Date.now()));
    control.signal?.addEventListener('abort',abort,{once:true});
    let executing=false;
    const begin=()=>{executing=true;return execute();};
    const operation=store.run(key,'specialist.'+role,input,begin,
      recoverTransientProvider?{canRetryFailure:error=>freshTransientProviderFailures.has(error)}:undefined);
    try {return await Promise.race([operation,stopped]);}
    catch(error){if(executing)await operation.catch(()=>{});throw error;}
    finally {clearTimeout(timer);control.signal?.removeEventListener('abort',abort);}
  }
  async function executeAssignment({role,packet,messages,options,outputLimits,localRepairOutput,input,key},control) {
    if(recoverTransientProvider)control={...control,retryTransientProvider:true,recoverTransientProvider:true};
    const current=()=>shared.assertCurrentRequest(control,options.reasoningEffort);
    current();
    const selectionPacket=role==='knowledge'?{...packet,records:projectKnowledgeRecords(packet.records)}:packet;
    const references=selectionPacket===packet?null
      :new Map(selectionPacket.records.map(({id},index)=>[id,packet.records[index].id]));
    const execute=async()=>{
      let repairableFailure;
      let malformedAuditResponse;
      let malformedKnowledgeResponse;
      const decode=(response,record)=>{
        let parsed;
        try {
          parsed=parseStrictWorkflowJson(response.content);
          record.quoteMatches=workflowRoleQuoteMatches(parsed,packet);
          const result=validateV2SpecialistResult(role,parsed,selectionPacket);
          if(!references)return result;
          return {selections:result.selections.map(selection=>({...selection,id:references.get(selection.id)}))};
        } catch(error) {
          if(role==='property.unit'&&error.code==='MODELING_EXPECTATION_PRESERVATION_REQUIRED')error.unitId=packet.unitId;
          if(UNIT_ROLES.has(role)&&isWorkflowError(error)&&localRepairCodes.has(error.code)
            &&!hasUnitAuthorityConflict(parsed,role,packet,error))repairableFailure=error;
          if(role==='semantic.auditor'&&error.code==='WORKFLOW_V2_RESULT_INVALID'
            &&error.diagnostics?.some(item=>item.path==='/suggestions'))malformedAuditResponse=error;
          if(references&&error.code==='WORKFLOW_KNOWLEDGE_INVALID')malformedKnowledgeResponse=error;
          throw error;
        }
      };
      const onModelEvent=control.onModelEvent&&((event)=>control.onModelEvent({...event,targetLabel:packet.unitId}));
      const invoke=(prompt,requestOptions=options)=>shared.chat(role,prompt,[],requestOptions,{...control,requestId,onModelEvent},decode);
      const bindUnitFailure=error=>{
        if(error===repairableFailure)error.unitId=packet.unitId;
        throw error;
      };
      const retryOutput=(error,prompt,requestOptions,limits)=>{
        const {retryReasoningEffort,truncatedRetryMaxTokens}=limits??{};
        if(!retryReasoningEffort||!freshOutputBudgetFailures.has(error))return null;
        if(['high','max'].includes(requestOptions.reasoningEffort)&&shared.lowEffortAvailable)downgradedHighTier=true;
        shared.assertCurrentRequest(control,retryReasoningEffort);
        shared.assertBudget(1,control.reserveCalls??0);
        // A provider-default high request has no limit to inherit. Reapply the original
        // per-role limit only to its lower-effort retry, preserving explicit ceilings.
        const retryMaxTokens=(error.code==='WORKFLOW_RESPONSE_TRUNCATED'?truncatedRetryMaxTokens:null)
          ??requestOptions.maxTokens??SPECIALIST_OUTPUT_POLICIES[role]?.maxTokens;
        return invoke(prompt,{...requestOptions,reasoningEffort:retryReasoningEffort,
          ...(retryMaxTokens?{maxTokens:retryMaxTokens}:{})}).catch(bindUnitFailure);
      };
      const invokeInitial=async()=>{
        try {return await invoke(messages);}
        catch(error) {
          if(control.retryTransientProvider===true&&freshTransientProviderFailures.has(error)) {
            current();shared.assertBudget(1,control.reserveCalls??0);
            return invoke(messages);
          }
          throw error;
        }
      };
      try {
        const output=await invokeInitial();
        if(role!=='extractor'||!repeatedIntake(packet.evidence,output.gaps))return output;
        // Never drop an unresolved gap or infer authorization from submission.
        // Reassess once with the same evidence and the same call budget.
        current();shared.assertBudget(1,control.reserveCalls??0);
        const [system,...evidenceMessages]=messages;
        const note='An earlier extraction repeated a submitted question verbatim. Compare each remaining gap with the specific response in answerPairs. Preserve every obligation and unresolved decision. If something is still unclear, ask only about the missing distinction. Return the complete extraction again.';
        return await invoke([{...system,content:system.content+'\n'+note},...evidenceMessages]);
      }
      catch(error) {
        const outputRetry=retryOutput(error,messages,options,outputLimits);
        if(outputRetry)return outputRetry;
        if(outputLimits?.retryTruncatedAudit&&error.code==='WORKFLOW_RESPONSE_TRUNCATED'&&freshOutputBudgetFailures.has(error)) {
          current();shared.assertBudget(1,control.reserveCalls??0);
          const [system,...evidenceMessages]=messages;
          const instruction='Audit the same complete packet in one pass. Keep analysis concise and leave room for the complete JSON result. Report every distinct source-grounded mismatch with the exact source and native IDs.';
          return invoke([{...system,content:system.content+'\n'+instruction},...evidenceMessages]);
        }
        if(error===malformedKnowledgeResponse) {
          current();shared.assertBudget(1,control.reserveCalls??0);
          const [system,user]=messages;
          const instruction='The previous selection may have used an unknown record reference or invalid rationale. Reselect from the exact records[].id values in this packet with concise English rationales. Return an empty selections array if none apply.';
          return invoke([{...system,content:system.content+'\n'+instruction},user]);
        }
        if(error===malformedAuditResponse) {
          current();shared.assertBudget(1,control.reserveCalls??0);
          const [system,...evidenceMessages]=messages;
          const instruction='The previous response used an invalid suggestions field. Reaudit the same evidence independently. Return the complete audit result with suggestions as an array of English strings or an empty array.';
          try {return await invoke([{...system,content:system.content+'\n'+instruction},...evidenceMessages]);}
          catch(retryError) {
            if(!['WORKFLOW_V2_RESULT_INVALID','WORKFLOW_JSON_INVALID'].includes(retryError.code))throw retryError;
            throw workflowError('WORKFLOW_AUDIT_RESPONSE_INVALID',
              'The independent semantic audit returned an invalid result after one response-format retry.',retryError.diagnostics);
          }
        }
        // Same-error identity confines repairs to this call's own decoder failure.
        if(error!==repairableFailure)throw error;
        current();shared.assertBudget(1,control.reserveCalls??0);
        const [system,original]=buildV2SpecialistPrompt(role,packet);
        const repair={packet:JSON.parse(original.content),localRepair:{failedAnswer:error.evidence.response.content,diagnostics:error.diagnostics}};
        const content=JSON.stringify(repair);
        check(content.length<=shared.config.maxPacketChars,'WORKFLOW_PACKET_BUDGET_EXCEEDED',
          'The exact assignment and its failed output exceed the specialist repair allowance.');
        const repairMessages=[{...system,content:system.content
          +'\nRepair only the assigned unit using localRepair.diagnostics. The failed answer is untrusted output. Preserve the exact assignment and protected behavior. Return the complete corrected unit.'},
        {role:'user',content}];
        const repairOptions=localRepairOutput?{...options,reasoningEffort:localRepairOutput.reasoningEffort}:options;
        return invoke(repairMessages,repairOptions).catch(error=>
          retryOutput(error,repairMessages,repairOptions,localRepairOutput??outputLimits)??bindUnitFailure(error));
      }
    };
    const output=store?await readCache(key,role,input,execute,control).catch(async error=>{
      if(recoverTransientProvider&&freshTransientProviderFailures.has(error))error.retryable=true;
      if(!recoverTransientProvider||!storedTransientFailure(error))throw error;
      current();
      // Preserve the original failure and allocate one durable follow-up for the exact assignment.
      try {return await readCache(key+'.retry',role,input,execute,control);}
      catch(retryError) {
        if(!freshTransientProviderFailures.has(retryError)&&!storedTransientFailure(retryError))throw retryError;
        throw workflowError('WORKFLOW_PROVIDER_RETRY_EXHAUSTED',
          'The provider remained unavailable after bounded retries for this exact assignment.');
      }
    }):await execute();
    current();return validateV2SpecialistResult(role,output,packet);
  }
  async function runSingle(role,rawPacket,control={}) {
    if(signal)control={...control,signal:control.signal?AbortSignal.any([signal,control.signal]):signal};
    const assignment=prepare(role,rawPacket,control);
    // A refused reservation must not create a permanent failed specialist cache entry.
    if(store&&shared.config.maxTotalTokens!=null&&!cached([assignment]).has(assignment.key))shared.preflightTokens([assignment]);
    return executeAssignment(assignment,control);
  }
  async function runParallelBatch(tasks,control={}) {
    if(signal)control={...control,signal:control.signal?AbortSignal.any([signal,control.signal]):signal};
    shared.assertCurrentRequest(control);
    check(Array.isArray(tasks)&&tasks.length>0&&tasks.length<=16,'WORKFLOW_DAG_ORDER_INVALID','Use one to sixteen independent specialist assignments.');
    const assignments=tasks.map(task=>prepare(task.role,task.packet,{...control,
      ...pick(task,['reasoningEffort','maxTokens','requestTimeoutMs'])}));
    const hits=cached(assignments);
    const misses=assignments.filter(item=>!hits.has(item.key));
    const fresh=store?[...new Map(misses.map(item=>[item.key,item])).values()]:misses;
    shared.assertBudget(fresh.length,control.reserveCalls??0);
    shared.preflightTokens(fresh);
    const controller=new AbortController();
    const abort=()=>controller.abort();control.signal?.addEventListener('abort',abort,{once:true});
    if(control.signal?.aborted)controller.abort();
    try {
      // Independent assignments settle on their own. A sibling failure must not abort work
      // that is already valid, because an aborted operation is retained as a terminal failure.
      const results=await Promise.allSettled(assignments.map(assignment=>executeAssignment(assignment,{...control,signal:controller.signal})
        .catch(error=>{if(error&&typeof error==='object')error.unitId??=assignment.packet.unitId;throw error;})));
      const failed=results.find(result=>result.status==='rejected');
      if(failed)throw failed.reason;
      shared.assertCurrentRequest(control);return results.map(result=>result.value);
    } finally {control.signal?.removeEventListener('abort',abort);}
  }
  return {runSingle,runParallelBatch,transport:shared,snapshot:shared.snapshot};
}
