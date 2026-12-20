import {deskControls} from './desk-controls.js';
import {projectMatrix} from '../shared/matrix.js';
const palette=['#bb5347','#34538b','#218878','#e09b36','#7d628d','#273747','#deb2a3','#c3d7b2'];
const between=(v,limit)=>Math.max(0,Math.min(limit-1,v));
export function createMatrixView(options){
 const {tr,el,act,mark,box,head,note,start,whole,reset}=deskControls(options,'matrix');
 let cursor=0,refocus=false,scroll;
 function render(data,busy,error){
  const {root,title,plan,saved,keepView,change,form,write,warn,feedback}=start(data,busy,error);
  const boards=data.surface.rows,board=boards.find(r=>r.id===saved.board)??boards.at(-1);
  root.classList.add('mx-root');const top=box('bar',el('h2','sv-title',title));root.append(top);feedback();
  const grid=board&&projectMatrix(data.surface,board.id);
  const issue=()=>warn(tr(`行列数需要 1 至 ${plan.max} 的整数。`,`Use 1 to ${plan.max} rows and columns.`));
  if(!board||saved.creating||saved.resize){
   const resizing=board&&saved.resize,entry=form(resizing?'size'+board.id:'create'),size=String(Math.min(16,plan.max));
   const cw=resizing?String(grid.cols):size,rh=resizing?String(grid.rows):size;
   const create=()=>{
    const cols=whole(entry.val('cols',cw)),rows=whole(entry.val('rows',rh));
    if(![cols,rows].every(n=>n>=1&&n<=plan.max))return issue();
    const id=crypto.randomUUID();
    const done=()=>{cursor=0;scroll=null;entry.clear();keepView({board:resizing?board.id:id,creating:false,resize:false});};
    if(resizing){
     if(cols===grid.cols&&rows===grid.rows)return change({resize:false});
     const count=[...grid.cells.keys()].filter(k=>k%grid.cols>=cols||Math.floor(k/grid.cols)>=rows).length;
     if(!confirm(tr(`确认改为 ${cols} 列 × ${rows} 行？将裁掉 ${count} 个已填格。`,`Resize to ${cols} × ${rows}? ${count} filled cells will be cropped.`)))return;
     return write('stroke',{id,board:board.id,tool:'resize',tone:'',cells:'',cols,rows},tr('尺寸已更新。','Grid resized.'),done);
    }
    const name=entry.val('name')||tr(`图案 ${boards.length+1}`,`Pattern ${boards.length+1}`);
    if(name.length>48)return warn(tr('请缩短图名。','Shorten the name.'));
    write('board',{id,name,cols,rows},tr('已新建，请添加颜色。','Grid created. Add a color.'),done);
   };
   const panel=el('form','sv-card');panel.onsubmit=e=>{e.preventDefault();create();};
   panel.append(head(resizing?tr('修改网格尺寸','Resize grid'):tr('新建网格','Create grid')),
    box('fields',resizing?null:entry.field('name',tr('图案名称','Pattern name')),entry.field('cols',tr('列数','Columns'),'whole',cw),entry.field('rows',tr('行数','Rows'),'whole',rh)),
    box('actions',act('create',resizing?tr('更改尺寸','Resize'):tr('新建','Create'),create,true),board?act('cancel',tr('取消','Cancel'),()=>change({creating:false,resize:false})):null));root.append(panel);return root;
  }
  const {cols,rows,counts,cells}=grid,total=cols*rows,colors=grid.palette,tone=colors.find(c=>c.id===saved.tone)??colors.at(-1);
  const select=mark(el('select','sv-input'),'select');select.setAttribute('aria-label',tr('当前图案','Current grid'));
  for(const item of boards)select.add(new Option(item.name,item.id));select.value=board.id;select.onchange=()=>{cursor=0;scroll=null;change({board:select.value});};
  top.append(box('actions',select,act('new',tr('新建','New'),()=>change({creating:true}))));
  const canvas=mark(el('canvas','mx-grid'),'canvas'),wrap=box('matrix',canvas);canvas.tabIndex=0;
  const step=Math.max(14,Math.min(44,Math.floor(350/cols))),width=cols*step,height=rows*step;
  canvas.width=width;canvas.height=height;canvas.setAttribute('aria-label',tr('方向键移动，空格填色，删除键清空','Arrow keys move, Space fills, Delete clears'));
  const context=canvas.getContext('2d'),position=mark(el('output','sv-note'),'position');cursor=between(cursor,total);
  const ink=new Map(colors.map(c=>[c.id,c.ink]));
  const numbers=new Map(),blank=mark(el('strong','',String(grid.blank)),'blank');
  const summary=box('summary',head(plan.item));
  for(const [i,c] of colors.entries()){
   const button=act('tone-'+i,'',()=>change({tone:c.id})),number=mark(el('strong','',String(counts.get(c.id))),'count-'+i),swatch=el('span','mx-ink');swatch.style.background=c.ink;numbers.set(c.id,number);
   button.className='mx-tone';button.append(swatch,el('span','',c.name),number);button.setAttribute('aria-pressed',String(c===tone));summary.append(button);
  }
  const color=form('color'+board.id),defaultInk=palette[colors.length%palette.length];
  const add=()=>{const name=color.val('label'),ink=color.val('ink',defaultInk);
   if(!name||name.length>48||colors.some(c=>c.name===name))return warn(tr('请输入不同的颜色名称，最多 48 个字。','Choose a unique name up to 48 characters.'));
   const id=crypto.randomUUID();write('color',{id,board:board.id,name,ink},tr('已选中','Selected ')+name,()=>{color.clear();keepView({tone:id});});};
  const addForm=el('form','mx-add');addForm.onsubmit=e=>{e.preventDefault();add();};addForm.append(color.field('ink',tr('色值','Color'),'color',defaultInk),color.field('label',plan.item+tr('名称',' name')),act('color',tr('添加','Add'),add));
  summary.append(addForm,box('bar',note(tr('空白','Blank')),blank),box('bar',note(tr('总格','Total')),mark(el('strong','',String(total)),'total')));
  // Keep transient feedback outside the canvas flow. A save must not change
  // which cell is under a stationary pointer.
  const notice=root.querySelector('.sv-feedback');if(notice)summary.append(notice);
  // Draw the committed grid once. A pointer move touches only the two cursor
  // cells and newly crossed empty cells. A cancelled stroke restores its trail.
  context.fillStyle='#fff';context.fillRect(0,0,width,height);
  const paint=(k,color)=>{context.fillStyle=color;context.fillRect((k%cols)*step+1,Math.floor(k/cols)*step+1,step-1,step-1);};
  context.strokeStyle='#526b702d';context.beginPath();
  for(let x=.5;x<width;x+=step){context.moveTo(x,0);context.lineTo(x,height);}
  for(let y=.5;y<height;y+=step){context.moveTo(0,y);context.lineTo(width,y);}context.stroke();
  for(const [k,v]of cells)paint(k,ink.get(v));
  let marked,trail;
  const restore=k=>paint(k,ink.get(cells.get(k))??'#fff');
  const draw=(pending,added=[])=>{
   if(trail&&trail!==pending)for(const k of trail)restore(k);
   if(marked!=null){if(pending?.has(marked))paint(marked,tone.ink);else restore(marked);}
   if(pending)for(const k of trail===pending?added:pending)paint(k,tone.ink);
   trail=pending;marked=null;
   if(canvas===document.activeElement){marked=cursor;context.lineWidth=2;context.strokeStyle='#122833';context.strokeRect((cursor%cols)*step+2,Math.floor(cursor/cols)*step+2,step-3,step-3);}
   const count=pending?.size??0;
   if(tone)numbers.get(tone.id).textContent=String(counts.get(tone.id)+count);blank.textContent=String(grid.blank-count);
   position.textContent=tr(`第 ${1+Math.floor(cursor/cols)} 行 · 第 ${cursor%cols+1} 列`,`Row ${1+Math.floor(cursor/cols)} · Col ${cursor%cols+1}`);
  };
  const commit=(tool,values)=>{
   if(busy)return;
   scroll=[wrap.scrollLeft,wrap.scrollTop];refocus=document.activeElement===canvas;
   return write('stroke',{board:board.id,id:crypto.randomUUID(),tool,cols,rows,tone:['fill','brush'].includes(tool)?tone.id:'',cells:values?JSON.stringify(values):''},tr('已保存','Saved'));
  };
  const missing=()=>warn(tr('请先添加并选择颜色。','Add and select a color first.'));
  const single=(n,erase=false)=>{
   if(erase){if(cells.has(n))commit('clear',[n]);return;}
   if(!tone)return missing();if(cells.get(n)!==tone.id)commit('fill',[n]);
  };
  const undo=()=>grid.canUndo&&commit('undo'),redo=()=>grid.canRedo&&commit('redo');
  const u=act('undo',tr('撤销','Undo'),undo),r=act('redo',tr('重做','Redo'),redo);u.disabled=!grid.canUndo;r.disabled=!grid.canRedo;
  let drag;
  const hit=e=>{const b=canvas.getBoundingClientRect(),x=Math.floor((e.clientX-b.left)*cols/b.width),y=Math.floor((e.clientY-b.top)*rows/b.height);return x>=0&&y>=0&&x<cols&&y<rows?y*cols+x:null;};
  canvas.oncontextmenu=e=>e.preventDefault();canvas.onfocus=canvas.onblur=()=>draw(drag?.points);
  canvas.onpointerdown=e=>{
   const n=hit(e);if(n===null||busy||drag||![0,2].includes(e.button))return;
   e.preventDefault();cursor=n;canvas.focus({preventScroll:true});if(e.button===2){draw();return single(n,true);}
   if(!tone)return missing();canvas.setPointerCapture(e.pointerId);
   drag={start:n,last:n,id:e.pointerId,points:new Set(cells.has(n)?[]:[n])};draw(drag.points);
  };
  canvas.onpointermove=e=>{const n=hit(e);if(n===null||busy||n===cursor)return;cursor=n;const added=[];
   if(drag&&plan.brush&&e.pointerId===drag.id){
    const x=drag.last%cols,y=Math.floor(drag.last/cols),dx=n%cols-x,dy=Math.floor(n/cols)-y,length=Math.max(Math.abs(dx),Math.abs(dy));
    for(let i=1;i<=length;i++){const p=Math.round(y+dy*i/length)*cols+Math.round(x+dx*i/length);if(!cells.has(p)&&!drag.points.has(p)){drag.points.add(p);added.push(p);}}
    if(n!==drag.last)drag.moved=true;drag.last=n;
   }
   draw(drag?.points,added);
  };
  canvas.onpointercancel=canvas.onlostpointercapture=()=>{if(drag){drag=null;draw();}};
  canvas.onpointerup=e=>{if(!drag||drag.id!==e.pointerId)return;const d=drag;drag=null;
   if(d.moved&&plan.brush){if(d.points.size)commit('brush',[...d.points]);else draw();}
   else if(hit(e)===d.start)single(d.start);else draw();};
  canvas.onkeydown=e=>{
   if(busy||drag)return;
   const x=cursor%cols,y=Math.floor(cursor/cols);
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z')e.shiftKey?redo():undo();
   else if(e.key===' '||e.key==='Enter')single(cursor);else if(['Backspace','Delete'].includes(e.key))single(cursor,true);
   else if(['ArrowDown','ArrowUp','ArrowLeft','ArrowRight'].includes(e.key)){
    const nx=between(x+Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft'),cols),ny=between(y+Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'),rows);cursor=ny*cols+nx;
    if(nx*step<wrap.scrollLeft||nx*step+step>wrap.scrollLeft+wrap.clientWidth)wrap.scrollLeft=nx*step-wrap.clientWidth/2;
    if(ny*step<wrap.scrollTop||ny*step+step>wrap.scrollTop+wrap.clientHeight)wrap.scrollTop=ny*step-wrap.clientHeight/2;draw();
   }else return;e.preventDefault();};
  const tools=box('actions',note(`${cols} × ${rows}`),u,r,act('resize',tr('改尺寸','Resize'),()=>change({resize:true})),position);
  root.append(tools,box('pattern',wrap,summary),note(plan.brush?tr('左键拖过空白格可连续填色，整笔撤销。右键清空一格。','Drag across empty cells. Undo a stroke at a time. Right-click clears one cell.'):tr('左键填色，右键清空。方向键移动，空格填色。','Left-click fills. Right-click clears. Arrow keys move, Space fills.')));
  draw();if(!busy)queueMicrotask(()=>{if(!root.isConnected)return;if(scroll){[wrap.scrollLeft,wrap.scrollTop]=scroll;scroll=null;}if(refocus){canvas.focus({preventScroll:true});refocus=false;}});
  return root;
 }
 return {render,reset};
}
