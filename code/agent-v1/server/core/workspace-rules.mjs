import {requireShape as check,int,input,compare,match,read,when,col,fields,update,unique} from './process-kit.mjs';
import {quantityEvidence,namesParent} from '../../ui/shared/workspace-rules.js';
import {compileExpression} from '../requirements/space/drafting/draft-schema.mjs';
import {canonicalHash} from '../requirements/identity.mjs';

const actorExpr=()=>({actorId:true});
const boolLit=value=>({literal:{type:'bool',value}});
const fieldVar=(name,fieldId)=>({get:{record:{var:name},fieldId}});
export const authorColumn=zh=>col('author',zh?'创建人':'Author');
export function forbidSelfParentExpr(op){
  return when({hasKey:match('field.work.rows0',{id:input(op,'parentId')})},
    {not:compare('eq',read(match('field.work.rows0',{id:input(op,'parentId')}),'author'),actorExpr())});
}
export function uniquePerAuthorExpr(source,op,activeFlag=null,scope='parent'){
  const whereTerms=[compare('eq',fieldVar('item','parentId'),input(op,'parentId')),compare('eq',fieldVar('item','author'),actorExpr())];
  if(scope==='workspace')whereTerms.shift();
  if(activeFlag)whereTerms.push(compare('eq',fieldVar('item',activeFlag.id),boolLit(activeFlag.initial)));
  return {not:{some:{from:{field:source},as:'item',where:whereTerms.length===1?whereTerms[0]:{and:whereTerms}}}};
}
export function workspaceNotices({zh=true,forbidSelfParent=false,uniquePerAuthor=false,store='',prefix='',activeFlag=null,uniqueScope='parent'}){
  const list=[];
  if(forbidSelfParent){
    list.push({
      status:'denied',
      condition:when({hasKey:match('field.work.rows0',{id:input(prefix,'parentId')})},
        compare('eq',read(match('field.work.rows0',{id:input(prefix,'parentId')}),'author'),actorExpr())),
      message:zh?'不能对自己创建的记录执行此操作。':'You cannot perform this action on your own record.',
    });
  }
  if(uniquePerAuthor&&store){
    list.push({
      status:'denied',
      condition:uniquePerAuthorExpr(store,prefix,activeFlag,uniqueScope).not,
      message:uniqueScope==='workspace'?(zh?'你已用完本次名额，不能在另一条记录上重复操作。':'Your limit applies across all entries.'):
        (zh?'每人对同一条记录只能操作一次。':'Each user can only perform this action once per record.'),
    });
  }
  return list;
}
export function flagActionConfig({index,source,column,on,off,allowed,ownerOnly,initial,uniqueActive,uniqueScope='parent',zh=true}){
  const idCol=col('id','ID'),list=[];
  const sequence=off?(initial?[false,true]:[true,false]):[!initial];
  for(const value of sequence){
    const key=`${value?'set':'reset'}${index}${column.id}`,keys={id:input(key,'id')},ref=match(source,keys);
    const guardNodes=[{hasKey:ref},unique(source,keys)];
    const notices=[];
    // A transition must actually change that record. Request-id replay is
    // handled by the trial session before it ever reaches this guard.
    guardNodes.push(when({and:[{hasKey:ref},unique(source,keys)]},value?{not:read(ref,column.id)}:read(ref,column.id)));
    if(off&&uniqueActive&&value===initial){
        guardNodes.push(when({and:[{hasKey:ref},unique(source,keys)]},{not:{some:{from:{field:source},as:'other',where:{and:[
          ...(uniqueScope==='workspace'?[]:[compare('eq',fieldVar('other','parentId'),read(ref,'parentId'))]),
          compare('eq',fieldVar('other','author'),actorExpr()),
          compare('ne',fieldVar('other','id'),input(key,'id')),
          compare('eq',fieldVar('other',column.id),boolLit(initial)),
        ]}}}}));
    }
    if(ownerOnly){
      guardNodes.push(when({and:[{hasKey:ref},unique(source,keys)]},compare('eq',read(ref,'author'),actorExpr())));
      notices.push({
        status:'denied',
        condition:when({and:[{hasKey:ref},unique(source,keys)]},compare('ne',read(ref,'author'),actorExpr())),
        message:zh?'只能操作自己创建的记录。':'Only the creator can update this record.',
      });
    }
    list.push({
      key,value,
      action:{id:`action.work.${key}`,entityId:`entity.work.r${index}`,name:value?on:(off??on),allowedRoles:allowed,inputFields:fields(key,[idCol]),
        guard:{and:guardNodes},...(notices.length?{notices}:{}),effects:[update(ref,{[column.id]:boolLit(value)})]},
    });
  }
  return list;
}
export function compileWorkspaceExpr(model,action,expr,targetFieldId=null){
  const index=items=>new Map(items.map(item=>[item.id,item]));
  const fieldsMap=index(model.entities.flatMap(e=>e.fields));
  const target=targetFieldId?fieldsMap.get(targetFieldId):null;
  const appendRecordTarget=target?.valueType?.kind==='list'&&target.valueType.elementType?.kind==='record'
    ?{fieldId:target.id,elementType:target.valueType.elementType}:null;
  const {ast,diagnostics}=compileExpression(expr,{fields:fieldsMap,inputs:index(action.inputFields),appendRecordTarget});
  check(ast&&!diagnostics?.length,'Invalid workspace expression');
  return ast;
}

