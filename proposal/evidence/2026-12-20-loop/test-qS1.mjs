import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,seen,get,rows,restore})=>{
 const R=rows(),keys=Object.keys(R[0]??{});console.log('FIELDS',keys);const id=(prefix,n)=>`x${prefix}${n}`;
 const write=async(who,title)=>{await as('owner',who);const k=id(who,title==='巡回'?'a':'b'),input=Object.fromEntries(keys.map((x,i)=>[x,i===0?k:i===1?title:i===2?'晚会':'' ]));console.log('REGISTER',input);await act('register',input);return k};
 const a=await write(1,'巡回');const b=await write(1,'新歌');await as('owner',1);console.log('SUBMIT',JSON.stringify(R));await act('submit',{id:a});await as('owner',2);seen();await as('reviewer',1);seen();console.log('ROWS',JSON.stringify(rows()));
});
