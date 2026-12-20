import {trial}from'./post-browser.mjs';import{launch}from'./post-kit.mjs';import assert from'node:assert/strict';
const [tag,mode,arm='fixedshare']=process.argv.slice(2),live=mode==='--live',browser=await launch();
try{await trial({tag,key:'Y01',arm,source:'answer',browser,live,width:1280,height:800,timeout:9000},async({p,c,find,ready,submit,step,shot,state,feedback})=>{
 const f=id=>find('share-'+id),root=f('view'),field=k=>root.locator(`[name="${k}"]`),click=id=>f(id).click();await root.waitFor();
 const save=async k=>{const x=await submit(()=>click(k));assert.equal(x.last.status,'allowed',JSON.stringify(x.last).slice(-150));return x.surface;};
 const deny=async(k,re)=>{const before=await state();await click(k);await f('notice').filter({hasText:re}).waitFor();assert.equal((await state()).worldHash,before.worldHash);};
 await field('book').fill('一起出发');await save('book');let members;
 for(const name of ['阿青','小林','老周']){await field('member').fill(name);members=(await save('add')).members;}
 await field('member').fill('阿青');await deny('add',/已存在/);
 const entry=async(title,amount,payer=0,except=-1)=>{
  await click('new-entry');await field('title').fill(title);await field('amount').fill(amount);await field('payer').selectOption(members[payer].id);assert.equal(await root.locator('input[type=checkbox]:checked').count(),members.length);if(except>=0)await field('m-'+members[except].id).uncheck();return await save('save');};
 const old=await entry('晚餐','210.00');assert.equal(old.parts.length,3);const display=await f('balances').innerText();assert.match(display,/应收 140\.00/);assert.match(display,/小林[\s\S]*应付 70\.00/);assert.match(display,/老周[\s\S]*应付 70\.00/);await shot('first');step('Both suggested transfers are 70.00',await f('transfers').innerText());
 await click('new-entry');await field('title').fill('民宿');await field('amount').fill('12.345');await deny('save',/两位小数/);await field('amount').fill('900');for(const m of members)await field('m-'+m.id).uncheck();await deny('save',/至少/);await shot('refuse');assert.equal((await state()).surface.rows.length,1);
 for(const m of members)await field('m-'+m.id).check();await field('payer').selectOption(members[2].id);await save('save');const original=await entry('门票','120',1,2);assert.match(await f('balances').innerText(),/1230\.00/);step('Invalid precision and empty selection rejected; fixed form yields 1230.00');
 if(!live)return;
 const prev=await state();await feedback(c.feedback,async()=>{const b=find('surface-apply');await b.waitFor({timeout:process.env.AISEP_TRIAL_ARCHIVE?10000:65000});assert.equal((await state()).worldHash,prev.worldHash);await shot('preview');await b.click();await b.waitFor({state:'hidden'});await ready();});
 assert.deepEqual((await state()).surface.rows,original.rows);await click('entry-'+old.rows[0].id);await click('void');await deny('confirm-void',/原因/);await field('reason').fill('重复录入');await save('confirm-void');
 const report=await f('balances').innerText();for(const v of ['1230','1020','360','240','600'])assert.ok(report.includes(v+'.00'));await shot('void');step('Voided dinner stays visible. Gross and active amounts diverge',report);
 await entry('加油','90');await p.reload();await ready();const all=await f('balances').innerText();for(const v of ['1110','1320','300','270','570'])assert.ok(all.includes(v+'.00'));assert.match(await f('entries').innerText(),/已作废/);assert.equal((await state()).surface.parts.length,11);await shot('history');step('Reload retains 4 entries and 11 assignments, 3 active payments and zero net',all);
});}finally{await browser.close()}
