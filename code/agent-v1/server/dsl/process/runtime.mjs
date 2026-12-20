import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {inspect} from 'node:util';
import {hash,hashBytes} from '../hash.mjs';
import {inspectJSON} from '../schema.mjs';
import {compileProcess,compilationDigest} from './compile.mjs';
import {artifactMap,validateArtifact,validateProcess,processDiagnostic} from './schema.mjs';

const clone=value=>structuredClone(value);
const reportDigest=report=>{const{reportHash,...body}=report;return hash({content:body});};
export const processRunDigest=reportDigest;
const raw=value=>{try{if(!inspectJSON(value).length)return clone(value);}catch{}return{unserializable:true,description:inspect(value,{depth:12,maxArrayLength:1000})};};
const issue=(code,id,message)=>processDiagnostic(code,id,message);
const inactive=(task,execution='not_run',diagnostics=[])=>({taskId:task.id,execution,reuse:'none',fingerprint:null,checkerRef:clone(task.checkerRef),inputRefs:[],outputArtifacts:[],rawObservation:null,rawResult:null,diagnostics});
const outputDiagnostics=(task,outputs)=>{
  const diagnostics=[];
  if(!outputs||typeof outputs!=='object'||Array.isArray(outputs))return[issue('PROCESS_OUTPUT_INVALID',task.id,'Checker outputs must be a named JSON object')];
  const declared=task.outputs.map(x=>x.id),actual=Object.keys(outputs);
  if(declared.length!==actual.length||actual.some(id=>!declared.includes(id)))diagnostics.push(issue('PROCESS_OUTPUT_INVALID',task.id,'Observed outputs must exactly match all declared output names'));
  for(const declaration of task.outputs){const observed=outputs[declaration.id];if(!observed||Object.keys(observed).some(k=>!['type','content','contentHash'].includes(k))){diagnostics.push(issue('PROCESS_OUTPUT_INVALID',task.id,'Observed output has invalid or undeclared artifact fields'));continue;}diagnostics.push(...validateArtifact({...observed,id:declaration.id},{id:declaration.id,type:declaration.type}));}
  return diagnostics;
};
const reusableOutputs=(task,record)=>{
  if(!Array.isArray(record?.outputArtifacts)||record.outputArtifacts.length!==task.outputs.length)return false;
  return task.outputs.every(declaration=>{const matches=record.outputArtifacts.filter(x=>x.id===declaration.id);return matches.length===1&&!validateArtifact(matches[0],{id:declaration.id,type:declaration.type}).length;});
};

