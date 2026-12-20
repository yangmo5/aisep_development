import {clientInputs} from '../requirements/calendar.mjs';
import {dateControl} from '../requirements/space/hci/calendar-gates.mjs';
// A projection of a complete, adopted single-key record model. Only the
// generated service can evaluate commands or mutate the business database.
import {planLinkedRecords,linkedConditions} from '../requirements/space/hci/linked-records.mjs';
import {lookupFor} from '../requirements/space/hci/record-board.mjs';
import {nativeRuleLabels} from '../requirements/space/hci/native-rule-labels.mjs';
import {directTextLimits} from '../requirements/text-limits.mjs';
import {trialCaption} from '../../ui/studio/trial-caption.js';

const scalar=field=>['text','integer','bool'].includes(field.valueType?.kind);
// Collapse only checks whose writer and required value are derived from a
// single, same-row operation. Other fields keep their original sequence.
export function handoffColumns(queryId,columns,facts,label){
  for(const fact of facts){
    if(fact.kind!=='handoff'||fact.queryId!==queryId)continue;
    const fields=fact.requirements.filter(f=>f.role);
    if(fields.length<3||new Set(fields.map(f=>f.role)).size<2)continue;
    const first=columns.indexOf(fields[0].id);
    if(first<0||!fields.every((f,i)=>columns[first+i]===f.id))continue;
    const entries=fields.map(f=>({id:f.id,role:label(f.role)}));
    if(entries.every(f=>f.role)&&new Set(entries.map(f=>f.role)).size===new Set(fields.map(f=>f.role)).size)return entries;
  }
  return null;
}
export function describeLinkedApplication({model,queryModule,operations,title,effects=[]}){
  if(!model?.actions?.length||!model.roles?.length||effects.length||model.presentation?.surface||
    model.presentation?.recordForm||!queryModule?.queries?.length)return null;
  const ids=new Set(model.roles.map(r=>r.id));
  const routes=new Map(operations.map(op=>[op.operationId,op]));
  const all=[...model.actions,...queryModule.queries];
  if(all.length!==operations.length||!all.every(op=>routes.get(op.id)?.path && op.allowedRoles?.length &&
    op.allowedRoles.every(id=>ids.has(id)) && op.inputFields?.every(scalar)))return null;
  if(queryModule.queries.some(q=>q.inputFields.length||q.businessKey?.columns?.length!==1||q.projection?.op!=='record'||
    !q.resultType?.elementType?.fields?.every(scalar)||routes.get(q.id).method!=='GET'))return null;
  const candidate={model,queryModule};
  const plans=planLinkedRecords(candidate,{});
  if(plans.length!==queryModule.queries.length||plans.some(p=>p.parent||p.actorColumn||p.related?.length||p.links.some(l=>l.child)))return null;
  const zh=/\p{Script=Han}/u.test([model.sources?.[0]?.text,title,...model.actions.map(a=>a.name)].join(''));
  const label=value=>trialCaption(value,{locale:zh?'zh-CN':'en'});
  const rules=nativeRuleLabels(candidate,zh);
  const queries=queryModule.queries.map(q=>{
    const columns=q.resultType.elementType.fields,labels=model.presentation?.queryLabels?.[q.id]??{};
    return {id:q.id,name:label(q.name),roles:q.allowedRoles,path:routes.get(q.id).path,columns:columns.map(f=>f.id),
      keys:q.businessKey.columns,labels:Object.fromEntries(columns.map(f=>[f.id,label(labels[f.id]||f.name||f.id)])),
      units:Object.fromEntries(columns.filter(f=>f.valueType.unit).map(f=>[f.id,f.valueType.unit]))};
  });
  const facts=linkedConditions(candidate,queryModule.queries.map(q=>({id:q.id,
    columns:q.resultType.elementType.fields.map(f=>({id:f.id,name:f.name||f.id,type:f.valueType.kind}))})));
  for(const q of queries){
    const checks=handoffColumns(q.id,q.columns,facts,label);
    if(checks&&!checks.some(f=>q.keys.includes(f.id)))q.confirmations=checks;
  }
  const commands=[];
  for(const action of model.actions){
    const route=routes.get(action.id),limits=directTextLimits(action);
    const targets=plans.flatMap(p=>p.links.filter(l=>l.actionId===action.id).map(link=>({p,link})));
    const creates=plans.filter(p=>p.create.some(c=>c.actionId===action.id));
    if(!['POST','PUT','PATCH','DELETE'].includes(route.method)||targets.length>1||(!targets.length&&!creates.length))return null;
    const {p,link}=targets[0]??{};
    if(p&&!action.allowedRoles.every(role=>queries.find(q=>q.id===p.queryId).roles.includes(role)))return null;
    const inserts=creates.flatMap(q=>q.create.filter(c=>c.actionId===action.id));
    const automatic=id=>inserts.some(c=>c.inputId===id&&c.auto)&&!inserts.some(c=>c.inputId===id&&!c.auto);
    const fields=clientInputs(action).map(f=>{
      const column=f.id.split('.').at(-1),bound=link?.inputId===f.id?p.key:null;
      const refs=bound?[]:queryModule.queries.filter(q=>lookupFor(q,action)?.some(ref=>ref.inputId===f.id));
      const time=f.valueType.kind==='integer'&&['Start','End'].some(s=>f.id===`input.${action.id}.window${s}`);
      const calendar=dateControl(action,f);
      return {id:f.id,name:label(f.name||column),column,type:f.valueType.kind,...limits[f.id],
        ...(calendar.display?calendar:{}),...(automatic(f.id)&&!bound&&!refs.length?{auto:true}:{}),
        ...(f.valueType.unit?{unit:f.valueType.unit}:{}),...(time?{display:'datetime-local'}:{}),
        ...(bound?{bound}:{}),...(refs.length===1?{reference:refs[0].id}:{})};
    });
    if(p&&!fields.some(f=>f.bound))return null;
    commands.push({id:action.id,name:label(action.name),roles:action.allowedRoles,method:route.method,path:route.path,
      fields,rules:rules.get(action.id)??[],...(p?{target:p.queryId,conditions:link.conditions??[]}:{creates:creates[0].queryId})});
  }
  // Keep an identifier visible if it is entered by hand, serves as a
  // reference elsewhere, or is the sole column that identifies the record.
  for(const q of queries){
    const writers=plans.find(p=>p.queryId===q.id).create;
    const generated=writer=>commands.find(c=>c.id===writer.actionId)?.fields.some(f=>f.id===writer.inputId&&f.auto);
    if(writers.length&&writers.every(generated)&&q.columns.length>1&&
      !commands.some(c=>c.fields.some(f=>f.reference===q.id)))q.autoKey=true;
  }
  return {linked:true,zh,title,heading:label(title),roles:model.roles.map(r=>({id:r.id,name:label(r.name)})),queries,commands,
    form:{queryId:queries[0].id,money:[],dates:[]}};
}
