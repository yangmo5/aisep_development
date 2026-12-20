import test from 'node:test';
import assert from 'node:assert/strict';
import {exercise} from './interaction-exercise.mjs';
import {pathDraft} from '../server/core/path-draft.mjs';
const profile={title:'水路标高',kind:'path',mode:'profile',item:'渠段',unit:'m',limit:12,digits:1,max:5000,bottom:-50,top:2000,dx:25,dy:5};
const route={title:'展馆参观路线',kind:'path',mode:'route',item:'参观线',unit:'m',digits:2,scale:2,max:50,endpoint:'展台',start:'入口'};
test('an ordered profile has a permanent origin and cannot cross adjacent stations; the cursor never mutates measurements',async t=>{
 const {run,state,revise}=await exercise(t,profile,pathDraft);const {profileStats}=await import('../server/requirements/space/geometry.mjs');
 run('board',{id:'P',name:'A'});run('move',{id:'P',x:1,y:5},false);run('undo',{id:'P'},false);
 run('point',{board:'P',id:'A',x:100,y:17,sequence:2});run('move',{id:'A',x:0,y:17},false);
 const old=state().points;const stats=profileStats(old,profile,50);assert.deepEqual([stats.distance,stats.rise,stats.fall,stats.maxSlope,stats.over,stats.at.y,stats.at.grade],[100,17,0,17,1,8.5,17]);
 await revise('按水平位置保存游标，显示插值高程和平均坡度',{cursor:true});run('cursor',{id:'P',x:101},false);run('cursor',{id:'P',x:50});assert.equal(state().rows[0].cursor,50);assert.deepEqual(state().points,old);
 run('point',{board:'P',id:'B',x:200,y:5,sequence:3});run('move',{id:'A',x:200,y:5},false);run('move',{id:'B',x:150,y:-51},false);
 const next=profileStats(state().points,profile);assert.deepEqual([next.over,next.fall,next.rise],[1,12,17]);run('undo',{id:'B'});run('undo',{id:'A'});assert.equal(state().points.length,1);
});
test('a fixed grid stores several routes to one destination. Moving or removing that destination affects only its own connected routes',async t=>{
 const {run,state,revise}=await exercise(t,route,pathDraft);const {routeStats}=await import('../server/requirements/space/geometry.mjs');
 const create=id=>run('board',{id,name:id,width:16,height:12,limit:1200});create('A');create('B');
 run('end',{id:'e',board:'A',x:14,y:6,name:'Target'});run('end',{id:'wrong',board:'B',x:2,y:2,name:'Other'});
 const p=(track,id,x,y,sequence,ok=true)=>run('point',{track,id,x:x*2,y:y*2,sequence},ok);
 run('start',{id:'s',board:'A',x:2,y:2,name:'West'});p('s','a',4,1,2);p('s','b',4,3,3);p('s','c',9,1,4,false);run('join',{id:'s',end:'wrong'},false);run('join',{id:'s',end:'e'});
 p('s','c',6,1,4,false);const stats=()=>routeStats(state(),'A');assert.equal(stats().total,8);
 await revise('在画布上隐藏指定路线，也可只显示超限项，保留统计',{visibility:true});
 run('start',{id:'t',board:'A',x:2,y:12,name:'South'});p('t','c',1,1,2);p('t','d',4,1,3);p('t','f',4,3,4);assert.equal(stats().over,0);
 run('join',{id:'t',end:'e'});assert.deepEqual([stats().total,stats().over,stats().paths.length],[21,1,2]);
 run('moveEnd',{id:'e',x:17,y:6},false);run('moveEnd',{id:'e',x:15,y:6});assert.equal(stats().total,22);
 run('removeEnd',{id:'e'});assert.equal(state().tracks.length,0);assert.equal(state().points.length,0);assert.equal(state().ends.length,1);
});
test('a generic path question is refined by explicit measurement semantics, not by product names',async()=>{
 const {chooseMeasured}=await import('../server/core/measured-intake.mjs');
 for(const [text,expected]of [['在画布编辑折线，每条路线有多长、有没有超过设定距离。',['routes','length']],['看看高程剖面各段的坡度和累计上升。',['profile','grade']],['Calculate length per thread color.',['plane','measure']]]){
  const qs=chooseMeasured('path',['plane','measure'],text);assert.deepEqual(qs.map(q=>q.id),expected.map(k=>'path-'+k));assert.ok(qs.every(q=>[2,3].includes(q.options.length)));
 }
});
