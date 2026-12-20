export function measurePath(points,plan){
  const byColor=new Map(),segments=[];let total=0,over=0;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],color=(plan.colorAt==='start'?a:b).color;
    const length=Math.hypot(a.x-b.x,a.y-b.y),long=length>plan.above;
    const stats=byColor.get(color)??{color,count:0,length:0};
    stats.count++;stats.length+=length;byColor.set(color,stats);
    segments.push({a,b,color,length,long});total+=length;if(long)over++;
  }
  return {total,over,segments,byColor:[...byColor.values()]};
}

import {deskControls} from './desk-controls.js';
const colors=['#c83d53','#1667c6','#13816d','#d67c1a','#7047ad','#27354a'];
const colorName=(tr,v)=>[tr('红','Red'),tr('蓝','Blue'),tr('绿','Green'),tr('橙','Orange'),tr('紫','Purple'),tr('墨','Ink')][colors.indexOf(v)]??v;
const validColor=v=>/^#[a-f0-9]{6}$/iu.test(v)?v:colors[0];
export function createPathView(options){
  const {tr,el,act,mark,box,head,note,start,whole,reset}=deskControls(options,'path');
  function render(data,busy,error){
    const {title,root,plan,saved,keepView,change,form,write,warn,feedback}=start(data,busy,error);
    root.classList.add('path-editor');
    const {rows,points:all}=data.surface;
    const board=rows.find(r=>r.id===saved.board)??rows.at(-1);
    const header=box('row',el('h2','',title));root.append(header);feedback();
    if(!board||saved.creating){
      const {field,val,clear}=form('new');const size=String(Math.max(plan.min,Math.min(plan.max,300)));
      const create=()=>{
        const width=whole(val('width',size)),height=whole(val('height',size)),name=val('name');
        if(!name||![width,height].every(n=>n>=plan.min&&n<=plan.max))return warn(tr(`请填写图名，每边用 ${plan.min} 至 ${plan.max} 的整数。`,`Name the drawing and use whole dimensions between ${plan.min} and ${plan.max}.`));
        const id=crypto.randomUUID();write('board',{id,name,width,height},tr('画布已就绪，点一下落下起点。','Click to start a path.'),()=>{clear();keepView({board:id,creating:false});});
      };
      const wrap=el('form','sv-card');wrap.onsubmit=e=>{e.preventDefault();create()};
      const go=act('create',tr('开始绘制','Start drawing'),()=>{},true);go.type='submit';
      wrap.append(head(tr('新建画布','New canvas')),box('form',field('name',tr('图名','Drawing name')),field('width',tr('宽','Width')+' · '+plan.unit,'whole',size),field('height',tr('高','Height')+' · '+plan.unit,'whole',size)),
        box('actions',note(tr(`每边 ${plan.min}–${plan.max} ${plan.unit}，整格吸附。`,`Each side ${plan.min}–${plan.max} ${plan.unit}. Snap to whole units.`)),board?act('cancel',tr('返回','Back'),()=>change({creating:false})):null,go));
      root.append(wrap);return root;
    }
    const select=mark(el('select','sv-input'),'choose');select.setAttribute('aria-label',tr('图纸','Drawing'));
    for(const r of rows)select.add(new Option(r.name,r.id));select.value=board.id;select.onchange=()=>change({board:select.value});
    header.append(select,act('new',tr('新建画布','New drawing'),()=>change({creating:true})));
    const {width:w,height:h}=board,points=all.filter(pt=>pt.board===board.id).sort((a,b)=>a.sequence-b.sequence);
    const ink=validColor(saved.ink),grid=saved.grid??10,last=points.at(-1),editing=form(board.id);
    const palette=box('actions');palette.classList.add('path-palette');
    for(const [i,v]of colors.entries()){
      const swatch=act('color'+i,'',()=>change({ink:v}));swatch.style.setProperty('--ink',v);
      swatch.title=colorName(tr,v);swatch.setAttribute('aria-label',swatch.title);swatch.setAttribute('aria-pressed',String(ink===v));swatch.classList.add('path-swatch');palette.append(swatch);
    }
    const custom=el('input','path-color');custom.type='color';custom.value=ink;custom.setAttribute('aria-label',tr('自选颜色','Choose color'));custom.onchange=()=>change({ink:custom.value});
    const step=mark(el('select','sv-input'),'grid');step.setAttribute('aria-label',tr('网格','Grid'));
    for(const n of [1,5,10])step.add(new Option(tr('网格 ','Grid ')+n+' '+plan.unit,n));step.value=grid;step.onchange=()=>change({grid:+step.value});
    const undo=act('undo',tr('撤回末点','Undo last'),()=>last&&write('undo',{id:last.id},tr('已撤回最后一个点。','Last point undone.')));undo.disabled=!last;
    palette.append(custom,step,undo);
    const notice=root.querySelector('.sv-feedback');
    const main=el('div','path-main'),stage=el('div','path-stage'),panel=mark(el('div','path-summary'),'summary');
    const drawing=mark(el('canvas','path-canvas'),'drawing');drawing.setAttribute('aria-label',tr('点击追加点，拖动修改位置','Click to add, drag to move'));
    const ratio=w/h;drawing.style.width=`min(100%,${Math.round(408*ratio)}px)`;drawing.style.aspectRatio=String(ratio);
    const cursor=mark(note(''),'position');const status=(x,y)=>{cursor.textContent=`X ${x}   Y ${y}  ·  ${w} × ${h} ${plan.unit}`;};status(last?.x??0,last?.y??0);
    const format=v=>v.toFixed(plan.digits)+' '+plan.unit;
    function paint(active=points){
      panel.replaceChildren();const m=measurePath(active,plan);
      panel.append(note(tr('总长度','Total length')),mark(el('strong','path-number',format(m.total)),'total'),mark(note(`${m.segments.length} ${plan.item} · ${active.length} ${tr('点','points')}`),'count'));
      if(plan.above!==undefined)panel.append(mark(el('span',m.over?'path-warn':'sv-note',tr(`超过 ${plan.above} ${plan.unit} · ${m.over} 段`, `Over ${plan.above} ${plan.unit} · ${m.over}`)),'over'));
      const rect=drawing.getBoundingClientRect(),width=rect.width||360,height=rect.height||width/ratio;
      drawing.width=Math.round(width*2);drawing.height=Math.round(height*2);const ctx=drawing.getContext('2d');ctx.scale(2,2);
      const sx=width/w,sy=height/h;ctx.lineWidth=.6;ctx.strokeStyle='#c3d4ce';ctx.beginPath();
      const repeat=grid*Math.max(1,Math.ceil(1/(grid*Math.min(sx,sy))));
      for(let x=0;x<=w;x+=repeat){ctx.moveTo(x*sx,0);ctx.lineTo(x*sx,height)}
      for(let y=0;y<=h;y+=repeat){ctx.moveTo(0,y*sy);ctx.lineTo(width,y*sy)}ctx.stroke();ctx.lineCap='round';
      for(const {a,b,color,long}of m.segments){
        ctx.beginPath();ctx.moveTo(a.x*sx,a.y*sy);ctx.lineTo(b.x*sx,b.y*sy);
        if(long){ctx.strokeStyle='#ffc934';ctx.lineWidth=10;ctx.stroke();}ctx.strokeStyle=validColor(color);ctx.lineWidth=3;ctx.stroke();
      }
      active.forEach(p=>{ctx.beginPath();ctx.arc(p.x*sx,p.y*sy,4.6,0,Math.PI*2);ctx.fillStyle='white';ctx.fill();ctx.strokeStyle=validColor(p.color);ctx.lineWidth=2.4;ctx.stroke()});
      for(const {color,length,count} of m.byColor){const swatch=el('span','path-key');swatch.style.background=validColor(color);
        const item=el('div','path-item');item.append(swatch,el('span','',colorName(tr,color)),note(`${count} ${plan.item}`),el('strong','',format(length)));panel.append(item);}
      if(!m.byColor.length)panel.append(note(tr('连续点选两个位置画出第一段。','Place two points to draw the first segment.')));
      if(notice)panel.append(notice);
    }
    const coord=e=>{const b=drawing.getBoundingClientRect();return {x:Math.round((e.clientX-b.left)*w/b.width),y:Math.round((e.clientY-b.top)*h/b.height)}};
    const valid=({x,y},i)=>Number.isInteger(x)&&x>=0&&x<=w&&Number.isInteger(y)&&y>=0&&y<=h&&![points[i-1],points[i+1]].some(p=>p&&p.x===x&&p.y===y);
    const deny=()=>warn(tr('请在画布内选择整格坐标，不能与相邻点重合。','Choose whole coordinates within the canvas, distinct from adjacent points.'));
    function append(v){if(!valid(v,points.length))return deny();write('point',{id:crypto.randomUUID(),board:board.id,sequence:points.length+1,color:ink,...v},tr('点已保存。','Point saved.'),editing.clear);}
    let drag=null;
    drawing.onpointerdown=e=>{
      if(e.button!==0||drag)return;const b=drawing.getBoundingClientRect();
      const index=points.findLastIndex(pt=>Math.hypot(pt.x*b.width/w+b.left-e.clientX,pt.y*b.height/h+b.top-e.clientY)<=6);
      drag={id:e.pointerId,index,first:coord(e)};drawing.setPointerCapture(e.pointerId);
    };
    drawing.onpointermove=e=>{const v=coord(e);status(v.x,v.y);if(drag?.id===e.pointerId&&drag.index>=0){const i=drag.index;if(valid(v,i))paint(points.map((p,j)=>i===j?{...p,...v}:p));}};
    drawing.onpointercancel=()=>{drag=null;paint()};
    drawing.onpointerup=e=>{
      if(drag?.id!==e.pointerId)return;const {index:i,first}=drag,v=coord(e);drag=null;
      if(i<0||first.x===v.x&&first.y===v.y)return append(v);
      if(!valid(v,i))return deny();const prev=points[i];if(prev.x===v.x&&prev.y===v.y){paint();return;}
      write('move',{id:prev.id,...v},tr('已移动，长度已重算。','Moved. Lengths updated.'));
    };
    const add=()=>append({x:whole(editing.val('x')),y:whole(editing.val('y'))});
    const entry=box('actions',editing.field('x','X','whole'),editing.field('y','Y','whole'),act('add',tr('追加坐标','Add point'),add),cursor);
    entry.classList.add('path-entry');entry.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();add()}};
    notice?.remove();stage.append(drawing);main.append(stage,panel);root.append(palette,main,entry,note(tr('点选落点，拖动改线。切换颜色不会改动已画线段。','Click to draw. Drag to move. Changing color preserves existing segments.')));
    requestAnimationFrame(()=>{if(!drag&&drawing.isConnected)paint();});return root;
  }
  return {render,reset};
}
