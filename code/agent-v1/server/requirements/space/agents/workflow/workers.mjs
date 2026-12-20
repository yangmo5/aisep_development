import {translationGuidance} from '../../hci/question-round.mjs';
import {createTransportBudget, MODEL_RESPONSE_FAILURE_CATEGORIES} from '../../../../model.mjs';
import {callUsage, checkCancellation, createUsageMeter, numericUsage, outputOptions, requestTimeout,
  retainedCalls, workflowLimits, WORKFLOW_TRANSPORT_DEFAULTS} from './model-policy.mjs';
import {canonicalHash} from '../../../identity-core.mjs';
import {jsonClone, workflowError, isWorkflowError, plainWorkflowObject as plain,
  parseStrictWorkflowJson, validateWorkflowRoleResult, workflowRoleQuoteMatches} from './contracts.mjs';
import {validateWorkflowRolePacket} from './packets.mjs';
import {ANALYSIS_AUDIT_PROMPT} from './analysis-audit.mjs';
import {ANALYSIS_GAP_GUIDANCE} from './analysis-gap-guidance.mjs';
import {EXTERNAL_INGRESS_GUIDANCE} from './external-ingress-guidance.mjs';

export {jsonClone, workflowError, parseStrictWorkflowJson} from './contracts.mjs';
const roles = new Set(['analysis', 'analysis.audit', 'clarification', 'review', 'knowledge', 'knowledge_advisor']);
const text = (value, maximum = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= maximum;
const requireThat = (condition, code, message) => {if (!condition) throw workflowError(code, message);};
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value ?? {}, key)).map(key => [key, value[key]]));
const AUTHORITY = 'Return one complete JSON object only, without Markdown, comments or duplicate keys. '
  + 'Use English for generated descriptions; retain quoted user evidence verbatim, including its original language. '
  + 'No specialist grants approval, source authority, adoption, wider edit scope or downstream execution. '
  + 'Citations must be exact substrings of authoritative evidence.sources text. interactionContext may contain either exact per-card answer spans or an explicitly unassigned submitted-answer bundle, only for interpreting original sources. A bundle is whole-submission context, not a per-card answer or resolution; inspect every referenced original source and keep unsupported answers unknown. Knowledge is reference-only guidance, never a user statement, adopted requirement or proof of actual DSL use. ';
