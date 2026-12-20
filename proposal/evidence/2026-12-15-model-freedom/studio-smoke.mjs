import {launch,file,plan} from './common.mjs';
import {startServer} from '../../../code/agent-v1/server/index.mjs';
import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const browser=await launch();const dataRoot=fs.mkdtempSync(path.join(os.tmpdir(),'view-studio-'));const calls=[];
const app=await startServer({port:0,host:'127.0.0.1',dataRoot,enableTitleGeneration:false,loadEnv:false,env:{},engine:'v2',canonicalNarrative:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},modelClient:{defaultSelection:{},async chat(messages,tools,opts){
 calls.push({max:opts.maxTokens??null});const source=messages[1].content;
 if(source[0]!=='{')return {content:JSON.stringify({title:'样本称重',record:'样本',fields:[{label:'名称',kind:'text',required:true},{label:'重量（克）',kind:'decimal',required:true,scale:2}],states:[],edit:true,remove:true})};
 assert.ok(!source.includes('试样甲'));const packet=JSON.parse(source);
 const js=`const rows=await view.query('rows',{});ui.text('chart','${calls.length} · '+rows.map(r=>r.f1+' '+r.f2).join(' / '));ui.style('chart','backgroundColor','#eff4ff');`;
 return {content:JSON.stringify({version:packet.declaration.version,html:'<section id="chart"></section>',css:'section {padding:1em}',js})};
}}});
const page=await browser.newPage({viewport:{width:1280,height:800}});page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
const box=page.locator('.cp-visual iframe:visible'),read=async()=>{await box.waitFor();return box.contentFrame().locator('#chart').innerText();};
const field=i=>page.locator(`.cp-form [name=f${i}]`);const loaded=()=>page.locator('.studio-bp[aria-busy=false] .cp-app').waitFor();
const chat=page.locator('textarea[name=message]:visible');const change=async()=>{await chat.fill('气泡图改成按重量降序排列。');await chat.press('Enter');await page.getByTestId('collection-change-apply').waitFor();};
try{
 await page.goto(app.baseUrl+'/?lang=zh-CN');await page.getByTestId('studio-start-input').fill('记下每个样本的名称和重量（克），用气泡图展示。');await page.getByTestId('studio-start-submit').click();await loaded();
 assert.equal(calls.length,2);assert.equal((await read()).trim(),'2 ·');await field(1).fill('试样甲');await field(2).fill('-1.25');await field(2).press('Enter');
 await page.locator('.cp-row').waitFor();assert.match(await read(),/试样甲 -1.25/u);
 await page.locator('.cp-search input').fill('没有');assert.equal((await read()).trim(),'2 ·');await page.locator('.cp-search input').fill('');assert.match(await read(),/试样甲/);
 await field(1).fill('待填');await field(2).fill('bad');await field(2).press('Enter');await page.locator('.cp-problem:not(:empty)').waitFor();assert.equal(await page.locator('.cp-row').count(),1);assert.equal(await field(1).inputValue(),'待填');
 await page.reload();await loaded();assert.match(await read(),/试样甲 -1.25/);assert.equal(await field(1).inputValue(),'待填');assert.equal(calls.length,2);
 await change();await page.keyboard.press('Escape');await page.locator('dialog.studio-list-review').waitFor({state:'detached'});assert.match(await chat.inputValue(),/重量/);assert.match(await read(),/^2/);assert.equal(await field(1).inputValue(),'待填');
 await page.setViewportSize({width:1440,height:900});await change();await page.getByTestId('collection-change-apply').click();await page.locator('dialog.studio-list-review').waitFor({state:'detached'});await page.waitForFunction(()=>document.body.innerText.includes('r3'));await loaded();assert.match(await read(),/^4 · 试样甲 -1.25/);await page.reload();await loaded();assert.match(await read(),/^4 · 试样甲 -1.25/);assert.equal(calls.length,4);assert.deepEqual(errors,[]);
 const report={type:'mocked model, real Studio, isolated simulated adoption',checks:['keyboard entry','filter','invalid input no write','reload draft','cancel preview','adopt simulation','reload adopted view','no requests on trial/reload'],calls,errors};fs.writeFileSync(file('studio-smoke.json'),JSON.stringify(report,null,2));console.log(report);
} catch(e){console.log(e.message,errors,calls, (await page.locator('body').innerText()).slice(-520));throw e;}
finally{await app.close();await browser.close()}