// The model chooses the business meaning by field label. Bind labels once to
// their native slots, before any trial data exists. Never accept code here.
function field(record,name,kind){
 const i=record.fields.findIndex(f=>f.label===name&&(!kind||kind===f.kind));
 check(i>=0,'Unbound workspace field');return `f${i+1}`;
}
export function bindView(plan){
 const v=plan.view;if(v==null)return null;
 check(typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>['title','subtitle','accent','metrics','layout','groupBy','columns','density'].includes(k)));
 const record=plan.records[0],id=name=>field(record,name);
 // Decorative choices must not invalidate a working interaction. Only use
 // known palette tokens. Field references below still require exact bindings.
 const {layout=plan.layout??'cards'}=v;
 check(['list','cards'].includes(layout));
 const accent=['jade','indigo','amber','slate','rose','blue'].includes(v.accent)?v.accent:'jade';
 const density=v.density==='compact'?'compact':'regular';
 const columns=Number.isInteger(v.columns)?Math.max(1,Math.min(4,v.columns)):2;
 const metrics=[...new Set(v.metrics??[])];check(metrics.every(x=>['records','used','remaining','full'].includes(x)));
 return {layout,accent,columns,density,metrics,...(v.title?{title:id(v.title)}:{}),subtitle:[...new Set((v.subtitle??[]).map(id))],...(v.groupBy?{groupBy:id(v.groupBy)}:{})};
}
export function bindPlot(plan,cap){
 const p=plan.plot;if(!p)return null;
 check(p.mark==='point'&&Object.keys(p).every(k=>['mark','x','y','size','label'].includes(k)));
 const main=plan.records[0];
 function numeric(name){
   if(name==='$count'&&plan.count)return 'relatedCount';
   if(['$used','$remaining','$limit'].includes(name)&&cap)return name.slice(1);
   return field(main,name,'integer');
 }
 const x=numeric(p.x),y=numeric(p.y);check(x!==y);
 return {mark:p.mark,x,y,...(p.size?{size:numeric(p.size)}:{}),...(p.label?{label:field(main,p.label,'text')}:{})};
}
export function bindCapacity(text,plan){
 const raw=plan.capacity,e=quantityEvidence(text),[parent,...children]=plan.records;
 if(!raw&&!e){
   check(!/(?:累计|合计|总量|总数|分批).{0,12}(?:不得超过|不超过|不能超过|上限)|(?:不得超过|不能超过).{0,10}(?:计划|额度|容量|名额|限额)|\b(?:total|quantity|sum)\b.{0,25}\b(?:may not|cannot|must not) exceed\b/iu.test(text),'Unbound limit field');
   return {};
 }
 check(!e?.invalid&&children.length,'Unresolved quantity or grouping');
 const named=children.filter(c=>text.includes(c.name));
 const child=raw?children.find(c=>c.name===raw.child):children.length===1?children[0]:named.length===1?named[0]:null;
 check(child&&(!raw||Object.keys(raw).every(k=>['child','limit','sum','limitField','excludeFlag'].includes(k))));
 const i=plan.records.indexOf(child),rule={index:i,parent:parent.name,child:child.name};
 if(raw?.limitField){
   check(!e&&raw.limit==null&&/(?:上限|容量|限额|不得超过|不超过|不能超过|最多|名额|capacity|limit|exceed|maximum)/iu.test(text));
   rule.limitField=field(parent,raw.limitField,'integer');
 }else{
   check(e&&e.limit<=1000&&namesParent(text,parent.name),'Unverified group limit');
   const clause=text.split(/[，。；,;.!！\n]/u).find(s=>s.includes(e.raw))??'';
   check(/每|各|单|\b(?:per|each|every)\b/iu.test(clause)&&namesParent(clause,parent.name),'Unclear scope');
   check(!/字数|字长|长度|页|最多.{0,6}(?:字符|字节)|\b(?:length|pages?|bytes?)\b/iu.test(clause));
   if(named.length===1)check(named[0]===child);
   rule.limit=e.limit;
 }
 if(raw?.sum){check(/合计|总量|累计|总数|数量|分批|sum|total|quantity/iu.test(text));rule.sum=field(child,raw.sum,'integer');}
 if(raw?.excludeFlag){
   const j=child.flags?.findIndex(f=>f.label===raw.excludeFlag);
   check(j>=0&&!child.flags[j].clear&&(text.includes(child.flags[j].set)||text.includes(raw.excludeFlag)||/归还|退回|取消|退出|return|cancel|inactive|release/iu.test(text)));
   rule.excludeFlag=`flag${j+1}`;
 }
 if(/归还|已退|退回|取消后|返还|在借|未还|借出中|\b(?:returned|on loan|active only|cancelled)\b/iu.test(text))check(rule.excludeFlag,'Active-only limit needs a release flag');
 // If the request limits a quantity, counting submissions would let two
 // batches of 8 through a target of 10. Leave that choice to full analysis
 // when the answer omits the quantity binding.
 if(/合计|分批完工|\b(?:cumulative|sum of|total quantity|total amount)\b/iu.test(text)||
    /累计/u.test(text)&&/数量|金额|重量|用量|产量|总量|工时|时长|里程|用时|方量/u.test(text))check(rule.sum,'A quantity is not a row count');
 return {capacity:rule,corrected:!!e&&raw?.limit!==e.limit};
}
const get=(name,fieldId)=>({get:{record:{var:name},fieldId}});
export function capacityGuard(rule){
 const {index:i,limit,sum,limitField,excludeFlag}=rule,op=`add${i}`,parent=input(op,'parentId');
 const terms=[compare('eq',get('member','parentId'),parent)];
 if(excludeFlag)terms.push({not:get('member',excludeFlag)});
 const group={filter:{from:{field:`field.work.rows${i}`},as:'member',where:terms.length===1?terms[0]:{and:terms}}};
 const used=sum?{sum:{map:{from:group,as:'unitRow',value:get('unitRow',sum)}}}:{count:group};
 const ceiling=limitField?read(match('field.work.rows0',{id:parent}),limitField):int(limit);
 const capacity=sum?{and:[compare('gt',input(op,sum),int(0)),compare('lte',{add:[used,input(op,sum)]},ceiling)]}:compare('lt',used,ceiling);
 return limitField?when({hasKey:match('field.work.rows0',{id:parent})},capacity):capacity;
}
export function compiledGuard(model,action,rule){
 const index=items=>new Map(items.map(item=>[item.id,item]));
 const {ast}=compileExpression(capacityGuard(rule),{fields:index(model.entities.flatMap(e=>e.fields)),inputs:index(action.inputFields)});
 check(ast,'Invalid capacity binding');return ast;
}
// Only replace a constraint whose exact tree we can reproduce. Older projects
// need no local metadata to identify an existing constant limit.
export function readCapacity(model,action,rule){
 if(!action?.guard?.args||!rule)return false;
 const ast=compiledGuard(model,action,rule),hash=canonicalHash(ast);
 return action.guard.args.find(n=>canonicalHash(n)===hash);
}
// Independent expectation: one available place, then a rejected write, then
// one successful operation on a different parent with the very same name.
export function boundaryScenario(rule,parents,sample,action,zh){
 const {index:i,limitField,sum}=rule,k=`field.work.rows${i}`,op=`add${i}`,n=rule.limit??3;
 const group=structuredClone(parents);if(limitField)for(const r of group)r[limitField]=n;
 // Use a different person for the excess attempt so the rejection
 // measures group capacity even when a per-person limit is also active.
 const make=(id,owner=0,qty=1)=>({...sample,id,parentId:group[owner].id,...(sum?{[sum]:qty}:{}),
   ...(sample.author?{author:`actor.boundary.${id}`}:{})});
 const initial={'field.work.rows0':group,[k]:sum?(n>1?[make('pre',0,n-1)]:[]):Array.from({length:n-1},(_,j)=>make('pre'+j))};
 const state=structuredClone(initial);
 function attempt(id,allowed,owner=0){
  const row=make(id,owner);if(allowed)state[k].push(row);
  const input=Object.fromEntries(action.inputFields.map(f=>[f.id,row[f.id.split('.').at(-1)]]));
  return {id:`step.work.boundary${i}${id}`,actionId:action.id,input,actorRoles:[action.allowedRoles[0]],...(row.author?{actorId:row.author}:{}),expect:allowed?{status:'allowed',state:structuredClone(state)}:{status:'denied',worldUnchanged:true}};
 }
 const name=limitField?(zh?'按各自上限登记，超出不写入':'Respect each record’s own limit'):(zh?`每组上限 ${n}，满额拒绝，其他组不受影响`:`Limit ${n} per group, reject excess, keep groups independent`);
 return {id:`scenario.work.boundary${i}`,name,initial,steps:[attempt('last',true),attempt('excess',false),attempt('other',true,1)]};
}
// Read the exact generated expression, even for a restored workspace without
// chat history. Never infer capacity from a caption or from visible row count.
export function projectedCapacity(model,i){
 const action=model.actions.find(a=>a.id===`action.work.add${i}`);
 if(!action)return null;
 const visit=node=>{
  if(!node||typeof node!=='object')return;
  if(node.op==='compare'&&['lt','lte'].includes(node.operator)){
   const total=node.left.op==='arithmetic'&&node.left.operator==='add'?node.left.left:node.left;
   const list=total?.op==='sum'?total.collection.collection:total?.op==='count'?total.collection:null;
   if(list?.as==='member'){
    const rule={index:i,...(node.right.op==='literal'?{limit:node.right.value}:{limitField:node.right.fieldId})};
    if(total.op==='sum')rule.sum=total.collection.value.fieldId;
    const flag=list.predicate.args?.find(x=>x.op==='not')?.arg.fieldId;
    if(flag)rule.excludeFlag=flag;
    return rule;
   }
  }
  for(const child of Object.values(node)){const rule=visit(child);if(rule)return rule;}
 };
 const rule=visit(action.guard);
 return rule&&readCapacity(model,action,rule)?rule:null;
}
