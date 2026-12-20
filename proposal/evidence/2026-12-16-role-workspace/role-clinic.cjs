const {run,assert,fs,dir}=require('./role-lib.cjs');
run(async({goto,send,loc,shot,summary,right,page,txt,posts,info})=>{
 const id=await goto('9c0f43');const original=await summary.getAttribute('data-version');assert.match(await summary.innerText(),/20 元/);
 const fork=loc('.lr-preview');const button=(root,name)=>root.getByRole('button',{name,exact:true});const wait=async r=>r.locator('.lr-search').waitFor();
 const summaryMatches=async rev=>assert.equal(await summary.getAttribute('data-version'),rev);const check=async()=>{await loc('.project-summary[data-preview=true]').waitFor();assert.equal(await summary.count(),1);assert.match(await summary.innerText(),/25 元/);assert.match(await summary.innerText(),/4 小时/);assert.equal(await summary.locator('.summary-change').count(),2);assert.equal(await loc('#studio-review-open:visible').count(),0);};
 const read=async preview=>{const url=page.url().split('/?')[0]+'/api/projects/'+id+'/requirement-space/trials';const v=await page.evaluate(async u=>(await fetch(u)).json(),url+(preview?'?comparison='+preview+'&side=new':''));return {stock:v.linkedRecords.tables[0].rows[0].remainingDoses,bills:v.linkedRecords.tables[2].rows.map(x=>x.amount),version:v.working.hash,world:v.worldHash}};
 const base=await read();const comparison=async()=>page.evaluate(()=>JSON.parse(sessionStorage.getItem(Object.keys(sessionStorage).find(k=>k.startsWith('aisep.comparison:')))).data.comparison);
 await send();await check();const copy=await comparison();const updated=(await read(copy)).version;await summaryMatches(updated);assert.notEqual(updated,original);
 await page.reload();await check();await wait(fork);assert.equal(await comparison(),copy);await summaryMatches(updated);
 await button(fork,'放弃').click();await loc('.project-summary[data-preview=false]').waitFor();await summaryMatches(original);assert.deepEqual(await read(),base);
 await send();await check();const published=await comparison();await shot('clinic-preview');const observations=[];
 async function post(root){const promise=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await root.locator('form.lr-form [type=submit]').click();const r=await promise;assert.equal(r.status(),200);const next=await r.json();await root.locator('.lr-feedback:visible').first().waitFor();return next;}
 async function attempt(root,num,end,allowed,which){
  await button(root,'接种单').click();await button(root,'登记接种单').click();const form=root.locator('.lr-form');
  for(const [k,v] of Object.entries({orderNo:num,pet:'雪球',vaccine:'猫三联疫苗',batchNo:'XA61',vaccinationDate:'2026-12-16',doseCount:'1'}))await form.locator(`[name$=".${k}"]`).fill(v);
  const reg=await post(root);assert.equal(reg.last.status,'allowed');await root.locator(`[data-row-key="${num}"]`).click();await button(root,'确认接种').click();await form.locator('[name$=".windowStart"]').fill('2026-12-16T09:00');await form.locator('[name$=".windowEnd"]').fill('2026-12-16T'+end);
  const next=await post(root);const prior=reg.linkedRecords.tables[0].rows[0].remainingDoses;const stock=next.linkedRecords.tables[0].rows[0].remainingDoses;const bills=next.linkedRecords.tables[2].rows;
  assert.equal(next.last.status,allowed?'allowed':'denied');assert.equal(stock,prior-(allowed?1:0));assert.equal(bills[0].amount,80);assert.equal(bills.find(b=>b.orderNo===num)?.amount,allowed?85:undefined);await summaryMatches(next.working.hash);
  if(!allowed){assert.equal(next.worldHash,reg.worldHash);assert.equal(await form.locator('[name$=".windowEnd"]').inputValue(),'2026-12-16T'+end);assert.match(await root.innerText(),/超出有效时段/);await shot(which==='expired'?'clinic-expired':'clinic-expired-after');await button(root,'取消').click()}
  await button(root,'应收明细').click();assert.match(await root.innerText(),/80/);assert.match(await root.innerText(),/85/);if(allowed)await shot('clinic-'+which);observations.push({which,from:'09:00',end,status:next.last.status,prior,stock,amounts:bills.map(b=>b.amount),worldChanged:next.worldHash!==reg.worldHash});
 }
 await attempt(fork,'S-101','12:00',true,'bills');await attempt(fork,'S-102','13:00',false,'expired');assert.deepEqual(await read(),base);
 await button(fork,'采用变更').click();await loc('.project-summary[data-preview=false]').filter({hasText:'25 元'}).waitFor();const adopted=await read();assert.equal(adopted.stock,base.stock);assert.deepEqual(adopted.bills,base.bills);await summaryMatches(adopted.version);
 await page.reload();await loc('.project-summary[data-preview=false]').filter({hasText:'25 元'}).waitFor();await wait(right);await summaryMatches(adopted.version);await attempt(right,'S-103','12:59',true,'adopted');await attempt(right,'S-104','14:00',false,'denied');
 const final=await read();assert.deepEqual(final.bills,[...base.bills,85]);assert.equal(final.stock,6);console.log(observations);fs.writeFileSync(dir+'/clinic-browser.json',JSON.stringify({simulation:true,base,observations,adopted,final,posts},null,2));
}).catch(e=>{console.error(e);process.exitCode=1});

