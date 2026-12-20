import {validWorkOrder,workRoles} from '../requirements/space/work-order.mjs';
import {interaction,at,flag,pathOf} from './interaction-kit.mjs';
import {input,col,compare,read,when,update,insert,int,str,requireShape} from './process-kit.mjs';
const eq=(a,b)=>compare('eq',a,b),not=x=>({not:x}),plus=(a,b)=>({add:[a,b]}),minus=(a,b)=>({sub:[a,b]}),and=(...args)=>({and:args}),or=(...args)=>({or:args});
const zero=int(0),positive=v=>compare('gt',v,zero),present=v=>({nonBlank:v}),le=(a,b)=>compare('lte',a,b);
const fresh=(table,key)=>and(present(key),not({hasKey:at(table,key)}));
const each=(field,as)=>({from:{field:pathOf(field)},as}),value=(as,fieldId)=>({get:{record:{var:as},fieldId}});
const map=(field,as,fields)=>({fieldId:pathOf(field),expr:{map:{...each(field,as),value:{update:{record:{var:as},fields}}}}});
export function workOrderDraft(text,{title,...design}){
 const p={approval:false,...design};requireShape(validWorkOrder(p));
 const {tr,id,list,command,roles,finish}=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
  `${p.stages.join(' → ')}。${p.part}领用时扣库存，取走前需结清，取消时退库并退款。`:
  `${p.stages.join(' → ')}. Issue stock per line, collect after settlement. Cancel to restore stock and refund payments.`);
 const crew=workRoles(p),all=[...new Set(crew)],[desk,worker,cashier]=crew;
 roles.splice(0,1,...all.map(id=>({id,name:[p.owner,p.worker,p.cashier][crew.indexOf(id)]})));
 const t=(k,a,b)=>col(k,tr(a,b)),n=(k,a,b)=>col(k,tr(a,b),'integer');
 const name=t('name','名称','Name'),amount=n('amount','金额（分）','Amount in cents'),order=t('order','工单','Order'),event=t('event','流水','Event');
 const item=col('asset',p.asset),problem=col('issue',p.issue),customer=t('customer','客户','Customer'),price=n('price','单价（分）','Unit cents'),stock=n('stock','库存','Stock');
 const part=col('part',p.part),units=n('units','数量','Quantity'),line=t('line','明细编号','Line ID'),actor={actorId:true},by=t('actor','经办人','Operator');
 list('rows',tr('工单','Jobs'),[customer,item,problem,t('status','状态','Status'),t('decision','确认','Confirmation'),n('total','金额（分）','Total cents'),n('paid','已付（分）','Paid cents')],all);
 list('parts',p.part,[name,stock,price],all);
 list('lines',tr('明细','Lines'),[order,name,part,units,amount,col('returned',tr('已退回','Returned'),'bool'),by],all);
 list('payments',tr('收款和退款','Payments'),[order,amount,by],all);
 function def(op,label,role,extra,build){
  const v=k=>input(op,k),key=v('id'),row=at('rows',key),get=k=>read(row,k),stage=s=>eq(get('status'),str(s));
  const change=values=>update(row,values),valid=(...terms)=>when({hasKey:row},and(...terms)),editable=or(stage('open'),stage('working'));
  const released=not(eq(get('decision'),str('pending'))),unlocked=or(editable,stage('ready'));
  const [guards,changes]=build({v,key,get,change,valid,stage,editable,released,unlocked});
  command(op,label,[id,...extra],guards,changes,[role]);
 }
 def('register',tr('开单','Register job'),desk,[customer,item,problem],({v,key})=>[
  [fresh('rows',key),present(v('customer')),present(v('asset')),present(v('issue'))],
  [insert(pathOf('rows'),{id:key,customer:v('customer'),asset:v('asset'),issue:v('issue'),status:str('open'),decision:str(p.approval?'pending':'exempt'),total:zero,paid:zero})]]);
 def('stock',tr('新增','Add ')+p.part,worker,[name,stock,price],({v,key})=>[
  [fresh('parts',key),present(v('name')),le(zero,v('stock')),positive(v('price')),not({some:{...each('parts','p'),where:eq(value('p','name'),v('name'))}})],
  [insert(pathOf('parts'),{id:key,name:v('name'),stock:v('stock'),price:v('price')})]]);
 if(p.approval)def('accept',tr('客户已确认','Customer confirmed'),desk,[],({valid,stage,get,change})=>[
  [valid(stage('open'),eq(get('decision'),str('pending')))],
  [change({decision:str('approved'),status:{if:[positive(get('total')),str('working'),str('open')]}})]]);
 // Keep a pending diagnosis distinct from ordinary service even when called outside the form.
 if(p.approval)def('inspect',tr('登记检测工时','Record inspection'),worker,[line,amount],({v,key,change,get,valid,stage})=>{
  const fee=v('amount');return [[fresh('lines',v('line')),positive(fee),valid(stage('open'),eq(get('decision'),str('pending')))],
   [change({total:plus(get('total'),fee)}),insert(pathOf('lines'),{id:v('line'),order:key,name:str(tr('检测工时','Inspection')),part:str(''),units:zero,amount:fee,returned:flag(false),actor})]];
 });
 for(const op of ['labor','issue']){
  const issue=op==='issue';def(op,issue?tr('领用','Issue ')+p.part:tr('添加','Add ')+p.labor,worker,issue?[line,part,units]:[line,name,amount],({v,key,change,get,valid,editable,released})=>{
   const ref=at('parts',v('part')),batch=k=>read(ref,k),qty=v('units');const amount=issue?{mul:[qty,batch('price')]}:v('amount');
   const guards=[fresh('lines',v('line')),valid(editable,...(issue||p.approval?[released]:[])),...(issue?[positive(qty),when({hasKey:ref},le(qty,batch('stock')))]:[present(v('name')),positive(amount)])];
   const entries={id:v('line'),order:key,name:issue?batch('name'):v('name'),part:issue?v('part'):str(''),units:issue?qty:zero,amount,returned:flag(false),actor};
   return [guards,[change({status:{if:[released,str('working'),str('open')]},total:plus(get('total'),amount)}),insert(pathOf('lines'),entries),...(issue?[update(ref,{stock:minus(batch('stock'),qty)})]:[])]];
  });
 }
 def('return',tr('退回','Return ')+p.part,worker,[line],({v,key,change,get,valid,editable})=>{
  const detail=at('lines',v('line')),d=k=>read(detail,k),ref=at('parts',d('part')),total=minus(get('total'),d('amount'));
  return [[valid(editable,when({hasKey:detail},and(eq(d('order'),key),not(d('returned')),{hasKey:ref},le(get('paid'),total))))],
   [update(ref,{stock:plus(read(ref,'stock'),d('units'))}),update(detail,{returned:flag(true)}),change({total,status:{if:[positive(total),str('working'),str('open')]}})]];
 });
 def('finish',p.stages[2],worker,[],({valid,stage,change,get,released})=>[[valid(stage('working'),positive(get('total')),released)],[change({status:str('ready')})]]);
 def('pay',tr('收款','Take payment'),cashier,[event,amount],({v,key,valid,unlocked,get,change})=>{
  const paid=plus(get('paid'),v('amount'));return [[fresh('payments',v('event')),positive(v('amount')),valid(unlocked,le(paid,get('total')))],
    [change({paid}),insert(pathOf('payments'),{id:v('event'),order:key,amount:v('amount'),actor})]];
 });
 def('deliver',p.stages[3],cashier,[],({valid,stage,get,change})=>[[valid(stage('ready'),eq(get('total'),get('paid')))],[change({status:str('closed')})]]);
 def('cancel',tr('取消并退回','Cancel and refund'),desk,[event],({key,get,change,valid,unlocked,v})=>{
  const l=k=>value('l',k),active=and(eq(l('order'),key),not(l('returned')),present(l('part')));
  const matches={filter:{...each('lines','l'),where:and(active,eq(l('part'),value('p','id')))}};
  const qty={sum:{map:{from:matches,as:'used',value:value('used','units')}}};
  const refund=insert(pathOf('payments'),{id:v('event'),order:key,amount:minus(zero,get('paid')),actor});
  return [[valid(unlocked),fresh('payments',v('event'))],[change({status:str('cancelled'),paid:zero}),
   map('parts','p',{stock:plus(value('p','stock'),qty)}),map('lines','l',{returned:{or:[l('returned'),active]}}),
   {fieldId:refund.fieldId,expr:{if:[positive(get('paid')),refund.expr,{field:refund.fieldId}]}}]];
 });
 const result=finish('orders'),steps=[];let number=0;
 const step=(op,role,payload,ok=true)=>steps.push({id:'step.work.w'+(++number),actorId:'actor.'+role.slice(5),actorRoles:[role],actionId:'action.interaction.'+op,
  input:Object.fromEntries(Object.entries(payload).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 const start=()=>{step('register',desk,{id:'1',asset:'A',issue:'B',customer:'C'});step('stock',worker,{id:'P',name:'A',price:100,stock:1});};
 const issue={id:'1',part:'P',units:1,line:'L'};start();if(p.approval){step('issue',worker,issue,false);step('accept',desk,{id:'1'});}
 step('issue',worker,issue);step('finish',worker,{id:'1'});step('pay',cashier,{id:'1',event:'E',amount:100});step('deliver',cashier,{id:'1'});
 result.draft.scenarios=[{id:'scenario.work.issue',name:tr('库存与结清','Issue through settlement'),steps:steps.splice(0)}];
 start();if(p.approval)step('accept',desk,{id:'1'});step('issue',worker,issue);step('issue',worker,{...issue,line:'L2'},false);step('cancel',desk,{id:'1',event:'R'});step('cancel',desk,{id:'1',event:'R2'},false);
 result.draft.scenarios.push({id:'scenario.work.cancel',name:tr('不足不扣、取消退库','Shortage and cancellation'),steps:steps.splice(0)});
 if(p.approval){
  start();step('labor',worker,{id:'1',line:'W',name:'A',amount:25},false);
  step('inspect',worker,{id:'1',line:'W',amount:25});step('finish',worker,{id:'1'},false);step('accept',desk,{id:'1'});
  step('finish',worker,{id:'1'});step('pay',cashier,{id:'1',event:'E',amount:25});
  result.draft.scenarios.push({id:'scenario.work.inspection',name:tr('确认前仅限检测','Inspection only before confirmation'),steps});
 }return result;
}
