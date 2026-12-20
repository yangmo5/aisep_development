import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';import {mock} from 'node:test';
await testTrial(async({key,act,as,rows,get,current,restore,read,report})=>{
 if(key==='N1'){
  const deadline=current().businessDate;report.calendar={deadline,simulatedNextDay:true};
  for(const id of ['x','y','z'])await act('createProposal',{id,title:'周末读书会',deadline});
  let seq=0;const vote=(proposalId,choice,s)=>act('vote',{id:'v'+(++seq),proposalId,choice},s);
  for(let n=1;n<=5;n++){
   await as(1,n);await vote('x',n<=3?'赞成':n===4?'反对':'弃权');await vote('y',n<=2?'赞成':n===3?'反对':'弃权');
   if(n===1){await vote('x','反对','denied');await vote('z','赞成');}if(n===2)await vote('z','弃权');
  }
  await act('finalize',{proposalId:'x'},'denied');await restore();
  // Only this isolated node process advances. Never adjust the OS clock or a user's project.
  mock.timers.enable({apis:['Date'],now:Date.now()+86400000});await read();report.calendar.tomorrow=current().businessDate;assert.notEqual(current().businessDate,deadline);
  await vote('z','赞成','denied');for(const proposalId of ['x','y','z'])await act('finalize',{proposalId});assert.deepEqual(rows().map(p=>p.status),['通过','未通过','未通过']);await act('finalize',{proposalId:'y'},'denied');
 }else if(key==='S2'){
  for(const [id,itemName] of [['a','蓝框眼镜盒'],['b','棕色卡包'],['c','黑色折叠伞'],['d','灰色双肩包']])await act('registerItem',{id,itemName});
  let i=0;const check=(itemId,claimant,passed,status)=>act('recordVerification',{id:'v'+(++i),itemId,claimant,result:passed?'通过':'未通过'},status);
  const take=(itemId,claimant,status)=>act('processPickup',{itemId,claimant},status);
  await take('a','陈楠','denied');await check('a','陈楠',false);await take('a','陈楠','denied');await check('a','林悦',true);await take('a','陈楠','denied');await take('a','林悦');await take('a','林悦','denied');
  await check('c','周凯',false);await check('c','周凯',true);await take('c','周凯');await check('d','陈楠',false);await check('d','陈楠',false);await restore();await check('d','陈楠',true,'denied');await check('d','赵敏',true);await take('d','赵敏');await check('b','陈楠',true);
  assert.deepEqual(rows().map(r=>[r.status,r.claimedBy]),[['已领走','林悦'],['在库',''],['已领走','周凯'],['已领走','赵敏']]);
 }else if(key==='N4'){
  const create=(id,salesperson,month,s)=>act('createCommission',{id,salesperson,month},s);
  await create('a','方圆','2026-12');await create('b','方圆','2026-11');await create('c','远山','2026-12');await create('d','方圆','2026-12','denied');
  const order=(id,commissionId,amount,s)=>act('recordOrder',{id,commissionId,amount},s);
  await order('1','a',8000);await order('2','a',7000);await order('3','b',10000);await order('4','c',10001);assert.equal(get('a').commissionCents,100000);await restore();
  await act('voidOrder',{orderId:'1'});await act('voidOrder',{orderId:'1'},'denied');await order('5','a',-1,'denied');assert.deepEqual(rows().map(r=>[r.totalAmount,r.commissionCents]),[[7000,35000],[10000,50000],[10001,50010]]);
 }else if(key==='C1'){
  const add=(id,phone,s)=>act('checkin',{id,name:'试用嘉宾',phone},s);
  await add('q','10000000001');await add('r','10000000001','denied');await add('s','10000000002');assert.equal(rows().length,2);
 }else throw Error(key);
});
