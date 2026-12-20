import {trial} from './browser.mjs';import{launch}from'./kit.mjs';import assert from'node:assert/strict';
const [tag,keys='H08,H05']=process.argv.slice(2);const browser=await launch();
try{for(const key of keys.split(','))await trial({tag,key,arm:key==='H08'?'schedreplay':'regreplay',source:'answer',browser,width:1280,height:800,timeout:5500},async({p,r,app,step,state,shot,ready,find,submit})=>{
 const text='希望把记录按区域交给不同的人复核，并且保留每一次改动。';
 const src=await state();app.modelClient.config.fetchImpl=async()=>{r.stub=(r.stub??0)+1;return Response.json({model:'deepseek-flash',choices:[{message:{role:'assistant',content:'{"unsupported":true}'},finish_reason:'stop'}]});};
 let full=0;await p.route('**/requirement-space/conversation',async route=>{if(route.request().method()!=='POST')return route.continue();full++;r.forwarded=route.request().postDataJSON().text;await route.fulfill({status:400,json:{code:'STUB',error:'No model.'}});});
 const input=p.locator('textarea[name=message]:visible');await input.fill(text);await input.press('Enter');
 const action=find('surface-expand');await action.waitFor();assert.equal(full,0);assert.equal(r.stub,1);assert.match(await p.locator('dialog[open]').innerText(),/未改变|不变/);await shot('review');await p.keyboard.press('Escape');await ready();assert.equal(await input.inputValue(),text);assert.equal((await state()).worldHash,src.worldHash);
 step('Unrepresented feedback is visible, no analysis or mutation on dismissal');await input.press('Enter');await action.waitFor();const sent=p.waitForRequest(u=>u.method()==='POST'&&u.url().endsWith('/conversation'));await action.click();await sent;await p.waitForTimeout(160);assert.equal(full,1);assert.equal(r.forwarded,text);assert.equal((await state()).worldHash,src.worldHash);step('One explicit escalation forwards unaltered input to synthetic endpoint');
});}finally{await browser.close()}

