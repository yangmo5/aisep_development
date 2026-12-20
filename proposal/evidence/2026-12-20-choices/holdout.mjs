import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,rows,get,key,current,restore})=>{
 if(key==='N1'){
  const deadline=current().businessDate;
  for(const id of ['x','y','z'])await act('createProposal',{id,title:'读书会',deadline});
  const vote=(id,person,choice,status)=>act('vote',{id:id+'-'+person+(status??''),proposalId:id,voterName:'同学'+person,choice},status);
  for(let n=1;n<=5;n++){
   assert(current().participants.some(p=>p.roleId==='role.r2'&&p.number===n),'No participant '+n);await as(2,n);
   await vote('x',n,n<=3?'赞成':n===4?'反对':'弃权');await vote('y',n,n<=2?'赞成':n===3?'反对':'弃权');
   if(n===1){await vote('x',n,'反对','denied');await vote('z',n,'赞成');}if(n===2)await vote('z',n,'弃权');
  }
  await restore();await as(1);for(const proposalId of ['x','y','z'])await act('closeProposal',{proposalId});
  assert.deepEqual(rows().map(p=>p.result),['通过','未通过','未通过']);await as(2,3);await vote('z',3,'赞成','denied');
 }else if(key==='N2'){
  for(const id of ['one','two'])await act('createSetlist',{id,title:'秋季专场'});
  const add=(id,tempo,status,setlistId='one')=>act('appendSong',{id,setlistId,songName:'歌'+id,singer:'小夏',tempo},status);
  const del=(songId,status)=>act('deleteSong',{songId},status);
  await add('A','慢歌');await add('B','快歌');await add('C','慢歌');await add('D','慢歌','denied');await del('B','denied');
  await add('E','慢歌',undefined,'two');await restore();assert.deepEqual(rows(1).map(r=>r.id),['A','B','C','E']);await del('C');await del('B');await add('F','慢歌','denied');await add('G','快歌');assert.deepEqual(rows(1).map(r=>r.id),['A','E','G']);
 }else if(key==='N3'){
  for(const id of ['a','b','c','d'])await act('createGroup',{id,name:'组'+id});let i=0;
  const rate=(fromId,toId,score,s)=>act('submitScore',{id:'s'+(++i),fromId,toId,score},s);
  await rate('a','b',9);await rate('a','c',8);await rate('c','b',9);assert.equal(get('b').totalScore,18);await restore();
  for(const args of [['a','a',5],['a','b',7],['a','d',9],['b','d',11],['b','d',0]])await rate(...args,'denied');
  await rate('b','d',1);await rate('d','b',10);assert.equal(get('b').totalScore,28);assert.equal(rows(1).length,5);
 }else if(key==='N4'){
  for(const id of ['a','b'])await act('addPerson',{id,salesperson:'小'+id});
  const order=(id,personId,amount,status)=>act('addOrder',{id,personId,amount},status);
  await order('o1','a',8000);await order('o2','a',7000);await order('o3','b',10000);assert.equal(get('a').commissionFen,100000);assert.equal(get('b').commissionFen,50000);await restore();
  await act('voidOrder',{orderId:'o1'});await act('voidOrder',{orderId:'o1'},'denied');await order('bad','a',-1,'denied');
  assert.equal(get('a').commissionFen,35000);assert.equal(get('a').totalAmount,7000);assert.equal(get('b').commissionFen,50000);
 }else throw Error(key);
});
