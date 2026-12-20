import {questionLimit,separateCopy} from '../../hci/question-round.mjs';
import {isSafeSpaceId} from '../../schema.mjs';
import {isCanonicalEnglish} from '../../drafting/draft-language.mjs';
import {validateNewRecurringQuestions} from '../../hci/recurring-clarification.mjs';
import {modelJsonFailureContext} from '../../model-json-diagnostics.mjs';
import {validateAnalysisAuditArtifact} from './analysis-audit.mjs';

const ownedErrors = new WeakSet();
export const plainWorkflowObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const exact = (value, required, optional = []) => plainWorkflowObject(value)
  && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
const text = (value, max = 4000) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const list = (value, max = 128) => Array.isArray(value) && value.length <= max;
const unique = values => new Set(values).size === values.length;
const requireThat = (condition, code, message) => {if (!condition) throw workflowError(code, message);};

export function workflowError(code, message, diagnostics = null) {
  const error = Object.assign(new Error(message), {code, diagnostics: diagnostics ?? [{code, message}]});
  ownedErrors.add(error);
  return error;
}
export const isWorkflowError = error => ownedErrors.has(error);

/** Reject values JSON.stringify would silently drop, coerce or execute through an accessor. */
export function jsonClone(value, code = 'WORKFLOW_JSON_INVALID', maxChars = 2_000_000) {
  const active = new Set(); let nodes = 0;
  function inspect(item, depth) {
    requireThat(++nodes <= 100000 && depth <= 64, code, 'JSON exceeds its explicit node or depth allowance.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number') {
      requireThat(Number.isFinite(item) && !Object.is(item, -0), code, 'JSON numbers must be finite and cannot be negative zero.'); return;
    }
    requireThat(Array.isArray(item) || plainWorkflowObject(item), code, 'Only independent plain JSON values are supported.');
    requireThat(!active.has(item) && Object.getOwnPropertySymbols(item).length === 0, code, 'JSON must not contain cycles or symbol keys.');
    active.add(item);
    const keys = Object.keys(item), names = Object.getOwnPropertyNames(item).filter(key => !(Array.isArray(item) && key === 'length'));
    requireThat(keys.length === names.length, code, 'JSON must not contain hidden properties.');
    if (Array.isArray(item)) requireThat(keys.length === item.length
      && Array.from({length: item.length}, (_, index) => index).every(index => Object.hasOwn(item, index)), code,
    'JSON arrays must be dense and have no extra properties.');
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      requireThat(!descriptor.get && !descriptor.set, code, 'JSON accessors are unsupported.');
      inspect(descriptor.value, depth + 1);
    }
    active.delete(item);
  }
  inspect(value, 0);
  const serialized = JSON.stringify(value);
  requireThat(serialized.length <= maxChars, code, 'The complete JSON value exceeds its explicit character allowance.');
  return JSON.parse(serialized);
}

/** One complete JSON object, without extraction, syntax repair or duplicate-key loss. */
export function parseStrictWorkflowJson(content) {
  const code = 'WORKFLOW_JSON_INVALID';
  requireThat(typeof content === 'string' && content.length <= 2_000_000, code, 'Provide one bounded complete JSON object.');
  let value;
  try {value = JSON.parse(content);} catch (error) {
    const message = 'The complete model response is not valid JSON.';
    const context = modelJsonFailureContext(content, error?.message ?? '');
    throw workflowError(code, message, [{code, message, path: '', context}]);
  }
  requireThat(plainWorkflowObject(value), code, 'The model response must be one JSON object.');
  const scopes = []; let previous;
  for (const [token] of content.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]:]/gs)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '[') scopes.push(null);
    else if (token === '}' || token === ']') scopes.pop();
    else if (token === ':') {
      const keys = scopes.at(-1), key = JSON.parse(previous);
      requireThat(!keys.has(key), code, 'Duplicate JSON object keys are forbidden.'); keys.add(key);
    }
    previous = token;
  }
  return jsonClone(value, code);
}

function sourceEvidence(packet) {
  return (packet?.evidence?.sources ?? []).flatMap((item,index)=>plainWorkflowObject(item)
    && ['user_stated','user_answer','feedback','imported'].includes(item.kind) && isSafeSpaceId(item.id) && typeof item.text==='string'
    ? [{id:item.id,text:item.text,path:`/evidence/sources/${index}/text`}] : []);
}

