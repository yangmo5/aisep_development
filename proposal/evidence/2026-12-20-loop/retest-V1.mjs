import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,seen,get,rows,restore,report,current})=>{
 const [create,share,archive]=current().commands.map(c=>c.id);const name=current().commands[0].inputs.find(x=>x.type==='text'&&!x.id.endsWith('.id')).id;
 const content=(id,text,minutes)=>({id,[name]:text,minutes});const ref=id=>({bitId:id});
 await as(1,1);await act(create,content('a','等车',4));await act(create,content('a2','睡懒觉',7));seen('a','a2');
 await as(1,2);seen();await act(create,content('b','赶路',3));seen('b');const control=structuredClone(get('b'));
 await as(1,1);await act(share,ref('a'));await as(1,2);seen('a','b');assert.equal(get('a').minutes,4);await act(archive,ref('a'),'denied');await restore();
 await as(1,1);seen('a','a2');await act(archive,ref('a'));seen('a','a2');await as(1,2);seen('b');assert.deepEqual(get('b'),control);await restore();await as(1,1);seen('a','a2');
});
