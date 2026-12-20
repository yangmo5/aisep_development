// The host binds a persisted chat card to one typed question. Only its trusted answer
// boundary may create a human source; models can request a card, never supply its mapping.
import fs from 'node:fs';
import path from 'node:path';
import {hash,hashBytes} from '../hash.mjs';
import {createRevisionStore,ProjectError} from '../project/revision-store.mjs';
import {applyInteractionOperation,nodeSemanticHash} from './model.mjs';
import {saveInteractionSource,readInteractionSource} from './source-store.mjs';
import {validateInteractionCapacity} from './service.mjs';

const SCHEMA='aisep-chat-requirement-link/1';
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SHA256=/^[a-f0-9]{64}$/;
const fail=(code,message)=>{throw new ProjectError(code,message);};
const invalid=message=>fail('INTERACTION_CHAT_INPUT_INVALID',message);
function object(value,label) {
  if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))invalid(`${label} must be a plain object`);
  return value;
}
function closed(value,keys,label) {
  object(value,label);
  if(Object.keys(value).some(key=>!keys.includes(key)))invalid(`${label} contains an unsupported field`);
}
function text(value,label,max=20000) {
  if(typeof value!=='string'||!value.trim()||value.length>max)invalid(`${label} must be nonempty text of at most ${max} characters`);
}
function id(value,label) {if(typeof value!=='string'||!ID.test(value))invalid(`${label} must be a safe identifier`);}
function revision(value,label) {if(!Number.isSafeInteger(value)||value<0)invalid(`${label} must be a nonnegative integer`);}
function storeFor(projectDir) {
  text(projectDir,'projectDir');
  return createRevisionStore({directory:path.join(path.resolve(projectDir),'dsl','interaction')});
}
function sourceCurrent(projectDir,state,expectedHash=state?.sourceIrHash) {
  let current;
  try {current=hashBytes(fs.readFileSync(path.join(projectDir,'requirements-ir.json')));} catch {fail('INTERACTION_SOURCE_STALE','The original requirement source is unavailable');}
  if(!SHA256.test(expectedHash??'')||state.sourceIrHash!==expectedHash||current!==expectedHash)fail('INTERACTION_SOURCE_STALE','The requirement source changed after the chat question was prepared');
}
function mappedOptions(options) {
  if(!Array.isArray(options)||options.length>4)invalid('Linked chat questions support zero to four options');
  const mapped=options.map((option,index)=>{
    closed(option,['id','label'],'question option');id(option.id,'question option ID');text(option.label,'question option label',200);
    return {id:option.id,label:option.label,value:`${index+1}. ${option.label}`};
  });
  if(new Set(mapped.map(option=>option.id)).size!==mapped.length)invalid('Question option IDs must be unique');
  return mapped;
}
function questionAt(state,nodeId,questionId,{preparing=false}={}) {
  const node=state.nodes?.find(item=>item.id===nodeId);
  if(!node)fail(preparing?'INTERACTION_NODE_NOT_FOUND':'INTERACTION_CHAT_QUESTION_STALE','The linked requirement node is unavailable');
  const question=node.questions?.find(item=>item.id===questionId);
  if(!question)fail(preparing?'INTERACTION_QUESTION_NOT_FOUND':'INTERACTION_CHAT_QUESTION_STALE','The linked requirement question is unavailable');
  if(question.status!=='open')fail('INTERACTION_CHAT_QUESTION_STALE','The linked requirement question has already been answered');
  return {node,question};
}

