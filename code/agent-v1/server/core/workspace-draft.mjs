import {numberBinding,numberGuard,wantsUniqueNumber} from './business-number.mjs';
import {bindCapacity,capacityGuard,boundaryScenario,bindView,bindPlot,authorColumn,forbidSelfParentExpr,uniquePerAuthorExpr,workspaceNotices,flagActionConfig} from './workspace-rules.mjs';
import {int,compare,label,requireShape as check,table,col,input,fields,insert} from './process-kit.mjs';
import {splitInputClauses} from '../requirements/space/drafting/draft-schema.mjs';

// A proposed interaction carries labels and policy, never storage paths or executable expressions.
const exact=(item,keys)=>check(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).every(k=>keys.includes(k)));
const list=(items,max,min=1)=>{check(Array.isArray(items)&&items.length>=min&&items.length<=max);return items;};
const bool=value=>({literal:{type:'bool',value}});
const distinct=values=>{check(values.length===new Set(values).size);return values;};
const actorExpr=()=>({actorId:true});
// The user must have stated both the operation and the relationship. Never
// infer permission to delete a container merely because records are grouped.
export function emptyRemovalRequest(text){
  return /(?:非空|不为空|还有|仍有|已有|包含|下有|里有|内有|存在).{0,38}(?:不能|不可|不许|不得|不允许|禁止|不让|拦截).{0,7}删|(?:只能|仅能|仅可|只可|只允许).{0,5}删(?:除|掉)?空|(?:不能|不得|禁止)删(?:除)?非空|(?:cannot|can't|do not|prevent|block).{0,12}(?:delet|remov).{0,38}(?:non[ -]?empty|with |contain)|only (?:delete|remove) empty|only when empty/iu.test(text);
}
function groundedRemoval(text,names){
  if(/只能由|仅限|仅由|级联|软删|逻辑删|撤销|回收站|归档后|一并|连同|一起删|迁移|转移|批量|已完成|未完成|已归还|未归还|锁定|\b(?:batch|bulk|cascade|soft delete|only by|move all|undo|locked|active|returned)\b/iu.test(text))return false;
  const [parent,...children]=names.map(name=>name.toLowerCase());
  const clauses=text.toLowerCase().split(/[，,。；;.!！\n]/u).filter(part=>/删|delet|remov/iu.test(part));
  if(clauses.length!==1)return false;
  const clause=clauses[0].trim();
  // A relation must occur in the deletion condition itself. Mentioning
  // a parent elsewhere does not bind a child restriction to that parent.
  const plural=parent.endsWith('f')?parent.slice(0,-1)+'ves':parent.endsWith('y')?parent.slice(0,-1)+'ies':parent+'s';
  const named=[parent,plural].some(noun=>clause.includes(noun));if(!named)return false;
  if(/\b(?:delete|remove) empty\b|\bnon[ -]?empty\b/iu.test(clause))return [parent,plural].some(name=>clause.endsWith('empty '+name));
  if(/\b(?:delete|remove)\b/iu.test(clause))return children.length===1&&clause.includes(children[0])&&/(?:with|containing) /iu.test(clause);
  const target=clause.replaceAll(parent,'@');
  if(/(?:删除?|删掉)空@(?:$|时)|@(?:不为空|非空)(?:时|就|的情况下)?(?:不能|禁止|不可|不得)(?:直接)?删|(?:不能|禁止|不可|不得)删除?非空@$/u.test(target))return true;
  if(children.length!==1||!target.includes(children[0]))return false;
  const pattern=target.replaceAll(children[0],'#');
  return /(?:还|仍|已)?(?:有|存在)|包含/u.test(pattern)&&/(?:有|包含|存在)#(?:的@|时|后|就|则|的|情况下|时就)?(?:不能|禁止|不可|不得|不许|不允许)(?:直接)?删除?(?:该|这个|本)?@?$/u.test(pattern);
}
export function compileWorkspace(text,plan){
  exact(plan,['title','summary','roles','records','layout','count','order','capacity','view','interaction','plot','trackAuthor','removeWhenEmpty']);
  const zh=/\p{Script=Han}/u.test(text);
  if(plan.trackAuthor!==undefined)check(typeof plan.trackAuthor==='boolean');
  const rawRoles=list(plan.roles,8).map(entry=>{
    if(typeof entry==='string')return {name:label(entry)};
    check(entry&&typeof entry==='object'&&!Array.isArray(entry)&&Object.keys(entry).every(k=>['name','people'].includes(k)));
    return {name:label(entry.name)};
  });
  distinct(rawRoles.map(r=>r.name));
  const roles=rawRoles.map((r,i)=>({name:r.name,id:`role.r${i+1}`}));
  const roleIds=names=>distinct(list(names,roles.length).map(name=>{const role=roles.find(r=>r.name===name);check(role);return role.id;}));
  const records=list(plan.records,5),names=distinct(records.map(r=>label(r.name)));
  const emptyOnly=plan.removeWhenEmpty===true;
  if(plan.removeWhenEmpty!==undefined)check(typeof plan.removeWhenEmpty==='boolean'&&emptyOnly===emptyRemovalRequest(text),'Missing or invented empty parent rule');
  if(emptyOnly)check(records.length>1&&roles.length===1&&groundedRemoval(text,names)&&!plan.capacity?.excludeFlag&&
      !records.some(r=>r.trackAuthor??plan.trackAuthor),'Unsupported deletion policy');
  if(wantsUniqueNumber(text))check(records.length===1&&!/编辑|修改|\b(?:edit|update)/iu.test(text),'Unresolved business key');
  const {capacity,corrected}=bindCapacity(text,plan),view=bindView(plan);
  if(plan.interaction!==undefined)check(typeof plan.interaction==='string'&&plan.interaction.trim().length>0);
  const entities=[],queries=[],actions=[],scenarios=[],steps=[],state={};
  const expect=()=>({status:'allowed',state:structuredClone(state)});
  const step=(id,action,input,expect,role=action.allowedRoles[0],actorId=null)=>({
    id:`step.work.${id}`,actionId:action.id,input,actorRoles:[role],...(actorId?{actorId}:{}),expect});
  const fill=(op,row)=>Object.fromEntries(Object.entries(row).map(([key,value])=>[`${op}.${key}`,value]));
  const recordsKey=i=>`field.work.rows${i}`;
  const root=recordsKey(0);
  const missing={status:'denied',worldUnchanged:true};
  // Scenario identities are scoped to their role, including negative examples.
  const person=(role,slot=1)=>`actor.${role}.${slot}`;
  const trackByRecord=records.map((r,i)=>r.trackAuthor??plan.trackAuthor??false);
  check(trackByRecord.every(v=>typeof v==='boolean'));
  const sampleBase=new Map();
  const guardSteps=[],guardInitial={},stepStates=[];
  for(const [i,record] of records.entries()){
    exact(record,['name','fields','read','add','flags','parent','trackAuthor','forbidSelfParent','uniquePerAuthor','uniqueScope']);
    check(i?record.parent===names[0]:!record.parent);
    if(record.forbidSelfParent!==undefined)check(i>0&&typeof record.forbidSelfParent==='boolean'&&(!record.forbidSelfParent||(trackByRecord[0]&&trackByRecord[i])));
    if(record.uniquePerAuthor!==undefined)check(i>0&&typeof record.uniquePerAuthor==='boolean'&&(!record.uniquePerAuthor||trackByRecord[i]));
    if(record.uniqueScope!==undefined)check(record.uniquePerAuthor&&['workspace','parent'].includes(record.uniqueScope));
    exact(record.add,['label','roles']);
    const track=trackByRecord[i];
    const source=recordsKey(i),entityId=`entity.work.r${i}`,op=`add${i}`,readRoles=roleIds(record.read),writeRoles=roleIds(record.add.roles);
    check(writeRoles.every(id=>readRoles.includes(id))&&(!i||readRoles.every(id=>queries[0].allowedRoles.includes(id))));
    const id=col('id',zh?'内部标识':'Internal ID');
    const inputs=list(record.fields,12,track&&i>0?0:1).map((f,n)=>{
      exact(f,['label','kind','required']);check(['text','integer'].includes(f.kind)&&typeof f.required==='boolean'&&(f.required||f.kind==='text'));
      return col(`f${n+1}`,label(f.label),f.kind);
    });
    const flags=list(record.flags??[],5,0).map((f,n)=>{
      exact(f,['label','set','roles','clear','ownerOnly','initial']);
      const allowed=roleIds(f.roles);check(allowed.every(id=>readRoles.includes(id)));
      if(f.ownerOnly!==undefined)check(typeof f.ownerOnly==='boolean'&&(!f.ownerOnly||track));
      if(f.initial!==undefined)check(typeof f.initial==='boolean');
      return {column:col(`flag${n+1}`,label(f.label),'bool'),on:label(f.set),off:f.clear?label(f.clear):null,allowed,ownerOnly:Boolean(f.ownerOnly),initial:Boolean(f.initial)};
    });
    distinct([...inputs.map(f=>f.name),...flags.map(f=>f.column.name)]);
    const params=[id,...inputs,...(i?[col('parentId',names[0])]:[])];
    const authorCol=track?[authorColumn(zh)]:[];
    const attrs=[...params,...authorCol,...flags.map(f=>f.column)];
    entities.push({id:entityId,name:names[i],fields:[table(source,names[i],attrs)]});
    queries.push({id:`query.work.q${i}`,name:names[i],sourceFieldId:source,allowedRoles:readRoles,businessKey:{scope:entityId,columns:['id']},
      ...(i?{filters:[{fieldId:'parentId',inputFieldId:`query.work.q${i}.parentId`}]}:{})});
    const number=numberBinding(text,record.fields.map((f,n)=>({...f,id:inputs[n].id})));
    const activeFlag=flags.find(f=>f.initial)||flags.find(f=>f.off);
    const and=[{not:{hasKey:{from:{field:source},key:{id:input(op,'id')}}}}];
    if(number)and.push(numberGuard(source,op,number));
    inputs.forEach((f,n)=>{if(record.fields[n].required&&f.type==='text')and.push({nonBlank:input(op,f.id)});});
    if(i&&!(capacity?.index===i&&capacity.limitField))and.push({hasKey:{from:{field:root},key:{id:input(op,'parentId')}}});
    if(capacity?.index===i)and.push(capacityGuard(capacity));
    if(!i&&capacity?.limitField)and.push(compare('gt',input(op,capacity.limitField),int(0)));
    if(i&&record.forbidSelfParent)and.push(forbidSelfParentExpr(op));
    if(i&&record.uniquePerAuthor)and.push(uniquePerAuthorExpr(source,op,activeFlag?{id:activeFlag.column.id,initial:activeFlag.initial}:null,record.uniqueScope));
    const addNotices=i?workspaceNotices({zh,uniqueScope:record.uniqueScope,forbidSelfParent:Boolean(record.forbidSelfParent),uniquePerAuthor:Boolean(record.uniquePerAuthor),store:source,prefix:op,activeFlag:activeFlag?{id:activeFlag.column.id,initial:activeFlag.initial}:null}):[];
    const add={id:`action.work.${op}`,entityId,name:label(record.add.label),allowedRoles:writeRoles,inputFields:fields(op,params),
      guard:and.length===1?and[0]:{and},...(addNotices.length?{notices:addNotices}:{}),effects:[insert(source,Object.fromEntries([
        ...params.map(f=>[f.id,input(op,f.id)]),
        ...(track?[['author',actorExpr()]]:[]),
        ...flags.map(f=>[f.column.id,bool(f.initial)]),
      ]))]};
    actions.push(add);state[source]=[];
    const sample={id:`row${i}`, ...Object.fromEntries(inputs.map(f=>[f.id,f.type==='text'?f.name:1])),...(i?{parentId:'row0'}:{})};
    if(!i&&capacity?.limitField)sample[capacity.limitField]=3;
    const authorRole=writeRoles.find(role=>flags.every(f=>!f.ownerOnly||f.allowed.includes(role)));
    check(authorRole,'No writer can perform the owner-only actions');
    const parentRole=sampleBase.get(0)?.authorRole;
    const swap=i&&parentRole===authorRole;
    const sampleActor=track?person(authorRole,swap?2:1):null;
    const otherActor=track?person(authorRole,swap?1:2):null;
    const row={...sample,...(track?{author:sampleActor}:{}),...Object.fromEntries(flags.map(f=>[f.column.id,f.initial]))};
    sampleBase.set(i,{sampleActor,authorRole});
    guardInitial[source]=[structuredClone(row)];
    const pushStep=(id,action,inp,exp,role,actorId)=>{steps.push(step(id,action,inp,exp,role,actorId));stepStates.push(structuredClone(state));};
    state[source].push(row);pushStep(op,add,fill(op,sample),expect(),authorRole,sampleActor);
    const other={...sample,id:`other${i}`,...(i?{parentId:'other0'}:{})};
    if(number)other[number]=typeof sample[number]==='number'?2:`${sample[number]}2`;
    const otherRow={...other,...(track?{author:otherActor}:{}),...Object.fromEntries(flags.map(f=>[f.column.id,f.initial]))};
    state[source].push(otherRow);
    if(capacity?.index===i)scenarios.push(boundaryScenario(capacity,state[root],row,add,zh));
    pushStep(`${op}Other`,add,fill(op,other),expect(),authorRole,otherActor);
    if(i&&record.forbidSelfParent&&writeRoles.includes(parentRole)){
      guardSteps.push(step(`${op}Self`,add,fill(op,{...sample,id:`self${i}`}),missing,parentRole,sampleBase.get(0).sampleActor));
    }
    if(i&&record.uniquePerAuthor){
      guardSteps.push(step(`${op}Duplicate`,add,fill(op,{...sample,id:`dup${i}`}),missing,authorRole,sampleActor));
    }
    const unauthorized=readRoles.find(id=>!writeRoles.includes(id));
    if(unauthorized)guardSteps.push(step(`${op}Role`,add,fill(op,{...sample,id:`role${i}`}),missing,unauthorized,track?person(unauthorized):null));
    if(i)guardSteps.push(step(`${op}Parent`,add,fill(op,{...sample,id:`missing${i}`,parentId:`absent-${i}`}),missing,authorRole,sampleActor));
    for(const {column,on,off,allowed,ownerOnly,initial} of flags){
      const configs=flagActionConfig({index:i,source,column,on,off,allowed,ownerOnly,initial,uniqueScope:record.uniqueScope,uniqueActive:Boolean(i&&record.uniquePerAuthor&&activeFlag?.column.id===column.id),zh});
      for(const {key,value,action} of configs){
        const role=allowed.includes(authorRole)?authorRole:allowed[0];
        const actor=role===authorRole?sampleActor:person(role);
        actions.push(action);row[column.id]=value;pushStep(key,action,fill(key,{id:sample.id}),expect(),role,actor);
        if(ownerOnly&&value!==initial){
          guardSteps.push(step(`${key}Owner`,action,fill(key,{id:sample.id}),missing,role,otherActor));
        }
      }
    }
  }
  if(emptyOnly){
    const op='remove0',id=input(op,'id'),from={field:root};
    const test=fieldId=>compare('eq',{get:{record:{var:'entry'},fieldId}},id);
    const empty=records.slice(1).map((_,index)=>compare('eq',{count:{filter:{from:{field:recordsKey(index+1)},as:'entry',where:test('parentId')}}},int(0)));
    const guard={and:[{hasKey:{from,key:{id}}},...empty]};
    const title=zh?'删除'+names[0]:'Delete '+names[0];
    const related=names.slice(1).join(zh?'、':', ');
    const remove={id:'action.work.'+op,entityId:entities[0].id,name:title,allowedRoles:roleIds(records[0].add.roles),inputFields:fields(op,[col('id',names[0])]),guard,
      effects:[{fieldId:root,expr:{filter:{from,as:'entry',where:{not:test('id')}}}}],
      notices:[{status:'denied',condition:null,message:zh?`未删除。请确认${names[0]}仍存在，且下面没有${related}。`:`Nothing removed. Check that ${names[0]} still exists and has no ${related}.`}]};
    actions.push(remove);
    const initial=structuredClone(state);for(let i=1;i<records.length;i++)initial[recordsKey(i)]=initial[recordsKey(i)].slice(0,1);
    const remaining=structuredClone(initial);remaining[root]=remaining[root].slice(0,1);
    scenarios.push({id:'scenario.work.empty',name:zh?'保留非空记录，只删除选中的空记录':'Remove only the selected empty entry',initial,steps:[
      step('occupied',remove,fill(op,{id:'row0'}),missing),step('empty',remove,fill(op,{id:'other0'}),{status:'allowed',state:remaining}),
      step('gone',remove,fill(op,{id:'other0'}),missing)]});
  }
  const emptyInitial=Object.fromEntries(records.map((_,i)=>[recordsKey(i),[]]));
  for(const k of Object.keys(emptyInitial))if(!Object.hasOwn(guardInitial,k))guardInitial[k]=[];
  if(guardSteps.length)scenarios.push({id:'scenario.work.guards',name:zh?'越权与业务规则拒绝':'Enforce permission and business rule guards',initial:guardInitial,steps:guardSteps.slice(0,8)});
  const startBatches=[];
  for(let offset=0;offset<steps.length;offset+=8){
    const slice=steps.slice(offset,offset+8);
    startBatches.push({
      id:offset===0?'scenario.work.start':`scenario.work.more${offset/8}`,
      name:offset===0?(zh?'同名记录独立操作':'Operate on distinct records with the same name'):(zh?'状态操作与连续流程':'Continue state updates and workflow actions'),
      ...(offset===0?{}:{initial:{...emptyInitial,...stepStates[offset-1]}}),
      steps:slice,
    });
  }
  scenarios.unshift(...startBatches.slice(0,Math.max(1,5-scenarios.length)));
  const layout=view?.layout??plan.layout??(capacity?'cards':'list');check(['list','cards'].includes(layout));
  const display={kind:'layout',layout,queryId:queries[0].id};
  if(view)display.view=view;
  const bars=plan.count&&/(?:横向|水平)?(?:条形图|条状图)|horizontal bar chart|bar graph/iu.test(text)&&!/(?:散点|折线|堆叠|分段|多系列|stacked|grouped bar)/iu.test(text);
  if(bars)display.bars=true;
  if(plan.plot)display.plot=bindPlot(plan,capacity);
  if(plan.interaction&&!bars&&!display.plot){
    check(records[0].read.length===1,'A custom view requires one well-defined reader');
    const fields=records[0].fields.map((f,i)=>({label:f.label,kind:f.kind,id:`f${i+1}`})).filter(f=>!/credential|password|secret|passcode|密码|口令/iu.test(f.label));
    if(plan.count)fields.push({id:'relatedCount',kind:'integer',label:zh?`${plan.count}数量`:`${plan.count} count`});
    if(capacity)for(const [id,cn,en] of [['used','已用','Used'],['remaining','剩余','Remaining'],['limit','上限','Limit']])fields.push({id,label:zh?cn:en,kind:'integer'});
    check(fields.length>0);
    display.visualPlan={fields,states:[],record:names[0],roleId:roleIds(records[0].read)[0]};
  }
  if(capacity)display.capacity=capacity;
  if(plan.count){const child=queries[names.indexOf(plan.count)];check(child&&child!==queries[0]);Object.assign(display,{kind:'count',child:child.id});}
  if(plan.order){check(plan.count&&['asc','desc'].includes(plan.order));display.order=plan.order;}
  check(typeof plan.summary==='string'&&plan.summary.trim()&&!plan.summary.includes('\0'));
  return {draft:{schema:'aisep-rdl-space-draft/1',title:label(plan.title),summary:plan.summary.trim(),domain:'workspace',inputText:text,
    sources:[{id:'source.user.1',kind:'user_stated',text}],clauses:splitInputClauses(text).map(({text})=>({text,kind:'behavior',targetStage:'behavior'})),
    roles,entities,queries,actions,scenarios,holes:[]},meta:{display,...(display.visualPlan?{interaction:plan.interaction}:{}),workspace:{parent:names[0],children:names.slice(1),...(emptyOnly?{removeWhenEmpty:true}:{}),start:records[0].add.label,fields:records[0].fields.map(f=>f.label),...(capacity?{capacity,corrected}:{})}}};
}
