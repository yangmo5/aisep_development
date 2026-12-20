import test from 'node:test';import assert from 'node:assert/strict';import {exercise} from './interaction-exercise.mjs';
const p={kind:'strip',title:'设备面板',item:'模块',unit:'mm',min:100,max:5000,edge:200,gap:200,narrow:20,wide:300,width:80,spacing:10,count:12};
test('a strip keeps stable element IDs when spacings change, including identical labels. Snap affects only future drags',async t=>{
 const {stripDraft}=await import('../server/core/strip-draft.mjs');const {stripProjection,dragSpacing}=await import('../server/requirements/space/strip.mjs');
 const {run,state,revise}=await exercise(t,p,stripDraft);const sheet={id:'S',name:'Test',limit:400,left:15,right:15};
 const row=(name,fields)=>Object.fromEntries(Object.entries(fields).map(([k,v])=>[name+'.'+k,v]));
 const blocks=[110,90,100].map((width,i)=>({id:'X'+i,board:'S',label:'T',width,gap:i?10:0}));
 const add=rows=>[row('board',sheet),...rows.map(x=>row('block',x))];run('board',add([...blocks,{...blocks[0],id:'z',width:500}]),false);assert.equal(state().blocks.length,0);
 run('board',add(blocks));const show=()=>stripProjection(state(),'S');assert.equal(show().total,350);
 run('edit',{id:'X1',width:90,gap:18});assert.equal(show().total,358);assert.equal(dragSpacing(p,false,-5),0);run('edit',{id:'X2',width:100,gap:0});assert.equal(show().total,348);
 const old=state().blocks;await revise('拖动时按5毫米吸附',{snap:5});assert.equal(show().total,348);assert.deepEqual(state().blocks,old);
 const v=dragSpacing(state().plan,false,17);assert.equal(v,15);run('edit',{id:'X2',gap:v,width:100});assert.equal(show().total,363);
 run('edit',{id:'X2',gap:42,width:301},false);run('layout',{id:'S',left:201,right:15,limit:400},false);
 run('layout',{id:'S',left:15,right:15,limit:310});assert.equal(show().overflow,53);run('remove',{id:'X0'});assert.equal(show().total,235);assert.equal(show().items[0].id,'X1');
});
