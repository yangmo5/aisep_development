// One ordered command journal per grid. Previews and validation use this same
// reducer. A stroke never stores (or accepts) a replacement grid or totals.
const check=ok=>{if(!ok)throw Error('Invalid grid operation')};
const name=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=48&&!/[\r\n\0]/u.test(s);
const bounded=(n,m)=>Number.isInteger(n)&&n>=1&&n<=m;
export const validMatrix=p=>p?.kind==='matrix'&&Object.keys(p).every(k=>['kind','item','max','depth','brush'].includes(k))&&
  name(p.item)&&bounded(p.max,400)&&bounded(p.depth,200)&&typeof p.brush==='boolean';
export function projectMatrix({plan,rows,colors,strokes},board){
 const record=rows.find(r=>r.id===board);
 check(record&&name(record.name)&&bounded(record.cols,plan.max)&&bounded(record.rows,plan.max));
 const palette=colors.filter(c=>c.board===board),names=new Set();
 for(const c of palette){check(name(c.name)&&!names.has(c.name)&&/^#[a-f0-9]{6}$/iu.test(c.ink));names.add(c.name);}
 const counts=new Map(palette.map(c=>[c.id,0])),back=[],forward=[];
 let grid={cells:new Map(),cols:record.cols,rows:record.rows};
 for(const step of strokes){
  if(step.board!==board)continue;
  const {tool,tone,cols,rows:h}=step;
  if(tool==='undo'||tool==='redo'){
   check(!step.cells&&!tone);
   const [from,to]=tool==='undo'?[back,forward]:[forward,back];check(from.length);to.push(grid);grid=from.pop();continue;
  }
  const cells=new Map(grid.cells);
  if(tool==='resize'){
   check(!step.cells&&!tone&&bounded(cols,plan.max)&&bounded(h,plan.max)&&(cols!==grid.cols||h!==grid.rows));
   cells.clear();for(const [index,id]of grid.cells){const x=index%grid.cols,y=Math.floor(index/grid.cols);if(x<cols&&y<h)cells.set(y*cols+x,id);}
  }else{
   check(cols===grid.cols&&h===grid.rows);
   check(tool==='clear'?!tone:counts.has(tone)&&(tool==='fill'||(plan.brush&&tool==='brush')));
   const indices=JSON.parse(step.cells);check(Array.isArray(indices)&&indices.length>0&&new Set(indices).size===indices.length);
   if(tool!=='brush')check(indices.length===1);
   for(const n of indices){
    check(Number.isInteger(n)&&n>=0&&n<cols*h);
    if(tool==='clear')check(cells.delete(n));
    else{check(tool==='brush'?!cells.has(n):cells.get(n)!==tone);cells.set(n,tone);}
   }
  }
  back.push(grid);if(back.length>plan.depth)back.shift();forward.length=0;grid={cells,cols,rows:h};
 }
 for(const id of grid.cells.values())counts.set(id,counts.get(id)+1);
 return {...grid,blank:grid.cols*grid.rows-grid.cells.size,counts,palette,canUndo:back.length>0,canRedo:forward.length>0};
}
