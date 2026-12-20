import {questionLimit,selectGaps,withSuggestion} from '../../../hci/question-round.mjs';
import {practiceContext,resolvePractice} from '../../../../../knowledge/practices.mjs';
import {canonicalHash} from '../../../../identity-core.mjs';
import {compileDraft} from '../../../drafting/draft-compiler.mjs';
import {splitInputClauses} from '../../../drafting/draft-schema.mjs';
import {validateNewRecurringQuestions} from '../../../hci/recurring-clarification.mjs';
import {trustedSourceMap} from '../../../hci/conversation-sources.mjs';
import {workflowError,jsonClone,parseStrictWorkflowJson} from '../contracts.mjs';
import {MODELING_DECLARATION_MAXIMUMS} from '../../modeling-flat-draft.mjs';
import {resolveValidationPolicy} from '../validation-policy.mjs';
import {KNOWLEDGE_QUESTION_LIMITS} from '../knowledge.mjs';
import {createWorkflowPresentation} from '../presentation.mjs';
import {buildWorkflowKnowledgeContext} from '../packets.mjs';
import {buildClauseDirectory,sliceSourceClauses,bindSourceFragmentContext,readSpecDetails,projectAuditExecutableSpec,indexSpecObjects,
  MAX_EXTRACTION_CLAUSES,projectAdjacentClauseContext} from './context-slices.mjs';
import {projectCompactSpecView,projectNativeResolvedDecisions,isGapCardReady} from './state-board.mjs';
import {assembleSplitWorkflowDraft,applyScopedDomainPatch,preflightSplitDraftSources,
  projectProtectedScenarioShapes,protectedScenarioPaths} from './dsl-assembly.mjs';
import {verifyFormalCandidate,sliceCounterexample,FORMAL_VERIFICATION_RECEIPT_SCHEMA} from './verifier.mjs';
import {assertProtectedDomainActionInputs,hasSuccessfulDefaultActionExpectation,projectNativeDefaultOverrides,scenarioInputTypes} from './contracts-v2.mjs';

const array=value=>Array.isArray(value)?value:[];
const copy=value=>jsonClone(value,'WORKFLOW_CONTEXT_INVALID',10_000_000);
const hash=value=>value==null?null:canonicalHash(value);
const keyed=(previous,next,key)=>[...new Map([...previous,...next].map(item=>[key(item),item])).values()];
const requireThat=(condition,code,message)=>{if(!condition)throw workflowError(code,message);};
const EXTRACTION_INCOMPLETE='WORKFLOW_EXTRACTION_INCOMPLETE';
const SCHEMA_REPAIR_NO_CHANGE='WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE';
const TRAJECTORY_SUCCESS_REQUIRED='WORKFLOW_TRAJECTORY_SUCCESS_REQUIRED';
const WITNESS_PLANNING_FOCUS={code:TRAJECTORY_SUCCESS_REQUIRED,check:'trajectory-expectations',path:'/propertyUnits',
  message:'Keep all protected scenario IDs. Assign a new scenario ID for a source-permitted native-default success with a persistent write. Where completion needs external data, use the first authorized durable action available from the default state. Keep unrelated declarations and behavior plans.'};
const PRIOR_AUDIT_CHECK='previous-semantic-audit';
const SCHEMA_REPAIR_CORRECTION={code:SCHEMA_REPAIR_NO_CHANGE,check:'semantic-audit',
  message:'The prior repair left the declarations and plan unchanged outside draft.notes. Correct the shared declarations and behavior ownership required by the audit findings. Address the cited gaps with native changes that later specialists can implement.'};
const schemaRepairNoChange=()=>workflowError(SCHEMA_REPAIR_NO_CHANGE,'Schema left the declaration and plan unchanged outside draft.notes.');
const schemaAuditChangeHash=({draft:{notes,...declarationDraft},...envelope})=>hash({...envelope,draft:declarationDraft});
const isClosedDisposition=status=>status==='covered'||status==='irrelevant';
const EXTRACTION_CLOSURE_FOCUS='Resolve the pending dispositions for the assigned clauses using adjacentClauseContext only to interpret the assigned words. '
  +'A reference whose meaning is limited to a later condition may be closed without a new current obligation when the source establishes that scope. '
  +'Use only assigned clauses for obligation and decision quotes. Preserve genuine unresolved ambiguity and flag any supported required business gap.';
const EXTRACTION_QUOTE_FOCUS='Correct the reported sourceQuote. Copy a case-sensitive verbatim substring with its original punctuation from within an assigned clause.';
const CHOICE_QUOTE_FOCUS=`${EXTRACTION_QUOTE_FOCUS} Supply choices for the exact assigned gaps and preserve their accepted fields.`;
const EXTRACTION_STATUS_FOCUS='Return one explicit clauseStatuses entry for every assigned clause. The prior answer omitted these entries.';
const isExtractionQuoteFailure=error=>error?.code==='WORKFLOW_V2_RESULT_INVALID'
  &&array(error.diagnostics).some(({path})=>path?.endsWith('/sourceQuote'));
const obligationCollisionId = /^obligation\.collision\.[0-9a-f]{32}\.[0-9a-f]{64}$/u;

function projectRepairDiagnostics(error) {
  const diagnostics = array(error.diagnostics);
  const entries = diagnostics.length ? diagnostics.slice(0, 8) : [{code: error.code, message: error.message}];
  return entries.map(item => {
    const code = typeof item?.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/.test(item.code) ? item.code : error.code;
    const detail = typeof item?.message === 'string' && item.message.trim() ? item.message : error.message;
    const position = code === 'WORKFLOW_JSON_INVALID' ? item?.context?.absolutePosition : null;
    const location = Number.isSafeInteger(position) && position >= 0 ? ` JSON parser position ${position} (UTF-16 offset).` : '';
    const message = detail.slice(0, 500 - location.length) + location;
    return {code, message, ...Object.fromEntries(['path', 'objectId', 'severity', 'check']
      .filter(key => typeof item?.[key] === 'string').map(key => [key, item[key].slice(0, 500)]))};
  });
}

function mergeObligations(previous, proposed, readDirectory) {
  const merged = new Map(previous.map(item => [item.id, item]));
  const proposedIds = new Set(proposed.map(item => item.id));
  const requireUnclaimed = condition => requireThat(condition, 'WORKFLOW_CONTEXT_INVALID',
    'An existing obligation ID is already bound to its exact source-grounded record; use a distinct ID for a different obligation.');
  let directory;
  function spans(item) {
    directory ??= new Map(readDirectory().map(({clauseId, sourceId, start, end}) => [clauseId, {sourceId, start, end}]));
    const ranges = [...item.clauseIds].sort().map(id => directory.get(id));
    requireUnclaimed(ranges.length > 0 && ranges.every(Boolean));
    return ranges;
  }
  const overlaps = (left, right) => left.some(a => right.some(b => a.sourceId === b.sourceId && a.start < b.end && b.start < a.end));

  for (const item of proposed) {
    const existing = merged.get(item.id);
    if (!existing) {
      merged.set(item.id, item);
      continue;
    }
    if (hash(existing) === hash(item)) continue;
    // A previously assigned collision ID is final. Its mnemonic origin can still be retried.
    requireUnclaimed(!obligationCollisionId.test(item.id));
    const ranges = spans(item);
    const prefix = 'obligation.collision.' + hash(item.id).slice(0, 32) + '.';
    const id = prefix + hash(ranges);
    const replacement = {...item, id};
    const occupied = merged.get(id);
    requireUnclaimed(!proposedIds.has(id) && (!occupied || hash(occupied) === hash(replacement)));
    for (const record of merged.values()) {
      if (record === occupied || (record.id !== item.id && !record.id.startsWith(prefix))) continue;
      const acceptedRanges = spans(record);
      // A matching suffix binds this record to its own evidence within the same mnemonic ID family.
      if (record.id === item.id || record.id === prefix + hash(acceptedRanges)) {
        requireUnclaimed(!overlaps(ranges, acceptedRanges));
      }
    }
    if (!occupied) merged.set(id, replacement);
  }
  return [...merged.values()];
}

const string={type:'string',minLength:1,maxLength:128};
const ids={type:'array',items:string,maxItems:128,uniqueItems:true};
const diagnosticText={type:'string',maxLength:500};
const repairDiagnostics={type:'array',minItems:1,maxItems:8,items:{type:'object',properties:{
  code:{type:'string',minLength:1,maxLength:100,pattern:'^[A-Z][A-Z0-9_]*$'},message:{...diagnosticText,minLength:1},
  path:diagnosticText,objectId:diagnosticText,severity:diagnosticText,check:diagnosticText,
},required:['code','message'],additionalProperties:false}};
const unitAssignment={unitId:string,obligationIds:ids,clauseIds:ids,repairDiagnostics,repairCounterexampleId:string,
  auditRepairId:{type:'string',minLength:64,maxLength:64,pattern:'^[a-f0-9]{64}$'}};
const assignment={type:'object',properties:unitAssignment,
  required:['unitId'],additionalProperties:false};
const tool=(name,description,properties={},required=[])=>({type:'function',function:{name,description,
  parameters:{type:'object',properties,required,additionalProperties:false}}});

export {tool as coordinatorTool};

export const COORDINATOR_TOOLS=Object.freeze([
  tool('read_source_clauses','Read exact original UTF-16 source clauses and bound question/answer context.',{clauseIds:ids},['clauseIds']),
  tool('read_spec_details','Inspect exact AST for only the specified native object IDs.',{objectIds:ids},['objectIds']),
  tool('read_verifier_trace','Inspect the exact failing trace and a minimal repair context and any server-bound repair routes.',{counterexampleId:string},['counterexampleId']),
  tool('search_knowledge','Retrieve reference-only business domain guidance; its provenance grants no user authority. Workflow protocol, tool schema and validation errors must be repaired from their diagnostics, not Knowledge searches.',{
    questions:{type:'array',items:{type:'string',maxLength:KNOWLEDGE_QUESTION_LIMITS.chars},maxItems:KNOWLEDGE_QUESTION_LIMITS.count},
    projectKnowledgeIds:ids},['questions']),
  tool('extract_obligations','Extract obligations and directly authored question cards from exact source clauses. Existing obligation IDs are reserved. Supply gapIds to repair answer choices for exact existing gaps; their accepted question records are supplied to Extractor. WORKFLOW_PREVIOUS_FAILURE identifies the exact failed assignment; correct its cause before a materially revised extraction rather than repeating unchanged arguments.',{clauseIds:{...ids,maxItems:MAX_EXTRACTION_CLAUSES},gapIds:{...ids,minItems:1,maxItems:32},focusQuestion:{type:'string',maxLength:4000}},['clauseIds']),
  tool('design_domain_schema','Plan shared declarations and a DAG from the complete obligation ledger. Use empty arguments for initial planning. The server attaches the current structural diagnostics and any matching preflight-rejected proposal. With a current rejected audit, call repair_semantic_audit. Empty arguments can use that same route when the server has assigned Schema repair.',{obligationIds:ids,knowledgeRecordIds:ids,repairDiagnostics:{type:'array',items:{type:'object'},maxItems:256}}),
  tool('model_behavior_units','Model pending independent domain units in parallel. Repair accepted units through a current native verifier route or semantic audit hint. Dependencies must already be accepted; never batch a producer with its consumer. Omit clauseIds to use the assigned plan; a provided list may contain only clause IDs in that plan. Read current modelingPlan for ownership and acceptance. Use a single-unit call for a repair hint. For a native verifier route without a tool field, pass its unitId and repairCounterexampleId alone in units. Copy auditRepairId with repairDiagnostics from an auditRepairHints entry.',{units:{type:'array',items:assignment,minItems:1,maxItems:16}},['units']),
  tool('synthesize_properties','Independently author invariant/scenario units using accepted action signatures and shared declarations. Omit clauseIds to use the assigned plan; a provided list may contain only clause IDs in that plan. For a verifier route naming this tool, pass only its unitId and repairCounterexampleId. Copy the named unit repairDiagnostics. Include auditRepairId from an auditRepairHints entry.',unitAssignment,['unitId']),
  tool('synthesize_property_units','Author multiple pending property units from accepted Domain signatures. Send only their planned IDs in order. Use synthesize_properties for a single unit or scoped repair.',{unitIds:{...ids,minItems:2,maxItems:16}},['unitIds']),
  tool('run_formal_verifier','Assemble and run the server-owned native verification policy. A failure can include verifierRepairRoutes. No caller can weaken this policy.'),
  tool('repair_semantic_audit','Repair the current rejected audit with empty arguments. The server owns the findings, routes missing declarations to Schema, and stages owned unit repairs in dependency order.'),
  tool('audit_semantic_grounding','Check fidelity against the entire source and obligation ledger after native verification. Use empty arguments. The server owns coverage and any bounded response retry.'),
  tool('emit_clarification','Pause for unresolved required business gaps. Select 1–4 exact existing gap IDs with required=true, each with 2–3 options authored by Extractor. Continue modeling when only optional gaps remain.',{gapIds:{...ids,minItems:1,maxItems:questionLimit}},['gapIds']),
  tool('submit_verified_candidate','Submit only the exact candidate bound to passing formal and semantic receipts.'),
  tool('report_blocked','Stop with an explicit incomplete outcome.',{reasonCode:{type:'string',maxLength:100},summary:{type:'string',maxLength:4000}},['reasonCode','summary']),
]);

