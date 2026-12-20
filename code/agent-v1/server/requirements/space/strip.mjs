const within=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
export function validStrip(p){
 return p?.kind==='strip'&&Object.keys(p).every(k=>['kind','unit','item','min','max','edge','gap','narrow','wide','width','spacing','count','snap'].includes(k))&&
 [p.item,p.unit].every(s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=40)&&within(p.min,1,1000000)&&within(p.max,p.min,1000000)&&within(p.edge,0,100000)&&within(p.gap,0,100000)&&within(p.narrow,1,100000)&&within(p.wide,p.narrow,100000)&&within(p.width,p.narrow,p.wide)&&within(p.spacing,0,p.gap)&&within(p.count,1,80)&&(p.snap===undefined||within(p.snap,1,p.gap));
}
export function stripProjection({rows,blocks},board,preview){
 const row=rows.find(r=>r.id===board),start=preview?.first?preview.spacing:row.left;
 let x=start;const items=blocks.filter(v=>v.board===board).map((v,i)=>{
  const gap=i===0?0:v.id===preview?.id?preview.spacing:v.gap;
  x+=gap;const item={...v,x,gap};x+=v.width;return item;
 });
 const total=x+row.right;return {items,total,start,overflow:Math.max(0,total-row.limit)};
}
export function dragSpacing(p,first,value){
 const step=first?1:p.snap??1,max=first?p.edge:p.gap;
 return Math.min(Math.floor(max/step)*step,Math.max(0,Math.round(value/step)*step));
}
