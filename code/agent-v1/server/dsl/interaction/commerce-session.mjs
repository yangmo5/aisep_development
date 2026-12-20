// Human commands for the registered synthetic sales/inventory binding.
import fs from 'node:fs';
import path from 'node:path';
import {hash,hashBytes} from '../hash.mjs';
import {ProjectError} from '../project/revision-store.mjs';

export const SALES_OBSERVATION_MAX_BYTES=8*1024*1024;

export const SALES_OPERATIONS=Object.freeze({
 accept:{commandId:'quote.accept',actorId:'A',keys:['quoteId','quoteRevision'],evidence:true},
 revoke:{commandId:'quote.revoke',actorId:'A',keys:['quoteId'],reason:true},
 confirm:{commandId:'sales.confirm',actorId:'A',keys:['quoteId']},
 'cancel-quote':{commandId:'quote.cancel',actorId:'A',keys:['quoteId'],reason:true},
 reserve:{commandId:'inventory.reserve',actorId:'warehouse',keys:['outboundId']},
 release:{commandId:'inventory.cancel',actorId:'warehouse',keys:['outboundId'],reason:true},
 'cancel-order':{commandId:'quote.cancel',actorId:'manager',keys:['quoteId'],reason:true},
});
const fail=(code,message)=>{throw new ProjectError(code,message);};
const invalid=message=>fail('INTERACTION_INPUT_INVALID',message);
const plain=value=>value&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const safeId=value=>typeof value==='string'&&/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(value)&&!['constructor','prototype','__proto__'].includes(value);
const nonempty=value=>typeof value==='string'&&Boolean(value.trim())&&value.length<=4000;

export function salesCommandIdentity(body){
 if(!Object.hasOwn(SALES_OPERATIONS,body.operation??''))invalid('销售操作未注册');
 const spec=SALES_OPERATIONS[body.operation];
 if(!safeId(body.requestId)||typeof body.previewId!=='string'||!/^preview\.[a-f0-9-]{36}$/.test(body.previewId)||!Number.isSafeInteger(body.expectedRuntimeRevision)||body.expectedRuntimeRevision<0)invalid('需要有效原型、请求 ID 和运行版本');
 if(!plain(body.input)||Object.keys(body.input).length!==spec.keys.length||spec.keys.some(key=>!Object.hasOwn(body.input,key)))invalid('操作输入必须符合注册结构');
 for(const [key,value] of Object.entries(body.input))if(key==='quoteRevision'?!Number.isSafeInteger(value)||value<1:!safeId(value))invalid('业务记录或报价版本非法');
 if(spec.evidence?!nonempty(body.evidenceText):body.evidenceText!==undefined)invalid('接受操作需要原始证据，其他操作不能注入接受事实');
 if(spec.reason?!nonempty(body.reason):body.reason!==undefined)invalid('撤回、释放和取消需要理由，其他操作不接受额外理由');
 const identity={previewId:body.previewId,operation:body.operation,input:body.input,requestId:body.requestId,expectedRuntimeRevision:body.expectedRuntimeRevision,...(body.evidenceText===undefined?{}:{evidenceText:body.evidenceText}),...(body.reason===undefined?{}:{reason:body.reason})};
 return {spec,digest:hash(identity)};
}

export function readExecutionObservation(projectDir,receipt){
 const reference=receipt?.reference;
 if(!plain(reference)||Object.keys(reference).length!==2||!/^dsl\/interaction\/artifacts\/observation\.[a-f0-9-]{36}\.json$/.test(reference.artifactRef??'')||!/^[a-f0-9]{64}$/.test(reference.contentHash??''))fail('INTERACTION_EXECUTION_CORRUPT','执行证据引用非法');
 try{
  const bytes=fs.readFileSync(path.join(projectDir,...reference.artifactRef.split('/')));
  if(bytes.length>SALES_OBSERVATION_MAX_BYTES||hashBytes(bytes)!==reference.contentHash)throw new Error('hash');
  const observation=JSON.parse(bytes.toString('utf8'));
  if(observation.schema!=='aisep-interaction-execution/1'||observation.id!==receipt.id||observation.previewId!==receipt.previewId||observation.nodeId!==receipt.nodeId||observation.requestDigest!==receipt.digest||observation.appliedRevision!==receipt.appliedRevision)throw new Error('identity');
  return {...observation,...reference};
 }catch{fail('INTERACTION_EXECUTION_CORRUPT','已发布执行证据缺失、损坏或身份不一致');}
}

