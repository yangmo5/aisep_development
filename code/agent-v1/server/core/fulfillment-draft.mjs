import {gradingDraft} from './grading-draft.mjs';
import {interaction,at,pathOf} from './interaction-kit.mjs';
import {compare,col,input,int,insert,read,requireShape,str,update,when} from './process-kit.mjs';
import {validInputOrder,validFulfillment,fulfillmentRole,materialId,productId} from '../requirements/space/fulfillment.mjs';
const eq=(x,y)=>compare('eq',x,y),le=(x,y)=>compare('lte',x,y),add=(x,y)=>({add:[x,y]}),sub=(x,y)=>({sub:[x,y]}),mul=(x,y)=>({mul:[x,y]});
const and=(...xs)=>({and:xs}),zero=int(0),positive=x=>compare('gt',x,zero),present=x=>({nonBlank:x}),absent=x=>({not:{hasKey:x}});
const unique=items=>[...new Set(items)];
function recipeQuantity(p,chosen,units,column){
  let required=zero;
  for(const [i,product] of p.products.entries()){
   let rate=zero;for(const part of product.recipe){const j=p.materials.findIndex(v=>v.name===part.name);
    rate={if:[eq(column('id'),str(materialId(j))),int(part.units),rate]};}
   required={if:[eq(chosen,str(productId(i))),mul(units,rate),required]};
  }
  return required;
}
export function fulfillmentDraft(text,{title,...design}){
 if(design.mode==='grading')return gradingDraft(text,{title,...design});
 if(design.mode==='inputs')return madeToOrder(text,title,{thresholds:false,...design});
 const p={sortDue:false,receipts:false,...design};requireShape(validFulfillment(p),'Invalid catalog or duties');
 const ctx=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
  `确认订单时${p.reserve?'预占':'扣减'}库存，发货后${p.partial?'可分次收款':'一次收清'}。开工一次扣足所有原料，完工才入库。`:
  `Confirmation ${p.reserve?'reserves':'issues'} stock. ${p.partial?'Partial receipts allowed':'Full payment required'} after dispatch. Consume all inputs at batch start and add stock on completion.`);
 const {id,list,roles,command,tr,finish}=ctx;
 const [desk,work,owner]=p.roles.map(s=>fulfillmentRole(p.roles.indexOf(s))),everyone=unique([desk,work,owner]);
 roles.splice(0,1,...everyone.map(id=>({id,name:p.roles.find((_,i)=>fulfillmentRole(i)===id)})));
 const sales=unique([desk,owner]),makers=unique([work,owner]);
 const t=(k,a,b)=>col(k,tr(a,b)),n=(k,a,b)=>col(k,tr(a,b),'integer');
 const name=t('name','名称','Name'),unit=t('unit','单位','Unit'),stock=n('stock','余量','Balance'),price=n('price','单价','Unit price');
 const product=t('product','成品','Product'),qty=n('quantity','数量','Quantity'),customer=t('customer','客户','Customer'),status=t('status','状态','Status');
 const amount=n('amount','本次收款','Receipt amount'),event=t('event','流水号','Entry'),stamp=n('at','时间','Time');
 list('rows',tr('成品库存','Products'),[name,unit,price,n('free','可用','Available'),n('held','预占','Reserved')],everyone);
 list('materials',tr('原料','Materials'),[name,unit,stock],makers);
 list('orders',tr('销售单','Orders'),[customer,product,qty,status,n('total','订单金额','Total'),n('received','已收','Received')],sales);
 list('batches',tr('生产批次','Production'),[product,qty,status],makers);
 list('payments',tr('收款流水','Receipts'),[t('order','订单','Order'),amount,stamp,t('actor','经办人','Recorded by')],sales);
 function scope(op,source='orders'){
  const a=k=>input(op,k),key=a('id'),row=at(source,key),readRow=k=>read(row,k),productId=readRow('product');
  const item=at('rows',productId),have=k=>read(item,k),units=readRow('quantity');
  const guard=(state,...args)=>when({hasKey:row},and(eq(readRow('status'),str(state)),...args));
  const set=state=>update(row,{status:str(state)});
  return {a,key,row,readRow,productId,item,have,units,guard,set};
 }
 for(const sale of [true,false]){
  const op=sale?'order':'batch',source=sale?'orders':'batches',{a,key,row}=scope(op,source),item=at('rows',a('product'));
  const base={id:key,product:a('product'),quantity:a('quantity'),status:str('draft')};
  command(op,sale?tr('建销售单','New order'):tr('建生产批次','Plan a batch'),[id,product,qty,...(sale?[customer]:[])],
   [present(key),absent(row),positive(a('quantity')),{hasKey:item},...(sale?[present(a('customer'))]:[])],
   [insert(pathOf(source),sale?{...base,customer:a('customer'),total:zero,received:zero}:base)],sale?sales:makers);
 }
 {
  const {row,item,units,have,guard}=scope('confirm');
  command('confirm',tr('确认订单','Confirm order'),[id],[guard('draft',le(units,have('free')))],
   [update(row,{status:str('confirmed'),total:mul(units,have('price'))}),update(item,{free:sub(have('free'),units),...(p.reserve?{held:add(have('held'),units)}:{})})],sales);
 }
 for(const op of (p.cancel?['ship','cancel']:['ship'])){
  const {item,units,have,guard,set}=scope(op),cancel=op==='cancel',patch={};
  if(p.reserve)patch.held=sub(have('held'),units);if(cancel)patch.free=add(have('free'),units);
  command(op,cancel?tr('取消并退回库存','Cancel and return units'):tr('发货','Dispatch'),[id],
   [guard('confirmed',...(p.reserve?[le(units,have('held'))]:[]))],[set(cancel?'cancelled':'shipped'),...(Object.keys(patch).length?[update(item,patch)]:[])],sales);
 }
 {
  const {a,key,row,readRow,guard}=scope('pay'),received=add(readRow('received'),a('amount')),total=readRow('total');
  command('pay',tr('登记收款','Record payment'),[id,amount,event,stamp],[positive(a('amount')),present(a('event')),absent(at('payments',a('event'))),
   guard('shipped',p.partial?le(received,total):eq(received,total))],
   [update(row,{received,status:{if:[eq(received,total),str('paid'),str('shipped')]}}),insert(pathOf('payments'),{id:a('event'),order:key,amount:a('amount'),at:a('at'),actor:{actorId:true}})],sales);
 }
 {
  // All components share one stock query and one atomic update. The product is
  // selected by ID, never by display name, and its recipe cannot change mid-run.
  const {guard,set,productId:chosen,units}=scope('start','batches');
  const column=k=>({get:{record:{var:'material'},fieldId:k}}),balance=column('stock');
  const required=recipeQuantity(p,chosen,units,column);
  const fieldId=pathOf('materials'),scopeRows={from:{field:fieldId},as:'material'};
  command('start',tr('确认生产并扣料','Start and consume materials'),[id],[guard('draft',{every:{...scopeRows,where:le(required,balance)}})],
   [set('working'),{fieldId,expr:{map:{...scopeRows,value:{update:{record:{var:'material'},fields:{stock:sub(balance,required)}}}}}}],makers);
 }
 {
  const {item,have,guard,set,units}=scope('finish','batches');
  command('finish',tr('质检入库','Finish and receive stock'),[id],[guard('working')],[set('done'),update(item,{free:add(have('free'),units)})],makers);
 }
 const result=finish('Inventory'),fields=result.draft.entities[0].fields;
 fields[0].default=p.products.map(({name,unit,price,stock},i)=>({id:productId(i),name,unit,price,free:stock,held:0}));
 fields[1].default=p.materials.map(({name,unit,stock},i)=>({id:materialId(i),name,unit,stock}));
 let steps=[],sequence=0;
 function step(op,role,values,ok=true){steps.push({id:'step.fulfillment.t'+(++sequence),actorRoles:[role],actorId:'actor.'+role.slice(5),actionId:'action.interaction.'+op,
  input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});}
 const item=p.products[0],partCount=part=>p.materials.find(v=>v.name===part.name).stock,possible=item.recipe.every(part=>partCount(part)>=part.units);
 step('order',desk,{id:'A',customer:'A',product:'P1',quantity:1});step('batch',work,{id:'B',product:'P1',quantity:1});step('start',work,{id:'B'},possible);
 if(possible)step('finish',work,{id:'B'});
 const canShip=possible||item.stock>0;step('confirm',desk,{id:'A'},canShip);
 if(canShip){step('ship',desk,{id:'A'});step('pay',desk,{id:'A',amount:item.price,event:'R',at:1});step('pay',desk,{id:'A',amount:1,event:'S',at:2},false);}
 result.draft.scenarios=[{id:'scenario.fulfillment.flow',name:tr('扣料、入库和订单结算','Production through collection'),steps}];
 steps=[];step('batch',work,{id:'L',product:'P1',quantity:1});step('finish',work,{id:'L'},false);
 if(possible){step('start',work,{id:'L'});step('finish',work,{id:'L'});step('finish',work,{id:'L'},false);}
 if(p.cancel&&canShip){step('order',desk,{id:'C',customer:'C',product:'P1',quantity:1});step('confirm',desk,{id:'C'});step('cancel',desk,{id:'C'});}
 result.draft.scenarios.push({id:'scenario.fulfillment.reverse',name:tr('拒绝重复入库，核对库存','Reject duplicate stock movements'),steps});
 return result;
}

