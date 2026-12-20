// Generic maintained model transport. Business/evidence/session authority belongs to the application.
import {Buffer} from 'node:buffer';
import {isIP} from 'node:net';

export const MODEL_RUNTIME_ENV_KEYS=Object.freeze(['AISEP_APP_MODEL_DESCRIPTOR','AISEP_APP_MODEL_API_KEY']);
export const MODEL_RUNTIME_LIMITS=Object.freeze({
  timeoutMs:120000,maxImages:8,maxImageBytes:8388608,maxTextBytes:131072,
  maxRequestBytes:12582912,maxResponseBytes:8388608,maxContentBytes:65536,maxTokens:65536,
});
const DESCRIPTOR_KEYS=['schema','protocol','profileHash','bindingIds','providerId','modelId','reasoningEffort','endpoint','revision','limits'];
const failure=code=>({ok:false,code});
const unavailable=()=>failure('MODEL_NOT_CONFIGURED');
const plain=value=>value!==null&&typeof value==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const identifier=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/u.test(value);

// Read own data descriptors rather than invoking caller-supplied accessors.
function record(value,keys) {
  if(!plain(value))return null;
  const names=Reflect.ownKeys(value);
  if(names.length!==keys.length||!names.every(name=>typeof name==='string'&&keys.includes(name)))return null;
  const result=Object.create(null);
  for(const name of keys){
    const entry=Object.getOwnPropertyDescriptor(value,name);
    if(!entry||!Object.hasOwn(entry,'value')||!entry.enumerable)return null;
    result[name]=entry.value;
  }
  return result;
}
function arrayValues(value,maximum) {
  if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype)return null;
  const length=Object.getOwnPropertyDescriptor(value,'length')?.value;
  if(!Number.isSafeInteger(length)||length>maximum||Reflect.ownKeys(value).length!==length+1)return null;
  const result=[];
  for(let index=0;index<length;index++){
    const entry=Object.getOwnPropertyDescriptor(value,String(index));
    if(!entry||!Object.hasOwn(entry,'value')||!entry.enumerable)return null;
    result.push(entry.value);
  }
  return result;
}
// Explicit ASCII endpoint syntax fits the existing maintained module subset.
// No userinfo, escapes, query, fragment, dot segments, redirect or image lookup.
function validEndpoint(value) {
  if(typeof value!=='string'||value.length>2048)return false;
  const match=/^(https|http):\/\/(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(?::([0-9]{1,5}))?(\/[A-Za-z0-9._~/-]+)$/u.exec(value);
  if(!match)return false;
  const scheme=match[1],host=match[2],port=match[3],pathname=match[4];
  if(port&&(!Number.isSafeInteger(Number(port))||Number(port)<1||Number(port)>65535))return false;
  if(!pathname.endsWith('/chat/completions')||pathname.split('/').slice(1).some(part=>!part||part==='.'||part==='..'))return false;
  if(host.startsWith('[')){if(isIP(host.slice(1,-1))!==6)return false;}
  else if(host.length>253||host.split('.').some(label=>!label||label.length>63||!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u.test(label)))return false;
  return scheme==='https'||scheme==='http'&&['127.0.0.1','[::1]'].includes(host);
}

/** Pure, closed and bounded shared validator; never reads environment or performs IO. */
export function validateModelRuntimeDescriptor(value) {
  try{
    const item=record(value,DESCRIPTOR_KEYS);
    if(!item||item.schema!=='aisep-app-model-runtime/1'||item.protocol!=='deepseek-chat-completions/1'
      ||typeof item.profileHash!=='string'||!/^[a-f0-9]{64}$/u.test(item.profileHash)
      ||item.providerId!=='deepseek-official'||item.modelId!=='deepseek-flash'||item.reasoningEffort!=='high'
      ||!identifier(item.revision)||!validEndpoint(item.endpoint))return unavailable();
    const bindingIds=arrayValues(item.bindingIds,128),bounds=record(item.limits,Object.keys(MODEL_RUNTIME_LIMITS));
    if(!bindingIds||!bindingIds.length||bindingIds.some(id=>!identifier(id))||new Set(bindingIds).size!==bindingIds.length||!bounds)return unavailable();
    for(const name of Object.keys(MODEL_RUNTIME_LIMITS))
      if(!Number.isSafeInteger(bounds[name])||bounds[name]<1||bounds[name]>MODEL_RUNTIME_LIMITS[name])return unavailable();
    const descriptor={
      schema:item.schema,protocol:item.protocol,profileHash:item.profileHash,bindingIds:Object.freeze([...bindingIds]),
      providerId:item.providerId,modelId:item.modelId,reasoningEffort:item.reasoningEffort,
      endpoint:item.endpoint,revision:item.revision,limits:Object.freeze({...bounds}),
    };
    if(Buffer.byteLength(JSON.stringify(descriptor))>16384)return unavailable();
    return {ok:true,value:Object.freeze(descriptor)};
  }catch{return unavailable();}
}
function provision(env) {
  try{
    if(env===null||typeof env!=='object')return null;
    const descriptorEntry=Object.getOwnPropertyDescriptor(env,MODEL_RUNTIME_ENV_KEYS[0]);
    const keyEntry=Object.getOwnPropertyDescriptor(env,MODEL_RUNTIME_ENV_KEYS[1]);
    if(!descriptorEntry||!keyEntry||!Object.hasOwn(descriptorEntry,'value')||!Object.hasOwn(keyEntry,'value'))return null;
    const text=descriptorEntry.value,key=keyEntry.value;
    if(typeof text!=='string'||Buffer.byteLength(text)>16384||typeof key!=='string'||!key.length
      ||Buffer.byteLength(key)>4096||/[\r\n]/u.test(key))return null;
    const checked=validateModelRuntimeDescriptor(JSON.parse(text));
    if(!checked.ok||JSON.stringify(checked.value).includes(key))return null;
    return {descriptor:checked.value,key};
  }catch{return null;}
}
const typedPrototype=Object.getPrototypeOf(Uint8Array.prototype);
const byteLengthGetter=Object.getOwnPropertyDescriptor(typedPrototype,'byteLength').get;
const byteOffsetGetter=Object.getOwnPropertyDescriptor(typedPrototype,'byteOffset').get;
const bufferGetter=Object.getOwnPropertyDescriptor(typedPrototype,'buffer').get;
function imageBytes(value,remaining) {
  if(!(value instanceof Uint8Array)||![Uint8Array.prototype,Buffer.prototype].includes(Object.getPrototypeOf(value)))return null;
  const length=byteLengthGetter.call(value);
  if(length<1||length>remaining)return null;
  return Buffer.from(Buffer.from(bufferGetter.call(value),byteOffsetGetter.call(value),length));
}
function matchesImage(bytes,mimeType) {
  if(mimeType==='image/png')return bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    &&bytes.toString('ascii',12,16)==='IHDR'&&bytes.readUInt32BE(16)>0&&bytes.readUInt32BE(20)>0;
  if(mimeType==='image/jpeg')return bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes[bytes.length-2]===255&&bytes[bytes.length-1]===217;
  if(mimeType==='image/webp')return bytes.length>=16&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  return false;
}
function requestBody(value,descriptor,key) {
  try{
    const item=record(value,['bindingId','text','images']);
    if(!item||!descriptor.bindingIds.includes(item.bindingId)||typeof item.text!=='string'||!item.text.trim()
      ||Buffer.byteLength(item.text)>descriptor.limits.maxTextBytes)return failure('MODEL_INPUT_INVALID');
    if(item.text.includes(key))return failure('MODEL_UNSAFE_CONTENT');
    const images=arrayValues(item.images,descriptor.limits.maxImages);
    if(!images)return failure('MODEL_INPUT_INVALID');
    const content=[{type:'text',text:item.text}];let bytesUsed=0;
    for(const image of images){
      const member=record(image,['mimeType','bytes']);
      if(!member||!['image/png','image/jpeg','image/webp'].includes(member.mimeType))return failure('MODEL_INPUT_INVALID');
      const bytes=imageBytes(member.bytes,descriptor.limits.maxImageBytes-bytesUsed);
      if(!bytes||!matchesImage(bytes,member.mimeType))return failure('MODEL_INPUT_INVALID');
      if(bytes.includes(Buffer.from(key)))return failure('MODEL_UNSAFE_CONTENT');
      bytesUsed+=bytes.length;
      content.push({type:'image_url',image_url:{url:'data:'+member.mimeType+';base64,'+bytes.toString('base64')}});
    }
    const body=JSON.stringify({
      model:descriptor.modelId,messages:[{role:'user',content}],stream:false,max_tokens:descriptor.limits.maxTokens,
      thinking:{type:'enabled'},reasoning_effort:descriptor.reasoningEffort,
    });
    return Buffer.byteLength(body)<=descriptor.limits.maxRequestBytes?{ok:true,body}:failure('MODEL_INPUT_INVALID');
  }catch{return failure('MODEL_INPUT_INVALID');}
}
async function responseBytes(response,maximum) {
  if(!response.body)return null;
  const declared=response.headers.get('content-length');
  if(declared!==null&&(!/^[0-9]+$/u.test(declared)||Number(declared)>maximum)){
    await response.body.cancel().catch(()=>{});return null;
  }
  const reader=response.body.getReader(),chunks=[];let total=0;
  try{
    while(true){
      const next=await reader.read();if(next.done)break;
      total+=next.value.byteLength;
      if(total>maximum){await reader.cancel().catch(()=>{});return null;}
      chunks.push(Buffer.from(next.value));
    }
    return Buffer.concat(chunks,total);
  }finally{reader.releaseLock();}
}
function safeContent(value,key) {
  if(!plain(value))return 'MODEL_RESPONSE_INVALID';
  const pending=[{value,depth:0}];let count=0;
  while(pending.length){
    const next=pending.pop(),item=next.value;
    if(++count>10000||next.depth>64)return 'MODEL_RESPONSE_INVALID';
    if(typeof item==='string'){if(item.includes(key))return 'MODEL_UNSAFE_CONTENT';continue;}
    if(typeof item==='number'){if(!Number.isFinite(item)||Number.isInteger(item)&&!Number.isSafeInteger(item))return 'MODEL_RESPONSE_INVALID';continue;}
    if(item===null||typeof item==='boolean')continue;
    if(Array.isArray(item)){
      if(item.length>10000-count)return 'MODEL_RESPONSE_INVALID';
      for(const child of item)pending.push({value:child,depth:next.depth+1});
    }else if(plain(item)){
      const entries=Object.entries(item);
      if(entries.length>10000-count)return 'MODEL_RESPONSE_INVALID';
      for(const [name,child] of entries){
        if(['__proto__','prototype','constructor'].includes(name))return 'MODEL_RESPONSE_INVALID';
        if(name.includes(key))return 'MODEL_UNSAFE_CONTENT';
        pending.push({value:child,depth:next.depth+1});
      }
    }else return 'MODEL_RESPONSE_INVALID';
  }
  return null;
}
function parseContent(bytes,descriptor,key) {
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),body=JSON.parse(text);
    if(!plain(body)||!Object.hasOwn(body,'choices')||!Array.isArray(body.choices)||body.choices.length!==1)return failure('MODEL_RESPONSE_INVALID');
    const choice=body.choices[0],message=choice?.message;
    if(!plain(choice)||choice.finish_reason!=='stop'||!plain(message)||message.role!=='assistant'
      ||message.tool_calls!=null||message.function_call!=null||typeof message.content!=='string'
      ||!message.content.trim()||Buffer.byteLength(message.content)>descriptor.limits.maxContentBytes)return failure('MODEL_RESPONSE_INVALID');
    const value=JSON.parse(message.content),invalid=safeContent(value,key);
    if(invalid)return failure(invalid);
    return {ok:true,value,meta:{providerId:descriptor.providerId,modelId:descriptor.modelId,
      reasoningEffort:descriptor.reasoningEffort,revision:descriptor.revision}};
  }catch{return failure('MODEL_RESPONSE_INVALID');}
}

/** Import and construction without provision are offline and unavailable. */
export function createModelConnector({env=process.env}={}) {
  const configured=provision(env);
  return Object.freeze({async observeJson(value){
    if(!configured)return unavailable();
    const {descriptor,key}=configured,request=requestBody(value,descriptor,key);
    if(!request.ok)return request;
    const controller=new AbortController();let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;controller.abort();},descriptor.limits.timeoutMs);
    try{
      const response=await fetch(descriptor.endpoint,{
        method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+key},
        body:request.body,redirect:'error',signal:controller.signal,
      });
      if(!response.ok){await response.body?.cancel().catch(()=>{});return failure('MODEL_TRANSPORT_FAILED');}
      const bytes=await responseBytes(response,descriptor.limits.maxResponseBytes);
      return bytes?parseContent(bytes,descriptor,key):failure('MODEL_RESPONSE_INVALID');
    }catch{return failure(timedOut?'MODEL_TIMEOUT':'MODEL_TRANSPORT_FAILED');}
    finally{clearTimeout(timer);}
  }});
}

