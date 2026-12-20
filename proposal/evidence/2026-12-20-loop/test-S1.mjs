import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,as,restore,current,report})=>{
 let run=0;const data=id=>({v1:id==='p1'?'小合唱':id==='p2'?'群舞':'独唱',v2:'表演',v3:id==='p3'?'小陈':'小胡',v4:4,v5:'试演'});
 const command=async(name,id,params={},status='allowed')=>{const input={id,event:'ev'+(++run),at:run,...params};await act('action.interaction.'+name,Object.fromEntries(Object.entries(input).map(([k,v])=>[name+'.'+k,v])),status)};
 const get=id=>current().surface.rows.find(r=>r.id===id);const submit=id=>command('register',id,data(id));
 await as('role.owner',1);await submit('p1');await submit('p2');console.log('pending',current().surface.rows);assert.equal(get('p1').status,'pending');assert.equal(get('p2').status,'pending');
 await as('role.reviewer');await command('return','p1',{reason:'再排一次'});assert.equal(get('p1').status,'returned');await command('approve','p1',{},'denied');
 await as('role.owner');await command('submit','p1',data('p1'));await as('role.reviewer');await command('approve','p1');assert.equal(get('p1').status,'approved');assert.equal(get('p2').status,'pending');
 await as('role.owner',2);await submit('p3');await as('role.reviewer');await command('approve','p3');assert.equal(get('p3').status,'approved');assert.equal(get('p2').status,'pending');
});