function madeToOrder(text,title,p){
 requireShape(validInputOrder(p),'Check the bill of materials and responsible roles.');
 const {id,tr,list,command,roles,finish}=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
   '确认时按整单预留原料，缺料时列出缺口。开工才扣料，完成后签收结清。':
   'Reserve all inputs together or report shortages. Consume at start. Confirm delivery before collecting the balance.');
 const [sales,production]=p.roles.map(v=>fulfillmentRole(p.roles.indexOf(v))),both=unique([sales,production]);
 roles.splice(0,1,...both.map(id=>({id,name:p.roles.find((_,i)=>fulfillmentRole(i)===id)})));
 const n=(k,a,b)=>col(k,tr(a,b),'integer'),t=(k,a,b)=>col(k,tr(a,b)),choose=(ifTrue,yes,no)=>({if:[ifTrue,yes,no]});
 const customer=t('customer','客户','Customer'),qty=n('quantity','数量','Quantity'),product=t('product','成品','Product'),day=n('day','交期','Due date');
 const note=t('note','备注','Notes'),deposit=n('deposit','定金','Deposit'),amount=n('amount','金额','Amount'),supplier=t('supplier','供应商','Supplier');
 const status=t('status','状态','Status'),event=t('event','流水号','Entry'),time=n('at','时间','Time');
 list('rows',tr('按单生产','Production orders'),[customer,qty,product,day,note,status,n('total','订单金额','Total'),n('received','已收','Received')],both);
 list('materials',tr('原料库存','Material stock'),[t('name','名称','Name'),t('unit','单位','Unit'),n('stock','在库','On hand'),n('held','已预留','Held'),n('minimum','下限','Minimum')],both);
 list('events',tr('业务流水','Event ledger'),[t('record','编号','Reference'),t('op','办理动作','Action'),t('actor','经办人','Actor'),time,qty,amount,note],both);
 function register(op,name,fields,allowed,build){
   const v=k=>input(op,k),key=v('id'),row=at('rows',key),r=k=>read(row,k),is=name=>eq(r('status'),str(name));
   const set=(state,values={})=>update(row,{status:typeof state==='string'?str(state):state,...values});
   const valid=(...args)=>when({hasKey:row},and(...args));
   const {guard,effects,details={}}=build({v,key,row,r,is,set,valid});
   const record=insert(pathOf('events'),{id:v('event'),record:key,op:str(op),actor:{actorId:true},at:v('at'),quantity:zero,amount:zero,note:str(''),...details});
   command(op,name,[id,event,time,...fields],[present(key),present(v('event')),absent(at('events',v('event'))),...guard],[...effects,record],allowed);
 }
 register('order',tr('创建订单','Create order'),[customer,product,qty,day,note,deposit],[sales],({v,key,row})=>{
   let price=zero;
   for(const [i,item]of p.products.entries())price=choose(eq(v('product'),str(productId(i))),int(item.price),price);
   const total=mul(price,v('quantity'));
   return {guard:[absent(row),present(v('customer')),positive(v('quantity')),positive(price),le(zero,v('deposit')),p.deposit?le(v('deposit'),total):eq(v('deposit'),zero)],
    effects:[insert(pathOf('rows'),{id:key,customer:v('customer'),quantity:v('quantity'),product:v('product'),day:v('day'),note:v('note'),status:str('draft'),total,received:v('deposit')})],details:{amount:v('deposit'),quantity:v('quantity')}};
 });
 const fieldId=pathOf('materials'),source={from:{field:fieldId},as:'material'},column=fieldId=>({get:{record:{var:'material'},fieldId}});
 const stock=column('stock'),held=column('held'),apply=fields=>({fieldId,expr:{map:{...source,value:{update:{record:{var:'material'},fields}}}}});
 const enough=(units,available)=>({every:{...source,where:le(units,available)}});
 register('confirm',tr('确认或重新备料','Confirm or retry reservation'),[],both,({r,valid,is,set})=>{
   const required=recipeQuantity(p,r('product'),r('quantity'),column),ok=enough(required,sub(stock,held));
   return {guard:[valid({or:[is('draft'),is('short')]})],effects:[set(choose(ok,str('reserved'),str('short'))),
     {fieldId,expr:choose(ok,apply({held:add(held,required)}).expr,{field:fieldId})}],details:{quantity:r('quantity'),note:choose(ok,str('reserved'),str('short'))}};
 });
 for(const [op,label]of [['receive',tr('采购入库','Receive purchase')],['threshold',tr('设预警下限','Set minimum')]]){
   const threshold=op==='threshold';if(threshold&&!p.thresholds)continue;
   register(op,label,threshold?[qty]:[qty,supplier],[production],({v,key})=>{
     const mat=at('materials',key),q=v('quantity');
     return {guard:[{hasKey:mat},...(threshold?[le(zero,q)]:[positive(q),present(v('supplier'))])],
      effects:[update(mat,threshold?{minimum:q}:{stock:add(read(mat,'stock'),q)})],details:{quantity:q,...(threshold?{}:{note:v('supplier')})}};
   });
 }
 register('start',tr('开始制作','Start work'),[],[production],({valid,r,is,set})=>{
   const needed=recipeQuantity(p,r('product'),r('quantity'),column);
   return {guard:[valid(is('reserved'),enough(needed,held))],effects:[set('working'),apply({held:sub(held,needed),stock:sub(stock,needed)})],details:{quantity:r('quantity')}};
 });
 if(p.cancel)register('cancel',tr('取消并释放原料','Cancel and release'),[],[sales],({valid,r,is,set})=>{
   const heldHere=recipeQuantity(p,r('product'),r('quantity'),column);
   return {guard:[valid({or:[is('short'),and(is('reserved'),enough(heldHere,held))]})],effects:[set('cancelled'),
     {fieldId,expr:choose(is('reserved'),apply({held:sub(held,heldHere)}).expr,{field:fieldId})}],details:{quantity:r('quantity')}};
 });
 register('remove',tr('删除未收款草稿','Delete unpaid draft'),[],[sales],({valid,key,r,is})=>({guard:[valid(is('draft'),eq(r('received'),zero))],
  effects:[{fieldId:pathOf('rows'),expr:{filter:{from:{field:pathOf('rows')},as:'record',where:{not:eq({get:{record:{var:'record'},fieldId:'id'}},key)}}}}]}));
 register('finish',tr('完工','Finish'),[],[production],({valid,is,set})=>({guard:[valid(is('working'))],effects:[set('ready')]}));
 register('deliver',tr('登记签收','Confirm delivery'),[],[sales],({valid,r,is,set})=>({guard:[valid(is('ready'))],effects:[set(choose(eq(r('received'),r('total')),str('paid'),str('delivered')))]}));
 register('pay',tr('收尾款','Collect balance'),[amount],[sales],({valid,r,v,is,set})=>{
   const received=add(r('received'),v('amount'));
   return {guard:[positive(v('amount')),valid(is('delivered'),le(received,r('total')))],effects:[set(choose(eq(received,r('total')),str('paid'),str('delivered')),{received})],details:{amount:v('amount')}};
 });
 const result=finish('Production'),fields=result.draft.entities[0].fields;
 fields[1].default=p.materials.map((m,i)=>({id:materialId(i),...m,held:0,minimum:0}));
 const productPlan=p.products[0],canMake=productPlan.recipe.every(part=>p.materials.find(m=>m.name===part.name).stock>=part.units);
 let steps=[],sequence=0;
 const step=(op,role,body={},ok=true)=>{
  const i=++sequence;steps.push({id:'step.inputOrder.o'+i,actorRoles:[role],actorId:'actor.'+role.slice(5),actionId:'action.interaction.'+op,
   input:Object.fromEntries(Object.entries({id:'A',at:100,event:'E'+i,...body}).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 };
 const sample={customer:'A',product:'P1',quantity:1,note:'',day:20010,deposit:0};
 step('order',sales,sample);step('confirm',sales);step('deliver',sales,{},false);step('start',production,{},canMake);
 if(canMake){step('finish',production);step('deliver',sales);step('pay',sales,{amount:productPlan.price+1},false);step('pay',sales,{amount:productPlan.price});}
 result.draft.scenarios=[{id:'scenario.inputOrder.flow',name:tr('按单备料和收款','Reserve and collect by order'),steps}];
 steps=[];step('receive',production,{id:'M1',quantity:0,supplier:'A'},false);step('receive',production,{id:'M1',quantity:2,supplier:'A'});
 step('order',sales,sample);step('confirm',sales);if(p.cancel)step('cancel',sales);if(p.thresholds)step('threshold',production,{id:'M1',quantity:3});
 result.draft.scenarios.push({id:'scenario.inputOrder.stock',name:tr('入库和释放预留','Receive and release'),steps});return result;
}
