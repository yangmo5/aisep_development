import {deskControls} from './desk-controls.js';
import {businessDay,serviceOrderNumber,orderSummary} from '../shared/orders.js';
export function createOrdersView(options){
 const {tr,el,act,mark,box,head,note,money,redraw,today,whole,start,reset}=deskControls(options,'job');
 function render(data,busy,error){
  const {root,title,plan:p,roleId,saved,keepView,change,form,send,bind,tabs,feedback,warn,fact}=start(data,busy,error);
  const {rows,lines,closed=[],payments=[],trail=[]}=data.surface;
  const role=p.roles[['role.owner','role.worker','role.cashier','role.manager'].indexOf(roleId)];
  const [desk,worker,cashier,manager]=p.roles.map(name=>role===name),last=p.stages.length-1;
  const details=r=>lines.filter(l=>l.order===r.id);
  const status=r=>{const steps=details(r).map(l=>l.stage);return r.status==='cancelled'?tr('已取消','Cancelled'):r.status==='done'?tr('已完成','Collected'):
   new Set(steps).size===1?p.stages[steps[0]]:tr(`处理中 · ${steps.filter(v=>v===last).length}/${steps.length} 就绪`,`In progress · ${steps.filter(v=>v===last).length}/${steps.length} ready`);};
  const fresh=desk&&(!rows.length||saved.new),current=rows.find(r=>r.id===saved.selected)??rows.at(-1);
  const day=saved.day||today(),locked=closed.some(c=>c.id===day),showReport=manager&&(!desk||saved.report);
  const time=el('input','sv-input');time.type='date';time.name='day';time.value=day;time.setAttribute('aria-label',tr('营业日期','Business date'));
  time.onchange=()=>{if(time.value)change({day:time.value});};
  const tools=box('actions');if(desk&&rows.length&&!fresh)tools.append(act('new',tr('新建服务单','New order'),()=>change({new:true,report:false}),true));
  root.append(box('bar',el('h2','sv-title',title),tools));
  if(manager&&desk)root.append(tabs([['work',tr('接单','Desk'),!showReport,()=>change({report:false})],['report',tr('日汇总','Daily summary'),showReport,()=>change({report:true})]]));
  if(manager||desk||cashier)root.append(box('bar',box('actions',note(tr('营业日','Business date')),time),locked?el('span','sv-alert',tr('已关账','Closed')):null));
  feedback();
  if(showReport){
   const report=orderSummary({rows,payments},day),totals=box('facts');
   if(p.lock||p.methods.length){
    for(const method of p.methods)totals.append(fact(method,money(report.methods.get(method)??0)));
    totals.append(fact(tr('退款','Refunds'),money(report.refunds)),fact(tr('净收款','Net'),money(report.net)),fact(tr('新单','New'),report.created),fact(tr('取件','Collected'),report.done.length),fact(tr('取消','Cancelled'),report.cancelled));
   }
   if(p.express)totals.append(fact(tr('加急费','Priority fees'),money(report.express)));
   if(p.discount)totals.append(fact(tr('原价合计','Original'),money(report.original)),fact(tr('减免合计','Discounts'),money(report.discount)));
   totals.append(fact(tr('取件实收','At collection'),money(report.collected)));
   root.append(mark(box('section',head(tr('当日汇总','Daily totals')),totals),'report'));
   if(p.lock&&!locked){const close=act('close',tr('确认日结','Close this day'),()=>send('close',{id:day,day},tr('已关账。','Day closed.')));
     root.append(box('actions',close,note(tr('关账后当日不能再收款或退款。','Closing locks all payments and refunds for this day.'))));}
   root.append(head(tr('今日完成','Completed orders')));if(!report.done.length)root.append(note(tr('当天暂无完成单。','None yet.')));
   for(const r of report.done)root.append(box('bar',`${r.id} · ${r.customer}`,money(r.amount)));return root;
  }
  if(rows.length){
    const list=box('list');for(const r of rows.slice().reverse()){
      const b=act('select-'+r.id,'',()=>change({selected:r.id,new:false}));b.classList.add('sv-tile');b.setAttribute('aria-pressed',String(!fresh&&current?.id===r.id));
      b.append(box('bar',el('strong','',r.customer),r.fee?el('span','sv-alert',tr('加急','Priority')):null),note(r.id),el('span','sv-state',status(r)));list.append(b);
    }root.append(list);
  }
  if(fresh){intake();return root;}
  if(!current){root.append(note(tr('等待前台接单。','Waiting for the first order.')));return root;}
  const r=current,items=details(r),open=r.status==='open',balance=r.total-r.deposit,remaining=items.filter(l=>l.stage!==last).length;
  const block=mark(box('section',box('bar',el('strong','sv-code',r.id),el('span','sv-state',status(r))),head(r.customer)),'order');root.append(block);
  const fields=box('facts',fact(tr('项目数','Items'),items.length),fact(tr('合计','Total'),money(r.total)),fact(tr('预收','Deposit'),money(r.deposit)));
  if(r.fee)fields.append(fact(tr('含加急费','Priority fee'),money(r.fee)));
  if(r.status==='done'&&p.discount)fields.append(fact(tr('减免','Discount'),money(r.discount)+' '+r.reason));
  if(r.status!=='cancelled')fields.append(fact(open?tr('待收','Due'):tr('取件实收','Collected'),money(open?balance:r.amount)));
  block.append(fields);
  const draft=form('order-'+r.id);const {field,val}=draft;
  const changed=()=>draft.clear();
  for(const [i,l] of items.entries()){
   const controls=box('section',box('bar',el('strong','',`${i+1}. ${l.item} · ${l.service}`),money(l.price)));
   if((p.perItem||i===0)&&r.status!=='cancelled'){
    const steps=box('steps');for(const [n,s]of p.stages.entries())steps.append(el('span',n<l.stage?'past':n===l.stage?'current':'',s));controls.append(steps);
    if(worker&&open&&l.stage!==last){
     const update=(stage,reason='')=>send('advance',{id:r.id,line:p.perItem?l.id:'',stage,reason},tr('进度已更新。','Progress updated.'),()=>draft.set({['why'+i]:''}));
     controls.append(act('next-'+i,tr('转为','Move to ')+p.stages[l.stage+1],()=>update(l.stage+1),true));
     if(p.rework&&l.stage===last-1)controls.append(field('why'+i,tr('返工原因','Rework reason')),act('redo-'+i,tr('退回返工','Return'),()=>val('why'+i)?update(0,val('why'+i)):warn(tr('请填写返工原因。','Enter a reason.'))));
    }
   }
   root.append(controls);
  }
  if(open&&cashier){
   const checkout=box('section',head(tr('取件结算','Collection'))),method=()=>val('method',p.methods[0]??'');
   const expected=()=>balance-whole(val('discount','0'));
   const due=mark(el('strong','sv-code'),'due');const update=()=>{const n=expected();due.textContent=Number.isSafeInteger(n)&&n>=0?tr(`应收 ${money(n)}`,`Balance ${money(n)}`):tr('请检查减免金额。','Check the discount.');};update();
   if(p.discount)checkout.append(box('grid',field('discount',tr('整单减免','Discount'),'whole','0',update),field('reason',tr('减免原因','Reason'))));
   if(p.methods.length)checkout.append(box('grid',field('amount',tr('本次收款','Collected amount'),'whole',String(balance)),field('method',tr('方式','Method'),p.methods,p.methods[0])));
   checkout.append(due,act('collect',tr('一次结清并取件','Collect in full'),()=>{
    if(remaining)return warn(tr(`还有 ${remaining} 件未就绪，暂不能取件。`,`${remaining} items are still in progress.`));
    if(locked)return closedNotice();const discount=whole(val('discount','0')),amount=p.methods.length?whole(val('amount',String(balance))):expected();
    if(!Number.isSafeInteger(expected())||expected()<0||discount>0&&!val('reason'))return warn(tr('请核对减免金额和原因。','Check the discount amount and reason.'));
    if(amount!==expected())return warn(tr(`须一次收清 ${expected()} 元，本次未收款。`,`Collect exactly ${money(expected())}. No payment was recorded.`));
    return send('collect',{id:r.id,day,method:method(),amount,discount,reason:discount?val('reason'):''},tr('已取件，收款已登记。','Collected and recorded.'),changed);
   },true));root.append(checkout);
  }
  if(open&&desk&&p.cancel&&!trail.some(e=>e.order===r.id))root.append(act('cancel',tr(`取消并退回 ${money(r.deposit)}`,`Cancel and refund ${money(r.deposit)}`),()=>locked?closedNotice():send('cancel',{id:r.id,day},tr('已取消，保留原单号。','Cancelled. Order number retained.'),changed)));
  const receipts=payments.filter(v=>v.order===r.id&&v.amount!==0);
  if(receipts.length){const log=mark(box('card',head(tr('收款记录','Ledger'))),'payments');for(const row of receipts)log.append(box('bar',note(row.day+' · '+row.method),money(row.amount)));root.append(log);}
  const returns=trail.filter(v=>v.order===r.id&&v.reason);for(const e of returns)root.append(note(tr('返工记录 · ','Rework · ')+e.reason));
  return root;
  function closedNotice(){return warn(tr('当日已关账，请核对营业日。','This day is closed. Check the date.'));}
  function intake(){
   const {field,val,set,clear,values}=form('intake'),count=values.count??1,method=p.methods[0]??'',id=serviceOrderNumber(p,rows,day);
   const formBox=box('section',box('bar',head(tr('新建服务单','New order')),el('span','sv-code',id)),field('customer',p.customer));
   const total=mark(el('strong','sv-code'),'quote');
   const entry=()=>Array.from({length:count},(_,i)=>({item:val('item'+i),service:val('service'+i),price:whole(val('price'+i))}));
   const fee=()=>values.express?p.express:0,quote=()=>entry().reduce((sum,r)=>sum+r.price,fee());
   const show=()=>{const n=quote(),due=n-whole(val('deposit','0'));total.textContent=Number.isSafeInteger(n)&&Number.isSafeInteger(due)?tr(`合计 ${money(n)} · 待收 ${money(due)}`,`Total ${money(n)} · Due ${money(due)}`):tr('填写价格后显示合计。','Enter prices to see the total.');};
   for(let i=0;i<count;i++)formBox.append(box('grid',field('item'+i,p.item),field('service'+i,p.service),field('price'+i,tr('价格（元）','Price'),'whole','',show)));
   const buttons=box('actions',act('add',tr('＋ 添加一项','+ Add item'),()=>{set({count:count+1});redraw();}));
   if(count>1)buttons.append(act('remove',tr('移除末项','Remove last'),()=>{set({count:count-1,['item'+(count-1)]:'',['service'+(count-1)]:'',['price'+(count-1)]:''});redraw();}));formBox.append(buttons);
   formBox.append(box('grid',field('deposit',tr('预收（元）','Deposit'),'whole','0',show),method?field('method',tr('收款方式','Method'),p.methods,method):null,p.express?field('express',tr(`加急 +${p.express} 元`,`Priority +${p.express}`),'checkbox','',show):null));show();
   formBox.append(total,act('register',tr('保存并接单','Accept order'),()=>{
    if(locked)return closedNotice();const details=entry(),deposit=whole(val('deposit','0'));
    if(!businessDay(day)||!val('customer')||details.some(x=>!x.item||!x.service||!Number.isSafeInteger(x.price)||!p.zero&&!x.price))return warn(tr('请填写客户、物件、服务项目和有效的整数价格。','Check customer, item, service and whole-unit prices.'));
    if(!Number.isSafeInteger(quote())||!Number.isSafeInteger(deposit)||deposit>quote())return warn(tr('预收应在 0 和合计金额之间，整单未写入。','Deposit must be between zero and the total. Nothing was saved.'));
    return send('register',{id,day,customer:val('customer'),deposit,fee:fee(),method:val('method',method)},tr(`已接单 ${id}。`,`Order ${id} accepted.`),()=>{clear();keepView({new:false,selected:id});},details.map((line,i)=>bind('line',{id:id+'-'+(i+1),order:id,...line})));
   },true));root.append(formBox);
  }
 }
 return {render,reset};
}
