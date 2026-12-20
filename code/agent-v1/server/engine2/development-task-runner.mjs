// Run only the nodes owned by this caller. The approved graph is read-only.
// Other producers supply materialized evidence through basis.read. A planned
// path or a node labelled completed is never evidence of bytes on disk.
import {canonicalHash} from '../requirements/identity-core.mjs';
import {validateDevelopmentTaskPlan,developmentTaskImpact} from './development-task-plan.mjs';

const active=new Set(),occupied=new Set();
const digest=s=>typeof s==='string'&&/^[a-f\d]{64}$/u.test(s);
const normalize=s=>s.replaceAll('\\','/').normalize('NFC').toLowerCase();
const now=()=>new Date().toISOString();
const fault=code=>Object.assign(Error(code),{code});
function outputs(task,list){
  if(!Array.isArray(list)||list.length!==task.outputs.length)return null;
  const result=[];
  for(const declared of task.outputs){
    const item=list.find(o=>o?.artifactId===declared.id);
    if(!digest(item?.sha256))return null;
    result.push({artifactId:declared.id,sha256:item.sha256});
  }
  return result;
}
function resolveInputs(task,read,done){
  const pins=[];
  for(const input of task.inputs){
    const source=done.get(input.sourceNodeId);
    const sha256=source?source.outputs.find(o=>o.artifactId===input.artifactId)?.sha256:read(input);
    if(!digest(sha256))return null;
    pins.push({sourceNodeId:input.sourceNodeId,artifactId:input.artifactId,contractHash:input.contractHash,sha256});
  }
  return pins;
}
// A definition change is only the start of invalidation. In particular a
// checker change can invalidate a later service even if the result is true.
export function affectedTasks(previousPlan,plan,seeds=[]){
  const impacted=new Set([...seeds,...(previousPlan?developmentTaskImpact({previousPlan,nextPlan:plan}).invalidatedTaskIds:[])]);
  for(const id of impacted)for(const edge of plan.edges)if(edge.source===id&&edge.propagatesChange)impacted.add(edge.target);
  return impacted;
}

