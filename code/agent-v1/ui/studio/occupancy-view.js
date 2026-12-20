import {deskControls} from './desk-controls.js';
import {businessDay} from '../shared/orders.js';
const day=s=>businessDay(s)?Date.parse(s+'T00:00:00Z')/86400000:NaN;
const date=d=>new Date(d*86400000).toISOString().slice(0,10);
const span=(a,b)=>`${date(a)} → ${date(b)}`;
export function createOccupancyView(options){
 const {tr,el,act,mark,box,head,note,money,today,whole,start,reset}=deskControls(options,'stay');
 function render(data,busy,error){
  const {plan:p,roleId,title,root,saved,keepView,change,form,send,feedback,warn,fact}=start(data,busy,error);
  const {rows,orders=[],extras=[],history=[],payments=[]}=data.surface;
  const role=p.roles[['role.owner','role.manager','role.cleaner'].indexOf(roleId)],desk=role===p.roles[0]||role===p.roles[1],house=role===p.roles[2]||role===p.roles[1];
  const labels={free:tr('可用','Free'),dirty:tr('待清扫','To clean'),maintenance:tr('维修中','Under repair'),in:tr('已入住','In use'),done:tr('已退房','Checked out'),booked:tr('已预订','Booked')};
  const inclusive=Number(p.inclusive),duration=(a,b)=>b-a+inclusive,unitOfTime=p.inclusive?tr('天',' days'):tr('晚',' nights');
  const unit=rows.find(v=>v.id===saved.unit)??rows[0];
  const forUnit=orders.filter(o=>o.unit===unit.id),current=forUnit.find(o=>o.id===saved.order)??forUnit.find(o=>o.status==='in')??forUnit.at(-1);
  const fresh=desk&&(saved.new||!current),tools=box('actions');
  if(desk&&!fresh)tools.append(act('new',tr('新建预订','New booking'),()=>change({new:true}),true));
  root.append(box('bar',el('h2','sv-title',title),tools));feedback();
  const cards=mark(box('units'),'units');
  for(const v of rows){const b=act('unit-'+v.id,'',()=>change({unit:v.id,order:null,new:false}));b.className='sv-tile';b.setAttribute('aria-pressed',String(unit.id===v.id));
   b.append(el('strong','',v.id),el('span',v.status==='dirty'||v.status==='maintenance'?'sv-alert':'sv-state',labels[v.status]));cards.append(b);}
  root.append(cards);
  if(unit.note)root.append(box('bad',unit.note));
  if(house&&unit.status!=='in'&&(p.maintenance||unit.status==='dirty')){
   const panel=mark(box('section',head(unit.id+' · '+labels[unit.status])),'work');
   if(unit.status==='dirty')panel.append(act('clean',tr('完成清扫','Finish cleaning'),()=>send('clean',{id:unit.id},tr('清扫完成，已恢复可用。','Ready for the next arrival.')),true));
   if(p.maintenance){const repair=unit.status!=='maintenance',{field,val,clear}=form('repair-'+unit.id);
    if(repair)panel.append(field('note',tr('维修备注','Repair note')));
    panel.append(act('repair',repair?tr('登记维修','Start repair'):tr('维修完成','Finish repair'),()=>{
     const note=repair?val('note'):'';if(repair&&!note)return warn(tr('请填写维修备注。','Enter a repair note.'));
     send('maintenance',{id:unit.id,repair,note},repair?tr('已登记维修，暂停新预订。','New bookings are on hold.'):tr('维修完成，已恢复可用。','Repairs complete. Available again.'),clear);
    }));}
   root.append(panel);
  }
  if(house&&history.length){const log=el('details','sv-detail');log.append(el('summary','',tr('清扫和维护记录','Turnover history')));
   for(const row of history.slice().reverse())log.append(box('bar',row.unit+' · '+labels[row.status]+' '+row.note,note(new Date(row.at*60000).toLocaleString())));root.append(log);}
  if(!desk){if(!house||unit.status==='free'&&!p.maintenance)root.append(note(tr('选择需要处理的房间。退房后可登记清扫。','Select a unit to clean after checkout.')));return root;}
  const startDay=Number.isInteger(saved.startDay)?saved.startDay:current?.start??day(today());
  if(orders.length){
   const panel=mark(box('calendar'),'calendar'),bar=box('bar',act('prev',tr('上周','Previous'),()=>change({startDay:startDay-7})),
    el('strong','',span(startDay,startDay+6)),act('next',tr('下周','Next'),()=>change({startDay:startDay+7})));
   const grid=box('week');grid.append(act('today',tr('今天','Today'),()=>change({startDay:day(today())})));
   for(let i=0;i<7;i++)grid.append(el('small','',date(startDay+i).slice(5)));
   for(const row of rows){
    grid.append(el('strong','',row.id));let d=startDay;
    while(d<startDay+7){const pos=d;
     const o=orders.find(v=>v.unit===row.id&&v.start<=pos&&pos<v.end+inclusive);
     if(!o){grid.append(el('span','sv-quiet',''));d++;continue;}
     const until=Math.min(o.end+inclusive,startDay+7),block=act('interval-'+o.id,o.customer,()=>change({unit:o.unit,new:false,order:o.id}));
     block.className='sv-interval';block.dataset.state=o.status;block.style.gridColumn='span '+(until-d);
     block.title=[o.unit,o.customer,span(o.start,o.end),labels[o.status]].join(' · ');block.setAttribute('aria-label',block.title);grid.append(block);d=until;
    }
   }panel.append(bar,grid);root.append(panel);
  }
  if(fresh){
   const initial=day(today()),arrival=date(initial),departure=date(initial+1),{field,val,clear}=form('book-'+unit.id);
   const preview=mark(note(''),'quote');
   function values(){const start=day(val('start',arrival)),end=day(val('end',departure)),rate=whole(val('rate')),deposit=whole(val('deposit','0'));
    return {unit:unit.id,customer:val('customer'),start,end,rate,deposit};}
   function quote(){const {start,end,rate,deposit}=values(),len=duration(start,end),cost=len*rate;
    preview.textContent=len>0&&rate>0&&deposit>=0?`${len}${unitOfTime} · ${tr('基本费用','Base')} ${money(cost)} · ${tr('押金','Deposit')} ${money(deposit)}`:
     (p.inclusive?tr('首尾两天都计费。','Both dates are charged.'):tr('按日期差计费，离开当日可以接下一单。','Departure day is free for a new booking.'));}
   const book=()=>{const v=values(),len=duration(v.start,v.end);
    if(!v.customer||!(v.rate>0&&v.deposit>=0&&len>0&&Number.isSafeInteger(len*v.rate)))return warn(tr('核对姓名、日期和金额。单价为正整数，押金可为零。','Check name, dates, a positive whole rate and a nonnegative deposit.'));
    if(unit.status==='maintenance')return warn(unit.id+tr(' 维修中，完成后再试。已保留输入。',' is being repaired. Try again once available. Draft retained.'));
    const hit=forUnit.find(o=>o.start<v.end+inclusive&&v.start<o.end+inclusive);
    if(hit)return warn(`${unit.id} · ${span(hit.start,hit.end)} ${tr('已有预订，请调整日期。','is already booked. Change the dates.')}`);
    const id=crypto.randomUUID();send('book',{...v,id},unit.id+tr(' 预订成功。',' booked.'),()=>{keepView({order:id,startDay:v.start,new:false});clear();});
   };
   root.append(box('section',head(`${unit.id} · ${tr('新建预订','New booking')}`),
    box('grid',field('customer',tr('客户姓名','Customer')),field('start',tr('入住日','Arrival'),'date',arrival,quote),field('end',tr('离店日','Departure'),'date',departure,quote),
     field('rate',p.inclusive?tr('每日单价','Daily rate'):tr('每晚单价','Nightly rate'),'whole','',quote),field('deposit',tr('已收押金','Deposit received'),'whole','0',quote)),preview,
    box('actions',act('book',tr('确认预订','Book'),book,true),current?act('cancel',tr('返回订单','Back'),()=>change({new:false})):null)));quote();return root;
  }
  if(forUnit.length>1){const picker=el('select','sv-input');picker.setAttribute('aria-label',tr('订单','Booking'));
   for(const o of forUnit.slice().reverse())picker.add(new Option(`${o.customer} · ${span(o.start,o.end)} · ${labels[o.status]}`,o.id));
   picker.value=current.id;picker.onchange=()=>{const o=forUnit.find(v=>v.id===picker.value);change({order:o.id,startDay:o.start});};root.append(mark(picker,'select'));}
  const o=current,id=o.id,done=o.status==='done',length=duration(o.start,o.end),credit=p.deposit==='credit';
  const ledger=payments.filter(e=>e.order===id),paid=ledger.reduce((n,v)=>n+v.amount-v.returned,0),due=done?0:o.total-(credit?o.deposit:0);
  const summary=mark(box('section',box('bar',head(`${o.unit} · ${o.customer}`),el('span','sv-state',labels[o.status])),note(`${span(o.start,o.end)} · ${length}${unitOfTime} × ${money(o.rate)} = ${money(length*o.rate)}`)),'invoice');
  for(const e of extras.filter(e=>e.order===id))summary.append(box('bar',el('span','',`${e.name} · ${e.count} × ${money(e.price)}`),el('strong','',money(e.count*e.price))));
  summary.append(box('facts',fact(tr('总账','Total'),money(o.total)),fact(tr('押金','Deposit'),money(o.deposit)),fact(tr('实收','Received'),money(paid)),fact(due<0?tr('应退','Refund'):tr('尾款','Balance'),money(Math.abs(due)))));
  if(!credit&&!done&&o.deposit)summary.append(note(tr('结账时另退押金 ','Also return the deposit of ')+money(o.deposit)));
  if(ledger.length){const log=el('details','sv-detail');log.append(el('summary','',tr('收付款记录','Transactions')));
   for(const e of ledger)log.append(box('bar',note(new Date(e.at*60000).toLocaleString()),money(e.amount)+(e.returned?' · '+tr('退押金 ','Deposit returned ')+money(e.returned):'')));summary.append(log);}
  root.append(summary);
  if(o.status==='booked')summary.append(act('arrive',tr('办理入住','Check in'),()=>unit.status==='free'?send('arrive',{id},tr('已办理入住。','Checked in.')):warn(unit.id+' · '+labels[unit.status]),true));
  if(o.status==='in'){
   const extra=form('extra-'+id),settle=form('settle-'+id+'-'+due);
   const add=()=>{const name=extra.val('name'),count=whole(extra.val('count','1')),price=whole(extra.val('price'));
    if(!name||!(count>0&&price>=0&&Number.isSafeInteger(o.total+price*count)))return warn(tr('请填项目、正整数数量和非负整数单价。','Enter an item, a positive count and a nonnegative whole price.'));
    send('extra',{id,name,count,price},`${name} · +${money(count*price)}`,extra.clear);};
   root.append(box('section',box('grid',extra.field('name',tr('消费项目','Item')),extra.field('count',tr('数量','Quantity'),'whole','1'),extra.field('price',tr('单价','Unit price'),'whole')),act('add',tr('记消费','Add charge'),add)));
   const finish=()=>{const amount=whole(settle.val('amount',Math.abs(due)));
    if(amount!==Math.abs(due))return warn((due<0?tr('应退 ','Refund '):tr('还需收取 ','Collect '))+money(Math.abs(due)));
    send('settle',{id,amount:due},tr('已结清。','Settled.'),settle.clear);};
   root.append(box('actions',settle.field('amount',due<0?tr('退款金额','Refund'):tr('收款金额','Collect'),'whole',Math.abs(due)),act('settle',tr('结清退房','Settle and check out'),finish,true)));
  }
  return root;
 }
 return {render,reset};
}
