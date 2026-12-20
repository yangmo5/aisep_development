// Explain only a whole, recognized visibility predicate. Guessing from a role
// name or a visible sample can silently turn a filtered list into an open one.
import {appendedRecord} from '../../requirements/space/hci/relation-bindings.mjs';

// Derive identity scope from writes, never from a column caption. Only a
// server-stamped creator or a blank field subsequently stamped by a handler
// is understood. Unknown assignments invalidate the entire explanation.
function actorBinding(actions,source,column){
 const creators=[],handlers=[];
 let initial,cleared=false;
 for(const action of actions){
  const writes=action.effects.filter(e=>e.fieldId===source);
  if(!writes.length)continue;
  if(writes.length!==1)return;
  const insert=appendedRecord(action,source);
  const empty=value=>value?.op==='literal'&&value.value==='';
  if(insert){
   const origin=insert[column]?.op==='actorId'?'creator':empty(insert[column])?'empty':null;
   if(!origin||initial&&initial!==origin)return;
   initial=origin;creators.push(action);continue;
  }
  const update=writes[0].value,branch=update?.value;
  const row=node=>node?.op==='variable'&&node.name===update.as;
  if(update?.op!=='map'||update.collection?.op!=='field'||update.collection.id!==source||
     branch?.op!=='if'||branch.then?.op!=='record'||!row(branch.else))return;
  const value=branch.then.fields[column];
  if(value?.op==='get'&&row(value.record)&&value.fieldId===column)continue;
  if(value?.op!=='actorId'&&!empty(value))return;
  if(value.op==='actorId')handlers.push(action);
  else cleared=true;
 }
 if(!creators.length)return;
 if(initial==='creator'&&!handlers.length&&!cleared)return {key:'own',writers:creators};
 if(initial==='empty'&&handlers.length)return {key:'holder',writers:handlers};
}

export function visibilityFacts(candidate,query,columns){
 if(!query.visibility||query.inputFields.length||query.source?.op!=='field'||query.predicate?.op!=='literal'||query.predicate.value!==true)return;
 const {roles,actions}=candidate.model;
 if(roles.some(r=>r.recordRules?.length))return;
 const bindings=new Map();
 const direct=x=>x?.op==='get'&&x.record?.op==='variable'&&x.record.name===query.rowVariable;
 const column=x=>direct(x)&&columns.find(c=>c.id===x.fieldId);
 const options=n=>n.op==='any'?n.args:[n];
 function test(node){
  if(node.op==='compare'&&node.operator==='eq'&&node.right?.op==='literal'){
   const f=column(node.left);if(f&&['text','bool'].includes(f.type))return {field:f.name,value:node.right.value};
  }
  const f=column(node);if(f?.type==='bool')return {field:f.name,value:true};
 }
 const result=[];
 for(const roleId of query.allowedRoles){
  const rule={roleId,all:false,own:false,conditions:[]};
  for(const term of options(query.visibility)){
   if(term.op==='hasRole'){if(term.roleId===roleId)rule.all=true;continue;}
   if(term.op==='compare'&&term.operator==='eq'&&term.right?.op==='actorId'&&direct(term.left)){
    const id=term.left.fieldId;
    if(!bindings.has(id))bindings.set(id,actorBinding(actions,query.source.id,id));
    const binding=bindings.get(id);if(!binding)return;
    if(binding.writers.some(a=>!a.allowedRoles.length||a.allowedRoles.includes(roleId)))rule[binding.key]=true;
    continue;
   }
   if(term.op==='all'&&term.args.length===2){
    const [who,when]=term.args;if(!options(who).every(r=>r.op==='hasRole'))return;
    const tests=options(when).map(test);if(tests.some(t=>!t))return;
    if(options(who).some(r=>r.roleId===roleId))rule.conditions.push(...tests);
   }else{
    const condition=test(term);if(!condition)return;rule.conditions.push(condition);
   }
  }
  result.push(rule);
 }
 return result;
}