export function validateCoordinatorToolArguments(args,schema) {
  requireThat(schema,'WORKFLOW_TOOL_INVALID','Unknown Coordinator tool.');
  function validate(value,rule) {
    if(rule.type==='object')return value&&typeof value==='object'&&!Array.isArray(value)
      &&(rule.required??[]).every(k=>Object.hasOwn(value,k))
      &&Object.keys(value).every(k=>rule.additionalProperties!==false||Object.hasOwn(rule.properties??{},k))
      &&Object.entries(value).every(([k,v])=>!rule.properties?.[k]||validate(v,rule.properties[k]));
    if(rule.type==='array')return Array.isArray(value)&&value.length>=(rule.minItems??0)&&value.length<=(rule.maxItems??128)
      &&(!rule.uniqueItems||new Set(value.map(v=>canonicalHash(v))).size===value.length)&&value.every(v=>validate(v,rule.items));
    if(rule.type==='string')return typeof value==='string'&&value.length>=(rule.minLength??0)&&value.length<=(rule.maxLength??4000)
      &&(!rule.pattern||new RegExp(rule.pattern).test(value))&&(!rule.enum||rule.enum.includes(value));
    return false;
  }
  requireThat(validate(args,schema),'WORKFLOW_TOOL_ARGUMENTS_INVALID','Tool arguments must match the closed assigned schema.');
}