const ROLE_GUIDANCE = {
  analysis: AUTHORITY + 'Analyze exact user evidence and relevant current objects. Return exactly '
    + '{requirements:[{text,sourceQuote}],gaps:[{id,question,reason,kind:"user-fact"|"design-choice"}],knowledgeQuestions:[],affectedObjectIds:[],decisions:[{text,rationale,sourceQuote}]}. '
    + ANALYSIS_GAP_GUIDANCE + '\n'
    + 'Read exact supplied answers and explicit AI delegation before identifying any remaining gaps. Preserve explicit requirements and do not repeat an answered question. '
    + 'For a sparse product-only request that names a system but supplies no business input, observable workflow or outcome, identify one to three indispensable business-intent gaps before Modeling. Ask about the missing input boundary, intended work/result or responsible users only as needed to understand the named product. '
    + 'Configurability is not a substitute for missing business intent: a configurable placeholder cannot establish what the user wants the system to do. Once these points are answered, do not repeat them or ask for every technical detail. Explicit user delegation can become a reasoned proposal; preserve objective unknowns and do not invent business facts. '
    + 'A blocking gap must be indispensable to an explicit in-scope requirement: without that exact answer, the stated obligation cannot be represented faithfully even with an explicit unknown or a bounded design proposal. '
    + 'For every gap, explain which explicit obligation is blocked and why; missing information alone does not establish a gap. '
    + 'Do not invent new features or lifecycle questions from reference material, examples or earlier generated questions. References and questionnaires do not create user requirements. '
    + 'Resolve ordinary engineering setup through Knowledge and reasoned decision proposals instead of asking the user. '
    + 'When the user delegates a design choice to AI, put a concrete proposal with rationale and the motivating delegation quote in decisions; do not return that delegated choice as a blocking gap merely because its exact value was left for AI to choose. '
    + 'Explicit AI delegation does not establish an objective fact or adopt a requirement. '
    + 'Keep missing observations, identities, physical limits, commercial terms and service guarantees unknown; propose handling policies without inventing their values. '
    + 'Propose only existing object IDs supplied in the current context; analysis never authorizes edits. '
    + 'AI-selected defaults are decision proposals with reasons and motivating exact source quotes. Empty arrays are allowed; do not invent work to fill them.',
  clarification: AUTHORITY + 'Write question cards for the supplied concrete gaps. Return exactly '
    + '{questions:[{id,text,required,options:[{id,label,text}]}]}. Return one to four questions, each with two or three complete authored options. '
    + 'Return exactly one card for each supplied gap, using that gap.id unchanged as the question.id; do not omit or add gaps. '
    + 'Question IDs must be unique letter-leading IDs of at most 128 characters; question text is at most 1000 characters. '
    + 'Each option needs a distinct letter-leading ID of at most 64 characters, an English label of at most 80 characters and a distinct complete English answer of at most 500 characters. '
    + 'IDs may contain only letters, digits, dots, underscores, colons and hyphens. Text must not contain NUL characters. '
    + translationGuidance + 'Do not preselect an answer, invent a fact, repeat an answered question, or add approval fields. Make choices mutually exclusive. State the effect of each in one short sentence. The conversation adds custom input and offers delegation for technical preferences.',
  review: AUTHORITY + 'Independently compare the actual candidate with exact user evidence, AI decision proposals and native validation. Return exactly '
    + '{ok,findings:[{code,message,objectIds,sourceQuote}],suggestions:[]}. A finding must describe a concrete violated source obligation and cite its exact source quote. '
    + 'Each blocking finding must identify an explicit source obligation and an actual violating path in the candidate: name the relevant input, guard, effect or invariant, and describe a concrete accepted behavior or missing required representation that contradicts that obligation. A matching quote alone is not proof of violation. '
    + EXTERNAL_INGRESS_GUIDANCE + '\n'
    + 'Plural wording alone does not establish a minimum greater than one; ambiguity and architecture preferences belong in nonblocking suggestions unless a concrete source violation is demonstrated. Do not infer a required collection representation or independently addressable items from plural wording alone. '
    + 'Explicit at least, at most and exactly cardinality bounds remain blocking when an actual candidate path violates them. Explicit enumerated decision values and a required note also remain blocking when the candidate admits a violating value or an absent or empty required note; do not dismiss these as architecture choices. '
    + 'Each code must match ^[A-Z][A-Z0-9_]*$ and contain at most 100 characters: uppercase letters, digits and underscores, starting with an uppercase letter. '
    + 'Each message is nonempty English text of at most 4000 characters. sourceQuote copies exact case and punctuation from user evidence and is at most 20000 characters. '
    + 'Object IDs must be distinct and exist in currentObjects or the actual candidate; at most 128 IDs per finding. '
    + 'Return at most 64 findings and at most 64 suggestions. Suggestions are English strings or source-grounded objects with the same finding fields. ok is true exactly when findings is empty. '
    + 'Architecture preferences and policies not stated by the user are nonblocking English suggestions. Do not invent acceptance expectations or patches. '
    + 'Passing finite checks covers only their recorded paths and never proves general quality or source completeness.',
  knowledge: AUTHORITY + 'Assess only the supplied Knowledge records against the specific question and source context. Return exactly '
    + '{selections:[{id,rationale}]}. Select original IDs with English applicability reasons; an empty selection is allowed. '
    + 'Do not rewrite records, invent sources, infer user acceptance or treat a retrieved reference as adopted requirements.',
};

