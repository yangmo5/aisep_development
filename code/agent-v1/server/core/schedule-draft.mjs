import {validSchedule,cents,scheduleRoles} from '../requirements/space/schedule.mjs';
import {interaction,at,between,choices,pathOf} from './interaction-kit.mjs';
import {input,col,compare,read,when,insert,update,int,str,requireShape} from './process-kit.mjs';
const eq=(l,r)=>compare('eq',l,r),lt=(l,r)=>compare('lt',l,r),le=(l,r)=>compare('lte',l,r);
const not=v=>({not:v}),and=(...a)=>a.length===1?a[0]:{and:a},or=(...a)=>a.length===1?a[0]:{or:a};
const present=v=>({nonBlank:v}),zero=int(0),plus=(a,b)=>({add:[a,b]}),minus=(a,b)=>({sub:[a,b]});
const where=(table,condition)=>({from:{field:pathOf(table)},as:'other',where:condition});
const other=fieldId=>({get:{record:{var:'other'},fieldId}});
const none=(table,condition)=>not({some:where(table,condition)});
const remove=(table,key)=>({fieldId:pathOf(table),expr:{filter:where(table,not(eq(other('id'),key)))}});
const fresh=(table,key)=>and(present(key),not({hasKey:at(table,key)}));
const owner='role.owner',member='role.member',host='role.host',actor={actorId:true};
export function scheduleDraft(text,{title,...p}){
 // Reconcile explicit bounds with the extracted declaration. Never take
 // arbitrary numbers from prices, time ranges, or an unrelated cohort.
 if(p.session){
  const bounds=[...text.matchAll(/(?:人数|玩家数|名额|容量|席位|capacity|participants?)\s*(?:限制|为|是|从|between|from|[:：])?\s*(\d{1,2})\s*(?:到|至|[-~–—]|and|to)\s*(\d{1,2})(?!\d|[元点:：])/giu)];
  if(bounds.length===1)p.session={...p.session,min:+bounds[0][1],max:+bounds[0][2]};
 }
 if(p.billing&&/^(?:客户|客户姓名|customer)$/iu.test(p.detail)){
  const match=text.match(/(出发地|起点|起始地|发货地|始发地)(?:和|与|、|至|到)(目的地|终点|收货地)/u);
  requireShape(match,'A second customer is not a service field');p.detail=match[1];p.address=match[2];
 }
 requireShape(validSchedule(p),'Unsupported calendar declaration');
 const {session:s,billing:b}=p;
 if(b)p.billing={...b,materials:b.materials.map(m=>({...m,price:String(m.price)}))};
 const {id,tr,roles,list,command,finish}=interaction(text,{title,...p},/\p{Script=Han}/u.test(text)?
  `按天排期。${p.person}${p.asset?'或'+p.asset:''}时间重叠时不写入，前一项结束时可以接下一项。`:
  `Reserve time by day. Prevent conflicts on ${[p.person,p.asset].filter(Boolean).join(' or ')}. Back-to-back reservations are allowed.`);
 const policy=scheduleRoles(p);roles.splice(0,roles.length,...policy.roles);const team=roles.map(r=>r.id);
 const t=(key,cn,en)=>col(key,tr(cn,en)),n=(key,cn,en)=>col(key,tr(cn,en),'integer');
 const period=[n('day','日期','Day'),n('begin','开始分钟','Start minute'),n('end','结束分钟','End minute')];
 const status=t('status','状态','Status'),detail=col('detail',p.detail),name=t('name','名称','Name'),event=t('event','流水号','Event ID');
 const entry=(op,what,fields,guards,effects,role=owner)=>command(op,what,[id,...fields],guards,effects,[role]);
 const refs=op=>{const v=k=>input(op,k),key=v('id'),ref=at('rows',key),get=k=>read(ref,k),valid=(...checks)=>when({hasKey:ref},and(...checks)),stage=k=>eq(get('status'),str(k));return {v,key,ref,get,valid,stage};};
 const data=(fields,v)=>Object.fromEntries(fields.map(f=>[f.id,v(f.id)]));
 const dates=v=>[between(v('day'),-719162,2932896),between(v('begin'),0,1439),between(v('end'),1,1440),lt(v('begin'),v('end'))];
 const clashes=(date,resources)=>and(eq(other('day'),date('day')),lt(other('begin'),date('end')),lt(date('begin'),other('end')),or(...resources));
 const tests=[];let steps=[],seq=0;
 const test=(op,values,ok=true,role=owner,who='1')=>steps.push({id:'step.schedule.n'+(++seq),actorRoles:[role],actorId:'actor.'+role.slice(5)+who,actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}});
 const scenario=(cn,en)=>{tests.push({id:'scenario.schedule.n'+(tests.length+1),name:tr(cn,en),steps});steps=[];};
 const sample={id:'A',detail:'A',day:20500,begin:480,end:540};
 if(s){
  const fields=[name,detail,col('person',p.person),col('asset',p.asset),...period,n('capacity','名额','Capacity')],time=n('at','确认时间','Confirmation time');
  list('rows',p.item,[...fields,status,time],team);list('members',s.member,[t('parent','场次','Session'),name,t('actor','报名人','Member ID')],team);
  const {v,key}=refs('create');
  entry('create',tr('新建','Create ')+p.item,fields,[fresh('rows',key),...dates(v),...['name','detail','person','asset'].map(k=>present(v(k))),between(v('capacity'),s.min,s.max),none('rows',clashes(v,['person','asset'].map(k=>eq(v(k),other(k)))))],
   [insert(pathOf('rows'),{id:key,...data(fields,v),status:str('pending'),at:zero})]);
  {
   const {valid,ref,stage,v}=refs('confirm');entry('confirm',tr('确认','Confirm ')+p.item,[time],[valid(stage('pending')),...(p.stamp?[lt(zero,v('at'))]:[])],
    [update(ref,{status:str('confirmed'),at:p.stamp?v('at'):zero})],host);
  }
  {
   const {valid,get,key,stage,v}=refs('join'),match=eq(other('parent'),key);
   entry('join',tr('报名','Join'),[event,name],[fresh('members',v('event')),present(v('name')),none('members',and(match,eq(other('actor'),actor))),valid(stage('confirmed'),lt({count:{filter:where('members',match)}},get('capacity')))],
    [insert(pathOf('members'),{id:v('event'),parent:key,name:v('name'),actor})],member);
   const leave=input('leave','id'),line=at('members',leave);
   entry('leave',tr('取消报名','Withdraw'),[],[when({hasKey:line},eq(read(line,'actor'),actor))],[remove('members',leave)],member);
  }
  const a={...sample,name:'A',person:'A',asset:'1',capacity:s.min},join={id:'A',event:'E',name:'A'};
  test('create',a);test('create',{...a,id:'B',person:'B'},false);test('create',{...a,id:'B',asset:'B'},false);test('join',join,false,member);
  test('confirm',{id:'A',at:30000000},true,host);test('join',join,true,member);test('join',{...join,event:'X'},false,member);test('leave',{id:'E'},true,member);
  scenario('场地与人员排期，确认后报名','Room and person conflicts, confirmation and enrollment');
 }else{
  const asset=b.assets.length?[col('asset',p.asset)]:[],people=b.people.map((name,i)=>col('p'+(i+1),name,'bool'));
  const resource=[...asset,...people],base=n('base','基础费用（分）','Fee in cents'),deposit=n('deposit','定金（分）','Deposit in cents');
  const extra=n('extra','加项（分）','Extras in cents'),discount=n('discount','优惠（分）','Discount in cents');
  const header=[t('customer','客户','Customer'),detail,col('address',p.address),...period,base];
  list('rows',p.item,[...header,deposit,status,n('serial','序号','Serial'),n('items','物料金额','Materials'),n('total','合计','Total'),n('paid','实收','Paid'),extra,discount],team);
  list('slots',tr('排期','Calendar'),[...period,...resource],team);
  const units=n('units','数量','Quantity'),amount=n('amount','金额（分）','Amount in cents'),material=t('material','物料','Material'),parent=col('parent',p.item);
  list('stock',tr('库存','Stock'),[name,t('unit','单位','Unit'),units,n('price','单价（分）','Unit price in cents')],team);
  list('issues',tr('领用','Issues'),[parent,material,units,amount],team);
  const memo=t('note','备注','Note');list('payments',tr('收款','Payments'),[parent,amount,memo],[...new Set([owner,policy.cashier,policy.manager])]);
  const now=b.dispatch==='now';
  // Membership is a vector of booleans. One reservation claims the entire
  // set of required people and the optional equipment or space, or none.
  function reservation(date,v,key){
   const count=people.map(f=>({if:[v(f.id),int(1),zero]})).reduce(plus);
   const intersects=people.map(f=>and(v(f.id),other(f.id)));
   if(asset.length)intersects.push(eq(v('asset'),other('asset')));
   return {guards:[between(count,b.minimum,b.maximum??people.length),...(asset.length?[choices(v('asset'),b.assets)]:[]),none('slots',clashes(date,intersects))],
    effect:insert(pathOf('slots'),{id:key,...data(period,date),...data(resource,v)})};
  }
  {
   const {key,v}=refs('create'),pay=b.deposit?v('deposit'):zero,slot=now?reservation(v,v,key):null;
   const checks=[fresh('rows',key),and(...dates(v)),and(...header.slice(0,3).map(k=>present(v(k.id)))),lt(zero,v('base')),le(zero,pay),le(pay,v('base')),...(slot?.guards??[])];
   entry('create',tr('新建','New ')+p.item,[...header,...(b.deposit?[deposit]:[]),...(now?resource:[])],checks,
    [insert(pathOf('rows'),{id:key,...data(header,v),deposit:pay,status:str(now?'booked':'waiting'),serial:plus(int(1),{count:{field:pathOf('rows')}}),items:zero,total:v('base'),paid:pay,extra:zero,discount:zero}),...(slot?[slot.effect]:[])]);
  }
  if(!now){const {key,v,get,ref,valid,stage}=refs('assign'),slot=reservation(get,v,key);
   entry('assign',tr('确认安排','Assign'),resource,[valid(stage('waiting'),...slot.guards)],[slot.effect,update(ref,{status:str('booked')})]);}
  for(const {roleId,suffix} of policy.workers){
   const assigned=key=>suffix?[when({hasKey:at('slots',key)},read(at('slots',key),'p'+suffix))]:[];
   {
    const op='issue'+suffix,{v,key,ref,get,valid,stage}=refs(op),stock=at('stock',v('material')),qty=v('units'),value={mul:[qty,read(stock,'price')]};
    entry(op,tr('领用物料','Issue stock')+(suffix?' · '+b.people[+suffix-1]:''),[event,material,units],
     [fresh('issues',v('event')),lt(zero,qty),valid(stage('booked'),...assigned(key)),when({hasKey:stock},le(qty,read(stock,'units')))],
     [update(stock,{units:minus(read(stock,'units'),qty)}),insert(pathOf('issues'),{id:v('event'),parent:key,material:v('material'),units:qty,amount:value}),update(ref,{items:plus(get('items'),value),...(b.charge?{total:plus(get('total'),value)}:{})})],roleId);
   }
   {
    const op='finish'+suffix,{v,key,ref,get,valid,stage}=refs(op),add=b.adjust?v('extra'):zero,off=b.adjust?v('discount'):zero,total=minus(plus(get('total'),add),off);
    const issued={some:where('issues',eq(other('parent'),key))};
    entry(op,tr('完工','Complete')+(suffix?' · '+b.people[+suffix-1]:''),b.adjust?[extra,discount]:[],
     [valid(stage('booked'),...assigned(key),...(b.requireIssue?[issued]:[]),le(zero,add),le(zero,off),le(get('paid'),total))],
     [update(ref,{extra:add,discount:off,total,status:{if:[eq(total,get('paid')),str('settled'),str('due')]}})],roleId);
   }
  }
  {
   const {key,v,ref,valid,stage,get}=refs('pay'),paid=plus(get('paid'),v('amount'));
   entry('pay',tr('登记收款','Record payment'),[event,amount,memo],[fresh('payments',v('event')),lt(zero,v('amount')),valid(stage('due'),(b.partial?le:eq)(paid,get('total')))],
    [update(ref,{paid,status:{if:[eq(paid,get('total')),str('settled'),str('due')]}}),insert(pathOf('payments'),{id:v('event'),parent:key,amount:v('amount'),note:v('note')})],policy.cashier);
  }
  if(b.cancel){const {key,ref,stage,valid}=refs('cancel');entry('cancel',tr('取消','Cancel ')+p.item,[],[valid(or(stage('waiting'),stage('booked')),none('issues',eq(other('parent'),key)))],[update(ref,{status:str('cancelled')}),remove('slots',key)]);}
  const selection={...(asset.length?{asset:b.assets[0]}:{}),...Object.fromEntries(people.map((f,i)=>[f.id,i<b.minimum]))};
  const a={...sample,customer:'A',address:'A',base:1000,...(b.deposit?{deposit:200}:{}),...(now?selection:{})};
  test('create',a);if(!now)test('assign',{id:'A',...selection});test('create',{...a,id:'B'},!now);if(!now)test('assign',{id:'B',...selection},false);
  const {suffix,roleId}=policy.workers[0],issue={id:'A',event:'E',material:'m1',units:1},stock=b.materials[0].stock;
  test('issue'+suffix,{...issue,units:stock+1},false,roleId);if(stock)test('issue'+suffix,issue,true,roleId);
  if(stock||!b.requireIssue){test('finish'+suffix,{id:'A',...(b.adjust?{extra:0,discount:0}:{})},true,roleId);
    const due=1000+(b.charge&&stock?cents(b.materials[0].price):0)-(a.deposit??0);test('pay',{id:'A',event:'Q',amount:due,note:''},true,policy.cashier);}
  scenario('排期冲突与库存结算','Reservation conflicts, inventory and payments');
 }
 const result=finish('Calendar');result.draft.scenarios=tests;
 if(b)result.draft.entities[0].fields.find(f=>f.id===pathOf('stock')).default=b.materials.map((m,i)=>({id:'m'+(i+1),name:m.name,unit:m.unit,units:m.stock,price:cents(m.price)}));
 return result;
}