/** Executes only trusted registered in-process functions, keeping raw failure observations. */
export async function runProcess(compiled,{checkers=new Map(),capabilities,inputArtifacts=new Map(),outputDir,runId=`run.${randomUUID()}`,previousRun}={}){
  if(typeof runId!=='string'||!/^[A-Za-z][A-Za-z0-9._-]{0,127}$/.test(runId))throw new TypeError('PROCESS_INPUT_INVALID: runId must be a safe directory identifier');
  let storage=null;
  if(outputDir!==undefined){
    if(typeof outputDir!=='string'||!outputDir.length)throw new TypeError('PROCESS_INPUT_INVALID: outputDir');
    const parent=path.resolve(outputDir);fs.mkdirSync(parent,{recursive:true});const directory=path.join(parent,runId);fs.mkdirSync(directory);
    storage={directory,reportPath:path.join(directory,'report.json'),artifactPaths:[],observationPaths:[]};
    fs.mkdirSync(path.join(directory,'artifacts'));fs.mkdirSync(path.join(directory,'observations'));
  }
  const diagnostics=[],safeCompiled=inspectJSON(compiled).length?null:compiled,process=safeCompiled&&!validateProcess(safeCompiled.process).length?clone(safeCompiled.process):null,inputs=artifactMap(inputArtifacts),results=new Map();
  const capabilityMode=capabilities===undefined?'compiled_snapshot':'current_registry';
  const capabilityRefs=Array.isArray(safeCompiled?.capabilityRefs)?clone(safeCompiled.capabilityRefs):[],validCapabilityRefs=capabilityRefs.filter(ref=>ref&&typeof ref==='object'&&!Array.isArray(ref));
  const capabilityPins=new Map(validCapabilityRefs.map(ref=>[ref.taskId,ref]));
  const currentCapabilities=capabilities===undefined?new Map(validCapabilityRefs.map(ref=>[ref.id,{version:ref.version}])):capabilities;
  try{if(!process||safeCompiled?.schema!=='aisep-compiled-process/1'||safeCompiled.readiness!=='ready'||!['taskOrder','checkerRefs','capabilityRefs','inputRefs'].every(k=>Array.isArray(safeCompiled[k]))||safeCompiled.compilationHash!==compilationDigest(safeCompiled)||safeCompiled.processHash!==hash({content:process}))diagnostics.push(issue('PROCESS_COMPILED_INVALID',process?.id||'','A current integrity-valid ready compilation is required'));}
  catch{diagnostics.push(issue('PROCESS_COMPILED_INVALID',process?.id||'','Compiled process is not bounded canonical data'));}
  if(!diagnostics.length){
    const current=compileProcess(process,{checkers,capabilities:currentCapabilities,availableInputs:inputs});diagnostics.push(...current.diagnostics);
    if(['taskOrder','checkerRefs','capabilityRefs'].some(key=>hash({content:compiled[key]})!==hash({content:current[key]})))diagnostics.push(issue('PROCESS_COMPILED_INVALID',process.id,'Compiled execution order and registry bindings differ from a fresh compilation'));
    for(const declaration of process.inputs){diagnostics.push(...validateArtifact(inputs.get(declaration.id),{id:declaration.id,type:declaration.type}));}
  }
  let previousValid=false;
  try{previousValid=previousRun?.schema==='aisep-process-run/1'&&previousRun.processRef?.contentHash===compiled.processHash&&previousRun.reportHash===reportDigest(previousRun);}catch{}
  if(!diagnostics.length){
    const tasks=new Map(process.tasks.map(task=>[task.id,task]));
    for(const id of compiled.taskOrder){
      const task=tasks.get(id),blocked=task.dependsOn.filter(dep=>results.get(dep)?.execution!=='completed');
      if(blocked.length){results.set(id,inactive(task,'blocked',[issue('PROCESS_DEPENDENCY_BLOCKED',id,`Required dependencies did not complete: ${blocked.join(', ')}`)]));continue;}
      const record=inactive(task);
      if(task.capabilityRef){
        const pin=capabilityPins.get(id),registered=pin&&currentCapabilities.get(pin.id);
        const allowed=Boolean(pin&&pin.id===task.capabilityRef.id&&pin.version===task.capabilityRef.version&&registered?.version===pin.version);
        record.capabilityCheck={mode:capabilityMode,expected:pin?clone(pin):null,observed:registered&&typeof registered.version==='string'?{id:pin.id,version:registered.version}:null,allowed};
        if(!allowed){record.execution='blocked';record.diagnostics.push(issue('PROCESS_CAPABILITY_UNAVAILABLE',id,'Required compiled capability pin is unavailable in the current registry before task execution or reuse'));results.set(id,record);continue;}
      }
      const bound=Object.create(null);
      for(const input of task.inputs){const artifact=input.source.kind==='external'?inputs.get(input.source.artifactId):results.get(input.source.taskId)?.outputArtifacts.find(x=>x.id===input.source.outputId);if(!artifact){record.diagnostics.push(issue('PROCESS_INPUT_MISSING',id,'Required observed dependency artifact is unavailable'));continue;}bound[input.name]=clone(artifact);record.inputRefs.push({name:input.name,type:input.type,contentHash:artifact.contentHash,source:clone(input.source)});}
      if(record.diagnostics.length){record.execution='blocked';results.set(id,record);continue;}
      record.fingerprint=hash({content:{processHash:compiled.processHash,task,inputRefs:record.inputRefs,dependencies:task.dependsOn.map(dep=>({taskId:dep,fingerprint:results.get(dep).fingerprint})),checkerRef:task.checkerRef}});
      if(task.automation!=='automatic'){record.execution=task.automation;results.set(id,record);continue;}
      const checker=checkers.get(task.checkerRef.id);
      if(!checker||checker.version!==task.checkerRef.version||checker.implementationHash!==task.checkerRef.implementationHash||typeof checker.run!=='function'){record.execution='blocked';record.diagnostics.push(issue('PROCESS_CHECKER_MISMATCH',id,'Checker binding changed before task execution'));results.set(id,record);continue;}
      const previous=previousValid?previousRun.tasks?.find(t=>t.taskId===id):null;
      if(previous?.execution==='completed'&&previous.fingerprint===record.fingerprint&&reusableOutputs(task,previous)){
        Object.assign(record,{execution:'completed',reuse:'reused',outputArtifacts:clone(previous.outputArtifacts),rawObservation:clone(previous.rawObservation),rawResult:clone(previous.rawResult),reusedFrom:{runId:previousRun.runId,reportHash:previousRun.reportHash}});results.set(id,record);continue;
      }
      record.reuse='fresh';
      try{
        const result=await checker.run({task:clone(task),inputs:clone(bound),runId});record.rawResult=raw(result);record.rawObservation=raw(result?.observation);
        const malformed=!result||typeof result!=='object'||Array.isArray(result)||Object.keys(result).some(k=>!['status','outputs','observation'].includes(k))||!['completed','failed','blocked','unsupported','not_run'].includes(result.status)||!Object.hasOwn(result,'observation')||inspectJSON(result).length;
        if(malformed){record.execution='failed';record.diagnostics.push(issue('PROCESS_RESULT_INVALID',id,'Checker result must follow the bounded JSON result protocol'));}
        else if(result.status==='completed'){
          record.diagnostics.push(...outputDiagnostics(task,result.outputs));record.execution=record.diagnostics.length?'failed':'completed';
          if(record.execution==='completed')record.outputArtifacts=task.outputs.map(output=>({id:output.id,...clone(result.outputs[output.id])}));
        }else record.execution=result.status;
      }catch(error){record.execution='failed';record.rawObservation={error:{name:typeof error?.name==='string'?error.name:'Error',message:typeof error?.message==='string'?error.message:String(error)}};record.rawResult={thrown:clone(record.rawObservation.error)};record.diagnostics.push(issue('PROCESS_CHECKER_FAILED',id,'Registered checker threw during its actual invocation'));}
      results.set(id,record);
    }
  }
  const tasks=diagnostics.length?(process?.tasks||[]).map(task=>inactive(task)):compiled.taskOrder.map(id=>results.get(id));
  const execution=diagnostics.length?'blocked':tasks.every(task=>task.execution==='completed')?'completed':tasks.some(task=>task.execution==='failed')?'failed':tasks.some(task=>task.execution==='blocked')?'blocked':tasks.some(task=>task.execution==='completed')?'partial':'not_run';
  const observedInputs=(process?.inputs||[]).flatMap(declaration=>{const artifact=inputs.get(declaration.id);return!validateArtifact(artifact,{id:declaration.id,type:declaration.type}).length?[clone(artifact)]:[];});
  const report={schema:'aisep-process-run/1',runId,recordedAt:new Date().toISOString(),executionPolicy:'fixture_only',processRef:process?{id:process.id,revision:process.revision,contentHash:compiled.processHash}:null,compilationHash:typeof safeCompiled?.compilationHash==='string'?safeCompiled.compilationHash:null,projectProfile:process?clone(process.projectProfile):null,templateClauseRefs:process?clone(process.templateClauseRefs):[],inputRefs:(process?.inputs||[]).map(declaration=>({id:declaration.id,type:declaration.type,contentHash:typeof inputs.get(declaration.id)?.contentHash==='string'?inputs.get(declaration.id).contentHash:null})),inputArtifacts:observedInputs,checkerRefs:Array.isArray(safeCompiled?.checkerRefs)?clone(safeCompiled.checkerRefs):[],execution,tasks,diagnostics,storage};
  report.capabilityMode=capabilityMode;report.capabilityRefs=capabilityRefs;
  if(storage){
    for(const artifact of observedInputs){const artifactPath=path.join(storage.directory,'artifacts','input-'+hashBytes(artifact.id).slice(0,32)+'.json');fs.writeFileSync(artifactPath,JSON.stringify(artifact,null,2)+'\n',{flag:'wx'});storage.artifactPaths.push(artifactPath);}
    for(const task of tasks){
      const filename=hashBytes(task.taskId).slice(0,32),observationPath=path.join(storage.directory,'observations',filename+'.json');
      fs.writeFileSync(observationPath,JSON.stringify({taskId:task.taskId,execution:task.execution,rawObservation:task.rawObservation,rawResult:task.rawResult},null,2)+'\n',{flag:'wx'});storage.observationPaths.push(observationPath);
      for(const artifact of task.outputArtifacts){const artifactPath=path.join(storage.directory,'artifacts',filename+'-'+hashBytes(artifact.id).slice(0,32)+'.json');fs.writeFileSync(artifactPath,JSON.stringify({taskId:task.taskId,...artifact},null,2)+'\n',{flag:'wx'});storage.artifactPaths.push(artifactPath);}
    }
  }
  report.reportHash=reportDigest(report);
  if(storage)fs.writeFileSync(storage.reportPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  return report;
}