/** Preserve all exact occurrences. A sourceQuote without an ID cannot imply unique attribution. */
export function workflowRoleQuoteMatches(result, packet) {
  const sources=sourceEvidence(packet), quotes=[];
  // Keep complete attribution within the existing bounded call-evidence JSON
  // envelope. Exceeding it is a terminal evidence stop, never partial attribution.
  let serializedChars=2, nodes=1;
  const reserve=(chars,count)=> {
    serializedChars+=chars;nodes+=count;
    requireThat(serializedChars<=1_000_000 && nodes<=80000,'WORKFLOW_QUOTE_EVIDENCE_BUDGET_EXCEEDED',
      'All exact quote matches cannot fit the call-evidence allowance; no partial attribution was accepted.');
  };
  const visit=(value,path='')=> {
    if(!value || typeof value!=='object') return;
    for(const [key,item] of Object.entries(value)) {
      const child=path+'/'+key.replace(/~/g,'~0').replace(/\//g,'~1');
      if(key==='sourceQuote' && typeof item==='string' && item.length>0 && item.length<=20000) {
        const matches=[];
        reserve(JSON.stringify({path:child,sourceQuote:item,matches:[]}).length+1,4);
        for(const source of sources) {
          let start=source.text.indexOf(item);
          while(start>=0) {
            const match={sourceId:source.id,start,end:start+item.length};
            reserve(JSON.stringify(match).length+1,4);matches.push(match);
            start=source.text.indexOf(item,start+1);
          }
        }
        quotes.push({path:child,sourceQuote:item,matches});
      } else visit(item,child);
    }
  };
  visit(result);return quotes;
}

function quoteFailureContext(quote, evidence) {
  // Locate diagnostic context with bounded exact phrase anchors only. Acceptance
  // still compares the complete untouched quote, including case and punctuation.
  const sample = typeof quote === 'string' ? quote.slice(0, 240) : '';
  const words = [...sample.matchAll(/[\p{L}\p{N}]+/gu)];
  const phraseEnd = words.at(-1) ? words.at(-1).index + words.at(-1)[0].length : 0;
  const anchors = words.slice(0, 8).map(word => sample.slice(word.index, phraseEnd)).filter(anchor => anchor.length >= 4);
  let selected = evidence.find(item => item.text.length > 0), position = 0;
  search: for (const anchor of anchors) for (const item of evidence) {
    const found = item.text.indexOf(anchor);
    if (found >= 0) {selected = item; position = found; break search;}
  }
  if (!selected) return null;
  const excerptStart = Math.max(0, position - 80), excerptEnd = Math.min(selected.text.length, excerptStart + 240);
  return {sourcePath: selected.path, excerptStart, excerptEnd, excerpt: selected.text.slice(excerptStart, excerptEnd)};
}
function objectIds(packet) {
  const ids = new Set();
  const walk = value => {
    if (!value || typeof value !== 'object') return;
    if (isSafeSpaceId(value.id)) ids.add(value.id);
    for (const item of Object.values(value)) walk(item);
  };
  for (const object of packet.currentObjects ?? []) if (isSafeSpaceId(object?.id)) ids.add(object.id);
  walk(packet.candidateDraft); walk(packet.candidateSpecification);
  return ids;
}

export function validateWorkflowRoleResult(role, result, packet) {
  if(role==='analysis.audit')return validateAnalysisAuditArtifact(result,packet);
  const value = jsonClone(result), evidence = sourceEvidence(packet), sources = evidence.map(item => item.text), ids = objectIds(packet);
  const english = item => text(item) && isCanonicalEnglish(item, sources);
  const quote = item => text(item, 20000) && sources.some(source => source.includes(item));
  const quoteDiagnostic = (code, item, path) => ({code, path,
    message: 'sourceQuote must copy an exact nonempty case-sensitive substring of supplied user evidence, at most 20000 characters.',
    context: quoteFailureContext(item, evidence)});
  const references = values => list(values) && unique(values) && values.every(id => isSafeSpaceId(id) && ids.has(id));
  if (role === 'analysis') {
    const code = 'WORKFLOW_ANALYSIS_INVALID';
    requireThat(exact(value, ['requirements', 'gaps', 'knowledgeQuestions', 'affectedObjectIds', 'decisions'])
      && list(value.requirements) && list(value.gaps, 32) && list(value.knowledgeQuestions, 16)
      && references(value.affectedObjectIds) && list(value.decisions, 64), code, 'Analysis requires the closed bounded source, gap, Knowledge, object and decision envelope.');
    const diagnostics = [];
    const check = (condition, path, message) => {
      if (!condition && diagnostics.length < 8) diagnostics.push({code, path, message});
      return condition;
    };
    const checkQuote = (item, path) => {
      if (!quote(item) && diagnostics.length < 8) diagnostics.push(quoteDiagnostic(code, item, path));
    };
    value.requirements.forEach((item, index) => {
      const path = `/requirements/${index}`;
      if (!check(exact(item, ['text', 'sourceQuote']), path, 'A requirement requires exactly text and sourceQuote.')) return;
      check(english(item.text), `${path}/text`, 'Requirement text must be nonempty canonical English text of at most 4000 characters.');
      checkQuote(item.sourceQuote, `${path}/sourceQuote`);
    });
    requireThat(value.gaps.every(item => exact(item, ['id', 'question', 'reason', 'kind']) && typeof item.id==='string'
      && /^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(item.id)
      && english(item.question) && english(item.reason) && ['user-fact', 'design-choice'].includes(item.kind))
      && unique(value.gaps.map(item => item.id)), code, 'Consequential gaps require unique IDs, English reasons and an explicit fact or design-choice kind.');
    requireThat(value.knowledgeQuestions.every(english) && unique(value.knowledgeQuestions)
      && value.knowledgeQuestions.reduce((sum,item)=>sum+item.length,0)<=16000, code,
    'Knowledge questions must be unique English questions within 16000 total characters.');
    value.decisions.forEach((item, index) => {
      const path = `/decisions/${index}`;
      if (!check(exact(item, ['text', 'rationale', 'sourceQuote']), path, 'A decision requires exactly text, rationale and sourceQuote.')) return;
      check(english(item.text), `${path}/text`, 'Decision text must be nonempty canonical English text of at most 4000 characters.');
      check(english(item.rationale), `${path}/rationale`, 'Decision rationale must be nonempty canonical English text of at most 4000 characters.');
      checkQuote(item.sourceQuote, `${path}/sourceQuote`);
    });
    if (diagnostics.length > 0) throw workflowError(code, diagnostics[0].message, diagnostics);
  } else if (role === 'clarification') {
    const code = 'WORKFLOW_CLARIFICATION_INVALID';
    requireThat(exact(value, ['questions']) && list(value.questions, questionLimit) && value.questions.length > 0,
      code, 'Clarification requires one to four complete question cards.');
    let display;
    try{display=separateCopy(value.questions);}catch{throw workflowError(code,'Question translations must preserve every option ID.');}
    value.questions=display.questions;
    if(display.questionTranslations)value.questionTranslations=display.questionTranslations;
    requireThat(Array.isArray(packet.gaps) && value.questions.length===packet.gaps.length
      && value.questions.every(item=>packet.gaps.some(gap=>gap.id===item.id)),code,
    'Clarification must return exactly one card per supplied gap, preserving each gap ID unchanged.');
    requireThat(value.questions.every(item => exact(item, ['id', 'text', 'required', 'options',...(item?.recommendation?['recommendation']:[])]) && isSafeSpaceId(item.id)
      && english(item.text) && typeof item.required === 'boolean' && list(item.options, 3) && item.options.length >= 2
      && unique(item.options.map(option => option.id)) && item.options.every(option => exact(option, ['id', 'label', 'text'])
        && isSafeSpaceId(option.id) && english(option.label) && english(option.text)))
      && unique(value.questions.map(item => item.id)), code, 'Each question requires two or three unique authored options without any preselection or authority fields.');
    try {validateNewRecurringQuestions(value.questions, sources.join('\n'));}
    catch {throw workflowError(code, 'Question cards must satisfy the production limits for letter-leading IDs, bounded English text and distinct authored answers.');}
  } else if (role === 'review') {
    const code = 'WORKFLOW_REVIEW_INVALID';
    const check = (condition, path, message) => {
      if (!condition) throw workflowError(code, message, [{code, path, message}]);
    };
    requireThat(exact(value, ['ok', 'findings', 'suggestions']) && typeof value.ok === 'boolean'
      && list(value.findings, 64) && list(value.suggestions, 64), code,
    'Review requires exactly a boolean ok, at most 64 findings and at most 64 nonblocking suggestions.');
    check(value.ok === (value.findings.length === 0), '/ok', 'ok must be true exactly when findings is empty.');
    const finding = (item, path) => {
      check(exact(item, ['code', 'message', 'objectIds', 'sourceQuote']), path,
        'A finding requires exactly code, message, objectIds and sourceQuote.');
      check(text(item.code, 100) && /^[A-Z][A-Z0-9_]*$/.test(item.code), `${path}/code`,
        'code must match ^[A-Z][A-Z0-9_]*$: an uppercase letter followed by uppercase letters, digits or underscores, at most 100 characters.');
      check(english(item.message), `${path}/message`, 'message must be nonempty canonical English text of at most 4000 characters.');
      check(references(item.objectIds), `${path}/objectIds`, 'objectIds must contain at most 128 distinct IDs from the supplied current objects or actual candidate.');
      if (!quote(item.sourceQuote)) {
        const diagnostic = quoteDiagnostic(code, item.sourceQuote, `${path}/sourceQuote`);
        throw workflowError(code, diagnostic.message, [diagnostic]);
      }
    };
    value.findings.forEach((item, index) => finding(item, `/findings/${index}`));
    value.suggestions.forEach((item, index) => {
      if (typeof item === 'string') check(english(item), `/suggestions/${index}`, 'A text suggestion must be nonempty canonical English text of at most 4000 characters.');
      else finding(item, `/suggestions/${index}`);
    });
  } else if (role === 'knowledge' || role === 'knowledge_advisor') {
    const code = 'WORKFLOW_KNOWLEDGE_INVALID', records = packet.records ?? [];
    const recordIds = new Set(records.map(item => item.id));
    requireThat(exact(value, ['selections']) && list(value.selections, 32)
      && unique(value.selections.map(item => item.id)) && value.selections.every(item => exact(item, ['id', 'rationale'])
        && recordIds.has(item.id) && english(item.rationale)), code, 'Knowledge selects only original supplied record IDs and applicability reasons.');
  } else throw workflowError('WORKFLOW_ROLE_INVALID', 'The requested role has no structured result contract.');
  return value;
}
