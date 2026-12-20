import {deskControls} from './desk-controls.js';
import {workRoles} from '../shared/work-order.js';
const money=v=>'¥'+(v/100).toFixed(2);
function cents(v){
 if(!/^\d+(?:\.\d{1,2})?$/u.test(v))return null;
 const [a,b='']=v.split('.'),n=Number(a+b.padEnd(2,'0'));return Number.isSafeInteger(n)&&n>0?n:null;
}
export function createWorkOrderView(options){
 const {tr,el,act,box,mark,head,note,start,whole,reset}=deskControls(options,'job');
 function render(data,busy,error){
  const {title,root,plan:p,roleId,form,saved,keepView,change,write,feedback,warn,fact}=start(data,busy,error);
  const {rows,parts,lines,payments}=data.surface,[desk,worker,cashier]=workRoles(p).map(r=>r===roleId),newID=()=>crypto.randomUUID();
  const row=rows.find(r=>r.id===saved.selected)??rows.at(-1),adding=desk&&(saved.new||!row);
  const [open,working,ready,closed]=p.stages,status={open,working,ready,closed,cancelled:tr('已取消','Cancelled')};
  const updated=tr('工单已更新。','Job updated.');
  root.append(box('bar',el('h2','sv-title',title),desk&&!adding?act('new',tr('新建工单','New job'),()=>change({new:true}),true):null));feedback();
  if(worker||parts.length){
   const stock=mark(box('section',head(p.part+tr('库存',' inventory'))),'stock-list');
   for(const [i,part] of parts.entries())stock.append(box('bar',el('strong','',part.name),note(money(part.price)),mark(el('span','sv-state',tr(`可用 ${part.stock}`,`${part.stock} available`)),'stock'+i)));
   if(worker){const {field,val,clear}=form('stock');const panel=el('details','');panel.open=!parts.length||saved.stock;panel.ontoggle=()=>{if(panel.isConnected)keepView({stock:panel.open});};
    const save=()=>{const name=val('partName'),price=cents(val('price')),stock=whole(val('quantity'));
     if(!name||parts.some(r=>r.name===name)||!price||!(stock>=0))return warn(tr('请输入未用过的名称、非负整数库存及正数单价。','Use a new name, nonnegative whole stock and a positive unit price.'));
     write('stock',{id:newID(),name,price,stock},tr('已登记库存。','Stock saved.'),()=>{clear();keepView({stock:false});});};
    panel.append(el('summary','',tr('新增','Add ')+p.part),box('fields',field('partName',p.part),field('quantity',tr('库存','Stock'),'whole'),field('price',tr('单价','Unit price'))),act('stock',tr('登记库存','Save stock'),save));stock.append(panel);}
   root.append(stock);
  }
  if(adding){const {field,val,clear}=form('register'),create=()=>{const customer=val('customer'),asset=val('asset'),issue=val('issue');if(!customer||!asset||!issue)return warn(tr('请填全工单信息。','Complete the job details.'));
    const id=newID();write('register',{id,customer,asset,issue},tr('已开单。','Job created.'),()=>{clear();keepView({selected:id,new:false});});};
   root.append(box('section',head(tr('登记工单','Register job')),box('fields',field('customer',tr('客户','Customer')),field('asset',p.asset)),field('issue',p.issue),box('actions',act('register',tr('开单','Save job'),create,true),row?act('back',tr('取消','Cancel'),()=>change({new:false})):null)));return root;}
  if(!row){root.append(note(tr(`由${p.owner}创建第一张工单。`,`Start a job as ${p.owner}.`)));return root;}
  const ref=r=>'#'+String(rows.indexOf(r)+1).padStart(4,'0');
  if(rows.length>1){const select=mark(el('select','sv-input'),'select');select.setAttribute('aria-label',tr('选择工单','Choose a job'));for(const r of rows.slice().reverse())select.add(new Option(`${ref(r)} · ${r.customer} · ${r.asset} · ${status[r.status]}`,r.id));select.value=row.id;select.onchange=()=>change({selected:select.value});root.append(select);}
  const {id,total,paid}=row,due=total-paid,cancelled=row.status==='cancelled',pending=row.decision==='pending',unlocked=!cancelled&&row.status!=='closed',editable=worker&&['working','open'].includes(row.status);
  const current=lines.filter(l=>l.order===id),issued=current.filter(l=>l.part&&!l.returned),labor=current.filter(l=>!l.part).reduce((s,l)=>s+l.amount,0);
  const panel=box('section',box('bar',head(`${ref(row)} · ${row.customer} · ${row.asset}`),mark(el('span','sv-state',status[row.status]),'state')),note(row.issue));
  const metric=(k,label,v)=>mark(fact(label,money(v)),k);
  panel.append(box('facts',metric('total',cancelled?tr('原金额','Original'):tr('工单金额','Total'),total),metric('paid',tr('已收','Paid'),paid),metric('due',tr('余额','Due'),cancelled?0:due)));
  if(pending&&unlocked){panel.append(box('caution',tr('尚未确认报价，只能登记检测工时。','Awaiting confirmation. Inspection charges only.')));
   if(desk)panel.append(act('accept',tr('客户已确认','Customer confirmed'),()=>write('accept',{id},updated),true));}
  if(row.decision==='approved')panel.append(note(tr('客户已确认','Customer confirmed')));
  if(current.length){panel.append(head(tr(`明细 · 工时 ${money(labor)} · ${p.part} ${money(total-labor)}`,`Labor ${money(labor)} · ${p.part} ${money(total-labor)}`)));
   for(const [i,l] of current.entries()){
    const card=mark(box('bar',note(`${l.name}${l.part?' × '+l.units:''}`),el('strong','',money(l.amount))),'line'+i);
    if(l.returned)card.append(note(tr('已退库','Returned')));
    else if(editable&&l.part)card.append(act('return'+i,tr('退库','Return'),()=>paid>total-l.amount?warn(tr('退回后已收款将超额。','This would overpay the order.')):write('return',{id,line:l.id},tr('已退回库存。','Stock restored.'))));
    panel.append(card);
   }
  }root.append(panel);
  if(editable){
   const {field,val,clear}=form((pending?'inspection':'work')+id);
   const add=()=>{const amount=cents(val('cost'));
    if(pending){if(!amount)return warn(tr('请填写检测金额。','Enter the inspection charge.'));
     return write('inspect',{id,line:newID(),amount},updated,clear);}
    const name=val('service');if(!name||!amount)return warn(tr('请填写工时项目与金额。','Enter a service and a positive amount.'));
    write('labor',{id,line:newID(),name,amount},updated,clear);};
   const inputs=box('section',head(pending?tr('检测工时','Inspection charges'):p.labor),box('fields',pending?null:field('service',p.labor),field('cost',tr('金额','Amount')),act('labor',pending?tr('记检测费','Add inspection'):tr('记工时','Add labor'),add)));
   if(parts.length){const entry=form('issue'+id),first=parts[0].id;
    const issue=()=>{if(pending)return warn(tr('请先由接待确认客户同意。','Request confirmation first.'));
     const part=parts.find(r=>r.id===entry.val('part',first)),units=whole(entry.val('units','1'));
     if(!part||!(units>0))return warn(tr('请选择项目并输入正整数。','Select an item and enter a positive whole number.'));
     if(units>part.stock)return warn(tr(`${part.name} 库存不足，仅剩 ${part.stock}。`,`Only ${part.stock} of ${part.name} available.`));
     write('issue',{id,line:newID(),units,part:part.id},tr('已领用并扣除库存。','Issued from stock.'),entry.clear);};
    const button=act('issue',tr('领用','Issue'),issue,true);button.disabled=pending;
    inputs.append(box('fields',entry.field('part',p.part,parts.map(q=>[q.id,q.name]),first),entry.field('units',tr('数量','Quantity'),'whole','1'),button));}
   const finish=act('finish',tr('确认完工','Finish'),()=>write('finish',{id},updated),true);finish.disabled=!total||pending;inputs.append(box('actions',finish));root.append(inputs);
  }
  if(cashier&&unlocked){const {val,field,clear}=form('cash'+id),cash=box('section',head(tr('收款和交付','Payment and pickup')));
   if(due>0){const pay=()=>{const amount=cents(val('amount'));if(!amount||amount>due)return warn(tr(`收款应为正数，最多 ${money(due)}。`,`Enter up to ${money(due)}.`));write('pay',{id,event:newID(),amount},tr('已入账。','Payment recorded.'),clear);};
    cash.append(box('fields',field('amount',tr('本次金额','Payment')),act('pay',tr('收款','Pay'),pay,true)));}
   const deliver=act('deliver',closed,()=>write('deliver',{id},updated),true);deliver.disabled=!!due||row.status!=='ready';cash.append(box('actions',deliver,deliver.disabled?note(tr('请先完工并结清。','Finish work and settle the balance first.')):null));root.append(cash);}
  const ledger=payments.filter(e=>e.order===id);if(ledger.length){const list=box('section',head(tr('收款明细','Payments')));for(const e of ledger)list.append(box('bar',note(e.amount>0?tr('收款','Paid'):tr('退款','Refund')),el('strong','',money(e.amount))));root.append(list);}
  if(desk&&unlocked)root.append(box('actions',act('cancel',tr('取消工单','Cancel order'),()=>{if(confirm(tr(`确认取消 ${ref(row)}？将退回 ${issued.length} 笔用料，退款 ${money(paid)}。`,`Cancel ${ref(row)}, restore ${issued.length} issued lines and refund ${money(paid)}?`)))write('cancel',{id,event:newID()},tr('已取消，记录保留。','Cancelled. Records retained.'));})));
  return root;
 }
 return {render,reset};
}
