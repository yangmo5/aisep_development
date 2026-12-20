import {measure} from './measure.mjs';
import assert from 'node:assert/strict';
await measure('P2nA','operate',async({page,scope,snap,record})=>{
 const inputs=scope.locator('.ws-input');const fields=await inputs.count();record.fields=fields;
 for(let i=0;i<fields;i++)await inputs.nth(i).fill(String([20,5,2,3][i]??0));
 const positive=await snap('three');record.controlMissing=!(await scope.getByRole('button',{name:/添加|增加/}).count());record.firstAction=record.controlMissing?'failed':'untested';
 await inputs.nth(2).fill('0');const zero=await snap('zero'); console.log(positive.slice(-140),zero.slice(-140));
 record.counterexample=zero.includes('0.0 升')?'failed':'untested';
});
await measure('P2nD','operate',async({scope,snap,record})=>{
 const set=async(sel,v,i=0)=>scope.locator(sel).nth(i).fill(String(v));
 await scope.locator('.remove-row').last().click();assert.equal(await scope.locator('.ing-name').count(),2);
 await scope.locator('#addRowBtn').click();await set('#totalInput',20);
 for(const [i,name] of ['泥炭土','珍珠岩','火山石'].entries()){await set('.ing-name',name,i);await set('.ing-parts',[5,2,3][i],i);}
 const s=await snap('three');console.log(s.slice(120,415));assert.ok(/泥炭土\s+10\s*升/.test(s)&&/珍珠岩\s+4\s*升/.test(s)&&/火山石\s+6\s*升/.test(s));record.firstAction='passed';
 await set('.ing-parts',0,1);const n=await snap('zero');console.log(n.slice(0,290));assert.ok(!/珍珠岩\s+4\s*升/.test(n)&&/份数.{0,15}大于\s*0/.test(n));record.counterexample='passed';await set('.ing-parts',2,1);await snap('restored');
});
