import {createDutyView} from './duty-view.js';
import {deskControls} from './desk-controls.js';
const actor=n=>n>1?`trial.person.${n}.role.member`:'trial.actor.role.member';
export function createRosterView(options){
 const {tr,el,act,box,head,mark,note,start,whole,reset}=deskControls(options,'roster');
 const duty=createDutyView(options);
 function render(data,busy,error){
  if(data.surface.plan.mode==='duty')return duty.render(data,busy,error);
  const {title,root,plan:p,roleId,saved,keepView,change,form,write,feedback,warn}=start(data,busy,error);
  const {rows,claims,exchanges}=data.surface,owner=roleId==='role.owner',member=roleId==='role.member',verifier=roleId==='role.verifier';
  const event=rows.find(r=>r.id===saved.active)??rows.at(-1),adding=owner&&(!event||saved.adding);
  const phases={draft:tr('草稿','Draft'),open:tr('招募中','Open'),locked:tr('待开场','Locked'),cancelled:tr('已取消','Cancelled')};
  root.append(box('bar',el('h2','sv-title',title),owner&&!adding?act('new',tr('新建','New ')+p.item,()=>change({adding:true}),true):null));feedback();
  const success=tr('已更新。','Updated.');
  if(adding){
   const entry=form('create');const create=()=>{
    const id=crypto.randomUUID(),name=entry.val('name'),values={id,name};let total=0;
    if(!name)return warn(tr('请填写名称。','Enter a name.'));
    for(const [i,s] of p.slots.entries()){
     const k='cap'+(i+1),n=whole(entry.val(k,s.capacity));
     if(!(n>0&&(total+=n)<=32))return warn(tr('请为每个岗位设置正整数名额，合计不超过 32 人。','Use positive whole capacities with at most 32 places in total.'));
     values[k]=n;
    }
    write('create',values,tr('已保存草稿。开放后可以认领。','Draft saved. Open signups when ready.'),()=>{entry.clear();keepView({active:id,adding:false});});};
   root.append(box('section',entry.field('name',p.item+tr('名称',' name')),head(tr('岗位名额','Capacity by position')),
    box('fields',...p.slots.map((s,i)=>entry.field('cap'+(i+1),s.name,'whole',s.capacity))),box('actions',act('create',tr('保存草稿','Save draft'),create,true),event?act('back',tr('返回','Back'),()=>change({adding:false})):null)));return root;
  }
  if(!event){root.append(note(tr(`请先用${p.owner}身份新建${p.item}。`,`Create a ${p.item} as ${p.owner} first.`)));return root;}
  if(rows.length>1){const select=mark(el('select','sv-input'),'select');select.setAttribute('aria-label',p.item);
   for(const [i,e] of rows.entries())select.add(new Option(`${e.name} · ${phases[e.status]} · #${i+1}`,e.id));select.value=event.id;select.onchange=()=>change({active:select.value});root.append(select);}
  const id=event.id,open=event.status==='open',self=actor(data.participant),people=claims.filter(c=>c.group===id),mine=people.find(c=>c.actor===self);
  const slots=p.slots.map((s,i)=>{const slot='s'+(i+1);return {name:s.name,slot,people:people.filter(c=>c.slot===slot),cap:event['cap'+(i+1)]};});
  const count=slots.reduce((a,b)=>a+b.cap,0),complete=people.length===count,verified=p.checks.every((_,i)=>event['c'+(i+1)]);
  const info=box('section',box('bar',head(event.name),el('span','sv-state',phases[event.status])),box('bar',mark(el('strong','',tr(`已认领 ${people.length} / ${count}`,`${people.length} / ${count} filled`)),'total'),note(p.single?tr('每人限一个岗位','One position per person'):tr('可兼任不同岗位','Multiple positions allowed'))));
  const progress=el('progress','');progress.style.width='100%';progress.max=count;progress.value=people.length;info.append(progress);root.append(info);
  if(owner&&event.status!=='cancelled'){
   const actions=box('actions');if(event.status==='draft')actions.append(act('open',tr('开放认领','Open signups'),()=>write('open',{id},success),true));
   if(open){const lock=act('lock',tr('锁定名单','Lock roster'),()=>write('lock',{id},success),true);lock.disabled=!verified||!complete;actions.append(lock);if(lock.disabled)actions.append(note(tr('满员且检查通过后可锁定。','Fill all positions and complete the checks to lock.')));}
   actions.append(act('cancel',tr('取消','Cancel ')+p.item,()=>{if(confirm(tr('确定取消并保留名单？取消后不能再修改。','Cancel and keep the roster? No further changes will be possible.')))write('cancel',{id},success);}));info.append(actions);
  }
  const identity=form('identity');if(open&&member&&!mine)info.append(identity.field('name',tr('你的名字','Your name'),'text',options.actorName(roleId,data.participant)));
  const claim=s=>{
   if(p.single&&mine)return warn(tr(`你已经认领了${slots.find(s=>s.slot===mine.slot).name}，不能重复认领。`,'You already have a position.'));
   if(s.people.length>=s.cap)return warn(tr('这个岗位已满，其他岗位仍可选择。','This position is full. Choose another.'));
   const name=mine?.name??identity.val('name',options.actorName(roleId,data.participant));if(!name)return warn(tr('请填写名字。','Enter your name.'));
   write('join',{id:crypto.randomUUID(),name,group:id,slot:s.slot},tr('已认领','Claimed ')+s.name);
  };
  const cards=box('list');for(const [i,s]of slots.entries()){
   const count=mark(el('strong','',`${s.people.length}/${s.cap}`),'count'+i),boxSlot=mark(box('section',box('bar',head(s.name),count)),'position'+i);
   const own=s.people.find(c=>c.actor===self);
   boxSlot.append(note(s.people.map(c=>c.name).join(' · ')||tr('等待认领','Available')));
   if(open&&member){
    if(own)boxSlot.append(act('leave'+i,tr('退出岗位','Withdraw'),()=>write('leave',{id:own.id},success)));
    else boxSlot.append(act('join'+i,s.people.length>=s.cap?tr('已满','Full'):tr('认领','Claim'),()=>claim(s),!mine&&s.people.length<s.cap));
   }cards.append(boxSlot);
  }root.append(cards);
  const check=box('section',head(tr('行前确认','Readiness checks'))),entry=form('verify-'+id);
  for(const [i,label]of p.checks.entries()){
   const key='c'+(i+1);if(verifier&&open){const tick=entry.field(key,label,'checkbox');tick.querySelector('input').checked=entry.values[key]??event[key];check.append(tick);}
   else check.append(box('bar',note(label),mark(el('span',event[key]?'sv-state':'sv-alert',event[key]?tr('已确认','Checked'):tr('待确认','Pending')),key)));
  }
  if(verifier&&open)check.append(act('verify',tr('保存确认','Save checks'),()=>write('verify',{id,...Object.fromEntries(p.checks.map((_,i)=>{const k='c'+(i+1);return [k,entry.values[k]??event[k]]}))},success,entry.clear),true));root.append(check);
  if(!p.swap)return root;
  const exchange=mark(box('section',head(tr('调换申请','Exchanges'))),'exchanges'),others=people.filter(c=>c.actor!==self&&c.slot!==mine?.slot);
  const slotName=c=>slots.find(s=>s.slot===c.slot)?.name??'';
  if(member&&open&&mine&&others.length){const picker=mark(el('select','sv-input'),'target');picker.setAttribute('aria-label',tr('对方','Other member'));
   for(const c of others)picker.add(new Option(`${c.name} · ${slotName(c)}`,c.id));
   exchange.append(box('actions',picker,act('request',tr('申请调换','Request'),()=>write('request',{id:crypto.randomUUID(),source:mine.id,target:picker.value},success))));}
  for(const e of exchanges.filter(e=>e.group===id)){
   const a=people.find(c=>c.id===e.source),b=people.find(c=>c.id===e.target),current=open&&a?.slot===e.before&&b?.slot===e.after;
   const row=box('bar',note(`${a?.name??'—'} ⇄ ${b?.name??'—'}`),el('span','sv-state',e.status==='approved'?tr('已调换','Exchanged'):!current?tr('已失效','Inactive'):e.status==='requested'?tr('等待对方同意','Awaiting consent'):tr('待批准','Pending approval')));
   if(current&&member&&b.actor===self&&e.status==='requested')row.append(act('consent',tr('同意调换','Accept'),()=>write('consent',{id:e.id},success),true));
   if(current&&owner&&e.status==='accepted')row.append(act('approve',tr('批准调换','Approve'),()=>write('approve',{id:e.id},success),true));
   exchange.append(row);
  }
  if(exchange.childElementCount>1)root.append(exchange);return root;
 }
 return {render,reset(){reset();duty.reset();}};
}
