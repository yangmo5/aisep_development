import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,rows,get,report,current,restore})=>{
 const today=current().businessDate,shift=n=>new Date(new Date(today).valueOf()+n*86400000).toISOString().slice(0,10);
 report.clock=today;report.expectedInputs=current().commands.slice(1).map(c=>c.inputs.map(f=>f.id));
 for(const [id,n] of [['a',3],['b',2],['c',-1],['d',0]])await act('create',{id,passengerName:'小胡',ticketNo:'票'+id,expiryDate:shift(n)});
 const extend=(ticketId,status)=>act('extend',{ticketId},status),board=(ticketId,status)=>act('board',{ticketId},status);
 await extend('b','denied');await extend('c','denied');await extend('a');assert.equal(get('a').applyDate,today);await extend('a','denied');await board('c','denied');await board('d');assert.equal(get('d').boardDate,today);await restore();
 assert.ok(report.expectedInputs.every(ids=>ids.length>1),'No way to enter the actual date of each application or boarding event. Cannot run full protocol.');
});
