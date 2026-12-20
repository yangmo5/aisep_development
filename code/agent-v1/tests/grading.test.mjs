import {exercise} from './interaction-exercise.mjs';import {fulfillmentDraft} from '../server/core/fulfillment-draft.mjs';import test from 'node:test';import assert from 'node:assert/strict';
const design={title:'果品收购分级',kind:'fulfillment',mode:'grading',roles:['收货','分级','结算'],unit:'kg',grades:['优','良','次'],loss:5,partial:false};
test('one lot can be split into several grades. Exact mass limit, aggregate pricing and payments are independent',async t=>{
 const {run,role,revise,state}=await exercise(t,design,fulfillmentDraft);const lot={id:'a',name:'A',day:20610,planned:2300,memo:''};
 run('book',lot);run('weigh',{id:'a',gross:100,tare:110},false);run('weigh',{id:'a',gross:2350,tare:50});run('cancel',{id:'a'},false);
 const sorted={id:'a',q1:1450,q2:650,q3:100};run('grade',sorted,false);role('role.r2');run('grade',{...sorted,q3:84},false);run('grade',{...sorted,q1:1551},false);run('grade',sorted);run('grade',sorted,false);
 role('role.r3');const out={id:'s',lot:'a',buyer:'M',q1:1000,q2:0,q3:0,p1:800,p2:0,p3:0,total:8000};run('ship',{...out,total:7999},false);run('ship',out);
 run('ship',{...out,id:'t',q1:500,total:4000},false);run('ship',{...out,id:'t',q2:651,total:8651,p2:100},false);assert.equal(state().sales.length,1);
 assert.equal(state().rows[0].q1,450);const pay={id:'s',event:'x',amount:3000};run('pay',pay,false);const before=state();await revise('允许分次收款，显示余额，不能多收。',{partial:true});assert.deepEqual(state().sales,before.sales);
 run('pay',pay);run('pay',{...pay,event:'y',amount:6000},false);run('pay',{...pay,event:'y',amount:5000});assert.equal(state().sales[0].paid,8000);assert.deepEqual(state().rows,before.rows);assert.equal(state().payments.length,2);
});
test('two grades, zero loss and a half-cent boundary obey a different policy',async t=>{
 const {run,state}=await exercise(t,{...design,roles:['主管','主管','主管'],grades:['A','B'],loss:0},fulfillmentDraft);
 run('book',{id:'x',name:'A',day:20530,planned:200,memo:''});run('weigh',{id:'x',gross:220,tare:20});run('grade',{id:'x',q1:150,q2:49},false);run('grade',{id:'x',q1:150,q2:50});
 const out={id:'s',lot:'x',buyer:'B',q1:10,q2:10,p1:11,p2:14,total:3};run('ship',{...out,total:2},false);run('ship',out);assert.equal(state().sales[0].total,3);
});
