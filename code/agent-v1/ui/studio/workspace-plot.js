// Every point addresses the same authorized row as its list entry.
export function pointPlot({host,plot,rows,fieldName,title,open,tr,el,busy}){
  const {x,y,size,label}=plot;
  host.replaceChildren();if(!rows.length)return;
  if(!rows.every(row=>[x,y,size].filter(Boolean).every(k=>Number.isFinite(row[k])))){
    host.textContent=tr('当前记录缺少绘图所需的数值。','Some chart values are unavailable.');return;
  }
  function svg(tag,attrs,text){
    const n=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));
    if(text!==undefined)n.textContent=text;return n;
  }
  const box=svg('svg',{viewBox:'0 0 600 244',role:'group','aria-label':`${fieldName(x)} × ${fieldName(y)}`});
  const wrap=el('figure','lr-plot'),head=el('figcaption','lr-plot-head');
  head.append(el('strong','',`${fieldName(y)} ↑`),el('span','',size?tr(`圆面积 · ${fieldName(size)}`,`Bubble area · ${fieldName(size)}`):tr('散点图','Scatter plot')));
  const span=k=>{const min=Math.min(0,...rows.map(r=>r[k])),max=Math.max(0,...rows.map(r=>r[k]));return [min,max-min||1];};
  const [x0,dx]=span(x),[y0,dy]=span(y),max=size?Math.max(1,...rows.map(r=>Math.abs(r[size]))):1;
  const format=v=>Number(v.toPrecision(3));
  for(let i=0;i<=4;i++){
    const xp=64+118*i,yp=185-38*i;
    box.append(svg('line',{x1:64,x2:536,y1:yp,y2:yp,stroke:'#dbe6e7','stroke-dasharray':i?'3 4':'0'}),svg('text',{x:44,y:yp+4,'text-anchor':'end'},format(y0+i*dy/4)),svg('text',{x:xp,y:211,'text-anchor':'middle'},format(x0+i*dx/4)));
  }
  box.append(svg('text',{x:550,y:236,'text-anchor':'end',class:'lr-plot-axis'},fieldName(x)+' →'));
  const hint=el('div','lr-plot-hint');const reset=()=>hint.textContent=tr('指向数据点查看数值，点击打开记录。','Hover to inspect a point. Select it to open the record.');reset();
  const placed=[];
  for(const r of size?[...rows].sort((a,b)=>Math.abs(b[size])-Math.abs(a[size])):rows){
    const cx=64+472*(r[x]-x0)/dx,cy=185-152*(r[y]-y0)/dy;
    const radius=size?23*Math.sqrt(Math.abs(r[size])/max):7;
    const name=label?String(r[label]??title(r)):title(r);
    const content=[title(r),...[x,y,size].filter(Boolean).map(k=>`${fieldName(k)} ${r[k]}`)].join(' · ');
    const point=svg('g',{tabindex:busy?-1:0,role:'button','aria-label':content,'data-x':r[x],'data-y':r[y],...(size?{'data-size':r[size]}:{})});
    point.append(svg('title',{},content),svg('circle',{cx,cy,r:radius||4,fill:radius?'currentColor':'white',stroke:'currentColor','stroke-width':1.5,'fill-opacity':.66}));
    const above=cy-radius-7,ty=above<14?cy+radius+15:above;
    if(rows.length<=12&&placed.every(p=>Math.abs(p.y-ty)>16||Math.abs(p.x-cx)>100)){
      point.append(svg('text',{x:cx,y:ty,'text-anchor':'middle',class:'lr-plot-name'},name.length>10?name.slice(0,9)+'…':name));placed.push({x:cx,y:ty});
    }
    point.onfocus=point.onmouseenter=()=>{hint.textContent=content;};point.onblur=point.onmouseleave=reset;
    point.onclick=()=>{if(!busy)open(r);};point.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();point.onclick();}};
    box.append(point);
  }
  wrap.append(head,box,hint);host.append(wrap);
}
