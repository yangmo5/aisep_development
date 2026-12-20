import {deskControls} from './desk-controls.js';
import {fulfillmentRole,gradeAmounts,shipmentPrice} from '../shared/fulfillment.js';
import {moneyUnits} from '../shared/sharing.js';
import {businessDay} from '../shared/orders.js';
const uuid=()=>crypto.randomUUID(),fixed=n=>(n/100).toFixed(2),code=r=>'B'+String(r.serial).padStart(4,'0');
const iso=day=>new Date(day*86400000).toISOString().slice(0,10);
const within=n=>Number.isInteger(n)&&n>=0&&n<=10000000;
export function createGradeView(options){
 const {tr,mark,el,box,act,note,head,today,start,reset}=deskControls(options,'grade');
 function render(data,busy,error){
  const {title,root,plan:p,roleId,form,write,feedback,warn,fact,change,keepView,saved}=start(data,busy,error);
  const {rows,sales=[],payments=[]}=data.surface,[front,sort,cash]=p.roles.map(label=>fulfillmentRole(p.roles.indexOf(label))===roleId);
  const batch=rows.find(r=>r.id===saved.active)??rows.at(-1),adding=front&&(!batch||saved.new);
  const weight=v=>`${fixed(v)} ${p.unit}`,money=v=>'¥'+fixed(v);
  const phase=r=>({pending:tr('待收运','Pending'),weighed:tr('待分拣','Weighed'),graded:tr('已入库','In stock'),cancelled:tr('已取消','Cancelled')})[r.status];
  const controls=box('actions');if(front&&!adding)controls.append(act('new',tr('新建批次','New lot'),()=>change({new:true}),true));
  const titleBar=box('bar',el('h2','sv-title',title),controls);root.append(titleBar);feedback();
  if(adding){const draft=form('book'),{field,val}=draft;
   const post=()=>{const name=val('name'),date=val('day',today()),planned=moneyUnits(val('planned'));
    if(!name||!businessDay(date)||!within(planned)||planned<=0)return warn(tr('请填写来源、日期和大于零的预计重量，最多两位小数。','Enter source, date and positive planned weight with up to two decimals.'));
    const id=uuid();write('book',{id,name,day:Date.parse(date+'T00:00:00Z')/86400000,planned,memo:val('memo')},tr('已登记，等待称重。','Saved. Ready to weigh.'),()=>{draft.clear();keepView({new:false,active:id});});};
   root.append(box('section',head(tr('登记到货','Incoming lot')),box('grid',field('name',tr('来源站点','Source')),field('day',tr('收运日期','Date'),'date',today()),field('planned',tr('预计重量','Expected')+' · '+p.unit),field('memo',tr('备注（选填）','Note (optional)'))),box('actions',act('book',tr('登记','Register'),post,true),batch?act('back',tr('返回','Back'),()=>change({new:false})):null)));return root;}
  if(!batch){root.append(note(tr(`请切换至${p.roles[0]}登记到货。`,`Switch to ${p.roles[0]} to register an arrival.`)));return root;}
  if(rows.length>1){const select=mark(el('select','sv-input'),'batches');select.setAttribute('aria-label',tr('批次','Lots'));for(const r of rows)select.add(new Option(`${code(r)} · ${r.name} · ${phase(r)}`,r.id));select.value=batch.id;select.onchange=()=>change({active:select.value});controls.prepend(select);}
  const {id,status,net}=batch,available=gradeAmounts(p,batch),orders=sales.filter(s=>s.lot===id);
  const overview=mark(box('section',box('bar',head(`${code(batch)} · ${batch.name}`),el('span','sv-state',phase(batch))),note([iso(batch.day),batch.memo].filter(Boolean).join(' · '))), 'overview');
  if(net)overview.append(box('facts',fact(tr('毛重','Gross'),weight(batch.gross)),fact(tr('皮重','Tare'),weight(batch.tare)),fact(tr('净重','Net'),weight(net))));
  else overview.append(note(tr('预计重量 · ','Planned · ')+weight(batch.planned)));
  root.append(overview);
  if(status==='cancelled')return root;
  if(status==='pending'){
   if(!front){root.append(note(tr(`等待${p.roles[0]}登记称重。`,`Waiting for ${p.roles[0]} to weigh the lot.`)));return root;}
   const entry=form('weigh-'+id),preview=mark(note(''),'net'),read=()=>[moneyUnits(entry.val('gross')),moneyUnits(entry.val('tare','0'))];
   const update=()=>{const [gross,tare]=read();preview.textContent=within(gross)&&within(tare)&&gross>tare?tr('净重 · ','Net · ')+weight(gross-tare):tr('毛重需大于皮重。','Gross must exceed tare.');};
   const post=()=>{const [gross,tare]=read();if(!within(gross)||!within(tare)||gross<=tare)return warn(tr('请核对称重。毛重必须大于皮重，最多两位小数。','Check the weights. Gross must exceed tare, up to two decimals.'));
    write('weigh',{id,gross,tare},tr('已称重，可分拣。','Weighed. Ready to grade.'),entry.clear);};
   root.append(box('section',box('grid',entry.field('gross',tr('毛重','Gross')+' · '+p.unit,'text','',update),entry.field('tare',tr('皮重','Tare')+' · '+p.unit,'text','0',update)),preview,
    box('actions',act('weigh',tr('确认称重','Weigh in'),post,true),act('cancel',tr('取消批次','Cancel lot'),()=>{if(confirm(tr('确定取消此批？','Cancel this lot?')))write('cancel',{id},tr('已取消。','Cancelled.'),entry.clear);})))) ;update();return root;
  }
  if(status==='weighed'){
   if(!sort){root.append(note(tr(`切换至${p.roles[1]}填写分级重量。`,`Switch to ${p.roles[1]} to enter grade weights.`)));return root;}
   const draft=form('grade-'+id),preview=mark(note(''),'loss');
   const quantities=()=>p.grades.map((_,i)=>moneyUnits(draft.val('q'+(i+1),'0')));
   function check(){const q=quantities();if(!q.every(within))return tr('各级重量不得为负，最多两位小数。','Use nonnegative weights with up to two decimals.');
    const loss=net-q.reduce((a,b)=>a+b,0);if(loss<0)return tr('合计超过净重。','Total exceeds net weight.');
    if(loss*100>net*p.loss)return tr(`损耗超过 ${p.loss}%，未增加库存。`,`Loss exceeds ${p.loss}%. Stock unchanged.`);}
   const update=()=>{const loss=net-quantities().reduce((a,b)=>a+b,0);preview.textContent=check()??tr(`实际损耗 ${weight(loss)} · ${(loss*100/net).toFixed(2)}%`,`Loss ${weight(loss)} · ${(loss*100/net).toFixed(2)}%`);};
   const post=()=>{if(check())return warn(check());const values=Object.fromEntries(quantities().map((v,i)=>['q'+(i+1),v]));write('grade',{id,...values},tr('已按等级入库。','Stock added by grade.'),draft.clear);};
   root.append(box('section',head(tr(`分拣 · 损耗上限 ${p.loss}%`,`Grade · ${p.loss}% maximum loss`)),box('grid',...p.grades.map((name,i)=>draft.field('q'+(i+1),name+' · '+p.unit,'text','0',update))),preview,act('grade',tr('确认入库','Post stock'),post,true)));update();return root;
  }
  const balances=mark(box('section',head(tr('可用库存','Available stock')),box('facts',...p.grades.map((name,i)=>fact(name,weight(available[i]))))),'stock');root.append(balances);
  if(!cash){root.append(note(tr(`切换至${p.roles[2]}办理出库和收款。`,`Switch to ${p.roles[2]} to ship and record payment.`)));return root;}
  const original=available.map((n,i)=>n+orders.reduce((a,r)=>a+r['q'+(i+1)],0));
  balances.append(note(tr('分拣入库 · ','Originally graded · ')+original.map((n,i)=>p.grades[i]+' '+fixed(n)).join(' / ')+' '+p.unit));
  const newSale=orders.length===0||saved.order;
  if(!newSale)controls.append(act('sale',tr('新建出库单','New shipment'),()=>change({order:true}),true));
  if(newSale){
   const draft=form('ship-'+id),preview=mark(el('strong','sv-code'),'quote');
   const read=()=>{const values={};
    for(const [i,label]of p.grades.entries()){const key=i+1,q=moneyUnits(draft.val('q'+key,'0')),price=moneyUnits(draft.val('p'+key,'0'));
     if(!within(q)||!within(price)||(q&&price===0))return {error:tr('请核对出库重量和单价，最多两位小数。','Check quantities and prices, up to two decimals.')};
     if(q>available[i])return {error:tr(`${label} 仅可用 ${weight(available[i])}，整单未出库。`,`Only ${weight(available[i])} ${label} available. No shipment recorded.`)};
     values['q'+key]=q;values['p'+key]=price;
    }
    const total=shipmentPrice(p,values);return {...values,total};};
   const update=()=>{const q=read();preview.textContent=q.error??tr('应收 · ','Due · ')+money(q.total);};
   const post=()=>{const q=read(),buyer=draft.val('buyer');if(q.error)return warn(q.error);if(!buyer||q.total<=0)return warn(tr('请填写买家和有效的出库重量、单价。','Enter buyer, positive shipment weight and unit price.'));
    write('ship',{id:uuid(),lot:id,buyer,...q},tr('已出库，已登记应收。','Shipped and recorded amount due.'),()=>{draft.clear();keepView({order:false});});};
   const bill=box('section',head(tr('销售出库','Shipment')),draft.field('buyer',tr('买家','Buyer')));
   for(const [i,label]of p.grades.entries())bill.append(box('grid',draft.field('q'+(i+1),label+' · '+p.unit,'text','0',update),draft.field('p'+(i+1),tr('单价','Unit price')+' · ¥/'+p.unit,'text','0',update)));
   bill.append(box('bar',preview,box('actions',act('ship',tr('确认出库','Ship'),post,true),orders.length?act('return',tr('返回','Back'),()=>change({order:false})):null)));update();root.append(bill);
  }
  const due=orders.reduce((a,s)=>a+s.total-s.paid,0);
  if(orders.length)root.append(box('bar',head(tr('出库单','Shipments')),el('strong','sv-code',tr('本批待收 · ','Outstanding · ')+money(due))));
  for(const s of orders.toReversed()){
   const balance=s.total-s.paid,boxTitle=balance?s.paid?tr('部分收款','Partly paid'):tr('待收款','Due'):tr('已结清','Paid');
   const bill=mark(box('section',box('bar',head(s.buyer),el('span',balance?'sv-alert':'sv-state',boxTitle)),
    note(gradeAmounts(p,s).map((v,i)=>v?p.grades[i]+' '+weight(v)+' × '+money(s['p'+(i+1)]):null).filter(Boolean).join(' / ')),
    box('facts',fact(tr('应收','Total'),money(s.total)),fact(tr('已收','Received'),money(s.paid)),fact(tr('待收余额','Balance'),money(balance)))),'sale-'+s.id);
   if(balance){const draft=form('pay-'+s.id+'-'+s.paid);const collect=()=>{const amount=p.partial?moneyUnits(draft.val('amount',fixed(balance))):balance;
    if(!(amount>0&&amount<=balance))return warn(tr(`金额应大于零且不超过余额 ${money(balance)}。`,`Enter an amount above zero up to ${money(balance)}.`));
    write('pay',{id:s.id,event:uuid(),amount},tr('收款已登记。','Payment saved.'),draft.clear);};
    bill.append(box('actions',p.partial?draft.field('amount',tr('本次收款','Amount'),'text',fixed(balance)):null,act('pay-'+s.id,p.partial?tr('登记收款','Post payment'):tr('全额收清','Paid in full'),collect,true)));}
   const receipts=payments.filter(e=>e.sale===s.id);if(receipts.length)bill.append(note(tr('收款记录 · ','Payments · ')+receipts.map(e=>money(e.amount)).join(' / ')));
   root.append(bill);
  }
  return root;
 }
 return {render,reset};
}
