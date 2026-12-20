import {previewIdentity} from './trial-flow.mjs';
import {sourceUnit} from '../../../../ui/shared/approval-request.js';
// Read-only projection for the current trial. Derive links from declared business
// keys and exact RDL expressions, never from captions, column order or row index.
import {directTextLimits} from '../../text-limits.mjs';
import {executeQueryWithRecordRules} from './record-rules.mjs';

const fromField=(node,id)=>node?.op==='field' && node.id===id;
const equality=node=>node?.op==='compare' && node.operator==='eq';
const direct=(node,name)=>node?.op==='get' && node.record?.op==='variable' && node.record.name===name;
const permits=(operation,role)=>!operation.allowedRoles.length || operation.allowedRoles.includes(role);
const single=items=>items.length===1 ? items[0] : null;

import {required,lookupFor,matchInputs,keyInputs,sameKeys} from './record-target.mjs';
export {required,lookupFor,matchInputs,keyInputs};
const inputBinding=ids=>({inputId:ids.at(-1),...(ids.length>1?{keyInputs:ids}:{})});
function transition(query,keys,action) {
  const source=query.source.id;
  const update=action.effects.find(e=>e.fieldId===source)?.value;
  if(update?.op!=='map' || !fromField(update.collection,source))return null;
  const checks=required(action.guard).filter(equality);
  const ids=single(checks.filter(n=>n.left.op==='count' && n.left.collection?.op==='filter' && n.right.op==='literal' && n.right.value===1)
    .map(n=>keyInputs(n.left.collection,source,keys,action)).filter(Boolean));
  if(!ids)return null;
  // Require exactly the same key in the guard, read and write. An extra
  // predicate, a reordered input or a changed key cannot bind a different row.
  const branch=update.value;
  if(branch?.op!=='if' || !sameKeys(ids,matchInputs(branch.condition,update.as,keys,action)) || branch.then.op!=='record' ||
    branch.else.op!=='variable' || branch.else.name!==update.as)return null;
  for(const key of keys){
    const keep=branch.then.fields[key];
    if(!direct(keep,update.as) || keep.fieldId!==key)return null;
  }
  const test=single(checks.filter(n=>n.left.op==='get' && n.left.record.op==='only' && n.right.op==='literal' &&
    typeof n.right.value==='string' && sameKeys(ids,keyInputs(n.left.record.collection,source,keys,action))));
  if(!test)return null;
  const status=single(Object.entries(query.projection.fields).filter(([,expr])=>direct(expr,query.rowVariable) && expr.fieldId===test.left.fieldId));
  if(!status)return null;
  return {actionId:action.id,...inputBinding(ids),statusColumn:status[0],when:test.right.value};
}
export function insertion(source,keys,action) {
  const effect=action.effects.find(e=>e.fieldId===source)?.value;
  const retry=effect?.op==='if' && fromField(effect.then,source) && effect.condition?.op==='some';
  const value=retry?effect.else:effect;
  if(value?.op!=='concat' || !fromField(value.left,source) || value.right.op!=='list')return null;
  const item=single(value.right.items);
  if(item?.op!=='record')return null;
  const ids=keys.map(key=>{
    const node=item.fields[key];
    return node?.op==='field' && action.inputFields.find(f=>f.id===node.id)?.id;
  });
  if(!ids.every(Boolean) || new Set(ids).size!==ids.length)return null;
  if(retry&&!sameKeys(ids,keyInputs(effect.condition,source,keys,action)))return null;
  return {actionId:action.id,...inputBinding(ids),...(retry?{repeatable:true}:{})};
}
// The original acceptance result consists only of confirmed submitted values
// and the constant initial state. Never return the later mutable inspection data.
export function originalReceipt(plan,action,input,result,role){
  if(!plan?.create.repeatable || result.status!=='allowed' || plan.create.actionId!==action.id || !permits(plan.query,role))return null;
  const {query,statusColumn}=plan,source=query.source.id;
  const fields=action.effects.find(e=>e.fieldId===source).value.else.right.items[0].fields;
  const rows=result.state[source],keys=query.businessKey.columns;
  const stored=single(rows.filter(row=>keys.every(col=>{
    const key=query.projection.fields[col].fieldId;
    return row[key]===input[fields[key].id];
  })));
  if(!stored)return null;
  const receipt={};
  for(const [col,expr] of Object.entries(query.projection.fields)){
    if(!direct(expr,query.rowVariable))continue;
    const value=fields[expr.fieldId];
    if(value?.op==='field' && Object.hasOwn(input,value.id)){
      if(stored[expr.fieldId]!==input[value.id])return null;
      receipt[col]=input[value.id];
    }else if(col===statusColumn && value?.op==='literal')receipt[col]=value.value;
  }
  return Object.hasOwn(receipt,statusColumn)?receipt:null;
}
function tableQuery(query) {
  return query.businessKey && !query.inputFields.length && query.source.op==='field' && query.projection.op==='record' &&
    (!query.predicate || query.predicate.op==='literal' && query.predicate.value===true) &&
    !query.window?.offsetInputId && !query.window?.limitInputId;
}
export function planRecordBoard(candidate) {
  const tables=(candidate.queryModule?.queries??[]).filter(tableQuery);
  const {actions}=candidate.model;
  const plans=[];
  for(const query of tables) {
    const columns=query.businessKey.columns,idColumn=columns.at(-1);
    const keys=columns.map(id=>query.projection.fields[id]);
    if(!keys.length || !keys.every(k=>direct(k,query.rowVariable)))continue;
    const ids=keys.map(k=>k.fieldId);
    const create=single(actions.map(a=>insertion(query.source.id,ids,a)).filter(Boolean));
    if(!create)continue;
    const links=actions.map(a=>transition(query,ids,a)).filter(Boolean);
    const writers=actions.filter(a=>a.effects.some(e=>e.fieldId===query.source.id));
    if(!links.length || links.length+1!==writers.length || new Set(links.map(l=>l.statusColumn)).size!==1)continue;
    const written=new Set(actions.filter(a=>links.some(l=>l.actionId===a.id)).flatMap(a=>a.effects.map(e=>e.fieldId)));
    const related=tables.filter(q=>q.source.id!==query.source.id && written.has(q.source.id));
    const other=actions.filter(a=>a.effects.some(e=>related.some(q=>q.source.id===e.fieldId)) &&
      !a.effects.some(e=>e.fieldId===query.source.id)).map(a=>a.id);
    plans.push({query,idColumn,create,links,statusColumn:links[0].statusColumn,related,other});
  }
  // Multiple plausible primary lists are left in the existing detailed trial.
  return single(plans);
}

