import {deskControls} from './desk-controls.js';
import {inventory} from '../shared/transfer.js';

// Stock and movement history are two views of the same authorized journal.
export function createTransferView(options){
 const {el,tr,mark,box,head,note,act,whole,start,reset}=deskControls(options,'transfer');
 let focus;
 function render(data,busy,error){
  const {roleId,root,plan:p,saved,keepView,change,form,write,warn,feedback}=start(data,busy,error);
  const {rows}=data.surface,{balances,pending}=inventory(p,rows);
  const idx=roleId==='role.owner'?0:Number(roleId.slice(6))-1,site=p.locations[idx],locations=p.locations.filter(s=>s!==site);
  const number=n=>n.toLocaleString(tr('zh-CN','en-US')),qty=n=>number(n)+' '+p.unit;
  const parts=row=>p.keys.map((_,i)=>row['k'+(i+1)]),label=keys=>keys.join(' · ');
  const stamp=row=>new Date(row.at*60000).toLocaleString(tr('zh-CN','en-GB'),{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const badge=(k,s)=>mark(el('strong','transfer-value',s),k),incoming=pending.filter(r=>r.to===site);
  const selected=balances.find(b=>b.id===saved.move),open=selected||!balances.length||saved.open;
  const choose=entry=>{focus=entry?'units':'k1';change({move:entry?.id??null,open:true})};
  root.classList.add('transfer-desk');
  const total=balances.reduce((n,b)=>n+b.available[idx],0);
  root.append(box('bar',box('quote',note(tr(`${site} · 当前库存`,`${site} · On hand`)),badge('total',qty(total))),
    open&&!selected?null:act('new',tr('登记入库','Check in'),()=>choose(),!open)));
  feedback();
  if(incoming.length){
   const area=mark(box('section',head(tr(`待收货 · ${incoming.length} 笔`,`${incoming.length} awaiting receipt`))),'incoming');
   for(const r of incoming){
    const line=box('bar',box('quote',el('strong','',label(parts(r))+'　'+qty(r.units)),note(`${r.from} → ${site} · ${stamp(r)}`)),
      act('receive-'+r.id,tr('确认收货','Receive'),()=>write('receive'+(idx+1),{id:crypto.randomUUID(),ref:r.id,at:0},tr(`已收货，${site}增加 ${qty(r.units)}。`,`Received ${qty(r.units)} at ${site}.`)),true));
    line.classList.add('transfer-in');line.dataset.shipment=r.id;area.append(line);
   }
   root.append(area);
  }
  if(open){
   const moving=!!selected,op=(moving?'move':'stock')+(idx+1),edit=form(moving?'move/'+selected.id:'stock');
   const panel=mark(el('form','sv-card transfer-form'),'entry');
   const close=()=>change({move:null,open:false});
   const bar=box('bar',head(moving?tr('调拨 · ','Transfer · ')+label(selected.keys):tr(`登记入库 · ${site}`,`Check in · ${site}`)));
   if(balances.length)bar.append(act('close',tr('收起','Close'),close));panel.append(bar);
   const line=box('inputs');line.classList.add('transfer-inputs');
   if(moving){
    panel.append(note(tr(`${site}可调 ${qty(selected.available[idx])}`,`${qty(selected.available[idx])} available at ${site}`)));
    line.append(edit.field('to',tr('调入地点','Destination'),locations,locations[0]));
   }else p.keys.forEach((key,i)=>line.append(edit.field('k'+(i+1),key)));
   const amount=edit.field('units',tr(`数量（${p.unit}）`,`Quantity (${p.unit})`),'whole');line.append(amount);
   const submit=mark(el('button','btn primary',moving?tr('确认调拨','Transfer'):tr('确认入库','Check in')),moving?'move':'stock');submit.type='submit';
   line.append(submit);panel.append(line);
   const fail=(k,text)=>{focus=k;warn(text);};
   panel.onsubmit=e=>{
    e.preventDefault();if(busy||panel.inert)return;
    const keys={},units=whole(edit.val('units'));
    for(const [i,name] of p.keys.entries()){
      const k='k'+(i+1);keys[k]=moving?selected.keys[i]:edit.val(k);
      if(!keys[k])return fail(k,tr(`请填写${name}。`,`Enter ${name}.`));
    }
    if(!units||units<1)return fail('units',tr('数量要填大于 0 的整数。','Use a positive whole quantity.'));
    const to=edit.val('to',locations[0]);
    if(moving&&!locations.includes(to))return fail('to',tr('请选择其他地点。','Choose a different destination.'));
    if(moving&&units>selected.available[idx])return fail('units',tr(`${site}库存不足，还可调 ${qty(selected.available[idx])}。请减少数量或先登记入库。`,
      `Only ${qty(selected.available[idx])} available at ${site}. Reduce the quantity or check in stock first.`));
    const message=moving?(p.inTransit?tr(`${qty(units)} 已调出，等${to}确认收货。`,`${qty(units)} dispatched. Awaiting receipt by ${to}.`):
      tr(`${qty(units)} 已从${site}调到${to}。`,`${qty(units)} transferred from ${site} to ${to}.`)):
      tr(`${site}已入库 ${qty(units)}。`,`${qty(units)} checked in at ${site}.`);
    // Reuse the operation ID if the outcome is unknown and the user retries.
    const id=edit.values.eventId??crypto.randomUUID();edit.set({eventId:id});
    write(op,{id,at:0,...keys,units,...(moving?{to}:{})},message,()=>{edit.clear();keepView({move:null,open:false});});
   };
   root.append(panel);
  }
  if(balances.length){
    const table=mark(el('table','transfer-stock'),'balances'),top=el('thead'),titles=el('tr');
    for(const name of [p.keys.join(' · '),...p.locations,...(p.inTransit?[tr('在途','Transit')]:[]),tr('操作','Action')]){
      const th=el('th','',name);th.scope='col';titles.append(th);
    }
    top.append(titles);const body=el('tbody');table.append(top,body);
    for(const entry of balances){
      const row=el('tr');row.dataset.keys=entry.id;row.dataset.selected=String(entry===selected);
      const desc=el('th','',label(entry.keys));desc.scope='row';row.append(desc);
      for(const [i,value]of entry.available.entries())row.append(el('td',i===idx?'transfer-here':'',number(value)));
      if(p.inTransit)row.append(el('td',entry.transit?'transfer-enroute':'',number(entry.transit)));
      const cell=el('td'),pick=act('pick',tr('调拨','Transfer'),()=>choose(entry));
      pick.setAttribute('aria-label',tr('调拨 ','Transfer ')+label(entry.keys));pick.disabled=!entry.available[idx];cell.append(pick);row.append(cell);body.append(row);
    }
    const balance=box('section',box('bar',head(tr('各地库存','Stock by location')),note(tr(`单位 · ${p.unit}`,`Unit · ${p.unit}`))),box('scroll',table));
    root.append(balance);
    const history=mark(el('details','sv-section'),'history');history.open=!!saved.history;
    history.ontoggle=()=>{if(history.isConnected)keepView({history:history.open})};
    history.append(el('summary','',tr(`库存流水 · ${rows.length} 笔`,`Movement history · ${rows.length}`)));
    const names={stock:tr('入库','Check in'),move:tr('调拨','Transfer'),ship:tr('调出','Dispatch'),receive:tr('收货','Receipt')};
    for(const r of [...rows].reverse()){
      const route=r.from?`${r.from} → ${r.to}`:r.to;
      const entry=box('bar',box('quote',el('strong','',label(parts(r))),note(`${stamp(r)} · ${route}`)),el('span','',`${names[r.kind]}　${qty(r.units)}`));
      entry.dataset.event=r.id;entry.classList.add('transfer-line');history.append(entry);
    }
    root.append(history);
  }else root.append(note(tr('先登记一笔入库。库存行出现后，就可以向其他地点调拨。','Check in stock first. Then select a row to transfer it.')));
  if(focus&&!busy){const name=focus;focus=null;queueMicrotask(()=>root.querySelector(`[name="${name}"]`)?.focus());}
  return root;
 }
 return {render,reset};
}
