// A prior example provides inputs, not an expected result. When exactly one
// invariant disappears, try those inputs on both runnable versions. This
// observation must never change a check's status or stand in for user intent.
import {canonicalHash} from '../../identity.mjs';
import {clockInput} from '../../calendar.mjs';
import {stepInput} from '../projectors.mjs';
import {permitsTrialRole} from './trial-flow.mjs';
import {sourcePolicy} from './source-conditions.mjs';

const same=(a,b)=>canonicalHash(a)===canonicalHash(b);
const single=list=>list.length===1?list[0]:undefined;
const onlySemantics=({sourceRefs,...rest})=>rest;
const contract=r=>({roles:r.roles,people:r.participants,actions:r.candidate.model.actions.map(onlySemantics),
  queries:(r.candidate.queryModule?.queries??[]).map(onlySemantics),initial:r.initial});
function difference(prior,next){
  if(!prior||prior.context||!same(contract(prior),contract(next)))return;
  const a=prior.candidate.model.constraints,b=next.candidate.model.constraints;
  const removed=single(a.filter(c=>!b.some(other=>other.id===c.id)));
  if(removed&&same(a.filter(c=>c!==removed).map(onlySemantics),b.map(onlySemantics)))return removed;
}

// Keep the original quotes, including the request, even when shown together.
// The grouping is for navigation only; it never resolves either requirement.
function request(r,claims){
  const last=r.space.sources.findLast(s=>['user_stated','user_answer','user_confirmed','feedback'].includes(s.kind));
  if(last?.kind!=='feedback'||last.confirmed===false||last.role==='assistant'||/[?？]/u.test(last.text))return;
  const part=single(sourcePolicy(last).parts.filter(p=>/^(?:取消|去掉|撤销|删除|移除|remove |drop )/iu.test(p.text)));
  if(!part||part.conditional||/除了|例外|仅|除外|不要|不必|还是|或者|改为|换成|但|[?？]/u.test(part.text))return;
  // Only group a standalone withdrawal. A replacement, exception or
  // question elsewhere in the same message must remain in view.
  const rest=last.text.slice(part.start+part.text.length).replace(/^[，,。；;\s]+|[，,。；;！!\s]+$/gu,'');
  if(last.text.slice(0,part.start).trim()||rest&&!/^[^，,。；;！!\n]{0,36}(?:不变|照旧|保持原样)$/u.test(rest))return;
  return single(claims.filter(c=>c.sourceId===last.id&&c.start===part.start&&c.quote===part.text));
}
function changedView(r,acting,old,next,execute){
  for(const q of r.candidate.queryModule?.queries??[]){
    if(q.inputFields.length||!permitsTrialRole(q,[acting.roleId]))continue;
    const read=state=>execute(r,{...acting,declaration:q,query:true,state:structuredClone(state),input:{}});
    const a=read(old),b=read(next);
    if(a.status==='allowed'&&b.status==='allowed'&&Array.isArray(a.rows)&&Array.isArray(b.rows)&&!same(a.rows,b.rows))return true;
  }
  return false;
}
function replay(prior,r,removed,execute){
  let left=48;
  for(const {steps,trajectory} of prior.plans){
    let state=structuredClone(prior.initial);
    for(const {step,declaration,roleId,number,roles} of steps){
      if(--left<0)return;
      if(step.kind!=='action'||!declaration||clockInput(declaration)||roles.length!==1||!roleId||number!==1)break;
      const acting={roleId,number},input=stepInput(step,state);
      const attempt=(v,op)=>execute(v,{...acting,declaration:op,state:structuredClone(state),input:structuredClone(input)});
      const a=attempt(prior,declaration),b=attempt(r,r.candidate.model.actions.find(d=>d.id===declaration.id));
      if(a.status==='denied'&&same(a.violatedConstraintIds??[],[removed.id])&&same(a.state,state)&&
        b.status==='allowed'&&!same(b.state,state)&&changedView(r,acting,state,b.state,execute)){
        return {independent:false,before:'denied',after:'allowed',operationId:declaration.id,action:declaration.name,
          removed:removed.text,roleId,exampleId:trajectory.id,stepId:step.id,inputsHash:canonicalHash([state,input])};
      }
      if(!['allowed','denied'].includes(a.status)||a.status!==b.status||!same(a.state,b.state)||
        a.status==='denied'&&!same(state,a.state))break;
      state=a.state;
    }
  }
}
export function exampleChange(r,cases,execute){
  if(r.context||!r.outcomeBaseline)return;
  const clauses=cases.map(c=>c.claim).filter(c=>c.kind==='unverifiedClause');
  const ask=request(r,clauses);
  if(!ask)return;
  try{
    const prior=r.outcomeBaseline.load(),removed=difference(prior,r);
    if(!removed||prior.space.sources.some(s=>s.id===ask.sourceId))return;
    const old=single(clauses.filter(c=>prior.space.sources.some(s=>s.id===c.sourceId)&&c.quote.length>=4&&removed.text.includes(c.quote)));
    if(!old)return;
    // If another requirement is quoted in the request, it cannot be
    // silently grouped under the removed check. No synonym inference.
    if(clauses.some(c=>c!==old&&c!==ask&&c.quote.length>=3&&ask.quote.includes(c.quote)))return;
    const change=replay(prior,r,removed,execute);
    if(change)return {...change,originalCase:old.id,requestCase:ask.id};
  }catch{
    // No comparison when a predecessor is absent or cannot run this example.
  }
}
export function validExampleChange(change,checks){
  if(!change||change.independent!==false||change.before!=='denied'||change.after!=='allowed'||
    !['exampleId','stepId','operationId','action','removed','roleId'].every(k=>typeof change[k]==='string'&&change[k].trim())||
    !/^[a-f0-9]{64}$/u.test(change.inputsHash))return false;
  const clause=id=>single(checks.filter(x=>x.caseId===id&&x.status==='unmeasured'&&x.path==='unverifiedClause'));
  const old=clause(change.originalCase),ask=clause(change.requestCase);
  return !!(old&&ask&&old!==ask&&ask.origin==='feedback'&&old.condition?.quote&&change.removed.includes(old.condition.quote));
}