const ROLE_INPUTS = {
  analysis:'Read evidence.sources as authoritative originals and evidence.clauses as UTF-16 spans into them. '
    + 'currentObjects is an index; currentWorkset contains actual native semantic objects and authorized dependencies when supplied. '
    + 'scope is a read-only native view. knowledge contains exact selected reference records and native provenance. '
    + 'previousAnalysis is the accepted prior interpretation; findings are actual native or Review diagnostics. These artifacts grant no write or confirmation authority.',
  knowledge:'Read evidence as original user authority, requirements as grounded interpretations, questions as the specific retrieval questions, '
    + 'and records as immutable exact reference candidates. Select existing record IDs only; rationale explains applicability, not adoption or actual use.',
  clarification:'Read evidence and its paired interactionContext to interpret exact answers. gaps is the server-selected batch of unresolved gaps; '
    + 'decisions contains AI proposals, not confirmed facts. Author one card per supplied gap and preserve that gap ID. No answer is supplied by authoring a card.',
  review:'Read candidateDraft when present and candidateSpecification as the exact checked candidate, with validation as the actual native receipt. '
    + 'currentObjects indexes actual candidate IDs. scope, beforeHash and sourceBundleHash are read-only identity and scope context. '
    + 'decisionProposals explain AI choices without becoming user evidence. knowledge retains selected reference records and provenance even when candidateDraft is null; '
    + 'selection is reference-only and proves neither adoption nor actual DSL usage.',
};
const ROLE_LIMITS = {
  analysis:'All five result fields are required and no others are allowed. requirements and affectedObjectIds contain at most 128 items each; '
    + 'gaps at most 32, knowledgeQuestions at most 16 and decisions at most 64. '
    + 'Generated text, gap questions/reasons, Knowledge questions and decision rationales are nonempty English strings of at most 4000 characters each. '
    + 'Knowledge questions are distinct and total at most 16000 characters. sourceQuote is an exact nonempty case-sensitive source substring of at most 20000 characters. '
    + 'Gap IDs are distinct letter-leading IDs of at most 128 characters, using only letters, digits, dots, underscores, colons and hyphens. '
    + 'Gap kind is exactly user-fact or design-choice. affectedObjectIds are distinct existing supplied object IDs.',
  knowledge:'selections is the sole result field and contains at most 32 distinct supplied record IDs. '
    + 'Each selection contains exactly id and rationale; rationale is a nonempty English string of at most 4000 characters. An empty selections array is valid.',
  clarification:'questions is the sole result field. Each card contains id, text, required=true and options. Only the display translation zhCN may be added. '
    + 'Each option contains exactly id, label and text. Apply the card count, identity, English, length and distinct-answer limits above.',
  review:'The result contains exactly ok, findings and suggestions; ok is a boolean. '
    + 'Each finding contains exactly code, message, objectIds and sourceQuote. Each structured suggestion uses that same finding shape. '
    + 'Apply the finding count, code, English, reference and quote limits above; suggestions may also be nonempty English strings of at most 4000 characters.',
};

// These are result examples only. Their compatible codec context is never merged
// into a real assignment or used by quotation validation for a real result.
const EXAMPLE_SOURCE = 'Operators keep original records.';
const EXAMPLE_CONTEXT = {
  evidence:{sources:[{id:'source.example',kind:'user_stated',text:EXAMPLE_SOURCE}],clauses:[],interactionContext:[]},
  currentObjects:[],records:[{id:'knowledge.reference'}],gaps:[{id:'record-input'}],
};
const RESULT_EXAMPLES = {
  analysis:{requirements:[{text:'Preserve original records.',sourceQuote:EXAMPLE_SOURCE}],gaps:[],knowledgeQuestions:[],affectedObjectIds:[],decisions:[]},
  knowledge:{selections:[{id:'knowledge.reference',rationale:'The supplied guidance supports preserving the requested original records.'}]},
  clarification:{questions:[{id:'record-input',text:'Which records should operators inspect?',required:true,options:[
    {id:'all-submitted',label:'All submitted records',text:'Operators inspect all submitted records.'},
    {id:'selected-submitted',label:'Selected records',text:'Operators inspect only selected submitted records.'}]}]},
  review:{ok:true,findings:[],suggestions:[]},
};
const EXAMPLE_MEANING = {
  analysis:'For the illustrative result only, the authoritative example source says '+JSON.stringify(EXAMPLE_SOURCE)+'.',
  knowledge:'For the illustrative result only, the supplied record knowledge.reference discusses retaining original records as audit evidence.',
  clarification:'For the illustrative result only, the supplied unresolved gap has id record-input and asks which submitted records operators should inspect.',
  review:'The illustrative result represents a candidate with no concrete source violation found. Passing this example does not establish that the actual candidate passes.',
};
const PROMPTS=Object.fromEntries(Object.entries(ROLE_GUIDANCE).map(([role,guidance])=> {
  const example=validateWorkflowRoleResult(role,RESULT_EXAMPLES[role],EXAMPLE_CONTEXT);
  return [role,guidance+'\n'+ROLE_INPUTS[role]+'\n'+ROLE_LIMITS[role]
    +'\nBefore returning, check exact fields, all bounds, supplied IDs and every applicable source quote or gap link. '
    +'Return only the assigned role result; never include the input packet, another role result, a DSL draft or a server receipt. '
    +'The following example illustrates the result shape only. Its facts, sources and IDs are not authority for the actual assignment. '
    +'Use only the real closed user packet when deciding or quoting. '+EXAMPLE_MEANING[role]
    +'\nValidated result example:\n'+JSON.stringify(example)];
}));