export function salesCommandReceipt(projectDir,state,body){
 const {digest}=salesCommandIdentity(body);
 const receipt=(state?.executionReceipts??[]).find(entry=>entry.previewId===body.previewId&&entry.requestId===body.requestId);
 if(!receipt)return null;
 if(receipt.digest!==digest)fail('INTERACTION_EXECUTION_CONFLICT','该请求身份已用于不同操作、输入或证据');
 return readExecutionObservation(projectDir,receipt);
}

export function syncSalesSession(state,session){
 if(session.bindingKind!=='sales-inventory')return;
 const pending=session.staged;
 if(pending&&(state.executionReceipts??[]).some(receipt=>receipt.id===pending.observation.id)&&pending.observation.appliedRevision>(session.publishedRevision??0)){
  session.runtime=pending.runtime;session.lastObservation=pending.observation;session.publishedRevision=pending.observation.appliedRevision;session.staged=null;
 }
}

export function salesPreviewView(state,session){
 syncSalesSession(state,session);
 const sales=session.runtime.view(session.actors.A),warehouse=session.runtime.view(session.actors.warehouse),snapshot=session.runtime.snapshot();
 const quotes=Object.values(sales.quotes),ids=new Set(quotes.map(quote=>quote.id));
 return {bindingKind:'sales-inventory',profile:'sales-recorded-reserve-release-v1',runtimeRevision:sales.revision,quotes,
  acceptances:Object.values(snapshot.acceptances).filter(fact=>ids.has(fact.quoteId)).map(fact=>({...fact,evidenceOrigin:'local_human_in_synthetic_preview'})),
  orders:Object.values(sales.orders),outbounds:Object.values(sales.outbounds),
  stock:Object.values(warehouse.stock).map(row=>{const reservedTicks=Object.values(row.reservations).reduce((total,value)=>total+value,0);return {...row,reservedTicks,availableTicks:row.onHandTicks-reservedTicks};}),
  syntheticSeed:session.syntheticSeed,lastObservation:session.lastObservation??null};
}

export async function stageSalesCommand(state,session,body,{id,appliedRevision}){
 const {spec,digest}=salesCommandIdentity(body);
 if(session.bindingKind!=='sales-inventory')invalid('该原型未绑定销售／库存协议');
 if((state.executionReceipts??[]).length>=500)fail('INTERACTION_EXECUTION_LIMIT','执行证据达到本地探索容量，请先导出和归档');
 syncSalesSession(state,session);
 const before=session.runtime.snapshot(),runtime=session.runtime.fork(),recordedAt=new Date().toISOString();
 const artifactRef=`dsl/interaction/artifacts/${id}.json`;
 const input={...body.input,...(spec.evidence?{evidenceRef:artifactRef+'#evidence'}:{}),...(body.operation==='release'?{reason:body.reason}:{})};
 // Public operations select fixed synthetic roles, not user-supplied authority.
 // A quote-cancel button never gains manager authority merely because it has an order.
 const response=await runtime.execute({commandId:spec.commandId,requestId:body.requestId,expectedRevision:body.expectedRuntimeRevision,input},session.actors[spec.actorId]);
 const observation={schema:'aisep-interaction-execution/1',id,previewId:session.id,nodeId:session.nodeId,appliedRevision,requestId:body.requestId,requestDigest:digest,
  operation:body.operation,commandId:spec.commandId,elementId:'sales.'+body.operation,actorId:spec.actorId,
  contractHash:session.commandContracts[spec.commandId],semanticHash:session.semanticHash,sourceIrHash:session.sourceIrHash,interactionEpoch:session.interactionEpoch??null,
  evidence:{kind:'local_human_in_synthetic_preview',operator:'local-human',recordedAt,...(body.evidenceText===undefined?{}:{text:body.evidenceText}),...(body.reason===undefined?{}:{reason:body.reason})},
  input:{...input,requestId:body.requestId,expectedRevision:body.expectedRuntimeRevision},before,response,after:runtime.snapshot(),syntheticSeed:session.syntheticSeed,formalPolicyAdopted:false,verifiedAcceptance:false};
 return {runtime,observation,digest};
}

export function exportExecutionEvidence(projectDir,state,nodeId){
 return (state.executionReceipts??[]).filter(receipt=>receipt.nodeId===nodeId).map(receipt=>({reference:structuredClone(receipt.reference),
  currentSourceGeneration:receipt.sourceIrHash===state.sourceIrHash&&(receipt.interactionEpoch??null)===(state.interactionEpoch??null),
  observation:readExecutionObservation(projectDir,receipt)}));
}
