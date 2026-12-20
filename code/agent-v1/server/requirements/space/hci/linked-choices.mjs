// Derive hints from the compiled RDL and the same authorized rows the picker
// already shows. Never run an action or read underlying (possibly hidden) state.
import {required,keyInputs} from './record-target.mjs';
import {appendedRecord,storedColumn,allRows,unpaged} from './relation-bindings.mjs';
import {permitsTrialRole} from './trial-flow.mjs';

const field=(node,id)=>node?.op==='field'&&node.id===id;
const get=(node,alias)=>node?.op==='get'&&node.record?.op==='variable'&&node.record.name===alias;
const yes=node=>node?.op==='literal'&&node.value===true;
// The rules compiler encodes lazy OR as `if(a,true,b)`.
function alternatives(node){
  if(node.op==='any')return node.args.flatMap(alternatives);
  if(node.op==='if'&&yes(node.then))return [...alternatives(node.condition),...alternatives(node.else)];
  return [node];
}
// One authorized view per backing table, shared by both picker and hints.
// A filtered view may be all a role can see. Never fill it from another role.
export function pickerViews(candidate,tables){
  const result=new Map(),ambiguous=new Set();
  for(const table of tables){
    const query=candidate.queryModule?.queries.find(q=>q.id===table.queryId);
    if(table.scoped||table.hierarchy||query?.source?.op!=='field'||!unpaged(query)||query.inputFields.length)continue;
    const key=query.projection?.fields?.[table.key];
    if(!get(key,query.rowVariable)||table.columns&&!table.columns.includes(table.key))continue;
    const id=query.source.id,old=result.get(id);
    if(old&&!allRows(old.query)&&!allRows(query))ambiguous.add(id);
    if(!old||!allRows(old.query)&&allRows(query))result.set(id,{table,query});
  }
  // Multiple partial views are not interchangeable. Do not apply a limit
  // from one as if it described the others, or merge their visibility.
  for(const id of ambiguous)if(!allRows(result.get(id).query))result.delete(id);
  return result;
}
function textDomain(test,action,resolve=node=>node){
  const terms=alternatives(test);
  if(terms.length<2||terms.length>8)return;
  let id;const values=new Set();
  for(const {op,operator,left,right} of terms){
    if(op!=='compare'||operator!=='eq')return;
    const [input,value]=left.op==='literal'?[resolve(right),left]:[resolve(left),right];
    if(input?.op!=='field'||(id&&id!==input.id)||value.op!=='literal'||typeof value.value!=='string'||!value.value.trim()||value.value.length>80)return;
    id=input.id;values.add(value.value);
  }
  const input=action.inputFields.find(x=>x.id===id);
  if(values.size>1&&input?.valueType.kind==='text'&&!input.nullable&&!/password|passcode|secret|credential|口令|密码/iu.test(id+' '+input.name))return {id,values:[...values]};
}
function visibleColumn(view,fieldId){
  const column=storedColumn(view.query,fieldId);
  return view.table.columns.includes(column)?column:null;
}
// Only compare two integer columns of the very same selected row. A second
// input, another lookup, or an optional branch must leave the option usable.
function selectedColumn(node,action,view){
  const {query,table}=view;
  if(node?.op!=='get'||node.record?.op!=='only')return;
  const key=query.projection.fields[table.key].fieldId;
  const id=keyInputs(node.record.collection,query.source.id,[key],action)?.[0];
  const column=visibleColumn(view,node.fieldId);
  if(id&&column)return {id,column};
}

// Normalize count(A or B) versus count(A)+count(B). The former counts a row
// at most once per key, the latter counts deliberate duplicate contributions.
function countByKey(expr,child,isTarget){
  const terms=node=>node.op==='arithmetic'&&node.operator==='add'?[...terms(node.left),...terms(node.right)]:[node];
  const groups=[],fields=new Set();
  for(const term of terms(expr)){
    const filter=term.collection;
    if(term.op!=='count'||filter?.op!=='filter'||!field(filter.collection,child.query.source.id))return;
    const columns=[];
    for(const term of alternatives(filter.predicate)){
      if(term.op!=='compare'||term.operator!=='eq')return;
      const [from,to]=get(term.left,filter.as)?[term.left,term.right]:[term.right,term.left];
      if(!get(from,filter.as)||!isTarget(to,filter.as))return;
      const column=visibleColumn(child,from.fieldId);if(!column)return;
      columns.push(column);fields.add(from.fieldId);
    }
    groups.push(columns);
  }
  const counts=new Map();
  for(const row of child.table.rows)for(const columns of groups){
    for(const id of new Set(columns.map(column=>row[column])))counts.set(id,(counts.get(id)??0)+1);
  }
  return {fields,counts};
}
function sharedLimit(test,outer,parent,child,added){
  if(test.op!=='compare'||test.operator!=='lte'||!get(test.right,outer.as))return;
  const limit=visibleColumn(parent,test.right.fieldId),key=parent.query.projection.fields[parent.table.key]?.fieldId;
  if(!key||!limit)return;
  const usage=countByKey(test.left,child,(to,alias)=>alias!==outer.as&&get(to,outer.as)&&to.fieldId===key);
  if(!usage)return;
  const inputs=new Set();
  for(const fieldId of usage.fields){
    const value=added[fieldId];if(value?.op==='field')inputs.add(value.id);
  }
  if(inputs.size)return {limit,counts:usage.counts,inputs};
}

