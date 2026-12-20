import {removedColumn,removalAction} from '../requirements/space/hci/record-target.mjs';
import {publicationDecision} from '../../ui/shared/publication.js';
import {assertEvolution} from '../requirements/space/hci/evolution-candidate-store.mjs';

export {removalAction};
const requireMatch=ok=>assertEvolution(ok,'EVOLUTION_REQUEST_INVALID','This publication policy needs the full requirements workflow.');
const get=(name,fieldId)=>({op:'get',record:{op:'variable',name},fieldId});
const eq=(left,right)=>({op:'compare',operator:'eq',left,right});
const all=(...args)=>({op:'all',args});
const any=(...args)=>({op:'any',args});
const hasRole=roleId=>({op:'hasRole',roleId});
const source='field.work.rows0';
export function existingReview(space){
  return space.sources.filter(s=>['user_stated','feedback','user_confirmed'].includes(s.kind)).map(s=>publicationDecision(s.text)).findLast(p=>p?.type==='review');
}
export function publicationRule(text,space){
  const prior=existingReview(space);
  const p=publicationDecision(text,prior);
  if(!p||['open','reviewerOpen'].includes(p.type))return null;
  const {model}=space.base,root=model.queries.find(q=>q.id==='query.work.q0');
  requireMatch(root&&(!p.item||root.name.includes(p.item)||p.item.includes(root.name)));
  const direct=['direct','reviewedPost'].includes(p.type);
  if(direct)requireMatch(model.roles.some(r=>r.name===p.reviewer)&&prior?.reviewer===p.reviewer&&(!p.author||p.author===prior.author));
  else requireMatch(p.author!==p.reviewer&&(p.author===p.audience||['学生','同学'].includes(p.author)&&['学生','同学'].includes(p.audience)));
  return {kind:'rules',queryId:root.id,publication:p,rules:direct?[{op:'direct'}]:p.type==='immediate'?[{op:'enableTrackAuthor'}]:[
    {op:'enableTrackAuthor'},{op:'addFlag',queryId:root.id,label:'已通过',set:'审核通过',roles:[p.reviewer]}]};
}
// A single provisional author role retains its id, and with it every existing
// trial author. No existing participant is promoted into the new reviewer role.
export function preparePublication(model,policy,revise){
  const author=model.roles[0],root=model.queries.find(q=>q.id==='query.work.q0');
  requireMatch(model.roles.length===1&&root.allowedRoles.includes(author.id)&&model.queries.every(q=>/^query\.work\.q\d+$/u.test(q.id)));
  requireMatch(!model.actions.some(a=>a.id.startsWith('action.work.set0')&&a.id!==removalAction(model)));
  const before=structuredClone(author);author.name=policy.author;revise('role',before,author);
  const reviewer={id:'role.r2',name:policy.reviewer,sourceRefs:[]};
  requireMatch(author.id!==reviewer.id);
  model.roles.push(reviewer);revise('role',null,reviewer);
  const original=structuredClone(root);root.allowedRoles.push(reviewer.id);revise('query',original,root);
}
// A new child cannot evaluate parent columns against its own row. Rebind
// the actual parent condition under an explicit join, including for writes.
export function childAccess(root){
  if(root.visibility.op==='literal'&&root.visibility.value===true)return null;
  const underParent=expr=>{
    if(!expr||typeof expr!=='object')return expr;
    if(Array.isArray(expr))return expr.map(underParent);
    if(expr.op==='variable'&&expr.name===root.rowVariable)return {...expr,name:'parent'};
    requireMatch(!expr.as);
    return Object.fromEntries(Object.entries(expr).map(([k,v])=>[k,underParent(v)]));
  };
  const visible=underParent(root.visibility);
  return key=>({op:'some',as:'parent',collection:{op:'field',id:source},predicate:all(eq(get('parent','id'),key),visible)});
}
export function protectChildAction(a,parent){
  if(!parent)return;
  const input=a.inputFields.find(f=>f.id.endsWith('.parentId'));
  const target=a.inputFields.find(f=>f.id.endsWith('.id'));
  requireMatch(input||target);
  const constraint=input?parent({op:'field',id:input.id}):{op:'some',as:'child',collection:{op:'field',id:a.effects[0].fieldId},
    predicate:all(eq(get('child','id'),{op:'field',id:target.id}),parent(get('child','parentId')))};
  // Keep the top-level conjunction flat. Later changes replace the one
  // uniqueness term in place, without losing the parent or owner checks.
  a.guard=all(...(a.guard.op==='all'?a.guard.args:[a.guard]),constraint);
}
// A pending parent is visible only to its creator and the reviewer. Apply
// the same parent condition to raw child reads AND writes, including by key.
export function restrictPublication(model,policy,revise){
  const reviewer=model.roles.find(r=>r.name===policy.reviewer);
  const approve=model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.length===1&&a.allowedRoles[0]===reviewer?.id);
  requireMatch(reviewer&&approve.length===1);
  const flag=approve[0].id.split('set0')[1];
  const visible=name=>any(hasRole(reviewer.id),get(name,flag),eq(get(name,'author'),{op:'actorId'}));
  const parent=key=>({op:'some',as:'parent',collection:{op:'field',id:source},predicate:all(eq(get('parent','id'),key),visible('parent'))});
  for(const q of model.queries){
    const before=structuredClone(q);
    if(q.source.id===source)q.visibility=all(q.visibility,visible(q.rowVariable));
    else{
      requireMatch(q.projection.fields.parentId);
      q.visibility=all(q.visibility,parent(get(q.rowVariable,'parentId')));
    }
    revise('query',before,q);
  }
  for(const a of model.actions.filter(a=>a.entityId!=='entity.work.r0')){
    const before=structuredClone(a);
    protectChildAction(a,parent);revise('action',before,a);
  }
}
export function publishDirectly(model,policy,revise){
  const role=model.roles.find(r=>r.name===policy.reviewer);
  const action=model.actions.find(a=>a.id==='action.work.add0');
  const approvals=model.actions.filter(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.length===1&&a.allowedRoles[0]===role?.id);
  requireMatch(action&&approvals.length===1&&role&&!action.allowedRoles.includes(role.id));
  const id=approvals[0].id.split('set0')[1],row=action.effects.find(e=>e.fieldId===source)?.value?.right?.items[0]?.fields;
  requireMatch(row?.[id]?.op==='literal'&&row[id].value===false);
  const before=structuredClone(action);action.allowedRoles.push(role.id);
  if(policy.type==='direct')row[id]=hasRole(role.id);
  revise('action',before,action);
  // The previous decision applies to every author, including newly admitted writers.
  const remove=model.actions.find(a=>a.id===removalAction(model));
  if(remove&&!remove.allowedRoles.includes(role.id)){
    const old=structuredClone(remove);remove.allowedRoles.push(role.id);revise('action',old,remove);
  }
}

