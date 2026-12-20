import assert from 'node:assert/strict';import {measure} from './measure.mjs';
const [run='P1nA',attempt='operate']=process.argv.slice(2);
await measure(run,attempt,async({page,scope,snap,record})=>{
 const set=async(d,m,s)=>{for(const [key,value] of Object.entries({distance:d,minutes:m,seconds:s}))await scope.locator(`[name=${key}]`).fill(String(value));};
 await set(5,27,30);const observed=await snap('pace');console.log(observed.slice(-290));
 assert.ok(/330/.test(observed)&&/5/.test(observed)&&/30/.test(observed));
 record.firstAction='passed';await set(0,25,0);const distance=await snap('zero');console.log(distance.slice(-180));assert.ok(!distance.includes('330')&&!distance.includes('Infinity'));
 await set(5,0,0);const time=await snap('zero-time');console.log(time.slice(-180));
 assert.ok([distance,time].every(s=>/大于|至少|不能为|需为|错误|有效|请|范围|最低/.test(s)));record.counterexample='passed';
});
