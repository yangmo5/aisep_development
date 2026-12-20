import {launch,file,mount,read} from './kit.mjs';import assert from 'node:assert/strict';import fs from 'node:fs';
const browser=await launch(),[keys='LR',last='0',tag='test']=process.argv.slice(2);
try{for(const key of keys){const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});page.setDefaultTimeout(2500);
 const l=s=>page.locator(s),click=s=>l(s).click(),fill=(s,v)=>l(s).fill(v);const proof={key,steps:[],errors:[],browser:browser.version()};page.on('pageerror',e=>proof.errors.push(e.message.slice(0,120)));
 const save=()=>fs.writeFileSync(file(`direct-${key}-${tag}.json`),JSON.stringify(proof,null,2));
 for(let i=0;i<=Number(last);i++){
  const step={i,submitToReady:read(`direct-${key}-${i}.json`).readyMs,observations:[]};proof.steps.push(step);
  const snap=async(name,sel)=>{step.observations.push({name,text:await l(sel).innerText()});await page.screenshot({path:file(`direct-${key}-${tag}-${i}-${name}.png`)});save()};
  try{await mount(page,key,i);const start=Date.now();await page.setViewportSize(i===1?{width:1280,height:800}:{width:1440,height:900});
   if(key==='L'){
    const row=n=>l('.booth-card[data-id]').filter({hasText:'A0'+n}),work=async name=>{await click('#addWorkBtn');await fill('[name=title]',name);await fill('[name=author]','佚名');await click('#modalForm button[type=submit]')};
    if(!i){assert.equal(await l('.booth-card[data-id]').count(),0);for(const n of [1,2]){await click('#addBoothBtn');await fill('[name=code]','A0'+n);await fill('[name=name]','东厅');await l('[name=name]').press('Enter');await row(n).waitFor();step.firstActionMs??=Date.now()-start;await row(n).click();for(const name of n===1?['春']:['夏','秋'])await work(name);}}
    await page.reload();const check=async(more=false)=>{const codes=await l('.booth-card[data-id]').allInnerTexts();assert.equal(codes.length,2);for(const n of [1,2]){if(!await row(n).evaluate(el=>el.classList.contains('active')))await row(n).click();const items=await l('.work-title').allInnerTexts();assert.deepEqual(items.sort(),(n===2?['夏','秋']:more?['春','冬','雨']:['春']).sort());step.observations.push({n,items,codes});if(i)assert.match(await row(n).innerText(),new RegExp(items.length+'\\s*件'));}return codes};
    const codes=await check();await snap('list','#boothList');if(i===2){assert.match(codes[0],/A02/);await row(1).click();await work('冬');await work('雨');assert.match((await check(true))[0],/A01/);await snap('reordered','#boothList');}
   }else{
    const staff=()=>click('[data-role=staff]'),guest=()=>click('[data-role=visitor]');const count=()=>l('.card-title:visible').count();
    if(!i){assert.equal(await count(),0);await staff();for(const loc of ['西门','东门']){await click('#btnNew');await fill('#f-title','雨伞');await fill('#f-at',loc);await click('#newForm button[type=submit]');await l('#newForm').waitFor({state:'hidden'});step.firstActionMs??=Date.now()-start;}
     await l('[data-action=claim]').first().click();await fill('#claimBy','小云');await click('#claimConfirm');}
    await page.reload();await staff();await snap('staff','#list');assert.equal(await count(),2);assert.equal(await l('[data-action=claim]:visible').count(),1);
    await guest();await snap('visitor','#list');assert.equal(await count(),i?1:2);assert.equal(await l('#btnNew:visible,[data-action=claim]:visible').count(),0);
    if(i===1){await click('[data-status=all]');assert.equal(await count(),2);await snap('all','#list');}
    if(i===2){for(const q of ['[data-status=all]','[data-status=claimed]'])if(await l(q+':visible:enabled').count()){await click(q);assert.ok(await count()<=1);assert.ok(!(await l('#list').innerText()).includes('小云'));}await staff();assert.equal(await count(),2);}
   }
   step.elapsedMs=Date.now()-start;step.pass=true;save();console.log(key,i,'pass');
  }catch(e){step.pass=false;step.failure=e.message.slice(0,270);step.screen=(await l('body').innerText()).split('``` ###')[0].slice(0,600);console.log(key,i,step.failure,step.screen.slice(-235));await page.screenshot({path:file(`direct-${key}-${tag}-error.png`)});save();process.exitCode=1;break;}
 }await page.close();
}}finally{await browser.close()}