export function prepareInteractionQuestion(projectDir,target) {
  closed(target,['nodeId','questionId','expectedRevision'],'interaction target');
  id(target.nodeId,'nodeId');id(target.questionId,'questionId');revision(target.expectedRevision,'expectedRevision');
  const current=storeFor(projectDir).read();
  if(!current.state)fail('INTERACTION_NOT_INITIALIZED','Import the structured requirements before linking a chat question');
  if(current.revision!==target.expectedRevision)fail('REVISION_CONFLICT','Refresh the current interaction revision');
  sourceCurrent(projectDir,current.state);
  const {node,question}=questionAt(current.state,target.nodeId,target.questionId,{preparing:true});
  text(question.text,'question');
  const options=mappedOptions(question.options);
  return {question:question.text,options:options.map(option=>option.value),allowFreeText:true,interaction:{schema:SCHEMA,nodeId:node.id,questionId:question.id,dslRevision:current.revision,sourceIrHash:current.state.sourceIrHash,semanticHash:nodeSemanticHash(node),question:question.text,options}};
}

function validateCard(questionEvent,answer) {
  object(questionEvent,'questionEvent');id(questionEvent.runId,'questionEvent.runId');
  if(!Number.isSafeInteger(questionEvent.seq)||questionEvent.seq<1)invalid('questionEvent.seq must be a positive integer');
  if(questionEvent.type!==undefined&&questionEvent.type!=='question_asked')invalid('The source event must be a question_asked event');
  const payload=object(questionEvent.payload,'questionEvent.payload');id(payload.questionId,'chat questionId');
  const link=payload.interaction;
  closed(link,['schema','nodeId','questionId','dslRevision','sourceIrHash','semanticHash','question','options'],'question interaction');
  if(link.schema!==SCHEMA)invalid('The question interaction schema is unsupported');
  id(link.nodeId,'nodeId');id(link.questionId,'DSL questionId');revision(link.dslRevision,'dslRevision');
  if(link.dslRevision<1||!SHA256.test(link.sourceIrHash??'')||!SHA256.test(link.semanticHash??''))invalid('The question interaction requires its original revision and hashes');
  text(link.question,'linked question');
  if(!Array.isArray(link.options)||link.options.length>4)invalid('Linked chat questions support zero to four options');
  const options=link.options.map(option=>{
    closed(option,['id','label','value'],'stored question option');
    return {id:option.id,label:option.label};
  });
  const expected=mappedOptions(options);
  if(link.options.some((option,index)=>option.value!==expected[index].value)||payload.question!==link.question||payload.allowFreeText!==true||!Array.isArray(payload.options)||payload.options.length!==expected.length||payload.options.some((value,index)=>value!==expected[index].value))invalid('The stored chat card differs from its exact question mapping');
  closed(answer,['questionId','answerId','mode','value'],'answer');
  if(answer.questionId!==payload.questionId)invalid('The answer refers to a different chat question');
  text(answer.answerId,'answerId',120);
  if(!['option','text','ai_decide','generate_now'].includes(answer.mode))invalid('The chat answer mode is unsupported');
  if(answer.value!==undefined&&(typeof answer.value!=='string'||answer.value.length>4000))invalid('The chat answer value must be text of at most 4000 characters');
  let selected=null;
  if(answer.mode==='text')text(answer.value,'answer.value',4000);
  if(answer.mode==='option') {
    selected=expected.find(option=>option.value===answer.value);
    if(!selected)invalid('The answer must select an exact option from the persisted chat card');
  }
  const identity={runId:questionEvent.runId,questionEventSeq:questionEvent.seq,questionId:payload.questionId,interaction:link,answerId:answer.answerId,mode:answer.mode,...(answer.value===undefined?{}:{value:answer.value})};
  if(questionEvent.projectId!==undefined){id(questionEvent.projectId,'questionEvent.projectId');identity.projectId=questionEvent.projectId;}
  return {link,selected,digest:hash(identity)};
}
function previousReceipt(state,questionId,answerId,digest) {
  const receipts=state?.chatAnswers??[];
  if(!Array.isArray(receipts))invalid('Persisted chat answer receipts must be an array');
  const receipt=receipts.find(item=>item.questionId===questionId);
  if(!receipt)return null;
  if(receipt.answerId!==answerId||receipt.digest!==digest)fail('INTERACTION_CHAT_ANSWER_CONFLICT','This chat card already has a different submitted answer');
  return structuredClone(receipt.result);
}
function currentQuestion(projectDir,state,currentRevision,link) {
  if(!state)fail('INTERACTION_NOT_INITIALIZED','Import the structured requirements before recording a chat answer');
  sourceCurrent(projectDir,state,link.sourceIrHash);
  // A source may later return to identical bytes. Cards from a prior rebase
  // generation remain historical; exact committed receipt retries run earlier.
  if((state.rebaseHistory??[]).some(entry=>entry.appliedRevision>link.dslRevision))fail('INTERACTION_CHAT_QUESTION_STALE','The linked question belongs to a historical requirement source generation');
  const {node,question}=questionAt(state,link.nodeId,link.questionId);
  if(currentRevision<link.dslRevision||nodeSemanticHash(node)!==link.semanticHash||question.text!==link.question||hash(mappedOptions(question.options))!==hash(link.options))fail('INTERACTION_CHAT_QUESTION_STALE','The requirement question changed after this chat card was prepared');
}

