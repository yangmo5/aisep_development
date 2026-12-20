import {interaction,at,choices,pathOf}from'./interaction-kit.mjs';
import {col,str,int,insert,read,requireShape,compare,update,input,when}from'./process-kit.mjs';
import {validOccupancy}from'../requirements/space/orders.mjs';
const eq=(a,b)=>compare('eq',a,b),lt=(a,b)=>compare('lt',a,b),le=(a,b)=>compare('lte',a,b),ne=(a,b)=>compare('ne',a,b);
const add=(a,b)=>({add:[a,b]}),mul=(a,b)=>({mul:[a,b]}),sub=(a,b)=>({sub:[a,b]}),and=(...args)=>({and:args}),or=(...args)=>({or:args});
const one=int(1),zero=int(0),empty=str(''),actor={actorId:true},not=v=>({not:v}),present=v=>({nonBlank:v});
const put=(name,row)=>insert(pathOf(name),row),value=fieldId=>({get:{record:{var:'item'},fieldId}});
export function occupancyDraft(text,{title,...params}){
 const p={maintenance:false,...params};requireShape(validOccupancy(p),'rental');
 const {id,list,roles,command,finish,tr}=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
 `按日期预订${p.resource}，${p.inclusive?'含首尾两天':'离开日不计费'}。${p.deposit==='credit'?'押金多退少补':'押金单独退回'}，结清后${p.turnover?'清扫':'直接可用'}。`:
 `Reserve by calendar day. ${p.inclusive?'Charge both ends.':'Departure is free.'} ${p.deposit==='credit'?'Apply the deposit once.':'Return the deposit separately.'}`);
 const allIds=['role.owner','role.manager','role.cleaner'],[owner,manager,cleaner]=p.roles.map(label=>allIds[p.roles.indexOf(label)]);
 const unique=values=>[...new Set(values)],desk=unique([owner,manager]),house=unique([cleaner,manager]),all=unique([...desk,...house]);
 roles.splice(0,1,...all.map(id=>({id,name:p.roles[allIds.indexOf(id)]})));
 const t=(k,a,b)=>col(k,tr(a,b)),n=(k,a,b)=>col(k,tr(a,b),'integer');
 const unit=col('unit',p.resource),status=t('status','状态','Status'),note=t('note','备注','Note'),stamp=n('at','时间','Time'),event=t('event','操作编号','Event'),who=t('actor','经办人','Actor');
 const start=n('start','开始日','Start day'),end=n('end','离开日','End day'),rate=n('rate','单价','Rate'),deposit=n('deposit','押金','Deposit');
 const amount=n('amount','金额','Amount'),customer=t('customer','客户','Customer'),order=t('order','订单号','Order'),extra=t('name','项目','Item'),count=n('count','数量','Quantity'),price=n('price','价格','Price');
 list('rows',tr('使用状态','Unit status'),[status,note],all);
 list('orders',tr('预订','Bookings'),[unit,customer,start,end,rate,deposit,n('total','总账','Total'),status,who],desk);
 list('extras',tr('消费','Extras'),[order,extra,count,price,who],desk);
 list('payments',tr('结算记录','Transactions'),[order,amount,n('returned','退还押金','Deposit returned'),stamp,who],desk);
 list('history',tr('房态记录','Turnover'),[unit,status,note,stamp,who],house);
 const days=(a,b)=>p.inclusive?add(sub(b,a),one):sub(b,a),before=(a,b)=>p.inclusive?le(a,b):lt(a,b);
 function ctx(op){const a=k=>input(op,k),key=a('id'),o=at('orders',key),get=k=>read(o,k),u=at('rows',get('unit')),uget=k=>read(u,k),payment=(amount,returned=zero)=>put('payments',{id:a('event'),order:key,amount,returned,at:a('at'),actor});
   const log=(state,reason=empty)=>put('history',{id:a('event'),unit:key,status:state,note:reason,at:a('at'),actor});
   const record=(label,group,fields,guards,updates)=>command(op,label,[id,event,stamp,...fields],[present(key),present(a('event')),...guards],updates,group);
   return {a,key,o,get,u,uget,payment,log,record};}
 {
  const {a,key,o,payment,record}=ctx('book'),target=at('rows',a('unit')),nights=days(a('start'),a('end'));
  const conflict={some:{from:{field:pathOf('orders')},as:'item',where:and(eq(value('unit'),a('unit')),before(value('start'),a('end')),before(a('start'),value('end')))}};
  record(tr('预订','Book'),desk,[unit,customer,start,end,rate,deposit],
   [not({hasKey:o}),present(a('customer')),choices(a('unit'),p.units),when({hasKey:target},ne(read(target,'status'),str('maintenance'))),
    lt(zero,nights),lt(zero,a('rate')),le(zero,a('deposit')),not(conflict),not({hasKey:at('payments',a('event'))})],
   [put('orders',{id:key,unit:a('unit'),customer:a('customer'),start:a('start'),end:a('end'),rate:a('rate'),deposit:a('deposit'),total:mul(nights,a('rate')),status:str('booked'),actor}),payment(a('deposit'))]);
 }
 {
  const {o,u,get,uget,record}=ctx('arrive');record(tr('办理入住','Check in'),desk,[],[when({hasKey:o},and(eq(get('status'),str('booked')),eq(uget('status'),str('free'))))],
   [update(o,{status:str('in')}),update(u,{status:str('in')})]);
 }
 {
  const {a,key,o,get,record}=ctx('extra');record(tr('记消费','Post charge'),desk,[extra,count,price],[present(a('name')),lt(zero,a('count')),le(zero,a('price')),not({hasKey:at('extras',a('event'))}),when({hasKey:o},eq(get('status'),str('in')))],
   [update(o,{total:add(get('total'),mul(a('count'),a('price')))}),put('extras',{id:a('event'),order:key,name:a('name'),count:a('count'),price:a('price'),actor})]);
 }
 {
  const {a,o,u,get,payment,record}=ctx('settle'),credit=p.deposit==='credit';
  record(tr('结清退房','Settle and check out'),desk,[amount],[not({hasKey:at('payments',a('event'))}),when({hasKey:o},and(eq(get('status'),str('in')),eq(a('amount'),credit?sub(get('total'),get('deposit')):get('total'))))],
   [update(o,{status:str('done')}),update(u,{status:str(p.turnover?'dirty':'free')}),payment(a('amount'),credit?zero:get('deposit'))]);
 }
 if(p.turnover){const {a,key,record,log}=ctx('clean'),unit=at('rows',key);record(tr('完成清扫','Clean'),house,[],[when({hasKey:unit},eq(read(unit,'status'),str('dirty'))),not({hasKey:at('history',a('event'))})],
   [update(unit,{status:str('free'),note:empty}),log(str('free'))]);}
 if(p.maintenance){const {a,key,record,log}=ctx('maintenance'),unit=at('rows',key),status=read(unit,'status'),state={if:[a('repair'),str('maintenance'),str('free')]};
  record(tr('登记或结束维修','Schedule or finish repairs'),house,[note,col('repair',tr('维修中','Under repair'),'bool')],
   [when({hasKey:unit},{if:[a('repair'),and(choices(status,['dirty','free']),present(a('note'))),eq(status,str('maintenance'))]}),not({hasKey:at('history',a('event'))})],
   [update(unit,{status:state,note:{if:[a('repair'),a('note'),empty]}}),log(state,a('note'))]);}
 const built=finish('Stay');built.draft.entities[0].fields[0].default=p.units.map(id=>({id,status:'free',note:''}));let idx=0;
 const step=(op,person,details={},ok=true)=>({id:'step.stay.s'+(++idx),actionId:'action.interaction.'+op,actorRoles:[person],actorId:'actor.'+person.slice(5),
  input:Object.fromEntries(Object.entries({id:'A',event:'P'+idx,at:idx,...details}).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 const room=p.units[0],booking={unit:room,customer:'X',start:100,end:102,rate:100,deposit:50};
 const total=(p.inclusive?300:200)+20-(p.deposit==='credit'?50:0);
 const steps=[step('book',owner,booking),step('book',owner,{...booking,id:'B',start:101},false),step('arrive',owner),step('extra',owner,{name:'Y',count:2,price:10}),step('settle',owner,{amount:total-1},false),step('settle',owner,{amount:total})];
 if(p.turnover)steps.push(step('clean',cleaner,{id:room}));built.draft.scenarios=[{id:'scenario.rental.invoice',name:tr('订房、消费和结清','Stay, charges and payment'),steps}];
 if(p.maintenance)built.draft.scenarios.push({id:'scenario.rental.maintenance',name:tr('维修中不能新增预订','No new booking while under repair'),steps:[step('maintenance',cleaner,{id:room,repair:true,note:'X'}),step('book',owner,booking,false),step('maintenance',cleaner,{id:room,repair:false,note:''}),step('book',owner,booking)]});
 return built;
}
