import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,seen})=>{
 let i=0;const date='2030-05-10';const expected=[];
 for(const [hour,diff,ok] of [[14,20,true],[15,30,true],[16,31,false]]){
  const gameId='g'+(++i);await act('recordGame',{id:gameId,matchName:'公开赛'+i,result:'白胜',announcedDate:date,announcedMinute:hour*60});
  const report={id:'a'+i,gameId,appealDate:date,appealMinute:hour*60+diff,ruling:'维持原判'};await act('fileAppeal',report,ok?'allowed':'denied');if(ok)expected.push(report);assert.deepEqual(rows(1),expected);
 }
 seen('g1','g2','g3');
});
