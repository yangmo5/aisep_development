// A reusable, identified-item service workflow. The views supply business
// inputs. Identity checks, exceptions, charges and reservations execute as RDL.
import {interaction,at,flag,pathOf,choices} from './interaction-kit.mjs';
import {col,compare,match,read,str,int,when,input,update,insert,requireShape} from './process-kit.mjs';
import {validCustody} from '../requirements/space/custody.mjs';
const owner='role.owner',carrier='role.carrier',operator='role.operator',manager='role.manager';
const actors=[owner,carrier,operator,manager],desk=[owner,manager],operations=[owner,operator,manager];
const n=(k,label)=>col(k,label,'integer'),b=(k,label)=>col(k,label,'bool');
const eq=(a,b)=>compare('eq',a,b),lt=(a,b)=>compare('lt',a,b),le=(a,b)=>compare('lte',a,b);
const not=v=>({not:v}),present=v=>({nonBlank:v}),and=(...args)=>({and:args}),or=(...args)=>({or:args});
const add=(a,b)=>({add:[a,b]}),sub=(a,b)=>({sub:[a,b]}),iff=(c,a,b)=>({if:[c,a,b]});
const row=(name,fields)=>insert(pathOf(name),fields),has=(name,key)=>({hasKey:match(pathOf(name),key)});
const empty=str(''),zero=int(0),yes=flag(true),no=flag(false),actor={actorId:true};
const inputRow=(op,keys)=>Object.fromEntries(keys.map(k=>[k,input(op,k)]));
const value=(name,k)=>({get:{record:{var:name},fieldId:k}});
const some=(table,as,where)=>({some:{from:{field:pathOf(table)},as,where}});
const noOverlap=(table,asset,start,end,ignore=empty)=>{
  const x=k=>value('existing',k);
  return not(some(table,'existing',and(not(x('void')),not(eq(x('id'),ignore)),eq(x('asset'),asset),lt(x('start'),end),lt(start,x('end')))));
};

