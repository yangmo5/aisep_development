// Exact, bounded replacements and missing object-leaf additions inside one existing requirements object.
import {hashBytes} from '../dsl/hash.mjs';
import {inspectJSON,validateStructure,ID_PATTERN} from '../dsl/schema.mjs';

export const localEditLimits=Object.freeze({maxEdits:8,maxChars:16000,maxPathChars:512,maxPathSegments:32});
const collections=['goals','terms','roles','entities','actions','constraints','qualities','questions','acceptance','scenarios'];
const editPath={type:'string',minLength:1,maxLength:localEditLimits.maxPathChars};
const editEntry={oneOf:[
 {type:'object',properties:{path:editPath,expectedValue:{},value:{}},required:['path','expectedValue','value'],additionalProperties:false},
 {type:'object',properties:{path:editPath,expectedMissing:{type:'boolean',enum:[true]},value:{}},required:['path','expectedMissing','value'],additionalProperties:false},
 {type:'object',properties:{path:editPath,expectedValueHash:{type:'string',pattern:'^[a-f0-9]{64}$'},value:{}},required:['path','expectedValueHash','value'],additionalProperties:false},
]};
export const localEditPatchSchema={
 type:'object',properties:{op:{enum:['edit']},collection:{enum:collections},id:{type:'string',pattern:ID_PATTERN},baseObjectHash:{type:'string',pattern:'^[a-f0-9]{64}$'},edits:{type:'array',minItems:1,maxItems:localEditLimits.maxEdits,items:editEntry}},
 required:['op','collection','id','baseObjectHash','edits'],additionalProperties:false,
};
const forbidden=new Set(['__proto__','prototype','constructor']);
function fail(code,message,objectId='',path=''){
 const error=new Error(message);error.code=code;error.diagnostics=[{code,severity:'error',objectId,path,message}];throw error;
}

// Deliberately byte-derived: semantic canonicalization can reorder arrays.
export const requirementObjectHash=object=>hashBytes(JSON.stringify(object));
function equalJSON(a,b){
 if(a===b)return true;
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a))return a.length===b.length&&a.every((item,index)=>equalJSON(item,b[index]));
 const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equalJSON(a[key],b[key]));
}
function safeKeys(value,objectId,path){
 if(!value||typeof value!=='object')return;
 for(const [key,child] of Object.entries(value)){
  if(forbidden.has(key))fail('REQUIREMENT_EDIT_INVALID','Reserved property keys cannot occur in local edit values',objectId,path);
  safeKeys(child,objectId,path);
 }
}
function pointer(path,objectId){
 if(path.length>localEditLimits.maxPathChars||!path.startsWith('/')||/~(?:[^01]|$)/.test(path))fail('REQUIREMENT_EDIT_INVALID','Use a bounded absolute JSON Pointer with valid ~0 and ~1 escapes',objectId,path);
 const parts=path.slice(1).split('/').map(part=>part.replace(/~1/g,'/').replace(/~0/g,'~'));
 if(parts.length>localEditLimits.maxPathSegments||parts.some(part=>forbidden.has(part))||parts[0]==='id')fail('REQUIREMENT_EDIT_INVALID','Local edit paths cannot change object identity or traverse reserved keys',objectId,path);
 return parts;
}
function location(object,parts,objectId,path,expectedMissing=false){
 let parent=object;
 for(let n=0;n<parts.length;n++){
  const key=parts[n];
  if(parent===null||typeof parent!=='object')fail('REQUIREMENT_EDIT_INVALID','Every local edit parent must already exist as an object',objectId,path);
  if(n===parts.length-1&&expectedMissing){
   if(Array.isArray(parent))fail('REQUIREMENT_EDIT_INVALID','Missing local edit leaves can only be added to objects, not arrays',objectId,path);
   if(Object.hasOwn(parent,key))fail('REQUIREMENT_EDIT_PRECONDITION_FAILED','Local edit expectedMissing requires a missing own property',objectId,path);
   return {parent,key};
  }
  if(!Object.hasOwn(parent,key)||Array.isArray(parent)&&(!/^(?:0|[1-9][0-9]*)$/.test(key)||!Number.isSafeInteger(Number(key))||Number(key)>=parent.length))fail('REQUIREMENT_EDIT_INVALID','Every local edit path must already exist as an own property or canonical array index',objectId,path);
  if(n===parts.length-1)return {parent,key,value:parent[key]};
  parent=parent[key];
 }
}
const prefix=(a,b)=>a.length<=b.length&&a.every((part,index)=>part===b[index]);

export function requirementObjectPathHashes(object,paths){
 const objectId=object?.id??'';
 if(!object||typeof object!=='object'||Array.isArray(object)||inspectJSON(object).length||inspectJSON(paths).length||!Array.isArray(paths)||paths.length<1||paths.length>localEditLimits.maxEdits||paths.some(path=>typeof path!=='string')||new Set(paths).size!==paths.length||JSON.stringify(paths).length>localEditLimits.maxChars)fail('REQUIREMENT_EDIT_INVALID','Path hash reads require a bounded plain JSON object and one to eight distinct JSON Pointers',objectId);
 return paths.map(path=>({path,valueHash:requirementObjectHash(location(object,pointer(path,objectId),objectId,path).value)}));
}

export function applyRequirementObjectEdit(object,patch){
 const json=inspectJSON(patch);if(json.length)fail('REQUIREMENT_EDIT_INVALID','Local edits require bounded plain JSON values',object?.id??'');
 const shape=validateStructure(patch,localEditPatchSchema);if(shape.length)fail('REQUIREMENT_EDIT_INVALID','Local edit must match its closed operation contract',object?.id??'');
 if(JSON.stringify(patch).length>localEditLimits.maxChars)fail('REQUIREMENT_EDIT_INVALID','A local edit patch exceeds 16000 characters',object?.id??'');
 if(!object||object.id!==patch.id)fail('REQUIREMENT_EDIT_INVALID','Local edit requires its existing stable object identity',patch.id);
 if(requirementObjectHash(object)!==patch.baseObjectHash)fail('REQUIREMENT_OBJECT_HASH_CONFLICT','Refresh the exact current object before editing it',patch.id);
 const prepared=[];
 for(const edit of patch.edits){
  const parts=pointer(edit.path,patch.id);
  if(prepared.some(previous=>prefix(previous.parts,parts)||prefix(parts,previous.parts)))fail('REQUIREMENT_EDIT_INVALID','Local edit paths must be distinct and must not overlap',patch.id,edit.path);
  safeKeys(edit.expectedValue,patch.id,edit.path);safeKeys(edit.value,patch.id,edit.path);
  const current=location(object,parts,patch.id,edit.path,edit.expectedMissing===true);
  if(Object.hasOwn(edit,'expectedValueHash')){
   if(requirementObjectHash(current.value)!==edit.expectedValueHash)fail('REQUIREMENT_EDIT_PRECONDITION_FAILED','Local edit expectedValueHash does not match the exact current serialized value',patch.id,edit.path);
  }else if(!edit.expectedMissing&&!equalJSON(current.value,edit.expectedValue))fail('REQUIREMENT_EDIT_PRECONDITION_FAILED','Local edit expectedValue does not match the exact current value',patch.id,edit.path);
  prepared.push({...edit,parts});
 }
 const next=structuredClone(object);
 for(const edit of prepared){const target=location(next,edit.parts,patch.id,edit.path,edit.expectedMissing===true);target.parent[target.key]=structuredClone(edit.value);}
 return next;
}
