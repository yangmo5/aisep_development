// The run owns these receipts. A frozen engineering plan and the approved
// input retain their original bytes. Only the controller owns issuance IDs.
import fs from 'node:fs';
import path from 'node:path';
import {writeJsonAtomic} from '../store.mjs';
import {canonicalHash as hash} from '../requirements/identity-core.mjs';
import {fileHash} from './publication-record.mjs';
import {runReadyTasks} from '../engine2/development-task-runner.mjs';
const failure=code=>Object.assign(Error(code),{code});
const scope=({projectId,runId,planHash,attempt,inputHash,developmentInputSha256})=>({projectId,runId,planHash,attempt,inputHash,developmentInputSha256});
const key=({attempt,stage})=>`${attempt}-${stage}`;
function location(store,binding,stage){
  if(!Number.isSafeInteger(binding.attempt)||binding.attempt<1||!['checks','publication'].includes(stage))throw failure('TASK_SCOPE_INVALID');
  return path.join(store.runDir(binding.projectId,binding.runId),'task-execution',key({...binding,stage}));
}
function read(store,binding,pin){
  const file=path.join(location(store,binding,pin.stage),'events.json');
  if(!pin.sha256||fileHash(file)!==pin.sha256)throw failure('TASK_RECEIPT_CHANGED');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if(hash(scope(data))!==hash(scope(binding))||data.stage!==pin.stage||!Array.isArray(data.events))throw failure('TASK_RECEIPT_CHANGED');
  return data;
}
function journal(store,binding,stage){
  const {projectId,runId}=binding,dir=location(store,binding,stage),file=path.join(dir,'events.json');
  const pins=()=>store.readRun(projectId,runId)?.taskReceipts??[];
  const stamp={attempt:binding.attempt,stage};
  const previous=pins().find(p=>key(p)===key(stamp));
  const archive=previous?read(store,binding,previous):{...scope(binding),stage,events:[]};
  if(!previous){
    fs.mkdirSync(path.dirname(dir),{recursive:true});
    try{fs.mkdirSync(dir);}catch(e){if(e.code==='EEXIST')throw failure('TASK_OUTCOME_UNKNOWN');throw e;}
  }else if(stage==='publication'||!archive.complete&&!archive.issuanceId)throw failure('TASK_OUTCOME_UNKNOWN');
  const recovering=Boolean(previous&&!archive.complete);
  let expected=previous?.sha256;
  function flush(){
    if(pins().find(p=>key(p)===key(stamp))?.sha256!==expected||expected&&fileHash(file)!==expected)throw failure('TASK_RECEIPT_CHANGED');
    writeJsonAtomic(file,archive);
    const pin={...stamp,sha256:fileHash(file)};
    expected=pin.sha256;
    store.updateRun(projectId,runId,{taskReceipts:[pin,...pins().filter(p=>key(p)!==key(pin))]});
  }
  return {archive,flush,load:id=>archive.events.findLast(x=>x.taskId===id),save:row=>{
    if(previous&&archive.complete&&row.status!=='passed')throw failure('TASK_ATTEMPT_CONSUMED');
    if(recovering&&row.status==='passed'&&!row.reused)row.recovered=true;
    archive.events.push(row);flush();
  },complete(){archive.complete=true;flush();}};
}
export function readTaskExecutions({store,projectId,runs,plan,inputSha256,activeRunId}){
  const matches=r=>r.rdl?.developmentInputHash===inputSha256;
  const run=activeRunId?runs.find(r=>r.id===activeRunId&&matches(r)):runs.find(matches);
  if(!plan?.current||!run?.taskReceipts?.length)return [];
  return [...run.taskReceipts].sort((a,b)=>b.attempt-a.attempt||a.stage.localeCompare(b.stage)).flatMap(pin=>{
    try{
      const binding={projectId,runId:run.id,attempt:pin.attempt,inputHash:plan.source.inputHash,planHash:plan.planHash,developmentInputSha256:inputSha256};
      const {events,complete}=read(store,binding,pin);
      if(!complete&&!['running','waiting_user'].includes(run.status)&&
        (events.some(e=>['running','pending'].includes(e.status))&&!events.some(e=>['failed','cancelled','blocked','stale'].includes(e.status))))
        return [{runId:run.id,attempt:pin.attempt,unverified:true}];
      const latest=new Map(events.map(event=>[event.taskId,event]));
      return [...latest.values()].map(({taskId,status,reason,reused,recovered,inputsHash,outputsHash,startedAt,finishedAt,executor,usage})=>
        ({taskId,status,reason,reused,recovered,inputsHash,outputsHash,startedAt,finishedAt,executor,usage,attempt:pin.attempt,runId:run.id}));
    }catch{return [{runId:run.id,attempt:pin.attempt,unverified:true}];}
  });
}
function taskFailure(result){
  const failed=result.tasks.find(t=>t.status!=='passed');
  return failure('TASK_'+(failed?.reason??'EXECUTION_FAILED'));
}
const environment=extra=>hash([process.platform,process.arch,process.version,extra]);
// The registered checker service issues one immutable certificate for the
// whole suite set. Its per-suite results are real controller digests. Never
// invoke it separately for each node or reissue it in the publication phase.
export async function runApplicationTasks({store,plan,binding,files,workspaceDir,signal,current,authorized,execute,inspect,context=[]}){
  const {runId,projectId,profileHash}=binding;
  const archive=journal(store,binding,'checks'),records=archive.archive;
  const byId=new Map(files.map(f=>[f.artifactId,f]));
  function readInput({artifactId}){
    if(artifactId==='artifact.application-profile')return profileHash;
    const file=byId.get(artifactId);if(!file)return null;
    const actual=fileHash(path.join(workspaceDir,file.path));return file.sha256===actual?actual:null;
  }
  let checked,cause,attempted=false;
  const candidate=()=>records.issuanceId?{issuanceId:records.issuanceId}:null;
  const inspectOnce=()=>checked??=inspect(candidate());
  async function observe(guard){
    if(!candidate()){
      if(attempted)throw cause??failure('TASK_CHECK_INCOMPLETE');
      attempted=true;
      try{
        const issued=await execute(guard);
        if(!issued?.issuanceId)throw failure('TASK_CHECK_INCOMPLETE');
        records.issuanceId=issued.issuanceId;archive.flush();
      }catch(error){cause=error;throw error;}
    }
    return inspectOnce();
  }
  const adapters={};
  for(const task of plan.nodes.filter(n=>['application-check','application-certificate'].includes(n.kind))){
    const pin=task.sourcePins.find(p=>p.kind==='registered-independent-suite');
    const proof=receipt=>pin?receipt.suites.find(s=>s.id===pin.id&&s.sha256===pin.contentHash)?.resultHash:receipt.sha256;
    adapters[task.id]={id:pin?.id??'application.certificate',executionKind:'checker',hash:pin?.contentHash??task.definitionHash,
      run:async({guard})=>({outputs:[{artifactId:task.outputs[0].id,sha256:proof(await observe(guard))}],usage:{calls:0}}),
      recover:()=>candidate()?{outputs:[{artifactId:task.outputs[0].id,sha256:proof(inspectOnce())}],usage:{calls:0}}:null,
      validate:row=>Boolean(candidate()&&row.outputs[0].sha256===proof(inspectOnce()))};
  }
  const result=await runReadyTasks({plan,runId,adapters,signal,load:archive.load,save:archive.save,
    basis:{...binding,authorized,current,environmentHash:environment([profileHash,context]),read:readInput}});
  if(!result.ok)throw cause??taskFailure(result);
  archive.complete();return candidate();
}
// Publication already has a single-use attempt directory. The service is the
// only writer, and consumes the same hashes approved by decidePublication.
export async function runPublicationTask({store,plan,binding,accepted,currentHash,authorized,current,publish,confirm}){
  const archive=journal(store,binding,'publication');
  const task=plan.nodes.find(n=>n.id==='development.publication');
  const read=({artifactId})=>{
    const pin=accepted.find(a=>a.artifactId===artifactId);return pin&&currentHash(pin)===pin.sha256?pin.sha256:null;
  };
  let value,cause;
  const service={id:'studio.publication',executionKind:'service',hash:task.definitionHash,writes:['published-revision'],
    async run(){
      try{
        value=await publish();
        if(!value?.ok||!value.revision||!value.buildHash)throw failure('PUBLICATION_FAILED');
        await confirm(value);
      }
      catch(error){cause=error;throw error;}
      return {outputs:[{artifactId:task.outputs[0].id,sha256:hash([value.revision,value.buildHash])}],usage:{calls:0}};
    }};
  const result=await runReadyTasks({plan,runId:binding.runId,basis:{...binding,read,authorized,current,environmentHash:environment('publication')},
    adapters:{[task.id]:service},load:archive.load,save:archive.save});
  if(!result.ok){if(value?.ok===false)return value;throw cause??taskFailure(result);}
  archive.complete();return value;
}