export async function recordChatInteractionAnswer(projectDir,input,{trustedUser=false}={}) {
  if(trustedUser!==true)fail('INTERACTION_FORBIDDEN','Only the trusted host answer boundary may record a chat answer');
  closed(input,['questionEvent','answer'],'chat answer input');
  const {questionEvent,answer}=input,{link,selected,digest}=validateCard(questionEvent,answer);
  const store=storeFor(projectDir),current=store.read();
  const previous=previousReceipt(current.state,answer.questionId,answer.answerId,digest);
  if(previous)return previous;
  // Read receipt first: an already committed answer must remain repairable even after
  // another DSL edit or source drift, without granting authority to an old new answer.
  currentQuestion(projectDir,current.state,current.revision,link);
  try {
    return await store.transact(current.revision,'interaction.chat-answer',async(state,record)=>{
      currentQuestion(projectDir,state,record.revision,link);
      if(state.sourceSnapshot)readInteractionSource(projectDir,state.sourceSnapshot,state.sourceIrHash);
      else {
        const bytes=fs.readFileSync(path.join(projectDir,'requirements-ir.json'));
        if(hashBytes(bytes)!==state.sourceIrHash)fail('INTERACTION_SOURCE_STALE','The original source changed before the answer baseline was saved');
        state.sourceSnapshot=saveInteractionSource(projectDir,bytes);
      }
      let next=state,sourceId;
      if(answer.mode==='option'||answer.mode==='text') {
        const chat={runId:questionEvent.runId,questionId:answer.questionId,answerId:answer.answerId,questionEventSeq:questionEvent.seq,dslRevision:link.dslRevision,sourceIrHash:link.sourceIrHash,nodeSemanticHash:link.semanticHash};
        try {next=applyInteractionOperation(state,{op:'answer',nodeId:link.nodeId,questionId:link.questionId,text:answer.value,...(selected?{optionId:selected.id}:{}),chat},{trustedUser:true});}
        catch(error){if(error instanceof ProjectError)throw error;fail(error.code??'INTERACTION_CHAT_INPUT_INVALID',error.message);}
        sourceId=next.nodes.find(node=>node.id===link.nodeId).questions.find(question=>question.id===link.questionId).answer.sourceId;
      }
      const result={status:sourceId?'recorded':'deferred',nodeId:link.nodeId,questionId:link.questionId,...(sourceId?{sourceId}:{}),revision:record.revision+1};
      const receipt={questionId:answer.questionId,answerId:answer.answerId,digest,runId:questionEvent.runId,questionEventSeq:questionEvent.seq,interaction:structuredClone(link),mode:answer.mode,...(answer.value===undefined?{}:{value:answer.value}),result};
      next.chatAnswers=[...(next.chatAnswers??[]),receipt];
      validateInteractionCapacity(projectDir,next,record.revision+1);
      return {state:next,result};
    });
  } catch(error) {
    if(error.code==='REVISION_CONFLICT') {
      const committed=previousReceipt(store.read().state,answer.questionId,answer.answerId,digest);
      if(committed)return committed;
    }
    throw error;
  }
}
