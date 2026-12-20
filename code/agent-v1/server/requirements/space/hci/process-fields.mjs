// Process input identifiers are emitted as <operation>.<column>. Interpret a
// column only in the generated process language, never by a translated label.
export function processDisplay(form,id){
  const column=id.slice(id.indexOf('.')+1);
  if(form?.money.includes(column))return 'money';
  if(form?.dates.includes(column))return 'date';
  return null;
}
export function calendarDate(value){
  return typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}
export function selectedKey(plan,actionId,input){
  if(!plan)return null;
  const target=plan.create.actionId===actionId?plan.create:plan.links.find(link=>link.actionId===actionId);
  if(!target)return null;
  const parts=(target.keyInputs??[target.inputId]).map(id=>input[id]);
  if(parts.some(v=>!(Number.isSafeInteger(v)||typeof v==='string'&&v.trim())))return null;
  return {queryId:plan.query.id,key:parts.length===1?parts[0]:JSON.stringify(parts)};
}
export function activityFor(board,history){
  const visible=new Set(board.rows.map(row=>board.keys?.length>1?JSON.stringify(board.keys.map(k=>row[k])):row[board.idColumn]));
  return history.flatMap(({recordRef,at,workingRevision,label,status,before,after})=>{
    if(recordRef?.queryId!==board.queryId || !visible.has(recordRef.key))return [];
    return [{key:recordRef.key,at,workingRevision,label,status,changed:before!==after}];
  });
}
