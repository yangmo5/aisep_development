// T11 离线上下文装配：有预算的无损上下文块、可逆 hash 引用与机械索引。
// 纯函数：不读文件、不调用模型、不访问时钟、不修改入参；不授予任何读取/写入/工具权限。
// 本模块只负责把“本请求必须送达”的精确内容装配成有字符预算的块，并显式报告缝隙。
// 压缩策略仅限：合并/去重、机械目录与可逆 hash 引用；必须精读的完整来源范围与完整对象
// 只能整块送达或整块进入 gap，绝不做静默截断。compiler.mjs / service.mjs 的接线由后续
// 任务完成，本模块不改变现有首请求、hash、审批或读取授权行为。
import {hashBytes} from '../dsl/hash.mjs';

export const CONTEXT_ASSEMBLY_SCHEMA='aisep-requirements-context-assembly/1';
export const CONTEXT_LOSSLESS_SCHEMA='aisep-requirements-context-lossless/1';
// T12 request-plan contract. A contextPlan only carries retrievable block
// identities, reversible refs and explicit unread gaps. It never grants a
// source read, an object write, a tool or an approval.
export const CONTEXT_PLAN_SCHEMA='aisep-requirements-context-plan/1';
export const REQUEST_DELIVERY_SCHEMA='aisep-requirements-request-delivery/1';
export const CONTEXT_ASSEMBLY_MODES=Object.freeze(['control','compact']);
export const DEFAULT_MAX_CONTEXT_CHARS=60000;
export const REQUIREMENT_CONTEXT_STAGES=Object.freeze(['intent_skeleton','normal','repair']);
const PLAN_NOTE='本计划只列可检索块身份、已实际送达ref与未读gap；不授予来源读取权、对象写入权、工具或批准。';
const DELIVERY_NOTE='deliveryManifest 是本请求实际送达的精确来源/对象片段账本；它是交付事实，不是后续读取或写入授权。';

const CANONICAL_COLLECTIONS=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
const DEFAULT_SYMBOL_NOTE='已声明顶层与嵌套ID的机械索引，用于避免全局重复；不授予对象精读权，不自动改写ID。';
const IMPACT_NOTE='未回答时，受影响的动作/约束/验收不能认定为可执行或可批准；问题不会删除，也不会自动填入假设答案。';
const ASSEMBLY_NOTE='字符按UTF-16 code unit计数（JSON序列化长度）；精确来源范围与完整对象只能整块送达或进入显式gap，不截断；usage未提供时保持unknown，不按字符估算token。';
const FORBIDDEN_KEYS=new Set(['__proto__','prototype','constructor']);
const MAX_SOURCES=1024;
const MAX_QUESTIONS=4096;
const MAX_REQUESTED_RANGES=4096;
const MAX_SYMBOL_ENTRIES=4096;
const MAX_OBLIGATIONS=4096;
const MAX_EXACT_OBJECTS=1024;
const MAX_DISPOSITIONS=4096;
const MAX_DIAGNOSTICS=128;
const MAX_GAPS=512;

const fail=(code,message)=>{const error=new Error(message);error.code=code;throw error;};
const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const jsonLength=value=>JSON.stringify(value).length;
const isSafeIndex=value=>Number.isSafeInteger(value)&&!Object.is(value,-0);
const compareCodepoints=(left,right)=>{
 const a=Array.from(String(left)),b=Array.from(String(right));
 for(let index=0;index<Math.min(a.length,b.length);index++){const delta=a[index].codePointAt(0)-b[index].codePointAt(0);if(delta)return delta;}
 return a.length-b.length;
};
const compareById=(left,right)=>compareCodepoints(left?.id,right?.id);
const sortById=values=>values.slice().sort(compareById);
const sortedStrings=values=>[...new Set(values.filter(value=>typeof value==='string'))].sort(compareCodepoints);
const cloneJSON=value=>JSON.parse(JSON.stringify(value));
function stableValue(value){
 if(Array.isArray(value))return value.map(stableValue);
 if(isObject(value))return Object.fromEntries(Object.keys(value).sort(compareCodepoints).map(key=>[key,stableValue(value[key])]));
 return value;
}
const stableStringify=value=>JSON.stringify(stableValue(value));
function pushDiagnostic(diagnostics,diagnostic){
 if(diagnostics.length>=MAX_DIAGNOSTICS){diagnostics.truncated=true;return;}
 diagnostics.push({severity:'warning',...diagnostic});
}

