// Presentation provenance for composable rows. Only a stored copy of an
// explicitly looked-up key (or an actorId) can acquire a different label.
// Never join on the spelling of a column or on the contents of a user cell.
import {appendedRecord,storedColumn} from './relation-bindings.mjs';
import {lookupFor} from './record-target.mjs';

function assignments(action,source){
  const value=action.effects.find(e=>e.fieldId===source)?.value;
  if(!value)return [];
  const made=appendedRecord(action,source);
  if(made)return [made];
  if(value.op==='filter')return [];
  if(value.op!=='map'||value.collection.op!=='field'||value.collection.id!==source)return null;
  const sets=[];
  let branch=value.value;
  while(branch.op==='if'&&branch.then.op==='record'){
    const changes=Object.entries(branch.then.fields).filter(([key,v])=>
      !(v.op==='get'&&v.fieldId===key&&v.record.op==='variable'&&v.record.name===value.as));
    sets.push(Object.fromEntries(changes));branch=branch.else;
  }
  return branch.op==='variable'&&branch.name===value.as?sets:null;
}

export function recordColumns({model,queryModule},tables,people){
  const visible=new Map(tables.map(t=>[t.queryId,t]));
  // Discover provenance from declarations, not only from the tables that
  // happened to be returned. Never read an additional row to make a label.
  const queries=queryModule.queries.filter(q=>q.businessKey?.columns?.length===1&&
    q.source?.op==='field'&&q.projection?.op==='record');
  for(const q of queries){
    if(!visible.has(q.id))continue;
    const table=visible.get(q.id),source=q.source.id,writers=new Map();
    let known=true;
    for(const action of model.actions){
      const sets=assignments(action,source);
      if(!sets){known=false;break;}
      for(const item of sets)for(const [field,v] of Object.entries(item)){
        const column=storedColumn(q,field);
        if(!column||column===table.key||column===table.parent||!table.columns.includes(column))continue;
        if(v.op==='literal'&&v.value==='')continue;
        let target=null;
        if(v.op==='actorId')target='actor';
        if(v.op==='field'){
          const sources=queries.filter(other=>other!==q&&lookupFor(other,action)?.[0]?.inputId===v.id);
          if(sources.length===1)target=sources[0].id;
        }
        if(!writers.has(column))writers.set(column,new Set());
        writers.get(column).add(target);
      }
    }
    if(!known)continue;
    const actor=[],references=[];
    for(const [column,origins]of writers){
      if(origins.size!==1)continue;
      const [target]=origins;
      if(target==='actor')actor.push(column);
      else if(target)references.push(visible.has(target)?{column,queryId:target}:{column});
    }
    if(references.length)table.references=references;
    // The insertion heuristic alone cannot classify a later free-text edit.
    if(table.actorColumn&&!actor.includes(table.actorColumn)){delete table.actorColumn;table.owners={};}
    if(actor.length){
      table.peopleColumns=actor;
      for(const row of table.rows)for(const column of actor){
        const key=row[column];if(people.has(key))table.owners[key]=people.get(key);
      }
    }
  }
}
