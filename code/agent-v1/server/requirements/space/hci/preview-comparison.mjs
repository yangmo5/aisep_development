import {storedColumn} from './relation-bindings.mjs';
// Compare the operation just attempted, not example trajectories. Both runs
// use the SAME pre-action snapshot, participant and server-owned date. The
// original is read-only. If a previous step made this snapshot impossible
// under the original rules, there is no fair comparison for the next step.
import {canonicalHash} from '../../identity.mjs';
import {permitsTrialRole,trialOperation} from './trial-flow.mjs';

const same=(left,right)=>canonicalHash(left)===canonicalHash(right);
const command=({id,name,inputFields,allowedRoles})=>({id,name,allowedRoles,
  inputs:inputFields.map(({sourceRefs,...field})=>field)});
const readContract=r=>({roles:r.roles,people:r.participants,labels:r.space.presentation?.queryLabels??{},
  queries:(r.candidate.queryModule?.queries??[]).map(({sourceRefs,...query})=>query)});

// Only compare numbers returned by the two public trial queries to this same
// actor. The private state can disqualify an observation, not supply a value.
function changedNumber(original,current,acting,left,right){
  // We only describe a single changed value. If the state also differs by
  // a flag, another field, row order, or membership, do not tell half a story.
  const stores=Object.keys(left).filter(key=>!same(left[key],right[key]));
  if(stores.length!==1)return;
  const store=stores[0],a=left[store],b=right[store];
  if(!Array.isArray(a)||a.length!==b?.length)return;
  const changed=a.flatMap((r,i)=>same(r,b[i])?[]:[i]);
  if(changed.length!==1)return;
  const old=a[changed[0]],next=b[changed[0]];
  if(typeof old.id!=='string'||!old.id||old.id!==next.id)return;
  const differences=Object.keys(old).filter(k=>!same(old[k],next[k]));
  if(differences.length!==1)return;
  const key=differences[0];
  if(!Number.isSafeInteger(old[key])||!Number.isSafeInteger(next[key]))return;
  let value;
  for(const query of current.candidate.queryModule.queries){
    if(query.source.id!==store||query.inputFields.length||!permitsTrialRole(query,acting.actorRoles))continue;
    const field=storedColumn(query,key),id=storedColumn(query,'id');
    if(!field||!id||!query.businessKey?.columns.includes(id))continue;
    const label=current.space.presentation.queryLabels?.[query.id]?.[field];
    if(!label||/密码|口令|密钥|验证码|身份证|电话|手机|password|token|secret|passcode|credential|phone/iu.test(`${label} ${field}`))continue;
    const read=(r,state)=>{
      const answer=trialOperation(r,{...acting,query:true,state,input:{},
        declaration:r.candidate.queryModule.queries.find(q=>q.id===query.id)});
      if(answer.status!=='allowed')return;
      const rows=answer.rows.filter(row=>row[id]===old.id);
      return rows.length===1?rows[0][field]:undefined;
    };
    const before=read(original,left),after=read(current,right);
    if(before!==old[key]||after!==next[key])continue;
    if(value&&value.label!==label)return;
    value={label,original:before,preview:after};
  }
  return value;
}

export function compareTrialAction(current,acting,action,input,result,carry){
  if(current.space.id!=='space.llm.rules'||current.context||!current.outcomeBaseline||
    !['allowed','denied'].includes(result.status)||!permitsTrialRole(action,acting.actorRoles))return;
  try{
    const prior=current.outcomeBaseline.load();
    if(!prior||prior.context||!same(readContract(prior),readContract(current)))return;
    const previous=prior.candidate.model.actions.find(a=>a.id===action.id);
    if(!previous||!same(command(previous),command(action)))return;
    const {world}=carry(current,prior);
    if(!same(world,current.record.world))return;
    const original=trialOperation(prior,{...acting,declaration:previous,state:structuredClone(world),input});
    if(!['allowed','denied'].includes(original.status))return;
    const comparison={original:original.status,preview:result.status};
    if(original.status==='allowed'&&result.status==='allowed'){
      if(same(original.state,result.state))return;
      const value=changedNumber(prior,current,acting,original.state,result.state);
      if(!value)return;
      comparison.value=value;
    }
    return comparison;
  }catch{
    // Optional observation only: incompatible previous state must neither
    // overwrite nor veto the outcome of the user's actual preview command.
    return;
  }
}
