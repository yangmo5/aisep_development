import {hash} from '../hash.mjs';
import {validateProcess,validateArtifact,artifactMap,processDiagnostic} from './schema.mjs';

const checksum=record=>{const{compilationHash,...body}=record;return hash({content:body});};
export const compilationDigest=checksum;
const sameIO=(declarations,registered,key)=>{
  if(!registered||typeof registered!=='object'||Array.isArray(registered))return false;
  const entries=declarations.map(x=>[x[key],x.type]).sort(([a],[b])=>a<b?-1:a>b?1:0),actual=Object.entries(registered).sort(([a],[b])=>a<b?-1:a>b?1:0);
  return JSON.stringify(entries)===JSON.stringify(actual);
};

/** Pure preparation of a task DAG; no checker is invoked here. */
export function compileProcess(process,{checkers=new Map(),capabilities=new Map(),availableInputs=new Map()}={}){
  const diagnostics=validateProcess(process),out={schema:'aisep-compiled-process/1',readiness:'blocked',process:diagnostics.length?null:structuredClone(process),processHash:null,inputRefs:[],checkerRefs:[],capabilityRefs:[],taskOrder:[],diagnostics};
  const finish=()=>{out.readiness=diagnostics.length?'blocked':'ready';out.compilationHash=checksum(out);return out;};
  if(diagnostics.length)return finish();
  out.processHash=hash({content:process});
  const issue=(code,id,message,path='')=>diagnostics.push(processDiagnostic(code,id,message,path));
  if(!(checkers instanceof Map)||!(capabilities instanceof Map)){issue('PROCESS_REGISTRY_INVALID',process.id,'Checker and capability registries must be trusted Maps');return finish();}
  const inputs=artifactMap(availableInputs),tasks=new Map(),external=new Map(),sources=new Set(),clauses=new Set();
  const unique=(rows,key,collection)=>{const seen=new Set();for(const row of rows){if(seen.has(row[key]))issue('PROCESS_ID_DUPLICATE',row[key],`Duplicate ${collection} identity`);seen.add(row[key]);}return seen;};
  unique(process.tasks,'id','task');unique(process.inputs,'id','external input');unique(process.projectProfile.sourcePins,'id','source');unique(process.templateClauseRefs,'id','template clause');
  if(Array.isArray(availableInputs))unique(availableInputs,'id','available input');
  for(const pin of process.projectProfile.sourcePins)sources.add(pin.id);
  for(const pin of process.templateClauseRefs)clauses.add(pin.id);
  for(const task of process.tasks)tasks.set(task.id,task);
  for(const declaration of process.inputs){
    external.set(declaration.id,declaration);
    const artifact=inputs.get(declaration.id);
    if(!artifact)issue('PROCESS_INPUT_MISSING',declaration.id,'Declared external artifact is unavailable');
    else{
      if(artifact.type!==declaration.type)issue('PROCESS_INPUT_TYPE',declaration.id,'External artifact nominal type differs from declaration');
      const invalid=validateArtifact(artifact,{id:declaration.id,type:declaration.type,requireContent:false});if(invalid.length)issue('PROCESS_INPUT_HASH',declaration.id,'External artifact metadata or observed hash is invalid');
      out.inputRefs.push({id:declaration.id,type:declaration.type,contentHash:typeof artifact.contentHash==='string'?artifact.contentHash:''});
    }
  }
  for(const id of inputs.keys())if(!external.has(id))issue('PROCESS_INPUT_UNDECLARED',String(id),'Available artifact has no process input declaration');
  for(const task of process.tasks){
    unique(task.inputs,'name','task input');unique(task.outputs,'id','task output');
    for(const id of task.sourceRefs)if(!sources.has(id))issue('PROCESS_PROVENANCE_MISSING',task.id,'Task source pin does not resolve');
    for(const id of task.templateClauseRefs)if(!clauses.has(id))issue('PROCESS_PROVENANCE_MISSING',task.id,'Task template clause pin does not resolve');
    for(const id of task.dependsOn)if(!tasks.has(id))issue('PROCESS_DEPENDENCY_MISSING',task.id,`Dependency ${id} does not resolve`);
    for(const input of task.inputs){
      if(input.source.kind==='external'){
        const declaration=external.get(input.source.artifactId);if(!declaration)issue('PROCESS_INPUT_UNDECLARED',task.id,'Task reads an undeclared process input');else if(declaration.type!==input.type)issue('PROCESS_INPUT_TYPE',task.id,'Task input type differs from process declaration');
      }else{
        const producer=tasks.get(input.source.taskId),output=producer?.outputs.find(x=>x.id===input.source.outputId);
        if(!producer||!output||!task.dependsOn.includes(producer.id)||output.type!==input.type)issue('PROCESS_DEPENDENCY_OUTPUT',task.id,'Task input requires a declared output of its explicit direct dependency with the same nominal type');
      }
    }
    if(task.automation==='automatic'&&(!task.checkerRef||!task.capabilityRef)){issue('PROCESS_CHECKER_UNREGISTERED',task.id,'Automatic task requires exact checker and capability pins');continue;}
    if(task.capabilityRef){
      const registered=capabilities.get(task.capabilityRef.id);
      if(!registered||registered.version!==task.capabilityRef.version)issue('PROCESS_CAPABILITY_UNAVAILABLE',task.id,'Required capability version is unavailable');
      out.capabilityRefs.push({taskId:task.id,...task.capabilityRef});
    }
    if(task.checkerRef){
      const registered=checkers.get(task.checkerRef.id);
      out.checkerRefs.push({taskId:task.id,...task.checkerRef});
      if(!registered){issue('PROCESS_CHECKER_UNREGISTERED',task.id,'Pinned checker is not registered');continue;}
      if(registered.version!==task.checkerRef.version||registered.implementationHash!==task.checkerRef.implementationHash||typeof registered.run!=='function')issue('PROCESS_CHECKER_MISMATCH',task.id,'Checker version, implementation hash or callable binding differs');
      if(!sameIO(task.inputs,registered.inputs,'name')||!sameIO(task.outputs,registered.outputs,'id'))issue('PROCESS_IO_MISMATCH',task.id,'Task input/output declarations differ from the registered checker contract');
      if(!task.capabilityRef||registered.capabilityRef?.id!==task.capabilityRef.id||registered.capabilityRef?.version!==task.capabilityRef.version)issue('PROCESS_CAPABILITY_UNAVAILABLE',task.id,'Checker capability does not match the task capability pin');
    }
  }
  const remaining=new Set(tasks.keys()),done=new Set();
  while(remaining.size){const ready=[...remaining].filter(id=>tasks.get(id).dependsOn.every(dep=>done.has(dep))).sort();if(!ready.length)break;for(const id of ready){remaining.delete(id);done.add(id);out.taskOrder.push(id);}}
  if(remaining.size&&!diagnostics.some(d=>d.code==='PROCESS_DEPENDENCY_MISSING'))issue('PROCESS_CYCLE',process.id,'Process task dependency graph must be acyclic');
  return finish();
}
