import {deskControls} from './desk-controls.js';
import {calendarConflict,cents,scheduleDay,scheduleCode,scheduleRoles,statement} from '../shared/schedule.js';
import {businessDay} from '../shared/orders.js';
const dayOf=s=>businessDay(s)?Date.parse(s+'T00:00:00Z')/86400000:null;
const iso=n=>new Date(n*86400000).toISOString().slice(0,10);
const pad=n=>String(n).padStart(2,'0');
const time=n=>`${pad(Math.floor(n/60))}:${pad(n%60)}`;
const minutes=s=>/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):null;
const period=r=>`${iso(r.day)} · ${time(r.begin)}–${time(r.end)}`;
const money=n=>'¥'+(n/100).toFixed(2);
const member=n=>n>1?`trial.person.${n}.role.member`:'trial.actor.role.member';
function confirmationTime(n){const d=new Date(n*60000);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;}
export function createScheduleView(options){
 const {tr,el,act,mark,box,head,note,start,today,whole,reset}=deskControls(options,'cal');
 function render(data,busy,error){
  const ui=start(data,busy,error),{title,root,plan:p,roleId,saved,keepView,change,form,write,feedback,warn,fact}=ui;
  const {session:s,billing:b}=p,{rows,slots=[],members=[],stock=[],payments=[],issues=[]}=data.surface;
  const owner=roleId==='role.owner',policy=scheduleRoles(p),current=rows.find(a=>a.id===saved.active)??rows.at(-1);
  const adding=owner&&(!current||saved.new),order=r=>s?r.name:scheduleCode(b,r)+' · '+r.customer;
  const employee=policy.workers?.find(w=>w.roleId===roleId),report=b&&roleId===policy.manager;
  const summary=report&&!!current&&(saved.report??(!employee&&!owner&&roleId!==policy.cashier));
  const calendar=rows.toSorted((a,b)=>a.day-b.day||a.begin-b.begin);
  const actions=box('actions');
  if(report&&current&&!adding)actions.append(act('report',summary?tr('返回日程','Calendar'):tr('日报','Daily report'),()=>change({report:!summary})));
  if(owner&&!adding&&!summary)actions.append(act('new',tr('新建','New ')+p.item,()=>change({new:true}),true));
  root.append(box('bar',el('h2','sv-title',title),actions));feedback();
  const issuesFor=r=>issues.filter(e=>e.parent===r.id);
  const phase=r=>s?(r.status==='pending'?tr(`待${p.person}确认`,`Awaiting ${p.person}`):tr('已确认','Confirmed')):
    ({waiting:p.asset?tr(`待安排${p.asset}`,'Unassigned'):tr('待派工','Unassigned'),booked:tr('已安排','Assigned'),due:r.paid>r.deposit?tr('部分收款','Partly paid'):tr('已完工待结清','Completed · due'),settled:tr('已结清','Paid'),cancelled:tr('已取消','Cancelled')})[r.status];
  const inventory=()=>mark(box('section',head(tr('可用库存','Available stock')),box('facts',...stock.map(m=>fact(m.name,`${m.units} ${m.unit}`)))),'stock');
  if(summary){
   const date=mark(el('input','sv-input'),'statement-day');date.type='date';date.setAttribute('aria-label',tr('服务日期','Service date'));date.value=saved.date??iso(current.day);date.onchange=()=>{if(businessDay(date.value))change({date:date.value});};
   const day=dayOf(date.value),result=statement(data.surface,day);root.append(box('bar',head(tr('按服务日统计','By service day')),date));
   const columns=box('facts',fact(tr('收入','Income'),money(result.income)));
   if(p.margin)columns.append(fact(tr('耗材成本','Materials'),money(result.cost)),fact(tr('毛利','Gross profit'),money(result.margin)));
   root.append(mark(box('section',columns,note(tr(`已完工 ${result.count} 单，按实收统计。`,`Actual receipts on ${result.count} completed jobs.`))),'statement'));
   for(const r of calendar.filter(r=>r.day===day&&['settled','due'].includes(r.status)))root.append(box('bar',el('strong','',order(r)),note(r.detail),el('span','sv-state',money(r.paid))));
   root.append(inventory());return root;
  }
  function resourceForm(entry){
   const choices=box('actions');if(b.assets.length)choices.append(entry.field('asset',p.asset,b.assets,b.assets[0]));
   const fixed=b.maximum===b.minimum;
   const message=tr(`${p.person} · ${fixed?b.minimum:`至少 ${b.minimum}`} 人`,`${p.person} · ${fixed?b.minimum:`min. ${b.minimum}`}`);
   const panel=box('card',head(message),choices);
   if(b.maximum===1)choices.append(entry.field('worker',p.person,b.people,b.people[0]));
   else b.people.forEach((n,i)=>choices.append(entry.field('p'+(i+1),n,'checkbox')));
   return panel;
  }
  function selected(entry){
   const staff=Object.fromEntries(b.people.map((name,i)=>['p'+(i+1),b.maximum===1?entry.val('worker',b.people[0])===name:entry.values['p'+(i+1)]===true]));
   const assigned=Object.values(staff).filter(Boolean).length;
   if(assigned<b.minimum||assigned>(b.maximum??b.people.length))throw Error(tr(`请核对${p.person}人数，最少 ${b.minimum}，最多 ${b.maximum??b.people.length}。`,`Choose ${b.minimum} to ${b.maximum??b.people.length} people.`));
   return {...staff,...(b.assets.length?{asset:entry.val('asset',b.assets[0])}:{})};
  }
  function available(slot){
   const conflict=calendarConflict(s?rows:slots,slot,p);
   if(conflict){const row=rows.find(r=>r.id===conflict.slot.id);return warn(tr(`${conflict.resource} 时间冲突，${period(conflict.slot)} 已安排「${order(row)}」。`,`Conflict for ${conflict.resource} with ${order(row)} · ${period(conflict.slot)}.`));}
   return true;
  }
  if(adding){
   const draft=form('new'),{field,val}=draft;
   const first=s?'name':'customer',fields=box('grid',field(first,s?p.item+tr('名称',' name'):tr('客户','Customer')),field('detail',p.detail));
   if(s)fields.append(field('person',p.person),field('asset',p.asset));else fields.append(field('address',p.address));
   fields.append(field('day',tr('日期','Day'),'date',today()),field('begin',tr('开始','Start'),'time','09:00'),field('end',tr('结束','End'),'time','10:00'));
   if(s)fields.append(field('capacity',tr(`名额 · ${s.min}–${s.max}`,`Capacity · ${s.min}–${s.max}`),'whole',Math.min(s.max,Math.max(s.min,4))));
   else{fields.append(field('base',tr('基础费用（元）','Base charge')));if(b.deposit)fields.append(field('deposit',tr('定金（元）','Deposit'),'text','0'));}
   const save=()=>{
    const details=Object.fromEntries((s?['name','detail','person','asset']:['customer','detail','address']).map(k=>[k,val(k)]));
    if(!Object.values(details).every(Boolean))return warn(tr('请填全预约信息。','Complete the booking details.'));
    const row={id:crypto.randomUUID(),...details,day:dayOf(val('day',today())),begin:minutes(val('begin','09:00')),end:minutes(val('end','10:00'))};
    if([row.day,row.begin,row.end].includes(null)||row.end<=row.begin)return warn(tr('请核对日期。结束时间需晚于开始时间。','Use a valid date and an end time later than the start.'));
    if(s){row.capacity=whole(val('capacity',Math.min(s.max,Math.max(s.min,4))));if(!(row.capacity>=s.min&&row.capacity<=s.max))return warn(tr(`名额须为 ${s.min} 至 ${s.max} 的整数。`,`Enter a capacity between ${s.min} and ${s.max}.`));}
    else{row.base=cents(val('base'));if(b.deposit)row.deposit=cents(val('deposit','0'));if(!(row.base>0)||row.deposit===null||row.deposit>row.base)return warn(tr('费用须大于 0，定金不得超过基础费用。','Check the fee and deposit.'));
     if(b.dispatch==='now'){try{Object.assign(row,selected(draft));}catch(e){return warn(e.message);}}}
    if((s||b.dispatch==='now')&&!available(row))return;
    write('create',row,tr('已保存。','Saved.'),()=>{draft.clear();keepView({active:row.id,new:false,report:false});});
   };
   root.append(box('section',head(tr('新建','New ')+p.item),fields,b?.dispatch==='now'?resourceForm(draft):null,
    box('actions',act('create',tr('保存','Save'),save,true),current?act('back',tr('返回','Back'),()=>change({new:false})):null)));
   if(!s)root.append(inventory());return root;
  }
  if(!current){root.append(note(tr(`请先切换至${p.owner}新建${p.item}。`,`Switch to ${p.owner} to add the first ${p.item}.`)));return root;}
  const day=scheduleDay(rows,current.day),span=day.end-day.start;
  const timeline=mark(box('calendar'),'list'),ticks=box('cal-axis');
  const dayLabel=tr('日程','Schedule');
  if(day.days.length>1){
   const select=mark(el('select','sv-input'),'day');select.setAttribute('aria-label',dayLabel);
   for(const n of day.days)select.add(new Option(iso(n),String(n)));
   select.value=String(current.day);select.onchange=()=>change({active:calendar.find(r=>r.day===Number(select.value)).id});ticks.append(select);
  }else ticks.append(el('strong','',iso(current.day)));
  const scale=box('cal-scale');
  for(const at of [day.start,day.start+span/2,day.end])scale.append(el('small','',time(at)));
  ticks.append(scale);timeline.append(ticks);
  const lanes=box('cal-lanes');lanes.setAttribute('role','group');lanes.setAttribute('aria-label',dayLabel+' '+iso(current.day));
  const occupied=new Map(slots.map(r=>[r.id,r]));
  const resources=r=>s?[r.person,r.asset]:occupied.has(r.id)?[occupied.get(r.id).asset,...b.people.filter((_,i)=>occupied.get(r.id)['p'+(i+1)])].filter(Boolean):[];
  for(const r of day.rows){
   const button=act('row-'+r.id,'',()=>{change({active:r.id});
    requestAnimationFrame(()=>{const row=document.querySelector(`[data-testid="cal-row-${CSS.escape(r.id)}"]`);row?.focus({preventScroll:true});});});
   button.className='sv-cal-row';button.dataset.status=r.status;button.setAttribute('aria-pressed',String(r===current));
   const title=order(r),names=resources(r).join(' · '),clock=`${time(r.begin)}–${time(r.end)}`;
   const captions=box('cal-caption',el('strong','',title),el('small','',names||r.detail));
   const band=box('cal-band'),block=box('cal-block');band.setAttribute('aria-hidden','true');
   block.style.left=((r.begin-day.start)/span*100)+'%';block.style.width=((r.end-r.begin)/span*100)+'%';band.append(block);
   const slot=box('cal-slot',box('bar',el('strong','',clock),el('span','',phase(r))),band);
   button.title=[title,names,period(r),phase(r)].filter(Boolean).join(' · ');
   button.setAttribute('aria-label',button.title);button.append(captions,slot);lanes.append(button);
  }
  timeline.append(lanes);root.append(timeline);
  requestAnimationFrame(()=>{if(!lanes.isConnected)return;const active=lanes.querySelector('[aria-pressed="true"]');
   if(active&&lanes.scrollHeight>lanes.clientHeight)lanes.scrollTop=active.offsetTop-(lanes.clientHeight-active.offsetHeight)/2;});
  const {id}=current,slot=s?current:slots.find(r=>r.id===id);
  const slotNames=resources(current);
  const top=mark(box('section',box('bar',head(order(current)),mark(el('span','sv-state',phase(current)),'phase')),el('strong','sv-code',period(current)),note([current.detail,current.address,...slotNames].filter(Boolean).join(' · '))),'selected');root.append(top);
  if(s){
   const enrolled=members.filter(e=>e.parent===id),mine=enrolled.find(e=>e.actor===member(data.participant)),pending=current.status==='pending';
   const remaining=current.capacity-enrolled.length;
   top.append(mark(box('facts',fact(tr('已报名','Enrolled'),String(enrolled.length)),fact(tr('剩余名额','Remaining'),String(remaining)),fact(tr('名额上限','Capacity'),String(current.capacity))),'seats'));
   if(p.stamp&&current.at>0)top.append(mark(note(tr('确认时间 ','Confirmed ')+confirmationTime(current.at)),'time'));
   if(pending&&roleId==='role.host')top.append(act('confirm',tr('确认场次','Confirm session'),()=>write('confirm',{id,at:0},tr('已确认。','Confirmed.')),true));
   if(pending&&roleId!=='role.host')top.append(note(tr(`切换到${p.person}身份确认后，${s.member}就可以报名。`,`Switch to ${p.person} and confirm before enrollment.`)));
   if(enrolled.length)top.append(note(enrolled.map(e=>e.name).join(' · ')));
   if(!pending&&roleId===memberRole){
    const entry=form('join-'+id),defaultName=options.actorName(roleId,data.participant);
    const join=()=>{const name=entry.val('name',defaultName);if(!name)return warn(tr('请填报名人姓名。','Enter your name.'));
      write('join',{id,event:crypto.randomUUID(),name},tr('报名成功。','Enrolled.'),entry.clear);};
    top.append(mine?act('leave',tr('取消我的报名','Withdraw'),()=>write('leave',{id:mine.id},tr('已退出。','Withdrawn.'))):!remaining?note(tr('名额已满。','This session is full.')):box('actions',entry.field('name',s.member+tr('姓名',' name'),'text',defaultName),act('join',tr('报名','Join'),join,true)));
   }
   return root;
  }
  const due=current.total-current.paid,assigned=current.status==='booked',worker=assigned&&employee&&(!employee.suffix||slot?.['p'+employee.suffix]);
  top.append(mark(box('facts',fact(tr('合计','Total'),money(current.total)),fact(tr('已收','Paid'),money(current.paid)),fact(tr('余额','Balance'),money(due)),fact(b.charge?tr('物料费','Material fee'):tr('耗材成本','Materials cost'),money(current.items))),'amounts'));
  if(current.extra||current.discount)top.append(note(tr('加项 ','Extras ')+money(current.extra)+tr(' · 优惠 ',' · Discount ')+money(current.discount)));
  if(owner&&current.status==='waiting'){
   const entry=form('assignment-'+id);const assign=()=>{let v;try{v=selected(entry);}catch(e){return warn(e.message);}
    if(!available({...current,...v}))return;
    write('assign',{id,...v},tr('已安排。','Assigned.'),entry.clear);};
   const taken=slots.filter(r=>r.day===current.day&&r.begin<current.end&&r.end>current.begin);
   const busyNames=[...new Set(taken.flatMap(slot=>resources(slot)))];
   const availability=busyNames.length?mark(box('caution',tr('此时段已占用 · ','Already booked · ')+busyNames.join(' / ')),'busy'):null;
   root.append(box('section',availability,resourceForm(entry),act('assign',tr('确认安排','Assign'),assign,true)));
  }
  if(assigned&&!worker)top.append(note(tr(`切换至${b.worker}身份办理领用和完工。`,`Switch to ${b.worker} to issue supplies and finish.`)));
  if(worker){
   const use=form('issue-'+id),complete=form('finish-'+id);
   const issue=()=>{const material=use.val('material',stock[0].id),item=stock.find(m=>m.id===material),units=whole(use.val('units','1'));
    if(!(units>0))return warn(tr('领用数量须为正整数。','Enter a positive whole amount.'));
    if(!item||units>item.units)return warn(tr(`${item?.name??''}库存不足，尚未领用。`,`Insufficient stock for ${item?.name??''}.`));
    write('issue'+employee.suffix,{id,event:crypto.randomUUID(),material,units},tr('已领用。','Issued.'),use.clear);};
   const finish=()=>{const fields=b.adjust?{extra:cents(complete.val('extra','0')),discount:cents(complete.val('discount','0'))}:{};
    if(b.requireIssue&&!issuesFor(current).length)return warn(tr('先领用物料再完工。','Record supplies before completion.'));
    if(b.adjust&&(fields.extra===null||fields.discount===null||current.total+fields.extra-fields.discount<current.paid))return warn(tr('请核对费用。合计不可低于已收金额。','Check the charges. Total cannot fall below what has already been paid.'));
    write('finish'+employee.suffix,{id,...fields},tr('已完工。','Completed.'),complete.clear);};
   const fields=box('actions');if(b.adjust)fields.append(complete.field('extra',tr('现场加项（元）','Extras'),'text','0'),complete.field('discount',tr('优惠（元）','Discount'),'text','0'));
   fields.append(act('finish',tr('确认完工','Complete'),finish,true));
   root.append(box('section',box('actions',use.field('material',tr('物料','Material'),stock.map(m=>[m.id,`${m.name} · ${money(m.price)} / ${m.unit}`]),stock[0].id),use.field('units',tr('数量','Quantity'),'whole','1'),act('issue',tr('确认领用','Issue'),issue)),fields));
  }
  if(current.status==='due'&&roleId===policy.cashier){const entry=form('pay-'+id+'-'+current.paid),defaultAmount=(due/100).toFixed(2);
   const collect=()=>{const amount=b.partial?cents(entry.val('amount',defaultAmount)):due;
    if(!(amount>0&&amount<=due))return warn(tr('请输入大于零且不超过余额的金额。','Use a positive amount up to the balance.'));
    write('pay',{id,event:crypto.randomUUID(),amount,note:entry.val('note')},tr('已登记收款。','Payment saved.'),entry.clear);};
   root.append(box('section',box('actions',b.partial?entry.field('amount',tr('本次金额（元）','Amount'),'text',defaultAmount):null,b.partial?entry.field('note',tr('备注（选填）','Note (optional)')):null,
    act('pay',b.partial?tr('登记收款','Record payment'):tr('收清 ','Collect ')+money(due),collect,true))));
  }
  const receipts=payments.filter(m=>m.parent===id);
  if(current.deposit>0)receipts.unshift({amount:current.deposit,note:tr('定金','Deposit')});
  if(receipts.length)root.append(mark(box('section',head(tr('收款记录','Payments')),...receipts.map(m=>box('bar',el('strong','',money(m.amount)),note(m.note)))),'payments'));
  const usage=issuesFor(current);if(usage.length)top.append(note(usage.map(e=>`${stock.find(m=>m.id===e.material)?.name} × ${e.units}`).join(' · ')));
  root.append(inventory());
  if(owner&&b.cancel&&!usage.length&&['waiting','booked'].includes(current.status))root.append(act('cancel',tr('取消安排','Cancel booking'),()=>{if(confirm(tr('取消并释放人员及设备？','Cancel and release resources?')))write('cancel',{id},tr('已取消。','Cancelled.'));}));
  return root;
 }
 return {render,reset};
}
const memberRole='role.member';