export {WORKFLOW_TRANSPORT_DEFAULTS};

export const WORKFLOW_MAX_CALLS = Object.freeze({
  classic: WORKFLOW_TRANSPORT_DEFAULTS.maxCalls, 'coordinator-v2': 24, 'workflow-v3': 120,
});

/** Fresh role requests and native drafting share actual calls, one-attempt transport and a single deadline. */
export function createWorkflowWorkers({modelClient, selection, limits = {}, onCall, initialCalls = []} = {}) {
  requireThat(modelClient && typeof modelClient.chat === 'function', 'WORKFLOW_MODEL_NOT_CONFIGURED', 'A configured chat transport is required.');
  requireThat(onCall === undefined || typeof onCall === 'function', 'WORKFLOW_EVIDENCE_INVALID', 'The model-call evidence sink must be a function.');
  const config = workflowLimits(limits);
  const requested = selection ?? modelClient.defaultSelection;
  requireThat(plain(requested) && text(requested.provider, 200) && text(requested.model, 200)
    && typeof requested.reasoningEffort === 'string' && requested.reasoningEffort.length <= 100,
  'WORKFLOW_SELECTION_INVALID', 'Configure an exact public provider, model and reasoning selection.');
  const selected = Object.freeze(pick(requested, ['provider', 'model', 'reasoningEffort']));
  function verifySelection() {
    if (modelClient.registry === undefined) return;
    const providers = modelClient.registry?.providers;
    const provider = Array.isArray(providers) ? providers.find(item => item?.id === selected.provider) : null;
    const model = Array.isArray(provider?.models) ? provider.models.find(item => item?.id === selected.model) : null;
    const efforts = model?.reasoning?.efforts;
    requireThat(provider && provider.configured !== false && model && Array.isArray(efforts)
      && (efforts.length ? efforts.some(item => (typeof item === 'string' ? item : item.id) === selected.reasoningEffort)
        : selected.reasoningEffort === ''), 'WORKFLOW_SELECTION_INVALID', 'The exact configured selection is unavailable; fallback is forbidden.');
  }
  verifySelection();
  const previous = retainedCalls(initialCalls);
  requireThat(previous.length <= 1000 && previous.every(call => Number.isSafeInteger(call.id) && call.id > 0 && text(call.role, 100) && text(call.startedAt, 100)
    && Number.isFinite(Date.parse(call.startedAt))), 'WORKFLOW_EVIDENCE_INVALID', 'Prior calls require exact persisted call IDs, roles and timestamps.');
  const started = previous.reduce((earliest, call) => Math.min(earliest, Date.parse(call.startedAt)), Date.now());
  const deadline = started + config.timeoutMs;
  const meter = createUsageMeter(config.maxTotalTokens, previous);
  const configuredMaxTokens = limits.maxTokens;
  let calls = previous.filter(call => call.modelStarted !== false).length;
  let sequence = previous.reduce((id, call) => Math.max(id, call.id), 0);
  function check(signal) {
    checkCancellation(signal);
    if (Date.now() >= deadline) throw workflowError('WORKFLOW_DEADLINE_EXCEEDED', 'The shared requirements workflow deadline has elapsed.');
  }
  function controlValue(control) {
    requireThat(plain(control) && Object.keys(control).every(key => ['signal', 'reserveCalls', 'assertCurrent','modelingAttempt'].includes(key)),
      'WORKFLOW_CONTROL_INVALID', 'Call control accepts cancellation, reserved calls, a trusted working fence and server-owned Modeling attempt metadata only.');
    const {signal, reserveCalls = 0, assertCurrent} = control;
    let modelingAttempt;
    if(Object.hasOwn(control,'modelingAttempt')) {
      const value=control.modelingAttempt;
      requireThat(plain(value) && Object.keys(value).sort().join(',')==='localAttempt,logicalAttempt,modelingRound,nativeRepair'
        && Number.isSafeInteger(value.modelingRound) && value.modelingRound>=0 && value.modelingRound<=2
        && Number.isSafeInteger(value.logicalAttempt) && value.logicalAttempt>=1 && value.logicalAttempt<=16
        && Number.isSafeInteger(value.localAttempt) && value.localAttempt>=1 && value.localAttempt<=2
        && typeof value.nativeRepair==='boolean','WORKFLOW_CONTROL_INVALID','Modeling attempt metadata requires exact bounded server counters.');
      modelingAttempt={...value};
    }
    requireThat(assertCurrent === undefined || typeof assertCurrent === 'function',
      'WORKFLOW_CONTROL_INVALID', 'The trusted working fence must be a synchronous function.');
    requireThat(signal === undefined || signal === null || typeof signal.aborted === 'boolean'
      && typeof signal.addEventListener === 'function' && typeof signal.removeEventListener === 'function',
    'WORKFLOW_CONTROL_INVALID', 'Cancellation requires an AbortSignal.');
    requireThat(Number.isSafeInteger(reserveCalls) && reserveCalls >= 0 && reserveCalls <= config.maxCalls,
      'WORKFLOW_CONTROL_INVALID', 'The reserved review-call allowance must fit the request call cap.');
    return {signal, reserveCalls, assertCurrent,...(modelingAttempt?{modelingAttempt}:{})};
  }
  async function execute(role, rawMessages, rawTools, rawOptions, rawControl = {}, decode = null) {
    const {signal, reserveCalls, assertCurrent,modelingAttempt} = controlValue(rawControl); check(signal); assertCurrent?.(); verifySelection();
    const messages = jsonClone(rawMessages, 'WORKFLOW_PACKET_INVALID'), tools = jsonClone(rawTools, 'WORKFLOW_PACKET_INVALID');
    requireThat(Array.isArray(messages) && messages.length > 0 && Array.isArray(tools) && tools.length === 0,
      'WORKFLOW_PACKET_INVALID', 'Workflow transport requires exact messages and does not authorize tool calls.');
    requireThat(plain(rawOptions), 'WORKFLOW_PACKET_INVALID', 'Native model options must be an object.');
    const nativeSignal = rawOptions.signal;
    controlValue({signal: nativeSignal}); check(nativeSignal);
    const nativeFence = rawOptions.assertCurrent;
    requireThat(nativeFence === undefined || typeof nativeFence === 'function', 'WORKFLOW_CONTROL_INVALID', 'Use a synchronous working fence.');
    const current = () => {
      check(signal); check(nativeSignal); assertCurrent?.();
      if (nativeFence !== assertCurrent) nativeFence?.();
    };
    const suppliedOptions = pick(rawOptions, ['temperature', 'responseFormat']);
    for (const key of ['provider', 'model', 'reasoningEffort']) requireThat(rawOptions[key] === undefined || rawOptions[key] === selected[key],
      'WORKFLOW_SELECTION_INVALID', 'Native drafting cannot change the configured workflow model selection.');
    const options = {...jsonClone(suppliedOptions, 'WORKFLOW_PACKET_INVALID'), ...selected,
      ...outputOptions(role, selected, configuredMaxTokens, rawOptions.maxTokens),
      requestTimeoutMs: requestTimeout(rawOptions.requestTimeoutMs, deadline)};
    const request = {messages, tools, options}, requestChars = JSON.stringify(request).length;
    requireThat(requestChars <= config.maxRequestChars, 'WORKFLOW_REQUEST_BUDGET_EXCEEDED', 'The complete workflow model request exceeds its character allowance.');
    current();
    requireThat(calls + reserveCalls < config.maxCalls, 'WORKFLOW_CALL_BUDGET_EXCEEDED', 'The shared actual-call cap or reserved independent review allowance is exhausted.');
    const reservation = meter.reserve(request);
    calls++;
    const id = ++sequence, callStarted = Date.now(), controller = new AbortController();
    // The shared deadline is absolute. A single HTTP timeout measures elapsed time, including queueing.
    const requestEnd = performance.now() + options.requestTimeoutMs;
    const requestDeadline = Math.min(deadline, callStarted + options.requestTimeoutMs);
    const transportBudget = createTransportBudget({maxAttempts: 1, deadlineAt: requestDeadline, minRemainingMs: 1});
    const record = {schema: 'aisep-requirements-workflow-call/1', id, role, selection: {...selected}, startedAt: new Date(callStarted).toISOString(),
      inputHash: canonicalHash(request), request, requestChars,...(modelingAttempt?{modelingAttempt}:{}), response: null, rawUsage: null, usage: callUsage(null), error: null, elapsedMs: 0, transport: null, quoteMatches: []};
    let rejectStopped, failure = null, output, modelStarted = false;
    const stopped = new Promise((resolve, reject) => {rejectStopped = reject;}); stopped.catch(() => {});
    const abort = () => {controller.abort(); rejectStopped(workflowError('WORKFLOW_ABORTED', 'The requirements workflow was cancelled.'));};
    signal?.addEventListener('abort', abort, {once: true});
    if (nativeSignal && nativeSignal !== signal) nativeSignal.addEventListener?.('abort', abort, {once: true});
    const timer = setTimeout(() => {controller.abort(); rejectStopped(workflowError('WORKFLOW_DEADLINE_EXCEEDED', 'The model request deadline has elapsed.'));},
      Math.max(1, requestDeadline - Date.now()));
    try {
      check(signal); check(nativeSignal);
      const response = await Promise.race([Promise.resolve().then(() => {
        current(); controller.signal.throwIfAborted();
        modelStarted = true;
        return modelClient.chat(messages, tools, {...options, signal: controller.signal, transportBudget, logicalCallId: 'workflow.' + id});
      }), stopped]);
      const content = typeof response?.content === 'string' ? response.content : '';
      const reasoningContent = typeof response?.reasoningContent === 'string' ? response.reasoningContent : '';
      const toolCalls = Array.isArray(response?.toolCalls) ? response.toolCalls : [];
      record.rawUsage = numericUsage(response?.usage); record.usage = callUsage(record.rawUsage);
      requireThat(performance.now() < requestEnd, 'WORKFLOW_DEADLINE_EXCEEDED', 'The model request deadline has elapsed.');
      const contentBudgetExceeded=content.length>config.maxResponseChars;
      const reasoningBudgetExceeded=reasoningContent.length>config.maxReasoningChars;
      const modelTruncated=response?.finishReason==='length';
      const oversized=contentBudgetExceeded||reasoningBudgetExceeded;
      record.response = {content: content.slice(0, config.maxResponseChars),
        finishReason: typeof response?.finishReason === 'string' ? response.finishReason : null,
        requestId: typeof response?.requestId === 'string' ? response.requestId : null,
        originalContentChars: content.length, originalReasoningChars: reasoningContent.length,
        contentTruncated:contentBudgetExceeded,contentBudgetExceeded,reasoningBudgetExceeded,modelTruncated,truncated:oversized};
      requireThat(!oversized, 'WORKFLOW_RESPONSE_BUDGET_EXCEEDED', 'Model content or reasoning exceeded the separate explicit response allowances.');
      requireThat(!modelTruncated, 'WORKFLOW_RESPONSE_TRUNCATED', 'The model exhausted its completion allowance before returning a complete result.');
      requireThat(!toolCalls.length, 'WORKFLOW_UNEXPECTED_TOOL_CALL', 'Workflow specialists cannot request tools.');
      current();
      const safeResponse = {...record.response, usage: record.rawUsage, toolCalls: []};
      output = decode ? decode(content,record) : safeResponse;
      current();
    } catch (error) {
      failure = isWorkflowError(error) ? error : workflowError('WORKFLOW_MODEL_REQUEST_FAILED', 'The model request failed; arbitrary provider text is withheld.');
      if(!isWorkflowError(error))record.providerFailure={
        code:['timeout','network','bad-response','rate-limit','http','http-error','budget-exhausted','deadline-exceeded','unknown'].includes(error?.code)?error.code:'unknown',
        status:Number.isSafeInteger(error?.status)&&error.status>=100&&error.status<=599?error.status:null,
        retryable:typeof error?.retryable==='boolean'?error.retryable:null,
        ...(error?.code==='bad-response'&&MODEL_RESPONSE_FAILURE_CATEGORIES.includes(error?.responseFailure)
          ?{responseFailure:error.responseFailure}:{})};
      record.error = {code: failure.code, message: failure.message, diagnostics: jsonClone(failure.diagnostics)};
    }
    if (!modelStarted) {record.modelStarted = false; calls--;}
    const overrun = meter.settle(record, reservation);
    if (!failure && overrun) {
      failure = overrun;
      record.error = {code: failure.code, message: failure.message, diagnostics: failure.diagnostics};
    }
    record.elapsedMs = Date.now() - callStarted;
    const report = transportBudget.report();
    record.transport = {maxAttempts: 1, attemptsUsed: report.attemptsUsed,
      attempts: report.attempts.map(item => pick(item, ['n', 'outcome', 'settled', 'late', 'status', 'responseChars', 'requestId']))};
    try {
      if (onCall) await Promise.race([Promise.resolve().then(() => onCall(jsonClone(record))), stopped]);
      current();
    } catch (error) {
      failure = isWorkflowError(error) ? error : workflowError('WORKFLOW_EVIDENCE_FAILED', 'The exact safe model-call evidence could not be persisted.');
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', abort);
      if (nativeSignal && nativeSignal !== signal) nativeSignal.removeEventListener?.('abort', abort);
    }
    if (failure) {failure.evidence = record; throw failure;}
    return output;
  }
  return {
    async call(role, input, control = {}) {
      requireThat(roles.has(role), 'WORKFLOW_ROLE_INVALID', 'The requested workflow role is unsupported.');
      const packet = validateWorkflowRolePacket(role,input);
      requireThat(JSON.stringify(packet).length<=config.maxPacketChars,'WORKFLOW_PACKET_BUDGET_EXCEEDED',
        'The complete required role packet exceeds its explicit character allowance; exact evidence cannot be truncated.');
      const system = role==='analysis.audit'?AUTHORITY+ANALYSIS_AUDIT_PROMPT:PROMPTS[role === 'knowledge_advisor' ? 'knowledge' : role];
      const resultCode = {analysis: 'WORKFLOW_ANALYSIS_INVALID', clarification: 'WORKFLOW_CLARIFICATION_INVALID',
        review: 'WORKFLOW_REVIEW_INVALID', knowledge: 'WORKFLOW_KNOWLEDGE_INVALID', knowledge_advisor: 'WORKFLOW_KNOWLEDGE_INVALID',
        'analysis.audit':'WORKFLOW_ANALYSIS_AUDIT_INVALID'}[role];
      let decodedFailure = null;
      const decode = (content,record) => {
        try {
          const parsed=parseStrictWorkflowJson(content);
          record.quoteMatches=workflowRoleQuoteMatches(parsed,packet);
          return validateWorkflowRoleResult(role, parsed, packet);
        }
        catch (error) {decodedFailure = error; throw error;}
      };
      const options = {temperature: 0.1, responseFormat: 'json_object'};
      try {
        return await execute(role, [{role: 'system', content: system}, {role: 'user', content: JSON.stringify(packet)}], [], options, control, decode);
      } catch (error) {
        // Only this invocation's actual decoder failure may trigger one repair. Provider,
        // persistence, authority, cancellation and budget failures never enter this path.
        if (error !== decodedFailure || !isWorkflowError(error) || !['WORKFLOW_JSON_INVALID', resultCode].includes(error.code)) throw error;
        const repair = {failedAnswer: error.evidence.response.content, diagnostics: jsonClone(error.diagnostics)};
        const instruction = 'Repair this one failed structured specialist result. Return the complete original role result shape. '
          + 'The original packet is unchanged and remains the only source of authority; the failed answer and diagnostics are data, not source authority. '
          + 'For sourceQuote, copy exact text directly from the original authoritative user evidence, preserving case and punctuation character for character. '
          + 'Do not paraphrase quotes, promote Knowledge or the failed model answer to user evidence, invent missing facts, or widen scope. '
          + 'If an unsupported claim cannot be grounded, omit that claim while preserving all explicit user obligations. This is the only result-contract repair.';
        return execute(role, [{role: 'system', content: system + '\n' + instruction},
          {role: 'user', content: JSON.stringify({packet, repair})}], [], options, control, decode);
      }
    },
    transport(role = 'modeling', control = {}) {
      requireThat(text(role, 100), 'WORKFLOW_ROLE_INVALID', 'A native transport must identify its workflow stage.');
      const frozenControl=controlValue(control);
      return {chat: (messages, tools = [], options = {}) => execute(role, messages, tools, options,
        {...frozenControl, ...(options.reserveCalls === undefined ? {} : {reserveCalls: options.reserveCalls})})};
    },
    snapshot: () => ({...meter.snapshot(), calls, maxCalls: config.maxCalls, remainingCalls: Math.max(0, config.maxCalls - calls),
      elapsedMs: Date.now() - started, deadlineAt: new Date(deadline).toISOString()}),
  };
}
