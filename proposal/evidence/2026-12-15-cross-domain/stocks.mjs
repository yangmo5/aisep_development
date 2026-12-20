import {launch} from './kit.mjs';import {trial} from './browser.mjs';import assert from 'node:assert/strict';
const [tag,keys='D11,D17',mode='local']=process.argv.slice(2);const browser=await launch(),live=mode==='--live';
try{for(const key of keys.split(','))await trial({tag,key,browser,arm:'stock1',source:key==='D17'?'answer':'0',width:key==='D17'?1280:1440,height:key==='D17'?800:900,live,timeout:mode==='red'?1150:8600},async({p,loc,find,state,shot,step,submit,ready,feedback,c})=>{
 const f=k=>find('stock-'+k),root=f('view'),field=k=>root.locator(`[name="${k}"]`),fill=async data=>{for(const [k,v] of Object.entries(data))await field(k).fill(String(v));},click=k=>f(k).click(),hash=async()=>(await state()).worldHash;
 const save=async k=>{let s=await submit(()=>typeof k==='string'?click(k):k());assert.equal(s.last.status,'allowed');return s.surface;};
 const reload=async()=>{await p.reload();await ready();await root.waitFor();};
 const change=async()=>{const old=await hash();await feedback(c.feedback,async()=>{await find('surface-apply').waitFor({timeout:130000});await shot('preview');assert.equal(await hash(),old);await find('surface-apply').click();await find('surface-apply').waitFor({state:'hidden'});await ready();await root.waitFor();assert.equal(await hash(),old);});};
 const deny=async k=>{const before=await hash(),next=await submit(()=>typeof k==='string'?click(k):k());assert.equal(next.last.status,'denied');await root.locator('[role=alert]').waitFor();assert.equal(await hash(),before);return next;};
 await root.waitFor();
 if(key==='D11'){
   for(const id of ['甲','乙']){await fill({lotId:id,name:'茉莉茶',initial:1000});await save('create');}const select=id=>loc(`[data-lot="${id}"]`).click();await select('甲');await fill({count:3,quantity:200});await save('pack');await reload();
   const balances=async()=>Object.fromEntries(await loc('[data-lot]').evaluateAll(a=>a.map(n=>[n.dataset.lot,Number(n.dataset.remaining)])));const initial={甲:400,乙:1000};assert.deepEqual(await balances(),initial);
   const packs=loc('[data-package]');assert.equal(await packs.count(),3);const keys=await packs.evaluateAll(els=>els.map(n=>n.dataset.package));assert.equal(new Set(keys).size,3);for(const row of await packs.all())assert.match(await row.innerText(),/甲/);
   await shot('packages');step('Three separately identified 200g units all link to lot A. Lot B unaffected',keys);
   await fill({count:1,quantity:401});await deny('pack');assert.equal(await field('quantity').inputValue(),'401');assert.equal(await packs.count(),3);assert.deepEqual(await balances(),initial);await shot('overdraw');
   await fill({count:2,quantity:250});const denied=await deny('pack');assert.equal(denied.last.batch.failedRow,2);assert.deepEqual(await balances(),initial);assert.equal(await packs.count(),3);step('Overdraw rejected and package two failure also rolls back package one');
   if(live){await change();const second=packs.nth(1);await save(()=>second.locator('[data-restore]').click());await reload();assert.deepEqual(await balances(),{甲:600,乙:1000});assert.ok(await second.locator('[data-restore]').isDisabled());assert.equal((await state()).surface.packs[1].returned,true);assert.equal(await packs.count(),3);await shot('restored');step('Return package two to its exact origin once, keep its full history');}
 }else{
   const balances=async()=>Object.fromEntries(await loc('[data-material]').evaluateAll(a=>a.map(n=>[n.dataset.material,Number(n.dataset.amount)])));
   const names=(await state()).surface.plan.parts.map(p=>p.name);const expected=(a,b,c)=>({饼干:a,茶:b,礼盒:c});await fill({order:'ORD-01',...Object.fromEntries(names.map((n,i)=>['q'+(i+1),n==='茶'?2:6]))});await save('create');await fill({quantity:2});await save('build');await reload();assert.deepEqual(await balances(),expected(2,0,2));step('Consume two materials and produce two finished units together',await balances());
   await fill({quantity:1});await deny('build');assert.deepEqual(await balances(),expected(2,0,2));await shot('shortage');step('Missing tea leaves cookies, tea and finished kits unchanged');
   if(live){await change();await fill({quantity:1});await save('unbuild');await reload();assert.deepEqual(await balances(),expected(4,1,1));await fill({quantity:2});await deny('unbuild');assert.deepEqual(await balances(),expected(4,1,1));await shot('undo');step('Dismantle one in the correct ratio, reject dismantling two without changing stock');}
 }
});}finally{await browser.close();}
