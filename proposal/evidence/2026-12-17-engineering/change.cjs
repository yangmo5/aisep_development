const {chromium}=require('playwright');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [tag,port='4367']=process.argv.slice(2),id='p_20261216_9c0f43';assert.match(tag,/^[a-z0-9-]+$/);
const txt='护士长说以后开封后4小时就作废，别按6小时；诊查费也涨到25元。';
const folder=path.join(__dirname,tag);fs.mkdirSync(folder);const log={started:new Date().toISOString(),simulation:true,humanAcceptance:false,txt,posts:[],errors:[]};
const save=()=>fs.writeFileSync(path.join(folder,'change.json'),JSON.stringify(log,null,2));
(async()=>{
const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'});page.setDefaultTimeout(45000);
const loc=s=>page.locator(s),summary=loc('.project-summary'),shot=k=>page.screenshot({path:path.join(folder,k+'.png')});
page.on('request',r=>{if(r.method()==='POST'){const action=new URL(r.url()).pathname.split('/').at(-1);log.posts.push(action);console.log(action);save()}});
page.on('response',async r=>{if(!r.ok()&&r.request().method()==='POST'){const j=await r.json().catch(()=>({}));log.errors.push([r.status(),j.code??j.error,j.message?.slice(0,160)]);save()}});
try{
 await page.goto(`http://127.0.0.1:${port}/?lang=zh-CN&project=${id}`);await summary.waitFor();await page.waitForLoadState('networkidle');await shot('prior');
 if(await loc('#studio-new-iteration').isVisible())await loc('#studio-new-iteration').click();
 const fork=loc('.lr-preview');const button=(root,name)=>root.getByRole('button',{name,exact:true});const wait=async r=>r.locator('.lr-search').waitFor();
 const summaryMatches=async rev=>assert.equal(await summary.getAttribute('data-version'),rev);const check=async()=>{await loc('.project-summary[data-preview=true]').waitFor();assert.equal(await summary.count(),1);assert.match(await summary.innerText(),/25 元/);assert.match(await summary.innerText(),/4 小时/);assert.equal(await summary.locator('.summary-change').count(),2);assert.equal(await loc('#studio-review-open:visible').count(),0);};
 const read=async preview=>{const url=page.url().split('/?')[0]+'/api/projects/'+id+'/requirement-space/trials';const v=await page.evaluate(async u=>(await fetch(u)).json(),url+(preview?'?comparison='+preview+'&side=new':''));return {stock:v.linkedRecords.tables[0].rows[0].remainingDoses,bills:v.linkedRecords.tables[2].rows.map(x=>x.amount),version:v.working.hash,world:v.worldHash}};
 async function post(root){const promise=page.waitForResponse(r=>r.request().method()==='POST'&&r.url().includes('/trials'));await root.locator('form.lr-form [type=submit]').click();const r=await promise;assert.equal(r.status(),200);const next=await r.json();await root.locator('.lr-feedback:visible').first().waitFor();return next;}
 async function attempt(root,num,end,allowed,which){
  await button(root,'接种单').click();await button(root,'登记接种单').click();const form=root.locator('.lr-form');
  for(const [k,v] of Object.entries({orderNo:num,pet:'雪球',vaccine:'猫三联疫苗',batchNo:'XA61',vaccinationDate:'2026-12-16',doseCount:'1'}))await form.locator(`[name$=".${k}"]`).fill(v);
  const reg=await post(root);assert.equal(reg.last.status,'allowed');await root.locator(`[data-row-key="${num}"]`).click();await button(root,'确认接种').click();await form.locator('[name$=".windowStart"]').fill('2026-12-16T09:00');await form.locator('[name$=".windowEnd"]').fill('2026-12-16T'+end);
  const next=await post(root);const prior=reg.linkedRecords.tables[0].rows[0].remainingDoses;const stock=next.linkedRecords.tables[0].rows[0].remainingDoses;const bills=next.linkedRecords.tables[2].rows;
  assert.equal(next.last.status,allowed?'allowed':'denied');assert.equal(stock,prior-(allowed?1:0));assert.ok(bills.some(b=>b.amount===80));assert.equal(bills.find(b=>b.orderNo===num)?.amount,allowed?85:undefined);await summaryMatches(next.working.hash);
  if(!allowed){assert.equal(next.worldHash,reg.worldHash);assert.equal(await form.locator('[name$=".windowEnd"]').inputValue(),'2026-12-16T'+end);assert.match(await root.innerText(),/超出有效时段/);await shot(which==='expired'?'clinic-expired':'clinic-expired-after');await button(root,'取消').click()}
  await button(root,'应收明细').click();assert.match(await root.innerText(),/80/);assert.match(await root.innerText(),/85/);if(allowed)await shot('clinic-'+which);observations.push({which,from:'09:00',end,status:next.last.status,prior,stock,amounts:bills.map(b=>b.amount),worldChanged:next.worldHash!==reg.worldHash});
 }
 const observations=log.observations=[];const original=log.original=await read();
 await loc('textarea[name=message]').fill(txt);await loc('.studio-send:visible').click();await loc('.lr-preview [data-testid=apply-rule]:enabled').waitFor();
 await check();await shot('preview');await attempt(fork,'V-239','12:59',true,'bills');await attempt(fork,'V-240','13:00',false,'expired');
 assert.deepEqual(await read(),original);save();console.log('preview verified');
 await loc('.lr-preview [data-testid=apply-rule]:enabled').click();await loc('.project-summary[data-preview=false]').waitFor();
 await page.waitForLoadState('networkidle');await shot('adopted');const final=log.final=await read();assert.notEqual(final.version,original.version);assert.deepEqual(final.bills,original.bills);assert.equal(final.stock,original.stock);
 assert.match(await summary.innerText(),/25 元/);assert.match(await summary.innerText(),/4 小时/);assert.ok(!log.posts.includes('messages'));
 log.cta=await loc('#studio-review-open').innerText();log.ok=true;console.log('adopted',log.cta);
}catch(e){log.error=e.message.slice(0,400);log.ok=false;await shot('failure').catch(()=>{});console.log(log.error);process.exitCode=1;}
finally{log.end=new Date().toISOString();save();await browser.close()}
})().catch(e=>console.log(e.message.slice(0,120)));