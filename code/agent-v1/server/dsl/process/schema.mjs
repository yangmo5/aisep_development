import {ID_PATTERN,diagnostic,inspectJSON,validateStructure} from '../schema.mjs';
import {hash} from '../hash.mjs';

const text={type:'string',minLength:1},id={type:'string',pattern:ID_PATTERN};
const digest={type:'string',pattern:'^[a-f0-9]{64}$'},type={type:'string',pattern:'^[A-Za-z][A-Za-z0-9._:/-]{0,127}$'};
const enumeration=(...values)=>({enum:values});
const object=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const array=(items,{nonempty=false,unique=false}={})=>({type:'array',items,...(nonempty?{minItems:1}:{}),...(unique?{uniqueItems:true}:{})});
const ids=array(id,{unique:true}),nullable=value=>({anyOf:[value,{type:'null'}]});
const sourcePin=object({id,revision:{type:'integer',minimum:0},contentHash:digest,artifactRef:text});
const clausePin=object({id,templateId:id,version:text,releaseHash:digest,clauseId:id,clauseHash:digest,artifactRef:text});
const checkerPin=object({id,version:text,implementationHash:digest});
const capabilityPin=object({id,version:text});
const inputSource={oneOf:[object({kind:enumeration('external'),artifactId:id}),object({kind:enumeration('task'),taskId:id,outputId:id})]};
const task=object({id,label:text,automation:enumeration('automatic','manual','unsupported'),dependsOn:ids,inputs:array(object({name:id,type,source:inputSource})),outputs:array(object({id,type})),checkerRef:nullable(checkerPin),capabilityRef:nullable(capabilityPin),templateClauseRefs:{...ids,minItems:1},sourceRefs:{...ids,minItems:1}});

/** Independent task graph contract. It grants fixture execution only. */
export const processSchema={...object({schema:enumeration('aisep-process-ir/1'),id,revision:{type:'integer',minimum:0},executionPolicy:enumeration('fixture_only'),projectProfile:object({id,kind:enumeration('quotation','inventory','engineering'),parameters:{type:'object'},sourcePins:array(sourcePin,{nonempty:true})}),templateClauseRefs:array(clausePin,{nonempty:true}),inputs:array(object({id,type})),tasks:array(task,{nonempty:true})}),$schema:'https://json-schema.org/draft/2020-12/schema'};

export function validateProcess(process){
  const json=inspectJSON(process);return json.length?json:validateStructure(process,processSchema);
}

/** The content envelope preserves arrays even when payload keys resemble IR collections. */
export const hashArtifactContent=content=>hash({content});
export const processDiagnostic=(code,objectId,message,path='')=>diagnostic(code,objectId,path,message);

export function artifactMap(value){
  if(value instanceof Map)return new Map(value);
  if(Array.isArray(value))return new Map(value.map(item=>[item?.id,item]));
  if(value&&typeof value==='object')return new Map(Object.entries(value));
  return new Map();
}

/** Metadata suffices at compile time; execution requires hash-checked observed content. */
export function validateArtifact(artifact,{id:expectedId,type:expectedType,requireContent=true}={}){
  const out=[],issue=message=>out.push(processDiagnostic('PROCESS_ARTIFACT_INVALID',expectedId||artifact?.id||'',message));
  if(!artifact||typeof artifact!=='object'||Array.isArray(artifact)){issue('Artifact must be an object');return out;}
  if(Object.keys(artifact).some(key=>!['id','type','contentHash','content'].includes(key)))issue('Artifact contains undeclared fields');
  if(requireContent&&(typeof artifact.id!=='string'||!new RegExp(ID_PATTERN).test(artifact.id)))issue('Observed artifact needs an explicit valid identity');
  if(expectedId!==undefined&&artifact.id!==undefined&&artifact.id!==expectedId)issue('Artifact identity differs from its binding');
  if(expectedType!==undefined&&artifact.type!==expectedType)issue('Artifact nominal type differs from its declaration');
  if(typeof artifact.type!=='string'||!new RegExp(type.pattern).test(artifact.type))issue('Artifact nominal type is invalid');
  if(typeof artifact.contentHash!=='string'||!new RegExp(digest.pattern).test(artifact.contentHash))issue('Artifact hash must be lowercase SHA-256');
  const hasContent=Object.hasOwn(artifact,'content');
  if(requireContent&&!hasContent)issue('Execution artifact needs observed content');
  if(hasContent){const json=inspectJSON(artifact.content);if(json.length)issue('Artifact content must be bounded canonical JSON');else if(hashArtifactContent(artifact.content)!==artifact.contentHash)issue('Artifact hash differs from observed content');}
  return out;
}
