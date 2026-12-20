import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore})=>{
 const intent=source.includes('pi-');const place=intent?'placeCup':'addCup';
 for(const [id,name,category] of [['a','肉桂','乌龙'],['b','水仙','乌龙'],['c','银针','白茶']])await act(intent?'createTea':'addTea',{id,name,category});
 const expected=[];let next=0;
 const round=(id,name)=>act('createRound',{id,[intent?'name':'title']:name});
 const cup=async(roundId,teaId,position,s='allowed')=>{
  const data={id:'c'+(++next),roundId,teaId,position};await act(place,data,s);if(s==='allowed')expected.push(data);assert.deepEqual(rows(2),expected);
 };
 const open=async(roundId,s='allowed')=>{const before=get(roundId,1).status;await act(intent?'openRound':'startRound',{roundId},s);assert.equal(get(roundId,1).status,s==='allowed'?'已开席':before);assert.deepEqual(rows(2),expected)};
 await round('r','第一轮');await cup('r','a',1);await cup('r','b',2);await cup('r','c',3);await open('r','denied');await cup('r','a',4);await cup('r','a',5,'denied');await cup('r','b',5,'denied');await open('r');await restore();
 await round('s','第二轮');await cup('s','c',1);await cup('s','c',2);await open('s','denied');await cup('s','b',3);await open('s');
 assert.deepEqual(rows(1).map(r=>r.status),['已开席','已开席']);assert.deepEqual(rows().map(r=>r.name),['肉桂','水仙','银针']);
});
