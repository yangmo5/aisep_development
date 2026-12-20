const fromField=(node,id)=>node?.op==='field' && node.id===id;
const equality=node=>node?.op==='compare' && node.operator==='eq';
const direct=(node,name)=>node?.op==='get' && node.record?.op==='variable' && node.record.name===name;
const single=items=>items.length===1 ? items[0] : null;
// Only mandatory conjuncts qualify. Conditions inside an OR, a negative branch
// or an alternative path must not turn into a shortcut for the entire action.
export function required(node) {
  if(node?.op==='all')return node.args.flatMap(required);
  if(node?.op==='if' && node.else?.op==='literal' && node.else.value===false)
    return [...required(node.condition),...required(node.then)];
  return node?[node]:[];
}
// Provide a picker only when every visible business key is tested directly
// against a submitted input in a mandatory existence check.
export function lookupFor(query,create){
  const keys=query.businessKey.columns;
  const matches=required(create.guard).filter(node=>node.op==='some'&&fromField(node.collection,query.source.id));
  if(!matches.length)return null;
  const bindMatch=condition=>{
    const tests=required(condition.predicate);
    const bindings=keys.map(column=>{
      const expr=query.projection.fields[column];
      if(!direct(expr,query.rowVariable))return null;
      const test=single(tests.filter(n=>equality(n)&&direct(n.left,condition.as)&&n.left.fieldId===expr.fieldId&&n.right.op==='field'));
      const input=create.inputFields.find(f=>f.id===test?.right?.id);
      return input?{inputId:input.id,column}:null;
    });
    return bindings.length && bindings.every(Boolean) && new Set(bindings.map(b=>b.inputId)).size===bindings.length?bindings:null;
  };
  const bound=matches.map(bindMatch);
  if(bound.some(b=>!b))return null;
  const first=bound[0];
  return bound.every(b=>b.length===first.length&&b.every((entry,i)=>entry.column===first[i].column&&entry.inputId===first[i].inputId))?first:null;
}
export function matchInputs(test,variable,keys,action){
  const terms=test?.op==='all'?test.args:[test];
  if(terms.length!==keys.length)return null;
  const ids=keys.map(key=>{
    const term=single(terms.filter(n=>equality(n)&&direct(n.left,variable)&&n.left.fieldId===key&&n.right?.op==='field'));
    return action.inputFields.find(f=>f.id===term?.right.id)?.id;
  });
  return ids.every(Boolean) && new Set(ids).size===keys.length?ids:null;
}
export function keyInputs(filter,source,keys,action) {
  if(!['filter','some'].includes(filter?.op) || !fromField(filter.collection,source))return null;
  return matchInputs(filter.predicate,filter.as,keys,action);
}
export const sameKeys=(ids,other)=>other?.length===ids.length && ids.every((id,i)=>id===other[i]);

// Only an explicit row identity, mandatory lookup and exact same-key write
// qualify. A bulk predicate, extra condition, or ordinary map is not a row command.
export function ambiguousRecordTarget(candidate,action,input,state){
  for(const query of candidate.queryModule?.queries??[]){
    if(!query.businessKey || query.source.op!=='field'||query.projection.op!=='record')continue;
    const targets=lookupFor(query,action);
    if(!targets)continue;
    const source=query.source.id,keys=targets.map(t=>query.projection.fields[t.column].fieldId);
    const write=action.effects.find(e=>e.fieldId===source)?.value;
    if(write?.op!=='map'||!fromField(write.collection,source)||write.value.op!=='if'||write.value.then.op!=='record'||
       write.value.else.op!=='variable'||write.value.else.name!==write.as||
       !sameKeys(targets.map(t=>t.inputId),matchInputs(write.value.condition,write.as,keys,action)))continue;
    let found=0;
    for(const row of state[source]??[]){
      if(targets.every((t,i)=>row[keys[i]]===input[t.inputId])&&++found>1)return true;
    }
  }
  return false;
}

// Match the authenticated writer against the very same record that a
// single-key command updates. Names and optional branches are not evidence.
export function authorUpdate(action,source){
  const write=single(action?.effects??[]);
  if(write?.fieldId!==source||write.value?.op!=='map'||!fromField(write.value.collection,source))return null;
  const {as,value:branch}=write.value;
  if(branch?.op!=='if'||branch.then?.op!=='record'||branch.else?.op!=='variable'||branch.else.name!==as)return null;
  const id=matchInputs(branch.condition,as,['id'],action)?.[0];
  const fields=branch.then.fields;
  if(!id||!['id','author'].every(key=>direct(fields[key],as)&&fields[key].fieldId===key))return null;
  const owns=required(action.guard).some(t=>equality(t)&&t.right?.op==='actorId'&&t.left?.op==='get'&&
    t.left.fieldId==='author'&&t.left.record?.op==='only'&&keyInputs(t.left.record.collection,source,['id'],action)?.[0]===id);
  return owns?{id,fields}:null;
}

// The deletion flag is an ordinary, checked write. Its effects on reads
// and further commands are part of the same executable model.
export function removedColumn(model,queries=model.queries){
  const source='field.work.rows0',root=queries?.find(q=>q.source.id===source);
  const candidates=required(root?.visibility).filter(t=>t.op==='not'&&t.arg?.op==='get'&&t.arg.record?.op==='variable'&&
    t.arg.record.name===root.rowVariable&&/^flag\d+$/u.test(t.arg.fieldId)).map(t=>t.arg.fieldId);
  if(candidates.length!==1)return null;
  const [column]=candidates,action=model.actions.find(a=>a.id==='action.work.set0'+column);
  const value=authorUpdate(action,source)?.fields[column];
  if(value?.op!=='literal'||value.value!==true||model.actions.some(a=>a.id==='action.work.reset0'+column))return null;
  return column;
}
export function removalAction(model){
  const column=removedColumn(model);return column?'action.work.set0'+column:null;
}

// Both hosts present the exact same single-record deletion. A matching
// action name alone cannot prove either its target or its empty check.
export function emptyParentRemoval(action,query,queries){
  const source=query?.source?.id;
  if(action?.id!=='action.work.remove0'||source!=='field.work.rows0'||query.businessKey?.columns?.length!==1||query.businessKey.columns[0]!=='id')return false;
  const input=single(action.inputFields)?.id,write=single(action.effects),filter=write?.value;
  if(!input||write?.fieldId!==source||filter?.op!=='filter'||!fromField(filter.collection,source)||filter.predicate?.op!=='not'||
    matchInputs(filter.predicate.arg,filter.as,['id'],action)?.[0]!==input||lookupFor(query,action)?.[0]?.inputId!==input)return false;
  const children=queries.filter(q=>/^field\.work\.rows[1-9]\d*$/u.test(q.source?.id));
  return children.length>0&&children.every(q=>required(action.guard).some(t=>equality(t)&&t.right?.op==='literal'&&t.right.value===0&&
    t.left?.op==='count'&&keyInputs(t.left.collection,q.source.id,['parentId'],action)?.[0]===input));
}
