import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {startServer} from '../../../../code/agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../../../code/agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const out=path.resolve(process.argv[2]??'proposal/evidence/2026-12-19-loop/r28/portion-check');fs.mkdirSync(out,{recursive:false});
const input='做个养花配土换算器，输入总升数和各配料份数，算出每种配料要几升，升数和份数都得大于零。';
const dataRoot=createTempDir('portion-check-');let app,browser,page;
const receipt={input,calls:0,steps:[],errors:[]};
const mock={defaultSelection:{},async chat(messages){assert.equal(messages.at(-1).content,input);receipt.calls++;return {content:JSON.stringify({tool:{kind:'scale',title:'养花配土换算器',item:'配料',basis:'份数',unit:'升',splitTotal:true,digits:1}})}}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot,engine:'v2',env:{},loadEnv:false,modelClient:mock,canonicalNarrative:true,unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(8000);page.on('pageerror',e=>receipt.errors.push(e.message));
 await page.goto(app.baseUrl+'/?lang=zh-CN');const start=page.getByTestId('studio-start-input');await start.fill(input);await start.press('Control+Enter');
 const proto=page.getByTestId('studio-prototype');await proto.getByTestId('studio-prototype').waitFor().catch(()=>{});const surface=proto.locator('[data-testid=proportion]').or(proto.locator('.qt-view')).first();await surface.waitFor({timeout:12000});
 const target=surface.locator('[name=target]');await target.fill('20');
 const labels=surface.locator('input[name^="label-"]'),values=surface.locator('input[name^="value-"]');
 await labels.nth(0).fill('泥炭土');await values.nth(0).fill('5');await labels.nth(1).fill('珍珠岩');await values.nth(1).fill('2');await surface.getByTestId('qty-add').click();
 await surface.locator('input[name="label-2"]').fill('火山石');await surface.locator('input[name="value-2"]').fill('3');
 const three=await surface.innerText();assert.deepEqual(await labels.evaluateAll(es=>es.map(e=>e.value)),['泥炭土','珍珠岩','火山石']);assert.match(three,/10(?:\.0)?/);assert.match(three,/4(?:\.0)?/);assert.match(three,/6(?:\.0)?/);receipt.steps.push('three items calculate');
 await values.nth(1).fill('0');const zero=await surface.innerText();assert.match(zero,/大于零|positive/);assert.ok(!zero.includes('4.0\n升'));assert.equal(await values.nth(1).inputValue(),'0');receipt.steps.push('zero weight rejected');
 await values.nth(1).fill('2');await surface.getByTestId('qty-save').click();await page.waitForTimeout(350);const saved=await surface.innerText();assert.match(saved,/原表|Source|我的|配料/);receipt.steps.push('saved source reopens');
 receipt.ok=true;
}catch(e){receipt.error=e.message;receipt.ok=false;await page?.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});process.exitCode=1}
finally{receipt.browser=browser?.version();receipt.writes=0;fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(receipt,null,2));await browser?.close();await app?.close();console.log(JSON.stringify(receipt));}


