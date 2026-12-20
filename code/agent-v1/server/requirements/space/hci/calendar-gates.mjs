import {clockInput} from '../../calendar.mjs';
import {required,keyInputs,matchInputs} from './record-target.mjs';

// The rule compiler short-circuits “!exists(key) || dateTest”. The date
// test is mandatory only if a separate conjunct requires that exact lookup.
// Do not flatten general disjunctions or change execution of the guard.
function requiredDateTests(action){
  const terms=required(action.guard);
  const lookup=(node,source)=>node?.op==='some'&&keyInputs(node,source,['id'],action)?.[0];
  return terms.map(term=>{
    if(term.op!=='if'||term.then?.op!=='literal'||term.then.value!==true||term.condition?.op!=='not')return term;
    const missing=term.condition.arg,source=missing?.collection?.id;
    const key=source&&lookup(missing,source);
    return key&&terms.some(t=>lookup(t,source)===key)?term.else:term;
  });
}

// Read the compiled guard, not the model's prose. Only project an exact
// lower bound on a date from the same record as the mandatory update.
export function calendarBounds(model) {
  const gates=[];
  for (const action of model.actions??[]) {
    const clock=clockInput(action);
    if (!clock) continue;
    for (const test of requiredDateTests(action)) {
      if (test.op !== 'compare' || !['gte','gt','lte','lt'].includes(test.operator)) continue;
      const reverse=['lte','lt'].includes(test.operator);
      const limit=reverse ? test.left : test.right;
      let age=reverse ? test.right : test.left;
      if (limit.op !== 'literal' || !Number.isSafeInteger(limit.value)) continue;
      let offset=limit.value + (['gt','lt'].includes(test.operator) ? 1 : 0);
      // A minimum date alone doesn't tell us which day the author called day one.
      const includeStart=age.op==='arithmetic' && age.operator==='add' && age.right.op==='literal' && age.right.value===1;
      if (includeStart) {
        offset--; age=age.left;
      }
      if (offset<0 || offset>365000 || age.op!=='arithmetic' || age.operator!=='subtract' ||
          age.left.op!=='calendarDay' || age.left.arg.op!=='field' || age.left.arg.id!==clock || age.right.op!=='calendarDay') continue;
      const cell=age.right.arg;
      if (cell.op!=='get' || cell.record.op!=='only') continue;
      const filter=cell.record.collection;
      const source=filter.collection?.id;
      const target=keyInputs(filter,source,['id'],action)?.[0];
      const write=action.effects.find(e=>e.fieldId===source)?.value;
      if (!target || write?.op!=='map' || write.collection?.id!==source || write.value?.op!=='if' ||
          matchInputs(write.value.condition,write.as,['id'],action)?.[0]!==target) continue;
      gates.push({source,fieldId:cell.fieldId,actionId:action.id,label:action.name,target,offset,includeStart});
    }
  }
  return gates;
}

export function calendarGates(candidate,queries){
  const gates=[];
  for(const {source,fieldId,actionId,label,target,offset,includeStart} of calendarBounds(candidate.model)){
    for(const q of candidate.queryModule?.queries??[]){
      if(q.source?.id!==source || q.projection?.op!=='record')continue;
      const column=Object.entries(q.projection.fields).find(([,expr])=>expr.op==='get' && expr.fieldId===fieldId &&
        expr.record?.op==='variable' && expr.record.name===q.rowVariable)?.[0];
      const field=queries.find(v=>v.id===q.id)?.columns.find(f=>f.id===column);
      if (!field) continue;
      gates.push({kind:'calendarGate',id:`${actionId}.${fieldId}.day.${offset}`,actionId,label,
        queryId:q.id,column,field:field.name,target,offset,includeStart});
    }
  }
  return gates;
}

export function dateControl(action,field){
  for (const expr of required(action.guard)) {
    const optional=expr.op==='any' && expr.args.length===2 && expr.args[0].op==='compare' && expr.args[0].operator==='eq' &&
      expr.args[0].left?.id===field.id && expr.args[0].right?.value==='';
    const check=optional ? expr.args[1] : expr;
    if (check.op==='isDate' && check.arg.op==='field' && check.arg.id===field.id) return {display:'date',optionalDate:!!optional};
  }
  return {};
}
