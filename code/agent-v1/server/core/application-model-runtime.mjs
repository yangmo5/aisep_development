// Trusted, server-private provisioning. Never serialize snapshots or key material.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validateApplicationProfile} from '../engine2/application-profile.mjs';
import {validateModelRuntimeDescriptor,MODEL_RUNTIME_LIMITS} from '../application-runtime/model-connector.mjs';
import {getModelConnectorDependencyPin} from '../application-runtime/model-connector-publication.mjs';

const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const text=value=>typeof value==='string'&&value.length>0&&value.length<=256&&!/[\r\n\0]/u.test(value);
const connectorIdentity=({id,version,manifestHash})=>({id,version,manifestHash});
const keyValid=value=>typeof value==='string'&&value.trim().length>0&&Buffer.byteLength(value)<=4096&&!/[\r\n\0]/u.test(value);

/** The caller supplies a freshly verified adopted profile, never request metadata. */
export function applicationModelEligibility(projectId,profile){
  const valid=validateApplicationProfile(profile).valid;
  const bindings=valid&&profile.schema==='aisep-generated-web-sqlite/3'
    ?profile.contract.ioBindings.filter(binding=>binding.kind==='classification').map(({id,operationIds})=>({id,operationIds:[...operationIds]})):[];
  const exact=getModelConnectorDependencyPin();
  const selected=valid?profile.contract.dependencies?.find(pin=>isDeepStrictEqual(connectorIdentity(pin),connectorIdentity(exact))):null;
  return {projectId,profileHash:profile?.profileHash??null,bindings,connector:selected?connectorIdentity(selected):null};
}

function eligible(value){
  if(!plain(value)||!text(value.projectId)||!hash(value.profileHash)||!Array.isArray(value.bindings)||value.bindings.length===0||value.bindings.length>128)return false;
  const ids=new Set();for(const binding of value.bindings){
    if(!plain(binding)||!text(binding.id)||ids.has(binding.id)||!Array.isArray(binding.operationIds)||binding.operationIds.length>256
      ||!binding.operationIds.every(text)||new Set(binding.operationIds).size!==binding.operationIds.length)return false;
    ids.add(binding.id);
  }
  const exact=getModelConnectorDependencyPin();return plain(value.connector)&&isDeepStrictEqual(value.connector,connectorIdentity(exact));
}

function endpoint(base){
  if(typeof base!=='string'||base.length>2048)return null;
  // Preserve original authority/path syntax for the shared strict validator.
  // URL normalization would otherwise admit shorthand IPs and dot segments.
  const value=base.replace(/\/+$/u,'');return value.endsWith('/chat/completions')?value:value+'/chat/completions';
}

export function createApplicationModelRuntime({getRegistry,getSelection}={}){
  if(typeof getRegistry!=='function'||typeof getSelection!=='function')throw new TypeError('Trusted runtime registry and project selection readers are required.');
  const current=new Map(),records=new WeakMap();
  function effective(eligibility){
    if(!eligible(eligibility))return {kind:'none',eligibility};
    let registry,selection;try{registry=getRegistry();selection=getSelection(eligibility.projectId);}catch{return {kind:'unavailable',eligibility,unreadable:true};}
    // Omission alone can use these exact configured defaults. Never use the
    // general UI/router selector, which deliberately substitutes alternatives.
    if(selection===null||selection===undefined){
      const provider=registry?.providers?.find(item=>item.id===registry.defaultProvider),model=provider?.models?.find(item=>item.id===registry.defaultModel);
      selection={provider:registry?.defaultProvider,model:registry?.defaultModel,reasoningEffort:model?.reasoning?.defaultEffort};
    }
    const provider=plain(selection)&&registry?.providers?.find(item=>item.id===selection.provider);
    const model=provider?.models?.find(item=>item.id===selection.model);
    const selected={selection:structuredClone(selection),provider:provider?{id:provider.id,kind:provider.kind,configured:provider.configured,apiKey:provider.apiKey,baseUrl:provider.baseUrl}:null,
      model:model?structuredClone(model):null};
    const url=endpoint(provider?.baseUrl);
    const valid=plain(selection)&&Object.keys(selection).length===3&&['provider','model','reasoningEffort'].every(key=>Object.hasOwn(selection,key))
      &&text(selection.provider)&&text(selection.model)&&selection.reasoningEffort==='high'
      &&provider?.kind==='deepseek'&&provider.configured===true&&keyValid(provider.apiKey)&&url&&model?.capabilities?.images===true
      &&model.reasoning?.efforts?.some(effort=>effort.id===selection.reasoningEffort);
    return {kind:valid?'ready':'unavailable',eligibility,selected,...(valid?{endpoint:url,apiKey:provider.apiKey,providerId:provider.id,modelId:model.id,reasoningEffort:selection.reasoningEffort}:{})};
  }
  function resolve(value){
    const eligibility=structuredClone(value),next=effective(eligibility),id=eligibility?.projectId;
    const descriptorFor=revision=>({schema:'aisep-app-model-runtime/1',protocol:'deepseek-chat-completions/1',profileHash:eligibility.profileHash,bindingIds:eligibility.bindings.map(binding=>binding.id),
      providerId:next.providerId,modelId:next.modelId,reasoningEffort:next.reasoningEffort,endpoint:next.endpoint,revision,limits:{...MODEL_RUNTIME_LIMITS}});
    // Include shared protocol support in the effective state before comparing
    // revisions, so an unsupported selected model stays stably unavailable.
    if(next.kind==='ready'&&(validateModelRuntimeDescriptor(descriptorFor('configuration-validation')).ok!==true
      ||JSON.stringify(descriptorFor('')).includes(next.apiKey)))next.kind='unavailable';
    // A verified candidate can be inspected while an older profile is still
    // serving the same project. Keep the two snapshots independent. The owner
    // holds a snapshot for the lifetime of its process, not for every old build.
    let profiles=current.get(id);
    if(!profiles){profiles=new Map();current.set(id,profiles);}
    const profile=eligibility?.profileHash;
    const previous=profiles.get(profile)?.deref();
    if(previous&&isDeepStrictEqual(previous.effective,next))return previous.resolution;
    for(const [key,ref] of profiles)if(!ref.deref())profiles.delete(key);
    const revision=randomUUID();let snapshot={revision},kind=next.kind;
    if(next.kind==='ready'){
      const checked=validateModelRuntimeDescriptor(descriptorFor(revision));
      if(JSON.stringify(checked.value).includes(next.apiKey))kind='unavailable';
      else snapshot={revision,descriptor:checked.value,apiKey:next.apiKey};
    }
    Object.freeze(snapshot);
    const resolution=Object.freeze({kind,...(kind==='unavailable'?{code:'MODEL_NOT_CONFIGURED'}:{}),snapshot});
    const record={effective:next,eligibility,resolution};records.set(snapshot,record);profiles.set(profile,new WeakRef(record));return resolution;
  }
  function isCurrent(snapshot){
    const record=snapshot&&records.get(snapshot);if(!record||current.get(record.eligibility?.projectId)?.get(record.eligibility?.profileHash)?.deref()!==record)return false;
    try{return resolve(record.eligibility).snapshot===snapshot;}catch{return false;}
  }
  function invalidate(projectId){if(projectId===undefined)current.clear();else current.delete(projectId);}
  return Object.freeze({resolve,isCurrent,invalidate});
}
