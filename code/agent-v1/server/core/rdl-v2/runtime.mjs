import {isDeepStrictEqual as equal} from 'node:util';
import {canonicalHash} from '../../requirements/identity.mjs';
import {withReplayValidationScope} from '../../requirements/replay-validation.mjs';
import {requirementSymbols} from '../../requirements/model.mjs';
import {evaluateExpressionV2} from '../../requirements/value-language-v2.mjs';
import {permitsTrialRole,trialOperation} from '../../requirements/space/hci/trial-flow.mjs';
import {clientInputs} from '../../requirements/calendar.mjs';
import {stageCommand} from './storage.mjs';

const hasRole=(op,role)=>!op.roles.length||op.roles.includes(role);
const deny=(state,code)=>({status:'denied',state,reasonCodes:[code],notices:[]});
function visibleQueries(resolved,acting,state){
 const queries={};
 for(const declaration of resolved.candidate.queryModule.queries){
  if(declaration.inputFields.length||!permitsTrialRole(declaration,acting.actorRoles))continue;
  const q=trialOperation(resolved,{...acting,declaration,state,input:{},query:true});
  if(q.status==='allowed')queries[declaration.id]=q.rows;
 }
 return queries;
}
function validValue(value,column){
 if(value===null)return column.nullable;
 switch(column.type){
  case 'integer':return Number.isSafeInteger(value);
  case 'bool':return typeof value==='boolean';
  case 'text':return typeof value==='string';
  default:return false;
 }
}
function passesInvariants(resolved,state,acting){
 const model=resolved.candidate.model;
 const values=Object.fromEntries(Object.entries(state).map(([key,value])=>[key,value===null?{kind:'null'}:{kind:'known',value}]));
 const context={symbols:requirementSymbols(model),values,actor:{roles:acting.actorRoles}};
 return model.constraints.every(c=>{
  const result=evaluateExpressionV2(c.condition,context);
  return result.value?.kind==='known'&&result.value.value===true;
 });
}
// First external ABI: a trusted synchronous host can implement existing-row
// updates. No open database handle, unfiltered world or dynamic code is passed.
// Native effects are the exact postcondition in this slice of the IR.
function external(resolved,command,acting,input,prior,expected,stage,implementation){
 const fail=code=>deny(prior,code);
 let patches;
 try{
  const args=structuredClone({queries:visibleQueries(resolved,acting,prior),input,roleId:acting.roleId,participant:acting.number});
  patches=implementation(args);
 }catch{return fail('RDL_EXTERN');}
 if(!Array.isArray(patches)){
  if(patches instanceof Promise)patches.catch(()=>{});
  return fail('RDL_EXTERN');
 }
 const next=structuredClone(prior),seen=new Set();
 for(const patch of patches){
  if(!patch||typeof patch!=='object'||Object.keys(patch).sort().join(',')!=='column,field,key,value')return fail('RDL_MODIFIES');
  const {field,key,column,value}=patch;
  if(!command.modifies.includes(field)||column==='id'||!Array.isArray(next[field]))return fail('RDL_MODIFIES');
  const col=resolved.ir.S.find(f=>f.id===field)?.columns.find(c=>c.id===column);
  const rows=next[field].filter(r=>r.id===key),target=expected[field].filter(r=>r.id===key);
  const ref=JSON.stringify([field,key,column]);
  if(!col||rows.length!==1||target.length!==1||equal(rows[0][column],target[0][column])||seen.has(ref))return fail('RDL_MODIFIES');
  seen.add(ref);
  if(!validValue(value,col))return fail('RDL_TYPE');
  rows[0][column]=value;
  stage({[field]:next[field]});
 }
 return {status:'allowed',state:next};
}
export function executeContract(dir,resolved,params,externs={}){
 const {state,acting,declaration,input}=params;
 const command=resolved.ir.C.find(c=>c.id===declaration.id);
 return stageCommand(dir,resolved.file,state,stage=>{
  if(!command||!hasRole(command,acting.roleId))return deny(state,'ROLE_DENIED');
  const reference=trialOperation(resolved,{...acting,declaration,state,input});
  if(reference.status!=='allowed')return reference;
  const changed=Object.keys(reference.state).filter(id=>!equal(reference.state[id],state[id]));
  if(changed.some(id=>!command.modifies.includes(id)))return deny(state,'RDL_MODIFIES');
  if(command.mode==='extern'){
   const proposed=external(resolved,command,acting,input,state,reference.state,stage,externs[command.id]);
   if(proposed.status!=='allowed')return proposed;
  }
  const persisted=stage(command.mode==='direct'?Object.fromEntries(changed.map(id=>[id,reference.state[id]])):{});
  if(!passesInvariants(resolved,persisted,acting))return deny(state,'RDL_INVARIANT');
  if(!equal(persisted,reference.state))return deny(state,'RDL_ENSURES');
  return {...reference,state:persisted,execution:command.mode};
 });
}

// Only probe complete inputs against rows already filtered for this subject.
// Incomplete forms remain actionable and are validated on submit. No extern
// invocation, trial write, model request or confirmation occurs while reading.
export function projectCapabilities(resolved,linkedRecords){
 return withReplayValidationScope(()=>projectVisibleOperations(resolved,linkedRecords));
}
function projectVisibleOperations(resolved,linkedRecords){
 const {record,ir,candidate}=resolved;
 const {roleId,participant:number=1,world:state}=record;
 const operations=ir.P.filter(p=>hasRole(p,roleId)).map(({id,kind})=>{
  const native=(kind==='command'?candidate.model.actions:candidate.queryModule.queries).find(op=>op.id===id);
  const inputs=kind==='command'?clientInputs(native):native.inputFields;
  return {id,kind,availability:inputs.length?'needs-input':'available'};
 });
 for(const table of linkedRecords?.tables??[]){
  for(const link of table.links){
   const declaration=candidate.model.actions.find(a=>a.id===link.actionId);
   const inputs=clientInputs(declaration);
   if(inputs.length!==1||inputs[0].id!==link.inputId)continue;
   const allowed=[];
   for(const row of table.rows){
    const key=row[table.key];
    const result=trialOperation(resolved,{roleId,number,declaration,state,input:{[link.inputId]:key}});
    if(result.status==='allowed')allowed.push(key);
   }
   link.capability={key:table.key,allowed};
   const op=operations.find(p=>p.id===link.actionId);
   if(op)op.availability=allowed.length?'select-record':'unavailable';
  }
 }
 return {version:ir.version,hash:canonicalHash(ir),operations};
}
