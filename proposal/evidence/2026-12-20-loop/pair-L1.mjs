import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore})=>{
 const intent=source.includes('pi-'),num=intent?'sentence':'sentenceNo';
 const state=(a,b,x,y,z)=>{
   const chapters=rows().map(r=>[r.title,intent?r.finalized:r.status]);const retakes=rows(1).map(r=>[r.chapterId,r[num],r.reason,intent?r.done:r.status]);
   const ch=v=>intent?v:v?'已定稿':'补录中',entry=v=>intent?v:v?'已补录':'待补录';
   assert.deepEqual(chapters,[['第1章',ch(a)],['第2章',ch(b)]]);
   assert.deepEqual(retakes,[['a',12,'喷麦',entry(x)],['a',35,'漏词',entry(y)],['b',8,'读错',entry(z)]]);
 };
 for(const [id,title]of [['a','第1章'],['b','第2章']])await act('createChapter',{id,title});
 for(const [id,chapterId,sentence,reason]of [['x','a',12,'喷麦'],['y','a',35,'漏词'],['z','b',8,'读错']])await act('addRetake',{id,chapterId,[num]:sentence,reason});
 const finish=(chapterId,status)=>act('finalizeChapter',{chapterId},status),mark=retakeId=>act('markDone',{retakeId});
 state(false,false,false,false,false);await mark('x');await finish('a','denied');state(false,false,true,false,false);
 await mark('z');await finish('b');await restore();state(false,true,true,false,true);
 await mark('y');await finish('a');state(true,true,true,true,true);
});
