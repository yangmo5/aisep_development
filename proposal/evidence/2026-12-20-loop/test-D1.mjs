import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,seen})=>{
 let i=0;const accepted=[];
 for(const [hour,minutes,ok] of [[14,20,true],[15,30,true],[16,31,false]]){
 const id='g'+(++i),announcedDate='2030-05-01',announcedMinute=hour*60;
 await act('createResult',{id,matchName:'第'+i+'盘',result:'红方胜',announcedDate,announcedMinute});assert.equal(get(id).announcedMinute,announcedMinute);
 const data={id:'a'+i,resultId:id,appellant:'黑方',submitDate:announcedDate,submitMinute:announcedMinute+minutes,reason:'计时问题',ruling:'维持原判'};
 await act('acceptAppeal',data,ok?'allowed':'denied');if(ok)accepted.push(data);assert.deepEqual(rows(1),accepted);
 }
 seen('g1','g2','g3');
});
