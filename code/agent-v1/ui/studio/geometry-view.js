import {deskControls} from './desk-controls.js';
import {profileStats,routeStats} from '../shared/geometry.js';
const ns='http://www.w3.org/2000/svg',uid=()=>crypto.randomUUID();
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
function graphic(type,attrs={},label){
 const n=document.createElementNS(ns,type);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);if(label!=null)n.textContent=label;return n;
}
const hue=['#17745c','#3268b4','#9556b1','#9a571f','#126582'];
const round=n=>String(Number(n.toFixed(3)));
function units(v,scale){if(!/^-?\d+(?:\.\d+)?$/u.test(v))return NaN;const raw=Number(v)*scale;return Number.isSafeInteger(Math.round(raw))&&Math.abs(raw-Math.round(raw))<1e-7?Math.round(raw):NaN;}
const percentage=(v,d)=>`${v>0?'+':''}${v.toFixed(d)}%`;
export function createGeometryView(options){
 const {tr,el,act,mark,box,head,note,start,reset}=deskControls(options,'geo');
 let refocus=false;
 function render(data,busy,error){
  const ui=start(data,busy,error),{title,root,plan:p,form,change,keepView,saved,write,feedback,warn,fact,tabs}=ui;
  const profile=p.mode==='profile',div=profile?1:p.scale,unit=p.unit;
  const {rows,points,ends=[]}=data.surface;
  const row=rows.find(r=>r.id===saved.board)??rows.at(-1),id=row?.id;
  const heading=box('bar',el('h2','sv-title',title));root.append(heading);feedback();
  const selectBoard=board=>({board,creating:false,editing:false,focus:'',active:'',tool:profile?'add':'end',zoom:1});
  if(!row||saved.creating){
   const entry=form('board'),{field,val}=entry;
   const fields=box('grid',field('name',tr('名称','Name')));
   const size=String(Math.min(p.max,10));
   if(!profile)fields.append(field('width',tr('宽','Width')+' · '+unit,'text',size),field('height',tr('高','Height')+' · '+unit,'text',size),field('limit',tr('全程上限','Path limit')+' · '+unit));
   const create=()=>{
    const next={id:uid(),name:val('name')};if(!next.name)return warn(tr('请填写名称。','Enter a name.'));
    if(!profile){for(const k of ['width','height'])next[k]=units(val(k,size),div);
     if(![next.width,next.height].every(n=>n>0&&n<=p.max*div))return warn(tr(`每边须为 ${1/div} ${unit} 的正整数倍，不能大于 ${p.max} ${unit}。`,`Use positive multiples of ${1/div} ${unit} up to ${p.max} ${unit}.`));
     next.limit=units(val('limit'),100);if(!(next.limit>0&&next.limit<=1e8))return warn(tr('请填写大于零的上限，最多两位小数。','Use a positive limit with at most two decimal places.'));
    }
    write('board',next,tr('已创建。','Created.'),()=>{entry.clear();keepView(selectBoard(next.id));});
   };
   root.append(box('section',head(profile?tr('新建剖面','New profile'):tr('新建平面图','New plan')),fields,
    note(profile?tr(`里程 0–${p.max}，高程 ${p.bottom}–${p.top} ${unit}。起点里程固定。`,`Distance 0–${p.max}, elevation ${p.bottom}–${p.top} ${unit}. Fixed origin.`):tr(`每边最大 ${p.max} ${unit}，吸附间距 ${1/div} ${unit}。`,`Max. ${p.max} ${unit} per side. Grid step ${1/div} ${unit}.`)),
    box('actions',act('create',tr('开始绘制','Start drawing'),create,true),row?act('cancel',tr('返回','Back'),()=>change({creating:false})):null)));return root;
  }
  const menu=mark(el('select','sv-input'),'boards');menu.setAttribute('aria-label',tr('方案','Drawing'));
  for(const r of rows)menu.add(new Option(r.name,r.id));menu.value=id;menu.onchange=()=>change(selectBoard(menu.value));
  heading.append(box('actions',menu,act('new',tr('新建','New'),()=>change({creating:true})),act('edit-name',tr('改名','Rename'),()=>change({editing:!saved.editing}))));
  if(saved.editing){const edit=form('rename-'+id);root.append(box('actions',edit.field('name',tr('名称','Name'),'text',row.name),act('rename',tr('保存','Save'),()=>{
   const name=edit.val('name',row.name);if(!name)return warn(tr('请输入名称。','Enter a name.'));
   write('rename',{id,name},tr('已改名。','Renamed.'),()=>{edit.clear();keepView({editing:false});});}),
   profile?act('remove',tr('删除方案','Delete profile'),()=>{if(confirm(tr('删除当前方案及所有节点？','Delete this profile and its points?')))write('remove',{id},tr('已删除。','Removed.'),()=>keepView(selectBoard(null)));}):null));}
  const stations=profile?points.filter(v=>v.board===id).sort((a,b)=>a.sequence-b.sequence):[];
  const last=stations.at(-1),cursor=p.cursor&&row.cursor>=0&&last&&row.cursor<=last.x?row.cursor:null;
  const stats=profile?profileStats(stations,p,cursor):routeStats(data.surface,id);
  const destinations=ends.filter(v=>v.board===id),paths=stats.paths??[],active=paths.find(r=>r.track.id===saved.active)??paths.at(-1);
  const hidden=new Set(p.visibility?(saved.hidden??[]):[]),only=p.visibility&&!!saved.only;
  const visible=paths.filter(r=>!hidden.has(r.track.id)&&(!only||r.tooLong));
  const trackNodes=active?.nodes.filter(v=>v.track)??[],latest=trackNodes.at(-1);
  const tool=saved.tool??(profile?(stats.at?'cursor':'add'):(paths.length?'move':'end'));
  const fmt=n=>`${n.toFixed(p.digits)} ${unit}`;
  const metrics=profile?
   [fact(tr('总里程','Distance'),`${stats.distance} ${unit}`),fact(tr('累计爬升','Ascent'),`${stats.rise} ${unit}`),fact(tr('累计下降','Descent'),`${stats.fall} ${unit}`),fact(tr('最大绝对坡度','Peak |grade|'),stats.maxSlope.toFixed(p.digits)+'%')]:
   [fact(tr('路线','Routes'),paths.length),fact(tr('超限','Over limit'),stats.over),fact(tr('总长度','Combined'),fmt(stats.total)),fact(tr('可见','Visible'),visible.length)];
  const summary=mark(box('geosum',...metrics),'summary');if(stats.over)metrics[profile?3:1].classList.add('geo-high');root.append(summary);
  const choices=profile?[['add',tr('加点','Add point')],['move',tr('调整','Adjust')],...(p.cursor?[['cursor',tr('游标','Cursor')]]:[])]:
   [['end',tr('放置','Place ')+p.endpoint],['start',tr('放置','Place ')+p.start],['bend',tr('连线','Connect')],['move',tr('调整','Adjust')]];
  const tools=tabs(choices.map(([k,label])=>[k,label,tool===k,()=>change({tool:k})]));
  const tail=profile?last:latest;
  const undo=act('undo',tr('撤回末点','Undo last'),()=>write('undo',{id:tail.id},tr('已撤回。','Undone.'),()=>keepView({focus:''})));
  undo.disabled=!tail||tail.sequence<2||!!active?.target;tools.append(undo);
  if(profile)tools.append(act('zoom',saved.zoom===0?tr('局部','Fit points'):tr('全图','Full extent'),()=>change({zoom:saved.zoom===0?1:0})));
  root.append(tools);
  const status=mark(note(''),'position');const geo=mark(graphic('svg',{viewBox:'0 0 600 326',tabindex:0,role:'group',class:'geo-plot','aria-label':profile?tr('里程和高程剖面，方向键微调所选节点','Profile, arrow keys adjust the selected point'):tr('路线图','Paths')}),'canvas');
  const card=box('geoplot',geo,status);root.append(card);
  let x0=48,y0=22,width=525,height=266,xmax,ymin,ymax;
  if(profile){const lo=Math.min(0,...stations.map(v=>v.y)),hi=Math.max(0,...stations.map(v=>v.y));
   xmax=saved.zoom===0?p.max:Math.min(p.max,Math.max(8*p.dx,Math.ceil((last.x+p.dx)/(4*p.dx))*4*p.dx));
   ymin=saved.zoom===0?p.bottom:Math.max(p.bottom,Math.floor(lo/p.dy-1)*p.dy);
   ymax=saved.zoom===0?p.top:Math.min(p.top,Math.max(7*p.dy,Math.ceil(hi/p.dy+1)*p.dy));
  }else{xmax=row.width;ymin=0;ymax=row.height;const scale=Math.min(width/xmax,height/ymax);width=xmax*scale;height=ymax*scale;x0=(600-width)/2;y0=(310-height)/2;}
  const X=x=>x0+width*x/xmax,Y=y=>y0+height*(ymax-y)/(ymax-ymin);
  const draw=(...args)=>{const n=graphic(...args);geo.append(n);return n;};
  const line=(a,b,attrs)=>draw('line',{x1:X(a.x),y1:Y(a.y),x2:X(b.x),y2:Y(b.y),...attrs});
  const label=(x,y,text,attrs)=>draw('text',{x,y,fill:'#536b65','font-size':12,'text-anchor':'middle',...attrs},text);
  draw('rect',{x:x0,y:y0,width,height,rx:3,fill:'#f5faf8',stroke:'#b8cdc7'});
  const grid=(len,pitch,max)=>Math.max(1,Math.ceil(len/(pitch*max)))*pitch;
  const sx=grid(xmax,profile?p.dx:1,32),sy=grid(ymax-ymin,profile?p.dy:1,20);
  for(let x=0;x<=xmax;x+=sx){line({x,y:ymin},{x,y:ymax},{stroke:'#dbe7e4'});if(x%(Math.ceil(xmax/sx/7)*sx)===0)label(X(x),Y(ymin)+19,round(x/div));}
  for(let y=Math.ceil(ymin/sy)*sy;y<=ymax;y+=sy){line({x:0,y},{x:xmax,y},{stroke:y===0?'#a0bab2':'#dbe7e4'});if(y%(Math.ceil((ymax-ymin)/sy/7)*sy)===0)label(x0-9,Y(y)+4,round(y/div),{'text-anchor':'end'});}
  label(x0+width,Y(ymin)+33,unit,{'text-anchor':'end'});
  const markers=new Map(),plotted=[];
  const dot=(v,color,tag='',end=false)=>{
   const x=X(v.x),y=Y(v.y),selected=v.id===saved.focus;
   const n=draw('circle',{cx:x,cy:y,r:end?7:5.5,stroke:color,'stroke-width':selected?4:2.5,fill:selected?color:'white','data-key':v.id,class:'geo-dot'});
   n.append(graphic('title',{},`${tag} (${v.x/div}, ${v.y/div})`));
   markers.set(v.id,{v,n,end});if(tag)label(x>510?x-14:x+13,y<40?y+18:y-11,tag,{fill:color,'font-weight':650,'text-anchor':x>510?'end':'start'});
  };
  const edges=new Map();
  const linePart=(a,b,stroke)=>{
   const key=[`${a.x},${a.y}`,`${b.x},${b.y}`].sort().join('/');
   const n=line(a,b,{stroke,'stroke-width':3,'stroke-linecap':'round'});
   // A later route must not hide a coincident earlier path. Keep the edges
   // at the exact coordinates and let the colors alternate along that span.
   if(edges.has(key)){
    n.setAttribute('stroke-dasharray','7 10');n.dataset.shared='true';
    edges.get(key).setAttribute('stroke-width',4);
   }else edges.set(key,n);
   plotted.push({a,b,n});
  };
  if(profile){
   if(stations.length>1)draw('polygon',{fill:'#91d8bb',opacity:'.25',points:[`${X(0)},${Y(ymin)}`,...stations.map(v=>`${X(v.x)},${Y(v.y)}`),`${X(last.x)},${Y(ymin)}`].join(' ')});
   for(const {a,b,grade,steep} of stats.segments){const stroke=steep?'#bb3e28':'#14775e';linePart(a,b,stroke);
    if(X(b.x)-X(a.x)>64)label((X(a.x)+X(b.x))/2,(Y(a.y)+Y(b.y))/2-12,percentage(grade,p.digits),{fill:stroke,'font-weight':700});}
   if(stats.at){const a=stats.at;line({x:a.x,y:ymin},{x:a.x,y:ymax},{stroke:'#7255b5','stroke-dasharray':'5 4','stroke-width':2});draw('circle',{cx:X(a.x),cy:Y(a.y),r:4,fill:'#7255b5'});}
   for(const v of stations)dot(v,'#126c56',v.id===saved.focus?`${v.x}, ${v.y}`:'');
  }else{
   for(const path of visible){const color=path.tooLong?'#b1462d':hue[paths.indexOf(path)%hue.length];
    for(let i=1;i<path.nodes.length;i++)linePart(path.nodes[i-1],path.nodes[i],color);
    for(const v of path.nodes)if(v.track)dot(v,color,v.sequence===1?path.track.name:'');}
   for(const target of destinations)dot(target,'#265ba0',target.name,true);
  }
  const point=markers.get(saved.focus)??(profile?markers.get(last.id):null);
  const show=v=>{status.textContent=`X ${round(v.x/div)}   Y ${round(v.y/div)}  ${unit}   ·  `+(profile?
   tr(`吸附 ${p.dx} × ${p.dy}，方向键微调 1。绝对坡度超过 ${p.limit}% 标红。`,`Snap ${p.dx} × ${p.dy}, arrows adjust by 1. Highlight grades beyond ±${p.limit}%.`):
   tr(`吸附 ${1/div}，全程上限 ${(row.limit/100).toFixed(2)} ${unit}。`,`Snap ${1/div}, total limit ${(row.limit/100).toFixed(2)} ${unit}.`));};show(point?.v??{x:0,y:0});
  const focus=(patch)=>{keepView(patch);refocus=true;};
  const savedMessage=tr('已保存。','Saved.');
  const valid=({x,y})=>Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=0&&x<=(profile?p.max:xmax)&&y>=(profile?p.bottom:0)&&y<=(profile?p.top:ymax);
  const outside=()=>warn(profile?tr(`里程须为 0–${p.max}，高程 ${p.bottom}–${p.top} 内的整数。`,`Whole distance 0–${p.max}, elevation ${p.bottom}–${p.top}.`):tr('坐标越界或不在网格上，原图未改变。','Off the grid or outside the drawing. No change.'));
  function move(item,xy,accepted){
   const {v,end}=item;if(!valid(xy))return outside();
   if(profile){const i=v.sequence-1;if((i===0?xy.x!==0:xy.x<=stations[i-1].x)||xy.x>=(stations[i+1]?.x??Infinity))return warn(tr('起点里程固定为 0，相邻节点里程必须严格递增。已恢复原位置。','The origin stays at zero. Distances must strictly increase. Original position restored.'));}
   if(v.x===xy.x&&v.y===xy.y){refocus=true;return change({focus:v.id});}
   write(end?'moveEnd':'move',{id:v.id,...xy},savedMessage,()=>{accepted?.();focus({focus:v.id});});
  }
  const inspect=x=>{if(!last||last.x<x||x<0||!Number.isSafeInteger(x))return warn(tr('请输入起点到末点之间的整数里程。','Use a whole distance within the profile.'));
   write('cursor',{id,x},savedMessage,()=>focus({tool:'cursor'}));};
  const link=v=>{
   if(!active||active.target)return warn(tr('请先放一个新起点。','Place a new start first.'));
   write('join',{id:active.track.id,end:v.id},tr('已连接。','Connected.'),()=>focus({tool:'move',focus:v.id}));
  };
  const entry=form('add-'+id+'-'+tool);
  function place(xy){
   if(!valid(xy))return outside();
   if(profile&&tool==='cursor'&&p.cursor)return inspect(xy.x);
   if(tool==='move')return point?move(point,xy):warn(tr('请选中一个标记。','Select a marker.'));
   const key=uid();
   if(profile){if(xy.x<=last.x)return warn(tr('请在末点右侧添加节点。','Add a point to the right of the last station.'));
    write('point',{board:id,id:key,...xy,sequence:last.sequence+1},savedMessage,()=>{entry.clear();focus({focus:key});});return;}
   if(tool==='end'||tool==='start'){
    const names=tool==='end'?destinations:paths.map(r=>r.track),prefix=tool==='end'?'E':'S';let i=1;while(names.some(v=>v.name===prefix+i))i++;
    write(tool,{id:key,board:id,name:prefix+i,...xy},savedMessage,()=>{entry.clear();focus({tool:tool==='end'?'start':'bend',focus:key,...(tool==='start'?{active:key,only:false}:{})});});return;
   }
   if(!active||active.target)return warn(tr('先放一个起点。','Place a start first.'));
   if(latest.x===xy.x&&latest.y===xy.y)return warn(tr('请选一个不同的拐点。','Choose a different point.'));
   write('point',{track:active.track.id,id:key,sequence:latest.sequence+1,...xy},savedMessage,()=>{entry.clear();focus({focus:key});});
  }
  function location(e,drag){
   const a=new DOMPoint(e.clientX,e.clientY).matrixTransform(geo.getScreenCTM().inverse());
   const x=(a.x-x0)*xmax/width,y=ymax-(a.y-y0)*(ymax-ymin)/height;
   const out=x<-.001*xmax||y<ymin-.001*(ymax-ymin)||x>xmax*1.001||y>ymax+.001*(ymax-ymin);
   const snap=(v,step)=>Math.round(v/step)*step;
   if(profile)return {xy:{x:snap(x,tool==='cursor'&&!drag?1:p.dx),y:snap(y,p.dy)},out};
   return {xy:{x:clamp(Math.round(x),0,xmax),y:clamp(Math.round(y),0,ymax)},out};
  }
  let drag=null;
  geo.onpointerdown=e=>{
   if(e.button!==0||!e.isPrimary)return;geo.focus({preventScroll:true});geo.setPointerCapture(e.pointerId);
   drag={item:markers.get(e.target.dataset.key),x:e.clientX,y:e.clientY,moved:false};
  };
  geo.onpointermove=e=>{const {xy}=location(e,!!drag?.item);show(xy);
   if(!drag?.item)return;
   drag.moved||=Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>3;if(!drag.moved)return;
   const {v,n}=drag.item;
   n.setAttribute('cx',X(xy.x));n.setAttribute('cy',Y(xy.y));
   for(const part of plotted)for(const [field,i]of [['a',1],['b',2]])if(part[field].id===v.id){part.n.setAttribute('x'+i,X(xy.x));part.n.setAttribute('y'+i,Y(xy.y));}
  };
  geo.onpointercancel=()=>{drag=null;change({});};
  geo.onpointerup=e=>{if(!drag)return;const {item,moved}=drag;drag=null;const {xy,out}=location(e,!!item);
   if(item&&moved)return move(item,xy);
   if(item?.end&&tool==='bend')return link(item.v);
   if(out&&!item)return outside();
   if(!profile&&tool==='bend'&&item&&!item.end&&item.v.track!==active?.track.id)return place(xy);
   if(item){refocus=true;return change({focus:item.v.id,...(item.v.track?{active:item.v.track}:{})});}
   if(tool!=='move')place(xy);
  };
  geo.onkeydown=e=>{const delta={ArrowDown:[0,-1],ArrowUp:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]}[e.key];if(!point||!delta||e.repeat)return;e.preventDefault();move(point,{x:point.v.x+delta[0],y:point.v.y+delta[1]});};
  if(refocus&&!busy){refocus=false;requestAnimationFrame(()=>{if(geo.isConnected)geo.focus({preventScroll:true});});}
  const selected=point?.v;
  if(profile&&tool==='cursor'&&p.cursor){
   const readout=form('probe-'+id+'-'+row.cursor),val=cursor??0;
   root.append(mark(box('actions',readout.field('distance',tr('游标里程','Distance'),'text',val),act('inspect',tr('读取','Read'),()=>inspect(units(readout.val('distance',val),1))),
     stats.at?el('strong','sv-code',tr(`高程 ${round(stats.at.y)} ${unit} · 平均坡度 `,`Elevation ${round(stats.at.y)} ${unit} · Mean grade `)+percentage(stats.at.grade,p.digits)):note(tr('在剖面上点击，或输入里程。','Click a position or enter a distance.'))),'readout'));
  }else{
   const editing=tool==='move',xyEntry=editing&&selected?form(`move-${selected.id}-${selected.x}-${selected.y}`):entry;
   const raw=k=>editing&&selected?String(selected[k]/div):'';
   const submit=()=>{const xy=Object.fromEntries(['x','y'].map(k=>[k,units(xyEntry.val(k,raw(k)),div)]));if(editing&&point)move(point,xy,xyEntry.clear);else place(xy);};
   const inputs=box('actions',xyEntry.field('x',profile?tr('里程','Distance'):'X','text',raw('x')),xyEntry.field('y',profile?tr('高程','Elevation'):'Y','text',raw('y')),act('precise',editing?tr('更新坐标','Update'):tr('按坐标添加','Add by coordinates'),submit));
   inputs.onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();submit();}};
   if(!profile&&point?.end){const target=point.v,linked=paths.filter(r=>r.track.end===target.id).length;
    inputs.append(act('delete-end',tr('删除','Remove ')+target.name,()=>{
     if(linked&&!confirm(tr(`一并删除 ${linked} 条关联路线？`,`Also remove ${linked} linked paths?`)))return;
     write('removeEnd',{id:target.id},tr('已删除。','Removed.'),()=>keepView({focus:''}));}));}
   root.append(inputs);
  }
  if(profile){
   const list=mark(box('geoitems'),'list');
   for(const [i,v]of stations.entries()){
    const seg=stats.segments[i-1];const label=seg?`${p.item} ${i}`:tr('起点','Origin');
    const btn=act('node-'+i,'',()=>change({focus:v.id,tool:'move'}));btn.className='sv-geonode';btn.setAttribute('aria-pressed',String(v.id===selected?.id));
    btn.append(el('strong','',label),el('span','',`(${v.x}, ${v.y}) ${unit}`),el('strong',seg?.steep?'geo-high':'sv-code',seg?percentage(seg.grade,p.digits):'—'));list.append(btn);
   }root.append(list);
  }else{
   const list=mark(box('geoitems'),'list');
   const toggle=(key,label,checked,apply)=>{const n=mark(el('input',''),key);n.type='checkbox';n.checked=checked;n.onchange=()=>apply(n.checked);const l=el('label','sv-check');l.append(n,document.createTextNode(label));return l;};
   if(p.visibility)root.append(toggle('only',tr('只看超限','Over limit only'),only,value=>change({only:value})));
   if(!paths.length)list.append(note(destinations.length?tr('放置起点，再点拐点并点击终点连接。','Place a start, add bends and click the destination.'):tr('在画布上点出第一个终点。','Click the drawing to place a destination.')));
   for(const [i,v]of paths.entries()){
    if(only&&!v.tooLong)continue;
    const key=v.track.id,target=v.target?.name??tr('未连接','Open'),name=v.track.name+' → '+target;
    const go=act('route-'+i,name,()=>change({active:key,focus:key,tool:v.target?'move':'bend'}));
    go.setAttribute('aria-pressed',String(active?.track.id===key));
    const show=p.visibility?toggle('visible-'+i,tr('显示','Show'),!hidden.has(key),value=>{if(value)hidden.delete(key);else hidden.add(key);change({hidden:[...hidden]});}):null;
    list.append(box('bar',box('actions',go,el('strong',v.tooLong?'geo-high':'sv-code',fmt(v.length)),v.target?el('span',v.tooLong?'sv-alert':'sv-state',v.tooLong?tr('超限','Over limit'):tr('正常','Within limit')):null),box('actions',show,act('delete-'+i,tr('删除','Delete'),()=>{
     if(confirm(tr(`删除 ${name}？`,`Delete ${name}?`)))write('remove',{id:key},tr('已删除。','Removed.'),()=>keepView({focus:'',active:'',tool:'start'}));
    }))));
   }
   if(only&&!stats.over)list.append(note(tr('没有超限路线。','No over-limit paths.')));
   root.append(list);
   if(active&&!active.target&&destinations.length)root.append(box('actions',note(tr('连接至','Connect to')),...destinations.map(v=>act('join-'+v.name,v.name,()=>link(v)))));
  }
  return root;
 }
 return {render,reset};
}