export function linkedChoices(candidate,tables,pickers,roleId){
  const options={},distinct=[],blocked=new Map();
  const bySource=pickerViews(candidate,tables),views=[...bySource.values()];
  function addDomain(domain){
    if(!domain||pickers[domain.id])return;
    const before=options[domain.id];
    options[domain.id]=before?before.filter(value=>domain.values.includes(value)):domain.values;
  }
  const addPair=(a,b)=>{
    if(a?.op!=='field'||b?.op!=='field'||a.id===b.id||!pickers[a.id]||pickers[a.id]!==pickers[b.id])return;
    if(!distinct.some(ids=>ids.includes(a.id)&&ids.includes(b.id)))distinct.push([a.id,b.id]);
  };
  function block(id,view,row,used,limit,comparison){
    if(pickers[id]!==view.table.queryId||!Number.isSafeInteger(used)||!Number.isSafeInteger(limit))return;
    if(!blocked.has(id))blocked.set(id,new Map());
    const key=row[view.table.key];blocked.get(id).set(key,{key,used,limit,...(comparison?{comparison}:{})});
  }
  for(const action of candidate.model.actions){
    if(!permitsTrialRole(action,roleId?[roleId]:[]))continue;
    for(const test of required(action.guard)){
      addDomain(textDomain(test,action));
      if(test.op!=='compare')continue;
      if(test.operator==='ne')addPair(test.left,test.right);
      if(!['lt','lte'].includes(test.operator))continue;
      for(const view of views){
        const limit=selectedColumn(test.right,action,view);
        if(!limit||pickers[limit.id]!==view.table.queryId)continue;
        const local=selectedColumn(test.left,action,view);
        const usage=local?null:views.map(t=>countByKey(test.left,t,n=>field(n,limit.id))).find(Boolean);
        if(local?.id!==limit.id&&!usage)continue;
        for(const row of view.table.rows){
          const used=local?row[local.column]:usage.counts.get(row[view.table.key])??0;
          const max=row[limit.column];
          if(!Number.isSafeInteger(used)||!Number.isSafeInteger(max))continue;
          if(test.operator==='lt'?used>=max:used>max){
            block(limit.id,view,row,used,max,local?{left:local.column,right:limit.column,operator:test.operator}:null);
          }
        }
      }
    }
    for(const child of views){
      const added=appendedRecord(action,child.query.source.id);if(!added)continue;
      for(const {condition} of candidate.model.constraints){
        if(condition?.op!=='every'||condition.collection.op!=='field')continue;
        const parent=bySource.get(condition.collection.id);
        if(!parent)continue;
        for(const test of required(condition.predicate)){
          // Only direct copies into an appended row can constrain a form.
          if(parent===child)addDomain(textDomain(test,action,node=>get(node,condition.as)&&visibleColumn(child,node.fieldId)?added[node.fieldId]:null));
          if(parent===child&&test.op==='compare'&&test.operator==='ne'&&get(test.left,condition.as)&&get(test.right,condition.as)){
            addPair(added[test.left.fieldId],added[test.right.fieldId]);
          }
          // A simultaneous change of the budget could make a full option valid.
          if(action.effects.some(e=>e.fieldId===parent.query.source.id))continue;
          const rule=sharedLimit(test,condition,parent,child,added);if(!rule)continue;
          for(const row of parent.table.rows){
            const used=rule.counts.get(row[parent.table.key])??0,limit=row[rule.limit];
            if(Number.isSafeInteger(limit)&&used>=limit)for(const id of rule.inputs)block(id,parent,row,used,limit);
          }
        }
      }
    }
  }
  const out={};
  if(Object.keys(options).length)out.options=options;
  if(distinct.length)out.distinct=distinct;
  if(blocked.size)out.blocked=Object.fromEntries([...blocked].map(([id,rows])=>[id,[...rows.values()]]));
  return Object.keys(out).length?out:null;
}