// Adapters own actual execution and evidence, including restoring a known
// result after interruption. save must commit synchronously before we invoke
// an adapter. It receives independent snapshots, never the approved plan.
export async function runReadyTasks({plan,runId,basis,adapters={},load,save,signal,budget={}}){
  const check=validateDevelopmentTaskPlan(plan);
  if(!check.valid)throw fault('TASK_PLAN_INVALID');
  if(!basis?.projectId||!runId||!Number.isSafeInteger(basis.attempt)||basis.attempt<1||
    !digest(basis.environmentHash)||!digest(basis.developmentInputSha256)||typeof basis.read!=='function'||
    typeof save!=='function'||typeof load!=='function')throw fault('TASK_BASIS_INVALID');
  const targets=new Set(basis.targets??Object.keys(adapters)),nodes=new Map(plan.nodes.map(n=>[n.id,n]));
  if(!targets.size||[...targets].some(id=>!nodes.has(id)))throw fault('TASK_TARGET_INVALID');
  const invalid=affectedTasks(basis.previousPlan,plan,basis.invalidate),done=new Map(),blocked=new Set();
  const started=Date.now(),limit=budget.maxDispatches??targets.size,spent=budget.spent??0;
  if((budget.maxMs!==undefined&&(!Number.isFinite(budget.maxMs)||budget.maxMs<0))||
    ![limit,spent,budget.maxRetries??0].every(n=>Number.isSafeInteger(n)&&n>=0))throw fault('TASK_BUDGET_INVALID');
  const binding={schema:'aisep-task-execution/1',projectId:basis.projectId,runId,planHash:plan.planHash,attempt:basis.attempt,
    inputHash:plan.source.inputHash,developmentInputSha256:basis.developmentInputSha256,environmentHash:basis.environmentHash};
  const busy=new Set((basis.busyPaths??[]).map(normalize));
  let dispatched=0;
  function state(){
    if(signal?.aborted)return 'CANCELLED';
    if(!plan.current||plan.planHash!==binding.planHash||basis.inputHash!==binding.inputHash||basis.planHash!==binding.planHash||
      basis.environmentHash!==binding.environmentHash||basis.attempt!==binding.attempt||basis.projectId!==binding.projectId||
      basis.developmentInputSha256!==binding.developmentInputSha256||basis.current?.()!==true)return 'STALE';
    if(basis.authorized?.()!==true)return 'UNAUTHORIZED';
    if(basis.available?.()===false)return 'UNAVAILABLE';
  }
  const exhausted=()=>spent+dispatched>=limit||Date.now()-started>=(budget.maxMs??Infinity);
  async function visit(task){
    const id=task.id,executor=adapters[id];
    const paths=[...task.outputs.map(o=>o.path).filter(Boolean),...(executor?.writes??[])].map(normalize);
    const locks=paths.map(p=>JSON.stringify([binding.projectId,p]));
    const base={...binding,taskId:id,definitionHash:task.definitionHash,executor:executor?.id??null,executorHash:executor?.hash??null};
    const record=(status,extra={})=>{
      const row={...base,status,...extra};
      const result=save(structuredClone(row));
      if(result?.then)throw fault('TASK_RECEIPT_NOT_COMMITTED');
      return row;
    };
    const prior=load(id);
    const sameAttempt=prior?.runId===runId&&prior?.planHash===binding.planHash&&prior.attempt===binding.attempt;
    const reject=reason=>{
      const status=reason==='CANCELLED'?'cancelled':reason==='STALE'?'stale':'blocked';
      const event={reason,finishedAt:now()};
      // A refused second request must not turn an earlier write or an unknown
      // outcome back into a fresh candidate for execution.
      if(!base.startedAt&&(prior?.status==='running'||prior?.reason==='OUTCOME_UNKNOWN'||
        (sameAttempt&&['passed','failed','stale','cancelled'].includes(prior.status))))return {...base,status,...event};
      return record(status,event);
    };
    if(locks.some(k=>occupied.has(k))||paths.some(p=>busy.has(p)))return reject('PATH_BUSY');
    for(const k of locks)occupied.add(k);
    try{
      const denied=state();if(denied)return reject(denied);
      if(task.predecessorIds.some(id=>blocked.has(id)))return reject('PREDECESSOR_BLOCKED');
      if(task.unresolved?.length)return reject('UNRESOLVED');
      if(!executor?.id||!digest(executor.hash)||executor.executionKind!==task.executionKind||typeof executor.run!=='function')return reject('CAPABILITY_MISSING');
      const inputs=resolveInputs(task,basis.read,done);if(!inputs)return reject('MISSING_INPUT');
      base.inputsHash=canonicalHash(inputs);
      const context=canonicalHash([base.projectId,base.inputHash,base.developmentInputSha256,base.environmentHash,base.definitionHash,base.executorHash,base.executor,base.inputsHash]);
      base.contextHash=context;
      const same=prior?.contextHash===context&&prior.projectId===base.projectId&&prior.taskId===id&&prior.definitionHash===task.definitionHash&&
        (prior.planHash===binding.planHash||prior.planHash===basis.previousPlan?.planHash&&Boolean(basis.previousPlan));
      const changed=()=>state()??(executor.hash!==base.executorHash||canonicalHash(resolveInputs(task,basis.read,done))!==base.inputsHash?'STALE':null);
      const guard=()=>{const reason=changed();if(reason)throw fault(reason);};
      const args={task:structuredClone(task),inputs:structuredClone(inputs),binding:{...binding},signal,guard};
      const commit=(value,flags={})=>{
        const invalidated=changed();if(invalidated)return reject(invalidated);
        const accepted=outputs(task,value?.outputs);if(!accepted)throw fault('OUTPUT_MISSING');
        return record('passed',{...flags,outputs:accepted,outputsHash:canonicalHash(accepted),usage:value.usage??null,finishedAt:now()});
      };
      if(prior?.status==='running'){
        if(!same||!sameAttempt||!executor.recover)return reject('OUTCOME_UNKNOWN');
        const recovered=await executor.recover({...args,prior});
        if(!recovered||executor.validate?.(recovered)!==true)return reject('OUTCOME_UNKNOWN');
        base.startedAt=prior.startedAt;return commit(recovered,{recovered:true});
      }
      if(prior?.reason==='OUTCOME_UNKNOWN')return reject('OUTCOME_UNKNOWN');
      if(same&&prior.status==='passed'&&!invalid.has(id)&&outputs(task,prior.outputs)&&
        canonicalHash(prior.outputs)===prior.outputsHash&&executor.validate?.(prior)===true){
        base.startedAt=prior.startedAt;
        return commit(prior,{reused:true,source:{runId:prior.runId,attempt:prior.attempt,planHash:prior.planHash}});
      }
      if(prior?.status==='passed'&&sameAttempt)return reject('STALE');
      // Re-executing a producer invalidates consumers even if its last
      // receipt was lost. A matching output alone is not an old check.
      for(const hit of affectedTasks(null,plan,[id]))invalid.add(hit);
      if(sameAttempt&&['failed','stale','cancelled'].includes(prior.status))return reject('ATTEMPT_CONSUMED');
      if(exhausted())return reject('BUDGET_EXHAUSTED');
      record('pending',{queuedAt:now()});
      for(let retry=0;;retry++){
        const issue=changed();if(issue)return reject(issue);
        if(exhausted())return reject('BUDGET_EXHAUSTED');
        base.startedAt=now();base.retry=retry;
        record('running');dispatched++;
        let value;
        try{value=await executor.run({...args,retry});if(!outputs(task,value?.outputs))throw fault('OUTPUT_MISSING');}
        catch(error){
          const issue=changed();if(issue)return reject(issue);
          const failed=record('failed',{reason:error.code??'EXECUTOR_FAILED',finishedAt:now(),usage:error.usage??null});
          if(!executor.retryable||!error.transient||retry>=(budget.maxRetries??0)||exhausted())return failed;
          continue;
        }
        return commit(value);
      }
    }finally{for(const k of locks)occupied.delete(k);}
  }
  const key=JSON.stringify([binding.projectId,runId,binding.planHash,binding.attempt]);
  if(active.has(key))return {ok:false,dispatched:0,executionScheduled:false,
    tasks:[...targets].map(taskId=>({...binding,taskId,status:'blocked',reason:'IN_PROGRESS'}))};
  active.add(key);
  try{
  for(const id of check.topologicalTaskIds){
    const task=nodes.get(id);
    if(!targets.has(id)){
      if(task.predecessorIds.some(k=>blocked.has(k)))blocked.add(id);
      continue;
    }
    const result=await visit(task);done.set(id,result);
    if(result.status!=='passed')blocked.add(id);
  }
  const tasks=[...done.values()];
  return {ok:tasks.every(row=>row.status==='passed'),tasks,executionScheduled:dispatched>0,dispatched};
  }finally{active.delete(key);}
}
