import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async ({act,key,get,rows,restore,current,report})=>{
 if(key==='K1'){
   for(const [id,name] of [['b','青铜残片'],['a','夜半琴声']]) await act('record',{id,name,volume:2});
   const add=(foreshadow_id,extra_name,s)=>act('add_extra',{foreshadow_id,extra_name},s);
   const set=(foreshadow_id,final_kind,s)=>act('finalize',{foreshadow_id,final_kind},s);
   await add('a','琴声之谜','denied');await set('a','正文留白');await set('b','主线揭秘');await set('b','正文留白','denied');
   await add('a','琴声之谜','denied');await add('b','铸剑旧事');await add('b','第二篇','denied');await restore();
   assert.deepEqual([get('a').kind,get('a').extra_name,get('b').kind,get('b').extra_name],['正文留白','','主线揭秘','铸剑旧事']);
 }else if(key==='L2'){
   for(const [id,name] of [['a','红狮'],['b','白肋'],['c','苹果花']])await act('createPot',{id,name,flowers:2});
   let seq=0;const add=(motherId,fatherId,s)=>act('pollinate',{id:`p${++seq}`,motherId,fatherId},s);
   await add('a','b');await add('c','c','denied');await add('c','a');await restore();
   for(const k of ['motherId','fatherId'])assert.deepEqual(current().linkedRecords.choices.blocked['rules.pollinate.'+k].map(r=>r.key),['a']);
   await add('a','c','denied');await add('c','a','denied');await add('b','c');assert.deepEqual(rows(1).map(r=>r.motherId+r.fatherId),['ab','ca','bc']);
 }else throw Error('Unexpected case');
});