// The annotation supplies the business meaning. It cannot override the guard,
// invent an approval transition or turn a different numeric field into a limit.
export function approvalBinding(space,candidate,plan=planRecordBoard(candidate)) {
  const binding=space.presentation?.approvalThreshold;
  if(!binding || !plan || plan.create.keyInputs || plan.create.repeatable || binding.submitId!==plan.create.actionId || !['cent','piece'].includes(binding.unit))return null;
  const {query,statusColumn,links}=plan;
  const submit=candidate.model.actions.find(a=>a.id===binding.submitId);
  const approve=candidate.model.actions.find(a=>a.id===binding.approveId);
  const input=submit?.inputFields.find(f=>f.id===binding.quantityId);
  const link=links.find(l=>l.actionId===approve?.id);
  if(!link || input?.valueType.kind!=='integer' || input.valueType.unit!=='1' || !approve.allowedRoles.length || submit.effects.length!==1)return null;
  const statusId=query.projection.fields[statusColumn].fieldId;
  const fields=submit.effects[0].value.right.items[0].fields;
  const rule=fields[statusId], condition=rule?.condition;
  const approved=approve.effects.find(e=>e.fieldId===query.source.id)?.value.value.then.fields[statusId];
  if(rule?.op!=='if' || condition?.op!=='compare' || condition.operator!=='gte' || !fromField(condition.left,input.id) ||
    condition.right?.op!=='literal' || condition.right.valueType?.kind!=='integer' || condition.right.valueType.unit!=='1' || !Number.isSafeInteger(condition.right.value) || condition.right.value<1 ||
    rule.then?.op!=='literal' || rule.then.value!==link.when || rule.else?.op!=='literal' || typeof rule.else.value!=='string' ||
    rule.else.value===link.when || approved?.op!=='literal' || approved.value!==rule.else.value)return null;
  const amount=single(Object.entries(query.projection.fields).filter(([,node])=>direct(node,query.rowVariable) && fromField(fields[node.fieldId],input.id)));
  if(!amount)return null;
  const unitLabel=binding.unit==='piece' && space.id==='space.llm.process'?sourceUnit(space.sources.find(s=>s.kind==='user_stated')?.text??''):null;
  return {submit, statusId, rowsId:query.source.id, keyId:query.projection.fields[plan.idColumn].fieldId,
    rule:{amountColumn:amount[0],quantityId:input.id,threshold:condition.right.value,unit:binding.unit,...(unitLabel&&unitLabel!=='件'?{unitLabel}:{}),
      pending:rule.then.value,approved:rule.else.value,roles:approve.allowedRoles}};
}