export function custodyDraft(text,design){
  const {title,ask,...fields}=design;
  const plan={finance:true,...fields,suffixSearch:false,prefix:design.prefix?.replace(/-$/,'')};
  requireShape(!ask&&validCustody(plan),'Unsupported custody choices');
  const zh=/\p{Script=Han}/u.test(text),tr=(cn,en)=>zh?cn:en;
  const summary=tr(`按单独立追溯${plan.item}。${plan.release==='checkout'?'取出时':'处理结束后'}释放${plan.storage}。双人核对不符时挂起原单并记录差异。`,
    `Trace each ${plan.item} individually. Release storage at ${plan.release}. Independent checks put only the disputed item on hold.`);
  const {id,list,roles,command,finish}=interaction(text,{title,...plan},summary);
  roles.splice(0,1,...actors.map((id,i)=>({id,name:plan.roles[i]})));
  const t=(k,c,e)=>col(k,tr(c,e)),num=(k,c,e)=>n(k,tr(c,e)),bool=(k,c,e)=>b(k,tr(c,e));
  const times=[num('start','开始','Start'),num('end','结束','End')],memo=t('memo','备注','Notes'),reason=t('reason','原因','Reason');
  const name=col('item',plan.item),customer=col('customer',plan.customer),tail=t('tail','电话后四位','Last four digits'),tag=t('tag','标识卡号','Storage tag');
  const phone=t('phone','电话','Phone'),type=t('type','类别','Type'),date=t('day','预约日期','Booking date'),address=t('address','接运地点','Collection address');
  const service=t('service','服务','Service'),extras=t('extras','随附物品','Accompanying items'),person=t('person','接运人','Collector');
  const result=col('label',plan.result),grams=num('grams','重量（克）','Weight (g)'),position=t('position','存放位置','Shelf');
  const event=t('event','操作编号','Event ID'),stamp=num('at','业务时间','Recorded time'),amount=num('amount','金额（分）','Amount in cents');
  const key=t('order','单号','Order'),asset=t('asset','资源编号','Resource'),mode=t('mode','方式','Method');
  const common=[id,event,stamp],state=t('status','状态','Status');
  list('rows',tr('服务单','Orders'),[customer,name,type,date,tail,...times,address,service,extras,memo,person,state,bool('held','挂起','Held'),
    num('received','已接到','Collected'),num('arrived','到店','Delivered'),tag,t('slot','存放记录','Storage booking'),t('station','处理预约','Station booking'),
    t('primary','首次核验','First check'),t('second','独立复核','Second check'),num('started','实际开始','Started'),num('finished','实际结束','Finished'),
    result,grams,position,t('treatment','随附物品处理','Handling'),t('exception','异常类型','Exception')],actors);
  list('contacts',tr('联系方式','Contacts'),[phone,name,date],desk);
  list('accounts',tr('结算','Balances'),[num('due','应收','Due'),num('paid','已收净额','Net received'),num('pending','待审批退款','Refund pending')],desk);
  const windows=[key,asset,...times,bool('void','已撤销','Voided'),bool('disabled','不可用','Unavailable'),reason];
  list('storage',plan.storage,windows,operations);list('stations',plan.equipment,windows,operations);
  list('receipts',tr('交接记录','Receipts'),[customer,tail,result,grams,mode,t('signature','签字','Signature'),t('recipient','收件人','Recipient'),t('tracking','运单号','Tracking'),t('actor','经办人','Handled by'),stamp],desk);
  list('payments',tr('资金流水','Transactions'),[key,t('kind','类别','Type'),amount,t('reference','原流水','Original'),reason,t('actor','经办人','Handled by'),stamp],desk);
  list('trail',tr('操作记录','Event log'),[key,t('operation','操作','Action'),t('actor','操作人','Actor'),stamp,t('before','原状态','Before'),t('after','结果','After'),reason,amount,
    t('suppliedOrder','核对单号','Order read'),t('suppliedItem','核对名称','Name read'),t('suppliedTail','核对尾号','Suffix read'),t('suppliedTag','核对标识','Tag read'),
    ...['order','item','tail','tag'].map(k=>b(k+'Mismatch',k+tr('不符',' mismatch')))], [manager]);
  const ctx=op=>{
    const arg=k=>input(op,k),order=arg('id'),ref=at('rows',order),get=k=>read(ref,k),account=at('accounts',order),balance=k=>read(account,k);
    const status=get('status'),is=(...states)=>choices(status,states),rowEdit=patch=>update(ref,patch);
    const check=(...conditions)=>when({hasKey:ref},and(...conditions));
    const active=(...conditions)=>check(not(get('held')),...conditions);
    function record(label,allowed,extra,guards,effects,log={}){
      const audit={id:arg('event'),order,operation:str(op),actor,at:arg('at'),before:op==='book'||op.startsWith('block')?empty:status,
        after:log.after??(op==='book'||op.startsWith('block')?empty:status),amount:zero,reason:empty,
        suppliedOrder:empty,suppliedItem:empty,suppliedTail:empty,suppliedTag:empty,orderMismatch:no,itemMismatch:no,tailMismatch:no,tagMismatch:no,...log};
      command(op,label,[...common,...extra],[and(present(order),present(arg('event')),not(has('trail',{id:arg('event')})),le(zero,arg('at'))),...guards],
        [...effects,row('trail',audit)],allowed);
    }
    const payment=(kind,value,reference=empty)=>row('payments',{id:arg('event'),order,kind,amount:value,reference,reason:arg('reason'),actor,at:arg('at')});
    return {op,arg,order,ref,get,account,balance,status,is,rowEdit,check,active,record,payment};
  };
  {
    const {arg,order,record}=ctx('book');
    const details=[customer,name,type,date,tail,...times,address,service,extras,memo];
    const contact=inputRow('book',['phone','item','day']);
    record(tr('新建服务单','Book order'),[owner],[...details,phone,bool('confirmed','确认另建','Confirm separate order')],
      [not(has('rows',{id:order})),and(...['customer','item','type','day','tail','address','service','phone'].map(k=>present(arg(k)))),lt(arg('start'),arg('end')),
        or(not(has('contacts',contact)),plan.duplicate==='warn'?arg('confirmed'):no)],
      [row('rows',{id:order,...inputRow('book',details.map(f=>f.id)),status:str('booked'),person:empty,held:no,received:zero,arrived:zero,tag:empty,slot:empty,station:empty,
        primary:empty,second:empty,started:zero,finished:zero,label:empty,grams:zero,position:empty,treatment:empty,exception:empty}),
        row('contacts',{id:order,...contact}),row('accounts',{id:order,due:zero,paid:zero,pending:zero})],{after:str('booked')});
  }
  {
    const {arg,order,get,is,rowEdit,active,record}=ctx('assign');
    const x=k=>value('peer',k);
    const overlap=some('rows','peer',and(not(eq(x('id'),order)),eq(x('person'),arg('person')),choices(x('status'),['assigned','travelling','onsite','collected']),lt(x('start'),get('end')),lt(get('start'),x('end'))));
    record(tr('安排接运','Assign collection'),[owner],[person,reason],[active(is('booked','assigned','failed'),present(arg('person')),or(is('booked'),present(arg('reason'))),not(overlap))],
      [rowEdit({person:arg('person'),status:str('assigned')})],{after:str('assigned'),reason:arg('reason'),suppliedItem:get('person'),suppliedTag:arg('person')});
  }
  {
    const {arg,is,get,rowEdit,active,record}=ctx('travel'),step=arg('step'),move=k=>eq(step,str(k));
    const next=iff(move('depart'),str('travelling'),iff(move('arrive'),str('onsite'),iff(move('collect'),str('collected'),iff(move('deliver'),str('arrived'),str('failed')))));
    record(tr('更新接运','Update collection'),[carrier],[t('step','进度','Step'),reason],[active(or(and(move('depart'),is('assigned')),and(move('arrive'),is('travelling')),
      and(move('collect'),is('travelling','onsite')),and(move('deliver'),is('collected')),and(move('fail'),is('assigned','travelling','onsite'),present(arg('reason')))))],
      [rowEdit({status:next,received:iff(move('collect'),arg('at'),get('received')),arrived:iff(move('deliver'),arg('at'),get('arrived'))})],{after:next,reason:arg('reason')});
  }
  for(const table of ['storage','stations']){
    const store=table==='storage';
    for(const block of [true,false]){
      const {arg,get,order,rowEdit,active,is,record}=ctx(block?(store?'blockStorage':'blockStation'):(store?'store':'plan'));
      const start=arg('start'),end=arg('end'),unit=arg('asset'),eventId=arg('event');
      const window=row(table,{id:eventId,order:block?empty:order,asset:unit,start,end,void:no,disabled:flag(block),reason:block?arg('reason'):empty});
      const constraints=[present(unit),lt(start,end),noOverlap(table,unit,start,end)];
      if(block){record(store?tr('停用位置','Disable location'):tr('登记维护','Schedule downtime'),[manager],[asset,...times,reason],[...constraints,present(arg('reason'))],[window],{reason:arg('reason'),suppliedTag:unit});continue;}
      const stage=str(store?'stored':'planned'),slot=at('storage',get('slot'));
      const effects=[window,rowEdit(store?{status:stage,tag:arg('tag'),slot:eventId}:{status:stage,station:eventId})];
      if(store)constraints.push(active(is('arrived'),present(arg('tag')),not(has('rows',{tag:arg('tag')}))));
      else{
        const release=plan.release==='checkout'?start:end;
        constraints.push(active(is('stored'),le(read(slot,'start'),start),noOverlap('storage',read(slot,'asset'),read(slot,'start'),release,get('slot'))));
        effects.push(update(slot,{end:release}));
      }
      record(store?tr('分配存放位','Allocate storage'):tr('预约处理','Schedule processing'),[owner],[asset,...times,...(store?[tag]:[])],constraints,effects,{after:stage,suppliedTag:unit});
    }
  }
  bindVerification();bindCompletion();bindMoney();
  const built=finish(tr('同一单据贯穿接运、核验与交接','One item from pickup through verification and handover'));
  built.draft.scenarios=custodyScenarios(plan,tr);return built;
  function bindVerification(){
    for(const op of plan.verifier==='peer'?['check']:['check','verify']){
      const {arg,order,get,is,rowEdit,record,active}=ctx(op),first=eq(get('primary'),empty);
      const identity=['order','item','tail','tag'],deltas=identity.map(k=>not(eq(arg(k),k==='order'?order:get(k))));
      const fail=or(...deltas),distinct=not(eq(get('primary'),actor));
      const entitled=plan.verifier==='peer'?distinct:op==='check'?first:and(not(first),distinct);
      record(op==='verify'?tr('独立复核','Verify independently'):tr('身份核对','Check identity'),op==='verify'?[manager]:[operator],[key,name,tail,tag],
        [active(is('planned'),eq(get('second'),empty),entitled,...identity.map(k=>present(arg(k))))],
        [rowEdit({held:fail,exception:iff(fail,str('identity'),empty),primary:iff(and(first,not(fail)),actor,get('primary')),second:iff(or(first,fail),empty,actor)})],
        {after:iff(fail,str('held'),str('planned')),suppliedOrder:arg('order'),suppliedItem:arg('item'),suppliedTail:arg('tail'),suppliedTag:arg('tag'),
         ...Object.fromEntries(identity.map((k,i)=>[k+'Mismatch',deltas[i]]))});
    }
    {
      const {arg,get,is,rowEdit,record,check}=ctx('resolve');
      record(tr('处理差异并重核','Resolve and recheck'),[manager],[reason],[check(is('planned'),get('held'),eq(get('exception'),str('identity')),present(arg('reason')))],
        [rowEdit({held:no,primary:empty,second:empty,exception:empty})],{reason:arg('reason'),before:str('held')});
    }
    {
      const {arg,get,is,rowEdit,record,active}=ctx('begin'),start=arg('start'),station=at('stations',get('station')),slot=at('storage',get('slot'));
      const checkout=plan.release==='checkout',release=checkout?start:read(station,'end');
      record(tr('开始处理','Begin processing'),[operator],[times[0]],
        [active(is('planned'),eq(get('primary'),actor),present(get('second')),not(eq(get('second'),actor)),le(read(station,'start'),start),lt(start,read(station,'end')),
          noOverlap('storage',read(slot,'asset'),read(slot,'start'),release,get('slot')))],
        [rowEdit({status:str('processing'),started:start}),update(slot,{end:release})],{after:str('processing')});
    }
    {
      const {arg,get,is,rowEdit,record,active}=ctx('interrupt');
      record(tr('记录中断','Report interruption'),[operator],[reason],[active(is('processing'),eq(get('primary'),actor),present(arg('reason')))],
        [rowEdit({held:yes,exception:str('interrupted')})],{reason:arg('reason'),after:str('held')});
    }
    {
      const {arg,get,is,rowEdit,record,check,order}=ctx('resume');
      const start=arg('start'),end=arg('end'),slot=at('storage',get('slot')),unit=arg('asset'),keep=plan.release==='completion';
      // A second reservation preserves the original downtime history. Neither staff member can reuse their previous check.
      record(tr('处理故障并重新排期','Resolve interruption and reschedule'),[manager],[asset,...times,reason],
        [check(is('processing'),get('held'),eq(get('exception'),str('interrupted')),present(arg('reason')),present(unit),le(get('started'),start),lt(start,end),
          noOverlap('stations',unit,start,end),...(keep?[noOverlap('storage',read(slot,'asset'),read(slot,'start'),end,get('slot'))]:[]))],
        [rowEdit({status:str('planned'),held:no,exception:empty,station:arg('event'),primary:empty,second:empty}),
          row('stations',{id:arg('event'),order,asset:unit,start,end,void:no,disabled:no,reason:arg('reason')}),...(keep?[update(slot,{end})]:[])],
        {reason:arg('reason'),before:str('held'),after:str('planned'),suppliedTag:unit});
    }
  }
  function bindCompletion(){
    {
      const {arg,get,is,rowEdit,record,active}=ctx('finish'),end=arg('end'),station=at('stations',get('station')),slot=at('storage',get('slot'));
      const keep=plan.release==='completion';
      record(tr('完成处理并留存结果','Record processing result'),[operator],[times[1],result,grams,position,t('treatment','物品处理','Handling')],
        [active(is('processing'),eq(get('primary'),actor),lt(get('started'),end),lt(zero,arg('grams')),present(arg('position')),present(arg('label')),
          or(eq(get('extras'),empty),present(arg('treatment'))),not(has('rows',{label:arg('label')})),
          noOverlap('stations',read(station,'asset'),read(station,'start'),end,get('station')),
          ...(keep?[noOverlap('storage',read(slot,'asset'),read(slot,'start'),end,get('slot'))]:[]))],
        [rowEdit({status:str('ready'),finished:end,...inputRow('finish',['label','grams','position','treatment'])}),update(station,{end}),...(keep?[update(slot,{end})]:[])],
        {after:str('ready'),suppliedTag:arg('label')});
    }
    {
      const {arg,get,order,is,rowEdit,record,active}=ctx('handover');
      const receipt=[customer,tail,result,grams,mode,t('signature','签字','Signature'),t('recipient','收件人','Recipient'),t('tracking','运单号','Tracking')];
      const pickup=and(eq(arg('mode'),str('pickup')),present(arg('signature'))),ship=and(eq(arg('mode'),str('ship')),present(arg('recipient')),present(arg('tracking')));
      record(tr('核对并交接','Verify and hand over'),[owner],[key,...receipt],
        [active(is('ready'),eq(order,arg('order')),...['customer','tail','label','grams'].map(k=>eq(get(k),arg(k))),plan.shipping?or(pickup,ship):pickup)],
        [rowEdit({status:str('done')}),row('receipts',{id:order,...inputRow('handover',receipt.map(f=>f.id)),actor,at:arg('at')})],
        {after:str('done'),suppliedTag:arg('label'),reason:arg('mode')});
    }
    {
      const {arg,is,record,check}=ctx('contact');
      record(tr('登记联系结果','Record contact outcome'),desk,[reason],[check(is('ready'),present(arg('reason')))],[],{reason:arg('reason')});
    }
  }
  function bindMoney(){
    {
      const {arg,get,is,rowEdit,record,check,account,balance,payment}=ctx('cancel');
      const cost=arg('storageCost'),collected=lt(zero,get('received'));
      const due=iff(collected,add(int(plan.pickupFee*100),cost),zero);
      record(tr('取消服务并释放预约','Cancel and release bookings'),[manager],[num('storageCost','实际存放费（分）','Storage incurred (cents)'),reason],
        [check(is('booked','assigned','failed','travelling','onsite','collected','arrived','stored','planned'),eq(get('started'),zero),
          eq(balance('pending'),zero),present(arg('reason')),le(zero,cost),or(eq(cost,zero),and(flag(plan.finance),present(get('slot')))))],
        [rowEdit({status:str('cancelled'),held:no,exception:empty}),update(at('storage',get('slot')),{void:yes}),update(at('stations',get('station')),{void:yes}),
          ...(plan.finance?[update(account,{due}),payment(str('settled'),due)]:[])],{after:str('cancelled'),reason:arg('reason'),amount:due});
    }
    if(!plan.finance)return;
    {
      const {arg,order,record,check,is,account,balance,payment}=ctx('money');
      const kind=arg('kind'),value=arg('amount'),reference=arg('reference'),which=k=>eq(kind,str(k));
      const due=balance('due'),paid=balance('paid'),pending=balance('pending');
      const reversal=and(which('reverse'),le(value,paid),has('payments',{order,id:reference,kind:str('receive'),amount:value}),not(has('payments',{order,reference,kind:str('reverse')})));
      record(tr('登记账款','Record transaction'),[owner],[t('kind','类别','Type'),amount,reason,t('reference','原流水','Original receipt')],
        [check(eq(pending,zero),lt(zero,value),present(arg('reason')),or(reversal,
          and(eq(reference,empty),or(and(which('charge'),not(is('cancelled'))),and(which('receive'),or(not(is('cancelled')),le(add(value,paid),due))),
          and(which('request'),le(value,sub(paid,due)))))))],
        [update(account,{due:iff(which('charge'),add(due,value),due),paid:iff(which('receive'),add(paid,value),iff(which('reverse'),sub(paid,value),paid)),
          pending:iff(which('request'),value,zero)}),payment(kind,value,reference)],{amount:value,reason:arg('reason'),suppliedTag:kind});
    }
    {
      const {arg,record,check,account,balance,payment}=ctx('refund');
      const pending=balance('pending'),remaining=sub(balance('paid'),pending);
      record(tr('批准退款','Approve refund'),[manager],[reason],[check(lt(zero,pending),le(balance('due'),remaining),present(arg('reason')))],
        [update(account,{paid:remaining,pending:zero}),payment(str('refund'),pending)],{amount:pending,reason:arg('reason')});
    }
  }
}

