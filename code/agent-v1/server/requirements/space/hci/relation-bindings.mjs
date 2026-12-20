// Structural evidence for linked views. Never substitute row numbers, names or
// text from the original request for a projected key or a command input.
import {required} from './record-board.mjs';

const one=items=>items.length===1?items[0]:null;
const direct=(expr,name)=>expr?.op==='get' && expr.record.op==='variable' && expr.record.name===name;
const from=(expr,id)=>expr?.op==='field' && expr.id===id;
export const unpaged=q=>!q.window?.offsetInputId && !q.window?.limitInputId;
export const allRows=q=>!q.inputFields.length && (!q.predicate || q.predicate.op==='literal' && q.predicate.value===true);
const equalInput=(n,name,field)=>n.op==='compare' && n.operator==='eq' && direct(n.left,name) &&
  n.left.fieldId===field && n.right.op==='field';

export function appendedRecord(action,source){
  const expr=action.effects.find(e=>e.fieldId===source)?.value;
  if(expr?.op!=='concat' || !from(expr.left,source) || expr.right.op!=='list')return;
  const row=one(expr.right.items);
  if(row?.op==='record')return row.fields;
}
export function storedColumn(query,fieldId){
  return one(Object.entries(query.projection.fields).filter(([,e])=>direct(e,query.rowVariable) && e.fieldId===fieldId).map(([id])=>id));
}

// Bind only the parent input. Every modified branch must check the very same
// scope as the required existence test and carry it through unchanged. The
// remaining inputs and all transitions still belong to the original command.
function scopedUpdate(action,store,column){
  const effect=one(action.effects);
  if(effect?.fieldId!==store)return;
  const update=effect.value;
  if(update.op!=='map' || !from(update.collection,store) || update.value.op!=='if')return;
  const filter=one(required(action.guard).filter(n=>n.op==='compare' && n.operator==='gt' &&
    n.right.op==='literal' && n.right.value===0 && n.left.op==='count' &&
    n.left.collection.op==='filter' && from(n.left.collection.collection,store)).map(n=>n.left.collection));
  if(!filter)return;
  const inputId=one(required(filter.predicate).filter(n=>equalInput(n,filter.as,column)))?.right.id;
  if(!action.inputFields.some(f=>f.id===inputId))return;
  let branch=update.value;
  while(branch.op==='if'){
    const test=one(required(branch.condition).filter(n=>equalInput(n,update.as,column)));
    const keep=branch.then.op==='record' && branch.then.fields[column];
    if(test?.right.id!==inputId || !direct(keep,update.as) || keep.fieldId!==column)return;
    branch=branch.else;
  }
  if(branch.op==='variable' && branch.name===update.as)return {actionId:action.id,inputId};
}

// Some related lists have no row key or query parameter. They can be read
// under a verified parent, but cannot be used to select an individual row.
export function scopedRelations(candidate,plan){
  const related=[],links=[];
  const writes=plan.links.map(l=>l.related).filter(Boolean);
  for(const store of new Set(writes.map(w=>w.store))){
    const column=one([...new Set(writes.filter(w=>w.store===store).map(w=>w.column))]);
    if(!column)continue;
    const child=one(candidate.queryModule.queries.filter(q=>from(q.source,store) && !q.businessKey &&
      q.projection.op==='record' && unpaged(q) && !q.inputFields.length && storedColumn(q,column)));
    if(!child)continue;
    related.push({queryId:child.id,parent:storedColumn(child,column),scoped:true,create:[],links:[]});
    for(const action of candidate.model.actions){
      const link=scopedUpdate(action,store,column);
      if(link && !plan.links.some(l=>l.actionId===action.id))links.push(link);
    }
  }
  return {related,links};
}

// A generated sequence is suitable for a local tree only in an append-only
// collection. Require a declared child lookup and an example linking the
// first two inserts from an empty list. Never use it as a mutable business key.
export function hierarchyPlan(candidate,space,query){
  if(query.businessKey || query.source.op!=='field' || query.projection.op!=='record' || !unpaged(query) || !allRows(query))return;
  const source=query.source.id;
  const action=one(candidate.model.actions.filter(a=>a.effects.some(e=>e.fieldId===source)));
  const row=action && appendedRecord(action,source);
  if(!row)return;
  const sequence=one(Object.entries(row).filter(([,e])=>e.op==='arithmetic' && e.operator==='add' &&
    e.left.op==='count' && from(e.left.collection,source) && e.right.op==='literal' && e.right.value===1))?.[0];
  if(!sequence)return;
  const key=storedColumn(query,sequence);
  const child=one(candidate.queryModule.queries.filter(q=>from(q.source,source) && q.inputFields.length===1 &&
    unpaged(q) && q.projection.op==='record' && storedColumn(q,sequence)));
  if(!key || !child || child.visibility?.op!=='literal' || child.visibility.value!==true)return;
  const test=child.predicate;
  if(test?.op!=='compare' || test.operator!=='eq' || !direct(test.left,child.rowVariable) || !from(test.right,child.inputFields[0].id))return;
  const field=test.left.fieldId,parent=storedColumn(query,field),ref=row[field];
  if(!parent || !storedColumn(child,field) || ref?.op!=='field' || !action.inputFields.some(f=>f.id===ref.id && f.valueType.kind==='integer'))return;
  const inputId=ref.id;
  const roots=new Set();
  for(const t of space?.trajectories??[]){
    if(t.initial?.values?.[source]?.length!==0)continue;
    const [a,b]=t.steps.filter(s=>s.actionId===action.id && s.expect?.status==='allowed');
    if(b?.input?.[inputId]===1)roots.add(a.input?.[inputId]);
  }
  const root=one([...roots]);
  if(!Number.isSafeInteger(root) || root>0)return;
  return {queryId:query.id,source,key,parent,ordered:Boolean(query.orderBy?.length),hierarchy:{inputId,root},
    expansion:child,create:[{actionId:action.id}],links:[]};
}
