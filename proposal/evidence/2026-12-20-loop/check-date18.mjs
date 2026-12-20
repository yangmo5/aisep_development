// D2: the user records the two event dates, separately from the current day.
import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,source,report,restore})=>{
 const answered=source.includes('anchor'),day=n=>`2030-05-${String(n).padStart(2,'0')}`;report.policy=answered?'predeclared answer':'not asked';
 for(const id of ['a','b','c']){
  const info=answered?{couponNo:'船'+id,holderName:'金河'}:{ticketNo:'船'+id,name:'金河'};
  await act(answered?'createCoupon':'create',{id,...info,expiryDate:day(10)});
 }
 const board=(id,n,s='allowed')=>act('board',{...(answered?{id:'登'+id,couponId:id}:{ticketId:id}),boardingDate:day(n)},s);
 const postpone=(id,n,s='allowed')=>act(answered?'applyExtension':'extend',{...(answered?{couponId:id}:{ticketId:id}),applicationDate:day(n)},s);
 await board('a',10);await board('b',11,'denied');
 if(answered){await postpone('b',8,'denied');await postpone('b',11,'denied');}
 await postpone('b',7);assert.equal(get('b')[answered?'extensionDate':'applicationDate'],day(7));await postpone('b',6,'denied');await restore();
 await board('b',18,'denied');await board('b',17);await board('c',11,'denied');
 if(answered)assert.deepEqual(rows(1).map(r=>[r.coupon,r.boardedOn]),[['a',day(10)],['b',day(17)]]);
 else assert.deepEqual(rows().map(r=>r.boardingDate),[day(10),day(17),'']);
 assert.equal(get('c').expiryDate,day(10));assert.equal(get('c')[answered?'extensionDate':'applicationDate'],'');
});
