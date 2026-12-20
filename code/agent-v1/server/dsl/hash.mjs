import {createHash} from 'node:crypto';

export const HASH_ALGORITHM='aisep-c14n/1+sha256';
export const SEMANTIC_HASH_VERSION='aisep-dsl-semantic/1';
export const ADOPTION_HASH_VERSION='aisep-dsl-adoption/1';
const identitySets=new Set(['symbols','nodes','rules','qualityRequirements','sources','decisions','scenarios','specs','interfaces','outputTypes','implementations','observers','documents','entries','capabilityRefs','requires']);
const referenceSets=new Set(['sourceRefs','decisionRefs','childIds','dependencyIds','ruleIds','scenarioIds','qualityRequirementIds','nodeIds','prerequisiteIds','dependsOn','expectationIds','coverageRefs','inputFields','readFields','requiredCapabilities','guardRuleIds','effectCapabilityIds','postconditionIds','rootNodeIds','commandIds','interfaceIds','designSourceRefs','claimRefs']);
const compareCodepoints=(a,b)=>{const aa=Array.from(a),bb=Array.from(b);for(let i=0;i<Math.min(aa.length,bb.length);i++){const d=aa[i].codePointAt(0)-bb[i].codePointAt(0);if(d)return d;}return aa.length-bb.length;};

/** Canonical input is JSON only; collection order is prescribed by field name. */
export function canonicalize(value){
 const seen=new Set();
 function visit(v,key='',depth=0,opaque=false){
  if(depth>256)throw new TypeError('RESOURCE_LIMIT: JSON nesting');
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){if(!Number.isSafeInteger(v)||Object.is(v,-0))throw new TypeError('SCHEMA_INVALID: safe integer required');return String(v);}
  if(typeof v!=='object'||seen.has(v))throw new TypeError('SCHEMA_INVALID: JSON value required');
  if(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null)throw new TypeError('SCHEMA_INVALID: plain object required');
  seen.add(v);let result;
  if(Array.isArray(v)){
   let items=[...v];
   if(!opaque&&identitySets.has(key)){
    const ids=items.map(x=>x?.id??x?.objectId);
    if(ids.every(x=>typeof x==='string')){if(new Set(ids).size!==ids.length)throw new TypeError('SCHEMA_INVALID: duplicate identity');items.sort((a,b)=>compareCodepoints(a.id??a.objectId,b.id??b.objectId));}
   }else if(!opaque&&referenceSets.has(key)){
    const ids=items.map(x=>typeof x==='string'?x:visit(x));if(new Set(ids).size!==ids.length)throw new TypeError('SCHEMA_INVALID: duplicate reference');items=items.sort((a,b)=>compareCodepoints(typeof a==='string'?a:visit(a),typeof b==='string'?b:visit(b)));
   }
   result='['+items.map(x=>visit(x,'',depth+1,opaque)).join(',')+']';
  }else result='{'+Object.keys(v).sort(compareCodepoints).map(k=>JSON.stringify(k)+':'+visit(v[k],k,depth+1,opaque||['expected','annotations','input','parameters','content'].includes(k))).join(',')+'}';
  seen.delete(v);return result;
 }
 return visit(value);
}
export const hashBytes=value=>createHash('sha256').update(value).digest('hex');
export const hash=value=>hashBytes(canonicalize(value));
export const hashObject=hash;
const nonSemantic=new Set(['revision','sources','decisions','sourceRefs','designSourceRefs','annotations','preservationRef','recordedAt','presentation','title','description']);
export function semanticObject(value,opaque=false){if(opaque)return structuredClone(value);if(Array.isArray(value))return value.map(v=>semanticObject(v));if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!nonSemantic.has(k)).map(([k,v])=>[k,semanticObject(v,k==='expected'||k==='input')]));return value;}
export const objectSemanticHash=value=>hash(semanticObject(value));
export const pin=value=>({id:value.id,revision:value.revision,contentHash:hash(value)});
function presentation(value){
 const collected={};
 function walk(v,path=''){if(!v||typeof v!=='object')return;for(const [key,child] of Object.entries(v)){const next=path+'/'+key;if(key==='annotations'||key==='presentation')collected[next]=child;else walk(child,next);}}
 walk(value);return collected;
}
export function computeVersionSet({domain,acceptance,bindings,scope,baseline,decisionSnapshot}){
 const semanticHash=hash({domain:semanticObject(domain??{}),acceptance:semanticObject(acceptance??{})});
 const reviewHash=hash({sources:domain?.sources??[],decisions:domain?.decisions??[],scope:scope??{},baseline:baseline??{},decisionSnapshot:decisionSnapshot??[]});
 const closureHashes={};
 for(const command of domain?.symbols?.filter(x=>x.kind==='command')??[])closureHashes[command.id]=hash({semanticVersion:domain.semanticVersion,command:semanticObject(command),domain:semanticObject(domain),acceptance:semanticObject(acceptance??{})});
 return {semanticHashVersion:SEMANTIC_HASH_VERSION,semanticHash,adoptionHashVersion:ADOPTION_HASH_VERSION,adoptionHash:reviewHash,reviewHash,presentationHash:hash({domain:presentation(domain),acceptance:presentation(acceptance),bindings:presentation(bindings)}),closureHashes};
}