// An earlier cross-author reply used to be a valid example. Keep the reply
// and the original author; insert the prerequisite review into that example.
export function scheduleReviews(scenario,model,policy){
  const review=model.actions.find(a=>/^action\.work\.set0flag\d+$/u.test(a.id)&&a.allowedRoles.includes(model.roles.find(r=>r.name===policy.reviewer).id));
  const flag=review.id.split('set0')[1],steps=[];
  const committed=new Set();
  for(const step of scenario.steps){
    const world=step.expect?.state;
    const parentId=Object.entries(step.input??{}).find(([id])=>id.endsWith('.parentId'))?.[1];
    if(parentId&&step.expect?.status==='allowed'&&!committed.has(parentId)){
      const before=structuredClone(steps.at(-1)?.expect?.state??scenario.initial?.values);
      const target=before?.[source]?.find(row=>row.id===parentId);
      requireMatch(target);
      if(!target[flag]){
        target[flag]=true;
        steps.push({id:`step.review.${step.id}`,label:review.name,kind:'action',actionId:review.id,entityId:review.entityId,
          actorRoles:[review.allowedRoles[0]],actorId:`actor.reviewer.${review.allowedRoles[0]}`,input:{[review.inputFields[0].id]:parentId},expect:{status:'allowed',state:before}});
      }
      committed.add(parentId);
    }
    for(const row of world?.[source]??[])if(committed.has(row.id))row[flag]=true;
    steps.push(step);
  }
  scenario.steps=steps;
}

export function preserveRemoval(model,revise,newFlag){
  const root=model.queries.find(q=>q.source.id===source),column=newFlag??removedColumn(model);
  if(!column)return;
  const live=name=>({op:'not',arg:get(name,column)});
  const active=key=>({op:'some',as:'parent',collection:{op:'field',id:source},predicate:all(eq(get('parent','id'),key),live('parent'))});
  if(newFlag)for(const q of model.queries){
    const before=structuredClone(q);requireMatch(q===root||q.projection.fields.parentId);
    q.visibility=all(q.visibility,q===root?live(q.rowVariable):active(get(q.rowVariable,'parentId')));
    revise('query',before,q);
  }
  for(const action of model.actions){
    if(action.id==='action.work.add0')continue;
    const before=structuredClone(action);
    if(action.entityId!=='entity.work.r0'){
      if(newFlag)protectChildAction(action,active);
      else continue; // Later child operations already use childAccess(root).
    }else{
      const input=action.inputFields.find(f=>f.id.endsWith('.id'));requireMatch(input);
      const condition=active({op:'field',id:input.id});
      const terms=action.guard.op==='all'?action.guard.args:[action.guard];
      if(terms.some(t=>JSON.stringify(t)===JSON.stringify(condition)))continue;
      action.guard=all(...terms,condition);
    }
    revise('action',before,action);
  }
}
