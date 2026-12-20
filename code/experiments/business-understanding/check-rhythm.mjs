// Same-answer browser trials. The tap samples the browser's real digital signal;
// it does not replace the oscillator, audio clock or rendered signal.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {startServer} from '../../agent-v1/server/index.mjs';
import {createTempDir,removeTempDir} from '../../agent-v1/tests/helpers.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const base=path.resolve(import.meta.dirname,'../../../proposal/evidence/2026-12-19-loop/r9');
const [out=path.join(base,'browser-'+Date.now()),source=path.join(base,'live'),...only]=process.argv.slice(2);
fs.mkdirSync(out,{recursive:false});const root=createTempDir('check-pulse-');
const report={mode:'archived answers, live browser, isolated trial',modelCalls:0,hearing:'not evaluated',tests:[]};
const save=()=>fs.writeFileSync(path.join(out,'receipt.json'),JSON.stringify(report,null,2));
import {probe} from './audio-probe.mjs';
let app,browser,run,archive;
const modelClient={defaultSelection:{},async chat(messages){assert.equal(messages.at(-1).content,archive.input);assert.equal(++run.replays,1);return {content:archive.calls[0].answer};}};
try{
 app=await startServer({host:'127.0.0.1',port:0,dataRoot:root,engine:'v2',env:{},loadEnv:false,modelClient,canonicalNarrative:true,
   unifiedIntake:true,narrativeGate:'advisory',requirementsWorkflow:{mode:'workflow-v3'},enableTitleGeneration:false});
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});report.browser=browser.version();
 for(const width of [1440,1280])for(const key of only.length?only:['beat','savedBeat','signal']){
  archive=JSON.parse(fs.readFileSync(path.join(source,key+'.json'),'utf8'));const p=JSON.parse(archive.calls[0].answer).tool;
  run={key,width,errors:[],writes:0,replays:0,stage:'open',ok:false};report.tests.push(run);
  const page=await browser.newPage({viewport:{width,height:width===1440?900:800}});page.setDefaultTimeout(6800);
  await page.addInitScript(probe);page.on('pageerror',e=>run.errors.push(e.message));const traffic=[],submitted=[];
  page.on('request',r=>{if(r.url().includes('/trials')){traffic.push(r.method());if(r.method()==='POST'&&r.postDataJSON()?.kind==='command'){run.writes++;submitted.push(r.postDataJSON().input['save.id']);}}});
  const main=page.getByTestId('pulse'),control=name=>main.getByTestId('pulse-'+name),step=n=>main.locator(`[data-step="${n}"]`);
  const sample=()=>page.evaluate(()=>window.soundMeter);const photo=stage=>page.screenshot({path:path.join(out,`${width}-${key}-${stage}.png`)});
  const states=async()=>main.locator('[data-step][aria-pressed=true]').evaluateAll(nodes=>nodes.map(n=>+n.dataset.step));
  try{
    await page.goto(app.baseUrl+'/?lang=zh-CN');const input=page.getByTestId('studio-start-input');await input.fill(archive.input);await input.press('Control+Enter');
    await main.waitFor();await page.getByTestId('project-understanding').waitFor();await photo('start');
    const problem=await main.evaluate(n=>n.scrollWidth-n.clientWidth);assert.ok(problem<=1);assert.equal((await sample()).opened,0);
    const expected={beat:16,savedBeat:4,orbit:12,pace:6}[key]??p.steps;assert.equal(await main.locator('[data-step]').count(),expected);
    run.stage='select';await control('clear').click();await step(1).click();await step(3).click();assert.deepEqual(await states(),[1,3]);
    await page.locator('.studio-bp-select-element:visible').click();await control('play').click();
    await page.getByRole('button',{name:'移除引用'}).click();assert.equal((await sample()).opened,0);assert.equal(run.writes,0);
    if(p.adjustable){await control('tempo').fill('120');await control('tempo').press('Enter');}
    run.stage='signal';const from=traffic.length;
    await control('play').click();await page.waitForFunction(()=>window.soundMeter.lights.length>=2);await photo('play');
    const measured=run.audio=await sample();assert.deepEqual(measured.lights.slice(0,2).map(e=>e.step),[1,3]);
    run.lightDeltaMs=Math.round(measured.lights[1].t-measured.lights[0].t);assert.ok(Math.abs(run.lightDeltaMs-1000)<100,`light gap ${run.lightDeltaMs}`);
    if(p.sound){
      assert.equal(measured.opened,1);assert.ok(measured.signal.length>=2);
      run.digitalGapMs=Math.round(1000*(measured.signal[1].t-measured.signal[0].t));assert.ok(Math.abs(run.digitalGapMs-1000)<50);
      run.schedulingErrorMs=Math.abs(1000*(measured.starts[1].at-measured.starts[0].at-1));assert.ok(run.schedulingErrorMs<.01);
      await control('mute').click();const n=(await sample()).signal.length;await page.waitForTimeout(1120);assert.equal((await sample()).signal.length,n);
      await control('mute').click();
    }else assert.equal(measured.opened,0);
    run.stage='stop';
    if(key==='orbit'){
      assert.equal(await main.locator('.pulse-ring').count(),1);
      await page.waitForFunction(()=>document.querySelector('[data-testid=pulse-play]')?.dataset.playing==='false');
      const end=await sample();assert.deepEqual(end.lights.map(e=>e.step),[1,3]);
    }else await control('play').click();
    const stopped=await sample();assert.equal(stopped.closed,stopped.opened);
    assert.equal(traffic.length,from);assert.equal(run.writes,0);await page.waitForTimeout(210);assert.deepEqual(await sample(),stopped);
    run.stage='empty and resume';
    await control('clear').click();const before=await sample();await control('play').click();await page.waitForTimeout(575);
    const empty=await sample();assert.equal(empty.signal.length,before.signal.length);assert.equal(empty.lights.length,before.lights.length);
    await control('play').click();await step(1).click();await step(3).click();
    if(p.adjustable){
      await control('all').click();await control('tempo').fill('240');await control('tempo').press('Enter');
      const n=(await sample()).lights.length;await control('play').click();await page.waitForFunction(k=>window.soundMeter.lights.length>=k+3,n);
      const a=await sample();run.fastMs=Math.round((a.lights[n+2].t-a.lights[n].t)/2);assert.ok(Math.abs(run.fastMs-250)<50);
      await page.locator('.studio-bp-select-element:visible').click();const picking=await sample();assert.equal(picking.opened,picking.closed);
      await page.locator('.studio-bp-select-element:visible').click();await control('clear').click();await step(1).click();await step(3).click();
    }
    run.stage='localization';await page.locator('#studio-language').selectOption('en');await page.locator('html[lang^=en]').waitFor();await main.waitFor();
    assert.deepEqual(await states(),[1,3]);assert.equal((await sample()).opened,0);if(p.adjustable)assert.equal(await control('tempo').inputValue(),'240');await photo('english');
    if(p.save){
      run.stage='invalid tempo';await control('name').fill('操作保留');await control('tempo').fill('400');await control('save').click();
      assert.equal(await control('tempo').inputValue(),'400');assert.equal(run.writes,0);
      assert.equal(await control('name').inputValue(),'操作保留');assert.equal(await control('tempo').getAttribute('aria-invalid'),'true');
      await control('tempo').fill('120');await control('tempo').press('Enter');
      run.stage='save';const records=main.locator('[data-preset]');
      for(let i=0;i<2;i++){
        if(i)await step(2).click();await control('name').fill('同名');await control('save').click();await records.nth(i).waitFor();
      }
      assert.equal(run.writes,2);const ids=await records.evaluateAll(els=>els.map(e=>e.dataset.preset));assert.equal(new Set(ids).size,2);assert.deepEqual(new Set(submitted),new Set(ids));
      await page.reload();await main.waitFor();await records.nth(1).waitFor();await photo('saved');
      for(let i=0;i<2;i++){
        await main.locator(`[data-preset="${submitted[i]}"]`).click();assert.deepEqual(await states(),i===0?[1,3]:[1,2,3]);
      }
    }
    run.stage='dispose';await control('play').click();await page.waitForFunction(()=>window.soundMeter.lights.length>0);
    await page.locator('.project-sidebar-new').click();await main.waitFor({state:'hidden'});const after=await sample();
    assert.equal(after.opened,after.closed);await page.waitForTimeout(550);assert.deepEqual(await sample(),after);
    assert.equal(run.replays,1);assert.deepEqual(run.errors,[]);run.ok=true;run.stage='done';
  }catch(e){run.error=e.message.slice(0,480);run.audio??=await sample().catch(()=>null);await photo('error').catch(()=>{});}
  console.log(width,key,run.stage,run.lightDeltaMs,run.digitalGapMs,run.error);save();await page.close();
 }
 report.passed=report.tests.every(x=>x.ok);if(!report.passed)process.exitCode=1;
}finally{save();await browser?.close();await app?.close();removeTempDir(root);}
