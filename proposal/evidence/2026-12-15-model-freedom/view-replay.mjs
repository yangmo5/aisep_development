import {file,read,studio,launch,plan,sha} from './common.mjs';import fs from 'node:fs';import assert from 'node:assert/strict';
const key='I',project=read('repair-I-first.json').id,arm='replay',to=file('../../../code/data/studio-freedom-replay-I');
if(!fs.existsSync(to))fs.cpSync(file('../../../code/data/studio-freedom-repairtrial-I'),to,{recursive:true});
const a=await studio(arm,key,true),{app,model}=a,browser=await launch(),page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(8000);
const response=fs.readFileSync(file('repair-I-change-1.txt'),'utf8');const event=read('repair-I-change.json').events[0];assert.equal(sha(response),event.answerHash);
const proof={project,simulated:true,realCalls:0,original:event.answerHash,archiveReplays:0,errors:[]};
model.config.fetchImpl=async(url,init)=>{
 const b=JSON.parse(init.body),data=JSON.parse(b.messages.at(-1).content);assert.equal(b.max_tokens,undefined);assert.ok(data.request.includes(plan.cases.I.change));
 assert.equal(data.declaration.version,JSON.parse(response).version);assert.equal(proof.archiveReplays++,0);
 return new Response(JSON.stringify({model:event.responseModel,choices:[{message:{role:'assistant',content:response},finish_reason:'stop'}],usage:event.usage}),{headers:{'content-type':'application/json'}});
};
const graph=async selector=>{const frame=page.locator(selector+' iframe:visible');await frame.waitFor();const inner=frame.contentFrame();await inner.getByText('青鸟',{exact:true}).waitFor();const data=await inner.locator('body').evaluate(b=>({text:b.innerText,w:b.clientWidth,scroll:b.scrollWidth,bars:[...b.querySelectorAll('.bar')].map(n=>[n.parentNode.parentNode.innerText,n.getBoundingClientRect().width,n.getBoundingClientRect().y])}));assert.ok(Math.abs(data.bars[0][1]/data.bars[1][1]-2)<.1&&data.bars[0][0].includes('白云')&&data.bars[1][0].includes('青鸟'));assert.ok(data.w>=data.scroll);return data};
try{
 await page.goto(app.baseUrl+'/?lang=zh-CN&project='+project);await page.locator('.cp-row').nth(1).waitFor();const form=page.locator('textarea[name=message]:visible');await form.fill(plan.cases.I.change);await form.press('Enter');
 const apply=page.getByTestId('collection-change-apply');await apply.waitFor();proof.preview=await graph('dialog .cp-visual');await page.screenshot({path:file('view-replay-preview.png')});await apply.click();await page.waitForFunction(()=>document.body.innerText.includes('r3'));await page.reload();await page.locator('.cp-row').nth(1).waitFor();proof.records=await page.locator('.cp-row').allInnerTexts();proof.after=await graph('.cp-app .cp-visual');await page.screenshot({path:file('view-replay-1280.png')});await page.setViewportSize({width:1440,height:900});await page.waitForTimeout(350);await page.screenshot({path:file('view-replay-1440.png')});assert.equal(proof.archiveReplays,1);assert.deepEqual(proof.records,read('repair-I-check.json').steps[0].rows);proof.pass=true;
}catch(e){console.log((await page.locator('body').innerText()).slice(-375));proof.errors.push(e.message.slice(0,225));process.exitCode=1;}
finally{console.log(proof);fs.writeFileSync(file('view-replay.json'),JSON.stringify(proof,null,2));await browser.close();await app.close()}
