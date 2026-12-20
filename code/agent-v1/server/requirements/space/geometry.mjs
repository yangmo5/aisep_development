// Both the trial and the view use integer coordinates. Geometry is a read-only
// projection of the authorized records, with rounding deferred until display.
const integer=(v,a,b)=>Number.isSafeInteger(v)&&v>=a&&v<=b;
const label=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=40&&!/[\r\n\0]/u.test(s);
export function validGeometry(p){
 if(p?.kind!=='path'||!label(p.item)||!label(p.unit)||!integer(p.digits,0,5)||!integer(p.max,1,1000000))return false;
 const keys=allowed=>Object.keys(p).every(k=>['kind','mode','unit','item','digits','max',...allowed].includes(k));
 if(p.mode==='route')return keys(['endpoint','start','scale','visibility'])&&label(p.endpoint)&&label(p.start)&&p.endpoint!==p.start&&[1,2,4,5,10,20,100].includes(p.scale)&&[undefined,true,false].includes(p.visibility);
 return p.mode==='profile'&&keys(['bottom','top','dx','dy','limit','cursor'])&&integer(p.bottom,-100000,0)&&integer(p.top,1,1000000)&&integer(p.dx,1,p.max)&&integer(p.dy,1,p.top-p.bottom)&&integer(p.limit,1,10000)&&[undefined,true,false].includes(p.cursor);
}
export function profileStats(points,plan,cursor){
 let rise=0,fall=0,maxSlope=0,over=0,at=null;const segments=[];
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
  const grade=100*dy/dx,steep=Math.abs(dy)*100>plan.limit*dx;
  segments.push({a,b,grade,steep});if(steep)over++;
  rise+=Math.max(0,dy);fall+=Math.max(0,-dy);maxSlope=Math.max(maxSlope,Math.abs(grade));
  if(Number.isFinite(cursor)&&cursor>=a.x&&cursor<=b.x){const y=a.y+dy*(cursor-a.x)/dx;at={x:cursor,y,grade:cursor?100*(y-points[0].y)/cursor:0};}
 }
 return {distance:points.at(-1)?.x??0,rise,fall,maxSlope,over,at,segments};
}
export function routeStats({plan,rows,tracks,ends,points},board){
 const row=rows.find(r=>r.id===board),targets=new Map(ends.filter(e=>e.board===board).map(e=>[e.id,e]));
 const byTrack=new Map();for(const v of points){if(!byTrack.has(v.track))byTrack.set(v.track,[]);byTrack.get(v.track).push(v);}
 let total=0,over=0;
 const paths=tracks.filter(t=>t.board===board).map(track=>{
  const target=targets.get(track.end),nodes=(byTrack.get(track.id)??[]).sort((a,b)=>a.sequence-b.sequence);
  if(target)nodes.push(target);
  let length=0;for(let i=1;i<nodes.length;i++)length+=Math.hypot(nodes[i].x-nodes[i-1].x,nodes[i].y-nodes[i-1].y)/plan.scale;
  const tooLong=!!target&&length*100>row.limit+1e-9;
  total+=length;if(tooLong)over++;
  return {track,nodes,target,length,tooLong};
 });return {paths,total,over};
}
