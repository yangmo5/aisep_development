import {csvText,saveTextFile} from './prototype-effects.js';

// Only the original local media goes into IndexedDB. The authoritative version,
// decisions, comments and coordinates always come from an authorized trial query.
async function localPicture(key,blob){
  const db=await new Promise((resolve,reject)=>{
    const req=indexedDB.open('aisep-pictures',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('originals');
    req.onerror=()=>reject(req.error);req.onsuccess=()=>resolve(req.result);
  });
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('originals',blob?'readwrite':'readonly');
    const store=tx.objectStore('originals'),r=blob?store.put(blob,key):store.get(key);
    tx.oncomplete=()=>resolve(r.result);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
const uid=()=>crypto.randomUUID(),now=()=>new Date().toISOString();
const percent=n=>n/100+'%';
const clamp=(v,upper)=>Math.min(upper,Math.max(0,Math.round(v)));
async function describe(file){
  const bitmap=await createImageBitmap(file);
  const {width,height}=bitmap;bitmap.close();
  const bytes=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
  return {digest:[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join(''),width,height,name:file.name};
}
export function createMediaView({tr,el,button,redraw,storageKey,submit}){
  let draft={},latest=0,alive=true,error='',notice='',pending=false,confirmArchive=false;
  const urls=new Map(),cacheKey=digest=>storageKey+':'+digest;
  try{draft=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  const patch=(value,paint=false)=>{
    Object.assign(draft,value);
    try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}
    if(paint&&alive)redraw();
  };
  const tagged=(node,id)=>{node.dataset.testid='media-'+id;return node;};
  const box=(cls,...children)=>{const node=el('div','mv-'+cls);node.append(...children);return node;};
  const action=(id,title,fn,cls='ghost small')=>tagged(button(title,cls,fn),id);
  const menu=(id,title,values,selected,onChange)=>{
    const node=tagged(el('select','mv-select'),id);node.setAttribute('aria-label',title);
    for(const [key,label] of values)node.append(new Option(label,key,false,key===selected));
    node.onchange=()=>onChange(node.value);return node;
  };
  const textField=(name,title,value,input)=>{
    const node=tagged(el('input','mv-input'),name);node.placeholder=title;node.setAttribute('aria-label',title);node.value=value||'';
    node.oninput=()=>input(node.value);return node;
  };
  function commit(name,values,changes,message=''){
    error=notice='';
    return submit(name,Object.fromEntries(Object.entries(values).map(([k,v])=>[name+'.'+k,v])),()=>{notice=message;patch(changes);});
  }
  function release(){for(const url of urls.values()) URL.revokeObjectURL(url);urls.clear();}
  function reset(){latest++;release();pending=confirmArchive=false;notice=error='';draft={};patch({});}
  async function mountImage(parent,source,cls,alt,relink=false){
    const img=el('img',cls);img.alt=alt;img.draggable=false;parent.append(img);
    const digest=source.digest;
    if(!urls.has(digest)){
      const file=await localPicture(cacheKey(digest)).catch(()=>null);
      if(!alive||!parent.isConnected)return;
      if(!file){
        img.remove();parent.classList.add('is-missing');
        const message=el('div','mv-orphan',relink?tr('原图保存在之前的浏览器中，批注仍在。','Original image missing in this browser. Notes are intact.'):tr('请重新选择本机原图和成片。','Choose both local images again.'));
        if(relink)message.append(picker('relink',tr('重新关联原图','Relink original'),()=>{
          notice=tr('已关联原图，版本和批注保持不变。','Original relinked. No changes to versions or notes.');
        },{expected:digest}));
        parent.append(message);return;
      }
      if(!urls.has(digest))urls.set(digest,URL.createObjectURL(file));
    }
    img.src=urls.get(digest);
  }
  function picker(id,label,onPicked,{before,primary=false,expected}={}){
    const input=tagged(el('input'),id);input.type='file';input.accept='image/png,image/jpeg,image/webp';input.hidden=true;
    const pick=button(label,primary?'primary small':'ghost small',()=>input.click());
    input.onchange=async()=>{
      const file=input.files[0];if(!file)return;
      const seq=++latest;pending=true;error=notice='';before?.();redraw();
      try{
        if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('format');
        const info=await describe(file);if(!alive||seq!==latest)return;
        if(expected&&expected!==info.digest){error=tr('所选文件与原图不匹配。请重新选择此版本的原始文件。','This image does not match. Choose the original file for this version.');return;}
        await localPicture(cacheKey(info.digest),file);if(!alive||seq!==latest)return;
        if(!urls.has(info.digest))urls.set(info.digest,URL.createObjectURL(file));
        await onPicked(info);
      }catch(e){error=e?.name==='QuotaExceededError'?tr('本机空间不足，释放浏览器存储后再试。','Browser storage is full. Free space and retry.'):tr('无法读取图片，请选择有效的 PNG、JPEG 或 WebP。','Choose a readable PNG, JPEG or WebP image.');}
      finally{if(alive&&seq===latest){pending=false;redraw();}}
    };
    return box('pick',pick,input);
  }
  function drawCompare(root,plan,rows){
    const {left,right,swap=false}=draft;
    const before=tr('原图','Original'),after=tr('成片','Edited');
    const add=(id,title)=>picker(id,(draft[id]?'↻  ':'＋  ')+title,info=>{
      if(id==='right'&&left&&(left.width!==info.width||left.height!==info.height)){
        error=tr(`成片尺寸需要是 ${left.width} × ${left.height} 像素。`,`Select an edited image at ${left.width} × ${left.height}.`);return;
      }
      patch({[id]:info});
    },{before:()=>patch(id==='left'?{left:null,right:null,swap:false,position:50}:{right:null,swap:false}),primary:!draft[id]});
    const tools=box('tools',add('left',before));if(left)tools.append(add('right',after));
    const both=left&&right;
    if(plan.swap&&both)tools.append(action('swap',tr('⇆  交换左右','⇆  Swap sides'),()=>patch({swap:!swap},true)));
    root.append(tools);
    if(!both){
      const missing=tagged(box('empty',el('strong','',left?tr('再选一张成片','Add the edited image'):tr('选择两张同尺寸图片','Select two images of the same size')),
        el('span','',left?`${left.name}  ·  ${left.width} × ${left.height} px`:tr('拖动分界线，比较两张图片的细节。','Drag the divider to compare details.'))),'missing');
      root.append(missing);return;
    }
    const a=swap?right:left,b=swap?left:right;
    const plane=tagged(box('plane mv-compare'),'plane');plane.style.aspectRatio=a.width+'/'+a.height;
    mountImage(plane,b,'mv-photo',b.name);mountImage(plane,a,'mv-photo mv-front',a.name);
    const slide=tagged(el('div','mv-divider'),'slider');slide.tabIndex=0;slide.setAttribute('role','slider');
    slide.setAttribute('aria-label',tr('对照分界','Image divider'));slide.setAttribute('aria-valuemin','0');slide.setAttribute('aria-valuemax','100');
    const value=el('output','mv-position');
    const move=x=>{const percent=clamp(x,100);patch({position:percent});plane.style.setProperty('--cut',percent+'%');value.textContent=percent+'%';slide.setAttribute('aria-valuenow',percent);};
    const drag=e=>{const r=plane.getBoundingClientRect();move((e.clientX-r.left)*100/r.width);};
    plane.onpointerdown=e=>{if(e.button!==0)return;plane.setPointerCapture(e.pointerId);drag(e);};
    plane.onpointermove=e=>{if(plane.hasPointerCapture(e.pointerId))drag(e);};
    slide.onkeydown=e=>{const n=draft.position,steps=e.shiftKey?10:1;const x={ArrowLeft:n-steps,ArrowRight:n+steps,Home:0,End:100}[e.key];if(x!==undefined){e.preventDefault();move(x);}};
    move(draft.position??50);plane.append(slide);root.append(plane,box('labels',el('span','',`${swap?after:before} · ${a.name}`),value,el('span','',`${swap?before:after} · ${b.name}`)));
    root.append(box('tools',action('pair',tr('记下对照','Save comparison'),()=>commit('pair',{id:uid(),left:a.name,right:b.name,position:draft.position},{},tr('已记录图片名称与分界位置','Names and divider recorded')),'primary small'),
      el('span','mv-muted',tr('左右方向键微调分界','Fine-tune with ← and →'))));
    for(const row of rows.slice(-3).reverse())root.append(el('div','mv-history',`${row.left}   ·   ${row.position}%   ·   ${row.right}`));
  }
  const palette=()=>[['red',tr('红色','Red')],['yellow',tr('黄色','Yellow')],['green',tr('绿色','Green')]];
  const statuses=()=>[['open',tr('待处理','Open')],['done',tr('已解决','Resolved')],['skip',tr('无需修改','No change')]];
  function annotations(plane,source,notes,selected,all){
    let start,ghost;
    function rect(node,m){Object.assign(node.style,{left:percent(m.x),top:percent(m.y),width:percent(m.w),height:percent(m.h)});}
    function pin(m,label){
      const node=el('button','mv-pin');node.type='button';node.title=m.text||tr('新批注','New comment');node.setAttribute('aria-label',node.title);
      node.style.left=percent(m.x);node.style.top=percent(m.y);node.textContent=label;
      node.dataset.color=m.color;node.classList.toggle('is-current',selected===m.id);
      if(m.id){node.dataset.pin=m.id;node.onclick=()=>patch({selected:m.id,anchor:null},true);}
      else{node.disabled=true;node.classList.add('is-draft');}
      if(m.w||m.h){const frame=el('div','mv-frame');frame.dataset.color=m.color;rect(frame,m);plane.append(frame);}
      plane.append(node);
    }
    notes.forEach(m=>pin(m,all.findIndex(n=>n.id===m.id)+1));
    const draftNote=draft.anchor?.source===source.id?draft.anchor:null;
    if(draftNote)pin({...draftNote,color:draft.color||'red'},'+');
    if(source.archived)return;
    const locate=e=>{const b=plane.getBoundingClientRect();return {x:clamp((e.clientX-b.x)*10000/b.width,10000),y:clamp((e.clientY-b.y)*10000/b.height,10000)};};
    const extent=end=>({x:Math.min(end.x,start.x),y:Math.min(end.y,start.y),w:Math.abs(end.x-start.x),h:Math.abs(end.y-start.y)});
    const place=anchor=>{patch({anchor:{...anchor,source:source.id},selected:null},true);queueMicrotask(()=>document.querySelector('[data-testid=media-text]')?.focus({preventScroll:true}));};
    plane.onpointerdown=e=>{
      if(e.button!==0||e.target.closest('button')||plane.classList.contains('is-missing'))return;
      plane.setPointerCapture(e.pointerId);start=locate(e);ghost=el('div','mv-frame');ghost.dataset.color=draft.color||'red';plane.append(ghost);
    };
    plane.onpointermove=e=>{if(start&&plane.hasPointerCapture(e.pointerId))rect(ghost,extent(locate(e)));};
    plane.onpointercancel=()=>{start=null;ghost?.remove();};
    plane.onpointerup=e=>{if(!start||!plane.hasPointerCapture(e.pointerId))return;const bounds=extent(locate(e));
      place(bounds.w<30||bounds.h<30?{...start,w:0,h:0}:bounds);start=null;};
    plane.tabIndex=0;plane.setAttribute('aria-label',tr('点选或拖框。方向键移动，按回车添加批注。','Click or drag to select. Use arrows to move. Enter to add a note.'));
    const cursor=el('div','mv-cross');plane.append(cursor);let x=5000,y=5000;
    plane.onkeydown=e=>{if(e.target!==plane)return;
      if(e.key==='Enter'){e.preventDefault();place({x,y,w:0,h:0});return;}
      if(!e.key.startsWith('Arrow'))return;e.preventDefault();const step=e.shiftKey?500:100;
      x=clamp(x+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0),10000);y=clamp(y+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0),10000);
      Object.assign(cursor.style,{left:percent(x),top:percent(y)});
    };
  }
  function exportReport(format,plan,versions,notes){
    const cols=[['project',tr('项目','Project')],['version',tr('版本','Version')],['name',tr('文件','File')],['id',tr('批注编号','Note ID')],['text',tr('修改意见','Comment')],['color',tr('颜色','Color')],['status',tr('状态','Status')],['x','X %'],['y','Y %'],['w',tr('宽 %','W %')],['h',tr('高 %','H %')],['time',tr('创建时间','Created')],['updated',tr('处理时间','Updated')]].map(([id,label])=>({id,label}));
    const values=notes.map(m=>{
      const v=versions.find(row=>row.id===m.source);const item={...m,version:versions.indexOf(v)+1,project:v.project,name:v.name};
      for(const key of ['x','y','w','h'])item[key]=m[key]/100;
      return item;
    });
    const groups=plan.groupResolved?{[tr('其他批注','Other notes')]:values.filter(m=>m.status!=='done'),[tr('已解决','Resolved')]:values.filter(m=>m.status==='done')}:{[tr('全部批注','Notes')]:values};
    if(format==='json')return saveTextFile('review.json',JSON.stringify({count:values.length,groups},null,2),'application/json');
    const lines=plan.groupResolved?Object.entries(groups).flatMap(([group,items])=>[{text:group},...items]):values;
    saveTextFile('review.csv',csvText(cols,lines,(_,v)=>v),'text/csv');
  }
  function drawMarkup(root,{plan,rows,marks=[]}){
    const multi=plan.versions,archived=Boolean(draft.archived&&rows.some(r=>r.archived));
    const sources=rows.filter(v=>v.archived===archived),current=sources.find(v=>v.id===draft.current)??sources.at(-1);
    const name=rows[0]?.project??draft.project??'';
    const version=v=>'V'+(rows.indexOf(v)+1);
    const show=v=>{confirmArchive=false;notice=error='';patch({current:v.id,selected:null,anchor:null,zoom:'fit'},true);};
    const actions=box('tools');
    if(multi&&!rows.length){actions.append(textField('project',tr('项目名','Project name'),name,project=>patch({project})));}
    if(multi&&rows.length)actions.append(el('strong','mv-name',name));
    const choose=picker('file',rows.length?tr('＋ 添加图片','＋ Add image'):tr('选择本机图片','Choose a local image'),info=>{
      const id=uid();const project=name.trim()||draft.project?.trim()||tr('图片审阅','Review');
      if(plan.limit&&rows.filter(v=>!v.archived).length>=plan.limit){error=tr(`最多保留 ${plan.limit} 个版本，先归档旧版。`,`Archive an old version to stay within ${plan.limit} versions.`);return;}
      return commit('source',{...info,id,project,note:draft.note?.trim()||''},{current:id,archived:false,selected:null,anchor:null,note:'',zoom:'fit'},tr('已添加，可点选或拖框批注。','Added. Click or drag to annotate.'));
    },{primary:!rows.length});
    if(multi&&!archived)actions.append(textField('note',tr('版本说明（可选）','Version notes (optional)'),draft.note,note=>patch({note})));
    actions.append(choose);
    if(rows.some(v=>v.archived))actions.append(action('archived',archived?tr('返回评审','Back to review'):tr('查看归档','Archive'),()=>patch({archived:!archived,selected:null,anchor:null},true)));
    root.append(actions);
    if(!current){root.append(box('empty',el('strong','',archived?tr('暂无归档图片','Nothing archived'):tr('在图片上点选或拖框','Click a point or drag a rectangle')),el('span','',tr('PNG、JPEG、WebP · 图片留在这台电脑上','PNG, JPEG, WebP · Originals stay on this computer'))));return;}
    const versions=box('versions');
    for(const v of sources){const n=rows.slice(0,rows.indexOf(v)+1).filter(r=>r.name===v.name).length;
      const item=button(`${version(v)}   ${v.name}${n>1?' ('+n+')':''}${v.confirmed?' ✓':''}`,'ghost small',()=>show(v));item.title=v.note||v.name;item.dataset.version=v.id;item.setAttribute('aria-pressed',v===current);versions.append(item);}
    root.append(versions);
    const zoom=menu('zoom',tr('图片缩放','Zoom'),[['fit',tr('适应窗口','Fit')],['25','25%'],['50','50%'],['100','100%'],['150','150%'],['200','200%']],draft.zoom??'fit',zoom=>patch({zoom},true));
    const tools=box('tools',el('span','mv-muted',`${current.width} × ${current.height} px`),zoom);
    if(!archived&&multi){
      tools.append(current.confirmed?el('strong','mv-ok',tr('✓ 已确认','✓ Approved')):action('confirm',tr('确认版本','Approve version'),()=>commit('confirm',{id:current.id},{},tr('已确认此版本','Version approved'))));
      tools.append(action('archive',tr('归档','Archive'),()=>{confirmArchive=!confirmArchive;redraw();}));
    }
    root.append(tools);
    if(confirmArchive&&!archived)root.append(box('confirm',el('span','',tr('归档当前版本及其批注？仍可在归档中查看。','Archive this version with its notes? You can still view it later.')),
      action('archive-yes',tr('确认归档','Archive now'),()=>{confirmArchive=false;return commit('archive',{id:current.id},{selected:null,anchor:null},tr('已移到归档','Moved to archive'));},'primary small'),action('archive-no',tr('取消','Cancel'),()=>{confirmArchive=false;redraw();})));
    if(current.note)root.append(el('div','mv-muted',current.note));
    const plane=tagged(box('plane'),'plane');plane.style.aspectRatio=current.width+'/'+current.height;
    if(draft.zoom&&draft.zoom!=='fit')plane.style.width=current.width*Number(draft.zoom)/100+'px';
    mountImage(plane,current,'mv-photo',current.name,true);
    const matching=marks.filter(m=>sources.some(v=>v.id===m.source)&&
      (multi||m.source===current.id)&&(!plan.hideResolved||draft.showDone||m.status==='open')&&
      (!plan.colorFilter||!draft.filterColor||draft.filterColor==='all'||draft.filterColor===m.color)&&
      (!multi||!draft.filterStatus||draft.filterStatus==='all'||draft.filterStatus===m.status));
    const visible=matching.filter(m=>m.source===current.id),selected=visible.find(m=>m.id===draft.selected);
    annotations(plane,current,visible,selected?.id,marks);
    root.append(box('window',plane));
    if(draft.anchor?.source===current.id&&!archived){
      const t=textField('text',tr('写下修改意见','Add a comment'),draft.text,text=>patch({text}));
      const save=()=>{if(!t.value.trim()){t.setCustomValidity(tr('请输入批注','Enter a comment'));t.reportValidity();return;}
        const id=uid();return commit('mark',{...draft.anchor,id,text:t.value.trim(),time:now(),color:draft.color||'red'},
          {anchor:null,text:'',selected:id,filterStatus:'all',filterColor:'all'},tr('批注已保存','Comment saved'));};
      t.onkeydown=e=>{t.setCustomValidity('');if(e.key==='Enter'&&!e.isComposing)save();};
      const colors=box('colors');
      for(const [key,label] of palette()){
        const dot=action(key,'',()=>{patch({color:key});for(const child of colors.children)child.setAttribute('aria-pressed',child===dot);
          plane.querySelectorAll('.is-draft,.mv-frame:last-of-type').forEach(n=>{if(n.classList.contains('is-draft')||n.nextSibling?.classList.contains('is-draft'))n.dataset.color=key;});});
        dot.dataset.color=key;dot.title=label;dot.setAttribute('aria-label',label);dot.setAttribute('aria-pressed',key===(draft.color||'red'));colors.append(dot);
      }
      root.append(box('editor',t,colors,action('save',tr('保存批注','Save note'),save,'primary small'),action('cancel',tr('取消','Cancel'),()=>patch({anchor:null,text:''},true))));
    }else if(selected){
      const detail=tagged(box('detail',el('strong','',selected.text),el('span','mv-muted',statuses().find(([k])=>k===selected.status)?.[1])),'detail');
      if(!archived)for(const [key,title] of statuses())if(key!==selected.status&&(key!=='skip'||multi))detail.append(action(key==='done'?'resolve':key,key==='open'?tr('重新打开','Reopen'):key==='done'?tr('标为已解决','Resolve'):title,
        ()=>commit('status',{id:selected.id,status:key,time:now()},{},tr('状态已更新','Status updated'))));
      root.append(detail);
    }
    const controls=box('tools',el('strong','',tr(`批注 ${matching.length}`,`Notes ${matching.length}`)));
    if(plan.hideResolved){const check=tagged(el('input'),'show-done');check.type='checkbox';check.checked=Boolean(draft.showDone);check.onchange=()=>patch({showDone:check.checked},true);
      const l=el('label','mv-toggle');l.append(check,tr('显示已处理','Show resolved'));controls.append(l);}
    if(multi)controls.append(menu('status-filter',tr('筛选状态','Filter status'),[['all',tr('全部状态','Any status')],...statuses()],draft.filterStatus||'all',filterStatus=>patch({filterStatus},true)));
    if(plan.colorFilter)controls.append(menu('color-filter',tr('筛选颜色','Filter colors'),[['all',tr('全部颜色','Any color')],...palette()],draft.filterColor||'all',filterColor=>patch({filterColor},true)));
    if(multi)controls.append(action('sort',draft.reverse?tr('从旧到新','Oldest first'):tr('从新到旧','Newest first'),()=>patch({reverse:!draft.reverse},true)));
    root.append(controls);
    const ordered=draft.reverse?[...matching].reverse():matching;
    for(const m of ordered){
      const src=sources.find(v=>v.id===m.source),comment=button('','mv-comment',()=>patch({current:src.id,selected:m.id,anchor:null},true));
      comment.dataset.comment=m.id;comment.dataset.color=m.color;comment.setAttribute('aria-pressed',m===selected);
      comment.append(el('b','',marks.indexOf(m)+1),el('span','mv-message',m.text),el('span','mv-muted',`${version(src)} · ${statuses().find(([k])=>k===m.status)?.[1]}`));
      comment.title=m.updated||m.time;root.append(comment);
    }
    if(!matching.length)root.append(el('div','mv-muted',tr('没有符合条件的批注。点图或拖框即可添加。','No matching notes. Click or drag on the image to add one.')));
    if(multi)root.append(box('tools',el('span','mv-muted',tr(`当前筛选 · ${matching.filter(m=>m.status==='open').length} 条待处理`,`Current filter · ${matching.filter(m=>m.status==='open').length} open`)),
      ...['json','csv'].map(key=>action(key,tr('导出 ','Export ')+key.toUpperCase(),()=>exportReport(key,plan,rows,ordered)))));
  }
  function render({surface},busy,issue){
    const root=el('section','mv-review');root.dataset.testid='media';
    const msg=error||issue||notice;
    if(msg){const output=el('div',error||issue?'mv-error':'mv-ok',msg);output.setAttribute('role','status');root.append(output);}
    if(surface.plan.kind==='compare')drawCompare(root,surface.plan,surface.rows);else drawMarkup(root,surface);
    if(busy||pending)root.inert=true;
    return root;
  }
  return {render,reset,unload(){alive=false;latest++;release();}};
}
