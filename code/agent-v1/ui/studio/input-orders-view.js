import {deskControls} from './desk-controls.js';
import {businessDay} from '../shared/orders.js';
import {due,fulfillmentRole,inputDemand,productId} from '../shared/fulfillment.js';
const dateString=v=>new Date(v*86400000).toISOString().slice(0,10);
export function createInputOrders(options){
 const {tr,el,act,mark,box,head,note,start,today,money,whole,reset}=deskControls(options,'make');
 function render(data,busy,error){
  const {title,root,plan:p,roleId,saved,keepView,change,form,send,warn,feedback,fact}=start(data,busy,error);
  const {rows,materials,events}=data.surface;
  const sales=roleId===fulfillmentRole(0),maker=roleId===fulfillmentRole(p.roles.indexOf(p.roles[1]));
  const current=rows.find(row=>row.id===saved.id)??rows.at(-1),adding=sales&&(saved.adding||!current);
  const labels={draft:tr('草稿','Draft'),short:tr('缺料','Short'),reserved:tr('已备料','Reserved'),working:tr('制作中','In progress'),ready:tr('待配送','Ready'),delivered:tr('已签收','Delivered'),paid:tr('已完成','Complete'),cancelled:tr('已取消','Cancelled')};
  const opLabels={order:tr('开单','Order'),confirm:tr('备料','Reserve'),receive:tr('采购入库','Purchase'),threshold:tr('设置下限','Set minimum'),start:tr('开工扣料','Consume'),finish:tr('完工','Finish'),cancel:tr('取消','Cancel'),deliver:tr('签收','Deliver'),pay:tr('收款','Payment'),remove:tr('删除草稿','Delete draft')};
  const products=p.products.map((item,i)=>({...item,id:productId(i)})),lookup=id=>products.find(v=>v.id===id);
  root.append(box('bar',el('h2','sv-title',title),sales&&!adding?act('new',tr('新建订单','New order'),()=>change({adding:true}),true):null));feedback();
  const stock=mark(box('section',head(tr('原料库存','Materials'))),'stock');
  for(const m of materials){
   const amount=n=>n+' '+m.unit,low=p.thresholds&&m.stock<m.minimum;
   const item=mark(box('bar',el('strong',low?'sv-alert':'',m.name),note(`${tr('在库','Stock')} ${amount(m.stock)} · ${tr('预留','Held')} ${amount(m.held)} · ${tr('可用','Free')} ${amount(m.stock-m.held)}`)),'mat-'+m.id);
   if(p.thresholds)item.append(mark(el('span',low?'sv-alert':'sv-note',tr(low?'低于下限 ':'下限 ',low?'Below minimum ':'Minimum ')+amount(m.minimum)),'min-'+m.id));
   if(low){item.dataset.low='true';item.classList.add('make-low');}stock.append(item);
  }
  if(maker){
   const {field,val,clear}=form('stock'),choices=materials.map(m=>[m.id,`${m.name} · ${m.unit}`]);
   const commit=op=>{
    const id=val('material',choices[0][0]),supplier=val('supplier'),quantity=whole(val('units'));
    if(op==='receive'&&(!supplier||!(quantity>0)))return warn(tr('请填写供应商和正整数入库量。','Enter a supplier and positive whole quantity.'));
    if(op==='threshold'&&!(quantity>=0))return warn(tr('下限应为非负整数。','Use a non-negative minimum.'));
    send(op,{id,quantity,...(op==='receive'?{supplier}:{})},opLabels[op]+' · '+materials.find(m=>m.id===id).name,()=>{clear();});
   };
   stock.append(box('grid',field('material',tr('原料','Material'),choices),field('units',p.thresholds?tr('数量或下限','Units or minimum'):tr('入库量','Units received'),'whole'),field('supplier',tr('供应商（采购时填）','Supplier for purchase'))),
    box('actions',act('receive',opLabels.receive,()=>commit('receive'),true),p.thresholds?act('threshold',opLabels.threshold,()=>commit('threshold')):null));
  }
  root.append(stock);
  if(adding){
   const {field,val,clear}=form('order'),d=today();
   const order=()=>{
    const customer=val('customer'),product=val('product',products[0].id),quantity=whole(val('quantity','1')),deposit=p.deposit?whole(val('deposit','0')):0,day=val('day',d);
    if(!customer||!businessDay(day)||!(quantity>0)||!(deposit>=0&&deposit<=quantity*lookup(product).price))return warn(tr('请核对客户、交期、正整数数量及定金。','Check customer, due date, quantity and deposit.'));
    const id=crypto.randomUUID();send('order',{id,customer,product,quantity,deposit,day:Date.parse(day+'T00:00:00Z')/86400000,note:val('note')},tr('草稿已保存。确认时再预留原料。','Draft saved. Confirm to reserve inputs.'),()=>{clear();keepView({id,adding:false});});
   };
   root.append(box('section',head(tr('销售订单','Sales order')),box('grid',field('customer',tr('客户','Customer')),field('product',tr('品项','Product'),products.map(v=>[v.id,v.name+' · '+money(v.price)+'/'+v.unit])),field('quantity',tr('数量','Quantity'),'whole','1'),field('day',tr('交期','Due date'),'date',d),p.deposit?field('deposit',tr('定金','Deposit'),'whole','0'):null,field('note',tr('备注（选填）','Notes (optional)'))),
    box('actions',act('order',tr('保存订单','Save order'),order,true),current?act('back',tr('返回','Back'),()=>change({adding:false})):null)));return root;
  }
  if(!current){root.append(note(tr('尚无订单。','No orders yet.')));return root;}
  const cards=box('list');for(const o of rows.slice().reverse()){
   const b=act('select-'+o.id,'',()=>change({id:o.id}));b.className='sv-tile';b.setAttribute('aria-pressed',String(o.id===current.id));
   b.append(box('bar',el('strong','',o.customer),el('span',o.status==='short'?'sv-alert':'sv-state',labels[o.status])),note(`${lookup(o.product).name} × ${o.quantity} · ${dateString(o.day)}`));cards.append(b);
  }root.append(cards);
  const {id,status}=current,remaining=due(current),cancelled=status==='cancelled';
  const panel=mark(box('section',head(`${current.customer} · ${lookup(current.product).name} × ${current.quantity}`),
   box('facts',fact(tr('订单金额','Total'),money(current.total)),fact(tr('已收','Received'),money(current.received)),fact(tr('应收','Outstanding'),cancelled?'—':money(remaining)))),'detail');
  if(current.note)panel.append(note(current.note));
  if(cancelled&&current.received)panel.append(note(tr('收款流水已保留。退款需要另行处理。','Receipt retained. Handle refunds separately.')));
  if(['draft','short','reserved'].includes(status)){
    const needs=mark(box('quote',head(tr('整单用料','Entire order'))),'demand');
    for(const v of inputDemand(p,current,materials)){
      const missing=v.missing&&status!=='reserved';
      needs.append(box('bar',note(`${v.name} · ${v.needed} ${v.unit}`),el('span',missing?'sv-alert':'sv-state',missing?tr(`缺 ${v.missing} ${v.unit}`,`Short ${v.missing} ${v.unit}`):status==='reserved'?tr('已预留','Held'):tr('充足','Available'))));
    }panel.append(needs);
  }
  const group=box('actions');
  const action=(op,label=opLabels[op],primary=true)=>group.append(act(op,label,()=>{
   if(['remove','cancel'].includes(op)&&!confirm(label+' · '+current.customer+'?'))return;
   send(op,{id},tr('已处理 · ','Updated · ')+label);
  },primary));
  if(status==='draft'&&sales){action('confirm',tr('确认订单','Confirm order'));if(!current.received)action('remove',opLabels.remove,false);}
  if(status==='short'&&maker)action('confirm',tr('重新备料','Retry reservation'));
  if(p.cancel&&sales&&['short','reserved'].includes(status))action('cancel',tr('取消订单','Cancel order'),false);
  if(maker&&status==='reserved')action('start',tr('开始制作','Start work'));
  if(maker&&status==='working')action('finish');
  if(sales&&status==='ready')action('deliver',tr('登记签收','Confirm delivery'));
  if(sales&&status==='delivered'){
    const {field,val,clear}=form('pay-'+id);
    group.append(field('amount',tr('本次收款','Payment'),'whole',remaining),act('pay',opLabels.pay,()=>{
      const amount=whole(val('amount',remaining));if(!(amount>0&&amount<=remaining))return warn(tr('请核对金额，应收 ','Check the payment. Outstanding ')+money(remaining));
      send('pay',{id,amount},tr('已收 ','Received ')+money(amount),clear);
    },true));
  }
  if(group.childElementCount)panel.append(group);root.append(panel);
  const details=mark(el('details','sv-section'),'history');details.append(el('summary','',tr('查看订单与库存流水','Order and stock history')));
  for(const e of events.slice().reverse()){
    const material=materials.find(m=>m.id===e.record),order=rows.find(r=>r.id===e.record);
    const label=material?.name??order?.customer??'—';
    const line=[opLabels[e.op],label,e.quantity?`× ${e.quantity}`:'',e.amount?money(e.amount):'',labels[e.note]??e.note].filter(Boolean).join(' · ');
    details.append(box('bar',el('span','',line),note(new Date(e.at*60000).toLocaleString())));
  }root.append(details);return root;
 }
 return {render,reset};
}
