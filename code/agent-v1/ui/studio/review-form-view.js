import {deskControls} from './desk-controls.js';
import {businessDay} from '../shared/orders.js';

export function createReviewFormView(options){
 const identity=(role,n)=>n>1?`trial.person.${n}.${role}`:`trial.actor.${role}`;
 const display=(f,n)=>f.type==='date'?new Date(n*86400000).toISOString().slice(0,10):String(n);
 const {tr,el,act,mark,box,head,note,start,reset}=deskControls(options,'proof');
 function render(data,busy,error){
  const {title,root,plan:p,roleId,saved,change,keepView,form,send,warn,feedback,fact}=start(data,busy,error);
  const {rows,versions,events}=data.surface,editor=roleId==='role.owner';
  const self=data.actorId??identity(roleId,data.participant??1);
  const ownerName=id=>{const person=data.participants?.find(q=>identity(q.roleId,q.number)===id);return person&&options.actorName?options.actorName(person.roleId,person.number):id===self?tr('我','Me'):tr('其他成员','Another member');};
  const labels={open:tr('待认领','Open'),editing:tr('编辑中','Editing'),pending:tr('待复核','In review'),returned:tr('需修改','Returned'),approved:p.approved??tr('已通过','Approved'),reopened:tr('已改动 · 需重新提交','Reopened for review'),corrected:tr('已保存 · 无需重审','Saved without re-review'),saved:tr('保存草稿','Draft saved')};
  const columns=p.fields.map((f,i)=>({...f,key:'v'+(i+1)})),label=k=>columns.find(f=>f.key===k)?.name;
  root.classList.add('sv-review');
  const addFields=(controls,field,initial=()=>'',returned=null)=>{
    for(const f of columns){
      const cell=field(f.key,f.name+(f.optional?tr('（选填）',' (optional)'):''),f.type==='date'?'date':f.multiline?'textarea':f.type==='integer'?'whole':'text',initial(f));
      if(returned?.field===f.key)cell.append(mark(el('span','sv-alert',returned.reason),'field-note'));
      controls.append(cell);
    }
  };
  const collect=(val,required,initial=()=> '')=>{
    const payload={};
    for(const f of columns){const v=val(f.key,initial(f));
      if(f.type==='date'&&!businessDay(v)||f.type==='integer'&&(!/^-?\d+$/.test(v)||!Number.isSafeInteger(+v))||required&&!f.optional&&!v){
        warn(tr(`请检查「${f.name}」。`,`Check ${f.name}.`));return null;
      }
      payload[f.key]=f.type==='date'?Date.parse(v+'T00:00:00Z')/86400000:f.type==='integer'?Number(v):v;
    }
    return payload;
  };
  const current=rows.find(r=>r.id===saved.selected)??rows.at(-1),adding=editor&&(!current||saved.adding);
  root.append(box('bar',el('h2','sv-title',title),editor&&!adding?act('new',tr('新建','New ')+p.item,()=>change({adding:true}),true):null));feedback();
  if(adding){
   const {field,val,clear}=form('register');
   const create=()=>{const id=val('reference');if(!id||rows.some(r=>r.id===id))return warn(tr(`请填写未使用的${p.key}。`,`Enter a new ${p.key}.`));
    const values=p.direct?collect(val,true):{};if(!values)return;
    send('register',{id,...values},p.direct?tr(`已提交给${p.reviewer}。`,`Submitted to ${p.reviewer}.`):tr('已登记，等待认领。','Registered. Ready to claim.'),()=>{clear();keepView({adding:false,selected:id});});};
   const input=field('reference',p.key);
   if(p.direct){
     const controls=box('grid',input);addFields(controls,field);
     root.append(box('section',controls,box('actions',act('register',tr('提交给'+p.reviewer,'Submit to '+p.reviewer),create,true),current?act('cancel',tr('返回','Back'),()=>change({adding:false})):null)));return root;
   }
   input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();create();}};
   root.append(box('section',input,box('actions',act('register',tr('登记','Register'),create,true),current?act('cancel',tr('返回','Back'),()=>change({adding:false})):null)));return root;
  }
  if(!current){root.append(note(data.participants?.length?tr(`还没有待复核的记录。切换到${p.editor}可以新建。`,`No records to review. Start as ${p.editor}.`):tr('没有待复核的记录。','No entries to review.')));return root;}
  const list=mark(box('list'),'list');
  for(const item of rows.slice().reverse()){
   const card=act('record-'+item.id,'',()=>change({selected:item.id}));card.className='sv-tile';card.setAttribute('aria-pressed',String(current.id===item.id));
   card.append(box('bar',el('strong','',item.id),el('span',item.status==='returned'?'sv-alert':'sv-state',labels[item.status])));
   const titleColumn=columns.find(f=>f.type==='text'&&!f.multiline);
   if(titleColumn&&item[titleColumn.key])card.append(el('strong','sv-subject',item[titleColumn.key]));
   if(item.holder&&data.participants?.length)card.append(note(ownerName(item.holder)));list.append(card);
  }
  root.append(list);
  const {id,status,holder}=current,log=events.filter(e=>e.record===id),history=versions.filter(e=>e.record===id),returned=status==='returned'&&log.findLast(e=>e.status==='returned');
  const panel=mark(box('section',head(`${p.key} · ${id}`)),'current');root.append(panel);
  const values=record=>box('facts',...columns.map(f=>{
    const node=fact(f.name,display(f,record[f.key])||'—');if(f.multiline)node.classList.add('sv-wide');return node;
  }));
  if(status==='open'){
    if(editor)panel.append(act('claim',tr('认领','Claim'),()=>send('claim',{id},tr('已认领，只有你能填写。','Claimed. Only you may edit.')),true));else panel.append(note(tr('等待认领。','Waiting for an editor.')));
  }else if(editor&&holder===self&&(['editing','returned'].includes(status)||status==='approved'&&p.recheck)){
    const approved=status==='approved';
    const {field,val,clear}=form(`edit-${id}-${history.length}-${status}`),controls=box('grid');
    const hasDraft=log.some(e=>e.status==='saved'||e.status==='pending');
    const initial=f=>hasDraft?display(f,current[f.key]):'';
    if(returned&&!returned.field)panel.append(mark(el('p','sv-alert',tr('退回意见 · ','Return note · ')+returned.reason),'note'));
    addFields(controls,field,initial,returned);
    const commit=op=>{
      const data=collect(val,op!=='save',initial);if(!data)return;
      const reopens=op==='revise'&&columns.some(f=>p.recheck.includes(f.name)&&data[f.key]!==current[f.key]);
      const result=op==='submit'?tr('已提交，等待复核。','Submitted. Awaiting review.'):
        op==='revise'?(reopens?tr('内容已修改，需重新提交复核。','Changed. Submit again for review.'):tr('已保存，原审核结果保留。','Saved. Approval remains in effect.')):
        tr('草稿已保存。','Draft saved.');
      send(op,{id,...data},result,clear);
    };
    if(approved){
      panel.append(note(tr(`修改${p.recheck.join('、')}后需重新提交复核，其他修改保留原审核结果。`,`Changes to ${p.recheck.join(', ')} require resubmission. Other changes keep approval.`)),controls,
        box('actions',act('revise',tr('保存修改','Save changes'),()=>commit('revise'),true)));
    }else panel.append(controls,box('actions',act('save',tr('保存草稿','Save draft'),()=>commit('save')),act('submit',tr('提交复核','Submit for review'),()=>commit('submit'),true)));
  }else{
    if(status==='editing'&&log.every(e=>e.status!=='saved'))panel.append(note(tr('认领人正在填写。','The claimant is working.')));
    else panel.append(values(current));
    if(status==='pending'&&!editor){
      const {field,val,clear}=form(`review-${id}-${history.length}`);
      if(p.fieldNotes)panel.append(field('target',tr('意见位置','Comment on'),[['',tr('整条记录','Entire record')],...columns.map(f=>[f.key,f.name])]));
      const reject=()=>{const reason=val('reason'),target=p.fieldNotes&&val('target');if(!reason)return warn(tr('请先写明退回原因。','Give a reason for the return.'));
       send(target?'annotate':'return',{id,reason,...(target?{field:target}:{})},tr('已退给原提交人。','Returned to the author.'),clear);};
      panel.append(field('reason',tr('退回意见','Reason for return')),box('actions',act('return',tr('退回修改','Return'),reject),act('approve',tr('通过','Approve'),()=>send('approve',{id},tr('已通过。','Approved.'),clear),true)));
    }else panel.append(note(tr('只读','Read only')+' · '+labels[status]));
  }
  const details=mark(el('details','sv-section'),'history');
  details.append(el('summary','',tr(`历史 · ${history.length} 个提交版本 · ${log.filter(e=>e.status==='returned').length} 条退回意见`,`History · ${history.length} submissions · ${log.filter(e=>e.status==='returned').length} returns`)));
  for(const event of log.slice().reverse()){
    const stamp=new Date(event.at*60000).toLocaleString(tr('zh-CN','en-GB'));
    details.append(box('bar',el('strong','',labels[event.status]),note(`${ownerName(event.actor)} · ${stamp}`)));
    if(event.reason)details.append(note((event.field?label(event.field)+' · ':'')+event.reason));
    if(event.status==='pending'){const version=history.find(v=>v.id===event.id);if(version)details.append(values(version));}
  }
  root.append(details);return root;
 }
 return {render,reset};
}
