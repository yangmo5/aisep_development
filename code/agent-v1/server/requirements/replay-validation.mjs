import {createHash} from 'node:crypto';
import {types} from 'node:util';

const MAX_ENTRIES=1024;
const MAX_BYTES=8*1024*1024;
let active=null;
const trustedExtensions=new WeakMap();
let extensionSequence=0;

function plain(value){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&[Object.prototype,null].includes(Object.getPrototypeOf(value));}

// This is deliberately stricter than JSON.stringify: an input with accessors,
// sparse arrays, unsupported prototypes or cycles falls through to the original
// validator rather than allowing a lossy key to alias a valid input.
function encode(value,ancestors=new Set(),seen=new Map(),budget={nodes:0,units:0},depth=0){
  if(++budget.nodes>262144||depth>256)return null;
  budget.units+=typeof value==='string'?value.length:8;
  if(budget.units>32*1024*1024)return null;
  if(value===null)return ['null'];
  if(typeof value==='string')return ['string',value];
  if(typeof value==='boolean')return ['boolean',value];
  if(typeof value==='number')return Number.isSafeInteger(value)&&!Object.is(value,-0)?['number',value]:null;
  if(typeof value==='undefined')return ['undefined'];
  if(typeof value==='function'||typeof value==='symbol'||typeof value!=='object')return null;
  if(types.isProxy(value))return null;
  if(ancestors.has(value))return null;
  if(seen.has(value))return ['ref',seen.get(value)];
  seen.set(value,seen.size+1);
  if(value instanceof Map){
    if(Object.getPrototypeOf(value)!==Map.prototype||Reflect.ownKeys(value).length!==0)return null;
    ancestors.add(value);const entries=[];
    for(const [key,item] of value.entries()){const encodedKey=encode(key,ancestors,seen,budget,depth+1),encodedItem=encode(item,ancestors,seen,budget,depth+1);if(encodedKey===null||encodedItem===null){ancestors.delete(value);return null;}entries.push([encodedKey,encodedItem]);}
    ancestors.delete(value);return ['map',entries];
  }
  if(Array.isArray(value)){
    if(Object.getPrototypeOf(value)!==Array.prototype||Reflect.ownKeys(value).length!==value.length+1||Object.keys(value).length!==value.length)return null;
    ancestors.add(value);const entries=[];
    for(let index=0;index<value.length;index++){
      const descriptor=Object.getOwnPropertyDescriptor(value,String(index));
      if(!descriptor||!descriptor.enumerable||!('value' in descriptor)){ancestors.delete(value);return null;}
      const encoded=encode(descriptor.value,ancestors,seen,budget,depth+1);if(encoded===null){ancestors.delete(value);return null;}entries.push(encoded);
    }
    ancestors.delete(value);return ['array',entries];
  }
  if(!plain(value)||Reflect.ownKeys(value).length!==Object.keys(value).length)return null;
  ancestors.add(value);const entries=[];
  for(const key of Object.keys(value)){
    budget.units+=key.length;
    const descriptor=Object.getOwnPropertyDescriptor(value,key);
    if(!descriptor||!descriptor.enumerable||!('value' in descriptor)){ancestors.delete(value);return null;}
    const encoded=encode(descriptor.value,ancestors,seen,budget,depth+1);if(encoded===null){ancestors.delete(value);return null;}entries.push([key,encoded]);
  }
  ancestors.delete(value);return ['object',entries];
}

function keyFor(parts){
  try{const encoded=encode(parts);if(encoded===null)return null;const text=JSON.stringify(encoded);if(text.length>32*1024*1024)return null;return createHash('sha256').update(text).digest('hex');}catch{return null;}
}

function clone(value){try{return structuredClone(value);}catch{return null;}}
function stats(scope){return Object.defineProperties({},Object.fromEntries(['hits','misses','entries','bytes'].map(key=>[key,{enumerable:true,get:()=>scope[key]}])));}
function evict(scope){
  while(scope.entries>MAX_ENTRIES||scope.bytes>MAX_BYTES){const first=scope.cache.keys().next();if(first.done)break;const entry=scope.cache.get(first.value);scope.cache.delete(first.value);scope.entries--;scope.bytes-=entry.bytes;}
}

export function withReplayValidationScope(read){
  if(active)return read(stats(active));
  const scope={cache:new Map(),hits:0,misses:0,entries:0,bytes:0};active=scope;
  try{return read(stats(scope));}finally{active=null;}
}

export function memoizeReplayValidation(kind,parts,compute,accept=value=>true){
  if(!active)return compute();
  const resolvedParts=typeof parts==='function'?parts():parts;
  const normalizedParts=Array.isArray(resolvedParts)?resolvedParts:[resolvedParts];
  const key=keyFor([kind,...normalizedParts]);
  if(key===null)return compute();
  const cached=active.cache.get(key);
  if(cached){active.hits++;active.cache.delete(key);active.cache.set(key,cached);const result=clone(cached.value);if(result!==null)return result;active.cache.delete(key);active.entries--;active.bytes-=cached.bytes;}
  active.misses++;
  const value=compute();
  if(!accept(value))return value;
  const detached=clone(value);if(detached===null)return value;
  const bytes=Buffer.byteLength(key+JSON.stringify(detached),'utf8');
  if(bytes>MAX_BYTES)return value;
  active.cache.set(key,{value:detached,bytes});active.entries++;active.bytes+=bytes;evict(active);return clone(detached);
}

export function registerReplayValidationExtension(extension){
  // Only module-owned, audited hooks with no mutable captured validation state
  // may register. Unknown caller extensions always use the uncached path.
  if(!plain(extension)||!Object.isFrozen(extension))throw new TypeError('Replay validation extensions must be frozen plain objects');
  if(!trustedExtensions.has(extension))trustedExtensions.set(extension,`extension.${++extensionSequence}`);
  return trustedExtensions.get(extension);
}
export function replayValidationExtensionKey(extension){return trustedExtensions.get(extension)??null;}
export const replayValidationLimits=Object.freeze({maxEntries:MAX_ENTRIES,maxBytes:MAX_BYTES});
