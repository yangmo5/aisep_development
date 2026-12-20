// Session-local editing of unpublished JSON text. This module cannot publish a model.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {hashBytes} from '../dsl/hash.mjs';
import {ProjectError} from '../dsl/project/revision-store.mjs';

const hashSchema={type:'string',pattern:'^[a-f0-9]{64}$'};
const closed=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
export const proposalRepairTools=[
 {type:'function',function:{name:'read_requirements_model',description:'Read this session’s unpublished proposal text; UTF-16 offsets. This grants no source/object read authority.',parameters:closed({view:{const:'proposal'},proposalHash:hashSchema,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:1024}})}},
 {type:'function',function:{name:'patch_requirements_model',description:'Explicitly edit the current unpublished proposal. Finds must be unique, nonoverlapping and previously delivered; all bounds use UTF-16 units.',parameters:closed({action:{const:'repair-proposal'},expectedRevision:{type:'integer',minimum:0},baseProposalHash:hashSchema,edits:{type:'array',minItems:1,maxItems:4,items:closed({find:{type:'string',minLength:1,maxLength:1024},replace:{type:'string',maxLength:1024}})}})}},
];
export const proposalRepairInstruction='compiler_metadata_only是编译器元数据，不是用户原话、需求、来源或对象精读。提案尚未发布；原assistant/tool消息对已完整不可覆盖归档。仅可按当前hash分页读取proposal，或显式repair-proposal给出唯一find/replace（各≤1024，总≤2048，1–4项）；find须来自先前实际请求收到的窗口/页。不会自动修复。合法后仍走原patch全部校验；需要新来源/对象精读则结束本轮并继续原编译流程。';
export const proposalRepairSystem='你是 AISEP 的未发布提案修复器。当前只有一种活动模式 repair-proposal：只能按 proposalHash 分页读取未发布提案文本，或用 repair-proposal 提交唯一 find/replace（各≤1024字符，总≤2048，1–4项）。不得提交普通 action=patch、不得initialize/remove/edit/set-presentation、不得创建来源/回答/批准。find 必须来自此前实际收到的窗口；不得猜测或整段重写。修复后仍走闭合语法、全局ID、引用、来源、revision 和原子事务校验。';
const fail=(code,message)=>{throw new ProjectError(code,message);};
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
function diagnostic(text,error){
 // Only V8's anchored position suffix is an offset; arbitrary numbers in the
 // quoted input or in line/column diagnostics must never become an index.
 const message=String(error?.message??'');
 const match=message.match(/ at position (\d+)(?: \(line \d+ column \d+\))?$/);
 const candidate=match?Number(match[1]):null;
 const position=Number.isSafeInteger(candidate)&&candidate>=0&&candidate<=text.length?candidate:null;
 return {code:'INVALID_JSON',message:message.slice(0,300),position};
}
function windows(text,position){
 const page=offset=>({offset,text:text.slice(offset,offset+768),totalChars:text.length});
 if(position!==null||text.length<=768)return [page(position===null?0:Math.max(0,Math.min(text.length-768,position-384)))];
 return [{offset:0,text:text.slice(0,384),totalChars:text.length},{offset:Math.max(384,text.length-384),text:text.slice(Math.max(384,text.length-384)),totalChars:text.length}];
}
export function createProposalRepair(projectDir,{schema,revision,model,sources}){
 const sessionId=randomUUID(),directory=path.join(projectDir,'dsl','requirements-compilation',sessionId),proposalDirectory=path.join(directory,'proposals');
 const pins={modelSchema:schema,revision,modelHash:hashBytes(JSON.stringify(model)),sourceSnapshotHash:hashBytes(JSON.stringify(sources))};
 let current=null,root=null,versions=0,totalChars=0,lastError=null,activeWindows=[],batchArtifact=null;const reads=new Map(),queued=[];
 function archive(file,value){
  try{fs.mkdirSync(path.dirname(file),{recursive:true});const descriptor=fs.openSync(file,'wx');try{fs.writeFileSync(descriptor,JSON.stringify(value,null,2));fs.fsyncSync(descriptor);}finally{fs.closeSync(descriptor);}}
  catch(error){throw new ProjectError('PROPOSAL_ARCHIVE_FAILED','Cannot preserve the unpublished proposal audit artifact',{cause:error});}
  return {path:path.relative(projectDir,file).replaceAll('\\','/'),hash:hashBytes(fs.readFileSync(file))};
 }
 function saveVersion(text,{parentHash=null,edits=null,error=null,diagnostic:diagnosticOverride=null,...audit}){
  if(text.length>100000||versions>=4||totalChars+text.length>500000)fail('PROPOSAL_VERSION_LIMIT','Unpublished proposal version or text budget exhausted');
  const proposalHash=hashBytes(text),parseDiagnostic=diagnosticOverride??(error?diagnostic(text,error):null);
  if(reads.has(proposalHash))fail('PROPOSAL_EDIT_INVALID','An edit cannot overwrite or reactivate an earlier proposal version');
  const record={schema:'aisep-unpublished-proposal/1',sessionId,...pins,proposalHash,parentHash,edits,text,diagnostic:parseDiagnostic,createdAt:new Date().toISOString(),...audit};
  const artifact=archive(path.join(proposalDirectory,`${proposalHash}.json`),record);
  current={...record,artifact,windows:parseDiagnostic?windows(text,parseDiagnostic.position):windows(text,null)};
  root??=current;versions++;totalChars+=text.length;reads.set(proposalHash,[]);lastError=parseDiagnostic;
  activeWindows=current.windows;batchArtifact=null;queued.length=0;return current;
 }
 function requireHash(hash){if(!current||hash!==current.proposalHash)fail('PROPOSAL_HASH_MISMATCH','Use the exact current proposal hash from this session');}
 return {
  get pending(){return current!==null;},
  get current(){return current;},
  capture({text,error,messagePair,diagnostic:diagnosticOverride,...audit}){if(root)fail('PROPOSAL_VERSION_LIMIT','Only one pending root proposal is permitted');return saveVersion(text,{error,diagnostic:diagnosticOverride,messagePair,messagePairHash:hashBytes(JSON.stringify(messagePair)),...audit});},
  read(args){
   if(!exact(args,['view','proposalHash','offset','limit'])||args.view!=='proposal'||!Number.isSafeInteger(args.offset)||args.offset<0||!Number.isSafeInteger(args.limit)||args.limit<1||args.limit>1024)fail('PROPOSAL_READ_INVALID','Use proposalHash and bounded UTF-16 offset/limit only');
   requireHash(args.proposalHash);if(args.offset>current.text.length)fail('PROPOSAL_READ_INVALID','Offset exceeds proposal text');
   const end=Math.min(current.text.length,args.offset+args.limit),page={proposalHash:current.proposalHash,offset:args.offset,text:current.text.slice(args.offset,end),nextOffset:end<current.text.length?end:null,totalChars:current.text.length};
   queued.push(page);return page;
  },
  edit(args,audit){
   if(!exact(args,['action','expectedRevision','baseProposalHash','edits'])||args.action!=='repair-proposal'||!Array.isArray(args.edits)||args.edits.length<1||args.edits.length>4)fail('PROPOSAL_EDIT_INVALID','Use only action/expectedRevision/baseProposalHash and 1–4 exact edits');
   requireHash(args.baseProposalHash);if(args.expectedRevision!==pins.revision)fail('REVISION_CONFLICT','A proposal cannot be rebased onto another revision');
   let chars=0;const matches=[];
   for(const edit of args.edits){
    if(!exact(edit,['find','replace'])||typeof edit.find!=='string'||typeof edit.replace!=='string'||!edit.find.length||edit.find===edit.replace||edit.find.length>1024||edit.replace.length>1024||(chars+=edit.find.length+edit.replace.length)>2048)fail('PROPOSAL_EDIT_INVALID','Edits must be distinct nonempty exact finds within the character bounds');
    const start=current.text.indexOf(edit.find),end=start+edit.find.length;
    if(start<0||current.text.indexOf(edit.find,start+1)>=0||matches.some(m=>start<m.end&&end>m.start))fail('PROPOSAL_EDIT_INVALID','Every find must occur exactly once with no overlapping edits');
    if(!(reads.get(current.proposalHash)??[]).some(([a,b])=>a<=start&&b>=end))fail('PROPOSAL_READ_REQUIRED','Read the complete exact find in a preceding actual model request');
    matches.push({start,end,replace:edit.replace});
   }
   let text=current.text;for(const edit of matches.sort((a,b)=>b.start-a.start))text=text.slice(0,edit.start)+edit.replace+text.slice(edit.end);
   let parsed,error;try{parsed=JSON.parse(text);}catch(caught){error=caught;}
   const version=saveVersion(text,{parentHash:current.proposalHash,edits:args.edits,error,...audit});
   return {parsed,error,version};
  },
  setError(error){lastError={code:error.code??'REQUIREMENTS_TOOL_INVALID',message:String(error.message).slice(0,300)};},
  archiveAttempt(messagePair,audit){return archive(path.join(proposalDirectory,`attempt-${randomUUID()}.json`),{schema:'aisep-proposal-attempt/1',sessionId,...pins,proposalHash:current.proposalHash,currentHash:current.proposalHash,messagePair,messagePairHash:hashBytes(JSON.stringify(messagePair)),createdAt:new Date().toISOString(),...audit});},
  archiveBatch(messagePair,audit){
   // Persist the exact complete batch, including every rejected call, before
   // replacing any messages or changing the page offered to the next request.
   const artifact=this.archiveAttempt(messagePair,audit);
   const calls=messagePair[0]?.tool_calls;
   if(calls?.length===1&&calls[0].function?.name==='read_requirements_model'&&messagePair.length===2){
    let result;try{result=JSON.parse(messagePair[1].content);}catch{}
    const page=result?.ok&&result.data;
    if(page&&page.proposalHash===current.proposalHash&&queued.some(p=>JSON.stringify(p)===JSON.stringify(page)))activeWindows=[page];
   }
   batchArtifact=artifact;queued.length=0;return artifact;
  },
  archiveResponse(modelResponse,requestHash){return archive(path.join(proposalDirectory,`attempt-input-${randomUUID()}.json`),{schema:'aisep-proposal-response/1',sessionId,...pins,proposalHash:current.proposalHash,requestHash,modelResponse,createdAt:new Date().toISOString()});},
  receipt(){return {compiler_metadata_only:true,unpublished:true,sessionId,proposalHash:current.proposalHash,rootProposalHash:root.proposalHash,activeMode:'repair-proposal',allowedActions:['repair-proposal'],originalCallId:root.originalCallId,originalDiagnostic:root.diagnostic,currentDiagnostic:current.diagnostic,requestHash:root.requestHash,messagePairHash:root.messagePairHash,...pins,artifact:current.artifact,diagnostic:current.diagnostic,windows:current.windows,...(lastError?{lastError}:{}),versions};},
  // Model-facing metadata only; the full receipt and immutable artifact retain
  // every audit pin. This projection never changes the read/edit authority.
  compactReceipt(){return {compiler_metadata_only:true,unpublished:true,full_audit_in_artifact:true,boundedActiveWindow:true,proposalReadBatchLimit:1,activeMode:'repair-proposal',allowedActions:['repair-proposal'],proposalHash:current.proposalHash,originalCallId:root.originalCallId,originalDiagnostic:root.diagnostic,currentDiagnostic:current.diagnostic,revision:pins.revision,windows:activeWindows,...(batchArtifact?{batchArtifact}:{}),...(lastError&&JSON.stringify(lastError)!==JSON.stringify(current.diagnostic)?{lastError}:{}),versions};},
  delivered(transportedReceipt){
   // The caller supplies metadata parsed from the exact serialized transport.
   // Queued, superseded and old-version pages can never grant find authority.
   if(!transportedReceipt||transportedReceipt.proposalHash!==current.proposalHash||JSON.stringify(transportedReceipt.windows)!==JSON.stringify(activeWindows))return;
   for(const page of transportedReceipt.windows)reads.get(current.proposalHash).push([page.offset,page.offset+page.text.length]);
  },
  recordRequest(serializedRequest,n){const requestHash=hashBytes(serializedRequest);return archive(path.join(directory,'requests',`${n}-${requestHash}.json`),{schema:'aisep-proposal-request/1',sessionId,requestHash,request:JSON.parse(serializedRequest)});},
  report(){return root?{sessionId,rootHash:root.proposalHash,currentHash:current.proposalHash,versions,totalChars,artifact:current.artifact,lastError}:undefined;},
 };
}