// Direct free-text fields only. Business keys, foreign keys, numbers and dates
// are not eligible for a local character-limit change.
export function processTextFields(space,candidate,plan=planRecordBoard(candidate)){
  const form=space.presentation?.recordForm;
  if(!form || space.id!=='space.llm.process' || form.queryId!==plan?.query.id || plan.create.repeatable)return [];
  const {query,create}=plan;
  const action=candidate.model.actions.find(a=>a.id===create.actionId);
  const inserted=action.effects.find(e=>e.fieldId===query.source.id)?.value.right?.items?.[0]?.fields;
  if(!inserted)return [];
  const bound=new Set(plan.related.flatMap(q=>lookupFor(q,action)??[]).map(b=>b.inputId));
  const limits=directTextLimits(action);
  return Object.entries(query.projection.fields).flatMap(([id,expr])=>{
    if(form.dates.includes(id) || query.businessKey.columns.includes(id) || !direct(expr,query.rowVariable))return [];
    const value=inserted[expr.fieldId];
    if(value?.op!=='field' || bound.has(value.id))return [];
    const field=action.inputFields.find(f=>f.id===value.id && f.valueType.kind==='text' && !f.nullable);
    if(!field)return [];
    return [{kind:'text',id,label:field.name,actionId:action.id,inputId:field.id,...limits[field.id]}];
  });
}

// Only the initial request and adopted feedback belong next to the business
// rules. Transcripts, draft suggestions and trial history have other owners.
function processBasis(space){
  if(space.id!=='space.llm.process')return null;
  const original=space.sources.find(s=>s.kind==='user_stated'&&s.id==='source.user.1')?.text;
  if(!original)return null;
  const feedback=new Map(space.sources.filter(s=>s.kind==='feedback').map(s=>[s.id,s.text]));
  const changes=space.events.flatMap(event=>{
    if(event.kind!=='space-evolution-adopted')return [];
    const text=feedback.get('source.evolution.'+event.candidateId);
    return text?[{revision:event.atRevision+1,text}]:[];
  });
  const answer=space.sources.find(s=>s.id==='source.user.intakeAnswers' && s.kind==='user_stated')?.text;
  return {original,changes,...(answer?{answer}:{})};
}

