// Browser-level check of a short calculation request, a single clarification,
// and independent expected totals. No project title or release calls.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {readStudioConfig} from '../../studio-config.mjs';
import {resolveModelConfig} from '../../agent-v1/server/model.mjs';
import {createModelRouter,loadModelProviders} from '../../agent-v1/server/model-providers.mjs';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop');
const [out,source,...flags]=process.argv.slice(2);fs.mkdirSync(out,{recursive:false});
const root=createTempDir('check-estimate-'),live=source==='--live';
const first=JSON.parse(fs.readFileSync(path.join(base,'r8/first/offer.json'),'utf8'));
const reply='按折扣率算，填 90 就是九折，只能填 0 到 100。单价不能为负，数量必须是正整数。金额四舍五入到分。';
const report={input:first.input,reply,tests:[],calls:[],started:new Date().toISOString()};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
let app,browser,run,router;
if(live){const {env}=readStudioConfig().options;router=createModelRouter(loadModelProviders(env),{...resolveModelConfig(env),maxRetries:0});}
let answers=live?[first.calls[0].answer]:JSON.parse(fs.readFileSync(path.join(source,'receipt.json'),'utf8')).calls.map(c=>c.answer);
const versions=flags.includes('--versions'),change='增加一个复制方案的功能，可以复制一份后单独调整。';
const modelClient={defaultSelection:router?.defaultSelection??{},async chat(...args){
 const i=run.invocations++;const input=args[0].at(-1).content;
 if(versions&&i===2&&input.includes(change)){run.simulatedChange=true;return {content:JSON.stringify({copy:true})};}
 if(i>1||!input.includes(first.input)||(i===1&&!input.includes(reply)))throw Error('Unexpected model request');
 if(run.width===1440){
   const call={kind:answers[i]?'replay':'live',input};report.calls.push(call);
   if(!answers[i]){
     assert.ok(live&&i===1);const t=Date.now();const result=await router.chat(...args);
     call.usage=result.usage;call.model=router.defaultSelection.model;call.elapsed=Date.now()-t;answers[i]=result.content;
   }
   call.answer=answers[i];save();
 }
 return {content:answers[i]};
}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
   unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
 for(const width of [1440,1280]){
  run={width,errors:[],writes:0,invocations:0,stage:'intake',ok:false,outputs:[]};report.tests.push(run);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(7500);
  page.on('pageerror',e=>run.errors.push(e.message));page.on('request',r=>{if(r.url().endsWith('/trials')&&r.method()==='POST'&&r.postDataJSON().kind==='command')run.writes++;});
  const photo=stage=>page.screenshot({path:path.join(out,`${width}-${stage}.png`)});
  const panel=page.getByTestId('project-understanding'),main=page.getByTestId('ws-view');
  try{
    await page.goto(app.baseUrl+'/?lang=zh-CN');const input=page.getByTestId('studio-start-input');await input.fill(first.input);await input.press('Control+Enter');
    const card=page.getByTestId('studio-intake-card');await card.waitFor();await photo('question');assert.equal(await card.locator('fieldset').count(),1);
    await card.locator('[data-option-id=__other__]').check();await card.locator('textarea:visible').fill(reply);await page.getByTestId('studio-intake-submit').click();run.stage='formula';
    await main.waitFor({timeout:live&&width===1440?120000:7500});await panel.waitFor();run.understanding=await panel.innerText();await photo('empty');
    const fields=main.locator('.ws-field').filter({has:page.locator('input:not([name=name])')});
    const find=pattern=>fields.filter({hasText:pattern}).locator('.ws-input');
    const price=find(/单价/),units=find(/数量/),rate=find(/折扣|折率/);
    run.stage='estimate';const saveButton=main.getByTestId('ws-save');
    const test=async(priceValue,n,discount,expected)=>{
      await price.fill(String(priceValue));await units.fill(String(n));await rate.fill(String(discount));
      const outputs=await main.locator('.ws-preview .ws-amount strong').allTextContents();
      run.outputs.push({priceValue,n,discount,expected,outputs});
      if(expected!==null)assert.equal(outputs.at(-1),expected);
      else{assert.equal(outputs.length,0);if(await saveButton.isEnabled())await saveButton.click();assert.equal(run.writes,0);}
    };
    await test(8,2,90,'30.00');await photo('floor');
    assert.match(await main.locator('.ws-preview').innerText(),/下限|最低/u);
    await test(20,3,90,'54.00');assert.doesNotMatch(await main.locator('.ws-preview').innerText(),/下限|最低/u);await test(10,3,100,'30.00');
    await test(45,1,0,'30.00');await test(-1,3,90,null);await test(40,1.5,90,null);await test(40,1,105,null);await photo('reject');assert.equal(await rate.getAttribute('aria-invalid'),'true');
    await test(37.65,1,90,'33.89');assert.equal(run.writes,0);await photo('rounding');
    run.stage='persist';await saveButton.click();await main.locator('.ws-entry').waitFor();assert.equal(run.writes,1);await page.reload();await main.locator('.ws-entry').waitFor();
    assert.equal((await main.locator('.ws-entry .ws-amount strong').allTextContents()).at(-1),'33.89');await photo('restored');
    assert.equal(await main.evaluate(n=>n.scrollWidth-n.clientWidth),0);assert.equal(run.invocations,2);
    if(versions){
      run.stage='adopt';run.simulatedApproval=true;await panel.getByText('项目理解 V1',{exact:true}).waitFor();
      await page.locator('textarea[name=message]').fill(change);await page.locator('button.studio-send').click();
      await page.getByTestId('surface-apply').waitFor();await photo('preview');assert.equal(await page.getByTestId('understanding-history').count(),0);
      await page.getByTestId('surface-apply').click();await panel.getByText('项目理解 V2',{exact:true}).waitFor();
      run.stage='history';await page.reload();await panel.getByText('项目理解 V2',{exact:true}).waitFor();
      const old=page.getByTestId('understanding-history');await old.locator('summary').click();await old.locator('dl').waitFor();
      run.v1=await old.innerText();run.v2=await panel.innerText();await photo('history');
      assert.match(run.v1,/最低 30/);assert.doesNotMatch(run.v1,/复制|33.89/);assert.match(run.v2,/复制/);
      assert.equal(run.invocations,3);assert.equal(run.writes,1);await main.locator('.ws-entry').getByRole('button',{name:'复制'}).click();
      assert.equal((await main.locator('.ws-preview .ws-amount strong').allTextContents()).at(-1),'33.89');assert.equal(run.writes,1);
    }
    assert.deepEqual(run.errors,[]);run.ok=true;run.stage='done';
  }catch(error){run.failure=error.message.slice(0,400);await photo('error').catch(()=>{});}
  console.log(width,run.stage,run.failure);save();await page.close();if(!answers[1])break;
 }
 report.passed=report.tests.every(x=>x.ok);if(!report.passed)process.exitCode=1;
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
