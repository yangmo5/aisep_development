import {interaction,at,choices,pathOf} from './interaction-kit.mjs';
import {input,col,requireShape,compare,read,int,str,when,insert,update}from'./process-kit.mjs';
import {validServiceOrders}from'../requirements/space/orders.mjs';
const eq=(a,b)=>compare('eq',a,b),le=(a,b)=>compare('lte',a,b),lt=(a,b)=>compare('lt',a,b);
const plus=(a,b)=>({add:[a,b]}),minus=(a,b)=>({sub:[a,b]}),and=(...args)=>({and:args}),or=(...args)=>({or:args});
const present=x=>({nonBlank:x}),not=x=>({not:x}),has=(k,v)=>({hasKey:at(k,v)}),newRow=(k,data)=>insert(pathOf(k),data);
const zero=int(0),empty=str(''),actor={actorId:true},num=(id,text)=>col(id,text,'integer');
const column=(fieldId,id='detail')=>({get:{record:{var:id},fieldId}});
export function serviceOrdersDraft(text,{title,...params}){
 const plan={express:0,discount:false,...params};requireShape(validServiceOrders(plan),'order terms');
 const final=plan.stages.length-1;
 const summary=/\p{Script=Han}/u.test(text)?`${plan.perItem?'逐件':'整单'}处理。${plan.stages.join(' → ')}。所有项目完成，抵扣一次定金后一次结清。`:
  `${plan.perItem?'Each item':'Whole order'} · ${plan.stages.join(' → ')}. Collect the exact remaining balance once everything is ready.`;
 const {tr,id,roles,list,command,finish}=interaction(text,{title,...plan},summary);
 const crew=plan.roles.map((name,i)=>['role.owner','role.worker','role.cashier','role.manager'][plan.roles.indexOf(name)]);
 const [desk,worker,cashier,manager]=crew,all=[...new Set(crew)],money=[...new Set([desk,cashier,manager])];
 roles.splice(0,1,...all.map(id=>({id,name:plan.roles[crew.indexOf(id)]})));
 const t=(k,a,b)=>col(k,tr(a,b)),n=(k,a,b)=>num(k,tr(a,b));
 const day=t('day','营业日期','Business day'),order=t('order','订单号','Order'),stage=n('stage','步骤','Stage'),who=t('actor','经办人','Operator'),stamp=n('at','操作时间','Time');
 const client=col('customer',plan.customer),item=col('item',plan.item),service=col('service',plan.service),price=n('price','价格','Price');
 const deposit=n('deposit','预收','Deposit'),method=t('method','收款方式','Method'),amount=n('amount','金额','Amount'),fee=n('fee','加急费','Priority fee'),discount=n('discount','减免','Discount');
 const line=t('line','明细编号','Line'),reason=t('reason','原因','Reason'),event=t('event','流水号','Entry');
 list('rows',tr('服务单','Orders'),[day,client,n('total','合计','Total'),deposit,method,fee,t('status','状态','Status'),t('end','结账日','Settled on'),discount,reason,amount,who],all);
 list('lines',tr('服务明细','Order lines'),[order,item,service,price,stage,who],all);
 list('payments',tr('收支流水','Receipts'),[day,order,method,amount,who,stamp,t('kind','类型','Type')],money);
 list('trail',tr('进度记录','History'),[order,line,stage,reason,who,stamp],all);
 if(plan.lock)list('closed',tr('已关账','Closed days'),[who,stamp],money);
 const context=op=>{
   const a=k=>input(op,k),ref=at('rows',a('id')),get=k=>read(ref,k);
   const ok=guard=>when(has('rows',a('id')),and(eq(get('status'),str('open')),guard));
   const entries={filter:{from:{field:pathOf('lines')},as:'detail',where:eq(column('order'),a('id'))}};
   const open=plan.lock?[not(has('closed',a('day')))]:[];
   const tender=plan.methods.length?choices(a('method'),plan.methods):eq(a('method'),empty);
   const post=(value,channel=a('method'))=>newRow('payments',{id:a('event'),day:a('day'),order:a('id'),method:channel,amount:value,actor,at:a('at'),kind:str(op)});
   const checks=[present(a('id')),present(a('event')),not(has('payments',a('event'))),present(a('day')),...open];
   return {a,ref,get,ok,entries,tender,post,checks};
 };
 {
   const a=k=>input('line',k);
   command('line',tr('录入服务项目','Enter a service'),[id,order,item,service,price],
     [present(a('id')),present(a('order')),present(a('item')),present(a('service')),not(has('lines',a('id'))),not(has('rows',a('order'))),le(int(plan.zero?0:1),a('price'))],
     [newRow('lines',{id:a('id'),order:a('order'),item:a('item'),service:a('service'),price:a('price'),stage:zero,actor})],[desk]);
 }
 {
   const {a,entries,tender,post,checks}=context('register');const total=plus({sum:{map:{from:entries,as:'detail',value:column('price')}}},a('fee'));
   command('register',tr('接单并登记预收','Register with deposit'),[id,event,stamp,day,client,deposit,method,fee],
     [...checks,not(has('rows',a('id'))),present(a('customer')),lt(zero,{count:entries}),le(zero,a('deposit')),le(a('deposit'),total),tender,or(eq(a('fee'),zero),eq(a('fee'),int(plan.express)))],
     [newRow('rows',{id:a('id'),day:a('day'),customer:a('customer'),total,deposit:a('deposit'),method:a('method'),fee:a('fee'),status:str('open'),end:empty,discount:zero,amount:zero,reason:empty,actor}),post(a('deposit'))],[desk]);
 }
 {
   const {a,ok,entries}=context('advance');
   const selected=plan.perItem?at('lines',a('line')):null;
   const canMove=old=>{
     const forward=and(lt(old,int(final)),eq(a('stage'),plus(old,int(1))),eq(a('reason'),empty));
     return plan.rework?or(forward,and(eq(old,int(final-1)),eq(a('stage'),zero),present(a('reason')))):forward;
   };
   const permitted=plan.perItem?when(has('lines',a('line')),and(eq(read(selected,'order'),a('id')),canMove(read(selected,'stage')))):
     and(eq(a('line'),empty),{every:{from:entries,as:'detail',where:canMove(column('stage'))}});
   const patch={stage:a('stage')};
   const move=plan.perItem?update(selected,patch):{fieldId:pathOf('lines'),expr:{map:{from:{field:pathOf('lines')},as:'detail',value:{if:[eq(column('order'),a('id')),{update:{record:{var:'detail'},fields:patch}},{var:'detail'}]}}}};
   command('advance',tr('更新处理进度','Set progress'),[id,line,stage,reason,event,stamp],[ok(permitted),present(a('event')),not(has('trail',a('event')))],
     [move,newRow('trail',{id:a('event'),order:a('id'),line:a('line'),stage:a('stage'),reason:a('reason'),actor,at:a('at')})],[worker]);
 }
 {
   const {a,ok,entries,get,ref,tender,post,checks}=context('collect');
   const reduction=plan.discount?or(and(eq(a('discount'),zero),eq(a('reason'),empty)),and(lt(zero,a('discount')),present(a('reason')))):and(eq(a('discount'),zero),eq(a('reason'),empty));
   command('collect',tr('一次结清','Collect in full'),[id,event,stamp,day,amount,method,discount,reason],
    [...checks,tender,reduction,le(zero,a('amount')),ok(and({every:{from:entries,as:'detail',where:eq(column('stage'),int(final))}},eq(plus(a('amount'),a('discount')),minus(get('total'),get('deposit')))))],
    [update(ref,{status:str('done'),end:a('day'),amount:a('amount'),discount:a('discount'),reason:a('reason')}),post(a('amount'))],[cashier]);
 }
 if(plan.cancel){
   const {a,ok,entries,get,ref,post,checks}=context('cancel');
   command('cancel',tr('取消并退预收款','Cancel and refund deposit'),[id,event,stamp,day],[...checks,ok({every:{from:entries,as:'detail',where:eq(column('stage'),zero)}}),
     not({some:{from:{field:pathOf('trail')},as:'detail',where:eq(column('order'),a('id'))}})],
     [update(ref,{status:str('cancelled'),end:a('day')}),post(minus(zero,get('deposit')),get('method'))],[desk]);
 }
 if(plan.lock){const a=k=>input('close',k);command('close',tr('确认日结','Close day'),[id,day,event,stamp],[present(a('day')),not(has('closed',a('day')))],
     [newRow('closed',{id:a('day'),actor,at:a('at')})],[manager]);}
 const built=finish('Order');let i=0;const key=`${plan.prefix}-${plan.annual?'2026-':''}0001`,business='2026-01-06';
 function step(op,role,values,allowed=true){i++;return {id:`step.job.s${i}`,actionId:'action.interaction.'+op,actorRoles:[role],actorId:'actor.'+role.slice(5),
   input:Object.fromEntries(Object.entries(op==='line'?values:{id:key,event:'E'+i,at:100+i,...values}).map(([k,v])=>[op+'.'+k,v])),expect:allowed?{status:'allowed'}:{status:'denied',worldUnchanged:true}};}
 function first(){return [step('line',desk,{id:'L',order:key,item:'A',service:'B',price:15}),step('register',desk,{day:business,customer:'C',deposit:5,method:plan.methods[0]??'',fee:0})];}
 const payment={day:business,amount:10,method:plan.methods[0]??'',discount:0,reason:''};
 const advance=(stage,reason='')=>step('advance',worker,{line:plan.perItem?'L':'',stage,reason});
 const steps=[...first(),...plan.stages.slice(1).map((_,j)=>advance(j+1)),step('collect',cashier,payment)];
 built.draft.scenarios=[{id:'scenario.job.collect',name:tr('完成后抵扣预收金额','Apply deposit on completion'),steps}];
 const other=[...first(),step('collect',cashier,payment,false)];
 if(plan.cancel)other.push(step('cancel',desk,{day:business}));
 if(plan.lock)other.push(step('close',manager,{day:business}),step('close',manager,{day:business},false));
 built.draft.scenarios.push({id:'scenario.job.before',name:tr('未完成不能结算','Cannot settle unfinished work'),steps:other});
 return built;
}
