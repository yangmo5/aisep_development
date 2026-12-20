import {interaction,at,pathOf,between} from './interaction-kit.mjs';
import {requireShape,compare,col,input,int,str,insert,update,read,when} from './process-kit.mjs';
import {validGrading,fulfillmentRole} from '../requirements/space/fulfillment.mjs';
const op=name=>(a,b)=>({[name]:[a,b]}),add=op('add'),mul=op('mul'),sub=op('sub'),zero=int(0),eq=(a,b)=>compare('eq',a,b),le=(a,b)=>compare('lte',a,b),gt=(a,b)=>compare('gt',a,b);
const valid=(ref,...checks)=>when({hasKey:ref},checks.length===1?checks[0]:{and:checks});
const fresh=(list,key)=>({not:{hasKey:at(list,key)}}),required=x=>({nonBlank:x});
const values=(keys,get)=>Object.fromEntries(keys.map(k=>[k,get(k)]));
const lookup=op=>k=>input(op,k);
export function gradingDraft(text,design){
 const {title,...p}=design;requireShape(validGrading(p));
 const ctx=interaction(text,design,/\p{Script=Han}/u.test(text)?`按批次记录净重，分级损耗不超过 ${p.loss}%。出库时计价扣库存，${p.partial?'可分次':'一次'}收款。`:`Net weight by batch. Limit grading loss to ${p.loss}%. Deduct stock on sale. ${p.partial?'Partial':'Full'} receipts.`);
 const {id,list,command,roles,tr,finish}=ctx;
 const [front,sort,cash]=p.roles.map(name=>fulfillmentRole(p.roles.indexOf(name))),all=[...new Set([front,sort,cash])];
 roles.splice(0,1,...all.map(id=>({id,name:p.roles.find((_,i)=>fulfillmentRole(i)===id)})));
 const n=(k,zh,en)=>col(k,tr(zh,en),'integer'),q=p.grades.map((_,i)=>'q'+(i+1)),prices=p.grades.map((_,i)=>'p'+(i+1));
 const amounts=q.map((k,i)=>col(k,p.grades[i]+' · '+p.unit,'integer')),rates=prices.map((k,i)=>col(k,p.grades[i]+tr('单价',' rate'),'integer'));
 const header=[col('name',tr('来源','Source')),n('day','日期','Date'),n('planned','预计重量','Expected weight'),col('memo',tr('备注','Note'))];
 const scale=[n('gross','毛重','Gross'),n('tare','皮重','Tare')],lot=col('lot',tr('批号','Lot')),buyer=col('buyer',tr('买家','Buyer')),total=n('total','应收','Due'),amount=n('amount','收款','Receipt'),clock=n('at','时间','Time');
 list('rows',tr('批次库存','Lot inventory'),[...header,n('serial','序号','Number'),...scale,n('net','净重','Net'),col('status',tr('阶段','Stage')),...amounts],all);
 list('sales',tr('出库','Shipments'),[lot,buyer,...amounts,...rates,total,n('paid','已收','Received')],[cash]);
 list('payments',tr('收款记录','Payments'),[col('sale',tr('出库单','Shipment')),amount,clock],[cash]);
 const b=lookup('book');
 command('book',tr('登记批次','Register lot'),[id,...header],[fresh('rows',b('id')),required(b('name')),between(b('day'),-100000,1000000),between(b('planned'),1,10000000)],
  [insert(pathOf('rows'),{id:b('id'),...values(header.map(v=>v.id),b),serial:add(int(1),{count:{field:pathOf('rows')}}),gross:zero,tare:zero,net:zero,status:str('pending'),...values(q,()=>zero)})],[front]);
 const w=lookup('weigh'),batch=at('rows',w('id')),status=(ref,value)=>eq(read(ref,'status'),str(value));
 command('weigh',tr('称重入库','Weigh in'),[id,...scale],[valid(batch,status(batch,'pending')),between(w('gross'),1,10000000),between(w('tare'),0,10000000),gt(w('gross'),w('tare'))],
  [update(batch,{gross:w('gross'),tare:w('tare'),net:sub(w('gross'),w('tare')),status:str('weighed')})],[front]);
 const cancel=at('rows',input('cancel','id'));command('cancel',tr('取消批次','Cancel intake'),[id],[valid(cancel,status(cancel,'pending'))],[update(cancel,{status:str('cancelled')})],[front]);
 const g=lookup('grade'),record=at('rows',g('id')),net=read(record,'net'),mass=q.map(g).reduce(add);
 command('grade',tr('登记各级库存','Grade lot'),[id,...amounts],[...q.map(k=>between(g(k),0,10000000)),valid(record,status(record,'weighed'),le(mass,net),le(mul(net,int(100-p.loss)),mul(mass,int(100))))],
  [update(record,{...values(q,g),status:str('graded')})],[sort]);
 const out=lookup('ship'),origin=at('rows',out('lot')),price=q.map((k,i)=>mul(out(k),out(prices[i]))).reduce(add);
 // Keep quantity and price at two decimals. Compare by integer inequalities
 // so that only the exact rounded total is accepted, including half cents.
 const base=mul(out('total'),int(100));
 command('ship',tr('销售出库','Ship sale'),[id,lot,buyer,...amounts,...rates,total],[fresh('sales',out('id')),required(out('buyer')),
  ...q.flatMap((k,i)=>[between(out(k),0,10000000),between(out(prices[i]),0,10000000),{or:[eq(out(k),zero),gt(out(prices[i]),zero)]}]),
  valid(origin,status(origin,'graded'),...q.map(k=>le(out(k),read(origin,k)))),gt(out('total'),zero),le(base,add(price,int(50))),gt(base,sub(price,int(50)))],
  [update(origin,values(q,k=>sub(read(origin,k),out(k)))),insert(pathOf('sales'),{...values(['id','lot','buyer',...q,...prices,'total'],out),paid:zero})],[cash]);
 const payment=lookup('pay'),sale=at('sales',payment('id')),paid=add(read(sale,'paid'),payment('amount'));
 command('pay',tr('登记收款','Post receipt'),[id,col('event',tr('流水号','Receipt ID')),amount,clock],[fresh('payments',payment('event')),gt(payment('amount'),zero),valid(sale,(p.partial?le:eq)(paid,read(sale,'total')))],
  [update(sale,{paid}),insert(pathOf('payments'),{id:payment('event'),sale:payment('id'),amount:payment('amount'),at:payment('at')})],[cash]);
 const result=finish('grading'),steps=[];
 const step=(op,role,values,ok=true)=>steps.push({id:'step.grading.s'+(steps.length+1),actorRoles:[role],actionId:'action.interaction.'+op,
  input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 step('book',front,{id:'b',name:'N',planned:100,day:20000,memo:''});step('weigh',front,{id:'b',gross:120,tare:20});step('grade',sort,{id:'b',...values(q,()=>0),q1:100});
 const order={id:'s',lot:'b',buyer:'B',...values(q,()=>0),...values(prices,()=>0),q1:100,p1:100,total:100};step('ship',cash,order);step('ship',cash,{...order,id:'x'},false);
 step('pay',cash,{id:'s',event:'p',amount:40,at:1},p.partial);step('pay',cash,{id:'s',event:'p2',amount:p.partial?60:100,at:2});
 result.draft.scenarios=[{id:'scenario.grading.flow',name:tr('按批分级，校验余量与应收','Grade and check stock and payments'),steps}];return result;
}
