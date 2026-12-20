// A rate change selects a coefficient already present in a reviewed formula.
// Resolve relative dates once, on preview. Reopening or replaying a proposal
// never consults tomorrow's clock, and never overwrites the original formula.
import {validateSheet} from '../requirements/space/worksheet.mjs';
import {compileDraft} from '../requirements/space/drafting/draft-compiler.mjs';
import {worksheetDraft} from './worksheet-draft.mjs';
import {assertEvolution,closed,same} from '../requirements/space/hci/evolution-candidate-store.mjs';
const valid=ok=>assertEvolution(ok,'EVOLUTION_REQUEST_INVALID','Review the price, unit and effective date.');

export function rateProposal(plan,text,change,now){
  valid(plan.journal&&closed(change,['rate'])&&closed(change.rate,['factor','was','now','output','from']));
  const request=change.rate;
  const rate={...request,was:String(request.was),now:String(request.now),dayLabel:plan.rateSchedule?.at(-1)?.dayLabel??plan.journal.date};
  if(request.from==='next-month'){
    valid(/下(?:个)?月|次月|next month/iu.test(text));
    rate.from=new Date(Date.UTC(now.getFullYear(),now.getMonth()+1,1)).toISOString().slice(0,10);
  }else{
    const dates=[...text.matchAll(/(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?/gu)].map(([,y,m,d])=>`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`);
    valid(dates.includes(rate.from));
  }
  const amounts=text.replace(/\d{4}[-年/]\d{1,2}[-月/]\d{1,2}日?/gu,' ').match(/-?\d+(?:\.\d+)?/g)??[];
  valid(amounts.some(n=>Number(n)===Number(rate.now)));
  return {rate};
}
export function withRate(plan,rule){
  valid(closed(rule,['rate']));
  const after={...plan,rateSchedule:[...plan.rateSchedule??[],rule.rate]};
  valid(validateSheet(after));return after;
}

// Regenerate only the declaration that carries the server-assigned edition.
// Check that it is the unchanged worksheet protocol before touching any action.
export function updateWorksheetEdition(next,before,after,sourceId){
  const origin=next.sources.find(s=>s.id==='source.user.1')?.text;
  const materialize=plan=>compileDraft(worksheetDraft(origin,{title:next.title,...plan}).draft).space;
  const prev=materialize(before),future=materialize(after);
  valid(prev&&future&&same(prev.trajectories,next.trajectories)&&same(prev.observers,next.observers));
  const model=next.base.model,tag=object=>{object.sourceRefs=[...new Set([...object.sourceRefs??[],sourceId])];};
  const rows=m=>m.entities.flatMap(e=>e.fields).find(f=>f.id==='field.interaction.rows');
  const q=m=>m.queries.find(f=>f.id==='query.interaction.rows');
  valid(same(rows(model).valueType,rows(prev.base.model).valueType)&&same(q(model).projection,q(prev.base.model).projection));
  rows(model).valueType=rows(future.base.model).valueType;tag(rows(model));
  for(const k of ['projection','resultType'])q(model)[k]=q(future.base.model)[k];
  const labels=next.presentation.queryLabels?.['query.interaction.rows'];
  const flag=after.pendingFlag?.key;
  if(labels&&flag)labels[flag]=after.inputs.at(-1).label;
  else if(labels)labels.rateEdition=/\p{Script=Han}/u.test(origin)?'计价版本':'Rate edition';
  for(const action of model.actions){
    const old=prev.base.model.actions.find(a=>a.id===action.id),replacement=future.base.model.actions.find(a=>a.id===action.id);
    valid(old&&replacement&&same(action.guard,old.guard)&&same(action.effects,old.effects)&&same(action.allowedRoles,replacement.allowedRoles));
    if(flag&&replacement.inputFields.length===action.inputFields.length+1){
      const last=replacement.inputFields.at(-1);valid(last.id.endsWith('.'+flag)&&last.valueType.kind==='integer');
      action.inputFields.push({...last,sourceRefs:[sourceId]});
    }
    valid(same(action.inputFields.map(f=>f.id),replacement.inputFields.map(f=>f.id)));
    if(!same(action.effects,replacement.effects)||!same(action.guard,replacement.guard)||action.id.endsWith('.edit')){
      action.guard=replacement.guard;action.effects=replacement.effects;tag(action);
    }
  }
  next.observers=future.observers;next.trajectories=future.trajectories;
}
