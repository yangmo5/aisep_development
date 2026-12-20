import assert from 'node:assert/strict';import {testTrial} from './test-trial.mjs';
await testTrial(async({act,rows,get,source,restore,report})=>{
 const alt=source.includes('pi-');const good=[];let next=0;
 for(const [id,name] of [['a','A'],['b','B'],['c','C']])await act('createPot',{id,name,[alt?'blooms':'opened']:2});
 const pair=async(motherId,fatherId,s='allowed')=>{
  const data={id:'p'+(++next),motherId,fatherId};const t=await act('pollinate',data,s);if(s==='allowed')good.push(data);assert.deepEqual(rows(1),good);
  for(const r of rows()){const count=good.filter(x=>x.motherId===r.id||x.fatherId===r.id).length;assert(count<=2);if(!alt)assert.equal(r.used,count);}
  return t;
 };
 report.policy=alt?'answer':'inferred, not asked';await pair('a','b');await pair('c','c','denied');await pair('c','a');await restore();await pair('a','c','denied');await pair('c','a','denied');await pair('b','c');assert.equal(rows(1).length,3);
});
