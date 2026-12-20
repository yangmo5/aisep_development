import {deskControls} from './desk-controls.js';
import {businessDay} from '../shared/orders.js';
const iso=day=>new Date(day*86400000).toISOString().slice(0,10);
const identity=n=>n>1?`trial.person.${n}.role.member`:'trial.actor.role.member';
export function createDutyView(options){
 const {tr,el,act,mark,box,head,note,start,today,reset}=deskControls(options,'duty');
 function render(data,busy,error){
  const {title,root,plan:p,saved,roleId,form,write,feedback,change,keepView,warn}=start(data,busy,error);
  const {rows,members,history}=data.surface,owner=roleId==='role.owner',self=owner?'trial.actor.role.owner':identity(data.participant);
  const mine=members.find(e=>e.id===self),name=id=>{
   if(id==='trial.actor.role.owner')return p.owner;if(!id)return '';
   const m=members.find(x=>x.id===id);if(!m)return '—';
   const n=id.match(/person\.(\d+)\./u)?.[1]??'1';return members.some(k=>k.id!==id&&m.name===k.name)?`${m.name} #${n}`:m.name;
  };
  const labels={open:tr('待认领','Open'),taken:tr('待执行','Assigned'),review:tr('待复核','In review'),done:tr('已完成','Done')};
  const operations={take:tr('认领','Claim'),offer:tr('提出转交','Offer transfer'),accept:tr('接受转交','Accept transfer'),conflict:tr('转交被拒，原因时段冲突','Transfer refused due to a scheduling conflict'),decline:tr('拒绝转交','Decline transfer'),submit:tr('提交完成说明','Submit work'),approve:tr('确认完成','Approve'),return:tr('退回','Return'),absent:tr('登记缺席并重新开放','Mark absent and reopen')};
  const relevant=owner?rows.find(r=>r.status==='review'):rows.find(r=>r.target===self)??rows.find(r=>r.holder===self&&r.status!=='done');
  const current=rows.find(x=>x.id===saved.active)??relevant??rows.find(r=>r.status==='open')??rows.at(-1),adding=owner&&(saved.new||!current);
  const actions=box('actions');if(owner&&!adding)actions.append(act('new',tr('发布','Post ')+p.item,()=>change({new:true}),true));
  if(owner&&members.length)actions.append(act('people',p.member,()=>change({people:!saved.people})));
  root.append(box('bar',el('h2','sv-title',title),actions));feedback();
  if(owner&&saved.people){const section=box('section',head(p.member));
   for(const m of members){const occupied=rows.some(v=>v.status!=='done'&&(v.holder===m.id||v.target===m.id));
    section.append(box('bar',el('strong','',name(m.id)),m.disabled?note(tr('已停用','Inactive')):occupied?note(tr('还有任务','Active task')):act('disable-'+m.id,tr('停用','Deactivate'),()=>write('deactivate',{id:m.id},tr('已停用。','Deactivated.')))));}
   root.append(section);
  }
  if(adding){const draft=form('create'),{field,val}=draft;
   const create=()=>{const name=val('name'),date=val('day',today());if(!name||!businessDay(date))return warn(tr('请填写任务和日期。','Enter task and date.'));
    const id=crypto.randomUUID();write('create',{id,name,day:Date.parse(date+'T00:00:00Z')/86400000,period:val('period',p.periods[0])},tr('已开放认领。','Open for claims.'),()=>{draft.clear();keepView({new:false,active:id});});};
   root.append(box('section',field('name',p.item),box('grid',field('day',tr('日期','Date'),'date',today()),field('period',tr('时段','Period'),p.periods,p.periods[0])),box('actions',act('create',tr('发布','Post'),create,true),current?act('back',tr('返回','Back'),()=>change({new:false})):null)));return root;
  }
  if(!owner&&!mine){const profile=form('profile');root.append(box('section',head(tr('登记当前身份','Register this identity')),profile.field('name',p.member+tr('姓名',' name')),
   act('enroll',tr('保存姓名','Save name'),()=>{const name=profile.val('name');if(!name)return warn(tr('请填写姓名。','Enter a name.'));
    write('enroll',{name},tr('已登记。','Registered.'),profile.clear);},true)));}
  if(!current){root.append(note(tr(`请切换到${p.owner}发布任务。`,`Switch to ${p.owner} to post a task.`)));return root;}
  const counts=mark(box('geosum'),'counts');for(const [k,label]of Object.entries(labels))counts.append(box('fact',el('small','',label),el('strong','',rows.filter(v=>v.status===k).length)));root.append(counts);
  const cards=mark(box('list'),'list');for(const r of rows.toSorted((a,b)=>b.day-a.day||p.periods.indexOf(a.period)-p.periods.indexOf(b.period))){
   const btn=act('row-'+r.id,'',()=>change({active:r.id}));btn.className='sv-tile';btn.setAttribute('aria-pressed',String(r===current));
   btn.append(note(`${iso(r.day)} · ${r.period}`),el('strong','',r.name),box('bar',el('span',r.status==='review'?'sv-alert':'sv-state',labels[r.status]),note(name(r.holder))));cards.append(btn);
  }root.append(cards);
  const {id,status,holder,target}=current,entry=form('update-'+id+'-'+status+'-'+holder),issue=mark(box('section',box('bar',head(current.name),note([labels[status],name(holder)].filter(Boolean).join(' · ')))),'current');
  const send=(code,values={})=>write(code,{id,event:crypto.randomUUID(),...values},code==='conflict'?tr('时段冲突，原认领人不变，拒绝原因已记录。','Conflict recorded. The original assignment is unchanged.'):tr('已记录。','Recorded.'),entry.clear);
  const blocked=p.conflicts&&rows.some(r=>r.id!==id&&r.holder===self&&r.day===current.day&&r.period===current.period&&r.status!=='done');
  const comment=(op,label,main=false)=>{const submit=()=>{const note=entry.val('note');if(!note)return warn(tr('请填写说明或原因。','Enter a note or reason.'));
    if(op==='submit'&&Array.from(note).length>p.limit)return warn(tr(`最多 ${p.limit} 个字。`,`Up to ${p.limit} characters.`));send(op,{note});};
   return box('actions',entry.field('note',label),act(op,operations[op],submit,main));};
  if(current.note)issue.append(note(current.note));
  if(target)issue.append(note(tr('等待对方接收 · ','Awaiting consent · ')+name(target)));
  if(owner){
   if(status==='review')issue.append(act('approve',operations.approve,()=>send('approve'),true),comment('return',tr('退回原因','Reason')));
   if(status==='taken'&&p.absence)issue.append(comment('absent',tr('缺席原因','Reason for absence')));
  }else if(mine?.disabled)issue.append(note(tr('当前身份已停用。','This identity is inactive.')));
  else if(mine){
   if(status==='open')issue.append(blocked?note(tr('同一时段已有任务，无法认领。','Already assigned in this period.')):act('take',operations.take,()=>send('take'),true));
   else if(status==='taken'&&self===target)issue.append(act('accept',operations.accept,()=>send(blocked?'conflict':'accept'),true),comment('decline',tr('拒绝原因','Reason')));
   else if(status==='taken'&&holder!==self)issue.append(note(tr('已被认领。','Already claimed.')));
   else if(status==='taken'&&holder===self&&!target){
    issue.append(comment('submit',tr(`完成说明（最多 ${p.limit} 字）`,`Work note (up to ${p.limit})`),true));
    const targets=members.filter(m=>m.id!==self&&!m.disabled).map(m=>[m.id,name(m.id)]);
    if(p.transfer&&targets.length)issue.append(box('actions',entry.field('target',tr('转交给','Recipient'),targets,targets[0][0]),act('offer',operations.offer,()=>send('offer',{target:entry.val('target',targets[0][0])}))));
   }
  }
  root.append(issue);
  const log=mark(box('section',head(tr('操作历史','History'))),'history');for(const h of history.filter(e=>e.parent===id)){
   const by=h.op==='absent'?`${name(h.by)} · ${name(h.before)}`:name(h.by);
   log.append(box('bar',el('strong','',by),note([operations[h.op],h.op==='offer'?name(h.target):'',h.op==='conflict'?'':h.note].filter(Boolean).join(' · '))));
  }if(log.childElementCount>1)root.append(log);return root;
 }
 return {render,reset};
}