export function projectRecordBoard({candidate,space,record,specification,specIdentity,context}) {
  if(context)return null; // Persona trials have their own identity-bound controls.
  const plan=planRecordBoard(candidate);
  if(!plan)return null;
  const {query,create,idColumn,links,statusColumn,related,other}=plan;
  const role=record.roleId;
  function read(declaration) {
    if(!permits(declaration,role))return null;
    const {result}=executeQueryWithRecordRules({candidate,queryId:declaration.id,specification,specIdentity,
      world:record.world,input:{},actorRoles:role?[role]:[]},{previewActorId:previewIdentity(role,record.participant)});
    if(result.status!=='allowed')return {queryId:declaration.id,blocked:true};
    return {queryId:declaration.id,keys:declaration.businessKey.columns,rows:result.rows};
  }
  const main=read(query);
  if(!main || main.blocked)return {unavailable:main?'blocked':'role'};
  const ids=new Set();
  for(const row of main.rows){
    const parts=main.keys.map(id=>row[id]);
    const id=parts.length===1?parts[0]:JSON.stringify(parts);
    if(parts.some(v=>!((typeof v==='string' && v.trim()) || Number.isSafeInteger(v))) || ids.has(id))return {unavailable:'identity'};
    ids.add(id);
  }
  const examples={};
  const enabled=new Set([create.actionId,...links.map(link=>link.actionId),...other]);
  for(const cmd of candidate.model.actions.filter(a=>enabled.has(a.id) && permits(a,role))) {
    const sample=space.trajectories.flatMap(t=>t.steps).find(step=>step.kind==='action' && step.actionId===cmd.id && step.expect?.status==='allowed');
    const bound=links.find(link=>link.actionId===cmd.id);
    const boundInputs=bound?.keyInputs??[bound?.inputId];
    if(sample?.input)examples[cmd.id]=Object.fromEntries(cmd.inputFields.filter(f=>!boundInputs.includes(f.id) &&
      Object.hasOwn(sample.input,f.id)).map(f=>[f.id,sample.input[f.id]]));
  }
  const form=space.presentation?.recordForm?.queryId===query.id?space.presentation.recordForm:null;
  const approval=approvalBinding(space,candidate,plan)?.rule;
  const applied=space.events?.findLast(e=>e.kind==='space-evolution-adopted' && e.candidateId?.startsWith('approval-') &&
    e.changes?.some(c=>c.id==='change.approval.threshold' && c.objectId===create.actionId));
  const origins=(record.createdIn??[]).filter(e=>e.queryId===query.id && ids.has(e.key));
  const creator=candidate.model.actions.find(a=>a.id===create.actionId);
  const tables=related.flatMap(q=>{
    const data=read(q);
    if(!data)return [];
    const lookup=form && !data.blocked && permits(creator,role) && lookupFor(q,creator);
    return [lookup?{...data,lookup}:data];
  });
  return {...main,idColumn,statusColumn,create,links,other,examples,related:tables,
    ...(form?{form,basis:processBasis(space),textFields:processTextFields(space,candidate,plan)}:{}),
    ...(form?.monthly?{monthly:groupByMonth(main.rows,statusColumn,form)}:{}),
    ...(approval?{approval,origins,...(applied?{thresholdRevision:applied.atRevision+1}:{})}:{})};
}

// Aggregate only the rows returned to this role, in integer minor units. Do not
// silently turn an invalid date into a date in a different month.
export function groupByMonth(rows,statusColumn,form) {
  const {measure,date,completed}=form.monthly;
  const groups=new Map();let skipped=0;
  for(const row of rows){
    const value=row[measure],day=row[date];
    if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||!Number.isSafeInteger(value)){skipped++;continue;}
    const month=day.slice(0,7),group=groups.get(month)??{month,count:0,total:0,completed:0,completedCount:0};
    group.count++;group.total+=value;
    if(row[statusColumn]===completed){group.completed+=value;group.completedCount++;}
    if(!Number.isSafeInteger(group.total)||!Number.isSafeInteger(group.completed))return {rows:[],overflow:true,skipped};
    groups.set(month,group);
  }
  return {rows:[...groups.values()].sort((a,b)=>b.month.localeCompare(a.month)),skipped};
}
