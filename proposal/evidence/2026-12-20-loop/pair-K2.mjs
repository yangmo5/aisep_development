import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore,report})=>{
 const alt=source.includes('pi-'),note=alt?'sideInscription':'sideNote',vol=alt?'albumNo':'volumeNo';
 for(const [id,sealNo,sizeMm,inscription] of [['a','青田甲',25,'清欢'],['b','寿山乙',30,'听雨'],['c','青田丙',22,'向晚']])await act(alt?'create':'createSeal',{id,sealNo,sizeMm,[alt?'sealText':'inscription']:inscription,...(alt?{sideInscription:'',albumNo:''}:{})});
 const carve=(sealId,value,s)=>act('carveSide',{sealId,[alt?'inscription':note]:value},s),record=(sealId,value,s)=>act(alt?'addAlbum':'assignVolume',{sealId,[vol]:value},s),gift=(sealId,s)=>act(alt?'gift':'giftSeal',{sealId},s);
 await carve('a','秋夜刻');await carve('a','冬日','denied');assert.equal(get('a')[note],'秋夜刻');await record('a','1');await gift('a');const saved=structuredClone(get('a'));assert.equal(saved.status,'已赠友');
 await record('a','2','denied');await restore();await gift('a','denied');
 const c=await gift('c',null);report.giftWithoutAlbum=c.last?.status;if(c.last?.status==='allowed'){await carve('c','夜雪','denied');await record('c','3','denied')}
 await record('b','1');const b=await carve('b','冬日试刀',null);report.editFiled={status:b.last?.status,volume:get('b')[vol]};
 assert.deepEqual(get('a'),saved);assert.equal(get('a')[vol],'1');assert.equal(rows().length,3);
});
