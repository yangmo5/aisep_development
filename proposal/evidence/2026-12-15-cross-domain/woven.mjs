import {read,file,put,now}from'./shared.mjs';import {projectMatrix}from'../../../code/agent-v1/server/requirements/space/matrix.mjs';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
const art={name:'暮色松湖',inks:{N:['夜蓝','#173451'],G:['松石','#207c80'],B:['湖青','#77bec1'],R:['霞红','#e95f4e'],P:['杏粉','#ffb589'],Y:['金黄','#ffc544']},pattern:[
'........................',
'.............PPPP.......',
'..PPP.......PYYYYP......',
'.PPPPPP....PYYYYYYP.....',
'.........PPYYYYYYYYP..PP',
'......G....PRRRRRRP..PPP',
'.....G.G...PRRRRRGP.....',
'....G...G...RRRRG.G...G.',
'N..GBB.GGG..RRRG...G.GGG',
'N.GBBBBBGGG.BBGGBBGGGGGG',
'NNBBBBBBBGGBBBGGBBBGGGGG',
'NNNGBBBGGGGBBBGGBBBGGNNN',
'NGNNGGGGGBBBBBBBBGGGNNNN',
'NNNNNBBBBBBYYYYBBBBBNGNN',
'NNNNNNGBBBBBBYBBBBBGNNNN',
'NNNNGGGGBBBPYYPPBGGNNNNN',
'GGGBBBBBBBBBYYBBBBBBGGGG',
'BGBBBGGGBPPYYYYYPBBGGGBB',
'BBGBBBBBBBBBPPBBBBBBBGGB',
'GGGBBBGGGGPPRRPPBBBBBBGG',
'GGGGGGBBBBBBBBBBBBGGGGGG',
'NNNNGGGGGGGGGGGGGGGGNNNN'
]};
function defineArtwork(){
 const a=art.pattern.map(x=>Array.from(x)); const cols=24,rows=a.length;for(const row of a)assert.equal(row.length,cols);
 // Distinct tree silhouettes and their reflections frame the lake.
 function pine(x,y,h){for(let k=0;k<=h;k++){
  const width=k===h?0:k===h-1||k===h-3?2:k>=2&&k!==3?1:0;
  for(let i=x-width;i<=x+width;i++)if(i>=0&&i<cols)a[y+k][i]='N';}}
 pine(2,5,9);pine(5,10,5);pine(21,4,10);pine(18,10,5);
 for(let x=0;x<cols;x++){const low=[14,15,15,16,16,16,17,18,18,18,18,19,19,19,19,19,18,18,17,16,16,15,15,14][x];if(low<17)a[low][x]='N';}
 return {...art,pattern:a.map(r=>r.join('')),cols,rows};
}
const design=defineArtwork();const {cols,rows,pattern,inks,name}=design;
if(!process.argv.includes('--install')){put('woven-plan.json',design,true);console.log(pattern.join('\n'));}
else{
 assert.deepEqual(read('woven-plan.json'),design);const {id,url}=read('showcase.json').projects.X10;
 assert.equal(id,'p_20261215_e8043b');const api=`http://127.0.0.1:4346/api/projects/${id}/requirement-space/trials`;
 const state=async()=>{const res=await fetch(api);assert.equal(res.status,200);return res.json()};let s=await state();assert.equal(s.surface.rows.length,1);assert.ok(s.surface.plan.brush);assert.equal(s.surface.rows[0].name,'窗棂');
 const proof={started:now(),title:name,source:'Additional synthetic example, standard trial commands only. Excluded from all evaluation scores.',url,prior:s.worldHash,ops:[]};
 async function write(op,values){const id=randomUUID();const res=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind:'command',roleId:s.roleId,participant:s.participant,actionId:'action.interaction.'+op,version:s.version,expectedRevision:s.revision,requestId:randomUUID(),input:Object.fromEntries(Object.entries({id,...values}).map(([k,v])=>[op+'.'+k,v]))})});assert.ok(res.ok,String(res.status));s=await res.json();assert.equal(s.last.status,'allowed');proof.ops.push({op,id,revision:s.revision,worldHash:s.worldHash});put('woven-studio.json',proof,true);return id;}
 const board=await write('board',{name,cols,rows});const keys=pattern.join('').split('');for(const [k,[name,ink]]of Object.entries(inks)){
   const tone=await write('color',{name,ink,board});const cells=keys.flatMap((v,i)=>v===k?[i]:[]);assert.ok(cells.length);await write('stroke',{board,cols,rows,tone,tool:'brush',cells:JSON.stringify(cells)});
 }
 s=await state();const grid=projectMatrix(s.surface,board);assert.equal(grid.blank,keys.filter(k=>k==='.').length);proof.blank=grid.blank;proof.counts=Object.fromEntries(grid.palette.map(c=>[c.name,grid.counts.get(c.id)]));proof.end=now();put('woven-studio.json',proof,true);console.log(proof.counts,grid.blank);
}
