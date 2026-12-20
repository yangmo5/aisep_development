import {appendedRecord,storedColumn} from './relation-bindings.mjs';

// An initial literal 0 is not enough to decide that a displayed result is
// missing: midnight, a free bill and a measured zero are all valid values.
// Prove a single, acyclic chain of writes before deferring any fields in a
// compact list. Skip ambiguous paths. Never alter stored or query values.
export function pendingValues(candidate,plan,table){
  if(!table.rows.length||plan.create.length!==1||!plan.links.length)return [];
  const query=candidate.queryModule.queries.find(q=>q.id===plan.queryId);
  const source=query.source.id;
  const writers=candidate.model.actions.filter(a=>a.effects.some(e=>e.fieldId===source));
  const create=writers.find(a=>a.id===plan.create[0].actionId);
  const initial=create&&appendedRecord(create,source);if(!initial)return [];
  const mapping=new Map(Object.keys(initial).map(k=>[k,storedColumn(query,k)]).filter(([,v])=>v&&table.columns.includes(v)));
  const zeros=[...mapping.keys()].filter(k=>initial[k].op==='literal'&&initial[k].value===0);
  if(!zeros.length)return [];
  const updates=[];
  for(const action of writers){
    const effects=action.effects.filter(e=>e.fieldId===source);if(effects.length!==1)return [];
    if(action===create)continue;
    const link=plan.links.find(l=>l.actionId===action.id&&!l.child&&!l.related);
    const map=effects[0].value;
    if(!link||map.op!=='map'||map.value?.then?.op!=='record')return [];
    const values=map.value.then.fields;
    const written=zeros.filter(k=>{
      const e=values[k];return e&&!(e.op==='get'&&e.record.op==='variable'&&e.record.name===map.as&&e.fieldId===k);
    });
    updates.push({checks:link.conditions??[],values,written});
  }
  // The stage must start as a literal and every writer must have a mandatory
  // equality on it and set a distinct next literal for the selected key.
  for(const [key,column] of mapping){
    const first=initial[key];if(first.op!=='literal'||typeof first.value!=='string')continue;
    const edges=new Map();
    for(const op of updates){
      const prior=op.checks.find(x=>x.column===column&&x.operator==='eq');
      const after=op.values[key];
      if(!prior||typeof prior.value!=='string'||after?.op!=='literal'||typeof after.value!=='string')break;
      edges.set(prior.value,{...op,next:after.value});
    }
    if(!edges.size||edges.size!==updates.length)continue;
    const future=new Set(updates.flatMap(u=>u.written)),stages=new Map();
    for(let step=first.value;edges.has(step)&&!stages.has(step);){
      stages.set(step,zeros.filter(k=>future.has(k)).map(k=>mapping.get(k)));
      const edge=edges.get(step);for(const k of edge.written)future.delete(k);
      step=edge.next;
    }
    if(stages.size!==edges.size||[...edges.values()].every(e=>stages.has(e.next)))continue;
    return table.rows.flatMap(row=>{
      const columns=stages.get(row[column])?.filter(id=>row[id]===0);
      return columns?.length?[{key:row[table.key],columns}]:[];
    });
  }
  return [];
}

