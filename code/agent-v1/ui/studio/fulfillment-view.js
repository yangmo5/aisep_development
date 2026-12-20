import {createGradeView} from './grade-view.js';
import {createInputOrders} from './input-orders-view.js';
import {deskControls} from './desk-controls.js';
import {due,quoteBatch,fulfillmentRole} from '../shared/fulfillment.js';

export function createFulfillmentView(options){
 const {tr,el,act,mark,box,head,note,money,whole,start,reset}=deskControls(options,'supply');
 let inputEditor,gradeEditor;
 function render(data,busy,error){
  if(data.surface.plan.mode==='grading')return (gradeEditor??=createGradeView(options)).render(data,busy,error);
  if(data.surface.plan.mode==='inputs')return (inputEditor??=createInputOrders(options)).render(data,busy,error);
  const {plan:p,roleId,root,title,form,tabs,send,write,feedback,change,keepView,saved,warn,fact}=start(data,busy,error);
  const {rows:stock,materials,orders,batches,payments}=data.surface;
  const role=p.roles.find((_,i)=>fulfillmentRole(i)===roleId),owner=role===p.roles[2];
  const sales=role===p.roles[0]||owner,factory=role===p.roles[1]||owner;
  const production=factory&&(!sales||saved.production),entries=production?batches:orders;
  const selectedKey=production?'batch':'order',freshKey=selectedKey+'New';
  const current=entries.find(o=>o.id===saved[selectedKey])??entries.at(-1),fresh=!current||saved[freshKey];
  const name=production?tr('生产批次','Batch'):tr('订单','Order'),lookup=id=>stock.find(s=>s.id===id);
  const status={draft:tr('草稿','Draft'),confirmed:tr('已确认','Confirmed'),shipped:tr('已发货','Dispatched'),paid:tr('已收款','Paid'),cancelled:tr('已取消','Cancelled'),working:tr('生产中','In progress'),done:tr('已入库','Received')};
  root.append(box('bar',el('h2','sv-title',title),fresh?null:act('new',tr('新建','New ')+name,()=>change({[freshKey]:true}),true)));
  if(sales&&factory)root.append(tabs([['sales',tr('销售','Orders'),!production,()=>change({production:false})],['production',tr('生产','Production'),production,()=>change({production:true})]]));
  feedback();
  const balances=mark(box('section',head(tr('成品库存','Finished stock'))),'balances');
  for(const item of stock)balances.append(box('bar',el('strong','',item.name),note(`${tr('可用','Available')} ${item.free} ${item.unit}${p.reserve?' · '+tr('预占','Held')+' '+item.held:''} · ${money(item.price)}/${item.unit}`)));
  if(production)balances.append(mark(box('facts',...materials.map(v=>fact(v.name,v.stock+' '+v.unit))),'inputs'));
  root.append(balances);
  if(entries.length&&!fresh){const list=mark(box('list'),'list');
   const ordered=entries.slice().reverse();if(!production&&p.sortDue)ordered.sort((a,b)=>due(b)-due(a));
   for(const item of ordered){const product=lookup(item.product),idx=entries.indexOf(item)+1;
    const label=production?`${name} ${idx}`:item.customer;
    const card=act('select-'+item.id,'',()=>change({[selectedKey]:item.id}));card.className='sv-tile';card.setAttribute('aria-pressed',String(item.id===current.id));
    card.append(box('bar',el('strong','',label),el('span','sv-state',status[item.status])),note(`${product.name} × ${item.quantity} ${product.unit}`));
    if(!production&&item.status!=='cancelled'&&item.status!=='draft')card.append(note(tr('欠款 ','Balance ')+money(due(item))));list.append(card);
   }root.append(list);
  }
  const demand=(target,id,quantity)=>{
   const lines=quoteBatch(p,id,materials,quantity);target.replaceChildren();
   for(const line of lines)target.append(box('bar',el('span','',line.name),el('span',line.enough?'sv-state':'sv-alert',`${tr('需','Need')} ${line.required} ${line.unit} · ${tr('现有','On hand')} ${line.available}`)));
   return lines;
  };
  if(fresh){
   const {field,val,clear}=form('create-'+selectedKey),id=()=>val('product',stock[0].id),quantity=()=>whole(val('quantity','1'));
   const preview=mark(box('quote'),'quote');
   function quote(){const n=quantity(),product=lookup(id());preview.replaceChildren();if(!product||!(n>0))return;
    if(production)demand(preview,id(),n);
    else preview.append(el('strong','',`${tr('预计金额','Estimated')} ${money(n*product.price)}`),note(p.reserve?tr('确认后预占，发货扣减预占量。','Reserve when confirmed and release at dispatch.'):tr('确认订单时直接扣减可用库存。','Confirmation deducts available stock.')));
   }
   const fields=box('grid',production?null:field('customer',tr('客户','Customer')),field('product',tr('成品','Product'),stock.map(v=>[v.id,v.name]),stock[0].id,quote),field('quantity',tr('数量','Quantity'),'whole','1',quote));
   const save=()=>{const product=id(),n=quantity(),customer=val('customer');
    if(!production&&!customer)return warn(tr('请填写客户。','Enter a customer.'));
    if(!(n>0)||!Number.isSafeInteger(n*lookup(product)?.price))return warn(tr('数量需要是有效的正整数。','Enter a valid positive whole quantity.'));
    const key=crypto.randomUUID();write(selectedKey,{id:key,quantity:n,product,...(production?{}:{customer})},tr('草稿已保存，库存未变。','Draft saved. Stock unchanged.'),()=>{clear();keepView({[selectedKey]:key,[freshKey]:false});});
   };
   root.append(box('section',head(tr('新建','New ')+name),fields,preview,box('actions',act('save',tr('保存草稿','Save draft'),save,true),current?act('back',tr('返回','Back'),()=>change({[freshKey]:false})):null)));quote();return root;
  }
  const o=current,item=lookup(o.product),id=o.id;
  const panel=mark(box('section',box('bar',head((o.customer?o.customer+' · ':'')+item.name+` × ${o.quantity}`),el('span','sv-state',status[o.status]))),'detail');
  const action=(idOfOp,label,message,before=()=>true,primary=true)=>act(idOfOp,label,()=>{if(before())write(idOfOp,{id},message);},primary);
  if(production){
   if(o.status==='draft'){
    const area=box('quote'),lines=demand(area,item.id,o.quantity);panel.append(area,action('start',tr('确认开工并扣料','Start and consume'),tr('生产中，已扣除所有用料。','In progress. Materials consumed.'),()=>{
     const shortages=lines.filter(l=>!l.enough);if(shortages.length)warn(tr('原料不足，未扣料。','Insufficient materials. No stock consumed. ')+shortages.map(l=>l.name).join(' / '));return !shortages.length;
    }));
   }else if(o.status==='working')panel.append(action('finish',tr('质检完成，入库','Checked, receive stock'),tr('已计入可用库存。','Added to available stock.')));
  }else{
   if(o.status==='draft')panel.append(note(tr('预计金额 ','Estimated ')+money(o.quantity*item.price)),action('confirm',tr('确认订单','Confirm order'),tr('订单已确认。','Order confirmed.'),()=>{
     if(o.quantity>item.free)warn(tr(`可用库存只有 ${item.free}，已保留草稿。`,`Only ${item.free} available. Draft retained.`));return o.quantity<=item.free;
   }));
   if(!['draft','cancelled'].includes(o.status))panel.append(box('facts',fact(tr('订单金额','Amount'),money(o.total)),fact(tr('已收','Received'),money(o.received)),fact(tr('欠款','Balance'),money(due(o)))));
   if(o.status==='confirmed')panel.append(box('actions',action('ship',tr('确认发货','Dispatch'),tr('已发货。','Dispatched.')),p.cancel?action('cancel',tr('取消订单','Cancel order'),tr('订单已取消，库存已恢复。','Cancelled. Stock restored.'),()=>confirm(tr('取消订单并退回库存？','Cancel and return stock?')),false):null));
   if(o.status==='shipped'){
    const {field,val,clear}=form('pay-'+id+'-'+o.received),pay=()=>{
     const amount=whole(val('amount',due(o)));
     if(!(amount>0&&amount<=due(o))||!p.partial&&amount!==due(o))return warn(tr('请核对本次收款。欠款 ','Check the payment. Outstanding ')+money(due(o)));
     send('pay',{id,amount},tr('已收 ','Received ')+money(amount),clear);
    };
    panel.append(box('actions',field('amount',tr('本次收款','Payment'),'whole',String(due(o))),act('pay',tr('登记收款','Record payment'),pay,true)));
   }
   if(p.receipts){const receipts=payments.filter(v=>v.order===id),log=mark(box('quote',head(tr('收款记录','Receipts'))),'receipts');
    for(const receipt of receipts)log.append(box('bar',note(new Date(receipt.at*60000).toLocaleString()),el('strong','',money(receipt.amount))));
    if(!receipts.length)log.append(note(tr('暂无收款记录。','No payments.')));panel.append(log);}
  }
  root.append(panel);return root;
 }
 return {render,reset(){reset();inputEditor?.reset();gradeEditor?.reset()}};
}
