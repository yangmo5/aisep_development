import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,rows,restore})=>{
 const add=(id,speed='快歌',status)=>act('append',{id,songName:'同名曲',singer:'乐手'+id,speed},status);
 const del=(songId,status)=>act('deleteSong',{songId},status);
 const sequence=ids=>assert.deepEqual(rows().map(r=>[r.id,r.prev]),ids.map((id,i)=>[id,ids[i-1]??'']));
 await add('A','慢歌');await add('B');await add('C','慢歌');await add('D','慢歌','denied');await del('B','denied');sequence(['A','B','C']);await restore();
 await del('C');await del('B');await add('F','慢歌','denied');await add('G');await add('H');await add('J','慢歌');await del('G');sequence(['A','H','J']);await del('H','denied');
 await del('A');sequence(['H','J']);await del('J');await del('H');sequence([]);await add('K','慢歌');sequence(['K']);
});
