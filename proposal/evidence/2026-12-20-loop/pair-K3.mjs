import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore,report})=>{
 const alt=source.includes('pi-'),closed=alt?'sealed':'bagged',kind=alt?'developType':'processMethod',frame=alt?'frameNumber':'frameNo';let n=0;const prints=[];
 for(const [id,rollNo]of [['a','街拍一'],['b','夜景二'],['c','日落三']])await act(alt?'createRoll':'registerRoll',{id,rollNo,totalFrames:4});
 const select=(rollId,method,status)=>alt?act(method==='慢冲'?'chooseSlow':'choosePush',{rollId},status):act('chooseProcess',{rollId,method},status);
 const seal=(rollId,s)=>act('sealRoll',{rollId},s),develop=rollId=>act(alt?'develop':'developRoll',{rollId});
 const print=async(rollId,num,s='allowed')=>{const entry={id:'print'+(++n),rollId,[frame]:num};await act('printFrame',entry,s);if(s==='allowed')prints.push(entry);assert.deepEqual(rows(1),prints)};
 await print('a',1,'denied');await seal('a','denied');await select('b','迫冲');await select('b','慢冲','denied');await develop('b');await print('b',1,'denied');await seal('b');await select('b','慢冲','denied');assert.equal(get('b')[closed],true);const before=structuredClone(get('b'));
 await select('a','慢冲');await develop('a');await seal('a','denied');await print('a',2);await print('a',2,'denied');await print('a',5,'denied');await restore();await seal('a');await print('a',3,'denied');
 await select('c','慢冲');await develop('c');await print('c',0,'denied');await print('c',1);await print('c',4);await seal('c');assert.deepEqual(get('b'),before);
 assert.deepEqual(rows().map(r=>[r[kind],r[closed]]),[['慢冲',true],['迫冲',true],['慢冲',true]]);
});