function normalizeStage(stage){
 if(stage===undefined||stage===null||stage==='')return 'normal';
 if(typeof stage!=='string'||!REQUIREMENT_CONTEXT_STAGES.includes(stage))fail('REQUIREMENTS_CONTEXT_STAGE_INVALID',`stage must be one of ${REQUIREMENT_CONTEXT_STAGES.join(', ')}`);
 return stage;
}
function normalizeMode(mode){
 if(mode===undefined||mode===null||mode==='')return 'control';
 if(typeof mode!=='string'||!CONTEXT_ASSEMBLY_MODES.includes(mode))fail('REQUIREMENTS_CONTEXT_MODE_INVALID',`mode must be one of ${CONTEXT_ASSEMBLY_MODES.join(', ')}`);
 return mode;
}
function normalizeRequestId(requestId){
 if(requestId===undefined||requestId===null)return null;
 if(typeof requestId!=='string'||!requestId)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','requestId must be a nonempty string or null');
 return requestId;
}
function optionalNonnegativeInteger(value,label){
 if(value===undefined||value===null)return undefined;
 if(!isSafeIndex(value)||value<0)fail('REQUIREMENTS_CONTEXT_LIMIT_INVALID',`${label} must be a nonnegative safe integer`);
 return value;
}
function normalizeLimits(limits){
 if(limits===undefined||limits===null)limits={};
 if(!isObject(limits))fail('REQUIREMENTS_CONTEXT_LIMIT_INVALID','limits must be an object');
 const maxContextChars=optionalNonnegativeInteger(limits.maxContextChars??limits.maxChars,'limits.maxContextChars');
 if(maxContextChars!==undefined&&(maxContextChars<1||maxContextChars>120000))fail('REQUIREMENTS_CONTEXT_LIMIT_INVALID','limits.maxContextChars must be an integer in 1..120000');
 const contextCharsRemaining=optionalNonnegativeInteger(limits.contextCharsRemaining??limits.remainingContextChars,'limits.contextCharsRemaining');
 const maxCalls=optionalNonnegativeInteger(limits.maxCalls,'limits.maxCalls');
 const calls=optionalNonnegativeInteger(limits.calls,'limits.calls');
 const maxToolCalls=optionalNonnegativeInteger(limits.maxToolCalls,'limits.maxToolCalls');
 const toolCalls=optionalNonnegativeInteger(limits.toolCalls,'limits.toolCalls');
 let callsRemaining=optionalNonnegativeInteger(limits.callsRemaining??limits.remainingCalls??limits.modelCallsRemaining,'limits.callsRemaining');
 if(callsRemaining===undefined&&maxCalls!==undefined&&calls!==undefined)callsRemaining=Math.max(0,maxCalls-calls);
 let toolCallsRemaining=optionalNonnegativeInteger(limits.toolCallsRemaining??limits.toolsRemaining??limits.remainingToolCalls,'limits.toolCallsRemaining');
 if(toolCallsRemaining===undefined&&maxToolCalls!==undefined&&toolCalls!==undefined)toolCallsRemaining=Math.max(0,maxToolCalls-toolCalls);
 const baseLimit=maxContextChars??DEFAULT_MAX_CONTEXT_CHARS;
 const limitChars=contextCharsRemaining===undefined?baseLimit:Math.min(baseLimit,contextCharsRemaining);
 return {limitChars,maxContextChars:baseLimit,contextCharsRemaining:contextCharsRemaining??null,maxCalls:maxCalls??null,maxToolCalls:maxToolCalls??null,callsRemaining:callsRemaining??null,toolCallsRemaining:toolCallsRemaining??null};
}
function normalizeDeadline(deadlineAt,now){
 let at=null,atMs=null;
 if(deadlineAt!==undefined&&deadlineAt!==null){
  if(deadlineAt instanceof Date){atMs=deadlineAt.getTime();if(!Number.isFinite(atMs))fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','deadlineAt Date is invalid');at=deadlineAt.toISOString();}
  else if(typeof deadlineAt==='string'){atMs=Date.parse(deadlineAt);if(!Number.isFinite(atMs))fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','deadlineAt must be a valid ISO timestamp');at=deadlineAt;}
  else if(typeof deadlineAt==='number'&&Number.isFinite(deadlineAt)){atMs=deadlineAt;at=new Date(atMs).toISOString();}
  else fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','deadlineAt must be an ISO timestamp, epoch milliseconds or Date');
 }
 let nowMs=null,nowIso=null;
 if(now!==undefined&&now!==null){
  if(now instanceof Date)nowMs=now.getTime();
  else if(typeof now==='string')nowMs=Date.parse(now);
  else if(typeof now==='number'&&Number.isFinite(now))nowMs=now;
  else fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','now must be an ISO timestamp, epoch milliseconds or Date');
  if(!Number.isFinite(nowMs))fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','now is not a valid instant');
  nowIso=new Date(nowMs).toISOString();
 }
 let state='not_set',passed=null,remainingMs=null;
 if(at!==null){
  if(nowMs===null)state='unknown';
  else{remainingMs=Math.max(0,atMs-nowMs);passed=atMs-nowMs<=0;state=passed?'passed':'pending';}
 }
 return {at,state,passed,remainingMs,now:nowIso};
}
function accumulateUsage(target,value){
 let known=false;
 for(const [key,item] of Object.entries(value)){
  if(typeof item==='number'&&Number.isFinite(item)){target[key]=item;known=true;}
  else if(isObject(item)){const nested={};if(accumulateUsage(nested,item)){target[key]=nested;known=true;}}
 }
 return known;
}
function normalizeUsage(usage){
 if(usage===undefined||usage===null)return {usage:null,usageKnown:false,usageComplete:false,invalid:false};
 if(!isObject(usage))return {usage:null,usageKnown:false,usageComplete:false,invalid:true};
 const clean={},known=accumulateUsage(clean,usage);
 if(!known)return {usage:null,usageKnown:false,usageComplete:false,invalid:true};
 const complete=['prompt_tokens','completion_tokens'].every(key=>typeof clean[key]==='number'&&Number.isFinite(clean[key])&&clean[key]>=0);
 return {usage:clean,usageKnown:true,usageComplete:complete,invalid:false};
}

// ---------------------------------------------------------------------------
// Model normalization. Only mechanical identity/navigation data is derived here;
// complete objects are never expanded implicitly (they need an explicit read).
// ---------------------------------------------------------------------------
function normalizeObjectItems(items){
 const seen=new Set(),out=[];
 for(const item of items){
  if(!isObject(item)||typeof item.id!=='string'||!item.id)continue;
  if(seen.has(item.id))continue;
  seen.add(item.id);
  out.push(item);
 }
 return sortById(out);
}
function normalizeModel(model,diagnostics){
 if(!isObject(model))fail('REQUIREMENTS_CONTEXT_INVALID','model must be a requirements model object');
 const rawSources=model.sources===undefined?[]:model.sources;
 if(!Array.isArray(rawSources))fail('REQUIREMENTS_CONTEXT_INVALID','model.sources must be an array');
 if(rawSources.length>MAX_SOURCES)fail('REQUIREMENTS_CONTEXT_INVALID',`model.sources exceeds ${MAX_SOURCES}`);
 const sources=[],seenSources=new Set();
 for(const source of rawSources){
  if(!isObject(source)||typeof source.id!=='string'||!source.id||typeof source.text!=='string')fail('REQUIREMENTS_CONTEXT_INVALID','Each source must be an object with a string id and text');
  if(seenSources.has(source.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_SOURCE_ID',sourceId:source.id,message:'Duplicate source id is delivered once; later duplicates are ignored.'});continue;}
  seenSources.add(source.id);
  sources.push({id:source.id,kind:typeof source.kind==='string'&&source.kind?source.kind:'text',text:source.text,sourceHash:hashBytes(source.text)});
 }
 sources.sort((left,right)=>compareCodepoints(left.id,right.id));
 const sourceById=new Map(sources.map(source=>[source.id,source]));
 const rawQuestions=model.questions===undefined?[]:model.questions;
 if(!Array.isArray(rawQuestions))fail('REQUIREMENTS_CONTEXT_INVALID','model.questions must be an array');
 if(rawQuestions.length>MAX_QUESTIONS)fail('REQUIREMENTS_CONTEXT_INVALID',`model.questions exceeds ${MAX_QUESTIONS}`);
 const questions=[],seenQuestions=new Set();
 for(const question of rawQuestions){
  if(!isObject(question)||typeof question.id!=='string'||!question.id)fail('REQUIREMENTS_CONTEXT_INVALID','Each question must be an object with a string id');
  if(seenQuestions.has(question.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_QUESTION_ID',questionId:question.id,message:'Duplicate question id is represented once in the mechanical impact projection.'});continue;}
  seenQuestions.add(question.id);
  questions.push({id:question.id,text:typeof question.text==='string'?question.text:'',blocking:question.blocking===true,answer:question.answer===undefined?null:question.answer,sourceRefs:sortedStrings(Array.isArray(question.sourceRefs)?question.sourceRefs:[])});
 }
 questions.sort((left,right)=>compareCodepoints(left.id,right.id));
 const collections=[],knownCollections=new Set();
 for(const name of CANONICAL_COLLECTIONS){
  if(!Object.hasOwn(model,name))continue;
  const items=model[name];
  if(!Array.isArray(items))fail('REQUIREMENTS_CONTEXT_INVALID',`model.${name} must be an array`);
  knownCollections.add(name);
  collections.push({name,items:normalizeObjectItems(items)});
 }
 for(const name of Object.keys(model).sort(compareCodepoints)){
  if(name==='sources'||knownCollections.has(name))continue;
  const items=model[name];
  if(!Array.isArray(items))continue;
  knownCollections.add(name);
  collections.push({name,items:normalizeObjectItems(items)});
 }
 const idOwners=new Map();
 for(const {name:collection,items} of collections)for(const item of items){
  if(!idOwners.has(item.id))idOwners.set(item.id,{collection,ownerId:null});
  for(const key of ['fields','inputFields'])for(const child of Array.isArray(item[key])?item[key]:[]){
   if(isObject(child)&&typeof child.id==='string'&&child.id&&!idOwners.has(child.id))idOwners.set(child.id,{collection,ownerId:item.id});
  }
 }
 return {sources,sourceById,questions,collections,knownCollections,idOwners};
}

// ---------------------------------------------------------------------------
// Explicit source-range selection. Absent selection means "deliver every full
// source exactly"; an explicit empty selection means "reference only, paged
// delivery happens through the existing tools".
// ---------------------------------------------------------------------------
function requireRange(source,start,end,code='REQUIREMENTS_CONTEXT_SOURCE_RANGE_INVALID'){
 if(!isSafeIndex(start)||!isSafeIndex(end)||start<0||end<=start||end>source.text.length)fail(code,`Source range [${start},${end}) is not a nonempty UTF-16 range inside ${source.id}`);
}
function parseRange(range){
 if(Array.isArray(range)){if(range.length!==2)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','A source range must be [start,end]');return [range[0],range[1]];}
 if(isObject(range)){
  const keys=Object.keys(range);
  if(keys.some(key=>!['start','end'].includes(key)))fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','A source range object accepts only start and end');
  return [range.start,range.end];
 }
 fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','A source range must be [start,end] or {start,end}');
}
// A caller may pass one range or an array of ranges per source. [[a,b],[c,d]] is a
// list; [a,b] is one range. Anything else is rejected by parseRange.
const rangesOf=value=>{
 if(!Array.isArray(value))return [value];
 if(value.length===2&&value.every(item=>typeof item==='number'))return [value];
 return value;
};
function mergeRanges(ranges){ const sorted=ranges.slice().sort((left,right)=>left[0]-right[0]||left[1]-right[1]),merged=[];
 for(const [start,end] of sorted){
  const last=merged.at(-1);
  if(last&&start<=last[1])last[1]=Math.max(last[1],end);
  else merged.push([start,end]);
 }
 return merged;
}
function normalizeSourceRanges(sourceRanges,{sources,sourceById},diagnostics,{whenOmitted='all'}={}){
 const provided=sourceRanges!==undefined&&sourceRanges!==null;
 const requested=new Map();
 if(!provided&&whenOmitted==='none')return {provided:false,requested,requestedSourceCount:0,requiredSourceChars:0};
 const add=(sourceId,range)=>{
  const source=sourceById.get(sourceId);
  if(!source)fail('REQUIREMENTS_CONTEXT_SOURCE_UNKNOWN',`Selected source ${String(sourceId)} is not in the preserved source set`);
  const [start,end]=parseRange(range);
  requireRange(source,start,end);
  const list=requested.get(sourceId)??[];
  list.push([start,end]);
  requested.set(sourceId,list);
 };
 if(!provided){
  for(const source of sources)if(source.text.length)requested.set(source.id,[[0,source.text.length]]);
 }else if(sourceRanges instanceof Map){
  for(const [sourceId,ranges] of sourceRanges)for(const range of rangesOf(ranges))add(String(sourceId),range);
 }else if(Array.isArray(sourceRanges)){
  for(const item of sourceRanges){
   if(Array.isArray(item)){if(item.length!==3)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','Source range tuples must be [sourceId,start,end]');add(String(item[0]),[item[1],item[2]]);}
   else if(isObject(item)&&typeof item.sourceId==='string'&&Object.hasOwn(item,'start')&&Object.hasOwn(item,'end'))add(item.sourceId,[item.start,item.end]);
   else fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','sourceRanges arrays must contain {sourceId,start,end} or [sourceId,start,end]');
  }
 }else if(isObject(sourceRanges)){
  for(const [sourceId,ranges] of Object.entries(sourceRanges))for(const range of rangesOf(ranges))add(sourceId,range);
 }else fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','sourceRanges must be a Map, array, object or omitted');
 let rangeCount=0;
 for(const [sourceId,list] of requested){const merged=mergeRanges(list);rangeCount+=merged.length;requested.set(sourceId,merged);}
 if(rangeCount>MAX_REQUESTED_RANGES)fail('REQUIREMENTS_CONTEXT_INVALID',`sourceRanges exceeds ${MAX_REQUESTED_RANGES} merged ranges`);
 const requestedSourceCount=[...requested.values()].filter(ranges=>ranges.length).length;
 const requiredSourceChars=[...requested.values()].flat().reduce((sum,[start,end])=>sum+(end-start),0);
 return {provided,requested,requestedSourceCount,requiredSourceChars};
}

// ---------------------------------------------------------------------------
// Mechanical symbol index / question impacts. These mirror the compiler's first
// request projections but are sorted deterministically and never truncate the
// affected-id relation silently.
// ---------------------------------------------------------------------------
function deriveSymbolIndex(model){
 const entries=[];
 for(const {name:collection,items} of model.collections)for(const item of items){
  entries.push({id:item.id,collection,kind:'top-level',ownerId:null});
  if(entries.length>=128)return {entries:entries.slice(0,128),truncated:true,note:DEFAULT_SYMBOL_NOTE};
  for(const key of ['fields','inputFields'])for(const child of Array.isArray(item[key])?item[key]:[]){
   if(!isObject(child)||typeof child.id!=='string'||!child.id)continue;
   entries.push({id:child.id,collection,kind:key,ownerId:item.id});
   if(entries.length>=128)return {entries:entries.slice(0,128),truncated:true,note:DEFAULT_SYMBOL_NOTE};
  }
 }
 return {entries,truncated:false,note:DEFAULT_SYMBOL_NOTE};
}
function normalizeSymbolIndex(symbolIndex,model,diagnostics){
 if(symbolIndex===undefined||symbolIndex===null){
  const derived=deriveSymbolIndex(model);
  return {provided:false,entries:derived.entries,truncated:derived.truncated,note:derived.note};
 }
 const entriesInput=Array.isArray(symbolIndex)?symbolIndex:(isObject(symbolIndex)&&Array.isArray(symbolIndex.entries)?symbolIndex.entries:null);
 if(!entriesInput)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','symbolIndex must be an array or {entries,truncated,note}');
 if(entriesInput.length>MAX_SYMBOL_ENTRIES)fail('REQUIREMENTS_CONTEXT_INVALID',`symbolIndex exceeds ${MAX_SYMBOL_ENTRIES} entries`);
 const entries=[],seen=new Set();
 for(const raw of entriesInput){
  if(!isObject(raw)||typeof raw.id!=='string'||!raw.id||typeof raw.collection!=='string'||!raw.collection){
   pushDiagnostic(diagnostics,{code:'SYMBOL_ENTRY_INVALID',message:'A symbol index entry needs string id and collection; it was omitted.'});
   continue;
  }
  if(!model.knownCollections.has(raw.collection)){
   pushDiagnostic(diagnostics,{code:'SYMBOL_COLLECTION_UNKNOWN',objectId:raw.id,message:'A symbol index entry references a collection that is not part of the current model; it was omitted.'});
   continue;
  }
  const owner=model.idOwners.get(raw.id);
  if(!owner||owner.collection!==raw.collection){
   pushDiagnostic(diagnostics,{code:'SYMBOL_ENTRY_STALE',objectId:raw.id,message:'A symbol index entry is not declared by the current model in that collection; it was omitted.'});
   continue;
  }
  if(seen.has(raw.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_SYMBOL_ID',objectId:raw.id,message:'Duplicate symbol id is indexed once.'});continue;}
  seen.add(raw.id);
  entries.push({id:raw.id,collection:raw.collection,kind:typeof raw.kind==='string'&&raw.kind?raw.kind:'top-level',ownerId:raw.ownerId===null||raw.ownerId===undefined?null:String(raw.ownerId)});
 }
 entries.sort((left,right)=>compareCodepoints(left.collection,right.collection)||compareCodepoints(left.id,right.id)||compareCodepoints(left.kind,right.kind)||compareCodepoints(left.ownerId??'',right.ownerId??''));
 return {provided:true,entries,truncated:symbolIndex.truncated===true,note:typeof symbolIndex.note==='string'&&symbolIndex.note?symbolIndex.note:DEFAULT_SYMBOL_NOTE};
}
function buildQuestionImpacts(model,diagnostics){
 const byId=new Map();
 for(const question of model.questions){
  if(byId.has(question.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_QUESTION_IMPACT',questionId:question.id,message:'Duplicate unanswered question is projected once.'});continue;}
  byId.set(question.id,question);
 }
 const impacts=[];
 for(const question of sortById([...byId.values()])){
  if(question.answer)continue;
  const refs=new Set(question.sourceRefs),affected=[];
  for(const {name,items} of model.collections)for(const item of items){
   if(!Array.isArray(item.sourceRefs))continue;
   if(item.sourceRefs.some(ref=>refs.has(ref)))affected.push(`${name}:${item.id}`);
  }
  impacts.push({
   ref:`question.impact:${question.id}`,
   questionId:question.id,
   text:question.text,
   sourceRefs:[...refs].sort(compareCodepoints),
   affectedObjectIds:sortedStrings(affected),
   impactNote:IMPACT_NOTE,
  });
 }
 return impacts;
}

// ---------------------------------------------------------------------------
// Exact fragments. Every exact source range is registered once and referenced by
// hash/range afterwards; duplicate or covered ranges reuse the same fragment.
// ---------------------------------------------------------------------------
function createFragmentRegistry({sourceById}){
 const fragments=new Map(),bySource=new Map();
 function register(sourceId,start,end,origin){
  const source=sourceById.get(sourceId);
  if(!source)fail('REQUIREMENTS_CONTEXT_SOURCE_UNKNOWN',`Source ${String(sourceId)} is not in the preserved source set`);
  requireRange(source,start,end);
  const existing=(bySource.get(sourceId)??[]).find(fragment=>fragment.start<=start&&end<=fragment.end);
  if(existing){existing.origins.add(origin);return existing.ref;}
  const key=`${sourceId}\u0000${start}\u0000${end}`,duplicate=fragments.get(key);
  if(duplicate){duplicate.origins.add(origin);return duplicate.ref;}
  const text=source.text.slice(start,end);
  const fragment={
   ref:`source.fragment:${sourceId}:${start}:${end}:${hashBytes(text).slice(0,16)}`,
   sourceId,sourceKind:source.kind,start,end,sourceHash:source.sourceHash,textHash:hashBytes(text),text,
   origins:new Set([origin]),
  };
  fragments.set(key,fragment);
  const list=bySource.get(sourceId)??[];
  list.push(fragment);
  bySource.set(sourceId,list);
  return fragment.ref;
 }
 function list(){
  return [...fragments.values()].sort((left,right)=>compareCodepoints(left.sourceId,right.sourceId)||left.start-right.start||left.end-right.end||compareCodepoints(left.textHash,right.textHash));
 }
 return {register,list};
}

// ---------------------------------------------------------------------------
// Pending source-interpretation dispositions. Evidence text is delivered through
// the shared exact-fragment registry; the unit only carries reversible refs.
// ---------------------------------------------------------------------------
function normalizeDispositions(questionDispositionEvaluation,registry,sourceById,diagnostics){
 if(questionDispositionEvaluation===undefined||questionDispositionEvaluation===null)return {provided:false,pending:[],summary:null};
 if(!isObject(questionDispositionEvaluation))fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID','questionDispositionEvaluation must be an object or null');
 const rawPending=questionDispositionEvaluation.pendingSourceResolutions===undefined?[]:questionDispositionEvaluation.pendingSourceResolutions;
 if(!Array.isArray(rawPending))fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID','pendingSourceResolutions must be an array');
 if(rawPending.length>MAX_DISPOSITIONS)fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID',`pendingSourceResolutions exceeds ${MAX_DISPOSITIONS}`);
 const pending=[],seen=new Set();
 for(const raw of rawPending){
  if(!isObject(raw)||typeof raw.id!=='string'||!raw.id)fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID','Each pending disposition needs a string id');
  if(!Array.isArray(raw.sourceEvidence))fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID','Each pending disposition needs an exact sourceEvidence array');
  if(seen.has(raw.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_DISPOSITION_ID',objectId:raw.id,message:'Duplicate pending disposition is delivered once.'});continue;}
  seen.add(raw.id);
  const sourceEvidence=[],deps=[];
  for(const evidence of raw.sourceEvidence){
   if(!isObject(evidence)||typeof evidence.sourceId!=='string')fail('REQUIREMENTS_CONTEXT_DISPOSITION_INVALID','sourceEvidence entries need a sourceId');
   const source=sourceById.get(evidence.sourceId);
   if(!source)fail('REQUIREMENTS_CONTEXT_DISPOSITION_EVIDENCE_INVALID',`Disposition evidence cites unknown source ${evidence.sourceId}`);
   let start,end;
   if(isSafeIndex(evidence.start)&&isSafeIndex(evidence.end)){start=evidence.start;end=evidence.end;}
   else if(typeof evidence.text==='string'){
    start=source.text.indexOf(evidence.text);
    if(start<0||source.text.indexOf(evidence.text,start+1)!==-1)fail('REQUIREMENTS_CONTEXT_DISPOSITION_EVIDENCE_INVALID','A quote-only disposition evidence must match exactly once in its source; otherwise supply its exact UTF-16 range');
    end=start+evidence.text.length;
   }else fail('REQUIREMENTS_CONTEXT_DISPOSITION_EVIDENCE_INVALID','Disposition evidence needs an exact start/end or exact text');
   requireRange(source,start,end,'REQUIREMENTS_CONTEXT_DISPOSITION_EVIDENCE_INVALID');
   const text=source.text.slice(start,end);
   if(typeof evidence.text==='string'&&evidence.text!==text)fail('REQUIREMENTS_CONTEXT_DISPOSITION_EVIDENCE_INVALID','Disposition evidence text must equal the preserved source range exactly');
   const textRef=registry.register(source.id,start,end,'disposition_evidence');
   deps.push(textRef);
   sourceEvidence.push({sourceId:source.id,start,end,textRef,textHash:hashBytes(text)});
  }
  const entry={
   ref:`disposition:${raw.id}`,
   id:raw.id,
   ...(typeof raw.questionId==='string'?{questionId:raw.questionId}:{}),
   ...(typeof raw.questionHash==='string'?{questionHash:raw.questionHash}:{}),
   ...(typeof raw.sourcesHash==='string'?{sourcesHash:raw.sourcesHash}:{}),
   ...(typeof raw.proposalHash==='string'?{proposalHash:raw.proposalHash}:{}),
   status:typeof raw.status==='string'?raw.status:'pending_review',
   sourceEvidence,
   ...(typeof raw.rationale==='string'?{rationale:raw.rationale}:{}),
   ...(raw.decision!==undefined?{decision:cloneJSON(raw.decision)}:{}),
  };
  pending.push({ref:entry.ref,entry,deps});
 }
 pending.sort((left,right)=>compareCodepoints(left.ref,right.ref));
 const summary={
  ref:'dispositions.summary',
  provided:true,
  pendingCount:pending.length,
  acceptedCount:Array.isArray(questionDispositionEvaluation.acceptedSourceResolutions)?questionDispositionEvaluation.acceptedSourceResolutions.length:0,
  staleCount:Array.isArray(questionDispositionEvaluation.staleSourceResolutions)?questionDispositionEvaluation.staleSourceResolutions.length:0,
  rejectedCount:Array.isArray(questionDispositionEvaluation.rejectedSourceResolutions)?questionDispositionEvaluation.rejectedSourceResolutions.length:0,
  supersededCount:Array.isArray(questionDispositionEvaluation.supersededSourceResolutions)?questionDispositionEvaluation.supersededSourceResolutions.length:0,
  needsInformationQuestionIds:sortedStrings(Array.isArray(questionDispositionEvaluation.needsInformationQuestionIds)?questionDispositionEvaluation.needsInformationQuestionIds:[]),
  ...(typeof questionDispositionEvaluation.pendingDispositionSetHash==='string'?{pendingDispositionSetHash:questionDispositionEvaluation.pendingDispositionSetHash}:{}),
  ...(typeof questionDispositionEvaluation.dispositionSetHash==='string'?{dispositionSetHash:questionDispositionEvaluation.dispositionSetHash}:{}),
  ...(typeof questionDispositionEvaluation.readyForReview==='boolean'?{readyForReview:questionDispositionEvaluation.readyForReview}:{}),
 };
 return {provided:true,pending,summary};
}

// ---------------------------------------------------------------------------
// Rule obligations from the evaluated source-obligation ledger. Exact spans and
// rule-evidence basis ranges are delivered as shared exact fragments; the unit
// carries the clause identity and reversible refs.
// ---------------------------------------------------------------------------
function normalizeObligations(obligations,registry,sourceById,diagnostics){
 if(obligations===undefined||obligations===null)return {provided:false,items:[]};
 const itemsInput=Array.isArray(obligations)?obligations:(isObject(obligations)&&Array.isArray(obligations.items)?obligations.items:null);
 if(!itemsInput)fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID','obligations must be an array or an evaluated ledger with items');
 if(itemsInput.length>MAX_OBLIGATIONS)fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`obligations exceeds ${MAX_OBLIGATIONS}`);
 const items=[],seen=new Set();
 for(const raw of itemsInput){
  if(!isObject(raw)||typeof raw.id!=='string'||!raw.id)fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID','Each obligation needs a string id');
  if(!isObject(raw.sourceSpan)||typeof raw.sourceSpan.sourceId!=='string')fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID','Each obligation needs an exact sourceSpan {sourceId,start,end}');
  if(seen.has(raw.id)){pushDiagnostic(diagnostics,{code:'DUPLICATE_OBLIGATION_ID',objectId:raw.id,message:'Duplicate obligation is delivered once.'});continue;}
  seen.add(raw.id);
  const source=sourceById.get(raw.sourceSpan.sourceId);
  if(!source)fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`Obligation ${raw.id} cites a source that is not preserved`);
  requireRange(source,raw.sourceSpan.start,raw.sourceSpan.end,'REQUIREMENTS_CONTEXT_OBLIGATION_INVALID');
  if(typeof raw.sourceSpan.text==='string'&&raw.sourceSpan.text!==source.text.slice(raw.sourceSpan.start,raw.sourceSpan.end))fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`Obligation ${raw.id} span text must equal the preserved source range exactly`);
  const textRef=registry.register(source.id,raw.sourceSpan.start,raw.sourceSpan.end,'obligation');
  const deps=[textRef];
  const ruleEvidence=[];
  for(const evidence of Array.isArray(raw.ruleEvidence)?raw.ruleEvidence:[]){
   if(!isObject(evidence)||typeof evidence.objectId!=='string')fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`Obligation ${raw.id} ruleEvidence needs objectId`);
   const basis=[];
   for(const span of Array.isArray(evidence.basis)?evidence.basis:[]){
    if(!isObject(span)||typeof span.sourceId!=='string')fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`Obligation ${raw.id} ruleEvidence basis needs sourceId/start/end`);
    const basisSource=sourceById.get(span.sourceId);
    if(!basisSource)fail('REQUIREMENTS_CONTEXT_OBLIGATION_INVALID',`Obligation ${raw.id} ruleEvidence cites a source that is not preserved`);
    requireRange(basisSource,span.start,span.end,'REQUIREMENTS_CONTEXT_OBLIGATION_INVALID');
    const basisRef=registry.register(basisSource.id,span.start,span.end,'obligation');
    deps.push(basisRef);
    basis.push({sourceId:basisSource.id,start:span.start,end:span.end,textRef:basisRef,textHash:hashBytes(basisSource.text.slice(span.start,span.end))});
   }
   ruleEvidence.push({
    ...(typeof evidence.path==='string'?{path:evidence.path}:{}),
    objectId:evidence.objectId,
    ...(typeof evidence.form==='string'?{form:evidence.form}:{}),
    basis,
    assumptions:sortedStrings(Array.isArray(evidence.assumptions)?evidence.assumptions:[]),
   });
  }
  const entry={
   ref:`obligation:${raw.id}`,
   id:raw.id,
   ...(typeof raw.kind==='string'?{kind:raw.kind}:{}),
   ...(isSafeIndex(raw.ordinal)?{ordinal:raw.ordinal}:{}),
   ...(typeof raw.representation==='string'?{representation:raw.representation}:{}),
   sourceSpan:{sourceId:source.id,sourceHash:source.sourceHash,start:raw.sourceSpan.start,end:raw.sourceSpan.end,textRef,textHash:hashBytes(source.text.slice(raw.sourceSpan.start,raw.sourceSpan.end))},
   objectRefs:(Array.isArray(raw.objectRefs)?raw.objectRefs:[]).flatMap(ref=>{
    if(!isObject(ref)||typeof ref.id!=='string'||!ref.id){pushDiagnostic(diagnostics,{code:'OBLIGATION_OBJECT_REF_INVALID',objectId:raw.id,message:'A rule obligation objectRef without a string id was omitted.'});return [];}
    return [{id:ref.id,...(typeof ref.objectHash==='string'?{objectHash:ref.objectHash}:{})}];
   }).sort((left,right)=>compareCodepoints(left.id,right.id)),
   questionIds:sortedStrings(Array.isArray(raw.questionIds)?raw.questionIds:[]),
   ruleEvidence,
   ...(typeof raw.note==='string'?{note:raw.note}:{}),
  };
  items.push({entry,deps:[...new Set(deps)]});
 }
 items.sort((left,right)=>compareCodepoints(left.entry.sourceSpan.sourceId,right.entry.sourceSpan.sourceId)||left.entry.sourceSpan.start-right.entry.sourceSpan.start||left.entry.sourceSpan.end-right.entry.sourceSpan.end||((left.entry.ordinal??0)-(right.entry.ordinal??0))||compareCodepoints(left.entry.id,right.entry.id));
 return {provided:true,items};
}

// ---------------------------------------------------------------------------
// Complete objects are delivered only when the caller explicitly designates them
// as must-read exact objects. They are never partially serialized.
// ---------------------------------------------------------------------------
function normalizeExactObjects(exactObjects,diagnostics){
 if(exactObjects===undefined||exactObjects===null)return {provided:false,objects:[]};
 const input=Array.isArray(exactObjects)?exactObjects:(isObject(exactObjects)&&Array.isArray(exactObjects.objects)?exactObjects.objects:null);
 if(!input)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID','exactObjects must be an array or {objects}');
 if(input.length>MAX_EXACT_OBJECTS)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`exactObjects exceeds ${MAX_EXACT_OBJECTS}`);
 const objects=[],seen=new Set();
 for(const raw of input){
  if(!isObject(raw)||typeof raw.collection!=='string'||!raw.collection||typeof raw.id!=='string'||!raw.id)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID','Each exact object needs string collection and id');
  if(!isObject(raw.value))fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} needs a complete object value`);
  const forbidden=[];
  const walk=(value,depth=0)=>{
   if(depth>256)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} exceeds the JSON nesting limit`);
   if(!value||typeof value!=='object')return;
   for(const [key,child] of Object.entries(value)){if(FORBIDDEN_KEYS.has(key))forbidden.push(key);walk(child,depth+1);}
  };
  walk(raw.value);
  if(forbidden.length)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} contains reserved property keys`);
  let value;
  try{value=cloneJSON(raw.value);}catch{fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} must be plain JSON`);}
  let serialized;
  try{serialized=JSON.stringify(value);}catch{fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} must be plain JSON`);}
  if(typeof serialized!=='string')fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} must be plain JSON`);
  const objectHash=hashBytes(serialized);
  if(typeof raw.objectHash==='string'&&raw.objectHash!==objectHash)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Exact object ${raw.collection}/${raw.id} does not match its provided objectHash`);
  const key=`${raw.collection}\u0000${raw.id}`;
  if(seen.has(key)){pushDiagnostic(diagnostics,{code:'DUPLICATE_EXACT_OBJECT',objectId:raw.id,message:'Duplicate exact object is delivered once.'});continue;}
  seen.add(key);
  objects.push({collection:raw.collection,id:raw.id,objectHash,value,valueChars:serialized.length});
 }
 objects.sort((left,right)=>compareCodepoints(left.collection,right.collection)||compareCodepoints(left.id,right.id));
 return {provided:true,objects};
}

// ---------------------------------------------------------------------------
// T12 partial-object delivery. A paged object read transports one exact JSON
// slice of one current object version; the manifest records that page identity
// (range/hash), never a same-batch write grant. Complete objects stay in
// exactObjects; a started-but-incomplete object is an explicit unread gap.
// ---------------------------------------------------------------------------
function objectEntryFor(model,collection,id,diagnostics){
 const target=model.collections.find(item=>item.name===collection);
 if(!target){pushDiagnostic(diagnostics,{code:'OBJECT_PAGE_COLLECTION_UNKNOWN',objectId:id,message:'Object page collection is not part of the current model; the page was omitted from the manifest.'});return null;}
 const value=target.items.find(item=>item.id===id);
 if(!value){pushDiagnostic(diagnostics,{code:'OBJECT_PAGE_UNKNOWN',objectId:id,message:'Object page id is not declared in that collection; the page was omitted from the manifest.'});return null;}
 const encoded=JSON.stringify(value),objectHash=hashBytes(encoded);
 return {collection,id,value,encoded,objectHash,totalChars:encoded.length};
}
function normalizeObjectPages(objectPages,model,diagnostics,origin){
 if(objectPages===undefined||objectPages===null)return [];
 if(!Array.isArray(objectPages))fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID','objectPages must be an array of exact page ranges');
 if(objectPages.length>MAX_EXACT_OBJECTS)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`objectPages exceeds ${MAX_EXACT_OBJECTS}`);
 const pages=[],seen=new Set();
 for(const raw of objectPages){
  if(!isObject(raw)||typeof raw.collection!=='string'||!raw.collection||typeof raw.id!=='string'||!raw.id)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID','Each object page needs string collection and id');
  if(!isSafeIndex(raw.start)||!isSafeIndex(raw.end)||raw.start<0||raw.end<=raw.start)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Object page ${raw.collection}/${raw.id} needs a nonempty UTF-16 range`);
  // The delivered page is always described by the tool result that actually
  // carried it. When the current model still resolves that exact version we
  // re-hash it from the model; when a concurrent publish replaced the version we
  // preserve the delivered page identity (old hash/textHash) instead of silently
  // re-labelling it as the new version.
  const current=objectEntryFor(model,raw.collection,raw.id,[]);
  const providedHash=typeof raw.objectHash==='string'?raw.objectHash:null;
  const providedTextHash=typeof raw.textHash==='string'?raw.textHash:null;
  const providedTotal=isSafeIndex(raw.totalChars)?raw.totalChars:null;
  let objectHash,totalChars,textHash,stale=false;
  if(current&&(!providedHash||providedHash===current.objectHash)){
   objectHash=current.objectHash;totalChars=current.totalChars;
   if(raw.end>totalChars)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Object page ${raw.collection}/${raw.id} range exceeds the current object`);
   textHash=hashBytes(current.encoded.slice(raw.start,raw.end));
  }else{
   if(!providedHash||!providedTextHash||!providedTotal){pushDiagnostic(diagnostics,{code:'OBJECT_PAGE_UNRESOLVED',objectId:raw.id,message:'An object page could not be resolved against the current model and carries no self-describing identity; it was omitted from the manifest.'});continue;}
   if(raw.end>providedTotal)fail('REQUIREMENTS_CONTEXT_OBJECT_INVALID',`Object page ${raw.collection}/${raw.id} range exceeds its delivered totalChars`);
   objectHash=providedHash;totalChars=providedTotal;textHash=providedTextHash;stale=true;pushDiagnostic(diagnostics,{code:'OBJECT_PAGE_STALE_VERSION',objectId:raw.id,message:'An object page was delivered for an earlier object version; its exact delivered hash is preserved in the manifest, not relabelled as the current version.'});
  }
  const ref=`object.page:${raw.collection}:${raw.id}@${objectHash.slice(0,16)}:${raw.start}:${raw.end}`;
  if(seen.has(ref)){pushDiagnostic(diagnostics,{code:'DUPLICATE_OBJECT_PAGE',objectId:raw.id,message:'Duplicate object page is delivered once.'});continue;}
  seen.add(ref);
  pages.push({kind:'object_page',ref,origin,collection:raw.collection,id:raw.id,objectHash,totalChars,start:raw.start,end:raw.end,textHash,chars:raw.end-raw.start,stale,...(stale?{deliveredVersionStale:true}:{})});
 }
 pages.sort((left,right)=>compareCodepoints(left.collection,right.collection)||compareCodepoints(left.id,right.id)||left.start-right.start||left.end-right.end);
 return pages;
}
function normalizeObjectReadGaps(objectReadGaps,model,diagnostics){
 if(objectReadGaps===undefined||objectReadGaps===null)return [];
 if(!Array.isArray(objectReadGaps))fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','objectReadGaps must be an array');
 const gaps=[];
 for(const raw of objectReadGaps){
  if(!isObject(raw)||typeof raw.collection!=='string'||typeof raw.id!=='string'||!raw.id)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID','Each object read gap needs collection and id');
  const entry=objectEntryFor(model,raw.collection,raw.id,diagnostics);
  if(!entry)continue;
  const start=isSafeIndex(raw.start)?raw.start:0;
  const end=isSafeIndex(raw.end)?raw.end:(isSafeIndex(raw.nextOffset)?raw.nextOffset:0);
  if(end<0||end>entry.encoded.length)fail('REQUIREMENTS_CONTEXT_INPUT_INVALID',`Object read gap ${raw.collection}/${raw.id} is outside the current object`);
  gaps.push({kind:'object',ref:`object.gap:${raw.collection}:${raw.id}@${entry.objectHash.slice(0,16)}`,collection:raw.collection,id:raw.id,objectHash:entry.objectHash,totalChars:entry.totalChars,start,end,unreadChars:Math.max(0,entry.totalChars-end),nextOffset:isSafeIndex(raw.nextOffset)?raw.nextOffset:end,reason:typeof raw.reason==='string'&&raw.reason?raw.reason:'partial_read'});
 }
 gaps.sort((left,right)=>compareCodepoints(left.collection,right.collection)||compareCodepoints(left.id,right.id));
 return gaps;
}

// ---------------------------------------------------------------------------
// Block definitions and per-stage projection. Tool/rule separation is handled by
// the caller; this table only controls which context blocks a mode may send.
// ---------------------------------------------------------------------------
const BLOCK_DEFINITIONS=Object.freeze([
 {id:'sources.exact',kind:'source_exact',role:'required'},
 {id:'questions.impacts',kind:'question_impact',role:'required'},
 {id:'dispositions.pending',kind:'pending_disposition',role:'required'},
 {id:'obligations.rules',kind:'rule_obligation',role:'required'},
 {id:'objects.exact',kind:'object_exact',role:'required'},
 {id:'symbol.index',kind:'symbol_index',role:'required'},
 {id:'objects.pages',kind:'object_page',role:'mechanical'},
 {id:'dispositions.summary',kind:'disposition_summary',role:'mechanical'},
 {id:'sources.directory',kind:'source_directory',role:'mechanical'},
 {id:'objects.directory',kind:'object_directory',role:'mechanical'},
]);
const BLOCK_BY_ID=new Map(BLOCK_DEFINITIONS.map(definition=>[definition.id,definition]));
export const CONTEXT_STAGE_BLOCKS=Object.freeze({
 normal:Object.freeze(BLOCK_DEFINITIONS.map(definition=>definition.id)),
 intent_skeleton:Object.freeze(['sources.exact','questions.impacts','dispositions.pending','dispositions.summary','sources.directory','objects.pages']),
 repair:Object.freeze(['symbol.index','sources.directory']),
});
const blockShell=definition=>({id:definition.id,kind:definition.kind,role:definition.role,required:definition.role==='required',entries:[]});

function sourceDeliveryFor({provided,requested,priorRequested,required,requiredProvided,sources,registryFragments,includedFragments,stage,priorProvided}){
 const exactAllowed=stage!=='repair';
 // Required ranges are the must-read set (full preserved sources for a real
 // request); when the caller does not name a separate required set they fall
 // back to the ranges this request selects, preserving the historical contract.
 const requiredBySource=requiredProvided?required:(exactAllowed?requested:new Map());
 const priorBySource=new Map(),currentBySource=new Map();
 for(const fragment of registryFragments){
  if(!fragment.origins.has('prior_request'))continue;
  const list=priorBySource.get(fragment.sourceId)??[];list.push([fragment.start,fragment.end]);priorBySource.set(fragment.sourceId,list);
 }
 for(const fragment of includedFragments){
  if(!fragment.origins.has('source_request'))continue;
  const list=currentBySource.get(fragment.sourceId)??[];list.push([fragment.start,fragment.end]);currentBySource.set(fragment.sourceId,list);
 }
 let requiredSourceCount=0,requiredSourceChars=0,coveredSourceCount=0,coveredSourceChars=0,deliveredSourceChars=0,transportedSourceCount=0,transportedSourceChars=0,priorSourceCount=0,priorSourceChars=0;
 const missingSourceIds=[],unreadRanges=[];
 for(const source of sources){
  const requiredRanges=requiredBySource.get(source.id)??[];
  if(!requiredRanges.length)continue;
  requiredSourceCount++;
  requiredSourceChars+=requiredRanges.reduce((sum,[start,end])=>sum+(end-start),0);
  const delivered=mergeRanges([...(priorBySource.get(source.id)??[]),...(currentBySource.get(source.id)??[])]);
  const covered=delivered.reduce((sum,[start,end])=>sum+(end-start),0);
  deliveredSourceChars+=covered;
  const complete=requiredRanges.every(([start,end])=>delivered.some(([a,b])=>a<=start&&end<=b));
  if(complete){coveredSourceCount++;coveredSourceChars+=covered;}
  else{
   missingSourceIds.push(source.id);
   for(const [start,end] of requiredRanges)if(!delivered.some(([a,b])=>a<=start&&end<=b))unreadRanges.push({sourceId:source.id,start,end,sourceChars:end-start,reason:'unread_source'});
  }
  const currentRanges=currentBySource.get(source.id)??[];
  if(currentRanges.length){transportedSourceCount++;transportedSourceChars+=currentRanges.reduce((sum,[start,end])=>sum+(end-start),0);}
  const priorRanges=priorBySource.get(source.id)??[];
  if(priorRanges.length){priorSourceCount++;priorSourceChars+=mergeRanges(priorRanges).reduce((sum,[start,end])=>sum+(end-start),0);}
 }
 const coverageComplete=missingSourceIds.length===0;
 const mode=stage==='repair'?'reference_only':priorProvided?(coverageComplete?(transportedSourceCount?'inline_exact':'delivered_full'):transportedSourceCount?'paged_ranges':'reference_only'):!provided?'all_sources':requiredSourceCount?'explicit_ranges':'reference_only';
 return {mode,sourceCount:sources.length,requestedSourceCount:requiredSourceCount,requiredSourceChars,deliveredSourceCount:coveredSourceCount,deliveredSourceChars:coveredSourceChars,
  complete:coverageComplete,coverageComplete,missingSourceIds,
  transportedSourceCount,transportedSourceChars,priorSourceCount,priorSourceChars,unreadRanges,
  requiredSourceCount};
}

function addUnit(units,definition,entry,deps=[]){
 units.push({blockId:definition.id,ref:entry.ref,required:definition.role==='required',entry,deps});
}
function buildUnits(context){
 const {stage,model,requested,registry,dispositions,obligations,exactObjects,symbolIndex}=context;
 const allowed=new Set(CONTEXT_STAGE_BLOCKS[stage]);
 const units=[];
 if(allowed.has('sources.exact'))for(const fragment of registry.list()){
  // Only content transported by THIS request belongs to the request payload.
  // Prior/required fragments are delivery accounting only; re-sending them would
  // duplicate text already carried by earlier tool results.
  if(!fragment.origins.has('source_request'))continue;
  addUnit(units,BLOCK_BY_ID.get('sources.exact'),{
   ref:fragment.ref,sourceId:fragment.sourceId,sourceKind:fragment.sourceKind,start:fragment.start,end:fragment.end,
   sourceHash:fragment.sourceHash,textHash:fragment.textHash,text:fragment.text,
  });
 }
 if(allowed.has('questions.impacts'))for(const impact of buildQuestionImpacts(model,context.diagnostics))addUnit(units,BLOCK_BY_ID.get('questions.impacts'),impact);
 if(allowed.has('dispositions.pending')&&dispositions.provided)for(const pending of dispositions.pending)addUnit(units,BLOCK_BY_ID.get('dispositions.pending'),pending.entry,pending.deps);
 if(allowed.has('obligations.rules')&&obligations.provided)for(const obligation of obligations.items)addUnit(units,BLOCK_BY_ID.get('obligations.rules'),obligation.entry,obligation.deps);
 if(allowed.has('objects.exact')&&exactObjects.provided)for(const object of exactObjects.objects){
  addUnit(units,BLOCK_BY_ID.get('objects.exact'),{
   ref:`object.exact:${object.collection}:${object.id}@${object.objectHash.slice(0,16)}`,
   collection:object.collection,id:object.id,objectHash:object.objectHash,valueChars:object.valueChars,value:object.value,
  });
 }
 if(allowed.has('objects.pages'))for(const page of context.objectPages??[]){
  addUnit(units,BLOCK_BY_ID.get('objects.pages'),{
   ref:page.ref,collection:page.collection,id:page.id,objectHash:page.objectHash,totalChars:page.totalChars,
   start:page.start,end:page.end,textHash:page.textHash,chars:page.chars,
  });
 }
 if(allowed.has('symbol.index'))for(const entry of symbolIndex.entries){
  addUnit(units,BLOCK_BY_ID.get('symbol.index'),{ref:`symbol:${entry.id}`,id:entry.id,collection:entry.collection,kind:entry.kind,ownerId:entry.ownerId});
 }
 if(allowed.has('dispositions.summary')&&dispositions.provided)addUnit(units,BLOCK_BY_ID.get('dispositions.summary'),dispositions.summary);
 const priorRequested=context.priorRequested??{provided:false,requested:new Map()};
 if(allowed.has('sources.directory'))for(const source of model.sources){
  const ranges=requested.requested.get(source.id)??[];
  const full=ranges.length===1&&ranges[0][0]===0&&ranges[0][1]===source.text.length;
  const deliveredRanges=mergeRanges([...(priorRequested.requested.get(source.id)??[]),...ranges]);
  const deliveredFull=deliveredRanges.length===1&&deliveredRanges[0][0]===0&&deliveredRanges[0][1]===source.text.length;
  const delivery=stage==='repair'?'paged_reference':!deliveredRanges.length?'paged_reference':full?'inline_exact':deliveredFull?'delivered_full':'paged_ranges';
  addUnit(units,BLOCK_BY_ID.get('sources.directory'),{
   ref:`source.directory:${source.id}`,id:source.id,kind:source.kind,chars:source.text.length,sourceHash:source.sourceHash,delivery,
   requestedRanges:stage==='repair'?[]:ranges.map(([start,end])=>[start,end]),
   ...(priorRequested.provided?{deliveredRanges:stage==='repair'?[]:deliveredRanges.map(([start,end])=>[start,end])}:{}),
  });
 }
 if(allowed.has('objects.directory'))for(const {name:collection,items} of model.collections)for(const item of items){
  addUnit(units,BLOCK_BY_ID.get('objects.directory'),{ref:`object.directory:${collection}:${item.id}`,collection,id:item.id});
 }
 return units;
}

function gapFor(unit,reason,extra={}){
 const definition=BLOCK_BY_ID.get(unit.blockId);
 const gap={blockId:unit.blockId,kind:definition.kind,ref:unit.ref,required:unit.required,chars:jsonLength(unit.entry),reason,...extra};
 if(typeof unit.entry.sourceId==='string'){gap.sourceId=unit.entry.sourceId;gap.start=unit.entry.start;gap.end=unit.entry.end;}
 if(isSafeIndex(unit.entry.start)&&isSafeIndex(unit.entry.end))gap.sourceChars=unit.entry.end-unit.entry.start;
 if(typeof unit.entry.id==='string')gap.id=unit.entry.id;
 if(typeof unit.entry.collection==='string')gap.collection=unit.entry.collection;
 return gap;
}
function selectWithinBudget(units,limitChars){
 const state=new Map();
 const includedRefs=new Set();
 const gaps=[],includedUnits=[];
 let blockCount=0,serializedChars=0;
 const probe=unit=>{
  const existing=state.get(unit.blockId);
  const entryChars=jsonLength(unit.entry);
  if(existing&&existing.entries.length)return serializedChars+entryChars+1;
  const definition=BLOCK_BY_ID.get(unit.blockId);
  const emptyChars=jsonLength(blockShell(definition));
  return serializedChars+emptyChars+entryChars+(blockCount>0?1:2);
 };
 for(const unit of units){
  const dependencyGap=unit.deps.find(dep=>!includedRefs.has(dep));
  if(dependencyGap){
   gaps.push(gapFor(unit,'exact_fragment_missing',{missingRef:dependencyGap}));
   continue;
  }
  const nextChars=probe(unit);
  if(nextChars>limitChars){
   gaps.push(gapFor(unit,'context_budget'));
   continue;
  }
  const existing=state.get(unit.blockId);
  if(existing)existing.entries.push(unit.entry);
  else{state.set(unit.blockId,{entries:[unit.entry]});blockCount++;}
  serializedChars=nextChars;
  includedRefs.add(unit.ref);
  includedUnits.push(unit);
 }
 return {state,includedRefs,includedUnits,gaps,serializedChars};
}

function manifestFor(includedUnits,requestId){
 const manifest=[];
 for(const unit of includedUnits){
  if(unit.blockId==='sources.exact'){
   const entry=unit.entry;
   manifest.push({kind:'source_exact',ref:entry.ref,requestId,sourceId:entry.sourceId,sourceHash:entry.sourceHash,range:[entry.start,entry.end],chars:jsonLength(entry),textHash:entry.textHash});
  }else if(unit.blockId==='objects.exact'){
   const entry=unit.entry;
   manifest.push({kind:'object_exact',ref:entry.ref,requestId,collection:entry.collection,id:entry.id,objectHash:entry.objectHash,chars:jsonLength(entry)});
  }else if(unit.blockId==='objects.pages'){
   const entry=unit.entry;
   manifest.push({kind:'object_page',ref:entry.ref,requestId,collection:entry.collection,id:entry.id,objectHash:entry.objectHash,range:[entry.start,entry.end],chars:jsonLength(entry),textHash:entry.textHash,totalChars:entry.totalChars});
  }
 }
 return manifest;
}

function hoistCompactBlocks(blocks){
 return blocks.map(block=>{
  if(block.id!=='sources.exact'||!block.entries.length)return block;
  const sources={};
  for(const entry of block.entries)if(!sources[entry.sourceId])sources[entry.sourceId]={sourceHash:entry.sourceHash,sourceKind:entry.sourceKind};
  const ordered=Object.fromEntries(Object.keys(sources).sort(compareCodepoints).map(key=>[key,sources[key]]));
  return {...block,sources:ordered,entries:block.entries.map(({sourceHash,sourceKind,...entry})=>entry)};
 });
}
function contentIdentityHashFor(model){
 return hashBytes(stableStringify({
  sources:model.sources.map(source=>({id:source.id,sourceHash:source.sourceHash,chars:source.text.length})),
  collections:model.collections.map(collection=>({name:collection.name,items:collection.items.map(item=>({id:item.id,hash:hashBytes(JSON.stringify(item))}))})),
 }));
}
function boundedValues(values,max){
 return values.length<=max?values:values.slice(0,max);
}

/**
 * Verify that the exact source/object fragments a request claims in its
 * deliveryManifest are the ones the provider actually received. The verifier
 * reads the real messages (including tool results) and never trusts the plan:
 * a source page must appear verbatim in the inline exactSources or a tool text
 * result, and an object page must appear as a tool JSON fragment / native workset
 * object with the matching version hash. Inline question objects are accepted
 * from exactQuestions. It is a transport gate, not a read/write authority.
 * @param {object} assembly output of buildRequirementContext (schema/1)
 * @param {{messages?:Array,requestId?:string|null}} transport the request actually sent
 */
export function verifyRequestDelivery(assembly,{messages=[],requestId=null}={}){
 if(!isObject(assembly)||assembly.schema!==CONTEXT_ASSEMBLY_SCHEMA)fail('REQUIREMENTS_CONTEXT_DELIVERY_INPUT_INVALID','assembly must be an aisep-requirements-context-assembly/1 object');
 const manifest=Array.isArray(assembly.deliveryManifest)?assembly.deliveryManifest:[];
 const problems=[],checked=[];
 const exactSources=new Map(),exactQuestions=[],sourcePages=new Map(),toolData=[];
 for(const message of Array.isArray(messages)?messages:[]){
  if(!isObject(message)||typeof message.content!=='string')continue;
  if(message.role==='user'){
   let parsed=null;try{parsed=JSON.parse(message.content);}catch{parsed=null;}
   if(!isObject(parsed))continue;
   for(const source of Array.isArray(parsed.exactSources)?parsed.exactSources:[])if(isObject(source)&&typeof source.id==='string'&&typeof source.text==='string')exactSources.set(source.id,source);
   if(Array.isArray(parsed.exactQuestions))exactQuestions.push(...parsed.exactQuestions);
  }else if(message.role==='tool'){
   let parsed=null;try{parsed=JSON.parse(message.content);}catch{parsed=null;}
   const data=isObject(parsed)&&isObject(parsed.data)?parsed.data:null;
   if(data){
    toolData.push(data);
    if(typeof data.id==='string'&&data.encoding==='plain-text'&&typeof data.text==='string'&&isSafeIndex(data.offset)){
     const list=sourcePages.get(data.id)??[];list.push({start:data.offset,end:data.offset+data.text.length,text:data.text});sourcePages.set(data.id,list);
    }
   }
  }
 }
 // A source fragment may have been transported as one inline exact source or as
 // several contiguous tool pages. Coverage is computed from the buffered pages so
 // the manifest compares the exact delivered text range, never a hash summary.
 const sourceSegment=(sourceId,start,end,textHash)=>{
  const inline=exactSources.get(sourceId);
  if(inline&&inline.text.length>=end&&hashBytes(inline.text.slice(start,end))===textHash)return 'inline';
  const pages=(sourcePages.get(sourceId)??[]).slice().sort((left,right)=>left.start-right.start||left.end-right.end);
  let cursor=null;
  for(const page of pages){
   if(page.end<=start)continue;
   if(cursor===null){if(page.start>start)return null;cursor={start:page.start,end:page.end,text:page.text};}
   else{if(page.start>cursor.end)return null;if(page.end<=cursor.end)continue;cursor={start:cursor.start,end:page.end,text:cursor.text+page.text.slice(cursor.end-page.start)};}
   if(cursor.end>=end)return hashBytes(cursor.text.slice(start-cursor.start,end-cursor.start))===textHash?'tool':'hash_mismatch';
  }
  return null;
 };
 for(const entry of manifest){
  if(!isObject(entry)||typeof entry.ref!=='string'){problems.push({ref:null,reason:'manifest_entry_invalid'});continue;}
  if(entry.kind==='source_exact'){
   const via=sourceSegment(entry.sourceId,entry.range[0],entry.range[1],entry.textHash);
   if(via===null||via==='hash_mismatch')problems.push({ref:entry.ref,reason:via==='hash_mismatch'?'source_text_hash_mismatch':'source_text_not_transported',sourceId:entry.sourceId,range:entry.range});
   else checked.push({ref:entry.ref,kind:entry.kind,via});
  }else if(entry.kind==='object_page'){
   const direct=toolData.some(data=>data.id===entry.id&&data.encoding==='json-fragment'&&data.offset===entry.range[0]&&typeof data.text==='string'&&hashBytes(data.text)===entry.textHash&&data.text.length===entry.range[1]-entry.range[0]&&(typeof data.objectHash!=='string'||data.objectHash===entry.objectHash));
   const workset=toolData.some(data=>Array.isArray(data.objects)&&data.objects.some(object=>object&&object.id===entry.id&&object.objectHash===entry.objectHash&&hashBytes(JSON.stringify(object.value))===entry.objectHash&&entry.range[0]===0&&entry.range[1]===entry.totalChars));
   if(!direct&&!workset)problems.push({ref:entry.ref,reason:'object_page_not_transported',id:entry.id,range:entry.range});
   else checked.push({ref:entry.ref,kind:entry.kind,via:direct?'tool_page':'tool_workset'});
  }else if(entry.kind==='object_exact'){
   const inline=exactQuestions.some(question=>hashBytes(JSON.stringify(question))===entry.objectHash);
   const workset=toolData.some(data=>Array.isArray(data.objects)&&data.objects.some(object=>object&&object.id===entry.id&&object.objectHash===entry.objectHash&&hashBytes(JSON.stringify(object.value))===entry.objectHash));
   if(!inline&&!workset)problems.push({ref:entry.ref,reason:'object_value_not_transported',id:entry.id});
   else checked.push({ref:entry.ref,kind:entry.kind,via:inline?'inline':'tool_workset'});
  }else problems.push({ref:entry.ref,reason:'manifest_kind_unknown'});
 }
 const verified=problems.length===0;
 return {schema:REQUEST_DELIVERY_SCHEMA,verified,requestId:requestId??assembly.requestId??null,checked:checked.length,manifestCount:manifest.length,problems,checkedRefs:checked.map(item=>item.ref),transportNote:DELIVERY_NOTE};
}

/**
 * Offline control/compact arm comparison. Both arms must describe the same
 * preserved sources/objects, the same required refs, the same stage and the same
 * budget; only the transport organisation may differ. This never estimates a
 * savings rate.
 */
export function compareContextArms(control,compact){
 for(const [label,arm] of [['control',control],['compact',compact]])if(!isObject(arm)||arm.schema!==CONTEXT_ASSEMBLY_SCHEMA)fail('REQUIREMENTS_CONTEXT_LOSSLESS_INPUT_INVALID',`${label} must be an aisep-requirements-context-assembly/1 object`);
 const same=(left,right)=>stableStringify(left)===stableStringify(right);
 return {
  schema:'aisep-requirements-context-arms/1',
  modes:[control.mode??'control',compact.mode??'control'],
  sameStage:control.stage===compact.stage,
  sameRequiredSourceRefs:same(control.requiredSourceRefs??[],compact.requiredSourceRefs??[]),
  sameRequiredRefs:same(control.requiredRefs??[],compact.requiredRefs??[]),
  sameLimits:same(control.limits??{},compact.limits??{}),
  sameSourceIdentity:same(control.contentIdentityHash,compact.contentIdentityHash),
  controlLossless:verifyContextLossless(control,control).lossless,
  compactLossless:verifyContextLossless(compact,compact).lossless,
  transport:{controlChars:control.budget?.usedChars??0,compactChars:compact.budget?.usedChars??0,controlDeliveryVerified:Boolean(control.contextPlan?.complete),compactDeliveryVerified:Boolean(compact.contextPlan?.complete)},
  note:'Two-arm offline comparison only; identical source/object identity, expectations and budget. No token or cost savings rate is reported.',
 };
}

/**
 * - 首请求把 blocks 中需要的块映射到现有 user message 字段：sources.exact→exactSources/精确页、
 *   sources.directory→sourceDirectory、questions.impacts→questionImpact、symbol.index→symbolIndex、
 *   dispositions.pending→questionDispositionEvaluation.pendingSourceResolutions、
 *   obligations.rules→rule obligations 视图、objects.exact→完整对象、objects.directory→objectDirectory。
 * - output.complete=false / status='budget_gap' 时不得把上下文当作完整送达：gaps 逐条列出
 *   缺少的 ref/sourceId/range/字符数；调用方应停止本轮模型请求或申请更大预算，而不是静默使用。
 * - deliveryManifest 只是“本请求实际交付了哪些精确source/object片段”的事实账本，不授予任何
 *   后续读取、修改、验收或批准权限；跨HTTP仍需按现有规则重新交付并付费。
 * - requiredRefs 是完整无损上下文的必需ref集合；deliveredRefs/missingRequiredRefs 是本请求子集。
 * - usage 仅透传 provider 返回的数字；未知时保持 null/false，绝不用字符数估算token。
 *
 * Build a deterministic, budgeted, lossless-when-it-fits requirement context.
 * @param {object} options
 * @param {object} options.model preserved requirements model (sources + semantic collections)
 * @param {'intent_skeleton'|'normal'|'repair'} [options.stage='normal']
 * @param {object|null} [options.questionDispositionEvaluation]
 * @param {object|object[]|null} [options.symbolIndex]
 * @param {Map|object|Array} [options.sourceRanges] exact UTF-16 ranges to deliver; absent = every full source
 * @param {string|null} [options.deadlineAt]
 * @param {object} [options.limits] {maxContextChars, maxCalls, maxToolCalls, calls, toolCalls, callsRemaining, toolCallsRemaining, contextCharsRemaining}
 * @param {object|null} [options.obligations] evaluated source-obligation ledger or items
 * @param {Array|null} [options.exactObjects] complete must-read objects [{collection,id,value}]
 * @param {string|null} [options.requestId] request ownership stamped on deliveryManifest entries
 * @param {string|Date|null} [options.now] fake clock used only to evaluate an explicit deadlineAt
 * @param {object|null} [options.usage] provider usage passthrough; unknown stays unknown
 * @param {'control'|'compact'} [options.mode='control'] transport organisation only; content identity, required refs and budget are unchanged
 * @param {Map|object|Array} [options.priorSourceRanges] exact source ranges already transported by earlier provider requests (never re-sent)
 * @param {Map|object|Array} [options.requiredSourceRanges] must-read source ranges; the request is coverage-complete only when prior+current cover them
 * @param {Array} [options.objectPages] exact object JSON pages transported by THIS request [{collection,id,start,end}]
 * @param {Array} [options.priorObjectPages] exact object pages transported by earlier requests [{collection,id,start,end}]
 * @param {Array} [options.objectReadGaps] started-but-incomplete object reads [{collection,id,start,end,nextOffset}]
 */
export function buildRequirementContext({
 model,
 stage='normal',
 questionDispositionEvaluation=null,
 symbolIndex=null,
 sourceRanges=undefined,
 deadlineAt=null,
 limits={},
 obligations=null,
 exactObjects=null,
 requestId=null,
 now=null,
 usage=null,
 mode='control',
 priorSourceRanges=undefined,
 requiredSourceRanges=undefined,
 objectPages=null,
 priorObjectPages=null,
 objectReadGaps=null,
}={}){
 const normalizedStage=normalizeStage(stage);
 const normalizedMode=normalizeMode(mode);
 const normalizedRequestId=normalizeRequestId(requestId);
 const normalizedLimits=normalizeLimits(limits);
 const deadline=normalizeDeadline(deadlineAt,now);
 const normalizedUsage=normalizeUsage(usage);
 const diagnostics=[];
 const normalizedModel=normalizeModel(model,diagnostics);
 const requested=normalizeSourceRanges(sourceRanges,normalizedModel,diagnostics);
 const priorRequested=normalizeSourceRanges(priorSourceRanges,normalizedModel,diagnostics,{whenOmitted:'none'});
 const requiredRequested=normalizeSourceRanges(requiredSourceRanges,normalizedModel,diagnostics,{whenOmitted:'all'});
 const requiredProvided=requiredSourceRanges!==undefined&&requiredSourceRanges!==null;
 const normalizedObjectPages=normalizeObjectPages(objectPages,normalizedModel,diagnostics,'object_page');
 const normalizedPriorObjectPages=normalizeObjectPages(priorObjectPages,normalizedModel,diagnostics,'prior_object_page');
 const normalizedObjectReadGaps=normalizeObjectReadGaps(objectReadGaps,normalizedModel,diagnostics);
 const registry=createFragmentRegistry({sourceById:normalizedModel.sourceById});
 const allowed=new Set(CONTEXT_STAGE_BLOCKS[normalizedStage]);
 const exactAllowed=normalizedStage!=='repair';
 if(exactAllowed){
  for(const source of normalizedModel.sources){
   const ranges=requested.requested.get(source.id)??[];
   for(const [start,end] of ranges)registry.register(source.id,start,end,'source_request');
  }
 }
 // Prior transported ranges keep stable, reversible refs across requests so a
 // later request can prove what already reached a provider without resending it.
 for(const source of normalizedModel.sources){
  for(const [start,end] of priorRequested.requested.get(source.id)??[])registry.register(source.id,start,end,'prior_request');
  for(const [start,end] of requiredRequested.requested.get(source.id)??[])registry.register(source.id,start,end,'required');
 }
 const normalizedDispositions=allowed.has('dispositions.pending')||allowed.has('dispositions.summary')
  ?normalizeDispositions(questionDispositionEvaluation,registry,normalizedModel.sourceById,diagnostics)
  :{provided:false,pending:[],summary:null};
 const normalizedObligations=allowed.has('obligations.rules')
  ?normalizeObligations(obligations,registry,normalizedModel.sourceById,diagnostics)
  :{provided:false,items:[]};
 const normalizedObjects=allowed.has('objects.exact')?normalizeExactObjects(exactObjects,diagnostics):{provided:false,objects:[]};
 const normalizedSymbolIndex=allowed.has('symbol.index')?normalizeSymbolIndex(symbolIndex,normalizedModel,diagnostics):{provided:false,entries:[],truncated:false,note:DEFAULT_SYMBOL_NOTE};
 const units=buildUnits({stage:normalizedStage,model:normalizedModel,requested,priorRequested,objectPages:normalizedObjectPages,registry,dispositions:normalizedDispositions,obligations:normalizedObligations,exactObjects:normalizedObjects,symbolIndex:normalizedSymbolIndex,diagnostics});
 const selection=selectWithinBudget(units,normalizedLimits.limitChars);
 const gaps=selection.gaps;
 const fragmentsIncluded=registry.list().filter(fragment=>selection.includedRefs.has(fragment.ref));
 const sourceDelivery=sourceDeliveryFor({provided:requested.provided,requested:requested.requested,priorRequested,required:requiredRequested.requested,requiredProvided,sources:normalizedModel.sources,registryFragments:registry.list(),includedFragments:fragmentsIncluded,stage:normalizedStage,priorProvided:priorRequested.provided||requiredProvided});

 // Final blocks: content only; char accounting is added as derived metadata.
 let deliveredBlocks=BLOCK_DEFINITIONS.filter(definition=>allowed.has(definition.id)).flatMap(definition=>{
  const entries=(selection.state.get(definition.id)?.entries)??[];
  if(!entries.length)return [];
  return [{...blockShell(definition),entries}];
 });
 let fullBlocks=BLOCK_DEFINITIONS.filter(definition=>allowed.has(definition.id)).flatMap(definition=>{
  const block=blockShell(definition);
  const entries=units.filter(unit=>unit.blockId===definition.id).map(unit=>unit.entry);
  if(!entries.length)return [];
  return [{...block,entries}];
 });
 if(normalizedMode==='compact'){
  // Compact only hoists repeated source identity (sourceHash/sourceKind) out of
  // each fragment entry. Source text, ranges, hashes, objects, required refs and
  // the budget identity are unchanged; this is transport organisation only.
  deliveredBlocks=hoistCompactBlocks(deliveredBlocks);
  fullBlocks=hoistCompactBlocks(fullBlocks);
 }
 const deliveredCores=deliveredBlocks.map(({id,kind,role,required,entries})=>({id,kind,role,required,entries}));
 const fullCores=fullBlocks.map(({id,kind,role,required,entries})=>({id,kind,role,required,entries}));
 const contextChars=jsonLength(deliveredCores);
 const requiredChars=jsonLength(fullCores);
 const fullCharsByBlock=new Map(fullBlocks.map(block=>[block.id,jsonLength({id:block.id,kind:block.kind,role:block.role,required:block.required,entries:block.entries})]));
 const blocks=deliveredBlocks.map((block,index)=>{
  const blockChars=jsonLength(block);
  const usedAfter=jsonLength(deliveredCores.slice(0,index+1));
  return {...block,fullChars:fullCharsByBlock.get(block.id)??blockChars,chars:blockChars,budget:{limitChars:normalizedLimits.limitChars,usedAfter,remainingAfter:Math.max(0,normalizedLimits.limitChars-usedAfter)}};
 });
 const requiredRefs=units.filter(unit=>unit.required).map(unit=>unit.ref);
 const deliveredRefs=requiredRefs.filter(ref=>selection.includedRefs.has(ref));
 const missingRequiredRefs=requiredRefs.filter(ref=>!selection.includedRefs.has(ref));
 const manifestRaw=manifestFor(selection.includedUnits,normalizedRequestId).sort((left,right)=>compareCodepoints(left.kind,right.kind)||compareCodepoints(left.ref,right.ref));
 const deliveryManifest=(()=>{const seen=new Set();return manifestRaw.filter(item=>{const key=`${item.kind}\u0000${item.ref}`;if(seen.has(key))return false;seen.add(key);return true;});})();
 const deliveryManifestHash=hashBytes(stableStringify(deliveryManifest));
 const requiredSourceRefs=registry.list().filter(fragment=>fragment.origins.has('required')).map(fragment=>fragment.ref).sort(compareCodepoints);
 const priorRefs=[...new Set([...registry.list().filter(fragment=>fragment.origins.has('prior_request')).map(fragment=>fragment.ref),...normalizedPriorObjectPages.map(page=>page.ref)])].sort(compareCodepoints);
 const transportedRefs=deliveryManifest.map(item=>item.ref);
 const sentRefs=[...new Set([...priorRefs,...transportedRefs])].sort(compareCodepoints);
 const unreadGaps=[
  ...sourceDelivery.unreadRanges.map(range=>({kind:'source',ref:`source.gap:${range.sourceId}:${range.start}:${range.end}`,sourceId:range.sourceId,start:range.start,end:range.end,sourceChars:range.sourceChars,reason:range.reason})),
  ...normalizedObjectReadGaps,
 ].sort((left,right)=>compareCodepoints(left.kind,right.kind)||compareCodepoints(left.ref,right.ref));
 const coverageComplete=sourceDelivery.coverageComplete&&normalizedObjectReadGaps.length===0;
 const complete=gaps.length===0&&coverageComplete;
 const objectDelivery={transportedPages:normalizedObjectPages.length,priorPages:normalizedPriorObjectPages.length,readGaps:normalizedObjectReadGaps.length,
  transportedObjectHashes:[...new Set(normalizedObjectPages.map(page=>page.objectHash))].sort(compareCodepoints).slice(0,32),
  readGapObjects:normalizedObjectReadGaps.map(gap=>({id:gap.id,objectHash:gap.objectHash,nextOffset:gap.nextOffset,unreadChars:gap.unreadChars})).slice(0,32)};
 const coverage={
  complete:coverageComplete,
  sourceComplete:sourceDelivery.coverageComplete,
  requiredSourceCount:sourceDelivery.requiredSourceCount,
  requiredSourceChars:sourceDelivery.requiredSourceChars,
  coveredSourceCount:sourceDelivery.deliveredSourceCount,
  coveredSourceChars:sourceDelivery.deliveredSourceChars,
  missingSourceIds:sourceDelivery.missingSourceIds,
  unreadSourceChars:sourceDelivery.unreadRanges.reduce((sum,range)=>sum+range.sourceChars,0),
  unreadObjects:normalizedObjectReadGaps.length,
  unreadObjectChars:normalizedObjectReadGaps.reduce((sum,gap)=>sum+gap.unreadChars,0),
 };
 const contentIdentityHash=contentIdentityHashFor(normalizedModel);
 const boundedGaps=gaps.length>MAX_GAPS?gaps.slice(0,MAX_GAPS):gaps;
 const gapTotals={};
 for(const gap of gaps){const total=gapTotals[gap.blockId]??{count:0,chars:0};total.count++;total.chars+=gap.chars;gapTotals[gap.blockId]=total;}
 pushDiagnostic(diagnostics,{code:'CONTEXT_BUDGET',severity:'warning',message:`${gaps.length} context unit(s) were not delivered; every omission is explicit in gaps.`});
 const sortedDiagnostics=diagnostics.slice().sort((left,right)=>compareCodepoints(left.code,right.code)||compareCodepoints(left.message,right.message)||compareCodepoints(left.objectId??'',right.objectId??''));
 const diagnosticsTruncated=Boolean(diagnostics.truncated);
 const finalDiagnostics=sortedDiagnostics.slice(0,MAX_DIAGNOSTICS);
 const budget={
  limitChars:normalizedLimits.limitChars,
  usedChars:contextChars,
  contextChars,
  remainingChars:Math.max(0,normalizedLimits.limitChars-contextChars),
  requiredChars,
  shortfallChars:Math.max(0,requiredChars-normalizedLimits.limitChars),
  complete:gaps.length===0,
  blocks:blocks.length,
  gapCount:gaps.length,
  gapChars:jsonLength(boundedGaps),
  gapTotals,
  maxContextChars:normalizedLimits.maxContextChars,
  contextCharsRemaining:normalizedLimits.contextCharsRemaining,
  callsRemaining:normalizedLimits.callsRemaining,
  toolCallsRemaining:normalizedLimits.toolCallsRemaining,
 };
 const contentForHash={schema:CONTEXT_ASSEMBLY_SCHEMA,mode:normalizedMode,stage:normalizedStage,requestId:normalizedRequestId,sourceDelivery,
  blocks:deliveredCores,gaps:boundedGaps,deliveryManifest,requiredRefs,requiredSourceRefs,diagnostics:finalDiagnostics};
 const contextHash=hashBytes(stableStringify(contentForHash));
 const planBlocks=deliveredBlocks.map(({id,kind,role,required,entries})=>({id,kind,role,required,entryCount:entries.length,
  refs:boundedValues(entries.map(entry=>entry.ref),64),chars:jsonLength(entries)}));
 const contextPlan={
  schema:CONTEXT_PLAN_SCHEMA,
  mode:normalizedMode,
  stage:normalizedStage,
  requestId:normalizedRequestId,
  complete,
  status:complete?'assembled':gaps.length?'budget_gap':'coverage_gap',
  assemblyHash:contextHash,
  deliveryManifestHash,
  contentIdentityHash,
  blocks:planBlocks,
  ...(planBlocks.some(block=>block.refs.length<block.entryCount)?{blocksRefsTruncated:true}:{}),
  sentRefs:boundedValues(sentRefs,256),
  sentRefCount:sentRefs.length,
  ...(sentRefs.length>256?{sentRefsTruncated:true}:{}),
  transportedRefs:boundedValues(transportedRefs,256),
  transportedRefCount:transportedRefs.length,
  requiredSourceRefs:boundedValues(requiredSourceRefs,256),
  requiredSourceRefCount:requiredSourceRefs.length,
  gaps:boundedGaps,
  unreadGaps:boundedValues(unreadGaps,128),
  ...(unreadGaps.length>128?{unreadGapsTruncated:true}:{}),
  sourceDelivery:{mode:sourceDelivery.mode,requiredSourceCount:coverage.requiredSourceCount,requiredSourceChars:coverage.requiredSourceChars,coveredSourceCount:coverage.coveredSourceCount,coveredSourceChars:coverage.coveredSourceChars,missingSourceIds:coverage.missingSourceIds,transportedSourceCount:sourceDelivery.transportedSourceCount,transportedSourceChars:sourceDelivery.transportedSourceChars},
  objectDelivery:objectDelivery,
  budget:{limitChars:normalizedLimits.limitChars,requiredChars,usedChars:contextChars,remainingChars:budget.remainingChars},
  deadline:{state:deadline.state,remainingMs:deadline.remainingMs,now:deadline.now},
  authority:{grantsReadAuthority:false,grantsWriteAuthority:false,grantsApproval:false,note:PLAN_NOTE},
  note:ASSEMBLY_NOTE,
 };
 const output={
  schema:CONTEXT_ASSEMBLY_SCHEMA,
  mode:normalizedMode,
  stage:normalizedStage,
  requestId:normalizedRequestId,
  sourceDelivery,
  blocks,
  gaps:boundedGaps,
  ...(gaps.length>MAX_GAPS?{gapsTruncated:true,gapsOmitted:gaps.length-MAX_GAPS}:{}),
  deliveryManifest,
  deliveryManifestHash,
  requiredRefs,
  requiredSourceRefs,
  deliveredRefs,
  missingRequiredRefs,
  sentRefs,
  priorRefs,
  unreadGaps,
  coverage,
  objects:objectDelivery,
  complete,
  status:complete?'assembled':gaps.length?'budget_gap':'coverage_gap',
  contextPlan,
  assemblyHash:contextHash,
  contentIdentityHash,
  budget,
  limits:{maxContextChars:normalizedLimits.maxContextChars,maxCalls:normalizedLimits.maxCalls,maxToolCalls:normalizedLimits.maxToolCalls},
  deadlineAt:deadline.at,
  deadline:{state:deadline.state,passed:deadline.passed,remainingMs:deadline.remainingMs,now:deadline.now},
  remainingCalls:normalizedLimits.callsRemaining,
  remainingToolCalls:normalizedLimits.toolCallsRemaining,
  usage:normalizedUsage.usage,
  usageKnown:normalizedUsage.usageKnown,
  usageComplete:normalizedUsage.usageComplete,
  diagnostics:finalDiagnostics,
  ...(diagnosticsTruncated?{diagnosticsTruncated:true}:{}),
  contextHash,
  note:ASSEMBLY_NOTE,
 };
 return output;
}

// ---------------------------------------------------------------------------
// Lossless verification: every required ref must still resolve, exact source
// text/range must be byte-identical, and the delivery manifest must be honest.
// ---------------------------------------------------------------------------
const isSourceFragmentEntry=entry=>isObject(entry)&&typeof entry.sourceId==='string'&&isSafeIndex(entry.start)&&isSafeIndex(entry.end)&&typeof entry.text==='string';
const isExactObjectEntry=entry=>isObject(entry)&&typeof entry.collection==='string'&&typeof entry.id==='string'&&typeof entry.objectHash==='string'&&isObject(entry.value);
const isObjectPageEntry=entry=>isObject(entry)&&typeof entry.collection==='string'&&typeof entry.id==='string'&&typeof entry.objectHash==='string'&&isSafeIndex(entry.start)&&isSafeIndex(entry.end)&&typeof entry.textHash==='string';
function entryIndex(output){
 const index=new Map();
 for(const block of Array.isArray(output.blocks)?output.blocks:[]){
  if(!isObject(block)||!Array.isArray(block.entries))continue;
  for(const entry of block.entries)if(isObject(entry)&&typeof entry.ref==='string'){
   // Compact arms hoist the repeated source identity to the block. Rehydrate it
   // for verification so organisation never changes the verified content.
   const hoisted=block.sources&&isObject(block.sources)&&isObject(block.sources[entry.sourceId])?block.sources[entry.sourceId]:null;
   index.set(entry.ref,{block,entry:hoisted?{...entry,sourceHash:entry.sourceHash??hoisted.sourceHash,sourceKind:entry.sourceKind??hoisted.sourceKind}:entry});
  }
 }
 return index;
}
function compareRequiredEntry(original,compressed,ref){
 if(isSourceFragmentEntry(original)){
  if(!isSourceFragmentEntry(compressed))return {ref,reason:'source_fragment_shape_changed'};
  if(compressed.sourceId!==original.sourceId)return {ref,reason:'source_id_changed'};
  if(compressed.start!==original.start||compressed.end!==original.end)return {ref,reason:'source_range_changed'};
  if(compressed.text!==original.text)return {ref,reason:compressed.text.length<original.text.length?'source_text_truncated':'source_text_changed'};
  if(compressed.text.length!==compressed.end-compressed.start)return {ref,reason:'source_text_truncated'};
  if(typeof compressed.sourceHash!=='string'||compressed.sourceHash!==original.sourceHash)return {ref,reason:'source_hash_changed'};
  if(typeof compressed.textHash!=='string'||compressed.textHash!==hashBytes(compressed.text))return {ref,reason:'source_text_hash_invalid'};
  if(original.textHash!==hashBytes(original.text))return {ref,reason:'original_text_hash_invalid'};
  return null;
 }
 if(isExactObjectEntry(original)){
  if(!isExactObjectEntry(compressed))return {ref,reason:'object_shape_changed'};
  if(compressed.collection!==original.collection||compressed.id!==original.id)return {ref,reason:'object_identity_changed'};
  if(compressed.objectHash!==original.objectHash)return {ref,reason:'object_hash_changed'};
  if(stableStringify(compressed.value)!==stableStringify(original.value))return {ref,reason:'object_value_changed'};
  return null;
 }
 if(stableStringify(compressed)!==stableStringify(original))return {ref,reason:'required_content_changed'};
 return null;
}
function expectedManifest(entries,requestId){
 const manifest=[];
 for(const entry of entries){
  if(isObjectPageEntry(entry)&&!('text' in entry)&&'totalChars' in entry)manifest.push({kind:'object_page',ref:entry.ref,requestId,collection:entry.collection,id:entry.id,objectHash:entry.objectHash,range:[entry.start,entry.end],chars:jsonLength(entry),textHash:entry.textHash,totalChars:entry.totalChars});
  else if(isSourceFragmentEntry(entry))manifest.push({kind:'source_exact',ref:entry.ref,requestId,sourceId:entry.sourceId,sourceHash:entry.sourceHash,range:[entry.start,entry.end],chars:jsonLength(entry),textHash:entry.textHash});
  else if(isExactObjectEntry(entry))manifest.push({kind:'object_exact',ref:entry.ref,requestId,collection:entry.collection,id:entry.id,objectHash:entry.objectHash,chars:jsonLength(entry)});
 }
 return manifest;
}
function manifestConsistent(output,index){
 const actual=Array.isArray(output.deliveryManifest)?output.deliveryManifest:null;
 if(!actual)return false;
 const expected=new Map(expectedManifest([...index.values()].map(item=>item.entry),output.requestId??null).map(entry=>[`${entry.kind}\u0000${entry.ref}`,entry]));
 if(actual.length!==expected.size)return false;
 const seen=new Set();
 for(const entry of actual){
  if(!isObject(entry)||typeof entry.ref!=='string')return false;
  const key=`${entry.kind}\u0000${entry.ref}`;
  if(seen.has(key))return false;
  const target=expected.get(key);
  if(!target)return false;
  seen.add(key);
  if(entry.kind!==target.kind)return false;
  if(entry.chars!==target.chars)return false;
  if(entry.requestId!==target.requestId)return false;
  if(target.kind==='source_exact'){
   if(entry.sourceId!==target.sourceId||entry.sourceHash!==target.sourceHash||entry.textHash!==target.textHash)return false;
   if(!Array.isArray(entry.range)||entry.range[0]!==target.range[0]||entry.range[1]!==target.range[1])return false;
  }else if(target.kind==='object_exact'){
   if(entry.collection!==target.collection||entry.id!==target.id||entry.objectHash!==target.objectHash)return false;
  }else if(target.kind==='object_page'){
   if(entry.collection!==target.collection||entry.id!==target.id||entry.objectHash!==target.objectHash||entry.textHash!==target.textHash||entry.totalChars!==target.totalChars)return false;
   if(!Array.isArray(entry.range)||entry.range[0]!==target.range[0]||entry.range[1]!==target.range[1])return false;
  }else return false;
 }
 return true;
}

/**
 * Verify that a (possibly budget-trimmed) context still preserves every required
 * ref and exact source text. `original` is the trusted full assembly; `compressed`
 * is the assembly actually delivered/compared.
 * @returns {{schema:string,lossless:boolean,checked:number,missingRequiredRefs:string[],unknownRequiredRefs:string[],mismatchedRefs:Array<{ref:string,reason:string}>,truncatedSourceFragments:string[],sourceTextIntact:boolean,deliveryManifestConsistent:boolean,charAccountingConsistent:boolean,reportedMissingMatches:boolean|null,diagnostics:Array<object>}}
 */
export function verifyContextLossless(original,compressed,requiredRefs=undefined){
 if(!isObject(original)||original.schema!==CONTEXT_ASSEMBLY_SCHEMA)fail('REQUIREMENTS_CONTEXT_LOSSLESS_INPUT_INVALID','original must be an aisep-requirements-context-assembly/1 object');
 if(!isObject(compressed)||compressed.schema!==CONTEXT_ASSEMBLY_SCHEMA)fail('REQUIREMENTS_CONTEXT_LOSSLESS_INPUT_INVALID','compressed must be an aisep-requirements-context-assembly/1 object');
 const originalIndex=entryIndex(original),compressedIndex=entryIndex(compressed);
 const refs=requiredRefs===undefined?(Array.isArray(original.requiredRefs)?original.requiredRefs:[]):requiredRefs;
 if(!Array.isArray(refs))fail('REQUIREMENTS_CONTEXT_LOSSLESS_INPUT_INVALID','requiredRefs must be an array');
 const missing=[],unknown=[],mismatched=[],truncated=new Set();
 const seen=new Set();
 for(const raw of refs){
  const ref=typeof raw==='string'?raw:(isObject(raw)&&typeof raw.ref==='string'?raw.ref:null);
  if(!ref)fail('REQUIREMENTS_CONTEXT_LOSSLESS_INPUT_INVALID','requiredRefs items must be ref strings or {ref}');
  if(seen.has(ref))continue;
  seen.add(ref);
  const source=originalIndex.get(ref);
  if(!source){unknown.push(ref);continue;}
  const target=compressedIndex.get(ref);
  if(!target){missing.push(ref);continue;}
  const mismatch=compareRequiredEntry(source.entry,target.entry,ref);
  if(mismatch){
   mismatched.push(mismatch);
   if(mismatch.reason==='source_text_truncated')truncated.add(ref);
  }
 }
 const sourceTextProblems=[];
 for(const [ref,{entry}] of compressedIndex){
  if(!isSourceFragmentEntry(entry))continue;
  if(entry.text.length!==entry.end-entry.start||hashBytes(entry.text)!==entry.textHash){sourceTextProblems.push({ref,reason:'source_text_integrity'});continue;}
  const originalEntry=originalIndex.get(ref)?.entry;
  if(isSourceFragmentEntry(originalEntry)&&originalEntry.text!==entry.text)sourceTextProblems.push({ref,reason:'source_text_differs_from_original'});
 }
 const deliveryManifestConsistent=manifestConsistent(compressed,compressedIndex);
 const deliveredCore=Array.isArray(compressed.blocks)?compressed.blocks.map(({fullChars,chars,budget,...core})=>core):[];
 const expectedChars=jsonLength(deliveredCore);
 const charAccountingConsistent=isObject(compressed.budget)&&compressed.budget.usedChars===expectedChars;
 const reportedMissing=Array.isArray(compressed.missingRequiredRefs)?compressed.missingRequiredRefs:null;
 const reportedMissingSet=reportedMissing===null?null:new Set(reportedMissing);
 const reportedMissingMatches=reportedMissingSet===null?null:(reportedMissingSet.size===new Set(missing).size&&[...reportedMissingSet].every(ref=>missing.includes(ref)));
 const diagnostics=[];
 if(unknown.length)diagnostics.push({code:'REQUIRED_REF_UNKNOWN',message:'requiredRefs contains refs that do not exist in the trusted original context.',refs:unknown.slice(0,32)});
 if(missing.length)diagnostics.push({code:'REQUIRED_REF_MISSING',message:'Required refs are not present in the delivered context.',refs:missing.slice(0,32)});
 if(mismatched.length)diagnostics.push({code:'REQUIRED_REF_MISMATCH',message:'Required refs are present but their exact content or source range changed.',items:mismatched.slice(0,32)});
 if(sourceTextProblems.length)diagnostics.push({code:'SOURCE_TEXT_CORRUPT',message:'Delivered exact source text is truncated or does not match its range/hash.',items:sourceTextProblems.slice(0,32)});
 if(!deliveryManifestConsistent)diagnostics.push({code:'DELIVERY_MANIFEST_MISMATCH',message:'deliveryManifest does not exactly describe the delivered exact source/object fragments.'});
 if(!charAccountingConsistent)diagnostics.push({code:'CHAR_ACCOUNTING_MISMATCH',message:'budget.usedChars does not match the delivered block payload characters.'});
 const lossless=missing.length===0&&unknown.length===0&&mismatched.length===0&&sourceTextProblems.length===0&&deliveryManifestConsistent;
 return {
  schema:CONTEXT_LOSSLESS_SCHEMA,
  lossless,
  checked:seen.size,
  missingRequiredRefs:missing,
  unknownRequiredRefs:unknown,
  mismatchedRefs:mismatched,
  truncatedSourceFragments:[...truncated],
  sourceTextIntact:sourceTextProblems.length===0,
  deliveryManifestConsistent,
  charAccountingConsistent,
  reportedMissingMatches,
  diagnostics,
 };
}
