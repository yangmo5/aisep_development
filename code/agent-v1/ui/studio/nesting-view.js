// Geometry for the transient preview only. The trial re-checks each drop against
// current records and resolves simultaneous changes using its normal revision.
export function previewPlacement(sheet,peers,moved,threshold=0){
  const {width:W,height:H,gap,inset}=sheet,{x,y,width:w,height:h,id}=moved;
  const others=peers.filter(p=>p.id!==id&&p.board===sheet.id&&p.placed&&!p.removed);
  function issue(a,b){
    if(a<inset||b<inset||a+w>W-inset||b+h>H-inset)return 'bounds';
    for(const p of others){
      const dx=Math.max(p.x-a-w,a-p.x-p.width),dy=Math.max(p.y-b-h,b-p.y-p.height);
      if(dx<0&&dy<gap||dy<0&&dx<gap)return 'overlap';
    }
    return '';
  }
  if(threshold){
    const near=(v,edges)=>[...new Set(edges.filter(d=>Math.abs(v-d)<=threshold))].sort((a,b)=>Math.abs(a-v)-Math.abs(b-v));
    const xs=near(x,[inset,W-inset-w,...others.flatMap(p=>[p.x+p.width+gap,p.x-w-gap])]);
    const ys=near(y,[inset,H-inset-h,...others.flatMap(p=>[p.y+p.height+gap,p.y-h-gap])]);
    const snaps=xs.flatMap(a=>ys.map(b=>[a,b]));
    snaps.push(...xs.map(a=>[a,y]),...ys.map(b=>[x,b]));
    const found=snaps.find(([a,b])=>!issue(a,b));
    if(found)return {x:found[0],y:found[1],snap:found[0]!==x||found[1]!==y,issue:''};
  }
  return {x,y,snap:false,issue:issue(x,y)};
}
export function createNestingView({el,button,tr,submit,redraw,storageKey}){
  let draft={},error='',pending='',message='';
  try{draft=JSON.parse(sessionStorage.getItem(storageKey))||{};}catch{}
  function keep(patch,update=false){Object.assign(draft,patch);try{sessionStorage.setItem(storageKey,JSON.stringify(draft));}catch{}if(update)redraw();}
  function reset(){draft={};keep({});error=message=pending='';}
  const tag=(node,id)=>{node.dataset.testid='nest-'+id;return node;};
  const wrap=(cls,...nodes)=>{const box=el('div','ns-'+cls);box.append(...nodes);return box;};
  const act=(id,text,fn,main=false)=>tag(button(text,main?'primary small':'ghost small',fn),id);
  const whole=v=>/^\d+$/.test(v)&&Number.isSafeInteger(+v)?+v:null;
  function field(key,title,initial='',text=false){
    const node=el('label','ns-field',title),input=el('input','ns-input');input.name=key;input.value=draft[key]??initial;
    input.autocomplete='off';if(!text)input.inputMode='numeric';input.oninput=()=>keep({[key]:input.value});node.append(input);return node;
  }
  function fail(msg){error=msg;pending=message='';redraw();}
  function save(op,values,patch,success,denied){
    error=message='';pending=denied;
    return submit({actionId:'action.interaction.'+op,input:Object.fromEntries(Object.entries(values).map(([k,v])=>[op+'.'+k,v]))},()=>{
      keep(patch);pending='';message=success;
    });
  }
  function render({surface:{rows,pieces,plan},last},busy,issue){
    const root=tag(el('section','ns-layout'),'view'),sheet=rows.find(r=>r.id===draft.board)??rows.at(-1),gap=plan.spacing==='gap';root.inert=busy;
    const bad=error||issue||(last?.status==='denied'&&pending);
    const status=tag(el('div',bad?'ns-status bad':'ns-status',bad||message||''),'status');status.setAttribute('role','status');
    const small=tr('请填写正整数尺寸。','Use positive whole dimensions.');
    const dims=p=>`${p.width} × ${p.height}`;
    if(!sheet||draft.newSheet){
      const form=wrap('form',field('w',tr('宽度','Width')),field('h',tr('高度','Height')));
      if(gap)form.append(field('inset',tr('边缘留边','Outer inset'),0),field('gap',tr('件间净缝','Clearance'),0));
      form.append(act('create',tr('新建板材','Create sheet'),()=>{
        const width=whole(draft.w),height=whole(draft.h),inset=gap?whole(draft.inset??0):0,g=gap?whole(draft.gap??0):0;
        if(!width||!height)return fail(small);
        if(inset===null||g===null||inset*2>=Math.min(width,height))return fail(tr('间距和留边不能为负，留边后要有可用区域。','Check margins and usable area.'));
        const id=crypto.randomUUID();return save('board',{id,width,height,inset,gap:g},{board:id,newSheet:false,selected:null,w:'',h:''},tr('板材就绪。下方添加第一件。','Sheet ready. Add a piece below.'));
      },true));
      if(sheet)form.append(act('back',tr('返回','Back'),()=>keep({newSheet:false},true)));
      root.append(el('h2','ns-heading',tr('设置板材','Set up the sheet')+' · '+plan.unit),form,status);
      root.append(el('p','ns-note',gap?tr('相邻两件共用一道净缝，板边单独留边。','Set one gap between adjacent pieces and a separate outer margin.'):tr('允许共边、碰角。旋转时左上角不动。','Edge and corner contact allowed. Rotate about the top left.')));return root;
    }
    const all=pieces.filter(p=>p.board===sheet.id&&!p.removed),placed=all.filter(p=>p.placed);
    const area=sheet.width*sheet.height,used=placed.reduce((a,p)=>a+p.width*p.height,0);
    const chosen=all.find(p=>p.id===draft.selected)??all.at(-1);
    const sheetPick=el('select','ns-picker');sheetPick.setAttribute('aria-label',tr('板材','Sheet'));
    rows.forEach((r,i)=>sheetPick.add(new Option(`${i+1} · ${dims(r)} ${plan.unit}`,r.id,false,sheet.id===r.id)));
    sheetPick.onchange=()=>keep({board:sheetPick.value,selected:null,x:null,y:null},true);
    const stats=wrap('metrics');
    for(const [id,label,value] of [['count',tr('已放置','Placed'),placed.length],['used',tr('已用面积','Used'),used],['remain',tr('剩余面积','Remaining'),area-used],['util',tr('利用率','Utilization'),(used*100/area).toFixed(2)+'%']]){
      stats.append(wrap('metric',el('span','',label),tag(el('strong','',String(value)),id)));
    }
    const headers=wrap('row',sheetPick,act('new',tr('＋ 板材','＋ Sheet'),()=>keep({newSheet:true},true)));
    if(gap)headers.append(el('small','ns-note',tr(`留边 ${sheet.inset} · 净缝 ${sheet.gap}`,`Inset ${sheet.inset} · Gap ${sheet.gap}`)));
    if(gap||plan.snap){
      const snap=tag(el('input',''),'snap');snap.type='checkbox';snap.checked=draft.snap??(gap&&!plan.snap);
      snap.onchange=()=>keep({snap:snap.checked});const toggle=el('label','ns-toggle');toggle.append(snap,tr('自动贴边','Snap'));
      headers.append(toggle);
      if(plan.snap)headers.append(el('small','ns-note',`≤ ${plan.snap} ${plan.unit}`));
      else headers.append(field('threshold',tr('距离','Within')+` (${plan.unit})`,3));
    }
    const board=tag(wrap('sheet'),'sheet');board.style.aspectRatio=sheet.width+'/'+sheet.height;
    board.style.maxWidth=`${Math.max(90,315*sheet.width/sheet.height)}px`;
    const position=tag(el('output','ns-position',tr('拖动零件到板上，或输入精确坐标。','Drag onto the sheet or enter exact coordinates.')),'position');
    const geometry=(node,p)=>Object.assign(node.style,{left:p.x*100/sheet.width+'%',top:p.y*100/sheet.height+'%',width:p.width*100/sheet.width+'%',height:p.height*100/sheet.height+'%'});
    if(sheet.inset){const rim=wrap('rim');geometry(rim,{x:sheet.inset,y:sheet.inset,width:sheet.width-2*sheet.inset,height:sheet.height-2*sheet.inset});board.append(rim);}
    function select(p){error=message=pending='';keep({selected:p.id,x:null,y:null},true);}
    const directed=p=>!p.placed&&draft.turn?.[p.id]?{...p,width:p.height,height:p.width}:p;
    const invalid=tr('位置越界、重叠或间距不足。已保留上次位置。','Out of bounds or too close. The last position is unchanged.');
    function place(p,x,y){
      if(p.locked)return;
      if(x===null||y===null)return fail(tr('请输入非负整数坐标。','Enter whole, nonnegative coordinates.'));
      const {width,height,id}=p;
      return save('place',{id,width,height,x,y},{selected:id,x:null,y:null},tr(`已保存位置 (${x}, ${y})。`,`Saved at (${x}, ${y}).`),invalid);
    }
    function grip(node,p){
      node.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();select(p);}};
      node.onpointerdown=e=>{
        if(e.button!==0||busy)return;
        if(p.locked){select(p);return;}
        node.setPointerCapture(e.pointerId);
        const rect=board.getBoundingClientRect(),box=node.getBoundingClientRect();
        const offX=p.placed?e.clientX-box.left:0,offY=p.placed?e.clientY-box.top:0;
        let preview=null,ghost=wrap('ghost');
        function move(next){
          if(!preview&&Math.hypot(next.clientX-e.clientX,next.clientY-e.clientY)<1.5)return;
          if(!preview){board.append(ghost);node.classList.add('moving');}
          const x=Math.round((next.clientX-rect.left-offX)*sheet.width/rect.width),y=Math.round((next.clientY-rect.top-offY)*sheet.height/rect.height);
          const enabled=draft.snap??(gap&&!plan.snap);
          const limit=enabled&&(gap||p.placed)?plan.snap??whole(draft.threshold??3):0;
          preview=previewPlacement(sheet,placed,{...p,x,y},limit);geometry(ghost,{...p,...preview});
          ghost.classList.toggle('invalid',!!preview.issue);
          const note=preview.issue==='bounds'?tr('越界','Outside'):preview.issue?tr('重叠或净缝不足','Conflict'):preview.snap?tr('已吸附','Snapped'):tr('可放置','Available');
          position.textContent=`X ${preview.x}   Y ${preview.y}  ·  ${note}`;position.classList.toggle('bad',!!preview.issue);
        }
        const end=()=>{node.onpointermove=node.onpointerup=node.onpointercancel=node.onlostpointercapture=null;ghost.remove();node.classList.remove('moving');};
        node.onpointermove=move;node.onpointercancel=node.onlostpointercapture=()=>{end();redraw();};
        node.onpointerup=up=>{move(up);end();if(preview)return place(p,preview.x,preview.y);select(p);};
      };
    }
    const tray=wrap('tray');
    all.forEach((raw,i)=>{
      const p=directed(raw),node=tag(el('button',p.placed?'ns-piece':'ns-stage'),(p.placed?'piece':'stage')+i);node.type='button';
      node.setAttribute('aria-pressed',String(chosen?.id===p.id));node.title=p.name+' · '+dims(p);node.dataset.tone=String(i%3);
      node.append(el('strong','',(p.locked?'▣ ':'')+p.name),el('span','',dims(p)));grip(node,p);
      if(p.placed){geometry(node,p);board.append(node);}else tray.append(node);
    });
    root.append(stats,headers,wrap('work',board),position);
    if(tray.childElementCount)root.append(tray);
    if(chosen){
      const p=directed(chosen),ops=wrap('row',el('strong','ns-name',p.name+' · '+dims(p)));
      ops.append(field('x','X',p.placed?p.x:sheet.inset),field('y','Y',p.placed?p.y:sheet.inset));
      const locate=act('locate',tr('定位','Place'),()=>place(p,whole(draft.x??p.x),whole(draft.y??p.y))),turn=act('turn',tr('旋转 90°','Rotate 90°'),()=>{
        if(p.placed)return place({...p,width:p.height,height:p.width},p.x,p.y);
        keep({turn:{...draft.turn,[p.id]:!draft.turn?.[p.id]}},true);
      });
      const discard=act('remove',tr('移除','Remove'),()=>save('discard',{id:p.id},{selected:null,x:null,y:null},tr('已移除。','Removed.')));
      locate.disabled=turn.disabled=discard.disabled=p.locked;ops.append(locate,turn,discard);
      if(plan.locking&&p.placed)ops.append(act('lock',p.locked?tr('解锁','Unlock'):tr('锁定','Lock'),()=>save('lock',{id:p.id,value:!p.locked},{selected:p.id},p.locked?tr('已解锁。','Unlocked.'):tr('已锁定。','Locked.'))));
      root.append(ops);
    }
    const add=act('add',tr('＋ 新增','＋ Add'),()=>{
      const width=whole(draft.width),height=whole(draft.height),name=draft.name?.trim()||plan.item+' '+(pieces.length+1);
      if(!width||!height)return fail(small);
      const id=crypto.randomUUID();return save('piece',{id,board:sheet.id,name,width,height},{selected:id,name:'',x:null,y:null},tr('从待排区拖入板材。','Drag this piece onto the sheet.'));
    },true);
    root.append(wrap('form',field('name',plan.item,'',true),field('width',tr('宽度','Width')),field('height',tr('高度','Height')),add),status);
    return root;
  }
  return {render,reset};
}
