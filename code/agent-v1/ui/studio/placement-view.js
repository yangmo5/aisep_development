import {deskControls} from './desk-controls.js';

const coordinate=(batch,index)=>String.fromCharCode(65+Math.floor((index-1)/batch.columns))+((index-1)%batch.columns+1);
const dragType='application/x-aisep-item';
export function createPlacementView(options){
 const {tr,el,act,mark,box,head,note,whole,start,reset}=deskControls(options,'place');
 function render(data,busy,error){
  const {plan:p,title,root,roleId,saved,keepView,change,form,send,feedback,warn}=start(data,busy,error);
  const {rows,groups,events}=data.surface,canMove=roleId==='role.worker';
  const active=groups.find(g=>g.id===saved.group)??groups.at(-1),pending=rows.filter(r=>!r.group);
  const placed=active?rows.filter(r=>r.group===active.id):[];
  const selected=[...pending,...placed].find(r=>r.id===saved.item);
  const editing=pending.find(r=>r.id===saved.edit);
  const add=canMove?tr('新建','New ')+p.group:tr('登记','Add ')+p.item;
  const adding=canMove?(!groups.length||saved.new):(!rows.length||saved.new||!!editing);
  const tools=box('actions',act('refresh',tr('刷新','Refresh'),()=>location.reload()));
  if(!adding)tools.append(act('new',add,()=>change({new:true,edit:null}),true));
  root.append(box('bar',el('h2','sv-title',title),tools));feedback();
  if(adding){
   const edit=!canMove&&editing,formId=canMove?'batch':edit?'edit-'+edit.id:'create';
   const {field,val,clear}=form(formId),category=edit?.category??p.types[0];
   const fields=box('grid',field('name',tr((canMove?p.group:p.item).replace(/名(?:称)?$/u,'')+'名',(canMove?p.group:p.item)+' name'),'text',edit?.name),
    canMove?null:field('author',p.author,'text',edit?.author),field('category',p.category,p.types,category));
   const size=max=>Array.from({length:max},(_,i)=>String(i+1));
   if(canMove)fields.append(field('levels',tr('层数','Levels'),size(p.levels),'1'),field('columns',tr('每层格数','Slots per level'),size(p.columns),'1'));
   const save=()=>{
    const name=val('name',edit?.name),author=val('author',edit?.author);
    if(!name||!canMove&&!author)return warn(tr('请补全名称和登记信息。','Complete the name and details.'));
    const id=edit?.id??crypto.randomUUID(),details=canMove?{levels:whole(val('levels','1')),columns:whole(val('columns','1'))}:{author};
    send(canMove?'batch':edit?'edit':'create',{id,name,category:val('category',category),...details},tr('已保存','Saved')+' · '+name,()=>{
     clear();keepView({new:false,edit:null,...(canMove?{group:id,item:null}:{})});
    });
   };
   root.append(box('section',head(edit?tr('修改','Edit ')+p.item:add),fields,box('actions',act('save',tr('保存','Save'),save,true),
    (canMove?groups:rows).length?act('cancel',tr('取消','Cancel'),()=>change({new:false,edit:null})):null)));
  }
  if(groups.length>1){const chooser=el('select','sv-input');chooser.setAttribute('aria-label',p.group);
   for(const g of groups)chooser.add(new Option(g.name+' · '+g.category,g.id));chooser.value=active.id;chooser.onchange=()=>change({group:chooser.value,item:null});root.append(chooser);}
  const move=(item,slot)=>{
   if(!canMove||!active)return;
   if(active.locked)return warn(tr('已封存。先撤回封存才能移动或退回。','Batch sealed. Reopen before moving or returning items.'));
   if(!item)return warn(tr('请先点选要移动的物件。','Select an item first.'));
   if(!p.mixed&&active.category!==item.category)return warn(`${p.category}${tr('不匹配',' mismatch')} · ${item.category} → ${active.category}`);
   if(slot&&placed.some(r=>r.slot===slot))return warn(tr('这个格位已占用，请选择空格。','This slot is occupied. Select an empty one.'));
   if(!slot&&!item.group)return warn(tr('该物件已经在待排区。','Already in the queue.'));
   send('move',{id:item.id,group:active.id,revision:active.revision,slot},`${item.name} → ${slot?coordinate(active,slot):tr('待排区','Queue')}`,()=>keepView({item:null}));
  };
  const drop=(target,index)=>{
   if(!canMove)return;target.ondragover=e=>{if(!e.dataTransfer.types.includes(dragType))return;e.preventDefault();e.dataTransfer.dropEffect='move';target.classList.add('sv-over');};
   target.ondragleave=()=>target.classList.remove('sv-over');
   target.ondrop=e=>{e.preventDefault();target.classList.remove('sv-over');move([...placed,...pending].find(r=>r.id===e.dataTransfer.getData(dragType)),index);};
  };
  const itemButton=(item,position)=>{
   const chosen=item&&item.id===selected?.id;
   const pick=()=>item?(canMove?change({item:chosen?null:item.id}):!position&&p.editable&&change({edit:item.id,new:true})):move(selected,position);
   const b=act(position?'slot-'+coordinate(active,position):'pending-'+item.id,'',pick);b.className='sv-slot';
   if(position){b.append(el('span','sv-code',coordinate(active,position)));drop(b,position);}
   if(item){b.setAttribute('aria-pressed',String(!!chosen));b.append(el('strong','',item.name),el('small','',item.author+(position?'':' · '+item.category)));
    if(canMove){b.draggable=true;b.ondragstart=e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(dragType,item.id);};}
    else if(!position&&p.editable)b.append(el('small','sv-code',tr('修改','Edit')));
   }else{b.classList.add('sv-vacant');b.append(el('span','',tr('空','Empty')));}
   b.disabled=!canMove&&!!(position||!p.editable);return b;
  };
  if(active){
   const {levels,columns,category,locked,revision}=active;
   const board=mark(box('section',box('bar',head(active.name),el('span',locked?'sv-alert':'sv-state',locked?tr('已封存','Sealed'):tr('开放','Open'))),
    box('bar',note(`${category} · ${placed.length}/${levels*columns} ${tr('格','slots')}`),note(tr('修订号 ','Revision ')+revision))),'board');
   if(canMove&&!locked)board.append(note(selected?tr(`已选 ${selected.name}，点空格放入。`,`Selected ${selected.name}. Choose an empty slot.`):tr('拖到空格，或先选物件再选位置。','Drag to an empty slot or select an item and then its destination.')));
   const grid=box('slots');grid.style.setProperty('--slot-count',columns);
   for(let i=1;i<=levels*columns;i++)grid.append(itemButton(placed.find(r=>r.slot===i),i));
   board.append(grid);
   const actions=box('actions');
   if(canMove&&selected?.group)actions.append(act('return',tr('退回待排区','Return to queue'),()=>move(selected,0)));
   if(canMove&&p.freeze)actions.append(act('freeze',locked?tr('撤回封存','Reopen'):tr('封存','Seal'),()=>{
    if(!placed.length)return warn(tr('至少放入一件才能封存。','Place at least one item before sealing.'));
    send('freeze',{id:active.id,revision,locked:!locked},locked?tr('已重新开放。','Reopened.'):tr('已封存。','Sealed.'),()=>keepView({item:null}));
   }));if(actions.childElementCount)board.append(actions);root.append(board);
  }else if(!canMove)root.append(note(tr(`登记后由${p.roles[1]}新建${p.group}并排位。`,`${p.roles[1]} creates the batch and arranges items.`)));
  const tray=mark(box('tray',head(tr('待排区','Queue')+` · ${pending.length}`)),'tray');drop(tray,0);
  if(pending.length)tray.append(box('pending',...pending.map(r=>itemButton(r,0))));else tray.append(note(tr('暂无待排物件。','Queue empty.')));root.append(tray);
  if(events.length){const history=mark(el('details','sv-detail'),'history');history.append(el('summary','',tr('操作记录','History')+` · ${events.length}`));
   const label={create:tr('登记','Add'),edit:tr('修改','Edit'),batch:tr('新建','Create'),move:tr('移动','Move'),freeze:tr('封存','Seal'),reopen:tr('撤回','Reopen')};
   for(const e of events.slice().reverse()){
    const group=groups.find(g=>g.id===e.group),to=e.operation==='move'?' → '+group.name+' · '+(e.slot?coordinate(group,e.slot):tr('待排区','Queue')):'';
    const who=data.participants?.find(v=>(v.number===1?'trial.actor.':'trial.person.'+v.number+'.')+v.roleId===e.actor);
    const role=who?options.actorName(who.roleId,who.number):e.actor;
    history.append(box('bar',`${label[e.operation]} · ${e.name}${to}`,note(`${role} · ${new Date(e.at*60000).toLocaleString()}${e.revision?' · r'+e.revision:''}`)));
   }root.append(history);}
  return root;
 }
 return {render,reset};
}
