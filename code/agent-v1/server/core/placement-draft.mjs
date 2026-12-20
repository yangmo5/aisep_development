// Category-aware placement. Only the server's current revision can advance.
import {interaction,at,between,choices,flag,pathOf}from'./interaction-kit.mjs';
import {col,input,read,requireShape,update,insert,when,str,int,compare,match}from'./process-kit.mjs';
import {validPlacement}from'../requirements/space/orders.mjs';
const owner='role.owner',worker='role.worker',all=[owner,worker];
const eq=(a,b)=>compare('eq',a,b),le=(a,b)=>compare('lte',a,b),not=q=>({not:q}),present=v=>({nonBlank:v}),and=(...args)=>({and:args}),or=(...args)=>({or:args});
const has=(name,key)=>({hasKey:match(pathOf(name),key)}),add=(name,values)=>insert(pathOf(name),values),zero=int(0),one=int(1),empty=str('');
export function placementDraft(text,{title,...design}){
 const plan={freeze:false,...design};requireShape(validPlacement(plan),'placement');
 const {list,id,command,roles,tr,finish}=interaction(text,{title,...plan},/\p{Script=Han}/u.test(text)?
  `每个${plan.item}只占一个位置。${plan.mixed?'允许混排。':'同类才能排入。'}每次成功修改递增修订号并记名，冲突时先刷新。`:
  `One item per slot. ${plan.mixed?'Mixed categories allowed.':'Require matching categories.'} Record successful moves and reject stale edits.`);
 roles.splice(0,1,...all.map((id,i)=>({id,name:plan.roles[i]})));
 const t=(k,a,b)=>col(k,tr(a,b)),num=(k,a,b)=>col(k,tr(a,b),'integer'),name=t('name','名称','Name'),category=col('category',plan.category),author=col('author',plan.author);
 const group=col('group',plan.group),slot=num('slot','位置','Position'),revision=num('revision','修订号','Revision'),levels=num('levels','层数','Levels'),columns=num('columns','每层位置数','Slots per level'),locked=col('locked',tr('已封存','Frozen'),'bool');
 const index=t('event','操作编号','Event ID'),stamp=num('at','操作时间','Recorded at');
 list('rows',plan.item,[name,author,category,group,slot],all);list('groups',plan.group,[name,category,levels,columns,revision,locked],all);
 list('events',tr('操作记录','History'),[t('operation','操作','Action'),t('item','物件编号','Item'),name,group,slot,revision,t('actor','操作人','Operator'),stamp],all);
 function ctx(op){
  const a=k=>input(op,k),target=a('id'),r=at('rows',target),g=at('groups',op==='move'?a('group'):target),get=k=>read(g,k);
  const record=(label,role,fields,guards,effects,values)=>command(op,label,[id,index,stamp,...fields],
   [present(target),present(a('event')),not(has('events',{id:a('event')})),...guards],
   [...effects,add('events',{id:a('event'),operation:str(op),item:empty,group:empty,slot:zero,revision:zero,actor:{actorId:true},at:a('at'),...values})],[role]);
  return {a,r,g,get,target,record};
 }
 for(const op of plan.editable?['create','edit']:['create']){
  const {a,r,target,record}=ctx(op),fresh=op==='create';const fields={name:a('name'),author:a('author'),category:a('category')};
  record((fresh?tr('登记','Register '):tr('修改','Edit '))+plan.item,owner,[name,author,category],
   [present(a('name')),present(a('author')),choices(a('category'),plan.types),fresh?not(has('rows',{id:target})):when({hasKey:r},eq(read(r,'slot'),zero))],
   [fresh?add('rows',{id:target,...fields,group:empty,slot:zero}):update(r,fields)],{item:target,name:a('name')});
 }
 {
  const {a,target,record}=ctx('batch');
  record(tr('新建','Create ')+plan.group,worker,[name,category,levels,columns],
   [present(a('name')),not(has('groups',{id:target})),choices(a('category'),plan.types),between(a('levels'),1,plan.levels),between(a('columns'),1,plan.columns)],
   [add('groups',{id:target,name:a('name'),category:a('category'),levels:a('levels'),columns:a('columns'),locked:flag(false),revision:one})],{name:a('name'),group:target,revision:one});
 }
 {
  const {a,r,g,target,get,record}=ctx('move');const prev=read(r,'group'),to=a('slot'),from=read(r,'slot'),key=a('group'),newGroup={if:[eq(to,zero),empty,key]},rev={add:[get('revision'),one]};
  record(tr('调整位置','Move item'),worker,[group,slot,revision],[when(and({hasKey:r},{hasKey:g}),and(eq(a('revision'),get('revision')),not(get('locked')),
    or(eq(prev,empty),eq(prev,key)),not(eq(to,from)),le(zero,to),le(to,{mul:[get('levels'),get('columns')]}),not(has('rows',{group:key,slot:to})),
    ...(plan.mixed?[]:[eq(read(r,'category'),get('category'))])))],
    [update(r,{slot:to,group:newGroup}),update(g,{revision:rev})],{item:target,name:read(r,'name'),group:key,slot:to,revision:rev});
 }
 if(plan.freeze){
  const {a,g,get,target,record}=ctx('freeze'),rev={add:[get('revision'),one]};
  const any={some:{from:{field:pathOf('rows')},as:'part',where:eq({get:{record:{var:'part'},fieldId:'group'}},target)}};
  record(tr('封存或重新开放','Freeze or reopen'),worker,[revision,locked],[when({hasKey:g},and(eq(a('revision'),get('revision')),not(eq(a('locked'),get('locked'))),any))],
   [update(g,{revision:rev,locked:a('locked')})],{group:target,name:get('name'),operation:{if:[a('locked'),str('freeze'),str('reopen')]},revision:rev});
 }
 const result=finish('Positions');let idx=0;
 const step=(op,who,values,ok=true)=>({id:'step.tray.t'+(++idx),actionId:'action.interaction.'+op,actorRoles:[who],actorId:'actor.'+who.slice(5),
  input:Object.fromEntries(Object.entries({...values,event:'e'+idx,at:idx}).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 const categoryA=plan.types[0],part={id:'X',category:categoryA,name:'X',author:'A'};
 const steps=[step('create',owner,part),...(plan.editable?[step('edit',owner,{...part,name:'Y'})]:[]),step('batch',worker,{id:'A',name:'A',category:categoryA,levels:1,columns:1}),
  step('move',worker,{id:'X',group:'A',slot:1,revision:1}),step('move',worker,{id:'X',group:'A',slot:0,revision:1},false)];
 if(plan.freeze)steps.push(step('freeze',worker,{id:'A',revision:2,locked:true}),step('move',worker,{id:'X',group:'A',slot:0,revision:3},false),step('freeze',worker,{id:'A',revision:3,locked:false}));
 else steps.push(step('move',worker,{id:'X',group:'A',slot:0,revision:2}));
 result.draft.scenarios=[{id:'scenario.placement.moves',name:tr('冲突不覆写已保存位置','Retain the saved position on conflict'),steps}];return result;
}
