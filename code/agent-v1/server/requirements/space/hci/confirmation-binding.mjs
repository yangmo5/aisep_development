// Resolve a named approver to the operation that reads their confirmation.
// Mere membership of a role in the same project or table is not sufficient.
import {required,lookupFor,matchInputs,keyInputs} from './record-target.mjs';

function keyedUpdate(action,query,key,store){
  const match=lookupFor(query,action);
  const write=action.effects.find(effect=>effect.fieldId===store)?.value;
  if(match?.length!==1||write?.op!=='map'||write.collection?.op!=='field'||write.collection.id!==store)return null;
  const branch=write.value;
  if(branch?.op!=='if'||branch.then?.op!=='record'||branch.else?.op!=='variable'||branch.else.name!==write.as||
    matchInputs(branch.condition,write.as,[key],action)?.[0]!==match[0].inputId)return null;
  const keep=branch.then.fields[key];
  return keep?.op==='get'&&keep.fieldId===key&&keep.record?.op==='variable'&&keep.record.name===write.as
    ?{input:match[0].inputId,write,fields:branch.then.fields}:null;
}

export function confirmationBindings(model){
  const bindings=[];
  for(const query of model.queries??[]){
    if(query.businessKey?.columns?.length!==1||query.source?.op!=='field'||query.projection?.op!=='record')continue;
    const key=query.projection.fields[query.businessKey.columns[0]]?.fieldId,store=query.source.id;
    if(!key)continue;
    const candidates=model.actions.flatMap(action=>{
      const link=keyedUpdate(action,query,key,store);return link?[{action,...link}]:[];
    });
    for(const selected of candidates){
      const {action,input}=selected;
      const checks=required(action.guard).filter(n=>n.op==='get'&&n.record?.op==='only'&&keyInputs(n.record.collection,store,[key],action)?.[0]===input);
      const roles=new Set();
      for(const condition of checks){
        const writers=candidates.filter(other=>{
          const value=other.fields[condition.fieldId];
          return other!==selected&&value?.op==='literal'&&value.value===true&&value.valueType?.kind==='bool';
        });
        if(writers.length===1&&writers[0].action.allowedRoles.length===1)roles.add(writers[0].action.allowedRoles[0]);
      }
      if(roles.size)bindings.push({...selected,query,key,store,checks,roles:[...roles]});
    }
  }
  return bindings;
}

export function confirmedOperation(model,roleId,text){
  const rule=/(?:需|须|不用|不再|才|超过|第.{1,6}次|\b(?:after|before|must|needs?|requires?|unless|without|only)\b)/iu;
  const approval=/(?:确认|同意|批准|审批|核准|审核|签字|\b(?:approve\w*|approval|confirm\w*|consent|sign[ -]off)\b)/iu;
  if(!rule.test(text)||!approval.test(text)||/改名|重命名|名称|角色名|\brename\b/iu.test(text))return null;
  const matches=new Set(confirmationBindings(model).filter(b=>b.roles.includes(roleId)).map(b=>b.action.id));
  return matches.size===1?[...matches][0]:null;
}
