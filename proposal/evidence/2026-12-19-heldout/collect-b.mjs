import {measure} from './measure.mjs';import assert from 'node:assert/strict';
await measure('R1mD','operate-stable',async({page,scope,snap,record})=>{
 const enter=async(id,value)=>scope.locator('#'+id).fill(value);
 const role=async text=>scope.getByRole('button',{name:text,exact:true}).first().click();
 await enter('regCode','8806');await enter('regRecipient','苏敏');await enter('regShelf','3排2层');await scope.locator('#registerForm [type=submit]').click();
 const on=await snap('ready');assert.ok(on.includes('8806')&&on.includes('苏敏')&&on.includes('3排2层'));
 await role('居民取件');let shelf=await snap('resident');record.transientNotice=shelf.includes('8806');await page.locator('#toast').filter({hasText:'8806'}).waitFor({state:'hidden',timeout:5000}).catch(()=>{});shelf=await snap('steady');record.steadyNotice=shelf.includes('8806');
 async function redeem(code,label){await enter('pickupCode',code);await scope.locator('#pickupForm [type=submit]').click();return snap(label);}
 const bad=await redeem('6592','wrong');console.log(bad.slice(-190));const once=await redeem('8806','once');console.log(once.slice(-210));assert.ok(/成功|已取件|已领/.test(once));record.firstAction='passed';
 const twice=await redeem('8806','repeat');console.log(twice.slice(-270));assert.ok(/已[被经]*取|已[被经]*领|重复/.test(twice));await role('店员工作台');const saved=await snap('clerk');assert.equal(await scope.locator('#clerkList').getByText('8806',{exact:false}).count(),1);record.counterexample='passed';
});

