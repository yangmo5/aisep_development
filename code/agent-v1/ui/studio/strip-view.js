import {deskControls} from './desk-controls.js';
import {stripProjection,dragSpacing} from '../shared/strip.js';
const uid=()=>crypto.randomUUID();
export function createStripView(options){
 const {el,tr,mark,act,box,head,start,whole,note,reset}=deskControls(options,'strip');
 function render(data,busy,error){
  const ui=start(data,busy,error),{root,title,saved,feedback,keepView,form,change,write,bind,plan:p,warn}=ui;
  const {rows}=data.surface,row=rows.find(r=>r.id===saved.active)??rows.at(-1),id=row?.id;
  const header=box('bar',el('h2','sv-title',title));root.append(header);feedback();
  const label=tr('容量','Capacity'),left=tr('左留边','Left'),right=tr('右留边','Right');
  const dimensions=(entry,defaults)=>box('grid',...[['limit',label],['left',left],['right',right]].map(([k,name])=>entry.field(k,name+' · '+p.unit,'whole',defaults[k])));
  const sizes=(entry,defaults)=>{const [limit,left,right]=['limit','left','right'].map(k=>whole(entry.val(k,defaults[k])));
   if(!(limit>=p.min&&limit<=p.max&&left>=0&&right>=0&&left<=p.edge&&right<=p.edge))return null;
   return {limit,left,right};};
  const invalid=()=>warn(tr(`容量 ${p.min}–${p.max}，左右留边各 0–${p.edge} ${p.unit}。`,`Capacity ${p.min}–${p.max}, margins 0–${p.edge} ${p.unit}.`));
  if(!row||saved.adding){
   const draft=form('create'),initial={left:0,right:0,limit:Math.min(p.max,Math.max(p.min,5*p.width))};
   const create=()=>{const name=draft.val('name'),txt=Array.from(draft.val('text')).filter(v=>v.trim());const size=sizes(draft,initial);
    if(!size)return invalid();if(!name||!txt.length||txt.length>p.count)return warn(tr(`填写名称和 1 至 ${p.count} 个非空字符。`,`Provide a name and 1 to ${p.count} non-space characters.`));
    const id=uid(),batch=[bind('board',{id,name,...size}),...txt.map((label,i)=>bind('block',{board:id,id:uid(),label,width:p.width,gap:i?p.spacing:0}))];
    options.submit({actionId:'action.interaction.board',batch},()=>{draft.clear();keepView({active:id,adding:false,focus:'',settings:false});});};
   root.append(box('section',head(tr('新建排布','New layout')),box('grid',draft.field('name',tr('方案名','Name')),draft.field('text',tr('一行内容','Text'))),dimensions(draft,initial),
    note(tr(`每个非空字符一块。初始宽 ${p.width}，间隙 ${p.spacing} ${p.unit}。`,`One block per non-space character. Initial width ${p.width}, gap ${p.spacing} ${p.unit}.`)),box('actions',act('create',tr('开始排布','Start layout'),create,true),row?act('back',tr('返回','Back'),()=>change({adding:false})):null)));return root;
  }
  const menu=mark(el('select','sv-input'),'menu');menu.setAttribute('aria-label',tr('方案','Layouts'));for(const r of rows)menu.add(new Option(r.name,r.id));menu.value=id;menu.onchange=()=>change({active:menu.value,focus:'',settings:false});
  header.append(box('actions',menu,act('settings',tr('容量与留边','Capacity and margins'),()=>change({settings:!saved.settings})),act('new',tr('新建','New'),()=>change({adding:true}))));
  if(saved.settings){const entry=form('layout-'+id);root.append(box('section',dimensions(entry,row),act('layout',tr('保存','Save'),()=>{
   const next=sizes(entry,row);if(!next)return invalid();write('layout',{id,...next},tr('已保存。','Saved.'),()=>{entry.clear();keepView({settings:false});});},true)));}
  const view=stripProjection(data.surface,id),{items}=view,active=items.find(v=>v.id===saved.focus)??items[0];
  const total=mark(el('strong',''),'total'),used=mark(el('span','sv-state'),'remaining'),cards=box('section',box('bar',total,used));
  const stage=mark(el('div','strip-work'),'drawing');stage.setAttribute('role','group');stage.setAttribute('aria-label',tr('水平排布 · 方向键微调间距','Horizontal layout. Arrow keys adjust spacing.'));
  const maximum=Math.max(row.limit,view.total),ratio=x=>`${100*x/maximum}%`;
  const rail=el('div','strip-ruler'),limit=el('div','strip-limit');limit.style.left=ratio(row.limit);rail.style.width=ratio(row.limit);stage.append(rail,limit);
  const pool=new Map();const legend=mark(note(''),'position');
  const redraw=(plan,item)=>{
   for(const v of plan.items){const n=pool.get(v.id);n.style.left=ratio(v.x);n.style.width=ratio(v.width);n.setAttribute('aria-pressed',String(v.id===item.id));}
   total.textContent=tr('总宽 ','Total ')+plan.total+' / '+row.limit+' '+p.unit;
   used.textContent=(plan.overflow?tr('超出 ','Over '):tr('剩余 ','Free '))+Math.abs(row.limit-plan.total)+' '+p.unit;
   used.className=plan.overflow?'sv-alert':'sv-state';stage.classList.toggle('strip-over',!!plan.overflow);
   const match=plan.items.find(v=>v.id===item.id);legend.textContent=`${item.label} · X ${match.x}   ·   `+tr('宽度 ','Width ')+match.width+'   ·   '+(match===plan.items[0]?left:tr('左间隙','Gap'))+' '+(match===plan.items[0]?plan.start:match.gap)+' '+p.unit;
  };
  for(const [i,v]of items.entries()){
   const first=i===0,key=v.id,initial=first?row.left:v.gap;
   const select=()=>change({focus:key});
   const post=spacing=>{if(initial===spacing)return select();
    const done=()=>{keepView({focus:key});requestAnimationFrame(()=>document.querySelector(`[data-testid="strip-part-${i}"]`)?.focus({preventScroll:true}));};
    if(first)write('layout',{id,limit:row.limit,left:spacing,right:row.right},tr('左留边已调整。','Left margin saved.'),done);
    else write('edit',{id:key,width:v.width,gap:spacing},tr('间隙已调整。','Gap saved.'),done);
   };
   const b=mark(el('button','strip-block',v.label),'part-'+i);b.type='button';b.title=`${i+1} · ${v.label} · ${v.width} ${p.unit}`;
   b.setAttribute('aria-label',b.title);b.dataset.tone=String(i%3);stage.append(b);pool.set(key,b);let drag;
   b.onpointerdown=e=>{if(e.button!==0||!e.isPrimary)return;b.setPointerCapture(e.pointerId);drag={x:e.clientX,scale:maximum/stage.getBoundingClientRect().width};};
   const value=e=>dragSpacing(p,first,initial+(e.clientX-drag.x)*drag.scale);
   b.onpointermove=e=>{if(drag)redraw(stripProjection(data.surface,id,{id:key,first,spacing:value(e)}),v);};
   b.onpointerup=e=>{if(!drag)return;const gap=Math.abs(e.clientX-drag.x)<1?initial:value(e);drag=null;post(gap);};
   b.onpointercancel=()=>{drag=null;redraw(view,active);};b.onclick=e=>{if(e.detail===0)select();};
   b.onkeydown=e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();post(Math.min(first?p.edge:p.gap,Math.max(0,initial+(e.key==='ArrowRight'?1:-1))));}};
  }
  redraw(view,active);cards.append(stage,legend,note(tr(`拖动改变左侧间距，右侧整体平移。间隙吸附 ${p.snap??1} ${p.unit}，方向键微调 1。`,`Drag to change preceding space. Snap gaps to ${p.snap??1} ${p.unit}. Arrow keys move one unit.`)));root.append(cards);
  const table=mark(box('strip-list'),'list');
  for(const [i,v]of items.entries()){
   const rowForm=form('block-'+v.id+'-'+v.width+'-'+v.gap),width=rowForm.field('width',tr('宽','Width'),'whole',v.width),gap=i?rowForm.field('gap',tr('左间隙','Gap'),'whole',v.gap):note(`${left} ${row.left}`);
   const save=()=>{const width=whole(rowForm.val('width',v.width)),gap=i?whole(rowForm.val('gap',v.gap)):0;
    if(!(width>=p.narrow&&width<=p.wide&&gap>=0&&gap<=p.gap))return warn(tr(`宽度 ${p.narrow}–${p.wide}，间隙 0–${p.gap} ${p.unit}。`,`Width ${p.narrow}–${p.wide}, spacing 0–${p.gap} ${p.unit}.`));
    write('edit',{id:v.id,width,gap},tr('尺寸已更新。','Size saved.'),()=>{rowForm.clear();keepView({focus:v.id});});};
   const line=mark(box('strip-row',el('strong','',`${i+1} · ${v.label}`),width,gap,act('save-'+i,tr('应用','Apply'),save),items.length>1?act('remove-'+i,tr('删除','Delete'),()=>{if(confirm(tr(`删除第 ${i+1} 块？`,`Remove block ${i+1}?`)))write('remove',{id:v.id},tr('已删除。','Removed.'));}):null),'row-'+i);
   line.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();save();}};table.append(line);
  }
  if(items.length<p.count){const editor=form('add-'+id);table.append(box('actions',editor.field('label',tr('新内容','New label')),act('append',tr('追加','Append'),()=>{
   const label=editor.val('label');if(!label)return warn(tr('请填写内容。','Enter a label.'));const key=uid();
   write('block',{id:key,board:id,label,width:p.width,gap:0},tr('已添加。','Added.'),()=>{editor.clear();keepView({focus:key});});})));}
  root.append(table);return root;
 }
 return {render,reset};
}