// Short independent trajectories for the normal trial gate. The second starts
// with an explicit reservation, so no populated rows leak into a fresh project.
function custodyScenarios(plan,tr){
  let i=0;const id=plan.prefix+'-20260102-001',tag='K1',tail='4321',item=tr('样本','Sample'),customer=tr('甲','A');
  const booked={customer,item,type:'T',day:'20260102',start:100,end:120,address:'A',tail,service:plan.service,extras:'',memo:''};
  const reg={...booked,phone:'00004321',confirmed:false};
  function step(op,who,fields={},ok=true,person=who.slice(5)){
    i++;const values={id,event:'ev'+i,at:100+i,...fields};
    return {id:'step.service.s'+i,actionId:'action.interaction.'+op,actorRoles:[who],actorId:'actor.'+person,
      input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v])),expect:ok?{status:'allowed'}:{status:'denied',worldUnchanged:true}};
  }
  const storage={asset:'A1',start:120,end:140},station={asset:'W1',start:140,end:180};
  const arrival={id:'scenario.service.arrival',name:tr('从预约到排程，重复先拦截','Stop duplicates, collect and schedule'),steps:[step('book',owner,reg),step('book',owner,{...reg,id:id+'b'},false),
    step('assign',owner,{person:'C',reason:''}),...['depart','collect','deliver'].map(value=>step('travel',carrier,{step:value,reason:''})),
    step('store',owner,{...storage,tag}),step('plan',owner,station)]};
  const identity={order:id,item,tail,tag},peer=plan.verifier==='peer';
  const secondary=fields=>step(peer?'check':'verify',peer?operator:manager,fields,true,peer?'peer':'manager');
  const entry={id,...booked,status:'planned',held:false,person:'C',received:105,arrived:106,tag,slot:'ev7',station:'ev8',primary:'',second:'',started:0,finished:0,label:'',grams:0,position:'',treatment:'',exception:''};
  const interval={order:id,void:false,disabled:false,reason:''};
  const initial={[pathOf('rows')]:[entry],[pathOf('storage')]:[{id:'ev7',...interval,...storage,end:plan.release==='completion'?180:140}],
    [pathOf('stations')]:[{id:'ev8',...interval,...station}],[pathOf('contacts')]:[{id,phone:reg.phone,item,day:reg.day}],[pathOf('accounts')]:[{id,due:0,paid:0,pending:0}]};
  const output={end:180,label:'M1',grams:200,position:'A',treatment:''};
  const verify={id:'scenario.service.identity',name:tr('差异挂起，处理后双人重核','Hold a mismatch and repeat both checks'),initial,steps:[step('check',operator,identity),secondary({...identity,item:'?' }),
    step('begin',operator,{start:140},false),step('resolve',manager,{reason:tr('复查标识','Rechecked tag')}),step('check',operator,identity),secondary(identity),step('begin',operator,{start:140}),step('finish',operator,output)]};
  const hand={order:id,customer,tail,label:'M1',grams:200,mode:'pickup',signature:'A',recipient:'',tracking:''};
  const receive={id:'scenario.service.receive',name:tr('凭签字交接，不能重复','One signed handover'),initial:{...initial,[pathOf('rows')]:[{...entry,status:'ready',started:140,finished:180,label:'M1',grams:200,position:'A'}]},steps:[step('contact',owner,{reason:tr('已联系','Contacted')}),step('handover',owner,{...hand,signature:''},false),step('handover',owner,hand),step('handover',owner,hand,false)]};
  const downtime={id:'scenario.service.interrupt',name:tr('中断后保留原时间，再安排复核','Preserve history and recheck after interruption'),initial,steps:[
    step('blockStorage',manager,{asset:'A2',start:150,end:180,reason:'X'}),step('blockStation',manager,{asset:'W2',start:160,end:210,reason:'X'}),
    step('check',operator,identity),secondary(identity),step('begin',operator,{start:140}),step('interrupt',operator,{reason:'X'}),
    step('resume',manager,{asset:'W2',start:160,end:220,reason:'R'},false),step('resume',manager,{asset:'W2',start:210,end:250,reason:'R'})]};
  const settlement={id:'scenario.service.cancel',name:tr('取消时结算实际费用','Settle incurred charges on cancellation'),initial,steps:[]};
  const cash=(kind,amount)=>step('money',owner,{kind,amount,reason:'P',reference:''});
  if(plan.finance)settlement.steps.push(cash('receive',plan.pickupFee*100+1000));
  settlement.steps.push(step('cancel',manager,{storageCost:0,reason:'R'}));
  if(plan.finance)settlement.steps.push(cash('request',1000),step('refund',manager,{reason:'R'}),step('refund',manager,{reason:'R'},false));
  return [arrival,verify,receive,downtime,settlement];
}
