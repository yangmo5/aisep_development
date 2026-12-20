import {testTrial} from './test-trial.mjs';import assert from 'node:assert/strict';
await testTrial(async({act,get,rows,current,report})=>{
 const business=current().businessDate;const shift=n=>new Date(new Date(business).valueOf()+n*86400000).toISOString().slice(0,10);
 report.unasked=true;report.clock=business;report.canEnterDate=current().commands.slice(1).map(c=>c.inputs.map(k=>k.id));
 for(const [id,expiryDate]of [['a',shift(0)],['b',shift(-1)],['c',shift(-7)],['d',shift(-8)],['e','2030-05-10']])await act('registerTicket',{id,ticketNo:'票'+id,name:'张玉',expiryDate});
 const board=(ticketId,status)=>act('board',{ticketId},status);const extend=(ticketId,status)=>act('extendTicket',{ticketId},status);
 await board('a');assert.equal(get('a').boardingDate,business);await board('b','denied');assert.equal(get('b').boardingDate,'');
 await extend('c');await extend('c','denied');await board('c');await extend('d');await board('d','denied');assert.equal(get('c').boardingDate,business);assert.equal(get('d').boardingDate,'');assert.equal(get('e').boardingDate,'');
 report.boundaryOnly='Today used instead of entered dates. 2030-05-11 cannot be recorded as applicant-provided boarding day.';
});