/** Only this server-owned dispatcher may mutate the board or authorize a terminal receipt. */
export function createCoordinatorToolDispatcher({stateBoard,specialists,verifier=verifyFormalCandidate,retriever,store,evidence,
  scope=null,beforeSpace=null,validationPolicy,assertCurrent,projectId=null,nativeOptions={},knowledgeInput={},initialArtifacts=null,
  enforceExtractionClosure=false}={}) {
  const immutableEvidence=copy(evidence),originalEvidenceHash=canonicalHash(immutableEvidence);
  const policy=resolveValidationPolicy(validationPolicy),policyHash=canonicalHash(policy);
  const draftInput=nativeOptions.inputText?{inputText:nativeOptions.inputText,sourceBundle:nativeOptions.sourceBundle??null,
    canonicalNarrative:nativeOptions.canonicalNarrative===true}:undefined;
  const supportingFragments=bindSourceFragmentContext(immutableEvidence,nativeOptions.sourceBundle);
  const originalBefore=beforeSpace?structuredClone(beforeSpace):null,originalScope=structuredClone(scope);
  // An answer can have no lexical overlap with a selected view. Preserve that
  // context across clause batches without extending the writable workset or quote spans.
  const currentChanges=originalBefore?immutableEvidence.sources.filter(s=>s.kind==='feedback' &&
    !originalBefore.sources.some(prior=>prior.id===s.id)).map(s=>s.text):[];
  const changeContext=currentChanges.length?{current:currentChanges,priorAnswers:originalBefore.sources
    .filter(s=>s.kind==='user_answer'||(s.kind==='user_stated'&&/^source\.user\.intakeAnswers(?:\.|$)/u.test(s.id))).map(s=>s.text)}:null;
  const artifacts={evidence:immutableEvidence,scope:originalScope,beforeSpace:originalBefore,space:originalBefore?structuredClone(originalBefore):null,
    declarations:null,domainUnits:[],propertyUnits:[],draft:null,extraction:null,knowledge:{records:[],provenance:[]},verification:null,audit:null,
    scenarioBaseline:null,terminal:null,extractionSlices:[],compiledAt:new Date().toISOString(),...(initialArtifacts?copy(initialArtifacts):{})};
  artifacts.knowledge=buildWorkflowKnowledgeContext(practiceContext(knowledgeInput,artifacts.knowledge));
  const workingHash=originalBefore?canonicalHash(originalBefore):null;
  const repairHints=new Map();
  const auditRepairHints=new Map();
  const schemaRecoveryAttempts=new Set();
  const contextualExtractionAttempts=new Set();
  const contextualQuoteCorrections=new Map();
  const choiceQuoteCorrections=new Map();
  const missingDispositions=new Map();
  const dispositionRepairAttempts=new Set();
  let auditRepairGeneration=0;
  let auditRepairPlan=null;
  let schemaRebuildGuidance=null;
  let verificationGeneration=0;
  let declarationFailure=null;
  let newWitnessIds=null;
  const repairKey=(tool,unitId)=>tool+':'+unitId;
  const isStructuralFailure=error=>['WORKFLOW_V2_RESULT_INVALID','WORKFLOW_MODELING_FLAT_INVALID','WORKFLOW_JSON_INVALID'].includes(error?.code);
  function requireAssignedDiagnostics(tool,{unitId,repairDiagnostics,auditRepairId}) {
    if(repairDiagnostics===undefined&&auditRepairId===undefined)return;
    const key=repairKey(tool,unitId);
    const digest=hash(repairDiagnostics);
    const hint=repairHints.get(key);
    const auditHint=auditRepairHints.get(key);
    requireThat(auditRepairId===undefined?Boolean(hint&&digest===hint.diagnosticsHash)
      :auditHint?.auditRepairId===auditRepairId&&auditHint.diagnosticsHash===digest,
    'WORKFLOW_CONTEXT_INVALID','Copy the matching server hint and its exact repair diagnostics for this unit.');
  }
  function activeVerifierHintCounterexample(tool,assignment,verification=artifacts.verification) {
    if(assignment?.repairDiagnostics===undefined||assignment?.auditRepairId!==undefined)return null;
    const hint=repairHints.get(repairKey(tool,assignment.unitId));
    if(!hint?.repairCounterexampleId||hash(assignment.repairDiagnostics)!==hint.diagnosticsHash)return null;
    if(!verification||verification!==artifacts.verification)return null;
    return verifierRepairRoutes(verification,hint.repairCounterexampleId)
      .some(route=>route.unitId===assignment.unitId&&(route.tool??'model_behavior_units')===tool)
      ?hint.repairCounterexampleId:null;
  }
  const current=()=>{assertCurrent?.();requireThat(canonicalHash(immutableEvidence)===originalEvidenceHash,
    'WORKFLOW_EVIDENCE_INVALID','Authoritative evidence is immutable.');};
  const board=(method,...args)=>{stateBoard?.[method]?.(...args);};
  let clauseDirectory;
  const directory=()=>clauseDirectory??=buildClauseDirectory(immutableEvidence);
  const allClauseIds=()=>directory().map(c=>c.clauseId);
  const extractionHash=()=>hash({extraction:artifacts.extraction,slices:artifacts.extractionSlices});
  const schemaCandidateHash=()=>hash({workingHash,scope:originalScope,space:artifacts.space,draft:artifacts.draft,
    declarations:artifacts.declarations,domainUnits:artifacts.domainUnits,propertyUnits:artifacts.propertyUnits,
    scenarioBaseline:artifacts.scenarioBaseline});
  function extractionClosure() {
    const statuses=new Map(array(artifacts.extraction?.clauseStatuses).map(({clauseId,status})=>[clauseId,status]));
    const unresolved=allClauseIds().flatMap(clauseId=>{
      const status=statuses.get(clauseId)??'unparsed';
      return isClosedDisposition(status)?[]:[{clauseId,status}];
    });
    const initial=unresolved.filter(({clauseId,status})=>status==='unparsed'&&!missingDispositions.has(clauseId));
    const followUp=unresolved.filter(({clauseId,status})=>status!=='unparsed'&&!contextualExtractionAttempts.has(clauseId)
      &&!missingDispositions.has(clauseId));
    const clauseIds=(initial.length?initial:followUp).slice(0,MAX_EXTRACTION_CLAUSES).map(({clauseId})=>clauseId);
    const activeCorrections=unresolved.map(({clauseId})=>clauseId).filter(id=>contextualQuoteCorrections.has(id));
    const firstFailedAssignment=contextualQuoteCorrections.get(activeCorrections[0]);
    const quoteCorrection=activeCorrections.filter(id=>contextualQuoteCorrections.get(id)===firstFailedAssignment);
    const pendingDispositions=unresolved.map(({clauseId})=>clauseId)
      .filter(id=>missingDispositions.has(id)&&!dispositionRepairAttempts.has(id));
    const firstOmission=missingDispositions.get(pendingDispositions[0]);
    const dispositionRepair=pendingDispositions.filter(id=>missingDispositions.get(id)===firstOmission);
    const suggestedToolCall=quoteCorrection.length?{name:'extract_obligations',arguments:{clauseIds:quoteCorrection,focusQuestion:EXTRACTION_QUOTE_FOCUS}}
      :dispositionRepair.length?{name:'extract_obligations',arguments:{clauseIds:dispositionRepair,focusQuestion:EXTRACTION_STATUS_FOCUS}}
      :clauseIds.length?{name:'extract_obligations',arguments:{clauseIds}}:null;
    return {unresolved,followUp,suggestedToolCall};
  }
  const completeExtraction=()=>extractionClosure().unresolved.length===0;
  function extractionBlockers(unresolved) {
    return unresolved.slice(0,MAX_EXTRACTION_CLAUSES).map(clause=>({code:EXTRACTION_INCOMPLETE,
      message:missingDispositions.has(clause.clauseId)
        ?'The Extractor did not supply an explicit clauseStatuses entry after the assigned repair.'
        :'The Extractor did not close this clause.',...clause}));
  }
  function requiredGapRoute(openGaps) {
    const required=selectGaps(openGaps.filter(gap=>gap.required));
    const missingChoices=required.find(gap=>!gap.cardReady);
    if(missingChoices) {
      const correction=choiceQuoteCorrections.get(missingChoices.id);
      if(correction?.attempted) return {name:'report_blocked',arguments:{reasonCode:EXTRACTION_INCOMPLETE,
        summary:`Required gap ${missingChoices.id} still lacks valid choices after its assigned source quote correction.`}};
      if(correction) return {name:'extract_obligations',arguments:{clauseIds:copy(correction.clauseIds),
        gapIds:copy(correction.gapIds),focusQuestion:CHOICE_QUOTE_FOCUS}};
      const assignment=artifacts.extractionSlices.find(slice=>slice.gapIds.includes(missingChoices.id));
      if(assignment)return {name:'extract_obligations',arguments:{clauseIds:copy(assignment.clauseIds),gapIds:[missingChoices.id]}};
    } else if(required.length) {
      return {name:'emit_clarification',arguments:{gapIds:required.map(gap=>gap.id)}};
    }
    return null;
  }
  function mergeExtraction(result,clauseIds,choiceCorrection) {
    const previous=artifacts.extraction??{};
    const obligations=mergeObligations(array(previous.obligations),result.obligations,directory);
    requireThat(result.clauseStatuses.every(item=>clauseIds.includes(item.clauseId)),
      'WORKFLOW_CONTEXT_INVALID','Extraction status must name a requested clause.');
    const gaps=keyed(array(previous.gaps),result.gaps.map(item=>{
      const prior=array(previous.gaps).find(gap=>gap.id===item.id);
      if(!prior)return item;
      const addOptions=!isGapCardReady(prior,immutableEvidence)&&item.options!==undefined;
      const pendingQuote=choiceQuoteCorrections.get(item.id);
      requireThat(!addOptions||!pendingQuote||pendingQuote===choiceCorrection,EXTRACTION_INCOMPLETE,
        'Supply choices only through the exact assigned source quote correction.');
      requireThat(!addOptions||['question','reason','kind'].every(key=>prior[key]===item[key]),
        'WORKFLOW_CONTEXT_INVALID','Adding answer choices must preserve the exact existing gap question, reason and kind.');
      return {...prior,...(addOptions?{options:copy(item.options),...(item.suggestion?{suggestion:item.suggestion}:{}),...(item.zhCN?{zhCN:copy(item.zhCN)}:{})}:{}),required:prior.required||item.required};
    }),item=>item.id);
    // Within immutable evidence a required gap cannot silently disappear or be weakened.
    // A changed answer transcript starts a new extraction context.
    return {obligations,gaps,
      knowledgeQuestions:[...new Set([...array(previous.knowledgeQuestions),...result.knowledgeQuestions])],
      decisions:keyed(array(previous.decisions),result.decisions,item=>hash(item)),
      clauseStatuses:keyed(array(previous.clauseStatuses),result.clauseStatuses,item=>item.clauseId)};
  }
  const obligations=(requested)=>{
    const available=array(artifacts.extraction?.obligations);
    if(requested===undefined)return copy(available);
    requireThat(requested.every(id=>available.some(o=>o.id===id)),'WORKFLOW_CONTEXT_INVALID','Unknown obligation ID.');
    return copy(available.filter(o=>requested.includes(o.id)));
  };
  const sourceSlice=clauseIds=>sliceSourceClauses(immutableEvidence,clauseIds??allClauseIds());
  const compact=(domainUnits=artifacts.domainUnits)=>projectCompactSpecView({space:artifacts.space,draft:artifacts.draft,
    declarations:artifacts.declarations,units:[...domainUnits,...artifacts.propertyUnits]});
  const clearAuditRepairs=()=>{auditRepairPlan=null;auditRepairHints.clear();};
  const auditRepairRoute=()=>auditRepairPlan?{name:'repair_semantic_audit',arguments:{}}:null;
  const invalidate=()=>{
    verificationGeneration++;
    artifacts.verification=null;artifacts.audit=null;artifacts.terminal=null;
    for(const [key,hint] of repairHints.entries())if(hint?.repairCounterexampleId)repairHints.delete(key);
    clearAuditRepairs();board('clearAuditRepairHints');board('clearVerifierRepairRoutes');
  };
  function assignAuditRepairs(receipt) {
    clearAuditRepairs();
    if(receipt.ok||!artifacts.declarations)return [];
    const index=indexSpecObjects({space:artifacts.space,draft:artifacts.draft,declarations:artifacts.declarations,
      units:[...artifacts.domainUnits,...artifacts.propertyUnits]});
    const owners=new Map([
      ...artifacts.domainUnits.map(unit=>[unit.unitId,'model_behavior_units']),
      ...artifacts.propertyUnits.map(unit=>[unit.unitId,'synthesize_properties']),
    ]);
    const byUnit=new Map();
    let needsSchema=false;
    for(const {code,message,objectIds,repairScope} of receipt.findings) {
      const routed=new Set();
      for(const objectId of objectIds) {
        const unitId=index.get(objectId)?.unitId;
        if(!owners.has(unitId)||routed.has(unitId))continue;
        routed.add(unitId);
        const diagnostics=byUnit.get(unitId)??[];
        diagnostics.push({code,message,objectId,check:'semantic-audit'});
        byUnit.set(unitId,diagnostics);
      }
      needsSchema ||= repairScope==='schema'||routed.size===0;
    }
    auditRepairPlan={receipt,verification:artifacts.verification,candidateHash:schemaCandidateHash(),byUnit,needsSchema};
    const receiptHash=hash(receipt),generation=++auditRepairGeneration;
    return [...owners].flatMap(([unitId,tool])=>{
      const diagnostics=byUnit.get(unitId)?.slice(0,repairDiagnostics.maxItems)
        .map(item=>({...item,message:item.message.slice(0,diagnosticText.maxLength)}));
      if(!diagnostics)return [];
      const diagnosticsHash=hash(diagnostics);
      const auditRepairId=hash({receiptHash,generation,tool,unitId,diagnosticsHash});
      auditRepairHints.set(repairKey(tool,unitId),{auditRepairId,diagnosticsHash});
      return [{tool,unitId,auditRepairId,repairDiagnostics:diagnostics}];
    });
  }
  const ownedPlans=()=>[...array(artifacts.declarations?.units),...array(artifacts.declarations?.propertyUnits)];
  function buildSchemaRebuildGuidance(receipt,declarations,declarationsHash,ledgerHash) {
    const plans=[...declarations.units,...declarations.propertyUnits];
    const plannedObjects=(plans)=>new Map(plans.flatMap(plan=>['action','query','invariant','scenario'].flatMap(kind=>
      array(plan[kind+'Ids']).map(id=>[id,{kind,unitId:plan.id}]))));
    const previousObjects=plannedObjects(ownedPlans());
    const replacementObjects=plannedObjects(plans);
    const previousIndex=indexSpecObjects({space:artifacts.space,draft:artifacts.draft,declarations:artifacts.declarations,
      units:[...artifacts.domainUnits,...artifacts.propertyUnits]});
    const parentsByChild=new Map();
    for(const {kind,object,unitId} of previousIndex.values()) {
      const children=kind==='action'?object.inputFields:kind==='scenario'?object.steps:[];
      const childKind=kind==='action'?'input':'step';
      for(const {id} of array(children)) {
        const parents=parentsByChild.get(id)??[];
        parents.push({parentId:object.id,unitId,childKind});
        parentsByChild.set(id,parents);
      }
    }
    function replacementOwner(id) {
      const parents=parentsByChild.get(id)??[];
      let objectId=id;
      if(parents.length) {
        // A bare child ID denotes one old action input or scenario step only when its parent is unique.
        if(parents.length!==1||previousObjects.has(id))return;
        const [{parentId,unitId,childKind}]=parents;
        const entry=previousIndex.get(id);
        if(entry?.kind!==childKind||entry.unitId!==unitId)return;
        objectId=parentId;
      }
      const previous=previousObjects.get(objectId), replacement=replacementObjects.get(objectId);
      if(previous&&previous.kind===replacement?.kind)return replacement.unitId;
    }
    const clausesByObligation=new Map(obligations().map(({id,clauseIds})=>[id,clauseIds]));
    const byUnit=new Map();
    for(const finding of receipt.findings) {
      const matches=new Map();
      for(const objectId of finding.objectIds) {
        const unitId=replacementOwner(objectId);
        if(unitId&&!matches.has(unitId))matches.set(unitId,objectId);
      }
      if(!matches.size) {
        const clauses=clausesByObligation.get(finding.obligationId)??[];
        const sourceOwners=plans.filter(plan=>plan.clauseIds.some(id=>clauses.includes(id)));
        if(sourceOwners.length===1)matches.set(sourceOwners[0].id,null);
      }
      for(const [unitId,objectId] of matches) {
        const diagnostics=byUnit.get(unitId)??[];
        diagnostics.push({code:finding.code,check:PRIOR_AUDIT_CHECK,...(objectId?{objectId}:{}),
          message:(`Previous candidate audit finding. Check and resolve it against the revised declarations and current source evidence. ${finding.message}`).slice(0,4000)});
        byUnit.set(unitId,diagnostics);
      }
    }
    return {declarationsHash,ledgerHash,byUnit};
  }
  const schemaRebuildGuidanceIsCurrent=()=>schemaRebuildGuidance
    &&schemaRebuildGuidance.declarationsHash===hash(artifacts.declarations)&&schemaRebuildGuidance.ledgerHash===extractionHash();
  function schemaRebuildDiagnostics(unitId,acceptedUnits) {
    if(!schemaRebuildGuidance?.byUnit.has(unitId)||acceptedUnits.some(unit=>unit.unitId===unitId))return;
    if(schemaRebuildGuidanceIsCurrent())return copy(schemaRebuildGuidance.byUnit.get(unitId));
  }
  function guardSchemaRebuild(packets) {
    if(!packets.some(packet=>packet.repairDiagnostics?.some(({check})=>check===PRIOR_AUDIT_CHECK)))return;
    const guidance=schemaRebuildGuidance;
    return ()=>{
      current();
      requireThat(guidance===schemaRebuildGuidance&&schemaRebuildGuidanceIsCurrent(),
        'WORKFLOW_GUARDRAIL_BLOCKED','The declaration or extraction binding changed while authoring with prior audit guidance.');
    };
  }
  function guardUnitInputs() {
    const {declarations,extraction}=artifacts;
    return ()=>requireThat(artifacts.declarations===declarations&&artifacts.extraction===extraction,
      'WORKFLOW_GUARDRAIL_BLOCKED','The declarations or extraction changed while authoring the unit.');
  }
  const findPlan=(id,kind)=>{
    const plans=kind==='property.unit'?array(artifacts.declarations?.propertyUnits):array(artifacts.declarations?.units);
    const plan=plans.find(p=>p.id===id);requireThat(plan,'WORKFLOW_CONTEXT_INVALID','The requested unit is not in the current declaration plan.');return plan;
  };
  function domainDependencies(plan) {
    const visited=new Set();
    const pending=[...plan.dependsOn];
    while(pending.length) {
      const id=pending.pop();
      if(visited.has(id))continue;
      visited.add(id);
      pending.push(...findPlan(id,'domain.unit').dependsOn);
    }
    return [...visited];
  }
  const unitClauseIds=(plan,selected)=>{
    const planned=array(plan.clauseIds);
    requireThat(selected===undefined||selected.every(id=>planned.includes(id)),'WORKFLOW_CONTEXT_INVALID','A unit may only expand its planned source clauses.');
    return selected??planned;
  };
  function actionSignatures(domainUnits=artifacts.domainUnits) {
    const model=artifacts.space?.base?.model;
    const effective=keyed(array(model?.actions),domainUnits.flatMap(unit=>unit.actions),item=>item.id);
    return effective.map(({id,entityId,inputFields,allowedRoles})=>({id,entityId,allowedRoles:copy(allowedRoles??[]),
      inputFields:array(inputFields).map(field=>({id:field.id,type:field.type??field.valueType?.kind,
        ...(field.name!==undefined?{name:field.name}:{}),
        ...(field.unit!==undefined||field.valueType?.unit!==undefined?{unit:field.unit??field.valueType.unit}:{}),
        ...(field.minimum!==undefined?{minimum:field.minimum}:{})}))}));
  }
  function assertPreserved(nextUnits,nextDraft=null) {
    const baseline=artifacts.scenarioBaseline;if(!baseline)return;
    const scenarios=nextDraft?.scenarios??nextUnits.flatMap(u=>array(u.scenarios));
    const protectedIds=new Set(array(baseline.scenarios).map(s=>s.id));
    const checkIds=nextDraft?protectedIds:new Set(nextUnits.flatMap(unit=>array(artifacts.declarations?.propertyUnits)
      .find(plan=>plan.id===unit.unitId)?.scenarioIds??[]));
    for(const previous of array(baseline.scenarios).filter(item=>checkIds.has(item.id)))requireThat(scenarios.some(s=>s.id===previous.id&&canonicalHash(s)===canonicalHash(previous)),
      'MODELING_EXPECTATION_PRESERVATION_REQUIRED','Preserve every protected scenario, actor, input, initial state and expected outcome; repair the model.');
    if(nextDraft&&baseline.trajectory!==null&&baseline.trajectory!==undefined)requireThat(canonicalHash(nextDraft.trajectory??null)===canonicalHash(baseline.trajectory),
      'MODELING_EXPECTATION_PRESERVATION_REQUIRED','The protected legacy trajectory cannot change during repair.');
    return protectedIds;
  }
  function assemble() {
    if(!artifacts.declarations)return artifacts.space;
    const output=assembleSplitWorkflowDraft({declarations:artifacts.declarations,domainUnits:artifacts.domainUnits,
      propertyUnits:artifacts.propertyUnits,sourceIds:immutableEvidence.sources.map(s=>s.id),draftInput});
    assertPreserved(artifacts.propertyUnits,output.draft);
    const compiled=compileDraft(output.draft,{now:artifacts.compiledAt,
      trustedSources:nativeOptions.sourceBundle?trustedSourceMap(nativeOptions.sourceBundle):null});
    requireThat(compiled.space,'WORKFLOW_VALIDATION_REJECTED','The assembled draft could not compile.');
    if(originalBefore) {
      requireThat(originalScope?.workset,'WORKFLOW_SCOPE_OUTSIDE','A working candidate requires the native writable scope fence.');
      const changed=(before,after)=>array(after).filter(item=>{
        const previous=array(before).find(p=>p.id===item.id);return !previous||canonicalHash(previous)!==canonicalHash(item);
      });
      const domainUpdates={actions:changed(originalBefore.base.model.actions,compiled.space.base.model.actions),
        queries:changed(originalBefore.base.model.queries,compiled.space.base.model.queries)};
      const propertyUpdates={modelConstraints:changed(originalBefore.base.model.constraints,compiled.space.base.model.constraints),
        invariants:changed(originalBefore.constraints,compiled.space.constraints),scenarios:changed(originalBefore.trajectories,compiled.space.trajectories)};
      artifacts.space=applyScopedDomainPatch({beforeSpace:originalBefore,scope:originalScope,domainUpdates,propertyUpdates});
    } else artifacts.space=compiled.space;
    artifacts.draft=output.draft;return artifacts.space;
  }
  function verifierRepairRoutes(verification=artifacts.verification,counterexampleId=null) {
    if(verification?.ok!==false)return [];
    const routes=new Map();
    for(const counterexample of verification.counterexamples) {
      if(counterexampleId!==null&&counterexample.id!==counterexampleId)continue;
      for(const unitId of counterexample.culpritUnitIds) {
        if(routes.has(unitId))continue;
        const assignment={unitId,repairCounterexampleId:counterexample.id};
        const property=artifacts.propertyUnits.find(unit=>unit.unitId===unitId);
        if(property?.invariants.some(invariant=>array(counterexample.violatedConstraintIds).includes(invariant.id))) {
          routes.set(unitId,{tool:'synthesize_properties',...assignment});
        } else if(artifacts.domainUnits.some(unit=>unit.unitId===unitId)) {
          routes.set(unitId,assignment);
        }
      }
    }
    return [...routes.values()];
  }
  function verifierDeclarationRepairRoute() {
    const failure=declarationFailure;
    return failure?.receiptHash&&failure.receiptHash===artifacts.verification?.receiptHash
      &&failure.extractionHash===extractionHash()&&failure.candidateHash===schemaCandidateHash()
      ?{name:'design_domain_schema',arguments:{}}:null;
  }
  function prepareVerifierDeclarationRepair(verification,routes) {
    const baseline=artifacts.scenarioBaseline;
    if(verification.ok||routes.length||originalBefore||originalScope||!artifacts.declarations||!baseline)return null;
    const narrative=verification.diagnostics.filter(item=>item.check==='draft-narrative'&&/^\/clauses(?:\/|$)/u.test(item.path??''));
    const narrativeGap=verification.counterexamples.find(item=>item.diagnostics.some(diagnostic=>
      diagnostic.check==='draft-narrative'&&narrative.some(issue=>issue.path===diagnostic.path)));
    if(narrativeGap) {
      if(!verifierDeclarationRepairRoute())declarationFailure={kind:'narrative',receiptHash:verification.receiptHash,
        extractionHash:extractionHash(),candidateHash:schemaCandidateHash(),proposal:copy(artifacts.declarations),
        diagnostics:projectRepairDiagnostics({diagnostics:narrative.map(item=>({...item,
          path:draftInput?item.path.replace(/^\/clauses/u,'/draft/clauseKinds'):`/draft${item.path}`}))})};
      return narrativeGap;
    }
    if(!policy.requireTrajectoryExpectations||newWitnessIds||baseline.scenarios.length>=MODELING_DECLARATION_MAXIMUMS.scenarios)return null;
    const diagnostic=verification.diagnostics.find(item=>item.code===TRAJECTORY_SUCCESS_REQUIRED&&item.check==='trajectory-expectations');
    if(!diagnostic||verification.diagnostics.some(item=>item.severity==='error'&&item!==diagnostic
      &&!(item.code==='WORKFLOW_REQUIRED_CHECK_UNSATISFIED'&&item.requiredCheck==='trajectory-expectations')))return null;
    const gap=verification.counterexamples.find(item=>item.culpritUnitIds.length===0
      &&item.diagnostics.some(item=>item.code===TRAJECTORY_SUCCESS_REQUIRED&&item.check==='trajectory-expectations'));
    if(!gap)return null;
    if(!verifierDeclarationRepairRoute())declarationFailure={kind:'witness',receiptHash:verification.receiptHash,
      extractionHash:extractionHash(),candidateHash:schemaCandidateHash(),
      proposal:copy(artifacts.declarations),diagnostics:[...projectRepairDiagnostics({diagnostics:[diagnostic]}),WITNESS_PLANNING_FOCUS]};
    return gap;
  }
  function requireVerifierRepair(tool,assignment,verification) {
    requireThat(Boolean(artifacts.verification),'WORKFLOW_CONTEXT_INVALID',
      'The previous verification result was cleared after a model update; call run_formal_verifier before dispatching another repairCounterexampleId.');
    const {unitId,repairCounterexampleId}=assignment;
    const keys=Object.keys(assignment);
    const allowedWithHint=keys.length===3&&assignment.repairDiagnostics!==undefined
      &&activeVerifierHintCounterexample(tool,assignment,verification)===repairCounterexampleId;
    requireThat((keys.length===2||allowedWithHint)&&verification===artifacts.verification
      &&verifierRepairRoutes(verification,repairCounterexampleId).some(route=>route.unitId===unitId
        &&(route.tool??'model_behavior_units')===tool),
    'WORKFLOW_CONTEXT_INVALID','Use a current verifier repair route for its owning unit and tool without additional arguments.');
  }
  function trace(id) {
    const counterexample=artifacts.verification?.counterexamples?.find(t=>t.id===id);
    requireThat(counterexample,'WORKFLOW_CONTEXT_INVALID','Unknown current counterexample ID.');
    return sliceCounterexample({counterexample,draft:artifacts.draft,declarations:artifacts.declarations,
      domainUnits:artifacts.domainUnits,propertyUnits:artifacts.propertyUnits,obligationLedger:array(artifacts.extraction?.obligations),evidence:immutableEvidence});
  }
  function protectedActionInputs(plan) {
    const owned=new Set(plan.actionIds);
    return protectedScenarioPaths(artifacts.scenarioBaseline).flatMap(([scenario,path])=>scenario.steps.flatMap(({actionId,input},index)=>
      owned.has(actionId)?[{actionId,path:`${path}/steps/${index}/input`,inputTypes:scenarioInputTypes(input)}]:[]));
  }
  function assertProtectedDomainUnits(units) {
    for(const unit of units)assertProtectedDomainActionInputs(unit,protectedActionInputs(findPlan(unit.unitId,'domain.unit')));
  }
  function domainPacket(assignment,domainUnits=artifacts.domainUnits) {
    const plan=findPlan(assignment.unitId,'domain.unit');
    for(const dep of array(plan.dependsOn))requireThat(domainUnits.some(u=>u.unitId===dep),
      'WORKFLOW_DAG_ORDER_INVALID','Every dependency must be accepted before dispatching its consumer.');
    const diagnostics=assignment.repairDiagnostics??schemaRebuildDiagnostics(plan.id,domainUnits);
    const protectedInputs=protectedActionInputs(plan);
    const counterexampleId=assignment.repairCounterexampleId??activeVerifierHintCounterexample('model_behavior_units',assignment);
    return {evidence:sourceSlice(unitClauseIds(plan,assignment.clauseIds)),unitId:plan.id,declarations:copy(artifacts.declarations),
      ...(protectedInputs.length?{protectedActionInputs:copy(protectedInputs)}:{}),
      obligations:obligations(assignment.obligationIds),compactSpecView:compact(domainUnits),
      acceptedDependencies:array(plan.dependsOn).map(id=>{
        const unit=domainUnits.find(u=>u.unitId===id);
        return {unitId:id,actions:unit.actions.map(({id,entityId,inputFields,allowedRoles=[]})=>({id,entityId,inputFields,allowedRoles}))};
      }),...(counterexampleId?{repairContext:trace(counterexampleId)}:{}),
      ...(diagnostics?{repairDiagnostics:diagnostics}:{})};
  }
  function pendingWitnessPlans(propertyUnits,nativeDefaultOverrides) {
    if(!policy.requireTrajectoryExpectations||artifacts.scenarioBaseline&&!newWitnessIds)return [];
    const {draft,propertyUnits:plans}=artifacts.declarations;
    const eligible=id=>!newWitnessIds||newWitnessIds.has(id);
    if(propertyUnits.some(unit=>unit.scenarios.some(scenario=>eligible(scenario.id)
      &&hasSuccessfulDefaultActionExpectation(scenario,draft.entities,nativeDefaultOverrides))))return [];
    return plans.filter(plan=>plan.scenarioIds.some(eligible)&&!propertyUnits.some(unit=>unit.unitId===plan.id));
  }
  function propertyPacket(args,domainUnits=artifacts.domainUnits,propertyUnits=artifacts.propertyUnits) {
    const plan=findPlan(args.unitId,'property.unit');
    const draft=artifacts.declarations.draft;
    const ownedIds=new Set([...plan.invariantIds,...plan.scenarioIds]);
    const notes=array(draft.notes);
    const clauseInterpretations=array(draft.clauseKinds??draft.clauses).flatMap(clause=>{
      const objectRefs=[...new Set(array(clause.objectRefs).filter(id=>ownedIds.has(id)))];
      return clause.interpretation?.trim()&&objectRefs.length?[{interpretation:clause.interpretation,objectRefs}]:[];
    });
    const evidence=sourceSlice(unitClauseIds(plan,args.clauseIds));
    const otherProperties=propertyUnits.filter(unit=>unit.unitId!==plan.id);
    const nativeDefaultOverrides=projectNativeDefaultOverrides(draft);
    // The last eligible scenario author supplies the witness before the native verifier runs.
    const pending=pendingWitnessPlans(otherProperties,nativeDefaultOverrides);
    const requireSuccessfulActionExpectation=pending.length===1&&pending[0].id===plan.id;
    const diagnostics=args.repairDiagnostics??schemaRebuildDiagnostics(plan.id,propertyUnits);
    const packet={evidence,unitId:plan.id,declarationsHash:canonicalHash(artifacts.declarations),
      ...(requireSuccessfulActionExpectation?{requireSuccessfulActionExpectation:true,
        ...(Object.keys(nativeDefaultOverrides).length?{nativeDefaultOverrides}:{})}:{}),
      plan:copy(plan),entities:copy(draft.entities),roles:copy(draft.roles??[]),
      actionSignatures:actionSignatures(domainUnits),obligations:obligations(args.obligationIds),
      ...(notes.length||clauseInterpretations.length?{declarationContext:{
        ...(notes.length?{notes:copy(notes)}:{}),...(clauseInterpretations.length?{clauseInterpretations}:{})}}:{}),
      ...(diagnostics?{repairDiagnostics:diagnostics}:{}),
      ...(artifacts.scenarioBaseline?{scenarioBaseline:artifacts.scenarioBaseline.scenarios.filter(s=>plan.scenarioIds.includes(s.id))}:{})};
    const counterexampleId=args.repairCounterexampleId??activeVerifierHintCounterexample('synthesize_properties',args);
    if(counterexampleId) {
      const {counterexample,units}=trace(counterexampleId);
      const {invariants,nodes}=units.find(unit=>unit.unitId===plan.id);
      packet.repairContext={counterexample,invariants,nodes,evidence};
    }
    return packet;
  }
  async function runUnits(tasks,control) {
    return tasks.length===1?[await specialists.runSingle(tasks[0].role,tasks[0].packet,control)]
      :await specialists.runParallelBatch(tasks,control);
  }
  const implementation={
    read_source_clauses:args=>sourceSlice(args.clauseIds),
    read_spec_details:args=>readSpecDetails({space:artifacts.space,draft:artifacts.draft,declarations:artifacts.declarations,
      units:[...artifacts.domainUnits,...artifacts.propertyUnits],objectIds:args.objectIds}),
    read_verifier_trace(args) {
      const detail=trace(args.counterexampleId), routes=verifierRepairRoutes(artifacts.verification,args.counterexampleId);
      return {...detail,...(routes.length?{verifierRepairRoutes:routes}:{})};
    },
    async search_knowledge(args) {
      requireThat(typeof retriever?.retrieve==='function','WORKFLOW_KNOWLEDGE_UNAVAILABLE','A native Knowledge retriever is required.');
      const found=await retriever.retrieve({...knowledgeInput,questions:args.questions,projectKnowledgeIds:args.projectKnowledgeIds??knowledgeInput.projectKnowledgeIds??[],
        limits:{maxRecords:8,maxChars:20000}});current();
      const advice=found.records.length?await specialists.runSingle('knowledge',{evidence:immutableEvidence,records:found.records,questions:args.questions},
        {assertCurrent}):{selections:[]};current();
      const selected=new Set([...advice.selections.map(s=>s.id),...found.records.filter(resolvePractice).map(r=>r.id)]);
      artifacts.knowledge=buildWorkflowKnowledgeContext(practiceContext(knowledgeInput,{...found,records:found.records.filter(r=>selected.has(r.id)),
        provenance:found.provenance.map(p=>({...p,selected:selected.has(p.recordId),rationale:advice.selections.find(s=>s.id===p.recordId)?.rationale??null}))}));
      return {records:artifacts.knowledge.records.map(r=>({id:r.id,version:r.version,charLen:r.text.length,
        excerpt:{start:0,end:Math.min(r.text.length,2000),text:r.text.slice(0,2000)}})),provenance:artifacts.knowledge.provenance};
    },
    async extract_obligations(args) {
      const exhaustedAssignment=enforceExtractionClosure&&args.clauseIds.some(id=>contextualExtractionAttempts.has(id));
      const gapsToRepair=args.gapIds?.map(id=>{
        const gap=array(artifacts.extraction?.gaps).find(item=>item.id===id);
        requireThat(gap,'WORKFLOW_CONTEXT_INVALID','A gap repair must reference an exact existing unresolved gap ID.');
        requireThat(!exhaustedAssignment||gap.required&&!isGapCardReady(gap,immutableEvidence),EXTRACTION_INCOMPLETE,
          'Reassign a clause after its contextual attempt only to supply missing choices for a required gap.');
        const {question,reason,kind,required}=gap;
        return {id,question,reason,kind,required};
      });
      const evidence=sourceSlice(args.clauseIds),supportingSources=supportingFragments(evidence);
      const choiceCorrection=(args.gapIds??[]).map(id=>choiceQuoteCorrections.get(id)).find(Boolean);
      if(choiceCorrection) {
        requireThat(!choiceCorrection.attempted&&hash(args.clauseIds)===hash(choiceCorrection.clauseIds)
          &&hash(args.gapIds)===hash(choiceCorrection.gapIds),EXTRACTION_INCOMPLETE,
          'Use the exact assigned clause IDs and gap IDs for one source quote correction.');
        choiceCorrection.attempted=true;
      }
      let adjacentClauseContext,quoteCorrection=false,dispositionRepair=false;
      if(enforceExtractionClosure&&!gapsToRepair) {
        const closure=extractionClosure();
        const requested=new Set(args.clauseIds);
        if(args.clauseIds.some(id=>missingDispositions.has(id))) {
          const assignment=missingDispositions.get(args.clauseIds[0]);
          dispositionRepair=assignment!==undefined&&args.clauseIds.every(id=>missingDispositions.get(id)===assignment
            &&!dispositionRepairAttempts.has(id));
          requireThat(dispositionRepair,EXTRACTION_INCOMPLETE,'Repair only the missing clauseStatuses from one assignment once.');
          adjacentClauseContext=projectAdjacentClauseContext(immutableEvidence,args.clauseIds);
          for(const id of args.clauseIds) {
            dispositionRepairAttempts.add(id);
            contextualExtractionAttempts.add(id);
          }
        }
        const exhausted=closure.unresolved.filter(({clauseId})=>requested.has(clauseId)&&contextualExtractionAttempts.has(clauseId));
        const followUp=closure.followUp.filter(({clauseId})=>requested.has(clauseId));
        if(!dispositionRepair&&(exhausted.length||followUp.length)) {
          const failedAssignment=contextualQuoteCorrections.get(args.clauseIds[0]);
          quoteCorrection=exhausted.length===requested.size&&failedAssignment!==undefined
            &&args.clauseIds.every(id=>contextualQuoteCorrections.get(id)===failedAssignment);
          requireThat(quoteCorrection||!exhausted.length&&followUp.length===requested.size,EXTRACTION_INCOMPLETE,
            'Assign only clauses eligible for contextual extraction or unresolved clauses eligible for quote correction.');
          adjacentClauseContext=projectAdjacentClauseContext(immutableEvidence,args.clauseIds);
          for(const {clauseId} of followUp)contextualExtractionAttempts.add(clauseId);
          if(quoteCorrection)for(const id of args.clauseIds)contextualQuoteCorrections.delete(id);
        }
      }
      const packet={evidence,compactSpecView:compact(),...(changeContext?{changeContext:copy(changeContext)}:{}),...(nativeOptions.deferredQuestions?.length?{deferredQuestions:nativeOptions.deferredQuestions}:{}),...(supportingSources.length?{supportingSources}:{}),
        existingObligationIds:array(artifacts.extraction?.obligations).map(item=>item.id),
        ...(gapsToRepair?{gapsToRepair}:{}),
        resolvedDecisions:projectNativeResolvedDecisions(originalBefore,stateBoard?.sourceBundleHash??originalEvidenceHash),
        ...(adjacentClauseContext?{adjacentClauseContext,focusQuestion:[EXTRACTION_CLOSURE_FOCUS,
          ...(quoteCorrection?[EXTRACTION_QUOTE_FOCUS]:[]),...(dispositionRepair?[EXTRACTION_STATUS_FOCUS]:[])].join(' ')}
          :choiceCorrection?{focusQuestion:CHOICE_QUOTE_FOCUS}
            :args.focusQuestion&&args.focusQuestion!==CHOICE_QUOTE_FOCUS?{focusQuestion:args.focusQuestion}:{})};
      let result;
      try {
        result=await specialists.runSingle('extractor',packet,{assertCurrent});current();
      } catch(error) {
        if(isExtractionQuoteFailure(error)) {
          if(adjacentClauseContext&&!quoteCorrection&&!dispositionRepair) {
            for(const id of args.clauseIds)contextualQuoteCorrections.set(id,args.clauseIds);
          }
          if(enforceExtractionClosure&&!choiceCorrection&&gapsToRepair?.some(gap=>gap.required
            &&!isGapCardReady(artifacts.extraction.gaps.find(({id})=>id===gap.id),immutableEvidence))) {
            const correction={clauseIds:copy(args.clauseIds),gapIds:copy(args.gapIds),attempted:false};
            for(const id of args.gapIds)choiceQuoteCorrections.set(id,correction);
          }
        }
        throw error;
      }
      artifacts.extraction=mergeExtraction(result,args.clauseIds,choiceCorrection);
      const returnedStatuses=new Set(result.clauseStatuses.map(({clauseId})=>clauseId));
      const closedClauseIds=new Set(artifacts.extraction.clauseStatuses.filter(({status})=>isClosedDisposition(status))
        .map(({clauseId})=>clauseId));
      // Choice repair updates the exact gap and may omit dispositions already held by the board.
      const missingClauseStatuses=enforceExtractionClosure&&!gapsToRepair
        ?args.clauseIds.filter(id=>!closedClauseIds.has(id)&&!returnedStatuses.has(id)):[];
      for(const id of missingClauseStatuses)if(!missingDispositions.has(id))missingDispositions.set(id,args.clauseIds);
      for(const {clauseId,status} of result.clauseStatuses) {
        missingDispositions.delete(clauseId);
        if(isClosedDisposition(status))contextualQuoteCorrections.delete(clauseId);
      }
      artifacts.extractionSlices.push({clauseIds:copy(args.clauseIds),resultHash:hash(result),gapIds:result.gaps.map(item=>item.id)});
      board('applyExtraction',artifacts.extraction);invalidate();
      return {obligations:artifacts.extraction.obligations,gaps:artifacts.extraction.gaps,knowledgeQuestions:artifacts.extraction.knowledgeQuestions,
        ...(missingClauseStatuses.length?{missingClauseStatuses}:{})};
    },
    async design_domain_schema(args,auditRepair) {
      if(!auditRepair&&auditRepairPlan) {
        requireThat(auditRepairPlan.needsSchema,'WORKFLOW_GUARDRAIL_BLOCKED',
          'The current rejected audit assigns unit repairs. Call repair_semantic_audit to use those bound assignments.');
        requireThat(Object.keys(args).length===0,'WORKFLOW_TOOL_ARGUMENTS_INVALID',
          'Use empty arguments to continue the current Schema audit repair. The server supplies its exact findings.');
        return implementation.repair_semantic_audit();
      }
      requireThat(!enforceExtractionClosure||completeExtraction(),EXTRACTION_INCOMPLETE,
        'Finish extracting and dispositioning every source clause before planning shared declarations.');
      const ledger=obligations();
      requireThat((args.obligationIds??[]).every(id=>ledger.some(obligation=>obligation.id===id)),
        'WORKFLOW_CONTEXT_INVALID','Unknown obligation ID.');
      const boundExtractionHash=extractionHash(),boundCandidateHash=schemaCandidateHash();
      if(declarationFailure&&(declarationFailure.extractionHash!==boundExtractionHash||declarationFailure.candidateHash!==boundCandidateHash)) {
        declarationFailure=null;
      }
      const verifierRepair=verifierDeclarationRepairRoute()?declarationFailure:null;
      if(verifierRepair)requireThat(Object.keys(args).length===0,'WORKFLOW_TOOL_ARGUMENTS_INVALID',
        'Use empty arguments for the current Schema repair. The server supplies its verifier diagnostics.');
      const diagnostics=auditRepair?[...args.repairDiagnostics,...array(declarationFailure?.diagnostics)]
        :declarationFailure?.diagnostics??args.repairDiagnostics??[];
      const proposal=declarationFailure?.proposal??(auditRepair?artifacts.declarations:null);
      const binding={extractionHash:boundExtractionHash,candidateHash:boundCandidateHash};
      let result;
      try {
        const protectedScenarios=projectProtectedScenarioShapes(artifacts.scenarioBaseline);
        const packet={evidence:immutableEvidence,obligations:ledger,compactSpecView:compact(),
          knowledge:artifacts.knowledge,repairDiagnostics:diagnostics,
          ...(proposal?{declarationProposal:proposal}:{}),
          ...(protectedScenarios.length?{protectedScenarios}:{}),
          ...(draftInput?{transcriptClauses:splitInputClauses(draftInput.inputText).map(({text})=>text)}:{})};
        if(auditRepair) [result]=await specialists.runParallelBatch([{role:'domain.schema',packet}],auditRepair);
        else result=await specialists.runSingle('domain.schema',packet,{assertCurrent,...(declarationFailure?{schemaRepair:true}:{})});
      } catch(error) {
        auditRepair?.assertCurrent();
        if(extractionHash()===boundExtractionHash&&schemaCandidateHash()===boundCandidateHash&&isStructuralFailure(error)) {
          declarationFailure={...verifierRepair,...binding,diagnostics:[...array(verifierRepair?.diagnostics),...projectRepairDiagnostics(error)]};
        }
        throw error;
      }
      current();
      requireThat(extractionHash()===boundExtractionHash,'WORKFLOW_CONTEXT_INVALID',
        'The obligation ledger changed while shared declarations were being planned.');
      requireThat(schemaCandidateHash()===boundCandidateHash,'WORKFLOW_CONTEXT_INVALID',
        'The working candidate changed while shared declarations were being planned.');
      let witnessIds=null;
      try {
        preflightSplitDraftSources(result,draftInput,{
          requireDefaultWorld:policy.requireTrajectoryExpectations&&!originalBefore&&!originalScope,scenarioBaseline:artifacts.scenarioBaseline});
        if(artifacts.scenarioBaseline) {
          const planned=new Set(result.propertyUnits.flatMap(unit=>unit.scenarioIds));
          const code='MODELING_EXPECTATION_PRESERVATION_REQUIRED';
          const missing=artifacts.scenarioBaseline.scenarios.flatMap(({id},index)=>planned.has(id)?[]:[{
            code,objectId:id,path:`/scenarios/${index}/id`,message:`Keep protected scenario ${id} in the replacement Property plan.`,
          }]);
          if(missing.length)throw workflowError(code,'Keep every protected scenario ID in the replacement plan.',missing);
          if(verifierRepair?.kind==='witness') {
            const protectedIds=new Set(artifacts.scenarioBaseline.scenarios.map(scenario=>scenario.id));
            witnessIds=new Set([...planned].filter(id=>!protectedIds.has(id)));
            requireThat(witnessIds.size,'WORKFLOW_V2_RESULT_INVALID',WITNESS_PLANNING_FOCUS.message);
          }
        }
      } catch(error) {
        if(isStructuralFailure(error)||error.code==='MODELING_EXPECTATION_PRESERVATION_REQUIRED') {
          declarationFailure={...verifierRepair,...binding,
            diagnostics:[...array(verifierRepair?.diagnostics),...array(error.diagnostics)],proposal:copy(result)};
        }
        throw error;
      }
      auditRepair?.assertCurrent();
      const declarationsHash=canonicalHash(result);
      const changed=hash(artifacts.declarations)!==declarationsHash;
      if(auditRepair&&(!changed||schemaAuditChangeHash(artifacts.declarations)===schemaAuditChangeHash(result)))return null;
      if(changed) {
        schemaRebuildGuidance=auditRepair
          ?buildSchemaRebuildGuidance(auditRepairPlan.receipt,result,declarationsHash,boundExtractionHash):null;
        if(witnessIds)newWitnessIds=witnessIds;
        artifacts.declarations=result;artifacts.domainUnits=[];artifacts.propertyUnits=[];artifacts.draft=null;
        artifacts.space=originalBefore?copy(originalBefore):null;repairHints.clear();invalidate();
      }
      declarationFailure=null;
      board('applyDeclarations',result);return {declarationsHash,units:result.units,propertyUnits:result.propertyUnits,compactSpecView:compact()};
    },
    async model_behavior_units(args) {
      requireThat(args.units.length===1||!args.units.some(unit=>unit.repairDiagnostics),
        'WORKFLOW_TOOL_ARGUMENTS_INVALID','Assign repair diagnostics to a single domain unit.');
      const assigned=new Set(args.units.map(u=>u.unitId));
      requireThat(assigned.size===args.units.length,'WORKFLOW_DAG_ORDER_INVALID','A batch must contain distinct units.');
      const verifierRepairs=args.units.filter(unit=>unit.repairCounterexampleId!==undefined);
      requireThat(!verifierRepairs.length||verifierRepairs.length===args.units.length,
        'WORKFLOW_TOOL_ARGUMENTS_INVALID','Queue verifier repair routes without pending units.');
      const verification=artifacts.verification;
      for(const assignment of args.units) {
        if(assignment.repairCounterexampleId!==undefined)requireVerifierRepair('model_behavior_units',assignment,verification);
        else requireAssignedDiagnostics('model_behavior_units',assignment);
        const plan=findPlan(assignment.unitId,'domain.unit');
        requireThat(assigned.size===1||!domainDependencies(plan).some(id=>assigned.has(id)),
          'WORKFLOW_DAG_ORDER_INVALID','A dependency and its consumer cannot run in the same parallel batch.');
      }
      const isVerifierHintRepair=unit=>unit.repairCounterexampleId===undefined&&unit.auditRepairId===undefined
        &&Boolean(activeVerifierHintCounterexample('model_behavior_units',unit,verification));
      const verifierHintRepairs=args.units.filter(isVerifierHintRepair);
      const pending=args.units.filter(unit=>unit.repairCounterexampleId===undefined&&unit.auditRepairId===undefined&&!isVerifierHintRepair(unit));
      const assertPending=()=>requireThat(pending.every(({unitId})=>!artifacts.domainUnits.some(unit=>unit.unitId===unitId)),
        'WORKFLOW_CONTEXT_INVALID','An accepted domain unit requires a current native verifier route or semantic audit hint for replacement.');
      assertPending();
      const assertUnitInputs=guardUnitInputs();
      const dependencyIds=new Set(args.units.flatMap(({unitId})=>domainDependencies(findPlan(unitId,'domain.unit'))));
      const dependencies=artifacts.domainUnits.filter(unit=>dependencyIds.has(unit.unitId));
      const tasks=args.units.map(assignment=>{
        const packet=domainPacket(assignment);
        if(assignment.auditRepairId!==undefined) {
          const previous=artifacts.domainUnits.find(unit=>unit.unitId===assignment.unitId);
          packet.unitProposal=copy(previous);
        }
        return {role:'domain.unit',packet};
      });
      const assertRebuildCurrent=guardSchemaRebuild(tasks.map(({packet})=>packet));
      const results=await runUnits(tasks,{assertCurrent:assertRebuildCurrent??assertCurrent});
      (assertRebuildCurrent??current)();
      for(const assignment of verifierRepairs)requireVerifierRepair('model_behavior_units',assignment,verification);
      for(const assignment of verifierHintRepairs)requireThat(Boolean(activeVerifierHintCounterexample('model_behavior_units',assignment,verification)),
        'WORKFLOW_CONTEXT_INVALID','Use a current verifier repair route for its owning unit and tool without additional arguments.');
      for(const assignment of args.units)if(assignment.auditRepairId)requireAssignedDiagnostics('model_behavior_units',assignment);
      assertPending();
      assertUnitInputs();
      requireThat(dependencies.every(unit=>artifacts.domainUnits.includes(unit)),
        'WORKFLOW_GUARDRAIL_BLOCKED','A required dependency changed while authoring the domain unit.');
      assertProtectedDomainUnits(results);
      const next=artifacts.domainUnits.filter(u=>!results.some(n=>n.unitId===u.unitId)).concat(results);
      artifacts.domainUnits=next;invalidate();
      for(const result of results) {
        repairHints.delete(repairKey('model_behavior_units',result.unitId));
        board('applyUnit',result,{obligationIds:obligations(args.units.find(a=>a.unitId===result.unitId)?.obligationIds).map(o=>o.id)});
      }
      return {acceptedUnitIds:results.map(r=>r.unitId),compactSpecView:compact()};
    },
    async synthesize_properties(args) {
      const verification=artifacts.verification;
      const isVerifierRepair=args.repairCounterexampleId!==undefined;
      const isVerifierHintRepair=!isVerifierRepair&&Boolean(activeVerifierHintCounterexample('synthesize_properties',args,verification));
      if(isVerifierRepair)requireVerifierRepair('synthesize_properties',args,verification);
      else requireAssignedDiagnostics('synthesize_properties',args);
      const assertUnitInputs=guardUnitInputs();
      const previous=artifacts.propertyUnits.find(unit=>unit.unitId===args.unitId);
      const packet=propertyPacket(args);
      const boundActions=hash(packet.actionSignatures);
      const assertRebuildCurrent=guardSchemaRebuild([packet]);
      const result=await specialists.runSingle('property.unit',packet,{assertCurrent:assertRebuildCurrent??assertCurrent});
      (assertRebuildCurrent??current)();
      if(isVerifierRepair)requireVerifierRepair('synthesize_properties',args,verification);
      if(isVerifierHintRepair)requireThat(Boolean(activeVerifierHintCounterexample('synthesize_properties',args,verification)),
        'WORKFLOW_CONTEXT_INVALID','Use a current verifier repair route for its owning unit and tool without additional arguments.');
      if(args.auditRepairId)requireAssignedDiagnostics('synthesize_properties',args);
      assertUnitInputs();
      requireThat(artifacts.propertyUnits.find(unit=>unit.unitId===args.unitId)===previous
        &&hash(actionSignatures())===boundActions,'WORKFLOW_GUARDRAIL_BLOCKED',
        'The property unit or its action signatures changed while authoring the unit.');
      const next=artifacts.propertyUnits.filter(u=>u.unitId!==result.unitId).concat([result]);assertPreserved(next);
      artifacts.propertyUnits=next;repairHints.delete(repairKey('synthesize_properties',result.unitId));invalidate();board('applyProperties',result,{obligationIds:obligations(args.obligationIds).map(o=>o.id)});
      return {acceptedUnitIds:[result.unitId],compactSpecView:compact()};
    },
    async synthesize_property_units({unitIds}) {
      const domainUnits=artifacts.domainUnits,previous=artifacts.propertyUnits;
      requireThat(artifacts.declarations?.units.every(plan=>domainUnits.some(unit=>unit.unitId===plan.id)),
        'WORKFLOW_DAG_ORDER_INVALID','Accept every planned domain unit before batching property authors.');
      const plans=unitIds.map(id=>findPlan(id,'property.unit'));
      requireThat(plans.every(plan=>!previous.some(unit=>unit.unitId===plan.id)),
        'WORKFLOW_CONTEXT_INVALID','A property batch may assign only pending units.');
      const binding=schemaCandidateHash(),generation=verificationGeneration;
      function assertBatchCurrent() {
        current();
        requireThat(generation===verificationGeneration&&binding===schemaCandidateHash()&&!artifacts.terminal,
          'WORKFLOW_GUARDRAIL_BLOCKED','The candidate changed while authoring the property units.');
      }
      const {draft}=artifacts.declarations;
      const nativeDefaultOverrides=projectNativeDefaultOverrides(draft);
      const pendingScenarios=pendingWitnessPlans(previous,nativeDefaultOverrides);
      const final=pendingScenarios.every(plan=>unitIds.includes(plan.id))
        ?plans.findLast(plan=>pendingScenarios.includes(plan)):null;
      const tasks=plans.filter(plan=>plan!==final).map(({id})=>({role:'property.unit',packet:propertyPacket({unitId:id})}));
      const control={assertCurrent:assertBatchCurrent,retryTransientProvider:true};
      const results=await runUnits(tasks,{...control,reserveCalls:final?1:0});
      assertBatchCurrent();
      if(final) results.push(await specialists.runSingle('property.unit',
        propertyPacket({unitId:final.id},domainUnits,[...previous,...results]),control));
      assertBatchCurrent();
      const ordered=unitIds.map(id=>results.find(unit=>unit.unitId===id));
      const next=[...previous,...ordered];
      assertPreserved(next);
      artifacts.propertyUnits=next;invalidate();
      const obligationIds=obligations().map(o=>o.id);
      for(const result of ordered) {
        repairHints.delete(repairKey('synthesize_properties',result.unitId));
        board('applyProperties',result,{obligationIds});
      }
      return {acceptedUnitIds:unitIds,compactSpecView:compact()};
    },
    async run_formal_verifier() {
      const space=assemble();requireThat(space,'WORKFLOW_CONTEXT_INVALID','A complete candidate is required for verification.');
      const input={space,draft:artifacts.draft,declarations:artifacts.declarations,domainUnits:artifacts.domainUnits,
        propertyUnits:artifacts.propertyUnits,validationPolicy:policy,beforeSpace:originalBefore,scope:originalScope,
        canonicalNarrative:nativeOptions.canonicalNarrative===true,
        evidence:immutableEvidence,sourceBundleHash:stateBoard?.sourceBundleHash??originalEvidenceHash,workingHash};
      const currentCandidateHashes=()=>({spaceHash:hash(artifacts.space),draftHash:hash(artifacts.draft),
        declarationsHash:hash(artifacts.declarations),domainUnitsHash:hash(artifacts.domainUnits),
        propertyUnitsHash:hash(artifacts.propertyUnits),sourceBundleHash:stateBoard?.sourceBundleHash??originalEvidenceHash});
      const expected={schema:FORMAL_VERIFICATION_RECEIPT_SCHEMA, ...currentCandidateHashes(),validationPolicyHash:policyHash,
        evidenceHash:originalEvidenceHash,workingHash,beforeSpaceHash:hash(originalBefore),
        scopeHash:hash(originalScope&&(originalScope.workset??originalScope.target??originalScope))};
      const generation=verificationGeneration;
      const result=await verifier(input);current();
      requireThat(generation===verificationGeneration&&Object.entries(currentCandidateHashes()).every(([key,value])=>expected[key]===value),
        'WORKFLOW_GUARDRAIL_BLOCKED','The candidate changed or verification was invalidated while the verifier was running.');
      const receipt=result.receipt;
      requireThat(receipt&&result.receiptHash===hash(receipt)&&Object.entries(expected).every(([key,value])=>receipt[key]===value)
        &&receipt.ok===result.ok&&receipt.spaceHash===result.spaceHash&&receipt.specificationHash===result.specificationHash
        &&hash(receipt.checks)===hash(result.checks.map(({name,status})=>({name,status})))
        &&receipt.nativeChecksHash===hash(result.validation?.checks)
        &&receipt.diagnosticsHash===hash(result.diagnostics)&&receipt.counterexamplesHash===hash(result.counterexamples),
        'WORKFLOW_GUARDRAIL_BLOCKED','The verifier receipt must bind the exact originating policy, candidate and input/result evidence.');
      if(artifacts.verification?.receiptHash!==result.receiptHash) {
        artifacts.verification={...result,validationPolicyHash:receipt.validationPolicyHash};
        artifacts.audit=null;
        clearAuditRepairs();
        if(!artifacts.scenarioBaseline&&artifacts.draft)artifacts.scenarioBaseline=copy({scenarios:artifacts.draft.scenarios??[],trajectory:artifacts.draft.trajectory??null});
        board('applyVerification',result,{validationPolicy:policy,draft:artifacts.draft,space:artifacts.space,
          verifierRepairRoutes:verifierRepairRoutes()});
      }
      if(result.ok&&newWitnessIds) {
        const witnesses=artifacts.draft.scenarios.filter(scenario=>newWitnessIds.has(scenario.id));
        artifacts.scenarioBaseline.scenarios.push(...copy(witnesses));
        newWitnessIds=null;
      }
      const routes=verifierRepairRoutes();
      const declarationGap=prepareVerifierDeclarationRepair(result,routes);
      const suggestedToolCall=declarationGap?verifierDeclarationRepairRoute():null;
      const route=routes[0];
      const counterexample=route?result.counterexamples.find(item=>item.id===route.repairCounterexampleId)
        :declarationGap??result.counterexamples[0];
      const recoveryHint=!result.ok&&counterexample?{
        nextTool:route?route.tool??'model_behavior_units':suggestedToolCall?.name??'read_verifier_trace',
        ...(route?{unitId:route.unitId}:{}),counterexampleId:counterexample.id,
        code:counterexample.diagnostics[0]?.code??result.diagnostics.find(item=>item.severity!=='warning')?.code??'WORKFLOW_FORMAL_CHECKER_FAILED',
      }:null;
      return {ok:result.ok,spaceHash:result.spaceHash,specificationHash:result.specificationHash,checks:result.checks.map(c=>({name:c.name,status:c.status})),
        ...(recoveryHint?{recoveryHint}:{}),...(suggestedToolCall?{suggestedToolCall}:{}),
        ...(routes.length?{verifierRepairRoutes:routes}:{}),diagnostics:result.diagnostics,counterexamples:result.counterexamples.map(t=>({
          id:t.id,kind:t.kind,culpritUnitIds:t.culpritUnitIds,touchedActionIds:t.touchedActionIds,violatedObjectId:t.violatedObjectId,
          ...(t.violatedConstraintIds?.length?{violatedConstraintIds:t.violatedConstraintIds}:{})}))};
    },
    async audit_semantic_grounding() {
      const verification=artifacts.verification;
      requireThat(verification?.ok&&verification.spaceHash===canonicalHash(artifacts.space),'WORKFLOW_GUARDRAIL_BLOCKED','Run passing native verification on the current candidate before semantic audit.');
      const ledgerHash=extractionHash();
      const packet={evidence:immutableEvidence,obligations:obligations(),compactSpecView:compact(),
        executableSpec:projectAuditExecutableSpec(verification),
        verification:{ok:verification.ok,spaceHash:verification.spaceHash,specificationHash:verification.specificationHash,
          receiptHash:verification.receiptHash,
          checks:verification.checks.map(c=>({name:c.name,status:c.status})),diagnostics:verification.diagnostics},properties:{invariants:artifacts.draft?.invariants??artifacts.space.base.model.constraints??[],
          scenarios:artifacts.draft?.scenarios??artifacts.space.trajectories??[]}};
      const result=await specialists.runSingle('semantic.auditor',packet,{assertCurrent});current();
      requireThat(extractionHash()===ledgerHash&&artifacts.verification===verification
        &&hash(artifacts.space)===verification.spaceHash,'WORKFLOW_GUARDRAIL_BLOCKED','The audited candidate or extraction changed while the audit was running.');
      artifacts.audit={...result,spaceHash:verification.spaceHash,specificationHash:verification.specificationHash,
        verificationReceiptHash:verification.receiptHash,extractionHash:ledgerHash,auditPacketHash:hash(packet)};
      const hints=assignAuditRepairs(artifacts.audit);
      board('applyAudit',artifacts.audit,{repairHints:hints});
      const suggestedToolCall=auditRepairRoute();
      const firstHint=hints[0];
      const recoveryHint=suggestedToolCall?{nextTool:suggestedToolCall.name,...(firstHint?{unitId:firstHint.unitId}:{}),
        code:firstHint?.repairDiagnostics[0]?.code??artifacts.audit.findings[0]?.code??'WORKFLOW_SEMANTIC_AUDIT_REJECTED'}:null;
      return {...artifacts.audit,...(hints.length?{auditRepairHints:hints}:{}),
        ...(suggestedToolCall?{suggestedToolCall,recoveryHint}:{})};
    },
    async repair_semantic_audit() {
      const plan=auditRepairPlan;
      requireThat(plan,'WORKFLOW_CONTEXT_INVALID','A current rejected semantic audit is required for repair.');
      const {receipt,verification,candidateHash,byUnit,needsSchema}=plan;
      function assertRepairCurrent() {
        current();
        requireThat(plan===auditRepairPlan&&receipt===artifacts.audit&&verification===artifacts.verification
          &&receipt.extractionHash===extractionHash()&&candidateHash===schemaCandidateHash()&&!artifacts.terminal,
        'WORKFLOW_GUARDRAIL_BLOCKED','The candidate, extraction or audit changed during semantic repair.');
      }
      assertRepairCurrent();
      const control={assertCurrent:assertRepairCurrent,reserveCalls:2,retryTransientProvider:true};
      if(needsSchema) {
        const schemaControl={...control,schemaRepair:true};
        const receiptHash=hash(receipt);
        if(schemaRecoveryAttempts.has(receiptHash))throw schemaRepairNoChange();
        const repairDiagnostics=receipt.findings.map(({code,message,objectIds})=>({code,message,check:'semantic-audit',
          ...(objectIds.length?{objectId:objectIds[0]}:{})}));
        const repaired=await implementation.design_domain_schema({repairDiagnostics},schemaControl);
        if(repaired)return repaired;
        assertRepairCurrent();
        if(schemaRecoveryAttempts.has(receiptHash))throw schemaRepairNoChange();
        schemaRecoveryAttempts.add(receiptHash);
        const corrected=await implementation.design_domain_schema({repairDiagnostics:[SCHEMA_REPAIR_CORRECTION,...repairDiagnostics]},
          schemaControl);
        if(!corrected)throw schemaRepairNoChange();
        return corrected;
      }
      let domainUnits=artifacts.domainUnits,propertyUnits=artifacts.propertyUnits;
      const unitKey=unit=>unit.unitId;
      const pending=new Map(artifacts.declarations.units.filter(({id})=>byUnit.has(id))
        .map(plan=>[plan.id,domainDependencies(plan)]));
      const propertyPlans=artifacts.declarations.propertyUnits.filter(({id})=>byUnit.has(id));
      const domainResults=[];
      // Consumers see the staged producer outputs. Publish the replacement only once all owners succeed.
      while(pending.size) {
        const ready=[...pending].filter(([,dependencies])=>dependencies.every(id=>!pending.has(id))).map(([id])=>id);
        requireThat(ready.length,'WORKFLOW_DAG_ORDER_INVALID','The semantic repair dependencies must be acyclic.');
        const tasks=ready.map(id=>({role:'domain.unit',packet:{...domainPacket({unitId:id,repairDiagnostics:byUnit.get(id)},domainUnits),
          unitProposal:copy(domainUnits.find(unit=>unit.unitId===id))}}));
        // Later prompts depend on staged output. Reserve a call for each before starting this wave.
        const reserveCalls=control.reserveCalls+pending.size-ready.length+propertyPlans.length;
        const results=await specialists.runParallelBatch(tasks,{...control,reserveCalls});
        assertRepairCurrent();
        assertProtectedDomainUnits(results);
        domainUnits=keyed(domainUnits,results,unitKey);
        domainResults.push(...results);
        ready.forEach(id=>pending.delete(id));
      }
      const propertyResults=propertyPlans.length?await specialists.runParallelBatch(propertyPlans.map(({id})=>({role:'property.unit',packet:{
        ...propertyPacket({unitId:id,repairDiagnostics:byUnit.get(id)},domainUnits,propertyUnits),
        unitProposal:copy(propertyUnits.find(unit=>unit.unitId===id))}})),control):[];
      assertRepairCurrent();
      propertyUnits=keyed(propertyUnits,propertyResults,unitKey);
      assertPreserved(propertyUnits);
      requireThat(hash(domainUnits)!==hash(artifacts.domainUnits)||hash(propertyUnits)!==hash(artifacts.propertyUnits),
        'WORKFLOW_SEMANTIC_REPAIR_NO_CHANGE','The assigned units returned the same candidate for the rejected audit.');
      artifacts.domainUnits=domainUnits;artifacts.propertyUnits=propertyUnits;invalidate();
      const obligationIds=obligations().map(o=>o.id);
      for(const result of domainResults) {
        repairHints.delete(repairKey('model_behavior_units',result.unitId));
        board('applyUnit',result,{obligationIds});
      }
      for(const result of propertyResults) {
        repairHints.delete(repairKey('synthesize_properties',result.unitId));
        board('applyProperties',result,{obligationIds});
      }
      return {acceptedUnitIds:[...domainResults,...propertyResults].map(unitKey),compactSpecView:compact()};
    },
    emit_clarification(args) {
      const gaps=array(artifacts.extraction?.gaps);
      requireThat(args.gapIds.length>0&&args.gapIds.every(id=>gaps.some(g=>g.id===id)),
        'WORKFLOW_CONTEXT_INVALID','Clarification must reference actual unresolved Extractor gaps.');
      const selected=args.gapIds.map(id=>gaps.find(g=>g.id===id));
      requireThat(selected.every(g=>g.required===true),'WORKFLOW_GUARDRAIL_BLOCKED',
        'Clarification can pause the workflow only for required business gaps. Continue modeling if no required gaps remain.');
      const questions=validateNewRecurringQuestions(selectGaps(selected).map(g=>
        withSuggestion({id:g.id,text:g.question,required:g.required,...(g.options?{options:g.options}:{}),...(g.suggestion?{suggestion:g.suggestion}:{})})),immutableEvidence.sources.map(s=>s.text).join('\n'));
      artifacts.terminal={kind:'clarification',questions,approvalGranted:false};return {terminal:artifacts.terminal};
    },
    submit_verified_candidate() {
      const v=artifacts.verification,a=artifacts.audit,space=artifacts.space;
      requireThat(space&&v?.ok===true&&v.receiptHash===hash(v.receipt)&&v.receipt?.validationPolicyHash===policyHash
        &&v.receipt.draftHash===hash(artifacts.draft)&&v.receipt.declarationsHash===hash(artifacts.declarations)
        &&v.receipt.domainUnitsHash===hash(artifacts.domainUnits)&&v.receipt.propertyUnitsHash===hash(artifacts.propertyUnits)
        &&v.validationPolicyHash===policyHash&&v.spaceHash===canonicalHash(space)
        &&v.receipt.nativeChecksHash===hash(v.validation?.checks)
        &&a?.ok===true&&a.spaceHash===v.spaceHash&&a.specificationHash===v.specificationHash
        &&a.verificationReceiptHash===v.receiptHash&&a.extractionHash===extractionHash(),
      'WORKFLOW_GUARDRAIL_BLOCKED','Current passing native verification and independent semantic audit must match both exact hashes and the originating policy.');
      requireThat(completeExtraction(),'WORKFLOW_GUARDRAIL_BLOCKED','Extract and disposition every source clause before submitting a candidate.');
      requireThat(!array(artifacts.extraction?.gaps).some(g=>g.required),'WORKFLOW_GUARDRAIL_BLOCKED','Resolve required business gaps before submitting a candidate.');
      const review={...a,spaceHash:v.spaceHash,specificationHash:v.specificationHash};
      const presentation=createWorkflowPresentation({space,specification:v.validation.specification,validation:v.validation,review,validationPolicy:policy,projectId});
      artifacts.terminal={kind:'candidate',spaceHash:v.spaceHash,specificationHash:v.specificationHash,approvalGranted:false};
      artifacts.presentation=presentation;return {terminal:artifacts.terminal};
    },
    report_blocked(args) {artifacts.terminal={kind:'blocked',...args,approvalGranted:false};return {terminal:artifacts.terminal};},
  };
  async function dispatch(name,rawArgs={}) {
    current();
    let args;
    try {
      args=typeof rawArgs==='string'?parseStrictWorkflowJson(rawArgs):copy(rawArgs);
      // Reject policy overrides as guardrail attempts rather than generic argument errors.
      if(Object.hasOwn(args,'validationPolicy'))throw workflowError('WORKFLOW_GUARDRAIL_BLOCKED','Verification policy is server-owned and cannot be supplied by a tool call.');
      validateCoordinatorToolArguments(args,COORDINATOR_TOOLS.find(t=>t.function.name===name)?.function.parameters);
      const result=await implementation[name](args);current();
      if(store)store.putContent({schema:'aisep-coordinator-tool-result/1',name,args,result});
      return {ok:true,...result};
    } catch(error) {
      if(/STALE|ABORTED|DEADLINE|CALL_BUDGET|TOKEN_BUDGET/.test(error?.code??''))throw error;
      const result={ok:false,error:{code:error.code??'WORKFLOW_TOOL_FAILED',message:error.code?error.message:'The requested tool failed.',diagnostics:error.diagnostics??[]}};
      if(error.code===EXTRACTION_INCOMPLETE) {
        const {suggestedToolCall}=extractionClosure();
        if(suggestedToolCall)result.suggestedToolCall=suggestedToolCall;
      }
      const structuralFailure=isStructuralFailure(error);
      const transientFailure=error.code==='WORKFLOW_MODEL_REQUEST_FAILED'&&error.retryable===true;
      const preservationCode='MODELING_EXPECTATION_PRESERVATION_REQUIRED';
      const preservationFailure=error.code===preservationCode&&(name==='synthesize_property_units'
        ||name==='synthesize_properties'&&args?.repairCounterexampleId===undefined&&args?.auditRepairId===undefined
          &&!args?.repairDiagnostics?.some(diagnostic=>diagnostic.code===preservationCode));
      if(args&&(structuralFailure||transientFailure||preservationFailure)) {
        const assigned=name==='model_behavior_units'?array(args.units).map(unit=>unit.unitId)
          :name==='synthesize_properties'?[args.unitId]
          :name==='synthesize_property_units'?array(args.unitIds):[];
        const unitId=assigned.length===1?assigned[0]:assigned.find(id=>id===error.unitId);
        if(transientFailure) {
          result.recoveryHint={nextTool:name,...(unitId?{unitId}:{}),code:error.code};
        } else if(unitId) {
          const diagnostics=projectRepairDiagnostics(error);
          // A batch failure repairs the failed property unit through the single-unit tool.
          const repairTool=name==='synthesize_property_units'?'synthesize_properties':name;
          const failedAssignment=name==='model_behavior_units'
            ?array(args.units).find(unit=>unit.unitId===unitId)
            :name==='synthesize_properties'?args:null;
          const priorHint=repairHints.get(repairKey(repairTool,unitId));
          const repairCounterexampleId=failedAssignment?.repairCounterexampleId
            ??(failedAssignment?.repairDiagnostics?priorHint?.repairCounterexampleId:undefined);
          result.repairHint={tool:repairTool,unitId,repairDiagnostics:diagnostics};
          result.recoveryHint={nextTool:repairTool,unitId,code:diagnostics[0]?.code??error.code};
          repairHints.set(repairKey(repairTool,unitId),{
            diagnosticsHash:hash(diagnostics),
            ...(repairCounterexampleId?{repairCounterexampleId}:{}),
          });
          board('setRepairHint',result.repairHint);
          if(preservationFailure)result.suggestedToolCall={name:repairTool,arguments:{unitId,repairDiagnostics:diagnostics}};
        }
      }
      if(name==='design_domain_schema'&&declarationFailure
        &&(structuralFailure||error.code==='MODELING_EXPECTATION_PRESERVATION_REQUIRED')) {
        result.recoveryHint={nextTool:name,code:error.code};
      }
      return result;
    }
  }
  return {dispatch,artifacts,specialists,policy,workingHash,completeExtraction,extractionClosure,extractionBlockers,requiredGapRoute,auditRepairRoute,verifierDeclarationRepairRoute};
}
